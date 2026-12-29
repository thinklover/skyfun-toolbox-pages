/**
 * T-252：行政點數移除「行政QA（1-4點）」計點項目（為倢：「行政QA直接幫我拿掉」）。
 * 不動「行政 QA」問答功能本身（js/admin-qa.js、admin-qa-dashboard、admin_qa_*）。
 * 執行：node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Core from '../js/admin-points-core.js';
import { makeFixture, NAMES } from './fixtures/admin-points-monthly-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const SRC = read('js/admin-points.js');
const CORE_SRC = read('js/admin-points-core.js');
const INDEX = read('index.html');
const DASH = read('admin/admin-points-dashboard.html');

const DEC = Core.perfMonthRange(2026, 12); // 2026-11-29～2026-12-28
const SEP = Core.perfMonthRange(2026, 9); // 表單校正月份
const NOV = Core.perfMonthRange(2026, 11);

const STAFF = [
  { id: 1, name: '甲行政', status: '在職', kind: '正職', region: '台中', office: '中一處' },
  { id: 2, name: '乙行政', status: '在職', kind: '正職', region: '台中', office: '中二處' }
];

/** 純人工計點：甲有行政QA＋其他三種人工計點；乙只有行政QA */
function manualOnly(range = DEC) {
  const d = (n) => {
    const [y, m, dd] = range.start.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
  };
  const manual = [
    { id: 1, date: d(1), name: '甲行政', item: '行政QA', qty: 1, points: 4 },
    { id: 2, date: d(1), name: '甲行政', item: '案件意見修正', qty: 2, points: 2 },
    { id: 3, date: d(8), name: '甲行政', item: '清冊意見修正', qty: 1, points: 1 },
    { id: 4, date: d(8), name: '甲行政', item: '其他', qty: 1, points: 5, note: '支援' },
    { id: 5, date: d(9), name: '甲行政', item: '行政QA', qty: 1, points: 3 },
    { id: 6, date: d(2), name: '乙行政', item: '行政QA', qty: 1, points: 2 },
    { id: 7, date: d(3), name: '甲行政', item: '包租解約', qty: 1, points: 3 } // 既有已停用項目，行為不變
  ];
  const opinions = [{ id: 1, kind: 'case', name: '甲行政', date: d(10) }];
  const result = Core.computePoints([], { start: range.start, end: range.end, staff: STAFF, manual, opinions });
  return { result, manual, opinions, d };
}

const by = (result, name) => result.people.find((p) => p.name === name);

/* ---------- a) 計分 ---------- */

test('a) 行政QA 人工紀錄不計入月累積、每日、每週 tally，也不併入人工計點', () => {
  const { result } = manualOnly();
  const a = by(result, '甲行政');
  // 案件意見修正 2 + 清冊 1 + 其他 5 + 行政自己填的案件意見 1 = 9；行政QA 4+3 與包租解約 3 都不算
  assert.equal(a.month.total, 9);
  assert.equal(a.month.qa, 0);
  assert.equal(a.month.manual, 9);
  assert.equal(a.month.manualPoints['行政QA'] || 0, 0);
  assert.equal(a.month.manualCounts['行政QA'] || 0, 0);
  assert.ok(!('行政QA' in a.month.manualPoints), 'manualPoints 不再有行政QA 鍵');
  assert.equal(Core.otherManual(a.month), 5, '人工計點欄只剩「其他」5 點');
  assert.equal(Core.opinionPoints(a.month), 4);
  for (const [d, t] of a.days) {
    assert.equal(t.qa, 0, `${d} qa`);
    assert.equal(t.total, t.auto + t.manual, `${d} total`);
    assert.ok(!t.manualPoints['行政QA'], `${d} 不含行政QA`);
  }
  const daySum = [...a.days.values()].reduce((s, t) => s + t.total, 0);
  assert.equal(daySum, 9);
  let weekSum = 0;
  for (const w of Core.perfWeeks(DEC)) {
    const t = Core.sumTally(a.days, w.start, w.end);
    assert.equal(t.qa, 0);
    weekSum += t.total;
  }
  assert.equal(weekSum, 9);
  // 只有行政QA 的人：0 點（人仍會因人力明細在職而列出）
  const b = by(result, '乙行政');
  assert.ok(b, '在職人員仍列出');
  assert.equal(b.month.total, 0);
  assert.equal(b.month.manual, 0);
  assert.ok([...b.days.values()].every((t) => t.total === 0 && t.qa === 0));
  // 週排名不含行政QA
  const wk = Core.weekRanking(result.people, Core.perfWeeks(DEC)[0].start, Core.perfWeeks(DEC)[0].end);
  assert.equal(wk.find((x) => x.person.name === '乙行政').week.total, 0);
});

