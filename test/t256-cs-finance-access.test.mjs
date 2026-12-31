/* T-256（處長 為倢 2026-12-29）：陳品蓁 客服專區＋客服專區工具；客服部 財會專區唯讀
 * 12:23 補充「陳思蓓拿掉，陳品蓁不用看到」：陳思蓓、陳品蓁 不能進財會專區、不是唯讀、看不到任何財會入口
 * node --test test/t256-cs-finance-access.test.mjs   （JSDOM_PATH 指定 jsdom；沒有 jsdom 時 DOM 測試略過） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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
const MERGE = read('js/fin-addr-merge.js');
const SEARCH = read('js/home-search.js');
const SHORTCUTS = read('js/home-shortcuts.js');
const TODOS = read('js/home-todos.js');
const CD = read('js/complaint-desk.js');

let JSDOM = null;
for (const p of [process.env.JSDOM_PATH, 'jsdom', '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom']) {
  if (!p) continue;
  try { ({ JSDOM } = require(p)); break; } catch (_) { JSDOM = null; }
}

/* ---------- 實際執行 js/toolbox-auth.js 的權限函式（全區開通名單 → syncAdminZoneEntry）＋唯讀 RPC 攔截 ---------- */
const SLICE_START = AUTH.indexOf('  /** 全區開通：');
const SLICE_END = AUTH.indexOf('  function applySupabaseSession(');
const GUARD_START = AUTH.indexOf('  /** T-256：財會唯讀使用者只能呼叫唯讀 RPC');
const GUARD_END = AUTH.indexOf('  async function rpc(name, args) {');
assert.ok(SLICE_START > 0 && SLICE_END > SLICE_START, '找得到權限函式區段');
assert.ok(GUARD_START > 0 && GUARD_END > GUARD_START, '找得到唯讀 RPC 攔截區段');
const FNS = ['isBranchManagerOrEquiv', 'canEnterAdminZone', 'canEnterBizSupervisor', 'canViewAllScores', 'canEditScores',
  'canEnterFinanceHr', 'canEnterFinanceZone', 'canEnterRentmanagerZone', 'canEnterLegalZone', 'canEnterCustomerServiceZone',
  'isCustomerServiceDept', 'isCustomerServiceToolUser', 'isFinanceCsReadonly', 'isFinanceZoneDenied', 'hasFullToolboxAccess', 'hasZonesExceptGmBizSupAccess',
  'syncCustomerServiceEntries', 'syncAdminZoneEntry', 'assertFinCsReadonlyRpc'];
const factory = new Function('window', 'document',
  'let session = null;\nconst $ = (id) => document.getElementById(id);\n' +
  AUTH.slice(GUARD_START, GUARD_END) + AUTH.slice(SLICE_START, SLICE_END) +
  '\nreturn { setSession(s) { session = s; }, getSession() { return session; }, ' + FNS.join(', ') + ' };');

const NODOM = { getElementById() { return null; }, querySelectorAll() { return []; }, documentElement: { classList: { toggle() {} } } };
/** 依使用者建立一份真正的權限函式（session 可換人／登出） */
function authFor(user, win, docu) {
  const f = factory(win || {}, docu || NODOM);
  f.setSession(user ? { user: Object.assign({ id: user.id || 'U-' + user.name }, user), supabaseUser: user, supabaseToken: 'tok-' + (user.id || user.name) } : null);
  return f;
}
const asUser = (user) => authFor(user);

const PINZHEN = { name: '陳品蓁', team: '客滿部', jobTitle: '專員' };
const CS_STAFF = { name: '某客服', team: '客服部', jobTitle: '客服專員' };
const LAI = { name: '賴言甫', team: '客服部', jobTitle: '副理' };
const SIBEI = { name: '陳思蓓', team: '客服部', jobTitle: '' };
const CS_OTHERS = ['唐郁琳', '呂佩臻', '游舒涵', '蔡佳穎', '陳怡均', '李曉晶'].map((name) => ({ name, team: '客服部', jobTitle: '' }));
const TANG = CS_OTHERS[0];

test('陳品蓁（客滿部）：可進客服專區與客訴處理、處長代管案件移轉、客服計分表；不能進財會專區、不是唯讀', () => {
  const f = asUser(PINZHEN);
  assert.equal(f.canEnterCustomerServiceZone(), true, '客服專區（客服計分表同此權限）');
  assert.equal(f.isCustomerServiceToolUser(), true, '客訴處理／處長代管案件移轉比照客服部');
  assert.equal(f.isCustomerServiceDept(), false, 'isCustomerServiceDept 定義不變（仍只看部門）');
  assert.equal(f.canEnterFinanceZone(), false, '財會專區（12:23 為倢：陳品蓁不用看到）');
  assert.equal(f.isFinanceCsReadonly(), false, '不是唯讀（根本不能進）');
  assert.equal(f.canEnterFinanceZone() || f.canEnterRentmanagerZone(), false, '也不能經租管師專區進財會頁');
});

test('陳思蓓（客服部）：不能進財會專區、不是唯讀；客服專區與客服工具照舊', () => {
  for (const u of [SIBEI, { name: '陳思蓓', team: '客服部', jobTitle: '客服專員' }, { name: ' 陳思蓓 ', team: '客服部' }]) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone(), false, '財會專區');
    assert.equal(f.isFinanceCsReadonly(), false, '不是唯讀');
    assert.equal(f.canEnterRentmanagerZone(), false, '租管師專區（不會經此進財會頁）');
    assert.equal(f.canEnterCustomerServiceZone(), true, '客服專區');
    assert.equal(f.isCustomerServiceToolUser(), true, '客服工具');
    assert.equal(f.isCustomerServiceDept(), true);
    assert.equal(f.canEnterFinanceHr(), false, '人資');
  }
});

