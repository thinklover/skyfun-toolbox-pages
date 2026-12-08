-- v2 回滾：還原 fin_report_in_scope 為目前已套用的版本（2026-12-08 從共用資料庫唯讀讀出）

CREATE OR REPLACE FUNCTION public.fin_report_in_scope(p_uid uuid, p_row fin_reports)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
  select (p_row.user_id is not null and p_row.user_id = p_uid)
      or (
        p_row.user_id is not null
        and exists (
          select 1 from public.toolbox_accounts o
          where o.id = p_row.user_id
            and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') = any (public.fin_report_proxy_names(p_uid))
        )
      )
      or (
        p_row.user_id is not null
        and exists (
          select 1 from public.toolbox_accounts o
          where o.id = p_row.user_id
            and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') = any (public.fin_report_leader_members(p_uid))
        )
      )
      or (
        public.fin_report_case_area(p_row) <> ''
        and public.fin_report_case_area(p_row) = any (public.fin_report_leader_areas(p_uid))
      );
$$;

notify pgrst, 'reload schema';
