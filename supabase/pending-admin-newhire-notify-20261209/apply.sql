-- 台中／彰化行政「新人入職滿月通知」＋「非新人當月未達標通知」（第二輪，待處長核准，尚未套用）
-- 處長原話（12/09）：「台中的行政 如果新人入職 前四個月要通知該處長他入職滿一個月兩個月三個月四個月都要通知
--                    租管部不用 然後不是新人如果當月沒達標也要通知該處長」
-- 處長決定（12/09 第二輪）：
--   1. 未達標點數：行政績效中心「月結」時寫入 admin_perf_month_result，並在月結時觸發未達標通知（以月結為準）。
--   2. 彰化也算：regions 預設 '台中,彰化'。
--   3. 中五處處長＝童翊桓本人，照常通知。
--   4. 新人滿月通知不要每天掃描：人力明細異動時由 trigger 預排「排程表」，只維護一個動態 pg_cron job。
--   5. 到職日改了要重排；刪除或離職要取消。
--   6. 現有新人補排放在 backfill.sql（本檔不呼叫）。
--
-- 本檔可重複執行（idempotent）。不建立任何 pg_cron job（schedule.sql 才會開啟），不補排（backfill.sql）。
-- 不寫任何密鑰。發送路徑全在資料庫內：admin_hire_notify_send → admin_points_line_push → pg_net → LINE。
-- 預設「測試模式」：所有通知合併只發給 test_recipient_name（簡為倢），訊息註明「原本應通知：○○處 ○○○」；
-- 測試模式下找不到收件人帳號就什麼都不發（絕不改發別人）。
--
-- 前提（既有物件）：public.admin_points_staff、public.admin_points_office_managers()、
--   public.admin_points_line_push(text, text)、public.admin_points_ops_secret_ok(text)、
--   public.admin_qa_user_id(text)、public.toolbox_accounts。pg_cron（cron schema）只在執行期用到。
--
-- 物件一覽：
--   表：admin_hire_notify_settings、admin_hire_notify_log、admin_perf_month_result、admin_hire_milestone_schedule
--   共用：admin_hire_notify_cfg()、admin_hire_notify_scope()、admin_hire_notify_send(items, dry, today)
--   滿月：admin_hire_milestone_desired(name)、admin_hire_milestone_sync(name, rearm)、admin_hire_milestone_rearm(after_fire)、
--         admin_hire_milestone_run(dry, today)、admin_hire_milestone_fire()、admin_hire_milestone_rebuild()、
--         trigger admin_hire_milestone_staff_trg（admin_points_staff 上兩個 trigger）
--   未達標：admin_perf_month_result_write(...)（內部）、admin_perf_month_result_upsert(secret, ...)、
--         admin_perf_month_close(token, month, rows, notify)（前端「月結」）、admin_perf_month_close_notify(month)、
--         admin_miss_target_notify(month, dry, today)、admin_miss_target_cron()（29 日備援）

-- ─────────────────────────────────────────────
-- 0. 第一輪的舊物件（第一輪從未套用；保險起見移除）
--    舊的每天 09:00 job「admin-newhire-notify」在 schedule.sql／rollback.sql 移除（本檔不碰 cron）。
-- ─────────────────────────────────────────────
drop function if exists public.admin_hire_notify_cron();
drop function if exists public.admin_hire_notify_run(boolean, date);

-- ─────────────────────────────────────────────
-- A. 設定
-- ─────────────────────────────────────────────
create table if not exists public.admin_hire_notify_settings (
  key text primary key,
  value text not null default ''
);
alter table public.admin_hire_notify_settings enable row level security;
revoke all on table public.admin_hire_notify_settings from public, anon, authenticated;

insert into public.admin_hire_notify_settings (key, value) values
  ('enabled', 'on'),                   -- on＝會發送；其他值＝正式執行時直接略過（dry-run 仍可預覽）
  ('test_mode', 'on'),                 -- on＝只發給 test_recipient_name（預設）；off＝才發給真正的處長（要處長說了才能改）
  ('test_recipient_name', '簡為倢'),    -- 測試模式收件人（以工具箱帳號姓名比對）
  ('regions', '台中,彰化'),            -- 通知範圍的部別（admin_points_staff.region），逗號分隔（處長 12/09：彰化也算）
  ('new_hire_months', '4'),            -- 新人觀察期幾個月（滿 1～N 個月各通知一次；也是「新人」定義）
  ('stage1_points', '250'),            -- 第一階段門檻（＝達標），與 js/admin-points-core.js STAGE_1 一致
  ('first_perf_month', '2026-09'),     -- 制度起算業績月（115年9月）；之前的月份不發未達標
  ('milestone_retry_days', '14'),      -- 滿月通知發送失敗（LINE 失敗、正式模式找不到處長）時，滿月日後最多每天重試幾天
  ('milestone_cron', 'off')            -- on＝rearm 會建立／維護 pg_cron job「admin-hire-milestone-next」；schedule.sql 才改成 on
on conflict (key) do nothing;
-- 第一輪預設只有台中：若還是原值就改成含彰化（已被手動改過的不動）
update public.admin_hire_notify_settings set value = '台中,彰化' where key = 'regions' and value = '台中';
-- 第一輪的補發天數設定已不使用（滿月改排程表；未達標改以月結為準）
delete from public.admin_hire_notify_settings where key in ('milestones_catchup_days', 'miss_catchup_days');

/** 讀設定並正規化（內部用） */
create or replace function public.admin_hire_notify_cfg()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v jsonb;
  v_test boolean;
begin
  select coalesce(jsonb_object_agg(s.key, s.value), '{}'::jsonb) into v from public.admin_hire_notify_settings s;
  v_test := coalesce(v->>'test_mode', 'on') <> 'off';   -- 只有明確 off 才是正式模式
  return jsonb_build_object(
    'enabled', coalesce(v->>'enabled', 'on') = 'on',
    'test', v_test,
    'mode', case when v_test then 'test' else 'live' end,
    'testName', trim(coalesce(nullif(trim(v->>'test_recipient_name'), ''), '簡為倢')),
    'regions', to_jsonb(array(
      select trim(x) from regexp_split_to_table(coalesce(v->>'regions', '台中,彰化'), '[,，、\s]+') as x
      where trim(x) <> ''
    )),
    'newMonths', case when coalesce(v->>'new_hire_months', '') ~ '^\d{1,2}$'
                      then least(greatest((v->>'new_hire_months')::int, 1), 12) else 4 end,
    'stage1', case when coalesce(v->>'stage1_points', '') ~ '^\d{1,6}$'
                   then (v->>'stage1_points')::int else 250 end,
    'firstMonth', case when coalesce(v->>'first_perf_month', '') ~ '^\d{4}-(0[1-9]|1[0-2])$'
                       then v->>'first_perf_month' else '2026-09' end,
    'retryDays', case when coalesce(v->>'milestone_retry_days', '') ~ '^\d{1,2}$'
                      then least((v->>'milestone_retry_days')::int, 60) else 14 end,
    'milestoneCron', coalesce(v->>'milestone_cron', 'off') = 'on'
  );
