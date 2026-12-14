# 處長代管案件移轉：新增勾選「房客有領取300億」｜資料庫 SQL 尚未套用

需求：處長 2026-12-14 14:58。頁面：業務主管專區 →「處長代管案件移轉」（`js/biz-escrow-handover.js`）。
勾選從四項變五項，新欄放在「房客無呆帳」之後、「客服已確認完成」之前：
客服已在小群／修繕、保險、公證費已申請完畢／房客無呆帳／**房客有領取300億**／客服已確認完成。

## 內容
- `apply.sql`（**尚未套用**）
  - `public.escrow_handover_checks` 新增 `c_subsidy300 boolean not null default false`。既有欄位與既有勾選資料不動（既有列新欄一律為 false＝未勾）。
  - `escrow_handover_list`：items 每筆多回 `subsidy300`；其餘不變。
  - `escrow_handover_set`：欄位白名單加 `subsidy300`，只有 `p_field = 'subsidy300'` 時才改 `c_subsidy300`，其他欄保持原值；回傳 item 多 `subsidy300`。權限範圍（scope）、已存在紀錄以原處長為準、錯誤訊息完全不變。
  - 不改 `escrow_handover_scope`、不改權限。結尾重申：list／set 只 grant execute 給 anon, authenticated；scope 不開放給 public／anon／authenticated；資料表 revoke all from anon, authenticated 並啟用 RLS。
  - 包在一個 transaction 內，可重複套用（`add column if not exists`、`create or replace`）。
- `rollback.sql`：list／set 還原成 `supabase/pending-escrow-handover/apply.sql` 的版本（四個勾選），再 `drop column if exists c_subsidy300`。不 drop 資料表、不動其他欄位，權限維持不變。

## 套用順序建議
1. 先上前端（測試版 → 正式版皆可先上）。新前端在舊 SQL 下也能正常運作，只是新欄存不了（見下）。
2. 核准後套用 `apply.sql`。
3. 重新整理頁面確認：黃色提示「「房客有領取300億」欄位尚未啟用…」消失，勾選新欄可存檔、重新讀取後仍保留。

（也可以先套 SQL 再上前端，見相容性。）

## 相容性
| 前端 | SQL | 結果 |
|---|---|---|
| 舊（四欄） | 新 | list 多回一個 `subsidy300`，舊前端用不到，不影響；四個舊欄照常存取。 |
| 新（五欄） | 舊 | list 沒有 `subsidy300` → 視為未勾，不會出錯；若有任何案件資料，頁面顯示一行提示「「房客有領取300億」欄位尚未啟用（資料庫待更新），這一欄暫時存不了」（沒有任何資料時不顯示）。勾新欄時舊版 set 回「欄位不正確」→ 前端還原勾選並提示「「房客有領取300億」還沒啟用（資料庫待更新），這次沒有存」。其他四欄照常可存。 |
| 新 | 新 | 正常，五欄都可存。 |

注意：新前端在舊 SQL 下，因新欄永遠未勾，所有案件都會顯示「缺 1 項」以上、「五項都勾完，可移交」為 0，直到套用 SQL 並勾完為止。

## rollback 注意事項
- **`drop column` 會永久刪除所有案件「房客有領取300億」已勾的資料**，無法復原；需要的話先依 `rollback.sql` 檔頭範例備份。
- 其他四個勾選資料、資料表本身、權限都不受影響。
- rollback 後若前端仍是五欄版，會回到「新前端＋舊 SQL」狀態（新欄存不了、會提示），不會壞掉；要完全回復請一併把前端退回四欄版。
