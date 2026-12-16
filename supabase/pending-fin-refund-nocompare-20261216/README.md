# pending-fin-refund-nocompare-20261216（尚未套用）

## 狀態

**未套用。** 只寫檔；沒有連線、沒有執行到任何資料庫，也沒有在本機 PostgreSQL 驗證（這次的環境沒有 PostgreSQL）。

## 需求

處長 12/16：「社宅租金及款項處理」的退匯申請——**取消包租/退款訂金申請**、**溢繳租金/重複付款退款申請**——
有時是代管退匯、有時是還沒成案的退匯，不一定有公司系統案件，所以拿掉「查公司資料」，地址、房東、房客改成手填。

## 前端（已改，不需要這份 SQL 也能用）

- `js/fin-report.js` 的 `PAY_NO_COMPANY_LOOKUP = [PAY_CANCEL, PAY_OVERPAY]`：列在這裡的項目不顯示「查公司資料」、不自動帶入、不選租期、不比對。
- 現行線上 `fin_report_submit` 對「商辦部」以外的類型都要求 `payload.companyCompare` 且 `allOk=true`，
  所以前端送出這兩種項目時會附一份**誠實標明略過**的紀錄：

  ```json
  { "comparedAt": "...", "comparedBy": "...", "address": "...",
    "skipped": true, "skippedReason": "退匯免查公司系統（手填）",
    "fields": {}, "fullyMatched": true, "allOk": true, "systemDataPendingFix": false }
  ```

  `fields` 是空物件，**沒有寫任何「已比對相符」的欄位值**；`allOk` 只是讓現行函式放行。後台、前台明細看到 `skipped` 會顯示「退匯免查公司系統」。

## 這份 SQL 做什麼（apply.sql）

重新定義 `public.fin_report_submit(text, jsonb)`，**只改一處**：

```sql
v_need_cmp := v_type is distinct from '商辦部';
-- 新增
if v_type = '社宅租金及款項處理'
   and coalesce(v_payload->>'payItem', '') in ('取消包租/退款訂金申請', '溢繳租金/重複付款退款申請', '房東/房客匯款錯誤更正申請') then
  v_need_cmp := false;
end if;
```

套用後，這兩種項目不帶 `companyCompare` 也能送出；前端照樣會帶 skipped 紀錄（無害，後台顯示「退匯免查公司系統」）。
其他類型、其他項目（只剩租金補匯款/重匯款申請）規則不變。

12/17 00:25 處長核准：房東/房客匯款錯誤更正申請也加入免查名單（前後端一致）。已檢查線上函式與 Worker：只有 fin_report_submit 的 companyCompare 檢查會卡到這一項，其他函式（fin_report_mine 只讀 payItem 顯示）和 Worker 都沒有針對此項目的硬性公司系統查詢檢查。

### 基底

`supabase/pending-fin-reject-edit-20261210/apply.sql` 第 331–482 行的 `fin_report_submit` 全文——這是 repo 裡**最新的完整定義**
（＝`supabase/fin-report-company-compare.sql` 版＋「originSerial 翻轉」一段）。
`supabase/pending-finance-backoffice-20261214/apply.sql` 沒有重新定義 `fin_report_submit`。
apply.sql 與基底用 `diff` 比對過：除了檔頭註解、`begin;`／`notify`／`commit;`，只多上面那 5 行。

### 套用前確認（重要）

`pending-fin-reject-edit-20261210` 的 README 寫「未套用」，但前台「修改／補件」已在使用，**我無法確認線上 `fin_report_submit` 目前是哪一版**：

1. 先備份線上定義：`select pg_get_functiondef('public.fin_report_submit(text, jsonb)'::regprocedure);`
2. 比對是否等於基底（第 331–482 行）。
   - 相同 → 直接套 apply.sql；回滾用 rollback.sql。
   - 線上是 `fin-report-company-compare.sql` 版（沒有 originSerial 翻轉）→ 套 apply.sql 會**順帶加上** originSerial 翻轉那段（前台舊補件表單已無入口，實務上影響很小，但請知悉）；
     回滾時請用第 1 步備份的定義，不要用 rollback.sql。
   - 其他版本 → 不要套，請以線上定義為底，只加上面那 5 行。
3. 套用順序：本檔與其他 pending 無相依；若之後還要套 `pending-fin-reject-edit-20261210/apply.sql`，請注意它也會重新定義 `fin_report_submit`（會把這 5 行蓋掉），要套的話請把這 5 行合進去或之後再套一次本檔。

## 回滾（rollback.sql）

把 `fin_report_submit` 還原成基底全文（退匯項目又會要求 `companyCompare`；前端仍會帶 skipped 紀錄，所以送件不受影響）。

## 權限

`create or replace` 不會改既有 grant；本檔不動任何權限。