end;
$function$;
revoke all on function public.admin_hire_notify_cfg() from public, anon, authenticated;

/** 通知範圍（內部用）：在職、非工讀生、部別在 regions；營業處拆開，排除空白、租賃管理部、不以「處」結尾者（工讀生、駐府人員…） */
create or replace function public.admin_hire_notify_scope()
returns table (name text, office text, hire_date date)
language sql
stable
security definer
set search_path = public
as $function$
  select distinct x.name, x.office, x.hire_date
  from (
    select trim(st.name) as name, trim(o.office) as office, st.hire_date
    from public.admin_points_staff st
    cross join lateral regexp_split_to_table(coalesce(st.office, ''), '[,，、\s]+') as o(office)
    where st.status = '在職'
      and coalesce(st.kind, '') <> '工讀生'
      and trim(coalesce(st.region, '')) in (
        select jsonb_array_elements_text(public.admin_hire_notify_cfg()->'regions')
      )
      and trim(coalesce(st.name, '')) <> ''
  ) x
  where x.office <> '' and x.office <> '租賃管理部' and x.office ~ '處$';
$function$;
revoke all on function public.admin_hire_notify_scope() from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- B. 通知紀錄（防重發）
-- ─────────────────────────────────────────────
create table if not exists public.admin_hire_notify_log (
  id bigserial primary key,
  kind text not null check (kind in ('hire_month', 'miss_target')),
  staff_name text not null,
  office text not null,
  period text not null,                 -- hire_month：'M1'..'M4'；miss_target：業績月 'YYYY-MM'
  intended_name text not null default '',  -- 原本應通知的處長姓名（找不到處長時為空字串）
  mode text not null check (mode in ('test', 'live')),
  status text not null,
  reason text not null default '',
  sent_to text not null default '',     -- 實際收件人（測試模式＝測試收件人）
  created_at timestamptz not null default now(),
  constraint admin_hire_notify_log_uniq unique (kind, staff_name, office, period, intended_name, mode)
);
-- 第二輪新增 status 'pending'（未達標：該業績月尚未月結，記一筆標記列，不發送）
alter table public.admin_hire_notify_log drop constraint if exists admin_hire_notify_log_status_check;
alter table public.admin_hire_notify_log add constraint admin_hire_notify_log_status_check
  check (status in ('sent', 'failed', 'not_found', 'pending'));
create index if not exists admin_hire_notify_log_created_idx on public.admin_hire_notify_log (created_at);
alter table public.admin_hire_notify_log enable row level security;
revoke all on table public.admin_hire_notify_log from public, anon, authenticated;
revoke all on sequence public.admin_hire_notify_log_id_seq from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- C. 業績月最終點數（行政績效中心「月結」寫入）
-- ─────────────────────────────────────────────
create table if not exists public.admin_perf_month_result (
  perf_month text not null check (perf_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),  -- 業績月：上月29日～本月28日，標本月
  staff_name text not null,
  points int not null default 0,
  finalized boolean not null default false,   -- true＝當月點數已確定，才會拿來判斷未達標
  source text not null default '',
  updated_at timestamptz not null default now(),
  primary key (perf_month, staff_name)
);
alter table public.admin_perf_month_result add column if not exists closed_by text not null default '';  -- 月結者姓名
alter table public.admin_perf_month_result enable row level security;
revoke all on table public.admin_perf_month_result from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- D. 滿月排程表（人力明細異動時由 trigger 維護）
-- ─────────────────────────────────────────────
create table if not exists public.admin_hire_milestone_schedule (
  id bigserial primary key,
  staff_name text not null,
  office text not null,
  n int not null check (n between 1 and 12),       -- 滿 n 個月（預設 1..4）
  due_date date not null,                          -- 到職日 + n 個月
  hire_date date not null,                         -- 排程時的到職日快照
  status text not null default 'pending' check (status in ('pending', 'sent', 'skipped', 'cancelled')),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_hire_milestone_schedule_uniq unique (staff_name, office, n)
);
create index if not exists admin_hire_milestone_schedule_due_idx
  on public.admin_hire_milestone_schedule (status, due_date);
