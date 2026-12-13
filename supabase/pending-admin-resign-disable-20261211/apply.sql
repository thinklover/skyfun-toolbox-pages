-- 離職行政自動停用工具箱帳號（處長 12/11 T-125「離職行政要直接把他的帳號停用」）
-- 待套用；可重複執行（create table if not exists／create or replace／drop trigger if exists）。
--
-- 做了什麼：
--   1. 紀錄表 admin_resign_disable_log（RLS 開、無 policy、前端 anon／authenticated 無權限）。
--   2. helper admin_resign_disable_accounts(p_name, p_source, p_dry_run)：依姓名（去半形／全形空白）
--      把同名、status='active' 的 toolbox_accounts 改 disabled（note 加註記、reviewed_at=now()），
--      並刪除其 toolbox_sessions（已登入裝置立刻登出）。防呆：人力明細有同名「在職」→ 不動；
--      role='admin' 與 簡為倢／黃怡婷／邱奕棋 → 不動。pending／rejected／disabled 帳號不動。line_bindings 不動。
--   3. trigger：
--      admin_points_staff  AFTER INSERT OR UPDATE OF status → 變成「離職」時呼叫 helper；變回「在職」時只寫 rehire_notice（不自動啟用）。
--      admin_org_leave     AFTER INSERT → 呼叫 helper（組織圖離職但人力明細沒有此人時也會停用）。
--      toolbox_accounts    AFTER UPDATE OF status（非 active → active）→ 把該帳號的離職停用紀錄標 restored_at，並記 restored。
--      三個 trigger 都有 exception 防護：出錯只 raise warning＋盡量寫 error log，原本的儲存一定成功。
--   既有函式一個都不改；既有 trigger（admin_hire_milestone_staff_*）不動。
begin;

-- ---------------------------------------------------------------------------
-- 1. 紀錄表
-- ---------------------------------------------------------------------------
create table if not exists public.admin_resign_disable_log (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  event text not null check (event in ('disabled', 'skipped_rehired', 'skipped_protected', 'no_account', 'rehire_notice', 'restored', 'error')),
  source text not null default '',
  name text not null default '',
  account_id uuid,
  username text,
  prev_status text,
  sessions_cleared int,
  detail text,
  restored_at timestamptz
);
comment on table public.admin_resign_disable_log is
  '離職行政自動停用工具箱帳號紀錄（T-125）。event: disabled/skipped_rehired/skipped_protected/no_account/rehire_notice/restored/error；source: admin_points_staff/admin_org_leave/backfill/manual_enable。只有 postgres／service_role 可讀。';
