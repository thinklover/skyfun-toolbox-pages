# 財會案件儀表板：行政只看自己的案件＋代理對象的案件（待處長說「套用」）

狀態：**未套用**。`apply.sql` 套用、`rollback.sql` 還原。

## 現況（套用前）
`fin_report_list_for_finance` 只用 `fin_report_is_finance` 判斷，行政管理部整個部門（45 人以上）、總經理室、財務部都回傳**全部**案件（目前 50 件）。

## 規則（套用後）
| 角色 | 看到什麼 |
|---|---|
| 財務部、簡為倢、黃怡婷、邱奕棋 | 全部（不變） |
| 總經理室 | 全部（維持原狀，未被要求改） |
| 行政管理部（其他人） | 自己填的案件＋依組織圖「代理人」欄他代理的人的案件 |
| 業務等其他人 | 不變（本來就走 `fin_report_mine`，只看自己） |

代理來源：`admin_org_chart`（行政專區「全台行政組織與人力配置」，後台「組織圖」可編輯）每列的「代理人」欄。
列「X、代理人 Y」＝ Y 代理 X → **Y 看得到 X 的案件**（單向）。X 須在職；姓名去空白後比對。

## 內容
- `fin_report_can_view_all(uuid)`：看全部的人（財務部／總經理室／三位）。內部用，不開放 anon。
- `fin_report_proxy_names(uuid)`：這個人代理的對象姓名。內部用。
- `fin_report_list_for_finance`：非「看全部」者只回自己＋代理對象案件（先過濾再 limit）；代理對象的案件多一個 `viaProxy: true`，回傳多 `scope`（all／own）。
- **不動** `fin_report_is_finance`、`fin_report_finance_set_status`、`fin_report_finance_reject`、`fin_report_mine`。

## 已知限制
- 行政仍可繞過畫面直接呼叫 `fin_report_finance_set_status`／`finance_reject`（既有問題，見 pending-fin-handle-acl）；本檔只收斂「看」。
- 代理人若是業務帳號（林信良、童翊桓），因業務範圍不改，他們看不到代理對象案件。
