-- T-273 行政專區「星鴻註銷物件申請」：退回補正（待套用草稿）
-- 為倢 2026-12-30 09:24 確認；09:56 續：退回權限開放現有三位審核人（邱奕棋、黃怡婷、簡為倢，在職帳號），
-- 退回時 LINE 通知送件人（開關 return_line_enabled，本檔預設 false；開啟見 README）。
-- 本檔＝新鮮套用用的完整版（已含第二輪內容）。線上已套用第一輪者，請改用增量檔（README「第二輪」）。
--
-- 只「新增」：2 張資料表＋1 張設定表＋4 個新函式＋1 列設定。
-- 不修改、不取代任何現有函式／欄位／CHECK 約束／狀態值；object_cancel_requests.status 仍只有 pending／done／rejected。
-- 「已退回補正」＝ object_cancel_requests.status = 'pending' 且 object_cancel_returns.is_returned = true。
-- 可重複執行（create table if not exists；新函式在本次之前不存在，以 create or replace 只是方便重跑草稿）。

begin;

-- 防呆：本草稿只新增函式；若線上已有同名函式（代表有人先建過），停止執行，避免覆蓋。
do $$
declare v_name text;
begin
  if exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'object_cancel_returns') then
    return; -- 重跑本草稿：表已存在，函式也是本草稿建立的，允許覆蓋
  end if;
  foreach v_name in array array['object_cancel_can_return', 'object_cancel_return', 'object_cancel_resubmit', 'object_cancel_return_info'] loop
    if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = v_name) then
      raise exception 'T-273：函式 public.% 已存在，停止套用（不可取代既有函式）', v_name;
    end if;
  end loop;
end $$;

-- ---------- 1) 退回狀態（每筆申請一列） ----------
create table if not exists public.object_cancel_returns (
  request_id bigint primary key references public.object_cancel_requests(id) on delete cascade,
  is_returned boolean not null default false,       -- 目前是否處於退回補正中
  reason text not null default '',                  -- 最近一次退回原因（重送後保留供參考）
  returned_by uuid,
  returned_by_name text not null default '',
  returned_at timestamptz,
  return_count int not null default 0,
  resubmitted_at timestamptz,
  line_at timestamptz,                              -- 退回 LINE 通知送件人時間（開關打開才會有）
  line_error text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.object_cancel_returns enable row level security;
revoke all on public.object_cancel_returns from anon, authenticated;

-- ---------- 1b) 歷史（每次退回／重送一列） ----------
create table if not exists public.object_cancel_return_log (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.object_cancel_requests(id) on delete cascade,
  action text not null check (action in ('return', 'resubmit', 'auto_clear')),
  reason text not null default '',
  actor uuid,
  actor_name text not null default '',
  before_data jsonb,                                -- 重送前的申請欄位（只在 resubmit 記）
  created_at timestamptz not null default now()
);
create index if not exists object_cancel_return_log_req_idx on public.object_cancel_return_log (request_id, created_at desc);
alter table public.object_cancel_return_log enable row level security;
revoke all on public.object_cancel_return_log from anon, authenticated;

-- ---------- 2) 設定（LINE 開關，預設關） ----------
create table if not exists public.object_cancel_return_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz default now()
);
alter table public.object_cancel_return_settings enable row level security;
revoke all on public.object_cancel_return_settings from anon, authenticated;
insert into public.object_cancel_return_settings (key, value) values ('return_line_enabled', 'false')
on conflict (key) do nothing;

-- ---------- 3) 函式 ----------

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

