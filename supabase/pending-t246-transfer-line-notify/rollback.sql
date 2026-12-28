-- T-246 rollback：刪除新增的輔助函式，escrow_handover_transfer_cs 還原成線上現有定義（2026-12-28 只讀查詢 pg_get_functiondef，逐字一致）。
-- 可重複執行。

drop function if exists public.escrow_handover_rentmgr_roster();
drop function if exists public.escrow_handover_rentmgr_region(text);
drop function if exists public.escrow_handover_rentmgr_city(text);

CREATE OR REPLACE FUNCTION public.escrow_handover_transfer_cs(p_token text, p_cases jsonb, p_test boolean DEFAULT false)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.escrow_handover_scope(p_token);
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_test boolean := coalesce(p_test, false);
  v_el jsonb;
  v_key text;
  v_addr text;
  v_keys text[] := '{}';
  v_addrs text[] := '{}';
  v_row public.escrow_handover_checks%rowtype;
  v_rejected jsonb := '[]'::jsonb;
  v_n int;
  v_i int;
  v_cs_uids uuid[];
  v_lines text := '';
  v_msg text;
  v_push json;
  v_err text;
  v_status text;
  v_recipients int := 0;
begin
  if v_scope is null or v_uid is null then
    return json_build_object('ok', false, 'error', '只有管理員可以轉客服');
  end if;
  v_me := v_scope ->> 'me';
  if not public.escrow_handover_is_admin(v_me) then
    return json_build_object('ok', false, 'error', '只有管理員可以轉客服');
  end if;

  if p_cases is null or jsonb_typeof(p_cases) <> 'array' or jsonb_array_length(p_cases) = 0 then
    return json_build_object('ok', false, 'error', '請至少選擇一件案件');
  end if;
  if jsonb_array_length(p_cases) > 200 then
    return json_build_object('ok', false, 'error', '一次最多 200 件');
  end if;

  for v_el in select value from jsonb_array_elements(p_cases) loop
    if jsonb_typeof(v_el) = 'object' then
      v_key := trim(coalesce(v_el ->> 'caseKey', ''));
      v_addr := trim(coalesce(v_el ->> 'address', ''));
    elsif jsonb_typeof(v_el) = 'string' then
      v_key := trim(v_el #>> '{}');
      v_addr := '';
    else
      v_key := '';
    end if;
    if v_key = '' or char_length(v_key) > 300 then
      return json_build_object('ok', false, 'error', '案件資料不完整（缺 caseKey）');
    end if;
    if not (v_key = any (v_keys)) then
      v_keys := array_append(v_keys, v_key);
      v_addrs := array_append(v_addrs, left(regexp_replace(coalesce(nullif(v_addr, ''), v_key), '\s+', ' ', 'g'), 120));
    end if;
  end loop;
  v_n := array_length(v_keys, 1);

  -- 逐筆鎖定檢查（不再要求自己名下）；任一筆不符 → 整批拒絕
  for v_i in 1 .. v_n loop
    select * into v_row from public.escrow_handover_checks where case_key = v_keys[v_i] for update;
    if not found then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未轉管理員');
    elsif v_row.transferred_to_cs_at is not null then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '已轉客服');
    elsif v_row.transferred_to_admin_at is null then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未轉管理員');
    elsif not (v_row.c_group and v_row.c_apply and v_row.c_arrears and v_row.c_subsidy300 and v_row.c_no_complaint) then
      v_rejected := v_rejected || jsonb_build_object('caseKey', v_keys[v_i], 'reason', '尚未全數完成');
    end if;
  end loop;
  if jsonb_array_length(v_rejected) > 0 then
    return json_build_object('ok', false,
      'error', '有 ' || jsonb_array_length(v_rejected) || ' 件不能轉客服（尚未轉管理員、未全數完成或已轉過），整批未送出',
      'rejected', v_rejected);
  end if;

  for v_i in 1 .. least(v_n, 5) loop
    v_lines := v_lines || E'\n' || v_i || '. ' || v_addrs[v_i];
  end loop;
  if v_n > 5 then
    v_lines := v_lines || E'\n' || '…等共 ' || v_n || ' 件';
  end if;
  v_msg := '【星鴻工具箱｜代管案件移轉通知】' || E'\n'
    || '有 ' || v_n || ' 件代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。' || E'\n'
    || '移轉人：' || coalesce(v_me, '') || E'\n'
    || '案件：' || v_lines;

  if v_test then
    v_status := 'test_mode';
    v_err := '';
  else
    select array_agg(a.id) into v_cs_uids
      from public.toolbox_accounts a
     where a.team = '客服部' and a.status = 'active';
    if v_cs_uids is null then
      v_status := 'not_bound';
      v_err := '找不到客服部帳號';
    else
      begin
        v_push := public.fin_report_push_accounts(v_cs_uids, v_msg);
      exception when others then
        v_push := null;
        v_err := sqlerrm;
      end;
      v_recipients := coalesce((v_push ->> 'recipients')::int, 0);
      if v_err is null and v_recipients > 0 then
        v_status := 'sent';
        v_err := '';
      elsif v_err is null and coalesce(v_push ->> 'error', '') = '尚未綁定 LINE' then
        v_status := 'not_bound';
        v_err := '客服尚未綁定 LINE';
      else
        v_status := 'failed';
        v_err := left(coalesce(v_err, nullif(v_push ->> 'error', ''), '推播失敗'), 200);
      end if;
    end if;
  end if;

  update public.escrow_handover_checks
     set transferred_to_cs_at = now(),
         transferred_to_cs_by = v_uid,
         transferred_to_cs_by_name = coalesce(v_me, ''),
         cs_notify_status = v_status,
         cs_notify_error = coalesce(v_err, ''),
         updated_by = coalesce(v_me, ''),
         updated_at = now()
   where case_key = any (v_keys);

  return json_build_object('ok', true, 'count', v_n,
    'items', (
      select coalesce(json_agg(public.escrow_handover_item(c)), '[]'::json)
      from public.escrow_handover_checks c where c.case_key = any (v_keys)),
    'notifyStatus', v_status, 'recipients', v_recipients, 'notifyError', coalesce(v_err, ''),
    'testMode', v_test, 'messagePreview', v_msg);
end;
$function$;

-- 權限還原（與線上相同：anon／authenticated／service_role 可執行）
grant execute on function public.escrow_handover_transfer_cs(text, jsonb, boolean) to anon, authenticated, service_role;
