-- （選用）admin_points_line_push 只推給 active 帳號（T-125 附帶發現）
-- 現況：此函式依「姓名→toolbox_accounts→line_bindings」發 LINE，完全不看帳號 status，
--       帳號停用（含離職自動停用）後仍會推到本人綁定的私人 LINE。
-- 本檔：只在 where 條件加 `and a.status = 'active'`，其餘逐字不變（language／security definer／search_path 不變；
--       create or replace 不會改 ACL）。影響所有走此函式的通知，利弊見 README。可重複執行。
-- 還原：optional-line-push-active-only-rollback.sql
begin;

do $$
declare v text := md5(pg_get_functiondef('public.admin_points_line_push(text,text)'::regprocedure));
begin
  if v not in ('a736aac37fe2bba343fa88493319f531', 'a7b6f059b5b106e6f8467ddc56f3495c') then
    raise exception 'optional-line-push-active-only：現行 admin_points_line_push 與預期版本不同（md5 %），已中止，請先比對', v;
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.admin_points_line_push(p_name text, p_msg text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_token text;
  v_to text[];
  v_req bigint;
begin
  select value into v_token from public.line_settings where key = 'channel_access_token';
  if coalesce(v_token, '') = '' then
    return json_build_object('recipients', 0, 'error', 'LINE 尚未設定');
  end if;
  select array_agg(distinct b.line_user_id) into v_to
  from public.line_bindings b join public.toolbox_accounts a on a.id = b.user_id
  where trim(coalesce(nullif(a.name, ''), a.username)) = trim(p_name) and coalesce(b.line_user_id, '') <> '' and a.status = 'active';
  if v_to is null then
    return json_build_object('recipients', 0, 'error', '尚未綁定 LINE');
  end if;
  select net.http_post(
    url := 'https://api.line.me/v2/bot/message/multicast',
    body := jsonb_build_object('to', to_jsonb(v_to), 'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(p_msg, 4900)))),
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json')
  ) into v_req;
  return json_build_object('recipients', array_length(v_to, 1), 'error', '', 'req', v_req);
end;
$function$;

commit;

notify pgrst, 'reload schema';
