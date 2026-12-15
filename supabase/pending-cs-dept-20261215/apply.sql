-- =====================================================================
-- 星鴻工具箱「客服專區」：開放客服部（toolbox_accounts.team = '客服部'）
-- 依處長 2026-12-15 17:37 決定：
--   (1) 客訴處理：客服部可看所有處所客訴，可讀取、儲存、上傳附件、回覆公會；
--       客訴通知（complaint_desk_notify）與到期提醒預覽（complaint_desk_remind_preview）放行客服部。
--   (2) 處長代管案件移轉：客服部可看全部處長代管案件，可勾選、修改。
--
-- 影響函式（共 5 個；簽名、LANGUAGE、SECURITY DEFINER、search_path 都不變）：
--   public.complaint_desk_scope(text)
--   public.complaint_desk_save(text, jsonb)
--   public.complaint_desk_notify(text, jsonb)
--   public.complaint_desk_remind_preview(text, text)
--   public.escrow_handover_scope(text)
--
-- 部門一律取資料庫帳號表 toolbox_accounts.team（用 session token 查出），不信任前端傳來的值。
--
-- 套用前提醒：
--   * 這 5 個函式套用前的原定義已從資料庫原樣備份到 rollback.sql；要退回時執行 rollback.sql。
--   * 上線順序：先套用本檔 → 部署 Worker → 推前端。
-- =====================================================================

begin;

CREATE OR REPLACE FUNCTION public.complaint_desk_scope(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_team text;
  v_acct text;
  v_title text;
  v_over text;
  v_v public.complaint_desk_viewers%rowtype;
  v_has boolean;
  v_offs text[] := '{}';
  o text;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_me, v_team, v_acct
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null or v_acct = '工讀生' then
    return null;
  end if;

  v_title := v_acct;
  select nullif(trim(o.job_title), '') into v_over
    from public.complaint_desk_title_overrides o where o.name = v_me;
  if v_over is not null then
    v_title := v_over;
  end if;

  if exists (select 1 from public.complaint_desk_hidden_people h where h.name = v_me) then
    return jsonb_build_object('me', v_me, 'all', false, 'offices', '[]'::jsonb, 'source', 'hidden');
  end if;

  select * into v_v from public.complaint_desk_viewers where name = v_me;
  v_has := found;

  if not v_has and not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_acct in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
       or v_acct like '%行政%'
       or v_team = '客服部'
     )
  then
    return null;
  end if;

  if v_has then
    return jsonb_build_object('me', v_me, 'all', v_v.all_offices, 'offices', to_jsonb(v_v.offices), 'source', 'custom');
  end if;

  -- 20261215：客服部看全部處所（隱藏名單、後台自訂可看範圍仍然優先）
  if v_team = '客服部' then
    return jsonb_build_object('me', v_me, 'all', true, 'offices', '[]'::jsonb, 'source', 'cs-dept');
  end if;

  if v_title in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    foreach o in array public.complaint_desk_offices() loop
      if v_team like '%' || o || '%'
         or (o = '新北二處' and (v_team like '%北二處%' or v_team like '%北三處%')) then
        v_offs := v_offs || o;
      end if;
    end loop;
  end if;
  return jsonb_build_object('me', v_me, 'all', false, 'offices', to_jsonb(v_offs), 'source', 'default');
end;
$function$;

