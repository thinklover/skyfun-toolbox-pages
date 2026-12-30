-- T-273 續（第二輪）星鴻註銷物件申請：退回補正「增量」遷移
-- 為倢 2026-12-30 09:56 決定：退回權限開放現有三位審核人（邱奕棋、黃怡婷、簡為倢，只限 active 帳號）；
-- 退回時 LINE 通知送件人（沿用 object_cancel_notify_decision 的 line_settings＋line_bindings＋net.http_post 機制）。
--
-- 前提：第一輪（/workspace/t273/apply.sql）已套用在線上。
-- 只 create or replace T-273 第一輪自己新增的 2 個函式：
--   public.object_cancel_can_return(uuid)、public.object_cancel_return(text, bigint, text)
-- 不動：object_cancel_resubmit、object_cancel_return_info（內容不變）、三張 object_cancel_return* 表的結構與資料、
--       return_line_enabled 開關值（維持目前值，第一輪預設 'false'；開啟請另外執行 enable-line.sql），
--       以及所有原有函式／觸發器／欄位（object_cancel_can_decide 只被呼叫，不修改）。
-- 簽章、回傳型別、security definer、search_path 與第一輪相同；create or replace 會保留既有 ACL，
-- 檔尾仍重下一次與第一輪相同的 revoke／grant（結果不變）。
-- 函式內容與 repo supabase/pending-t273-cancel-return/apply.sql 逐字相同（測試會比對）。
-- 回復：rollback-round2.sql。

begin;

-- 防呆：第一輪必須已套用；object_cancel_can_decide 必須存在且仍含三位審核人
do $$
declare v_def text; v_id text;
begin
  if to_regclass('public.object_cancel_returns') is null
     or to_regclass('public.object_cancel_return_log') is null
     or to_regclass('public.object_cancel_return_settings') is null then
    raise exception 'T-273 第二輪：找不到第一輪的 object_cancel_return* 資料表，請先套用第一輪 apply.sql';
  end if;
  if to_regprocedure('public.object_cancel_can_return(uuid)') is null
     or to_regprocedure('public.object_cancel_return(text, bigint, text)') is null then
    raise exception 'T-273 第二輪：找不到第一輪的 object_cancel_can_return／object_cancel_return，請先套用第一輪 apply.sql';
  end if;
  if to_regprocedure('public.object_cancel_can_decide(uuid)') is null then
    raise exception 'T-273 第二輪：找不到 public.object_cancel_can_decide(uuid)，停止套用';
  end if;
  v_def := pg_get_functiondef('public.object_cancel_can_decide(uuid)'::regprocedure);
  foreach v_id in array array['4fcc3bee-a9ec-4781-a5db-d3048e2a4559', 'b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69', '5b1090c3-3404-4d11-8dec-c4c253e94e5c'] loop
    if position(v_id in v_def) = 0 then
      raise exception 'T-273 第二輪：object_cancel_can_decide 不含審核人 %，與預期不符，停止套用', v_id;
    end if;
  end loop;
end $$;

-- 退回權限（T-273 續，為倢 2026-12-30 09:56）：現有三位審核人 邱奕棋、黃怡婷、簡為倢，且帳號 status = 'active'。
-- 雙重限制：本函式自己的三人帳號 id 清單 AND 既有 object_cancel_can_decide（只呼叫、不修改）。
-- 日後 object_cancel_can_decide 若加人，不會自動取得退回權限；若移除人，退回權限一起拿掉。
create or replace function public.object_cancel_can_return(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.status = 'active'
      and a.id in (
        '4fcc3bee-a9ec-4781-a5db-d3048e2a4559'::uuid,  -- 邱奕棋
        'b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69'::uuid,  -- 黃怡婷
        '5b1090c3-3404-4d11-8dec-c4c253e94e5c'::uuid   -- 簡為倢（在職帳號）
      )
  ) and coalesce(public.object_cancel_can_decide(p_uid), false);
$$;

