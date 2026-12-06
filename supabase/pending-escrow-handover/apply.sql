-- 業務主管專區「處長代管案件移轉」：交接勾選存檔（待核准，尚未套用）
-- 新增 1 張資料表、3 個函式；不改既有資料表與函式。依賴：public.admin_qa_user_id(token)、public.toolbox_accounts。
--
-- 每件案件有四個勾選：客服已在小群、修繕／保險／公證費已申請完畢、房客無呆帳、客服已確認完成。
-- 誰能看／能勾：
--   簡為倢、邱奕棋、黃怡婷 → 全部處長的案件都能看、都能勾。
--   營業處經理／儲備處經理／儲備營業處經理 → 只能看、只能勾自己名下（代管姓名＝自己）的案件。
--   其他人 → 看不到。
-- 案件清單本身由 Worker 讀公司系統（唯讀）；這裡只存「勾選狀態」，不存房東房客資料。

create table if not exists public.escrow_handover_checks (
  case_key text primary key check (char_length(case_key) between 1 and 300),
  manager text not null check (char_length(manager) between 1 and 40),
  c_group boolean not null default false,      -- 客服已在小群
  c_apply boolean not null default false,      -- 修繕／保險／公證費已申請完畢
  c_arrears boolean not null default false,    -- 房客無呆帳
  c_confirm boolean not null default false,    -- 客服已確認完成
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
-- 若之前已建過表（只有三個勾選），補上第四個欄位
alter table public.escrow_handover_checks add column if not exists c_confirm boolean not null default false;
create index if not exists escrow_handover_checks_manager_idx on public.escrow_handover_checks (manager);
alter table public.escrow_handover_checks enable row level security;
revoke all on public.escrow_handover_checks from anon, authenticated;

-- 內部用：回傳 {me, all}；不是處長也不是全區名單 → null
create or replace function public.escrow_handover_scope(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_title text;
  v_all boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.job_title, ''))
    into v_me, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null then
    return null;
  end if;
  v_all := v_me in ('簡為倢', '邱奕棋', '黃怡婷');
  if not v_all and v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    return null;
  end if;
  return jsonb_build_object('me', v_me, 'all', v_all);
end;
$function$;
revoke all on function public.escrow_handover_scope(text) from public, anon, authenticated;

create or replace function public.escrow_handover_list(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可查看');
  end if;
  return json_build_object('ok', true, 'me', v_scope ->> 'me', 'all', (v_scope ->> 'all')::boolean,
    'items', coalesce((
      select json_agg(json_build_object(
        'caseKey', c.case_key, 'manager', c.manager,
        'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'confirm', c.c_confirm,
        'updatedBy', c.updated_by, 'updatedAt', c.updated_at))
      from public.escrow_handover_checks c
      where (v_scope ->> 'all')::boolean or c.manager = v_scope ->> 'me'
    ), '[]'::json));
end;
$function$;
grant execute on function public.escrow_handover_list(text) to anon, authenticated;

-- 設定單一勾選。p_field：group／apply／arrears／confirm
create or replace function public.escrow_handover_set(p_token text, p_case_key text, p_manager text, p_field text, p_value boolean)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
  v_me text;
  v_all boolean;
  v_key text := trim(coalesce(p_case_key, ''));
  v_mgr text := trim(coalesce(p_manager, ''));
  v_old public.escrow_handover_checks%rowtype;
  v_val boolean := coalesce(p_value, false);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅處長或指定人員可勾選');
  end if;
  v_me := v_scope ->> 'me';
  v_all := (v_scope ->> 'all')::boolean;
  if p_field not in ('group', 'apply', 'arrears', 'confirm') then
    return json_build_object('ok', false, 'error', '欄位不正確');
  end if;
  if v_key = '' or char_length(v_key) > 300 or v_mgr = '' or char_length(v_mgr) > 40 then
    return json_build_object('ok', false, 'error', '案件資料不完整');
  end if;
  select * into v_old from public.escrow_handover_checks where case_key = v_key;
  if found then
    -- 已存在的紀錄，以紀錄上的處長為準，不接受前端改掛別人
    v_mgr := v_old.manager;
  end if;
  if not v_all and v_mgr <> v_me then
    return json_build_object('ok', false, 'forbidden', true, 'error', '只能勾選自己名下的案件');
  end if;

  insert into public.escrow_handover_checks (case_key, manager, c_group, c_apply, c_arrears, c_confirm, updated_by, updated_at)
  values (v_key, v_mgr,
    p_field = 'group' and v_val, p_field = 'apply' and v_val, p_field = 'arrears' and v_val, p_field = 'confirm' and v_val,
    v_me, now())
  on conflict (case_key) do update set
    c_group = case when p_field = 'group' then v_val else public.escrow_handover_checks.c_group end,
    c_apply = case when p_field = 'apply' then v_val else public.escrow_handover_checks.c_apply end,
    c_arrears = case when p_field = 'arrears' then v_val else public.escrow_handover_checks.c_arrears end,
    c_confirm = case when p_field = 'confirm' then v_val else public.escrow_handover_checks.c_confirm end,
    updated_by = v_me,
    updated_at = now();

  return json_build_object('ok', true, 'item', (
    select json_build_object('caseKey', c.case_key, 'manager', c.manager,
      'group', c.c_group, 'apply', c.c_apply, 'arrears', c.c_arrears, 'confirm', c.c_confirm,
      'updatedBy', c.updated_by, 'updatedAt', c.updated_at)
    from public.escrow_handover_checks c where c.case_key = v_key));
end;
$function$;
grant execute on function public.escrow_handover_set(text, text, text, text, boolean) to anon, authenticated;
