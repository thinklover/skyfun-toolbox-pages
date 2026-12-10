-- 財會專區：退件 LINE 通知填寫人（＋代理人／組長），fin_report_mine 回傳退件時間／退件人
-- 處長 12/10「退件要 line 通知填寫人」；同仁回饋「金流退件可以顯示退件時間，還有 LINE 通知」
-- 狀態：未套用，待處長說「套用」。本檔可重複執行；回滾見 rollback.sql。
-- 由 db/live_*.sql（共用 DB 現行 pg_get_functiondef，唯讀取得）修改而成；除標註處外一字不改。
-- create or replace 不改既有 ACL；新函式 revoke from public, anon, authenticated（只供 DB 內部呼叫）。

begin;

-- ---------------------------------------------------------------------------
-- 1. 內部：依帳號 id 陣列發 LINE multicast（比照 admin_points_line_push，改以帳號 id 找綁定；前端不可呼叫）
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_push_accounts(p_uids uuid[], p_msg text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
  v_to text[];
  v_req bigint;
begin
  select value into v_token from public.line_settings where key = 'channel_access_token';
  if coalesce(v_token, '') = '' then
    return json_build_object('recipients', 0, 'error', 'LINE 尚未設定');
  end if;
  select array_agg(distinct b.line_user_id order by b.line_user_id) into v_to
  from public.line_bindings b
  join public.toolbox_accounts a on a.id = b.user_id
  where a.id = any (coalesce(p_uids, '{}'::uuid[]))
    and a.status = 'active'
    and coalesce(b.line_user_id, '') <> '';
  if v_to is null then
    return json_build_object('recipients', 0, 'error', '尚未綁定 LINE');
  end if;
  select net.http_post(
    url := 'https://api.line.me/v2/bot/message/multicast',
    body := jsonb_build_object('to', to_jsonb(v_to), 'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(coalesce(p_msg, ''), 4900)))),
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json')
  ) into v_req;
  return json_build_object('recipients', array_length(v_to, 1), 'error', '', 'req', v_req);
end;
$$;
revoke all on function public.fin_report_push_accounts(uuid[], text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. 內部：案件退件 LINE 通知（填寫人＋代理人＋組長，去重；排除退件操作者本人）
--    絕不 raise：任何錯誤都回 {recipients:0,error}，不影響退件主流程。前端不可呼叫。
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_reject_notify(p_row public.fin_reports, p_actor_uid uuid default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_ids uuid[];
  v_owner_names text[];
  v_fallback text[];
  v_uids uuid[] := '{}'::uuid[];
  v_add uuid[];
  v_filler text;
  v_addr text;
  v_by text;
  v_msg text;
begin
  begin
    -- (a) 填寫人：user_id 對應的在職帳號；user_id 為 null 才退而用 full_name／user_name（去空白）比對帳號姓名
    if p_row.user_id is not null then
      select array_agg(a.id), array_agg(regexp_replace(coalesce(a.name, ''), '\s', '', 'g'))
        into v_owner_ids, v_owner_names
      from public.toolbox_accounts a
      where a.id = p_row.user_id and a.status = 'active';
    else
      v_fallback := array_remove(array[
        regexp_replace(coalesce(p_row.full_name, ''), '\s', '', 'g'),
        regexp_replace(coalesce(p_row.user_name, ''), '\s', '', 'g')
      ], '');
      select array_agg(a.id), array_agg(distinct regexp_replace(coalesce(a.name, ''), '\s', '', 'g'))
        into v_owner_ids, v_owner_names
      from public.toolbox_accounts a
      where a.status = 'active'
        and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') <> ''
        and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (coalesce(v_fallback, '{}'::text[]));
    end if;
    if v_owner_ids is null or cardinality(v_owner_ids) = 0 then
      return json_build_object('recipients', 0, 'error', '找不到填寫人帳號');
    end if;
    v_uids := v_owner_ids;

    -- ===== (b) 代理人（admin_org_chart 的 deputy 配對）；如只要通知填寫人，刪除此段即可 =====
    select array_agg(distinct a.id) into v_add
    from public.toolbox_accounts a
    where a.status = 'active'
      and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') <> ''
      and exists (
        select 1 from unnest(v_owner_ids) o(id)
        where regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (public.fin_report_proxy_names(o.id))
      );
    v_uids := v_uids || coalesce(v_add, '{}'::uuid[]);
    -- ===== (b) 代理人 段落結束 =====

    -- ===== (c) 組長（admin_points_staff 在職、姓名＝填寫人者的 leader）；如只要通知填寫人，刪除此段即可 =====
    select array_agg(distinct a.id) into v_add
    from public.admin_points_staff s
    join public.toolbox_accounts a
      on regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = regexp_replace(coalesce(s.leader, ''), '\s', '', 'g')
    where s.status = '在職'
      and regexp_replace(coalesce(s.name, ''), '\s', '', 'g') = any (v_owner_names)
      and regexp_replace(coalesce(s.leader, ''), '\s', '', 'g') <> ''
      and a.status = 'active';
    v_uids := v_uids || coalesce(v_add, '{}'::uuid[]);
    -- ===== (c) 組長 段落結束 =====

    -- 去重、排除退件操作者本人
    select array_agg(distinct u) into v_uids
    from unnest(v_uids) x(u)
    where u is not null and u is distinct from p_actor_uid;
    if v_uids is null then
      return json_build_object('recipients', 0, 'error', '沒有可通知的對象');
    end if;

    v_filler := coalesce(nullif(btrim(coalesce(p_row.full_name, '')), ''), nullif(btrim(coalesce(p_row.user_name, '')), ''),
                         (select coalesce(nullif(btrim(a.name), ''), a.username) from public.toolbox_accounts a where a.id = v_owner_ids[1]), '');
    v_addr := left(btrim(coalesce(p_row.payload->>'address', '')), 80);
    v_by := btrim(coalesce(p_row.rejected_by, ''));
    v_msg := '【財會專區・案件退件通知】' || E'\n'
      || '#' || p_row.id || '・' || coalesce(p_row.issue_type, '') || E'\n'
      || '地址：' || case when v_addr = '' then '（無地址）' else v_addr end || E'\n'
      || '填寫人：' || v_filler || E'\n'
      || '退件原因：' || coalesce(p_row.reject_reason, '') || E'\n'
      || case when v_by = '' then '' else '退件人：' || v_by || E'\n' end
      || '退件時間：' || to_char(coalesce(p_row.rejected_at, now()) at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI') || E'\n'
      || '請至星鴻工具箱「財會專區 → 已退回」案件，直接點「修改／補件」修改後重新送出，送出後會回到財務待處理。' || E'\n'
      || 'https://toolbox.skyfunsystem.com/';

    return public.fin_report_push_accounts(v_uids, v_msg);
  exception when others then
    return json_build_object('recipients', 0, 'error', left(sqlerrm, 300));
  end;
end;
$$;
revoke all on function public.fin_report_reject_notify(public.fin_reports, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. fin_report_finance_reject（前台財會專區退件）：現行全文，只把舊推播段改成呼叫 fin_report_reject_notify
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fin_report_finance_reject(p_token text, p_id bigint, p_reason text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_reason text := left(trim(coalesce(p_reason, '')), 1000);
  v_row public.fin_reports;
  v_actor text;
  v_line json;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not (public.fin_report_is_finance(v_uid) or public.fin_report_is_leader(v_uid)) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可操作');
  end if;
  -- 12/10 處長：退件只限財務部與簡為倢／黃怡婷／邱奕棋（小組長、行政管理部、總經理室不可退件）
  if not public.fin_report_can_approve_reject(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務部與指定人員可退件');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_reason = '' then
    return json_build_object('ok', false, 'error', '請填財務退件原因');
  end if;

  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if not coalesce(public.fin_report_can_touch(v_uid, v_row), false) then
    return json_build_object('ok', false, 'error', '只能處理自己與代理對象的案件');
  end if;
  if coalesce(v_row.status, 'submitted') = 'rejected' then
    return json_build_object('ok', false, 'error', '此單已退件');
  end if;
  if coalesce(v_row.status, 'submitted') = 'closed' then
    return json_build_object('ok', false, 'error', '已結案不可退件');
  end if;

  v_actor := public.fin_report_finance_actor_name(v_uid);

  update public.fin_reports
  set status = 'rejected',
      reject_reason = v_reason,
      rejected_at = now(),
      rejected_by = v_actor
  where id = p_id
  returning * into v_row;

  -- 12/10 處長「退件要 line 通知填寫人」：通知填寫人＋代理人＋組長（排除退件操作者本人），失敗不影響退件
  begin
    v_line := public.fin_report_reject_notify(v_row, v_uid);
  exception when others then
    v_line := json_build_object('recipients', 0, 'error', left(sqlerrm, 300));
  end;

  return json_build_object(
    'ok', true,
    'row', public.fin_report_row_json(v_row),
    'line', v_line
  );
end;
$function$
;

-- ---------------------------------------------------------------------------
-- 4. fin_report_admin_reject（後台退件）：現行全文，update 後加通知呼叫，回傳加 line
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fin_report_admin_reject(p_secret text, p_id bigint, p_reason text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_reason text := left(trim(coalesce(p_reason, '')), 1000);
  v_row public.fin_reports;
  v_line json;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '密碼錯誤');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_reason = '' then
    return json_build_object('ok', false, 'error', '請填財務退件原因');
  end if;
  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if coalesce(v_row.status, 'submitted') = 'rejected' then
    return json_build_object('ok', false, 'error', '此單已退件');
  end if;
  update public.fin_reports
  set status = 'rejected',
      reject_reason = v_reason,
      rejected_at = now(),
      rejected_by = '財務後台'
  where id = p_id
  returning * into v_row;
  -- 12/10 處長「退件要 line 通知填寫人」：後台退件也通知填寫人＋代理人＋組長，失敗不影響退件
  begin
    v_line := public.fin_report_reject_notify(v_row, null);
  exception when others then
    v_line := json_build_object('recipients', 0, 'error', left(sqlerrm, 300));
  end;
  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row), 'line', v_line);
end;
$function$
;

-- ---------------------------------------------------------------------------
-- 5. fin_report_mine：現行全文，只在 handledAt 後加 rejectedAt／rejectedBy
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
                                 then public.fin_report_finance_files_json(r.id) else '[]'::json end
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
