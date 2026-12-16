# pending-t150-zone-access-20261217（尚未套用）

處長 12/16 23:38（T-150）＋12/17 00:20 修正：
- 陳柏勳：工具箱全部專區。
- 賴言甫：總經理室專區、業務主管專區以外的專區都可進，專區內工具要能用。
- **兩人在財會都只能看**（12/17 00:20）：財會後台「可看」和「可處理」分開。

帳號查核（2026-12-17）：兩人帳號都在、啟用中；陳柏勳 team＝總經理室，賴言甫 team＝客服部。

## apply.sql
| 函式 | 改法 |
|---|---|
| fin_report_can_approve_reject | **不動**（處理名單：財務部＋簡為倢／黃怡婷／邱奕棋；不加兩人）→ set_status／reject／delete／cancel_stop／set_files／prepare_upload／emergency contacts／set_line_notify 都由 fin_report_bo_gate 擋下 |
| fin_report_can_view_backoffice（新） | 可看名單＝可處理者＋陳柏勳＋賴言甫（限啟用帳號） |
| fin_report_bo_gate_view（新） | 唯讀讀取用門禁，回傳 readOnly（不在處理名單＝true） |
| fin_report_bo_list、fin_report_bo_line_list | 門禁改用 fin_report_bo_gate_view，回傳多 readOnly |
| fin_report_can_view_all、fin_report_is_finance | 加兩人（前台財會「看全部」、財務檢視；處理動作另外被 fin_report_can_approve_reject 擋） |
| hr_report_is_finance | 加兩人（人資回報只有讀取：清單、檔案網址，沒有處理動作） |
| rentmgr_zone_ok | 加兩人 |
| admin_qa_can_participate | 加兩人（行政周會提問／回答；模擬系統也用） |
| escrow_handover_scope | 只加陳柏勳（賴言甫是客服部，原本就有） |

新函式不開放 anon／authenticated 直接呼叫（比照 fin_report_bo_gate）；既有函式用 create or replace，grant 不變。
後台頁面（admin/fin-report-dashboard.html）：bo_list 回 readOnly=true 時隱藏所有處理按鈕、顯示「唯讀」，前端也擋寫入 RPC。SQL 未套用前，兩人進後台會被擋（forbidden），不會多出權限。

## rollback.sql
套用前從線上匯出的 8 個既有函式原定義（can_view_all、is_finance、hr_report_is_finance、rentmgr_zone_ok、admin_qa_can_participate、escrow_handover_scope、bo_list、bo_line_list），並 drop 兩個新函式（先還原 bo_list／bo_line_list 再 drop）。

## Worker 補丁（只準備、未部署）
- worker-skyfun-arrears-rpa-escrow.patch：ESCROW_ALL_VIEWERS 加 陳柏勳。基底：/workspace/arrears-exact-20261214/new/index.js（sha1 前 12 碼 a2def217a286）；部署前確認線上版本與基底一致。
- worker-skyfun-mgr-report.patch：社宅管報 FULL_ACCESS 加 陳柏勳。基底：repo workers/skyfun-mgr-report/src/worker.js（a59170b 版）。

## 未改（指定管理員的操作權，不是進專區）
行事曆編輯、組織圖編輯、計分表／會議計分編輯名單、註銷審核、行政點數審核、AI婷婷人工回覆與知識庫門禁、服務之星發獎、帳號停用、月結、通知設定。
