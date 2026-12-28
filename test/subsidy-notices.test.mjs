/* 三百億退件／補件通知：排除補件結果未知、條列式顯示、縣市／類型計數
 * JSDOM_PATH=/tmp/jsdom-pkg/node_modules/jsdom node --test test/subsidy-notices.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.TNC_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');

const worker = await import(pathToFileURL(path.join(WT, 'workers/skyfun-toolbox-api/src/subsidy-notices.js')).href);
const api = await import(pathToFileURL(path.join(WT, 'workers/skyfun-toolbox-api/src/index.js')).href);

const ADMIN = { ok: true, user: { id: 'u1', name: '測試行政', team: '行政管理部', jobTitle: '行政專員' } };
const ENV = {
  ALLOWED_ORIGINS: 'https://toolbox.skyfunsystem.com',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-test',
  SUBSIDY_MAIL_SCAN_URL: 'https://mail-scan.example.com',
  SUBSIDY_MAIL_SCAN_TOKEN: 'scan-test'
};

function req(pathname) {
  return new Request('https://skyfun-toolbox-api.dahwork123.workers.dev' + pathname, {
    method: 'GET',
    headers: { Authorization: 'Bearer tok-abc', Origin: 'https://toolbox.skyfunsystem.com' }
  });
}

const MIXED = [
  { case_no: 'FIX-BAD', county: '桃園市', type: '補件通知', type_code: 'fix', status: '待補件', fix_failed: true, reason: '尚缺租約', contact: '03-0000-0000', received_at: '2026-12-16T02:15:00.000Z', link: 'https://example.com/mail/FIX-BAD' },
  { case_no: 'FIX-OK', county: '臺北市', type: '補件通知', type_code: 'fix', status: '審核中', fix_failed: false, has_pending_fix: true, reason: '', contact: '02-0000-0001', received_at: '2026-12-09T05:30:00.000Z', link: 'https://example.com/mail/FIX-OK' },
  { case_no: 'FIX-UNK', county: '臺中市', type: '補件通知', type_code: 'fix', status: '審核中', fix_failed: null, reason: '', contact: '', received_at: '2026-12-15T09:40:00.000Z', link: 'https://example.com/mail/FIX-UNK' },
  { case_no: 'REJ-OK', county: '臺南市', type: '退件通知', type_code: 'rejection', status: '退件', fix_failed: true, reason: '資格不符', contact: '06-000-0000', received_at: '2026-12-14T03:05:00.000Z', link: 'https://example.com/mail/REJ-OK' },
  { case_no: 'REJ-UNK', county: '高雄市', type: '退件通知', type_code: 'rejection', status: '退件', fix_failed: null, reason: '文件逾期未補', contact: '', received_at: '2026-12-13T07:20:00.000Z', link: 'https://example.com/mail/REJ-UNK' },
  { case_no: 'DONE', county: '新北市', type: '補件通知', type_code: 'fix', status: '已完成申請', fix_failed: false, has_pending_fix: false, reason: '', contact: '', received_at: '2026-12-11T01:00:00.000Z', link: 'https://example.com/mail/DONE' }
];

test('Worker filterNotices：補件結果未知排除；合格／不合格補件與退件（含結果未知）保留', () => {
  const kept = worker.filterNotices(MIXED.map(worker.normalizeItem), '', '');
  assert.deepEqual(kept.map((i) => i.case_no).sort(), ['FIX-BAD', 'FIX-OK', 'REJ-OK', 'REJ-UNK']);
  assert.equal(worker.isUnknownFixNotice({ type: '補件通知', fix_failed: null }), true);
  assert.equal(worker.isUnknownFixNotice({ type: '補件通知', fix_failed: true }), false);
  assert.equal(worker.isUnknownFixNotice({ type: '補件通知', fix_failed: false }), false);
  assert.equal(worker.isUnknownFixNotice({ type: '退件通知', fix_failed: null }), false);
  const sample = worker.filterNotices(worker.MOCK_ITEMS.map(worker.normalizeItem), '', '');
  assert.ok(!sample.some((i) => i.case_no === '115I000102'), '範例未知補件不得列入');
  assert.ok(sample.some((i) => i.case_no === '115I000110'), '範例未知結果的退件仍保留');
  assert.ok(sample.some((i) => i.case_no === '115I000108' && i.fix_failed === false));
  assert.ok(sample.some((i) => i.case_no === '115I049713' && i.fix_failed === true));
});

test('Worker handle：上游補件結果未知不回傳，退件未知結果不誤殺', async () => {
  const deps = {
    authFetch: async () => new Response(JSON.stringify(ADMIN), { status: 200 }),
    upstreamFetch: async () => new Response(JSON.stringify({ schema_version: 1, generated_at: '2026-12-18T00:00:00.000Z', items: MIXED }), { status: 200 })
  };
  const all = await (await api.handle(req('/api/subsidy-notices'), ENV, deps)).json();
  assert.deepEqual(all.items.map((i) => i.case_no).sort(), ['FIX-BAD', 'FIX-OK', 'REJ-OK', 'REJ-UNK']);
  const fix = await (await api.handle(req('/api/subsidy-notices?type=fix'), ENV, deps)).json();
  assert.deepEqual(fix.items.map((i) => i.case_no).sort(), ['FIX-BAD', 'FIX-OK']);
  const rej = await (await api.handle(req('/api/subsidy-notices?type=rejection'), ENV, deps)).json();
  assert.deepEqual(rej.items.map((i) => i.case_no).sort(), ['REJ-OK', 'REJ-UNK']);
});

function loadFrontend(items) {
  const html = `<!DOCTYPE html><html><body>
    <p id="sn-mock-banner" hidden></p>
    <p id="sn-synced"></p>
    <input type="checkbox" id="sn-sample-toggle">
    <button id="sn-refresh" type="button"></button>
    <div id="sn-type-chips"></div>
    <div id="sn-county-chips"></div>
    <p id="sn-msg" hidden></p>
    <div id="sn-list"></div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'https://toolbox.skyfunsystem.com/', runScripts: 'dangerously' });
  const { window } = dom;
  window.skyfunAuth = { getToken: () => 'tok-test' };
  window.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, mock: true, sample: true, last_synced_at: '2026-12-17T01:30:00.000Z', items })
  });
  window.eval(fs.readFileSync(path.join(WT, 'js/subsidy-notices.js'), 'utf8'));
  return window;
}

test('前端 filterItems／計數：未知補件排除，縣市與類型件數等於過濾後條列', async () => {
  const w = loadFrontend(MIXED);
  const SN = w.SubsidyNotices;
  const valid = SN.filterItems(MIXED, '', '');
  assert.deepEqual(valid.map((i) => i.case_no).sort(), ['FIX-BAD', 'FIX-OK', 'REJ-OK', 'REJ-UNK']);
  assert.equal(SN.filterItems(MIXED, '', 'fix').length, 2);
  assert.equal(SN.filterItems(MIXED, '', 'rejection').length, 2);
  const types = SN.countByType(MIXED, '');
  assert.equal(types.all, 4);
  assert.equal(types.fix, 2);
  assert.equal(types.rejection, 2);
  const counties = SN.countByCounty(MIXED, '');
  assert.equal(counties.reduce((s, x) => s + x.count, 0), valid.length);
  assert.equal(SN.countByCounty(MIXED, 'fix').reduce((s, x) => s + x.count, 0), 2);
  assert.equal(SN.countByType(MIXED, '桃園市').all, 1);
  assert.equal(SN.isUnknownFixNotice({ type: '補件通知', fix_failed: null }), true);
  assert.equal(SN.isUnknownFixNotice({ type: '退件通知', fix_failed: null }), false);
});

test('前端畫面：條列表格、未知補件不顯示、徽章件數與列數一致', async () => {
  const w = loadFrontend(MIXED);
  await w.SubsidyNotices.mount();
  const doc = w.document;
  assert.equal(doc.querySelectorAll('.sn-card').length, 0);
  const rows = [...doc.querySelectorAll('#sn-list tbody tr.sn-item')];
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.getAttribute('data-case')).sort(), ['FIX-BAD', 'FIX-OK', 'REJ-OK', 'REJ-UNK']);
  assert.equal(doc.querySelector('[data-case="FIX-UNK"]'), null);
  assert.ok(doc.querySelector('[data-case="REJ-UNK"]'));
  assert.match(doc.querySelector('[data-case="FIX-BAD"] .sn-fix').textContent, /不合格/);
  assert.match(doc.querySelector('[data-case="FIX-OK"] .sn-fix').textContent, /合格/);
  assert.equal(doc.querySelector('[data-case="FIX-BAD"] .sn-fix').classList.contains('sn-fix--bad'), true);
  assert.equal(doc.querySelector('[data-case="FIX-OK"] .sn-fix').classList.contains('sn-fix--ok'), true);
  assert.equal(doc.querySelector('[data-case="REJ-UNK"] .sn-contact').textContent, '—');
  assert.match(doc.querySelector('[data-case="FIX-BAD"] .sn-reason').textContent, /尚缺租約/);
  /* T-239：移除「原文」欄（開啟原文連結），即使資料有 link 也不顯示 */
  assert.equal(doc.querySelector('#sn-list .sn-link-a, #sn-list td.sn-link'), null);
  assert.ok(!/開啟原文/.test(doc.getElementById('sn-list').textContent));

  const typeBadges = {};
  doc.querySelectorAll('#sn-type-chips .sn-chip').forEach((b) => {
    typeBadges[b.getAttribute('data-type') || 'all'] = Number(b.querySelector('.sn-chip-badge').textContent);
  });
  assert.equal(typeBadges.all, rows.length);
  assert.equal(typeBadges.fix, 2);
  assert.equal(typeBadges.rejection, 2);

  const allCounty = doc.querySelector('#sn-county-chips .sn-chip[data-county=""] .sn-chip-badge');
  assert.equal(Number(allCounty.textContent), rows.length);

  await w.SubsidyNotices.selectType('fix');
  const fixRows = doc.querySelectorAll('#sn-list tbody tr.sn-item');
  assert.equal(fixRows.length, 2);
  const fixBadge = doc.querySelector('#sn-type-chips .sn-chip[data-type="fix"] .sn-chip-badge');
  assert.equal(Number(fixBadge.textContent), fixRows.length);
  assert.equal(Number(doc.querySelector('#sn-county-chips .sn-chip[data-county=""] .sn-chip-badge').textContent), fixRows.length);

  await w.SubsidyNotices.selectType('');
  await w.SubsidyNotices.selectCounty('臺南市');
  const tnRows = doc.querySelectorAll('#sn-list tbody tr.sn-item');
  assert.equal(tnRows.length, 1);
  assert.equal(tnRows[0].getAttribute('data-case'), 'REJ-OK');
  assert.equal(Number(doc.querySelector('#sn-county-chips .sn-chip[data-county="臺南市"] .sn-chip-badge').textContent), tnRows.length);
});

