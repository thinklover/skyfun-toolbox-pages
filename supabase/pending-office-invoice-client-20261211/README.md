# 財會專區：行政「我通報的案件」商辦部客戶名稱（pending-office-invoice-client-20261211）

## 狀態

**已套用。** 2026-12-11 10:22（台北時間），經為倢確認（12/11「正式版確認，可以上正式版。」）後，以 migration `office_invoice_client_20261211`（version `20261211022218`）套用到共用 Supabase（project xpbownhiedurytlyqszu）。套用前確認 `fin_report_mine` 定義與 rollback.sql 基底一致（md5 3ab867d0…）；套用後 `pg_get_functiondef` 已含 `officeClient`，且保留 `stopPauseReason`，ACL 不變。回滾見 rollback.sql。

（以下為套用前的原始說明）

**未套用。** 為倢規定這次不能改資料庫，所以本資料夾只放待套用的檔案。沒有連線，也沒有在共用 Supabase 執行過任何指令。

- `apply.sql`：重建 `fin_report_mine`（begin/commit，結尾 `notify pgrst, 'reload schema'`，可重複執行）
- `rollback.sql`：把 `fin_report_mine` 還原為 `pending-fin-stop-pause-20261211/apply.sql` 第 2 段（共用 DB 現行版本），一字不改，可重複執行
- 兩檔由 `/workspace/office-invoice-client-20261211/test/pg/gen-sql.py` 產生：以現行全文為底做精準字串替換，並 assert 恰好命中 1 次

**套用順序：** 前端（`js/fin-report.js`）可以先上。後端還沒套用時，`fin_report_mine` 沒有 `officeClient`，行政介面的行為與現在相同（標題只顯示項目），不會出錯。

## 需求

為倢 12/11：「商辦部案件明細，若需求項目為僅開立發票，客戶的名字不會在紅框內出現，其他路徑有」。

財會介面（`fin_report_list_for_finance` 有 payload）已在前端 `caseClientDisplay` 修好。行政介面「我通報的案件」（`fin_report_mine`）不回傳 payload，包括代理人、小組長、管轄地區的視角，所以前端拿不到 invoiceBuyer／invoiceClient／refundClient，必須由後端算好再回傳。

## 變更內容

`public.fin_report_mine(p_token text)`：以現行全文為底，只在 `stopPauseReason` 之後加一欄 `officeClient`（text），其餘一字不改。用 create or replace，ACL 不變。

- 只有在 `btrim(issue_type) = '商辦部'`，而且 `address`／`clientInfo` 合併後去空白為空（也就是 mine 回傳的 `address` 是空的）時才計算；其他情況一律回傳 `''`
- 退押項目（`btrim(officeItem) = '退押'`）的順序是 `refundClient` → `invoiceClient` → `invoiceBuyer`
- 其他項目的順序是 `invoiceClient` → `invoiceBuyer`。`refundClient` 只在退押區可填，其他項目不採用，以免帶到切換項目後的殘值
- 每個值都用 `nullif(btrim(…, E' \t\r\n　'), '')` 處理，去掉頭尾的半形空白、Tab、換行與全形空白，和前端 `trim()` 一致。只採 `jsonb_typeof` 為 string／number 的值，object、array、boolean 會略過
- 用 `->>` 與 `jsonb_typeof` 取值，payload 是陣列、純字串或怪值都不會 raise
- 代理人（viaProxy）、組員（viaMember）、管轄地區（viaArea）的列是由 `b.obj::jsonb || …` 外包而成，所以 `officeClient` 也會一併帶出。管轄地區原本就不含商辦部案件，所以 viaArea 列的 officeClient 都是 `''`

## 前端（`js/fin-report.js` `caseClientDisplay`）

- `r.address` 有值時照舊使用 address
- 沒有 `r.payload`，而且 `r.officeClient` 是字串時，取 `officeClient.trim()`
- 沒有 `officeClient`（後端未套用）、或值不是字串時，維持原本的邏輯（標題只顯示項目）
- 搜尋也會比對 officeClient

## 驗證（本機 embedded PostgreSQL 17，不是共用 DB）

`bash /workspace/office-invoice-client-20261211/test/pg/pg-test.sh`（輸出在 `test/pg/pg-test.out`），共 62 項，全部 PASS。

- 載入順序比照 pending-fin-stop-pause 的測試：stubs → live_*.sql → cashflow-files → reject-notify → **stop-pause apply（共用 DB 現行，本次基底）** → 測資 → 快照 → 本次 apply 跑兩次 → 驗證 → rollback 跑兩次 → 再 apply
- 本人視角 21 種 payload 的 officeClient 都正確，涵蓋各路徑、舊資料、退押優先順序、殘值、只有空白、全形空白、數字、object／boolean／array、payload 為陣列或字串、非商辦、issue_type 前後空白或 null
- 代理人與小組長視角的 officeClient 與本人視角相同；管轄地區 viaArea 列是 `''`
- 去掉 officeClient 後，各視角的 mine 輸出（含列序、viaX、stopPaused*、未登入回應）與 apply 前完全相同
- 函式定義 diff 只有新增的段落；mine 的 ACL 不變；其他 public 函式的定義與 ACL 都不變
- rollback 後，mine 的 md5 與各視角輸出都回到 stop-pause 版本；re-apply 後與第一次 apply 相同

## 風險與回滾

- 風險低：只是在回傳裡多加一欄唯讀計算欄位，不寫資料、不改表
- 回滾：執行 `rollback.sql`。前端若沒有一起回滾，也只會退回「標題只顯示項目」