test('其他客服部（唐郁琳、呂佩臻、游舒涵、蔡佳穎、陳怡均、李曉晶）：財會專區仍唯讀', () => {
  for (const u of CS_OTHERS) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone(), true, u.name + ' 財會');
    assert.equal(f.isFinanceCsReadonly(), true, u.name + ' 唯讀');
    assert.equal(f.canEnterCustomerServiceZone(), true, u.name + ' 客服專區');
  }
});

test('排除名單：任何 fin_report_*（含唯讀 RPC）前端都不送出；非財會 RPC 不受影響', () => {
  for (const u of [SIBEI, PINZHEN]) {
    const f = asUser(u);
    for (const n of ['fin_report_cs_readonly', 'fin_report_mine', 'fin_report_submit', 'fin_report_bo_list']) {
      assert.throws(() => f.assertFinCsReadonlyRpc(n), (e) => e.code === 'FIN_ZONE_DENIED', u.name + ' ' + n);
    }
    assert.doesNotThrow(() => f.assertFinCsReadonlyRpc('complaint_desk_list'));
    assert.doesNotThrow(() => f.assertFinCsReadonlyRpc('csb_list'));
  }
  assert.match(AUTH, /const FINANCE_ZONE_DENY_NAMES = new Set\(\['陳思蓓', '陳品蓁'\]\);/);
  assert.match(AUTH, /const CS_ZONE_EXTRA_NAMES = new Set\(\['陳品蓁'\]\);/, '客服專區放行陳品蓁保留');
});

test('陳品蓁：不能進人資、業務主管、法務、租管師專區；不在全區或 T-150 名單（T-256b 起行政專區改為可進）', () => {
  const f = asUser(PINZHEN);
  assert.equal(f.canEnterFinanceHr(), false, '人資專區');
  assert.equal(f.canEnterAdminZone(), true, '行政專區（T-256b 為倢 2026-12-29 15:15–15:16：客服 9 人整區開放瀏覽）');
  assert.equal(f.canEnterBizSupervisor(), false, '業務主管專區');
  assert.equal(f.canEnterLegalZone(), false, '法務專區');
  assert.equal(f.canEnterRentmanagerZone(), false, '租管師專區');
  assert.equal(f.hasFullToolboxAccess(), false);
  assert.equal(f.hasZonesExceptGmBizSupAccess(), false);
  assert.match(AUTH, /const FULL_ACCESS_NAMES = new Set\(\['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳'\]\);/);
  assert.match(AUTH, /const ZONES_EXCEPT_GM_BIZSUP_NAMES = new Set\(\['賴言甫'\]\);/);
});

test('其他客滿部人員、錯字「陳品臻」、一般業務部門：客服專區與財會專區都不可進', () => {
  for (const u of [
    { name: '某客滿', team: '客滿部', jobTitle: '專員' },
    { name: '陳品臻', team: '客滿部', jobTitle: '專員' },
    { name: '某業務', team: '北一處', jobTitle: '業務' },
    { name: '某高專', team: '中二處', jobTitle: '高專' },
    { name: '某電銷', team: '電銷部', jobTitle: '專員' }
  ]) {
    const f = asUser(u);
    assert.equal(f.canEnterCustomerServiceZone(), false, u.name + ' 客服專區');
    assert.equal(f.isCustomerServiceToolUser(), false, u.name + ' 客服工具');
    assert.equal(f.canEnterFinanceZone(), false, u.name + ' 財會專區');
    assert.equal(f.isFinanceCsReadonly(), false, u.name + ' 唯讀');
    assert.equal(f.canEnterFinanceHr(), false, u.name + ' 人資');
  }
});

test('客服部：可進財會專區且唯讀；客服專區照舊；不開人資／行政／業務主管專區', () => {
  for (const u of [CS_STAFF, { name: '某客服工讀', team: '客服部', jobTitle: '工讀生' }, { name: '某客服主任', team: '客服部', jobTitle: '主任' }]) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone(), true, u.name + ' 財會');
    assert.equal(f.isFinanceCsReadonly(), true, u.name + ' 唯讀');
    assert.equal(f.canEnterCustomerServiceZone(), true, u.name + ' 客服專區');
    assert.equal(f.isCustomerServiceDept(), true);
    assert.equal(f.canEnterFinanceHr(), false, u.name + ' 人資');
    assert.equal(f.canEnterAdminZone(), false, u.name + ' 行政');
    assert.equal(f.canEnterBizSupervisor(), false, u.name + ' 業務主管');
  }
});

