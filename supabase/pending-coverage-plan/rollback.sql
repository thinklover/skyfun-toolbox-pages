-- 撤銷預計離職日／預計加保日（不刪已寫入的資料列，只拿掉 RPC；若要連表刪掉請另外確認）
drop function if exists public.biz_coverage_plan_save(text, jsonb);
drop function if exists public.biz_coverage_plan_list(text);
drop function if exists public.biz_coverage_plan_row_json(public.biz_coverage_plan);
drop function if exists public.biz_coverage_plan_norm(text);
-- drop table if exists public.biz_coverage_plan;
