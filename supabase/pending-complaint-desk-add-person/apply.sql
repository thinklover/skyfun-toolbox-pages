-- 客訴後台：從工具箱帳號搜尋並新增到「誰可以看哪些處所的案件」（待核准，尚未套用）
-- 新增 2 個函式。不改 toolbox_accounts，不刪除登入帳號或客訴案件。
-- 專案：xpbownhiedurytlyqszu
-- 依賴：complaint_desk_viewers、complaint_desk_hidden_people、complaint_desk_office_canon、
--       complaint_desk_offices、toolbox_accounts、toolbox_check_admin。

-- 搜尋在職帳號（姓名／職稱／單位），供後台「＋新增人員」選人
create or replace function public.complaint_desk_admin_search_accounts(p_secret text, p_query text)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_q text := left(trim(coalesce(p_query, '')), 40);
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_q = '' then
    return json_build_object('ok', true, 'accounts', '[]'::json);
  end if;
  v_q := replace(replace(replace(v_q, chr(92), chr(92)||chr(92)), '%', chr(92)||'%'), '_', chr(92)||'_');
  return json_build_object('ok', true,
    'accounts', coalesce((select json_agg(json_build_object(
        'name', x.n,
        'jobTitle', x.t,
        'team', x.tm,
        'onList', x.on_list,
        'hidden', x.is_hidden
      ) order by x.tm, x.n) from (
      select *
      from (
        select distinct on (trim(coalesce(nullif(a.name, ''), a.username)))
          trim(coalesce(nullif(a.name, ''), a.username)) as n,
          trim(coalesce(a.job_title, '')) as t,
          trim(coalesce(a.team, '')) as tm,
          exists (
            select 1 from public.complaint_desk_viewers v
            where v.name = trim(coalesce(nullif(a.name, ''), a.username))
          ) as on_list,
          exists (
            select 1 from public.complaint_desk_hidden_people h
            where h.name = trim(coalesce(nullif(a.name, ''), a.username))
          ) as is_hidden
        from public.toolbox_accounts a
        where a.status = 'active'
          and (
            trim(coalesce(nullif(a.name, ''), a.username)) ilike '%' || v_q || '%' escape E'\\' 
            or trim(coalesce(a.job_title, '')) ilike '%' || v_q || '%' escape E'\\' 
            or trim(coalesce(a.team, '')) ilike '%' || v_q || '%' escape E'\\' 
          )
        order by trim(coalesce(nullif(a.name, ''), a.username)), a.id
      ) y
      order by y.tm, y.n
      limit 30
    ) x), '[]'::json));
end;
$function$;

-- 新增到名單並指定可看範圍；若在已刪除名單，先拿掉再依這次勾選寫入（不沿用刪除前的舊範圍）
create or replace function public.complaint_desk_admin_add_person(p_secret text, p_name text, p_all boolean, p_offices text[])
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_offs text[];
  v_hidden_n int := 0;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_name = '' or char_length(v_name) > 40 then
    return json_build_object('ok', false, 'error', '請選擇同仁');
  end if;
  if not exists (
    select 1 from public.toolbox_accounts a
    where trim(coalesce(nullif(a.name, ''), a.username)) = v_name
  ) then
    return json_build_object('ok', false, 'error', '找不到這位同仁的工具箱帳號：' || v_name);
  end if;

  delete from public.complaint_desk_hidden_people where name = v_name;
  get diagnostics v_hidden_n = row_count;

  select coalesce(array_agg(distinct public.complaint_desk_office_canon(o)), '{}')
    into v_offs
  from unnest(coalesce(p_offices, '{}')) as o
  where public.complaint_desk_office_canon(o) = any (public.complaint_desk_offices());

  insert into public.complaint_desk_viewers as v (name, all_offices, offices, updated_by)
  values (v_name, coalesce(p_all, false), v_offs, '後台新增')
  on conflict (name) do update
    set all_offices = excluded.all_offices,
        offices = excluded.offices,
        updated_by = '後台新增',
        updated_at = now();

  return json_build_object('ok', true, 'restoredFromHidden', v_hidden_n > 0);
end;
$function$;

revoke all on function public.complaint_desk_admin_search_accounts(text, text) from public;
revoke all on function public.complaint_desk_admin_add_person(text, text, boolean, text[]) from public;
grant execute on function public.complaint_desk_admin_search_accounts(text, text) to anon, authenticated;
grant execute on function public.complaint_desk_admin_add_person(text, text, boolean, text[]) to anon, authenticated;
