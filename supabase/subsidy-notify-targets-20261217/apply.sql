-- T-159 三百億退件通知－LINE 通知對象設定（subsidy-notify-targets-20261217）
-- 共用 Supabase 專案 xpbownhiedurytlyqszu；由 migration 套用，本檔不包 begin/commit。
-- 物件：
--   * 表  public.subsidy_notify_targets（RLS 開、無任何 anon/authenticated policy，前端只能走 RPC）
--   * 檢視 public.v_subsidy_notify_targets_active（security_invoker；只給 service_role，供賈維斯排程讀取）
--   * 函式 public.subsidy_notify_is_admin(uuid)（內部用，不開放前端）
--   * RPC  subsidy_notify_targets_list／_upsert／_set_active／_delete、subsidy_notify_admin_staff
-- 初始資料為空，不 insert 任何資料。

-- 1. 資料表：每個縣市一位負責行政（縣市一律用「臺」）
create table if not exists public.subsidy_notify_targets (
  county text primary key,
  admin_name text not null,
  line_user_id text,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text,
  constraint subsidy_notify_targets_county_len check (char_length(county) between 2 and 10),
  constraint subsidy_notify_targets_county_tai check (county !~ '台'),
  constraint subsidy_notify_targets_admin_name_len check (char_length(admin_name) between 1 and 40),
  constraint subsidy_notify_targets_line_uid check (line_user_id is null or line_user_id ~ '^U[0-9a-f]{32}$')
);

comment on table public.subsidy_notify_targets is 'T-159 三百億退件通知：各縣市 LINE 通知對象（行政）。前端只能透過 subsidy_notify_* RPC 存取。';

-- 2. 權限：開 RLS、不建 policy；只有 service_role 可直接存取
alter table public.subsidy_notify_targets enable row level security;
revoke all on table public.subsidy_notify_targets from public, anon, authenticated;
grant all on table public.subsidy_notify_targets to service_role;

-- 3. 啟用中名單（賈維斯排程以 service_role 讀取）
create or replace view public.v_subsidy_notify_targets_active
with (security_invoker = true) as
  select t.county, t.admin_name, t.line_user_id, t.updated_at
  from public.subsidy_notify_targets t
  where t.active;

revoke all on table public.v_subsidy_notify_targets_active from public, anon, authenticated;
grant select on table public.v_subsidy_notify_targets_active to service_role;

-- 4-0. 管理員判斷：帳號 active 且（姓名白名單 或 行政管理部主管／行政專員組長）
create or replace function public.subsidy_notify_is_admin(p_uid uuid)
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
      and (
        trim(coalesce(a.name, '')) in ('簡為倢', '邱奕棋', '黃怡婷')
        or (
          trim(coalesce(a.team, '')) = '行政管理部'
          and trim(coalesce(a.job_title, '')) in ('主管', '行政專員組長')
        )
      )
  );
$$;

-- 4-1. 列表（含停用；line_user_id 完整回傳，後台頁自行遮罩顯示）
create or replace function public.subsidy_notify_targets_list(p_token text)
returns json
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_items json;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', 'login');
  end if;
  if not public.subsidy_notify_is_admin(v_uid) then
    return json_build_object('ok', false, 'error', 'forbidden');
  end if;
  select coalesce(json_agg(json_build_object(
           'county', t.county,
           'admin_name', t.admin_name,
           'line_user_id', t.line_user_id,
           'active', t.active,
           'updated_at', t.updated_at,
           'updated_by', t.updated_by
         ) order by t.county), '[]'::json)
    into v_items
  from public.subsidy_notify_targets t;
  return json_build_object('ok', true, 'items', v_items);
end;
$$;

-- 4-2. 新增／更新：trim、台→臺、line_user_id 空字串轉 null 並驗格式
create or replace function public.subsidy_notify_targets_upsert(
  p_token text,
  p_county text,
  p_admin_name text,
  p_line_user_id text,
  p_active boolean default true
)
returns json
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_actor text;
  v_county text := replace(trim(coalesce(p_county, '')), '台', '臺');
  v_name text := trim(coalesce(p_admin_name, ''));
  v_line text := nullif(trim(coalesce(p_line_user_id, '')), '');
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', 'login');
  end if;
  if not public.subsidy_notify_is_admin(v_uid) then
    return json_build_object('ok', false, 'error', 'forbidden');
  end if;
  if char_length(v_county) not between 2 and 10 or v_county !~ '^[一-鿿]+$' then
    return json_build_object('ok', false, 'error', 'invalid_county');
  end if;
  if char_length(v_name) not between 1 and 40 then
    return json_build_object('ok', false, 'error', 'invalid_admin_name');
  end if;
  if v_line is not null and v_line !~ '^U[0-9a-f]{32}$' then
    return json_build_object('ok', false, 'error', 'invalid_line_user_id');
  end if;
  select trim(coalesce(a.name, '')) into v_actor from public.toolbox_accounts a where a.id = v_uid;

  insert into public.subsidy_notify_targets as t (county, admin_name, line_user_id, active, updated_at, updated_by)
  values (v_county, v_name, v_line, coalesce(p_active, true), now(), v_actor)
  on conflict (county) do update
    set admin_name = excluded.admin_name,
        line_user_id = excluded.line_user_id,
        active = excluded.active,
        updated_at = now(),
        updated_by = excluded.updated_by;

  return json_build_object('ok', true, 'county', v_county);
