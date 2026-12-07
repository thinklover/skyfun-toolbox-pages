# 客訴後台：新增人員＋名單職稱覆寫（待核准，尚未套用）

> **已套用**：2026-12-07 23:2x（臺灣時間），處長說「套用」；Supabase 專案 xpbownhiedurytlyqszu，migration `complaint_desk_add_person_20261207`。已用 rollback 交易驗證。

（以下為套用前的說明）這份 SQL 原本還沒套用。套用前，測試站已有「＋新增人員」與「改職稱」畫面，但搜尋全部帳號、以及職稱覆寫存檔，要等這份套用後才會生效。

處長說「套用」時，請一次套用這份（含新增人員與改職稱）。

## 做了什麼

- 新增資料表 `complaint_desk_title_overrides`（名單專用職稱）。RLS 開啟，不開放前台直接讀寫。**不改** `toolbox_accounts.job_title`。
- 新增 `complaint_desk_admin_search_accounts`：搜尋在職工具箱帳號（只回姓名、職稱、單位、是否已在名單／已刪除；不回帳號或密碼），最多 30 筆。
- 新增 `complaint_desk_admin_set_title`：寫入或清除名單職稱。空字串＝還原成帳號原本職稱。
- 新增 `complaint_desk_admin_add_person`：加入名單並指定可看範圍，可一併寫入名單職稱。若在已刪除名單，會先拿掉再依這次勾選寫入。
- 更新 `complaint_desk_scope`：有名單職稱時，用覆寫職稱計算預設可看範圍（處長看自己處；區協理預設只看自己登錄的）。已刪除的人仍只看自己登錄的案件。後台有指定處所時仍依指定。
- 更新 `complaint_desk_admin_viewers`：回傳有效職稱、帳號原職稱、是否覆寫。

## 依賴

已套用的 `complaint_desk_viewers`、`complaint_desk_hidden_people`、`toolbox_accounts`、`toolbox_check_admin`。

## 回滾

跑 `rollback.sql`。會刪除覆寫表與新函式，並把 `complaint_desk_scope`／`admin_viewers` 恢復成套用前（hide-people）版本。
