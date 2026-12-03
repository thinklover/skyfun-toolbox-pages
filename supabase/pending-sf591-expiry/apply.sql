-- 591 刊登到期日 + 到期前 LINE 通知處經理（待為倢核准後才套用；套用前請先讀 README.md）
-- 專案：xpbownhiedurytlyqszu（測試站與正式站共用）。
-- 前提：pending-sf591-admin-delete 已套用（sf591_listing_logs_deleted、sf591_listing_admin_delete 已存在）。
-- 不會發 LINE：預設「測試模式」，所有通知只發給為倢（F131150102），訊息註明「原本應通知：XX」。
-- 不會編造到期日：既有 12/1 那筆（591 22437514）套用後仍是「尚未取得」，要由為倢在工具箱補。

begin;

-- ───────────────────────── 1. 欄位 ─────────────────────────
alter table public.sf591_listing_logs
  add column if not exists expires_on date,
  add column if not exists plan_days int,
  add column if not exists plan_name text not null default '',
  add column if not exists expiry_source text not null default '',   -- ext＝擴充讀取、manual＝手動填寫、空＝尚未取得
  add column if not exists expiry_set_at timestamptz;

-- 刪除備份表要有同樣欄位（刪除函數會整列備份）
alter table if exists public.sf591_listing_logs_deleted
  add column if not exists expires_on date,
  add column if not exists plan_days int,
  add column if not exists plan_name text not null default '',
  add column if not exists expiry_source text not null default '',
  add column if not exists expiry_set_at timestamptz;

create index if not exists sf591_listing_logs_expiry_idx
  on public.sf591_listing_logs (expires_on) where status = 'published' and expires_on is not null;

-- 刪除函數原本用 l.* 整列複製；加欄位後順序會對不上，改成明確欄位
create or replace function public.sf591_listing_admin_delete(p_secret text, p_ids bigint[])
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then
    return json_build_object('ok', false, 'error', '沒有要刪除的紀錄');
  end if;
  if array_length(p_ids, 1) > 200 then
    return json_build_object('ok', false, 'error', '一次最多刪除 200 筆');
  end if;
  insert into public.sf591_listing_logs_deleted (
    id, user_id, username, user_name, team, poster_name, address, region, rent, title, kind, session_id,
    status, listing_id, listing_url, error_msg, admin_note, started_at, confirmed_at, finished_at,
    created_at, updated_at, expires_on, plan_days, plan_name, expiry_source, expiry_set_at, deleted_at
  )
  select
    l.id, l.user_id, l.username, l.user_name, l.team, l.poster_name, l.address, l.region, l.rent, l.title, l.kind, l.session_id,
    l.status, l.listing_id, l.listing_url, l.error_msg, l.admin_note, l.started_at, l.confirmed_at, l.finished_at,
    l.created_at, l.updated_at, l.expires_on, l.plan_days, l.plan_name, l.expiry_source, l.expiry_set_at, now()
  from public.sf591_listing_logs l where l.id = any(p_ids);
  delete from public.sf591_listing_logs where id = any(p_ids);
  get diagnostics v_n = row_count;
  return json_build_object('ok', true, 'deleted', v_n);
end; $$;

-- ───────────────────────── 2. 設定與通知紀錄 ─────────────────────────
create table if not exists public.sf591_expiry_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.sf591_expiry_settings enable row level security;   -- 無 policy＝前端讀不到
revoke all on public.sf591_expiry_settings from public, anon, authenticated;

insert into public.sf591_expiry_settings (key, value) values
  ('enabled', 'on'),                              -- on／off：off 時排程什麼都不做
  ('test_mode', 'on'),                            -- on＝只發給為倢（預設）；off＝才發給真正的處經理
  ('test_recipient_username', 'F131150102'),      -- 測試模式與「找不到處經理／未綁 LINE」彙總的收件人（簡為倢）
  ('lead_days', '3')                              -- 到期前幾天內開始通知（另外到期當天再通知一次）
on conflict (key) do nothing;

