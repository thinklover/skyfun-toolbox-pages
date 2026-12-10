# 工具箱「意見回饋」（pending，尚未套用）

> **狀態：未套用。** 等處長說「套用」才執行 `apply.sql`。

## 用途

處長 12/10：「你可以幫我設計意見回饋嗎 讓使用者可以提出優化建議或BUG 然後要給我後台」。

- 前台：右下角原本的「💬 意見回饋」按鈕（原本連到 Google 表單）改為開啟站內表單，
  使用者可選「💡 優化建議／🐛 BUG 回報」、相關專區、填寫說明、附最多 4 張截圖（可 Ctrl+V 貼上）。
  已登入工具箱時自動帶入姓名與部門；未登入也可送出（可填姓名或匿名）。
- 後台：`admin/feedback-dashboard.html`，列表／統計／篩選、看截圖、改狀態、寫管理員備註、刪除。

## 物件清單

| 物件 | 說明 |
| --- | --- |
| Storage bucket `toolbox-feedback` | public、單檔 5MB、只收 `image/jpeg`／`image/png`／`image/webp`／`image/gif`。 |
| policy `toolbox_feedback_anon_insert` | `storage.objects` INSERT to anon, authenticated；`bucket_id='toolbox-feedback'` 且路徑必須是 `u/<uuid>/<uuid>.<ext>` 或 `anon/<uuid>.<ext>`。 |
| policy `toolbox_feedback_public_read` | `storage.objects` SELECT to public；只限上傳後 10 分鐘內（比照其他 bucket；公開網址顯示不受影響）。 |
| `public.toolbox_feedback` | 主表：`id`、`kind`（suggestion／bug）、`area`、`content`（1–5000 字）、`images`（`[{path,url}]`）、`user_id`（FK toolbox_accounts，on delete set null）、`reporter_name`、`department`、`page_url`、`user_agent`、`status`（open／in_progress／resolved／wontfix）、`admin_note`、`created_at`、`updated_at`、`resolved_at`。RLS 開啟、不建 policy，anon／authenticated 全部 revoke（含 sequence）。 |
| `public.toolbox_feedback_deleted_log` | 後台刪除前的完整備份：`log_id`、`deleted_at`、`feedback`（`to_jsonb(被刪列)`）、`note`。權限同上。 |
| `toolbox_feedback_prepare_upload(p_token, p_ext)` | 回 `{ok,path,publicUrl}`；登入者路徑 `u/<uid>/<uuid>.<ext>`，未登入 `anon/<uuid>.<ext>`；ext 只收 jpg/jpeg/png/webp/gif（jpeg→jpg）。 |
| `toolbox_feedback_submit(p_token, p_kind, p_area, p_content, p_images, p_reporter_name, p_page_url, p_user_agent)` | 送出。驗證類型、內容（trim 後 1–5000 字）、專區白名單（其他值→other）、附圖（陣列、≤4、url 必須＝自家 Storage 公開網址＋path、path 必須屬於自己：登入者 `u/<自己uid>/`、未登入 `anon/`）。任何一項失敗回 `{ok:false,error}` 且不寫入。登入者姓名／部門一律取自 `toolbox_accounts`（忽略前端傳的姓名）。防灌：同一帳號（匿名時同一 user_agent）10 分鐘內最多 10 筆、全站 10 分鐘最多 200 筆。內容只存純文字。 |
| `toolbox_feedback_admin_list(p_secret, p_limit)` | 後台列表＋統計（`stats` 為全表數字，`rows` 依時間新到舊、limit 1..2000）。 |
| `toolbox_feedback_admin_update(p_secret, p_id, p_status, p_admin_note)` | 改狀態／備註（null＝不改）；改成 resolved 時記 `resolved_at`，離開 resolved 時清空。 |
| `toolbox_feedback_admin_delete(p_secret, p_id)` | 先備份到 `toolbox_feedback_deleted_log` 再刪除。**Storage 內的截圖不會刪除。** |

5 支函式皆 `SECURITY DEFINER`、`search_path=public`，`revoke all from public` 後 `grant execute to anon, authenticated`。

