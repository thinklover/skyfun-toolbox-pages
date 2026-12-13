-- 補停用：目前已標記離職、但工具箱帳號仍 active 的行政（處長看過 backfill-preview.sql 名單後才執行）。
-- ↓ 名單在這裡（12/11 實查 6 人；不想停用的人直接從陣列刪掉即可）。
-- helper 仍套用所有防呆：人力明細同名「在職」不停用、role=admin／簡為倢／黃怡婷／邱奕棋 不停用、只動 active 帳號。
-- 可重複執行：第二次跑時帳號已是 disabled，不會再停用、也不會再寫 disabled 紀錄。
-- 還原：backfill-rollback.sql
begin;

do $$
declare
  v_names text[] := array['彭琪婷', '曾意庭', '林薇均', '王思涵', '盧盟昕', '韋安俞'];
  v_name text;
  r jsonb;
  d jsonb;
  v_acc int := 0;
  v_ppl int := 0;
  v_sess int := 0;
  v_rehired text[] := '{}';
  v_prot text[] := '{}';
  v_noacc text[] := '{}';
  v_already text[] := '{}';
begin
  if to_regprocedure('public.admin_resign_disable_accounts(text,text,boolean)') is null then
    raise exception '請先套用 apply.sql';
  end if;
  foreach v_name in array v_names loop
    r := public.admin_resign_disable_accounts(v_name, 'backfill');
    if (r ->> 'skipped_rehired')::boolean then
      v_rehired := v_rehired || v_name;
      raise notice '% ：人力明細有同名在職，跳過', v_name;
      continue;
    end if;
    if (r ->> 'no_account')::boolean then
      v_noacc := v_noacc || v_name;
      raise notice '% ：查無工具箱帳號', v_name;
      continue;
    end if;
    if jsonb_array_length(r -> 'skipped') > 0 then
      v_prot := v_prot || v_name;
    end if;
    if jsonb_array_length(r -> 'disabled') > 0 then
      v_ppl := v_ppl + 1;
      for d in select * from jsonb_array_elements(r -> 'disabled') loop
        v_acc := v_acc + 1;
        v_sess := v_sess + coalesce((d ->> 'sessions_cleared')::int, 0);
        raise notice '% ：已停用帳號 %（team %），清除登入 % 筆', v_name, d ->> 'username', d ->> 'team', d ->> 'sessions_cleared';
      end loop;
    elsif jsonb_array_length(r -> 'skipped') = 0 then
      v_already := v_already || v_name;
      raise notice '% ：已無 active 帳號（可能已停用過），不處理', v_name;
    end if;
  end loop;
  raise notice '補停用摘要：名單 % 人；停用 % 人 % 個帳號，清除登入 % 筆；同名在職跳過 %；保護跳過 %；無帳號 %；已非 active %',
    coalesce(array_length(v_names, 1), 0), v_ppl, v_acc, v_sess,
    coalesce(nullif(array_to_string(v_rehired, '、'), ''), '無'), coalesce(nullif(array_to_string(v_prot, '、'), ''), '無'),
    coalesce(nullif(array_to_string(v_noacc, '、'), ''), '無'), coalesce(nullif(array_to_string(v_already, '、'), ''), '無');
end $$;

commit;
