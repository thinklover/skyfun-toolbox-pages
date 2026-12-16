-- T-149 回滾：還原 toolbox_feedback_submit 為套用前線上原定義（2026-12-17 匯出），並移除 toolbox_feedback_notify。
begin;

CREATE OR REPLACE FUNCTION public.toolbox_feedback_submit(p_token text, p_kind text, p_area text, p_content text, p_images jsonb DEFAULT '[]'::jsonb, p_reporter_name text DEFAULT ''::text, p_page_url text DEFAULT ''::text, p_user_agent text DEFAULT ''::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c_base constant text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/toolbox-feedback/';
  c_re constant text := '^(u/[0-9a-f-]{36}|anon)/[0-9a-f-]{36}\.(jpg|png|webp|gif)$';
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_area text := lower(btrim(coalesce(p_area, '')));
  v_content text := regexp_replace(coalesce(p_content, ''), '^\s+|\s+$', '', 'g');
  v_images jsonb := coalesce(p_images, '[]'::jsonb);
  v_clean jsonb := '[]'::jsonb;
  v_img jsonb;
  v_path text;
  v_url text;
  v_prefix text;
  v_uid uuid;
  v_name text;
  v_dept text := '';
  v_page text := btrim(coalesce(p_page_url, ''));
  v_ua text := left(coalesce(p_user_agent, ''), 300);
  v_cnt int;
  v_id bigint;
  v_created timestamptz;
begin
  if v_kind not in ('suggestion', 'bug') then
    return json_build_object('ok', false, 'error', '請選擇類型（優化建議或 BUG 回報）');
  end if;
  if v_content = '' then
    return json_build_object('ok', false, 'error', '請填寫內容說明');
  end if;
  if char_length(v_content) > 5000 then
    return json_build_object('ok', false, 'error', '內容最多 5000 字');
  end if;
  if v_area not in ('finance', 'admin', 'business', 'rentmgr', 'manager', 'quiz', 'hr', 'general', 'other') then
    v_area := 'other';
  end if;

  -- 身分：token 有效時一律取自帳號（忽略前端傳的姓名）
  if coalesce(p_token, '') <> '' then
    v_uid := public.admin_qa_user_id(p_token);
  end if;
  if v_uid is not null then
    select coalesce(nullif(btrim(a.name), ''), a.username), coalesce(a.team, '')
      into v_name, v_dept
      from public.toolbox_accounts a where a.id = v_uid;
    if not found then
      v_uid := null;
    end if;
  end if;
  if v_uid is null then
    v_name := left(btrim(coalesce(p_reporter_name, '')), 40);
    if v_name = '' then v_name := '匿名'; end if;
    v_dept := '';
    v_prefix := 'anon/';
  else
    v_prefix := 'u/' || v_uid::text || '/';
  end if;

  -- 附圖
  if jsonb_typeof(v_images) <> 'array' then
    return json_build_object('ok', false, 'error', '附圖格式不正確');
  end if;
  if jsonb_array_length(v_images) > 4 then
    return json_build_object('ok', false, 'error', '附圖最多 4 張');
  end if;
  for v_img in select e from jsonb_array_elements(v_images) e loop
    if jsonb_typeof(v_img) <> 'object'
       or jsonb_typeof(v_img->'path') is distinct from 'string'
       or jsonb_typeof(v_img->'url') is distinct from 'string' then
      return json_build_object('ok', false, 'error', '附圖格式不正確');
    end if;
    v_path := v_img->>'path';
    v_url := v_img->>'url';
    if v_path !~ c_re or v_url <> c_base || v_path then
      return json_build_object('ok', false, 'error', '附圖網址不正確，請重新上傳');
    end if;
    if left(v_path, char_length(v_prefix)) <> v_prefix then
      return json_build_object('ok', false, 'error', '附圖不屬於您，請重新上傳');
    end if;
    if v_clean @> jsonb_build_array(jsonb_build_object('path', v_path)) then
      return json_build_object('ok', false, 'error', '附圖重複');
    end if;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('path', v_path, 'url', v_url));
  end loop;

  -- 頁面網址：只接受 http(s)
  if v_page !~* '^https?://' then
    v_page := '';
  end if;
  v_page := left(v_page, 500);

  -- 防灌（全站同一把鎖，避免同時送出繞過計數）
  perform pg_advisory_xact_lock(hashtextextended('toolbox_feedback_submit', 0));
  if v_uid is not null then
    select count(*) into v_cnt from public.toolbox_feedback
      where user_id = v_uid and created_at > now() - interval '10 minutes';
  else
    select count(*) into v_cnt from public.toolbox_feedback
      where user_id is null and coalesce(user_agent, '') = v_ua and created_at > now() - interval '10 minutes';
  end if;
  if v_cnt >= 10 then
    return json_build_object('ok', false, 'error', '送出太頻繁，請稍後再試');
  end if;
  select count(*) into v_cnt from public.toolbox_feedback where created_at > now() - interval '10 minutes';
  if v_cnt >= 200 then
    return json_build_object('ok', false, 'error', '送出太頻繁，請稍後再試');
  end if;

  insert into public.toolbox_feedback (kind, area, content, images, user_id, reporter_name, department, page_url, user_agent)
  values (v_kind, v_area, v_content, v_clean, v_uid, v_name, v_dept, v_page, v_ua)
  returning id, created_at into v_id, v_created;

  return json_build_object('ok', true, 'id', v_id, 'createdAt', v_created);
end;
$function$;

drop function if exists public.toolbox_feedback_notify(bigint);

notify pgrst, 'reload schema';
commit;
