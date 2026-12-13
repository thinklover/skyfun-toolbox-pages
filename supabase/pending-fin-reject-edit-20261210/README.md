# 財會專區：「已退回」案件直接「修改／補件」

## 狀態

**未套用，待處長說「套用」。**（本目錄只有 SQL 檔；未連線、未執行於共用資料庫。只在本機暫時 PostgreSQL 17 驗證過）

## 需求

處長 12/10 15:25：

> 直接在已退回那邊加按鈕讓他們修改補件

同仁反映財務退件後，在「已退回」案件裡找不到可以修改的地方。要在已退回案件上直接有按鈕，點了就能修改欄位、補傳附件，送出後原案回到財務「待處理案件」（status＝`resubmitted`，前端顯示「已補件・待處理」）。

## 現況盤查

- 共用 Supabase 現行 `fin_report_submit`＝`supabase/fin-report-company-compare.sql`（body md5 一致）：**只會新增一筆新單，不會把原退件單改成 `resubmitted`**。
  舊版 `supabase/fin-report-cashflow-issue-type.sql` 有翻轉那段，被 company-compare 版覆蓋（迴歸）。所以舊「補件」流程送出後原單仍停在 `rejected`。
- 前端舊「補件與資料查詢」表單已在 commit 18a9f1b（「補件改為僅金流明細表調閱申請」）拿掉：index.html 已沒有 `#fin-origin-address`／`#fin-origin-serial`，
  `lookupRejectedOrigin()` 仍在 js 但沒有入口；`collectPayload()` 也不再送 `originSerial`。也就是說**目前前台其實沒有任何補件入口**，這正是同仁找不到的原因。
  （本次前端不動這些既有程式；首頁說明文字「請至『補件與資料查詢』重新送件」也未改，建議之後另行更新。）
- 一般填寫人用 `fin_report_mine`（無 payload／files）；財務／小組長用 `fin_report_list_for_finance`（有 payload、files 與 viaProxy／viaMember／viaArea）。
  所以「修改／補件」視窗一律另外呼叫 `fin_report_get_for_edit` 取完整資料。

## 函式（apply.sql）

| 函式 | 權限 | 說明 |
|---|---|---|
| `fin_report_can_edit_rejected(p_uid uuid, p_row fin_reports) returns boolean` | security definer、stable；`revoke all from public, anon, authenticated` | 內部判斷（見下方規則） |
| `fin_report_get_for_edit(p_token text, p_id bigint) returns json` | grant execute to anon, authenticated | 登入驗證 → 找不到「找不到此回報單」→ 非 rejected「此案件目前不是退件狀態，無法修改補件」→ 無權限「只有填寫人本人、代理人或組長可以修改補件」→ `{ok:true,row:fin_report_row_json(r)}`（含 payload、files、rejectReason、rejectedAt、rejectedBy） |
| `fin_report_resubmit_edit(p_token text, p_id bigint, p_data jsonb) returns json` | grant execute to anon, authenticated | `select … for update` 後同樣檢查；合併 payload、增刪附件、寫 editHistory、status 改 `resubmitted`、推播財務 |
| `fin_report_submit`（修迴歸） | 不變 | 現行全文一字不改，只加 originSerial 翻轉一段（見下方 DB 比對） |

### 權限規則（伺服器）

可修改＝案件 `status='rejected'`、`user_id` 不為 null、呼叫者帳號在職（`toolbox_accounts.status='active'`），且符合其一：

1. 填寫人本人（`user_id = 呼叫者`）
2. 填寫人是呼叫者的代理對象（填寫人帳號姓名去空白 ∈ `fin_report_proxy_names(呼叫者)`；組織圖代理是雙向的）
3. 填寫人是呼叫者的組員（填寫人帳號姓名去空白 ∈ `fin_report_leader_members(呼叫者)`）

**管轄地區（viaArea）只能看不能改**；財務部、總經理室、簡為倢／黃怡婷／邱奕棋**不因** `fin_report_can_view_all` 自動可改（他們是退件的人），只有自己填的案件可以改。

### `fin_report_resubmit_edit` 細節

- `p_data = {payload:{…}, removeFileIds:[…], files:[{path,url,name,kind}…], note:'…'}`
- 全部輸入先驗證，驗證通過才寫資料（plpgsql 回傳錯誤 json 時交易仍會 commit，所以不能「先刪後驗」）。
- payload：以原 payload 為底，只覆蓋純量欄位（string left 500／number／boolean／字串陣列最多 30 個、每個 left 100）。
  `companyCompare`、`systemDataPendingFix`、`editHistory`、`resubmittedAt`、任何 object／null 值、含非字串元素的陣列、不合 `^[A-Za-z][A-Za-z0-9_]{0,60}$` 的 key 一律忽略；原值是 object 的 key 也不會被純量覆蓋。
  新舊值轉文字（陣列用「、」連接）相同就不覆蓋、不算修改。
