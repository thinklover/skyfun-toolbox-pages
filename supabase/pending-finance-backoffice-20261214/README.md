# pending-finance-backoffice-20261214（尚未套用）

處長 12/14：「1.行政端看是否能新增刪除自己的案件 2.儀錶板新增案件類別可以點選 3.新增搜尋案件時間 4.止付通知後台要可以看到通知跟取消 5.止付通知類別 6.所有案件都要可以回到待處理狀態。……財會就不要有前台了，他們要統一用後台，前台的功能後台都要有。」

處長 12/14 16:48 追加：「包租要跑金流」的案件要可以輸入緊急聯絡人（預設兩組、可增刪；姓名、關係、電話），送件端與後台都要能看、能改。

處長 12/14 18:17 追加：「幫我設計成後台不用密碼 財務 簡為倢 邱奕棋 黃怡婷可以進去」——財會後台 `admin/fin-report-dashboard.html` 不再用共用「總管密碼」，改用工具箱登入身分（token），伺服器端驗證名單。

本資料夾是上述需求需要的資料庫函式。**狀態：尚未套用**。

## 內容

| 檔案 | 說明 |
| --- | --- |
| `apply.sql` | 新增 13 支函式（begin/commit 包住，`create or replace`＋先 revoke 再 grant，可重複執行） |
| `rollback.sql` | `drop function if exists` 這 13 支（含 `fin_report_delete_own`） |
| `lockdown-legacy-secret.sql` | **之後再套用**：收回線上 6 支舊密碼版 `fin_report_admin_*` 的 anon／authenticated／PUBLIC 執行權限（不刪、不改內容） |
| `unlock-legacy-secret.sql` | lockdown 的反向：還原成線上現況（PUBLIC、anon、authenticated、service_role 都可執行） |

`apply.sql` 全部是「新增函式」：**不改任何線上既有函式（舊的密碼版 `fin_report_admin_*` 一支都不動）、不改資料表結構、不動既有資料**。
每支都是 `security definer`、`set search_path = public`，回傳 json；錯誤回 `{ok:false, error:'中文'}`（身分驗證失敗多一個 `code`）。

> 本批較早的草稿是密碼版（`fin_report_admin_set_status_v2`、`_cancel_stop`、`_prepare_upload`、`_files_clean`、`_set_files`、`_set_emergency_contacts`），**從未套用到線上**；已全部改寫成 token 版 `fin_report_bo_*`。`apply.sql`／`rollback.sql` 開頭會 `drop function if exists` 這 6 個草稿名稱，以免測試庫曾建過而留下密碼入口（線上不存在 → 不做任何事）。

## 權限判定方式（誰能進後台）

- 前端沿用工具箱既有登入 token（同 `admin/rentmgr-report-dashboard.html` 的 `resolveToken`：localStorage `skyfun-toolbox-auth-supabase-v1` 的 `supabaseToken` → `window.opener.skyfunAuth.getToken()` → `window.skyfunAuth.getToken()`），每次呼叫 RPC 都重新取，參數一律 `p_token`；**不再有任何 `p_secret`**。
- 伺服器端每支後台函式第一步都呼叫內部函式 `fin_report_bo_gate(p_token)`：
  1. `v_uid := admin_qa_user_id(p_token)`；null → `{ok:false, error:'請先登入工具箱', code:'login'}`
  2. `not fin_report_can_approve_reject(v_uid)` → `{ok:false, error:'無權限：僅財務部與簡為倢、邱奕棋、黃怡婷可使用後台', code:'forbidden'}`
  3. 否則 `{ok:true, uid, name: fin_report_finance_actor_name(v_uid)}`
- `fin_report_can_approve_reject(uid)` 是**線上既有函式（未修改）**：工具箱帳號 `status='active'`，且 `team` 去空白＝`財務部`，或姓名去空白在 `簡為倢`／`黃怡婷`／`邱奕棋`。停用帳號、總經理室、其他處別一律 `forbidden`。
- 被拒時函式直接回傳 gate 結果，不讀、不寫任何資料。只擋前端不算數：沒有 token 或不在名單，直接呼叫 RPC 也一樣被拒。

## 操作人記錄

以前寫死 `'財務後台'` 的欄位，改記實際操作人姓名 `fin_report_finance_actor_name(uid)`（線上既有；姓名空白時為「財務同仁」）：

