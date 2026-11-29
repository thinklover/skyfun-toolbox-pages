# 591 上架紀錄後台「刪除」— 已套用（2026-11-29 22:37 UTC+8，為倢核准）

- 紀錄存放：Supabase `public.sf591_listing_logs`（正式與測試站共用同一個專案），後台頁 `admin/sf591-listing-dashboard.html` 用 RPC `sf591_listing_admin_list`／`sf591_listing_admin_note`（後台密碼）。
- 前端（測試站）已加：每列「刪除」、勾選批次刪除、確認視窗列出時間／業務／地址／591 編號。
- 後端尚未有刪除函數；前端呼叫 `sf591_listing_admin_delete` 會顯示「後端尚未開通刪除功能」，不會刪任何資料。
- 啟用：經為倢核准後執行 `apply.sql`（新增備份表 `sf591_listing_logs_deleted` 與函數，不改既有表/函數）。撤銷：`rollback.sql`。
