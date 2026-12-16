-- 還原領據照會完成送出函式。已寫入 fin_reports 的案件保留，不刪資料。

begin;

drop function if exists public.fin_report_submit_receipt_endorse(text, jsonb);
drop function if exists public.fin_report_receipt_endorse_mine(text);

notify pgrst, 'reload schema';

commit;
