# pending-fin-reject-notify-20261210：退件 LINE 通知填寫人（＋代理人／組長）、案件卡顯示退件時間

## 狀態

**未套用**，待處長說「套用」。apply.sql／rollback.sql 皆可重複執行。
由 `test/gen-sql.py` 以共用 DB 現行 `pg_get_functiondef` 全文（db/live_*.sql）為底做精準字串替換產生（每處 assert 恰好命中 1 次），其餘一字不改；rollback.sql 為現行全文。

## 需求（處長 12/10）

- 同仁回饋：「金流退件 可以顯示退件時間，還有 LINE 通知，因為剛是要處理金流才發現被退件」
- 處長：「退件要 line 通知填寫人」

## 盤查結論（唯讀查共用 DB）

1. 退件有兩條 RPC 路徑：
   | 路徑 | RPC | 現行 LINE | rejected_by |
   |---|---|---|---|
   | 前台財會專區 `financeReject()` | `fin_report_finance_reject(p_token,p_id,p_reason)` | 有，但只用 `admin_points_line_push(姓名, 訊息)` 通知填寫人姓名；文案還寫已拿掉的「補件與資料查詢」入口；沒有退件時間／退件人 | 操作者姓名 |
   | 後台 admin/fin-report-dashboard.html | `fin_report_admin_reject(p_secret,p_id,p_reason)` | **完全沒有** | `財務後台` |
   12/10 約 20 筆退件大半走後台，所以填寫人／代理人都沒收到。
2. 反映的同仁是「代理人」與「組長」，`fin_report_mine` 看得到也能「修改／補件」，但現行只通知填寫人本人。
3. LINE 發送機制可用（pg_net 回應 12/10 皆 200），問題只是沒發給該發的人／後台路徑沒發。
4. `rejected_at`／`rejected_by` 兩路徑都有寫；`fin_report_row_json`（財務／小組長）已回傳 `rejectedAt`／`rejectedBy`，`fin_report_mine`（填寫人、代理人、行政介面）沒有。

## 內容

| # | 物件 | 變更 |
|---|---|---|
| 1 | `fin_report_push_accounts(uuid[], text)` 新 | 內部函式：依帳號 id 找 `line_bindings`（在職、line_user_id 非空、去重）→ `net.http_post` multicast（訊息 left 4900）。比照 `admin_points_line_push`。 |
| 2 | `fin_report_reject_notify(fin_reports, uuid)` 新 | 內部函式：組收件人與訊息後呼叫 1。整段 `exception when others` → `{recipients:0,error}`，**絕不 raise**。 |
| 3 | `fin_report_finance_reject` 重建 | 舊推播段（`v_notify_name`…`admin_points_line_push`）換成呼叫 2（排除操作者 `v_uid`）；移除不用的宣告；回傳 `{ok,row,line}` 不變。 |
| 4 | `fin_report_admin_reject` 重建 | update 後加呼叫 2（操作者 null）；回傳加 `line` → `{ok,row,line}`。 |
| 5 | `fin_report_mine` 重建 | 只在 `handledAt` 後加 `rejectedAt`／`rejectedBy`（僅 status='rejected' 有值，否則 null／''）；`financeFiles` 等其餘不變。 |

- 1、2 為 `security definer`、`set search_path = public`，`revoke all … from public, anon, authenticated`（前端不可呼叫）。
- 3、4、5 用 `create or replace`，**不改 ACL**。結尾 `notify pgrst, 'reload schema';`。
- **不需要部署 Edge Function／Worker**（純資料庫函式，沿用 `line_settings` token ＋ `line_bindings` ＋ pg_net）。

## 收件人規則（`fin_report_reject_notify`）

- (a) **填寫人**：`user_id` 對應的在職帳號；`user_id` 為 null 才退而用 `full_name`／`user_name` 去空白後比對 `toolbox_accounts.name`。找不到 → `{recipients:0,error:'找不到填寫人帳號'}`。
- (b) **代理人**：在職帳號姓名（去空白）∈ `fin_report_proxy_names(填寫人 id)`（admin_org_chart deputy 配對，雙向）。
- (c) **組長**：`admin_points_staff`（status='在職'）中姓名＝填寫人者的 `leader`，對應到的在職帳號。
- 去重；**排除退件操作者本人**（前台＝`v_uid`；後台無帳號，傳 null）。
- 未綁定 LINE 的人安全略過；全部都沒綁 → `{recipients:0,error:'尚未綁定 LINE'}`；token 空 → `{recipients:0,error:'LINE 尚未設定'}`。退件本身一律照常成功。

