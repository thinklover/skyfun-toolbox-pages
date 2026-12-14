-- 財會專區：財會統一改用後台（處長 12/14）
-- 1. 行政可刪除自己的案件（fin_report_delete_own）
-- 4. 止付通知後台可看到通知與「取消止付」（fin_report_admin_cancel_stop）
-- 6. 所有案件都可回到待處理（fin_report_admin_set_status_v2 p_status='submitted'）
-- 前台財會介面功能搬到後台：結案備註、金流明細表「財務提供檔案」（fin_report_admin_prepare_upload／fin_report_admin_files_clean／fin_report_admin_set_files）
--
-- 全部是「新增函式」：不改任何既有函式、不改資料表結構、不動既有資料。可重複執行（create or replace）。
-- 線上依據：/workspace/finance-backoffice-20261214/backup-live-fin-functions-before.sql（2026-12-14 讀取的線上定義）。

begin;

-- =====================================================================
-- 1. 行政刪除自己的案件
-- =====================================================================
create or replace function public.fin_report_delete_own(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  r public.fin_reports;
  v_status text;
  v_paths text[];
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  select * into r from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  -- 只認填寫人本人（user_id＝呼叫者）；user_id 為 null 的舊資料一律擋；代理人／組長／財務都不行
  if r.user_id is null or r.user_id is distinct from v_uid then
    return json_build_object('ok', false, 'error', '只能刪除自己建立的案件');
  end if;
  v_status := coalesce(nullif(r.status, ''), 'submitted');
  if v_status not in ('submitted', 'resubmitted', 'rejected') then
    return json_build_object('ok', false, 'error', '財務已在處理或已結案的案件不能刪除，請聯絡財務部');
  end if;

  -- 先收集附件路徑（檔案留在 Storage，之後由管理者統一清理；與 fin_report_admin_delete 相同）
  select coalesce(array_agg(nullif(trim(f.path), '')), '{}'::text[])
    into v_paths
  from public.fin_report_files f
  where f.report_id = p_id
    and nullif(trim(f.path), '') is not null;

  -- 只刪主表；fin_report_files／fin_report_finance_files 靠既有外鍵 on delete cascade（同 fin_report_admin_delete）
  delete from public.fin_reports where id = p_id and user_id = v_uid;

  return json_build_object(
    'ok', true,
    'id', p_id,
    'paths', coalesce(to_json(v_paths), '[]'::json)
  );
end;
$function$;

-- =====================================================================
-- 5. 後台財務提供檔案驗證（內部用；比照 fin_report_finance_files_clean，路徑改 finance-admin/）
-- =====================================================================
create or replace function public.fin_report_admin_files_clean(p_files jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/';
  v_re text := '^finance-admin/[0-9a-f-]{36}\.(jpg|jpeg|png|gif|webp|pdf|doc|docx|xls|xlsx|csv)$';
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_path text;
  v_url text;
  v_name text;
  v_kind text;
  v_seen text[] := '{}'::text[];
begin
  if p_files is null or jsonb_typeof(p_files) = 'null' then
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(p_files) <> 'array' then
    raise exception '財務附檔網址不正確';
  end if;
  if jsonb_array_length(p_files) > 10 then
    raise exception '財務附檔最多 10 個';
  end if;
  for v_item in select value from jsonb_array_elements(p_files)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception '財務附檔網址不正確';
    end if;
    v_path := coalesce(v_item->>'path', '');
    v_url := coalesce(v_item->>'url', '');
    if v_path !~ v_re
       or v_url <> v_base || v_path
       or v_path = any (v_seen) then
      raise exception '財務附檔網址不正確';
    end if;
    v_seen := v_seen || v_path;
    v_name := left(coalesce(nullif(btrim(coalesce(v_item->>'name', '')), ''), '財務提供檔案'), 120);
    v_kind := case when v_item->>'kind' in ('image', 'file') then v_item->>'kind' else 'file' end;
    v_out := v_out || jsonb_build_array(jsonb_build_object('path', v_path, 'url', v_url, 'name', v_name, 'kind', v_kind));
  end loop;
  return v_out;
end;
$function$;

-- =====================================================================
-- 2. 後台改狀態 v2：處理中／結案（含備註、財務檔案）＋回到待處理
-- =====================================================================
create or replace function public.fin_report_admin_set_status_v2(
  p_secret text,
  p_id bigint,
  p_status text,
  p_note text default '',
  p_finance_files jsonb default null
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_status text := lower(trim(coalesce(p_status, '')));
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_row public.fin_reports;
  v_cur text;
  v_ff_has boolean := false;
  v_ff jsonb := '[]'::jsonb;
  v_log jsonb;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_status not in ('submitted', 'processing', 'closed') then
    return json_build_object('ok', false, 'error', '狀態僅能設為 submitted、processing 或 closed');
  end if;

  select * into v_row from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  v_cur := coalesce(nullif(v_row.status, ''), 'submitted');

  -- ① 回到待處理（處長 12/14「所有案件都要可以回到待處理狀態」）
  if v_status = 'submitted' then
    if p_finance_files is not null and jsonb_typeof(p_finance_files) = 'array' and jsonb_array_length(p_finance_files) > 0 then
      return json_build_object('ok', false, 'error', '財務提供檔案只能在結案時附上');
    end if;
    if v_cur = 'submitted' then
      return json_build_object('ok', false, 'error', '已經是待處理');
    end if;
    v_log := case when jsonb_typeof(v_row.payload->'statusResetLog') = 'array'
                  then v_row.payload->'statusResetLog' else '[]'::jsonb end;
    v_log := v_log || jsonb_build_array(jsonb_build_object(
      'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'from', v_cur,
      'by', '財務後台',
      'note', left(trim(coalesce(p_note, '')), 500)
    ));
    -- reject_reason／rejected_*／review_note／財務提供檔案都保留不刪；只清 handled_*
    update public.fin_reports
       set status = 'submitted',
           handled_at = null,
           handled_by = null,
           payload = (case when jsonb_typeof(payload) = 'object' then payload else '{}'::jsonb end)
                     || jsonb_build_object('statusResetLog', v_log)
     where id = p_id
    returning * into v_row;
    return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
  end if;

  -- ② 處理中／結案：規則同線上 fin_report_admin_set_status；備註、財務檔案比照 fin_report_finance_set_status
  if p_finance_files is not null and jsonb_typeof(p_finance_files) <> 'null' then
    if jsonb_typeof(p_finance_files) <> 'array' then
      return json_build_object('ok', false, 'error', '財務附檔網址不正確');
    end if;
    v_ff_has := jsonb_array_length(p_finance_files) > 0;
  end if;
  if v_ff_has then
    if v_status <> 'closed' then
      return json_build_object('ok', false, 'error', '財務提供檔案只能在結案時附上');
    end if;
    if btrim(coalesce(v_row.issue_type, '')) <> '金流明細表調閱申請' then
      return json_build_object('ok', false, 'error', '此類型案件不需財務提供檔案');
    end if;
    begin
      v_ff := public.fin_report_admin_files_clean(p_finance_files);
    exception when raise_exception then
      return json_build_object('ok', false, 'error', sqlerrm);
    end;
  end if;

  if v_cur = 'rejected' then
    return json_build_object('ok', false, 'error', '已退件案件請走補件流程');
  end if;
  if v_cur = 'closed' and v_status = 'processing' then
    return json_build_object('ok', false, 'error', '已結案不可改回處理中');
  end if;
  if v_status = 'processing' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法改為處理中');
  end if;
  if v_status = 'closed' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法結案');
  end if;

  update public.fin_reports
     set status = v_status,
         handled_at = case when v_status = 'closed' then now() else handled_at end,
         handled_by = case when v_status = 'closed' then '財務後台' else handled_by end,
         review_note = case when v_status = 'closed' then v_note else review_note end
   where id = p_id
  returning * into v_row;

  if v_ff_has and v_status = 'closed' then
    insert into public.fin_report_finance_files (report_id, path, name, kind, public_url, uploaded_by)
    select p_id, e.v->>'path', e.v->>'name', e.v->>'kind', e.v->>'url', '財務後台'
    from jsonb_array_elements(v_ff) with ordinality as e(v, n)
    order by e.n;
  end if;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

-- =====================================================================
-- 3. 後台取消／恢復止付（只動 payload；status 不變；不發 LINE）
-- =====================================================================
create or replace function public.fin_report_admin_cancel_stop(
  p_secret text,
  p_id bigint,
  p_reason text default '',
  p_undo boolean default false
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row public.fin_reports;
  v_now text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_cancelled boolean;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;

  select * into v_row from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if btrim(coalesce(v_row.issue_type, '')) <> '止付通知' then
    return json_build_object('ok', false, 'error', '只有止付通知可以取消');
  end if;
  v_cancelled := coalesce(v_row.payload->>'stopCancelled', '') = 'true';

  if not coalesce(p_undo, false) then
    if v_cancelled then
      return json_build_object('ok', false, 'error', '此止付通知已取消');
    end if;
    update public.fin_reports
       set payload = (case when jsonb_typeof(payload) = 'object' then payload else '{}'::jsonb end)
                     || jsonb_build_object(
                          'stopCancelled', true,
                          'stopCancelledAt', v_now,
                          'stopCancelledBy', '財務後台',
                          'stopCancelReason', left(trim(coalesce(p_reason, '')), 500)
                        )
     where id = p_id
    returning * into v_row;
  else
    if not v_cancelled then
      return json_build_object('ok', false, 'error', '此止付通知未取消');
    end if;
    -- 恢復：保留原取消時間與原因作紀錄
    update public.fin_reports
       set payload = (case when jsonb_typeof(payload) = 'object' then payload else '{}'::jsonb end)
                     || jsonb_build_object(
                          'stopCancelled', false,
                          'stopUncancelledAt', v_now,
                          'stopUncancelledBy', '財務後台'
                        )
     where id = p_id
    returning * into v_row;
  end if;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

-- =====================================================================
-- 4. 後台上傳財務檔案前取得路徑（副檔名規則同 fin_report_prepare_upload）
-- =====================================================================
create or replace function public.fin_report_admin_prepare_upload(p_secret text, p_ext text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_ext text;
  v_path text;
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/';
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  v_ext := lower(trim(coalesce(p_ext, 'pdf')));
  v_ext := regexp_replace(v_ext, '[^a-z0-9]', '', 'g');
  if v_ext not in ('jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv') then
    return json_build_object('ok', false, 'error', '只接受圖片、PDF 或 Office 文件');
  end if;
  v_path := 'finance-admin/' || gen_random_uuid()::text || '.' || v_ext;
  return json_build_object('ok', true, 'path', v_path, 'publicUrl', v_base || v_path);
end;
$function$;

-- =====================================================================
-- 6. 後台補傳／刪除財務提供檔案（比照 fin_report_finance_set_files）
-- =====================================================================
create or replace function public.fin_report_admin_set_files(
  p_secret text,
  p_id bigint,
  p_add jsonb default '[]'::jsonb,
  p_remove_ids jsonb default '[]'::jsonb
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row public.fin_reports;
  v_add jsonb := '[]'::jsonb;
  v_rm bigint[] := '{}'::bigint[];
  v_total int;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;

  select * into v_row from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if btrim(coalesce(v_row.issue_type, '')) <> '金流明細表調閱申請' then
    return json_build_object('ok', false, 'error', '此類型案件不需財務提供檔案');
  end if;
  if coalesce(nullif(v_row.status, ''), 'submitted') <> 'closed' then
    return json_build_object('ok', false, 'error', '案件結案後才能補傳或刪除財務檔案');
  end if;

  if p_remove_ids is not null and jsonb_typeof(p_remove_ids) <> 'null' then
    if jsonb_typeof(p_remove_ids) <> 'array'
       or exists (select 1 from jsonb_array_elements(p_remove_ids) e where (e #>> '{}') !~ '^[0-9]{1,18}$') then
      return json_build_object('ok', false, 'error', '刪除清單格式不正確');
    end if;
    select coalesce(array_agg(distinct (e #>> '{}')::bigint), '{}'::bigint[]) into v_rm
    from jsonb_array_elements(p_remove_ids) e;
  end if;
  if exists (
    select 1 from unnest(v_rm) x(id)
    where not exists (select 1 from public.fin_report_finance_files f where f.id = x.id and f.report_id = p_id)
  ) then
    return json_build_object('ok', false, 'error', '只能刪除這張單的財務檔案');
  end if;

  begin
    v_add := public.fin_report_admin_files_clean(p_add);
  exception when raise_exception then
    return json_build_object('ok', false, 'error', sqlerrm);
  end;
  if exists (
    select 1 from jsonb_array_elements(v_add) e
    join public.fin_report_finance_files f on f.report_id = p_id and f.path = e->>'path'
    where not (f.id = any (v_rm))
  ) then
    return json_build_object('ok', false, 'error', '財務附檔網址不正確');
  end if;

  if jsonb_array_length(v_add) = 0 and cardinality(v_rm) = 0 then
    return json_build_object('ok', false, 'error', '沒有變更');
  end if;

  select count(*) into v_total
  from public.fin_report_finance_files f
  where f.report_id = p_id and not (f.id = any (v_rm));
  if v_total + jsonb_array_length(v_add) > 10 then
    return json_build_object('ok', false, 'error', '財務附檔最多 10 個');
  end if;

  delete from public.fin_report_finance_files where report_id = p_id and id = any (v_rm);
  insert into public.fin_report_finance_files (report_id, path, name, kind, public_url, uploaded_by)
  select p_id, e.v->>'path', e.v->>'name', e.v->>'kind', e.v->>'url', '財務後台'
  from jsonb_array_elements(v_add) with ordinality as e(v, n)
  order by e.n;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

-- =====================================================================
-- 7. 後台編輯緊急聯絡人（處長 12/14 16:48：包租要跑金流的案件要可以輸入緊急聯絡人）
--    payload 存扁平純量欄位：emergencyCount、emergencyName1／emergencyRelation1／emergencyPhone1 … 最多 5 組
--    （fin_report_resubmit_edit 只合併純量與字串陣列，object 陣列會被忽略，所以不用 [{...}]）
--    只動 payload；status 不變；不發 LINE。
-- =====================================================================
create or replace function public.fin_report_admin_set_emergency_contacts(
  p_secret text,
  p_id bigint,
  p_contacts jsonb
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_row public.fin_reports;
  v_now text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_item jsonb;
  v_idx bigint;
  v_n int := 0;
  v_name text;
  v_rel text;
  v_phone text;
  v_flat jsonb := '{}'::jsonb;
  v_payload jsonb;
  v_log jsonb;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if p_contacts is null or jsonb_typeof(p_contacts) <> 'array' then
    return json_build_object('ok', false, 'error', '緊急聯絡人格式不正確');
  end if;
  if jsonb_array_length(p_contacts) > 5 then
    return json_build_object('ok', false, 'error', '緊急聯絡人最多 5 組');
  end if;

  select * into v_row from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if btrim(coalesce(v_row.issue_type, '')) <> '社宅包租金流相關(進件、解約或資料異動)' then
    return json_build_object('ok', false, 'error', '只有社宅包租金流相關案件可以編輯緊急聯絡人');
  end if;

  -- ① 先驗證全部輸入（三欄皆空略過；部分空 → 錯誤；長度與電話格式同前端）
  for v_item, v_idx in
    select t.e, t.o from jsonb_array_elements(p_contacts) with ordinality as t(e, o) order by t.o
  loop
    if jsonb_typeof(v_item) <> 'object' then
      return json_build_object('ok', false, 'error', '緊急聯絡人 ' || v_idx || ' 格式不正確');
    end if;
    v_name  := btrim(regexp_replace(coalesce(v_item->>'name', ''), '\s+', ' ', 'g'));
    v_rel   := btrim(regexp_replace(coalesce(v_item->>'relation', ''), '\s+', ' ', 'g'));
    v_phone := btrim(regexp_replace(coalesce(v_item->>'phone', ''), '\s+', ' ', 'g'));
    if v_name = '' and v_rel = '' and v_phone = '' then
      continue;
    end if;
    if v_name = '' or v_rel = '' or v_phone = '' then
      return json_build_object('ok', false, 'error', '請完整填寫緊急聯絡人 ' || v_idx);
    end if;
    if char_length(v_name) > 40 then
      return json_build_object('ok', false, 'error', '緊急聯絡人 ' || v_idx || ' 的姓名最多 40 字');
    end if;
    if char_length(v_rel) > 40 then
      return json_build_object('ok', false, 'error', '緊急聯絡人 ' || v_idx || ' 的關係最多 40 字');
    end if;
    if char_length(v_phone) < 6 or char_length(v_phone) > 30
       or v_phone !~* '^([0-9 +()#-]|分機|轉|ext\.?|x)+$'
       or v_phone !~ '[0-9]' then
      return json_build_object('ok', false, 'error', '緊急聯絡人 ' || v_idx || ' 的電話格式不正確（6–30 字，只能有數字、空白、-、+、( )、#、分機）');
    end if;
    v_n := v_n + 1;
    v_flat := v_flat || jsonb_build_object(
      'emergencyName' || v_n, v_name,
      'emergencyRelation' || v_n, v_rel,
      'emergencyPhone' || v_n, v_phone
    );
  end loop;

  -- ② 移除舊的 emergencyCount／emergencyName|Relation|PhoneN（emergencyEditLog 保留），再寫入新的扁平欄位
  v_payload := case when jsonb_typeof(v_row.payload) = 'object' then v_row.payload else '{}'::jsonb end;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
    into v_payload
  from jsonb_each(v_payload) e
  where e.key !~ '^emergency(Count|(Name|Relation|Phone)[0-9]+)$';
  v_log := case when jsonb_typeof(v_payload->'emergencyEditLog') = 'array' then v_payload->'emergencyEditLog' else '[]'::jsonb end;
  v_payload := v_payload || v_flat || jsonb_build_object(
    'emergencyCount', v_n,
    'emergencyEditLog', v_log || jsonb_build_array(jsonb_build_object('at', v_now, 'by', '財務後台'))
  );

  update public.fin_reports
     set payload = v_payload
   where id = p_id
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

-- =====================================================================
-- 權限：先全部收回，再只開放對外的
-- =====================================================================
revoke all on function public.fin_report_delete_own(text, bigint) from public, anon, authenticated;
revoke all on function public.fin_report_admin_set_status_v2(text, bigint, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.fin_report_admin_cancel_stop(text, bigint, text, boolean) from public, anon, authenticated;
revoke all on function public.fin_report_admin_prepare_upload(text, text) from public, anon, authenticated;
revoke all on function public.fin_report_admin_files_clean(jsonb) from public, anon, authenticated;
revoke all on function public.fin_report_admin_set_files(text, bigint, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.fin_report_admin_set_emergency_contacts(text, bigint, jsonb) from public, anon, authenticated;

grant execute on function public.fin_report_delete_own(text, bigint) to anon, authenticated;
grant execute on function public.fin_report_admin_set_status_v2(text, bigint, text, text, jsonb) to anon, authenticated;
grant execute on function public.fin_report_admin_cancel_stop(text, bigint, text, boolean) to anon, authenticated;
grant execute on function public.fin_report_admin_prepare_upload(text, text) to anon, authenticated;
grant execute on function public.fin_report_admin_set_files(text, bigint, jsonb, jsonb) to anon, authenticated;
grant execute on function public.fin_report_admin_set_emergency_contacts(text, bigint, jsonb) to anon, authenticated;
-- fin_report_admin_files_clean 只給內部（postgres／service_role，擁有者預設即有）
grant execute on function public.fin_report_admin_files_clean(jsonb) to service_role;

commit;
