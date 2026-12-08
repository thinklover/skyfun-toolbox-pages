-- 財會案件儀表板：行政只看／只處理自己＋代理對象的案件；業務代理人也看得到代理對象的案件
-- 規則（處長 12/08 決定）：
--   * 看全部＆處理全部：財務部、總經理室、簡為倢／黃怡婷／邱奕棋（不變）
--   * 其他人（行政管理部、業務…）：自己的案件＋「代理對象」的案件
--   * 行政小組長（侯思廷＝北區、童翊桓＝中區、李芷琳＝南區；以人力明細 admin_points_staff「組長」欄的在職組員
--     所在地區推算，與前台 VIEW_AREA 一致）：再加上「管轄地區內」的案件。
--     案件對應地區＝案件地址（payload.address，沒有則 clientInfo）的縣市 → 北／中／南區；
--     看不出縣市（沒有地址，例如商辦部）的案件改用填單處所（fin_reports.office：○○處依地名、台中館→中區、中華／信義／新莊／大安館→北區）；
--     處所是「行政管理部」等無法分區的就不歸任何區。
--     另外：組長欄＝我的在職組員（含工讀生）填的案件，不論在哪一區，小組長都看得到／處理得到。
--   * 小組長的處理權：fin_report_finance_set_status／finance_reject 與 fin_report_list_for_finance 的閘門改為
--     「fin_report_is_finance 或 fin_report_is_leader（人力明細組長欄有在職組員的人）」，範圍仍限 fin_report_can_touch；
--     其他業務不是小組長，不會因此取得處理權。
--   * 代理關係（雙向）：admin_org_chart 每列「A 的代理人是 B」→ A、B 互相看得到、處理得到對方的案件。
--     A 那一列須「在職」；B 不必在組織圖有列（例如業務林信良、童翊桓）。姓名去空白後比對。
--   * 業務原有範圍不擴大：只多代理對象的案件。業務本身仍不能處理（fin_report_is_finance 閘門不變）。
-- 動到的函式：新增 fin_report_can_view_all / fin_report_proxy_names / fin_report_area_of_region / fin_report_area_of_address / fin_report_leader_areas / fin_report_leader_members / fin_report_is_leader / fin_report_area_of_office / fin_report_case_area / fin_report_in_scope / fin_report_can_touch(uuid, fin_reports)；
--   改 fin_report_list_for_finance、fin_report_mine、fin_report_finance_set_status、fin_report_finance_reject。
--   fin_report_is_finance、fin_report_row_json 不動。
-- 回滾：rollback.sql（原函式為 2026-12-08 從共用資料庫唯讀讀出）

-- 看全部／處理全部的人（比 fin_report_is_finance 窄：拿掉「行政管理部」整個部門）
create or replace function public.fin_report_can_view_all(p_uid uuid)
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
        regexp_replace(coalesce(a.team, ''), '\s', '', 'g') in ('財務部', '總經理室')
        or regexp_replace(coalesce(a.name, ''), '\s', '', 'g') in ('黃怡婷', '邱奕棋', '簡為倢')
      )
  );
$$;

-- 這個人的代理對象姓名（雙向）：我是某列的「代理人」→ 該列的人；我是某列的人 → 我的代理人
create or replace function public.fin_report_proxy_names(p_uid uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  with me as (
    select regexp_replace(coalesce(a.name, ''), '\s', '', 'g') nm
    from public.toolbox_accounts a
    where a.id = p_uid and a.status = 'active'
  ),
  pairs as (
    select regexp_replace(coalesce(p->>'name', ''), '\s', '', 'g') a_name,
           regexp_replace(coalesce(p->>'deputy', ''), '\s', '', 'g') b_name
    from public.admin_org_chart c
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(c.data->'groups') = 'array' then c.data->'groups' else '[]'::jsonb end
    ) g
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(g->'people') = 'array' then g->'people' else '[]'::jsonb end
    ) p
    where c.id = 1
      and btrim(coalesce(p->>'status', '')) = '在職'
  )
  select coalesce(array_agg(distinct x.n), '{}'::text[])
  from (
    select pairs.a_name n from pairs, me where me.nm <> '' and pairs.b_name = me.nm and pairs.a_name <> ''
    union
    select pairs.b_name n from pairs, me where me.nm <> '' and pairs.a_name = me.nm and pairs.b_name <> ''
  ) x
  where x.n <> (select nm from me);
$$;

