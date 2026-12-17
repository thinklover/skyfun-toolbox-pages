-- T-163 管理辦法「閱畢知悉」前台名單 v2（2026-12-18 為倢：「閱畢知悉只要處經理跟區協理」）
-- 尚未套用；需簡為倢明確說「套用」後才可在共用資料庫 xpbownhiedurytlyqszu 執行。
--
-- 背景：v1（5ceacba，應閱＝有行政／業務主管專區權限的 81 人）已於 2026-12-17 依「好了套用」套用。
-- 本檔 v2 只用 create or replace 覆蓋同名函式，可重複執行：
--   1) toolbox_doc_ack_audience()：應閱名單收斂為在職、真實姓名（排除測試帳號）、非工讀生，
--      且職稱精確為 營業處經理／處經理／儲備處經理／營業區協理／區協理，
--      並排除為倢指定 6 人（2026-12-18 01:1x「陳美睿 蘇崇瑋 許子瑋 張孟提 邱奕澤 林呈錡都拿掉」；資料庫寫法 許子緯、張孟緹）。
--   2) toolbox_doc_ack_viewer(p_uid)：誰可以看已閱／未閱名單＝應閱者，加上原本有行政專區或業務主管專區權限的在職同仁（v1 的規則）。
--   3) toolbox_doc_ack_status(p_token, p_doc_id)：權限改看 viewer；回應閱名單、閱畢紀錄，另加 mustAck（登入者是否應閱）。
-- 寫入仍沿用既有 toolbox_notice_ack_set（只記本人、不重複），不建表、不改表、不刪任何閱畢紀錄。

begin;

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
     and trim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '營業區協理', '區協理')
     and trim(coalesce(a.name, '')) not in ('陳美睿', '蘇崇瑋', '許子緯', '張孟緹', '邱奕澤', '林呈錡');
$function$;

revoke all on function public.toolbox_doc_ack_audience() from public, anon, authenticated;

-- 可看名單：應閱者＋原本有行政專區或業務主管專區權限的在職同仁（同前端 canEnterAdminZone／canEnterBizSupervisor 與 v1 規則）
create or replace function public.toolbox_doc_ack_viewer(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select exists (
    select 1
      from public.toolbox_accounts a
     where a.id = p_uid
       and a.status = 'active'
       and public.toolbox_real_name_ok(trim(coalesce(a.name, '')))
       and trim(coalesce(a.job_title, '')) <> '工讀生'
       and (
         trim(coalesce(a.name, '')) in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳', '賴言甫', '曹心彤')
         or trim(coalesce(a.team, '')) in ('行政管理部', '總經理室')
         or trim(coalesce(a.job_title, '')) in ('營業處經理', '處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
         or coalesce(a.job_title, '') like '%行政%'
       )
  );
$function$;

revoke all on function public.toolbox_doc_ack_viewer(uuid) from public, anon, authenticated;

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
  if not public.toolbox_doc_ack_viewer(v_uid) then
    return json_build_object('ok', false, 'forbidden', true, 'error', '無權限檢視閱畢名單');
  end if;
  return json_build_object(
    'ok', true,
    'id', v_id,
    'me', v_uid,
    'mustAck', exists (select 1 from public.toolbox_doc_ack_audience() u where u.id = v_uid),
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
