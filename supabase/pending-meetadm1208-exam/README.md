# 行政週會小考：實登稽核・領款收據・管理費應收（20 題）— 待套用（尚未套用）

**已套用。** 2026-12-14 00:46（台北時間），經處長確認（12/14 00:43「套用上正式版」）後，以 Supabase SQL（execute_sql，非 migration）執行 `apply.sql`，套用到共用 Supabase（project xpbownhiedurytlyqszu）。`course_exam_keys` 已寫入 `meetadm1208` 共 20 筆。驗證：以測試帳號 session 在交易內跑 `course_exam_start`／`submit`（最後 rollback，無殘留）—全對 20/20 通過、全錯 0/20 未通過。撤銷見 rollback.sql。

（以下為套用前的原始說明）

- **狀態：未套用**。等處長說「套用」才執行，未經同意不要跑。
- 課程代碼 `meetadm1208`（行政周會 › 115/12/14 行政周會；處長 12/13 23:48「幫我合併在12/14」，原獨立項目「115/12/08 行政週會小考」已併入 12/14，課程代碼不變），題目 m01–m20（實價登錄稽核 7、領款收據 7、管理費應收 6）。
- 由業務周會小考 `wkmeet1130` 複製（處長 12/13「幫我加一份放在行政周會 要改一下名子」）：題目、選項、順序不變；答案與 `wkmeet1130` 完全相同，也與 `docs/weekly-meeting/meeting-exam-1130-data.js` 的 `localAnswers` 一致。
- 成績與業務版分開記錄（不同 course），會出現在 `admin/admin-meeting-exam-dashboard.html`（行政周會考試成績後台）。
- 沿用既有 `course_exam_keys`／`course_exam_attempts` 與 `course_exam_start`／`submit`／`overview`／`admin_list`，**不改 schema**，只新增 20 筆答案鍵。
- 前端：題庫在 `js/admin-meeting-exam-data.js`（`COURSE_EXAM["meetadm1208"]`，伺服器評分，不含答案）；項目在 `js/admin-meeting.js` 的 MEETINGS（id `1151214`，`course: 'meetadm1208'`；原 id `admquiz1208` 已移除）。12/14 項目的「📝 線上小考（20 題）」「🏆 公開成績」分頁就是這份小考；出題簡報連結放在「週會簡報」分頁下方摺疊區「📑 小考重點・出題簡報（8）」。
- 套用前按「開始考試」會顯示「這個課程還沒有考試題目」（伺服器回傳的錯誤訊息），畫面不會壞。
- 處長說「套用」後：於共用 Supabase 專案執行 `apply.sql`（測試站與正式站共用此專案）。
- 撤銷：`rollback.sql`。
