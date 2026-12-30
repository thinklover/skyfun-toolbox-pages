-- T-273 續（第二輪）回復：還原到第一輪的函式定義，並關閉退回 LINE 通知
-- 函式內容取自線上第一輪版本（/workspace/t273/round2/live-functions-before.sql，與 /workspace/t273/apply.sql 相同）：
--   object_cancel_can_return：只有邱奕棋（在職）
--   object_cancel_return：錯誤訊息「只有邱奕棋可以退回補正」、第一輪 LINE 訊息
-- 不刪資料：object_cancel_returns／object_cancel_return_log 的紀錄保留（黃怡婷、簡為倢已退回的件照樣是退回中，申請人仍可修改重送）。
-- 不動 object_cancel_resubmit、object_cancel_return_info（第二輪沒改）與任何原有函式／觸發器／欄位。

begin;

-- 1) 關閉 LINE 開關
update public.object_cancel_return_settings set value = 'false', updated_at = now() where key = 'return_line_enabled';

-- 2) 還原第一輪函式定義
create or replace function public.object_cancel_can_return(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.id = '4fcc3bee-a9ec-4781-a5db-d3048e2a4559'::uuid
      and a.status = 'active'
  );
$$;

create or replace function public.object_cancel_return(p_token text, p_id bigint, p_reason text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid; v_acc public.toolbox_accounts%rowtype; v_row public.object_cancel_requests%rowtype;
  v_ret public.object_cancel_returns%rowtype;
  v_reason text; v_name text;
  v_enabled boolean; v_token text; v_to text[]; v_msg text; v_err text := ''; v_sent int := 0;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  if not public.object_cancel_can_return(v_uid) then return json_build_object('ok', false, 'error', '只有邱奕棋可以退回補正'); end if;
  v_reason := trim(coalesce(p_reason, ''));
  if v_reason = '' then return json_build_object('ok', false, 'error', '請填寫退回原因'); end if;
  if char_length(v_reason) > 1000 then return json_build_object('ok', false, 'error', '退回原因最多 1000 字'); end if;

  select * into v_row from public.object_cancel_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆申請'); end if;
  if v_row.status <> 'pending' then return json_build_object('ok', false, 'error', '只有未審核的申請可以退回補正'); end if;
  select * into v_ret from public.object_cancel_returns where request_id = p_id for update;
  if found and v_ret.is_returned then return json_build_object('ok', false, 'error', '這筆申請已經退回補正，待申請人修改重送'); end if;

  select * into v_acc from public.toolbox_accounts where id = v_uid;
  v_name := coalesce(nullif(v_acc.name, ''), v_acc.username, '');

  insert into public.object_cancel_returns as t (request_id, is_returned, reason, returned_by, returned_by_name, returned_at, return_count, line_at, line_error, updated_at)
  values (p_id, true, v_reason, v_uid, v_name, now(), 1, null, '', now())
  on conflict (request_id) do update set
    is_returned = true, reason = excluded.reason, returned_by = excluded.returned_by,
    returned_by_name = excluded.returned_by_name, returned_at = excluded.returned_at,
    return_count = t.return_count + 1, line_at = null, line_error = '', updated_at = now()
  returning * into v_ret;
  insert into public.object_cancel_return_log (request_id, action, reason, actor, actor_name)
  values (p_id, 'return', v_reason, v_uid, v_name);

  -- LINE 通知送件人：只有設定 return_line_enabled = 'true' 才發；預設 false 完全不呼叫 net.http_post
  select coalesce(value, '') = 'true' into v_enabled from public.object_cancel_return_settings where key = 'return_line_enabled';
  if coalesce(v_enabled, false) then
    select value into v_token from public.line_settings where key = 'channel_access_token';
    select array_agg(distinct b.line_user_id) into v_to
    from public.line_bindings b where b.user_id = v_row.user_id and coalesce(b.line_user_id, '') <> '';
    if coalesce(v_token, '') = '' then v_err := 'LINE 尚未設定';
    elsif v_to is null then v_err := '送件人尚未綁定 LINE';
    end if;
    if v_err = '' then
      v_msg := format(E'↩️ 星鴻註銷物件申請：已退回，請修改後重新送出\n%s 您好：\n您 %s 送出的註銷申請已退回補正。\n\n📍 %s\n申請：%s・%s\n退回原因：%s\n退回人：%s（%s）\n\n請到工具箱「行政專區 → 星鴻註銷物件申請」打開這筆申請，按「修改並重新送出」。',
        coalesce(nullif(v_row.user_name, ''), v_row.username),
        to_char(v_row.created_at at time zone 'Asia/Taipei', 'FMMM/FMDD'),
        v_row.address, v_row.dept, v_row.applicant,
        v_reason, coalesce(nullif(v_name, ''), '—'),
        to_char(v_ret.returned_at at time zone 'Asia/Taipei', 'FMMM/FMDD HH24:MI'));
      perform net.http_post(
        url := 'https://api.line.me/v2/bot/message/multicast',
        body := jsonb_build_object('to', to_jsonb(v_to), 'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(v_msg, 4900)))),
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'));
      v_sent := array_length(v_to, 1);
    end if;
    update public.object_cancel_returns
    set line_at = case when v_err = '' then now() else null end, line_error = v_err
    where request_id = p_id;
  end if;

  return json_build_object('ok', true, 'id', p_id, 'returnedAt', v_ret.returned_at, 'returnedByName', v_ret.returned_by_name,
    'returnCount', v_ret.return_count, 'lineEnabled', coalesce(v_enabled, false), 'lineRecipients', v_sent, 'lineError', v_err);
end; $$;

-- 3) ACL：與第一輪相同
revoke all on function public.object_cancel_can_return(uuid) from public;
revoke all on function public.object_cancel_return(text, bigint, text) from public;
grant execute on function public.object_cancel_can_return(uuid) to anon, authenticated, service_role;
grant execute on function public.object_cancel_return(text, bigint, text) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- 檢查（唯讀）：
-- select key, value from public.object_cancel_return_settings;   -- return_line_enabled = false
-- select pg_get_functiondef('public.object_cancel_can_return(uuid)'::regprocedure);   -- 只有 4fcc3bee…（邱奕棋）
