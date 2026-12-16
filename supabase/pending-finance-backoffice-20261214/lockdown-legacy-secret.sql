-- =====================================================================
-- 鎖定舊的「總管密碼」後台函式（pending-finance-backoffice-20261214）
--
-- ！！只能在「正式站」的 admin/fin-report-dashboard.html 也已換成身分驗證版（呼叫 fin_report_bo_*）之後才套用！！
--   正式站目前的後台仍用總管密碼呼叫下列 6 支；在那之前套用，正式站後台會整個無法使用。
--   套用順序：apply.sql → 測試站驗證 → 正式站前端上線（身分驗證版）→ 才套本檔。
--
-- 內容：只收回 public／anon／authenticated 的 execute 權限；不刪函式、不改函式內容。
--   （postgres 擁有者與 service_role 仍可執行。）函式不存在就略過。可重複執行。
-- 還原：unlock-legacy-secret.sql（恢復成線上現況：PUBLIC、anon、authenticated、service_role 都可執行）。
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
      execute format('revoke execute on function %s from public, anon, authenticated', to_regprocedure(v_sig));
      raise notice '已收回權限：%', v_sig;
    else
      raise notice '不存在，略過：%', v_sig;
    end if;
  end loop;
end
$do$;

commit;
