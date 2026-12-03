# 系統欄位更改通報：系統問題／系統修改BUG（待核准）

前台已先上測試站。這份 SQL 還沒套用；等處長說「套用」再跑 `apply.sql`。

## 做了什麼

不改資料表，新欄位寫進既有 `transfer_extra`：`systemIssue`、`contractStatus`、`modifyItems`、`systemBug`。

- `biz_system_change_parse_system_issue`：勾選「系統問題」時必填契約狀態、至少一個修改項目。**任何狀態／項目都可以送單**，先到營業處經理。
- `biz_system_change_submit`、`biz_system_change_resubmit`：寫入上述欄位；勾選「系統修改BUG」時一併寫入 `systemBug`。LINE 類型會帶這些資訊。
- `biz_system_change_is_self_editable`、`biz_system_change_transfer`：
  - 系統問題：處長轉交行政沿用原本行政管理部名單（不含黃怡婷、簡為倢、邱奕棋、工讀生）。處長在忙時仍可轉給行政。
  - 轉交管理員：承辦處長與承辦行政都可轉給黃怡婷。但若契約狀態是預審中／預審通過／預審退件／複審中／複審退件，且修改項目都在（契約書內容、物件資料（租金除外）、安全檢核表、房客相關資料）內，則擋下，訊息：「此情況行政、主管（含處長）可自行修改」。
  - 系統修改BUG：處長轉交行政時，對象必須是行政小組長（職稱「行政專員組長」，或北區侯思廷、中區童翊桓、南區李芷琳）。

## 回滾

跑 `rollback.sql`，會回到 2026-12-03 已套用的侯思廷版本（submit／resubmit／transfer），並刪掉新函式。既有案件的 `transfer_extra` 不會刪除。
