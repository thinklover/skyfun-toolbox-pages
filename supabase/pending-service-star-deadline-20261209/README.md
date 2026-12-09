# 星鴻服務之星：截止上傳時間 116/02/28 晚間 18:00

處長 12/09 交辦：「系統要設定截止上傳的時間」，並改成房東、房客的五星好評都算。

**狀態：已套用到共用 Supabase xpbownhiedurytlyqszu（處長 12/09 說「套用」）。** 套用時 apply_migration 回報 migration 版本號重複（同一秒另一個 migration admin_newhire_notify_schedule_20261209 已用掉 20261209144947），但 SQL 本身已生效：所有 service_star_* 函式定義與本機套用後的版本逐一比對 md5 相同，設定值 2027-02-28T18:00:00+08:00。migration 紀錄裡沒有這筆，之後查紀錄時以本 README 為準。回滾用 rollback.sql。

## 目的

- 上傳在 **2027-02-28 18:00 台北時間（116/02/28 晚間 18:00）** 真的截止，前端、RPC、Storage 三層都擋。
- 截止時間集中成一個設定值，日後調整不用改函式。
- 後端錯誤訊息的「房東」改成「房東／房客」。

## 改了什麼（apply.sql）

基準是 `supabase/service-star.sql`（12/2 已執行版本）。

| 項目 | 內容 |
|---|---|
| 新表 `public.service_star_settings` | `key text primary key, value text not null, note text, updated_at timestamptz default now()`；放入 `upload_closes_at = 2027-02-28T18:00:00+08:00`。開 RLS，並 revoke public／anon／authenticated 的所有權限（只給 security definer 函式讀）。 |
| 新函式 `service_star_upload_closes_at()` | 回傳 timestamptz。讀設定值；缺漏或格式錯時用預設 `2027-02-28 18:00+08`。security definer。 |
| 新函式 `service_star_upload_open()` | 回傳 boolean：`now() < service_star_upload_closes_at()`。security definer。anon、authenticated 都可以 execute（Storage policy 要用）。 |
| `service_star_submit(text, jsonb)` | 原本的「`v_today > 2027-02-25`」改成 `if not service_star_upload_open()`，回傳「已截止收件（116/02/28 晚間 18:00 截止收件）」。「請填房東姓名」改成「請填房東／房客姓名」；「你已上傳過這位房東，同一房東限計 1 筆」改成「你已上傳過這位房東／房客，同一房東客限計 1 筆」。拿掉不再使用的 `v_today` 變數。其他邏輯、簽章、security definer、search_path、grant 都不變。 |
| `service_star_prepare_upload(text, text)` | 登入檢查後多一道截止判斷（截止後不再發上傳路徑）。其他不變。 |
| `service_star_mark(...)` | 只改錯誤訊息：「同一業務對房東「…」已有合格的一筆，同一房東限計 1 筆」改成「…房東／房客「…」…同一房東客限計 1 筆」。邏輯不變。 |
| Storage policy `service_star_anon_insert` | `with check (bucket_id = 'service-star')` 改成 `with check (bucket_id = 'service-star' and public.service_star_upload_open())`，截止後也不能再上傳截圖。讀取 policy 不變，已上傳的截圖仍看得到。 |

**不改：** `service_star_reviews` 的欄位、既有資料、`review_at` 期間限制（`service_star_period_chk`）、其他函式（my、admin_list、withdraw、actor）。

## 日後怎麼調整截止時間

兩邊都要改，而且要一致：

1. 資料庫（套用 apply.sql 後）：

   ```sql
   update public.service_star_settings
      set value = '2027-03-05T18:00:00+08:00', updated_at = now()
    where key = 'upload_closes_at';
   ```

   值要帶時區（`+08:00`），不然會用資料庫 session 時區解讀。

2. 前端：`js/service-star.js` 裡的 `PERIOD.uploadClosesAt` 改成同一個時間，`PERIOD.deadline`（日期）與 `PERIOD.deadlineLabel`（畫面文字，例「116/03/05 晚間 18:00」）也一起改。`index.html` 業務專區橫幅 `#service-star-banner` 的「截止 116/02/28 晚間 18:00」也要改。改完更新 `index.html` 裡 `service-star.js` 的 `?v=` 快取字串，再重新部署。

   前端不會呼叫 RPC 讀這個設定（避免多一個要登入的依賴），所以**只改資料庫不改前端**時：畫面仍照舊時間顯示開放或截止，但實際送出以資料庫為準。

   錯誤訊息中的「116/02/28 晚間 18:00」是寫死在 `service_star_submit`、`service_star_prepare_upload` 的文字；若截止時間改了，也要一併改這兩個函式的訊息。

## 驗證方式（套用後）

```sql
-- 1. 設定與函式
select * from public.service_star_settings;
select public.service_star_upload_closes_at();   -- 2027-02-28 10:00:00+00（= 台北 18:00）
select public.service_star_upload_open();        -- 現在（截止前）應為 true

-- 2. 權限：anon 不能直接讀設定表，但能呼叫函式
set role anon;
select public.service_star_upload_open();        -- 可以
select * from public.service_star_settings;      -- 應該 permission denied
reset role;

-- 3. Storage policy
select policyname, with_check from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and policyname = 'service_star_anon_insert';

-- 4. 模擬截止（在交易裡試，最後 rollback，不影響正式設定）
begin;
update public.service_star_settings set value = '2020-01-01T00:00:00+08:00' where key = 'upload_closes_at';
select public.service_star_upload_open();                         -- false
select public.service_star_prepare_upload('<測試 token>', 'jpg'); -- {"ok":false,"error":"已截止收件（116/02/28 晚間 18:00 截止收件）"}
rollback;

-- 5. 設定缺漏時的預設
begin;
delete from public.service_star_settings where key = 'upload_closes_at';
select public.service_star_upload_closes_at();   -- 仍為 2027-02-28 10:00:00+00
rollback;
```

前端：在測試站把 `PERIOD.uploadClosesAt` 暫時改成幾分鐘後，開著「上傳證明」頁等時間到，約 30 秒內應自動換成「已截止收件」，送出鈕停用；「我的進度」仍可看。

## Rollback

執行 `rollback.sql`：

1. Storage policy `service_star_anon_insert` 還原成 `with check (bucket_id = 'service-star')`。
2. `service_star_prepare_upload`、`service_star_submit`、`service_star_mark` 還原成 `supabase/service-star.sql` 的原定義（含原本 116/02/25 的截止判斷與「房東」文字）。
3. drop `service_star_upload_open()`、`service_star_upload_closes_at()`、`service_star_settings`。

不動 `service_star_reviews` 的資料。若前端已部署新版，回滾 SQL 後畫面仍會顯示 116/02/28 18:00，但後端會在 116/02/25 後擋下送出。要完全還原，前端也要一起回到舊版。
