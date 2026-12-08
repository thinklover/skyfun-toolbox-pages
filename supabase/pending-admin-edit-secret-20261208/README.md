# 修改密碼（admin_edit_secret）— 未套用

處長 12/08 21:15：「我多設一組密碼，要用這組密碼進去才能修改，原本的總管密碼都只能看。」

> 撰寫：SQL 與前端攔截由 Claude Code 起稿；21:27 Claude 額度用完（5 小時上限），**之後的審查修正、前端向下相容、本 README 由工具箱小幫手接手撰寫**。

## 三組密碼的權限（套用後）

| 密碼（toolbox_settings.key） | 看資料 | 修改（寫入） |
|---|---|---|
| `admin_secret`（原總管密碼） | ✅（帳號總覽、LINE 綁定名單除外，這兩個也要修改密碼） | ❌ |
| `admin_edit_secret`（新的修改密碼） | ✅ | ✅ |
| `accounts_admin_secret`（帳號管理密碼） | ✅ | ✅（照舊） |

- 修改密碼空白時**一律不通過**（套用 SQL 只建立空白的設定列，不產生、不印任何密碼）。
- `toolbox_check_admin_edit` 與原本一樣有每個 IP 鎖定（10 分鐘內錯 20 次就擋，未知 IP 200 次）、錯誤時延遲 0.5 秒；service_role（edge function、排程）不受鎖定。
- 只看資料時用原密碼，行為與現在完全相同；例外是帳號總覽和 LINE 綁定名單（21:33 同意改成要修改密碼）。

