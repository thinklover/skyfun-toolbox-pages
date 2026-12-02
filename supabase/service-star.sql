-- 星鴻服務之星：業務上傳五星好評證明、處經理／區協理／總經理室彙整
-- 狀態：12/2 23:17 處長核准（「上正式版」），已執行。回滾見 service-star-rollback.sql。
-- 依賴：toolbox_accounts、toolbox_sessions、admin_qa_user_id(p_token)、toolbox_check_admin(p_secret)。
-- 辦法：115/11/20 總經理室簽呈；活動期間 115/12～116/02 業績月（2026-11-29～2027-02-28），最晚 116/02/25（含）交處長。

create table if not exists public.service_star_reviews (
  id bigserial primary key,
  user_id uuid not null references public.toolbox_accounts(id) on delete cascade,
  sales_name text not null,
  sales_team text not null default '',
  landlord_name text not null,
  landlord_key text not null,                 -- 正規化（去空白標點、先生小姐）後的房東姓名，用來抓重複
  address text not null,
  service_type text not null check (service_type in ('新媒合', '續約', '修繕', '其他')),
  review_at timestamp not null,               -- 評論時間（台北時間，不帶時區）
  perf_month text not null,                   -- 業績月，例 2026-12（11/29～12/28）
  reviewer_label text not null default '',
  shots jsonb not null default '[]'::jsonb,   -- 截圖的 Storage 路徑陣列（bucket: service-star）
  confirmed boolean not null default false,   -- 已勾「五星、活動期間新增、非虛假」
  status text not null default 'submitted' check (status in ('submitted', 'reviewing', 'qualified', 'rejected', 'paid')),
  reject_reason text not null default '',
  reviewed_by text not null default '',
  reviewed_at timestamptz,
  paid_at timestamptz,
  paid_note text not null default '',
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  constraint service_star_period_chk check (review_at >= timestamp '2026-11-29 00:00' and review_at < timestamp '2027-03-01 00:00'),
  constraint service_star_confirmed_chk check (confirmed)
);

create index if not exists service_star_user_idx on public.service_star_reviews (user_id, created_at desc);
create index if not exists service_star_team_idx on public.service_star_reviews (sales_team, perf_month, status);
create index if not exists service_star_landlord_idx on public.service_star_reviews (landlord_key);

alter table public.service_star_reviews enable row level security;
revoke all on public.service_star_reviews from public, anon, authenticated;

-- 截圖 bucket：沿用 biz-system-change 作法（公開讀取、路徑為不可猜的 uuid；上傳路徑由 prepare_upload 發）。
-- 若處長希望截圖不公開，改成 private 並用簽名網址讀取，前端要多一步，請在回覆裡決定。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('service-star', 'service-star', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists service_star_anon_insert on storage.objects;
create policy service_star_anon_insert on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'service-star');

drop policy if exists service_star_public_read on storage.objects;
create policy service_star_public_read on storage.objects
  for select to anon, authenticated, public
  using (bucket_id = 'service-star');

