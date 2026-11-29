# 誠實險名單：預計離職日、預計加保日 — 已套用（2026-11-30 00:19 UTC+8，為倢核准）

為倢要求在「連續兩個月未產件又未保」和「代管 10 件以上未保」兩張名單，每人加可編輯的「預計離職日」「預計加保日」。同一人在兩張卡共用同一組日期。

## 後端（共用資料庫，已套用）

新表 `public.biz_coverage_plan`（RLS 已開、無 policy，前端不能直接讀表），以及：

- `biz_coverage_plan_list(p_token)`：已登入即可讀
- `biz_coverage_plan_save(p_token, p_data)`：只有職稱是「營業處經理」「儲備處經理」「儲備營業處經理」可寫（與電訪勾選相同）

套用後驗證：四個函數都在；anon／authenticated 只有 list／save 的 EXECUTE；表本身沒有給這兩個角色權限；空白 token 會回「請先登入工具箱」。測試插入一列「【測試】請刪」後已刪除，目前 0 筆。

撤銷：執行 `rollback.sql`（會拿掉 RPC；預設不刪表。若連資料也要清掉，再另外確認後取消註解最後一行 `drop table`）。
