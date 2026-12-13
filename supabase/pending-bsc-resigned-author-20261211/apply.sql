-- 系統欄位更改通報：送單行政離職防呆（處長 12/11 T-124「如果送單的行政離職，要幫我直接轉給小組長」）
-- 由 /workspace/bsc-resigned-20261211/test/gen-sql.py 產生，請勿手改。可重複執行。
-- 基底＝共用 DB 現行函式全文（pg_get_functiondef）；被改函式只做精準字串替換，其餘一字不動。
-- create or replace 不改既有 ACL；新輔助函式一律不開放給 anon／authenticated（既有 RPC 為 security definer 呼叫）。
-- 不會執行 sweep（補通知由處長決定時機，另見 README）。
begin;

-- ---------------------------------------------------------------------------
-- N1. 送單人（行政）是否已離職。非行政（業務）一律 false＝行為完全不變。
-- ---------------------------------------------------------------------------
create or replace function public.biz_system_change_author_resigned(p_name text, p_uid uuid, p_team text default '')
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_n text := regexp_replace(coalesce(p_name, ''), '[\s\u3000]', '', 'g');
  v_acc_name text;
  v_acc_team text;
  v_acc_status text;
begin
  if p_uid is not null then
    select regexp_replace(coalesce(coalesce(nullif(a.name, ''), a.username), ''), '[\s\u3000]', '', 'g'),
           btrim(coalesce(a.team, '')),
           btrim(coalesce(a.status, ''))
      into v_acc_name, v_acc_team, v_acc_status
    from public.toolbox_accounts a where a.id = p_uid;
  end if;
  if v_n = '' then v_n := coalesce(v_acc_name, ''); end if;
  if v_n = '' then return false; end if;

  -- 只判斷「行政身分」：送單時處別＝行政管理部、帳號 team＝行政管理部，或行政人力明細有此人
  if not (
    btrim(coalesce(p_team, '')) = '行政管理部'
    or coalesce(v_acc_team, '') = '行政管理部'
    or exists (select 1 from public.admin_points_staff s where regexp_replace(coalesce(s.name, ''), '[\s\u3000]', '', 'g') = v_n)
  ) then
    return false;
  end if;

  -- 人力明細有同名「在職」列 → 一律不算離職（優先於其他來源）
  if exists (select 1 from public.admin_points_staff s where regexp_replace(coalesce(s.name, ''), '[\s\u3000]', '', 'g') = v_n and btrim(coalesce(s.status, '')) = '在職') then
    return false;
  end if;
  -- ① 人力明細標記離職
  if exists (select 1 from public.admin_points_staff s where regexp_replace(coalesce(s.name, ''), '[\s\u3000]', '', 'g') = v_n and btrim(coalesce(s.status, '')) = '離職') then
    return true;
  end if;
  -- ② 組織圖按過離職
  if exists (select 1 from public.admin_org_leave l where regexp_replace(coalesce(l.name, ''), '[\s\u3000]', '', 'g') = v_n) then
    return true;
  end if;
  -- ③ 帳號已停用，且同名沒有任何 active 帳號（避免林盈家這種同名 disabled＋active 誤判）
  if v_acc_status is not null and v_acc_status <> 'active'
     and not exists (
       select 1 from public.toolbox_accounts a
       where a.status = 'active' and regexp_replace(coalesce(coalesce(nullif(a.name, ''), a.username), ''), '[\s\u3000]', '', 'g') = v_n
     ) then
    return true;
  end if;
  return false;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- N2. 離職行政的接手人：人力明細小組長 → 組織圖組長 → 行政管理部窗口黃怡婷（最後防呆）
--     回傳 {resigned, successor, leader, fallback, reason, notice}；未離職 → {resigned:false}
-- ---------------------------------------------------------------------------
create or replace function public.biz_system_change_author_successor(p_name text, p_uid uuid, p_team text default '')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_author text := btrim(coalesce(p_name, ''), E' \t\r\n\u3000');
  v_n text;
  v_staff_leader text := '';
  v_glead text := '';
  v_gname text := '';
  v_c1 text := '';
  v_c1_src text := '';
  v_cand text;
  v_ok text;
  v_succ text := '';
  v_fb boolean := false;
  v_reason text := '';
  v_notice text;
