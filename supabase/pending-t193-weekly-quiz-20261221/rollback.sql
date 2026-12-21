-- T-193 撤銷：只移除 meetadm1221、lvrerr1221 兩個課程的答案與本次新增的 course_exam_review。
-- 不動其他課程的答案、不動 course_exam_start／submit／progress／overview。
-- 作答紀錄（course_exam_attempts）預設保留；如確定要一併清除，再手動執行最下方註解的 delete。
begin;

drop function if exists public.course_exam_review(text, bigint);

delete from public.course_exam_keys where course in ('meetadm1221', 'lvrerr1221');

-- explanation 欄位是本次 apply 新增；若已沒有其他課程使用（全部為 null）才移除，否則保留並提示
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'course_exam_keys' and column_name = 'explanation') then
    if exists (select 1 from public.course_exam_keys where explanation is not null) then
      raise notice 'course_exam_keys.explanation 仍有其他課程使用，保留欄位';
    else
      alter table public.course_exam_keys drop column explanation;
    end if;
  end if;
end $$;

commit;

-- （選擇性）清除這兩個課程的作答紀錄：
-- delete from public.course_exam_attempts where course in ('meetadm1221', 'lvrerr1221');
