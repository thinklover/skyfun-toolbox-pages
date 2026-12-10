# 財會專區退件／改狀態／LINE 通知改回總管密碼 — 已套用（migration fin_edit_secret_20261210）

處長 12/10 10:00：「財會專區退件不需要打密碼是要刪除整個案件資料的時候才會需要，並且這個欄位不會在前台出現後台要刪除資料才會出現輸入密碼」

> **已套用**：處長 12/10 10:07「套用」，migration `fin_edit_secret_20261210`（version 20261210020953）。測試站與正式站共用同一個資料庫，套用即正式生效。

## 原因

12/08 套用的 `admin_edit_secret_20261208`（見 `supabase/pending-admin-edit-secret-20261208/`）把財會專區後台 4 支寫入 RPC 都改成要「修改密碼」（`toolbox_check_admin_edit`）。
結果財會人員在後台退件、改狀態時也會跳出「需要修改密碼」輸入框。處長指示：只有**刪除整個案件**才需要修改密碼，其他操作用登入後台的密碼即可。

前台（`index.html`）本來就沒有載入 `js/admin-edit-secret.js`，也不呼叫這些後台 RPC，前台不會出現修改密碼欄位，本次不需改前台。

## 前後對照

| 函式 | 用途（admin/fin-report-dashboard.html） | 12/08 後（目前） | 套用本檔後 |
|---|---|---|---|
| `fin_report_admin_reject(p_secret text, p_id bigint, p_reason text)` | 退件 | 修改密碼 `toolbox_check_admin_edit` | **總管密碼** `toolbox_check_admin` |
| `fin_report_admin_set_status(p_secret text, p_id bigint, p_status text)` | 改處理狀態 | 修改密碼 `toolbox_check_admin_edit` | **總管密碼** `toolbox_check_admin` |
| `fin_report_admin_set_line_notify(p_secret text, p_user_id uuid, p_on boolean)` | 財會 LINE 通知開關 | 修改密碼 `toolbox_check_admin_edit` | **總管密碼** `toolbox_check_admin` |
| `fin_report_admin_delete(p_secret text, p_id bigint)` | 刪除整個案件 | 修改密碼 `toolbox_check_admin_edit` | 修改密碼 `toolbox_check_admin_edit`（不變） |

- 「總管密碼」＝ `toolbox_check_admin`：總管密碼或帳號管理密碼都可通過（與 12/08 前相同）。
- 「修改密碼」＝ `toolbox_check_admin_edit`：修改密碼或帳號管理密碼可通過，總管密碼不行。
- 讀取類（`fin_report_admin_list`、`fin_report_admin_line_list`）12/08 就沒改，本次也不動。

## 檔案

- `apply.sql`：對上述 3 支函式取 `pg_get_functiondef`，只把 `toolbox_check_admin_edit(` 換成 `toolbox_check_admin(`，其餘內容不變後重建。找不到函式、或已經沒有 `_edit` 可換時略過並 `raise notice`。可重複執行。
- `rollback.sql`：反向，把 3 支的 `toolbox_check_admin(` 換回 `toolbox_check_admin_edit(`。pattern 要求 `toolbox_check_admin` 後面直接接 `(`，已經是 `_edit` 的呼叫不會被換成 `_edit_edit`。若 `toolbox_check_admin_edit` 不存在會中止。

## 前端對應調整

- `js/admin-edit-secret.js`：`WRITE_RPCS` 移除 `fin_report_admin_reject`、`fin_report_admin_set_status`、`fin_report_admin_set_line_notify`，保留 `fin_report_admin_delete`。
  移除後這 3 支不再被攔截：直接用登入密碼送出，被擋也不會跳「需要修改密碼」框。
- `admin/fin-report-dashboard.html`：`admin-edit-secret.js` 快取字串改為 `?v=20261210-finedit1`（只改這一頁；其他 admin/*.html 不用這 3 支 RPC，舊快取不影響）。

## 上線順序（SQL 與前端要一起上）

1. 處長說「套用」後，在 Supabase SQL Editor 執行 `apply.sql`，確認 notice 顯示「改 3 個」。
2. **緊接著**上線前端（`js/admin-edit-secret.js`、`admin/fin-report-dashboard.html`）。

不要只上前端：前端拿掉攔截後，退件／改狀態會直接用總管密碼送；若資料庫還沒套用，會被 DB 擋回「後台密碼錯誤」，而且不會再跳修改密碼框，財會就無法退件。
反過來只套 SQL、前端還沒上，則沒有影響（攔截器先用原密碼送，DB 已接受就不會跳框），所以**先 SQL、後前端**最安全。

注意：12/08 的 `pending-admin-edit-secret-20261208/apply.sql` 標示「可重複執行」，若之後再執行一次，會把這 3 支又改回修改密碼。如要重跑，請先把它第 5 段清單中的這 3 支簽名移除。

## 驗證方式

1. 確認函式內容（只看是否用對檢查，不含密碼）：
   ```sql
   select p.proname,
          pg_get_functiondef(p.oid) ~ '\mtoolbox_check_admin_edit\s*\(' as uses_edit,
          pg_get_functiondef(p.oid) ~ '\mtoolbox_check_admin\s*\('      as uses_admin
     from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('fin_report_admin_reject', 'fin_report_admin_set_status',
                        'fin_report_admin_set_line_notify', 'fin_report_admin_delete')
    order by 1;
   ```
   預期：`reject`、`set_status`、`set_line_notify` 為 `uses_edit=false, uses_admin=true`；`delete` 為 `uses_edit=true, uses_admin=false`。
2. 前端（新開分頁，清掉 sessionStorage 中的修改密碼）：用總管密碼登入 `admin/fin-report-dashboard.html`：
   - 退件、改狀態、切換 LINE 通知：直接成功，**不跳**「需要修改密碼」。
   - 刪除案件：跳出「需要修改密碼」，輸入修改密碼後才刪除。
3. 前台 `index.html` 財會專區送件流程不受影響、不出現任何密碼欄位。

## 回滾方式

1. 在 SQL Editor 執行 `rollback.sql`（3 支換回修改密碼檢查）。
2. 前端還原：`js/admin-edit-secret.js` 的 `WRITE_RPCS` 加回 3 支，`admin/fin-report-dashboard.html` 快取字串換一個新值。
   回滾時順序相反：**先前端、後 SQL**（前端先恢復攔截，DB 擋下時才會跳修改密碼框）。
