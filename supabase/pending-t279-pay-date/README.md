# T-279 財會專區「預計出帳日期」（草稿，未執行）

為倢 2026-12-31 10:43：「財務按結案要跳出預計出帳日期才可以結案送出 然後前台的案件也要有出現預計出帳時間」

**狀態：資料庫尚未套用。** 本目錄只有草稿與本機 PGlite 測試；沒有連線、沒有套用、沒有部署。

## 檔案

| 檔案 | 說明 |
| --- | --- |
| `apply.sql` | 單一交易：md5 防覆蓋 → 加欄位 → 三個結案入口換新簽名 → 三個讀取函式加欄位 → 驗證權限 → `NOTIFY pgrst, 'reload schema'` |
| `rollback.sql` | 單一交易：md5 防覆蓋 → 還原 6 個函式原文（md5 精確比對線上匯出值）→ **保留欄位與資料** |
| `test/run-sql.mjs` | 本機 PGlite 測試（7 個情境） |
| `test/build-rollback.mjs` | 由 `db/fn/` 原文與 `apply.sql` 產生 `rollback.sql`（改了 apply 要重產，測試會檢查是否同步） |
| `test/stubs.sql` | 測試用資料表與 stub（只給 PGlite，絕不在共用資料庫執行） |

同一份 `apply.sql`／`rollback.sql`／`README.md` 也複製在程式庫 `supabase/pending-t279-pay-date/`。

## 結案入口盤點（2026-12-31 線上唯讀匯出 `db/live-functions.sql`）

所有寫入 `fin_reports.status = 'closed'` 的地方只有這三個函式，全部改成伺服器端強制必填：

| 入口 | 誰在用 | 處理 |
| --- | --- | --- |
| `fin_report_bo_set_status(token,id,status,note,files)` | 財會後台 `admin/fin-report-dashboard.html` 的「結案」 | 加 `p_expected_pay_date`；前端跳對話框 |
| `fin_report_finance_set_status(token,id,status,note,files)` | 前台 `js/fin-report.js` 案件卡片的「通過」（含金流明細表附檔通過） | 加 `p_expected_pay_date`；前端跳對話框 |
| `fin_report_admin_set_status(secret,id,status)` | 舊的密碼版後台；目前前端已不呼叫 | 加 `p_expected_pay_date`；沒日期一樣擋 |

不適用（不會結案）：

- 批次送件 `fin_report_submit_batch`、送件 `fin_report_submit`、領據照會 `fin_report_submit_receipt_endorse`：只 insert 新案件（status 預設 submitted）；`fin_report_submit` 的舊補件只把原退件改 `resubmitted`。
- 止付：`fin_report_pause_stop`（暫停止付）、`fin_report_bo_cancel_stop`（取消／恢復止付）只改 payload，不改狀態。止付通知本身要結案仍走上面的 set_status，一樣必填。
- 退件 `*_reject`、補件 `fin_report_resubmit_edit`、刪除、附件、緊急聯絡人等：不會變成 closed。
- Worker `/pending-edit/save`（修改待處理案件）：只改 payload，狀態不變。repo 內 `workers/`、`functions/` 沒有直接寫 `fin_reports` 的程式。
- 結案時都沒有 LINE 通知（三個 set_status 都不推播），所以沒有訊息可加日期；也沒有新增通知。

## 資料儲存

- `public.fin_reports.expected_pay_date date`（可為 null）。舊資料不動，舊結案件為 null → 畫面不顯示（後台顯示「—」）。
- 參數用 `text`（`'YYYY-MM-DD'`），伺服器端檢查：必填、格式、真實日期（`2027-02-30` 擋）、範圍 2000-01-01～2099-12-31。錯誤回 `{ok:false, code:'pay_date_required'|'pay_date_invalid'|'pay_date_not_close', error}`，案件不會結案。
- 日期與狀態、`handled_*`、`review_note`、財務檔案在**同一個 update／同一交易**寫入。
- 讀取回 `expectedPayDate`：`to_char(expected_pay_date,'YYYY-MM-DD')` 字串（不經時區，不會差一天）。
  修改的讀取函式：`fin_report_row_json`（財務列表 `list_for_finance`、後台 `bo_list`、`admin_list`、各操作回傳都用它）、`fin_report_mine`（前台）、`fin_report_cs_readonly_detail`（客服唯讀明細）。客服唯讀「清單」`fin_report_cs_readonly` 沒改（清單沒有顯示結案資訊的位置）。
