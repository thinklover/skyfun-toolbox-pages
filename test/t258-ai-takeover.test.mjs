/**
 * T-258：工具箱加入「AI承接率」（處長為倢 2026-12-29：「AI承接率幫我放進去工具箱裡面」）。
 * AI承接率＝同一批案件（takeupReport 去重後、解約不列入）中審核人為 AI Robot 的件數 ÷ 同一個總件數。
 * 只用虛擬資料；不連網、不連資料庫。實際執行 Core.takeupReport，並從 js/admin-points.js、
 * admin/admin-points-dashboard.html 抽出渲染函式在沙盒執行。
 * 執行：node --test test/t258-ai-takeover.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Core from '../js/admin-points-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const SRC = read('js/admin-points.js');
const DASH = read('admin/admin-points-dashboard.html');
const INDEX = read('index.html');
const CSS = read('css/admin-points.css');

const DEC = Core.perfMonthRange(2026, 12); // 2026-11-29 ～ 2026-12-28，各週已過去

/* ---------- 虛擬資料 ---------- */

const FIELDS = ['id', 'time', 'type', 'targetId', 'no', 'name', 'status', 'auditor'];
const STAFF = [
  { name: '甲行政', status: '在職', kind: '正職', region: '台北', leader: '甲組長', office: '北一處' },
  { name: '乙行政', status: '在職', kind: '正職', region: '台中', leader: '乙組長', office: '中一處' },
  { name: '丙離職', status: '離職', kind: '正職', region: '台中', leader: '乙組長', office: '中一處' }
];
const ADDR = { 台北: '台北市中正區虛擬路1號', 新北: '新北市板橋區虛擬路2號', 台中: '台中市西區虛擬路3號', 外島: '金門縣金城鎮虛擬路4號' };

function makeRows(extra = []) {
  const rows = [];
  let id = 1;
  const add = (day, addr, auditor, target) => rows.push([id++, `2026/12/${String(day).padStart(2, '0')} 10:${String(id % 60).padStart(2, '0')}:00`, 'object', target || `obj-${id}`, '', addr, '送審中 → 已生效', auditor]);
  // 第 1 週（11/29～12/04）：台北 行2、AI 1；台中 行1、AI 2、其他 1
  add(1, ADDR.台北, '甲行政');
  add(2, ADDR.台北, '甲行政');
  add(3, ADDR.台北, 'AI Robot');
  add(1, ADDR.台中, '乙行政');
  add(2, ADDR.台中, ' ai robot ', 'dup-1');
  add(3, ADDR.台中, 'AI ROBOT');
  add(3, ADDR.台中, '路人業務');
  // 重複案件：同一物件第二次已生效 → 去重不計（不論誰審）
  add(4, ADDR.台中, 'AI Robot', 'dup-1');
  add(4, ADDR.台中, '乙行政', 'dup-1');
  // 第 2 週（12/05～12/11）：新北 AI 1、行 1（甲）；台中 離職丙 1（人力明細上，算行政）
  add(6, ADDR.新北, 'Ai RoBoT');
  add(7, ADDR.新北, '甲行政');
  add(8, ADDR.台中, '丙離職');
  // 外島（不在 12 區）：只算全區；AI 1
  add(9, ADDR.外島, 'AI Robot');
  // 名字相近但不是 AI Robot
  add(10, ADDR.台北, 'AI Robot2');
  add(10, ADDR.台北, 'AIRobot');
  for (const r of extra) rows.push([id++, ...r]);
  return Core.rowsFromPayload({ fields: FIELDS, rows });
}

const report = (rows, staff = STAFF, range = DEC) =>
  Core.takeupReport(rows, { start: range.start, end: range.end, staff, expenses: [], tenantCities: new Map(), regionOf: Core.kpiRegionOfCity });

/** 舊版 takeupReport（不含 ai）重新實作，用來比對既有行政承接率完全不變 */
function legacyLocal(t, region, col) {
  const x = t.get(region, 'total', col);
  return x && { local: x.local, other: x.other, total: x.total, rate: x.rate };
}

/* ---------- 核心算法 ---------- */

test('Core.isAiReviewer：去前後空白、忽略大小寫等於 ai robot；其他名字不算', () => {
  for (const n of ['AI Robot', ' ai robot ', 'AI ROBOT', '\tAi RoBoT']) assert.equal(Core.isAiReviewer(n), true, n);
  for (const n of ['AI Robot2', 'AIRobot', 'AI  Robot', 'Robot', '甲行政', '', null, undefined]) assert.equal(Core.isAiReviewer(n), false, String(n));
});

