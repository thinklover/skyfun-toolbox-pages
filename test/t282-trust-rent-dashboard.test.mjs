// T-282 信任租調閱紀錄：各處所調閱件數儀表板
// 執行：NODE_PATH=/tmp/t282-testdeps/node_modules node --test test/t282-trust-rent-dashboard.test.mjs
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
  const paths = [process.env.NODE_PATH, process.env.JSDOM_PATH, '/tmp/t282-testdeps/node_modules', '/workspace/t232-trust-rent-acl/testdeps/node_modules'].filter(Boolean);
  for (const p of paths) {
    try { return require(require.resolve('jsdom', { paths: [p] })); } catch { /* next */ }
  }
  return require('jsdom');
}
const { JSDOM } = loadJsdom();

const SCRIPT = readFileSync(path.join(here, '../js/trust-rent.js'), 'utf8');
const DIR = readFileSync(path.join(here, '../js/office-directory.js'), 'utf8');
const INDEX = readFileSync(path.join(here, '../index.html'), 'utf8');
const FIXED_NOW = Date.parse('2026-11-30T16:30:00.000Z');

const ITEMS = [
  { id: 'a1', status: 'done', created_at: '2026-12-05T02:00:00Z', month: '2026-12', tenant_name: '測○甲', requester_name: '假同事甲', applicant_dept: '竹一處', source_zone: 'business' },
  { id: 'a2', status: 'pending', created_at: '2026-12-04T02:00:00Z', month: '2026-12', tenant_name: '測○乙', requester_name: '假同事乙', applicant_dept: '竹一處', source_zone: 'business' },
  { id: 'a3', status: 'processing', created_at: '2026-12-03T02:00:00Z', month: '2026-12', tenant_name: '測○丙', requester_name: '假同事丙', applicant_dept: '竹一處', source_zone: 'business' },
  { id: 'a4', status: 'done', created_at: '2026-12-02T02:00:00Z', month: '2026-12', tenant_name: '測○丁', requester_name: '假同事丁', applicant_dept: '租賃管理部', source_zone: 'rentmgr' },
  { id: 'a5', status: 'failed', created_at: '2026-12-01T02:00:00Z', month: '2026-12', tenant_name: '測○戊', requester_name: '假同事戊', applicant_dept: '北一處', source_zone: 'business' },
  { id: 'a6', status: 'done', created_at: '2026-12-06T02:00:00Z', month: '2026-12', tenant_name: '測○己', requester_name: '假同事己', applicant_dept: '北一處', source_zone: 'business' },
  { id: 'b1', status: 'done', created_at: '2026-11-20T02:00:00Z', month: '2026-11', tenant_name: '測○庚', requester_name: '假同事庚', applicant_dept: '中一處', source_zone: 'business' },
  { id: 'b2', status: 'pending', created_at: '2026-11-18T02:00:00Z', month: '2026-11', tenant_name: '測○辛', requester_name: '假同事辛', applicant_dept: '竹一處', source_zone: 'business' },
];

