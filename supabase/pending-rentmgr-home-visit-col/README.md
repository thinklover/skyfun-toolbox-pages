# 修繕系統綁定率：家訪時間與接案欄

為倢要求在「修繕系統綁定率」同一張表加回「家訪時間」，並讓「接案」可改、跟列上的「儲存」一併存檔。

現有覆寫表 `public.rentmgr_repair_edits` 原本沒有這兩欄，也沒有可沿用的 jsonb 欄，所以需要資料庫變更。

## 變更內容

- 在 `rentmgr_repair_edits` 加 `visit_at timestamptz`（預計家訪時間）與 `case_handler text`（接案人員）
- 更新已存在的 `rentmgr_repair_edit_list`／`rentmgr_repair_edit_save`（函式簽名不變）；成功時回傳 `visitCol: true`
- 不新增資料表，權限仍只走已登入且具租管師專區權限的 RPC

## 套用狀態

為倢已核准（「可以套用，家訪時間和接案可以存」）。`apply.sql` 已於 2026-11-30（Asia/Taipei）套用到共用資料庫（xpbownhiedurytlyqszu）。測試站前端在 list RPC 回傳 `visitCol: true` 後會開放這兩欄存檔。

## 撤銷

要撤回時執行 `rollback.sql`（會拿掉這兩欄並還原先前的 list／save；既有修繕／備註覆寫會保留）。尚未有撤回核准前請不要執行。
