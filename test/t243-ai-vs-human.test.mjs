// T-243：物審／房客 AI 審 vs 人工審點數與變化（node --test）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const here = path.dirname(fileURLToPath(import.meta.url));
const jsDir = path.join(here, '..', 'js');
const require = createRequire(import.meta.url);
const Core = require(path.join(jsDir, 'admin-points-core.js'));

/** 在沒有 DOM 的 vm 內載入 admin-points.js，取出 window.AdminPointsAiHuman（純函式） */
function loadAih(fetchImpl) {
  const noop = () => {};
  const document = {
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: noop,
    createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop })
  };
  const store = new Map();
  const sandbox = {
    console,
    document,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    fetch: fetchImpl || (() => Promise.reject(new Error('測試不連網'))),
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    location: { hostname: 'localhost', search: '', href: 'http://localhost/' },
    navigator: { userAgent: 'node' },
    requestAnimationFrame: (f) => setTimeout(f, 0),
    AdminPointsCore: Core
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(path.join(jsDir, 'admin-points.js'), 'utf8'), sandbox, { filename: 'admin-points.js' });
  assert.ok(sandbox.AdminPointsAiHuman, 'admin-points.js 應匯出 window.AdminPointsAiHuman');
  return sandbox.AdminPointsAiHuman;
}

const A = loadAih();
const DASH = '—';
/** vm 內建立的陣列／物件原型不同，比對前轉成本 realm 的純資料 */
const plain = (x) => JSON.parse(JSON.stringify(x));
const MINUS = '−';

let seq = 0;
function row(type, auditor, date, status) {
  seq += 1;
  return {
    id: seq,
    targetId: `T${seq}`,
    type,
    status: status || (type === 'object' ? '送審中 → 已生效' : '財調中 → 已生效'),
    auditor,
    time: `${date} 10:${String(seq % 60).padStart(2, '0')}:00`,
    date,
    no: '',
    name: ''
  };
}

const STAFF = [
  { name: '王小明', status: '在職', kind: '正職', office: '台北' },
  { name: '李小華', status: '在職', kind: '正職', office: '台中' },
  { name: '駐府甲', status: '在職', kind: '正職', office: '駐府人員' }
];

function compute(rows, range) {
  return Core.computePoints(rows, { start: range.start, end: range.end, staff: STAFF, exclude: [] });
}

const DEC = Core.perfMonthRange(2026, 12); // 2026-11-29 ~ 2026-12-28
const NOV = Core.perfMonthRange(2026, 11); // 2026-10-29 ~ 2026-11-28

test('AI／人工拆算：AI Robot 大小寫與空白變體算 AI；其他人（含非行政）算人工；排除名單不計', () => {
  for (const n of ['AI Robot', ' ai robot ', 'AI ROBOT', '\tAi RoBoT']) assert.equal(A.isAiRobot(n), true, n);
  for (const n of ['AI Robot2', 'AIRobot', '王小明', '', null]) assert.equal(A.isAiRobot(n), false, String(n));
  const rows = [
    row('object', 'AI Robot', '2026-12-01'),
    row('object', ' ai robot ', '2026-12-02'),
    row('tenant', 'AI ROBOT', '2026-12-03'),
    row('object', '王小明', '2026-12-01'),
    row('tenant', '李小華', '2026-12-04'),
    row('tenant', '外部審核員', '2026-12-05'), // 非行政
    row('object', '駐府甲', '2026-12-05') // 駐府人員：排除
  ];
  const r = compute(rows, DEC);
  assert.ok(r.people.some((p) => p.name === '外部審核員' && p.group === '非行政'));
  assert.ok(!r.people.some((p) => p.name === '駐府甲'));
  const v = A.split(r.people);
  assert.deepEqual(plain(v), {
    obj: { ai: 2, human: 1 },
    tenant: { ai: 1, human: 2 },
    total: { ai: 3, human: 3 }
  });
});

test('物審與房客分項、合計＝物審＋房客；其他項目（預審等）不計入', () => {
  const rows = [
    row('object', 'AI Robot', '2026-12-01'),
    row('object', '王小明', '2026-12-01', '人工審核 → 已生效'),
    row('tenant', '王小明', '2026-12-02'),
    row('tenant', '王小明', '2026-12-02', '未財調 → 已生效'),
    row('contract', '王小明', '2026-12-02', '預審中 → 預審通過')
  ];
  const v = A.split(compute(rows, DEC).people);
  assert.equal(v.obj.ai, 1);
  assert.equal(v.obj.human, 1);
  assert.equal(v.tenant.human, 2);
  assert.equal(v.total.ai, v.obj.ai + v.tenant.ai);
  assert.equal(v.total.human, v.obj.human + v.tenant.human);
});

