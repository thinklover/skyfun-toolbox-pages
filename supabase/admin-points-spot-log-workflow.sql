-- 2026-12-22 自動化抽查完整改版：處理狀態／意見欄／轉管理員／管理員覆核／即時 LINE 通知小組長／自動催辦
-- 前置：admin-points-spot-log.sql（admin_points_spot_log 表、ingest／list／mark）、
--       admin-points-spot-notice.sql（admin_points_line_push）、admin-points-lease-due-remind.sql（admin_points_office_managers）
-- 本檔可重複執行（ADD COLUMN IF NOT EXISTS、CREATE OR REPLACE、cron 先 unschedule 再 schedule）。
-- 回滾：rollback-spot-log-workflow.sql
-- 所有行政名單（小組長、營業處）一律以「行政人力明細表」public.admin_points_staff 為準。
-- 所有 LINE 訊息不含案號、不含 PRE-18／OBJ-01 等內部代碼。

-- ───────────────────────── 1.1 欄位 ─────────────────────────
alter table public.admin_points_spot_log add column if not exists workflow_status text not null default 'open';
alter table public.admin_points_spot_log add column if not exists opinion text not null default '';
alter table public.admin_points_spot_log add column if not exists opinion_by text;
alter table public.admin_points_spot_log add column if not exists opinion_at timestamptz;
alter table public.admin_points_spot_log add column if not exists escalated_at timestamptz;
alter table public.admin_points_spot_log add column if not exists escalated_by text;
alter table public.admin_points_spot_log add column if not exists admin_action_by text;
alter table public.admin_points_spot_log add column if not exists admin_action_at timestamptz;
alter table public.admin_points_spot_log add column if not exists admin_notified_targets jsonb not null default '[]'::jsonb;
alter table public.admin_points_spot_log add column if not exists resolved_at timestamptz;
alter table public.admin_points_spot_log add column if not exists resolved_by text;
alter table public.admin_points_spot_log add column if not exists initial_line_notified_at timestamptz;
alter table public.admin_points_spot_log add column if not exists last_remind_slot text;
alter table public.admin_points_spot_log add column if not exists last_reminded_at timestamptz;
alter table public.admin_points_spot_log add column if not exists remind_count integer not null default 0;

alter table public.admin_points_spot_log drop constraint if exists admin_points_spot_log_workflow_status_check;
alter table public.admin_points_spot_log add constraint admin_points_spot_log_workflow_status_check
  check (workflow_status in ('open', 'escalated', 'resolved', 'confirmed_error'));

create index if not exists idx_admin_points_spot_log_wf on public.admin_points_spot_log (workflow_status, overall, checked_at desc);

-- ───────────────────────── 1.2 Helper ─────────────────────────
/** 管理員三人 */
create or replace function public.admin_points_spot_is_admin(p_name text)
returns boolean
language sql
immutable
as $$
  select trim(coalesce(p_name, '')) in ('簡為倢', '邱奕棋', '黃怡婷');
$$;

/** 移除 PRE-18、OBJ-01、TEN-02、REV-03 等內部代碼（含「第 PRE-18 點」「[PRE-18]」「PRE-18：」寫法），只留中文說明 */
create or replace function public.admin_points_spot_strip_code(p_text text)
returns text
language sql
immutable
as $$
  select trim(regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(coalesce(p_text, ''),
          '第\s*[A-Z]{1,10}-\d+\s*點?\s*[:：、.．|｜\-－—]?\s*', '', 'g'),
        '[\[［【(（]?\s*(?<![A-Za-z0-9])[A-Z]{1,10}-\d+(?![0-9])\s*[\]］】)）]?\s*[:：、.．|｜\-－—]?\s*', '', 'g'),
      '^[\s:：、，,.．|｜\-－—]+', ''),
    '\s+', ' ', 'g'));
$$;

/** 該審件人的小組長：人力明細在職 → 人力明細不限狀態 → fallback */
create or replace function public.admin_points_spot_resolve_leader(p_reviewer text, p_fallback text default '')
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(
    (select trim(s.leader) from public.admin_points_staff s
      where trim(s.name) = trim(p_reviewer) and s.status = '在職' and coalesce(trim(s.leader), '') <> ''
      limit 1),
    (select trim(s.leader) from public.admin_points_staff s
      where trim(s.name) = trim(p_reviewer) and coalesce(trim(s.leader), '') <> ''
      order by coalesce(s.status = '在職', false) desc
      limit 1),
    coalesce(nullif(trim(p_fallback), ''), '')
  );
