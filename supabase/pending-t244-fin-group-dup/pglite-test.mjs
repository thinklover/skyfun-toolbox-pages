// T-244 PGlite 本機測試（不連網、不連共用資料庫）
// 執行：node supabase/pending-t244-fin-group-dup/pglite-test.mjs
// 建最小環境 → 載入 live-defs.sql 的現行函式定義 → 套用 apply.sql 驗證組長刪除重複件權限邊界 → 重複套用 → rollback.sql。
// 帳號、token 全是假的測試字串。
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
const FN = 'fin_report_leader_delete_duplicate';

let pass = 0, fail = 0;
const failures = [];
function check(cond, msg) {
  if (cond) { pass++; } else { fail++; failures.push(msg); console.log('  ✖ ' + msg); }
}

const db = new PGlite();

// ---------- 最小環境 ----------
await db.exec(`
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
  end $$;
  create table public.toolbox_accounts (id uuid primary key, username text, name text, team text, status text default 'active');
  create table public.toolbox_sessions (token text primary key, user_id uuid, expires_at timestamptz);
  create table public.admin_points_staff (id uuid primary key default gen_random_uuid(), name text unique, status text,
    kind text, note text, region text, office text, hire_date date, project text, leader text, updated_at timestamptz);
  create table public.fin_reports (
    id bigserial primary key,
    created_at timestamptz not null default now(),
    user_id uuid references public.toolbox_accounts(id) on delete set null,
    user_name text, full_name text, office text, issue_type text, payload jsonb default '{}'::jsonb,
    line_error text, line_recipients int default 0,
    status text default 'submitted', reject_reason text, review_note text,
    rejected_at timestamptz, rejected_by text, handled_at timestamptz, handled_by text
  );
  create table public.fin_report_files (id bigserial primary key,
    report_id bigint references public.fin_reports(id) on delete cascade,
    path text, name text, kind text, public_url text);
  create table public.fin_report_finance_files (id bigserial primary key,
    report_id bigint references public.fin_reports(id) on delete cascade,
    path text, name text, kind text, public_url text);
`);

// ---------- 載入 live-defs.sql 現行函式定義（不驗函式本體，只用到的那幾個會實際執行） ----------
const liveText = readFileSync(LIVE_DEFS, 'utf8');
const liveFns = liveText.match(/CREATE OR REPLACE FUNCTION[\s\S]*?\$function\$\s*\n;/g) || [];
await db.exec('set check_function_bodies = off;');
for (const sql of liveFns) await db.exec(sql);
await db.exec('set check_function_bodies = on;');
const createCount = (liveText.match(/^CREATE OR REPLACE FUNCTION/gm) || []).length;
check(liveFns.length > 0 && liveFns.length === createCount,
  `live-defs.sql 全部 ${createCount} 個函式都載入（實際 ${liveFns.length} 個）`);
// 現行 ACL 比照線上（fin_report_delete_own：anon／authenticated／service_role，不給 PUBLIC）
await db.exec(`
  revoke all on function public.fin_report_delete_own(text, bigint) from public;
  grant execute on function public.fin_report_delete_own(text, bigint) to anon, authenticated, service_role;
`);

// ---------- 測試資料 ----------
const U = {
  leader: '11111111-1111-1111-1111-111111111111', // 組長 侯思廷
  member: '22222222-2222-2222-2222-222222222222', // 侯思廷的組員
  area: '33333333-3333-3333-3333-333333333333',   // 別組（只是在組長管轄地區）
  plain: '44444444-4444-4444-4444-444444444444',  // 非組長
  member2: '55555555-5555-5555-5555-555555555555' // 侯思廷的組員（姓名有空白）
};
await db.exec(`
  insert into public.toolbox_accounts (id, username, name, team, status) values
    ('${U.leader}', 'leader', '侯思廷', '行政管理部', 'active'),
    ('${U.member}', 'member', '組員甲', '行政管理部', 'active'),
    ('${U.area}', 'area', '地區乙', '行政管理部', 'active'),
    ('${U.plain}', 'plain', '一般丙', '行政管理部', 'active'),
    ('${U.member2}', 'member2', '組員 丁', '行政管理部', 'active');
  insert into public.toolbox_sessions (token, user_id, expires_at) values
    ('tok-leader', '${U.leader}', now() + interval '1 day'),
    ('tok-member', '${U.member}', now() + interval '1 day'),
    ('tok-area', '${U.area}', now() + interval '1 day'),
    ('tok-plain', '${U.plain}', now() + interval '1 day'),
    ('tok-expired', '${U.leader}', now() - interval '1 day');
  insert into public.admin_points_staff (name, status, region, leader) values
    ('組員甲', '在職', '台中', '侯思廷'),
    ('組員丁', '在職', '台中', '侯 思廷'),
    ('離職戊', '離職', '台中', '侯思廷'),
    ('地區乙', '在職', '台中', '李芷琳'),
    ('一般丙', '在職', '台中', '');
`);

