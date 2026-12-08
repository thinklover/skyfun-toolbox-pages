-- 處長 12/08 安全修正（Claude Code 撰寫）— 未套用，需處長說「套用」才可執行。
-- 測試站與正式站共用同一個資料庫，套用即正式生效。
-- 可重複執行（drop policy if exists / create or replace / if not exists）。
-- 說明見同資料夾 README.md；回滾用 rollback.sql。

begin;

-- =====================================================================
-- A. 撤銷內部函式的直接呼叫權限（只被其他 SECURITY DEFINER 函式呼叫）
--    依名稱從 pg_proc 找出 public schema 內「所有多載」逐一 revoke，
--    避免線上簽名與 repo 不同時漏掉。repo 內查到的簽名（供參考）：
--      msb_apply_month_score(uuid, text, bigint, text, text, text, text, text, text, boolean)
--        （舊版 9 參數多載若仍存在也一併處理）
--      msb_sync_month_score_from_entries(bigint, text, uuid)
--      admin_points_opinion_recalc_code(text, text)
--      admin_qa_can_participate(uuid) / admin_qa_user_points(uuid, text)
--      admin_qa_is_double_points(uuid) / admin_qa_validate_images(uuid, text[])
--      admin_qa_validate_files(uuid, text[]) / admin_qa_base_points(uuid, text)
--      admin_qa_points_to_award（兩個多載）/ admin_qa_award_points / admin_qa_sync_quality_points
--      admin_qa_can_set_quality（repo 查無函式定義，依名稱處理）
--      toolbox_handover_log / toolbox_handover_seed_admin_items(bigint) / toolbox_handover_collect_blockers(bigint)
--      toolbox_hash_password / toolbox_biz_bonus_mgr_ok(text)
--      toolbox_check_admin(text) / toolbox_check_accounts_admin(text)
--      biz_system_change_can_pick_modifier(uuid, text) / biz_system_change_is_admin_lead(text)
--      biz_system_change_is_allowed_modifier(text, text) / biz_system_change_is_rentmgr_admin(text)
--      biz_system_change_rentmgr_admin_rows() / biz_system_change_role(uuid)
--    service_role 另外明確 grant（Edge Function object-cancel／petition／subsidy-checkin
--    以 service_role 直接 rpc('toolbox_check_admin')，確保不受影響）。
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
  v_cnt int;
  v_has_service boolean := exists (select 1 from pg_roles where rolname = 'service_role');
begin
  foreach v_name in array v_names loop
    v_cnt := 0;
    for v_sig in
      select format('public.%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = v_name
    loop
      execute format('revoke execute on function %s from public, anon, authenticated', v_sig);
      if v_has_service then
        execute format('grant execute on function %s to service_role', v_sig);
      end if;
      v_cnt := v_cnt + 1;
      raise notice 'A revoke: %', v_sig;
    end loop;
    if v_cnt = 0 then
      raise notice 'A 找不到函式 public.%（略過）', v_name;
    end if;
  end loop;
end $$;

-- =====================================================================
-- B. Storage policy（storage.objects）
--    1) 移除匿名刪除財務附件
--    2) 公開讀取 policy 改成「只能讀到 10 分鐘內剛上傳的檔」：
--       擋住匿名「列出」整個 bucket 的舊檔，但保留上傳時 insert ... returning 需要的讀取權。
--       注意：這些是 public bucket，知道完整網址仍可用 /storage/v1/object/public/ 下載。
-- =====================================================================
drop policy if exists fin_report_anon_delete on storage.objects;

drop policy if exists fin_report_public_read on storage.objects;
create policy fin_report_public_read on storage.objects
  for select to public
  using (bucket_id = 'fin-report' and created_at > now() - interval '10 minutes');

drop policy if exists hr_report_public_read on storage.objects;
create policy hr_report_public_read on storage.objects
  for select to public
  using (bucket_id = 'hr-report' and created_at > now() - interval '10 minutes');

drop policy if exists service_star_public_read on storage.objects;
create policy service_star_public_read on storage.objects
  for select to public
  using (bucket_id = 'service-star' and created_at > now() - interval '10 minutes');

drop policy if exists admin_lvr_audit_public_read on storage.objects;
create policy admin_lvr_audit_public_read on storage.objects
  for select to public
  using (bucket_id = 'admin-lvr-audit' and created_at > now() - interval '10 minutes');

drop policy if exists biz_system_change_public_read on storage.objects;
create policy biz_system_change_public_read on storage.objects
  for select to public
  using (bucket_id = 'biz-system-change' and created_at > now() - interval '10 minutes');

drop policy if exists admin_qa_files_public_read on storage.objects;
create policy admin_qa_files_public_read on storage.objects
  for select to public
  using (bucket_id = 'admin-qa-files' and created_at > now() - interval '10 minutes');

