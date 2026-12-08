-- 星鴻註銷物件申請（解編）v2：後台密碼路徑 object_cancel_admin_update 改審核狀態也只限 邱奕棋、黃怡婷、簡為倢
-- 處長 2026-12-08 15:06：「套用 上正式版 限制成只有我們三個」
-- 變更：
--   * 新增參數 p_token（工具箱登入 token，預設 ''）。
--   * 只有「狀態會改變」時才檢查：需工具箱登入，且登入帳號在 object_cancel_can_decide 名單內。
--   * 狀態不變（只改原因／備註）→ 維持原本只檢查後台密碼。
--   * 舊的 4 參數版本刪除，避免 PostgREST 多載不明確；舊後台頁沒帶 p_token，改狀態會被擋。
-- 不動資料列、不發 LINE（狀態改變時原本就會通知送件人，邏輯不變）。

drop function if exists public.object_cancel_admin_update(text, bigint, text, text);

create or replace function public.object_cancel_admin_update(p_secret text, p_id bigint, p_status text, p_admin_note text default '', p_token text default '')
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_row public.object_cancel_requests%rowtype; v_old text; v_line json; v_uid uuid;
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  if p_status not in ('pending', 'done', 'rejected') then return json_build_object('ok', false, 'error', '狀態不正確'); end if;
  select status into v_old from public.object_cancel_requests where id = p_id;
  if found and v_old is distinct from p_status then
    v_uid := admin_qa_user_id(p_token);
    if v_uid is null then return json_build_object('ok', false, 'error', '更改審核狀態需要先登入工具箱帳號（邱奕棋、黃怡婷、簡為倢）'); end if;
    if not public.object_cancel_can_decide(v_uid) then return json_build_object('ok', false, 'error', '只有邱奕棋、黃怡婷、簡為倢可以審核解編'); end if;
  end if;
  update public.object_cancel_requests set
    status = p_status,
    admin_note = left(trim(coalesce(p_admin_note, '')), 1000),
    handled_at = case when p_status = 'pending' then null when status = p_status then handled_at else now() end,
    done_by = case when p_status = status then done_by else null end,
    done_by_name = case when p_status = status then done_by_name when p_status = 'pending' then '' else '後台' end
  where id = p_id
  returning * into v_row;
  if not found then return json_build_object('ok', false, 'error', '找不到這筆申請'); end if;
  if p_status in ('done', 'rejected') and v_old is distinct from p_status then v_line := public.object_cancel_notify_decision(p_id); end if;
  return json_build_object('ok', true, 'status', v_row.status, 'handledAt', v_row.handled_at,
    'lineRecipients', coalesce((v_line ->> 'recipients')::int, 0), 'lineError', coalesce(v_line ->> 'error', ''));
end; $$;
grant execute on function public.object_cancel_admin_update(text, bigint, text, text, text) to anon, authenticated;