let seq = 0;
async function addReport({ uid, name, type = '社宅包租金流相關(進件、解約或資料異動)', addr, sub, subKey = 'pkgItem', status = 'submitted' }) {
  seq += 1;
  const payload = { address: addr };
  if (sub != null) payload[subKey] = sub;
  const r = await db.query(
    `insert into public.fin_reports (created_at, user_id, user_name, full_name, office, issue_type, payload, status)
     values (now() - ($1::int * interval '1 minute'), $2, $3, $3, '中一處', $4, $5::jsonb, $6) returning id`,
    [1000 - seq, uid, name, type, JSON.stringify(payload), status]
  );
  return Number(r.rows[0].id);
}
async function call(tokenStr, id) {
  const r = await db.query(`select public.${FN}($1, $2::bigint)::text as j`, [tokenStr, id]);
  return JSON.parse(r.rows[0].j);
}
async function exists(id) {
  const r = await db.query('select count(*)::int as n from public.fin_reports where id = $1', [id]);
  return r.rows[0].n === 1;
}
async function logCount() {
  const r = await db.query('select count(*)::int as n from public.fin_report_dup_delete_log');
  return r.rows[0].n;
}

async function defsSnapshot() {
  const r = await db.query(`
    select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig,
           pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '') as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' order by 1`);
  return Object.fromEntries(r.rows.map((x) => [x.sig, x.def]));
}

console.log('# 套用前');
const before = await defsSnapshot();
check(!Object.keys(before).some((k) => k.startsWith(FN + '(')), '套用前新函式不存在');

console.log('# 套用 apply.sql');
await db.exec(APPLY);

