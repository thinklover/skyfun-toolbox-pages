-- T-279（草稿，未執行）財會專區「預計出帳日期」（12/31 11:14 為倢核准套用；由人工執行，本機只有 PGlite 測試、不連線）
-- 2026-12-31 為倢：「財務按結案要跳出預計出帳日期才可以結案送出 然後前台的案件也要有出現預計出帳時間」
-- 2026-12-31 11:14 為倢：領據照會完成／金流明細表調閱申請（含舊名「補件與資料查詢」）／止付通知／社宅催收管理相關問題／商辦部
--   結案「不用填」；必填檢查只放在前端，資料庫只負責儲存。
--
-- 內容（單一交易）：
--   1. public.fin_reports 新增 expected_pay_date date（可為 null；舊資料不動，舊結案件維持 null）
--   2. 三個結案入口改為「多一個參數 p_expected_pay_date text default null」，伺服器端只檢查「有帶」的日期：
--        fin_report_bo_set_status(text,bigint,text,text,jsonb)       → (text,bigint,text,text,jsonb,text)
--        fin_report_finance_set_status(text,bigint,text,text,jsonb)  → (text,bigint,text,text,jsonb,text)
--        fin_report_admin_set_status(text,bigint,text)               → (text,bigint,text,text)
--      作法是 DROP 舊簽名再 CREATE 新簽名（同名只留一個 → 不會有 PGRST203 多載歧義）。
--      新參數放最後且有預設值：舊前端用原本的具名參數呼叫仍會對到新函式；
--        * 開始處理／退回待處理：照常成功（不需要日期）
--        * 結案沒帶／空白日期 → 照常結案；expected_pay_date 保留原值（第一次結案原值就是 null；
--          避免舊呼叫把已存日期清掉）
--        * 結案有帶日期 → 檢查格式（YYYY-MM-DD、真實日期）與範圍（2000～2099），無效回 pay_date_invalid、不結案
--        * 開始處理／退回待處理帶日期 → 回 pay_date_not_close
--   3. 讀取：fin_report_row_json、fin_report_mine、fin_report_cs_readonly_detail 回傳 expectedPayDate（'YYYY-MM-DD' 字串或 null）
--      （CREATE OR REPLACE 同簽名，owner／權限／comment 不變）
--
-- 防覆蓋：開頭比對 7 個既有函式的 md5(pg_get_functiondef)（＝ 2026-12-31 唯讀匯出值），任何一個不符就中止整個交易。
-- 權限：新簽名函式建立後先全部 revoke，再依原 ACL 逐一 grant（含 PUBLIC 有／沒有），最後驗證 owner／SECURITY DEFINER／search_path／ACL。
-- 不動：觸發器 fin_report_history_*、fin_report_reject_notify、編輯權限、任何 LINE 收件人。
-- 建議：psql -v ON_ERROR_STOP=1 -f sql/apply.sql（Supabase SQL editor 也可整段執行）

begin;

-- ===== 0. 防覆蓋檢查 =====
do $guard$
declare
  r record;
  v_oid oid;
  v_md5 text;
  v_type text;
