# 客訴專區：回覆公會、主管附件、重新開啟、租賃管理部（待核准）

> **已套用**：2026-12-07 23:2x（臺灣時間），處長說「套用」；Supabase 專案 xpbownhiedurytlyqszu，migration `complaint_desk_guild_reply_20261207`。已用 rollback 交易驗證。

`apply.sql` 已於 2026-12-07 套用。要在 store → line → remind → hide-people → add-person 之後套用。回滾：`rollback.sql`。

## SQL 內容

| 項目 | 說明 |
|---|---|
| Storage bucket `complaint-desk` | 10 MB、圖片／PDF／Word／Excel。公開讀取（連結含登入者 id＋隨機 UUID，不可猜），**沒有** select／delete policy，匿名無法列出檔案；insert policy 只允許 `cases/` 路徑 |
| `complaint_desk_prepare_upload(p_token, p_case_id, p_ext)` | 上傳前檢查：要登入且是行政／業務主管；案件必須已存檔且你看得到；回傳不可猜的路徑 |
| 表 `complaint_desk_dept_contacts` | 部門 → 通知窗口。種子：租賃管理部 → 盧冠云（RLS 開、前台不可讀寫） |
| `complaint_desk_offices()` | 名單加入「租賃管理部」（後台可指定誰能看；營業處經理／儲備處經理且 team 含「租賃管理部」者預設看得到） |
| `complaint_desk_office_managers(office)` | 部門查窗口表（且須在職），營業處維持原邏輯 |
| `complaint_desk_notify` | 收件人改用 `complaint_desk_office_managers`，與 T-76 到期提醒同一套 |

回覆公會時間、歷次退件、結案後重新開啟、附件清單都存在案件 JSON，**不改資料表結構**。

## 套用前（現在測試站）的行為

- 回覆公會、重新開啟（公會再次退件）：**不需要 SQL**，直接可用（跟其他案件欄位一樣存進現有儲存）。
- 附件：選了檔案送出時會提示「附件功能尚未啟用（資料庫函式還沒套用）」，**回覆不會送出**（不會默默丟附件）；不選附件照常送出。
- 租賃管理部：處所／單位下拉選得到，預設主管填「盧冠云」；但盧冠云在套用前看不到轉給租賃管理部的案件，也不會收到通知／到期提醒。

## 套用後

- 附件可上傳，行政與看得到案件的人可在明細開啟／下載。
- 轉送給租賃管理部的案件，LINE 通知與到期前 3 小時／到期當下提醒都送給盧冠云（LINE 總開關仍照原本設定：客訴 LINE 目前關閉、到期提醒 `complaint_desk_remind_line` 預設 off）。
