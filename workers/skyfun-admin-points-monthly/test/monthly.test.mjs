/**
 * 每月 29 日自動月結（shared/admin-points-monthly.js）測試：假 KV＋假 fetch，不連任何外部網路。
 * 執行：node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import Core from '../shared/admin-points-core.js';
import {
  runMonthlyPoints,
  runMonthlyIfDue,
  shouldRunMonthly,
  closingMonthOf,
  taipeiParts,
  cacheKeys,
  readCachesOnly,
  assertSupabaseUrl,
  redact,
  STATUS_KEY
} from '../shared/admin-points-monthly.js';
import { makeFixture, NAMES } from './fixture.mjs';

const SB_URL = 'https://example-project.supabase.co';
const SECRET = 'eyJhbGciOi.FAKESERVICEROLE.signaturepart_XYZ';
const OPS = 'ops-secret-value-123';

// 2026-12 業績月（11/29～12/28）；排程時間 = 台北 12/29 08:30 = UTC 12/29 00:30
const MONTH = '2026-12';
const RANGE = Core.perfMonthRange(2026, 12);
const T_0830 = Date.UTC(2026, 11, 29, 0, 30);
const T_0840 = Date.UTC(2026, 11, 29, 0, 40);
const T_0850 = Date.UTC(2026, 11, 29, 0, 50);

function fakeKv(seed = {}) {
  const m = new Map(Object.entries(seed));
  const ops = [];
  return {
    map: m,
    ops,
    async get(k) {
      ops.push(['get', k]);
      return m.has(k) ? m.get(k) : null;
    },
    async put(k, v, o) {
      ops.push(['put', k, o]);
      m.set(k, v);
    },
    async delete(k) {
      ops.push(['delete', k]);
      m.delete(k);
    },
    async list() {
      ops.push(['list']);
      return { keys: [] };
    }
  };
}

function seedFromFixture(fx, drop = []) {
  const k = cacheKeys(RANGE);
  const seed = {
    [k.audit]: JSON.stringify(fx.audit),
    [k.expenses]: JSON.stringify(fx.expenses),
    [k.term]: JSON.stringify(fx.term),
    [k.renew]: JSON.stringify(fx.renew),
    [k.dis]: JSON.stringify(fx.dis),
    [k.lvrV2]: JSON.stringify({ ...fx.lvrV2, month: MONTH }),
    [k.lvrLegacy]: JSON.stringify(fx.lvrLegacy)
  };
  for (const d of drop) delete seed[k[d]];
  // T-259：2026-12 起月結另讀 M+1、M+2 續約（提前認列）；給空的完整快取，維持原本 done 的情境
  for (const m of [Core.perfMonthRange(2027, 1), Core.perfMonthRange(2027, 2)]) {
    seed[cacheKeys(m).renew] = JSON.stringify({ ok: true, fields: ['id', 'no', 'name', 'contractType', 'leaseEnd', 'auditor', 'time', 'date'], rows: [], pending: 0, fetchedAt: '2026-12-29T00:04:00.000Z' });
  }
  return seed;
}

/** 假 fetch：只認 Supabase；任何其他網址都丟錯並記錄 */
function fakeFetch({ payload, writeResult, payloadStatus = 200 } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    const u = String(url);
    if (!u.startsWith(`${SB_URL}/`)) throw new Error(`unexpected host: ${u}`);
    const res = (obj, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(obj) });
    if (u.endsWith('/rpc/admin_points_payload')) return res(payload ?? { ok: false, error: 'no payload' }, payloadStatus);
    if (u.endsWith('/rpc/admin_perf_month_result_write')) {
      const body = JSON.parse(init.body);
      return res(writeResult ?? { ok: true, month: body.p_month, rows: body.p_rows.length, finalized: true });
    }
    throw new Error(`unexpected rpc: ${u}`);
  };
  fn.calls = calls;
  return fn;
}

function setup({ drop = [], bigCount, mutate, payloadStatus, payloadOverride, writeResult } = {}) {
  const fx = makeFixture(RANGE, { bigCount, monthKey: MONTH });
  if (mutate) mutate(fx);
  const kv = fakeKv(seedFromFixture(fx, drop));
  const env = { ARREARS_KV: kv, SUPABASE_URL: SB_URL, SUPABASE_SERVICE_ROLE: SECRET, OPS_ALERT_SECRET: OPS };
  const f = fakeFetch({ payload: payloadOverride ?? fx.sb, payloadStatus, writeResult });
  return { fx, kv, env, f };
}

