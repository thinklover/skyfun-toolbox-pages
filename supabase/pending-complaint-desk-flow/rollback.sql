-- 回滾 pending-complaint-desk-flow：把 complaint_desk_list／complaint_desk_save 改回 pending-complaint-desk-store 的原版。
-- 案件 JSON 裡新增的欄位（createdBy、replies、blocker…）不會被刪，原版前台會忽略它們。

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
      select json_agg(c.data order by c.updated_at desc)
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
  select * into v_old from public.complaint_desk_cases where id = v_id;
  if found and not public.complaint_desk_can_see(v_scope, v_old.data ->> 'office', v_old.created_by_name) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '你沒有這個處所案件的編輯權限');
  end if;
  insert into public.complaint_desk_cases as c (id, data, created_by_name, updated_by_name)
  values (v_id, p_case, v_me, v_me)
  on conflict (id) do update
    set data = excluded.data,
        updated_by_name = excluded.updated_by_name,
        updated_at = now();
  return json_build_object('ok', true);
end;
$function$;

revoke all on function public.complaint_desk_list(text) from public;
revoke all on function public.complaint_desk_save(text, jsonb) from public;
grant execute on function public.complaint_desk_list(text) to anon, authenticated;
grant execute on function public.complaint_desk_save(text, jsonb) to anon, authenticated;
