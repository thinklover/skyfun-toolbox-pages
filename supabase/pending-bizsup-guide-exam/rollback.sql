-- 還原：移除業務主管專區執行要點考試。
-- 注意：會一併刪除 bizsup_guide_exam_attempts 的所有考試紀錄（成績、作答），套用後若已有人考過請先匯出再回滾。
drop function if exists public.bizsup_guide_exam_board(text);
drop function if exists public.bizsup_guide_exam_progress(text);
drop function if exists public.bizsup_guide_exam_submit(text, bigint, jsonb, boolean);
drop function if exists public.bizsup_guide_exam_start(text);
drop table if exists public.bizsup_guide_exam_attempts;
