# 系統欄位更改通報：附件／照片上限改為 10 — 已套用（2026-11-30 21:56 UTC+8，為倢核准）

截圖中的「如有需求上傳圖片再上傳／最多 5 個檔案」是業務／租管師／行政共用的「系統欄位更改通報」表單（`#/business-system-change`）。處長要求改成最多 10 張（單檔仍 10MB）。

## 後端（共用資料庫，已套用）

`apply.sql` 以當時線上函數為底，只把附件迴圈上限從 5 改成 10，不改其他邏輯、既有紀錄、權限或 storage 單檔 10MB 上限：

- `biz_system_change_submit`
- `biz_system_change_resubmit`
- `biz_system_change_handler_patch`
- `biz_system_change_transfer`（含葉建志可轉黃怡婷的現行版本，行為維持不變）

`prepare_upload` 沒有件數上限，未改。

驗證：套用後四個函數皆為 `v_n >= 10`，與 apply.sql 相符。在同一交易內呼叫 `biz_system_change_handler_patch` 上傳 11 個附件（URL 含 `biz-system-change/`），留下 t1–t10、丟棄 t11，隨後回滾；未留下測試帳號或通報，也未推播 LINE。

撤銷：`rollback.sql`（套用時 `$function$` 後須有分號）。

## 前端（測試站已部署，未上正式版）

- `js/biz-system-change.js`：`MAX_FILES = 10`
- `index.html`：提示改為最多 10 個；腳本版本 `20261130-files10`
- 測試站部署：`13b42c9d-a862-444e-8baf-ef2eee71490b`（commit `b48855a`）
- 驗證網址：https://skyfun-toolbox-preview.pages.dev/#/business-system-change
- 前端驗證：提示為「最多 10 個檔案，每個上限 10MB（圖片或 PDF）」；一次選 10 張可進清單，再選第 11 張出現「最多上傳 10 個檔案」且清單仍為 10 筆。

測試站若要退回上一版：Cloudflare Pages → `skyfun-toolbox-preview` → Deployments → 選 `605b1ec5-b00d-4076-9feb-407f256b19fc` → Rollback。
