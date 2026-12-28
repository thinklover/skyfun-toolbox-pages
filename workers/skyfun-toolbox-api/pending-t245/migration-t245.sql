-- T-245 三百億補件通知：記錄「行政完成時間」（正式上線用；本檔只準備、須核准後才執行）
-- 目標：D1 subsidy_mail_db（Worker skyfun-toolbox-api 綁定名 SUBSIDY_DB）
-- 內容：subsidy_fix_status 新增 completed_at（行政完成時間，ISO UTC 字串）、completed_by（完成人姓名）
--       並由 subsidy_fix_status_history 回填既有 done 案件的完成時間／完成人。
--
-- 注意：SQLite 的 ADD COLUMN 沒有 IF NOT EXISTS。
--   執行前先確認欄位不存在：PRAGMA table_info(subsidy_fix_status);
--   若已存在，重跑本檔會在第 1 句因 duplicate column 失敗（不會破壞資料），
--   此時只需執行下方「步驟 2」回填兩句（可重跑，只處理 completed_at IS NULL 的 done 列）。

-- 步驟 1：新增欄位（可為 NULL；NULL 代表未完成或歷史資料查無完成紀錄，前端以 updated_at fallback）
ALTER TABLE subsidy_fix_status ADD COLUMN completed_at TEXT;
ALTER TABLE subsidy_fix_status ADD COLUMN completed_by TEXT;

-- 步驟 2a：回填——取「最近一次進入 done」的歷史（to_status='done' 且 from_status 不是 done／為 NULL 的最後一筆）
UPDATE subsidy_fix_status
SET completed_at = (
      SELECT h.created_at FROM subsidy_fix_status_history h
      WHERE h.ns = subsidy_fix_status.ns AND h.case_key = subsidy_fix_status.case_key
        AND h.to_status = 'done' AND (h.from_status IS NULL OR h.from_status <> 'done')
      ORDER BY h.id DESC LIMIT 1),
    completed_by = (
      SELECT NULLIF(h.operator_name, '') FROM subsidy_fix_status_history h
      WHERE h.ns = subsidy_fix_status.ns AND h.case_key = subsidy_fix_status.case_key
        AND h.to_status = 'done' AND (h.from_status IS NULL OR h.from_status <> 'done')
      ORDER BY h.id DESC LIMIT 1)
WHERE status = 'done' AND completed_at IS NULL
  AND EXISTS (
      SELECT 1 FROM subsidy_fix_status_history h
      WHERE h.ns = subsidy_fix_status.ns AND h.case_key = subsidy_fix_status.case_key
        AND h.to_status = 'done' AND (h.from_status IS NULL OR h.from_status <> 'done'));

-- 步驟 2b：回填——仍為 NULL 且該案件歷史「最早一筆」就是 done 時，用最早一筆
UPDATE subsidy_fix_status
SET completed_at = (
      SELECT h.created_at FROM subsidy_fix_status_history h
      WHERE h.ns = subsidy_fix_status.ns AND h.case_key = subsidy_fix_status.case_key
      ORDER BY h.id ASC LIMIT 1),
    completed_by = (
      SELECT NULLIF(h.operator_name, '') FROM subsidy_fix_status_history h
      WHERE h.ns = subsidy_fix_status.ns AND h.case_key = subsidy_fix_status.case_key
      ORDER BY h.id ASC LIMIT 1)
WHERE status = 'done' AND completed_at IS NULL
  AND (SELECT h.to_status FROM subsidy_fix_status_history h
       WHERE h.ns = subsidy_fix_status.ns AND h.case_key = subsidy_fix_status.case_key
       ORDER BY h.id ASC LIMIT 1) = 'done';

-- 找不到歷史的 done 列維持 NULL（前端顯示 updated_at 並加註「（依最後更新）」）