async function withFetch(f, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = f;
  const logs = [];
  const origLog = console.log;
  console.log = (...a) => logs.push(a.map(String).join(' '));
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
    console.log = origLog;
    withFetch.lastLogs = logs;
  }
}

const writeCall = (f) => f.calls.find((c) => c.url.endsWith('/rpc/admin_perf_month_result_write'));
const writtenRows = (f) => JSON.parse(writeCall(f).body).p_rows;

/* ───────── 計算：Worker 與前端核心結果相同 ───────── */

test('(a) 全部快取完整 → 寫入所有行政人員（含 <250），參數正確', async () => {
  const { fx, env, f, kv } = setup();
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'done', JSON.stringify(out));
  assert.equal(out.month, MONTH);
  const w = writeCall(f);
  assert.ok(w, '應呼叫 admin_perf_month_result_write');
  const body = JSON.parse(w.body);
  assert.equal(body.p_month, MONTH);
  assert.equal(body.p_finalized, true);
  assert.equal(body.p_source, 'worker-cron');
  assert.equal(body.p_by, 'admin-points-monthly');
  const names = body.p_rows.map((r) => r.name);
  assert.ok(names.includes(NAMES.big) && names.includes(NAMES.small), '王大明、林小美都要寫');
  assert.ok(!names.includes(NAMES.resident), '駐府人員不寫');
  const byName = Object.fromEntries(body.p_rows.map((r) => [r.name, r.points]));
  assert.ok(byName[NAMES.big] >= Core.STAGE_1);
  assert.ok(byName[NAMES.small] < Core.STAGE_1 && byName[NAMES.small] > 0, '<250 的人也要寫入（完整資料時）');
  // 與前端核心（同一份）直接算的結果一致
  const ref = Core.computeMonthFromPayloads({ range: RANGE, audit: fx.audit, expenses: fx.expenses, term: fx.term, renew: fx.renew, dis: fx.dis, sb: fx.sb, lvr: { ...fx.lvrV2, month: MONTH, ok: true, version: 2, legacy: { ok: true, month: MONTH, start: RANGE.start, end: RANGE.end, credits: fx.lvrLegacy.credits, checkedIds: Object.keys(fx.lvrLegacy.checked || {}), skyfunCalls: 0, finishedAt: '', done: true, empty: false } } });
  for (const p of ref.result.people) {
    if (p.group === '行政' && p.kind !== '工讀生') assert.equal(byName[p.name], p.month.total, `${p.name} 點數應與前端核心相同`);
  }
  // 狀態
  const st = JSON.parse(kv.map.get(STATUS_KEY));
  assert.equal(st.state, 'done');
  assert.equal(st.month, MONTH);
  assert.equal(st.written, body.p_rows.length);
});

test('(b) expenses 快取缺 → partial：只寫 ≥250 的人，<250 的人略過（資料不足）', async () => {
  const { env, f, kv } = setup({ drop: ['expenses'] });
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'partial');
  assert.ok(out.gaps.some((g) => g.source === 'expenses'));
  const rows = writtenRows(f);
  assert.ok(rows.length >= 1);
  assert.ok(rows.every((r) => r.points >= Core.STAGE_1), '缺口時只寫 ≥250');
  assert.ok(out.skipped.includes(NAMES.small), '林小美 <250 → 資料不足、不寫');
  assert.ok(!rows.some((r) => r.name === NAMES.small));
  const st = JSON.parse(kv.map.get(STATUS_KEY));
  assert.equal(st.state, 'partial');
  assert.ok(st.skipped.includes(NAMES.small));
});

test('(c) audit 快取缺 → fatal：不呼叫寫入、不呼叫 Supabase 以外', async () => {
  const { env, f, kv } = setup({ drop: ['audit'] });
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'fatal');
  assert.equal(writeCall(f), undefined, 'fatal 不寫任何列');
  assert.equal(JSON.parse(kv.map.get(STATUS_KEY)).state, 'fatal');
});

test('(d) terminations pending:3 → partial', async () => {
  const { env, f } = setup({ mutate: (fx) => { fx.term.pending = 3; } });
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'partial');
  assert.ok(out.gaps.some((g) => g.source === 'term' && /pending/.test(g.reason)));
  assert.ok(writtenRows(f).every((r) => r.points >= Core.STAGE_1));
});

