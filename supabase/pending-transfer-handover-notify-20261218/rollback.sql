-- 撤回 2026-12-18「轉客服＋備註」：escrow_handover_list／escrow_handover_set 還原為 2026-12-17 版本
-- （pending-escrow-no-complaint-20261217/apply.sql，含 c_subsidy300、c_no_complaint），
-- drop escrow_handover_set_note、escrow_handover_transfer_cs，再刪除 CHECK 與 6 個新欄位。
-- ⚠ drop column 會永久刪除所有備註與轉客服紀錄；如需保留請先備份：
--   create table public.escrow_handover_checks_cs_bak as
--     select case_key, note, transferred_to_cs_at, transferred_to_cs_by, transferred_to_cs_by_name, cs_notify_status, cs_notify_error
--       from public.escrow_handover_checks where note <> '' or transferred_to_cs_at is not null;
-- 前端可容忍：RPC 不存在時自動改為本機暫存並提示。可重複執行。

begin;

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

alter table public.escrow_handover_checks drop constraint if exists escrow_handover_checks_cs_notify_status_check;
alter table public.escrow_handover_checks drop column if exists cs_notify_error;
alter table public.escrow_handover_checks drop column if exists cs_notify_status;
alter table public.escrow_handover_checks drop column if exists transferred_to_cs_by_name;
alter table public.escrow_handover_checks drop column if exists transferred_to_cs_by;
alter table public.escrow_handover_checks drop column if exists transferred_to_cs_at;
alter table public.escrow_handover_checks drop column if exists note;

commit;

notify pgrst, 'reload schema';
