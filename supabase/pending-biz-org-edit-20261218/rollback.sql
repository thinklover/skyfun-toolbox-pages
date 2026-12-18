-- 回滾 2026-12-18 業務主管專區改代理人／辦公室地點：只移除 apply.sql 新增的兩支函式，其他一律不動。
-- 回滾後前端存檔會顯示「此功能的資料庫更新尚未套用，暫時無法儲存」；組織圖資料本身不受影響。

begin;

drop function if exists public.admin_org_biz_save_proxy_office(text, jsonb, timestamptz);
drop function if exists public.admin_org_biz_supervisor(text);

commit;

notify pgrst, 'reload schema';