create table if not exists public.sf591_expiry_notice_log (
  id bigserial primary key,
  listing_log_id bigint not null,
  kind text not null check (kind in ('pre', 'due')),    -- pre＝到期前提醒、due＝到期當天
  expires_on date not null,
  mode text not null check (mode in ('test', 'live')),
  sent_at timestamptz not null default now(),
  days_left int,
  recipients text not null default '',                  -- 實際收到的人
  intended text not null default '',                    -- 原本應通知的處經理
  gap text not null default '',                         -- 找不到處經理／未綁 LINE 的說明
  error text not null default '',
  unique (listing_log_id, kind, expires_on, mode)       -- 防重複：同一筆、同一種提醒、同一到期日、同一模式只發一次
);
alter table public.sf591_expiry_notice_log enable row level security;
revoke all on public.sf591_expiry_notice_log from public, anon, authenticated;

-- ───────────────────────── 3. 前端 RPC ─────────────────────────
-- 我的上架紀錄：多回到期日欄位（其餘不變）
create or replace function public.sf591_listing_my(p_token text, p_limit integer default 30)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  return json_build_object('ok', true, 'items', coalesce((select json_agg(row_to_json(x)) from (
    select id, poster_name as "posterName", address, region, rent, title, kind,
      status, listing_id as "listingId", listing_url as "listingUrl",
      error_msg as "errorMsg", admin_note as "adminNote",
      started_at as "startedAt", confirmed_at as "confirmedAt",
      finished_at as "finishedAt", created_at as "createdAt",
      expires_on as "expiresOn", plan_days as "planDays", plan_name as "planName",
      expiry_source as "expirySource"
    from public.sf591_listing_logs
    where user_id = v_uid
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 30), 100))
  ) x), '[]'::json));
end; $$;

-- 後台列表：多回到期日欄位（其餘不變）
create or replace function public.sf591_listing_admin_list(
  p_secret text, p_query text default '', p_status text default '', p_region text default '',
  p_from date default null, p_to date default null, p_limit integer default 500)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_q text := trim(coalesce(p_query, ''));
  v_s text := trim(coalesce(p_status, ''));
  v_r text := trim(coalesce(p_region, ''));
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  if v_s <> '' and v_s not in ('started', 'awaiting_confirm', 'published', 'failed', 'abandoned', 'needs_review') then
    return json_build_object('ok', false, 'error', '狀態不正確');
  end if;

  return json_build_object(
    'ok', true,
    'counts', (select json_build_object(
      'all', count(*),
      'started', count(*) filter (where status = 'started'),
      'awaiting_confirm', count(*) filter (where status = 'awaiting_confirm'),
      'published', count(*) filter (where status = 'published'),
      'failed', count(*) filter (where status = 'failed'),
      'abandoned', count(*) filter (where status = 'abandoned'),
      'needs_review', count(*) filter (where status = 'needs_review')
    ) from public.sf591_listing_logs
      where (p_from is null or created_at::date >= p_from)
        and (p_to is null or created_at::date <= p_to)),
    'items', coalesce((select json_agg(row_to_json(x)) from (
      select id, username, user_name as "userName", team, poster_name as "posterName",
        address, region, rent, title, kind, session_id as "sessionId",
        status, listing_id as "listingId", listing_url as "listingUrl",
        error_msg as "errorMsg", admin_note as "adminNote",
        started_at as "startedAt", confirmed_at as "confirmedAt",
        finished_at as "finishedAt", created_at as "createdAt", updated_at as "updatedAt",
        expires_on as "expiresOn", plan_days as "planDays", plan_name as "planName",
        expiry_source as "expirySource"
      from public.sf591_listing_logs
      where (v_s = '' or status = v_s)
        and (v_r = '' or region = v_r)
        and (p_from is null or created_at::date >= p_from)
        and (p_to is null or created_at::date <= p_to)
        and (v_q = '' or address ilike '%' || v_q || '%'
          or poster_name ilike '%' || v_q || '%'
          or user_name ilike '%' || v_q || '%'
          or username ilike '%' || v_q || '%'
          or team ilike '%' || v_q || '%'
          or title ilike '%' || v_q || '%'
          or listing_id ilike '%' || v_q || '%')
      order by created_at desc
      limit greatest(1, least(coalesce(p_limit, 500), 2000))
    ) x), '[]'::json)
  );
end; $$;

