-- T-245 回復（rollback）：移除 subsidy_fix_status.completed_at／completed_by
-- 目標：D1 subsidy_mail_db（SUBSIDY_DB）；須核准後才執行
-- 影響：
--   * 只刪這兩欄，其餘欄位、subsidy_fix_status_history 不受影響（歷史仍可再次回填）。
--   * 已記錄的行政完成時間／完成人會遺失；之後若再套用 migration-t245.sql，
--     只能由歷史表回填（回填值＝最近一次進入 done 的歷史時間）。
--   * 新版 Worker 偵測到欄位不存在會自動退回舊 SQL／舊回應格式（不會 500）；
--     前端對 done 案件改顯示 updated_at 並加註「（依最後更新）」。
-- SQLite ≥ 3.35 支援 DROP COLUMN（D1 支援）。兩欄無索引、無約束，可直接刪除。
ALTER TABLE subsidy_fix_status DROP COLUMN completed_by;
ALTER TABLE subsidy_fix_status DROP COLUMN completed_at;
