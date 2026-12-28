# T-242 行政績效中心後台「只有刪除才需要修改密碼」

> **狀態：未套用。** 需為倢同意才可執行 `apply.sql`。測試站與正式站共用同一個 Supabase 資料庫，**套用即正式生效**；前端 `js/admin-edit-secret.js` 需同時上線。

## 原因

為倢 12/28 指示：行政績效中心後台（`admin/admin-points-dashboard.html`）比照財會專區 12/10 做法，
**只有刪除資料才需要輸入修改密碼**；一般查看、連線載入（含 `line_admin_bindings`）、一般新增／修改都只用原本後台密碼。

現況問題：該頁一連線就呼叫 `line_admin_bindings`（讀 LINE 綁定狀態，顯示在人力明細），
此函式在資料庫端用 `toolbox_check_admin_edit`（只接受修改密碼／帳號管理密碼）檢查、前端也把它列在 `WRITE_RPCS`，
所以一連線就跳「需要修改密碼」視窗；一般新增／修改也同樣每次要修改密碼。

- `toolbox_check_admin`：接受後台密碼／帳號管理密碼／修改密碼。
- `toolbox_check_admin_edit`：只接受修改密碼／帳號管理密碼。

## 前後對照表

| 函式 | 類別 | 套用前 | 套用後 |
|---|---|---|---|
| line_admin_bindings | 查看／連線載入 | 修改密碼 | **後台密碼** |
| admin_points_admin_add_manual | 一般新增 | 修改密碼 | **後台密碼** |
| admin_points_admin_add_check | 一般新增 | 修改密碼 | **後台密碼** |
| admin_points_admin_add_incident | 一般新增 | 修改密碼 | **後台密碼** |
| admin_points_admin_save_staff | 一般修改 | 修改密碼 | **後台密碼** |
| admin_kpi_annual_save | 一般修改 | 修改密碼 | **後台密碼** |
| admin_org_admin_save | 一般修改 | 修改密碼 | **後台密碼** |
| admin_points_opinion_admin_update | 一般修改 | 修改密碼 | **後台密碼** |
| admin_points_opinion_set_points | 一般修改 | 修改密碼 | **後台密碼** |
| admin_points_guild_monthly_save | 一般修改 | 修改密碼 | **後台密碼** |
| admin_lvr_audit_admin_update | 一般修改 | 修改密碼 | **後台密碼** |
| object_cancel_admin_update | 一般修改（審核狀態／備註） | 修改密碼 | **後台密碼** |
| sim_admin_save_template | 一般修改 | 修改密碼 | **後台密碼** |
| sim_obj_admin_save_case | 一般修改 | 修改密碼 | **後台密碼** |
| sim_obj_admin_set_case（p_delete 非 true：啟用／停用） | 一般修改 | 修改密碼 | **後台密碼** |
| sim_obj_admin_set_case（p_delete = true：刪除題目） | 刪除 | 修改密碼 | 修改密碼（不變） |
| admin_points_admin_delete_manual／_check／_incident／_staff | 刪除 | 修改密碼 | 修改密碼（不變） |
| admin_points_opinion_admin_delete | 刪除 | 修改密碼 | 修改密碼（不變） |
| admin_points_admin_plan_delete | 刪除 | 修改密碼 | 修改密碼（不變） |
| admin_points_guild_monthly_delete | 刪除 | 修改密碼 | 修改密碼（不變） |
| admin_lvr_audit_admin_delete | 刪除 | 修改密碼 | 修改密碼（不變） |
| fin_report_admin_delete、toolbox_admin_accounts_overview 等其他後台函式 | — | 不動 | 不動 |

「後台密碼」＝ `toolbox_check_admin`，修改密碼與帳號管理密碼也仍可通過。

`sim_obj_admin_set_case` 的檢查改為：

```sql
if not (case when coalesce(p_delete, false) then toolbox_check_admin_edit(p_secret) else toolbox_check_admin(p_secret) end) then
```

與函式本體的刪除判斷 `if coalesce(p_delete, false) then delete ...` 一致（p_delete 為 null 視為非刪除）。

### 刻意不處理

下列函式資料庫端也用修改密碼，但**目前前端沒有任何頁面呼叫**，本次不動（前端 `WRITE_RPCS` 也不變）：

- admin_points_admin_set_training
- admin_points_opinion_set_category
- admin_points_lease_office_stats_upsert
- admin_points_admin_delete_training

## 做法

