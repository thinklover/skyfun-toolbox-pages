-- T-244 回滾：移除組長刪除重複件函式 fin_report_leader_delete_duplicate。
-- ※ 未套用。需經同意才可執行。測試站與正式站共用同一個資料庫，執行即正式生效。
-- ※ 稽核表 public.fin_report_dup_delete_log 刻意保留（內含已刪案件的完整快照，是唯一能還原的依據）。
--    確認不再需要、且已另行備份後，才可手動執行（不在本檔）：
--      drop table if exists public.fin_report_dup_delete_log;
-- ※ 回滾後前端「刪除重複件」按鈕若仍在，點擊只會顯示「刪除重複件功能尚未啟用（資料庫更新待確認）」，畫面不會壞。
-- 不動任何既有函式。可重複執行。

begin;

drop function if exists public.fin_report_leader_delete_duplicate(text, bigint);

commit;

notify pgrst, 'reload schema';
