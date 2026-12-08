# 財會案件儀表板：行政／代理人範圍（待處長說「套用」）

狀態：**已套用**：2026-12-08 約 12:2x（台北時間），處長說「套用」；Supabase 專案 xpbownhiedurytlyqszu，migration `fin_admin_own_cases_20261208`。套用後唯讀驗證：11 個新函式存在、輔助函式 anon 不可執行；看全部的人 50 件、侯思廷 41、童翊桓 9、李芷琳 0、吳羽涵 2、何虹邑 1、吳芝芸 1、林信良 0。`apply.sql` 套用、`rollback.sql` 還原（原函式 2026-12-08 從共用資料庫唯讀讀出）。

## 規則（處長 12/08 決定）
| 角色 | 看 | 處理（狀態變更／退件） |
|---|---|---|
| 財務部、簡為倢、黃怡婷、邱奕棋、總經理室 | 全部（不變） | 全部（不變） |
| 行政管理部其他人 | 自己＋代理對象 | 自己＋代理對象 |
| 行政小組長（侯思廷＝北區、童翊桓＝中區、李芷琳＝南區） | 再加上管轄地區內的案件（`viaArea`）＋組員（人力明細組長欄、在職）填的案件（`viaMember`） | 同左；閘門改為 `fin_report_is_finance` 或 `fin_report_is_leader`，範圍限 `fin_report_can_touch`（童翊桓是業務帳號，因此也能處理，其他業務不能） |
| 業務等其他人 | 自己＋代理對象（`fin_report_mine`，標 `viaProxy`） | 本來就不能（`fin_report_is_finance` 閘門不變） |

代理（雙向）：`admin_org_chart` 每列「A 的代理人是 B」→ A、B 互相看得到、處理得到對方案件。A 那列須「在職」；B 不必在組織圖有列（如業務林信良、童翊桓）。姓名去空白後比對。

## 小組長與管轄地區
- 小組長＝人力明細 `admin_points_staff.leader`（組長欄）有在職組員的人；管轄＝組員所在地區（台北、新北、宜蘭、桃園、新竹→北區；台中、彰化→中區；台南、嘉義、高雄→南區）。與前台 `VIEW_AREA`（侯思廷＝北區、童翊桓＝中區、李芷琳＝南區）一致。
- 案件對應地區＝案件地址（`payload.address`，沒有則 `clientInfo`）開頭的縣市 → 北／中／南區（臺／台通用）。看不出縣市（商辦部沒有地址，`clientInfo` 是客戶名）時改用填單處所 `fin_reports.office`：○○處依地名（南投→中區）、台中館→中區、中華／信義／新莊／大安館→北區（館別對應為推測，待確認）；行政管理部等無法分區的不歸區。
- 組員＝人力明細組長欄是我、在職（含工讀生）的人；他們填的案件不論在哪區，小組長都看得到、處理得到。

## 函式
- 新增（內部用，不開放 anon）：`fin_report_can_view_all`、`fin_report_proxy_names`（雙向）、`fin_report_area_of_region`、`fin_report_area_of_address`、`fin_report_leader_areas`、`fin_report_leader_members`、`fin_report_is_leader`、`fin_report_area_of_office`、`fin_report_case_area`、`fin_report_in_scope`（範圍，不含看全部）、`fin_report_can_touch(uid, 案件列)`（看全部或在範圍內）。
- 改：`fin_report_list_for_finance`、`fin_report_mine`、`fin_report_finance_set_status`、`fin_report_finance_reject`（在「找到案件」後多一道 `fin_report_can_touch` 檢查）。
- 不動：`fin_report_is_finance`、`fin_report_row_json`、`fin_report_submit`、admin 後台（p_secret）系列、`fin_report_lookup_rejected`。

## 注意
- 行政對「自己的案件」也能呼叫狀態變更 RPC（畫面本來就不給行政處理按鈕，前端判斷不變）。
- `fin_report_mine` 的代理案件仍不含明細與附件。

## v2：商辦部案件不列入行政小組長管轄地區（處長 12:28 決定）
- **已套用**：2026-12-08 約 12:3x（台北時間），處長 12:30 說「套用」；migration `fin_admin_own_cases_v2_20261208`。套用前已確認線上 `fin_report_in_scope` 與 `rollback-v2.sql` 讀出時相同（md5 52097b93…）。
- 只改 `fin_report_in_scope`：管轄地區那段加 `issue_type <> '商辦部'`。
- 套用後唯讀驗證：侯思廷 3、童翊桓 1、李芷琳 0；看全部的人（簡為倢、黃怡婷、邱奕棋、總經理室）50 件；一般行政吳羽涵 2、何虹邑 1；業務林信良 0。
- 回滾：`rollback-v2.sql`。
