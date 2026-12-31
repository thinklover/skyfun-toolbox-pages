-- T-279（草稿，未執行）回滾「預計出帳日期」
-- 由 sql/test/build-rollback.mjs 產生；原函式定義逐字取自 db/fn/（2026-12-31 線上唯讀匯出）。
--
-- 做什麼（單一交易）：
--   1. 防覆蓋：6 個 T-279 版函式的 md5(prosrc) 必須等於 apply.sql 的版本，否則中止、不做任何修改
--   2. DROP 新簽名 set_status（6／6／4 參數）→ 以原文重建舊簽名（5／5／3 參數），owner／權限照原 ACL（含 PUBLIC 有／沒有）
--   3. fin_report_row_json／fin_report_mine／fin_report_cs_readonly_detail 以原文 CREATE OR REPLACE
--   4. 驗證：6 個函式 md5(pg_get_functiondef) 與匯出值完全相同、ACL／SECURITY DEFINER／search_path 與原本相同
--
-- 已存的預計出帳日期（資料）怎麼處理：
--   * 預設「保留」public.fin_reports.expected_pay_date 欄位與資料，不刪任何資料。
--     舊函式不會讀寫這個欄位，所以回滾後畫面不再顯示日期、也不再要求填日期，但資料仍在；之後若重新套用 apply.sql 會沿用。
--   * 若確定要連欄位一起移除，請「先備份」再另外手動執行（本檔不執行）：
--       create table public.fin_reports_pay_date_bak_t279 as
--         select id, expected_pay_date from public.fin_reports where expected_pay_date is not null;
--       alter table public.fin_reports drop column expected_pay_date;
--     （備份表用完請自行 drop，或 enable row level security）
--   * payload.statusResetLog 內的 expectedPayDate 紀錄同樣保留（只是 JSON 內多一個 key，舊畫面不顯示）。
-- 注意：回滾後正式前端若已是 T-279 版，結案會出現「預計出帳日期功能尚未啟用，案件未結案」— 請一併把前端回到前一版。
-- 建議：psql -v ON_ERROR_STOP=1 -f sql/rollback.sql

begin;

do $guard$
declare
  r record;
  v_oid oid;
  v_md5 text;
begin
  perform pg_advisory_xact_lock(hashtext('T-279 fin pay date'));
  for r in
    select * from (values
      ('public.fin_report_bo_set_status(text,bigint,text,text,jsonb,text)',      'c57068ad481dc9c673bda35bf6afb676'),
      ('public.fin_report_finance_set_status(text,bigint,text,text,jsonb,text)', '43a19c0efe1e28297fcaa37b01ec78d5'),
      ('public.fin_report_admin_set_status(text,bigint,text,text)',              '4be8189235132e0ea59a46eb3fa062e0'),
      ('public.fin_report_row_json(public.fin_reports)',                         '73410516c3c7e7fcb4aacf445c7d15c5'),
      ('public.fin_report_mine(text)',                                           '01a6fa7e6e1bb739f2d6193461e6e596'),
      ('public.fin_report_cs_readonly_detail(text,bigint)',                      '329b913b9090c6484b75383db17f80b7')
    ) t(sig, want)
  loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then
      raise exception 'T-279 回滾中止：找不到 %（可能尚未套用或已回滾），未做任何修改', r.sig;
    end if;
    select md5(p.prosrc) into v_md5 from pg_proc p where p.oid = v_oid;
    if v_md5 is distinct from r.want then
      raise exception 'T-279 回滾中止：% 的內容 md5 為 %，不是 T-279 版 %（套用後又被改過），未做任何修改', r.sig, v_md5, r.want;
    end if;
  end loop;
  if to_regprocedure('public.fin_report_bo_set_status(text,bigint,text,text,jsonb)') is not null
     or to_regprocedure('public.fin_report_finance_set_status(text,bigint,text,text,jsonb)') is not null
     or to_regprocedure('public.fin_report_admin_set_status(text,bigint,text)') is not null then
    raise exception 'T-279 回滾中止：舊簽名函式已存在（會變成多載），未做任何修改';
  end if;
end
$guard$;

drop function public.fin_report_bo_set_status(text, bigint, text, text, jsonb, text);
drop function public.fin_report_finance_set_status(text, bigint, text, text, jsonb, text);
drop function public.fin_report_admin_set_status(text, bigint, text, text);

