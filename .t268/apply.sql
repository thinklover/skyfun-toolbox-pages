-- T-268（未執行）行政人力明細「職稱」可人工指定（行政／秘書）
-- 只新增：admin_points_staff.display_title 欄位＋CHECK、兩個新 RPC。不修改任何既有函式、資料表權限或既有資料。
--   display_title：NULL＝自動判斷（project 含「清冊＋公會對接」＝行政，其他＝秘書）；'行政'／'秘書'＝人工指定。
--   public.admin_org_staff_title_list(p_token text)               讀取：已登入工具箱即可（比照 admin_points_view），只回傳 name、title（僅人工指定者）
--   public.admin_org_staff_title_set(p_token text, p_name text, p_title text)
--                                                                 寫入：public.admin_org_editor(p_token) 不為 null 才可；只更新一位在職、非工讀生者的 display_title
-- 安全檢查（任何一項不符整筆中止，不做任何修改）：
--   1. 依賴的既有函式 md5(pg_get_functiondef) 必須等於 2026-12-31 匯出（db-v2/fn、backup-v2）
--   2. 新欄位、CHECK、新函式都尚不存在
-- 建議：psql -v ON_ERROR_STOP=1 -1 -f sql/apply.sql（檔案本身也是單一交易）

begin;

do $guard$
declare
  r record;
  v_oid oid;
  v_md5 text;
begin
  perform pg_advisory_xact_lock(hashtext('T-268 staff display title'));
  for r in
    select * from (values
      ('public.admin_org_editor(text)',     '4e8c61e38770c1986e7e30b22cd151b4'),
      ('public.admin_qa_user_id(text)',     '3560b5968b9a16729b8c611940228798'),
      ('public.admin_points_spot_me(text)', 'f4a8610c9d5342410d9b92e69fb268ca')
    ) t(sig, want)
  loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then
      raise exception 'T-268 中止：找不到 %，未做任何修改', r.sig;
    end if;
    select md5(pg_get_functiondef(v_oid)) into v_md5;
    if v_md5 is distinct from r.want then
      raise exception 'T-268 中止：% 的 md5 為 %，與備份 % 不同（已被改過），未做任何修改', r.sig, v_md5, r.want;
    end if;
  end loop;
  if to_regclass('public.admin_points_staff') is null then
    raise exception 'T-268 中止：找不到 public.admin_points_staff';
  end if;
  if exists (select 1 from pg_attribute where attrelid = 'public.admin_points_staff'::regclass
              and attname = 'display_title' and not attisdropped) then
    raise exception 'T-268 中止：admin_points_staff.display_title 已存在（可能已套用），未做任何修改';
  end if;
  if exists (select 1 from pg_constraint where conrelid = 'public.admin_points_staff'::regclass
              and conname = 'admin_points_staff_display_title_check') then
    raise exception 'T-268 中止：admin_points_staff_display_title_check 已存在，未做任何修改';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in ('admin_org_staff_title_list', 'admin_org_staff_title_set')) then
    raise exception 'T-268 中止：admin_org_staff_title_list／admin_org_staff_title_set 已存在，未做任何修改';
  end if;
end
$guard$;

alter table public.admin_points_staff
  add column display_title text null;

alter table public.admin_points_staff
  add constraint admin_points_staff_display_title_check
  check (display_title is null or display_title in ('行政', '秘書'));

comment on column public.admin_points_staff.display_title is
  'T-268 行政人力明細職稱人工指定（行政／秘書）；NULL＝依專案任務自動判斷。不影響 project、kind、leader 與權限。';

CREATE FUNCTION public.admin_org_staff_title_list(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.admin_qa_user_id(p_token) is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  return json_build_object(
    'ok', true,
    'titles', coalesce((
      select json_agg(json_build_object('name', s.name, 'title', s.display_title) order by s.name)
        from public.admin_points_staff s
       where s.status = '在職'
         and s.display_title is not null
    ), '[]'::json)
  );
end;
$function$;

CREATE FUNCTION public.admin_org_staff_title_set(p_token text, p_name text, p_title text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_title text := trim(coalesce(p_title, ''));
  v_kind text;
begin
  if public.admin_qa_user_id(p_token) is null then
    return json_build_object('ok', false, 'code', 'login', 'error', '請先登入工具箱');
  end if;
  if public.admin_org_editor(p_token) is null then
    return json_build_object('ok', false, 'code', 'forbidden', 'error', '沒有修改職稱的權限');
  end if;
  if v_title not in ('行政', '秘書') then
    return json_build_object('ok', false, 'code', 'invalid_title', 'error', '職稱只能選「行政」或「秘書」');
  end if;
  if v_name = '' then
    return json_build_object('ok', false, 'code', 'not_found', 'error', '請指定人員');
  end if;
  select s.kind into v_kind
    from public.admin_points_staff s
   where s.name = v_name and s.status = '在職'
   for update;
  if not found then
    return json_build_object('ok', false, 'code', 'not_found', 'error', '人力明細找不到這位在職人員');
  end if;
  if v_kind = '工讀生' then
    return json_build_object('ok', false, 'code', 'intern', 'error', '工讀生職稱固定為「工讀生」，不能修改');
  end if;
  update public.admin_points_staff
     set display_title = v_title
   where name = v_name and status = '在職';
  return json_build_object('ok', true, 'name', v_name, 'title', v_title);
end;
$function$;

alter function public.admin_org_staff_title_list(text) owner to postgres;
alter function public.admin_org_staff_title_set(text, text, text) owner to postgres;
revoke all on function public.admin_org_staff_title_list(text) from public, anon, authenticated, service_role;
revoke all on function public.admin_org_staff_title_set(text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_org_staff_title_list(text) to anon, authenticated;
grant execute on function public.admin_org_staff_title_set(text, text, text) to anon, authenticated;

-- 交易內送出，提交成功才會通知 PostgREST 重新載入 schema
notify pgrst, 'reload schema';

commit;
