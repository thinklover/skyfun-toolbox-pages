# 行政績效：每月 29 日由 Worker 自動算點並寫入 admin_perf_month_result

> 狀態：程式與測試完成；**尚未部署**（Worker 部署需處長另外同意）。工具箱前端共用核心的改動只在 git（尚未上測試站）。
> 前端「月結」按鈕已從測試站移除（處長 12/09：未達標直接抓點數表的數字，不要另外按按鈕）。

## 做了什麼
- 每月 29 日台北 08:30，Worker 讀 KV 裡**已有**的審核時間快取，用與行政績效中心前端**同一份** `js/admin-points-core.js` 算出剛結束業績月（上月29日～本月28日）每位行政人員累積點數，寫進 Supabase `admin_perf_month_result`（`finalized=true`、source `worker-cron`、by `admin-points-monthly`）。
- 之後台北 09:00 的 DB 排程 `admin-miss-target-monthly`（`admin_miss_target_cron()`）判斷 < 250 並通知（目前測試模式，只發簡為倢）。
- 公司系統流量：**零**。新程式不 import `skyfun-core.js`，只讀 KV（`get`）與呼叫 `SUPABASE_URL` 的 REST（程式內強制檢查主機，其他網址一律拒絕）。KV 唯一寫入：`admin-points-monthly:status`（TTL 90 天）。

## T-259 續約提前認列（2026-12 業績月起）
- 代管／包租續約改以「新合約在審核紀錄變成已生效」的業績月認列（原租約迄日往前最多兩個月）；共用純函式 `Core.RenewalEarly`（`js/admin-points-core.js` 的 T259-RENEWAL-EARLY 區塊）。
- 月結 M 另讀（只讀 KV）：`admin-points:renewals1` 的 M+1、M+2；判斷需要的較早月份審核快照 `admin-points:renewal-audit1:起:迄`（沒有再讀 `audit3`）。缺少／過期 → gaps `renewEarly` → `partial`；需要的審核月份缺 → 該筆續約本次不計（不退回依 leaseEnd，避免重複）。
- 每日排程（bundle `refreshAdminPointsDaily`）呼叫 `prepareRenewalEarlyDaily`（`shared/renewal-early-prep.js`，bundle 內同一份 T259-RENEWAL-PREP 區塊）：08:00 完整更新的本月／上月審核紀錄寫精簡快照（TTL 120 天，只有合約生效紀錄、無審核人）；缺的較早月份先用 audit3 快取、沒有才抓一次；未來兩個月續約快取。序列、遇 403／429／5xx 立即停、前面步驟已停止就不發新請求。
- 已知限制：2 月業績月在非閏年沒有 29 日，`shouldRunMonthly` 只在台北 29 日跑（既有行為，T-259 未改）。

## 放在哪（為什麼不是 skyfun-arrears-rpa）
- 放在 **`skyfun-admin-points`**：它本來就是行政點數的背景 Worker，已有 `ARREARS_KV`、`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE`、`OPS_ALERT_SECRET`，每天台北 08:00 先把本月與上月快取更新完才輪到 08:30。
- `skyfun-arrears-rpa`（主 API）沒有 `SUPABASE_SERVICE_ROLE` secret、cron 在 11/27 已清空，且 12/06～12/09 有多次別人的部署；改它需要新增 secret 又容易覆蓋別人的版本，所以不放那裡。
- **不用新增 Cron Trigger**：`skyfun-admin-points` 既有 `*/10 0 * * *`（UTC）每天 00:00～00:50 每 10 分鐘一次，其中 UTC 00:30 = 台北 08:30。程式用 scheduledTime 判斷「台北日 == 29 且 08:30」才執行；08:40、08:50 只在當月狀態不是 `done` 時補跑。所以部署用 `versions upload / deploy`，不必動 triggers。
- 關閉開關：Worker 變數 `MONTHLY_POINTS_ENABLED=0`。

