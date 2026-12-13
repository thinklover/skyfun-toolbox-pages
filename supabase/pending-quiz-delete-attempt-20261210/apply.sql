-- 小考後台：刪除作答紀錄（處長 12/10 15:23「後台要給我，可以刪除資料的按鈕」）
-- 狀態：pending，尚未套用。等處長說「套用」才執行。
-- 可重複執行（冪等）。
--
-- 1. public.quiz_attempt_deleted_log：被刪作答的完整備份（anon/authenticated 不可讀寫）
-- 2. public.quiz_admin_delete_attempt(p_secret, p_attempt_id)：需「修改密碼」（toolbox_check_admin_edit），
--    刪一筆後把同人較後面的 attempt_no 往前遞補，保持 1..n 連續。
-- 3. public.quiz_admin_overview：只在 history 每筆加 'id'、people 加 "firstAttemptId"，其餘邏輯不變。

begin;

-- ---------- 1. 備份表 ----------
create table if not exists public.quiz_attempt_deleted_log (
  log_id bigserial primary key,
  deleted_at timestamptz not null default now(),
  attempt jsonb not null,                       -- to_jsonb(被刪的 quiz_attempts 列)
  renumbered jsonb not null default '[]'::jsonb  -- [{id, old_no, new_no}]
);
-- rollback.sql 用來標記已寫回的紀錄
alter table public.quiz_attempt_deleted_log add column if not exists restored_at timestamptz;

alter table public.quiz_attempt_deleted_log enable row level security;
revoke all on public.quiz_attempt_deleted_log from public, anon, authenticated;
revoke all on sequence public.quiz_attempt_deleted_log_log_id_seq from public, anon, authenticated;

-- ---------- 2. 刪除單筆作答 ----------
create or replace function public.quiz_admin_delete_attempt(p_secret text, p_attempt_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.quiz_attempts%rowtype;
  v_renum jsonb;
  v_n int;
  v_left int;
begin
  if not public.toolbox_check_admin_edit(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_attempt_id is null then
    return json_build_object('ok', false, 'error', '找不到這筆作答紀錄');
  end if;

  select * into v from public.quiz_attempts where id = p_attempt_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆作答紀錄');
  end if;

  -- 與 quiz_submit 同一把鎖：同一人同一場次的交卷／刪除依序執行
  perform pg_advisory_xact_lock(hashtextextended(v.quiz_id || '|' || v.person_key, 0));

  -- 取得鎖後重讀並鎖列（期間可能已被另一個刪除改號或刪掉）
  select * into v from public.quiz_attempts where id = p_attempt_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆作答紀錄');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'old_no', a.attempt_no, 'new_no', a.attempt_no - 1)
                            order by a.attempt_no), '[]'::jsonb),
         count(*)
    into v_renum, v_n
    from public.quiz_attempts a
   where a.quiz_id = v.quiz_id and a.person_key = v.person_key and a.attempt_no > v.attempt_no;

  insert into public.quiz_attempt_deleted_log (attempt, renumbered)
  values (to_jsonb(v), v_renum);

  delete from public.quiz_attempts where id = v.id;

  if v_n > 0 then
    -- UNIQUE (quiz_id, person_key, attempt_no) 是逐列檢查：先整批移到大位移區，再減回來，避免中途撞號
    update public.quiz_attempts
       set attempt_no = attempt_no + 1000000
     where quiz_id = v.quiz_id and person_key = v.person_key and attempt_no > v.attempt_no;
    update public.quiz_attempts
       set attempt_no = attempt_no - 1000000 - 1
     where quiz_id = v.quiz_id and person_key = v.person_key and attempt_no > 1000000;
  end if;

  select count(*) into v_left
    from public.quiz_attempts where quiz_id = v.quiz_id and person_key = v.person_key;

  return json_build_object('ok', true,
    'deleted', json_build_object('id', v.id, 'quizId', v.quiz_id, 'name', v.name, 'office', v.office,
      'attemptNo', v.attempt_no, 'score', v.score, 'submittedAt', v.submitted_at),
    'remainingAttempts', v_left,
    'renumbered', v_n);
end; $$;

revoke all on function public.quiz_admin_delete_attempt(text, bigint) from public;
grant execute on function public.quiz_admin_delete_attempt(text, bigint) to anon, authenticated;

-- ---------- 3. 後台總覽：只加 history[].id 與 "firstAttemptId" ----------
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
    select f.name, f.office, f.id as "firstAttemptId",
      f.score as "firstScore", f.correct_count as "firstCorrect", f.submitted_at as "firstAt", f.duration_sec as "firstDurationSec",
      (select count(*) from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key) as "attempts",
      (select max(a.score) from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key) as "bestScore",
      (select a.score from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key order by a.attempt_no desc limit 1) as "latestScore",
      (select a.submitted_at from public.quiz_attempts a where a.quiz_id = f.quiz_id and a.person_key = f.person_key order by a.attempt_no desc limit 1) as "latestAt",
      (select coalesce(json_agg(q.q_no order by q.q_no), '[]'::json) from public.quiz_questions q
        where q.quiz_id = f.quiz_id and (f.answers ->> q.q_no::text) is distinct from q.correct) as "wrongQ",
      (select json_agg(json_build_object('id', a.id, 'no', a.attempt_no, 'score', a.score, 'at', a.submitted_at) order by a.attempt_no)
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
