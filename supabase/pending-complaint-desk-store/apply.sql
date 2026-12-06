-- 客訴處理專區：案件改存資料庫（所有有權限的同仁看到同一份），後台可查看與刪除（待核准，尚未套用）
-- 新增 2 張資料表、6 個函式；不改既有資料表與函式。
-- 依賴：public.admin_qa_user_id(token)、public.toolbox_accounts、public.toolbox_check_admin(secret)。
--
-- 前台（行政專區／業務主管專區）用登入 token：complaint_desk_list、complaint_desk_save（沒有刪除）。
-- 後台（admin/complaint-desk-dashboard.html）用總管密碼：complaint_desk_admin_list、complaint_desk_admin_delete。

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

-- 內部用：回傳可使用客訴處理專區的登入者姓名，不是行政／業務主管回傳 null
create or replace function public.complaint_desk_who(p_token text)
returns text
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_team text;
  v_title text;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_me, v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if v_title = '工讀生'
     or not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
     )
  then
    return null;
  end if;
  return v_me;
end;
$function$;
revoke all on function public.complaint_desk_who(text) from public, anon, authenticated;

create or replace function public.complaint_desk_list(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
begin
  if public.complaint_desk_who(p_token) is null then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可查看客訴案件');
  end if;
  return json_build_object('ok', true,
    'items', coalesce((select json_agg(c.data order by c.updated_at desc) from public.complaint_desk_cases c), '[]'::json));
end;
$function$;

create or replace function public.complaint_desk_save(p_token text, p_case jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_me text := public.complaint_desk_who(p_token);
  v_id text;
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
  insert into public.complaint_desk_cases as c (id, data, created_by_name, updated_by_name)
  values (v_id, p_case, v_me, v_me)
  on conflict (id) do update
    set data = excluded.data,
        updated_by_name = excluded.updated_by_name,
        updated_at = now();
  return json_build_object('ok', true);
end;
$function$;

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

revoke all on function public.complaint_desk_list(text) from public;
revoke all on function public.complaint_desk_save(text, jsonb) from public;
revoke all on function public.complaint_desk_admin_list(text) from public;
revoke all on function public.complaint_desk_admin_delete(text, text) from public;
grant execute on function public.complaint_desk_list(text) to anon, authenticated;
grant execute on function public.complaint_desk_save(text, jsonb) to anon, authenticated;
grant execute on function public.complaint_desk_admin_list(text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_delete(text, text) to anon, authenticated;