test('賴言甫（客服部副理）與原本就有財會權限的人：維持原權限，不算唯讀', () => {
  const lai = asUser(LAI);
  assert.equal(lai.canEnterFinanceZone(), true);
  assert.equal(lai.isFinanceCsReadonly(), false, '賴言甫不走唯讀分支（保留原本唯讀看全部，等為倢決定）');
  assert.equal(lai.canEnterFinanceHr(), true);
  assert.equal(lai.canEnterAdminZone(), true);
  for (const u of [
    { name: '某會計', team: '財務部', jobTitle: '會計' },
    { name: '某行政', team: '行政管理部', jobTitle: '行政專員' },
    { name: '某客服行政', team: '客服部', jobTitle: '行政專員' },
    { name: '某商辦', team: '商辦部', jobTitle: '專員' },
    { name: '某處長', team: '北一處', jobTitle: '營業處經理' },
    { name: '某租管', team: '租賃管理部', jobTitle: '租管師' },
    { name: '簡為倢', team: '總經理室', jobTitle: '處長' }
  ]) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone() || f.canEnterRentmanagerZone(), true, u.name + ' 原本可進財會頁');
    assert.equal(f.isFinanceCsReadonly(), false, u.name + ' 不唯讀');
  }
  assert.equal(asUser({ name: '某會計', team: '財務部', jobTitle: '會計' }).canEnterFinanceHr(), true, '財務部人資權限不變');
  assert.equal(asUser({ name: '某行政', team: '行政管理部', jobTitle: '行政專員' }).canEnterAdminZone(), true, '行政權限不變');
  assert.equal(asUser({ name: '某租管', team: '租賃管理部', jobTitle: '租管師' }).canEnterFinanceZone(), false, '租管師維持原本（經租管師專區進財會頁）');
});

test('未登入：所有新判斷都是 false', () => {
  const f = asUser(null);
  for (const fn of ['canEnterCustomerServiceZone', 'isCustomerServiceToolUser', 'canEnterFinanceZone', 'isFinanceCsReadonly']) {
    assert.equal(f[fn](), false, fn);
  }
});

