-- 回滾：被改函式還原為共用 DB 套用前現行全文（live-fn），並刪除新函式。可重複執行。
-- 不會清除已寫入 admin_note 的「系統自動轉交」歷程與 transfer_extra.authorNotified／authorTakeover（歷程保留）。
begin;

-- biz_system_change_row_json：套用前現行全文
CREATE OR REPLACE FUNCTION public.biz_system_change_row_json(a biz_system_change)
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
  select json_build_object(
    'id', a.id,
    'createdAt', a.created_at,
    'authorName', a.author_name,
    'team', a.team,
    'userId', a.user_id,
    'modifierName', a.modifier_name,
    'modifierTeam', a.modifier_team,
    'handlerLevel', a.handler_level,
    'handlerAdminName', a.handler_admin_name,
    'address', a.address,
    'matchNo', a.match_no,
    'nodes', a.nodes,
    'content', a.content,
    'attachments', a.attachments,
    'transferExtra', coalesce(a.transfer_extra, '{}'::jsonb),
    'status', a.status,
    'adminNote', a.admin_note,
    'handledAt', a.handled_at,
    'handledBy', a.handled_by
  );
$function$
;

-- biz_system_change_for_me：套用前現行全文
CREATE OR REPLACE FUNCTION public.biz_system_change_for_me(p_token text)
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
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_role := public.biz_system_change_role(v_uid);
  v_name := coalesce(v_role->>'name', '');
  v_role_key := coalesce(v_role->>'role', 'guest');
  if v_name = '' then
    return json_build_object('ok', true, 'rows', '[]'::json, 'transferred', '[]'::json, 'completed', '[]'::json, 'role', v_role);
  end if;
  return json_build_object(
    'ok', true,
    'role', v_role,
    'rows', coalesce((
      select json_agg(public.biz_system_change_row_json(a) order by a.created_at desc, a.id desc)
      from (
        select * from public.biz_system_change x
        where x.status = 'pending'
          and (
            (x.handler_level = 'author' and x.user_id = v_uid)
            or (x.handler_level = 'manager' and trim(x.modifier_name) = v_name)
            or (
              v_role_key = 'admin'
              and x.handler_level = 'admin'
              and trim(coalesce(x.handler_admin_name, '')) = v_name
            )
            or (v_role_key = 'super' and x.handler_level = 'super')
          )
        order by x.created_at desc, x.id desc
        limit 300
      ) a
    ), '[]'::json),
    'transferred', coalesce((
      select json_agg(public.biz_system_change_row_json(a) order by a.created_at desc, a.id desc)
      from (
        select * from public.biz_system_change x
        where x.status in ('pending', 'done', 'rejected')
          and (
            (
              trim(x.modifier_name) = v_name
              and x.handler_level in ('admin', 'super', 'author')
            )
            or (
              v_role_key in ('admin', 'super')
              and trim(coalesce(x.handler_admin_name, '')) = v_name
              and x.handler_level in ('super', 'author')
            )
          )
        order by x.created_at desc, x.id desc
        limit 100
      ) a
    ), '[]'::json),
    'completed', coalesce((
      select json_agg(public.biz_system_change_row_json(a) order by a.handled_at desc nulls last, a.id desc)
      from (
        select * from public.biz_system_change x
        where (
            (x.status = 'done' and trim(coalesce(x.handled_by, '')) = v_name)
            or (
              x.status = 'pending'
              and x.handler_level = 'author'
              and trim(coalesce(x.handled_by, '')) = v_name
            )
          )
        order by x.handled_at desc nulls last, x.id desc
        limit 300
      ) a
    ), '[]'::json)
  );
end;
$function$
;

