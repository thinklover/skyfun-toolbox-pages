# 客訴後台：從「誰可以看哪些處所的案件」名單刪除同仁 — 已套用（2026-12-07 10:31 台北時間 UTC+8，為倢核准；migration `complaint_desk_hide_people`）

已套用到共用 Supabase 專案 `xpbownhiedurytlyqszu`。測試站前端先前已上線；套用後重新整理測試頁即可刪除／復原。撤銷用 `rollback.sql`。

## 做了什麼

- 新增資料表 `complaint_desk_hidden_people`（軟刪除名單，含刪除前的後台指定範圍快照）。RLS 開啟，沒有 policy，並撤銷 anon／authenticated 的直接讀寫。
- 新增函式：`complaint_desk_admin_hide_person`、`complaint_desk_admin_restore_person`（後台總管密碼）。
- 更新 `complaint_desk_admin_viewers`：主名單排除已刪除的人，並回傳 `hidden` 給「已刪除（可復原）」。
- 更新 `complaint_desk_admin_set_viewer`：已刪除的人要先復原才能再設定。
- 更新 `complaint_desk_scope`：已從名單刪除的人，前台不再套用後台指定或處長預設處所範圍，只看得到自己登錄的案件。

## 刪除實際效果

- **會**：從這份後台名單隱藏；清掉他的後台指定可看範圍（快照留下來，復原時還原）；若他是處長／儲備處經理，也不再自動看自己處。
- **不會**：刪除或停用 `toolbox_accounts` 登入帳號；不會刪除客訴案件或其他資料。
- **可復原**：名單底下「已刪除（可復原）」按復原，人會回到名單；若刪除前有後台指定範圍，會一併還原。

## 依賴

已套用的 `complaint_desk_viewers`、`complaint_desk_scope`、`toolbox_accounts`、`toolbox_check_admin`。

## 回滾

跑 `rollback.sql`。會先把仍在已刪除名單、且刪除前有後台指定的範圍寫回 `complaint_desk_viewers`，再刪表與新函式，並把 `complaint_desk_scope`／`admin_viewers`／`set_viewer` 恢復成套用前的版本。
