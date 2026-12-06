-- 北二處＋北三處 → 新北二處：套用前檢查（唯讀，只查詢不改資料）
-- 1) 各資料表有多少筆要改；2) 哪些函式的程式碼裡寫死了北二處／北三處。

with targets(tbl, col) as (
  values
    ('admin_org_leave', 'office'),
    ('admin_lvr_audit', 'office'),
    ('admin_points_lease_due_remind_log', 'office'),
    ('biz_coverage_call', 'office'),
    ('fin_reports', 'office'),
    ('hr_reports', 'office'),
    ('object_cancel_requests', 'dept')
)
select t.tbl as "資料表", t.col as "欄位",
  case when c.column_name is null then '（資料表或欄位不存在，會略過）'
       else (xpath('/row/n/text()', query_to_xml(
         format('select count(*) as n from public.%I where %I in (''北二處'', ''北三處'')', t.tbl, t.col), false, true, '')))[1]::text
  end as "要改的筆數"
from targets t
left join information_schema.columns c
  on c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col
union all
select 'complaint_desk_cases', 'data->office',
  case when to_regclass('public.complaint_desk_cases') is null then '（資料表不存在，會略過）'
       else (xpath('/row/n/text()', query_to_xml(
         'select count(*) as n from public.complaint_desk_cases where data->>''office'' in (''北二處'', ''北三處'')', false, true, '')))[1]::text
  end
order by 1;

-- 寫死北二處／北三處的函式（套用時會自動補上「新北二處」；「可自動補」＝程式碼裡有 '北二處', '北三處' 連在一起的清單）
select f.proname as "函式",
  case when pg_get_functiondef(f.oid) like '%''北二處'', ''北三處''%' then '可自動補'
       else '請人工確認' end as "處理方式",
  case when pg_get_functiondef(f.oid) like '%新北二處%' then '已含新北二處' else '尚未含新北二處' end as "目前狀態"
from (
  select p.oid, p.proname
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind = 'f'
  offset 0
) f
where pg_get_functiondef(f.oid) like '%北二處%' or pg_get_functiondef(f.oid) like '%北三處%'
order by 1;
