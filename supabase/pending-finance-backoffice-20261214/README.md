# pending-finance-backoffice-20261214（尚未套用）

處長 12/14：「1.行政端看是否能新增刪除自己的案件 2.儀錶板新增案件類別可以點選 3.新增搜尋案件時間 4.止付通知後台要可以看到通知跟取消 5.止付通知類別 6.所有案件都要可以回到待處理狀態。……財會就不要有前台了，他們要統一用後台，前台的功能後台都要有。」

處長 12/14 16:48 追加：「包租要跑金流」的案件要可以輸入緊急聯絡人（預設兩組、可增刪；姓名、關係、電話），送件端與後台都要能看、能改。

本資料夾是上述需求需要的資料庫函式。**狀態：尚未套用**。

## 內容

| 檔案 | 說明 |
| --- | --- |
| `apply.sql` | 新增 7 支函式（begin/commit 包住，`create or replace` 可重複執行） |
| `rollback.sql` | `drop function if exists` 這 7 支 |

全部是「新增函式」：**不改任何既有函式、不改資料表結構、不動既有資料**。
每支都是 `security definer`、`set search_path = public`，回傳 json；錯誤回 `{ok:false, error:'中文'}`。

### 函式

1. `fin_report_delete_own(p_token text, p_id bigint)` → anon, authenticated
   - 行政刪除**自己建立**的案件。以 `admin_qa_user_id(p_token)` 取得身分；`user_id` 必須等於本人（`user_id` 為 null 的舊資料一律擋；代理人、組長、財務都不行）。
   - 只允許狀態 `submitted`／`resubmitted`／`rejected`；`processing`／`closed` 回「財務已在處理或已結案的案件不能刪除，請聯絡財務部」。
   - 先收集 `fin_report_files.path`，再 `delete from fin_reports where id=p_id and user_id=本人`。回 `{ok:true, id, paths}`。附件檔留在 Storage（與後台刪除相同，由管理者統一清理）。
2. `fin_report_admin_set_status_v2(p_secret, p_id, p_status, p_note default '', p_finance_files jsonb default null)` → anon, authenticated
   - 總管密碼（`toolbox_check_admin`）。
   - `processing`／`closed`：規則與線上 `fin_report_admin_set_status` 相同（已退件請走補件流程、已結案不可改回處理中…）；`closed` 時 `handled_at=now()`、`handled_by='財務後台'`、`review_note=left(trim(p_note),1000)`。
   - `p_finance_files`：只有 `closed` 且 `issue_type='金流明細表調閱申請'` 可帶，經 `fin_report_admin_files_clean` 驗證後寫入 `fin_report_finance_files`（`uploaded_by='財務後台'`）。
   - `submitted`（回到待處理）：任何非 submitted 狀態都可以；已是 submitted 回「已經是待處理」。`status='submitted'`、`handled_at/handled_by=null`；退件原因、退件時間／人、通過備註、財務提供檔案**全部保留**。在 `payload.statusResetLog` 追加 `{at(UTC Z), from(舊狀態), by:'財務後台', note}`。
3. `fin_report_admin_cancel_stop(p_secret, p_id, p_reason default '', p_undo default false)` → anon, authenticated
   - 只限 `issue_type='止付通知'`。取消：payload 加 `stopCancelled:true, stopCancelledAt, stopCancelledBy:'財務後台', stopCancelReason`；恢復（`p_undo=true`）：`stopCancelled:false, stopUncancelledAt, stopUncancelledBy`，原取消時間與原因保留作紀錄。`status` 不變、不發 LINE。
4. `fin_report_admin_prepare_upload(p_secret, p_ext)` → anon, authenticated
   - 副檔名規則同 `fin_report_prepare_upload`；路徑 `finance-admin/<uuid>.<ext>`；回 `{ok, path, publicUrl}`。
5. `fin_report_admin_files_clean(p_files jsonb) returns jsonb` → **只給內部**（revoke public/anon/authenticated；擁有者 postgres 與 service_role 可執行）
   - 比照 `fin_report_finance_files_clean`；路徑須符合 `^finance-admin/[0-9a-f-]{36}\.(jpg|jpeg|png|gif|webp|pdf|doc|docx|xls|xlsx|csv)$`，`url` 必須等於 public 前綴＋path，最多 10 個、不可重複。
6. `fin_report_admin_set_files(p_secret, p_id, p_add default '[]', p_remove_ids default '[]')` → anon, authenticated
   - 比照線上 `fin_report_finance_set_files`：只限金流明細表調閱申請、已結案、總數最多 10 個、只能刪本單的檔、沒有變更回錯；`uploaded_by='財務後台'`。
