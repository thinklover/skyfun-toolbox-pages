-- 草稿，未執行（T-126 選用：回填舊資料到 public.fin_report_history）
--
-- 前提：已執行 apply.sql。本檔不是必要流程，可以不跑；跑了也可用 backfill-rollback.sql 整批移除。
-- 只 insert 到 fin_report_history，不改 fin_reports 任何欄位。可重複執行（legacy_key 唯一＋on conflict do nothing）。
--
-- 舊資料只有部分，回填規則：
--   ・送出：fin_reports.created_at／user_name（填寫人）。
--   ・退件：目前的 rejected_at／rejected_by／reject_reason（只有最後一次）＋ payload.editHistory 每筆補件的
--           rejectedAt／rejectReason（那次補件回應的退件）。同一案同一退件時間只留一筆。
--           只有與目前 rejected_at 同一時間的那次知道退件人；更早的退件人「未記錄」（actor = null），不猜。
--   ・補件：payload.editHistory 沒有 kind 的項目（fin_report_resubmit_edit 寫的）at／by／note。
--   ・修改案件：editHistory kind='pending-edit'（Worker），不算補件。
--   ・退回待處理：payload.statusResetLog at／by／from／note。
--   ・結案：目前 status='closed' 的 handled_at／handled_by／review_note（只有最後一次）。
--   ・開始處理：舊資料沒有時間，無法回填。
--   ・舊補件表單（originSerial）：目前統計 legacy_linked = 0，不回填。
--   ・editHistory 只保留最後 10 筆；目前統計每案最多 6 筆，沒有被截掉的。
-- 全部標 source = 'backfill'（畫面顯示「舊資料」）。
-- 與觸發器不重複：每案以「第一筆觸發器歷程的時間」為界，之後的事件觸發器已記錄，回填一律略過。

begin;

create or replace function pg_temp.t126_ts(p text)
returns timestamptz
language plpgsql
as $f$
begin
  if p is null or btrim(p) = '' then
    return null;
  end if;
  return btrim(p)::timestamptz;
exception when others then
  return null;  -- 格式怪的時間就略過該筆
end;
$f$;

create or replace function pg_temp.t126_key(p timestamptz)
returns text
language sql
as $f$ select to_char(p at time zone 'UTC', 'YYYYMMDDHH24MISSUS') $f$;

create temp table t126_cut on commit drop as
  select report_id, min(at) as cut
    from public.fin_report_history
   where source = 'trigger'
   group by report_id;

create temp table t126_eh on commit drop as
  select r.id as report_id,
         r.rejected_at as cur_rejected_at,
         r.rejected_by as cur_rejected_by,
         coalesce(e.v->>'kind', '') as kind,
         pg_temp.t126_ts(e.v->>'at') as at,
         pg_temp.t126_ts(e.v->>'rejectedAt') as rejected_at,
         e.v
    from public.fin_reports r
   cross join lateral jsonb_array_elements(
           case when jsonb_typeof(r.payload->'editHistory') = 'array' then r.payload->'editHistory' else '[]'::jsonb end
         ) as e(v)
   where jsonb_typeof(e.v) = 'object';

-- 1. 送出
insert into public.fin_report_history (report_id, kind, at, actor, note, to_status, source, legacy_key)
select r.id, 'submit', r.created_at,
       left(nullif(btrim(coalesce(nullif(btrim(coalesce(r.user_name, '')), ''), r.full_name, '')), ''), 80),
       case when btrim(coalesce(r.payload->>'originSerial', '')) ~ '^[0-9]{1,18}$'
            then '舊補件表單（原退件單 #' || btrim(r.payload->>'originSerial') || '）' else '' end,
       'submitted', 'backfill', 'submit:' || r.id
  from public.fin_reports r
  left join t126_cut c on c.report_id = r.id
 where (c.cut is null or r.created_at < c.cut)
   and not exists (select 1 from public.fin_report_history h where h.report_id = r.id and h.kind = 'submit')
on conflict (legacy_key) do nothing;

