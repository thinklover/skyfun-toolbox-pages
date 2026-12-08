-- 客訴處理專區：盧冠云的自訂可看範圍加上「租賃管理部」
-- 原因：盧冠云 2026-12-07 10:35 由後台設定的自訂範圍含 20 個營業處，當時名單還沒有「租賃管理部」
--       （租賃管理部是 2026-12-07 23:21 guild-reply 才加入 complaint_desk_offices()），所以 LINE 有通知他，
--       但 complaint_desk_list 依處所過濾時把租賃管理部的案件排除了。
-- 只改一列：complaint_desk_viewers 中 name='盧冠云'，陣列尾端加 '租賃管理部'（已有就不重複加）。
-- 不改任何函式、不改其他人或案件。

update public.complaint_desk_viewers
   set offices = offices || array['租賃管理部'],
       updated_by = '後台（加租賃管理部）',
       updated_at = now()
 where name = '盧冠云'
   and not ('租賃管理部' = any (offices));