## 權限設計

- 讀取（`admin_list`）：`toolbox_check_admin`（後台「查看密碼」；修改密碼也可），失敗回 `{"ok":false,"error":"後台密碼錯誤"}`。
- 寫入（`admin_update`、`admin_delete`）：第一件事 `toolbox_check_admin_edit`（「修改密碼」），失敗回 `{"ok":false,"error":"密碼錯誤"}`。
- 前端 `js/admin-edit-secret.js` 的 `WRITE_RPCS` 已加入 `toolbox_feedback_admin_update`、`toolbox_feedback_admin_delete`：
  後台先用登入的查看密碼送 → 被擋 → 跳出「需要修改密碼」輸入框 → 換修改密碼重送（同分頁只問一次）。
- 一般使用者無法讀到任何人的回饋（表全部 revoke，只能透過上述函式）。

## 前端

- `js/toolbox-feedback.js`、`css/toolbox-feedback.css`（`index.html` 只加這兩行引用，版本 `?v=20261210-fb1`）。
  - 接管既有 `#feedback-fab`（點擊不再開 Google 表單，改開站內視窗；外觀不變）；頁面沒有這顆按鈕時自動建立同外觀的 `.tbfb-fab`。
  - `window.SkyfunFeedback.open()／close()` 可供其他程式呼叫。
  - 後端尚未套用時（RPC 不存在）會顯示「意見回饋功能尚未啟用（後端更新中），請稍後再試」——**所以前端可以先上線，但上線前最好先套用本 SQL**，否則按鈕不再導向 Google 表單、使用者也送不出。
- 後台 `admin/feedback-dashboard.html`（noindex）。資料庫未套用時登入會顯示「資料庫尚未套用意見回饋功能（pending SQL 未套用）」。

## 套用後驗證

1. SQL editor：
   ```sql
   select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'toolbox-feedback';
   select polname from pg_policy where polname like 'toolbox_feedback_%';
   select has_table_privilege('anon', 'public.toolbox_feedback', 'select');   -- 必須 false
   select proname, prosecdef from pg_proc where proname like 'toolbox_feedback_%';   -- 5 支、皆 true
   ```
2. 工具箱登入後按右下「💬 意見回饋」→ 選 BUG、貼一張截圖、送出 → 顯示「已收到您的回饋（編號 #…）」。
3. 登出（或無痕視窗）送一筆匿名回饋 → 成功。
4. 開 `admin/feedback-dashboard.html` → 用後台密碼登入 → 看到 2 筆、截圖可開燈箱。
5. 改狀態為「已完成」＋備註 → 按儲存 → 跳出「需要修改密碼」→ 輸入修改密碼 → 「已儲存」。
6. 刪除一筆測試資料 → 確認框 → 刪除成功；SQL：`select * from public.toolbox_feedback_deleted_log order by log_id desc limit 5;` 有備份。
7. 用 anon key 直接呼叫 `toolbox_feedback_admin_delete` 帶查看密碼 → 必須回 `密碼錯誤`。

## Rollback

執行 `rollback.sql`（可重複執行）：drop 5 支函式、2 張表、2 個 policy；bucket 只在沒有任何物件時刪除。

- **會刪除全部意見回饋資料與刪除備份。** 需要保留請先匯出：
  `copy (select * from public.toolbox_feedback) to stdout with csv header;`（或在 Table editor 匯出 CSV）。
- bucket 內還有截圖時會 `raise notice` 並保留 bucket。手動清理：Supabase Dashboard → Storage → `toolbox-feedback` → 全選刪除
  （或用 service role 呼叫 Storage API 刪除），清空後再執行一次 `rollback.sql` 即會刪除 bucket。
  不要直接 `delete from storage.objects`（不會刪到實體檔案）。
- 前端需同時把 `index.html` 的兩行引用移除（`#feedback-fab` 會恢復開 Google 表單）、`js/admin-edit-secret.js` 的兩行可留可移除。

## 本機測試

`/workspace/toolbox-feedback-20261210/test/pg-test.sh`（embedded PG17，暫時 DB，測完刪除；不連共用 DB）。