-- 2. 退件（目前一次＋補件紀錄裡的每一次；同案同時間去重，優先採有退件人的「目前」那筆）
insert into public.fin_report_history (report_id, kind, at, actor, reason, to_status, source, legacy_key)
select distinct on (x.report_id, x.at)
       x.report_id, 'reject', x.at, left(x.actor, 80), left(x.reason, 1000), 'rejected', 'backfill',
       'reject:' || x.report_id || ':' || pg_temp.t126_key(x.at)
  from (
    select r.id as report_id, r.rejected_at as at,
           nullif(btrim(coalesce(r.rejected_by, '')), '') as actor,
           coalesce(r.reject_reason, '') as reason, 1 as pri
      from public.fin_reports r
     where r.rejected_at is not null
    union all
    select eh.report_id, eh.rejected_at,
           case when eh.rejected_at = eh.cur_rejected_at then nullif(btrim(coalesce(eh.cur_rejected_by, '')), '') end,
           coalesce(eh.v->>'rejectReason', ''), 2
      from t126_eh eh
     where eh.kind = '' and eh.rejected_at is not null
  ) x
  left join t126_cut c on c.report_id = x.report_id
 where c.cut is null or x.at < c.cut
 order by x.report_id, x.at, x.pri
on conflict (legacy_key) do nothing;

-- 3. 補件（resubmit_edit）與修改案件（Worker pending-edit）
insert into public.fin_report_history (report_id, kind, at, actor, note, to_status, source, legacy_key)
select eh.report_id,
       case when eh.kind = 'pending-edit' then 'edit' else 'resubmit' end,
       eh.at,
       left(nullif(btrim(coalesce(eh.v->>'by', '')), ''), 80),
       left(btrim(coalesce(eh.v->>'note', '')), 300),
       case when eh.kind = 'pending-edit' then left(coalesce(eh.v->>'status', ''), 20) else 'resubmitted' end,
       'backfill',
       (case when eh.kind = 'pending-edit' then 'edit:' else 'resubmit:' end) || eh.report_id || ':' || pg_temp.t126_key(eh.at)
  from t126_eh eh
  left join t126_cut c on c.report_id = eh.report_id
 where eh.kind in ('', 'pending-edit')
   and eh.at is not null
   and (c.cut is null or eh.at < c.cut)
on conflict (legacy_key) do nothing;

-- 4. 退回待處理
insert into public.fin_report_history (report_id, kind, at, actor, note, from_status, to_status, source, legacy_key)
select s.report_id, 'reset', s.at,
       left(nullif(btrim(coalesce(s.v->>'by', '')), ''), 80),
       left(btrim(coalesce(s.v->>'note', '')), 300),
       left(coalesce(s.v->>'from', ''), 20), 'submitted', 'backfill',
       'reset:' || s.report_id || ':' || pg_temp.t126_key(s.at)
  from (
    select r.id as report_id, e.v, pg_temp.t126_ts(e.v->>'at') as at
      from public.fin_reports r
     cross join lateral jsonb_array_elements(
             case when jsonb_typeof(r.payload->'statusResetLog') = 'array' then r.payload->'statusResetLog' else '[]'::jsonb end
           ) as e(v)
     where jsonb_typeof(e.v) = 'object'
  ) s
  left join t126_cut c on c.report_id = s.report_id
 where s.at is not null
   -- statusResetLog 的時間只到秒（無條件捨去），多留 1 秒避免與觸發器已記錄的同一次重複
   and (c.cut is null or s.at < c.cut - interval '1 second')
on conflict (legacy_key) do nothing;

-- 5. 結案（只有目前一次）
insert into public.fin_report_history (report_id, kind, at, actor, note, to_status, source, legacy_key)
select r.id, 'close', r.handled_at,
       left(nullif(btrim(coalesce(r.handled_by, '')), ''), 80),
       left(btrim(coalesce(r.review_note, '')), 300),
       'closed', 'backfill', 'close:' || r.id || ':' || pg_temp.t126_key(r.handled_at)
  from public.fin_reports r
  left join t126_cut c on c.report_id = r.id
 where coalesce(nullif(r.status, ''), 'submitted') = 'closed'
   and r.handled_at is not null
   and (c.cut is null or r.handled_at < c.cut)
on conflict (legacy_key) do nothing;

commit;
