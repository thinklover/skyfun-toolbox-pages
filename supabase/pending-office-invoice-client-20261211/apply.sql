-- 財會專區：行政「我通報的案件」商辦部客戶名稱（為倢 12/11「商辦部案件明細，若需求項目為僅開立發票，客戶的名字不會在紅框內出現，其他路徑有」）
-- 狀態：未套用。依為倢規定不改資料庫，本檔只供日後套用；可重複執行，回滾見 rollback.sql。
-- fin_report_mine 以現行全文（pending-fin-stop-pause-20261211/apply.sql 第 2 段，已套用到共用 DB）為底，
-- 只在 stopPauseReason 之後加 officeClient 一欄，其餘一字不改。create or replace 不改既有 ACL。
-- 代理人／組員／管轄地區列由 b.obj::jsonb 外包，officeClient 一併帶出。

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
            'stopPauseReason', case when coalesce(r.payload->>'stopPaused', '') = 'true' then coalesce(r.payload->>'stopPauseReason', '') else '' end,
            -- 12/11 為倢「商辦部僅開立發票，客戶名字不會在紅框內出現」：address／clientInfo 皆空的商辦部案件，退回該路徑實際填的客戶欄位
            -- 退押：refundClient → invoiceClient → invoiceBuyer；其他：invoiceClient → invoiceBuyer。只採字串／數字；->> 與 jsonb_typeof 不會 raise
            'officeClient', case
              when btrim(coalesce(r.issue_type, '')) = '商辦部'
               and nullif(btrim(coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''), E' \t\r\n　'), '') is null
              then coalesce(
                case when btrim(coalesce(r.payload->>'officeItem', ''), E' \t\r\n　') = '退押'
                      and jsonb_typeof(r.payload->'refundClient') in ('string', 'number')
                     then nullif(btrim(r.payload->>'refundClient', E' \t\r\n　'), '') end,
                case when jsonb_typeof(r.payload->'invoiceClient') in ('string', 'number')
                     then nullif(btrim(r.payload->>'invoiceClient', E' \t\r\n　'), '') end,
                case when jsonb_typeof(r.payload->'invoiceBuyer') in ('string', 'number')
                     then nullif(btrim(r.payload->>'invoiceBuyer', E' \t\r\n　'), '') end,
                '')
              else '' end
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