const doms = [];
function makeDom({
  scope = 'all',
  label = '',
  user = { name: '簡為倢', team: '總經理室', jobTitle: '經理' },
  months = ['2026-12', '2026-11'],
} = {}) {
  const dom = new JSDOM(
    '<!DOCTYPE html><html><head></head><body><div id="page-trust-rent"><button id="tr-back-btn"></button><div id="tr-app"></div></div></body></html>',
    { url: 'https://toolbox.skyfunsystem.com/', runScripts: 'outside-only', pretendToBeVisual: true },
  );
  doms.push(dom);
  const w = dom.window;
  const calls = [];
  w.eval(`(function(){var R=Date;var F=${FIXED_NOW};function D(){if(!(this instanceof D))return new R(F).toString();var a=[].slice.call(arguments);return a.length?new (Function.prototype.bind.apply(R,[null].concat(a)))():new R(F);}D.prototype=R.prototype;D.now=function(){return F;};D.UTC=R.UTC;D.parse=R.parse;window.Date=D;})();`);
  w.ToolboxAuth = { getToken: () => 'fake-token-t282', getUser: () => user };
  w.eval(DIR);
  w.fetch = async (url) => {
    const u = new URL(url);
    calls.push({ url: String(url) });
    if (!u.pathname.endsWith('/api/requests')) throw new Error('unexpected fetch ' + u.pathname);
    const month = u.searchParams.get('month') || 'all';
    const status = u.searchParams.get('status') || '';
    let items = ITEMS.filter((it) => month === 'all' || it.month === month);
    if (scope === 'office' && label) items = items.filter((it) => it.applicant_dept === label);
    if (scope === 'area' && label === '北區') {
      items = items.filter((it) => ['北一處', '北二處', '宜一處', '基一處'].includes(it.applicant_dept));
    }
    if (scope === 'area' && label === '中區') {
      items = items.filter((it) => ['竹一處', '中一處', '桃一處'].includes(it.applicant_dept));
    }
    if (scope === 'self') items = items.filter((it) => it.requester_name === '假同事甲');
    if (status) items = items.filter((it) => it.status === status);
    const body = {
      ok: true,
      requests: items.map(({ month: _m, ...rest }) => rest),
      view_scope: scope,
      is_supervisor: scope !== 'self',
      scope_label: label,
      months,
    };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  w.eval(SCRIPT);
  return { w, d: w.document, calls };
}

test.after(() => { for (const d of doms) d.window.close(); });

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle() {
  for (let i = 0; i < 12; i++) await tick(0);
}
async function changeMonth(env, v) {
  const sel = env.d.getElementById('tr-month');
  sel.value = v;
  sel.dispatchEvent(new env.w.Event('change', { bubbles: true }));
  await settle();
}
const dashRows = (d) => [...d.querySelectorAll('#tr-dash tbody tr[data-office]')].map((tr) => tr.dataset.office);
const dashHidden = (d) => d.getElementById('tr-dash').hidden;
const itemDepts = (d) => [...d.querySelectorAll('#tr-list .tr-item')].map((card) => {
  const dd = [...card.querySelectorAll('.tr-meta-row')].find((r) => r.querySelector('dt')?.textContent === '申請人：');
  return dd ? dd.querySelector('dd').textContent : '';
});

test('0. 快取版本與純函式匯出', () => {
  assert.match(INDEX, /<script src="\.\/js\/trust-rent\.js\?v=20261231-t282-v2"><\/script>/);
  assert.ok(SCRIPT.includes('_t282'));
});

test('1. 彙總：一處一列、合計與各狀態、依合計由大到小、含合計列數字', async () => {
  const e = makeDom({ scope: 'all' });
  const agg = e.w.TrustRent._t282.aggregateByOffice(
    ITEMS.filter((it) => it.month === '2026-12'),
    { show: true, mode: 'all' },
  );
  assert.deepEqual(Array.from(agg.rows.map((r) => r.office)), ['竹一處', '北一處', '租賃管理部']);
  assert.equal(agg.rows[0].total, 3);
  assert.equal(agg.rows[0].counts.done, 1);
  assert.equal(agg.rows[0].counts.pending, 1);
  assert.equal(agg.rows[0].counts.processing, 1);
  assert.equal(agg.rows[1].total, 2);
  assert.equal(agg.rows[1].counts.failed, 1);
  assert.equal(agg.totals.total, 6);
  assert.equal(agg.totals.counts.done, 3);
});

test('2. 可見範圍：三人看全部；處長只看本處；區主管看轄區；其他人看不到', () => {
  const e = makeDom();
  const a = e.w.TrustRent._t282.dashAccess;
  assert.equal(a({ name: '簡為倢' }, 'all', '').mode, 'all');
  assert.equal(a({ name: '黃怡婷' }, 'self', '').show, true);
  assert.equal(a({ name: '邱奕棋' }, 'office', '北一處').mode, 'all');
  assert.equal(a({ name: '陳柏勳' }, 'all', '').show, false, '全區開通其他人不可看全部處所儀表板');
  const head = a({ name: '蔡佳祐', team: '竹一處', jobTitle: '營業處經理' }, 'office', '竹一處');
  assert.equal(head.show, true);
  assert.equal(head.mode, 'office');
  assert.deepEqual(Array.from(head.offices), ['竹一處']);
  const area = a({ name: '郭涵菲', jobTitle: '區協理' }, 'area', '北區');
  assert.equal(area.mode, 'area');
  assert.equal(area.area, '北區');
  assert.equal(a({ name: '假業務', team: '竹一處', jobTitle: '業務' }, 'self', '').show, false);
  assert.equal(e.w.TrustRent._t282.officeInArea('北一處', '北區'), true);
  assert.equal(e.w.TrustRent._t282.officeInArea('竹一處', '北區'), false);
  assert.equal(e.w.TrustRent._t282.officeInArea('竹一處', '中區'), true);
});

test('3. 全部檢視：儀表板列出各處所，一般同事看不到儀表板', async () => {
  const all = makeDom({ scope: 'all', user: { name: '簡為倢' } });
  all.w.TrustRent.onShow();
  await settle();
  assert.equal(dashHidden(all.d), false);
  assert.deepEqual(dashRows(all.d), ['竹一處', '北一處', '租賃管理部']);
  assert.equal(all.d.querySelector('#tr-dash tfoot td:nth-child(2)').textContent, '6');
  assert.ok(all.d.querySelector('#tr-dash .tr-dash-bar > span'));

  const self = makeDom({ scope: 'self', user: { name: '假業務', team: '竹一處', jobTitle: '業務' } });
  self.w.TrustRent.onShow();
  await settle();
  assert.equal(dashHidden(self.d), true);
});

test('4. 處長只看到自己處所那一列', async () => {
  const e = makeDom({
    scope: 'office',
    label: '竹一處',
    user: { name: '蔡佳祐', team: '竹一處', jobTitle: '營業處經理' },
  });
  e.w.TrustRent.onShow();
  await settle();
  assert.equal(dashHidden(e.d), false);
  assert.deepEqual(dashRows(e.d), ['竹一處']);
  assert.equal(e.d.querySelector('#tr-dash tbody tr[data-office="竹一處"] td:nth-child(2)').textContent, '3');
});

test('5. 區主管只看到轄區處所', async () => {
  const e = makeDom({
    scope: 'area',
    label: '北區',
    user: { name: '郭涵菲', team: '北區', jobTitle: '區協理' },
  });
  e.w.TrustRent.onShow();
  await settle();
  assert.equal(dashHidden(e.d), false);
  assert.deepEqual(dashRows(e.d), ['北一處']);
  assert.ok(!dashRows(e.d).includes('竹一處'));
});

test('6. 儀表板跟著月份篩選（含全部）', async () => {
  const e = makeDom({ scope: 'all', user: { name: '黃怡婷' } });
  e.w.TrustRent.onShow();
  await settle();
  assert.equal(e.d.querySelector('#tr-dash tfoot td:nth-child(2)').textContent, '6');
  await changeMonth(e, '2026-11');
  assert.deepEqual(dashRows(e.d), ['中一處', '竹一處']);
  assert.equal(e.d.querySelector('#tr-dash tfoot td:nth-child(2)').textContent, '2');
  await changeMonth(e, 'all');
  assert.equal(e.d.querySelector('#tr-dash tfoot td:nth-child(2)').textContent, '8');
});

test('7. 點處所列篩選下方清單，再點一次取消', async () => {
  const e = makeDom({ scope: 'all', user: { name: '邱奕棋' } });
  e.w.TrustRent.onShow();
  await settle();
  assert.equal(e.d.querySelectorAll('#tr-list .tr-item').length, 6);
  e.d.querySelector('#tr-dash tbody tr[data-office="竹一處"]').click();
  await settle();
  assert.equal(e.d.querySelectorAll('#tr-list .tr-item').length, 3);
  for (const t of itemDepts(e.d)) assert.match(t, /竹一處/);
  assert.ok(e.d.querySelector('#tr-dash tbody tr[data-office="竹一處"]').classList.contains('is-active'));
  e.d.querySelector('#tr-dash tbody tr[data-office="竹一處"]').click();
  await settle();
  assert.equal(e.d.querySelectorAll('#tr-list .tr-item').length, 6);
  assert.equal(e.d.querySelector('#tr-dash tbody tr.is-active'), null);
});

test('8. 狀態篩選時儀表板仍用該月全部狀態計數', async () => {
  const e = makeDom({ scope: 'all', user: { name: '簡為倢' } });
  e.w.TrustRent.onShow();
  await settle();
  const chip = [...e.d.querySelectorAll('#tr-filters .tr-chip')].find((b) => b.dataset.status === 'done');
  chip.click();
  await settle();
  assert.equal(e.d.querySelector('#tr-dash tfoot td:nth-child(2)').textContent, '6', '儀表板不受狀態篩選影響');
  assert.ok(e.calls.some((c) => {
    const u = new URL(c.url);
    return u.searchParams.get('month') === '2026-12' && !u.searchParams.get('status');
  }), '狀態篩選時另取不含狀態的同月份資料');
});

test('9. 南區主管：Worker 回傳「南區（南一處）」等標籤時只統計各自轄區', () => {
  const e = makeDom();
  const t = e.w.TrustRent._t282;
  const items = ['南一處', '南二處', '高一處', '北一處'].map((requester_dept) => ({ requester_dept, status: 'done' }));
  for (const [name, label, expected] of [
    ['葉芮恩', '南區（南一處）', ['南一處']],
    ['葉建志', '南區（南二處）', ['南二處']],
    ['林昕伶', '高雄', ['高一處']],
  ]) {
    const access = t.dashAccess({ name }, 'area', label);
    assert.deepEqual(Array.from(t.aggregateByOffice(items, access).rows.map((r) => r.office)), expected);
  }
});

test('10. 超過 Worker 預設 100 筆：儀表板與點選清單統計完整筆數', async () => {
  for (const total of [118, 235]) {
    const e = makeDom({ scope: 'all', user: { name: '簡為倢' } });
    const items = Array.from({ length: total }, (_, i) => ({
      id: 'limit-' + i,
      status: i % 2 ? 'done' : 'failed',
      created_at: '2026-12-05T02:00:00Z',
      requester_dept: i < 110 ? '北一處' : '南一處',
    }));
    e.w.fetch = async (url) => {
      const u = new URL(url);
      e.calls.push({ url: String(url) });
      const status = u.searchParams.get('status');
      const limit = Math.min(Number(u.searchParams.get('limit') || 100), 200);
      const requests = items.filter((it) => !status || it.status === status).slice(0, limit);
      return new Response(JSON.stringify({ ok: true, requests, view_scope: 'all', months: ['2026-12'] }));
    };
    e.w.TrustRent.onShow();
    await settle();
    assert.equal(e.d.querySelector('#tr-dash tfoot td:nth-child(2)').textContent, String(total));
    assert.equal(e.d.querySelectorAll('#tr-list .tr-item').length, total);
    e.d.querySelector('#tr-dash tbody tr[data-office="北一處"]').click();
    assert.equal(e.d.querySelectorAll('#tr-list .tr-item').length, 110);
  }
});

test('11. 單一狀態達 200 筆時提示件數可能不完整；一般同事維持原本查詢', async () => {
  const e = makeDom({ scope: 'all', user: { name: '簡為倢' } });
  e.w.fetch = async (url) => {
    const u = new URL(url);
    const status = u.searchParams.get('status');
    const requests = status && status !== 'done' ? [] : Array.from({ length: 200 }, (_, i) => ({
      id: 'cap-' + i, status: 'done', requester_dept: '北一處',
    }));
    return new Response(JSON.stringify({ ok: true, requests, view_scope: 'all', months: ['2026-12'] }));
  };
  e.w.TrustRent.onShow();
  await settle();
  assert.match(e.d.getElementById('tr-dash').textContent, /目前件數可能少於實際件數/);

  const self = makeDom({ scope: 'self', user: { name: '假業務', team: '竹一處', jobTitle: '業務' } });
  self.w.TrustRent.onShow();
  await settle();
  assert.equal(dashHidden(self.d), true);
  assert.ok(self.calls.length > 0);
  for (const c of self.calls) assert.equal(new URL(c.url).searchParams.has('limit'), false);
});
