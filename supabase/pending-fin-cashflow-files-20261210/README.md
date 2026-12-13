# 財會專區：金流明細表調閱申請「財務提供檔案」

## 狀態

**未套用，待處長說「套用」。**（本目錄只有 SQL 檔；未連線、未執行於共用資料庫。只在本機暫時 PostgreSQL 17（@embedded-postgres）驗證過）

## 需求

處長 12/10：

> 金流表調閱申請財務那邊要有欄位可以放檔案上去，然後按通過，行政就可以看到了。

issue_type＝`金流明細表調閱申請` 的案件，財務在「通過」時可同時上傳「財務提供檔案（金流明細表）」；通過後申請人／代理人／組長／行政（所有看得到該案件的人）可在案件卡上點開。與申請人原附件（`fin_report_files`）分開存放、分開顯示。

## 內容（apply.sql，可重複執行）

| 物件 | 權限 | 說明 |
|---|---|---|
| 表 `fin_report_finance_files`（id, report_id→fin_reports on delete cascade, path, name, kind, public_url, uploaded_by, created_at） | RLS on；`revoke all from anon, authenticated`（含序號） | 比照 `fin_report_files`，只經 security definer RPC 存取；有 report_id index。**不放進 fin_report_files**，避免混進申請人的修改／補件流程 |
| `fin_report_finance_files_json(bigint) returns json` | 內部；`revoke all from public, anon, authenticated` | `[{id,name,kind,url}]` 依 id 排序，無檔回 `[]` |
| `fin_report_finance_files_clean(jsonb, uuid) returns jsonb` | 內部；同上 | 驗證：最多 10 個；url 必須＝`https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/`‖path；path 必須是 `<呼叫者 uid>/<uuid>.<jpg…xlsx,csv>`（與 prepare_upload 產生規則一致）；同批 path 不可重複；name 空白→「財務提供檔案」、left 120；kind 只收 image／file。錯誤 raise exception，呼叫端 catch 成 `{ok:false,error}`（「財務附檔網址不正確」「財務附檔最多 10 個」） |
| `fin_report_row_json` | 不變（非 definer、sql stable） | 現行全文，只在尾端加 `'financeFiles'`（status＝closed 才查，否則 `[]`） |
| `fin_report_mine` | 不變 | 現行全文，只在 `b.obj` 加 `'financeFiles'`（closed 才查） |
| `fin_report_prepare_upload` | 不變 | 現行全文，只在副檔名白名單加 `csv` |
| `fin_report_finance_set_status` | **drop 4 參數版 → create 5 參數版**；grant anon, authenticated, service_role | 新增 `p_finance_files jsonb default null`。其餘現行邏輯一字不改，只加：非空陣列時僅允許 `closed`（否則「財務提供檔案只能在通過時附上」）、案件須為金流明細表調閱申請（否則「此類型案件不需財務提供檔案」）、檔案驗證；**全部驗證與原本的狀態檢查都過了、update 之後才 insert**；回傳 `fin_report_row_json(v_row)`（已含 financeFiles） |
| `fin_report_finance_set_files(p_token, p_id, p_add jsonb default '[]', p_remove_ids jsonb default '[]') returns json` | grant anon, authenticated, service_role | 已通過的金流明細表調閱案件補傳／刪除財務檔案。權限同 set_status（登入、`fin_report_can_approve_reject`、`fin_report_can_touch`）；案件 `for update` 鎖列；須 closed 且為金流明細表調閱申請；remove_ids 只能刪本單的；新增沿用同一驗證（也不可與本單現有 path 重複）；異動後總數 ≤ 10；兩者皆空回「沒有變更」；回 `{ok:true,row}` |
| Storage bucket `fin-report` | — | `allowed_mime_types` 尾端附加 `text/csv`（已含則不動；若為 null＝不限制也不動）。前端上傳 CSV 一律 contentType `text/csv` |

### 為什麼 drop 舊版 set_status

簽章改變後若 4／5 參數兩個 overload 並存，PostgREST 以 named args 呼叫時會歧義（PGRST203）。5 參數版的新參數有 default，舊呼叫（`p_token,p_id,p_status[,p_note]`）照樣對到 5 參數版，行為不變（本機測試已驗）。

### 不需要改的

- `fin_report_list_for_finance`：回傳 `fin_report_row_json`，自動帶 financeFiles（本機測試驗證其 functiondef 未變）。
- `fin_report_get_for_edit`／`fin_report_resubmit_edit`：不動。財務檔案與申請人編輯流程隔離（get_for_edit 只給 rejected 案件，row_json 對非 closed 一律回 `[]`）。
- Storage policy：anon 對 bucket 已有 insert policy，財務沿用 `fin_report_prepare_upload`＋storage.upload 即可。

### 注意

- `prepare_upload` 加 csv 後，理論上申請人也能拿到 csv 路徑；但申請人前端 `OK_EXT` 未改（選不到 csv），且 `fin_report_submit` 的附件流程不變。
- 讀取權限：financeFiles 只出現在呼叫者本來就看得到的列（mine 依 `fin_report_in_scope`；list_for_finance 依現行規則），未新增任何讀取入口。
- Storage 為 public bucket，檔案網址本來就是公開網址（與申請人附件相同）。

## 回滾（rollback.sql，可重複執行）

drop `fin_report_finance_set_files`、5 參數 set_status → 還原現行 4 參數版（含 grant）；row_json／mine／prepare_upload 還原現行全文；drop 兩個內部函式與 `fin_report_finance_files` 表（**已上傳的財務檔案紀錄會一併刪除**，Storage 檔案本身不刪）；bucket 用 `array_remove` 拿掉 `text/csv`（順序與原清單相同）。

## 套用順序

1. 套 apply.sql。
2. 前端（js/fin-report.js、css/fin-report.css，快取字串 `-cfatt1`）可先上也可後上：
   - 前端先上、SQL 未套：財務選了檔按通過 → 先上傳檔案，set_status 回「找不到函式」→ 顯示「財務上傳檔案功能尚未啟用（後端更新中），請先不要通過，或清空檔案後再通過」，**不會默默改成不帶檔通過**；不選檔通過照舊。CSV 會因 bucket 未允許而顯示「CSV 格式後端尚未啟用，請改傳 xlsx 或 PDF」。
   - SQL 先套、前端未上：舊前端呼叫 set_status 不帶 p_finance_files，行為不變；row 多一個 financeFiles 欄位，舊前端忽略。

## 本機驗證

`/workspace/fin-cashflow-files-20261210/test/pg-test.sh`（本機 /tmp/cfpg:54331，測完刪除）：local-stubs＋db/live_*.sql（共用 DB 現行定義）→ apply 兩次 → 測試 → rollback 兩次；涵蓋權限、驗證失敗不寫入、讀取（本人／代理人／組長／財務／小組長／無關第三人）、set_files、prepare_upload csv、bucket mime、rollback 後 functiondef md5 與現行一致。
