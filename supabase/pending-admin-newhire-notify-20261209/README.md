# 台中／彰化行政「新人入職滿月通知」＋「非新人當月未達標通知」（第二輪）

> **狀態：資料庫已套用（2026-12-09 22:5x 台北，處長說「套用」）**：Supabase xpbownhiedurytlyqszu，migration `admin_newhire_notify_20261209`（apply.sql）與 `admin_newhire_notify_schedule_20261209`（schedule.sql），並已執行 backfill.sql 補排現有新人。
> **測試模式維持開啟（test_mode=on，只發給簡為倢）**，未切正式。
> 前端「月結」按鈕已寫在 `js/admin-points.js`（commit 66c3d20，preview/integration），**尚未部署到測試站**：線上測試站的 admin-points.js 含有 repo 沒有的內容（實登通知等），整包部署會蓋掉，需先合併。

處長原話（12/09）：

> 台中的行政 如果新人入職 前四個月要通知該處長他入職滿一個月兩個月三個月四個月都要通知 租管部不用 然後不是新人如果當月沒達標也要通知該處長

## 處長決定（12/09 第二輪）

1. **未達標點數**：行政績效中心按「月結」時，把每人該業績月點數寫入 `admin_perf_month_result`，並在月結時觸發未達標通知（以月結為準）。29 日 09:00 另有備援 job，靠 log 去重不會重發。
2. **彰化也算**：設定 `regions` 預設 `台中,彰化`（第一輪若已是 `台中` 會自動改成 `台中,彰化`）。
3. **中五處處長＝童翊桓本人**：照常通知，不特別處理。
4. **新人滿月不每天掃描**：人力明細異動時由 trigger 預排「排程表」，只維護一個動態 pg_cron job。
5. **到職日改了要重排；刪除或離職要取消。**
6. **現有新人補排**：`backfill.sql`（apply.sql 不呼叫），已過的滿月日不補發。

## 檔案

| 檔案 | 內容 |
|---|---|
| `apply.sql` | 設定表、通知紀錄表、業績月點數表、滿月排程表；共用發送 `admin_hire_notify_send`；滿月 sync／rearm／run／fire／rebuild；人力明細 trigger；月結 RPC `admin_perf_month_close`、寫入 RPC `admin_perf_month_result_upsert`、未達標 `admin_miss_target_notify`、29 日備援 `admin_miss_target_cron`。可重複執行。**不建立任何 cron job、不補排。** |
| `backfill.sql` | `select public.admin_hire_milestone_rebuild();`＋列出排程表與 job。 |
| `schedule.sql` | 建立備援 job `admin-miss-target-monthly`（UTC `0 1 29 * *`＝台北每月 29 日 09:00）；把設定 `milestone_cron` 改 `on` 並呼叫 `admin_hire_milestone_rearm()` 建立 `admin-hire-milestone-next`；移除第一輪的 `admin-newhire-notify`（若有）。 |
| `rollback.sql` | 拆 trigger、移除三個 job 名、刪函式；資料表保留（註解內有 drop 指令）。 |

前端：`js/admin-points.js` 新增「月結：寫入本業績月點數」按鈕；`index.html` 只改快取字串為 `20261209-close1`。

## 範圍（兩種通知共用 `admin_hire_notify_scope()`）

- `admin_points_staff`：`status='在職'`、`kind<>'工讀生'`、`region` 在 `regions`（預設 台中、彰化）。
- `office` 以逗號／頓號／空白拆開，每個營業處各算一次；排除空白、`租賃管理部`、不以「處」結尾者（工讀生、駐府人員…）。
- 處長：`admin_points_office_managers()`（職稱「營業處經理」、`team`＝營業處完全相等）。一人跨多處就每處處長各一筆；一處多位處長也各一筆。

## 一、新人滿月：事件觸發＋單一動態 cron

### 排程表 `admin_hire_milestone_schedule`

