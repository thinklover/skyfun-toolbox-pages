# T-161 意見回饋：許願功能類型＋後台回覆 LINE 通知填寫人（待套用）

狀態：**未套用**，等處長回覆「套用」。共用 Supabase 專案 xpbownhiedurytlyqszu。

## 為什麼需要 SQL
實際 schema 的 `toolbox_feedback_kind_check` 只允許 `suggestion`、`bug`，`toolbox_feedback_submit` 也有同樣白名單；後台回覆通知需要新的伺服端 RPC（LINE token 與 line_user_id 只能留在資料庫）。

## 內容
1. `toolbox_feedback.kind` 的 CHECK 加入 `wish`（不動既有資料列）。
2. `toolbox_feedback_submit`：接受 `wish`，其餘與現行全文一致。
3. `toolbox_feedback_notify`（通知處長有新回饋）：類型文字加「許願功能（不一定成功）」。
4. `toolbox_feedback_admin_list`：stats 加 `wish` 計數。
5. 新增 `toolbox_feedback_admin_notify_reply(p_secret, p_id, p_test)`：
   - 驗證後台修改密碼（同 admin_update）；用資料庫裡已儲存的回覆內容組訊息（呼叫者不能塞文字）。
   - 回覆為空 → 不發。填寫人是匿名、帳號停用或沒綁 LINE → 略過（ok:true, sent:false, reason:not_bound）。
   - **測試模式**：前端在非正式網域帶 `p_test=true`，或該筆回饋是測試站送出的，一律不推播，只回報「已綁定、未實際推播」。
   - 已綁定且正式站 → 以既有 `fin_report_push_accounts` 推播（標題、類型、回饋摘要、目前狀態、回覆內容；回覆超過 1500 字截斷）。
   - 推播失敗不影響儲存，回 reason:push_failed。

## 影響與風險
- 不改既有資料；舊的前端不受影響（新 RPC 只有新前端會呼叫）。
- **行為變化**：後台原本的「管理員備註」寫著「只有後台看得到」，新前端改成「回覆（儲存時會 LINE 通知填寫人）」，已有的 4 筆舊備註不會被補發通知（只有儲存時內容有變動才通知）。
- 通知是否重複由前端判斷（回覆內容有變動且非空才呼叫）；伺服端沒有「已通知」欄位（不改表結構）。

## 套用與回滾
- 套用：apply.sql（不包 begin/commit）。回滾：rollback.sql（還原三支 RPC 原文、CHECK，刪新 RPC；若已有 wish 資料列會中止，需先處理）。
- 前端在 SQL 未套用前：許願功能送出會顯示「尚未開放」；後台儲存照常，通知步驟顯示「回覆通知需資料庫更新後啟用」。