- **退回待處理**：不需要日期；欄位**保留原值**（不刪資料），另把舊日期記在該筆 `payload.statusResetLog[].expectedPayDate`。前端只在 `closed` 時顯示日期，所以退回後畫面不會出現舊日期。
- **重新結案**：必須重新填日期，以新日期覆蓋（舊日期留在 statusResetLog）。
- 已結案再按結案、已結案改處理中：維持原規則擋下。
- 開始處理不可帶日期（帶了回 `pay_date_not_close`）；前端也不會帶。
- 檢查順序：登入／唯讀／權限 → 狀態值 → 日期 → 案件狀態。沒權限的人看到的仍是原本的權限錯誤。
- 不動：編輯權限、`fin_report_reject_notify`（T-278 版）、觸發器、LINE 收件人。

## 權限（apply／rollback 都會驗證）

三個 set_status 是 DROP 後 CREATE（新簽名），所以 apply 會先 `revoke all ... from public, anon, authenticated, service_role`，再照原 ACL grant，最後逐一驗證：

| 函式 | owner | SECURITY DEFINER | search_path | EXECUTE |
| --- | --- | --- | --- | --- |
| `fin_report_bo_set_status` | postgres | ✓ | public | postgres, anon, authenticated, service_role（**沒有 PUBLIC**） |
| `fin_report_finance_set_status` | postgres | ✓ | public | **PUBLIC**, postgres, anon, authenticated, service_role |
| `fin_report_admin_set_status` | postgres | ✓ | public | **PUBLIC**, postgres, anon, authenticated, service_role |

`fin_report_row_json`／`fin_report_mine`／`fin_report_cs_readonly_detail` 是同簽名 `CREATE OR REPLACE`，owner／ACL／comment 原樣保留（row_json 原本就不是 SECURITY DEFINER、沒有 search_path，照舊）。

## 避免 PostgREST 多載（PGRST203）

舊簽名先 DROP 再 CREATE 新簽名，同名函式永遠只有一個；apply 開頭與結尾都檢查三個名稱各只有 1 個。新參數放最後、有預設值 → 舊呼叫（不帶新參數的具名參數）仍對得到新函式。

## 舊前端相容（正式前端還沒更新時）

| 舊前端動作 | 套用 DB 後 |
| --- | --- |
| 後台「開始處理」「退回待處理」、前台「處理中」 | 照常成功 |
| 後台「結案」、前台「通過」（含帶備註／金流明細表附檔） | 回 `pay_date_required`，畫面顯示「請填寫預計出帳日期才能結案（案件未結案）」；**不結案、不寫入財務檔案** |

錯誤訊息刻意不含「does not exist／Could not find the function」等字，舊前端的「後端不收 p_note 就改成不帶 p_note 重送」邏輯不會被觸發（就算觸發，重送也一樣被擋）。

金流明細表注意：舊後台是「先上傳檔案、再呼叫結案」，所以在空窗期按結案，檔案會先上傳到 storage，但結案被擋、`fin_report_finance_files` 不會寫入（與現在任何結案失敗時一樣）。

## 新前端在 DB 套用前（測試站）

- 對話框照常出現；送出時 PostgREST 找不到帶 `p_expected_pay_date` 的函式（PGRST202）→ 顯示「預計出帳日期功能尚未啟用，案件未結案，請稍後再試」。**絕不退回呼叫不帶日期的舊函式。**
- 開始處理／退回待處理不帶新參數，套用前後都能用。
- 讀取：沒有 `expectedPayDate` 欄位時當作空字串，不顯示，清單不受影響。

## 套用順序（建議）

1. 確認正式版前端已準備好（`js/fin-pay-date.js`、`js/fin-report.js`、`js/fin-cs-readonly.js`、`admin/fin-report-dashboard.html`、`index.html` 快取字串 `-t279pd1`）。
2. 在 Supabase SQL editor 執行 `apply.sql`（或 `psql -v ON_ERROR_STOP=1 -f apply.sql`）。md5 不符會整個中止、什麼都不改。
3. **立刻**部署正式前端。
   - 第 2～3 步之間：舊前端的「結案／通過」會被明確擋下（不會誤結案），其他操作照常。財務若剛好在這段時間結案，請重新整理頁面再按一次。
   - 若反過來先上前端：結案會顯示「功能尚未啟用」，同樣不會誤結案；但空窗期一樣無法結案。所以兩種順序都安全，差別只在空窗期由誰顯示錯誤；建議 DB 先、前端緊接著上。
