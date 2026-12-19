-- 回滾：行政週會會議記錄、閱畢知悉、週三未讀提醒（2026-12-19）
-- 只移除本次新增的排程、函式與 3 張表；不動其他物件。
-- ⚠️ 會一併刪除已上稿的會議記錄、閱畢紀錄與提醒紀錄；若要保留，請先匯出這 3 張表。
-- 可重複執行。

begin;

select cron.unschedule(jobid) from cron.job where jobname = 'admin-weekly-meeting-remind';

drop function if exists public.admin_weekly_meeting_remind(boolean, date);
drop function if exists public.admin_weekly_meeting_upsert_service(date, text, text, text, text, boolean, text);
drop function if exists public.admin_weekly_meeting_ack_status(text, bigint);
drop function if exists public.admin_weekly_meeting_ack(text, bigint);
drop function if exists public.admin_weekly_meeting_upsert(text, bigint, date, text, text, text, text, boolean);
drop function if exists public.admin_weekly_meeting_get(text, bigint);
drop function if exists public.admin_weekly_meeting_list(text);
drop function if exists public.admin_weekly_meeting_save(uuid, text, bigint, date, text, text, text, text, boolean);
drop function if exists public.admin_weekly_meeting_line_push(uuid, text);
drop function if exists public.admin_weekly_meeting_editor(uuid);
drop function if exists public.admin_weekly_meeting_viewer(uuid);
drop function if exists public.admin_weekly_meeting_audience();

drop table if exists public.admin_weekly_meeting_remind_log;
drop table if exists public.admin_weekly_meeting_acks;
drop table if exists public.admin_weekly_meetings;

commit;

notify pgrst, 'reload schema';
