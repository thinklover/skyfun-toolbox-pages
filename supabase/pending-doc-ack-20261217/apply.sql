-- T-163 管理辦法「閱畢知悉」前台名單（尚未套用；需簡為倢明確說「套用」後才可在共用資料庫 xpbownhiedurytlyqszu 執行）
--
-- 寫入沿用既有機制，不改：toolbox_notice_ack（表）＋ toolbox_notice_ack_set(p_token, p_notice_id)
--   · 只會以 token 對應的登入者本人寫入（user_id 由 token 決定），on conflict do nothing → 不重複、不能代簽或覆蓋別人
--   · 本次文件代碼：secretary-policy-1151012（換新版時改代碼即可重新計算）
-- 本檔只新增「唯讀」函式：
--   1) toolbox_doc_ack_audience()：應閱名單（內部用，不開放 anon／authenticated 直接呼叫）
--   2) toolbox_doc_ack_status(p_token, p_doc_id)：前台用，回應閱名單與該文件的閱畢紀錄
-- 不建表、不改表、不改既有函式；可重複執行。

begin;

-- 應閱名單：在職（status = active）、真實姓名（排除測試帳號）、非工讀生，且有行政專區或業務主管專區權限
-- （規則與前端 js/toolbox-auth.js canEnterAdminZone() ／ canEnterBizSupervisor() 一致）
create or replace function public.toolbox_doc_ack_audience()
returns table (id uuid, name text, team text, job_title text)
language sql
stable
security definer
set search_path = public
as $function$
  select a.id,
         trim(coalesce(nullif(a.name, ''), a.username)) as name,
         trim(coalesce(a.team, '')) as team,
         trim(coalesce(a.job_title, '')) as job_title
    from public.toolbox_accounts a
   where a.status = 'active'
     and public.toolbox_real_name_ok(trim(coalesce(a.name, '')))
     and trim(coalesce(a.job_title, '')) <> '工讀生'
     and (
       trim(coalesce(a.name, '')) in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳', '賴言甫', '曹心彤')
       or trim(coalesce(a.team, '')) in ('行政管理部', '總經理室')
       or trim(coalesce(a.job_title, '')) in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or coalesce(a.job_title, '') like '%行政%'
     );
$function$;

revoke all on function public.toolbox_doc_ack_audience() from public, anon, authenticated;

create or replace function public.toolbox_doc_ack_status(p_token text, p_doc_id text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_id text := trim(coalesce(p_doc_id, ''));
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if v_id not in ('secretary-policy-1151012') then
    return json_build_object('ok', false, 'error', '文件代碼錯誤');
  end if;
  -- 只有應閱名單內的人看得到名單
  if not exists (select 1 from public.toolbox_doc_ack_audience() u where u.id = v_uid) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '無權限檢視閱畢名單');
  end if;
  return json_build_object(
    'ok', true,
    'id', v_id,
    'me', v_uid,
    'users', coalesce((
      select json_agg(json_build_object('id', u.id, 'name', u.name, 'team', u.team, 'title', u.job_title)
        order by u.team, u.name)
      from public.toolbox_doc_ack_audience() u
    ), '[]'::json),
    'acks', coalesce((
      select json_agg(json_build_object('userId', k.user_id, 'name', k.user_name, 'team', k.team, 'at', k.acked_at)
        order by k.acked_at)
      from public.toolbox_notice_ack k
      where k.notice_id = v_id
    ), '[]'::json)
  );
end;
$function$;

grant execute on function public.toolbox_doc_ack_status(text, text) to anon, authenticated;

commit;
