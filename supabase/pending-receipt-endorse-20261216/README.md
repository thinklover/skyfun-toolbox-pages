# 領據照會完成（pending-receipt-endorse-20261216）

## 狀態

**未套用，待說「套用」。** 本資料夾只有待套用檔，沒有連線、也沒有在共用 Supabase 執行過。

- `apply.sql`：新增 `fin_report_submit_receipt_endorse`、`fin_report_receipt_endorse_mine`（begin/commit，結尾 `notify pgrst, 'reload schema'`，可重複執行）
- `rollback.sql`：刪除這兩個函式。已寫入 `fin_reports` 的案件不刪。

後端還沒套用時，業務主管按送出只會看到「領據照會完成尚未啟用（後台更新中）」，不會寫入任何資料。

## 需求

把 Google 表單「星鴻／星華領款收據處長照會登記表」做進工具箱「業務主管專區」。業務主管填完後，財會後台要看得到，並多一個分類「領據照會完成」。

欄位與表單相同：照會主管（全名）、物件地址（保留空白）、出租人姓名、承租人姓名、照會日期、照會時間、備註（選填）。

## 設計

- 寫進既有 `fin_reports`，`issue_type` 固定為 `領據照會完成`。不改 `fin_report_submit`，所以不會碰到其他財會類型的公司系統比對。
- 不新增資料表、不加欄位。狀態沿用預設 `submitted`（後台顯示待處理），財務可照既有流程處理、結案、退件。
- 填表人是登入帳號（`user_name`）；姓名欄是表單上的照會主管（`full_name`）。處所用帳號處別，不由前端自填。
- 只有業務主管可送：總經理室、營業處經理、儲備處經理、儲備營業處經理、營業區協理、區協理，以及全區開通的簡為倢、邱奕棋、黃怡婷。工讀生不可送。
- 送出後用既有 `fin_report_push_finance` 通知已勾選的財務 LINE。
- 財會後台 `fin_report_admin_list` 與財會介面清單本來就回傳全部類型，分類篩選在前台完成。

### payload

| 鍵 | 顯示 |
|---|---|
| `endorseSupervisor` | 照會主管 |
| `address` | 物件地址 |
| `lessor` | 出租人姓名 |
| `lessee` | 承租人姓名 |
| `endorseDate` | 照會日期（`YYYY-MM-DD`） |
| `endorseTime` | 照會時間（`HH:MM`，24 小時制） |
| `note` | 備註（沒填就不寫這個鍵） |
