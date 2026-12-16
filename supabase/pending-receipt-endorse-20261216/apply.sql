-- 領據照會完成：業務主管送出處長照會登記，寫入既有 fin_reports（issue_type = 領據照會完成）。
-- 不改 fin_report_submit，避免動到公司系統比對與其他財會類型。
-- 財會後台 fin_report_admin_list、財會介面 fin_report_list_for_finance 本來就列出全部類型，不用改查詢。

begin;

create or replace function public.fin_report_submit_receipt_endorse(p_token text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_name text;
  v_team text;
  v_title text;
  v_user_name text;
  v_status text;
  v_supervisor text := left(btrim(coalesce(d->>'supervisor', '')), 40);
  v_address text := left(btrim(coalesce(d->>'address', '')), 200);
  v_lessor text := left(btrim(coalesce(d->>'lessor', '')), 40);
  v_lessee text := left(btrim(coalesce(d->>'lessee', '')), 40);
  v_date text := btrim(coalesce(d->>'endorseDate', ''));
  v_time text := btrim(coalesce(d->>'endorseTime', ''));
  v_note text := left(btrim(coalesce(d->>'note', '')), 500);
  v_office text;
  v_payload jsonb;
  v_id bigint;
  v_msg text;
  v_line json;
  v_line_err text := '';
  v_line_n int := 0;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;

  select
    trim(coalesce(a.name, '')),
    trim(coalesce(a.team, '')),
    trim(coalesce(a.job_title, '')),
    trim(coalesce(nullif(a.name, ''), a.username)),
    a.status
  into v_name, v_team, v_title, v_user_name, v_status
  from public.toolbox_accounts a
  where a.id = v_uid;

  if coalesce(v_status, '') <> 'active' then
    return json_build_object('ok', false, 'error', '帳號未啟用');
  end if;
  if coalesce(v_user_name, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名，請聯絡管理員');
  end if;
  if coalesce(v_team, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有處別，請先補填處別');
  end if;

  -- 與前台 canEnterBizSupervisor 對齊：全區開通三人、總經理室、儲備處經理以上。工讀生不可送。
  if v_title = '工讀生'
     or not (
       v_name in ('簡為倢', '邱奕棋', '黃怡婷')
       or v_team = '總經理室'
       or v_title in ('營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理')
     )
  then
    return json_build_object('ok', false, 'error', '僅業務主管可送出領據照會');
  end if;

  if char_length(v_supervisor) < 2 then
    return json_build_object('ok', false, 'error', '請填照會主管全名');
  end if;
  if v_address = '' then
    return json_build_object('ok', false, 'error', '請填物件地址');
  end if;
  if v_lessor = '' then
    return json_build_object('ok', false, 'error', '請填出租人姓名');
  end if;
  if v_lessee = '' then
    return json_build_object('ok', false, 'error', '請填承租人姓名');
  end if;
  if v_date !~ '^\d{4}-\d{2}-\d{2}$' then
    return json_build_object('ok', false, 'error', '請選照會日期');
  end if;
  begin
    perform v_date::date;
  exception when others then
    return json_build_object('ok', false, 'error', '照會日期不正確');
  end;
  if v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then
    return json_build_object('ok', false, 'error', '請填照會時間');
  end if;
  v_time := substring(v_time from 1 for 5);

  v_office := left(v_team, 40);
  v_payload := jsonb_build_object(
    'endorseSupervisor', v_supervisor,
    'address', v_address,
    'lessor', v_lessor,
    'lessee', v_lessee,
    'endorseDate', v_date,
    'endorseTime', v_time
  );
  if v_note <> '' then
    v_payload := v_payload || jsonb_build_object('note', v_note);
  end if;

  insert into public.fin_reports (
    user_id, user_name, full_name, office, issue_type, payload
  ) values (
    v_uid, v_user_name, v_supervisor, v_office, '領據照會完成', v_payload
  )
  returning id into v_id;

  v_msg := format(
    E'【領據照會完成】\n照會主管：%s\n處所：%s\n地址：%s\n出租人：%s\n承租人：%s\n照會時間：%s %s\n請至財會後台「領據照會完成」查看',
    v_supervisor,
    v_office,
    v_address,
    v_lessor,
    v_lessee,
    v_date,
    v_time
  );
  v_line := public.fin_report_push_finance(v_msg);
  v_line_err := coalesce(v_line->>'error', '');
  v_line_n := coalesce((v_line->>'recipients')::int, 0);

  update public.fin_reports
  set line_error = v_line_err,
      line_recipients = v_line_n
  where id = v_id;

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

create or replace function public.fin_report_receipt_endorse_mine(p_token text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  return json_build_object(
    'ok', true,
    'rows', coalesce((
      select json_agg(json_build_object(
        'id', r.id,
        'createdAt', r.created_at,
        'status', coalesce(nullif(r.status, ''), 'submitted'),
        'address', coalesce(r.payload->>'address', ''),
        'lessor', coalesce(r.payload->>'lessor', ''),
        'lessee', coalesce(r.payload->>'lessee', ''),
        'endorseDate', coalesce(r.payload->>'endorseDate', ''),
        'endorseTime', coalesce(r.payload->>'endorseTime', ''),
        'supervisor', coalesce(r.payload->>'endorseSupervisor', r.full_name, '')
      ) order by r.created_at desc, r.id desc)
      from (
        select *
        from public.fin_reports
        where user_id = v_uid
          and issue_type = '領據照會完成'
        order by created_at desc, id desc
        limit 30
      ) r
    ), '[]'::json)
  );
end;
$$;

revoke all on function public.fin_report_submit_receipt_endorse(text, jsonb) from public, anon, authenticated;
grant execute on function public.fin_report_submit_receipt_endorse(text, jsonb) to anon, authenticated;

revoke all on function public.fin_report_receipt_endorse_mine(text) from public, anon, authenticated;
grant execute on function public.fin_report_receipt_endorse_mine(text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
