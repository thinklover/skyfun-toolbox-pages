# 已套用（2026-12-30）— T-126 財會專區：紀錄每次退件與補件時間

為倢 12/30：「財會專區新增紀錄每次退件跟補件時間」。

**狀態：資料庫已於 2026-12-30 套用 `apply.sql`。** 為倢已核准上正式版；正式版前端（`js/fin-history.js`、`js/fin-report.js`、`admin/fin-report-dashboard.html`）只顯示真實案件歷程。
正式版已移除測試版的「查看示意歷程」按鈕與示意資料（整段從程式碼刪除，不是靠網域隱藏），任何網域都不會出現。
各 `.sql` 檔保留當時內容（開頭「草稿，未執行」字樣為原始紀錄，未改動）。前端在 RPC 不存在時仍會安全降級（見最下方），作為保險。

## 檔案
| 檔案 | 用途 |
|---|---|
| `apply.sql` | 必要。新增表＋觸發器＋讀取 RPC。可重複執行；`begin/commit`，結尾 `notify pgrst, 'reload schema'`。 |
| `rollback.sql` | 只刪本次新增的 2 個 trigger、4 個函式、1 張表。**會刪掉已記錄的全部歷程**，請先備份（檔內有指令）。 |
| `backfill.sql` | 選用。把舊資料回填成歷程（標為舊資料）。不在 apply 必要流程內。 |
| `backfill-rollback.sql` | 回填還原：只刪 `source = 'backfill'` 的列，觸發器記錄的保留。 |
| `test/*`、`../test-sql.sh` | 本機暫存 PostgreSQL 測試（見「測試」）。 |

repo 內副本：`wt/supabase/pending-t126-fin-history/`（內容相同）。

## 設計：不改任何既有函式，只在 fin_reports 掛 AFTER trigger
既有函式（`fin_report_*` 共 78 個）全文、回傳格式、狀態流程、編輯權限一律不動（測試以 md5 比對 apply 前後、rollback 後都一致）。
觸發器涵蓋前台、後台、admin 舊路徑、舊補件表單（originSerial）與獨立 Worker `skyfun-finance-edit` 直接 PATCH payload。

### 新物件
| 物件 | 說明 | 權限 |
|---|---|---|
| `public.fin_report_history` | `report_id, kind, at, actor, reason, note, from_status, to_status, source, legacy_key`。不存 payload、銀行帳號或任何欄位值。 | RLS 開、無 policy；revoke public/anon/authenticated（含 sequence） |
| `fin_report_history_capture()` | trigger 函式（security definer，`search_path=public`）。 | revoke public/anon/authenticated |
| trigger `fin_report_history_ins` | `after insert` → 送出。 | — |
| trigger `fin_report_history_upd` | `after update`，`WHEN` 只在 status／rejected_at／payload.editHistory／payload.statusResetLog 有變時才進函式（line_error、附件、緊急聯絡人等更新完全不進）。 | — |
| `fin_report_history_rows(bigint)` | 內部：組 JSON，第幾次退件／補件在讀取時依時間計算。 | revoke public/anon/authenticated |
| `fin_report_history_list(p_token, p_id)` | 前台讀取。 | anon, authenticated（靠 token） |
| `fin_report_bo_history_list(p_token, p_id)` | 財會後台讀取。 | anon, authenticated（靠 token） |

### 觸發器判斷（每次 update 最多一筆）
| 情況 | kind | 操作人來源（同一個 update 寫的，才可信） |
|---|---|---|
| 狀態變 rejected，或 rejected_at 改變 | `reject`（第 N 次退件） | `rejected_by`（admin 版為「財務後台」）；原因 `reject_reason` |
| rejected → resubmitted，且 editHistory 最後一筆是新的、沒有 kind | `resubmit`（第 N 次補件）= `fin_report_resubmit_edit` | editHistory 最後一筆的 `by`；說明 `note` |
| rejected → resubmitted，editHistory 沒變 | `resubmit` = `fin_report_submit` 舊補件路徑 | 同交易剛 insert 的新單（payload.originSerial＝本單、同 user_id）的填寫人；note 記新單號。找不到 → 未記錄 |
| → processing | `processing`（開始處理） | **未記錄**（現行函式不存操作人；不沿用 handled_by） |
| → closed | `close`（結案） | handled_at 同時變更時才採 handled_by／review_note，否則未記錄 |
| → submitted | `reset`（退回待處理） | statusResetLog 最後一筆是新的才採 by／note，否則未記錄 |
| 其他狀態變化 | `status` | 未記錄 |
| 狀態不變、editHistory 新增 kind='pending-edit' | `edit`（修改案件，**不計補件次數**）= Worker `/pending-edit/save` | 該筆 `by` |
| 其他 | 不寫 | — |

editHistory 只比「最後一筆」：既有函式與 Worker 都只保留最後 10 筆，比長度不可靠。`at` 一律用 `now()`（退件用 `rejected_at`）。

### 例外處理的取捨
觸發器整段包在 `begin … exception when others then raise warning … end`：歷程只是紀錄，**任何錯誤都不能讓送件、退件、補件、結案失敗**。
代價：極端情況（例如未預期的資料、表被鎖定之外的錯誤）會漏記該筆，但 Postgres log 會留下 `T-126 fin_report_history_capture 略過 #id` warning。
所有 payload 讀取都用 `->`／`->>`／`jsonb_typeof`，payload 是字串、陣列、null、editHistory 不是陣列等都不會 raise（測試涵蓋）。trigger 函式為 security definer，Worker 以 service_role 更新時也能寫入歷程，呼叫者本身不需要歷程表權限。

