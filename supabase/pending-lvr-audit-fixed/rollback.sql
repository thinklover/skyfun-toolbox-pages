-- 撤銷「確認已修改完畢」與修改證明欄位、RPC，還原 admin_lvr_audit_row_json。
-- 不刪除 bucket admin-lvr-audit，也不批次刪 Storage 裡 {user_id}/fixed/ 的檔案（避免誤刪既有稽核附件）。

drop function if exists public.admin_lvr_audit_confirm_fixed(text, bigint, boolean, jsonb);
drop function if exists public.admin_lvr_audit_confirm_fixed(text, bigint, boolean);
drop function if exists public.admin_lvr_audit_prepare_fixed_upload(text, bigint, text);
drop function if exists public.admin_lvr_audit_normalize_fixed_proofs(jsonb);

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
  drop column if exists fixed_proofs;
alter table public.admin_lvr_audit
  drop column if exists fixed_confirmed_at;
alter table public.admin_lvr_audit
  drop column if exists fixed_confirmed_by;
