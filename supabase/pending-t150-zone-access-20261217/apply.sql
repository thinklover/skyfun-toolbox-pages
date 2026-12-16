-- T-150（處長 12/16 23:38）專區權限：陳柏勳＝全部專區；賴言甫＝總經理室專區、業務主管專區以外的專區。
-- 尚未套用。由工具箱小幫手撰寫（Claude 額度用完）。只改姓名名單，不動其他條件；create or replace 不改既有 grant。
-- 回滾：rollback.sql（線上 2026-12-16 匯出的原定義）。
begin;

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
  )
  -- T-150：陳柏勳（全區）、賴言甫（行政專區可進），限啟用帳號
  or exists (
    select 1 from public.toolbox_accounts
    where id = p_user_id and status = 'active'
      and trim(coalesce(name, '')) in ('陳柏勳', '賴言甫')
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
  -- T-150：陳柏勳全區開通（看全部處長）
  v_all := v_me in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳') or v_team = '客服部';
  if not v_all and v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    return null;
  end if;
  return jsonb_build_object('me', v_me, 'all', v_all);
end;
$function$;

CREATE OR REPLACE FUNCTION public.fin_report_can_approve_reject(p_uid uuid)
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
        regexp_replace(coalesce(a.team, ''), '\s', '', 'g') = '財務部'
        or regexp_replace(coalesce(a.name, ''), '\s', '', 'g') in ('簡為倢', '黃怡婷', '邱奕棋', '陳柏勳', '賴言甫')
      )
  );
$function$;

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
        or regexp_replace(coalesce(a.name, ''), '\s', '', 'g') in ('黃怡婷', '邱奕棋', '簡為倢', '陳柏勳', '賴言甫')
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
        or trim(coalesce(a.name, '')) in ('黃怡婷', '邱奕棋', '簡為倢', '陳柏勳', '賴言甫')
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
        -- T-150：陳柏勳（全區）、賴言甫（人資／財會專區可進）
        or trim(coalesce(a.name, '')) in ('陳柏勳', '賴言甫')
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
  -- T-150：陳柏勳（全區）、賴言甫（總經理室／業務主管以外各專區）
  if v_name in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳', '賴言甫') then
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

notify pgrst, 'reload schema';
commit;
