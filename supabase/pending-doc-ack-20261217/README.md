# pending-doc-ack-20261217（T-163，尚未套用）

「秘書及專案任務管理辦法（115/10/12 版）」閱畢知悉：前台顯示誰已閱、誰還沒閱。

## 沿用既有機制（不需本 SQL 就能用）
- 寫入：既有 `toolbox_notice_ack_set(p_token, 'secretary-policy-1151012')`，存進既有 `toolbox_notice_ack` 表。
  user_id 由登入 token 決定，`on conflict do nothing`，所以只能記自己、不會重複、不能代簽或覆蓋別人。
- 自己的狀態：既有 `toolbox_notice_ack_mine(p_token)`。
- 後台「公告已閱確認」只認它自己的公告代碼，新代碼不會混進那張表。

## 本 SQL 新增（只讀，不建表不改表）
- `toolbox_doc_ack_audience()`：應閱名單（status=active、真實姓名＝排除測試帳號、非工讀生，且有行政專區或業務主管專區權限；規則同前端 canEnterAdminZone／canEnterBizSupervisor）。不開放直接呼叫。
- `toolbox_doc_ack_status(p_token, p_doc_id)`：只接受 `secretary-policy-1151012`；只有應閱名單內的人能看；回應閱名單（姓名、處別、職稱）＋該文件的閱畢紀錄。
- 套用前唯讀試算：應閱名單 81 人（2026-12-17 唯讀查詢，已排除測試帳號）。

## 套用前前端行為
- 「✓ 閱畢知悉」按鈕照常可按、會記錄；自己的「已於 … 閱畢知悉」照常顯示。
- 名單區顯示「閱畢名單待資料庫更新（尚未套用）」，不報錯、不白屏。

## 風險
- 只新增唯讀函式；名單會讓應閱者彼此看到姓名、處別、職稱與閱畢時間（為倢要求「前台看得到誰還沒閱畢」）。
- rollback 只 drop 這兩個函式，不刪任何閱畢紀錄。
