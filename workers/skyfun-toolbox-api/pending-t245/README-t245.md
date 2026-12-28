# T-245 三百億補件通知：行政完成時間（completed_at／completed_by）

> 本目錄檔案**只準備、未執行**。需經核准後才可對正式 D1 執行 migration 與部署 Worker。

## 變更摘要
- D1 `subsidy_fix_status` 新增兩欄：
  - `completed_at TEXT`：行政完成時間（ISO UTC，例如 `2026-12-28T04:00:00.000Z`）
  - `completed_by TEXT`：完成人姓名（伺服器端驗證的登入者）
- 「行政完成」＝狀態 `done`（已補件）。`unable`／`not_needed`／`none` 都不算完成。
- Worker `skyfun-toolbox-api`（單檔 `worker/index.js`）寫入規則（三種寫入路徑都一樣，SQL 內以 CASE WHEN 依寫入前狀態原子判斷）：
  - 新狀態 `done`，原本沒有紀錄或原本不是 `done` → 寫入本次時間與操作人。
  - 新狀態 `done`，原本已是 `done`（改備註／重複儲存）→ 不覆蓋（原本是 NULL 就維持 NULL）。
  - 新狀態不是 `done` → 兩欄設為 NULL。
  - 樂觀鎖衝突（409）時不寫入。
- API 回應：GET 列表、PUT 的 `item`／`record`、409 的 `current` 多了 `completed_at`、`completed_by`（沒有為 `null`），其他欄位不變。
- 相容保護：DB 尚未套用 migration（錯誤含 `no such column`／`has no column named` 且為 completed_*）時，GET／PUT 自動退回舊 SQL 與舊回應格式，不會 500。偵測結果記在模組層，退回後每 5 分鐘重新嘗試新欄位（migration 後不必重新部署即可生效）。

## 目標
- D1：`subsidy_mail_db`（Worker 綁定名 `SUBSIDY_DB`）
- Worker：`skyfun-toolbox-api`

## 執行順序（建議）
1. 確認欄位尚不存在：
   ```
   wrangler d1 execute subsidy_mail_db --remote --command "PRAGMA table_info(subsidy_fix_status);"
   ```
   清單中不可有 `completed_at`、`completed_by`。
2. 套用 migration（新增欄位＋由歷史表回填）：
   ```
   wrangler d1 execute subsidy_mail_db --remote --file backend-pending/migration-t245.sql
   ```
3. 驗證回填：
   ```
   wrangler d1 execute subsidy_mail_db --remote --command "SELECT ns, status, count(*) n, count(completed_at) filled FROM subsidy_fix_status GROUP BY ns, status;"
   ```
4. 部署 Worker `worker/index.js`。
5. 部署前端（js/subsidy-notices.js、js/subsidy-fix-status.js、css/subsidy-notices.css、index.html 版本字串 `-t245`）。

順序彈性：Worker 先上也可以——缺欄位時自動退回舊行為（不寫完成時間），前端對 done 案件顯示 updated_at 並加註「（依最後更新）」。前端先上也可以（舊 Worker 不回傳新欄位，同樣 fallback）。

## 冪等性
- SQLite 的 `ADD COLUMN` 沒有 `IF NOT EXISTS`。重跑整個 `migration-t245.sql` 會在第一句 ALTER 因 `duplicate column name` 失敗，不會破壞資料。
- 若欄位已存在、只想重跑回填：只執行檔案中「步驟 2a／2b」兩句 UPDATE（只處理 `status='done' AND completed_at IS NULL` 的列，可重跑，不覆蓋既有值）。

## 歷史回填規則
- 對 `status='done'` 且 `completed_at IS NULL` 的列：
  - 2a：取 `subsidy_fix_status_history` 中 `to_status='done'` 且 `from_status` 為 NULL 或不是 `done` 的**最後一筆**（＝最近一次進入 done）的 `created_at`／`operator_name`。
  - 2b：仍為 NULL，且該案件歷史**最早一筆** `to_status='done'` → 用最早一筆。
  - 查無歷史：維持 NULL（前端 fallback 顯示 updated_at 並加註）。
- `completed_by` 空字串回填為 NULL。

## 回復（rollback）
1. 先回復 Worker 至前一版（或保留新版：新版在欄位被刪除後會自動退回舊 SQL）。
2. 執行：
   ```
   wrangler d1 execute subsidy_mail_db --remote --file backend-pending/rollback-t245.sql
   ```
   只刪 `completed_at`、`completed_by` 兩欄；已記錄的完成時間會遺失（歷史表保留，之後重新 migration 可再回填）。
3. 前端可不回復（無新欄位時會 fallback）；如要回復，把三檔與 index.html 版本字串改回 `-t239`。

## 測試（本地，不連網）
```
node --test tests/t245-completed-at.test.mjs
cd worker && node --test api-integration.test.mjs
cd repo && JSDOM_PATH=<jsdom 路徑> node --test test/t245-subsidy-completed-at.test.mjs
```
