# 12/08 資料庫安全修正（待套用）

> **未套用，需處長說「套用」才可執行。測試站與正式站共用同一個資料庫，套用即正式生效。**
>
> 處長 12/08 安全修正（Claude Code 撰寫）。以 12/08 線上函式定義匯出（live-defs）為底；live-defs 沒有的 `toolbox_set_my_team`、`admin_points_ops_secret_ok` 以 repo 內定義為底。

## 影響摘要

**套用順序**：

1. 先把 `sec/fix-20261208` 分支的前端部署到**測試站**並確認正常。
2. **正式站前端上線後**，再套用本 SQL（`apply.sql`）。

原因：正式站舊版財會後台刪除案件時會呼叫 Storage `remove()`；SQL 套用後匿名刪除被擋，舊版前端只會在 console 出現警告，**案件照常刪除——功能不會壞，但附件檔會留在 bucket**。先上新版前端（已不呼叫 `remove()`）可避免這個混淆。

其他重點：後台密碼錯誤鎖定以**來源 IP** 計（同一 IP 10 分鐘錯 20 次），不會因為某人亂打而鎖住所有管理者；Edge Function（service_role）不受鎖定影響。

檔案：

- `apply.sql`：套用（`begin; … commit;` 包起來，可重複執行）
- `rollback.sql`：回滾
- 同一批前端修正已另外 commit（`admin/fin-report-dashboard.html` 刪案件不再呼叫 storage `remove()` 等）。**前端要先上線，再套用本 SQL**，否則舊版後台刪案件時會出現附件刪除失敗的 console 警告（案件本身仍會刪除）。

---

## A. 撤銷內部函式的直接呼叫權限

**改了什麼**：以下函式對 `public, anon, authenticated` 執行 `revoke execute`，並明確 `grant execute … to service_role`。
用 `pg_proc` 依名稱找出 public schema 內**所有多載**逐一處理（例如 `admin_qa_points_to_award` 兩個多載、`msb_apply_month_score` 新舊兩版），避免線上簽名與 repo 不同時漏掉；找不到的名稱會 `raise notice` 並略過。

msb_apply_month_score、msb_sync_month_score_from_entries、admin_points_opinion_recalc_code、admin_qa_sync_quality_points、admin_qa_award_points、admin_qa_base_points、admin_qa_can_participate、admin_qa_can_set_quality、admin_qa_is_double_points、admin_qa_points_to_award、admin_qa_user_points、admin_qa_validate_files、admin_qa_validate_images、toolbox_handover_log、toolbox_handover_seed_admin_items、toolbox_handover_collect_blockers、toolbox_hash_password、toolbox_biz_bonus_mgr_ok、toolbox_check_admin、toolbox_check_accounts_admin、biz_system_change_can_pick_modifier、biz_system_change_is_admin_lead、biz_system_change_is_allowed_modifier、biz_system_change_is_rentmgr_admin、biz_system_change_rentmgr_admin_rows、biz_system_change_role

**為什麼**：這些是內部輔助函式，只該被其他 SECURITY DEFINER 函式呼叫。開放匿名直接呼叫會讓人繞過外層檢查（例如直接改月分數、直接加 Q&A 點數、用 `toolbox_check_admin` 無限次猜後台密碼）。

**呼叫者查核（12/08 用 rg 查 js/、admin/、index.html、admin.html、functions/、services/、workers/、docs/、scripts/、extensions/、supabase/functions/，以及 /workspace/xinghong-line-booking）**：

- 前端、Pages Functions、services、workers、xinghong-line-booking：**沒有任何一個**以 `rpc('名稱')` 或 `/rest/v1/rpc/名稱` 直接呼叫清單內函式，清單不需刪減。
- 唯一例外：`toolbox_check_admin` 被 Edge Function `supabase/functions/object-cancel`、`petition`、`subsidy-checkin`（及未上線的 `supabase/pending-subsidy-readonly`）直接 `sb.rpc("toolbox_check_admin")` 呼叫，但它們用的是 `SUPABASE_SERVICE_ROLE_KEY`。所以 apply.sql 對 service_role 明確 grant，這幾支不受影響；仍保留在清單內。
- `js/service-star.js` 只有註解提到 `toolbox_check_admin`，實際呼叫 `service_star_admin_list`。
- RLS policy 沒有引用清單內函式。

**可能影響**：若有未知的外部程式（不在上述目錄）以 anon key 直接呼叫這些函式，會收到 `permission denied for function …`。

## B. Storage policy（storage.objects）

