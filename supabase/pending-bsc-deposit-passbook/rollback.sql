-- 回滾：還原 biz_system_change_is_self_editable 到 2026-12-08 13:2x 從共用資料庫唯讀讀出的版本
-- （物件租金以外不看欄位關鍵字）。不動資料列。

CREATE OR REPLACE FUNCTION public.biz_system_change_is_self_editable(p_extra jsonb, p_content text, p_nodes jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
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
