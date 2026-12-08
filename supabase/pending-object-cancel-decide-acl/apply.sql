-- 星鴻註銷物件申請（解編）：同意解編／不同意解編／撤銷決定 只限 邱奕棋、黃怡婷、簡為倢
-- 處長 2026-12-08 14:55：「只有邱奕琪黃怡婷簡為倢可以同意解編」（帳號名稱為「邱奕棋」）
-- 狀態：尚未套用。測試站與正式站共用資料庫，套用後兩邊後端同時生效。
-- 不動資料列、不發 LINE。

-- 1) 審核名單（以帳號 id 判斷，且帳號須為在職 active）
--    邱奕棋 4fcc3bee-a9ec-4781-a5db-d3048e2a4559（行政管理部・主管）
--    黃怡婷 b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69（行政管理部・主管）
--    簡為倢 5b1090c3-3404-4d11-8dec-c4c253e94e5c（桃一處・在職；停用的 jeff 帳號 32bb7a63-… 不含）
create or replace function public.object_cancel_can_decide(p_uid uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.toolbox_accounts a
    where a.id = p_uid
      and a.status = 'active'
      and a.id in (
        '4fcc3bee-a9ec-4781-a5db-d3048e2a4559'::uuid,
        'b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69'::uuid,
        '5b1090c3-3404-4d11-8dec-c4c253e94e5c'::uuid
      )
  );
$$;
revoke all on function public.object_cancel_can_decide(uuid) from public, anon, authenticated;

-- 2) 登入者審核：approve＝同意解編、reject＝不同意解編、reset＝撤銷決定
--    變更：登入檢查後加上名單檢查，不在名單一律回錯誤，不改資料、不發 LINE。其餘與線上版本相同。
create or replace function public.object_cancel_decide(p_token text, p_id bigint, p_decision text, p_note text default '')
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid; v_acc public.toolbox_accounts%rowtype; v_row public.object_cancel_requests%rowtype; v_note text; v_line json;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  if not public.object_cancel_can_decide(v_uid) then return json_build_object('ok', false, 'error', '只有邱奕棋、黃怡婷、簡為倢可以審核解編'); end if;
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

-- 3) 舊版「完成勾選」object_cancel_set_done：目前前台已不呼叫，但仍開放給登入者直接呼叫，可把案件改成同意解編／未審核。
--    變更：加上同樣的名單檢查。其餘與線上版本相同。
create or replace function public.object_cancel_set_done(p_token text, p_id bigint, p_done boolean)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid; v_acc public.toolbox_accounts%rowtype; v_row public.object_cancel_requests%rowtype;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  if not public.object_cancel_can_decide(v_uid) then return json_build_object('ok', false, 'error', '只有邱奕棋、黃怡婷、簡為倢可以審核解編'); end if;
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

-- 4) 列表多回傳 canDecide，讓前台依伺服器判斷顯示／隱藏審核按鈕。其餘與線上版本相同。
create or replace function public.object_cancel_list(p_token text, p_query text default '', p_status text default '', p_limit integer default 500)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_uid uuid;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  return json_build_object('ok', true, 'counts', object_cancel_counts_json(),
    'canDecide', public.object_cancel_can_decide(v_uid),
    'items', (select coalesce(json_agg(e::jsonb - 'username' order by i), '[]'::json)
              from json_array_elements(object_cancel_items_json(p_query, p_status, p_limit)) with ordinality t(e, i)));
end; $$;

-- 未動：object_cancel_admin_update（後台，用後台密碼，審核者記為「後台」）。見 README。
