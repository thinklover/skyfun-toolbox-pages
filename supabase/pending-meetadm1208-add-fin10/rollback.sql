-- 撤銷：只刪除 meetadm1208 新增的 m21–m30 答案，m01–m20 不動
delete from public.course_exam_keys where course = 'meetadm1208' and qid in ('m21', 'm22', 'm23', 'm24', 'm25', 'm26', 'm27', 'm28', 'm29', 'm30');
