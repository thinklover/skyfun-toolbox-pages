# 業務主管專區：執行要點考試（196 題全考、補考到過）（待核准）

前台已先上測試站。這份 SQL **還沒套用**；等處長說「套用」再跑 `apply.sql`。

## 做了什麼

照租管師專區「執行要點考試」（`supabase/rentmgr-guide-exam.sql`）複製一份給業務主管專區，題庫共用 `guide_exam_keys`（與行政、租管同一份，答案只在資料庫，不下發前台）。

- 新增資料表 `public.bizsup_guide_exam_attempts`（考試紀錄；RLS 開啟，不開放 anon／authenticated 直接讀寫）。
- 新增函式 `bizsup_guide_exam_start`、`bizsup_guide_exam_submit`、`bizsup_guide_exam_progress`、`bizsup_guide_exam_board`。
- 不改既有資料表與函式；行政、業務、租管三套考試的成績互相獨立。

## 規則

- 一次考完題庫全部題目（目前 196 題），限時 `max(題數, 60)` 分鐘。
- 全部答對才算通過；沒過就用同一組題目補考，一直補考到滿分為止；已通過就不再出題。
- 前台成績板公開姓名與成績（登入後可看，不含作答內容與正解）。

## 套用前請確認

- `guide_exam_keys` 已匯入 196 題（`guide-exam.sql`）。
- 這份函式與租管版一樣，只檢查「已登入」；進入考試頁的權限由前台 `showPage` 擋（儲備處經理以上才進得去業務主管專區）。若要連 API 也只限主管，需再加職稱判斷，請告知。

## 回滾

跑 `rollback.sql`。注意會刪除 `bizsup_guide_exam_attempts`，套用後若已有人考過，請先匯出成績再回滾。
