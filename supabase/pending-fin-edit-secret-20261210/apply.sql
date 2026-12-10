-- 處長 12/10 10:00 指示：「財會專區退件不需要打密碼是要刪除整個案件資料的時候才會需要，
-- 並且這個欄位不會在前台出現後台要刪除資料才會出現輸入密碼」
-- 未套用，需處長說「套用」才可執行。測試站與正式站共用同一個資料庫，套用即正式生效。
--
-- 內容：把財會專區後台 3 支寫入 RPC 的密碼檢查從 toolbox_check_admin_edit（修改密碼）
--       改回 toolbox_check_admin（總管密碼／帳號管理密碼即可）：
--         public.fin_report_admin_reject(text, bigint, text)          退件
--         public.fin_report_admin_set_status(text, bigint, text)      改狀態
--         public.fin_report_admin_set_line_notify(text, uuid, boolean) LINE 通知開關
--       fin_report_admin_delete(text, bigint)（刪除整個案件）不動，仍需修改密碼。
-- 只替換檢查呼叫，函式其他內容不變；找不到函式或沒有 _edit 可換時略過並 raise notice。
-- 可重複執行。前端 js/admin-edit-secret.js 需同時上線（見 README.md「上線順序」）。
-- 回滾用 rollback.sql。本檔不含任何密碼值。

begin;

do $$
declare
  v_sigs text[] := array[
    'public.fin_report_admin_reject(text, bigint, text)',
    'public.fin_report_admin_set_status(text, bigint, text)',
    'public.fin_report_admin_set_line_notify(text, uuid, boolean)'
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
    raise notice '已改回總管密碼檢查：%', v_sig;
  end loop;
  raise notice '完成：改 % 個，略過 % 個（清單共 % 個）', v_ok, v_skip, array_length(v_sigs, 1);
end $$;

commit;
