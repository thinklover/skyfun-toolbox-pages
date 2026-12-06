# 客訴處理專區：案件存資料庫＋依處所控管＋後台（待核准）

這份 SQL **還沒套用**；套用前，客訴案件仍只存在各人電腦的瀏覽器。前台已寫成「函式存在就用資料庫，不存在就維持本機暫存」，所以先上測試站不會壞。

## 做了什麼

- 新增資料表 `complaint_desk_cases`（案件，整張案件 JSON 存 `data`）、`complaint_desk_deleted`（後台刪過的案件編號）、`complaint_desk_viewers`（誰可以看哪些處所）。RLS 開啟，不開放前台直接讀寫。
- 前台（登入 token）：`complaint_desk_list`（只回傳看得到的案件）、`complaint_desk_save`（新增／更新；**沒有刪除**，也不能改看不到的案件）。
- 後台（總管密碼，同其他後台）：`complaint_desk_admin_list`、`complaint_desk_admin_delete`、`complaint_desk_admin_viewers`、`complaint_desk_admin_set_viewer`、`complaint_desk_admin_clear_viewer`。後台頁面：`admin/complaint-desk-dashboard.html`（案件清單＋「誰可以看哪些處所」）。
- 刪除是真的刪除，並記下案件編號，避免別人電腦上還開著的舊畫面把它再存回來。

## 誰看得到哪些案件

1. 後台「可看範圍」有指定的人 → 依指定：全部處所，或只看勾選的處所（可用「整區勾選」）。
2. 沒有指定的營業處經理／儲備處經理 → 自動只看自己處（依帳號 team；新北二處含舊寫法北二處、北三處）。
3. 其他沒有指定的人（區協理、行政…）→ 只看得到**自己登錄的案件**。**區協理的所屬區在系統裡沒有資料，要到後台指定**（北區／中區／南區各有哪些處所，在後台頁面按「整區勾選」）。
4. 任何人都看得到自己登錄的案件。
5. 初始名單：簡為倢、邱奕棋、黃怡婷 → 全部處所。

## 套用後的行為

- 案件看得到的人看同一份（每分鐘自動更新）。
- 每台電腦第一次連上資料庫時，會把本機原本登錄的真實案件（不含示範案件）一次上傳；之後以資料庫為準。
- 連線資料庫後不再提供「載入示範案件」。
- 處所以「新北二處」為準，案件裡寫北二處／北三處的視為新北二處。

## 依賴

`admin_qa_user_id`、`toolbox_check_admin`、`toolbox_accounts`（name／username／team／job_title／status），既有 SQL 已存在。

## 回滾

跑 `rollback.sql`。會刪除所有案件資料與可看範圍設定，請先匯出。
