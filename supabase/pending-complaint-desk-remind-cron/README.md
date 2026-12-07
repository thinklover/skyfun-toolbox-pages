# 客訴到期提醒：改用 Supabase pg_cron（已套用）

> **已套用**：2026-12-07 23:32（臺灣時間），處長說「套用」（t620u）；Supabase 專案 xpbownhiedurytlyqszu，migration `complaint_desk_remind_cron_20261207`。套用前確認 cron job 尚不存在，只套用一次。驗證：`complaint-desk-remind` 排程 `*/2 0-15 * * *` 且 active；開關 `complaint_desk_remind_line` 仍為 `off`；23:34 首次自動執行 status=succeeded、無錯誤；提醒紀錄 0 筆、沒有 sent；沒有呼叫 LINE（pg_net 對 api.line.me 佇列為 0）。

（以下為套用前的說明。）

處長決定（t618u）：提醒不再掛管報 Worker `skyfun-mgr-report`，改成獨立排程。

## 選擇：pg_cron（不用小 Worker）

查證結果（專案 xpbownhiedurytlyqszu）：
- `pg_cron` 1.6.4、`pg_net` 0.20.4、`supabase_vault` 都已啟用；既有 7 個 cron job，沒有客訴相關的。
- LINE 發送本來就在資料庫內：`admin_points_line_push` 讀 `line_settings.channel_access_token`，用 `net.http_post` 直接呼叫 LINE multicast。`complaint_desk_remind_due` 呼叫它，所以**資料庫內就能完整發送**，不需要 Worker，也不需要 `OPS_ALERT_SECRET` 或任何新密鑰。
- 因此不需要新小 Worker（沒有新增 `skyfun-complaint-remind`），也不碰管報 Worker。

## 內容

- `complaint_desk_remind_cron()`：包一層，呼叫 `complaint_desk_remind_due(false, now())`，例外只記 warning，不讓排程中斷。
- cron job `complaint-desk-remind`：`*/2 0-15 * * *`（UTC）＝臺灣時間 08:00–23:59 每 2 分鐘。
- 開關仍是 `toolbox_settings.complaint_desk_remind_line`。**off 時排程只掃描，不呼叫 LINE，也不記已發送。**
- 臺灣時間 00:00–07:59 不跑：期限落在這段的「到期當下」提醒，會在 08:00 補一次（提醒規則的 24 小時窗內，仍只一次）。

## 套用後怎麼才會真的發

套用這包 SQL 只是排程開始掃描，**不會發 LINE**。要真的發，再另外說「打開」，用總管密碼：

```sql
select public.complaint_desk_remind_set_line('總管密碼', true);
```

關閉改 `false`。已回覆／已結案、已成功發送過的不會再發。

## 觀察與驗證（不發 LINE）

```sql
select jobid, jobname, schedule, active from cron.job where jobname = 'complaint-desk-remind';
select status, return_message, start_time from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'complaint-desk-remind')
 order by start_time desc limit 5;
select public.complaint_desk_remind_due(true, now());  -- dry-run
```

## 回滾

`rollback.sql`：移除排程與包裝函式。
