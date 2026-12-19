-- 公會實地訪查專區：完整回滾（可重複執行）
-- 會刪除 public.guild_visits 全部資料！回滾前如需保留請先匯出：
--   copy (select * from public.guild_visits order by id) to stdout with csv header;

-- 1. 移除 pg_cron 排程（沒有 pg_cron 時略過）
do $cron$
begin
  if to_regclass('cron.job') is not null then
    execute $q$select cron.unschedule(jobid) from cron.job where jobname = 'guild-visit-daily-remind'$q$;
  end if;
end
$cron$;

begin;

-- 2. 函式
drop function if exists public.guild_visit_daily_remind(boolean, date);
drop function if exists public.guild_visit_close(text, bigint);
drop function if exists public.guild_visit_notify_guild(text, bigint);
drop function if exists public.guild_visit_manager_submit(text, bigint, jsonb, boolean);
drop function if exists public.guild_visit_assign_manager(text, bigint, uuid, text, boolean);
drop function if exists public.guild_visit_create(text, jsonb, boolean);
drop function if exists public.guild_visit_init(text);
drop function if exists public.guild_visit_push(bigint, uuid[], text, boolean);
drop function if exists public.guild_visit_account_by_name(text);
drop function if exists public.guild_visit_actor(text);
do $drop$
begin
  if to_regclass('public.guild_visits') is not null then
    execute 'drop function if exists public.guild_visit_row_json(public.guild_visits)';
  end if;
end
$drop$;

-- 3. 資料表（索引、序號一併移除）
drop table if exists public.guild_visits;

commit;

notify pgrst, 'reload schema';