7. `fin_report_admin_set_emergency_contacts(p_secret text, p_id bigint, p_contacts jsonb)` → anon, authenticated（12/14 16:48 追加）
   - 總管密碼（`toolbox_check_admin`），不過回「密碼錯誤」。只限 `issue_type='社宅包租金流相關(進件、解約或資料異動)'`。
   - `p_contacts` 必須是 array、最多 5 個、每個是 object `{name, relation, phone}`；各欄去空白（連續空白縮成一個）；三欄皆空的略過；部分空 → 「請完整填寫緊急聯絡人 N」；姓名、關係各最多 40 字；電話 6–30 字，只能有數字、空白、`-`、`+`、`( )`、`#`、分機字樣（分機／轉／ext／x），且至少一個數字（與前端相同）。
   - 寫入：先從 payload 移除 `emergencyCount` 與 `emergencyName|Relation|PhoneN`，再寫入新的扁平欄位（重新編號 1..n）與 `emergencyCount`；`payload.emergencyEditLog`（非 array 視為空）追加 `{at(UTC Z), by:'財務後台'}`。`status` 不變、不發 LINE。回 `{ok:true, row: fin_report_row_json(新列)}`。

### 緊急聯絡人的資料格式（為何用扁平欄位）

- 存在 `fin_reports.payload`（jsonb）裡：`emergencyCount`（數字）＋ `emergencyName1`、`emergencyRelation1`、`emergencyPhone1`、`emergencyName2`…，最多 5 組。
- 不用 `[{name,relation,phone}]` 物件陣列，是因為既有的 `fin_report_resubmit_edit`（填寫人修改／補件）**只合併 payload 的純量與字串陣列**，物件陣列會被整個忽略；用扁平純量欄位，填寫人在修改／補件時就能改、增、刪緊急聯絡人，**不必改既有函式**。刪掉或變少的組，前端會把原本較大編號的欄位送空字串 `''` 覆蓋，並更新 `emergencyCount`。
- 新案件由既有送件函式把 payload 整包寫入，**不需新增資料表欄位、不需改送件函式**。
- `emergencyEditLog` 比照 `statusResetLog`：前後台不進一般欄位列表、修改／補件視窗不可編輯也不送出。
- 顯示範圍：包租金流項目為新媒合、續約轉包租、包租續約包租、解約再媒合/到期再媒合、房東或房客資料異動；「到期或解約退押申請」不顯示（後台若該筆退押案件原本就有資料才顯示編輯按鈕）。

## 套用前請確認

- `fin_report_files.report_id`、`fin_report_finance_files.report_id` 對 `fin_reports(id)` 是 **on delete cascade**（`fin_report_delete_own` 與既有 `fin_report_admin_delete` 一樣只刪主表）：
  ```sql
  select conrelid::regclass, conname, confdeltype
  from pg_constraint
  where confrelid = 'public.fin_reports'::regclass and contype = 'f';
  -- confdeltype = 'c' 表示 cascade
  ```
- Storage bucket `fin-report` 允許 anon 上傳 `finance-admin/` 路徑（目前 bucket 為 public、anon 可上傳任何路徑）。

## 對既有資料的影響

- 無資料表結構變更、無既有函式變更、無資料搬移。
- 只有使用者操作時才會改到「單筆」資料：行政刪除自己的案件、後台退回待處理（改 status＋payload.statusResetLog）、後台取消／恢復止付（只改 payload）、後台結案備註與財務檔案、後台編輯緊急聯絡人（只改該筆 payload 的 emergency* 與 emergencyEditLog）。
- 緊急聯絡人：既有案件沒有 emergency* 欄位，畫面就不顯示該行；**對既有資料沒有任何影響**。

## 相容性

- **SQL 未套用時**：新前端（後台、行政前台）呼叫新函式會收到 PGRST202，畫面提示「此功能尚未啟用（資料庫待更新）」；其他功能照常。後台「開始處理／結案」在沒有備註、沒有財務檔案時自動退回呼叫舊的 `fin_report_admin_set_status`。
- 緊急聯絡人：送件端與填寫人修改／補件**不需要這份 SQL**（走既有送件函式與 `fin_report_resubmit_edit`，SQL 未套用也能用）；只有後台「編輯緊急聯絡人 → 儲存」需要第 7 支，未套用時提示「緊急聯絡人：此功能尚未啟用（資料庫待更新）」，其他功能照常。
- **SQL 套用後**：舊正式前端不呼叫新函式，完全不受影響。舊前端／舊後台看到 `statusResetLog`、`stopCancelled*` 這些 payload 欄位時：前台列表不讀 payload；舊後台會把純量欄位以英文 key 顯示（陣列物件不顯示），不影響功能。
- 已知限制（既有行為，未在此修改）：`fin_report_resubmit_edit` 會合併填寫人送來的純量 payload 欄位，理論上填寫人可在補件時自送 `stopCancelled` 等鍵（與既有 `stopPaused` 相同情況）；新前端的修改／補件視窗不會顯示也不會送出這些欄位。

## 套用

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/pending-finance-backoffice-20261214/apply.sql
```

## 回滾

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/pending-finance-backoffice-20261214/rollback.sql
```

rollback 只刪除這 7 支函式；**不會還原**已刪除的案件、已退回待處理的狀態、已寫入 payload 的 `statusResetLog`／`stopCancelled*`／`emergency*`／`emergencyEditLog` 紀錄與已上傳的 `finance-admin/` 檔案。
