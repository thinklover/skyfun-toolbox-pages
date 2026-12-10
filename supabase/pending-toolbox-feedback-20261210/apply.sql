-- 工具箱「意見回饋」（處長 12/10「你可以幫我設計意見回饋嗎 讓使用者可以提出優化建議或BUG 然後要給我後台」）
-- 狀態：pending，尚未套用。等處長說「套用」才執行。
-- 可重複執行（冪等）。完整還原見 rollback.sql。
--
-- 1. Storage bucket toolbox-feedback（公開、5MB、限 JPG/PNG/WEBP/GIF）＋ 2 個 policy
-- 2. public.toolbox_feedback：意見回饋主表（RLS 開啟、不建 policy、anon/authenticated 全部 revoke）
-- 3. public.toolbox_feedback_deleted_log：後台刪除前的完整備份
-- 4. 函式（皆 SECURITY DEFINER、search_path=public、anon/authenticated 可執行）
--    toolbox_feedback_prepare_upload  前台：取得圖片上傳路徑
--    toolbox_feedback_submit          前台：送出意見回饋（登入／匿名皆可）
--    toolbox_feedback_admin_list      後台：列表＋統計（後台「查看密碼」toolbox_check_admin）
--    toolbox_feedback_admin_update    後台：狀態／備註（「修改密碼」toolbox_check_admin_edit）
--    toolbox_feedback_admin_delete    後台：刪除（「修改密碼」toolbox_check_admin_edit，先備份）

begin;

-- ---------- 1. Storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('toolbox-feedback', 'toolbox-feedback', true, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists toolbox_feedback_anon_insert on storage.objects;
create policy toolbox_feedback_anon_insert on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'toolbox-feedback'
    and name ~ '^(u/[0-9a-f-]{36}|anon)/[0-9a-f-]{36}\.(jpg|png|webp|gif)$'
  );

drop policy if exists toolbox_feedback_public_read on storage.objects;
create policy toolbox_feedback_public_read on storage.objects
  for select to public
  using (bucket_id = 'toolbox-feedback' and created_at > now() - interval '10 minutes');

-- ---------- 2. 主表 ----------
create table if not exists public.toolbox_feedback (
  id bigserial primary key,
  kind text not null check (kind in ('suggestion', 'bug')),
  area text not null default 'other',
  content text not null check (char_length(content) between 1 and 5000),
  images jsonb not null default '[]'::jsonb,
  user_id uuid null references public.toolbox_accounts(id) on delete set null,
  reporter_name text,
  department text,
  page_url text,
  user_agent text,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'wontfix')),
  admin_note text not null default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  resolved_at timestamptz
);
create index if not exists toolbox_feedback_created_at_idx on public.toolbox_feedback (created_at desc);
create index if not exists toolbox_feedback_status_idx on public.toolbox_feedback (status);
create index if not exists toolbox_feedback_user_id_idx on public.toolbox_feedback (user_id);

alter table public.toolbox_feedback enable row level security;
revoke all on table public.toolbox_feedback from public, anon, authenticated;
revoke all on sequence public.toolbox_feedback_id_seq from public, anon, authenticated;

-- ---------- 3. 刪除備份 ----------
create table if not exists public.toolbox_feedback_deleted_log (
  log_id bigserial primary key,
  deleted_at timestamptz default now(),
  feedback jsonb not null,   -- to_jsonb(被刪的 toolbox_feedback 列)
  note text
);
alter table public.toolbox_feedback_deleted_log enable row level security;
revoke all on table public.toolbox_feedback_deleted_log from public, anon, authenticated;
revoke all on sequence public.toolbox_feedback_deleted_log_log_id_seq from public, anon, authenticated;