-- 身分與範圍：與 js/toolbox-auth.js 同一套（區協理、總經理室、全區開通名單＝全公司；處經理類＝自己處）。
-- 12/2 處長決定：行政管理部可進同一個後台（level = 'admin'），但要輸入總管密碼，且只能看與匯出；
-- 「已發獎」的標記與撤銷只限簡為倢、邱奕棋（can_pay）。
create or replace function public.service_star_actor(p_token text)
returns table (uid uuid, name text, team text, job_title text, level text, can_pay boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text; v_team text; v_title text;
begin
  if v_uid is null then return; end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_name, v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  uid := v_uid; name := v_name; team := v_team; job_title := v_title;
  if v_title = '工讀生' then level := 'none';
  elsif v_name in ('簡為倢', '邱奕棋', '黃怡婷') then level := 'all';
  elsif v_team = '總經理室' then level := 'all';
  elsif v_title in ('營業區協理', '區協理') then level := 'all';
  elsif v_title in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理') then level := 'office';
  elsif v_team = '行政管理部' or v_title like '%行政%' then level := 'admin';
  else level := 'none';
  end if;
  can_pay := v_name in ('簡為倢', '邱奕棋');
  return next;
end;
$$;
revoke all on function public.service_star_actor(text) from public, anon, authenticated;

create or replace function public.service_star_perf_month(p_day date)
returns text
language sql
immutable
as $$
  select to_char(case when extract(day from p_day) >= 29 then date_trunc('month', p_day) + interval '1 month' else date_trunc('month', p_day) end, 'YYYY-MM');
$$;

create or replace function public.service_star_prepare_upload(p_token text, p_ext text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_ext text := regexp_replace(lower(trim(coalesce(p_ext, 'jpg'))), '[^a-z0-9]', '', 'g');
  v_path text;
begin
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  if v_ext not in ('jpg', 'jpeg', 'png', 'webp') then return json_build_object('ok', false, 'error', '只接受 jpg、png、webp 圖片'); end if;
  v_path := v_uid::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  return json_build_object('ok', true, 'path', v_path,
    'publicUrl', 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/service-star/' || v_path);
end;
$$;

-- 業務送出。後端再驗一次：期間、截止日、必填、同人同房東。
create or replace function public.service_star_submit(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  a record;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_landlord text := left(trim(coalesce(d->>'landlord', '')), 40);
  v_key text;
  v_addr text := left(trim(coalesce(d->>'address', '')), 120);
  v_type text := coalesce(d->>'serviceType', '');
  v_at timestamp;
  v_shots jsonb := coalesce(d->'shots', '[]'::jsonb);
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_id bigint;
begin
  select * into a from public.service_star_actor(p_token);
  if a.uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  if v_today > date '2027-02-25' then return json_build_object('ok', false, 'error', '已過 116/02/25 最後收件日，上傳已關閉'); end if;
  if v_landlord = '' then return json_build_object('ok', false, 'error', '請填房東姓名'); end if;
  if v_addr = '' then return json_build_object('ok', false, 'error', '請填物件地址或案件'); end if;
  if v_type not in ('新媒合', '續約', '修繕', '其他') then return json_build_object('ok', false, 'error', '請選服務類型'); end if;
  if coalesce((d->>'confirmed')::boolean, false) is not true then return json_build_object('ok', false, 'error', '請勾選確認：五星、活動期間新增、非虛假'); end if;
  if jsonb_typeof(v_shots) <> 'array' or jsonb_array_length(v_shots) < 1 or jsonb_array_length(v_shots) > 8 then
    return json_build_object('ok', false, 'error', '請上傳 1 至 8 張評論截圖');
  end if;
  begin
    v_at := (d->>'reviewAt')::timestamp;
  exception when others then
    return json_build_object('ok', false, 'error', '評論時間格式不對');
  end;
  if v_at < timestamp '2026-11-29 00:00' or v_at >= timestamp '2027-03-01 00:00' then
    return json_build_object('ok', false, 'error', '評論時間不在活動期間（115/11/29 至 116/02/28）內，不能上傳');
  end if;
  if v_at > (now() at time zone 'Asia/Taipei') then return json_build_object('ok', false, 'error', '評論時間不能晚於現在'); end if;

  -- 截圖只收「自己的 uuid 目錄／uuid.副檔名」，避免塞進任意字串或別人的檔案路徑
  if exists (
    select 1 from jsonb_array_elements(v_shots) e
    where jsonb_typeof(e) <> 'string' or (e #>> '{}') !~ ('^' || a.uid::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$')
  ) then
    return json_build_object('ok', false, 'error', '截圖資料不正確，請重新選圖上傳');
  end if;

  v_key := regexp_replace(regexp_replace(lower(normalize(v_landlord, NFKC)), '[\s　.,，。、·\-_()（）]', '', 'g'), '(先生|小姐|女士|君)$', '');
  if exists (select 1 from public.service_star_reviews r where r.user_id = a.uid and r.landlord_key = v_key and r.status <> 'rejected') then
    return json_build_object('ok', false, 'error', '你已上傳過這位房東，同一房東限計 1 筆');
  end if;
  -- 其他業務也上傳同一房東：各算各的，不擋、不需處長判斷。

  insert into public.service_star_reviews (user_id, sales_name, sales_team, landlord_name, landlord_key, address, service_type, review_at, perf_month, reviewer_label, shots, confirmed, history)
  values (a.uid, a.name, a.team, v_landlord, v_key, v_addr, v_type, v_at, public.service_star_perf_month(v_at::date),
          left(trim(coalesce(d->>'reviewerLabel', '')), 200), v_shots, true,
          jsonb_build_array(jsonb_build_object('at', now(), 'by', a.name, 'action', '上傳')))
  returning id into v_id;
  return json_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.service_star_withdraw(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare a record; n int;
begin
  select * into a from public.service_star_actor(p_token);
  if a.uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  delete from public.service_star_reviews where id = p_id and user_id = a.uid and status = 'submitted';
  get diagnostics n = row_count;
  if n = 0 then return json_build_object('ok', false, 'error', '只能撤回還沒開始審核的上傳'); end if;
  return json_build_object('ok', true);
end;
$$;

create or replace function public.service_star_my(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare a record;
begin
  select * into a from public.service_star_actor(p_token);
  if a.uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  return json_build_object('ok', true, 'rows', coalesce((
    select json_agg(to_jsonb(r) - 'user_id' - 'history' order by r.created_at desc)
    from public.service_star_reviews r where r.user_id = a.uid), '[]'::json));
end;
$$;

-- 彙整後台：處經理只看自己處；區協理、總經理室、全區開通名單、行政管理部看全部。
-- 行政管理部（level = 'admin'）每次都要帶總管密碼，用既有的 toolbox_check_admin 驗證（不新增密碼）。
-- dupOthers 只是資訊（其他業務也上傳同房東，各算各的）。
create or replace function public.service_star_admin_list(p_token text, p_secret text default '')
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare a record;
begin
  select * into a from public.service_star_actor(p_token);
  if a.uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  if a.level = 'none' then return json_build_object('ok', false, 'error', '沒有彙整權限'); end if;
  if a.level = 'admin' and not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '總管密碼不對');
  end if;
  return json_build_object('ok', true, 'level', a.level, 'canPay', a.can_pay, 'scopeTeam', case when a.level = 'office' then a.team else '' end, 'rows', coalesce((
    select json_agg(to_jsonb(r) || jsonb_build_object(
      'dupSame', (select count(*) from public.service_star_reviews o where o.id <> r.id and o.landlord_key = r.landlord_key and o.user_id = r.user_id and o.status <> 'rejected'),
      'dupOthers', coalesce((select jsonb_agg(o.sales_team || ' ' || o.sales_name) from public.service_star_reviews o where o.id <> r.id and o.landlord_key = r.landlord_key and o.user_id <> r.user_id and o.status <> 'rejected'), '[]'::jsonb)
    ) order by r.sales_team, r.sales_name, r.review_at)
    from public.service_star_reviews r
    where a.level = 'all' or r.sales_team = a.team), '[]'::json));
end;
$$;

-- 標記：review（審核中）、qualify（合格）、reject（不合格，必附原因）、pay（已發獎）、unpay（撤銷發獎）
-- pay、unpay 只限簡為倢、邱奕棋（can_pay）；行政管理部（admin）不能做任何標記。
create or replace function public.service_star_mark(p_token text, p_ids bigint[], p_action text, p_reason text default '', p_note text default '')
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  a record; r record; n int := 0;
  v_reason text := left(trim(coalesce(p_reason, '')), 200);
  v_note text := left(trim(coalesce(p_note, '')), 100);
begin
  select * into a from public.service_star_actor(p_token);
  if a.uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  if p_action in ('pay', 'unpay') then
    if not coalesce(a.can_pay, false) then return json_build_object('ok', false, 'error', '「已發獎」只有簡為倢、邱奕棋能標記'); end if;
  elsif a.level not in ('all', 'office') then
    return json_build_object('ok', false, 'error', '沒有審核權限');
  end if;
  if p_action not in ('review', 'qualify', 'reject', 'pay', 'unpay') then return json_build_object('ok', false, 'error', '未知的動作'); end if;
  if p_action = 'reject' and v_reason = '' then return json_build_object('ok', false, 'error', '不合格要附原因'); end if;
  for r in select * from public.service_star_reviews where id = any(p_ids) for update loop
    if r.user_id = a.uid then return json_build_object('ok', false, 'error', '不能審核自己的案件'); end if;
    if a.level = 'office' and r.sales_team <> a.team then return json_build_object('ok', false, 'error', '只能審核自己這一處的案件'); end if;
    if p_action = 'qualify' and exists (
      select 1 from public.service_star_reviews o where o.id <> r.id and o.landlord_key = r.landlord_key and o.user_id = r.user_id and o.status in ('qualified', 'paid')
    ) then return json_build_object('ok', false, 'error', '同一業務對房東「' || r.landlord_name || '」已有合格的一筆，同一房東限計 1 筆'); end if;
    if p_action = 'pay' and r.status <> 'qualified' then return json_build_object('ok', false, 'error', '只有合格的案件能標記已發獎'); end if;
    update public.service_star_reviews set
      status = case p_action when 'review' then 'reviewing' when 'qualify' then 'qualified' when 'reject' then 'rejected' when 'pay' then 'paid' when 'unpay' then 'qualified' end,
      reject_reason = case when p_action = 'reject' then v_reason when p_action in ('review', 'qualify') then '' else reject_reason end,
      reviewed_by = case when p_action in ('review', 'qualify', 'reject') then a.name else reviewed_by end,
      reviewed_at = case when p_action in ('review', 'qualify', 'reject') then now() else reviewed_at end,
      paid_at = case when p_action = 'pay' then now() when p_action in ('unpay', 'review', 'reject') then null else paid_at end,
      paid_note = case when p_action = 'pay' then v_note when p_action in ('unpay', 'review', 'reject') then '' else paid_note end,
      history = history || jsonb_build_array(jsonb_build_object('at', now(), 'by', a.name, 'action', p_action, 'note', coalesce(nullif(v_reason, ''), v_note)))
    where id = r.id;
    n := n + 1;
  end loop;
  return json_build_object('ok', true, 'updated', n);
end;
$$;

grant execute on function public.service_star_prepare_upload(text, text) to anon, authenticated;
grant execute on function public.service_star_submit(text, jsonb) to anon, authenticated;
grant execute on function public.service_star_withdraw(text, bigint) to anon, authenticated;
grant execute on function public.service_star_my(text) to anon, authenticated;
grant execute on function public.service_star_admin_list(text, text) to anon, authenticated;
grant execute on function public.service_star_mark(text, bigint[], text, text, text) to anon, authenticated;
