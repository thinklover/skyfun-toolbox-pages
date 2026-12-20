/* 2026-12-20 兩段式轉交（處長 → 轉管理員 → 管理員轉客服）本機 PGlite 測試；不連任何遠端服務、不真的發 LINE。
 * 執行：node /workspace/fin-huang-cards-20261215/pending-transfer-admin-then-cs-20261220/test-pglite.mjs
 * 可重跑（每次都用全新的記憶體資料庫）。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.PGLITE_PATH || '/workspace/fin-huang-cards-20261215/tmp-bizorg-pg/pg/node_modules/@electric-sql/pglite');

const applySql = fs.readFileSync(path.join(here, 'apply.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(here, 'rollback.sql'), 'utf8');
/* 線上現有的 list／set（12/17 版）＝舊目錄 rollback.sql 內的定義 */
const OLD_DIR = process.env.OLD_DIR || '/workspace/fin-huang-cards-20261215/pending-transfer-handover-notify-20261218';
const oldRb = fs.readFileSync(path.join(OLD_DIR, 'rollback.sql'), 'utf8');
const liveListSet = oldRb.slice(oldRb.indexOf('CREATE OR REPLACE FUNCTION public.escrow_handover_list'), oldRb.indexOf('alter table public.escrow_handover_checks drop constraint'));
assert.ok(liveListSet.includes('escrow_handover_set(') && !liveListSet.includes('transferred'), '舊 rollback 取出的線上 list／set 定義');

const U = (n) => '10000000-0000-0000-0000-00000000000' + n;
const db = new PGlite();
await db.exec(`
  create role anon;
  create role authenticated;
  create table public.toolbox_accounts (
    id uuid primary key, username text not null, name text not null default '',
    team text not null default '', job_title text not null default '', status text not null default 'active');
  create table public.line_bindings (user_id uuid primary key references public.toolbox_accounts(id), line_user_id text not null default '');
  create table public._mock_push (id serial primary key, kind text, target text, msg text);
  create table public._mock_cfg (k text primary key, v text);
  insert into public.toolbox_accounts (id, username, name, team, job_title) values
    ('${U(1)}', 'mgr1', '處長丁', '桃一處', '營業處經理'),
    ('${U(2)}', 'mgr2', '處長戊', '桃二處', '營業處經理'),
    ('${U(3)}', 'huang', '黃怡婷', '管理部', '管理師'),
    ('${U(4)}', 'jian', '簡為倢', '桃一處', '營業處經理'),
    ('${U(5)}', 'qiu', '邱奕棋', '管理部', '協理'),
    ('${U(6)}', 'cs1', '客服甲', '客服部', '客服專員'),
    ('${U(7)}', 'sls', '一般業務', '桃一處', '業務專員');
  insert into public.line_bindings values ('${U(3)}', 'U_HUANG'), ('${U(6)}', 'U_CS1');

  -- session stub
  create function public.admin_qa_user_id(p_token text) returns uuid language sql as $$
    select case p_token when 'tok_mgr' then '${U(1)}'::uuid when 'tok_mgr2' then '${U(2)}'::uuid
      when 'tok_huang' then '${U(3)}'::uuid when 'tok_jian' then '${U(4)}'::uuid when 'tok_qiu' then '${U(5)}'::uuid
      when 'tok_cs' then '${U(6)}'::uuid when 'tok_sls' then '${U(7)}'::uuid else null end;
  $$;
  -- 推播 stub：只記錄到 _mock_push，不發 LINE；回傳格式同線上 {recipients, error}
  create function public.admin_points_line_push(p_name text, p_msg text) returns json language plpgsql as $$
  declare v_n int;
  begin
    insert into public._mock_push (kind, target, msg) values ('admin', p_name, p_msg);
    if exists (select 1 from public._mock_cfg where k = 'line_unset') then
      return json_build_object('recipients', 0, 'error', 'LINE 尚未設定');
    end if;
    select count(*) into v_n from public.line_bindings b join public.toolbox_accounts a on a.id = b.user_id
     where trim(coalesce(nullif(a.name, ''), a.username)) = trim(p_name) and b.line_user_id <> '' and a.status = 'active';
    if v_n = 0 then return json_build_object('recipients', 0, 'error', '尚未綁定 LINE'); end if;
    return json_build_object('recipients', v_n, 'error', '');
  end $$;
  create function public.fin_report_push_accounts(p_uids uuid[], p_msg text) returns json language plpgsql as $$
  declare v_n int;
  begin
    insert into public._mock_push (kind, target, msg) values ('cs', array_to_string(p_uids, ','), p_msg);
    select count(*) into v_n from public.line_bindings b where b.user_id = any (p_uids) and b.line_user_id <> '';
    return json_build_object('recipients', v_n, 'error', case when v_n = 0 then '尚未綁定 LINE' else '' end);
  end $$;

  -- 線上現有：資料表（pending-escrow-handover＋300yi＋no-complaint）
  create table public.escrow_handover_checks (
    case_key text primary key check (char_length(case_key) between 1 and 300),
    manager text not null check (char_length(manager) between 1 and 40),
    c_group boolean not null default false, c_apply boolean not null default false, c_arrears boolean not null default false,
    c_confirm boolean not null default false, updated_by text not null default '', updated_at timestamptz not null default now());
  alter table public.escrow_handover_checks add column if not exists c_subsidy300 boolean not null default false;
  alter table public.escrow_handover_checks add column if not exists c_no_complaint boolean not null default false;
  alter table public.escrow_handover_checks enable row level security;
  revoke all on public.escrow_handover_checks from anon, authenticated;

  -- 線上現有 escrow_handover_scope（pending-t150-zone-access-20261217，已套用）
  CREATE OR REPLACE FUNCTION public.escrow_handover_scope(p_token text)
   RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
  AS $function$
  declare
    v_uid uuid := public.admin_qa_user_id(p_token);
    v_me text; v_title text; v_team text; v_all boolean;
  begin
    if v_uid is null then return null; end if;
    select trim(coalesce(nullif(a.name, ''), a.username)), trim(coalesce(a.job_title, '')), trim(coalesce(a.team, ''))
      into v_me, v_title, v_team from public.toolbox_accounts a where a.id = v_uid;
    if v_me is null then return null; end if;
    v_all := v_me in ('簡為倢', '邱奕棋', '黃怡婷', '陳柏勳') or v_team = '客服部';
    if not v_all and v_title not in ('營業處經理', '儲備處經理', '儲備營業處經理') then return null; end if;
    return jsonb_build_object('me', v_me, 'all', v_all);
  end;
  $function$;
  revoke all on function public.escrow_handover_scope(text) from public, anon, authenticated;
`);
/* 線上現有 list／set（12/17 版），權限同線上：grant anon, authenticated（PUBLIC 預設保留） */
await db.exec(liveListSet + `
  grant execute on function public.escrow_handover_list(text) to anon, authenticated;
  grant execute on function public.escrow_handover_set(text, text, text, text, boolean) to anon, authenticated;`);