## 檔案
- `apply.sql`：建立設定列 → 新增 `toolbox_check_admin_edit`、`sim_obj_admin_check_edit`、`admin_points_ops_secret_ok_edit` → 把 56 個函式名稱（59 個多載：57 個寫入 + 2 個個資名單）內的檢查換成 `_edit` 版（只改檢查呼叫，其餘函式內容不動；找不到函式會略過並提示）。
- `rollback.sql`：把 57 個多載換回原檢查、刪除 3 個 `_edit` 函式（設定列保留，不影響）。
- 前端：`js/admin-edit-secret.js`（18 個 admin/*.html 的 `<head>` 第一個 script 載入）。

## 前端怎麼運作
- 只攔「寫入清單」內的 RPC（與 apply.sql 同一份清單）。
- **向下相容**：每個分頁第一次寫入先用原本登入的密碼送；資料庫還沒套用時照常成功、不跳框。被擋（回「後台密碼錯誤」）才跳出「需要修改密碼」輸入框，之後本分頁直接用修改密碼。
- 修改密碼只存在 `sessionStorage`（關分頁就清掉），不存 localStorage、不印 console。輸入錯會再問一次；按取消回「需要修改密碼」。
- 套用後每個分頁第一次寫入會先用原密碼試一次而記 1 次失敗，遠低於 20 次鎖定門檻。

## 處長怎麼設定修改密碼（自己在 Supabase SQL Editor 執行，不要貼到群組）
```sql
update public.toolbox_settings
   set value = '<請自行填入新密碼>'
 where key = 'admin_edit_secret';
```
- 建議 12 碼以上、英數混合，不要和總管密碼或帳號管理密碼相同。
- 確認：`select key, length(value) from public.toolbox_settings where key = 'admin_edit_secret';` 長度 > 0 即可（不要 select value）。
- 要換密碼就再執行一次 update；之後各後台分頁下次寫入時會再問。

## 上線順序（建議）
1. **正式版前端先上**（含 `js/admin-edit-secret.js` 與 18 個後台頁）。因為向下相容，上了也不會改變任何行為。
2. 處長設定修改密碼（上面的 SQL）。
3. 處長說「套用」後執行 `apply.sql`。
4. 驗證：用總管密碼開任一後台 → 能看；做一次修改 → 跳「需要修改密碼」→ 輸入修改密碼 → 成功；輸入總管密碼 → 失敗。

### 如果先套 SQL、正式版還是舊前端，會失去修改功能的後台
舊前端只會送總管密碼，以下修改動作都會回「後台密碼錯誤」（看資料不受影響；用帳號管理密碼登入的人仍可修改）：
- 行政績效中心後台（admin-points-dashboard）：22 項，人員／點檢／事件／手動加扣分／訓練／公會月報／意見箱審核與給分／年度 KPI／組織／實價登錄稽核／模擬案件等
- 客訴窗口後台（complaint-desk-dashboard）：7 項（人員、職稱、檢視權限、刪除）
- 財務回報後台（fin-report-dashboard）：4 項（刪除、退回、狀態、LINE 通知開關）
- Q&A 後台（admin-qa-dashboard）：4 項（審核問題／答案、品質、刪除）
- 系統欄位更改通報（biz-system-change-dashboard）：2 項；物件取消（object-cancel-dashboard）：2 項；591 刊登（sf591-listing-dashboard）：2 項（刪除、備註）；陌開電訪（coverage-call-dashboard）：1 項；帳號管理（supabase-accounts）：1 項（強制業務 LINE 綁定）
- 另有前端找不到直接呼叫的 9 個（行事曆刪除、訓練設定／刪除、意見分類、補助結訓日覆寫、客訴提醒 3 個），一起要求修改密碼。

### 影響總表：套用 SQL 時，正式版還是舊前端 vs 已上新前端

| 頁面／資料 | 舊前端 + 已套 SQL | 新前端（含攔截，向下相容）+ 已套 SQL |
|---|---|---|
| 各後台的修改動作（57 個寫入版本） | ❌ 回「後台密碼錯誤」，不能修改 | ✅ 第一次修改跳出「需要修改密碼」，輸入後成功 |
| 帳號總覽（accounts-overview）：登入本身呼叫 `toolbox_admin_accounts_overview` | ❌ 用總管密碼登入會回「後台密碼錯誤」，**整頁進不去、看不到帳號名單** | ✅ 登入時跳出「需要修改密碼」，輸入後進入；按取消則停在登入頁並顯示「需要修改密碼」 |
| 物件取消後台（object-cancel-dashboard）「LINE 通知對象」：`line_admin_bindings` | ❌ 該區塊顯示「後台密碼錯誤」，**看不到綁定名單**（同頁註銷申請列表照常） | ✅ 載入時跳出「需要修改密碼」，輸入後顯示名單 |
| 行政績效中心後台（admin-points-dashboard）人力明細的 LINE 綁定欄：`line_admin_bindings` | ⚠️ LINE 欄顯示「讀取失敗」（其他資料照常） | ✅ 載入時跳出「需要修改密碼」，輸入後顯示綁定狀態 |

用帳號管理密碼登入的人不受影響（帳號管理密碼照樣通過 `_edit` 檢查）。

### 不受影響
- pg_cron 排程（6 個）都不帶密碼呼叫，不受影響。
- 排程 Worker（客訴提醒、出租每日統計）用 `OPS_ALERT_SECRET`，`admin_points_ops_secret_ok_edit` 先認 ops 密碼，不受影響。

### 已知缺口（只回報，未改、未部署）
這 3 個 edge function 在伺服器端用 `toolbox_check_admin` 檢查密碼後，用 service_role 直接寫資料表，**套用後仍可用總管密碼修改**：
- `object-cancel`：admin_delete、admin_notify
- `subsidy-checkin`：admin_delete_user（會刪該員打卡、陳情、新人考試紀錄）、petition 管理刪除
- `petition`：admin_save_approvers、admin_notify、admin_delete
要補，需要把這些寫入動作改呼叫 `toolbox_check_admin_edit`（service_role 已有權限）並重新部署 edge function，需處長另外同意。

## 處長決定（21:33）
- **已加入清單（21:33 同意）：** `line_admin_bindings(text)`（LINE 綁定名單，含身分證字號）、`toolbox_admin_accounts_overview(text)`（帳號總覽，最多 2000 筆含身分證字號）。這兩支只讀，但要修改密碼才能看。

## 仍需處長決定（暫維持總管密碼，未改）
- `admin_points_spot_rule_admin(text, integer[])`：同一函式又讀又寫。
- `admin_qa_sheets_sync_ack(text, bigint[])`：Google Apps Script 用 ADMIN_SECRET 呼叫；若改成修改密碼，Apps Script 也要換。

## 全部呼叫者分類（100 個）
| 函式 | 分類 | 說明 |
|---|---|---|
| `admin_calendar_admin_delete(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 前端沒有直接呼叫 |
| `admin_kpi_annual_get(p_secret text, p_year integer)` | 讀取 → 總管密碼照舊 |  |
| `admin_kpi_annual_save(p_secret text, p_year integer, p_data jsonb)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_lvr_audit_admin_delete(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_lvr_audit_admin_list(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `admin_lvr_audit_admin_update(p_secret text, p_id bigint, p_data jsonb)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_org_admin_get(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `admin_org_admin_save(p_secret text, p_data jsonb)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_add_check(p_secret text, p_token text, p_date date, p_name text, p_checked integer, p_correct integer, p_note text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_add_incident(p_secret text, p_token text, p_date date, p_name text, p_complaints integer, p_penalty text, p_compensation integer, p_note text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_add_manual(p_secret text, p_token text, p_date date, p_name text, p_item text, p_qty integer, p_note text, p_points integer, p_leader text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_delete_check(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_delete_incident(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_delete_manual(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_delete_staff(p_secret text, p_id uuid)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_delete_training(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 前端沒有直接呼叫 |
| `admin_points_admin_list(p_secret text, p_start date, p_end date)` | 讀取 → 總管密碼照舊 |  |
| `admin_points_admin_plan_delete(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_plan_list(p_secret text, p_name text)` | 讀取 → 總管密碼照舊 |  |
| `admin_points_admin_save_staff(p_secret text, p_id uuid, p_name text, p_status text, p_kind text, p_note text, p_region text, p_office text, p_hire_date date, p_project text, p_leader text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_admin_set_training(p_secret text, p_token text, p_name text, p_skill text, p_date date, p_note text)` | 寫入 → 修改密碼 | 前端沒有直接呼叫 |
| `admin_points_guild_monthly_delete(p_secret text, p_period text, p_region text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_guild_monthly_list(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `admin_points_guild_monthly_save(p_secret text, p_rows jsonb, p_by text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_kpi_opinions(p_secret text, p_guild_period text)` | 讀取 → 總管密碼照舊 |  |
| `admin_points_lease_checked_ids(p_secret text, p_start date, p_end date)` | 讀取 → 總管密碼照舊 |  |
| `admin_points_lease_due_roster(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `admin_points_lease_office_stats_upsert(p_secret text, p_month text, p_rows json)` | 寫入 → 修改密碼 | 前端沒有直接呼叫；排程 Worker 用 OPS_ALERT_SECRET，不受影響 |
| `admin_points_opinion_admin_delete(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_opinion_admin_update(p_secret text, p_id bigint, p_category text, p_content text, p_measure text, p_guild_period text, p_opinion_date text, p_case_no text, p_roster_period text, p_region text, p_audit_status text, p_system_paper text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_opinion_all(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `admin_points_opinion_set_category(p_secret text, p_id bigint, p_category text)` | 寫入 → 修改密碼 | 前端沒有直接呼叫 |
| `admin_points_opinion_set_points(p_secret text, p_id bigint, p_no_points boolean, p_reason text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `admin_points_ops_secret_ok(p_secret text)` | （檢查函式本身） |  |
| `admin_points_spot_rule_admin(p_secret text, p_days integer[])` | **需處長決定**（暫維持總管密碼） | 同一函式又讀又寫（p_ids 有值＝改規則）。若改成要修改密碼，只看規則也要輸入；建議之後拆成兩支。 |
| `admin_qa_admin_delete_question(p_secret text, p_question_id uuid)` | 寫入 → 修改密碼 | 後台頁：admin-qa-dashboard |
| `admin_qa_admin_get_question(p_secret text, p_question_id uuid)` | 讀取 → 總管密碼照舊 |  |
| `admin_qa_admin_list_questions(p_secret text, p_query text, p_limit integer, p_offset integer)` | 讀取 → 總管密碼照舊 |  |
| `admin_qa_admin_pending(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `admin_qa_admin_pending(p_secret text, p_token text)` | 讀取 → 總管密碼照舊 |  |
| `admin_qa_admin_points_report(p_secret text, p_date_from text, p_date_to text)` | 讀取 → 總管密碼照舊 |  |
| `admin_qa_admin_review_answer(p_secret text, p_answer_id uuid, p_action text, p_note text)` | 寫入 → 修改密碼 | 後台頁：admin-qa-dashboard |
| `admin_qa_admin_review_answer(p_secret text, p_answer_id uuid, p_action text, p_note text, p_quality boolean)` | 寫入 → 修改密碼 | 後台頁：admin-qa-dashboard |
| `admin_qa_admin_review_answer(p_secret text, p_answer_id uuid, p_action text, p_note text, p_quality boolean, p_token text)` | 寫入 → 修改密碼 | 後台頁：admin-qa-dashboard |
| `admin_qa_admin_review_question(p_secret text, p_question_id uuid, p_action text, p_note text, p_quality boolean, p_token text)` | 寫入 → 修改密碼 | 後台頁：admin-qa-dashboard |
| `admin_qa_admin_set_quality(p_secret text, p_kind text, p_id uuid, p_enabled boolean)` | 寫入 → 修改密碼 | 後台頁：admin-qa-dashboard |
| `admin_qa_admin_set_quality(p_secret text, p_kind text, p_id uuid, p_enabled boolean, p_token text)` | 寫入 → 修改密碼 | 後台頁：admin-qa-dashboard |
| `admin_qa_sheets_sync_ack(p_secret text, p_event_ids bigint[])` | **需處長決定**（暫維持總管密碼） | Google Apps Script 用 ADMIN_SECRET 呼叫（標記已同步）。改成要修改密碼，Apps Script 的密碼也要換成修改密碼。 |
| `admin_qa_sheets_sync_pull(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `ai_tingting_admin_list(p_secret text, p_limit integer, p_q text, p_status text, p_zone text)` | 讀取 → 總管密碼照舊 |  |
| `biz_coverage_call_admin_delete(p_secret text, p_match_no text)` | 寫入 → 修改密碼 | 後台頁：coverage-call-dashboard |
| `biz_coverage_call_admin_list(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `biz_system_change_admin_delete(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：biz-system-change-dashboard |
| `biz_system_change_admin_list(p_secret text, p_status text)` | 讀取 → 總管密碼照舊 |  |
| `biz_system_change_admin_update(p_secret text, p_id bigint, p_status text, p_admin_note text)` | 寫入 → 修改密碼 | 後台頁：biz-system-change-dashboard |
| `complaint_desk_admin_add_person(p_secret text, p_name text, p_all boolean, p_offices text[], p_job_title text)` | 寫入 → 修改密碼 | 後台頁：complaint-desk-dashboard |
| `complaint_desk_admin_clear_viewer(p_secret text, p_name text)` | 寫入 → 修改密碼 | 後台頁：complaint-desk-dashboard |
| `complaint_desk_admin_delete(p_secret text, p_id text)` | 寫入 → 修改密碼 | 後台頁：complaint-desk-dashboard |
| `complaint_desk_admin_hide_person(p_secret text, p_name text)` | 寫入 → 修改密碼 | 後台頁：complaint-desk-dashboard |
| `complaint_desk_admin_list(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `complaint_desk_admin_restore_person(p_secret text, p_name text)` | 寫入 → 修改密碼 | 後台頁：complaint-desk-dashboard |
| `complaint_desk_admin_search_accounts(p_secret text, p_query text)` | 讀取 → 總管密碼照舊 |  |
| `complaint_desk_admin_set_title(p_secret text, p_name text, p_job_title text)` | 寫入 → 修改密碼 | 後台頁：complaint-desk-dashboard |
| `complaint_desk_admin_set_viewer(p_secret text, p_name text, p_all boolean, p_offices text[])` | 寫入 → 修改密碼 | 後台頁：complaint-desk-dashboard |
| `complaint_desk_admin_viewers(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `complaint_desk_remind_run(p_secret text, p_dry boolean)` | 寫入 → 修改密碼 | 前端沒有直接呼叫；排程 Worker 用 OPS_ALERT_SECRET，不受影響 |
| `complaint_desk_remind_set_line(p_secret text, p_on boolean)` | 寫入 → 修改密碼 | 前端沒有直接呼叫；排程 Worker 用 OPS_ALERT_SECRET，不受影響 |
| `course_exam_admin_list(p_secret text, p_limit integer)` | 讀取 → 總管密碼照舊 |  |
| `fin_report_admin_delete(p_secret text, p_id bigint)` | 寫入 → 修改密碼 | 後台頁：fin-report-dashboard |
| `fin_report_admin_line_list(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `fin_report_admin_list(p_secret text, p_limit integer)` | 讀取 → 總管密碼照舊 |  |
| `fin_report_admin_reject(p_secret text, p_id bigint, p_reason text)` | 寫入 → 修改密碼 | 後台頁：fin-report-dashboard |
| `fin_report_admin_set_line_notify(p_secret text, p_user_id uuid, p_on boolean)` | 寫入 → 修改密碼 | 後台頁：fin-report-dashboard |
| `fin_report_admin_set_status(p_secret text, p_id bigint, p_status text)` | 寫入 → 修改密碼 | 後台頁：fin-report-dashboard |
| `guide_exam_admin_get(p_secret text, p_id bigint)` | 讀取 → 總管密碼照舊 |  |
| `guide_exam_admin_list(p_secret text, p_query text, p_limit integer)` | 讀取 → 總管密碼照舊 |  |
| `hr_report_admin_list(p_secret text, p_limit integer)` | 讀取 → 總管密碼照舊 |  |
| `line_admin_bindings(p_secret text)` | **個資名單 → 修改密碼**（21:33 同意） | 只讀，但回傳 LINE 綁定名單（含身分證字號）。後台頁：admin-points-dashboard（人力明細 LINE 欄）、object-cancel-dashboard（LINE 通知對象） |
| `line_admin_set_notify(p_secret text, p_user_id uuid, p_on boolean)` | 寫入 → 修改密碼 | 後台頁：object-cancel-dashboard |
| `line_admin_unbind(p_secret text, p_user_id uuid)` | 寫入 → 修改密碼 | 後台頁：object-cancel-dashboard |
| `newbie_exam_admin_get(p_secret text, p_id bigint)` | 讀取 → 總管密碼照舊 |  |
| `newbie_exam_admin_list(p_secret text, p_query text, p_limit integer)` | 讀取 → 總管密碼照舊 |  |
| `object_cancel_admin_list(p_secret text, p_query text, p_status text, p_limit integer)` | 讀取 → 總管密碼照舊 |  |
| `object_cancel_admin_update(p_secret text, p_id bigint, p_status text, p_admin_note text, p_token text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard,object-cancel-dashboard |
| `service_star_admin_list(p_token text, p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `sf591_expiry_preview(p_secret text, p_today date)` | 讀取 → 總管密碼照舊 |  |
| `sf591_listing_admin_delete(p_secret text, p_ids bigint[])` | 寫入 → 修改密碼 | 後台頁：sf591-listing-dashboard |
| `sf591_listing_admin_list(p_secret text, p_query text, p_status text, p_region text, p_from date, p_to date, p_limit integer)` | 讀取 → 總管密碼照舊 |  |
| `sf591_listing_admin_note(p_secret text, p_id bigint, p_admin_note text, p_status text)` | 寫入 → 修改密碼 | 後台頁：sf591-listing-dashboard |
| `sim_admin_save_template(p_secret text, p_name text, p_body text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `sim_obj_admin_check(p_secret text)` | （檢查函式本身） |  |
| `sim_obj_admin_list(p_secret text, p_limit integer, p_course text)` | 讀取 → 總管密碼照舊 |  |
| `sim_obj_admin_save_case(p_secret text, p_source_id bigint, p_title text, p_data jsonb, p_files jsonb, p_candidates jsonb, p_course text)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `sim_obj_admin_set_case(p_secret text, p_case_id bigint, p_enabled boolean, p_delete boolean)` | 寫入 → 修改密碼 | 後台頁：admin-points-dashboard |
| `subsidy_train_end_admin(p_secret text)` | 讀取 → 總管密碼照舊 |  |
| `subsidy_train_end_override_clear(p_secret text, p_user_id uuid)` | 寫入 → 修改密碼 | 前端沒有直接呼叫 |
| `subsidy_train_end_override_set(p_secret text, p_user_id uuid, p_train_end date)` | 寫入 → 修改密碼 | 前端沒有直接呼叫 |
| `toolbox_admin_accounts_overview(p_secret text)` | **個資名單 → 修改密碼**（21:33 同意） | 只讀，但一次回傳最多 2000 筆帳號（含身分證字號）。後台頁：accounts-overview（登入本身就呼叫這支） |
| `toolbox_admin_force_line_bind_business(p_secret text)` | 寫入 → 修改密碼 | 後台頁：supabase-accounts |
| `toolbox_notice_ack_admin(p_secret text)` | 讀取 → 總管密碼照舊 |  |