$$;

/** 該審件人所屬營業處（可能逗號分隔多處）的處長名單 */
create or replace function public.admin_points_spot_resolve_office_managers(p_reviewer text)
returns table (office text, name text)
language sql
stable
security definer
set search_path to 'public'
as $$
  with me as (
    select s.office as office_raw
      from public.admin_points_staff s
     where trim(s.name) = trim(p_reviewer) and coalesce(trim(s.office), '') <> ''
     order by coalesce(s.status = '在職', false) desc
     limit 1
  ), toks as (
    select distinct trim(t.tok) as tok
      from me, regexp_split_to_table(me.office_raw, '[,，、/\s]+') as t(tok)
     where trim(t.tok) <> ''
  )
  select distinct trim(m.office)::text, trim(m.name)::text
    from toks
    join public.admin_points_office_managers() m on trim(m.office) = toks.tok
   where coalesce(trim(m.name), '') <> ''
   order by 1, 2;
$$;

/** 不通過／待確認檢查點的中文摘要（去代碼，每項一行） */
create or replace function public.admin_points_spot_items_brief(p_items jsonb, p_prefix text default '・')
returns text
language sql
immutable
as $$
  select coalesce(string_agg(
    coalesce(p_prefix, '') || case when x->>'result' = 'fail' then '不通過' else '待確認' end || '：'
      || coalesce(nullif(public.admin_points_spot_strip_code(x->>'content'), ''), '（未填項目）')
      || case when public.admin_points_spot_strip_code(x->>'reason') <> ''
              then '（' || public.admin_points_spot_strip_code(x->>'reason') || '）' else '' end,
    E'\n' order by o), '')
  from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end)
       with ordinality as e(x, o)
  where x->>'result' in ('fail', 'pending');
$$;

revoke all on function public.admin_points_spot_resolve_leader(text, text) from public;
revoke all on function public.admin_points_spot_resolve_office_managers(text) from public;

-- ───────────────────────── 1.3 ingest（含即時 LINE 通知小組長） ─────────────────────────
create or replace function public.admin_points_spot_log_ingest(p_token text, p_bot_key text, p_records jsonb)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_me text;
  v_uid uuid;
  r jsonb;
  v_items jsonb;
  v_overall text;
  v_leader text;
  v_ext text;
  v_ids text[] := '{}';
  v_saved int := 0;
  v_err text[] := '{}';
  v_i int := 0;
  g record;
  v_msg text;
  v_push json;
  v_rcpt int;
  v_perr text;
  v_notified jsonb := '[]'::jsonb;
