/* T-256b（為倢 2026-12-29 16:21）「財會專區，客服要可以看到案件明細」
 * 客服（財會唯讀帳號）可點開自己區域的案件看完整明細與附件，仍唯讀；賴言甫不變；陳思蓓、陳品蓁仍完全不能進。
 * node --test test/t256b-fin-cs-detail.test.mjs
 *   - DOM 測試需要 jsdom（JSDOM_PATH 或可 require 的 jsdom）；沒有就略過。
 *   - SQL 測試讀 repo 外的 ../sql/t256b-fin-cs-detail-*.sql 與 ../live-fin-cs.sql；檔案不存在就略過。 */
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
const MERGE = read('js/fin-addr-merge.js');

let JSDOM = null;
for (const p of [process.env.JSDOM_PATH, 'jsdom', '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom']) {
  if (!p) continue;
  try { ({ JSDOM } = require(p)); break; } catch (_) { JSDOM = null; }
}
const NO_DOM = !JSDOM && '缺少 jsdom';

/* ---------- 實際執行 toolbox-auth.js 的權限函式與 RPC 攔截 ---------- */
const SLICE_START = AUTH.indexOf('  /** 全區開通：');
const SLICE_END = AUTH.indexOf('  function applySupabaseSession(');
const GUARD_START = AUTH.indexOf('  /** T-256：財會唯讀使用者只能呼叫唯讀 RPC');
const GUARD_END = AUTH.indexOf('  async function rpc(name, args) {');
assert.ok(SLICE_START > 0 && SLICE_END > SLICE_START, '找得到權限函式區段');
assert.ok(GUARD_START > 0 && GUARD_END > GUARD_START, '找得到唯讀 RPC 攔截區段');
const FNS = ['canEnterFinanceZone', 'isFinanceCsReadonly', 'isFinanceZoneDenied', 'syncAdminZoneEntry', 'assertFinCsReadonlyRpc'];
const factory = new Function('window', 'document',
  'let session = null;\nconst $ = (id) => document.getElementById(id);\n' +
  AUTH.slice(GUARD_START, GUARD_END) + AUTH.slice(SLICE_START, SLICE_END) +
  '\nreturn { setSession(s) { session = s; }, getSession() { return session; }, ' + FNS.join(', ') + ' };');
const NODOM = { getElementById() { return null; }, querySelectorAll() { return []; }, documentElement: { classList: { toggle() {} } } };
const sessionOf = (u) => (u ? { user: Object.assign({ id: 'U-' + u.name }, u), supabaseUser: u, supabaseToken: 'tok-' + u.name } : null);
function asUser(user, win, docu) {
  const f = factory(win || {}, docu || NODOM);
  f.setSession(sessionOf(user));
  return f;
}

const CS_STAFF = { name: '某客服', team: '客服部', jobTitle: '客服專員' };
const CS_OTHER = { name: '唐郁琳', team: '客服部', jobTitle: '' };
const LAI = { name: '賴言甫', team: '客服部', jobTitle: '副理' };
const SIBEI = { name: '陳思蓓', team: '客服部', jobTitle: '' };
const PINZHEN = { name: '陳品蓁', team: '客滿部', jobTitle: '專員' };
const DETAIL = 'fin_report_cs_readonly_detail';

/* 其他財會讀取／寫入 RPC：唯讀帳號仍一律擋 */
const OTHER_FIN_RPCS = ['fin_report_get_for_edit', 'fin_report_mine', 'fin_report_list_for_finance', 'fin_report_submit',
  'fin_report_resubmit_edit', 'fin_report_prepare_upload', 'fin_report_finance_set_files', 'fin_report_finance_set_status',
  'fin_report_bo_set_files', 'fin_report_bo_set_status', 'fin_report_bo_delete', 'fin_report_delete_own', 'fin_report_admin_delete',
  'fin_report_pause_stop', 'fin_report_leader_delete_duplicate', 'fin_report_finance_reject', 'fin_report_bo_list',
  /* 名稱相近但不是本次 RPC：不放行（精確比對） */
  'fin_report_cs_readonly_details', 'fin_report_cs_readonly_detail_v2', 'fin_report_cs_readonly_detail ', 'Fin_report_cs_readonly_detail'];

