-- T-246（2026-12-28 為倢 16:57 拍板）：管理員按「轉客服」時，一併 LINE 通知「該地區租管師」
-- ※ 尚未套用；需為倢核准後才可在 Supabase SQL Editor 執行。可重複執行（全部 create or replace）。
-- 只改 escrow_handover_transfer_cs，並新增 3 個內部輔助函式；不動資料表、不動 escrow_handover_transfer_admin。
--   escrow_handover_rentmgr_city(p_addr)    地址 → 縣市（台北市、新北市、桃園市…；判斷不出為 null）
--   escrow_handover_rentmgr_region(p_addr)  地址 → 租管師地區（雙北／台中／高雄／台南／嘉義；其他縣市回傳縣市名；判斷不出為 null）
--   escrow_handover_rentmgr_roster()        租管師名單 (name, region)：rentmgr_org_chart 有資料以資料庫為準，否則用內建種子
-- 輔助函式只給 postgres／service_role，anon、authenticated 不能直接呼叫。

-- ===== 1. 地址 → 縣市
create or replace function public.escrow_handover_rentmgr_city(p_addr text)
returns text
language plpgsql
immutable
security definer
set search_path = public
as $$
declare
  v text := regexp_replace(replace(coalesce(p_addr, ''), '臺', '台'), '\s', '', 'g');
  v_m text[];
begin
  v := regexp_replace(v, '^[0-9０-９-]+', '');          -- 開頭郵遞區號
  v := regexp_replace(v, '^(中華民國)?(台灣省?)', '');   -- 開頭「台灣（省）」
  v_m := regexp_match(v, '^(台北|新北|桃園|台中|台南|高雄|基隆|新竹|嘉義)(市|縣)');
  if v_m is null then
    v_m := regexp_match(v, '^(苗栗|彰化|南投|雲林|屏東|宜蘭|花蓮|台東|澎湖|金門|連江)(縣)');
  end if;
  if v_m is null then
    return null;
  end if;
  -- 舊縣名（升格前）
  if v_m[2] = '縣' and v_m[1] in ('台北') then return '新北市'; end if;
  if v_m[2] = '縣' and v_m[1] in ('桃園', '台中', '台南', '高雄') then return v_m[1] || '市'; end if;
  if v_m[2] = '市' and v_m[1] in ('苗栗', '彰化', '南投', '雲林', '屏東', '宜蘭', '花蓮', '台東', '澎湖', '金門', '連江') then return null; end if;
  if v_m[1] = '基隆' then return '基隆市'; end if;
  return v_m[1] || v_m[2];
end;
$$;

-- ===== 2. 地址 → 租管師地區
create or replace function public.escrow_handover_rentmgr_region(p_addr text)
returns text
language plpgsql
immutable
security definer
set search_path = public
as $$
declare
  v_city text := public.escrow_handover_rentmgr_city(p_addr);
begin
  if v_city is null then return null; end if;
  if v_city in ('台北市', '新北市') then return '雙北'; end if;
  if v_city = '台中市' then return '台中'; end if;
  if v_city = '高雄市' then return '高雄'; end if;
  if v_city = '台南市' then return '台南'; end if;
  if v_city in ('嘉義市', '嘉義縣') then return '嘉義'; end if;
  return v_city;  -- 桃園市等其他縣市：回傳縣市名（目前沒有租管師登記 → 無對應）
end;
$$;

