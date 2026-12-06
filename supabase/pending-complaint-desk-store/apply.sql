-- 客訴處理專區：案件改存資料庫、依「處所」控管誰看得到哪些案件，後台可查看／刪除／指定可看範圍（待核准，尚未套用）
-- 新增 3 張資料表、約 12 個函式；不改既有資料表與函式。
-- 依賴：public.admin_qa_user_id(token)、public.toolbox_accounts、public.toolbox_check_admin(secret)。
--
-- 前台（行政專區／業務主管專區）用登入 token：complaint_desk_list、complaint_desk_save（沒有刪除）。
-- 後台（admin/complaint-desk-dashboard.html）用總管密碼：案件清單／刪除、可看範圍設定。
--
-- 誰看得到哪些案件（前台）：
--   1. 後台「可看範圍」有指定的人 → 依指定（全部處所，或只看勾選的處所）。
--   2. 沒有指定的營業處經理／儲備處經理 → 自動只看自己處（依帳號 team 判斷；新北二處含舊寫法北二處、北三處）。
--   3. 其他沒有指定的人（區協理、行政…）→ 只看得到自己登錄的案件；要看某區請到後台指定。
--   任何人都看得到「自己登錄的案件」。
-- 初始名單：簡為倢、邱奕棋、黃怡婷 → 全部處所。

