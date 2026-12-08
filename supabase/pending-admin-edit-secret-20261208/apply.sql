-- 處長 12/08 21:15「修改密碼」（Claude Code 撰寫）— 未套用，需處長說「套用」才可執行。
-- 測試站與正式站共用同一個資料庫，套用即正式生效。
-- 上線順序：先上正式版前端（js/admin-edit-secret.js）→ 處長設定修改密碼 → 才套用本檔。
-- 說明見同資料夾 README.md；回滾用 rollback.sql。可重複執行。
--
-- 權限規則（套用後）：
--   toolbox_settings.admin_secret           總管密碼   → 只能做「讀」類後台操作
--   toolbox_settings.admin_edit_secret      修改密碼   → 讀＋寫
--   toolbox_settings.accounts_admin_secret  帳號審核密碼 → 讀＋寫（不變）
--
-- 本檔不含任何密碼值。修改密碼請處長自行在 SQL Editor 設定（見 README）。

begin;

-- =====================================================================
-- 1. 設定列：admin_edit_secret（空值 = 尚未設定；空值時任何輸入都不會通過修改檢查）
--    toolbox_settings 以 key 為主鍵（repo 內既有 on conflict (key) 用法）。
-- =====================================================================
insert into public.toolbox_settings (key, value)
values ('admin_edit_secret', '')
on conflict (key) do nothing;

