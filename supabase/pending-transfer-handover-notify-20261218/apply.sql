-- 處長代管案件移轉：轉客服（單筆／批次＋LINE 彙整通知客服）＋展開區「備註」（2026-12-18 處長 為倢）
-- 狀態：pending，尚未套用。等處長說「套用」才可在共用 Supabase xpbownhiedurytlyqszu 執行。
-- 前提：supabase/pending-escrow-handover/、pending-escrow-handover-300yi-20261214/、pending-escrow-no-complaint-20261217/、
--       pending-fin-reject-notify-20261210/（fin_report_push_accounts）已套用。
-- 可重複執行（冪等）。完整還原見 rollback.sql。
--
-- 1. public.escrow_handover_checks 新增 6 欄：note、transferred_to_cs_at、transferred_to_cs_by、transferred_to_cs_by_name、
--    cs_notify_status（CHECK sent／not_bound／failed／test_mode）、cs_notify_error
-- 2. escrow_handover_list／escrow_handover_set：回傳物件多帶 note、transferredToCsAt、transferredToCsBy、transferredToCsByName、
--    csNotifyStatus、csNotifyError（其餘邏輯與 2026-12-17 版相同）
-- 3. 新增 escrow_handover_set_note(p_token, p_case_key, p_manager, p_note)：權限同 escrow_handover_set
-- 4. 新增 escrow_handover_transfer_cs(p_token, p_cases jsonb, p_test boolean default false)：
--    逐筆鎖定檢查（展開區 5 項全勾、權限、未轉過），任一筆不符整批拒絕；通過後寫入轉客服狀態並合併發 1 則 LINE 給客服部。
--    p_test = true（前端在非正式站自動帶）→ 只記錄狀態 test_mode，絕不呼叫 fin_report_push_accounts。

begin;

-- ---------- 1. 欄位 ----------
alter table public.escrow_handover_checks add column if not exists note text not null default '';
alter table public.escrow_handover_checks add column if not exists transferred_to_cs_at timestamptz;
alter table public.escrow_handover_checks add column if not exists transferred_to_cs_by uuid references public.toolbox_accounts(id) on delete set null;
alter table public.escrow_handover_checks add column if not exists transferred_to_cs_by_name text not null default '';
alter table public.escrow_handover_checks add column if not exists cs_notify_status text;
alter table public.escrow_handover_checks add column if not exists cs_notify_error text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'escrow_handover_checks_cs_notify_status_check'
       and conrelid = 'public.escrow_handover_checks'::regclass
  ) then
    alter table public.escrow_handover_checks add constraint escrow_handover_checks_cs_notify_status_check
      check (cs_notify_status is null or cs_notify_status in ('sent', 'not_bound', 'failed', 'test_mode'));
  end if;
end
$$;

