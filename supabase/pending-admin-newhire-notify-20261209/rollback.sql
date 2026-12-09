-- 還原：台中／彰化行政滿月／未達標通知
-- 移除人力明細 trigger、pg_cron job（兩個名字＋第一輪舊名）、函式。
-- 資料表（設定、通知紀錄、業績月點數、滿月排程表）預設保留，避免誤刪紀錄；確定不要時再另外執行：
--   drop table if exists public.admin_hire_milestone_schedule;
--   drop table if exists public.admin_hire_notify_log;
--   drop table if exists public.admin_hire_notify_settings;
--   drop table if exists public.admin_perf_month_result;

-- 1) 先拆 trigger（之後人力明細異動不會再呼叫任何函式）
drop trigger if exists admin_hire_milestone_staff_iud on public.admin_points_staff;
drop trigger if exists admin_hire_milestone_staff_upd on public.admin_points_staff;

-- 2) 關掉動態 job 開關，再移除 job
update public.admin_hire_notify_settings set value = 'off' where key = 'milestone_cron';
select cron.unschedule(jobid) from cron.job
where jobname in ('admin-hire-milestone-next', 'admin-miss-target-monthly', 'admin-newhire-notify');

-- 3) 函式（前端「月結」按鈕會因找不到 admin_perf_month_close 而顯示錯誤；要一併還原 js/admin-points.js）
drop function if exists public.admin_hire_milestone_staff_trg();
drop function if exists public.admin_miss_target_cron();
drop function if exists public.admin_perf_month_close(text, text, json, boolean);
drop function if exists public.admin_perf_month_result_upsert(text, text, json, boolean);
drop function if exists public.admin_perf_month_close_notify(text);
drop function if exists public.admin_miss_target_notify(text, boolean, date);
drop function if exists public.admin_perf_month_result_write(text, json, boolean, text, text);
drop function if exists public.admin_hire_milestone_rebuild();
drop function if exists public.admin_hire_milestone_fire();
drop function if exists public.admin_hire_milestone_run(boolean, date);
drop function if exists public.admin_hire_milestone_rearm(boolean);
drop function if exists public.admin_hire_milestone_sync(text, boolean);
drop function if exists public.admin_hire_milestone_desired(text);
drop function if exists public.admin_hire_notify_send(jsonb, boolean, date);
drop function if exists public.admin_hire_notify_scope();
drop function if exists public.admin_hire_notify_cfg();
-- 第一輪舊函式（未套用過，保險）
drop function if exists public.admin_hire_notify_cron();
drop function if exists public.admin_hire_notify_run(boolean, date);
