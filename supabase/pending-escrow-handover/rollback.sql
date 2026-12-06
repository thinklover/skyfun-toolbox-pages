-- 還原「處長代管案件移轉」：移除勾選資料表與函式（勾選紀錄會一併刪除，套用前請先確認不需要）
drop function if exists public.escrow_handover_set(text, text, text, text, boolean);
drop function if exists public.escrow_handover_list(text);
drop function if exists public.escrow_handover_scope(text);
drop table if exists public.escrow_handover_checks;
