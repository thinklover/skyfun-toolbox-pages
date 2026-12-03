-- 撤銷「確認已修改完畢」欄位與 RPC，還原 admin_lvr_audit_row_json（不含新欄位）。

drop function if exists public.admin_lvr_audit_confirm_fixed(text, bigint, boolean);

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
    'signingDate', to_char(a.signing_date, 'YYYY-MM-DD')
  );
$$;

alter table public.admin_lvr_audit
  drop column if exists fixed_confirmed_at;
alter table public.admin_lvr_audit
  drop column if exists fixed_confirmed_by;