test('(d2) 實登 v2 沒有（empty）或 disable-credits/renewals 缺 → partial；舊補點缺只是備註', async () => {
  let s = setup({ drop: ['lvrV2'] });
  let out = await withFetch(s.f, () => runMonthlyPoints(s.env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'partial');
  assert.ok(out.gaps.some((g) => g.source === 'lvr'));
  s = setup({ drop: ['dis', 'renew'] });
  out = await withFetch(s.f, () => runMonthlyPoints(s.env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'partial');
  assert.deepEqual(out.gaps.map((g) => g.source).sort(), ['dis', 'renew']);
  s = setup({ drop: ['lvrLegacy'] });
  out = await withFetch(s.f, () => runMonthlyPoints(s.env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'done', '舊補點缺不算缺口');
  assert.ok(out.notes.some((n) => /lvr-backfill/.test(n)));
});

test('(d3) 快取抓取時間早於業績月結束 → 視為缺口（可能少最後一天）', async () => {
  const { env, f } = setup({ mutate: (fx) => { fx.expenses.fetchedAt = '2026-12-20T00:00:00.000Z'; } });
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'partial');
  assert.ok(out.gaps.some((g) => g.source === 'expenses' && /早於/.test(g.reason)));
});

test('(e) Supabase 回錯 / 人力明細空 → fatal 不寫', async () => {
  let s = setup({ payloadStatus: 500, payloadOverride: { message: 'boom' } });
  let out = await withFetch(s.f, () => runMonthlyPoints(s.env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'fatal');
  assert.equal(writeCall(s.f), undefined);
  s = setup({ payloadOverride: { ok: true, staff: [], manual: [], opinions: [] } });
  out = await withFetch(s.f, () => runMonthlyPoints(s.env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'fatal');
  assert.equal(writeCall(s.f), undefined);
});

test('(e2) 寫入 RPC 失敗 → error，狀態不是 done（40/50 分會補跑）', async () => {
  const { env, f, kv } = setup({ writeResult: { ok: false, error: 'rows 是空的' } });
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'error');
  assert.equal(out.written, 0);
  assert.equal(JSON.parse(kv.map.get(STATUS_KEY)).state, 'error');
});

/* ───────── 安全：不碰公司系統、KV 只寫狀態、不洩漏金鑰 ───────── */

test('(f) 全流程沒有任何呼叫到 skyfunsystem.com；fetch 只打 SUPABASE_URL；KV 只 get＋一次 put status', async () => {
  const { env, f, kv } = setup();
  await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.ok(f.calls.length >= 2);
  for (const c of f.calls) {
    assert.ok(c.url.startsWith(`${SB_URL}/rest/v1/rpc/`), c.url);
    assert.ok(!/skyfunsystem/i.test(c.url));
  }
  const kinds = new Set(kv.ops.map((o) => o[0]));
  assert.deepEqual([...kinds].sort(), ['get', 'put']);
  const puts = kv.ops.filter((o) => o[0] === 'put');
  assert.equal(puts.length, 1);
  assert.equal(puts[0][1], STATUS_KEY);
  assert.equal(puts[0][2].expirationTtl, 90 * 86400);
});

test('(f2) 快取全空也不會 fallback 去抓任何網站', async () => {
  const { env, f } = setup({ drop: ['audit', 'expenses', 'term', 'renew', 'dis', 'lvrV2', 'lvrLegacy'] });
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  assert.equal(out.state, 'fatal');
  for (const c of f.calls) assert.ok(c.url.startsWith(SB_URL));
});

test('(f3) assertSupabaseUrl 拒絕其他主機／路徑／http', () => {
  const env = { SUPABASE_URL: SB_URL };
  assert.ok(assertSupabaseUrl(env, `${SB_URL}/rest/v1/rpc/x`));
  assert.throws(() => assertSupabaseUrl(env, 'https://skyfunsystem.com/Audit/AuditTimeLog'));
  assert.throws(() => assertSupabaseUrl(env, 'https://evil.example.com/rest/v1/rpc/x'));
  assert.throws(() => assertSupabaseUrl(env, `${SB_URL}.evil.com/rest/v1/rpc/x`));
  assert.throws(() => assertSupabaseUrl(env, `http://example-project.supabase.co/rest/v1/rpc/x`));
  assert.throws(() => assertSupabaseUrl({ SUPABASE_URL: 'https://skyfunsystem.com' }, 'https://skyfunsystem.com/x'));
  assert.throws(() => assertSupabaseUrl({}, `${SB_URL}/x`));
});

test('(h) log 與狀態都不含金鑰', async () => {
  const { env, f, kv } = setup({ payloadStatus: 500, payloadOverride: { message: `bad key ${SECRET} and ${OPS}` } });
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830 }));
  const blob = [JSON.stringify(out), kv.map.get(STATUS_KEY), ...withFetch.lastLogs].join('\n');
  assert.ok(!blob.includes(SECRET), '服務金鑰不可出現');
  assert.ok(!blob.includes(OPS));
  assert.ok(redact(env, `x ${SECRET} y`).includes('***'));
  // 金鑰只放在 header，不在 body
  const ok = setup();
  await withFetch(ok.f, () => runMonthlyPoints(ok.env, { scheduledTime: T_0830 }));
  for (const c of ok.f.calls) assert.ok(!String(c.body).includes(SECRET));
});