begin
  perform pg_advisory_xact_lock(hashtext('T-279 fin pay date'));

  for r in
    select * from (values
      ('public.fin_report_bo_set_status(text,bigint,text,text,jsonb)',      '26cb0f84b4c9147095c80d0033b5f939'),
      ('public.fin_report_finance_set_status(text,bigint,text,text,jsonb)', '70994e2a21d2bec2da81069d563a237d'),
      ('public.fin_report_admin_set_status(text,bigint,text)',              '0c8e6b4a9637bf6fa7c88a6f26d356ad'),
      ('public.fin_report_row_json(public.fin_reports)',                    'ce33fb088816c274212566f3cb0594cd'),
      ('public.fin_report_mine(text)',                                      '65fa9b6201731cd27c75f1d8a12ac07b'),
      ('public.fin_report_cs_readonly_detail(text,bigint)',                 '79f163c9a8e4c40a084ccf7c221040d5'),
      -- 不修改，只確認觸發器函式仍是 T-126 版（歷程「結案」列的操作人／備註來源假設）
      ('public.fin_report_history_capture()',                               '90924c361a8a0db914466908e9e0c2e8')
    ) t(sig, want)
  loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then
      raise exception 'T-279 中止：找不到 %（可能已套用過或被改名），未做任何修改', r.sig;
    end if;
    select md5(pg_get_functiondef(v_oid)) into v_md5;
    if v_md5 is distinct from r.want then
      raise exception 'T-279 中止：% 的 md5 為 %，與匯出時 % 不同（有人改過），未做任何修改', r.sig, v_md5, r.want;
    end if;
  end loop;

  -- 新簽名不可已存在（避免同名多載）
  if to_regprocedure('public.fin_report_bo_set_status(text,bigint,text,text,jsonb,text)') is not null
     or to_regprocedure('public.fin_report_finance_set_status(text,bigint,text,text,jsonb,text)') is not null
     or to_regprocedure('public.fin_report_admin_set_status(text,bigint,text,text)') is not null then
    raise exception 'T-279 中止：新簽名函式已存在（可能已套用過），未做任何修改';
  end if;
  -- 同名函式只能各有一個（目前的舊簽名）
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in ('fin_report_bo_set_status', 'fin_report_finance_set_status', 'fin_report_admin_set_status')) <> 3 then
    raise exception 'T-279 中止：三個 set_status 函式出現多載，未做任何修改';
  end if;

  -- 欄位：不存在 → 下面新增；已存在（例如之前套用後 rollback 保留資料）必須是 date
  select format_type(a.atttypid, a.atttypmod) into v_type
    from pg_attribute a
   where a.attrelid = 'public.fin_reports'::regclass and a.attname = 'expected_pay_date' and not a.attisdropped;
  if v_type is not null and v_type <> 'date' then
    raise exception 'T-279 中止：fin_reports.expected_pay_date 已存在但型別是 %，未做任何修改', v_type;
  end if;
  if v_type is not null then
    raise notice 'T-279：fin_reports.expected_pay_date 已存在（保留既有資料），只更新函式';
  end if;
end
$guard$;

-- ===== 1. 欄位 =====
alter table public.fin_reports add column if not exists expected_pay_date date;
comment on column public.fin_reports.expected_pay_date is
  'T-279 預計出帳日期（財務結案時填寫；哪些類別必填由前端判斷；台灣日期，無時區）。舊結案件與豁免類別未填者為 null。退回待處理時保留原值（另記入 payload.statusResetLog）；重新結案有帶日期時以新日期覆蓋，沒帶則保留原值。';

-- ===== 2. 結案入口（DROP 舊簽名 → CREATE 新簽名） =====
drop function public.fin_report_bo_set_status(text, bigint, text, text, jsonb);
drop function public.fin_report_finance_set_status(text, bigint, text, text, jsonb);
drop function public.fin_report_admin_set_status(text, bigint, text);

CREATE FUNCTION public.fin_report_bo_set_status(p_token text, p_id bigint, p_status text, p_note text DEFAULT ''::text, p_finance_files jsonb DEFAULT NULL::jsonb, p_expected_pay_date text DEFAULT NULL::text)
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
  -- T-279 預計出帳日期（'YYYY-MM-DD'，只在結案時可帶；哪些類別必填由前端判斷）
  v_pay_txt text := btrim(coalesce(p_expected_pay_date, ''));
  v_pay date;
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

  -- T-279：結案時可帶預計出帳日期；其他狀態不可帶日期
  --   12/31 11:14 為倢：哪些類別必填由前端判斷，資料庫只負責儲存 → 結案沒帶／空白日期照常結案（保留原值，第一次結案即 null）；
  --   有帶日期才檢查格式與範圍，無效就擋
  if v_status = 'closed' and v_pay_txt <> '' then
    begin
      if v_pay_txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'bad';
      end if;
      v_pay := v_pay_txt::date;
      if to_char(v_pay, 'YYYY-MM-DD') <> v_pay_txt then
        raise exception 'bad';
      end if;
    exception when others then
      return json_build_object('ok', false, 'code', 'pay_date_invalid', 'error', '預計出帳日期格式不正確，請用 YYYY-MM-DD（案件未結案）');
    end;
    if v_pay < date '2000-01-01' or v_pay > date '2099-12-31' then
      return json_build_object('ok', false, 'code', 'pay_date_invalid', 'error', '預計出帳日期需介於 2000-01-01 與 2099-12-31（案件未結案）');
    end if;
  elsif v_status <> 'closed' and v_pay_txt <> '' then
    return json_build_object('ok', false, 'code', 'pay_date_not_close', 'error', '預計出帳日期只能在結案時填寫');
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
    ) || case when v_row.expected_pay_date is not null
              then jsonb_build_object('expectedPayDate', to_char(v_row.expected_pay_date, 'YYYY-MM-DD'))
              else '{}'::jsonb end);
    -- reject_reason／rejected_*／review_note／財務提供檔案／expected_pay_date 都保留不刪；只清 handled_*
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
         review_note = case when v_status = 'closed' then v_note else review_note end,
         expected_pay_date = case when v_status = 'closed' then coalesce(v_pay, expected_pay_date) else expected_pay_date end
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

