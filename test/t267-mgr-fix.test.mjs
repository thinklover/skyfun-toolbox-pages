// T-267 管報四項數字錯誤修正：媒合來源、房屋類型／婚育、組織離職、續約去重複
// 執行：node --test test/t267-mgr-fix.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { advanceRenewalsWindowed, dedupeRenewRows, slimRenewal } from '../workers/skyfun-mgr-report/src/renew-fetch.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const APP = read('mgr-report/app.js');
const ENGINE = read('workers/skyfun-mgr-report/src/kpi-engine.generated.js');
const LOADER = read('mgr-report/loader.js');
const WORKER = read('workers/skyfun-mgr-report/src/worker.js');
const RENEW = read('workers/skyfun-mgr-report/src/renew-fetch.js');
const HTML = read('mgr-report/index.html');

/** 從原始碼抽出 "  function 名稱(" 起、可單獨編譯的最短片段。 */
function extractFn(src, name, indent = '  ') {
  let start = src.indexOf(`\n${indent}function ${name}(`);
  if (start < 0) start = src.indexOf(`\n${indent}async function ${name}(`);
  assert.ok(start >= 0, `找不到 function ${name}`);
  start += 1;
  const close = `\n${indent}}`;
  let at = start;
  for (;;) {
    const end = src.indexOf(close, at);
    assert.ok(end >= 0, `抽不出 function ${name}`);
    const piece = src.slice(start, end + close.length);
    try { new vm.Script(piece); return piece; } catch { at = end + close.length; }
  }
}
/** 抽出以 prefix 開頭、到某個 ";\n" 為止可單獨編譯的最短敘述（支援多行 const）。 */
function extractStmt(src, prefix) {
  const start = src.indexOf(prefix);
  assert.ok(start >= 0, `找不到 ${prefix}`);
  let at = start;
  for (;;) {
    const end = src.indexOf(';\n', at);
    assert.ok(end >= 0, `抽不出 ${prefix}`);
    const piece = src.slice(start, end + 1);
    try { new vm.Script(piece); return piece; } catch { at = end + 2; }
  }
}

function srcContext(SRC, extras = {}) {
  const consts = ['  const SRC_HEAT =', '  const SRC_GROUPS =', '  const SRC_LEAF_PAL =', '  const SRC_LEAVES =', '  const SRC_CODE_LABEL =', '  const SRC_UNFILLED ='];
  const fns = ['caseSourceRaw', 'srcLabelOf', 'caseSource', 'natSrcRef'];
  const code = [
    ...consts.map(p => extractStmt(SRC, p)),
    ...fns.map(n => extractFn(SRC, n)),
    `globalThis.api = { ${fns.join(', ')} };`
  ].join('\n');
  const ctx = { matchExtraOf: r => (r && extras[r.id]) || null };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx.api;
}

const CODES = [
  ['00-591', '陌生開發', '591'],
  ['00-Path', '陌生開發', '通路'],
  ['00-People', '陌生開發', '人脈'],
  ['00-99', '陌生開發', '其他'],
  ['00-Introduce', '轉介紹', '人脈'],
  ['00-Introduce2', '轉介紹', '既有'],
  ['Introduce-other', '轉介紹', '其他'],
  ['Introduce-broker', '轉介紹', '仲介']
];

/* ---------- Worker：合約清單、人事 ---------- */

test('slim 保存公司系統 source／houseType／youthMarriageProgram', () => {
  const body = extractFn(WORKER, 'slim', '');
  assert.match(body, /src: r\.source == null \? '' : String\(r\.source\)/);
  assert.match(body, /h: r\.houseType == null \? '' : String\(r\.houseType\)/);
  assert.match(body, /fam: r\.youthMarriageProgram == null \? '' : String\(r\.youthMarriageProgram\)/);
  const ctx = { personName: v => String(v || '') };
  vm.createContext(ctx);
  vm.runInContext(body + '\nglobalThis.slim = slim;', ctx);
  const a = ctx.slim({ id: 1, source: '00-591', houseType: '獨立套房', youthMarriageProgram: '2' });
  assert.equal(a.src, '00-591');
  assert.equal(a.h, '獨立套房');
  assert.equal(a.fam, '2');
  const b = ctx.slim({ id: 2, source: null });
  assert.equal(b.src, '');
  assert.equal(b.h, '');
  assert.equal(b.fam, '');
});