-- ===== 3. 租管師名單（姓名、地區）
create or replace function public.escrow_handover_rentmgr_roster()
returns table(name text, region text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_data jsonb;
begin
  select c.data into v_data from public.rentmgr_org_chart c where c.id = 1;
  if v_data is not null and jsonb_typeof(v_data -> 'groups') = 'array' and jsonb_array_length(v_data -> 'groups') > 0 then
    -- 資料庫有資料：以資料庫為準（不額外補人）
    return query
      select distinct x.n, x.r
        from (
          select regexp_replace(coalesce(p ->> 'name', ''), '\s', '', 'g') as n,
                 case
                   when regexp_replace(replace(coalesce(p ->> 'city', ''), '臺', '台'), '\s', '', 'g') in ('雙北', '台北', '新北', '台北市', '新北市') then '雙北'
                   else coalesce(
                     public.escrow_handover_rentmgr_region(regexp_replace(replace(coalesce(p ->> 'city', ''), '臺', '台'), '\s', '', 'g')),
                     public.escrow_handover_rentmgr_region(regexp_replace(replace(coalesce(p ->> 'city', ''), '臺', '台'), '\s', '', 'g') || '市'),
                     public.escrow_handover_rentmgr_region(regexp_replace(replace(coalesce(p ->> 'city', ''), '臺', '台'), '\s', '', 'g') || '縣'))
                 end as r
            from jsonb_array_elements(v_data -> 'groups') g
           cross join lateral jsonb_array_elements(case when jsonb_typeof(g -> 'people') = 'array' then g -> 'people' else '[]'::jsonb end) p
           where trim(coalesce(p ->> 'status', '')) not in ('離職', '待補')
        ) x
       where x.n <> '' and x.n not in ('待補', '從缺') and x.r is not null;
    return;
  end if;
  -- 資料庫沒資料：內建種子（= js/rentmgr-org.js DEFAULT ＋ js/rentmgr-perf-data.js RENTMGR_POINTS_ROSTER）
  return query
    select s.n, s.r from (values
      ('林凌宇', '雙北'), ('羅偉融', '雙北'),
      ('謝岑宗', '台中'), ('逄旻絹', '台中'),
      ('李仲弦', '高雄'), ('李效誠', '高雄'), ('蔡佩珊', '高雄'), ('張佐華', '高雄'),
      ('盧冠云', '台南'), ('呂佶霖', '台南'), ('林杰', '台南'), ('莊雨蓁', '台南'),
      ('廖宜嫻', '嘉義')
    ) as s(n, r);
end;
$$;

revoke all on function public.escrow_handover_rentmgr_city(text) from public, anon, authenticated;
revoke all on function public.escrow_handover_rentmgr_region(text) from public, anon, authenticated;
revoke all on function public.escrow_handover_rentmgr_roster() from public, anon, authenticated;
grant execute on function public.escrow_handover_rentmgr_city(text) to service_role;
grant execute on function public.escrow_handover_rentmgr_region(text) to service_role;
grant execute on function public.escrow_handover_rentmgr_roster() to service_role;

-- ===== 4. 轉客服：原本行為全部保留，客服通知之後加「該地區租管師」通知
CREATE OR REPLACE FUNCTION public.escrow_handover_transfer_cs(p_token text, p_cases jsonb, p_test boolean DEFAULT false)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_test boolean := coalesce(p_test, false);
  v_el jsonb;
  v_key text;
  v_addr text;
  v_keys text[] := '{}';
  v_addrs text[] := '{}';
  v_row public.escrow_handover_checks%rowtype;
  v_rejected jsonb := '[]'::jsonb;
  v_n int;
  v_i int;
  v_cs_uids uuid[];
  v_lines text := '';
  v_msg text;
  v_push json;
  v_err text;
  v_status text;
  v_recipients int := 0;
  -- T-246 租管師通知
  v_regs text[] := '{}';
  v_reg text;
  v_cs_ex uuid[];
  v_cs_line text[];
  v_plan jsonb := '[]'::jsonb;
  v_rm jsonb := '[]'::jsonb;
  v_rm_skip jsonb := '[]'::jsonb;
  v_rm_unmatched jsonb := '[]'::jsonb;
  v_rm_err text := '';
  v_rec record;
  v_p jsonb;
  v_cnt int;
  v_rm_lines text;
  v_rm_msg text;
  v_rm_push json;
  v_rm_status text;
  v_rm_e text;
  v_rm_n int;
begin
  if v_scope is null or v_uid is null then
    return json_build_object('ok', false, 'error', '只有管理員可以轉客服');
  end if;
  v_me := v_scope ->> 'me';
  if not public.escrow_handover_is_admin(v_me) then
    return json_build_object('ok', false, 'error', '只有管理員可以轉客服');
  end if;

  if p_cases is null or jsonb_typeof(p_cases) <> 'array' or jsonb_array_length(p_cases) = 0 then
    return json_build_object('ok', false, 'error', '請至少選擇一件案件');
  end if;
  if jsonb_array_length(p_cases) > 200 then
    return json_build_object('ok', false, 'error', '一次最多 200 件');
  end if;

  for v_el in select value from jsonb_array_elements(p_cases) loop
    if jsonb_typeof(v_el) = 'object' then
      v_key := trim(coalesce(v_el ->> 'caseKey', ''));
      v_addr := trim(coalesce(v_el ->> 'address', ''));
    elsif jsonb_typeof(v_el) = 'string' then
      v_key := trim(v_el #>> '{}');
      v_addr := '';
    else
      v_key := '';
    end if;
    if v_key = '' or char_length(v_key) > 300 then
      return json_build_object('ok', false, 'error', '案件資料不完整（缺 caseKey）');
    end if;
    if not (v_key = any (v_keys)) then
      v_keys := array_append(v_keys, v_key);
      v_addrs := array_append(v_addrs, left(regexp_replace(coalesce(nullif(v_addr, ''), v_key), '\s+', ' ', 'g'), 120));
    end if;
  end loop;
  v_n := array_length(v_keys, 1);

  -- 逐筆鎖定檢查（不再要求自己名下）；任一筆不符 → 整批拒絕
  for v_i in 1 .. v_n loop
    select * into v_row from public.escrow_handover_checks where case_key = v_keys[v_i] for update;
    if not found then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未轉管理員');
    elsif v_row.transferred_to_cs_at is not null then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '已轉客服');
    elsif v_row.transferred_to_admin_at is null then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未轉管理員');
    elsif not (v_row.c_group and v_row.c_apply and v_row.c_arrears and v_row.c_subsidy300 and v_row.c_no_complaint) then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未全數完成');
    end if;
  end loop;
  if jsonb_array_length(v_rejected) > 0 then
    return json_build_object('ok', false,
      'error', '有 ' || jsonb_array_length(v_rejected) || ' 件不能轉客服（尚未轉管理員、未全數完成或已轉過），整批未送出',
      'rejected', v_rejected);
  end if;

  for v_i in 1 .. least(v_n, 5) loop
    v_lines := v_lines || E'\n' || v_i || '. ' || v_addrs[v_i];
  end loop;
  if v_n > 5 then
    v_lines := v_lines || E'\n' || '…等共 ' || v_n || ' 件';
  end if;
  v_msg := '【星鴻工具箱｜代管案件移轉通知】' || E'\n'
    || '有 ' || v_n || ' 件代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。' || E'\n'
    || '移轉人：' || coalesce(v_me, '') || E'\n'
    || '案件：' || v_lines;

  if v_test then
    v_status := 'test_mode';
    v_err := '';
  else
    select array_agg(a.id) into v_cs_uids
      from public.toolbox_accounts a
     where a.team = '客服部' and a.status = 'active';
    if v_cs_uids is null then
      v_status := 'not_bound';
      v_err := '找不到客服部帳號';
    else
      begin
        v_push := public.fin_report_push_accounts(v_cs_uids, v_msg);
      exception when others then
        v_push := null;
        v_err := sqlerrm;
      end;
      v_recipients := coalesce((v_push ->> 'recipients')::int, 0);
      if v_err is null and v_recipients > 0 then
        v_status := 'sent';
        v_err := '';
      elsif v_err is null and coalesce(v_push ->> 'error', '') = '尚未綁定 LINE' then
        v_status := 'not_bound';
        v_err := '客服尚未綁定 LINE';
      else
        v_status := 'failed';
        v_err := left(coalesce(v_err, nullif(v_push ->> 'error', ''), '推播失敗'), 200);
      end if;
    end if;
  end if;

  -- ===== T-246：該地區租管師通知（任何錯誤都不影響轉客服本身與客服通知結果）
  -- 4-1 計算名單與訊息（不推播）
  begin
    for v_i in 1 .. v_n loop
      v_reg := public.escrow_handover_rentmgr_region(v_addrs[v_i]);
      if v_reg is null and split_part(v_keys[v_i], '|', 2) = 'pair' then
        v_reg := public.escrow_handover_rentmgr_region(split_part(v_keys[v_i], '|', 3));
      end if;
      v_regs := array_append(v_regs, v_reg);
    end loop;

    -- 與本次客服收件人（客服部啟用帳號）相同的帳號不重複發
    select array_agg(a.id) into v_cs_ex
      from public.toolbox_accounts a
     where a.team = '客服部' and a.status = 'active';
    v_cs_ex := coalesce(v_cs_ex, '{}'::uuid[]);
    -- 同一人另有客服部帳號且綁同一個 LINE（同一 line_user_id）也視為重複
    select array_agg(distinct b.line_user_id) into v_cs_line
      from public.line_bindings b
      join public.toolbox_accounts a on a.id = b.user_id
     where a.id = any (v_cs_ex) and coalesce(b.line_user_id, '') <> '';
    v_cs_line := coalesce(v_cs_line, '{}'::text[]);

    -- 沒有對應租管師的地區（依案件出現順序）
    select coalesce(jsonb_agg(u.r order by u.first_i), '[]'::jsonb) into v_rm_unmatched
      from (
        select coalesce(t.r, '無法判斷縣市') as r, min(t.i) as first_i
          from unnest(v_regs) with ordinality as t(r, i)
         where t.r is null
            or not exists (select 1 from public.escrow_handover_rentmgr_roster() ro where ro.region = t.r)
         group by coalesce(t.r, '無法判斷縣市')
      ) u;

    -- 名單中（本次有案件地區）沒收到的人：無工具箱帳號／未綁 LINE／與客服重複
    for v_rec in
      with ro as (
        select distinct ro.name as rname, ro.region
          from public.escrow_handover_rentmgr_roster() ro
         where ro.region = any (v_regs)
      ), m as (
        select ro.rname, ro.region, a.id as aid, a.name as aname,
               exists (select 1 from public.line_bindings b where b.user_id = a.id and coalesce(b.line_user_id, '') <> '') as bound
          from ro
          left join lateral (
            select x.id, x.name from public.toolbox_accounts x
             where x.status = 'active'
               and regexp_replace(coalesce(x.team, ''), '\s', '', 'g') = '租賃管理部'
               and regexp_replace(coalesce(x.name, ''), '\s', '', 'g') in (ro.rname,
                     case ro.rname when '李仲弦' then '李仲玹' when '李仲玹' then '李仲弦'
                                   when '廖宜嫻' then '廖宜嫺' when '廖宜嫺' then '廖宜嫻' else ro.rname end)
          ) a on true
      )
      select m.*,
             case when m.aid is null then '查無租賃管理部啟用帳號'
                  when not m.bound then '尚未綁定 LINE'
                  when m.aid = any (v_cs_ex)
                    or exists (select 1 from public.line_bindings b where b.user_id = m.aid and b.line_user_id = any (v_cs_line)) then '已在客服收件人中'
                  else null end as skip
        from m
       order by m.region, m.rname
    loop
      if v_rec.skip is not null then
        v_rm_skip := v_rm_skip || jsonb_build_object('name', v_rec.rname, 'region', v_rec.region, 'reason', v_rec.skip);
      end if;
    end loop;

    -- 收件人：同一帳號只收一則（若同一人登記多地區，合併列出這些地區的案件）
    for v_rec in
      with ro as (
        select distinct ro.name as rname, ro.region
          from public.escrow_handover_rentmgr_roster() ro
         where ro.region = any (v_regs)
      ), m as (
        select ro.region, a.id as aid, a.name as aname
          from ro
          join lateral (
            select x.id, x.name from public.toolbox_accounts x
             where x.status = 'active'
               and regexp_replace(coalesce(x.team, ''), '\s', '', 'g') = '租賃管理部'
               and regexp_replace(coalesce(x.name, ''), '\s', '', 'g') in (ro.rname,
                     case ro.rname when '李仲弦' then '李仲玹' when '李仲玹' then '李仲弦'
                                   when '廖宜嫻' then '廖宜嫺' when '廖宜嫺' then '廖宜嫻' else ro.rname end)
          ) a on true
         where exists (select 1 from public.line_bindings b where b.user_id = a.id and coalesce(b.line_user_id, '') <> '')
           and not (a.id = any (v_cs_ex))
           and not exists (select 1 from public.line_bindings b where b.user_id = a.id and b.line_user_id = any (v_cs_line))
      )
      select m.aid, min(m.aname) as aname, array_agg(distinct m.region order by m.region) as regs
        from m
       group by m.aid
       order by min(m.region), min(m.aname), m.aid
    loop
      v_cnt := 0;
      v_rm_lines := '';
      for v_i in 1 .. v_n loop
        if v_regs[v_i] = any (v_rec.regs) then
          v_cnt := v_cnt + 1;
          if v_cnt <= 5 then
            v_rm_lines := v_rm_lines || E'\n' || v_cnt || '. ' || v_addrs[v_i];
          end if;
        end if;
      end loop;
      if v_cnt > 5 then
        v_rm_lines := v_rm_lines || E'\n' || '…等共 ' || v_cnt || ' 件';
      end if;
      v_rm_msg := '【星鴻工具箱｜代管案件移轉通知】' || E'\n'
        || '有 ' || v_cnt || ' 件（' || array_to_string(v_rec.regs, '、') || '）代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。' || E'\n'
        || '移轉人：' || coalesce(v_me, '') || E'\n'
        || '案件：' || v_rm_lines;
      v_plan := v_plan || jsonb_build_object('uid', v_rec.aid, 'name', coalesce(v_rec.aname, ''),
        'region', array_to_string(v_rec.regs, '、'), 'count', v_cnt, 'message', v_rm_msg);
    end loop;
  exception when others then
    v_plan := '[]'::jsonb;
    v_rm_err := left(coalesce(sqlerrm, '租管師名單計算失敗'), 200);
  end;

  -- 4-2 逐人推播（每人各自一則；單人失敗只影響該人狀態）；p_test 時絕不呼叫推播
  for v_p in select value from jsonb_array_elements(v_plan) loop
    v_rm_e := null;
    v_rm_push := null;
    v_rm_n := 0;
    if v_test then
      v_rm_status := 'test_mode';
      v_rm_e := '';
    else
      begin
        v_rm_push := public.fin_report_push_accounts(array[(v_p ->> 'uid')::uuid], v_p ->> 'message');
      exception when others then
        v_rm_push := null;
        v_rm_e := sqlerrm;
      end;
      v_rm_n := coalesce((v_rm_push ->> 'recipients')::int, 0);
      if v_rm_e is null and v_rm_n > 0 then
        v_rm_status := 'sent';
        v_rm_e := '';
      elsif v_rm_e is null and coalesce(v_rm_push ->> 'error', '') = '尚未綁定 LINE' then
        v_rm_status := 'not_bound';
        v_rm_e := '尚未綁定 LINE';
      else
        v_rm_status := 'failed';
        v_rm_e := left(coalesce(v_rm_e, nullif(v_rm_push ->> 'error', ''), '推播失敗'), 200);
      end if;
    end if;
    v_rm := v_rm || jsonb_build_object('name', v_p ->> 'name', 'region', v_p ->> 'region', 'count', (v_p ->> 'count')::int,
      'status', v_rm_status, 'error', coalesce(v_rm_e, ''), 'messagePreview', v_p ->> 'message');
  end loop;

  update public.escrow_handover_checks
     set transferred_to_cs_at = now(),
         transferred_to_cs_by = v_uid,
         transferred_to_cs_by_name = coalesce(v_me, ''),
         cs_notify_status = v_status,
         cs_notify_error = coalesce(v_err, ''),
         updated_by = coalesce(v_me, ''),
         updated_at = now()
   where case_key = any (v_keys);

  return json_build_object('ok', true, 'count', v_n,
    'items', (
      select coalesce(json_agg(public.escrow_handover_item(c)), '[]'::json)
      from public.escrow_handover_checks c where c.case_key = any (v_keys)),
    'notifyStatus', v_status, 'recipients', v_recipients, 'notifyError', coalesce(v_err, ''),
    'testMode', v_test, 'messagePreview', v_msg,
    'rentmgrNotify', v_rm, 'rentmgrSkipped', v_rm_skip,
    'rentmgrUnmatchedRegions', v_rm_unmatched, 'rentmgrError', v_rm_err);
end;
$function$;

-- 權限與原本相同：anon／authenticated／service_role 可執行（create or replace 本來就保留權限，這裡再明確寫一次）
grant execute on function public.escrow_handover_transfer_cs(text, jsonb, boolean) to anon, authenticated, service_role;
