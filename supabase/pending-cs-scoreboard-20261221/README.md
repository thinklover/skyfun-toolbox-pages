# 客服計分表（客服專區）資料庫｜待核准，尚未套用到共用資料庫

功能與版面沿用行政計分表，對象全部是客服部；資料完全獨立（csb_*），不碰 asb_*／msb_* 任何表、函式、資料。

**不要直接對共享資料庫執行。** 先在測試環境用 `test-pglite.mjs` 驗證，經確認後再套用。

## 內容
- 新表（皆 RLS＋revoke all from public, anon, authenticated，前端只能走 RPC）：csb_people、csb_projects、csb_entries、csb_month_scores、csb_editors
- 新函式：csb_list、csb_person_add／patch／remove、csb_project_add／remove、csb_entry_save／delete、csb_month_score_upsert、csb_year_scores、csb_editors_list／set（security definer，grant 給 anon, authenticated，函式內用 token 驗證）；內部函式 csb_can_view_all、csb_is_admin、csb_actor、csb_sync_roster、csb_sync_month_score、csb_default_project、csb_title_rank、觸發器（不開放前端）
- 只「呼叫」既有 public.msb_require_user(p_token) 驗證登入，不修改它
- 預設專案「一般加減分」（不可移除）

## 權限（資料層強制）
| 身分 | 看 | 編輯（分數／獎金／加減分） | 管理加減分權限名單 |
|---|---|---|---|
| 管理員：簡為倢、邱奕棋、黃怡婷、蘇崇瑋 | 全部 | 是 | 是 |
| csb_editors 名單內的人（預設空） | 全部 | 是 | 否 |
| 總經理室全員（工讀生除外） | 全部 | 否 | 否 |
| 營業區協理／區協理／營業處經理／處經理／儲備處經理／儲備營業處經理 | 全部 | 否 | 否 |
| 行政管理部、財務部、客服部職稱含 經理／部長／協理／副理／主管 | 全部 | 否 | 否 |
| 一般客服受評人（含賴言甫） | 只有自己那一列與自己的紀錄 | 否 | 否 |

## 名單同步
- 來源：toolbox_accounts，team = 客服部（trim）、status = active、職稱不含「工讀生」
- **空白職稱也納入**（賴言甫、陳思蓓）
- apply.sql 末尾做一次初始同步；之後有「看全部」權限的人開啟頁面時，csb_list 會冪等同步
- 設定頁可手動新增無帳號人員

## 套用／回滾
- 套用：整份 apply.sql（檔內已有 begin/commit），可重複套用
- 回滾：rollback.sql（drop csb_* 函式與資料表，不碰 asb_*／msb_*）
- 測試：`node supabase/pending-cs-scoreboard-20261221/test-pglite.mjs`
