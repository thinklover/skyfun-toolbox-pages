// T-242 PGlite 本機測試（不連網、不連共用資料庫）
// 執行：node supabase/pending-t242-admin-delete-only/pglite-test.mjs
// 建最小環境 → 載入 live-defs.sql 的現行定義 → 驗證 apply.sql／重複套用／rollback.sql。
// 密碼全是假的測試字串，不是真實密碼。
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const PGLITE = process.env.PGLITE_PATH ||
  '/workspace/t226-b2-complaint-notify/pglocal/node_modules/@electric-sql/pglite/dist/index.js';
const LIVE_DEFS = process.env.LIVE_DEFS || path.resolve(here, '../../../live-defs.sql');
const { PGlite } = await import(pathToFileURL(PGLITE).href);

const APPLY = readFileSync(path.join(here, 'apply.sql'), 'utf8');
const ROLLBACK = readFileSync(path.join(here, 'rollback.sql'), 'utf8');

const ADMIN_PW = 'fake-admin-pw-t242';
const ACCOUNTS_PW = 'fake-accounts-pw-t242';
const EDIT_PW = 'fake-edit-pw-t242';
const UUID0 = "'00000000-0000-0000-0000-000000000000'::uuid";

let pass = 0, fail = 0;
const failures = [];
function check(cond, msg) {
  if (cond) { pass++; } else { fail++; failures.push(msg); console.log('  ✖ ' + msg); }
}

const db = new PGlite();

// ---------- 最小環境 ----------
await db.exec(`
  create table public.toolbox_settings (key text primary key, value text);
  insert into public.toolbox_settings values
    ('admin_secret', '${ADMIN_PW}'), ('accounts_admin_secret', '${ACCOUNTS_PW}'), ('admin_edit_secret', '${EDIT_PW}');
  create table public.toolbox_admin_auth_failures (id bigserial primary key, kind text, ip text, at timestamptz default now());
  create function public.toolbox_admin_is_service() returns boolean language sql as $$ select false $$;
  -- ip=unknown 時上限 200 次，測試中每段前也會清空失敗紀錄，避免被鎖
  create function public.toolbox_admin_req_ip() returns text language sql as $$ select 'unknown'::text $$;

  -- 各目標函式所需的最小資料表／函式 stub
  create table public.admin_kpi_annual (year int primary key, data jsonb, updated_at timestamptz);
  create table public.admin_org_chart (id int primary key, data jsonb, updated_at timestamptz, updated_by text);
  create table public.admin_points_staff (id uuid primary key default gen_random_uuid(), name text unique, status text, kind text,
    note text, region text, office text, hire_date date, project text, leader text, updated_at timestamptz);
  create table public.admin_points_manual (id bigserial primary key, work_date date, staff_name text, item text, qty int,
    points int, note text, leader text, created_by text);
  create table public.admin_points_check (id bigserial primary key, work_date date, staff_name text, checked int, correct int,
    note text, created_by text);
  create table public.admin_points_incident (id bigserial primary key, work_date date, staff_name text, complaints int,
    penalty text, compensation int, note text, created_by text);
  create table public.admin_points_training (id bigserial primary key, staff_name text, skill text, trained_date date,
    note text, created_by text, created_at timestamptz);
  create table public.admin_points_plans (id bigserial primary key);
  create table public.admin_points_guild_monthly (guild_period text, region text, audit_total int, audit_err int,
    roster_total int, roster_err int, updated_by text, updated_at timestamptz, primary key (guild_period, region));
  create table public.admin_points_opinion (id bigserial primary key, kind text, category text, content text, measure text,
    guild_period text, opinion_date date, case_no text, roster_period text, region text, audit_status text,
    system_paper text, no_points boolean, no_points_reason text, created_at timestamptz default now());
  create table public.admin_lvr_audit (id bigserial primary key, review_status text, reviewed_at timestamptz, reviewed_by text);
  create table public.fin_reports (id bigserial primary key);
  create table public.fin_report_files (report_id bigint, path text);
  create table public.toolbox_accounts (id uuid primary key, username text, name text, team text);
  create table public.line_bindings (user_id uuid, line_name text, notify_object_cancel boolean, bound_at timestamptz);
  create table public.object_cancel_requests (id bigserial primary key, status text, admin_note text, handled_at timestamptz,
    done_by uuid, done_by_name text);
  create table public.sim_page_templates (name text primary key, body text, captured_at timestamptz);
  create table public.sim_obj_cases (id bigserial primary key, course text, source_id bigint, title text, data jsonb,
    files jsonb, enabled boolean, updated_at timestamptz);
  create table public.sim_obj_candidates (case_id bigint, code text);
  create function public.admin_points_item_points(text) returns int language sql as $$ select 1 $$;
  create function public.admin_points_opinion_code(text) returns text language sql as $$ select coalesce($1, '') $$;
  create function public.sim_course_ok(text) returns boolean language sql as $$ select true $$;
  create function public.sim_course_root(text) returns text language sql as $$ select 'obj'::text $$;
`);

