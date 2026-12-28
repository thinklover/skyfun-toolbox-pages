/**
 * Core.computeMonthFromPayloads 與「照 js/admin-points.js load() 原樣手寫的流程」逐字比對。
 * 執行：node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import Core from '../js/admin-points-core.js';
import { makeFixture, NAMES } from './fixtures/admin-points-monthly-fixture.mjs';

/* ===== 對照組：搬移前 js/admin-points.js 的原始寫法（不經過新函式） ===== */
function oldLvrFromRegistrarOf(payload) {
  return !!(payload && Number(payload.version) === 2 && !payload.empty && Array.isArray(payload.contracts));
}
function oldLvrRowsOf(payload) {
  const range = payload?.start && payload?.end ? { start: payload.start, end: payload.end } : null;
  const v2 = oldLvrFromRegistrarOf(payload) ? Core.lvrCreditsFromContracts(payload.contracts || [], range) : [];
  const prodOnly = payload?.legacy ? Core.lvrProdOnlyRows(payload.legacy) : [];
  return v2.concat(prodOnly);
}

/**
 * 照 load()（js/admin-points.js 約 363～395 行）逐步重寫：
 * fetchSupabase → stripExcluded → excludedStaff.add → auditRowsOf(...) → lvrRowsOf → computePoints(...disableCreditOpts)
 * @param priorExcluded 模擬前端 excludedStaff 在先前月份已累積的姓名
 */
function referenceLoad(range, { audit, expenses, term, renew, dis, sb: raw, lvr }, priorExcluded = []) {
  const excludedStaff = new Set(priorExcluded);
  const sb = Core.stripExcluded(raw);
  sb.excluded.forEach((n) => excludedStaff.add(n));
  const auditRowsOf = (payload) => Core.dropExcludedRows(Core.rowsFromPayload(payload), excludedStaff);
  const result = Core.computePoints(auditRowsOf(audit), {
    start: range.start,
    end: range.end,
    staff: sb.staff || [],
    exclude: sb.excluded,
    manual: sb.manual || [],
    opinions: sb.opinions || [],
    expenses: auditRowsOf(expenses),
    terminations: auditRowsOf(term),
    renewals: auditRowsOf(renew),
    lvrBackfill: Core.dropExcludedRows(oldLvrRowsOf(lvr), excludedStaff),
    ...Core.disableCreditOpts(dis, sb.excluded)
  });
  return { result, excluded: excludedStaff, suppressIds: Array.isArray(dis.suppressIds) ? dis.suppressIds : [] };
}

/** 前端 fetchLvrBackfill 回傳的形狀：{ ...lvr-credits-v2 回應, legacy } */
function lvrPayload(fx, { v2 = true, legacy = true } = {}) {
  const base = v2
    ? { ...fx.lvrV2, ok: true, version: 2 }
    : { ok: true, version: 2, empty: true, contracts: [], credits: [] };
  return { ...base, legacy: legacy ? { ok: true, credits: fx.lvrLegacy.credits } : null };
}

function inputsOf(range, fx, lvrOpts) {
  return { audit: fx.audit, expenses: fx.expenses, term: fx.term, renew: fx.renew, dis: fx.dis, sb: fx.sb, lvr: lvrPayload(fx, lvrOpts) };
}

const totals = (result) => Object.fromEntries(result.people.map((p) => [p.name, p.month.total]));

function assertSame(range, inputs, priorExcluded) {
  const ref = referenceLoad(range, inputs, priorExcluded);
  const got = Core.computeMonthFromPayloads({ range, ...inputs, extraExcluded: priorExcluded });
  // 每人 month.total 完全一致
  assert.deepEqual(totals(got.result), totals(ref.result));
  // 整個 computePoints 結果逐字相同（people 順序、每日、records、duplicates…）
  assert.deepStrictEqual(got.result, ref.result);
  assert.deepEqual([...got.excluded].sort(), [...ref.excluded].sort());
  assert.deepEqual(got.suppressIds, ref.suppressIds);
  return got;
}

const DEC = Core.perfMonthRange(2026, 12); // 2026-11-29～2026-12-28
const SEP = Core.perfMonthRange(2026, 9); // 表單校正月份 2026-08-29～2026-09-28

test('perfMonthRange 業績月範圍', () => {
  assert.deepEqual(DEC, { year: 2026, month: 12, start: '2026-11-29', end: '2026-12-28' });
  assert.deepEqual(SEP, { year: 2026, month: 9, start: '2026-08-29', end: '2026-09-28' });
});

