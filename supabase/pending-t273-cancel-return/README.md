# T-273 星鴻註銷物件申請：退回補正

> **狀態：** 第一輪（只有邱奕棋可退回、LINE 預設關）已套用在線上。
> 第二輪（為倢 2026-12-30 09:56：三位審核人可退回＋退回 LINE 通知送件人）**尚未套用**，增量檔在 `/workspace/t273/round2/`（見下方「第二輪」）。
> 本目錄的 `apply.sql` 是**新鮮套用**用的完整版，已包含第二輪內容；線上已有第一輪時**不要**重跑它，請用增量檔。
> 本次**不需要**也**不可以**執行 `lockdown-legacy-secret.sql`。

## 需求
- 為倢 2026-12-30 09:24：審核人可以把「未審核」的申請退回給申請人，退回時必須填原因；申請人看得到退回原因和退回人，可以修改內容後重新送出；重新送出後回到「未審核」。
- 為倢 2026-12-30 09:56（第二輪）：
  1. 退回權限開放給現有三位審核人：**邱奕棋、黃怡婷、簡為倢**，只限 `status = 'active'` 帳號。前端與資料庫函式都檢查。
  2. 退回時 **LINE 通知送件人**，沿用「不同意解編」通知送件人的同一套機制（`object_cancel_notify_decision`：`line_settings.channel_access_token` ＋送件人的 `line_bindings` ＋ `net.http_post`）。訊息含退回原因，並提醒申請人修改後重送。
  3. LINE 開關獨立一個步驟：先測試，上正式版時才全面開啟。
- 同意解編／不同意解編／撤銷決定與其他人的權限不變。

## 設計：只新增，不改既有
共用 Supabase 沒有測試／正式之分，正式站舊前端也在用，所以：
- **不修改**任何現有函式（`object_cancel_submit`、`object_cancel_decide`、`object_cancel_can_decide`、`object_cancel_notify_decision`、`object_cancel_list`、`object_cancel_admin_update`…）、觸發器、欄位、CHECK 約束。`object_cancel_can_decide` 只被呼叫。
- `object_cancel_requests.status` 仍只會是 `pending`／`done`／`rejected`。
- 「已退回補正」＝ `status = 'pending'` **且** `object_cancel_returns.is_returned = true`。舊前端看到的就是一般「未審核」，完全不受影響。
- `apply.sql` 開頭有防呆：若 4 個新函式名稱在線上已存在（且新表不存在），直接 `raise exception` 停止，不會覆蓋既有函式。

### 新資料表（RLS 開啟、revoke anon/authenticated，只能經由下列 SECURITY DEFINER 函式存取）
| 表 | 用途 |
|---|---|
| `object_cancel_returns` | 每筆申請一列：`is_returned`（目前是否退回中）、`reason`、`returned_by`、`returned_by_name`、`returned_at`、`return_count`、`resubmitted_at`、`line_at`、`line_error`、`updated_at`。`request_id` 參照 `object_cancel_requests(id) on delete cascade`（後台刪除申請時一起刪）。 |
| `object_cancel_return_log` | 歷史：每次 `return`（退回）／`resubmit`（重送，含重送前欄位 `before_data`）／`auto_clear`（已被審核，自動結束退回）一列。 |
| `object_cancel_return_settings` | 設定：`return_line_enabled` 預設 `'false'`。 |

### 新函式（`security definer`、`search_path = public`；revoke public 後 grant execute 給 anon, authenticated, service_role，比照 `object_cancel_decide`）
| 函式 | 說明 |
|---|---|
| `object_cancel_can_return(p_uid uuid) → boolean` | 雙重限制：帳號 id 在三位審核人清單（邱奕棋 `4fcc3bee-…`、黃怡婷 `b4b00e86-…`、簡為倢 `5b1090c3-…`）且 `status='active'`，**而且** `object_cancel_can_decide(p_uid)` 為 true。`can_decide` 日後加人不會自動得到退回權限。 |
| `object_cancel_return(p_token, p_id, p_reason) → json` | 登入（`admin_qa_user_id`）→ 非三位審核人回「只有邱奕棋、黃怡婷、簡為倢可以退回補正」→ 原因 trim 後空白回「請填寫退回原因」，超過 1000 字回錯誤 → `for update` 鎖住申請列，必須 `status='pending'` 且目前不是退回中 → 寫入／更新 `object_cancel_returns`（`return_count + 1`）與 log。開關開啟時才 LINE 通知送件人；LINE 發送失敗不影響退回本身，只記 `line_error`。 |
| `object_cancel_resubmit(p_token, p_id, p_data) → json` | 只有原送件人（`user_id = 登入者`）且目前退回中才可呼叫。欄位驗證與線上 `object_cancel_submit` **逐條相同**（必填、處所／區域／型態清單、日期 2010 以後／5 年內／迄 ≥ 起／20 年內、業務備註去空白至少 100 字且寫到關懷或挽留）。只更新 12 個申請欄位，不動 `user_id`、`created_at`、`status`（維持 pending）與審核欄位；`is_returned=false`、記 `resubmitted_at`，保留上次退回原因。不發 LINE。 |
| `object_cancel_return_info(p_token) → json` | 登入即可。回 `{ ok, canReturn, lineEnabled, items: [{ id, isReturned, reason, returnedByName, returnedAt, returnCount, resubmittedAt, mine }] }`，只回有退回紀錄的申請。另做自我修正：退回中的申請若已被（舊前端／後台）審核為 done／rejected，把 `is_returned` 清成 false 並記 `auto_clear`，避免之後「撤銷決定」回到 pending 時被誤認為退回中。 |

