-- 補停用「預覽」：純查詢，不改任何資料、不寫紀錄。需在 apply.sql 之後執行（用 helper 的 dry_run，確保與實跑邏輯一致）。
-- 結果 1：會被停用的帳號（姓名、帳號、team、離職來源、目前有效登入數、LINE 是否已綁定〔只回 true/false〕）
-- 結果 2：有 active 帳號但會被跳過的人（保護帳號／人力明細同名在職）
-- 結果 3：離職但查無任何工具箱帳號／帳號已非 active（不需處理，僅供核對）
-- 結果 4：可直接貼進 backfill-existing.sql 的 v_names
do $$
begin
  if to_regprocedure('public.admin_resign_disable_accounts(text,text,boolean)') is null then
    raise exception '請先套用 apply.sql 再執行預覽';
  end if;
end $$;

-- 結果 1：會被停用
with src as (
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g') as n, '人力明細離職' as how, null::date as leave_date
  from public.admin_points_staff where status = '離職'
  union all
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g'), '組織圖離職紀錄', leave_date
  from public.admin_org_leave
), c as (
  select n, string_agg(distinct how, '＋') as leave_from, max(leave_date) as org_leave_date
  from src where n <> '' group by n
)
select w->>'name' as 姓名, w->>'username' as 帳號, w->>'team' as 帳號team, c.leave_from as 離職來源, c.org_leave_date as 組織圖離職日,
       (w->>'active_sessions')::int as 有效登入數,
       exists (select 1 from public.line_bindings b where b.user_id = (w->>'account_id')::uuid and coalesce(b.line_user_id, '') <> '') as line已綁定
from c
cross join lateral (select public.admin_resign_disable_accounts(c.n, 'backfill', true) as j) x
cross join lateral jsonb_array_elements(x.j -> 'would_disable') w
order by 1, 2;

-- 結果 2：有 active 帳號但跳過
with src as (
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g') as n, '人力明細離職' as how from public.admin_points_staff where status = '離職'
  union all
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g'), '組織圖離職紀錄' from public.admin_org_leave
), c as (
  select n, string_agg(distinct how, '＋') as leave_from from src where n <> '' group by n
)
select s->>'name' as 姓名, s->>'username' as 帳號, s->>'team' as 帳號team, c.leave_from as 離職來源,
       case s->>'reason' when 'role_admin' then '管理員帳號（role=admin）' else '保護名單姓名' end as 跳過原因
from c
cross join lateral (select public.admin_resign_disable_accounts(c.n, 'backfill', true) as j) x
cross join lateral jsonb_array_elements(x.j -> 'skipped') s
union all
select c.n, a.username, a.team, c.leave_from, '人力明細有同名「在職」（復職或同名不同人）'
from c
cross join lateral (select public.admin_resign_disable_accounts(c.n, 'backfill', true) as j) x
join public.toolbox_accounts a
  on regexp_replace(coalesce(nullif(a.name, ''), a.username, ''), '[\s　]', '', 'g') = c.n and a.status = 'active'
where (x.j ->> 'skipped_rehired')::boolean
order by 1, 2;

-- 結果 3：不需處理（無帳號／已無 active 帳號）
with src as (
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g') as n from public.admin_points_staff where status = '離職'
  union
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g') from public.admin_org_leave
)
select c.n as 姓名,
       case when (x.j ->> 'no_account')::boolean then '查無任何工具箱帳號' else '帳號已非 active（' ||
         (select string_agg(distinct a.status, '、') from public.toolbox_accounts a
          where regexp_replace(coalesce(nullif(a.name, ''), a.username, ''), '[\s　]', '', 'g') = c.n) || '）' end as 狀態
from src c
cross join lateral (select public.admin_resign_disable_accounts(c.n, 'backfill', true) as j) x
where c.n <> ''
  and not (x.j ->> 'skipped_rehired')::boolean
  and ((x.j ->> 'no_account')::boolean or coalesce((x.j ->> 'active_accounts')::int, 0) = 0)
order by 1;

-- 結果 4：v_names（只含結果 1 的人）
with src as (
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g') as n from public.admin_points_staff where status = '離職'
  union
  select regexp_replace(coalesce(name, ''), '[\s　]', '', 'g') from public.admin_org_leave
)
select 'array[' || coalesce(string_agg(distinct quote_literal(c.n), ', '), '') || ']' as v_names
from src c
cross join lateral (select public.admin_resign_disable_accounts(c.n, 'backfill', true) as j) x
where c.n <> '' and jsonb_array_length(x.j -> 'would_disable') > 0;