drop policy if exists admin_qa_images_public_read on storage.objects;
create policy admin_qa_images_public_read on storage.objects
  for select to public
  using (bucket_id = 'admin-qa-images' and created_at > now() - interval '10 minutes');

-- =====================================================================
-- C-1. 姓名冒用（嚴重3）：toolbox_update_identity
--      只有目前姓名不合格（'name' = any(toolbox_identity_issues)）才可改姓名；
--      否則傳入姓名與目前不同 → ok=false「姓名變更請洽管理員」；相同則照常（身分證那段照舊）。
--      以線上 live-defs 12/08 版本為底；create or replace 會保留原有 grant。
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
  v_issues text[];
begin
  if coalesce(trim(p_token), '') = '' then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_sess from public.toolbox_sessions where token = trim(p_token) and expires_at >= now();
  if not found then return json_build_object('ok', false, 'error', '登入已失效，請重新登入'); end if;
  select * into v_user from public.toolbox_accounts where id = v_sess.user_id for update;
  if not found or v_user.status <> 'active' then return json_build_object('ok', false, 'error', '帳號未核准或已停用'); end if;
  if not public.toolbox_real_name_ok(v_name) then
    return json_build_object('ok', false, 'error', '姓名請填本名（與身分證相同）');
  end if;
  v_issues := public.toolbox_identity_issues(v_user);
  -- 12/08 安全修正：目前姓名合格時不允許自行改名（防止冒用他人姓名）
  if not ('name' = any(v_issues))
     and v_name is distinct from regexp_replace(coalesce(v_user.name, ''), '\s', '', 'g') then
    return json_build_object('ok', false, 'error', '姓名變更請洽管理員');
  end if;
  if 'id' = any(v_issues) then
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

-- =====================================================================
-- C-2. toolbox_register：處別只允許前端註冊選單（js/skyfun-departments.js）的值，
--      並排除「總經理室」等高權限單位 → 「此處別需由管理員設定」。
--      以線上 live-defs 12/08 版本為底。
-- =====================================================================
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
  -- 12/08 安全修正：只接受註冊選單內的處別（不含總經理室）
  if not (v_team = any (array[
    '北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '桃一處', '竹一處', '宜一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '嘉一處',
    '南一處', '南二處', '高一處', '高二處',
    '行政管理部', '租賃管理部', '電銷部', '客服部', '客滿部', '財務部', '商辦部'
  ])) then
    return json_build_object('ok', false, 'error', '此處別需由管理員設定');
  end if;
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

-- =====================================================================
-- C-3. toolbox_set_my_team：自行補設處別時也套用與 toolbox_register 相同的處別白名單
--      （不含總經理室），不在清單 → 「此處別需由管理員設定」。
--      以 repo supabase/toolbox-identity.sql 定義為底（live-defs 匯出檔內無此函式）。
-- =====================================================================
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
  -- 12/08 安全修正：只接受註冊選單內的處別（不含總經理室），與 toolbox_register 同一份清單
  if not (v_team = any (array[
    '北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '桃一處', '竹一處', '宜一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '嘉一處',
    '南一處', '南二處', '高一處', '高二處',
    '行政管理部', '租賃管理部', '電銷部', '客服部', '客滿部', '財務部', '商辦部'
  ])) then
    return json_build_object('ok', false, 'error', '此處別需由管理員設定');
  end if;
  update public.toolbox_accounts set team = v_team where id = v_user.id;
  v_user.team := v_team;
  return json_build_object('ok', true, 'user', public.toolbox_user_payload(v_user));
end;
$function$
;

-- =====================================================================
-- D. 後台密碼暴力嘗試（中等5）— 依來源 IP 鎖定
--    失敗紀錄表：RLS 開啟、不給 anon/authenticated 任何權限（只有 SECURITY DEFINER 函式寫入）。
--    service_role 呼叫（Edge Function）：不檢查鎖定、不記錄失敗、不 sleep。
--    其他呼叫：同一 IP 最近 10 分鐘失敗 >= 20 次 → 直接 return false（不 sleep，含正確密碼）；
--              ip = 'unknown'（取不到來源 IP）時門檻改 200。
--    比對失敗 → 記錄 (kind, ip) 並 pg_sleep(0.5)。
--    有 STABLE 函式會呼叫 toolbox_check_admin，寫入可能失敗（唯讀交易），所以 insert 包 exception。
--    簽名與回傳型別不變（toolbox_check_admin 有 97 個呼叫者）。
-- =====================================================================
create table if not exists public.toolbox_admin_auth_failures (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text,
  ip text
);
alter table public.toolbox_admin_auth_failures add column if not exists ip text;
create index if not exists toolbox_admin_auth_failures_at_idx
  on public.toolbox_admin_auth_failures (at);
create index if not exists toolbox_admin_auth_failures_ip_at_idx
  on public.toolbox_admin_auth_failures (ip, at);