test('完整資料：computeMonthFromPayloads 與 load() 原流程逐字相同，且各來源都有計入', () => {
  const fx = makeFixture(DEC);
  const got = assertSame(DEC, inputsOf(DEC, fx));
  const t = totals(got.result);
  const byName = new Map(got.result.people.map((p) => [p.name, p]));

  // 駐府人員排除
  assert.ok(!(NAMES.resident in t), '駐府甲不可出現');
  assert.ok(got.excluded.has(NAMES.resident));
  // 大量物審
  assert.equal(t[NAMES.big], 260);
  // 林小美：各來源手算
  const s = byName.get(NAMES.small).month;
  assert.equal(s.counts.obj, 2, '物審 2（停用後重新送審不再另計）');
  assert.equal(s.counts.tenant, 2);
  assert.equal(s.counts.pre, 1);
  assert.equal(s.counts.rev, 1);
  assert.equal(s.counts.p4, 1 + 1 + 1, '產編 1＋同租期停用 d1＋舊補點 prodOnly P1');
  assert.equal(s.counts.p5, 1 + 1, '產編 1＋同租期停用 d2');
  assert.equal(s.counts.repair, 2, '補助審核（同 id 只算一次）');
  assert.equal(s.counts.term, 1);
  assert.equal(s.counts.mterm, 1);
  assert.equal(s.counts.renew, 1);
  assert.equal(s.counts.lvr, 3, '實登 v2：L1、L2（複審中也算）、L5（同址轉租）');
  // T-252：行政QA（fixture 3 點）已移除，不計入 qa 也不併入人工計點
  assert.equal(s.qa, 0);
  assert.equal(s.manualPoints['行政QA'] || 0, 0);
  assert.equal(s.manualPoints['其他'], 2);
  assert.equal(s.manualPoints['案件意見修正'], 1);
  assert.equal(s.manualPoints['清冊意見修正'], 1);
  assert.equal(s.total, 29);
  // 工讀生：同址包租那張不認實登點
  assert.equal(t[NAMES.part], 4);
  assert.equal(byName.get(NAMES.part).month.counts.lvr, 0);
  // 離職者不計、非行政有列
  assert.ok(!(NAMES.resigned in t));
  assert.equal(byName.get(NAMES.outsider).group, '非行政');
  assert.equal(byName.get(NAMES.big).group, '行政');
  // 同租期停用 suppressIds
  assert.deepEqual(got.suppressIds, ['c-sup-1', 'c-sup-2']);
  // 非表單校正月份：彭琪婷 0 點
  assert.equal(t[NAMES.sheet], 0);
});

test('表單校正月份（2026-09）：月合計校正成表單數字，與原流程相同', () => {
  const fx = makeFixture(SEP);
  const got = assertSame(SEP, inputsOf(SEP, fx));
  const byName = new Map(got.result.people.map((p) => [p.name, p]));
  assert.equal(got.result.sheet, '09月行政每月行政進度');
  assert.equal(byName.get(NAMES.sheet).month.total, 250);
  assert.equal(byName.get(NAMES.sheet).month.adjust, 250);
  // 表單裡的其他人也會被列出（例：温巧萱 517）
  assert.equal(byName.get('温巧萱').month.total, 517);
});

test('實登 v2 尚未跑（empty）＋沒有舊補點：實登點 0，與原流程相同', () => {
  const fx = makeFixture(DEC);
  const got = assertSame(DEC, inputsOf(DEC, fx, { v2: false, legacy: false }));
  const s = got.result.people.find((p) => p.name === NAMES.small).month;
  assert.equal(s.counts.lvr, 0);
  assert.equal(s.counts.p4, 2, '沒有舊補點 prodOnly');
});

test('解約／續約／同租期停用讀取失敗（前端 fallback 形狀）：與原流程相同', () => {
  const fx = makeFixture(DEC);
  const fail = { ok: false, fields: [], rows: [], pending: 0, error: 'HTTP 502' };
  const inputs = { ...inputsOf(DEC, fx), term: fail, renew: fail, dis: { ...fail, suppressIds: [] } };
  const got = assertSame(DEC, inputs);
  assert.deepEqual(got.suppressIds, []);
  const s = got.result.people.find((p) => p.name === NAMES.small).month;
  assert.equal(s.counts.term + s.counts.mterm + s.counts.renew, 0);
});

test('loadPrev 情境：excludedStaff 已累積其他月份的駐府人員（extraExcluded）', () => {
  const fx = makeFixture(DEC);
  const got = assertSame(DEC, inputsOf(DEC, fx), [NAMES.part]);
  assert.ok(!got.result.people.some((p) => p.name === NAMES.part && p.month.counts.obj > 0), '先前累積的排除名單也套用到審核紀錄');
});

test('沒有駐府人員時 excluded 為空集合', () => {
  const fx = makeFixture(DEC);
  fx.sb.staff = fx.sb.staff.filter((x) => x.name !== NAMES.resident);
  const got = assertSame(DEC, inputsOf(DEC, fx));
  assert.equal(got.excluded.size, 0);
  // 不排除時：物審 5＋補助 1＋轉租解約 3＋同租期停用 1＋實登 1＋手填 5＋案件意見 1
  assert.equal(totals(got.result)[NAMES.resident], 17);
});

test('lvrFromRegistrarOf／lvrRowsFromPayload 與搬移前寫法行為完全相同', () => {
  const fx = makeFixture(DEC);
  const cases = [
    null,
    undefined,
    {},
    lvrPayload(fx),
    lvrPayload(fx, { v2: false }),
    lvrPayload(fx, { legacy: false }),
    { ...lvrPayload(fx), version: '2' },
    { ...lvrPayload(fx), version: 1 },
    { ...lvrPayload(fx), contracts: null },
    { ...lvrPayload(fx), start: '', end: '' }
  ];
  for (const c of cases) {
    assert.equal(Core.lvrFromRegistrarOf(c), oldLvrFromRegistrarOf(c));
    assert.deepStrictEqual(Core.lvrRowsFromPayload(c), oldLvrRowsOf(c));
  }
});