**改了什麼**：

1. 刪除 `fin_report_anon_delete`（原本 anon／authenticated 可刪 `fin-report` bucket 任何檔案）。
2. 以下 SELECT policy 原本是 `to public using (bucket_id = '<bucket>')`（任何人可列出整個 bucket 全部檔案），改成只讀得到 **10 分鐘內剛上傳的檔**：
   `using (bucket_id = '<bucket>' and created_at > now() - interval '10 minutes')`

   | policy | bucket |
   |---|---|
   | fin_report_public_read | fin-report |
   | hr_report_public_read | hr-report |
   | service_star_public_read | service-star |
   | admin_lvr_audit_public_read | admin-lvr-audit |
   | biz_system_change_public_read | biz-system-change |
   | admin_qa_files_public_read | admin-qa-files |
   | admin_qa_images_public_read | admin-qa-images |

   保留 10 分鐘是因為 Storage 上傳時是 `insert … returning`，需要對剛插入的那一列有讀取權，否則上傳會失敗。
   （`admin_qa_*` 兩個 policy 在 repo 內找不到建立的 SQL，bucket 名稱依 `admin-qa.sql` 內的公開網址推定；套用前建議先在 Dashboard → Storage → Policies 確認名稱與 bucket。）

**為什麼**：匿名者可以把財務、人事等附件 bucket 的檔名全部列出並下載、甚至刪除財務附件。

**這次只擋「列出」與「匿名刪除」，沒有讓檔案變私有**：這些 bucket 仍是 public bucket，知道完整網址的人仍可用 `/storage/v1/object/public/<bucket>/<path>` 下載（前端顯示附件就是靠這個公開網址）。要完全私有，需要把 bucket 改成 private ＋ 改用簽名網址（signed URL），屬下一階段工作。

**可能影響的前端功能**：

- `js/fin-report.js`（約 2376 行 `fetchFinanceFileBlob`）與 `admin/fin-report-dashboard.html`（約 826 行 `fetchFileBlob`）用 `storage.download(path)` 下載超過 10 分鐘的舊檔會失敗，**已有 fallback 自動改用公開網址 fetch**，使用者不會察覺，只是多一次請求。
- `admin/fin-report-dashboard.html` 刪除案件：前端已改成不再呼叫 `storage.remove()`，附件檔留在 bucket，之後由管理者用 service_role 統一清理（`fin_report_admin_delete` 仍回傳 `paths`）。
- 所有用 `upload(..., { upsert: true })` 覆蓋舊檔的功能會失敗（需讀到舊列）。12/08 查 js/、admin/ 沒有使用 `upsert: true`。
- Worker／Edge Function 若用 service_role 存取 Storage 不受影響（service_role 不受 RLS 限制）。

## C. 姓名冒用（嚴重3）與註冊處別

### C-1. `toolbox_update_identity`

**改了什麼**：以 live-defs 版本為底，只有在目前姓名不合格（`'name' = any(toolbox_identity_issues(v_user))`）時才允許改姓名。目前姓名合格時：

- 傳入姓名與目前不同（去空白後比較）→ 回 `{ ok: false, error: '姓名變更請洽管理員' }`
- 傳入姓名與目前相同 → 照常處理（身分證那段邏輯不變）

`toolbox_identity_issues` 改為只呼叫一次，結果同時用於 id 與 name 判斷。`create or replace` 保留原有 grant。

**為什麼**：任何登入中的帳號都可以呼叫此函式把自己的姓名改成別人的名字（冒用他人身分，影響以姓名判斷權限的功能，如付款標記名單、編輯者名單等）。

**可能影響**：身分補登視窗（`js/toolbox-auth.js` 的 identity gate）只缺身分證、姓名本來合格的人，如果順手把姓名欄改掉，會看到「姓名變更請洽管理員」；不改就正常。真的要改名請管理員從帳號後台處理。

### C-2. `toolbox_register`

**改了什麼**：處別只接受前端註冊選單（`js/skyfun-departments.js` 的 `SKYFUN_BUSINESS_OFFICES` ＋ `SKYFUN_STANDALONE_DEPARTMENTS`）內的值，並**排除「總經理室」**；其他值（含「總經理室」、亂填的字串）回 `此處別需由管理員設定`。

允許清單：北一處、北二處、北三處、北四處、北五處、基一處、桃一處、竹一處、宜一處、中一處、中二處、中三處、中四處、中五處、中六處、彰一處、嘉一處、南一處、南二處、高一處、高二處、行政管理部、租賃管理部、電銷部、客服部、客滿部、財務部、商辦部。

