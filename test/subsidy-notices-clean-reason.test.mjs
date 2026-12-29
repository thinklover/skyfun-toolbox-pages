/* T-206 三百億通知頁：「不合格原因」清理（去掉「如有疑問…電話…傳真」）
 * - 共用 Worker skyfun-toolbox-api：/api/subsidy-notices 回傳 items 前清理（只準備，不部署）
 * - 前端 js/subsidy-notices.js：顯示前再清一次（防呆）
 * JSDOM_PATH=/path/to/jsdom node --test test/subsidy-notices-clean-reason.test.mjs */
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

const W = path.join(WT, 'workers/skyfun-toolbox-api/src');
const notices = await import(pathToFileURL(path.join(W, 'subsidy-notices.js')).href);
const api = await import(pathToFileURL(path.join(W, 'index.js')).href);

/* SPEC C 表：真實文字與預期結果 */
const REAL = [
  ['1151221-系統已有相關資料，故不需要再補件，待租約到期或搬家再補新租約即可。 本次不同意補件，如有疑問請電洽新北市政府住宅補貼專線 電話：02-89798800 傳真：(02)2961-6110',
    '1151221-系統已有相關資料，故不需要再補件，待租約到期或搬家再補新租約即可。 本次不同意補件'],
  ['1151221-須補租約末頁(承租人未簽章、承租人身分證字號未填寫) 本次不同意補件，缺件資料請更正後重新補件，如有疑問請電洽新北市政府住宅補貼專線 電話：02-89798800 傳真：(02)2961-6110',
    '1151221-須補租約末頁(承租人未簽章、承租人身分證字號未填寫) 本次不同意補件，缺件資料請更正後重新補件'],
  ['1151221-租約變更申請書原終止日1151120有誤，查原組約僅承租至1151020，須更正終止日。 本次不同意補件，缺件資料請更正後重新補件，如有疑問請電洽新北市政府城鄉發展局住宅發展科 專線電話：(02)8979-8800 傳真：(02)2961-6110',
    '1151221-租約變更申請書原終止日1151120有誤，查原組約僅承租至1151020，須更正終止日。 本次不同意補件，缺件資料請更正後重新補件'],
  ['1151218-系統已有相同資料，故不須再重複補件。 本次不同意補件，如有疑問請電洽新北市政府城鄉發展局住宅發展科 電話：(02)8979-8800 傳真：(02)2961-6110',
    '1151218-系統已有相同資料，故不須再重複補件。 本次不同意補件'],
];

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
    json: async () => ({ ok: true, mock: false, last_synced_at: '2026-12-22T01:30:00.000Z', items })
  });
  window.eval(fs.readFileSync(path.join(WT, 'js/subsidy-notices.js'), 'utf8'));
  return window;
}

test('前端 cleanReason：SPEC 真實文字精準等於預期、冪等、如有問題舊格式、空值', () => {
  const w = loadFrontend([]);
  const c = w.SubsidyNotices.cleanReason;
  for (const [raw, want] of REAL) {
    assert.equal(c(raw), want);
    assert.equal(c(want), want);
  }
  assert.equal(c('尚缺：新租約，需於租約到期3個月內補件，如有問題可撥打(03)332-4020'), '尚缺：新租約，需於租約到期3個月內補件');
  assert.equal(c('本次不同意補件，缺件資料請更正後重新補件'), '本次不同意補件，缺件資料請更正後重新補件');
  assert.equal(c(null), null);
  assert.equal(c(undefined), null);
  assert.equal(c('，如有疑問請電洽'), null);
  assert.equal(c('字'.repeat(900)).length, 800);
});

test('前端畫面：「不合格原因」欄顯示清理後文字；只剩「如有疑問…」顯示「未知」', async () => {
  const items = REAL.map(([raw], i) => ({
    case_no: 'R' + i, county: '新北市', type: '補件通知', type_code: 'fix', status: '補件不合格', fix_failed: true,
    reason: raw, contact: '02-89798800', received_at: '2026-12-21T02:00:00.000Z', link: 'https://example.com/mail/R' + i
  }));
  items.push({ case_no: 'RX', county: '新北市', type: '補件通知', type_code: 'fix', status: '補件不合格', fix_failed: true,
    reason: '如有疑問請電洽新北市政府住宅補貼專線 電話：02-89798800', contact: '', received_at: '2026-12-21T01:00:00.000Z', link: '' });
  const w = loadFrontend(items);
  await w.SubsidyNotices.mount();
  const doc = w.document;
  REAL.forEach(([, want], i) => {
    const td = doc.querySelector('[data-case="R' + i + '"] td.sn-reason');
    assert.equal(td.textContent, want);
    assert.equal(td.getAttribute('data-label'), '不合格原因');
  });
  assert.equal(doc.querySelector('[data-case="RX"] td.sn-reason').textContent, '未知');
  assert.ok([...doc.querySelectorAll('td.sn-reason')].every((td) => !/如有疑問/.test(td.textContent)));
  /* 聯絡資訊欄不受影響 */
  assert.equal(doc.querySelector('[data-case="R0"] td.sn-contact').textContent, '02-89798800');
});

