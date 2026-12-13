-- 回滾：小考後台刪除作答紀錄（supabase/pending-quiz-delete-attempt-20261210/apply.sql）
-- 1. 把 quiz_attempt_deleted_log 內尚未還原的被刪紀錄寫回 quiz_attempts（原 id、原 attempt_no），標記 restored_at
-- 2. drop public.quiz_admin_delete_attempt
-- 3. quiz_admin_overview 還原為套用前版本（orig-defs/quiz_admin_overview.sql）
-- quiz_attempt_deleted_log 保留不 drop（避免丟失備份）。可重複執行。

begin;

-- ---------- 1. 寫回被刪紀錄 ----------
do $$
declare
  r record;
  v public.quiz_attempts%rowtype;
begin
  if to_regclass('public.quiz_attempt_deleted_log') is null then
    return;
  end if;
  execute 'alter table public.quiz_attempt_deleted_log add column if not exists restored_at timestamptz';

  -- 由最後一次刪除往前還原，逐步倒轉當時的遞補編號
  for r in execute
    'select log_id, attempt from public.quiz_attempt_deleted_log where restored_at is null order by log_id desc'
  loop
    v := jsonb_populate_record(null::public.quiz_attempts, r.attempt);

    if exists (select 1 from public.quiz_attempts where id = v.id) then
      -- 同 id 已存在（之前已手動寫回）：只標記
      update public.quiz_attempt_deleted_log set restored_at = now() where log_id = r.log_id;
      continue;
    end if;
    if not exists (select 1 from public.quiz_quizzes where quiz_id = v.quiz_id) then
      raise notice '略過 log_id=%：場次 % 已不存在', r.log_id, v.quiz_id;
      continue;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(v.quiz_id || '|' || v.person_key, 0));

    -- 先把同人 attempt_no >= 原編號的往後挪 1（經大位移區，避免唯一衝突）
    update public.quiz_attempts
       set attempt_no = attempt_no + 1000000
     where quiz_id = v.quiz_id and person_key = v.person_key and attempt_no >= v.attempt_no;
    update public.quiz_attempts
       set attempt_no = attempt_no - 1000000 + 1
     where quiz_id = v.quiz_id and person_key = v.person_key and attempt_no >= 1000000;

    insert into public.quiz_attempts
      (id, quiz_id, person_key, name, office, attempt_no, answers, correct_count, score, duration_sec, submitted_at)
    overriding system value
    values
      (v.id, v.quiz_id, v.person_key, v.name, v.office, v.attempt_no, v.answers, v.correct_count, v.score, v.duration_sec, v.submitted_at);

    update public.quiz_attempt_deleted_log set restored_at = now() where log_id = r.log_id;
  end loop;
end $$;

-- ---------- 2. 移除刪除函式 ----------
drop function if exists public.quiz_admin_delete_attempt(text, bigint);

-- ---------- 3. quiz_admin_overview 還原（與 orig-defs/quiz_admin_overview.sql 相同） ----------
CREATE OR REPLACE FUNCTION public.quiz_admin_overview(p_secret text, p_quiz_id text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v public.quiz_quizzes%rowtype;
  v_n int;
  v_people json;
  v_questions json;
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  select * into v from public.quiz_quizzes where quiz_id = lower(trim(coalesce(p_quiz_id, '')));
  if not found then return json_build_object('ok', false, 'error', '找不到這場測驗'); end if;
  select count(*) into v_n from public.quiz_questions where quiz_id = v.quiz_id;

  select coalesce(json_agg(p order by p."firstAt"), '[]'::json) into v_people from (
    select f.name, f.office,
      f.score as "firstScore", f.correct_count as "firstCorrect", f.submitted_at as "firstAt", f.duration_sec as "firstDurationSec",
      (select count(*) from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key) as "attempts",
      (select max(a.score) from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key) as "bestScore",
      (select a.score from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key order by a.attempt_no desc limit 1) as "latestScore",
      (select a.submitted_at from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key order by a.attempt_no desc limit 1) as "latestAt",
      (select coalesce(json_agg(q.q_no order by q.q_no), '[]'::json) from public.quiz_questions q
        where q.quiz_id = f.quiz_id and (f.answers ->> q.q_no::text) is distinct from q.correct) as "wrongQ",
      (select json_agg(json_build_object('no', a.attempt_no, 'score', a.score, 'at', a.submitted_at) order by a.attempt_no)
         from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key) as "history"
    from public.quiz_attempts f
    where f.quiz_id = v.quiz_id and f.attempt_no = 1
  ) p;

  select coalesce(json_agg(s order by s.q), '[]'::json) into v_questions from (
    select q.q_no as q, q.section, q.stem, q.correct,
      (select count(*) from public.quiz_attempts a where a.quiz_id = q.quiz_id and a.attempt_no = 1) as "firstTotal",
      (select count(*) from public.quiz_attempts a where a.quiz_id = q.quiz_id and a.attempt_no = 1
         and (a.answers ->> q.q_no::text) is distinct from q.correct) as "firstWrong",
      (select count(*) from public.quiz_attempts a where a.quiz_id = q.quiz_id) as "allTotal",
      (select count(*) from public.quiz_attempts a where a.quiz_id = q.quiz_id
         and (a.answers ->> q.q_no::text) is distinct from q.correct) as "allWrong",
      (select coalesce(jsonb_object_agg(k, c), '{}'::jsonb) from (
         select a.answers ->> q.q_no::text as k, count(*) as c from public.quiz_attempts a
          where a.quiz_id = q.quiz_id and a.attempt_no = 1 group by 1) t where k is not null) as "firstPicks"
    from public.quiz_questions q where q.quiz_id = v.quiz_id
  ) s;

  return json_build_object('ok', true,
    'quiz', json_build_object('quizId', v.quiz_id, 'title', v.title, 'status', v.status,
      'pointsPerQuestion', v.points_per_question, 'total', v_n, 'maxScore', 100),
    'people', v_people, 'questions', v_questions, 'serverTime', now());
end; $function$
;

commit;
