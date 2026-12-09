# 台中行政「新人入職滿月通知」＋「非新人當月未達標通知」（未套用）

> **狀態：未套用。** SQL 只寫成檔案，沒有在任何資料庫執行；沒有排程；沒有發過 LINE。
> 套用順序：`apply.sql`（處長說「套用」）→ dry-run 確認 → `schedule.sql`（處長說「套用排程」）。
> 套用後預設仍是**測試模式**：只發給簡為倢。

處長原話（12/09）：

> 台中的行政 如果新人入職 前四個月要通知該處長他入職滿一個月兩個月三個月四個月都要通知 租管部不用 然後不是新人如果當月沒達標也要通知該處長

## 檔案

| 檔案 | 內容 |
|---|---|
| `apply.sql` | 設定表、通知紀錄表、業績月點數表＋寫入 RPC、主程式 `admin_hire_notify_run`、排程包裝 `admin_hire_notify_cron`。可重複執行，不含排程。 |
| `schedule.sql` | pg_cron `admin-newhire-notify`，台北每天 09:00（UTC `0 1 * * *`）。 |
| `rollback.sql` | 移除排程與函式；資料表預設保留。 |

## 資料來源

- **行政名單**：`public.admin_points_staff`（組織圖存檔後同步過來）。
  範圍＝`status='在職'`、`kind<>'工讀生'`、`region` 在設定 `regions`（預設只有「台中」）。
  `office` 以逗號／頓號／空白拆開，每個營業處各算一次；排除空白、「租賃管理部」，以及不以「處」結尾的（工讀生、駐府人員…）。
- **到職日**：`admin_points_staff.hire_date`。
- **處長**：`admin_points_office_managers()`（工具箱帳號職稱「營業處經理」，`team`＝營業處，完全相等才算）。一人跨兩處（如「中二處,中六處」）就兩處處長都通知。
- **發送**：`admin_points_line_push(姓名, 訊息)`（依工具箱帳號姓名找已綁定的 LINE）。資料庫內完成，不需要 Worker 或新密鑰。
- **當月點數**：新表 `admin_perf_month_result`（業績月、姓名、點數、是否定案）。**目前沒有人寫入**（見「待處長決定」第 1 點）；沒資料時未達標通知不會發。

## 觸發邏輯

排程每天台北 09:00 跑一次 `admin_hire_notify_run(false, null)`。

### 1. 新人入職滿月（滿 1、2、3、4 個月各一次）

- 滿月日＝到職日 + N 個月（Postgres 月份運算，月底自動處理，例如 1/31 + 1 個月 = 2/28 或 2/29）。
- 今天 ≥ 滿月日，且今天在滿月日後 `milestones_catchup_days`（預設 7）天內才發。所以排程漏跑一兩天，隔天仍會補發；超過 7 天就不補。
- 到職日空白的人不發，列在回傳的 `warnings`。

### 2. 非新人當月未達標

- 「達標」沿用行政績效中心：業績月（上月 29 日～本月 28 日）累積點數 ≥ 第一階段 250 點（設定 `stage1_points`）。
- 只看 `admin_perf_month_result` 中 `finalized=true`、業績月 ≥ `first_perf_month`（2026-09）、業績月已結束（該月 28 日 < 今天）且在結束後 `miss_catchup_days`（預設 10）天內的月份。例如 115年12月業績月（11/29～12/28）會在 12/29～1/7 之間、點數定案後的第一個 09:00 發出。
- **新人**＝到職日 + 4 個月（`new_hire_months`）> 該業績月結束日。新人不發未達標（他們收滿月通知）。
- 非新人且點數 < 250 才通知；在範圍內卻沒有點數列的人只列 `warnings`，不通知。

### 怎麼避免重發

- 每筆通知記在 `admin_hire_notify_log`，唯一鍵＝（種類、行政、營業處、期別、原本應通知的處長、模式）。期別：滿月用 `M1`～`M4`，未達標用業績月 `YYYY-MM`。
- 已 `sent` 的絕不再發；`failed`（LINE 失敗、處長未綁 LINE）或 `not_found`（找不到處長）在補發天數內隔天會再試。
- 測試模式（`mode='test'`）與正式模式（`mode='live'`）分開去重：切成正式後，補發天數內的項目會再正式發一次給處長。
- 紀錄保留 180 天。

## 訊息範例（請處長確認文字）

正式模式每位處長一則（同一天多筆會合併在同一則，中間用「—」隔開）：

```
🆕 新人入職滿 1 個月提醒
王大明處長 您好：
貴處行政 林小美（中二處）於 2026/11/9 到職，今天滿 1 個月。（新人觀察期共 4 個月）

工具箱：https://toolbox.skyfunsystem.com/?page=admin-points
```