test('月與週點數和排行榜欄位（counts）一致', () => {
  const rows = [];
  const names = ['AI Robot', '王小明', '李小華', '外部審核員'];
  const days = ['2026-11-29', '2026-11-30', '2026-12-03', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-28'];
  days.forEach((d, i) => names.forEach((n, j) => {
    for (let k = 0; k < ((i + j) % 3) + 1; k++) rows.push(row(k % 2 ? 'tenant' : 'object', n, d));
  }));
  const r = compute(rows, DEC);
  const sum = (people, key, ai) => people.filter((p) => A.isAiRobot(p.name) === ai).reduce((s, p) => s + p.month.counts[key], 0);
  const m = A.split(r.people);
  for (const key of ['obj', 'tenant']) {
    assert.equal(m[key].ai, sum(r.people, key, true));
    assert.equal(m[key].human, sum(r.people, key, false));
  }
  // records 點數加總與 counts 一致（物審／房客每件 1 點）
  for (const p of r.people) {
    for (const key of ['obj', 'tenant']) {
      const pts = p.records.filter((x) => x.item === key).reduce((s, x) => s + x.points, 0);
      assert.equal(pts, p.month.counts[key], `${p.name} ${key}`);
    }
  }
  // 週：與排行榜週檢視（Core.weekRanking → week.counts）一致，且各週加總＝月
  const weeks = Core.perfWeeks(DEC, '2026-12-28');
  const acc = { obj: { ai: 0, human: 0 }, tenant: { ai: 0, human: 0 } };
  for (const w of weeks) {
    const wv = A.split(r.people, w.start, w.end);
    const rank = Core.weekRanking(r.people, w.start, w.end);
    for (const key of ['obj', 'tenant']) {
      const ai = rank.filter((x) => A.isAiRobot(x.person.name)).reduce((s, x) => s + x.week.counts[key], 0);
      const hu = rank.filter((x) => !A.isAiRobot(x.person.name)).reduce((s, x) => s + x.week.counts[key], 0);
      assert.equal(wv[key].ai, ai);
      assert.equal(wv[key].human, hu);
      acc[key].ai += wv[key].ai;
      acc[key].human += wv[key].human;
    }
  }
  assert.deepEqual(acc, plain({ obj: m.obj, tenant: m.tenant }));
});

test('AI 占比；分母 0 顯示「—」且不出現 NaN／Infinity', () => {
  assert.equal(A.share(1, 3), 0.25);
  assert.equal(A.share(0, 0), null);
  assert.equal(A.fmtShare(A.share(1, 3)), '25.0%');
  assert.equal(A.fmtShare(A.share(2, 1)), '66.7%');
  assert.equal(A.fmtShare(A.share(0, 0)), DASH);
  assert.equal(A.fmtShare(NaN), DASH);
  assert.equal(A.fmtShare(Infinity), DASH);
  const periods = A.periods('month', DEC, '', '2026-12-28');
  const html = A.sectionHtml({ view: 'month', item: 'total', rows: A.rows(periods, () => ({ status: 'ok', people: [] })) });
  assert.ok(!/NaN|Infinity/.test(html));
  assert.ok(html.includes(DASH));
});

test('較上期點數增減與占比 pp 變化；第一期顯示「—」', () => {
  assert.equal(A.fmtDelta(3), '+3');
  assert.equal(A.fmtDelta(-2), `${MINUS}2`);
  assert.equal(A.fmtDelta(0), '0');
  assert.equal(A.fmtDelta(null), DASH);
  assert.equal(A.fmtPp(12.345), '+12.3 pp');
  assert.equal(A.fmtPp(-5), `${MINUS}5.0 pp`);
  assert.equal(A.fmtPp(0.01), '0.0 pp');
  assert.equal(A.fmtPp(null), DASH);

  const OCT = Core.perfMonthRange(2026, 10);
  const people = {
    [Core.perfMonthRange(2026, 9).start]: compute([row('object', 'AI Robot', '2026-09-01'), row('object', '王小明', '2026-09-01'), row('object', '王小明', '2026-09-02'), row('object', '王小明', '2026-09-03')], Core.perfMonthRange(2026, 9)).people,
    [OCT.start]: compute([row('object', 'AI Robot', '2026-10-01'), row('object', 'AI Robot', '2026-10-02'), row('object', '王小明', '2026-10-03'), row('object', '王小明', '2026-10-04')], OCT).people,
    [NOV.start]: compute([], NOV).people,
    [DEC.start]: compute([row('tenant', 'AI Robot', '2026-12-01')], DEC).people
  };
  const periods = A.periods('month', DEC, '', '2026-12-28');
  const rows = A.rows(periods, (p) => ({ status: 'ok', people: people[p.month.start] }));
  // 9 月：第一期 → 全部「—」
  assert.equal(rows[0].delta.obj.ai, null);
  assert.equal(rows[0].delta.total.pp, null);
  assert.equal(A.fmtDelta(rows[0].delta.obj.ai), DASH);
  // 10 月：AI 1→2（+1）、人工 3→2（−1）；占比 25%→50%（+25 pp）
  assert.equal(rows[1].delta.obj.ai, 1);
  assert.equal(rows[1].delta.obj.human, -1);
  assert.equal(A.fmtPp(rows[1].delta.obj.pp), '+25.0 pp');
  // 11 月：0／0 → 占比 null → pp「—」；點數仍可算差
  assert.equal(rows[2].share.total, null);
  assert.equal(rows[2].delta.total.pp, null);
  assert.equal(rows[2].delta.obj.ai, -2);
  // 12 月：上期占比無法計算 → pp「—」
  assert.equal(rows[3].share.tenant, 1);
  assert.equal(rows[3].delta.tenant.pp, null);
  assert.equal(rows[3].delta.tenant.ai, 1);
  // 上一期讀取失敗 → 本期較上期全部「—」
  const failRows = A.rows(periods, (p) => (p.month.start === NOV.start ? { status: 'fail', error: 'x' } : { status: 'ok', people: people[p.month.start] }));
  assert.equal(failRows[3].delta.total.ai, null);
  assert.equal(failRows[2].values, null);
});

test('週序列跨業績月時，上一期為上一個業績月的最後一週', () => {
  const periods = A.periods('week', DEC, '2026-11-29', '2026-12-28');
  const idx = periods.findIndex((p) => p.from === '2026-11-29');
  assert.ok(idx > 0);
  assert.equal(periods[idx].current, true);
  assert.equal(idx, periods.length - 1, '所選週為最後一期');
  const prev = periods[idx - 1];
  assert.equal(prev.month.start, NOV.start);
  assert.equal(prev.to, NOV.end, '上一期是 11 月業績月最後一週（截在 11/28）');
  assert.equal(prev.from, '2026-11-23');
  // 數值上的較上期也用這一週
  const rowsAll = [row('object', 'AI Robot', '2026-11-27'), row('object', 'AI Robot', '2026-11-28'), row('object', '王小明', '2026-11-20')];
  const nov = compute(rowsAll, NOV).people;
  const dec = compute([row('object', 'AI Robot', '2026-11-29'), row('object', '王小明', '2026-11-30')], DEC).people;
  const rows = A.rows(periods, (p) => ({ status: 'ok', people: p.month.start === DEC.start ? dec : p.month.start === NOV.start ? nov : [] }));
  const last = rows[rows.length - 1];
  assert.equal(rows[rows.length - 2].values.obj.ai, 2);
  assert.equal(rows[rows.length - 2].values.obj.human, 0);
  assert.equal(last.values.obj.ai, 1);
  assert.equal(last.delta.obj.ai, -1);
  assert.equal(last.delta.obj.pp, 0);
});

test('期別範圍：不列所選期之後的期別；不早於 9 月業績月', () => {
  const months = A.periods('month', NOV, '', '2026-12-28');
  assert.deepEqual(plain(months.map((p) => p.month.month)), [9, 10, 11]);
  assert.equal(months[0].month.start, Core.perfMonthRange(2026, 9).start);
  assert.equal(months.at(-1).current, true);
  assert.equal(months.filter((p) => p.current).length, 1);
  // 跨年
  const jan = A.periods('month', Core.perfMonthRange(2027, 1), '', '2027-01-10');
  assert.deepEqual(plain(jan.map((p) => `${p.month.year}-${p.month.month}`)), ['2026-9', '2026-10', '2026-11', '2026-12', '2027-1']);
  // 早於起算月 → 空
  assert.equal(A.periods('month', Core.perfMonthRange(2026, 8), '', '2026-08-10').length, 0);
  assert.equal(A.monthRanges(Core.perfMonthRange(2026, 8)).length, 0);
  // 週：所選週之後同月已開始的週不列
  const all = Core.perfWeeks(DEC, '2026-12-28');
  const pick = all[1].start;
  const weeks = A.periods('week', DEC, pick, '2026-12-28');
  assert.equal(weeks.at(-1).from, pick);
  assert.ok(!weeks.some((p) => p.month.start === DEC.start && p.from > pick));
  assert.equal(weeks[0].from, Core.perfMonthRange(2026, 9).start, '從 9 月業績月第一週（截在 8/29）開始');
  assert.ok(weeks.every((p) => p.from >= p.month.start && p.to <= p.month.end), '週截在業績月邊界');
  // 週序列無重複、依序
  for (let i = 1; i < weeks.length; i++) assert.ok(weeks[i].from > weeks[i - 1].to);
});

test('HTML 逸出：讀取失敗訊息、停止原因不會注入標籤', () => {
  const periods = A.periods('month', DEC, '', '2026-12-28');
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const rows = A.rows(periods, (p) => (p.month.month === 10 ? { status: 'fail', error: evil } : { status: 'ok', people: [] }));
  const html = A.sectionHtml({ view: 'month', item: 'obj', rows, halted: '<b>HTTP 403</b>' });
  assert.ok(!html.includes('<img'), '錯誤訊息應逸出');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'));
  assert.ok(!html.includes('<b>HTTP 403</b>'));
  assert.ok(html.includes('讀取失敗'));
  assert.equal(A.esc('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
});

test('區塊結構：標題、三張卡、切換鈕、右側 0～100% 獨立縱軸、14 欄、當期標示、統計口徑', () => {
  const periods = A.periods('week', DEC, '2026-12-21', '2026-12-28');
  const dec = compute([row('object', 'AI Robot', '2026-12-23'), row('tenant', '王小明', '2026-12-24'), row('tenant', '王小明', '2026-12-28')], DEC).people;
  const rows = A.rows(periods, (p) => ({ status: 'ok', people: p.month.start === DEC.start ? dec : [] }));
  const html = A.sectionHtml({ view: 'week', item: 'tenant', rows, loading: { done: 1, total: 3 } });
  assert.ok(html.includes('物審／房客：AI 審 vs 人工審點數與變化'));
  assert.ok(html.includes('id="apt-aih"'));
  assert.equal((html.match(/class="apt-aih-card"/g) || []).length, 3);
  assert.ok(html.includes('12/21～12/27'));
  for (const k of ['obj', 'tenant', 'total']) assert.ok(html.includes(`data-aih-item="${k}"`));
  assert.ok(/data-aih-item="tenant"[^>]*aria-selected="true"/.test(html), '保留使用者選擇');
  assert.ok(html.includes('載入歷月資料 1／3…'));
  assert.ok(html.includes('>100%</text>') && html.includes('>0%</text>'), '右側占比軸 0～100%');
  assert.ok(html.includes('apt-aih-cur-tag'));
  assert.ok(html.includes('排序：新 → 舊'));
  assert.ok(html.includes('AI Robot') && html.includes('含行政與非行政') && html.includes('週一～週日'));
  // 每一資料列：1 個期別 th ＋ 14 個 td
  const firstRow = html.split('<tbody>')[1].split('</tr>')[0];
  assert.equal((firstRow.match(/<td/g) || []).length, 14);
  assert.ok(!/NaN|Infinity|undefined/.test(html));
  // 所有 class 新增者皆為 apt-aih- 前綴（沿用 apt-seg、apt-table 等既有 class 除外）
  const classes = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));
  const allowed = new Set(['apt-group-title', 'apt-sub-note', 'apt-loading', 'apt-bad', 'apt-seg', 'apt-seg-item', 'is-active', 'apt-table-wrap', 'apt-table', 'num']);
  for (const c of classes) assert.ok(c.startsWith('apt-aih') || allowed.has(c), `class ${c}`);
});

test('趨勢圖：占比折線用獨立 0～100% 縱軸（點數很大時折線仍在圖內）', () => {
  const periods = A.periods('month', NOV, '', '2026-12-28');
  const mk = (ai, human) => ({ status: 'ok', people: [
    { name: 'AI Robot', month: { counts: { obj: ai, tenant: 0 } } },
    { name: '王小明', month: { counts: { obj: human, tenant: 0 } } }
  ] });
  const src = [mk(900, 100), mk(500, 500), mk(100, 900)];
  const rows = A.rows(periods, (p) => src[p.month.month - 9]);
  const svg = A.chartSvg(rows, 'obj');
  const pts = /<polyline class="apt-aih-line" points="([^"]+)"/.exec(svg)[1].split(' ').map((s) => Number(s.split(',')[1]));
  // 294 高、padT 32、padB 46 → plotH 216；90%、50%、10%
  assert.deepEqual(pts.map((y) => Math.round(y)), [Math.round(32 + 216 * 0.1), Math.round(32 + 216 * 0.5), Math.round(32 + 216 * 0.9)]);
});

