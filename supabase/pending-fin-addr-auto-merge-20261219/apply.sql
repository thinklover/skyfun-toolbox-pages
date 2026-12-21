-- 財會專區：同地址自動合併與補新增類別（2026-12-19，未套用）
-- 為倢 2026-12-19 21:44 語音交代：行政端維持單筆填單，允許同地址未結案（含待處理／已補件／處理中／已退回）補新增不同案件類型，
-- 仍防同地址同類別（＋同細項）重複誤送；已結案後解除規則，可重新開新件。
-- 工具箱小幫手撰寫（Claude Code 額度用完）。
-- 共用資料庫（測試站與正式站共用），需為倢明確說「套用」才可執行。
-- 單一交易、可重複執行；create or replace 保留既有 ACL。

begin;

CREATE OR REPLACE FUNCTION public.fin_report_submit(p_token text, p_data jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_user_name text;
  v_full text := left(trim(coalesce(d->>'fullName', '')), 40);
  v_office text := left(trim(coalesce(d->>'office', '')), 40);
  v_type text := left(trim(coalesce(d->>'issueType', '')), 80);
  v_payload jsonb := coalesce(d->'payload', '{}'::jsonb);
  v_files jsonb := coalesce(d->'files', '[]'::jsonb);
  v_item jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_n int := 0;
  v_id bigint;
  v_msg text;
  v_line json;
  v_line_err text := '';
  v_line_n int := 0;
  v_cmp jsonb;
  v_field jsonb;
  v_key text;
  v_need_cmp boolean := false;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username))
    into v_user_name
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_user_name, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名，請聯絡管理員');
  end if;
  if v_full = '' then return json_build_object('ok', false, 'error', '請填姓名全名'); end if;
  if v_office = '' then return json_build_object('ok', false, 'error', '請選案件所屬處所'); end if;
  if v_type not in (
    '社宅包租金流相關(進件、解約或資料異動)',
    '社宅租金及款項處理',
    '社宅催收管理相關問題',
    '補件與資料查詢',
    '金流明細表調閱申請',
    '止付通知',
    '一般宅金流相關(進件、解約)',
    '商辦部'
  ) then
    return json_build_object('ok', false, 'error', '請選擇回報問題');
  end if;

  v_need_cmp := v_type is distinct from '商辦部';
  -- 12/16 退匯項目（代管退匯／尚未成案，不一定有公司系統案件）免查公司系統
  if v_type = '社宅租金及款項處理'
     and coalesce(v_payload->>'payItem', '') in ('取消包租/退款訂金申請', '溢繳租金/重複付款退款申請', '房東/房客匯款錯誤更正申請') then
    v_need_cmp := false;
  end if;
  if v_need_cmp then
    v_cmp := v_payload->'companyCompare';
    if v_cmp is null or jsonb_typeof(v_cmp) <> 'object' then
      return json_build_object('ok', false, 'error', '請先按「比對」核對公司系統後再送出');
    end if;
    if nullif(trim(coalesce(v_cmp->>'comparedAt', '')), '') is null then
      return json_build_object('ok', false, 'error', '比對紀錄不完整，請重新比對');
    end if;
    if coalesce((v_cmp->>'allOk')::boolean, false) is not true then
      return json_build_object('ok', false, 'error', '尚有欄位與公司系統不符，無法送出');
    end if;
    if v_cmp ? 'fields' and jsonb_typeof(v_cmp->'fields') = 'object' then
      for v_key, v_field in
        select key, value from jsonb_each(v_cmp->'fields')
      loop
        if coalesce((v_field->>'ok')::boolean, false) is true then
          continue;
        end if;
        if coalesce((v_field->>'override')::boolean, false) is not true
           or nullif(trim(coalesce(v_field->>'overrideNote', '')), '') is null then
          return json_build_object('ok', false, 'error', '不符欄位須勾選「公司系統資料有誤」並填說明');
        end if;
      end loop;
    end if;
    if coalesce((v_cmp->>'systemDataPendingFix')::boolean, false) then
      v_payload := jsonb_set(v_payload, '{systemDataPendingFix}', 'true'::jsonb, true);
    end if;
  end if;

  if jsonb_typeof(v_files) = 'array' then
    for v_item in select * from jsonb_array_elements(v_files)
    loop
      if v_n >= 20 then exit; end if;
      if nullif(trim(coalesce(v_item->>'url', '')), '') is null
         and nullif(trim(coalesce(v_item->>'path', '')), '') is null then
        continue;
      end if;
      v_clean := v_clean || jsonb_build_array(jsonb_build_object(
        'path', left(trim(coalesce(v_item->>'path', '')), 300),
        'url', left(trim(coalesce(v_item->>'url', '')), 500),
        'name', left(trim(coalesce(v_item->>'name', '附件')), 120),
        'kind', case when coalesce(v_item->>'kind', '') = 'image' then 'image' else 'file' end
      ));
      v_n := v_n + 1;
    end loop;
  end if;

  -- T-180（2026-12-19 為倢語音定案）同地址自動合併與補新增類別：
  -- 1. 同標準化地址有未結案案件（待處理／已補件／處理中／已退回）時，允許送「不同案件類型（或不同細項）」，由財會後台自動合併。
  -- 2. 若同標準化地址已有「相同案件類型且相同細項」的未結案案件，仍擋下防重複誤送（code: ADDR_DUP_TYPE）。
  -- 3. 已結案（closed）不納入防呆，解除規則可重新填單開新件；商辦部、領據照會完成、無地址與舊補件（originSerial）不擋。
  declare
    v_g_norm text := public.fin_report_addr_norm(v_payload->>'address');
    v_g_sub text := btrim(coalesce(
      nullif(v_payload->>'pkgItem', ''),
      nullif(v_payload->>'payItem', ''),
      nullif(v_payload->>'collectItem', ''),
      nullif(v_payload->>'suppItem', ''),
      nullif(v_payload->>'genItem', ''),
      nullif(v_payload->>'officeItem', ''),
      nullif(v_payload->>'stopCategory', ''),
      ''
    ));
    v_g_dup jsonb;
  begin
    if btrim(coalesce(v_type, '')) not in ('商辦部', '領據照會完成')
       and v_g_norm <> ''
       and nullif(btrim(coalesce(v_payload->>'originSerial', '')), '') is null then
      perform pg_advisory_xact_lock(hashtext('fin_addr:' || v_g_norm));
      select jsonb_agg(public.fin_report_addr_row_json(r, v_uid) order by r.created_at desc, r.id desc)
        into v_g_dup
      from public.fin_reports r
      where public.fin_report_addr_guarded(r)
        and coalesce(nullif(r.status, ''), 'submitted') in ('submitted', 'resubmitted', 'rejected', 'processing')
        and public.fin_report_addr_norm(r.payload->>'address') = v_g_norm
        and btrim(coalesce(r.issue_type, '')) = btrim(coalesce(v_type, ''))
        and (
          v_g_sub = ''
          or btrim(coalesce(
               nullif(r.payload->>'pkgItem', ''),
               nullif(r.payload->>'payItem', ''),
               nullif(r.payload->>'collectItem', ''),
               nullif(r.payload->>'suppItem', ''),
               nullif(r.payload->>'genItem', ''),
               nullif(r.payload->>'officeItem', ''),
               nullif(r.payload->>'stopCategory', ''),
               ''
             )) in ('', v_g_sub)
        );
      if v_g_dup is not null then
        return json_build_object(
          'ok', false,
          'code', 'ADDR_DUP_TYPE',
          'error', '此地址已有相同類別的未結案申請，請直接查看或修改原案件，避免重複送件',
          'open', v_g_dup
        );
      end if;
    end if;
  end;
  insert into public.fin_reports (
    user_id, user_name, full_name, office, issue_type, payload
  ) values (
    v_uid, v_user_name, v_full, v_office, v_type, v_payload
  )
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(v_clean)
  loop
    insert into public.fin_report_files (report_id, path, name, kind, public_url)
    values (
      v_id,
      coalesce(v_item->>'path', ''),
      coalesce(v_item->>'name', '附件'),
      coalesce(v_item->>'kind', 'file'),
      coalesce(v_item->>'url', '')
    );
  end loop;

  -- 12/10 修迴歸：舊「補件」表單（payload.originSerial＝原退件單號）送出時，把填寫人本人的原退件單改為 resubmitted
  if coalesce(v_payload->>'originSerial', '') ~ '^[0-9]+$'
     and length(v_payload->>'originSerial') <= 18 then
    update public.fin_reports
       set status = 'resubmitted'
     where id = (v_payload->>'originSerial')::bigint
       and status = 'rejected'
       and user_id = v_uid;
  end if;

  v_msg := format(
    E'【財務回報】%s\n填表人：%s\n姓名：%s\n處所：%s\n時間：%s\n請至工具箱後台下載附件：\nhttps://toolbox.skyfunsystem.com/admin/fin-report-dashboard.html',
    v_type,
    v_user_name,
    v_full,
    v_office,
    to_char(now() at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI')
  );
  v_line := public.fin_report_push_finance(v_msg);
  v_line_err := coalesce(v_line->>'error', '');
  v_line_n := coalesce((v_line->>'recipients')::int, 0);

  return json_build_object(
    'ok', true,
    'id', v_id,
    'line', json_build_object(
      'ok', v_line_err = '',
      'error', nullif(v_line_err, ''),
      'recipients', v_line_n
    )
  );
end;
$function$;

notify pgrst, 'reload schema';

commit;
