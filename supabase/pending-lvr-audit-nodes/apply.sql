-- 實登稽核錯誤節點：新增「應入公司帳」「領款收據」（待核准，尚未套用）
-- 影響：正式與測試共用的 Supabase（xpbownhiedurytlyqszu）。
-- 只替換三個既有函數的節點白名單，不改資料表、既有紀錄與權限。
-- 沒有套用前，前端若送出這兩個新節點會被後端丟掉；只選新節點時會存檔失敗。
-- 核准後執行本檔；撤銷：rollback.sql。

create or replace function public.admin_lvr_audit_normalize_faults(p_faults jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_node text;
  v_person text;
  v_obj jsonb;
  v_seen text[] := array[]::text[];
begin
  if jsonb_typeof(p_faults) <> 'array' then
    return '[]'::jsonb;
  end if;
  for v_item in select * from jsonb_array_elements(p_faults)
  loop
    v_node := left(trim(coalesce(v_item->>'node', '')), 20);
    v_person := left(trim(coalesce(v_item->>'person', '')), 40);
    if v_node not in ('預審', '物審', '房客審', '複審', '應入公司帳', '領款收據') then
      continue;
    end if;
    if v_person = '' then
      continue;
    end if;
    if v_node = any (v_seen) then
      continue;
    end if;
    v_seen := array_append(v_seen, v_node);
    v_obj := jsonb_build_object('node', v_node, 'person', v_person);
    -- 複審可另勾「系統與紙本不符」
    if v_node = '複審' and lower(coalesce(v_item->>'mismatch', '')) in ('true', '1') then
      v_obj := v_obj || jsonb_build_object('mismatch', true);
    end if;
    v_out := v_out || jsonb_build_array(v_obj);
  end loop;
  return v_out;
end;
$$;

create or replace function public.admin_lvr_audit_save(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_address text := left(trim(coalesce(d->>'address', '')), 200);
  v_office text := left(trim(coalesce(d->>'office', '')), 40);
  v_sales text := left(trim(coalesce(d->>'salesName', '')), 40);
  v_mgr text := left(trim(coalesce(d->>'officeManager', '')), 40);
  v_reason text := left(trim(coalesce(d->>'errorReason', '')), 4000);
  v_atts jsonb := coalesce(d->'attachments', '[]'::jsonb);
  v_faults jsonb;
  v_nodes text;
  v_first_person text;
  v_id bigint;
  v_month text := public.admin_lvr_audit_current_month();
  v_sign text := trim(coalesce(d->>'signingDate', ''));
  v_sign_date date;
begin
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入工具箱'); end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_name
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_name, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名，請聯絡管理員');
  end if;
  if v_address = '' then return json_build_object('ok', false, 'error', '請填地址'); end if;
  if v_office = '' then return json_build_object('ok', false, 'error', '請先帶入營業處'); end if;
  if v_sales = '' then return json_build_object('ok', false, 'error', '請先帶入業務姓名'); end if;
  if v_sign !~ '^\d{4}-\d{2}-\d{2}$' then
    return json_build_object('ok', false, 'error', '請先帶入簽約日');
  end if;
  v_sign_date := v_sign::date;
  if v_reason = '' then return json_build_object('ok', false, 'error', '請填錯誤原因'); end if;

  v_faults := public.admin_lvr_audit_normalize_faults(coalesce(d->'nodeFaults', '[]'::jsonb));
  if jsonb_array_length(v_faults) < 1 then
    if left(trim(coalesce(d->>'auditNode', '')), 20) in ('預審', '物審', '房客審', '複審', '應入公司帳', '領款收據')
       and left(trim(coalesce(d->>'reviewerName', d->>'faultPerson', '')), 40) <> '' then
      v_faults := jsonb_build_array(jsonb_build_object(
        'node', left(trim(d->>'auditNode'), 20),
        'person', left(trim(coalesce(d->>'reviewerName', d->>'faultPerson', '')), 40)
      ));
    else
      return json_build_object('ok', false, 'error', '請至少選一個錯誤節點，並填該節點誰錯');
    end if;
  end if;

  if jsonb_typeof(v_atts) <> 'array' then v_atts := '[]'::jsonb; end if;
  if jsonb_array_length(v_atts) < 1 then
    return json_build_object('ok', false, 'error', '請至少上傳 1 張照片或附件');
  end if;
  if jsonb_array_length(v_atts) > 12 then
    return json_build_object('ok', false, 'error', '附件最多 12 個');
  end if;

  select string_agg(x->>'node', '、' order by ord), (array_agg(x->>'person' order by ord))[1]
    into v_nodes, v_first_person
  from jsonb_array_elements(v_faults) with ordinality as t(x, ord);

  insert into public.admin_lvr_audit (
    user_id, author_name, address, office, sales_name, office_manager,
    reviewer_name, audit_node, node_faults, error_reason, attachments,
    review_status, reward_amount, audit_month, signing_date
  ) values (
    v_uid, v_name, v_address, v_office, v_sales, v_mgr,
    coalesce(v_first_person, ''), coalesce(v_nodes, ''), v_faults, v_reason, v_atts,
    'pending', 0, v_month, v_sign_date
  ) returning id into v_id;

  return json_build_object('ok', true, 'id', v_id, 'authorName', v_name, 'auditMonth', v_month);
end;
$$;

create or replace function public.admin_lvr_audit_admin_update(p_secret text, p_id bigint, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_address text := left(trim(coalesce(d->>'address', '')), 200);
  v_office text := left(trim(coalesce(d->>'office', '')), 40);
  v_sales text := left(trim(coalesce(d->>'salesName', '')), 40);
  v_mgr text := left(trim(coalesce(d->>'officeManager', '')), 40);
  v_reason text := left(trim(coalesce(d->>'errorReason', '')), 4000);
  v_author text := left(trim(coalesce(d->>'authorName', '')), 40);
  v_month text := trim(coalesce(d->>'auditMonth', ''));
  v_faults jsonb;
  v_nodes text;
  v_first_person text;
  v_note text := left(trim(coalesce(d->>'adminNote', '')), 2000);
  v_status text := lower(trim(coalesce(d->>'reviewStatus', '')));
  v_reviewer text := left(trim(coalesce(d->>'reviewedBy', '')), 40);
  v_reward int := 0;
  v_old_status text;
  v_old_reviewed_at timestamptz;
  v_old_reviewed_by text;
begin
  if not public.toolbox_check_admin(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if p_id is null then return json_build_object('ok', false, 'error', '缺少 id'); end if;
  if v_address = '' or v_office = '' or v_sales = '' or v_reason = '' then
    return json_build_object('ok', false, 'error', '欄位不可空白');
  end if;
  if d ? 'authorName' and v_author = '' then
    return json_build_object('ok', false, 'error', '填寫人不可空白');
  end if;
  if d ? 'auditMonth' and v_month !~ '^[0-9]{3}/(0[1-9]|1[0-2])$' then
    return json_build_object('ok', false, 'error', '月份格式要像 115/10');
  end if;

  select review_status, reviewed_at, reviewed_by
    into v_old_status, v_old_reviewed_at, v_old_reviewed_by
  from public.admin_lvr_audit where id = p_id;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆資料'); end if;

  v_faults := public.admin_lvr_audit_normalize_faults(coalesce(d->'nodeFaults', '[]'::jsonb));
  if jsonb_array_length(v_faults) < 1 then
    if left(trim(coalesce(d->>'auditNode', '')), 20) in ('預審', '物審', '房客審', '複審', '應入公司帳', '領款收據')
       and left(trim(coalesce(d->>'reviewerName', '')), 40) <> '' then
      v_faults := jsonb_build_array(jsonb_build_object(
        'node', left(trim(d->>'auditNode'), 20),
        'person', left(trim(d->>'reviewerName'), 40)
      ));
    else
      return json_build_object('ok', false, 'error', '請至少一個錯誤節點與審核人員');
    end if;
  end if;

  select string_agg(x->>'node', '、' order by ord), (array_agg(x->>'person' order by ord))[1]
    into v_nodes, v_first_person
  from jsonb_array_elements(v_faults) with ordinality as t(x, ord);

  if v_status not in ('pending', 'approved', 'rejected') then
    v_status := coalesce(v_old_status, 'pending');
  end if;
  if v_status = 'approved' then v_reward := 300; else v_reward := 0; end if;

  update public.admin_lvr_audit set
    author_name = case when d ? 'authorName' then v_author else author_name end,
    audit_month = case when d ? 'auditMonth' then v_month else audit_month end,
    address = v_address,
    office = v_office,
    sales_name = v_sales,
    office_manager = v_mgr,
    reviewer_name = coalesce(v_first_person, ''),
    audit_node = coalesce(v_nodes, ''),
    node_faults = v_faults,
    error_reason = v_reason,
    admin_note = case when d ? 'adminNote' then v_note else admin_note end,
    review_status = v_status,
    reward_amount = v_reward,
    reviewed_at = case
      when v_status = 'pending' then null
      when v_status <> coalesce(v_old_status, '') then now()
      else v_old_reviewed_at
    end,
    reviewed_by = case
      when v_status = 'pending' then ''
      when v_reviewer <> '' then v_reviewer
      else coalesce(v_old_reviewed_by, '')
    end
  where id = p_id;

  return json_build_object('ok', true, 'rewardAmount', v_reward, 'reviewStatus', v_status);
end;
$$;

