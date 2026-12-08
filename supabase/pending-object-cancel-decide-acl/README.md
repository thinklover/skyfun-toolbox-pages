# 星鴻註銷物件申請（解編）：審核只限 邱奕棋、黃怡婷、簡為倢（已套用 2026-12-08）

處長 2026-12-08 14:55：「查一下這件是誰同意解編的 然後只有邱奕琪黃怡婷簡為倢可以同意解編」
（帳號名稱是「邱奕棋」Q123993548；資料庫沒有叫「邱奕琪」的帳號。）

## 這件是誰同意的（#32 新北市五股區民義路一段74號三樓）
- 送件人 user_id ＝ 審核者 done_by ＝ 196a9469-fb8d-44c4-822d-3a855babdc34（高慈惠，行政管理部・行政專員，role=business）
- 申請 12/01 18:04:03，同意解編 12/01 18:04:37（33 秒後）。備註「侯思廷」是審核時填的備註欄（admin_note），不是審核者。
- 後台密碼路徑（object_cancel_admin_update）會把 done_by 清成 null、done_by_name 寫「後台」，這筆不是後台改的。
- 沒有審核操作紀錄表、沒有 trigger；只有 done_by／handled_at 兩個欄位可佐證。

## 其他非授權人審核（只列，不改）
| id | 地址 | 送件人 | 審核者 | 備註 | 申請 → 審核 |
|---|---|---|---|---|---|
| 30 | 新北市汐止區樟樹二路326號2樓 | 高慈惠 | 高慈惠（本人） | 侯思廷 | 11/27 12:43:44 → 12:47:30 |
| 32 | 新北市五股區民義路一段74號三樓 | 高慈惠 | 高慈惠（本人） | 侯思廷 | 12/01 18:04:03 → 18:04:37 |
| 33 | 新北市板橋區中山路二段212巷4之3號五樓 | 高慈惠 | 高慈惠（本人） | 侯思廷 | 12/01 18:19:12 → 18:19:44 |
其餘 27 筆已審核（含不同意）都是邱奕棋。#36 林盈家 12/07 尚未審核。

## 原本的權限
- 前台 js/admin-cancel-form.js detailHtml：只要登入、看得到列表，就顯示「同意解編／不同意解編／撤銷決定」。
- 後端 object_cancel_decide：只檢查 admin_qa_user_id(token) 不是 null（有登入、帳號在職），沒有角色或名單檢查。
- 舊版 object_cancel_set_done（前台已不呼叫，但仍開放 anon/authenticated 執行）：同樣只檢查登入。
- 後台 object_cancel_admin_update：用後台密碼。

## 修改
- 新增 object_cancel_can_decide(uuid)：帳號在職且 id 屬於
  - 邱奕棋 4fcc3bee-a9ec-4781-a5db-d3048e2a4559
  - 黃怡婷 b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69
  - 簡為倢 5b1090c3-3404-4d11-8dec-c4c253e94e5c（在職；停用的 jeff 32bb7a63-… 不含）
- object_cancel_decide：approve／reject／reset 三個動作都先檢查名單。
- object_cancel_set_done：同樣檢查。
- object_cancel_list：多回傳 canDecide，前台優先採用。
- 前台：非三人隱藏審核按鈕與撤銷決定；未審核案件顯示「尚未審核。同意解編、不同意解編由邱奕棋、黃怡婷、簡為倢處理。」快取 20261208-cancelacl1。

## 未處理（請處長決定）
- 後台（admin/object-cancel-dashboard.html、行政績效中心後台）用後台密碼呼叫 object_cancel_admin_update，仍可改成同意／不同意／未審核，審核者記為「後台」。知道後台密碼的人不一定是這三人。這次沒改。
- 資料表本身 anon/authenticated 沒有權限、RLS 開啟且無 policy，只能經由上述函式寫入。

## 檔案
- apply.sql：新增名單函式、改三個函式。不動資料列、不發 LINE。
- rollback.sql：三個函式還原成套用前線上版本，並刪除名單函式。

## 套用紀錄
- v1 apply.sql：migration `object_cancel_decide_acl_20261208`（version 20261208070739 UTC＝15:07 台北），處長 15:06 說「套用 上正式版 限制成只有我們三個」。
- v2 apply-v2.sql：migration `object_cancel_decide_acl_v2_20261208`。套用時錯誤訊息把「簡為倢」誤植為「簡為倩」，已用 migration `object_cancel_decide_acl_v2_fix_name_20261208` 修正（只改訊息文字）。
- 套用前後案件快照 md5 相同（31 筆），沒有改到任何案件、沒有發 LINE。
- 後台頁：非三人看不到改狀態按鈕，改看到「儲存備註」（帶目前狀態，狀態不變）。