test('takeupReport：AI 件數與行政承接率同分母；全區＝行＋非，AI 屬於非', () => {
  const t = report(makeRows());
  const all = t.get('全區', 'total', 'all');
  // 全區 15 件案件 − 2 件重複 = 13；行：甲 3 + 乙 1 + 丙 1 = 5；AI：台北1 + 台中2 + 新北1 + 外島1 = 5
  assert.equal(all.total, 13);
  assert.equal(all.local, 5);
  assert.equal(all.ai, 5);
  assert.equal(all.local + all.other, all.total);
  assert.ok(all.ai <= all.other, 'AI Robot 不在人力明細 → 屬於「非」');
  assert.equal(all.rate, 5 / 13);
  assert.equal(all.aiRate, 5 / 13);
  const tc = t.get('台中', 'total', 'all');
  assert.deepEqual([tc.local, tc.other, tc.ai, tc.total], [2, 3, 2, 5]); // 乙1＋丙1／路人1＋AI2
  const tp = t.get('台北', 'total', 'all');
  assert.deepEqual([tp.local, tp.ai, tp.total], [2, 1, 5]); // AI Robot2、AIRobot 不算 AI
  assert.equal(t.get('台北', 'obj', 'all').ai, 1, '各項目也累加 ai');
});

test('takeupReport：去重後的重複案件不計 AI（同一物件第二次 AI Robot 審核不算）', () => {
  const t = report(makeRows());
  const tc = t.get('台中', 'total', 'all');
  assert.equal(tc.ai, 2);
  assert.equal(tc.total, 5);
});

test('takeupReport：週別各週也累加 ai，各週相加等於整月', () => {
  const t = report(makeRows());
  const w0 = t.get('全區', 'total', 0);
  const w1 = t.get('全區', 'total', 1);
  assert.deepEqual([w0.ai, w0.total], [3, 7]);
  assert.deepEqual([w1.ai, w1.total], [2, 6]);
  assert.equal(t.get('全區', 'total', 2), null, '第 3 週沒有件數');
  const sum = t.weeks.reduce((s, _, i) => s + (t.get('全區', 'total', i)?.ai || 0), 0);
  assert.equal(sum, t.get('全區', 'total', 'all').ai);
  assert.equal(t.get('新北', 'total', 0), null);
  assert.deepEqual([t.get('新北', 'total', 1).ai, t.get('新北', 'total', 1).total], [1, 2]);
});

test('takeupReport：既有行政承接率（行／非／總／rate）不因 ai 欄位改變；沒有 AI 時 ai＝0', () => {
  const withAi = report(makeRows());
  const rows = makeRows().filter((r) => !Core.isAiReviewer(r.auditor));
  const noAi = report(rows);
  for (const g of ['全區', '台北', '台中', '新北']) {
    const x = noAi.get(g, 'total', 'all');
    if (x) assert.equal(x.ai, 0, g);
  }
  // 把 AI Robot 換成另一個非行政的名字，行政承接率應完全相同，只差 ai
  const renamed = report(makeRows().map((r) => (Core.isAiReviewer(r.auditor) ? { ...r, auditor: '其他非行政' } : r)));
  for (const g of ['全區', '台北', '台中', '新北']) {
    for (const col of ['all', 0, 1]) assert.deepEqual(legacyLocal(renamed, g, col), legacyLocal(withAi, g, col), `${g}/${col}`);
  }
});

test('takeupReport：AI Robot 若被加進人力明細，仍以審核人判斷 AI；行政判定照既有規則（人力明細）', () => {
  const staff = [...STAFF, { name: 'AI Robot', status: '在職', kind: '正職', region: '台北' }];
  const t = report(makeRows(), staff);
  const base = report(makeRows());
  assert.equal(t.get('全區', 'total', 'all').ai, base.get('全區', 'total', 'all').ai, 'AI 件數不變');
  assert.equal(t.get('全區', 'total', 'all').total, base.get('全區', 'total', 'all').total, '總件數不變');
});

test('takeupReport：0 件時 get 回傳 null（畫面顯示「—」）', () => {
  const t = report([]);
  assert.equal(t.get('全區', 'total', 'all'), null);
});

