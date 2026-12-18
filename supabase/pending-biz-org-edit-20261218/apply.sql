-- 2026-12-18 處長 為倢：「業務主管專區的明細代理人跟辦公室要讓進得來的都可以改」
-- 業務主管專區（#biz-admin-org）凡是進得來的人，可以改行政人力名冊的「代理人」（deputy）與「辦公室地點」（officeLocation）。
-- 只新增兩支函式，不改任何既有函式與資料表結構；可重複執行。
-- 依賴：admin_qa_user_id(text)、admin_org_editor(text)、admin_org_chart、toolbox_accounts（皆已存在）。

begin;

-- ---------------------------------------------------------------------------
-- 1) 進得來業務主管專區？與前端 js/toolbox-auth.js canEnterBizSupervisor() 同一套規則：
--    全區開通名單（簡為倢、邱奕棋、黃怡婷、陳柏勳）一律可以；
--    其餘：職稱不是工讀生，且（team＝總經理室，或職稱為 儲備處經理／儲備營業處經理／營業處經理／營業區協理／區協理）。
--    符合回傳姓名，否則回傳 null。只給其他 security definer 函式內部呼叫，前端不能直接呼叫。
-- ---------------------------------------------------------------------------
create or replace function public.admin_org_biz_supervisor(p_token text)
returns text
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  v_team text;
  v_title text;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_name, v_team, v_title
  from public.toolbox_accounts a
  where a.id = v_uid and a.status = 'active';
  if not found or coalesce(v_name, '') = '' then
    return null;
  end if;
  if v_name = any (array['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳']) then
    return v_name;
  end if;
  if v_title = '工讀生' then
    return null;
  end if;
  if v_team = '總經理室'
     or v_title in ('儲備處經理', '儲備營業處經理', '營業處經理', '營業區協理', '區協理') then
    return v_name;
  end if;
  return null;
end;
$function$;

revoke execute on function public.admin_org_biz_supervisor(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) 業務主管專區存檔：只允許各列 deputy、officeLocation 有差異。
--    p_data：前端送來的整份組織圖（深拷貝後只換那一列的兩個欄位）
--    p_updated_at：前端讀到的版本時間；跟資料庫不同表示別人先改過
--    不寫 admin_org_leave、不呼叫 admin_org_sync_staff_from_chart（其他欄位不可能變）。
-- ---------------------------------------------------------------------------
create or replace function public.admin_org_biz_save_proxy_office(p_token text, p_data jsonb, p_updated_at timestamptz)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_me text;
  v_cur timestamptz;
  v_data jsonb;
  v_at timestamptz;
  v_same boolean;
  v_type text;
  r record;
  k text;
