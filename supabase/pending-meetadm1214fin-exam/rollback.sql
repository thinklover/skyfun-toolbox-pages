-- 撤銷：只刪這個課程的答案鍵（不刪其他課程；已產生的作答紀錄如需清除另行處理）
delete from public.course_exam_keys where course = 'meetadm1214fin';
