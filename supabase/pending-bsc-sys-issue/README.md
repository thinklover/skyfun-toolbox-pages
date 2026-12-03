# 系統欄位更改通報：系統問題／系統修改BUG（待核准）

前台已先上測試站。這份 SQL 還沒套用；等處長說「套用」再跑 `apply.sql`。

## 做了什麼

不改資料表。每張新單都走系統問題流程，欄位寫進既有 `transfer_extra`：`systemIssue`、`contractStatus`、`systemBug`。修改範圍讀案件上的 `nodes`（需修改節點）。舊單若有 `depositIssue`／`robotIssue` 仍會保留顯示，不刪除。

- `biz_system_change_normalize_node`：舊節點值相容對應——物件→物件資料（租金除外）、房客→房客相關資料、合約→契約書內容；安全檢核表不變。送單時寫入新名稱。
- `biz_system_change_parse_system_issue`：每張單必填契約狀態。**任何狀態／節點都可以送單**，先到營業處經理。
- `biz_system_change_submit`、`biz_system_change_resubmit`：寫入上述欄位；勾選「系統修改BUG」時一併寫入 `systemBug`。需修改節點會正規化後寫入 `nodes`。LINE 類型會帶契約狀態，節點另列在原有「節點」欄。若舊客戶端仍送租押金／機器人欄位，後端檢查維持相容。
- `biz_system_change_is_self_editable`、`biz_system_change_transfer`：
  - 系統問題（新單皆屬此類）：處長轉交行政沿用原本行政管理部名單（不含黃怡婷、簡為倢、邱奕棋、工讀生）。處長在忙時仍可轉給行政。
  - 轉交管理員：承辦處長與承辦行政都可轉給黃怡婷。但若契約狀態是預審中／預審通過／預審退件／複審中／複審退件，且需修改節點（含舊值正規化後）都在（物件資料（租金除外）、安全檢核表、房客相關資料、契約書內容）內，則擋下，訊息：「此情況行政、主管（含處長）可自行修改」。
  - 系統修改BUG：處長轉交行政時，對象必須是行政小組長（職稱「行政專員組長」，或北區侯思廷、中區童翊桓、南區李芷琳）。

## 回滾

跑 `rollback.sql`，會回到 2026-12-03 已套用的侯思廷版本（submit／resubmit／transfer），並刪掉新函式。既有案件的 `transfer_extra` 與已寫入的新節點名稱不會自動還原。
