/**
 * 行政績效中心 → 點數月累計：月／週切換（2026-12-21 為倢：「點數表也可以用週顯示，預設是月」）。
 * 執行：node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Core from '../js/admin-points-core.js';
import { makeFixture, NAMES } from './fixtures/admin-points-monthly-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(path.join(ROOT, 'js/admin-points.js'), 'utf8');
const CSS = readFileSync(path.join(ROOT, 'css/admin-points.css'), 'utf8');
const INDEX = readFileSync(path.join(ROOT, 'index.html'), 'utf8');

const DEC = Core.perfMonthRange(2026, 12); // 2026-11-29～2026-12-28
const SEP = Core.perfMonthRange(2026, 9); // 表單校正月份 2026-08-29～2026-09-28
const NOV = Core.perfMonthRange(2026, 11); // 2026-10-29～2026-11-28（已過去，畫面測試時每週都已開始）

function monthResult(range) {
  const fx = makeFixture(range);
  const { result } = Core.computeMonthFromPayloads({ range, audit: fx.audit, expenses: fx.expenses, term: fx.term, renew: fx.renew, dis: fx.dis, sb: fx.sb });
  return { result, sb: Core.stripExcluded(fx.sb) };
}

const dayOfWeek = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay();
const nextDay = (iso) => {
  const t = new Date(iso + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
};

/* ---------- 週別切分 ---------- */

test('perfWeeks：週一～週日、頭尾截在業績月內、首尾相接覆蓋整個業績月', () => {
  for (const range of [DEC, SEP, Core.perfMonthRange(2027, 1)]) {
    const weeks = Core.perfWeeks(range);
    assert.equal(weeks.length, Core.weeksOf(range).length);
    assert.equal(weeks[0].start, range.start);
    assert.equal(weeks[weeks.length - 1].end, range.end);
    weeks.forEach((w, i) => {
      assert.ok(w.start <= w.end);
      assert.ok(w.start >= range.start && w.end <= range.end);
      if (i > 0) {
        assert.equal(dayOfWeek(w.start), 1, `${w.start} 應為週一`);
        assert.equal(w.start, nextDay(weeks[i - 1].end), '週與週之間不可有空隙或重疊');
      }
      if (i < weeks.length - 1) assert.equal(dayOfWeek(w.end), 0, `${w.end} 應為週日`);
      const full = Core.weeksOf(range)[i];
      assert.ok(w.start >= full.start && w.end <= full.end, '截短後仍落在 weeksOf 同一週內');
    });
  }
  // 2026-12 業績月 11/29（日）起：第一週只有 11/29 一天，最後一週只有 12/28（一）
  const dec = Core.perfWeeks(DEC);
  assert.deepEqual(dec[0], { start: '2026-11-29', end: '2026-11-29', current: false });
  assert.deepEqual(dec[1], { start: '2026-11-30', end: '2026-12-06', current: false });
  assert.deepEqual(dec[dec.length - 1], { start: '2026-12-28', end: '2026-12-28', current: false });
});

test('perfWeeks(range, today)：只列已開始的週、標記本週；業績月未開始時至少給第一週', () => {
  const w = Core.perfWeeks(DEC, '2026-12-21');
  assert.equal(w[w.length - 1].start, '2026-12-21');
  assert.equal(w[w.length - 1].end, '2026-12-27');
  assert.equal(w[w.length - 1].current, true);
  assert.equal(w.filter((x) => x.current).length, 1);
  assert.ok(w.every((x) => x.start <= '2026-12-21'));
  const mid = Core.perfWeeks(DEC, '2026-12-17');
  assert.deepEqual(
    mid.map((x) => `${x.start}~${x.end}${x.current ? '*' : ''}`),
    ['2026-11-29~2026-11-29', '2026-11-30~2026-12-06', '2026-12-07~2026-12-13', '2026-12-14~2026-12-20*']
  );
  const before = Core.perfWeeks(DEC, '2026-11-01');
  assert.equal(before.length, 1);
  assert.equal(before[0].start, DEC.start);
  const after = Core.perfWeeks(DEC, '2027-03-01');
  assert.equal(after.length, Core.weeksOf(DEC).length);
  assert.ok(after.every((x) => !x.current));
});

/* ---------- 週加總 ---------- */

