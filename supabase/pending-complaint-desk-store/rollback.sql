-- 還原：移除客訴處理專區的資料庫儲存與後台函式。
-- 注意：會刪除 complaint_desk_cases 內所有案件。套用後若已有人登錄，請先到後台匯出或截圖再回滾。
drop function if exists public.complaint_desk_admin_delete(text, text);
drop function if exists public.complaint_desk_admin_list(text);
drop function if exists public.complaint_desk_save(text, jsonb);
drop function if exists public.complaint_desk_list(text);
drop function if exists public.complaint_desk_who(text);
drop table if exists public.complaint_desk_deleted;
drop table if exists public.complaint_desk_cases;