-- ===== 原文：fin_report_bo_set_status（md5=26cb0f84b4c9147095c80d0033b5f939） =====
CREATE OR REPLACE FUNCTION public.fin_report_bo_set_status(p_token text, p_id bigint, p_status text, p_note text DEFAULT ''::text, p_finance_files jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_gate json := public.fin_report_bo_gate(p_token);
  v_actor text;
  v_status text := lower(trim(coalesce(p_status, '')));
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_row public.fin_reports;
  v_cur text;
  v_ff_has boolean := false;
  v_ff jsonb := '[]'::jsonb;
  v_log jsonb;
begin
  if not coalesce((v_gate->>'ok')::boolean, false) then
    return v_gate;
  end if;
  v_actor := v_gate->>'name';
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
      'by', v_actor,
      'note', left(trim(coalesce(p_note, '')), 500)
    ));
    -- reject_reason／rejected_*／review_note／財務提供檔案都保留不刪；只清 handled_*
    update public.fin_reports
       set status = 'submitted',
           handled_at = null,
           handled_by = '',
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
      v_ff := public.fin_report_bo_files_clean(p_finance_files);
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
         handled_by = case when v_status = 'closed' then v_actor else handled_by end,
         review_note = case when v_status = 'closed' then v_note else review_note end
   where id = p_id
  returning * into v_row;

  if v_ff_has and v_status = 'closed' then
    insert into public.fin_report_finance_files (report_id, path, name, kind, public_url, uploaded_by)
    select p_id, e.v->>'path', e.v->>'name', e.v->>'kind', e.v->>'url', v_actor
    from jsonb_array_elements(v_ff) with ordinality as e(v, n)
    order by e.n;
  end if;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

