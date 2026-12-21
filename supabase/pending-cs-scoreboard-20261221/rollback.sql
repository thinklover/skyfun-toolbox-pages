-- 客服計分表 回滾：移除本次新增的 csb_* 函式、觸發器與資料表。
-- 不碰任何 asb_*／msb_* 表／函式，也不動 public.msb_require_user。
-- ⚠ drop table 會永久刪除客服計分表的所有名單、加減分紀錄、月分數／獎金與權限名單；需要時請先備份，例如：
--   create table backup_csb_entries_20261221 as table public.csb_entries;
--   create table backup_csb_month_scores_20261221 as table public.csb_month_scores;

begin;

drop function if exists public.csb_list(text, text);
drop function if exists public.csb_person_add(text, text, text);
drop function if exists public.csb_person_patch(text, bigint, jsonb);
drop function if exists public.csb_person_remove(text, bigint);
drop function if exists public.csb_project_add(text, text);
drop function if exists public.csb_project_remove(text, bigint);
drop function if exists public.csb_entry_save(text, jsonb);
drop function if exists public.csb_entry_delete(text, bigint);
drop function if exists public.csb_month_score_upsert(text, jsonb);
drop function if exists public.csb_year_scores(text, text);
drop function if exists public.csb_editors_list(text);
drop function if exists public.csb_editors_set(text, uuid, boolean);

-- 資料表（觸發器隨 csb_entries 一起刪除）
drop table if exists public.csb_entries;
drop table if exists public.csb_month_scores;
drop table if exists public.csb_editors;
drop table if exists public.csb_projects;
drop table if exists public.csb_people;

drop function if exists public.csb_entries_sync_tg();
drop function if exists public.csb_sync_month_score(bigint, text, uuid);
drop function if exists public.csb_sync_roster();
drop function if exists public.csb_default_project();
drop function if exists public.csb_title_rank(text);
drop function if exists public.csb_actor(uuid);
drop function if exists public.csb_is_admin(uuid);
drop function if exists public.csb_can_view_all(text, text);

commit;

notify pgrst, 'reload schema';
