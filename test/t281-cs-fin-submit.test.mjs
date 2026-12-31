/* T-281（為倢 2026-12-31 13:28；14:08 更正陳思蓓維持排除）：客服部個人名單可在財會專區新增、送出，並查看／修改自己的案件。
 * node --test test/t281-cs-fin-submit.test.mjs
 * DOM 測試需要 jsdom（JSDOM_PATH 或可 require 的 jsdom）；沒有就略過。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(path.join(WT, f), 'utf8');
const AUTH = read('js/toolbox-auth.js');
const INDEX = read('index.html');
const FIN = read('js/fin-report.js');
const FIN_WIZ = read('js/fin-wizard.js');
const FIN_RO = read('js/fin-cs-readonly.js');
const FIN_SUB = read('js/fin-cs-submit.js');
const MERGE = read('js/fin-addr-merge.js');

let JSDOM = null;
for (const p of [process.env.JSDOM_PATH, 'jsdom', '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom']) {
  if (!p) continue;
  try { ({ JSDOM } = require(p)); break; } catch (_) { JSDOM = null; }
}
const NO_DOM = !JSDOM && '缺少 jsdom';

const SLICE_START = AUTH.indexOf('  /** 全區開通：');
const SLICE_END = AUTH.indexOf('  function applySupabaseSession(');
const GUARD_START = AUTH.indexOf('  /** T-256：財會唯讀使用者只能呼叫唯讀 RPC');
const GUARD_END = AUTH.indexOf('  async function rpc(name, args) {');
assert.ok(SLICE_START > 0 && SLICE_END > SLICE_START, '找得到權限函式區段');
assert.ok(GUARD_START > 0 && GUARD_END > GUARD_START, '找得到唯讀 RPC 攔截區段');
const FNS = ['canEnterFinanceZone', 'isFinanceCsReadonly', 'isFinanceZoneDenied', 'syncAdminZoneEntry', 'assertFinCsReadonlyRpc',
  'isFinanceCsSubmitCandidate', 'isFinanceCsSubmitEnabled', 'finCsZoneView', 'finCsSubmitTab', 'setFinCsSubmitTab',
  'isFinCsSubmitMissing', 'applyFinCsSubmitStatus', 'resetFinCsSubmitRt'];
const factory = new Function('window', 'document',
  'let session = null;\nconst $ = (id) => document.getElementById(id);\n' +
  AUTH.slice(GUARD_START, GUARD_END) + AUTH.slice(SLICE_START, SLICE_END) +
  '\nreturn { setSession(s) { session = s; }, getSession() { return session; }, ' + FNS.join(', ') + ' };');
const NODOM = { getElementById() { return null; }, querySelectorAll() { return []; }, documentElement: { classList: { toggle() {}, contains() { return false; } } } };
const sessionOf = (u) => (u ? { user: Object.assign({ id: 'U-' + u.name }, u), supabaseUser: u, supabaseToken: 'tok-' + u.name } : null);
function asUser(user, win, docu) {
  const f = factory(win || {}, docu || NODOM);
  f.setSession(sessionOf(user));
  return f;
}

const TANG = { name: '唐郁琳', team: '客服部', jobTitle: '' };
const LU = { name: '呂佩臻', team: '客服部', jobTitle: '' };
const SIBEI = { name: '陳思蓓', team: '客服部', jobTitle: '' };
const PINZHEN = { name: '陳品蓁', team: '客滿部', jobTitle: '專員' };
const LAI = { name: '賴言甫', team: '客服部', jobTitle: '副理' };
const NEWCS = { name: '王新客', team: '客服部', jobTitle: '客服專員' };
const CS_NAMES = ['呂佩臻', '唐郁琳', '游舒涵', '蔡佳穎', '陳怡均', '李曉晶'];
const SUBMIT_OK = ['fin_report_cs_submit_status', 'fin_report_cs_mine', 'fin_report_submit', 'fin_report_prepare_upload',
  'fin_report_get_for_edit', 'fin_report_resubmit_edit', 'fin_report_history_list'];
const SUBMIT_BLOCK = ['fin_report_mine', 'fin_report_list_for_finance', 'fin_report_pause_stop', 'fin_report_delete_own',
  'fin_report_finance_reject', 'fin_report_finance_set_status', 'fin_report_bo_list', 'fin_report_lookup_rejected',
  'fin_report_address_search', 'fin_report_admin_delete'];

function enable(f, extra) {
  f.applyFinCsSubmitStatus(Object.assign({ ok: true, enabled: true, submitter: true, zoneView: true }, extra || {}), null);
}

test('名單：6 人是送件候選人；賴言甫、陳思蓓、陳品蓁、未來新客服、同名但不在客服部都不是', () => {
  for (const name of CS_NAMES) {
    const f = asUser({ name, team: '客服部' });
    assert.equal(f.isFinanceCsSubmitCandidate(), true, name);
  }
  assert.equal(asUser(LAI).isFinanceCsSubmitCandidate(), false, '賴言甫維持原畫面');
  assert.equal(asUser(SIBEI).isFinanceCsSubmitCandidate(), false, '陳思蓓維持排除');
  assert.equal(asUser(PINZHEN).isFinanceCsSubmitCandidate(), false);
  assert.equal(asUser(NEWCS).isFinanceCsSubmitCandidate(), false, '不自動開放未來加入客服部的人');
  assert.equal(asUser({ name: '唐郁琳', team: '北一處' }).isFinanceCsSubmitCandidate(), false);
  assert.match(AUTH, /const FIN_CS_SUBMIT_NAMES = new Set\(\['呂佩臻', '唐郁琳', '游舒涵', '蔡佳穎', '陳怡均', '李曉晶'\]\);/);
});

test('SQL 尚未啟用：6 人仍唯讀；陳思蓓、陳品蓁仍不能進；只能查 status（候選人）', () => {
  for (const u of [TANG, LU]) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone(), true, u.name);
    assert.equal(f.isFinanceCsReadonly(), true, u.name);
    assert.equal(f.isFinanceCsSubmitEnabled(), false, u.name);
    assert.doesNotThrow(() => f.assertFinCsReadonlyRpc('fin_report_cs_readonly'));
    assert.doesNotThrow(() => f.assertFinCsReadonlyRpc('fin_report_cs_submit_status'));
    for (const n of SUBMIT_OK.filter((x) => x !== 'fin_report_cs_submit_status').concat(SUBMIT_BLOCK)) {
      assert.throws(() => f.assertFinCsReadonlyRpc(n), (e) => e.code === 'FIN_CS_READONLY', u.name + ' ' + n);
    }
  }
  for (const u of [SIBEI, PINZHEN]) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone(), false, u.name);
    assert.equal(f.isFinanceZoneDenied(), true, u.name);
    assert.throws(() => f.assertFinCsReadonlyRpc('fin_report_cs_readonly'), (e) => e.code === 'FIN_ZONE_DENIED', u.name);
    assert.throws(() => f.assertFinCsReadonlyRpc('fin_report_submit'), (e) => e.code === 'FIN_ZONE_DENIED', u.name);
    assert.throws(() => f.assertFinCsReadonlyRpc('fin_report_cs_submit_status'), (e) => e.code === 'FIN_ZONE_DENIED', u.name);
  }
  assert.equal(asUser(LAI).isFinanceCsReadonly(), false);
  assert.doesNotThrow(() => asUser(LAI).assertFinCsReadonlyRpc('fin_report_mine'));
});

test('啟用後：白名單放行；後台／刪除／止付／mine 仍擋；陳思蓓、陳品蓁仍不能進', () => {
  const tang = asUser(TANG);
  enable(tang);
  assert.equal(tang.isFinanceCsSubmitEnabled(), true);
  assert.equal(tang.isFinanceCsReadonly(), true, '負責區域查看仍走唯讀身分');
  assert.equal(tang.finCsZoneView(), true);
  assert.equal(tang.finCsSubmitTab(), 'zone');
  for (const n of SUBMIT_OK.concat(['fin_report_cs_readonly', 'fin_report_cs_readonly_detail'])) {
    assert.doesNotThrow(() => tang.assertFinCsReadonlyRpc(n), n);
  }
  for (const n of SUBMIT_BLOCK) {
    assert.throws(() => tang.assertFinCsReadonlyRpc(n), (e) => e.code === 'FIN_CS_READONLY', n);
  }
  tang.setFinCsSubmitTab('mine');
  assert.equal(tang.finCsSubmitTab(), 'mine');

  for (const u of [SIBEI, PINZHEN]) {
    const f = asUser(u);
    enable(f, { zoneView: false });
    assert.equal(f.canEnterFinanceZone(), false, u.name + ' 即使誤套狀態仍不能進');
    assert.equal(f.isFinanceZoneDenied(), true, u.name);
    assert.equal(f.isFinanceCsSubmitEnabled(), false, u.name);
    assert.throws(() => f.assertFinCsReadonlyRpc('fin_report_submit'), (e) => e.code === 'FIN_ZONE_DENIED', u.name);
    assert.throws(() => f.assertFinCsReadonlyRpc('fin_report_cs_readonly'), (e) => e.code === 'FIN_ZONE_DENIED', u.name);
  }
});

test('status 回傳失敗或函式不存在：視為尚未啟用', () => {
  const f = asUser(TANG);
  const missing = new Error('Could not find the function public.fin_report_cs_submit_status(p_token) in the schema cache');
  missing.code = 'PGRST202';
  f.applyFinCsSubmitStatus(null, missing);
  assert.equal(f.isFinanceCsSubmitEnabled(), false);
  assert.equal(f.isFinCsSubmitMissing(), true);
  f.applyFinCsSubmitStatus({ ok: true, enabled: true, submitter: false, zoneView: true }, null);
  assert.equal(f.isFinanceCsSubmitEnabled(), false, '不在名單不啟用');
});

test('換人會清掉啟用狀態', () => {
  const f = asUser(TANG);
  enable(f);
  assert.equal(f.isFinanceCsSubmitEnabled(), true);
  f.setSession(sessionOf(LU));
  assert.equal(f.isFinanceCsSubmitEnabled(), false, '換人後要重新查 status');
  f.setSession(null);
  assert.equal(f.isFinanceCsSubmitCandidate(), false);
});

function finDom(user, rpcImpl, opt) {
  opt = opt || {};
  const frag = INDEX.slice(INDEX.indexOf('<div id="page-finance"'), INDEX.indexOf('<div id="page-fin-report"'));
  const dom = new JSDOM('<!doctype html><html><body>' + frag + '</body></html>', { url: 'https://toolbox.test/?page=finance', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const errors = [];
  w.addEventListener('error', (e) => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  const calls = [];
  const fetches = [];
  const f = asUser(user, w, w.document);
  const auth = {
    getToken: () => (f.getSession() ? f.getSession().supabaseToken : ''),
    getUser: () => (f.getSession() ? f.getSession().user : null),
    rpc: async (name, args) => {
      f.assertFinCsReadonlyRpc(name);
      calls.push([name, args]);
      return rpcImpl(name, args, f);
    }
  };
  FNS.forEach((n) => { if (typeof f[n] === 'function' && !auth[n]) auth[n] = f[n]; });
  w.skyfunAuth = auth;
  w.showPage = () => {};
  w.alert = () => {};
  w.confirm = () => false;
  w.fetch = async (url, opts) => {
    fetches.push([String(url), opts && opts.body ? JSON.parse(opts.body) : null]);
    if (opt.fetchImpl) return opt.fetchImpl(url, opts);
    return { ok: true, status: 200, json: async () => ({ ok: false, error: 'mock' }) };
  };
  w.eval(MERGE);
  w.eval(FIN);
  w.eval(FIN_WIZ);
  w.eval(FIN_RO);
  w.eval(FIN_SUB);
  const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const login = (u) => {
    f.setSession(sessionOf(u));
    f.syncAdminZoneEntry();
  };
  const page = w.document.getElementById('page-finance');
  if (page) page.classList.remove('hidden');
  f.syncAdminZoneEntry();
  return { w, d: w.document, calls, fetches, errors, tick, f, login, root: () => w.document.getElementById('fin-cs-readonly-root'), bar: () => w.document.getElementById('fin-cs-submit-bar') };
}
const realErrors = (t) => t.errors.filter((e) => !/HTMLCanvasElement|scrollIntoView|not implemented/i.test(String(e && e.message || e)));

const missingStatus = (name) => {
  if (name === 'fin_report_cs_submit_status') {
    const e = new Error('Could not find the function public.fin_report_cs_submit_status(p_token) in the schema cache');
    e.code = 'PGRST202';
    throw e;
  }
  if (name === 'fin_report_cs_readonly') return { ok: true, configured: true, offices: ['北一處'], areas: [], rows: [{ id: 3, office: '北一處', status: 'submitted', address: '區域案件' }] };
  return { ok: true, rows: [] };
};

test('SQL 尚未套用：維持原唯讀畫面並提示尚未啟用；不呼叫送件 RPC', { skip: NO_DOM }, async () => {
  const t = finDom(TANG, missingStatus);
  t.w.FinReport.onShow();
  await t.tick(80);
  assert.ok(t.calls.some((c) => c[0] === 'fin_report_cs_submit_status'));
  assert.ok(t.calls.some((c) => c[0] === 'fin_report_cs_readonly'));
  assert.ok(t.calls.every((c) => c[0] === 'fin_report_cs_submit_status' || c[0] === 'fin_report_cs_readonly' || c[0] === 'fin_report_cs_readonly_detail'));
  assert.match(t.bar().textContent, /尚未啟用/);
  assert.match(t.root().textContent, /財會專區（唯讀）/);
  assert.match(t.root().textContent, /此帳號只能查看負責區域的財會案件，不能送件、補件、編輯、刪除或上傳附件/);
  const disabledHits = (t.d.getElementById('page-finance').textContent.match(/客服送件功能尚未啟用/g) || []).length;
  assert.equal(disabledHits, 1, '尚未啟用提示只出現一次');
  assert.match(t.root().textContent, /區域案件|尚未設定負責區域|負責區域/);
  assert.equal(t.w.FinReport.isCsReadonly(), true);
  await assert.rejects(() => t.w.skyfunAuth.rpc('fin_report_submit', {}), (e) => e.code === 'FIN_CS_READONLY');
  assert.deepEqual(realErrors(t), []);
});

test('啟用後可切到我的案件：只呼叫 cs_mine，預設處所客服部，沒有止付／後台入口', { skip: NO_DOM }, async () => {
  const mineRows = [{
    id: 21, issueType: '社宅催收管理相關問題', office: '客服部', fullName: '唐郁琳', status: 'rejected',
    rejectReason: '缺附件', expectedPayDate: '', address: '台北市測試路1號', payload: { address: '台北市測試路1號', collectItem: '催繳' },
    files: []
  }, {
    id: 22, issueType: '止付通知', office: '客服部', fullName: '唐郁琳', status: 'submitted',
    address: '台北市測試路2號', payload: { address: '台北市測試路2號' }, files: []
  }, {
    id: 23, issueType: '社宅租金及款項處理', office: '客服部', fullName: '唐郁琳', status: 'closed',
    expectedPayDate: '2026-12-30', address: '台北市測試路3號', payload: { address: '台北市測試路3號' }, files: []
  }];
  const t = finDom(TANG, (name) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, version: 't281', submitter: true, zoneView: true };
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: true, offices: ['北一處'], areas: [], rows: [] };
    if (name === 'fin_report_cs_mine') return { ok: true, rows: mineRows };
    if (name === 'fin_report_history_list') return { ok: true, rows: [] };
    return { ok: true, rows: [] };
  });
  t.w.FinReport.onShow();
  await t.tick(80);
  assert.equal(t.f.isFinanceCsSubmitEnabled(), true);
  t.w.FinCsSubmit.setTab('mine');
  await t.tick(80);
  assert.equal(t.w.FinReport.isCsSubmitMode(), true);
  assert.equal(t.w.FinReport.isCsReadonly(), false);
  assert.ok(t.calls.some((c) => c[0] === 'fin_report_cs_mine'), '我的案件走 cs_mine');
  assert.ok(!t.calls.some((c) => c[0] === 'fin_report_mine' || c[0] === 'fin_report_list_for_finance'));
  const office = t.d.getElementById('fin-office');
  assert.ok(office, '有處所選單');
  assert.equal(office.value, '客服部');
  office.value = '北一處';
  assert.equal(office.value, '北一處', '可改選既有營業處');
  const mine = t.w.FinReport._addrMergeTest.getState().mine || [];
  assert.deepEqual(mine.map((r) => r.id).sort(), [21, 22, 23]);
  assert.equal(mine.find((r) => r.id === 21).rejectReason, '缺附件');
  assert.equal(mine.find((r) => r.id === 23).expectedPayDate, '2026-12-30');
  const cards = t.w.FinReport._addrMergeTest.renderCaseList(mine);
  assert.match(cards, /缺附件/);
  assert.match(cards, /出帳完成日/);
  assert.match(cards, /修改並重送/);
  assert.match(cards, /修改案件/);
  assert.ok(!/暫停止付/.test(cards), '不顯示暫停止付');
  assert.equal(t.d.documentElement.classList.contains('fin-cs-submit'), true);
  assert.match(INDEX, /html\.fin-cs-submit \.hr-admin-link/);
  assert.deepEqual(realErrors(t), []);
});

test('實際 index.html 分頁按鈕可點擊切換；啟用後區域清單文案改為可切換新增', { skip: NO_DOM }, async () => {
  const t = finDom(TANG, (name) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: true, offices: ['北一處'], areas: [], rows: [{ id: 3, office: '北一處', status: 'submitted', address: '區域案件' }] };
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [] };
    return { ok: true, rows: [] };
  });
  assert.ok(INDEX.includes('id="fin-cs-submit-bar"'), '測試使用實際 index.html 的切換列');
  assert.equal(t.bar().id, 'fin-cs-submit-bar');
  t.w.FinReport.onShow();
  await t.tick(80);
  assert.equal(t.f.isFinanceCsSubmitEnabled(), true);
  assert.match(t.root().textContent, /負責區域案件/);
  assert.match(t.root().textContent, /請切換到「新增案件／我的案件」/);
  assert.doesNotMatch(t.root().textContent, /財會專區（唯讀）/);
  assert.doesNotMatch(t.root().textContent, /此帳號只能查看負責區域的財會案件，不能送件、補件、編輯、刪除或上傳附件/);
  const mineBtn = t.d.querySelector('#fin-cs-submit-bar [data-fin-cs-tab="mine"]');
  assert.ok(mineBtn, '有新增案件／我的案件按鈕');
  mineBtn.click();
  await t.tick(80);
  assert.equal(t.f.finCsSubmitTab(), 'mine');
  assert.equal(t.w.FinReport.isCsSubmitMode(), true);
  assert.equal(t.d.documentElement.classList.contains('fin-cs-tab-mine'), true);
  assert.ok(t.calls.some((c) => c[0] === 'fin_report_cs_mine'));
  const zoneBtn = t.d.querySelector('#fin-cs-submit-bar [data-fin-cs-tab="zone"]');
  assert.ok(zoneBtn, '有負責區域案件按鈕');
  zoneBtn.click();
  await t.tick(80);
  assert.equal(t.f.finCsSubmitTab(), 'zone');
  assert.equal(t.w.FinReport.isCsReadonly(), true);
  assert.equal(t.root().hidden, false);
  assert.deepEqual(realErrors(t), []);
});

test('同一人切換分頁保留表單；登出／換人清除', { skip: NO_DOM }, async () => {
  const t = finDom(TANG, (name, args) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: true, offices: ['北一處'], areas: [], rows: [] };
    if (name === 'fin_report_cs_mine' && args.p_token === 'tok-唐郁琳') {
      return { ok: true, rows: [{ id: 1, status: 'submitted', issueType: '止付通知', address: '唐的案件', fullName: '唐郁琳', payload: { address: '唐的案件' } }] };
    }
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [] };
    return { ok: true, rows: [] };
  });
  t.w.FinReport.onShow();
  await t.tick(80);
  t.d.querySelector('#fin-cs-submit-bar [data-fin-cs-tab="mine"]').click();
  await t.tick(80);
  const addr = t.d.getElementById('fin-address');
  assert.ok(addr);
  addr.value = '台北市保留路88號';
  t.d.querySelector('#fin-cs-submit-bar [data-fin-cs-tab="zone"]').click();
  await t.tick(50);
  assert.equal(t.d.getElementById('fin-address').value, '台北市保留路88號', '切回區域分頁不清表單');
  t.d.querySelector('#fin-cs-submit-bar [data-fin-cs-tab="mine"]').click();
  await t.tick(80);
  assert.equal(t.d.getElementById('fin-address').value, '台北市保留路88號', '切回我的案件仍保留');
  t.login(LU);
  await t.w.FinCsSubmit.ensureStatus();
  await t.tick(80);
  assert.notEqual(t.d.getElementById('fin-address').value, '台北市保留路88號', '換人後表單已清');
  assert.equal((t.w.FinReport._addrMergeTest.getState().mine || []).some((r) => String(r.address || '').indexOf('唐的案件') >= 0), false);
  t.login(null);
  await t.tick(40);
  assert.equal(t.d.getElementById('fin-address').value, '');
  assert.deepEqual(realErrors(t), []);
});

test('我的案件載入：換人／切回區域分頁不寫入舊資料；失敗顯示可理解錯誤', { skip: NO_DOM }, async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const t = finDom(TANG, async (name, args) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: true, offices: ['北一處'], areas: [], rows: [] };
    if (name === 'fin_report_cs_mine' && args.p_token === 'tok-唐郁琳') {
      await slow;
      return { ok: true, rows: [{ id: 77, status: 'submitted', issueType: '止付通知', address: '唐的慢案件', fullName: '唐郁琳', payload: { address: '唐的慢案件' } }] };
    }
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [{ id: 88, status: 'submitted', issueType: '止付通知', address: '呂的案件', fullName: '呂佩臻', payload: { address: '呂的案件' } }] };
    return { ok: true, rows: [] };
  });
  await t.w.FinCsSubmit.ensureStatus();
  t.w.FinCsSubmit.setTab('mine');
  await t.tick(40);
  t.w.FinCsSubmit.setTab('zone');
  await t.tick(20);
  release();
  await t.tick(60);
  assert.equal((t.w.FinReport._addrMergeTest.getState().mine || []).some((r) => r.address === '唐的慢案件'), false, '切回區域分頁不寫入舊的我的案件');

  let release2;
  const slow2 = new Promise((r) => { release2 = r; });
  const t2 = finDom(TANG, async (name, args) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: false, rows: [] };
    if (name === 'fin_report_cs_mine' && args.p_token === 'tok-唐郁琳') {
      await slow2;
      return { ok: true, rows: [{ id: 77, status: 'submitted', issueType: '止付通知', address: '唐的慢案件', fullName: '唐郁琳', payload: { address: '唐的慢案件' } }] };
    }
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [{ id: 88, status: 'submitted', issueType: '止付通知', address: '呂的案件', fullName: '呂佩臻', payload: { address: '呂的案件' } }] };
    return { ok: true, rows: [] };
  });
  await t2.w.FinCsSubmit.ensureStatus();
  t2.w.FinCsSubmit.setTab('mine');
  await t2.tick(30);
  t2.login(LU);
  await t2.w.FinCsSubmit.ensureStatus();
  t2.w.FinCsSubmit.setTab('mine');
  await t2.tick(40);
  release2();
  await t2.tick(60);
  const mine2 = t2.w.FinReport._addrMergeTest.getState().mine || [];
  assert.equal(mine2.some((r) => r.address === '唐的慢案件'), false, '換人後不寫入上一位的我的案件');
  assert.equal(mine2.some((r) => r.address === '呂的案件'), true);

  const t3 = finDom(TANG, (name) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_mine') throw new Error('network down');
    return { ok: true, rows: [] };
  });
  await t3.w.FinCsSubmit.ensureStatus();
  t3.w.FinCsSubmit.setTab('mine');
  await t3.tick(80);
  const errText = (t3.d.getElementById('fin-form-msg')?.textContent || '') + (t3.d.getElementById('fin-detail-list')?.textContent || '') + (t3.d.getElementById('page-finance')?.textContent || '');
  assert.match(errText, /我的案件載入失敗/);
  assert.deepEqual(realErrors(t), []);
  assert.deepEqual(realErrors(t2), []);
});

test('首頁直接開案件類型時，客服自動切到新增案件／我的案件', { skip: NO_DOM }, async () => {
  const t = finDom(TANG, (name) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: true, offices: ['北一處'], areas: [], rows: [] };
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [] };
    return { ok: true, rows: [] };
  });
  t.w.sessionStorage.setItem('fin-open-issue', '止付通知');
  t.w.FinReport.onShow();
  await t.tick(80);
  assert.equal(t.f.finCsSubmitTab(), 'mine');
  assert.equal(t.w.FinReport.isCsSubmitMode(), true);
  assert.equal(t.d.documentElement.classList.contains('fin-cs-tab-mine'), true);
  let checked = null;
  for (let i = 0; i < 20 && !checked; i++) {
    await t.tick(40);
    checked = t.d.querySelector('#page-finance input[name="fin-issue"]:checked');
  }
  assert.ok(checked, '已開啟指定案件類型');
  assert.equal(checked.value, '止付通知');
  assert.deepEqual(realErrors(t), []);
});

test('一般送出走 fin_report_submit；重複地址不把別人案件明細寫進錯誤', { skip: NO_DOM }, async () => {
  const t = finDom(TANG, (name, args) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [] };
    if (name === 'fin_report_submit') {
      return {
        ok: false, code: 'ADDR_DUP_TYPE',
        error: '此地址已有同仁送出相同類別的未結案申請，請先洽財務部確認，避免重複送件',
        open: [{ mine: false, id: 99, userName: '呂佩臻', address: '台北市別人路9號', rejectReason: '秘密原因' }]
      };
    }
    return { ok: true, rows: [] };
  });
  await t.w.FinCsSubmit.ensureStatus();
  t.w.FinCsSubmit.setTab('mine');
  await t.tick(50);
  t.f.setFinCsSubmitTab('mine');
  const res = await t.w.skyfunAuth.rpc('fin_report_submit', { p_token: 'tok-唐郁琳', p_data: { fullName: '唐郁琳', office: '客服部', issueType: '止付通知', payload: {} } });
  assert.equal(res.code, 'ADDR_DUP_TYPE');
  const shown = String(res.error || '');
  assert.ok(!shown.includes('呂佩臻') && !shown.includes('別人路') && !shown.includes('秘密原因') && !shown.includes('99'));
  assert.ok(t.calls.some((c) => c[0] === 'fin_report_submit'));
  const src = FIN.slice(FIN.indexOf('if (isCsSubmitEnabled() && (res?.code === \'ADDR_DUP_TYPE\''), FIN.indexOf('if (isCsSubmitEnabled() && (res?.code === \'ADDR_DUP_TYPE\'') + 400);
  assert.match(src, /res\?\.error/);
  assert.ok(!/res\.open|JSON\.stringify\(res/.test(src));
});

test('待處理修改走 finance-edit Worker；已退回走 get_for_edit', { skip: NO_DOM }, async () => {
  const pending = { id: 31, status: 'submitted', issueType: '止付通知', office: '客服部', fullName: '唐郁琳', payload: { address: '台北市待處理路1號', note: '舊' }, files: [] };
  const rejected = { id: 32, status: 'rejected', issueType: '止付通知', office: '客服部', fullName: '唐郁琳', rejectReason: '缺件', payload: { address: '台北市退回路1號' }, files: [] };
  const t = finDom(TANG, (name, args) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: true };
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [pending, rejected] };
    if (name === 'fin_report_get_for_edit') return { ok: true, row: Object.assign({ createdAt: '2026-12-30T00:00:00Z' }, rejected) };
    if (name === 'fin_report_history_list') return { ok: true, rows: [{ kind: 'submit', at: '2026-12-30T00:00:00Z' }] };
    return { ok: true, rows: [] };
  }, {
    fetchImpl: async (url) => {
      if (String(url).indexOf('/pending-edit/get') >= 0) {
        return { ok: true, status: 200, json: async () => ({ ok: true, row: pending }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  });
  await t.w.FinCsSubmit.ensureStatus();
  t.w.FinCsSubmit.setTab('mine');
  await t.tick(80);
  await t.w.FinReport._addrMergeTest.t207.openRejectEdit(pending, null, 'pending');
  await t.tick(40);
  assert.ok(t.fetches.some((c) => String(c[0]).indexOf('/pending-edit/get') >= 0), '待處理修改走 Worker');
  assert.ok(!t.calls.some((c) => c[0] === 'fin_report_get_for_edit'), '待處理不走 get_for_edit');
  t.w.confirm = () => true;
  const closer = t.d.querySelector('.fin-redit-x');
  if (closer) closer.click();
  await t.tick(40);
  await t.w.FinReport._addrMergeTest.t207.openRejectEdit(rejected, null, 'rejected');
  await t.tick(40);
  assert.ok(t.calls.some((c) => c[0] === 'fin_report_get_for_edit' && Number(c[1].p_id) === 32));
  assert.deepEqual(realErrors(t), []);
});

test('陳思蓓維持排除：不能進財會、不查 status、不呼叫送件或唯讀 RPC', { skip: NO_DOM }, async () => {
  const t = finDom(SIBEI, (name) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: false };
    if (name === 'fin_report_cs_mine') return { ok: true, rows: [] };
    return { ok: true, rows: [] };
  });
  t.w.FinReport.onShow();
  await t.tick(80);
  assert.equal(t.f.canEnterFinanceZone(), false);
  assert.equal(t.f.isFinanceZoneDenied(), true);
  assert.equal(t.f.isFinanceCsSubmitCandidate(), false);
  assert.equal(t.calls.length, 0, '排除帳號不送出任何財會 RPC');
  assert.equal(t.bar().hidden, true);
  await assert.rejects(() => t.w.skyfunAuth.rpc('fin_report_cs_submit_status', {}), (e) => e.code === 'FIN_ZONE_DENIED');
  await assert.rejects(() => t.w.skyfunAuth.rpc('fin_report_submit', {}), (e) => e.code === 'FIN_ZONE_DENIED');
  assert.deepEqual(realErrors(t), []);
});

test('登入切換：上一位的我的案件不會留給下一位', { skip: NO_DOM }, async () => {
  const t = finDom(TANG, (name, args) => {
    if (name === 'fin_report_cs_submit_status') return { ok: true, enabled: true, submitter: true, zoneView: name && args && args.p_token === 'tok-唐郁琳' };
    if (name === 'fin_report_cs_mine' && args.p_token === 'tok-唐郁琳') {
      return { ok: true, rows: [{ id: 1, status: 'submitted', issueType: '止付通知', address: '唐的案件', fullName: '唐郁琳', payload: { address: '唐的案件' } }] };
    }
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: false, rows: [] };
    return { ok: true, enabled: true, submitter: true, zoneView: true, rows: [] };
  });
  await t.w.FinCsSubmit.ensureStatus();
  t.w.FinCsSubmit.setTab('mine');
  await t.tick(80);
  assert.equal((t.w.FinReport._addrMergeTest.getState().mine || []).some((r) => r.address === '唐的案件'), true);
  t.login(LU);
  await t.w.FinCsSubmit.ensureStatus();
  t.w.FinCsSubmit.setTab('mine');
  await t.tick(80);
  assert.equal((t.w.FinReport._addrMergeTest.getState().mine || []).some((r) => String(r.address || '').indexOf('唐的案件') >= 0), false, '換人後清單不殘留');
  t.login(null);
  assert.equal(t.f.isFinanceCsSubmitEnabled(), false);
  assert.deepEqual(realErrors(t), []);
});

test('index.html：快取版本加 -t281、載入 fin-cs-submit.js、手機版分頁樣式', () => {
  assert.match(INDEX, /js\/toolbox-auth\.js\?v=[^"]*-t281"/);
  assert.match(INDEX, /js\/fin-report\.js\?v=[^"]*-t281"/);
  assert.match(INDEX, /js\/fin-cs-readonly\.js\?v=[^"]*-t281"/);
  assert.match(INDEX, /js\/fin-cs-submit\.js\?v=20261231-t281"/);
  assert.ok(INDEX.indexOf('src="./js/fin-cs-submit.js') > INDEX.indexOf('src="./js/fin-cs-readonly.js'));
  assert.match(INDEX, /html\.fin-cs-submit\.fin-cs-tab-mine #page-finance > \.fin-home-shell/);
  assert.match(INDEX, /@media \(max-width: 640px\)/);
  assert.match(INDEX, /id="fin-cs-submit-bar"/);
  assert.match(FIN, /fin_report_cs_mine/);
  assert.match(FIN, /skyfun-finance-edit/);
  assert.match(FIN_SUB, /fin_report_cs_submit_status/);
  assert.ok(!/preview-base/.test(FIN + FIN_SUB + AUTH));
});