## LINE 通知開關
預設 **關閉**（`'false'`）：`object_cancel_return` 完全不呼叫 `net.http_post`。開啟（上正式版時，見 `/workspace/t273/round2/enable-line.sql`）：

```sql
update public.object_cancel_return_settings set value = 'true', updated_at = now() where key = 'return_line_enabled';
```

關閉：把 `'true'` 改回 `'false'`。開啟後發給送件人（`object_cancel_requests.user_id`）已綁定的 LINE（`line_bindings`），token 取 `line_settings.channel_access_token`，與 `object_cancel_notify_decision` 相同。結果記在 `object_cancel_returns.line_at`／`line_error`，前端退回後會顯示「已 LINE 通知送件人」或沒通知到的原因。訊息格式：

```
↩️ 星鴻註銷物件申請：已退回補正
<送件人> 您好：
您 <M/D> 送出的註銷申請已被退回，請依退回原因修改後重新送出。

📍 <地址>
申請：<處所>・<申請人>
退回原因：<原因>
退回人：<退回人>（<M/D HH:MI>）

請到工具箱「行政專區 → 星鴻註銷物件申請」打開這筆申請，按「✏️ 修改並重新送出」；重新送出後會回到「未審核」再審核。
```

## 第二輪（增量，線上已有第一輪時使用）
檔案在 `/workspace/t273/round2/`：
| 檔案 | 內容 |
|---|---|
| `apply-round2.sql` | 防呆（第一輪表／函式必須存在；`object_cancel_can_decide` 必須存在且含三位審核人）→ 只 `create or replace` `object_cancel_can_return`、`object_cancel_return`（內容與本目錄 `apply.sql` 逐字相同）→ 重下第一輪相同的 revoke／grant。**不改** LINE 開關值、不動表與資料、不動 `object_cancel_resubmit`／`object_cancel_return_info`。 |
| `enable-line.sql` | 獨立步驟：確認已套用第二輪後，把 `return_line_enabled` 設為 `'true'`。測試完成、上正式版時才執行。 |
| `rollback-round2.sql` | 把 `return_line_enabled` 設回 `'false'`，並把兩個函式還原為第一輪定義（只有邱奕棋可退回）。不刪任何退回紀錄。 |

建議順序：`apply-round2.sql` → 前端上線 → 三位審核人實測退回（LINE 仍關）→ 上正式版時執行 `enable-line.sql`。

## 已知、刻意不處理（不改既有函式的代價）
- 線上 `object_cancel_decide`／`object_cancel_admin_update` 不知道退回狀態：舊前端或後台仍可直接對退回中的申請按同意／不同意。新前端在退回中**不顯示**同意／不同意按鈕；若真的被審核，`object_cancel_return_info` 會自動結束退回（見上）。
- `object_cancel_daily_remind`（每日提醒邱奕棋未審核件數）與 `object_cancel_counts_json` 會把退回中的件數算在「未審核」內。
- 後台「儲存備註」只寫 `object_cancel_requests.admin_note`，不會影響 `object_cancel_returns`（不同表）。
- 申請人重送時**不會**再次 LINE 通知審核人（需求：不發 LINE）。
- LINE 開關是全域的（沒有只對特定人開的測試模式）。

## 套用後檢查
```sql
select key, value from public.object_cancel_return_settings;               -- 開 LINE 前 return_line_enabled = false
select proname, proacl from pg_proc where proname like 'object_cancel_%return%' or proname = 'object_cancel_resubmit';
select relname, relrowsecurity from pg_class where relname like 'object_cancel_return%';  -- 都是 true
select pg_get_functiondef('public.object_cancel_can_return(uuid)'::regprocedure);   -- 三位審核人＋object_cancel_can_decide
```

## 回復
- 只回到第一輪：`/workspace/t273/round2/rollback-round2.sql`。
- 整個 T-273 移除：執行本目錄 `rollback.sql`：只刪除本次新增的 4 個函式與 3 張表（含所有退回紀錄）；不動其他任何東西。前端在函式不存在時會自動退回舊行為（列表照常顯示，不出現退回功能）。

## 前端（分支 t273-cancel-return）
- `js/admin-cancel-form.js`：退回按鈕以伺服器 `canReturn` 為準，前端再要求登入帳號 id 在 `DECIDE_ACCOUNT_IDS`（三位審核人）；權限文字改為「只有邱奕棋、黃怡婷、簡為倢可以退回補正」。同意／不同意解編不變。
- `index.html`：快取版本號 `js/admin-cancel-form.js?v=20261214-mrg1-r2all1-t273`（正式版現有版本號後加 `-t273`）、徽章樣式。
- `admin/object-cancel-dashboard.html`、`admin/admin-points-dashboard.html`：退回中的案件標示「已退回補正」（呼叫 `object_cancel_return_info`，失敗就照舊）。這兩頁直接開啟、沒有快取版本參數。
