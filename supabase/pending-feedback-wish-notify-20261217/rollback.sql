-- T-161 回滾：還原三支 RPC 原文、kind CHECK、刪除新 RPC
-- 若已有人送出 kind='wish' 的回饋，無法還原 CHECK：先到後台把那些筆處理（改類型或刪除）再回滾。
do $$
begin
  if exists (select 1 from public.toolbox_feedback where kind = 'wish') then
    raise exception '已有許願功能（kind=wish）的回饋，請先處理這些資料列再回滾';
  end if;
end $$;

alter table public.toolbox_feedback drop constraint if exists toolbox_feedback_kind_check;
alter table public.toolbox_feedback add constraint toolbox_feedback_kind_check
  check (kind = any (array['suggestion'::text, 'bug'::text]));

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
  v_notify json;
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

  -- T-149：LINE 通知處長本人。推播失敗（未綁定、LINE 未設定、pg_net 出錯…）一律吞掉，不影響送出。
  begin
    v_notify := public.toolbox_feedback_notify(v_id);
  exception when others then
    v_notify := json_build_object('recipients', 0, 'error', left(sqlerrm, 200));
  end;

  return json_build_object('ok', true, 'id', v_id, 'createdAt', v_created,
    'notified', coalesce((v_notify->>'recipients')::int, 0) > 0);
end;
$function$;

CREATE OR REPLACE FUNCTION public.toolbox_feedback_notify(p_id bigint)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.toolbox_feedback%rowtype;
  v_kind text;
  v_area text;
  v_dept text;
  v_sum text;
  v_test boolean;
  v_msg text;
begin
  select * into r from public.toolbox_feedback where id = p_id;
  if not found then
    return json_build_object('recipients', 0, 'error', '找不到回饋');
  end if;
  v_kind := case r.kind when 'bug' then 'BUG 回報' when 'suggestion' then '優化建議' else coalesce(r.kind, '') end;
  v_area := case r.area
    when 'finance' then '財會專區' when 'admin' then '行政專區' when 'business' then '業務專區'
    when 'rentmgr' then '租管師專區' when 'manager' then '主管專區' when 'quiz' then '週會小考'
    when 'hr' then '人資專區' when 'general' then '一般介面' else '其他' end;
  v_dept := nullif(btrim(coalesce(r.department, '')), '');
  -- 內容摘要：連續空白／換行壓成一個空白，取前 100 字
  v_sum := btrim(regexp_replace(coalesce(r.content, ''), '\s+', ' ', 'g'));
  if char_length(v_sum) > 100 then
    v_sum := left(v_sum, 100) || '…';
  end if;
  -- 測試站送出的（頁面網址不是正式網域）在標題標明，方便分辨
  v_test := coalesce(r.page_url, '') <> '' and r.page_url !~* '^https://toolbox\.skyfunsystem\.com(/|$)';
  v_msg := '【工具箱意見回饋】' || case when v_test then '（測試站送出）' else '' end || E'\n'
    || '單號：#' || r.id || E'\n'
    || '類型：' || v_kind || E'\n'
    || '專區：' || v_area || E'\n'
    || '回報人：' || coalesce(nullif(btrim(coalesce(r.reporter_name, '')), ''), '匿名')
      || case when v_dept is null then '' else '（' || v_dept || '）' end || E'\n'
    || '附圖：' || coalesce(jsonb_array_length(case when jsonb_typeof(r.images) = 'array' then r.images else '[]'::jsonb end), 0) || ' 張' || E'\n'
    || '內容：' || v_sum || E'\n'
    || '時間：' || to_char(coalesce(r.created_at, now()) at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI') || E'\n'
    || '請到「意見回饋後台」查看（可改狀態、寫備註、看截圖）：' || E'\n'
    || 'https://toolbox.skyfunsystem.com/admin/feedback-dashboard.html';
  -- 收件人：比照 toolbox_notify_login_alert，用帳號表＋LINE 綁定找「簡為倢」的啟用帳號（不寫死 userId）
  return public.admin_points_line_push('簡為倢', v_msg);
exception when others then
  return json_build_object('recipients', 0, 'error', left(sqlerrm, 200));
end;
$function$;

CREATE OR REPLACE FUNCTION public.toolbox_feedback_admin_list(p_secret text, p_limit integer DEFAULT 500)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 2000);
  v_rows json;
  v_stats json;
begin
  if not coalesce(public.toolbox_check_admin(p_secret), false) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;

  select coalesce(json_agg(r.j order by r.created_at desc, r.id desc), '[]'::json) into v_rows
  from (
    select f.id, f.created_at,
           json_build_object(
             'id', f.id, 'kind', f.kind, 'area', f.area, 'content', f.content, 'images', f.images,
             'userId', f.user_id, 'reporterName', f.reporter_name, 'department', f.department,
             'pageUrl', f.page_url, 'userAgent', f.user_agent, 'status', f.status, 'adminNote', f.admin_note,
             'createdAt', f.created_at, 'updatedAt', f.updated_at, 'resolvedAt', f.resolved_at
           ) as j
    from public.toolbox_feedback f
    order by f.created_at desc, f.id desc
    limit v_limit
  ) r;

  select json_build_object(
    'total', count(*),
    'open', count(*) filter (where status = 'open'),
    'in_progress', count(*) filter (where status = 'in_progress'),
    'resolved', count(*) filter (where status = 'resolved'),
    'wontfix', count(*) filter (where status = 'wontfix'),
    'suggestion', count(*) filter (where kind = 'suggestion'),
    'bug', count(*) filter (where kind = 'bug')
  ) into v_stats
  from public.toolbox_feedback;

  return json_build_object('ok', true, 'rows', v_rows, 'stats', v_stats);
end;
$function$;

drop function if exists public.toolbox_feedback_admin_notify_reply(text, bigint, boolean);

notify pgrst, 'reload schema';