async function verifyApplied(label) {
  const snap = await defsSnapshot();
  check(Object.keys(snap).some((k) => k.startsWith(FN + '(')), `${label} 新函式存在`);
  for (const [k, v] of Object.entries(before)) {
    check(snap[k] === v, `${label} 既有函式 ${k} 定義與授權不變`);
  }
  const meta = (await db.query(`
    select p.prosecdef, coalesce(p.proacl::text, '') as acl
    from pg_proc p where p.proname = $1`, [FN])).rows[0];
  check(meta && meta.prosecdef === true, `${label} 新函式為 security definer`);
  const acl = meta ? meta.acl : '';
  check(/\banon=X\//.test(acl) && /\bauthenticated=X\//.test(acl) && /\bservice_role=X\//.test(acl),
    `${label} 新函式授權 anon／authenticated／service_role（${acl}）`);
  check(!/(^|[{,])=X\//.test(acl), `${label} 新函式未授權 PUBLIC`);
  const ownAcl = (await db.query(`select coalesce(proacl::text,'') as a from pg_proc where proname = 'fin_report_delete_own'`)).rows[0].a;
  const norm = (s) => s.replace(/[{}]/g, '').split(',').map((x) => x.split('=')[0]).sort().join(',');
  check(norm(acl) === norm(ownAcl), `${label} 新函式 ACL 角色與 fin_report_delete_own 相同（${norm(acl)}）`);
  const tbl = (await db.query(`select relrowsecurity from pg_class where oid = 'public.fin_report_dup_delete_log'::regclass`)).rows[0];
  check(tbl && tbl.relrowsecurity === true, `${label} 稽核表 RLS 已開啟`);
  for (const role of ['anon', 'authenticated']) {
    for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      const p = (await db.query(`select has_table_privilege($1, 'public.fin_report_dup_delete_log', $2) as ok`, [role, priv])).rows[0].ok;
      check(p === false, `${label} ${role} 對稽核表沒有 ${priv} 權限`);
    }
    const s = (await db.query(`select has_sequence_privilege($1, 'public.fin_report_dup_delete_log_id_seq', 'USAGE') as ok`, [role])).rows[0].ok;
    check(s === false, `${label} ${role} 對稽核表序號沒有 USAGE 權限`);
  }
  const pol = (await db.query(`select count(*)::int as n from pg_policies where tablename = 'fin_report_dup_delete_log'`)).rows[0].n;
  check(pol === 0, `${label} 稽核表沒有任何 policy（只由 security definer 函式寫入）`);
  return snap;
}
const after1 = await verifyApplied('套用後');

console.log('# 權限邊界');
const X = '台中市西屯區測試路1號';
// 1. 組長刪組員重複件 → 成功且寫稽核
const m1 = await addReport({ uid: U.member, name: '組員甲', addr: X, sub: '解約', status: 'rejected' });
const m2 = await addReport({ uid: U.member, name: '組員甲', addr: ' 臺中市西屯區測試路１號 ', sub: '解約', status: 'submitted' });
await db.query(`insert into public.fin_report_files (report_id, path, name, kind, public_url) values ($1, 'fin/a.pdf', 'a.pdf', 'file', 'https://x/a.pdf')`, [m1]);
let r = await call('tok-leader', m1);
check(r.ok === true && Number(r.id) === m1, '組長刪組員重複件（rejected）成功');
check(Array.isArray(r.duplicateOf) && r.duplicateOf.map(Number).includes(m2), '回傳 duplicateOf 含重複對象（地址全形／臺／空白標準化後相同）');
check(Array.isArray(r.paths) && r.paths.includes('fin/a.pdf'), '回傳附件路徑（Storage 檔案留存）');
check(!(await exists(m1)) && (await exists(m2)), '只刪該筆，同地址另一筆保留');
const fileLeft = (await db.query('select count(*)::int as n from public.fin_report_files where report_id = $1', [m1])).rows[0].n;
check(fileLeft === 0, '附件列 cascade 刪除');
const log = (await db.query('select * from public.fin_report_dup_delete_log where report_id = $1', [m1])).rows[0];
check(!!log, '稽核表有紀錄');
check(log && log.deleted_by === U.leader && log.deleted_by_name === '侯思廷', '稽核記錄刪除者 uuid 與姓名');
check(log && log.report_snapshot && Number(log.report_snapshot.id) === m1 && log.report_snapshot.status === 'rejected' &&
  log.report_snapshot.payload && log.report_snapshot.payload.pkgItem === '解約', '稽核記錄刪除前案件內容');
check(log && log.files_snapshot && Array.isArray(log.files_snapshot.files) && log.files_snapshot.files.length === 1 &&
  log.files_snapshot.files[0].path === 'fin/a.pdf', '稽核記錄刪除前附件');
check(log && Array.isArray(log.duplicate_of) && log.duplicate_of.map(Number).includes(m2), '稽核記錄 duplicate_of');
check(log && log.deleted_at, '稽核記錄 deleted_at');

// 1b. 剩下的那筆已經是唯一件 → 被拒
const nLog = await logCount();
r = await call('tok-leader', m2);
check(r.ok === false && /不是重複送件/.test(r.error) && (await exists(m2)), '重複對象已刪後，剩下的唯一件被拒');
check((await logCount()) === nLog, '被拒時不寫稽核');

// 2. 組長刪本人重複件（細項一方為空視為相同）→ 成功
const Y = '台中市北區本人路2號';
const l1 = await addReport({ uid: U.leader, name: '侯思廷', addr: Y, sub: null, status: 'resubmitted' });
const l2 = await addReport({ uid: U.leader, name: '侯思廷', addr: Y, sub: '進件', status: 'processing' });
r = await call('tok-leader', l1);
check(r.ok === true && !(await exists(l1)) && (await exists(l2)), '組長刪本人重複件成功（細項一方為空、對方 processing）');

// 3. 非組長被拒（含組員本人、一般人）
const n1 = await addReport({ uid: U.plain, name: '一般丙', addr: '台中市南區一般路3號', sub: '進件' });
const n2 = await addReport({ uid: U.plain, name: '一般丙', addr: '台中市南區一般路3號', sub: '進件' });
r = await call('tok-plain', n1);
check(r.ok === false && /只有組長/.test(r.error) && (await exists(n1)), '非組長刪本人重複件被拒');
const mm1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市東區組員路4號', sub: '進件' });
const mm2 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市東區組員路4號', sub: '進件' });
r = await call('tok-member', mm1);
check(r.ok === false && /只有組長/.test(r.error) && (await exists(mm1)), '組員（非組長）刪自己的重複件被拒');

// 4. 組長刪非組員（只是管轄地區）被拒
const a1 = await addReport({ uid: U.area, name: '地區乙', addr: '台中市西區地區路5號', sub: '進件', status: 'rejected' });
const a2 = await addReport({ uid: U.area, name: '地區乙', addr: '台中市西區地區路5號', sub: '進件' });
r = await call('tok-leader', a1);
check(r.ok === false && /本人或組員/.test(r.error) && (await exists(a1)), '組長刪非組員（管轄地區）重複件被拒');
// 4b. 一般人的案件也被拒
r = await call('tok-leader', n1);
check(r.ok === false && /本人或組員/.test(r.error) && (await exists(n1)), '組長刪非組員（一般人）重複件被拒');

// 5. 組員判定：姓名去空白比對、fin_reports.user_name 比對（舊資料 user_id 為 null）
const s1 = await addReport({ uid: U.member2, name: '組員 丁', addr: '台中市中區空白路6號', sub: '進件' });
await addReport({ uid: U.member2, name: '組員 丁', addr: '台中市中區空白路6號', sub: '進件' });
r = await call('tok-leader', s1);
check(r.ok === true, '組員姓名含空白（帳號與行政人力明細表 leader 欄皆去空白比對）可刪');
const o1 = await addReport({ uid: null, name: '組員甲', addr: '台中市中區舊資料路7號', sub: '進件', status: 'rejected' });
await addReport({ uid: null, name: '組員甲', addr: '台中市中區舊資料路7號', sub: '進件' });
r = await call('tok-leader', o1);
check(r.ok === true, 'fin_reports.user_name 是組員（user_id 為 null 的舊資料）可刪');
const q1 = await addReport({ uid: null, name: '離職戊', addr: '台中市中區離職路8號', sub: '進件' });
await addReport({ uid: null, name: '離職戊', addr: '台中市中區離職路8號', sub: '進件' });
r = await call('tok-leader', q1);
check(r.ok === false && (await exists(q1)), '離職組員（不在 fin_report_leader_members）被拒');

// 6. 唯一件被拒
const u1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市北屯區唯一路9號', sub: '進件' });
r = await call('tok-leader', u1);
check(r.ok === false && /不是重複送件/.test(r.error) && (await exists(u1)), '唯一件被拒');

// 7. processing／closed 本身被拒
const p1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市南屯區處理路10號', sub: '進件', status: 'processing' });
const p2 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市南屯區處理路10號', sub: '進件', status: 'submitted' });
r = await call('tok-leader', p1);
check(r.ok === false && /處理或已結案/.test(r.error) && (await exists(p1)), 'processing 被拒');
const c1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市南屯區處理路10號', sub: '進件', status: 'closed' });
r = await call('tok-leader', c1);
check(r.ok === false && /處理或已結案/.test(r.error) && (await exists(c1)), 'closed 被拒');

// 8. 重複對象只有 closed → 被拒
const k1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市大里區結案路11號', sub: '進件', status: 'rejected' });
const k2 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市大里區結案路11號', sub: '進件', status: 'closed' });
r = await call('tok-leader', k1);
check(r.ok === false && /不是重複送件/.test(r.error) && (await exists(k1)) && (await exists(k2)), '重複對象只有 closed 時被拒');

// 9. 不同細項不算重複；不同類別不算；不同地址不算
const d1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市太平區細項路12號', sub: '進件' });
await addReport({ uid: U.member, name: '組員甲', addr: '台中市太平區細項路12號', sub: '解約' });
await addReport({ uid: U.member, name: '組員甲', addr: '台中市太平區細項路12號', type: '止付通知', sub: '進件', subKey: 'stopCategory' });
await addReport({ uid: U.member, name: '組員甲', addr: '台中市太平區細項路13號', sub: '進件' });
r = await call('tok-leader', d1);
check(r.ok === false && /不是重複送件/.test(r.error) && (await exists(d1)), '不同細項／不同類別／不同地址都不算重複');

// 10. 商辦部、無地址被拒
const b1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市商辦路14號', type: '商辦部', sub: '退押', subKey: 'officeItem' });
await addReport({ uid: U.member, name: '組員甲', addr: '台中市商辦路14號', type: '商辦部', sub: '退押', subKey: 'officeItem' });
r = await call('tok-leader', b1);
check(r.ok === false && /不適用/.test(r.error) && (await exists(b1)), '商辦部不列入，被拒');
const e1 = await addReport({ uid: U.member, name: '組員甲', addr: '', sub: '進件' });
await addReport({ uid: U.member, name: '組員甲', addr: '', sub: '進件' });
r = await call('tok-leader', e1);
check(r.ok === false && /不適用/.test(r.error) && (await exists(e1)), '無地址不列入，被拒');

// 11. 未登入／過期 token／不存在案件
r = await call('', mm1);
check(r.ok === false && /請先登入/.test(r.error), '未登入被拒');
r = await call('tok-expired', mm1);
check(r.ok === false && /請先登入/.test(r.error), '過期 token 被拒');
r = await call('tok-leader', 999999);
check(r.ok === false && /找不到/.test(r.error), '不存在案件被拒');
r = await call('tok-leader', null);
check(r.ok === false && /找不到/.test(r.error), 'p_id 為 null 被拒');

// 12. 組長刪組員重複件（stopCategory 細項）成功
const st1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市霧峰區止付路15號', type: '止付通知', sub: '欠租', subKey: 'stopCategory' });
await addReport({ uid: U.member, name: '組員甲', addr: '台中市霧峰區止付路15號', type: '止付通知', sub: '欠租', subKey: 'stopCategory', status: 'resubmitted' });
r = await call('tok-leader', st1);
check(r.ok === true, '止付通知同 stopCategory 重複件可刪');

// 13. 互為重複的兩筆：刪了一筆後另一筆不能再刪（不會兩筆都不見）
const w1 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市豐原區互刪路16號', sub: '進件' });
const w2 = await addReport({ uid: U.member, name: '組員甲', addr: '台中市豐原區互刪路16號', sub: '進件' });
r = await call('tok-leader', w1);
const r2 = await call('tok-leader', w2);
check(r.ok === true && r2.ok === false && (await exists(w2)), '互為重複的兩筆只能刪一筆');

console.log('# 重複套用 apply.sql');
const logBefore = await logCount();
let reapplyErr = null;
try { await db.exec(APPLY); } catch (e) { reapplyErr = e; }
check(reapplyErr === null, '重複套用 apply.sql 不出錯' + (reapplyErr ? '：' + reapplyErr.message : ''));
const after2 = await verifyApplied('重複套用後');
check(JSON.stringify(after1) === JSON.stringify(after2), '重複套用後所有函式定義與第一次相同');
check((await logCount()) === logBefore, '重複套用不清空稽核表');

console.log('# rollback.sql');
await db.exec(ROLLBACK);
const rolled = await defsSnapshot();
check(!Object.keys(rolled).some((k) => k.startsWith(FN + '(')), 'rollback 後新函式不存在');
check(JSON.stringify(rolled) === JSON.stringify(before), 'rollback 後所有 public 函式定義與授權與套用前相同');
const tblLeft = (await db.query(`select to_regclass('public.fin_report_dup_delete_log') is not null as ok`)).rows[0].ok;
check(tblLeft === true && (await logCount()) === logBefore, 'rollback 保留稽核表與紀錄（依 README）');
let rbErr = null;
try { await db.exec(ROLLBACK); } catch (e) { rbErr = e; }
check(rbErr === null, '重複執行 rollback.sql 不出錯');
let callErr = null;
try { await call('tok-leader', mm1); } catch (e) { callErr = e; }
check(!!callErr && /does not exist|不存在/.test(String(callErr.message)), 'rollback 後呼叫新函式會報函式不存在');

console.log('# 檔案內容檢查');
check(!/lockdown/i.test(APPLY) && !/lockdown/i.test(ROLLBACK), 'apply／rollback 不含 lockdown');
check(/^\s*begin;/m.test(APPLY) && /^\s*commit;/m.test(APPLY), 'apply.sql 以 begin/commit 包起來');
check(/notify pgrst, 'reload schema';\s*$/.test(APPLY), 'apply.sql 結尾 notify pgrst reload schema');
check(/notify pgrst, 'reload schema';\s*$/.test(ROLLBACK), 'rollback.sql 結尾 notify pgrst reload schema');
check(!/create or replace function public\.(?!fin_report_leader_delete_duplicate)/i.test(APPLY), 'apply.sql 只建立新函式，不改既有函式');
check(!/drop table/i.test(ROLLBACK.replace(/^\s*--.*$/gm, '')), 'rollback.sql 不 drop 稽核表');

await db.close();
console.log(`\n通過 ${pass}，失敗 ${fail}`);
if (fail) { console.log(failures.join('\n')); process.exit(1); }
