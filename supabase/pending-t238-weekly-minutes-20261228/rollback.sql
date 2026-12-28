-- 回復：只刪除 2026-12-28 這篇會議記錄及其閱畢紀錄（acks），不動其他日期。
-- 待為倢核准，尚未套用；共用資料庫（xpbownhiedurytlyqszu）。
-- admin_weekly_meeting_acks／admin_weekly_meeting_remind_log 以 on delete cascade 連動，這裡仍先明確刪 acks。

begin;

delete from public.admin_weekly_meeting_acks where meeting_id in (select id from public.admin_weekly_meetings where meeting_date = date '2026-12-28');
delete from public.admin_weekly_meetings where meeting_date = date '2026-12-28';

commit;