alter table public.toolbox_admin_auth_failures enable row level security;
revoke all on table public.toolbox_admin_auth_failures from public, anon, authenticated;
revoke all on sequence public.toolbox_admin_auth_failures_id_seq from public, anon, authenticated;

-- 來源 IP：cf-connecting-ip → x-forwarded-for 第一段 → 'unknown'；任何例外回 'unknown'
CREATE OR REPLACE FUNCTION public.toolbox_admin_req_ip()
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_headers json;
  v_ip text;
begin
  v_headers := nullif(current_setting('request.headers', true), '')::json;
  v_ip := trim(coalesce(v_headers ->> 'cf-connecting-ip', ''));
  if v_ip = '' then
    v_ip := trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1));
  end if;
  if v_ip = '' then
    return 'unknown';
  end if;
  return v_ip;
exception when others then
  return 'unknown';
end;
$function$
;
revoke execute on function public.toolbox_admin_req_ip() from public, anon, authenticated;

-- 是否為 service_role 呼叫（Edge Function 以 SUPABASE_SERVICE_ROLE_KEY 呼叫）；例外回 false
CREATE OR REPLACE FUNCTION public.toolbox_admin_is_service()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  return coalesce(
    (nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role') = 'service_role',
    false
  );
exception when others then
  return false;
end;
$function$
;
revoke execute on function public.toolbox_admin_is_service() from public, anon, authenticated;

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
  v_service boolean;
  v_ip text;
  v_fail int;
begin
  if s = '' then
    return false;
  end if;
  v_service := public.toolbox_admin_is_service();
  if not v_service then
    -- 12/08 安全修正：同一 IP 10 分鐘內失敗 >= 20 次即鎖定（ip 為 unknown 時 200 次）
    v_ip := public.toolbox_admin_req_ip();
    select count(*) into v_fail
    from public.toolbox_admin_auth_failures
    where ip = v_ip and at > now() - interval '10 minutes';
    if v_fail >= (case when v_ip = 'unknown' then 200 else 20 end) then
      return false;
    end if;
  end if;
  select value into v_admin from public.toolbox_settings where key = 'admin_secret';
  select value into v_accounts from public.toolbox_settings where key = 'accounts_admin_secret';
  if coalesce(v_admin, '') <> '' and v_admin = s then
    return true;
  end if;
  if coalesce(v_accounts, '') <> '' and v_accounts = s then
    return true;
  end if;
  if not v_service then
    begin
      insert into public.toolbox_admin_auth_failures(kind, ip) values ('admin', v_ip);
    exception when others then
      null;
    end;
    perform pg_sleep(0.5);
  end if;
  return false;
end;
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
  v_service boolean;
  v_ip text;
  v_fail int;
begin
  if s = '' then
    return false;
  end if;
  v_service := public.toolbox_admin_is_service();
  if not v_service then
    -- 12/08 安全修正：同一 IP 10 分鐘內失敗 >= 20 次即鎖定（ip 為 unknown 時 200 次）
    v_ip := public.toolbox_admin_req_ip();
    select count(*) into v_fail
    from public.toolbox_admin_auth_failures
    where ip = v_ip and at > now() - interval '10 minutes';
    if v_fail >= (case when v_ip = 'unknown' then 200 else 20 end) then
      return false;
    end if;
  end if;
  select value into v from public.toolbox_settings where key = 'accounts_admin_secret';
  if coalesce(v, '') <> '' and v = s then
    return true;
  end if;
  if not v_service then
    begin
      insert into public.toolbox_admin_auth_failures(kind, ip) values ('accounts_admin', v_ip);
    exception when others then
      null;
    end;
    perform pg_sleep(0.5);
  end if;
  return false;
end;
$function$
;

-- admin_points_ops_secret_ok：先比對 ops_alert_secret，比對到就 true，沒有才呼叫 toolbox_check_admin
-- （避免排程／Worker 用 ops 密碼時被記成後台密碼失敗並 sleep）。
-- 原始定義以 repo supabase/admin-points-lease-due-remind.sql 為準：ops_alert_secret 存在
-- public.line_settings（不是 toolbox_settings）；live-defs 匯出檔內無此函式。
-- language sql / stable / security definer / search_path = public / 簽名不變；create or replace 保留原有 grant。
CREATE OR REPLACE FUNCTION public.admin_points_ops_secret_ok(p_secret text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- 用 CASE 而非 OR：PostgreSQL 不保證 OR 的求值順序，CASE 保證先比對 ops 密碼
  select case
    when coalesce(p_secret, '') = '' then false
    when exists (
      select 1 from public.line_settings s
      where s.key = 'ops_alert_secret' and s.value = p_secret
    ) then true
    else public.toolbox_check_admin(p_secret)
  end;
$function$
;

commit;