/* ───────── 排程判斷 ───────── */

test('(g) shouldRunMonthly／closingMonthOf', () => {
  assert.equal(shouldRunMonthly(T_0830, null).run, true);
  assert.equal(shouldRunMonthly(T_0830, null).month, MONTH);
  // 不是 29 日
  assert.equal(shouldRunMonthly(Date.UTC(2026, 11, 28, 0, 30), null).run, false);
  assert.equal(shouldRunMonthly(Date.UTC(2026, 11, 30, 0, 30), null).run, false);
  // 台北 29 日 07:30（UTC 12/28 23:30）→ 還不是 08 點
  assert.equal(taipeiParts(Date.UTC(2026, 11, 28, 23, 30)).d, 29);
  assert.equal(shouldRunMonthly(Date.UTC(2026, 11, 28, 23, 30), null).run, false);
  // 其他分鐘
  assert.equal(shouldRunMonthly(Date.UTC(2026, 11, 29, 0, 0), null).run, false);
  assert.equal(shouldRunMonthly(Date.UTC(2026, 11, 29, 0, 10), null).run, false);
  // 08:40／08:50：done 後不跑，沒 done 補跑
  const done = { month: MONTH, state: 'done' };
  assert.equal(shouldRunMonthly(T_0840, done).run, false);
  assert.equal(shouldRunMonthly(T_0850, done).run, false);
  for (const state of ['partial', 'fatal', 'error']) assert.equal(shouldRunMonthly(T_0840, { month: MONTH, state }).run, true);
  assert.equal(shouldRunMonthly(T_0840, null).run, true);
  assert.equal(shouldRunMonthly(T_0840, { month: '2026-11', state: 'done' }).run, true, '上個月的 done 不算');
  // 開關
  assert.equal(shouldRunMonthly(T_0830, null, { MONTHLY_POINTS_ENABLED: '0' }).run, false);
  // 月份：1/29（台北）→ 2027-01；12/29 → 2026-12
  assert.equal(shouldRunMonthly(Date.UTC(2027, 0, 29, 0, 30), null).month, '2027-01');
  assert.equal(closingMonthOf(Date.UTC(2027, 0, 29, 0, 30)), '2027-01');
  assert.equal(closingMonthOf(T_0830), '2026-12');
  assert.equal(closingMonthOf(Date.UTC(2027, 0, 5, 0, 30)), '2026-12', '29 日以外（手動補跑）用上個月');
  assert.equal(closingMonthOf(Date.UTC(2027, 1, 5, 0, 30)), '2027-01');
});

