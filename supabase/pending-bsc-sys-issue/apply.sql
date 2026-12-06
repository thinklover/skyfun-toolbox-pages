-- 系統欄位更改通報：每張單必填契約狀態，走系統問題流程（契約狀態寫入 transfer_extra；修改範圍讀需修改節點）。
-- 業務可送任何狀態與節點；可自行修改的案件，處長與行政都不能轉管理員。系統修改BUG由處長轉給行政小組長。
-- 以 2026-12-03 已套用的 pending-bsc-hou-north 函數為底；整份在單一交易內套用。
-- 不改資料表結構，新欄位寫進既有 transfer_extra JSON。
begin;

-- 需修改節點標準名稱；舊值 物件／房客／合約 對應到新名稱。
create or replace function public.biz_system_change_normalize_node(p_node text)
returns text
language sql
immutable
as $function$
  select case trim(coalesce(p_node, ''))
    when '物件' then '物件資料'
    when '物件資料（租金除外）' then '物件資料'
    when '物件資料' then '物件資料'
    when '物件租金' then '物件租金'
    when '安全檢核表' then '安全檢核表'
    when '房客' then '房客相關資料'
    when '房客相關資料' then '房客相關資料'
    when '合約' then '契約書內容'
    when '契約書內容' then '契約書內容'
    else null
  end;
$function$;

revoke all on function public.biz_system_change_normalize_node(text) from public;
grant execute on function public.biz_system_change_normalize_node(text) to anon, authenticated;

-- 解析並檢查契約狀態。新版頁每張單都送 systemIssue=true，此時契約狀態必填、走系統問題流程。
-- 舊版正式頁（物件／房客／合約、不送契約狀態）在新頁上線前仍可送單，避免套用後舊頁被擋。
-- 修改範圍讀需修改節點。任何狀態／節點都可送單（可自行修改的擋關改在轉管理員）。
create or replace function public.biz_system_change_parse_system_issue(p_data jsonb)
returns json
language plpgsql
immutable
as $function$
declare
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_status text := trim(coalesce(d->>'contractStatus', ''));
  v_flag text := lower(trim(coalesce(d->>'systemIssue', '')));
  v_on boolean := v_flag in ('true', 't', '1');
begin
  -- 舊客戶端不送 systemIssue、也不送契約狀態：放行且不走系統問題流程。
  if not v_on and v_status = '' then
    return json_build_object(
      'ok', true,
      'systemIssue', false,
      'contractStatus', ''
    );
  end if;
  if v_status not in ('預審中', '預審通過', '預審退件', '複審中', '複審退件', '複審通過', '待產編', '已生效') then
    return json_build_object('ok', false, 'error', '請選擇契約狀態');
  end if;
  return json_build_object(
    'ok', true,
    'systemIssue', true,
    'contractStatus', v_status
  );
end;
$function$;

revoke all on function public.biz_system_change_parse_system_issue(jsonb) from public;
grant execute on function public.biz_system_change_parse_system_issue(jsonb) to anon, authenticated;

-- 系統問題且契約狀態屬預審中／預審通過／預審退件／複審中／複審退件，
-- 且需修改節點都在主管可自行修改範圍時，不可轉管理員。舊節點值會先正規化。
drop function if exists public.biz_system_change_is_self_editable(jsonb, text);
create or replace function public.biz_system_change_is_self_editable(p_extra jsonb, p_content text, p_nodes jsonb)
returns boolean
language plpgsql
immutable
as $function$
declare
  x jsonb := coalesce(p_extra, '{}'::jsonb);
  v_on boolean := lower(trim(coalesce(x->>'systemIssue', ''))) in ('true', 't', '1');
  v_status text := trim(coalesce(x->>'contractStatus', ''));
  v_nodes jsonb := '[]'::jsonb;
  v_content text := coalesce(p_content, '');
  v_item text;
  v_canon text;
  v_all_self boolean := true;
  v_n int := 0;
