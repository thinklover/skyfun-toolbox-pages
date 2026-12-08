-- 系統欄位更改通報：物件押金需管理員、房客存摺可自行修改（處長 2026-12-08 13:18）
-- 尚未套用。測試站與正式站共用這個資料庫，套用後兩邊的「轉交管理員」後端擋關同時生效。
-- 只改 biz_system_change_is_self_editable 一個函式；不動資料列、不發 LINE。
-- 前台 js/biz-system-change.js（快取 20261208-deposit1）已用同樣判斷。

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
  -- 新增：欄位關鍵字判斷
  v_text text;
  v_has_obj boolean := false;
  v_has_tenant boolean := false;
begin
  if jsonb_typeof(p_nodes) = 'array' and jsonb_array_length(p_nodes) > 0 then
    v_nodes := p_nodes;
  elsif jsonb_typeof(x->'modifyItems') = 'array' then
    v_nodes := x->'modifyItems';
  end if;

  -- 新增：判斷文字＝transfer_extra.modifyFields＋內容（內容開頭前綴的「細項」也在裡面）
  v_text := coalesce(x->>'modifyFields', '') || E'\n' || v_content;
  if jsonb_typeof(v_nodes) = 'array' then
    for v_item in select jsonb_array_elements_text(v_nodes)
    loop
      v_canon := public.biz_system_change_normalize_node(v_item);
      if v_canon = '物件資料' then
        v_has_obj := true;
      elsif v_canon = '房客相關資料' then
        v_has_tenant := true;
      end if;
    end loop;
  end if;
  -- 物件押金：需管理員（押金優先於存摺；不論契約狀態、不論新舊單）
  if v_has_obj and v_text ~ '押金' then
    return false;
  end if;
  -- 房客存摺：行政、主管（含處長）可自行修改（房東存摺不算；不論契約狀態、不論新舊單）
  if v_has_tenant and v_text ~ '存[摺折]' and v_text !~ '房東' then
    return true;
  end if;

  -- 以下為原本判斷，不變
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