begin
  if not public.biz_system_change_author_resigned(p_name, p_uid, p_team) then
    return jsonb_build_object('resigned', false);
  end if;
  if v_author = '' and p_uid is not null then
    select btrim(coalesce(nullif(a.name, ''), a.username, '')) into v_author from public.toolbox_accounts a where a.id = p_uid;
  end if;
  v_author := coalesce(v_author, '');
  v_n := regexp_replace(coalesce(v_author, ''), '[\s\u3000]', '', 'g');

  -- ① 行政人力明細的小組長（離職列也保留 leader）
  select btrim(s.leader) into v_staff_leader
  from public.admin_points_staff s
  where regexp_replace(coalesce(s.name, ''), '[\s\u3000]', '', 'g') = v_n and btrim(coalesce(s.leader, '')) <> ''
  order by (btrim(coalesce(s.status, '')) = '離職') desc
  limit 1;
  v_staff_leader := coalesce(v_staff_leader, '');

  -- ② 組織圖：此人所在組的組長；組織圖已移除此人 → 用 admin_org_leave 記下的組別找組長
  select btrim(coalesce(g.value->>'lead', '')), btrim(coalesce(g.value->>'name', ''))
    into v_glead, v_gname
  from public.admin_org_chart c
  cross join lateral jsonb_array_elements(case when jsonb_typeof(c.data->'groups') = 'array' then c.data->'groups' else '[]'::jsonb end) g
  cross join lateral jsonb_array_elements(case when jsonb_typeof(g.value->'people') = 'array' then g.value->'people' else '[]'::jsonb end) p
  where c.id = 1
    and regexp_replace(coalesce(p.value->>'name', ''), '[\s\u3000]', '', 'g') = v_n
    and btrim(coalesce(g.value->>'lead', '')) <> ''
  limit 1;
  if coalesce(v_glead, '') = '' then
    select btrim(coalesce(g.value->>'lead', '')), btrim(coalesce(g.value->>'name', ''))
      into v_glead, v_gname
    from public.admin_org_leave l
    join public.admin_org_chart c on c.id = 1
    cross join lateral jsonb_array_elements(case when jsonb_typeof(c.data->'groups') = 'array' then c.data->'groups' else '[]'::jsonb end) g
    where regexp_replace(coalesce(l.name, ''), '[\s\u3000]', '', 'g') = v_n
      and btrim(coalesce(l.group_name, '')) <> ''
      and regexp_replace(coalesce(g.value->>'name', ''), '[\s\u3000]', '', 'g') = regexp_replace(coalesce(l.group_name, ''), '[\s\u3000]', '', 'g')
      and btrim(coalesce(g.value->>'lead', '')) <> ''
    order by l.leave_date desc, l.id desc
    limit 1;
  end if;
  v_glead := coalesce(v_glead, '');
  v_gname := coalesce(v_gname, '');

  if v_staff_leader <> '' then
    v_c1 := v_staff_leader; v_c1_src := 'staff';
  elsif v_glead <> '' then
    v_c1 := v_glead; v_c1_src := 'chart';
  end if;

  -- 合格接手人：有 active 帳號、不是人力明細離職／組織圖離職的人、不是送單人本人；回傳帳號上的姓名（LINE 推播以此比對）
  foreach v_cand in array array[v_c1, case when regexp_replace(coalesce(v_glead, ''), '[\s\u3000]', '', 'g') <> regexp_replace(coalesce(v_c1, ''), '[\s\u3000]', '', 'g') then v_glead else '' end]
  loop
    continue when coalesce(v_cand, '') = '' or regexp_replace(coalesce(v_cand, ''), '[\s\u3000]', '', 'g') = v_n;
    continue when public.biz_system_change_author_resigned(v_cand, null, '行政管理部');
    select btrim(coalesce(nullif(a.name, ''), a.username)) into v_ok
    from public.toolbox_accounts a
    where a.status = 'active' and regexp_replace(coalesce(coalesce(nullif(a.name, ''), a.username), ''), '[\s\u3000]', '', 'g') = regexp_replace(coalesce(v_cand, ''), '[\s\u3000]', '', 'g')
    order by a.id
    limit 1;
    if coalesce(v_ok, '') <> '' then
      v_succ := v_ok;
      if v_cand = v_c1 and v_c1_src = 'staff' then
        v_reason := format('依行政人力明細，小組長為 %s', v_succ);
      elsif v_cand = v_c1 then
        v_reason := format('人力明細未填小組長，依組織圖「%s」組長 %s', v_gname, v_succ);
      else
        v_reason := format('原小組長 %s 已離職或無在職帳號，改由組織圖「%s」組長 %s', v_c1, v_gname, v_succ);
      end if;
      exit;
    end if;
  end loop;

  if v_succ = '' then
    v_succ := '黃怡婷';
    v_fb := true;
    v_reason := '查無在職小組長，改由行政管理部窗口黃怡婷處理';
  end if;

  v_notice := case when v_fb
    then format('原送單行政 %s 已離職，查無在職小組長，轉由行政管理部窗口 %s 接手', v_author, v_succ)
    else format('原送單行政 %s 已離職，系統自動轉由小組長 %s 接手', v_author, v_succ)
  end;
  return jsonb_build_object(
    'resigned', true,
    'author', v_author,
    'successor', v_succ,
    'leader', v_c1,
    'fallback', v_fb,
    'reason', v_reason,
    'notice', v_notice
  );
end;
$fn$;

-- ---------------------------------------------------------------------------
-- N3. 通知送單人：在職＝原樣推給 author_name（回傳格式不變）；離職＝推給接手人（加前綴），
--     接手人沒收到再推黃怡婷；寫一行「系統自動轉交」歷程＋transfer_extra.authorNotified
-- ---------------------------------------------------------------------------
create or replace function public.biz_system_change_notify_author(p_row public.biz_system_change, p_msg text)
returns json
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_s jsonb;
  v_author text;
  v_succ text;
  v_fb boolean;
  v_prefix text;
  v_l1 json;
  v_l2 json;
  v_n1 int := 0;
  v_n2 int := 0;
  v_e1 text := '';
  v_e2 text := '';
  v_err text := '';
  v_head text;
  v_note text;
