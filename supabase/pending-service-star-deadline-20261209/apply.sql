-- 星鴻服務之星：上傳截止時間改為 116/02/28 晚間 18:00（台北時間），並改成「房東／房客」都算
-- 狀態：待套用（處長 12/09 交辦；尚未執行）。回滾：rollback.sql。說明：README.md。
-- 基準：supabase/service-star.sql（12/2 已執行版本）。本檔只改：
--   1. 新增設定表 service_star_settings（截止時間集中一處）＋ service_star_upload_closes_at()、service_star_upload_open()
--   2. service_star_submit：截止判斷改用 service_star_upload_open()；「房東」錯誤訊息改「房東／房客」
--   3. service_star_prepare_upload：多一道截止判斷（截止後不再發上傳路徑）
--   4. service_star_mark：錯誤訊息「房東」改「房東／房客」（邏輯不變）
--   5. Storage policy service_star_anon_insert：多要求 service_star_upload_open()，截止後也不能再上傳截圖
-- 不改：service_star_reviews 欄位與既有資料、review_at 期間限制（service_star_period_chk）、其他函式。

begin;

-- 1. 設定表（只給 security definer 函式讀；前端不能直接讀寫）
create table if not exists public.service_star_settings (
  key text primary key,
  value text not null,
  note text,
  updated_at timestamptz default now()
);
alter table public.service_star_settings enable row level security;
revoke all on public.service_star_settings from public, anon, authenticated;

insert into public.service_star_settings (key, value, note)
values ('upload_closes_at', '2027-02-28T18:00:00+08:00', '星鴻服務之星截止上傳時間（116/02/28 晚間 18:00 台北時間）；改這裡也要同步改 js/service-star.js 的 PERIOD.uploadClosesAt')
on conflict (key) do update
  set value = excluded.value, note = excluded.note, updated_at = now();

-- 截止時間：讀設定；缺漏或格式錯就用預設 2027-02-28 18:00+08
create or replace function public.service_star_upload_closes_at()
returns timestamptz
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v text;
  t timestamptz;
begin
  select s.value into v from public.service_star_settings s where s.key = 'upload_closes_at';
  begin
    t := nullif(trim(coalesce(v, '')), '')::timestamptz;
  exception when others then
    t := null;
  end;
  return coalesce(t, timestamptz '2027-02-28 18:00:00+08');
end;
$$;

-- 現在是否還能上傳（now() 為絕對時間，與 session 時區無關）
create or replace function public.service_star_upload_open()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select now() < public.service_star_upload_closes_at();
$$;

-- Storage policy 以 anon／authenticated 身分評估，所以兩個函式都要能 execute（只回傳時間／布林，不外洩其他資料）
revoke all on function public.service_star_upload_closes_at() from public;
revoke all on function public.service_star_upload_open() from public;
grant execute on function public.service_star_upload_closes_at() to anon, authenticated;
grant execute on function public.service_star_upload_open() to anon, authenticated;

-- 2. prepare_upload：原定義＋截止判斷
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
  if not public.service_star_upload_open() then return json_build_object('ok', false, 'error', '已截止收件（116/02/28 晚間 18:00 截止收件）'); end if;
  if v_ext not in ('jpg', 'jpeg', 'png', 'webp') then return json_build_object('ok', false, 'error', '只接受 jpg、png、webp 圖片'); end if;
  v_path := v_uid::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  return json_build_object('ok', true, 'path', v_path,
    'publicUrl', 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/service-star/' || v_path);
end;
$$;

-- 3. submit：原定義，截止判斷改用 service_star_upload_open()；「房東」訊息改「房東／房客」
-- 業務送出。後端再驗一次：期間、截止時間、必填、同人同房東客。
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
  v_id bigint;
begin
  select * into a from public.service_star_actor(p_token);
  if a.uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  if not public.service_star_upload_open() then return json_build_object('ok', false, 'error', '已截止收件（116/02/28 晚間 18:00 截止收件）'); end if;
  if v_landlord = '' then return json_build_object('ok', false, 'error', '請填房東／房客姓名'); end if;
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
    return json_build_object('ok', false, 'error', '你已上傳過這位房東／房客，同一房東客限計 1 筆');
  end if;
  -- 其他業務也上傳同一房東客：各算各的，不擋、不需處長判斷。

  insert into public.service_star_reviews (user_id, sales_name, sales_team, landlord_name, landlord_key, address, service_type, review_at, perf_month, reviewer_label, shots, confirmed, history)
  values (a.uid, a.name, a.team, v_landlord, v_key, v_addr, v_type, v_at, public.service_star_perf_month(v_at::date),
          left(trim(coalesce(d->>'reviewerLabel', '')), 200), v_shots, true,
          jsonb_build_array(jsonb_build_object('at', now(), 'by', a.name, 'action', '上傳')))
  returning id into v_id;
  return json_build_object('ok', true, 'id', v_id);
end;
$$;

-- 4. mark：原定義，只改錯誤訊息文字（房東 → 房東／房客）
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
    ) then return json_build_object('ok', false, 'error', '同一業務對房東／房客「' || r.landlord_name || '」已有合格的一筆，同一房東客限計 1 筆'); end if;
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

-- grant 與原本相同（create or replace 會保留既有權限，這裡再寫一次確保一致）
grant execute on function public.service_star_prepare_upload(text, text) to anon, authenticated;
grant execute on function public.service_star_submit(text, jsonb) to anon, authenticated;
grant execute on function public.service_star_mark(text, bigint[], text, text, text) to anon, authenticated;

-- 5. Storage：截止後不能再上傳截圖（讀取 policy 不變，已上傳的截圖仍看得到）
drop policy if exists service_star_anon_insert on storage.objects;
create policy service_star_anon_insert on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'service-star' and public.service_star_upload_open());

commit;