test('唯讀 RPC 攔截：唯讀帳號只能呼叫 fin_report_cs_readonly；其他 fin_report_* 一律丟 FIN_CS_READONLY；非財會 RPC 不受影響', () => {
  const ro = asUser(CS_STAFF);
  assert.doesNotThrow(() => ro.assertFinCsReadonlyRpc('fin_report_cs_readonly'));
  assert.doesNotThrow(() => ro.assertFinCsReadonlyRpc('complaint_desk_list'));
  assert.doesNotThrow(() => ro.assertFinCsReadonlyRpc('csb_list'));
  for (const n of ['fin_report_mine', 'fin_report_list_for_finance', 'fin_report_submit', 'fin_report_prepare_upload',
    'fin_report_resubmit_edit', 'fin_report_pause_stop', 'fin_report_finance_set_status', 'fin_report_bo_list', 'fin_report_address_search']) {
    assert.throws(() => ro.assertFinCsReadonlyRpc(n), (e) => e.code === 'FIN_CS_READONLY', n);
  }
  assert.doesNotThrow(() => asUser(LAI).assertFinCsReadonlyRpc('fin_report_mine'), '賴言甫照舊');
  assert.doesNotThrow(() => asUser({ name: '某業務', team: '北一處' }).assertFinCsReadonlyRpc('fin_report_submit'));
  const rpcSrc = AUTH.slice(GUARD_END, GUARD_END + 200);
  assert.match(rpcSrc, /async function rpc\(name, args\) \{\n    assertFinCsReadonlyRpc\(name\);/, 'skyfunAuth.rpc 第一行就攔截');
  assert.match(AUTH, /isCustomerServiceToolUser,\n    isFinanceCsReadonly,\n    isFinanceZoneDenied,/, 'skyfunAuth 匯出新判斷');
});

/* ---------- 客服專區卡片（syncCustomerServiceEntries／syncAdminZoneEntry 實際操作 DOM） ---------- */
test('客服專區三張卡：陳品蓁全部顯示；其他客滿部全部隱藏；財會首頁卡依權限', { skip: !JSDOM && '缺少 jsdom' }, () => {
  const html = '<div class="home-card-finance"></div><div class="home-card-hr"></div><div class="home-card-cs"></div>' +
    '<div class="home-card-administration"></div><div class="home-card-biz-sup"></div><div class="home-card-legal"></div><div class="home-card-rentmgr"></div>' +
    '<p id="cs-zone-sub"></p><div id="cs-tools" class="hidden"><div id="cs-complaint-desk-card" class="hidden"></div>' +
    '<div id="cs-case-transfer-card" class="hidden"></div><div id="cs-scoreboard-card" class="hidden"></div></div>';
  const run = (user) => {
    const dom = new JSDOM('<!doctype html><body>' + html + '</body>');
    const f = authFor(user, dom.window, dom.window.document);
    f.syncAdminZoneEntry();
    const d = dom.window.document;
    const vis = (sel) => !d.querySelector(sel).classList.contains('hidden');
    return { d, vis };
  };
  let r = run(PINZHEN);
  assert.ok(r.vis('#cs-complaint-desk-card') && r.vis('#cs-case-transfer-card') && r.vis('#cs-scoreboard-card') && r.vis('#cs-tools'));
  assert.ok(r.vis('.home-card-cs') && !r.vis('.home-card-finance'), '陳品蓁看得到客服專區、看不到財會');
  assert.ok(!r.vis('.home-card-hr') && !r.vis('.home-card-biz-sup') && !r.vis('.home-card-legal') && !r.vis('.home-card-rentmgr'));
  assert.ok(r.vis('.home-card-administration'), 'T-256b：陳品蓁看得到行政專區');
  assert.equal(r.d.documentElement.classList.contains('fin-cs-readonly'), false);
  r = run(SIBEI);
  assert.ok(r.vis('#cs-complaint-desk-card') && r.vis('#cs-case-transfer-card') && r.vis('#cs-scoreboard-card') && r.vis('.home-card-cs'));
  assert.ok(!r.vis('.home-card-finance') && !r.vis('.home-card-rentmgr'), '陳思蓓看不到財會');
  assert.equal(r.d.documentElement.classList.contains('fin-cs-readonly'), false);
  r = run(TANG);
  assert.ok(r.vis('.home-card-finance') && r.vis('.home-card-cs'));
  assert.equal(r.d.documentElement.classList.contains('fin-cs-readonly'), true, '其他客服部仍唯讀');
  r = run({ name: '某客滿', team: '客滿部', jobTitle: '專員' });
  assert.ok(!r.vis('#cs-complaint-desk-card') && !r.vis('#cs-case-transfer-card') && !r.vis('#cs-scoreboard-card') && !r.vis('#cs-tools'));
  assert.ok(!r.vis('.home-card-cs') && !r.vis('.home-card-finance'));
  assert.equal(r.d.documentElement.classList.contains('fin-cs-readonly'), false);
  r = run(LAI);
  assert.equal(r.d.documentElement.classList.contains('fin-cs-readonly'), false, '賴言甫不套唯讀畫面');
  r = run(null);
  assert.ok(!r.vis('.home-card-finance') && !r.vis('.home-card-cs'));
});

/* ---------- index.html showPage／返回鈕與其他前端入口 ---------- */
test('index.html：客訴處理、處長代管案件移轉、返回鈕改用客服工具判斷；不再直接看 isCustomerServiceDept', () => {
  const sp = INDEX.slice(INDEX.indexOf('function csToolUser()'), INDEX.indexOf('function scrollToActivePage()'));
  assert.match(sp, /a\.isCustomerServiceToolUser/);
  assert.match(sp, /pageName === 'complaint-desk'[\s\S]*?\|\| csToolUser\(\)/);
  assert.match(sp, /pageName === 'biz-mgr-case-transfer' && csToolUser\(\)/);
  assert.match(sp, /!window\.skyfunAuth\?\.canEnterBizSupervisor\?\.\(\) && !!csToolUser\(\)/);
  assert.equal((INDEX.match(/isCustomerServiceDept/g) || []).length, 1, '只剩舊版快取的退路');
  /* csToolUser 實際執行 */
  const fnSrc = INDEX.slice(INDEX.indexOf('function csToolUser()'), INDEX.indexOf('/** 處長代管案件移轉的返回鈕'));
  const mk = (auth) => new Function('window', fnSrc + '\nreturn csToolUser();')({ skyfunAuth: auth });
  assert.equal(mk(asUser(PINZHEN)), true);
  assert.equal(mk(asUser({ name: '某客滿', team: '客滿部' })), false);
  assert.equal(mk({ isCustomerServiceDept: () => true }), true, '舊版 toolbox-auth 快取');
  assert.match(INDEX, /FINANCE_PAGES\[pageName\] && !window\.skyfunAuth\?\.canEnterFinanceZone\?\.\(\)/, '財會頁仍經 canEnterFinanceZone');
});

test('complaint-desk.js：isCsDept 優先用 isCustomerServiceToolUser（陳品蓁比照客服部＝行政、返回客服專區）', () => {
  const src = CD.slice(CD.indexOf('  function isCsDept() {'), CD.indexOf('  /* 「回覆公會」只給'));
  const isCsDept = new Function('global', src + '\nreturn isCsDept;');
  assert.equal(isCsDept({ skyfunAuth: asUser(PINZHEN) })(), true);
  assert.equal(isCsDept({ skyfunAuth: asUser(CS_STAFF) })(), true);
  assert.equal(isCsDept({ skyfunAuth: asUser({ name: '某客滿', team: '客滿部' }) })(), false);
  assert.equal(isCsDept({ skyfunAuth: { isCustomerServiceDept: () => true } })(), true, '舊版快取');
});

function searchSandbox(auth) {
  const sb = {
    console,
    setTimeout, clearTimeout,
    document: { getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, readyState: 'complete', baseURI: 'https://toolbox.test/' },
    location: { hostname: 'toolbox.test', href: 'https://toolbox.test/' },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    SITE_SEARCH_INDEX: [
      { page: 'complaint-desk', title: '客訴處理', category: '客服專區', keywords: '客訴' },
      { page: 'biz-mgr-case-transfer', title: '處長代管案件移轉', category: '業務主管專區', keywords: '代管 移轉' },
      { page: 'cs-scoreboard', title: '客服計分表', category: '客服專區', keywords: '計分' },
      { page: 'fin-report', title: '財務部問題回報', category: '財會專區', keywords: '財務 回報' },
      { file: './admin/fin-report-dashboard.html', title: '財務部問題回報後台', category: '管理工具', keywords: '財務 回報 後台' },
      { page: 'hr-report', title: '人資回報', category: '人資專區', keywords: '人資' },
      { page: 'administration', title: '行政專區', category: '行政專區', keywords: '行政' }
    ],
    skyfunAuth: auth
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(SEARCH, sb);
  return (q) => sb.searchSiteFeatures(q).map((x) => x.page || x.file);
}

test('首頁搜尋（實際執行 home-search.js）：陳品蓁／陳思蓓找得到客服工具，找不到財會頁與財會後台；其他客服部照舊', () => {
  const s = searchSandbox(asUser(PINZHEN));
  assert.ok(s('客訴').includes('complaint-desk'));
  assert.ok(s('代管 移轉').includes('biz-mgr-case-transfer'));
  assert.ok(s('計分').includes('cs-scoreboard'));
  const fin = s('財務 回報');
  assert.ok(!fin.includes('fin-report'), '陳品蓁搜尋不到財會頁');
  assert.ok(!fin.some((x) => /fin-report-dashboard/.test(String(x))), '陳品蓁看不到財會後台入口');
  const sb = searchSandbox(asUser(SIBEI));
  assert.ok(sb('客訴').includes('complaint-desk'));
  assert.ok(sb('計分').includes('cs-scoreboard'));
  const finSb = sb('財務 回報');
  assert.ok(!finSb.includes('fin-report'), '陳思蓓搜尋不到財會頁');
  assert.ok(!finSb.some((x) => /fin-report-dashboard/.test(String(x))), '陳思蓓看不到財會後台入口');
  const finTang = searchSandbox(asUser(TANG))('財務 回報');
  assert.ok(finTang.includes('fin-report'), '其他客服部找得到財會頁');
  assert.ok(!finTang.some((x) => /fin-report-dashboard/.test(String(x))), '唯讀者看不到財會後台入口');
  assert.ok(!s('人資').includes('hr-report'));
  assert.ok(s('行政').includes('administration'), 'T-256b：陳品蓁搜尋得到行政專區');
  const other =searchSandbox(asUser({ name: '某客滿', team: '客滿部' }));
  assert.ok(!other('客訴').includes('complaint-desk'));
  assert.ok(!other('代管 移轉').includes('biz-mgr-case-transfer'));
  assert.ok(!other('財務 回報').includes('fin-report'));
  const fin2 = searchSandbox(asUser({ name: '某會計', team: '財務部' }))('財務 回報');
  assert.ok(fin2.some((x) => /fin-report-dashboard/.test(String(x))), '財務部照舊看得到後台');
});

test('home-shortcuts.js／home-todos.js：捷徑比照客服工具判斷；唯讀者待辦不呼叫 fin_report_mine', () => {
  const src = SHORTCUTS.slice(SHORTCUTS.indexOf('    function can(fn) {'), SHORTCUTS.indexOf('    function isPreviewHost()'));
  const pa = SHORTCUTS.slice(SHORTCUTS.indexOf('    var ADMIN_PAGES'), SHORTCUTS.indexOf('    function usable(page)'));
  const mk = (auth) => new Function('auth', 'findTool', 'isPreviewHost', src + pa + '\nreturn pageAllowed;')(() => auth, () => null, () => false);
  const p = mk(asUser(PINZHEN));
  assert.equal(p('complaint-desk'), true);
  assert.equal(p('biz-mgr-case-transfer'), true);
  assert.equal(p('finance'), false, '陳品蓁捷徑不顯示財會');
  assert.equal(p('fin-report'), false);
  assert.equal(p('hr-report'), false);
  assert.equal(p('administration'), true, 'T-256b：陳品蓁可用行政專區捷徑');
  const o = mk(asUser({ name: '某客滿', team: '客滿部' }));
  assert.equal(o('complaint-desk'), false);
  assert.equal(o('biz-mgr-case-transfer'), false);
  assert.equal(o('finance'), false);
  const sbp = mk(asUser(SIBEI));
  assert.equal(sbp('complaint-desk'), true);
  assert.equal(sbp('finance'), false, '陳思蓓捷徑不顯示財會');
  assert.equal(mk(asUser(TANG))('finance'), true, '其他客服部捷徑照舊');
  const cs = TODOS.slice(TODOS.indexOf('    function canSeeFinance(u) {'), TODOS.indexOf('    /* ---------- 各來源'));
  const canSee = (auth) => new Function('auth', cs + '\nreturn canSeeFinance({});')(() => auth);
  assert.equal(canSee(asUser(CS_STAFF)), false);
  assert.equal(canSee(asUser(PINZHEN)), false);
  assert.equal(canSee(asUser(SIBEI)), false);
  assert.equal(canSee(asUser({ name: '某會計', team: '財務部' })), true);
});

/* ---------- 財會專區唯讀畫面（jsdom：fin-report.js＋fin-wizard.js＋fin-cs-readonly.js） ---------- */
function finDom(user, rpcImpl) {
  const frag = INDEX.slice(INDEX.indexOf('<div id="page-finance"'), INDEX.indexOf('<div id="page-fin-report"'));
  const dom = new JSDOM('<!doctype html><html><body>' + frag + '</body></html>', { url: 'https://toolbox.test/?page=finance', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const errors = [];
  w.addEventListener('error', (e) => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  const calls = [];
  const f = authFor(user, w, w.document);
  const auth = {
    getToken: () => (f.getSession() ? f.getSession().supabaseToken : ''),
    getUser: () => (f.getSession() ? f.getSession().user : null),
    rpc: async (name, args) => {
      f.assertFinCsReadonlyRpc(name);
      calls.push([name, args]);
      return rpcImpl ? rpcImpl(name, args) : { ok: true, rows: [] };
    }
  };
  FNS.forEach((n) => { if (typeof f[n] === 'function' && !auth[n]) auth[n] = f[n]; });
  w.skyfunAuth = auth;
  w.showPage = () => {};
  w.alert = () => {};
  w.confirm = () => false;
  w.eval(MERGE);
  w.eval(FIN);
  w.eval(FIN_WIZ);
  w.eval(FIN_RO);
  const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const login = (u) => { f.setSession(u ? { user: Object.assign({ id: 'U-' + u.name }, u), supabaseUser: u, supabaseToken: 'tok-' + u.name } : null); f.syncAdminZoneEntry(); };
  f.syncAdminZoneEntry();
  return { w, d: w.document, calls, errors, tick, f, login, root: () => w.document.getElementById('fin-cs-readonly-root') };
}

const missingFn = () => { const e = new Error('Could not find the function public.fin_report_cs_readonly(p_token) in the schema cache'); e.code = 'PGRST202'; throw e; };

test('唯讀畫面：RPC 尚未套用（PGRST202）→ 顯示「尚未設定負責區域」，不產生頁面錯誤、不改呼叫其他財會查詢', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = finDom(CS_STAFF, missingFn);
  assert.equal(t.d.documentElement.classList.contains('fin-cs-readonly'), true);
  t.w.FinReport.onShow();
  await t.tick();
  assert.deepEqual(t.calls.map((c) => c[0]), ['fin_report_cs_readonly']);
  assert.deepEqual(Object.keys(t.calls[0][1]), ['p_token'], '只帶 p_token');
  assert.equal(t.root().hidden, false);
  assert.match(t.root().textContent, /唯讀模式：尚未設定負責區域，請洽管理員/);
  assert.equal(t.root().querySelectorAll('button, form, input[type="file"], a[href*="fin-report-dashboard"]').length, 0, '沒有任何寫入按鈕／表單／後台入口');
  assert.deepEqual(t.errors, []);
});

test('唯讀畫面：回傳 ok:false 或 configured:false 都顯示尚未設定；其他客服部同樣唯讀', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  for (const [user, reply] of [[CS_STAFF, { ok: false, code: 'forbidden', error: 'x' }], [TANG, { ok: true, configured: false, rows: [] }], [TANG, null]]) {
    const t = finDom(user, () => reply);
    t.w.FinReport.onShow();
    await t.tick();
    assert.deepEqual(t.calls.map((c) => c[0]), ['fin_report_cs_readonly']);
    assert.match(t.root().textContent, /唯讀模式：尚未設定負責區域，請洽管理員/);
    assert.deepEqual(t.errors, []);
  }
});

test('唯讀畫面：有設定區域時只顯示伺服器回傳的列、可搜尋與載入更多；沒有寫入入口', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const page1 = { ok: true, configured: true, offices: ['北一處'], areas: [], hasMore: true, nextBeforeId: 9,
    rows: [{ id: 11, office: '北一處', issueType: '止付通知', item: '止付', status: 'rejected', rejectReason: '缺附件', address: '台北市中正區1號', fullName: '王<b>x</b>' },
      { id: 9, office: '北一處', issueType: '社宅租金及款項處理', status: 'closed', address: '台北市中正區2號' }] };
  const page2 = { ok: true, configured: true, offices: ['北一處'], areas: [], hasMore: false, nextBeforeId: null,
    rows: [{ id: 5, office: '北一處', issueType: '止付通知', status: 'submitted', address: '台北市中正區3號' }] };
  const t = finDom(CS_STAFF, (name, args) => (args.p_before_id ? page2 : page1));
  t.w.FinReport.onShow();
  await t.tick();
  const ids = () => [...t.root().querySelectorAll('[data-fin-cs-ro-id]')].map((x) => x.getAttribute('data-fin-cs-ro-id'));
  assert.deepEqual(ids(), ['11', '9']);
  assert.match(t.root().textContent, /營業處：北一處/);
  assert.match(t.root().textContent, /退件原因：缺附件/);
  assert.equal(t.root().querySelector('b'), null, '內容有跳脫');
  t.root().querySelector('[data-fin-cs-ro-more]').click();
  await t.tick();
  assert.deepEqual(t.calls.map((c) => c[1].p_before_id || null), [null, 9]);
  assert.deepEqual(ids(), ['11', '9', '5']);
  assert.equal(t.root().querySelector('[data-fin-cs-ro-more]'), null);
  const s = t.d.getElementById('fin-cs-ro-search');
  s.value = '中正區3';
  s.dispatchEvent(new t.w.Event('input', { bubbles: true }));
  assert.deepEqual(ids(), ['5']);
  /* T-256b：每列多一顆「查看明細」（只讀）；除此之外沒有任何按鈕 */
  assert.deepEqual([...t.root().querySelectorAll('button')].map((b) => b.hasAttribute('data-fin-cs-ro-open')), [true], '只有查看明細，沒有寫入按鈕');
  assert.ok(t.calls.every((c) => c[0] === 'fin_report_cs_readonly'));
  assert.deepEqual(t.errors, []);
});

test('唯讀帳號：直接呼叫填單／送件／暫存／補件等入口都被擋下，不送出任何請求', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = finDom(TANG, () => ({ ok: true, configured: false }));
  t.w.FinReport.onShow();
  await t.tick();
  const n = t.calls.length;
  const FR = t.w.FinReport;
  FR.openIssue('止付通知');
  await FR.saveDraft();
  await FR.startNewDraft();
  await FR.openDraft('x');
  await FR._addrMergeTest.doActualSubmit({ fullName: 'x', office: '北一處', issueType: '止付通知', payload: {} });
  await FR._addrMergeTest.confirmCheckModalSubmit();
  await FR._addrMergeTest.t207.openRejectEdit({ id: 1, status: 'rejected' }, null, 'rejected');
  await assert.rejects(() => FR._addrMergeTest.t207.uploadSelected([{ name: 'a.pdf', type: 'application/pdf' }]), /唯讀模式/);
  await assert.rejects(() => t.w.skyfunAuth.rpc('fin_report_mine', {}), (e) => e.code === 'FIN_CS_READONLY');
  await assert.rejects(() => t.w.skyfunAuth.rpc('fin_report_submit', {}), (e) => e.code === 'FIN_CS_READONLY');
  assert.equal(t.calls.length, n, '沒有送出其他財會請求');
  /* auth-ready（例如重新整理後還原登入）也只走唯讀畫面 */
  t.d.dispatchEvent(new t.w.CustomEvent('skyfun-auth-ready'));
  await t.tick();
  assert.ok(t.calls.every((c) => c[0] === 'fin_report_cs_readonly'));
  assert.match(FIN, /async function rpc\(name, args\) \{\n    if \(!window\.skyfunAuth\?\.rpc\) throw new Error\('請先登入工具箱'\);\n    assertNotCsReadonly\(\);/);
  assert.match(FIN, /function rpaHeaders\(\) \{\n    assertNotCsReadonly\(\);/, '公司系統查詢擋下');
  assert.match(FIN, /async function storageUploadOnce\(sb, bucket, path, file, opts\) \{\n    if \(isCsReadonly\(\)\)/, 'Storage 上傳擋下');
  assert.match(FIN, /async function finEditCall\(path, body\) \{\n    if \(isCsReadonly\(\)\)/, '修改 Worker 擋下');
  for (const fn of ['submitDupDelete', 'manageFinanceFiles', 'submitRejectEdit', 'submitStopPause']) {
    assert.match(FIN, new RegExp('async function ' + fn + '\\([^)]*\\) \\{\\n    if \\(csReadonlyBlocked\\(\\)\\) return;'), fn);
  }
  for (const fn of ['uploadFinanceFiles', 'financeSetFiles', 'financeSetStatusWithFiles', 'financeSetStatus', 'financeReject']) {
    assert.match(FIN, new RegExp('async function ' + fn + '\\([^)]*\\) \\{\\n    assertNotCsReadonly\\(\\);'), fn);
  }
  assert.deepEqual(t.errors, []);
});

test('登入切換／登出：唯讀資料與畫面不殘留；換成一般帳號回到原本財會畫面；舊請求回來時已換人就丟棄', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const t = finDom(CS_STAFF, async (name, args) => {
    if (name === 'fin_report_cs_readonly' && args.p_token === 'tok-某客服') { await slow; return { ok: true, configured: true, offices: ['北一處'], areas: [], rows: [{ id: 1, office: '北一處', status: 'submitted', address: '甲的案件' }] }; }
    if (name === 'fin_report_cs_readonly') return { ok: true, configured: false, rows: [] };
    return { ok: true, rows: [] };
  });
  const page = t.d.getElementById('page-finance');
  page.classList.remove('hidden');
  t.w.FinReport.onShow();
  await t.tick();
  /* 甲的請求還沒回來就換成唐郁琳（也是唯讀） */
  t.login(TANG);
  await t.tick();
  release();
  await t.tick();
  assert.ok(!/甲的案件/.test(t.root().textContent), '甲的資料不會出現在唐郁琳畫面');
  assert.match(t.root().textContent, /尚未設定負責區域/);
  /* 換成排除名單（陳品蓁）：唯讀標記移除、唯讀畫面清空 */
  t.login(PINZHEN);
  assert.equal(t.d.documentElement.classList.contains('fin-cs-readonly'), false);
  assert.equal(t.root().innerHTML, '');
  /* 換成一般帳號（營業處經理）：唯讀標記移除、唯讀畫面清空，重新跑原本 onShow（呼叫 fin_report_mine） */
  t.login({ name: '某處長', team: '北一處', jobTitle: '營業處經理' });
  assert.equal(t.d.documentElement.classList.contains('fin-cs-readonly'), false);
  assert.equal(t.root().hidden, true);
  assert.equal(t.root().innerHTML, '');
  t.d.dispatchEvent(new t.w.CustomEvent('skyfun-auth-ready'));
  await t.tick(60);
  assert.ok(t.calls.some((c) => /^fin_report_(mine|list_for_finance)$/.test(c[0])), '一般帳號照舊載入原本財會資料');
  /* 再換回唯讀帳號：重新只呼叫唯讀 RPC */
  const n = t.calls.length;
  t.login(CS_STAFF);
  await t.tick();
  assert.equal(t.d.documentElement.classList.contains('fin-cs-readonly'), true);
  assert.ok(t.calls.slice(n).every((c) => c[0] === 'fin_report_cs_readonly'));
  assert.equal(t.d.getElementById('fin-gauges').innerHTML, '', '前一位一般帳號的儀表板資料已清掉');
  /* 登出 */
  t.login(null);
  assert.equal(t.d.documentElement.classList.contains('fin-cs-readonly'), false);
  assert.equal(t.root().innerHTML, '');
  assert.deepEqual(t.errors.filter((e) => !/HTMLCanvasElement|scrollIntoView|not implemented/i.test(String(e && e.message || e))), []);
});

test('index.html：唯讀畫面容器、CSS 隱藏填單區、載入 fin-cs-readonly.js，快取版本號 -t256', () => {
  assert.match(INDEX, /<div id="fin-cs-readonly-root" class="bz-shell fin-cs-ro" hidden/);
  assert.match(INDEX, /html\.fin-cs-readonly #page-finance > \.fin-home-shell \{ display: none !important; \}/);
  /* T-256b 財會明細：fin-cs-readonly.js 改 -t256b-fin1 */
  assert.match(INDEX, /js\/fin-cs-readonly\.js\?v=20261229-t256b-fin1(-t279pd1)?(-payrename)?(-t281)?"/); /* T-279 預計出帳日期再加 -t279pd1；改名「出帳完成日」再加 -payrename；T-281 再加 -t281 */
  assert.ok(INDEX.indexOf('src="./js/fin-cs-readonly.js') > INDEX.indexOf('src="./js/fin-wizard.js'), '在 fin-wizard.js 之後載入');
  /* T-256b：toolbox-auth.js 後面加 -t256b（行政專區）再加 -fin1（財會明細）；fin-report.js 加 -t256bfin1 */
  /* T-126：fin-report.js 再加 -t126h1（案件歷程） */
  /* T-279：fin-report.js 再加 -t279pd1（預計出帳日期） */
  const SUFFIX = { 'toolbox-auth': '-t256b-fin1(?:-t281)?', 'fin-report': '-t256bfin1-t126h1(?:-t279pd[12])?(?:-payrename)?(?:-t281)?' };
  for (const f of ['toolbox-auth', 'fin-report', 'fin-wizard', 'complaint-desk', 'home-search']) {
    assert.match(INDEX, new RegExp('js/' + f + '\\.js\\?v=[^"]*-t256' + (SUFFIX[f] || '') + '"'), f);
  }
  /* T-256b：mgr-report 也載入 toolbox-auth.js，版本號與 index.html 一致 */
  assert.match(read('mgr-report/index.html'), /js\/toolbox-auth\.js\?v=[^"]*-t256-t256b-fin1(?:-t281)?"/);
  assert.match(FIN_RO, /var RPC = 'fin_report_cs_readonly';/);
  assert.ok(!/fin_report_(mine|list_for_finance|bo_|submit|address)/.test(FIN_RO.replace(/\/\*[\s\S]*?\*\//g, '')), '唯讀模組（程式碼，不含註解）不呼叫其他財會 RPC');
});

test('SQL 草稿：客服／財會 apply 與 rollback 存在且內容正確（只寫檔，未執行）', () => {
  const dir = path.join(WT, '..', 'sql');
  if (!fs.existsSync(path.join(dir, 't256-fin-apply.sql'))) return;
  const csA = fs.readFileSync(path.join(dir, 't256-cs-apply.sql'), 'utf8');
  const csR = fs.readFileSync(path.join(dir, 't256-cs-rollback.sql'), 'utf8');
  const finA = fs.readFileSync(path.join(dir, 't256-fin-apply.sql'), 'utf8');
  const finR = fs.readFileSync(path.join(dir, 't256-fin-rollback.sql'), 'utf8');
  for (const n of ['complaint_desk_scope', 'complaint_desk_save', 'complaint_desk_notify', 'complaint_desk_remind_preview', 'escrow_handover_scope']) {
    assert.match(csA, new RegExp('CREATE OR REPLACE FUNCTION public\\.' + n + '\\('));
    assert.match(csR, new RegExp('CREATE OR REPLACE FUNCTION public\\.' + n + '\\('));
  }
  assert.match(csA, /in \('陳品蓁'\)/);
  assert.ok(!/客滿部/.test(csA.replace(/^--.*$/gm, '')), '不放整個客滿部');
  assert.match(csR, /drop function if exists public\.cs_zone_extra_person\(text\);/);
  assert.match(finA, /create table if not exists public\.fin_report_cs_viewer_scopes/);
  assert.match(finA, /enable row level security/);
  assert.ok(!/insert into public\.fin_report_cs_viewer_scopes/i.test(finA), '初始不插入任何區域');
  assert.match(finA, /create or replace function public\.fin_report_cs_readonly\(p_token text, p_before_id bigint default null, p_limit integer default 300\)/);
  assert.ok(!/CREATE OR REPLACE FUNCTION public\.fin_report_(in_scope|can_touch)\(/.test(finA), '不改 in_scope／can_touch');
  for (const n of ['fin_report_submit', 'fin_report_submit_batch', 'fin_report_resubmit_edit', 'fin_report_delete_own', 'fin_report_prepare_upload',
    'fin_report_pause_stop', 'fin_report_leader_delete_duplicate', 'fin_report_finance_reject', 'fin_report_finance_set_files',
    'fin_report_finance_set_status', 'fin_report_bo_gate', 'fin_report_submit_receipt_endorse']) {
    const i = finA.indexOf('CREATE OR REPLACE FUNCTION public.' + n + '(');
    assert.ok(i > 0, n);
    const body = finA.slice(i, finA.indexOf('\n$function$', i));
    assert.match(body, /\nbegin\n  -- T-256[^\n]*\n  if public\.fin_report_cs_readonly_user\(public\.admin_qa_user_id\(p_token\)\) then/, n + ' 開頭阻擋');
    assert.match(finR, new RegExp('CREATE OR REPLACE FUNCTION public\\.' + n + '\\('), n + ' 還原');
  }
  assert.match(finA, /'賴言甫'/);
  assert.match(finR, /drop table if exists public\.fin_report_cs_viewer_scopes;/);
  assert.match(finR, /drop function if exists public\.fin_report_cs_readonly\(text, bigint, integer\);/);
});