begin
  v_s := public.biz_system_change_author_successor(p_row.author_name, p_row.user_id, coalesce(p_row.team, ''));
  if not coalesce((v_s->>'resigned')::boolean, false) or coalesce(v_s->>'successor', '') = '' then
    return public.admin_points_line_push(p_row.author_name, p_msg);
  end if;
  v_author := coalesce(v_s->>'author', '');
  v_succ := v_s->>'successor';
  v_fb := coalesce((v_s->>'fallback')::boolean, false);
  v_prefix := case when v_fb
    then format('【原送單行政 %s 已離職，查無在職小組長，轉由行政管理部窗口 %s】', v_author, v_succ)
    else format('【原送單行政 %s 已離職，系統自動轉由小組長 %s 接手】', v_author, v_succ)
  end;

  begin
    v_l1 := public.admin_points_line_push(v_succ, v_prefix || E'\n' || coalesce(p_msg, ''));
  exception when others then
    v_l1 := json_build_object('recipients', 0, 'error', 'LINE 推播失敗');
  end;
  v_n1 := coalesce((v_l1->>'recipients')::int, 0);
  v_e1 := coalesce(nullif(v_l1->>'error', ''), case when v_n1 = 0 then '未送達' else '' end);

  if v_n1 = 0 and regexp_replace(coalesce(v_succ, ''), '[\s\u3000]', '', 'g') <> '黃怡婷' then
    begin
      v_l2 := public.admin_points_line_push('黃怡婷', format(
        E'【備援通知】原送單行政 %s 已離職，系統轉由小組長 %s 接手，但小組長未收到 LINE（%s），請協助轉達或處理',
        v_author, v_succ, v_e1) || E'\n' || coalesce(p_msg, ''));
    exception when others then
      v_l2 := json_build_object('recipients', 0, 'error', 'LINE 推播失敗');
    end;
    v_n2 := coalesce((v_l2->>'recipients')::int, 0);
    v_e2 := coalesce(nullif(v_l2->>'error', ''), case when v_n2 = 0 then '未送達' else '' end);
  end if;

  if v_n1 + v_n2 = 0 then
    v_err := format('原送單行政 %s 已離職，案件已轉由 %s 接手，但 LINE 通知未送達（%s：%s%s）',
      v_author, v_succ, v_succ, v_e1,
      case when v_l2 is not null then format('；黃怡婷：%s', v_e2) else '' end);
  elsif v_n1 = 0 then
    v_err := format('小組長 %s 未收到 LINE（%s），已改通知黃怡婷', v_succ, v_e1);
  end if;

  v_head := case when v_fb
    then format('系統自動轉交｜原送單行政 %s 已離職，查無在職小組長，轉由行政管理部窗口 %s 接手｜', v_author, v_succ)
    else format('系統自動轉交｜原送單行政 %s 已離職，轉由小組長 %s 接手｜', v_author, v_succ)
  end;
  v_note := v_head || to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI') || case when v_n1 + v_n2 = 0 then '（LINE 通知未送達）' else '' end;

  update public.biz_system_change
     set admin_note = case
           when position(v_head in coalesce(admin_note, '')) > 0 then admin_note
           else case
           when trim(coalesce(admin_note, '')) = '' then v_note
           else (case
               when length(admin_note || E'\n' || v_note) <= 1000 then admin_note || E'\n' || v_note
               when position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_note, 1000)
             end)
         end
         end,
         transfer_extra = coalesce(transfer_extra, '{}'::jsonb) || jsonb_build_object('authorNotified', jsonb_build_object(
           'to', v_succ, 'at', now(), 'fallback', v_fb, 'recipients', v_n1 + v_n2))
   where id = p_row.id;

  return json_build_object('recipients', v_n1 + v_n2, 'error', v_err, 'successor', v_succ);
end;
$fn$;

-- ---------------------------------------------------------------------------
-- N4. 一次性補通知：已退回填寫人（handler_level='author'）且送單行政已離職的待處理案件
--     只能由資料庫擁有者在 SQL editor 手動執行；預設 dry run（只列清單，不寫入、不推播）
-- ---------------------------------------------------------------------------
create or replace function public.biz_system_change_resigned_author_sweep(p_dry_run boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $fn$
declare
  r public.biz_system_change%rowtype;
  v_s jsonb;
  v_items jsonb := '[]'::jsonb;
  v_done boolean;
  v_line json;
  v_sent int := 0;
  v_skip int := 0;
  v_msg text;
begin
  for r in
    select * from public.biz_system_change
    where status = 'pending' and handler_level = 'author'
    order by id
  loop
    v_s := public.biz_system_change_author_successor(r.author_name, r.user_id, coalesce(r.team, ''));
    continue when not coalesce((v_s->>'resigned')::boolean, false);
    -- 已通知過＝同一接手人且上次至少一人收到（上次全未送達則再補推）
    v_done := regexp_replace(coalesce(r.transfer_extra->'authorNotified'->>'to', ''), '[\s\u3000]', '', 'g') <> ''
      and regexp_replace(coalesce(r.transfer_extra->'authorNotified'->>'to', ''), '[\s\u3000]', '', 'g') = regexp_replace(coalesce(v_s->>'successor', ''), '[\s\u3000]', '', 'g')
      and coalesce((r.transfer_extra->'authorNotified'->>'recipients')::int, 0) > 0;
    v_line := null;
    if not coalesce(p_dry_run, true) then
      if v_done then
        v_skip := v_skip + 1;
      else
        v_msg := format(
          E'↩️ 系統欄位更改通報待修改（已退回填寫人）\n地址：%s\n媒合編號：%s\n請到工具箱「系統欄位更改通報」待處理，修改後重新送出\n%s',
          r.address, r.match_no, public.biz_system_change_page_url()
        );
        v_line := public.biz_system_change_notify_author(r, v_msg);
        v_sent := v_sent + 1;
      end if;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', r.id,
      'author', v_s->>'author',
      'successor', v_s->>'successor',
      'fallback', coalesce((v_s->>'fallback')::boolean, false),
      'reason', v_s->>'reason',
      'alreadyNotified', v_done,
      'line', v_line
    ));
  end loop;
  return jsonb_build_object(
    'ok', true,
    'dryRun', coalesce(p_dry_run, true),
    'count', jsonb_array_length(v_items),
    'notified', v_sent,
    'skipped', v_skip,
    'items', v_items
  );