test('index.html：subsidy-notices.js 版本號為 20261228-t247-t256b（T-256b）、css 為 20261228-t247（T-247）', () => {
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /js\/subsidy-notices\.js\?v=20261228-t247-t256b"/);
  assert.doesNotMatch(html, /js\/subsidy-notices\.js\?v=20261222-addr[12]"/);
  assert.match(html, /css\/subsidy-notices\.css\?v=20261228-t247"/);
});

/* ---------- 共用 Worker ---------- */

const BASE = 'https://skyfun-toolbox-api.dahwork123.workers.dev';
const ENV = {
  ALLOWED_ORIGINS: 'https://toolbox.skyfunsystem.com',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-test',
  SUBSIDY_MAIL_SCAN_URL: 'https://mail-scan.example.com',
  SUBSIDY_MAIL_SCAN_TOKEN: 'scan-test'
};
const ADMIN = { ok: true, user: { id: 'u1', name: '測試行政', team: '行政管理部', jobTitle: '行政專員' } };
const rpc = (obj) => async () => new Response(JSON.stringify(obj), { status: 200 });
const upstreamOf = (items) => async () => new Response(JSON.stringify({ schema_version: 1, generated_at: '2026-12-22T00:00:00.000Z', items }), { status: 200 });
const getReq = (p, auth) => new Request(BASE + p, { method: 'GET', headers: Object.assign({ Origin: 'https://toolbox.skyfunsystem.com' }, auth ? { Authorization: auth } : {}) });
const emptyDb = { prepare() { return { bind() { return { async all() { return { results: [] }; } }; } }; } };

test('Worker cleanReason：SPEC 真實文字精準等於預期；與前端同規則', () => {
  const w = loadFrontend([]);
  for (const [raw, want] of REAL) {
    assert.equal(notices.cleanReason(raw), want);
    assert.equal(notices.cleanReason(raw), w.SubsidyNotices.cleanReason(raw));
  }
  assert.equal(notices.cleanReason(null), null);
  assert.equal(notices.cleanReason('尚缺租約'), '尚缺租約');
});

test('Worker normalizeItem：reason 清理；空值維持空字串；其他欄位不變', () => {
  const n = notices.normalizeItem({ case_no: 'A1', type: '補件通知', fix_failed: true, reason: REAL[1][0], contact: '02-89798800' });
  assert.equal(n.reason, REAL[1][1]);
  assert.equal(n.contact, '02-89798800');
  assert.equal(n.fix_failed, true);
  assert.equal(notices.normalizeItem({ case_no: 'A2' }).reason, '');
  assert.equal(notices.normalizeItem({ case_no: 'A3', reason: '如有疑問請電洽' }).reason, '');
  /* 範例資料原因不含如有疑問 → 不變 */
  const m = notices.MOCK_ITEMS.map(notices.normalizeItem);
  assert.equal(m[0].reason, '尚缺：新租約，需於租約到期3個月內補件');
});

test('Worker GET /api/subsidy-notices（含 D1 地址補值）：每個 item 的 reason 已清理', async () => {
  const items = REAL.map(([raw], i) => ({ case_no: 'W' + i, applicant_name: '王' + i, county: '新北市', type: '補件通知', type_code: 'fix', status: '補件不合格', fix_failed: true, reason: raw }));
  const res = await api.handle(getReq('/api/subsidy-notices', 'Bearer tok-abc'), ENV, { authFetch: rpc(ADMIN), upstreamFetch: upstreamOf(items), subsidyDb: emptyDb });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.items.length, REAL.length);
  REAL.forEach(([, want], i) => assert.equal(body.items.find((x) => x.case_no === 'W' + i).reason, want));
  assert.ok(body.items.every((x) => 'rent_address' in x), 'T-203 地址欄位仍在');
});

test('Worker 401／403 原樣回傳（不經清理）', async () => {
  const r401 = await api.handle(getReq('/api/subsidy-notices'), ENV, { subsidyDb: emptyDb });
  assert.equal(r401.status, 401);
  const r403 = await api.handle(getReq('/api/subsidy-notices', 'Bearer tok-abc'), ENV, {
    subsidyDb: emptyDb, authFetch: rpc({ ok: true, user: { id: 'u2', name: '測試業務', team: '桃一處', jobTitle: '業務' } })
  });
  assert.equal(r403.status, 403);
  assert.equal((await r403.json()).ok, false);
});
