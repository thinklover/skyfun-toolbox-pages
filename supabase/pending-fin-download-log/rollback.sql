-- 回滾財會一鍵下載紀錄

drop function if exists public.fin_report_log_download(text, bigint);
drop table if exists public.fin_report_downloads;

notify pgrst, 'reload schema';
