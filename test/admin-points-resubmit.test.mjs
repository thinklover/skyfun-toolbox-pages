/**
 * 物件／房客「停用後重新送審不再計點」規則（2026-12）。
 * 合約（預審／複審停用清鍵、prod_re、同租期停用 +1）行為不變。
 * 執行：node --test test/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import Core from '../js/admin-points-core.js';

const RANGE = Core.perfMonthRange(2026, 12); // 2026-11-29～2026-12-28
let seq = 0;
/** 合成審核紀錄；day 為 12 月幾號 */
function R(day, type, targetId, status, auditor, extra = {}) {
  seq += 1;
  const date = `2026-12-${String(day).padStart(2, '0')}`;
  return { id: seq, time: `${date.replace(/-/g, '/')} 10:${String(seq % 60).padStart(2, '0')}:00`, date, type, targetId, no: '', name: '', status, auditor, ...extra };
}
function run(rows, opts = {}) {
  return Core.compute(rows, { start: RANGE.start, end: RANGE.end, staff: [], manual: [], ...opts });
}
const counts = (res, name) => res.people.find((p) => p.name === name)?.month.counts || {};
const total = (res, name) => res.people.find((p) => p.name === name)?.month.total || 0;

test('classify：物件／房客 停用 → 已生效 不計點；人工審核 → 已生效 仍計點', () => {
  for (const type of ['object', 'tenant']) {
    for (const st of ['停用 → 已生效', '已停用 → 已生效', '系統停用 → 已生效']) {
      assert.deepEqual(Core.classify({ type, status: st }), { item: null }, `${type} ${st}`);
    }
  }
  assert.deepEqual(Core.classify({ type: 'object', status: '人工審核 → 已生效' }), { item: 'obj', group: 'obj_re' });
  assert.deepEqual(Core.classify({ type: 'tenant', status: '人工審核 → 已生效' }), { item: 'tenant', group: 'tenant_re' });
  assert.deepEqual(Core.classify({ type: 'object', status: '送審中 → 已生效' }), { item: 'obj', group: 'obj' });
  assert.deepEqual(Core.classify({ type: 'tenant', status: '未財調 → 已生效' }), { item: 'tenant', group: 'tenant' });
  // 合約 停用 → 已生效 仍給產編點（prod_re）
  assert.deepEqual(Core.classify({ type: 'contract', no: 'L2M10400012345', status: '停用 → 已生效' }), { item: 'p4', group: 'prod_re' });
  assert.deepEqual(Core.classify({ type: 'contract', no: 'L2M30500012345', status: '已停用 → 已生效' }), { item: 'p5', group: 'prod_re' });
});

test('a) 物件 人工審核→已生效 兩次（同 targetId）只計 1 點', () => {
  const res = run([R(1, 'object', 'o1', '人工審核 → 已生效', '甲'), R(2, 'object', 'o1', '人工審核 → 已生效', '甲')]);
  assert.equal(counts(res, '甲').obj, 1);
  assert.equal(total(res, '甲'), 1);
  assert.equal(res.duplicates.length, 1);
});

test('b) 物件 送審中→已生效 → 停用 → 停用→已生效：停用後不計、不清鍵', () => {
  const res = run([
    R(1, 'object', 'o2', '送審中 → 已生效', '甲'),
    R(2, 'object', 'o2', '已生效 → 停用', '甲'),
    R(3, 'object', 'o2', '停用 → 已生效', '乙'),
    R(4, 'object', 'o2', '送審中 → 已生效', '乙'), // 停用不清鍵 → 仍為重複
    R(5, 'object', 'o2', '已生效 → 系統停用', '甲'),
    R(6, 'object', 'o2', '系統停用 → 已生效', '乙')
  ]);
  assert.equal(counts(res, '甲').obj, 1);
  assert.equal(counts(res, '乙').obj || 0, 0);
  assert.equal(total(res, '乙'), 0);
  // 人工審核 → 已生效 經過停用也不會再多算
  const res2 = run([
    R(1, 'object', 'o3', '人工審核 → 已生效', '甲'),
    R(2, 'object', 'o3', '已生效 → 停用', '甲'),
    R(3, 'object', 'o3', '人工審核 → 已生效', '甲')
  ]);
  assert.equal(counts(res2, '甲').obj, 1);
});

