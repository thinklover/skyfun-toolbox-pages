-- 北二處＋北三處 → 新北二處：資料庫歷史紀錄改名（待核准，尚未套用）
-- 做三件事，全部在同一個交易裡，任何一步出錯整份不生效：
--   A. 把各資料表「處所」欄位等於「北二處」或「北三處」的資料改成「新北二處」（只改整欄完全相等的值，不碰含其他文字的欄位）。
--   B. 把寫死北二處／北三處清單的函式補上「新北二處」（用線上現役函式的程式碼取代，不用 repo 舊版覆蓋），
--      否則改名後，解約申請等表單送「新北二處」會被函式拒絕。
--   C. 客訴處理案件（complaint_desk_cases，若已建立）內的處所一併改名。
-- 每一筆被改的資料、每一個被改的函式，改之前的內容都先存在 public.office_merge_backup，
-- 還原請跑 rollback.sql。
--
-- 這份「不包含」：toolbox_accounts.team（帳號單位）、各表的 team 欄位（當時帳號單位的副本）、
-- admin_points_staff.office（人力明細，來源是組織圖，會被同步蓋回去）、admin_points_lease_office_stats
-- （主鍵含處所，合併會衝突）。這些要等前端的組織圖、獎金、承保名單等清單也一起改完再處理，
-- 目前靠前端 OfficeDirectory 的別名機制（北二處／北三處＝新北二處）仍能正常運作。
--
-- 套用前請先跑 check.sql 看會改幾筆、哪些函式需要人工確認。

begin;

create table if not exists public.office_merge_backup (
  id bigserial primary key,
  kind text not null check (kind in ('row', 'function')),
  tbl text not null,          -- 資料表名；函式則為函式名
  col text not null default '',
  pk_col text not null default '',
  pk_val text not null default '',
  old_value text not null default '',  -- 資料列：原本的值；函式：原本的完整 create 語句
  created_at timestamptz not null default now()
);
alter table public.office_merge_backup enable row level security;
revoke all on public.office_merge_backup from anon, authenticated;

do $merge$
declare
  r record;
  v_n int;
  v_def text;
  v_new text;
  v_old_list constant text := '''北二處'', ''北三處''';
begin
  -- A. 資料表欄位
  for r in
    select * from (values
      ('admin_org_leave', 'id', 'office'),
      ('admin_lvr_audit', 'id', 'office'),
      ('admin_points_lease_due_remind_log', 'id', 'office'),
      ('biz_coverage_call', 'match_no', 'office'),
      ('fin_reports', 'id', 'office'),
      ('hr_reports', 'id', 'office'),
      ('object_cancel_requests', 'id', 'dept')
    ) as t(tbl, pk, col)
  loop
    if not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = r.tbl and column_name = r.col
    ) or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = r.tbl and column_name = r.pk
    ) then
      raise notice '略過 %.%（資料表或欄位不存在）', r.tbl, r.col;
      continue;
    end if;

    begin
      execute format(
        'insert into public.office_merge_backup (kind, tbl, col, pk_col, pk_val, old_value) '
        'select ''row'', %L, %L, %L, %I::text, %I from public.%I where %I in (''北二處'', ''北三處'')',
        r.tbl, r.col, r.pk, r.pk, r.col, r.tbl, r.col);
      execute format('update public.%I set %I = ''新北二處'' where %I in (''北二處'', ''北三處'')', r.tbl, r.col, r.col);
      get diagnostics v_n = row_count;
      raise notice '%.%：改了 % 筆', r.tbl, r.col, v_n;
    exception when unique_violation then
      -- 合併後和既有資料重複：這張表整個不改（回到這一段開始前），請人工處理
      raise notice '%.%：改名後會和既有資料重複（唯一鍵衝突），已略過，請人工處理', r.tbl, r.col;
    end;
  end loop;

  -- C. 客訴處理案件（jsonb）
  if to_regclass('public.complaint_desk_cases') is not null then
    insert into public.office_merge_backup (kind, tbl, col, pk_col, pk_val, old_value)
    select 'row', 'complaint_desk_cases', 'data.office', 'id', id, data ->> 'office'
    from public.complaint_desk_cases where data ->> 'office' in ('北二處', '北三處');
    update public.complaint_desk_cases
      set data = jsonb_set(data, '{office}', to_jsonb('新北二處'::text))
      where data ->> 'office' in ('北二處', '北三處');
    get diagnostics v_n = row_count;
    raise notice 'complaint_desk_cases.data.office：改了 % 筆', v_n;
  end if;

  -- B. 函式：清單裡有 '北二處', '北三處' 連在一起、且還沒有新北二處的，補上 '新北二處'
  for r in
    select f.oid, f.proname
    from (
      select p.oid, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f'
      offset 0   -- 擋住規劃器把下面的 pg_get_functiondef 提前套到聚合函式上
    ) f
    where pg_get_functiondef(f.oid) like '%北二處%' or pg_get_functiondef(f.oid) like '%北三處%'
  loop
    v_def := pg_get_functiondef(r.oid);
    if v_def like '%新北二處%' then
      raise notice '函式 %：已含新北二處，略過', r.proname;
    elsif position(v_old_list in v_def) > 0 then
      v_new := replace(v_def, v_old_list, v_old_list || ', ''新北二處''');
      insert into public.office_merge_backup (kind, tbl, old_value) values ('function', r.proname, v_def);
      execute v_new;
      raise notice '函式 %：已補上新北二處', r.proname;
    else
      raise notice '函式 %：寫了北二處／北三處但格式不同，請人工確認', r.proname;
    end if;
  end loop;
end
$merge$;

commit;
