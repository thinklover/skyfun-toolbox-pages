-- 草稿，未執行（T-126 財會專區：紀錄每次退件與補件時間）
-- 為倢 12/30「財會專區新增紀錄每次退件跟補件時間」
--
-- 只「新增」物件，不改任何既有函式、資料表欄位、狀態、權限或回傳格式：
--   1. 資料表 public.fin_report_history（歷程；RLS 開啟、anon/authenticated/public 不可直接存取）
--   2. 觸發器函式 public.fin_report_history_capture() + 兩個 AFTER trigger 掛在 public.fin_reports
--      （涵蓋前台、後台、舊補件路徑 originSerial、獨立 Worker 直接 PATCH payload）
--   3. 內部函式 public.fin_report_history_rows(bigint)（不開放執行）
--   4. 讀取 RPC：public.fin_report_history_list(p_token, p_id)    前台（工具箱登入 token）
--               public.fin_report_bo_history_list(p_token, p_id) 財會後台（fin_report_bo_gate_view，含唯讀後台人員）
-- 不 update／delete 任何既有案件列；可重複執行。
-- 回填舊資料請另外看 backfill.sql（選用，不在本檔必要流程內）。

begin;

-- ------------------------------------------------------------------
-- 1. 歷程表
-- ------------------------------------------------------------------
create table if not exists public.fin_report_history (
  id          bigserial primary key,
  -- 刪除案件時歷程一併刪除（與案件附件 fin_report_files 的處理一致；重複件刪除另有 fin_report_dup_delete_log 快照）
  report_id   bigint not null references public.fin_reports(id) on delete cascade,
  kind        text not null check (kind in ('submit', 'reject', 'resubmit', 'edit', 'processing', 'close', 'reset', 'status')),
  at          timestamptz not null default now(),
  -- null＝資料庫沒有記錄這次的操作人（畫面顯示「未記錄」）；不沿用舊的 handled_by／rejected_by
  actor       text,
  reason      text not null default '',   -- 退件原因（kind='reject'）
  note        text not null default '',   -- 補件說明、通過備註、退回待處理說明等（截斷 300 字）
  from_status text not null default '',
  to_status   text not null default '',
  source      text not null default 'trigger' check (source in ('trigger', 'backfill')),
  legacy_key  text unique,                -- 只有回填（backfill.sql）會填，用來去重
  created_at  timestamptz not null default now()
);

create index if not exists fin_report_history_report_idx
  on public.fin_report_history (report_id, at, id);

alter table public.fin_report_history enable row level security;
-- 不建任何 policy：只有 security definer 函式（owner）可讀寫
revoke all on table public.fin_report_history from public, anon, authenticated;
revoke all on sequence public.fin_report_history_id_seq from public, anon, authenticated;

comment on table public.fin_report_history is
  'T-126 財會案件歷程（送出／退件／補件／修改／處理中／結案／退回待處理）。由 trigger 寫入；不存 payload 與案件內容。';

-- ------------------------------------------------------------------
-- 2. 觸發器
-- ------------------------------------------------------------------
create or replace function public.fin_report_history_capture()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_old_st text;
  v_new_st text;
  v_kind   text;
  v_actor  text;
  v_reason text := '';
  v_note   text := '';
  v_at     timestamptz := now();
  v_last_new jsonb;
  v_last_old jsonb;
  v_reset_new jsonb;
  v_reset_old jsonb;
  v_origin text;
  v_link   bigint;
