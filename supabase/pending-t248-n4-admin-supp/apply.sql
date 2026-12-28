-- ============================================================================
-- T-248 北四處／北五處案件：侯思廷在處長層可「編輯／補件」＋補件節點名稱新舊都接受
-- 狀態：待為倢核准，尚未套用。（本檔只存檔，未在任何資料庫執行）
--
-- 底稿：live-defs.sql 的 public.biz_system_change_handler_patch 現行定義
--       （共用 Supabase 唯讀擷取 2026-12-28）。簽章、SECURITY DEFINER、search_path、
--       其他邏輯與錯誤訊息全部不變，只改兩處：
--   1. 權限例外 v_hou_exc：handler_level = 'manager'
--        且 trim(coalesce(modifier_name,'')) = '侯思廷'
--        且 v_name = '侯思廷' 且 v_role_key = 'admin' 時允許補件
--        （歷程標籤沿用「行政補件」）。其他人／其他案件權限不變。
--   2. 節點：每個輸入節點先經 public.biz_system_change_normalize_node() 正規化
--        （物件→物件資料、物件資料（租金除外）→物件資料、房客→房客相關資料、合約→契約書內容），
--        null 略過、去重，存正規化後的新名稱。
-- 依賴：public.biz_system_change_normalize_node(text) 已存在於現行資料庫（live-defs.sql）。
-- CREATE OR REPLACE 會保留既有 ACL（EXECUTE 權限不變）。
-- 撤銷：執行同目錄 rollback.sql。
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
  -- T-248：侯思廷（行政）被指為修改人、案件在處長層時可補件
  v_hou_exc boolean := false;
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

  -- T-248 權限例外
  v_hou_exc := v_row.handler_level = 'manager'
    and trim(coalesce(v_row.modifier_name, '')) = '侯思廷'
    and v_name = '侯思廷'
    and v_role_key = 'admin';

  if v_row.handler_level not in ('admin', 'super') and not v_hou_exc then
    return json_build_object('ok', false, 'error', '僅待行政／管理員案件可補件');
  end if;
  if v_role_key = 'admin' and not v_hou_exc then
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
      -- T-248：新舊節點名稱都接受，一律存正規化後的新名稱
      v_node := public.biz_system_change_normalize_node(trim(coalesce(v_item #>> '{}', '')));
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
