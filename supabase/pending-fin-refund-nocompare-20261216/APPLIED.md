# 已套用

- 時間：2026-12-17 00:4x（台北時間）
- 授權：處長預先授權「好了之後包含財會專區全部上正式版並且套用」
- 套用者：工具箱小幫手（Supabase apply_migration，專案 xpbownhiedurytlyqszu）
- 順序：1. pending-fin-refund-nocompare-20261216 → 2. pending-t150-zone-access-20261217 → 3. pending-t149-feedback-line-20261217
- migration 名稱 fin_refund_nocompare_20261216。驗證：fin_report_submit 定義已含「房東/房客匯款錯誤更正申請」免公司比對。
- 套用前線上函式定義備份：/workspace/fin-huang-cards-20261215/prod-release-20261217/sql-backup-before-apply.sql（另本資料夾 rollback.sql 與線上一致，已比對無漂移）
- 回滾：執行本資料夾 rollback.sql
- 未套用 lockdown-legacy-secret.sql
