/**
 * 各地區 KPI 快照（租管師績效中心）：在 Worker 內用「管報」同一套引擎重算。
 * 算法不在這裡寫：kpi-core.generated.js、kpi-engine.generated.js 是由 scripts/mgr-kpi-snapshot/gen-worker.js
 * 從 build.js 與 mgr-report/app.js 產生，所以與手動重建（build.js）同一套數字。
 * 這支只負責：組輸入（精簡欄位以省記憶體）、假的 DOM（引擎在畫面渲染之前就回傳，不會真的用到）、輸出整理。
 */
import { createEngine } from './kpi-engine.generated.js';
import { computeSnapshot } from './kpi-core.generated.js';

/** 引擎與計算核心用得到的合約欄位（slim() 的欄位；其餘不留，省記憶體）。 */
var CONTRACT_KEEP = ['id', 'st', 'ct', 'ft', 'so', 'sl', 'city', 'p', 'ls', 'le', 'ad', 'n', 'rel', 'addr', 'i', 'nl'];

/** 重複很多的短字串（狀態、日期、處別…）共用同一份，記憶體約省一半（Worker 上限 128 MB）。 */
var UNIQUE_KEYS = { id: 1, cid: 1, n: 1, rel: 1, addr: 1, ad: 0 };
export function makeInterner() {
  var pool = new Map();
  return function (row) {
    for (var k in row) {
      var v = row[k];
      if (typeof v !== 'string' || UNIQUE_KEYS[k] === 1 || v.length > 40) continue;
      var c = pool.get(v);
      if (c === undefined) pool.set(v, v); else row[k] = c;
    }
    return row;
  };
}

export function slimContract(r) {
  var o = {};
  for (var i = 0; i < CONTRACT_KEEP.length; i++) { var k = CONTRACT_KEEP[i]; if (r[k] !== undefined) o[k] = r[k]; }
  return o;
}

function makeStub() {
  var stub;
  var handler = {
    get: function (t, p) {
      if (p === Symbol.toPrimitive) return function () { return ''; };
      if (p === Symbol.iterator) return function () { return [][Symbol.iterator](); };
      if (p === 'then') return undefined;
      if (p === 'length') return 0;
      return stub;
    },
    set: function () { return true; },
    apply: function () { return stub; },
    construct: function () { return stub; }
  };
  stub = new Proxy(function () {}, handler);
  return stub;
}

/**
 * inputs: { rows(合約，已精簡), ren(KV renewals), arr(KV arrears), official({'115-12':{rows}}), contractsMeta, year, log }
 * 回傳快照物件（與 build.js 輸出同一結構）。
 */
export function buildKpiSnapshot(inputs) {
  var rows = inputs.rows, ex = inputs.ex || [], ren = inputs.ren, arr = inputs.arr || { rows: [] };
  var idClass = {}, nlClass = {};
  rows.forEach(function (r) {
    if (r.id == null) return;
    if (r.i) idClass[r.id] = r.i;
    if (r.nl != null && r.nl !== '') nlClass[r.id] = r.nl;
  });
  var stub = makeStub();
  var win = {
    CONTRACTS: rows,
    RENEWALS: { fetchedAt: ren.fetchedAt, n: ren.rows.length, st: ren.st, rows: ren.rows },
    MATCH_EXTRA: { rows: ex, n: ex.length }, ARREARS: { fetchedAt: arr.fetchedAt, rows: arr.rows || [] },
    STAFF_HR: { staff: [] }, STAFF_META: { staff: [] }, MATCH_ROWS: [], ID_CLASS: idClass, NL_CLASS: nlClass,
    DASH_LOOKUP: { owners: {}, settlement: {}, targets: [] }, DASH_FORECAST: { rows: [] },
    MGR_REPORT_STAMP: '', MGR_REPORT_NOTICES: ''
  };
  var location = { href: 'https://example.com/mgr-report/', search: '', hash: '', pathname: '/mgr-report/', origin: 'https://example.com' };
  var g = createEngine(win, stub, stub, location, function () {}, function () {}, function () {});
  if (!g) throw new Error('管報 engine failed to load');
  var abn = new Set();
  return computeSnapshot({
    g: g, YEAR: inputs.year, OFFICIAL: inputs.official || null, ABNORMAL_YES: inputs.abnormalYes || abn,
    ex: ex, meta: inputs.contractsMeta || {}, ren: ren, log: inputs.log, fromMonth: inputs.fromMonth
  });
}