-- =====================================================================
-- 2. 修改密碼檢查 toolbox_check_admin_edit(p_secret)
--    比照 12/08 已套用的 toolbox_check_admin（IP 鎖定）：
--    - service_role：不檢查鎖定、不記錄失敗、不 sleep（仍需密碼正確）
--    - 其他：同一 IP 10 分鐘內失敗 >= 20 次 → 直接 false（ip='unknown' 門檻 200）
--    - 失敗：記錄 kind='admin_edit'、pg_sleep(0.5)；insert 包 exception（STABLE 呼叫者為唯讀）
--    通過條件：p_secret 非空，且
--      (admin_edit_secret 非空且相等) 或 (accounts_admin_secret 非空且相等)
--    總管密碼 admin_secret「不會」通過這個檢查。
-- =====================================================================
CREATE OR REPLACE FUNCTION public.toolbox_check_admin_edit(p_secret text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_edit text;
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
    -- 同一 IP 10 分鐘內失敗 >= 20 次即鎖定（ip 為 unknown 時 200 次）
    v_ip := public.toolbox_admin_req_ip();
    select count(*) into v_fail
    from public.toolbox_admin_auth_failures
    where ip = v_ip and at > now() - interval '10 minutes';
    if v_fail >= (case when v_ip = 'unknown' then 200 else 20 end) then
      return false;
    end if;
  end if;
  select value into v_edit from public.toolbox_settings where key = 'admin_edit_secret';
  select value into v_accounts from public.toolbox_settings where key = 'accounts_admin_secret';
  if coalesce(v_edit, '') <> '' and v_edit = s then
    return true;
  end if;
  if coalesce(v_accounts, '') <> '' and v_accounts = s then
    return true;
  end if;
  if not v_service then
    begin
      insert into public.toolbox_admin_auth_failures(kind, ip) values ('admin_edit', v_ip);
    exception when others then
      null;
    end;
    perform pg_sleep(0.5);
  end if;
  return false;
end;
$function$
;
revoke execute on function public.toolbox_check_admin_edit(text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.toolbox_check_admin_edit(text) to service_role';
  end if;
end $$;

-- =====================================================================
-- 3. toolbox_check_admin：以 12/08 apply-final.sql 版本為底，
--    只多加「admin_edit_secret 非空且相等 → true」（有修改密碼的人也能看）。
--    簽名不變；create or replace 保留既有 grant（12/08 已 revoke anon/authenticated、grant service_role）。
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
  v_edit text;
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
  select value into v_edit from public.toolbox_settings where key = 'admin_edit_secret';
  if coalesce(v_admin, '') <> '' and v_admin = s then
    return true;
  end if;
  if coalesce(v_accounts, '') <> '' and v_accounts = s then
    return true;
  end if;
  -- 12/08 修改密碼：有修改密碼的人也能看
  if coalesce(v_edit, '') <> '' and v_edit = s then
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
-- 4. 包裝函式（_edit 版）
--    sim_obj_admin_check_edit：同 sim_obj_admin_check（repo supabase/sim-obj.sql：
--      grant execute ... to anon, authenticated），只是改呼叫 toolbox_check_admin_edit。
--    admin_points_ops_secret_ok_edit：先比對 line_settings.ops_alert_secret（排程／Worker 用），
--      比對到就 true；沒有才呼叫 toolbox_check_admin_edit。權限比照原函式
--      （repo supabase/admin-points-lease-due-remind.sql：revoke all from public, anon, authenticated）。
-- =====================================================================
CREATE OR REPLACE FUNCTION public.sim_obj_admin_check_edit(p_secret text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select public.toolbox_check_admin_edit(p_secret)
$function$
;
revoke all on function public.sim_obj_admin_check_edit(text) from public;
grant execute on function public.sim_obj_admin_check_edit(text) to anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_points_ops_secret_ok_edit(p_secret text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- 用 CASE 而非 OR：PostgreSQL 不保證 OR 的求值順序，CASE 保證先比對 ops 密碼
  select case
    when coalesce(p_secret, '') = '' then false
    when exists (
      select 1 from public.line_settings s
      where s.key = 'ops_alert_secret' and s.value = p_secret
    ) then true
    else public.toolbox_check_admin_edit(p_secret)
  end;
$function$
;
revoke all on function public.admin_points_ops_secret_ok_edit(text) from public, anon, authenticated;

-- =====================================================================
-- 5. 「寫」類函式改用修改密碼檢查
--    對清單中每個函式（完整簽名）取 pg_get_functiondef，替換：
--      toolbox_check_admin(        → toolbox_check_admin_edit(
--      sim_obj_admin_check(        → sim_obj_admin_check_edit(
--      admin_points_ops_secret_ok( → admin_points_ops_secret_ok_edit(
--    以 \m 字邊界＋名稱後直接接「(」比對，不會把 *_edit( 再換一次，也不會動
--    toolbox_check_accounts_admin。替換後有變動才 execute（create or replace 保留 grant／owner），
--    沒變動（例如已套用過）或簽名不存在 → raise notice 略過。
--    共 57 個簽名（54 個函式名；admin_qa_admin_review_answer 3 個多載、admin_qa_admin_set_quality 2 個多載）。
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
    'public.toolbox_admin_force_line_bind_business(text)'
  ];
  -- 需處長決定（未放入上面清單；決定改成「寫」時，把對應簽名移到 v_sigs 即可）：
  --   'public.admin_points_spot_rule_admin(text, integer[])'   -- 讀寫同一支：p_days 為 null 只讀、有值才改規則
  --   'public.admin_qa_sheets_sync_ack(text, bigint[])'        -- Google 試算表 Apps Script 用 ADMIN_SECRET 呼叫
  --   'public.line_admin_bindings(text)'                       -- 唯讀，但整批回傳 LINE 綁定帳號（含帳號＝身分證）
  --   'public.toolbox_admin_accounts_overview(text)'           -- 唯讀，但整批回傳最多 2000 個帳號（含帳號＝身分證）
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
      raise notice '5 找不到函式 %（略過）', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    v_def := pg_get_functiondef(v_oid);
    v_new := regexp_replace(v_def, '\mtoolbox_check_admin\s*\(', 'toolbox_check_admin_edit(', 'g');
    v_new := regexp_replace(v_new, '\msim_obj_admin_check\s*\(', 'sim_obj_admin_check_edit(', 'g');
    v_new := regexp_replace(v_new, '\madmin_points_ops_secret_ok\s*\(', 'admin_points_ops_secret_ok_edit(', 'g');
    if v_new = v_def then
      raise notice '5 沒有可替換的檢查（可能已套用過）：%', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    execute v_new;
    v_ok := v_ok + 1;
    raise notice '5 已改用修改密碼檢查：%', v_sig;
  end loop;
  raise notice '5 完成：改 % 個，略過 % 個（清單共 % 個）', v_ok, v_skip, array_length(v_sigs, 1);
end $$;

commit;
