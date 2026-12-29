/* T-247 三百億補件通知：移除列表上「設定補件狀態 ›」文字，保留點列／Enter 開啟 #sn-fix-modal
 * 不連網：fetch 全部由測試內的假伺服器處理（沿用 t239 的方式）。
 * 執行：JSDOM_PATH=... node --test test/t247-subsidy-remove-link-text.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
function loadJsdom() {
  if (process.env.JSDOM_PATH) return require(process.env.JSDOM_PATH);
  const paths = [...String(process.env.NODE_PATH || '').split(path.delimiter), '/workspace/t232-trust-rent-acl/testdeps/node_modules'].filter(Boolean);
  for (const p of paths) {
    try { return require(require.resolve('jsdom', { paths: [p] })); } catch { /* next */ }
  }
  return require('jsdom');
}
const { JSDOM } = loadJsdom();

const FIX_JS = fs.readFileSync(path.join(WT, 'js/subsidy-fix-status.js'), 'utf8');
const SN_JS = fs.readFileSync(path.join(WT, 'js/subsidy-notices.js'), 'utf8');
const CSS = fs.readFileSync(path.join(WT, 'css/subsidy-notices.css'), 'utf8');
const INDEX = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
const TOKEN = 'tok-t247';

const ITEMS = [
  { case_no: 'FIX-A', applicant_name: '王小明', county: '桃園市', type: '補件通知', status: '待補件', fix_failed: true, reason: '尚缺租約影本', contact: '03-0000-0000', received_at: '2026-12-16T02:15:00.000Z', link: 'https://example.com/a', rent_address: '桃園市桃園區範例路 1 號' },
  { case_no: 'FIX-B', applicant_name: '李小華', county: '臺北市', type: '補件通知', status: '審核中', fix_failed: false, reason: '', contact: '', received_at: '2026-12-09T05:30:00.000Z', link: 'https://example.com/b' },
  { case_no: 'REJ-A', applicant_name: '林退件', county: '臺南市', type: '退件通知', status: '退件', fix_failed: true, reason: '資格不符', contact: '', received_at: '2026-12-14T03:05:00.000Z', link: 'https://example.com/r' }
];

const HTML = `<!DOCTYPE html><html><body>
  <p id="sn-mock-banner" hidden></p>
  <p id="sn-synced"></p>
  <input type="checkbox" id="sn-sample-toggle">
  <button id="sn-refresh" type="button"></button>
  <div id="sn-type-chips"></div>
  <div id="sn-county-chips"></div>
  <p id="sn-msg" hidden></p>
  <div id="sn-list"></div>
</body></html>`;

function makeServer() {
  const srv = {
    calls: [],
    async fetch(url, init = {}) {
      const u = new URL(String(url));
      const method = (init.method || 'GET').toUpperCase();
      srv.calls.push({ path: u.pathname, method });
      const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
      if ((init.headers || {}).Authorization !== 'Bearer ' + TOKEN) return json(401, { ok: false });
      if (method !== 'GET') return json(500, { ok: false, error: 'T-247 測試不應寫入' });
      if (u.pathname === '/api/subsidy-notices') {
        return json(200, { ok: true, mock: false, sample: false, last_synced_at: '2026-12-20T01:30:00.000Z', items: ITEMS });
      }
      if (u.pathname === '/api/subsidy-fix-status') return json(200, { ok: true, ns: u.searchParams.get('ns') || 'live', items: [] });
      return json(404, { ok: false });
    }
  };
  return srv;
}

const windows = [];
function loadPage() {
  const dom = new JSDOM(HTML, { url: 'https://toolbox.skyfunsystem.com/', runScripts: 'dangerously', pretendToBeVisual: true });
  windows.push(dom.window);
  const w = dom.window;
  const srv = makeServer();
  w.skyfunAuth = { getToken: () => TOKEN };
  w.fetch = (url, init) => srv.fetch(url, init);
  w.eval(FIX_JS);
  w.eval(SN_JS);
  return { w, doc: w.document, SN: w.SubsidyNotices, srv };
}
test.after(() => { for (const w of windows) w.close(); });

const rowOf = (doc, cn) => doc.querySelector('#sn-list tbody tr.sn-item[data-case="' + cn + '"]');
const modal = (doc) => doc.getElementById('sn-fix-modal');
const writes = (srv) => srv.calls.filter((c) => c.method !== 'GET');
const key = (w, k) => new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });

