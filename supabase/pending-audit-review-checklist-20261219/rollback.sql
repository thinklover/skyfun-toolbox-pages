-- 回復 pending-audit-review-checklist-20261219/apply.sql（可重複執行）
-- 1. row_json 還原為 2026-12-19 線上原樣（逐字取自 live-fns.json，沒有 reviewChecklists）
-- 2. 刪除觸發器與新函式（normalize／prepare_checklist_upload／confirm_fixed_v2／觸發器函式）
-- 3. 刪除欄位 admin_lvr_audit.review_checklists（⚠ 已存的複審檢核表紀錄會一併消失；Storage 檔案不刪）
-- 舊 RPC admin_lvr_audit_confirm_fixed 從未被修改，不需還原。

begin;

-- 1. 先還原 row_json（必須在刪欄位之前，否則新版 row_json 會參照到不存在的欄位）
CREATE OR REPLACE FUNCTION public.admin_lvr_audit_row_json(a admin_lvr_audit)
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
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
    'fixedProofs', coalesce(a.fixed_proofs, '[]'::jsonb),
    -- 每位收件人（處長／秘書）取最新一筆通知結果
    'notify', coalesce((
      select json_agg(json_build_object(
               'role', l.role, 'name', l.intended_name, 'status', l.status, 'reason', l.reason,
               'mode', l.mode, 'sentTo', l.sent_to, 'at', l.created_at, 'kind', l.kind)
             order by l.role desc, l.intended_name)
      from (
        select distinct on (n.role, n.intended_name) n.*
        from public.lvr_audit_notify_log n
        where n.audit_id = a.id
        order by n.role, n.intended_name, n.created_at desc, n.id desc
      ) l
    ), '[]'::json)
  );
$function$;

-- 2. 觸發器與新函式
drop trigger if exists admin_lvr_audit_withdraw_clear_checklists_trg on public.admin_lvr_audit;
drop function if exists public.admin_lvr_audit_withdraw_clear_checklists();
drop function if exists public.admin_lvr_audit_confirm_fixed_v2(text, bigint, boolean, jsonb, jsonb);
drop function if exists public.admin_lvr_audit_prepare_checklist_upload(text, bigint, text);
drop function if exists public.admin_lvr_audit_normalize_review_checklists(jsonb, bigint);

-- 3. 欄位
alter table public.admin_lvr_audit drop column if exists review_checklists;

commit;

notify pgrst, 'reload schema';
