-- 台中行政「新人入職滿月通知」＋「非新人當月未達標通知」（待處長核准，尚未套用）
-- 處長原話：「台中的行政 如果新人入職 前四個月要通知該處長他入職滿一個月兩個月三個月四個月都要通知
--            租管部不用 然後不是新人如果當月沒達標也要通知該處長」
--
-- 本檔可重複執行（idempotent）；不含排程（排程在 schedule.sql，處長說「套用」才跑）。
-- 不寫任何密鑰。發送路徑全在資料庫內：admin_hire_notify_run → admin_points_line_push → pg_net → LINE。
-- 預設「測試模式」：所有通知合併成一則只發給 test_recipient_name（簡為倢），訊息註明「原本應通知：○○處 ○○○」；
-- 測試模式下找不到收件人帳號就什麼都不發（絕不改發別人）。
--
-- 前提（既有物件）：public.admin_points_staff、public.admin_points_office_managers()、
--   public.admin_points_line_push(text, text)、public.admin_points_ops_secret_ok(text)。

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
  ('enabled', 'on'),                   -- on＝排程會執行；其他值＝正式執行時直接略過
  ('test_mode', 'on'),                 -- on＝只發給 test_recipient_name（預設）；off＝才發給真正的處長（要處長說了才能改）
  ('test_recipient_name', '簡為倢'),    -- 測試模式收件人（以工具箱帳號姓名比對）
  ('regions', '台中'),                 -- 通知範圍的部別（admin_points_staff.region），逗號分隔；例：台中,彰化
  ('new_hire_months', '4'),            -- 新人觀察期幾個月（滿 1～N 個月各通知一次；也是「新人」定義）
  ('milestones_catchup_days', '7'),    -- 滿月日後幾天內仍補發（避免排程漏跑一天就漏通知）
  ('stage1_points', '250'),            -- 第一階段門檻（＝達標），與 js/admin-points-core.js STAGE_1 一致
  ('miss_catchup_days', '10'),         -- 業績月結束（28 日）後幾天內仍會發未達標通知
  ('first_perf_month', '2026-09')      -- 制度起算業績月（115年9月）；之前的月份不發未達標
on conflict (key) do nothing;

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
  status text not null check (status in ('sent', 'failed', 'not_found')),
  reason text not null default '',
  sent_to text not null default '',     -- 實際收件人（測試模式＝測試收件人）
  created_at timestamptz not null default now(),
  constraint admin_hire_notify_log_uniq unique (kind, staff_name, office, period, intended_name, mode)
);
create index if not exists admin_hire_notify_log_created_idx on public.admin_hire_notify_log (created_at);
alter table public.admin_hire_notify_log enable row level security;
revoke all on table public.admin_hire_notify_log from public, anon, authenticated;
revoke all on sequence public.admin_hire_notify_log_id_seq from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- C. 業績月最終點數（未達標通知的資料來源；寫入端待決定）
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
alter table public.admin_perf_month_result enable row level security;
revoke all on table public.admin_perf_month_result from public, anon, authenticated;

/** 寫入端（Worker 或後台）：整月覆寫某業績月每人點數。p_rows：[{ "name": "王小明", "points": 263 }, ...] */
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
  v_month text := left(trim(coalesce(p_month, '')), 7);
  v_item json;
  v_name text;
  v_pts text;
  v_n int := 0;
begin
  if not public.admin_points_ops_secret_ok(p_secret) then
    return json_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    return json_build_object('ok', false, 'error', 'month 格式須 YYYY-MM');
  end if;
  if p_rows is null or json_typeof(p_rows) <> 'array' then
    return json_build_object('ok', false, 'error', 'rows 須為陣列');
  end if;

  -- 先整批檢查：點數不合法就整筆拒絕（不可把壞資料當 0 點，否則會誤發未達標）
  for v_item in select * from json_array_elements(p_rows)
  loop
    v_name := trim(coalesce(v_item->>'name', v_item->>'staff_name', ''));
    v_pts := trim(coalesce(v_item->>'points', ''));
    if v_name = '' then
      return json_build_object('ok', false, 'error', '有一列沒有姓名');
    end if;
    if v_pts !~ '^-?\d+(\.\d+)?$' then
      return json_build_object('ok', false, 'error', format('%s 的點數不是數字：%s', v_name, v_pts));
    end if;
  end loop;

  delete from public.admin_perf_month_result where perf_month = v_month;
  for v_item in select * from json_array_elements(p_rows)
  loop
    insert into public.admin_perf_month_result (perf_month, staff_name, points, finalized, source, updated_at)
    values (
      v_month,
      left(trim(coalesce(v_item->>'name', v_item->>'staff_name', '')), 40),
      round(trim(v_item->>'points')::numeric)::int,
      coalesce(p_finalized, false),
      left(trim(coalesce(v_item->>'source', 'rpc')), 40),
      now()
    )
    on conflict (perf_month, staff_name) do update set
      points = excluded.points,
      finalized = excluded.finalized,
      source = excluded.source,
      updated_at = now();
    v_n := v_n + 1;
  end loop;
  return json_build_object('ok', true, 'month', v_month, 'rows', v_n, 'finalized', coalesce(p_finalized, false));
