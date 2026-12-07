# 客訴處理專區：回覆期限前 3 小時／到期當下再提醒主管（待核准）

> **已套用**：2026-12-07 23:2x（臺灣時間），處長說「套用」；Supabase 專案 xpbownhiedurytlyqszu，migration `complaint_desk_remind_20261207`。已用 rollback 交易驗證。客訴 LINE 到期提醒開關 `complaint_desk_remind_line` 仍為 `off`；管報 Worker 尚未部署。

> **排程已改（t618u）**：不再使用管報 Worker；Worker 掛勾已從 repo 移出（從未部署）。下方「排程選擇」「Worker」相關段落為舊方案，僅供參考。新方案見 `supabase/pending-complaint-desk-remind-cron/`（Supabase pg_cron，資料庫內直接發送，不需新密鑰）。

前台預覽已上測試站（不會發送 LINE）。（以下為套用前的說明）這份 SQL 原本還沒套用；等處長說「套用」再跑 `apply.sql`。
管報 Worker 的掛鉤已寫好，**不要自行部署**，等處長核准後再部署 `skyfun-mgr-report`。

## 做了什麼

- 新增資料表 `complaint_desk_remind_log`：記錄每筆客訴、每個期限、每種提醒是否已成功發送，避免重複發。
- 開關存在 `toolbox_settings` 的 `complaint_desk_remind_line`，**預設 `off`**。關閉時排程仍會掃描並可 dry-run，但不會呼叫 `admin_points_line_push`，也不會把案件標成已發送。
- 函式（都不寫入客訴案件本身）：
  - `complaint_desk_remind_due(p_dry, p_now)`：核心掃描。內部用，不開放前台。
  - `complaint_desk_remind_preview(p_token, p_at)`：已登入的行政／業務主管可呼叫，**一律 dry-run、不會發 LINE**。`p_at` 可帶臺灣時間（例：`2026-12-08T09:00`）模擬那個時間點。
  - `complaint_desk_remind_run(p_secret, p_dry)`：給管報 Worker 排程呼叫，用既有的 `ops_alert_secret`（或總管密碼）驗證。
  - `complaint_desk_remind_set_line(p_secret, p_on)`：用總管密碼打開或關閉真正發送。

## 提醒規則

只處理已轉送、還沒回覆、還沒結案、且有回覆期限的案件（示範編號 `cd-demo-` 開頭略過）。

- 有效期限：若有公會退件補件，用「補件回覆期限」；否則用「首次回覆期限」。期限字串依臺灣時間（`Asia/Taipei`）解析，與前台 `datetime-local` 一致。
- **到期前 3 小時**（`pre3h`）：目前時間已進入期限前 3 小時，且還沒到期限。錯過這個區間就不再補發，改走到期提醒。
- **到期當下**（`overdue`）：目前時間已到或超過期限，且在期限後 24 小時內。這 24 小時是為了接住管報 Worker 每天 00:00–07:59（臺灣時間）不跑排程的空檔，例如期限在凌晨，會在當天 08:00 補提醒一次。超過 24 小時的舊逾期案不補發，避免第一次打開開關時對歷史案件連環通知。
- 同一筆客訴、同一個有效期限，兩種提醒各只成功發送一次。若後來退件並設了新的補件期限，新期限會再各算一次。
- 發送失敗（例如 LINE API 暫時失敗）會下次再試；找不到該處處長帳號則記下 `no_manager`，不再重試。

## 收件人

與既有 `complaint_desk_notify` 相同：依案件處所，在 `toolbox_accounts` 找 `job_title = '營業處經理'`、`status = 'active'`、`team` 含該處所名稱的人（新北二處含舊寫法北二處、北三處），再用 `admin_points_line_push` 推播。

前台「處所負責主管」常是「南一處負責主管」這種職稱帶入，不是真實姓名，所以不以這個欄位當 LINE 收件人。

## 排程選擇

**沿用管報 Worker 既有 cron：`*/2 0-15 * * *`（UTC）＝臺灣時間 08:00–23:59 每 2 分鐘一次。不新增 cron、也不改這條 schedule。**

理由：現有 pg_cron（抽查提醒、清冊繳交、撤案提醒等）都是每天一次或每小時一次，無法做到「到期當下」。管報 Worker 這條已存在、且每 2 分鐘跑一次，頻率最接近處長要的時間點。提醒掛在 `scheduled()` 裡、與合約更新鏈並行，不進 `stepJob` 的鎖，也不會被「08:00 前跳過更新」擋住。

限制：臺灣時間 00:00–07:59 Worker 不觸發。若期限落在這段，到期提醒會在當天 08:00 補一次（仍算一次，且須在期限後 24 小時內）。若後來需要全年無休的「到期當下」，再另外核准新增 pg_cron。

Worker 呼叫 `complaint_desk_remind_run` 時，需要既有的 `OPS_ALERT_SECRET`（與 `line_settings.ops_alert_secret` 相同，用 `wrangler secret put OPS_ALERT_SECRET` 寫入，不要寫進檔案）。沒有這個 secret 時，排程會略過提醒並在 log 記 `missing-secret`，不會發 LINE。

## 怎麼打開真正發送

預設關閉。確認 dry-run 沒問題、且處長說可以發之後，用總管密碼呼叫：

```sql
select public.complaint_desk_remind_set_line('總管密碼', true);
```

關閉：

```sql
select public.complaint_desk_remind_set_line('總管密碼', false);
```

或：

```sql
update public.toolbox_settings set value = 'on'  -- 或 'off'
where key = 'complaint_desk_remind_line';
```

即使打開，已回覆／已結案的案件仍不會發；已成功發送的紀錄也不會重發。前台 `js/complaint-desk.js` 的 `LINE_NOTIFY_ENABLED` 只管「建檔／轉送當下」那封，與這兩次到期提醒無關。

## 怎麼在不發 LINE 的情況下驗證

1. 測試站客訴處理專區按「預覽到期提醒（不會發送）」，可改模擬時間。函式還沒套用時，用本機已載入的案件試算；套用後改走資料庫 dry-run（與排程同一套規則）。
2. SQL 套用後，在資料庫執行（不會發 LINE、不記已發送）：

```sql
select public.complaint_desk_remind_due(true, now());
-- 或指定時間，例如模擬某日 09:00 臺灣時間：
select public.complaint_desk_remind_due(true, '2026-12-08 09:00:00+08');
```

## 依賴

`complaint_desk_cases`、`complaint_desk_notify` 所用的處長查找與 `admin_points_line_push` 都已在正式資料庫。另依賴 `admin_qa_user_id`、`toolbox_accounts`、`toolbox_check_admin`、`admin_points_ops_secret_ok`。

## 回滾

跑 `rollback.sql`（刪函式與提醒紀錄表，並移除開關設定；不改客訴案件）。
