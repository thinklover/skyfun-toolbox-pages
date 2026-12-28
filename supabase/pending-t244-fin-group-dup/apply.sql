-- T-244（2026-12-28）財會專區「重複送件開放組長刪除」
-- ※ 未套用。只產檔，需經同意才可執行。測試站與正式站共用同一個資料庫，執行即正式生效。
-- 內容：
--   1. 新增稽核表 public.fin_report_dup_delete_log（RLS 開啟、不給 anon／authenticated 任何直接讀寫；只由下方 security definer 函式寫入）。
--   2. 新增 public.fin_report_leader_delete_duplicate(p_token text, p_id bigint) returns json（security definer）。
--      全部條件通過才刪除，且先把刪除前的案件內容、附件列寫入稽核表：
--        a. 已登入（admin_qa_user_id）
--        b. 呼叫者是組長（fin_report_is_leader）
--        c. 目標案件存在
--        d. 目標是本人送的（user_id＝呼叫者），或填寫人是其組員
--           （toolbox_accounts.name 或 fin_reports.user_name 去空白後 = any(fin_report_leader_members)，與 fin_report_mine 的 is_member 同一份組員名單）
--        e. 目標狀態為 submitted／resubmitted／rejected（processing、closed 不可刪）
--        f. 目標是重複送件：存在另一筆符合 ADDR_DUP_TYPE 規則的案件
--           （fin_report_addr_guarded＝有標準化地址且非商辦部／領據照會完成；同 fin_report_addr_norm 地址；同 issue_type；
--             細項 pkgItem／payItem／collectItem／suppItem／genItem／officeItem／stopCategory 第一個非空相同，任一方為空視為相同；
--             對方狀態為 submitted／resubmitted／processing／rejected）
--   3. 授權比照 fin_report_delete_own：revoke from public；grant execute to anon, authenticated, service_role。
-- 附件：fin_report_files／fin_report_finance_files 依既有外鍵 on delete cascade；Storage 檔案留存（同 fin_report_bo_delete／fin_report_delete_own）。
-- 可重複執行。本檔不含任何密碼值，不涉及任何其他既有函式。

begin;

create table if not exists public.fin_report_dup_delete_log (
  id bigserial primary key,
  report_id bigint not null,
  deleted_by uuid,
  deleted_by_name text,
  report_snapshot jsonb,
  files_snapshot jsonb,
  duplicate_of bigint[],
  deleted_at timestamptz not null default now()
);

create index if not exists fin_report_dup_delete_log_report_id_idx
  on public.fin_report_dup_delete_log (report_id);

alter table public.fin_report_dup_delete_log enable row level security;
-- 不建立任何 policy：anon／authenticated 直接讀寫一律被 RLS 擋；再把表與序號的權限也收回
revoke all on table public.fin_report_dup_delete_log from public;
revoke all on table public.fin_report_dup_delete_log from anon, authenticated;
revoke all on sequence public.fin_report_dup_delete_log_id_seq from public;
revoke all on sequence public.fin_report_dup_delete_log_id_seq from anon, authenticated;