-- ===== 原文：fin_report_finance_set_status（md5=70994e2a21d2bec2da81069d563a237d） =====
CREATE OR REPLACE FUNCTION public.fin_report_finance_set_status(p_token text, p_id bigint, p_status text, p_note text DEFAULT ''::text, p_finance_files jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_status text := lower(trim(coalesce(p_status, '')));
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_row public.fin_reports;
  v_cur text;
  v_actor text;
  -- 12/10 金流明細表調閱申請：財務通過時可附「財務提供檔案」
  v_ff_has boolean := false;
  v_ff jsonb := '[]'::jsonb;
begin
  -- T-256：客服部／陳品蓁 財會一律唯讀（原本就有財會權限者，如賴言甫，不受影響；見 fin_report_cs_readonly_user）
  if public.fin_report_cs_readonly_user(public.admin_qa_user_id(p_token)) or public.fin_report_cs_finance_denied(public.admin_qa_user_id(p_token)) then
    return json_build_object('ok', false, 'code', 'readonly', 'error', '唯讀模式：此帳號在財會專區只能查看負責區域的案件，不能送件、補件、編輯、刪除、改狀態或上傳附件');
  end if;
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not (public.fin_report_is_finance(v_uid) or public.fin_report_is_leader(v_uid)) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可操作');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_status not in ('processing', 'closed') then
    return json_build_object('ok', false, 'error', '狀態僅能設為 processing 或 closed');
  end if;
  -- 12/10 處長（10:13、10:28）：處理中（processing）與通過（closed）都只限財務部與簡為倢／黃怡婷／邱奕棋
  if not public.fin_report_can_approve_reject(v_uid) then
    return json_build_object('ok', false, 'error',
      case when v_status = 'closed' then '僅財務部與指定人員可通過' else '僅財務部與指定人員可改為處理中' end);
  end if;

  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if not coalesce(public.fin_report_can_touch(v_uid, v_row), false) then
    return json_build_object('ok', false, 'error', '只能處理自己與代理對象的案件');
  end if;

  -- 財務提供檔案：先全部驗證（不寫入），狀態也通過檢查後才在 update 之後寫入
  if p_finance_files is not null and jsonb_typeof(p_finance_files) <> 'null' then
    if jsonb_typeof(p_finance_files) <> 'array' then
      return json_build_object('ok', false, 'error', '財務附檔網址不正確');
    end if;
    v_ff_has := jsonb_array_length(p_finance_files) > 0;
  end if;
  if v_ff_has then
    if v_status <> 'closed' then
      return json_build_object('ok', false, 'error', '財務提供檔案只能在通過時附上');
    end if;
    if btrim(coalesce(v_row.issue_type, '')) <> '金流明細表調閱申請' then
      return json_build_object('ok', false, 'error', '此類型案件不需財務提供檔案');
    end if;
    begin
      v_ff := public.fin_report_finance_files_clean(p_finance_files, v_uid);
    exception when raise_exception then
      return json_build_object('ok', false, 'error', sqlerrm);
    end;
  end if;

  v_cur := coalesce(nullif(v_row.status, ''), 'submitted');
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

  v_actor := public.fin_report_finance_actor_name(v_uid);

  update public.fin_reports
  set status = v_status,
      handled_at = case when v_status = 'closed' then now() else handled_at end,
      handled_by = case when v_status = 'closed' then v_actor else handled_by end,
      review_note = case when v_status = 'closed' then v_note else review_note end
  where id = p_id
  returning * into v_row;

  if v_ff_has and v_status = 'closed' then
    insert into public.fin_report_finance_files (report_id, path, name, kind, public_url, uploaded_by)
    select p_id, e.v->>'path', e.v->>'name', e.v->>'kind', e.v->>'url', v_actor
    from jsonb_array_elements(v_ff) with ordinality as e(v, n)
    order by e.n;
  end if;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

-- ===== 原文：fin_report_admin_set_status（md5=0c8e6b4a9637bf6fa7c88a6f26d356ad） =====
CREATE OR REPLACE FUNCTION public.fin_report_admin_set_status(p_secret text, p_id bigint, p_status text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_status text := lower(trim(coalesce(p_status, '')));
  v_row public.fin_reports;
  v_cur text;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_status not in ('processing', 'closed') then
    return json_build_object('ok', false, 'error', '狀態僅能設為 processing 或 closed');
  end if;

  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  v_cur := coalesce(nullif(v_row.status, ''), 'submitted');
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
      handled_by = case when v_status = 'closed' then '財務後台' else handled_by end
  where id = p_id
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

alter function public.fin_report_bo_set_status(text, bigint, text, text, jsonb) owner to postgres;
alter function public.fin_report_finance_set_status(text, bigint, text, text, jsonb) owner to postgres;
alter function public.fin_report_admin_set_status(text, bigint, text) owner to postgres;
revoke all on function public.fin_report_bo_set_status(text, bigint, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.fin_report_finance_set_status(text, bigint, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.fin_report_admin_set_status(text, bigint, text) from public, anon, authenticated, service_role;
-- 原 ACL：{postgres=X/postgres,service_role=X/postgres,anon=X/postgres,authenticated=X/postgres}（沒有 PUBLIC）
grant execute on function public.fin_report_bo_set_status(text, bigint, text, text, jsonb) to anon, authenticated, service_role;
-- 原 ACL：{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
grant execute on function public.fin_report_finance_set_status(text, bigint, text, text, jsonb) to public, anon, authenticated, service_role;
grant execute on function public.fin_report_admin_set_status(text, bigint, text) to public, anon, authenticated, service_role;

-- ===== 原文：fin_report_row_json（md5=ce33fb088816c274212566f3cb0594cd） =====
CREATE OR REPLACE FUNCTION public.fin_report_row_json(r fin_reports)
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
  select json_build_object(
    'id', r.id,
    'createdAt', r.created_at,
    'userName', r.user_name,
    'fullName', r.full_name,
    'office', r.office,
    'issueType', r.issue_type,
    'payload', r.payload,
    'lineError', r.line_error,
    'lineRecipients', r.line_recipients,
    'status', coalesce(nullif(r.status, ''), 'submitted'),
    'rejectReason', coalesce(r.reject_reason, ''),
    'reviewNote', coalesce(r.review_note, ''),
    'rejectedAt', r.rejected_at,
    'rejectedBy', coalesce(r.rejected_by, ''),
    'handledAt', r.handled_at,
    'handledBy', coalesce(r.handled_by, ''),
    'files', coalesce((
      select json_agg(json_build_object(
        'id', f.id,
        'name', f.name,
        'kind', f.kind,
        'url', f.public_url
      ) order by f.id)
      from public.fin_report_files f
      where f.report_id = r.id
    ), '[]'::json),
    'financeFiles', case when coalesce(nullif(r.status, ''), 'submitted') = 'closed'
                         then public.fin_report_finance_files_json(r.id) else '[]'::json end
  );
$function$;

-- ===== 原文：fin_report_mine（md5=65fa9b6201731cd27c75f1d8a12ac07b） =====
CREATE OR REPLACE FUNCTION public.fin_report_mine(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_names text[];
  v_members text[];
  v_mgr_office text;
  v_office_admins text[] := '{}'::text[];
  -- 2026-12-19 為倢「財會專區盧冠云跟陳柏勳要可以看到租賃管理部的案件」
  v_rentmgr boolean := false;
  -- 2026-12-22 T-208 為倢「台中行政與中一～中六處長唯讀互看中一～中六財會案件」
  v_tc16 boolean := false;
  -- 2026-12-22 T-209 為倢「彰一處處長補上『案件地址含彰化』也可唯讀檢視」
  v_ch boolean := false;
  v_lim int := 150;
begin
  -- T-256 2026-12-29 12:23 為倢：陳思蓓、陳品蓁 看不到任何財會案件
  if public.fin_report_cs_finance_denied(public.admin_qa_user_id(p_token)) then
    return json_build_object('ok', false, 'code', 'forbidden', 'error', '此帳號不能查看財會專區案件', 'rows', '[]'::json);
  end if;
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_names := public.fin_report_proxy_names(v_uid);
  v_members := public.fin_report_leader_members(v_uid);
  -- 2026-12-18 為倢「財會專區營業處長要可以看到他們自己營業處的案件」
  v_mgr_office := coalesce(public.fin_report_manager_office(v_uid), '');
  -- 2026-12-19 為倢「根據行政人力明細表可以看到行政是哪個營業處用這樣判斷」：行政代送（office＝行政管理部）的本處案件
  if v_mgr_office <> '' then
    v_office_admins := coalesce(public.fin_report_office_admin_names(v_mgr_office), '{}'::text[]);
  end if;
  v_rentmgr := coalesce(public.fin_report_rentmgr_viewer(v_uid), false);
  v_tc16 := coalesce(public.fin_report_tc16_viewer(v_uid), false);
  v_ch := coalesce(public.fin_report_changhua_viewer(v_uid), false);
  if v_tc16 or v_ch then
    v_lim := 1000;
  end if;
  return json_build_object(
    'ok', true,
    'managerOffice', v_mgr_office,
    'rows', coalesce((
      select json_agg(j.obj order by j.created_at desc, j.id desc)
      from (
        select
          r.created_at,
          r.id,
          case
            when (v_tc16 and (r.user_id = v_uid or r.is_tc16)) or v_ch
              then (o.obj::jsonb || jsonb_build_object('payload', r.payload, 'files', fl.files))::json
            else o.obj
          end as obj
        from (
          select x.*,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_names)
                 ) as is_proxy,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_members)
                 ) as is_member,
                 public.fin_report_in_scope(v_uid, x) as is_area,
                 (cardinality(v_office_admins) > 0 and (
                   regexp_replace(coalesce(x.user_name, ''), '\s', '', 'g') = any (v_office_admins)
                   or regexp_replace(coalesce(x.full_name, ''), '\s', '', 'g') = any (v_office_admins)
                   or exists (
                     select 1 from public.toolbox_accounts a
                     where a.id = x.user_id
                       and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_office_admins)
                   )
                 )) as is_office_admin,
                 (v_rentmgr and public.fin_report_is_rentmgr_case(x)) as is_rentmgr,
                 (case when v_tc16 then coalesce(public.fin_report_is_tc16_case(x), false) else false end) as is_tc16,
                 (case when v_ch then coalesce(public.fin_report_is_changhua_case(x), false) else false end) as is_changhua
          from public.fin_reports x
          where public.fin_report_in_scope(v_uid, x)
             or (v_mgr_office <> '' and regexp_replace(coalesce(x.office, ''), '\s', '', 'g') = v_mgr_office)
             or (cardinality(v_office_admins) > 0 and (
                   regexp_replace(coalesce(x.user_name, ''), '\s', '', 'g') = any (v_office_admins)
                   or regexp_replace(coalesce(x.full_name, ''), '\s', '', 'g') = any (v_office_admins)
                   or exists (
                     select 1 from public.toolbox_accounts a
                     where a.id = x.user_id
                       and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_office_admins)
                   )
                 ))
             or (v_rentmgr and public.fin_report_is_rentmgr_case(x))
             or (case when v_tc16 then coalesce(public.fin_report_is_tc16_case(x), false) else false end)
             or (case when v_ch then coalesce(public.fin_report_is_changhua_case(x), false) else false end)
          order by x.created_at desc, x.id desc
          limit v_lim
        ) r
        cross join lateral (
          select json_build_object(
            'id', r.id,
            'createdAt', r.created_at,
            'issueType', r.issue_type,
            -- 2026-12-19：回傳處所，讓前端搜尋與明細可顯示「租賃管理部」
            'office', coalesce(r.office, ''),
            'status', coalesce(nullif(r.status, ''), 'submitted'),
            'rejectReason', coalesce(r.reject_reason, ''),
            'reviewNote', coalesce(r.review_note, ''),
            'handledAt', r.handled_at,
            'rejectedAt', case when coalesce(nullif(r.status, ''), 'submitted') = 'rejected' then r.rejected_at else null end,
            'rejectedBy', case when coalesce(nullif(r.status, ''), 'submitted') = 'rejected' then coalesce(r.rejected_by, '') else '' end,
            'address', coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''),
            'item', coalesce(
              nullif(r.payload->>'pkgItem', ''),
              nullif(r.payload->>'payItem', ''),
              nullif(r.payload->>'collectItem', ''),
              nullif(r.payload->>'suppItem', ''),
              nullif(r.payload->>'genItem', ''),
              nullif(r.payload->>'officeItem', ''),
              ''
            ),
            'financeFiles', case when coalesce(nullif(r.status, ''), 'submitted') = 'closed'
                                 then public.fin_report_finance_files_json(r.id) else '[]'::json end,
            -- 12/11 處長「財會專區止付新增暫停止付選項」：暫停止付記在 payload（status 不變）；->> 比對字串，不會因奇怪資料 raise
            'stopPaused', coalesce(r.payload->>'stopPaused', '') = 'true',
            'stopPausedAt', case when coalesce(r.payload->>'stopPaused', '') = 'true' then nullif(r.payload->>'stopPausedAt', '') else null end,
            'stopPausedBy', case when coalesce(r.payload->>'stopPaused', '') = 'true' then coalesce(r.payload->>'stopPausedBy', '') else '' end,
            'stopPauseReason', case when coalesce(r.payload->>'stopPaused', '') = 'true' then coalesce(r.payload->>'stopPauseReason', '') else '' end,
            -- 12/11 為倢「商辦部僅開立發票，客戶名字不會在紅框內出現」：address／clientInfo 皆空的商辦部案件，退回該路徑實際填的客戶欄位
            -- 退押：refundClient → invoiceClient → invoiceBuyer；其他：invoiceClient → invoiceBuyer。只採字串／數字；->> 與 jsonb_typeof 不會 raise
            'officeClient', case
              when btrim(coalesce(r.issue_type, '')) = '商辦部'
               and nullif(btrim(coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''), E' \t\r\n　'), '') is null
              then coalesce(
                case when btrim(coalesce(r.payload->>'officeItem', ''), E' \t\r\n　') = '退押'
                      and jsonb_typeof(r.payload->'refundClient') in ('string', 'number')
                     then nullif(btrim(r.payload->>'refundClient', E' \t\r\n　'), '') end,
                case when jsonb_typeof(r.payload->'invoiceClient') in ('string', 'number')
                     then nullif(btrim(r.payload->>'invoiceClient', E' \t\r\n　'), '') end,
                case when jsonb_typeof(r.payload->'invoiceBuyer') in ('string', 'number')
                     then nullif(btrim(r.payload->>'invoiceBuyer', E' \t\r\n　'), '') end,
                '')
              else '' end
          ) as obj
        ) b
        cross join lateral (
          select case
            when r.user_id = v_uid then b.obj
            else (b.obj::jsonb
                  || jsonb_build_object('userName', coalesce(nullif(r.user_name, ''), nullif(r.full_name, ''), ''))
                  || case when r.is_proxy then jsonb_build_object('viaProxy', true)
                          when r.is_member then jsonb_build_object('viaMember', true)
                          when r.is_area then jsonb_build_object('viaArea', true)
                          when v_mgr_office <> ''
                               and regexp_replace(coalesce(r.office, ''), '\s', '', 'g') = v_mgr_office
                            then jsonb_build_object('viaOffice', true)
                          when r.is_office_admin
                            then jsonb_build_object('viaOffice', true)
                          when v_rentmgr and r.is_rentmgr
                            then jsonb_build_object('viaOffice', true)
                          -- T-208：只因中一～中六互看才看到的別人案件 → 只能看
                          when r.is_tc16
                            then jsonb_build_object('viaOffice', true)
                          -- T-209：只因「彰一處處長看地址含彰化」才看到的別人案件 → 只能看
                          when r.is_changhua
                            then jsonb_build_object('viaOffice', true)
                          else jsonb_build_object('viaArea', true) end
                 )::json
          end as obj
        ) o
        cross join lateral (
          -- 附件（格式同 fin_report_row_json 的 files）；只在互看者的中一～中六／本人列、彰一處處長的可見列才查
          select case when (v_tc16 and (r.user_id = v_uid or r.is_tc16)) or v_ch then coalesce((
            select json_agg(json_build_object(
              'id', f.id,
              'name', f.name,
              'kind', f.kind,
              'url', f.public_url
            ) order by f.id)
            from public.fin_report_files f
            where f.report_id = r.id
          ), '[]'::json) else null end as files
        ) fl
      ) j
    ), '[]'::json)
  );
