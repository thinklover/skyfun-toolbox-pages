-- T-238 撤銷：只移除 meetadm1228 的答案（course_exam_keys）。
-- 不動其他課程的答案、不動任何函式、不移除 explanation 欄位（T-193 起其他課程仍在使用）。
-- 作答紀錄（course_exam_attempts）預設保留；如確定要一併清除，再手動執行最下方註解的 delete。
begin;

delete from public.course_exam_keys where course = 'meetadm1228';

commit;

-- （選擇性）清除這個課程的作答紀錄：
-- delete from public.course_exam_attempts where course = 'meetadm1228';