test('(g2) runMonthlyIfDue：非 29 日不讀 KV、不打網路；29 日 08:30 跑；done 後 08:40 不重跑；沒 done 才補跑', async () => {
  let s = setup();
  let r = await withFetch(s.f, () => runMonthlyIfDue({ scheduledTime: Date.UTC(2026, 11, 10, 0, 30) }, s.env));
  assert.equal(r.ran, false);
  assert.equal(s.kv.ops.length, 0, '非 29 日完全不碰 KV');
  assert.equal(s.f.calls.length, 0);

  s = setup();
  r = await withFetch(s.f, () => runMonthlyIfDue({ scheduledTime: T_0830 }, s.env));
  assert.equal(r.ran, true);
  assert.equal(r.state, 'done');
  const callsAfter1 = s.f.calls.length;
  r = await withFetch(s.f, () => runMonthlyIfDue({ scheduledTime: T_0840 }, s.env));
  assert.equal(r.ran, false);
  assert.equal(s.f.calls.length, callsAfter1, 'done 後不再呼叫 Supabase');

  // 08:30 因缺 audit 快取 fatal，08:40 快取補上後補跑
  s = setup({ drop: ['audit'] });
  r = await withFetch(s.f, () => runMonthlyIfDue({ scheduledTime: T_0830 }, s.env));
  assert.equal(r.ran, true);
  assert.equal(r.state, 'fatal');
  s.kv.map.set(cacheKeys(RANGE).audit, JSON.stringify(s.fx.audit));
  r = await withFetch(s.f, () => runMonthlyIfDue({ scheduledTime: T_0840 }, s.env));
  assert.equal(r.ran, true);
  assert.equal(r.state, 'done');
});

test('(g3) runMonthlyIfDue 任何例外都吞掉（KV 沒綁定）', async () => {
  const env = { SUPABASE_URL: SB_URL, SUPABASE_SERVICE_ROLE: SECRET };
  const f = fakeFetch({});
  const r = await withFetch(f, () => runMonthlyIfDue({ scheduledTime: T_0830 }, env));
  assert.ok(r && typeof r === 'object');
});

test('業績月尚未結束（台北 28 日以前）→ skipped，不寫', async () => {
  const { env, f } = setup();
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: Date.UTC(2026, 11, 20, 0, 30), month: MONTH }));
  assert.equal(out.state, 'skipped');
  assert.equal(writeCall(f), undefined);
});

test('dry=true：跑到寫入前，不寫 Supabase、不寫 KV 狀態，回傳將寫入的 rows', async () => {
  const { env, f, kv } = setup();
  const out = await withFetch(f, () => runMonthlyPoints(env, { scheduledTime: T_0830, dry: true }));
  assert.equal(out.state, 'done');
  assert.ok(Array.isArray(out.rows) && out.rows.length > 0);
  assert.equal(writeCall(f), undefined);
  assert.ok(!kv.ops.some((o) => o[0] === 'put'));
});

test('readCachesOnly：快取壞掉或不是物件 → missing，不丟例外', async () => {
  const k = cacheKeys(RANGE);
  const kv = fakeKv({ [k.audit]: '{oops', [k.expenses]: '[]', [k.term]: '' });
  const c = await readCachesOnly({ ARREARS_KV: kv }, RANGE);
  assert.equal(c.audit.missing, true);
  assert.equal(c.expenses.missing, true);
  assert.equal(c.term.missing, true);
  assert.equal(c.lvrV2.empty, true);
  assert.equal(c.legacy, null);
  assert.ok(kv.ops.every((o) => o[0] === 'get'));
});

/* ───────── 前後端同一份核心 ───────── */

test('(i) Worker 內 admin-points-core.js 與工具箱前端 js/admin-points-core.js 完全相同', () => {
  const wt = process.env.TOOLBOX_CORE || '/workspace/miss-auto/wt/js/admin-points-core.js';
  if (!fs.existsSync(wt)) {
    assert.fail(`找不到前端核心 ${wt}（可用環境變數 TOOLBOX_CORE 指定）`);
  }
  const h = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  assert.equal(h(new URL('../shared/admin-points-core.js', import.meta.url).pathname), h(wt), '兩份核心不同：請執行 sync-core.sh');
});

test('src/index.js scheduled：原行政點數更新照舊，之後獨立呼叫 runMonthlyIfDue', () => {
  const src = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ runMonthlyIfDue \} from "\.\.\/shared\/admin-points-monthly\.js"/);
  assert.match(src, /await runMonthlyIfDue\(controller, env\)/);
  assert.match(src, /recordScheduledQuotaStop/);
  // 新模組不可 import skyfun-core（避免誤用會抓公司系統的函式）
  const mod = fs.readFileSync(new URL('../shared/admin-points-monthly.js', import.meta.url), 'utf8');
  assert.ok(!/skyfun-core|skyfunFetch|SKYFUN_ORIGIN/.test(mod.replace(/\/\*[\s\S]*?\*\//g, '')), '新模組不可引用 skyfun-core／skyfunFetch');
});
