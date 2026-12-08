-- 還原 fin_report_list_for_finance 為套用前版本（2026-12-08 從共用資料庫讀出），並移除新函式
create or replace function public.fin_report_list_for_finance(p_token text, p_limit integer default 100)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_lim int := greatest(1, least(coalesce(p_limit, 100), 300));
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.fin_report_is_finance(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務部／行政／總經理室可查看');
  end if;
  return json_build_object(
    'ok', true,
    'rows', coalesce((
      select json_agg(public.fin_report_row_json(r) order by r.created_at desc, r.id desc)
      from (
        select * from public.fin_reports
        order by created_at desc, id desc
        limit v_lim
      ) r
    ), '[]'::json)
  );
end;
$$;

drop function if exists public.fin_report_proxy_names(uuid);
drop function if exists public.fin_report_can_view_all(uuid);
notify pgrst, 'reload schema';