function manualSum(p, from, to) {
  const out = { auto: 0, manual: 0, total: 0, counts: {}, manualCounts: {}, manualPoints: {} };
  for (const [d, t] of p.days) {
    if (d < from || d > to) continue;
    assert.equal(t.qa, 0, 'T-252：每日 tally 不再累加行政QA');
    for (const k of ['auto', 'manual', 'total']) out[k] += t[k];
    for (const f of ['counts', 'manualCounts', 'manualPoints']) for (const [k, v] of Object.entries(t[f])) out[f][k] = (out[f][k] || 0) + v;
  }
  return out;
}

test('sumTally：各項件數、意見、人工與 total 等於該週每日加總；各週加總＝整月每日加總＝月累積（無表單校正）', () => {
  const { result } = monthResult(DEC);
  assert.equal(result.sheet, '');
  const weeks = Core.perfWeeks(DEC);
  let checked = 0;
  for (const p of result.people) {
    let weekSum = 0;
    const monthCounts = {};
    for (const w of weeks) {
      const t = Core.sumTally(p.days, w.start, w.end);
      const ref = manualSum(p, w.start, w.end);
      for (const k of ['auto', 'manual', 'total']) assert.equal(t[k], ref[k], `${p.name} ${w.start} ${k}`);
      assert.equal(t.qa, 0, 'T-252：週 tally 不含行政QA');
      for (const f of ['counts', 'manualCounts', 'manualPoints'])
        for (const [k, v] of Object.entries(ref[f])) assert.equal(t[f][k] || 0, v, `${p.name} ${w.start} ${f}.${k}`);
      assert.equal(t.adjust, 0, '週不分配表單校正');
      assert.equal(t.total, t.auto + t.manual);
      weekSum += t.total;
      for (const [k, v] of Object.entries(t.counts)) monthCounts[k] = (monthCounts[k] || 0) + v;
    }
    const daySum = [...p.days.values()].reduce((s, t) => s + t.total, 0);
    assert.equal(weekSum, daySum, p.name);
    assert.equal(weekSum, p.month.total, `${p.name}：無表單校正時各週合計＝月累積`);
    for (const [k, v] of Object.entries(p.month.counts)) assert.equal(monthCounts[k] || 0, v, `${p.name} counts.${k}`);
    checked += p.month.total > 0 ? 1 : 0;
  }
  assert.ok(checked >= 3, '至少要有幾位有點數的人');
});

test('sumTally：表單校正月份，各週加總＝系統爬取（月累積－表單校正），不動 compute 結果', () => {
  const { result } = monthResult(SEP);
  assert.ok(result.sheet, 'SEP 應有表單校正');
  const snapshot = JSON.stringify(result.people.map((p) => [p.name, p.month, [...p.days]]));
  const weeks = Core.perfWeeks(SEP);
  const adjusted = result.people.filter((p) => p.month.adjust);
  assert.ok(adjusted.length > 0);
  for (const p of result.people) {
    const weekSum = weeks.reduce((s, w) => s + Core.sumTally(p.days, w.start, w.end).total, 0);
    assert.equal(weekSum, p.month.total - (p.month.adjust || 0), p.name);
  }
  Core.weekRanking(result.people, weeks[1].start, weeks[1].end);
  assert.equal(JSON.stringify(result.people.map((p) => [p.name, p.month, [...p.days]])), snapshot, '週計算不得改動月資料');
});

test('sumTally：區間外、空 days 皆為 0；接受陣列形式', () => {
  const t = Core.sumTally(new Map(), '2026-12-01', '2026-12-07');
  assert.equal(t.total, 0);
  // T-252：即使傳入舊的 qa 欄位也不再加總
  const day = Core.sumTally([['2026-12-02', { auto: 3, qa: 2, manual: 1, total: 6, counts: { object: 3 }, manualCounts: {}, manualPoints: {} }]], '2026-12-01', '2026-12-07');
  assert.equal(day.total, 4);
  assert.equal(day.qa, 0);
  assert.equal(day.counts.object, 3);
  assert.equal(Core.sumTally([['2026-12-09', { auto: 3, total: 3, counts: { object: 3 } }]], '2026-12-01', '2026-12-07').total, 0);
});

/* ---------- 週排名 ---------- */

function fakePerson(name, perDay) {
  const days = new Map(Object.entries(perDay).map(([d, n]) => [d, { auto: n, qa: 0, manual: 0, adjust: 0, total: n, counts: { object: n }, manualCounts: {}, manualPoints: {} }]));
  const total = Object.values(perDay).reduce((a, b) => a + b, 0);
  return { name, group: '行政', kind: '', days, records: [], stage: Core.stageOf(total), month: { auto: total, qa: 0, manual: 0, adjust: 0, total, counts: { object: total }, manualCounts: {}, manualPoints: {} } };
}

