# 修繕系統綁定率：家訪時間與接案欄（待核准）

為倢要求在「修繕系統綁定率」同一張表加回「家訪時間」，並讓「接案」可改、跟列上的「儲存」一併存檔。

現有覆寫表 `public.rentmgr_repair_edits` 沒有這兩欄，也沒有可沿用的 jsonb 欄，所以需要資料庫變更。本目錄 SQL **尚未套用**共用資料庫。

## 變更內容

- 在 `rentmgr_repair_edits` 加 `visit_at timestamptz`（預計家訪時間）與 `case_handler text`（接案人員）
- 更新已存在的 `rentmgr_repair_edit_list`／`rentmgr_repair_edit_save`（函式簽名不變）
- 不新增資料表，權限仍只走已登入且具租管師專區權限的 RPC

## 前端狀態

測試站已先把欄位與選擇器做出來，但在本 SQL 核准並套用前，家訪時間與接案無法存檔（輸入會停用）。其他已核准欄位的儲存不受影響。

## 套用／撤銷

核准後執行 `apply.sql`。要撤回時執行 `rollback.sql`（會拿掉這兩欄並還原先前的 list／save；既有修繕／備註覆寫會保留）。