/* ---------- 前台：leaderKpiSection（組長週月報、區主管週月報共用） ---------- */

function fnSrc(src, name, indent = '  ') {
  const start = src.indexOf(`\n${indent}function ${name}(`);
  assert.ok(start >= 0, `找不到 function ${name}`);
  const end = src.indexOf(`\n${indent}}\n`, start);
  return src.slice(start, end + indent.length + 3);
}

function buildFront(state) {
  const code = [
    ...['esc', 'scopeRegions', 'scopeLabel', 'prevGuild', 'leaderKpiSection'].map((n) => fnSrc(SRC, n)),
    'const loadLeaderKpi = async () => {};',
    'const areaStaffNames = () => null;',
    'return { leaderKpiSection };'
  ].join('\n');
  // eslint-disable-next-line no-new-func
  return new Function('Core', 'state', code)(Core, state);
}

const WEEK = { start: '2026-12-05', end: '2026-12-11' };
function frontState(takeup) {
  return {
    tab: 'leader',
    result: null,
    sb: { staff: STAFF },
    lkpi: { key: `${DEC.year}-${DEC.month}`, busy: false, guild: '115/11', takeup, tenant: { pending: 0, error: '' }, quality: { error: '' , roster: {}, audit: {} } }
  };
}
const rowsOf = (html) => [...html.matchAll(/<tr><th class="apt-kpi-label">([^<]+)<small>[\s\S]*?<\/tr>/g)].map((m) => ({ label: m[1], html: m[0] }));
const cellsOf = (rowHtml) => [...rowHtml.matchAll(/<td class="(apt-kpi-cell[^"]*)">([\s\S]*?)<\/td>/g)].map((m) => ({ cls: m[1], html: m[2] }));

test('前台 leaderKpiSection：AI承接率在行政承接率正下方，全部組長＝全區＋12 區，顯示 AI／總', () => {
  const t = report(makeRows());
  const F = buildFront(frontState(t));
  const html = F.leaderKpiSection(DEC, WEEK, null);
  const rows = rowsOf(html);
  const labels = rows.map((r) => r.label);
  assert.deepEqual(labels, ['第一階段以上達成率', '行政承接率', 'AI承接率', '清冊作業良率', '審件作業良率']);
  const ai = rows[2];
  assert.match(ai.html, /<td class="num">—<\/td>/, 'AI承接率目標顯示「—」');
  const cells = cellsOf(ai.html);
  assert.equal(cells.length, 1 + Core.KPI_REGIONS.length);
  assert.match(cells[0].html, /<b>38\.5%<\/b><small>AI5／總13<\/small>/);
  for (const c of cells) assert.doesNotMatch(c.cls, /apt-kpi--[gyr]\b/, 'AI承接率不標紅黃綠');
  assert.match(cells[0].cls, /apt-kpi--n/);
  // 台中（KPI_REGIONS 第 7 個 → cells[7]）
  const idx = 1 + Core.KPI_REGIONS.indexOf('台中');
  assert.match(cells[idx].html, /<b>40\.0%<\/b><small>AI2／總5<\/small>/);
  // 沒有件數的地區（例如高雄）：— 無件數
  const kh = 1 + Core.KPI_REGIONS.indexOf('高雄');
  assert.match(cells[kh].html, /^—<small>無件數<\/small>$/);
  assert.match(cells[kh].cls, /apt-kpi--none/);
  // 既有行政承接率：同樣的數字、目標與顏色
  const tk = cellsOf(rows[1].html);
  assert.match(rows[1].html, /<td class="num">80%<\/td>/);
  assert.match(tk[0].html, /<b>38\.5%<\/b><small>行5／總13<\/small>/);
  assert.match(tk[0].cls, /apt-kpi--r/);
  assert.match(html, /AI承接率＝同一批案件中審核人為 AI Robot 的件數 ÷ 同一個總件數/);
});

