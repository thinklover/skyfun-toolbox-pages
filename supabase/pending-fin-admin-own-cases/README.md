# 財會案件儀表板：行政／代理人範圍（待處長說「套用」）

狀態：**未套用**。`apply.sql` 套用、`rollback.sql` 還原（原函式 2026-12-08 從共用資料庫唯讀讀出）。

## 規則（處長 12/08 決定）
| 角色 | 看 | 處理（狀態變更／退件） |
|---|---|---|
| 財務部、簡為倢、黃怡婷、邱奕棋、總經理室 | 全部（不變） | 全部（不變） |
| 行政管理部其他人 | 自己＋代理對象 | 自己＋代理對象 |
| 行政小組長（侯思廷＝北區、童翊桓＝中區、李芷琳＝南區） | 再加上管轄地區內的案件（標 `viaArea`） | 同左（`fin_report_can_touch`；童翊桓是業務帳號，`is_finance` 閘門不變，仍不能處理） |
| 業務等其他人 | 自己＋代理對象（`fin_report_mine`，標 `viaProxy`） | 本來就不能（`fin_report_is_finance` 閘門不變） |

代理（雙向）：`admin_org_chart` 每列「A 的代理人是 B」→ A、B 互相看得到、處理得到對方案件。A 那列須「在職」；B 不必在組織圖有列（如業務林信良、童翊桓）。姓名去空白後比對。

## 小組長與管轄地區
- 小組長＝人力明細 `admin_points_staff.leader`（組長欄）有在職組員的人；管轄＝組員所在地區（台北、新北、宜蘭、桃園、新竹→北區；台中、彰化→中區；台南、嘉義、高雄→南區）。與前台 `VIEW_AREA`（侯思廷＝北區、童翊桓＝中區、李芷琳＝南區）一致。
- 案件對應地區＝案件地址（`payload.address`，沒有則 `clientInfo`）開頭的縣市 → 北／中／南區（臺／台通用）。沒有地址的案件（商辦部等）不歸任何區。

## 函式
- 新增（內部用，不開放 anon）：`fin_report_can_view_all`、`fin_report_proxy_names`（雙向）、`fin_report_area_of_region`、`fin_report_area_of_address`、`fin_report_leader_areas`、`fin_report_can_touch(uid, 案件列)`。
- 改：`fin_report_list_for_finance`、`fin_report_mine`、`fin_report_finance_set_status`、`fin_report_finance_reject`（在「找到案件」後多一道 `fin_report_can_touch` 檢查）。
- 不動：`fin_report_is_finance`、`fin_report_row_json`、`fin_report_submit`、admin 後台（p_secret）系列、`fin_report_lookup_rejected`。

## 注意
- 行政對「自己的案件」也能呼叫狀態變更 RPC（畫面本來就不給行政處理按鈕，前端判斷不變）。
- `fin_report_mine` 的代理案件仍不含明細與附件。