begin
  if coalesce(p_bot_key, '') <> '' then
    if not exists (select 1 from public.admin_points_spot_log_key k
                   where k.key_hash = encode(digest(p_bot_key, 'sha256'), 'hex')) then
      return json_build_object('ok', false, 'error', '小幫手金鑰不對');
    end if;
    v_me := '抽查小幫手';
  else
    v_uid := public.admin_qa_user_id(p_token);
    if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
    select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
    if not (public.admin_points_spot_is_admin(v_me) or exists (select 1 from public.admin_points_staff s where trim(s.leader) = v_me)) then
      return json_build_object('ok', false, 'error', '只有處長與組長可以寫入抽查紀錄');
    end if;
  end if;
  if jsonb_typeof(p_records) <> 'array' then
    return json_build_object('ok', false, 'error', 'p_records 要是陣列');
  end if;
  for r in select * from jsonb_array_elements(p_records) loop
    v_i := v_i + 1;
    begin
      v_items := r->'items';
      if coalesce(r->>'caseNo','') = '' or coalesce(r->>'reviewer','') = '' or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
        raise exception '缺少案號、審件人或檢查點';
      end if;
      if exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' not in ('pass','fail','pending')) then
        raise exception '檢查點結果要是 pass／fail／pending';
      end if;
      if exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' = 'fail' and coalesce(x->>'reason','') = '') then
        raise exception '不通過的檢查點要寫原因';
      end if;
      v_overall := case
        when exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' = 'fail') then 'fail'
        when exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' = 'pending') then 'pending'
        else 'pass' end;
      -- 小組長一律以行政人力明細表為準
      v_leader := public.admin_points_spot_resolve_leader(r->>'reviewer', r->>'leader');
      v_ext := coalesce(nullif(r->>'id',''), (r->>'caseNo') || '|' || (r->>'caseType') || '|' || coalesce(r->>'checkedAt', now()::text));
      insert into public.admin_points_spot_log as l
        (ext_id, checked_at, case_no, address, case_type, case_date, reviewer, checker, leader, source, is_test, spot_key,
         items, overall, notify_status, notify_targets, notify_draft, created_by)
      values (
        v_ext,
        coalesce((r->>'checkedAt')::timestamptz, now()), r->>'caseNo', coalesce(r->>'address',''), r->>'caseType',
        nullif(r->>'caseDate','')::date, r->>'reviewer', coalesce(nullif(r->>'checker',''), v_me),
        coalesce(v_leader, ''), coalesce(nullif(r->>'source',''), v_me),
        coalesce((r->>'test')::boolean, false), nullif(r->>'spotKey',''), v_items, v_overall,
        case when v_overall = 'fail' then 'todo' else 'none' end,
        case when v_overall = 'fail' then jsonb_build_array(
          jsonb_build_object('role','該組小組長','name', coalesce(v_leader, '')),
          jsonb_build_object('role','案件本人（審件人）','name', r->>'reviewer')) else '[]'::jsonb end,
        coalesce(r#>>'{notify,draft}', ''), v_me)
      on conflict (ext_id) do update set
        checked_at = excluded.checked_at, case_no = excluded.case_no, address = excluded.address,
        case_type = excluded.case_type, case_date = excluded.case_date, reviewer = excluded.reviewer,
        checker = excluded.checker, leader = excluded.leader, source = excluded.source, is_test = excluded.is_test, spot_key = excluded.spot_key,
        items = excluded.items, overall = excluded.overall,
        notify_status = case when l.notify_status = 'sent' and excluded.overall = 'fail' then 'sent' else excluded.notify_status end,
        notify_targets = excluded.notify_targets, notify_draft = excluded.notify_draft, updated_at = now();
        -- 不列出的工作流欄位（workflow_status、opinion*、escalated*、admin_*、resolved*、initial_line_notified_at、
        -- last_remind_slot、last_reminded_at、remind_count）一律保留原值，不被重送覆蓋
      v_ids := v_ids || v_ext;
      v_saved := v_saved + 1;
    exception when others then
      v_err := v_err || format('第 %s 筆：%s', v_i, sqlerrm);
    end;
  end loop;

  -- 即時 LINE 通知小組長：同批同組長合併一則
  for g in
    select public.admin_points_spot_resolve_leader(l.reviewer, l.leader) as leader,
           array_agg(l.id order by l.checked_at, l.id) as ids,
           count(*)::int as n
      from public.admin_points_spot_log l
     where l.ext_id = any(v_ids)
       and l.overall = 'fail' and not l.is_test and l.workflow_status = 'open'
       and l.initial_line_notified_at is null
     group by 1
  loop
    if coalesce(g.leader, '') = '' then
      v_notified := v_notified || jsonb_build_object('leader', '', 'count', g.n, 'recipients', 0, 'error', '人力明細查無小組長');
      continue;
    end if;
    -- 依序重新編號
    select string_agg(
             format(E'%s. %s｜%s｜審件人 %s', o, coalesce(nullif(trim(l.address), ''), '（未填地址）'), l.case_type, l.reviewer)
               || E'\n' || public.admin_points_spot_items_brief(l.items, '   ・'),
             E'\n' order by o)
      into v_msg
      from unnest(g.ids) with ordinality as u(id, o)
      join public.admin_points_spot_log l on l.id = u.id;
    v_msg := format(E'【自動化抽查未通過】%s 您好，您組內有 %s 件抽查未通過，請協助確認：\n', g.leader, g.n)
      || v_msg
      || E'\n請至工具箱「行政績效中心 › 自動化抽查」填寫意見，並「標示已處理」或「轉管理員」：\nhttps://toolbox.skyfunsystem.com/?page=admin-points';
    begin
      v_push := public.admin_points_line_push(g.leader, v_msg);
      v_rcpt := coalesce((v_push->>'recipients')::int, 0);
      v_perr := coalesce(v_push->>'error', '');
    exception when others then
      v_rcpt := 0; v_perr := sqlerrm;
    end;
    if v_rcpt > 0 then
      update public.admin_points_spot_log l
         set initial_line_notified_at = now(),
             notify_status = case when l.notify_status = 'todo' then 'sent' else l.notify_status end,
             notified_at = case when l.notify_status = 'todo' then now() else l.notified_at end,
             notified_by = case when l.notify_status = 'todo' then '系統自動通知' else l.notified_by end,
             updated_at = now()
       where l.id = any(g.ids);
    end if;
    v_notified := v_notified || jsonb_build_object('leader', g.leader, 'count', g.n, 'recipients', v_rcpt, 'error', v_perr);
  end loop;

  return json_build_object('ok', cardinality(v_err) = 0, 'saved', v_saved, 'errors', to_json(v_err), 'line_notified', v_notified);
end;
$$;
revoke all on function public.admin_points_spot_log_ingest(text, text, jsonb) from public;
grant execute on function public.admin_points_spot_log_ingest(text, text, jsonb) to anon, authenticated;

-- ───────────────────────── 1.4 list ─────────────────────────
create or replace function public.admin_points_spot_log_list(p_token text, p_start date, p_end date)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_uid uuid; v_me text; v_all boolean;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
  v_all := public.admin_points_spot_is_admin(v_me);
  return json_build_object('ok', true, 'me', v_me, 'isAdmin', v_all, 'records', coalesce((
    select json_agg(json_build_object(
      'id', l.ext_id, 'checkedAt', l.checked_at, 'caseNo', l.case_no, 'address', l.address, 'caseType', l.case_type,
      'caseDate', l.case_date, 'reviewer', l.reviewer, 'checker', l.checker, 'leader', l.leader, 'source', l.source,
      'spotKey', l.spot_key, 'test', l.is_test, 'items', l.items, 'overall', l.overall,
      'notify', case when l.notify_status = 'none' then null else json_build_object(
        'status', l.notify_status, 'targets', l.notify_targets, 'draft', l.notify_draft) end,
      'workflowStatus', l.workflow_status,
      'opinion', l.opinion,
      'opinionBy', l.opinion_by,
      'opinionAt', l.opinion_at,
      'escalatedAt', l.escalated_at,
      'escalatedBy', l.escalated_by,
      'adminActionBy', l.admin_action_by,
      'adminActionAt', l.admin_action_at,
      'adminNotifiedTargets', l.admin_notified_targets,
      'resolvedAt', l.resolved_at,
      'resolvedBy', l.resolved_by,
      'initialLineNotifiedAt', l.initial_line_notified_at,
      'lastRemindSlot', l.last_remind_slot,
      'lastRemindedAt', l.last_reminded_at,
      'remindCount', l.remind_count
    ) order by l.checked_at desc)
    from public.admin_points_spot_log l
    where l.checked_at >= p_start and l.checked_at < p_end + 1
      and (v_all or l.leader = v_me or public.admin_points_spot_resolve_leader(l.reviewer, l.leader) = v_me)
  ), '[]'::json));
end;
$$;
revoke all on function public.admin_points_spot_log_list(text, date, date) from public;
grant execute on function public.admin_points_spot_log_list(text, date, date) to anon, authenticated;

-- ───────────────────────── 1.5 工作流 RPC ─────────────────────────
/** 儲存意見（備註）：管理員三人或該案小組長 */
create or replace function public.admin_points_spot_log_save_opinion(p_token text, p_ext_id text, p_opinion text)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_uid uuid; v_me text; l public.admin_points_spot_log%rowtype;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
  select * into l from public.admin_points_spot_log x where x.ext_id = p_ext_id for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆抽查紀錄'); end if;
  if not (public.admin_points_spot_is_admin(v_me) or l.leader = v_me
          or public.admin_points_spot_resolve_leader(l.reviewer, l.leader) = v_me) then
    return json_build_object('ok', false, 'error', '只有管理員或該案小組長可以填寫意見');
  end if;
  update public.admin_points_spot_log x
     set opinion = coalesce(p_opinion, ''), opinion_by = v_me, opinion_at = now(), updated_at = now()
   where x.id = l.id
   returning * into l;
  return json_build_object('ok', true, 'opinion', l.opinion, 'opinionBy', l.opinion_by, 'opinionAt', l.opinion_at);
end;
$$;

/** 小組長「標示已處理」：結案、停止催辦 */
create or replace function public.admin_points_spot_log_resolve(p_token text, p_ext_id text, p_opinion text default null)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_uid uuid; v_me text; v_admin boolean; l public.admin_points_spot_log%rowtype; v_op boolean;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
  v_admin := public.admin_points_spot_is_admin(v_me);
  select * into l from public.admin_points_spot_log x where x.ext_id = p_ext_id for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆抽查紀錄'); end if;
  if not (v_admin or l.leader = v_me or public.admin_points_spot_resolve_leader(l.reviewer, l.leader) = v_me) then
    return json_build_object('ok', false, 'error', '只有管理員或該案小組長可以標示已處理');
  end if;
  if l.workflow_status = 'confirmed_error' then
    return json_build_object('ok', false, 'error', '這筆已由管理員確認有錯並通報結案，不能再改');
  end if;
  if l.workflow_status = 'escalated' and not v_admin then
    return json_build_object('ok', false, 'error', '這筆已轉管理員覆核，請等管理員處理');
  end if;
  v_op := p_opinion is not null and trim(p_opinion) <> '';
  update public.admin_points_spot_log x
     set opinion = case when v_op then p_opinion else x.opinion end,
         opinion_by = case when v_op then v_me else x.opinion_by end,
         opinion_at = case when v_op then now() else x.opinion_at end,
         workflow_status = 'resolved', resolved_at = now(), resolved_by = v_me,
         notify_status = case when x.overall = 'fail' then 'sent' else x.notify_status end,
         updated_at = now()
   where x.id = l.id
   returning * into l;
  return json_build_object('ok', true, 'workflowStatus', 'resolved', 'resolvedBy', l.resolved_by, 'resolvedAt', l.resolved_at,
    'opinion', l.opinion, 'opinionBy', l.opinion_by, 'opinionAt', l.opinion_at);
end;
$$;

/** 小組長「轉管理員」：通知管理員三人、停止小組長催辦 */
create or replace function public.admin_points_spot_log_escalate(p_token text, p_ext_id text, p_opinion text default null)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid; v_me text; l public.admin_points_spot_log%rowtype; v_op boolean;
  v_msg text; v_admin text; v_push json; v_rcpt int; v_perr text; v_out jsonb := '[]'::jsonb;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
  select * into l from public.admin_points_spot_log x where x.ext_id = p_ext_id for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆抽查紀錄'); end if;
  if not (public.admin_points_spot_is_admin(v_me) or l.leader = v_me
          or public.admin_points_spot_resolve_leader(l.reviewer, l.leader) = v_me) then
    return json_build_object('ok', false, 'error', '只有管理員或該案小組長可以轉管理員');
  end if;
  if l.overall not in ('fail', 'pending') then
    return json_build_object('ok', false, 'error', '只有不通過或待確認的抽查可以轉管理員');
  end if;
  if l.workflow_status = 'escalated' then
    return json_build_object('ok', false, 'error', '這筆已轉管理員覆核，不用重複轉交');
  end if;
  if l.workflow_status <> 'open' then
    return json_build_object('ok', false, 'error', '這筆已結案，不能轉管理員');
  end if;
  v_op := p_opinion is not null and trim(p_opinion) <> '';
  update public.admin_points_spot_log x
     set opinion = case when v_op then p_opinion else x.opinion end,
         opinion_by = case when v_op then v_me else x.opinion_by end,
         opinion_at = case when v_op then now() else x.opinion_at end,
         workflow_status = 'escalated', escalated_at = now(), escalated_by = v_me, updated_at = now()
   where x.id = l.id
   returning * into l;

  if not l.is_test then
    v_msg := E'【自動化抽查・轉管理員覆核】\n'
      || '物件：' || coalesce(nullif(trim(l.address), ''), '（未填地址）') || E'\n'
      || '環節：' || l.case_type || '　審件人：' || l.reviewer || E'\n'
      || '抽查結果：' || case when l.overall = 'fail' then '不通過' else '待確認' end || E'\n'
      || public.admin_points_spot_items_brief(l.items, '・') || E'\n'
      || '小組長意見：' || coalesce(nullif(trim(public.admin_points_spot_strip_code(l.opinion)), ''), '（未填）') || E'\n'
      || '轉交人：' || v_me || E'\n'
      || E'請至工具箱覆核（確認無誤／結案，或確認有錯・通知處長與小組長）：\nhttps://toolbox.skyfunsystem.com/?page=admin-points';
    foreach v_admin in array array['簡為倢', '邱奕棋', '黃怡婷'] loop
      begin
        v_push := public.admin_points_line_push(v_admin, v_msg);
        v_rcpt := coalesce((v_push->>'recipients')::int, 0);
        v_perr := coalesce(v_push->>'error', '');
      exception when others then
        v_rcpt := 0; v_perr := sqlerrm;
      end;
      v_out := v_out || jsonb_build_object('name', v_admin, 'recipients', v_rcpt, 'error', v_perr);
    end loop;
  end if;
  return json_build_object('ok', true, 'workflowStatus', 'escalated', 'escalatedBy', l.escalated_by, 'escalatedAt', l.escalated_at,
    'notifiedAdmins', v_out);
end;
$$;

/** 管理員覆核：ok＝確認無誤結案；error_notify＝確認有錯，LINE 通知處長與小組長 */
create or replace function public.admin_points_spot_log_admin_decide(p_token text, p_ext_id text, p_decision text, p_opinion text default null)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid; v_me text; l public.admin_points_spot_log%rowtype; v_op boolean;
  v_leader text; v_msg text; v_push json; v_rcpt int; v_perr text; v_targets jsonb := '[]'::jsonb; t record;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
  if not public.admin_points_spot_is_admin(v_me) then
    return json_build_object('ok', false, 'error', '只有管理員（簡為倢、邱奕棋、黃怡婷）可以執行覆核操作');
  end if;
  if coalesce(p_decision, '') not in ('ok', 'error_notify') then
    return json_build_object('ok', false, 'error', '覆核結果只能是 ok（確認無誤）或 error_notify（確認有錯・通知處長與小組長）');
  end if;
  select * into l from public.admin_points_spot_log x where x.ext_id = p_ext_id for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆抽查紀錄'); end if;
  if l.workflow_status not in ('open', 'escalated') then
    return json_build_object('ok', false, 'error', '這筆已結案，不需再覆核');
  end if;
  v_op := p_opinion is not null and trim(p_opinion) <> '';
  if v_op then
    l.opinion := p_opinion; l.opinion_by := v_me; l.opinion_at := now();
  end if;

  if p_decision = 'ok' then
    update public.admin_points_spot_log x
       set opinion = l.opinion, opinion_by = l.opinion_by, opinion_at = l.opinion_at,
           workflow_status = 'resolved', admin_action_by = v_me, admin_action_at = now(),
           resolved_at = now(), resolved_by = v_me, updated_at = now()
     where x.id = l.id
     returning * into l;
  else
    v_leader := public.admin_points_spot_resolve_leader(l.reviewer, l.leader);
    v_msg := E'【自動化抽查・管理員確認有錯】\n'
      || '物件：' || coalesce(nullif(trim(l.address), ''), '（未填地址）') || E'\n'
      || '環節：' || l.case_type || '　審件人：' || l.reviewer || E'\n'
      || public.admin_points_spot_items_brief(l.items, '・') || E'\n'
      || '處理意見：' || coalesce(nullif(trim(public.admin_points_spot_strip_code(l.opinion)), ''), '（未填）') || E'\n'
      || '覆核管理員：' || v_me || E'\n'
      || E'請處長與小組長督導審件人改正，詳情請見工具箱：\nhttps://toolbox.skyfunsystem.com/?page=admin-points';
    for t in
      with raw as (
        select m.name as name, m.office as office, '處長'::text as role, 1 as ord
          from public.admin_points_spot_resolve_office_managers(l.reviewer) m
        union all
        select v_leader, null::text, '小組長'::text, 2 where coalesce(v_leader, '') <> ''
      )
      select r.name,
             string_agg(distinct r.role, '／') as role,
             string_agg(distinct r.office, '、') as office,
             min(r.ord) as ord
        from raw r
       where coalesce(trim(r.name), '') <> ''
       group by r.name
       order by min(r.ord), r.name
    loop
      if l.is_test then
        v_rcpt := 0; v_perr := '測試資料，未發送 LINE';
      else
        begin
          v_push := public.admin_points_line_push(t.name, format(E'%s 您好（%s）\n', t.name, t.role) || v_msg);
          v_rcpt := coalesce((v_push->>'recipients')::int, 0);
          v_perr := coalesce(v_push->>'error', '');
        exception when others then
          v_rcpt := 0; v_perr := sqlerrm;
        end;
      end if;
      v_targets := v_targets || jsonb_build_object('role', t.role, 'office', coalesce(t.office, ''), 'name', t.name,
        'recipients', v_rcpt, 'error', v_perr);
    end loop;
    update public.admin_points_spot_log x
       set opinion = l.opinion, opinion_by = l.opinion_by, opinion_at = l.opinion_at,
           workflow_status = 'confirmed_error', admin_action_by = v_me, admin_action_at = now(),
           admin_notified_targets = v_targets,
           resolved_at = now(), resolved_by = v_me,
           notify_status = case when x.overall = 'fail' then 'sent' else x.notify_status end,
           updated_at = now()
     where x.id = l.id
     returning * into l;
  end if;
  return json_build_object('ok', true, 'workflowStatus', l.workflow_status, 'adminActionBy', l.admin_action_by,
    'adminActionAt', l.admin_action_at, 'notifiedTargets', l.admin_notified_targets);
end;
$$;

-- ───────────────────────── 1.6 自動催辦 ─────────────────────────
create or replace function public.admin_points_spot_log_remind(p_now timestamptz default now(), p_dry boolean default false)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_tw timestamp; v_today date; v_mins int; v_slot text; v_slot_key text;
  g record; v_msg text; v_push json; v_rcpt int; v_perr text;
  v_sent int := 0; v_details jsonb := '[]'::jsonb;
begin
  v_tw := p_now at time zone 'Asia/Taipei';
  v_today := v_tw::date;
  v_mins := extract(hour from v_tw)::int * 60 + extract(minute from v_tw)::int;
  v_slot := case
    when v_mins between 540 and 659 then 'morning'      -- 09:00–10:59（cron 09:30）
    when v_mins between 690 and 779 then 'day1_noon'    -- 11:30–12:59（cron 12:00）
    when v_mins between 780 and 899 then 'midday'       -- 13:00–14:59（cron 13:30）
    when v_mins between 1080 and 1199 then 'evening'    -- 18:00–19:59（cron 18:30）
    else null end;
  if v_slot is null then
    return json_build_object('ok', true, 'skipped', '非催辦時段', 'sent', 0, 'details', '[]'::json);
  end if;
  v_slot_key := to_char(v_today, 'YYYY-MM-DD') || '|' || v_slot;

  for g in
    with c as (
      select l.*, v_today - (l.checked_at at time zone 'Asia/Taipei')::date as days_diff,
             public.admin_points_spot_resolve_leader(l.reviewer, l.leader) as rleader
        from public.admin_points_spot_log l
       where l.overall = 'fail' and not l.is_test and l.workflow_status = 'open'
         and coalesce(l.last_remind_slot, '') <> v_slot_key
    )
    select c.rleader as leader,
           array_agg(c.id order by c.checked_at, c.id) as ids,
           count(*)::int as n,
           string_agg(
             format(E'%s｜%s｜審件人 %s｜抽查日 %s（已 %s 天）',
                    coalesce(nullif(trim(c.address), ''), '（未填地址）'), c.case_type, c.reviewer,
                    to_char(c.checked_at at time zone 'Asia/Taipei', 'MM/DD'), c.days_diff)
               || E'\n' || public.admin_points_spot_items_brief(c.items, '   ・'),
             E'\n' order by c.checked_at, c.id) as body
      from c
     where (c.days_diff = 1 and v_slot = 'day1_noon')
        or (c.days_diff >= 2 and v_slot in ('morning', 'midday', 'evening'))
     group by c.rleader
     order by c.rleader
  loop
    if coalesce(g.leader, '') = '' then
      v_details := v_details || jsonb_build_object('leader', '', 'count', g.n, 'recipients', 0, 'error', '人力明細查無小組長', 'slot', v_slot);
      continue;
    end if;
    v_msg := format(E'【自動化抽查%s】%s 您好，以下 %s 件抽查未通過尚未處理：\n',
               case when v_slot = 'day1_noon' then '提醒' else '催辦' end, g.leader, g.n)
      || g.body
      || E'\n請至工具箱填寫意見，並「標示已處理」或「轉管理員」（處理後即停止催辦）：\nhttps://toolbox.skyfunsystem.com/?page=admin-points';
    if p_dry then
      v_details := v_details || jsonb_build_object('leader', g.leader, 'count', g.n, 'recipients', 0, 'error', '', 'slot', v_slot, 'dry', true, 'message', v_msg);
      continue;
    end if;
    begin
      v_push := public.admin_points_line_push(g.leader, v_msg);
      v_rcpt := coalesce((v_push->>'recipients')::int, 0);
      v_perr := coalesce(v_push->>'error', '');
    exception when others then
      v_rcpt := 0; v_perr := sqlerrm;
    end;
    if v_rcpt > 0 then
      v_sent := v_sent + 1;
      update public.admin_points_spot_log l
         set last_remind_slot = v_slot_key, last_reminded_at = p_now, remind_count = l.remind_count + 1, updated_at = now()
       where l.id = any(g.ids);
    end if;
    v_details := v_details || jsonb_build_object('leader', g.leader, 'count', g.n, 'recipients', v_rcpt, 'error', v_perr, 'slot', v_slot);
  end loop;
  return json_build_object('ok', true, 'slot', v_slot, 'slotKey', v_slot_key, 'dry', p_dry, 'sent', v_sent, 'details', v_details);
end;
$$;

-- ───────────────────────── 權限 ─────────────────────────
revoke all on function public.admin_points_spot_log_save_opinion(text, text, text) from public;
revoke all on function public.admin_points_spot_log_resolve(text, text, text) from public;
revoke all on function public.admin_points_spot_log_escalate(text, text, text) from public;
revoke all on function public.admin_points_spot_log_admin_decide(text, text, text, text) from public;
revoke all on function public.admin_points_spot_log_remind(timestamptz, boolean) from public;
grant execute on function public.admin_points_spot_log_list(text, date, date) to anon, authenticated;
grant execute on function public.admin_points_spot_log_save_opinion(text, text, text) to anon, authenticated;
grant execute on function public.admin_points_spot_log_resolve(text, text, text) to anon, authenticated;
grant execute on function public.admin_points_spot_log_escalate(text, text, text) to anon, authenticated;
grant execute on function public.admin_points_spot_log_admin_decide(text, text, text, text) to anon, authenticated;
grant execute on function public.admin_points_spot_log_ingest(text, text, jsonb) to anon, authenticated;
revoke all on function public.admin_points_spot_log_remind(timestamptz, boolean) from anon, authenticated;
grant execute on function public.admin_points_spot_log_remind(timestamptz, boolean) to postgres, service_role;

-- ───────────────────────── pg_cron（UTC；有 cron schema 才設定） ─────────────────────────
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    execute $q$select cron.unschedule(j.jobid) from cron.job j
               where j.jobname in ('spot-log-remind-morning', 'spot-log-remind-day1-noon', 'spot-log-remind-midday', 'spot-log-remind-evening')$q$;
    execute $q$select cron.schedule('spot-log-remind-morning',   '30 1 * * *',  'select public.admin_points_spot_log_remind()')$q$;   -- 台北 09:30
    execute $q$select cron.schedule('spot-log-remind-day1-noon', '0 4 * * *',   'select public.admin_points_spot_log_remind()')$q$;   -- 台北 12:00
    execute $q$select cron.schedule('spot-log-remind-midday',    '30 5 * * *',  'select public.admin_points_spot_log_remind()')$q$;   -- 台北 13:30
    execute $q$select cron.schedule('spot-log-remind-evening',   '30 10 * * *', 'select public.admin_points_spot_log_remind()')$q$;   -- 台北 18:30
  end if;
end $$;
