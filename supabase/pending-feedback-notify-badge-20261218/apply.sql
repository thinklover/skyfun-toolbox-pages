-- 意見回饋後台：儲存免修改密碼＋永久 LINE 通知狀態標籤（2026-12-18）
-- 狀態：pending，尚未套用。等處長說「套用」才執行。共用 Supabase xpbownhiedurytlyqszu。
-- 前提：supabase/pending-toolbox-feedback-20261210/ 與 supabase/pending-feedback-wish-notify-20261217/ 已套用。
-- 可重複執行（冪等）。完整還原見 rollback.sql。
--
-- 1. public.toolbox_feedback 新增 reply_notify_status／reply_notify_at／reply_notify_error ＋ CHECK
-- 2. toolbox_feedback_admin_list：每筆多回傳 replyNotifyStatus／replyNotifyAt／replyNotifyError
-- 3. toolbox_feedback_admin_update：驗證改為後台密碼 toolbox_check_admin；回傳 row 多帶 3 個欄位
-- 4. toolbox_feedback_admin_notify_reply：驗證改為後台密碼；非測試模式把結果寫入 3 個欄位
--    （測試模式絕不寫入／覆蓋既有通知狀態）
-- 不動 toolbox_feedback_admin_delete（維持修改密碼），不動任何 lockdown 檔。

begin;

-- ---------- 1. 欄位 ----------
alter table public.toolbox_feedback add column if not exists reply_notify_status text;
alter table public.toolbox_feedback add column if not exists reply_notify_at timestamptz;
alter table public.toolbox_feedback add column if not exists reply_notify_error text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'toolbox_feedback_reply_notify_status_check'
       and conrelid = 'public.toolbox_feedback'::regclass
  ) then
    alter table public.toolbox_feedback add constraint toolbox_feedback_reply_notify_status_check
      check (reply_notify_status is null or reply_notify_status in ('sent', 'not_bound', 'failed'));
  end if;
end
$$;

-- ---------- 2. 後台列表（後台密碼） ----------
create or replace function public.toolbox_feedback_admin_list(p_secret text, p_limit integer default 500)
returns json
language plpgsql
security definer
set search_path = public
as $function$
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
             'createdAt', f.created_at, 'updatedAt', f.updated_at, 'resolvedAt', f.resolved_at,
             'replyNotifyStatus', f.reply_notify_status, 'replyNotifyAt', f.reply_notify_at,
             'replyNotifyError', f.reply_notify_error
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

