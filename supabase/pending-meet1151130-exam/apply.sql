-- 115/11/30 行政週會小考答案（未套用，需處長核准）
-- 寫入共用資料庫 public.course_exam_keys；正式站也使用同一專案。

delete from public.course_exam_keys where course = 'meet1151130';
insert into public.course_exam_keys (course, qid, answer) values
  ('meet1151130', 'q01', '3'),
  ('meet1151130', 'q02', '1'),
  ('meet1151130', 'q03', '4'),
  ('meet1151130', 'q04', '2'),
  ('meet1151130', 'q05', '2'),
  ('meet1151130', 'q06', '3'),
  ('meet1151130', 'q07', '1'),
  ('meet1151130', 'q08', '4'),
  ('meet1151130', 'q09', '2'),
  ('meet1151130', 'q10', '1');
