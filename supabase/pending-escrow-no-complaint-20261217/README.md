# pending-escrow-no-complaint-20261217（T-162，尚未套用）

處長代管案件移轉表新增勾選欄「此案件無客訴」，需要資料庫存勾選結果。

- `apply.sql`：`escrow_handover_checks` 加欄位 `c_no_complaint boolean not null default false`；
  `escrow_handover_list` 多回 `noComplaint`；`escrow_handover_set` 接受 `p_field = 'noComplaint'`。權限不變。
- `rollback.sql`：函式還原成套用前的線上版本，並 drop 欄位（會刪除已勾資料，請先備份）。

## 套用前前端行為（安全降級）
- `escrow_handover_list` 沒回 `noComplaint` → 顯示「此案件無客訴欄位尚未啟用」，該欄不計入「可移交」（其他五項照舊）。
- 勾選時舊版 `escrow_handover_set` 回「欄位不正確」→ 還原勾選並提示，不影響其他欄位。
- 顧關表比對（/api/crm-complaints）不依賴本 SQL，套用前就能顯示未結案客訴警示。

## 套用後驗證
```sql
select column_name from information_schema.columns where table_name='escrow_handover_checks' and column_name='c_no_complaint';
```
到測試站「處長代管案件移轉」勾一件「此案件無客訴」→ 重新讀取仍保持勾選，狀態欄應以六項計算。
