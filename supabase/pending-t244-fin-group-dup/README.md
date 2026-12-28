# T-244 重複送件開放組長刪除（資料庫待套用）

> ※ 未套用。只產檔。測試站與正式站共用同一個 Supabase，執行 apply.sql 即正式生效，需經同意才可執行。

## 為何需要套用
財會專區（行政介面）新增「刪除重複件」按鈕（js/fin-report.js），呼叫 RPC `fin_report_leader_delete_duplicate`。
現有刪除函式都不適用：
- `fin_report_delete_own`：只認 user_id＝本人，組長不能刪組員的件。
- `fin_report_bo_delete`：後台財務用，權限太大、沒有重複件限制。

資料庫尚未套用前，前端按「確認刪除」只會顯示「刪除重複件功能尚未啟用（資料庫更新待確認）」，畫面不會壞。

## 內容
| 物件 | 說明 |
|---|---|
| `public.fin_report_dup_delete_log` | 稽核表（id bigserial、report_id、deleted_by uuid、deleted_by_name、report_snapshot jsonb、files_snapshot jsonb、duplicate_of bigint[]、deleted_at timestamptz default now()）。RLS 開啟、不建 policy，並 revoke anon／authenticated／public 的表與序號權限；只由下面的 security definer 函式寫入。 |
| `public.fin_report_leader_delete_duplicate(p_token text, p_id bigint) returns json` | security definer、`search_path = public`。 |

## 規則（全部通過才刪除）
1. 已登入：`admin_qa_user_id(p_token)` 不為 null。
2. 呼叫者是組長：`fin_report_is_leader(uid)`（行政人力明細表 `admin_points_staff.leader` 是他、且在職組員數 > 0）。
3. 目標案件存在。
4. 目標是**本人**送的（`user_id = 呼叫者`），或填寫人是**組員**：
   `toolbox_accounts.name`（依 user_id）或 `fin_reports.user_name` 去空白後 `= any(fin_report_leader_members(uid))`。
   （與 `fin_report_mine`／`fin_report_list_for_finance` 的 is_member 用同一份組員名單；另補 user_name 比對，涵蓋 user_id 為 null 的舊資料。）
   只是「管轄地區」「代理對象」「本營業處」可見的案件 → 拒絕。
5. 目標狀態為 `submitted`／`resubmitted`／`rejected`（`processing`、`closed` 拒絕）。
6. 目標是**重複送件**：與 `fin_report_submit` 的 ADDR_DUP_TYPE 完全一致——存在另一筆
   - `fin_report_addr_guarded`（有標準化地址、非商辦部／領據照會完成）
   - `fin_report_addr_norm` 地址相同
   - `issue_type` 相同（btrim）
   - 細項（pkgItem／payItem／collectItem／suppItem／genItem／officeItem／stopCategory 第一個非空）相同，任一方為空視為相同
   - 對方狀態為 submitted／resubmitted／processing／rejected（**對方只有 closed 不算**）
7. 通過後：先寫稽核（主表整列 `to_jsonb`、附件列與財務提供檔案列、重複對象 id 陣列、刪除者），再 `delete from fin_reports`；
   附件列依既有外鍵 on delete cascade；Storage 檔案留存（同 `fin_report_bo_delete`／`fin_report_delete_own`），回傳 `paths`。

併發保護：與 `fin_report_submit` 用同一把 `pg_advisory_xact_lock(hashtext('fin_addr:' || 標準化地址))`，
兩位組長同時各刪互為重複的兩筆時，後到者會看到對方已刪、判定為唯一件而被拒，不會兩筆都消失。

## 權限邊界
- 授權比照 `fin_report_delete_own`：`revoke all ... from public`；`grant execute ... to anon, authenticated, service_role`。
- 函式內只讀 `toolbox_sessions`／`toolbox_accounts`／`admin_points_staff`（透過既有函式）／`fin_reports`／`fin_report_files`／`fin_report_finance_files`，只寫 `fin_report_dup_delete_log` 與刪 `fin_reports` 一列。
- 不修改任何既有函式；不含 lockdown-legacy-secret；不含任何密碼值。

## 上線順序
1. 經同意後，在 Supabase SQL Editor 執行 `apply.sql`（可重複執行，結尾 `notify pgrst, 'reload schema'`）。
2. 確認 `select proname from pg_proc where proname = 'fin_report_leader_delete_duplicate'` 有一列。
3. 部署前端（index.html 的 fin-addr-merge.js／fin-report.js／fin-report.css `?v=…-t244`、admin/fin-report-dashboard.html）。
   前端先上也安全：按鈕會出現，但按確認只會提示「尚未啟用」。
4. 以組長帳號（侯思廷／童翊桓／李芷琳）驗證：組員重複件可刪、管轄地區件不出現按鈕。
5. 稽核：`select report_id, deleted_by_name, duplicate_of, deleted_at from fin_report_dup_delete_log order by id desc;`

## 回滾
- `rollback.sql`：只 `drop function if exists public.fin_report_leader_delete_duplicate(text, bigint)`，可重複執行，結尾 reload schema。
- **稽核表刻意保留**（內含已刪案件的完整快照，是唯一能還原的依據）。確認不再需要、且已另行備份後，才手動執行：
  `drop table if exists public.fin_report_dup_delete_log;`
- 還原誤刪案件：從 `report_snapshot` 取欄位 `insert into fin_reports (id, …) select …`（帶原 id），附件列從 `files_snapshot.files` 補回（Storage 檔案未刪）。

## 本機測試
```
node supabase/pending-t244-fin-group-dup/pglite-test.mjs
```
PGlite（不連網）：建最小環境 → 載入 `/workspace/t244-fin-group-dup/live-defs.sql` 全部 75 個現行函式 → 套用 → 驗證邊界 → 重複套用 → rollback。
