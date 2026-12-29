/**
 * T-259 代管／包租續約「提前認列」：新合約在審核紀錄變成「已生效」的業績月認列（leaseEnd 往前最多兩個月）。
 * 只用虛擬資料（地址、姓名、編號皆為假）。
 * 執行：node --test test/t259-renewal-early.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Core from '../js/admin-points-core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RE = Core.RenewalEarly;
const BUNDLE = path.resolve(ROOT, '../worker/index.mjs');
const MONTHLY_SRC = path.join(ROOT, 'workers/skyfun-admin-points-monthly/shared/admin-points-monthly.js');
const PREP_SRC = path.join(ROOT, 'workers/skyfun-admin-points-monthly/shared/renewal-early-prep.js');

/* ───────── 虛擬資料工具 ───────── */
const RF = ['id', 'no', 'name', 'contractType', 'leaseEnd', 'auditor', 'time', 'date'];
const AF = ['id', 'type', 'targetId', 'no', 'name', 'auditor', 'action', 'status', 'time', 'duration', 'start'];
const STAFF = [
  { name: '派案甲', status: '在職', kind: '正職', office: '測一處', region: '測試' },
  { name: '派案乙', status: '在職', kind: '正職', office: '測二處', region: '測試' },
  { name: '行政丁', status: '在職', kind: '正職', office: '測三處', region: '測試' },
  { name: '駐府丙', status: '在職', kind: '正職', office: '駐府人員', region: '測試' }
];
const SB = { ok: true, staff: STAFF, manual: [], opinions: [], incidents: [], checks: [], training: [] };
const rocOf = (iso) => {
  const [y, m, d] = iso.split('-');
  return `${Number(y) - 1911}/${m}/${d}`;
};
const R = (y, m) => Core.perfMonthRange(y, m);
const ymOf = (range) => ({ year: range.year, month: range.month });
const idx = (y, m) => y * 12 + m - 1;
const fromIdx = (i) => R(Math.floor(i / 12), (i % 12) + 1);