async function snapshot() {
  /* ACL 項目排序後比較（revoke 再 grant 回來時順序會變，但權限相同） */
  const fns = (await db.query(`select p.oid::regprocedure::text as sig, pg_get_functiondef(p.oid) as def,
        coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), '') as acl
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'escrow_handover%' order by 1`)).rows;
  const cols = (await db.query(`select column_name, data_type, is_nullable, coalesce(column_default, '') as d from information_schema.columns
     where table_schema = 'public' and table_name = 'escrow_handover_checks' order by ordinal_position`)).rows;
  const cons = (await db.query(`select conname, pg_get_constraintdef(oid) as def from pg_constraint
     where conrelid = 'public.escrow_handover_checks'::regclass order by 1`)).rows;
  return JSON.stringify({ fns, cols, cons });
}
const live = await snapshot();
const liveFnNames = (await db.query(`select proname from pg_proc where proname like 'escrow_handover%' order by 1`)).rows.map((r) => r.proname);
assert.deepEqual(liveFnNames, ['escrow_handover_list', 'escrow_handover_scope', 'escrow_handover_set']);

let passed = 0;
const ok = (name) => { passed++; console.log('✔ ' + name); };
const q1 = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const rpc = async (sql, params = []) => (await q1('select ' + sql + ' as res', params)).res;
const list = (tok) => rpc('public.escrow_handover_list($1)', [tok]);
const set = (tok, key, mgr, field, v) => rpc('public.escrow_handover_set($1, $2, $3, $4, $5)', [tok, key, mgr, field, v]);
const toAdmin = (tok, cases, test = false) => rpc('public.escrow_handover_transfer_admin($1, $2::jsonb, $3)', [tok, JSON.stringify(cases), test]);
const toCs = (tok, cases, test = false) => rpc('public.escrow_handover_transfer_cs($1, $2::jsonb, $3)', [tok, JSON.stringify(cases), test]);
const pushes = async (kind) => (await db.query('select * from public._mock_push' + (kind ? ' where kind = $1' : '') + ' order by id', kind ? [kind] : [])).rows;
const row = (key) => q1('select * from public.escrow_handover_checks where case_key = $1', [key]);
const INNER = ['group', 'apply', 'arrears', 'subsidy300', 'noComplaint'];
function assertNoAddress(msg, addrs) {
  assert.doesNotMatch(msg, /案件：/, '轉管理員通知不可有「案件：」清單');
  assert.doesNotMatch(msg, /^\d+\. /m, '轉管理員通知不可有編號地址');
  assert.doesNotMatch(msg, /…等共/, '轉管理員通知不可有「…等共 N 件」');
  assert.doesNotMatch(msg, /[市縣][^\n]*[區鄉鎮市][^\n]*[路街道巷號]/, '轉管理員通知不可有地址樣式文字');
  for (const a of addrs) assert.equal(msg.includes(a), false, '轉管理員通知不可含：' + a);
  assert.equal(msg.split('\n').length, 3, '只有標題、件數、轉交人 3 行');
}
async function fill(tok, key, mgr, fields = INNER) { for (const f of fields) assert.equal((await set(tok, key, mgr, f, true)).ok, true, key + ' ' + f); }

