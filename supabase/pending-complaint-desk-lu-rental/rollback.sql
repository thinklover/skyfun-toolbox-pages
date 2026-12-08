-- 回滾：把「租賃管理部」從盧冠云的自訂可看範圍拿掉，其餘不動
update public.complaint_desk_viewers
   set offices = array_remove(offices, '租賃管理部'),
       updated_by = '後台',
       updated_at = now()
 where name = '盧冠云'
   and '租賃管理部' = any (offices);