-- 申請人修改後重新送出：只有原送件人、且目前處於退回補正中。驗證規則與 object_cancel_submit 完全相同。
create or replace function public.object_cancel_resubmit(p_token text, p_id bigint, p_data jsonb)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid; v_acc public.toolbox_accounts%rowtype; v_row public.object_cancel_requests%rowtype;
  v_ret public.object_cancel_returns%rowtype;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_start date; v_end date; k text;
  v_note text;
  v_note_len int;
  v_max date := (current_date + interval '5 years')::date;
  v_before jsonb;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_acc from public.toolbox_accounts where id = v_uid;

  select * into v_row from public.object_cancel_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆申請'); end if;
  if v_row.user_id is distinct from v_uid then return json_build_object('ok', false, 'error', '只有原送件人可以修改重送'); end if;
  select * into v_ret from public.object_cancel_returns where request_id = p_id for update;
  if not found or not v_ret.is_returned or v_row.status <> 'pending' then
    return json_build_object('ok', false, 'error', '這筆申請目前不是退回補正中，無法重新送出');
  end if;

  -- ↓↓ 以下欄位驗證與 object_cancel_submit（線上現行版）逐條相同 ↓↓
  foreach k in array array['dept', 'applicant', 'agentName', 'region', 'objectType', 'contractStatus',
    'leaseStart', 'leaseEnd', 'address', 'note', 'takerCompany', 'takerAgent'] loop
    if nullif(trim(coalesce(d ->> k, '')), '') is null then
      return json_build_object('ok', false, 'error', '還有欄位沒填');
    end if;
  end loop;

  if d ->> 'dept' not in ('北一處', '北二處', '北三處', '北四處', '北五處', '桃一處', '宜一處', '基一處', '彰一處', '投一處',
    '竹一處', '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '嘉一處', '南一處', '南二處', '高一處', '高二處', '租賃管理部') then
    return json_build_object('ok', false, 'error', '申請處所不正確');
  end if;
  if d ->> 'region' not in ('新北市', '臺北市', '桃園市', '宜蘭縣', '基隆市', '臺中市', '新竹市', '新竹縣', '彰化縣',
    '南投縣', '嘉義市', '嘉義縣', '臺南市', '高雄市') then
    return json_build_object('ok', false, 'error', '物件所在區域不正確');
  end if;
  if d ->> 'objectType' not in ('代管物件', '包租物件') then
    return json_build_object('ok', false, 'error', '物件型態不正確');
  end if;

  begin
    v_start := (d ->> 'leaseStart')::date;
    v_end := (d ->> 'leaseEnd')::date;
  exception when others then
    return json_build_object('ok', false, 'error', '日期格式不正確');
  end;

  if v_start < date '2010-01-01' or v_end < date '2010-01-01' then
    return json_build_object('ok', false, 'error', '租約日期不合理（不可早於 2010/01/01），請改填實際租約起迄日');
  end if;
  if v_start > v_max or v_end > v_max then
    return json_build_object('ok', false, 'error', '租約日期不合理（日期過遠），請再確認');
  end if;
  if v_end < v_start then
    return json_build_object('ok', false, 'error', '租約到期日不能早於租約開始日期');
  end if;
  if v_end > (v_start + interval '20 years')::date then
    return json_build_object('ok', false, 'error', '租期超過 20 年，請再確認起迄日是否填錯');
  end if;

  v_note := trim(d ->> 'note');
  v_note_len := char_length(regexp_replace(v_note, '\s', '', 'g'));
  if v_note_len < 100 then
    return json_build_object('ok', false, 'error', format('業務備註至少要 100 字（目前 %s 字）', v_note_len));
  end if;
  if v_note !~ '關懷|挽留|慰留|協調|溝通|勸說|無法挽留|未挽留|沒挽留|沒有挽留|有挽留|未能挽留|無法協調' then
    return json_build_object('ok', false, 'error', '業務備註必須寫到「有無關懷或挽留」（含無法挽留）');
  end if;
  -- ↑↑ 驗證結束 ↑↑

  v_before := jsonb_build_object('dept', v_row.dept, 'applicant', v_row.applicant, 'agentName', v_row.agent_name,
    'region', v_row.region, 'objectType', v_row.object_type, 'contractStatus', v_row.contract_status,
    'leaseStart', v_row.lease_start, 'leaseEnd', v_row.lease_end, 'address', v_row.address, 'note', v_row.note,
    'takerCompany', v_row.taker_company, 'takerAgent', v_row.taker_agent);

  -- 只更新申請欄位；不動 user_id、created_at、status（維持 pending）、審核相關欄位
  update public.object_cancel_requests set
    dept = d ->> 'dept',
    applicant = left(trim(d ->> 'applicant'), 50),
    agent_name = left(trim(d ->> 'agentName'), 50),
    region = d ->> 'region',
    object_type = d ->> 'objectType',
    contract_status = left(trim(d ->> 'contractStatus'), 200),
    lease_start = v_start,
    lease_end = v_end,
    address = left(trim(d ->> 'address'), 200),
    note = left(v_note, 2000),
    taker_company = left(trim(d ->> 'takerCompany'), 100),
    taker_agent = left(trim(d ->> 'takerAgent'), 50)
  where id = p_id
  returning * into v_row;

  -- 退回結束；reason／returned_by_name／returned_at 保留供參考
  update public.object_cancel_returns set is_returned = false, resubmitted_at = now(), updated_at = now()
  where request_id = p_id
  returning * into v_ret;
  insert into public.object_cancel_return_log (request_id, action, reason, actor, actor_name, before_data)
  values (p_id, 'resubmit', '', v_uid, coalesce(nullif(v_acc.name, ''), v_acc.username, ''), v_before);

  return json_build_object('ok', true, 'id', v_row.id, 'status', v_row.status, 'resubmittedAt', v_ret.resubmitted_at);
end; $$;

-- 列表補充資訊：登入即可。只回有退回紀錄的申請。
-- 自我修正：若退回中的申請已被（舊前端／後台）審核成 done／rejected，退回已無意義，順手把 is_returned 清掉並記 log，
-- 避免日後「撤銷決定」回到 pending 時又被誤認為退回中。
create or replace function public.object_cancel_return_info(p_token text)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid; v_enabled boolean;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;

  with cleared as (
    update public.object_cancel_returns t set is_returned = false, updated_at = now()
    from public.object_cancel_requests r
    where r.id = t.request_id and t.is_returned and r.status <> 'pending'
    returning t.request_id
  )
  insert into public.object_cancel_return_log (request_id, action, reason)
  select request_id, 'auto_clear', '申請已審核，退回補正自動結束' from cleared;

  select coalesce(value, '') = 'true' into v_enabled from public.object_cancel_return_settings where key = 'return_line_enabled';

  return json_build_object('ok', true,
    'canReturn', public.object_cancel_can_return(v_uid),
    'lineEnabled', coalesce(v_enabled, false),
    'items', (select coalesce(json_agg(json_build_object(
        'id', t.request_id,
        'isReturned', t.is_returned and r.status = 'pending',
        'reason', t.reason,
        'returnedByName', t.returned_by_name,
        'returnedAt', t.returned_at,
        'returnCount', t.return_count,
        'resubmittedAt', t.resubmitted_at,
        'mine', r.user_id = v_uid
      ) order by t.request_id desc), '[]'::json)
      from public.object_cancel_returns t
      join public.object_cancel_requests r on r.id = t.request_id));
end; $$;

-- ACL：比照 object_cancel_decide（{=X, postgres=X, anon=X, authenticated=X, service_role=X}）
revoke all on function public.object_cancel_can_return(uuid) from public;
revoke all on function public.object_cancel_return(text, bigint, text) from public;
revoke all on function public.object_cancel_resubmit(text, bigint, jsonb) from public;
revoke all on function public.object_cancel_return_info(text) from public;
grant execute on function public.object_cancel_can_return(uuid) to anon, authenticated, service_role;
grant execute on function public.object_cancel_return(text, bigint, text) to anon, authenticated, service_role;
grant execute on function public.object_cancel_resubmit(text, bigint, jsonb) to anon, authenticated, service_role;
grant execute on function public.object_cancel_return_info(text) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
