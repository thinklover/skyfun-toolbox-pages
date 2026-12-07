-- 客訴後台：可從「誰可以看哪些處所的案件」名單軟刪除同仁（已套用 2026-12-07 10:31 台北時間 UTC+8，migration complaint_desk_hide_people）
-- 新增 1 張表、2 個函式；更新 complaint_desk_scope、complaint_desk_admin_viewers、complaint_desk_admin_set_viewer。
-- 不改 toolbox_accounts，不刪除登入帳號或客訴案件。
-- 專案：xpbownhiedurytlyqszu
-- 依賴：complaint_desk_viewers、complaint_desk_offices、complaint_desk_office_canon、toolbox_accounts、toolbox_check_admin、admin_qa_user_id。

create table if not exists public.complaint_desk_hidden_people (
  name text primary key check (char_length(name) between 1 and 40),
  job_title text not null default '',
  team text not null default '',
  had_custom boolean not null default false,
  all_offices boolean not null default false,
  offices text[] not null default '{}',
  hidden_by text not null default '',
  hidden_at timestamptz not null default now()
);
alter table public.complaint_desk_hidden_people enable row level security;
revoke all on public.complaint_desk_hidden_people from anon, authenticated;

-- 內部用：回傳登入者的可看範圍 {me, all, offices}；沒有權限回傳 null
-- 已從後台名單刪除的人：只看得到自己登錄的案件（不套用後台指定、也不套用處長預設自己處）
create or replace function public.complaint_desk_scope(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_team text;
  v_title text;
  v_v public.complaint_desk_viewers%rowtype;
  v_has boolean;
  v_offs text[] := '{}';
  o text;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_me, v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null or v_title = '工讀生' then
    return null;
  end if;

  if exists (select 1 from public.complaint_desk_hidden_people h where h.name = v_me) then
    return jsonb_build_object('me', v_me, 'all', false, 'offices', '[]'::jsonb, 'source', 'hidden');
  end if;

  select * into v_v from public.complaint_desk_viewers where name = v_me;
  v_has := found;

  -- 後台有指定的人，一定能使用；沒指定的要符合行政／業務主管身分
  if not v_has and not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
     )
  then
    return null;
  end if;

  if v_has then
    return jsonb_build_object('me', v_me, 'all', v_v.all_offices, 'offices', to_jsonb(v_v.offices), 'source', 'custom');
  end if;

  if v_title in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    foreach o in array public.complaint_desk_offices() loop
      if v_team like '%' || o || '%'
         or (o = '新北二處' and (v_team like '%北二處%' or v_team like '%北三處%')) then
        v_offs := v_offs || o;
      end if;
    end loop;
  end if;
  return jsonb_build_object('me', v_me, 'all', false, 'offices', to_jsonb(v_offs), 'source', 'default');
end;
$function$;
revoke all on function public.complaint_desk_scope(text) from public, anon, authenticated;

-- 可指定的同仁清單（排除已從名單刪除的人）＋目前的指定內容＋已刪除（可復原）
create or replace function public.complaint_desk_admin_viewers(p_secret text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  return json_build_object('ok', true,
    'offices', to_json(public.complaint_desk_offices()),
    'viewers', coalesce((select json_agg(json_build_object('name', v.name, 'all', v.all_offices, 'offices', v.offices,
      'updatedBy', v.updated_by, 'updatedAt', v.updated_at) order by v.name)
      from public.complaint_desk_viewers v
      where v.name not in (select h.name from public.complaint_desk_hidden_people h)), '[]'::json),
    'accounts', coalesce((select json_agg(json_build_object('name', x.n, 'jobTitle', x.t, 'team', x.tm) order by x.tm, x.n) from (
      select distinct on (trim(coalesce(nullif(a.name, ''), a.username)))
        trim(coalesce(nullif(a.name, ''), a.username)) as n,
        trim(coalesce(a.job_title, '')) as t,
        trim(coalesce(a.team, '')) as tm
      from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(a.job_title, '')) <> '工讀生'
        and trim(coalesce(nullif(a.name, ''), a.username)) not in (select h.name from public.complaint_desk_hidden_people h)
        and (
          trim(coalesce(a.team, '')) in ('行政管理部', '總經理室')
          or trim(coalesce(a.job_title, '')) in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
          or trim(coalesce(a.job_title, '')) like '%行政%'
          or trim(coalesce(nullif(a.name, ''), a.username)) in (select name from public.complaint_desk_viewers)
        )
      order by trim(coalesce(nullif(a.name, ''), a.username)), a.id
    ) x), '[]'::json),
    'hidden', coalesce((select json_agg(json_build_object(
        'name', h.name,
        'jobTitle', h.job_title,
        'team', h.team,
        'hadCustom', h.had_custom,
        'all', h.all_offices,
        'offices', h.offices,
        'hiddenBy', h.hidden_by,
        'hiddenAt', h.hidden_at
      ) order by h.hidden_at desc)
      from public.complaint_desk_hidden_people h), '[]'::json));
