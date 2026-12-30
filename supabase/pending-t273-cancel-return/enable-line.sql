-- T-273 續：開啟「退回補正 LINE 通知送件人」開關（獨立步驟）
-- 時機：apply-round2.sql 套用、測試完成後，上正式版時才執行（為倢 2026-12-30 09:56）。
-- 只改 public.object_cancel_return_settings 這一列（T-273 自己的設定表），不動其他任何東西。
-- 開啟後：三位審核人退回時，object_cancel_return 會用 line_settings.channel_access_token
-- 發 LINE 給送件人已綁定的 line_bindings（與「不同意解編」通知送件人同一套機制）。
-- 關閉：把下方 'true' 改成 'false' 再執行一次（或執行 rollback-round2.sql 的關閉段）。

begin;

-- 防呆：必須已套用第二輪（object_cancel_can_return 會呼叫 object_cancel_can_decide＝三位審核人版本）
do $$
begin
  if to_regclass('public.object_cancel_return_settings') is null
     or to_regprocedure('public.object_cancel_return(text, bigint, text)') is null
     or to_regprocedure('public.object_cancel_can_return(uuid)') is null then
    raise exception 'T-273：尚未套用退回補正函式，請先套用 apply-round2.sql';
  end if;
  if position('object_cancel_can_decide' in pg_get_functiondef('public.object_cancel_can_return(uuid)'::regprocedure)) = 0 then
    raise exception 'T-273：object_cancel_can_return 還是第一輪版本，請先套用 apply-round2.sql 再開 LINE';
  end if;
end $$;

insert into public.object_cancel_return_settings (key, value, updated_at) values ('return_line_enabled', 'true', now())
on conflict (key) do update set value = 'true', updated_at = now();

commit;

-- 檢查（唯讀）：
select key, value, updated_at from public.object_cancel_return_settings where key = 'return_line_enabled';  -- value = true
