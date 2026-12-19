# 複審稽核「確認已修改完畢」加附「當初的複審檢核表」— pending（尚未套用）

2026-12-19，為倢需求：「多加欄位要求行政檢附當初的複審檢核表」。

工具箱「行政績效中心 → 實價登錄稽核（複審稽核）」最近紀錄的案件卡片，按「確認已修改完畢」會跳出「上傳修改證明」對話框。這次在「修改證明」下方新增**必填**上傳區「當初的複審檢核表」：

- 送出條件：修改證明 ≥ 1 張，**且**複審檢核表 ≥ 1 個；沒附檢核表時提示「請先上傳當初的複審檢核表再送出」。
- 檢核表可上傳圖片（JPG／PNG／GIF／WEBP）或 PDF，單檔 12MB、最多 8 個；可點選、拖曳、手機拍照或相簿。貼上（Ctrl+V）預設進修改證明，先點過檢核表區才進檢核表。
- 卡片同時顯示「修改證明」與「當初的複審檢核表」兩組；圖片點開放大，PDF 是開新分頁的連結。

## 資料庫內容（共用 Supabase `xpbownhiedurytlyqszu`，測試與正式同一個）

以 2026-12-19 線上函式定義（`pending-audit-review-checklist-20261219-live-fns.json`）為基準撰寫，不是 repo 內舊版 SQL。

| 項目 | 說明 |
|---|---|
| 欄位 `admin_lvr_audit.review_checklists` | `jsonb not null default '[]'`，元素 `{url,name,path,kind}`，`kind` 為 `image` 或 `pdf`。既有 39 筆已確認案件自動是 `[]`。 |
| `admin_lvr_audit_row_json` | 只在 `fixedProofs` 後多回 `'reviewChecklists'`；其他（含 `notify`）逐字保留線上版。`create or replace`，權限不變。 |
| 新 `admin_lvr_audit_normalize_review_checklists(jsonb, bigint)` | 只留下 `admin-lvr-audit` bucket 公開網址、路徑含 `/fixed/` 與 `/checklist/`（有給案件編號時必須是 `/fixed/{id}/checklist/`）、副檔名 jpg/png/gif/webp/pdf 的項目；`path` 以網址推回，`kind` 依副檔名判定；最多 8 個。 |
| 新 RPC `admin_lvr_audit_prepare_checklist_upload(p_token, p_id, p_ext)` | 路徑 `{uid}/fixed/{id}/checklist/{uuid}.{ext}`，允許 jpg/png/gif/webp/pdf。 |
| 新 RPC `admin_lvr_audit_confirm_fixed_v2(p_token, p_id, p_confirmed, p_proofs, p_checklists)` | 確認時修改證明 ≥1 且檢核表 ≥1，否則回 `{ok:false,error}`（沒帶檢核表：「請先上傳當初的複審檢核表再送出」）；撤回時同時清空修改證明與檢核表。 |
| 觸發器 `admin_lvr_audit_withdraw_clear_checklists_trg` | `fixed_confirmed_at` 被改成 null（任何途徑撤回，含正式站舊前端呼叫舊 RPC）時，一併清空 `review_checklists`，避免下一輪確認時還掛著上一輪的檢核表。 |
| **不動** `admin_lvr_audit_confirm_fixed` | 正式站舊前端仍在用；它確認時照舊不需要檢核表，不會因此失敗。 |

權限比照線上對應函式（皆 `postgres, anon, authenticated, service_role`，無 PUBLIC）：normalize ← `normalize_fixed_proofs`、prepare ← `prepare_fixed_upload`、v2 ← `confirm_fixed`。觸發器函式不開放呼叫。

Storage：沿用既有公開 bucket `admin-lvr-audit` 與既有「登入可上傳、公開可讀」政策，不新增 bucket、不刪檔。若線上 bucket 有設定 `allowed_mime_types`，需確認包含 `application/pdf`（repo 內的 bucket 設定沒有限制 MIME，但套用前請在後台看一眼）。

套用：`apply.sql`（交易內執行、可重複執行，結尾 `notify pgrst, 'reload schema'`）。

## 前端行為

前端：`js/admin-points.js`（快取 `?v=20261217-t164-chk1`）、`css/admin-points.css`（`?v=20261214-mrg1-office1-chk1`）。

### 套用 SQL 之前（測試站會先上）

判斷「後端尚未套用」：清單列上沒有 `reviewChecklists` 欄位，或呼叫 v2／prepare_checklist 得到「函式不存在」（PGRST202／404／Could not find the function）。

- 仍顯示檢核表上傳區，必填驗證照常。
- 驗證通過後照舊用舊 RPC `admin_lvr_audit_prepare_fixed_upload` + `admin_lvr_audit_confirm_fixed` 儲存修改證明並確認。
- **非正式站**（`window.SKYFUN_PREVIEW`，即 `*.pages.dev`／localhost）：檢核表存在這個瀏覽器 `localStorage` 鍵 `skyfun-lvr-audit-checklist-v1`（圖片壓成長邊 900px JPEG；PDF ≤ 600KB 存原檔，更大的只記檔名；總量約 2.4MB 內，不夠時先丟最舊的案件）。卡片標註「僅此瀏覽器（資料庫尚未套用）」。
- **正式站**：不做本機暫存；確認照常完成，跳提示「系統資料庫尚未開通『當初的複審檢核表』欄位，這次附的檢核表沒有存進資料庫，請先另行留存」。
- 撤回：舊 RPC 撤回，並清掉該案件的本機暫存。

### 套用 SQL 之後

- 檢核表上傳到 `{uid}/fixed/{id}/checklist/`，以 v2 確認／撤回。
- 卡片一律以資料庫 `reviewChecklists` 為準；之前測試站本機暫存的檢核表不會搬進資料庫，也不再顯示（需要的話撤回後重新確認上傳）。
- 舊案件（已確認、沒有檢核表）照常顯示原修改證明，不報錯、不強制補件。
- 正式站若仍是舊前端：照舊用舊 RPC 確認（不需檢核表）；撤回時觸發器會清掉檢核表。

## 回復方式

執行 `rollback.sql`（可重複執行）：

1. `admin_lvr_audit_row_json` 還原為線上原樣（逐字取自 live-fns.json）。
2. 刪除觸發器與新函式（normalize、prepare_checklist_upload、confirm_fixed_v2、觸發器函式）。
3. 刪除欄位 `review_checklists`。⚠ 已存的檢核表紀錄會消失（Storage 檔案保留不刪）。

回復後前端自動回到「後端尚未套用」模式（見上），不會壞掉。舊 RPC 從未修改，不需還原。
