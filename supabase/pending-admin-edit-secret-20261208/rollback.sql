-- 回滾：處長 12/08「修改密碼」（Claude Code 撰寫）— 只有在 apply.sql 已套用、且需要還原時才執行。
-- 還原後：寫入類後台操作恢復成「總管密碼即可」。
-- 不刪除 toolbox_settings 的 admin_edit_secret 設定列（README 有手動刪除指令）。

begin;

-- =====================================================================
-- 1. 反向替換：清單同 apply.sql 第 5 段（之後若把「需處長決定」的函式加入 apply，這裡也要加）。
--      toolbox_check_admin_edit(        → toolbox_check_admin(
--      sim_obj_admin_check_edit(        → sim_obj_admin_check(
--      admin_points_ops_secret_ok_edit( → admin_points_ops_secret_ok(
-- =====================================================================
do $$
declare
  v_sigs text[] := array[
    'public.admin_calendar_admin_delete(text, bigint)',
    'public.admin_kpi_annual_save(text, integer, jsonb)',
    'public.admin_lvr_audit_admin_delete(text, bigint)',
    'public.admin_lvr_audit_admin_update(text, bigint, jsonb)',
    'public.admin_org_admin_save(text, jsonb)',
    'public.admin_points_admin_add_check(text, text, date, text, integer, integer, text)',
    'public.admin_points_admin_add_incident(text, text, date, text, integer, text, integer, text)',
    'public.admin_points_admin_add_manual(text, text, date, text, text, integer, text, integer, text)',
    'public.admin_points_admin_delete_check(text, bigint)',
    'public.admin_points_admin_delete_incident(text, bigint)',
    'public.admin_points_admin_delete_manual(text, bigint)',
    'public.admin_points_admin_delete_staff(text, uuid)',
    'public.admin_points_admin_delete_training(text, bigint)',
    'public.admin_points_admin_plan_delete(text, bigint)',
    'public.admin_points_admin_save_staff(text, uuid, text, text, text, text, text, text, date, text, text)',
    'public.admin_points_admin_set_training(text, text, text, text, date, text)',
    'public.admin_points_guild_monthly_delete(text, text, text)',
    'public.admin_points_guild_monthly_save(text, jsonb, text)',
    'public.admin_points_lease_office_stats_upsert(text, text, json)',
    'public.admin_points_opinion_admin_delete(text, bigint)',
    'public.admin_points_opinion_admin_update(text, bigint, text, text, text, text, text, text, text, text, text, text)',
    'public.admin_points_opinion_set_category(text, bigint, text)',
    'public.admin_points_opinion_set_points(text, bigint, boolean, text)',
    'public.admin_qa_admin_delete_question(text, uuid)',
    'public.admin_qa_admin_review_answer(text, uuid, text, text)',
    'public.admin_qa_admin_review_answer(text, uuid, text, text, boolean)',
    'public.admin_qa_admin_review_answer(text, uuid, text, text, boolean, text)',
    'public.admin_qa_admin_review_question(text, uuid, text, text, boolean, text)',
    'public.admin_qa_admin_set_quality(text, text, uuid, boolean)',
    'public.admin_qa_admin_set_quality(text, text, uuid, boolean, text)',
    'public.biz_coverage_call_admin_delete(text, text)',
    'public.biz_system_change_admin_delete(text, bigint)',
    'public.biz_system_change_admin_update(text, bigint, text, text)',
    'public.complaint_desk_admin_add_person(text, text, boolean, text[], text)',
    'public.complaint_desk_admin_clear_viewer(text, text)',
    'public.complaint_desk_admin_delete(text, text)',
    'public.complaint_desk_admin_hide_person(text, text)',
    'public.complaint_desk_admin_restore_person(text, text)',
    'public.complaint_desk_admin_set_title(text, text, text)',
    'public.complaint_desk_admin_set_viewer(text, text, boolean, text[])',
    'public.complaint_desk_remind_run(text, boolean)',
    'public.complaint_desk_remind_set_line(text, boolean)',
    'public.fin_report_admin_delete(text, bigint)',
    'public.fin_report_admin_reject(text, bigint, text)',
    'public.fin_report_admin_set_line_notify(text, uuid, boolean)',
    'public.fin_report_admin_set_status(text, bigint, text)',
    'public.line_admin_set_notify(text, uuid, boolean)',
    'public.line_admin_unbind(text, uuid)',
    'public.object_cancel_admin_update(text, bigint, text, text, text)',
    'public.sf591_listing_admin_delete(text, bigint[])',
    'public.sf591_listing_admin_note(text, bigint, text, text)',
    'public.sim_admin_save_template(text, text, text)',
    'public.sim_obj_admin_save_case(text, bigint, text, jsonb, jsonb, jsonb, text)',
    'public.sim_obj_admin_set_case(text, bigint, boolean, boolean)',
    'public.subsidy_train_end_override_clear(text, uuid)',
    'public.subsidy_train_end_override_set(text, uuid, date)',
    'public.toolbox_admin_force_line_bind_business(text)',
    -- 處長 12/08 21:33 同意：唯讀但整批回傳含身分證字號的名單，也要修改密碼才能看
    'public.line_admin_bindings(text)',
    'public.toolbox_admin_accounts_overview(text)'
  ];
  v_sig text;
  v_oid regprocedure;
  v_def text;
  v_new text;
  v_ok int := 0;
  v_skip int := 0;
begin
  foreach v_sig in array v_sigs loop
    v_oid := to_regprocedure(v_sig);
    if v_oid is null then
      raise notice '1 找不到函式 %（略過）', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    v_def := pg_get_functiondef(v_oid);
    v_new := regexp_replace(v_def, '\mtoolbox_check_admin_edit\s*\(', 'toolbox_check_admin(', 'g');
    v_new := regexp_replace(v_new, '\msim_obj_admin_check_edit\s*\(', 'sim_obj_admin_check(', 'g');
    v_new := regexp_replace(v_new, '\madmin_points_ops_secret_ok_edit\s*\(', 'admin_points_ops_secret_ok(', 'g');
    if v_new = v_def then
      raise notice '1 沒有 _edit 檢查可還原：%', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    execute v_new;
    v_ok := v_ok + 1;
    raise notice '1 已還原為總管密碼檢查：%', v_sig;
  end loop;
  raise notice '1 完成：還原 % 個，略過 % 個', v_ok, v_skip;
end $$;

-- =====================================================================
-- 2. 安全檢查：若還有其他函式（不在上面清單、例如之後手動加的）仍引用 _edit 檢查，
--    中止整個回滾（避免 drop 後那些函式執行時報錯）。請先把它們加入第 1 段清單再執行。
-- =====================================================================
do $$
declare
  v_list text;
begin
  select string_agg(format('%s(%s)', p.proname, pg_get_function_identity_arguments(p.oid)), ', ')
  into v_list
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname not in ('toolbox_check_admin_edit', 'sim_obj_admin_check_edit', 'admin_points_ops_secret_ok_edit')
    and p.prosrc ~ '\m(toolbox_check_admin_edit|sim_obj_admin_check_edit|admin_points_ops_secret_ok_edit)\s*\(';
  if v_list is not null then
    raise exception '仍有函式引用 _edit 檢查，回滾中止：%', v_list;
  end if;
end $$;

-- =====================================================================
-- 3. toolbox_check_admin 還原成 12/08 apply-final.sql 版本（不接受 admin_edit_secret）
-- =====================================================================
CREATE OR REPLACE FUNCTION public.toolbox_check_admin(p_secret text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_admin text;
  v_accounts text;
  s text := coalesce(p_secret, '');
  v_service boolean;
  v_ip text;
  v_fail int;
begin
  if s = '' then
    return false;
  end if;
  v_service := public.toolbox_admin_is_service();
  if not v_service then
    -- 12/08 安全修正：同一 IP 10 分鐘內失敗 >= 20 次即鎖定（ip 為 unknown 時 200 次）
    v_ip := public.toolbox_admin_req_ip();
    select count(*) into v_fail
    from public.toolbox_admin_auth_failures
    where ip = v_ip and at > now() - interval '10 minutes';
    if v_fail >= (case when v_ip = 'unknown' then 200 else 20 end) then
      return false;
    end if;
  end if;
  select value into v_admin from public.toolbox_settings where key = 'admin_secret';
  select value into v_accounts from public.toolbox_settings where key = 'accounts_admin_secret';
  if coalesce(v_admin, '') <> '' and v_admin = s then
    return true;
  end if;
  if coalesce(v_accounts, '') <> '' and v_accounts = s then
    return true;
  end if;
  if not v_service then
    begin
      insert into public.toolbox_admin_auth_failures(kind, ip) values ('admin', v_ip);
    exception when others then
      null;
    end;
    perform pg_sleep(0.5);
  end if;
  return false;
end;
$function$
;

-- =====================================================================
-- 4. 移除新函式
-- =====================================================================
drop function if exists public.sim_obj_admin_check_edit(text);
drop function if exists public.admin_points_ops_secret_ok_edit(text);
drop function if exists public.toolbox_check_admin_edit(text);

-- 設定列 admin_edit_secret 保留（不影響任何檢查）。要刪除請另外手動執行：
--   delete from public.toolbox_settings where key = 'admin_edit_secret';

commit;
