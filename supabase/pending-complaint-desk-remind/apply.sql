-- 客訴處理專區：回覆期限前 3 小時、以及到期當下再 LINE 提醒該處處長（待核准，尚未套用）
-- 新增 1 張紀錄表、5 個函式；寫入 toolbox_settings 一筆開關（預設 off）。
-- 不改客訴案件資料，不新增 pg_cron。排程沿用管報 Worker 既有 cron，見 README。
-- 依賴：complaint_desk_cases、toolbox_accounts、admin_points_line_push、
--       admin_qa_user_id、toolbox_check_admin、admin_points_ops_secret_ok、toolbox_settings。

insert into public.toolbox_settings (key, value)
values ('complaint_desk_remind_line', 'off')
on conflict (key) do nothing;

create table if not exists public.complaint_desk_remind_log (
  id bigserial primary key,
  case_id text not null,
  kind text not null check (kind in ('pre3h', 'overdue')),
  deadline_at timestamptz not null,
  sent_at timestamptz not null default now(),
  dry boolean not null default false,
  line_enabled boolean not null default false,
  status text not null default 'skipped',
  recipients integer not null default 0,
  managers text[] not null default '{}',
  not_bound text[] not null default '{}',
  error text not null default '',
  message text not null default ''
);
create index if not exists complaint_desk_remind_log_case_idx
  on public.complaint_desk_remind_log (case_id, sent_at desc);
create unique index if not exists complaint_desk_remind_log_uniq
  on public.complaint_desk_remind_log (case_id, kind, deadline_at)
  where dry = false and status in ('sent', 'no_manager');
alter table public.complaint_desk_remind_log enable row level security;
revoke all on public.complaint_desk_remind_log from anon, authenticated;
revoke all on sequence public.complaint_desk_remind_log_id_seq from anon, authenticated;

-- 前台 datetime-local（YYYY-MM-DDTHH:mm，臺灣時間、無時區）→ timestamptz
create or replace function public.complaint_desk_parse_deadline(p text)
returns timestamptz
language plpgsql
immutable
as $function$
declare
  v text := trim(coalesce(p, ''));
begin
  if v = '' then return null; end if;
  v := replace(v, ' ', 'T');
  if v ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' then
    v := v || ':00';
  end if;
  if v ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}' then
    return substring(v from 1 for 19)::timestamp AT TIME ZONE 'Asia/Taipei';
  end if;
  return null;
end;
$function$;

revoke all on function public.complaint_desk_parse_deadline(text) from public, anon, authenticated;

-- 與 complaint_desk_notify 相同：依處所找在職營業處經理姓名
create or replace function public.complaint_desk_office_managers(p_office text)
returns text[]
language sql
stable
security definer
set search_path = public
as $function$
  select case when left(trim(coalesce(p_office, '')), 20) = '' then array[]::text[]
    else coalesce((
      select array_agg(distinct trim(coalesce(nullif(a.name, ''), a.username)))
      from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(a.job_title, '')) = '營業處經理'
        and (
          trim(coalesce(a.team, '')) like '%' || left(trim(coalesce(p_office, '')), 20) || '%'
          or (
            public.complaint_desk_office_canon(p_office) = '新北二處'
            and (
              trim(coalesce(a.team, '')) like '%北二處%'
              or trim(coalesce(a.team, '')) like '%北三處%'
            )
          )
        )
    ), array[]::text[]) end;
$function$;

revoke all on function public.complaint_desk_office_managers(text) from public, anon, authenticated;

create or replace function public.complaint_desk_remind_due(p_dry boolean default true, p_now timestamptz default now())
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_dry boolean := coalesce(p_dry, true);
  v_line boolean := false;
  v_out jsonb := '[]'::jsonb;
  r record;
  v_due timestamptz;
  v_kind text;
  v_office text;
  v_names text[];
  v_name text;
  v_head text;
  v_msg text;
  v_place text;
  v_type text;
  v_deadline_text text;
  v_sent text[];
  v_miss text[];
  v_total int;
  v_n int;
  v_err text;
  v_status text;
  v_line_res json;
  v_done boolean;