-- ---------- 4a. 上傳路徑 ----------
create or replace function public.toolbox_feedback_prepare_upload(p_token text, p_ext text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ext text := lower(btrim(coalesce(p_ext, ''), ' .'));
  v_uid uuid;
  v_path text;
begin
  if v_ext = 'jpeg' then v_ext := 'jpg'; end if;
  if v_ext not in ('jpg', 'png', 'webp', 'gif') then
    return json_build_object('ok', false, 'error', '只接受 JPG、PNG、WEBP、GIF 圖片');
  end if;
  if coalesce(p_token, '') <> '' then
    v_uid := public.admin_qa_user_id(p_token);
  end if;
  if v_uid is not null then
    v_path := 'u/' || v_uid::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  else
    v_path := 'anon/' || gen_random_uuid()::text || '.' || v_ext;
  end if;
  return json_build_object(
    'ok', true,
    'path', v_path,
    'publicUrl', 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/toolbox-feedback/' || v_path
  );
end;
$$;

-- ---------- 4b. 送出 ----------
create or replace function public.toolbox_feedback_submit(
  p_token text,
  p_kind text,
  p_area text,
  p_content text,
  p_images jsonb default '[]'::jsonb,
  p_reporter_name text default '',
  p_page_url text default '',
  p_user_agent text default ''
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  c_base constant text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/toolbox-feedback/';
  c_re constant text := '^(u/[0-9a-f-]{36}|anon)/[0-9a-f-]{36}\.(jpg|png|webp|gif)$';
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_area text := lower(btrim(coalesce(p_area, '')));
  v_content text := regexp_replace(coalesce(p_content, ''), '^\s+|\s+$', '', 'g');
  v_images jsonb := coalesce(p_images, '[]'::jsonb);
  v_clean jsonb := '[]'::jsonb;
  v_img jsonb;
  v_path text;
  v_url text;
  v_prefix text;
  v_uid uuid;
  v_name text;
  v_dept text := '';
  v_page text := btrim(coalesce(p_page_url, ''));
  v_ua text := left(coalesce(p_user_agent, ''), 300);
  v_cnt int;
  v_id bigint;
  v_created timestamptz;
begin
  if v_kind not in ('suggestion', 'bug') then
    return json_build_object('ok', false, 'error', '請選擇類型（優化建議或 BUG 回報）');
  end if;
  if v_content = '' then
    return json_build_object('ok', false, 'error', '請填寫內容說明');
  end if;
  if char_length(v_content) > 5000 then
    return json_build_object('ok', false, 'error', '內容最多 5000 字');
  end if;
  if v_area not in ('finance', 'admin', 'business', 'rentmgr', 'manager', 'quiz', 'hr', 'general', 'other') then
    v_area := 'other';
  end if;

  -- 身分：token 有效時一律取自帳號（忽略前端傳的姓名）
  if coalesce(p_token, '') <> '' then
    v_uid := public.admin_qa_user_id(p_token);
  end if;
  if v_uid is not null then
    select coalesce(nullif(btrim(a.name), ''), a.username), coalesce(a.team, '')
      into v_name, v_dept
      from public.toolbox_accounts a where a.id = v_uid;
    if not found then
      v_uid := null;
    end if;
  end if;
  if v_uid is null then
    v_name := left(btrim(coalesce(p_reporter_name, '')), 40);
    if v_name = '' then v_name := '匿名'; end if;
    v_dept := '';
    v_prefix := 'anon/';
  else
    v_prefix := 'u/' || v_uid::text || '/';
  end if;

  -- 附圖
  if jsonb_typeof(v_images) <> 'array' then
    return json_build_object('ok', false, 'error', '附圖格式不正確');
  end if;
  if jsonb_array_length(v_images) > 4 then
    return json_build_object('ok', false, 'error', '附圖最多 4 張');
  end if;
  for v_img in select e from jsonb_array_elements(v_images) e loop
    if jsonb_typeof(v_img) <> 'object'
       or jsonb_typeof(v_img->'path') is distinct from 'string'
       or jsonb_typeof(v_img->'url') is distinct from 'string' then
      return json_build_object('ok', false, 'error', '附圖格式不正確');
    end if;
    v_path := v_img->>'path';
    v_url := v_img->>'url';
    if v_path !~ c_re or v_url <> c_base || v_path then
      return json_build_object('ok', false, 'error', '附圖網址不正確，請重新上傳');
    end if;
    if left(v_path, char_length(v_prefix)) <> v_prefix then
      return json_build_object('ok', false, 'error', '附圖不屬於您，請重新上傳');
    end if;
    if v_clean @> jsonb_build_array(jsonb_build_object('path', v_path)) then
      return json_build_object('ok', false, 'error', '附圖重複');
    end if;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('path', v_path, 'url', v_url));
  end loop;

  -- 頁面網址：只接受 http(s)
  if v_page !~* '^https?://' then
    v_page := '';
  end if;
  v_page := left(v_page, 500);

  -- 防灌（全站同一把鎖，避免同時送出繞過計數）
  perform pg_advisory_xact_lock(hashtextextended('toolbox_feedback_submit', 0));
  if v_uid is not null then
    select count(*) into v_cnt from public.toolbox_feedback
      where user_id = v_uid and created_at > now() - interval '10 minutes';
  else
    select count(*) into v_cnt from public.toolbox_feedback
      where user_id is null and coalesce(user_agent, '') = v_ua and created_at > now() - interval '10 minutes';
  end if;
  if v_cnt >= 10 then
    return json_build_object('ok', false, 'error', '送出太頻繁，請稍後再試');
  end if;
  select count(*) into v_cnt from public.toolbox_feedback where created_at > now() - interval '10 minutes';
  if v_cnt >= 200 then
    return json_build_object('ok', false, 'error', '送出太頻繁，請稍後再試');
  end if;

  insert into public.toolbox_feedback (kind, area, content, images, user_id, reporter_name, department, page_url, user_agent)
  values (v_kind, v_area, v_content, v_clean, v_uid, v_name, v_dept, v_page, v_ua)
  returning id, created_at into v_id, v_created;

  return json_build_object('ok', true, 'id', v_id, 'createdAt', v_created);
end;
$$;

-- ---------- 4c. 後台列表（查看密碼） ----------
create or replace function public.toolbox_feedback_admin_list(p_secret text, p_limit int default 500)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 2000);
  v_rows json;
  v_stats json;