end;
$fn$;

revoke all on function public.biz_system_change_author_resigned(text, uuid, text) from public, anon, authenticated;
revoke all on function public.biz_system_change_author_successor(text, uuid, text) from public, anon, authenticated;
revoke all on function public.biz_system_change_notify_author(public.biz_system_change, text) from public, anon, authenticated;
revoke all on function public.biz_system_change_resigned_author_sweep(boolean) from public, anon, authenticated;
-- Supabase 預設權限也會給 service_role；這些輔助函式只給資料庫擁有者（既有 RPC 以 security definer 呼叫）
do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function public.biz_system_change_author_resigned(text, uuid, text) from service_role';
    execute 'revoke all on function public.biz_system_change_author_successor(text, uuid, text) from service_role';
    execute 'revoke all on function public.biz_system_change_notify_author(public.biz_system_change, text) from service_role';
    execute 'revoke all on function public.biz_system_change_resigned_author_sweep(boolean) from service_role';
  end if;
end
$do$;

-- ---------------------------------------------------------------------------
-- M1. biz_system_change_row_json
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.biz_system_change_row_json(a biz_system_change)
 RETURNS json
 LANGUAGE sql
 STABLE
AS $function$
  select json_build_object(
    'id', a.id,
    'createdAt', a.created_at,
    'authorName', a.author_name,
    'team', a.team,
    'userId', a.user_id,
    'modifierName', a.modifier_name,
    'modifierTeam', a.modifier_team,
    'handlerLevel', a.handler_level,
    'handlerAdminName', a.handler_admin_name,
    'address', a.address,
    'matchNo', a.match_no,
    'nodes', a.nodes,
    'content', a.content,
    'attachments', a.attachments,
    'transferExtra', coalesce(a.transfer_extra, '{}'::jsonb),
    'status', a.status,
    'adminNote', a.admin_note,
    'handledAt', a.handled_at,
    'handledBy', a.handled_by,
    'authorResigned', coalesce((s.j->>'resigned')::boolean, false),
    'authorSuccessor', s.j->>'successor',
    'authorSuccessorFallback', coalesce((s.j->>'fallback')::boolean, false),
    'authorNotice', s.j->>'notice'
  )
  from (
    select case when a.status = 'pending'
      then public.biz_system_change_author_successor(a.author_name, a.user_id, coalesce(a.team, ''))
    end as j
  ) s;
$function$
;

