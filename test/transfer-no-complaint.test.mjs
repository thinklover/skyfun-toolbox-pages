/* T-162 處長代管案件移轉：此案件無客訴＋顧關表比對
 * node --test test/transfer-no-complaint.test.mjs   （TNC_WT 可指定工作目錄；需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.TNC_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');

/* ---- API 模組（_config.js 不進版控 → 複製到暫存目錄並放假設定） ---- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tnc-'));
fs.mkdirSync(path.join(tmp, 'api'));
fs.writeFileSync(path.join(tmp, '_config.js'), "export const SUPABASE_URL='https://example.supabase.co'; export const SUPABASE_ANON_KEY='anon-test';\n");
fs.copyFileSync(path.join(WT, 'functions/api/crm-complaints.js'), path.join(tmp, 'api/crm-complaints.js'));
const api = await import(pathToFileURL(path.join(tmp, 'api/crm-complaints.js')).href);

const HDR = '"結案\n(完成請打勾)","日期","客服專員","房東姓名","房客姓名","案件地址","反映事項類別","反映事項內容","案件級別","營業處\n(業務用)","處長姓名\n(業務用)","處理負責人\n(業務用)","處理結案方式\n(業務用)","時間","結案時間"';
function row(closed, date, addr, cat, content, level) {
  return [closed, date, '客服甲', '房東乙', '房客丙', addr, cat, content, level, '桃一處', '處長丁', '負責戊', '', '', '']
    .map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',');
}
const TAB_A = [HDR, row('TRUE', '1/2', '臺北市信義區松仁路1號', '修繕問題', 'x', 'C級')].join('\n');
const TAB_C = [HDR,
  row('TRUE', '1/5', '桃園市桃園區大興西路二段55號四樓之3', '修繕問題', '已結案', 'C級'),
  row('FALSE', '2/1', '桃園市桃園區大興西路2段55號4樓之3', '繳租問題', '房客說"<img src=x onerror=alert(1)>"', 'B級'),
  row('', '3/1', '桃園市桃園區大興西路二段５５號４Ｆ－３', '噪音', '多行\n內容', 'A級'),
  row('FALSE', '3/2', '', '沒地址', '略過', 'C級'),
  row('FALSE', '3/3', '桃園市中壢區中正路100號', '其他', 'y'.repeat(300), 'C級')
].join('\n');
function sheetFetch(mapOverride) {
  return async (url) => {
    const tab = decodeURIComponent(url.split('sheet=')[1]);
    const map = Object.assign({ 'A台北': TAB_A, 'C桃園': TAB_C }, mapOverride || {});
    const body = map[tab] != null ? map[tab] : TAB_A; /* gviz：不存在分頁回第一個分頁 */
    return new Response(body, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8' } });
  };
}
const okAuth = async () => new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 });
const noAuth = async () => new Response(JSON.stringify({ ok: false, error: '僅處長' }), { status: 200 });
const req = (method, auth, q) => new Request('https://x.test/api/crm-complaints' + (q || ''), { method, headers: auth ? { Authorization: auth } : {} });

test('API：非 GET 405、沒 token 401、沒權限 403', async () => {
  api._resetMemo();
  assert.equal((await api.handle(req('POST', 'Bearer abcdefghij'), {}, { authFetch: okAuth, sheetFetch: sheetFetch() })).status, 405);
  assert.equal((await api.handle(req('GET'), {}, { authFetch: okAuth, sheetFetch: sheetFetch() })).status, 401);
  assert.equal((await api.handle(req('GET', 'Basic abc'), {}, { authFetch: okAuth, sheetFetch: sheetFetch() })).status, 401);
  assert.equal((await api.handle(req('GET', 'Bearer abcdefghij'), {}, { authFetch: noAuth, sheetFetch: sheetFetch() })).status, 403);
});