test('前台 leaderKpiSection：選組長（多地區）有小計；小計與行政承接率同分母', () => {
  const t = report(makeRows());
  const F = buildFront(frontState(t));
  const html = F.leaderKpiSection(DEC, WEEK, { leader: '測試組長', kpiRegions: ['台北', '新北', '台中'], label: '測試區' });
  const rows = rowsOf(html);
  const ai = cellsOf(rows.find((r) => r.label === 'AI承接率').html);
  const tk = cellsOf(rows.find((r) => r.label === '行政承接率').html);
  assert.equal(ai.length, 4);
  assert.match(ai[0].html, /AI1／總5/);
  assert.match(ai[1].html, /AI1／總2/);
  assert.match(ai[2].html, /AI2／總5/);
  assert.match(ai[3].html, /<b>33\.3%<\/b><small>AI4／總12<\/small>/);
  assert.match(ai[3].cls, /apt-kpi-sum/);
  assert.match(tk[3].html, /行5／總12/, '行政承接率小計分母相同');
});

test('前台 leaderKpiSection：讀取中與 0 件', () => {
  const loading = buildFront(frontState(null)).leaderKpiSection(DEC, WEEK, null);
  const r1 = rowsOf(loading);
  for (const label of ['行政承接率', 'AI承接率']) {
    const cells = cellsOf(r1.find((r) => r.label === label).html);
    assert.ok(cells.every((c) => c.html === '讀取中…'), label);
  }
  const empty = buildFront(frontState(report([]))).leaderKpiSection(DEC, WEEK, null);
  const ai = cellsOf(rowsOf(empty).find((r) => r.label === 'AI承接率').html);
  assert.ok(ai.every((c) => c.html === '—<small>無件數</small>'));
});

/* ---------- 後台：各地區KPI指標（月報／週報）、行政承接率全區摘要、主管簡報不列 ---------- */

function dashBlock(start, endMarker) {
  const s = DASH.indexOf(start);
  assert.ok(s >= 0, start);
  const e = DASH.indexOf(endMarker, s);
  assert.ok(e > s, endMarker);
  return DASH.slice(s, e + endMarker.length);
}

function buildDash(k) {
  const I = '      ';
  const code = [
    fnSrc(DASH, 'esc', I),
    "const mmdd = (iso) => iso.slice(5).replace('-', '/');",
    dashBlock("      const KPI_BLOCKS = ", '\n'),
    dashBlock('      const kpiErrRate = Core.kpiErrRate;', '\n'),
    dashBlock('      const KPI_ROWS = [', '\n      ];\n'),
    dashBlock('      const kpiPct = ', '\n'),
    dashBlock('      const kpiGoal = ', '\n'),
    ...['kpiClass', 'kpiValue', 'kpiEmpty', 'kpiWeekCols', 'kpiCellHtml', 'kpiMonthTables', 'kpiWeekTables', 'tkAiSummary'].map((n) => fnSrc(DASH, n, I)),
    'return { KPI_ROWS, kpiMonthTables, kpiWeekTables, tkAiSummary, kpiClass, kpiGoal };'
  ].join('\n');
  // eslint-disable-next-line no-new-func
  return new Function('Core', 'k', code)(Core, k);
}

function kpiObj(t) {
  return {
    m: { year: 115, month: 12, guild: '115/11' },
    roster: {},
    audit: {},
    perf: { range: DEC, weeks: t.weeks, stage: { get: () => null }, takeup: t },
    errors: [],
    caseCities: []
  };
}
const trsOf = (html) => [...html.matchAll(/<tr[^>]*><th class="tk-label">([^<]+)<\/th>([\s\S]*?)<\/tr>/g)].map((m) => ({ label: m[1], html: m[2] }));
const tdsOf = (html) => [...html.matchAll(/<td class="([^"]*)">([\s\S]*?)<\/td>/g)].map((m) => ({ cls: m[1], html: m[2] }));

test('後台 KPI_ROWS：AI承接率緊接在行政承接率之後，無目標、標記不進主管簡報', () => {
  const D = buildDash(kpiObj(report(makeRows())));
  const keys = D.KPI_ROWS.map((r) => r.key);
  assert.deepEqual(keys, ['stage', 'takeup', 'ai', 'roster', 'audit']);
  const ai = D.KPI_ROWS[2];
  assert.equal(ai.label, 'AI承接率');
  assert.equal(ai.target, null);
  assert.equal(ai.noBoss, true);
  assert.equal(D.kpiGoal(ai), '—');
  assert.equal(D.kpiGoal(D.KPI_ROWS[1]), '80%');
  assert.equal(D.kpiClass(0.1, null), 'tk-n');
  assert.equal(D.kpiClass(null, null), 'tk-none');
  assert.match(DASH, /rows: KPI_ROWS\.filter\(\(row\) => !row\.noBoss\)/, '主管簡報排除 AI承接率');
});