-- biz_system_change_mark_done：套用前現行全文
CREATE OR REPLACE FUNCTION public.biz_system_change_mark_done(p_token text, p_id bigint, p_note text DEFAULT ''::text)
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
  v_row public.biz_system_change%rowtype;
  v_line json;
  v_fwd json;
  v_msg text;
  v_ok boolean := false;
  v_recipients int;
  v_note text := left(trim(coalesce(p_note, '')), 500);
  v_note_line text;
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

  select * into v_row from public.biz_system_change where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.status = 'done' then
    return json_build_object('ok', true, 'row', public.biz_system_change_row_json(v_row), 'already', true);
  end if;
  if v_row.status <> 'pending' then
    return json_build_object('ok', false, 'error', '此案件目前無法標記完成');
  end if;

  v_ok :=
    (v_row.handler_level = 'manager' and trim(v_row.modifier_name) = v_name)
    or (
      v_role_key = 'admin'
      and v_row.handler_level = 'admin'
      and (trim(coalesce(v_row.handler_admin_name, '')) = '' or trim(v_row.handler_admin_name) = v_name)
    )
    or (v_role_key = 'super' and v_row.handler_level in ('admin', 'super'));
  if not v_ok then
    return json_build_object('ok', false, 'error', '目前輪到的處理人才可按已修改完畢');
  end if;

  if v_note <> '' then
    v_note_line := format('完成留言｜%s｜%s｜內容：%s',
      v_name,
      to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'),
      v_note
    );
  else
    v_note_line := '已標記完成';
  end if;

  update public.biz_system_change
     set status = 'done',
         handled_at = now(),
         handled_by = v_name,
         admin_note = case
           when trim(coalesce(admin_note, '')) = '' then v_note_line
           when v_note = '' then admin_note
           else (case
               when length(admin_note || E'\n' || v_note_line) <= 1000 then admin_note || E'\n' || v_note_line
               when position(E'\n' in right(admin_note || E'\n' || v_note_line, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note_line, 1000), position(E'\n' in right(admin_note || E'\n' || v_note_line, 1000)) + 1)
               else right(admin_note || E'\n' || v_note_line, 1000)
             end)
         end
   where id = p_id
  returning * into v_row;

  if v_note <> '' then
    v_msg := format(
      E'✅ 系統欄位已修改完畢\n您通報的案件已由 %s 標記完成\n地址：%s\n媒合編號：%s\n留言：%s\n%s',
      v_name, v_row.address, v_row.match_no, v_note,
      public.biz_system_change_page_url()
    );
  else
    v_msg := format(
      E'✅ 系統欄位已修改完畢\n您通報的案件已由 %s 標記完成\n地址：%s\n媒合編號：%s\n%s',
      v_name, v_row.address, v_row.match_no,
      public.biz_system_change_page_url()
    );
  end if;
  v_line := public.admin_points_line_push(v_row.author_name, v_msg);
  if v_role_key = 'super' then
    v_fwd := public.biz_system_change_super_forward_line(v_row, 'done', v_name, v_note);
    v_recipients := coalesce((v_line->>'recipients')::int, 0) + coalesce((v_fwd->>'recipients')::int, 0);
    v_line := json_build_object(
      'recipients', v_recipients,
      'error', case
        when v_recipients > 0 then ''
        else coalesce(nullif(v_line->>'error', ''), nullif(v_fwd->>'error', ''), '')
      end
    );
  end if;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row),
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

-- biz_system_change_reject：套用前現行全文
CREATE OR REPLACE FUNCTION public.biz_system_change_reject(p_token text, p_id bigint, p_reason text)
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
  v_row public.biz_system_change%rowtype;
  v_reason text := left(trim(coalesce(p_reason, '')), 500);
  v_from text;
  v_note text;
  v_line json;
  v_fwd json;
  v_msg text;
  v_ok boolean := false;
  v_recipients int;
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
  if v_reason = '' then
    return json_build_object('ok', false, 'error', '請填寫退件原因');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.status <> 'pending' then
    return json_build_object('ok', false, 'error', '此案件目前無法退件');
  end if;
  if v_row.handler_level = 'author' then
    return json_build_object('ok', false, 'error', '此案件已退回填寫人');
  end if;

  v_ok :=
    (v_row.handler_level = 'manager' and trim(v_row.modifier_name) = v_name)
    or (
      v_role_key = 'admin'
      and v_row.handler_level = 'admin'
      and (trim(coalesce(v_row.handler_admin_name, '')) = '' or trim(v_row.handler_admin_name) = v_name)
    )
    or (v_role_key = 'super' and v_row.handler_level in ('admin', 'super'));
  if not v_ok then
    return json_build_object('ok', false, 'error', '目前輪到的處理人才可退件');
  end if;

  v_from := case
    when v_row.handler_level in ('manager', 'admin', 'super') then v_row.handler_level
    else 'manager'
  end;

  v_note := format('退回填寫人｜%s｜%s｜原因：%s',
    v_name,
    to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'),
    v_reason
  );

  update public.biz_system_change
     set status = 'pending',
         handler_level = 'author',
         reject_return_level = v_from,
         handled_at = now(),
         handled_by = v_name,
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

  v_msg := format(
    E'↩️ 系統欄位更改通報已退回\n處理人：%s\n地址：%s\n媒合編號：%s\n退回原因：%s\n請修改後重新送出\n%s',
    v_name, v_row.address, v_row.match_no, v_reason,
    public.biz_system_change_page_url()
  );
  v_line := public.admin_points_line_push(v_row.author_name, v_msg);
  if v_role_key = 'super' then
    v_fwd := public.biz_system_change_super_forward_line(v_row, 'reject', v_name, v_reason);
    v_recipients := coalesce((v_line->>'recipients')::int, 0) + coalesce((v_fwd->>'recipients')::int, 0);
    v_line := json_build_object(
      'recipients', v_recipients,
      'error', case
        when v_recipients > 0 then ''
        else coalesce(nullif(v_line->>'error', ''), nullif(v_fwd->>'error', ''), '')
      end
    );
  end if;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row),
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

