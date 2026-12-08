# 客訴處理專區：流程追蹤補強（待套用）

狀態：**未套用**。等處長說「套用」才在 Supabase 專案 `xpbownhiedurytlyqszu` 執行 `apply.sql`。

## 為什麼要這份
前台 20261208 flow1 版（`js/complaint-desk.js`）的流程追蹤資料（填單人 `createdBy`、主管回覆 `replies` 與每一版 `versions`、卡住原因 `blocker`）都存在案件 JSON 裡，
`complaint_desk_save` 原本就整筆照存，所以**不套用也能用**。這份只是補強：

1. `complaint_desk_list` 每筆多帶 `_createdBy`（資料庫記的登錄帳號）、`_updatedBy`、`_updatedAt` → **舊案件也看得到填單人**。
2. `complaint_desk_save`
   - 填單人以資料庫為準（新增＝登入者；更新保留原值），前台改不掉。
   - 流程紀錄只能變多；主管回覆不能刪、修改紀錄不能變少（「修改不可覆蓋歷史」由後端保證）。
   - `_` 開頭欄位不存。

不新增資料表、不改 RLS／grant（與原本相同：前台 token 驗證，函式內檢查可看範圍）。

## 依賴
`complaint_desk_scope`、`complaint_desk_can_see`、`complaint_desk_cases`、`complaint_desk_deleted`（pending-complaint-desk-store，已在使用）。

## 回滾
`rollback.sql`：兩個函式改回 pending-complaint-desk-store 原版。案件 JSON 新欄位保留、原版前台會忽略。

## 套用後驗證建議
- 用 begin/rollback 交易測：舊案件 list 有 `_createdBy`；save 把 history 少一筆 → ok=false；replies 少一則 → ok=false；正常新增回覆 → ok=true。
