# 行政週會小考：財會錯誤樣態（30 題）— 待套用（尚未套用）

**已套用。** 2026-12-14 00:46（台北時間），經處長確認（12/14 00:43「套用上正式版」）後，以 Supabase SQL（execute_sql，非 migration）執行 `apply.sql`，套用到共用 Supabase（project xpbownhiedurytlyqszu）。`course_exam_keys` 已寫入 `meetadm1214fin` 共 30 筆，答案與 e7b5b31 的題庫一致（30/30 比對相符）。驗證：以測試帳號 session 在交易內跑 `course_exam_start`／`submit`（最後 rollback，無殘留）—全對 30/30 通過、全錯 0/30 未通過。撤銷見 rollback.sql。

（以下為套用前的原始說明）

- **狀態：未套用**。等處長說「套用」才執行，未經同意不要跑。
- 來源：處長 12/13 23:55「幫我多加財會錯誤樣態共30題 然後要給我PDF」。
- 課程代碼 `meetadm1214fin`（行政周會 › 115/12/14 行政周會｜財會錯誤樣態小考（30 題）），題目 f01–f30：類別選錯與重複送件 9、附件與必檢附資料 7、押金類型與領款收據 3、解約退押文件與金額 8、其他流程與規則 3。
- 出自財會專區實際退件原因（12/08–12/11 案件，已去識別化）與工具箱財會表單規則；選項 id 依顯示順序 "1".."4"，答案即正確選項的 id。
- 成績與 `meetadm1208`（12/14 實登稽核・領款收據・管理費應收 20 題）分開記錄（不同 course），會出現在 `admin/admin-meeting-exam-dashboard.html`（行政周會考試成績後台）。
- 沿用既有 `course_exam_keys`／`course_exam_attempts` 與 `course_exam_start`／`submit`／`overview`／`admin_list`，**不改 schema**，只新增 30 筆答案鍵。
- 前端：題庫在 `js/admin-meeting-exam-data.js`（`COURSE_EXAM["meetadm1214fin"]`，伺服器評分，不含答案、解析與出處）；項目在 `js/admin-meeting.js` 的 MEETINGS（id `1151214fin`，`course: 'meetadm1214fin'`，排在 12/14 原項目 `1151214` 之後）。只有「📑 簡報重點」分頁（沒有簡報圖）、「📝 線上小考（30 題）」「🏆 公開成績」。
- 套用前按「開始考試」會顯示「這個課程還沒有考試題目」（伺服器回傳的錯誤訊息），畫面不會壞。
- 處長說「套用」後：於共用 Supabase 專案執行 `apply.sql`（測試站與正式站共用此專案）。
- 撤銷：`rollback.sql`。