test('fetchStaff 每人保存 resignDate（hr 與 meta 共用 base）', () => {
  const body = extractFn(WORKER, 'fetchStaff', '');
  assert.match(body, /resignDate: row\.resignDate \|\| null/);
  const baseAt = body.indexOf('var base = {');
  const baseEnd = body.indexOf('};', baseAt);
  assert.ok(body.slice(baseAt, baseEnd).includes('resignDate'), 'resignDate 應在 base，hr.staff 與 meta.staff 都會帶到');
  assert.match(body, /hr\.push\(Object\.assign\(\{\}, base,/);
  assert.match(body, /meta\.push\(Object\.assign\(\{\}, base,/);
});

/* ---------- 前端：媒合來源 ---------- */

for (const [label, SRC] of [['app.js', APP], ['kpi-engine', ENGINE]]) {
  test(`${label} caseSource：公司系統代碼對應組別與細項`, () => {
    const api = srcContext(SRC);
    for (const [code, group, leaf] of CODES) {
      const s = api.caseSource({ id: 1, src: code });
      assert.equal(s.group, group, code);
      assert.equal(s.leaf, leaf, code);
      assert.equal(api.natSrcRef({ id: 1, src: code }), group === '轉介紹', code);
    }
  });

  test(`${label} caseSource：null／''／04／缺少 → 未填來源，不再雜湊`, () => {
    const api = srcContext(SRC);
    const cases = [{ id: 11, src: null }, { id: 12, src: '' }, { id: 13, src: '04' }, { id: 14, src: 'null' }, { id: 15, src: 'XYZ' }, { id: 16 }, { id: 17, n: 'A1M0011234' }];
    for (const r of cases) {
      const s = api.caseSource(r);
      assert.equal(s.group, '未填來源', JSON.stringify(r));
      assert.equal(s.leaf, '未填來源', JSON.stringify(r));
      assert.equal(api.natSrcRef(r), false, JSON.stringify(r));
    }
    const body = extractFn(SRC, 'caseSource');
    assert.ok(!/charCodeAt/.test(body), '不可再有 id 雜湊');
    assert.ok(!/SRC_LEAVES\[h %/.test(body), '不可再有雜湊分配');
  });

  test(`${label} caseSource：中文值維持原判斷；來源值優先順序`, () => {
    const api = srcContext(SRC, { 21: { src: '轉介紹-仲介' }, 22: { src: '陌生開發-591' } });
    assert.equal(api.caseSource({ id: 1, src: '轉介紹-既有房東客' }).leaf, '既有');
    assert.equal(api.caseSource({ id: 1, src: '陌生開發-人脈推廣' }).leaf, '人脈');
    assert.equal(api.caseSource({ id: 1, ms: '轉介紹-其他' }).group, '轉介紹');
    assert.equal(api.caseSource({ id: 1, source: '00-Path' }).leaf, '通路');
    /* 舊快取沒有 src 欄位：退回補充資料 */
    const old = api.caseSource({ id: 21 });
    assert.equal(old.group, '轉介紹');
    assert.equal(old.leaf, '仲介');
    /* 合約列有 src 欄位就以它為準 */
    assert.equal(api.caseSource({ id: 22, src: '00-Introduce' }).group, '轉介紹');
    assert.equal(api.caseSource({ id: 22, src: '' }).group, '未填來源');
    assert.equal(api.natSrcRef({ id: 21 }), true);
  });
}

test('媒合來源分析：表格、KPI、業務明細顯示未填來源，三類加總＝總件數', () => {
  const fn = extractFn(APP, 'renderSourceAnalysis');
  assert.match(fn, /const unfilled = total - ref - cold;/);
  assert.match(fn, /tblTh\('src', 'unfilled', '未填來源'\)/);
  assert.match(fn, /<td>\$\{fmt\(node\.c\.unfilled\)\}<\/td>/);
  assert.match(fn, /<div class="k">未填來源<\/div>/);
  const staff = extractFn(APP, 'renderSrcStaff');
  assert.match(staff, /data-sort="unfilled"/);
  assert.match(staff, /numTd\(p\.unfilled, 'unfilled'\)/);
  assert.match(APP, /if \(k === 'unfilled'\) return p\.rows\.filter\(r => \(srcLeafOf\(r\) \|\| \{\}\)\.group === '未填來源'\);/);
});

test('案件明細來源欄：未填顯示「未填來源」', () => {
  for (const SRC of [APP, ENGINE]) {
    assert.match(SRC, /if \(!s \|\| s\.group === '未填來源'\) return esc\('未填來源'\);/);
    assert.ok(!SRC.includes("return esc(s ? (s.group === '轉介紹' ? '轉介' : '陌生') + '-' + s.leaf : '');"));
  }
});

/* ---------- 前端：房屋類型、婚育、離職 ---------- */

test('houseOf／famRaw：合約列自己的 h／fam 優先，補充資料作為 fallback；youthMarriageProgram 對應', () => {
  const fns = ['houseOf', 'famRaw', 'famKind'];
  const extras = { 2: { h: '整棟', fam: '2' } };
  const ctx = {
    MATCH_EXTRA_BY_ID: new Map(Object.entries(extras).map(([k, v]) => [Number(k), v])),
    MATCH_EXTRA_BY_N: new Map(), HOUSE_BY_N: new Map(), HOUSE_BY_ADDR: new Map(),
    matchExtraOf: r => extras[r.id] || null
  };
  vm.createContext(ctx);
  vm.runInContext(fns.map(n => extractFn(APP, n)).join('\n') + `\nglobalThis.api = { ${fns.join(', ')} };`, ctx);
  const { houseOf, famKind } = ctx.api;
  assert.equal(houseOf({ id: 1, h: '獨立套房' }), '獨立套房');
  assert.equal(houseOf({ id: 2, h: '獨立套房' }), '獨立套房');
  assert.equal(houseOf({ id: 2 }), '整棟');
  assert.equal(houseOf({ id: 3 }), '');
  assert.equal(famKind({ id: 1, fam: '1' }), 'kid');
  assert.equal(famKind({ id: 1, fam: '3' }), 'kid');
  assert.equal(famKind({ id: 1, fam: '2' }), 'wed');
  assert.equal(famKind({ id: 1, fam: '4' }), 'none');
  assert.equal(famKind({ id: 1, fam: '' }), '');
  assert.equal(famKind({ id: 2 }), 'wed');
  assert.equal(famKind({ id: 2, fam: '4' }), 'none');
});

test('orgLeaveDate 讀 resignDate ISO 字串；app 與 engine 一致', () => {
  assert.equal(extractFn(APP, 'orgLeaveDate'), extractFn(ENGINE, 'orgLeaveDate'));
  const ctx = {
    parseIso: s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); },
    rocToDate: () => null
  };
  vm.createContext(ctx);
  vm.runInContext(extractFn(APP, 'orgLeaveDate') + '\nglobalThis.f = orgLeaveDate;', ctx);
  const d = ctx.f({ status: 'NORMAL', resignDate: '2026-12-21T00:00:00' });
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getDate(), 21);
  assert.equal(ctx.f({ resignDate: null }), null);
  /* orgMonthSnap 的 left 依 leave 日期，不看狀態 */
  assert.match(extractFn(APP, 'orgMonthSnap'), /const left = roster\.filter\(p => p\.leave && p\.leave\.getFullYear\(\) === y && p\.leave\.getMonth\(\) \+ 1 === m\);/);
});

/* ---------- 續約 ---------- */

test('續約請求使用 id 穩定排序（視窗抓法與 legacy 全量）', () => {
  assert.ok(!/sortItems: \[\]/.test(RENEW), 'renew-fetch 不可再用 sortItems: []');
  assert.match(RENEW, /sortItems: \[\{ field: 'id', dir: 'asc' \}\]/);
  const legacy = extractFn(WORKER, 'advanceRenewals', '');
  assert.match(legacy, /sortItems: \[\{ field: 'id', dir: 'asc' \}\]/);
  assert.ok(!/sortItems: \[\]/.test(legacy));
});

test('dedupeRenewRows 依 id 去重保留第一筆', () => {
  const out = dedupeRenewRows([{ id: 1, st: 'a' }, { id: 2 }, { id: 1, st: 'b' }, { id: '2' }]);
  assert.deepEqual(out.map(r => r.id), [1, 2]);
  assert.equal(out[0].st, 'a');
});

function renewDeps(pages, existing) {
  const kv = { renewals: existing || null, renewBuild: null };
  const puts = [];
  const bodies = [];
  const logs = [];
  let call = 0;
  return {
    kv, puts, bodies, logs,
    deps: {
      KEY: { renewals: 'renewals', renewBuild: 'renewBuild' },
      kvGet: async (env, k) => kv[k],
      kvPut: async (env, k, v) => { kv[k] = v; puts.push(k); },
      kvDel: async (env, k) => { kv[k] = null; },
      logPhase: (ph, info) => logs.push(info),
      SEARCH_URL: 'https://x/Renewal/SearchRenewals',
      ORIGIN: 'https://x',
      skyfunFetch: async (jar, url, opts) => {
        bodies.push(JSON.parse(opts.body));
        const p = pages[Math.min(call++, pages.length - 1)];
        return { ok: true, status: 200, text: async () => JSON.stringify(p) };
      }
    }
  };
}
const raw = id => ({ id, renewalStatus: '已續約', leaseEnd: '114/01/31' });

test('視窗抓法：列數達標但唯一 id 數 ≠ totalCount → 放棄、不覆蓋上一版、不重試', async () => {
  const pages = [
    { success: true, totalCount: 3, data: [raw(1), raw(2)] },
    { success: true, totalCount: 3, data: [raw(2)] }
  ];
  const old = { fetchedAt: 'old', rows: [slimRenewal(raw(9))] };
  const t = renewDeps(pages, old);
  const env = { RENEW_MODE: 'full', RENEW_LE_FROM: '114/01', RENEW_LE_TO: '114/01', RENEW_PAGES_PER_TICK: '10' };
  const build = { phase: 'renewals', fail: 0 };
  const res = await advanceRenewalsWindowed(env, t.deps, {}, build, new Date('2026-12-29T00:00:00Z'));
  assert.equal(res.done, true);
  assert.equal(res.failed, true);
  assert.equal(build.phase, 'arrears', '放棄後直接進下一階段，不重試');
  assert.equal(t.kv.renewals, old, '保留上一版');
  assert.ok(!t.puts.includes('renewals'));
  assert.ok(t.logs.some(l => /唯一筆數不完整/.test(String(l.error || ''))));
  for (const b of t.bodies) assert.deepEqual(b.sortItems, [{ field: 'id', dir: 'asc' }]);
});

test('視窗抓法：唯一 id 數＝totalCount 才寫入', async () => {
  const pages = [{ success: true, totalCount: 3, data: [raw(1), raw(2), raw(3)] }];
  const t = renewDeps(pages, null);
  const env = { RENEW_MODE: 'full', RENEW_LE_FROM: '114/01', RENEW_LE_TO: '114/01', RENEW_PAGES_PER_TICK: '10' };
  const build = { phase: 'renewals' };
  const res = await advanceRenewalsWindowed(env, t.deps, {}, build, new Date('2026-12-29T00:00:00Z'));
  assert.equal(res.done, true);
  assert.ok(!res.failed);
  assert.equal(t.kv.renewals.n, 3);
  assert.deepEqual(t.kv.renewals.rows.map(r => r.id), [1, 2, 3]);
});

test('legacy 全量抓法：寫入前去重，唯一數 ≠ totalCount 不覆蓋', () => {
  const legacy = extractFn(WORKER, 'advanceRenewals', '');
  assert.match(WORKER, /import \{ advanceRenewalsWindowed, slimRenewal, dedupeRenewRows \} from '\.\/renew-fetch\.js';/);
  assert.match(legacy, /var uniq = dedupeRenewRows\(state\.rows\);/);
  assert.match(legacy, /if \(uniq\.length !== state\.total\) \{/);
  const guard = legacy.slice(legacy.indexOf('if (uniq.length !== state.total) {'));
  const stop = guard.slice(0, guard.indexOf('return;'));
  assert.ok(!stop.includes('KEY.renewals,'), '不完整時不可寫入 KEY.renewals');
  assert.match(stop, /build\.phase = 'arrears';/);
  assert.match(legacy, /rows: uniq/);
});

/* ---------- loader：測試版補充檔 ---------- */

function loaderContext(hostname, fixData, opts = {}) {
  const fetched = [];
  const ctx = {
    fetch: async (url) => {
      fetched.push(url);
      if (opts.throws) throw new Error('boom');
      if (fixData === undefined) return { ok: false, status: 404, json: async () => null };
      return { ok: true, status: 200, json: async () => { if (opts.badJson) throw new SyntaxError('bad'); return fixData; } };
    }
  };
  vm.createContext(ctx);
  const code = [
    extractStmt(LOADER, "  var MGR_FIX_URL ="),
    extractFn(LOADER, 'isTestSite'),
    extractFn(LOADER, 'loadMgrFix'),
    extractFn(LOADER, 'isPlainObj'),
    extractFn(LOADER, 'applyMgrFix'),
    'globalThis.api = { loadMgrFix, applyMgrFix };'
  ].join('\n');
  vm.runInContext(code, ctx);
  return { api: ctx.api, fetched, loc: { hostname } };
}

test('loader 只在測試版讀 mgr-fix-t267.json，正式站不讀', async () => {
  for (const host of ['toolbox.skyfunsystem.com', 'example.com']) {
    const t = loaderContext(host, { v: 1 });
    assert.equal(await t.api.loadMgrFix(t.loc), null);
    assert.equal(t.fetched.length, 0, host + ' 不可讀');
  }
  for (const host of ['abc.skyfun-toolbox.pages.dev', 'localhost', '127.0.0.1']) {
    const t = loaderContext(host, { v: 1, contracts: {} });
    const d = await t.api.loadMgrFix(t.loc);
    assert.ok(d && d.v === 1, host);
    assert.match(t.fetched[0], /^\.\/mgr-fix-t267\.json/);
  }
});

test('loader 讀不到或格式錯就安靜略過', async () => {
  const host = 'localhost';
  assert.equal(await loaderContext(host, undefined).api.loadMgrFix({ hostname: host }), null);
  assert.equal(await loaderContext(host, {}, { badJson: true }).api.loadMgrFix({ hostname: host }), null);
  assert.equal(await loaderContext(host, {}, { throws: true }).api.loadMgrFix({ hostname: host }), null);
  assert.equal(await loaderContext(host, [1, 2]).api.loadMgrFix({ hostname: host }), null);
  const { api } = loaderContext(host, null);
  const pack = { contracts: { rows: [{ id: 1 }] }, staff: {}, renewals: { rows: [{ id: 5 }] } };
  assert.doesNotThrow(() => api.applyMgrFix(pack, null));
  assert.doesNotThrow(() => api.applyMgrFix(pack, { contracts: 'x', staff: [], renewals: { rows: 'x' } }));
  assert.doesNotThrow(() => api.applyMgrFix({}, { contracts: { 1: ['a'] }, staff: { 1: '' }, renewals: { rows: [] } }));
  assert.deepEqual(pack.renewals.rows.map(r => r.id), [5]);
  assert.ok(!('src' in pack.contracts.rows[0]));
});

test('loader 依 id 補 contracts／staff，並取代 renewals', () => {
  const { api } = loaderContext('localhost', null);
  const pack = {
    contracts: { rows: [{ id: 1 }, { id: 2 }, { id: 3, src: 'keep' }] },
    staff: {
      hr: { staff: [{ id: 10, status: 'NORMAL' }, { id: 11 }, { id: 12 }] },
      meta: { staff: [{ id: 10 }, { id: 11 }] }
    },
    renewals: { fetchedAt: 'old', n: 2, st: {}, rows: [{ id: 1 }, { id: 1 }] }
  };
  const fix = {
    v: 1,
    contracts: { 1: ['00-591', '獨立套房', '2'], 2: [null, '', ''] },
    staff: { 10: '2026-12-21T00:00:00', 11: '' },
    renewals: { fetchedAt: '2026-12-29T15:42:00Z', rows: [{ id: 1, st: '已續約', eo: '北一處', oc: '臺北市', ra: 'x' }, { id: 2, st: '未續約', eo: '', oc: '', ra: '' }] }
  };
  const n = api.applyMgrFix(pack, fix);
  assert.equal(n.contracts, 2);
  const [a, b, c] = pack.contracts.rows;
  assert.equal(a.src, '00-591'); assert.equal(a.h, '獨立套房'); assert.equal(a.fam, '2');
  assert.equal(b.src, ''); assert.equal(b.h, ''); assert.equal(b.fam, '');
  assert.ok('src' in b, '補上後合約列就有 src 欄位');
  assert.equal(c.src, 'keep');
  assert.ok(!('h' in c), '檔案沒有的 id 不補');
  assert.equal(pack.staff.hr.staff[0].resignDate, '2026-12-21T00:00:00');
  assert.equal(pack.staff.meta.staff[0].resignDate, '2026-12-21T00:00:00');
  assert.equal(pack.staff.hr.staff[1].resignDate, null);
  assert.equal(pack.staff.meta.staff[1].resignDate, null);
  assert.ok(!('resignDate' in pack.staff.hr.staff[2]));
  assert.equal(pack.renewals.n, 2);
  assert.equal(pack.renewals.fetchedAt, '2026-12-29T15:42:00Z');
  assert.deepEqual(pack.renewals.rows.map(r => r.id), [1, 2]);
  assert.equal(pack.renewals.rows[0].eo, '北一處');
  assert.equal(pack.renewals.st['已續約'], 1);
});

test('loader main：T-263 補充後再套用 T-267 補充檔；T-263 邏輯保留', () => {
  const main = extractFn(LOADER, 'main');
  const a = main.indexOf('applyRenewalAttr(pack.renewals && pack.renewals.rows, await loadRenewalAttr(window.location));');
  const b = main.indexOf('applyMgrFix(pack, await loadMgrFix(window.location));');
  assert.ok(a > 0 && b > a);
  assert.ok(b < main.indexOf('applyData(pack, notices);'));
  assert.match(LOADER, /var RENEWAL_ATTR_URL = '\.\/renewal-attr-t263\.json';/);
});

/* ---------- 版本號 ---------- */

test('快取版本加上 t267；toolbox-auth.js 版本不動', () => {
  assert.match(LOADER, /s\.src = 'app\.js\?v=\d{12}-t263-t264-t267'/);
  assert.match(HTML, /loader\.js\?v=\d{12}-t263-t264-t267"/);
  assert.match(HTML, /toolbox-auth\.js\?v=20261218-finmgr1-csb1-stab1-20261224-t230-t256-t256b-fin1-t281"/);
});