begin
  if not coalesce(public.toolbox_check_admin(p_secret), false) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;

  select coalesce(json_agg(r.j order by r.created_at desc, r.id desc), '[]'::json) into v_rows
  from (
    select f.id, f.created_at,
           json_build_object(
             'id', f.id, 'kind', f.kind, 'area', f.area, 'content', f.content, 'images', f.images,
             'userId', f.user_id, 'reporterName', f.reporter_name, 'department', f.department,
             'pageUrl', f.page_url, 'userAgent', f.user_agent, 'status', f.status, 'adminNote', f.admin_note,
             'createdAt', f.created_at, 'updatedAt', f.updated_at, 'resolvedAt', f.resolved_at
           ) as j
    from public.toolbox_feedback f
    order by f.created_at desc, f.id desc
    limit v_limit
  ) r;

  select json_build_object(
    'total', count(*),
    'open', count(*) filter (where status = 'open'),
    'in_progress', count(*) filter (where status = 'in_progress'),
    'resolved', count(*) filter (where status = 'resolved'),
    'wontfix', count(*) filter (where status = 'wontfix'),
    'suggestion', count(*) filter (where kind = 'suggestion'),
    'bug', count(*) filter (where kind = 'bug')
  ) into v_stats
  from public.toolbox_feedback;

  return json_build_object('ok', true, 'rows', v_rows, 'stats', v_stats);
end;
$$;

-- ---------- 4d. 後台更新狀態／備註（修改密碼） ----------
create or replace function public.toolbox_feedback_admin_update(
  p_secret text,
  p_id bigint,
  p_status text default null,
  p_admin_note text default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.toolbox_feedback%rowtype;
  v_note text;
begin
  if not coalesce(public.toolbox_check_admin_edit(p_secret), false) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_status is not null and p_status not in ('open', 'in_progress', 'resolved', 'wontfix') then
    return json_build_object('ok', false, 'error', '狀態不正確');
  end if;
  if p_admin_note is not null then
    v_note := regexp_replace(p_admin_note, '^\s+|\s+$', '', 'g');
    if char_length(v_note) > 2000 then
      return json_build_object('ok', false, 'error', '備註最多 2000 字');
    end if;
  end if;

  select * into v from public.toolbox_feedback where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆意見回饋');
  end if;

  update public.toolbox_feedback f
     set status = coalesce(p_status, f.status),
         admin_note = coalesce(v_note, f.admin_note),
         updated_at = now(),
         resolved_at = case
           when coalesce(p_status, f.status) = 'resolved' and f.status <> 'resolved' then now()
           when coalesce(p_status, f.status) = 'resolved' then coalesce(f.resolved_at, now())
           else null
         end
   where f.id = p_id
  returning * into v;

  return json_build_object('ok', true, 'row', json_build_object(
    'id', v.id, 'kind', v.kind, 'area', v.area, 'content', v.content, 'images', v.images,
    'userId', v.user_id, 'reporterName', v.reporter_name, 'department', v.department,
    'pageUrl', v.page_url, 'userAgent', v.user_agent, 'status', v.status, 'adminNote', v.admin_note,
    'createdAt', v.created_at, 'updatedAt', v.updated_at, 'resolvedAt', v.resolved_at
  ));
end;
$$;

-- ---------- 4e. 後台刪除（修改密碼，先備份） ----------
create or replace function public.toolbox_feedback_admin_delete(p_secret text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.toolbox_feedback%rowtype;
begin
  if not coalesce(public.toolbox_check_admin_edit(p_secret), false) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  select * into v from public.toolbox_feedback where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆意見回饋');
  end if;
  insert into public.toolbox_feedback_deleted_log (feedback, note)
  values (to_jsonb(v), 'admin_delete');
  delete from public.toolbox_feedback where id = p_id;
  return json_build_object('ok', true, 'deleted', json_build_object('id', v.id));
end;
$$;

-- ---------- 權限 ----------
revoke all on function public.toolbox_feedback_prepare_upload(text, text) from public;
revoke all on function public.toolbox_feedback_submit(text, text, text, text, jsonb, text, text, text) from public;
revoke all on function public.toolbox_feedback_admin_list(text, int) from public;
revoke all on function public.toolbox_feedback_admin_update(text, bigint, text, text) from public;
revoke all on function public.toolbox_feedback_admin_delete(text, bigint) from public;
grant execute on function public.toolbox_feedback_prepare_upload(text, text) to anon, authenticated;
grant execute on function public.toolbox_feedback_submit(text, text, text, text, jsonb, text, text, text) to anon, authenticated;
grant execute on function public.toolbox_feedback_admin_list(text, int) to anon, authenticated;
grant execute on function public.toolbox_feedback_admin_update(text, bigint, text, text) to anon, authenticated;
grant execute on function public.toolbox_feedback_admin_delete(text, bigint) to anon, authenticated;

commit;
