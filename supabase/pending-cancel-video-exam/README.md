# 115/12/08 業務周會「解約系統操作教學影片」20 題小考答案 — 未套用（等處長說「套用」）

- 課程代碼 `wkcancel1208`，題目 v01–v20，每題單選、正解如 `apply.sql`。
- 套用後（寫入 `public.course_exam_keys`，共用 Supabase 專案 `xpbownhiedurytlyqszu`，測試站與正式站共用）才能啟用伺服器評分與公開成績板。
- 目前測試站是「本機批改」（`docs/weekly-meeting/video-exam-data.js` 的 `examLocal: true` ＋ `localAnswers`），成績不會寫入資料庫。
- 套用後的前端切換（另開一個 commit）：把 `video-exam-data.js` 的 `examLocal: true, localAnswers: {...}` 拿掉，頁面就會改走 CourseExam（`course_exam_start`／`course_exam_submit` 伺服器評分、公開成績板）。這條路徑已用模擬 RPC 在無頭 Chrome 驗證過畫面可正常載入。
- 撤銷：`rollback.sql`（只刪這個課程的答案鍵，不刪其他課程）。
- 這份 SQL 沒有建立任何新資料表或函式，只是 20 筆答案鍵插入。
