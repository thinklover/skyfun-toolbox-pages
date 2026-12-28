# T-238｜115/12/28 行政週會小考（meetadm1228，30 題）

- **狀態：待為倢核准，尚未套用。** 測試站與正式站共用 Supabase；本資料夾的 SQL 都沒有執行過。
- 寫入範圍：**只有 `public.course_exam_keys` 寫入 `course = 'meetadm1228'` 共 30 筆（q01–q30：answer＋explanation；q01–q20 行政管理部公告／查錯獎懲／押金返還，q21–q30 實價登錄解約說明）**。
  不更動其他課程（含 12/21 的 `meetadm1221`、業務／租管師專區的 `lvrerr1221`），不新增或修改任何 RPC／函式。
- 套用前：
  - 正式站：行政週會「線上小考」按「開始考試」會顯示伺服器訊息「這個課程還沒有考試題目」。
  - 測試站（`skyfun-toolbox-preview.pages.dev`、`localhost`）：自動切換「測試站預覽模式，成績不列入正式紀錄」，可完整試考（紀錄只存在瀏覽器 localStorage）。
- 套用後：兩站都走 `course_exam_start／course_exam_submit` 伺服器評分（30 題 → 限時 30 分鐘，全部答對 100 分才通過）；測試站預覽模式自動停用。

## 檔案

| 檔案 | 用途 |
|---|---|
| `apply.sql` | `explanation` 欄位 `add column if not exists`（T-193 已建，保險用）→ 刪除再寫入 `meetadm1228` 30 筆答案與解析。可重複執行（冪等）。 |
| `rollback.sql` | 只刪除 `course = 'meetadm1228'` 的 `course_exam_keys`。作答紀錄預設保留（檔尾有選擇性 delete）。不移除 `explanation` 欄位（其他課程仍在用）。 |
| `answer-key.md` | 30 題答案與解析對照（審查用）。 |
| `test-pglite.mjs` | PGlite 本機測試 apply／rollback（不連 Supabase）：`node supabase/pending-t238-weekly-quiz-20261228/test-pglite.mjs` |

`supabase/` 不會被匯出部署。

## 前端對應

- 簡報：`assets/meetings/1151228/01.jpg`～`19.jpg`（合併簡報 19 張：第 1～7 張＝行政管理部公告、第 8～19 張＝地政司解約 SOP；原 6 張舊頁已移除）。
- 週會：`js/admin-meeting.js` MEETINGS 最前面新增 `1151228`（course `meetadm1228`，簡報 19 張，`slideVer` `20261228-t238-v2`）；`index.html` 更新 `admin-meeting.js?v=20261228-t238-v2`。
- 題庫：`js/admin-weekly-quiz-1228-data.js`（30 題，不含答案與解析；`durationMin: 30`），`index.html` 在 1221 題庫下方載入（`?v=20261228-t238-v2`）。
- 成績後台：`admin/admin-meeting-exam-dashboard.html` 的 `COURSES` 最前面新增 `meetadm1228`。
- 應閱名單：沿用「行政人力明細表」（`admin_points_staff`），`js/admin-weekly-meeting.js` 未更動。
- 測試站預覽答案檔 `admin-weekly-quiz-1228-preview-keys.js`：**不在正式版 repo**，放在 repo 外 `/workspace/t238-weekly-deploy/preview-only/`，只在測試站匯出部署時複製到 `js/`。檔案本身也會檢查主機名稱。

## 套用後驗證（唯讀）

```sql
select course, count(*) from public.course_exam_keys where course = 'meetadm1228' group by course;  -- 30
```
