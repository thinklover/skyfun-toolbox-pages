-- 2026-11-26 處長同意執行（只新增本檔兩張表與三個函式，不動現有表）。
-- 行政績效中心 › 自動化抽查（新頁）：每件抽查一筆，含每個檢查點與整體結果、不通過通知草稿與待通知對象。
-- 與 admin_points_check（內部審件良率／點數用的抽查列）完全分開：本檔不改 admin_points_check、
-- 不改 admin_points_spot_check、不改 admin_points_payload，既有 11 月 69 筆與良率計算不受影響。
-- 依賴：admin_qa_user_id(p_token)、toolbox_accounts、admin_points_staff、pgcrypto（extensions.digest）

create table if not exists public.admin_points_spot_log (
  id            bigserial primary key,
  ext_id        text not null unique,                 -- 小幫手給的紀錄 id；同 id 再寫入＝覆蓋
  checked_at    timestamptz not null default now(),   -- 抽查時間
  case_no       text not null,                        -- 案號
  address       text not null default '',
  case_type     text not null check (case_type in ('物審','房客審核','合約預審','複審','修繕審核','解約審核','其他')),
  case_date     date,
  reviewer      text not null,                        -- 審件人（被抽查的行政）
  checker       text not null default '',             -- 抽查人
  leader        text not null default '',             -- 寫入當下依人力明細帶出的小組長
  source        text not null default '抽查小幫手',     -- 抽查小幫手／工具箱匯入
  is_test       boolean not null default false,       -- 測試資料（可整批刪：delete from admin_points_spot_log where is_test）
  spot_key      text,                                 -- 選填參考碼（只存，不連動小組長抽查／良率）
  items         jsonb not null,                       -- [{no, content, result: pass|fail|pending, reason, rule}]
  overall       text not null check (overall in ('pass','fail','pending')),
  notify_status text not null default 'none' check (notify_status in ('none','todo','sent')),
  notify_targets jsonb not null default '[]'::jsonb,  -- [{role, name}]
  notify_draft  text not null default '',
  notified_at   timestamptz,
  notified_by   text,
  created_by    text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists admin_points_spot_log_checked_idx on public.admin_points_spot_log (checked_at desc);
create index if not exists admin_points_spot_log_reviewer_idx on public.admin_points_spot_log (reviewer);
alter table public.admin_points_spot_log enable row level security;  -- 只透過下列 RPC 存取

-- 抽查小幫手專用寫入金鑰（只存雜湊；金鑰本身由處長保管後交給小幫手）
create table if not exists public.admin_points_spot_log_key (
  label      text primary key,
  key_hash   text not null,
  created_at timestamptz not null default now()
);
alter table public.admin_points_spot_log_key enable row level security;

-- 寫入：p_token（組長／處長登入工具箱）或 p_bot_key（抽查小幫手）二擇一；p_records 為陣列
create or replace function public.admin_points_spot_log_ingest(p_token text, p_bot_key text, p_records jsonb)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_me text;
  v_uid uuid;
  r jsonb;
  v_items jsonb;
  v_overall text;
  v_leader text;
  v_saved int := 0;
  v_err text[] := '{}';
  v_i int := 0;
begin
  if coalesce(p_bot_key, '') <> '' then
    if not exists (select 1 from public.admin_points_spot_log_key k
                   where k.key_hash = encode(digest(p_bot_key, 'sha256'), 'hex')) then
      return json_build_object('ok', false, 'error', '小幫手金鑰不對');
    end if;
    v_me := '抽查小幫手';
  else
    v_uid := public.admin_qa_user_id(p_token);
    if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
    select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
    if not (v_me in ('簡為倢', '邱奕棋', '黃怡婷') or exists (select 1 from public.admin_points_staff s where s.leader = v_me)) then
      return json_build_object('ok', false, 'error', '只有處長與組長可以寫入抽查紀錄');
    end if;
  end if;
  if jsonb_typeof(p_records) <> 'array' then
    return json_build_object('ok', false, 'error', 'p_records 要是陣列');
  end if;
  for r in select * from jsonb_array_elements(p_records) loop
    v_i := v_i + 1;
    begin
      v_items := r->'items';
      if coalesce(r->>'caseNo','') = '' or coalesce(r->>'reviewer','') = '' or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
        raise exception '缺少案號、審件人或檢查點';
      end if;
      if exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' not in ('pass','fail','pending')) then
        raise exception '檢查點結果要是 pass／fail／pending';
      end if;
      if exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' = 'fail' and coalesce(x->>'reason','') = '') then
        raise exception '不通過的檢查點要寫原因';
      end if;
      v_overall := case
        when exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' = 'fail') then 'fail'
        when exists (select 1 from jsonb_array_elements(v_items) x where x->>'result' = 'pending') then 'pending'
        else 'pass' end;
      select s.leader into v_leader from public.admin_points_staff s where s.name = r->>'reviewer';
      insert into public.admin_points_spot_log as l
        (ext_id, checked_at, case_no, address, case_type, case_date, reviewer, checker, leader, source, is_test, spot_key,
         items, overall, notify_status, notify_targets, notify_draft, created_by)
      values (
        coalesce(nullif(r->>'id',''), (r->>'caseNo') || '|' || (r->>'caseType') || '|' || coalesce(r->>'checkedAt', now()::text)),
        coalesce((r->>'checkedAt')::timestamptz, now()), r->>'caseNo', coalesce(r->>'address',''), r->>'caseType',
        nullif(r->>'caseDate','')::date, r->>'reviewer', coalesce(nullif(r->>'checker',''), v_me),
        coalesce(nullif(v_leader,''), coalesce(r->>'leader','')), coalesce(nullif(r->>'source',''), v_me),
        coalesce((r->>'test')::boolean, false), nullif(r->>'spotKey',''), v_items, v_overall,
        case when v_overall = 'fail' then 'todo' else 'none' end,
        case when v_overall = 'fail' then jsonb_build_array(
          jsonb_build_object('role','該組小組長','name', coalesce(nullif(v_leader,''), r->>'leader', '')),
          jsonb_build_object('role','案件本人（審件人）','name', r->>'reviewer')) else '[]'::jsonb end,
        coalesce(r#>>'{notify,draft}', ''), v_me)
      on conflict (ext_id) do update set
        checked_at = excluded.checked_at, case_no = excluded.case_no, address = excluded.address,
        case_type = excluded.case_type, case_date = excluded.case_date, reviewer = excluded.reviewer,
        checker = excluded.checker, leader = excluded.leader, source = excluded.source, is_test = excluded.is_test, spot_key = excluded.spot_key,
        items = excluded.items, overall = excluded.overall,
        notify_status = case when l.notify_status = 'sent' and excluded.overall = 'fail' then 'sent' else excluded.notify_status end,
        notify_targets = excluded.notify_targets, notify_draft = excluded.notify_draft, updated_at = now();
      v_saved := v_saved + 1;
    exception when others then
      v_err := v_err || format('第 %s 筆：%s', v_i, sqlerrm);
    end;
  end loop;
  return json_build_object('ok', cardinality(v_err) = 0, 'saved', v_saved, 'errors', to_json(v_err));
end;
$$;
revoke all on function public.admin_points_spot_log_ingest(text, text, jsonb) from public;
grant execute on function public.admin_points_spot_log_ingest(text, text, jsonb) to anon, authenticated;

-- 讀取：處長看全部，組長看自己那組
create or replace function public.admin_points_spot_log_list(p_token text, p_start date, p_end date)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_uid uuid; v_me text; v_all boolean;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
  v_all := v_me in ('簡為倢', '邱奕棋', '黃怡婷');
  return json_build_object('ok', true, 'records', coalesce((
    select json_agg(json_build_object(
      'id', l.ext_id, 'checkedAt', l.checked_at, 'caseNo', l.case_no, 'address', l.address, 'caseType', l.case_type,
      'caseDate', l.case_date, 'reviewer', l.reviewer, 'checker', l.checker, 'leader', l.leader, 'source', l.source,
      'spotKey', l.spot_key, 'test', l.is_test, 'items', l.items, 'overall', l.overall,
      'notify', case when l.notify_status = 'none' then null else json_build_object(
        'status', l.notify_status, 'targets', l.notify_targets, 'draft', l.notify_draft) end
    ) order by l.checked_at desc)
    from public.admin_points_spot_log l
    where l.checked_at >= p_start and l.checked_at < p_end + 1
      and (v_all or l.leader = v_me)
  ), '[]'::json));
end;
$$;
revoke all on function public.admin_points_spot_log_list(text, date, date) from public;
grant execute on function public.admin_points_spot_log_list(text, date, date) to anon, authenticated;

-- 標示已通知（不發任何訊息；真的發 LINE 要另經處長同意後接機器人總管）
create or replace function public.admin_points_spot_log_mark(p_token text, p_ext_id text, p_sent boolean)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare v_uid uuid; v_me text;
begin
  v_uid := public.admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = v_uid;
  update public.admin_points_spot_log l
     set notify_status = case when p_sent then 'sent' else 'todo' end,
         notified_at = case when p_sent then now() end, notified_by = case when p_sent then v_me end, updated_at = now()
   where l.ext_id = p_ext_id and l.overall = 'fail'
     and (v_me in ('簡為倢', '邱奕棋', '黃怡婷') or l.leader = v_me);
  return json_build_object('ok', found);
end;
$$;
revoke all on function public.admin_points_spot_log_mark(text, text, boolean) from public;
grant execute on function public.admin_points_spot_log_mark(text, text, boolean) to anon, authenticated;

-- 產生小幫手金鑰（處長同意後手動執行一次，把明碼交給抽查小幫手，資料庫只留雜湊）：
-- insert into public.admin_points_spot_log_key (label, key_hash)
-- values ('抽查小幫手', encode(extensions.digest('<處長產生的隨機金鑰>', 'sha256'), 'hex'));
