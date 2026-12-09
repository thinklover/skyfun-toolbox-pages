-- 台中／彰化行政新人滿月：現有新人補排（獨立執行；apply.sql 不會呼叫）
-- 前提：apply.sql 已套用。
-- 依「現在」的 admin_points_staff 建立／更新排程表：
--   - 只排滿月日 >= 今天（台北）的項目；已過的滿月日不補發、不建立。
--   - 已 sent 的列不動；已不在範圍的 pending 改 cancelled。
--   - 完成後重排「admin-hire-milestone-next」。若 schedule.sql 尚未套用（設定 milestone_cron 不是 on），
--     只建排程表、不建 job，回傳 rearm.armed=false；之後套用 schedule.sql 時會排上。
-- 可重複執行。

select public.admin_hire_milestone_rebuild();

-- 排程表（待發在前）
select id, staff_name, office, n, due_date, hire_date, status, note, updated_at
from public.admin_hire_milestone_schedule
order by case status when 'pending' then 0 else 1 end, due_date, office, staff_name, n;

-- 下一個 job
select jobid, jobname, schedule, command, active
from cron.job
where jobname = 'admin-hire-milestone-next';
