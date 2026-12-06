# 複審稽核「確認已修改完畢」＋修改證明截圖 — 已套用（2026-12-03 10:5x 台北時間 UTC+8，為倢核准；migration `lvr_audit_fixed_proofs`）

為倢要求在「複審稽核」最近紀錄每筆案件加「確認已修改完畢」：點擊後要跳出上傳框，至少 1 張截圖（可多張、可貼上或拖曳，手機可拍照或選圖）才能確認；確認後卡片變淡綠，並顯示修改證明縮圖（點開看大圖）、確認人與時間。再點一次可撤回。

狀態與截圖需人人都看得到，因此要改共用資料庫與 Storage。測試站前端已先上線，核准前用這個瀏覽器的 localStorage 暫存壓縮後的小圖，僅供看畫面效果。

## 撤回時怎麼處理

撤回會把確認狀態與證明紀錄一併從這筆案件拿掉，卡片恢復淡紫，縮圖不再顯示。之後若再確認，必須重新上傳至少 1 張。雲端已上傳的檔案先不刪（避免誤刪），只是不再掛在這筆紀錄上。

## 後端（共用資料庫／Storage，尚未套用）

共用 Supabase（`xpbownhiedurytlyqszu`，測試與正式同一專案）。請為倢確認後再執行 `apply.sql`：

- 在 `admin_lvr_audit` 新增 `fixed_confirmed_at`、`fixed_confirmed_by`、`fixed_proofs`（jsonb，元素為 `{url,name,path,kind}`，最多 8 張）
- 更新 `admin_lvr_audit_row_json`，清單多回 `fixedConfirmedAt`、`fixedConfirmedBy`、`fixedProofs`
- RPC `admin_lvr_audit_prepare_fixed_upload(p_token, p_id, p_ext)`：給已登入者準備上傳路徑
- RPC `admin_lvr_audit_confirm_fixed(p_token, p_id, p_confirmed, p_proofs)`：確認時必須至少 1 張通過網址檢查的證明；撤回則清空上述三欄
- 證明檔放在既有公開 bucket `admin-lvr-audit` 的子資料夾 `{user_id}/fixed/{案件id}/`，沿用既有「登入可上傳、公開可讀」政策，不另開 bucket

不改 `review_status`、獎金、停權統計、既有稽核附件與權限。撤銷：`rollback.sql`（不刪 bucket，也不批次刪 Storage 檔）。

套用後請在測試站重新上傳並確認一次：之後會改寫進資料庫與雲端，本機暫存不再使用（舊的本機勾選／小圖不會自動搬過去）。

## 前端（測試站，不改共用 DB）

- `js/admin-points.js`、`css/admin-points.css`：上傳框、淡綠卡片、證明縮圖與燈箱
- `index.html` 快取：`20261203-lvrfix2`
- 資料庫尚未核准前：狀態與壓縮小圖存在瀏覽器 `localStorage`（鍵 `skyfun-lvr-audit-fixed-v1`），頁面上會註明「僅此瀏覽器」
- RPC 若已存在且清單有回 `fixedConfirmedAt`，改走資料庫與 Storage
- 未部署正式版

## 狀態更新

- 已套用到共用 Supabase（migration 名稱 `lvr_audit_fixed_proofs`），撤銷用 `rollback.sql`。
- 前端（快取 `20261203-lvrfix3`）已拿掉 localStorage 暫存，改走 RPC 與既有 bucket `admin-lvr-audit` 的 `{user_id}/fixed/{案件id}/`。