alter table public.admin_hire_milestone_schedule enable row level security;
revoke all on table public.admin_hire_milestone_schedule from public, anon, authenticated;
revoke all on sequence public.admin_hire_milestone_schedule_id_seq from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- E. 共用發送：項目 × 處長 → 組訊息 → 測試模式合併 → 發送 → 寫 log（滿月與未達標共用）
--   p_items：[{kind, staff, office, period, ...}]
--     hire_month 另需 n, hireDate, due（可帶 schedId）；miss_target 另需 perfMonth, points。
--   p_dry = true：只回傳會發什麼，不發 LINE、不寫紀錄。
--   回傳 todo：每個「項目×處長」一筆，含 outcome（already／not_found／sent／failed／dry）與 delivered
--     （訊息已成功送出或先前已發過；滿月用它決定排程列是否改 sent）。
-- ─────────────────────────────────────────────
create or replace function public.admin_hire_notify_send(p_items jsonb, p_dry boolean, p_today date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_dry boolean := coalesce(p_dry, true);
  v_today date := coalesce(p_today, (now() at time zone 'Asia/Taipei')::date);
  v_cfg jsonb := public.admin_hire_notify_cfg();
  v_enabled boolean;
  v_test boolean;
  v_mode text;
  v_test_name text;
  v_new_months int;
  v_stage1 int;
  v_owner_ok boolean := false;
  v_url constant text := 'https://toolbox.skyfunsystem.com/?page=admin-points';
  v_todo jsonb := '[]'::jsonb;     -- 項目 × 處長（含 alreadySent、idx）
  v_out jsonb := '{}'::jsonb;      -- idx → {outcome, delivered}
  v_warn jsonb := '[]'::jsonb;
  v_chunks jsonb := '[]'::jsonb;   -- 要發的訊息：[{to, text, items}]
  v_msgs jsonb := '[]'::jsonb;     -- 回傳用：[{to, text, ok, error}]
  v_cur_to text := null;
  v_buf text := '';
  v_buf_items jsonb := '[]'::jsonb;
  v_to text;
  v_block text;
  v_greet text;
  v_text text;
  v_header text;
  v_push json;
  v_ok boolean;
  v_err text;
  v_status text;
  v_sent int := 0;
  v_due date;
  v_hd date;
  r record;
  c jsonb;
  it jsonb;
begin
  v_enabled := (v_cfg->>'enabled')::boolean;
  v_test := (v_cfg->>'test')::boolean;
  v_mode := v_cfg->>'mode';
  v_test_name := v_cfg->>'testName';
  v_new_months := (v_cfg->>'newMonths')::int;
  v_stage1 := (v_cfg->>'stage1')::int;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    p_items := '[]'::jsonb;
  end if;

  if not v_enabled and not v_dry then
    return jsonb_build_object('ok', true, 'dry', false, 'skipped', 'disabled', 'testMode', v_test,
      'todo', '[]'::jsonb, 'warnings', '[]'::jsonb, 'messages', '[]'::jsonb, 'sent', 0);
  end if;
  if not v_enabled then
    v_warn := v_warn || to_jsonb('設定 enabled 不是 on：正式執行時會直接略過（以下為 dry-run 預覽）'::text);
  end if;

  -- 測試模式：先確認測試收件人帳號存在；找不到就什麼都不發（絕不改發別人）
  if v_test then
    select exists (
      select 1 from public.toolbox_accounts a
      where a.status = 'active' and trim(coalesce(nullif(a.name, ''), a.username)) = v_test_name
    ) into v_owner_ok;
    if not v_owner_ok then
      if not v_dry then
        return jsonb_build_object('ok', false, 'dry', false, 'testMode', true, 'testRecipient', v_test_name,
          'error', format('找不到測試收件人帳號：%s（admin_hire_notify_settings.test_recipient_name），未發送任何通知', v_test_name),
          'todo', '[]'::jsonb, 'warnings', '[]'::jsonb, 'messages', '[]'::jsonb, 'sent', 0);
      end if;
      v_warn := v_warn || to_jsonb(format('找不到測試收件人帳號：%s；正式執行時不會發送任何通知', v_test_name));
    end if;
  end if;

  if not v_dry then
    -- 同時只允許一個發送（月結、29 日備援、滿月 job 可能同時跑）；去重檢查在拿到鎖之後
    perform pg_advisory_xact_lock(hashtext('admin_hire_notify_send'));
    -- 紀錄保留 180 天
    delete from public.admin_hire_notify_log where created_at < now() - interval '180 days';
  end if;

  -- 每一項 × 該營業處的處長（office 完全相等；一處多位處長就各一筆；找不到處長 intended=''）
  select coalesce(jsonb_agg(x.item || jsonb_build_object('idx', x.rn) order by x.rn), '[]'::jsonb)
    into v_todo
  from (
    select
      t.item || jsonb_build_object(
        'intended', coalesce(m.name, ''),
        'found', m.name is not null,
        'lineBound', coalesce(m.line_bound, false),
        'alreadySent', exists (
          select 1 from public.admin_hire_notify_log l
          where l.kind = t.item->>'kind'
            and l.staff_name = t.item->>'staff'
            and l.office = t.item->>'office'
            and l.period = t.item->>'period'
            and l.intended_name = coalesce(m.name, '')
            and l.mode = v_mode
            and l.status = 'sent'
        )
      ) as item,
      row_number() over (
        order by coalesce(m.name, ''), t.item->>'office', t.item->>'kind', t.item->>'staff', t.item->>'period'
      ) as rn
    from jsonb_array_elements(p_items) as t(item)
    left join public.admin_points_office_managers() as m on m.office = t.item->>'office'
  ) x;

  -- 組訊息：正式模式每位處長一則（同次多筆合併）；測試模式全部合併給測試收件人。太長就分則。
  for r in
    select e.item, e.ord
    from jsonb_array_elements(v_todo) with ordinality as e(item, ord)
    order by e.ord
  loop
    it := r.item;

    if (it->>'alreadySent')::boolean then
      v_out := v_out || jsonb_build_object(it->>'idx', jsonb_build_object('outcome', 'already', 'delivered', true));
      continue;
    end if;

    -- 正式模式找不到處長：不發，記 not_found（滿月會在重試天數內隔天再試）
    if not v_test and not (it->>'found')::boolean then
      v_warn := v_warn || to_jsonb(format('找不到 %s 的處長：%s 的通知（%s）未發送', it->>'office', it->>'staff', it->>'period'));
      if not v_dry then
        insert into public.admin_hire_notify_log (kind, staff_name, office, period, intended_name, mode, status, reason, sent_to)
        values (it->>'kind', it->>'staff', it->>'office', it->>'period', '', v_mode, 'not_found', '找不到該營業處的處長帳號', '')
        on conflict (kind, staff_name, office, period, intended_name, mode) do update
          set status = excluded.status, reason = excluded.reason, sent_to = excluded.sent_to, created_at = now()
          where public.admin_hire_notify_log.status <> 'sent';
      end if;
      v_out := v_out || jsonb_build_object(it->>'idx', jsonb_build_object('outcome', 'not_found', 'delivered', false));
      continue;
    end if;

    v_to := case when v_test then v_test_name else it->>'intended' end;
    v_greet := case when (it->>'found')::boolean then (it->>'intended') || '處長 您好：'
                    else (it->>'office') || '處長 您好：' end;
    v_hd := (it->>'hireDate')::date;

    if it->>'kind' = 'hire_month' then
      v_due := (it->>'due')::date;
      v_block := format(E'🆕 新人入職滿 %s 個月提醒\n%s\n貴處行政 %s（%s）於 %s 到職，%s滿 %s 個月。（新人觀察期共 %s 個月）',
        it->>'n', v_greet, it->>'staff', it->>'office', to_char(v_hd, 'YYYY/FMMM/FMDD'),
        case when v_due = v_today then '今天' else '已於 ' || to_char(v_due, 'YYYY/FMMM/FMDD') || ' ' end,
        it->>'n', v_new_months);
    else
      v_block := format(E'⚠️ 行政當月未達標提醒（%s年%s月業績月）\n%s\n貴處行政 %s 本業績月累積 %s 點，未達第一階段 %s 點。',
        substr(it->>'perfMonth', 1, 4)::int - 1911, substr(it->>'perfMonth', 6, 2)::int,
        v_greet, it->>'staff', it->>'points', v_stage1);
    end if;

    if v_test then
      v_block := format(E'▌原本應通知：%s %s\n', it->>'office',
                   case when (it->>'found')::boolean then it->>'intended' else '（找不到處長，缺口）' end)
                 || v_block;
    end if;

    -- 換收件人或太長（LINE 單則上限 5000 字）就先收成一則
    if v_cur_to is not null and (v_cur_to <> v_to or length(v_buf) + length(v_block) > 3800) then
      v_chunks := v_chunks || jsonb_build_array(jsonb_build_object('to', v_cur_to, 'text', v_buf, 'items', v_buf_items));
      v_buf := '';
      v_buf_items := '[]'::jsonb;
    end if;
    v_cur_to := v_to;
    v_buf := v_buf || case when v_buf = '' then '' else E'\n\n—\n\n' end || v_block;
    v_buf_items := v_buf_items || jsonb_build_array(it);
  end loop;
  if v_cur_to is not null then
    v_chunks := v_chunks || jsonb_build_array(jsonb_build_object('to', v_cur_to, 'text', v_buf, 'items', v_buf_items));
  end if;

  v_header := case when v_test
                   then E'【測試模式】行政新人滿月／未達標通知\n（只發給你，沒有通知真正的處長）\n\n'
                   else '' end;

  -- 發送（dry 只回傳訊息全文）
  for c in select value from jsonb_array_elements(v_chunks)
  loop
    v_text := v_header || (c->>'text') || E'\n\n工具箱：' || v_url;

    if v_dry then
      v_msgs := v_msgs || jsonb_build_array(jsonb_build_object('to', c->>'to', 'text', v_text));
    else
      v_push := public.admin_points_line_push(c->>'to', v_text);
      v_err := coalesce(v_push->>'error', '');
      v_ok := coalesce((v_push->>'recipients')::int, 0) > 0 and v_err = '';
      v_msgs := v_msgs || jsonb_build_array(jsonb_build_object('to', c->>'to', 'text', v_text, 'ok', v_ok, 'error', v_err));
    end if;

    for it in select value from jsonb_array_elements(c->'items')
    loop
      if v_dry then
        v_out := v_out || jsonb_build_object(it->>'idx', jsonb_build_object('outcome', 'dry', 'delivered', false));
        continue;
      end if;
      -- 測試模式的缺口項目（找不到處長）：已列在測試訊息，但仍記 not_found 提醒補處長帳號
      v_status := case when not v_ok then 'failed'
                       when not (it->>'found')::boolean then 'not_found'
                       else 'sent' end;
      insert into public.admin_hire_notify_log (kind, staff_name, office, period, intended_name, mode, status, reason, sent_to)
      values (
        it->>'kind', it->>'staff', it->>'office', it->>'period', coalesce(it->>'intended', ''), v_mode, v_status,
        case when not v_ok then 'LINE 發送失敗：' || v_err
             when not (it->>'found')::boolean then '找不到該營業處的處長帳號（測試模式已列在測試訊息）'
             else '' end,
        c->>'to'
      )
      on conflict (kind, staff_name, office, period, intended_name, mode) do update
        set status = excluded.status, reason = excluded.reason, sent_to = excluded.sent_to, created_at = now()
        where public.admin_hire_notify_log.status <> 'sent';
      v_out := v_out || jsonb_build_object(it->>'idx',
        jsonb_build_object('outcome', v_status, 'delivered', v_ok, 'sentTo', c->>'to'));
      if v_status = 'sent' then
        v_sent := v_sent + 1;
      end if;
    end loop;
  end loop;

  -- 把每項的結果併回 todo
  select coalesce(jsonb_agg(e.item || coalesce(v_out->(e.item->>'idx'), '{}'::jsonb) order by e.ord), '[]'::jsonb)
    into v_todo
  from jsonb_array_elements(v_todo) with ordinality as e(item, ord);

  return jsonb_build_object(
    'ok', true,
    'dry', v_dry,
    'today', v_today,
    'enabled', v_enabled,
    'testMode', v_test,
    'testRecipient', case when v_test then v_test_name else null end,
    'todo', v_todo,
    'warnings', v_warn,
    'messages', v_msgs,
    'sent', v_sent
  );
end;
$function$;
revoke all on function public.admin_hire_notify_send(jsonb, boolean, date) from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- F. 新人滿月：排程表維護
-- ─────────────────────────────────────────────

/** 依目前人力明細「應有」的滿月排程（p_name null＝全部）；到職日空白者不排 */
create or replace function public.admin_hire_milestone_desired(p_name text)
returns table (staff_name text, office text, n int, due_date date, hire_date date)
language sql
stable
security definer
set search_path = public
as $function$
  select s.name, s.office, g.n, (s.hire_date + make_interval(months => g.n))::date, s.hire_date
  from public.admin_hire_notify_scope() s
  cross join generate_series(1, (public.admin_hire_notify_cfg()->>'newMonths')::int) as g(n)
  where s.hire_date is not null
    and (p_name is null or s.name = trim(p_name));
$function$;
revoke all on function public.admin_hire_milestone_desired(text) from public, anon, authenticated;

/**
 * 同步某一個人（p_name null＝全部）的滿月排程：
 *   - 應有且滿月日 >= 今天（台北）：建立或更新為 pending（到職日改了就更新 due_date）。
 *   - 應有但滿月日已過：原本就 pending 且滿月日沒變 → 保留 pending（job 晚跑仍可補發）；其他 → skipped（不補發）。
 *     新建時滿月日已過的不建立。
 *   - 已 sent 的列一律不動。
 *   - 不應有（離職、刪除、改成租賃管理部、部別不在 regions、營業處改了的舊處、到職日清空）：pending → cancelled。
 *   p_rearm = true：完成後重排下一個 job。
 */
create or replace function public.admin_hire_milestone_sync(p_name text, p_rearm boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_all boolean := p_name is null;
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_cancel int := 0;
  v_upd int := 0;
  v_ins int := 0;
  v_rearm jsonb := null;
begin
  if not v_all and v_name is null then
    return jsonb_build_object('ok', true, 'skipped', '姓名空白');
  end if;
  perform pg_advisory_xact_lock(hashtext('admin_hire_milestone'));

  -- 1) 已不在應有清單的 pending → cancelled
  update public.admin_hire_milestone_schedule t
     set status = 'cancelled',
         note = '已不在通知範圍（離職／刪除／改部別或營業處／到職日空白／觀察期縮短）',
         updated_at = now()
   where t.status = 'pending'
     and (v_all or t.staff_name = v_name)
     and not exists (
       select 1 from public.admin_hire_milestone_desired(v_name) d
       where d.staff_name = t.staff_name and d.office = t.office and d.n = t.n
     );
  get diagnostics v_cancel = row_count;

  -- 2) 已有的列（非 sent）依目前到職日更新
  with d as (
    select * from public.admin_hire_milestone_desired(v_name)
  ), calc as (
    select t.id, d.due_date, d.hire_date,
           case when d.due_date >= v_today then 'pending'
                when t.status = 'pending' and t.due_date = d.due_date then 'pending'
                else 'skipped' end as new_status
    from public.admin_hire_milestone_schedule t
    join d on d.staff_name = t.staff_name and d.office = t.office and d.n = t.n
    where t.status <> 'sent'
  )
  update public.admin_hire_milestone_schedule t
     set due_date = c.due_date,
         hire_date = c.hire_date,
         status = c.new_status,
         note = case when c.new_status = 'skipped' then '滿月日已過，不補發' else '' end,
         updated_at = now()
    from calc c
   where t.id = c.id
     and (t.status, t.due_date, t.hire_date) is distinct from (c.new_status, c.due_date, c.hire_date);
  get diagnostics v_upd = row_count;

  -- 3) 還沒有列、滿月日 >= 今天的 → 新建 pending（已過的不建）
  insert into public.admin_hire_milestone_schedule (staff_name, office, n, due_date, hire_date, status)
  select d.staff_name, d.office, d.n, d.due_date, d.hire_date, 'pending'
  from public.admin_hire_milestone_desired(v_name) d
  where d.due_date >= v_today
  on conflict (staff_name, office, n) do nothing;
  get diagnostics v_ins = row_count;

  if coalesce(p_rearm, true) then
    v_rearm := public.admin_hire_milestone_rearm(false);
  end if;

  return jsonb_build_object('ok', true, 'name', v_name, 'today', v_today,
    'cancelled', v_cancel, 'updated', v_upd, 'inserted', v_ins, 'rearm', v_rearm);
