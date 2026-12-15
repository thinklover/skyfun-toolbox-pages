# 客服專區：開放客服部（後端）

依處長 2026-12-15 17:37 決定，部門（`toolbox_accounts.team`）＝「客服部」的人：

1. **客訴處理**：可以看所有處所的客訴，可以讀取、儲存、上傳附件、回覆公會；客訴通知、到期提醒預覽也開放。
2. **處長代管案件移轉**：可以看全部處長代管案件，也可以勾選、修改。

前端已經放行，這裡只處理後端（資料庫函式＋Worker）。

> **狀態：尚未套用。** SQL 沒有執行，Worker 沒有部署。

## 檔案

| 檔案 | 用途 |
|---|---|
| `apply.sql` | migration：5 個函式的 `CREATE OR REPLACE`，包在 `begin; … commit;` 裡 |
| `rollback.sql` | 套用前從正式資料庫匯出的 5 個原定義（逐字未改），用來退回 |
| `escrow-cases-cs-dept.worker.patch` | Worker `skyfun-arrears-rpa` 的修改（以已部署版本 f281efb6 為基準） |

## 5 個函式各改了哪裡

簽名、`LANGUAGE`、`SECURITY DEFINER`、`SET search_path` 都不變，其餘邏輯逐字保留。

- **complaint_desk_scope**
  - 擋人條件 `not v_has and not (…)` 裡加上 `or v_team = '客服部'`。
  - 在 `if v_has then return … 'custom'` 之後加上：客服部回傳 `all: true, source: 'cs-dept'`。
  - 判斷順序變成：工讀生 → 隱藏名單（`complaint_desk_hidden_people`，仍然隱藏）→ 後台自訂範圍（`complaint_desk_viewers`，仍然優先）→ **客服部看全部** → 原本的預設邏輯。
- **complaint_desk_save**：`v_is_admin` 加上 `or v_team = '客服部'`，所以客服部比照行政，可以「代主管登錄回覆」，也可以修改、恢復、撤回回覆。未登入／無權限的錯誤訊息改成「僅行政、業務主管或客服部可儲存客訴案件」。
- **complaint_desk_notify**：擋人條件改成 `not ( … or v_team = '客服部' )`，錯誤訊息與註解都加上客服部。
- **complaint_desk_remind_preview**：同上，放行客服部，錯誤訊息也加上客服部。
- **escrow_handover_scope**：多查 `trim(coalesce(a.team,''))`，存到新變數 `v_team`；`v_all := v_me in ('簡為倢','邱奕棋','黃怡婷') or v_team = '客服部'`。處長仍然只能看自己名下的案件。

注意：工讀生的排除條件沒有動（客服部的工讀生仍然不放行）。

## 部門判斷的來源

部門一律從資料庫帳號表 `toolbox_accounts.team` 取得（經過 trim）。帳號是用 session token（`admin_qa_user_id(p_token)`）查出來的，**不信任前端傳來的任何部門欄位**。

Worker 端也一樣：`user.team` 來自 `skyfunSessionUser`，也就是用 session token 呼叫資料庫 `toolbox_me` 取得的結果，不讀 request 的 query 或 header 裡的部門欄位。

## 不需要改的函式

下列函式本來就呼叫上面的 scope 函式取得權限，scope 改了之後會自動生效：

- `complaint_desk_list`、`complaint_desk_prepare_upload`、`complaint_desk_flow_notify` → 呼叫 `complaint_desk_scope`
- `escrow_handover_list`、`escrow_handover_set` → 呼叫 `escrow_handover_scope`

## Worker 修改（`escrow-cases-cs-dept.worker.patch`）

- 新增 `var ESCROW_ALL_DEPTS = new Set(["客服部"])`。
- `escrowCasesForRequest`：`const dept = String(user.team || "").trim(); const all = ESCROW_ALL_VIEWERS.has(me) || ESCROW_ALL_DEPTS.has(dept);`，其餘邏輯不動。
- 部署前請確認 `toolbox_me` 回傳的 `user` 物件裡有 `team` 欄位。原 bundle 沒有其他地方讀 `user.team`，這次也沒有查到 `toolbox_me` 的定義；如果沒有 `team`，這項修改不會生效（只是不放行，不會出錯）。

## 驗證用只讀查詢（套用前後都可以跑）

```sql
-- 客服部帳號數與名單
select count(*) from public.toolbox_accounts where trim(coalesce(team,'')) = '客服部';
select id, name, username, team, job_title from public.toolbox_accounts
 where trim(coalesce(team,'')) = '客服部' order by name;

-- 客服部裡已被隱藏、或後台設了自訂範圍的人（這些人維持原本行為）
select a.name, (h.name is not null) as hidden, v.all_offices, v.offices
  from public.toolbox_accounts a
  left join public.complaint_desk_hidden_people h on h.name = trim(coalesce(nullif(a.name,''), a.username))
  left join public.complaint_desk_viewers v on v.name = trim(coalesce(nullif(a.name,''), a.username))
 where trim(coalesce(a.team,'')) = '客服部';

-- 套用後確認定義已更新（應該看到 客服部）
select proname, position('客服部' in prosrc) > 0 as has_cs
  from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('complaint_desk_scope','complaint_desk_save','complaint_desk_notify',
                   'complaint_desk_remind_preview','escrow_handover_scope');
```

## 套用與退回

- 套用：在資料庫執行 `apply.sql`（整份包在同一個交易裡，失敗會全部回滾）。
- 退回：執行 `rollback.sql`，恢復 5 個函式的原定義。Worker 則重新部署 f281efb6 版本。

## 上線順序

1. 套用 SQL（`apply.sql`）
2. 部署 Worker（套用 patch 後的 `worker/index.js`）
3. 推前端

## Worker（skyfun-arrears-rpa）：escrow-cases-cs-dept.worker.patch
- 基底：目前正式 Worker 版本 f281efb6（2026-12-14 部署，bundle 單檔 index.js；box 上來源 /workspace/arrears-exact-20261214/new/index.js）。
- 改動：新增 ESCROW_ALL_DEPTS = new Set(["客服部"])；escrowCasesForRequest 內 all = ESCROW_ALL_VIEWERS.has(me) || ESCROW_ALL_DEPTS.has(dept)。dept 來自 skyfunSessionUser（以 session token 呼叫資料庫 toolbox_me）回傳的帳號 team，不讀 request 的任何部門欄位。其餘不變。
- 套用方式：patch index.js < escrow-cases-cs-dept.worker.patch（已驗證可乾淨套用，且與 box 上 /workspace/cs-backend-20261215/worker/index.js 位元組一致）。
- 部署（需處長核准，尚未部署）：wrangler deploy（keep_vars = true，沿用原 wrangler.toml）。回滾：wrangler rollback f281efb6-c8e8-4611-a4d4-737146ddccd9 --name skyfun-arrears-rpa。
- 不先部署 Worker 也不會壞：客服部只是拿到空清單（頁面顯示「名下沒有處長代管案件」）。

## 正式上線順序
1. 套用 apply.sql（處長說「套用」後）；退回用 rollback.sql。
2. 部署 Worker（處長核准後）。
3. 推前端：分支 feat/cs-tools-customer-service-dept-20261215 上的 342ee88 與其後補強 commit，接在最新 origin/main 後面。