4. 抽查：後台結案一筆 → 前台卡片與明細、後台結案欄出現「預計出帳日期：YYYY/MM/DD」。

## 回滾

`rollback.sql`：

- 6 個函式的內容 md5（`md5(prosrc)`）必須是 T-279 版，否則中止。
- 還原的原文逐字來自線上匯出，還原後用 `md5(pg_get_functiondef)` 精確比對匯出值（本機測試已確認相符），ACL 一併驗證。
- **預設保留 `expected_pay_date` 欄位與已存的日期**（不默默刪資料）。原函式不讀寫此欄位，所以回滾後不再要求、也不再顯示日期。之後重新套用 apply 會沿用（apply 允許欄位已存在且型別為 date）。
- 真的要刪欄位，請先備份再手動執行（rollback.sql 註解內有指令）：
  ```sql
  create table public.fin_reports_pay_date_bak_t279 as
    select id, expected_pay_date from public.fin_reports where expected_pay_date is not null;
  alter table public.fin_reports drop column expected_pay_date;
  ```
- 回滾後若正式前端仍是 T-279 版，結案會顯示「功能尚未啟用」→ 前端也要一起退回前一版。

## 歷程（T-126 `fin_report_history`）

觸發器 `fin_report_history_capture` 的「結案」列只記 `handled_by`（操作人）與 `review_note`（備註），**不會帶出預計出帳日期**，所以這次沒有在歷程顯示日期，也沒改觸發器（apply 只檢查它的 md5 仍是 T-126 版）。

可選（未做，需要再決定）：

- A. 改 `fin_report_history_capture`：kind='close' 時把 `to_char(new.expected_pay_date,'YYYY-MM-DD')` 併入 note（例如「預計出帳日期 2027/01/05｜原備註」）。只影響之後的新紀錄。
- B. 在 `fin_report_history` 加 `expected_pay_date` 欄位，觸發器寫入，`fin_report_history_rows` 回傳，`js/fin-history.js` 顯示。改動較多。

## 可能不涉及「出帳」的案件類型（先照「全部必填」做，請為倢判斷）

依目前資料（`db/meta.json` stats）：

- **領據照會完成**（10 件待處理）：照會完成通知，通常沒有付款。
- **金流明細表調閱申請**（4 件已結案）：財務提供明細表檔案，沒有付款。
- **止付通知**（7 件已結案）：是「停止付款」，通常沒有出帳。
- **社宅催收管理相關問題**：催收／款項異動，未必有出帳。
- **商辦部**：多為開立發票，未必有出帳。
- 「一般宅金流相關（進件、解約）」、「社宅包租金流相關」、「社宅租金及款項處理」裡的退款、解約等通常有出帳。

若要排除某些類型，最小改法是在三個函式的日期檢查加 `and btrim(coalesce(v_row.issue_type,'')) not in (...)`（檢查要移到讀取案件之後），前端對話框對應類型改成選填。

## 本機測試

```bash
node /workspace/t279-pay-date/sql/test/run-sql.mjs        # 或 node --test 同一檔
node /workspace/t279-pay-date/sql/test/build-rollback.mjs  # 改 apply.sql 後重產 rollback.sql
```

涵蓋：套用前新前端呼叫（找不到函式、不結案）、md5 不符 apply 中止且完全沒改、未套用就 rollback 中止、各結案入口缺日期／空白／格式錯／不存在日期／超出範圍被擋、有日期成功（日期＋備註同一筆 update）、非結案操作（開始處理、退回待處理保留日期並記 log、重新結案覆蓋）、舊前端具名參數呼叫、金流明細表附檔沒日期不寫檔、唯讀／無權限仍回原錯誤、止付暫停／取消不受影響、讀取（mine、list_for_finance、bo_list、客服明細、舊件 null、時區不差一天）、權限／owner／SECURITY DEFINER／search_path、無多載、重複套用中止、rollback（md5 精確還原、ACL、保留資料、回原行為、可再套用）、rollback md5 不符中止。
