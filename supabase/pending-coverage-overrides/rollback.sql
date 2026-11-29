-- 撤銷誠實險名單手動覆寫（不刪已寫入的資料列，只拿掉 RPC；若要連表刪掉請另外確認）
drop function if exists public.biz_coverage_override_undo(text, bigint);
drop function if exists public.biz_coverage_override_save(text, jsonb);
drop function if exists public.biz_coverage_override_list(text, boolean);
drop function if exists public.biz_coverage_override_row_json(public.biz_coverage_overrides);
drop function if exists public.biz_coverage_override_norm(text);
-- drop table if exists public.biz_coverage_overrides;
