# 公會實地訪查專區（工具箱意見回饋 #8，2026-12-19）

狀態：**pending，尚未套用**。等處長說「套用」才執行；未套用前前端自動進入「測試預覽模式」（資料只存在瀏覽器 localStorage `skyfun_guild_visit_preview_v1`，LINE 只紀錄不實發）。

- 前端：`js/guild-visit.js`、`css/guild-visit.css`（`?v=20261219-gv2`），入口在「行政專區」`#adz-guild-visit-card` 與「業務主管專區」`#bz-guild-visit-card`，頁面 `#page-guild-visit`。
- 測試：`node --test test/guild-visit.test.mjs`（需要 jsdom，可用 `JSDOM_PATH` 指定）。

## 前提

已存在：`public.toolbox_accounts`、`public.line_bindings`、`public.admin_qa_user_id(text)`、`public.fin_report_push_accounts(uuid[], text)`（`supabase/pending-fin-reject-notify-20261210`）。推播走 `pg_net` → LINE multicast，token 讀 `line_settings.channel_access_token`，與既有通知相同。

## 欄位（public.guild_visits）

| # | 畫面欄位 | 資料庫欄位 | 說明 |
|---|---|---|---|
| 1 | 訪查日期區間 | `visit_date_start`～`visit_date_end`、`confirmed_visit_date` | 行政建檔區間；處長選實際配合日期（必須在區間內） |
| 2 | 訪查時間區間 | `visit_time_start`～`visit_time_end`、`confirmed_visit_time` | 處長選實際配合時間 |
| 3 | 訪查地址 | `address`、`match_no`、`allow_sales_pick_address` | 可勾「業務自行挑選地址」→ 處長回覆時再填；可查公司系統帶入地址／縣市／媒合編號／業務 |
| 4 | 派案注意事項 | `dispatch_note` | |
| 5 | 到場業務 | `attend_sales_uid`、`attend_sales_name` | 公司系統帶出或名單挑選／手動；沒給 uid 時依姓名比對唯一啟用帳號 |
| 6 | 派案行政 | `admin_uid`、`admin_name` | 建檔時自動帶入當前登入行政 |
| 7 | 接案區協理 | `assoc_uid`、`assoc_name` | 名單：`job_title in ('區協理','營業區協理')`，**排除蘇崇瑋**（林敬國、林昕伶、郭涵菲、葉芮恩 4 位） |
| 8 | 所屬公會 | `guild_name` | 常用 6 個公會＋其他（自訂） |
| 9 | 縣市 | `city` | 台灣 22 縣市（統一寫「臺」） |
| 10 | 處長 | `manager_uid`、`manager_name`、`manager_office` | 顯示「營業處｜姓名」 |
| 11 | 主管回覆 | `supervisor_reply` | 區協理／處長皆可填寫或補充 |

流程紀錄：`assigned_manager_at`、`manager_replied_at`、`guild_notified_at/by/by_name`、`closed_at/by/by_name`、`last_notify_status/error/at`（`sent`／`not_bound`／`failed`／`test_mode`）、`remind_3d_sent_at`、`remind_1d_sent_at`。

RLS 開啟、`anon`／`authenticated` 無任何直接表格權限，只能透過下列 SECURITY DEFINER RPC 存取。

## 角色（`guild_visit_actor`，內部函式）

以 `admin_qa_user_id(p_token)` 取得啟用帳號；工讀生一律拒絕。

- **isAdmin**：`team = '行政管理部'` 或全權名單（簡為倢、黃怡婷、邱奕棋、陳柏勳）
- **isAssoc**：`job_title in ('區協理','營業區協理')` 且姓名不是「蘇崇瑋」
- **isManager**：`job_title in ('營業處經理','處經理','儲備處經理','儲備營業處經理')` 或 趙韋竣／陳佩嬋／陳志誠
- **isSuper**：全權名單 或 `team = '總經理室'`

### 區協理名單排除蘇崇瑋（2026-12-19，為倢決定）

區協理名單只留林敬國、林昕伶、郭涵菲、葉芮恩 4 位。蘇崇瑋（總經理室・營業區協理）在三處一併排除：

