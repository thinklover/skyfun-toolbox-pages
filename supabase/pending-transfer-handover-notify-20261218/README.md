# 處長代管案件移轉：轉客服（單筆／批次＋LINE 通知客服）＋展開區備註（待套用）

狀態：**未套用**，等處長（簡為倢）回覆「套用」才可在共用 Supabase 專案 xpbownhiedurytlyqszu 執行。
前提：`pending-escrow-handover/`、`pending-escrow-handover-300yi-20261214/`、`pending-escrow-no-complaint-20261217/`、
`pending-fin-reject-notify-20261210/`（`fin_report_push_accounts`）已套用。

## 白話摘要
1. **轉客服**：展開區 5 項檢核（客服已在小群／修繕保險公證費／房客無呆帳／房客有領取300億／此案件無客訴）全部勾完、
   而且還沒轉過、是自己名下（或全區權限）的案件，才能按「轉客服」。可以單筆，也可以勾選多筆按「批次轉客服 (N)」。
2. **LINE 通知客服**：不論單筆或批次，資料庫只合併發 **1 則** LINE 給客服部所有啟用中的帳號（列前 5 筆地址，超過寫「…等共 N 件」）。
3. **記錄狀態**：每筆記下轉客服時間、操作人與 LINE 通知結果（已通知／測試模式未發送／客服尚未綁定 LINE／推播失敗）。不能重複轉。
4. **備註**：展開區新增「備註」欄（最多 500 字），主列地址旁顯示「註」。

## 檔案
| 檔案 | 說明 |
| --- | --- |
| `apply.sql` | 套用（begin/commit 包住、可重複執行，最後 `notify pgrst, 'reload schema'`） |
| `rollback.sql` | 回滾（list／set 還原為 2026-12-17 版、刪除新函式／CHECK／6 個欄位，可重複執行） |
| `README.md` | 本說明 |

### apply.sql 內容
1. `public.escrow_handover_checks` 新增欄位（`add column if not exists`）：
   - `note text not null default ''`
   - `transferred_to_cs_at timestamptz`
   - `transferred_to_cs_by uuid references public.toolbox_accounts(id) on delete set null`
   - `transferred_to_cs_by_name text not null default ''`
   - `cs_notify_status text`（CHECK `escrow_handover_checks_cs_notify_status_check`：null 或 `sent`／`not_bound`／`failed`／`test_mode`）
   - `cs_notify_error text not null default ''`
2. `escrow_handover_list`、`escrow_handover_set`：邏輯不變，回傳物件多帶
   `note`、`transferredToCsAt`、`transferredToCsBy`、`transferredToCsByName`、`csNotifyStatus`、`csNotifyError`。
3. 新增 `escrow_handover_set_note(p_token, p_case_key, p_manager, p_note)`：
   權限同 `escrow_handover_set`（`escrow_handover_scope`；已有紀錄以紀錄上的處長為準；非全區只能改自己名下），
   備註去頭尾空白、上限 500 字，upsert 後回傳完整 item。
4. 新增 `escrow_handover_transfer_cs(p_token, p_cases jsonb, p_test boolean default false)`：
   - `p_cases`：`[{ "caseKey": "...", "address": "..." }]`，1～200 筆，caseKey 必填、自動去重（address 只用於通知文案，不存資料庫）。
   - 逐筆 `select ... for update`：紀錄須存在且 5 項檢核全為 true、`v_all or manager = v_me`、`transferred_to_cs_at is null`。
     **任一筆不符 → 整批拒絕**，回 `{ ok: false, error, rejected: [{ caseKey, reason }] }`，不寫入、不通知。
   - 全部通過：
     - `p_test = true` → 不呼叫 `fin_report_push_accounts`，狀態 `test_mode`（只記錄，絕不發 LINE）。
     - 否則撈 `toolbox_accounts` 中 `team = '客服部' and status = 'active'`，呼叫 `fin_report_push_accounts`（包在 exception 中）：
       recipients > 0 → `sent`；尚未綁定 → `not_bound`；其他錯誤 → `failed` ＋ `cs_notify_error`。
     - 更新整批的 `transferred_to_cs_at = now()`、`transferred_to_cs_by`、`transferred_to_cs_by_name`、`cs_notify_status`、`cs_notify_error`。
     - 回傳 `{ ok: true, count, items, notifyStatus, recipients, notifyError, testMode, messagePreview }`。
   - 通知文案：
     ```
     【星鴻工具箱｜代管案件移轉通知】
     有 N 件代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。
     移轉人：<操作人>
     案件：
     1. <地址>
     …（最多 5 筆，超過寫「…等共 N 件」）
     ```
