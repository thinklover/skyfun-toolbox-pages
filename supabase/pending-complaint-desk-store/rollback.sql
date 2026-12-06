-- 還原：移除客訴處理專區的資料庫儲存、可看範圍與後台函式。
-- 注意：會刪除 complaint_desk_cases 內所有案件與可看範圍設定。套用後若已有人登錄，請先到後台截圖或匯出再回滾。
drop function if exists public.complaint_desk_admin_clear_viewer(text, text);
drop function if exists public.complaint_desk_admin_set_viewer(text, text, boolean, text[]);
drop function if exists public.complaint_desk_admin_viewers(text);
drop function if exists public.complaint_desk_admin_delete(text, text);
drop function if exists public.complaint_desk_admin_list(text);
drop function if exists public.complaint_desk_save(text, jsonb);
drop function if exists public.complaint_desk_list(text);
drop function if exists public.complaint_desk_can_see(jsonb, text, text);
drop function if exists public.complaint_desk_scope(text);
drop function if exists public.complaint_desk_who(text);
drop function if exists public.complaint_desk_office_canon(text);
drop function if exists public.complaint_desk_offices();
drop table if exists public.complaint_desk_viewers;
drop table if exists public.complaint_desk_deleted;
drop table if exists public.complaint_desk_cases;