## 資料不足規則（不會被當未達標）
| 情況 | 行為 |
|---|---|
| 審核時間紀錄快取沒有／壞掉，或 Supabase 讀不到、人力明細空 | `fatal`：**不寫任何列**。DB 09:00 會記「整月尚未月結」pending，不發未達標 |
| 補助審核／解約／續約／同租期停用快取缺、有 `pending>0`、有 `error`、快取抓取時間早於業績月結束；或實登 v2 尚未產生 | `partial`：只寫「目前點數 ≥ 250」的人；< 250 的人**不寫列**（資料不足）。DB 會在警告列出「沒有月結點數，未判斷是否達標」 |
| 全部完整 | `done`：寫所有人（含 < 250） |
| 舊實登補點 `lvr-backfill` 沒有 | 不算缺口，只記備註（前端同樣略過） |
結果與缺口都記在 KV `admin-points-monthly:status`（month、state、written、skipped 人名、gaps、notes）。

## 檔案
Worker（部署來源：`/workspace/admin-points-monthly/worker/`，基準 = 線上現行版 9b488847）
- `shared/admin-points-monthly.js`（新）
- `shared/admin-points-core.js`（新；由 `sync-core.sh` 從工具箱 `js/admin-points-core.js` 原樣複製，測試會比對兩份 hash）
- `src/index.js`（改：scheduled 後獨立呼叫 `runMonthlyIfDue`；diff 見 `index.js.patch`）
- `wrangler.toml`（只加註解，綁定與 cron 不變）
- `test/monthly.test.mjs`、`test/fixture.mjs`
工具箱前端（git）：`js/admin-points-core.js` 新增 `lvrFromRegistrarOf`、`lvrRowsFromPayload`、`computeMonthFromPayloads`；`js/admin-points.js` 的 `lvrRowsOf`／`loadPrev` 改呼叫它們（`load()` 主流程沒動）；`test/admin-points-monthly-core.test.mjs`。

## 測試
```bash
cd /workspace/admin-points-monthly/worker && node --test test/monthly.test.mjs     # 20 項
cd /workspace/miss-auto/wt && node --test test/admin-points-monthly-core.test.mjs   # 8 項
node /workspace/admin-points-monthly/real/compare-nov.mjs   # 11 月業績月：唯讀 KV 快取＋Supabase 人力明細 → Worker 流程 vs 前端 load() 原流程，逐人比對
```

## 上線（需處長說同意才可執行；目前不要跑）
```bash
cd /workspace/admin-points-monthly/worker
W=/workspace/sysfields-port-1206/tree/node_modules/.bin/wrangler     # 或 npx wrangler
source /workspace/rpa-test/cf.sh                                      # 帳號環境（不印值）
# 1) dry-run（Total Upload 約 657 KiB；綁定 ARREARS_KV、COMPANY_QUOTA 與現況相同）
env -u CLOUDFLARE_API_TOKEN $W versions upload --dry-run --config wrangler.toml --name skyfun-admin-points
# 2) 上傳新版本（不切流量）
env -u CLOUDFLARE_API_TOKEN $W versions upload --config wrangler.toml --name skyfun-admin-points --message "Monthly admin points auto-close on the 29th (KV cache only)"
# 3) 切 100%（<NEW_VERSION_ID> 換成上一步印出的）
env -u CLOUDFLARE_API_TOKEN $W versions deploy <NEW_VERSION_ID> --name skyfun-admin-points --percentage 100 --yes --message "Promote monthly auto-close"
```
## 回滾
```bash
env -u CLOUDFLARE_API_TOKEN $W rollback 9b488847-27b1-42d9-9dd3-344283ec0a90 --name skyfun-admin-points --message "rollback monthly auto-close"
```
（9b488847… = 目前正式版，2026-12-02。排程沒動，回滾不用還原 cron。已寫入 `admin_perf_month_result` 的列由 DB 管理，不受回滾影響；要清可用 `delete from admin_perf_month_result where source='worker-cron' and perf_month='YYYY-MM'`。）

## 驗證
- 下一個 29 日（2026-12-29）台北 08:30 之後：`wrangler kv key get admin-points-monthly:status --namespace-id c84bec5d1d694127ac416d745271f78e --remote --text`，看 `state`／`written`／`skipped`／`gaps`。
- 09:00 之後看 `admin_hire_notify_log`（kind=miss_target）與 DB 回傳的 warnings。
- 提早驗證（不用等 29 日）：因為沒有手動觸發路由，可用 `real/compare-nov.mjs` 這種「唯讀 KV＋假寫入」的本機 dry-run；要真的寫入需再要一次同意。
