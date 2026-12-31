// T-232 正式版前端測試（jsdom）：正式 API_BASE、月份篩選、狀態併用、權限標籤、ID 防呆
// 執行：NODE_PATH=/workspace/t232-trust-rent-acl/testdeps/node_modules node --test test/t232-trust-rent-fe.test.mjs
// 不連網：fetch 全部由測試攔截；資料皆為明顯假值。

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
function loadJsdom() {
  const paths = [process.env.NODE_PATH, '/workspace/t232-trust-rent-acl/testdeps/node_modules'].filter(Boolean);
  for (const p of paths) {
    try { return require(require.resolve('jsdom', { paths: [p] })); } catch { /* next */ }
  }
  return require('jsdom');
}
const { JSDOM } = loadJsdom();

const SCRIPT = readFileSync(path.join(here, '../js/trust-rent.js'), 'utf8');
const PROD = 'https://skyfun-trust-rent.dahwork123.workers.dev';
const FORBIDDEN = new RegExp('-' + 'preview');
// 固定「現在」= UTC 2026-11-30T16:30Z（台北 2026-12-01 00:30），順便驗證跨日
const FIXED_NOW = Date.parse('2026-11-30T16:30:00.000Z');

const ITEMS = [
  { id: 'r-dec-done', status: 'done', created_at: '2026-12-05T02:00:00Z', month: '2026-12', tenant_name: '測○乙', tenant_id_no: 'A12****89', requester_name: '假同事甲', source_zone: 'business' },
  { id: 'r-dec-pend', status: 'pending', created_at: '2026-12-02T02:00:00Z', month: '2026-12', tenant_name: '測○', tenant_id_no: 'A123456789', requester_name: '假同事乙', source_zone: 'business', result_summary: '申請人：測○\n身分證 B287654321\nBLL：否\n東吳評等：A' },
  { id: 'r-nov-fail', status: 'failed', created_at: '2026-11-20T02:00:00Z', month: '2026-11', tenant_name: '歐○○丙', tenant_id_no: '', requester_name: '假同事丙', source_zone: 'rentmgr', error_message: '辨識失敗 AB12345678' },
];

const doms = [];
function makeDom({ host = 'toolbox.skyfunsystem.com', preview, scope = 'self', label = '', months = ['2026-12', '2026-11'], noScope = false, isSup, pollMs, apiBase } = {}) {
  const dom = new JSDOM(
    '<!DOCTYPE html><html><head></head><body><div id="page-trust-rent"><button id="tr-back-btn"></button><div id="tr-app"></div></div></body></html>',
    { url: `https://${host}/`, runScripts: 'outside-only', pretendToBeVisual: true },
  );
  doms.push(dom);
  const w = dom.window;
  const calls = [];
  const cfg = { scope, label, months, noScope, isSup };
  w.eval(`(function(){var R=Date;var F=${FIXED_NOW};function D(){if(!(this instanceof D))return new R(F).toString();var a=[].slice.call(arguments);return a.length?new (Function.prototype.bind.apply(R,[null].concat(a)))():new R(F);}D.prototype=R.prototype;D.now=function(){return F;};D.UTC=R.UTC;D.parse=R.parse;window.Date=D;})();`);
  if (preview !== undefined) w.SKYFUN_PREVIEW = preview;
  if (apiBase) w.SKYFUN_TRUST_RENT_API_BASE = apiBase;
  if (pollMs) w.SKYFUN_TRUST_RENT_POLL_MS = pollMs;
  w.ToolboxAuth = { getToken: () => 'fake-token-fe' };
  w.fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ url: String(url), method: init.method || 'GET' });
    if (!u.pathname.endsWith('/api/requests')) throw new Error('unexpected fetch ' + u.pathname);
    const month = u.searchParams.get('month') || 'all';
    const status = u.searchParams.get('status') || '';
    const items = ITEMS.filter((it) => (month === 'all' || it.month === month) && (!status || it.status === status)).map(({ month: _m, ...rest }) => rest);
    const body = { ok: true, requests: items };
    if (!cfg.noScope) {
      body.view_scope = cfg.scope;
      body.is_supervisor = cfg.scope !== 'self';
      body.scope_label = cfg.label;
    } else {
      body.is_supervisor = !!cfg.isSup;
    }
    if (cfg.months) body.months = cfg.months;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  w.eval(SCRIPT);
  return { dom, w, d: w.document, calls, cfg };
}