（排程漏跑而補發時，「今天滿 1 個月」會變成「已於 2026/12/9 滿 1 個月」。）

```
⚠️ 行政當月未達標提醒（115年12月業績月）
王大明處長 您好：
貴處行政 陳小華 本業績月累積 180 點，未達第一階段 250 點。

工具箱：https://toolbox.skyfunsystem.com/?page=admin-points
```

測試模式全部合併成一則（太長會分幾則）只發給簡為倢：

```
【測試模式】行政新人滿月／未達標通知
（只發給你，沒有通知真正的處長）

▌原本應通知：中二處 王大明
🆕 新人入職滿 1 個月提醒
…

—

▌原本應通知：中七處 （找不到處長，缺口）
…

工具箱：https://toolbox.skyfunsystem.com/?page=admin-points
```

（以上姓名為示意。）

## 測試模式與切換正式

- 預設 `test_mode=on`：只發給 `test_recipient_name`（簡為倢），每項註明原本應通知的處長；找不到處長的也列出來當缺口。
- 測試模式下找不到簡為倢的工具箱帳號，就**什麼都不發**（不會改發別人）。
- 切正式（**要處長說了才能做**）：

```sql
update public.admin_hire_notify_settings set value = 'off' where key = 'test_mode';
```

- 暫停整個功能：`update public.admin_hire_notify_settings set value = 'off' where key = 'enabled';`
- 加入彰化：`update public.admin_hire_notify_settings set value = '台中,彰化' where key = 'regions';`

## 待處長決定

1. **未達標的點數誰寫進來**：點數目前是前端 JS 從爬取資料即時算，資料庫沒有每人每月最終點數。已留接口 `admin_perf_month_result_upsert(密碼, 'YYYY-MM', [{name, points}], 是否定案)`（總管密碼或 ops_alert_secret），但寫入端（管報 Worker 每月 29 日寫入？後台按鈕「結算本月並定案」？）還沒做。沒寫入前，未達標通知不會發。
2. **彰化是否算「台中的行政」**：預設只有 `台中`；彰一處要算就改 `regions`。
3. **新人定義**：目前＝到職未滿 4 個月（以業績月結束日判斷）。例如 9/15 到職，滿 4 個月是 1/15，所以 115年12月業績月（結束 12/28）還算新人、不發未達標；116年1月業績月起才判斷。
4. **訊息文字**：見上方範例。
5. **未達標通知時間點**：目前是點數「定案」後、業績月結束 10 天內的第一個 09:00。要不要固定某天（例如每月 1 號）？
6. **到職日只有月份**：組織圖寫「115年11月」者，staff 表存成 11/1，滿月通知會以 12/1、1/1… 發出，可能比實際早；建議組織圖補齊到日。
7. **中五處處長＝童翊桓本人**：若童翊桓帳號職稱是營業處經理且 team＝中五處，中五處的通知就會發給他本人，請確認是否 OK 或要另指定收件人。
8. **正式模式找不到處長**：目前只記 `not_found` 並列在回傳 warnings，不會另外通知誰。要不要彙總給簡為倢？

## 驗證（唯讀，不發 LINE、不寫紀錄）

```sql
-- dry-run：今天會發什麼（含 warnings、原本應通知名單、訊息全文）
select public.admin_hire_notify_run(true, null);
-- 指定日期模擬
select public.admin_hire_notify_run(true, date '2026-12-09');

select * from public.admin_hire_notify_settings order by key;
select * from public.admin_hire_notify_log order by created_at desc limit 50;
select perf_month, count(*), bool_and(finalized) from public.admin_perf_month_result group by 1 order by 1 desc;

-- 排程（schedule.sql 套用後）
select jobid, jobname, schedule, active from cron.job where jobname = 'admin-newhire-notify';
select status, return_message, start_time from cron.job_run_details
 where jobid = (select jobid from cron.job where jobname = 'admin-newhire-notify')
 order by start_time desc limit 5;
```

## 已知限制

- 名單用「現在」的 `admin_points_staff`：已離職或已調離台中的人，不會收到過去業績月的未達標通知；調處後通知的是現在所屬處的處長。
- 營業處名稱必須與處長帳號 `team` 完全相同（如「中二處」）；組織圖寫法不同會變成「找不到處長」。
- 姓名比對用 `trim` 後完全相等（點數表 `staff_name` 對 staff 表 `name`）；同名同姓無法區分。
- LINE 發送是 pg_net 非同步：紀錄為 `sent` 代表已送出請求，不保證 LINE 端成功。
- 測試模式的缺口項目（找不到處長）在補發天數內每天都會再列出，直到補上處長帳號或過了補發期。
- `enabled` 非 on 時，正式執行直接略過；dry-run 仍會預覽並在 warnings 註明。
