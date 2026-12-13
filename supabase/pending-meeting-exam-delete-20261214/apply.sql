-- 行政周會考試成績後台：刪除成績（軟刪除）
-- 處長 12/14 01:20「行政週會考試成績後台要可以刪除」。【已套用 2026-12-14】
-- 做法：course_exam_attempts 加 deleted_at / deleted_by / delete_note；被刪的紀錄留在資料庫，
--       但後台、成績榜（course_exam_overview）、本人進度與重考判斷都不再計入。
-- 可重複執行（冪等）。

alter table public.course_exam_attempts
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by text,
  add column if not exists delete_note text;
create index if not exists course_exam_attempts_deleted_idx on public.course_exam_attempts (deleted_at) where deleted_at is not null;

-- 1) 刪除（軟刪除）函式：需修改密碼
create or replace function public.course_exam_admin_delete(p_secret text, p_ids bigint[], p_note text default null)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_ids bigint[]; v_n int;
begin
  -- 只接受「修改密碼」（與帳號管理密碼）；一般後台密碼只能看、不能刪
  if not public.toolbox_check_admin_edit(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_ids is null or cardinality(p_ids) = 0 then
    return json_build_object('ok', false, 'error', '沒有選取要刪除的成績');
  end if;
  if cardinality(p_ids) > 200 then
    return json_build_object('ok', false, 'error', '一次最多刪除 200 筆');
  end if;
  with d as (
    update public.course_exam_attempts
       set deleted_at = now(), deleted_by = '後台修改密碼', delete_note = left(p_note, 200)
     where id = any(p_ids)
       and deleted_at is null
       and status <> 'abandoned'
       and course like 'meet%'          -- 只動行政周會小考（meet…），其他課程與業務週會不受影響
    returning id)
  select coalesce(array_agg(id order by id), '{}'), count(*) into v_ids, v_n from d;
  if v_n = 0 then
    return json_build_object('ok', false, 'error', '找不到可刪除的成績（可能已被刪除）');
  end if;
  return json_build_object('ok', true, 'deleted', v_n, 'ids', v_ids);
end; $$;
revoke all on function public.course_exam_admin_delete(text, bigint[], text) from public;
grant execute on function public.course_exam_admin_delete(text, bigint[], text) to anon, authenticated;

-- 2) 後台列表：隱藏已刪除；people 多回傳 ids（供「每人最高分」檢視刪除用）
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
        min(a.submitted_at) filter (where a.passed) as "passedAt",
        array_agg(a.id order by a.id) as ids
      from public.course_exam_attempts a
      join public.toolbox_accounts acc on acc.id = a.user_id
      where a.status <> 'in_progress' and a.deleted_at is null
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
      where a.status <> 'abandoned' and a.deleted_at is null
      order by a.started_at desc, a.id desc limit greatest(1, least(coalesce(p_limit, 3000), 5000))
    ) i), '[]'::json));
end; $function$
;
grant execute on function public.course_exam_admin_list(text, int) to anon, authenticated;

-- 3) 公開成績榜（行政周會「成績板」）：隱藏已刪除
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
      where a.status <> 'in_progress' and a.deleted_at is null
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

-- 4) 本人進度／開始考試／交卷：已刪除的紀錄不算（刪掉滿分那筆＝可重考）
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
    'passed', exists (select 1 from public.course_exam_attempts where deleted_at is null and user_id = v_uid and course = p_course and passed),
    'best', (select max(correct) from public.course_exam_attempts where deleted_at is null and user_id = v_uid and course = p_course and status = 'submitted'),
    'inProgress', exists (select 1 from public.course_exam_attempts where deleted_at is null and user_id = v_uid and course = p_course and status = 'in_progress' and deadline_at > now()),
    'items', coalesce((select json_agg(row_to_json(x)) from (
      select id, retake, status, correct, total, passed, started_at as "startedAt",
        duration_sec as "durationSec", auto_submitted as "autoSubmitted", overtime
      from public.course_exam_attempts where deleted_at is null and user_id = v_uid and course = p_course and status <> 'in_progress'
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
  where deleted_at is null and user_id = v_uid and course = p_course and status = 'in_progress' and deadline_at > now()
  order by started_at desc, id desc limit 1;
  if found then
    return json_build_object('ok', true, 'resumed', true, 'attemptId', v_row.id, 'qids', v_row.qids,
      'retake', v_row.retake, 'deadlineAt', v_row.deadline_at, 'serverNow', now());
  end if;
  if exists (select 1 from public.course_exam_attempts where deleted_at is null and user_id = v_uid and course = p_course and passed) then
    return json_build_object('ok', false, 'done', true, 'error', '這個課程的考試已經滿分通過');
  end if;
  select coalesce(array_agg(qid order by random()), '{}') into v_qids
  from public.course_exam_keys where course = p_course;
  if cardinality(v_qids) = 0 then
    return json_build_object('ok', false, 'error', '這個課程還沒有考試題目');
  end if;
  update public.course_exam_attempts set status = 'abandoned'
  where deleted_at is null and user_id = v_uid and course = p_course and status = 'in_progress';
  select count(*) into v_retake from public.course_exam_attempts
  where deleted_at is null and user_id = v_uid and course = p_course and status = 'submitted';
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
  select * into v_row from public.course_exam_attempts where id = p_attempt_id and user_id = v_uid and deleted_at is null for update;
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
