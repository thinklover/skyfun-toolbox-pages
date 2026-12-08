-- 業務週會小考「實登稽核・領款收據・管理費應收」20 題答案（待處長說「套用」）
-- 寫入共用資料庫 public.course_exam_keys；正式站也使用同一專案。只動 course = 'wkmeet1130'，不改 schema、不動其他課程。
begin;
delete from public.course_exam_keys where course = 'wkmeet1130';
insert into public.course_exam_keys (course, qid, answer) values
  ('wkmeet1130', 'm01', '1'),
  ('wkmeet1130', 'm02', '3'),
  ('wkmeet1130', 'm03', '4'),
  ('wkmeet1130', 'm04', '3'),
  ('wkmeet1130', 'm05', '4'),
  ('wkmeet1130', 'm06', '4'),
  ('wkmeet1130', 'm07', '3'),
  ('wkmeet1130', 'm08', '2'),
  ('wkmeet1130', 'm09', '2'),
  ('wkmeet1130', 'm10', '2'),
  ('wkmeet1130', 'm11', '4'),
  ('wkmeet1130', 'm12', '3'),
  ('wkmeet1130', 'm13', '1'),
  ('wkmeet1130', 'm14', '4'),
  ('wkmeet1130', 'm15', '3'),
  ('wkmeet1130', 'm16', '1'),
  ('wkmeet1130', 'm17', '1'),
  ('wkmeet1130', 'm18', '3'),
  ('wkmeet1130', 'm19', '1'),
  ('wkmeet1130', 'm20', '4');
commit;
-- 驗證：select qid, answer from public.course_exam_keys where course = 'wkmeet1130' order by qid;  -- 應為 20 筆