- `apply.sql`：`begin; ... commit;`。
  - 第 1 段用 DO 區塊 + `to_regprocedure` + `pg_get_functiondef` + `regexp_replace('\mtoolbox_check_admin_edit\s*\(' → 'toolbox_check_admin(')`
    改 14 支函式，只換檢查呼叫，其他內容不變；找不到或沒有 `_edit` 可換就略過並 `raise notice`。
  - 第 2 段 `sim_obj_admin_set_case`：用 `replace` 精確比對 live-defs.sql 的原檢查片段
    `if not toolbox_check_admin_edit(p_secret) then`（必須恰好出現 1 次才換）；已含新片段就略過。
  - 可重複執行；`CREATE OR REPLACE` 保留原擁有者與 EXECUTE 權限。
- `rollback.sql`：第 1 段把 `\mtoolbox_check_admin\s*\(` 換回 `toolbox_check_admin_edit(`
  （`\m...admin\s*\(` 不會比對到 `toolbox_check_admin_edit(`，所以不會產生 `_edit_edit`）；
  第 2 段把 `sim_obj_admin_set_case` 的新片段還原成原片段。可重複執行。
- 兩個檔案都不含任何密碼值，也不含 lockdown。

## 跨頁影響

- `line_admin_bindings` 與 `object_cancel_admin_update` 也被 `admin/object-cancel-dashboard.html`（物件取消後台）使用。
  套用後該頁這兩支在資料庫端也改為後台密碼即可。
- 前端攔截在其他頁面**不變**（`WRITE_RPCS` 內容不變，只有行政績效中心後台放寬）。但攔截流程本來就會先用頁面原本的密碼試送、
  成功就不跳框，所以套用後**物件取消後台的 LINE 綁定查詢與改審核狀態也會不再跳修改密碼**。
  （若該頁已在本分頁輸入過修改密碼，會直接用修改密碼送出，同樣通過。）
- `sim_admin_save_template`、`sim_obj_admin_save_case`、`sim_obj_admin_set_case` 若有其他頁面呼叫，資料庫端同樣改為後台密碼即可（刪除題目除外）。
- 財會專區（fin_report_*）、帳號總覽（toolbox_admin_accounts_overview）、其他後台的刪除保護都不受影響。

## 上線順序

1. 為倢同意後，先上線前端：`js/admin-edit-secret.js` 與 `admin/admin-points-dashboard.html`（`?v=20261208-editpw2-noprobe1-mrg1-t242del1`）。
   - 只上前端、還沒套 SQL 時：行政績效中心後台的查看／一般修改不再跳框，但資料庫仍要求修改密碼，會回「後台密碼錯誤」
     （LINE 綁定狀態讀不到、一般修改失敗），所以 **SQL 要緊接著套用**。
2. 立即在 Supabase SQL Editor 執行 `apply.sql`，確認 notice：第 1 段「改 14 個，略過 0 個」、第 2 段「已改為 p_delete 才需修改密碼」。
3. 依下方「驗證」確認。

（反過來先套 SQL 再上前端也可：舊前端會先用原密碼試送、成功就不跳框，所以先套 SQL 也不會壞；兩者盡量同時。）

## 驗證

- 本機：`node supabase/pending-t242-admin-delete-only/pglite-test.mjs`（PGlite，不連共用資料庫），應顯示「失敗 0」。
- 套用後線上抽查（只讀）：

  ```sql
  select p.proname,
         pg_get_functiondef(p.oid) ~ '\mtoolbox_check_admin_edit\s*\(' as uses_edit,
         pg_get_functiondef(p.oid) ~ '\mtoolbox_check_admin\s*\(' as uses_admin
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('line_admin_bindings', 'object_cancel_admin_update', 'sim_obj_admin_set_case',
                      'admin_points_admin_delete_manual', 'fin_report_admin_delete')
  order by 1;
  ```

  預期：line_admin_bindings、object_cancel_admin_update 只用 admin；sim_obj_admin_set_case 兩者都有；刪除與 fin_report_admin_delete 只用 edit。
- 前端：開行政績效中心後台，連線不跳修改密碼框、人力明細顯示 LINE 綁定；新增／修改點數不跳框；刪除一筆會跳修改密碼框。

## 回滾

1. 執行 `rollback.sql`（可重複執行）。
2. 前端退回 `?v=20261208-editpw2-noprobe1-mrg1` 版的 `js/admin-edit-secret.js`（否則一般修改會被資料庫拒絕而不跳框）。