test('API：只回未結案、有地址的列，不回房東房客；不存在分頁不重複算', async () => {
  api._resetMemo();
  const res = await api.handle(req('GET', 'Bearer abcdefghij'), {}, { authFetch: okAuth, sheetFetch: sheetFetch() });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.openCount, 3);
  assert.equal(j.scanned, 5); /* A 1 + C 4（沒地址的不算） */
  assert.equal(j.items.length, 3);
  assert.ok(j.items.every((it) => it.tab === 'C桃園'));
  assert.ok(j.items.every((it) => !('landlord' in it) && !JSON.stringify(it).includes('房東乙') && !JSON.stringify(it).includes('房客丙')));
  assert.ok(j.items.find((it) => it.date === '3/3').content.length <= 161);
  assert.equal(j.items.find((it) => it.date === '3/1').content, '多行 內容');
  assert.equal(j.partial, true);
  assert.equal(j.tabs.filter((t) => t.error === '找不到分頁').length, 11);
  assert.equal(api.isClosed('true'), true);
  assert.equal(api.isClosed('FALSE'), false);
  assert.equal(api.isClosed(''), false);
  /* 第二次走記憶體快取 */
  const j2 = await (await api.handle(req('GET', 'Bearer abcdefghij'), {}, { authFetch: okAuth, sheetFetch: async () => { throw new Error('should cache'); } })).json();
  assert.equal(j2.cached, true);
});

test('API：讀不到（HTML 登入頁）回 502 且不給假資料', async () => {
  api._resetMemo();
  const f = async () => new Response('<html><body>Sign in</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  const res = await api.handle(req('GET', 'Bearer abcdefghij', '?refresh=1'), {}, { authFetch: okAuth, sheetFetch: f });
  assert.equal(res.status, 502);
  const j = await res.json();
  assert.equal(j.ok, false);
  assert.equal(j.items.length, 0);
});

test('API：CSV 解析（引號、換行、跳脫）', () => {
  const r = api.parseCsv('"a,b","c""d"\n"e\nf",g\r\nh,');
  assert.deepEqual(r, [['a,b', 'c"d'], ['e\nf', 'g'], ['h', '']]);
});

/* ---- 前端 ---- */
const JS = fs.readFileSync(path.join(WT, 'js/biz-escrow-handover.js'), 'utf8');
function makeDom(opts) {
  const o = opts || {};
  const dom = new JSDOM('<!doctype html><div id="page-biz-mgr-case-transfer"><div id="bze-root"></div></div>', { runScripts: 'outside-only', url: 'https://skyfun-toolbox-preview.pages.dev/' });
  const w = dom.window;
  const calls = [];
  w.skyfunAuth = {
    getToken: () => 'tok-test-123',
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'escrow_handover_list') return { ok: true, items: o.items || [] };
      if (name === 'escrow_handover_set') return o.setReply ? o.setReply(args) : { ok: true, item: Object.assign({ caseKey: args.p_case_key, manager: args.p_manager, noComplaint: false }, { [args.p_field]: args.p_value }) };
      return null;
    }
  };
  const crm = o.crm;
  w.fetch = async (url, init) => {
    calls.push(['fetch', String(url), init || {}]);
    if (o.fetchHook) { const r = await o.fetchHook(String(url), init || {}); if (r) return r; }
    if (String(url).indexOf('escrow-cases') >= 0) {
      return { ok: true, status: 200, json: async () => ({ ok: true, me: '處長丁', isManager: true, all: false, managers: [], cases: o.cases || [], fetchedAt: '2026-12-17T10:00:00Z' }) };
    }
    if (String(url).indexOf('crm-complaints') >= 0) {
      if (typeof crm === 'function') return crm(String(url), init || {});
      if (crm === 'fail') return { ok: false, status: 502, json: async () => ({ ok: false, error: '讀不到顧關表' }) };
      return { ok: true, status: 200, json: async () => crm };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  w.confirm = o.confirm || (() => true);
  w.eval(JS);
  return { w, calls };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 30));
