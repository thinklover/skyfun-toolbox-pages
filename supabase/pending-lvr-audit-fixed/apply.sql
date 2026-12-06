-- 複審稽核「確認已修改完畢」＋修改證明截圖
-- 待為倢批准後才可套用共用資料庫（測試站與正式版同一專案 xpbownhiedurytlyqszu）。
-- 不改 review_status、獎金、停權統計、既有稽核內容。
-- 證明檔放在既有 bucket admin-lvr-audit 的子資料夾 {user_id}/fixed/{案件id}/，沿用既有公開讀取與登入上傳政策，不另開 bucket。

alter table public.admin_lvr_audit
  add column if not exists fixed_confirmed_at timestamptz;
alter table public.admin_lvr_audit
  add column if not exists fixed_confirmed_by text not null default '';
alter table public.admin_lvr_audit
  add column if not exists fixed_proofs jsonb not null default '[]'::jsonb;

create or replace function public.admin_lvr_audit_row_json(a public.admin_lvr_audit)
returns json
language sql
stable
as $$
  select json_build_object(
    'id', a.id,
    'createdAt', a.created_at,
    'auditMonth', a.audit_month,
    'authorName', a.author_name,
    'userId', a.user_id,
    'address', a.address,
    'office', a.office,
    'salesName', a.sales_name,
    'officeManager', a.office_manager,
    'reviewerName', a.reviewer_name,
    'auditNode', a.audit_node,
    'nodeFaults', a.node_faults,
    'errorReason', a.error_reason,
    'attachments', a.attachments,
    'reviewStatus', a.review_status,
    'adminNote', a.admin_note,
    'reviewedAt', a.reviewed_at,
    'reviewedBy', a.reviewed_by,
    'rewardAmount', a.reward_amount,
    'signingDate', to_char(a.signing_date, 'YYYY-MM-DD'),
    'fixedConfirmedAt', a.fixed_confirmed_at,
    'fixedConfirmedBy', a.fixed_confirmed_by,
    'fixedProofs', coalesce(a.fixed_proofs, '[]'::jsonb)
  );
$$;

create or replace function public.admin_lvr_audit_normalize_fixed_proofs(p_proofs jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_url text;
  v_name text;
  v_path text;
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/admin-lvr-audit/';
  v_n int := 0;
begin
  if jsonb_typeof(p_proofs) <> 'array' then
    return '[]'::jsonb;
  end if;
  for v_item in select * from jsonb_array_elements(p_proofs)
  loop
    if v_n >= 8 then
      exit;
    end if;
    v_url := left(trim(coalesce(v_item->>'url', '')), 500);
    v_name := left(trim(coalesce(v_item->>'name', '修改證明')), 120);
    v_path := left(trim(coalesce(v_item->>'path', '')), 200);
    if v_url not like v_base || '%' then
      continue;
    end if;
    if position('/fixed/' in v_url) = 0 and position('/fixed/' in v_path) = 0 then
      continue;
    end if;
    if v_name = '' then
      v_name := '修改證明';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'url', v_url,
      'name', v_name,
      'path', v_path,
      'kind', 'image'
    ));
    v_n := v_n + 1;
  end loop;
  return v_out;
end;
$$;

create or replace function public.admin_lvr_audit_prepare_fixed_upload(p_token text, p_id bigint, p_ext text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_ext text;
  v_path text;
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/admin-lvr-audit/';
  v_exists boolean;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if p_id is null then
    return json_build_object('ok', false, 'error', '缺少案件編號');
  end if;
  select exists(select 1 from public.admin_lvr_audit where id = p_id) into v_exists;
  if not v_exists then
    return json_build_object('ok', false, 'error', '找不到這筆資料');
  end if;
  v_ext := lower(trim(coalesce(p_ext, 'jpg')));
  v_ext := regexp_replace(v_ext, '[^a-z0-9]', '', 'g');
  if v_ext = 'jpeg' then v_ext := 'jpg'; end if;
  if v_ext not in ('jpg', 'png', 'gif', 'webp') then
    return json_build_object('ok', false, 'error', '修改證明只接受 JPG、PNG、GIF、WEBP');
  end if;
  v_path := v_uid::text || '/fixed/' || p_id::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  return json_build_object('ok', true, 'path', v_path, 'publicUrl', v_base || v_path);
end;
$$;

create or replace function public.admin_lvr_audit_confirm_fixed(p_token text, p_id bigint, p_confirmed boolean, p_proofs jsonb default '[]'::jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  v_row public.admin_lvr_audit;
  v_proofs jsonb;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_name
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_name, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名，請聯絡管理員');
  end if;
  if p_id is null then
    return json_build_object('ok', false, 'error', '缺少案件編號');
  end if;

  if coalesce(p_confirmed, false) then
    v_proofs := public.admin_lvr_audit_normalize_fixed_proofs(coalesce(p_proofs, '[]'::jsonb));
    if jsonb_array_length(v_proofs) < 1 then
      return json_build_object('ok', false, 'error', '請至少上傳 1 張修改證明截圖');
    end if;
    update public.admin_lvr_audit
       set fixed_confirmed_at = now(),
           fixed_confirmed_by = left(v_name, 40),
           fixed_proofs = v_proofs
     where id = p_id
     returning * into v_row;
  else
    -- 撤回：清掉確認狀態與證明紀錄（Storage 檔案先保留不刪，避免誤刪）
    update public.admin_lvr_audit
       set fixed_confirmed_at = null,
           fixed_confirmed_by = '',
           fixed_proofs = '[]'::jsonb
     where id = p_id
     returning * into v_row;
  end if;

  if v_row.id is null then
    return json_build_object('ok', false, 'error', '找不到這筆資料');
  end if;

  return json_build_object('ok', true, 'row', public.admin_lvr_audit_row_json(v_row));
end;
$$;

revoke all on function public.admin_lvr_audit_normalize_fixed_proofs(jsonb) from public;
revoke all on function public.admin_lvr_audit_prepare_fixed_upload(text, bigint, text) from public;
revoke all on function public.admin_lvr_audit_confirm_fixed(text, bigint, boolean, jsonb) from public;
grant execute on function public.admin_lvr_audit_normalize_fixed_proofs(jsonb) to anon, authenticated;
grant execute on function public.admin_lvr_audit_prepare_fixed_upload(text, bigint, text) to anon, authenticated;
grant execute on function public.admin_lvr_audit_confirm_fixed(text, bigint, boolean, jsonb) to anon, authenticated;
