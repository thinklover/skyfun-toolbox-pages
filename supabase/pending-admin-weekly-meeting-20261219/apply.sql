-- 行政專區 → 行政週會：每週會議記錄、閱畢知悉、每週三 14:00 未讀 LINE 提醒（2026-12-19）
-- 尚未套用；需簡為倢明確說「套用」後，才可在共用資料庫 xpbownhiedurytlyqszu 執行。
-- 單一交易、可重複執行（create if not exists／create or replace／先 unschedule 同名排程）。
--
-- 規則摘要（詳見 README.md）：
--   應閱名單：toolbox_accounts.status = 'active' 且 trim(team) = '行政管理部'（以帳號 id 為單位）。
--   可瀏覽：行政專區 ∪ 業務主管專區（∪ 應閱者本人），工讀生不算（全區開通名單、賴言甫、曹心彤除外）。
--   可上稿：全區開通名單（簡為倢、邱奕棋、黃怡婷、陳柏勳），或在職行政管理部且職稱為「主管」或「行政專員組長」。
--   週三提醒：最近一次已發布、會議日期在台北今天往前 7 天內、且日期 >= 2026-12-21 的會議記錄；
--             對未閱、在職行政管理部、已綁 LINE 的人各發一次（同一篇同一人成功後不再發）。
-- 不改任何既有函式、表或排程。

begin;

-- =========================================================
-- 1) 資料表（RLS 開啟、不開放 anon/authenticated 直接存取）
-- =========================================================
create table if not exists public.admin_weekly_meetings (
  id bigserial primary key,
  meeting_date date not null,
  title text not null,
  content text not null default '',
  attachment_url text not null default '',
  attachment_name text not null default '',
  published boolean not null default true,
  created_by uuid,
  created_by_name text not null default '',
  updated_by uuid,
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists admin_weekly_meetings_date_idx on public.admin_weekly_meetings (meeting_date desc, id desc);

create table if not exists public.admin_weekly_meeting_acks (
  id bigserial primary key,
  meeting_id bigint not null references public.admin_weekly_meetings (id) on delete cascade,
  user_id uuid not null,
  user_name text not null default '',
  acked_at timestamptz not null default now(),
  unique (meeting_id, user_id)
);

create table if not exists public.admin_weekly_meeting_remind_log (
  id bigserial primary key,
  meeting_id bigint not null references public.admin_weekly_meetings (id) on delete cascade,
  user_id uuid not null,
  user_name text not null default '',
  sent_at timestamptz not null default now(),
  ok boolean not null default false,
  result text not null default '',
  unique (meeting_id, user_id)
);

alter table public.admin_weekly_meetings enable row level security;
alter table public.admin_weekly_meeting_acks enable row level security;
alter table public.admin_weekly_meeting_remind_log enable row level security;
revoke all on table public.admin_weekly_meetings from anon, authenticated;
revoke all on table public.admin_weekly_meeting_acks from anon, authenticated;
revoke all on table public.admin_weekly_meeting_remind_log from anon, authenticated;
revoke all on sequence public.admin_weekly_meetings_id_seq from anon, authenticated;
revoke all on sequence public.admin_weekly_meeting_acks_id_seq from anon, authenticated;
revoke all on sequence public.admin_weekly_meeting_remind_log_id_seq from anon, authenticated;

-- =========================================================
-- 2) 內部 helper（不開放給 anon/authenticated）
-- =========================================================

-- 應閱名單：全部在職行政管理部（以帳號 id 為單位），附是否綁 LINE
create or replace function public.admin_weekly_meeting_audience()
returns table (id uuid, name text, job_title text, line_bound boolean)
language sql
stable
security definer
set search_path = public
as $function$
  select a.id,
         trim(coalesce(nullif(a.name, ''), a.username)) as name,
         trim(coalesce(a.job_title, '')) as job_title,
         exists (select 1 from public.line_bindings b
                  where b.user_id = a.id and coalesce(b.line_user_id, '') <> '') as line_bound
    from public.toolbox_accounts a
   where a.status = 'active'
     and trim(coalesce(a.team, '')) = '行政管理部';
$function$;
revoke all on function public.admin_weekly_meeting_audience() from public, anon, authenticated;

