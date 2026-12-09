-- 台中行政滿月／未達標通知：pg_cron 排程（待處長說「套用」才執行；未套用）
-- 前提：同資料夾 apply.sql 已套用（admin_hire_notify_cron 已存在）。
-- 台北每天 09:00 ＝ UTC 01:00（pg_cron 用 UTC）。既有排程在 UTC 01:20／01:30／01:40，錯開。
-- 套用後仍是測試模式（只發給簡為倢），除非另外把 test_mode 改成 off。

select cron.unschedule(jobid) from cron.job where jobname = 'admin-newhire-notify';
select cron.schedule(
  'admin-newhire-notify',
  '0 1 * * *',
  $$select public.admin_hire_notify_cron()$$
);