end;
$function$;
revoke all on function public.admin_hire_milestone_sync(text, boolean) from public, anon, authenticated;

/**
 * 重排唯一的 pg_cron job「admin-hire-milestone-next」，指向下一個要跑的時間（台北 09:00＝UTC 01:00）。
 *   cron 運算式沒有年份：一律用 `分 時 日 月 *`（UTC）。若同一個 月/日 在下一個 due 之前先出現（一年以上後的 due），
 *   job 會提早觸發；fire() 只處理 due_date <= 今天 的項目，提早觸發時什麼都不發，只再重排（運算式不變就不動）。
 *   - 沒有 pending：移除 job。
 *   - 最早的 pending 在未來：該日 09:00。
 *   - 有 due <= 今天 的 pending：
 *       p_after_fire（剛跑完仍沒發成功）→ 明天 09:00 重試；
 *       否則現在（台北）早於 08:58 → 今天 09:00；已過 → 一次性排在「現在取整分 + 3 分鐘」（至少 2 分鐘後）。
 *       一次性時間由完整時間戳換成 UTC 再取 分/時/日/月，跨 UTC 午夜、跨月、跨年都正確。
 *   - 設定 milestone_cron 不是 on：不建立 job（並移除既有的），排程表照常維護。
 *   cron.* 失敗只 raise warning，不拋錯。
 */
