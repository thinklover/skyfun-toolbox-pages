# 115/12/08 業務周會「解約系統操作教學影片」20 題小考答案 — 已套用（2026-12-08 10:44 台北時間，處長說「套用」）

- 課程代碼 `wkcancel1208`，題目 v01–v20。已於共用 Supabase 專案 `xpbownhiedurytlyqszu` 執行 `apply.sql`，寫入 `public.course_exam_keys`。
- 驗證（唯讀）：`select qid, answer ... where course='wkcancel1208'` 回傳 20 筆，與 apply.sql 完全相符；其他課程的答案鍵筆數未變。
- 前端：`docs/weekly-meeting/video-exam-data.js` 已拿掉 `examLocal`／`localAnswers`，改走 CourseExam 伺服器評分與公開成績板。
- 撤銷：`rollback.sql`（只刪這個課程的答案鍵，不刪其他課程）。