- changed：`{key,from,to}`（from/to left 200，最多記 60 筆；LINE 訊息的「修改欄位 N 項」是實際件數）。
- 附件：`removeFileIds` 只刪屬於這張單的 `fin_report_files`；新增附件 url 必須以 `https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/` 開頭（否則「附件網址不正確」）、一次最多 8 個、name left 120、kind 只有 image／file；異動後總數 > 40 回錯。
- 至少要有：欄位被改、新增附件、**移除附件**、或 note 非空，否則「請修改欄位或補傳附件，再按送出」。
  （規格原本只列前三者；為了跟前端「只移除錯的附件也可送出」一致，伺服器也接受只移除附件。）
- `payload.editHistory` append `{at, by(呼叫者姓名), rejectReason, rejectedAt, note, changed, addedFiles, removedFiles}`，只留最後 10 筆；`payload.resubmittedAt`＝現在。
- `update fin_reports set payload=…, status='resubmitted'`；`reject_reason／rejected_at／rejected_by`、`handled_*`、`line_*` 都不動（前端只有 status＝rejected 才顯示退件原因，不受影響；財務仍可從 editHistory 看到前次退件原因）。
- 推播：`fin_report_push_finance('【財務回報・退件補件】#id 類型\n地址…\n填表人…\n修改欄位：N 項；新增附件：M 個\n補件說明…\n時間…\n請至工具箱後台查看…')`，包在 `begin … exception when others`，推播失敗不影響補件（`line.error` 會帶錯誤）。
- 回傳 `{ok:true,id,status:'resubmitted',row,line:{ok,recipients,error}}`。

### DB 比對：`fin_report_submit` 與現行的差異

以 `supabase/fin-report-company-compare.sql` 第 4–145 行（＝ `/workspace/fin-reject-edit-20261210/db/submit.live.sql`，兩檔 diff 為空）為底，apply.sql 內的函式與現行 diff **只有**在附件 `insert … end loop;` 之後、`v_msg := format(` 之前加的這段（本機套用後 `pg_proc.prosrc` 的 diff 也只有這 10 行）：

```sql
  -- 12/10 修迴歸：舊「補件」表單（payload.originSerial＝原退件單號）送出時，把填寫人本人的原退件單改為 resubmitted
  if coalesce(v_payload->>'originSerial', '') ~ '^[0-9]+$'
     and length(v_payload->>'originSerial') <= 18 then
    update public.fin_reports
       set status = 'resubmitted'
     where id = (v_payload->>'originSerial')::bigint
       and status = 'rejected'
       and user_id = v_uid;
  end if;
```

只有填寫人本人、原單仍是 rejected 才翻轉；找不到就略過不報錯。（目前前端已不送 originSerial，這段只對仍開著舊版頁面的人或日後恢復舊表單時有作用。）

rollback.sql：drop 三個新函式，`fin_report_submit` 用 `create or replace` 貼回現行全文（本機驗證 rollback 後 `prosrc` 與 `pg_get_functiondef` 的 md5 都和現行相同）。

## 前端（js/fin-report.js、css/fin-report.css，快取 `…-redit1`）

- `canEditRejected(r)`：status＝rejected 且非 viaArea；viaProxy／viaMember → 顯示；財務全看者（`state.mineAll && !state.leaderHandle`）只有 `nameMatches(r.userName)` 本人；其餘（`fin_report_mine` 的一般填寫人、小組長自己的）顯示。伺服器仍會再驗。
- `renderCaseList`：有權限的已退回卡片在退件原因下方顯示主色按鈕「修改／補件」與小字；沒權限的保留原句「已退回填寫人；補件重新送出後會回到財務待處理。」。
- `onCaseListClick`：`edit-rejected` 放在 `canHandleRow` 之前並自己再檢查 `canEditRejected`。
- 視窗：`<dialog id="fin-redit-modal">` 動態建立、append 到 `#page-finance`、`showModal()`（最上層，不被右下角浮動按鈕擋住）；退件原因區塊、可編輯欄位（date／textarea／是否下拉／「、」陣列／text；唯讀 originSerial、originAddress；隱藏 companyCompare 等）、既有附件移除勾選、補傳附件（獨立 `state.reditFiles`，不動 `state.files`）、補件說明、送出／取消。
- 後端未套用時（PGRST202／Could not find the function／does not exist）顯示「修改補件功能尚未啟用（後端更新中），請先聯絡財務部協助處理」。
  （規格原句要使用者改用「補件與資料查詢」表單，但該表單前台已不存在，故改成請洽財務部。）

## 本機測試結果（2026-12-10，本機暫時 PostgreSQL 17.7，不是共用 DB）

