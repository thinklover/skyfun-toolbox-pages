# 客訴處理專區：盧冠云看不到租賃管理部客訴（待「套用」）

狀態：**已套用** 2026-12-08 16:48（台北時間），處長 t662u「套用」；migration `complaint_desk_lu_rental_20261208`。驗證：盧冠云範圍 20→21 處（含租賃管理部），瓊林路 B2M20400216、土城裕民路 B2M30400151 皆可看到。Supabase 專案 xpbownhiedurytlyqszu（測試／正式共用）。

## 原因
- 案件 `618327d2…`（星鴻B2M20400216，瓊林路）：處所「租賃管理部」、轉送主管「盧冠云」、登錄人侯思廷，2026-12-08 15:46 建檔。
- LINE 通知 `complaint_desk_notify` 用 `complaint_desk_office_managers`（部門窗口表：租賃管理部 → 盧冠云），所以他收到推播。
- 工具箱列表 `complaint_desk_list` 用 `complaint_desk_can_see`：只看「全部處所」／「自己登錄」／「處所在可看範圍」三種，**不看轉送主管**。
- 盧冠云在 `complaint_desk_viewers` 有後台自訂範圍（20 個營業處，2026-12-07 10:35 設定），沒有「租賃管理部」（該部門 2026-12-07 23:21 才加入名單）。
- 結果：他看不到這件，也看不到另一件租賃管理部案件 `6f4c11fb…`（星鴻B2M30400151，土城裕民路）。

## 修正
`apply.sql`：只把「租賃管理部」加進盧冠云那一列的 offices。

## 回滾
`rollback.sql`。

## 未做（可選）
- 轉送主管本人一定看得到轉送給他的案件：需要改 `complaint_desk_can_see`（以及 list／save／prepare_upload 傳入 supervisor），屬函式變更，範圍較大，未做。
