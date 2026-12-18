# 意見回饋後台：儲存免修改密碼＋永久 LINE 通知狀態標籤（待套用）

狀態：**未套用**，等處長回覆「套用」。共用 Supabase 專案 xpbownhiedurytlyqszu。
前提：`pending-toolbox-feedback-20261210/` 與 `pending-feedback-wish-notify-20261217/` 已套用。

## 白話摘要
1. **儲存不用再打修改密碼**：意見回饋後台按「儲存」（改狀態、寫管理員回覆、LINE 通知填寫人）只要後台密碼；只有「刪除」仍要修改密碼。
2. **每張卡片永久顯示 LINE 通知結果**：資料庫記住最後一次回覆通知的結果，卡片上顯示「✅ 已 LINE 通知 12/18 10:15」、「未綁定 LINE」或「❌ LINE 通知失敗」（滑鼠移上去看原因與時間）。重新整理、30 秒自動更新後都還在。
3. **測試站不影響正式紀錄**：測試模式（非正式網域、或測試站送出的回饋）只回報預覽結果，**不寫入也不覆蓋**通知狀態。

## 檔案
| 檔案 | 說明 |
| --- | --- |
| `apply.sql` | 套用（begin/commit 包住、可重複執行） |
| `rollback.sql` | 回滾（還原 3 支函式現行版本並刪除新欄位） |
| `README.md` | 本說明 |

### apply.sql 內容
1. `public.toolbox_feedback` 新增欄位（`add column if not exists`）：
   - `reply_notify_status text`（只允許 `sent`／`not_bound`／`failed` 或 null，CHECK `toolbox_feedback_reply_notify_status_check`）
   - `reply_notify_at timestamptz`
   - `reply_notify_error text`
2. `toolbox_feedback_admin_list`：邏輯不變（後台密碼 `toolbox_check_admin`），每筆多回 `replyNotifyStatus`／`replyNotifyAt`／`replyNotifyError`。
3. `toolbox_feedback_admin_update`：驗證由修改密碼 `toolbox_check_admin_edit` 改為後台密碼 `toolbox_check_admin`（失敗回「後台密碼錯誤」）；狀態、字數、resolved_at 邏輯不變；回傳 row 多帶 3 個欄位。
4. `toolbox_feedback_admin_notify_reply`：
   - 驗證改為後台密碼（失敗回「後台密碼錯誤」）。
   - 回覆為空 → `empty_reply`，不改資料庫。
   - 測試模式 → 直接回 `test_mode`（含 `bound`），**絕不寫入／覆蓋 3 個通知欄位**。
   - 未綁定 → 寫入 `not_bound`。
   - 已綁定 → `fin_report_push_accounts` 推播；成功寫 `sent`，例外或 recipients ≤ 0 寫 `failed`＋原因（最多 200 字）。
   - 回傳 JSON 皆帶 `replyNotifyStatus`／`replyNotifyAt`／`replyNotifyError`，前端立即更新卡片。
5. 權限維持 `grant execute ... to anon, authenticated`。不動 `toolbox_feedback_admin_delete`、不動任何 lockdown 檔。

## 前端（同分支）
- `js/admin-edit-secret.js`：WRITE_RPCS 移除 `toolbox_feedback_admin_update`（保留 `toolbox_feedback_admin_delete`）。
- `admin/feedback-dashboard.html`：script 版本 `?v=20261218-fb2`、頁尾說明更新、卡片顯示永久通知標籤、儲存後依 notify 回傳立即更新標籤（測試模式不覆蓋）。

### SQL 未套用前的前端行為
- 列表沒有新欄位 → 不顯示標籤，不報錯。
- 舊版 `toolbox_feedback_admin_update`／`notify_reply` 仍要修改密碼，前端不再跳修改密碼視窗，因此**儲存會顯示「密碼錯誤」**。前端與 SQL 請同時上線。

## 套用
在 Supabase SQL Editor 執行 `apply.sql` 全文（已含 begin/commit 與 `notify pgrst, 'reload schema'`）。

## 回滾
執行 `rollback.sql` 全文：
- `toolbox_feedback_admin_list`、`toolbox_feedback_admin_notify_reply` 還原為 `pending-feedback-wish-notify-20261217` 版本；`toolbox_feedback_admin_update` 還原為 `pending-toolbox-feedback-20261210` 版本（兩者恢復修改密碼）。
- 刪除 CHECK 與 3 個新欄位 —— **⚠ 會永久清除所有通知狀態紀錄**。
- 前端也需還原 `js/admin-edit-secret.js`（加回 `toolbox_feedback_admin_update`），否則儲存會回「密碼錯誤」而不跳框。

## 測試結果
- 前端（jsdom，node --test test/*.test.mjs）：102/102 全過，其中新增 test/feedback-no-edit-pw-notify-badge.test.mjs 8 項。
- 資料庫（本機 PGlite 暫時資料庫，不連共用 DB）：apply×2、後台密碼放行 update/notify_reply、delete 仍需修改密碼、sent／not_bound／failed 寫入、測試模式與預覽網址不覆蓋、CHECK 限制、rollback×2 與 re-apply，共 24/24 通過。
- 共用 Supabase 尚未套用。