test('列表沒有 .sn-fix-hint，列表文字不含「設定補件狀態」', async () => {
  const p = loadPage();
  await p.SN.mount();
  const list = p.doc.getElementById('sn-list');
  assert.equal(list.querySelectorAll('tbody tr.sn-item').length, 3);
  assert.equal(list.querySelectorAll('.sn-fix-hint').length, 0);
  assert.ok(!/設定補件狀態/.test(list.textContent));
  assert.ok(!/sn-fix-hint/.test(SN_JS), 'JS 不再建立 .sn-fix-hint');
  assert.ok(!/設定補件狀態 ›/.test(SN_JS));
  assert.equal(writes(p.srv).length, 0);
});

test('補件通知列仍有 sn-fix-item、tabindex=0、aria-haspopup=dialog；狀態徽章仍在', async () => {
  const p = loadPage();
  await p.SN.mount();
  for (const cn of ['FIX-A', 'FIX-B']) {
    const tr = rowOf(p.doc, cn);
    assert.ok(tr.classList.contains('sn-fix-item'), cn);
    assert.equal(tr.getAttribute('tabindex'), '0');
    assert.equal(tr.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(tr.getAttribute('title'), '點選以設定補件狀態', 'title 滑鼠提示保留');
    assert.ok(tr.querySelector('td.sn-col-type .sn-fix-badge'), cn + ' 狀態徽章保留');
  }
  assert.match(SN_JS, /makeRowClickable\(tr, it\);/);
});

test('點擊整列、點擊列內儲存格（案件編號 td）、Enter 都仍開啟 #sn-fix-modal', async () => {
  const p = loadPage();
  await p.SN.mount();
  rowOf(p.doc, 'FIX-A').click();
  assert.ok(modal(p.doc), '點整列開啟');
  p.SN.closeFixModal();
  assert.equal(modal(p.doc), null);

  rowOf(p.doc, 'FIX-A').querySelector('td.sn-case').click();
  assert.ok(modal(p.doc), '點案件編號儲存格開啟');
  p.SN.closeFixModal();

  rowOf(p.doc, 'FIX-B').querySelector('td.sn-name').click();
  assert.ok(modal(p.doc), '點申請人儲存格開啟');
  p.SN.closeFixModal();

  const tr = rowOf(p.doc, 'FIX-B');
  tr.focus();
  const ev = key(p.w, 'Enter');
  tr.dispatchEvent(ev);
  assert.ok(modal(p.doc), 'Enter 開啟');
  assert.equal(ev.defaultPrevented, true);
  p.SN.closeFixModal();

  rowOf(p.doc, 'FIX-A').dispatchEvent(key(p.w, ' '));
  assert.ok(modal(p.doc), '空白鍵開啟');
  p.SN.closeFixModal();
  assert.equal(writes(p.srv).length, 0, '不發出寫入請求');
});

test('退件通知列仍不可開啟補件視窗', async () => {
  const p = loadPage();
  await p.SN.mount();
  const rej = rowOf(p.doc, 'REJ-A');
  assert.ok(!rej.classList.contains('sn-fix-item'));
  assert.equal(rej.hasAttribute('tabindex'), false);
  assert.equal(rej.querySelector('.sn-fix-badge, .sn-fix-hint'), null);
  rej.click();
  rej.querySelector('td.sn-case').click();
  rej.dispatchEvent(key(p.w, 'Enter'));
  assert.equal(modal(p.doc), null);
  assert.equal(p.SN.openFixModal(ITEMS[2]), null);
  assert.equal(writes(p.srv).length, 0);
});

test('CSS：保留 tr.sn-fix-item 游標／hover／focus-visible，移除 .sn-fix-hint', () => {
  assert.match(CSS, /tr\.sn-fix-item \{ cursor: pointer; \}/);
  assert.match(CSS, /tr\.sn-fix-item:hover td \{ background: #eef2ff; \}/);
  assert.match(CSS, /tr\.sn-fix-item:focus-visible \{ outline: 2px solid #1d4ed8; outline-offset: -2px; \}/);
  assert.ok(!/sn-fix-hint/.test(CSS));
});

test('index.html：subsidy-notices.css 版本號為 20261228-t247；js 為 20261228-t247-t256b（T-256b）', () => {
  assert.match(INDEX, /<link rel="stylesheet" href="\.\/css\/subsidy-notices\.css\?v=20261228-t247">/);
  assert.match(INDEX, /<script src="\.\/js\/subsidy-notices\.js\?v=20261228-t247-t256b"><\/script>/);
  assert.equal((INDEX.match(/\?v=20261228-t247"/g) || []).length, 1);
  assert.equal((INDEX.match(/\?v=20261228-t247-t256b"/g) || []).length, 1);
});