/** 一個「世界」：所有續約與審核紀錄，依查看月份切成各 API 回傳的 payload */
function world() {
  const renewals = [];
  const audits = [];
  let aid = 1;
  return {
    renewals,
    audits,
    renew(id, addr, leaseEnd, { type = '包租', auditor = '派案甲' } = {}) {
      renewals.push([id, `NO-${id}`, addr, type, leaseEnd, auditor, rocOf(leaseEnd), leaseEnd]);
      return this;
    },
    audit(targetId, addr, status, time, { auditor = '行政丁', type = 'contract' } = {}) {
      audits.push([aid++, type, targetId, `L9Z30400${String(aid).padStart(6, '0')}`, addr, auditor, '審核', status, time, 10, time]);
      return this;
    },
    renewPayload(range) {
      return { ok: true, start: range.start, end: range.end, fields: RF, rows: renewals.filter((r) => r[7] >= range.start && r[7] <= range.end), pending: 0, fetchedAt: '2099-01-01T00:00:00.000Z' };
    },
    auditPayload(range) {
      const iso = (t) => t.slice(0, 10).replace(/\//g, '-');
      return { ok: true, start: range.start, end: range.end, fields: AF, rows: audits.filter((a) => iso(a[8]) >= range.start && iso(a[8]) <= range.end), total: 0, fetchedAt: '2099-01-01T00:00:00.000Z' };
    }
  };
}

/** 前端 loadPrev 同路徑：computeMonthFromPayloads（renewEarly）；missing＝讀不到的月份 key（'YYYY-MM'） */
function frontendMonth(w, range, { missingAudit = [], missingRenew = [] } = {}) {
  const renew = w.renewPayload(range);
  const audit = w.auditPayload(range);
  let renewEarly;
  if (RE.applies(range.year, range.month)) {
    const plan = RE.plan(range.year, range.month);
    const renewals = plan.renewMonths.map((m) => ({ ...ymOf(m), payload: missingRenew.includes(m.key) ? { ok: false, rows: [], error: 'HTTP 429' } : w.renewPayload(m) }));
    const need = RE.neededAuditMonths({ range, renew, renewExtra: renewals });
    const audits = need.map((m) => ({ ...ymOf(m), payload: missingAudit.includes(m.key) ? { ok: false, rows: [], error: 'HTTP 503' } : w.auditPayload(m) }));
    renewEarly = { renewals, audits };
  }
  const out = Core.computeMonthFromPayloads({ range, audit, renew, sb: SB, ...(renewEarly ? { renewEarly } : {}) });
  return out;
}
const renewRecords = (result) => result.people.flatMap((p) => p.records.filter((r) => r.type === 'renewal').map((r) => ({ ...r, person: p.name })));
const countedIds = (range, w, opts) => renewRecords(frontendMonth(w, range, opts).result).map((r) => String(r.id)).sort();

/* ───────── 基本規則 ───────── */

test('常數與範圍：起始月 2026-12；M 需要 M+1、M+2 續約與 M-2、M-1 審核紀錄；更早月份不適用', () => {
  assert.deepEqual(Core.RENEWAL_EARLY_FROM, { year: 2026, month: 12 });
  const p = RE.plan(2026, 12);
  assert.equal(p.applies, true);
  assert.deepEqual(p.renewMonths.map((m) => [m.key, m.start, m.end]), [['2027-01', '2026-12-29', '2027-01-28'], ['2027-02', '2027-01-29', '2027-02-28']]);
  assert.deepEqual(p.auditMonths.map((m) => m.key), ['2026-10', '2026-11']);
  assert.equal(RE.plan(2026, 11).applies, false);
  assert.deepEqual(RE.plan(2026, 11).renewMonths, []);
  // 與 Core.perfMonthRange 一致（含 2 月、閏年）
  for (const [y, m] of [[2027, 3], [2028, 3], [2027, 1], [2026, 12]]) {
    const a = RE.monthOfIdx(RE.idxOf(y, m));
    const b = Core.perfMonthRange(y, m);
    assert.deepEqual([a.start, a.end], [b.start, b.end]);
  }
});

test('跨年：12 月生效（11/29～12/28），leaseEnd 在 12、1、2 月業績月者都算 12 月；1 月、2 月不再算', () => {
  const w = world()
    .renew('o1', '測試市甲區一路1號', '2026-12-20')
    .renew('o2', '測試市甲區一路2號', '2027-01-15', { type: '代管' })
    .renew('o3', '測試市甲區一路3號', '2027-02-27', { type: '轉租' })
    .audit('n1', '測試市甲區一路1號', '待產編 → 已生效', '2026/12/02 10:00:00')
    .audit('n2', '測試市甲區一路2號', '人工審核 → 已生效', '2026/12/03 11:00:00')
    .audit('n3', '測試市 甲區一路3號', '待產編 → 已生效', '2026/12/04 12:00:00');
  const dec = frontendMonth(w, R(2026, 12));
  const recs = renewRecords(dec.result);
  assert.deepEqual(recs.map((r) => r.id).sort(), ['o1', 'o2', 'o3']);
  const pts = Object.fromEntries(recs.map((r) => [r.id, [r.item, r.points]]));
  assert.deepEqual(pts, { o1: ['renew', 3], o2: ['mrenew', 1], o3: ['renew', 3] }, '分數不變：包租／轉租 3、代管 1');
  const o2 = recs.find((r) => r.id === 'o2');
  assert.equal(o2.date, '2026-12-03', 'date＝認列日（週檢視用）');
  assert.equal(o2.time, '2026/12/03 11:00:00');
  assert.equal(o2.originalDate, '2027-01-15');
  assert.equal(o2.leaseEnd, '2027-01-15');
  assert.equal(o2.effectiveContractId, 'n2');
  assert.equal(o2.person, '派案甲', '仍給原派案人員');
  assert.match(o2.status, /提前認列/);
  assert.equal(dec.renewEarly.early, 2);
  assert.deepEqual(countedIds(R(2027, 1), w), [], '1 月不重複計');
  assert.deepEqual(countedIds(R(2027, 2), w), [], '2 月不重複計');
});

test('29／28 日邊界：12/28 23:59:59 生效算 12 月；12/29 00:00:00 生效算 1 月；leaseEnd 1/28＝1 月、1/29＝2 月', () => {
  const w = world()
    .renew('b1', '邊界路1號', '2027-01-28')
    .renew('b2', '邊界路2號', '2027-01-29')
    .renew('b3', '邊界路3號', '2027-03-28')
    .audit('n1', '邊界路1號', '待產編 → 已生效', '2026/12/28 23:59:59')
    .audit('n2', '邊界路2號', '待產編 → 已生效', '2026/12/29 00:00:00')
    .audit('n3', '邊界路3號', '待產編 → 已生效', '2026/12/28 09:00:00');
  assert.deepEqual(countedIds(R(2026, 12), w), ['b1'], 'b3 leaseEnd 3 月＝+3 月，不提前');
  assert.deepEqual(countedIds(R(2027, 1), w), ['b2'], 'b2（L＝2 月）在 1 月生效 → 1 月');
  assert.deepEqual(countedIds(R(2027, 2), w), []);
  assert.deepEqual(countedIds(R(2027, 3), w), ['b3'], 'b3 生效早於 L-2 → 維持 leaseEnd 3 月');
  assert.equal(RE.perfIdxOfDate('2026-12-28'), idx(2026, 12));
  assert.equal(RE.perfIdxOfDate('2026-12-29'), idx(2027, 1));
  assert.equal(RE.perfIdxOfDate('2026/12/31 23:00:00'), idx(2027, 1));
  assert.equal(RE.perfIdxOfDate(''), null);
});

test('當月／+1／+2／+3：+3 個月不提前；找不到生效時間、晚於 leaseEnd 才生效 → 依 leaseEnd', () => {
  const w = world()
    .renew('m0', '月份路0號', '2027-01-10')
    .renew('m1', '月份路1號', '2027-02-10')
    .renew('m2', '月份路2號', '2027-03-10')
    .renew('m3', '月份路3號', '2027-04-10')
    .renew('nf', '找不到路1號', '2027-02-05')
    .renew('lt', '晚生效路1號', '2027-01-20')
    .audit('x0', '月份路0號', '待產編 → 已生效', '2027/01/05 10:00:00')
    .audit('x1', '月份路1號', '待產編 → 已生效', '2027/01/06 10:00:00')
    .audit('x2', '月份路2號', '待產編 → 已生效', '2027/01/07 10:00:00')
    .audit('x3', '月份路3號', '待產編 → 已生效', '2027/01/08 10:00:00')
    .audit('xl', '晚生效路1號', '待產編 → 已生效', '2027/02/03 10:00:00');
  assert.deepEqual(countedIds(R(2027, 1), w), ['lt', 'm0', 'm1', 'm2']);
  assert.deepEqual(countedIds(R(2027, 2), w), ['nf']);
  assert.deepEqual(countedIds(R(2027, 3), w), []);
  assert.deepEqual(countedIds(R(2027, 4), w), ['m3']);
  const lt = renewRecords(frontendMonth(w, R(2027, 1)).result).find((r) => r.id === 'lt');
  assert.equal(lt.date, '2027-01-20', '晚於 leaseEnd 才生效：維持原 leaseEnd');
  assert.equal(lt.originalDate, undefined);
});

test('排除原合約（targetId＝續約 id）；同址多份合約取最早、同時間依 targetId；已生效→已退件不算；已生效→已生效只在沒有其他生效紀錄且落在 L 月時才採用', () => {
  const w = world()
    // 原合約自己的紀錄不算
    .renew('own1', '原約路1號', '2027-01-10')
    .audit('own1', '原約路1號', '人工審核 → 已生效', '2026/12/01 10:00:00')
    // 同址兩份新合約：取最早；同一份多筆取最早
    .renew('mu1', '多約路1號', '2027-02-10')
    .audit('c-b', '多約路1號', '待產編 → 已生效', '2027/01/20 10:00:00')
    .audit('c-a', '多約路1號', '待產編 → 已生效', '2027/01/25 10:00:00')
    .audit('c-a', '多約路1號', '人工審核 → 已生效', '2026/12/20 10:00:00')
    // 同時間：targetId 排序
    .renew('tie1', '同時路1號', '2027-01-15')
    .audit('t-z', '同時路1號', '待產編 → 已生效', '2026/12/10 09:00:00')
    .audit('t-a', '同時路1號', '待產編 → 已生效', '2026/12/10 09:00:00')
    // 已生效 → 已退件 不是生效
    .renew('rj1', '退件路1號', '2027-01-15')
    .audit('r-1', '退件路1號', '已生效 → 已退件', '2026/12/10 09:00:00')
    // 已生效→已生效：同合約另有進入已生效 → 用那筆
    .renew('wk1', '編輯路1號', '2027-01-15')
    .audit('w-1', '編輯路1號', '已生效 → 已生效', '2026/12/05 09:00:00')
    .audit('w-1', '編輯路1號', '待產編 → 已生效', '2027/01/03 09:00:00')
    // 只有已生效→已生效且在 L 以前：不據以提前
    .renew('wk2', '編輯路2號', '2027-01-15')
    .audit('w-2', '編輯路2號', '已生效 → 已生效', '2026/12/06 09:00:00')
    // 只有已生效→已生效且在 L 當月：採用（只影響週檢視日期）
    .renew('wk3', '編輯路3號', '2026-12-25')
    .audit('w-3', '編輯路3號', '已生效 → 已生效', '2026/12/07 09:00:00');
  const dec = renewRecords(frontendMonth(w, R(2026, 12)).result);
  const byId = Object.fromEntries(dec.map((r) => [r.id, r]));
  assert.equal(byId.own1, undefined, '原合約紀錄不當新約');
  assert.equal(byId.mu1.effectiveContractId, 'c-a');
  assert.equal(byId.mu1.date, '2026-12-20');
  assert.equal(byId.tie1.effectiveContractId, 't-a');
  assert.equal(byId.rj1, undefined);
  assert.equal(byId.wk1, undefined, 'w-1 有待產編→已生效（1 月）→ 1 月認列');
  assert.equal(byId.wk2, undefined, '已生效→已生效在 L 以前不提前');
  assert.equal(byId.wk3.date, '2026-12-07', 'L 當月的已生效→已生效可作為認列日');
  assert.equal(byId.wk3.renewEarly, false);
  const jan = countedIds(R(2027, 1), w);
  assert.deepEqual(jan, ['own1', 'rj1', 'wk1', 'wk2']);
  // 不同月份查看，同一件只算一次
  const all = [R(2026, 12), R(2027, 1), R(2027, 2)].flatMap((r) => countedIds(r, w));
  assert.equal(all.length, new Set(all).size);
  assert.equal(all.length, 7);
});

test('去重：同一續約 id 同時出現在本月與下月續約 → 只算一次；排除人員（駐府）把新約改成已生效仍可辨識', () => {
  const w = world().renew('dd1', '重複路1號', '2026-12-20').audit('nd', '重複路1號', '待產編 → 已生效', '2026/12/01 10:00:00', { auditor: '駐府丙' });
  const range = R(2026, 12);
  const renew = w.renewPayload(range);
  const jan = { ...w.renewPayload(R(2027, 1)), rows: [...renew.rows] }; // 同 id 混入（leaseEnd 不在 1 月 → 被濾掉）
  jan.rows.push(['dd1', 'NO-dd1', '重複路1號', '包租', '2027-01-05', '派案甲', '116/01/05', '2027-01-05']);
  const res = RE.rowsForMonth({ range, renew, audit: w.auditPayload(range), renewExtra: [{ year: 2027, month: 1, payload: jan }], auditExtra: [] });
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].date, '2026-12-01', '駐府人員所做的生效紀錄仍用來判斷（審核紀錄不依人員過濾）');
  const out = Core.computeMonthFromPayloads({ range, renew, audit: w.auditPayload(range), sb: SB, renewEarly: { renewals: [{ year: 2027, month: 1, payload: jan }], audits: [] } });
  const recs = renewRecords(out.result);
  assert.equal(recs.length, 1);
  assert.equal(recs[0].person, '派案甲');
  assert.ok(!out.result.people.some((p) => p.name === '駐府丙'), '駐府人員本身仍不列入統計');
});

