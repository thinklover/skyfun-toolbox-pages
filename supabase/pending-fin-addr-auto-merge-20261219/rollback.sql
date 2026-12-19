-- 回滾：財會專區 同地址自動合併與補新增類別（2026-12-19）
-- fin_report_submit 逐字還原為套用前線上現行版本。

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

  -- T-160（12/17 主管語音定案）同地址防呆：同正規化地址已有未結案列（待處理／已補件／退件／處理中）時不能另送新案件。
  -- 沒有 groupId（舊版前端直接呼叫）且沒有 originSerial（舊補件表單）→ 有任何未結案列就擋；
  -- 有 groupId → 只擋「不同群組」的未結案列，並檢查原群組可否新增（未處理／結案、同地址、本人或代理人／組長）。
  -- 商辦部與地址空白不做防呆。只插入這一段，其餘與 live-rpcs.sql 現行全文一字不差。
  declare
    v_g_norm text := public.fin_report_addr_norm(v_payload->>'address');
    v_g_gid text := nullif(v_payload->>'groupId', '');
    v_g_open jsonb;
  begin
    if v_type is distinct from '商辦部' and v_g_norm <> ''
       and (v_g_gid is not null or nullif(btrim(coalesce(v_payload->>'originSerial', '')), '') is null) then
      perform pg_advisory_xact_lock(hashtext('fin_addr:' || v_g_norm));
      if v_g_gid is not null then
        if length(v_g_gid) > 64 or v_g_gid !~ '^[A-Za-z0-9_-]+$' then
          return json_build_object('ok', false, 'error', '群組編號格式不正確，請重新整理頁面後再送出');
        end if;
        if exists (select 1 from public.fin_reports r where public.fin_report_group_key(r) = v_g_gid) then
          if exists (
            select 1 from public.fin_reports r
            where public.fin_report_group_key(r) = v_g_gid
              and coalesce(nullif(r.status, ''), 'submitted') in ('processing', 'closed')
          ) then
            return json_build_object('ok', false, 'code', 'GROUP_LOCKED', 'error', '財務已在處理或已結案，不能新增項目');
          end if;
          if exists (
            select 1 from public.fin_reports r
            where public.fin_report_group_key(r) = v_g_gid
              and public.fin_report_addr_norm(r.payload->>'address') is distinct from v_g_norm
          ) then
            return json_build_object('ok', false, 'error', '新增項目的物件地址必須與原案件相同');
          end if;
          if not exists (
            select 1 from public.fin_reports r
            where public.fin_report_group_key(r) = v_g_gid
              and (r.user_id = v_uid or public.fin_report_can_edit_rejected(v_uid, r))
          ) then
            return json_build_object('ok', false, 'error', '只有填寫人本人、代理人或組長可以在原案件新增項目');
          end if;
        elsif v_g_gid ~ '^r[0-9]+$' then
          return json_build_object('ok', false, 'error', '找不到要加入的原案件，請重新整理頁面');
        end if;
      end if;
      select jsonb_agg(public.fin_report_addr_row_json(r, v_uid) order by r.created_at desc, r.id desc)
        into v_g_open
      from public.fin_reports r
      where public.fin_report_addr_guarded(r)
        and coalesce(nullif(r.status, ''), 'submitted') in ('submitted', 'resubmitted', 'rejected', 'processing')
        and public.fin_report_addr_norm(r.payload->>'address') = v_g_norm
        and (v_g_gid is null or public.fin_report_group_key(r) <> v_g_gid);
      if v_g_open is not null then
        return json_build_object(
          'ok', false,
          'code', 'ADDR_OPEN',
          'error', '此地址已有未結案申請，不能另送新案件；請查看或修改原案件',
          'open', v_g_open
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
