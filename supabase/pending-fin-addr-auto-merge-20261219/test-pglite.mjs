// PGlite 測試：財會專區同地址自動合併與補新增類別（2026-12-19）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { PGlite } = require('/workspace/fin-huang-cards-20261215/tmp-bizorg-pg/pg/node_modules/@electric-sql/pglite');
const dir = path.dirname(fileURLToPath(import.meta.url));
const applySql = fs.readFileSync(path.join(dir, 'apply.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(dir, 'rollback.sql'), 'utf8');
const live = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(dir, 'live-fns-snapshot.json'), 'utf8')).map((f) => [f.proname, f]));

const db = new PGlite();
let passed = 0;
const ok = (m) => { passed++; console.log('ok', m); };

await db.exec([
  'create role anon; create role authenticated; create role service_role;',
  "create table public.toolbox_accounts (id uuid primary key, username text not null default '', name text not null default '', team text not null default '', job_title text not null default '', status text not null default 'active');",
  'create table public.toolbox_sessions (token text primary key, user_id uuid, expires_at timestamptz);',
  "create table public.admin_points_staff (id serial primary key, name text not null default '', office text not null default '', status text not null default '在職', leader text not null default '', region text not null default '');",
  "create table public.fin_reports (id bigserial primary key, user_id uuid references public.toolbox_accounts(id) on delete set null, user_name text not null default '', full_name text not null, office text not null, issue_type text not null, payload jsonb not null default '{}'::jsonb, line_error text not null default '', line_recipients int not null default 0, created_at timestamptz not null default now(), status text not null default 'submitted', reject_reason text not null default '', rejected_at timestamptz, rejected_by text not null default '', review_note text not null default '', handled_at timestamptz, handled_by text not null default '');",
  "create table public.fin_report_files (id bigserial primary key, report_id bigint references public.fin_reports(id) on delete cascade, path text not null default '', name text not null default '', kind text not null default 'file', public_url text not null default '');",
  "create or replace function public.fin_report_can_view_all(p_uid uuid) returns boolean language sql as $$ select false $$;",
  "create or replace function public.fin_report_proxy_names(p_uid uuid) returns text[] language sql as $$ select '{}'::text[] $$;",
  "create or replace function public.fin_report_push_finance(p_msg text) returns json language sql as $$ select json_build_object('recipients', 1, 'error', '') $$;"
].join('\n'));

for (const n of ['admin_qa_user_id', 'fin_report_addr_norm', 'fin_report_addr_guarded', 'fin_report_group_key',
  'fin_report_leader_members', 'fin_report_area_of_region', 'fin_report_area_of_address', 'fin_report_area_of_office',
  'fin_report_case_area', 'fin_report_leader_areas', 'fin_report_in_scope', 'fin_report_can_touch',
  'fin_report_can_edit_rejected', 'fin_report_addr_row_json', 'fin_report_submit']) {
  await db.exec(live[n].def + ';');
}

const U1 = '00000000-0000-0000-0000-000000000011';
await db.exec("insert into public.toolbox_accounts (id, name, team, job_title, status) values ('" + U1 + "', '王小美', '桃一處', '業務', 'active');");
await db.exec("insert into public.toolbox_sessions values ('tok-u1', '" + U1 + "', now() + interval '1 day');");

const cmpOk = { comparedAt: '2026-12-19T00:00:00Z', allOk: true, fullyMatched: true, fields: {} };
async function submit(issueType, payload) {
  const data = { fullName: '王小美', office: '桃一處', issueType, payload: Object.assign({ companyCompare: cmpOk }, payload), files: [] };
  const r = await db.query("select public.fin_report_submit('tok-u1', $1::jsonb) j", [JSON.stringify(data)]);
  return r.rows[0].j;
}

const base1 = await submit('社宅包租金流相關(進件、解約或資料異動)', { address: '桃園市桃園區新埔三街88號', pkgItem: '新媒合' });
assert.equal(base1.ok, true);
const base2 = await submit('止付通知', { address: '桃園市桃園區新埔三街88號', stopCategory: '提前解約' });
assert.equal(base2.ok, false);
assert.equal(base2.code, 'ADDR_OPEN');
ok('0. 基準：舊版 fin_report_submit 會用 ADDR_OPEN 擋住同地址不同類別');

await db.exec(applySql);
await db.exec(applySql);
ok('1. apply.sql 可重複執行');

const r2 = await submit('止付通知', { address: '桃園市 桃園區 新埔三街 ８８ 號', stopCategory: '提前解約' });
assert.equal(r2.ok, true);
ok('2. 同地址待處理時補新增不同類別（止付通知）放行');

await db.query("update public.fin_reports set status = 'processing' where id = $1", [base1.id]);
await db.query("update public.fin_reports set status = 'rejected' where id = $1", [r2.id]);
const r3 = await submit('社宅租金及款項處理', { address: '桃園市桃園區新埔三街88號', payItem: '溢繳租金/重複付款退款申請', amount: '5000', reason: '多匯' });
assert.equal(r3.ok, true);
ok('3. 同地址有處理中／已退回案件時，補新增第三類別（租金及款項）放行');

const dup = await submit('社宅包租金流相關(進件、解約或資料異動)', { address: '桃園市桃園區新埔三街88號', pkgItem: '新媒合' });
assert.equal(dup.ok, false);
assert.equal(dup.code, 'ADDR_DUP_TYPE');
ok('4. 同地址＋同類別＋同細項未結案仍擋下（ADDR_DUP_TYPE）防重複誤送');

const diffSub = await submit('社宅包租金流相關(進件、解約或資料異動)', { address: '桃園市桃園區新埔三街88號', pkgItem: '續約' });
assert.equal(diffSub.ok, true);
ok('5. 同地址＋同類別但不同細項（續約）放行');

await db.query("update public.fin_reports set status = 'closed' where id = $1", [base1.id]);
const reopen = await submit('社宅包租金流相關(進件、解約或資料異動)', { address: '桃園市桃園區新埔三街88號', pkgItem: '新媒合' });
assert.equal(reopen.ok, true);
ok('6. 原案件已結案後，同地址同類別可重新開新件');

const o1 = await submit('商辦部', { address: '', officeItem: '影印費' });
const o2 = await submit('商辦部', { address: '', officeItem: '影印費' });
assert.equal(o1.ok, true);
assert.equal(o2.ok, true);
ok('7. 商辦部與無地址不受防呆影響');

await db.exec(rollbackSql);
await db.exec(rollbackSql);
const defNow = (await db.query("select pg_get_functiondef('public.fin_report_submit(text, jsonb)'::regprocedure) d")).rows[0].d;
assert.equal(defNow.trim(), live.fin_report_submit.def.trim());
const afterRb = await submit('金流明細表調閱申請', { address: '桃園市桃園區新埔三街88號' });
assert.equal(afterRb.ok, false);
assert.equal(afterRb.code, 'ADDR_OPEN');
ok('8. rollback（可重複）：逐字還原為套用前線上版本');

console.log('passed', passed);
