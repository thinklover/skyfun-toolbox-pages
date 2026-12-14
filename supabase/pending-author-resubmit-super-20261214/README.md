# 系統欄位更改通報：填寫人「修改並重新送出」可直接轉給管理員

**狀態：已套用 2026-12-14（處長 11:52「套用 上正式版」；migration bsc_author_resubmit_super_20261214）。**

套用後驗證（唯讀）：線上函數本體與 apply.sql 完全一致；#537／#542 重送後判斷為需管理員（可轉），#518／#522／#532／#539 這類可自行修改案件會被擋；不帶旗標時走原邏輯。未實際送出重送、未發 LINE。

## 來由

處長 2026-12-14 10:58：填寫人（作者）在「修改並重新送出」時，可以直接選「轉給管理員」。
修改項目包含提前解約（或物件租金等需管理員項目）時，重送對話框顯示「需管理員」，並提供直接轉交管理員（黃怡婷）的選項；後端也要允許。

原本退件後重送一定回到退件的處長／行政（前端必選修改人並送 `modifierName`），之後還要再由處長或行政按「轉交管理員」，多一輪。

## 規則（`public.biz_system_change_resubmit`）

新增讀取 `p_data->>'forwardToSuper'`，值為 `true`／`t`／`1`（不分大小寫）時視為填寫人要求直接轉管理員。

- **旗標為 true：**
  1. 先依原本流程檢查權限、狀態、修改人（若有送）、地址／媒合編號／內容、系統問題資料、節點、附件，並算出原本的回送層級。
  2. 算出「重送後」的 `transfer_extra`（`v_new_extra`，含 `systemIssue`、`contractStatus`、`systemBug`、`modifyFields`、租管案的 `route`），與重送後的內容、節點。
  3. 若 `public.biz_system_change_is_self_editable(v_new_extra, v_content, v_nodes)` 為 true → 回傳 `ok:false`、`error`「此情況行政、主管（含處長）可自行修改，不需轉管理員」，不寫入任何資料。
  4. 否則：`handler_level = 'super'`、`handler_admin_name = '黃怡婷'`（與 `biz_system_change_transfer` 轉管理員一致），回傳 `returnLevel: 'super'`、`notifyName: '黃怡婷'`。
  5. 紀錄（`admin_note`）：`填寫人重新送出並轉管理員｜<填寫人> → 黃怡婷｜YYYY/MM/DD HH24:MI`。
  6. LINE 通知黃怡婷（沿用原本 `admin_points_line_push`），訊息標題「系統欄位需管理員處理（重新送出）」，並註明填寫人勾選需管理員處理。
- **旗標不存在或 false：** 行為與現在完全相同。

後端只擋「可自行修改」的情況；前台另外只在「需管理員」時才顯示勾選項（見下方），所以後端比前台寬一點（例如舊單非系統問題、沒提到提前解約，後端也會接受轉管理員），這是刻意的：後端只負責保證「可自行修改的案件不會被丟給管理員」。

### 與基準的差異

`apply.sql` 以 `live_resubmit.sql`（共用資料庫唯讀讀出，md5 `1aa2bfe68ca7676678d7257e78a39e21`）為基礎，只改：

- 開頭 `--` 註解（未套用說明）。
- `declare` 新增 `v_forward_super`、`v_new_extra`。
- 回送層級計算之後新增：計算 `v_new_extra`、旗標判斷、轉管理員的紀錄文字。
- `update` 中 `handler_admin_name` 多一個 `when v_forward_super then '黃怡婷'`；`transfer_extra = v_new_extra`。
  `v_new_extra` 與原本 `update` 內的運算式相同，只是把欄位 `transfer_extra` 換成 `v_row.transfer_extra`；
  該列在函數開頭已 `select … for update` 鎖定，兩者是同一個值，所以旗標 false 時寫入內容不變。
- LINE 訊息：旗標 true 時換成需管理員版本。

其餘逐位元組相同。不含 grant／revoke，不動其他函數或資料列。

## 前後相容

| 前端 | 後端 | 結果 |
| --- | --- | --- |
| 舊前端（不送 `forwardToSuper`） | 新後端 | 旗標不存在 → 與原行為相同。 |
| 新前端，未勾選 | 新／舊後端 | 不送旗標，與原行為相同（必選修改人）。 |
| 新前端，勾選「直接轉給管理員」 | **舊後端（SQL 未套用）** | 舊函數不讀 `forwardToSuper`，旗標被忽略；新前端勾選時送 `modifierName: ''`，所以舊後端走「沒選修改人」分支 → 回到原退件層級（`reject_return_level`，沒有則依 `handler_admin_name`／租管／營業處經理），不會出錯。前台依回傳 `returnLevel` 判斷：不是 `super` 時顯示原本的「已重新送出，並已通知 ○○ 重新審核」，不會誤說已轉管理員。 |
| 新前端，勾選 | 新後端 | 轉給黃怡婷，前台顯示「已重新送出並轉交管理員（黃怡婷）…」。 |