create or replace function public.admin_hire_milestone_rearm(p_after_fire boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_job constant text := 'admin-hire-milestone-next';
  v_cmd constant text := 'select public.admin_hire_milestone_fire()';
  v_now_tpe timestamp := now() at time zone 'Asia/Taipei';
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_next date;
  v_overdue boolean;
  v_target timestamp;   -- 台北時間（不含時區）
  v_utc timestamp;      -- UTC（不含時區）
  v_expr text;
  v_how text;
  v_old_expr text;
  v_old_cmd text;
  v_old_cnt int := 0;
begin
  select min(s.due_date) filter (where s.due_date > v_today),
         coalesce(bool_or(s.due_date <= v_today), false)
    into v_next, v_overdue
  from public.admin_hire_milestone_schedule s
  where s.status = 'pending';
  v_overdue := coalesce(v_overdue, false);

  if not coalesce((public.admin_hire_notify_cfg()->>'milestoneCron')::boolean, false)
     or (v_next is null and not v_overdue) then
    begin
      perform cron.unschedule(j.jobid) from cron.job j where j.jobname = v_job;
    exception when others then
      raise warning 'admin_hire_milestone_rearm: 移除 % 失敗：%', v_job, sqlerrm;
      return jsonb_build_object('ok', false, 'armed', false, 'error', sqlerrm);
    end;
    return jsonb_build_object('ok', true, 'armed', false,
      'reason', case when v_next is null and not v_overdue then '沒有待發的滿月通知，已移除排程'
                     else '設定 milestone_cron 不是 on（schedule.sql 才會開啟），未建立排程' end,
      'nextDue', v_next, 'overdue', v_overdue);
  end if;

  if v_overdue then
    if coalesce(p_after_fire, false) then
      v_target := (v_today + 1) + time '09:00';
      v_how := '有已到期但未發成功的項目：明天 09:00 重試';
    elsif v_now_tpe < v_today + time '08:58' then
      v_target := v_today + time '09:00';
      v_how := '今天有到期項目：今天 09:00';
    else
      v_target := date_trunc('minute', v_now_tpe) + interval '3 minutes';
      v_how := '今天有到期項目且已過 09:00：一次性排在 2～3 分鐘後';
    end if;
  else
    v_target := v_next + time '09:00';
    v_how := '下一個滿月日 09:00';
  end if;

  v_utc := (v_target at time zone 'Asia/Taipei') at time zone 'UTC';
  v_expr := format('%s %s %s %s *',
    extract(minute from v_utc)::int, extract(hour from v_utc)::int,
    extract(day from v_utc)::int, extract(month from v_utc)::int);

  begin
    select count(*) into v_old_cnt from cron.job j where j.jobname = v_job;
    select j.schedule, j.command into v_old_expr, v_old_cmd
      from cron.job j where j.jobname = v_job order by j.jobid desc limit 1;
    if v_old_cnt = 1 and v_old_expr = v_expr and v_old_cmd = v_cmd then
      return jsonb_build_object('ok', true, 'armed', true, 'unchanged', true,
        'targetTaipei', to_char(v_target, 'YYYY-MM-DD HH24:MI'), 'cron', v_expr, 'how', v_how);
    end if;
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = v_job;
    perform cron.schedule(v_job, v_expr, v_cmd);
  exception when others then
    raise warning 'admin_hire_milestone_rearm: 排程 % (%) 失敗：%', v_job, v_expr, sqlerrm;
    return jsonb_build_object('ok', false, 'armed', false, 'error', sqlerrm,
      'targetTaipei', to_char(v_target, 'YYYY-MM-DD HH24:MI'), 'cron', v_expr);
  end;

  return jsonb_build_object('ok', true, 'armed', true,
    'targetTaipei', to_char(v_target, 'YYYY-MM-DD HH24:MI'), 'cron', v_expr, 'how', v_how);
end;
$function$;
revoke all on function public.admin_hire_milestone_rearm(boolean) from public, anon, authenticated;

/**
 * 滿月通知主程式：處理排程表 status='pending' 且 due_date <= 今天（台北）的項目。
 *   p_dry = true（預設）：只預覽，不同步、不發、不寫紀錄；p_today 可指定模擬日期（只在 dry 有效）。
 *   p_dry = false：先全體 sync（防 trigger 漏掉）→ 超過重試天數的 pending 標 skipped → 發送 → 成功的排程列標 sent。
 */
create or replace function public.admin_hire_milestone_run(p_dry boolean default true, p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_dry boolean := coalesce(p_dry, true);
  v_today date := case when coalesce(p_dry, true)
                       then coalesce(p_today, (now() at time zone 'Asia/Taipei')::date)
                       else (now() at time zone 'Asia/Taipei')::date end;
  v_cfg jsonb := public.admin_hire_notify_cfg();
  v_items jsonb;
  v_res jsonb;
  v_sync jsonb := null;
  v_retry_skipped int := 0;
  v_marked int := 0;
begin
  if not v_dry then
    if not (v_cfg->>'enabled')::boolean then
      return jsonb_build_object('ok', true, 'dry', false, 'today', v_today, 'skipped', 'disabled', 'sent', 0);
    end if;
    perform pg_advisory_xact_lock(hashtext('admin_hire_milestone'));
    v_sync := public.admin_hire_milestone_sync(null, false);
    update public.admin_hire_milestone_schedule s
       set status = 'skipped',
           note = format('滿月日後 %s 天仍未發送成功，停止重試', v_cfg->>'retryDays'),
           updated_at = now()
     where s.status = 'pending'
       and s.due_date < v_today - (v_cfg->>'retryDays')::int;
    get diagnostics v_retry_skipped = row_count;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', 'hire_month',
           'staff', s.staff_name,
           'office', s.office,
           'period', 'M' || s.n,
           'n', s.n,
           'hireDate', s.hire_date,
           'due', s.due_date,
           'schedId', s.id
         ) order by s.office, s.staff_name, s.n), '[]'::jsonb)
    into v_items
  from public.admin_hire_milestone_schedule s
  where s.status = 'pending' and s.due_date <= v_today;

  v_res := public.admin_hire_notify_send(v_items, v_dry, v_today);

  -- 排程列的每位處長都已送達（或先前已發過）才標 sent；正式模式找不到處長、LINE 失敗 → 維持 pending，隔天重試
  if not v_dry and coalesce((v_res->>'ok')::boolean, false) and v_res->>'skipped' is null then
    update public.admin_hire_milestone_schedule s
       set status = 'sent', note = '', updated_at = now()
     where s.status = 'pending'
       and s.id in (
         select (e->>'schedId')::bigint
         from jsonb_array_elements(coalesce(v_res->'todo', '[]'::jsonb)) as e
         where e ? 'schedId'
         group by (e->>'schedId')::bigint
         having bool_and(coalesce((e->>'delivered')::boolean, false))
       );
    get diagnostics v_marked = row_count;
  end if;

  return v_res || jsonb_build_object(
    'kind', 'hire_month',
    'today', v_today,
    'due', jsonb_array_length(v_items),
    'markedSent', v_marked,
    'retrySkipped', v_retry_skipped,
    'sync', v_sync
  );
