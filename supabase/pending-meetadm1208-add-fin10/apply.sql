-- 115/12/14 行政周會小考：在 meetadm1208 原 20 題（m01–m20）之後，加上財會錯誤樣態 10 題（m21–m30）的答案
-- 處長 12/14 00:57 更正「原本不是20題加財會的10題共30題嗎」、01:02 確認保留現有 20 題；00:58「直接套用上正式版」。
-- 只新增 course='meetadm1208' 的 m21–m30，不動 m01–m20，不動其他課程（含 meetadm1214fin）。可重複執行。
-- 通過條件：course_exam_submit 為 passed = (correct = total)，即全部答對（100%）才通過；題數 20→30 後比例不變，不需改函式或 schema。
begin;
delete from public.course_exam_keys where course = 'meetadm1208' and qid in ('m21', 'm22', 'm23', 'm24', 'm25', 'm26', 'm27', 'm28', 'm29', 'm30');
insert into public.course_exam_keys (course, qid, answer) values
  ('meetadm1208', 'm21', '3'),
  ('meetadm1208', 'm22', '1'),
  ('meetadm1208', 'm23', '4'),
  ('meetadm1208', 'm24', '4'),
  ('meetadm1208', 'm25', '4'),
  ('meetadm1208', 'm26', '1'),
  ('meetadm1208', 'm27', '3'),
  ('meetadm1208', 'm28', '3'),
  ('meetadm1208', 'm29', '2'),
  ('meetadm1208', 'm30', '4');
commit;
-- 驗證：select qid, answer from public.course_exam_keys where course = 'meetadm1208' order by qid;  -- 應為 30 筆（m01–m30）
