-- 2026-12-18 處長 為倢：「財會專區營業處長要可以看到他們自己營業處的案件
--   然後檢查一下趙韋竣 陳佩嬋 陳志誠 他們的權限要跟營業處經理一樣 這裡沒有趙偉俊」
-- 狀態：未套用。共用資料庫（xpbownhiedurytlyqszu）需處長明確說「套用」才可執行。
-- 可重複執行；回滾見 rollback.sql。不動 lockdown-legacy-secret.sql。
--
-- 套用順序（本檔以下列版本為底，請先套用）：
--   1) supabase/pending-doc-ack-20261217/apply.sql（v2，toolbox_doc_ack_audience）
--   2) supabase/pending-biz-org-edit-20261218/apply.sql（admin_org_biz_supervisor）
--   其他函式的底稿皆為已套用的線上版本：
--     fin_report_mine              ← pending-office-invoice-client-20261211（已套用）
--     biz_system_change_role       ← biz-system-change-super-add-jian.sql
--     biz_system_change_managers   ← pending-bsc-hou-north（已套用）
--     biz_system_change_is_allowed_modifier ← biz-system-change-hou-modifier.sql
--     admin_points_office_managers ← admin-points-lease-due-remind.sql
--     escrow_handover_scope        ← pending-t150-zone-access-20261217（已套用）
--
-- 不動：fin_report_can_touch、fin_report_can_edit_rejected、fin_report_delete_own、fin_report_pause_stop、
--       fin_report_in_scope（營業處長看本處他人案件為唯讀；一般業務與財務全域權限不變）。
-- create or replace 不改既有 ACL；biz_system_change_role／biz_system_change_is_allowed_modifier 不另下 grant，
-- 維持線上現有權限（避免把 security-fix 收回的權限加回去）。

begin;

-- ---------------------------------------------------------------------------
-- 1) 補齊趙韋竣空白職稱（系統正確姓名為「趙韋竣」，非「趙偉俊」）
--    只在職稱仍空白時更新；已有職稱不覆蓋。
-- ---------------------------------------------------------------------------
update public.toolbox_accounts
   set job_title = '營業處經理'
 where status = 'active'
   and trim(coalesce(name, '')) = '趙韋竣'
   and trim(coalesce(job_title, '')) = '';