**為什麼**：「總經理室」在多個功能被視為全公司可見（例如 `js/service-star.js` 的 `team === '總經理室'` → 全公司）；註冊時自選此處別可在核准時被忽略而取得過高權限。

**可能影響**：

- 前端註冊選單仍會顯示「總經理室」，選了送出會看到「此處別需由管理員設定」，需請管理員註冊後從後台設定處別（`toolbox_admin_set_team` 不受影響）。
- 日後 `js/skyfun-departments.js` 新增處別時，**這份清單也要同步加**，否則新處別無法註冊。
- 「新北二處」不在清單內（12/08 已統一為「北二處」）。

### C-3. `toolbox_set_my_team`

**改了什麼**：以 repo `supabase/toolbox-identity.sql` 的定義為底（live-defs 匯出檔內沒有此函式；原邏輯：登入有效且 active、目前處別為空才可設定、處別不可空、更新後回 `ok` ＋ `toolbox_user_payload`），加上與 C-2 **同一份處別白名單**（不含總經理室），不在清單回 `此處別需由管理員設定`。

**為什麼**：處別空白的帳號（舊帳號）可透過 `js/toolbox-auth.js`（約 386 行）的補設處別流程自選「總經理室」，繞過 C-2 的註冊限制。

**可能影響**：補設處別時選「總經理室」或清單外的值會看到「此處別需由管理員設定」；日後新增處別時，C-2 與 C-3 兩份清單都要同步加。

## D. 後台密碼暴力嘗試（中等5）— 依來源 IP 鎖定

**改了什麼**：

- 新表 `public.toolbox_admin_auth_failures(id bigserial, at timestamptz default now(), kind text, ip text)`，索引 `(at)`、`(ip, at)`；開 RLS、不給 anon/authenticated 任何權限（含 sequence）。另有 `alter table … add column if not exists ip text`，可重複執行。
- 新 helper（SECURITY DEFINER、STABLE、`search_path = public`，對 `public, anon, authenticated` revoke execute）：
  - `toolbox_admin_req_ip()`：從 `request.headers` 取 `cf-connecting-ip`，沒有就取 `x-forwarded-for` 第一段（逗號前、trim），再沒有或任何例外回 `'unknown'`。
  - `toolbox_admin_is_service()`：`request.jwt.claims` 的 `role` = `service_role` 時為 true，例外回 false。
- `toolbox_check_admin`、`toolbox_check_accounts_admin`（以 live-defs 為底，簽名與回傳型別不變）：
  1. 空密碼照舊直接回 false（不記錄、不延遲）。
  2. **service_role 呼叫**（Edge Function object-cancel／petition／subsidy-checkin）：不檢查鎖定、不記錄失敗、不 sleep，行為與原版相同。
  3. 其他呼叫：**同一 IP** 最近 10 分鐘失敗次數（兩個函式合計）≥ 20 → 直接回 false，不 sleep（避免佔住連線；**鎖定期間該 IP 用正確密碼也進不去**）。IP 為 `unknown` 時門檻改 200。
  4. 比對失敗 → 記一筆 `(kind, ip)`（`kind` = `admin` / `accounts_admin`，包在 `begin … exception when others then null end`，因為有 STABLE／唯讀交易的呼叫者，寫入可能失敗）＋ `pg_sleep(0.5)`。
- `admin_points_ops_secret_ok`（`language sql`、`stable`、`security definer`、`search_path = public`、簽名 `(p_secret text) returns boolean` 不變）：改成**先比對 ops_alert_secret**，相符就回 true，不相符才呼叫 `toolbox_check_admin`，避免排程／Worker 用 ops 密碼時被記成失敗並延遲。用 `CASE` 寫（PostgreSQL 不保證 `OR` 的求值順序）。
  - 註：原始定義以 repo `supabase/admin-points-lease-due-remind.sql` 為準，**ops_alert_secret 存在 `public.line_settings`，不是 `toolbox_settings`**；live-defs 匯出檔內沒有此函式，套用前建議在 SQL Editor 用 `select pg_get_functiondef('public.admin_points_ops_secret_ok(text)'::regprocedure);` 確認線上版本與 repo 相同。

**為什麼**：後台密碼只有一組、可無限次快速嘗試。改以 IP 計，是為了避免任何人連打錯密碼就讓所有管理者都進不去。

**可能影響**：

