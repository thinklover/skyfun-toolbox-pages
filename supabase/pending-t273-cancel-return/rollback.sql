-- T-273 退回補正：回復（只刪除本次新增的函式與資料表，不動其他任何東西）
-- 注意：會一併刪除所有退回紀錄與歷史。object_cancel_requests 本身不受影響
-- （退回中的申請 status 本來就是 pending，刪除後在舊畫面就是一般「未審核」）。

begin;

drop function if exists public.object_cancel_return_info(text);
drop function if exists public.object_cancel_resubmit(text, bigint, jsonb);
drop function if exists public.object_cancel_return(text, bigint, text);
drop function if exists public.object_cancel_can_return(uuid);

drop table if exists public.object_cancel_return_log;
drop table if exists public.object_cancel_returns;
drop table if exists public.object_cancel_return_settings;

commit;

notify pgrst, 'reload schema';