-- ---------------------------------------------------------------------------
-- 2) 內部 helper：登入者若為營業處經理（含處經理、儲備處經理、儲備營業處經理）
--    或比照名單（趙韋竣、陳佩嬋、陳志誠），回傳去空白後的營業處（team，如「高一處」「南一處」）；否則回 ''。
--    工讀生、team 空白一律回 ''。只給其他 security definer 函式呼叫，前端不能直接呼叫。
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_manager_office(p_uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $function$
  select coalesce((
    select regexp_replace(coalesce(a.team, ''), '\s', '', 'g')
      from public.toolbox_accounts a
     where a.id = p_uid
       and a.status = 'active'
       and trim(coalesce(a.job_title, '')) <> '工讀生'
       and regexp_replace(coalesce(a.team, ''), '\s', '', 'g') <> ''
       and (
         trim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理')
         or trim(coalesce(a.name, '')) in ('趙韋竣', '陳佩嬋', '陳志誠')
       )
     limit 1
  ), '');
$function$;

revoke execute on function public.fin_report_manager_office(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3) fin_report_mine：以現行全文為底（含 stopPaused*、officeClient），只改：
--    - 多取 v_mgr_office；範圍加上「營業處長看自己營業處」（fin_reports.office 去空白＝登入者營業處）
--    - limit 80 → 150（營業處長看全處，筆數較多）
--    - 非本人列標籤：is_proxy → viaProxy、is_member → viaMember、is_area（原本範圍內）→ viaArea、
--      否則（只因本營業處才看得到）→ viaOffice
--    - 頂層多回傳 managerOffice
--    權限：只影響「看得到」；代改退回件／暫停止付／刪除仍由 fin_report_can_touch 等既有函式把關（本檔不動）。
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fin_report_mine(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_names text[];
  v_members text[];
  v_mgr_office text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_names := public.fin_report_proxy_names(v_uid);
  v_members := public.fin_report_leader_members(v_uid);
  -- 2026-12-18 為倢「財會專區營業處長要可以看到他們自己營業處的案件」
  v_mgr_office := coalesce(public.fin_report_manager_office(v_uid), '');
  return json_build_object(
    'ok', true,
    'managerOffice', v_mgr_office,
    'rows', coalesce((
      select json_agg(j.obj order by j.created_at desc, j.id desc)
      from (
        select
          r.created_at,
          r.id,
          case
            when r.user_id = v_uid then b.obj
            else (b.obj::jsonb
                  || jsonb_build_object('userName', coalesce(nullif(r.user_name, ''), nullif(r.full_name, ''), ''))
                  || case when r.is_proxy then jsonb_build_object('viaProxy', true)
                          when r.is_member then jsonb_build_object('viaMember', true)
                          when r.is_area then jsonb_build_object('viaArea', true)
                          when v_mgr_office <> ''
                               and regexp_replace(coalesce(r.office, ''), '\s', '', 'g') = v_mgr_office
                            then jsonb_build_object('viaOffice', true)
                          else jsonb_build_object('viaArea', true) end
                 )::json
          end as obj
        from (
          select x.*,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_names)
                 ) as is_proxy,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_members)
                 ) as is_member,
                 public.fin_report_in_scope(v_uid, x) as is_area
          from public.fin_reports x
          where public.fin_report_in_scope(v_uid, x)
             or (v_mgr_office <> '' and regexp_replace(coalesce(x.office, ''), '\s', '', 'g') = v_mgr_office)
          order by x.created_at desc, x.id desc
          limit 150
        ) r
        cross join lateral (
          select json_build_object(
            'id', r.id,
            'createdAt', r.created_at,
            'issueType', r.issue_type,
            'status', coalesce(nullif(r.status, ''), 'submitted'),
            'rejectReason', coalesce(r.reject_reason, ''),
            'reviewNote', coalesce(r.review_note, ''),
            'handledAt', r.handled_at,
            'rejectedAt', case when coalesce(nullif(r.status, ''), 'submitted') = 'rejected' then r.rejected_at else null end,
            'rejectedBy', case when coalesce(nullif(r.status, ''), 'submitted') = 'rejected' then coalesce(r.rejected_by, '') else '' end,
            'address', coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''),
            'item', coalesce(
              nullif(r.payload->>'pkgItem', ''),
              nullif(r.payload->>'payItem', ''),
              nullif(r.payload->>'collectItem', ''),
              nullif(r.payload->>'suppItem', ''),
              nullif(r.payload->>'genItem', ''),
              nullif(r.payload->>'officeItem', ''),
              ''
            ),
            'financeFiles', case when coalesce(nullif(r.status, ''), 'submitted') = 'closed'
                                 then public.fin_report_finance_files_json(r.id) else '[]'::json end,
            -- 12/11 處長「財會專區止付新增暫停止付選項」：暫停止付記在 payload（status 不變）；->> 比對字串，不會因奇怪資料 raise
            'stopPaused', coalesce(r.payload->>'stopPaused', '') = 'true',
            'stopPausedAt', case when coalesce(r.payload->>'stopPaused', '') = 'true' then nullif(r.payload->>'stopPausedAt', '') else null end,
            'stopPausedBy', case when coalesce(r.payload->>'stopPaused', '') = 'true' then coalesce(r.payload->>'stopPausedBy', '') else '' end,
            'stopPauseReason', case when coalesce(r.payload->>'stopPaused', '') = 'true' then coalesce(r.payload->>'stopPauseReason', '') else '' end,
            -- 12/11 為倢「商辦部僅開立發票，客戶名字不會在紅框內出現」：address／clientInfo 皆空的商辦部案件，退回該路徑實際填的客戶欄位
            -- 退押：refundClient → invoiceClient → invoiceBuyer；其他：invoiceClient → invoiceBuyer。只採字串／數字；->> 與 jsonb_typeof 不會 raise
            'officeClient', case
              when btrim(coalesce(r.issue_type, '')) = '商辦部'
               and nullif(btrim(coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''), E' \t\r\n　'), '') is null
              then coalesce(
                case when btrim(coalesce(r.payload->>'officeItem', ''), E' \t\r\n　') = '退押'
                      and jsonb_typeof(r.payload->'refundClient') in ('string', 'number')
                     then nullif(btrim(r.payload->>'refundClient', E' \t\r\n　'), '') end,
                case when jsonb_typeof(r.payload->'invoiceClient') in ('string', 'number')
                     then nullif(btrim(r.payload->>'invoiceClient', E' \t\r\n　'), '') end,
                case when jsonb_typeof(r.payload->'invoiceBuyer') in ('string', 'number')
                     then nullif(btrim(r.payload->>'invoiceBuyer', E' \t\r\n　'), '') end,
                '')
              else '' end
          ) as obj
        ) b
      ) j
    ), '[]'::json)
  );
