# 各地區 KPI 快照（租管師績效中心）

頁面讀的資料有兩份：

1. **Worker 每天自動重算**（`skyfun-mgr-report` 的 `/api/kpi-snapshot`，KV key `mgr-report:kpi:snapshot`）
2. **內建靜態檔** `data/mgr-kpi-snapshot.json`（手動重建，Worker 讀不到或算法版本不同時的備援）

頁面兩份都抓：算法說明（`defs`）一致時用較新的；不一致（Worker 還沒更新到最新算法）或 Worker 讀不到就用靜態檔。

## 算法的唯一來源是 `build.js`

- `build.js`：手動重建（jsdom 載入 `mgr-report/app.js`），輸出 `data/mgr-kpi-snapshot.json`。
- `gen-worker.js`：把 `build.js` 的計算段與 `app.js` 的修補自動產生成 Worker 用的
  `workers/skyfun-mgr-report/src/kpi-core.generated.js`、`kpi-engine.generated.js`（**請勿手改**）。
- **改了 `build.js`（例如再媒合算法）或 `mgr-report/app.js` 之後：**
  1. `node scripts/mgr-kpi-snapshot/gen-worker.js`（錨點對不到會直接報錯）
  2. 一起 commit 產生檔；`node scripts/mgr-kpi-snapshot/gen-worker.js --check` 可檢查是否同步
  3. 重新部署 Worker（Worker 要部署才會用新算法；部署前頁面會自動退回靜態檔）
- 等價驗證：同一份 KV 傾印，`build.js` 與 Worker 版輸出逐字相同（只差 generatedAt）。

## Worker 排程流程（不新增 cron，接在每天 08:00 起的 `*/2 0-15 * * *` 更新鏈）

`contracts → kpiFetch → kpiCompute → staff → renewals → arrears → match → done`

KPI 排在合約抓完之後（約 08:18～08:20 就有當天快照），不再等「續約明細」和「欠款」。KPI 不讀 KV 的續約明細：10 月（沒有續約清單、走管報引擎的月份）的續約明細由 `kpiFetch` 自己抓（約 600 列、2 頁）一併存進 `mgr-report:kpi:official` 的 `engine` 欄位；與全量續約明細版本逐字相同（已用傾印驗證）。

- `kpiFetch`：登入公司系統抓「續約清單」（業務支援管理部；2026-11 到當月＋2，每月 1 頁，約 10 次請求（含 10 月引擎月份 2 頁）、約 0.9 MB、間隔 1.5 秒）。只留 13 欄寫 KV `mgr-report:kpi:official`（不存姓名／電話／帳號）。403／429／5xx 立刻停止、當天不重試。
- `kpiCompute`：不連公司系統，讀 KV 重算（約 1～2 秒 CPU），寫 `mgr-report:kpi:snapshot`；失敗保留上一版。
- 狀態：`GET /api/mgr-report/status` 的 `kpi` 欄位（登入後）；手動重算：`POST /api/mgr-report/refresh {"scope":"kpi"}`（僅總經理室）。

## 已知限制

- 異常轉業者旗標（`official-abnormal.json`）Worker 沒有來源，快照的異常轉業件數為 0，頁面本來就用即時 `renew-kpi` 的 `noRenewTransfer` 覆蓋，數字不受影響。
- 快照只算 10 月起（頁面 10 月起才使用）；跨年（116 年）後需調整 `KPI_YEAR`／頁面的年份。
- 自訂起訖日需要 Worker 另開 API，尚未做。

## 續約明細減量抓法（`src/renew-fetch.js`）

原本每天全量抓約 3 萬筆續約明細（約 103 頁、約 52 分鐘、約 52 MB）。現在預設：

- 迄租月份下限 `113/01`（更舊的不抓、也從 KV 清掉），上限＝今年起第 3 年底。
- 每天只重抓「視窗」（當月前 3 個月～後 3 個月，約 3.8k 筆）＋「輪替月份」（每 7 天輪完所有月份，每天約 3.5k 筆），其餘沿用 KV 舊資料；以 id 去重合併。
- KV 沒有舊資料、或 `RENEW_MODE=full` 時整批全抓；`RENEW_MODE=legacy` 完全退回舊的全量抓法（緊急開關）。
- 安全：403／429／5xx 立刻停止、保留舊資料、當天不重試；任一範圍列數不等於系統回報總數就整批放棄；合併後少於舊資料 90% 也放棄。
- 可調（都有預設）：`RENEW_LE_FROM`、`RENEW_LE_TO`、`RENEW_WINDOW_BEFORE`、`RENEW_WINDOW_AFTER`、`RENEW_PAGES_PER_TICK`。