/* 2026-12-18 版面：其餘勾選項目要點地址展開才會出現 → 測試先把每一列都展開 */
function expandAll(root) {
  const keys = Array.from(root.querySelectorAll('[data-bze-toggle]')).map((b) => b.getAttribute('data-bze-toggle'));
  for (const k of keys) {
    const b = Array.from(root.querySelectorAll('[data-bze-toggle]')).find((x) => x.getAttribute('data-bze-toggle') === k);
    if (b.getAttribute('aria-expanded') !== 'true') b.click();
  }
}
const detailOf = (row) => (row && row.nextElementSibling && row.nextElementSibling.matches('.bze-detail') ? row.nextElementSibling : null);
const CASES = [
  { caseKey: 'k1', manager: '處長丁', office: '桃一處', kind: '包租', address: '桃園市桃園區大興西路二段55號4樓之3', landlordName: 'L', tenantName: 'T', leaseStart: '2026-01-01', leaseEnd: '2027-01-01' },
  { caseKey: 'k2', manager: '處長丁', office: '桃一處', kind: '包租', address: '桃園市桃園區大興西路二段55號5樓', landlordName: 'L', tenantName: 'T', leaseStart: '2026-01-01', leaseEnd: '2027-01-01' },
  { caseKey: 'k3', manager: '處長丁', office: '桃一處', kind: '包租', address: '台北市大安區和平東路1號', landlordName: 'L', tenantName: 'T', leaseStart: '2026-01-01', leaseEnd: '2027-01-01' }
];
const CRM = {
  ok: true, source: '2026業務顧關表', scanned: 12978, openCount: 3, fetchedAt: '2026-12-17T10:00:00Z', partial: false, tabs: [],
  items: [
    { tab: 'C桃園', date: '2/1', address: '桃園市桃園區大興西路2段55號4樓之3', category: '繳租問題', content: '<img src=x onerror=alert(1)>', level: 'B級', agent: '客服甲', owner: '負責戊' },
    { tab: 'C桃園', date: '3/1', address: '桃園市桃園區大興西路二段５５號４Ｆ－３', category: '噪音', content: 'abc', level: 'A級', agent: '客服甲', owner: '負責戊' },
    { tab: 'A台北', date: '3/5', address: '臺北市大安區和平東路一段1號', category: '其他', content: 'z', level: 'C級' }
  ]
};

test('地址正規化與比對：臺／台、全半形、國字數字、F 與 -、樓層不同不算', () => {
  const { w } = makeDom({});
  const B = w.BizEscrowHandover;
  assert.equal(B._addrMatch('桃園市桃園區大興西路二段55號四樓之3', '桃園市桃園區大興西路2段５５號４Ｆ－３'), 'exact');
  assert.equal(B._addrMatch('臺北市信義區松仁路1號', '台北市 信義區松仁路１號'), 'exact');
  assert.equal(B._addrMatch('桃園市桃園區大興西路二段55號4樓', '桃園市桃園區大興西路二段55號5樓'), '');
  assert.equal(B._addrMatch('桃園市桃園區大興西路二段55號4樓', '桃園市桃園區大興西路二段155號4樓'), '');
  assert.equal(B._addrMatch('桃園市桃園區大興西路二段55號4樓', '桃園市桃園區大興西路二段55號'), 'nofloor');
  assert.equal(B._addrMatch('桃園市桃園區中正路100號', '桃園市中壢區中正路100號'), '');
  assert.equal(B._addrMatch('桃園市桃園區中正路100號', '新北市桃園區中正路100號'), '');
  assert.equal(B._addrMatch('桃園區中正路100號', '桃園市桃園區中正路100號'), 'exact');
  assert.equal(B._addrMatch('桃園市桃園區中正路', '桃園市桃園區中正路'), '');
  assert.equal(B._addrMatch('台中市西屯區福星路12巷3弄5號3樓', '臺中市西屯區福星路十二巷三弄五號三樓'), 'exact');
  assert.equal(B._addrMatch('高雄市三民區民族一路10號', '高雄市三民區民族二路10號'), '');
  assert.equal(B._addrMatch('新北市板橋區文化路1段100號10樓', '新北市板橋區文化路一段100號十樓'), 'exact');
  assert.equal(B._addrNorm('ＡＢ臺 1'), 'ab台1');
});

