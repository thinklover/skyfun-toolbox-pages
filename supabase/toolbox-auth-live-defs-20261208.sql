-- 線上現有定義備份，僅供紀錄，不需執行。
-- 來源：線上 DB 函式定義唯讀匯出（12/08 台北時間）。
-- 內容：toolbox_logout、toolbox_usage、toolbox_admin_set_status、toolbox_admin_set_team、toolbox_admin_set_qa_quality。

CREATE OR REPLACE FUNCTION public.toolbox_logout(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from public.toolbox_sessions where token = trim(coalesce(p_token, ''));
  return json_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.toolbox_usage(p_token text, p_page text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid;
begin
  select user_id into v_uid from public.toolbox_sessions
  where token = trim(coalesce(p_token, '')) and expires_at >= now();
  if v_uid is null then
    return json_build_object('ok', false, 'error', '未登入');
  end if;
  insert into public.toolbox_usage_events(user_id, page)
  values (v_uid, left(trim(coalesce(p_page, '')), 80));
  return json_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.toolbox_admin_set_status(p_secret text, p_user_id uuid, p_status text, p_note text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not toolbox_check_accounts_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if p_status not in ('pending', 'active', 'disabled', 'rejected') then
    return json_build_object('ok', false, 'error', '狀態無效');
  end if;
  update public.toolbox_accounts
  set status = p_status, note = coalesce(p_note, note), reviewed_at = now()
  where id = p_user_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到帳號');
  end if;
  if p_status <> 'active' then
    delete from public.toolbox_sessions where user_id = p_user_id;
  end if;
  return json_build_object('ok', true, 'status', p_status);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.toolbox_admin_set_team(p_secret text, p_user_id uuid, p_team text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_team text;
begin
  if not toolbox_check_accounts_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  v_team := trim(coalesce(p_team, ''));
  if v_team = '' then return json_build_object('ok', false, 'error', '請選擇處別'); end if;
  update public.toolbox_accounts set team = v_team where id = p_user_id;
  if not found then return json_build_object('ok', false, 'error', '找不到帳號'); end if;
  return json_build_object('ok', true, 'team', v_team);
end; $function$
;

CREATE OR REPLACE FUNCTION public.toolbox_admin_set_qa_quality(p_secret text, p_user_id uuid, p_enabled boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.toolbox_check_accounts_admin(p_secret) THEN
    RETURN json_build_object('ok', false, 'error', '後台密碼錯誤');
  END IF;
  UPDATE public.toolbox_accounts
  SET admin_qa_can_set_quality = coalesce(p_enabled, false)
  WHERE id = p_user_id;
  IF NOT FOUND THEN RETURN json_build_object('ok', false, 'error', '找不到帳號'); END IF;
  RETURN json_build_object('ok', true, 'enabled', coalesce(p_enabled, false));
END;
$function$
;
