-- 115/12/07 行政周會小考「星鴻系統公告」10 題答案（待處長說「套用」）
-- 寫入共用資料庫 public.course_exam_keys；正式站也使用同一專案。只動 course = 'meet1151207'，不改 schema、不動其他課程。
begin;
delete from public.course_exam_keys where course = 'meet1151207';
insert into public.course_exam_keys (course, qid, answer) values
  ('meet1151207', 'q01', '1'),
  ('meet1151207', 'q02', '2'),
  ('meet1151207', 'q03', '3'),
  ('meet1151207', 'q04', '4'),
  ('meet1151207', 'q05', '1'),
  ('meet1151207', 'q06', '2'),
  ('meet1151207', 'q07', '4'),
  ('meet1151207', 'q08', '1'),
  ('meet1151207', 'q09', '3'),
  ('meet1151207', 'q10', '2');
commit;
-- 驗證：select qid, answer from public.course_exam_keys where course = 'meet1151207' order by qid;  -- 應為 10 筆