begin
  -- 取捨：歷程只是紀錄，任何錯誤（例如 payload 格式怪、未預期的資料）都只略過這一筆歷程並 raise warning，
  -- 絕不讓原本的送件／退件／補件／結案失敗。代價是極端情況下會漏記一筆（可從 Postgres log 的 warning 查到）。
  begin
    v_new_st := coalesce(nullif(btrim(coalesce(new.status, '')), ''), 'submitted');

    if tg_op = 'INSERT' then
      -- ->> 對非 object 會回 null，不會 raise
      v_origin := btrim(coalesce(new.payload->>'originSerial', ''));
      insert into public.fin_report_history (report_id, kind, at, actor, note, to_status)
      values (
        new.id, 'submit', coalesce(new.created_at, now()),
        left(nullif(btrim(coalesce(nullif(btrim(coalesce(new.user_name, '')), ''), new.full_name, '')), ''), 80),
        case when v_origin ~ '^[0-9]{1,18}$' then '舊補件表單（原退件單 #' || v_origin || '）' else '' end,
        v_new_st
      );
      return null;
    end if;

    v_old_st := coalesce(nullif(btrim(coalesce(old.status, '')), ''), 'submitted');

    -- editHistory 只比「最後一筆」：既有函式／Worker 都只保留最後 10 筆，比長度不可靠
    if jsonb_typeof(new.payload->'editHistory') = 'array' then
      v_last_new := new.payload->'editHistory'->-1;
    end if;
    if jsonb_typeof(old.payload->'editHistory') = 'array' then
      v_last_old := old.payload->'editHistory'->-1;
    end if;
    if jsonb_typeof(v_last_new) is distinct from 'object' or v_last_new is not distinct from v_last_old then
      v_last_new := null;  -- 這次沒有新增編修紀錄
    end if;

    if v_new_st = 'rejected' and (v_old_st <> 'rejected' or old.rejected_at is distinct from new.rejected_at) then
      -- 退件：fin_report_admin_reject／bo_reject／finance_reject 都在同一個 update 寫 rejected_at／rejected_by／reject_reason
      v_kind   := 'reject';
      v_actor  := nullif(btrim(coalesce(new.rejected_by, '')), '');
      v_reason := left(coalesce(new.reject_reason, ''), 1000);
      v_at     := coalesce(new.rejected_at, now());

    elsif v_old_st = 'rejected' and v_new_st = 'resubmitted' then
      v_kind := 'resubmit';
      if v_last_new is not null and coalesce(v_last_new->>'kind', '') = '' then
        -- fin_report_resubmit_edit：同一個 update 追加 editHistory {at, by, note, rejectedAt, rejectReason...}
        v_actor := nullif(btrim(coalesce(v_last_new->>'by', '')), '');
        v_note  := left(btrim(coalesce(v_last_new->>'note', '')), 300);
      else
        -- fin_report_submit 舊補件路徑：同一交易先 insert 新單（payload.originSerial＝本單），
        -- 再以「user_id＝送件人本人」條件把本單改成 resubmitted → 操作人就是新單的填寫人
        select r.id, nullif(btrim(coalesce(nullif(btrim(coalesce(r.user_name, '')), ''), r.full_name, '')), '')
          into v_link, v_actor
          from public.fin_reports r
         where r.id <> new.id
           and r.payload->>'originSerial' = new.id::text
           and r.user_id is not distinct from new.user_id
         order by r.id desc
         limit 1;
        if v_link is not null then
          v_note := '以舊補件表單補件（新單 #' || v_link || '）';
        else
          v_actor := null;
          v_note  := '狀態改為已補件（來源不明）';
        end if;
      end if;

    elsif v_new_st = 'processing' and v_old_st <> 'processing' then
      -- 現行 set_status 不存「開始處理」的操作人 → 明確記為未記錄，不沿用 handled_by
      v_kind  := 'processing';
      v_actor := null;

    elsif v_new_st = 'closed' and v_old_st <> 'closed' then
      v_kind := 'close';
      -- 結案時 set_status 會在同一 update 寫 handled_at／handled_by／review_note；沒有一起更新就不採用（避免錯記）
      if new.handled_at is distinct from old.handled_at then
        v_actor := nullif(btrim(coalesce(new.handled_by, '')), '');
        v_note  := left(btrim(coalesce(new.review_note, '')), 300);
      end if;

    elsif v_new_st = 'submitted' and v_old_st <> 'submitted' then
      -- 退回待處理：fin_report_bo_set_status 同一 update 追加 payload.statusResetLog {at, from, by, note}
      v_kind := 'reset';
      if jsonb_typeof(new.payload->'statusResetLog') = 'array' then
        v_reset_new := new.payload->'statusResetLog'->-1;
      end if;
      if jsonb_typeof(old.payload->'statusResetLog') = 'array' then
        v_reset_old := old.payload->'statusResetLog'->-1;
      end if;
      if jsonb_typeof(v_reset_new) = 'object' and v_reset_new is distinct from v_reset_old then
        v_actor := nullif(btrim(coalesce(v_reset_new->>'by', '')), '');
        v_note  := left(btrim(coalesce(v_reset_new->>'note', '')), 300);
      end if;

    elsif v_new_st is distinct from v_old_st then
      -- 其他未預期的狀態變更：只記狀態，不猜操作人
      v_kind := 'status';

    elsif v_last_new is not null and coalesce(v_last_new->>'kind', '') = 'pending-edit' then
      -- 獨立 Worker /pending-edit/save：狀態不變、追加 editHistory kind='pending-edit' → 「修改案件」，不算補件
      v_kind  := 'edit';
      v_actor := nullif(btrim(coalesce(v_last_new->>'by', '')), '');
      v_note  := left(btrim(coalesce(v_last_new->>'note', '')), 300);

    else
      return null;  -- line_error、附件、緊急聯絡人等無關更新：不寫歷程
    end if;

    insert into public.fin_report_history (report_id, kind, at, actor, reason, note, from_status, to_status)
    values (new.id, v_kind, v_at, left(v_actor, 80), coalesce(v_reason, ''), coalesce(v_note, ''), v_old_st, v_new_st);
  exception when others then
    raise warning 'T-126 fin_report_history_capture 略過 #%（%）：%', new.id, tg_op, sqlerrm;
  end;
  return null;
end;
$function$;

revoke all on function public.fin_report_history_capture() from public, anon, authenticated;

drop trigger if exists fin_report_history_ins on public.fin_reports;
create trigger fin_report_history_ins
  after insert on public.fin_reports
  for each row execute function public.fin_report_history_capture();