begin
  if not v_on then
    if v_content like '【系統問題｜%' then
      v_on := true;
      v_status := trim(coalesce(substring(v_content from '^【系統問題｜契約狀態：([^｜】]+)'), ''));
    end if;
  end if;
  if not v_on then
    return false;
  end if;
  if v_status not in ('預審中', '預審通過', '預審退件', '複審中', '複審退件') then
    return false;
  end if;
  if jsonb_typeof(p_nodes) = 'array' and jsonb_array_length(p_nodes) > 0 then
    v_nodes := p_nodes;
  elsif jsonb_typeof(x->'modifyItems') = 'array' then
    v_nodes := x->'modifyItems';
  end if;
  if jsonb_typeof(v_nodes) = 'array' then
    for v_item in select jsonb_array_elements_text(v_nodes)
    loop
      v_n := v_n + 1;
      v_canon := public.biz_system_change_normalize_node(v_item);
      if v_canon = '物件租金' then
        v_all_self := false;
      elsif v_canon is null or v_canon not in ('契約書內容', '物件資料', '安全檢核表', '房客相關資料') then
        v_all_self := false;
      end if;
    end loop;
  end if;
  if v_n = 0 then
    return true;
  end if;
  return v_all_self;
end;
$function$;

revoke all on function public.biz_system_change_is_self_editable(jsonb, text, jsonb) from public;
grant execute on function public.biz_system_change_is_self_editable(jsonb, text, jsonb) to anon, authenticated;


