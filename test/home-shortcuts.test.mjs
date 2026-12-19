/* 首頁「我的最愛」與「最近使用」（2026-12-19）
 * node --test test/home-shortcuts.test.mjs   （需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const JS = read('js/home-shortcuts.js');
const INDEX = read('index.html');

const PAGES = [
  ['business', '業務專區', '業務專區'], ['landlord', '房東專區', '業務專區'], ['calculator', '房東稅務試算表', '房東專區'],
  ['business-guide-exam', '執行要點考試', '業務專區'], ['business-service-star', '服務之星', '業務專區'],
  ['administration', '行政專區', '行政專區'], ['admin-points', '行政績效中心', '行政專區'],
  ['finance', '財會專區', '財會專區'], ['biz-supervisor', '業務主管專區', '業務主管專區'],
  ['rentmanager', '租管師專區', '租管師專區'], ['hr', '人資專區', '人資專區'],
  ['business-system-change', '系統欄位更改通報', '業務專區'], ['petition', '簽呈', '行政專區'],
  ['newbie-quest', '新人任務', '新人專區'], ['legal', '法務專區', '法務專區'], ['customer-service', '客服專區', '客服專區'],
  ['termination', '退租專區', '業務專區'], ['complaint-desk', '客訴處理', '客服專區'],
];

function makeDom({ id = 'U1', token = 'TOKEN', caps = {}, url = 'https://toolbox.test/' } = {}) {
  const pages = PAGES.map(([p]) => '<div id="page-' + p + '" class="hidden"></div>').join('');
  const dom = new JSDOM('<!doctype html><body>' +
    '<nav id="app-chrome"><div class="app-chrome-actions"><span id="app-chrome-user"></span><button id="app-chrome-search-toggle"></button></div></nav>' +
    '<div id="home-search-wrap"></div><section id="home-shortcuts" hidden></section><section id="home-my-todos" hidden></section><nav id="layout-header-links"></nav>' +
    pages + '</body>', { runScripts: 'outside-only', url });
  const w = dom.window;
  w.SITE_SEARCH_INDEX = PAGES.map(([page, title, category]) => ({ page, title, category, keywords: '' }))
    .concat([{ file: './docs/weekly-meeting/', title: '業務周會檔案', category: '首頁專區' }]);
  w.skyfunAuth = Object.assign({
    getToken: () => token,
    getUser: () => ({ id, name: '測試' }),
    canEnterAdminZone: () => false,
    canEnterBizSupervisor: () => false,
    canEnterFinanceZone: () => false,
    canEnterRentmanagerZone: () => false,
    canEnterFinanceHr: () => false,
    canEnterCustomerServiceZone: () => false,
    canEnterLegalZone: () => false,
    isCustomerServiceDept: () => false,
  }, caps);
  // 模擬 showPage：權限不足回首頁
  w.showPage = (p) => {
    const u = new URL(w.location.href);
    const adminOnly = ['administration', 'admin-points', 'petition'].includes(p);
    if (adminOnly && !w.skyfunAuth.canEnterAdminZone()) p = 'home';
    if (!p || p === 'home') { u.searchParams.delete('page'); w.document.body.classList.remove('is-subpage'); }
    else { u.searchParams.set('page', p); w.document.body.classList.add('is-subpage'); }
    w.history.replaceState(null, '', u.pathname + u.search);
  };
  w.eval(JS);
  w.HomeShortcuts._test.hookShowPage();
  return { w, doc: w.document, root: () => w.document.getElementById('home-shortcuts'), T: w.HomeShortcuts._test };
}
const tick = () => new Promise((r) => setTimeout(r, 5));
const all = { canEnterAdminZone: () => true, canEnterBizSupervisor: () => true, canEnterFinanceZone: () => true, canEnterRentmanagerZone: () => true, canEnterFinanceHr: () => true, canEnterCustomerServiceZone: () => true, canEnterLegalZone: () => true };

test('index.html：搜尋框之後放置快捷區，並載入 JS／CSS', () => {
  const s = INDEX.indexOf('id="home-search-wrap"');
  const t = INDEX.indexOf('id="home-shortcuts"');
  const n = INDEX.indexOf('id="layout-header-links"');
  assert.ok(s > 0 && t > s && n > t);
  assert.match(INDEX, /js\/home-shortcuts\.js\?v=20261219-hsc1/);
  assert.match(INDEX, /css\/home-shortcuts\.css\?v=20261219-hsc1/);
});

test('釘選／取消釘選，並顯示在我的最愛', () => {
  const { T, root, w } = makeDom({ caps: all });
  assert.equal(T.addFav('landlord').ok, true);
  assert.equal(T.addFav('landlord').reason, 'exists');
  assert.equal(T.visibleFav().join(','), 'landlord');
  T.paint();
  assert.match(root().textContent, /我的最愛/);
  assert.match(root().textContent, /房東專區/);
  root().querySelector('[data-hsc-unpin="landlord"]').click();
  assert.equal(T.visibleFav().length, 0);
  assert.equal(w.localStorage.getItem(T.LS_PREFIX + 'U1').includes('landlord'), false);
});

test('上限 12 個：第 13 個被拒並提示', () => {
  const { T, root } = makeDom({ caps: all });
  const list = T.catalog().map((c) => c.page);
  assert.ok(list.length >= 13);
  list.slice(0, 12).forEach((p) => assert.equal(T.addFav(p).ok, true));
  const r = T.addFav(list[12]);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'limit');
  assert.equal(T.load().fav.length, 12);
  root().querySelector('[data-hsc-manage]').click();
  root().querySelector('[data-hsc-toggle="' + list[12] + '"]').click();
  assert.match(root().textContent, /最多 12 個/);
});

test('管理面板：只列出有權限的工具，可搜尋並釘選', () => {
  const { root } = makeDom();
  root().querySelector('[data-hsc-manage]').click();
  assert.ok(root().querySelector('[data-hsc-toggle="landlord"]'));
  assert.equal(root().querySelector('[data-hsc-toggle="admin-points"]'), null, '無權限的行政頁不列出');
  const inp = root().querySelector('[data-hsc-query]');
  inp.value = '稅務';
  inp.dispatchEvent(new inp.ownerDocument.defaultView.Event('input', { bubbles: true }));
  assert.ok(root().querySelector('[data-hsc-toggle="calculator"]'));
  assert.equal(root().querySelector('[data-hsc-toggle="landlord"]'), null);
  root().querySelector('[data-hsc-toggle="calculator"]').click();
  assert.ok(root().querySelector('[data-hsc-unpin="calculator"]'));
});

test('最近使用：自動記錄、去重、最新在前、最多 8 個；清除紀錄', async () => {
  const { w, T, root } = makeDom({ caps: all });
  const seq = ['landlord', 'calculator', 'business', 'landlord', 'finance', 'hr', 'legal', 'rentmanager', 'termination', 'newbie-quest'];
  for (const p of seq) { w.showPage(p); await tick(); }
  const rec = Array.from(T.visibleRecent());
  assert.equal(rec[0], 'newbie-quest');
  assert.equal(rec[1], 'termination');
  assert.equal(rec.filter((p) => p === 'landlord').length, 1);
  assert.ok(rec.length <= 8);
  w.showPage('home'); await tick();
  assert.equal(Array.from(T.visibleRecent())[0], 'newbie-quest', '回首頁不記錄');
  T.paint();
  root().querySelector('[data-hsc-clear]').click();
  assert.equal(T.visibleRecent().length, 0);
});

test('無權限頁不會被記錄：被導回首頁時不寫入', async () => {
  const { w, T } = makeDom();
  w.showPage('admin-points'); await tick();
  assert.equal(T.load().recent.length, 0);
});

test('依登入帳號隔離', () => {
  const a = makeDom({ id: 'A', caps: all });
  a.T.addFav('landlord');
  a.T.recordRecent('calculator');
  const saved = a.w.localStorage.getItem(a.T.LS_PREFIX + 'A');
  const b = makeDom({ id: 'B', caps: all });
  b.w.localStorage.setItem(a.T.LS_PREFIX + 'A', saved);
  assert.equal(b.T.load().fav.length, 0);
  assert.equal(b.T.load().recent.length, 0);
  assert.equal(a.T.accountKey(), 'A');
});

test('權限過濾：已存的無權限頁與不存在的頁不顯示，權限恢復後再顯示', () => {
  const { w, T } = makeDom({ caps: all });
  T.addFav('admin-points');
  T.addFav('landlord');
  T.recordRecent('finance');
  w.skyfunAuth.canEnterAdminZone = () => false;
  assert.equal(Array.from(T.visibleFav()).join(','), 'landlord');
  w.localStorage.setItem(T.LS_PREFIX + 'U1', JSON.stringify({ fav: ['landlord', 'no-such-page'], recent: ['ghost'] }));
  assert.equal(Array.from(T.visibleFav()).join(','), 'landlord');
  assert.equal(T.visibleRecent().length, 0);
  assert.equal(T.addFav('admin-points').reason, 'forbidden');
  w.skyfunAuth.canEnterAdminZone = () => true;
});

test('點擊跳轉對應頁面', () => {
  const { w, T, root } = makeDom({ caps: all });
  T.addFav('calculator');
  T.recordRecent('landlord');
  T.paint();
  const calls = [];
  const orig = w.showPage;
  w.showPage = (p) => { calls.push(p); return orig(p); };
  root().querySelector('[data-hsc-go="calculator"]').click();
  root().querySelector('[data-hsc-go="landlord"]').click();
  assert.equal(calls.join(','), 'calculator,landlord');
});

test('工具頁標題列：☆ 可釘選／取消', () => {
  const { w, T, doc } = makeDom({ caps: all, url: 'https://toolbox.test/?page=landlord' });
  w.document.body.classList.add('is-subpage');
  T.paint();
  const btn = doc.getElementById('hsc-chrome-pin');
  assert.ok(btn && !btn.hidden);
  assert.equal(btn.textContent, '☆');
  btn.click();
  assert.equal(T.isFav('landlord'), true);
  assert.equal(doc.getElementById('hsc-chrome-pin').textContent, '⭐');
  doc.getElementById('hsc-chrome-pin').click();
  assert.equal(T.isFav('landlord'), false);
});

test('未登入：不顯示、不記錄', () => {
  const { T, root } = makeDom({ token: '' });
  T.paint();
  assert.equal(root().hidden, true);
  T.recordRecent('landlord');
  assert.equal(T.addFav('landlord').reason, 'login');
});

test('標題跳脫防 XSS', () => {
  const { w, T, root } = makeDom({ caps: all });
  w.SITE_SEARCH_INDEX.push({ page: 'xss', title: '<img src=x onerror=alert(1)>', category: '"><b>' });
  const d = w.document.createElement('div'); d.id = 'page-xss'; w.document.body.appendChild(d);
  T.addFav('xss');
  T.paint();
  assert.equal(root().querySelector('img'), null);
  assert.match(root().innerHTML, /&lt;img/);
});
