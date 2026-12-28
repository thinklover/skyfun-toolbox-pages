# 2026/12/28 行政週會會議記錄（15:01 修正版）上架 SQL

> **待為倢核准，尚未套用。** 目標是共用資料庫（xpbownhiedurytlyqszu），要簡為倢明確說「套用」後，才能用 service 身分執行。

## 用途
把 2026/12/28 行政週會會議記錄寫進 `public.admin_weekly_meetings`，讓「行政專區 → 行政周會 → 📝 每週會議記錄」在正式站顯示，並啟用本週的「閱畢知悉」。

- 會議日期：2026-12-28
- 標題：2026/12/28 行政週會會議記錄
- published：true
- 內容：`minutes-20261228-corrected.md` 原文逐字（在 apply.sql 以 dollar-quote `$awm20261228$…$awm20261228$` 包住，不需要跳脫）。
  保留 4 處修正：系統「之後會調整」、直接「移動」認列月份、「月月」、「巧萱」。

## 檔案
| 檔案 | 內容 |
| --- | --- |
| `apply.sql` | 冪等：已有 `meeting_date = '2026-12-28'` 就更新該篇（id 最小的一篇）的標題、內容與 `published = true`；沒有就新增一篇。可重複執行，不動其他日期的記錄，不動 `admin_weekly_meeting_acks`。 |
| `rollback.sql` | 只刪除 2026-12-28 這篇與它的閱畢紀錄（acks；remind_log 由 on delete cascade 連動），不動其他日期。 |

前提：`supabase/pending-admin-weekly-meeting-20261219/apply.sql` 已套用（資料表與 RPC 已存在）。

## 週三 14:00 LINE 提醒
`admin_weekly_meeting_remind` 會自動挑「最近一篇已發布、會議日期在台北今天往前 7 天內，且日期 >= 2026-12-21」的會議記錄。
套用這份 SQL 之後，12/28 這篇會自動成為提醒對象（例如 2026/12/30 週三 14:00），**不需改排程**。

## 測試站（不寫資料庫）
套用前，測試站用 `js/admin-weekly-meeting-1228-data.js` 以純前端方式顯示這篇：
- 只在 `skyfun-toolbox-preview.pages.dev`、`*.skyfun-toolbox-preview.pages.dev`、`localhost`、`127.0.0.1` 啟用；正式站完全不顯示。
- 資料庫已有 2026-12-28 的記錄時不重複顯示（所以套用後測試站會直接改顯示資料庫那篇）。
- 「已閱讀並知悉」只記在本機 localStorage（`skyfun-awm-static-ack-v1`），不呼叫 `admin_weekly_meeting_ack` 或任何寫入 RPC。

## 驗證（唯讀）
```sql
select id, meeting_date, title, published, length(content)
  from public.admin_weekly_meetings
 where meeting_date = date '2026-12-28';
```
