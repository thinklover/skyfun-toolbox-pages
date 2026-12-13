-- 財會專區：「已退回」案件直接「修改／補件」（處長 12/10 15:25「直接在已退回那邊加按鈕讓他們修改補件」）
-- 狀態：未套用，待處長說「套用」。
-- 新增：fin_report_can_edit_rejected(uuid, fin_reports)（內部，不開放 anon/authenticated）、
--       fin_report_get_for_edit(text, bigint)、fin_report_resubmit_edit(text, bigint, jsonb)。
-- 修迴歸：fin_report_submit 以 supabase/fin-report-company-compare.sql 現行全文為底（＝共用 DB 現行，body md5 一致），
--         只在附件 insert 之後、組 LINE 訊息之前加一段 originSerial 翻轉；其他一字不改。
-- 回滾：rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. 可否修改補件：status＝rejected，填寫人帳號存在，呼叫者在職，
--    且（本人／填寫人是呼叫者的代理對象／填寫人是呼叫者的組員）。
--    不含管轄地區（viaArea 只能看）；財務／總經理室不因 can_view_all 自動可改。
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_can_edit_rejected(p_uid uuid, p_row public.fin_reports)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    p_uid is not null
    and coalesce(nullif(p_row.status, ''), 'submitted') = 'rejected'
    and p_row.user_id is not null
    and exists (
      select 1 from public.toolbox_accounts me
      where me.id = p_uid and me.status = 'active'
    )
    and (
      p_row.user_id = p_uid
      or exists (
        select 1 from public.toolbox_accounts o
        where o.id = p_row.user_id
          and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') <> ''
          and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') = any (public.fin_report_proxy_names(p_uid))
      )
      or exists (
        select 1 from public.toolbox_accounts o
        where o.id = p_row.user_id
          and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') <> ''
          and regexp_replace(coalesce(o.name, ''), '\s', '', 'g') = any (public.fin_report_leader_members(p_uid))
      )
    ),
    false
  );
$$;

revoke all on function public.fin_report_can_edit_rejected(uuid, public.fin_reports) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. 取得退件案件（含 payload、附件、退件原因）供「修改／補件」視窗使用
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_get_for_edit(p_token text, p_id bigint)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  r public.fin_reports;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  select * into r from public.fin_reports where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if coalesce(nullif(r.status, ''), 'submitted') <> 'rejected' then
    return json_build_object('ok', false, 'error', '此案件目前不是退件狀態，無法修改補件');
  end if;
  if not public.fin_report_can_edit_rejected(v_uid, r) then
    return json_build_object('ok', false, 'error', '只有填寫人本人、代理人或組長可以修改補件');
  end if;
  return json_build_object('ok', true, 'row', public.fin_report_row_json(r));
end;
$$;

