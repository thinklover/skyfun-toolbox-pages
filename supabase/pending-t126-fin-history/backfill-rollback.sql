-- 草稿，未執行（T-126 回填還原）
-- 只刪除 backfill.sql 回填的舊資料（source = 'backfill'）；觸發器記錄的新歷程保留。可重複執行。
-- 建議先備份：create table public.fin_report_history_bak_t126 as select * from public.fin_report_history;
begin;
delete from public.fin_report_history where source = 'backfill';
commit;
