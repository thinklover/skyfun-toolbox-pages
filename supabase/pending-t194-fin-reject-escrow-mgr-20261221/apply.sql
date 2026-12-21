-- T-194 財會專區退件：通知「填寫人」＋「案件代管人員的主管（處長）」（2026-12-21，為倢）
-- 為倢：「退件要通知處長跟填寫人都要 然後用案件的代管人員去判斷 看他主管是誰就通知誰」
--
-- 以 2026-12-21 線上定義（/workspace/t194-src/*.sql，rollback.sql 內逐字保存）為底：
--   1) fin_report_reject_notify(fin_reports, uuid)：
--      (a) 填寫人：原邏輯不變（user_id → 在職帳號；user_id 為 null 才用 full_name／user_name 去空白比對）。
--      (b) 主管：改以 payload 的「案件代管人員」查其在職帳號所屬部門（21 營業處＋租賃管理部），再找該部門在職主管；
--          不再用填寫人的行政人力明細表或 fin_reports.office 推測營業處。
--      找主管失敗／缺代管人員／主管未綁 LINE 都不報錯，填寫人照常通知；回傳 JSON 另記 escrowStaff、managerOffices、
--      managerNames、managerNotified、fillerNotified、managerNote。
--   2) fin_report_bo_reject／fin_report_finance_reject／fin_report_admin_reject：
--      新增選填第 4 參數 p_escrow_staff text default null（舊 3 參數呼叫仍相容）；有值時寫入 payload.escrowStaff 再通知。
-- fin_report_office_manager_ids、fin_report_push_accounts 不改。
-- 單一交易、可重複執行。

begin;

-- ---------------------------------------------------------------------------
-- 1) 退件通知
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_reject_notify(p_row public.fin_reports, p_actor_uid uuid default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_owner_ids uuid[];
  v_fallback text[];
  v_uids uuid[] := '{}'::uuid[];
  -- 代管人員所屬部門的有效範圍：21 個營業處＋租賃管理部
  v_valid_offices constant text[] := array[
    '北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '桃一處', '竹一處', '宜一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '嘉一處',
    '南一處', '南二處', '高一處', '高二處', '租賃管理部'
  ]::text[];
  v_payload jsonb;
  v_escrow_staff text := '';
  v_escrow_show text := '';
  v_offices text[] := '{}'::text[];
  v_mgr_ids uuid[] := '{}'::uuid[];
  v_mgr_names text[] := '{}'::text[];
  v_bound uuid[] := '{}'::uuid[];
  v_mgr_in uuid[] := '{}'::uuid[];
  v_mgr_extra_bound uuid[] := '{}'::uuid[];
  v_mgr_notified boolean := false;
  v_filler_notified boolean := false;
  v_note text := '';
  v_push json;
  v_push_ok boolean := false;
  v_extra jsonb;
  v_filler text;
  v_addr text;
  v_by text;
  v_msg text;
begin
  begin
    -- (a) 填寫人：user_id 對應的在職帳號；user_id 為 null 才退而用 full_name／user_name（去空白）比對帳號姓名
    if p_row.user_id is not null then
      select array_agg(a.id)
        into v_owner_ids
      from public.toolbox_accounts a
      where a.id = p_row.user_id and a.status = 'active';
    else
      v_fallback := array_remove(array[
        regexp_replace(coalesce(p_row.full_name, ''), '\s', '', 'g'),
        regexp_replace(coalesce(p_row.user_name, ''), '\s', '', 'g')
      ], '');
      select array_agg(a.id)
        into v_owner_ids
      from public.toolbox_accounts a
      where a.status = 'active'
        and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') <> ''
        and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (coalesce(v_fallback, '{}'::text[]));
    end if;
    v_owner_ids := coalesce(v_owner_ids, '{}'::uuid[]);

    -- (b) 12/21 為倢：以「案件代管人員」判斷主管（出錯不影響填寫人通知）
    begin
      v_payload := case when jsonb_typeof(p_row.payload) = 'object' then p_row.payload else '{}'::jsonb end;
      v_escrow_staff := coalesce(
        nullif(regexp_replace(coalesce(v_payload->>'escrowStaff', ''), '[\s　]', '', 'g'), ''),
        nullif(regexp_replace(coalesce(v_payload->>'escrow_staff', ''), '[\s　]', '', 'g'), ''),
        nullif(regexp_replace(coalesce(v_payload#>>'{companyCompare,companyValues,escrowStaff}', ''), '[\s　]', '', 'g'), ''),
        nullif(regexp_replace(coalesce(v_payload#>>'{companyCompare,escrowStaff}', ''), '[\s　]', '', 'g'), ''),
        ''
      );
      v_escrow_staff := left(v_escrow_staff, 40);

      if v_escrow_staff in ('', '-', '—', '未填') then
        v_escrow_staff := '';
        v_note := '缺少案件代管人員';
      elsif v_escrow_staff in ('公司', '本公司', '星鴻', '星鴻公司') then
        v_escrow_show := v_escrow_staff;
        v_note := '代管人員為公司，無個人主管';
      else
        v_escrow_show := v_escrow_staff;
        -- 代管人員在職帳號的所屬部門（同名帳號可能有 team 空白者 → 濾掉；只留有效營業處／租賃管理部）
        select coalesce(array_agg(x.o order by array_position(v_valid_offices, x.o)), '{}'::text[])
          into v_offices
        from (
          select distinct regexp_replace(coalesce(a.team, ''), '\s', '', 'g') as o
            from public.toolbox_accounts a
           where a.status = 'active'
             and regexp_replace(coalesce(a.name, ''), '[\s　]', '', 'g') = v_escrow_staff
             and regexp_replace(coalesce(a.team, ''), '\s', '', 'g') <> ''
        ) x
        where x.o = any (v_valid_offices);

        if cardinality(v_offices) = 0 then
          v_note := '查無代管人員在職帳號或所屬部門';
        else
          select coalesce(array_agg(a.id order by a.id), '{}'::uuid[]),
                 coalesce(array_agg(coalesce(nullif(btrim(a.name), ''), a.username) order by a.id), '{}'::text[])
            into v_mgr_ids, v_mgr_names
            from public.toolbox_accounts a
           where a.status = 'active'
             and trim(coalesce(a.job_title, '')) <> '工讀生'
             and (
               trim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理')
               or trim(coalesce(a.name, '')) in ('趙韋竣', '陳佩嬋', '陳志誠')
             )
             and regexp_replace(coalesce(a.team, ''), '\s', '', 'g') = any (v_offices);
          if cardinality(v_mgr_ids) = 0 then
            v_note := '查無對應主管帳號';
          end if;
        end if;
      end if;
    exception when others then
      v_offices := '{}'::text[];
      v_mgr_ids := '{}'::uuid[];
      v_mgr_names := '{}'::text[];
      v_note := '查詢代管人員主管失敗：' || left(sqlerrm, 120);
    end;

    v_extra := jsonb_build_object(
      'escrowStaff', v_escrow_show,
      'managerOffices', to_jsonb(v_offices),
      'managerNames', to_jsonb(v_mgr_names),
      'managerNotified', false,
      'fillerNotified', false,
      'managerNote', v_note
    );

    if cardinality(v_owner_ids) = 0 and cardinality(v_mgr_ids) = 0 then
      return (jsonb_build_object('recipients', 0, 'error', '找不到填寫人帳號', 'req', null) || v_extra)::json;
    end if;
    v_uids := v_owner_ids || v_mgr_ids;

    -- 去重、排除退件操作者本人
    select array_agg(distinct u) into v_uids
    from unnest(v_uids) x(u)
    where u is not null and u is distinct from p_actor_uid;
    if v_uids is null then
      return (jsonb_build_object('recipients', 0, 'error', '沒有可通知的對象', 'req', null)
              || v_extra || jsonb_build_object('managerNote',
                   case when v_note <> '' then v_note
                        when cardinality(v_mgr_ids) > 0 then '主管即退件人本人，不另通知'
                        else '' end))::json;
    end if;

    -- 誰有綁 LINE（與 fin_report_push_accounts 條件相同）
    select coalesce(array_agg(distinct a.id), '{}'::uuid[]) into v_bound
      from public.line_bindings b
      join public.toolbox_accounts a on a.id = b.user_id
     where a.id = any (v_uids)
       and a.status = 'active'
       and coalesce(b.line_user_id, '') <> '';

    select coalesce(array_agg(u), '{}'::uuid[]) into v_mgr_in
      from unnest(v_uids) x(u) where u = any (v_mgr_ids);
    select coalesce(array_agg(u), '{}'::uuid[]) into v_mgr_extra_bound
      from unnest(v_mgr_in) x(u) where u = any (v_bound) and not (u = any (v_owner_ids));

    v_filler := coalesce(nullif(btrim(coalesce(p_row.full_name, '')), ''), nullif(btrim(coalesce(p_row.user_name, '')), ''),
                         (select coalesce(nullif(btrim(a.name), ''), a.username) from public.toolbox_accounts a where a.id = v_owner_ids[1]), '');
    v_addr := left(btrim(coalesce(p_row.payload->>'address', '')), 80);
    v_by := btrim(coalesce(p_row.rejected_by, ''));
    v_msg := '【財會專區・案件退件通知】' || E'\n'
      || '#' || p_row.id || '・' || coalesce(p_row.issue_type, '') || E'\n'
      || '地址：' || case when v_addr = '' then '（無地址）' else v_addr end || E'\n'
      || case when v_escrow_show = '' then '' else '代管人員：' || v_escrow_show || E'\n' end
      || case when cardinality(v_offices) = 0 then '' else '所屬營業處：' || array_to_string(v_offices, '、') || E'\n' end
      || '填寫人：' || v_filler || E'\n'
      || '退件原因：' || coalesce(p_row.reject_reason, '') || E'\n'
      || case when v_by = '' then '' else '退件人：' || v_by || E'\n' end
      || '退件時間：' || to_char(coalesce(p_row.rejected_at, now()) at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI') || E'\n'
      || '請至星鴻工具箱「財會專區 → 已退回」案件，直接點「修改／補件」修改後重新送出，送出後會回到財務待處理。' || E'\n'
      || case when cardinality(v_mgr_extra_bound) > 0 then '（代管人員所屬主管同步收到本通知，補件由填寫人處理即可。）' || E'\n' else '' end
      || 'https://toolbox.skyfunsystem.com/';

    v_push := public.fin_report_push_accounts(v_uids, v_msg);
    v_push_ok := coalesce(v_push->>'error', '') = '' and coalesce((v_push->>'recipients')::int, 0) > 0;

    v_mgr_notified := v_push_ok and (v_mgr_in && v_bound);
    v_filler_notified := v_push_ok and (v_uids && v_owner_ids) and (v_owner_ids && v_bound);

    if v_note = '' and cardinality(v_mgr_ids) > 0 then
      if cardinality(v_mgr_in) = 0 then
        v_note := '主管即退件人本人，不另通知';
      elsif not (v_mgr_in && v_bound) then
        v_note := '主管未綁定 LINE（' || array_to_string(v_mgr_names, '、') || '）';
      elsif not v_push_ok then
        v_note := 'LINE 推播失敗：' || coalesce(nullif(v_push->>'error', ''), '未知原因');
      elsif not exists (select 1 from unnest(v_mgr_in) x(u) where not (u = any (v_owner_ids))) then
        v_note := '主管即填寫人本人，已合併為 1 則通知';
      end if;
    end if;

    return (coalesce(v_push::jsonb, '{}'::jsonb)
            || jsonb_build_object(
                 'recipients', coalesce((v_push->>'recipients')::int, 0),
                 'error', coalesce(v_push->>'error', ''),
                 'req', v_push->'req')
            || v_extra
            || jsonb_build_object(
                 'managerNotified', v_mgr_notified,
                 'fillerNotified', v_filler_notified,
                 'managerNote', v_note))::json;
  exception when others then
    return json_build_object('recipients', 0, 'error', left(sqlerrm, 300),
      'escrowStaff', coalesce(v_escrow_show, ''), 'managerOffices', coalesce(v_offices, '{}'::text[]),
      'managerNames', coalesce(v_mgr_names, '{}'::text[]),
      'managerNotified', false, 'fillerNotified', false,
      'managerNote', coalesce(nullif(v_note, ''), '通知失敗'));
  end;
end;
$function$;

revoke all on function public.fin_report_reject_notify(public.fin_reports, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) 三個退件入口：選填 p_escrow_staff（先移除舊 3 參數簽章，避免 PostgREST 多載衝突）
-- ---------------------------------------------------------------------------
drop function if exists public.fin_report_bo_reject(text, bigint, text);
drop function if exists public.fin_report_finance_reject(text, bigint, text);
drop function if exists public.fin_report_admin_reject(text, bigint, text);

create or replace function public.fin_report_bo_reject(p_token text, p_id bigint, p_reason text, p_escrow_staff text default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_gate json := public.fin_report_bo_gate(p_token);
  v_reason text := left(trim(coalesce(p_reason, '')), 1000);
  v_escrow text := left(trim(coalesce(p_escrow_staff, '')), 40);
  v_row public.fin_reports;
  v_line json;
begin
  if not coalesce((v_gate->>'ok')::boolean, false) then
    return v_gate;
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
      rejected_by = v_gate->>'name',
      payload = case when v_escrow = '' then payload
                     else (case when jsonb_typeof(payload) = 'object' then payload else '{}'::jsonb end)
                          || jsonb_build_object('escrowStaff', v_escrow) end
  where id = p_id
  returning * into v_row;
  -- 12/21 T-194：通知填寫人＋案件代管人員的主管；失敗不影響退件
  begin
    v_line := public.fin_report_reject_notify(v_row, null);
  exception when others then
    v_line := json_build_object('recipients', 0, 'error', left(sqlerrm, 300));
  end;
  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row), 'line', v_line);
end;
$function$;

create or replace function public.fin_report_finance_reject(p_token text, p_id bigint, p_reason text, p_escrow_staff text default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_reason text := left(trim(coalesce(p_reason, '')), 1000);
  v_escrow text := left(trim(coalesce(p_escrow_staff, '')), 40);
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
      rejected_by = v_actor,
      payload = case when v_escrow = '' then payload
                     else (case when jsonb_typeof(payload) = 'object' then payload else '{}'::jsonb end)
                          || jsonb_build_object('escrowStaff', v_escrow) end
  where id = p_id
  returning * into v_row;

  -- 12/21 T-194：通知填寫人＋案件代管人員的主管（排除退件操作者本人），失敗不影響退件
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
$function$;

create or replace function public.fin_report_admin_reject(p_secret text, p_id bigint, p_reason text, p_escrow_staff text default null)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_reason text := left(trim(coalesce(p_reason, '')), 1000);
  v_escrow text := left(trim(coalesce(p_escrow_staff, '')), 40);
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
      rejected_by = '財務後台',
      payload = case when v_escrow = '' then payload
                     else (case when jsonb_typeof(payload) = 'object' then payload else '{}'::jsonb end)
                          || jsonb_build_object('escrowStaff', v_escrow) end
  where id = p_id
  returning * into v_row;
  -- 12/21 T-194：通知填寫人＋案件代管人員的主管，失敗不影響退件
  begin
    v_line := public.fin_report_reject_notify(v_row, null);
  exception when others then
    v_line := json_build_object('recipients', 0, 'error', left(sqlerrm, 300));
  end;
  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row), 'line', v_line);
end;
$function$;

-- ACL 比照原 3 參數版本：前端（anon／authenticated）可呼叫；bo 版另 revoke public
revoke all on function public.fin_report_bo_reject(text, bigint, text, text) from public, anon, authenticated;
grant execute on function public.fin_report_bo_reject(text, bigint, text, text) to anon, authenticated, service_role;
grant execute on function public.fin_report_finance_reject(text, bigint, text, text) to anon, authenticated, service_role;
grant execute on function public.fin_report_admin_reject(text, bigint, text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