begin
  if not pg_try_advisory_xact_lock(hashtext('complaint_desk_remind_due')) then
    return json_build_object('ok', true, 'skipped', true, 'reason', 'locked', 'dry', v_dry, 'at', v_now, 'list', '[]'::json);
  end if;

  select lower(trim(coalesce(s.value, 'off'))) in ('on', 'true', '1', 'yes')
    into v_line
  from public.toolbox_settings s
  where s.key = 'complaint_desk_remind_line';
  v_line := coalesce(v_line, false);

  for r in
    select c.id, c.data
    from public.complaint_desk_cases c
    where c.id not like 'cd-demo-%'
      and trim(coalesce(c.data->>'closed', '')) = ''
      and trim(coalesce(c.data->>'replied', '')) = ''
      and trim(coalesce(c.data->>'forwarded', '')) <> ''
  loop
    v_deadline_text := nullif(trim(coalesce(r.data#>>'{returned,deadline}', '')), '');
    if v_deadline_text is null then
      v_deadline_text := nullif(trim(coalesce(r.data->>'deadline', '')), '');
    end if;
    v_due := public.complaint_desk_parse_deadline(v_deadline_text);
    if v_due is null then
      continue;
    end if;

    if v_now >= v_due and v_now < v_due + interval '24 hours' then
      v_kind := 'overdue';
    elsif v_now >= v_due - interval '3 hours' and v_now < v_due then
      v_kind := 'pre3h';
    else
      continue;
    end if;

    select exists (
      select 1 from public.complaint_desk_remind_log l
      where l.case_id = r.id
        and l.kind = v_kind
        and l.deadline_at = v_due
        and l.dry = false
        and l.status in ('sent', 'no_manager')
    ) into v_done;
    if v_done then
      continue;
    end if;

    v_office := public.complaint_desk_office_canon(coalesce(r.data->>'office', ''));
    v_names := public.complaint_desk_office_managers(v_office);
    v_type := case when r.data->>'type' = 'internal' then '公司內部客訴' else '中心/公會客訴' end;
    v_head := case v_kind
      when 'pre3h' then '⏰ 客訴回覆期限將於 3 小時內到期，請主管儘速回覆'
      else '⚠️ 客訴已到回覆期限仍未回覆，請主管儘速處理'
    end;
    v_place := '';
    if coalesce(r.data->>'type', '') <> 'internal' then
      v_place := format(E'\n縣市／期數：%s・%s 期\n公會／機關：%s',
        left(trim(coalesce(r.data->>'city', '')), 20),
        left(trim(coalesce(r.data->>'phase', '')), 6),
        left(trim(coalesce(r.data->>'authority', '')), 30));
    end if;
    v_msg := format(
      E'%s\n類型：%s\n處所：%s　代管業務：%s\n媒合編號：%s%s\n地址：%s\n轉送主管：%s\n必須回覆時間：%s\nhttps://toolbox.skyfunsystem.com/',
      v_head, v_type, v_office, left(trim(coalesce(r.data->>'agent', '')), 40),
      left(trim(coalesce(r.data->>'match', '')), 60), v_place,
      left(trim(coalesce(r.data->>'address', '')), 120),
      coalesce(nullif(left(trim(coalesce(r.data->>'supervisor', '')), 40), ''), '尚未填寫'),
      to_char(v_due at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI')
    );

    v_sent := array[]::text[];
    v_miss := array[]::text[];
    v_total := 0;
    v_err := '';
    v_status := 'skipped';

    if coalesce(array_length(v_names, 1), 0) = 0 then
      v_status := 'no_manager';
      v_err := '找不到「' || coalesce(nullif(v_office, ''), '（未填處所）') || '」的處長（營業處經理）帳號';
    elsif v_dry or not v_line then
      v_status := 'skipped';
      v_err := case when v_dry then 'dry-run' else 'LINE 到期提醒目前已關閉' end;
    else
      foreach v_name in array v_names
      loop
        v_line_res := public.admin_points_line_push(v_name, v_msg);
        v_n := coalesce((v_line_res->>'recipients')::int, 0);
        if v_n > 0 then
          v_sent := v_sent || v_name;
          v_total := v_total + v_n;
        else
          v_miss := v_miss || v_name;
          if coalesce(v_line_res->>'error', '') <> '' then v_err := v_line_res->>'error'; end if;
        end if;
      end loop;
      if v_total > 0 then
        v_status := 'sent';
        if array_length(v_miss, 1) is null then v_err := ''; end if;
      else
        v_status := 'failed';
        v_err := coalesce(nullif(v_err, ''), '處長尚未綁定 LINE');
      end if;
    end if;

    if not v_dry and v_line and v_status in ('sent', 'no_manager', 'failed') then
      insert into public.complaint_desk_remind_log
        (case_id, kind, deadline_at, dry, line_enabled, status, recipients, managers, not_bound, error, message)
      values
        (r.id, v_kind, v_due, false, v_line, v_status, v_total, v_sent, v_miss, v_err, v_msg)
      on conflict do nothing;
    end if;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', r.id,
      'kind', v_kind,
      'deadline', to_char(v_due at time zone 'Asia/Taipei', 'YYYY-MM-DD"T"HH24:MI'),
      'office', v_office,
      'match', left(trim(coalesce(r.data->>'match', '')), 60),
      'supervisor', left(trim(coalesce(r.data->>'supervisor', '')), 40),
      'status', v_status,
      'recipients', v_total,
      'managers', to_jsonb(v_sent),
      'notBound', to_jsonb(v_miss),
      'error', v_err,
      'wouldSend', (v_status = 'skipped' and coalesce(array_length(v_names, 1), 0) > 0),
      'candidates', to_jsonb(v_names)
    ));
  end loop;

  return json_build_object(
    'ok', true,
    'dry', v_dry,
    'lineEnabled', v_line,
    'at', to_char(v_now at time zone 'Asia/Taipei', 'YYYY-MM-DD"T"HH24:MI'),
    'count', jsonb_array_length(v_out),
    'list', v_out
  );
end;
$function$;

revoke all on function public.complaint_desk_remind_due(boolean, timestamptz) from public, anon, authenticated;

create or replace function public.complaint_desk_remind_run(p_secret text, p_dry boolean default false)
returns json
language plpgsql
security definer
set search_path = public
as $function$
begin
  if not public.admin_points_ops_secret_ok(p_secret) then
    return json_build_object('ok', false, 'error', 'unauthorized');
  end if;
  return public.complaint_desk_remind_due(coalesce(p_dry, false), now());
end;
$function$;

revoke all on function public.complaint_desk_remind_run(text, boolean) from public;
grant execute on function public.complaint_desk_remind_run(text, boolean) to anon, authenticated;

create or replace function public.complaint_desk_remind_preview(p_token text, p_at text default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_team text;
  v_title text;
  v_now timestamptz;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if v_title = '工讀生'
     or not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
     )
  then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可預覽到期提醒');
  end if;
  v_now := public.complaint_desk_parse_deadline(p_at);
  if v_now is null then v_now := now(); end if;
  return public.complaint_desk_remind_due(true, v_now);
end;
$function$;

revoke all on function public.complaint_desk_remind_preview(text, text) from public;
grant execute on function public.complaint_desk_remind_preview(text, text) to anon, authenticated;

create or replace function public.complaint_desk_remind_set_line(p_secret text, p_on boolean)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_val text := case when coalesce(p_on, false) then 'on' else 'off' end;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', 'unauthorized');
  end if;
  insert into public.toolbox_settings (key, value)
  values ('complaint_desk_remind_line', v_val)
  on conflict (key) do update set value = excluded.value;
  return json_build_object('ok', true, 'lineEnabled', p_on);
end;
$function$;

revoke all on function public.complaint_desk_remind_set_line(text, boolean) from public, anon, authenticated;