end;
$function$;
revoke all on function public.admin_hire_milestone_run(boolean, date) from public, anon, authenticated;

/** pg_cron「admin-hire-milestone-next」呼叫：發送到期項目 → 重排下一個日期。例外只記 warning。 */
create or replace function public.admin_hire_milestone_fire()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_run jsonb;
  v_arm jsonb;
begin
  begin
    v_run := public.admin_hire_milestone_run(false, null);
  exception when others then
    raise warning 'admin_hire_milestone_fire: 發送失敗：%', sqlerrm;
    v_run := jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  begin
    v_arm := public.admin_hire_milestone_rearm(true);
  exception when others then
    raise warning 'admin_hire_milestone_fire: 重排失敗：%', sqlerrm;
    v_arm := jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
  return jsonb_build_object('run', v_run, 'rearm', v_arm);
end;
$function$;
revoke all on function public.admin_hire_milestone_fire() from public, anon, authenticated;

/** 依目前人力明細重建全部排程並重排 job（backfill.sql 用；已 sent 不動、已過的滿月日不補發） */
create or replace function public.admin_hire_milestone_rebuild()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_sync jsonb;
begin
  v_sync := public.admin_hire_milestone_sync(null, true);
  return v_sync || jsonb_build_object(
    'pending', (select count(*) from public.admin_hire_milestone_schedule where status = 'pending'),
    'nextDue', (select min(due_date) from public.admin_hire_milestone_schedule where status = 'pending')
  );
end;
$function$;
revoke all on function public.admin_hire_milestone_rebuild() from public, anon, authenticated;

/** 人力明細異動 trigger：同步該人排程並重排 job。任何錯誤只 warning，絕不讓人力明細的寫入失敗。 */
create or replace function public.admin_hire_milestone_staff_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  begin
    if tg_op = 'INSERT' then
      perform public.admin_hire_milestone_sync(new.name, false);
    elsif tg_op = 'DELETE' then
      perform public.admin_hire_milestone_sync(old.name, false);
    else
      perform public.admin_hire_milestone_sync(old.name, false);
      if new.name is distinct from old.name then
        perform public.admin_hire_milestone_sync(new.name, false);
      end if;
    end if;
    perform public.admin_hire_milestone_rearm(false);
  exception when others then
    raise warning 'admin_hire_milestone_staff_trg (%): %', tg_op, sqlerrm;
  end;
  return null;
end;
$function$;
revoke all on function public.admin_hire_milestone_staff_trg() from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- G. 非新人當月未達標（以月結為準）
-- ─────────────────────────────────────────────