test('index.html 快取版本與頁寬已更新，控制項仍在', () => {
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /js\/subsidy-notices\.js\?v=20261228-prod1/);
  assert.match(html, /css\/subsidy-notices\.css\?v=20261228-prod1/);
  assert.match(html, /id="page-admin-subsidy-notices" class="hidden max-w-7xl mx-auto space-y-4"/);
  for (const id of ['sn-type-chips', 'sn-county-chips', 'sn-synced', 'sn-sample-toggle', 'sn-refresh', 'sn-list']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
});

test('T-203 租屋地址欄：表頭在申請人後、有地址顯示（去空白）、多筆原字串、沒有欄位或空值顯示「—」', async () => {
  const items = MIXED.map((it) => Object.assign({}, it));
  items[0].rent_address = '  桃園市桃園區範例路 1 號  ';
  items[1].rent_address = '臺北市甲路1號／臺北市乙路2號';
  items[3].rent_address = null;
  /* items[4]（REJ-UNK）完全沒有 rent_address 欄位 */
  const w = loadFrontend(items);
  await w.SubsidyNotices.mount();
  const doc = w.document;
  const heads = [...doc.querySelectorAll('#sn-list thead th')].map((th) => th.textContent);
  assert.equal(heads[heads.indexOf('申請人') + 1], '租屋地址');
  assert.equal(heads.length, 10); /* T-239：移除「原文」欄；T-245：新增「行政完成時間」欄 → 10 欄 */
  assert.equal(heads.indexOf('行政完成時間') + 1, heads.indexOf('收信時間')); /* T-245：行政完成時間緊接在收信時間前 */
  assert.ok(heads.indexOf('行政完成時間') > 0);
  assert.ok(!heads.includes('原文'));
  const a = (cn) => doc.querySelector('[data-case="' + cn + '"] td.sn-address');
  assert.equal(a('FIX-BAD').textContent, '桃園市桃園區範例路 1 號');
  assert.equal(a('FIX-BAD').getAttribute('data-label'), '租屋地址');
  assert.equal(a('FIX-BAD').previousElementSibling.className, 'sn-name');
  assert.equal(a('FIX-OK').textContent, '臺北市甲路1號／臺北市乙路2號');
  assert.equal(a('REJ-OK').textContent, '—');
  assert.equal(a('REJ-UNK').textContent, '—');
  assert.equal(w.SubsidyNotices.rentAddressOf({}), '—');
  assert.equal(w.SubsidyNotices.rentAddressOf(null), '—');
  assert.equal(w.SubsidyNotices.rentAddressOf({ rent_address: '   ' }), '—');
});

test('T-203 API 預設走正式共用 Worker（不走 preview），仍可用 SKYFUN_TOOLBOX_API_BASE 覆寫', () => {
  const w = loadFrontend([]);
  assert.match(w.SubsidyNotices.buildUrl('', '', false), /^https:\/\/skyfun-toolbox-api\.dahwork123\.workers\.dev\/api\/subsidy-notices$/);
  const src = fs.readFileSync(path.join(WT, 'js/subsidy-notices.js'), 'utf8');
  assert.ok(!src.includes('skyfun-toolbox-api-preview'));
  assert.match(src, /window\.SKYFUN_TOOLBOX_API_BASE \|\|/);
  const css = fs.readFileSync(path.join(WT, 'css/subsidy-notices.css'), 'utf8');
  assert.match(css, /\.sn-address \{[^}]*overflow-wrap: anywhere/);
});
