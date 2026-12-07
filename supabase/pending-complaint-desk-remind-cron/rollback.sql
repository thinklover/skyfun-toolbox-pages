-- 還原：移除客訴到期提醒的 pg_cron 排程與包裝函式（不動 complaint_desk_remind_due 與紀錄表）。
select cron.unschedule(jobid) from cron.job where jobname = 'complaint-desk-remind';
drop function if exists public.complaint_desk_remind_cron();
