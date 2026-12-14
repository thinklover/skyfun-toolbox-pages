# 行政計分表（行政專區）資料庫｜待處長回「套用」，尚未套用到共用資料庫

處長 12/14 21:52：「幫我在行政這邊加一個行政計分表 然後沿用總經理室的記分板 只是改成都是行政」。
功能與版面沿用總經理室「會議計分中心」，對象全部是行政管理部；資料完全獨立（asb_*），不碰 msb_* 任何表、函式、資料。

## 內容
- 新表（皆 RLS＋revoke all from public, anon, authenticated，前端只能走 RPC）：asb_people、asb_projects、asb_entries、asb_month_scores、asb_editors
- 新函式：asb_list、asb_person_add／patch／remove、asb_project_add／remove、asb_entry_save／delete、asb_month_score_upsert、asb_year_scores、asb_editors_list／set（security definer，grant 給 anon, authenticated，函式內用 token 驗證，比照 msb_*）；內部函式 asb_can_view_all、asb_is_admin、asb_actor、asb_sync_roster、asb_sync_month_score、asb_default_project、asb_title_rank、觸發器（不開放前端）
- 只「呼叫」既有 public.msb_require_user(p_token) 驗證登入，不修改它
- 預設專案「一般加減分」（不可移除）

## 權限（資料層強制）
| 身分 | 看 | 編輯（分數／獎金／加減分） | 管理加減分權限名單 |
|---|---|---|---|
| 管理員：簡為倢、邱奕棋、黃怡婷、蘇崇瑋 | 全部 | 是 | 是 |
| asb_editors 名單內的人（預設空） | 依下列 | 是 | 否 |
| 總經理室全員（工讀生除外） | 全部 | 否 | 否 |
| 營業區協理／區協理／營業處經理／處經理／儲備處經理／儲備營業處經理 | 全部 | 否 | 否 |
| 行政管理部、財務部職稱為 經理／部長／協理／副理／主管 | 全部 | 否 | 否 |
| 其他人（含行政專員、組長） | 只有自己那一列與自己的紀錄 | 否 | 否 |
帳號停用或不存在一律拒絕。「看全部」規則集中在 asb_can_view_all(team, job_title) 一支函式，處長要調整只改它。

## 名單同步
- 來源：toolbox_accounts，team = 行政管理部（trim）、status = active、job_title 不是「工讀生」
- apply.sql 末尾做一次初始同步；之後有「看全部」權限的人開啟頁面時，asb_list 會冪等同步：新帳號自動加入；停用或離開行政管理部者設 inactive（不刪歷史）；職別跟著帳號更新
- 設定頁手動新增的人（沒有帳號）保留；之後若有同名新帳號，會自動綁定該手動人員
- 設定頁「移除」過的人不會被同步自動加回

## 判斷點
- 沒有「修改人員／對帳號」彈窗（帳號由同步自動綁定）；手動新增的人可改名／職別
- 不帶：第四階段／自動化專案／月會、部門分數、業務分區、內勤／業務雙欄

## 套用／回滾
- 套用：整份 apply.sql 放進一個 transaction 跑（檔內已有 begin/commit），可重複套用
- 回滾：rollback.sql（drop asb_* 函式與資料表，不碰 msb_*）。回滾會刪掉行政計分表的所有紀錄
- 測試：/workspace/admin-scoreboard-20261214/test/sql.test.js（pglite，151 項）
