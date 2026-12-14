/**
 * 誠實險 load() 流程冒煙測試：在 vm 裡跑 js/biz-coverage-merge.js＋js/biz-coverage.js（假 DOM、假 fetch）。
 * - 新版 Worker：part=hr 先出投保率，產件背景分段（prod-month → prod-total 依 next）。
 * - 舊版 Worker（?part=hr 回整包、沒有 part）：照舊整包處理，不打分段。
 * - 產件某段出錯：立刻停、不重試，錯誤走既有畫面訊息；Too many subrequests 不顯示英文原文。
 * 執行：node --test test/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const MERGE_SRC = readFileSync(new URL('../js/biz-coverage-merge.js', import.meta.url), 'utf8');
const PAGE_SRC = readFileSync(new URL('../js/biz-coverage.js', import.meta.url), 'utf8');
const RPA = 'https://rpa.test';

const PEOPLE = [
  { name: '陳志明', office: '北一處', title: '業務', kind: '正職', lane: 'sales' },
  { name: '林淑芬', office: '北一處', title: '業務', kind: '正職', lane: 'sales' }
];
const MONTHS = [{ key: '2026-10', label: '10月' }, { key: '2026-11', label: '11月' }];

function makeEnv(routes) {
  const calls = [];
  const body = { innerHTML: '', addEventListener() {}, parentElement: null, scrollTop: 0, scrollLeft: 0 };
  const page = {
    classList: { contains: (c) => c !== 'hidden', remove() {} },
    dataset: {},
    querySelector: (sel) => (sel === '.cv-body' ? body : null)
  };
  const store = new Map();
  const window = {
    SKYFUN_RPA_BASE: RPA,
    skyfunAuth: {
      getToken: () => 'tok',
      getUser: () => ({ name: '測試者' }),
      rpc: async (name) => (name === 'toolbox_biz_bonus_ack_dash' ? { ok: true, users: [{ name: '陳志明', team: '北一處' }] } : { ok: true, rows: [] })
    }
  };
  const fetch = async (url) => {
    calls.push(String(url));
    const handler = routes(String(url), calls);
    const { status = 200, json } = handler || { status: 404, json: { ok: false } };
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  const ctx = {
    window,
    self: window,
    document: {
      readyState: 'complete',
      getElementById: (id) => (id === 'page-business-coverage' ? page : null),
      addEventListener() {},
      scrollingElement: { scrollTop: 0, scrollLeft: 0 },
      documentElement: {}
    },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    fetch,
    MutationObserver: class { observe() {} },
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    console,
    URL,
    Map,
    Set,
    Promise,
    Date,
    JSON
  };
  window.document = ctx.document;
  vm.createContext(ctx);
  vm.runInContext(MERGE_SRC, ctx);
  window.BizCoverageMerge = ctx.BizCoverageMerge || window.BizCoverageMerge;
  return { ctx, body, calls, store };
}

function run(env) {
  vm.runInContext(PAGE_SRC, env.ctx);
}

async function settle(ms = 150) {
  await new Promise((r) => setTimeout(r, ms));
}

function sheetPart(url) {
  const part = new URL(url, 'https://x.test').searchParams.get('part');
  if (part === '1') return { json: { ok: true, part: 1, insured: [{ name: '陳志明', office: '北一處' }], sheetError: '' } };
  if (part === '2') return { json: { ok: true, part: 2, insured: [], sheetError: '' } };
  return { json: { ok: true, insured: [{ name: '陳志明', office: '北一處' }], sheetError: '' } };
}

function commonRoutes(url) {
  if (url.startsWith('/api/coverage-insured-sheet')) return sheetPart(url);
  if (url.includes('/coverage-new-cases')) return { json: { ok: true, cases: [] } };
  if (url.includes('/coverage-rate')) return { json: { ok: true, days: [] } };
  if (url.includes('/coverage-licenses')) return { json: { ok: true, people: [] } };
  return null;
}

test('新版：part=hr＋Pages 兩段先出投保率，產件依 next 分段讀完後補上', async () => {
  const env = makeEnv((url) => {
    const c = commonRoutes(url);
    if (c) return c;
    const u = new URL(url);
    if (u.pathname !== '/api/hr/coverage-roster') return null;
    const part = u.searchParams.get('part');
    const cursor = u.searchParams.get('cursor') || '';
    if (part === 'hr') return { json: { ok: true, part: 'hr', people: PEOPLE, hrAllNames: ['陳志明', '林淑芬'], hrError: '' } };
    if (part === 'prod-month') {
      if (!cursor) return { json: { ok: true, part: 'prod-month', months: MONTHS, rows: [['陳志明', 0, 'a']], next: '2', partial: false, error: '' } };
      return { json: { ok: true, part: 'prod-month', months: MONTHS, rows: [['陳志明', 1, 'a'], ['林淑芬', 1, 'b']], next: null, partial: false, error: '' } };
    }
    if (part === 'prod-total') {
      if (!cursor) return { json: { ok: true, part: 'prod-total', units: [['林淑芬', '林淑芬|dai|1', '1']], next: '2020:0:1', partial: false, error: '' } };
      return { json: { ok: true, part: 'prod-total', units: [['林淑芬', '林淑芬|dai|2', '2']], next: null, partial: false, error: '' } };
    }
    return null;
  });
  run(env);
  await settle(300);
  const roster = env.calls.filter((u) => u.includes('/coverage-roster'));
  assert.deepEqual(roster.map((u) => new URL(u).search), [
    '?part=hr',
    '?part=prod-month',
    '?part=prod-month&cursor=2',
    '?part=prod-total',
    '?part=prod-total&cursor=2020%3A0%3A1'
  ]);
  assert.ok(env.calls.includes('/api/coverage-insured-sheet?part=1'));
  assert.ok(env.calls.includes('/api/coverage-insured-sheet?part=2'));
  assert.ok(!env.calls.includes('/api/coverage-insured-sheet'), '不再打不分段的 Pages');
  assert.doesNotMatch(env.body.innerHTML, /無資料（0／0）|分段讀取中/);
  assert.match(env.body.innerHTML, /10月、11月認列產件/, '產件分段讀完後畫面補上月份');
  assert.match(env.body.innerHTML, /<b>1<\/b>／2 人/, '投保率 1／2');
  const cache = JSON.parse(env.store.get('cv-roster-cache-v1'));
  assert.equal(cache.body.people.length, 2);
  assert.deepEqual(cache.body.production.counts, [
    { name: '陳志明', months: [1, 0], total: 0 },
    { name: '林淑芬', months: [0, 1], total: 2 }
  ]);
});

test('舊版 Worker：?part=hr 回整包（沒有 part 欄位）→ 照舊處理，不打分段', async () => {
  const env = makeEnv((url) => {
    const c = commonRoutes(url);
    if (c) return c;
    if (url.includes('/coverage-roster')) {
      return { json: { ok: true, people: PEOPLE, hrAllNames: [], insured: [{ name: '林淑芬', office: '北一處' }], hrError: '', sheetError: '', production: { months: MONTHS, counts: [{ name: '陳志明', months: [1, 1], total: 3 }], partial: false, error: '', cumulativeError: '' } } };
    }
    return null;
  });
  run(env);
  await settle();
  const roster = env.calls.filter((u) => u.includes('/coverage-roster'));
  assert.equal(roster.length, 1);
  const cache = JSON.parse(env.store.get('cv-roster-cache-v1'));
  assert.equal(cache.body.production.counts[0].total, 3);
  assert.deepEqual(cache.body.insured, [{ name: '林淑芬', office: '北一處' }]);
});

test('產件某段 HTTP 500／Too many subrequests：立刻停、不重試、不顯示英文原文；人事照常', async () => {
  const env = makeEnv((url) => {
    const c = commonRoutes(url);
    if (c) return c;
    const u = new URL(url);
    if (u.pathname !== '/api/hr/coverage-roster') return null;
    const part = u.searchParams.get('part');
    if (part === 'hr') return { json: { ok: true, part: 'hr', people: PEOPLE, hrAllNames: [], hrError: '' } };
    if (part === 'prod-month') return { status: 500, json: { ok: false, error: 'Too many subrequests by single Worker invocation.' } };
    return { json: { ok: true, part, units: [], next: null } };
  });
  run(env);
  await settle();
  const roster = env.calls.filter((u) => u.includes('/coverage-roster')).map((u) => new URL(u).search);
  assert.deepEqual(roster, ['?part=hr', '?part=prod-month']);
  assert.doesNotMatch(env.body.innerHTML, /Too many subrequests/);
  assert.match(env.body.innerHTML, /分段讀取；若仍出現請通知管理員/);
  const cache = JSON.parse(env.store.get('cv-roster-cache-v1'));
  assert.equal(cache.body.production, null, '人事成功先存、產件失敗不覆寫');
});

test('人事回 Too many subrequests：顯示白話說明，不丟英文原文', async () => {
  const env = makeEnv((url) => {
    const c = commonRoutes(url);
    if (c) return c;
    const u = new URL(url);
    if (u.pathname !== '/api/hr/coverage-roster') return null;
    const part = u.searchParams.get('part');
    if (part === 'hr') return { json: { ok: true, part: 'hr', people: [], hrAllNames: [], hrError: 'Too many subrequests by single Worker invocation. To configure this limit…' } };
    if (part === 'prod-month') return { json: { ok: true, part, months: MONTHS, rows: [], next: null, partial: false, error: '' } };
    return { json: { ok: true, part, units: [], next: null, partial: false, error: '' } };
  });
  run(env);
  await settle();
  assert.doesNotMatch(env.body.innerHTML, /Too many subrequests/);
  assert.match(env.body.innerHTML, /人事：公司系統同步一次要求太多/);
});
