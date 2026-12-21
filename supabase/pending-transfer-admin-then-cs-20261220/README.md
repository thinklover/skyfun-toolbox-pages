# 處長代管案件移轉：兩段式「處長 → 轉管理員 → 管理員轉客服」（2026-12-20）

> **狀態：未套用。** 必須等為倢確認「套用」後，才可以在共用 Supabase（xpbownhiedurytlyqszu）執行 `apply.sql`。
> 本目錄只在本機 PGlite 測過，沒有連線任何遠端資料庫，也沒有發過任何 LINE。

## 這次改了什麼（白話）

原本：處長把 5 項勾完 → 直接按「轉客服」→ LINE 通知客服。

現在改成兩段：

1. **處長**：5 項（客服已在小群、修繕／保險／公證費已申請完畢、房客無呆帳、房客有領取300億、此案件無客訴）全部勾完，狀態變「可移交」
   → 按「轉管理員」或勾選多筆按「批次轉管理員 (N)」
   → 狀態變「已轉管理員」，合併發 **1 則** LINE 給管理員黃怡婷（**不列地址**）。
2. **管理員**：在「已轉管理員」的案件按「轉客服」或勾選多筆按「批次轉客服 (N)」
   → 狀態變「已轉客服」，合併發 **1 則** LINE 給客服部（列地址，前 5 筆）。
3. **客服**：處理好後照舊勾主列「客服已確認完成」，狀態顯示「客服已確認完成」。

狀態順序：缺 N 項 → 可移交 → 已轉管理員 → 已轉客服 → 客服已確認完成。

- 非管理員（處長、邱奕棋、客服部等）看到「已轉管理員」的案件只會看到徽章，沒有「轉客服」按鈕。
- 每個階段都只能轉一次；已轉客服的案件也不能再轉管理員。
- 批次時只要有一筆不符合（沒勾完、不是自己名下、已轉過…），**整批都不送出、也不發通知**，並回傳 `rejected` 清單說明原因。
- 已轉管理員後若處長又把某項取消勾選，管理員就不能轉客服（「尚未全數完成」）。

## 管理員名單

| 姓名 | 角色 |
|---|---|
| 黃怡婷 | 管理員，**收「轉管理員」LINE 通知的人**，可以轉客服 |
| 簡為倢 | 視為**工具箱系統管理員**，可以轉客服（不收轉管理員通知） |

> **假設：** 簡為倢列為管理員是本次的判斷（為倢是工具箱系統管理員），指示中只明確提到黃怡婷。若不需要，請把
> `apply.sql` 的 `escrow_handover_is_admin` 與前端 `js/biz-escrow-handover.js` 的 `ADMIN_NAMES` 一起改成只有黃怡婷。
> 判斷方式只用姓名（與 `escrow_handover_scope` 的全區名單相同做法）。

## 資料表欄位（`public.escrow_handover_checks`）

全部用 `add column if not exists`，可重跑。

12/18 的欄位（線上目前還沒有，本檔一併加入）：

| 欄位 | 型別 | 說明 |
|---|---|---|
| `note` | text not null default '' | 備註（最多 500 字） |
| `transferred_to_cs_at` | timestamptz | 轉客服時間 |
| `transferred_to_cs_by` | uuid → toolbox_accounts(id) on delete set null | 轉客服操作人 |
| `transferred_to_cs_by_name` | text not null default '' | 轉客服操作人姓名 |
| `cs_notify_status` | text（CHECK：sent／not_bound／failed／test_mode） | 客服 LINE 通知結果 |
| `cs_notify_error` | text not null default '' | 客服通知錯誤訊息 |

12/20 新增：

| 欄位 | 型別 | 說明 |
|---|---|---|
| `transferred_to_admin_at` | timestamptz | 轉管理員時間 |
| `transferred_to_admin_by` | uuid → toolbox_accounts(id) on delete set null | 轉管理員操作人（處長） |
| `transferred_to_admin_by_name` | text not null default '' | 轉管理員操作人姓名 |
| `admin_notify_status` | text（CHECK：sent／not_bound／failed／test_mode） | 管理員 LINE 通知結果 |
| `admin_notify_error` | text not null default '' | 管理員通知錯誤訊息 |

資料庫**不存地址**；地址只由前端帶進來給「轉客服」通知文案用。

其他函式：`escrow_handover_list` 多回傳 `isAdmin` 與每筆的管理員欄位；`escrow_handover_set`／`escrow_handover_set_note`
回傳物件多帶管理員欄位；內部函式 `escrow_handover_is_admin`、`escrow_handover_item` 不開放給 anon／authenticated。

## 兩個 RPC

