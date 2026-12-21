-- 公會實地訪查專區（工具箱意見回饋 #8，2026-12-19）
-- 狀態：pending，尚未套用。等處長說「套用」才執行。共用 Supabase（嚴禁未經核准直接連線套用）。
-- 前提：public.toolbox_accounts、public.line_bindings、public.admin_qa_user_id(text)、
--       public.fin_report_push_accounts(uuid[], text)（supabase/pending-fin-reject-notify-20261210）已存在。
-- 可重複執行（冪等）。完整還原見 rollback.sql。
--
-- 1. public.guild_visits 資料表（RLS 開啟、anon/authenticated 無任何直接權限）
-- 2. 內部函式：guild_visit_actor（角色判斷）、guild_visit_row_json、guild_visit_account_by_name、guild_visit_push
-- 3. 受控 RPC：guild_visit_init / create / assign_manager / manager_submit / notify_guild / close
-- 4. guild_visit_daily_remind：訪視前 3 天／前 1 天 LINE 提醒 ＋ pg_cron（台北時間每日 09:10；無 pg_cron 時自動略過）
-- 測試模式：前端在非正式站（hostname <> toolbox.skyfunsystem.com）一律帶 p_test = true → 只記 last_notify_status = 'test_mode'，不呼叫推播。

begin;

-- ---------------------------------------------------------------------------
-- 1. 資料表
-- ---------------------------------------------------------------------------
create table if not exists public.guild_visits (
  id bigserial primary key,
  status text not null default 'assigned_assoc'
    check (status in ('assigned_assoc', 'assigned_manager', 'manager_replied', 'guild_notified', 'closed')),
  visit_date_start date not null,
  visit_date_end date not null,
  confirmed_visit_date date,
  visit_time_start text not null default '',
  visit_time_end text not null default '',
  confirmed_visit_time text not null default '',
  allow_sales_pick_address boolean not null default false,
  address text not null default '',
  match_no text not null default '',
  dispatch_note text not null default '',
  attend_sales_uid uuid references public.toolbox_accounts(id) on delete set null,
  attend_sales_name text not null default '',
  admin_uid uuid references public.toolbox_accounts(id) on delete set null,
  admin_name text not null default '',
  assoc_uid uuid references public.toolbox_accounts(id) on delete set null,
  assoc_name text not null default '',
  guild_name text not null default '',
  city text not null default '',
  manager_uid uuid references public.toolbox_accounts(id) on delete set null,
  manager_name text not null default '',
  manager_office text not null default '',
  supervisor_reply text not null default '',
  assigned_manager_at timestamptz,
  manager_replied_at timestamptz,
  guild_notified_at timestamptz,
  guild_notified_by uuid references public.toolbox_accounts(id) on delete set null,
  guild_notified_by_name text not null default '',
  closed_at timestamptz,
  closed_by uuid references public.toolbox_accounts(id) on delete set null,
  closed_by_name text not null default '',
  last_notify_status text,
  last_notify_error text not null default '',
  last_notify_at timestamptz,
  remind_3d_sent_at timestamptz,
  remind_1d_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guild_visits_date_range_check check (visit_date_end >= visit_date_start)
);

create index if not exists guild_visits_status_idx on public.guild_visits (status);
create index if not exists guild_visits_confirmed_date_idx on public.guild_visits (confirmed_visit_date);
create index if not exists guild_visits_assoc_uid_idx on public.guild_visits (assoc_uid);
create index if not exists guild_visits_manager_uid_idx on public.guild_visits (manager_uid);

alter table public.guild_visits enable row level security;
revoke all on table public.guild_visits from anon, authenticated;
revoke all on sequence public.guild_visits_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. 內部函式
-- ---------------------------------------------------------------------------