環境：`/workspace/fin-reject-edit-20261210/pg`（unix socket `/tmp/finpg`、port 54329），`db/local-stubs.sql` → `db/submit.live.sql` → `apply.sql`（執行兩次確認可重跑）→ `test/pg-test.sql` → `rollback.sql`（執行兩次）。
測試檔在 `/workspace/fin-reject-edit-20261210/test/pg-test.sh`、`pg-test.sql`（未放進 worktree）。測完已停止並刪除 cluster。

```
PASS perm: anon 不可執行 can_edit_rejected
PASS perm: authenticated 不可執行 can_edit_rejected
PASS perm: anon 可執行 get_for_edit
PASS perm: authenticated 可執行 resubmit_edit
PASS perm: can_edit_rejected 是 security definer
PASS can_edit: 本人 → true
PASS can_edit: 代理人（姓名含空白）→ true
PASS can_edit: 組長 → true
PASS can_edit: 無關者 → false
PASS can_edit: 財務部（非填寫人）→ false
PASS can_edit: 簡為倢（can_view_all）→ false
PASS can_edit: 財務部本人案件 → true
PASS can_edit: 離職帳號（李另一的代理人）→ false
PASS can_edit: 本人但非 rejected → false
PASS can_edit: user_id 為 null → false
PASS can_edit: 組長對非組員案件 → false
PASS get: 未登入
PASS get: 離職帳號視為未登入
PASS get: 找不到
PASS get: 非 rejected
PASS get: 無關者被拒
PASS get: 財務部被拒
PASS get: 本人成功
PASS get: 代理人成功
PASS get: 組長成功
PASS resubmit: 未登入
PASS resubmit: 找不到
PASS resubmit: 非 rejected
PASS resubmit: 無關者被拒
PASS resubmit: 財務部被拒
PASS resubmit: 空修改被拒（值相同、物件、companyCompare）
PASS resubmit: 附件網址不正確（別的網域）
PASS resubmit: 附件網址不正確（缺 url）
PASS resubmit: 一次超過 8 個附件被拒
PASS resubmit: 附件總數超過 40 被拒
PASS resubmit: 被拒後資料未變（101 仍 rejected、附件 2 個、無 editHistory、LINE 0 筆）
PASS ok: 回傳 ok/status/row/line
PASS ok: status=resubmitted，reject_reason／rejected_at／rejected_by 保留，handled_*／line_* 不動
PASS ok: 純量欄位合併（landlord、hasRoommate、receivable、refundDate）
PASS ok: 字串 left 500
PASS ok: 陣列最多 30
PASS ok: companyCompare 原樣保留
PASS ok: systemDataPendingFix 不可改
PASS ok: object/null/壞 key/混合陣列 被忽略；原 object 欄位不被純量覆蓋
PASS ok: editHistory 1 筆、內容正確
PASS ok: changed 內容（hasRoommate true→false、receivable 用「、」）
PASS ok: resubmittedAt 有
PASS ok: removeFileIds 只刪本案（1001 刪、1002 留、1003 別案留）
PASS ok: 新附件寫入
PASS ok: stub_line_log 一筆，訊息含單號、地址、修改 6 項、新增附件 1 個、說明
PASS ok: 第二次再送被拒（已非 rejected）
PASS ok: get_for_edit 對 resubmitted 被拒
PASS leader: 只填說明成功
PASS leader: editHistory 只留 10 筆、最後一筆是組長
PASS 只移除附件：李另一移除 1003 成功
PASS 只移除附件：1003 已刪、103 resubmitted、removedFiles=1
PASS push 失敗：補件仍成功、line.error 有值
PASS push 失敗：105 已 resubmitted 且 address 已改
PASS 財務本人案件：財務部本人可補件
PASS submit: 本人帶 originSerial=106 → 新單成功
PASS submit: 本人 → 原單 106 翻成 resubmitted
PASS submit: 他人帶 originSerial=107 → 新單成功
PASS submit: 他人 → 107 不翻轉
PASS submit: 本人帶 originSerial=102（submitted）成功
PASS submit: 102 非 rejected → 不變
PASS submit: originSerial 非數字／過長／不存在 → 不報錯
PASS submit: 未比對的社宅仍被擋（原邏輯不變）
PASS submit: 被擋時 107 仍 rejected
PASS rollback: 三個新函式不存在
PASS rollback: fin_report_submit prosrc md5 與現行相同
PASS rollback: fin_report_submit pg_get_functiondef md5 與現行相同
PASS rollback 後 submit 帶 originSerial 不再翻轉
合計 72 項：PASS 72、FAIL 0
```

前端：`node --check js/fin-report.js` 通過；jsdom 測試 103 項全過（`test/redit.test.js`）；舊的 approve-perm2 測試在改前／改後輸出完全相同；
Playwright（Chrome，外部網址全擋）截圖在 `/workspace/fin-reject-edit-20261210/shots/`（1280 與 390 寬：已退回案件卡、視窗上半、視窗下半）。
