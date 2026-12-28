-- ============================================================================
-- T-248 撤銷：把 public.biz_system_change_handler_patch 完整還原成現行定義
-- 狀態：待為倢核准，尚未套用。（本檔只存檔，未在任何資料庫執行）
-- 內容逐字取自 live-defs.sql（共用 Supabase 唯讀擷取 2026-12-28）的現行函式，邏輯一字未改：
--   - 只允許 handler_level in ('admin','super')，admin 角色只能補 admin 層
--   - 節點白名單只有舊名稱 '物件','安全檢核表','房客','合約'
-- public.biz_system_change_normalize_node 不受 apply.sql 影響，這裡不動。
-- CREATE OR REPLACE 會保留既有 ACL（EXECUTE 權限不變）。
-- ============================================================================
begin;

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
           else (case
               when length(admin_note || E'\n' || v_note) <= 1000 then admin_note || E'\n' || v_note
               when position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_note, 1000)
             end)
         end
   where id = p_id
  returning * into v_row;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row)
  );
end;
$function$
;

commit;