-- 地區對照：人力明細部別（台北、新北、台中…）或縣市（台北市、新竹縣、臺中市…）→ 北區／中區／南區（同前台 TAKEUP_AREAS；東部及離島不歸區）
create or replace function public.fin_report_area_of_region(p_region text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when x in ('台北', '新北', '基隆', '桃園', '宜蘭', '新竹', '苗栗', '大台北') then '北區'
    when x in ('台中', '彰化', '南投', '雲林') then '中區'
    when x in ('嘉義', '台南', '高雄', '屏東') then '南區'
    else ''
  end
  from (
    select regexp_replace(translate(btrim(coalesce(p_region, '')), '臺', '台'), '[市縣]$', '') as x
  ) t;
$$;

-- 案件地址 → 地區：取開頭的縣市（容許前面有郵遞區號／空白）
create or replace function public.fin_report_area_of_address(p_addr text)
returns text
language sql
immutable
set search_path = public
as $$
  select public.fin_report_area_of_region(
    substring(translate(coalesce(p_addr, ''), '臺', '台') from '^[\s0-9]*([^\s0-9]{2}[縣市])')
  );
$$;

-- 這個人管轄的地區（行政小組長）：人力明細「組長」欄＝我、在職的組員，其所在地區對應的北／中／南區
create or replace function public.fin_report_leader_areas(p_uid uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct public.fin_report_area_of_region(s.region)), '{}'::text[])
  from public.toolbox_accounts me
  join public.admin_points_staff s
    on regexp_replace(coalesce(s.leader, ''), '\s', '', 'g') = regexp_replace(coalesce(me.name, ''), '\s', '', 'g')
  where me.id = p_uid
    and me.status = 'active'
    and btrim(coalesce(me.name, '')) <> ''
    and s.status = '在職'
    and public.fin_report_area_of_region(s.region) <> '';
$$;

-- 填單處所 → 地區（沒有地址的案件的備案）：「中華館」等館別、「北一處」等營業處；無法分區（行政管理部等）回空字串
create or replace function public.fin_report_area_of_office(p_office text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when x = '' then ''
    when x like '%館' then
      case when x like '台中%' then '中區'
           when x in ('中華館', '信義館', '新莊館', '大安館') then '北區'
           else '' end
    when x like '%處' then
      case when x like '南投%' then '中區'
           when left(x, 1) in ('北', '基', '宜', '桃', '竹', '苗') then '北區'
           when left(x, 1) in ('中', '彰', '雲') then '中區'
           when left(x, 1) in ('嘉', '南', '高', '屏') then '南區'
           else '' end
    else ''
  end
  from (select regexp_replace(translate(coalesce(p_office, ''), '臺', '台'), '\s', '', 'g') as x) t;
$$;

-- 案件的地區：地址（沒有則 clientInfo）開頭看得出縣市就用縣市；看不出縣市（沒有地址，例如商辦部的 clientInfo 是客戶名）才用填單處所
create or replace function public.fin_report_case_area(p_row public.fin_reports)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when substring(
           translate(coalesce(nullif(p_row.payload->>'address', ''), nullif(p_row.payload->>'clientInfo', ''), ''), '臺', '台')
           from '^[\s0-9]*([^\s0-9]{2}[縣市])'
         ) is null
      then public.fin_report_area_of_office(p_row.office)
    else public.fin_report_area_of_address(coalesce(nullif(p_row.payload->>'address', ''), nullif(p_row.payload->>'clientInfo', ''), ''))
  end;
$$;

-- 小組長的組員（人力明細「組長」欄＝我、在職，含工讀生）姓名，不含自己
create or replace function public.fin_report_leader_members(p_uid uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct regexp_replace(s.name, '\s', '', 'g')), '{}'::text[])
  from public.toolbox_accounts me
  join public.admin_points_staff s
    on regexp_replace(coalesce(s.leader, ''), '\s', '', 'g') = regexp_replace(coalesce(me.name, ''), '\s', '', 'g')
  where me.id = p_uid
    and me.status = 'active'
    and btrim(coalesce(me.name, '')) <> ''
    and s.status = '在職'
    and btrim(coalesce(s.name, '')) <> ''
    and regexp_replace(s.name, '\s', '', 'g') <> regexp_replace(coalesce(me.name, ''), '\s', '', 'g');
$$;