-- ---------------------------------------------------------------------------
-- M2. biz_system_change_for_me
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.biz_system_change_for_me(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_role json;
  v_name text;
  v_role_key text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_role := public.biz_system_change_role(v_uid);
  v_name := coalesce(v_role->>'name', '');
  v_role_key := coalesce(v_role->>'role', 'guest');
  if v_name = '' then
    return json_build_object('ok', true, 'rows', '[]'::json, 'transferred', '[]'::json, 'completed', '[]'::json, 'role', v_role);
  end if;
  return json_build_object(
    'ok', true,
    'role', v_role,
    'rows', coalesce((
      select json_agg(public.biz_system_change_row_json(a) order by a.created_at desc, a.id desc)
      from (
        select * from public.biz_system_change x
        where x.status = 'pending'
          and (
            (x.handler_level = 'author' and (
              x.user_id = v_uid
              or (v_role_key = 'super' and public.biz_system_change_author_resigned(x.author_name, x.user_id, coalesce(x.team, '')))
              or regexp_replace(coalesce(public.biz_system_change_author_successor(x.author_name, x.user_id, coalesce(x.team, ''))->>'successor', ''), '[\s\u3000]', '', 'g') = regexp_replace(coalesce(v_name, ''), '[\s\u3000]', '', 'g')
            ))
            or (x.handler_level = 'manager' and trim(x.modifier_name) = v_name)
            or (
              v_role_key = 'admin'
              and x.handler_level = 'admin'
              and trim(coalesce(x.handler_admin_name, '')) = v_name
            )
            or (v_role_key = 'super' and x.handler_level = 'super')
          )
        order by x.created_at desc, x.id desc
        limit 300
      ) a
    ), '[]'::json),
    'transferred', coalesce((
      select json_agg(public.biz_system_change_row_json(a) order by a.created_at desc, a.id desc)
      from (
        select * from public.biz_system_change x
        where x.status in ('pending', 'done', 'rejected')
          and (
            (
              trim(x.modifier_name) = v_name
              and x.handler_level in ('admin', 'super', 'author')
            )
            or (
              v_role_key in ('admin', 'super')
              and trim(coalesce(x.handler_admin_name, '')) = v_name
              and x.handler_level in ('super', 'author')
            )
          )
        order by x.created_at desc, x.id desc
        limit 100
      ) a
    ), '[]'::json),
    'completed', coalesce((
      select json_agg(public.biz_system_change_row_json(a) order by a.handled_at desc nulls last, a.id desc)
      from (
        select * from public.biz_system_change x
        where (
            (x.status = 'done' and trim(coalesce(x.handled_by, '')) = v_name)
            or (
              x.status = 'pending'
              and x.handler_level = 'author'
              and trim(coalesce(x.handled_by, '')) = v_name
            )
          )
        order by x.handled_at desc nulls last, x.id desc
        limit 300
      ) a
    ), '[]'::json)
  );
end;
$function$
;

-- ---------------------------------------------------------------------------
-- M3. biz_system_change_mark_done
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.biz_system_change_mark_done(p_token text, p_id bigint, p_note text DEFAULT ''::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_role json;
  v_name text;
  v_role_key text;
  v_row public.biz_system_change%rowtype;
  v_line json;
  v_fwd json;
  v_msg text;
  v_ok boolean := false;
  v_recipients int;
  v_note text := left(trim(coalesce(p_note, '')), 500);
  v_note_line text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_role := public.biz_system_change_role(v_uid);
  v_name := coalesce(v_role->>'name', '');
  v_role_key := coalesce(v_role->>'role', 'guest');
  if v_name = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;

  select * into v_row from public.biz_system_change where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.status = 'done' then
    return json_build_object('ok', true, 'row', public.biz_system_change_row_json(v_row), 'already', true);
  end if;
  if v_row.status <> 'pending' then
    return json_build_object('ok', false, 'error', '此案件目前無法標記完成');
  end if;

  v_ok :=
    (v_row.handler_level = 'manager' and trim(v_row.modifier_name) = v_name)
    or (
      v_role_key = 'admin'
      and v_row.handler_level = 'admin'
      and (trim(coalesce(v_row.handler_admin_name, '')) = '' or trim(v_row.handler_admin_name) = v_name)
    )
    or (v_role_key = 'super' and v_row.handler_level in ('admin', 'super'));
  if not v_ok then
    return json_build_object('ok', false, 'error', '目前輪到的處理人才可按已修改完畢');
  end if;

  if v_note <> '' then
    v_note_line := format('完成留言｜%s｜%s｜內容：%s',
      v_name,
      to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'),
      v_note
    );
  else
    v_note_line := '已標記完成';
  end if;

  update public.biz_system_change
     set status = 'done',
         handled_at = now(),
         handled_by = v_name,
         admin_note = case
           when trim(coalesce(admin_note, '')) = '' then v_note_line
           when v_note = '' then admin_note
           else (case
               when length(admin_note || E'\n' || v_note_line) <= 1000 then admin_note || E'\n' || v_note_line
               when position(E'\n' in right(admin_note || E'\n' || v_note_line, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note_line, 1000), position(E'\n' in right(admin_note || E'\n' || v_note_line, 1000)) + 1)
               else right(admin_note || E'\n' || v_note_line, 1000)
             end)
         end
   where id = p_id
  returning * into v_row;

  if v_note <> '' then
    v_msg := format(
      E'✅ 系統欄位已修改完畢\n您通報的案件已由 %s 標記完成\n地址：%s\n媒合編號：%s\n留言：%s\n%s',
      v_name, v_row.address, v_row.match_no, v_note,
      public.biz_system_change_page_url()
    );
  else
    v_msg := format(
      E'✅ 系統欄位已修改完畢\n您通報的案件已由 %s 標記完成\n地址：%s\n媒合編號：%s\n%s',
      v_name, v_row.address, v_row.match_no,
      public.biz_system_change_page_url()
    );
  end if;
  v_line := public.biz_system_change_notify_author(v_row, v_msg);
  select * into v_row from public.biz_system_change where id = p_id;
  if v_role_key = 'super' then
    v_fwd := public.biz_system_change_super_forward_line(v_row, 'done', v_name, v_note);
    v_recipients := coalesce((v_line->>'recipients')::int, 0) + coalesce((v_fwd->>'recipients')::int, 0);
    v_line := json_build_object(
      'recipients', v_recipients,
      'error', case
        when v_recipients > 0 then ''
        else coalesce(nullif(v_line->>'error', ''), nullif(v_fwd->>'error', ''), '')
      end
    );
  end if;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row),
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

-- ---------------------------------------------------------------------------
-- M4. biz_system_change_reject
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.biz_system_change_reject(p_token text, p_id bigint, p_reason text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  v_role json;
  v_name text;
  v_role_key text;
  v_row public.biz_system_change%rowtype;
  v_reason text := left(trim(coalesce(p_reason, '')), 500);
  v_from text;
  v_note text;
  v_line json;
  v_fwd json;
  v_msg text;
  v_ok boolean := false;
  v_recipients int;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;
  v_role := public.biz_system_change_role(v_uid);
  v_name := coalesce(v_role->>'name', '');
  v_role_key := coalesce(v_role->>'role', 'guest');
  if v_name = '' then
    return json_build_object('ok', false, 'error', '帳號沒有姓名');
  end if;
  if v_reason = '' then
    return json_build_object('ok', false, 'error', '請填寫退件原因');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.status <> 'pending' then
    return json_build_object('ok', false, 'error', '此案件目前無法退件');
  end if;
  if v_row.handler_level = 'author' then
    return json_build_object('ok', false, 'error', '此案件已退回填寫人');
  end if;

  v_ok :=
    (v_row.handler_level = 'manager' and trim(v_row.modifier_name) = v_name)
    or (
      v_role_key = 'admin'
      and v_row.handler_level = 'admin'
      and (trim(coalesce(v_row.handler_admin_name, '')) = '' or trim(v_row.handler_admin_name) = v_name)
    )
    or (v_role_key = 'super' and v_row.handler_level in ('admin', 'super'));
  if not v_ok then
    return json_build_object('ok', false, 'error', '目前輪到的處理人才可退件');
  end if;

  v_from := case
    when v_row.handler_level in ('manager', 'admin', 'super') then v_row.handler_level
    else 'manager'
  end;

  v_note := format('退回填寫人｜%s｜%s｜原因：%s',
    v_name,
    to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'),
    v_reason
  );

  update public.biz_system_change
     set status = 'pending',
         handler_level = 'author',
         reject_return_level = v_from,
         handled_at = now(),
         handled_by = v_name,
         admin_note = case
           when trim(coalesce(admin_note, '')) = '' then v_note
           else (case
               when length(admin_note || E'\n' || v_note) <= 1000 then admin_note || E'\n' || v_note
               when position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_note, 1000)
             end)
         end
   where id = p_id
  returning * into v_row;

  v_msg := format(
    E'↩️ 系統欄位更改通報已退回\n處理人：%s\n地址：%s\n媒合編號：%s\n退回原因：%s\n請修改後重新送出\n%s',
    v_name, v_row.address, v_row.match_no, v_reason,
    public.biz_system_change_page_url()
  );
  v_line := public.biz_system_change_notify_author(v_row, v_msg);
  select * into v_row from public.biz_system_change where id = p_id;
  if v_role_key = 'super' then
    v_fwd := public.biz_system_change_super_forward_line(v_row, 'reject', v_name, v_reason);
    v_recipients := coalesce((v_line->>'recipients')::int, 0) + coalesce((v_fwd->>'recipients')::int, 0);
    v_line := json_build_object(
      'recipients', v_recipients,
      'error', case
        when v_recipients > 0 then ''
        else coalesce(nullif(v_line->>'error', ''), nullif(v_fwd->>'error', ''), '')
      end
    );
  end if;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row),
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

