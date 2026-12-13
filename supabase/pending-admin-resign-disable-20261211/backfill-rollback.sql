-- 還原 backfill-existing.sql 停用的帳號：只動 source='backfill'、event='disabled'、restored_at 為空、且帳號目前仍是 disabled 的。
-- status 改回停用前狀態（prev_status，即 active），不補回登入 session（本人重新登入即可）；帳號 note 的「離職自動停用」註記保留當歷程。
-- 可重複執行；不依賴 apply.sql 的函式（rollback.sql 之後也能跑），只需要紀錄表存在。
-- trigger 造成的停用（source=admin_points_staff／admin_org_leave）不在此還原，請到後台帳號管理個別重新啟用。
begin;

do $$
declare
  r record;
  v_k int := 0;
begin
  if to_regclass('public.admin_resign_disable_log') is null then
    raise notice '沒有 admin_resign_disable_log，無需還原';
    return;
  end if;
  for r in
    select l.id, l.account_id, l.name, l.username, l.prev_status
    from public.admin_resign_disable_log l
    join public.toolbox_accounts a on a.id = l.account_id
    where l.source = 'backfill'
      and l.event = 'disabled'
      and l.restored_at is null
      and a.status = 'disabled'
    order by l.id
  loop
    -- 先標 restored_at，trigger（若仍在）就不會再重複記 manual_enable
    update public.admin_resign_disable_log set restored_at = now() where id = r.id;
    update public.toolbox_accounts
       set status = coalesce(nullif(r.prev_status, ''), 'active'), reviewed_at = now()
     where id = r.account_id and status = 'disabled';
    insert into public.admin_resign_disable_log (event, source, name, account_id, username, prev_status, detail)
    values ('restored', 'backfill', r.name, r.account_id, r.username, 'disabled', 'backfill-rollback.sql 還原補停用');
    v_k := v_k + 1;
    raise notice '已還原 %（%）→ %', r.name, r.username, coalesce(nullif(r.prev_status, ''), 'active');
  end loop;
  raise notice 'backfill-rollback：還原 % 個帳號', v_k;
end $$;

commit;