| 欄位 | 說明 |
|---|---|
| `staff_name`, `office`, `n` | 唯一鍵；n＝滿幾個月（1～`new_hire_months`，預設 4） |
| `due_date` | 到職日 + n 個月（Postgres 月份運算：1/31 + 1 個月＝2/28 或 2/29） |
| `hire_date` | 排程時的到職日快照 |
| `status` | `pending` 待發／`sent` 已發／`skipped` 滿月日已過不補發或重試逾期／`cancelled` 已不在範圍 |
| `note` | 狀態原因 |

RLS 開啟，anon／authenticated 無權限。

### 什麼時候更新排程表

`admin_points_staff` 上兩個 trigger（`AFTER … FOR EACH ROW`）：
- `admin_hire_milestone_staff_iud`：INSERT、DELETE。
- `admin_hire_milestone_staff_upd`：UPDATE，且 姓名／到職日／狀態／部別／營業處／類別 其中之一有變。

trigger 呼叫 `admin_hire_milestone_sync(姓名, false)`（改名時舊名、新名各一次）再呼叫 `admin_hire_milestone_rearm()`。
trigger 函式整段包在 exception handler 裡：**出錯只 `raise warning`，人力明細的寫入一定成功**；rearm 呼叫 `cron.*` 失敗也只 warning。

`admin_hire_milestone_sync(p_name, p_rearm default true)`（p_name null＝全部）規則：

| 情況 | 結果 |
|---|---|
| 在範圍內、到職日有值、滿月日 ≥ 今天（台北） | 建立或更新為 `pending`（到職日改了就更新 `due_date`） |
| 在範圍內、滿月日已過，原本就是 `pending` 且滿月日沒變 | 保留 `pending`（job 晚跑時仍會補發） |
| 在範圍內、滿月日已過，其他情況（到職日改成更早、從 cancelled 回到範圍） | `skipped`（不補發） |
| 還沒有這一列且滿月日已過 | 不建立 |
| 已 `sent` | 一律不動（到職日改了也不重設） |
| 離職、刪除、改成租賃管理部、部別不在 regions、到職日清空、觀察期縮短 | 該人 `pending` → `cancelled` |
| 營業處改變 | 舊處的 `pending` → `cancelled`，新處建立 |
| 重新入職／回到範圍 | `cancelled` 列若滿月日 ≥ 今天，會改回 `pending` |

組織圖同步用 `insert … on conflict do update` 時，只有上述欄位真的有變才會觸發。

### 單一動態 job `admin-hire-milestone-next`

`admin_hire_milestone_rearm(p_after_fire default false)` 每次重算「下一個要跑的時間」，再 `cron.unschedule` 同名＋`cron.schedule`（運算式與指令都沒變就不動）：

| 狀況 | 排在 |
|---|---|
| 沒有任何 `pending` | 移除 job |
| 最早的 `pending` 在未來 | 該日台北 09:00（UTC `0 1 D M *`） |
| 有 `due_date ≤ 今天` 的 `pending`，且是 fire 剛跑完（發送失敗、正式模式找不到處長、功能暫停） | 明天台北 09:00 重試 |
| 有 `due_date ≤ 今天` 的 `pending`，現在（台北）早於 08:58 | 今天台北 09:00 |
| 有 `due_date ≤ 今天` 的 `pending`，現在已過 08:58 | **一次性**：現在取整分 + 3 分鐘（至少 2 分鐘後） |
| 設定 `milestone_cron` 不是 `on` | 不建立 job（並移除既有的）；排程表照常維護 |

- **一次性時間的寫法**：先算出完整的台北時間戳，`at time zone` 換成 UTC 時間戳，再取 `分 時 日 月` 組成 `M H D MO *`。因為是從完整時間戳取值，跨 UTC 午夜、跨月、跨年都會是正確的那一天，不用另外特判。
- **年份問題**：cron 運算式沒有年份。若下一個 due 在一年以上之後、且同一個 月/日 在今年先出現，job 會提早觸發。`fire()` 只處理 `due_date ≤ 今天` 的項目，提早觸發時什麼都不發，只呼叫 rearm；rearm 算出的運算式相同就不動，下一次出現就是正確的那一年。
- **跑完一定重排**：`fire()` 跑完會 rearm，所以 job 不會在明年同一天自己再跑一次（就算再跑也只是空跑＋重排）。
- `milestone_cron` 預設 `off`：apply.sql 套用後、schedule.sql 之前，人力明細異動只會更新排程表、不會建立 job。schedule.sql 改成 `on` 並 rearm。
- 假設 `cron.timezone` 是 UTC（Supabase 預設 GMT）。可用 `show cron.timezone;` 確認。

