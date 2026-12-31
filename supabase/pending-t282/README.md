# T-282 信任租調閱紀錄：各處所調閱件數儀表板

**狀態：** 不需套用 SQL。本次沒有連線資料庫、沒有執行任何 SQL、沒有部署。

## 為什麼沒有 apply.sql / rollback.sql

調閱紀錄清單**不是**走 Supabase RPC，而是前端 `js/trust-rent.js` 呼叫 Cloudflare Worker：

`GET https://skyfun-trust-rent.dahwork123.workers.dev/api/requests?month=YYYY-MM|all[&status=…]`

Worker 已在伺服器端依登入者裁切可見範圍，並回傳：

| `view_scope` | 意義 | 清單內容 |
| --- | --- | --- |
| `all` | 全部檢視 | 全部調閱紀錄 |
| `area` | 區主管 | 轄區各處＋本人送出 |
| `office` | 處長 | 本處＋本人送出 |
| `self` | 一般同仁 | 僅本人送出 |

儀表板只加總**目前這支清單 API 已回傳、且該使用者本來就看得到**的件數（處所＝申請人單位 `applicant_dept` 等欄位），沒有另外讀取其他處所的明細或個資。

因此：

- 不必新增 aggregate RPC。
- 本目錄不放 `apply.sql` / `rollback.sql`（沒有要建立或還原的資料庫物件）。
- 若日後 Worker 改成區主管只能看到自己送出的紀錄、卻仍要顯示轄區各處件數，才需要另做「只回傳件數、不含個資」的伺服器端彙總；目前正式清單行為不是這樣。

## 前端可見規則（與清單權限對齊）

- 簡為倢、黃怡婷、邱奕棋：全部處所。
- 處長（Worker `view_scope=office`，或職稱／姓名對上 `js/toolbox-auth.js` 的營業處經理與 `js/office-directory.js` 處長）：只顯示自己的處所。
- 區主管（Worker `view_scope=area`，或姓名對上 `js/admin-points-core.js` 的 `AREA_MANAGERS`、職稱區協理／營業區協理）：顯示該區處所。
- 其餘同仁：不顯示儀表板。
