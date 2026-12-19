-- 複審稽核「確認已修改完畢」加附「當初的複審檢核表」（2026-12-19，為倢需求）
-- 狀態：pending，尚未套用。請為倢核准後於共用 Supabase（xpbownhiedurytlyqszu）執行。
-- 基準：2026-12-19 線上函式定義（pending-audit-review-checklist-20261219-live-fns.json），非 repo 內舊版 SQL。
-- 冪等：可重複執行（add column if not exists／create or replace／drop trigger if exists）。
--
-- 內容：
--   1. admin_lvr_audit 新增 review_checklists jsonb not null default '[]'（元素 {url,name,path,kind}，kind=image|pdf）
--   2. admin_lvr_audit_row_json 多回 'reviewChecklists'（其餘逐字保留線上版，含 notify）
--   3. 新函式 admin_lvr_audit_normalize_review_checklists(jsonb, bigint)：檢查網址屬於 admin-lvr-audit bucket，
--      且路徑含 /fixed/ 與 /checklist/（有給案件編號時須為 /fixed/{id}/checklist/）
--   4. 新 RPC admin_lvr_audit_prepare_checklist_upload(p_token, p_id, p_ext)：路徑 {uid}/fixed/{id}/checklist/{uuid}.{ext}，
--      允許 jpg/png/gif/webp/pdf
--   5. 新 RPC admin_lvr_audit_confirm_fixed_v2(p_token, p_id, p_confirmed, p_proofs, p_checklists)：
--      確認時修改證明 ≥1 且複審檢核表 ≥1；撤回時一併清空複審檢核表
--   6. 觸發器：任何途徑把 fixed_confirmed_at 改成 null（含正式站舊前端呼叫舊 RPC 撤回）時，一併清空 review_checklists
--   不改動、不刪除舊 RPC admin_lvr_audit_confirm_fixed（正式站舊前端仍在用；它確認時不需要檢核表）。
--   Storage 沿用既有 bucket admin-lvr-audit 與既有上傳／讀取政策，不刪任何檔案。

begin;

-- 1. 新欄位 ------------------------------------------------------------------
alter table public.admin_lvr_audit
  add column if not exists review_checklists jsonb not null default '[]'::jsonb;

-- 2. row_json：只在 fixedProofs 後面多一行 reviewChecklists，其他逐字保留線上版 --------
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
    'reviewChecklists', coalesce(a.review_checklists, '[]'::jsonb),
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

-- 3. 複審檢核表網址檢查 --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_lvr_audit_normalize_review_checklists(p_items jsonb, p_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_url text;
  v_name text;
  v_path text;
  v_kind text;
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/admin-lvr-audit/';
  v_n int := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    return '[]'::jsonb;
  end if;
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if v_n >= 8 then
      exit;
    end if;
    if jsonb_typeof(v_item) <> 'object' then
      continue;
    end if;
    v_url := left(trim(coalesce(v_item->>'url', '')), 500);
    v_name := left(trim(coalesce(v_item->>'name', '複審檢核表')), 120);
    -- 必須是 admin-lvr-audit bucket 的公開網址
    if v_url not like v_base || '%' or position('..' in v_url) > 0 then
      continue;
    end if;
    -- 路徑以網址為準（不信任前端另外給的 path）
    v_path := left(substr(v_url, length(v_base) + 1), 200);
    if position('/fixed/' in v_path) = 0 or position('/checklist/' in v_path) = 0 then
      continue;
    end if;
    if p_id is not null and position('/fixed/' || p_id::text || '/checklist/' in v_path) = 0 then
      continue;
    end if;
    if lower(v_path) !~ '\.(jpg|png|gif|webp|pdf)$' then
      continue;
    end if;
    v_kind := case when lower(v_path) like '%.pdf' then 'pdf' else 'image' end;
    if v_name = '' then
      v_name := '複審檢核表';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'url', v_url,
      'name', v_name,
      'path', v_path,
      'kind', v_kind
    ));
    v_n := v_n + 1;
  end loop;
  return v_out;
end;
$function$;