test('畫面：新欄位、未結案客訴警示、多筆摘要、XSS、統計句', async () => {
  const { w } = makeDom({ cases: CASES, crm: CRM, items: [{ caseKey: 'x', manager: '處長丁', noComplaint: false }] });
  w.BizEscrowHandover.onShow();
  await wait(60);
  const root = w.document.getElementById('bze-root');
  const ths = Array.from(root.querySelectorAll('th')).map((t) => t.textContent);
  assert.ok(ths.includes('客服已確認完成'), ths.join('|'));
  assert.ok(!ths.includes('此案件無客訴'), '無客訴改到展開區');
  assert.equal(root.querySelectorAll('input[data-bze-field="noComplaint"]').length, 0, '收合時不顯示');
  expandAll(root);
  assert.equal(root.querySelectorAll('.bze-detail input[data-bze-field="noComplaint"]').length, 3);
  const rows = Array.from(root.querySelectorAll('tbody tr.bze-row'));
  const r1 = rows.find((r) => r.textContent.includes('55號4樓之3'));
  const r2 = rows.find((r) => r.textContent.includes('55號5樓'));
  const r3 = rows.find((r) => r.textContent.includes('和平東路1號'));
  assert.match(r1.querySelector('.bze-crm-badge').textContent, /顧關表有未結案客訴（2 筆）/);
  assert.equal(r1.querySelectorAll('.bze-crm-list li').length, 2);
  assert.match(r1.textContent, /2\/1｜繳租問題｜B級/);
  assert.match(r1.textContent, /客服：客服甲／負責：負責戊/);
  assert.equal(r1.querySelector('img'), null, 'XSS 不能變成標籤');
  assert.ok(detailOf(r1).querySelector('.bze-chkcell--alert input[data-bze-field="noComplaint"]'));
  assert.match(detailOf(r1).querySelector('.bze-chkcell--alert').textContent, /有客訴/);
  assert.equal(detailOf(r1).querySelector('input[data-bze-field="noComplaint"]').checked, false);
  assert.equal(detailOf(r2).querySelector('.bze-chkcell--alert'), null);
  assert.equal(r2.querySelector('.bze-crm'), null, '不同樓層不能誤判');
  assert.equal(r3.querySelector('.bze-crm'), null, '和平東路一段1號 ≠ 和平東路1號');
  const sum = root.querySelector('.bze-crm-sum').textContent;
  assert.match(sum, /共比對 12978 筆，掃到 3 筆未結案客訴/);
  assert.match(sum, /有 1 件案件地址對到未結案客訴/);
  assert.match(root.textContent, /五項都勾完/); /* expand3：不含客服已確認完成 */
  assert.doesNotMatch(root.textContent, /六項都勾完/);
});