end;
$function$
;

grant execute on function public.fin_report_mine(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4) 趙韋竣、陳佩嬋、陳志誠 比照營業處經理
-- ---------------------------------------------------------------------------

-- 4a) 閱畢知悉應閱名單（以 pending-doc-ack-20261217 v2 為底；仍保留 active、real_name_ok、排除 6 人）
create or replace function public.toolbox_doc_ack_audience()
returns table (id uuid, name text, team text, job_title text)
language sql
stable
security definer
set search_path = public
as $function$
  select a.id,
         trim(coalesce(nullif(a.name, ''), a.username)) as name,
         trim(coalesce(a.team, '')) as team,
         trim(coalesce(a.job_title, '')) as job_title
    from public.toolbox_accounts a
   where a.status = 'active'
     and public.toolbox_real_name_ok(trim(coalesce(a.name, '')))
     and (
       trim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '營業區協理', '區協理')
       -- 2026-12-18 為倢：比照營業處經理（非工讀生）
       or (trim(coalesce(a.name, '')) in ('趙韋竣', '陳佩嬋', '陳志誠') and trim(coalesce(a.job_title, '')) <> '工讀生')
     )
     and trim(coalesce(a.name, '')) not in ('陳美睿', '蘇崇瑋', '許子緯', '張孟緹', '邱奕澤', '林呈錡');
$function$;

revoke all on function public.toolbox_doc_ack_audience() from public, anon, authenticated;

-- 4b) 系統欄位更改通報：角色（以 biz-system-change-super-add-jian.sql 為底）
create or replace function public.biz_system_change_role(p_uid uuid)
returns json
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_name text;
  v_team text;
  v_title text;
  v_role text := 'sales';
begin
  select
    trim(coalesce(nullif(a.name, ''), a.username)),
    trim(coalesce(a.team, '')),
    trim(coalesce(a.job_title, ''))
    into v_name, v_team, v_title
  from public.toolbox_accounts a where a.id = p_uid;
  if coalesce(v_name, '') = '' then
    return json_build_object('name', '', 'team', '', 'title', '', 'role', 'guest');
  end if;
  if v_name in ('黃怡婷', '簡為倢') then
    v_role := 'super';
  elsif v_team = '行政管理部' then
    v_role := 'admin';
  -- 2026-12-18 為倢：趙韋竣、陳佩嬋、陳志誠 比照營業處經理
  elsif v_title = '營業處經理' or v_name in ('趙韋竣', '陳佩嬋', '陳志誠') then
    v_role := 'manager';
  elsif v_team like '%處' then
    v_role := 'sales';
  else
    v_role := 'other';
  end if;
  return json_build_object('name', v_name, 'team', v_team, 'title', v_title, 'role', v_role);
end;
$function$;

-- 4c) 系統欄位更改通報：修改人（處長）下拉名單（以 pending-bsc-hou-north 已套用版本為底）
CREATE OR REPLACE FUNCTION public.biz_system_change_managers(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  return json_build_object(
    'ok', true,
    'managers', coalesce((
      select json_agg(json_build_object(
          'name', x.name,
          'team', x.team
        ) order by x.team, x.name)
      from (
        select distinct
          trim(coalesce(nullif(a.name, ''), a.username)) as name,
          trim(coalesce(a.team, '')) as team
        from public.toolbox_accounts a
        where a.status = 'active'
          and (
            (
              -- 2026-12-18 為倢：趙韋竣、陳佩嬋、陳志誠 比照營業處經理
              (trim(coalesce(a.job_title, '')) = '營業處經理'
               or trim(coalesce(nullif(a.name, ''), a.username)) in ('趙韋竣', '陳佩嬋', '陳志誠'))
              and trim(coalesce(a.team, '')) like '%處'
            )
            or (
              trim(coalesce(nullif(a.name, ''), a.username)) = public.biz_system_change_extra_modifier_name()
              and public.biz_system_change_can_pick_modifier(v_uid, public.biz_system_change_extra_modifier_name())
            )
          )
      ) x
    ), '[]'::json)
  );
end;
$function$
;

grant execute on function public.biz_system_change_managers(text) to anon, authenticated;

-- 4d) 系統欄位更改通報：送出／重送時驗證修改人（以 biz-system-change-hou-modifier.sql 為底）
--     與 4c 名單一致，否則名單選得到陳佩嬋、陳志誠，送出時卻被擋「修改人必須是營業處經理」。
create or replace function public.biz_system_change_is_allowed_modifier(p_name text, p_team text default '')
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_name text := left(trim(coalesce(p_name, '')), 40);
  v_team text := left(trim(coalesce(p_team, '')), 40);
  v_ok boolean := false;
