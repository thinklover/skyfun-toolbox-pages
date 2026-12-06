# 系統欄位更改通報：侯思廷只給北四／北五選、侯思廷可直接轉管理員（待為倢核准，尚未套用）

處長 12/3 14:53 要求：
1. 「行政管理部｜侯思廷」只有北四處、北五處的填寫人可以選。
2. 轉給侯思廷的案件，侯思廷可以直接轉給管理員（黃怡婷）。

## 現行流程（套用前）
填寫人送出 → handler_level = manager（modifier_name = 修改人）→ 修改人可「已修改完畢／退回修改／轉交行政」→ 行政可「轉交管理員」→ 管理員（黃怡婷，role=super）處理。
侯思廷在系統裡是「行政管理部・行政專員組長」（role = admin），名單是靠 `biz_system_change_extra_modifier_name()` 另外加進處長下拉。
她被選為修改人時，待處理會看到案件、可完成／退回，但後端「轉交行政」只認處長、「轉交管理員」只認行政層級或葉建志，所以她目前不能直接轉管理員。

## 這次改什麼（apply.sql，整份單一交易）
- 新增 `biz_system_change_can_pick_modifier(uid, 修改人)`：修改人是侯思廷時，填寫人處別必須是北四處或北五處；其他人照舊放行。無管理員／簡為倢例外。
- `biz_system_change_managers`：非北四／北五的人讀名單時不再回侯思廷。
- `biz_system_change_submit`：送出時指給侯思廷但不是北四／北五 → 擋「只有北四處、北五處可以選行政管理部侯思廷」。
- `biz_system_change_resubmit`：退回重送時，原本就指給侯思廷的可照舊重送；改選她才檢查處別（避免卡死既有退回案）。
- `biz_system_change_transfer`：新增例外——登入者是侯思廷、角色 admin、案件在處長層（manager）且她是修改人，可轉給管理員黃怡婷。與葉建志例外同一路徑：handler_level → super、承辦黃怡婷、LINE 通知黃怡婷，歷程寫「行政轉管理員｜侯思廷 → 黃怡婷｜時間」。其他人規則不變。

函數底稿是 2026-12-03 線上函數（pg_get_functiondef），只動上述幾段。已用 pglast 驗過 SQL／plpgsql 語法；未在資料庫試跑（避免誤發 LINE）。
既有已指給侯思廷的 7 筆（其中 1 筆北四處待處理、2 筆北四處已完成、其餘為中六處／行政管理部）不受影響。

## 撤銷
`rollback.sql`：四個函數還原為套用前版本，並刪除 `biz_system_change_can_pick_modifier`。
