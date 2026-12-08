# 業務週會小考：實登稽核・領款收據・管理費應收（20 題）— 待套用

- 課程代碼 `wkmeet1130`，題目 m01–m20（實價登錄稽核 7、領款收據 7、管理費應收 6）。
- 題目出處：1130 第 3～5 張、1123 第 6 張、1102 第 9 張、1005 第 26 張、0914 第 4～5 張；每題 `at` 欄寫明。
- 沿用既有 course_exam_keys／course_exam_attempts 與 course_exam_start／submit／overview 函式，**不改 schema**，只新增 20 筆答案鍵。
- 目前測試站：`docs/weekly-meeting/meeting-exam-1130-data.js` 為 `examLocal: true`（瀏覽器內批改、顯示解析，不寫成績板）。
- 處長說「套用」後：
  1. 於 Supabase 專案 `xpbownhiedurytlyqszu` 執行 `apply.sql`（共用資料庫，正式站同一專案）。
  2. 前端資料檔改 `examLocal: false`，並移除 `localAnswers` 與每題 `explain`（避免前端看得到答案），改走 CourseExam 伺服器評分與公開成績板。
- 撤銷：`rollback.sql`。