end;
$$;

-- 4-3. 啟用／停用
create or replace function public.subsidy_notify_targets_set_active(p_token text, p_county text, p_active boolean)
returns json
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_actor text;
  v_county text := replace(trim(coalesce(p_county, '')), '台', '臺');
  v_n int;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', 'login');
  end if;
  if not public.subsidy_notify_is_admin(v_uid) then
    return json_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_active is null then
    return json_build_object('ok', false, 'error', 'invalid_active');
  end if;
  select trim(coalesce(a.name, '')) into v_actor from public.toolbox_accounts a where a.id = v_uid;
  update public.subsidy_notify_targets t
     set active = p_active, updated_at = now(), updated_by = v_actor
   where t.county = v_county;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  return json_build_object('ok', true, 'county', v_county, 'active', p_active);
end;
$$;

-- 4-4. 刪除
create or replace function public.subsidy_notify_targets_delete(p_token text, p_county text)
returns json
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_county text := replace(trim(coalesce(p_county, '')), '台', '臺');
  v_n int;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', 'login');
  end if;
  if not public.subsidy_notify_is_admin(v_uid) then
    return json_build_object('ok', false, 'error', 'forbidden');
  end if;
  delete from public.subsidy_notify_targets t where t.county = v_county;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return json_build_object('ok', false, 'error', 'not_found');
  end if;
  return json_build_object('ok', true, 'county', v_county);
end;
$$;

-- 4-5. 行政管理部 active 帳號（工讀生除外）與 LINE 綁定，供後台下拉選單
create or replace function public.subsidy_notify_admin_staff(p_token text)
returns json
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_items json;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', 'login');
  end if;
  if not public.subsidy_notify_is_admin(v_uid) then
    return json_build_object('ok', false, 'error', 'forbidden');
  end if;
  select coalesce(json_agg(json_build_object(
           'name', x.name,
           'job_title', x.job_title,
           'line_user_id', x.line_user_id
         ) order by x.name), '[]'::json)
    into v_items
  from (
    select trim(coalesce(a.name, '')) as name,
           trim(coalesce(a.job_title, '')) as job_title,
           (select b.line_user_id
              from public.line_bindings b
             where b.user_id = a.id
             order by b.bound_at desc nulls last
             limit 1) as line_user_id
    from public.toolbox_accounts a
    where a.status = 'active'
      and trim(coalesce(a.team, '')) = '行政管理部'
      and coalesce(a.job_title, '') not like '%工讀%'
      and coalesce(a.role, '') not like '%工讀%'
      and trim(coalesce(a.name, '')) <> ''
  ) x;
  return json_build_object('ok', true, 'items', v_items);
end;
$$;

-- 權限：內部函式不開放前端
revoke all on function public.subsidy_notify_is_admin(uuid) from public, anon, authenticated;

-- 前端 RPC：比照既有慣例，revoke public／anon 後 grant 給 anon, authenticated（函式內以 token 驗證）
revoke all on function public.subsidy_notify_targets_list(text) from public, anon;
revoke all on function public.subsidy_notify_targets_upsert(text, text, text, text, boolean) from public, anon;
revoke all on function public.subsidy_notify_targets_set_active(text, text, boolean) from public, anon;
revoke all on function public.subsidy_notify_targets_delete(text, text) from public, anon;
revoke all on function public.subsidy_notify_admin_staff(text) from public, anon;

grant execute on function public.subsidy_notify_targets_list(text) to anon, authenticated;
grant execute on function public.subsidy_notify_targets_upsert(text, text, text, text, boolean) to anon, authenticated;
grant execute on function public.subsidy_notify_targets_set_active(text, text, boolean) to anon, authenticated;
grant execute on function public.subsidy_notify_targets_delete(text, text) to anon, authenticated;
grant execute on function public.subsidy_notify_admin_staff(text) to anon, authenticated;

notify pgrst, 'reload schema';
