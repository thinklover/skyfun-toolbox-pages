/* 誠實險｜到職未滿兩個月區塊、名冊 Worker 網址、舊快取失效、資源版本號
 * NODE_PATH=…/jsd/node_modules node --test test/biz-coverage-senior.test.mjs
 * （COV_WT 指定目錄；JSDOM_PATH 指定 jsdom） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.COV_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const SRC = fs.readFileSync(path.join(WT, 'js/biz-coverage.js'), 'utf8');
const HTML = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');

const BOOT = "if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);";
const PREVIEW_WORKER = 'https://skyfun-arrears-rpa-split-preview.dahwork123.workers.dev';
const PROD_WORKER = 'https://skyfun-arrears-rpa.dahwork123.workers.dev';
const CACHE_KEY = 'cv-roster-cache-v1';

/** 載入 biz-coverage.js，並在 IIFE 內掛出測試用的內部函式（不改原始檔）。 */
function load(url = 'https://skyfun-toolbox-preview.pages.dev/', before) {
  assert.ok(SRC.includes(BOOT), '找不到啟動段落，測試掛勾需要更新');
  const hook = 'window.__cvTest = { state, seniorUninsuredHtml, rosterBase, rpaBase, readLocalRoster, writeLocalRoster };\n  ';
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url, runScripts: 'outside-only' });
  const { window } = dom;
  if (before) before(window);
  window.eval(SRC.replace(BOOT, hook + BOOT));
  return window;
}

function ymd(daysAgo) {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
  now.setDate(now.getDate() - daysAgo);
  return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
}

test('到職未滿兩個月：只列未滿兩個月的人，不出現「查不到到職日」與未知到職日的姓名', () => {
  const w = load();
  const t = w.__cvTest;
  const person = (name, extra = {}) => ({ name, office: '北一處', kind: '正職', lane: 'biz', title: '業務', insured: false, ...extra });
  t.state.people = [
    person('王新人'),
    person('李新人', { insured: true }),
    person('陳老將'),
    person('林無日'),
    person('張無日')
  ];
  t.state.hireByName = new Map([['王新人', ymd(10)], ['陳老將', ymd(400)]]);
  t.state.companyHireByName = new Map([['李新人', ymd(30)]]);
  const html = t.seniorUninsuredHtml();
  const doc = new JSDOM(html).window.document;
  const names = [...doc.querySelectorAll('.cv-senior-table tbody tr td:first-child')].map((td) => td.textContent);
  assert.deepEqual(names.sort(), ['李新人', '王新人'].sort());
  assert.doesNotMatch(html, /查不到到職日/);
  assert.doesNotMatch(html, /林無日|張無日/);
  assert.doesNotMatch(html, /陳老將/);
  assert.match(html, /未投保 1/);
});

test('到職未滿兩個月：全部人都查不到到職日時只顯示「沒有符合的人」，不列人名', () => {
  const w = load();
  const t = w.__cvTest;
  t.state.people = [{ name: '林無日', office: '北一處', kind: '正職', lane: 'biz', title: '業務', insured: false }];
  t.state.hireByName = new Map([['別人', ymd(5)]]);
  const html = t.seniorUninsuredHtml();
  assert.match(html, /沒有符合的人/);
  assert.doesNotMatch(html, /查不到到職日|林無日/);
});

test('rosterBase：測試站指向含 hireDate 的分段版 Worker（含分支子網域）', () => {
  assert.equal(load('https://skyfun-toolbox-preview.pages.dev/').__cvTest.rosterBase(), PREVIEW_WORKER);
  assert.equal(load('https://abc123.skyfun-toolbox-preview.pages.dev/#x').__cvTest.rosterBase(), PREVIEW_WORKER);
  assert.equal(load('https://SKYFUN-TOOLBOX-PREVIEW.pages.dev/').__cvTest.rosterBase(), PREVIEW_WORKER);
});