CREATE FUNCTION public.fin_report_finance_set_status(p_token text, p_id bigint, p_status text, p_note text DEFAULT ''::text, p_finance_files jsonb DEFAULT NULL::jsonb, p_expected_pay_date text DEFAULT NULL::text)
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
  -- T-279 預計出帳日期（'YYYY-MM-DD'，只在結案時可帶；哪些類別必填由前端判斷）
  v_pay_txt text := btrim(coalesce(p_expected_pay_date, ''));
  v_pay date;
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

  -- T-279：結案（通過）時可帶預計出帳日期；處理中不可帶日期
  --   12/31 11:14 為倢：哪些類別必填由前端判斷，資料庫只負責儲存 → 結案沒帶／空白日期照常結案（保留原值，第一次結案即 null）；
  --   有帶日期才檢查格式與範圍，無效就擋
  if v_status = 'closed' and v_pay_txt <> '' then
    begin
      if v_pay_txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'bad';
      end if;
      v_pay := v_pay_txt::date;
      if to_char(v_pay, 'YYYY-MM-DD') <> v_pay_txt then
        raise exception 'bad';
      end if;
    exception when others then
      return json_build_object('ok', false, 'code', 'pay_date_invalid', 'error', '預計出帳日期格式不正確，請用 YYYY-MM-DD（案件未結案）');
    end;
    if v_pay < date '2000-01-01' or v_pay > date '2099-12-31' then
      return json_build_object('ok', false, 'code', 'pay_date_invalid', 'error', '預計出帳日期需介於 2000-01-01 與 2099-12-31（案件未結案）');
    end if;
  elsif v_status <> 'closed' and v_pay_txt <> '' then
    return json_build_object('ok', false, 'code', 'pay_date_not_close', 'error', '預計出帳日期只能在結案時填寫');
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
      review_note = case when v_status = 'closed' then v_note else review_note end,
      expected_pay_date = case when v_status = 'closed' then coalesce(v_pay, expected_pay_date) else expected_pay_date end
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

