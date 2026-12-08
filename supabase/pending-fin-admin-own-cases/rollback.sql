-- 還原：套用前的原函式（2026-12-08 從共用資料庫唯讀讀出）＋移除新函式

CREATE OR REPLACE FUNCTION public.fin_report_list_for_finance(p_token text, p_limit integer DEFAULT 100)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_lim int := greatest(1, least(coalesce(p_limit, 100), 300));
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.fin_report_is_finance(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務部／行政／總經理室可查看');
  end if;
  return json_build_object(
    'ok', true,
    'rows', coalesce((
      select json_agg(public.fin_report_row_json(r) order by r.created_at desc, r.id desc)
      from (
        select * from public.fin_reports
        order by created_at desc, id desc
        limit v_lim
      ) r
    ), '[]'::json)
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.fin_report_mine(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  return json_build_object(
    'ok', true,
    'rows', coalesce((
      select json_agg(j.obj order by j.created_at desc, j.id desc)
      from (
        select
          r.created_at,
          r.id,
          json_build_object(
            'id', r.id,
            'createdAt', r.created_at,
            'issueType', r.issue_type,
            'status', coalesce(nullif(r.status, ''), 'submitted'),
            'rejectReason', coalesce(r.reject_reason, ''),
            'reviewNote', coalesce(r.review_note, ''),
            'handledAt', r.handled_at,
            'address', coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''),
            'item', coalesce(
              nullif(r.payload->>'pkgItem', ''),
              nullif(r.payload->>'payItem', ''),
              nullif(r.payload->>'collectItem', ''),
              nullif(r.payload->>'suppItem', ''),
              nullif(r.payload->>'genItem', ''),
              nullif(r.payload->>'officeItem', ''),
              ''
            )
          ) as obj
        from public.fin_reports r
        where r.user_id = v_uid
        order by r.created_at desc, r.id desc
        limit 80
      ) j
    ), '[]'::json)
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.fin_report_finance_set_status(p_token text, p_id bigint, p_status text, p_note text DEFAULT ''::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_status text := lower(trim(coalesce(p_status, '')));
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_row public.fin_reports;
  v_cur text;
  v_actor text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.fin_report_is_finance(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可操作');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_status not in ('processing', 'closed') then
    return json_build_object('ok', false, 'error', '狀態僅能設為 processing 或 closed');
  end if;

  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  v_cur := coalesce(nullif(v_row.status, ''), 'submitted');
  if v_cur = 'rejected' then
    return json_build_object('ok', false, 'error', '已退件案件請走補件流程');
  end if;
  if v_cur = 'closed' and v_status = 'processing' then
    return json_build_object('ok', false, 'error', '已結案不可改回處理中');
  end if;
  if v_status = 'processing' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法改為處理中');
  end if;
  if v_status = 'closed' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法結案');
  end if;

  v_actor := public.fin_report_finance_actor_name(v_uid);

  update public.fin_reports
  set status = v_status,
      handled_at = case when v_status = 'closed' then now() else handled_at end,
      handled_by = case when v_status = 'closed' then v_actor else handled_by end,
      review_note = case when v_status = 'closed' then v_note else review_note end
  where id = p_id
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$$;

CREATE OR REPLACE FUNCTION public.fin_report_finance_reject(p_token text, p_id bigint, p_reason text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_reason text := left(trim(coalesce(p_reason, '')), 1000);
  v_row public.fin_reports;
  v_actor text;
  v_notify_name text;
  v_addr text;
  v_msg text;
  v_line json;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.fin_report_is_finance(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可操作');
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

  v_notify_name := trim(coalesce(nullif(v_row.full_name, ''), nullif(v_row.user_name, ''), ''));
  v_addr := left(trim(coalesce(v_row.payload->>'address', '')), 80);
  v_msg := format(
    E'↩️ 財務回報已退件\n序號：#%s\n類型：%s\n地址：%s\n退件原因：%s\n請至工具箱「財會專區 → 補件與資料查詢」補件後重新送出；送出後會回到財務待處理。\nhttps://toolbox.skyfunsystem.com/',
    v_row.id,
    coalesce(v_row.issue_type, ''),
    case when v_addr = '' then '（無地址）' else v_addr end,
    v_reason
  );
  if v_notify_name <> '' then
    begin
      v_line := public.admin_points_line_push(v_notify_name, v_msg);
    exception when others then
      v_line := json_build_object('recipients', 0, 'error', sqlerrm);
    end;
  else
    v_line := json_build_object('recipients', 0, 'error', '找不到填寫人姓名');
  end if;

  return json_build_object(
    'ok', true,
    'row', public.fin_report_row_json(v_row),
    'line', v_line
  );
end;
$$;

drop function if exists public.fin_report_can_touch(uuid, public.fin_reports);
drop function if exists public.fin_report_in_scope(uuid, public.fin_reports);
drop function if exists public.fin_report_is_leader(uuid);
drop function if exists public.fin_report_case_area(public.fin_reports);
drop function if exists public.fin_report_leader_members(uuid);
drop function if exists public.fin_report_area_of_office(text);
drop function if exists public.fin_report_leader_areas(uuid);
drop function if exists public.fin_report_area_of_address(text);
drop function if exists public.fin_report_area_of_region(text);
drop function if exists public.fin_report_proxy_names(uuid);
drop function if exists public.fin_report_can_view_all(uuid);
notify pgrst, 'reload schema';
