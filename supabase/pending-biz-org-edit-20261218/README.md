# 業務主管專區：進得來的人都可以改「代理人」與「辦公室地點」（2026-12-18，未套用）

## 目的
處長 為倢：「業務主管專區的明細代理人跟辦公室要讓進得來的都可以改」。

行政人力名冊（`js/admin-org.js`）同一份資料畫在兩處：行政專區 `#admin-org`、業務主管專區下方 `#biz-admin-org`。
以前只有組織圖編輯者（邱奕棋、黃怡婷、簡為倢、李芷琳、侯思廷）能改，存檔走 `admin_org_user_save`。
這次讓「進得來業務主管專區」的人，在 `#biz-admin-org` 點人員那一列就能改**代理人**與**辦公室地點**，存檔走新函式 `admin_org_biz_save_proxy_office`。

## 權限規則
- **進得來業務主管專區**（與前端 `canEnterBizSupervisor()` 同一套）：
  - 全區開通名單：簡為倢、邱奕棋、黃怡婷、陳柏勳 → 可以。
  - 其他人：職稱不是「工讀生」，而且 team＝總經理室，或職稱為 儲備處經理／儲備營業處經理／營業處經理／營業區協理／區協理 → 可以。
- 原本的組織圖編輯者（`admin_org_editor`）也可以呼叫新函式。
- 新函式只接受「每列的 `deputy`、`officeLocation`」有差異；其他任何地方不同（標題、主管、組別、人數、順序、狀態、姓名、部別、到職日、營業處、其他鍵）一律拒絕：「只能修改代理人與辦公室地點」。
- 有改動的代理人／辦公室地點必須是文字（空值可），最多 40 字。
- 版本時間不同（別人先改過）會要求重新整理。
- 不寫離職紀錄、不同步人力明細（其他欄位不可能變）。
- 原編輯者在兩邊仍是全欄可改、走 `admin_org_user_save`，不受影響；行政專區非編輯者仍唯讀。

## 檔案
- `apply.sql`：新增 `admin_org_biz_supervisor(text)`（內部用，不開放前端呼叫）與 `admin_org_biz_save_proxy_office(text, jsonb, timestamptz)`（開放 anon／authenticated）。包在交易內，可重複執行；不改既有函式與資料表；結尾 `notify pgrst, 'reload schema'`。
- `rollback.sql`：只 drop 上面兩支函式。
- 前端：`js/admin-org.js`（`index.html` 版本參數 `?v=20261218-bizorg1`）；測試 `test/biz-org-edit-proxy-office.test.mjs`。

## 套用
1. Supabase 後台 → SQL Editor，貼上 `apply.sql` 全文執行。
2. 用業務主管專區一般成員登入，到業務主管專區下方行政人力名冊點一列，改辦公室地點並儲存；行政專區應同步顯示。
3. 未套用前，前端存檔會顯示「此功能的資料庫更新尚未套用，暫時無法儲存」，不會假裝成功。

## 回滾
SQL Editor 執行 `rollback.sql`。組織圖資料不受影響（已改的代理人／辦公室地點會保留）。

## 測試結果
- 前端（jsdom，node --test test/*.test.mjs）：102/102 全過，其中新增 test/biz-org-edit-proxy-office.test.mjs 8 項。
- 網頁內嵌 script 檢查：0 失敗。
- 資料庫（本機 PGlite 暫時資料庫，載入共用 DB 現行 admin_org_* 函式全文，不連共用 DB）：apply×2、權限與欄位比對案例、rollback×2、re-apply，共 32/32 通過；既有 admin_org_user_save／admin_org_editor 定義不變。
- 共用 Supabase 尚未套用。
