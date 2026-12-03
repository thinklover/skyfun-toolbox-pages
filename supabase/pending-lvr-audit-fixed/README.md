# 複審稽核「確認已修改完畢」— 待為倢批准後才可套用共用資料庫

為倢要求在工具箱「複審稽核」最近紀錄每筆案件加「確認已修改完畢」按鈕，點擊後該卡片背景變淡綠；再點一次可撤回。狀態需持久且多人共用（重新整理、別人電腦都看得到），並顯示誰、何時確認。

既有表 `admin_lvr_audit` 沒有可安全挪用的 jsonb／狀態欄（`node_faults`、`attachments`、`admin_note`、`review_status` 皆有既定用途），因此需要加兩個欄位與一支 RPC。測試站前端已先上線，在資料庫尚未套用前改用這個瀏覽器的 localStorage 暫存，僅供看畫面效果。

## 後端（共用資料庫，尚未套用）

共用 Supabase（`xpbownhiedurytlyqszu`，測試與正式同一專案）。請為倢確認後再執行 `apply.sql`：

- 在 `admin_lvr_audit` 新增 `fixed_confirmed_at`（timestamptz）、`fixed_confirmed_by`（text）
- 更新 `admin_lvr_audit_row_json`，清單會多回 `fixedConfirmedAt`、`fixedConfirmedBy`
- 新增 RPC `admin_lvr_audit_confirm_fixed(p_token, p_id, p_confirmed)`：任何已登入工具箱帳號可確認或撤回；回傳更新後的列

不改 `review_status`、獎金、停權統計、既有稽核內容與權限。撤銷：`rollback.sql`。

套用後請在測試站再按一次確認：狀態會改寫進資料庫，localStorage 的暫存不再使用（舊的本機勾選不會自動搬過去，需再點一次）。

## 前端（測試站，不改共用 DB）

- `js/admin-points.js`、`css/admin-points.css`：最近紀錄卡片加按鈕與淡綠背景
- `index.html` 快取：`20261203-lvrfix1`
- 資料庫尚未核准前：狀態存在瀏覽器 `localStorage`（鍵 `skyfun-lvr-audit-fixed-v1`），頁面上會註明「僅此瀏覽器」
- RPC 若已存在且清單有回 `fixedConfirmedAt`，改走資料庫，不再用本機暫存
- 未部署正式版