end;
$function$;

-- ===== 原文：fin_report_cs_readonly_detail（md5=79f163c9a8e4c40a084ccf7c221040d5） =====
CREATE OR REPLACE FUNCTION public.fin_report_cs_readonly_detail(p_token text, p_id bigint)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_offices text[] := '{}'::text[];
  v_areas text[] := '{}'::text[];
  v_admins text[] := '{}'::text[];
  o text;
  r public.fin_reports;
  v_status text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'code', 'login', 'error', '請先登入工具箱');
  end if;
  -- 2026-12-29 12:23 為倢：陳思蓓、陳品蓁 看不到任何財會案件（先於唯讀身分判斷）
  if public.fin_report_cs_finance_denied(v_uid) then
    return json_build_object('ok', false, 'code', 'forbidden', 'error', '此帳號不能查看財會專區案件');
  end if;
  if not public.fin_report_cs_readonly_user(v_uid) then
    return json_build_object('ok', false, 'code', 'forbidden', 'error', '此查詢僅供財會專區唯讀帳號使用');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'code', 'not_found', 'error', '找不到此案件，或不在你的負責區域');
  end if;

  -- 負責區域：與 fin_report_cs_readonly 相同的整理規則
  select coalesce(array(
           select distinct regexp_replace(x, '\s', '', 'g')
             from unnest(s.offices) x
            where regexp_replace(coalesce(x, ''), '\s', '', 'g') <> ''), '{}'::text[]),
         coalesce(array(
           select distinct btrim(x)
             from unnest(s.areas) x
            where btrim(coalesce(x, '')) in ('北區', '中區', '南區')), '{}'::text[])
    into v_offices, v_areas
    from public.fin_report_cs_viewer_scopes s
   where s.account_id = v_uid;
  v_offices := coalesce(v_offices, '{}'::text[]);
  v_areas := coalesce(v_areas, '{}'::text[]);

  if cardinality(v_offices) = 0 and cardinality(v_areas) = 0 then
    return json_build_object('ok', true, 'configured', false,
      'message', '唯讀模式：尚未設定負責區域，請洽管理員');
  end if;

  foreach o in array v_offices loop
    if o <> '行政管理部' then
      v_admins := v_admins || coalesce(public.fin_report_office_admin_names(o), '{}'::text[]);
    end if;
  end loop;

  select * into r from public.fin_reports where id = p_id;
  if not found or not coalesce(public.fin_report_cs_readonly_match(r, v_offices, v_areas, v_admins), false) then
    return json_build_object('ok', false, 'code', 'not_found', 'error', '找不到此案件，或不在你的負責區域');
  end if;

  v_status := coalesce(nullif(r.status, ''), 'submitted');

  return json_build_object('ok', true, 'configured', true,
    'row', json_build_object(
      'id', r.id,
      'createdAt', r.created_at,
      'userName', coalesce(r.user_name, ''),
      'fullName', coalesce(r.full_name, ''),
      'office', coalesce(r.office, ''),
      'area', coalesce(public.fin_report_case_area(r), ''),
      'issueType', coalesce(r.issue_type, ''),
      'payload', case when jsonb_typeof(r.payload) = 'object' then r.payload else '{}'::jsonb end,
      'status', v_status,
      'rejectReason', coalesce(r.reject_reason, ''),
      'rejectedAt', r.rejected_at,
      'rejectedBy', coalesce(r.rejected_by, ''),
      'reviewNote', coalesce(r.review_note, ''),
      'handledAt', r.handled_at,
      'handledBy', coalesce(r.handled_by, ''),
      'files', coalesce((
        select json_agg(json_build_object(
          'id', f.id,
          'name', coalesce(f.name, ''),
          'kind', coalesce(f.kind, ''),
          'url', case when btrim(coalesce(f.public_url, '')) ~* '^https://' then btrim(f.public_url) else '' end
        ) order by f.id)
        from public.fin_report_files f
        where f.report_id = r.id
      ), '[]'::json),
      -- 既有規則：財會附件只在已結案時提供（同 fin_report_row_json）
      'financeFiles', case when v_status = 'closed' then coalesce((
        select json_agg(json_build_object(
          'id', f.id,
          'name', coalesce(f.name, ''),
          'kind', coalesce(f.kind, ''),
          'url', case when btrim(coalesce(f.public_url, '')) ~* '^https://' then btrim(f.public_url) else '' end
        ) order by f.id)
        from public.fin_report_finance_files f
        where f.report_id = r.id
      ), '[]'::json) else '[]'::json end
    ));