-- 4. 準備上傳複審檢核表（圖片或 PDF） --------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_lvr_audit_prepare_checklist_upload(p_token text, p_id bigint, p_ext text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if v_ext not in ('jpg', 'png', 'gif', 'webp', 'pdf') then
    return json_build_object('ok', false, 'error', '複審檢核表只接受 JPG、PNG、GIF、WEBP、PDF');
  end if;
  v_path := v_uid::text || '/fixed/' || p_id::text || '/checklist/' || gen_random_uuid()::text || '.' || v_ext;
  return json_build_object('ok', true, 'path', v_path, 'publicUrl', v_base || v_path);
end;
$function$;

-- 5. 確認／撤回 v2（帶複審檢核表）。舊版 admin_lvr_audit_confirm_fixed 完全不動。 ----------
CREATE OR REPLACE FUNCTION public.admin_lvr_audit_confirm_fixed_v2(p_token text, p_id bigint, p_confirmed boolean, p_proofs jsonb DEFAULT '[]'::jsonb, p_checklists jsonb DEFAULT '[]'::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  v_row public.admin_lvr_audit;
  v_proofs jsonb;
  v_checklists jsonb;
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
    v_checklists := public.admin_lvr_audit_normalize_review_checklists(coalesce(p_checklists, '[]'::jsonb), p_id);
    if jsonb_array_length(v_checklists) < 1 then
      return json_build_object('ok', false, 'error', '請先上傳當初的複審檢核表再送出');
    end if;
    update public.admin_lvr_audit
       set fixed_confirmed_at = now(),
           fixed_confirmed_by = left(v_name, 40),
           fixed_proofs = v_proofs,
           review_checklists = v_checklists
     where id = p_id
     returning * into v_row;
  else
    -- 撤回：清掉確認狀態、修改證明與複審檢核表紀錄（Storage 檔案先保留不刪，避免誤刪）
    update public.admin_lvr_audit
       set fixed_confirmed_at = null,
           fixed_confirmed_by = '',
           fixed_proofs = '[]'::jsonb,
           review_checklists = '[]'::jsonb
     where id = p_id
     returning * into v_row;
  end if;

  if v_row.id is null then
    return json_build_object('ok', false, 'error', '找不到這筆資料');
  end if;

  return json_build_object('ok', true, 'row', public.admin_lvr_audit_row_json(v_row));
end;
$function$;

-- 6. 撤回（fixed_confirmed_at 變 null）時一併清空複審檢核表 ----------------------------
--    讓正式站舊前端用舊 RPC 撤回時，也不會留下上一輪的檢核表；舊 RPC 本身不動。
CREATE OR REPLACE FUNCTION public.admin_lvr_audit_withdraw_clear_checklists()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if new.fixed_confirmed_at is null then
    new.review_checklists := '[]'::jsonb;
  end if;
  return new;
end;
$function$;

drop trigger if exists admin_lvr_audit_withdraw_clear_checklists_trg on public.admin_lvr_audit;
create trigger admin_lvr_audit_withdraw_clear_checklists_trg
  before update of fixed_confirmed_at on public.admin_lvr_audit
  for each row
  when (new.fixed_confirmed_at is null)
  execute function public.admin_lvr_audit_withdraw_clear_checklists();

-- 權限：比照線上對應函式 -------------------------------------------------------
--   normalize_review_checklists ← normalize_fixed_proofs：{postgres, anon, authenticated, service_role}
--   prepare_checklist_upload    ← prepare_fixed_upload  ：{postgres, anon, authenticated, service_role}
--   confirm_fixed_v2            ← confirm_fixed         ：{postgres, anon, authenticated, service_role}
--   （皆沒有 PUBLIC；row_json 用 create or replace，沿用線上原有權限不動）
revoke all on function public.admin_lvr_audit_normalize_review_checklists(jsonb, bigint) from public;
revoke all on function public.admin_lvr_audit_prepare_checklist_upload(text, bigint, text) from public;
revoke all on function public.admin_lvr_audit_confirm_fixed_v2(text, bigint, boolean, jsonb, jsonb) from public;
revoke all on function public.admin_lvr_audit_withdraw_clear_checklists() from public, anon, authenticated;
grant execute on function public.admin_lvr_audit_normalize_review_checklists(jsonb, bigint) to anon, authenticated, service_role;
grant execute on function public.admin_lvr_audit_prepare_checklist_upload(text, bigint, text) to anon, authenticated, service_role;
grant execute on function public.admin_lvr_audit_confirm_fixed_v2(text, bigint, boolean, jsonb, jsonb) to anon, authenticated, service_role;

commit;

-- 讓 PostgREST 重新載入 schema，新 RPC 才會出現
notify pgrst, 'reload schema';
