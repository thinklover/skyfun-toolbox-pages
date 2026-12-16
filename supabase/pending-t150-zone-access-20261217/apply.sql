-- T-150（處長 12/16 23:38）專區權限＋12/17 00:20 修正「陳柏勳、賴言甫都只能看財會」。尚未套用。工具箱小幫手撰寫（Claude 額度用完）。
-- 陳柏勳＝全部專區；賴言甫＝總經理室專區、業務主管專區以外的專區。兩人在財會後台都只有「看」，沒有「處理」：
--   fin_report_can_approve_reject（處理名單）不動、不加兩人 → set_status／reject／delete／cancel_stop／set_files／prepare_upload／emergency／set_line_notify 都會被 fin_report_bo_gate 擋下。
--   新增 fin_report_can_view_backoffice／fin_report_bo_gate_view，fin_report_bo_list／fin_report_bo_line_list 改用它（回傳多 readOnly）。
-- create or replace 不改既有 grant（修改的既有函式維持原權限；新函式不開放前端直接呼叫）。
begin;

-- 新增：財會後台「可看」判定（唯讀）。名單＝可處理的人（fin_report_can_approve_reject）＋陳柏勳、賴言甫（限啟用帳號）。
create or replace function public.fin_report_can_view_backoffice(p_uid uuid)
 returns boolean
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  select coalesce(public.fin_report_can_approve_reject(p_uid), false)
      or exists (
        select 1 from public.toolbox_accounts a
        where a.id = p_uid
          and a.status = 'active'
          and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') in ('陳柏勳', '賴言甫')
      );
$function$;

-- 新增：後台「可看」門禁（唯讀讀取用）。readOnly＝true 代表只能看、不能處理（不在 fin_report_can_approve_reject 名單）。
-- 寫入動作仍然走原本的 fin_report_bo_gate（只認 fin_report_can_approve_reject），所以唯讀者做不了任何處理。
create or replace function public.fin_report_bo_gate_view(p_token text)
 returns json
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $function$
declare
  v_uid uuid;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱', 'code', 'login');
  end if;
  if not coalesce(public.fin_report_can_view_backoffice(v_uid), false) then
    return json_build_object('ok', false, 'error', '無權限：僅財務部與指定人員可使用後台', 'code', 'forbidden');
  end if;
  return json_build_object('ok', true, 'uid', v_uid, 'name', public.fin_report_finance_actor_name(v_uid),
    'readOnly', not coalesce(public.fin_report_can_approve_reject(v_uid), false));
end;
$function$;

-- 與 fin_report_bo_gate／fin_report_can_approve_reject 一樣不開放前端直接呼叫（anon、authenticated 無執行權）
revoke all on function public.fin_report_can_view_backoffice(uuid) from public, anon, authenticated;
revoke all on function public.fin_report_bo_gate_view(text) from public, anon, authenticated;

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
        -- T-150：陳柏勳（全區）、賴言甫；人資回報只有讀取（清單、檔案網址），沒有處理動作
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

CREATE OR REPLACE FUNCTION public.fin_report_bo_list(p_token text, p_limit integer DEFAULT 200)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_gate json := public.fin_report_bo_gate_view(p_token);
  v_lim int := greatest(1, least(coalesce(p_limit, 200), 500));
begin
  if not coalesce((v_gate->>'ok')::boolean, false) then
    return v_gate;
  end if;
  return json_build_object(
    'ok', true,
    'actor', v_gate->>'name',
    'readOnly', coalesce((v_gate->>'readOnly')::boolean, false),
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
  v_gate json := public.fin_report_bo_gate_view(p_token);
begin
  if not coalesce((v_gate->>'ok')::boolean, false) then
    return v_gate;
  end if;
  return json_build_object('ok', true, 'readOnly', coalesce((v_gate->>'readOnly')::boolean, false), 'items', (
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

notify pgrst, 'reload schema';
commit;