test('後台月報：各區 AI承接率＝AI／總，目標「—」、中性色；行政承接率不變', () => {
  const k = kpiObj(report(makeRows()));
  const html = buildDash(k).kpiMonthTables(k);
  const rows = trsOf(html);
  const labels = rows.map((r) => r.label);
  const i = labels.indexOf('行政承接率');
  assert.equal(labels[i + 1], 'AI承接率', '相鄰');
  const ai = tdsOf(rows[i + 1].html);
  // 第一個表：全區 + 6 區，每區 [目標, 實績]
  assert.equal(ai[0].html, '—');
  assert.equal(ai[1].cls, 'tk-cell tk-n');
  assert.match(ai[1].html, /<b>38\.5%<\/b><small>AI5／<wbr>總13<\/small>/);
  const tk = tdsOf(rows[i].html);
  assert.equal(tk[0].html, '80%');
  assert.equal(tk[1].cls, 'tk-cell tk-r');
  assert.match(tk[1].html, /<b>38\.5%<\/b><small>行5／<wbr>總13<\/small>/);
  // 宜蘭沒件數 → — 無件數
  const yi = 2 * (1 + ['台北', '新北', '基隆', '宜蘭'].indexOf('宜蘭')) + 1;
  assert.equal(ai[yi].cls, 'tk-cell tk-none');
  assert.equal(ai[yi].html, '—<small>無件數</small>');
});

test('後台週報：AI承接率表在行政承接率表之後，各週數字正確', () => {
  const k = kpiObj(report(makeRows()));
  const html = buildDash(k).kpiWeekTables(k);
  const titles = [...html.matchAll(/<div class="tk-area-title">([^<]+)<\/div>/g)].map((m) => m[1]);
  assert.deepEqual(titles, ['第一階段以上達成率｜目標 80%｜累計到該週', '行政承接率｜目標 80%｜各週件數', 'AI承接率｜目標 —｜各週件數']);
  const aiTable = html.slice(html.indexOf('AI承接率｜目標'));
  const all = tdsOf(trsOf(aiTable).find((r) => r.label === '全區').html);
  assert.equal(all.length, 5 + 1, '5 週＋本月');
  assert.match(all[0].html, /AI3／<wbr>總7/);
  assert.match(all[1].html, /AI2／<wbr>總6/);
  assert.equal(all[2].html, '—<small>無件數</small>');
  assert.match(all[5].html, /AI5／<wbr>總13/);
  assert.ok(all.every((c) => !/tk-[gyr]\b/.test(c.cls)));
});

test('後台各地區行政承接率：上方全區摘要（同分母）；0 件時顯示「—」', () => {
  const D = buildDash(kpiObj(report(makeRows())));
  assert.equal(D.tkAiSummary(report(makeRows())), '全區（本業績月合計）：總13件｜行政承接率 38.5%（行5／總13）｜AI承接率 38.5%（AI5／總13）');
  assert.match(D.tkAiSummary(report([])), /無件數.*AI承接率 —/);
  assert.match(DASH, /<div class="rpt-note">\$\{esc\(tkNote\(t\)\)\}<\/div>\n\s*<div class="tk-ai-sum" data-tk-ai-sum>/);
});

test('說明文字與快取版本號（-t258）', () => {
  assert.match(DASH, /<b>AI承接率<\/b>（未設目標）/);
  assert.match(INDEX, /<script src="\.\/js\/admin-points\.js\?v=20261228-prod1-t241-t243-t252(?:-t260)?-t258(?:-t259)?"><\/script>/);
  assert.match(INDEX, /<script src="\.\/js\/admin-points-core\.js\?v=20261221-weekview1-hermit1-liuview1-t252-t258(?:-t259)?"><\/script>/);
  assert.match(INDEX, /css\/admin-points\.css\?v=20261221-weekview1-t243(?:-t260)?-t258/);
  assert.match(DASH, /<script src="\.\.\/js\/admin-points-core\.js\?v=20261128-lvrall-nore2-hermit1-liuview1-t252-t258(?:-t259)?"><\/script>/);
  assert.match(read('growth-compass.html'), /admin-points-core\.js\?v=20261128-lvrall-nore2-liuview1-t252-t258(?:-t259)?/);
  assert.match(CSS, /\.apt-kpi-table td\.apt-kpi--n \{/);
});
