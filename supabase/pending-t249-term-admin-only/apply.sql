-- T-249：系統欄位更改通報「期數」只能由管理員修改（待核准，尚未執行）
-- 只改 public.biz_system_change_is_self_editable(p_extra jsonb, p_content text, p_nodes jsonb)。
-- biz_system_change_transfer／biz_system_change_resubmit 會呼叫它，不需改動。
--
-- 規則：「要修改的欄位」含「期數」→ 不可自行修改（回傳 false），可轉管理員。
--   - 要修改的欄位＝transfer_extra.modifyFields（與前端 sanitizeModifyFields 相同清理），
--     空白時回退到內容開頭前綴【系統問題｜契約狀態：…｜細項：…】的「細項」（與前端 parseModifyFields 一致）。
--   - 不看內容補充說明（內容提到期數但欄位不是期數者維持原規則）。
--   - 不論契約狀態、不論節點、不論新舊單；放在最前面，優先於物件押金／提前解約／房客存摺。
-- 其餘判斷與現行定義（md5(prosrc)=157daef931061c8369b126a7b619a666）逐字相同。
-- CREATE OR REPLACE 會保留擁有者與 EXECUTE 權限；函式屬性 IMMUTABLE、非 SECURITY DEFINER、無 search_path 設定，與現行一致。

begin;

-- 保護：現行定義若已不是快照版本就中止（避免覆蓋別人後來的修改）
do $guard$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'biz_system_change_is_self_editable'
    and pg_get_function_identity_arguments(p.oid) = 'p_extra jsonb, p_content text, p_nodes jsonb';
  if v_md5 is distinct from '157daef931061c8369b126a7b619a666' then
    raise exception 'T-249 apply 中止：biz_system_change_is_self_editable 現行 md5=% 與快照不同', coalesce(v_md5, '(不存在)');
  end if;
end;
$guard$;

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
  -- 新增：欄位關鍵字判斷
  v_text text;
  v_has_obj boolean := false;
  v_has_tenant boolean := false;
  -- T-249：要修改的欄位（同前端 parseModifyFields）
  v_fields text;
begin
  -- T-249：期數只能由管理員修改（不論契約狀態、節點、新舊單；優先於下方所有規則）
  v_fields := left(trim(regexp_replace(regexp_replace(coalesce(x->>'modifyFields', ''), '[｜】\r\n]+', ' ', 'g'), '\s+', ' ', 'g')), 400);
  if v_fields = '' then
    v_fields := coalesce(substring(v_content from '^【系統問題｜契約狀態：[^｜\n】]+(?:｜修改項目：[^｜】]+)?(?:｜細項：([^】]+))?】'), '');
    v_fields := left(trim(regexp_replace(regexp_replace(v_fields, '[｜】\r\n]+', ' ', 'g'), '\s+', ' ', 'g')), 400);
  end if;
  if strpos(v_fields, '期數') > 0 then
    return false;
  end if;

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
  -- 提前解約：只有管理員可以改（處長 2026-12-14）
  if v_text ~ '提\s*前\s*解\s*約' then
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
$function$
;

commit;
