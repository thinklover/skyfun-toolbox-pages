-- T-161 意見回饋：新增「許願功能（不一定成功）」類型、後台儲存回覆時 LINE 通知填寫人
-- 狀態：未套用（只寫檔，待處長說「套用」）。共用 Supabase xpbownhiedurytlyqszu。不動既有資料列。
-- 1. toolbox_feedback.kind 的 CHECK 加入 'wish'
-- 2. toolbox_feedback_submit：接受 'wish'（其餘與現行全文一致）
-- 3. toolbox_feedback_notify：給處長的新回饋通知，類型文字加「許願功能」
-- 4. toolbox_feedback_admin_list：stats 加 wish 計數
-- 5. 新增 toolbox_feedback_admin_notify_reply：後台儲存回覆後由前端呼叫，伺服端查填寫人 LINE 綁定並推播（token 與 line_user_id 都不出資料庫）
-- 本檔不包 begin/commit。

alter table public.toolbox_feedback drop constraint if exists toolbox_feedback_kind_check;
alter table public.toolbox_feedback add constraint toolbox_feedback_kind_check
  check (kind = any (array['suggestion'::text, 'bug'::text, 'wish'::text]));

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
  if v_kind not in ('suggestion', 'bug', 'wish') then
    return json_build_object('ok', false, 'error', '請選擇類型（優化建議、BUG 回報或許願功能）');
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
  v_kind := case r.kind when 'bug' then 'BUG 回報' when 'suggestion' then '優化建議' when 'wish' then '許願功能（不一定成功）' else coalesce(r.kind, '') end;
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
    'bug', count(*) filter (where kind = 'bug'),
    'wish', count(*) filter (where kind = 'wish')
  ) into v_stats
  from public.toolbox_feedback;

  return json_build_object('ok', true, 'rows', v_rows, 'stats', v_stats);
end;
$function$;

CREATE OR REPLACE FUNCTION public.toolbox_feedback_admin_notify_reply(p_secret text, p_id bigint, p_test boolean DEFAULT false)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r public.toolbox_feedback%rowtype;
  v_kind text;
  v_status text;
  v_sum text;
  v_reply text;
  v_msg text;
  v_bound boolean := false;
  v_test boolean;
  v_push json;
begin
  if not coalesce(public.toolbox_check_admin_edit(p_secret), false) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  select * into r from public.toolbox_feedback where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆意見回饋');
  end if;
  v_reply := btrim(coalesce(r.admin_note, ''));
  if v_reply = '' then
    return json_build_object('ok', true, 'sent', false, 'reason', 'empty_reply', 'bound', false);
  end if;
  -- 填寫人是否有啟用帳號＋LINE 綁定（匿名回饋、帳號已刪除或停用、沒綁定 → 略過，不算錯誤）
  if r.user_id is not null then
    select exists (
      select 1 from public.line_bindings b
      join public.toolbox_accounts a on a.id = b.user_id
      where b.user_id = r.user_id and a.status = 'active' and coalesce(b.line_user_id, '') <> ''
    ) into v_bound;
  end if;
  if not v_bound then
    return json_build_object('ok', true, 'sent', false, 'reason', 'not_bound', 'bound', false);
  end if;
  -- 測試模式：前端在非正式站網域呼叫時帶 p_test；或這筆回饋本身是測試站送出的 → 一律不真的推播
  v_test := coalesce(p_test, false)
            or (coalesce(r.page_url, '') <> '' and r.page_url !~* '^https://toolbox\.skyfunsystem\.com(/|$)');
  if v_test then
    return json_build_object('ok', true, 'sent', false, 'reason', 'test_mode', 'test_mode', true, 'bound', true);
  end if;

  v_kind := case r.kind when 'bug' then 'BUG 回報' when 'suggestion' then '優化建議' when 'wish' then '許願功能（不一定成功）' else coalesce(r.kind, '') end;
  v_status := case r.status when 'open' then '待處理' when 'in_progress' then '處理中' when 'resolved' then '已完成' when 'wontfix' then '暫不處理' else coalesce(r.status, '') end;
  v_sum := btrim(regexp_replace(coalesce(r.content, ''), '\s+', ' ', 'g'));
  if char_length(v_sum) > 60 then v_sum := left(v_sum, 60) || '…'; end if;
  if char_length(v_reply) > 1500 then v_reply := left(v_reply, 1500) || '…（內容過長已截斷）'; end if;
  v_msg := '【星鴻工具箱｜意見回饋有新回覆】' || E'\n'
    || '單號：#' || r.id || E'\n'
    || '類型：' || v_kind || E'\n'
    || '你的回饋：' || v_sum || E'\n'
    || '目前狀態：' || v_status || E'\n'
    || '管理員回覆：' || E'\n' || v_reply;
  begin
    v_push := public.fin_report_push_accounts(array[r.user_id], v_msg);
  exception when others then
    return json_build_object('ok', true, 'sent', false, 'reason', 'push_failed', 'bound', true, 'error', left(sqlerrm, 200));
  end;
  if coalesce((v_push->>'recipients')::int, 0) > 0 then
    return json_build_object('ok', true, 'sent', true, 'bound', true, 'recipients', (v_push->>'recipients')::int);
  end if;
  return json_build_object('ok', true, 'sent', false, 'reason', 'push_failed', 'bound', true, 'error', coalesce(nullif(v_push->>'error', ''), '推播失敗'));
end;
$function$;

revoke all on function public.toolbox_feedback_admin_notify_reply(text, bigint, boolean) from public;
grant execute on function public.toolbox_feedback_admin_notify_reply(text, bigint, boolean) to anon, authenticated;

notify pgrst, 'reload schema';
