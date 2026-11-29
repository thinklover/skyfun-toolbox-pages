-- 誠實險編輯權限加上邱奕棋（已套用 2026-11-30 01:12 UTC+8，為倢核准，請勿重跑）
-- 影響：正式與測試共用的 Supabase（xpbownhiedurytlyqszu）。只改既有 RPC 的權限判斷，不改表、不改資料。
-- 用途：除了營業處經理／儲備處經理／儲備營業處經理，姓名或帳號為「邱奕棋」的人也可以改
--       預計離職日／預計加保日，以及名單後台的加入、拿掉、復原。
-- 為倢指定：邱奕棋要可以改。已核准並套用。

create or replace function public.biz_coverage_plan_save(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_actor text;
  v_title text;
  v_username text;
  v_name text;
  v_key text;
  v_leave date;
  v_insure date;
  v_row public.biz_coverage_plan%rowtype;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select
    trim(coalesce(nullif(a.name, ''), a.username)),
    trim(coalesce(a.job_title, '')),
    trim(coalesce(a.username, ''))
    into v_actor, v_title, v_username
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_actor, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;
  if v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理')
     and v_actor <> '邱奕棋'
     and v_username <> '邱奕棋' then
    return json_build_object('ok', false, 'error', '只有處長及邱奕棋可以修改預計離職日／預計加保日');
  end if;

  v_name := left(trim(coalesce(p_data->>'name', '')), 20);
  v_key := public.biz_coverage_plan_norm(v_name);
  if v_key = '' or char_length(v_key) < 2 then
    return json_build_object('ok', false, 'error', '姓名不正確');
  end if;

  if coalesce(p_data->>'leaveDate', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_leave := (p_data->>'leaveDate')::date;
  else
    v_leave := null;
  end if;
  if coalesce(p_data->>'insureDate', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_insure := (p_data->>'insureDate')::date;
  else
    v_insure := null;
  end if;

  insert into public.biz_coverage_plan (name_key, name, leave_date, insure_date, updated_at, updated_by)
  values (v_key, v_name, v_leave, v_insure, now(), v_actor)
  on conflict (name_key) do update set
    name = excluded.name,
    leave_date = excluded.leave_date,
    insure_date = excluded.insure_date,
    updated_at = now(),
    updated_by = excluded.updated_by
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.biz_coverage_plan_row_json(v_row));
end;
$$;

create or replace function public.biz_coverage_override_save(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_actor text;
  v_title text;
  v_username text;
  v_name text;
  v_key text;
  v_kind text;
  v_action text;
  v_reason text;
  v_row public.biz_coverage_overrides%rowtype;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select
    trim(coalesce(nullif(a.name, ''), a.username)),
    trim(coalesce(a.job_title, '')),
    trim(coalesce(a.username, ''))
    into v_actor, v_title, v_username
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_actor, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;
  if v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理')
     and v_actor <> '邱奕棋'
     and v_username <> '邱奕棋' then
    return json_build_object('ok', false, 'error', '只有處長及邱奕棋可以改誠實險名單');
  end if;

  v_name := left(trim(coalesce(p_data->>'name', '')), 20);
  v_key := public.biz_coverage_override_norm(v_name);
  v_kind := trim(coalesce(p_data->>'listKind', ''));
  v_action := trim(coalesce(p_data->>'action', ''));
  v_reason := left(trim(coalesce(p_data->>'reason', '')), 200);
  if v_key = '' or char_length(v_key) < 2 then
    return json_build_object('ok', false, 'error', '姓名不正確');
  end if;
  if v_kind not in ('insured', 'idle', 'busy') then
    return json_build_object('ok', false, 'error', '請選擇要改的名單');
  end if;
  if v_action not in ('add', 'remove') then
    return json_build_object('ok', false, 'error', '請選擇加入或拿掉');
  end if;
  if v_reason = '' then
    return json_build_object('ok', false, 'error', '請填原因');
  end if;

  update public.biz_coverage_overrides
     set undone_at = now(), undone_by = v_actor
   where list_kind = v_kind and name_key = v_key and undone_at is null;

  insert into public.biz_coverage_overrides (
    list_kind, name_key, name, action, reason, created_at, created_by
  ) values (
    v_kind, v_key, v_name, v_action, v_reason, now(), v_actor
  ) returning * into v_row;

  return json_build_object('ok', true, 'row', public.biz_coverage_override_row_json(v_row));
end;
$$;

create or replace function public.biz_coverage_override_undo(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_actor text;
  v_title text;
  v_username text;
  v_row public.biz_coverage_overrides%rowtype;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select
    trim(coalesce(nullif(a.name, ''), a.username)),
    trim(coalesce(a.job_title, '')),
    trim(coalesce(a.username, ''))
    into v_actor, v_title, v_username
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_actor, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;
  if v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理')
     and v_actor <> '邱奕棋'
     and v_username <> '邱奕棋' then
    return json_build_object('ok', false, 'error', '只有處長及邱奕棋可以改誠實險名單');
  end if;
  if p_id is null or p_id < 1 then
    return json_build_object('ok', false, 'error', '找不到這筆覆寫');
  end if;

  update public.biz_coverage_overrides
     set undone_at = now(), undone_by = v_actor
   where id = p_id and undone_at is null
  returning * into v_row;

  if not found then
    return json_build_object('ok', false, 'error', '這筆已經復原，或找不到');
  end if;
  return json_build_object('ok', true, 'row', public.biz_coverage_override_row_json(v_row));
end;
$$;

grant execute on function public.biz_coverage_plan_save(text, jsonb) to anon, authenticated;
grant execute on function public.biz_coverage_override_save(text, jsonb) to anon, authenticated;
grant execute on function public.biz_coverage_override_undo(text, bigint) to anon, authenticated;

notify pgrst, 'reload schema';