end;
$function$;

do $verify$
declare
  r record;
  v_oid oid;
  v_md5 text;
  v_got text;
begin
  for r in
    select * from (values
      ('public.fin_report_bo_set_status(text,bigint,text,text,jsonb)',      '26cb0f84b4c9147095c80d0033b5f939',   'anon,authenticated,postgres,service_role'),
      ('public.fin_report_finance_set_status(text,bigint,text,text,jsonb)', '70994e2a21d2bec2da81069d563a237d',  'PUBLIC,anon,authenticated,postgres,service_role'),
      ('public.fin_report_admin_set_status(text,bigint,text)',              '0c8e6b4a9637bf6fa7c88a6f26d356ad',  'PUBLIC,anon,authenticated,postgres,service_role'),
      ('public.fin_report_row_json(public.fin_reports)',                    'ce33fb088816c274212566f3cb0594cd',  'PUBLIC,anon,authenticated,postgres,service_role'),
      ('public.fin_report_mine(text)',                                      '65fa9b6201731cd27c75f1d8a12ac07b', 'PUBLIC,anon,authenticated,postgres,service_role'),
      ('public.fin_report_cs_readonly_detail(text,bigint)',                 '79f163c9a8e4c40a084ccf7c221040d5',  'anon,authenticated,postgres,service_role')
    ) t(sig, want_md5, want_acl)
  loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then
      raise exception 'T-279 回滾驗證失敗：找不到 %', r.sig;
    end if;
    select md5(pg_get_functiondef(v_oid)) into v_md5;
    if v_md5 is distinct from r.want_md5 then
      raise exception 'T-279 回滾驗證失敗：% md5=%，應為 %', r.sig, v_md5, r.want_md5;
    end if;
    select string_agg(g.name, ',' order by g.name collate "C") into v_got
      from (select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end as name
              from pg_proc p, aclexplode(p.proacl) a
             where p.oid = v_oid and a.privilege_type = 'EXECUTE') g;
    if v_got is distinct from r.want_acl then
      raise exception 'T-279 回滾驗證失敗：% EXECUTE 權限為 %，應為 %', r.sig, v_got, r.want_acl;
    end if;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in ('fin_report_bo_set_status', 'fin_report_finance_set_status', 'fin_report_admin_set_status')) <> 3 then
    raise exception 'T-279 回滾驗證失敗：set_status 函式出現多載';
  end if;
end
$verify$;

commit;

notify pgrst, 'reload schema';