（已對照 `live_resubmit.sql` 確認：舊函數只讀 `address`、`matchNo`、`content`、`modifierName`、`modifierTeam`、`nodes`、`attachments`、`route`、`systemBug`、`modifyFields` 與 `biz_system_change_parse_system_issue(d)` 用到的欄位，不讀 `forwardToSuper`；`modifierName` 為空時走第 152–173 行的原退件層級分支。）

## 前台

`js/biz-system-change.js`、`index.html`（快取 `?v=20261214-earlyterm3`）、`css/biz-system-change.css`：

- 「修改並重新送出」對話框（只在 resubmit 模式；補件 patch 模式整個修改人區塊隱藏）新增「需管理員」區塊與核取方塊「直接轉給管理員（黃怡婷）」，預設隱藏。
- needsSuper：以對話框目前內容組暫時案件，`!isSelfEditableCase(暫時案件)` 且（原案件是系統問題且已選契約狀態｜含物件租金節點｜提到提前解約｜物件押金）。舊單（原本非系統問題）只在提前解約／物件租金／物件押金時才算。
- 修改人、要修改的欄位、內容、節點、契約狀態變動時即時更新。
- 勾選時修改人可不選（下拉停用），送出 `forwardToSuper: true`、`modifierName: ''`。

## 驗證方式（套用後）

```sql
-- 1) 定義已含新段落
select position('forwardToSuper' in pg_get_functiondef(
  'public.biz_system_change_resubmit(text,bigint,jsonb)'::regprocedure)) > 0;   -- 預期 true

-- 2) 判斷函數（與轉管理員共用）
select public.biz_system_change_is_self_editable(
  '{"systemIssue":true,"contractStatus":"預審中","modifyFields":"得提前解約改不得"}'::jsonb,
  '【系統問題｜契約狀態：預審中｜細項：得提前解約改不得】\n內容', '["契約書內容"]'::jsonb);  -- 預期 false（可轉管理員）
select public.biz_system_change_is_self_editable(
  '{"systemIssue":true,"contractStatus":"預審中","modifyFields":"地址"}'::jsonb,
  '【系統問題｜契約狀態：預審中｜細項：地址】\n內容', '["物件資料"]'::jsonb);              -- 預期 true（會被擋）
```

前台實測（測試版）：

1. 找一筆退回給自己的案件，按「修改並重新送出」：只改地址等一般欄位（預審中）→ 不顯示「需管理員」區塊，流程同原本。
2. 在「要修改的欄位」打「提前解約」或勾「物件租金」→ 即時出現「需管理員」區塊；提前解約提示也提到可直接勾選。刪掉後區塊消失、勾選自動取消。
3. 勾選「直接轉給管理員」→ 修改人下拉停用，不選也能送出；送出後顯示「已重新送出並轉交管理員（黃怡婷）…」，案件變「待管理員」，`handler_admin_name = '黃怡婷'`，紀錄有「填寫人重新送出並轉管理員」，黃怡婷收到 LINE。
4. 補件（編輯內容／補上傳）對話框不出現此區塊。
5. 以 API 直接送 `forwardToSuper: true` 給可自行修改的內容 → 回 `此情況行政、主管（含處長）可自行修改，不需轉管理員`，資料未變。

## 回滾方式

執行 `rollback.sql`（開頭兩行註解之後與 `live_resubmit.sql` 逐位元組相同），再確認：

```sql
select position('forwardToSuper' in pg_get_functiondef(
  'public.biz_system_change_resubmit(text,bigint,jsonb)'::regprocedure)) = 0;   -- 預期 true
select md5(pg_get_functiondef(
  'public.biz_system_change_resubmit(text,bigint,jsonb)'::regprocedure));
-- 預期與套用前讀出值相同（1aa2bfe68ca7676678d7257e78a39e21，視讀出方式的結尾換行而定）
```

前台回滾：移除 `#bsc-edit-super-box` 與相關 JS（`editNeedsSuper`、`syncEditSuperBox`、`forwardToSuper`），並更新 `index.html` 快取字串。前台未回滾而只回滾 SQL 也安全（旗標被忽略，回到原退件層級，見「前後相容」）。