CREATE FUNCTION public.fin_report_admin_set_status(p_secret text, p_id bigint, p_status text, p_expected_pay_date text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_status text := lower(trim(coalesce(p_status, '')));
  v_row public.fin_reports;
  v_cur text;
  -- T-279 預計出帳日期（'YYYY-MM-DD'，只在結案時可帶；哪些類別必填由前端判斷）
  v_pay_txt text := btrim(coalesce(p_expected_pay_date, ''));
  v_pay date;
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

  -- T-279：結案時可帶預計出帳日期；處理中不可帶日期
  --   12/31 11:14 為倢：哪些類別必填由前端判斷，資料庫只負責儲存 → 結案沒帶／空白日期照常結案（保留原值，第一次結案即 null）；
  --   有帶日期才檢查格式與範圍，無效就擋
  if v_status = 'closed' and v_pay_txt <> '' then
    begin
      if v_pay_txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'bad';
      end if;
      v_pay := v_pay_txt::date;
      if to_char(v_pay, 'YYYY-MM-DD') <> v_pay_txt then
        raise exception 'bad';
      end if;
    exception when others then
      return json_build_object('ok', false, 'code', 'pay_date_invalid', 'error', '預計出帳日期格式不正確，請用 YYYY-MM-DD（案件未結案）');
    end;
    if v_pay < date '2000-01-01' or v_pay > date '2099-12-31' then
      return json_build_object('ok', false, 'code', 'pay_date_invalid', 'error', '預計出帳日期需介於 2000-01-01 與 2099-12-31（案件未結案）');
    end if;
  elsif v_status <> 'closed' and v_pay_txt <> '' then
    return json_build_object('ok', false, 'code', 'pay_date_not_close', 'error', '預計出帳日期只能在結案時填寫');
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
      handled_by = case when v_status = 'closed' then '財務後台' else handled_by end,
      expected_pay_date = case when v_status = 'closed' then coalesce(v_pay, expected_pay_date) else expected_pay_date end
  where id = p_id
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$;

-- 權限：新建函式預設會給 PUBLIC（以及 Supabase 預設權限給 anon／authenticated／service_role），先全收回再照原 ACL 給
alter function public.fin_report_bo_set_status(text, bigint, text, text, jsonb, text) owner to postgres;
alter function public.fin_report_finance_set_status(text, bigint, text, text, jsonb, text) owner to postgres;
alter function public.fin_report_admin_set_status(text, bigint, text, text) owner to postgres;

revoke all on function public.fin_report_bo_set_status(text, bigint, text, text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.fin_report_finance_set_status(text, bigint, text, text, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.fin_report_admin_set_status(text, bigint, text, text) from public, anon, authenticated, service_role;

-- 原 ACL：{postgres=X/postgres,service_role=X/postgres,anon=X/postgres,authenticated=X/postgres}（沒有 PUBLIC）
grant execute on function public.fin_report_bo_set_status(text, bigint, text, text, jsonb, text) to anon, authenticated, service_role;
-- 原 ACL：{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}（有 PUBLIC）
grant execute on function public.fin_report_finance_set_status(text, bigint, text, text, jsonb, text) to public, anon, authenticated, service_role;
-- 原 ACL：{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}（有 PUBLIC）
grant execute on function public.fin_report_admin_set_status(text, bigint, text, text) to public, anon, authenticated, service_role;

-- ===== 3. 讀取路徑（同簽名 CREATE OR REPLACE；owner／ACL／comment 不變） =====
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
    -- T-279 預計出帳日期：'YYYY-MM-DD' 字串（不經時區）；舊件 null
    'expectedPayDate', to_char(r.expected_pay_date, 'YYYY-MM-DD'),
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
            -- T-279 預計出帳日期：'YYYY-MM-DD' 字串（不經時區）；舊件 null
            'expectedPayDate', to_char(r.expected_pay_date, 'YYYY-MM-DD'),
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
      -- T-279 預計出帳日期：'YYYY-MM-DD' 字串（不經時區）；舊件 null
      'expectedPayDate', to_char(r.expected_pay_date, 'YYYY-MM-DD'),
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

-- ===== 4. 套用後驗證（不符就整個交易中止） =====
do $verify$
declare
  r record;
  v_oid oid;
  v_got text;
  v_owner text;
  v_secdef boolean;
  v_cfg text[];
begin
  for r in
    select * from (values
      ('public.fin_report_bo_set_status(text,bigint,text,text,jsonb,text)',      'anon,authenticated,postgres,service_role'),
      ('public.fin_report_finance_set_status(text,bigint,text,text,jsonb,text)', 'PUBLIC,anon,authenticated,postgres,service_role'),
      ('public.fin_report_admin_set_status(text,bigint,text,text)',              'PUBLIC,anon,authenticated,postgres,service_role')
    ) t(sig, want)
  loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then
      raise exception 'T-279 驗證失敗：找不到 %', r.sig;
    end if;
    select pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig into v_owner, v_secdef, v_cfg
      from pg_proc p where p.oid = v_oid;
    if v_owner <> 'postgres' or not v_secdef or v_cfg is distinct from array['search_path=public'] then
      raise exception 'T-279 驗證失敗：% owner=% secdef=% config=%', r.sig, v_owner, v_secdef, v_cfg;
    end if;
    select string_agg(g.name, ',' order by g.name collate "C")
      into v_got
      from (select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee)::text end as name
              from pg_proc p, aclexplode(p.proacl) a
             where p.oid = v_oid and a.privilege_type = 'EXECUTE') g;
    if v_got is distinct from r.want then
      raise exception 'T-279 驗證失敗：% EXECUTE 權限為 %，應為 %', r.sig, v_got, r.want;
    end if;
  end loop;

  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in ('fin_report_bo_set_status', 'fin_report_finance_set_status', 'fin_report_admin_set_status')) <> 3 then
    raise exception 'T-279 驗證失敗：set_status 函式出現多載';
  end if;
end
$verify$;

commit;

notify pgrst, 'reload schema';