/** 寫入某業績月每人點數（整月覆寫；內部用）。整批檢查，任何一列不合法就整筆拒絕。 */
create or replace function public.admin_perf_month_result_write(
  p_month text,
  p_rows json,
  p_finalized boolean,
  p_source text,
  p_by text
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_month text := left(trim(coalesce(p_month, '')), 7);
  v_item json;
  v_name text;
  v_pts text;
  v_n int := 0;
begin
  if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    return json_build_object('ok', false, 'error', 'month 格式須 YYYY-MM');
  end if;
  if p_rows is null or json_typeof(p_rows) <> 'array' then
    return json_build_object('ok', false, 'error', 'rows 須為陣列');
  end if;
  if json_array_length(p_rows) = 0 then
    return json_build_object('ok', false, 'error', 'rows 是空的（不會清空整月點數）');
  end if;

  -- 先整批檢查：點數不合法就整筆拒絕（不可把壞資料當 0 點，否則會誤發未達標）
  for v_item in select * from json_array_elements(p_rows)
  loop
    if json_typeof(v_item) <> 'object' then
      return json_build_object('ok', false, 'error', 'rows 每一列須為物件 {name, points}');
    end if;
    v_name := trim(coalesce(v_item->>'name', v_item->>'staff_name', ''));
    v_pts := trim(coalesce(v_item->>'points', ''));
    if v_name = '' then
      return json_build_object('ok', false, 'error', '有一列沒有姓名');
    end if;
    if v_pts !~ '^-?\d{1,7}(\.\d+)?$' then
      return json_build_object('ok', false, 'error', format('%s 的點數不是數字：%s', v_name, v_pts));
    end if;
  end loop;

  delete from public.admin_perf_month_result where perf_month = v_month;
  for v_item in select * from json_array_elements(p_rows)
  loop
    insert into public.admin_perf_month_result (perf_month, staff_name, points, finalized, source, closed_by, updated_at)
    values (
      v_month,
      left(trim(coalesce(v_item->>'name', v_item->>'staff_name', '')), 40),
      round(trim(v_item->>'points')::numeric)::int,
      coalesce(p_finalized, false),
      left(coalesce(nullif(trim(coalesce(p_source, '')), ''), trim(coalesce(v_item->>'source', 'rpc'))), 40),
      left(trim(coalesce(p_by, '')), 40),
      now()
    )
    on conflict (perf_month, staff_name) do update set
      points = excluded.points,
      finalized = excluded.finalized,
      source = excluded.source,
      closed_by = excluded.closed_by,
      updated_at = now();
    v_n := v_n + 1;
  end loop;
  return json_build_object('ok', true, 'month', v_month, 'rows', v_n, 'finalized', coalesce(p_finalized, false));
end;
$function$;
revoke all on function public.admin_perf_month_result_write(text, json, boolean, text, text) from public, anon, authenticated;

/**
 * 未達標通知（某業績月）。
 *   - 業績月 YYYY-MM＝上月 29 日～本月 28 日；今天（台北）<= 28 日 → 尚未結束，不通知。
 *   - 該月沒有定案點數，或最後一次月結時間在 28 日（含）以前 → 記 pending 標記列（log），不發送。
 *   - 範圍內、非新人（到職日 + N 個月 <= 28 日）、點數 < stage1 才通知；一人跨多處 → 每處處長各一筆。
 *   p_dry = true（預設）：只預覽；p_today 只在 dry 有效。
 */
create or replace function public.admin_miss_target_notify(p_month text, p_dry boolean default true, p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_dry boolean := coalesce(p_dry, true);
  v_today date := case when coalesce(p_dry, true)
                       then coalesce(p_today, (now() at time zone 'Asia/Taipei')::date)
                       else (now() at time zone 'Asia/Taipei')::date end;
  v_cfg jsonb := public.admin_hire_notify_cfg();
  v_mode text;
  v_new_months int;
  v_stage1 int;
  v_month text := left(trim(coalesce(p_month, '')), 7);
  v_end date;
  v_cnt int;
  v_closed timestamptz;
  v_reason text := null;
  v_items jsonb;
  v_warn jsonb := '[]'::jsonb;
  v_res jsonb;
  v_marker constant text := '（整月尚未月結）';
begin
  v_mode := v_cfg->>'mode';
  v_new_months := (v_cfg->>'newMonths')::int;
  v_stage1 := (v_cfg->>'stage1')::int;

  if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    return jsonb_build_object('ok', false, 'error', 'month 格式須 YYYY-MM');
  end if;
  v_end := to_date(v_month || '-28', 'YYYY-MM-DD');

  if v_month < v_cfg->>'firstMonth' then
    return jsonb_build_object('ok', true, 'kind', 'miss_target', 'month', v_month, 'notified', false,
      'reason', format('%s 早於制度起算業績月 %s，不發未達標通知', v_month, v_cfg->>'firstMonth'));
  end if;
  if v_today <= v_end then
    return jsonb_build_object('ok', true, 'kind', 'miss_target', 'month', v_month, 'ended', false, 'notified', false,
      'reason', format('業績月尚未結束（%s 結束，%s 起才會通知）',
                       to_char(v_end, 'YYYY/FMMM/FMDD'), to_char(v_end + 1, 'YYYY/FMMM/FMDD')));
  end if;

  select count(*), max(r.updated_at) into v_cnt, v_closed
  from public.admin_perf_month_result r
  where r.perf_month = v_month and r.finalized;

  if v_cnt = 0 then
    v_reason := '尚未月結（沒有定案點數），未發未達標通知';
  elsif (v_closed at time zone 'Asia/Taipei')::date <= v_end then
    v_reason := format('最後一次月結在 %s（業績月尚未結束），未發未達標通知；請在 %s（含）以後再按一次月結',
                       to_char(v_closed at time zone 'Asia/Taipei', 'YYYY/FMMM/FMDD HH24:MI'),
                       to_char(v_end + 1, 'YYYY/FMMM/FMDD'));
  end if;

  if v_reason is not null then
    if not v_dry and (v_cfg->>'enabled')::boolean then
      insert into public.admin_hire_notify_log (kind, staff_name, office, period, intended_name, mode, status, reason, sent_to)
      values ('miss_target', v_marker, '', v_month, '', v_mode, 'pending', v_reason, '')
      on conflict (kind, staff_name, office, period, intended_name, mode) do update
        set status = 'pending', reason = excluded.reason, created_at = now();
    end if;
    return jsonb_build_object('ok', true, 'kind', 'miss_target', 'month', v_month, 'ended', true,
      'notified', false, 'pending', true, 'reason', v_reason,
      'testMode', (v_cfg->>'test')::boolean);
  end if;

  if not v_dry then
    delete from public.admin_hire_notify_log
     where kind = 'miss_target' and staff_name = v_marker and period = v_month and mode = v_mode;
  end if;

  -- 非新人且點數 < 第一階段
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', 'miss_target',
           'staff', s.name,
           'office', s.office,
           'period', v_month,
           'perfMonth', v_month,
           'points', pr.points,
           'hireDate', s.hire_date
         ) order by s.office, s.name), '[]'::jsonb)
    into v_items
  from public.admin_hire_notify_scope() s
  join public.admin_perf_month_result pr
    on pr.perf_month = v_month and trim(pr.staff_name) = s.name and pr.finalized
  where s.hire_date is not null
    and (s.hire_date + make_interval(months => v_new_months))::date <= v_end
    and pr.points < v_stage1;

  -- 到職日空白：無法判斷是否新人，不通知
  v_warn := v_warn || coalesce((
    select jsonb_agg(distinct format('到職日空白，未判斷是否未達標：%s（%s）', s.name, s.office))
    from public.admin_hire_notify_scope() s
    where s.hire_date is null
  ), '[]'::jsonb);
  -- 範圍內非新人卻沒有點數列：不通知
  v_warn := v_warn || coalesce((
    select jsonb_agg(distinct format('%s 業績月：%s 沒有月結點數，未判斷是否達標', v_month, s.name))
    from public.admin_hire_notify_scope() s
    where s.hire_date is not null
      and (s.hire_date + make_interval(months => v_new_months))::date <= v_end
      and not exists (
        select 1 from public.admin_perf_month_result pr
        where pr.perf_month = v_month and trim(pr.staff_name) = s.name and pr.finalized
      )
  ), '[]'::jsonb);

  v_res := public.admin_hire_notify_send(v_items, v_dry, v_today);
  return v_res || jsonb_build_object(
    'kind', 'miss_target',
    'month', v_month,
    'ended', true,
    'notified', not v_dry and coalesce((v_res->>'ok')::boolean, false) and v_res->>'skipped' is null,
    'missCount', jsonb_array_length(v_items),
    'warnings', coalesce(v_res->'warnings', '[]'::jsonb) || v_warn
  );