test('RPC 攔截：唯讀客服只多放行 fin_report_cs_readonly_detail（精確名稱）；其他財會讀取與寫入照舊擋下', () => {
  for (const u of [CS_STAFF, CS_OTHER]) {
    const f = asUser(u);
    assert.equal(f.isFinanceCsReadonly(), true, u.name + ' 唯讀');
    assert.doesNotThrow(() => f.assertFinCsReadonlyRpc(DETAIL), u.name);
    assert.doesNotThrow(() => f.assertFinCsReadonlyRpc('fin_report_cs_readonly'), u.name + ' 列表照舊');
    for (const n of OTHER_FIN_RPCS.filter((x) => x.indexOf('fin_report_') === 0)) {
      assert.throws(() => f.assertFinCsReadonlyRpc(n), (e) => e.code === 'FIN_CS_READONLY', u.name + ' ' + n);
    }
  }
  assert.match(AUTH, /const FIN_CS_READONLY_DETAIL_RPC = 'fin_report_cs_readonly_detail';/);
  assert.match(AUTH, /if \(n === FIN_CS_READONLY_RPC \|\| n === FIN_CS_READONLY_DETAIL_RPC\)/);
  const rpcSrc = AUTH.slice(GUARD_END, GUARD_END + 200);
  assert.match(rpcSrc, /async function rpc\(name, args\) \{\n    assertFinCsReadonlyRpc\(name\);/, 'skyfunAuth.rpc 第一行就攔截');
});

test('排除人員：陳思蓓、陳品蓁 呼叫明細 RPC 前端就擋（FIN_ZONE_DENIED），也不能進財會專區', () => {
  for (const u of [SIBEI, PINZHEN]) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone(), false, u.name);
    assert.equal(f.isFinanceCsReadonly(), false, u.name);
    assert.equal(f.isFinanceZoneDenied(), true, u.name);
    for (const n of [DETAIL, 'fin_report_cs_readonly', 'fin_report_mine']) {
      assert.throws(() => f.assertFinCsReadonlyRpc(n), (e) => e.code === 'FIN_ZONE_DENIED', u.name + ' ' + n);
    }
  }
});

test('賴言甫：權限不變（不是唯讀、照舊可呼叫原財會 RPC、不走唯讀畫面）', () => {
  const f = asUser(LAI);
  assert.equal(f.isFinanceCsReadonly(), false);
  assert.equal(f.isFinanceZoneDenied(), false);
  assert.equal(f.canEnterFinanceZone(), true);
  for (const n of ['fin_report_mine', 'fin_report_list_for_finance', 'fin_report_get_for_edit']) {
    assert.doesNotThrow(() => f.assertFinCsReadonlyRpc(n), n);
  }
});

