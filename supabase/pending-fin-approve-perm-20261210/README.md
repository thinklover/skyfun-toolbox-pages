# 財會專區：「處理中」「通過」「退件」只限財務部與指定三人

## 狀態

**未套用，待處長說「套用」。**（本目錄只有 SQL 檔，尚未連線或執行於共用資料庫）

## 需求

處長 12/10 10:13：

> 然後小組長有退件跟通過按紐 這要改只有財會跟簡為倢黃怡婷邱奕棋可以有按鈕

處長 12/10 10:28：

> 小組長功能應該是跟行政一樣 只是可以多看到他們管轄的案件

所以小組長連「處理中」也不能按；處理中／通過／退件三種操作都只限財務部人員與簡為倢、黃怡婷、邱奕棋。

## 現況

- 前台財會專區（js/fin-report.js）案件卡片的「處理中／通過／退件」：財務（部門＝財務部或簡為倢／黃怡婷／邱奕棋）在財會介面看得到；
  行政小組長（侯思廷、童翊桓、李芷琳…，`fin_report_list_for_finance` 回 `leader=true`）對伺服器標 `canHandle` 的案件也看得到。
- 後端 `fin_report_finance_set_status`、`fin_report_finance_reject` 的閘門是
  `fin_report_is_finance(v_uid) or fin_report_is_leader(v_uid)`。
  `fin_report_is_finance` 含財務部、行政管理部、總經理室與三人姓名，所以單純拿掉 `is_leader` 不夠（侯思廷、李芷琳屬行政管理部仍會通過）。

## 改了什麼

### 前端（js/fin-report.js，快取 `20261210-approveperm2-adminpending1`）

- 新增 `canApproveReject()`＝`isFinanceDash() && canFinanceHandle()`（財會介面下的財務部人員與三人）。
- `renderCaseActions`：不符合 `canApproveReject()` 時直接回傳空字串，「處理中」「通過」「退件」按鈕與確認框／輸入框都不輸出（approveperm1 原本還保留「處理中」，approveperm2 拿掉）。
- `onCaseListClick`：`processing`、`closed`、`approve-toggle`、`reject`、`reject-toggle` 若不符合 `canApproveReject()` 直接忽略。
- 小組長仍看行政介面（`isFinanceDash()` 對小組長為 false）：5 張卡（暫存／待處理／處理中／已退回／已結案）、檢視範圍篩選、清單、明細都不變，只是多看到管轄案件。

### 後端（apply.sql）

- 新增內部輔助函式 `fin_report_can_approve_reject(uuid)`：帳號在職，且部門（去空白）＝財務部，或姓名（去空白）為簡為倢／黃怡婷／邱奕棋。已撤銷 public／anon／authenticated 的 execute。
- `fin_report_finance_reject`：原閘門之後加檢查，不符合回 `僅財務部與指定人員可退件`。
- `fin_report_finance_set_status`：狀態值驗證之後，不論 `processing` 或 `closed` 都要符合 `fin_report_can_approve_reject`；不符合時 `closed` 回 `僅財務部與指定人員可通過`、`processing` 回 `僅財務部與指定人員可改為處理中`。
- 其他邏輯以 2026-12-10 從共用資料庫讀出的定義為準，一字不改。

## 回滾

`rollback.sql`：兩個函式還原成原定義，並 drop `fin_report_can_approve_reject(uuid)`。

## 已知限制

- 後台 `admin/fin-report-dashboard.html` 以密碼（`p_secret`）操作的 `fin_report_admin_set_status`／`fin_report_admin_reject` **沒有改**，知道密碼的人仍可在後台通過／退件。
- 總經理室、行政管理部（非小組長）原本經 `fin_report_is_finance` 可從前台 RPC 改處理中／通過／退件，套用後都不行（只能查看）。
- 前端「通過／退件」判斷依工具箱帳號的部門與姓名；真正的權限以後端為準，前端未套用 SQL 前僅是隱藏按鈕。