/** 週視角 22 期（9 月業績月第一週 8/29 ～ 12/28 當期）的列 */
function weekRows22() {
  const periods = A.periods('week', DEC, '2026-12-28', '2026-12-28');
  // 圖表只讀 period／status／values／share，直接組出（最高 600 點，與實測截圖相同量級）
  const rows = periods.map((period, i) => {
    const ai = 200 + i * 10;
    const human = 600 - i * 10;
    const v = { ai, human };
    const s = ai / (ai + human);
    return { period, status: 'ok', values: { obj: v, tenant: { ai: 0, human: 0 }, total: v }, share: { obj: s, tenant: null, total: s } };
  });
  return { periods, rows };
}

test('第 2 輪：SVG 用 viewBox ＋ width="100%"，不輸出固定像素寬高（不撐出橫向捲動）', () => {
  for (const view of ['month', 'week']) {
    const rows = view === 'week' ? weekRows22().rows : A.rows(A.periods('month', DEC, '', '2026-12-28'), () => ({ status: 'ok', people: [] }));
    const svg = A.chartSvg(rows, 'total');
    const tag = /<svg[^>]*>/.exec(svg)[0];
    assert.ok(/viewBox="0 0 \d+ \d+"/.test(tag), `${view} 有 viewBox`);
    assert.ok(/\swidth="100%"/.test(tag), `${view} width="100%"`);
    assert.ok(!/\swidth="\d+(px)?"/.test(tag), `${view} 不可固定像素寬`);
    assert.ok(!/\sheight="\d+(px)?"/.test(tag), `${view} 不可固定像素高（高度依比例）`);
    // 期數多寡不影響 viewBox 寬（不再是 100 + 期數×64）
    assert.equal(/viewBox="0 0 (\d+)/.exec(tag)[1], '760');
  }
  // 所有圖形元素的 x 都落在 viewBox 內（最右邊的當期也在畫面內）
  const svg = A.chartSvg(weekRows22().rows, 'total');
  const xs = [...svg.matchAll(/\s(?:x|cx|x1|x2)="([\d.]+)"/g)].map((m) => Number(m[1]));
  assert.ok(xs.length > 0 && xs.every((x) => x >= 0 && x <= 760));
  // CSS：圖表不再橫向捲動，SVG 寬 100%、高 auto
  const css = readFileSync(path.join(here, '..', 'css', 'admin-points.css'), 'utf8');
  assert.ok(/\.apt-aih-svg \{[^}]*width: 100%;[^}]*height: auto;/.test(css));
  assert.ok(!/\.apt-aih-chart \{[^}]*overflow-x: auto/.test(css));
});