test('c) 房客 已退件後再人工審核→已生效 只計 1；已生效→已駁回 後再放行也只計 1', () => {
  const r1 = run([R(1, 'tenant', 't1', '人工審核 → 已退件', '甲'), R(2, 'tenant', 't1', '人工審核 → 已生效', '甲')]);
  assert.equal(counts(r1, '甲').tenant, 1);
  assert.equal(total(r1, '甲'), 1);
  const r2 = run([
    R(1, 'tenant', 't2', '人工審核 → 已生效', '甲'),
    R(2, 'tenant', 't2', '已生效 → 已駁回', '甲'),
    R(3, 'tenant', 't2', '人工審核 → 已生效', '甲')
  ]);
  assert.equal(counts(r2, '甲').tenant, 1);
  // 房客 停用 → 已生效 不計
  const r3 = run([R(1, 'tenant', 't3', '停用 → 已生效', '甲')]);
  assert.equal(counts(r3, '甲').tenant || 0, 0);
});

test('d) 合約行為不變：預審停用清鍵可再計、prod_re 不去重、同租期停用 +1', () => {
  const pre = run([
    R(1, 'contract', 'c1', '預審中 → 預審通過', '甲'),
    R(2, 'contract', 'c1', '預審通過 → 停用', '甲'),
    R(3, 'contract', 'c1', '預審中 → 預審通過', '甲'),
    R(4, 'contract', 'c1', '預審中 → 預審通過', '甲') // 沒有中間停用 → 重複
  ]);
  assert.equal(counts(pre, '甲').pre, 2);
  const rej = run([
    R(1, 'contract', 'c2', '複審中 → 複審通過', '甲'),
    R(2, 'contract', 'c2', '複審通過 → 已駁回', '甲'),
    R(3, 'contract', 'c2', '複審中 → 複審通過', '甲')
  ]);
  assert.equal(counts(rej, '甲').rev, 2);
  const prodRe = run([
    R(1, 'contract', 'c3', '停用 → 已生效', '甲', { no: 'L2M10400012345' }),
    R(2, 'contract', 'c3', '停用 → 已生效', '甲', { no: 'L2M10400012345' }),
    R(3, 'contract', 'c4', '系統停用 → 已生效', '甲', { no: 'L2M30500012345' })
  ]);
  assert.equal(counts(prodRe, '甲').p4, 2);
  assert.equal(counts(prodRe, '甲').p5, 1);
  const dis = run([], {
    disableCredits: [{ id: 'd1', time: '2026/12/05 10:00:00', date: '2026-12-05', auditor: '甲', kind: 'disable', item: 'p4', no: 'L2M104' }]
  });
  assert.equal(counts(dis, '甲').p4, 1);
  assert.equal(total(dis, '甲'), 1);
});

test('e) 不同案件各自計點、不同人不互相影響', () => {
  const res = run([
    R(1, 'object', 'o10', '人工審核 → 已生效', '甲'),
    R(1, 'object', 'o11', '人工審核 → 已生效', '甲'),
    R(2, 'object', 'o12', '人工審核 → 已生效', '乙'),
    R(2, 'tenant', 't10', '人工審核 → 已生效', '乙'),
    R(3, 'tenant', 't11', '財調中 → 已生效', '甲'),
    R(4, 'object', 'o12', '已生效 → 停用', '甲'),
    R(5, 'object', 'o12', '人工審核 → 已生效', '甲') // 同案件已計過（乙），停用不清鍵 → 不計
  ]);
  assert.equal(counts(res, '甲').obj, 2);
  assert.equal(counts(res, '甲').tenant, 1);
  assert.equal(counts(res, '乙').obj, 1);
  assert.equal(counts(res, '乙').tenant, 1);
});

