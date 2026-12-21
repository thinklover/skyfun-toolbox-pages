-- 撤回 2026-12-20「兩段式：處長 → 轉管理員 → 管理員轉客服」，並還原到「12/18 之前的線上版本」
-- （也就是連同 12/18 的備註／轉客服一起撤回；目前線上本來就沒有 12/18 的欄位與函式）：
--   1. drop escrow_handover_transfer_admin、escrow_handover_transfer_cs、escrow_handover_set_note、
--      escrow_handover_item、escrow_handover_is_admin
--   2. escrow_handover_list／escrow_handover_set 還原為 2026-12-17 版本
--      （pending-escrow-no-complaint-20261217/apply.sql，與 pending-transfer-handover-notify-20261218/rollback.sql 內容逐字相同）
--   3. 刪除 2 個 CHECK 與 11 個欄位（管理員 5 欄＋12/18 的 6 欄）
-- ⚠ drop column 會永久刪除所有備註、轉管理員、轉客服紀錄；如需保留請先備份：
--   create table public.escrow_handover_checks_stage_bak as
--     select case_key, note,
--            transferred_to_admin_at, transferred_to_admin_by, transferred_to_admin_by_name, admin_notify_status, admin_notify_error,
--            transferred_to_cs_at, transferred_to_cs_by, transferred_to_cs_by_name, cs_notify_status, cs_notify_error
--       from public.escrow_handover_checks
--      where note <> '' or transferred_to_admin_at is not null or transferred_to_cs_at is not null;
-- 前端可容忍：RPC 不存在／list 沒有新欄位時自動改為本機暫存並提示。可重複執行。

begin;

drop function if exists public.escrow_handover_transfer_admin(text, jsonb, boolean);
drop function if exists public.escrow_handover_transfer_cs(text, jsonb, boolean);
drop function if exists public.escrow_handover_set_note(text, text, text, text);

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

drop function if exists public.escrow_handover_item(public.escrow_handover_checks);
drop function if exists public.escrow_handover_is_admin(text);

-- 權限還原為線上現狀：線上 list／set 從未 revoke PUBLIC（apply.sql 有 revoke，這裡補回），並保留 anon, authenticated
grant execute on function public.escrow_handover_list(text) to public;
grant execute on function public.escrow_handover_set(text, text, text, text, boolean) to public;
grant execute on function public.escrow_handover_list(text) to anon, authenticated;
grant execute on function public.escrow_handover_set(text, text, text, text, boolean) to anon, authenticated;

alter table public.escrow_handover_checks drop constraint if exists escrow_handover_checks_admin_notify_status_check;
alter table public.escrow_handover_checks drop column if exists admin_notify_error;
alter table public.escrow_handover_checks drop column if exists admin_notify_status;
alter table public.escrow_handover_checks drop column if exists transferred_to_admin_by_name;
alter table public.escrow_handover_checks drop column if exists transferred_to_admin_by;
alter table public.escrow_handover_checks drop column if exists transferred_to_admin_at;
alter table public.escrow_handover_checks drop constraint if exists escrow_handover_checks_cs_notify_status_check;
alter table public.escrow_handover_checks drop column if exists cs_notify_error;
alter table public.escrow_handover_checks drop column if exists cs_notify_status;
alter table public.escrow_handover_checks drop column if exists transferred_to_cs_by_name;
alter table public.escrow_handover_checks drop column if exists transferred_to_cs_by;
alter table public.escrow_handover_checks drop column if exists transferred_to_cs_at;
alter table public.escrow_handover_checks drop column if exists note;

commit;

notify pgrst, 'reload schema';
