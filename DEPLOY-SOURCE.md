# 星鴻工具箱測試站：單一部署來源

此目錄是測試站 `skyfun-toolbox-preview` 的單一 git 來源。之後測試版與正式版部署都由此出發，避免多個目錄同時整包覆蓋。

- 路徑：`/workspace/spotlog-integration`
- 本機分支：`preview/integration`（只在本機，尚未 push）
- 遠端：`origin` = `https://github.com/thinklover/skyfun-toolbox-pages.git`
- 基底：`preview/auto-spot-check`（`origin/main` + 自動化抽查兩筆 commit）再併入測試站現役內容
- 對齊的線上部署：`a25a90a2-b1c6-4ad8-af3e-755f4496668c`（2026-11-26 23:57 台北時間 UTC+8）
- 預覽網址：https://skyfun-toolbox-preview.pages.dev
- 該次部署專屬網址：https://a25a90a2.skyfun-toolbox-preview.pages.dev

請在本檔寫入後，用 `git log -1 --format='%H'` 核對最新 commit。本檔建立時的目標分支即 `preview/integration`。

## 規則

- 先上測試版；處長親口說「上正式版」才上正式站。
- 不要 push、不要 force-push、不要改 `main`，除非處長另外指示。
- 小組長抽查頁不要動。
- 不要印出、不要提交任何金鑰、密碼、`.env`、`.dev.vars`、`functions/_config.js`。
- 從公司系統抓流量的限制仍有效；本來源只做靜態／前端整併，不改 Worker。

## 內含功能（相對 `origin/main` 多出來或已對齊測試站的部分）

- 591 擴充 1.3.0（20261203：被動讀取 591 頁面上的刊登到期日回傳上架紀錄、上架紀錄可手動補到期日；後端待核准 SQL 在 supabase/pending-sf591-expiry）；1.2.9（20261203：建築完工時間；1.2.8：只有工具箱開的分頁才帶入，完成後清待辦；1.2.7：文字框穩定填入修樓層必填；1.2.6：產權登記／委託書／服務費／預設名片／照片自動上傳／出租樓層；1.2.5 修辦公-公寓）：`js/sf591-listing.js`（按鈕「在我的瀏覽器開 591 上架」）、`extensions/sf591-fill.zip`、`admin/sf591-listing-dashboard.html`。`index.html` 已接上擴充安裝說明與 `?v=20261203-exp130`。
- 行政績效中心「自動化抽查」頁：`js/spot-audit-log.js`、`css/spot-audit-log.css`、`data/spot-audit-log-demo.json`、`docs/spot-audit-log-api.md`；`index.html` 引用版本 `20261126-spotday`；`js/admin-points.js` 頁籤（小組長抽查頁籤保留、未改邏輯）。含日期篩選與近 14 天每日進度。
- Pages Functions（文件 session）：`functions/_lib.js`、`functions/_middleware.js`、`functions/api/docs-session.js`、`js/docs-session.js`、`404.html`。
- 測試站已有、GitHub `main` 尚未包含的項目：解編儀表板「業務排行」、財報欄位（查帳類型、收現金、商牌、郵資等）。
- 其他靜態檔：`css/business-zone.20261110{,b,c}.css`、`docs/forms/公會案件意見退件考題_20題.pdf`。

## 與線上 a25a90a2 的差異（有意為之）

- 文字檔在 git 中用 LF；線上／`/workspace/spotlog-main-stage` 多數檔是 CRLF，內容相同。
- `js/meeting-scoreboard.js`、`css/meeting-scoreboard.css` 保留 `origin/main`（2026-11-18～11-23 的月份／年度對齊與獎金前五）。測試站當時的包是較舊版，若整包蓋回去會退步，故不採用。
- 本工作目錄含完整 repo（`workers/`、`supabase/`、`scripts/` 等）。這些不在線上測試站。部署請用下方匯出步驟，不要直接上傳整個 git 工作樹，以免把不該公開的 repo 檔送上 Pages。
- `functions/_config.js` 在本機有一份（與當時測試站部署目錄相同），已列入 `.gitignore`，不會進 commit。部署時必須帶上它，Pages Functions 才會與現況一致。
- `index.html` 有「安裝說明（繁中）」連到 `./extensions/sf591-fill/README.md`，線上目前是 404（測試站只放了 zip）。此來源同樣只放 zip，與線上一致。

`/workspace/spotlog-main-stage` 仍保留為 a25a90a2 當下的部署快照（非 git），請勿再當主要改檔目錄。

## 測試站部署指令（現在不要執行，等處長確認）

建議先匯出再部署，確保帶上本機 `functions/_config.js`，並排除 repo 專用目錄：

```bash
/workspace/spotlog-integration/scripts/export-preview-deploy.sh
env -u CLOUDFLARE_API_TOKEN wrangler pages deploy /workspace/spotlog-preview-export --project-name skyfun-toolbox-preview --branch main
```

請勿在匯出目錄或對話中印出金鑰檔內容。`env -u CLOUDFLARE_API_TOKEN` 是沿用既有作法，讓 wrangler 走本機 OAuth，而不是環境裡可能過期的 token。

若直接對本工作目錄執行 `wrangler pages deploy /workspace/spotlog-integration ...`，wrangler 可能因 `.gitignore` 而略過 `functions/_config.js`，文件 session 會壞掉，故不建議。

## 回滾方式

Cloudflare Pages 後台 → `skyfun-toolbox-preview` → Deployments → 選要回到的版本 → Rollback。

已知部署：

- 現役（591 1.2.4 + 自動化抽查含每日進度）：`a25a90a2-b1c6-4ad8-af3e-755f4496668c`
- 前一版（591 1.2.4，尚無自動化抽查頁）：`c9a13acc-5901-423d-8e3f-67afadd64f47`
- 更早自動化抽查（尚無每日進度，591 為 1.2.3，不建議退到這裡）：`1fe1e035-5d7e-4470-913c-9268693c66fa`

詳細見 `/workspace/抽查紀錄/rollback-main-preview.md`。

## 相關目錄（僅供對照，不要再從這些目錄部署）

- `/workspace/spotlog-main-stage`：a25a90a2 部署快照，不是 git repo
- `/workspace/spotlog-wt`：分支 `preview/auto-spot-check`（最新 js/css 可能尚未 commit）
- `/workspace/tingting-images/pkg-591-ext-124-20261126`：591 1.2.4 包
- `/workspace/591-ext/`：擴充原始碼 1.3.0（1.2.9 備份 `/workspace/591-ext-v1.2.9-backup`、1.2.8 備份 `/workspace/591-ext-v1.2.8-backup`、1.2.7 備份 `/workspace/591-ext-v1.2.7-backup`、1.2.6 備份 `/workspace/591-ext-v1.2.6-backup`、1.2.5 備份 `/workspace/591-ext-v1.2.5-backup`、1.2.4 備份 `/workspace/591-ext-v1.2.4-backup`）
- `/workspace/merge-final`：較舊的插件前端，缺自動化抽查