begin
  if v_name = '' then
    return false;
  end if;
  if v_name = public.biz_system_change_extra_modifier_name() then
    select exists (
      select 1 from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(nullif(a.name, ''), a.username)) = v_name
    ) into v_ok;
    return coalesce(v_ok, false);
  end if;
  select exists (
    select 1 from public.toolbox_accounts a
    where a.status = 'active'
      -- 2026-12-18 為倢：趙韋竣、陳佩嬋、陳志誠 比照營業處經理
      and (trim(coalesce(a.job_title, '')) = '營業處經理'
           or trim(coalesce(nullif(a.name, ''), a.username)) in ('趙韋竣', '陳佩嬋', '陳志誠'))
      and trim(coalesce(nullif(a.name, ''), a.username)) = v_name
      and (v_team = '' or trim(coalesce(a.team, '')) = v_team)
  ) into v_ok;
  return coalesce(v_ok, false);
end;
$$;

-- 4e) 行政點數：營業處經理對照（以 admin-points-lease-due-remind.sql 為底）
create or replace function public.admin_points_office_managers()
returns table (office text, name text, line_bound boolean, username text)
language sql
stable
security definer
set search_path = public
as $$
  select
    trim(a.team) as office,
    trim(coalesce(nullif(a.name, ''), a.username)) as name,
    exists (
      select 1 from public.line_bindings b
      where b.user_id = a.id and coalesce(b.line_user_id, '') <> ''
    ) as line_bound,
    a.username
  from public.toolbox_accounts a
  where a.status = 'active'
    -- 2026-12-18 為倢：趙韋竣、陳佩嬋、陳志誠 比照營業處經理
    and (trim(coalesce(a.job_title, '')) = '營業處經理'
         or trim(coalesce(nullif(a.name, ''), a.username)) in ('趙韋竣', '陳佩嬋', '陳志誠'))
    and trim(coalesce(a.team, '')) ~ '處$'
  order by 1, 2;
$$;
revoke all on function public.admin_points_office_managers() from public, anon, authenticated;

-- 4f) 業務主管專區權限（以 pending-biz-org-edit-20261218 為底）
create or replace function public.admin_org_biz_supervisor(p_token text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  v_team text;
  v_title text;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_name, v_team, v_title
  from public.toolbox_accounts a
  where a.id = v_uid and a.status = 'active';
  if not found or coalesce(v_name, '') = '' then
    return null;
  end if;
  if v_name = any (array['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳']) then
    return v_name;
  end if;
  if v_title = '工讀生' then
    return null;
  end if;
  if v_team = '總經理室'
     or v_title in ('儲備處經理', '儲備營業處經理', '營業處經理', '營業區協理', '區協理')
     -- 2026-12-18 為倢：趙韋竣、陳佩嬋、陳志誠 比照營業處經理
     or v_name in ('趙韋竣', '陳佩嬋', '陳志誠') then
    return v_name;
  end if;
  return null;
end;
$function$;

revoke execute on function public.admin_org_biz_supervisor(text) from public, anon, authenticated;

-- 4g) 處長代管案件移轉範圍（以 pending-t150-zone-access-20261217 已套用版本為底）
CREATE OR REPLACE FUNCTION public.escrow_handover_scope(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_title text;
  v_team text;
  v_all boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.job_title, '')), trim(coalesce(a.team, ''))
    into v_me, v_title, v_team
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null then
    return null;
  end if;
  -- T-150：陳柏勳全區開通（看全部處長）
  v_all := v_me in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳') or v_team = '客服部';
  -- 2026-12-18 為倢：趙韋竣、陳佩嬋、陳志誠 比照營業處經理
  if not v_all and v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理')
     and v_me not in ('趙韋竣', '陳佩嬋', '陳志誠') then
    return null;
  end if;
  return jsonb_build_object('me', v_me, 'all', v_all);
end;
$function$;

revoke all on function public.escrow_handover_scope(text) from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