### job 觸發時：`admin_hire_milestone_fire()`

1. `admin_hire_milestone_run(false)`：
   - 拿 advisory lock；先 `sync(null)` 全體同步一次（防 trigger 曾經失敗）。
   - `pending` 且滿月日早於「今天 − `milestone_retry_days`（預設 14）」→ `skipped`（停止重試）。
   - 取 `status='pending' and due_date <= 今天` → 共用發送。
   - 某排程列的每位處長都已送達（或先前已發過）→ 該列 `sent`；LINE 失敗或正式模式找不到處長 → 維持 `pending`，明天 09:00 重試。
2. `admin_hire_milestone_rearm(true)` 重排下一個日期。
3. 兩步各自有 exception handler，失敗只 warning。

job 晚跑（例如資料庫維護）時，`due_date ≤ 今天` 的 pending 仍會發，訊息會寫「已於 2026/12/9 滿 1 個月」。

### 現有新人補排（`backfill.sql`）

`admin_hire_milestone_rebuild()`＝`sync(null)`＋rearm。只排滿月日 ≥ 今天的項目；**已過的滿月日不補發、不建立**（例：11/1 到職的人，12/1 的「滿 1 個月」不補；1/1、2/1、3/1 會排）。可重複執行；已 sent 的不動。
schedule.sql 之前跑：只建排程表、不建 job（`rearm.armed=false`），之後 schedule.sql 會排上。

## 二、未達標：以月結為準

### 前端「月結：寫入本業績月點數」

- 位置：行政績效中心，業績月選擇器旁、「重新抓取＋實登補點」右邊；僅 `Core.isSupervisor`（簡為倢、邱奕棋、黃怡婷）看得到。
- 送出：目前畫面上該業績月 `state.result.people` 中 `group==='行政'` 且非工讀生者的 `month.total`（月累積，已含表單校正）。北區、南區等也會一起寫入點數表，**通知範圍由後端過濾**。
- 業績月 key：`YYYY-MM`（與 `leaseMonthKey`／`ymKey` 相同寫法）。畫面上的業績月和選擇器不一致（還在讀取）時不允許按。
- 確認框會依「業績月是否已結束」講清楚：未結束 → 只寫入、不通知；已結束 → 會觸發未達標通知（測試模式只發簡為倢）。
- 結果顯示在原本的進度面板：寫入幾人、是否觸發通知、未達標幾人次、本次發送幾筆、先前已發過幾筆、LINE 失敗、測試模式、提醒（warnings）。

### RPC `admin_perf_month_close(p_token, p_month, p_rows, p_notify default true)`

1. `admin_qa_user_id(p_token)` 不為 null，且 `toolbox_accounts` 姓名屬於（簡為倢、邱奕棋、黃怡婷），否則拒絕。
2. 整批檢查 `p_rows`（姓名不可空、點數須為數字、不可空陣列）→ 刪掉該業績月舊結果 → 寫入（`finalized=true`、`source='行政績效中心月結'`、`closed_by`＝按的人）。任何一列不合法就整筆拒絕。
3. 台北今天 ≤ 該業績月 28 日 → 只寫入，回傳「業績月尚未結束」。
4. 已結束且 `p_notify` → `admin_miss_target_notify(月份, false)`。通知失敗只回報錯誤，已寫入的點數不會回滾。
5. `grant execute` 給 anon、authenticated（靠登入 token 驗證）。

`admin_perf_month_result_upsert(密碼, …)`（Worker 用）也改走同一個寫入函式；`p_finalized=true` 時同樣依上述第 3、4 步觸發通知。

### 未達標判斷 `admin_miss_target_notify(p_month, p_dry default true, p_today)`