begin
  -- a. 未登入
  if public.admin_qa_user_id(p_token) is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;

  -- b. 權限：原本的組織圖編輯者，或進得來業務主管專區的人
  v_me := coalesce(public.admin_org_editor(p_token), public.admin_org_biz_supervisor(p_token));
  if v_me is null then
    return json_build_object('ok', false, 'error', '沒有修改代理人與辦公室地點的權限');
  end if;

  -- c. 格式檢查（同 admin_org_user_save；另外擋 p_data 為 null）
  if p_data is null or jsonb_typeof(p_data) <> 'object' or jsonb_typeof(p_data -> 'groups') is distinct from 'array'
     or jsonb_typeof(coalesce(p_data -> 'lead', '[]'::jsonb)) <> 'array' or length(p_data::text) > 100000 then
    return json_build_object('ok', false, 'error', '組織圖格式不正確');
  end if;

  -- d. 鎖住目前資料並比對版本
  select c.updated_at, c.data into v_cur, v_data from public.admin_org_chart c where c.id = 1 for update;
  if not found or v_data is null then
    return json_build_object('ok', false, 'error', '組織圖尚未建立，請聯絡行政管理部');
  end if;
  if p_updated_at is distinct from v_cur then
    return json_build_object('ok', false, 'error', '組織圖剛被其他人改過，請重新整理後再改');
  end if;

  -- e. 伺服器端比對：兩邊都把每一列的 deputy／officeLocation 拿掉後必須完全相同
  --    （頂層 title/lead/note…、groups 數量與順序、group 其他屬性、people 數量與順序、每列其他所有鍵）。
  --    groups／people 缺鍵或不是陣列時原樣比較，不會出錯。
  with src(k, d) as (values ('new', p_data), ('cur', v_data)),
  norm as (
    select s.k,
      case when jsonb_typeof(s.d) = 'object' and jsonb_typeof(s.d -> 'groups') = 'array' then
        (s.d - 'groups') || jsonb_build_object('groups', coalesce((
          select jsonb_agg(
            case when jsonb_typeof(g.v) = 'object' and jsonb_typeof(g.v -> 'people') = 'array' then
              (g.v - 'people') || jsonb_build_object('people', coalesce((
                select jsonb_agg(case when jsonb_typeof(p.v) = 'object' then p.v - 'deputy' - 'officeLocation' else p.v end order by p.o)
                from jsonb_array_elements(g.v -> 'people') with ordinality p(v, o)), '[]'::jsonb))
            else g.v end
            order by g.o)
          from jsonb_array_elements(s.d -> 'groups') with ordinality g(v, o)), '[]'::jsonb))
      else s.d end as n
    from src s
  )
  select (select n from norm where norm.k = 'new') = (select n from norm where norm.k = 'cur') into v_same;
  if v_same is not true then
    return json_build_object('ok', false, 'error', '只能修改代理人與辦公室地點');
  end if;

  -- g. 完全沒有差異：不寫入，直接回目前版本
  if p_data = v_data then
    return json_build_object('ok', true, 'updatedAt', v_cur, 'changed', false);
  end if;

  -- f. 只檢查「有改動」的 deputy／officeLocation：必須是字串（null 或缺鍵視為空）且 ≤ 40 字。
  --    結構已確認相同，可依位置一一對應；沒改動的舊值原樣保留，避免舊資料卡住存檔。
  for r in
    select pn.v as nv, pc.v as cv
    from jsonb_array_elements(p_data -> 'groups') with ordinality gn(v, o)
    join jsonb_array_elements(v_data -> 'groups') with ordinality gc(v, o) on gc.o = gn.o
    cross join lateral jsonb_array_elements(case when jsonb_typeof(gn.v -> 'people') = 'array' then gn.v -> 'people' else '[]'::jsonb end) with ordinality pn(v, o)
    join lateral jsonb_array_elements(case when jsonb_typeof(gc.v -> 'people') = 'array' then gc.v -> 'people' else '[]'::jsonb end) with ordinality pc(v, o) on pc.o = pn.o
    where jsonb_typeof(pn.v) = 'object'
  loop
    foreach k in array array['deputy', 'officeLocation'] loop
      if (r.nv -> k) is distinct from (r.cv -> k) then
        v_type := coalesce(jsonb_typeof(r.nv -> k), 'null');  -- 缺鍵 → 'null'
        if v_type not in ('string', 'null') then
          return json_build_object('ok', false, 'error',
            case k when 'deputy' then '代理人格式不正確' else '辦公室地點格式不正確' end);
        end if;
        if v_type = 'string' and char_length(r.nv ->> k) > 40 then
          return json_build_object('ok', false, 'error',
            case k when 'deputy' then '代理人最多 40 字' else '辦公室地點最多 40 字' end);
        end if;
      end if;
    end loop;
  end loop;

  -- h. 寫入（updated_by 記呼叫者姓名）
  update public.admin_org_chart
     set data = p_data, updated_at = now(), updated_by = v_me
   where id = 1
  returning updated_at into v_at;

  return json_build_object('ok', true, 'updatedAt', v_at, 'changed', true);
end;
$function$;

-- i. 前端（anon／authenticated）可呼叫；權限在函式內用 token 判斷
revoke execute on function public.admin_org_biz_save_proxy_office(text, jsonb, timestamptz) from public;
grant execute on function public.admin_org_biz_save_proxy_office(text, jsonb, timestamptz) to anon, authenticated;

commit;

-- 套用後讓 PostgREST 重新讀取函式清單（避免前端出現「尚未套用」）
notify pgrst, 'reload schema';
