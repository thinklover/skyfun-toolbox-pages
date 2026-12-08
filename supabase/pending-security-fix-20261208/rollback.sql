-- 處長 12/08 安全修正 — 回滾（Claude Code 撰寫）。未經處長同意不要執行。
-- 測試站與正式站共用同一個資料庫，執行即正式生效。
-- 還原 apply.sql 的 A～D：函式恢復線上 live-defs 12/08 原版（live-defs 沒有的
-- toolbox_set_my_team、admin_points_ops_secret_ok 以 repo 定義為準）、policy 恢復原定義、
-- grant 還原、刪除 helper 函式與新表。

begin;

-- =====================================================================
-- A. 還原內部函式的直接呼叫權限（依名稱找出所有多載，grant 回 anon, authenticated）
--    apply 時額外給 service_role 的 grant 保留（原本 Supabase 預設就有，無害）。
-- =====================================================================
do $$
declare
  v_names text[] := array[
    'msb_apply_month_score',
    'msb_sync_month_score_from_entries',
    'admin_points_opinion_recalc_code',
    'admin_qa_sync_quality_points',
    'admin_qa_award_points',
    'admin_qa_base_points',
    'admin_qa_can_participate',
    'admin_qa_can_set_quality',
    'admin_qa_is_double_points',
    'admin_qa_points_to_award',
    'admin_qa_user_points',
    'admin_qa_validate_files',
    'admin_qa_validate_images',
    'toolbox_handover_log',
    'toolbox_handover_seed_admin_items',
    'toolbox_handover_collect_blockers',
    'toolbox_hash_password',
    'toolbox_biz_bonus_mgr_ok',
    'toolbox_check_admin',
    'toolbox_check_accounts_admin',
    'biz_system_change_can_pick_modifier',
    'biz_system_change_is_admin_lead',
    'biz_system_change_is_allowed_modifier',
    'biz_system_change_is_rentmgr_admin',
    'biz_system_change_rentmgr_admin_rows',
    'biz_system_change_role'
  ];
  v_name text;
  v_sig text;
