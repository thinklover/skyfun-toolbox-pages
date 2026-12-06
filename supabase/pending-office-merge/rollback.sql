-- 還原 apply.sql：用 public.office_merge_backup 把資料列的處所與函式程式碼改回合併前。
-- 套用後如果又有人新增了「新北二處」的資料，這些新資料不會被動到（只還原備份裡有的那幾筆）。
begin;

do $undo$
declare
  r record;
begin
  -- 資料列
  for r in select * from public.office_merge_backup where kind = 'row' order by id loop
    if r.tbl = 'complaint_desk_cases' then
      update public.complaint_desk_cases
        set data = jsonb_set(data, '{office}', to_jsonb(r.old_value))
        where id = r.pk_val;
    else
      execute format('update public.%I set %I = %L where %I::text = %L',
        r.tbl, r.col, r.old_value, r.pk_col, r.pk_val);
    end if;
  end loop;

  -- 函式
  for r in select * from public.office_merge_backup where kind = 'function' order by id desc loop
    execute r.old_value;
  end loop;
end
$undo$;

-- 確認無誤後，可再手動刪除備份表：drop table public.office_merge_backup;
commit;