### 讀取權限（不擴大）
- **前台** `fin_report_history_list`：登入 → 排除名單（`fin_report_cs_finance_denied`）擋 → 客服唯讀帳號（`fin_report_cs_readonly_user`）一律不提供 → 用**同一個 token** 呼叫既有 `fin_report_mine`，沒有再呼叫 `fin_report_list_for_finance(p_token, 1000)`（函式內部自己限制 300／1000 筆與身分），**該案出現在其中才回歷程**，所以可見範圍與現在完全一樣。看不到回 `not_found`（不洩漏案件是否存在以外的資訊）。
  - 取捨：每次展開會在資料庫內執行一次 mine（必要時再一次 list_for_finance），只發生在使用者展開明細時，不經網路回傳那些列，換來「權限規則零重複、零漂移」。
- **後台** `fin_report_bo_history_list`：與 `fin_report_bo_list` 同一道門 `fin_report_bo_gate_view`（財務部＋簡為倢／邱奕棋／黃怡婷＋唯讀後台陳柏勳／賴言甫；排除名單擋），後台本來就看得到全部案件。另加客服唯讀帳號保險檢查。
- 客服唯讀畫面 `js/fin-cs-readonly.js` 維持原樣（不顯示歷程），也就不會超出 `fin_report_cs_readonly_detail` 的資料。
- 歷程欄位：時間、操作人姓名、退件原因、補件／結案／退回說明。退件原因與 rejected_by 前台原本就會顯示；補件人是 editHistory 的 by（原本在 payload 內）。

### 刪除案件
`report_id … references fin_reports(id) on delete cascade`：任何刪除路徑（本人刪除、組長刪重複件、後台刪除）都會一併刪掉歷程，與附件 `fin_report_files` 的處理一致；組長刪重複件另有既有的 `fin_report_dup_delete_log` 快照。不留孤兒歷程，也不會因外鍵擋下既有刪除。

## 舊資料回填評估（backfill.sql，選用）
現有資料（`db/stats*.json`，377 案）：
- `rejected_at/rejected_by/reject_reason` 只有最後一次（153 案）；實際退件次數 249（53 案多次退件）。
- `payload.editHistory`：補件 194 筆，每筆有 at、by、rejectedAt、rejectReason；pending-edit 4 筆；每案最多 6 筆（未被 10 筆上限截掉）。
- `statusResetLog`：17 案。
- 開始處理：沒有時間 → 無法回填。舊補件表單 originSerial：0 案 → 不回填。

回填規則：
- 退件：目前那次＋每筆補件記錄的 rejectedAt／rejectReason，同案同時間只留一筆。**只有與目前 rejected_at 同時間的那次知道退件人**，更早的退件人記為未記錄（null），不猜。
- 補件／修改案件：editHistory 的 at／by／note（kind 空＝補件，pending-edit＝修改案件）。
- 退回待處理：statusResetLog；結案：目前 closed 的 handled_at／handled_by／review_note。
- 全部 `source='backfill'`、`legacy_key` 唯一 → 前端顯示「舊資料」；重跑不重複。
- **與觸發器不重複**：每案以「第一筆觸發器歷程的時間」為界，界線之後的事件一律不回填（statusResetLog 時間只到秒，多留 1 秒）。所以 apply 與 backfill 之間發生的事件只會有觸發器那一筆。
- 還原：`backfill-rollback.sql`（只刪 source='backfill'）。

## 回滾
`rollback.sql`：drop 2 trigger → 4 函式 → 表。不動既有函式、欄位、案件。**會刪掉所有已記錄歷程**，執行前請先
`create table public.fin_report_history_bak_t126 as select * from public.fin_report_history;`（或匯出 CSV）。

## 建議套用順序
1. 備份（非必要，表是新的）。2. `apply.sql`。3. 前端上線（前端在 SQL 前或後上線都安全）。4. 視需要 `backfill.sql`。

## 前端在 SQL 未套用時
RPC 不存在（PGRST202／404）→ 歷程區顯示「案件歷程功能尚未啟用（資料庫待更新），以下只是目前已知的最後一次資料，不是完整歷程」，並列出該列已知的送出／最後一次退件／最後一次補件；其他錯誤顯示「暫時無法載入」。原本畫面、列表、登入卡都不受影響。

## 測試
`bash /workspace/t126-history/test-sql.sh`：建立全新的本機暫存 PostgreSQL（/tmp 下 unix socket、不開 TCP），載入 `db/live-functions.sql` 原文（LINE 推播函式以 stub 取代，不送任何通知），依序測：
套用前舊資料 → apply（兩次）→ 送出→退件→補件→再退件→再補件→一般修改（service_role 模擬 Worker）→處理中→結案、無關更新不寫、舊補件路徑、退回待處理、格式怪 payload、歷程寫入失敗不影響退件、讀取權限（本人／財務／路人／客服唯讀／排除名單／未登入／後台／唯讀後台）、表與函式權限、刪除 cascade → backfill（兩次）→ backfill-rollback → rollback（兩次）→ 既有函式 md5 不變、rollback 後流程照常。
本機沒有 initdb 時改用本機 PGlite（WASM 版 PostgreSQL 17，記憶體內、不連網）逐句執行同一批 SQL。
