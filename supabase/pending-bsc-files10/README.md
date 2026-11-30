# 系統欄位更改通報：附件／照片上限改為 10 — 待核准（尚未套用）

截圖中的「如有需求上傳圖片再上傳／最多 5 個檔案」是業務／租管師／行政共用的「系統欄位更改通報」表單（`#/business-system-change`）。處長要求改成最多 10 張（單檔仍 10MB）。

## 為什麼要改資料庫

前端選檔、補件、轉行政上傳都用 `MAX_FILES`。共用資料庫的四個現行 RPC 在整理附件時會 `if v_n >= 5 then exit`，多出來的檔會被靜默丟掉，不會報錯：

- `biz_system_change_submit`（提出通報）
- `biz_system_change_resubmit`（退回後重送）
- `biz_system_change_handler_patch`（行政／管理員編輯補件）
- `biz_system_change_transfer`（處長轉行政時附的照片；現行含葉建志可轉黃怡婷的版本）

`biz_system_change_prepare_upload` 沒有件數上限。storage bucket `biz-system-change` 的 `file_size_limit` 已是 10485760（10MB），沒有件數限制，不必改。資料表沒有附件數量的 check constraint。

`apply.sql` 以 2026-11-30 當下線上函數為底，只把上限改成 10，不改其他邏輯、既有紀錄或權限。撤銷用 `rollback.sql`（套用時 `$function$` 後須有分號）。

## 前端（已改在 `preview/integration`，尚未部署測試版）

- `js/biz-system-change.js`：`MAX_FILES = 10`，提示文字一併改
- `index.html`：提出通報與補件提示改為最多 10 個；腳本版本 `20261130-files10`
- 人資表單等其他「最多 5 個檔」未改

未套用本 SQL 前不要部署測試版，否則畫面上可選 10 個，送出後後端只會留下前 5 個。

核准套用後再部署測試站 `skyfun-toolbox-preview`，用 https://skyfun-toolbox-preview.pages.dev/#/business-system-change 確認可選 10 個、第 11 個會被拒。正式版等處長說「上正式版」。