// ---------- 載入 live-defs.sql 現行定義 ----------
const liveText = readFileSync(LIVE_DEFS, 'utf8');
const liveFns = liveText.match(/CREATE OR REPLACE FUNCTION[\s\S]*?\$function\$\n;/g) || [];
for (const sql of liveFns) await db.exec(sql);
const createCount = (liveText.match(/^CREATE OR REPLACE FUNCTION/gm) || []).length;
check(liveFns.length === 29 && liveFns.length === createCount,
  `live-defs.sql 全部 ${createCount} 個函式都載入（實際 ${liveFns.length} 個）`);

// ---------- 呼叫清單（具名參數；p_secret 用 $1） ----------
const VIEW_NORMAL = {
  line_admin_bindings: '',
  admin_points_admin_add_manual: `, p_token => '', p_date => null::date, p_name => 'x', p_item => 'x'`,
  admin_points_admin_add_check: `, p_token => '', p_date => null::date, p_name => 'x', p_checked => 1, p_correct => 1`,
  admin_points_admin_add_incident: `, p_token => '', p_date => null::date, p_name => 'x'`,
  admin_points_admin_save_staff: `, p_id => null::uuid, p_name => '', p_status => '在職', p_kind => '正職'`,
  admin_kpi_annual_save: `, p_year => 1, p_data => null::jsonb`,
  admin_org_admin_save: `, p_data => '[]'::jsonb`,
  admin_points_opinion_admin_update: `, p_id => 0::bigint`,
  admin_points_opinion_set_points: `, p_id => 0::bigint, p_no_points => false, p_reason => ''`,
  admin_points_guild_monthly_save: `, p_rows => '[]'::jsonb, p_by => ''`,
  admin_lvr_audit_admin_update: `, p_id => null::bigint, p_data => '{}'::jsonb`,
  object_cancel_admin_update: `, p_id => 0::bigint, p_status => 'bad'`,
  sim_admin_save_template: `, p_name => '', p_body => ''`,
  sim_obj_admin_save_case: `, p_source_id => null::bigint, p_title => '', p_data => null::jsonb, p_files => null::jsonb, p_candidates => null::jsonb`
};
const DELETES = {
  admin_points_admin_delete_manual: `, p_id => 0::bigint`,
  admin_points_admin_delete_check: `, p_id => 0::bigint`,
  admin_points_admin_delete_incident: `, p_id => 0::bigint`,
  admin_points_opinion_admin_delete: `, p_id => 0::bigint`,
  admin_points_admin_plan_delete: `, p_id => 0::bigint`,
  admin_points_admin_delete_staff: `, p_id => ${UUID0}`,
  admin_points_guild_monthly_delete: `, p_period => '', p_region => ''`,
  admin_lvr_audit_admin_delete: `, p_id => 0::bigint`
};
const SET_CASE = (del) => `, p_case_id => 0::bigint, p_enabled => true, p_delete => ${del}`;
const FIN = { fin_report_admin_delete: `, p_id => 0::bigint` };
// 不在本次範圍、也要確認不受影響的（前端沒有頁面呼叫）
const UNTOUCHED_DEFS = [
  'admin_points_admin_set_training', 'admin_points_opinion_set_category', 'admin_points_admin_delete_training',
  'toolbox_check_admin', 'toolbox_check_admin_edit'
];