test.after(() => { for (const d of doms) d.window.close(); });

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle() {
  for (let i = 0; i < 10; i++) await tick(0);
}
/** 清單查詢：略過 T-282 儀表板在「有狀態篩選」時另打的、不帶 status 的同月份請求 */
const lastUrl = (calls) => {
  for (let i = calls.length - 1; i >= 0; i--) {
    const u = new URL(calls[i].url);
    if (u.searchParams.get('status')) return u;
  }
  return new URL(calls[calls.length - 1].url);
};
const optionValues = (d) => [...d.getElementById('tr-month').options].map((o) => o.value);
const optionTexts = (d) => [...d.getElementById('tr-month').options].map((o) => o.textContent);
const itemCount = (d) => [...d.querySelectorAll('#tr-list .tr-item')].length;
async function changeMonth(env, v) {
  const sel = env.d.getElementById('tr-month');
  sel.value = v;
  sel.dispatchEvent(new env.w.Event('change', { bubbles: true }));
  await settle();
}

test('0. 原始碼：API_BASE 為正式 Worker，無任何測試版 Worker URL', () => {
  assert.ok(SCRIPT.includes(`const PROD_API_BASE = '${PROD}';`));
  assert.ok(!FORBIDDEN.test(SCRIPT), 'trust-rent.js 不可出現 -preview');
  assert.ok(!SCRIPT.includes('· 測試版\''), '標題不可帶「測試版」');
});

test('1. API_BASE：正式站、pages.dev、localhost、SKYFUN_PREVIEW 一律正式 Worker；可覆寫', async () => {
  const prod = makeDom({ host: 'toolbox.skyfunsystem.com' });
  assert.equal(prod.w.TrustRent._t232.API_BASE, PROD);
  const r = prod.w.TrustRent._t232.resolveApiBase;
  assert.equal(r({ SKYFUN_PREVIEW: true, location: { hostname: 'toolbox.skyfunsystem.com' } }), PROD);
  assert.equal(r({ location: { hostname: 'abc.example.pages.dev' } }), PROD);
  assert.equal(r({ location: { hostname: 'localhost' } }), PROD);
  assert.equal(r({ location: { hostname: '127.0.0.1' } }), PROD);
  assert.equal(r({ location: { hostname: 'toolbox.skyfunsystem.com' } }), PROD);
  assert.equal(r({}), PROD);
  assert.equal(r(), PROD);
  assert.equal(r({ SKYFUN_TRUST_RENT_API_BASE: 'https://mock.invalid/' }), 'https://mock.invalid');
  prod.w.TrustRent.onShow();
  await settle();
  assert.equal(lastUrl(prod.calls).origin, PROD);

  const pv = makeDom({ host: 'abc.example.pages.dev', preview: true });
  assert.equal(pv.w.TrustRent._t232.API_BASE, PROD);
  pv.w.TrustRent.onShow();
  await settle();
  assert.equal(lastUrl(pv.calls).origin, PROD, '即使在 pages.dev 也打正式 Worker');
  for (const c of [...prod.calls, ...pv.calls]) assert.ok(!FORBIDDEN.test(c.url));
});

test('2. 進入頁面預設當月（台北時區）；月份選單含後端 months＋全部；一般同仁看不到狀態篩選', async () => {
  const e = makeDom({ scope: 'self' });
  assert.equal(e.w.TrustRent._t232.taipeiMonth(), '2026-12', 'UTC 11/30 16:30 → 台北 12 月');
  e.w.TrustRent.onShow();
  await settle();
  const u = lastUrl(e.calls);
  assert.equal(u.searchParams.get('month'), '2026-12');
  assert.equal(u.searchParams.get('status'), null);
  const sel = e.d.getElementById('tr-month');
  assert.ok(sel && sel.tagName === 'SELECT');
  assert.equal(sel.value, '2026-12');
  assert.deepEqual(optionValues(e.d), ['2026-12', '2026-11', 'all']);
  assert.deepEqual(optionTexts(e.d), ['2026-12', '2026-11', '全部']);
  assert.equal(e.d.getElementById('tr-filters').hidden, true, 'self 不顯示狀態篩選');
  assert.equal(e.d.getElementById('tr-perm').textContent, '👤 僅顯示您本人送出的調閱紀錄');
  assert.equal(itemCount(e.d), 2);
});

