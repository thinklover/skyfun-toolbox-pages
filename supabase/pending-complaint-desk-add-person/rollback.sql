-- 回滾：客訴後台新增人員函式。不改資料表內容。
drop function if exists public.complaint_desk_admin_search_accounts(text, text);
drop function if exists public.complaint_desk_admin_add_person(text, text, boolean, text[]);