test('過渡：2026-11 以前已月結 → 不搬；11 月生效的件維持 leaseEnd（12 月、1 月）；11 月查看完全舊行為', () => {
  const w = world()
    .renew('tr1', '過渡路1號', '2026-12-10')
    .renew('tr2', '過渡路2號', '2027-01-10')
    .renew('tr3', '過渡路3號', '2026-11-20')
    .audit('n1', '過渡路1號', '待產編 → 已生效', '2026/11/10 10:00:00')
    .audit('n2', '過渡路2號', '待產編 → 已生效', '2026/11/11 10:00:00')
    .audit('n3', '過渡路3號', '待產編 → 已生效', '2026/10/11 10:00:00');
  assert.deepEqual(countedIds(R(2026, 11), w), ['tr3'], '11 月：依 leaseEnd（舊行為）');
  assert.deepEqual(countedIds(R(2026, 12), w), ['tr1']);
  assert.deepEqual(countedIds(R(2027, 1), w), ['tr2'], '11 月生效、L＝1 月 → 不搬到已月結的 11 月，也不搬到 12 月');
  const nov = frontendMonth(w, R(2026, 11));
  assert.equal(nov.renewEarly, null);
  // 起始月以前 computeMonthFromPayloads 帶了 renewEarly 也維持舊行為
  const same = Core.computeMonthFromPayloads({ range: R(2026, 11), renew: w.renewPayload(R(2026, 11)), audit: w.auditPayload(R(2026, 11)), sb: SB, renewEarly: { renewals: [], audits: [] } });
  assert.equal(same.renewEarly, null);
  // 12 月查看不需要讀 10、11 月審核紀錄（L＝12 月）；L＝1 月需要 11 月
  assert.deepEqual(RE.neededAuditMonths({ range: R(2026, 12), renew: w.renewPayload(R(2026, 12)), renewExtra: [{ year: 2027, month: 1, payload: { ok: true, fields: RF, rows: [] } }] }), []);
  assert.deepEqual(RE.neededAuditMonths({ range: R(2026, 12), renew: { ok: true, rows: [] }, renewExtra: [{ year: 2027, month: 1, payload: w.renewPayload(R(2027, 1)) }] }).map((m) => m.key), ['2026-11']);
  assert.deepEqual(RE.neededAuditMonths({ range: R(2026, 12), renew: { ok: true, rows: [] }, renewExtra: [] }), [], '沒有續約就不讀審核紀錄');
});

test('讀取失敗：需要的審核月份讀不到 → 該筆不計並提示（不會退回 leaseEnd 造成重複）；未來續約讀不到 → 提示', () => {
  const w = world()
    .renew('f1', '失敗路1號', '2027-02-10')
    .renew('f2', '失敗路2號', '2027-02-11')
    .audit('n1', '失敗路1號', '待產編 → 已生效', '2026/12/10 10:00:00')
    .audit('n2', '失敗路2號', '待產編 → 已生效', '2027/02/02 10:00:00');
  assert.deepEqual(countedIds(R(2026, 12), w), ['f1']);
  assert.deepEqual(countedIds(R(2027, 2), w), ['f2']);
  const febMiss = frontendMonth(w, R(2027, 2), { missingAudit: ['2026-12'] });
  assert.deepEqual(renewRecords(febMiss.result).map((r) => r.id), [], '12 月審核紀錄讀不到：f1 可能已在 12 月認列 → 不計；f2 也可能（不計）');
  assert.equal(febMiss.renewEarly.unknown.length, 2);
  assert.match(RE.note(febMiss.renewEarly), /暫不計（避免重複計點）/);
  const febMiss1 = frontendMonth(w, R(2027, 2), { missingAudit: ['2027-01'] });
  assert.deepEqual(renewRecords(febMiss1.result).map((r) => r.id), [], 'f1：12 月已找到 → 確定已在 12 月（不計）；f2：1 月可能更早 → 不確定（不計）');
  assert.deepEqual(febMiss1.renewEarly.unknown.map((u) => u.id), ['f2']);
  assert.equal(febMiss1.renewEarly.movedOut, 1);
  const decMiss = frontendMonth(w, R(2026, 12), { missingRenew: ['2027-02'] });
  assert.deepEqual(renewRecords(decMiss.result).map((r) => r.id), []);
  assert.deepEqual(decMiss.renewEarly.missingRenew, ['2027-02']);
  assert.match(RE.note(decMiss.renewEarly), /2027-02 業績月續約讀不到/);
});

