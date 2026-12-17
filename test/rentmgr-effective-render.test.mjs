import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

/* 租管師專區「各地區有效件數」前端畫面：T-151 六縣為 0 隱藏、大於 0 照顯示，區合計與總計用 Worker 給的數字。
   jsdom 解析方式同 /workspace/fin-huang-cards-20261215/test/lib-lookup.js；兩處都找不到就略過。 */
const require = createRequire(import.meta.url);
function loadJsdom() {
  const tries = ['jsdom', '/workspace/fin-exact-address-20261214-test/jsd/node_modules/jsdom'];
  for (const t of tries) {
    try { return require(t); } catch (e) { /* try next */ }
  }
  return null;
}
const jsdom = loadJsdom();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(HERE, '..', 'js', 'rentmgr-effective.js'), 'utf8');
const HIDE = ['苗栗縣', '雲林縣', '屏東縣', '澎湖縣', '金門縣', '連江縣'];

async function renderWith(data) {
  const dom = new jsdom.JSDOM('<!doctype html><p id="rme-meta"></p><div id="rme-body"></div>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  const calls = [];
  w.fetch = async function (u) {
    calls.push(String(u));
    return { ok: true, status: 200, json: async function () { return JSON.parse(JSON.stringify(data)); } };
  };
  w.eval(SRC);
  await w.RentmgrEffective.mount();
  const d = w.document;
  const regions = [...d.querySelectorAll('#rme-body .rme-region')].map(function (sec) {
    const h3 = sec.querySelector('h3');
    return {
      name: h3.childNodes[0].textContent,
      total: h3.querySelector('span').textContent,
      cities: [...sec.querySelectorAll('.rme-card')].map(function (c) {
        return { city: c.querySelector('span').textContent, n: c.querySelector('b').textContent };
      })
    };
  });
  return { meta: d.getElementById('rme-meta').textContent, regions, calls };
}

function sample(hideN) {
  /* 區合計、總計刻意與畫面上看得到的縣市加總不同，用來確認前端不重算 */
  return {
    ok: true,
    total: 1234,
    computedAt: '2026-12-17T00:00:00.000Z',
    contractsFetchedAt: '2026-12-16T23:30:00.000Z',
    leaseRange: { start: '113/01/01', end: '116/12/31' },
    regions: [
      { id: 'central', name: '中區', n: 300, cities: [
        { city: '台中市', n: 120 }, { city: '苗栗縣', n: hideN('苗栗縣') }, { city: '彰化縣', n: 0 }, { city: '雲林縣', n: hideN('雲林縣') }
      ] },
      { id: 'south', name: '南區', n: 500, cities: [
        { city: '高雄市', n: 200 }, { city: '屏東縣', n: hideN('屏東縣') }, { city: '澎湖縣', n: hideN('澎湖縣') }
      ] },
      { id: 'islands', name: '外島', n: 7, cities: [
        { city: '金門縣', n: hideN('金門縣') }, { city: '連江縣', n: hideN('連江縣') }
      ] }
    ]
  };
}

test('六縣件數為 0 時隱藏，其他縣市為 0 照顯示；區合計與總計用 Worker 數字', { skip: !jsdom && '找不到 jsdom' }, async function () {
  const r = await renderWith(sample(function () { return 0; }));
  const shown = r.regions.flatMap(function (g) { return g.cities.map(function (c) { return c.city; }); });
  HIDE.forEach(function (c) { assert.equal(shown.includes(c), false, c + ' 應隱藏'); });
  assert.deepEqual(r.regions.find(function (g) { return g.name === '中區'; }).cities, [
    { city: '台中市', n: '120' }, { city: '彰化縣', n: '0' }
  ]);
  assert.deepEqual(r.regions.map(function (g) { return [g.name, g.total]; }), [['中區', '300 件'], ['南區', '500 件'], ['外島', '7 件']]);
  assert.match(r.meta, /^合計 1,234 件/);
  assert.equal(r.calls.length, 1);
  assert.match(r.calls[0], /\/api\/effective-cases$/);
});

test('六縣件數大於 0 時照常顯示', { skip: !jsdom && '找不到 jsdom' }, async function () {
  const r = await renderWith(sample(function (c) { return HIDE.indexOf(c) + 1; }));
  const all = {};
  r.regions.forEach(function (g) { g.cities.forEach(function (c) { all[c.city] = c.n; }); });
  HIDE.forEach(function (c, i) { assert.equal(all[c], String(i + 1), c + ' 應顯示'); });
  assert.deepEqual(r.regions.map(function (g) { return [g.name, g.total]; }), [['中區', '300 件'], ['南區', '500 件'], ['外島', '7 件']]);
  assert.match(r.meta, /^合計 1,234 件/);
});

test('件數缺值或非數字的六縣也視為 0 隱藏', { skip: !jsdom && '找不到 jsdom' }, async function () {
  const r = await renderWith(sample(function (c) { return c === '苗栗縣' ? null : (c === '雲林縣' ? '' : 0); }));
  const shown = r.regions.flatMap(function (g) { return g.cities.map(function (c) { return c.city; }); });
  assert.equal(shown.includes('苗栗縣'), false);
  assert.equal(shown.includes('雲林縣'), false);
});
