-- 誠實險「連續兩個月未產件又未保」「代管 10 件以上未保」：每人預計離職日、預計加保日
-- 待為倢核准後才可套用。正式與測試共用 Supabase（xpbownhiedurytlyqszu）。
-- 權限：讀取＝已登入；寫入＝營業處經理／儲備處經理／儲備營業處經理（與電訪勾選相同，處長職稱在帳號裡是這三個之一）。
-- 同一人兩張名單共用一列。不改既有表。

create table if not exists public.biz_coverage_plan (
  name_key text primary key,
  name text not null default '',
  leave_date date,
  insure_date date,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

alter table public.biz_coverage_plan enable row level security;
revoke all on table public.biz_coverage_plan from public, anon, authenticated;

create or replace function public.biz_coverage_plan_norm(p_name text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    regexp_replace(
      regexp_replace(trim(coalesce(p_name, '')), '\s+', '', 'g'),
      '[（(].*$', ''
    ),
    '[A-Za-z].*$', ''
  );
$$;

create or replace function public.biz_coverage_plan_row_json(r public.biz_coverage_plan)
returns json
language sql
stable
as $$
  select json_build_object(
    'name', r.name,
    'nameKey', r.name_key,
    'leaveDate', to_char(r.leave_date, 'YYYY-MM-DD'),
    'insureDate', to_char(r.insure_date, 'YYYY-MM-DD'),
    'updatedAt', r.updated_at,
    'updatedBy', r.updated_by
  );
$$;

create or replace function public.biz_coverage_plan_list(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  return json_build_object(
    'ok', true,
    'rows', coalesce((
      select json_agg(public.biz_coverage_plan_row_json(a) order by a.name)
      from public.biz_coverage_plan a
    ), '[]'::json)
  );
end;
$$;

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
    trim(coalesce(a.job_title, ''))
    into v_actor, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_actor, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;
  if v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    return json_build_object('ok', false, 'error', '只有處長可以修改預計離職日／預計加保日');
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

revoke all on function public.biz_coverage_plan_norm(text) from public, anon, authenticated;
revoke all on function public.biz_coverage_plan_row_json(public.biz_coverage_plan) from public, anon, authenticated;
revoke all on function public.biz_coverage_plan_list(text) from public, anon, authenticated;
revoke all on function public.biz_coverage_plan_save(text, jsonb) from public, anon, authenticated;
grant execute on function public.biz_coverage_plan_list(text) to anon, authenticated;
grant execute on function public.biz_coverage_plan_save(text, jsonb) to anon, authenticated;