-- 是不是行政小組長（人力明細組長欄有在職組員）
create or replace function public.fin_report_is_leader(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select cardinality(public.fin_report_leader_members(p_uid)) > 0;
$$;

-- 案件在不在這個人的範圍內（不含「看全部」）：自己的案件、代理對象（雙向）的案件、
-- 小組長：管轄地區的案件＋組員填的案件
create or replace function public.fin_report_in_scope(p_uid uuid, p_row public.fin_reports)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (p_row.user_id is not null and p_row.user_id = p_uid)
      or (
        p_row.user_id is not null
        and exists (
          select 1 from public.toolbox_accounts o
          where o.id = p_row.user_id
            and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') = any (public.fin_report_proxy_names(p_uid))
        )
      )
      or (
        p_row.user_id is not null
        and exists (
          select 1 from public.toolbox_accounts o
          where o.id = p_row.user_id
            and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') = any (public.fin_report_leader_members(p_uid))
        )
      )
      or (
        public.fin_report_case_area(p_row) <> ''
        and public.fin_report_case_area(p_row) = any (public.fin_report_leader_areas(p_uid))
      );
$$;

-- 可不可以檢視／處理這個案件：看全部的人，或案件在自己的範圍內
create or replace function public.fin_report_can_touch(p_uid uuid, p_row public.fin_reports)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.fin_report_can_view_all(p_uid) or public.fin_report_in_scope(p_uid, p_row);
$$;

revoke all on function public.fin_report_can_view_all(uuid) from public, anon, authenticated;
revoke all on function public.fin_report_proxy_names(uuid) from public, anon, authenticated;
revoke all on function public.fin_report_leader_areas(uuid) from public, anon, authenticated;
revoke all on function public.fin_report_leader_members(uuid) from public, anon, authenticated;
revoke all on function public.fin_report_is_leader(uuid) from public, anon, authenticated;
revoke all on function public.fin_report_case_area(public.fin_reports) from public, anon, authenticated;
revoke all on function public.fin_report_in_scope(uuid, public.fin_reports) from public, anon, authenticated;
revoke all on function public.fin_report_can_touch(uuid, public.fin_reports) from public, anon, authenticated;

-- 前台案件清單（財務可視者＋行政小組長）：非「看全部」者只回自己＋代理對象＋（小組長）管轄地區與組員的案件（先過濾再 limit）
-- 標記：viaProxy＝代理對象、viaMember＝組員填的、viaArea＝只因管轄地區看到；小組長的每一列另有 canHandle:true（可處理）
create or replace function public.fin_report_list_for_finance(p_token text, p_limit integer default 100)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_lim int := greatest(1, least(coalesce(p_limit, 100), 300));
  v_all boolean;
  v_leader boolean;
  v_names text[];
  v_areas text[];
  v_members text[];
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_leader := public.fin_report_is_leader(v_uid);
  if not (public.fin_report_is_finance(v_uid) or v_leader) then
    return json_build_object('ok', false, 'error', '僅財務部／行政／總經理室可查看');
  end if;
  v_all := public.fin_report_can_view_all(v_uid);
  v_names := case when v_all then '{}'::text[] else public.fin_report_proxy_names(v_uid) end;
  v_areas := case when v_all then '{}'::text[] else public.fin_report_leader_areas(v_uid) end;
  v_members := case when v_all then '{}'::text[] else public.fin_report_leader_members(v_uid) end;
  return json_build_object(
    'ok', true,
    'scope', case when v_all then 'all' else 'own' end,
    'leader', (v_leader and not v_all),
    'rows', coalesce((
      select json_agg(
        (public.fin_report_row_json(r.rec)::jsonb
          || case
               when v_all or r.user_id = v_uid then '{}'::jsonb
               when r.is_proxy then jsonb_build_object('viaProxy', true)
               when r.is_member then jsonb_build_object('viaMember', true)
               else jsonb_build_object('viaArea', true)
             end
          || case when v_leader and not v_all then jsonb_build_object('canHandle', true) else '{}'::jsonb end
        )::json
        order by r.created_at desc, r.id desc
      )
      from (
        select x as rec, x.id, x.created_at, x.user_id,
               exists (
                 select 1 from public.toolbox_accounts a
                 where a.id = x.user_id
                   and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_names)
               ) as is_proxy,
               exists (
                 select 1 from public.toolbox_accounts a
                 where a.id = x.user_id
                   and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_members)
               ) as is_member
        from public.fin_reports x
        where v_all
           or public.fin_report_in_scope(v_uid, x)
        order by x.created_at desc, x.id desc
        limit v_lim
      ) r
    ), '[]'::json)
  );
end;
$$;

