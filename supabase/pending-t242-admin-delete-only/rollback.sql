-- T-242 回滾：把 apply.sql 的變更還原為一律檢查修改密碼（toolbox_check_admin_edit）。
-- ※ 未套用。需為倢同意才可執行。測試站與正式站共用同一個資料庫，執行即正式生效。
-- ※ 回滾後前端也應同時退回舊版 js/admin-edit-secret.js（?v=20261208-editpw2-noprobe1-mrg1），
--    否則行政績效中心後台的一般修改會被資料庫以「後台密碼錯誤」拒絕而不跳修改密碼框。
-- 第 1 段：清單函式的 toolbox_check_admin( 換回 toolbox_check_admin_edit(。
--          以 \mtoolbox_check_admin\s*\( 比對，已是 toolbox_check_admin_edit( 的不會被比對到，不會變成 _edit_edit。
--          （依 live-defs.sql，這些函式原本只有 toolbox_check_admin_edit 一個檢查呼叫，沒有其他 toolbox_check_admin 呼叫。）
-- 第 2 段：sim_obj_admin_set_case 還原成原本一律 toolbox_check_admin_edit。
-- 可重複執行。本檔不含任何密碼值。

begin;

do $$
declare
  v_sigs text[] := array[
    'public.line_admin_bindings(text)',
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
    v_new := regexp_replace(v_def, '\mtoolbox_check_admin\s*\(', 'toolbox_check_admin_edit(', 'g');
    if v_new = v_def then
      raise notice '沒有 toolbox_check_admin 可換回（可能未套用或已回滾）：%', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    execute v_new;
    v_ok := v_ok + 1;
    raise notice '已換回修改密碼檢查：%', v_sig;
  end loop;
  raise notice '第 1 段完成：還原 % 個，略過 % 個（清單共 % 個）', v_ok, v_skip, array_length(v_sigs, 1);
end $$;

do $$
declare
  v_sig text := 'public.sim_obj_admin_set_case(text, bigint, boolean, boolean)';
  v_old text := 'if not toolbox_check_admin_edit(p_secret) then';
  v_rep text := 'if not (case when coalesce(p_delete, false) then toolbox_check_admin_edit(p_secret) else toolbox_check_admin(p_secret) end) then';
  v_oid regprocedure;
  v_def text;
begin
  v_oid := to_regprocedure(v_sig);
  if v_oid is null then
    raise notice '找不到函式 %（略過）', v_sig;
    return;
  end if;
  v_def := pg_get_functiondef(v_oid);
  if position(v_rep in v_def) = 0 then
    raise notice '沒有 apply.sql 的片段（可能未套用或已回滾），略過：%', v_sig;
    return;
  end if;
  execute replace(v_def, v_rep, v_old);
  raise notice '已還原為一律修改密碼：%', v_sig;
end $$;

commit;
