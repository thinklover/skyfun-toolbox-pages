-- 行政週會小考「財會錯誤樣態」30 題答案（待處長說「套用」）
-- 出自財會專區實際退件原因（12/08–12/11 案件，已去識別化）與工具箱財會表單規則；answer = 正確選項的 id（選項 id 依顯示順序 "1".."4"）。
-- 寫入共用資料庫 public.course_exam_keys；正式站也使用同一專案。只動 course = 'meetadm1214fin'，不改 schema、不動其他課程（含 meetadm1208）。
begin;
delete from public.course_exam_keys where course = 'meetadm1214fin';
insert into public.course_exam_keys (course, qid, answer) values
  ('meetadm1214fin', 'f01', '3'),
  ('meetadm1214fin', 'f02', '1'),
  ('meetadm1214fin', 'f03', '4'),
  ('meetadm1214fin', 'f04', '2'),
  ('meetadm1214fin', 'f05', '2'),
  ('meetadm1214fin', 'f06', '4'),
  ('meetadm1214fin', 'f07', '1'),
  ('meetadm1214fin', 'f08', '3'),
  ('meetadm1214fin', 'f09', '4'),
  ('meetadm1214fin', 'f10', '3'),
  ('meetadm1214fin', 'f11', '1'),
  ('meetadm1214fin', 'f12', '2'),
  ('meetadm1214fin', 'f13', '1'),
  ('meetadm1214fin', 'f14', '4'),
  ('meetadm1214fin', 'f15', '2'),
  ('meetadm1214fin', 'f16', '3'),
  ('meetadm1214fin', 'f17', '2'),
  ('meetadm1214fin', 'f18', '1'),
  ('meetadm1214fin', 'f19', '4'),
  ('meetadm1214fin', 'f20', '3'),
  ('meetadm1214fin', 'f21', '3'),
  ('meetadm1214fin', 'f22', '2'),
  ('meetadm1214fin', 'f23', '4'),
  ('meetadm1214fin', 'f24', '1'),
  ('meetadm1214fin', 'f25', '2'),
  ('meetadm1214fin', 'f26', '4'),
  ('meetadm1214fin', 'f27', '1'),
  ('meetadm1214fin', 'f28', '3'),
  ('meetadm1214fin', 'f29', '1'),
  ('meetadm1214fin', 'f30', '4');
commit;
-- 驗證：select qid, answer from public.course_exam_keys where course = 'meetadm1214fin' order by qid;  -- 應為 30 筆
