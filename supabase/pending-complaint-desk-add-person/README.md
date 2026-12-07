# 客訴後台：新增人員到「誰可以看哪些處所的案件」（待核准，尚未套用）

這份 SQL **還沒套用**。套用前，測試站已有「＋新增人員」畫面：可輸入正確姓名並勾選處所（沿用既有 `complaint_desk_admin_set_viewer`／復原函式）。從工具箱帳號搜尋姓名、職稱、單位，要等這份套用後才會出現候選清單。

## 做了什麼

- 新增 `complaint_desk_admin_search_accounts`：用後台總管密碼，依姓名／職稱／單位搜尋在職的 `toolbox_accounts`（只回姓名、職稱、單位、是否已在名單、是否在已刪除名單；不回帳號或密碼）。最多 30 筆。
- 新增 `complaint_desk_admin_add_person`：指定可看範圍並加入名單。若此人在已刪除名單，會先從已刪除名單拿掉，再依這次勾選的處所寫入（不沿用刪除前的舊範圍）。不改 `toolbox_accounts`，不刪案件。

## 依賴

已套用的 `complaint_desk_viewers`、`complaint_desk_hidden_people`、`complaint_desk_admin_set_viewer`、`toolbox_accounts`、`toolbox_check_admin`、`complaint_desk_offices`、`complaint_desk_office_canon`。

## 回滾

跑 `rollback.sql`，只刪這兩個新函式。
