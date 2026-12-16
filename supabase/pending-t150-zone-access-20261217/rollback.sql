-- T-150 回滾：套用前（2026-12-17 00:3x）從線上匯出的原定義，並移除新增函式。
begin;

CREATE OR REPLACE FUNCTION public.fin_report_can_view_all(p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.status = 'active'
      and (
        regexp_replace(coalesce(a.team, ''), '\s', '', 'g') in ('財務部', '總經理室')
        or regexp_replace(coalesce(a.name, ''), '\s', '', 'g') in ('黃怡婷', '邱奕棋', '簡為倢')
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.fin_report_is_finance(p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.status = 'active'
      and (
        trim(coalesce(a.team, '')) = '財務部'
        or trim(coalesce(a.team, '')) = '行政管理部'
        or trim(coalesce(a.team, '')) = '總經理室'
        or trim(coalesce(a.name, '')) in ('黃怡婷', '邱奕棋', '簡為倢')
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.hr_report_is_finance(p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.status = 'active'
      and (
        trim(coalesce(a.team, '')) = '財務部'
        or trim(coalesce(a.team, '')) = '行政管理部'
        or trim(coalesce(a.team, '')) = '總經理室'
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.rentmgr_zone_ok(p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_name text;
  v_team text;
  v_title text;
begin
  if p_user_id is null then
    return false;
  end if;
  select
    trim(coalesce(nullif(a.name, ''), a.username)),
    trim(coalesce(a.team, '')),
    trim(coalesce(a.job_title, ''))
  into v_name, v_team, v_title
  from public.toolbox_accounts a
  where a.id = p_user_id and a.status = 'active';
  if not found then
    return false;
  end if;
  if v_name in ('簡為倢', '邱奕棋', '黃怡婷') then
    return true;
  end if;
  if v_title = '工讀生' then
    return false;
  end if;
  if v_team in ('租賃管理部', '行政管理部', '總經理室') then
    return true;
  end if;
  if position('行政' in v_title) > 0 then
    return true;
  end if;
  if v_title in ('儲備處經理', '儲備營業處經理', '營業處經理', '營業區協理', '區協理') then
    return true;
  end if;
  return false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_qa_can_participate(p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select trim(coalesce(team, '')) = '行政管理部'
     from public.toolbox_accounts
     where id = p_user_id),
    false
  );
$function$;

CREATE OR REPLACE FUNCTION public.escrow_handover_scope(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_title text;
  v_team text;
  v_all boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.job_title, '')), trim(coalesce(a.team, ''))
    into v_me, v_title, v_team
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null then
    return null;
  end if;
  v_all := v_me in ('簡為倢', '邱奕棋', '黃怡婷') or v_team = '客服部';
  if not v_all and v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    return null;
  end if;
  return jsonb_build_object('me', v_me, 'all', v_all);
end;
$function$;

CREATE OR REPLACE FUNCTION public.fin_report_bo_list(p_token text, p_limit integer DEFAULT 200)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_gate json := public.fin_report_bo_gate(p_token);
  v_lim int := greatest(1, least(coalesce(p_limit, 200), 500));
begin
  if not coalesce((v_gate->>'ok')::boolean, false) then
    return v_gate;
  end if;
  return json_build_object(
    'ok', true,
    'actor', v_gate->>'name',
    'rows', coalesce((
      select json_agg(public.fin_report_row_json(r) order by r.created_at desc, r.id desc)
      from (
        select * from public.fin_reports
        order by created_at desc, id desc
        limit v_lim
      ) r
    ), '[]'::json)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.fin_report_bo_line_list(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_gate json := public.fin_report_bo_gate(p_token);
begin
  if not coalesce((v_gate->>'ok')::boolean, false) then
    return v_gate;
  end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(row_to_json(x)), '[]'::json) from (
      select b.user_id as "userId",
             a.username,
             a.name,
             a.team,
             b.line_name as "lineName",
             b.notify_fin_report as "notifyFinReport",
             b.bound_at as "boundAt"
      from public.line_bindings b
      join public.toolbox_accounts a on a.id = b.user_id
      where coalesce(b.line_user_id, '') <> ''
      order by b.notify_fin_report desc,
               case when trim(coalesce(a.team, '')) = '財務部' then 0 else 1 end,
               a.team, a.name
    ) x
  ));
end;
$function$;

drop function if exists public.fin_report_bo_gate_view(text);
drop function if exists public.fin_report_can_view_backoffice(uuid);

notify pgrst, 'reload schema';
commit;
