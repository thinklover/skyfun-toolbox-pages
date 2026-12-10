# 財會專區：止付通知「暫停止付」（pending-fin-stop-pause-20261211）

## 狀態

**未套用，待處長說「套用上正式版」。** 本資料夾只有待套用檔，沒有連線、也沒有在共用 Supabase 執行過任何指令。

- `apply.sql`：新增 `fin_report_pause_stop`、重建 `fin_report_mine`（begin/commit，結尾 `notify pgrst, 'reload schema'`，可重複執行）
- `rollback.sql`：drop `fin_report_pause_stop`，`fin_report_mine` 還原為現行全文（可重複執行）
- 兩檔由 `/workspace/fin-stop-pause-20261211/test/gen-sql.py` 產生：以現行全文為底、精準字串替換，每處 assert 恰好命中 1 次

**套用順序：** 前端（`js/fin-report.js`、`css/fin-report.css`、`admin/fin-report-dashboard.html`、`index.html` 快取字串）可先上；後端還沒套用時，按「確認暫停止付」只會顯示「暫停止付功能尚未啟用（後端更新中）」，不會寫入任何資料。

## 需求

處長 12/11：「財會專區止付新增暫停止付選項」「應該是我通報的案件要直接可以選暫停，不是另外送一筆」。

在財會專區「我通報的案件」裡，**已送出的止付通知**（`issue_type = '止付通知'`）可由**填寫人本人**直接在案件卡上按「暫停止付」，**不是另外開新單**。

## 設計

- **記在 payload，不改 status**：暫停止付寫進 `fin_reports.payload` 的四個鍵：
  - `stopPaused`（jsonb `true`）
  - `stopPausedAt`（UTC ISO 字串，例如 `2026-12-11T06:05:00Z`）
  - `stopPausedBy`（操作人姓名：`toolbox_accounts.name`，沒填姓名就用 username）
  - `stopPauseReason`（去掉頭尾空白，最多 500 字；沒填就存空字串）
- **為什麼 status 不變**：status 沿用 submitted／resubmitted，所以狀態篩選、件數、財務「處理中／通過／退件」與後台結案、退件流程都照舊。「已暫停止付」只是附加的資訊標籤，財務看到後依實際狀況處理。
- **不用新增欄位或改表**：`fin_report_row_json` 本來就回傳完整 payload，財務端（`fin_report_list_for_finance`）和後台（`fin_report_admin_list`）不用改。只有 `fin_report_mine`（行政「我通報的案件」）不回傳 payload，所以要把四欄加進回傳。
- **沒有「取消暫停」**：本次沒做恢復止付功能。視窗說明文字寫明「標記後無法自行取消，如需恢復止付請直接聯絡財務部」。

### 「待處理」對應的 DB status

**「待處理」＝ DB `status` 為 `submitted` 或 `resubmitted`**（`resubmitted` 在前台顯示「已補件・待處理」）；status 是 null 或空字串的舊資料視為 `submitted`。`processing`（處理中）、`rejected`（已退回）、`closed`（已結案）都不能暫停。

## 函式規格

### `public.fin_report_pause_stop(p_token text, p_id bigint, p_reason text default null) returns json`

`language plpgsql security definer set search_path = public`；`revoke all … from public, anon, authenticated` 後 `grant execute … to anon, authenticated`。

檢查順序是登入 → 案件存在 → 填寫人本人 → 類型 → 狀態 → 是否已暫停。這樣不是填寫人的人只會看到「只有填寫人本人可以暫停止付」，看不到案件的其他資訊。

| 條件 | 回傳 |
|---|---|
| `admin_qa_user_id(p_token)` 是 null（未登入、token 無效、已離職帳號） | `{ok:false, error:'請先登入工具箱'}` |
| id 是 null／≤0，或找不到這筆（`select … for update`） | `'找不到此回報單'` |
| `user_id` 是 null（舊資料），或 `user_id ≠ 呼叫者`（代理人、組長、財務、其他人都算） | `'只有填寫人本人可以暫停止付'` |
| `btrim(issue_type) <> '止付通知'` | `'只有止付通知可以暫停止付'` |
| status 不是 submitted／resubmitted | `'只有待處理的止付通知可以暫停止付'` |
| `payload->>'stopPaused' = 'true'` | `'此案件已暫停止付'` |
| 成功 | `{ok:true, row: fin_report_row_json(新列), line:{ok, error, recipients}}` |

