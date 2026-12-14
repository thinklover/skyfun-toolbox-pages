-- 撤回「房客有領取300億」（pending-escrow-handover-300yi-20261214/apply.sql）
-- 把 escrow_handover_list／escrow_handover_set 還原成 supabase/pending-escrow-handover/apply.sql 的版本（四個勾選），
-- 再 drop 欄位 c_subsidy300。
--
-- ⚠ 注意：drop column 會「永久刪除」所有案件在「房客有領取300億」已勾的資料，無法復原。
--   若之後可能再套用，請先備份，例如：
--     create table public.escrow_handover_checks_subsidy300_bak as
--       select case_key, c_subsidy300, updated_by, updated_at from public.escrow_handover_checks where c_subsidy300;
--   （備份表請另行決定是否保留與權限；本檔不自動建立。）
--
-- 不 drop 資料表、不動其他欄位（c_group／c_apply／c_arrears／c_confirm 等既有勾選資料不受影響）。
-- 不改 escrow_handover_scope；權限維持不變。可重複執行。
-- 建議：先把前端退回舊版（或確認新前端可容忍，見 README），再執行本檔。

begin;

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
        'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'confirm', c.c_confirm,
        'updatedBy', c.updated_by, 'updatedAt', c.updated_at))
      from public.escrow_handover_checks c
      where (v_scope ->> 'all')::boolean or c.manager = v_scope ->> 'me'
    ), '[]'::json));
end;
$function$;

-- 設定單一勾選。p_field：group／apply／arrears／confirm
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
  if p_field not in ('group', 'apply', 'arrears', 'confirm') then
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

  insert into public.escrow_handover_checks (case_key, manager, c_group, c_apply, c_arrears, c_confirm, updated_by, updated_at)
  values (v_key, v_mgr,
    p_field = 'group' and v_val, p_field = 'apply' and v_val, p_field = 'arrears' and v_val, p_field = 'confirm' and v_val,
    v_me, now())
  on conflict (case_key) do update set
    c_group = case when p_field = 'group' then v_val else public.escrow_handover_checks.c_group end,
    c_apply = case when p_field = 'apply' then v_val else public.escrow_handover_checks.c_apply end,
    c_arrears = case when p_field = 'arrears' then v_val else public.escrow_handover_checks.c_arrears end,
    c_confirm = case when p_field = 'confirm' then v_val else public.escrow_handover_checks.c_confirm end,
    updated_by = v_me,
    updated_at = now();

  return json_build_object('ok', true, 'item', (
    select json_build_object('caseKey', c.case_key, 'manager', c.manager,
      'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'confirm', c.c_confirm,
      'updatedBy', c.updated_by, 'updatedAt', c.updated_at)
    from public.escrow_handover_checks c where c.case_key = v_key));
end;
$function$;

-- ⚠ 會刪掉「房客有領取300億」已勾的資料（見檔頭）
alter table public.escrow_handover_checks drop column if exists c_subsidy300;

-- 權限：維持不變
alter table public.escrow_handover_checks enable row level security;
revoke all on public.escrow_handover_checks from anon, authenticated;
revoke all on function public.escrow_handover_scope(text) from public, anon, authenticated;
grant execute on function public.escrow_handover_list(text) to anon, authenticated;
grant execute on function public.escrow_handover_set(text, text, text, text, boolean) to anon, authenticated;

commit;