test('weekRanking：依週合計由大到小（同分依姓名），與月排名可不同', () => {
  const people = [
    fakePerson('甲', { '2026-12-01': 50, '2026-12-08': 1 }),
    fakePerson('乙', { '2026-12-08': 10 }),
    fakePerson('丙', { '2026-12-09': 10, '2026-12-01': 5 })
  ];
  const r = Core.weekRanking(people, '2026-12-07', '2026-12-13');
  const order = r.map((x) => x.person.name);
  assert.deepEqual(r.map((x) => x.week.total), [10, 10, 1]);
  assert.equal(order[2], '甲', '月第一但週最少的人排最後');
  assert.deepEqual(order.slice(0, 2), ['乙', '丙'].sort((a, b) => a.localeCompare(b, 'zh-Hant')));
  assert.ok(r[0].person === people.find((p) => p.name === order[0]), '回傳原 person 物件');
  // 真實資料：每一週名單都依週合計遞減
  const { result } = monthResult(DEC);
  for (const w of Core.perfWeeks(DEC)) {
    const rk = Core.weekRanking(result.people, w.start, w.end);
    assert.equal(rk.length, result.people.length);
    for (let i = 1; i < rk.length; i++) assert.ok(rk[i - 1].week.total >= rk[i].week.total);
  }
});

/* ---------- 畫面：把 js/admin-points.js 的點數表函式抽出來跑（月檢視 HTML 必須與修改前逐字相同） ---------- */

function fnSrc(src, name) {
  const start = src.indexOf(`\n  function ${name}(`);
  assert.ok(start >= 0, `找不到 function ${name}`);
  const end = src.indexOf('\n  }\n', start);
  return src.slice(start, end + 5);
}

function lineSrc(src, prefix) {
  const start = src.indexOf(`\n  ${prefix}`);
  assert.ok(start >= 0, `找不到 ${prefix}`);
  return src.slice(start, src.indexOf('\n', start + 1) + 1);
}

/** 抽出 tallyCells … pointDetail 區塊與它用到的小工具，在沙盒裡執行 */
function buildView(src) {
  const block = src.slice(src.indexOf('\n  function tallyCells(t) {'), src.indexOf("\n  const NIL_TEXT = '—';"));
  const code = [
    'const ITEMS = Core.AUTO_ITEMS;',
    `const NIL = '<span class="apt-nil">-</span>';`,
    "const NIL_TEXT = '—';",
    'const OPINION_KEYS = new Set(Core.OPINION_ITEMS.map((i) => i.key));',
    "const noPointsTag = () => '不計點';",
    lineSrc(src, 'const MANUAL_KEYS'),
    lineSrc(src, 'const opinionRef'),
    lineSrc(src, 'const opinionPts'),
    ...['esc', 'stageBadge', 'kindBadge', 'adjustText', 'manualTitle', 'shortDate', 'mdText'].map((n) => fnSrc(src, n)),
    'const canSee = () => see.ok;',
    block,
    `return { renderMonth, monthTable: typeof monthTable === 'function' ? monthTable : null,
      monthViewBar: typeof monthViewBar === 'function' ? monthViewBar : null, TALLY_COLS };`
  ].join('\n');
  // eslint-disable-next-line no-new-func
  return (state, see) => new Function('Core', 'state', 'see', code)(Core, state, see);
}