1. `guild_visit_actor`：`isAssoc` 判斷排除蘇崇瑋。
2. `guild_visit_init`：`assocs` 下拉名單排除蘇崇瑋。
3. `guild_visit_create`：指定蘇崇瑋為接案區協理時回「接案區協理不在區協理名單」。

提醒是寄給該案已指派的 `assoc_uid`，蘇崇瑋無法被派為區協理，因此也不會以區協理身分收到提醒。

注意：只排除他的「區協理」身分；他所屬 team 為總經理室，仍依 `isSuper`（`team = '總經理室'`）保有全權（看全部案件、可代操作），此規則未修改。

## 狀態與 RPC

`assigned_assoc`（已派區協理）→ `assigned_manager`（已派處長）→ `manager_replied`（處長已回覆）→ `guild_notified`（已通知公會）→ `closed`（已結案）

| Step | RPC | 誰可以 | 狀態限制 | LINE 通知 |
|---|---|---|---|---|
| — | `guild_visit_init(p_token)` | 任一角色 | — | — 回傳 actor、assocs、managers、sales、items（行政／全權看全部；區協理、處長看指派給自己的） |
| 1 | `guild_visit_create(p_token, p_payload, p_test)` | isAdmin／isSuper | → assigned_assoc | 接案區協理 |
| 2 | `guild_visit_assign_manager(p_token, p_id, p_manager_uid, p_reply, p_test)` | 被指派的區協理本人／isSuper | assigned_assoc、assigned_manager | 處長 |
| 3 | `guild_visit_manager_submit(p_token, p_id, p_payload, p_test)` | 被指派的處長本人／isSuper | assigned_manager、manager_replied | 建檔行政 |
| 4 | `guild_visit_notify_guild(p_token, p_id)` | isAdmin／isSuper | manager_replied | — |
| 5 | `guild_visit_close(p_token, p_id)` | isAdmin／isSuper | manager_replied、guild_notified | — |

`p_test = true`：只寫 `last_notify_status = 'test_mode'`，**不呼叫推播**。前端只要不在 `toolbox.skyfunsystem.com` 一律帶 `p_test: true`。

處長修改實際配合日期時，`remind_3d_sent_at`／`remind_1d_sent_at` 會清空，依新日期重新提醒。

## 訪視前提醒＋pg_cron

`public.guild_visit_daily_remind(p_test boolean default false, p_today date default null)`（不開放前端呼叫）：

- 掃描 `status in ('manager_replied','guild_notified')` 且有 `confirmed_visit_date` 的案件。
- `confirmed_visit_date = 今天 + 3` 且未提醒 → 「【星鴻工具箱｜公會實地訪查 3 天後提醒】」，寫 `remind_3d_sent_at`。
- `confirmed_visit_date = 今天 + 1` 且未提醒 → 「【星鴻工具箱｜公會實地訪查明日提醒】」，寫 `remind_1d_sent_at`。
- 收件人：區協理、處長、到場業務（沒有 uid 時依姓名比對唯一啟用帳號）、建檔行政，去重。
- 測試模式（`p_test = true`）只統計、不推播、不寫已提醒時間。
- 回傳 `{ ok, today, sent3d, sent1d, testMode }`。

排程：`apply.sql` 結尾在 `cron.job` 存在時才 `unschedule` + `schedule('guild-visit-daily-remind', '10 1 * * *', ...)`，即**台北時間每日 09:10**。沒有 pg_cron（本機 PGlite）會自動略過，整檔照常跑完。

手動演練（不發 LINE）：

```sql
select public.guild_visit_daily_remind(true);                    -- 今天
select public.guild_visit_daily_remind(true, date '2026-12-22'); -- 指定日期
select jobname, schedule, command from cron.job where jobname = 'guild-visit-daily-remind';
```

## 套用／回滾

```bash
# 套用（處長核准後）
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/pending-guild-visit-20261219/apply.sql
# 回滾（會刪除 guild_visits 全部資料；可重複執行）
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/pending-guild-visit-20261219/rollback.sql
```

兩檔皆可重複執行。套用後前端重新整理即自動從預覽模式切換為真實資料庫（預覽資料不會自動匯入，需正式重新建檔）。
