-- 財會前台一鍵下載紀錄（待核准後套用）
-- 表：fin_report_downloads
-- RPC：fin_report_log_download(p_token, p_id) → {ok, at, userName}

create table if not exists public.fin_report_downloads (
  id bigserial primary key,
  report_id bigint not null references public.fin_reports(id) on delete cascade,
  user_id uuid not null,
  user_name text not null default '',
  downloaded_at timestamptz not null default now()
);

create index if not exists fin_report_downloads_report_id_idx
  on public.fin_report_downloads (report_id, downloaded_at desc);

create index if not exists fin_report_downloads_user_id_idx
  on public.fin_report_downloads (user_id, downloaded_at desc);

comment on table public.fin_report_downloads is '財會前台一鍵下載紀錄：誰、何時、哪一案';

create or replace function public.fin_report_log_download(p_token text, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_name text;
  v_at timestamptz := now();
  v_exists boolean;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.fin_report_is_finance(v_uid) then
    return json_build_object('ok', false, 'error', '僅財務可視人員可記錄下載');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '缺少回報序號');
  end if;

  select exists(select 1 from public.fin_reports r where r.id = p_id) into v_exists;
  if not v_exists then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  v_name := public.fin_report_finance_actor_name(v_uid);

  insert into public.fin_report_downloads (report_id, user_id, user_name, downloaded_at)
  values (p_id, v_uid, v_name, v_at);

  return json_build_object(
    'ok', true,
    'at', v_at,
    'userName', v_name,
    'reportId', p_id
  );
end;
$$;

revoke all on function public.fin_report_log_download(text, bigint) from public;
grant execute on function public.fin_report_log_download(text, bigint) to anon, authenticated;

notify pgrst, 'reload schema';