test('隨機資料：跨月份查看，每件續約剛好算一次；任意讀取失敗只會少算、不會重複', () => {
  let seed = 259;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const STAT = ['待產編 → 已生效', '人工審核 → 已生效', '已生效 → 已生效', '已生效 → 已退件', '複審中 → 複審通過', '已生效'];
  for (let round = 0; round < 25; round++) {
    const w = world();
    const n = 30;
    for (let i = 0; i < n; i++) {
      const li = idx(2026, 11) + Math.floor(rnd() * 7); // 2026-11 ～ 2027-05
      const m = fromIdx(li);
      const day = 1 + Math.floor(rnd() * 28);
      const d = new Date(Date.UTC(Number(m.start.slice(0, 4)), Number(m.start.slice(5, 7)) - 1, Number(m.start.slice(8, 10)) + day - 1)).toISOString().slice(0, 10);
      const addr = `隨機路${i}號`;
      w.renew(`r${i}`, addr, d, { type: pick(['包租', '轉租', '代管']) });
      const k = Math.floor(rnd() * 4);
      for (let j = 0; j < k; j++) {
        const ai = li - 3 + Math.floor(rnd() * 5);
        const am = fromIdx(ai);
        const t = new Date(Date.UTC(Number(am.start.slice(0, 4)), Number(am.start.slice(5, 7)) - 1, Number(am.start.slice(8, 10)) + Math.floor(rnd() * 28), Math.floor(rnd() * 24), Math.floor(rnd() * 60)));
        const time = `${t.getUTCFullYear()}/${String(t.getUTCMonth() + 1).padStart(2, '0')}/${String(t.getUTCDate()).padStart(2, '0')} ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}:00`;
        w.audit(pick([`n${i}a`, `n${i}b`, `r${i}`]), rnd() < 0.5 ? addr : addr.replace('路', ' 路'), pick(STAT), time, { auditor: pick(['行政丁', '駐府丙']) });
      }
    }
    const months = [];
    for (let i = idx(2026, 11); i <= idx(2027, 5); i++) months.push(fromIdx(i));
    const full = months.flatMap((r) => countedIds(r, w));
    assert.equal(full.length, n, `round ${round}：每件剛好一次`);
    assert.equal(new Set(full).size, n);
    // 隨機讀取失敗
    const keys = months.map((m) => m.key);
    const partial = months.flatMap((r) => countedIds(r, w, { missingAudit: keys.filter(() => rnd() < 0.3), missingRenew: keys.filter(() => rnd() < 0.2) }));
    assert.equal(partial.length, new Set(partial).size, `round ${round}：讀取失敗時不可重複`);
  }
});

/* ───────── 前端程式（admin-points.js） ───────── */

const FRONT = fs.readFileSync(path.join(ROOT, 'js/admin-points.js'), 'utf8');

function loadFrontBlock(fakeFetch) {
  const block = FRONT.slice(FRONT.indexOf('  const RE_CACHE_MS'), FRONT.indexOf('  function termNote(term)'));
  const excludedStaff = new Set(['駐府丙']);
  const auditRowsOf = (p) => Core.dropExcludedRows(Core.rowsFromPayload(p), excludedStaff);
  // eslint-disable-next-line no-new-func
  const make = new Function('Core', 'RPA_BASE', 'token', 'auditRowsOf', 'excludedStaff', 'fetch', `let refreshRun = null;\n${block}\nreturn { reFetch, fetchRenewEarly, renewRowsWithEarly, fetchRenewEarlyRenewals, setRun: (r) => { refreshRun = r; } };`);
  return make(Core, 'https://rpa.example.invalid', () => 'tk', auditRowsOf, excludedStaff, fakeFetch);
}

function fakeApi(w, { status = {} } = {}) {
  const calls = [];
  let active = 0;
  let peak = 0;
  const fn = async (url) => {
    const u = new URL(url);
    calls.push(u.pathname + u.search);
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    active -= 1;
    const range = { start: u.searchParams.get('start'), end: u.searchParams.get('end') };
    const st = status[`${u.pathname}|${range.start}`] || 200;
    const body = st !== 200 ? { ok: false, error: `HTTP ${st}` } : u.pathname.endsWith('/renewals') ? w.renewPayload(range) : w.auditPayload(range);
    return { ok: st === 200, status: st, json: async () => body };
  };
  fn.calls = calls;
  fn.peak = () => peak;
  return fn;
}

test('前端額外讀取：不帶 refresh、最多 2 個並行、記憶體快取合併重複請求、沒有續約也讀未來續約', async () => {
  const w = world().renew('fx1', '前端路1號', '2027-01-10').audit('n1', '前端路1號', '待產編 → 已生效', '2026/12/02 10:00:00');
  const f = fakeApi(w);
  const F = loadFrontBlock(f);
  const range = R(2026, 12);
  const renew = w.renewPayload(range); // 本月沒有續約
  const audit = w.auditPayload(range);
  const [a, b] = await Promise.all([F.fetchRenewEarly(range, renew, audit), F.fetchRenewEarly(range, renew, audit)]);
  assert.deepEqual(a, b);
  assert.ok(f.calls.every((c) => !/refresh/.test(c)), '不帶 refresh=1');
  assert.ok(f.peak() <= 2, '最多 2 個並行');
  assert.deepEqual(f.calls.filter((c) => c.includes('/renewals')).length, 2, 'M+1、M+2 各一次（重複請求合併）');
  assert.deepEqual(f.calls.filter((c) => c.includes('/audit-log')).map((c) => new URL(`https://x${c}`).searchParams.get('start')), ['2026-10-29'], 'L＝1 月需要 11 月審核紀錄');
  const { rows, re } = F.renewRowsWithEarly(range, renew, audit, a);
  assert.deepEqual(rows.map((r) => r.id), ['fx1']);
  assert.equal(re.early, 1);
  // 起始月以前：完全不讀
  const before = f.calls.length;
  assert.equal(await F.fetchRenewEarly(R(2026, 11), renew, audit), null);
  assert.equal(f.calls.length, before);
});

