# 115/11/30 行政週會小考答案 — 已套用（2026-11-29 23:40 UTC+8，為倢核准）

為倢核准「可以套用，行政週會考題正式記成績」。已於共用 Supabase 專案 `xpbownhiedurytlyqszu` 執行 `apply.sql`，寫入 `public.course_exam_keys`（course = `meet1151130`，10 題）。測試站與正式站共用此專案；答案只存在資料庫，前端題庫已拿掉本機答案。

測試站 115/11/30 行政週會小考改走既有 CourseExam（`course_exam_submit` 伺服器評分、公開成績板）。撤銷：`rollback.sql`（只刪這個課程的答案鍵，不刪其他課程）。

驗證（非破壞、未寫入 attempts）：10 筆答案與預期完全相符；模擬全部答對得 10 分、全部答錯得 0 分；`course_exam_attempts` 中此課程筆數為 0。
