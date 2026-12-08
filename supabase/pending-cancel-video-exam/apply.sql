-- 115/12/08 業務周會「解約系統操作教學影片」20 題小考答案（已套用 2026-12-08 10:44 台北）
-- 寫入共用資料庫 public.course_exam_keys；正式站也使用同一專案。只動 course = 'wkcancel1208'。

delete from public.course_exam_keys where course = 'wkcancel1208';
insert into public.course_exam_keys (course, qid, answer) values
  ('wkcancel1208', 'v01', '1'),
  ('wkcancel1208', 'v02', '1'),
  ('wkcancel1208', 'v03', '1'),
  ('wkcancel1208', 'v04', '2'),
  ('wkcancel1208', 'v05', '3'),
  ('wkcancel1208', 'v06', '1'),
  ('wkcancel1208', 'v07', '1'),
  ('wkcancel1208', 'v08', '1'),
  ('wkcancel1208', 'v09', '3'),
  ('wkcancel1208', 'v10', '3'),
  ('wkcancel1208', 'v11', '3'),
  ('wkcancel1208', 'v12', '4'),
  ('wkcancel1208', 'v13', '3'),
  ('wkcancel1208', 'v14', '3'),
  ('wkcancel1208', 'v15', '1'),
  ('wkcancel1208', 'v16', '4'),
  ('wkcancel1208', 'v17', '1'),
  ('wkcancel1208', 'v18', '1'),
  ('wkcancel1208', 'v19', '2'),
  ('wkcancel1208', 'v20', '4');