5. 權限：4 支函式 `revoke all ... from public; grant execute ... to anon, authenticated;`。

## 前端（同分支，`js/biz-escrow-handover.js`、`css/biz-case-transfer.css`，快取字串 `?v=20261218-expand4`）
- 未全數完成：「轉客服」顯示但 disabled（title：「尚有 N 項未勾選，全數完成後才能轉客服」）。
- 可轉：單筆按鈕附確認；主列第一欄複選框（表頭全選），只有可轉案件可勾；資訊列「批次轉客服 (N)」一次送出。
- 已轉客服：顯示「已轉客服」徽章（title：台北時間、操作人、LINE 通知結果），複選框停用。
- **測試站安全**：網域不是 `toolbox.skyfunsystem.com` 時前端一律帶 `p_test: true`，資料庫只記錄 `test_mode`，不會發 LINE 給客服同事。
- 展開區「備註」：placeholder「此案件有代理人」，按「儲存備註」或失焦且有變動時存檔。
- CSV 多「備註」「轉客服狀態」「轉客服時間」「轉客服操作人」四欄。

### SQL 未套用前的前端行為（安全降級）
- `escrow_handover_transfer_cs`／`escrow_handover_set_note` 回報找不到函式（PGRST202／42883／404／does not exist）→
  改存瀏覽器 localStorage（`bze-local-cs-v1`），並顯示「資料庫尚未套用轉客服／備註更新，目前僅暫存於本機（未發送 LINE 通知）」。
- 處長可在測試站先試單筆／批次轉客服與備註；本機暫存不會同步給其他人。
- 套用後 list 會帶 `transferredToCsAt` 欄位，前端自動改用資料庫，不再疊本機暫存。

## 套用後驗證（建議在測試站操作，`p_test` 會自動為 true）
```sql
select column_name from information_schema.columns
 where table_name = 'escrow_handover_checks'
   and column_name in ('note','transferred_to_cs_at','transferred_to_cs_by','transferred_to_cs_by_name','cs_notify_status','cs_notify_error');
select proname from pg_proc where proname in ('escrow_handover_set_note','escrow_handover_transfer_cs');
```
1. 測試站「處長代管案件移轉」：找一件 5 項全勾的案件 → 「轉客服」→ 徽章 title 顯示「測試模式未發送」，重新讀取仍在。
2. 再勾兩件 → 「批次轉客服 (2)」→ 兩件都變「已轉客服」；未全勾的案件無法勾選。
3. 展開一件輸入備註 → 「儲存備註」→ 主列出現「註」，重新讀取仍在；CSV 有四個新欄位。
4. 正式站第一次使用時，確認客服部同仁收到 1 則彙整通知。

## 回滾
執行 `rollback.sql` 全文：`escrow_handover_list`／`escrow_handover_set` 還原為 2026-12-17 版、drop 兩支新函式、刪 CHECK 與 6 個欄位。
**⚠ 會永久刪除所有備註與轉客服紀錄**（檔頭有備份 SQL）。前端可容忍：回滾後自動走本機暫存並提示。

## 注意事項
- 本 SQL **尚未**在共用資料庫執行；開發過程未連線共用資料庫。
- 轉客服後目前沒有「撤回」功能；若需撤回請由管理員以 SQL 將該筆 `transferred_to_cs_at` 等欄位清空。
- 轉客服後仍可修改勾選與備註（不影響已轉狀態）。
