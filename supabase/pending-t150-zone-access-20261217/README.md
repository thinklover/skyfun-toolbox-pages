# pending-t150-zone-access-20261217（尚未套用）

處長 12/16 23:38（T-150）：
- 陳柏勳：工具箱全部專區（比照全區開通名單 簡為倢／邱奕棋／黃怡婷）。
- 賴言甫：總經理室專區、業務主管專區以外的專區都可以進，且專區內的工具要能用。

帳號查核（2026-12-17）：兩人帳號都在、啟用中；陳柏勳 team＝總經理室，賴言甫 team＝客服部。判定用「姓名＋帳號啟用」（比照現有做法）。

## apply.sql（只加姓名，其他條件不動；create or replace 不改既有 grant）
| 函式 | 用在哪 | 改法 |
|---|---|---|
| fin_report_can_approve_reject | 財會後台 fin_report_bo_gate、後台處理／退件 | 加 陳柏勳、賴言甫 |
| fin_report_can_view_all | 財會專區看全部案件 | 加 陳柏勳、賴言甫 |
| fin_report_is_finance | 財會專區財務檢視 | 加 陳柏勳、賴言甫 |
| hr_report_is_finance | 人資回報財務端清單 | 加 陳柏勳、賴言甫 |
| rentmgr_zone_ok | 租管師專區工具（修繕綁定編輯等） | 加 陳柏勳、賴言甫 |
| admin_qa_can_participate | 行政專區「行政周會」提問／回答（模擬系統 sim_obj_can_use 也引用） | 加 陳柏勳、賴言甫（限啟用帳號） |
| escrow_handover_scope | 業務主管專區「處長代管案件移轉」看全部處長 | 只加 陳柏勳（賴言甫是客服部，原本就有） |

注意：fin_report_can_approve_reject 一加，兩人就能進財會後台並做處理／通過／退件（後台只有這一道門）。若處長只要賴言甫「看」不要「處理」，套用前刪掉該函式裡的 '賴言甫'。

## rollback.sql
套用前（2026-12-17 00:10）從線上 pg_get_functiondef 匯出的 7 個函式原定義。

## Worker 補丁（只準備、未部署）
- worker-skyfun-arrears-rpa-escrow.patch：ESCROW_ALL_VIEWERS 加 陳柏勳（/api/biz/escrow-cases 看全部處長）。基底：/workspace/arrears-exact-20261214/new/index.js；部署前請確認線上 Worker 版本與此基底一致。
- worker-skyfun-mgr-report.patch：社宅管報 FULL_ACCESS 加 陳柏勳（他是總經理室，原本就能進，這是改成依姓名也成立）。

## 未改（屬於指定管理員的操作權，不是「進專區」，請處長決定要不要也開）
admin_calendar_is_editor、admin_org_editor、asb_is_admin／asb_editors_*、msb_can_manage_editors／msb_editors_*、object_cancel_can_decide（註銷審核 UUID 名單）、admin_points_opinion_update 等審核、ai_tingting_staff_reply 與 tingting-kb-gate Worker、service_star 發獎（can_pay）、admin_resign_disable_accounts、admin_perf_month_close、通知設定、xinghong_staff_owner_id。
