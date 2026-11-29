-- 修繕系統綁定率名單加「家訪時間」「接案」存檔欄（待核准，尚未套用）
-- 影響：正式與測試共用的 Supabase（xpbownhiedurytlyqszu）。
-- 只在已套用的 public.rentmgr_repair_edits 加兩欄，並更新既有 list／save RPC。
-- 不新增資料表。核准後執行本檔；撤銷：rollback.sql。

alter table public.rentmgr_repair_edits
  add column if not exists visit_at timestamptz,
  add column if not exists case_handler text;

comment on column public.rentmgr_repair_edits.visit_at is '預計家訪時間';
comment on column public.rentmgr_repair_edits.case_handler is '續約管理的接案人員';

create or replace function public.rentmgr_repair_edit_list(p_token text)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.rentmgr_zone_ok(v_uid) then
    return json_build_object('ok', false, 'error', '沒有租管師專區權限');
  end if;
  return json_build_object(
    'ok', true,
    'visitCol', true,
    'items', coalesce((
      select json_agg(json_build_object(
        'rowKey', e.row_key,
        'address', e.address,
        'name', e.person_name,
        'category', e.category,
        'repair', e.repair,
        'officialLine', e.official_line,
        'renewStatus', e.renew_status,
        'reviewStatus', e.review_status,
        'serviceNote', e.service_note,
        'renewNote', e.renew_note,
        'visitAt', e.visit_at,
        'caseHandler', e.case_handler,
        'updatedByName', e.updated_by_name,
        'updatedAt', e.updated_at
      ) order by e.updated_at desc)
      from public.rentmgr_repair_edits e
    ), '[]'::json)
  );
end;
$$;

create or replace function public.rentmgr_repair_edit_save(p_token text, p_address text, p_name text, p_category text, p_data jsonb)
returns json
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_editor text;
  v_key text;
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_repair text;
  v_line text;
  v_renew text;
  v_review text;
  v_svc text;
  v_rnote text;
  v_handler text;
  v_visit timestamptz;
  v_visit_raw text;
  v_row public.rentmgr_repair_edits%rowtype;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  if not public.rentmgr_zone_ok(v_uid) then
    return json_build_object('ok', false, 'error', '沒有租管師專區權限');
  end if;
  select trim(coalesce(nullif(a.name, ''), a.username)) into v_editor
  from public.toolbox_accounts a where a.id = v_uid;
  if coalesce(v_editor, '') = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名，請聯絡管理員');
  end if;

  v_key := public.rentmgr_repair_edit_key(p_address, p_name, p_category);
  if v_key = '||' or length(v_key) < 3 then
    return json_build_object('ok', false, 'error', '缺少地址、姓名或類別，無法存檔');
  end if;

  v_repair := lower(trim(regexp_replace(coalesce(d->>'repair', ''), '[[:space:]]+', '', 'g')));
  if v_repair in ('是', '已加入', '已綁定', '已完成', '完成', 'y', 'yes', 'true', '1', '有') then
    v_repair := 'yes';
  elsif v_repair in ('否', '未加入', '未綁定', '未完成', 'n', 'no', 'false', '0', '沒有', '無') then
    v_repair := 'no';
  elsif v_repair in ('', 'blank', '未填', '尚未綁定') then
    v_repair := 'blank';
  else
    return json_build_object('ok', false, 'error', '修繕系統綁定只能選是、否或未填');
  end if;

  v_line := lower(trim(regexp_replace(coalesce(d->>'officialLine', ''), '[[:space:]]+', '', 'g')));
  if v_line in ('是', '已加入', '已綁定', '已完成', '完成', 'y', 'yes', 'true', '1', '有') then
    v_line := 'yes';
  elsif v_line in ('否', '未加入', '未綁定', '未完成', 'n', 'no', 'false', '0', '沒有', '無') then
    v_line := 'no';
  elsif v_line in ('', 'blank', '未填') then
    v_line := 'blank';
  else
    return json_build_object('ok', false, 'error', '官方帳號只能選是、否或未填');
  end if;

  v_renew := left(trim(coalesce(d->>'renewStatus', '')), 80);
  v_review := left(trim(coalesce(d->>'reviewStatus', '')), 80);
  v_svc := left(trim(coalesce(d->>'serviceNote', '')), 2000);
  v_rnote := left(trim(coalesce(d->>'renewNote', '')), 4000);
  v_handler := left(trim(coalesce(d->>'caseHandler', '')), 40);

  v_visit_raw := trim(coalesce(d->>'visitAt', ''));
  if v_visit_raw = '' then
    v_visit := null;
  else
    begin
      v_visit := v_visit_raw::timestamptz;
    exception when others then
      return json_build_object('ok', false, 'error', '家訪時間格式不正確');
    end;
  end if;

  insert into public.rentmgr_repair_edits (
    row_key, address, person_name, category,
    repair, official_line, renew_status, review_status, service_note, renew_note,
    visit_at, case_handler,
    updated_by_id, updated_by_name, updated_at
  ) values (
    v_key,
    left(trim(regexp_replace(coalesce(p_address, ''), '[[:space:]]+', ' ', 'g')), 200),
    left(trim(regexp_replace(coalesce(p_name, ''), '[[:space:]]+', ' ', 'g')), 40),
    left(trim(regexp_replace(coalesce(p_category, ''), '[[:space:]]+', ' ', 'g')), 40),
    v_repair, v_line, nullif(v_renew, ''), nullif(v_review, ''), nullif(v_svc, ''), nullif(v_rnote, ''),
    v_visit, nullif(v_handler, ''),
    v_uid, v_editor, now()
  )
  on conflict (row_key) do update set
    address = excluded.address,
    person_name = excluded.person_name,
    category = excluded.category,
    repair = excluded.repair,
    official_line = excluded.official_line,
    renew_status = excluded.renew_status,
    review_status = excluded.review_status,
    service_note = excluded.service_note,
    renew_note = excluded.renew_note,
    visit_at = excluded.visit_at,
    case_handler = excluded.case_handler,
    updated_by_id = excluded.updated_by_id,
    updated_by_name = excluded.updated_by_name,
    updated_at = now()
  returning * into v_row;

  return json_build_object(
    'ok', true,
    'visitCol', true,
    'item', json_build_object(
      'rowKey', v_row.row_key,
      'address', v_row.address,
      'name', v_row.person_name,
      'category', v_row.category,
      'repair', v_row.repair,
      'officialLine', v_row.official_line,
      'renewStatus', v_row.renew_status,
      'reviewStatus', v_row.review_status,
      'serviceNote', v_row.service_note,
      'renewNote', v_row.renew_note,
      'visitAt', v_row.visit_at,
      'caseHandler', v_row.case_handler,
      'updatedByName', v_row.updated_by_name,
      'updatedAt', v_row.updated_at
    )
  );
end;
$$;

grant execute on function public.rentmgr_repair_edit_list(text) to anon, authenticated;
grant execute on function public.rentmgr_repair_edit_save(text, text, text, text, jsonb) to anon, authenticated;
