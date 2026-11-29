# 前台金流處理／下載權限（未套用到共用資料庫）

前台「一鍵下載、處理中、通過、退件」只顯示給：

- 工具箱帳號部門（`toolbox_accounts.team` / `skyfunAuth.getUser().team`）為「財務部」
- 或姓名為 簡為倢、黃怡婷、邱奕棋（空白已正規化）

這比現有共用函數 `fin_report_is_finance` 更窄。現有函數同時包含 行政管理部、總經理室，並用於：

- `fin_report_list_for_finance`（看全部案件）
- `fin_report_finance_set_status` / `fin_report_finance_reject`（狀態變更）

此目錄僅作記錄，**不要**把更窄的判斷套到正式／共用 Supabase：會同時改到正式站的案件列表與動作 RPC，也會讓行政／總經理室不再能看全部案件。

目前的權限收斂只在測試站前台畫面與 click handler。後果：

- 行政管理部、總經理室仍可透過既有 RPC 看到全部案件，前台仍看得到「案件明細」
- 他們若略過畫面、直接呼叫 `fin_report_finance_set_status` / `fin_report_finance_reject`，共用後端仍會允許
- 「一鍵下載」是瀏覽器端用已載入的案件資料與附件打包（JSZip），沒有另外的下載 API

若之後要在後端也收斂，需另開只影響測試環境的函數或參數，且不可直接覆蓋共用 `fin_report_is_finance`。