test('a) 合成月資料：林小美的行政QA 3 點不計入；表單校正月份不受影響', () => {
  const fx = makeFixture(DEC);
  const { result } = Core.computeMonthFromPayloads({ range: DEC, audit: fx.audit, expenses: fx.expenses, term: fx.term, renew: fx.renew, dis: fx.dis, sb: fx.sb });
  for (const p of result.people) {
    assert.equal(p.month.qa, 0, p.name);
    assert.equal(p.month.total, p.month.auto + p.month.manual + (p.month.adjust || 0), p.name);
    assert.ok(!p.month.manualPoints['行政QA'], p.name);
  }
  const s = by(result, NAMES.small).month;
  assert.equal(s.manual, 2 + 1 + 1, '其他 2＋案件意見 1＋清冊意見 1，不含行政QA 3');
  assert.equal(Core.otherManual(s), 2, '人工計點只剩「其他」2 點');
  // SEP：表單值覆蓋的月份，月合計仍是表單數字
  const fs = makeFixture(SEP);
  const sep = Core.computeMonthFromPayloads({ range: SEP, audit: fs.audit, expenses: fs.expenses, term: fs.term, renew: fs.renew, dis: fs.dis, sb: fs.sb }).result;
  assert.equal(by(sep, NAMES.sheet).month.total, 250);
});

test('a) 核心：MANUAL_ITEMS 不含行政QA；行政QA 列為不再計點項目；既有解約項目不變', () => {
  assert.ok(!Core.MANUAL_ITEMS.some((i) => i.key === '行政QA'));
  assert.deepEqual(Core.MANUAL_ITEMS.map((i) => i.key), ['案件意見修正', '清冊意見修正', '其他']);
  assert.ok(Core.REMOVED_MANUAL_ITEMS.has('行政QA'));
  assert.ok(!/t\.qa \+=/.test(CORE_SRC), '不得再累加 t.qa');
  assert.match(CORE_SRC, /const RETIRED_MANUAL_ITEMS = new Set\(\['代管解約', '包租解約'\]\);/);
  const t = Core.sumTally([], DEC.start, DEC.end);
  assert.equal(t.qa, 0, 't.qa 欄位保留為 0');
});

/* ---------- d) 其他人工計點照常 ---------- */

test('d) 案件意見修正、清冊意見修正、其他照常計點（件數與點數）', () => {
  const { result, d } = manualOnly();
  const a = by(result, '甲行政').month;
  assert.equal(a.manualPoints['案件意見修正'], 2 + 1, '組長補登 2＋行政自填 1');
  assert.equal(a.manualCounts['案件意見修正'], 2 + 1);
  assert.equal(a.manualPoints['清冊意見修正'], 1);
  assert.equal(a.manualPoints['其他'], 5);
  assert.equal(a.manualCounts['其他'], 1);
  const day8 = by(result, '甲行政').days.get(d(8));
  assert.equal(day8.total, 6);
});

/* ---------- b) 畫面：排行榜（月、週）與每日明細 ---------- */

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

function buildView() {
  const block = SRC.slice(SRC.indexOf('\n  function tallyCells(t) {'), SRC.indexOf("\n  const NIL_TEXT = '—';"));
  const code = [
    'const ITEMS = Core.AUTO_ITEMS;',
    `const NIL = '<span class="apt-nil">-</span>';`,
    "const NIL_TEXT = '—';",
    'const OPINION_KEYS = new Set(Core.OPINION_ITEMS.map((i) => i.key));',
    "const noPointsTag = () => '不計點';",
    lineSrc(SRC, 'const MANUAL_KEYS'),
    lineSrc(SRC, 'const opinionRef'),
    lineSrc(SRC, 'const opinionPts'),
    ...['esc', 'stageBadge', 'kindBadge', 'adjustText', 'manualTitle', 'shortDate', 'mdText', 'recordList', 'dayRows'].map((n) => fnSrc(SRC, n)),
    'const canSee = () => see.ok;',
    block,
    'return { renderMonth, headCells, tallyCells, pointDetail, dayRows, TALLY_COLS };'
  ].join('\n');
  // eslint-disable-next-line no-new-func
  return (state, see) => new Function('Core', 'state', 'see', code)(Core, state, see);
}

function fixtureState(range, extra = {}) {
  const fx = makeFixture(range);
  const { result } = Core.computeMonthFromPayloads({ range, audit: fx.audit, expenses: fx.expenses, term: fx.term, renew: fx.renew, dis: fx.dis, sb: fx.sb });
  return { result, sb: Core.stripExcluded(fx.sb), meta: { range }, tab: 'month', monthView: 'month', monthWeek: '', nonAdminOpen: true, openPoint: '', ...extra };
}

