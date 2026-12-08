-- v2：商辦部案件不列入行政小組長的「管轄地區」（處長 2026-12-08 12:28）
-- 只改 fin_report_in_scope：管轄地區那一段多一個條件 issue_type <> '商辦部'。
-- 自己填的、代理對象（雙向）填的、組員填的商辦部案件仍照原本規則看得到；看全部的人不受影響。
-- 其他函式（case_area / area_of_office / can_touch / list / mine / set_status / reject）不動。
-- 狀態：未套用。rollback：rollback-v2.sql（還原到目前已套用的版本）。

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
        -- 商辦部案件（館別填單）不算小組長管轄地區（處長 12:28）；自己／代理對象／組員填的仍照上面規則
        btrim(coalesce(p_row.issue_type, '')) <> '商辦部'
        and public.fin_report_case_area(p_row) <> ''
        and public.fin_report_case_area(p_row) = any (public.fin_report_leader_areas(p_uid))
      );
$$;

notify pgrst, 'reload schema';
