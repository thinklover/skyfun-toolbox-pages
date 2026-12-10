# 小考後台：刪除作答紀錄（pending，尚未套用）

> **狀態：未套用。** 等處長說「套用」才執行 `apply.sql`。

## 用途

處長 12/10 15:23：「後台要給我，可以刪除資料的按鈕」。

小考後台 `admin/quiz-dashboard.html` 的「成績」表格每一列（及展開的「每次作答」）加「刪除」按鈕，
可刪除單次作答或某人全部作答。刪除屬寫入動作，必須輸入**修改密碼**。

## 內容

| 物件 | 說明 |
| --- | --- |
| `public.quiz_attempt_deleted_log` | 新表。被刪作答的完整備份：`log_id`、`deleted_at`、`attempt`（`to_jsonb(被刪列)`）、`renumbered`（`[{id, old_no, new_no}]`）、`restored_at`（rollback 寫回時標記）。RLS 開啟、不加 policy，anon／authenticated 全部 revoke。 |
| `public.quiz_admin_delete_attempt(p_secret text, p_attempt_id bigint) returns json` | 新函式，SECURITY DEFINER、`search_path=public`，anon／authenticated 可執行（比照 `quiz_admin_overview`）。 |
| `public.quiz_admin_overview` | 只在 `history` 每筆加 `id`（`a.id`）、`people` 加 `"firstAttemptId"`（`f.id`），其餘一字不改（原版見 `orig-defs/quiz_admin_overview.sql`）。`create or replace` 保留原權限。 |

### quiz_admin_delete_attempt

1. 第一件事：`toolbox_check_admin_edit(p_secret)`，失敗回 `{"ok":false,"error":"密碼錯誤"}`。
   只接受**修改密碼**（與帳號管理密碼），**不接受一般後台密碼**，做法比照 `fin_report_admin_delete`。
2. `p_attempt_id` 為 null 或不存在 → `{"ok":false,"error":"找不到這筆作答紀錄"}`。
3. 取得與 `quiz_submit` 相同的 advisory lock（`hashtextextended(quiz_id||'|'||person_key, 0)`），重讀並鎖列。
4. 備份到 `quiz_attempt_deleted_log`，只刪這一筆。
5. **重新編號**：同 `quiz_id + person_key` 中 `attempt_no` 比被刪那筆大的，依序往前遞補 1，保持 1..n 連續。
   刪掉第一次時，第二次變成新的第一次，該同仁不會從總表消失（`quiz_admin_overview` 以 `attempt_no = 1` 為第一次）。
   因 UNIQUE (quiz_id, person_key, attempt_no) 逐列檢查，先整批 +1000000 再減回 1000001，避免中途撞號；CHECK `attempt_no > 0` 始終成立。
6. 回傳：
   ```json
   {"ok":true,
    "deleted":{"id":…, "quizId":"…", "name":"…", "office":"…", "attemptNo":1, "score":90, "submittedAt":"…"},
    "remainingAttempts": 1,
    "renumbered": 1}
   ```

## 前端

- `js/admin-edit-secret.js` 的 `WRITE_RPCS` 已加入 `quiz_admin_delete_attempt`：
  先用頁面原本的後台密碼送 → 資料庫回「密碼錯誤」→ 跳出「需要修改密碼」輸入框 → 換修改密碼重送（本分頁 sessionStorage 只問一次）。
- `admin/quiz-dashboard.html`：`<head>` 第一個 script 載入 `admin-edit-secret.js?v=20261210-quizdel1`；
  成績表新增「操作」欄。資料庫尚未套用時（RPC 404／PGRST202，或 history 沒有 id）按鈕會提示「資料庫尚未套用作答刪除功能」。

## 驗證方式（套用後）

1. 後台用一般後台密碼登入成績總表，按某列「刪除」→ 應跳出「需要修改密碼」輸入框。
2. 輸入錯的修改密碼 → 提示「修改密碼不正確」；取消 → 顯示「已取消刪除」。
3. 輸入正確修改密碼 → 刪除成功，總表／統計卡／各題答錯率立即更新。
4. 有重考的人刪掉第 1 次 → 原第 2 次變第 1 次，仍在總表上。
5. SQL 檢查（以 service role / SQL editor）：
   ```sql
   select log_id, deleted_at, attempt->>'name', attempt->>'attempt_no', renumbered from public.quiz_attempt_deleted_log order by log_id desc limit 20;
   -- 每人 attempt_no 應連續 1..n
   select quiz_id, person_key, count(*), max(attempt_no) from public.quiz_attempts group by 1,2 having count(*) <> max(attempt_no);
   ```
6. 用 anon key 直接呼叫 `quiz_admin_delete_attempt` 帶一般後台密碼 → 必須回 `密碼錯誤`。

## 套用

```
psql … -f supabase/pending-quiz-delete-attempt-20261210/apply.sql
```
（或貼到 Supabase SQL editor。整段包在 `begin; … commit;`，可重複執行。）
前端與 SQL 可分開上：前端先上時刪除按鈕會提示「資料庫尚未套用」，不影響其他功能。

## 回滾

```
psql … -f supabase/pending-quiz-delete-attempt-20261210/rollback.sql
```
1. 把 `quiz_attempt_deleted_log` 中 `restored_at is null` 的紀錄，由最後一次刪除往前，依序寫回 `quiz_attempts`
   （先把同人 `attempt_no >=` 原編號的往後挪 1，再以原 `id`、原 `attempt_no` 寫回，`overriding system value`），並標記 `restored_at`。
   場次已不存在的紀錄略過（raise notice）。
2. `drop function public.quiz_admin_delete_attempt(text, bigint)`。
3. `quiz_admin_overview` 還原成 `orig-defs/quiz_admin_overview.sql` 版本。

**`quiz_attempt_deleted_log` 不 drop**（保留備份）。確定不再需要時再手動 `drop table public.quiz_attempt_deleted_log;`。

## 注意事項

- **尚未套用**，等處長說「套用」。
- 刪除後畫面上無法復原；資料庫端仍可從 `quiz_attempt_deleted_log` 找回（rollback 或手動寫回）。
- 若寫回時該人在刪除後又有新的作答，rollback 會把新作答往後挪，被刪的那次回到原本次序。
- 不改 `quiz_submit`、不改前台作答頁。
