-- 複審稽核「確認已修改完畢」：在既有 admin_lvr_audit 加確認人／時間，並提供切換 RPC。
-- 待為倢批准後才可套用共用資料庫（測試站與正式版同一專案 xpbownhiedurytlyqszu）。
-- 不改 review_status、獎金、停權統計、既有紀錄內容。

alter table public.admin_lvr_audit
  add column if not exists fixed_confirmed_at timestamptz;
alter table public.admin_lvr_audit
  add column if not exists fixed_confirmed_by text not null default '';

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
    'fixedConfirmedBy', a.fixed_confirmed_by
  );
$$;

create or replace function public.admin_lvr_audit_confirm_fixed(p_token text, p_id bigint, p_confirmed boolean)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  v_row public.admin_lvr_audit;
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
    update public.admin_lvr_audit
       set fixed_confirmed_at = now(),
           fixed_confirmed_by = left(v_name, 40)
     where id = p_id
     returning * into v_row;
  else
    update public.admin_lvr_audit
       set fixed_confirmed_at = null,
           fixed_confirmed_by = ''
     where id = p_id
     returning * into v_row;
  end if;

  if v_row.id is null then
    return json_build_object('ok', false, 'error', '找不到這筆資料');
  end if;

  return json_build_object('ok', true, 'row', public.admin_lvr_audit_row_json(v_row));
end;
$$;

revoke all on function public.admin_lvr_audit_confirm_fixed(text, bigint, boolean) from public;
grant execute on function public.admin_lvr_audit_confirm_fixed(text, bigint, boolean) to anon, authenticated;
