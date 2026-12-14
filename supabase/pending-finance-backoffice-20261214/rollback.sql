-- 回滾 pending-finance-backoffice-20261214：只刪除這次新增的函式，不動其他東西（線上舊的密碼版 fin_report_admin_* 不受影響）。
-- 若已套用 lockdown-legacy-secret.sql，且要讓舊後台（密碼版）恢復可用，請另外套用 unlock-legacy-secret.sql。
-- （fin_report_bo_set_emergency_contacts 寫入的 payload.emergency* 與 emergencyEditLog 會留在資料裡；
--   舊前端不認得會以英文 key 顯示純量欄位，不影響功能。）
-- 注意：rollback 不會還原
--   1) 已被 fin_report_delete_own／fin_report_bo_delete 刪除的案件（含附件資料列）；
--   2) 已寫入 payload 的紀錄：statusResetLog、stopCancelled／stopCancelledAt／stopCancelledBy／stopCancelReason／
--      stopUncancelledAt／stopUncancelledBy 會留在 payload（舊前端與舊後台不認得這些欄位，會忽略或當一般欄位顯示）；
--   3) 已透過「退回待處理」改成 submitted 的狀態、已由後台上傳的 finance-admin/ 財務檔案；
--   4) rejected_by／handled_by／uploaded_by 已寫入的操作人姓名。

begin;

drop function if exists public.fin_report_delete_own(text, bigint);
drop function if exists public.fin_report_bo_list(text, integer);
drop function if exists public.fin_report_bo_line_list(text);
drop function if exists public.fin_report_bo_set_line_notify(text, uuid, boolean);
drop function if exists public.fin_report_bo_reject(text, bigint, text);
drop function if exists public.fin_report_bo_delete(text, bigint);
drop function if exists public.fin_report_bo_set_status(text, bigint, text, text, jsonb);
drop function if exists public.fin_report_bo_cancel_stop(text, bigint, text, boolean);
drop function if exists public.fin_report_bo_prepare_upload(text, text);
drop function if exists public.fin_report_bo_set_files(text, bigint, jsonb, jsonb);
drop function if exists public.fin_report_bo_set_emergency_contacts(text, bigint, jsonb);
drop function if exists public.fin_report_bo_files_clean(jsonb);
drop function if exists public.fin_report_bo_gate(text);

-- 本批早期草稿（密碼版，從未套用到線上）若存在也一併移除
drop function if exists public.fin_report_admin_set_status_v2(text, bigint, text, text, jsonb);
drop function if exists public.fin_report_admin_cancel_stop(text, bigint, text, boolean);
drop function if exists public.fin_report_admin_prepare_upload(text, text);
drop function if exists public.fin_report_admin_set_files(text, bigint, jsonb, jsonb);
drop function if exists public.fin_report_admin_files_clean(jsonb);
drop function if exists public.fin_report_admin_set_emergency_contacts(text, bigint, jsonb);

commit;