end;
$function$;

-- 指定某人的可看範圍：已從名單刪除的人要先復原
create or replace function public.complaint_desk_admin_set_viewer(p_secret text, p_name text, p_all boolean, p_offices text[])
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_offs text[];
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_name = '' or char_length(v_name) > 40 then
    return json_build_object('ok', false, 'error', '請選擇同仁');
  end if;
  if exists (select 1 from public.complaint_desk_hidden_people where name = v_name) then
    return json_build_object('ok', false, 'error', '這位同仁已從名單刪除，請先在「已刪除（可復原）」復原再設定');
  end if;
  if not exists (
    select 1 from public.toolbox_accounts a
    where trim(coalesce(nullif(a.name, ''), a.username)) = v_name
  ) then
    return json_build_object('ok', false, 'error', '找不到這位同仁的帳號：' || v_name);
  end if;
  select coalesce(array_agg(distinct public.complaint_desk_office_canon(o)), '{}')
    into v_offs
  from unnest(coalesce(p_offices, '{}')) as o
  where public.complaint_desk_office_canon(o) = any (public.complaint_desk_offices());
  insert into public.complaint_desk_viewers as v (name, all_offices, offices, updated_by)
  values (v_name, coalesce(p_all, false), v_offs, '後台')
  on conflict (name) do update
    set all_offices = excluded.all_offices, offices = excluded.offices, updated_by = '後台', updated_at = now();
  return json_build_object('ok', true);
end;
$function$;

-- 從這份名單軟刪除：隱藏此人並清掉後台指定範圍（快照留下來，復原時還原）。不刪帳號或案件。
create or replace function public.complaint_desk_admin_hide_person(p_secret text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_title text := '';
  v_team text := '';
  v_v public.complaint_desk_viewers%rowtype;
  v_has_acct boolean := false;
  v_has_viewer boolean := false;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_name = '' or char_length(v_name) > 40 then
    return json_build_object('ok', false, 'error', '請選擇同仁');
  end if;
  if exists (select 1 from public.complaint_desk_hidden_people where name = v_name) then
    return json_build_object('ok', false, 'error', '這位同仁已在已刪除名單');
  end if;

  select trim(coalesce(a.job_title, '')), trim(coalesce(a.team, ''))
    into v_title, v_team
  from public.toolbox_accounts a
  where trim(coalesce(nullif(a.name, ''), a.username)) = v_name
  order by a.id
  limit 1;
  v_has_acct := found;

  select * into v_v from public.complaint_desk_viewers where name = v_name;
  v_has_viewer := found;

  if not v_has_acct and not v_has_viewer then
    return json_build_object('ok', false, 'error', '找不到這位同仁：' || v_name);
  end if;

  insert into public.complaint_desk_hidden_people
    (name, job_title, team, had_custom, all_offices, offices, hidden_by)
  values (
    v_name,
    coalesce(v_title, ''),
    coalesce(v_team, ''),
    v_has_viewer,
    coalesce(v_v.all_offices, false),
    coalesce(v_v.offices, '{}'),
    '後台'
  );

  delete from public.complaint_desk_viewers where name = v_name;
  return json_build_object('ok', true);
end;
$function$;

-- 復原到名單；若刪除前有後台指定範圍，一併還原
create or replace function public.complaint_desk_admin_restore_person(p_secret text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_h public.complaint_desk_hidden_people%rowtype;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_name = '' then
    return json_build_object('ok', false, 'error', '請選擇同仁');
  end if;
  select * into v_h from public.complaint_desk_hidden_people where name = v_name;
  if not found then
    return json_build_object('ok', false, 'error', '這位同仁不在已刪除名單');
  end if;
  if v_h.had_custom then
    insert into public.complaint_desk_viewers (name, all_offices, offices, updated_by)
    values (v_h.name, v_h.all_offices, v_h.offices, '後台復原')
    on conflict (name) do update
      set all_offices = excluded.all_offices,
          offices = excluded.offices,
          updated_by = '後台復原',
          updated_at = now();
  end if;
  delete from public.complaint_desk_hidden_people where name = v_name;
  return json_build_object('ok', true);
end;
$function$;

revoke all on function public.complaint_desk_admin_viewers(text) from public;
revoke all on function public.complaint_desk_admin_set_viewer(text, text, boolean, text[]) from public;
revoke all on function public.complaint_desk_admin_hide_person(text, text) from public;
revoke all on function public.complaint_desk_admin_restore_person(text, text) from public;
grant execute on function public.complaint_desk_admin_viewers(text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_set_viewer(text, text, boolean, text[]) to anon, authenticated;
grant execute on function public.complaint_desk_admin_hide_person(text, text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_restore_person(text, text) to anon, authenticated;