- 用 `->>` 做字串比對，就算 payload 是陣列，或 `stopPaused` 是 `"abc"` 這種怪值，也不會 raise。
- 原因用 `left(btrim(coalesce(p_reason,''), E' \t\r\n　'), 500)`，跟需求上寫的 `btrim(…)` 稍有不同：除了半形空白，也去掉頭尾的換行、Tab、全形空白，和前端的 `trim()` 一致。只輸入換行的原因會視為「沒有原因」。
- 只執行 `update … set payload = coalesce(payload,'{}') || jsonb_build_object(…)`。status、reject_*、handled_*、review_note、line_* 都不動。`fin_reports` 沒有 updated_at 或觸發器（已讀過 `supabase/fin-report.sql` 確認）。
- `line.ok` = 沒有錯誤而且 recipients > 0。`line.error` 是推播回傳的錯誤，或例外訊息（前端只顯示中文原因，英文一律顯示「系統發送失敗」）。

### LINE 通知

呼叫 `public.fin_report_push_finance(v_msg)`，對象是後台勾選「收通知」、已綁定 LINE 的在職人員（`line_bindings.notify_fin_report = true`）。這段包在 `begin … exception when others` 子區塊裡，失敗也不影響已寫入的暫停標記。

訊息範例（有原因）：

```
【財會止付通知｜暫停止付】
#1234・止付通知
地址：桃園市中壢區測試路1號
填寫人：王小明
操作人：王小明
暫停時間：2026/12/11 14:05（台北時間）
暫停止付原因：房東已補繳
請財務部先暫停處理此筆止付，詳情請至工具箱「財會專區」查看。
https://toolbox.skyfunsystem.com/
```

沒有原因時，整行「暫停止付原因」會省略（共 8 行）。地址取 `payload.address` 去空白後的前 80 字，空的就顯示「（無地址）」。填寫人依序取 full_name → user_name → 操作人。

### `public.fin_report_mine(p_token text)`（重建）

以現行全文為底，也就是 `pending-fin-reject-notify-20261210/apply.sql` 第 5 段（已套用到共用 DB），只在 `financeFiles` 後面加四欄，其餘一字不改。用 create or replace，ACL 不變。

- `stopPaused`：`coalesce(r.payload->>'stopPaused','') = 'true'`（boolean）
- `stopPausedAt`：已暫停時是 `nullif(payload->>'stopPausedAt','')`，否則是 null
- `stopPausedBy`、`stopPauseReason`：已暫停時取 payload 的值，否則是 `''`

代理人（viaProxy）、組員（viaMember）、管轄地區（viaArea）的視角都看得到暫停資訊，但**只有填寫人本人**會出現按鈕（後端也只認本人）。

## 前端

- **按鈕顯示條件**（`canPauseStop`，只決定要不要顯示，後端會再驗）：止付通知、status 是 submitted／resubmitted、尚未暫停、沒有 viaProxy／viaMember／viaArea。財務全看的人（`mineAll` 而且不是 `leaderHandle`）還要 `nameMatches(userName)`，寫法比照 `canEditRejected`。
- **確認視窗**：站內 `<dialog>`，樣式沿用修改／補件視窗。內容有標題「暫停止付」、說明、選填原因（maxlength 500，顯示字數）、「取消」「確認暫停止付」。送出中會鎖定按鈕、輸入框與關閉，連點也只呼叫一次。後端未套用（PGRST202、could not find the function、schema cache）時顯示「暫停止付功能尚未啟用（後端更新中）」，視窗不關、可以再試。其他錯誤顯示後端的 error 文字。
- **成功後**：就地更新該列，不重抓列表。卡片顯示橘色「已暫停止付」標籤＋「暫停時間：MM/DD HH:mm（操作人）」＋「暫停原因：…」（沒有原因就不顯示這行），按鈕隱藏。提示訊息：
  - recipients > 0：「已標記暫停止付，並已 LINE 通知財務部（N 人）」
  - 其他情況：「已標記暫停止付；LINE 通知未送出（原因：…）」
- **三處同步顯示**：行政介面（mine 最上層欄位）、財會介面（list_for_finance 的 payload）、財務部後台（`admin/fin-report-dashboard.html`）。
- **不顯示英文 key 的做法**：四個 key 從一般 payload 欄位列表中排除（`finPayloadEntries`／後台 `payloadEntries` 的 hide），改用專屬橘色區塊顯示。摘要 CSV（一鍵下載）和後台搜尋文字（`payloadText`）另外輸出中文「暫停止付：已暫停止付／暫停時間／暫停操作人／暫停原因」，所以搜尋「已暫停止付」或暫停原因都找得到。後台狀態欄也會在狀態下方加橘色標籤。狀態與類型篩選不受影響。
- **修改／補件**：四個 key 已加進 `REDIT_HIDDEN_KEYS`，不會成為可編輯欄位，也不會送出。

## 已暫停案件被退件後補件（`fin_report_resubmit_edit`）的結論

