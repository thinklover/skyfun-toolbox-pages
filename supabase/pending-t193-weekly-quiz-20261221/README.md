# T-193｜115/12/21 行政週會小考（30 題）＋業務「實價登錄錯誤樣態測驗」（20 題）

- **狀態：待為倢核准，尚未套用。** 測試站與正式站共用 Supabase；本資料夾的 SQL 都沒有執行過。
- 套用前：
  - 正式站：行政週會「線上小考」與業務測驗按「開始考試」會顯示伺服器訊息「這個課程還沒有考試題目」。
  - 測試站（`skyfun-toolbox-preview.pages.dev`、`localhost`）：自動切換「測試站預覽模式，成績不列入正式紀錄」，可完整試考（同一份題目；業務測驗未通過只顯示分數與答錯題號，滿分通過後才顯示逐題解析並鎖定；紀錄只存在瀏覽器 localStorage）。
- 套用後：兩站都走 `course_exam_start／course_exam_submit` 伺服器評分；測試站預覽模式自動停用（伺服器已有題目）。

## 檔案

| 檔案 | 用途 |
|---|---|
| `apply.sql` | ① `course_exam_keys` 新增可為空欄位 `explanation`；② 寫入 `meetadm1221`（a01–a10＋r01–r20，30 筆）與 `lvrerr1221`（r01–r20，20 筆，直接從 meetadm1221 複製）答案與解析；③ 新函式 `course_exam_review(p_token, p_attempt_id)`。可重複執行。 |
| `rollback.sql` | 刪除上述兩課程答案、`course_exam_review`；`explanation` 欄位若沒有其他課程使用才移除。作答紀錄預設保留（檔尾有選擇性 delete）。 |
| `answer-key.md` | 30 題答案與解析對照（審查用）。 |
| `test-pglite.mjs` | PGlite 本機測試 apply／rollback（不連 Supabase）：`node supabase/pending-t193-weekly-quiz-20261221/test-pglite.mjs` |
| `slides-src/` | 115/12/21 週會簡報圖產生程式（純 Node，用 repo 內 `fonts/NotoSansCJKtc-Regular.otf`）：`node supabase/pending-t193-weekly-quiz-20261221/slides-src/render-slides.mjs` → `assets/meetings/1151221/01.jpg`～`05.jpg` |

`supabase/` 不會被匯出部署（`scripts/export-preview-deploy.sh`、`functions/_middleware.js` 都排除／404）。

## 為什麼沿用 course_exam_*（不開新表）

- 權限：`course_exam_*` 只要求有效登入（`admin_qa_user_id`），業務、主管、管理員都能考，不會縮小業務專區原本的使用者。
- 30 題：`course_exam_start` 限時＝題數 × 1 分鐘（30 分鐘），`course_exam_submit` 為 `passed = (correct = total)`（100 分才通過），`course_exam_overview` 成績板、`course_exam_progress` 作答紀錄都依題數計算；12/14 的 meetadm1208 已是 30 題，不需改函式。
- 唯一缺口是「通過後看逐題解析」：現行 `course_exam_submit` 刻意只回傳對錯（讓重考有意義）。最小方案是新增 `course_exam_review`，**只開放白名單課程 `lvrerr1221`**、本人、已交卷、**滿分通過**、未刪除的考卷才回傳正解與解析；未通過只回分數、不回傳 items。行政週會小考維持原本「只標對錯＋回看簡報頁」。
- 為倢 2026-12-21 拍板：
  1. **通過後才看解析**：未達 20/20 前，結果畫面與 RPC 都不顯示、不回傳正確答案與解析。
  2. **滿分通過即完成**：沿用 `course_exam_start` 對已通過者回「已經滿分通過」；通過後可看該次滿分考卷的解析，不可再考或覆蓋成績。
  3. 業務的考試紀錄會出現在 `course_exam_overview`（所有登入者可讀的成績彙總，含姓名與最高分），與執行要點考試的公開成績板性質相同；業務測驗頁本身不顯示成績板。行政週會成績後台只列 `meet*` 課程，不會混入。

## 前端對應

- 題庫：`js/admin-weekly-quiz-1221-data.js`（不含答案；`lvrerr1221.questions` 與 `meetadm1221.questions` 的第 11～30 題是同一批物件）。
- 週會：`js/admin-meeting.js` MEETINGS 新增 `1151221`（course `meetadm1221`，簡報 5 張）。
- 業務專區：`index.html` 新增卡片「實價登錄錯誤樣態測驗」與頁面 `page-business-lvr-exam`，`js/biz-lvr-exam.js` 掛 CourseExam。
- 通過後逐題解析：`js/course-exam.js` 對 `review: true` 且 `reviewAfterPass: true` 的課程（只有 lvrerr1221）在滿分通過後才呼叫 `course_exam_review`；函式未套用時顯示「逐題解析功能尚未開通」，不影響計分。
- 測試站預覽：`js/weekly-quiz-preview.js`；答案檔 `js/admin-weekly-quiz-1221-preview-keys.js` 不在 index.html 載入，只有預覽模式交卷時動態載入，檔案本身也會再檢查主機名稱。**建議正式上線（apply.sql 套用）後，把此答案檔從正式站部署排除或刪除。**

## 套用後驗證（唯讀）

```sql
select course, count(*) from public.course_exam_keys where course in ('meetadm1221', 'lvrerr1221') group by course;  -- 30、20
```
