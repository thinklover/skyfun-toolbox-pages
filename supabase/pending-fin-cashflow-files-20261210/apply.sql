-- 財會專區：金流明細表調閱申請「財務提供檔案」（處長 12/10「金流表調閱申請財務那邊要有欄位可以放檔案上去，然後按通過，行政就可以看到了」）
-- 狀態：未套用，待處長說「套用」。本檔可重複執行；回滾見 rollback.sql。
-- 由 db/live_*.sql（共用 DB 現行 pg_get_functiondef，唯讀取得）修改而成；除標註處外一字不改。

begin;

-- ---------------------------------------------------------------------------
-- 1. 財務提供檔案表（與申請人附件 fin_report_files 分開，不混入編輯／補件流程）
-- ---------------------------------------------------------------------------
create table if not exists public.fin_report_finance_files (
  id bigserial primary key,
  report_id bigint not null references public.fin_reports(id) on delete cascade,
  path text,
  name text,
  kind text default 'file',
  public_url text,
  uploaded_by text,
  created_at timestamptz default now()
);
create index if not exists fin_report_finance_files_report_id_idx on public.fin_report_finance_files (report_id);
alter table public.fin_report_finance_files enable row level security;
revoke all on table public.fin_report_finance_files from anon, authenticated;
revoke all on sequence public.fin_report_finance_files_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. 內部：某案件的財務提供檔案 json（不開放直接呼叫）
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_finance_files_json(p_report_id bigint)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select json_agg(json_build_object(
      'id', f.id,
      'name', f.name,
      'kind', f.kind,
      'url', f.public_url
    ) order by f.id)
    from public.fin_report_finance_files f
    where f.report_id = p_report_id
  ), '[]'::json);
