-- 客訴後台：新增人員、以及只在這張名單覆寫職稱（待核准，尚未套用）
-- 新增 1 張表、3 個函式；更新 complaint_desk_scope、complaint_desk_admin_viewers。
-- 不改 toolbox_accounts，不刪除登入帳號或客訴案件。
-- 專案：xpbownhiedurytlyqszu
-- 依賴：已套用的 complaint_desk_viewers、complaint_desk_hidden_people、
--       complaint_desk_office_canon、complaint_desk_offices、toolbox_accounts、toolbox_check_admin。

-- 名單專用職稱覆寫：只影響客訴可看範圍與這張名單顯示，不改工具箱帳號職稱
create table if not exists public.complaint_desk_title_overrides (
  name text primary key check (char_length(name) between 1 and 40),
  job_title text not null check (char_length(job_title) between 1 and 40),
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.complaint_desk_title_overrides enable row level security;
revoke all on public.complaint_desk_title_overrides from anon, authenticated;

-- 內部用：回傳登入者的可看範圍。已從名單刪除的人只看自己登錄的案件。
-- 有名單職稱覆寫時，用覆寫職稱判斷預設可看範圍（處長看自己處；區協理預設只看自己登錄的）。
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
  v_acct text;
  v_title text;
  v_over text;
  v_v public.complaint_desk_viewers%rowtype;
  v_has boolean;
  v_offs text[] := '{}';
  o text;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_me, v_team, v_acct
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null or v_acct = '工讀生' then
    return null;
  end if;

  v_title := v_acct;
  select nullif(trim(o.job_title), '') into v_over
    from public.complaint_desk_title_overrides o where o.name = v_me;
  if v_over is not null then
    v_title := v_over;
  end if;

  if exists (select 1 from public.complaint_desk_hidden_people h where h.name = v_me) then
    return jsonb_build_object('me', v_me, 'all', false, 'offices', '[]'::jsonb, 'source', 'hidden');
  end if;

  select * into v_v from public.complaint_desk_viewers where name = v_me;
  v_has := found;

  if not v_has and not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_acct in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
       or v_acct like '%行政%'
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
    'titleOverrides', true,
    'offices', to_json(public.complaint_desk_offices()),
    'viewers', coalesce((select json_agg(json_build_object('name', v.name, 'all', v.all_offices, 'offices', v.offices,
      'updatedBy', v.updated_by, 'updatedAt', v.updated_at) order by v.name)
      from public.complaint_desk_viewers v
      where v.name not in (select h.name from public.complaint_desk_hidden_people h)), '[]'::json),
    'accounts', coalesce((select json_agg(json_build_object(
        'name', x.n,
        'jobTitle', x.eff,
        'accountJobTitle', x.acct,
        'titleOverride', x.has_over,
        'team', x.tm
      ) order by x.tm, x.n) from (
      select distinct on (trim(coalesce(nullif(a.name, ''), a.username)))
        trim(coalesce(nullif(a.name, ''), a.username)) as n,
        trim(coalesce(a.job_title, '')) as acct,
        trim(coalesce(nullif(ov.job_title, ''), a.job_title, '')) as eff,
        (ov.name is not null) as has_over,
        trim(coalesce(a.team, '')) as tm
      from public.toolbox_accounts a
      left join public.complaint_desk_title_overrides ov
        on ov.name = trim(coalesce(nullif(a.name, ''), a.username))
      where a.status = 'active'
        and trim(coalesce(a.job_title, '')) <> '工讀生'
        and trim(coalesce(nullif(a.name, ''), a.username)) not in (select h.name from public.complaint_desk_hidden_people h)
        and (
          trim(coalesce(a.team, '')) in ('行政管理部', '總經理室')
          or trim(coalesce(a.job_title, '')) in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
          or trim(coalesce(nullif(ov.job_title, ''), a.job_title, '')) in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
          or trim(coalesce(a.job_title, '')) like '%行政%'
          or trim(coalesce(nullif(ov.job_title, ''), '')) like '%行政%'
          or trim(coalesce(nullif(a.name, ''), a.username)) in (select name from public.complaint_desk_viewers)
          or ov.name is not null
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

create or replace function public.complaint_desk_admin_search_accounts(p_secret text, p_query text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_q text := left(trim(coalesce(p_query, '')), 40);
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_q = '' then
    return json_build_object('ok', true, 'accounts', '[]'::json);
  end if;
  v_q := replace(replace(replace(v_q, chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_');
  return json_build_object('ok', true,
    'accounts', coalesce((select json_agg(json_build_object(
        'name', x.n,
        'jobTitle', x.eff,
        'accountJobTitle', x.acct,
        'titleOverride', x.has_over,
        'team', x.tm,
        'onList', x.on_list,
        'hidden', x.is_hidden
      ) order by x.tm, x.n) from (
      select *
      from (
        select distinct on (trim(coalesce(nullif(a.name, ''), a.username)))
          trim(coalesce(nullif(a.name, ''), a.username)) as n,
          trim(coalesce(a.job_title, '')) as acct,
          trim(coalesce(nullif(ov.job_title, ''), a.job_title, '')) as eff,
          (ov.name is not null) as has_over,
          trim(coalesce(a.team, '')) as tm,
          exists (
            select 1 from public.complaint_desk_viewers v
            where v.name = trim(coalesce(nullif(a.name, ''), a.username))
          ) as on_list,
          exists (
            select 1 from public.complaint_desk_hidden_people h
            where h.name = trim(coalesce(nullif(a.name, ''), a.username))
          ) as is_hidden
        from public.toolbox_accounts a
        left join public.complaint_desk_title_overrides ov
          on ov.name = trim(coalesce(nullif(a.name, ''), a.username))
        where a.status = 'active'
          and (
            trim(coalesce(nullif(a.name, ''), a.username)) ilike '%' || v_q || '%' escape E'\\'
            or trim(coalesce(a.job_title, '')) ilike '%' || v_q || '%' escape E'\\'
            or trim(coalesce(nullif(ov.job_title, ''), '')) ilike '%' || v_q || '%' escape E'\\'
            or trim(coalesce(a.team, '')) ilike '%' || v_q || '%' escape E'\\'
          )
        order by trim(coalesce(nullif(a.name, ''), a.username)), a.id
      ) y
      order by y.tm, y.n
      limit 30
    ) x), '[]'::json));
end;
$function$;

-- 寫入或清除名單職稱覆寫。空字串＝還原成帳號原本職稱。不改 toolbox_accounts。
create or replace function public.complaint_desk_admin_set_title(p_secret text, p_name text, p_job_title text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_title text := left(trim(coalesce(p_job_title, '')), 40);
  v_acct text := '';
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_name = '' or char_length(v_name) > 40 then
    return json_build_object('ok', false, 'error', '請選擇同仁');
  end if;
  if v_title = '工讀生' then
    return json_build_object('ok', false, 'error', '不能把名單職稱設成工讀生');
  end if;
  select trim(coalesce(a.job_title, '')) into v_acct
    from public.toolbox_accounts a
    where trim(coalesce(nullif(a.name, ''), a.username)) = v_name
    order by a.id
    limit 1;
  if v_acct is null and not found then
    return json_build_object('ok', false, 'error', '找不到這位同仁的工具箱帳號：' || v_name);
  end if;
  v_acct := coalesce(v_acct, '');
  if v_title = '' or v_title = v_acct then
    delete from public.complaint_desk_title_overrides where name = v_name;
    return json_build_object('ok', true, 'restored', true, 'jobTitle', v_acct, 'accountJobTitle', v_acct, 'titleOverride', false);
  end if;
  insert into public.complaint_desk_title_overrides as o (name, job_title, updated_by)
  values (v_name, v_title, '後台')
  on conflict (name) do update
    set job_title = excluded.job_title, updated_by = '後台', updated_at = now();
  return json_build_object('ok', true, 'restored', false, 'jobTitle', v_title, 'accountJobTitle', v_acct, 'titleOverride', true);
end;
$function$;

-- 新增到名單並指定可看範圍；可一併寫入名單職稱。若在已刪除名單，先拿掉再依這次勾選寫入。
create or replace function public.complaint_desk_admin_add_person(p_secret text, p_name text, p_all boolean, p_offices text[], p_job_title text default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_offs text[];
  v_hidden_n int := 0;
  v_title_res json;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_name = '' or char_length(v_name) > 40 then
    return json_build_object('ok', false, 'error', '請選擇同仁');
  end if;
  if not exists (
    select 1 from public.toolbox_accounts a
    where trim(coalesce(nullif(a.name, ''), a.username)) = v_name
  ) then
    return json_build_object('ok', false, 'error', '找不到這位同仁的工具箱帳號：' || v_name);
  end if;

  delete from public.complaint_desk_hidden_people where name = v_name;
  get diagnostics v_hidden_n = row_count;

  select coalesce(array_agg(distinct public.complaint_desk_office_canon(o)), '{}')
    into v_offs
  from unnest(coalesce(p_offices, '{}')) as o
  where public.complaint_desk_office_canon(o) = any (public.complaint_desk_offices());

  insert into public.complaint_desk_viewers as v (name, all_offices, offices, updated_by)
  values (v_name, coalesce(p_all, false), v_offs, '後台新增')
  on conflict (name) do update
    set all_offices = excluded.all_offices,
        offices = excluded.offices,
        updated_by = '後台新增',
        updated_at = now();

  if p_job_title is not null then
    v_title_res := public.complaint_desk_admin_set_title(p_secret, v_name, p_job_title);
    if coalesce(v_title_res->>'ok', '') <> 'true' then
      return v_title_res;
    end if;
  end if;

  return json_build_object('ok', true, 'restoredFromHidden', v_hidden_n > 0, 'title', v_title_res);
end;
$function$;

revoke all on function public.complaint_desk_admin_viewers(text) from public;
revoke all on function public.complaint_desk_admin_search_accounts(text, text) from public;
revoke all on function public.complaint_desk_admin_set_title(text, text, text) from public;
revoke all on function public.complaint_desk_admin_add_person(text, text, boolean, text[], text) from public;
grant execute on function public.complaint_desk_admin_viewers(text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_search_accounts(text, text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_set_title(text, text, text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_add_person(text, text, boolean, text[], text) to anon, authenticated;