const cellCount = (tr) => [...tr.matchAll(/<t[dh]\b([^>]*)>/g)].reduce((s, m) => s + Number(/colspan="(\d+)"/.exec(m[1])?.[1] || 1), 0);
const rowsOf = (html, section) => [...html.matchAll(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`, 'g'))].flatMap((m) => [...m[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map((r) => r[0]));

test('b) TALLY_COLS＝自動項目＋意見修正＋人工計點；表頭不含行政QA', () => {
  const view = buildView()(fixtureState(DEC), { ok: true });
  assert.equal(view.TALLY_COLS, Core.AUTO_ITEMS.length + Core.OPINION_ITEMS.length + 1);
  const head = view.headCells();
  assert.ok(!head.includes('QA'), '表頭不含行政QA');
  assert.ok(!head.includes('1-4點'));
  assert.equal((head.match(/<th/g) || []).length, view.TALLY_COLS);
  assert.equal((view.tallyCells(Core.sumTally([], DEC.start, DEC.end)).match(/<td/g) || []).length, view.TALLY_COLS);
});

test('b) 月、週排行榜：表頭與每列（含展開明細、空白列）欄數一致，且不含行政QA', () => {
  const states = [
    fixtureState(DEC),
    fixtureState(DEC, { openPoint: NAMES.small }),
    fixtureState(SEP, { openPoint: NAMES.big }),
    ...Core.perfWeeks(NOV).map((w) => fixtureState(NOV, { monthView: 'week', monthWeek: w.start, openPoint: NAMES.small }))
  ];
  let tables = 0;
  for (const st of states) {
    const html = buildView()(st, { ok: true }).renderMonth();
    assert.ok(!html.includes('行政QA') && !html.includes('行政<br>QA'), '畫面不含行政QA');
    // 展開明細裡的巢狀 apt-pd-table 先拿掉，只檢查最外層排行榜表格
    const outerHtml = html.replace(/<table class="apt-table apt-pd-table">(?:(?!<table)[\s\S])*?<\/table>/g, '');
    for (const table of outerHtml.match(/<table class="apt-table[^"]*">[\s\S]*?<\/table>/g) || []) {
      const head = rowsOf(table, 'thead');
      const body = rowsOf(table, 'tbody');
      assert.equal(head.length, 1);
      const n = cellCount(head[0]);
      // 展開明細列裡面還有巢狀內容，只計最外層 <td colspan>
      for (const r of body) {
        const outer = r.startsWith('<tr class="apt-pd-row">') ? /<td colspan="(\d+)">/.exec(r) : null;
        assert.equal(outer ? Number(outer[1]) : cellCount(r), n, `${st.monthView} ${st.monthWeek} 欄數`);
      }
      tables++;
    }
  }
  assert.ok(tables >= states.length);
});

test('b) 每日明細：表頭與每列欄數一致，表頭不含行政QA', () => {
  const st = fixtureState(DEC);
  const view = buildView()(st, { ok: true });
  const p = by(st.result, NAMES.small);
  const days = [...p.days].filter(([, t]) => t.total).map(([d, t]) => ({ d, t, recs: p.records.filter((x) => x.date === d) }));
  assert.ok(days.length > 0);
  for (const open of [true, false]) {
    const html = view.dayRows(days, open);
    assert.ok(!html.includes('QA'));
    const head = rowsOf(html, 'thead');
    const n = cellCount(head[0]);
    assert.equal(n, view.TALLY_COLS + 2);
    for (const r of rowsOf(html, 'tbody')) {
      const detail = r.startsWith('<tr class="apt-day-detail"') ? /<td colspan="(\d+)">/.exec(r) : null;
      assert.equal(detail ? Number(detail[1]) : cellCount(r), n);
    }
  }
  const empty = view.dayRows([], true);
  assert.ok(empty.includes(`colspan="${view.TALLY_COLS + 2}"`));
});

/* ---------- c) 點數明細、個人績效、計點規則、後台下拉 ---------- */

test('c) 點數明細不含行政QA chip；人工計點筆數不含行政QA 紀錄', () => {
  const st = fixtureState(DEC);
  const view = buildView()(st, { ok: true });
  const p = by(st.result, NAMES.small);
  const html = view.pointDetail(p);
  assert.ok(!html.includes('行政QA'), '點數明細（含組長登錄清單）不列行政QA');
  assert.ok(html.includes('<b>組長登錄</b>'), '其他組長登錄紀錄仍列出');
  assert.ok(html.includes('<td>其他</td>'));
  // 林小美人工紀錄：行政QA（不列）、其他、包租解約（既有停用項目，維持原本仍列入筆數的行為）
  assert.match(html, /<b>人工計點<\/b>\d+ 筆<i>2 點<\/i>/);
  const manual = st.sb.manual.filter((m) => m.name === p.name && m.date >= DEC.start && m.date <= DEC.end);
  const n = Number(/<b>人工計點<\/b>(\d+) 筆/.exec(html)[1]);
  assert.equal(n, manual.filter((m) => m.item !== '行政QA' && !['案件意見修正', '清冊意見修正'].includes(m.item)).length);
  assert.ok(!SRC.includes("key: 'qa'"));
});

test('c) 個人績效：points 不含 qa、items 不含行政QA；說明文字不含「行政QA」', () => {
  const st = fixtureState(DEC);
  const staff = st.sb.staff || [];
  const dur = Core.durationReport([], { start: DEC.start, end: DEC.end, staff });
  const pf = Core.personProfile(st.result, dur, { name: NAMES.small, staff, checks: [], incidents: [], weeks: [] });
  assert.ok(!('qa' in pf.points));
  assert.ok(!pf.items.some((i) => i.key === 'qa' || /行政QA/.test(i.label)));
  assert.ok(pf.items.some((i) => i.key === 'manual'));
  assert.ok(!/行政QA \$\{pt\.qa\}/.test(SRC));
  assert.ok(!/pt\.qa/.test(SRC));
  assert.match(SRC, /自動 \$\{pt\.auto\}、意見修正 \$\{pt\.opinion\}、人工計點 \$\{pt\.manual\} 點/);
  assert.ok(!/it\.key === 'qa'/.test(SRC));
  const noComments = SRC.replace(/\/\*\*[^\n]*T-252[^\n]*\*\//g, '').replace(/\/\/[^\n]*T-252[^\n]*/g, '');
  assert.ok(!/行政QA/.test(noComments), 'admin-points.js 除 T-252 註解外不再提到行政QA');
});

test('c) index.html 計點規則表不含行政QA；後台人工計點說明與下拉不含行政QA', () => {
  const rule = INDEX.slice(INDEX.indexOf('<td>實價登錄</td>') - 2000, INDEX.indexOf('<td>實價登錄</td>') + 500);
  assert.ok(rule.includes('<td>組長登錄</td>'));
  assert.ok(!INDEX.includes('<tr><td>行政QA</td>'));
  assert.ok(!DASH.includes('行政QA（1～4 點）'));
  assert.match(DASH, /<p>案件意見修正、清冊意見修正（每件 1 點）。/);
  // 下拉由 Core.MANUAL_ITEMS 產生：照後台程式產生 options
  assert.match(DASH, /\$\('m-item'\)\.innerHTML = Core\.MANUAL_ITEMS\.map/);
  const opts = Core.MANUAL_ITEMS.map((i) => `<option value="${i.key}">${i.key}</option>`).join('');
  assert.ok(!opts.includes('行政QA'));
  // 後台本業績月紀錄不顯示行政QA（資料不刪）
  assert.match(DASH, /\(data\.manual \|\| \[\]\)\.filter\(\(m\) => !Core\.REMOVED_MANUAL_ITEMS\?\.has\(m\.item\)\)/);
  assert.ok(!/admin_points_admin_delete_manual[^\n]*行政QA/.test(DASH));
});

test('不動「行政 QA」問答功能本身', () => {
  for (const f of ['js/admin-qa.js', 'admin/admin-qa-dashboard.html']) {
    assert.ok(readFileSync(path.join(ROOT, f), 'utf8').length > 0, `${f} 仍存在`);
  }
  assert.ok(INDEX.includes('page-admin-qa'), 'page-admin-qa 仍存在');
});

test('快取版本號：admin-points.js、admin-points-core.js 尾端加 -t252', () => {
  assert.match(INDEX, /<script src="\.\/js\/admin-points\.js\?v=20261228-prod1-t241-t243-t252(?:-t260)?(?:-t258)?(?:-t259)?"><\/script>/);
  assert.match(INDEX, /<script src="\.\/js\/admin-points-core\.js\?v=20261221-weekview1-hermit1-liuview1-t252(?:-t258)?(?:-t259)?"><\/script>/);
  assert.match(DASH, /<script src="\.\.\/js\/admin-points-core\.js\?v=20261128-lvrall-nore2-hermit1-liuview1-t252(?:-t258)?(?:-t259)?"><\/script>/);
  assert.match(readFileSync(path.join(ROOT, "growth-compass.html"), "utf8"), /<script src="\.\/js\/admin-points-core\.js\?v=20261128-lvrall-nore2-liuview1-t252(?:-t258)?(?:-t259)?"><\/script>/);
  assert.equal((INDEX.match(/js\/admin-points\.js\?v=/g) || []).length, 1);
  assert.equal((INDEX.match(/js\/admin-points-core\.js\?v=/g) || []).length, 1);
});
