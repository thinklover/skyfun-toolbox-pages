# pending-fin-pay-all-nocompare-20261217（尚未套用）

## 狀態
**未套用。** 只寫檔，沒有在任何資料庫執行。套用需處長明確說「套用」。

## 需求（T-155，12/17）
處長：整個「補匯、退款、更正」（issueType＝社宅租金及款項處理）4 個細項都免查公司資料，含「租金補匯款/重匯款申請」（代管或沒進公司的案件一定查不到）。

## 線上現況（12/17 只讀查詢 xpbownhiedurytlyqszu）
- `fin_report_submit(text,jsonb)` 的 v_need_cmp 放寬只列 3 個細項：取消包租/退款訂金申請、溢繳租金/重複付款退款申請、房東/房客匯款錯誤更正申請（漏了租金補匯款/重匯款申請）。
- 但**不套用也能送出**：前端對免查項目會附「略過」比對紀錄（companyCompare.skipped=true、comparedAt 有值、allOk=true、fields 為空），符合現行後端在 v_need_cmp=true 時的檢查（要 comparedAt、allOk=true，fields 空則不逐欄檢查），所以「租金補匯款/重匯款申請」照樣可以送出。
- `fin_report_resubmit_edit` 不檢查 companyCompare（會忽略傳入的 companyCompare），補件不受影響。

## 這份 SQL 做什麼
只改一處：v_need_cmp 條件改成整個「社宅租金及款項處理」都免公司比對（不看 payItem）。讓後端規則和前端一致，屬於整理，非送出必要條件。

- apply.sql：以 12/17 線上定義為底稿，CREATE OR REPLACE，只改上述條件。
- rollback.sql：12/17 套用前的線上定義原文。