create or replace function public.fin_report_leader_delete_duplicate(p_token text, p_id bigint)
 returns json
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me_name text;
  v_members text[];
  r public.fin_reports;
  v_status text;
  v_norm text;
  v_sub text;
  v_own boolean;
  v_member boolean;
  v_dups bigint[];
  v_files jsonb;
  v_fin_files jsonb;
  v_paths text[];
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not coalesce(public.fin_report_is_leader(v_uid), false) then
    return json_build_object('ok', false, 'error', '只有組長可以刪除重複送件');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  -- 先取地址拿 advisory lock（與 fin_report_submit 的 ADDR_DUP_TYPE 同一把鎖），
  -- 避免兩人同時各刪互為重複的兩筆，最後兩筆都不見
  select public.fin_report_addr_norm(x.payload->>'address') into v_norm
  from public.fin_reports x where x.id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if coalesce(v_norm, '') <> '' then
    perform pg_advisory_xact_lock(hashtext('fin_addr:' || v_norm));
  end if;

  select * into r from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  v_members := coalesce(public.fin_report_leader_members(v_uid), '{}'::text[]);
  v_own := r.user_id is not null and r.user_id = v_uid;
  v_member := exists (
      select 1 from public.toolbox_accounts a
      where a.id = r.user_id
        and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_members)
    )
    or (regexp_replace(coalesce(r.user_name, ''), '\s', '', 'g') <> ''
        and regexp_replace(coalesce(r.user_name, ''), '\s', '', 'g') = any (v_members));
  if not (v_own or v_member) then
    return json_build_object('ok', false, 'error', '只能刪除本人或組員送出的重複件');
  end if;

  v_status := coalesce(nullif(r.status, ''), 'submitted');
  if v_status not in ('submitted', 'resubmitted', 'rejected') then
    return json_build_object('ok', false, 'error', '財務已在處理或已結案的案件不能刪除，請聯絡財務部');
  end if;

  if not coalesce(public.fin_report_addr_guarded(r), false) then
    return json_build_object('ok', false, 'error', '此案件不適用重複送件規則（無地址、商辦部或領據照會完成），不能刪除');
  end if;

  v_norm := public.fin_report_addr_norm(r.payload->>'address');
  v_sub := btrim(coalesce(
    nullif(r.payload->>'pkgItem', ''),
    nullif(r.payload->>'payItem', ''),
    nullif(r.payload->>'collectItem', ''),
    nullif(r.payload->>'suppItem', ''),
    nullif(r.payload->>'genItem', ''),
    nullif(r.payload->>'officeItem', ''),
    nullif(r.payload->>'stopCategory', ''),
    ''
  ));

  select array_agg(o.id order by o.created_at desc, o.id desc)
    into v_dups
  from public.fin_reports o
  where o.id <> r.id
    and public.fin_report_addr_guarded(o)
    and coalesce(nullif(o.status, ''), 'submitted') in ('submitted', 'resubmitted', 'rejected', 'processing')
    and public.fin_report_addr_norm(o.payload->>'address') = v_norm
    and btrim(coalesce(o.issue_type, '')) = btrim(coalesce(r.issue_type, ''))
    and (
      v_sub = ''
      or btrim(coalesce(
           nullif(o.payload->>'pkgItem', ''),
           nullif(o.payload->>'payItem', ''),
           nullif(o.payload->>'collectItem', ''),
           nullif(o.payload->>'suppItem', ''),
           nullif(o.payload->>'genItem', ''),
           nullif(o.payload->>'officeItem', ''),
           nullif(o.payload->>'stopCategory', ''),
           ''
         )) in ('', v_sub)
    );
  if v_dups is null or cardinality(v_dups) = 0 then
    return json_build_object('ok', false, 'error', '此案件不是重複送件（同地址沒有相同類別的其他未結案案件），不能刪除');
  end if;

  -- 刪除前快照（主表整列＋附件列＋財務提供檔案列）
  select coalesce(jsonb_agg(to_jsonb(f) order by f.id), '[]'::jsonb) into v_files
  from public.fin_report_files f where f.report_id = r.id;
  select coalesce(jsonb_agg(to_jsonb(ff) order by ff.id), '[]'::jsonb) into v_fin_files
  from public.fin_report_finance_files ff where ff.report_id = r.id;
  select coalesce(array_agg(nullif(trim(f.path), '')), '{}'::text[]) into v_paths
  from public.fin_report_files f
  where f.report_id = r.id and nullif(trim(f.path), '') is not null;
  select nullif(btrim(coalesce(a.name, '')), '') into v_me_name
  from public.toolbox_accounts a where a.id = v_uid;

  insert into public.fin_report_dup_delete_log (
    report_id, deleted_by, deleted_by_name, report_snapshot, files_snapshot, duplicate_of
  ) values (
    r.id, v_uid, v_me_name, to_jsonb(r),
    jsonb_build_object('files', v_files, 'financeFiles', v_fin_files),
    v_dups
  );

  -- 只刪主表；附件列靠既有外鍵 on delete cascade（同 fin_report_bo_delete／fin_report_delete_own）
  delete from public.fin_reports where id = r.id;

  return json_build_object(
    'ok', true,
    'id', r.id,
    'duplicateOf', to_json(v_dups),
    'paths', coalesce(to_json(v_paths), '[]'::json)
  );
end;
$function$;

-- 授權比照 fin_report_delete_own（acl: postgres, service_role, anon, authenticated；不給 PUBLIC）
revoke all on function public.fin_report_leader_delete_duplicate(text, bigint) from public;
grant execute on function public.fin_report_leader_delete_duplicate(text, bigint) to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
