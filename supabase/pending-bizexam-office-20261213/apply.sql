-- 業務週會小考公開成績板「處所」欄：course_exam_overview 的 items 每筆多回傳 team（toolbox_accounts.team）。
-- 尚未套用；等處長說「套用」才執行。除 items 多一欄 team 外，其餘與線上定義完全相同。
begin;

CREATE OR REPLACE FUNCTION public.course_exam_overview(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if admin_qa_user_id(p_token) is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  return json_build_object('ok', true,
    'totals', coalesce((select json_object_agg(course, n) from (
      select course, count(*) as n from public.course_exam_keys group by course) t), '{}'::json),
    'items', coalesce((select json_agg(row_to_json(x)) from (
      select coalesce(nullif(acc.name, ''), acc.username) as name,
        trim(coalesce(acc.team, '')) as team,
        a.course,
        bool_or(a.passed) as passed,
        count(*) filter (where a.status = 'submitted') as attempts,
        max(a.correct) filter (where a.status = 'submitted') as best,
        max(a.total) as total,
        max(a.submitted_at) as "lastAt",
        min(a.submitted_at) filter (where a.passed) as "passedAt"
      from public.course_exam_attempts a
      join public.toolbox_accounts acc on acc.id = a.user_id
      where a.status <> 'in_progress'
      group by acc.id, acc.name, acc.username, a.course
    ) x), '[]'::json),
    'videos', coalesce((select json_agg(row_to_json(v)) from (
      select coalesce(nullif(acc.name, ''), acc.username) as name, w.course,
        course_video_pct(w.segs, w.duration) as pct, w.completed_at as "completedAt", w.updated_at as "updatedAt"
      from public.course_video_watch w
      join public.toolbox_accounts acc on acc.id = w.user_id
    ) v), '[]'::json));
end; $function$;

commit;
