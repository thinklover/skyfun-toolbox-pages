-- 還原：移除客訴到期提醒函式、紀錄表與開關。不改客訴案件資料。
drop function if exists public.complaint_desk_remind_set_line(text, boolean);
drop function if exists public.complaint_desk_remind_preview(text, text);
drop function if exists public.complaint_desk_remind_run(text, boolean);
drop function if exists public.complaint_desk_remind_due(boolean, timestamptz);
drop function if exists public.complaint_desk_office_managers(text);
drop function if exists public.complaint_desk_parse_deadline(text);
drop table if exists public.complaint_desk_remind_log;
delete from public.toolbox_settings where key = 'complaint_desk_remind_line';