-- ---------------------------------------------------------------------------
-- M5. biz_system_change_admin_update
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.biz_system_change_admin_update(p_secret text, p_id bigint, p_status text, p_admin_note text DEFAULT ''::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_status text := trim(coalesce(p_status, ''));
  v_note text := left(trim(coalesce(p_admin_note, '')), 1000);
  v_row public.biz_system_change%rowtype;
  v_from text;
  v_reject_line text;
  v_stored text;
  v_msg text;
begin
  if not public.toolbox_check_admin_edit(p_secret) then
    return json_build_object('ok', false, 'error', '後台密碼錯誤');
  end if;
  if v_status not in ('pending', 'done', 'rejected') then
    return json_build_object('ok', false, 'error', '狀態不正確');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;

  if v_status = 'rejected' then
    if v_row.status = 'pending' and v_row.handler_level = 'author' then
      return json_build_object('ok', false, 'error', '此案件已退回填寫人');
    end if;
    v_from := case
      when v_row.handler_level in ('manager', 'admin', 'super') then v_row.handler_level
      when coalesce(nullif(trim(v_row.reject_return_level), ''), '') in ('manager', 'admin', 'super')
        then trim(v_row.reject_return_level)
      else 'manager'
    end;
    v_reject_line := format('退回填寫人｜後台｜%s｜原因：後台退回，請修改後重新送出',
      to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'));
    v_stored := left(case
      when v_note = '' then v_reject_line
      when position(v_reject_line in v_note) > 0 then v_note
      else v_note || E'\n' || v_reject_line
    end, 1000);

    update public.biz_system_change
       set status = 'pending',
           handler_level = 'author',
           reject_return_level = v_from,
           handled_at = now(),
           handled_by = '後台',
           admin_note = v_stored
     where id = p_id
    returning * into v_row;

    v_msg := format(
      E'↩️ 系統欄位更改通報已退回\n處理人：後台\n地址：%s\n媒合編號：%s\n退回原因：後台退回，請修改後重新送出\n%s',
      v_row.address, v_row.match_no, public.biz_system_change_page_url()
    );
    begin
      perform public.biz_system_change_notify_author(v_row, v_msg);
    exception when others then
      null;
    end;
    select * into v_row from public.biz_system_change where id = p_id;

    return json_build_object('ok', true, 'row', public.biz_system_change_row_json(v_row));
  end if;

  update public.biz_system_change
     set status = v_status,
         admin_note = v_note,
         handled_at = case when v_status = 'pending' then null else now() end
   where id = p_id
  returning * into v_row;

  return json_build_object('ok', true, 'row', public.biz_system_change_row_json(v_row));
end;
$function$
;

-- ---------------------------------------------------------------------------
-- M6. biz_system_change_resubmit
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.biz_system_change_resubmit(p_token text, p_id bigint, p_data jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.admin_qa_user_id(p_token);
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_row public.biz_system_change%rowtype;
  v_address text := left(trim(coalesce(d->>'address', '')), 200);
  v_match text := left(trim(coalesce(d->>'matchNo', '')), 80);
  v_content text := left(trim(coalesce(d->>'content', '')), 4000);
  v_mod_name text := left(trim(coalesce(d->>'modifierName', '')), 40);
  v_mod_team text := left(trim(coalesce(d->>'modifierTeam', '')), 40);
  v_nodes_in jsonb := coalesce(d->'nodes', '[]'::jsonb);
  v_nodes jsonb := '[]'::jsonb;
  v_atts jsonb := coalesce(d->'attachments', '[]'::jsonb);
  v_clean jsonb := '[]'::jsonb;
  v_item jsonb;
  v_node text;
  v_n int := 0;
  v_note text;
  v_nodes_txt text := '';
  v_line json;
  v_msg text;
  v_name text;
  v_return text;
  v_notify text := '';
  v_return_label text := '';
  v_rentmgr boolean := false;
  v_handler_admin text := '';
  v_sys json;
  v_bug boolean := false;
  v_tk jsonb;
  v_tk_name text;
  v_tk_on boolean := false;
  v_tk_head text;
  v_tk_note text;
begin
  if v_uid is null then
    return json_build_object('ok', false, 'error', '請先登入工具箱');
  end if;

  select * into v_row from public.biz_system_change where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', '找不到這筆通報');
  end if;
  if v_row.user_id <> v_uid then
    -- 送單行政已離職：小組長（接手人）或管理員可代為修改重送
    v_tk := public.biz_system_change_author_successor(v_row.author_name, v_row.user_id, coalesce(v_row.team, ''));
    select trim(coalesce(nullif(a.name, ''), a.username)) into v_tk_name
    from public.toolbox_accounts a where a.id = v_uid;
    if not (
      coalesce((v_tk->>'resigned')::boolean, false)
      and (
        (regexp_replace(coalesce(v_tk_name, ''), '[\s\u3000]', '', 'g') <> '' and regexp_replace(coalesce(v_tk->>'successor', ''), '[\s\u3000]', '', 'g') = regexp_replace(coalesce(v_tk_name, ''), '[\s\u3000]', '', 'g'))
        or coalesce(public.biz_system_change_role(v_uid)->>'role', '') = 'super'
      )
    ) then
      return json_build_object('ok', false, 'error', '只能修改自己的通報');
    end if;
    v_tk_on := true;
  end if;
  if not (v_row.status = 'pending' and v_row.handler_level = 'author') then
    return json_build_object('ok', false, 'error', '此案件目前無法重新送出');
  end if;

  select trim(coalesce(nullif(a.name, ''), a.username)) into v_name
  from public.toolbox_accounts a where a.id = v_uid;

  v_rentmgr := coalesce(v_row.transfer_extra->>'route', '') = 'rentmgr'
    or lower(trim(coalesce(d->>'route', ''))) in ('rentmgr', 'rentmanager');

  if v_mod_name <> '' then
    if v_rentmgr then
      if not public.biz_system_change_is_rentmgr_admin(v_mod_name) then
        return json_build_object('ok', false, 'error', '請選擇租賃管理部行政');
      end if;
    elsif not public.biz_system_change_is_allowed_modifier(v_mod_name, v_mod_team) then
      return json_build_object('ok', false, 'error', '請選擇營業處經理');
    elsif trim(coalesce(v_row.modifier_name, '')) <> v_mod_name
      and not public.biz_system_change_can_pick_modifier(v_uid, v_mod_name) then
      -- 原本就指給侯思廷的退回案件可照舊重送；改選她才要檢查處別
      return json_build_object('ok', false, 'error', '只有北四處、北五處可以選行政管理部侯思廷');
    end if;
  end if;
  if v_address = '' then return json_build_object('ok', false, 'error', '請填物件地址'); end if;
  if v_match = '' then return json_build_object('ok', false, 'error', '請填媒合編號'); end if;
  if v_content = '' then return json_build_object('ok', false, 'error', '請輸入需修改內容'); end if;

  v_sys := public.biz_system_change_parse_system_issue(d);
  if coalesce(v_sys->>'ok', 'false') <> 'true' then
    return json_build_object('ok', false, 'error', coalesce(v_sys->>'error', '系統問題資料不完整'));
  end if;

  if jsonb_typeof(v_nodes_in) = 'array' then
    for v_item in select * from jsonb_array_elements(v_nodes_in)
    loop
      v_node := trim(both '"' from v_item::text);
      v_node := public.biz_system_change_normalize_node(v_node);
      if v_node is not null
         and not exists (
           select 1 from jsonb_array_elements_text(v_nodes) t(x) where t.x = v_node
         )
      then
        v_nodes := v_nodes || jsonb_build_array(v_node);
      end if;
    end loop;
  end if;
  if jsonb_array_length(v_nodes) = 0 then
    return json_build_object('ok', false, 'error', '請至少勾選一個需修改節點');
  end if;

  if jsonb_typeof(v_atts) = 'array' then
    for v_item in select * from jsonb_array_elements(v_atts)
    loop
      if v_n >= 10 then exit; end if;
      if nullif(trim(coalesce(v_item->>'url', '')), '') is null then continue; end if;
      v_clean := v_clean || jsonb_build_array(jsonb_build_object(
        'url', left(trim(v_item->>'url'), 500),
        'name', left(trim(coalesce(v_item->>'name', '附件')), 120),
        'kind', case when coalesce(v_item->>'kind', '') = 'image' then 'image' else 'file' end
      ));
      v_n := v_n + 1;
    end loop;
  else
    v_clean := coalesce(v_row.attachments, '[]'::jsonb);
  end if;

  v_handler_admin := trim(coalesce(v_row.handler_admin_name, ''));

  if v_mod_name <> '' then
    if v_rentmgr then
      v_return := 'admin';
      v_notify := v_mod_name;
      v_return_label := v_mod_name;
      v_handler_admin := v_mod_name;
      if v_mod_team = '' then
        select r.dept into v_mod_team
        from public.biz_system_change_rentmgr_admin_rows() r
        where r.name = v_mod_name
        order by r.dept
        limit 1;
      end if;
      v_mod_team := coalesce(nullif(v_mod_team, ''), '租賃管理部');
    else
      v_return := 'manager';
      v_notify := v_mod_name;
      v_return_label := v_mod_name;
    end if;
  else
    v_return := case
      when coalesce(nullif(trim(v_row.reject_return_level), ''), '') in ('manager', 'admin', 'super')
        then trim(v_row.reject_return_level)
      when trim(coalesce(v_row.handler_admin_name, '')) <> '' then 'admin'
      when v_rentmgr then 'admin'
      else 'manager'
    end;

    if v_return = 'admin' then
      v_notify := trim(coalesce(v_row.handler_admin_name, v_row.modifier_name, ''));
      v_return_label := coalesce(nullif(v_notify, ''), '行政');
      v_handler_admin := coalesce(nullif(trim(coalesce(v_row.handler_admin_name, '')), ''), v_notify);
    elsif v_return = 'super' then
      v_notify := '黃怡婷';
      v_return_label := '管理員';
    else
      v_return := 'manager';
      v_notify := trim(coalesce(v_row.modifier_name, ''));
      v_return_label := coalesce(nullif(v_notify, ''), '營業處經理');
    end if;
  end if;

  v_note := format('填寫人重新送出｜%s → %s｜%s',
    coalesce(v_name, ''),
    v_return_label,
    to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI')
  );

  update public.biz_system_change
     set address = v_address,
         match_no = v_match,
         content = v_content,
         nodes = v_nodes,
         attachments = v_clean,
         modifier_name = case when v_mod_name <> '' then v_mod_name else modifier_name end,
         modifier_team = case when v_mod_name <> '' then v_mod_team else modifier_team end,
         handler_admin_name = case
           when v_return = 'admin' then coalesce(nullif(v_handler_admin, ''), handler_admin_name)
           else handler_admin_name
         end,
         transfer_extra = (
           case
             when v_rentmgr then coalesce(transfer_extra, '{}'::jsonb) || jsonb_build_object('route', 'rentmgr')
             else coalesce(transfer_extra, '{}'::jsonb)
           end
         ) || case
           when coalesce(v_sys->>'systemIssue', 'false') = 'true' then jsonb_build_object(
             'systemIssue', true,
             'contractStatus', v_sys->>'contractStatus'
           )
           else jsonb_build_object('systemIssue', false)
         end
         || jsonb_build_object(
           'systemBug', lower(trim(coalesce(d->>'systemBug', ''))) in ('true', 't', '1')
             or coalesce(d->>'content', '') like '%【系統修改BUG】%',
           'modifyFields', left(trim(coalesce(d->>'modifyFields', '')), 400)
         ),
         status = 'pending',
         handler_level = v_return,
         reject_return_level = null,
         handled_at = null,
         handled_by = '',
         admin_note = case
           when trim(coalesce(admin_note, '')) = '' then v_note
           else (case
               when length(admin_note || E'\n' || v_note) <= 1000 then admin_note || E'\n' || v_note
               when position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_note, 1000)
             end)
         end
   where id = p_id
  returning * into v_row;

  if v_tk_on then
    v_tk_head := format('系統自動轉交｜原送單行政 %s 已離職，', coalesce(v_tk->>'author', v_row.author_name));
    v_tk_note := case when coalesce((v_tk->>'fallback')::boolean, false)
      then format('系統自動轉交｜原送單行政 %s 已離職，查無在職小組長，轉由行政管理部窗口 %s 接手｜%s',
        coalesce(v_tk->>'author', v_row.author_name), v_tk->>'successor', to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'))
      else format('系統自動轉交｜原送單行政 %s 已離職，轉由小組長 %s 接手｜%s',
        coalesce(v_tk->>'author', v_row.author_name), v_tk->>'successor', to_char(timezone('Asia/Taipei', now()), 'YYYY/MM/DD HH24:MI'))
    end;
    update public.biz_system_change
       set transfer_extra = coalesce(transfer_extra, '{}'::jsonb) || jsonb_build_object('authorTakeover', jsonb_build_object(
             'from', coalesce(v_tk->>'author', v_row.author_name),
             'to', coalesce(v_name, ''),
             'at', now(),
             'fallback', coalesce((v_tk->>'fallback')::boolean, false))),
           admin_note = case
             when position(v_tk_head in coalesce(admin_note, '')) > 0 then admin_note
             else case
           when trim(coalesce(admin_note, '')) = '' then v_tk_note
           else (case
               when length(admin_note || E'\n' || v_tk_note) <= 1000 then admin_note || E'\n' || v_tk_note
               when position(E'\n' in right(admin_note || E'\n' || v_tk_note, 1000)) between 1 and 999
                 then substr(right(admin_note || E'\n' || v_tk_note, 1000), position(E'\n' in right(admin_note || E'\n' || v_tk_note, 1000)) + 1)
               else right(admin_note || E'\n' || v_tk_note, 1000)
             end)
         end
           end
     where id = p_id
    returning * into v_row;
  end if;

  select string_agg(x, '、') into v_nodes_txt
  from jsonb_array_elements_text(v_nodes) t(x);

  v_msg := format(
    E'🛠️ 系統欄位更改通報（重新送出）\n%s 已依退回原因修改後再送\n地址：%s\n媒合編號：%s\n節點：%s\n內容：%s\n請重新審核\n%s',
    coalesce(v_name, '填寫人'),
    v_address,
    v_match,
    coalesce(v_nodes_txt, ''),
    left(v_content, 800),
    public.biz_system_change_page_url()
  );
  if v_notify <> '' then
    v_line := public.admin_points_line_push(v_notify, v_msg);
  else
    v_line := json_build_object('recipients', 0);
  end if;

  return json_build_object(
    'ok', true,
    'row', public.biz_system_change_row_json(v_row),
    'returnLevel', v_return,
    'notifyName', v_notify,
    'line', coalesce(v_line, json_build_object('recipients', 0))
  );
end;
$function$
;

commit;

notify pgrst, 'reload schema';
