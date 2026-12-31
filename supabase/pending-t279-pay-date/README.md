# T-279 財會專區「預計出帳日期」（草稿，未執行）

為倢 2026-12-31 10:43：「財務按結案要跳出預計出帳日期才可以結案送出 然後前台的案件也要有出現預計出帳時間」

為倢 2026-12-31 11:14：核准套用資料庫並上正式版；以下類別結案時**不用填**預計出帳日期，必填檢查**只放在前端**，資料庫只負責儲存。

**狀態：** 本目錄是本機 PGlite 測試過的 SQL；由人工執行套用（本次修改沒有連線、沒有套用、沒有部署）。

## 哪些類別選填（豁免）

名單只有一份：`js/fin-pay-date.js` 的 `OPTIONAL_TYPES`，前後台都用 `FinPayDate.isOptional(issueType)` 判斷（比對 `issue_type` 去頭尾空白後完全相同）。

| 類別 | 實際 `issue_type` |
| --- | --- |
| 領據照會完成 | `領據照會完成` |
| 金流明細表調閱申請 | `金流明細表調閱申請`、舊名 `補件與資料查詢`（後台篩選歸在同一類） |
| 止付通知 | `止付通知` |
| 社宅催收管理相關問題 | `社宅催收管理相關問題` |
| 商辦部（含開發票、退押等所有商辦部細項） | `商辦部`（細項在 `payload.officeItem`，issue_type 一律是 `商辦部`） |

其他類別（`社宅包租金流相關(進件、解約或資料異動)`、`社宅租金及款項處理`、`一般宅金流相關(進件、解約)`，以及名單外的任何值）**必填**。

- 前端：豁免類別的對話框標示「預計出帳日期（選填）」、沒有紅色 *，可不填直接結案（`p_expected_pay_date` 送 `null`）；填了照樣存；填了無效日期（格式錯、超出 2000～2099、瀏覽器判定輸入不完整）仍擋。必填類別維持原本：沒填不送出。
- 資料庫：不看類別。

## 檔案

| 檔案 | 說明 |
| --- | --- |
| `apply.sql` | 單一交易：md5 防覆蓋 → 加欄位 → 三個結案入口換新簽名 → 三個讀取函式加欄位 → 驗證權限 → `NOTIFY pgrst, 'reload schema'` |
| `rollback.sql` | 單一交易：md5 防覆蓋 → 還原 6 個函式原文（md5 精確比對線上匯出值）→ **保留欄位與資料**。開頭比對的是新版函式的 `md5(prosrc)`，12/31 11:14 改版後已由 `build-rollback.mjs` 重新產生 |

`apply.sql` 開頭的 md5 防覆蓋檢查仍比對**套用前**的線上函式（2026-12-31 唯讀匯出值），沒有改成新版。
| `test/run-sql.mjs` | 本機 PGlite 測試（7 項：rollback 同步檢查＋6 個情境） |
| `test/build-rollback.mjs` | 由 `db/fn/` 原文與 `apply.sql` 產生 `rollback.sql`（改了 apply 要重產，測試會檢查是否同步） |
| `test/stubs.sql` | 測試用資料表與 stub（只給 PGlite，絕不在共用資料庫執行） |

同一份 `apply.sql`／`rollback.sql`／`README.md` 也複製在程式庫 `supabase/pending-t279-pay-date/`。

## 結案入口盤點（2026-12-31 線上唯讀匯出 `db/live-functions.sql`）

所有寫入 `fin_reports.status = 'closed'` 的地方只有這三個函式，全部加上可選的 `p_expected_pay_date`（伺服器端只驗證「有帶」的日期，不強制必填）：