- 後台輸錯密碼會等 0.5 秒才回應。
- 鎖定**只影響該來源 IP**（同一辦公室共用對外 IP 的人會一起被鎖）。
- 若線上取不到來源 IP（`request.headers` 沒有 `cf-connecting-ip`／`x-forwarded-for`），所有人會共用 `unknown` 這一組，門檻 200 次。可在套用後查 `select ip, count(*) from public.toolbox_admin_auth_failures group by ip;` 確認是否都記成 `unknown`。
- service_role（Edge Function）不受鎖定、記錄、延遲影響。
- 一般前端有「帶空字串 p_secret」的呼叫不受影響（空密碼不記錄）。

**緊急解鎖**（SQL Editor，需處長同意）：

```sql
-- 解鎖單一 IP
delete from public.toolbox_admin_auth_failures where ip = '<被鎖的 IP>';
-- 全部解鎖
delete from public.toolbox_admin_auth_failures;
```

## E. 其他函式

除上述 A～D 列出的函式（含 D 段的 `admin_points_ops_secret_ok` 與兩個新 helper）外，未改其他函式。

---

## 套用後在測試站驗證步驟

1. **SQL 輸出**：確認 A 段 notice 列出每個被 revoke 的簽名，沒有出現「找不到函式」（若有，確認是否線上已無該函式）。
2. **權限確認**（SQL Editor）：`select has_function_privilege('anon', 'public.toolbox_check_admin(text)', 'execute');` 應為 false；`service_role` 應為 true。
3. **後台登入**：任一後台（財會、帳號後台、客訴後台）輸入正確密碼可進入；輸錯一次約 0.5 秒後顯示錯誤；`toolbox_admin_auth_failures` 多一筆，且 `ip` 欄是自己的對外 IP（不是 `unknown`）。
4. **Edge Function**：註銷物件申請後台、簽呈、租補打卡用後台密碼操作正常；故意輸錯時 `toolbox_admin_auth_failures` 不會新增紀錄（service_role 不記錄）。
4-1. **排程／Worker**：用 ops_alert_secret 的排程（租約提醒等）執行後，`toolbox_admin_auth_failures` 不應新增紀錄。
5. **上傳**：財務回報、人事回報、服務之星截圖、複審稽核、系統欄位更改通報、行政 Q&A 圖片／檔案各上傳一次，都要成功。
6. **附件顯示／下載**：開舊案件的附件（公開網址）可正常顯示；財會後台「一鍵下載全部資料」舊案件可下載（走公開網址 fallback）。
7. **列出擋住**：以 anon key 呼叫 `storage.from('fin-report').list('')` 應只看到 10 分鐘內上傳的檔（或空）。
8. **財會後台刪除案件**：刪除成功，訊息顯示附件留存；anon 呼叫 `storage.from('fin-report').remove([...])` 應無法刪除。
9. **身分補登**：姓名合格帳號改姓名 → 「姓名變更請洽管理員」；姓名不變 → 成功。姓名不合格帳號（測試帳號）可改成本名。
10. **註冊**：選「北一處」可註冊（待核准）；選「總經理室」→「此處別需由管理員設定」。
10-1. **補設處別**：處別空白的測試帳號登入後選「總經理室」→「此處別需由管理員設定」；選「北一處」→ 成功。
11. **月分數／Q&A 點數／交接／系統欄位更改通報**：各操作一次確認正常（驗證 A 段 revoke 沒有影響外層函式）。

## 回滾

執行 `rollback.sql`（同樣需處長同意）：

- A：對清單內函式（所有多載）`grant execute … to anon, authenticated`（apply 額外給 service_role 的 grant 保留，無害）。
- B：恢復 `fin_report_anon_delete`（`for delete to anon, authenticated using (bucket_id = 'fin-report')`）與各 `*_public_read`（`for select to public using (bucket_id = '<bucket>')`）。
- C／D：`toolbox_update_identity`、`toolbox_register`、`toolbox_check_admin`、`toolbox_check_accounts_admin` 恢復 live-defs 12/08 原版；`toolbox_set_my_team`（不檢查白名單）、`admin_points_ops_secret_ok`（原順序：先 `toolbox_check_admin` 再比對 `line_settings` 的 ops_alert_secret）恢復 repo 原版。
- D：刪除 helper `toolbox_admin_req_ip()`、`toolbox_admin_is_service()` 與 `toolbox_admin_auth_failures` 表（失敗紀錄會一併刪除）。

前端改動（不呼叫 storage remove）回滾 SQL 後仍可保留，不影響功能。
