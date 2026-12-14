-- 回滾：還原 5 支函式為套用前的版本、移除刪除函式。
-- 注意：欄位 deleted_at/deleted_by/delete_note 保留（不丟備份）。回滾後舊函式不認 deleted_at，
--       被軟刪除的成績會重新出現在後台與成績榜；若要維持隱藏，請不要回滾。

drop function if exists public.course_exam_admin_delete(text, bigint[], text);

CREATE OR REPLACE FUNCTION public.course_exam_admin_list(p_secret text, p_limit integer DEFAULT 3000)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  return json_build_object('ok', true,
    'totals', coalesce((select json_object_agg(course, n) from (
      select course, count(*) as n from public.course_exam_keys group by course) t), '{}'::json),
    'people', coalesce((select json_agg(row_to_json(x)) from (
      select coalesce(nullif(acc.name, ''), acc.username) as name, acc.team, a.course,
        bool_or(a.passed) as passed,
        count(*) filter (where a.status = 'submitted') as attempts,
        max(a.correct) filter (where a.status = 'submitted') as best,
        (array_agg(a.correct order by a.submitted_at desc nulls last) filter (where a.status = 'submitted'))[1] as last,
        max(a.total) as total,
        max(a.submitted_at) as "lastAt",
        min(a.submitted_at) filter (where a.passed) as "passedAt"
      from public.course_exam_attempts a
      join public.toolbox_accounts acc on acc.id = a.user_id
      where a.status <> 'in_progress'
      group by acc.id, acc.name, acc.username, acc.team, a.course
    ) x), '[]'::json),
    'videos', coalesce((select json_agg(row_to_json(v)) from (
      select coalesce(nullif(acc.name, ''), acc.username) as name, acc.team, w.course,
        course_video_pct(w.segs, w.duration) as pct, w.completed_at as "completedAt", w.updated_at as "updatedAt"
      from public.course_video_watch w
      join public.toolbox_accounts acc on acc.id = w.user_id
    ) v), '[]'::json),
    'items', coalesce((select json_agg(row_to_json(i)) from (
      select a.id, a.user_name as name, acc.team, a.course, a.retake, a.status, a.correct, a.total, a.passed,
        a.started_at as "startedAt", a.submitted_at as "submittedAt", a.duration_sec as "durationSec",
        a.auto_submitted as "autoSubmitted", a.overtime
      from public.course_exam_attempts a
      left join public.toolbox_accounts acc on acc.id = a.user_id
      where a.status <> 'abandoned'
      order by a.started_at desc, a.id desc limit greatest(1, least(coalesce(p_limit, 3000), 5000))
    ) i), '[]'::json));
end; $function$
;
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
end; $function$
;
CREATE OR REPLACE FUNCTION public.course_exam_progress(p_token text, p_course text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  return json_build_object('ok', true,
    'total', (select count(*) from public.course_exam_keys where course = p_course),
    'passed', exists (select 1 from public.course_exam_attempts where user_id = v_uid and course = p_course and passed),
    'best', (select max(correct) from public.course_exam_attempts where user_id = v_uid and course = p_course and status = 'submitted'),
    'inProgress', exists (select 1 from public.course_exam_attempts where user_id = v_uid and course = p_course and status = 'in_progress' and deadline_at > now()),
    'items', coalesce((select json_agg(row_to_json(x)) from (
      select id, retake, status, correct, total, passed, started_at as "startedAt",
        duration_sec as "durationSec", auto_submitted as "autoSubmitted", overtime
      from public.course_exam_attempts where user_id = v_uid and course = p_course and status <> 'in_progress'
      order by started_at desc, id desc limit 30
    ) x), '[]'::json));
end; $function$
;
CREATE OR REPLACE FUNCTION public.course_exam_start(p_token text, p_course text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid; v_acc public.toolbox_accounts%rowtype; v_row public.course_exam_attempts%rowtype;
  v_qids text[]; v_retake int;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_acc from public.toolbox_accounts where id = v_uid;
  select * into v_row from public.course_exam_attempts
  where user_id = v_uid and course = p_course and status = 'in_progress' and deadline_at > now()
  order by started_at desc, id desc limit 1;
  if found then
    return json_build_object('ok', true, 'resumed', true, 'attemptId', v_row.id, 'qids', v_row.qids,
      'retake', v_row.retake, 'deadlineAt', v_row.deadline_at, 'serverNow', now());
  end if;
  if exists (select 1 from public.course_exam_attempts where user_id = v_uid and course = p_course and passed) then
    return json_build_object('ok', false, 'done', true, 'error', '這個課程的考試已經滿分通過');
  end if;
  select coalesce(array_agg(qid order by random()), '{}') into v_qids
  from public.course_exam_keys where course = p_course;
  if cardinality(v_qids) = 0 then
    return json_build_object('ok', false, 'error', '這個課程還沒有考試題目');
  end if;
  update public.course_exam_attempts set status = 'abandoned'
  where user_id = v_uid and course = p_course and status = 'in_progress';
  select count(*) into v_retake from public.course_exam_attempts
  where user_id = v_uid and course = p_course and status = 'submitted';
  insert into public.course_exam_attempts (user_id, username, user_name, course, retake, qids, deadline_at, total)
  values (v_uid, v_acc.username, coalesce(nullif(v_acc.name, ''), v_acc.username), p_course, v_retake, v_qids,
    now() + cardinality(v_qids) * interval '1 minute', cardinality(v_qids))
  returning * into v_row;
  return json_build_object('ok', true, 'resumed', false, 'attemptId', v_row.id, 'qids', v_row.qids,
    'retake', v_row.retake, 'deadlineAt', v_row.deadline_at, 'serverNow', now());
end; $function$
;
CREATE OR REPLACE FUNCTION public.course_exam_submit(p_token text, p_attempt_id bigint, p_answers jsonb, p_auto boolean DEFAULT false)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid; v_row public.course_exam_attempts%rowtype; v_answers jsonb := coalesce(p_answers, '{}'::jsonb);
  v_results jsonb := '{}'::jsonb; v_correct int := 0; q text; v_key text; v_ok boolean;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_row from public.course_exam_attempts where id = p_attempt_id and user_id = v_uid for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這份考卷'); end if;
  if v_row.status <> 'in_progress' then return json_build_object('ok', false, 'error', '這份考卷已交卷或已作廢'); end if;

  foreach q in array v_row.qids loop
    select answer into v_key from public.course_exam_keys where course = v_row.course and qid = q;
    v_ok := v_key is not null and (v_answers ->> q) = v_key;
    if v_ok then v_correct := v_correct + 1; end if;
    v_results := v_results || jsonb_build_object(q, v_ok);
  end loop;

  update public.course_exam_attempts set
    status = 'submitted',
    submitted_at = now(),
    duration_sec = greatest(0, extract(epoch from (now() - started_at))::int),
    auto_submitted = coalesce(p_auto, false),
    overtime = now() > deadline_at + interval '90 seconds',
    correct = v_correct,
    passed = v_correct = v_row.total,
    answers = v_answers,
    results = v_results
  where id = v_row.id
  returning * into v_row;

  return json_build_object('ok', true, 'attemptId', v_row.id, 'course', v_row.course, 'retake', v_row.retake,
    'correct', v_row.correct, 'total', v_row.total, 'passed', v_row.passed, 'results', v_row.results,
    'durationSec', v_row.duration_sec, 'overtime', v_row.overtime, 'autoSubmitted', v_row.auto_submitted);
end; $function$
;
