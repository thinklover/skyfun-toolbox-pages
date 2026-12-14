/**
 * 誠實險分段讀取（2026-12-14 Too many subrequests 修正）。
 * - js/biz-coverage-merge.js：合併投保名單兩段、組 production。
 * - functions/_coverage-sheet-core.js：part=1＋part=2 依序合併＝不拆；每段子請求數。
 * 執行：node --test test/*.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import Merge from '../js/biz-coverage-merge.js';
import { SHEETS, sheetsForPart, loadAllSheets, clearSheetCache } from '../functions/_coverage-sheet-core.js';

test('mergeInsuredParts：part1 在前、第一個出現者保留，錯誤用「、」串接', () => {
  const p1 = { ok: true, part: 1, insured: [{ name: '陳志明', office: '北一處' }, { name: '林淑芬', office: '北二處' }], sheetError: '北三處名單讀不到' };
  const p2 = { ok: true, part: 2, insured: [{ name: '林淑芬', office: '中一處' }, { name: '王建宏', office: '高一處' }], sheetError: '南區（葉建志）名單讀不到' };
  const out = Merge.mergeInsuredParts([p1, p2]);
  assert.deepEqual(out.insured, [
    { name: '陳志明', office: '北一處' },
    { name: '林淑芬', office: '北二處' },
    { name: '王建宏', office: '高一處' }
  ]);
  assert.equal(out.sheetError, '北三處名單讀不到、南區（葉建志）名單讀不到');
  assert.equal(out.anyOk, true);
});

test('mergeInsuredParts：一段失敗仍保留另一段；兩段都失敗 anyOk=false；舊版 Pages 回兩次全量也不重複', () => {
  const ok = { ok: true, insured: [{ name: '陳志明', office: '北一處' }], sheetError: '' };
  const bad = { failed: true, sheetError: '投保名單（第 2 段）讀不到' };
  const one = Merge.mergeInsuredParts([ok, bad]);
  assert.equal(one.insured.length, 1);
  assert.equal(one.sheetError, '投保名單（第 2 段）讀不到');
  const none = Merge.mergeInsuredParts([{ failed: true, sheetError: 'a' }, { failed: true, sheetError: 'b' }]);
  assert.equal(none.anyOk, false);
  assert.equal(none.sheetError, 'a、b');
  const legacy = { ok: true, insured: [{ name: '陳志明', office: '北一處' }], sheetError: '北三處名單讀不到' };
  const twice = Merge.mergeInsuredParts([legacy, legacy]);
  assert.equal(twice.insured.length, 1);
  assert.equal(twice.sheetError, '北三處名單讀不到');
});

/** 參考實作：照舊版 loadCoverageProduction 的 take／seen 規則逐列處理 */
function referenceProduction(months, monthScan, totalScan, opts = {}) {
  const counts = new Map();
  const seen = new Set();
  for (const r of monthScan) {
    if (!r.key || seen.has(r.key)) continue;
    seen.add(r.key);
    if (!r.name) continue;
    if (r.slot < 0) continue;
    const bag = counts.get(r.name) || [0, 0];
    bag[r.slot] += 1;
    counts.set(r.name, bag);
  }
  const totals = new Map();
  const seenEscrow = new Set();
  const unitSeen = new Set();
  for (const r of totalScan) {
    if (!r.key || seenEscrow.has(r.key)) continue;
    seenEscrow.add(r.key);
    if (!r.name) continue;
    if (unitSeen.has(r.unitKey)) continue;
    unitSeen.add(r.unitKey);
    totals.set(r.name, (totals.get(r.name) || 0) + 1);
  }
  const names = new Set([...counts.keys(), ...totals.keys()]);
  return {
    months,
    counts: [...names].map((name) => ({ name, months: counts.get(name) || [0, 0], total: totals.get(name) || 0 })),
    partial: !!opts.monthPartial,
    error: opts.monthPartial ? '產件筆數太多，這次沒有全部撈完' : '',
    cumulativeError: opts.totalError || (opts.totalPartial ? '代管產件沒有全部撈完' : '')
  };
}

test('buildProduction：分段 rows／units 依序合併，與逐列參考實作相同（含跨段重複鍵、先無效後有效同鍵）', () => {
  const months = [{ key: '2026-10', label: '10月' }, { key: '2026-11', label: '11月' }];
  const monthScan = [
    { name: '陳志明', slot: 0, key: 'a' },
    { name: '', slot: -1, key: 'b' },
    { name: '林淑芬', slot: 1, key: 'c' },
    { name: '林淑芬', slot: 1, key: 'a' }, // 跨段重複：第一個（陳志明）保留
    { name: '王建宏', slot: 1, key: 'b' }, // 先出現的是無效姓名 → 不算
    { name: '王建宏', slot: -1, key: 'd' }
  ];
  const totalScan = [
    { name: '陳志明', unitKey: '陳志明|pair|台北市1號', key: 'x1' },
    { name: '陳志明', unitKey: '陳志明|pair|台北市1號', key: 'x2' }, // 同地址包租／轉租算一件
    { name: '', unitKey: '', key: 'x3' },
    { name: '張家豪', unitKey: '張家豪|dai|x3', key: 'x3' }, // 鍵已被無效列佔用
    { name: '張家豪', unitKey: '張家豪|dai|x4', key: 'x4' }
  ];
  const monthRows = monthScan.map((r) => [r.name, r.slot, r.key]);
  const totalUnits = totalScan.map((r) => [r.name, r.unitKey, r.key]);
  // 切成多段再串回（前端照段落順序 push）
  const got = Merge.buildProduction({
    months,
    monthRows: [...monthRows.slice(0, 2), ...monthRows.slice(2)],
    totalUnits: [...totalUnits.slice(0, 3), ...totalUnits.slice(3)]
  });
  assert.deepEqual(got, referenceProduction(months, monthScan, totalScan));
  assert.deepEqual(got.counts, [
    { name: '陳志明', months: [1, 0], total: 1 },
    { name: '林淑芬', months: [0, 1], total: 0 },
    { name: '張家豪', months: [0, 0], total: 1 }
  ]);
});

