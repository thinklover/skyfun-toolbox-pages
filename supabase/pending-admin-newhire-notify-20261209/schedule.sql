-- 台中／彰化行政滿月／未達標通知：pg_cron 排程（待處長說「套用排程」才執行；未套用）
-- 前提：同資料夾 apply.sql 已套用。pg_cron 用 UTC：台北 09:00 ＝ UTC 01:00。
-- 套用後仍是測試模式（只發給簡為倢），除非另外把 test_mode 改成 off。
-- 可重複執行：每個 job 都先 unschedule 同名再建立。

-- 0) 第一輪設計的「每天 09:00 掃描」job（第一輪未套用；保險起見移除）
select cron.unschedule(jobid) from cron.job where jobname = 'admin-newhire-notify';

-- 1) 未達標備援：每月 29 日台北 09:00 檢查剛結束的業績月（以月結為準；已通知過的不重發，未月結只記 pending）
--    註：非閏年 2 月沒有 29 日，2 月業績月（1/29～2/28）沒有備援，只靠月結按鈕。
select cron.unschedule(jobid) from cron.job where jobname = 'admin-miss-target-monthly';
select cron.schedule(
  'admin-miss-target-monthly',
  '0 1 29 * *',
  $$select public.admin_miss_target_cron()$$
);

-- 2) 新人滿月：開啟動態 job，並依排程表排下一個日期
--    job「admin-hire-milestone-next」由 admin_hire_milestone_rearm() 建立／更新／移除（它自己會先 unschedule 同名），
--    這裡不直接 cron.schedule，避免與 rearm 重複建立。
update public.admin_hire_notify_settings set value = 'on' where key = 'milestone_cron';
select public.admin_hire_milestone_rearm(false);

-- 確認
select jobid, jobname, schedule, command, active
from cron.job
where jobname in ('admin-miss-target-monthly', 'admin-hire-milestone-next', 'admin-newhire-notify')
order by jobname;