/* ---------- jsdom：fin-report.js＋fin-wizard.js＋fin-cs-readonly.js ---------- */
function finDom(user, rpcImpl, opt) {
  opt = opt || {};
  const frag = INDEX.slice(INDEX.indexOf('<div id="page-finance"'), INDEX.indexOf('<div id="page-fin-report"'));
  const dom = new JSDOM('<!doctype html><html><body>' + frag + '</body></html>', { url: 'https://toolbox.test/?page=finance', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const errors = [];
  w.addEventListener('error', (e) => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  const calls = [];
  const f = asUser(user, w, w.document);
  const auth = {
    getToken: () => (f.getSession() ? f.getSession().supabaseToken : ''),
    getUser: () => (f.getSession() ? f.getSession().user : null),
    rpc: async (name, args) => {
      f.assertFinCsReadonlyRpc(name);
      calls.push([name, args]);
      return rpcImpl(name, args);
    }
  };
  FNS.forEach((n) => { if (typeof f[n] === 'function' && !auth[n]) auth[n] = f[n]; });
  w.skyfunAuth = auth;
  if (opt.r2) w.ToolboxR2 = opt.r2;
  w.showPage = () => {};
  w.alert = () => {};
  w.confirm = () => false;
  w.eval(MERGE);
  w.eval(FIN);
  w.eval(FIN_WIZ);
  w.eval(FIN_RO);
  const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const login = (u) => { f.setSession(sessionOf(u)); f.syncAdminZoneEntry(); };
  f.syncAdminZoneEntry();
  const root = () => w.document.getElementById('fin-cs-readonly-root');
  const panel = () => root().querySelector('[data-fin-cs-ro-detail]');
  return { w, d: w.document, calls, errors, tick, f, login, root, panel };
}
const realErrors = (t) => t.errors.filter((e) => !/HTMLCanvasElement|scrollIntoView|not implemented/i.test(String(e && e.message || e)));

const SUPA_FILE = 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/u1/a.pdf';
const SUPA_IMG = 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/u1/b.jpg';
const SUPA_FIN = 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/fin-report/finance/c.xlsx';
const LIST = { ok: true, configured: true, offices: ['北一處'], areas: ['北區'], hasMore: false, nextBeforeId: null,
  rows: [
    { id: 11, office: '北一處', issueType: '止付通知', item: '止付', status: 'rejected', rejectReason: '缺附件', address: '台北市中正區1號', fullName: '王小明' },
    { id: 9, office: '北一處', issueType: '金流明細表調閱申請', status: 'closed', address: '台北市中正區2號', fullName: '李小華' },
    { id: 7, office: '北一處', issueType: '金流明細表調閱申請', status: 'processing', address: '台北市中正區3號', fullName: '李小華' }
  ] };
const ROW9 = {
  id: 9, createdAt: '2026-12-20T02:00:00Z', userName: 'lee', fullName: '李小華', office: '北一處', area: '北區',
  issueType: '金流明細表調閱申請', status: 'closed', rejectReason: '缺簽名', rejectedAt: '2026-12-21T02:00:00Z', rejectedBy: '財務甲',
  reviewNote: '已提供<script>alert(1)</script>', handledAt: '2026-12-22T03:00:00Z', handledBy: '財務乙',
  payload: {
    address: '台北市中正區2號<img src=x onerror=alert(1)>',
    landlord: '房東A', tenant: '房客B', note: '請協助"調閱"\'x\'',
    mysteryField: '未知欄位內容',
    nestedThing: { foo: 'bar', when: '2026-12-01T00:00:00Z' },
    leaseStart: '2026-01-01',
    resubmittedAt: '2026-12-21T05:00:00Z',
    editHistory: [{ at: '2026-12-21T05:00:00Z', by: '李小華', rejectReason: '缺簽名', note: '補簽名', changed: [{ key: 'tenant', from: '房客A', to: '房客B' }], addedFiles: 1, removedFiles: 0 }],
    statusResetLog: [{ at: '2026-12-22T01:00:00Z', from: 'processing', by: '財務乙', note: '重新確認' }],
    companyCompare: { skipped: true, skippedReason: '免比對' }
  },
  files: [
    { id: 1, name: '申請書<b>.pdf', kind: 'file', url: SUPA_FILE },
    { id: 2, name: '照片.jpg', kind: 'image', url: SUPA_IMG },
    { id: 3, name: '惡意', kind: 'file', url: 'javascript:alert(1)' },
    { id: 4, name: '明碼', kind: 'file', url: 'http://example.com/a.pdf' }
  ],
  financeFiles: [{ id: 5, name: '金流明細.xlsx', kind: 'file', url: SUPA_FIN }]
};

function detailRpc(map) {
  return (name, args) => {
    if (name === 'fin_report_cs_readonly') return LIST;
    if (name === DETAIL) return typeof map === 'function' ? map(args) : map[args.p_id];
    throw new Error('unexpected ' + name);
  };
}

test('明細：點案件呼叫唯讀明細 RPC，顯示中文標籤、處理／退件／補件資訊、未知欄位、送件與財會附件；內容全部跳脫', { skip: NO_DOM }, async () => {
  const t = finDom(CS_STAFF, detailRpc({ 9: { ok: true, configured: true, row: ROW9 } }));
  t.w.FinReport.onShow();
  await t.tick();
  assert.equal(t.panel(), null, '一開始不載入明細');
  t.root().querySelector('[data-fin-cs-ro-open="9"]').click();
  assert.match(t.panel().textContent, /載入案件明細中/);
  await t.tick();
  assert.deepEqual(t.calls.map((c) => c[0]), ['fin_report_cs_readonly', DETAIL]);
  assert.equal(JSON.stringify(t.calls[1][1]), JSON.stringify({ p_token: 'tok-某客服', p_id: 9 }), '只帶 token 與案件編號');
  const p = t.panel();
  const txt = p.textContent;
  for (const s of ['基本資訊', '#9', '金流明細表調閱申請', '已結案', '北一處', '北區', '李小華',
    '處理／退件／補件資訊', '處理人', '財務乙', '通過備註', '前次退件原因', '缺簽名', '前次退件人', '財務甲', '最近補件時間',
    '補件紀錄', '修改欄位', '「房客A」→「房客B」', '新增附件 1 個', '退回待處理紀錄', '原狀態：處理中', '重新確認',
    '表單內容', '物件地址', '房東', '房東A', '房客B', '公司系統比對', '免比對',
    '其他欄位', 'mysteryField', '未知欄位內容', 'foo：bar', '2026-01-01',
    '送件附件', '申請書<b>.pdf', '照片.jpg', '附件網址無效', '財會附件（財務提供檔案）', '金流明細.xlsx']) {
    assert.ok(txt.includes(s), '應顯示：' + s);
  }
  assert.ok(!/\[object Object\]/.test(txt), '不出現 [object Object]');
  assert.equal(p.querySelector('script, b, img[onerror], [onerror]'), null, '內容有跳脫');
  assert.ok(txt.includes('<script>alert(1)</script>'), '原文以文字呈現');
  /* 附件：只允許 https；javascript:／http: 不產生連結 */
  const hrefs = [...p.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
  assert.ok(hrefs.length >= 6);
  assert.ok(hrefs.every((h) => /^https:\/\//.test(h)), hrefs.join(' '));
  assert.ok(!hrefs.some((h) => /javascript:|^http:/.test(h)));
  assert.ok(hrefs.includes(SUPA_FILE), '可開啟');
  assert.ok(hrefs.some((h) => h.startsWith(SUPA_FILE + '?download=')), '可下載');
  assert.ok(hrefs.includes(SUPA_FIN), '財會附件可開啟');
  p.querySelectorAll('a[target="_blank"]').forEach((a) => assert.match(a.getAttribute('rel'), /noopener/));
  assert.equal(p.querySelector('img.fin-cs-ro-thumb').getAttribute('src'), SUPA_IMG);
  /* 唯讀：沒有任何寫入元件 */
  assert.equal(p.querySelectorAll('button, form, input, textarea, select').length, 0, '明細內沒有按鈕／表單');
  assert.deepEqual([...t.root().querySelectorAll('button')].map((b) => b.getAttribute('data-fin-cs-ro-open')), ['11', '9', '7']);
  /* 點明細內不收合；再點同一件收合 */
  p.querySelector('a').dispatchEvent(new t.w.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.ok(t.panel());
  t.root().querySelector('[data-fin-cs-ro-open="9"]').click();
  assert.equal(t.panel(), null);
  assert.equal(t.calls.length, 2, '收合不再呼叫');
  assert.deepEqual(realErrors(t), []);
});

test('明細：財會附件沿用既有顯示條件（已結案才顯示）；未結案即使伺服器多回也不顯示', { skip: NO_DOM }, async () => {
  const row7 = Object.assign({}, ROW9, { id: 7, status: 'processing', financeFiles: [{ id: 6, name: '不該出現.xlsx', url: SUPA_FIN }] });
  const t = finDom(CS_STAFF, detailRpc({ 7: { ok: true, configured: true, row: row7 } }));
  t.w.FinReport.onShow();
  await t.tick();
  t.root().querySelector('[data-fin-cs-ro-id="7"] .fin-cs-ro-meta').click();
  await t.tick();
  const txt = t.panel().textContent;
  assert.match(txt, /案件結案後才會顯示財會附件/);
  assert.ok(!txt.includes('不該出現'));
  assert.match(txt, /財務備註/, '未結案時 reviewNote 標成財務備註');
  assert.deepEqual(realErrors(t), []);
});

test('明細：測試站／正式站經 R2 Worker 開啟與下載；Worker 轉換結果不是 https 時退回原網址', { skip: NO_DOM }, async () => {
  const W = 'https://skyfun-toolbox-files.dahwork123.workers.dev/f/fin-report/';
  const r2 = {
    readUrl: (u) => (u === SUPA_IMG ? 'javascript:alert(1)' : W + u.split('/fin-report/')[1]),
    downloadUrl: (u, n) => W + u.split('/fin-report/')[1] + '?download=' + encodeURIComponent(n)
  };
  const t = finDom(CS_STAFF, detailRpc({ 9: { ok: true, configured: true, row: ROW9 } }), { r2 });
  t.w.FinReport.onShow();
  await t.tick();
  t.root().querySelector('[data-fin-cs-ro-open="9"]').click();
  await t.tick();
  const hrefs = [...t.panel().querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
  assert.ok(hrefs.includes(W + 'u1/a.pdf'));
  assert.ok(hrefs.includes(W + 'finance/c.xlsx'));
  assert.ok(hrefs.some((h) => h.startsWith(W + 'u1/a.pdf?download=')));
  assert.ok(hrefs.includes(SUPA_IMG), '轉換結果不安全 → 用原 https 網址');
  assert.ok(hrefs.every((h) => /^https:\/\//.test(h)));
  assert.deepEqual(realErrors(t), []);
});

test('明細：SQL 尚未套用（PGRST202）→ 顯示「明細功能尚未啟用」，不報錯、不改呼叫其他 RPC、列表照常', { skip: NO_DOM }, async () => {
  const t = finDom(CS_STAFF, detailRpc(() => {
    const e = new Error('Could not find the function public.fin_report_cs_readonly_detail(p_id, p_token) in the schema cache');
    e.code = 'PGRST202';
    throw e;
  }));
  t.w.FinReport.onShow();
  await t.tick();
  t.root().querySelector('[data-fin-cs-ro-open="11"]').click();
  await t.tick();
  assert.match(t.panel().textContent, /明細功能尚未啟用/);
  assert.equal(t.panel().querySelector('[data-fin-cs-ro-detail-msg]').getAttribute('data-fin-cs-ro-detail-msg'), 'disabled');
  assert.deepEqual(t.calls.map((c) => c[0]), ['fin_report_cs_readonly', DETAIL], '不改呼叫 fin_report_get_for_edit 等其他 RPC');
  assert.deepEqual([...t.root().querySelectorAll('[data-fin-cs-ro-id]')].map((x) => x.getAttribute('data-fin-cs-ro-id')), ['11', '9', '7'], '列表照常');
  assert.deepEqual(realErrors(t), []);
});

test('明細：伺服器拒絕（區域外 not_found、forbidden、login、未設定區域、網路錯誤）→ 友善訊息、不顯示任何內容', { skip: NO_DOM }, async () => {
  const cases = [
    [{ ok: false, code: 'not_found', error: 'x' }, /找不到此案件，或不在你的負責區域/],
    [{ ok: false, code: 'forbidden', error: 'x' }, /此帳號不能查看財會案件明細/],
    [{ ok: false, code: 'login', error: 'x' }, /請重新登入/],
    [{ ok: true, configured: false }, /尚未設定負責區域/],
    [{ ok: true, configured: true, row: { id: 999, payload: {} } }, /明細載入失敗/],
    [null, /明細載入失敗/],
    ['throw', /明細載入失敗/]
  ];
  for (const [reply, re] of cases) {
    const t = finDom(CS_STAFF, detailRpc(() => { if (reply === 'throw') throw new Error('network'); return reply; }));
    t.w.FinReport.onShow();
    await t.tick();
    t.root().querySelector('[data-fin-cs-ro-open="11"]').click();
    await t.tick();
    assert.match(t.panel().textContent, re, JSON.stringify(reply));
    assert.equal(t.panel().querySelector('[data-fin-cs-ro-sec]'), null, '不顯示明細內容');
    assert.deepEqual(realErrors(t), []);
  }
});

test('明細：登出／換人時清除明細；進行中的明細請求回來時已換人或改開別件就丟棄', { skip: NO_DOM }, async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const t = finDom(CS_STAFF, async (name, args) => {
    if (name === 'fin_report_cs_readonly') return LIST;
    if (args.p_id === 11) { await slow; return { ok: true, configured: true, row: Object.assign({}, ROW9, { id: 11, payload: { address: '甲的機密' } }) }; }
    return { ok: true, configured: true, row: ROW9 };
  });
  const st = t.w.FinCsReadonly._test.state;
  t.w.FinReport.onShow();
  await t.tick();
  /* 1. 開 11（慢）→ 改開 9 → 11 回來時被丟棄 */
  t.root().querySelector('[data-fin-cs-ro-open="11"]').click();
  t.root().querySelector('[data-fin-cs-ro-open="9"]').click();
  await t.tick();
  assert.equal(st.detail.id, 9);
  release();
  await t.tick();
  assert.equal(st.detail.id, 9);
  assert.ok(!t.root().textContent.includes('甲的機密'));
  assert.match(t.panel().textContent, /金流明細表調閱申請/);
  /* 2. 登出 → 明細清空、畫面清空 */
  t.login(null);
  await t.tick();
  assert.equal(st.detail.id, 0);
  assert.equal(st.detail.row, null);
  assert.equal(t.root().innerHTML, '');
  assert.deepEqual(realErrors(t), []);
});

test('明細：換人途中回來的舊請求丟棄，不顯示前一位的案件', { skip: NO_DOM }, async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const t = finDom(CS_STAFF, async (name, args) => {
    if (name === 'fin_report_cs_readonly') return LIST;
    if (args.p_token === 'tok-某客服') { await slow; return { ok: true, configured: true, row: Object.assign({}, ROW9, { payload: { address: '前一位的機密' } }) }; }
    return { ok: false, code: 'not_found' };
  });
  const st = t.w.FinCsReadonly._test.state;
  t.w.FinReport.onShow();
  await t.tick();
  t.root().querySelector('[data-fin-cs-ro-open="9"]').click();
  t.login(CS_OTHER);
  await t.tick();
  release();
  await t.tick();
  assert.equal(st.detail.row, null);
  assert.ok(!t.root().textContent.includes('前一位的機密'));
  assert.deepEqual(realErrors(t), []);
});

test('fin-cs-readonly.js：只呼叫列表與明細兩個唯讀 RPC；沒有任何寫入 RPC 名稱', () => {
  const code = FIN_RO.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const names = [...new Set(code.match(/fin_report_[a-z_]+/g) || [])].sort();
  assert.deepEqual(names, ['fin_report_cs_readonly', 'fin_report_cs_readonly_detail']);
  assert.match(FIN_RO, /var DETAIL_RPC = 'fin_report_cs_readonly_detail';/);
  assert.match(FIN_RO, /a\.rpc\(DETAIL_RPC, \{ p_token: token\(\), p_id: id \}\)/);
});

test('index.html：快取版本號更新（toolbox-auth／fin-report／fin-cs-readonly）與明細樣式', () => {
  /* T-279：fin-cs-readonly.js、fin-report.js 再加 -t279pd1（預計出帳日期） */
  /* 為倢 12/31 12:43 改名「出帳完成日」：再加 -payrename */
  assert.ok(INDEX.includes('./js/fin-cs-readonly.js?v=20261229-t256b-fin1-t279pd1-payrename-t281"'));
  /* T-126：fin-report.js 再加 -t126h1（案件歷程） */
  assert.ok(INDEX.includes('./js/fin-report.js?v=20261223-rel1223b-t216-t244-t256-t256bfin1-t126h1-t279pd2-payrename-t281"'));
  assert.ok(INDEX.includes('./js/toolbox-auth.js?v=20261218-finmgr1-csb1-stab1-20261224-t230-t256-t256b-fin1-t281"'));
  assert.ok(read('mgr-report/index.html').includes('../js/toolbox-auth.js?v=20261218-finmgr1-csb1-stab1-20261224-t230-t256-t256b-fin1-t281"'));
  assert.match(INDEX, /\.fin-cs-ro \.fin-cs-ro-detail \{/);
  assert.match(FIN, /csReadonlyView: Object\.freeze\(\{/, 'fin-report.js 匯出純顯示工具');
});

/* ---------- SQL（repo 外；不存在就略過） ---------- */
const SQL_DIR = path.join(WT, '..', 'sql');
const APPLY = path.join(SQL_DIR, 't256b-fin-cs-detail-apply.sql');
const ROLLBACK = path.join(SQL_DIR, 't256b-fin-cs-detail-rollback.sql');
const LIVE = path.join(WT, '..', 'live-fin-cs.sql');
const NO_SQL = !fs.existsSync(APPLY) && '找不到 ../sql/t256b-fin-cs-detail-apply.sql';
const stripSqlComments = (s) => s.replace(/--[^\n]*/g, '');

function detailBody() {
  const a = fs.readFileSync(APPLY, 'utf8');
  const i = a.indexOf('create or replace function public.fin_report_cs_readonly_detail(');
  const j = a.indexOf('$function$;', i);
  assert.ok(i > 0 && j > i);
  return a.slice(i, j);
}

test('SQL：只新增一個唯讀函式，不改其他財會函式；PUBLIC 不可執行、anon／authenticated／service_role 可執行', { skip: NO_SQL }, () => {
  const a = stripSqlComments(fs.readFileSync(APPLY, 'utf8'));
  const created = a.match(/create\s+or\s+replace\s+function\s+public\.[a-z_]+/gi) || [];
  assert.deepEqual(created.map((x) => x.split('public.')[1]), ['fin_report_cs_readonly_detail']);
  assert.ok(!/\b(alter|drop|truncate)\b/i.test(a), '不 alter／drop／truncate');
  assert.ok(!/\b(insert\s+into|update\s+public\.|delete\s+from)\b/i.test(a), '沒有任何寫入');
  assert.ok(!/fin_report_get_for_edit|fin_report_row_json/.test(a), '不呼叫、不開放 get_for_edit 等其他 RPC');
  assert.match(a, /create or replace function public\.fin_report_cs_readonly_detail\(p_token text, p_id bigint\)\n returns json\n language plpgsql\n stable\n security definer\n set search_path to 'public'/);
  assert.match(a, /revoke all on function public\.fin_report_cs_readonly_detail\(text, bigint\) from public;/);
  assert.match(a, /grant execute on function public\.fin_report_cs_readonly_detail\(text, bigint\) to anon, authenticated, service_role;/);
  const r = stripSqlComments(fs.readFileSync(ROLLBACK, 'utf8'));
  assert.deepEqual((r.match(/\b(drop|create|alter|revoke|grant|insert|update|delete)\b[^\n;]*/gi) || []),
    ['drop function if exists public.fin_report_cs_readonly_detail(text, bigint)'], 'rollback 只移除本次新增的函式');
});

test('SQL：每次依序驗證 登入 → 排除名單 → 唯讀身分 → 負責區域 → 案件在區域內，才回傳明細（區域外回 not_found）', { skip: NO_SQL }, () => {
  const b = stripSqlComments(detailBody());
  const at = (re) => { const m = b.search(re); assert.ok(m > 0, String(re)); return m; };
  const iLogin = at(/if v_uid is null then\s+return json_build_object\('ok', false, 'code', 'login'/);
  const iDenied = at(/if public\.fin_report_cs_finance_denied\(v_uid\) then\s+return json_build_object\('ok', false, 'code', 'forbidden'/);
  const iRo = at(/if not public\.fin_report_cs_readonly_user\(v_uid\) then\s+return json_build_object\('ok', false, 'code', 'forbidden'/);
  const iScope = at(/from public\.fin_report_cs_viewer_scopes s\s+where s\.account_id = v_uid;/);
  const iCfg = at(/if cardinality\(v_offices\) = 0 and cardinality\(v_areas\) = 0 then\s+return json_build_object\('ok', true, 'configured', false/);
  const iMatch = at(/if not found or not coalesce\(public\.fin_report_cs_readonly_match\(r, v_offices, v_areas, v_admins\), false\) then\s+return json_build_object\('ok', false, 'code', 'not_found'/);
  const iRow = at(/'row', json_build_object\(/);
  assert.ok(iLogin < iDenied && iDenied < iRo && iRo < iScope && iScope < iCfg && iCfg < iMatch && iMatch < iRow, '檢查順序');
  /* 只有一個地方回傳 row，且在區域檢查之後 */
  assert.equal((b.match(/'row'/g) || []).length, 1);
  /* fin_reports 只讀一次（依 id），之後只用已通過區域檢查的 r */
  assert.equal((b.match(/from public\.fin_reports\b/g) || []).length, 1);
  assert.match(b, /select \* into r from public\.fin_reports where id = p_id;/);
  /* 附件 url 只回 https */
  assert.equal((b.match(/~\* '\^https:\/\/'/g) || []).length, 2);
  /* 財會附件沿用既有規則：已結案才提供 */
  assert.match(b, /'financeFiles', case when v_status = 'closed' then/);
  assert.ok(!/lineError|line_error|line_recipients/.test(b), '不回 LINE 技術欄位');
});

test('SQL：負責區域與代送行政的整理規則與正式 DB 的 fin_report_cs_readonly 完全相同', { skip: (NO_SQL || (!fs.existsSync(LIVE) && '找不到 ../live-fin-cs.sql')) }, () => {
  const live = fs.readFileSync(LIVE, 'utf8');
  const li = live.indexOf('CREATE OR REPLACE FUNCTION public.fin_report_cs_readonly(text');
  const fi = live.indexOf('CREATE OR REPLACE FUNCTION public.fin_report_cs_readonly(p_token text');
  const listBody = live.slice(fi > 0 ? fi : li, live.indexOf('$function$', live.indexOf('$function$', fi) + 1));
  assert.match(live, /-- ACL: postgres=X\/postgres;anon=X\/postgres;authenticated=X\/postgres;service_role=X\/postgres\nCREATE OR REPLACE FUNCTION public\.fin_report_cs_readonly\(/, '正式 DB 列表 ACL（本次比照）');
  const norm = (s) => stripSqlComments(s).replace(/\s+/g, ' ').trim();
  const scopeOf = (s) => {
    const n = norm(s);
    const a = n.indexOf('select coalesce(array( select distinct regexp_replace(x');
    const z = n.indexOf('end loop;', a);
    assert.ok(a > 0 && z > a, '找得到區域整理區段');
    return n.slice(a, z).replace(/if cardinality\(v_offices\) = 0 and cardinality\(v_areas\) = 0 then .*? end if;/, '<cfg>');
  };
  assert.equal(scopeOf(detailBody()), scopeOf(listBody));
  assert.match(norm(listBody), /public\.fin_report_cs_readonly_match\(r, v_offices, v_areas, v_admins\)/, '列表與明細同一個 match');
});