/** 回傳 'rejected'（密碼錯誤）或 'passed'（通過密碼檢查：ok 或其他業務錯誤／後續 stub 例外） */
async function callFn(name, extra, secret) {
  await db.query('delete from public.toolbox_admin_auth_failures');
  try {
    const r = await db.query(`select public.${name}(p_secret => $1${extra})::text as j`, [secret]);
    const j = JSON.parse(r.rows[0].j);
    if (j && j.ok === false && /密碼錯誤/.test(String(j.error || ''))) return 'rejected';
    return 'passed';
  } catch (e) {
    if (/密碼/.test(String(e.message))) return 'rejected';
    return 'passed';
  }
}

async function defsSnapshot() {
  const r = await db.query(`
    select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig, pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' order by 1`);
  return Object.fromEntries(r.rows.map((x) => [x.sig, x.def]));
}
const defOf = (snap, name) => Object.entries(snap).filter(([k]) => k.startsWith(name + '(')).map(([, v]) => v).join('\n');

// ---------- 套用前 ----------
console.log('# 套用前（現行狀態）');
const before = await defsSnapshot();
for (const [n, a] of Object.entries(VIEW_NORMAL)) {
  check(await callFn(n, a, ADMIN_PW) === 'rejected', `套用前 ${n} 後台密碼被拒`);
  check(await callFn(n, a, EDIT_PW) === 'passed', `套用前 ${n} 修改密碼通過`);
}
check(await callFn('sim_obj_admin_set_case', SET_CASE(false), ADMIN_PW) === 'rejected', '套用前 sim_obj_admin_set_case p_delete=false 後台密碼被拒');
check(await callFn('sim_obj_admin_set_case', SET_CASE(true), ADMIN_PW) === 'rejected', '套用前 sim_obj_admin_set_case p_delete=true 後台密碼被拒');