-- WHEN 先過濾：line_error／line_recipients／附件／緊急聯絡人等更新完全不進觸發器函式（-> 不會 raise）
drop trigger if exists fin_report_history_upd on public.fin_reports;
create trigger fin_report_history_upd
  after update on public.fin_reports
  for each row
  when (
    old.status is distinct from new.status
    or old.rejected_at is distinct from new.rejected_at
    or (old.payload->'editHistory') is distinct from (new.payload->'editHistory')
    or (old.payload->'statusResetLog') is distinct from (new.payload->'statusResetLog')
  )
  execute function public.fin_report_history_capture();

-- ------------------------------------------------------------------
-- 3. 內部：組歷程 JSON（第幾次退件／補件在讀取時依時間計算）
-- ------------------------------------------------------------------
create or replace function public.fin_report_history_rows(p_id bigint)
returns json
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(json_agg(json_build_object(
           'kind', h.kind,
           'seq', h.seq,
           'at', h.at,
           'actor', h.actor,
           'reason', h.reason,
           'note', h.note,
           'fromStatus', h.from_status,
           'toStatus', h.to_status,
           'legacy', h.source = 'backfill'
         ) order by h.at, h.id), '[]'::json)
    from (
      select x.*,
             case when x.kind in ('reject', 'resubmit')
                  then row_number() over (partition by x.kind order by x.at, x.id) end as seq
        from public.fin_report_history x
       where x.report_id = p_id
    ) h;
$function$;

revoke all on function public.fin_report_history_rows(bigint) from public, anon, authenticated;

-- ------------------------------------------------------------------
-- 4a. 前台 RPC：可見範圍「完全沿用」既有 RPC
--     本人用同一個 token 呼叫 fin_report_mine 或 fin_report_list_for_finance 看得到的案件才回歷程，
--     所以不會比現在更寬。客服唯讀帳號（fin_report_cs_readonly_user）一律不提供；排除名單一律不提供。
-- ------------------------------------------------------------------
create or replace function public.fin_report_history_list(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_res json;
  v_ok  boolean := false;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'code', 'login', 'error', '請先登入工具箱');
  end if;
  if public.fin_report_cs_finance_denied(v_uid) then
    return json_build_object('ok', false, 'code', 'forbidden', 'error', '此帳號不能查看財會專區案件');
  end if;
  if public.fin_report_cs_readonly_user(v_uid) then
    return json_build_object('ok', false, 'code', 'forbidden', 'error', '唯讀帳號不提供案件歷程');
  end if;
  if p_id is null or p_id <= 0 or not exists (select 1 from public.fin_reports where id = p_id) then
    return json_build_object('ok', false, 'code', 'not_found', 'error', '找不到此案件，或你沒有查看權限');
  end if;

  v_res := public.fin_report_mine(p_token);
  if coalesce((v_res->>'ok')::boolean, false) and json_typeof(v_res->'rows') = 'array' then
    v_ok := exists (select 1 from json_array_elements(v_res->'rows') e where e->>'id' = p_id::text);
  end if;
  if not v_ok then
    -- 函式內部會自行限制筆數（一般 300、互看者 1000）並檢查財務／組長身分
    v_res := public.fin_report_list_for_finance(p_token, 1000);
    if coalesce((v_res->>'ok')::boolean, false) and json_typeof(v_res->'rows') = 'array' then
      v_ok := exists (select 1 from json_array_elements(v_res->'rows') e where e->>'id' = p_id::text);
    end if;
  end if;
  if not v_ok then
    return json_build_object('ok', false, 'code', 'not_found', 'error', '找不到此案件，或你沒有查看權限');
  end if;

  return json_build_object('ok', true, 'id', p_id, 'rows', public.fin_report_history_rows(p_id));
end;
$function$;

revoke all on function public.fin_report_history_list(text, bigint) from public;
grant execute on function public.fin_report_history_list(text, bigint) to anon, authenticated;

-- ------------------------------------------------------------------
-- 4b. 財會後台 RPC：與 fin_report_bo_list 同一道門 fin_report_bo_gate_view
--     （財務部＋簡為倢／邱奕棋／黃怡婷＋唯讀後台陳柏勳／賴言甫；排除名單擋下）。後台本來就看得到全部案件。
-- ------------------------------------------------------------------
create or replace function public.fin_report_bo_history_list(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_gate json := public.fin_report_bo_gate_view(p_token);
begin
  if not coalesce((v_gate->>'ok')::boolean, false) then
    return v_gate;
  end if;
  -- 保險：客服唯讀帳號不走後台（現行名單本來就不重疊）
  if public.fin_report_cs_readonly_user(public.admin_qa_user_id(p_token)) then
    return json_build_object('ok', false, 'code', 'forbidden', 'error', '唯讀帳號不提供案件歷程');
  end if;
  if p_id is null or p_id <= 0 or not exists (select 1 from public.fin_reports where id = p_id) then
    return json_build_object('ok', false, 'code', 'not_found', 'error', '找不到此案件');
  end if;
  return json_build_object('ok', true, 'id', p_id, 'rows', public.fin_report_history_rows(p_id));
end;
$function$;

revoke all on function public.fin_report_bo_history_list(text, bigint) from public;
grant execute on function public.fin_report_bo_history_list(text, bigint) to anon, authenticated;

commit;

notify pgrst, 'reload schema';