CREATE OR REPLACE FUNCTION public.complaint_desk_save(p_token text, p_case jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_scope jsonb := public.complaint_desk_scope(p_token);
  v_me text := v_scope ->> 'me';
  v_id text;
  v_old public.complaint_desk_cases%rowtype;
  v_case jsonb;
  v_old_reply jsonb;
  v_new_reply jsonb;
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_team text;
  v_title text;
  v_office text;
  v_office_canon text;
  v_is_admin boolean := false;
  v_is_sup boolean := false;
  v_r jsonb;
  v_old_r jsonb;
  v_exists boolean := false;
begin
  if v_me is null then
    return json_build_object('ok', false, 'error', '僅行政、業務主管或客服部可儲存客訴案件');
  end if;
  if p_case is null or jsonb_typeof(p_case) <> 'object' or length(p_case::text) > 100000 then
    return json_build_object('ok', false, 'error', '案件資料格式不正確');
  end if;
  v_id := trim(coalesce(p_case ->> 'id', ''));
  if v_id = '' or char_length(v_id) > 80 then
    return json_build_object('ok', false, 'error', '案件編號不正確');
  end if;
  if exists (select 1 from public.complaint_desk_deleted where id = v_id) then
    return json_build_object('ok', false, 'deleted', true, 'error', '這個案件已被後台刪除');
  end if;
  -- _ 開頭是列表時附上的欄位，不存
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into v_case
  from jsonb_each(p_case) where left(key, 1) <> '_';

  select * into v_old from public.complaint_desk_cases where id = v_id;
  v_exists := found;
  if v_exists then
    if not public.complaint_desk_can_see(v_scope, v_old.data ->> 'office', v_old.created_by_name) then
      return json_build_object('ok', false, 'forbidden', true, 'error', '你沒有這個處所案件的編輯權限');
    end if;
    -- 流程紀錄只能變多
    if jsonb_typeof(v_old.data -> 'history') = 'array' and (
         jsonb_typeof(v_case -> 'history') is distinct from 'array'
         or jsonb_array_length(v_case -> 'history') < jsonb_array_length(v_old.data -> 'history')) then
      return json_build_object('ok', false, 'error', '流程紀錄不能刪除，請重新整理頁面後再操作');
    end if;
    -- 主管回覆不能刪、修改紀錄不能變少
    if jsonb_typeof(v_old.data -> 'replies') = 'array' then
      for v_old_reply in select value from jsonb_array_elements(v_old.data -> 'replies') loop
        select r.value into v_new_reply
        from jsonb_array_elements(case when jsonb_typeof(v_case -> 'replies') = 'array' then v_case -> 'replies' else '[]'::jsonb end) r
        where r.value ->> 'id' = v_old_reply ->> 'id'
        limit 1;
        if v_new_reply is null
           or coalesce(jsonb_array_length(case when jsonb_typeof(v_new_reply -> 'versions') = 'array' then v_new_reply -> 'versions' end), 0)
              < coalesce(jsonb_array_length(case when jsonb_typeof(v_old_reply -> 'versions') = 'array' then v_old_reply -> 'versions' end), 0) then
          return json_build_object('ok', false, 'error', '主管回覆與修改紀錄不能刪除，請重新整理頁面後再操作');
        end if;
        v_new_reply := null;
      end loop;
    end if;
    v_case := jsonb_set(v_case, '{createdBy}',
      to_jsonb(coalesce(nullif(trim(v_old.data ->> 'createdBy'), ''), v_old.created_by_name, '')));
  else
    v_case := jsonb_set(v_case, '{createdBy}', to_jsonb(v_me));
  end if;

  -- ===== 20261208 flow2：後端身分檢查（不只靠前端）=====
  select trim(coalesce(a.team, '')), trim(coalesce(a.job_title, '')) into v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  v_office := trim(coalesce(v_case ->> 'office', ''));
  v_office_canon := public.complaint_desk_office_canon(v_office);
  -- 行政：行政管理部、總經理室、職稱含「行政」、全區開通名單；客服部比照行政（20261215）
  v_is_admin := v_me in ('簡為倢', '邱奕棋', '黃怡婷')
    or v_team in ('行政管理部', '總經理室')
    or v_title like '%行政%'
    or v_team = '客服部';
  -- 負責主管：名字＝案件的處所負責主管／退件收件處主管／區協理；該處處長；營業處經理／儲備處經理且處別是該處；區協理
  v_is_sup := exists (
      select 1 from unnest(array[
        v_case ->> 'supervisor',
        v_case -> 'returned' ->> 'supervisor',
        v_case -> 'returned' ->> 'director',
        case when v_exists then v_old.data ->> 'supervisor' end,
        case when v_exists then v_old.data -> 'returned' ->> 'supervisor' end,
        case when v_exists then v_old.data -> 'returned' ->> 'director' end
      ]) x(n)
      where regexp_replace(coalesce(x.n, ''), '\s+', '', 'g') = regexp_replace(v_me, '\s+', '', 'g')
        and regexp_replace(v_me, '\s+', '', 'g') <> ''
    )
    or (v_title in ('營業處經理', '儲備處經理', '儲備營業處經理') and (
         v_team like '%' || v_office_canon || '%'
         or (v_office_canon in ('北二處', '新北二處') and (v_team like '%北二處%' or v_team like '%北三處%'))
       ))
    or v_title in ('區協理', '營業區協理');

  if jsonb_typeof(v_case -> 'replies') = 'array' then
    for v_r in select value from jsonb_array_elements(v_case -> 'replies') loop
      select r.value into v_old_r
      from jsonb_array_elements(case when v_exists and jsonb_typeof(v_old.data -> 'replies') = 'array' then v_old.data -> 'replies' else '[]'::jsonb end) r
      where r.value ->> 'id' = v_r ->> 'id'
      limit 1;
      if v_old_r is null then
        -- 新增一則回覆：行政代登要是行政；主管本人回覆要是負責主管
        if coalesce((v_r ->> 'onBehalf')::boolean, false) then
          if not (v_is_admin or v_is_sup) then
            return json_build_object('ok', false, 'forbidden', true, 'error', '只有行政或這個案件的負責主管可以登錄回覆');
          end if;
        elsif not v_is_sup then
          return json_build_object('ok', false, 'forbidden', true, 'error', '只有這個案件的負責主管可以回覆；行政請用「代主管登錄回覆」');
        end if;
      elsif v_old_r is distinct from v_r then
        -- 修改／恢復／撤回：原本的回覆人或行政
        if not (v_is_admin or (coalesce(v_old_r ->> 'by', '') <> '' and v_old_r ->> 'by' = v_me)) then
          return json_build_object('ok', false, 'forbidden', true, 'error', '只有原本的回覆人或行政可以修改、恢復或撤回這則回覆');
        end if;
      end if;
      v_old_r := null;
    end loop;
  end if;

  insert into public.complaint_desk_cases as c (id, data, created_by_name, updated_by_name)
  values (v_id, v_case, v_me, v_me)
  on conflict (id) do update
    set data = excluded.data,
        updated_by_name = excluded.updated_by_name,
        updated_at = now();
  return json_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.complaint_desk_notify(p_token text, p_data jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- 只有行政專區／業務主管專區的人或客服部可以送（對應前台 canEnterAdminZone／canEnterBizSupervisor；客服部 20261215 開放）
  if v_title = '工讀生'
     or not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
       or v_team = '客服部'
     )
  then
    return json_build_object('ok', false, 'error', '僅行政、業務主管或客服部可送出客訴通知');
  end if;

  if v_office = '' then
    return json_build_object('ok', false, 'error', '請先選擇處所');
  end if;

  -- 與到期提醒共用同一個收件人邏輯：營業處 → 該處營業處經理；部門（租賃管理部）→ complaint_desk_dept_contacts 指定的人
  v_names := public.complaint_desk_office_managers(v_office);

  if coalesce(array_length(v_names, 1), 0) = 0 then
    return json_build_object('ok', true, 'recipients', 0,
      'error', '找不到「' || v_office || '」的通知對象帳號（處長或部門窗口）');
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

CREATE OR REPLACE FUNCTION public.complaint_desk_remind_preview(p_token text, p_at text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_team text;
  v_title text;
  v_now timestamptz;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select trim(coalesce(a.team, '')), trim(coalesce(a.job_title, ''))
    into v_team, v_title
  from public.toolbox_accounts a where a.id = v_uid;
  if v_title = '工讀生'
     or not (
       v_team in ('行政管理部', '總經理室')
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
       or v_title like '%行政%'
       or v_team = '客服部'
     )
  then
    return json_build_object('ok', false, 'error', '僅行政、業務主管或客服部可預覽到期提醒');
  end if;
  v_now := public.complaint_desk_parse_deadline(p_at);
  if v_now is null then v_now := now(); end if;
  return public.complaint_desk_remind_due(true, v_now);
end;
$function$;

CREATE OR REPLACE FUNCTION public.escrow_handover_scope(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_me text;
  v_title text;
  v_team text;
  v_all boolean;
begin
  if v_uid is null then
    return null;
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.job_title, '')), trim(coalesce(a.team, ''))
    into v_me, v_title, v_team
  from public.toolbox_accounts a where a.id = v_uid;
  if v_me is null then
    return null;
  end if;
  v_all := v_me in ('簡為倢', '邱奕棋', '黃怡婷') or v_team = '客服部';
  if not v_all and v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理') then
    return null;
  end if;
  return jsonb_build_object('me', v_me, 'all', v_all);
end;
$function$;

commit;