-- ---------- 3. 後台更新狀態／回覆（改為後台密碼） ----------
create or replace function public.toolbox_feedback_admin_update(
  p_secret text,
  p_id bigint,
  p_status text default null,
  p_admin_note text default null
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v public.toolbox_feedback%rowtype;
  v_note text;
begin
  if not coalesce(public.toolbox_check_admin(p_secret), false) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if p_status is not null and p_status not in ('open', 'in_progress', 'resolved', 'wontfix') then
    return json_build_object('ok', false, 'error', '狀態不正確');
  end if;
  if p_admin_note is not null then
    v_note := regexp_replace(p_admin_note, '^\s+|\s+$', '', 'g');
    if char_length(v_note) > 2000 then
      return json_build_object('ok', false, 'error', '備註最多 2000 字');
    end if;
  end if;

  select * into v from public.toolbox_feedback where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆意見回饋');
  end if;

  update public.toolbox_feedback f
     set status = coalesce(p_status, f.status),
         admin_note = coalesce(v_note, f.admin_note),
         updated_at = now(),
         resolved_at = case
           when coalesce(p_status, f.status) = 'resolved' and f.status <> 'resolved' then now()
           when coalesce(p_status, f.status) = 'resolved' then coalesce(f.resolved_at, now())
           else null
         end
   where f.id = p_id
  returning * into v;

  return json_build_object('ok', true, 'row', json_build_object(
    'id', v.id, 'kind', v.kind, 'area', v.area, 'content', v.content, 'images', v.images,
    'userId', v.user_id, 'reporterName', v.reporter_name, 'department', v.department,
    'pageUrl', v.page_url, 'userAgent', v.user_agent, 'status', v.status, 'adminNote', v.admin_note,
    'createdAt', v.created_at, 'updatedAt', v.updated_at, 'resolvedAt', v.resolved_at,
    'replyNotifyStatus', v.reply_notify_status, 'replyNotifyAt', v.reply_notify_at,
    'replyNotifyError', v.reply_notify_error
  ));
end;
$function$;

-- ---------- 4. 後台回覆 LINE 通知填寫人（改為後台密碼；結果寫入永久狀態） ----------
create or replace function public.toolbox_feedback_admin_notify_reply(p_secret text, p_id bigint, p_test boolean default false)
returns json
language plpgsql
security definer
set search_path = public
as $function$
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
  v_err text;
  v_notify_at timestamptz;
begin
  if not coalesce(public.toolbox_check_admin(p_secret), false) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  select * into r from public.toolbox_feedback where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆意見回饋');
  end if;
  v_reply := btrim(coalesce(r.admin_note, ''));
  if v_reply = '' then
    -- 回覆為空：不發、不改資料庫
    return json_build_object('ok', true, 'sent', false, 'reason', 'empty_reply', 'bound', false);
  end if;
  -- 填寫人是否有啟用帳號＋LINE 綁定（匿名回饋、帳號已刪除或停用、沒綁定 → 未綁定）
  if r.user_id is not null then
    select exists (
      select 1 from public.line_bindings b
      join public.toolbox_accounts a on a.id = b.user_id
      where b.user_id = r.user_id and a.status = 'active' and coalesce(b.line_user_id, '') <> ''
    ) into v_bound;
  end if;
  -- 測試模式：前端在非正式站網域呼叫時帶 p_test；或這筆回饋本身是測試站送出的 → 一律不推播
  v_test := coalesce(p_test, false)
            or (coalesce(r.page_url, '') <> '' and r.page_url !~* '^https://toolbox\.skyfunsystem\.com(/|$)');
  if v_test then
    -- 重要：測試模式絕不寫入／覆蓋 reply_notify_status、reply_notify_at、reply_notify_error
    return json_build_object('ok', true, 'sent', false, 'reason', 'test_mode', 'test_mode', true, 'bound', v_bound);
  end if;

  if not v_bound then
    update public.toolbox_feedback
       set reply_notify_status = 'not_bound', reply_notify_at = now(), reply_notify_error = null
     where id = p_id
    returning reply_notify_at into v_notify_at;
    return json_build_object('ok', true, 'sent', false, 'reason', 'not_bound', 'bound', false,
      'replyNotifyStatus', 'not_bound', 'replyNotifyAt', v_notify_at, 'replyNotifyError', null);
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
    v_push := null;
    v_err := sqlerrm;
  end;

  if v_err is null and coalesce((v_push->>'recipients')::int, 0) > 0 then
    update public.toolbox_feedback
       set reply_notify_status = 'sent', reply_notify_at = now(), reply_notify_error = null
     where id = p_id
    returning reply_notify_at into v_notify_at;
    return json_build_object('ok', true, 'sent', true, 'bound', true, 'recipients', (v_push->>'recipients')::int,
      'replyNotifyStatus', 'sent', 'replyNotifyAt', v_notify_at, 'replyNotifyError', null);
  end if;

  v_err := left(coalesce(v_err, nullif(v_push->>'error', ''), '推播失敗'), 200);
  update public.toolbox_feedback
     set reply_notify_status = 'failed', reply_notify_at = now(), reply_notify_error = v_err
   where id = p_id
  returning reply_notify_at into v_notify_at;
  return json_build_object('ok', true, 'sent', false, 'reason', 'push_failed', 'bound', true, 'error', v_err,
    'replyNotifyStatus', 'failed', 'replyNotifyAt', v_notify_at, 'replyNotifyError', v_err);
end;
$function$;

-- ---------- 權限（與現行相同） ----------
revoke all on function public.toolbox_feedback_admin_list(text, integer) from public;
revoke all on function public.toolbox_feedback_admin_update(text, bigint, text, text) from public;
revoke all on function public.toolbox_feedback_admin_notify_reply(text, bigint, boolean) from public;
grant execute on function public.toolbox_feedback_admin_list(text, integer) to anon, authenticated;
grant execute on function public.toolbox_feedback_admin_update(text, bigint, text, text) to anon, authenticated;
grant execute on function public.toolbox_feedback_admin_notify_reply(text, bigint, boolean) to anon, authenticated;

commit;

notify pgrst, 'reload schema';
