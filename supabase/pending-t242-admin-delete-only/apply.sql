-- T-242 為倢 12/28 指示：行政績效中心後台比照財會專區（12/10 做法），只有刪除資料才需要輸入修改密碼；
-- 一般查看、連線載入（含 line_admin_bindings）、一般新增／修改都只用原本後台密碼。
--
-- ※ 未套用。需為倢同意才可執行。
-- ※ 測試站與正式站共用同一個資料庫，套用即正式生效。
-- ※ 前端 js/admin-edit-secret.js（?v=...-t242del1）需同時上線（見 README.md「上線順序」）。
--
-- 內容：
--   第 1 段：下列函式的密碼檢查從 toolbox_check_admin_edit（修改密碼）改為 toolbox_check_admin（後台密碼即可；
--            帳號管理密碼／修改密碼也仍可通過）。只替換檢查呼叫，函式其他內容不變；
--            找不到函式或沒有 _edit 可換時略過並 raise notice。可重複執行。
--   第 2 段：sim_obj_admin_set_case 改成 p_delete 為 true（刪除題目）時用 toolbox_check_admin_edit，
--            否則（啟用／停用）用 toolbox_check_admin。依現行定義精確比對原檢查片段後替換，可重複執行。
--   不動：所有刪除 RPC（admin_points_admin_delete_*、admin_points_opinion_admin_delete、admin_points_admin_plan_delete、
--         admin_points_guild_monthly_delete、admin_lvr_audit_admin_delete）、fin_report_admin_delete、
--         toolbox_admin_accounts_overview 等其他後台函式，以及 toolbox_check_admin／toolbox_check_admin_edit 本身。
-- 回滾用 rollback.sql。本檔不含任何密碼值。CREATE OR REPLACE 會保留原本的擁有者與 EXECUTE 權限。

begin;

-- ---------- 第 1 段：查看／連線載入、一般新增／修改 → toolbox_check_admin ----------
do $$
declare
  v_sigs text[] := array[
    -- 查看／連線載入
    'public.line_admin_bindings(text)',
    -- 一般新增／修改
    'public.admin_points_admin_add_manual(text, text, date, text, text, integer, text, integer, text)',
    'public.admin_points_admin_add_check(text, text, date, text, integer, integer, text)',
    'public.admin_points_admin_add_incident(text, text, date, text, integer, text, integer, text)',
    'public.admin_points_admin_save_staff(text, uuid, text, text, text, text, text, text, date, text, text)',
    'public.admin_kpi_annual_save(text, integer, jsonb)',
    'public.admin_org_admin_save(text, jsonb)',
    'public.admin_points_opinion_admin_update(text, bigint, text, text, text, text, text, text, text, text, text, text)',
    'public.admin_points_opinion_set_points(text, bigint, boolean, text)',
    'public.admin_points_guild_monthly_save(text, jsonb, text)',
    'public.admin_lvr_audit_admin_update(text, bigint, jsonb)',
    'public.object_cancel_admin_update(text, bigint, text, text, text)',
    'public.sim_admin_save_template(text, text, text)',
    'public.sim_obj_admin_save_case(text, bigint, text, jsonb, jsonb, jsonb, text)'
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
      raise notice '找不到函式 %（略過）', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    v_def := pg_get_functiondef(v_oid);
    v_new := regexp_replace(v_def, '\mtoolbox_check_admin_edit\s*\(', 'toolbox_check_admin(', 'g');
    if v_new = v_def then
      raise notice '沒有 toolbox_check_admin_edit 可換（可能已套用過）：%', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    execute v_new;
    v_ok := v_ok + 1;
    raise notice '已改為後台密碼檢查：%', v_sig;
  end loop;
  raise notice '第 1 段完成：改 % 個，略過 % 個（清單共 % 個）', v_ok, v_skip, array_length(v_sigs, 1);
end $$;

-- ---------- 第 2 段：sim_obj_admin_set_case 只有 p_delete 為 true 才需修改密碼 ----------
do $$
declare
  v_sig text := 'public.sim_obj_admin_set_case(text, bigint, boolean, boolean)';
  -- 現行定義（live-defs.sql）中的原檢查片段
  v_old text := 'if not toolbox_check_admin_edit(p_secret) then';
  -- 新片段：與函式本體的刪除判斷 coalesce(p_delete, false) 一致
  v_rep text := 'if not (case when coalesce(p_delete, false) then toolbox_check_admin_edit(p_secret) else toolbox_check_admin(p_secret) end) then';
  v_oid regprocedure;
  v_def text;
  v_cnt int;
begin
  v_oid := to_regprocedure(v_sig);
  if v_oid is null then
    raise notice '找不到函式 %（略過）', v_sig;
    return;
  end if;
  v_def := pg_get_functiondef(v_oid);
  if position(v_rep in v_def) > 0 then
    raise notice '已套用過（略過）：%', v_sig;
    return;
  end if;
  v_cnt := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  if v_cnt <> 1 then
    raise notice '原檢查片段出現 % 次（預期 1 次），定義可能已被改過，略過不動：%', v_cnt, v_sig;
    return;
  end if;
  execute replace(v_def, v_old, v_rep);
  raise notice '已改為 p_delete 才需修改密碼：%', v_sig;
end $$;

commit;