begin
  foreach v_name in array v_names loop
    for v_sig in
      select format('public.%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = v_name
    loop
      execute format('grant execute on function %s to anon, authenticated', v_sig);
      raise notice 'A grant: %', v_sig;
    end loop;
  end loop;
end $$;

-- =====================================================================
-- B. Storage policy 恢復原定義
-- =====================================================================
drop policy if exists fin_report_anon_delete on storage.objects;
create policy fin_report_anon_delete on storage.objects
  for delete to anon, authenticated
  using (bucket_id = 'fin-report');

drop policy if exists fin_report_public_read on storage.objects;
create policy fin_report_public_read on storage.objects
  for select to public using (bucket_id = 'fin-report');

drop policy if exists hr_report_public_read on storage.objects;
create policy hr_report_public_read on storage.objects
  for select to public using (bucket_id = 'hr-report');

drop policy if exists service_star_public_read on storage.objects;
create policy service_star_public_read on storage.objects
  for select to public using (bucket_id = 'service-star');

drop policy if exists admin_lvr_audit_public_read on storage.objects;
create policy admin_lvr_audit_public_read on storage.objects
  for select to public using (bucket_id = 'admin-lvr-audit');

drop policy if exists biz_system_change_public_read on storage.objects;
create policy biz_system_change_public_read on storage.objects
  for select to public using (bucket_id = 'biz-system-change');

drop policy if exists admin_qa_files_public_read on storage.objects;
create policy admin_qa_files_public_read on storage.objects
  for select to public using (bucket_id = 'admin-qa-files');

drop policy if exists admin_qa_images_public_read on storage.objects;
create policy admin_qa_images_public_read on storage.objects
  for select to public using (bucket_id = 'admin-qa-images');

-- =====================================================================
-- C. toolbox_update_identity、toolbox_register 恢復 live-defs 原版；toolbox_set_my_team 恢復 repo 原版
-- =====================================================================
CREATE OR REPLACE FUNCTION public.toolbox_update_identity(p_token text, p_id_no text, p_name text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_sess public.toolbox_sessions%rowtype;
  v_user public.toolbox_accounts%rowtype;
  v_id text := upper(regexp_replace(coalesce(p_id_no, ''), '\s', '', 'g'));
  v_name text := regexp_replace(coalesce(p_name, ''), '\s', '', 'g');
  v_hash text;
begin
  if coalesce(trim(p_token), '') = '' then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_sess from public.toolbox_sessions where token = trim(p_token) and expires_at >= now();
  if not found then return json_build_object('ok', false, 'error', '登入已失效，請重新登入'); end if;
  select * into v_user from public.toolbox_accounts where id = v_sess.user_id for update;
  if not found or v_user.status <> 'active' then return json_build_object('ok', false, 'error', '帳號未核准或已停用'); end if;
  if not public.toolbox_real_name_ok(v_name) then
    return json_build_object('ok', false, 'error', '姓名請填本名（與身分證相同）');
  end if;
  if 'id' = any(public.toolbox_identity_issues(v_user)) then
    if not public.toolbox_tw_id_ok(v_id) then
      return json_build_object('ok', false, 'error', '身分證字號格式不正確，請再確認');
    end if;
    if public.toolbox_tw_id_ok(v_user.username) and upper(trim(v_user.username)) <> v_id then
      return json_build_object('ok', false, 'error', '身分證字號和目前的帳號不同，請洽管理員');
    end if;
    if exists (select 1 from public.toolbox_accounts a where toolbox_norm(a.username) = lower(v_id) and a.id <> v_user.id) then
      return json_build_object('ok', false, 'error', '這個身分證字號已經有其他帳號使用，請洽管理員');
    end if;
    v_hash := public.toolbox_hash_password(v_id);
    update public.toolbox_accounts
    set username = v_id, password_hash = v_hash, identity_key = md5(v_id || v_hash)
    where id = v_user.id;
  end if;
  update public.toolbox_accounts set name = v_name where id = v_user.id;
  insert into public.toolbox_login_events(user_id, name, team, ok, detail)
  values (v_user.id, v_name, v_user.team, true, 'identity_update');
  select * into v_user from public.toolbox_accounts where id = v_user.id;
  return json_build_object('ok', true, 'user', public.toolbox_user_payload(v_user));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.toolbox_register(p_username text, p_password text, p_name text DEFAULT ''::text, p_team text DEFAULT ''::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_user text := upper(regexp_replace(coalesce(p_username, ''), '\s', '', 'g'));
  v_name text := regexp_replace(coalesce(p_name, ''), '\s', '', 'g');
  v_team text := trim(coalesce(p_team, ''));
  v_hash text;
  v_id uuid;
begin
  if not public.toolbox_tw_id_ok(v_user) then
    return json_build_object('ok', false, 'error', '帳號請輸入身分證字號（與公司系統相同）');
  end if;
  if upper(trim(coalesce(p_password, ''))) <> v_user then
    return json_build_object('ok', false, 'error', '密碼請輸入身分證字號（與公司系統相同）');
  end if;
  if not public.toolbox_real_name_ok(v_name) then
    return json_build_object('ok', false, 'error', '姓名請填本名（與身分證相同）');
  end if;
  if v_team = '' then return json_build_object('ok', false, 'error', '請選擇處別'); end if;
  if exists (select 1 from public.toolbox_accounts a where toolbox_norm(a.username) = toolbox_norm(v_user)) then
    return json_build_object('ok', false, 'error', '此帳號已被註冊');
  end if;
  v_hash := toolbox_hash_password(v_user);
  insert into public.toolbox_accounts(username, password_hash, name, team, status, identity_key)
  values (v_user, v_hash, v_name, v_team, 'pending', md5(v_user || v_hash))
  returning id into v_id;
  insert into public.toolbox_login_events(user_id, name, team, ok, detail)
  values (v_id, v_name, v_team, true, 'register_pending');
  perform public.toolbox_notify_login_alert(
    'register:' || v_id::text,
    format(
      E'🆕 工具箱新註冊申請\n帳號：%s\n姓名：%s\n處別：%s\n狀態：待核准\n時間：%s\n請至帳號後台核准。',
      v_user, v_name, coalesce(nullif(v_team, ''), '—'),
      to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI')
    )
  );
  return json_build_object('ok', true, 'message', '註冊成功，請等待管理員核准後再登入', 'status', 'pending');
end;
$function$
;

-- C-3. toolbox_set_my_team 恢復 repo supabase/toolbox-identity.sql 原版（不檢查處別白名單）
CREATE OR REPLACE FUNCTION public.toolbox_set_my_team(p_token text, p_team text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_sess public.toolbox_sessions%rowtype; v_user public.toolbox_accounts%rowtype; v_team text;
begin
  if coalesce(trim(p_token), '') = '' then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_sess from public.toolbox_sessions where token = trim(p_token) and expires_at >= now();
  if not found then return json_build_object('ok', false, 'error', '登入已失效'); end if;
  select * into v_user from public.toolbox_accounts where id = v_sess.user_id for update;
  if not found or v_user.status <> 'active' then return json_build_object('ok', false, 'error', '帳號未核准或已停用'); end if;
  if coalesce(trim(v_user.team), '') <> '' then return json_build_object('ok', false, 'error', '處別已設定，如需修改請洽管理員'); end if;
  v_team := trim(coalesce(p_team, ''));
  if v_team = '' then return json_build_object('ok', false, 'error', '請選擇處別'); end if;
  update public.toolbox_accounts set team = v_team where id = v_user.id;
  v_user.team := v_team;
  return json_build_object('ok', true, 'user', public.toolbox_user_payload(v_user));
end;
$function$
;

-- =====================================================================
-- D. admin_points_ops_secret_ok 恢復原順序（repo supabase/admin-points-lease-due-remind.sql 原版，
--    ops_alert_secret 在 line_settings）；toolbox_check_admin、toolbox_check_accounts_admin 恢復
--    live-defs 原版；再刪 helper 函式與新表
-- =====================================================================
CREATE OR REPLACE FUNCTION public.admin_points_ops_secret_ok(p_secret text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(p_secret, '') <> ''
    and (
      public.toolbox_check_admin(p_secret)
      or exists (
        select 1 from public.line_settings s
        where s.key = 'ops_alert_secret' and s.value = p_secret
      )
    );
$function$
;

CREATE OR REPLACE FUNCTION public.toolbox_check_accounts_admin(p_secret text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v text;
  s text := coalesce(p_secret, '');
begin
  if s = '' then
    return false;
  end if;
  select value into v from public.toolbox_settings where key = 'accounts_admin_secret';
  return coalesce(v, '') <> '' and v = s;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.toolbox_check_admin(p_secret text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_admin text;
  v_accounts text;
  s text := coalesce(p_secret, '');
begin
  if s = '' then
    return false;
  end if;
  select value into v_admin from public.toolbox_settings where key = 'admin_secret';
  select value into v_accounts from public.toolbox_settings where key = 'accounts_admin_secret';
  if coalesce(v_admin, '') <> '' and v_admin = s then
    return true;
  end if;
  if coalesce(v_accounts, '') <> '' and v_accounts = s then
    return true;
  end if;
  return false;
end;
$function$
;

drop function if exists public.toolbox_admin_req_ip();
drop function if exists public.toolbox_admin_is_service();
drop table if exists public.toolbox_admin_auth_failures;

commit;
