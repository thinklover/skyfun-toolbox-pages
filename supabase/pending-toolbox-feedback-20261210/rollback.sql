-- 工具箱「意見回饋」完整還原（apply.sql 的反向）。可重複執行。
-- 注意：會刪除 toolbox_feedback 與 toolbox_feedback_deleted_log 兩張表（含全部意見回饋資料與刪除備份），
-- 需要保留資料請先匯出（見 README.md）。
-- Storage bucket 只在裡面沒有任何物件時才刪除；有物件時保留並 raise notice（手動清理方式見 README.md）。

begin;

drop function if exists public.toolbox_feedback_admin_delete(text, bigint);
drop function if exists public.toolbox_feedback_admin_update(text, bigint, text, text);
drop function if exists public.toolbox_feedback_admin_list(text, int);
drop function if exists public.toolbox_feedback_submit(text, text, text, text, jsonb, text, text, text);
drop function if exists public.toolbox_feedback_prepare_upload(text, text);

drop table if exists public.toolbox_feedback_deleted_log;
drop table if exists public.toolbox_feedback;

drop policy if exists toolbox_feedback_anon_insert on storage.objects;
drop policy if exists toolbox_feedback_public_read on storage.objects;

do $$
declare
  v_n bigint;
begin
  if exists (select 1 from storage.buckets where id = 'toolbox-feedback') then
    select count(*) into v_n from storage.objects where bucket_id = 'toolbox-feedback';
    if v_n = 0 then
      delete from storage.buckets where id = 'toolbox-feedback';
    else
      raise notice 'storage bucket toolbox-feedback 內仍有 % 個物件，保留 bucket（請依 README 手動清理後再刪除）', v_n;
    end if;
  end if;
end;
$$;

commit;
