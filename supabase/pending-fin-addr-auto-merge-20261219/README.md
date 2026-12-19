# 財會專區：同地址自動合併與補新增類別（2026-12-19，未套用）

> 共用資料庫（測試站與正式站共用），**需為倢明確說「套用」才可執行**。
> 本套件由工具箱小幫手撰寫（Claude Code 額度用完）。

## 為何需要這包 SQL
線上 `public.fin_report_submit` 目前仍留有先前的 `ADDR_OPEN`／`GROUP_LOCKED` 阻擋：
- 同標準化地址只要有任何未結案案件，無 `groupId` 就會直接回 `ADDR_OPEN` 擋住，連**不同案件類型**也送不出去；
- 有 `groupId` 時，只要原案件進入 `processing`（處理中）也會回 `GROUP_LOCKED` 擋住。

## 改動規則（只改 `fin_report_submit` 的同地址防呆段落）
1. **允許同地址送不同類別：** 同標準化地址已有未結案案件（待處理／已補件／處理中／已退回）時，送**不同案件類型**（或同類型不同細項）一律放行，財會後台自動合併顯示。
2. **仍防同地址同類別重複誤送：** 若同地址已有**相同案件類型且相同細項**的未結案案件，回 `code: 'ADDR_DUP_TYPE'` 提示避免重複送件。
3. **已結案解除規則：** 舊案件為 `closed` 時不納入防呆，同地址即使同類別也可重新開新件。
4. **例外維持不變：** `商辦部`、`領據照會完成`、無地址、舊補件（`originSerial`）不擋。
5. `create or replace` 保留既有 ACL；其餘欄位與核對／推播邏輯逐字不動。

## 檔案
- `apply.sql`：單一交易、可重複執行，結尾 `notify pgrst, 'reload schema'`。
- `rollback.sql`：`fin_report_submit` 逐字還原為 2026-12-19 套用前線上版本。
- `test-pglite.mjs`：PGlite 測試（需同目錄 `live-fns-snapshot.json`，不入 git）。
