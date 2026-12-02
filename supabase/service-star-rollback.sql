-- 星鴻服務之星 回滾 SQL（對應 service-star.sql）
-- 用法：整份貼到 Supabase SQL Editor 執行。會刪掉所有服務之星資料表內容，執行前請先確認不需保留。
-- bucket 內的截圖：Supabase 不允許用 SQL 直接刪 storage.objects，
--   請在 Dashboard → Storage → service-star 清空後刪除 bucket，或用 Storage API 刪除。

drop function if exists public.service_star_mark(text, bigint[], text, text, text);
drop function if exists public.service_star_admin_list(text, text);
drop function if exists public.service_star_my(text);
drop function if exists public.service_star_withdraw(text, bigint);
drop function if exists public.service_star_submit(text, jsonb);
drop function if exists public.service_star_prepare_upload(text, text);
drop function if exists public.service_star_perf_month(date);
drop function if exists public.service_star_actor(text);

drop policy if exists service_star_anon_insert on storage.objects;
drop policy if exists service_star_public_read on storage.objects;

drop table if exists public.service_star_reviews;