create index if not exists admin_resign_disable_log_account_idx on public.admin_resign_disable_log (account_id) where event = 'disabled';
alter table public.admin_resign_disable_log enable row level security;
revoke all on table public.admin_resign_disable_log from public, anon, authenticated;
revoke all on sequence public.admin_resign_disable_log_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. helper：依姓名停用帳號
-- ---------------------------------------------------------------------------
create or replace function public.admin_resign_disable_accounts(p_name text, p_source text, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_n text := regexp_replace(coalesce(p_name, ''), '[\s　]', '', 'g');
  v_src text := coalesce(nullif(trim(p_source), ''), 'manual');
  v_dry boolean := coalesce(p_dry_run, false);
  v_protected text[] := array['簡為倢', '黃怡婷', '邱奕棋'];
  v_tag text;
  v_active_n int := 0;
  v_cnt int;
  v_reason text;
  v_disabled jsonb := '[]'::jsonb;
  v_would jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  r record;
begin
  if v_n = '' then
    return jsonb_build_object('ok', true, 'name', '', 'source', v_src, 'dry_run', v_dry, 'empty_name', true,
      'skipped_rehired', false, 'no_account', false, 'disabled', '[]'::jsonb, 'would_disable', '[]'::jsonb, 'skipped', '[]'::jsonb);
  end if;

  -- 人力明細仍有同名「在職」→ 絕不停用（同名不同人／已復職／組織圖流程尚未把人力明細改離職）
  if exists (
    select 1 from public.admin_points_staff s
    where regexp_replace(coalesce(s.name, ''), '[\s　]', '', 'g') = v_n and s.status = '在職'
  ) then
    -- 組織圖離職流程是先寫 admin_org_leave、再把人力明細改離職，這時仍在職是正常順序（之後由人力明細 trigger 處理），不記
    if not v_dry and v_src <> 'admin_org_leave' then
      insert into public.admin_resign_disable_log (event, source, name, detail)
      values ('skipped_rehired', v_src, v_n, '人力明細仍有同名「在職」，不停用帳號');
    end if;
    return jsonb_build_object('ok', true, 'name', v_n, 'source', v_src, 'dry_run', v_dry,
      'skipped_rehired', true, 'no_account', false, 'disabled', '[]'::jsonb, 'would_disable', '[]'::jsonb, 'skipped', '[]'::jsonb);
  end if;

  -- 完全沒有同名帳號
  if not exists (
    select 1 from public.toolbox_accounts a
    where regexp_replace(coalesce(nullif(a.name, ''), a.username, ''), '[\s　]', '', 'g') = v_n
  ) then
    if not v_dry then
      insert into public.admin_resign_disable_log (event, source, name, detail)
      values ('no_account', v_src, v_n, '查無同名工具箱帳號');
    end if;
    return jsonb_build_object('ok', true, 'name', v_n, 'source', v_src, 'dry_run', v_dry,
      'skipped_rehired', false, 'no_account', true, 'disabled', '[]'::jsonb, 'would_disable', '[]'::jsonb, 'skipped', '[]'::jsonb);
  end if;

  select count(*) into v_active_n
  from public.toolbox_accounts a
  where regexp_replace(coalesce(nullif(a.name, ''), a.username, ''), '[\s　]', '', 'g') = v_n
    and a.status = 'active';

  v_tag := '離職自動停用 ' || to_char(timezone('Asia/Taipei', now()), 'YYYY-MM-DD') || '（來源 ' || v_src || '）';

  for r in
    select a.id, a.username, a.team, a.role, a.status, a.note
    from public.toolbox_accounts a
    where regexp_replace(coalesce(nullif(a.name, ''), a.username, ''), '[\s　]', '', 'g') = v_n
      and a.status = 'active'
    order by a.username, a.id
  loop
    v_reason := case
      when coalesce(r.role, '') = 'admin' then 'role_admin'
      when v_n = any (v_protected) then 'protected_name'
    end;
    if v_reason is not null then
      v_skipped := v_skipped || jsonb_build_object('name', v_n, 'account_id', r.id, 'username', r.username, 'team', r.team, 'reason', v_reason);
      if not v_dry then
        insert into public.admin_resign_disable_log (event, source, name, account_id, username, prev_status, detail)
        values ('skipped_protected', v_src, v_n, r.id, r.username, r.status,
          case v_reason when 'role_admin' then '管理員帳號（role=admin）不自動停用' else '保護名單姓名不自動停用' end);
      end if;
      continue;
    end if;

    if v_dry then
      v_would := v_would || jsonb_build_object('name', v_n, 'account_id', r.id, 'username', r.username, 'team', r.team,
        'active_sessions', (select count(*) from public.toolbox_sessions s where s.user_id = r.id and s.expires_at >= now()));
      continue;
    end if;

    update public.toolbox_accounts a
       set status = 'disabled',
           note = case
             when coalesce(trim(a.note), '') = '' then v_tag
             else left(a.note, greatest(0, 500 - length(' ｜' || v_tag))) || ' ｜' || v_tag
           end,
           reviewed_at = now()
     where a.id = r.id
       and a.status = 'active';
    if not found then
      continue;
    end if;
    delete from public.toolbox_sessions where user_id = r.id;
    get diagnostics v_cnt = row_count;

    insert into public.admin_resign_disable_log (event, source, name, account_id, username, prev_status, sessions_cleared, detail)
    values ('disabled', v_src, v_n, r.id, r.username, r.status, v_cnt,
      '離職自動停用；帳號 team=' || coalesce(r.team, '') ||
      case when v_active_n > 1 then '；同名 active 帳號共 ' || v_active_n || ' 個，全部停用' else '' end);
    v_disabled := v_disabled || jsonb_build_object('name', v_n, 'account_id', r.id, 'username', r.username, 'team', r.team,
      'prev_status', r.status, 'sessions_cleared', v_cnt);
  end loop;

  return jsonb_build_object('ok', true, 'name', v_n, 'source', v_src, 'dry_run', v_dry,
    'skipped_rehired', false, 'no_account', false, 'active_accounts', v_active_n,
    'disabled', v_disabled, 'would_disable', v_would, 'skipped', v_skipped);
end;
$fn$;
revoke all on function public.admin_resign_disable_accounts(text, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2b. 復職提醒：人力明細改回在職時，若有被離職自動停用、尚未重新啟用的同名帳號 → 寫 rehire_notice（不自動啟用）
-- ---------------------------------------------------------------------------
create or replace function public.admin_resign_disable_rehire_notice(p_name text, p_source text)
returns int
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_n text := regexp_replace(coalesce(p_name, ''), '[\s　]', '', 'g');
  v_k int := 0;
  r record;
begin
  if v_n = '' then
    return 0;
  end if;
  for r in
    select distinct on (l.account_id) l.account_id, l.username
    from public.admin_resign_disable_log l
    join public.toolbox_accounts a on a.id = l.account_id
    where l.event = 'disabled'
      and l.restored_at is null
      and regexp_replace(coalesce(l.name, ''), '[\s　]', '', 'g') = v_n
      and a.status = 'disabled'
    order by l.account_id, l.id desc
  loop
    insert into public.admin_resign_disable_log (event, source, name, account_id, username, prev_status, detail)
    values ('rehire_notice', coalesce(nullif(trim(p_source), ''), 'admin_points_staff'), v_n, r.account_id, r.username, 'disabled',
      '人力明細改回在職，但此帳號仍是離職自動停用狀態（不會自動啟用）；如確定復職請到後台帳號管理重新啟用');
    v_k := v_k + 1;
  end loop;
  return v_k;
end;
$fn$;
revoke all on function public.admin_resign_disable_rehire_notice(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. trigger functions（皆有 exception 防護：絕不讓原本的儲存失敗）
-- ---------------------------------------------------------------------------
create or replace function public.admin_resign_disable_staff_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  begin
    if new.status = '離職' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
      perform public.admin_resign_disable_accounts(new.name, 'admin_points_staff');
    elsif new.status = '在職' and (tg_op = 'INSERT' or old.status = '離職') then
      perform public.admin_resign_disable_rehire_notice(new.name, 'admin_points_staff');
    end if;
  exception when others then
    raise warning 'admin_resign_disable_staff_trg（%）失敗，未停用帳號：% %', new.name, sqlstate, sqlerrm;
    begin
      insert into public.admin_resign_disable_log (event, source, name, detail)
      values ('error', 'admin_points_staff', coalesce(new.name, ''), left(sqlstate || ' ' || sqlerrm, 500));
    exception when others then
      null;
    end;
  end;
  return null;
end;
$fn$;
revoke all on function public.admin_resign_disable_staff_trg() from public, anon, authenticated;

create or replace function public.admin_resign_disable_org_leave_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  begin
    perform public.admin_resign_disable_accounts(new.name, 'admin_org_leave');
  exception when others then
    raise warning 'admin_resign_disable_org_leave_trg（%）失敗，未停用帳號：% %', new.name, sqlstate, sqlerrm;
    begin
      insert into public.admin_resign_disable_log (event, source, name, detail)
      values ('error', 'admin_org_leave', coalesce(new.name, ''), left(sqlstate || ' ' || sqlerrm, 500));
    exception when others then
      null;
    end;
  end;
  return null;
end;
$fn$;
revoke all on function public.admin_resign_disable_org_leave_trg() from public, anon, authenticated;

create or replace function public.admin_resign_disable_acct_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_k int;
begin
  begin
    update public.admin_resign_disable_log
       set restored_at = now()
     where account_id = new.id
       and event = 'disabled'
       and restored_at is null;
    get diagnostics v_k = row_count;
    if v_k > 0 then
      insert into public.admin_resign_disable_log (event, source, name, account_id, username, prev_status, detail)
      values ('restored', 'manual_enable', coalesce(nullif(new.name, ''), new.username, ''), new.id, new.username, old.status,
        '帳號重新啟用（' || coalesce(old.status, '') || '→active），離職自動停用紀錄標記已還原');
    end if;
  exception when others then
    raise warning 'admin_resign_disable_acct_trg（%）失敗：% %', new.id, sqlstate, sqlerrm;
    begin
      insert into public.admin_resign_disable_log (event, source, name, account_id, detail)
      values ('error', 'manual_enable', coalesce(nullif(new.name, ''), new.username, ''), new.id, left(sqlstate || ' ' || sqlerrm, 500));
    exception when others then
      null;
    end;
  end;
  return null;
end;
$fn$;
revoke all on function public.admin_resign_disable_acct_trg() from public, anon, authenticated;

drop trigger if exists admin_resign_disable_staff_iu on public.admin_points_staff;
create trigger admin_resign_disable_staff_iu
  after insert or update of status on public.admin_points_staff
  for each row
  when (new.status in ('離職', '在職'))
  execute function public.admin_resign_disable_staff_trg();

drop trigger if exists admin_resign_disable_org_leave_i on public.admin_org_leave;
create trigger admin_resign_disable_org_leave_i
  after insert on public.admin_org_leave
  for each row
  execute function public.admin_resign_disable_org_leave_trg();

drop trigger if exists admin_resign_disable_acct_restore on public.toolbox_accounts;
create trigger admin_resign_disable_acct_restore
  after update of status on public.toolbox_accounts
  for each row
  when (old.status is distinct from 'active' and new.status = 'active')
  execute function public.admin_resign_disable_acct_trg();

commit;

notify pgrst, 'reload schema';