| 欄位 | 函式 |
| --- | --- |
| `fin_reports.rejected_by` | `fin_report_bo_reject`（LINE 退件通知裡的「退件人」也跟著是姓名） |
| `fin_reports.handled_by` | `fin_report_bo_set_status`（結案） |
| `fin_report_finance_files.uploaded_by` | `fin_report_bo_set_status`（結案附檔）、`fin_report_bo_set_files` |
| `payload.statusResetLog[].by` | `fin_report_bo_set_status`（回到待處理） |
| `payload.stopCancelledBy`／`stopUncancelledBy` | `fin_report_bo_cancel_stop` |
| `payload.emergencyEditLog[].by` | `fin_report_bo_set_emergency_contacts` |

既有資料裡已經寫成「財務後台」的紀錄不改，畫面照資料值顯示。

## 函式

對外（`revoke all from public, anon, authenticated` 後 `grant execute to anon, authenticated, service_role`；靠 `p_token` 在伺服器端驗身分，工具箱現行以 anon 角色呼叫 RPC）：

1. `fin_report_delete_own(p_token text, p_id bigint)`
   - 行政刪除**自己建立**的案件（不經 gate，任何登入者只能刪自己的）。`user_id` 必須等於本人（`user_id` 為 null 的舊資料一律擋；代理人、組長、財務都不行）。
   - 只允許狀態 `submitted`／`resubmitted`／`rejected`；`processing`／`closed` 回「財務已在處理或已結案的案件不能刪除，請聯絡財務部」。
   - 先收集 `fin_report_files.path`，再 `delete from fin_reports where id=p_id and user_id=本人`。回 `{ok:true, id, paths}`。附件檔留在 Storage（由管理者統一清理）。
2. `fin_report_bo_list(p_token text, p_limit integer default 200)` → `{ok:true, actor:操作人姓名, rows}`
   - 同線上 `fin_report_admin_list`（最多 500 筆、`fin_report_row_json`），多回 `actor` 給頁首顯示「登入身分：○○」。
3. `fin_report_bo_line_list(p_token text)`、`fin_report_bo_set_line_notify(p_token text, p_user_id uuid, p_on boolean)`
   - 同線上 `fin_report_admin_line_list`／`fin_report_admin_set_line_notify`。
4. `fin_report_bo_reject(p_token text, p_id bigint, p_reason text)`
   - 同線上 `fin_report_admin_reject`（退件原因必填、已退件擋下），`rejected_by`＝操作人姓名；退件後 `fin_report_reject_notify(v_row, null)` LINE 通知填寫人本人，失敗不影響退件。
5. `fin_report_bo_delete(p_token text, p_id bigint)`
   - 同線上 `fin_report_admin_delete`（只刪主表，附件資料列 cascade；回 `paths`）。
6. `fin_report_bo_set_status(p_token, p_id, p_status, p_note default '', p_finance_files jsonb default null)`
   - `processing`／`closed`：規則與線上 `fin_report_admin_set_status` 相同（已退件請走補件流程、已結案不可改回處理中…）；`closed` 時 `handled_at=now()`、`handled_by=操作人姓名`、`review_note=left(trim(p_note),1000)`。
   - `p_finance_files`：只有 `closed` 且 `issue_type='金流明細表調閱申請'` 可帶，經 `fin_report_bo_files_clean` 驗證後寫入 `fin_report_finance_files`（`uploaded_by=操作人姓名`）。
   - `submitted`（回到待處理）：任何非 submitted 狀態都可以；已是 submitted 回「已經是待處理」。`status='submitted'`、`handled_at/handled_by=null`；退件原因、退件時間／人、通過備註、財務提供檔案**全部保留**。在 `payload.statusResetLog` 追加 `{at(UTC Z), from(舊狀態), by:操作人姓名, note}`。
7. `fin_report_bo_cancel_stop(p_token, p_id, p_reason default '', p_undo default false)`
   - 只限 `issue_type='止付通知'`。取消：payload 加 `stopCancelled:true, stopCancelledAt, stopCancelledBy, stopCancelReason`；恢復（`p_undo=true`）：`stopCancelled:false, stopUncancelledAt, stopUncancelledBy`，原取消時間、原因、取消人保留作紀錄。`status` 不變、不發 LINE。
8. `fin_report_bo_prepare_upload(p_token, p_ext)`
   - 副檔名規則同 `fin_report_prepare_upload`；路徑 `finance-admin/<uuid>.<ext>`；回 `{ok, path, publicUrl}`。
