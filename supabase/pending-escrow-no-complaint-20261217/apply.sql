-- T-162 處長代管案件移轉：新增勾選「此案件無客訴」（欄位 c_no_complaint）
-- 尚未套用。需簡為倢明確說「套用」後才可在共用資料庫 xpbownhiedurytlyqszu 執行。
-- 只加一個欄位（預設 false，既有資料不變），並讓 escrow_handover_list／escrow_handover_set 認得 noComplaint。
-- 權限（escrow_handover_scope）不變；可重複執行。

begin;

alter table public.escrow_handover_checks add column if not exists c_no_complaint boolean not null default false;

CREATE OR REPLACE FUNCTION public.escrow_handover_list(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可查看');
  end if;
  return json_build_object('ok', true, 'me', v_scope ->> 'me', 'all', (v_scope ->> 'all')::boolean,
    'items', coalesce((
      select json_agg(json_build_object(
        'caseKey', c.case_key, 'manager', c.manager,
        'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'noComplaint', c.c_no_complaint, 'confirm', c.c_confirm,
        'updatedBy', c.updated_by, 'updatedAt', c.updated_at))
      from public.escrow_handover_checks c
      where (v_scope ->> 'all')::boolean or c.manager = v_scope ->> 'me'
    ), '[]'::json));
end;
$function$;

CREATE OR REPLACE FUNCTION public.escrow_handover_set(p_token text, p_case_key text, p_manager text, p_field text, p_value boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
  v_me text;
  v_all boolean;
  v_key text := trim(coalesce(p_case_key, ''));
  v_mgr text := trim(coalesce(p_manager, ''));
  v_old public.escrow_handover_checks%rowtype;
  v_val boolean := coalesce(p_value, false);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可勾選');
  end if;
  v_me := v_scope ->> 'me';
  v_all := (v_scope ->> 'all')::boolean;
  if p_field not in ('group', 'apply', 'arrears', 'subsidy300', 'noComplaint', 'confirm') then
    return json_build_object('ok', false, 'error', '欄位不正確');
  end if;
  if v_key = '' or char_length(v_key) > 300 or v_mgr = '' or char_length(v_mgr) > 40 then
    return json_build_object('ok', false, 'error', '案件資料不完整');
  end if;
  select * into v_old from public.escrow_handover_checks where case_key = v_key;
  if found then
    -- 已存在的紀錄，以紀錄上的處長為準，不接受前端改掛別人
    v_mgr := v_old.manager;
  end if;
  if not v_all and v_mgr <> v_me then
    return json_build_object('ok', false, 'forbidden', true, 'error', '只能勾選自己名下的案件');
  end if;

  insert into public.escrow_handover_checks (case_key, manager, c_group, c_apply, c_arrears, c_subsidy300, c_no_complaint, c_confirm, updated_by, updated_at)
  values (v_key, v_mgr,
    p_field = 'group' and v_val, p_field = 'apply' and v_val, p_field = 'arrears' and v_val,
    p_field = 'subsidy300' and v_val, p_field = 'noComplaint' and v_val, p_field = 'confirm' and v_val,
    v_me, now())
  on conflict (case_key) do update set
    c_group = case when p_field = 'group' then v_val else public.escrow_handover_checks.c_group end,
    c_apply = case when p_field = 'apply' then v_val else public.escrow_handover_checks.c_apply end,
    c_arrears = case when p_field = 'arrears' then v_val else public.escrow_handover_checks.c_arrears end,
    c_subsidy300 = case when p_field = 'subsidy300' then v_val else public.escrow_handover_checks.c_subsidy300 end,
    c_no_complaint = case when p_field = 'noComplaint' then v_val else public.escrow_handover_checks.c_no_complaint end,
    c_confirm = case when p_field = 'confirm' then v_val else public.escrow_handover_checks.c_confirm end,
    updated_by = v_me,
    updated_at = now();

  return json_build_object('ok', true, 'item', (
    select json_build_object('caseKey', c.case_key, 'manager', c.manager,
      'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'noComplaint', c.c_no_complaint, 'confirm', c.c_confirm,
      'updatedBy', c.updated_by, 'updatedAt', c.updated_at)
    from public.escrow_handover_checks c where c.case_key = v_key));
end;
$function$;

commit;