-- 退回補正：未審核且目前不是退回中 → 退回；原因必填（最多 1000 字）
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
  if not public.object_cancel_can_return(v_uid) then return json_build_object('ok', false, 'error', '只有邱奕棋、黃怡婷、簡為倢可以退回補正'); end if;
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

  -- LINE 通知送件人：只有設定 return_line_enabled = 'true' 才發；預設 false 完全不呼叫 net.http_post。
  -- 機制與「不同意解編」通知送件人相同（object_cancel_notify_decision）：line_settings.channel_access_token
  -- ＋送件人（object_cancel_requests.user_id）的 line_bindings ＋ net.http_post 到 LINE multicast。
  select coalesce(value, '') = 'true' into v_enabled from public.object_cancel_return_settings where key = 'return_line_enabled';
  if coalesce(v_enabled, false) then
    select value into v_token from public.line_settings where key = 'channel_access_token';
    select array_agg(distinct b.line_user_id) into v_to
    from public.line_bindings b where b.user_id = v_row.user_id and coalesce(b.line_user_id, '') <> '';
    if coalesce(v_token, '') = '' then v_err := 'LINE 尚未設定';
    elsif v_to is null then v_err := '送件人尚未綁定 LINE';
    end if;
    if v_err = '' then
      v_msg := format(E'↩️ 星鴻註銷物件申請：已退回補正\n%s 您好：\n您 %s 送出的註銷申請已被退回，請依退回原因修改後重新送出。\n\n📍 %s\n申請：%s・%s\n退回原因：%s\n退回人：%s（%s）\n\n請到工具箱「行政專區 → 星鴻註銷物件申請」打開這筆申請，按「✏️ 修改並重新送出」；重新送出後會回到「未審核」再審核。',
        coalesce(nullif(v_row.user_name, ''), v_row.username, ''),
        to_char(v_row.created_at at time zone 'Asia/Taipei', 'FMMM/FMDD'),
        coalesce(v_row.address, ''), coalesce(v_row.dept, ''), coalesce(v_row.applicant, ''),
        v_reason, coalesce(nullif(v_name, ''), '—'),
        to_char(v_ret.returned_at at time zone 'Asia/Taipei', 'FMMM/FMDD HH24:MI'));
      -- LINE 發送失敗不影響退回本身（退回紀錄照樣寫入），只記在 line_error
      begin
        perform net.http_post(
          url := 'https://api.line.me/v2/bot/message/multicast',
          body := jsonb_build_object('to', to_jsonb(v_to), 'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(v_msg, 4900)))),
          headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'));
        v_sent := coalesce(array_length(v_to, 1), 0);
      exception when others then
        v_err := 'LINE 發送失敗';
      end;
    end if;
    update public.object_cancel_returns
    set line_at = case when v_err = '' then now() else null end, line_error = v_err
    where request_id = p_id;
  end if;

  return json_build_object('ok', true, 'id', p_id, 'returnedAt', v_ret.returned_at, 'returnedByName', v_ret.returned_by_name,
    'returnCount', v_ret.return_count, 'lineEnabled', coalesce(v_enabled, false), 'lineRecipients', v_sent, 'lineError', v_err);
end; $$;

-- ACL：與第一輪相同（revoke public；grant anon, authenticated, service_role）。create or replace 本來就保留 ACL，這裡再下一次確保一致。
revoke all on function public.object_cancel_can_return(uuid) from public;
revoke all on function public.object_cancel_return(text, bigint, text) from public;
grant execute on function public.object_cancel_can_return(uuid) to anon, authenticated, service_role;
grant execute on function public.object_cancel_return(text, bigint, text) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- 套用後檢查（唯讀）：
-- select pg_get_functiondef('public.object_cancel_can_return(uuid)'::regprocedure);
-- select proname, proacl from pg_proc where proname in ('object_cancel_can_return', 'object_cancel_return');
-- select key, value from public.object_cancel_return_settings;   -- return_line_enabled 仍是 false（尚未開 LINE）
