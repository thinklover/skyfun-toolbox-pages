# 財會前台改版設計（2026-12-13）

## 目標
財會帳號進「財會專區」時：只處理案件（通過／退件／下載），不填單；清單外觀接近後台＋ Master UI；一鍵下載寫入下載人與時間。

## 誰受影響
- **財會介面**（`isFinanceDash()`／財務部或指定名單）：隱藏下方七項填單；儀表板改搜尋＋狀態／分類膠囊＋可點擊展開的案件卡。
- **行政／一般填單人**（非財會介面）：填單流程與現況相同；案件卡互動可一併改成「點卡片展開、按鈕靠右」（不破壞填單）。

## 行為

### 1. 財會隱藏填單
- `#fin-form`、七項 `fin-issue-card`、導覽說明中與「請填單」相關區塊，在財會介面 `hidden`。
- 仍顯示：返回、標題、案件儀表板（搜尋／狀態／列表）。
- 邱奕棋／簡為倢切換「行政」時：恢復填單；切回「財會」再隱藏。

### 2. 點擊卡片展開明細
- 拿掉「案件明細」按鈕。
- 點卡片主體（標題／摘要區）切換展開／收合；展開區仍用現有 `renderCasePayloadHtml`。
- 卡片上的操作鈕（下載／通過／退件等）`stopPropagation`，避免誤觸展開。

### 3. 按鈕靠右
- 一鍵下載、退回待處理、通過、退件等排在卡片右側（或標題列右側）；退件原因／通過備註展開後仍在卡片下方。

### 4. 一鍵下載記帳（資料庫）
- 新表 `fin_report_downloads`：`id`, `report_id`, `user_id`, `user_name`, `downloaded_at`（台北語意用 `timestamptz`）。
- RPC `fin_report_log_download(p_token, p_id)`：僅 `fin_report_is_finance`（或與現前台一鍵下載相同權限）可寫；回傳 `{ok, at, userName}`。
- 前台 `zipFinanceCase` 成功觸發下載後呼叫 RPC；失敗只提示、不擋檔案已下載。
- SQL 放 `supabase/pending-fin-download-log/`（apply／rollback／README）；**未說套用前不上線依賴此 RPC**（可先 try／catch，未套用時下載仍可用）。

### 5. 外觀大改（財會介面為主）
對齊後台篩選列＋ Master UI 乾淨儀表板：
- 頂部：搜尋框＋狀態膠囊（全部／待處理／處理中／已結案／已退回，含件數）。
- 次列：七項分類膠囊（可選；與後台「分類」相同語意）。
- 清單：白底圓角卡、細邊框、少陰影；左側時間＋狀態 pill；標題；右側操作鈕群。
- 不引入 Master CSS／npm；用既有 `css/fin-report.css` 加財會專用區塊（`#page-finance.is-fin-dash`）。

## 不做
- 不改後台 `admin/fin-report-dashboard.html` 功能（僅當視覺參考）。
- 不改 Worker；不猜 KPI 數字。
- 不把下載紀錄做成完整稽核報表頁（第一版只寫入；後台列表可後續再做）。
- 不引入 React／打包工具。

## 檔案
- `js/fin-report.js`、`css/fin-report.css`、`index.html`（快取字串、必要 class）
- `supabase/pending-fin-download-log/*`

## 風險
- 財會隱藏填單後，若有人用財會帳號要代填，需切「行政」或用有填單權限的帳號。
- 大改 CSS 可能影響行政介面卡片；用 `#page-finance.is-fin-dash` 限定財會樣式。
