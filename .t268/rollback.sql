-- T-268（未執行）回滾「行政人力明細職稱人工指定」
-- 移除 apply.sql 新增的兩個 RPC、CHECK 與 admin_points_staff.display_title 欄位。不碰任何既有函式與其他欄位。
-- 安全檢查（任何一項不符整筆中止，不做任何修改）：
--   1. 兩個新函式都存在，且內容 md5(prosrc) 等於 apply.sql 的版本（套用後被別人改過就中止，避免覆蓋他人變更）。
--      用 prosrc（$function$ 之間的原文）而非 pg_get_functiondef：前者與 PostgreSQL 版本無關。
--      參數簽名、SECURITY DEFINER、search_path 也一併比對。
--   2. 若已有人工指定的職稱（display_title 不為 NULL），預設拒絕刪除以保護資料；請先依 README.md 備份並清空再執行。
-- 建議：psql -v ON_ERROR_STOP=1 -1 -f sql/rollback.sql（檔案本身也是單一交易）

begin;

do $guard$
declare
  r record;
  v_oid oid;
  v_md5 text;
  v_secdef boolean;
  v_cfg text;
  v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('T-268 staff display title'));
  for r in
    select * from (values
      ('public.admin_org_staff_title_list(text)',           '323ef2fe6d8bddc5a26ff0bd96f6628e'),
      ('public.admin_org_staff_title_set(text,text,text)',  '1f59e95bdb5440f7e903949ebf0a1842')
    ) t(sig, want)
  loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then
      raise exception 'T-268 回滾中止：找不到 %（可能尚未套用或已回滾），未做任何修改', r.sig;
    end if;
    select md5(p.prosrc), p.prosecdef, p.proconfig::text into v_md5, v_secdef, v_cfg from pg_proc p where p.oid = v_oid;
    if v_md5 is distinct from r.want or v_secdef is distinct from true or v_cfg is distinct from '{search_path=public}' then
      raise exception 'T-268 回滾中止：% 與 T-268 版不同（md5=%，應為 %；套用後又被改過），未做任何修改', r.sig, v_md5, r.want;
    end if;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('admin_org_staff_title_list', 'admin_org_staff_title_set')) <> 2 then
    raise exception 'T-268 回滾中止：新函式出現其他多載（別人新增的），未做任何修改';
  end if;
  if not exists (select 1 from pg_attribute where attrelid = 'public.admin_points_staff'::regclass
                  and attname = 'display_title' and not attisdropped) then
    raise exception 'T-268 回滾中止：admin_points_staff.display_title 不存在，未做任何修改';
  end if;
  execute 'select count(*) from public.admin_points_staff where display_title is not null' into v_n;
  if v_n > 0 then
    raise exception 'T-268 回滾中止：已有 % 位人員有人工指定職稱（display_title），為保護資料不刪除。請先依 README.md 備份並清空後再執行，未做任何修改', v_n;
  end if;
end
$guard$;

drop function public.admin_org_staff_title_list(text);
drop function public.admin_org_staff_title_set(text, text, text);

alter table public.admin_points_staff
  drop constraint admin_points_staff_display_title_check;

alter table public.admin_points_staff
  drop column display_title;

do $verify$
begin
  if to_regprocedure('public.admin_org_staff_title_list(text)') is not null
     or to_regprocedure('public.admin_org_staff_title_set(text,text,text)') is not null then
    raise exception 'T-268 回滾驗證失敗：新函式仍存在';
  end if;
  if exists (select 1 from pg_attribute where attrelid = 'public.admin_points_staff'::regclass
              and attname = 'display_title' and not attisdropped) then
    raise exception 'T-268 回滾驗證失敗：display_title 仍存在';
  end if;
end
$verify$;

notify pgrst, 'reload schema';

commit;
