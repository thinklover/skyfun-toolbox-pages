-- 回滾 pending-fin-edit-secret-20261210/apply.sql（處長 12/10 10:00 指示的反向）。
-- 未套用，需處長說「套用」才可執行。測試站與正式站共用同一個資料庫，執行即正式生效。
--
-- 內容：把下列 3 支的檢查從 toolbox_check_admin 換回 toolbox_check_admin_edit（修改密碼）：
--         public.fin_report_admin_reject(text, bigint, text)
--         public.fin_report_admin_set_status(text, bigint, text)
--         public.fin_report_admin_set_line_notify(text, uuid, boolean)
-- 不會重複加 _edit：pattern 是 toolbox_check_admin 後面「緊接」（可有空白）左括號，
-- 已經是 toolbox_check_admin_edit( 的呼叫，admin 後面是「_」不是「(」，不會被匹配，
-- 所以不會變成 toolbox_check_admin_edit_edit。
-- 前端也要一起回滾（js/admin-edit-secret.js 把 3 支加回 WRITE_RPCS），見 README.md。
-- 可重複執行。本檔不含任何密碼值。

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
  if to_regprocedure('public.toolbox_check_admin_edit(text)') is null then
    raise exception '找不到 public.toolbox_check_admin_edit(text)，無法回滾（12/08 修改密碼 migration 未套用或已回滾）';
  end if;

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
      raise notice '沒有 toolbox_check_admin 可換（可能已回滾過）：%', v_sig;
      v_skip := v_skip + 1;
      continue;
    end if;
    execute v_new;
    v_ok := v_ok + 1;
    raise notice '已換回修改密碼檢查：%', v_sig;
  end loop;
  raise notice '完成：換回 % 個，略過 % 個（清單共 % 個）', v_ok, v_skip, array_length(v_sigs, 1);
end $$;

commit;
