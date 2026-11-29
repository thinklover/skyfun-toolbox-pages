-- 591 上架紀錄後台：刪除紀錄（待核准，尚未套用）
-- 影響：正式與測試共用的 Supabase（xpbownhiedurytlyqszu）。只新增一個資料表（刪除備份）與一個函數，不改既有表與函數。
-- 權限：沿用後台密碼 toolbox_check_admin(p_secret)，與 sf591_listing_admin_list／admin_note 相同。
-- 安全：刪除前整列複製到 sf591_listing_logs_deleted（含刪除時間），需要時可復原；單次最多 200 筆。

create table if not exists public.sf591_listing_logs_deleted (
  like public.sf591_listing_logs including defaults,
  deleted_at timestamptz not null default now()
);
alter table public.sf591_listing_logs_deleted enable row level security; -- 無 policy＝前端讀不到

create or replace function public.sf591_listing_admin_delete(p_secret text, p_ids bigint[])
returns json
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_n int;
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then
    return json_build_object('ok', false, 'error', '沒有要刪除的紀錄');
  end if;
  if array_length(p_ids, 1) > 200 then
    return json_build_object('ok', false, 'error', '一次最多刪除 200 筆');
  end if;
  insert into public.sf591_listing_logs_deleted
    select l.*, now() from public.sf591_listing_logs l where l.id = any(p_ids);
  delete from public.sf591_listing_logs where id = any(p_ids);
  get diagnostics v_n = row_count;
  return json_build_object('ok', true, 'deleted', v_n);
end; $function$;

revoke all on function public.sf591_listing_admin_delete(text, bigint[]) from public;
grant execute on function public.sf591_listing_admin_delete(text, bigint[]) to anon, authenticated, service_role;