## 訊息範例（台北時間）

```
【財會專區・案件退件通知】
#301・金流明細表調閱申請
地址：台北市信義區松仁路1號
填寫人：王小明
退件原因：金額與合約不符，請補上傳合約第2頁
退件人：財務甲
退件時間：2026/12/10 18:05
請至星鴻工具箱「財會專區 → 已退回」案件，直接點「修改／補件」修改後重新送出，送出後會回到財務待處理。
https://toolbox.skyfunsystem.com/
```

- 地址取 `payload.address` 前 80 字，空 →「（無地址）」；`rejected_by` 空 → 整行「退件人」省略；後台退件的退件人為「財務後台」。

## 風險

- **會多通知代理人與組長**（處長原話是「通知填寫人」；同仁回饋的是代理人／組長看不到通知）。如只要通知填寫人：把 `fin_report_reject_notify` 內註解標示的
  `===== (b) 代理人 … =====` 與 `===== (c) 組長 … =====` 兩段刪掉後重新執行即可。
- 舊版 `fin_report_finance_reject` 在 LINE 失敗時 `line.error` 放完整 sqlerrm；新版截 300 字。
- pg_net 是非同步：`req` 有值代表已排入，實際送達看 `net._http_response`。
- 同名不同人（姓名 fallback 只在 user_id 為 null 的舊單）可能多通知同名帳號，與現行 `admin_points_line_push` 行為相同。

## 與其他 pending 的關係

- `pending-fin-edit-secret-20261210`：**已套用**，其 `fin_report_admin_reject` 已用 `toolbox_check_admin`；現行全文（db/live_fin_report_admin_reject.sql）已含，本次以此為底。
- `pending-fin-cashflow-files-20261210`：`fin_report_mine` 的 `financeFiles` 已在現行全文，本次保留不動。
- `pending-fin-reject-edit-20261210`（修改／補件）：已套用；本次訊息改指向「已退回 → 修改／補件」。
- 前端（js/fin-report.js、admin/fin-report-dashboard.html）對未套用的後端相容：`mine` 沒有 `rejectedAt` 時不顯示時間行；後台 `res.line` 不存在時維持「已退件 #id」。

## 驗證 SQL（套用後）

```sql
-- 1. 函式存在、權限
select proname, prosecdef, proacl from pg_proc
where proname in ('fin_report_push_accounts','fin_report_reject_notify','fin_report_finance_reject','fin_report_admin_reject','fin_report_mine');
select has_function_privilege('anon', 'public.fin_report_reject_notify(public.fin_reports,uuid)', 'execute') as anon_notify,      -- 應 false
       has_function_privilege('authenticated', 'public.fin_report_push_accounts(uuid[],text)', 'execute') as auth_push,        -- 應 false
       has_function_privilege('anon', 'public.fin_report_admin_reject(text,bigint,text)', 'execute') as anon_admin_reject;    -- 應 true（不變）

-- 2. 新版內容
select prosrc ~ 'fin_report_reject_notify' and prosrc !~ 'admin_points_line_push' from pg_proc where proname = 'fin_report_finance_reject';
select prosrc ~ '''line'', v_line' from pg_proc where proname = 'fin_report_admin_reject';
select prosrc ~ 'rejectedAt' from pg_proc where proname = 'fin_report_mine';

-- 3. 退件後看 pg_net 回應（最近 10 筆）
select id, status_code, left(content::text, 200), created from net._http_response order by id desc limit 10;
```

## 本機測試（/workspace/fin-reject-notify-20261210/test）

- `bash pg-test.sh`：本機暫時 PG17（/tmp/rnpg:54332），net.http_post 為 stub（只寫 stub_http_log，不連網）。
- `node rnotify.test.js`、`node cfatt.test.js`、`node redit.test.js`：jsdom 前端。