create table if not exists public.complaint_desk_cases (
  id text primary key check (char_length(id) between 1 and 80),
  data jsonb not null,
  created_by_name text not null default '',
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists complaint_desk_cases_updated_idx on public.complaint_desk_cases (updated_at desc);
alter table public.complaint_desk_cases enable row level security;
revoke all on public.complaint_desk_cases from anon, authenticated;

-- 後台刪除過的案件 id：避免別人電腦上還開著的舊畫面，又把剛刪掉的案件存回來
create table if not exists public.complaint_desk_deleted (
  id text primary key,
  deleted_at timestamptz not null default now()
);
alter table public.complaint_desk_deleted enable row level security;
revoke all on public.complaint_desk_deleted from anon, authenticated;

-- 可看範圍（後台指定）：name 對應 toolbox_accounts 的姓名（沒填姓名則用帳號）
create table if not exists public.complaint_desk_viewers (
  name text primary key check (char_length(name) between 1 and 40),
  all_offices boolean not null default false,
  offices text[] not null default '{}',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.complaint_desk_viewers enable row level security;
revoke all on public.complaint_desk_viewers from anon, authenticated;

insert into public.complaint_desk_viewers (name, all_offices, updated_by)
values ('簡為倢', true, '初始設定'), ('邱奕棋', true, '初始設定'), ('黃怡婷', true, '初始設定')
on conflict (name) do nothing;

-- 處所名單（北二處、北三處已合併為新北二處）
create or replace function public.complaint_desk_offices()
returns text[]
language sql
immutable
as $function$
  select array['北一處', '新北二處', '北四處', '北五處', '宜一處', '基一處', '桃一處', '竹一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '嘉一處',
    '南一處', '南二處', '高一處', '高二處']::text[];
$function$;

create or replace function public.complaint_desk_office_canon(p text)
returns text
language sql
immutable
as $function$
  select case trim(coalesce(p, '')) when '北二處' then '新北二處' when '北三處' then '新北二處' else trim(coalesce(p, '')) end;
$function$;

-- 內部用：回傳登入者的可看範圍 {me, all, offices}；沒有權限回傳 null
create or replace function public.complaint_desk_scope(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_team text;
  v_title text;
  v_v public.complaint_desk_viewers%rowtype;
  v_has boolean;
  v_offs text[] := '{}';
  o text;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_me, v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null or v_title = '工讀生' then
    return null;
  end if;

  select * into v_v from public.complaint_desk_viewers where name = v_me;
  v_has := found;

  -- 後台有指定的人，一定能使用；沒指定的要符合行政／業務主管身分
  if not v_has and not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
     )
  then
    return null;
  end if;

  if v_has then
    return jsonb_build_object('me', v_me, 'all', v_v.all_offices, 'offices', to_jsonb(v_v.offices), 'source', 'custom');
  end if;

  if v_title in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    foreach o in array public.complaint_desk_offices() loop
      if v_team like '%' || o || '%'
         or (o = '新北二處' and (v_team like '%北二處%' or v_team like '%北三處%')) then
        v_offs := v_offs || o;
      end if;
    end loop;
  end if;
  return jsonb_build_object('me', v_me, 'all', false, 'offices', to_jsonb(v_offs), 'source', 'default');
end;
$function$;
revoke all on function public.complaint_desk_scope(text) from public, anon, authenticated;

-- 內部用：這個範圍看不看得到這件案件
create or replace function public.complaint_desk_can_see(p_scope jsonb, p_office text, p_created_by text)
returns boolean
language sql
stable
as $function$
  select coalesce((p_scope ->> 'all')::boolean, false)
    or coalesce(p_created_by, '') = coalesce(p_scope ->> 'me', '')
    or public.complaint_desk_office_canon(p_office) in (select jsonb_array_elements_text(coalesce(p_scope -> 'offices', '[]'::jsonb)));
$function$;
revoke all on function public.complaint_desk_can_see(jsonb, text, text) from public, anon, authenticated;

create or replace function public.complaint_desk_list(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_scope jsonb := public.complaint_desk_scope(p_token);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可查看客訴案件');
  end if;
  return json_build_object('ok', true,
    'scope', json_build_object('all', (v_scope ->> 'all')::boolean, 'offices', v_scope -> 'offices'),
    'items', coalesce((
      select json_agg(c.data order by c.updated_at desc)
      from public.complaint_desk_cases c
      where public.complaint_desk_can_see(v_scope, c.data ->> 'office', c.created_by_name)
    ), '[]'::json));
end;
$function$;

create or replace function public.complaint_desk_save(p_token text, p_case jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_scope jsonb := public.complaint_desk_scope(p_token);
  v_me text := v_scope ->> 'me';
  v_id text;
  v_old public.complaint_desk_cases%rowtype;
begin
  if v_me is null then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可儲存客訴案件');
  end if;
  if p_case is null or jsonb_typeof(p_case) <> 'object' or length(p_case::text) > 100000 then
    return json_build_object('ok', false, 'error', '案件資料格式不正確');
  end if;
  v_id := trim(coalesce(p_case ->> 'id', ''));
  if v_id = '' or char_length(v_id) > 80 then
    return json_build_object('ok', false, 'error', '案件編號不正確');
  end if;
  if exists (select 1 from public.complaint_desk_deleted where id = v_id) then
    return json_build_object('ok', false, 'deleted', true, 'error', '這個案件已被後台刪除');
  end if;
  select * into v_old from public.complaint_desk_cases where id = v_id;
  if found and not public.complaint_desk_can_see(v_scope, v_old.data ->> 'office', v_old.created_by_name) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '你沒有這個處所案件的編輯權限');
  end if;
  insert into public.complaint_desk_cases as c (id, data, created_by_name, updated_by_name)
  values (v_id, p_case, v_me, v_me)
  on conflict (id) do update
    set data = excluded.data,
        updated_by_name = excluded.updated_by_name,
        updated_at = now();
  return json_build_object('ok', true);
end;
$function$;

-- ===== 後台（總管密碼）=====

create or replace function public.complaint_desk_admin_list(p_secret text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  return json_build_object('ok', true,
    'rows', coalesce((select json_agg(row_to_json(x) order by x."updatedAt" desc) from (
      select c.id, c.data, c.created_by_name as "createdBy", c.updated_by_name as "updatedBy",
        c.created_at as "createdAt", c.updated_at as "updatedAt"
      from public.complaint_desk_cases c
    ) x), '[]'::json));
end;
$function$;

create or replace function public.complaint_desk_admin_delete(p_secret text, p_id text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_id text := trim(coalesce(p_id, ''));
  v_n int;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_id = '' then
    return json_build_object('ok', false, 'error', '缺少案件編號');
  end if;
  delete from public.complaint_desk_cases where id = v_id;
  get diagnostics v_n = row_count;
  insert into public.complaint_desk_deleted (id) values (v_id) on conflict (id) do nothing;
  return json_build_object('ok', true, 'deleted', v_n);
end;
$function$;

-- 可指定的同仁清單（行政／處經理／區協理等符合身分的在職帳號，加上已被指定的人）＋目前的指定內容
create or replace function public.complaint_desk_admin_viewers(p_secret text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  return json_build_object('ok', true,
    'offices', to_json(public.complaint_desk_offices()),
    'viewers', coalesce((select json_agg(json_build_object('name', v.name, 'all', v.all_offices, 'offices', v.offices,
      'updatedBy', v.updated_by, 'updatedAt', v.updated_at) order by v.name) from public.complaint_desk_viewers v), '[]'::json),
    'accounts', coalesce((select json_agg(json_build_object('name', x.n, 'jobTitle', x.t, 'team', x.tm) order by x.tm, x.n) from (
      select distinct on (trim(coalesce(nullif(a.name, ''), a.username)))
        trim(coalesce(nullif(a.name, ''), a.username)) as n,
        trim(coalesce(a.job_title, '')) as t,
        trim(coalesce(a.team, '')) as tm
      from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(a.job_title, '')) <> '工讀生'
        and (
          trim(coalesce(a.team, '')) in ('行政管理部', '總經理室')
          or trim(coalesce(a.job_title, '')) in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
          or trim(coalesce(a.job_title, '')) like '%行政%'
          or trim(coalesce(nullif(a.name, ''), a.username)) in (select name from public.complaint_desk_viewers)
        )
      order by trim(coalesce(nullif(a.name, ''), a.username)), a.id
    ) x), '[]'::json));
end;
$function$;

-- 指定某人的可看範圍：p_all=true 看全部；否則只看 p_offices 內的處所（空陣列＝只看自己登錄的）
create or replace function public.complaint_desk_admin_set_viewer(p_secret text, p_name text, p_all boolean, p_offices text[])
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_offs text[];
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_name = '' or char_length(v_name) > 40 then
    return json_build_object('ok', false, 'error', '請選擇同仁');
  end if;
  if not exists (
    select 1 from public.toolbox_accounts a
    where trim(coalesce(nullif(a.name, ''), a.username)) = v_name
  ) then
    return json_build_object('ok', false, 'error', '找不到這位同仁的帳號：' || v_name);
  end if;
  select coalesce(array_agg(distinct public.complaint_desk_office_canon(o)), '{}')
    into v_offs
  from unnest(coalesce(p_offices, '{}')) as o
  where public.complaint_desk_office_canon(o) = any (public.complaint_desk_offices());
  insert into public.complaint_desk_viewers as v (name, all_offices, offices, updated_by)
  values (v_name, coalesce(p_all, false), v_offs, '後台')
  on conflict (name) do update
    set all_offices = excluded.all_offices, offices = excluded.offices, updated_by = '後台', updated_at = now();
  return json_build_object('ok', true);
end;
$function$;

-- 改回預設（處長看自己處；其他只看自己登錄的）
create or replace function public.complaint_desk_admin_clear_viewer(p_secret text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  delete from public.complaint_desk_viewers where name = trim(coalesce(p_name, ''));
  return json_build_object('ok', true);
end;
$function$;

revoke all on function public.complaint_desk_list(text) from public;
revoke all on function public.complaint_desk_save(text, jsonb) from public;
revoke all on function public.complaint_desk_admin_list(text) from public;
revoke all on function public.complaint_desk_admin_delete(text, text) from public;
revoke all on function public.complaint_desk_admin_viewers(text) from public;
revoke all on function public.complaint_desk_admin_set_viewer(text, text, boolean, text[]) from public;
revoke all on function public.complaint_desk_admin_clear_viewer(text, text) from public;
grant execute on function public.complaint_desk_list(text) to anon, authenticated;
grant execute on function public.complaint_desk_save(text, jsonb) to anon, authenticated;
grant execute on function public.complaint_desk_admin_list(text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_delete(text, text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_viewers(text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_set_viewer(text, text, boolean, text[]) to anon, authenticated;
grant execute on function public.complaint_desk_admin_clear_viewer(text, text) to anon, authenticated;
