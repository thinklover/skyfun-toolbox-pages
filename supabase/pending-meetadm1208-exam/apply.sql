-- 行政週會小考「實登稽核・領款收據・管理費應收」20 題答案（待處長說「套用」）
-- 由業務週會小考 wkmeet1130 複製而來，答案與 wkmeet1130 完全相同（= docs/weekly-meeting/meeting-exam-1130-data.js 的 localAnswers）。
-- 寫入共用資料庫 public.course_exam_keys；正式站也使用同一專案。只動 course = 'meetadm1208'，不改 schema、不動其他課程（含 wkmeet1130）。
begin;
delete from public.course_exam_keys where course = 'meetadm1208';
insert into public.course_exam_keys (course, qid, answer) values
  ('meetadm1208', 'm01', '1'),
  ('meetadm1208', 'm02', '3'),
  ('meetadm1208', 'm03', '4'),
  ('meetadm1208', 'm04', '3'),
  ('meetadm1208', 'm05', '4'),
  ('meetadm1208', 'm06', '4'),
  ('meetadm1208', 'm07', '3'),
  ('meetadm1208', 'm08', '2'),
  ('meetadm1208', 'm09', '2'),
  ('meetadm1208', 'm10', '2'),
  ('meetadm1208', 'm11', '4'),
  ('meetadm1208', 'm12', '3'),
  ('meetadm1208', 'm13', '1'),
  ('meetadm1208', 'm14', '4'),
  ('meetadm1208', 'm15', '3'),
  ('meetadm1208', 'm16', '1'),
  ('meetadm1208', 'm17', '1'),
  ('meetadm1208', 'm18', '3'),
  ('meetadm1208', 'm19', '1'),
  ('meetadm1208', 'm20', '4');
commit;
-- 驗證：select qid, answer from public.course_exam_keys where course = 'meetadm1208' order by qid;  -- 應為 20 筆
