# T-147 客服部開放客訴處理專區＋處長代管案件移轉：已套用／已上線（2026-12-16 台北時間）

處長 12/16 22:04「套用並上正式版」。

1. SQL：supabase/pending-cs-dept-20261215/apply.sql 以 migration 套用到 Supabase xpbownhiedurytlyqszu，migration 名稱 cs_dept_open_complaint_desk_escrow_20261216（約 22:0x）。套用前 5 個函式與 orig 備份一致；套用後定義與 apply.sql 一致，EXECUTE 權限不變。
   - 伺服器端模擬（只讀、用現有 session，不輸出 token）：客服部 complaint_desk_scope all=true（source cs-dept）、escrow_handover_scope all=true；行政管理部、一般業務維持原樣；非授權（一般業務）仍為 null。
   - 退回：rollback.sql。
2. Worker skyfun-arrears-rpa：f281efb6-c8e8-4611-a4d4-737146ddccd9 → 222ba935-b9d2-4ec2-b50d-7267d6a17a3b（tag cs-dept-1216）。回滾：wrangler rollback f281efb6-c8e8-4611-a4d4-737146ddccd9 --name skyfun-arrears-rpa。
3. 前端：main 8c0ba8e → ee001e3（cherry-pick 342ee88、2897dbb），22:12 推送並呼叫部署 webhook，22:17 台北時間線上檔案與 git 一致。回滾：git revert ee001e3 5d2abf2，推 main，再呼叫 webhook。
