-- 回滾 apply.sql：只移除 trigger 與函式。可重複執行。
-- ・保留紀錄表 admin_resign_disable_log（稽核用；確定不要再手動：drop table if exists public.admin_resign_disable_log;）
-- ・不會把任何帳號改回 active。要還原補停用的帳號請先跑 backfill-rollback.sql（它不依賴本檔的函式，回滾前後都可跑），
--   個別帳號請到後台帳號管理重新啟用。
-- ・既有函式、既有 trigger（admin_hire_milestone_staff_*）都沒被 apply.sql 改過，這裡也不碰。
begin;

drop trigger if exists admin_resign_disable_staff_iu on public.admin_points_staff;
drop trigger if exists admin_resign_disable_org_leave_i on public.admin_org_leave;
drop trigger if exists admin_resign_disable_acct_restore on public.toolbox_accounts;

drop function if exists public.admin_resign_disable_staff_trg();
drop function if exists public.admin_resign_disable_org_leave_trg();
drop function if exists public.admin_resign_disable_acct_trg();
drop function if exists public.admin_resign_disable_rehire_notice(text, text);
drop function if exists public.admin_resign_disable_accounts(text, text, boolean);

commit;

notify pgrst, 'reload schema';
