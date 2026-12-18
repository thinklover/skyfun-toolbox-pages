-- 整個撤回 T-163 閱畢知悉前台名單：drop 三個唯讀函式（v1 兩個＋v2 的 viewer）。
-- 不動 toolbox_notice_ack 表與既有閱畢紀錄，也不動 toolbox_notice_ack_set。前端可容忍函式不存在（顯示「名單待資料庫更新」）。可重複執行。

begin;

drop function if exists public.toolbox_doc_ack_status(text, text);
drop function if exists public.toolbox_doc_ack_viewer(uuid);
drop function if exists public.toolbox_doc_ack_audience();

commit;
