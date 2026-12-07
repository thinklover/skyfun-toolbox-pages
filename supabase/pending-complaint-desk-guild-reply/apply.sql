-- 客訴處理專區：回覆公會、主管附件、租賃管理部（待核准，尚未套用）
-- 新增 1 個 Storage bucket（complaint-desk）、1 張資料表、2 個新函式，並更新 3 個既有（也都是待套用）的函式。
-- 不改客訴案件資料表結構：回覆公會時間、歷次退件、附件清單都存在案件 JSON（complaint_desk_cases.data）裡。
--
-- 套用順序：要在 pending-complaint-desk-store → line → remind → hide-people → add-person 之後套用
-- （本檔會 create or replace 它們建立的 complaint_desk_offices、complaint_desk_office_managers、complaint_desk_notify）。
-- 依賴：admin_qa_user_id、complaint_desk_scope、complaint_desk_can_see、complaint_desk_cases、complaint_desk_office_canon、
--       toolbox_accounts、admin_points_line_push。

-- ===== 1. 附件 bucket =====
-- 與 fin-report、biz-system-change 同一種做法：bucket 公開讀取（連結不可猜：路徑含登入者 id＋隨機 UUID），
-- 但「不開放匿名列出／讀取清單」（沒有 select policy），也沒有刪除 policy；只能用 prepare_upload 發的路徑寫入。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'complaint-desk',
  'complaint-desk',
  true,
  10485760,
  array[
    'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists complaint_desk_anon_insert on storage.objects;
create policy complaint_desk_anon_insert on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'complaint-desk' and (storage.foldername(name))[1] = 'cases');

-- 前台上傳前呼叫：檢查登入與案件權限，回傳不可猜的路徑
-- 規則：必須是行政／業務主管（complaint_desk_scope 不為 null）；案件已存在時，必須看得到該案件。
create or replace function public.complaint_desk_prepare_upload(p_token text, p_case_id text, p_ext text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_scope jsonb := public.complaint_desk_scope(p_token);
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_case public.complaint_desk_cases%rowtype;
  v_ext text;
  v_path text;
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/complaint-desk/';
begin
  if v_scope is null or v_uid is null then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可上傳客訴附件');
  end if;
  select * into v_case from public.complaint_desk_cases where id = trim(coalesce(p_case_id, ''));
  if not found then
    return json_build_object('ok', false, 'error', '找不到這個案件，請先存檔再上傳附件');
  end if;
  if not public.complaint_desk_can_see(v_scope, v_case.data ->> 'office', v_case.created_by_name) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '你沒有這個處所案件的權限');
  end if;
  v_ext := regexp_replace(lower(trim(coalesce(p_ext, 'pdf'))), '[^a-z0-9]', '', 'g');
  if v_ext not in ('jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx') then
    return json_build_object('ok', false, 'error', '只接受圖片、PDF、Word 或 Excel 檔');
  end if;
  v_path := 'cases/' || v_uid::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  return json_build_object('ok', true, 'path', v_path, 'publicUrl', v_base || v_path);
end;
$function$;

revoke all on function public.complaint_desk_prepare_upload(text, text, text) from public;
grant execute on function public.complaint_desk_prepare_upload(text, text, text) to anon, authenticated;

-- ===== 2. 租賃管理部：部門型單位，通知固定窗口 =====
-- 租賃管理部在帳號資料裡是 toolbox_accounts.team（部門），不是營業處；案件的「處所」欄可以選它。
-- 通知對象：盧冠云（帳號 team＝租賃管理部、職稱儲備處經理、在職、已綁 LINE）。
create table if not exists public.complaint_desk_dept_contacts (
  dept text primary key check (char_length(dept) between 1 and 40),
  person_name text not null check (char_length(person_name) between 1 and 40),
  updated_at timestamptz not null default now()
);
alter table public.complaint_desk_dept_contacts enable row level security;
revoke all on public.complaint_desk_dept_contacts from anon, authenticated;

insert into public.complaint_desk_dept_contacts (dept, person_name)
values ('租賃管理部', '盧冠云')
on conflict (dept) do nothing;

-- 處所名單加入「租賃管理部」：後台可指定誰能看這個單位的案件；
-- 帳號是營業處經理／儲備處經理且 team 含「租賃管理部」的人（盧冠云），預設就看得到這個單位的案件。
create or replace function public.complaint_desk_offices()
returns text[]
language sql
immutable
as $function$
  select array['北一處', '新北二處', '北四處', '北五處', '宜一處', '基一處', '桃一處', '竹一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '嘉一處',
    '南一處', '南二處', '高一處', '高二處', '租賃管理部']::text[];
$function$;

