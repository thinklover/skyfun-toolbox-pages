-- 回滾：客訴後台名單軟刪除。會先把仍在已刪除名單、且刪除前有後台指定的範圍寫回 complaint_desk_viewers，再刪表與新函式。

insert into public.complaint_desk_viewers as v (name, all_offices, offices, updated_by)
select h.name, h.all_offices, h.offices, '回滾還原'
from public.complaint_desk_hidden_people h
where h.had_custom
on conflict (name) do update
  set all_offices = excluded.all_offices,
      offices = excluded.offices,
      updated_by = '回滾還原',
      updated_at = now();

drop function if exists public.complaint_desk_admin_hide_person(text, text);
drop function if exists public.complaint_desk_admin_restore_person(text, text);
drop table if exists public.complaint_desk_hidden_people;

-- 恢復套用前的 complaint_desk_scope（與 pending-complaint-desk-store 相同）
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

  select * into v_v from public.complaint_desk_viewers where name = v_me;
  v_has := found;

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
      'updatedBy', v.updated_by, 'updatedAt', v.updated_at) order by v.name) from public.complaint_desk_viewers v), '[]'::json),
    'accounts', coalesce((select json_agg(json_build_object('name', x.n, 'jobTitle', x.t, 'team', x.tm) order by x.tm, x.n) from (
      select distinct on (trim(coalesce(nullif(a.name, ''), a.username)))
        trim(coalesce(nullif(a.name, ''), a.username)) as n,
        trim(coalesce(a.job_title, '')) as t,
        trim(coalesce(a.team, '')) as tm
      from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(a.job_title, '')) <> '工讀生'
        and (
          trim(coalesce(a.team, '')) in ('行政管理部', '總經理室')
          or trim(coalesce(a.job_title, '')) in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
          or trim(coalesce(a.job_title, '')) like '%行政%'
          or trim(coalesce(nullif(a.name, ''), a.username)) in (select name from public.complaint_desk_viewers)
        )
      order by trim(coalesce(nullif(a.name, ''), a.username)), a.id
    ) x), '[]'::json));
end;
$function$;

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

revoke all on function public.complaint_desk_admin_viewers(text) from public;
revoke all on function public.complaint_desk_admin_set_viewer(text, text, boolean, text[]) from public;
grant execute on function public.complaint_desk_admin_viewers(text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_set_viewer(text, text, boolean, text[]) to anon, authenticated;