end;
$function$;
revoke all on function public.admin_miss_target_notify(text, boolean, date) from public, anon, authenticated;

/** 月結寫入後：業績月已結束才發未達標通知；通知失敗不影響已寫入的點數（內部用） */
create or replace function public.admin_perf_month_close_notify(p_month text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_month text := left(trim(coalesce(p_month, '')), 7);
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_end date;
begin
  if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    return jsonb_build_object('triggered', false, 'error', 'month 格式須 YYYY-MM');
  end if;
  v_end := to_date(v_month || '-28', 'YYYY-MM-DD');
  if v_today <= v_end then
    return jsonb_build_object('triggered', false, 'ended', false,
      'reason', format('業績月尚未結束（%s 結束）：這次只寫入點數、沒有發未達標通知。%s（含）以後再按一次月結才會通知。',
                       to_char(v_end, 'YYYY/FMMM/FMDD'), to_char(v_end + 1, 'YYYY/FMMM/FMDD')));
  end if;
  begin
    return jsonb_build_object('triggered', true) || public.admin_miss_target_notify(v_month, false, null);
  exception when others then
    raise warning 'admin_perf_month_close_notify(%): %', v_month, sqlerrm;
    return jsonb_build_object('triggered', false, 'ok', false, 'error', '未達標通知失敗：' || sqlerrm);
  end;
end;
$function$;
revoke all on function public.admin_perf_month_close_notify(text) from public, anon, authenticated;

/** 寫入端（Worker／後台，用總管密碼或 ops_alert_secret）：整月覆寫；p_finalized=true 且業績月已結束時也觸發未達標通知 */
create or replace function public.admin_perf_month_result_upsert(
  p_secret text,
  p_month text,
  p_rows json,
  p_finalized boolean default false
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_w json;
begin
  if not public.admin_points_ops_secret_ok(p_secret) then
    return json_build_object('ok', false, 'error', 'unauthorized');
  end if;
  v_w := public.admin_perf_month_result_write(p_month, p_rows, p_finalized, null, '');
  if coalesce((v_w->>'ok')::boolean, false) and coalesce(p_finalized, false) then
    return (v_w::jsonb || jsonb_build_object('notify', public.admin_perf_month_close_notify(v_w->>'month')))::json;
  end if;
  return v_w;
end;
$function$;
revoke all on function public.admin_perf_month_result_upsert(text, text, json, boolean) from public;
grant execute on function public.admin_perf_month_result_upsert(text, text, json, boolean) to anon, authenticated;

/**
 * 行政績效中心「月結」按鈕：寫入該業績月每人點數（finalized=true，source='行政績效中心月結'）；
 * 業績月已結束（台北今天 >= 29 日）且 p_notify 才發未達標通知。僅簡為倢、邱奕棋、黃怡婷（與前端 Core.isSupervisor 一致）。
 * p_rows：[{ "name": "王小明", "points": 263 }, ...]
 */
create or replace function public.admin_perf_month_close(
  p_token text,
  p_month text,
  p_rows json,
  p_notify boolean default true
)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid;
  v_name text;
  v_month text := left(trim(coalesce(p_month, '')), 7);
  v_w json;
  v_cfg jsonb := public.admin_hire_notify_cfg();
  v_notify jsonb;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱（登入逾時請重新登入）');
  end if;
  select trim(coalesce(nullif(trim(a.name), ''), a.username)) into v_name
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_name, '') not in ('簡為倢', '邱奕棋', '黃怡婷') then
    return json_build_object('ok', false, 'error', '僅簡為倢、邱奕棋、黃怡婷可以月結');
  end if;

  v_w := public.admin_perf_month_result_write(v_month, p_rows, true, '行政績效中心月結', v_name);
  if not coalesce((v_w->>'ok')::boolean, false) then
    return v_w;
  end if;

  if not coalesce(p_notify, true) then
    v_notify := jsonb_build_object('triggered', false, 'reason', '未要求通知（p_notify=false）：只寫入點數');
  else
    v_notify := public.admin_perf_month_close_notify(v_month);
  end if;

  return (v_w::jsonb || jsonb_build_object(
    'closedBy', v_name,
    'enabled', (v_cfg->>'enabled')::boolean,
    'testMode', (v_cfg->>'test')::boolean,
    'testRecipient', case when (v_cfg->>'test')::boolean then v_cfg->>'testName' else null end,
    'notify', v_notify
  ))::json;
end;
$function$;
revoke all on function public.admin_perf_month_close(text, text, json, boolean) from public;
grant execute on function public.admin_perf_month_close(text, text, json, boolean) to anon, authenticated;

/** 29 日備援（pg_cron「admin-miss-target-monthly」）：檢查剛結束的業績月；已通知過的因 log 去重不重發，未月結只記 pending */
create or replace function public.admin_miss_target_cron()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_month text;
begin
  -- 29 日起剛結束的是「本月」業績月；其他日子（手動補跑）則是上個月
  v_month := case when extract(day from v_today) >= 29 then to_char(v_today, 'YYYY-MM')
                  else to_char((date_trunc('month', v_today) - interval '1 day')::date, 'YYYY-MM') end;
  return public.admin_miss_target_notify(v_month, false, null);
exception when others then
  raise warning 'admin_miss_target_cron failed: %', sqlerrm;
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end;
$function$;
revoke all on function public.admin_miss_target_cron() from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- H. 人力明細 trigger（放最後：函式都建好才掛）
--    INSERT／DELETE 一律觸發；UPDATE 只在 姓名／到職日／狀態／部別／營業處／類別 改變時觸發。
-- ─────────────────────────────────────────────
drop trigger if exists admin_hire_milestone_staff_iud on public.admin_points_staff;
drop trigger if exists admin_hire_milestone_staff_upd on public.admin_points_staff;
create trigger admin_hire_milestone_staff_iud
  after insert or delete on public.admin_points_staff
  for each row execute function public.admin_hire_milestone_staff_trg();
create trigger admin_hire_milestone_staff_upd
  after update on public.admin_points_staff
  for each row
  when (
    old.name is distinct from new.name
    or old.hire_date is distinct from new.hire_date
    or old.status is distinct from new.status
    or old.region is distinct from new.region
    or old.office is distinct from new.office
    or old.kind is distinct from new.kind
  )
  execute function public.admin_hire_milestone_staff_trg();
