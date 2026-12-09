-- 還原：台中行政滿月／未達標通知
-- 移除 pg_cron 排程與函式。資料表（設定、通知紀錄、業績月點數）預設保留，避免誤刪紀錄；
-- 確定不要時再另外執行：
--   drop table if exists public.admin_hire_notify_log;
--   drop table if exists public.admin_hire_notify_settings;
--   drop table if exists public.admin_perf_month_result;

select cron.unschedule(jobid) from cron.job where jobname = 'admin-newhire-notify';

drop function if exists public.admin_hire_notify_cron();
drop function if exists public.admin_hire_notify_run(boolean, date);
drop function if exists public.admin_perf_month_result_upsert(text, text, json, boolean);
