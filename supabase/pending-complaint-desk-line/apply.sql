-- 客訴處理專區：登錄客訴後，LINE 通知該營業處的處長（待核准，尚未套用）
-- 不新增、不修改任何資料表；只新增一個函式，函式本身不寫入資料，只透過既有的
-- public.admin_points_line_push(姓名, 訊息) 推播 LINE（定義在 admin-points-spot-notice.sql）。
-- 依賴：public.admin_qa_user_id(token)、public.toolbox_accounts、public.admin_points_line_push。

create or replace function public.complaint_desk_notify(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_me text;
  v_team text;
  v_title text;
  v_office text := left(trim(coalesce(d->>'office', '')), 20);
  v_type text := case when d->>'type' = 'internal' then '公司內部客訴' else '中心/公會客訴' end;
  v_kind text := coalesce(d->>'kind', 'new');
  v_head text;
  v_msg text;
  v_names text[];
  v_name text;
  v_sent text[] := array[]::text[];
  v_miss text[] := array[]::text[];
  v_total int := 0;
  v_n int;
  v_err text := '';
  v_line json;
  v_place text := '';
  v_deadline text := trim(coalesce(d->>'deadline', ''));
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;

  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_me, v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;

  -- 只有行政專區／業務主管專區的人可以送（對應前台 canEnterAdminZone／canEnterBizSupervisor）
  if v_title = '工讀生'
     or not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
     )
  then
    return json_build_object('ok', false, 'error', '僅行政或業務主管可送出客訴通知');
  end if;

  if v_office = '' then
    return json_build_object('ok', false, 'error', '請先選擇處所');
  end if;

  select array_agg(distinct trim(coalesce(nullif(a.name, ''), a.username)))
    into v_names
  from public.toolbox_accounts a
  where a.status = 'active'
    and trim(coalesce(a.job_title, '')) = '營業處經理'
    and (
      trim(coalesce(a.team, '')) like '%' || v_office || '%'
      -- 北二處、北三處已合併為新北二處：帳號 team 可能還是舊寫法
      or (v_office = '新北二處' and (trim(coalesce(a.team, '')) like '%北二處%' or trim(coalesce(a.team, '')) like '%北三處%'))
    );

  if v_names is null then
    return json_build_object('ok', true, 'recipients', 0,
      'error', '找不到「' || v_office || '」的處長（營業處經理）帳號');
  end if;

  v_head := case v_kind
    when 'forward' then '📨 客訴已轉送，請處長處理'
    when 'new-forward' then '📨 新客訴（已轉送），請處長處理'
    when 'resend' then '📨 客訴通知（重新通知）'
    else '📨 新客訴，請處長留意'
  end;

  if coalesce(d->>'type', '') <> 'internal' then
    v_place := format(E'\n縣市／期數：%s・%s 期\n公會／機關：%s',
      left(trim(coalesce(d->>'city', '')), 20), left(trim(coalesce(d->>'phase', '')), 6),
      left(trim(coalesce(d->>'authority', '')), 30));
  end if;

  v_msg := format(
    E'%s\n類型：%s\n處所：%s　代管業務：%s\n媒合編號：%s%s\n地址：%s\n客訴內容：%s\n轉送主管：%s\n必須回覆時間：%s\n登錄人：%s\nhttps://toolbox.skyfunsystem.com/',
    v_head, v_type, v_office, left(trim(coalesce(d->>'agent', '')), 40),
    left(trim(coalesce(d->>'match', '')), 60), v_place,
    left(trim(coalesce(d->>'address', '')), 120),
    left(trim(coalesce(d->>'description', '')), 400),
    coalesce(nullif(left(trim(coalesce(d->>'supervisor', '')), 40), ''), '尚未轉送'),
    coalesce(nullif(replace(v_deadline, 'T', ' '), ''), '尚未設定'),
    coalesce(v_me, '')
  );

  foreach v_name in array v_names
  loop
    v_line := public.admin_points_line_push(v_name, v_msg);
    v_n := coalesce((v_line->>'recipients')::int, 0);
    if v_n > 0 then
      v_sent := v_sent || v_name;
      v_total := v_total + v_n;
    else
      v_miss := v_miss || v_name;
      if coalesce(v_line->>'error', '') <> '' then v_err := v_line->>'error'; end if;
    end if;
  end loop;

  return json_build_object(
    'ok', true,
    'recipients', v_total,
    'managers', to_json(v_sent),
    'notBound', to_json(v_miss),
    'error', case when v_total > 0 then '' else coalesce(nullif(v_err, ''), '處長尚未綁定 LINE') end
  );
end;
$function$;

revoke all on function public.complaint_desk_notify(text, jsonb) from public;
grant execute on function public.complaint_desk_notify(text, jsonb) to anon, authenticated;
