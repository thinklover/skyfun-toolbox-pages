-- 草稿，未執行（T-126 回滾）
--
-- 只刪除 apply.sql 新增的物件：2 個 trigger、4 個函式、1 張表。不動任何既有函式、欄位或案件資料。
-- ⚠ 會一併刪除 public.fin_report_history 裡「已記錄的全部歷程」（含 backfill 回填的舊資料），無法復原。
--   建議先備份，例如在 SQL editor 先執行：
--     create table public.fin_report_history_bak_t126 as select * from public.fin_report_history;
--   或匯出 CSV：select * from public.fin_report_history order by report_id, at, id;
--   （備份表用完請自行 drop；備份表沒有 RLS 以外的保護，請在確認後盡快刪除或 enable row level security）
-- 可重複執行。

begin;

drop trigger if exists fin_report_history_ins on public.fin_reports;
drop trigger if exists fin_report_history_upd on public.fin_reports;

drop function if exists public.fin_report_history_list(text, bigint);
drop function if exists public.fin_report_bo_history_list(text, bigint);
drop function if exists public.fin_report_history_rows(bigint);
drop function if exists public.fin_report_history_capture();

drop table if exists public.fin_report_history;

commit;

notify pgrst, 'reload schema';