/* 0. 套用：在線上狀態（沒有 12/18 欄位）直接套，且可重複執行 */
{
  const c = (await db.query(`select count(*)::int as n from information_schema.columns where table_name = 'escrow_handover_checks' and column_name in ('note', 'transferred_to_cs_at')`)).rows[0].n;
  assert.equal(c, 0, '線上狀態沒有 12/18 欄位');
  await db.exec(applySql);
  await db.exec(applySql);
  const cols = (await db.query(`select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'escrow_handover_checks'`)).rows;
  const by = Object.fromEntries(cols.map((x) => [x.column_name, x]));
  for (const k of ['note', 'transferred_to_cs_at', 'transferred_to_cs_by', 'transferred_to_cs_by_name', 'cs_notify_status', 'cs_notify_error',
    'transferred_to_admin_at', 'transferred_to_admin_by', 'transferred_to_admin_by_name', 'admin_notify_status', 'admin_notify_error']) assert.ok(by[k], k);
  assert.equal(by.transferred_to_admin_at.data_type, 'timestamp with time zone');
  assert.equal(by.transferred_to_admin_by.data_type, 'uuid');
  assert.equal(by.transferred_to_admin_by_name.is_nullable, 'NO');
  assert.equal(by.admin_notify_error.is_nullable, 'NO');
  const fk = await q1(`select confdeltype from pg_constraint where conrelid = 'public.escrow_handover_checks'::regclass and contype = 'f'
     and conkey = array[(select attnum from pg_attribute where attrelid = 'public.escrow_handover_checks'::regclass and attname = 'transferred_to_admin_by')]::smallint[]`);
  assert.equal(fk.confdeltype, 'n', 'on delete set null');
  await assert.rejects(db.query(`insert into public.escrow_handover_checks (case_key, manager, admin_notify_status) values ('bad', '處長丁', 'oops')`), /admin_notify_status_check/);
  const acl = await q1(`select proacl::text as a from pg_proc where proname = 'escrow_handover_transfer_admin'`);
  assert.match(acl.a, /anon=X/);
  assert.match(acl.a, /authenticated=X/);
  assert.doesNotMatch(acl.a, /(^|[{,])=X/, 'PUBLIC 不可執行');
  const helper = await q1(`select proacl::text as a from pg_proc where proname = 'escrow_handover_is_admin'`);
  assert.doesNotMatch(helper.a, /anon=X|authenticated=X|(^|[{,])=X/, '內部函式不開放');
  ok('0. apply.sql 可直接套在線上狀態、重跑兩次；新欄位型別／FK／CHECK／權限正確');
}

/* 準備資料：k1、k2、k3 處長丁（k3 只勾 4 項）；m1 處長戊 */
await fill('tok_mgr', 'k1', '處長丁');
await fill('tok_mgr', 'k2', '處長丁');
await fill('tok_mgr', 'k3', '處長丁', ['group', 'apply', 'arrears', 'subsidy300']);
await fill('tok_mgr2', 'm1', '處長戊');
for (let i = 1; i <= 6; i++) await fill('tok_mgr', 'b' + i, '處長丁');

/* g. list：新欄位與 isAdmin */
{
  const l = await list('tok_mgr');
  assert.equal(l.ok, true);
  assert.equal(l.isAdmin, false);
  const it = l.items.find((x) => x.caseKey === 'k1');
  for (const k of ['note', 'transferredToAdminAt', 'transferredToAdminBy', 'transferredToAdminByName', 'adminNotifyStatus', 'adminNotifyError',
    'transferredToCsAt', 'transferredToCsBy', 'transferredToCsByName', 'csNotifyStatus', 'csNotifyError']) assert.ok(Object.prototype.hasOwnProperty.call(it, k), k);
  assert.equal(it.transferredToAdminAt, null);
  assert.equal(it.adminNotifyError, '');
  assert.equal(l.items.some((x) => x.caseKey === 'm1'), false, '處長只看自己名下');
  assert.equal((await list('tok_huang')).isAdmin, true);
  assert.equal((await list('tok_jian')).isAdmin, true);
  assert.equal((await list('tok_qiu')).isAdmin, false);
  assert.equal((await list('tok_cs')).isAdmin, false);
  assert.equal((await list('tok_sls')).ok, false, '沒有頁面權限');
  const s = await set('tok_mgr', 'k1', '處長丁', 'confirm', false);
  assert.ok(Object.prototype.hasOwnProperty.call(s.item, 'transferredToAdminAt') && Object.prototype.hasOwnProperty.call(s.item, 'adminNotifyStatus'));
  const n = await rpc('public.escrow_handover_set_note($1, $2, $3, $4)', ['tok_mgr', 'k1', '處長丁', '  此案件有代理人 ']);
  assert.equal(n.ok, true);
  assert.equal(n.item.note, '此案件有代理人');
  assert.ok(Object.prototype.hasOwnProperty.call(n.item, 'transferredToAdminByName'));
  ok('g. list 回傳新欄位與 isAdmin（黃怡婷／簡為倢 true；處長／邱奕棋／客服 false）；set／set_note 也帶新欄位');
}

/* a. 處長轉管理員 */
{
  let r = await toAdmin('tok_mgr', [{ caseKey: 'k3', address: '桃園市中壢區中正路100號' }]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.rejected, [{ caseKey: 'k3', reason: '尚未全數完成' }]);
  r = await toAdmin('tok_mgr', [{ caseKey: 'k1', address: 'A' }, { caseKey: 'm1', address: 'B' }]);
  assert.equal(r.ok, false, '含非自己名下 → 整批拒絕');
  assert.deepEqual(r.rejected, [{ caseKey: 'm1', reason: '沒有權限' }]);
  assert.equal((await row('k1')).transferred_to_admin_at, null, '整批拒絕不寫入');
  r = await toAdmin('tok_mgr', [{ caseKey: 'nope', address: 'X' }]);
  assert.deepEqual(r.rejected, [{ caseKey: 'nope', reason: '尚未全數完成' }]);
  assert.equal((await toAdmin('tok_sls', [{ caseKey: 'k1' }])).ok, false, '沒有頁面權限');
  assert.equal((await toAdmin('tok_mgr', [])).error, '請至少選擇一件案件');
  assert.equal((await pushes()).length, 0, '被拒時不發通知');

  r = await toAdmin('tok_mgr', [{ caseKey: 'k1', address: '桃園市桃園區大興西路二段55號4樓之3' }, { caseKey: 'k2', address: '桃園市桃園區大興西路二段55號5樓' }, 'k1']);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.count, 2, 'caseKey 去重');
  assert.equal(r.notifyStatus, 'sent');
  assert.equal(r.recipients, 1);
  assert.equal(r.testMode, false);
  assert.equal(r.items.length, 2);
  assert.ok(r.items.every((x) => x.transferredToAdminAt && x.transferredToAdminByName === '處長丁' && x.adminNotifyStatus === 'sent' && x.transferredToCsAt === null));
  const k1 = await row('k1');
  assert.ok(k1.transferred_to_admin_at);
  assert.equal(k1.transferred_to_admin_by, U(1));
  assert.equal(k1.transferred_to_admin_by_name, '處長丁');
  assert.equal(k1.admin_notify_status, 'sent');
  assert.equal(k1.admin_notify_error, '');
  assert.equal(k1.transferred_to_cs_at, null);
  const p = await pushes();
  assert.equal(p.length, 1, '合併 1 則');
  assert.equal(p[0].kind, 'admin');
  assert.equal(p[0].target, '黃怡婷');
  /* 2026-12-20 為倢：傳給管理員不用列地址 → 只有標題、件數、轉交人 */
  assert.equal(p[0].msg, '【星鴻工具箱｜代管案件移轉通知】\n有 2 件代管案件已轉交管理員，請至工具箱「處長代管案件移轉」確認後轉給客服。\n轉交人：處長丁');
  assertNoAddress(p[0].msg, ['桃園市桃園區大興西路二段55號4樓之3', '桃園市桃園區大興西路二段55號5樓', 'k1', 'k2']);
  assert.equal(r.messagePreview, p[0].msg);
  ok('a. 處長轉管理員：5 項未全勾／非自己名下／查無紀錄整批拒絕；成功寫入 transferred_to_admin_*，合併 1 則 LINE 給黃怡婷（不列地址）');
}

/* b. 重複轉管理員被拒 */
{
  const r = await toAdmin('tok_mgr', [{ caseKey: 'k1', address: 'A' }]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.rejected, [{ caseKey: 'k1', reason: '已轉管理員' }]);
  assert.equal((await pushes()).length, 1);
  ok('b. 重複轉管理員被拒（reason 已轉管理員），不再發通知');
}

/* c. 非管理員呼叫 transfer_cs 被拒 */
{
  for (const tok of ['tok_mgr', 'tok_mgr2', 'tok_qiu', 'tok_cs', 'tok_sls', 'bad']) {
    const r = await toCs(tok, [{ caseKey: 'k1', address: 'A' }]);
    assert.equal(r.ok, false, tok);
    assert.equal(r.error, '只有管理員可以轉客服', tok);
  }
  assert.equal((await row('k1')).transferred_to_cs_at, null);
  assert.equal((await pushes('cs')).length, 0);
  ok('c. 非管理員（處長丁、處長戊、邱奕棋、客服部、一般業務、無效 token）呼叫 transfer_cs 一律「只有管理員可以轉客服」');
}

/* d. 尚未轉管理員的案件，管理員轉客服被拒 */
{
  let r = await toCs('tok_huang', [{ caseKey: 'm1', address: 'B' }]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.rejected, [{ caseKey: 'm1', reason: '尚未轉管理員' }]);
  r = await toCs('tok_huang', [{ caseKey: 'k1' }, { caseKey: 'm1' }]);
  assert.equal(r.ok, false, '混一筆未轉管理員 → 整批拒絕');
  assert.equal((await row('k1')).transferred_to_cs_at, null);
  r = await toCs('tok_huang', [{ caseKey: 'ghost' }]);
  assert.deepEqual(r.rejected, [{ caseKey: 'ghost', reason: '尚未轉管理員' }]);
  /* 已轉管理員後被取消勾選 → 5 項不再全勾 → 拒絕 */
  await set('tok_mgr', 'k2', '處長丁', 'arrears', false);
  r = await toCs('tok_huang', [{ caseKey: 'k2' }]);
  assert.deepEqual(r.rejected, [{ caseKey: 'k2', reason: '尚未全數完成' }]);
  await set('tok_mgr', 'k2', '處長丁', 'arrears', true);
  assert.equal((await pushes('cs')).length, 0);
  ok('d. 尚未轉管理員（或查無紀錄、5 項不再全勾）的案件，管理員轉客服被整批拒絕');
}

/* e. 黃怡婷／簡為倢 轉客服 */
{
  let r = await toCs('tok_huang', [{ caseKey: 'k1', address: '桃園市桃園區大興西路二段55號4樓之3' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.count, 1);
  assert.equal(r.notifyStatus, 'sent');
  assert.equal(r.recipients, 1);
  const k1 = await row('k1');
  assert.ok(k1.transferred_to_cs_at);
  assert.equal(k1.transferred_to_cs_by, U(3));
  assert.equal(k1.transferred_to_cs_by_name, '黃怡婷');
  assert.equal(k1.cs_notify_status, 'sent');
  assert.ok(k1.transferred_to_admin_at, '轉管理員紀錄保留');
  assert.equal(k1.transferred_to_admin_by_name, '處長丁');
  const cs = await pushes('cs');
  assert.equal(cs.length, 1);
  assert.equal(cs[0].target, U(6), '客服部啟用帳號');
  assert.match(cs[0].msg, /有 1 件代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。\n移轉人：黃怡婷\n案件：\n1\. 桃園市桃園區大興西路二段55號4樓之3/);
  /* 重複轉客服被拒 */
  r = await toCs('tok_huang', [{ caseKey: 'k1' }]);
  assert.deepEqual(r.rejected, [{ caseKey: 'k1', reason: '已轉客服' }]);
  r = await toAdmin('tok_mgr', [{ caseKey: 'k1' }]);
  assert.deepEqual(r.rejected, [{ caseKey: 'k1', reason: '已轉客服' }], '已轉客服也不能再轉管理員');
  /* 簡為倢：不是自己名下（處長丁的 k2）也能轉 */
  r = await toCs('tok_jian', [{ caseKey: 'k2', address: 'K2' }]);
  assert.equal(r.ok, true);
  assert.equal((await row('k2')).transferred_to_cs_by_name, '簡為倢');
  assert.equal((await pushes('cs')).length, 2);
  /* 批次 6 筆：先轉管理員、再轉客服，各合併 1 則；超過 5 筆寫「…等共 N 件」 */
  const six = [1, 2, 3, 4, 5, 6].map((i) => ({ caseKey: 'b' + i, address: '地址' + i }));
  r = await toAdmin('tok_mgr', six);
  assert.equal(r.ok, true);
  assert.equal(r.messagePreview, '【星鴻工具箱｜代管案件移轉通知】\n有 6 件代管案件已轉交管理員，請至工具箱「處長代管案件移轉」確認後轉給客服。\n轉交人：處長丁');
  assertNoAddress(r.messagePreview, six.map((x) => x.address).concat(six.map((x) => x.caseKey)));
  assert.equal((await pushes('admin')).at(-1).msg, r.messagePreview, '實際送給黃怡婷的批次通知也不含地址');
  const adminMsgs = (await pushes('admin')).map((x) => x.msg);
  r = await toCs('tok_huang', six);
  assert.equal(r.ok, true);
  assert.equal(r.count, 6);
  assert.match(r.messagePreview, /\n案件：\n1\. 地址1\n2\. 地址2\n3\. 地址3\n4\. 地址4\n5\. 地址5\n…等共 6 件$/, '轉客服通知維持列地址');
  assert.ok(adminMsgs.every((m) => !/案件：|地址|\d+\. /.test(m)), '所有轉管理員通知都不含地址清單');
  assert.equal((await pushes('admin')).length, 2);
  assert.equal((await pushes('cs')).length, 3);
  ok('e. 黃怡婷／簡為倢 可轉已轉管理員的案件（不限自己名下），寫入 transferred_to_cs_*、客服通知 1 則（列地址）；重複轉客服被拒；批次 6 筆轉管理員通知不含任何地址、轉客服通知列前 5 筆「…等共 N 件」');
}

/* f. p_test = true 不呼叫推播；LINE 狀態對應 */
{
  await fill('tok_mgr', 't1', '處長丁');
  await fill('tok_mgr', 't2', '處長丁');
  const before = (await pushes()).length;
  let r = await toAdmin('tok_mgr', [{ caseKey: 't1', address: 'T1' }], true);
  assert.equal(r.ok, true);
  assert.equal(r.notifyStatus, 'test_mode');
  assert.equal(r.testMode, true);
  assert.equal(r.recipients, 0);
  assert.equal((await row('t1')).admin_notify_status, 'test_mode');
  r = await toCs('tok_huang', [{ caseKey: 't1', address: 'T1' }], true);
  assert.equal(r.ok, true);
  assert.equal(r.notifyStatus, 'test_mode');
  assert.equal((await row('t1')).cs_notify_status, 'test_mode');
  assert.equal((await pushes()).length, before, 'p_test 不呼叫 admin_points_line_push／fin_report_push_accounts');
  /* 黃怡婷沒綁 LINE → not_bound；LINE 未設定 → failed */
  await db.exec(`delete from public.line_bindings where user_id = '${U(3)}'`);
  r = await toAdmin('tok_mgr', [{ caseKey: 't2', address: 'T2' }]);
  assert.equal(r.ok, true);
  assert.equal(r.notifyStatus, 'not_bound');
  assert.equal(r.notifyError, '管理員尚未綁定 LINE');
  assert.equal((await row('t2')).admin_notify_status, 'not_bound');
  await fill('tok_mgr', 't3', '處長丁');
  await db.exec(`insert into public._mock_cfg values ('line_unset', '1')`);
  r = await toAdmin('tok_mgr', [{ caseKey: 't3' }]);
  assert.equal(r.notifyStatus, 'failed');
  assert.equal(r.notifyError, 'LINE 尚未設定');
  assert.equal((await row('t3')).admin_notify_error, 'LINE 尚未設定');
  /* 推播函式本身出錯 → failed，但轉交仍完成 */
  await db.exec(`create or replace function public.admin_points_line_push(p_name text, p_msg text) returns json language plpgsql as $$ begin raise exception 'boom'; end $$;`);
  await fill('tok_mgr', 't4', '處長丁');
  r = await toAdmin('tok_mgr', [{ caseKey: 't4' }]);
  assert.equal(r.ok, true);
  assert.equal(r.notifyStatus, 'failed');
  assert.match(r.notifyError, /boom/);
  assert.ok((await row('t4')).transferred_to_admin_at);
  ok('f. p_test = true 時兩段都不呼叫推播（test_mode）；未綁定 → not_bound、LINE 未設定／例外 → failed');
}

/* 處長邱奕棋（全區、非管理員）可以轉管理員別人的案件（全區權限），但不能轉客服 */
{
  await fill('tok_mgr2', 'm2', '處長戊');
  const r = await toAdmin('tok_qiu', [{ caseKey: 'm2' }], true);
  assert.equal(r.ok, true);
  assert.equal((await row('m2')).transferred_to_admin_by_name, '邱奕棋');
  assert.equal((await toCs('tok_qiu', [{ caseKey: 'm2' }], true)).ok, false);
  ok('全區權限（邱奕棋）可轉管理員，但不能轉客服');
}

/* h. rollback：回到線上狀態；可重複執行；之後再 apply 也可以 */
{
  await db.exec(rollbackSql);
  await db.exec(rollbackSql);
  assert.equal(await snapshot(), live, '函式定義／權限、欄位、CHECK 與線上狀態完全相同');
  const names = (await db.query(`select proname from pg_proc where proname like 'escrow_handover%' order by 1`)).rows.map((r) => r.proname);
  assert.deepEqual(names, ['escrow_handover_list', 'escrow_handover_scope', 'escrow_handover_set']);
  const l = await list('tok_mgr');
  assert.equal(l.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(l, 'isAdmin'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(l.items[0], 'transferredToCsAt'), false);
  assert.equal(l.items.find((x) => x.caseKey === 'k1').group, true, '勾選資料保留');
  await db.exec(applySql);
  assert.equal((await list('tok_huang')).isAdmin, true);
  await db.exec(rollbackSql);
  assert.equal(await snapshot(), live);
  ok('h. rollback.sql（重跑兩次）後函式、權限、欄位、CHECK 與線上狀態一致；勾選資料保留；可再 apply／rollback');
}

/* i. 若資料庫已先套過 12/18（舊目錄 apply.sql），新版仍可直接套上，轉客服改為需先轉管理員；rollback 一樣回到線上狀態 */
{
  const oldApply = fs.readFileSync(path.join(OLD_DIR, 'apply.sql'), 'utf8');
  await db.exec(oldApply);
  await db.exec(`update public.escrow_handover_checks set note = '保留的備註' where case_key = 'k3'`);
  await db.exec(applySql);
  assert.equal((await row('k3')).note, '保留的備註', '12/18 欄位資料保留');
  const r = await toCs('tok_huang', [{ caseKey: 'm1' }], true);
  assert.deepEqual(r.rejected, [{ caseKey: 'm1', reason: '尚未轉管理員' }]);
  assert.equal((await toCs('tok_mgr2', [{ caseKey: 'm1' }], true)).error, '只有管理員可以轉客服', '舊版處長可轉，新版不行');
  await db.exec(rollbackSql);
  assert.equal(await snapshot(), live);
  ok('i. 已套 12/18 的資料庫也能直接套新版（資料保留、轉客服改兩段式），rollback 後回到線上狀態');
}

console.log(`\n全部通過：${passed} 項`);
await db.close();