test('3. 切換其他月份、切全部；重新進入頁面又回到當月', async () => {
  const e = makeDom({ scope: 'self' });
  e.w.TrustRent.onShow();
  await settle();
  await changeMonth(e, '2026-11');
  assert.equal(lastUrl(e.calls).searchParams.get('month'), '2026-11');
  assert.equal(itemCount(e.d), 1);
  await changeMonth(e, 'all');
  assert.equal(lastUrl(e.calls).searchParams.get('month'), 'all');
  assert.equal(itemCount(e.d), 3);
  assert.equal(e.d.getElementById('tr-month').value, 'all');
  e.d.getElementById('page-trust-rent').classList.add('hidden');
  await settle();
  e.d.getElementById('page-trust-rent').classList.remove('hidden');
  e.w.TrustRent.onShow();
  await settle();
  assert.equal(lastUrl(e.calls).searchParams.get('month'), '2026-12');
  assert.equal(e.d.getElementById('tr-month').value, '2026-12');
});

test('4. 狀態篩選與月份併用；空狀態文字含月份與狀態；全部月份維持原寫法', async () => {
  const e = makeDom({ scope: 'area', label: '北區' });
  e.w.TrustRent.onShow();
  await settle();
  assert.equal(e.d.getElementById('tr-filters').hidden, false, '主管類顯示狀態篩選');
  const chip = (code) => [...e.d.querySelectorAll('#tr-filters .tr-chip')].find((b) => (b.dataset.status || '') === code);
  chip('failed').click();
  await settle();
  let u = lastUrl(e.calls);
  assert.equal(u.searchParams.get('status'), 'failed');
  assert.equal(u.searchParams.get('month'), '2026-12');
  assert.equal(e.d.querySelector('#tr-list .tr-empty').textContent, '2026-12 目前沒有「調閱失敗」調閱紀錄');
  chip('done').click();
  await settle();
  assert.equal(itemCount(e.d), 1);
  await changeMonth(e, '2026-11');
  u = lastUrl(e.calls);
  assert.equal(u.searchParams.get('status'), 'done', '切月份保留狀態');
  assert.equal(u.searchParams.get('month'), '2026-11');
  assert.equal(e.d.querySelector('#tr-list .tr-empty').textContent, '2026-11 目前沒有「已完成」調閱紀錄');
  await changeMonth(e, 'all');
  chip('processing').click();
  await settle();
  assert.equal(e.d.querySelector('#tr-list .tr-empty').textContent, '目前沒有「調閱中」調閱紀錄');
  const t = e.w.TrustRent._t232;
  assert.equal(t.emptyText('2026-10', ''), '2026-10 目前沒有調閱紀錄');
  assert.deepEqual([...t.monthOptions(['2026-12'], '2026-10', '2026-12')], ['2026-12', '2026-10', 'all']);
  assert.equal(t.emptyText('2026-12', 'done'), '2026-12 目前沒有「已完成」調閱紀錄');
  assert.equal(t.emptyText('all', 'done'), '目前沒有「已完成」調閱紀錄');
});