| 入口 | 誰在用 | 處理 |
| --- | --- | --- |
| `fin_report_bo_set_status(token,id,status,note,files)` | 財會後台 `admin/fin-report-dashboard.html` 的「結案」 | 加 `p_expected_pay_date`；前端跳對話框 |
| `fin_report_finance_set_status(token,id,status,note,files)` | 前台 `js/fin-report.js` 案件卡片的「通過」（含金流明細表附檔通過） | 加 `p_expected_pay_date`；前端跳對話框 |
| `fin_report_admin_set_status(secret,id,status)` | 舊的密碼版後台；目前前端已不呼叫 | 加 `p_expected_pay_date`；沒帶照常結案 |

不適用（不會結案）：

- 批次送件 `fin_report_submit_batch`、送件 `fin_report_submit`、領據照會 `fin_report_submit_receipt_endorse`：只 insert 新案件（status 預設 submitted）；`fin_report_submit` 的舊補件只把原退件改 `resubmitted`。
- 止付：`fin_report_pause_stop`（暫停止付）、`fin_report_bo_cancel_stop`（取消／恢復止付）只改 payload，不改狀態。止付通知本身要結案仍走上面的 set_status（止付通知是豁免類別，日期選填）。
- 退件 `*_reject`、補件 `fin_report_resubmit_edit`、刪除、附件、緊急聯絡人等：不會變成 closed。
- Worker `/pending-edit/save`（修改待處理案件）：只改 payload，狀態不變。repo 內 `workers/`、`functions/` 沒有直接寫 `fin_reports` 的程式。
- 結案時都沒有 LINE 通知（三個 set_status 都不推播），所以沒有訊息可加日期；也沒有新增通知。

## 資料儲存

- `public.fin_reports.expected_pay_date date`（可為 null）。舊資料不動，舊結案件為 null。
- 參數用 `text`（`'YYYY-MM-DD'`）。
  - **結案沒帶、`null` 或空白** → 照常結案（不再回 `pay_date_required`；這個錯誤碼已不會出現）。
  - **結案有帶** → 檢查格式、真實日期（`2027-02-30` 擋）、範圍 2000-01-01～2099-12-31；無效回 `{ok:false, code:'pay_date_invalid', error}`，案件不會結案、財務檔案不寫入。
  - **開始處理／退回待處理有帶** → 回 `pay_date_not_close`。
- **沒帶日期時保留原值**（`coalesce(新日期, 原值)`）：
  - 第一次結案原值本來就是 null → 存 null。
  - 曾結案（有日期）→ 退回待處理 → 再結案沒帶日期：沿用原日期。理由：避免舊前端（不帶參數）或豁免類別的結案把已存日期默默清掉；資料庫不知道類別，無法分辨「刻意不填」與「舊呼叫」。代價是豁免類別重新結案時若不填，畫面會顯示上一次填的日期；要改日期就在對話框重新填，有帶就覆蓋。前端目前無法把已存日期清成 null（沒有這個需求，需要時再加）。
- 日期與狀態、`handled_*`、`review_note`、財務檔案在**同一個 update／同一交易**寫入。
- 讀取回 `expectedPayDate`：`to_char(expected_pay_date,'YYYY-MM-DD')` 字串（不經時區，不會差一天）。
  修改的讀取函式：`fin_report_row_json`（財務列表 `list_for_finance`、後台 `bo_list`、`admin_list`、各操作回傳都用它）、`fin_report_mine`（前台）、`fin_report_cs_readonly_detail`（客服唯讀明細）。客服唯讀「清單」`fin_report_cs_readonly` 沒改（清單沒有顯示結案資訊的位置）。
- **退回待處理**：不需要日期；欄位**保留原值**（不刪資料），另把舊日期記在該筆 `payload.statusResetLog[].expectedPayDate`。前端只在 `closed` 時顯示日期，所以退回後畫面不會出現舊日期。
- **重新結案**：前端依類別要求（必填類別必須重新填）；有帶日期以新日期覆蓋（舊日期留在 statusResetLog），沒帶則保留原值（見上）。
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
| 後台「結案」、前台「通過」（含帶備註／金流明細表附檔） | **照常結案**（舊的呼叫方式仍然可用），`expected_pay_date` 存 null（或保留原值）；空窗期內必填類別也可能沒日期，這類案件畫面顯示「預計出帳日期：—」 |