test('第 2 輪：週視角 22 期 x 軸標籤間隔顯示、含第一期與當期且不重疊；當期標示清楚', () => {
  const { periods, rows } = weekRows22();
  assert.equal(periods.length, 22);
  assert.equal(periods[0].from, '2026-08-29');
  assert.equal(periods.at(-1).from, '2026-12-28');
  assert.equal(periods.at(-1).current, true);
  const svg = A.chartSvg(rows, 'total');
  const labels = [...svg.matchAll(/<text class="apt-aih-axis apt-aih-xlabel( apt-aih-axis--cur)?" x="([\d.]+)"[^>]*>([^<]+)<\/text>/g)]
    .map((m) => ({ cur: !!m[1], x: Number(m[2]), text: m[3] }));
  const texts = labels.map((l) => l.text);
  assert.ok(texts.includes('8/29'), '第一期標籤');
  assert.ok(texts.includes('12/28'), '當期標籤');
  assert.equal(labels.at(-1).text, '12/28');
  assert.equal(labels.filter((l) => l.cur).length, 1);
  assert.ok(labels.find((l) => l.cur).text === '12/28', '當期標籤加強樣式');
  assert.ok(labels.length < 22, '期數多時間隔顯示');
  // 相鄰標籤距離 ≥ 56（手機放大字級 17 時「12/28」約 51 寬，仍不重疊）
  for (let i = 1; i < labels.length; i++) assert.ok(labels[i].x - labels[i - 1].x >= 56, `${labels[i - 1].text}→${labels[i].text}`);
  assert.ok(svg.includes('>當期</text>'));
  assert.equal((svg.match(/class="apt-aih-cur-band"/g) || []).length, 1);
  // 長條、折線仍在：22 期 × 2 條、1 條折線、22 個點
  assert.equal((svg.match(/class="apt-aih-bar-ai"/g) || []).length, 22);
  assert.equal((svg.match(/class="apt-aih-bar-human"/g) || []).length, 22);
  assert.equal((svg.match(/<polyline class="apt-aih-line"/g) || []).length, 1);
  assert.equal((svg.match(/class="apt-aih-dot"/g) || []).length, 22);
  // 月視角期數少：每期都顯示標籤
  const mRows = A.rows(A.periods('month', DEC, '', '2026-12-28'), () => ({ status: 'ok', people: [] }));
  const mTexts = [...A.chartSvg(mRows, 'obj').matchAll(/apt-aih-xlabel[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(mTexts, ['9月', '10月', '11月', '12月']);
  // labelIdx：第一期與最後一期一定在、離第一期太近的省略
  for (let n = 1; n <= 60; n++) {
    const slotW = 660 / n; // viewBox 760 − 左右邊距 100
    const idx = [...A.labelIdx(n, slotW, 56)].sort((a, b) => a - b);
    assert.equal(idx[0], 0, `n=${n} 第一期`);
    assert.equal(idx.at(-1), n - 1, `n=${n} 當期`);
    for (let i = 1; i < idx.length; i++) assert.ok((idx[i] - idx[i - 1]) * slotW >= 56, `n=${n} 不重疊`);
  }
});

test('第 2 輪：左軸標題「點」與最高刻度不重疊，右軸標題與 100% 不重疊', () => {
  const { rows } = weekRows22();
  const svg = A.chartSvg(rows, 'total');
  const title = /<text class="apt-aih-axis-title" x="[\d.]+" y="([\d.]+)"[^>]*>點<\/text>/.exec(svg);
  const pctTitle = /<text class="apt-aih-axis-title apt-aih-axis--pct" x="[\d.]+" y="([\d.]+)"[^>]*>AI 占比<\/text>/.exec(svg);
  assert.ok(title && pctTitle);
  // 左軸最高刻度（數值 600）與右軸 100% 的基線
  const leftTicks = [...svg.matchAll(/<text class="apt-aih-axis" x="42" y="([\d.]+)" text-anchor="end">(\d+)<\/text>/g)].map((m) => ({ y: Number(m[1]), v: Number(m[2]) }));
  const top = leftTicks.reduce((a, b) => (b.v > a.v ? b : a));
  assert.equal(top.v, 600);
  const top100 = Number(/<text class="apt-aih-axis apt-aih-axis--pct" x="[\d.]+" y="([\d.]+)" text-anchor="start">100%<\/text>/.exec(svg)[1]);
  // 字高以手機放大後 17 計：標題基線須比刻度文字頂端（基線 − 17）更高
  assert.ok(Number(title[1]) <= top.y - 17, `點 y=${title[1]} vs 600 y=${top.y}`);
  assert.ok(Number(pctTitle[1]) <= top100 - 17);
});

test('歷月依序讀取：一次一個月；HTTP 403／429／500 立即停止後續、不重試；其他錯誤只標該月', async () => {
  const ranges = [9, 10, 11, 12].map((m) => Core.perfMonthRange(2026, m));
  for (const status of [403, 429, 500]) {
    const calls = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const out = await A.fetchSequential(ranges, async (r) => {
      calls.push(r.month);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((ok) => setTimeout(ok, 2));
      inFlight -= 1;
      if (r.month === 10) {
        const e = new Error(`讀取失敗（HTTP ${status}）`);
        e.status = status;
        throw e;
      }
      return [];
    });
    assert.deepEqual(calls, [9, 10], `HTTP ${status} 後不再讀`);
    assert.equal(maxInFlight, 1, '不平行');
    assert.equal(out.halted, `HTTP ${status}`);
    assert.equal(out.results.get(ranges[1].start).status, 'fail');
    assert.equal(out.results.get(ranges[2].start).status, 'stopped');
    assert.equal(out.results.get(ranges[3].start).status, 'stopped');
  }
  const calls = [];
  const steps = [];
  const out = await A.fetchSequential(ranges, async (r) => {
    calls.push(r.month);
    if (r.month === 10) throw new Error('網路中斷');
    if (r.month === 11) { const e = new Error('x'); e.status = 404; throw e; }
    return [{ name: 'AI Robot' }];
  }, (done, total) => steps.push(`${done}/${total}`));
  assert.deepEqual(calls, [9, 10, 11, 12]);
  assert.equal(out.halted, '');
  assert.deepEqual(steps, ['1/4', '2/4', '3/4', '4/4']);
  assert.equal(out.results.get(ranges[3].start).status, 'ok');
  assert.equal(A.errStatus(new Error('審核時間紀錄讀取失敗（HTTP 429）')), 429);
  assert.equal(A.errStatus({ status: 500 }), 500);
  assert.equal(A.errStatus(new Error('nope')), 0);
});

test('歷月最小組合：只用 audit-log＋人力明細，物審／房客 counts 與帶齊全部來源時相同', () => {
  const F = ['id', 'time', 'type', 'targetId', 'no', 'name', 'status', 'auditor'];
  const t = (d, h) => `${d.replace(/-/g, '/')} ${h}:00:00`;
  const audit = {
    fields: F,
    rows: [
      [1, t('2026-11-02', 10), 'object', 'o1', '', '', '送審中 → 已生效', 'AI Robot'],
      [2, t('2026-11-02', 11), 'object', 'o1', '', '', '人工審核 → 已生效', '王小明'], // 同案件去重
      [3, t('2026-11-03', 10), 'tenant', 't1', '', '', '財調中 → 已生效', '李小華'],
      [4, t('2026-11-03', 11), 'tenant', 't2', '', '', '財調中 → 已生效', '離職者'], // 離職：不計
      [5, t('2026-11-04', 10), 'object', 'o2', '', '', '送審中 → 已生效', '駐府甲'], // 排除
      [6, t('2026-11-05', 10), 'object', 'o3', '', '', '送審中 → 已生效', '外部審核員'],
      [7, t('2026-11-05', 12), 'contract', 'c1', 'L2M104123456', '台北市', '預審中 → 預審通過', '王小明']
    ]
  };
  const sb = { staff: [...STAFF, { name: '離職者', status: '離職', kind: '正職', office: '台北' }], manual: [], opinions: [] };
  const expenses = { fields: ['id', 'date', 'type', 'auditor'], rows: [[1, '2026-11-06', '修繕', '王小明']] };
  const renew = { fields: ['id', 'date', 'contractType', 'auditor', 'time'], rows: [['r1', '2026-11-07', '包租', 'AI Robot', '2026/11/07 10:00:00']] };
  const full = Core.computeMonthFromPayloads({ range: NOV, audit, sb, expenses, renew }).result;
  const min = Core.computeMonthFromPayloads({ range: NOV, audit, sb }).result;
  assert.deepEqual(plain(A.split(min.people)), plain(A.split(full.people)));
  assert.deepEqual(plain(A.split(min.people)), { obj: { ai: 1, human: 1 }, tenant: { ai: 0, human: 1 }, total: { ai: 1, human: 2 } });
  // 週也一致
  for (const w of Core.perfWeeks(NOV)) assert.deepEqual(plain(A.split(min.people, w.start, w.end)), plain(A.split(full.people, w.start, w.end)));
  assert.ok(full.people.find((p) => p.name === 'AI Robot').month.total > min.people.find((p) => p.name === 'AI Robot').month.total, '其他來源只影響其他項目');
});

test('歷月讀取端點：只打 audit-log（唯讀、不帶 refresh=1）', () => {
  const src = readFileSync(path.join(jsDir, 'admin-points.js'), 'utf8');
  const block = src.slice(src.indexOf('async function aihFetchAudit'), src.indexOf('function aihSourceOf'));
  assert.ok(block.includes('/admin-points/audit-log'));
  assert.ok(!/refresh/.test(block.replace(/\/\*\*[^]*?\*\//g, '')), '不帶 refresh');
  assert.ok(!/method:\s*'(POST|PUT|DELETE|PATCH)'/i.test(block), '不做寫入');
  for (const p of ['/admin-points/expenses', '/admin-points/terminations', '/admin-points/renewals', '/admin-points/disable-credits', 'lvr-credits-v2', 'lvr-backfill']) {
    assert.ok(!block.includes(p), `不讀 ${p}`);
  }
  // 歷月只帶 audit＋人力明細（sb）進 Core 共用月計算
  assert.ok(/Core\.computeMonthFromPayloads\(\{ range, audit, sb: sbRaw, extraExcluded: \[\.\.\.excludedStaff\] \}\)/.test(block));
  // T-241 不變式：computePoints 3 處、durationReport 5 處，全部經過 promoteAiRobot
  const cp = [...src.matchAll(/Core\.computePoints\(/g)];
  const dr = [...src.matchAll(/Core\.durationReport\(/g)];
  assert.equal(cp.length, 3);
  assert.equal(dr.length, 5);
  for (const m of [...cp, ...dr]) assert.equal(src.slice(m.index - 'promoteAiRobot('.length, m.index), 'promoteAiRobot(');
  // renderMonth 本體不含新報表（新報表在 render() 內另外附加）
  const rm = src.slice(src.indexOf('function renderMonth()'), src.indexOf('function monthTable('));
  assert.ok(!/aih/.test(rm));
  assert.ok(/setAptBodyHtml\(box, renderMonth\(\)\);\s*\n\s*\/\*[^*]*\*\/\s*\n\s*if \(state\.tab === 'month'\) aihAppend\(box\);/.test(src));
});

/* 與 repo 的 admin-points-week-view／t241 測試相同的沙盒：抽出 tallyCells … pointDetail 區塊執行 renderMonth */
function fnSrc(src, name) {
  const start = src.indexOf(`\n  function ${name}(`);
  assert.ok(start >= 0, `找不到 function ${name}`);
  return src.slice(start, src.indexOf('\n  }\n', start) + 5);
}
function lineSrc(src, prefix) {
  const start = src.indexOf(`\n  ${prefix}`);
  assert.ok(start >= 0, `找不到 ${prefix}`);
  return src.slice(start, src.indexOf('\n', start + 1) + 1);
}
function buildRenderMonth(src, state) {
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
    'const canSee = () => true;',
    block,
    'return renderMonth;'
  ].join('\n');
  // eslint-disable-next-line no-new-func
  return new Function('Core', 'state', code)(Core, state);
}

test('renderMonth（月／週）照常執行，輸出不含新報表；新報表只由 render() 在點數月累計頁籤附加', () => {
  const src = readFileSync(path.join(jsDir, 'admin-points.js'), 'utf8');
  const rows = [row('object', 'AI Robot', '2026-11-03'), row('tenant', '王小明', '2026-11-04'), row('object', '外部審核員', '2026-11-05')];
  const result = compute(rows, NOV);
  const sb = { staff: STAFF.filter((s) => s.office !== '駐府人員'), manual: [], opinions: [] };
  for (const extra of [{ monthView: 'month' }, { monthView: 'week', monthWeek: Core.perfWeeks(NOV)[1].start }]) {
    const st = { result, sb, meta: { range: NOV }, tab: 'month', monthWeek: '', nonAdminOpen: true, openPoint: '', ...extra };
    const html = buildRenderMonth(src, st)();
    assert.ok(html.includes('apt-month-table'));
    assert.ok(!html.includes('apt-aih'), '排行榜 HTML 不含新報表');
  }
  // render()：只有 state.tab === 'month' 走 aihAppend
  const r = src.slice(src.indexOf('\n  function render() {'), src.indexOf("$('apt-warnings').innerHTML = renderWarnings();"));
  assert.equal((r.match(/aihAppend\(/g) || []).length, 1);
  assert.ok(r.includes("if (state.tab === 'month') aihAppend(box);"));
});
