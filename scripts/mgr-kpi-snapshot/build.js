#!/usr/bin/env node
/**
 * 以「管報」(mgr-report/app.js) 的原始計算引擎，產出租管部「各地區 KPI」要用的管報數字快照。
 * 用法：NODE_PATH=<含 jsdom 的 node_modules> node scripts/mgr-kpi-snapshot/build.js <dump-dir> <year> <out.json>
 * 做法：在 jsdom 內載入 mgr-report/app.js + KV 資料，直接呼叫 管報 自己的函式（rnMonthPack／rnMonthConv），
 *       不重寫公式，因此同一個月份／地區的數字與管報畫面一致。輸出只含彙總數字，不含個資。
 */
const fs = require('fs'); const path = require('path'); const { JSDOM } = require('jsdom');
const [DUMP, YEAR_S, OUT] = process.argv.slice(2);
if (!DUMP || !OUT) { console.error('usage: build.js <dump-dir> <year> <out.json>'); process.exit(2); }
const YEAR = Number(YEAR_S) || new Date().getFullYear();
const R = path.join(__dirname, '..', '..', 'mgr-report') + '/';
const rd = f => JSON.parse(fs.readFileSync(path.join(DUMP, f), 'utf8'));
const meta = rd('meta.json'), xm = rd('extrameta.json');
const html = fs.readFileSync(R + 'index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const w = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://example.com/mgr-report/' }).window;
let rows = []; for (let i = 0; i < meta.parts; i++) rows = rows.concat(rd('c' + i + '.json'));
let ex = []; for (let i = 0; i < xm.parts; i++) ex = ex.concat(rd('x' + i + '.json'));
const ren = rd('renewals.json'), arr = rd('arrears.json');
const idClass = {}, nlClass = {};
rows.forEach(r => { if (r.id == null) return; if (r.i) idClass[r.id] = r.i; if (r.nl != null && r.nl !== '') nlClass[r.id] = r.nl; });
Object.assign(w, {
  CONTRACTS: rows, RENEWALS: { fetchedAt: ren.fetchedAt, n: ren.rows.length, st: ren.st, rows: ren.rows },
  MATCH_EXTRA: { rows: ex, n: ex.length }, ARREARS: { fetchedAt: arr.fetchedAt, rows: arr.rows || [] },
  STAFF_HR: { staff: [] }, STAFF_META: { staff: [] }, MATCH_ROWS: [], ID_CLASS: idClass, NL_CLASS: nlClass,
  DASH_LOOKUP: { owners: {}, settlement: {}, targets: [] }, DASH_FORECAST: { rows: [] },
  MGR_REPORT_STAMP: '', MGR_REPORT_NOTICES: '', Chart: function () {}, html2canvas: function () {}
});
let src = fs.readFileSync(R + 'app.js', 'utf8');
const idx = src.lastIndexOf('})();');
src = src.slice(0, idx) + '\nwindow.__gt={rnMonthPack,rnMonthConv,rnFinishPack,uniqueByRnAddr,state,CASE_LEAVES};\n' + src.slice(idx);
w.eval(src);
const g = w.__gt; if (!g) { console.error('管報 engine failed to load'); process.exit(3); }
// 管報 的「案件類型」是畫面篩選（預設只有新媒合）；續約率要看全部到期案件，所以用「全部案件類型」
g.state.types = [...g.CASE_LEAVES];
const REGION_CITIES = {
  all: null, tpe: ['臺北市'], ntpc: ['新北市'], tyn: ['桃園市'], txg: ['臺中市'], chw: ['彰化縣'],
  nan: ['南投縣'], cyi: ['嘉義市', '嘉義縣'], tnn: ['臺南市'], khh: ['高雄市']
};
const byId = a => { const m = new Map(); a.forEach(r => m.set(r.id, r)); return [...m.values()]; };
function setOf(city) { const s = new Set(['業務支援管理部']); if (city) s.supportCity = city; return s; }
function pack(y, m, metric, cities) {
  const due = [], keep = [], valid = [];
  (cities || [null]).forEach(c => {
    const p = g.rnMonthPack(y, m, metric, setOf(c));
    due.push(...(p.dueRows || [])); keep.push(...(p.keepRows || [])); valid.push(...(p.validRows || []));
  });
  const p = g.rnFinishPack(byId(due), byId(keep), byId(valid));
  return { num: p.num, den: p.den, due: p.due, done: p.done, keep: p.keep, valid: p.valid, rate: p.den ? p.num / p.den : null };
}
function conv(y, m, cities, monthDue) {
  const due = [], toLease = [];
  (cities || [null]).forEach(c => {
    const p = g.rnMonthConv(y, m, 'month', setOf(c));
    due.push(...(p.dueRows || [])); toLease.push(...(p.toLeaseRows || []));
  });
  // 管報 的 rnConvFromMap 在「單一城市」時 due 會因續約列沒有城市欄而被濾成 0（全區則正常、且等於當月應續約件數），
  // 所以分母一律用同範圍的「當月應續約件數＋包租應存續」＝rnMonthPack 的 den（全區時與 管報 續約代轉包的 due 完全相同）。
  const d = monthDue, t = g.uniqueByRnAddr(toLease).length;
  return { due: d, toLease: t, rate: d ? t / d : null, mgrDueRaw: g.uniqueByRnAddr(due).length };
}
function shiftYM(y, m, d) {
  let mm = m + d, yy = y;
  while (mm > 12) { mm -= 12; yy += 1; }
  while (mm < 1) { mm += 12; yy -= 1; }
  return [yy, mm];
}
const months = {};
for (let m = 1; m <= 12; m++) {
  const id = YEAR + '-' + String(m).padStart(2, '0'); months[id] = {};
  const y1m = shiftYM(YEAR, m, 1), y2m = shiftYM(YEAR, m, 2);
  Object.keys(REGION_CITIES).forEach(rid => {
    const cs = REGION_CITIES[rid];
    const mp = pack(YEAR, m, 'month', cs);
    /* 領先續約率＝目標到期月（次月／次次月）當月的已續約／應續約，分子分母都加續存包租；不再用 12 個月滾動窗 */
    months[id][rid] = {
      month: mp,
      lead1: pack(y1m[0], y1m[1], 'month', cs),
      lead2: pack(y2m[0], y2m[1], 'month', cs),
      conv: conv(YEAR, m, cs, mp.den)
    };
  });
  process.stderr.write(id + ' ');
}
const snap = {
  source: '管報 mgr-report/app.js（rnMonthPack 當月公式；領先＝次月／次次月單月，非 12 個月窗）', scope: '業務支援管理部（支援:城市）／全部案件類型',
  generatedAt: new Date().toISOString(), contractsFetchedAt: meta.fetchedAt, renewalsFetchedAt: ren.fetchedAt,
  defs: {
    month: '當月續約率＝(已續約＋包租有效)／(應續約＋包租應存續)，迄日在該月、同址去重、排除已停用／已刪除',
    lead1: '領先續約率_次月＝目標到期月（查詢月＋1）的 (已續約＋包租有效)／(應續約＋包租應存續)；續存包租＝管報包租應存續／包租有效',
    lead2: '領先續約率_次次月＝同上，目標到期月為查詢月＋2',
    conv: '續轉包率＝代管轉包租簽約件數(起租日在該月)／該月應續約件數(管報續約代轉包 toLease／due)'
  }, year: YEAR, months
};
fs.writeFileSync(OUT, JSON.stringify(snap));
console.error('\nwrote', OUT);
