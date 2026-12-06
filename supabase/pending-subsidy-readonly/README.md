# 財補後台唯讀權限：後端修改（未套用）

狀態：**只是草稿，尚未部署**。部署前請為倢同意。

## 內容
- `index.ts`：`supabase/functions/subsidy-checkin/index.ts` 的修改版。`admin_delete_user` 多一道檢查：
  請求要帶工具箱登入 `token`，用 `admin_qa_user_id` 換出帳號，姓名（全形半形、空白容錯）必須是 黃怡婷／簡為倢／邱奕棋，否則回「唯讀權限…」。
- `subsidy-readonly.patch`：與目前 repo 版本的差異。
- 其他動作（admin_list、petition_admin_list、預覽、匯出）不變，仍只需後台密碼。

## 影響範圍
- 這個 Edge Function 測試版與正式版共用（Supabase 專案 xpbownhiedurytlyqszu）。
- 部署後，正式站目前的財補後台頁（不帶 token）按「移除」會被拒絕，直到正式版也換成新的 `subsidy-checkin-dashboard.html`。檢視、預覽、匯出不受影響。
- 學員端打卡、簽呈上傳／刪除自己的紀錄（mine／save／delete／petition_*）不受影響。

## 部署（需同意）
supabase functions deploy subsidy-checkin（或 Management API）。部署前備份已存在：
`/workspace/backup-subsidy-fn-20261128/`（線上 v11 的 eszip、repo 原始 index.ts）。

## 回退
把 `/workspace/backup-subsidy-fn-20261128/index.ts.repo` 放回 `supabase/functions/subsidy-checkin/index.ts` 重新部署；或在 Supabase 後台把函式回到 v11。
本次沒有資料庫（RPC／資料表）修改，所以沒有回退 SQL。
