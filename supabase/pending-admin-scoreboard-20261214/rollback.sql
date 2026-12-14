-- 行政計分表 回滾：移除本次新增的 asb_* 函式、觸發器與資料表。
-- 不碰任何 msb_* 表／函式，也不動 public.msb_require_user。
-- ⚠ drop table 會永久刪除行政計分表的所有名單、加減分紀錄、月分數／獎金與權限名單；需要時請先備份，例如：
--   create table backup_asb_entries_20261214 as table public.asb_entries;
--   create table backup_asb_month_scores_20261214 as table public.asb_month_scores;

begin;

drop function if exists public.asb_list(text, text);
drop function if exists public.asb_person_add(text, text, text);
drop function if exists public.asb_person_patch(text, bigint, jsonb);
drop function if exists public.asb_person_remove(text, bigint);
drop function if exists public.asb_project_add(text, text);
drop function if exists public.asb_project_remove(text, bigint);
drop function if exists public.asb_entry_save(text, jsonb);
drop function if exists public.asb_entry_delete(text, bigint);
drop function if exists public.asb_month_score_upsert(text, jsonb);
drop function if exists public.asb_year_scores(text, text);
drop function if exists public.asb_editors_list(text);
drop function if exists public.asb_editors_set(text, uuid, boolean);

-- 資料表（觸發器隨 asb_entries 一起刪除）
drop table if exists public.asb_entries;
drop table if exists public.asb_month_scores;
drop table if exists public.asb_editors;
drop table if exists public.asb_projects;
drop table if exists public.asb_people;

drop function if exists public.asb_entries_sync_tg();
drop function if exists public.asb_sync_month_score(bigint, text, uuid);
drop function if exists public.asb_sync_roster();
drop function if exists public.asb_default_project();
drop function if exists public.asb_title_rank(text);
drop function if exists public.asb_actor(uuid);
drop function if exists public.asb_is_admin(uuid);
drop function if exists public.asb_can_view_all(text, text);

commit;

notify pgrst, 'reload schema';
