-- =====================================================================
-- 還原舊的「總管密碼」後台函式權限（lockdown-legacy-secret.sql 的反向）
--
-- 用途：套用 lockdown 後若要讓舊的密碼版後台恢復可用（例如正式站前端需要退回舊版）。
-- 內容：對下列 6 支 grant execute to anon, authenticated（＝線上現況；service_role 與擁有者本來就有）。
--   lockdown 也收回了 PUBLIC，本檔一併 grant 回 PUBLIC，完全回到線上 acl（=X、anon、authenticated、service_role 都可執行）。
--   不改函式內容。函式不存在就略過。可重複執行。
-- =====================================================================

begin;

do $do$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'public.fin_report_admin_list(text,integer)',
    'public.fin_report_admin_line_list(text)',
    'public.fin_report_admin_set_line_notify(text,uuid,boolean)',
    'public.fin_report_admin_reject(text,bigint,text)',
    'public.fin_report_admin_set_status(text,bigint,text)',
    'public.fin_report_admin_delete(text,bigint)'
  ]
  loop
    if to_regprocedure(v_sig) is not null then
      execute format('grant execute on function %s to public, anon, authenticated', to_regprocedure(v_sig));
      raise notice '已還原權限：%', v_sig;
    else
      raise notice '不存在，略過：%', v_sig;
    end if;
  end loop;
end
$do$;

commit;
