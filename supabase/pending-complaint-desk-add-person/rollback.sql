-- 回滾：客訴後台新增人員與名單職稱覆寫。
-- 刪除新表與新函式，並把 complaint_desk_scope、complaint_desk_admin_viewers 恢復成套用前（已套用的 hide-people 版本）。

drop function if exists public.complaint_desk_admin_search_accounts(text, text);
drop function if exists public.complaint_desk_admin_set_title(text, text, text);
drop function if exists public.complaint_desk_admin_add_person(text, text, boolean, text[]);
drop function if exists public.complaint_desk_admin_add_person(text, text, boolean, text[], text);
drop table if exists public.complaint_desk_title_overrides;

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


revoke all on function public.complaint_desk_admin_viewers(text) from public;
grant execute on function public.complaint_desk_admin_viewers(text) to anon, authenticated;