-- 收件人：營業處 → 該處在職營業處經理（原邏輯不變）；部門 → complaint_desk_dept_contacts 指定且在職的人。
-- 到期前 3 小時／到期當下提醒（complaint_desk_remind_due）與登錄／轉送通知（complaint_desk_notify）都走這個函式。
create or replace function public.complaint_desk_office_managers(p_office text)
returns text[]
language sql
stable
security definer
set search_path = public
as $function$
  select case
    when left(trim(coalesce(p_office, '')), 20) = '' then array[]::text[]
    when exists (
      select 1 from public.complaint_desk_dept_contacts d
      where d.dept = public.complaint_desk_office_canon(p_office)
    ) then coalesce((
      select array_agg(distinct trim(coalesce(nullif(a.name, ''), a.username)))
      from public.complaint_desk_dept_contacts d
      join public.toolbox_accounts a
        on a.status = 'active'
       and trim(coalesce(nullif(a.name, ''), a.username)) = d.person_name
      where d.dept = public.complaint_desk_office_canon(p_office)
    ), array[]::text[])
    else coalesce((
      select array_agg(distinct trim(coalesce(nullif(a.name, ''), a.username)))
      from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(a.job_title, '')) = '營業處經理'
        and (
          trim(coalesce(a.team, '')) like '%' || left(trim(coalesce(p_office, '')), 20) || '%'
          or (
            public.complaint_desk_office_canon(p_office) = '新北二處'
            and (
              trim(coalesce(a.team, '')) like '%北二處%'
              or trim(coalesce(a.team, '')) like '%北三處%'
            )
          )
        )
    ), array[]::text[])
  end;
$function$;

revoke all on function public.complaint_desk_office_managers(text) from public, anon, authenticated;

-- 登錄／轉送時的 LINE 通知：收件人改用上面的 complaint_desk_office_managers（其餘內容與 pending-complaint-desk-line 相同）
create or replace function public.complaint_desk_notify(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_me text;
  v_team text;
  v_title text;
  v_office text := left(trim(coalesce(d->>'office', '')), 20);
  v_type text := case when d->>'type' = 'internal' then '公司內部客訴' else '中心/公會客訴' end;
  v_kind text := coalesce(d->>'kind', 'new');
  v_head text;
  v_msg text;
  v_names text[];
  v_name text;
  v_sent text[] := array[]::text[];
  v_miss text[] := array[]::text[];
  v_total int := 0;
  v_n int;
  v_err text := '';
  v_line json;
  v_place text := '';
  v_deadline text := trim(coalesce(d->>'deadline', ''));
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;

  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_me, v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;

  -- 只有行政專區／業務主管專區的人可以送（對應前台 canEnterAdminZone／canEnterBizSupervisor）
  if v_title = '工讀生'
     or not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
     )
  then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可送出客訴通知');
  end if;

  if v_office = '' then
    return json_build_object('ok', false, 'error', '請先選擇處所');
  end if;

  -- 與到期提醒共用同一個收件人邏輯：營業處 → 該處營業處經理；部門（租賃管理部）→ complaint_desk_dept_contacts 指定的人
  v_names := public.complaint_desk_office_managers(v_office);

  if coalesce(array_length(v_names, 1), 0) = 0 then
    return json_build_object('ok', true, 'recipients', 0,
      'error', '找不到「' || v_office || '」的通知對象帳號（處長或部門窗口）');
  end if;

  v_head := case v_kind
    when 'forward' then '📨 客訴已轉送，請處長處理'
    when 'new-forward' then '📨 新客訴（已轉送），請處長處理'
    when 'resend' then '📨 客訴通知（重新通知）'
    else '📨 新客訴，請處長留意'
  end;

  if coalesce(d->>'type', '') <> 'internal' then
    v_place := format(E'\n縣市／期數：%s・%s 期\n公會／機關：%s',
      left(trim(coalesce(d->>'city', '')), 20), left(trim(coalesce(d->>'phase', '')), 6),
      left(trim(coalesce(d->>'authority', '')), 30));
  end if;

  v_msg := format(
    E'%s\n類型：%s\n處所：%s　代管業務：%s\n媒合編號：%s%s\n地址：%s\n客訴內容：%s\n轉送主管：%s\n必須回覆時間：%s\n登錄人：%s\nhttps://toolbox.skyfunsystem.com/',
    v_head, v_type, v_office, left(trim(coalesce(d->>'agent', '')), 40),
    left(trim(coalesce(d->>'match', '')), 60), v_place,
    left(trim(coalesce(d->>'address', '')), 120),
    left(trim(coalesce(d->>'description', '')), 400),
    coalesce(nullif(left(trim(coalesce(d->>'supervisor', '')), 40), ''), '尚未轉送'),
    coalesce(nullif(replace(v_deadline, 'T', ' '), ''), '尚未設定'),
    coalesce(v_me, '')
  );

  foreach v_name in array v_names
  loop
    v_line := public.admin_points_line_push(v_name, v_msg);
    v_n := coalesce((v_line->>'recipients')::int, 0);
    if v_n > 0 then
      v_sent := v_sent || v_name;
      v_total := v_total + v_n;
    else
      v_miss := v_miss || v_name;
      if coalesce(v_line->>'error', '') <> '' then v_err := v_line->>'error'; end if;
    end if;
  end loop;

  return json_build_object(
    'ok', true,
    'recipients', v_total,
    'managers', to_json(v_sent),
    'notBound', to_json(v_miss),
    'error', case when v_total > 0 then '' else coalesce(nullif(v_err, ''), '處長尚未綁定 LINE') end
  );
end;
$function$;

revoke all on function public.complaint_desk_notify(text, jsonb) from public;
grant execute on function public.complaint_desk_notify(text, jsonb) to anon, authenticated;