test('前端額外讀取：403／429／5xx 停止後續額外請求、不重試；refreshRun.stopped 時不發請求', async () => {
  const w = world().renew('fx1', '前端路1號', '2027-01-10');
  const f = fakeApi(w, { status: { '/admin-points/renewals|2026-12-29': 429 } });
  const F = loadFrontBlock(f);
  const range = R(2026, 12);
  const first = await F.fetchRenewEarlyRenewals(range);
  const n = f.calls.length;
  assert.ok(n <= 2);
  assert.equal(first[0].payload.ok, false);
  // 之後的額外請求全部不發
  const again = await F.fetchRenewEarly(R(2027, 1), w.renewPayload(R(2027, 1)), w.auditPayload(R(2027, 1)));
  assert.equal(f.calls.length, n, '停止後不再發請求');
  assert.equal(again.renewals.find((x) => x.month === 3).payload.ok, false, '3 月續約未讀（已停止）');
  assert.ok(again.audits.length > 0 && again.audits.every((x) => x.payload.ok === false && x.payload.skipped));
  const { re } = F.renewRowsWithEarly(R(2027, 1), w.renewPayload(R(2027, 1)), w.auditPayload(R(2027, 1)), again);
  assert.equal(re.rows.length, 0, 'fx1 需要的審核月份讀不到 → 不計');
  assert.equal(re.unknown.length, 1);
  // refreshRun.stopped
  const f2 = fakeApi(w);
  const F2 = loadFrontBlock(f2);
  F2.setRun({ stopped: { branch: 'x', msg: 'y' } });
  await F2.fetchRenewEarlyRenewals(range);
  assert.equal(f2.calls.length, 0);
});

