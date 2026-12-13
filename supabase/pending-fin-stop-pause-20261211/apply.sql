-- 財會專區：止付通知「暫停止付」（處長 12/11「財會專區止付新增暫停止付選項」「應該是我通報的案件要直接可以選暫停，不是另外送一筆」）
-- 狀態：未套用，待處長說「套用上正式版」。本檔可重複執行；回滾見 rollback.sql。
-- 新增 fin_report_pause_stop(text, bigint, text)；fin_report_mine 以現行全文（pending-fin-reject-notify-20261210/apply.sql 第 5 段，
-- 已套用到共用 DB）為底，只在 financeFiles 之後加 stopPaused／stopPausedAt／stopPausedBy／stopPauseReason，其餘一字不改。
-- create or replace 不改 fin_report_mine 既有 ACL。fin_report_row_json 已回傳完整 payload，不需修改。

begin;

-- ---------------------------------------------------------------------------
-- 1. 新函式：填寫人本人把「待處理」的止付通知標記為暫停止付（status 不變），並 LINE 通知財務部
--    檢查順序：登入 → 案件存在 → 填寫人本人 → 類型 → 狀態 → 是否已暫停（非填寫人看不到其他資訊）
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_pause_stop(p_token text, p_id bigint, p_reason text default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  r public.fin_reports;
  v_new public.fin_reports;
  v_by text;
  -- 去頭尾空白（含換行、Tab、全形空白，與前端 trim 一致），最多 500 字
  v_reason text := left(btrim(coalesce(p_reason, ''), E' \t\r\n\u3000'), 500);
  v_now timestamptz := now();
  v_addr text;
  v_filler text;
  v_msg text;
  v_line json;
  v_line_err text := '';
  v_line_n int := 0;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  select * into r from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  -- 只認填寫人本人（user_id＝呼叫者）；user_id 為 null 的舊資料一律擋；代理人／組長／財務都不行
  if r.user_id is null or r.user_id is distinct from v_uid then
    return json_build_object('ok', false, 'error', '只有填寫人本人可以暫停止付');
  end if;
  if btrim(coalesce(r.issue_type, '')) <> '止付通知' then
    return json_build_object('ok', false, 'error', '只有止付通知可以暫停止付');
  end if;
  -- 「待處理」＝ DB status submitted 或 resubmitted（已補件・待處理）
  if coalesce(nullif(r.status, ''), 'submitted') not in ('submitted', 'resubmitted') then
    return json_build_object('ok', false, 'error', '只有待處理的止付通知可以暫停止付');
  end if;
  if coalesce(r.payload->>'stopPaused', '') = 'true' then
    return json_build_object('ok', false, 'error', '此案件已暫停止付');
  end if;

  select btrim(coalesce(nullif(btrim(coalesce(a.name, '')), ''), a.username, ''))
    into v_by
  from public.toolbox_accounts a where a.id = v_uid;
  v_by := coalesce(v_by, '');

  -- 只動 payload；status、reject_*、handled_*、line_* 都不動
  update public.fin_reports
     set payload = coalesce(payload, '{}'::jsonb) || jsonb_build_object(
           'stopPaused', true,
           'stopPausedAt', to_char(v_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'stopPausedBy', v_by,
           'stopPauseReason', v_reason
         )
   where id = p_id
  returning * into v_new;

  -- LINE 通知財務部（後台已勾選收財務回報 LINE 的綁定人）；失敗不影響已寫入的暫停標記
  begin
    v_addr := left(btrim(coalesce(r.payload->>'address', '')), 80);
    v_filler := coalesce(nullif(btrim(coalesce(r.full_name, '')), ''), nullif(btrim(coalesce(r.user_name, '')), ''), v_by);
    v_msg := '【財會止付通知｜暫停止付】' || E'\n'
      || '#' || r.id || '・止付通知' || E'\n'
      || '地址：' || case when v_addr = '' then '（無地址）' else v_addr end || E'\n'
      || '填寫人：' || v_filler || E'\n'
      || '操作人：' || v_by || E'\n'
      || '暫停時間：' || to_char(v_now at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI') || '（台北時間）' || E'\n'
      || case when v_reason = '' then '' else '暫停止付原因：' || v_reason || E'\n' end
      || '請財務部先暫停處理此筆止付，詳情請至工具箱「財會專區」查看。' || E'\n'
      || 'https://toolbox.skyfunsystem.com/';
    v_line := public.fin_report_push_finance(v_msg);
    v_line_err := coalesce(v_line->>'error', '');
    v_line_n := coalesce((v_line->>'recipients')::int, 0);
  exception when others then
    v_line_err := left(coalesce(sqlerrm, 'LINE 推播失敗'), 300);
    v_line_n := 0;
  end;

  return json_build_object(
    'ok', true,
    'row', public.fin_report_row_json(v_new),
    'line', json_build_object(
      'ok', v_line_err = '' and v_line_n > 0,
      'error', v_line_err,
      'recipients', v_line_n
    )
  );
end;
$$;
revoke all on function public.fin_report_pause_stop(text, bigint, text) from public, anon, authenticated;
grant execute on function public.fin_report_pause_stop(text, bigint, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. fin_report_mine：現行全文，只在 financeFiles 之後加暫停止付四欄
-- ---------------------------------------------------------------------------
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
