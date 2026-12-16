# pending-t149-feedback-line-20261217（尚未套用）

處長 12/16 23:30（T-149）：同仁從工具箱右下角「意見回饋」送出優化建議／BUG 回報時，LINE 通知處長本人。

## 現況
- 前端 js/toolbox-feedback.js：先 toolbox_feedback_prepare_upload 上傳截圖到 Storage（toolbox-feedback bucket），再呼叫 Supabase RPC toolbox_feedback_submit，寫入 public.toolbox_feedback。沒有經過 Worker。
- 後台 admin/feedback-dashboard.html：toolbox_feedback_admin_list／_update／_delete（後台密碼）。

## 改法（apply.sql）
1. 新增 public.toolbox_feedback_notify(p_id)：組訊息後呼叫既有 admin_points_line_push('簡為倢', msg)。
   - 官方帳號：line_settings.channel_access_token（和退件通知 fin_report_push_accounts、異常登入通知 toolbox_notify_login_alert 同一個工具箱官方 LINE）。
   - 收件人：帳號表姓名「簡為倢」＋啟用中＋line_bindings 有綁定（比照 toolbox_notify_login_alert）。不寫死 userId。
   - 訊息：單號、類型（優化建議／BUG 回報）、專區、回報人（部門）、附圖張數、內容摘要（前 100 字）、時間、「請到意見回饋後台查看」＋正式網域 https://toolbox.skyfunsystem.com/admin/feedback-dashboard.html（不帶任何密碼或截圖網址）。
   - 頁面網址不是正式網域時，標題加「（測試站送出）」。
   - 已 revoke anon／authenticated／public 執行權，只能由 toolbox_feedback_submit 內部呼叫。
2. toolbox_feedback_submit：insert 之後呼叫 toolbox_feedback_notify，包在 begin…exception 裡；推播失敗不影響送出。回傳多一個 notified（布林），前端不需要改。

## rollback.sql
還原 toolbox_feedback_submit 為 2026-12-17 從線上匯出的原定義，並 drop toolbox_feedback_notify。

## 注意
- 測試站和正式站共用資料庫，套用後從測試站送出的回饋也會通知（標題會標「測試站送出」）。
- pg_net 是非同步送出：LINE API 本身失敗不會回到送出流程，只會在 net._http_response 留紀錄。