9. `fin_report_bo_set_files(p_token, p_id, p_add default '[]', p_remove_ids default '[]')`
   - 比照線上 `fin_report_finance_set_files`：只限金流明細表調閱申請、已結案、總數最多 10 個、只能刪本單的檔、沒有變更回錯；`uploaded_by=操作人姓名`。
10. `fin_report_bo_set_emergency_contacts(p_token text, p_id bigint, p_contacts jsonb)`（12/14 16:48 追加）
    - 只限 `issue_type='社宅包租金流相關(進件、解約或資料異動)'`。
    - `p_contacts` 必須是 array、最多 5 個、每個是 object `{name, relation, phone}`；各欄去空白（連續空白縮成一個）；三欄皆空的略過；部分空 → 「請完整填寫緊急聯絡人 N」；姓名、關係各最多 40 字；電話 6–30 字，只能有數字、空白、`-`、`+`、`( )`、`#`、分機字樣（分機／轉／ext／x），且至少一個數字（與前端相同）。
    - 寫入：先從 payload 移除 `emergencyCount` 與 `emergencyName|Relation|PhoneN`，再寫入新的扁平欄位（重新編號 1..n）與 `emergencyCount`；`payload.emergencyEditLog`（非 array 視為空）追加 `{at(UTC Z), by:操作人姓名}`。`status` 不變、不發 LINE。回 `{ok:true, row}`。

內部（`revoke all from public, anon, authenticated`，只 `grant execute to service_role`；擁有者 postgres 本來就可執行）：

11. `fin_report_bo_gate(p_token text) returns json`：見上方「權限判定方式」。
12. `fin_report_bo_files_clean(p_files jsonb) returns jsonb`
    - 比照 `fin_report_finance_files_clean`；路徑須符合 `^finance-admin/[0-9a-f-]{36}\.(jpg|jpeg|png|gif|webp|pdf|doc|docx|xls|xlsx|csv)$`，`url` 必須等於 public 前綴＋path，最多 10 個、不可重複。

### 判斷點（請處長／管理者確認）

- **刪除案件**：線上 `fin_report_admin_delete` 原本要另一組「修改密碼」（`toolbox_check_admin_edit`，見 `js/admin-edit-secret.js`）。新版 `fin_report_bo_delete` **改為與其他後台操作相同的身分驗證**（財務部＋簡為倢、邱奕棋、黃怡婷都能刪），不再另外要修改密碼。若要再限縮（例如只限某幾人才能刪），之後在 `fin_report_bo_delete` 內加條件即可。
- 名單沿用 `fin_report_can_approve_reject`（不含總經理室）；若要加人，改的是這支線上既有函式（本批不改）。

### 緊急聯絡人的資料格式（為何用扁平欄位）

- 存在 `fin_reports.payload`（jsonb）裡：`emergencyCount`（數字）＋ `emergencyName1`、`emergencyRelation1`、`emergencyPhone1`、`emergencyName2`…，最多 5 組。
- 不用 `[{name,relation,phone}]` 物件陣列，是因為既有的 `fin_report_resubmit_edit`（填寫人修改／補件）**只合併 payload 的純量與字串陣列**，物件陣列會被整個忽略；用扁平純量欄位，填寫人在修改／補件時就能改、增、刪緊急聯絡人，**不必改既有函式**。刪掉或變少的組，前端會把原本較大編號的欄位送空字串 `''` 覆蓋，並更新 `emergencyCount`。
- 新案件由既有送件函式把 payload 整包寫入，**不需新增資料表欄位、不需改送件函式**。
- `emergencyEditLog` 比照 `statusResetLog`：前後台不進一般欄位列表、修改／補件視窗不可編輯也不送出。
- 顯示範圍：包租金流項目為新媒合、續約轉包租、包租續約包租、解約再媒合/到期再媒合、房東或房客資料異動；「到期或解約退押申請」不顯示（後台若該筆退押案件原本就有資料才顯示編輯按鈕）。

## 套用順序

