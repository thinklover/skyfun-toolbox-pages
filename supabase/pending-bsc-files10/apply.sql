-- 系統欄位更改通報：附件／照片上限由 5 改為 10（待核准，尚未套用）
-- 影響：正式與測試共用的 Supabase（xpbownhiedurytlyqszu）。
-- 只替換現行線上函數的附件迴圈上限（v_n >= 5 → v_n >= 10）：
--   biz_system_change_submit
--   biz_system_change_resubmit
--   biz_system_change_handler_patch
--   biz_system_change_transfer
-- 以目前線上函數為底，不改資料表、既有紀錄、權限或 storage 單檔 10MB 上限。
-- 準備上傳的 biz_system_change_prepare_upload 沒有件數上限，不需改。
-- 核准後執行本檔；撤銷：rollback.sql。
-- 未套用前不要部署把前端改成 10 的測試版，否則送出時後端會靜默只留前 5 個附件。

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
      if v_node in ('物件', '安全檢核表', '房客', '合約')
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
$function$;
grant execute on function public.biz_system_change_submit(text, jsonb) to anon, authenticated;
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
    end if;
  end if;
  if v_address = '' then return json_build_object('ok', false, 'error', '請填物件地址'); end if;
  if v_match = '' then return json_build_object('ok', false, 'error', '請填媒合編號'); end if;
  if v_content = '' then return json_build_object('ok', false, 'error', '請輸入需修改內容'); end if;

  if jsonb_typeof(v_nodes_in) = 'array' then
    for v_item in select * from jsonb_array_elements(v_nodes_in)
    loop
      v_node := trim(both '"' from v_item::text);
      if v_node in ('物件', '安全檢核表', '房客', '合約')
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
         transfer_extra = case
           when v_rentmgr then coalesce(transfer_extra, '{}'::jsonb) || jsonb_build_object('route', 'rentmgr')
           else transfer_extra
         end,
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
$function$;
grant execute on function public.biz_system_change_resubmit(text, bigint, jsonb) to anon, authenticated;
CREATE OR REPLACE FUNCTION public.biz_system_change_handler_patch(p_token text, p_id bigint, p_data jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_role json;
  v_name text;
  v_role_key text;
  v_row public.biz_system_change%rowtype;
  v_address text := left(trim(coalesce(d->>'address', '')), 200);
  v_match text := left(trim(coalesce(d->>'matchNo', '')), 80);
  v_content text := left(trim(coalesce(d->>'content', '')), 4000);
  v_nodes_in jsonb := coalesce(d->'nodes', '[]'::jsonb);
  v_nodes jsonb := '[]'::jsonb;
  v_atts jsonb := coalesce(d->'attachments', '[]'::jsonb);
  v_clean jsonb := '[]'::jsonb;
  v_item jsonb;
  v_node text;
  v_n int := 0;
  v_note text;
  v_label text;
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
  if v_role_key not in ('admin', 'super') then
    return json_build_object('ok', false, 'error', '僅行政或管理員可補件');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.status <> 'pending' then
    return json_build_object('ok', false, 'error', '此案件目前無法編輯');
  end if;
  if v_row.handler_level not in ('admin', 'super') then
    return json_build_object('ok', false, 'error', '僅待行政／管理員案件可補件');
  end if;
  if v_role_key = 'admin' then
    if v_row.handler_level <> 'admin' then
      return json_build_object('ok', false, 'error', '行政只能編輯待行政案件');
    end if;
    if trim(coalesce(v_row.handler_admin_name, '')) <> ''
       and trim(v_row.handler_admin_name) <> v_name then
      return json_build_object('ok', false, 'error', '僅被指派的行政可補件');
    end if;
  end if;

  if v_address = '' then return json_build_object('ok', false, 'error', '請填物件地址'); end if;
  if v_match = '' then return json_build_object('ok', false, 'error', '請填媒合編號'); end if;
  if v_content = '' then return json_build_object('ok', false, 'error', '請輸入需修改內容'); end if;

  if jsonb_typeof(v_nodes_in) = 'array' then
    for v_item in select * from jsonb_array_elements(v_nodes_in)
    loop
      v_node := trim(coalesce(v_item #>> '{}', ''));
      if v_node in ('物件', '安全檢核表', '房客', '合約')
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
      if position('biz-system-change/' in coalesce(v_item->>'url', '')) = 0 then continue; end if;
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

  v_label := case when v_role_key = 'super' then '管理員補件' else '行政補件' end;
  v_note := format('%s｜%s｜%s',
    v_label,
    v_name,
    to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI')
  );

  update public.biz_system_change
     set address = v_address,
         match_no = v_match,
         content = v_content,
         nodes = v_nodes,
         attachments = v_clean,
         admin_note = case
           when trim(coalesce(admin_note, '')) = '' then v_note
           else left(admin_note || E'\n' || v_note, 1000)
         end
   where id = p_id
  returning * into v_row;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row)
  );
end;
$function$;
grant execute on function public.biz_system_change_handler_patch(text, bigint, jsonb) to anon, authenticated;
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
    -- 南二處葉建志：承辦處長可在處長層級直接轉給管理員黃怡婷
    if not (
         (v_role_key in ('admin', 'super') and v_row.handler_level = 'admin')
      or (
           v_name = '葉建志'
           and v_role_key = 'manager'
           and v_row.handler_level = 'manager'
           and trim(v_row.modifier_name) = v_name
         )
    ) then
      return json_build_object('ok', false, 'error', '僅行政可轉給管理員');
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
$function$;
grant execute on function public.biz_system_change_transfer(text, bigint, text, text, jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
