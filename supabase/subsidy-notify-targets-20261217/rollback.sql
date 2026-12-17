-- T-159 回滾：只移除本次新增的物件，不碰其他表、函式或資料。
-- 注意：會一併刪除 subsidy_notify_targets 內已設定的通知對象。

drop function if exists public.subsidy_notify_targets_list(text);
drop function if exists public.subsidy_notify_targets_upsert(text, text, text, text, boolean);
drop function if exists public.subsidy_notify_targets_set_active(text, text, boolean);
drop function if exists public.subsidy_notify_targets_delete(text, text);
drop function if exists public.subsidy_notify_admin_staff(text);
drop function if exists public.subsidy_notify_is_admin(uuid);
drop view if exists public.v_subsidy_notify_targets_active;
drop table if exists public.subsidy_notify_targets;

notify pgrst, 'reload schema';
