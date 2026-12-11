-- 回滾 supabase/pending-office-invoice-client-20261211/apply.sql（可重複執行）
-- fin_report_mine 還原為 pending-fin-stop-pause-20261211/apply.sql 第 2 段（一字不改）；不動資料。

begin;

CREATE OR REPLACE FUNCTION public.fin_report_mine(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_names text[];
  v_members text[];
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_names := public.fin_report_proxy_names(v_uid);
  v_members := public.fin_report_leader_members(v_uid);
  return json_build_object(
    'ok', true,
    'rows', coalesce((
      select json_agg(j.obj order by j.created_at desc, j.id desc)
      from (
        select
          r.created_at,
          r.id,
          case
            when r.user_id = v_uid then b.obj
            else (b.obj::jsonb
                  || jsonb_build_object('userName', coalesce(nullif(r.user_name, ''), nullif(r.full_name, ''), ''))
                  || case when r.is_proxy then jsonb_build_object('viaProxy', true)
                          when r.is_member then jsonb_build_object('viaMember', true)
                          else jsonb_build_object('viaArea', true) end
                 )::json
          end as obj
        from (
          select x.*,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_names)
                 ) as is_proxy,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_members)
                 ) as is_member
          from public.fin_reports x
          where public.fin_report_in_scope(v_uid, x)
          order by x.created_at desc, x.id desc
          limit 80
        ) r
        cross join lateral (
          select json_build_object(
            'id', r.id,
            'createdAt', r.created_at,
            'issueType', r.issue_type,
            'status', coalesce(nullif(r.status, ''), 'submitted'),
            'rejectReason', coalesce(r.reject_reason, ''),
            'reviewNote', coalesce(r.review_note, ''),
            'handledAt', r.handled_at,
            'rejectedAt', case when coalesce(nullif(r.status, ''), 'submitted') = 'rejected' then r.rejected_at else null end,
            'rejectedBy', case when coalesce(nullif(r.status, ''), 'submitted') = 'rejected' then coalesce(r.rejected_by, '') else '' end,
            'address', coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''),
            'item', coalesce(
              nullif(r.payload->>'pkgItem', ''),
              nullif(r.payload->>'payItem', ''),
              nullif(r.payload->>'collectItem', ''),
              nullif(r.payload->>'suppItem', ''),
              nullif(r.payload->>'genItem', ''),
              nullif(r.payload->>'officeItem', ''),
              ''
            ),
            'financeFiles', case when coalesce(nullif(r.status, ''), 'submitted') = 'closed'
                                 then public.fin_report_finance_files_json(r.id) else '[]'::json end,
            -- 12/11 處長「財會專區止付新增暫停止付選項」：暫停止付記在 payload（status 不變）；->> 比對字串，不會因奇怪資料 raise
            'stopPaused', coalesce(r.payload->>'stopPaused', '') = 'true',
            'stopPausedAt', case when coalesce(r.payload->>'stopPaused', '') = 'true' then nullif(r.payload->>'stopPausedAt', '') else null end,
            'stopPausedBy', case when coalesce(r.payload->>'stopPaused', '') = 'true' then coalesce(r.payload->>'stopPausedBy', '') else '' end,
            'stopPauseReason', case when coalesce(r.payload->>'stopPaused', '') = 'true' then coalesce(r.payload->>'stopPauseReason', '') else '' end
          ) as obj
        ) b
      ) j
    ), '[]'::json)
  );
end;
$function$
;

commit;

notify pgrst, 'reload schema';
