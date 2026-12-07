-- 客訴回覆期限提醒：改用 Supabase 內建 pg_cron 排程（待核准，尚未套用）
-- 不碰管報 Worker skyfun-mgr-report；不需要任何新密鑰，也不寫任何密鑰進這個檔案。
-- 前提：complaint-desk-remind 的 SQL 已套用（complaint_desk_remind_due 已存在）。
-- 發送路徑完全在資料庫內：complaint_desk_remind_due → admin_points_line_push → pg_net → LINE
--   （LINE token 讀 line_settings.channel_access_token，與既有各項提醒相同）。
-- 開關仍是 toolbox_settings.complaint_desk_remind_line（目前 off）。off 時這個排程只掃描、不發送、不記已發送。
-- 台北 08:00–23:59 ＝ UTC 00:00–15:59，每 2 分鐘一次（pg_cron 用 UTC）。

create or replace function public.complaint_desk_remind_cron()
returns void
language plpgsql
security definer
set search_path = public
as $function$
begin
  -- 第一個參數 false = 正式模式（remind_due 預設是 dry-run，不可省略）。
  -- 正式模式下，開關 off 時函式內部仍會略過發送。
  perform public.complaint_desk_remind_due(false, now());
exception when others then
  raise warning 'complaint_desk_remind_cron failed: %', sqlerrm;
end;
$function$;

revoke all on function public.complaint_desk_remind_cron() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'complaint-desk-remind';
select cron.schedule(
  'complaint-desk-remind',
  '*/2 0-15 * * *',
  $$select public.complaint_desk_remind_cron()$$
);