-- ---------- 2a. 清單 ----------
CREATE OR REPLACE FUNCTION public.escrow_handover_list(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可查看');
  end if;
  return json_build_object('ok', true, 'me', v_scope ->> 'me', 'all', (v_scope ->> 'all')::boolean,
    'items', coalesce((
      select json_agg(json_build_object(
        'caseKey', c.case_key, 'manager', c.manager,
        'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'noComplaint', c.c_no_complaint, 'confirm', c.c_confirm,
        'updatedBy', c.updated_by, 'updatedAt', c.updated_at,
        'note', c.note, 'transferredToCsAt', c.transferred_to_cs_at, 'transferredToCsBy', c.transferred_to_cs_by,
        'transferredToCsByName', c.transferred_to_cs_by_name, 'csNotifyStatus', c.cs_notify_status, 'csNotifyError', c.cs_notify_error))
      from public.escrow_handover_checks c
      where (v_scope ->> 'all')::boolean or c.manager = v_scope ->> 'me'
    ), '[]'::json));
end;
$function$;

-- ---------- 2b. 勾選 ----------
CREATE OR REPLACE FUNCTION public.escrow_handover_set(p_token text, p_case_key text, p_manager text, p_field text, p_value boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
  v_me text;
  v_all boolean;
  v_key text := trim(coalesce(p_case_key, ''));
  v_mgr text := trim(coalesce(p_manager, ''));
  v_old public.escrow_handover_checks%rowtype;
  v_val boolean := coalesce(p_value, false);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可勾選');
  end if;
  v_me := v_scope ->> 'me';
  v_all := (v_scope ->> 'all')::boolean;
  if p_field not in ('group', 'apply', 'arrears', 'subsidy300', 'noComplaint', 'confirm') then
    return json_build_object('ok', false, 'error', '欄位不正確');
  end if;
  if v_key = '' or char_length(v_key) > 300 or v_mgr = '' or char_length(v_mgr) > 40 then
    return json_build_object('ok', false, 'error', '案件資料不完整');
  end if;
  select * into v_old from public.escrow_handover_checks where case_key = v_key;
  if found then
    -- 已存在的紀錄，以紀錄上的處長為準，不接受前端改掛別人
    v_mgr := v_old.manager;
  end if;
  if not v_all and v_mgr <> v_me then
    return json_build_object('ok', false, 'forbidden', true, 'error', '只能勾選自己名下的案件');
  end if;

  insert into public.escrow_handover_checks (case_key, manager, c_group, c_apply, c_arrears, c_subsidy300, c_no_complaint, c_confirm, updated_by, updated_at)
  values (v_key, v_mgr,
    p_field = 'group' and v_val, p_field = 'apply' and v_val, p_field = 'arrears' and v_val,
    p_field = 'subsidy300' and v_val, p_field = 'noComplaint' and v_val, p_field = 'confirm' and v_val,
    v_me, now())
  on conflict (case_key) do update set
    c_group = case when p_field = 'group' then v_val else public.escrow_handover_checks.c_group end,
    c_apply = case when p_field = 'apply' then v_val else public.escrow_handover_checks.c_apply end,
    c_arrears = case when p_field = 'arrears' then v_val else public.escrow_handover_checks.c_arrears end,
    c_subsidy300 = case when p_field = 'subsidy300' then v_val else public.escrow_handover_checks.c_subsidy300 end,
    c_no_complaint = case when p_field = 'noComplaint' then v_val else public.escrow_handover_checks.c_no_complaint end,
    c_confirm = case when p_field = 'confirm' then v_val else public.escrow_handover_checks.c_confirm end,
    updated_by = v_me,
    updated_at = now();

  return json_build_object('ok', true, 'item', (
    select json_build_object('caseKey', c.case_key, 'manager', c.manager,
      'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'noComplaint', c.c_no_complaint, 'confirm', c.c_confirm,
      'updatedBy', c.updated_by, 'updatedAt', c.updated_at,
      'note', c.note, 'transferredToCsAt', c.transferred_to_cs_at, 'transferredToCsBy', c.transferred_to_cs_by,
      'transferredToCsByName', c.transferred_to_cs_by_name, 'csNotifyStatus', c.cs_notify_status, 'csNotifyError', c.cs_notify_error)
    from public.escrow_handover_checks c where c.case_key = v_key));
end;
$function$;

-- ---------- 3. 備註 ----------
CREATE OR REPLACE FUNCTION public.escrow_handover_set_note(p_token text, p_case_key text, p_manager text, p_note text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
  v_me text;
  v_all boolean;
  v_key text := trim(coalesce(p_case_key, ''));
  v_mgr text := trim(coalesce(p_manager, ''));
  v_note text := regexp_replace(coalesce(p_note, ''), '^\s+|\s+$', '', 'g');
  v_old public.escrow_handover_checks%rowtype;
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可填寫備註');
  end if;
  v_me := v_scope ->> 'me';
  v_all := (v_scope ->> 'all')::boolean;
  if v_key = '' or char_length(v_key) > 300 or v_mgr = '' or char_length(v_mgr) > 40 then
    return json_build_object('ok', false, 'error', '案件資料不完整');
  end if;
  if char_length(v_note) > 500 then
    return json_build_object('ok', false, 'error', '備註最多 500 字');
  end if;
  select * into v_old from public.escrow_handover_checks where case_key = v_key;
  if found then
    -- 已存在的紀錄，以紀錄上的處長為準
    v_mgr := v_old.manager;
  end if;
  if not v_all and v_mgr <> v_me then
    return json_build_object('ok', false, 'forbidden', true, 'error', '只能填寫自己名下案件的備註');
  end if;

  insert into public.escrow_handover_checks (case_key, manager, note, updated_by, updated_at)
  values (v_key, v_mgr, v_note, v_me, now())
  on conflict (case_key) do update set
    note = excluded.note,
    updated_by = v_me,
    updated_at = now();

  return json_build_object('ok', true, 'item', (
    select json_build_object('caseKey', c.case_key, 'manager', c.manager,
      'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'noComplaint', c.c_no_complaint, 'confirm', c.c_confirm,
      'updatedBy', c.updated_by, 'updatedAt', c.updated_at,
      'note', c.note, 'transferredToCsAt', c.transferred_to_cs_at, 'transferredToCsBy', c.transferred_to_cs_by,
      'transferredToCsByName', c.transferred_to_cs_by_name, 'csNotifyStatus', c.cs_notify_status, 'csNotifyError', c.cs_notify_error)
    from public.escrow_handover_checks c where c.case_key = v_key));
end;
$function$;

-- ---------- 4. 轉客服（單筆／批次；合併 1 則 LINE 通知客服部） ----------
-- p_cases：[{ "caseKey": "...", "address": "..." }, ...]（address 只用於通知文案，資料庫不存地址）
CREATE OR REPLACE FUNCTION public.escrow_handover_transfer_cs(p_token text, p_cases jsonb, p_test boolean default false)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_all boolean;
  v_test boolean := coalesce(p_test, false);
  v_el jsonb;
  v_key text;
  v_addr text;
  v_keys text[] := '{}';
  v_addrs text[] := '{}';
  v_row public.escrow_handover_checks%rowtype;
  v_rejected jsonb := '[]'::jsonb;
  v_n int;
  v_i int;
  v_cs_uids uuid[];
  v_lines text := '';
  v_msg text;
  v_push json;
  v_err text;
  v_status text;
  v_recipients int := 0;
begin
  if v_scope is null or v_uid is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可轉客服');
  end if;
  v_me := v_scope ->> 'me';
  v_all := (v_scope ->> 'all')::boolean;

  if p_cases is null or jsonb_typeof(p_cases) <> 'array' or jsonb_array_length(p_cases) = 0 then
    return json_build_object('ok', false, 'error', '請至少選擇一件案件');
  end if;
  if jsonb_array_length(p_cases) > 200 then
    return json_build_object('ok', false, 'error', '一次最多 200 件');
  end if;

  -- 整理 caseKey（去除重複）；接受物件 {caseKey, address} 或純字串
  for v_el in select value from jsonb_array_elements(p_cases) loop
    if jsonb_typeof(v_el) = 'object' then
      v_key := trim(coalesce(v_el ->> 'caseKey', ''));
      v_addr := trim(coalesce(v_el ->> 'address', ''));
    elsif jsonb_typeof(v_el) = 'string' then
      v_key := trim(v_el #>> '{}');
      v_addr := '';
    else
      v_key := '';
    end if;
    if v_key = '' or char_length(v_key) > 300 then
      return json_build_object('ok', false, 'error', '案件資料不完整（缺 caseKey）');
    end if;
    if not (v_key = any (v_keys)) then
      v_keys := array_append(v_keys, v_key);
      v_addrs := array_append(v_addrs, left(regexp_replace(coalesce(nullif(v_addr, ''), v_key), '\s+', ' ', 'g'), 120));
    end if;
  end loop;
  v_n := array_length(v_keys, 1);

  -- 逐筆鎖定檢查；任一筆不符 → 整批拒絕（不寫入、不通知）
  for v_i in 1 .. v_n loop
    select * into v_row from public.escrow_handover_checks where case_key = v_keys[v_i] for update;
    if not found then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未全數完成');
    elsif not (v_row.c_group and v_row.c_apply and v_row.c_arrears and v_row.c_subsidy300 and v_row.c_no_complaint) then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未全數完成');
    elsif not (v_all or v_row.manager = v_me) then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '沒有權限');
    elsif v_row.transferred_to_cs_at is not null then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '已轉客服');
    end if;
  end loop;
  if jsonb_array_length(v_rejected) > 0 then
    return json_build_object('ok', false,
      'error', '有 ' || jsonb_array_length(v_rejected) || ' 件不能轉客服（未全數完成、沒有權限或已轉過），整批未送出',
      'rejected', v_rejected);
  end if;

  -- 彙整通知文案（單筆或批次都只發 1 則；列前 5 筆地址）
  for v_i in 1 .. least(v_n, 5) loop
    v_lines := v_lines || E'\n' || v_i || '. ' || v_addrs[v_i];
  end loop;
  if v_n > 5 then
    v_lines := v_lines || E'\n' || '…等共 ' || v_n || ' 件';
  end if;
  v_msg := '【星鴻工具箱｜代管案件移轉通知】' || E'\n'
    || '有 ' || v_n || ' 件代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。' || E'\n'
    || '移轉人：' || coalesce(v_me, '') || E'\n'
    || '案件：' || v_lines;

  if v_test then
    -- 測試模式：只記錄狀態，絕不發 LINE
    v_status := 'test_mode';
    v_err := '';
  else
    select array_agg(a.id) into v_cs_uids
      from public.toolbox_accounts a
     where a.team = '客服部' and a.status = 'active';
    if v_cs_uids is null then
      v_status := 'not_bound';
      v_err := '找不到客服部帳號';
    else
      begin
        v_push := public.fin_report_push_accounts(v_cs_uids, v_msg);
      exception when others then
        v_push := null;
        v_err := sqlerrm;
      end;
      v_recipients := coalesce((v_push ->> 'recipients')::int, 0);
      if v_err is null and v_recipients > 0 then
        v_status := 'sent';
        v_err := '';
      elsif v_err is null and coalesce(v_push ->> 'error', '') = '尚未綁定 LINE' then
        v_status := 'not_bound';
        v_err := '客服尚未綁定 LINE';
      else
        v_status := 'failed';
        v_err := left(coalesce(v_err, nullif(v_push ->> 'error', ''), '推播失敗'), 200);
      end if;
    end if;
  end if;

  update public.escrow_handover_checks
     set transferred_to_cs_at = now(),
         transferred_to_cs_by = v_uid,
         transferred_to_cs_by_name = coalesce(v_me, ''),
         cs_notify_status = v_status,
         cs_notify_error = coalesce(v_err, ''),
         updated_by = coalesce(v_me, ''),
         updated_at = now()
   where case_key = any (v_keys);

  return json_build_object('ok', true, 'count', v_n,
    'items', (
      select coalesce(json_agg(json_build_object('caseKey', c.case_key, 'manager', c.manager,
        'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'noComplaint', c.c_no_complaint, 'confirm', c.c_confirm,
        'updatedBy', c.updated_by, 'updatedAt', c.updated_at,
        'note', c.note, 'transferredToCsAt', c.transferred_to_cs_at, 'transferredToCsBy', c.transferred_to_cs_by,
        'transferredToCsByName', c.transferred_to_cs_by_name, 'csNotifyStatus', c.cs_notify_status, 'csNotifyError', c.cs_notify_error)), '[]'::json)
      from public.escrow_handover_checks c where c.case_key = any (v_keys)),
    'notifyStatus', v_status, 'recipients', v_recipients, 'notifyError', coalesce(v_err, ''),
    'testMode', v_test, 'messagePreview', v_msg);
end;
$function$;

-- ---------- 權限 ----------
revoke all on function public.escrow_handover_list(text) from public;
revoke all on function public.escrow_handover_set(text, text, text, text, boolean) from public;
revoke all on function public.escrow_handover_set_note(text, text, text, text) from public;
revoke all on function public.escrow_handover_transfer_cs(text, jsonb, boolean) from public;
grant execute on function public.escrow_handover_list(text) to anon, authenticated;
grant execute on function public.escrow_handover_set(text, text, text, text, boolean) to anon, authenticated;
grant execute on function public.escrow_handover_set_note(text, text, text, text) to anon, authenticated;
grant execute on function public.escrow_handover_transfer_cs(text, jsonb, boolean) to anon, authenticated;

commit;

notify pgrst, 'reload schema';
