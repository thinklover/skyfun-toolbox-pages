-- 狀態：已套用 2026-12-14（處長 11:52「套用 上正式版」；migration bsc_author_resubmit_super_20261214）。
-- 系統欄位更改通報：填寫人「修改並重新送出」時可直接轉給管理員（黃怡婷）
-- 處長 2026-12-14 10:58：填寫人（作者）在「修改並重新送出」時，可以直接選「轉給管理員」。
-- 基準：live_resubmit.sql（共用資料庫唯讀讀出，md5 1aa2bfe68ca7676678d7257e78a39e21）
-- 只新增 forwardToSuper 旗標相關段落；旗標不存在或 false 時行為與基準完全相同。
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
  v_tk jsonb;
  v_tk_name text;
  v_tk_on boolean := false;
  v_tk_head text;
  v_tk_note text;
  -- 新增：填寫人要求直接轉管理員（處長 2026-12-14）
  v_forward_super boolean := lower(trim(coalesce(d->>'forwardToSuper', ''))) in ('true', 't', '1');
  v_new_extra jsonb;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.user_id <> v_uid then
    -- 送單行政已離職：小組長（接手人）或管理員可代為修改重送
    v_tk := public.biz_system_change_author_successor(v_row.author_name, v_row.user_id, coalesce(v_row.team, ''));
    select trim(coalesce(nullif(a.name, ''), a.username)) into v_tk_name
    from public.toolbox_accounts a where a.id = v_uid;
    if not (
      coalesce((v_tk->>'resigned')::boolean, false)
      and (
        (regexp_replace(coalesce(v_tk_name, ''), '[\s\u3000]', '', 'g') <> '' and regexp_replace(coalesce(v_tk->>'successor', ''), '[\s\u3000]', '', 'g') = regexp_replace(coalesce(v_tk_name, ''), '[\s\u3000]', '', 'g'))
        or coalesce(public.biz_system_change_role(v_uid)->>'role', '') = 'super'
      )
    ) then
      return json_build_object('ok', false, 'error', '只能修改自己的通報');
    end if;
    v_tk_on := true;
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

  -- 新增：重送後的 transfer_extra（與原本 update 內的組法相同；v_row 已 for update 鎖定，
  -- v_row.transfer_extra 即該列目前值，所以旗標 false 時寫入內容不變）
  v_new_extra := (
           case
             when v_rentmgr then coalesce(v_row.transfer_extra, '{}'::jsonb) || jsonb_build_object('route', 'rentmgr')
             else coalesce(v_row.transfer_extra, '{}'::jsonb)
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
         );

  -- 新增：填寫人直接轉管理員（用重送後的 extra／內容／節點判斷）
  if v_forward_super then
    if public.biz_system_change_is_self_editable(v_new_extra, v_content, v_nodes) then
      return json_build_object('ok', false, 'error', '此情況行政、主管（含處長）可自行修改，不需轉管理員');
    end if;
    v_return := 'super';
    v_notify := '黃怡婷';
    v_return_label := '管理員';
    v_handler_admin := '黃怡婷';
  end if;

  v_note := format('填寫人重新送出｜%s → %s｜%s',
    coalesce(v_name, ''),
    v_return_label,
    to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI')
  );
  if v_forward_super then
    v_note := format('填寫人重新送出並轉管理員｜%s → 黃怡婷｜%s',
      coalesce(v_name, ''),
      to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI')
    );
  end if;

  update public.biz_system_change
     set address = v_address,
         match_no = v_match,
         content = v_content,
         nodes = v_nodes,
         attachments = v_clean,
         modifier_name = case when v_mod_name <> '' then v_mod_name else modifier_name end,
         modifier_team = case when v_mod_name <> '' then v_mod_team else modifier_team end,
         handler_admin_name = case
           when v_forward_super then '黃怡婷'
           when v_return = 'admin' then coalesce(nullif(v_handler_admin, ''), handler_admin_name)
           else handler_admin_name
         end,
         transfer_extra = v_new_extra,
         status = 'pending',
         handler_level = v_return,
         reject_return_level = null,
         handled_at = null,
         handled_by = '',
         admin_note = case
           when trim(coalesce(admin_note, '')) = '' then v_note
           else (case
               when length(admin_note || E'\n' || v_note) <= 1000 then admin_note || E'\n' || v_note
               when position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_note, 1000)
             end)
         end
   where id = p_id
  returning * into v_row;

  if v_tk_on then
    v_tk_head := format('系統自動轉交｜原送單行政 %s 已離職，', coalesce(v_tk->>'author', v_row.author_name));
    v_tk_note := case when coalesce((v_tk->>'fallback')::boolean, false)
      then format('系統自動轉交｜原送單行政 %s 已離職，查無在職小組長，轉由行政管理部窗口 %s 接手｜%s',
        coalesce(v_tk->>'author', v_row.author_name), v_tk->>'successor', to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'))
      else format('系統自動轉交｜原送單行政 %s 已離職，轉由小組長 %s 接手｜%s',
        coalesce(v_tk->>'author', v_row.author_name), v_tk->>'successor', to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'))
    end;
    update public.biz_system_change
       set transfer_extra = coalesce(transfer_extra, '{}'::jsonb) || jsonb_build_object('authorTakeover', jsonb_build_object(
             'from', coalesce(v_tk->>'author', v_row.author_name),
             'to', coalesce(v_name, ''),
             'at', now(),
             'fallback', coalesce((v_tk->>'fallback')::boolean, false))),
           admin_note = case
             when position(v_tk_head in coalesce(admin_note, '')) > 0 then admin_note
             else case
           when trim(coalesce(admin_note, '')) = '' then v_tk_note
           else (case
               when length(admin_note || E'\n' || v_tk_note) <= 1000 then admin_note || E'\n' || v_tk_note
               when position(E'\n' in right(admin_note || E'\n' || v_tk_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_tk_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_tk_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_tk_note, 1000)
             end)
         end
           end
     where id = p_id
    returning * into v_row;
  end if;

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
  if v_forward_super then
    v_msg := format(
      E'🛠️ 系統欄位需管理員處理（重新送出）\n%s 已依退回原因修改，並直接轉給您（黃怡婷）\n地址：%s\n媒合編號：%s\n節點：%s\n內容：%s\n※ 填寫人勾選需管理員處理（可能含提前解約／物件租金／物件押金等）\n%s',
      coalesce(v_name, '填寫人'),
      v_address,
      v_match,
      coalesce(v_nodes_txt, ''),
      left(v_content, 800),
      public.biz_system_change_page_url()
    );
  end if;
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