-- 角色判斷：須為行政／區協理／處長／全權任一角色（且非工讀生）才回傳 jsonb，否則 null
create or replace function public.guild_visit_actor(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid uuid;
  v_name text;
  v_team text;
  v_title text;
  v_full boolean;
  v_admin boolean;
  v_assoc boolean;
  v_manager boolean;
  v_super boolean;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then
    return null;
  end if;
  select btrim(coalesce(nullif(a.name, ''), a.username, '')), btrim(coalesce(a.team, '')), btrim(coalesce(a.job_title, ''))
    into v_name, v_team, v_title
    from public.toolbox_accounts a
   where a.id = v_uid and a.status = 'active';
  if not found or v_title = '工讀生' then
    return null;
  end if;
  v_full := v_name in ('簡為倢', '黃怡婷', '邱奕棋', '陳柏勳');
  v_admin := v_team = '行政管理部' or v_full;
  -- 區協理名單排除蘇崇瑋（總經理室・營業區協理；為倢 12/19 決定）。只排除區協理身分，總經理室全權（v_super）不受影響
  v_assoc := v_title in ('區協理', '營業區協理') and v_name <> '蘇崇瑋';
  v_manager := v_title in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理') or v_name in ('趙韋竣', '陳佩嬋', '陳志誠');
  v_super := v_full or v_team = '總經理室';
  if not (v_admin or v_assoc or v_manager or v_super) then
    return null;
  end if;
  return jsonb_build_object(
    'uid', v_uid, 'name', v_name, 'team', v_team, 'jobTitle', v_title,
    'isAdmin', v_admin, 'isAssoc', v_assoc, 'isManager', v_manager, 'isSuper', v_super
  );
end;
$function$;

create or replace function public.guild_visit_row_json(r public.guild_visits)
returns jsonb
language sql
stable
set search_path = public
as $function$
  select jsonb_build_object(
    'id', r.id, 'status', r.status,
    'visitDateStart', r.visit_date_start, 'visitDateEnd', r.visit_date_end,
    'confirmedVisitDate', coalesce(r.confirmed_visit_date::text, ''),
    'visitTimeStart', r.visit_time_start, 'visitTimeEnd', r.visit_time_end,
    'confirmedVisitTime', r.confirmed_visit_time,
    'allowSalesPickAddress', r.allow_sales_pick_address,
    'address', r.address, 'matchNo', r.match_no, 'dispatchNote', r.dispatch_note,
    'attendSalesUid', r.attend_sales_uid, 'attendSalesName', r.attend_sales_name,
    'adminUid', r.admin_uid, 'adminName', r.admin_name,
    'assocUid', r.assoc_uid, 'assocName', r.assoc_name,
    'guildName', r.guild_name, 'city', r.city,
    'managerUid', r.manager_uid, 'managerName', r.manager_name, 'managerOffice', r.manager_office,
    'supervisorReply', r.supervisor_reply,
    'assignedManagerAt', r.assigned_manager_at, 'managerRepliedAt', r.manager_replied_at,
    'guildNotifiedAt', r.guild_notified_at, 'guildNotifiedByName', r.guild_notified_by_name,
    'closedAt', r.closed_at, 'closedByName', r.closed_by_name,
    'lastNotifyStatus', r.last_notify_status, 'lastNotifyError', r.last_notify_error, 'lastNotifyAt', r.last_notify_at,
    'remind3dSentAt', r.remind_3d_sent_at, 'remind1dSentAt', r.remind_1d_sent_at,
    'createdAt', r.created_at, 'updatedAt', r.updated_at
  );
$function$;

-- 依姓名找「唯一一個」啟用帳號（同名多人時不猜，回 null）
create or replace function public.guild_visit_account_by_name(p_name text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_ids uuid[];
begin
  if btrim(coalesce(p_name, '')) = '' then
    return null;
  end if;
  select array_agg(a.id) into v_ids
    from public.toolbox_accounts a
   where a.status = 'active'
     and btrim(coalesce(nullif(a.name, ''), a.username, '')) = btrim(p_name);
  if v_ids is null or array_length(v_ids, 1) <> 1 then
    return null;
  end if;
  return v_ids[1];
end;
$function$;

-- 推播＋寫入 last_notify_*；測試模式不呼叫推播。絕不 raise（不影響主流程）
create or replace function public.guild_visit_push(p_id bigint, p_uids uuid[], p_msg text, p_test boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uids uuid[];
  v_push json;
  v_err text;
  v_status text;
  v_recipients int := 0;
begin
  select array_agg(distinct u) into v_uids from unnest(coalesce(p_uids, '{}'::uuid[])) u where u is not null;
  if coalesce(p_test, false) then
    update public.guild_visits
       set last_notify_status = 'test_mode', last_notify_error = '', last_notify_at = now()
     where id = p_id;
    return jsonb_build_object('sent', false, 'testMode', true, 'recipients', coalesce(array_length(v_uids, 1), 0));
  end if;
  if v_uids is null then
    v_status := 'not_bound';
    v_err := '沒有收件人';
  else
    begin
      v_push := public.fin_report_push_accounts(v_uids, p_msg);
      v_recipients := coalesce((v_push->>'recipients')::int, 0);
      if v_recipients > 0 then
        v_status := 'sent';
      else
        v_status := case when coalesce(v_push->>'error', '') like '%綁定%' then 'not_bound' else 'failed' end;
        v_err := coalesce(nullif(v_push->>'error', ''), '推播失敗');
      end if;
    exception when others then
      v_status := 'failed';
      v_err := sqlerrm;
    end;
  end if;
  update public.guild_visits
     set last_notify_status = v_status, last_notify_error = left(coalesce(v_err, ''), 200), last_notify_at = now()
   where id = p_id;
  return jsonb_build_object('sent', v_status = 'sent', 'testMode', false, 'recipients', v_recipients,
    'status', v_status, 'error', coalesce(v_err, ''));
end;
$function$;

revoke all on function public.guild_visit_actor(text) from public, anon, authenticated;
revoke all on function public.guild_visit_row_json(public.guild_visits) from public, anon, authenticated;
revoke all on function public.guild_visit_account_by_name(text) from public, anon, authenticated;
revoke all on function public.guild_visit_push(bigint, uuid[], text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. 受控 RPC
-- ---------------------------------------------------------------------------

-- 3-1 初始化：角色、名單、可見案件
create or replace function public.guild_visit_init(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_actor jsonb := public.guild_visit_actor(p_token);
  v_uid uuid;
  v_all boolean;
  v_assocs jsonb;
  v_managers jsonb;
  v_sales jsonb;
  v_items jsonb;
begin
  if v_actor is null then
    return jsonb_build_object('ok', false, 'error', '公會實地訪查專區僅限行政、區協理、處長使用（請重新登入）');
  end if;
  v_uid := (v_actor->>'uid')::uuid;
  v_all := (v_actor->>'isAdmin')::boolean or (v_actor->>'isSuper')::boolean;

  select coalesce(jsonb_agg(jsonb_build_object(
           'uid', a.id, 'name', btrim(coalesce(nullif(a.name, ''), a.username, '')), 'team', coalesce(a.team, ''),
           'lineBound', exists (select 1 from public.line_bindings b where b.user_id = a.id and coalesce(b.line_user_id, '') <> '')
         ) order by a.name), '[]'::jsonb)
    into v_assocs
    from public.toolbox_accounts a
   where a.status = 'active' and btrim(coalesce(a.job_title, '')) in ('區協理', '營業區協理')
     and btrim(coalesce(nullif(a.name, ''), a.username, '')) <> '蘇崇瑋'; -- 區協理名單排除蘇崇瑋

  select coalesce(jsonb_agg(jsonb_build_object(
           'uid', a.id, 'name', btrim(coalesce(nullif(a.name, ''), a.username, '')), 'team', coalesce(a.team, ''),
           'lineBound', exists (select 1 from public.line_bindings b where b.user_id = a.id and coalesce(b.line_user_id, '') <> '')
         ) order by a.team, a.name), '[]'::jsonb)
    into v_managers
    from public.toolbox_accounts a
   where a.status = 'active'
     and btrim(coalesce(a.job_title, '')) <> '工讀生'
     and (btrim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理')
          or btrim(coalesce(nullif(a.name, ''), a.username, '')) in ('趙韋竣', '陳佩嬋', '陳志誠'));

  select coalesce(jsonb_agg(jsonb_build_object(
           'uid', a.id, 'name', btrim(coalesce(nullif(a.name, ''), a.username, '')), 'team', coalesce(a.team, '')
         ) order by a.team, a.name), '[]'::jsonb)
    into v_sales
    from public.toolbox_accounts a
   where a.status = 'active'
     and btrim(coalesce(a.job_title, '')) <> '工讀生'
     and btrim(coalesce(a.team, '')) ~ '處$';

  select coalesce(jsonb_agg(public.guild_visit_row_json(g) order by g.created_at desc, g.id desc), '[]'::jsonb)
    into v_items
    from public.guild_visits g
   where v_all or g.assoc_uid = v_uid or g.manager_uid = v_uid;

  return jsonb_build_object('ok', true, 'actor', v_actor, 'assocs', v_assocs, 'managers', v_managers,
    'sales', v_sales, 'items', v_items);
end;
$function$;

-- 3-2 行政建檔，派給區協理（LINE 通知區協理）
create or replace function public.guild_visit_create(p_token text, p_payload jsonb, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_actor jsonb := public.guild_visit_actor(p_token);
  p jsonb := coalesce(p_payload, '{}'::jsonb);
  v_ds date;
  v_de date;
  v_ts text := btrim(coalesce(p->>'visitTimeStart', ''));
  v_te text := btrim(coalesce(p->>'visitTimeEnd', ''));
  v_pick boolean := coalesce((p->>'allowSalesPickAddress')::boolean, false);
  v_addr text := btrim(coalesce(p->>'address', ''));
  v_guild text := btrim(coalesce(p->>'guildName', ''));
  v_city text := replace(btrim(coalesce(p->>'city', '')), '台', '臺');
  v_note text := btrim(coalesce(p->>'dispatchNote', ''));
  v_sales_name text := btrim(coalesce(p->>'attendSalesName', ''));
  v_sales_uid uuid;
  v_assoc_uid uuid;
  v_assoc_name text;
  r public.guild_visits;
  v_msg text;
  v_notify jsonb;
begin
  if v_actor is null or not ((v_actor->>'isAdmin')::boolean or (v_actor->>'isSuper')::boolean) then
    return jsonb_build_object('ok', false, 'error', '只有行政可以建檔派案');
  end if;
  begin
    v_ds := nullif(btrim(coalesce(p->>'visitDateStart', '')), '')::date;
    v_de := nullif(btrim(coalesce(p->>'visitDateEnd', '')), '')::date;
  exception when others then
    return jsonb_build_object('ok', false, 'error', '訪查日期格式不正確');
  end;
  if v_ds is null or v_de is null then
    return jsonb_build_object('ok', false, 'error', '請選擇訪查日期區間');
  end if;
  if v_de < v_ds then
    return jsonb_build_object('ok', false, 'error', '訪查日期區間的結束日不可早於開始日');
  end if;
  if v_ts = '' or v_te = '' then
    return jsonb_build_object('ok', false, 'error', '請填寫訪查時間區間');
  end if;
  if char_length(v_ts) > 20 or char_length(v_te) > 20 then
    return jsonb_build_object('ok', false, 'error', '訪查時間格式不正確');
  end if;
  if coalesce(p->>'assocUid', '') !~* '^[0-9a-f-]{36}$' then
    return jsonb_build_object('ok', false, 'error', '請選擇接案區協理');
  end if;
  select a.id, btrim(coalesce(nullif(a.name, ''), a.username, '')) into v_assoc_uid, v_assoc_name
    from public.toolbox_accounts a
   where a.id = (p->>'assocUid')::uuid and a.status = 'active'
     and btrim(coalesce(a.job_title, '')) in ('區協理', '營業區協理')
     and btrim(coalesce(nullif(a.name, ''), a.username, '')) <> '蘇崇瑋'; -- 區協理名單排除蘇崇瑋
  if v_assoc_uid is null then
    return jsonb_build_object('ok', false, 'error', '接案區協理不在區協理名單');
  end if;
  if v_guild = '' or char_length(v_guild) > 100 then
    return jsonb_build_object('ok', false, 'error', '請選擇或輸入所屬公會');
  end if;
  if v_city not in ('臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '基隆市', '新竹市', '嘉義市', '新竹縣', '苗栗縣',
                    '彰化縣', '南投縣', '雲林縣', '嘉義縣', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '澎湖縣', '金門縣', '連江縣') then
    return jsonb_build_object('ok', false, 'error', '請選擇縣市');
  end if;
  if not v_pick and v_addr = '' then
    return jsonb_build_object('ok', false, 'error', '請填寫訪查地址（或勾選「業務自行挑選地址」）');
  end if;
  if char_length(v_addr) > 300 or char_length(v_note) > 2000 or char_length(v_sales_name) > 50 then
    return jsonb_build_object('ok', false, 'error', '欄位內容過長');
  end if;
  if coalesce(p->>'attendSalesUid', '') ~* '^[0-9a-f-]{36}$' then
    select a.id into v_sales_uid from public.toolbox_accounts a where a.id = (p->>'attendSalesUid')::uuid and a.status = 'active';
  end if;
  if v_sales_uid is null and v_sales_name <> '' then
    v_sales_uid := public.guild_visit_account_by_name(v_sales_name);
  end if;

  insert into public.guild_visits (
    status, visit_date_start, visit_date_end, visit_time_start, visit_time_end,
    allow_sales_pick_address, address, match_no, dispatch_note,
    attend_sales_uid, attend_sales_name, admin_uid, admin_name, assoc_uid, assoc_name, guild_name, city
  ) values (
    'assigned_assoc', v_ds, v_de, v_ts, v_te,
    v_pick, v_addr, left(btrim(coalesce(p->>'matchNo', '')), 50), v_note,
    v_sales_uid, v_sales_name, (v_actor->>'uid')::uuid, v_actor->>'name', v_assoc_uid, v_assoc_name, v_guild, v_city
  ) returning * into r;

  v_msg := '【星鴻工具箱｜公會實地訪查派案】' || E'\n'
    || '案件：#' || r.id || E'\n'
    || '所屬公會：' || r.guild_name || E'\n'
    || '縣市：' || r.city || E'\n'
    || '訪查日期：' || r.visit_date_start || ' ～ ' || r.visit_date_end || E'\n'
    || '訪查時間：' || r.visit_time_start || ' ～ ' || r.visit_time_end || E'\n'
    || '訪查地址：' || case when r.address <> '' then r.address when r.allow_sales_pick_address then '（業務自行挑選）' else '' end || E'\n'
    || '派案注意事項：' || coalesce(nullif(left(r.dispatch_note, 500), ''), '—') || E'\n'
    || '派案行政：' || r.admin_name || E'\n'
    || '請至工具箱「公會實地訪查專區」派給處長。';
  v_notify := public.guild_visit_push(r.id, array[r.assoc_uid], v_msg, p_test);
  select * into r from public.guild_visits where id = r.id;
  return jsonb_build_object('ok', true, 'item', public.guild_visit_row_json(r), 'notify', v_notify);
end;
$function$;

-- 3-3 區協理接案，派給處長（LINE 通知處長）
create or replace function public.guild_visit_assign_manager(
  p_token text, p_id bigint, p_manager_uid uuid, p_reply text default '', p_test boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_actor jsonb := public.guild_visit_actor(p_token);
  r public.guild_visits;
  v_mgr_name text;
  v_mgr_team text;
  v_reply text := btrim(coalesce(p_reply, ''));
  v_msg text;
  v_notify jsonb;
begin
  if v_actor is null then
    return jsonb_build_object('ok', false, 'error', '權限不足');
  end if;
  select * into r from public.guild_visits where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', '找不到案件');
  end if;
  if not ((v_actor->>'isSuper')::boolean or r.assoc_uid = (v_actor->>'uid')::uuid) then
    return jsonb_build_object('ok', false, 'error', '只有被指派的區協理可以派給處長');
  end if;
  if r.status not in ('assigned_assoc', 'assigned_manager') then
    return jsonb_build_object('ok', false, 'error', '此案件目前狀態不能再派處長');
  end if;
  if char_length(v_reply) > 2000 then
    return jsonb_build_object('ok', false, 'error', '主管回覆最多 2000 字');
  end if;
  select btrim(coalesce(nullif(a.name, ''), a.username, '')), btrim(coalesce(a.team, ''))
    into v_mgr_name, v_mgr_team
    from public.toolbox_accounts a
   where a.id = p_manager_uid and a.status = 'active'
     and btrim(coalesce(a.job_title, '')) <> '工讀生'
     and (btrim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理')
          or btrim(coalesce(nullif(a.name, ''), a.username, '')) in ('趙韋竣', '陳佩嬋', '陳志誠'));
  if v_mgr_name is null then
    return jsonb_build_object('ok', false, 'error', '請從處長名單選擇處長');
  end if;

  update public.guild_visits
     set manager_uid = p_manager_uid, manager_name = v_mgr_name, manager_office = v_mgr_team,
         supervisor_reply = case when v_reply <> '' then v_reply else supervisor_reply end,
         status = 'assigned_manager', assigned_manager_at = now(), updated_at = now()
   where id = p_id
  returning * into r;

  v_msg := '【星鴻工具箱｜公會實地訪查：請安排訪查】' || E'\n'
    || '案件：#' || r.id || E'\n'
    || '所屬公會：' || r.guild_name || E'\n'
    || '縣市：' || r.city || E'\n'
    || '訪查日期：' || r.visit_date_start || ' ～ ' || r.visit_date_end || E'\n'
    || '訪查時間：' || r.visit_time_start || ' ～ ' || r.visit_time_end || E'\n'
    || '訪查地址：' || coalesce(nullif(r.address, ''), '（請業務自行挑選）') || E'\n'
    || '區協理：' || r.assoc_name || E'\n'
    || case when r.supervisor_reply <> '' then '主管回覆：' || left(r.supervisor_reply, 500) || E'\n' else '' end
    || '請至工具箱選定實際配合日期時間與到場業務後送出。';
  v_notify := public.guild_visit_push(r.id, array[r.manager_uid], v_msg, p_test);
  select * into r from public.guild_visits where id = r.id;
  return jsonb_build_object('ok', true, 'item', public.guild_visit_row_json(r), 'notify', v_notify);
end;
$function$;

-- 3-4 處長派案完畢送出（LINE 通知建檔行政）
create or replace function public.guild_visit_manager_submit(p_token text, p_id bigint, p_payload jsonb, p_test boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_actor jsonb := public.guild_visit_actor(p_token);
  p jsonb := coalesce(p_payload, '{}'::jsonb);
  r public.guild_visits;
  v_date date;
  v_time text := btrim(coalesce(p->>'confirmedVisitTime', ''));
  v_addr text := btrim(coalesce(p->>'address', ''));
  v_match text := left(btrim(coalesce(p->>'matchNo', '')), 50);
  v_city text := replace(btrim(coalesce(p->>'city', '')), '台', '臺');
  v_sales_name text := btrim(coalesce(p->>'attendSalesName', ''));
  v_sales_uid uuid;
  v_reply text := btrim(coalesce(p->>'supervisorReply', ''));
  v_can_addr boolean;
  v_msg text;
  v_notify jsonb;
begin
  if v_actor is null then
    return jsonb_build_object('ok', false, 'error', '權限不足');
  end if;
  select * into r from public.guild_visits where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', '找不到案件');
  end if;
  if not ((v_actor->>'isSuper')::boolean or r.manager_uid = (v_actor->>'uid')::uuid) then
    return jsonb_build_object('ok', false, 'error', '只有被指派的處長可以送出');
  end if;
  if r.status not in ('assigned_manager', 'manager_replied') then
    return jsonb_build_object('ok', false, 'error', '此案件目前狀態不能送出處長回覆');
  end if;
  begin
    v_date := nullif(btrim(coalesce(p->>'confirmedVisitDate', '')), '')::date;
  exception when others then
    return jsonb_build_object('ok', false, 'error', '實際配合日期格式不正確');
  end;
  if v_date is null then
    return jsonb_build_object('ok', false, 'error', '請選擇實際配合日期');
  end if;
  if v_date < r.visit_date_start or v_date > r.visit_date_end then
    return jsonb_build_object('ok', false, 'error',
      '實際配合日期需在訪查日期區間內（' || r.visit_date_start || ' ～ ' || r.visit_date_end || '）');
  end if;
  if v_time = '' or char_length(v_time) > 20 then
    return jsonb_build_object('ok', false, 'error', '請填寫實際配合時間');
  end if;
  v_can_addr := r.allow_sales_pick_address or r.address = '';
  if r.address = '' and v_addr = '' then
    return jsonb_build_object('ok', false, 'error', '請填寫訪查地址');
  end if;
  if v_sales_name = '' then
    return jsonb_build_object('ok', false, 'error', '請填寫到場業務');
  end if;
  if char_length(v_addr) > 300 or char_length(v_reply) > 2000 or char_length(v_sales_name) > 50 then
    return jsonb_build_object('ok', false, 'error', '欄位內容過長');
  end if;
  if coalesce(p->>'attendSalesUid', '') ~* '^[0-9a-f-]{36}$' then
    select a.id into v_sales_uid from public.toolbox_accounts a where a.id = (p->>'attendSalesUid')::uuid and a.status = 'active';
  end if;
  if v_sales_uid is null then
    v_sales_uid := public.guild_visit_account_by_name(v_sales_name);
  end if;
  if v_city not in ('臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '基隆市', '新竹市', '嘉義市', '新竹縣', '苗栗縣',
                    '彰化縣', '南投縣', '雲林縣', '嘉義縣', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '澎湖縣', '金門縣', '連江縣') then
    v_city := '';
  end if;

  update public.guild_visits
     set confirmed_visit_date = v_date,
         confirmed_visit_time = v_time,
         address = case when v_can_addr and v_addr <> '' then v_addr else address end,
         match_no = case when v_can_addr and v_addr <> '' and v_match <> '' then v_match else match_no end,
         city = case when v_can_addr and v_addr <> '' and v_city <> '' then v_city else city end,
         attend_sales_name = v_sales_name,
         attend_sales_uid = v_sales_uid,
         supervisor_reply = case when v_reply <> '' then v_reply else supervisor_reply end,
         -- 改了實際日期：重新計算訪視前提醒
         remind_3d_sent_at = case when confirmed_visit_date is distinct from v_date then null else remind_3d_sent_at end,
         remind_1d_sent_at = case when confirmed_visit_date is distinct from v_date then null else remind_1d_sent_at end,
         status = case when status = 'assigned_manager' then 'manager_replied' else status end,
         manager_replied_at = now(),
         updated_at = now()
   where id = p_id
  returning * into r;

  v_msg := '【星鴻工具箱｜公會實地訪查：處長已回覆】' || E'\n'
    || '案件：#' || r.id || E'\n'
    || '所屬公會：' || r.guild_name || E'\n'
    || '實際配合日期：' || r.confirmed_visit_date || E'\n'
    || '實際配合時間：' || r.confirmed_visit_time || E'\n'
    || '訪查地址：' || r.address || E'\n'
    || '到場業務：' || r.attend_sales_name || E'\n'
    || '處長：' || case when r.manager_office <> '' then r.manager_office || '｜' else '' end || r.manager_name || E'\n'
    || case when r.supervisor_reply <> '' then '主管回覆：' || left(r.supervisor_reply, 500) || E'\n' else '' end
    || '請至工具箱通知公會。';
  v_notify := public.guild_visit_push(r.id, array[r.admin_uid], v_msg, p_test);
  select * into r from public.guild_visits where id = r.id;
  return jsonb_build_object('ok', true, 'item', public.guild_visit_row_json(r), 'notify', v_notify);
end;
$function$;

-- 3-5 行政通知公會
create or replace function public.guild_visit_notify_guild(p_token text, p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_actor jsonb := public.guild_visit_actor(p_token);
  r public.guild_visits;
begin
  if v_actor is null or not ((v_actor->>'isAdmin')::boolean or (v_actor->>'isSuper')::boolean) then
    return jsonb_build_object('ok', false, 'error', '只有行政可以記錄通知公會');
  end if;
  select * into r from public.guild_visits where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', '找不到案件');
  end if;
  if r.status <> 'manager_replied' then
    return jsonb_build_object('ok', false, 'error', '處長回覆後才能通知公會');
  end if;
  update public.guild_visits
     set status = 'guild_notified', guild_notified_at = now(),
         guild_notified_by = (v_actor->>'uid')::uuid, guild_notified_by_name = v_actor->>'name', updated_at = now()
   where id = p_id
  returning * into r;
  return jsonb_build_object('ok', true, 'item', public.guild_visit_row_json(r));
end;
$function$;

-- 3-6 行政結案
create or replace function public.guild_visit_close(p_token text, p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_actor jsonb := public.guild_visit_actor(p_token);
  r public.guild_visits;
begin
  if v_actor is null or not ((v_actor->>'isAdmin')::boolean or (v_actor->>'isSuper')::boolean) then
    return jsonb_build_object('ok', false, 'error', '只有行政可以結案');
  end if;
  select * into r from public.guild_visits where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', '找不到案件');
  end if;
  if r.status not in ('manager_replied', 'guild_notified') then
    return jsonb_build_object('ok', false, 'error', '此案件目前狀態不能結案');
  end if;
  update public.guild_visits
     set status = 'closed', closed_at = now(),
         closed_by = (v_actor->>'uid')::uuid, closed_by_name = v_actor->>'name', updated_at = now()
   where id = p_id
  returning * into r;
  return jsonb_build_object('ok', true, 'item', public.guild_visit_row_json(r));
end;
$function$;

revoke all on function public.guild_visit_init(text) from public;
revoke all on function public.guild_visit_create(text, jsonb, boolean) from public;
revoke all on function public.guild_visit_assign_manager(text, bigint, uuid, text, boolean) from public;
revoke all on function public.guild_visit_manager_submit(text, bigint, jsonb, boolean) from public;
revoke all on function public.guild_visit_notify_guild(text, bigint) from public;
revoke all on function public.guild_visit_close(text, bigint) from public;
grant execute on function public.guild_visit_init(text) to anon, authenticated;
grant execute on function public.guild_visit_create(text, jsonb, boolean) to anon, authenticated;
grant execute on function public.guild_visit_assign_manager(text, bigint, uuid, text, boolean) to anon, authenticated;
grant execute on function public.guild_visit_manager_submit(text, bigint, jsonb, boolean) to anon, authenticated;
grant execute on function public.guild_visit_notify_guild(text, bigint) to anon, authenticated;
grant execute on function public.guild_visit_close(text, bigint) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. 訪視前 3 天／前 1 天提醒（區協理、處長、到場業務、建檔行政；去重）
-- ---------------------------------------------------------------------------
create or replace function public.guild_visit_daily_remind(p_test boolean default false, p_today date default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_today date := coalesce(p_today, (now() at time zone 'Asia/Taipei')::date);
  v_test boolean := coalesce(p_test, false);
  r public.guild_visits;
  v_kind int;
  v_uids uuid[];
  v_sales uuid;
  v_msg text;
  v_sent3 int := 0;
  v_sent1 int := 0;
begin
  for r in
    select * from public.guild_visits g
     where g.status in ('manager_replied', 'guild_notified')
       and g.confirmed_visit_date is not null
       and ((g.confirmed_visit_date = v_today + 3 and g.remind_3d_sent_at is null)
         or (g.confirmed_visit_date = v_today + 1 and g.remind_1d_sent_at is null))
     order by g.id
  loop
    begin
      v_kind := case when r.confirmed_visit_date = v_today + 3 then 3 else 1 end;
      v_sales := coalesce(r.attend_sales_uid, public.guild_visit_account_by_name(r.attend_sales_name));
      select array_agg(distinct u) into v_uids
        from unnest(array[r.assoc_uid, r.manager_uid, v_sales, r.admin_uid]) u
       where u is not null;
      v_msg := case when v_kind = 3 then '【星鴻工具箱｜公會實地訪查 3 天後提醒】' else '【星鴻工具箱｜公會實地訪查明日提醒】' end || E'\n'
        || '案件：#' || r.id || E'\n'
        || '所屬公會：' || r.guild_name || E'\n'
        || '訪查日期：' || r.confirmed_visit_date || '（' || r.confirmed_visit_time || '）' || E'\n'
        || '訪查地址：' || r.address || E'\n'
        || '到場業務：' || r.attend_sales_name || E'\n'
        || '處長：' || case when r.manager_office <> '' then r.manager_office || '｜' else '' end || r.manager_name || E'\n'
        || '區協理：' || r.assoc_name || E'\n'
        || case when r.dispatch_note <> '' then '派案注意事項：' || left(r.dispatch_note, 300) || E'\n' else '' end
        || '請準時到場並備妥相關資料。';
      if not v_test then
        if v_uids is not null then
          perform public.fin_report_push_accounts(v_uids, v_msg);
        end if;
        if v_kind = 3 then
          update public.guild_visits set remind_3d_sent_at = now() where id = r.id;
        else
          update public.guild_visits set remind_1d_sent_at = now() where id = r.id;
        end if;
      end if;
      if v_kind = 3 then v_sent3 := v_sent3 + 1; else v_sent1 := v_sent1 + 1; end if;
    exception when others then
      raise warning 'guild_visit_daily_remind #% failed: %', r.id, sqlerrm;
    end;
  end loop;
  return json_build_object('ok', true, 'today', v_today, 'sent3d', v_sent3, 'sent1d', v_sent1, 'testMode', v_test);
end;
$function$;

revoke all on function public.guild_visit_daily_remind(boolean, date) from public, anon, authenticated;

-- pg_cron：台北時間每日 09:10（UTC 01:10）。沒有 pg_cron（例如本機 PGlite）時整段略過，不報錯。
do $cron$
begin
  if to_regclass('cron.job') is not null then
    execute $q$select cron.unschedule(jobid) from cron.job where jobname = 'guild-visit-daily-remind'$q$;
    execute $q$select cron.schedule('guild-visit-daily-remind', '10 1 * * *', 'select public.guild_visit_daily_remind(false)')$q$;
  end if;
end
$cron$;

commit;

notify pgrst, 'reload schema';