1. `apply.sql`（只新增函式；正式站舊後台繼續用密碼版 `fin_report_admin_*`，不受影響）
2. 測試站驗證新後台：財務部帳號、簡為倢、邱奕棋、黃怡婷可進入；其他帳號顯示無權限並導回工具箱；沒登入顯示請先登入。
3. 正式站前端上線（身分驗證版 `admin/fin-report-dashboard.html`）。
4. **之後**才套 `lockdown-legacy-secret.sql`，把舊的共用密碼入口從資料庫端關掉。在第 3 步之前套用，正式站後台會整個無法使用；若需要恢復，套 `unlock-legacy-secret.sql`。

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/pending-finance-backoffice-20261214/apply.sql
# …測試站驗證、正式站前端上線之後才執行：
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/pending-finance-backoffice-20261214/lockdown-legacy-secret.sql
```

### lockdown／unlock 的對象

`fin_report_admin_list(text,integer)`、`fin_report_admin_line_list(text)`、`fin_report_admin_set_line_notify(text,uuid,boolean)`、`fin_report_admin_reject(text,bigint,text)`、`fin_report_admin_set_status(text,bigint,text)`、`fin_report_admin_delete(text,bigint)`。
以 `to_regprocedure` 判斷存在才動，不存在略過；只動權限（lockdown：`revoke execute … from public, anon, authenticated`；unlock：`grant execute … to public, anon, authenticated`），不刪函式、不改內容；兩支都可重複執行。

## 套用前請確認

- `fin_report_files.report_id`、`fin_report_finance_files.report_id` 對 `fin_reports(id)` 是 **on delete cascade**（`fin_report_delete_own`、`fin_report_bo_delete` 與既有 `fin_report_admin_delete` 一樣只刪主表）：
  ```sql
  select conrelid::regclass, conname, confdeltype
  from pg_constraint
  where confrelid = 'public.fin_reports'::regclass and contype = 'f';
  -- confdeltype = 'c' 表示 cascade
  ```
- Storage bucket `fin-report` 允許 anon 上傳 `finance-admin/` 路徑（目前 bucket 為 public、anon 可上傳任何路徑）。

## 對既有資料的影響

- **無**。沒有資料表結構變更、沒有既有函式變更、沒有資料搬移；既有紀錄裡的「財務後台」字樣原樣保留。
- 只有使用者操作時才會改到「單筆」資料：行政刪除自己的案件、後台刪除／退件／改狀態／退回待處理（改 status＋payload.statusResetLog）、取消／恢復止付（只改 payload）、結案備註與財務檔案、編輯緊急聯絡人（只改該筆 payload 的 emergency* 與 emergencyEditLog）、LINE 通知勾選。
- lockdown／unlock 只改 6 支舊函式的執行權限，不碰資料。

## 相容性

- **SQL 未套用時**：新後台呼叫 `fin_report_bo_list` 收到 PGRST202，畫面顯示「後台身分驗證尚未啟用（資料庫待更新）」，**不會退回密碼登入**（處長要求取消密碼），也不導回工具箱；可按重新整理。行政前台「刪除自己的案件」提示「此功能尚未啟用（資料庫待更新）」，其他功能照常。
- 緊急聯絡人：送件端與填寫人修改／補件**不需要這份 SQL**（走既有送件函式與 `fin_report_resubmit_edit`）。
- **SQL 套用後、lockdown 前**：正式站舊後台（密碼版）照常可用；新後台用身分驗證。兩者並存。
- 舊前端／舊後台看到 `statusResetLog`、`stopCancelled*` 這些 payload 欄位時：前台列表不讀 payload；舊後台會把純量欄位以英文 key 顯示（陣列物件不顯示），不影響功能。
- 已知限制（既有行為，未在此修改）：`fin_report_resubmit_edit` 會合併填寫人送來的純量 payload 欄位，理論上填寫人可在補件時自送 `stopCancelled` 等鍵（與既有 `stopPaused` 相同情況）；新前端的修改／補件視窗不會顯示也不會送出這些欄位。

## 回滾

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/pending-finance-backoffice-20261214/rollback.sql
# 若已套 lockdown 且要讓舊密碼版後台恢復：
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/pending-finance-backoffice-20261214/unlock-legacy-secret.sql
```

rollback 刪除 `fin_report_delete_own` 與全部 `fin_report_bo_*`（共 13 支，另含草稿名稱的 if exists），不動舊的 `fin_report_admin_*`；**不會還原**已刪除的案件、已退回待處理的狀態、已寫入的操作人姓名、已寫入 payload 的 `statusResetLog`／`stopCancelled*`／`emergency*`／`emergencyEditLog` 紀錄與已上傳的 `finance-admin/` 檔案。rollback 後新後台會顯示「後台身分驗證尚未啟用（資料庫待更新）」。