test('前端顧關表請求指向 Worker skyfun-toolbox-api（不再走同源 ./api）', async () => {
  const ctx = makeDom({ cases: CASES, crm: CRM, items: [{ caseKey: 'x', manager: '處長丁', noComplaint: false }] });
  ctx.w.BizEscrowHandover.onShow();
  await wait(60);
  const crmCalls = ctx.calls.filter((c) => c[0] === 'fetch' && c[1].includes('crm-complaints'));
  assert.equal(crmCalls.length, 1);
  assert.equal(crmCalls[0][1], 'https://skyfun-toolbox-api.dahwork123.workers.dev/api/crm-complaints');
  assert.equal(crmCalls[0][2].headers.Authorization, 'Bearer tok-test-123');
  assert.doesNotMatch(JS, /fetch\('\.\/api\/crm-complaints/);
});

test('勾選：有客訴要先確認，取消就不存；資料庫未加欄位時還原並提示、不計入可移交', async () => {
  let asked = 0;
  const ctx = makeDom({ cases: CASES, crm: CRM, items: [{ caseKey: 'x', manager: '處長丁' }], confirm: () => { asked++; return false; },
    setReply: () => ({ ok: false, error: '欄位不正確' }) });
  ctx.w.BizEscrowHandover.onShow();
  await wait(60);
  const root = ctx.w.document.getElementById('bze-root');
  assert.match(root.textContent, /此案件無客訴」欄位尚未啟用/);
  assert.match(root.textContent, /四項都勾完/); /* 缺 c_no_complaint 且不含客服已確認完成 */
  expandAll(root);
  let cb = root.querySelector('.bze-chkcell--alert input');
  cb.checked = true;
  cb.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
  await wait(30);
  assert.equal(asked, 1);
  assert.equal(ctx.calls.filter((c) => c[0] === 'escrow_handover_set').length, 0);
  /* 沒客訴的案件：直接送出，舊版回欄位不正確 → 還原 */
  cb = Array.from(root.querySelectorAll('input[data-bze-field="noComplaint"]')).find((i) => !i.closest('.bze-chkcell--alert'));
  cb.checked = true;
  cb.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
  await wait(50);
  assert.equal(ctx.calls.filter((c) => c[0] === 'escrow_handover_set').length, 1);
  assert.match(root.textContent, /還沒啟用（資料庫待更新），這次沒有存/);
  assert.equal(Array.from(root.querySelectorAll('input[data-bze-field="noComplaint"]')).filter((i) => i.checked).length, 0);
});

test('顧關表讀取失敗：明確提示、不顯示假資料，勾選照常', async () => {
  const { w } = makeDom({ cases: CASES, crm: 'fail', items: [{ caseKey: 'x', manager: '處長丁', noComplaint: false }] });
  w.BizEscrowHandover.onShow();
  await wait(60);
  const root = w.document.getElementById('bze-root');
  assert.match(root.textContent, /顧關表讀取失敗，這次沒有比對客訴/);
  assert.equal(root.querySelectorAll('.bze-crm').length, 0);
  expandAll(root);
  assert.equal(root.querySelectorAll('input[data-bze-field="noComplaint"]').length, 3);
  assert.equal(root.querySelectorAll('input[data-bze-field="noComplaint"]:disabled').length, 0);
});

test('列印樣式與快取字串', () => {
  const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
  assert.match(css, /@media print[\s\S]*bze-crm-badge[\s\S]*print-color-adjust: exact/);
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /biz-escrow-handover\.js\?v=20261218-expand4-admin1"/);
  assert.match(html, /biz-case-transfer\.css\?v=20261218-expand4-guide2-admin1"/);
  assert.match(html, /此案件無客訴/);
});

test('admin1：「此案件無客訴」未勾 → 轉管理員停用（缺 1 項）、複選框停用；有客訴確認後勾選 → 可轉管理員', async () => {
  const base = { manager: '處長丁', group: true, apply: true, arrears: true, subsidy300: true, noComplaint: false, transferredToAdminAt: null, transferredToCsAt: null, note: '' };
  const ctx = makeDom({ cases: CASES, crm: CRM, confirm: () => true, items: [Object.assign({ caseKey: 'k1' }, base)],
    setReply: (a) => ({ ok: true, item: Object.assign({ caseKey: a.p_case_key }, base, { [a.p_field]: a.p_value }) }) });
  ctx.w.BizEscrowHandover.onShow();
  await wait(60);
  const root = ctx.w.document.getElementById('bze-root');
  const row = () => Array.from(root.querySelectorAll('tr.bze-row')).find((r) => r.textContent.includes('55號4樓之3'));
  let btn = row().querySelector('.bze-cs-btn');
  assert.equal(btn.disabled, true);
  assert.equal(btn.textContent, '轉管理員');
  assert.equal(btn.getAttribute('title'), '尚有 1 項未勾選，全數完成後才能轉管理員');
  assert.equal(row().querySelector('input[data-bze-sel]').disabled, true);
  expandAll(root);
  const cb = detailOf(row()).querySelector('input[data-bze-field="noComplaint"]');
  cb.checked = true;
  cb.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
  await wait(50);
  btn = row().querySelector('.bze-cs-btn');
  assert.equal(btn.disabled, false);
  assert.equal(btn.getAttribute('data-bze'), 'admin');
  assert.equal(row().querySelector('input[data-bze-sel]').disabled, false);
  assert.equal(root.querySelector('[data-bze="batch-admin"]').textContent, '批次轉管理員 (0)');
  assert.equal(root.querySelector('[data-bze="batch-cs"]'), null, '處長丁不是管理員，沒有批次轉客服');
});

/* ---- 2026-12-18：勾選框打勾值、強制重整、重新讀取按鈕 ---- */
test('isClosed：各種打勾值都算已結案，未打勾值仍為未結案', () => {
  for (const v of ['TRUE', 'true', ' True ', '✓', '✔', '✔️', '☑', '✅', '1', '是', 'Y', 'y', 'YES', 'yes', '已結案']) {
    assert.equal(api.isClosed(v), true, JSON.stringify(v));
  }
  for (const v of ['FALSE', 'false', '', '  ', null, undefined, '0', '否', '☐', 'N', '處理中']) {
    assert.equal(api.isClosed(v), false, JSON.stringify(v));
  }
});

test('第 134 列「新北市泰山區信華五街55號九樓」打勾後不列入未結案', () => {
  const lines = [HDR];
  for (let i = 2; i < 134; i++) lines.push(row('TRUE', '1/1', '新北市板橋區文化路1段' + i + '號', '其他', 'x', 'C級'));
  const r134 = (v) => row(v, '12/1', '新北市泰山區信華五街55號九樓', '修繕問題', '漏水', 'B級');
  for (const v of ['TRUE', '✓', '☑', '1', '是']) {
    const o = api.openRowsOf('B新北', lines.concat(r134(v)).join('\n'));
    assert.equal(o.scanned, 133);
    assert.equal(o.open.length, 0, v);
  }
  for (const v of ['FALSE', '', '0', '否']) {
    const o = api.openRowsOf('B新北', lines.concat(r134(v)).join('\n'));
    assert.equal(o.open.length, 1, JSON.stringify(v));
    assert.equal(o.open[0].address, '新北市泰山區信華五街55號九樓');
  }
});

test('API：?refresh=1／?force=1 略過所有快取、帶破壞參數與 no-store，成功後更新 memo；一般讀取維持 edge cache', async () => {
  for (const q of ['?refresh=1', '?force=1', '?force=true']) {
    api._resetMemo();
    /* 先用舊資料暖 memo（一般讀取：cacheTtl 600） */
    const seen0 = [];
    const base = sheetFetch();
    await api.handle(req('GET', 'Bearer abcdefghij'), {}, { authFetch: okAuth, sheetFetch: async (u, o) => { seen0.push([u, o]); return base(u, o); } });
    assert.equal(seen0.length, 13);
    assert.ok(seen0.every(([u, o]) => !/[&?]_=/.test(u) && o.cf.cacheTtl === 600 && o.cf.cacheEverything === true && o.cache === undefined));
    /* 強制重整：試算表內容變了（大興西路那筆打勾） */
    const NEW_C = TAB_C.replace('"FALSE","2/1"', '"✓","2/1"');
    const seen = [];
    const f = sheetFetch({ 'C桃園': NEW_C });
    const res = await api.handle(req('GET', 'Bearer abcdefghij', q), {}, { authFetch: okAuth, sheetFetch: async (u, o) => { seen.push([u, o]); return f(u.replace(/&_=\d+$/, ''), o); } });
    const j = await res.json();
    assert.equal(seen.length, 13, q + ' 要跳過 memo 重抓');
    assert.ok(seen.every(([u]) => /&_=\d+$/.test(u)), q + ' 網址要有快取破壞參數');
    assert.ok(seen.every(([, o]) => o.cf.cacheTtl === 0 && o.cf.cacheEverything === false && o.cache === 'no-store'));
    assert.notEqual(j.cached, true);
    assert.equal(j.openCount, 2);
    /* 成功後 memo 已更新：一般讀取拿到新資料 */
    const j2 = await (await api.handle(req('GET', 'Bearer abcdefghij'), {}, { authFetch: okAuth, sheetFetch: async () => { throw new Error('should cache'); } })).json();
    assert.equal(j2.cached, true);
    assert.equal(j2.openCount, 2);
  }
});

function deferred() { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; }
const crmJson = (data) => ({ ok: true, status: 200, json: async () => data });

test('前端「重新讀取」：立即 disabled＋讀取中…、防連點、refresh=1＋no-store、完成後恢復並更新筆數與時間', async () => {
  let gate = null;
  let casesGate = null;
  let crmData = CRM;
  const ctx = makeDom({ cases: CASES, items: [{ caseKey: 'x', manager: '處長丁', noComplaint: false }],
    crm: async () => { if (gate) await gate.p; return crmJson(crmData); },
    fetchHook: async (url) => { if (url.includes('escrow-cases') && casesGate) { await casesGate.p; } return null; } });
  ctx.w.BizEscrowHandover.onShow();
  await wait(60);
  const root = ctx.w.document.getElementById('bze-root');
  const btn = () => root.querySelector('thead [data-bze="reload"]');
  assert.equal(btn().textContent, '重新讀取');
  assert.equal(btn().disabled, false);

  gate = deferred(); casesGate = deferred();
  crmData = Object.assign({}, CRM, { scanned: 13001, openCount: 1, fetchedAt: '2026-12-18T02:30:00Z', items: [CRM.items[0]] });
  const before = ctx.calls.filter((c) => c[0] === 'fetch').length;
  btn().click();
  /* 立即回饋（同步） */
  assert.equal(btn().disabled, true);
  assert.equal(btn().textContent, '讀取中…');
  assert.ok(Array.from(root.querySelectorAll('[data-bze="reload"]')).every((b) => b.disabled && b.textContent === '讀取中…'));
  /* 連點：不重複發請求 */
  btn().click(); btn().dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true }));
  root.querySelector('.bze-bar').dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true }));
  await wait(10);
  const fired = ctx.calls.filter((c) => c[0] === 'fetch').slice(before);
  const crmCalls = fired.filter((c) => c[1].includes('crm-complaints'));
  assert.equal(crmCalls.length, 1, '只能發一次顧關表請求');
  assert.equal(fired.filter((c) => c[1].includes('escrow-cases')).length, 1, '只能發一次公司系統請求');
  assert.match(crmCalls[0][1], /^https:\/\/skyfun-toolbox-api\.dahwork123\.workers\.dev\/api\/crm-complaints\?refresh=1&_=\d+$/);
  assert.equal(crmCalls[0][2].cache, 'no-store');
  assert.match(root.querySelector('.bze-crm-sum').textContent, /（重新讀取中…）/);

  /* 顧關表先回來：公司系統還在讀，畫面就先更新顧關表筆數與時間 */
  gate.resolve();
  await wait(20);
  let sum = root.querySelector('.bze-crm-sum').textContent;
  assert.match(sum, /共比對 13001 筆，掃到 1 筆未結案客訴/);
  assert.match(sum, /顧關表更新：2026\/12\/18\s*10:30/);
  assert.doesNotMatch(sum, /重新讀取中/);
  assert.equal(btn().disabled, true, '公司系統還沒回來，按鈕仍鎖住');

  casesGate.resolve();
  await wait(30);
  assert.equal(btn().disabled, false);
  assert.equal(btn().textContent, '重新讀取');
  assert.match(root.querySelector('.bze-sub').textContent, /公司系統資料更新：2026\/12\/17\s*18:00/);
  assert.match(root.textContent, /已重新讀取/);
  sum = root.querySelector('.bze-crm-sum').textContent;
  assert.match(sum, /共比對 13001 筆，掃到 1 筆未結案客訴/);
  assert.match(root.querySelector('.bze-crm-badge').textContent, /（1 筆）/);
});