grant execute on function public.fin_report_get_for_edit(text, bigint) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. 修改補件送出：改原單欄位、增刪附件、寫 editHistory，狀態改 resubmitted，推播財務
--    p_data = {payload:{…}, removeFileIds:[…], files:[{path,url,name,kind}…], note:'…'}
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_resubmit_edit(p_token text, p_id bigint, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  c_url_prefix constant text := 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/';
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := case when jsonb_typeof(p_data) = 'object' then p_data else '{}'::jsonb end;
  r public.fin_reports;
  v_new public.fin_reports;
  v_by text;
  v_old jsonb;
  v_payload jsonb;
  v_in jsonb;
  v_key text;
  v_val jsonb;
  v_clean jsonb;
  v_old_txt text;
  v_new_txt text;
  v_changed jsonb := '[]'::jsonb;
  v_changed_n int := 0;
  v_note text := left(btrim(coalesce(d->>'note', '')), 500);
  v_rm_ids bigint[] := '{}'::bigint[];
  v_rm_n int := 0;
  v_cur_n int := 0;
  v_files jsonb := '[]'::jsonb;
  v_item jsonb;
  v_url text;
  v_add_n int := 0;
  v_hist jsonb;
  v_now timestamptz := now();
  v_msg text;
  v_line json;
  v_line_err text := '';
  v_line_n int := 0;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if p_id is null or p_id <= 0 then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;

  select * into r from public.fin_reports where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到此回報單');
  end if;
  if coalesce(nullif(r.status, ''), 'submitted') <> 'rejected' then
    return json_build_object('ok', false, 'error', '此案件目前不是退件狀態，無法修改補件');
  end if;
  if not public.fin_report_can_edit_rejected(v_uid, r) then
    return json_build_object('ok', false, 'error', '只有填寫人本人、代理人或組長可以修改補件');
  end if;

  select btrim(coalesce(nullif(btrim(coalesce(a.name, '')), ''), a.username, ''))
    into v_by
  from public.toolbox_accounts a where a.id = v_uid;

  -- ① 先驗證全部輸入（任何 return 都會 commit，所以驗證完才可以動資料）

  -- 新增附件
  if d ? 'files' and jsonb_typeof(d->'files') = 'array' then
    if jsonb_array_length(d->'files') > 8 then
      return json_build_object('ok', false, 'error', '一次最多補傳 8 個附件');
    end if;
    for v_item in select * from jsonb_array_elements(d->'files')
    loop
      v_url := btrim(coalesce(case when jsonb_typeof(v_item) = 'object' then v_item->>'url' end, ''));
      if v_url = '' or left(v_url, length(c_url_prefix)) <> c_url_prefix or length(v_url) > 500 then
        return json_build_object('ok', false, 'error', '附件網址不正確');
      end if;
      v_files := v_files || jsonb_build_array(jsonb_build_object(
        'path', left(btrim(coalesce(v_item->>'path', '')), 300),
        'url', v_url,
        'name', left(coalesce(nullif(btrim(coalesce(v_item->>'name', '')), ''), '附件'), 120),
        'kind', case when coalesce(v_item->>'kind', '') = 'image' then 'image' else 'file' end
      ));
    end loop;
  end if;
  v_add_n := jsonb_array_length(v_files);

  -- 要移除的附件：只算屬於這張單的
  if d ? 'removeFileIds' and jsonb_typeof(d->'removeFileIds') = 'array' then
    select coalesce(array_agg(distinct f.id), '{}'::bigint[])
      into v_rm_ids
    from jsonb_array_elements(d->'removeFileIds') e
    join public.fin_report_files f
      on f.report_id = r.id
     and (e #>> '{}') ~ '^[0-9]{1,18}$'
     and f.id = (e #>> '{}')::bigint;
  end if;
  v_rm_n := coalesce(array_length(v_rm_ids, 1), 0);

  select count(*) into v_cur_n from public.fin_report_files f where f.report_id = r.id;
  if v_cur_n - v_rm_n + v_add_n > 40 then
    return json_build_object('ok', false, 'error', '此案件附件已達上限（40 個），請先移除不需要的附件');
  end if;

  -- payload 合併：以原 payload 為底，只覆蓋純量欄位
  v_old := case when jsonb_typeof(r.payload) = 'object' then r.payload else '{}'::jsonb end;
  v_payload := v_old;
  v_in := case when jsonb_typeof(d->'payload') = 'object' then d->'payload' else '{}'::jsonb end;
  for v_key, v_val in select key, value from jsonb_each(v_in)
  loop
    if v_key in ('companyCompare', 'systemDataPendingFix', 'editHistory', 'resubmittedAt') then
      continue;
    end if;
    if v_key !~ '^[A-Za-z][A-Za-z0-9_]{0,60}$' then
      continue;
    end if;
    v_clean := null;
    if jsonb_typeof(v_val) = 'string' then
      v_clean := to_jsonb(left(v_val #>> '{}', 500));
    elsif jsonb_typeof(v_val) in ('number', 'boolean') then
      v_clean := v_val;
    elsif jsonb_typeof(v_val) = 'array' then
      -- 只接受字串（或數字）陣列；含 object／array／null 的整個忽略
      if not exists (
        select 1 from jsonb_array_elements(v_val) e
        where jsonb_typeof(e) not in ('string', 'number')
      ) then
        select coalesce(jsonb_agg(to_jsonb(left(e #>> '{}', 100)) order by o), '[]'::jsonb)
          into v_clean
        from jsonb_array_elements(v_val) with ordinality as t(e, o)
        where o <= 30;
      end if;
    end if;
    if v_clean is null then
      continue; -- object／null／不合格陣列：保留原值
    end if;
    -- 舊值若是 object（例如非預期的結構），不讓純量覆蓋
    if jsonb_typeof(v_old->v_key) = 'object' then
      continue;
    end if;

    v_old_txt := case
      when v_old->v_key is null or jsonb_typeof(v_old->v_key) = 'null' then ''
      when jsonb_typeof(v_old->v_key) = 'array' then
        coalesce((select string_agg(e #>> '{}', '、' order by o)
                  from jsonb_array_elements(v_old->v_key) with ordinality as t(e, o)), '')
      else v_old->>v_key
    end;
    v_new_txt := case
      when jsonb_typeof(v_clean) = 'array' then
        coalesce((select string_agg(e #>> '{}', '、' order by o)
                  from jsonb_array_elements(v_clean) with ordinality as t(e, o)), '')
      else v_clean #>> '{}'
    end;
    if v_old_txt is distinct from v_new_txt then
      v_payload := jsonb_set(v_payload, array[v_key], v_clean, true);
      if v_changed_n < 60 then
        v_changed := v_changed || jsonb_build_array(jsonb_build_object(
          'key', v_key, 'from', left(v_old_txt, 200), 'to', left(v_new_txt, 200)
        ));
      end if;
      v_changed_n := v_changed_n + 1;
    end if;
  end loop;

  if v_changed_n = 0 and v_add_n = 0 and v_rm_n = 0 and v_note = '' then
    return json_build_object('ok', false, 'error', '請修改欄位或補傳附件，再按送出');
  end if;

  -- ② 寫入
  v_hist := case when jsonb_typeof(v_old->'editHistory') = 'array' then v_old->'editHistory' else '[]'::jsonb end;
  v_hist := v_hist || jsonb_build_array(jsonb_build_object(
    'at', to_jsonb(v_now),
    'by', coalesce(v_by, ''),
    'rejectReason', coalesce(r.reject_reason, ''),
    'rejectedAt', to_jsonb(r.rejected_at),
    'note', v_note,
    'changed', v_changed,
    'addedFiles', v_add_n,
    'removedFiles', v_rm_n
  ));
  select coalesce(jsonb_agg(e order by o), '[]'::jsonb)
    into v_hist
  from jsonb_array_elements(v_hist) with ordinality as t(e, o)
  where o > jsonb_array_length(v_hist) - 10;
  v_payload := jsonb_set(v_payload, '{editHistory}', v_hist, true);
  v_payload := jsonb_set(v_payload, '{resubmittedAt}', to_jsonb(v_now), true);

  if v_rm_n > 0 then
    delete from public.fin_report_files f where f.report_id = r.id and f.id = any (v_rm_ids);
  end if;
  for v_item in select * from jsonb_array_elements(v_files)
  loop
    insert into public.fin_report_files (report_id, path, name, kind, public_url)
    values (r.id, v_item->>'path', v_item->>'name', v_item->>'kind', v_item->>'url');
  end loop;

  -- reject_reason／rejected_at／rejected_by、handled_*、line_* 保留不動
  update public.fin_reports
     set payload = v_payload,
         status = 'resubmitted'
   where id = r.id
  returning * into v_new;

  begin
    v_msg := format(
      E'【財務回報・退件補件】#%s %s\n地址：%s\n填表人：%s\n修改欄位：%s 項；新增附件：%s 個\n補件說明：%s\n時間：%s\n請至工具箱後台查看：\nhttps://toolbox.skyfunsystem.com/admin/fin-report-dashboard.html',
      r.id,
      coalesce(r.issue_type, ''),
      coalesce(nullif(btrim(coalesce(v_payload->>'address', '')), ''), nullif(btrim(coalesce(v_payload->>'clientInfo', '')), ''), '（未填）'),
      coalesce(nullif(r.user_name, ''), r.full_name, ''),
      v_changed_n,
      v_add_n,
      coalesce(nullif(v_note, ''), '（無）'),
      to_char(v_now at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI')
    );
    v_line := public.fin_report_push_finance(v_msg);
    v_line_err := coalesce(v_line->>'error', '');
    v_line_n := coalesce((v_line->>'recipients')::int, 0);
  exception when others then
    v_line_err := left(coalesce(sqlerrm, 'LINE 推播失敗'), 300);
    v_line_n := 0;
  end;

  return json_build_object(
    'ok', true,
    'id', r.id,
    'status', 'resubmitted',
    'row', public.fin_report_row_json(v_new),
    'line', json_build_object(
      'ok', v_line_err = '',
      'recipients', v_line_n,
      'error', nullif(v_line_err, '')
    )
  );
end;
$$;

grant execute on function public.fin_report_resubmit_edit(text, bigint, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. 修迴歸：fin_report_submit（現行全文＋originSerial 翻轉一段）
-- ---------------------------------------------------------------------------
create or replace function public.fin_report_submit(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_user_name text;
  v_full text := left(trim(coalesce(d->>'fullName', '')), 40);
  v_office text := left(trim(coalesce(d->>'office', '')), 40);
  v_type text := left(trim(coalesce(d->>'issueType', '')), 80);
  v_payload jsonb := coalesce(d->'payload', '{}'::jsonb);
  v_files jsonb := coalesce(d->'files', '[]'::jsonb);
  v_item jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_n int := 0;
  v_id bigint;
  v_msg text;
  v_line json;
  v_line_err text := '';
  v_line_n int := 0;
  v_cmp jsonb;
  v_field jsonb;
  v_key text;
  v_need_cmp boolean := false;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username))
    into v_user_name
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_user_name, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名，請聯絡管理員');
  end if;
  if v_full = '' then return json_build_object('ok', false, 'error', '請填姓名全名'); end if;
  if v_office = '' then return json_build_object('ok', false, 'error', '請選案件所屬處所'); end if;
  if v_type not in (
    '社宅包租金流相關(進件、解約或資料異動)',
    '社宅租金及款項處理',
    '社宅催收管理相關問題',
    '補件與資料查詢',
    '金流明細表調閱申請',
    '止付通知',
    '一般宅金流相關(進件、解約)',
    '商辦部'
  ) then
    return json_build_object('ok', false, 'error', '請選擇回報問題');
  end if;

  v_need_cmp := v_type is distinct from '商辦部';
  if v_need_cmp then
    v_cmp := v_payload->'companyCompare';
    if v_cmp is null or jsonb_typeof(v_cmp) <> 'object' then
      return json_build_object('ok', false, 'error', '請先按「比對」核對公司系統後再送出');
    end if;
    if nullif(trim(coalesce(v_cmp->>'comparedAt', '')), '') is null then
      return json_build_object('ok', false, 'error', '比對紀錄不完整，請重新比對');
    end if;
    if coalesce((v_cmp->>'allOk')::boolean, false) is not true then
      return json_build_object('ok', false, 'error', '尚有欄位與公司系統不符，無法送出');
    end if;
    if v_cmp ? 'fields' and jsonb_typeof(v_cmp->'fields') = 'object' then
      for v_key, v_field in
        select key, value from jsonb_each(v_cmp->'fields')
      loop
        if coalesce((v_field->>'ok')::boolean, false) is true then
          continue;
        end if;
        if coalesce((v_field->>'override')::boolean, false) is not true
           or nullif(trim(coalesce(v_field->>'overrideNote', '')), '') is null then
          return json_build_object('ok', false, 'error', '不符欄位須勾選「公司系統資料有誤」並填說明');
        end if;
      end loop;
    end if;
    if coalesce((v_cmp->>'systemDataPendingFix')::boolean, false) then
      v_payload := jsonb_set(v_payload, '{systemDataPendingFix}', 'true'::jsonb, true);
    end if;
  end if;

  if jsonb_typeof(v_files) = 'array' then
    for v_item in select * from jsonb_array_elements(v_files)
    loop
      if v_n >= 20 then exit; end if;
      if nullif(trim(coalesce(v_item->>'url', '')), '') is null
         and nullif(trim(coalesce(v_item->>'path', '')), '') is null then
        continue;
      end if;
      v_clean := v_clean || jsonb_build_array(jsonb_build_object(
        'path', left(trim(coalesce(v_item->>'path', '')), 300),
        'url', left(trim(coalesce(v_item->>'url', '')), 500),
        'name', left(trim(coalesce(v_item->>'name', '附件')), 120),
        'kind', case when coalesce(v_item->>'kind', '') = 'image' then 'image' else 'file' end
      ));
      v_n := v_n + 1;
    end loop;
  end if;

  insert into public.fin_reports (
    user_id, user_name, full_name, office, issue_type, payload
  ) values (
    v_uid, v_user_name, v_full, v_office, v_type, v_payload
  )
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(v_clean)
  loop
    insert into public.fin_report_files (report_id, path, name, kind, public_url)
    values (
      v_id,
      coalesce(v_item->>'path', ''),
      coalesce(v_item->>'name', '附件'),
      coalesce(v_item->>'kind', 'file'),
      coalesce(v_item->>'url', '')
    );
  end loop;

  -- 12/10 修迴歸：舊「補件」表單（payload.originSerial＝原退件單號）送出時，把填寫人本人的原退件單改為 resubmitted
  if coalesce(v_payload->>'originSerial', '') ~ '^[0-9]+$'
     and length(v_payload->>'originSerial') <= 18 then
    update public.fin_reports
       set status = 'resubmitted'
     where id = (v_payload->>'originSerial')::bigint
       and status = 'rejected'
       and user_id = v_uid;
  end if;

  v_msg := format(
    E'【財務回報】%s\n填表人：%s\n姓名：%s\n處所：%s\n時間：%s\n請至工具箱後台下載附件：\nhttps://toolbox.skyfunsystem.com/admin/fin-report-dashboard.html',
    v_type,
    v_user_name,
    v_full,
    v_office,
    to_char(now() at time zone 'Asia/Taipei', 'YYYY/MM/DD HH24:MI')
  );
  v_line := public.fin_report_push_finance(v_msg);
  v_line_err := coalesce(v_line->>'error', '');
  v_line_n := coalesce((v_line->>'recipients')::int, 0);

  return json_build_object(
    'ok', true,
    'id', v_id,
    'line', json_build_object(
      'ok', v_line_err = '',
      'error', nullif(v_line_err, ''),
      'recipients', v_line_n
    )
  );
end;
$$;

notify pgrst, 'reload schema';

commit;