test('buildProduction：當月錯誤＝整個產件不列；當月 partial／代管 partial／代管錯誤訊息與舊版相同', () => {
  const months = [{ key: '2026-10' }, { key: '2026-11' }];
  assert.deepEqual(Merge.buildProduction({ months, monthError: '媒合產件讀不到（HTTP 429）', monthRows: [['陳志明', 0, 'a']] }), {
    months, counts: [], partial: true, error: '媒合產件讀不到（HTTP 429）'
  });
  const p = Merge.buildProduction({ months, monthRows: [['陳志明', 0, 'a']], monthPartial: true, totalPartial: true });
  assert.equal(p.partial, true);
  assert.equal(p.error, '產件筆數太多，這次沒有全部撈完');
  assert.equal(p.cumulativeError, '代管產件沒有全部撈完');
  const e = Merge.buildProduction({ months, totalUnits: [['陳志明', '陳志明|dai|1', '1']], totalError: '代管讀不到' });
  assert.equal(e.cumulativeError, '代管讀不到');
  assert.deepEqual(e.counts, [{ name: '陳志明', months: [0, 0], total: 1 }]);
});

test('isSubrequestMessage：辨識 Cloudflare Too many subrequests', () => {
  assert.equal(Merge.isSubrequestMessage('Too many subrequests by single Worker invocation. To configure this limit, refer to …'), true);
  assert.equal(Merge.isSubrequestMessage('已達本輪請求上限'), false);
  assert.equal(Merge.isSubrequestMessage(''), false);
  assert.match(Merge.SUBREQUEST_MESSAGE, /分段讀取/);
});

/* ---------- Pages Function 核心 ---------- */
function csvFor(gid) {
  // 每個分頁有自己的名字，也有跨分頁重複的名字（測第一個出現者保留）
  const n = Number(String(gid).slice(-2)) || 7;
  const own = ['甲', '乙', '丙'].map((c, i) => `業務,${'陳林黃張李王吳劉蔡楊'[n % 10]}${c}${'一二三'[i]},M,,0912`);
  return ['職稱,姓名,尺寸,全名,電話', ...own, '業務,共同人,M,,0912', '業務,邱奕棋,L,,不買'].join('\n');
}

function makeFakeFetch({ failGids = [], counter } = {}) {
  return async (url) => {
    const gid = new URL(url).searchParams.get('gid');
    counter.sub += 2; // docs.google.com 匯出 307 轉址：約 2 個子請求
    // 故意讓回應順序與 SHEETS 順序不同
    await new Promise((r) => setTimeout(r, (Number(gid) % 7) * 2));
    if (failGids.includes(gid)) return new Response('<html>err</html>', { status: 200 });
    return new Response(csvFor(gid), { status: 200 });
  };
}

test('sheetsForPart：22 個分頁拆成 11／11，前後順序＝SHEETS', () => {
  assert.equal(SHEETS.length, 22);
  assert.equal(sheetsForPart('1').length, 11);
  assert.equal(sheetsForPart('2').length, 11);
  assert.deepEqual([...sheetsForPart('1'), ...sheetsForPart('2')], SHEETS);
  assert.equal(sheetsForPart(''), SHEETS);
  assert.equal(sheetsForPart('2').at(-1)[1], '南區（葉建志）');
});

test('Pages：part1＋part2 依序合併＝不拆；每段子請求 ≤ 23（含 token 檢查 1）', async () => {
  for (const failGids of [[], ['69191169'], ['466904075', '953985007']]) {
    clearSheetCache();
    const c0 = { sub: 0 };
    const all = await loadAllSheets('', makeFakeFetch({ failGids, counter: c0 }));
    assert.equal(all.part, undefined, '不帶 part 不回 part 欄位');
    const c1 = { sub: 0 };
    const p1 = await loadAllSheets('1', makeFakeFetch({ failGids, counter: c1 }));
    const c2 = { sub: 0 };
    const p2 = await loadAllSheets('2', makeFakeFetch({ failGids, counter: c2 }));
    assert.equal(p1.part, 1);
    assert.equal(p2.part, 2);
    const merged = Merge.mergeInsuredParts([p1, p2]);
    assert.deepEqual(merged.insured, all.insured, `fail=${failGids}`);
    assert.equal(merged.sheetError, all.sheetError);
    assert.ok(c1.sub + 1 <= 23 && c2.sub + 1 <= 23, `part 子請求 ${c1.sub + 1}／${c2.sub + 1}`);
    assert.ok(c0.sub + 1 > 44, '不拆時約 45 個子請求，貼近上限');
    assert.ok(!all.insured.some((r) => r.name === '邱奕棋'), '電話欄寫不買的不算投保');
    assert.equal(all.insured.filter((r) => r.name === '共同人').length, 1);
    assert.equal(all.insured.find((r) => r.name === '共同人').office, '區協理');
  }
});

test('Pages：記憶體快取分 part，不會拿 part1 的結果回 part2', async () => {
  clearSheetCache();
  const counter = { sub: 0 };
  const f = makeFakeFetch({ counter });
  const p1 = await loadAllSheets('1', f);
  const p2 = await loadAllSheets('2', f);
  assert.notDeepEqual(p1.insured, p2.insured);
  const before = counter.sub;
  assert.equal(await loadAllSheets('1', f), p1);
  assert.equal(await loadAllSheets('2', f), p2);
  assert.equal(counter.sub, before, '第二次讀走快取');
});