test('f) 物件 送審中→已生效 後又 人工審核→已生效（同案件）合計只計 1；反序也只計 1', () => {
  const res = run([R(1, 'object', 'o30', '送審中 → 已生效', '甲'), R(2, 'object', 'o30', '人工審核 → 已生效', '乙')]);
  assert.equal(counts(res, '甲').obj, 1);
  assert.equal(counts(res, '乙').obj || 0, 0);
  assert.equal(total(res, '甲') + total(res, '乙'), 1);
  assert.equal(res.duplicates.length, 1);
  assert.equal(res.duplicates[0].status, '人工審核 → 已生效');
  assert.equal(res.duplicates[0].item, 'obj');
  const rev = run([R(1, 'object', 'o31', '人工審核 → 已生效', '甲'), R(2, 'object', 'o31', '送審中 → 已生效', '甲')]);
  assert.equal(counts(rev, '甲').obj, 1);
  assert.equal(total(rev, '甲'), 1);
  assert.equal(rev.duplicates.length, 1);
  assert.equal(rev.duplicates[0].status, '送審中 → 已生效');
});

test('g) 房客 財調中→已生效 後又 人工審核→已生效（同案件）合計只計 1；反序也只計 1', () => {
  const res = run([R(1, 'tenant', 't30', '財調中 → 已生效', '甲'), R(2, 'tenant', 't30', '人工審核 → 已生效', '甲')]);
  assert.equal(counts(res, '甲').tenant, 1);
  assert.equal(total(res, '甲'), 1);
  assert.equal(res.duplicates.length, 1);
  const rev = run([R(1, 'tenant', 't31', '人工審核 → 已生效', '甲'), R(2, 'tenant', 't31', '未財調 → 已生效', '乙')]);
  assert.equal(counts(rev, '甲').tenant, 1);
  assert.equal(counts(rev, '乙').tenant || 0, 0);
  assert.equal(rev.duplicates.length, 1);
  // 中間停用／駁回也不清鍵
  const mid = run([
    R(1, 'tenant', 't32', '已退件 → 已生效', '甲'),
    R(2, 'tenant', 't32', '已生效 → 已駁回', '甲'),
    R(3, 'tenant', 't32', '人工審核 → 已生效', '甲')
  ]);
  assert.equal(counts(mid, '甲').tenant, 1);
});

test('h) 物件與房客不互相影響；不同案件各自計；合約 prod／prod_re 不受影響', () => {
  const res = run([
    R(1, 'object', 'x1', '送審中 → 已生效', '甲'),
    R(1, 'tenant', 'x1', '人工審核 → 已生效', '甲'), // 同 targetId 但不同 type
    R(2, 'object', 'x2', '人工審核 → 已生效', '甲'),
    R(2, 'tenant', 'x3', '財調中 → 已生效', '甲'),
    R(3, 'contract', 'c9', '待產編 → 已生效', '甲', { no: 'L2M10400099999' }),
    R(4, 'contract', 'c9', '停用 → 已生效', '甲', { no: 'L2M10400099999' })
  ]);
  assert.equal(counts(res, '甲').obj, 2);
  assert.equal(counts(res, '甲').tenant, 2);
  assert.equal(counts(res, '甲').p4, 2);
  assert.equal(res.duplicates.length, 0);
});

test('業績月外的紀錄不影響；不同業績月各自計 1 次', () => {
  const rows = [
    { id: 1, time: '2026/11/20 10:00:00', date: '2026-11-20', type: 'object', targetId: 'o20', status: '人工審核 → 已生效', auditor: '甲' },
    R(3, 'object', 'o20', '人工審核 → 已生效', '甲')
  ];
  assert.equal(counts(run(rows), '甲').obj, 1);
});
