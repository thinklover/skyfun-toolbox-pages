/**
 * T-164：葉芮恩可以看到行政教育訓練（行政績效中心 → 個人績效 → 行政教育訓練）。
 * 執行：JSDOM_PATH=... node --test test/ye-ruien-admin-training.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = process.env.T164_WT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const INDEX = read('index.html');
const AUTH = read('js/toolbox-auth.js');

function pageHtml() {
  const start = INDEX.indexOf('<div id="page-admin-points"');
  assert.ok(start > 0, '找不到 #page-admin-points');
  let depth = 0;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(INDEX))) {
    depth += m[0] === '</div>' ? -1 : 1;
    if (depth === 0) return INDEX.slice(start, m.index + 6);
  }
  throw new Error('page-admin-points 沒有結尾');
}

const STAFF = [
  { name: '王行政', status: '在職', kind: '正職', region: '台南', office: '南一處', hireDate: '2025-01-02' },
  { name: '林行政', status: '在職', kind: '正職', region: '台北', office: '北一處', hireDate: '2025-03-02' }
];

async function boot(user) {
  const dom = new JSDOM('<!doctype html><html><body>' + pageHtml() + '</body></html>', { runScripts: 'outside-only', url: 'https://skyfun-toolbox-preview.pages.dev/' });
  const w = dom.window;
  w.HTMLElement.prototype.scrollIntoView = function () {};
  const calls = [];
  w.fetch = async (url) => {
    calls.push(String(url));
    const body = { ok: true, fields: [], rows: [], pending: 0, suppressIds: [], credits: [], contracts: [], version: 2, empty: true };
    return { ok: true, status: 200, json: async () => body };
  };
  w.skyfunAuth = {
    getToken: () => 'tok',
    getUser: () => user,
    rpc: async (name) => {
      calls.push('rpc:' + name);
      if (name === 'admin_points_view') return { ok: true, staff: STAFF, manual: [], opinions: [], checks: [], incidents: [], excluded: [] };
      return { ok: true, items: [], rows: [] };
    }
  };
  for (const f of ['js/admin-points-core.js', 'js/admin-points-charts.js', 'js/admin-training-content.js', 'js/admin-points.js']) w.eval(read(f));
  w.adminPointsInit();
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 20));
    if (w.document.querySelector('#apt-body')?.innerHTML.trim()) break;
  }
  await new Promise((r) => setTimeout(r, 50));
  return { w, calls, body: () => w.document.getElementById('apt-body').innerHTML };
}

const tab = (w, k) => w.document.querySelector('.apt-tab[data-tab="' + k + '"]');

test('葉芮恩：進行政績效中心直接看到「個人績效 → 行政教育訓練」五週課程與教材', async () => {
  const { w, body } = await boot({ name: '葉芮恩', team: '南一處', jobTitle: '營業區協理' });
  assert.ok(tab(w, 'person').classList.contains('is-active'), '預設打開個人績效');
  const h = body();
  assert.match(h, /data-train-only="葉芮恩"/);
  assert.match(h, /📘 行政教育訓練（五週課程）/);
  assert.match(h, /data-train-node="/, '有課程卡可點');
  assert.match(h, /教育訓練/);
  const sel = w.document.getElementById('apt-person');
  const names = [...sel.options].map((o) => o.value).filter(Boolean);
  assert.equal(names.join(','), '葉芮恩', '下拉只有自己，不會出現行政人員');
  assert.doesNotMatch(h, /王行政|林行政/, '看不到別人的明細');
});

test('葉芮恩：點課程卡展開教材；切回點數月累計後再回個人績效仍可看', async () => {
  const { w, body } = await boot({ name: '葉芮恩', team: '南一處', jobTitle: '營業區協理' });
  const card = w.document.querySelector('[data-train-node]');
  card.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  assert.match(body(), /apt-train-page/, '課程內容展開');
  tab(w, 'month').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.doesNotMatch(body(), /data-train-only/);
  tab(w, 'person').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.match(body(), /data-train-only="葉芮恩"/);
});

test('不誤開：葉芮恩不會變成可看全部／整區、不能抽查、不顯示重新抓取', async () => {
  const { w } = await boot({ name: '葉芮恩', team: '南一處', jobTitle: '營業區協理' });
  const Core = w.AdminPointsCore;
  assert.equal(Core.canViewPerson('葉芮恩', '王行政', STAFF), false);
  assert.equal(Core.isSupervisor('葉芮恩'), false);
  assert.equal(Core.canSpotCheck('葉芮恩'), false);
  assert.equal(tab(w, 'spot').hidden, true);
  assert.equal(tab(w, 'autospot').hidden, true);
  assert.equal(w.document.getElementById('apt-refresh')?.hidden ?? true, true);
});

test('其他人不受影響：同樣不在行政名單的區協理仍是「請選擇人員」，預設分頁不變', async () => {
  const { w, body } = await boot({ name: '葉建志', team: '南二處', jobTitle: '營業區協理' });
  assert.ok(tab(w, 'month').classList.contains('is-active'));
  tab(w, 'person').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.doesNotMatch(body(), /data-train-only/);
  assert.match(body(), /請選擇人員/);
});

test('行政人員本人照舊看自己的完整個人績效（不是教育訓練限定畫面）', async () => {
  const { w, body } = await boot({ name: '王行政', team: '行政管理部', jobTitle: '行政專員' });
  tab(w, 'person').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.doesNotMatch(body(), /data-train-only/);
  assert.match(body(), /apt-profile/);
});

test('權限函式：營業區協理本來就能進行政專區（不必改 toolbox-auth）；業務主管專區、全區名單沒有加她', () => {
  assert.match(AUTH, /if \(title === '營業區協理' \|\| title === '區協理'\) return true;/);
  const full = AUTH.match(/const FULL_ACCESS_NAMES = new Set\(\[([^\]]*)\]\)/)[1];
  assert.doesNotMatch(full, /葉芮恩/);
  const zones = AUTH.match(/const ZONES_EXCEPT_GM_BIZSUP_NAMES = new Set\(\[([^\]]*)\]\)/)[1];
  assert.doesNotMatch(zones, /葉芮恩/);
  const ap = read('js/admin-points.js');
  assert.equal((ap.match(/葉芮恩/g) || []).length >= 1, true);
  assert.match(ap, /const TRAINING_VIEW_NAMES = new Set\(\['葉芮恩'\]\);/);
  const core = read('js/admin-points-core.js');
  assert.match(core, /const VIEW_ALL = new Set\(\['簡為倢', '邱奕棋', '黃怡婷'\]\);/);
  assert.doesNotMatch(core.match(/const VIEW_AREA = new Map\(\[[\s\S]*?\]\);/)[0], /葉芮恩/);
});

test('一般業務仍被擋在行政專區外（行政績效中心屬行政專區頁）', () => {
  const fn = new Function('session', AUTH.match(/function hasFullToolboxAccess\(\) \{[\s\S]*?\n  \}/)[0] + '\n' +
    AUTH.match(/function hasZonesExceptGmBizSupAccess\(\) \{[\s\S]*?\n  \}/)[0] + '\n' +
    AUTH.match(/const FULL_ACCESS_NAMES = [^\n]*/)[0] + '\n' + AUTH.match(/const ZONES_EXCEPT_GM_BIZSUP_NAMES = [^\n]*/)[0] + '\n' +
    AUTH.match(/const ADMIN_ZONE_EXTRA_NAMES = [^\n]*/)[0] + '\n' +
    /* T-256b：canEnterAdminZone 拆成原規則 canEnterAdminZoneBase＋客服 9 人名單 */
    AUTH.match(/const ADMIN_ZONE_CS_VIEW_NAMES = [^\n]*/)[0] + '\n' +
    AUTH.match(/const MANAGER_EQUIV_NAMES = [^\n]*/)[0] + '\n' +
    AUTH.match(/function isBranchManagerOrEquiv\(me\) \{[\s\S]*?\n  \}/)[0] + '\n' +
    AUTH.match(/function canEnterAdminZoneBase\(\) \{[\s\S]*?\n  \}/)[0] + '\n' +
    AUTH.match(/function isAdminZoneCsViewName\(\) \{[\s\S]*?\n  \}/)[0] + '\n' +
    AUTH.match(/function canEnterAdminZone\(\) \{[\s\S]*?\n  \}/)[0] + '\nreturn canEnterAdminZone();');
  assert.equal(fn({ user: { name: '葉芮恩', team: '南一處', jobTitle: '營業區協理' } }), true);
  assert.equal(fn({ user: { name: '某業務', team: '南一處', jobTitle: '業務專員' } }), false);
  assert.equal(fn({ user: { name: '某工讀', team: '行政管理部', jobTitle: '工讀生' } }), false);
  assert.match(INDEX, /'admin-points': true,/);
});

test('首頁搜尋、路由與快取：搜尋「行政教育訓練」可找到行政績效中心、直接網址 admin-points 有路由、admin-points.js 快取更新', () => {
  const entry = INDEX.match(/\{ page: 'admin-points', title: '行政績效中心'[^\n]*\}/)[0];
  assert.match(entry, /行政教育訓練/);
  assert.match(INDEX, /'admin-points': 'page-admin-points'/);
  // 2026-12-19 複審檢核表改版後版本字串變成 20261217-t164-chk1（T-164 之後的版本）
  // 2026-12-21 點數月累計月／週切換後改為 20261221-weekview1（仍含 T-164 內容）
  // 公會審件良率納入寄居蟹轉銜案後尾端加上 -hermit1
  assert.match(INDEX, /js\/admin-points\.js\?v=(20261217-t164(-[a-z0-9]+)?|20261221-weekview1(-hermit1)?)"/);
});