-- biz_system_change_admin_update：套用前現行全文
CREATE OR REPLACE FUNCTION public.biz_system_change_admin_update(p_secret text, p_id bigint, p_status text, p_admin_note text DEFAULT ''::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_status text := trim(coalesce(p_status, ''));
  v_note text := left(trim(coalesce(p_admin_note, '')), 1000);
  v_row public.biz_system_change%rowtype;
  v_from text;
  v_reject_line text;
  v_stored text;
  v_msg text;
begin
  if not public.toolbox_check_admin_edit(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_status not in ('pending', 'done', 'rejected') then
    return json_build_object('ok', false, 'error', '狀態不正確');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;

  if v_status = 'rejected' then
    if v_row.status = 'pending' and v_row.handler_level = 'author' then
      return json_build_object('ok', false, 'error', '此案件已退回填寫人');
    end if;
    v_from := case
      when v_row.handler_level in ('manager', 'admin', 'super') then v_row.handler_level
      when coalesce(nullif(trim(v_row.reject_return_level), ''), '') in ('manager', 'admin', 'super')
        then trim(v_row.reject_return_level)
      else 'manager'
    end;
    v_reject_line := format('退回填寫人｜後台｜%s｜原因：後台退回，請修改後重新送出',
      to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'));
    v_stored := left(case
      when v_note = '' then v_reject_line
      when position(v_reject_line in v_note) > 0 then v_note
      else v_note || E'\n' || v_reject_line
    end, 1000);

    update public.biz_system_change
       set status = 'pending',
           handler_level = 'author',
           reject_return_level = v_from,
           handled_at = now(),
           handled_by = '後台',
           admin_note = v_stored
     where id = p_id
    returning * into v_row;

    v_msg := format(
      E'↩️ 系統欄位更改通報已退回\n處理人：後台\n地址：%s\n媒合編號：%s\n退回原因：後台退回，請修改後重新送出\n%s',
      v_row.address, v_row.match_no, public.biz_system_change_page_url()
    );
    begin
      perform public.admin_points_line_push(v_row.author_name, v_msg);
    exception when others then
      null;
    end;

    return json_build_object('ok', true, 'row', public.biz_system_change_row_json(v_row));
  end if;

  update public.biz_system_change
     set status = v_status,
         admin_note = v_note,
         handled_at = case when v_status = 'pending' then null else now() end
   where id = p_id
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.biz_system_change_row_json(v_row));
end;
$function$
;

-- biz_system_change_resubmit：套用前現行全文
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
           else (case
               when length(admin_note || E'\n' || v_note) <= 1000 then admin_note || E'\n' || v_note
               when position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_note, 1000)
             end)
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

drop function if exists public.biz_system_change_resigned_author_sweep(boolean);
drop function if exists public.biz_system_change_notify_author(public.biz_system_change, text);
drop function if exists public.biz_system_change_author_successor(text, uuid, text);
drop function if exists public.biz_system_change_author_resigned(text, uuid, text);

commit;

notify pgrst, 'reload schema';