test('rosterBase：正式站、localhost、相似網域維持 rpaBase()', () => {
  assert.equal(load('https://toolbox.skyfunsystem.com/').__cvTest.rosterBase(), PROD_WORKER);
  assert.equal(load('http://localhost:8788/').__cvTest.rosterBase(), PROD_WORKER);
  assert.equal(load('https://evil-skyfun-toolbox-preview.pages.dev/').__cvTest.rosterBase(), PROD_WORKER);
  assert.equal(load('https://skyfun-toolbox-preview.pages.dev.example.com/').__cvTest.rosterBase(), PROD_WORKER);
  const w = load('https://toolbox.skyfunsystem.com/', (win) => { win.SKYFUN_RPA_BASE = 'https://rpa.example/'; });
  assert.equal(w.__cvTest.rosterBase(), 'https://rpa.example');
});

test('rosterBase：尊重 window.SKYFUN_COVERAGE_ROSTER_BASE 覆寫（測試站與正式站皆然）', () => {
  const set = (win) => { win.SKYFUN_COVERAGE_ROSTER_BASE = 'https://custom.example/'; };
  assert.equal(load('https://skyfun-toolbox-preview.pages.dev/', set).__cvTest.rosterBase(), 'https://custom.example');
  assert.equal(load('https://toolbox.skyfunsystem.com/', set).__cvTest.rosterBase(), 'https://custom.example');
  const w = load('https://skyfun-toolbox-preview.pages.dev/');
  w.SKYFUN_COVERAGE_ROSTER_BASE = 'https://later.example';
  assert.equal(w.__cvTest.rosterBase(), 'https://later.example', '執行期間設定也生效');
});

test('readLocalRoster：無 hireDate 的舊快取忽略，含 hireDate 的快取正常讀取', () => {
  const w = load();
  const t = w.__cvTest;
  const put = (body, at = Date.now()) => w.localStorage.setItem(CACHE_KEY, JSON.stringify({ at, body }));

  put({ ok: true, people: [{ name: '甲' }, { name: '乙', hireDate: '' }, { name: '丙', hireDate: '2026/01/02' }] });
  assert.equal(t.readLocalRoster(), null, '全部沒有有效 hireDate → 舊快取');

  put({ ok: true, people: [{ name: '甲' }, { name: '乙', hireDate: '2026-11-01' }] });
  const got = t.readLocalRoster();
  assert.ok(got);
  assert.equal(got.people[1].hireDate, '2026-11-01');

  put({ ok: true, people: [{ name: '甲', hireDate: '2026-11-01T00:00:00.000Z' }] });
  assert.ok(t.readLocalRoster(), '帶時間的 ISO 也算有效');

  put({ ok: true, people: [] });
  assert.ok(t.readLocalRoster(), '空名單不視為舊版快取');

  put({ ok: true, people: [{ name: '甲', hireDate: '2026-11-01' }] }, Date.now() - 7 * 60 * 60 * 1000);
  assert.equal(t.readLocalRoster(), null, '超過 6 小時仍失效');

  w.localStorage.removeItem(CACHE_KEY);
  assert.equal(t.readLocalRoster(), null);
});

test('readLocalRoster：writeLocalRoster 寫入含 hireDate 的名冊後可讀回', () => {
  const w = load();
  const t = w.__cvTest;
  t.writeLocalRoster({ ok: true, people: [{ name: '甲', hireDate: '2026-12-01' }] });
  assert.equal(t.readLocalRoster().people[0].name, '甲');
});

test('index.html：biz-coverage.css 與 biz-coverage.js 版本參數含 -senior2-hire2', () => {
  const doc = new JSDOM(HTML).window.document;
  const css = [...doc.querySelectorAll('link[href*="css/biz-coverage.css"]')].map((e) => e.getAttribute('href'));
  const js = [...doc.querySelectorAll('script[src*="js/biz-coverage.js"]')].map((e) => e.getAttribute('src'));
  assert.ok(css.length >= 1 && js.length >= 1);
  css.concat(js).forEach((ref) => assert.match(ref, /\?v=[^"&]*-senior2-hire2(?:$|&)/, ref));
});
