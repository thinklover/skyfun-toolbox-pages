-- 撤銷 pending-rentmgr-repair-edit/apply.sql
-- 只刪這次新增的覆寫表與相關函數，不動其他表。

drop function if exists public.rentmgr_repair_edit_save(text, text, text, text, jsonb);
drop function if exists public.rentmgr_repair_edit_list(text);
drop function if exists public.rentmgr_repair_edit_key(text, text, text);
drop function if exists public.rentmgr_zone_ok(uuid);
drop table if exists public.rentmgr_repair_edits;
