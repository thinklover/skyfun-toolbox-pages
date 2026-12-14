-- 處長代管案件移轉：新增第五個勾選「房客有領取300億」（處長 2026-12-14 14:58）｜待核准，尚未套用
-- 只做三件事：
--   1. public.escrow_handover_checks 新增欄位 c_subsidy300（預設 false）；既有欄位與既有勾選資料完全不動。
--   2. escrow_handover_list：items 每筆多回 'subsidy300'；其餘不變。
--   3. escrow_handover_set：欄位白名單加 'subsidy300'，只在 p_field = 'subsidy300' 時改 c_subsidy300；其餘邏輯不變。
-- 不改 escrow_handover_scope，不改任何權限（結尾重申 grant/revoke，維持現狀）。
-- 可重複套用。基準：supabase/pending-escrow-handover/apply.sql（與線上一致）。

begin;

-- 1. 新欄位（語意上排在 c_arrears 之後、c_confirm 之前；實體欄位順序不重要）
alter table public.escrow_handover_checks add column if not exists c_subsidy300 boolean not null default false;  -- 房客有領取300億

-- 2. 清單：多回 subsidy300
create or replace function public.escrow_handover_list(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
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
        'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'confirm', c.c_confirm,
        'updatedBy', c.updated_by, 'updatedAt', c.updated_at))
      from public.escrow_handover_checks c
      where (v_scope ->> 'all')::boolean or c.manager = v_scope ->> 'me'
    ), '[]'::json));
end;
$function$;

-- 3. 設定單一勾選。p_field：group／apply／arrears／subsidy300／confirm
create or replace function public.escrow_handover_set(p_token text, p_case_key text, p_manager text, p_field text, p_value boolean)
returns json
language plpgsql
security definer
set search_path = public
as $function$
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
  if p_field not in ('group', 'apply', 'arrears', 'subsidy300', 'confirm') then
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

  insert into public.escrow_handover_checks (case_key, manager, c_group, c_apply, c_arrears, c_subsidy300, c_confirm, updated_by, updated_at)
  values (v_key, v_mgr,
    p_field = 'group' and v_val, p_field = 'apply' and v_val, p_field = 'arrears' and v_val,
    p_field = 'subsidy300' and v_val, p_field = 'confirm' and v_val,
    v_me, now())
  on conflict (case_key) do update set
    c_group = case when p_field = 'group' then v_val else public.escrow_handover_checks.c_group end,
    c_apply = case when p_field = 'apply' then v_val else public.escrow_handover_checks.c_apply end,
    c_arrears = case when p_field = 'arrears' then v_val else public.escrow_handover_checks.c_arrears end,
    c_subsidy300 = case when p_field = 'subsidy300' then v_val else public.escrow_handover_checks.c_subsidy300 end,
    c_confirm = case when p_field = 'confirm' then v_val else public.escrow_handover_checks.c_confirm end,
    updated_by = v_me,
    updated_at = now();

  return json_build_object('ok', true, 'item', (
    select json_build_object('caseKey', c.case_key, 'manager', c.manager,
      'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'subsidy300', c.c_subsidy300, 'confirm', c.c_confirm,
      'updatedBy', c.updated_by, 'updatedAt', c.updated_at)
    from public.escrow_handover_checks c where c.case_key = v_key));
end;
$function$;

-- 權限：維持現狀（create or replace 本來就會保留既有權限，這裡明寫一次）
alter table public.escrow_handover_checks enable row level security;
revoke all on public.escrow_handover_checks from anon, authenticated;
revoke all on function public.escrow_handover_scope(text) from public, anon, authenticated;
grant execute on function public.escrow_handover_list(text) to anon, authenticated;
grant execute on function public.escrow_handover_set(text, text, text, text, boolean) to anon, authenticated;

commit;
