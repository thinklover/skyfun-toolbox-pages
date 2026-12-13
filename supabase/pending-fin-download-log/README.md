# 財會前台一鍵下載紀錄（待套用）

## 做什麼
- 新增表 `fin_report_downloads`：記錄誰、何時下載哪一筆財會回報。
- 新增 RPC `fin_report_log_download(p_token, p_id)`：僅 `fin_report_is_finance` 可寫。

## 套用方式
在 Supabase SQL Editor 執行 `apply.sql`。回滾執行 `rollback.sql`。

## 注意
- 前台在 ZIP 下載成功後才呼叫；RPC 失敗不擋檔案下載。
- **未套用前**前台下載仍可用（rpc 失敗會略過）。
- 第一版不做稽核報表頁，只寫入。