test('5. 權限標籤依 view_scope／scope_label 顯示；舊後端只有 is_supervisor 也相容', async () => {
  const cases = [
    ['all', '', '👑 全部檢視：可查看全部調閱紀錄', false],
    ['area', '北區', '🗺️ 區主管檢視：可查看「北區」各處與您本人送出的調閱紀錄', false],
    ['office', '北一處', '🏢 處長檢視：可查看「北一處」與您本人送出的調閱紀錄', false],
    ['self', '', '👤 僅顯示您本人送出的調閱紀錄', true],
  ];
  for (const [scope, label, text, hidden] of cases) {
    const e = makeDom({ scope, label });
    e.w.TrustRent.onShow();
    await settle();
    const perm = e.d.getElementById('tr-perm');
    assert.equal(perm.textContent, text, scope);
    assert.equal(perm.dataset.scope, scope);
    assert.equal(e.d.getElementById('tr-filters').hidden, hidden, `${scope} 狀態篩選`);
    assert.equal(e.d.getElementById('tr-month').closest('label').hidden, false, `${scope} 月份篩選顯示`);
  }
  const p = makeDom().w.TrustRent._t232.permText;
  assert.equal(p('area', ''), '🗺️ 區主管檢視：可查看轄區各處與您本人送出的調閱紀錄');
  assert.equal(p('office', ''), '🏢 處長檢視：可查看本處與您本人送出的調閱紀錄');
  assert.equal(p('weird', 'x'), '👤 僅顯示您本人送出的調閱紀錄');
  const old = makeDom({ noScope: true, isSup: true });
  old.w.TrustRent.onShow();
  await settle();
  assert.equal(old.d.getElementById('tr-perm').dataset.scope, 'all');
  assert.equal(old.d.getElementById('tr-filters').hidden, false);
  const oldSelf = makeDom({ noScope: true, isSup: false });
  oldSelf.w.TrustRent.onShow();
  await settle();
  assert.equal(oldSelf.d.getElementById('tr-perm').dataset.scope, 'self');
  assert.equal(oldSelf.d.getElementById('tr-filters').hidden, true);
});

test('6. 後端沒回 months：至少有當月與全部；無效月份過濾', async () => {
  const e = makeDom({ scope: 'self', months: null });
  e.w.TrustRent.onShow();
  await settle();
  assert.deepEqual(optionValues(e.d), ['2026-12', 'all']);
  assert.deepEqual([...e.w.TrustRent._t232.monthOptions(['2026-10', 'bad', '2027-01', '2026-13'], 'all', '2026-12')], ['2027-01', '2026-12', '2026-10', 'all']);
});

test('7. 自動輪詢沿用目前的月份與狀態', async () => {
  const e = makeDom({ scope: 'office', label: '北一處', pollMs: 40 });
  e.w.TrustRent.onShow();
  await settle();
  const chip = [...e.d.querySelectorAll('#tr-filters .tr-chip')].find((b) => b.dataset.status === 'pending');
  chip.click();
  await settle();
  assert.equal(itemCount(e.d), 1, '12 月有一筆待調閱 → 會輪詢');
  const before = e.calls.length;
  await tick(150);
  await settle();
  assert.ok(e.calls.length > before, '有輪詢');
  for (const c of e.calls.slice(before)) {
    const u = new URL(c.url);
    assert.equal(u.origin, PROD);
    assert.equal(u.searchParams.get('month'), '2026-12');
    const st = u.searchParams.get('status');
    assert.ok(st === 'pending' || st == null, '輪詢只帶清單狀態或儀表板不帶狀態');
  }
  assert.ok(e.calls.slice(before).some((c) => new URL(c.url).searchParams.get('status') === 'pending'), '輪詢仍帶清單狀態');
  e.d.getElementById('page-trust-rent').classList.add('hidden');
  await settle();
});

test('8. 前端 ID 防呆：完整證號顯示時遮罩、已遮罩不變（不還原）', async () => {
  const e = makeDom({ scope: 'self' });
  e.w.TrustRent.onShow();
  await settle();
  await changeMonth(e, 'all');
  const text = e.d.getElementById('tr-list').textContent;
  for (const full of ['A123456789', 'B287654321', 'AB12345678']) assert.ok(!text.includes(full), '畫面不可出現完整證號');
  assert.ok(text.includes('A12****89'));
  assert.ok(text.includes('AB1****78'));
  const g = e.w.TrustRent._t232.guardId;
  assert.equal(g('A12****89'), 'A12****89');
  assert.equal(g('身分證A123456789。'), '身分證A12****89。');
  assert.equal(g('BLL：否'), 'BLL：否');
  assert.equal(g(null), '');
  assert.equal(g(''), '');
});
