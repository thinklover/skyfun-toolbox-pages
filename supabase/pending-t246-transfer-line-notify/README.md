# T-246 處長案件移轉：管理員按「轉客服」時一併 LINE 通知該地區租管師（待套用）

> **狀態：尚未套用。需為倢核准後**，才可由有權限的人在 Supabase SQL Editor 執行 `apply.sql`。
> 本目錄只是待核准 SQL，沒有在任何資料庫執行過（只在本機 PGlite 記憶體資料庫測試）。

## 用途（2026-12-28 為倢 16:57 拍板）
1. 管理員按「轉客服」（單筆或批次）時，除了原本通知**客服部全部啟用帳號**（不變），再依案件地址的縣市，LINE 通知**該地區租管師**。
2. 處長按「轉管理員」只通知黃怡婷——**完全不變**（不動 `escrow_handover_transfer_admin`）。
3. 租管師只發給「租賃管理部、啟用、已綁定 LINE」的帳號；跨區批次會分組，每位租管師只收到自己地區的案件；同一位租管師多筆合併成一則（最多列前 5 筆，超過加「…等共 N 件」）；和客服部重複的人不重複發。

## 檔案
| 檔案 | 內容 |
|---|---|
| `apply.sql` | 新增 3 個內部輔助函式＋`CREATE OR REPLACE escrow_handover_transfer_cs`（保留原本所有檢查、寫入、客服通知與回傳欄位）。可重複執行。 |
| `rollback.sql` | 刪除 3 個輔助函式，`escrow_handover_transfer_cs` 還原成線上現有定義（與 2026-12-28 只讀查到的 `pg_get_functiondef` 逐字一致），權限還原。可重複執行。 |

新增的輔助函式（`SECURITY DEFINER`、`search_path=public`，**revoke public/anon/authenticated**，只給 postgres／service_role）：
- `escrow_handover_rentmgr_city(p_addr text) → text`：地址 → 縣市（判斷不出回傳 null）
- `escrow_handover_rentmgr_region(p_addr text) → text`：地址 → 租管師地區；其他縣市回傳縣市名（例如「桃園市」），判斷不出回傳 null
- `escrow_handover_rentmgr_roster() → table(name, region)`：租管師名單

不新增、不修改任何資料表欄位。

## 地區對照
地址正規化：「臺」→「台」、去掉空白、去掉開頭郵遞區號與「台灣（省）」。從地址**開頭**判斷縣市；地址判斷不出時，若 caseKey 是 pair 類（`處長|pair|地址`）改用第三段判斷。dai 類（`處長|dai|編號`）沒有地址 → 無對應。

| 縣市 | 租管師地區 | 租管師（種子） |
|---|---|---|
| 台北市、新北市 | 雙北 | 林凌宇、羅偉融 |
| 台中市 | 台中 | 謝岑宗、逄旻絹 |
| 高雄市 | 高雄 | 李仲弦（帳號「李仲玹」）、李效誠、蔡佩珊、張佐華 |
| 台南市 | 台南 | 盧冠云、呂佶霖（無工具箱帳號）、林杰、莊雨蓁（未綁 LINE） |
| 嘉義市、嘉義縣 | 嘉義 | 廖宜嫻（帳號「廖宜嫺」） |
| **桃園市** | **無對應**（目前沒有租管師登記在桃園；不猜成雙北或北區） | — |
| 其他縣市（基隆、新竹、苗栗、彰化、南投、雲林、屏東、宜蘭、花蓮、台東…） | 無對應 | — |
| 判斷不出縣市 | 無對應（回傳「無法判斷縣市」） | — |

- 舊縣名：台北縣→新北市；桃園縣／台中縣／台南縣／高雄縣→該市。
- **名單來源**：`rentmgr_org_chart`（id=1 且 `groups` 非空）有資料時**以資料庫為準**：讀 `groups[].people[]`，排除 status 離職／待補、name 待補／從缺；city「雙北／台北／新北」算雙北，其餘依縣市名（例如「台中」「高雄市」）。資料庫有資料時不額外補人（張佐華若不在資料庫就不通知）。目前線上 `rentmgr_org_chart` 為 0 筆 → 用上表種子（= `js/rentmgr-org.js` DEFAULT ＋ `js/rentmgr-perf-data.js` RENTMGR_POINTS_ROSTER）。
- **姓名比對帳號**：去空白後比對 `toolbox_accounts.name`，且 `team='租賃管理部'`、`status='active'`；別名 李仲弦＝李仲玹、廖宜嫻＝廖宜嫺。只取 `line_bindings.line_user_id` 非空者。
- **王一芹**：租賃管理部啟用帳號，但組織圖／名冊查不到所屬地區 → 不列入任何地區，不會收到。

## 通知內容（每位租管師一則）
```
【星鴻工具箱｜代管案件移轉通知】
有 N 件（雙北）代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。
移轉人：黃怡婷
案件：
1. 台北市…
…等共 N 件      ← 超過 5 筆才有
```
用 `fin_report_push_accounts(array[該租管師 uid], 訊息)`，每位各自呼叫一次。客服那一則內容**不變**。

## 安全
- `p_test=true`（前端在非正式站一律帶）：**客服與租管師都不呼叫任何推播函式**，回傳仍附「預計通知的租管師名單與訊息預覽」（status = `test_mode`）。
- 租管師名單計算、單人推播都各自用 `exception` 包住；失敗只記在 `rentmgrNotify[].status/error` 或 `rentmgrError`，**不影響轉客服成功與客服通知結果**。
- `escrow_handover_transfer_cs` 權限與原本相同（anon／authenticated／service_role 可執行）。

## 回傳新增欄位（既有欄位意義不變）
- `rentmgrNotify`: `[{ name, region, count, status: sent|not_bound|failed|test_mode, error, messagePreview }]`
- `rentmgrSkipped`: `[{ name, region, reason }]`（有案件地區但沒收到：查無租賃管理部啟用帳號／尚未綁定 LINE／已在客服收件人中）
- `rentmgrUnmatchedRegions`: 例如 `["桃園市", "無法判斷縣市"]`
- `rentmgrError`: 名單計算失敗時的錯誤訊息（平常為空字串）

## 前端
`js/biz-escrow-handover.js`：轉客服確認文字／按鈕 title 說明會通知客服與該地區租管師；測試站提示「（測試站：只記錄狀態，不會發送 LINE 給客服與租管師）」；回傳有 `rentmgrNotify` 才在成功訊息後補租管師結果（資料庫未套用時維持原顯示）。`index.html` 快取版本 `?v=20261228-t246`，操作說明第 4 張卡同步。

## 測試
`node --test test/t246-transfer-line-notify.test.mjs`（PGlite 記憶體資料庫＋推播 stub，不連網、不發 LINE）。