兩支參數相同：`(p_token text, p_cases jsonb, p_test boolean default false)`；
`p_cases` 為 `[{ "caseKey": "...", "address": "..." }, ...]`（也接受純字串 caseKey），一次最多 200 件，caseKey 自動去重。
`p_test = true`（前端在 toolbox.skyfunsystem.com 以外自動帶）→ 只記錄狀態 `test_mode`，**絕不呼叫推播函式**。

回傳：`{ ok, count, items, notifyStatus, recipients, notifyError, testMode, messagePreview }`；失敗時 `{ ok: false, error, rejected? }`。

### `escrow_handover_transfer_admin`（處長 → 管理員）

- 誰可以用：有頁面權限的人（處長只能轉自己名下；全區權限者可轉全部）。
- 條件：5 項全勾、尚未轉管理員、尚未轉客服。
- 通知：`admin_points_line_push('黃怡婷', 訊息)`；黃怡婷沒綁 LINE → `not_bound`（「管理員尚未綁定 LINE」）；LINE 未設定或推播出錯 → `failed`。
  通知失敗不影響轉交本身（狀態照樣寫入）。

### `escrow_handover_transfer_cs`（管理員 → 客服）

- 誰可以用：**只有管理員**（黃怡婷、簡為倢），其他人一律回「只有管理員可以轉客服」。不限自己名下。
- 條件：已轉管理員、尚未轉客服、5 項仍全勾。
- 通知：`fin_report_push_accounts(客服部啟用帳號, 訊息)`；與 12/18 相同。

## 通知文案

### 轉管理員（給黃怡婷）— **不列地址**（12/20 為倢補充指示）

單筆或批次都一樣，只有標題、件數、轉交人三行，不列任何租賃地址：

```
【星鴻工具箱｜代管案件移轉通知】
有 6 件代管案件已轉交管理員，請至工具箱「處長代管案件移轉」確認後轉給客服。
轉交人：處長丁
```

### 轉客服（給客服部）— 維持列地址（未改）

列前 5 筆地址，超過 5 筆加「…等共 N 件」：

```
【星鴻工具箱｜代管案件移轉通知】
有 6 件代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。
移轉人：黃怡婷
案件：
1. 桃園市桃園區大興西路二段55號4樓之3
2. 地址2
3. 地址3
4. 地址4
5. 地址5
…等共 6 件
```

## 套用前提

以下必須已套用在共用資料庫：

- `supabase/pending-escrow-handover/`、`pending-escrow-handover-300yi-20261214/`、`pending-escrow-no-complaint-20261217/`
- `pending-fin-reject-notify-20261210/`（`fin_report_push_accounts`）
- `admin-points-spot-notice.sql`（`admin_points_line_push`）
- `pending-t150-zone-access-20261217/`（`escrow_handover_scope` 現行版）

本檔以 `pending-transfer-handover-notify-20261218/apply.sql` 為基礎，**取代它**（12/18 那包不用再另外套）：
可直接套在目前線上狀態（沒有 12/18 欄位），也可套在已套過 12/18 的資料庫（資料保留，可重跑）。

前端：資料庫還沒套用時（list 沒有 `isAdmin`／`transferredToAdminAt`，或找不到函式），兩段轉交與備註都只存本機 localStorage、
不發 LINE，畫面會明確提示「資料庫尚未套用…目前僅暫存於本機」。管理員身分此時以姓名判斷。

## 測試

```
node /workspace/fin-huang-cards-20261215/pending-transfer-admin-then-cs-20261220/test-pglite.mjs
```

本機 PGlite（全新記憶體資料庫、推播函式為 stub，不連遠端、不發 LINE），共 11 項，包含：
套用／重跑、欄位與權限、list 的 isAdmin、處長轉管理員（含整批拒絕）、重複轉被拒、非管理員轉客服被拒、
未轉管理員不能轉客服、管理員轉客服、**轉管理員通知單筆與 6 筆批次都不含任何地址**、轉客服通知仍列地址、
p_test 不推播、LINE 狀態對應、rollback 回到線上狀態、已套 12/18 再套新版。

## 回滾

```
-- 在共用資料庫執行（同樣需為倢同意）
\i rollback.sql
```

`rollback.sql` 會還原到「12/18 之前的線上版本」：drop `escrow_handover_transfer_admin`、`escrow_handover_transfer_cs`、
`escrow_handover_set_note`、`escrow_handover_item`、`escrow_handover_is_admin`；`escrow_handover_list`／`escrow_handover_set`
還原為 12/17 版；刪除 2 個 CHECK 與 11 個欄位。可重複執行；5 項勾選資料保留。

⚠ drop column 會**永久刪除**備註、轉管理員、轉客服紀錄；需要保留請先依 `rollback.sql` 開頭的註解備份成
`escrow_handover_checks_stage_bak`。前端會自動退回本機暫存模式，不會壞掉。