-- 可瀏覽：行政專區（同前端 canEnterAdminZone）∪ 業務主管（同 admin_org_biz_supervisor）∪ 應閱者
create or replace function public.admin_weekly_meeting_viewer(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select exists (
    select 1
      from public.toolbox_accounts a
     where a.id = p_uid
       and a.status = 'active'
       and (
         trim(coalesce(nullif(a.name, ''), a.username)) in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳', '賴言甫', '曹心彤')
         or trim(coalesce(a.team, '')) = '行政管理部'
         or (
           trim(coalesce(a.job_title, '')) <> '工讀生'
           and (
             trim(coalesce(a.team, '')) = '總經理室'
             or trim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
             or trim(coalesce(a.name, '')) in ('趙韋竣', '陳佩嬋', '陳志誠')
             or coalesce(a.job_title, '') like '%行政%'
           )
         )
       )
  );
$function$;
revoke all on function public.admin_weekly_meeting_viewer(uuid) from public, anon, authenticated;

-- 可上稿：全區開通名單，或在職行政管理部的「主管」「行政專員組長」
create or replace function public.admin_weekly_meeting_editor(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select exists (
    select 1
      from public.toolbox_accounts a
     where a.id = p_uid
       and a.status = 'active'
       and (
         trim(coalesce(nullif(a.name, ''), a.username)) in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳')
         or (trim(coalesce(a.team, '')) = '行政管理部'
             and trim(coalesce(a.job_title, '')) in ('主管', '行政專員組長'))
       )
  );
$function$;
revoke all on function public.admin_weekly_meeting_editor(uuid) from public, anon, authenticated;

-- LINE 推播給單一帳號（讀 line_settings.channel_access_token，pg_net → LINE multicast）
create or replace function public.admin_weekly_meeting_line_push(p_uid uuid, p_msg text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_token text;
  v_to text[];
  v_req bigint;
begin
  select value into v_token from public.line_settings where key = 'channel_access_token';
  if coalesce(v_token, '') = '' then
    return json_build_object('recipients', 0, 'error', 'LINE 尚未設定');
  end if;
  select array_agg(distinct b.line_user_id) into v_to
    from public.line_bindings b
    join public.toolbox_accounts a on a.id = b.user_id
   where a.id = p_uid and a.status = 'active' and coalesce(b.line_user_id, '') <> '';
  if v_to is null then
    return json_build_object('recipients', 0, 'error', '尚未綁定 LINE');
  end if;
  select net.http_post(
    url := 'https://api.line.me/v2/bot/message/multicast',
    body := jsonb_build_object('to', to_jsonb(v_to),
                               'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(p_msg, 4900)))),
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json')
  ) into v_req;
  return json_build_object('recipients', array_length(v_to, 1), 'error', '', 'req', v_req);
end;
$function$;
revoke all on function public.admin_weekly_meeting_line_push(uuid, text) from public, anon, authenticated;

-- 新增／更新的共用核心（前端 RPC 與自動化 service_role RPC 都走這裡）
create or replace function public.admin_weekly_meeting_save(
  p_uid uuid,
  p_actor_name text,
  p_id bigint,
  p_date date,
  p_title text,
  p_content text,
  p_attachment_url text,
  p_attachment_name text,
  p_published boolean
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_title text := trim(coalesce(p_title, ''));
  v_content text := coalesce(p_content, '');
  v_url text := trim(coalesce(p_attachment_url, ''));
  v_aname text := trim(coalesce(p_attachment_name, ''));
  v_id bigint;
begin
  if p_date is null then
    return json_build_object('ok', false, 'error', '請填會議日期');
  end if;
  if p_date < date '2020-01-01' or p_date > date '2100-12-31' then
    return json_build_object('ok', false, 'error', '會議日期不正確');
  end if;
  if v_title = '' then
    return json_build_object('ok', false, 'error', '請填標題');
  end if;
  if length(v_title) > 200 then
    return json_build_object('ok', false, 'error', '標題請在 200 字以內');
  end if;
  if length(v_content) > 50000 then
    return json_build_object('ok', false, 'error', '內容請在 50000 字以內');
  end if;
  if v_url <> '' and (v_url !~* '^https?://[^\s<>"]+$' or length(v_url) > 1000) then
    return json_build_object('ok', false, 'error', '附件連結需為 http:// 或 https:// 開頭的網址');
  end if;
  if length(v_aname) > 200 then
    return json_build_object('ok', false, 'error', '附件名稱請在 200 字以內');
  end if;

  if p_id is null then
    insert into public.admin_weekly_meetings
      (meeting_date, title, content, attachment_url, attachment_name, published,
       created_by, created_by_name, updated_by, updated_by_name)
    values
      (p_date, v_title, v_content, v_url, v_aname, coalesce(p_published, true),
       p_uid, coalesce(p_actor_name, ''), p_uid, coalesce(p_actor_name, ''))
    returning id into v_id;
    return json_build_object('ok', true, 'id', v_id, 'created', true);
  end if;

  update public.admin_weekly_meetings
     set meeting_date = p_date,
         title = v_title,
         content = v_content,
         attachment_url = v_url,
         attachment_name = v_aname,
         published = coalesce(p_published, published),
         updated_by = p_uid,
         updated_by_name = coalesce(p_actor_name, ''),
         updated_at = now()
   where id = p_id
  returning id into v_id;
  if v_id is null then
    return json_build_object('ok', false, 'error', '找不到這篇會議記錄');
  end if;
  return json_build_object('ok', true, 'id', v_id, 'created', false);
end;
$function$;
revoke all on function public.admin_weekly_meeting_save(uuid, text, bigint, date, text, text, text, text, boolean) from public, anon, authenticated;

-- =========================================================
-- 3) 前端 RPC（以 p_token 驗證；沿用 doc-ack 慣例 grant 給 anon, authenticated）
-- =========================================================

create or replace function public.admin_weekly_meeting_list(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_edit boolean;
  v_aud boolean;
  v_total int;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.admin_weekly_meeting_viewer(v_uid) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '無權限檢視行政週會會議記錄');
  end if;
  v_edit := public.admin_weekly_meeting_editor(v_uid);
  v_aud := exists (select 1 from public.admin_weekly_meeting_audience() u where u.id = v_uid);
  select count(*) into v_total from public.admin_weekly_meeting_audience();
  return json_build_object(
    'ok', true,
    'canEdit', v_edit,
    'isAudience', v_aud,
    'audienceTotal', v_total,
    'items', coalesce((
      select json_agg(json_build_object(
               'id', m.id,
               'date', m.meeting_date,
               'title', m.title,
               'published', m.published,
               'hasAttachment', m.attachment_url <> '',
               'acked', k.acked_at is not null,
               'ackedAt', k.acked_at,
               'readCount', (select count(*) from public.admin_weekly_meeting_acks x
                               join public.admin_weekly_meeting_audience() u on u.id = x.user_id
                              where x.meeting_id = m.id),
               'updatedAt', m.updated_at)
             order by m.meeting_date desc, m.id desc)
        from public.admin_weekly_meetings m
        left join public.admin_weekly_meeting_acks k on k.meeting_id = m.id and k.user_id = v_uid
       where m.published or v_edit
    ), '[]'::json)
  );
end;
$function$;
grant execute on function public.admin_weekly_meeting_list(text) to anon, authenticated;

create or replace function public.admin_weekly_meeting_get(p_token text, p_id bigint)
returns json
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_edit boolean;
  m public.admin_weekly_meetings%rowtype;
  v_at timestamptz;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.admin_weekly_meeting_viewer(v_uid) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '無權限檢視行政週會會議記錄');
  end if;
  v_edit := public.admin_weekly_meeting_editor(v_uid);
  select * into m from public.admin_weekly_meetings where id = p_id;
  if not found or (not m.published and not v_edit) then
    return json_build_object('ok', false, 'error', '找不到這篇會議記錄');
  end if;
  select acked_at into v_at from public.admin_weekly_meeting_acks where meeting_id = m.id and user_id = v_uid;
  return json_build_object(
    'ok', true,
    'canEdit', v_edit,
    'isAudience', exists (select 1 from public.admin_weekly_meeting_audience() u where u.id = v_uid),
    'item', json_build_object(
      'id', m.id,
      'date', m.meeting_date,
      'title', m.title,
      'content', m.content,
      'attachmentUrl', m.attachment_url,
      'attachmentName', m.attachment_name,
      'published', m.published,
      'createdByName', m.created_by_name,
      'updatedByName', m.updated_by_name,
      'createdAt', m.created_at,
      'updatedAt', m.updated_at,
      'acked', v_at is not null,
      'ackedAt', v_at
    )
  );
end;
$function$;
grant execute on function public.admin_weekly_meeting_get(text, bigint) to anon, authenticated;

create or replace function public.admin_weekly_meeting_upsert(
  p_token text,
  p_id bigint default null,
  p_date date default null,
  p_title text default null,
  p_content text default null,
  p_attachment_url text default '',
  p_attachment_name text default '',
  p_published boolean default true
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.admin_weekly_meeting_editor(v_uid) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '只有管理者可以上稿會議記錄');
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_name from public.toolbox_accounts a where a.id = v_uid;
  return public.admin_weekly_meeting_save(v_uid, v_name, p_id, p_date, p_title, p_content,
                                          p_attachment_url, p_attachment_name, p_published);
end;
$function$;
grant execute on function public.admin_weekly_meeting_upsert(text, bigint, date, text, text, text, text, boolean) to anon, authenticated;

create or replace function public.admin_weekly_meeting_ack(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  v_at timestamptz;
  v_new boolean := false;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select u.name into v_name from public.admin_weekly_meeting_audience() u where u.id = v_uid;
  if v_name is null then
    return json_build_object('ok', false, 'forbidden', true, 'error', '只有在職行政管理部同仁需要簽收');
  end if;
  if not exists (select 1 from public.admin_weekly_meetings m where m.id = p_id and m.published) then
    return json_build_object('ok', false, 'error', '找不到這篇會議記錄');
  end if;
  insert into public.admin_weekly_meeting_acks (meeting_id, user_id, user_name)
  values (p_id, v_uid, v_name)
  on conflict (meeting_id, user_id) do nothing
  returning acked_at into v_at;
  v_new := v_at is not null;
  if not v_new then
    select acked_at into v_at from public.admin_weekly_meeting_acks where meeting_id = p_id and user_id = v_uid;
  end if;
  return json_build_object('ok', true, 'id', p_id, 'at', v_at, 'already', not v_new);
end;
$function$;
grant execute on function public.admin_weekly_meeting_ack(text, bigint) to anon, authenticated;

create or replace function public.admin_weekly_meeting_ack_status(p_token text, p_id bigint)
returns json
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_edit boolean;
  v_pub boolean;
  v_total int;
  v_read int;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.admin_weekly_meeting_viewer(v_uid) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '無權限檢視閱畢名單');
  end if;
  v_edit := public.admin_weekly_meeting_editor(v_uid);
  select m.published into v_pub from public.admin_weekly_meetings m where m.id = p_id;
  if v_pub is null or (not v_pub and not v_edit) then
    return json_build_object('ok', false, 'error', '找不到這篇會議記錄');
  end if;
  select count(*) into v_total from public.admin_weekly_meeting_audience();
  select count(*) into v_read
    from public.admin_weekly_meeting_acks k
    join public.admin_weekly_meeting_audience() u on u.id = k.user_id
   where k.meeting_id = p_id;
  return json_build_object(
    'ok', true,
    'id', p_id,
    'isAudience', exists (select 1 from public.admin_weekly_meeting_audience() u where u.id = v_uid),
    'total', v_total,
    'readCount', v_read,
    'unreadCount', v_total - v_read,
    'percent', case when v_total = 0 then 0 else round(v_read * 100.0 / v_total)::int end,
    'read', coalesce((
      select json_agg(json_build_object('id', u.id, 'name', u.name, 'title', u.job_title,
                                        'at', k.acked_at, 'lineBound', u.line_bound)
             order by k.acked_at, u.name)
        from public.admin_weekly_meeting_audience() u
        join public.admin_weekly_meeting_acks k on k.user_id = u.id and k.meeting_id = p_id
    ), '[]'::json),
    'unread', coalesce((
      select json_agg(json_build_object('id', u.id, 'name', u.name, 'title', u.job_title,
                                        'lineBound', u.line_bound)
             order by u.name)
        from public.admin_weekly_meeting_audience() u
       where not exists (select 1 from public.admin_weekly_meeting_acks k
                          where k.meeting_id = p_id and k.user_id = u.id)
    ), '[]'::json)
  );
end;
$function$;
grant execute on function public.admin_weekly_meeting_ack_status(text, bigint) to anon, authenticated;

-- =========================================================
-- 4) 自動化上稿（每週一 14:00 會議後）：只給 service_role，不經 p_token
--    同一會議日期已有「唯一一篇」記錄時更新它，否則新增（重跑不會重複新增）。
-- =========================================================
create or replace function public.admin_weekly_meeting_upsert_service(
  p_date date,
  p_title text,
  p_content text,
  p_attachment_url text default '',
  p_attachment_name text default '',
  p_published boolean default true,
  p_author text default '自動上稿'
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_id bigint;
  v_n int;
begin
  select count(*), min(id) into v_n, v_id from public.admin_weekly_meetings where meeting_date = p_date;
  if v_n <> 1 then
    v_id := null;
  end if;
  return public.admin_weekly_meeting_save(null, coalesce(nullif(trim(p_author), ''), '自動上稿'), v_id, p_date, p_title,
                                          p_content, p_attachment_url, p_attachment_name, p_published);
end;
$function$;
revoke all on function public.admin_weekly_meeting_upsert_service(date, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_weekly_meeting_upsert_service(date, text, text, text, text, boolean, text) to service_role;

-- =========================================================
-- 5) 週三未讀提醒
-- =========================================================
create or replace function public.admin_weekly_meeting_remind(p_test boolean default false, p_today date default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_today date := coalesce(p_today, (now() at time zone 'Asia/Taipei')::date);
  m public.admin_weekly_meetings%rowtype;
  r record;
  v_names text[] := '{}';
  v_sent text[] := '{}';
  v_failed text[] := '{}';
  v_msg text;
  v_push json;
  v_ok boolean;
begin
  -- 最近一次已發布、會議日期在今天往前 7 天內、且從 2026-12-21 起的會議記錄
  select * into m
    from public.admin_weekly_meetings x
   where x.published
     and x.meeting_date >= date '2026-12-21'
     and x.meeting_date <= v_today
     and x.meeting_date >= v_today - 7
   order by x.meeting_date desc, x.id desc
   limit 1;
  if not found then
    return json_build_object('ok', true, 'test', p_test, 'today', v_today, 'meetingId', null,
                             'sent', 0, 'names', '[]'::json, 'note', '沒有需要提醒的會議記錄');
  end if;

  if not p_test and coalesce((select value from public.line_settings where key = 'channel_access_token'), '') = '' then
    return json_build_object('ok', false, 'test', p_test, 'meetingId', m.id, 'sent', 0, 'error', 'LINE 尚未設定');
  end if;

  for r in
    select u.id, u.name
      from public.admin_weekly_meeting_audience() u
     where u.line_bound
       and not exists (select 1 from public.admin_weekly_meeting_acks k where k.meeting_id = m.id and k.user_id = u.id)
       and not exists (select 1 from public.admin_weekly_meeting_remind_log l
                        where l.meeting_id = m.id and l.user_id = u.id and l.ok)
     order by u.name, u.id
  loop
    v_names := v_names || r.name;
    if p_test then
      continue;
    end if;
    v_msg := format(E'【行政週會｜會議記錄閱畢提醒】\n%s 您好，%s 行政週會會議記錄「%s」您尚未點「已閱讀並知悉」。\n請到工具箱 → 行政專區 → 行政周會 → 📝 每週會議記錄，閱讀後按「已閱讀並知悉」。\nhttps://toolbox.skyfunsystem.com/',
                    r.name, to_char(m.meeting_date, 'YYYY/MM/DD'), m.title);
    begin
      v_push := public.admin_weekly_meeting_line_push(r.id, v_msg);
      v_ok := coalesce((v_push ->> 'recipients')::int, 0) > 0;
    exception when others then
      v_push := json_build_object('recipients', 0, 'error', sqlerrm);
      v_ok := false;
    end;
    insert into public.admin_weekly_meeting_remind_log (meeting_id, user_id, user_name, sent_at, ok, result)
    values (m.id, r.id, r.name, now(), v_ok,
            case when v_ok then 'queued req ' || coalesce(v_push ->> 'req', '') else coalesce(v_push ->> 'error', '發送失敗') end)
    on conflict (meeting_id, user_id) do update
      set sent_at = excluded.sent_at, ok = excluded.ok, result = excluded.result, user_name = excluded.user_name
      where not public.admin_weekly_meeting_remind_log.ok;
    if v_ok then v_sent := v_sent || r.name; else v_failed := v_failed || r.name; end if;
  end loop;

  return json_build_object(
    'ok', true,
    'test', p_test,
    'today', v_today,
    'meetingId', m.id,
    'meetingDate', m.meeting_date,
    'title', m.title,
    'names', to_json(v_names),
    'sent', coalesce(array_length(v_sent, 1), 0),
    'failed', to_json(v_failed)
  );
end;
$function$;
revoke all on function public.admin_weekly_meeting_remind(boolean, date) from public, anon, authenticated;

-- =========================================================
-- 6) pg_cron：每週三 06:00 UTC ＝ 台北 14:00
-- =========================================================
select cron.unschedule(jobid) from cron.job where jobname = 'admin-weekly-meeting-remind';
select cron.schedule(
  'admin-weekly-meeting-remind',
  '0 6 * * 3',
  $$select public.admin_weekly_meeting_remind(false)$$
);

commit;

notify pgrst, 'reload schema';