-- 寫入／清除自己的刊登到期日（擴充回傳 source=ext；工具箱手動補 source=manual）
-- p_data：listingId（核對用）、expiresOn（YYYY-MM-DD）、planDays（1～365）、planName、source、clear
-- 只填天數：到期日＝刊登完成日（台北）＋天數。手動填的不會被擴充覆蓋。
create or replace function public.sf591_listing_set_expiry(p_token text, p_id bigint, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_row public.sf591_listing_logs%rowtype;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_source text := case when d ->> 'source' = 'manual' then 'manual' else 'ext' end;
  v_lid text := nullif(trim(coalesce(d ->> 'listingId', '')), '');
  v_date date;
  v_days int;
  v_name text := left(trim(coalesce(d ->> 'planName', '')), 30);
  v_base date;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;

  select * into v_row from public.sf591_listing_logs where id = p_id and user_id = v_uid;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆紀錄'); end if;

  if coalesce(d ->> 'clear', '') in ('true', 't', '1') then
    if v_source <> 'manual' then return json_build_object('ok', false, 'error', '只有手動操作可以清除'); end if;
    update public.sf591_listing_logs set
      expires_on = null, plan_days = null, plan_name = '', expiry_source = '', expiry_set_at = null, updated_at = now()
    where id = p_id;
    return json_build_object('ok', true, 'id', p_id, 'cleared', true);
  end if;

  if v_row.status <> 'published' and nullif(v_row.listing_id, '') is null then
    return json_build_object('ok', false, 'error', '這筆還沒刊登成功，不能填到期日');
  end if;
  if v_lid is not null and nullif(v_row.listing_id, '') is not null and v_lid <> v_row.listing_id then
    return json_build_object('ok', false, 'error', '物件編號與紀錄不符');
  end if;
  if v_source = 'ext' and v_row.expiry_source = 'manual' then
    return json_build_object('ok', true, 'id', p_id, 'skipped', true, 'reason', '已有手動填寫的到期日');
  end if;

  begin
    v_date := nullif(trim(coalesce(d ->> 'expiresOn', '')), '')::date;
  exception when others then
    return json_build_object('ok', false, 'error', '到期日格式不正確');
  end;
  begin
    v_days := nullif(trim(coalesce(d ->> 'planDays', '')), '')::int;
  exception when others then
    return json_build_object('ok', false, 'error', '刊登天數格式不正確');
  end;
  if coalesce(v_days, 0) = 0 then v_days := null; end if;
  if v_days is not null and (v_days < 1 or v_days > 365) then
    return json_build_object('ok', false, 'error', '刊登天數請填 1～365');
  end if;
  if v_date is null and v_days is null then
    return json_build_object('ok', false, 'error', '請填到期日或刊登天數');
  end if;

  v_base := (coalesce(v_row.finished_at, v_row.started_at) at time zone 'Asia/Taipei')::date;
  if v_date is null then v_date := v_base + v_days; end if;
  if v_date < v_base - 1 or v_date > v_base + 400 then
    return json_build_object('ok', false, 'error', '到期日不合理（應在刊登日起 400 天內）');
  end if;

  update public.sf591_listing_logs set
    expires_on = v_date,
    plan_days = v_days,
    plan_name = case when v_name <> '' then v_name else plan_name end,
    expiry_source = v_source,
    expiry_set_at = now(),
    updated_at = now()
  where id = p_id;

  return json_build_object('ok', true, 'id', p_id, 'expiresOn', v_date, 'planDays', v_days, 'source', v_source);
end; $$;

revoke all on function public.sf591_listing_set_expiry(text, bigint, jsonb) from public;
grant execute on function public.sf591_listing_set_expiry(text, bigint, jsonb) to anon, authenticated, service_role;

-- ───────────────────────── 4. LINE 通知 ─────────────────────────
-- 依帳號 id 推一則 LINE（星鴻萬能小幫手；與 admin_points_line_push 同一條路，只是用 user_id 避免同名帳號）
create or replace function public.sf591_line_push_uid(p_uid uuid, p_msg text)
returns json
language plpgsql
security definer
set search_path = public
as $$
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
  from public.line_bindings b
  where b.user_id = p_uid and coalesce(b.line_user_id, '') <> '';
  if v_to is null then
    return json_build_object('recipients', 0, 'error', '尚未綁定 LINE');
  end if;
  select net.http_post(
    url := 'https://api.line.me/v2/bot/message/multicast',
    body := jsonb_build_object('to', to_jsonb(v_to), 'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(p_msg, 4900)))),
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json')
  ) into v_req;
  return json_build_object('recipients', array_length(v_to, 1), 'error', '', 'req', v_req);
end; $$;
revoke all on function public.sf591_line_push_uid(uuid, text) from public, anon, authenticated;

-- 一批案件 → 訊息文字（今天到期／即將到期兩段）。p_cases：jsonb 陣列，欄位同 sf591_expiry_remind 內的 items
create or replace function public.sf591_expiry_cases_text(p_cases jsonb, p_limit int default 20)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_out text := '';
  v_sec text;
  v_n int;
  v_total int := 0;
  v_shown int := 0;
  k text;
  r record;
begin
  for k in select unnest(array['due', 'pre']) loop
    v_sec := '';
    v_n := 0;
    for r in
      select * from jsonb_to_recordset(p_cases) as x(
        kind text, expires_on date, left_days int, address text, listing_id text, listing_url text,
        user_name text, poster_name text)
      where x.kind = k
      order by x.expires_on, x.address
    loop
      v_n := v_n + 1;
      v_total := v_total + 1;
      if v_shown < p_limit then
        v_shown := v_shown + 1;
        v_sec := v_sec || format(E'・業務：%s%s\n  地址：%s\n  591 編號：%s\n%s  到期日：%s%s\n',
          coalesce(nullif(r.poster_name, ''), r.user_name, ''),
          case when coalesce(nullif(r.poster_name, ''), '') <> '' and r.poster_name <> coalesce(r.user_name, '')
               then '（上架帳號：' || coalesce(r.user_name, '') || '）' else '' end,
          coalesce(nullif(r.address, ''), '（未填地址）'),
          coalesce(nullif(r.listing_id, ''), '—'),
          case when coalesce(r.listing_id, '') <> '' then '  https://rent.591.com.tw/' || r.listing_id || E'\n' else '' end,
          to_char(r.expires_on, 'YYYY/MM/DD'),
          case when k = 'pre' then '（剩 ' || r.left_days || ' 天）' else '' end);
      end if;
    end loop;
    if v_n > 0 then
      v_out := v_out || case when k = 'due' then '▶ 今天到期（' else '▶ 即將到期（' end || v_n || E' 筆）\n' || v_sec;
    end if;
  end loop;
  if v_total > v_shown then
    v_out := v_out || format(E'…另有 %s 筆未列出，請到工具箱「591 上架後台」查看\n', v_total - v_shown);
  end if;
  return v_out;
end; $$;

-- 主程式：找出要通知的案件 → 通知處經理（測試模式只發給為倢）→ 找不到／未綁 LINE 的彙總給為倢 → 記錄防重複
--   p_dry＝true：只回傳會發什麼，不發 LINE、不寫紀錄。  p_today：測試用，指定「今天」。
--   通知對象：上架人帳號所在處別的「營業處經理」（toolbox_accounts.job_title＝營業處經理、team 同處別）；上架人自己是處經理也通知自己。
--   時機：到期前 lead_days（預設 3）天內第一次通知一次（pre），到期當天再通知一次（due）；已刊登且有到期日才會處理。
create or replace function public.sf591_expiry_remind(p_dry boolean default false, p_today date default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := coalesce(p_today, (now() at time zone 'Asia/Taipei')::date);
  v_enabled boolean := coalesce((select value from public.sf591_expiry_settings where key = 'enabled'), 'on') = 'on';
  v_test boolean := coalesce((select value from public.sf591_expiry_settings where key = 'test_mode'), 'on') <> 'off';
  v_lead int := greatest(0, least(coalesce(nullif((select value from public.sf591_expiry_settings where key = 'lead_days'), '')::int, 3), 14));
  v_owner_user text := coalesce(nullif((select value from public.sf591_expiry_settings where key = 'test_recipient_username'), ''), 'F131150102');
  v_mode text;
  v_owner uuid;
  v_owner_name text;
  v_items jsonb;
  v_groups jsonb := '[]'::jsonb;
  v_ok_ids uuid[] := '{}';
  v_gap_ok boolean := false;
  v_gap_msg text := '';
  v_gap_n int := 0;
  v_gap_push json := null;
  v_chunk text := '';
  v_chunk_ids uuid[] := '{}';
  v_msg text;
  v_block text;
  v_push json;
  v_sent boolean;
  g record;
  c record;
  m record;
  v_recips text;
  v_intended text;
  v_gap text;
  v_ok boolean;
  v_logged int := 0;
begin
  v_mode := case when v_test then 'test' else 'live' end;
  if not v_enabled then
    return json_build_object('ok', true, 'dry', p_dry, 'skipped', 'disabled');
  end if;

  select a.id, trim(coalesce(nullif(a.name, ''), a.username)) into v_owner, v_owner_name
  from public.toolbox_accounts a where a.username = v_owner_user and a.status = 'active' limit 1;
  if v_owner is null and v_test then
    -- 測試模式找不到收件人就什麼都不發（絕不改發別人）
    return json_build_object('ok', false, 'error', '找不到測試收件人帳號（sf591_expiry_settings.test_recipient_username）', 'sent', 0);
  end if;

  -- 1) 要處理的案件 × 該處的營業處經理
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into v_items
  from (
    select l.id as log_id,
           case when l.expires_on = v_today then 'due' else 'pre' end as kind,
           l.expires_on, (l.expires_on - v_today) as left_days,
           l.address, l.listing_id, l.listing_url, l.user_name, l.poster_name, l.team,
           mg.id as mgr_id, mg.name as mgr_name, mg.team as mgr_team, mg.bound as mgr_bound
    from (
      select l0.*, case when trim(coalesce(a0.team, '')) ~ '處$' then trim(a0.team) else trim(coalesce(l0.team, '')) end as eff_team
      from public.sf591_listing_logs l0
      left join public.toolbox_accounts a0 on a0.id = l0.user_id
    ) l
    left join lateral (
      select a.id, trim(coalesce(nullif(a.name, ''), a.username)) as name, trim(a.team) as team,
             exists (select 1 from public.line_bindings b where b.user_id = a.id and coalesce(b.line_user_id, '') <> '') as bound
      from public.toolbox_accounts a
      where a.status = 'active' and trim(coalesce(a.job_title, '')) = '營業處經理'
        and trim(coalesce(a.team, '')) ~ '處$' and trim(a.team) = l.eff_team
    ) mg on true
    where l.status = 'published' and l.expires_on is not null
      and l.expires_on >= v_today and l.expires_on <= v_today + v_lead
      and not exists (
        select 1 from public.sf591_expiry_notice_log n
        where n.listing_log_id = l.id and n.expires_on = l.expires_on and n.mode = v_mode
          and n.kind = case when l.expires_on = v_today then 'due' else 'pre' end)
    order by l.eff_team, l.expires_on, l.id
  ) t;

  if jsonb_array_length(v_items) = 0 then
    return json_build_object('ok', true, 'dry', p_dry, 'mode', v_mode, 'today', v_today, 'cases', 0, 'sent', 0);
  end if;

  -- 2) 通知處經理（有綁 LINE 的）
  if v_test then
    -- 測試模式：全部合併發給為倢，每位處經理一段「原本應通知：XX」，太長會分幾則
    for g in
      select x.mgr_id, x.mgr_name, x.mgr_team
      from jsonb_to_recordset(v_items) as x(mgr_id uuid, mgr_name text, mgr_team text, mgr_bound boolean)
      where x.mgr_id is not null and x.mgr_bound
      group by 1, 2, 3 order by 3, 2
    loop
      v_block := format(E'▌原本應通知：%s（%s）\n', g.mgr_name, g.mgr_team) ||
        public.sf591_expiry_cases_text((
          select jsonb_agg(to_jsonb(y)) from jsonb_to_recordset(v_items) as y(
            log_id bigint, kind text, expires_on date, left_days int, address text, listing_id text, listing_url text,
            user_name text, poster_name text, mgr_id uuid)
          where y.mgr_id = g.mgr_id), 20) || E'\n';
      if v_chunk <> '' and length(v_chunk) + length(v_block) > 4300 then
        if not p_dry then
          v_push := public.sf591_line_push_uid(v_owner, E'【591 刊登到期提醒｜測試模式】\n（只發給你，沒有通知真正的處經理）\n\n' || v_chunk);
          if coalesce((v_push ->> 'recipients')::int, 0) > 0 then v_ok_ids := v_ok_ids || v_chunk_ids; end if;
        end if;
        v_groups := v_groups || jsonb_build_array(jsonb_build_object('to', v_owner_name, 'message', v_chunk, 'push', v_push));
        v_chunk := ''; v_chunk_ids := '{}';
      end if;
      v_chunk := v_chunk || v_block;
      v_chunk_ids := v_chunk_ids || g.mgr_id;
    end loop;
    if v_chunk <> '' then
      v_push := null;
      if not p_dry then
        v_push := public.sf591_line_push_uid(v_owner, E'【591 刊登到期提醒｜測試模式】\n（只發給你，沒有通知真正的處經理）\n\n' || v_chunk);
        if coalesce((v_push ->> 'recipients')::int, 0) > 0 then v_ok_ids := v_ok_ids || v_chunk_ids; end if;
      end if;
      v_groups := v_groups || jsonb_build_array(jsonb_build_object('to', v_owner_name, 'message', v_chunk, 'push', v_push));
    end if;
  else
    -- 正式模式：每位處經理一則
    for g in
      select x.mgr_id, x.mgr_name, x.mgr_team
      from jsonb_to_recordset(v_items) as x(mgr_id uuid, mgr_name text, mgr_team text, mgr_bound boolean)
      where x.mgr_id is not null and x.mgr_bound
      group by 1, 2, 3 order by 3, 2
    loop
      v_msg := format(E'【591 刊登到期提醒】\n%s 處經理 %s，你處同仁的 591 刊登即將到期：\n\n', g.mgr_team, g.mgr_name) ||
        public.sf591_expiry_cases_text((
          select jsonb_agg(to_jsonb(y)) from jsonb_to_recordset(v_items) as y(
            log_id bigint, kind text, expires_on date, left_days int, address text, listing_id text, listing_url text,
            user_name text, poster_name text, mgr_id uuid)
          where y.mgr_id = g.mgr_id), 20) ||
        E'\n請提醒同仁確認是否續刊，或已成交需下架。';
      v_push := null;
      if not p_dry then
        v_push := public.sf591_line_push_uid(g.mgr_id, v_msg);
        if coalesce((v_push ->> 'recipients')::int, 0) > 0 then v_ok_ids := v_ok_ids || g.mgr_id; end if;
      end if;
      v_groups := v_groups || jsonb_build_array(jsonb_build_object('to', g.mgr_name, 'message', v_msg, 'push', v_push));
    end loop;
  end if;

  -- 3) 找不到處經理／處經理沒綁 LINE → 彙總發給為倢（測試與正式模式都一樣）
  for c in
    select x.log_id, x.kind, x.expires_on, x.left_days, x.address, x.listing_id, x.user_name, x.poster_name, x.team,
           string_agg(distinct case when x.mgr_id is null then '找不到「' || coalesce(nullif(x.team, ''), '未填處別') || '」的營業處經理'
                                    else '處經理 ' || x.mgr_name || ' 未綁定 LINE' end, '；') as reason
    from jsonb_to_recordset(v_items) as x(log_id bigint, kind text, expires_on date, left_days int, address text, listing_id text,
         user_name text, poster_name text, team text, mgr_id uuid, mgr_name text, mgr_bound boolean)
    where x.mgr_id is null or not x.mgr_bound
    group by 1, 2, 3, 4, 5, 6, 7, 8, 9
    order by x.team, x.expires_on, x.log_id
  loop
    v_gap_n := v_gap_n + 1;
    if v_gap_n <= 20 then
      v_gap_msg := v_gap_msg || format(E'・%s｜%s｜%s\n  591：%s｜到期 %s%s（%s）\n  原因：%s\n',
        coalesce(nullif(c.team, ''), '未填處別'),
        coalesce(nullif(c.poster_name, ''), c.user_name, ''),
        coalesce(nullif(c.address, ''), '（未填地址）'),
        coalesce(nullif(c.listing_id, ''), '—'),
        to_char(c.expires_on, 'YYYY/MM/DD'),
        case when c.kind = 'pre' then '，剩 ' || c.left_days || ' 天' else '' end,
        case when c.kind = 'due' then '今天到期' else '即將到期' end,
        c.reason);
    end if;
  end loop;
  if v_gap_n > 0 then
    v_gap_msg := format(E'【591 刊登到期｜無法通知處經理】%s\n以下 %s 筆案件即將到期或今天到期，但找不到可通知的處經理（或他沒綁 LINE），請你處理：\n\n',
                        case when v_test then '（測試模式）' else '' end, v_gap_n) || v_gap_msg ||
                 case when v_gap_n > 20 then format(E'…另有 %s 筆未列出\n', v_gap_n - 20) else '' end;
    if not p_dry then
      v_gap_push := public.sf591_line_push_uid(v_owner, v_gap_msg);
      v_gap_ok := coalesce((v_gap_push ->> 'recipients')::int, 0) > 0;
    end if;
  end if;

  -- 4) 記錄（成功送出才記，失敗明天會再試）
  if not p_dry then
    for c in
      select distinct x.log_id, x.kind, x.expires_on, x.left_days
      from jsonb_to_recordset(v_items) as x(log_id bigint, kind text, expires_on date, left_days int)
    loop
      v_recips := ''; v_intended := ''; v_gap := ''; v_ok := false;
      for m in
        select x.mgr_id, x.mgr_name, x.mgr_bound
        from jsonb_to_recordset(v_items) as x(log_id bigint, kind text, mgr_id uuid, mgr_name text, mgr_bound boolean)
        where x.log_id = c.log_id and x.kind = c.kind
      loop
        if m.mgr_id is null then
          v_gap := v_gap || '找不到處經理；';
        elsif not m.mgr_bound then
          v_gap := v_gap || '處經理 ' || m.mgr_name || ' 未綁 LINE；';
          v_intended := v_intended || m.mgr_name || '、';
        else
          v_intended := v_intended || m.mgr_name || '、';
          if m.mgr_id = any (v_ok_ids) then
            v_ok := true;
            v_recips := v_recips || case when v_test then v_owner_name || '（測試）' else m.mgr_name end || '、';
          end if;
        end if;
      end loop;
      if v_gap <> '' and v_gap_ok then
        v_ok := true;
        v_recips := v_recips || v_owner_name || '（缺口彙總）、';
      end if;
      if v_ok then
        insert into public.sf591_expiry_notice_log (listing_log_id, kind, expires_on, mode, days_left, recipients, intended, gap)
        values (c.log_id, c.kind, c.expires_on, v_mode, c.left_days, trim(trailing '、' from v_recips), trim(trailing '、' from v_intended), v_gap)
        on conflict (listing_log_id, kind, expires_on, mode) do nothing;
        v_logged := v_logged + 1;
      end if;
    end loop;
  end if;

  return json_build_object(
    'ok', true, 'dry', p_dry, 'mode', v_mode, 'today', v_today,
    'cases', (select count(distinct (x.log_id, x.kind)) from jsonb_to_recordset(v_items) as x(log_id bigint, kind text)),
    'messages', v_groups,
    'gap', json_build_object('count', v_gap_n, 'message', nullif(v_gap_msg, ''), 'push', v_gap_push),
    'logged', v_logged
  );
end; $$;
revoke all on function public.sf591_expiry_remind(boolean, date) from public, anon, authenticated;

-- 管理員預覽（後台密碼）：只回傳「今天會發什麼」，不發 LINE、不寫紀錄
create or replace function public.sf591_expiry_preview(p_secret text, p_today date default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  return public.sf591_expiry_remind(true, p_today);
end; $$;
revoke all on function public.sf591_expiry_preview(text, date) from public;
grant execute on function public.sf591_expiry_preview(text, date) to anon, authenticated, service_role;

-- ───────────────────────── 5. 排程 ─────────────────────────
-- pg_cron 以 UTC 計時：01:20 UTC＝台北 09:20，每天早上一次（與既有 09:30 抽查提醒、09:40 繳交提醒錯開）
select cron.unschedule(jobid) from cron.job where jobname = 'sf591-expiry-remind';
select cron.schedule('sf591-expiry-remind', '20 1 * * *', $$select public.sf591_expiry_remind(false)$$);

commit;
