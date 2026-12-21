# 財會專區：營業處長看自己營業處的案件；趙韋竣、陳佩嬋、陳志誠 比照營業處經理（2026-12-18，未套用）

## 需求（處長 為倢）
> 「財會專區營業處長要可以看到他們自己營業處的案件 然後檢查一下趙韋竣 陳佩嬋 陳志誠 他們的權限要跟營業處經理一樣 這裡沒有趙偉俊」

系統內正確姓名為「趙韋竣」（不是「趙偉俊」）。

## 白話摘要
- **營業處長進得了財會專區**：營業處經理、處經理、儲備處經理、儲備營業處經理，以及趙韋竣、陳佩嬋、陳志誠，首頁會出現財會專區入口（**人資專區不開**）。
- **看得到自己營業處的案件**：「我通報的案件」除了原本本人／代理人／組員／管轄地區的案件，再加上「案件營業處＝自己的營業處」的同仁案件，詳情顯示「填寫人：OOO（本營業處）」。
- **只能看、不能代改**：本營業處同仁的案件，營業處長不能代改退回件、不能代按暫停止付、不能刪除（後端 `fin_report_can_touch` 等權限函式完全不動）。
- **三人比照營業處經理**：
  - 趙韋竣現在職稱空白（team＝高一處），所以進不去任何主管專區。本次補上職稱「營業處經理」（只在職稱仍空白時才補）。
  - 陳佩嬋、陳志誠（南一處・儲備處經理）：前端本來就算主管，但後端幾支只認「營業處經理」的函式漏掉他們，本次補上。

## 現況（套用前已查明）
| 姓名 | team | job_title |
|---|---|---|
| 趙韋竣 | 高一處 | （空白） |
| 陳佩嬋 | 南一處 | 儲備處經理 |
| 陳志誠 | 南一處 | 儲備處經理 |

## 檔案說明
- `apply.sql`（單一交易、可重複執行，結尾 `notify pgrst, 'reload schema'`）
  1. `toolbox_accounts`：趙韋竣空白職稱補為「營業處經理」。
  2. 新增內部函式 `fin_report_manager_office(uuid)`：營業處長（含比照名單、非工讀生、team 非空白）回傳去空白後的營業處，否則回 `''`。前端不能直接呼叫（revoke public／anon／authenticated）。
  3. `fin_report_mine`：沿用現行全部欄位（含 stopPaused*、officeClient），範圍加上本營業處、上限 80 → 150 筆、本營業處列標 `viaOffice: true`、頂層回傳 `managerOffice`。
  4. 三人比照營業處經理：
     - `toolbox_doc_ack_audience()`：閱畢知悉應閱名單納入三人（仍排除指定 6 人）。
     - `biz_system_change_role(uuid)`：系統欄位更改通報角色 → manager。
     - `biz_system_change_managers(text)`：修改人（處長）下拉名單納入三人。
     - `biz_system_change_is_allowed_modifier(text, text)`：送出／重送驗證修改人時一併納入（否則下拉選得到陳佩嬋、陳志誠，送出卻被擋「修改人必須是營業處經理」）。
     - `admin_points_office_managers()`：行政點數營業處經理對照（租約到期提醒等 LINE 通知的處長名單）納入三人。**注意：南一處會多出陳佩嬋、陳志誠兩位收件人。**
     - `admin_org_biz_supervisor(text)`：業務主管專區人力名冊代理人／辦公室地點可編輯者納入三人。
     - `escrow_handover_scope(text)`：處長代管案件移轉納入三人。
  - 不動：`fin_report_can_touch`、`fin_report_can_edit_rejected`、`fin_report_delete_own`、`fin_report_pause_stop`、`fin_report_in_scope`、`lockdown-legacy-secret.sql`。
  - ACL：`create or replace` 保留既有權限；`fin_report_mine`、`biz_system_change_managers` 照舊 grant anon／authenticated；內部函式維持 revoke；`biz_system_change_role`、`biz_system_change_is_allowed_modifier` 不另下 grant（維持線上現況）。
- `rollback.sql`：上述函式全部還原為套用前版本、`drop function if exists fin_report_manager_office(uuid)`、趙韋竣職稱還原為空白（只還原「營業處經理」）。
- 前端對應修改：`js/toolbox-auth.js`（`isBranchManagerOrEquiv`）、`js/fin-report.js`（`viaOffice` 唯讀）、`js/doc-ack.js`（降級判斷納入三人）、`functions/api/subsidy-notices.js` 與 `workers/skyfun-toolbox-api/src/subsidy-notices.js`（行政專區權限納入三人）。前端在 SQL 套用前即可上線：財會專區入口會出現，但「本營業處」案件要等 SQL 套用後才看得到。

## 套用步驟
> 共用資料庫（xpbownhiedurytlyqszu）測試站與正式站共用，**需處長明確說「套用」才可執行**。

1. 先確認相依的待套用檔已套用（本檔以其版本為底）：
   - `supabase/pending-doc-ack-20261217/apply.sql`（v2，`toolbox_doc_ack_audience`）
   - `supabase/pending-biz-org-edit-20261218/apply.sql`（`admin_org_biz_supervisor`）
   若尚未套用，請先套用它們，或與處長確認後再一起套用。
2. 用 `pg_get_functiondef` 比對線上 `fin_report_mine`、`biz_system_change_role`、`biz_system_change_managers`、`biz_system_change_is_allowed_modifier`、`admin_points_office_managers`、`escrow_handover_scope` 與 `rollback.sql` 內容一致（無漂移）。
3. 執行 `apply.sql`。
4. 唯讀驗證：
   - `select name, team, job_title from toolbox_accounts where name in ('趙韋竣','陳佩嬋','陳志誠');` → 趙韋竣職稱為營業處經理。
   - `select public.fin_report_manager_office(id) from toolbox_accounts where name in ('趙韋竣','陳佩嬋','陳志誠');` → 高一處／南一處／南一處。
   - 一般業務帳號 `fin_report_manager_office` 回 `''`；`fin_report_mine` 結果與套用前相同（不含 viaOffice）。
   - anon 無法執行 `fin_report_manager_office`。

## 回滾步驟
1. 執行 `rollback.sql`（單一交易）。
2. 確認 `fin_report_manager_office` 已不存在、`fin_report_mine` 不再回傳 `managerOffice`、趙韋竣職稱回到空白。
3. 前端不需回滾也安全（`viaOffice` 不出現時行為與舊版相同）；若要連財會專區入口一併收回，需還原 `js/toolbox-auth.js`。

## 測試結果
- 前端（jsdom，node --test test/*.test.mjs）：122/122 全過，其中新增 test/fin-manager-scope.test.mjs 12 項；網頁內嵌 script 檢查 0 失敗。
- 資料庫（本機 PGlite 暫時資料庫，不連共用 DB）：apply×2、趙韋竣補職稱、營業處長與三人只看得到自己營業處案件（viaOffice=true）、一般業務只看自己案件、財務全域不受影響、強制閱畢名單／系統異動／點數處長通知／業務主管專區／處長移轉表皆與營業處經理一致、rollback×2 與 re-apply，共 19/19 通過。
- 共用 Supabase 尚未套用。
