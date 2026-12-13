# 待套用：業務週會小考公開成績板「處所」欄（2026-12-13）

**已套用。** 2026-12-14 00:46（台北時間），經處長確認（12/14 00:43「套用上正式版」）後，以 Supabase SQL（execute_sql，非 migration）執行 `apply.sql`，套用到共用 Supabase（project xpbownhiedurytlyqszu）：`create or replace` `course_exam_overview`，`items` 多回傳 `team`（處所）。驗證：函式定義含 `team`，仍為 `security definer`／`search_path=public`，權限（ACL）不變；`overview` 回傳的 `items` 含 `team` 欄位（active 帳號 305 個中 293 個有處所）。回滾見 rollback.sql。

（以下為套用前的原始說明）

> **狀態：尚未套用。** 要等處長說「套用」才執行 `apply.sql`。

## 用途

處長要在業務週會小考的公開成績板（`docs/weekly-meeting/video.html`〔wkcancel1208〕、
`docs/weekly-meeting/exam-1130.html`〔wkmeet1130〕）「姓名」右邊加一欄「處所」。

處所 = 工具箱帳號 `toolbox_accounts.team`（例：高二處、嘉一處、租賃管理部）。
目前 RPC `course_exam_overview` 的 `items` 沒有處所，所以：

- `apply.sql`：`create or replace function public.course_exam_overview(p_token text)`，
  與線上定義完全相同，只在 `items` 的 select 加一行
  `trim(coalesce(acc.team, '')) as team,`。
  `group by` 已含 `acc.id`（主鍵），不必改。`security definer`、`search_path`、權限都不變
  （create or replace 會保留既有 grant 與擁有者）。
- `rollback.sql`：把套用前的線上定義原樣 create or replace 回去。

## 前端行為

- 套用前：RPC 沒有 `team`，成績板「處所」一律顯示「—」，其餘欄位照舊。
- 套用後：顯示該帳號的 `team`（trim 後空白仍顯示「—」）。
- 前端已在 `js/course-exam.js` 的 `boardOf()` 帶出 `team`，兩頁 `boardHtml()` 加欄，不需再改前端。
- 行政周會（`js/admin-meeting.js`）不受影響：它沒有用到這個欄位，多一個 key 不影響。

## 驗證查詢（套用後）

```sql
-- 1) 函式定義已含 team，且仍是 security definer / search_path=public
select prosecdef, proconfig,
       pg_get_functiondef(p.oid) like '%as team,%' as has_team
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'course_exam_overview';

-- 2) 權限未變（與套用前相同）
select proacl from pg_proc where proname = 'course_exam_overview';

-- 3) 實際資料：wkcancel1208 考生與處所（直接查表，不需 token）
select coalesce(nullif(acc.name, ''), acc.username) as name,
       trim(coalesce(acc.team, '')) as team, count(*) as attempts
from public.course_exam_attempts a
join public.toolbox_accounts acc on acc.id = a.user_id
where a.status <> 'in_progress' and a.course in ('wkcancel1208', 'wkmeet1130')
group by acc.id, acc.name, acc.username, acc.team, a.course
order by a.course, name;
```

前端驗證：登入後開兩頁的成績板，「姓名」右邊的「處所」應出現各人的處所。

## 還原

執行 `rollback.sql`，前端會自動回到處所顯示「—」，不需改前端。