-- 行政小組長：職稱為「行政專員組長」，或組織圖北／中／南區行政組組長侯思廷、童翊桓、李芷琳。
create or replace function public.biz_system_change_is_admin_lead(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
begin
  if v_name = '' then
    return false;
  end if;
  return exists (
    select 1
    from public.toolbox_accounts a
    where a.status = 'active'
      and trim(coalesce(a.team, '')) = '行政管理部'
      and trim(coalesce(nullif(a.name, ''), a.username)) = v_name
      and trim(coalesce(nullif(a.name, ''), a.username)) not in ('黃怡婷', '簡為倢', '邱奕棋')
      and trim(coalesce(a.job_title, '')) not in ('工讀生')
      and (
        trim(coalesce(a.job_title, '')) = '行政專員組長'
        or trim(coalesce(nullif(a.name, ''), a.username)) in ('侯思廷', '童翊桓', '李芷琳')
      )
  );
end;
$function$;

revoke all on function public.biz_system_change_is_admin_lead(text) from public;
grant execute on function public.biz_system_change_is_admin_lead(text) to anon, authenticated;



CREATE OR REPLACE FUNCTION public.biz_system_change_submit(p_token text, p_data jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_name text;
  v_team text;
  v_address text := left(trim(coalesce(d->>'address', '')), 200);
  v_match text := left(trim(coalesce(d->>'matchNo', '')), 80);
  v_content text := left(trim(coalesce(d->>'content', '')), 4000);
  v_mod_name text := left(trim(coalesce(d->>'modifierName', '')), 40);
  v_mod_team text := left(trim(coalesce(d->>'modifierTeam', '')), 40);
  v_route text := lower(trim(coalesce(d->>'route', '')));
  v_rentmgr boolean := v_route in ('rentmgr', 'rentmanager');
  v_nodes_in jsonb := coalesce(d->'nodes', '[]'::jsonb);
  v_nodes jsonb := '[]'::jsonb;
  v_atts jsonb := coalesce(d->'attachments', '[]'::jsonb);
  v_clean jsonb := '[]'::jsonb;
  v_item jsonb;
  v_node text;
  v_n int := 0;
  v_img int := 0;
  v_id bigint;
  v_ok boolean := false;
  v_nodes_txt text := '';
  v_line json;
  v_msg text;
  v_deposit boolean := lower(trim(coalesce(d->>'depositIssue', ''))) in ('true', 't', '1');
  v_robot boolean := lower(trim(coalesce(d->>'robotIssue', ''))) in ('true', 't', '1');
  v_saved jsonb := '{}'::jsonb;
  v_mates jsonb := '[]'::jsonb;
  v_tname text;
  v_tid text;
  v_mn text;
  v_mid text;
  v_flags text := '';
  v_sys json;
  v_bug boolean := false;
  v_level text := 'manager';
  v_handler_admin text := '';
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, ''))
    into v_name, v_team
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_name, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名，請聯絡管理員');
  end if;
  if v_address = '' then return json_build_object('ok', false, 'error', '請填物件地址'); end if;
  if v_match = '' then return json_build_object('ok', false, 'error', '請填媒合編號'); end if;
  if v_content = '' then return json_build_object('ok', false, 'error', '請輸入需修改內容'); end if;
  if v_mod_name = '' then
    return json_build_object('ok', false, 'error',
      case when v_rentmgr then '請選擇租賃管理部行政' else '請選擇營業處經理' end);
  end if;

  if v_rentmgr then
    if not public.biz_system_change_is_rentmgr_admin(v_mod_name) then
      return json_build_object('ok', false, 'error', '修改人必須是該地區租賃管理部行政');
    end if;
    if v_mod_team = '' then
      select r.dept into v_mod_team
      from public.biz_system_change_rentmgr_admin_rows() r
      where r.name = v_mod_name
      order by r.dept
      limit 1;
    end if;
    v_mod_team := coalesce(nullif(v_mod_team, ''), '租賃管理部');
    v_level := 'admin';
    v_handler_admin := v_mod_name;
  else
    if v_mod_team = '其他' then
      return json_build_object('ok', false, 'error', '業務只能送給營業處經理修改');
    end if;
    v_ok := public.biz_system_change_is_allowed_modifier(v_mod_name, v_mod_team);
    if not v_ok then
      return json_build_object('ok', false, 'error', '修改人必須是營業處經理');
    end if;
    if not public.biz_system_change_can_pick_modifier(v_uid, v_mod_name) then
      return json_build_object('ok', false, 'error', '只有北四處、北五處可以選行政管理部侯思廷');
    end if;
    if v_mod_team = '' then
      select trim(coalesce(a.team, '')) into v_mod_team
      from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(nullif(a.name, ''), a.username)) = v_mod_name
      order by case when trim(coalesce(a.job_title, '')) = '營業處經理' then 0 else 1 end, a.team
      limit 1;
    end if;
  end if;

  if jsonb_typeof(v_nodes_in) = 'array' then
    for v_item in select * from jsonb_array_elements(v_nodes_in)
    loop
      v_node := trim(both '"' from v_item::text);
      v_node := public.biz_system_change_normalize_node(v_node);
      if v_node is not null
         and not exists (
           select 1 from jsonb_array_elements_text(v_nodes) t(x) where t.x = v_node
         )
      then
        v_nodes := v_nodes || jsonb_build_array(v_node);
      end if;
    end loop;
  end if;
  if jsonb_array_length(v_nodes) = 0 then
    return json_build_object('ok', false, 'error', '請至少勾選一個需修改節點');
  end if;

  if jsonb_typeof(v_atts) = 'array' then
    for v_item in select * from jsonb_array_elements(v_atts)
    loop
      if v_n >= 10 then exit; end if;
      if nullif(trim(coalesce(v_item->>'url', '')), '') is null then continue; end if;
      v_clean := v_clean || jsonb_build_array(jsonb_build_object(
        'url', left(trim(v_item->>'url'), 500),
        'name', left(trim(coalesce(v_item->>'name', '附件')), 120),
        'kind', case when coalesce(v_item->>'kind', '') = 'image' then 'image' else 'file' end
      ));
      v_n := v_n + 1;
      if coalesce(v_item->>'kind', '') = 'image'
         or left(trim(v_item->>'url'), 500) ~* '\.(jpg|jpeg|png|gif|webp)(\?|$)' then
        v_img := v_img + 1;
      end if;
    end loop;
  end if;

  if v_deposit and v_img < 1 then
    return json_build_object('ok', false, 'error', '租押金問題需上傳中心系統租金評定試算畫面');
  end if;

  v_saved := jsonb_build_object('depositIssue', v_deposit, 'robotIssue', v_robot);
  if v_rentmgr then
    v_saved := v_saved || jsonb_build_object('route', 'rentmgr');
  end if;
  if v_robot then
    v_tname := left(trim(coalesce(d->>'tenantName', '')), 40);
    v_tid := left(trim(coalesce(d->>'tenantId', '')), 20);
    if v_tname = '' then
      return json_build_object('ok', false, 'error', '機器人問題請填房客姓名');
    end if;
    if v_tid = '' then
      return json_build_object('ok', false, 'error', '機器人問題請填房客身分證字號');
    end if;
    if jsonb_typeof(d->'roommates') = 'array' then
      for v_item in select * from jsonb_array_elements(d->'roommates')
      loop
        v_mn := left(trim(coalesce(v_item->>'name', '')), 40);
        v_mid := left(trim(coalesce(v_item->>'idNo', '')), 20);
        if v_mn = '' and v_mid = '' then continue; end if;
        if v_mn = '' or v_mid = '' then
          return json_build_object('ok', false, 'error', '共住人要同時填姓名與身分證字號');
        end if;
        if jsonb_array_length(v_mates) >= 8 then
          return json_build_object('ok', false, 'error', '共住人最多 8 人');
        end if;
        v_mates := v_mates || jsonb_build_array(jsonb_build_object('name', v_mn, 'idNo', v_mid));
      end loop;
    end if;
    v_saved := v_saved || jsonb_build_object(
      'address', v_address,
      'tenantName', v_tname,
      'tenantId', v_tid,
      'roommates', v_mates
    );
  end if;
  if v_deposit then v_flags := '租押金問題'; end if;
  if v_robot then
    v_flags := v_flags || case when v_flags = '' then '' else '、' end || '機器人問題';
  end if;

  v_sys := public.biz_system_change_parse_system_issue(d);
  if coalesce(v_sys->>'ok', 'false') <> 'true' then
    return json_build_object('ok', false, 'error', coalesce(v_sys->>'error', '系統問題資料不完整'));
  end if;
  if coalesce(v_sys->>'systemIssue', 'false') = 'true' then
    v_saved := v_saved || jsonb_build_object(
      'systemIssue', true,
      'contractStatus', v_sys->>'contractStatus'
    );
    v_flags := v_flags || case when v_flags = '' then '' else '、' end
      || '系統問題（契約狀態：' || (v_sys->>'contractStatus') || '）';
  end if;

  v_bug := lower(trim(coalesce(d->>'systemBug', ''))) in ('true', 't', '1')
    or coalesce(d->>'content', '') like '%【系統修改BUG】%';
  if v_bug then
    v_saved := v_saved || jsonb_build_object('systemBug', true);
    v_flags := v_flags || case when v_flags = '' then '' else '、' end || '系統修改BUG';
  end if;

  v_saved := v_saved || jsonb_build_object(
    'modifyFields', left(trim(coalesce(d->>'modifyFields', '')), 400)
  );

  insert into public.biz_system_change (
    user_id, author_name, team, modifier_name, modifier_team, handler_level, handler_admin_name,
    address, match_no, nodes, content, attachments, transfer_extra
  ) values (
    v_uid, v_name, coalesce(v_team, ''), v_mod_name, coalesce(v_mod_team, ''), v_level, v_handler_admin,
    v_address, v_match, v_nodes, v_content, v_clean, v_saved
  )
  returning id into v_id;

  select string_agg(x, '、') into v_nodes_txt
  from jsonb_array_elements_text(v_nodes) t(x);

  if v_rentmgr then
    v_msg := format(
      chr(128736) || chr(65039) || E' 系統欄位更改通報（租管）\n%s（%s）請您協助修改\n地址：%s\n媒合編號：%s\n節點：%s\n內容：%s%s\n改不了可轉給管理員\n%s',
      v_name,
      coalesce(nullif(v_team, ''), '租賃管理部'),
      v_address,
      v_match,
      coalesce(v_nodes_txt, ''),
      left(v_content, 800),
      case when v_flags = '' then '' else E'\n類型：' || v_flags || '（房客資料請至工具箱查看）' end,
      public.biz_system_change_page_url()
    );
  else
    v_msg := format(
      chr(128736) || chr(65039) || E' 系統欄位更改通報\n%s（%s）請您協助修改\n地址：%s\n媒合編號：%s\n節點：%s\n內容：%s%s\n改不了可轉給行政\n%s',
      v_name,
      coalesce(nullif(v_team, ''), '未填處別'),
      v_address,
      v_match,
      coalesce(v_nodes_txt, ''),
      left(v_content, 800),
      case when v_flags = '' then '' else E'\n類型：' || v_flags || '（房客資料請至工具箱查看）' end,
      public.biz_system_change_page_url()
    );
  end if;
  v_line := public.admin_points_line_push(v_mod_name, v_msg);

  return json_build_object(
    'ok', true,
    'id', v_id,
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.biz_system_change_resubmit(p_token text, p_id bigint, p_data jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_row public.biz_system_change%rowtype;
  v_address text := left(trim(coalesce(d->>'address', '')), 200);
  v_match text := left(trim(coalesce(d->>'matchNo', '')), 80);
  v_content text := left(trim(coalesce(d->>'content', '')), 4000);
  v_mod_name text := left(trim(coalesce(d->>'modifierName', '')), 40);
  v_mod_team text := left(trim(coalesce(d->>'modifierTeam', '')), 40);
  v_nodes_in jsonb := coalesce(d->'nodes', '[]'::jsonb);
  v_nodes jsonb := '[]'::jsonb;
  v_atts jsonb := coalesce(d->'attachments', '[]'::jsonb);
  v_clean jsonb := '[]'::jsonb;
  v_item jsonb;
  v_node text;
  v_n int := 0;
  v_note text;
  v_nodes_txt text := '';
  v_line json;
  v_msg text;
  v_name text;
  v_return text;
  v_notify text := '';
  v_return_label text := '';
  v_rentmgr boolean := false;
  v_handler_admin text := '';
  v_sys json;
  v_bug boolean := false;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.user_id <> v_uid then
    return json_build_object('ok', false, 'error', '只能修改自己的通報');
  end if;
  if not (v_row.status = 'pending' and v_row.handler_level = 'author') then
    return json_build_object('ok', false, 'error', '此案件目前無法重新送出');
  end if;

  select trim(coalesce(nullif(a.name, ''), a.username)) into v_name
  from public.toolbox_accounts a where a.id = v_uid;

  v_rentmgr := coalesce(v_row.transfer_extra->>'route', '') = 'rentmgr'
    or lower(trim(coalesce(d->>'route', ''))) in ('rentmgr', 'rentmanager');

  if v_mod_name <> '' then
    if v_rentmgr then
      if not public.biz_system_change_is_rentmgr_admin(v_mod_name) then
        return json_build_object('ok', false, 'error', '請選擇租賃管理部行政');
      end if;
    elsif not public.biz_system_change_is_allowed_modifier(v_mod_name, v_mod_team) then
      return json_build_object('ok', false, 'error', '請選擇營業處經理');
    elsif trim(coalesce(v_row.modifier_name, '')) <> v_mod_name
      and not public.biz_system_change_can_pick_modifier(v_uid, v_mod_name) then
      -- 原本就指給侯思廷的退回案件可照舊重送；改選她才要檢查處別
      return json_build_object('ok', false, 'error', '只有北四處、北五處可以選行政管理部侯思廷');
    end if;
  end if;
  if v_address = '' then return json_build_object('ok', false, 'error', '請填物件地址'); end if;
  if v_match = '' then return json_build_object('ok', false, 'error', '請填媒合編號'); end if;
  if v_content = '' then return json_build_object('ok', false, 'error', '請輸入需修改內容'); end if;

  v_sys := public.biz_system_change_parse_system_issue(d);
  if coalesce(v_sys->>'ok', 'false') <> 'true' then
    return json_build_object('ok', false, 'error', coalesce(v_sys->>'error', '系統問題資料不完整'));
  end if;

  if jsonb_typeof(v_nodes_in) = 'array' then
    for v_item in select * from jsonb_array_elements(v_nodes_in)
    loop
      v_node := trim(both '"' from v_item::text);
      v_node := public.biz_system_change_normalize_node(v_node);
      if v_node is not null
         and not exists (
           select 1 from jsonb_array_elements_text(v_nodes) t(x) where t.x = v_node
         )
      then
        v_nodes := v_nodes || jsonb_build_array(v_node);
      end if;
    end loop;
  end if;
  if jsonb_array_length(v_nodes) = 0 then
    return json_build_object('ok', false, 'error', '請至少勾選一個需修改節點');
  end if;

  if jsonb_typeof(v_atts) = 'array' then
    for v_item in select * from jsonb_array_elements(v_atts)
    loop
      if v_n >= 10 then exit; end if;
      if nullif(trim(coalesce(v_item->>'url', '')), '') is null then continue; end if;
      v_clean := v_clean || jsonb_build_array(jsonb_build_object(
        'url', left(trim(v_item->>'url'), 500),
        'name', left(trim(coalesce(v_item->>'name', '附件')), 120),
        'kind', case when coalesce(v_item->>'kind', '') = 'image' then 'image' else 'file' end
      ));
      v_n := v_n + 1;
    end loop;
  else
    v_clean := coalesce(v_row.attachments, '[]'::jsonb);
  end if;

  v_handler_admin := trim(coalesce(v_row.handler_admin_name, ''));

  if v_mod_name <> '' then
    if v_rentmgr then
      v_return := 'admin';
      v_notify := v_mod_name;
      v_return_label := v_mod_name;
      v_handler_admin := v_mod_name;
      if v_mod_team = '' then
        select r.dept into v_mod_team
        from public.biz_system_change_rentmgr_admin_rows() r
        where r.name = v_mod_name
        order by r.dept
        limit 1;
      end if;
      v_mod_team := coalesce(nullif(v_mod_team, ''), '租賃管理部');
    else
      v_return := 'manager';
      v_notify := v_mod_name;
      v_return_label := v_mod_name;
    end if;
  else
    v_return := case
      when coalesce(nullif(trim(v_row.reject_return_level), ''), '') in ('manager', 'admin', 'super')
        then trim(v_row.reject_return_level)
      when trim(coalesce(v_row.handler_admin_name, '')) <> '' then 'admin'
      when v_rentmgr then 'admin'
      else 'manager'
    end;

    if v_return = 'admin' then
      v_notify := trim(coalesce(v_row.handler_admin_name, v_row.modifier_name, ''));
      v_return_label := coalesce(nullif(v_notify, ''), '行政');
      v_handler_admin := coalesce(nullif(trim(coalesce(v_row.handler_admin_name, '')), ''), v_notify);
    elsif v_return = 'super' then
      v_notify := '黃怡婷';
      v_return_label := '管理員';
    else
      v_return := 'manager';
      v_notify := trim(coalesce(v_row.modifier_name, ''));
      v_return_label := coalesce(nullif(v_notify, ''), '營業處經理');
    end if;
  end if;

  v_note := format('填寫人重新送出｜%s → %s｜%s',
    coalesce(v_name, ''),
    v_return_label,
    to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI')
  );

  update public.biz_system_change
     set address = v_address,
         match_no = v_match,
         content = v_content,
         nodes = v_nodes,
         attachments = v_clean,
         modifier_name = case when v_mod_name <> '' then v_mod_name else modifier_name end,
         modifier_team = case when v_mod_name <> '' then v_mod_team else modifier_team end,
         handler_admin_name = case
           when v_return = 'admin' then coalesce(nullif(v_handler_admin, ''), handler_admin_name)
           else handler_admin_name
         end,
         transfer_extra = (
           case
             when v_rentmgr then coalesce(transfer_extra, '{}'::jsonb) || jsonb_build_object('route', 'rentmgr')
             else coalesce(transfer_extra, '{}'::jsonb)
           end
         ) || case
           when coalesce(v_sys->>'systemIssue', 'false') = 'true' then jsonb_build_object(
             'systemIssue', true,
             'contractStatus', v_sys->>'contractStatus'
           )
           else jsonb_build_object('systemIssue', false)
         end
         || jsonb_build_object(
           'systemBug', lower(trim(coalesce(d->>'systemBug', ''))) in ('true', 't', '1')
             or coalesce(d->>'content', '') like '%【系統修改BUG】%',
           'modifyFields', left(trim(coalesce(d->>'modifyFields', '')), 400)
         ),
         status = 'pending',
         handler_level = v_return,
         reject_return_level = null,
         handled_at = null,
         handled_by = '',
         admin_note = case
           when trim(coalesce(admin_note, '')) = '' then v_note
           else left(admin_note || E'\n' || v_note, 1000)
         end
   where id = p_id
  returning * into v_row;

  select string_agg(x, '、') into v_nodes_txt
  from jsonb_array_elements_text(v_nodes) t(x);

  v_msg := format(
    E'🛠️ 系統欄位更改通報（重新送出）\n%s 已依退回原因修改後再送\n地址：%s\n媒合編號：%s\n節點：%s\n內容：%s\n請重新審核\n%s',
    coalesce(v_name, '填寫人'),
    v_address,
    v_match,
    coalesce(v_nodes_txt, ''),
    left(v_content, 800),
    public.biz_system_change_page_url()
  );
  if v_notify <> '' then
    v_line := public.admin_points_line_push(v_notify, v_msg);
  else
    v_line := json_build_object('recipients', 0);
  end if;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row),
    'returnLevel', v_return,
    'notifyName', v_notify,
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.biz_system_change_transfer(p_token text, p_id bigint, p_to text, p_admin_name text DEFAULT NULL::text, p_extra jsonb DEFAULT '{}'::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_role json;
  v_name text;
  v_role_key text;
  v_to text := lower(trim(coalesce(p_to, '')));
  v_admin text := left(trim(coalesce(p_admin_name, '')), 40);
  v_row public.biz_system_change%rowtype;
  v_note text;
  v_nodes_txt text := '';
  v_msg text;
  v_line json := json_build_object('recipients', 0);
  v_line2 json := json_build_object('recipients', 0);
  v_ok boolean := false;
  v_extra jsonb := coalesce(p_extra, '{}'::jsonb);
  v_deposit boolean := false;
  v_robot boolean := false;
  v_photos jsonb := '[]'::jsonb;
  v_mates jsonb := '[]'::jsonb;
  v_saved jsonb := '{}'::jsonb;
  v_item jsonb;
  v_url text;
  v_n int := 0;
  v_addr text;
  v_tname text;
  v_tid text;
  v_mn text;
  v_mid text;
  v_flags text := '';
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_role := public.biz_system_change_role(v_uid);
  v_name := coalesce(v_role->>'name', '');
  v_role_key := coalesce(v_role->>'role', 'guest');
  if v_name = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;
  if v_to not in ('admin', 'super') then
    return json_build_object('ok', false, 'error', '轉單目標不正確');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.status <> 'pending' then
    return json_build_object('ok', false, 'error', '此案件目前無法轉單');
  end if;

  if v_to = 'admin' then
    if not (v_role_key = 'manager' and v_row.handler_level = 'manager' and trim(v_row.modifier_name) = v_name) then
      return json_build_object('ok', false, 'error', '僅承辦處長可轉給行政');
    end if;
    if v_admin = '' then
      return json_build_object('ok', false, 'error', '請選擇要轉交的行政');
    end if;
    select exists (
      select 1 from public.toolbox_accounts a
      where a.status = 'active'
        and trim(coalesce(a.team, '')) = '行政管理部'
        and trim(coalesce(nullif(a.name, ''), a.username)) = v_admin
        and trim(coalesce(nullif(a.name, ''), a.username)) not in ('黃怡婷', '簡為倢', '邱奕棋')
        and trim(coalesce(a.job_title, '')) not in ('工讀生')
    ) into v_ok;
    if not v_ok then
      return json_build_object('ok', false, 'error', '所選行政不在可轉交名單');
    end if;
    if (
         lower(trim(coalesce(v_row.transfer_extra->>'systemBug', ''))) in ('true', 't', '1')
         or v_row.content like '%【系統修改BUG】%'
       )
       and not public.biz_system_change_is_admin_lead(v_admin)
    then
      return json_build_object('ok', false, 'error', '系統修改BUG只能轉交行政小組長');
    end if;

    v_deposit := lower(trim(coalesce(v_extra->>'depositIssue', ''))) in ('true', 't', '1');
    v_robot := lower(trim(coalesce(v_extra->>'robotIssue', ''))) in ('true', 't', '1');

    if jsonb_typeof(v_extra->'photos') = 'array' then
      for v_item in select * from jsonb_array_elements(v_extra->'photos')
      loop
        if v_n >= 10 then exit; end if;
        v_url := left(trim(coalesce(v_item->>'url', '')), 500);
        if v_url = '' or position('biz-system-change/' in v_url) = 0 then continue; end if;
        if coalesce(v_item->>'kind', '') <> 'image'
           and v_url !~* '\.(jpg|jpeg|png|gif|webp)(\?|$)' then
          continue;
        end if;
        v_photos := v_photos || jsonb_build_array(jsonb_build_object(
          'url', v_url,
          'name', left(trim(coalesce(v_item->>'name', '轉交照片')), 120),
          'kind', 'image'
        ));
        v_n := v_n + 1;
      end loop;
    end if;
    if v_deposit and v_n < 1 then
      return json_build_object('ok', false, 'error', '租押金問題請上傳至少一張照片');
    end if;

    v_saved := jsonb_build_object('depositIssue', v_deposit, 'robotIssue', v_robot);
    if v_robot then
      v_addr := left(trim(coalesce(v_extra->>'address', '')), 200);
      v_tname := left(trim(coalesce(v_extra->>'tenantName', '')), 40);
      v_tid := left(trim(coalesce(v_extra->>'tenantId', '')), 20);
      if v_addr = '' then
        return json_build_object('ok', false, 'error', '機器人問題請填物件地址');
      end if;
      if v_tname = '' then
        return json_build_object('ok', false, 'error', '機器人問題請填房客姓名');
      end if;
      if v_tid = '' then
        return json_build_object('ok', false, 'error', '機器人問題請填房客身分證字號');
      end if;
      if jsonb_typeof(v_extra->'roommates') = 'array' then
        for v_item in select * from jsonb_array_elements(v_extra->'roommates')
        loop
          v_mn := left(trim(coalesce(v_item->>'name', '')), 40);
          v_mid := left(trim(coalesce(v_item->>'idNo', '')), 20);
          if v_mn = '' and v_mid = '' then continue; end if;
          if v_mn = '' or v_mid = '' then
            return json_build_object('ok', false, 'error', '共住人要同時填姓名與身分證字號');
          end if;
          if jsonb_array_length(v_mates) >= 8 then
            return json_build_object('ok', false, 'error', '共住人最多 8 人');
          end if;
          v_mates := v_mates || jsonb_build_array(jsonb_build_object('name', v_mn, 'idNo', v_mid));
        end loop;
      end if;
      v_saved := v_saved || jsonb_build_object(
        'address', v_addr,
        'tenantName', v_tname,
        'tenantId', v_tid,
        'roommates', v_mates
      );
    end if;

    if v_deposit then v_flags := v_flags || '租押金問題'; end if;
    if v_robot then
      v_flags := v_flags || case when v_flags = '' then '' else '、' end || '機器人問題';
    end if;

    v_note := format('處長轉行政｜%s → %s｜%s', v_name, v_admin, to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'));
    update public.biz_system_change
       set handler_level = 'admin',
           handler_admin_name = v_admin,
           attachments = coalesce(attachments, '[]'::jsonb) || v_photos,
           admin_note = case
             when trim(coalesce(admin_note, '')) = '' then v_note
             else left(admin_note || E'\n' || v_note, 1000)
           end
     where id = p_id
    returning * into v_row;

    select string_agg(x, '、') into v_nodes_txt
    from jsonb_array_elements_text(coalesce(v_row.nodes, '[]'::jsonb)) t(x);
    v_msg := format(
      E'🛠️ 系統欄位更改通報（行政協辦）\n%s（處長）已轉交案件給您\n請至工具箱「行政專區 → 系統欄位更改通報」處理\n地址：%s\n媒合編號：%s\n節點：%s\n內容：%s%s\n%s',
      v_name,
      v_row.address,
      v_row.match_no,
      coalesce(v_nodes_txt, ''),
      left(v_row.content, 800),
      case when v_flags = '' then '' else E'\n類型：' || v_flags || '（詳細資料請至工具箱查看）' end,
      public.biz_system_change_admin_work_url()
    );
    v_line := public.admin_points_line_push(v_admin, v_msg);
  else
    -- 承辦處長、被指為修改人的侯思廷、以及承辦行政／管理員，都可轉給管理員黃怡婷
    -- 但系統問題若屬主管可自行修改範圍，一律不可轉管理員
    if public.biz_system_change_is_self_editable(v_row.transfer_extra, v_row.content, v_row.nodes) then
      return json_build_object('ok', false, 'error', '此情況行政、主管（含處長）可自行修改');
    end if;
    if not (
         (v_role_key in ('admin', 'super') and v_row.handler_level = 'admin')
      or (
           v_role_key = 'manager'
           and v_row.handler_level = 'manager'
           and trim(v_row.modifier_name) = v_name
         )
      or (
           v_name = public.biz_system_change_extra_modifier_name()
           and v_role_key = 'admin'
           and v_row.handler_level = 'manager'
           and trim(v_row.modifier_name) = v_name
         )
    ) then
      return json_build_object('ok', false, 'error', '僅承辦處長或行政可轉給管理員');
    end if;
    if v_role_key = 'admin'
       and trim(coalesce(v_row.handler_admin_name, '')) <> ''
       and trim(v_row.handler_admin_name) <> v_name then
      return json_build_object('ok', false, 'error', '僅被指派的行政可轉給管理員');
    end if;
    v_note := format(
      case when v_role_key = 'manager' then '處長轉管理員｜%s → 黃怡婷｜%s'
           else '行政轉管理員｜%s → 黃怡婷｜%s' end,
      v_name, to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'));
    update public.biz_system_change
       set handler_level = 'super',
           handler_admin_name = '黃怡婷',
           admin_note = case
             when trim(coalesce(admin_note, '')) = '' then v_note
             else left(admin_note || E'\n' || v_note, 1000)
           end
     where id = p_id
    returning * into v_row;

    select string_agg(x, '、') into v_nodes_txt
    from jsonb_array_elements_text(coalesce(v_row.nodes, '[]'::jsonb)) t(x);
    v_msg := format(
      E'🛠️ 系統欄位需管理員處理\n%s（%s）已轉單給管理員（黃怡婷）\n地址：%s\n媒合編號：%s\n節點：%s\n內容：%s\n※ 可能含預設租金／押金月份／押金金額等需進階權限項目\n%s',
      v_name,
      coalesce(nullif(v_role->>'team', ''), '行政'),
      v_row.address,
      v_row.match_no,
      coalesce(v_nodes_txt, ''),
      left(v_row.content, 800),
      public.biz_system_change_admin_url()
    );
    v_line := public.admin_points_line_push('黃怡婷', v_msg);
  end if;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row),
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

commit;
