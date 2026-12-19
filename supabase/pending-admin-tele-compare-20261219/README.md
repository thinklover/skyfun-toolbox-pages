# 行政專區：電服案件比對 SQL 套件（待正式上線時套用）

- **檔案**：
  - `apply.sql`：建立 `public.tele_case_compare_records` 資料表、RLS 與 3 支 `SECURITY DEFINER` RPC（`tele_compare_list`、`tele_compare_upsert_batch`、`tele_compare_update_track`）。
  - `rollback.sql`：完整移除上述 RPC 與資料表。
  - `test-pglite.mjs`：本機 PGlite 沙盒驗證腳本（不連線任何遠端資料庫）。
- **重點設計**：
  - 重複匯入同筆 `dedup_key` 時，只更新公司系統最新比對結果，**保留既有「已修正／不算電服件」狀態與備註**，避免行政註記被洗掉。
  - 在正式套用前，前端會自動切換本機暫存模式，測試站立即可操作所有功能。