- 業績月 `YYYY-MM`＝上月 29 日～本月 28 日。今天 ≤ 28 日 → 尚未結束，不通知。
- 早於 `first_perf_month`（2026-09）→ 不通知。
- 該月沒有定案點數，或最後一次月結時間在 28 日（含）之前（例如 28 日下午先按了一次）→ **不發送**，在 log 記一筆 `status='pending'`、`staff_name='（整月尚未月結）'` 的標記列；之後真正月結發送時會刪掉這筆標記。
- 「新人」＝到職日 + 4 個月 > 該業績月 28 日；新人不發未達標。非新人且點數 < 250（`stage1_points`）才通知。
- 第一輪的「業績月結束後 10 天內」寬限已拿掉（`miss_catchup_days` 設定已刪除）。
- 範圍內非新人卻沒有點數列、到職日空白 → 只列 warnings，不通知。

### 備援：每月 29 日台北 09:00（`admin-miss-target-monthly`）

`admin_miss_target_cron()` 檢查剛結束的業績月（29 日當天＝本月 `YYYY-MM`）：
- 已月結並通知過 → log 去重，不重發。
- 已月結（且在業績月結束後）但還沒通知（例如月結時通知失敗）→ 這時發。
- 尚未月結，或只在 28 日以前月結過 → 記 pending，不發。

## 三、共用發送 `admin_hire_notify_send(items, dry, today)`

滿月與未達標共用：項目 × 處長 → 組訊息 → 測試模式合併 → `admin_points_line_push` → 寫 log。

- 去重：`admin_hire_notify_log` 唯一鍵（種類、行政、營業處、期別、原本應通知的處長、模式）。已 `sent` 的不再發。期別：滿月 `M1`～`M4`，未達標 `YYYY-MM`。
- 測試模式記 `mode='test'`、正式模式記 `mode='live'`，分開去重。
- 正式發送時拿 advisory lock，去重檢查在拿到鎖之後；月結、29 日備援、滿月 job 同時跑也不會重發。
- 紀錄保留 180 天。

## 訊息範例（請處長確認文字）

正式模式每位處長一則（同一次多筆會合併，中間用「—」隔開）：

```
🆕 新人入職滿 1 個月提醒
王大明處長 您好：
貴處行政 林小美（中二處）於 2026/11/9 到職，今天滿 1 個月。（新人觀察期共 4 個月）

工具箱：https://toolbox.skyfunsystem.com/?page=admin-points
```

```
⚠️ 行政當月未達標提醒（115年12月業績月）
王大明處長 您好：
貴處行政 陳小華 本業績月累積 180 點，未達第一階段 250 點。

工具箱：https://toolbox.skyfunsystem.com/?page=admin-points
```

測試模式全部合併成一則（太長會分幾則）只發給簡為倢，每項前面加「▌原本應通知：中二處 王大明」；找不到處長的寫「（找不到處長，缺口）」。（以上姓名為示意。）

## 測試模式與切換正式

- 預設 `test_mode=on`：只發給 `test_recipient_name`（簡為倢）。找不到簡為倢的工具箱帳號就**什麼都不發**。
- **滿月排程列在測試模式發出後就標 `sent`**：切成正式後，已在測試模式發過的滿月不會再發給處長，只有之後到期的才會。未達標則依 log 分模式去重：切正式後再按一次該月月結，會正式發給處長。
- 切正式（**要處長說了才能做**）：`update public.admin_hire_notify_settings set value = 'off' where key = 'test_mode';`
- 暫停整個功能：`update public.admin_hire_notify_settings set value = 'off' where key = 'enabled';`
- 停掉滿月 job（排程表照常維護）：`update public.admin_hire_notify_settings set value = 'off' where key = 'milestone_cron'; select public.admin_hire_milestone_rearm();`

## 待處長決定