$$;
revoke all on function public.fin_report_finance_files_json(bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. 內部：驗證並整理財務附檔清單；錯誤以 raise exception 拋出（呼叫端 catch 轉成 {ok:false,error}）
--    規則與 fin_report_prepare_upload 產生的路徑一致：<呼叫者 uid>/<uuid>.<ext>
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_finance_files_clean(p_files jsonb, p_uid uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/';
  v_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|gif|webp|pdf|doc|docx|xls|xlsx|csv)$';
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_path text;
  v_url text;
  v_name text;
  v_kind text;
  v_seen text[] := '{}'::text[];
begin
  if p_files is null or jsonb_typeof(p_files) = 'null' then
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(p_files) <> 'array' or p_uid is null then
    raise exception '財務附檔網址不正確';
  end if;
  if jsonb_array_length(p_files) > 10 then
    raise exception '財務附檔最多 10 個';
  end if;
  for v_item in select value from jsonb_array_elements(p_files)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception '財務附檔網址不正確';
    end if;
    v_path := coalesce(v_item->>'path', '');
    v_url := coalesce(v_item->>'url', '');
    if v_path !~ v_re
       or split_part(v_path, '/', 1) <> p_uid::text
       or v_url <> v_base || v_path
       or v_path = any (v_seen) then
      raise exception '財務附檔網址不正確';
    end if;
    v_seen := v_seen || v_path;
    v_name := left(coalesce(nullif(btrim(coalesce(v_item->>'name', '')), ''), '財務提供檔案'), 120);
    v_kind := case when v_item->>'kind' in ('image', 'file') then v_item->>'kind' else 'file' end;
    v_out := v_out || jsonb_build_array(jsonb_build_object('path', v_path, 'url', v_url, 'name', v_name, 'kind', v_kind));
  end loop;
  return v_out;
end;
$$;
revoke all on function public.fin_report_finance_files_clean(jsonb, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. fin_report_row_json：現行全文，只在尾端加 financeFiles（僅 closed 才回傳）
--    fin_report_list_for_finance／finance_set_status／get_for_edit 等都透過它，自動帶出 financeFiles
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fin_report_row_json(r fin_reports)
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
  select json_build_object(
    'id', r.id,
    'createdAt', r.created_at,
    'userName', r.user_name,
    'fullName', r.full_name,
    'office', r.office,
    'issueType', r.issue_type,
    'payload', r.payload,
    'lineError', r.line_error,
    'lineRecipients', r.line_recipients,
    'status', coalesce(nullif(r.status, ''), 'submitted'),
    'rejectReason', coalesce(r.reject_reason, ''),
    'reviewNote', coalesce(r.review_note, ''),
    'rejectedAt', r.rejected_at,
    'rejectedBy', coalesce(r.rejected_by, ''),
    'handledAt', r.handled_at,
    'handledBy', coalesce(r.handled_by, ''),
    'files', coalesce((
      select json_agg(json_build_object(
        'id', f.id,
        'name', f.name,
        'kind', f.kind,
        'url', f.public_url
      ) order by f.id)
      from public.fin_report_files f
      where f.report_id = r.id
    ), '[]'::json),
    'financeFiles', case when coalesce(nullif(r.status, ''), 'submitted') = 'closed'
                         then public.fin_report_finance_files_json(r.id) else '[]'::json end
  );
$function$
;

-- ---------------------------------------------------------------------------
-- 5. fin_report_mine：現行全文，只在 b.obj 加 financeFiles（僅 closed 才回傳）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fin_report_mine(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_names text[];
  v_members text[];
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_names := public.fin_report_proxy_names(v_uid);
  v_members := public.fin_report_leader_members(v_uid);
  return json_build_object(
    'ok', true,
    'rows', coalesce((
      select json_agg(j.obj order by j.created_at desc, j.id desc)
      from (
        select
          r.created_at,
          r.id,
          case
            when r.user_id = v_uid then b.obj
            else (b.obj::jsonb
                  || jsonb_build_object('userName', coalesce(nullif(r.user_name, ''), nullif(r.full_name, ''), ''))
                  || case when r.is_proxy then jsonb_build_object('viaProxy', true)
                          when r.is_member then jsonb_build_object('viaMember', true)
                          else jsonb_build_object('viaArea', true) end
                 )::json
          end as obj
        from (
          select x.*,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_names)
                 ) as is_proxy,
                 exists (
                   select 1 from public.toolbox_accounts a
                   where a.id = x.user_id
                     and regexp_replace(coalesce(a.name, ''), '\s', '', 'g') = any (v_members)
                 ) as is_member
          from public.fin_reports x
          where public.fin_report_in_scope(v_uid, x)
          order by x.created_at desc, x.id desc
          limit 80
        ) r
        cross join lateral (
          select json_build_object(
            'id', r.id,
            'createdAt', r.created_at,
            'issueType', r.issue_type,
            'status', coalesce(nullif(r.status, ''), 'submitted'),
            'rejectReason', coalesce(r.reject_reason, ''),
            'reviewNote', coalesce(r.review_note, ''),
            'handledAt', r.handled_at,
            'address', coalesce(nullif(r.payload->>'address', ''), nullif(r.payload->>'clientInfo', ''), ''),
            'item', coalesce(
              nullif(r.payload->>'pkgItem', ''),
              nullif(r.payload->>'payItem', ''),
              nullif(r.payload->>'collectItem', ''),
              nullif(r.payload->>'suppItem', ''),
              nullif(r.payload->>'genItem', ''),
              nullif(r.payload->>'officeItem', ''),
              ''
            ),
            'financeFiles', case when coalesce(nullif(r.status, ''), 'submitted') = 'closed'
                                 then public.fin_report_finance_files_json(r.id) else '[]'::json end
          ) as obj
        ) b
      ) j
    ), '[]'::json)
  );
end;
$function$
;

-- ---------------------------------------------------------------------------
-- 6. fin_report_prepare_upload：現行全文，只在副檔名白名單加 csv
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fin_report_prepare_upload(p_token text, p_ext text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_ext text;
  v_path text;
  v_base text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/';
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_ext := lower(trim(coalesce(p_ext, 'pdf')));
  v_ext := regexp_replace(v_ext, '[^a-z0-9]', '', 'g');
  if v_ext not in ('jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv') then
    return json_build_object('ok', false, 'error', '只接受圖片、PDF 或 Office 文件');
  end if;
  v_path := v_uid::text || '/' || gen_random_uuid()::text || '.' || v_ext;
  return json_build_object('ok', true, 'path', v_path, 'publicUrl', v_base || v_path);
end;
$function$
;

-- ---------------------------------------------------------------------------
-- 7. fin_report_finance_set_status：加第 5 個參數 p_finance_files jsonb default null。
--    先 drop 現行 4 參數版，避免兩個 overload 並存造成 PostgREST 呼叫歧義。
--    舊呼叫（p_token,p_id,p_status[,p_note]）仍會對到 5 參數版。
-- ---------------------------------------------------------------------------
drop function if exists public.fin_report_finance_set_status(text, bigint, text, text);
CREATE OR REPLACE FUNCTION public.fin_report_finance_set_status(p_token text, p_id bigint, p_status text, p_note text DEFAULT ''::text, p_finance_files jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_status text := lower(trim(coalesce(p_status, '')));
  v_note text := left(trim(coalesce(p_note, '')), 1000);
  v_row public.fin_reports;
  v_cur text;
  v_actor text;
  -- 12/10 金流明細表調閱申請：財務通過時可附「財務提供檔案」
  v_ff_has boolean := false;
  v_ff jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not (public.fin_report_is_finance(v_uid) or public.fin_report_is_leader(v_uid)) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可操作');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;
  if v_status not in ('processing', 'closed') then
    return json_build_object('ok', false, 'error', '狀態僅能設為 processing 或 closed');
  end if;
  -- 12/10 處長（10:13、10:28）：處理中（processing）與通過（closed）都只限財務部與簡為倢／黃怡婷／邱奕棋
  if not public.fin_report_can_approve_reject(v_uid) then
    return json_build_object('ok', false, 'error',
      case when v_status = 'closed' then '僅財務部與指定人員可通過' else '僅財務部與指定人員可改為處理中' end);
  end if;

  select * into v_row from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if not coalesce(public.fin_report_can_touch(v_uid, v_row), false) then
    return json_build_object('ok', false, 'error', '只能處理自己與代理對象的案件');
  end if;

  -- 財務提供檔案：先全部驗證（不寫入），狀態也通過檢查後才在 update 之後寫入
  if p_finance_files is not null and jsonb_typeof(p_finance_files) <> 'null' then
    if jsonb_typeof(p_finance_files) <> 'array' then
      return json_build_object('ok', false, 'error', '財務附檔網址不正確');
    end if;
    v_ff_has := jsonb_array_length(p_finance_files) > 0;
  end if;
  if v_ff_has then
    if v_status <> 'closed' then
      return json_build_object('ok', false, 'error', '財務提供檔案只能在通過時附上');
    end if;
    if btrim(coalesce(v_row.issue_type, '')) <> '金流明細表調閱申請' then
      return json_build_object('ok', false, 'error', '此類型案件不需財務提供檔案');
    end if;
    begin
      v_ff := public.fin_report_finance_files_clean(p_finance_files, v_uid);
    exception when raise_exception then
      return json_build_object('ok', false, 'error', sqlerrm);
    end;
  end if;

  v_cur := coalesce(nullif(v_row.status, ''), 'submitted');
  if v_cur = 'rejected' then
    return json_build_object('ok', false, 'error', '已退件案件請走補件流程');
  end if;
  if v_cur = 'closed' and v_status = 'processing' then
    return json_build_object('ok', false, 'error', '已結案不可改回處理中');
  end if;
  if v_status = 'processing' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法改為處理中');
  end if;
  if v_status = 'closed' and v_cur not in ('submitted', 'resubmitted', 'processing') then
    return json_build_object('ok', false, 'error', '此狀態無法結案');
  end if;

  v_actor := public.fin_report_finance_actor_name(v_uid);

  update public.fin_reports
  set status = v_status,
      handled_at = case when v_status = 'closed' then now() else handled_at end,
      handled_by = case when v_status = 'closed' then v_actor else handled_by end,
      review_note = case when v_status = 'closed' then v_note else review_note end
  where id = p_id
  returning * into v_row;

  if v_ff_has and v_status = 'closed' then
    insert into public.fin_report_finance_files (report_id, path, name, kind, public_url, uploaded_by)
    select p_id, e.v->>'path', e.v->>'name', e.v->>'kind', e.v->>'url', v_actor
    from jsonb_array_elements(v_ff) with ordinality as e(v, n)
    order by e.n;
  end if;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$function$
;
grant execute on function public.fin_report_finance_set_status(text, bigint, text, text, jsonb) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. 已通過的金流明細表調閱案件：財務補傳／刪除財務提供檔案
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_finance_set_files(
  p_token text,
  p_id bigint,
  p_add jsonb default '[]'::jsonb,
  p_remove_ids jsonb default '[]'::jsonb
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_row public.fin_reports;
  v_add jsonb := '[]'::jsonb;
  v_rm bigint[] := '{}'::bigint[];
  v_total int;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.fin_report_can_approve_reject(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務部與指定人員可管理財務提供檔案');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;

  select * into v_row from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if not coalesce(public.fin_report_can_touch(v_uid, v_row), false) then
    return json_build_object('ok', false, 'error', '只能處理自己與代理對象的案件');
  end if;
  if btrim(coalesce(v_row.issue_type, '')) <> '金流明細表調閱申請' then
    return json_build_object('ok', false, 'error', '此類型案件不需財務提供檔案');
  end if;
  if coalesce(nullif(v_row.status, ''), 'submitted') <> 'closed' then
    return json_build_object('ok', false, 'error', '案件通過後才能補傳或刪除財務檔案');
  end if;

  if p_remove_ids is not null and jsonb_typeof(p_remove_ids) <> 'null' then
    if jsonb_typeof(p_remove_ids) <> 'array'
       or exists (select 1 from jsonb_array_elements(p_remove_ids) e where (e #>> '{}') !~ '^[0-9]{1,18}$') then
      return json_build_object('ok', false, 'error', '刪除清單格式不正確');
    end if;
    select coalesce(array_agg(distinct (e #>> '{}')::bigint), '{}'::bigint[]) into v_rm
    from jsonb_array_elements(p_remove_ids) e;
  end if;
  if exists (
    select 1 from unnest(v_rm) x(id)
    where not exists (select 1 from public.fin_report_finance_files f where f.id = x.id and f.report_id = p_id)
  ) then
    return json_build_object('ok', false, 'error', '只能刪除這張單的財務檔案');
  end if;

  begin
    v_add := public.fin_report_finance_files_clean(p_add, v_uid);
  exception when raise_exception then
    return json_build_object('ok', false, 'error', sqlerrm);
  end;
  if exists (
    select 1 from jsonb_array_elements(v_add) e
    join public.fin_report_finance_files f on f.report_id = p_id and f.path = e->>'path'
    where not (f.id = any (v_rm))
  ) then
    return json_build_object('ok', false, 'error', '財務附檔網址不正確');
  end if;

  if jsonb_array_length(v_add) = 0 and cardinality(v_rm) = 0 then
    return json_build_object('ok', false, 'error', '沒有變更');
  end if;

  select count(*) into v_total
  from public.fin_report_finance_files f
  where f.report_id = p_id and not (f.id = any (v_rm));
  if v_total + jsonb_array_length(v_add) > 10 then
    return json_build_object('ok', false, 'error', '財務附檔最多 10 個');
  end if;

  delete from public.fin_report_finance_files where report_id = p_id and id = any (v_rm);
  insert into public.fin_report_finance_files (report_id, path, name, kind, public_url, uploaded_by)
  select p_id, e.v->>'path', e.v->>'name', e.v->>'kind', e.v->>'url', public.fin_report_finance_actor_name(v_uid)
  from jsonb_array_elements(v_add) with ordinality as e(v, n)
  order by e.n;

  return json_build_object('ok', true, 'row', public.fin_report_row_json(v_row));
end;
$$;
revoke all on function public.fin_report_finance_set_files(text, bigint, jsonb, jsonb) from public;
grant execute on function public.fin_report_finance_set_files(text, bigint, jsonb, jsonb) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Storage bucket fin-report：允許 text/csv（附加在現有清單尾端；已含則不動；null＝不限制也不動）
-- ---------------------------------------------------------------------------
update storage.buckets
set allowed_mime_types = allowed_mime_types || array['text/csv']
where id = 'fin-report'
  and allowed_mime_types is not null
  and not ('text/csv' = any (allowed_mime_types));

commit;
