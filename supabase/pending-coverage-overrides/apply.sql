-- 誠實險名單後台覆寫（已套用 2026-11-30 00:29 UTC+8，為倢核准，請勿重跑）
-- 影響：正式與測試共用的 Supabase（xpbownhiedurytlyqszu）。只新增一張表與 RPC，不改既有表。
-- 用途：處長可把某人從「已投保」「連續兩個月未產件又未保」「代管 10 件以上未保」拿掉或加進去，並留下原因；之後可復原。
-- 權限：讀取＝已登入；寫入／復原＝營業處經理／儲備處經理／儲備營業處經理（與電訪、預計日期相同）。
-- 帶入：謝旻樺從「連續兩個月未產件又未保」拿掉（為倢先前指定）。

create table if not exists public.biz_coverage_overrides (
  id bigserial primary key,
  list_kind text not null check (list_kind in ('insured', 'idle', 'busy')),
  name_key text not null,
  name text not null default '',
  action text not null check (action in ('add', 'remove')),
  reason text not null default '',
  created_at timestamptz not null default now(),
  created_by text not null default '',
  undone_at timestamptz,
  undone_by text not null default ''
);

create index if not exists biz_coverage_overrides_active_idx
  on public.biz_coverage_overrides (list_kind, name_key)
  where undone_at is null;

alter table public.biz_coverage_overrides enable row level security;
revoke all on table public.biz_coverage_overrides from public, anon, authenticated;
revoke all on sequence public.biz_coverage_overrides_id_seq from public, anon, authenticated;

create or replace function public.biz_coverage_override_norm(p_name text)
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

create or replace function public.biz_coverage_override_row_json(r public.biz_coverage_overrides)
returns json
language sql
stable
as $$
  select json_build_object(
    'id', r.id,
    'listKind', r.list_kind,
    'name', r.name,
    'nameKey', r.name_key,
    'action', r.action,
    'reason', r.reason,
    'createdAt', r.created_at,
    'createdBy', r.created_by,
    'undoneAt', r.undone_at,
    'undoneBy', r.undone_by,
    'active', (r.undone_at is null)
  );
$$;

create or replace function public.biz_coverage_override_list(p_token text, p_include_undone boolean default false)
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
      select json_agg(public.biz_coverage_override_row_json(a) order by a.created_at desc, a.id desc)
      from public.biz_coverage_overrides a
      where p_include_undone or a.undone_at is null
    ), '[]'::json)
  );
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
    trim(coalesce(a.job_title, ''))
    into v_actor, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_actor, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;
  if v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    return json_build_object('ok', false, 'error', '只有處長可以改誠實險名單');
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

  -- 同一名單同一人若已有生效覆寫，先標成復原再寫新的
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
  v_row public.biz_coverage_overrides%rowtype;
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
    return json_build_object('ok', false, 'error', '只有處長可以改誠實險名單');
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

insert into public.biz_coverage_overrides (
  list_kind, name_key, name, action, reason, created_by
)
select 'idle', '謝旻樺', '謝旻樺', 'remove',
       '為倢指定從「連續兩個月未產件又未保」拿掉',
       '系統帶入'
where not exists (
  select 1 from public.biz_coverage_overrides
  where list_kind = 'idle' and name_key = '謝旻樺' and action = 'remove' and undone_at is null
);

revoke all on function public.biz_coverage_override_norm(text) from public, anon, authenticated;
revoke all on function public.biz_coverage_override_row_json(public.biz_coverage_overrides) from public, anon, authenticated;
revoke all on function public.biz_coverage_override_list(text, boolean) from public, anon, authenticated;
revoke all on function public.biz_coverage_override_save(text, jsonb) from public, anon, authenticated;
revoke all on function public.biz_coverage_override_undo(text, bigint) from public, anon, authenticated;
grant execute on function public.biz_coverage_override_list(text, boolean) to anon, authenticated;
grant execute on function public.biz_coverage_override_save(text, jsonb) to anon, authenticated;
grant execute on function public.biz_coverage_override_undo(text, bigint) to anon, authenticated;
