-- 回滾 pending-service-star-deadline-20261209/apply.sql
-- 還原為 supabase/service-star.sql（12/2 已執行版本）的定義：
--   service_star_prepare_upload、service_star_submit、service_star_mark、storage policy service_star_anon_insert；
--   再刪除新增的 service_star_upload_open()、service_star_upload_closes_at() 與 service_star_settings。
-- 不動 service_star_reviews 的資料。

begin;

-- 先還原 storage policy（它引用 service_star_upload_open，要先拿掉才能 drop 函式）
drop policy if exists service_star_anon_insert on storage.objects;
create policy service_star_anon_insert on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'service-star');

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
grant execute on function public.service_star_mark(text, bigint[], text, text, text) to anon, authenticated;

-- 刪除新增的函式與設定表（上面三個函式已不再引用它們）
drop function if exists public.service_star_upload_open();
drop function if exists public.service_star_upload_closes_at();
drop table if exists public.service_star_settings;

commit;