end;
$function$;
revoke all on function public.admin_perf_month_result_upsert(text, text, json, boolean) from public;
grant execute on function public.admin_perf_month_result_upsert(text, text, json, boolean) to anon, authenticated;

-- ─────────────────────────────────────────────
-- D. 主程式
--   p_dry = true（預設）：只回傳會發什麼（含訊息全文、原本應通知名單、warnings），不發 LINE、不寫紀錄。
--   p_dry = false：真的發送並寫紀錄（排程用）。
--   p_today：測試用，預設台北今天。
-- ─────────────────────────────────────────────
create or replace function public.admin_hire_notify_run(p_dry boolean default true, p_today date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_today date := coalesce(p_today, (now() at time zone 'Asia/Taipei')::date);
  v_cfg jsonb;
  v_enabled boolean;
  v_test boolean;
  v_mode text;
  v_test_name text;
  v_owner_ok boolean := false;
  v_regions text[];
  v_new_months int;
  v_catch int;
  v_stage1 int;
  v_miss_catch int;
  v_first_month text;
  v_url constant text := 'https://toolbox.skyfunsystem.com/?page=admin-points';
  v_scope jsonb := '[]'::jsonb;    -- 範圍內的 (姓名, 營業處, 到職日)
  v_hire jsonb := '[]'::jsonb;     -- 滿月項目
  v_months jsonb := '[]'::jsonb;   -- 要檢查未達標的業績月
  v_miss jsonb := '[]'::jsonb;     -- 未達標項目
  v_todo jsonb := '[]'::jsonb;     -- 項目 × 處長（含 alreadySent）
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
  -- 設定
  select coalesce(jsonb_object_agg(s.key, s.value), '{}'::jsonb) into v_cfg from public.admin_hire_notify_settings s;
  v_enabled := coalesce(v_cfg->>'enabled', 'on') = 'on';
  v_test := coalesce(v_cfg->>'test_mode', 'on') <> 'off';   -- 只有明確 off 才是正式模式
  v_mode := case when v_test then 'test' else 'live' end;
  v_test_name := trim(coalesce(nullif(trim(v_cfg->>'test_recipient_name'), ''), '簡為倢'));
  v_regions := array(
    select trim(x) from regexp_split_to_table(coalesce(v_cfg->>'regions', '台中'), '[,，、\s]+') as x
    where trim(x) <> ''
  );
  v_new_months := case when coalesce(v_cfg->>'new_hire_months', '') ~ '^\d+$'
                       then least(greatest((v_cfg->>'new_hire_months')::int, 1), 12) else 4 end;
  v_catch := case when coalesce(v_cfg->>'milestones_catchup_days', '') ~ '^\d+$'
                  then least((v_cfg->>'milestones_catchup_days')::int, 31) else 7 end;
  v_stage1 := case when coalesce(v_cfg->>'stage1_points', '') ~ '^\d+$'
                   then (v_cfg->>'stage1_points')::int else 250 end;
  v_miss_catch := case when coalesce(v_cfg->>'miss_catchup_days', '') ~ '^\d+$'
                       then least((v_cfg->>'miss_catchup_days')::int, 31) else 10 end;
  v_first_month := case when coalesce(v_cfg->>'first_perf_month', '') ~ '^\d{4}-(0[1-9]|1[0-2])$'
                        then v_cfg->>'first_perf_month' else '2026-09' end;

  if not v_enabled and not coalesce(p_dry, true) then
    return jsonb_build_object('ok', true, 'dry', false, 'today', v_today, 'skipped', 'disabled', 'sent', 0);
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
      if not coalesce(p_dry, true) then
        return jsonb_build_object('ok', false, 'dry', false, 'today', v_today, 'testMode', true,
          'error', format('找不到測試收件人帳號：%s（admin_hire_notify_settings.test_recipient_name），未發送任何通知', v_test_name),
          'sent', 0);
      end if;
      v_warn := v_warn || to_jsonb(format('找不到測試收件人帳號：%s；正式執行時不會發送任何通知', v_test_name));
    end if;
  end if;

  if not coalesce(p_dry, true) then
    -- 同時只允許一個執行（避免手動與排程同時跑造成重發）
    perform pg_advisory_xact_lock(hashtext('admin_hire_notify_run'));
    -- 紀錄保留 180 天
    delete from public.admin_hire_notify_log where created_at < now() - interval '180 days';
  end if;

  -- 範圍：在職、非工讀生、部別在設定內；營業處拆開，排除空白、租賃管理部、不以「處」結尾者（工讀生、駐府人員…）
  select coalesce(jsonb_agg(distinct jsonb_build_object('name', x.name, 'office', x.office, 'hire_date', x.hire_date)), '[]'::jsonb)
    into v_scope
  from (
    select trim(st.name) as name, trim(o.office) as office, st.hire_date
    from public.admin_points_staff st
    cross join lateral regexp_split_to_table(coalesce(st.office, ''), '[,，、\s]+') as o(office)
    where st.status = '在職'
      and coalesce(st.kind, '') <> '工讀生'
      and trim(coalesce(st.region, '')) = any(v_regions)
      and trim(coalesce(st.name, '')) <> ''
  ) x
  where x.office <> '' and x.office <> '租賃管理部' and x.office ~ '處$';

  -- 到職日空白：兩種通知都不發，列入 warnings
  v_warn := v_warn || coalesce((
    select jsonb_agg(distinct format('到職日空白，未判斷滿月／未達標：%s（%s）', s.name, s.office))
    from jsonb_to_recordset(v_scope) as s(name text, office text, hire_date date)
    where s.hire_date is null
  ), '[]'::jsonb);

  -- 1) 入職滿 N 個月（N = 1..new_hire_months）：今天 >= 滿月日，且在補發天數內
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', 'hire_month',
           'staff', s.name,
           'office', s.office,
           'period', 'M' || g.n,
           'n', g.n,
           'hireDate', s.hire_date,
           'due', (s.hire_date + make_interval(months => g.n))::date
         ) order by s.office, s.name, g.n), '[]'::jsonb)
    into v_hire
  from jsonb_to_recordset(v_scope) as s(name text, office text, hire_date date)
  cross join generate_series(1, v_new_months) as g(n)
  where s.hire_date is not null
    and v_today >= (s.hire_date + make_interval(months => g.n))::date
    and v_today - (s.hire_date + make_interval(months => g.n))::date <= v_catch;

  -- 2) 非新人當月未達標：只看已 finalized、>= 起算月、業績月已結束（28 日 < 今天）且在補發天數內的月份
  select coalesce(jsonb_agg(jsonb_build_object('m', m.perf_month, 'end_date', m.end_date) order by m.perf_month), '[]'::jsonb)
    into v_months
  from (
    select distinct r0.perf_month, to_date(r0.perf_month || '-28', 'YYYY-MM-DD') as end_date
    from public.admin_perf_month_result r0
    where r0.finalized
      and r0.perf_month ~ '^\d{4}-(0[1-9]|1[0-2])$'
      and r0.perf_month >= v_first_month
  ) m
  where m.end_date < v_today
    and v_today - m.end_date <= v_miss_catch;

  -- 「新人」＝ 到職日 + new_hire_months 個月 > 業績月結束日；新人不發未達標（他們收滿月通知）
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', 'miss_target',
           'staff', s.name,
           'office', s.office,
           'period', mm.m,
           'perfMonth', mm.m,
           'points', pr.points,
           'hireDate', s.hire_date
         ) order by mm.m, s.office, s.name), '[]'::jsonb)
    into v_miss
  from jsonb_to_recordset(v_months) as mm(m text, end_date date)
  cross join jsonb_to_recordset(v_scope) as s(name text, office text, hire_date date)
  join public.admin_perf_month_result pr
    on pr.perf_month = mm.m and trim(pr.staff_name) = s.name and pr.finalized
  where s.hire_date is not null
    and (s.hire_date + make_interval(months => v_new_months))::date <= mm.end_date
    and pr.points < v_stage1;

  -- 範圍內非新人卻沒有點數結果列：不通知，列入 warnings
  v_warn := v_warn || coalesce((
    select jsonb_agg(distinct format('%s 業績月：%s 沒有點數結果，未判斷是否達標', mm.m, s.name))
    from jsonb_to_recordset(v_months) as mm(m text, end_date date)
    cross join jsonb_to_recordset(v_scope) as s(name text, office text, hire_date date)
    where s.hire_date is not null
      and (s.hire_date + make_interval(months => v_new_months))::date <= mm.end_date
      and not exists (
        select 1 from public.admin_perf_month_result pr
        where pr.perf_month = mm.m and trim(pr.staff_name) = s.name and pr.finalized
      )
  ), '[]'::jsonb);

  -- 每一項 × 該營業處的處長（office 完全相等；一處多位處長就各一筆；找不到處長 intended=''）
  select coalesce(jsonb_agg(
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
           )
           order by coalesce(m.name, ''), t.item->>'office', t.item->>'kind', t.item->>'staff', t.item->>'period'
         ), '[]'::jsonb)
    into v_todo
  from jsonb_array_elements(v_hire || v_miss) as t(item)
  left join public.admin_points_office_managers() as m on m.office = t.item->>'office';

  -- 組訊息：正式模式每位處長一則（同次多筆合併）；測試模式全部合併給測試收件人。太長就分則。
  for r in
    select e.item, e.ord
    from jsonb_array_elements(v_todo) with ordinality as e(item, ord)
    where not (e.item->>'alreadySent')::boolean
    order by e.ord
  loop
    it := r.item;

    -- 正式模式找不到處長：不發，記 not_found（隔天可重試）
    if not v_test and not (it->>'found')::boolean then
      v_warn := v_warn || to_jsonb(format('找不到 %s 的處長：%s 的通知（%s）未發送', it->>'office', it->>'staff', it->>'period'));
      if not coalesce(p_dry, true) then
        insert into public.admin_hire_notify_log (kind, staff_name, office, period, intended_name, mode, status, reason, sent_to)
        values (it->>'kind', it->>'staff', it->>'office', it->>'period', '', v_mode, 'not_found', '找不到該營業處的處長帳號', '')
        on conflict (kind, staff_name, office, period, intended_name, mode) do update
          set status = excluded.status, reason = excluded.reason, sent_to = excluded.sent_to, created_at = now()
          where public.admin_hire_notify_log.status <> 'sent';
      end if;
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

    if coalesce(p_dry, true) then
      v_msgs := v_msgs || jsonb_build_array(jsonb_build_object('to', c->>'to', 'text', v_text));
      continue;
    end if;

    v_push := public.admin_points_line_push(c->>'to', v_text);
    v_err := coalesce(v_push->>'error', '');
    v_ok := coalesce((v_push->>'recipients')::int, 0) > 0 and v_err = '';
    v_msgs := v_msgs || jsonb_build_array(jsonb_build_object('to', c->>'to', 'text', v_text, 'ok', v_ok, 'error', v_err));

    for it in select value from jsonb_array_elements(c->'items')
    loop
      -- 測試模式的缺口項目：即使已列在測試訊息，仍記 not_found（隔天會再列出，提醒補處長帳號）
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
      if v_status = 'sent' then
        v_sent := v_sent + 1;
      end if;
    end loop;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'dry', coalesce(p_dry, true),
    'today', v_today,
    'enabled', v_enabled,
    'testMode', v_test,
    'testRecipient', case when v_test then v_test_name else null end,
    'regions', to_jsonb(v_regions),
    'perfMonthsChecked', v_months,
    'hireMonth', coalesce((select jsonb_agg(e) from jsonb_array_elements(v_todo) e where e->>'kind' = 'hire_month'), '[]'::jsonb),
    'missTarget', coalesce((select jsonb_agg(e) from jsonb_array_elements(v_todo) e where e->>'kind' = 'miss_target'), '[]'::jsonb),
    'warnings', v_warn,
    'messages', v_msgs,
    'sent', v_sent
  );
end;
$function$;
revoke all on function public.admin_hire_notify_run(boolean, date) from public, anon, authenticated;

-- ─────────────────────────────────────────────
-- E. 排程包裝（schedule.sql 用）：例外只記 warning，不讓排程中斷
-- ─────────────────────────────────────────────
create or replace function public.admin_hire_notify_cron()
returns void
language plpgsql
security definer
set search_path = public
as $function$
begin
  -- 第一個參數 false＝真的執行（run 預設是 dry-run，不可省略）。測試模式／開關仍由設定表決定。
  perform public.admin_hire_notify_run(false, null);
exception when others then
  raise warning 'admin_hire_notify_cron failed: %', sqlerrm;
end;
$function$;
revoke all on function public.admin_hire_notify_cron() from public, anon, authenticated;