test('前端「重新讀取」失敗：顯示錯誤提示，按鈕恢復，不靜默', async () => {
  let mode = 'ok';
  const ctx = makeDom({ cases: CASES, items: [{ caseKey: 'x', manager: '處長丁', noComplaint: false }],
    crm: async () => (mode === 'ok' ? crmJson(CRM) : { ok: false, status: 502, json: async () => ({ ok: false, error: '讀不到顧關表' }) }) });
  ctx.w.BizEscrowHandover.onShow();
  await wait(60);
  const root = ctx.w.document.getElementById('bze-root');
  mode = 'fail';
  root.querySelector('thead [data-bze="reload"]').click();
  await wait(60);
  const btn = root.querySelector('thead [data-bze="reload"]');
  assert.equal(btn.disabled, false);
  assert.equal(btn.textContent, '重新讀取');
  assert.match(root.textContent, /顧關表讀取失敗，這次沒有比對客訴（讀不到顧關表）/);
  assert.match(root.querySelector('.bze-reload-msg').textContent, /重新讀取失敗.*顧關表：讀不到顧關表/);

  /* 公司系統也失敗（沒有案件）→ 錯誤頁上的按鈕同樣有讀取中回饋，失敗後顯示錯誤 */
  const ctx2 = makeDom({ crm: 'fail', fetchHook: async (url) => (url.includes('escrow-cases') ? { ok: false, status: 500, json: async () => ({ ok: false, error: '公司系統逾時' }) } : null) });
  ctx2.w.BizEscrowHandover.onShow();
  await wait(60);
  const root2 = ctx2.w.document.getElementById('bze-root');
  assert.match(root2.textContent, /公司系統逾時/);
  const b2 = root2.querySelector('[data-bze="reload"]');
  b2.click();
  assert.equal(root2.querySelector('[data-bze="reload"]').disabled, true);
  assert.equal(root2.querySelector('[data-bze="reload"]').textContent, '讀取中…');
  await wait(60);
  assert.equal(root2.querySelector('[data-bze="reload"]').disabled, false);
  assert.match(root2.querySelector('.bze-reload-msg').textContent, /重新讀取失敗.*公司系統：公司系統逾時.*顧關表：讀不到顧關表/);
});