/** 加入月／週切換前的版本（21f50c1）；之後若有意修改月檢視畫面，請一併更新這個基準 commit */
const BASE_COMMIT = '21f50c1';
const OLD_SRC = (() => {
  try {
    return execFileSync('git', ['show', `${BASE_COMMIT}:js/admin-points.js`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
  } catch {
    return '';
  }
})();
const OLD_HAS_WEEK = OLD_SRC.includes('data-month-view');

/** T-252：行政QA 欄已移除；把基準版本做同樣的移除後再逐字比對（其餘畫面仍須完全相同） */
function withoutQaColumn(src) {
  const cuts = [
    ['      `<td class="num">${t.qa || NIL}</td>` +\n', ''],
    ["      `<th class=\"num\">${headLabel('行政QA')}<small>1-4點</small></th>` +\n", ''],
    ['const TALLY_COLS = ITEMS.length + 2 + Core.OPINION_ITEMS.length;', 'const TALLY_COLS = ITEMS.length + 1 + Core.OPINION_ITEMS.length;'],
    // 點數明細的「組長登錄」清單與人工計點筆數不再列行政QA 紀錄
    [
      'const manual = (state.sb?.manual || []).filter((m) => m.name === p.name && inRange(m.date));',
      'const manual = (state.sb?.manual || []).filter((m) => m.name === p.name && inRange(m.date) && !Core.REMOVED_MANUAL_ITEMS?.has(m.item));'
    ],
    ["manual.filter((m) => m.item !== '行政QA' && !OPINION_KEYS.has(m.item)).length", 'manual.filter((m) => !OPINION_KEYS.has(m.item)).length']
  ];
  let out = src;
  for (const [a, b] of cuts) {
    assert.ok(out.includes(a), `基準版本找不到：${a.trim()}`);
    out = out.replace(a, b);
  }
  return out;
}

function stateFor(range, extra = {}) {
  const { result, sb } = monthResult(range);
  return { result, sb, meta: { range }, tab: 'month', monthView: 'month', monthWeek: '', nonAdminOpen: true, openPoint: '', ...extra };
}

test('月檢視（預設）：HTML 與修改前逐字相同，只多最上面的「月｜週」切換列', { skip: !OLD_SRC || OLD_HAS_WEEK ? `找不到修改前版本 ${BASE_COMMIT}` : false }, () => {
  for (const range of [DEC, SEP]) {
    for (const openPoint of ['', NAMES.small, NAMES.big]) {
      for (const ok of [true, false]) {
        const st = stateFor(range, { openPoint });
        const oldHtml = buildView(withoutQaColumn(OLD_SRC))(st, { ok }).renderMonth();
        const view = buildView(SRC)(st, { ok });
        const newHtml = view.renderMonth();
        const bar = view.monthViewBar(null);
        assert.ok(newHtml.startsWith(bar), '切換列放在最上面');
        assert.equal(newHtml.slice(bar.length), oldHtml, `${range.start} openPoint=${openPoint} canSee=${ok}`);
      }
    }
  }
});

test('月檢視：切換列「月」為選取、沒有週別選單；表頭仍是月累積與階段', () => {
  const html = buildView(SRC)(stateFor(DEC), { ok: true }).renderMonth();
  assert.match(html, /data-month-view="month"[^>]*aria-selected="true">月</);
  assert.match(html, /data-month-view="week"[^>]*aria-selected="false">週</);
  assert.ok(!html.includes('data-month-week'));
  assert.ok(html.includes('<th class="num">月累積</th>'));
  assert.ok(html.includes(`<th>階段<small>${Core.STAGE_1}／${Core.STAGE_2}</small></th>`));
});

/** monthWeekPick 依「今天」決定已開始的週；測試用固定的過去業績月，全部週都已開始 */
function weekState(range, weekStart, extra = {}) {
  return stateFor(range, { monthView: 'week', monthWeek: weekStart, ...extra });
}

function rowNames(html) {
  return [...html.matchAll(/<button type="button" class="apt-name" data-point-person="([^"]+)"/g)].map((m) => m[1]);
}

test('週檢視：表頭週累積、階段欄隱藏、依週合計重新排名、分組點數為週合計、colspan 同步', () => {
  const wks = Core.perfWeeks(NOV);
  const w = wks[1];
  const st = weekState(NOV, w.start);
  const view = buildView(SRC)(st, { ok: true });
  const html = view.renderMonth();
  assert.ok(html.includes('<th class="num">週累積</th>'));
  assert.ok(!html.includes('<th class="num">月累積</th>'));
  assert.ok(!html.includes('<th>階段'));
  assert.ok(!html.includes('apt-bar'), '週檢視不畫月門檻進度條');
  assert.ok(!html.includes('apt-adjust'));
  assert.match(html, /data-month-view="week"[^>]*aria-selected="true">週</);
  assert.ok(html.includes('data-month-week'));
  assert.ok(html.includes(`<option value="${w.start}" selected>${Number(w.start.slice(5, 7))}/${Number(w.start.slice(8))}～`));
  const admin = st.result.people.filter((p) => p.group === '行政');
  const rk = Core.weekRanking(admin, w.start, w.end);
  const sum = rk.reduce((s, x) => s + x.week.total, 0);
  assert.ok(html.includes(` · ${admin.length} 人 · ${sum} 點</small>`), '行政分組標題是週合計');
  const names = rowNames(html);
  assert.deepEqual(names.slice(0, rk.length), rk.map((x) => x.person.name), '行政表依週合計排序');
  // 第一名的週累積
  const first = html.indexOf('apt-rank-badge--1');
  assert.ok(first > 0);
  assert.ok(html.slice(first).includes(`<b class="apt-total-n">${rk[0].week.total}</b>`));
  // 非行政仍是折疊區
  assert.ok(html.includes('data-fold="nonAdmin"'));
  // 每列欄數 = TALLY_COLS + 6
  const row = /<tr class="apt-band--[^"]+">([\s\S]*?)<\/tr>/.exec(html)[1];
  assert.equal((row.match(/<td/g) || []).length, view.TALLY_COLS + 6);
});

test('週檢視：展開明細只列該週並標示週別、colspan 同步；無表單校正時不出現週註記', () => {
  const wks = Core.perfWeeks(NOV);
  const st = weekState(NOV, wks[0].start, { openPoint: NAMES.big });
  const view = buildView(SRC)(st, { ok: true });
  const html = view.renderMonth();
  assert.ok(html.includes(`<td colspan="${view.TALLY_COLS + 6}">`));
  const p = st.result.people.find((x) => x.name === NAMES.big);
  const t = Core.sumTally(p.days, wks[0].start, wks[0].end);
  assert.ok(html.includes(`週 10/29～11/1 · 合計 <strong>${t.total}</strong> 點`));
  assert.ok(!html.includes('週點數為系統爬取'));
  // 切回月：完整恢復
  st.monthView = 'month';
  const back = buildView(SRC)(st, { ok: true }).renderMonth();
  assert.ok(back.includes(`<td colspan="${view.TALLY_COLS + 7}">`));
  assert.ok(back.includes(`合計 <strong>${p.month.total}</strong> 點`));
});

test('週檢視：表單校正月份加註「週點數為系統爬取，月累積以表單為準」，不顯示 ± 校正', () => {
  const st = weekState(SEP, Core.perfWeeks(SEP)[2].start);
  const html = buildView(SRC)(st, { ok: true }).renderMonth();
  assert.ok(html.includes('週點數為系統爬取，月累積以表單'));
  assert.ok(html.includes('兩者加總可能不同'));
  assert.ok(!html.includes('apt-adjust'));
  assert.ok(!html.includes('月累積旁的 ± 數字'));
});

/* ---------- 靜態檢查 ---------- */

test('靜態：預設月、月／週切換、獨立 state 欄位、膠囊週數據與階段隱藏、快取版本', () => {
  assert.match(SRC, /monthView: 'month',/, 'state 預設月');
  assert.match(SRC, /monthWeek: '',/);
  assert.match(SRC, /data-month-view="\$\{key\}"/);
  assert.match(SRC, /seg\('month', '月'\)\}\$\{seg\('week', '週'\)/);
  assert.match(SRC, /\[data-month-week\]/);
  assert.match(SRC, /wk \? '週累積' : '月累積'/);
  assert.match(SRC, /const stageHead = wk \? '' :/);
  assert.match(SRC, /TALLY_COLS \+ \(wk \? 6 : 7\)/);
  assert.match(SRC, /Core\.perfWeeks\(range, today\)/, '換業績月時重設週別');
  assert.ok(!/state\.week = .*monthWeek|state\.monthWeek = .*state\.week\b/.test(SRC), '不與組長週月報 state.week 共用');
  // 頂部膠囊：週檢視不列第一／第二階段
  const sum = SRC.slice(SRC.indexOf('const wk = monthWeekPick();\n    if (wk) {'), SRC.indexOf("} else $('apt-summary').innerHTML"));
  assert.ok(sum.length > 100);
  assert.ok(sum.includes('行政總點數') && sum.includes('行政有點數人數') && sum.includes('非行政總點數'));
  assert.ok(!sum.includes('第一階段</span>') && !sum.includes('第二階段</span>'));
  assert.ok(sum.includes('Core.sumTally(p.days, wk.start, wk.end)'));
  assert.match(CSS, /\.apt-mv-bar \{/);
  assert.match(CSS, /\.apt-mv-seg \.apt-seg-item/);
  assert.match(INDEX, /js\/admin-points\.js\?v=20261228-prod1(?:-t241)?(?:-t243)?(?:-t252)?(?:-t260)?(?:-t258)?(?:-t259)?"/);
  assert.match(INDEX, /css\/admin-points\.css\?v=20261221/);
  assert.match(INDEX, /js\/admin-points-core\.js\?v=20261221/);
});
