-- 客服計分表（客服專區）｜2026-12-21｜待核准，尚未套用到共用資料庫
-- 沿用行政計分表的功能，但對象全部是客服部，資料與 asb_*／msb_* 完全分開：
--   * 新表：csb_people／csb_projects／csb_entries／csb_month_scores／csb_editors（全部 RLS＋revoke，前端只能走 RPC）
--   * 新函式：csb_*（security definer, search_path = public）
--   * 只「呼叫」既有的 public.msb_require_user(p_token) 驗證登入，不修改它；不動任何 asb_*／msb_* 表、函式、資料。
-- 可重複套用（if not exists／create or replace／drop trigger if exists）。整份包在一個 transaction。
-- 依賴：public.toolbox_accounts(id, name, username, team, job_title, status)、public.msb_require_user(text)

begin;

-- ========== 1. 資料表 ==========
create table if not exists public.csb_people (
  id bigserial primary key,
  account_id uuid references public.toolbox_accounts(id) on delete set null,
  name text not null,
  job_title text not null default '',
  department text not null default '客服部',
  sort_order int not null default 0,
  active boolean not null default true,
  -- 設定頁「移除」過的帳號人員：名單同步不再自動加回（手動新增同名可再啟用）
  removed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists csb_people_account_uidx on public.csb_people (account_id) where account_id is not null;
create index if not exists csb_people_active_idx on public.csb_people (active, sort_order, id);
alter table public.csb_people enable row level security;
revoke all on public.csb_people from public, anon, authenticated;

create table if not exists public.csb_projects (
  id bigserial primary key,
  name text not null,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists csb_projects_active_idx on public.csb_projects (active, sort_order, id);
alter table public.csb_projects enable row level security;
revoke all on public.csb_projects from public, anon, authenticated;

create table if not exists public.csb_entries (
  id bigserial primary key,
  person_id bigint not null references public.csb_people(id) on delete restrict,
  project_id bigint not null references public.csb_projects(id) on delete restrict,
  score_date date not null,
  score numeric(10, 2) not null,
  item text not null default '',
  note text not null default '',
  created_by uuid references public.toolbox_accounts(id) on delete set null,
  created_by_name text not null default '',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists csb_entries_date_idx on public.csb_entries (score_date desc, id desc);
create index if not exists csb_entries_person_idx on public.csb_entries (person_id);
create index if not exists csb_entries_project_idx on public.csb_entries (project_id);
alter table public.csb_entries enable row level security;
revoke all on public.csb_entries from public, anon, authenticated;

create table if not exists public.csb_month_scores (
  id bigserial primary key,
  period_month text not null check (period_month ~ '^\d{4}-\d{2}$'),
  person_id bigint not null references public.csb_people(id) on delete restrict,
  account_id uuid references public.toolbox_accounts(id) on delete set null,
  name text not null,
  score numeric(12, 2),
  bonus numeric(12, 2),
  bonus_status text not null default '' check (bonus_status in ('', '未發放', '待發放', '已發放')),
  note text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.toolbox_accounts(id) on delete set null,
  unique (period_month, person_id)
);
create index if not exists csb_month_scores_month_idx on public.csb_month_scores (period_month, person_id);
alter table public.csb_month_scores enable row level security;
revoke all on public.csb_month_scores from public, anon, authenticated;

-- 可加減分的人（預設空；只有管理員四人可在設定頁勾選）
create table if not exists public.csb_editors (
  account_id uuid primary key references public.toolbox_accounts(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.csb_editors enable row level security;
revoke all on public.csb_editors from public, anon, authenticated;

-- 預設專案「一般加減分」
insert into public.csb_projects (name, sort_order, active)
select '一般加減分', 0, true
where not exists (select 1 from public.csb_projects where name = '一般加減分' and active);

-- ========== 2. 權限判斷（內部函式，不開放給前端） ==========

-- 【可調】誰可以「看全部」。總經理室（非工讀生）、營業主管職、行政／財務／客服部職稱含經理／部長／協理／副理／主管。
create or replace function public.csb_can_view_all(p_team text, p_job_title text)
returns boolean
language plpgsql
immutable
as $$
declare
  t text := trim(coalesce(p_team, ''));
  j text := trim(coalesce(p_job_title, ''));
begin
  if j ~ '工讀生' then
    return false;
  end if;
  if t = '總經理室' then
    return true;
  end if;
  if j in ('營業區協理', '區協理', '營業處經理', '處經理', '儲備處經理', '儲備營業處經理') then
    return true;
  end if;
  if t in ('行政管理部', '財務部', '客服部')
     and j ~ '(經理|部長|協理|副理|主管)' then
    return true;
  end if;
  return false;
end;
$$;

-- 管理員（可管理加減分權限名單；一律看全部、可編輯）
create or replace function public.csb_is_admin(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.status = 'active'
      and trim(coalesce(a.name, '')) in ('簡為倢', '邱奕棋', '黃怡婷', '蘇崇瑋')
  );
$$;

-- 呼叫者身分與權限。帳號不存在／停用 → 全部 false。
-- 看全部 = csb_can_view_all ∪ 管理員 ∪ csb_editors（能編輯的人必須看得到全部名單才能幫人加減分）
create or replace function public.csb_actor(
  p_uid uuid,
  out o_name text,
  out o_active boolean,
  out o_is_admin boolean,
  out o_can_all boolean,
  out o_can_edit boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_team text;
  v_title text;
begin
  o_active := false;
  o_is_admin := false;
  o_can_all := false;
  o_can_edit := false;
  select trim(coalesce(a.team, '')), trim(coalesce(a.job_title, '')),
         trim(coalesce(nullif(trim(coalesce(a.name, '')), ''), a.username, ''))
    into v_team, v_title, o_name
  from public.toolbox_accounts a
  where a.id = p_uid and a.status = 'active';
  if not found then
    return;
  end if;
  o_active := true;
  o_is_admin := public.csb_is_admin(p_uid);
  o_can_edit := o_is_admin or exists (select 1 from public.csb_editors e where e.account_id = p_uid);
  o_can_all := o_can_edit or public.csb_can_view_all(v_team, v_title);
end;
$$;

-- 職別排序：主管 → 組長 → 客服專員 → 其他
create or replace function public.csb_title_rank(p_job_title text)
returns int
language sql
immutable
as $$
  select case
    when trim(coalesce(p_job_title, '')) ~ '組長' then 2
    when trim(coalesce(p_job_title, '')) ~ '(主管|室長|協理|經理|部長|副理)' then 1
    when trim(coalesce(p_job_title, '')) ~ '(專員|客服)' then 3
    else 9
  end;
$$;

-- 確保預設專案存在，回傳其 id
create or replace function public.csb_default_project()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  select id into v_id from public.csb_projects
  where name = '一般加減分' and active
  order by sort_order, id limit 1;
  if v_id is null then
    insert into public.csb_projects (name, sort_order, active)
    values ('一般加減分', 0, true)
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- 名單同步（冪等）：toolbox_accounts 中 team = 客服部、active、職稱不含「工讀生」（空白職稱也納入）
--   * 新帳號 → 加入（若有同名、未綁帳號的手動人員恰好一位，改為綁定該列，不重複新增）
--   * 已綁帳號：姓名、職別跟著帳號；不再符合（停用／離開客服部／職稱含工讀生）→ active = false（不刪歷史）
--   * 設定頁移除過（removed = true）的不自動加回
--   * 手動新增（account_id 為空）的人員不受影響
create or replace function public.csb_sync_roster()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed int := 0;
  v_n int;
  r record;
  v_manual bigint;
  v_sort int;
begin
  -- 已綁帳號者：更新姓名／職別與在職狀態
  update public.csb_people p
  set name = x.nm,
      job_title = x.jt,
      active = x.ok and not p.removed,
      updated_at = now()
  from (
    select a.id,
           trim(coalesce(nullif(trim(coalesce(a.name, '')), ''), a.username, '')) as nm,
           trim(coalesce(a.job_title, '')) as jt,
           (a.status = 'active'
             and trim(coalesce(a.team, '')) = '客服部'
             and trim(coalesce(a.job_title, '')) !~ '工讀生') as ok
    from public.toolbox_accounts a
  ) x
  where p.account_id = x.id
    and (p.name is distinct from x.nm
         or p.job_title is distinct from x.jt
         or p.active is distinct from (x.ok and not p.removed));
  get diagnostics v_n = row_count;
  v_changed := v_changed + v_n;

  -- 新帳號
  for r in
    select a.id,
           trim(coalesce(nullif(trim(coalesce(a.name, '')), ''), a.username, '')) as nm,
           trim(coalesce(a.job_title, '')) as jt
    from public.toolbox_accounts a
    where a.status = 'active'
      and trim(coalesce(a.team, '')) = '客服部'
      and trim(coalesce(a.job_title, '')) !~ '工讀生'
      and not exists (select 1 from public.csb_people p where p.account_id = a.id)
    order by 2
  loop
    if r.nm = '' then
      continue;
    end if;
    v_manual := null;
    if (select count(*) from public.csb_people p
        where p.account_id is null and p.active and p.name = r.nm) = 1 then
      select p.id into v_manual from public.csb_people p
      where p.account_id is null and p.active and p.name = r.nm;
    end if;
    if v_manual is not null then
      update public.csb_people
      set account_id = r.id, job_title = r.jt, updated_at = now()
      where id = v_manual;
    else
      select coalesce(max(sort_order), 0) + 1 into v_sort from public.csb_people;
      insert into public.csb_people (account_id, name, job_title, department, sort_order, active)
      values (r.id, r.nm, r.jt, '客服部', v_sort, true);
    end if;
    v_changed := v_changed + 1;
  end loop;
  return v_changed;
end;
$$;

-- 加減分合計同步到月分數（獎金／狀態／備註不動）；照 msb_sync_month_score_from_entries 的語意
create or replace function public.csb_sync_month_score(p_person_id bigint, p_month text, p_uid uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month text := left(trim(coalesce(p_month, '')), 7);
  v_sum numeric(12, 2);
  v_account uuid;
  v_name text;
  v_bonus numeric(12, 2);
  v_status text;
  v_note text;
begin
  if p_person_id is null or v_month !~ '^\d{4}-\d{2}$' then
    return;
  end if;
  select sum(e.score) into v_sum
  from public.csb_entries e
  where e.person_id = p_person_id and to_char(e.score_date, 'YYYY-MM') = v_month;

  select p.account_id, p.name, ms.bonus, coalesce(ms.bonus_status, ''), coalesce(ms.note, '')
    into v_account, v_name, v_bonus, v_status, v_note
  from public.csb_people p
  left join public.csb_month_scores ms on ms.person_id = p.id and ms.period_month = v_month
  where p.id = p_person_id;
  if v_name is null then
    return;
  end if;

  if v_sum is null and v_bonus is null and coalesce(v_status, '') = '' and coalesce(v_note, '') = '' then
    delete from public.csb_month_scores where person_id = p_person_id and period_month = v_month;
    return;
  end if;

  insert into public.csb_month_scores (period_month, person_id, account_id, name, score, bonus, bonus_status, note, updated_by)
  values (v_month, p_person_id, v_account, v_name, v_sum, v_bonus, v_status, v_note, p_uid)
  on conflict (period_month, person_id) do update
    set account_id = excluded.account_id,
        name = excluded.name,
        score = excluded.score,
        updated_at = now(),
        updated_by = coalesce(excluded.updated_by, csb_month_scores.updated_by);
end;
$$;

create or replace function public.csb_entries_sync_tg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.csb_sync_month_score(old.person_id, to_char(old.score_date, 'YYYY-MM'), null);
    return old;
  end if;
  perform public.csb_sync_month_score(new.person_id, to_char(new.score_date, 'YYYY-MM'), new.created_by);
  if tg_op = 'UPDATE'
     and (old.person_id is distinct from new.person_id
          or to_char(old.score_date, 'YYYY-MM') is distinct from to_char(new.score_date, 'YYYY-MM')) then
    perform public.csb_sync_month_score(old.person_id, to_char(old.score_date, 'YYYY-MM'), null);
  end if;
  return new;
end;
$$;

drop trigger if exists csb_entries_sync_score on public.csb_entries;
create trigger csb_entries_sync_score
after insert or update or delete on public.csb_entries
for each row execute function public.csb_entries_sync_tg();

-- ========== 3. 前端 RPC ==========

-- 總表／紀錄。p_month：'YYYY-MM'（當月紀錄）、'YYYY-MM|all'（全部月份紀錄）、null（全部月份，分數取本月）
create or replace function public.csb_list(p_token text, p_month text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  v_raw text := nullif(trim(coalesce(p_month, '')), '');
  v_all boolean := false;
  v_month text;
  a record;
  v_people json;
  v_projects json;
  v_entries json;
  v_bonus json;
begin
  select * into a from public.csb_actor(v_uid);
  if not coalesce(a.o_active, false) then
    return json_build_object('ok', false, 'error', '帳號未啟用');
  end if;

  if v_raw is null then
    v_all := true;
    v_month := to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM');
  elsif v_raw ~ '^\d{4}-\d{2}\|all$' then
    v_all := true;
    v_month := left(v_raw, 7);
  elsif v_raw ~ '^\d{4}-\d{2}$' then
    v_month := v_raw;
  else
    return json_build_object('ok', false, 'error', '月份格式錯誤');
  end if;

  if a.o_can_all then
    perform public.csb_sync_roster();
    perform public.csb_default_project();
  end if;

  select coalesce(json_agg(json_build_object(
    'id', p.id,
    'name', p.name,
    'title', p.job_title,
    'department', p.department,
    'sort', p.sort_order,
    'accountId', p.account_id,
    'manual', p.account_id is null,
    'score', ms.score,
    'bonus', ms.bonus,
    'bonusStatus', coalesce(ms.bonus_status, ''),
    'monthNote', coalesce(ms.note, '')
  ) order by public.csb_title_rank(p.job_title), p.sort_order, p.name, p.id), '[]'::json)
    into v_people
  from public.csb_people p
  left join public.csb_month_scores ms on ms.person_id = p.id and ms.period_month = v_month
  where p.active
    and (a.o_can_all or p.account_id = v_uid);

  select coalesce(json_agg(json_build_object('id', pr.id, 'name', pr.name, 'sort', pr.sort_order)
    order by pr.sort_order, pr.id), '[]'::json)
    into v_projects
  from public.csb_projects pr
  where pr.active and a.o_can_all;

  select coalesce(json_agg(row_to_json(x) order by x."scoreDate" desc, x.id desc), '[]'::json)
    into v_entries
  from (
    select e.id, e.score_date as "scoreDate", e.score, e.item, e.note,
           e.person_id as "personId", pe.name as "personName", pe.job_title as "personTitle",
           e.project_id as "projectId", pr.name as "projectName",
           e.created_by_name as "createdByName", e.created_at as "createdAt"
    from public.csb_entries e
    join public.csb_people pe on pe.id = e.person_id
    join public.csb_projects pr on pr.id = e.project_id
    where (a.o_can_all or pe.account_id = v_uid)
      and (v_all or to_char(e.score_date, 'YYYY-MM') = v_month)
  ) x;

  -- 紀錄頁用的獎金列（全部月份；同樣限制可見範圍）
  select coalesce(json_agg(json_build_object(
    'id', ms.id, 'periodMonth', ms.period_month, 'personId', ms.person_id,
    'personName', coalesce(nullif(trim(p.name), ''), ms.name, ''),
    'bonus', ms.bonus, 'bonusStatus', coalesce(ms.bonus_status, ''),
    'note', coalesce(ms.note, ''), 'score', ms.score, 'updatedAt', ms.updated_at
  ) order by ms.period_month desc, ms.updated_at desc, ms.id desc), '[]'::json)
    into v_bonus
  from public.csb_month_scores ms
  join public.csb_people p on p.id = ms.person_id
  where ms.bonus is not null and ms.bonus <> 0
    and p.active
    and (a.o_can_all or p.account_id = v_uid);

  return json_build_object(
    'ok', true,
    'month', case when v_all then null else v_month end,
    'scoreMonth', v_month,
    'allMonths', v_all,
    'canViewAll', a.o_can_all,
    'canEdit', a.o_can_edit,
    'canManage', a.o_is_admin,
    'viewerId', v_uid,
    'viewerName', a.o_name,
    'people', v_people,
    'projects', v_projects,
    'entries', v_entries,
    'bonusRecords', v_bonus
  );
end;
$$;

create or replace function public.csb_person_add(p_token text, p_name text, p_job_title text default '')
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  v_name text := left(trim(coalesce(p_name, '')), 40);
  v_title text := left(trim(coalesce(p_job_title, '')), 40);
  v_id bigint;
  v_sort int;
begin
  if not coalesce((select o_can_edit from public.csb_actor(v_uid)), false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  if v_name = '' then
    return json_build_object('ok', false, 'error', '請填人員姓名');
  end if;
  if exists (select 1 from public.csb_people where active and name = v_name) then
    return json_build_object('ok', false, 'error', '名單已有「' || v_name || '」');
  end if;
  -- 之前移除過的同名人員 → 重新啟用（保留歷史）
  select id into v_id from public.csb_people
  where not active and name = v_name
  order by removed desc, id desc limit 1;
  if v_id is not null then
    update public.csb_people
    set active = true, removed = false,
        job_title = case when account_id is null and v_title <> '' then v_title else job_title end,
        updated_at = now()
    where id = v_id;
    return json_build_object('ok', true, 'id', v_id, 'name', v_name, 'reactivated', true);
  end if;
  select coalesce(max(sort_order), 0) + 1 into v_sort from public.csb_people;
  insert into public.csb_people (name, job_title, department, sort_order)
  values (v_name, v_title, '客服部', v_sort)
  returning id into v_id;
  return json_build_object('ok', true, 'id', v_id, 'name', v_name);
end;
$$;

-- 修改人員：已綁帳號者姓名／職別跟著帳號（只能改排序）；手動人員可改姓名、職別、排序
create or replace function public.csb_person_patch(p_token text, p_id bigint, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  p record;
  v_name text;
  v_title text;
  v_sort int;
begin
  if not coalesce((select o_can_edit from public.csb_actor(v_uid)), false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  select * into p from public.csb_people where id = p_id and active;
  if not found then
    return json_build_object('ok', false, 'error', '找不到人員');
  end if;
  v_name := case when d ? 'name' then left(trim(coalesce(d->>'name', '')), 40) else p.name end;
  v_title := case when d ? 'jobTitle' then left(trim(coalesce(d->>'jobTitle', '')), 40) else p.job_title end;
  begin
    v_sort := case when d ? 'sortOrder' and nullif(trim(d->>'sortOrder'), '') is not null
                   then (d->>'sortOrder')::int else p.sort_order end;
  exception when others then
    return json_build_object('ok', false, 'error', '排序格式錯誤');
  end;
  if p.account_id is not null then
    if v_name is distinct from p.name or v_title is distinct from p.job_title then
      return json_build_object('ok', false, 'error', '此人已綁工具箱帳號，姓名與職別會跟著帳號自動更新');
    end if;
  end if;
  if v_name = '' then
    return json_build_object('ok', false, 'error', '請填人員姓名');
  end if;
  update public.csb_people
  set name = v_name, job_title = v_title, sort_order = v_sort, updated_at = now()
  where id = p_id;
  return json_build_object('ok', true, 'id', p_id, 'name', v_name);
end;
$$;

create or replace function public.csb_person_remove(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  v_name text;
  v_account uuid;
begin
  if not coalesce((select o_can_edit from public.csb_actor(v_uid)), false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  select name, account_id into v_name, v_account from public.csb_people where id = p_id;
  if v_name is null then
    return json_build_object('ok', false, 'error', '找不到人員');
  end if;
  if v_account is null
     and not exists (select 1 from public.csb_entries where person_id = p_id)
     and not exists (select 1 from public.csb_month_scores where person_id = p_id) then
    delete from public.csb_people where id = p_id;
  else
    update public.csb_people set active = false, removed = true, updated_at = now() where id = p_id;
  end if;
  return json_build_object('ok', true, 'name', v_name);
end;
$$;

create or replace function public.csb_project_add(p_token text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  v_name text := left(trim(coalesce(p_name, '')), 60);
  v_id bigint;
  v_sort int;
begin
  if not coalesce((select o_can_edit from public.csb_actor(v_uid)), false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  if v_name = '' then
    return json_build_object('ok', false, 'error', '請填專案名稱');
  end if;
  if exists (select 1 from public.csb_projects where active and name = v_name) then
    return json_build_object('ok', false, 'error', '已有同名專案');
  end if;
  select coalesce(max(sort_order), 0) + 1 into v_sort from public.csb_projects;
  insert into public.csb_projects (name, sort_order) values (v_name, v_sort) returning id into v_id;
  return json_build_object('ok', true, 'id', v_id, 'name', v_name);
end;
$$;

create or replace function public.csb_project_remove(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  v_name text;
begin
  if not coalesce((select o_can_edit from public.csb_actor(v_uid)), false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  select name into v_name from public.csb_projects where id = p_id and active;
  if v_name is null then
    return json_build_object('ok', false, 'error', '找不到專案');
  end if;
  if v_name = '一般加減分' then
    return json_build_object('ok', false, 'error', '「一般加減分」是預設專案，不能移除');
  end if;
  if exists (select 1 from public.csb_entries where project_id = p_id) then
    update public.csb_projects set active = false where id = p_id;
  else
    delete from public.csb_projects where id = p_id;
  end if;
  return json_build_object('ok', true);
end;
$$;

create or replace function public.csb_entry_save(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  a record;
  v_id bigint;
  v_person bigint;
  v_project bigint;
  v_date date;
  v_score numeric(10, 2);
  v_item text := left(trim(coalesce(d->>'item', '')), 80);
  v_note text := left(trim(coalesce(d->>'note', '')), 500);
begin
  select * into a from public.csb_actor(v_uid);
  if not coalesce(a.o_can_edit, false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  begin
    v_id := nullif(trim(coalesce(d->>'id', '')), '')::bigint;
    v_person := nullif(trim(coalesce(d->>'personId', '')), '')::bigint;
    v_project := nullif(trim(coalesce(d->>'projectId', '')), '')::bigint;
  exception when others then
    return json_build_object('ok', false, 'error', '人員或專案格式錯誤');
  end;
  begin
    v_date := nullif(trim(coalesce(d->>'scoreDate', '')), '')::date;
  exception when others then
    return json_build_object('ok', false, 'error', '計分日期格式錯誤');
  end;
  begin
    v_score := nullif(trim(coalesce(d->>'score', '')), '')::numeric;
  exception when others then
    return json_build_object('ok', false, 'error', '分數格式錯誤');
  end;
  if v_item = '' then v_item := '加減分'; end if;
  if v_person is null then return json_build_object('ok', false, 'error', '請選加分人員'); end if;
  if v_date is null then return json_build_object('ok', false, 'error', '請填計分日期'); end if;
  if v_score is null or v_score = 0 then return json_build_object('ok', false, 'error', '分數不可為 0，減分請填負數'); end if;
  if not exists (select 1 from public.csb_people where id = v_person and active) then
    return json_build_object('ok', false, 'error', '加分人員不存在');
  end if;
  if v_project is null or not exists (select 1 from public.csb_projects where id = v_project and active) then
    v_project := public.csb_default_project();
  end if;

  if v_id is null then
    insert into public.csb_entries (person_id, project_id, score_date, score, item, note, created_by, created_by_name)
    values (v_person, v_project, v_date, v_score, v_item, v_note, v_uid, coalesce(a.o_name, ''))
    returning id into v_id;
  else
    update public.csb_entries
    set person_id = v_person, project_id = v_project, score_date = v_date, score = v_score,
        item = v_item, note = v_note, updated_at = now()
    where id = v_id;
    if not found then
      return json_build_object('ok', false, 'error', '找不到要修改的紀錄');
    end if;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.csb_entry_delete(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
begin
  if not coalesce((select o_can_edit from public.csb_actor(v_uid)), false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  delete from public.csb_entries where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到紀錄');
  end if;
  return json_build_object('ok', true);
end;
$$;

-- 手動分數／獎金。keepScore = true 時保留既有分數（只存獎金，不蓋掉加減分合計）
create or replace function public.csb_month_score_upsert(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_person bigint;
  v_month text := left(trim(coalesce(d->>'periodMonth', '')), 7);
  v_score numeric(12, 2);
  v_bonus numeric(12, 2);
  v_status text := trim(coalesce(d->>'bonusStatus', ''));
  v_note text := left(trim(coalesce(d->>'note', '')), 500);
  v_keep boolean := false;
  v_account uuid;
  v_name text;
begin
  if not coalesce((select o_can_edit from public.csb_actor(v_uid)), false) then
    return json_build_object('ok', false, 'error', '沒有權限修改');
  end if;
  begin
    v_person := nullif(trim(coalesce(d->>'personId', '')), '')::bigint;
    v_keep := coalesce((d->>'keepScore')::boolean, false);
  exception when others then
    return json_build_object('ok', false, 'error', '人員格式錯誤');
  end;
  if v_month !~ '^\d{4}-\d{2}$' then
    return json_build_object('ok', false, 'error', '月份格式須為 YYYY-MM');
  end if;
  if v_status not in ('', '未發放', '待發放', '已發放') then
    return json_build_object('ok', false, 'error', '獎金狀態只能是未發放、待發放或已發放');
  end if;
  select account_id, name into v_account, v_name from public.csb_people where id = v_person and active;
  if v_name is null then
    return json_build_object('ok', false, 'error', '對不到人員');
  end if;
  begin
    v_score := nullif(trim(coalesce(d->>'score', '')), '')::numeric;
  exception when others then
    return json_build_object('ok', false, 'error', '分數格式錯誤');
  end;
  begin
    v_bonus := nullif(trim(coalesce(d->>'bonus', '')), '')::numeric;
  exception when others then
    return json_build_object('ok', false, 'error', '獎金格式錯誤');
  end;
  if v_bonus is not null and v_bonus < 0 then
    return json_build_object('ok', false, 'error', '獎金不可為負數');
  end if;
  if v_bonus = 0 then v_bonus := null; end if;
  if v_keep then
    select score into v_score from public.csb_month_scores where person_id = v_person and period_month = v_month;
  end if;

  insert into public.csb_month_scores (period_month, person_id, account_id, name, score, bonus, bonus_status, note, updated_by)
  values (v_month, v_person, v_account, v_name, v_score, v_bonus, v_status, v_note, v_uid)
  on conflict (period_month, person_id) do update
    set account_id = excluded.account_id,
        name = excluded.name,
        score = case when v_keep then csb_month_scores.score else excluded.score end,
        bonus = excluded.bonus,
        bonus_status = excluded.bonus_status,
        note = excluded.note,
        updated_at = now(),
        updated_by = excluded.updated_by;
  return json_build_object('ok', true, 'personId', v_person);
end;
$$;

-- 年度：各月分數、獎金加總（可見範圍同 csb_list）
create or replace function public.csb_year_scores(p_token text, p_year text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
  v_year text := trim(coalesce(p_year, ''));
  v_all boolean;
begin
  select o_can_all into v_all from public.csb_actor(v_uid);
  if v_all is null then
    return json_build_object('ok', false, 'error', '帳號未啟用');
  end if;
  if v_year !~ '^\d{4}$' then
    return json_build_object('ok', false, 'error', '年度格式錯誤');
  end if;
  return json_build_object('ok', true, 'year', v_year, 'people', coalesce((
    select json_agg(json_build_object('id', p.id, 'score', s.score, 'bonus', s.bonus) order by p.id)
    from public.csb_people p
    left join (
      select person_id, sum(score) as score, sum(bonus) as bonus
      from public.csb_month_scores
      where left(period_month, 4) = v_year
      group by person_id
    ) s on s.person_id = p.id
    where p.active and (v_all or p.account_id = v_uid)
  ), '[]'::json));
end;
$$;

create or replace function public.csb_editors_list(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
begin
  if not public.csb_is_admin(v_uid) then
    return json_build_object('ok', false, 'error', '只有簡為倢、邱奕棋、黃怡婷、蘇崇瑋可以設定加減分權限');
  end if;
  return json_build_object('ok', true, 'accounts', coalesce((
    select json_agg(row_to_json(x) order by x.on desc, x.team, x.name)
    from (
      select a.id,
             trim(coalesce(nullif(trim(coalesce(a.name, '')), ''), '未命名')) as name,
             trim(coalesce(a.team, '')) as team,
             trim(coalesce(a.job_title, '')) as title,
             (e.account_id is not null) as on
      from public.toolbox_accounts a
      left join public.csb_editors e on e.account_id = a.id
      where a.status = 'active'
    ) x
  ), '[]'::json));
end;
$$;

create or replace function public.csb_editors_set(p_token text, p_account_id uuid, p_on boolean)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.msb_require_user(p_token);
begin
  if not public.csb_is_admin(v_uid) then
    return json_build_object('ok', false, 'error', '只有簡為倢、邱奕棋、黃怡婷、蘇崇瑋可以設定加減分權限');
  end if;
  if p_account_id is null or not exists (
    select 1 from public.toolbox_accounts a where a.id = p_account_id and a.status = 'active'
  ) then
    return json_build_object('ok', false, 'error', '找不到這個帳號');
  end if;
  if coalesce(p_on, false) then
    insert into public.csb_editors (account_id) values (p_account_id) on conflict (account_id) do nothing;
  else
    delete from public.csb_editors where account_id = p_account_id;
  end if;
  return json_build_object('ok', true, 'on', coalesce(p_on, false));
end;
$$;

-- ========== 4. 權限 ==========
-- 內部函式：不開放給前端
revoke all on function public.csb_can_view_all(text, text) from public, anon, authenticated;
revoke all on function public.csb_is_admin(uuid) from public, anon, authenticated;
revoke all on function public.csb_actor(uuid) from public, anon, authenticated;
revoke all on function public.csb_title_rank(text) from public, anon, authenticated;
revoke all on function public.csb_default_project() from public, anon, authenticated;
revoke all on function public.csb_sync_roster() from public, anon, authenticated;
revoke all on function public.csb_sync_month_score(bigint, text, uuid) from public, anon, authenticated;
revoke all on function public.csb_entries_sync_tg() from public, anon, authenticated;

-- 前端 RPC：比照 msb_*，revoke public 後 grant 給 anon, authenticated（函式內以 token 驗證）
revoke all on function public.csb_list(text, text) from public, anon;
revoke all on function public.csb_person_add(text, text, text) from public, anon;
revoke all on function public.csb_person_patch(text, bigint, jsonb) from public, anon;
revoke all on function public.csb_person_remove(text, bigint) from public, anon;
revoke all on function public.csb_project_add(text, text) from public, anon;
revoke all on function public.csb_project_remove(text, bigint) from public, anon;
revoke all on function public.csb_entry_save(text, jsonb) from public, anon;
revoke all on function public.csb_entry_delete(text, bigint) from public, anon;
revoke all on function public.csb_month_score_upsert(text, jsonb) from public, anon;
revoke all on function public.csb_year_scores(text, text) from public, anon;
revoke all on function public.csb_editors_list(text) from public, anon;
revoke all on function public.csb_editors_set(text, uuid, boolean) from public, anon;

grant execute on function public.csb_list(text, text) to anon, authenticated;
grant execute on function public.csb_person_add(text, text, text) to anon, authenticated;
grant execute on function public.csb_person_patch(text, bigint, jsonb) to anon, authenticated;
grant execute on function public.csb_person_remove(text, bigint) to anon, authenticated;
grant execute on function public.csb_project_add(text, text) to anon, authenticated;
grant execute on function public.csb_project_remove(text, bigint) to anon, authenticated;
grant execute on function public.csb_entry_save(text, jsonb) to anon, authenticated;
grant execute on function public.csb_entry_delete(text, bigint) to anon, authenticated;
grant execute on function public.csb_month_score_upsert(text, jsonb) to anon, authenticated;
grant execute on function public.csb_year_scores(text, text) to anon, authenticated;
grant execute on function public.csb_editors_list(text) to anon, authenticated;
grant execute on function public.csb_editors_set(text, uuid, boolean) to anon, authenticated;

-- ========== 5. 初始名單同步 ==========
select public.csb_sync_roster();

commit;

notify pgrst, 'reload schema';
