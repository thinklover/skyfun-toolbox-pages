-- 還原 591 刊登到期日功能：停排程、拿掉新函數／表／欄位，並把三個既有函數換回原版。
-- 注意：會刪掉已填的到期日與通知紀錄（欄位與表一起移除）。需要留存請先匯出：
--   select id, listing_id, expires_on, plan_days, expiry_source from public.sf591_listing_logs where expires_on is not null;

begin;

select cron.unschedule(jobid) from cron.job where jobname = 'sf591-expiry-remind';

drop function if exists public.sf591_expiry_preview(text, date);
drop function if exists public.sf591_expiry_remind(boolean, date);
drop function if exists public.sf591_expiry_cases_text(jsonb, int);
drop function if exists public.sf591_line_push_uid(uuid, text);
drop function if exists public.sf591_listing_set_expiry(text, bigint, jsonb);

drop table if exists public.sf591_expiry_notice_log;
drop table if exists public.sf591_expiry_settings;

drop index if exists public.sf591_listing_logs_expiry_idx;
alter table public.sf591_listing_logs
  drop column if exists expires_on,
  drop column if exists plan_days,
  drop column if exists plan_name,
  drop column if exists expiry_source,
  drop column if exists expiry_set_at;
alter table if exists public.sf591_listing_logs_deleted
  drop column if exists expires_on,
  drop column if exists plan_days,
  drop column if exists plan_name,
  drop column if exists expiry_source,
  drop column if exists expiry_set_at;

-- 以下三個函數換回套用前的版本（2026-12-03 從資料庫讀出的原始定義）
create or replace function public.sf591_listing_admin_delete(p_secret text, p_ids bigint[])
returns json
language plpgsql
security definer
set search_path = public
as $$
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
end; $$;

create or replace function public.sf591_listing_my(p_token text, p_limit integer default 30)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
begin
  v_uid := admin_qa_user_id(p_token);
  if v_uid is null then return json_build_object('ok', false, 'error', '請先登入'); end if;
  return json_build_object('ok', true, 'items', coalesce((select json_agg(row_to_json(x)) from (
    select id, poster_name as "posterName", address, region, rent, title, kind,
      status, listing_id as "listingId", listing_url as "listingUrl",
      error_msg as "errorMsg", admin_note as "adminNote",
      started_at as "startedAt", confirmed_at as "confirmedAt",
      finished_at as "finishedAt", created_at as "createdAt"
    from public.sf591_listing_logs
    where user_id = v_uid
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 30), 100))
  ) x), '[]'::json));
end; $$;

create or replace function public.sf591_listing_admin_list(
  p_secret text, p_query text default '', p_status text default '', p_region text default '',
  p_from date default null, p_to date default null, p_limit integer default 500)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_q text := trim(coalesce(p_query, ''));
  v_s text := trim(coalesce(p_status, ''));
  v_r text := trim(coalesce(p_region, ''));
begin
  if not toolbox_check_admin(p_secret) then return json_build_object('ok', false, 'error', '後台密碼錯誤'); end if;
  if v_s <> '' and v_s not in ('started', 'awaiting_confirm', 'published', 'failed', 'abandoned', 'needs_review') then
    return json_build_object('ok', false, 'error', '狀態不正確');
  end if;

  return json_build_object(
    'ok', true,
    'counts', (select json_build_object(
      'all', count(*),
      'started', count(*) filter (where status = 'started'),
      'awaiting_confirm', count(*) filter (where status = 'awaiting_confirm'),
      'published', count(*) filter (where status = 'published'),
      'failed', count(*) filter (where status = 'failed'),
      'abandoned', count(*) filter (where status = 'abandoned'),
      'needs_review', count(*) filter (where status = 'needs_review')
    ) from public.sf591_listing_logs
      where (p_from is null or created_at::date >= p_from)
        and (p_to is null or created_at::date <= p_to)),
    'items', coalesce((select json_agg(row_to_json(x)) from (
      select id, username, user_name as "userName", team, poster_name as "posterName",
        address, region, rent, title, kind, session_id as "sessionId",
        status, listing_id as "listingId", listing_url as "listingUrl",
        error_msg as "errorMsg", admin_note as "adminNote",
        started_at as "startedAt", confirmed_at as "confirmedAt",
        finished_at as "finishedAt", created_at as "createdAt", updated_at as "updatedAt"
      from public.sf591_listing_logs
      where (v_s = '' or status = v_s)
        and (v_r = '' or region = v_r)
        and (p_from is null or created_at::date >= p_from)
        and (p_to is null or created_at::date <= p_to)
        and (v_q = '' or address ilike '%' || v_q || '%'
          or poster_name ilike '%' || v_q || '%'
          or user_name ilike '%' || v_q || '%'
          or username ilike '%' || v_q || '%'
          or team ilike '%' || v_q || '%'
          or title ilike '%' || v_q || '%'
          or listing_id ilike '%' || v_q || '%')
      order by created_at desc
      limit greatest(1, least(coalesce(p_limit, 500), 2000))
    ) x), '[]'::json)
  );
end; $$;

commit;
