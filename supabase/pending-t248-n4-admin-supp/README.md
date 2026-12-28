# T-248 北四／北五處案件：侯思廷在處長層可「編輯／補件」＋補件節點新舊名稱都接受

> **狀態：待為倢核准，尚未套用。** 本目錄的 SQL 只存檔，沒有在任何資料庫（Supabase／D1）執行過。

## 原因
- 侯思廷在系統角色是 admin（行政管理部），但北四處／北五處案件會直接指派她為「修改人」，
  案件停在 `handler_level = 'manager'`（處長層），畫面顯示「待行政 侯思廷」。
- 現行 `public.biz_system_change_handler_patch` 只允許 `handler_level in ('admin','super')`，
  且 admin 角色只能補 admin 層 → 侯思廷無法補件；前端也因此不顯示「編輯／補件」按鈕。
- 該函式節點白名單只有舊名稱 `物件／安全檢核表／房客／合約`，畫面送出的是新名稱
  `物件資料／物件租金／安全檢核表／房客相關資料／契約書內容`，新案件補件時節點全被丟掉，
  回「請至少勾選一個需修改節點」。

為倢已拍板：「開放侯思廷在處長層補件（北四／北五處比照），並一併修新節點名稱存檔，先上測試版。」

## 改動（apply.sql）
以現行定義（`live-defs.sql`）為底稿 `CREATE OR REPLACE`，簽章、`SECURITY DEFINER`、
`search_path`、其他邏輯與訊息不變，只改：
1. **權限例外**：`handler_level = 'manager'` 且 `trim(coalesce(modifier_name,'')) = '侯思廷'`
   且登入者姓名 = `侯思廷` 且角色 = `admin` 時放行（兩道層級檢查都對此例外放行）。
   歷程標籤沿用「行政補件」。其他行政在 manager 層、侯思廷對別人的 manager 層案件、
   非 admin/super 角色仍一律擋。
2. **節點**：每個輸入節點經既有 `public.biz_system_change_normalize_node()` 正規化
   （物件→物件資料、物件資料（租金除外）→物件資料、房客→房客相關資料、合約→契約書內容），
   null 略過、去重，存正規化後的新名稱。舊名稱案件補件後會改存新名稱（與畫面一致）。
   正規化後為空仍回「請至少勾選一個需修改節點」。

前端同步：`js/biz-system-change.js` 新增 `canHouDirectorPatch(r)`，套用在列表按鈕與補件視窗權限檢查；
`index.html` 快取參數加 `-t248`。

## 套用方式（核准後由有權限者手動執行）
在 Supabase SQL Editor 貼上 `apply.sql` 全文執行（已用 `begin; … commit;` 包起來）。
依賴：`public.biz_system_change_normalize_node(text)` 需已存在（現行資料庫已有）。
`CREATE OR REPLACE` 保留既有 EXECUTE 權限，不需另外 grant。

## 撤銷方式
執行 `rollback.sql`：把函式完整還原為現行定義（逐字取自 `live-defs.sql`）。
前端撤銷：還原 `js/biz-system-change.js` 與 `index.html` 的快取參數。

## 本機驗證
`node --test test/`：前端權限矩陣（jsdom）、SQL 結構比對、pglite 記憶體資料庫行為測試
（現行 → apply → rollback）。皆在本機執行，不連網。
