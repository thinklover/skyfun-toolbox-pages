# 三百億退件通知－LINE 通知對象設定（subsidy-notify-targets-20261217）

## 狀態

**未套用，待審查後套用。** 本資料夾只有待套用檔，沒有連線、也沒有在共用 Supabase（xpbownhiedurytlyqszu）執行過。

- `apply.sql`：新增資料表、檢視、判斷函式與 5 支 RPC（不包 begin/commit，請用 migration 套用；全部 `create … if not exists`／`create or replace`，可重複執行；結尾 `notify pgrst, 'reload schema'`）。
- `rollback.sql`：只刪除本次新增的物件（`if exists`），不碰其他物件。會連同已設定的通知對象一起刪除。

## 用途

T-159「三百億退件通知」：郵件掃描服務整理出各縣市的「退件通知」「補件通知」後，賈維斯排程要依縣市推 LINE 給負責的行政。本表記錄「每個縣市要通知哪位行政、LINE userId 是多少、是否啟用」。

管理員在後台 `admin/subsidy-notify-settings.html` 設定；入口在工具箱「行政專區 → 三百億退件通知」頁內。

## 物件清單

| 類型 | 名稱 | 說明 |
|---|---|---|
| 表 | `public.subsidy_notify_targets` | `county`（PK，2–10 字，一律「臺」）、`admin_name`（1–40 字）、`line_user_id`（null 或 `^U[0-9a-f]{32}$`）、`active`、`updated_at`、`updated_by` |
| 檢視 | `public.v_subsidy_notify_targets_active` | `security_invoker = true`；只列 `active` 的 `county, admin_name, line_user_id, updated_at` |
| 函式 | `public.subsidy_notify_is_admin(p_uid uuid)` | STABLE SECURITY DEFINER；帳號 active 且（姓名為簡為倢／邱奕棋／黃怡婷，或 team＝行政管理部且 job_title 為主管／行政專員組長） |
| RPC | `subsidy_notify_targets_list(p_token)` | 管理員；回全部列（含停用），`line_user_id` 完整回傳（後台頁遮罩顯示） |
| RPC | `subsidy_notify_targets_upsert(p_token, p_county, p_admin_name, p_line_user_id, p_active default true)` | 管理員；trim、台→臺、LINE userId 空字串轉 null 並驗格式；`updated_by`＝操作人姓名 |
| RPC | `subsidy_notify_targets_set_active(p_token, p_county, p_active)` | 管理員；啟用／停用 |
| RPC | `subsidy_notify_targets_delete(p_token, p_county)` | 管理員；刪除 |
| RPC | `subsidy_notify_admin_staff(p_token)` | 管理員；行政管理部 active 帳號（工讀生除外）的 `name, job_title, line_user_id`（left join `line_bindings`，取最新 `bound_at`），依姓名排序 |

RPC 回傳 `json`：成功 `{ ok:true, … }`；失敗 `{ ok:false, error }`，`error` 為：

- `login`：token 無效或過期（`admin_qa_user_id` 回 null）
- `forbidden`：不是管理員
- `invalid_county`／`invalid_admin_name`／`invalid_line_user_id`／`invalid_active`／`not_found`

## 權限設計

- 表：`enable row level security`，**不建立任何給 anon／authenticated 的 policy**；`revoke all … from public, anon, authenticated`；`grant all … to service_role`。前端（anon key）無法直接讀寫。
- 檢視：`security_invoker = true`（以呼叫者權限查底表，不會繞過 RLS）；`revoke all … from public, anon, authenticated`；`grant select … to service_role`。
- `subsidy_notify_is_admin`：內部用，`revoke all … from public, anon, authenticated`，只由 RPC（SECURITY DEFINER）內部呼叫。
- 5 支 RPC：`SECURITY DEFINER`、`SET search_path TO 'public'`，第一個參數 `p_token`；`revoke all … from public, anon` 後 `grant execute … to anon, authenticated`（既有慣例：前端用 anon key 呼叫，函式內用工具箱登入 token 驗身分）。

## 賈維斯排程

排程以 **service_role** 讀 `public.v_subsidy_notify_targets_active`，依縣市取得 `admin_name`、`line_user_id` 推播。`line_user_id` 為 null 的列代表尚未綁定，排程應略過並記錄。

## 套用與回滾

1. 審查 `apply.sql` 後以 migration 套用（本檔沒有 begin/commit）。
2. 套用後確認：
   - `select * from public.subsidy_notify_targets;` → 0 列（初始為空）
   - 以 anon key 直接 `select` 表或檢視 → 權限不足
   - 後台頁以管理員登入可載入空清單、行政下拉有人
3. 回滾：執行 `rollback.sql`。

## 初始資料

**保持空白**，不 insert 任何資料。由管理員在後台逐縣市新增。
