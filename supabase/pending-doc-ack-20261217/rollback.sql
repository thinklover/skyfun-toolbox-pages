-- 撤回 T-163 閱畢知悉前台名單：只 drop 本次新增的兩個唯讀函式。
-- 不動 toolbox_notice_ack 表與既有閱畢紀錄（含 secretary-policy-1151012 的紀錄），也不動 toolbox_notice_ack_set。
-- 前端可容忍：toolbox_doc_ack_status 不存在時，只顯示「名單待資料庫更新」，閱畢知悉按鈕照常可用。可重複執行。

begin;

drop function if exists public.toolbox_doc_ack_status(text, text);
drop function if exists public.toolbox_doc_ack_audience();

commit;