讀過 `pending-fin-reject-edit-20261210/apply.sql`（共用 DB 現行 = `db/live_fin_report_resubmit_edit.sql`）的 payload 合併邏輯：**以原 payload 為底，只覆蓋 p_data.payload 裡有送來的純量或字串陣列鍵**，沒送的鍵原樣保留。`editHistory.changed` 也只記錄有送來而且值有變的鍵。

- **正常流程（經由前端）**：前端不會送四個 key，所以 **四鍵原樣保留**，editHistory 差異清單也不會出現它們。補件後 status 變成 resubmitted，但仍是已暫停，本人不能重複暫停（後端回「此案件已暫停止付」）。本機測試已驗證。
- **已知限制**：如果有人繞過前端，直接呼叫 RPC 並在 payload 裡送 `stopPaused:false` 之類的值，**會被覆寫**（但會留在 editHistory 紀錄裡）。能這樣做的人只限 `fin_report_can_edit_rejected` 允許的人（填寫人本人、代理人、組長），而且只能在已退回的狀態下。依本次規格沒有改 `fin_report_resubmit_edit`。要更嚴格的話，之後可以在它的略過清單 `('companyCompare','systemDataPendingFix','editHistory','resubmittedAt')` 加入這四個鍵。

## 驗證（本機 embedded PostgreSQL，非共用 DB；LINE 走 net.http_post stub，不連網）

`bash /workspace/fin-stop-pause-20261211/test/pg-test.sh`（輸出在 `test/pg-test.out`）

- 載入順序：local-stubs → db/live_*.sql → local-stubs-extra → cashflow-files apply → local-stubs-notify → **reject-notify apply（共用 DB 現行，本次基底）** → local-stubs-pause（真實 `fin_report_push_finance`、`notify_fin_report` 欄、`fin_report_can_edit_rejected`）→ 本次 apply 跑兩次 → pg-test.sql → rollback 跑兩次 → 再 apply
- 涵蓋範圍：
  - 填寫人暫停成功（有原因、無原因、只有空白的原因、submitted／resubmitted／空 status）；payload 四鍵正確；status 與 payload 以外的欄位完全不變；原因 trim、500 字截斷
  - 會被擋的情況：代理人、組長、財務、其他人、user_id 為 null 的舊案、非止付通知、processing／rejected／closed、重複暫停、無效／null token、離職帳號、不存在的 id；被擋時 payload 不變、也不發 LINE
  - 檢查順序：非填寫人只會看到「填寫人本人」的訊息
  - ACL：anon／authenticated 可執行 pause_stop，PUBLIC 不行；push_finance 前端不可執行
  - LINE：只送給已勾選的在職財務人員；訊息逐行比對；無綁定、token 空、http raise 時主流程仍成功，recipients=0，資料已寫入
  - mine：暫停前 false、暫停後 true；代理人、組長視角看得到；怪值或陣列 payload 不會 raise
  - list_for_finance 與 row_json 回傳 payload.stopPaused
  - 對已暫停案件，finance_set_status（processing／closed）與 finance_reject 仍可運作
  - 退件後 resubmit_edit 保留四鍵（含上面的已知限制）
  - rollback 後 mine 的 md5 回到 reject-notify 套用後的版本、新函式不存在、ACL 不變；re-apply 後可用
- 前端 jsdom：`test/stoppause.test.js`、`test/dash-stoppause.test.js`；迴歸測試：`test/cfatt.test.js`、`test/redit.test.js`、`test/rnotify.test.js`

## 風險與回滾

- **風險低**：只新增一支 RPC，並在 `fin_report_mine` 的回傳多加四欄。前端對沒有這四欄的舊回傳視為「未暫停」。財務流程與 status 都不變。
- **LINE**：發送失敗不影響標記；前端會提示「LINE 通知未送出（原因：…）」。
- **回滾**：執行 `rollback.sql`，會 drop `fin_report_pause_stop`，並把 `fin_report_mine` 還原為現行全文。**rollback 不清除已寫入 payload 的 stopPaused／stopPausedAt／stopPausedBy／stopPauseReason**（保留紀錄）。前端若未一起回滾，財務端與後台仍會從 payload 顯示「已暫停止付」；行政「我通報的案件」則因 mine 不再回傳四欄而不顯示。按鈕會出現在尚未暫停的案件上，但按下只會顯示「暫停止付功能尚未啟用（後端更新中）」。如果要連資料一起清除，需要另外執行 `update public.fin_reports set payload = payload - 'stopPaused' - 'stopPausedAt' - 'stopPausedBy' - 'stopPauseReason' where payload ? 'stopPaused';`（不建議，會遺失紀錄）。
