# 系統欄位更改通報：系統問題（待核准）

前台已先上測試站。這份 SQL 還沒套用；等處長說「套用」再跑 `apply.sql`。

## 做了什麼

不改資料表，新欄位寫進既有 `transfer_extra`：`systemIssue`、`contractStatus`、`modifyItems`。

- `biz_system_change_parse_system_issue`：勾選系統問題時必填契約狀態、至少一個修改項目。契約狀態是預審中／預審通過／預審退件／複審中／複審退件（修改項目都在主管可自行改的四項內）就擋送單，訊息：「此情況行政、主管（含處長）可自行修改，不需送單」。複審通過／待產編／已生效可送。
- `biz_system_change_submit`、`biz_system_change_resubmit`：寫入上述欄位，LINE 類型會帶契約狀態與修改項目。
- `biz_system_change_is_admin_lead`、`biz_system_change_transfer`：系統問題案件，營業處經理轉交行政時，對象必須是行政小組長。辨識方式：職稱「行政專員組長」，或姓名為組織圖的北區侯思廷、中區童翊桓、南區李芷琳。

## 回滾

跑 `rollback.sql`，會回到 2026-12-03 已套用的侯思廷版本（submit／resubmit／transfer），並刪掉兩個新函式。既有案件的 `transfer_extra` 不會刪除。
