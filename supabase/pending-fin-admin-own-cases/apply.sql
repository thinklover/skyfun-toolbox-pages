-- 財會案件儀表板：行政（行政管理部）只看自己填的案件 + 依「行政組織與人力配置」代理人欄他代理的人的案件
-- 不變：財務部、總經理室、簡為倢／黃怡婷／邱奕棋 看全部；業務（走 fin_report_mine）不變；
--       fin_report_is_finance 及狀態變更 RPC（fin_report_finance_set_status / finance_reject）不動。
-- 代理規則：組織圖（admin_org_chart.data.groups[].people[]）每列「姓名 X、代理人 Y」＝ Y 代理 X。
--           → Y 可以看 X 的案件（單向；X 不因此看到 Y 的）。X 須「在職」，姓名以去空白後相等比對。
-- 回滾：rollback.sql

-- 看全部案件的人（比 fin_report_is_finance 窄：拿掉「行政管理部」整個部門）
create or replace function public.fin_report_can_view_all(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.status = 'active'
      and (
        regexp_replace(coalesce(a.team, ''), '\s', '', 'g') in ('財務部', '總經理室')
        or regexp_replace(coalesce(a.name, ''), '\s', '', 'g') in ('黃怡婷', '邱奕棋', '簡為倢')
      )
  );
$$;

-- 這個人代理的對象姓名（依組織圖代理人欄；單向：代理人欄 = 我 → 該列的人是我代理的對象）
create or replace function public.fin_report_proxy_names(p_uid uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct regexp_replace(p->>'name', '\s', '', 'g')), '{}'::text[])
  from public.admin_org_chart c
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.data->'groups') = 'array' then c.data->'groups' else '[]'::jsonb end
  ) g
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(g->'people') = 'array' then g->'people' else '[]'::jsonb end
  ) p
  join public.toolbox_accounts me on me.id = p_uid and me.status = 'active'
  where c.id = 1
    and btrim(coalesce(p->>'status', '')) = '在職'
    and btrim(coalesce(p->>'name', '')) <> ''
    and regexp_replace(coalesce(p->>'deputy', ''), '\s', '', 'g') <> ''
    and regexp_replace(p->>'deputy', '\s', '', 'g') = regexp_replace(coalesce(me.name, ''), '\s', '', 'g');
$$;

revoke all on function public.fin_report_can_view_all(uuid) from public, anon, authenticated;
revoke all on function public.fin_report_proxy_names(uuid) from public, anon, authenticated;

-- 前台案件清單：財務可視者先過原本的 fin_report_is_finance；不是「看全部」的人只回自己＋代理對象的案件
create or replace function public.fin_report_list_for_finance(p_token text, p_limit integer default 100)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_lim int := greatest(1, least(coalesce(p_limit, 100), 300));
  v_all boolean;
  v_names text[];
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.fin_report_is_finance(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務部／行政／總經理室可查看');
  end if;
  v_all := public.fin_report_can_view_all(v_uid);
  v_names := case when v_all then '{}'::text[] else public.fin_report_proxy_names(v_uid) end;
  return json_build_object(
    'ok', true,
    'scope', case when v_all then 'all' else 'own' end,
    'rows', coalesce((
      select json_agg(
        case
          when v_all or r.user_id = v_uid then public.fin_report_row_json(r)
          else (public.fin_report_row_json(r)::jsonb || jsonb_build_object('viaProxy', true))::json
        end
        order by r.created_at desc, r.id desc
      )
      from (
        select x.* from public.fin_reports x
        where v_all
           or x.user_id = v_uid
           or x.user_id in (
                select a.id from public.toolbox_accounts a
                where regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_names)
              )
        order by x.created_at desc, x.id desc
        limit v_lim
      ) r
    ), '[]'::json)
  );
end;
$$;

notify pgrst, 'reload schema';