1. **訊息文字**：見上方範例。
2. **到職日只有月份**：組織圖寫「115年11月」者，staff 表存成 11/1，滿月通知會以 12/1、1/1… 發出，可能比實際早；建議組織圖補齊到日（後台改到職日會自動重排）。
3. **正式模式找不到處長**：目前只記 `not_found`、列在 warnings；滿月會每天重試到滿月日後 14 天為止，不會另外通知誰。要不要彙總給簡為倢？
4. **名單用現在在職**：未達標用「月結當下」的 `admin_points_staff` 判斷範圍與營業處；月結前已離職或調離台中／彰化的人不會收到該月未達標通知，調處後通知的是現在所屬處的處長。

## 驗證（唯讀，不發 LINE、不寫紀錄）

```sql
-- 滿月：今天（或指定日期）會發什麼（dry-run 不 sync、不寫）
select public.admin_hire_milestone_run(true, null);
select public.admin_hire_milestone_run(true, date '2027-01-09');

-- 未達標：某業績月會發什麼（dry-run；p_today 模擬日期）
select public.admin_miss_target_notify('2026-12', true, date '2026-12-29');

-- 範圍名單、應有排程
select * from public.admin_hire_notify_scope() order by office, name;
select * from public.admin_hire_milestone_desired(null) order by due_date;

-- 排程表、設定、紀錄、點數
select * from public.admin_hire_milestone_schedule order by status, due_date;
select * from public.admin_hire_notify_settings order by key;
select * from public.admin_hire_notify_log order by created_at desc limit 50;
select perf_month, count(*), bool_and(finalized), max(updated_at), max(closed_by)
  from public.admin_perf_month_result group by 1 order by 1 desc;

-- job
select jobid, jobname, schedule, command, active from cron.job
 where jobname in ('admin-hire-milestone-next', 'admin-miss-target-monthly');
select j.jobname, d.status, d.return_message, d.start_time
  from cron.job_run_details d join cron.job j on j.jobid = d.jobid
 where j.jobname in ('admin-hire-milestone-next', 'admin-miss-target-monthly')
 order by d.start_time desc limit 10;
```

注意：`admin_hire_milestone_run(false)`、`admin_hire_milestone_fire()`、`admin_miss_target_notify(…, false)`、`admin_miss_target_cron()` 會**真的發送**（測試模式只發簡為倢），驗證時請用 dry-run。
注意：job 被 `fire()` 換掉後，`cron.job_run_details` 的舊 jobid 對不到 `cron.job`，上面的 join 會漏看舊紀錄；可改用 `where command like '%admin_hire_milestone_fire%'`。

## 已知限制

- trigger 是 row-level：組織圖同步一次改很多人時，每列都會 sync＋rearm（運算式沒變就不動 cron）。人數幾十人沒問題。
- trigger 出錯只 warning、寫入照常：該次排程可能沒更新。job 觸發時會先全體 sync 補救；或手動跑 `backfill.sql`。
- 一次性「2～3 分鐘後」的 job 若剛好因資料庫維護錯過，要等明年同一分鐘才會再跑；下一次人力明細異動或手動 `select public.admin_hire_milestone_rearm();` 就會重排。
- 非閏年 2 月沒有 29 日：2 月業績月（1/29～2/28）沒有 29 日備援，只靠月結按鈕（可手動 `select public.admin_miss_target_cron();` 於 3/1 補跑上個月）。
- 月結通知發出後再改點數重新月結，已發的未達標通知不會收回，也不會因為「改成達標」通知誰。
- 營業處名稱必須與處長帳號 `team` 完全相同；姓名比對用 `trim` 後完全相等，同名同姓無法區分。
- LINE 發送是 pg_net 非同步：紀錄為 `sent` 代表已送出請求，不保證 LINE 端成功。
- 測試模式的缺口項目（找不到處長）會列在測試訊息並記 `not_found`；滿月排程列仍標 `sent`（不再每天重列）。

## Rollback

```sql
-- 執行 rollback.sql：拆 trigger → milestone_cron 改 off → 移除 job（admin-hire-milestone-next、admin-miss-target-monthly、admin-newhire-notify）→ 刪函式
-- 資料表保留；確定不要再手動 drop（見 rollback.sql 註解）
```

前端要一併還原 `js/admin-points.js` 的月結按鈕（否則按了會顯示找不到函式），並改回 `index.html` 的快取字串。