-- 填單人／業務：自己送出的案件＋代理對象（viaProxy）＋（小組長）組員（viaMember）與管轄地區（viaArea）的案件；
-- 他人案件多 userName，仍不含附件網址與明細
create or replace function public.fin_report_mine(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_names text[];
  v_members text[];
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_names := public.fin_report_proxy_names(v_uid);
  v_members := public.fin_report_leader_members(v_uid);
  return json_build_object(
    'ok', true,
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
                 ) as is_member
          from public.fin_reports x
          where public.fin_report_in_scope(v_uid, x)
          order by x.created_at desc, x.id desc
          limit 80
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
            'address', coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''),
            'item', coalesce(
              nullif(r.payload->>'pkgItem', ''),
              nullif(r.payload->>'payItem', ''),
              nullif(r.payload->>'collectItem', ''),
              nullif(r.payload->>'suppItem', ''),
              nullif(r.payload->>'genItem', ''),
              nullif(r.payload->>'officeItem', ''),
              ''
            )
          ) as obj
        ) b
      ) j
    ), '[]'::json)
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.fin_report_finance_set_status(p_token text, p_id bigint, p_status text, p_note text DEFAULT ''::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_status text := lower(trim(coalesce(p_status, '')));
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_row public.fin_reports;
  v_cur text;
  v_actor text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not (public.fin_report_is_finance(v_uid) or public.fin_report_is_leader(v_uid)) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可操作');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_status not in ('processing', 'closed') then
    return json_build_object('ok', false, 'error', '狀態僅能設為 processing 或 closed');
  end if;

  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if not coalesce(public.fin_report_can_touch(v_uid, v_row), false) then
    return json_build_object('ok', false, 'error', '只能處理自己與代理對象的案件');
  end if;

  v_cur := coalesce(nullif(v_row.status, ''), 'submitted');
  if v_cur = 'rejected' then
    return json_build_object('ok', false, 'error', '已退件案件請走補件流程');
  end if;
  if v_cur = 'closed' and v_status = 'processing' then
    return json_build_object('ok', false, 'error', '已結案不可改回處理中');
  end if;
  if v_status = 'processing' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法改為處理中');
  end if;
  if v_status = 'closed' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法結案');
  end if;

  v_actor := public.fin_report_finance_actor_name(v_uid);

  update public.fin_reports
  set status = v_status,
      handled_at = case when v_status = 'closed' then now() else handled_at end,
      handled_by = case when v_status = 'closed' then v_actor else handled_by end,
      review_note = case when v_status = 'closed' then v_note else review_note end
  where id = p_id
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$$;

CREATE OR REPLACE FUNCTION public.fin_report_finance_reject(p_token text, p_id bigint, p_reason text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_reason text := left(trim(coalesce(p_reason, '')), 1000);
  v_row public.fin_reports;
  v_actor text;
  v_notify_name text;
  v_addr text;
  v_msg text;
  v_line json;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not (public.fin_report_is_finance(v_uid) or public.fin_report_is_leader(v_uid)) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可操作');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_reason = '' then
    return json_build_object('ok', false, 'error', '請填財務退件原因');
  end if;

  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if not coalesce(public.fin_report_can_touch(v_uid, v_row), false) then
    return json_build_object('ok', false, 'error', '只能處理自己與代理對象的案件');
  end if;
  if coalesce(v_row.status, 'submitted') = 'rejected' then
    return json_build_object('ok', false, 'error', '此單已退件');
  end if;
  if coalesce(v_row.status, 'submitted') = 'closed' then
    return json_build_object('ok', false, 'error', '已結案不可退件');
  end if;

  v_actor := public.fin_report_finance_actor_name(v_uid);

  update public.fin_reports
  set status = 'rejected',
      reject_reason = v_reason,
      rejected_at = now(),
      rejected_by = v_actor
  where id = p_id
  returning * into v_row;

  v_notify_name := trim(coalesce(nullif(v_row.full_name, ''), nullif(v_row.user_name, ''), ''));
  v_addr := left(trim(coalesce(v_row.payload->>'address', '')), 80);
  v_msg := format(
    E'↩️ 財務回報已退件\n序號：#%s\n類型：%s\n地址：%s\n退件原因：%s\n請至工具箱「財會專區 → 補件與資料查詢」補件後重新送出；送出後會回到財務待處理。\nhttps://toolbox.skyfunsystem.com/',
    v_row.id,
    coalesce(v_row.issue_type, ''),
    case when v_addr = '' then '（無地址）' else v_addr end,
    v_reason
  );
  if v_notify_name <> '' then
    begin
      v_line := public.admin_points_line_push(v_notify_name, v_msg);
    exception when others then
      v_line := json_build_object('recipients', 0, 'error', sqlerrm);
    end;
  else
    v_line := json_build_object('recipients', 0, 'error', '找不到填寫人姓名');
  end if;

  return json_build_object(
    'ok', true,
    'row', public.fin_report_row_json(v_row),
    'line', v_line
  );
end;
$$;

notify pgrst, 'reload schema';