test('前端所有續約計點路徑都套用同一套（load、年度、loadPrev、卡片 top3），computePoints 仍只有 3 處', () => {
  const cp = [...FRONT.matchAll(/Core\.computePoints\(/g)];
  assert.equal(cp.length, 3);
  assert.equal((FRONT.match(/renewals: auditRowsOf\(renew\)/g) || []).length, 0, '不再直接用 leaseEnd 續約');
  assert.equal((FRONT.match(/renewRowsWithEarly\(/g) || []).length, 4, '定義 1＋load、年度、top3');
  const prev = FRONT.slice(FRONT.indexOf('async function loadPrev(range)'), FRONT.indexOf('function isWeeklyTab()'));
  assert.match(prev, /fetchRenewEarly\(pr, renew, audit\)/);
  assert.match(prev, /renewEarly \? \{ renewEarly \} : \{\}/);
  const load = FRONT.slice(FRONT.indexOf('async function load(refresh)'), FRONT.indexOf('function askLvrPassword()'));
  assert.match(load, /Core\.RenewalEarly\.note\(renewEarly\.re\)/, 'load 顯示提示');
  assert.match(load, /refresh \? null : fetchRenewEarlyRenewals\(range\)/, '重新抓取時先等原流程');
  const block = FRONT.slice(FRONT.indexOf('  const RE_CACHE_MS'), FRONT.indexOf('  function termNote(term)'));
  assert.ok(!/refresh/.test(block.replace(/\/\*[^]*?\*\//g, '').replace(/refreshRun/g, '')), '額外讀取不帶 refresh');
  assert.match(block, /RE_MAX_PARALLEL = 2/);
  assert.match(block, /res\.status === 403 \|\| res\.status === 429 \|\| res\.status >= 500/);
});

test('快取版本號附加 -t259（index.html、admin dashboard、growth-compass）', () => {
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const dash = fs.readFileSync(path.join(ROOT, 'admin/admin-points-dashboard.html'), 'utf8');
  const compass = fs.readFileSync(path.join(ROOT, 'growth-compass.html'), 'utf8');
  assert.match(index, /js\/admin-points-core\.js\?v=[^"]*-t259"/);
  assert.match(index, /js\/admin-points\.js\?v=[^"]*-t259"/);
  assert.match(dash, /js\/admin-points-core\.js\?v=[^"]*-t259"/);
  assert.match(compass, /js\/admin-points-core\.js\?v=[^"]*-t259"/);
});

/* ───────── 月結 Worker（repo 版）與前端一致 ───────── */

async function importMonthly() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't259-monthly-'));
  fs.copyFileSync(path.join(ROOT, 'js/admin-points-core.js'), path.join(dir, 'admin-points-core.cjs'));
  const src = fs.readFileSync(MONTHLY_SRC, 'utf8').replace('"./admin-points-core.js"', '"./admin-points-core.cjs"');
  fs.writeFileSync(path.join(dir, 'admin-points-monthly.mjs'), src);
  fs.copyFileSync(PREP_SRC, path.join(dir, 'renewal-early-prep.mjs'));
  const monthly = await import(pathToFileURL(path.join(dir, 'admin-points-monthly.mjs')).href);
  const prep = await import(pathToFileURL(path.join(dir, 'renewal-early-prep.mjs')).href);
  return { monthly, prep };
}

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
    }
  };
}

const SB_URL = 'https://example-project.supabase.co';
function sbFetch() {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push(String(url));
    if (!String(url).startsWith(`${SB_URL}/`)) throw new Error(`unexpected host ${url}`);
    const res = (o) => ({ ok: true, status: 200, text: async () => JSON.stringify(o) });
    if (String(url).endsWith('/rpc/admin_points_payload')) return res(SB);
    if (String(url).endsWith('/rpc/admin_perf_month_result_write')) return res({ ok: true, rows: JSON.parse(init.body).p_rows.length });
    throw new Error('unexpected rpc');
  };
  fn.calls = calls;
  return fn;
}

/** 把世界寫成 Worker KV：主要快取＋（選）提前認列需要的快取 */
function seedKv(w, M, { withExtras = true, snapshots = true, drop = [] } = {}) {
  const seed = {};
  const fetchedAt = '2099-01-01T00:00:00.000Z';
  const put = (k, v) => {
    if (!drop.includes(k)) seed[k] = JSON.stringify(v);
  };
  put(`admin-points:audit3:${M.start}:${M.end}`, w.auditPayload(M));
  put(`admin-points:expenses2:${M.start}:${M.end}`, { ok: true, fields: ['id', 'date', 'auditor'], rows: [], fetchedAt });
  put(`admin-points:terminations1:${M.start}:${M.end}`, { ok: true, fields: ['id'], rows: [], pending: 0, fetchedAt });
  put(`admin-points:renewals1:${M.start}:${M.end}`, w.renewPayload(M));
  put(`admin-points:disable-credits5:${M.start}:${M.end}`, { ok: true, fields: ['id'], rows: [], pending: 0, suppressIds: [], fetchedAt });
  put(`lvr-credits-v2:${M.year}-${String(M.month).padStart(2, '0')}`, { month: '', start: M.start, end: M.end, contracts: [], credits: [], finishedAt: fetchedAt });
  if (withExtras) {
    const Mi = idx(M.year, M.month);
    for (const k of [1, 2]) {
      const m = fromIdx(Mi + k);
      put(`admin-points:renewals1:${m.start}:${m.end}`, w.renewPayload(m));
    }
    for (const k of [1, 2]) {
      const m = fromIdx(Mi - k);
      if (snapshots) put(`admin-points:renewal-audit1:${m.start}:${m.end}`, RE.snapshotOf(w.auditPayload(m), { at: fetchedAt }));
      else put(`admin-points:audit3:${m.start}:${m.end}`, w.auditPayload(m));
    }
  }
  return seed;
}

async function runMonthly(monthly, w, M, opts) {
  const kv = fakeKv(seedKv(w, M, opts));
  const env = { ARREARS_KV: kv, SUPABASE_URL: SB_URL, SUPABASE_SERVICE_ROLE: 'eyJfake.service.role_xyz' };
  const orig = globalThis.fetch;
  const origLog = console.log;
  globalThis.fetch = sbFetch();
  console.log = () => {};
  try {
    const out = await monthly.runMonthlyPoints(env, { month: `${M.year}-${String(M.month).padStart(2, '0')}`, scheduledTime: Date.parse(`${M.end}T16:30:00.000Z`) + 86400000, dry: true });
    return { out, kv, fetchCalls: globalThis.fetch.calls };
  } finally {
    globalThis.fetch = orig;
    console.log = origLog;
  }
}

function demoWorld() {
  return world()
    .renew('w1', '月結路1號', '2027-01-10', { type: '代管', auditor: '派案乙' })
    .renew('w2', '月結路2號', '2027-02-10')
    .renew('w3', '月結路3號', '2027-03-10')
    .renew('w4', '月結路4號', '2027-02-20')
    .renew('w5', '月結路5號', '2027-02-21', { auditor: '駐府丙' })
    .audit('n1', '月結路1號', '待產編 → 已生效', '2026/12/20 10:00:00', { auditor: '駐府丙' })
    .audit('n2', '月結路2號', '人工審核 → 已生效', '2027/01/02 10:00:00')
    .audit('n3', '月結路3號', '待產編 → 已生效', '2027/02/02 10:00:00')
    .audit('n5', '月結路5號', '待產編 → 已生效', '2027/02/03 10:00:00');
}

test('月結 Worker（repo 版）與前端 loadPrev 路徑結果一致；只讀 KV、不打公司系統', async () => {
  const { monthly } = await importMonthly();
  const w = demoWorld();
  for (const M of [R(2026, 12), R(2027, 1), R(2027, 2), R(2027, 3)]) {
    const { out, fetchCalls } = await runMonthly(monthly, w, M);
    assert.ok(fetchCalls.every((u) => u.startsWith(SB_URL)), '只呼叫 Supabase');
    assert.equal(out.state, 'done', `${M.month} 月：${JSON.stringify(out.gaps)}`);
    const fe = frontendMonth(w, M);
    const byName = Object.fromEntries(out.rows.map((r) => [r.name, r.points]));
    for (const p of fe.result.people.filter((x) => x.group === '行政' && x.kind !== '工讀生')) {
      assert.equal(byName[p.name], p.month.total, `${M.month} 月 ${p.name} 前後端一致`);
    }
  }
  const pts = (M) => frontendMonth(w, M).result.people.find((p) => p.name === '派案甲')?.month.total || 0;
  assert.deepEqual([pts(R(2026, 12)), pts(R(2027, 1)), pts(R(2027, 2)), pts(R(2027, 3))], [0, 3, 6, 0], 'w2→1 月；w3（L＝3 月，2 月生效）＋w4（找不到，依 leaseEnd）→2 月；3 月不重複');
  const yi = (M) => frontendMonth(w, M).result.people.find((p) => p.name === '派案乙')?.month.total || 0;
  assert.deepEqual([yi(R(2026, 12)), yi(R(2027, 1))], [1, 0], 'w1（代管、駐府人員改生效）→12 月 1 點');
});

test('月結 Worker：額外快取缺少 → partial（renewEarly 缺口），不靜默重複計點；快照缺時可用 audit3', async () => {
  const { monthly } = await importMonthly();
  const w = demoWorld();
  const feb = R(2027, 2);
  // 快照沒有、改用 audit3 → 仍 done
  const viaAudit3 = await runMonthly(monthly, w, feb, { snapshots: false });
  assert.equal(viaAudit3.out.state, 'done');
  // 12 月審核紀錄缺 → w1? （L=1 月不在 2 月視窗）；w2（L=2 月）在 1 月生效：需 12、1 月 → 缺 12 月時 w2 已在 1 月找到 → 確定
  const dec = R(2026, 12);
  const jan = R(2027, 1);
  const noJan = await runMonthly(monthly, w, feb, { drop: [`admin-points:renewal-audit1:${jan.start}:${jan.end}`] });
  assert.equal(noJan.out.state, 'partial');
  assert.ok(noJan.out.gaps.some((g) => g.source === 'renewEarly' && /暫不計/.test(g.reason)));
  assert.ok(noJan.out.renewEarly.unknown >= 1);
  const febPts = frontendMonth(w, feb, { missingAudit: ['2027-01'] }).result.people.find((p) => p.name === '派案甲')?.month.total || 0;
  const wrote = Object.fromEntries(noJan.out.rows.map((r) => [r.name, r.points]));
  assert.equal(wrote['派案甲'], undefined, 'partial：<250 的人不寫（資料不足）');
  assert.ok(febPts <= 3, '缺資料時只會少算');
  // 未來續約缺 → partial
  const mar = R(2027, 3);
  const noMar = await runMonthly(monthly, w, jan, { drop: [`admin-points:renewals1:${mar.start}:${mar.end}`] });
  assert.equal(noMar.out.state, 'partial');
  assert.ok(noMar.out.gaps.some((g) => g.source === 'renewEarly' && g.reason.includes('2027-03')));
  // 起始月以前：不讀額外 key
  const nov = R(2026, 11);
  const r11 = await runMonthly(monthly, w, nov, { withExtras: false });
  assert.equal(r11.out.state, 'done');
  assert.ok(!r11.kv.ops.some(([op, k]) => op === 'get' && /renewal-audit1/.test(k)));
  assert.ok(dec.start);
});

/* ───────── 每日排程準備（renewal-early-prep） ───────── */

test('每日準備：寫精簡快照（無審核人）、TTL 120 天；歷史月份有完整快照不重抓；序列；429 立即停止、不重試；前面已停止就不發請求', async () => {
  const { prep } = await importMonthly();
  const w = world()
    .audit('c1', '快照路1號', '待產編 → 已生效', '2026/12/10 10:00:00', { auditor: '行政丁' })
    .audit('c2', '快照路2號', '複審中 → 複審通過', '2026/12/11 10:00:00')
    .audit('o1', '', '送審中 → 已生效', '2026/12/12 10:00:00', { type: 'object' });
  const now = Date.parse('2026-12-29T00:00:00.000Z'); // 台北 12/29 08:00（1 月業績月第一天）
  const jan = R(2027, 1);
  const dec = R(2026, 12);
  const auditDec = { ...w.auditPayload(dec), fetchedAt: '2026-12-29T00:00:30.000Z' };
  const auditJan = { ...w.auditPayload(jan), fetchedAt: '2026-12-29T00:00:20.000Z' };
  const calls = [];
  const kv = fakeKv();
  const res = await prep.prepareRenewalEarlyDaily({
    RE,
    kv,
    now,
    fullRefresh: true,
    auditPayloads: [{ range: { start: jan.start, end: jan.end }, payload: auditJan }, { range: { start: dec.start, end: dec.end }, payload: auditDec }],
    priorErrors: [],
    fetchAudit: async (m) => {
      calls.push(['audit', m.key]);
      return { ...w.auditPayload(m), fetchedAt: '2026-12-29T00:01:00.000Z' };
    },
    fetchRenewals: async (m, refresh) => {
      calls.push(['renew', m.key, refresh]);
      return { ok: true, rows: [], fields: RF };
    }
  });
  assert.equal(res.stopped, '');
  assert.deepEqual(calls, [['audit', '2026-11'], ['renew', '2027-02', true], ['renew', '2027-03', true]], '只補 11 月（10 月不需要），未來兩個月續約');
  const snapDec = JSON.parse(kv.map.get(`admin-points:renewal-audit1:${dec.start}:${dec.end}`));
  assert.deepEqual(snapDec.fields, ['type', 'targetId', 'no', 'name', 'status', 'time']);
  assert.equal(snapDec.rows.length, 1, '只含合約進入已生效');
  assert.ok(!JSON.stringify(snapDec).includes('行政丁'), '不含審核人');
  const puts = kv.ops.filter(([op]) => op === 'put');
  assert.ok(puts.every(([, , o]) => o.expirationTtl === 120 * 86400));
  // 第二天：已有完整快照 → 不再抓 11 月
  calls.length = 0;
  await prep.prepareRenewalEarlyDaily({ RE, kv, now: now + 86400000, fullRefresh: false, auditPayloads: [], priorErrors: [], fetchAudit: async (m) => calls.push(['audit', m.key]), fetchRenewals: async (m, r) => (calls.push(['renew', m.key, r]), { ok: true, rows: [], cached: true }) });
  assert.deepEqual(calls, [['renew', '2027-02', false], ['renew', '2027-03', false]]);
  // 429：立即停止
  calls.length = 0;
  const kv2 = fakeKv();
  const r429 = await prep.prepareRenewalEarlyDaily({
    RE,
    kv: kv2,
    now,
    fullRefresh: true,
    auditPayloads: [],
    priorErrors: [],
    fetchAudit: async (m) => {
      calls.push(['audit', m.key]);
      throw new Error('審核時間紀錄讀取失敗（HTTP 429）');
    },
    fetchRenewals: async (m) => calls.push(['renew', m.key])
  });
  assert.deepEqual(calls, [['audit', '2026-11']], '429 後不再發任何請求、不重試');
  assert.match(r429.stopped, /429/);
  assert.equal(r429.errors.length, 1);
  // 前面步驟已有停止錯誤 → 一個請求都不發（仍可寫本次已抓到的快照）
  calls.length = 0;
  const r403 = await prep.prepareRenewalEarlyDaily({
    RE,
    kv: fakeKv(),
    now,
    fullRefresh: true,
    auditPayloads: [{ range: { start: jan.start, end: jan.end }, payload: auditJan }],
    priorErrors: [{ label: '續約 2026-12-29', error: '續約管理查詢失敗（HTTP 403）' }],
    fetchAudit: async (m) => calls.push(['audit', m.key]),
    fetchRenewals: async (m) => calls.push(['renew', m.key])
  });
  assert.deepEqual(calls, []);
  assert.match(r403.stopped, /前面步驟已停止/);
  assert.ok(r403.steps.some((s) => s.snapshot === '2027-01' && s.rows === 0));
});

test('29 日月結上一月時資料齊全：每日準備後的 KV 足以讓月結 done', async () => {
  const { monthly, prep } = await importMonthly();
  const w = demoWorld();
  // 模擬 1 月業績月之前各月每日排程都跑過（今天才上線：10、11 月沒有快照）；1/29 08:00 完整更新後 08:30 月結 1 月
  const kv = fakeKv();
  const feb = R(2027, 1);
  const seed = seedKv(w, feb, { withExtras: false });
  for (const [k, v] of Object.entries(seed)) kv.map.set(k, v);
  const days = ['2026-12-10', '2027-01-10', '2027-01-29'];
  for (const d of days) {
    const now = Date.parse(`${d}T00:00:00.000Z`);
    const C = RE.perfIdxOfDate(d);
    const cur = fromIdx(C);
    const prev = fromIdx(C - 1);
    const fetchedAt = new Date(now).toISOString();
    const audits = [cur, prev].map((m) => ({ range: { start: m.start, end: m.end }, payload: { ...w.auditPayload(m), fetchedAt } }));
    // 08:00 完整更新：本月、上月續約由既有迴圈 refresh；這裡同時寫入（模擬）
    for (const m of [cur, prev]) kv.map.set(`admin-points:renewals1:${m.start}:${m.end}`, JSON.stringify({ ...w.renewPayload(m), fetchedAt }));
    await prep.prepareRenewalEarlyDaily({
      RE,
      kv,
      now,
      fullRefresh: true,
      auditPayloads: audits,
      priorErrors: [],
      fetchAudit: async (m) => ({ ...w.auditPayload(m), fetchedAt }),
      fetchRenewals: async (m) => {
        const p = { ...w.renewPayload(m), fetchedAt };
        kv.map.set(`admin-points:renewals1:${m.start}:${m.end}`, JSON.stringify(p));
        return p;
      }
    });
  }
  const env = { ARREARS_KV: kv, SUPABASE_URL: SB_URL, SUPABASE_SERVICE_ROLE: 'eyJfake.service.role_xyz' };
  const orig = globalThis.fetch;
  const origLog = console.log;
  globalThis.fetch = sbFetch();
  console.log = () => {};
  let out;
  try {
    out = await monthly.runMonthlyPoints(env, { month: '2027-01', scheduledTime: Date.parse('2027-01-29T00:30:00.000Z'), dry: true });
  } finally {
    globalThis.fetch = orig;
    console.log = origLog;
  }
  assert.equal(out.state, 'done', JSON.stringify(out.gaps));
  const fe = frontendMonth(w, feb);
  const byName = Object.fromEntries(out.rows.map((r) => [r.name, r.points]));
  for (const p of fe.result.people.filter((x) => x.group === '行政')) assert.equal(byName[p.name], p.month.total);
});

/* ───────── 正式 bundle（worker/index.mjs） ───────── */

const between = (src, begin, end) => {
  const a = src.indexOf(begin);
  const b = src.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `找不到區塊 ${begin}`);
  return src.slice(a, b + end.length);
};
const norm = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

test('bundle：新共用函式以獨立區塊加入、與 repo 逐字相同；語法正確；保留 redirect: "manual"；repo 月結檔仍為 redirect: "error"', { skip: !fs.existsSync(BUNDLE) && 'bundle 不在此環境' }, () => {
  const bundle = fs.readFileSync(BUNDLE, 'utf8');
  const core = fs.readFileSync(path.join(ROOT, 'js/admin-points-core.js'), 'utf8');
  const prepSrc = fs.readFileSync(PREP_SRC, 'utf8');
  const B1 = '/* ==== T259-RENEWAL-EARLY BEGIN';
  const E1 = '/* ==== T259-RENEWAL-EARLY END ==== */';
  assert.equal(norm(between(bundle, B1, E1)), norm(between(core, B1, E1)), 'RenewalEarly 區塊相同');
  const B2 = '/* ==== T259-RENEWAL-PREP BEGIN';
  const E2 = '/* ==== T259-RENEWAL-PREP END ==== */';
  assert.equal(norm(between(bundle, B2, E2)), norm(between(prepSrc, B2, E2)), 'prepareRenewalEarlyDaily 區塊相同');
  // 未整份覆蓋 core：bundle 內舊 core 仍在、仍不含 RenewalEarly
  const oldCore = bundle.slice(bundle.indexOf('// shared/admin-points-core.js'), bundle.indexOf('// shared/skyfun-guard.js'));
  assert.ok(oldCore.length > 1000 && !oldCore.includes('RenewalEarly'));
  // 月結：只讀 KV＋同函式
  const monthlyPart = bundle.slice(bundle.indexOf('// shared/admin-points-monthly.js'), bundle.indexOf('// src/index.js'));
  assert.match(monthlyPart, /redirect: "manual"/);
  assert.ok(!/redirect: "error"/.test(monthlyPart), 'worker 不退回 error');
  assert.match(monthlyPart, /const early = await readRenewalEarly\(env, range, caches\.renew\);/);
  assert.match(monthlyPart, /renew: renewEarly\.renew,/);
  assert.ok(!/skyfunFetch\(|fetchAdminPoints\w*\(/.test(monthlyPart), '月結不呼叫公司系統');
  assert.match(fs.readFileSync(MONTHLY_SRC, 'utf8'), /redirect: "error"/);
  // 每日排程
  const daily = bundle.slice(bundle.indexOf('async function refreshAdminPointsDaily'), bundle.indexOf('__name(refreshAdminPointsDaily'));
  assert.match(daily, /prepareRenewalEarlyDaily\(\{/);
  assert.match(daily, /priorErrors: errors/);
  assert.match(daily, /fetchAdminPointsAuditLog\(env, \{ start: m\.start, end: m\.end, refresh: false \}, jar\)/);
  const chk = spawnSync(process.execPath, ['--check', BUNDLE], { encoding: 'utf8' });
  assert.equal(chk.status, 0, chk.stderr);
});

test('bundle：月結的 readRenewalEarly／renewForMonthly 與 repo 版結果相同', { skip: !fs.existsSync(BUNDLE) && 'bundle 不在此環境' }, async () => {
  const bundle = fs.readFileSync(BUNDLE, 'utf8');
  const reBlock = between(bundle, '/* ==== T259-RENEWAL-EARLY BEGIN', '/* ==== T259-RENEWAL-EARLY END ==== */');
  const fnBlock = bundle.slice(bundle.indexOf('// ---- T-259 續約提前認列（只讀 KV'), bundle.indexOf('function monthEndMs(range) {'));
  const { monthly } = await importMonthly();
  // eslint-disable-next-line no-new-func
  const make = new Function('kvOf', 'readAdminPointsCache', 'cacheKeys', 'monthEndMs', '__name', `${reBlock}\n${fnBlock}\nreturn { readRenewalEarly, renewForMonthly };`);
  const B = make(
    (env) => env.ARREARS_KV,
    async (kv, key) => {
      const raw = await kv.get(key);
      if (raw == null) return { missing: true, reason: '沒有快取', key };
      return { ...JSON.parse(raw), cached: true };
    },
    monthly.cacheKeys,
    (range) => Date.parse(`${range.end}T16:00:00.000Z`),
    () => {}
  );
  const w = demoWorld();
  for (const M of [R(2026, 12), R(2027, 1), R(2027, 2), R(2027, 3)]) {
    for (const opts of [{}, { snapshots: false }, { drop: [`admin-points:renewal-audit1:${fromIdx(idx(M.year, M.month) - 1).start}:${fromIdx(idx(M.year, M.month) - 1).end}`] }]) {
      const seed = seedKv(w, M, opts);
      const env = { ARREARS_KV: fakeKv(seed) };
      const caches = { renew: JSON.parse(seed[`admin-points:renewals1:${M.start}:${M.end}`]), audit: JSON.parse(seed[`admin-points:audit3:${M.start}:${M.end}`]) };
      const a = await monthly.readRenewalEarly(env, M, caches.renew);
      const b = await B.readRenewalEarly({ ARREARS_KV: fakeKv(seed) }, M, caches.renew);
      assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(a)));
      assert.deepEqual(JSON.parse(JSON.stringify(B.renewForMonthly(M, caches, b))), JSON.parse(JSON.stringify(monthly.renewForMonthly(M, caches, a))));
    }
  }
});
