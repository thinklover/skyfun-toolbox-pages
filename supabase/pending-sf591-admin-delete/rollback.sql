-- 撤銷刪除功能（不動已刪除的備份資料）
drop function if exists public.sf591_listing_admin_delete(text, bigint[]);
-- 若要把某筆刪掉的紀錄救回：
-- 簡單作法（id 是 GENERATED ALWAYS，要加 overriding system value）：insert into public.sf591_listing_logs (id,user_id,username,user_name,team,poster_name,address,region,rent,title,kind,session_id,status,listing_id,listing_url,error_msg,admin_note,started_at,confirmed_at,finished_at,created_at,updated_at) overriding system value
--   select id,user_id,username,user_name,team,poster_name,address,region,rent,title,kind,session_id,status,listing_id,listing_url,error_msg,admin_note,started_at,confirmed_at,finished_at,created_at,updated_at
--   from public.sf591_listing_logs_deleted where id = <要救回的 id>;
--   之後再 delete from public.sf591_listing_logs_deleted where id = <同一個 id>;