// ---------- 套用後的共同驗證 ----------
async function verifyApplied(label) {
  for (const [n, a] of Object.entries(VIEW_NORMAL)) {
    check(await callFn(n, a, ADMIN_PW) === 'passed', `${label} ${n} 後台密碼通過`);
    check(await callFn(n, a, ACCOUNTS_PW) === 'passed', `${label} ${n} 帳號管理密碼通過`);
    check(await callFn(n, a, EDIT_PW) === 'passed', `${label} ${n} 修改密碼通過`);
    check(await callFn(n, a, 'wrong-pw') === 'rejected', `${label} ${n} 錯誤密碼被拒`);
  }
  check(await callFn('sim_obj_admin_set_case', SET_CASE(false), ADMIN_PW) === 'passed', `${label} sim_obj_admin_set_case p_delete=false 後台密碼通過`);
  check(await callFn('sim_obj_admin_set_case', SET_CASE('null::boolean'), ADMIN_PW) === 'passed', `${label} sim_obj_admin_set_case p_delete=null 後台密碼通過`);
  check(await callFn('sim_obj_admin_set_case', SET_CASE(false), 'wrong-pw') === 'rejected', `${label} sim_obj_admin_set_case p_delete=false 錯誤密碼被拒`);
  check(await callFn('sim_obj_admin_set_case', SET_CASE(true), ADMIN_PW) === 'rejected', `${label} sim_obj_admin_set_case p_delete=true 後台密碼被拒`);
  check(await callFn('sim_obj_admin_set_case', SET_CASE(true), EDIT_PW) === 'passed', `${label} sim_obj_admin_set_case p_delete=true 修改密碼通過`);
  for (const [n, a] of Object.entries({ ...DELETES, ...FIN })) {
    check(await callFn(n, a, ADMIN_PW) === 'rejected', `${label} ${n} 後台密碼仍被拒`);
    check(await callFn(n, a, EDIT_PW) === 'passed', `${label} ${n} 修改密碼通過`);
  }
  const snap = await defsSnapshot();
  for (const n of [...Object.keys(DELETES), ...Object.keys(FIN), ...UNTOUCHED_DEFS]) {
    check(defOf(snap, n) !== '' && defOf(snap, n) === defOf(before, n), `${label} ${n} 定義未變`);
  }
  // 一般函式：只有檢查呼叫被換掉，其他內容不變
  for (const n of Object.keys(VIEW_NORMAL)) {
    const expected = defOf(before, n).replace(/\btoolbox_check_admin_edit\s*\(/g, 'toolbox_check_admin(');
    check(defOf(snap, n) === expected, `${label} ${n} 只改檢查呼叫`);
    check(!/toolbox_check_admin_edit/.test(defOf(snap, n)), `${label} ${n} 已無 _edit`);
  }
  const sc = defOf(snap, 'sim_obj_admin_set_case');
  check(sc === defOf(before, 'sim_obj_admin_set_case').replace(
    'if not toolbox_check_admin_edit(p_secret) then',
    'if not (case when coalesce(p_delete, false) then toolbox_check_admin_edit(p_secret) else toolbox_check_admin(p_secret) end) then'),
  `${label} sim_obj_admin_set_case 只改檢查片段`);
  return snap;
}

console.log('# 套用 apply.sql');
await db.exec(APPLY);
const after1 = await verifyApplied('套用後');

console.log('# 重複套用 apply.sql');
let reapplyErr = null;
try { await db.exec(APPLY); } catch (e) { reapplyErr = e; }
check(reapplyErr === null, '重複套用 apply.sql 不出錯');
const after2 = await verifyApplied('重複套用後');
check(JSON.stringify(after1) === JSON.stringify(after2), '重複套用後所有函式定義與第一次相同');

console.log('# rollback.sql');
await db.exec(ROLLBACK);
const rolled = await defsSnapshot();
check(JSON.stringify(rolled) === JSON.stringify(before), 'rollback 後所有 public 函式定義與套用前相同（pg_get_functiondef）');
check(!Object.values(rolled).some((d) => /_edit_edit/.test(d)), 'rollback 後沒有 _edit_edit');
for (const [n, a] of Object.entries(VIEW_NORMAL)) {
  check(await callFn(n, a, ADMIN_PW) === 'rejected', `rollback 後 ${n} 後台密碼被拒`);
}
check(await callFn('sim_obj_admin_set_case', SET_CASE(false), ADMIN_PW) === 'rejected', 'rollback 後 sim_obj_admin_set_case p_delete=false 後台密碼被拒');

let rbErr = null;
try { await db.exec(ROLLBACK); } catch (e) { rbErr = e; }
check(rbErr === null, '重複執行 rollback.sql 不出錯');
check(JSON.stringify(await defsSnapshot()) === JSON.stringify(before), '重複 rollback 後定義仍與套用前相同');

console.log('# 檔案內容檢查');
check(!/lockdown/i.test(APPLY), 'apply.sql 不含 lockdown');
check(!/lockdown/i.test(ROLLBACK), 'rollback.sql 不含 lockdown');
check(/^\s*begin;/m.test(APPLY) && /^\s*commit;/m.test(APPLY), 'apply.sql 以 begin/commit 包起來');
check(!/fin_report_admin_delete\(text|toolbox_admin_accounts_overview\(/.test(APPLY), 'apply.sql 不處理 fin_report_admin_delete／toolbox_admin_accounts_overview');
for (const n of Object.keys(DELETES)) check(!APPLY.includes(`'public.${n}(`), `apply.sql 不處理刪除函式 ${n}`);

await db.close();
console.log(`\n通過 ${pass}，失敗 ${fail}`);
if (fail) { console.log(failures.join('\n')); process.exit(1); }
