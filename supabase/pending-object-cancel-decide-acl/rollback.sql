-- 還原：解編審核權限限制（object_cancel_decide／object_cancel_set_done／object_cancel_list 回到 2026-12-08 套用前的線上版本）
-- 線上版本指紋（md5 of pg_get_functiondef，2026-12-08 下午讀取）：
--   object_cancel_decide    d85122dffd8ddb2f801ac76c60fb1985
--   object_cancel_set_done  7a86a168d848ed0fa5c865ac9e15d50e
--   object_cancel_list      9a92a5e34f5b1d0f0a61badfdd01f9ca
-- 不動資料列、不發 LINE。

create or replace function public.object_cancel_decide(p_token text, p_id bigint, p_decision text, p_note text default '')
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid; v_acc public.toolbox_accounts%rowtype; v_row public.object_cancel_requests%rowtype; v_note text; v_line json;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  if p_decision not in ('approve', 'reject', 'reset') then return json_build_object('ok', false, 'error', '審核動作不正確'); end if;
  select * into v_acc from public.toolbox_accounts where id = v_uid;
  v_note := left(trim(coalesce(p_note, '')), 1000);
  if p_decision = 'reject' and v_note = '' then return json_build_object('ok', false, 'error', '請填寫不同意的原因'); end if;

  select * into v_row from public.object_cancel_requests where id = p_id for update;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆申請'); end if;
  if p_decision <> 'reset' and v_row.status <> 'pending' then return json_build_object('ok', false, 'error', '這筆申請已經審核過了，請先撤銷決定'); end if;
  if p_decision = 'reset' and v_row.status = 'pending' then return json_build_object('ok', false, 'error', '這筆申請還沒審核'); end if;

  update public.object_cancel_requests set
    status = case p_decision when 'approve' then 'done' when 'reject' then 'rejected' else 'pending' end,
    admin_note = case when p_decision = 'reset' then '' else v_note end,
    handled_at = case when p_decision = 'reset' then null else now() end,
    done_by = case when p_decision = 'reset' then null else v_uid end,
    done_by_name = case when p_decision = 'reset' then '' else coalesce(nullif(v_acc.name, ''), v_acc.username, '') end,
    decision_line_at = case when p_decision = 'reset' then null else decision_line_at end,
    decision_line_error = ''
  where id = p_id
  returning * into v_row;

  if p_decision <> 'reset' then v_line := public.object_cancel_notify_decision(p_id); end if;
  return json_build_object('ok', true, 'status', v_row.status, 'handledAt', v_row.handled_at, 'doneByName', v_row.done_by_name,
    'lineRecipients', coalesce((v_line ->> 'recipients')::int, 0), 'lineError', coalesce(v_line ->> 'error', ''));
end; $$;

create or replace function public.object_cancel_set_done(p_token text, p_id bigint, p_done boolean)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid; v_acc public.toolbox_accounts%rowtype; v_row public.object_cancel_requests%rowtype;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  select * into v_acc from public.toolbox_accounts where id = v_uid;
  update public.object_cancel_requests set
    status = case when p_done then 'done' else 'pending' end,
    handled_at = case when p_done then now() else null end,
    done_by = case when p_done then v_uid else null end,
    done_by_name = case when p_done then coalesce(nullif(v_acc.name, ''), v_acc.username, '') else '' end
  where id = p_id
  returning * into v_row;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆申請'); end if;
  return json_build_object('ok', true, 'status', v_row.status, 'handledAt', v_row.handled_at, 'doneByName', v_row.done_by_name);
end; $$;

create or replace function public.object_cancel_list(p_token text, p_query text default '', p_status text default '', p_limit integer default 500)
returns json language plpgsql security definer set search_path to 'public' as $$
begin
  if admin_qa_user_id(p_token) is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  return json_build_object('ok', true, 'counts', object_cancel_counts_json(),
    'items', (select coalesce(json_agg(e::jsonb - 'username' order by i), '[]'::json)
              from json_array_elements(object_cancel_items_json(p_query, p_status, p_limit)) with ordinality t(e, i)));
end; $$;

drop function if exists public.object_cancel_can_decide(uuid);