## 新前端在 DB 套用前（測試站）

- 對話框照常出現；送出時 PostgREST 找不到帶 `p_expected_pay_date` 的函式（PGRST202）→ 顯示「預計出帳日期功能尚未啟用，案件未結案，請稍後再試」。**絕不退回呼叫不帶日期的舊函式。**
- 開始處理／退回待處理不帶新參數，套用前後都能用。
- 讀取：沒有 `expectedPayDate` 欄位時當作空字串，不顯示，清單不受影響。

## 套用順序（建議）

1. 確認正式版前端已準備好（`js/fin-pay-date.js`、`js/fin-report.js`、`js/fin-cs-readonly.js`、`admin/fin-report-dashboard.html`、`index.html` 快取字串：`fin-pay-date.js`／`fin-report.js` 為 `-t279pd2`、`fin-cs-readonly.js` 為 `-t279pd1`；後台 `fin-pay-date.js?v=20261231-t279pd2`）。
2. 在 Supabase SQL editor 執行 `apply.sql`（或 `psql -v ON_ERROR_STOP=1 -f apply.sql`）。md5 不符會整個中止、什麼都不改。
3. **立刻**部署正式前端。
   - 第 2～3 步之間：舊前端的「結案／通過」照常成功，只是不會有日期（不會跳對話框）。
   - 若反過來先上前端：所有結案（含豁免類別）都會顯示「預計出帳日期功能尚未啟用，案件未結案」，空窗期無法結案。所以建議 **DB 先、前端緊接著上**。
4. 抽查：
   - 必填類別（例：社宅租金及款項處理）結案 → 對話框紅色 *、不填無法送出；填了 → 前台卡片與明細、後台結案欄出現「預計出帳日期：YYYY/MM/DD」。
   - 豁免類別（例：止付通知）結案 → 對話框「（選填）」，不填可結案，後台不顯示預計出帳日期那一行。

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

## 畫面顯示（已結案）

| 情況 | 後台（結案欄、案件明細、明細表） | 前台卡片／明細、客服唯讀明細 |
| --- | --- | --- |
| 有日期 | 「預計出帳日期：YYYY/MM/DD」 | 同左 |
| 豁免類別、沒日期 | **整行不顯示**（避免「—」看起來像漏填） | 不顯示（原本就只在有日期時顯示） |
| 必填類別、沒日期（T-279 前的舊結案件，或 DB 先上、前端還沒上的空窗期） | 維持原本「預計出帳日期：—」 | 不顯示（維持原本） |

豁免類別的「舊」結案件（T-279 前結案、沒有日期）也屬於「豁免類別、沒日期」，後台同樣不顯示那一行。

## 本機測試

```bash
node /workspace/t279-pay-date/sql/test/run-sql.mjs        # 或 node --test 同一檔
node /workspace/t279-pay-date/sql/test/build-rollback.mjs  # 改 apply.sql 後重產 rollback.sql
```

涵蓋：套用前新前端呼叫（找不到函式、不結案）、md5 不符 apply 中止且完全沒改、未套用就 rollback 中止、各結案入口（bo／finance／admin）不帶日期／null／空白照常結案（存 null）、有帶但格式錯／不存在日期／超出範圍被擋、有日期成功（日期＋備註同一筆 update）、開始處理帶日期被擋、非結案操作（開始處理、退回待處理保留日期並記 log）、重新結案沒帶日期保留原值／有帶覆蓋、舊前端具名參數呼叫結案成功、金流明細表附檔：日期無效不結案不寫檔／不帶日期結案並寫檔、止付通知不帶日期結案、唯讀／無權限仍回原錯誤、止付暫停／取消不受影響、讀取（mine、list_for_finance、bo_list、客服明細、舊件 null、時區不差一天）、權限／owner／SECURITY DEFINER／search_path、無多載、重複套用中止、rollback（md5 精確還原、ACL、保留資料、回原行為、可再套用）、rollback md5 不符中止。
