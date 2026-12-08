-- 還原 v2：object_cancel_admin_update 回到 v2 套用前的線上版本（4 參數，只檢查後台密碼）
-- 套用前指紋 md5(pg_get_functiondef) = 439c11c99f41c9857a832f39ed39dd46
-- 注意：若後台頁已改成帶 p_token，還原後多帶的 p_token 會找不到函式；請一併還原後台頁（git revert）。

drop function if exists public.object_cancel_admin_update(text, bigint, text, text, text);

create or replace function public.object_cancel_admin_update(p_secret text, p_id bigint, p_status text, p_admin_note text default '')
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_row public.object_cancel_requests%rowtype; v_old text; v_line json;
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  if p_status not in ('pending', 'done', 'rejected') then return json_build_object('ok', false, 'error', '狀態不正確'); end if;
  select status into v_old from public.object_cancel_requests where id = p_id;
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
grant execute on function public.object_cancel_admin_update(text, bigint, text, text) to anon, authenticated;
