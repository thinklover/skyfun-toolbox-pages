# 行政專區 → 行政週會：每週會議記錄、閱畢知悉、週三 14:00 未讀 LINE 提醒（2026-12-19，未套用）

> 共用資料庫測試站與正式站共用，**需為倢明確說「套用」才可執行 apply.sql**。
> 本套件的程式與 SQL 由 Claude Code 撰寫；Claude Code 額度用盡（5 小時上限，00:00 重置）後中斷，README 由工具箱小幫手補寫，其餘內容經審查與重跑測試。

## 功能
- 前端：行政專區 → 行政周會，新增「📝 每週會議記錄」區塊（`js/admin-weekly-meeting.js`、`css/admin-weekly-meeting.css`），既有週會簡報／線上小考／成績不動。
  - 列表依會議日期新到舊，顯示自己 ✅ 已閱／⚠️ 未閱（非應閱者顯示「不需簽收」），點開看完整內容（HTML 跳脫，支援 **粗體** 與 http(s) 連結）。
  - 管理者可新增／編輯（日期、標題、內容、附件連結、是否發布）。
  - 閱畢知悉：應閱者按「已閱讀並知悉」簽收；顯示應閱總數、已閱、未閱、百分比、進度條、已閱／未閱名單，未綁 LINE 者標「未綁 LINE」。
  - 資料庫尚未套用（RPC 不存在，PGRST202／404）時自動進入「預覽模式」，以 localStorage 範例資料試用列表、上稿、簽收、名單，不顯示紅色錯誤。
- SQL：3 張表（`admin_weekly_meetings`、`admin_weekly_meeting_acks`、`admin_weekly_meeting_remind_log`，RLS 開啟、anon/authenticated 無權限）。

## 權限
- 應閱名單：`toolbox_accounts.status='active'` 且 team＝行政管理部（以帳號為單位）。2026-12-19 唯讀查詢為 42 位，其中 3 位未綁 LINE。
- 可瀏覽：行政專區 ∪ 業務主管（同前端 canEnterAdminZone 與 admin_org_biz_supervisor：全區開通名單、賴言甫、曹心彤、行政管理部、總經理室、處經理／儲備處經理、區協理、比照三人、職稱含行政），另含應閱者本人。
- 可上稿：全區開通名單（簡為倢、邱奕棋、黃怡婷、陳柏勳），或行政管理部且職稱為「主管」「行政專員組長」。
- 前端 RPC（list/get/upsert/ack/ack_status）以 p_token 驗證，grant 給 anon, authenticated（沿用 doc-ack 慣例）。內部 helper、`admin_weekly_meeting_remind`、`admin_weekly_meeting_line_push`、`admin_weekly_meeting_save` 皆 revoke all from public, anon, authenticated。

## 自動化上稿（每週一 14:00 會議後）
`admin_weekly_meeting_upsert_service(p_date, p_title, p_content, p_attachment_url, p_attachment_name, p_published, p_author)`，只給 service_role。同一會議日期只有一篇時更新該篇，否則新增。

## 週三提醒
- `admin_weekly_meeting_remind(p_test boolean default false, p_today date default null)`
- 對象會議記錄：已發布、會議日期 >= 2026-12-21、且在今天往前 7 天內的最近一篇。沒有符合的記錄就不發送。
- 對未閱、在職行政管理部、已綁 LINE 的人各發一則；同一篇同一人成功後不再發（失敗的下次會重試）。
- p_test=true：只回傳會通知的姓名，不發送、不寫 log。
- pg_cron：`admin-weekly-meeting-remind`，`0 6 * * 3`（UTC）＝每週三 14:00 台北。

## 套用前檢查
1. 確認 `admin_weekly_meeting%` 物件尚不存在。
2. 確認 pg_cron、pg_net 已安裝。

## 套用
執行 `apply.sql`（單一交易、可重複執行）。

## 驗證（唯讀）
- `select count(*) from public.admin_weekly_meeting_audience();` → 42（當時）
- `select public.admin_weekly_meeting_remind(true);` → 乾跑，不發送
- `select jobname, schedule from cron.job where jobname='admin-weekly-meeting-remind';` → `0 6 * * 3`

## 回滾
執行 `rollback.sql`（移除本次排程、函式與 3 張表；會刪除已上稿的會議記錄與閱畢紀錄，必要時先匯出）。前端可保留（會自動進入預覽模式）或另行還原。

## 測試
- `node supabase/pending-admin-weekly-meeting-20261219/test-pglite.mjs`：16 項
- `node --test test/*.test.mjs`：含 `test/admin-weekly-meeting.test.mjs` 9 項
