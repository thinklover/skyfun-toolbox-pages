-- 客訴處理專區：流程追蹤補強（20261208 flow1）— 尚未套用，等處長說「套用」
-- Supabase 專案 xpbownhiedurytlyqszu。不新增資料表、不改 RLS／權限，只重新定義兩個既有前台函式（同名同參數）：
--   1) complaint_desk_list：每筆案件多帶資料庫記錄的 _createdBy（登錄帳號）、_updatedBy、_updatedAt，
--      讓「填單人」連舊案件也看得到（前台存回時會把 _ 開頭欄位拿掉，不會寫進案件 JSON）。
--   2) complaint_desk_save：
--      - 填單人以資料庫為準：新增時 createdBy＝登入者；更新時保留原本的 createdBy（沒有就用 created_by_name），前台改不掉。
--      - 流程紀錄（history）只能變多不能變少；主管回覆（replies）不能被刪除、每則的修改紀錄（versions）不能變少。
--        違反時回 ok=false，不寫入。
-- 前台在這份 SQL 未套用前也能用（填單人只有新案件才有，且不擋覆寫）。

create or replace function public.complaint_desk_list(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_scope jsonb := public.complaint_desk_scope(p_token);
begin
  if v_scope is null then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可查看客訴案件');
  end if;
  return json_build_object('ok', true,
    'scope', json_build_object('all', (v_scope ->> 'all')::boolean, 'offices', v_scope -> 'offices'),
    'items', coalesce((
      select json_agg(c.data || jsonb_build_object(
               '_createdBy', c.created_by_name,
               '_updatedBy', c.updated_by_name,
               '_updatedAt', to_char(c.updated_at at time zone 'Asia/Taipei', 'YYYY-MM-DD"T"HH24:MI'))
             order by c.updated_at desc)
      from public.complaint_desk_cases c
      where public.complaint_desk_can_see(v_scope, c.data ->> 'office', c.created_by_name)
    ), '[]'::json));
end;
$function$;

create or replace function public.complaint_desk_save(p_token text, p_case jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_scope jsonb := public.complaint_desk_scope(p_token);
  v_me text := v_scope ->> 'me';
  v_id text;
  v_old public.complaint_desk_cases%rowtype;
  v_case jsonb;
  v_old_reply jsonb;
  v_new_reply jsonb;
begin
  if v_me is null then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可儲存客訴案件');
  end if;
  if p_case is null or jsonb_typeof(p_case) <> 'object' or length(p_case::text) > 100000 then
    return json_build_object('ok', false, 'error', '案件資料格式不正確');
  end if;
  v_id := trim(coalesce(p_case ->> 'id', ''));
  if v_id = '' or char_length(v_id) > 80 then
    return json_build_object('ok', false, 'error', '案件編號不正確');
  end if;
  if exists (select 1 from public.complaint_desk_deleted where id = v_id) then
    return json_build_object('ok', false, 'deleted', true, 'error', '這個案件已被後台刪除');
  end if;
  -- _ 開頭是列表時附上的欄位，不存
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_case
  from jsonb_each(p_case) where left(key, 1) <> '_';

  select * into v_old from public.complaint_desk_cases where id = v_id;
  if found then
    if not public.complaint_desk_can_see(v_scope, v_old.data ->> 'office', v_old.created_by_name) then
      return json_build_object('ok', false, 'forbidden', true, 'error', '你沒有這個處所案件的編輯權限');
    end if;
    -- 流程紀錄只能變多
    if jsonb_typeof(v_old.data -> 'history') = 'array' and (
         jsonb_typeof(v_case -> 'history') is distinct from 'array'
         or jsonb_array_length(v_case -> 'history') < jsonb_array_length(v_old.data -> 'history')) then
      return json_build_object('ok', false, 'error', '流程紀錄不能刪除，請重新整理頁面後再操作');
    end if;
    -- 主管回覆不能刪、修改紀錄不能變少
    if jsonb_typeof(v_old.data -> 'replies') = 'array' then
      for v_old_reply in select value from jsonb_array_elements(v_old.data -> 'replies') loop
        select r.value into v_new_reply
        from jsonb_array_elements(case when jsonb_typeof(v_case -> 'replies') = 'array' then v_case -> 'replies' else '[]'::jsonb end) r
        where r.value ->> 'id' = v_old_reply ->> 'id'
        limit 1;
        if v_new_reply is null
           or coalesce(jsonb_array_length(case when jsonb_typeof(v_new_reply -> 'versions') = 'array' then v_new_reply -> 'versions' end), 0)
              < coalesce(jsonb_array_length(case when jsonb_typeof(v_old_reply -> 'versions') = 'array' then v_old_reply -> 'versions' end), 0) then
          return json_build_object('ok', false, 'error', '主管回覆與修改紀錄不能刪除，請重新整理頁面後再操作');
        end if;
        v_new_reply := null;
      end loop;
    end if;
    v_case := jsonb_set(v_case, '{createdBy}',
      to_jsonb(coalesce(nullif(trim(v_old.data ->> 'createdBy'), ''), v_old.created_by_name, '')));
  else
    v_case := jsonb_set(v_case, '{createdBy}', to_jsonb(v_me));
  end if;

  insert into public.complaint_desk_cases as c (id, data, created_by_name, updated_by_name)
  values (v_id, v_case, v_me, v_me)
  on conflict (id) do update
    set data = excluded.data,
        updated_by_name = excluded.updated_by_name,
        updated_at = now();
  return json_build_object('ok', true);
end;
$function$;

-- 權限比照原本（pending-complaint-desk-store）：前台登入 token 才能用，函式內自己驗證身分與可看範圍
revoke all on function public.complaint_desk_list(text) from public;
revoke all on function public.complaint_desk_save(text, jsonb) from public;
grant execute on function public.complaint_desk_list(text) to anon, authenticated;
grant execute on function public.complaint_desk_save(text, jsonb) to anon, authenticated;
