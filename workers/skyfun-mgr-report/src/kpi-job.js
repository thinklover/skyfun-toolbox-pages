/**
 * 租管師績效中心「各地區 KPI」快照：每天排程自動重算（不再人工重建＋重新部署）。
 *
 * 排程流程（接在 mgr-report 每天 08:00 的更新鏈上，用同一個 cron，不新增 cron）：
 *   contracts → kpiFetch → kpiCompute → staff → renewals → arrears → match → done
 *   kpiFetch   ：登入公司系統，抓「續約清單」（業務支援管理部，約 4 個月、每月 1 頁）＋引擎月份（10 月）的續約明細，只留計算用欄位寫入 KV。
 *   kpiCompute ：不連公司系統。讀 KV 裡今天剛更新好的合約＋管報補充資料＋kpiFetch 暫存，用管報同一套引擎重算，寫入 KV 快照。
 * 失敗一律保留上一版快照；遇到 403／429／5xx 立刻停止，當天不重試（隔天排程再來）。
 *
 * KV key（都在既有的 MGR_REPORT_KV，不新增 namespace）：
 *   mgr-report:kpi:official  續約清單精簡檔（暫存，每次覆寫）
 *   mgr-report:kpi:snapshot  最新快照（頁面讀這個）
 *   mgr-report:kpi:status    最近一次執行結果（成功／失敗原因、耗時、抓取量）
 */
import { buildKpiSnapshot, slimContract, makeInterner } from './kpi-snapshot.js';
import { slimRenewal } from './renew-fetch.js';

var ORIGIN = 'https://skyfunsystem.com';
export var KPI_KEY = {
  official: 'mgr-report:kpi:official',
  snapshot: 'mgr-report:kpi:snapshot',
  status: 'mgr-report:kpi:status'
};

/** 續約清單原始列只留這些欄位（原始列含房東／房客姓名、電話、銀行帳號，不可進 KV）。 */
var OFFICIAL_KEEP = ['id', 'contractId', 'matchNo', 'renewalStatus', 'renewalStatusRaw', 'entrustType', 'caseType',
  'leaseStart', 'leaseEnd', 'rentAddress', 'objectCity', 'registerCity', 'escrowOffice'];

function envNum(env, name, fallback) {
  var n = Number(env && env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function taipeiYM(when) {
  var t = new Date(when.getTime() + 8 * 3600 * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1 };
}

/** 要抓哪幾個月的續約清單：從 KPI_OFFICIAL_FROM（預設 2026-11，與現行快照一致）到「當月＋2」（領先次次月），最多 8 個月。 */
export function officialMonths(env, when, year) {
  var from = String((env && env.KPI_OFFICIAL_FROM) || '2026-11').split('-');
  var fy = Number(from[0]) || 2026, fm = Number(from[1]) || 11;
  var now = taipeiYM(when);
  var last = Math.min(year * 12 + 12 + 2, now.y * 12 + now.m + 2);
  var list = [];
  for (var idx = fy * 12 + fm; idx <= last && list.length < 8; idx++) {
    var y = Math.floor((idx - 1) / 12), m = ((idx - 1) % 12) + 1;
    list.push({ y: y, m: m, roc: y - 1911 });
  }
  return list;
}

/** 沒有「續約清單」的月份（KPI_FROM_MONTH 到續約清單起算月的前一個月，預設只有 10 月）仍走管報引擎，引擎要吃這幾個月、全處別的續約明細。 */
export function engineMonths(env, year) {
  var from = String((env && env.KPI_OFFICIAL_FROM) || '2026-11').split('-');
  var oi = (Number(from[0]) || 2026) * 12 + (Number(from[1]) || 11);
  var fi = year * 12 + envNum(env, 'KPI_FROM_MONTH', 10);
  var list = [];
  for (var idx = fi; idx < oi && list.length < 6; idx++) {
    var y = Math.floor((idx - 1) / 12), m = ((idx - 1) % 12) + 1;
    list.push({ y: y, m: m, roc: y - 1911 });
  }
  return list;
}

function lastDay(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function p2(n) { return String(n).padStart(2, '0'); }

/** 讀回應；遇到 403／429／5xx 丟 stop 錯誤（呼叫端不重試）。 */
function checkRes(res, label) {
  if (res.status === 403 || res.status === 429 || res.status >= 500) {
    var e = new Error('公司系統回應 HTTP ' + res.status + '（' + label + '），已停止，不重試');
    e.stop = true;
    throw e;
  }
  if (!res.ok) throw new Error('公司系統回應 HTTP ' + res.status + '（' + label + '）');
}

/**
 * 抓續約清單。deps：{ login(env), skyfunFetch(jar,url,opts), sleep(ms) }
 * 流量：登入 3 次 + 處別 1 次 + 每月 1 頁（每頁最多 300 列、約 250 KB），4 個月合計約 1.1 MB；每次請求間隔 KPI_GAP_MS（預設 1500 ms）。
 */
export async function fetchOfficial(env, deps, when, year) {
  var gap = envNum(env, 'KPI_GAP_MS', 1500);
  var maxPages = envNum(env, 'KPI_MAX_PAGES', 4);
  var months = officialMonths(env, when, year);
  var calls = 0, bytes = 0;
  var jar = await deps.login(env);
  calls += 3;
  await deps.sleep(gap);
  var offRes = await deps.skyfunFetch(jar, ORIGIN + '/BranchOffice/GetBranchOffices', {
    method: 'GET',
    headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: ORIGIN + '/Renewal/Renewal_Index' }
  });
  calls += 1;
  checkRes(offRes, '處別清單');
  var offData = await offRes.json().catch(function () { return null; });
  var offices = (offData && offData.data) || [];
  var hit = offices.filter(function (o) { return String(o && o.name || '').indexOf('業務支援') >= 0; })[0];
  if (!hit || !hit.code) throw new Error('處別清單找不到「業務支援管理部」，不猜代碼，已停止');
  var out = {};
  for (var i = 0; i < months.length; i++) {
    var mo = months[i];
    var rows = [], page = 1, total = 0;
    while (page <= maxPages) {
      await deps.sleep(gap);
      var res = await deps.skyfunFetch(jar, ORIGIN + '/Renewal/SearchRenewals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: ORIGIN + '/Renewal/Renewal_Index' },
        body: JSON.stringify({
          escrowOfficeName: hit.code,
          leaseEndStart: mo.roc + '/' + p2(mo.m) + '/01',
          leaseEndEnd: mo.roc + '/' + p2(mo.m) + '/' + p2(lastDay(mo.y, mo.m)),
          page: page, pageSize: 300
        })
      });
      calls += 1;
      checkRes(res, '續約清單 ' + mo.roc + '/' + mo.m);
      var text = await res.text();
      bytes += text.length;
      var d = null;
      try { d = JSON.parse(text); } catch (e) { d = null; }
      if (!d || d.success === false) throw new Error('續約清單回傳格式錯誤（' + mo.roc + '/' + mo.m + '）');
      var list = Array.isArray(d.data) ? d.data : [];
      total = Number(d.totalCount) || 0;
      for (var k = 0; k < list.length; k++) {
        var raw = list[k], s = {};
        for (var f = 0; f < OFFICIAL_KEEP.length; f++) { var key = OFFICIAL_KEEP[f]; if (raw[key] !== undefined) s[key] = raw[key]; }
        rows.push(s);
      }
      if (list.length < 300 || rows.length >= total) break;
      page += 1;
    }
    /* 只收完整的月份：列數必須等於系統回報的總數，且不是空的；否則整批放棄、保留上一版快照 */
    if (!rows.length || rows.length !== total) throw new Error('續約清單 ' + mo.roc + '/' + mo.m + ' 列數不完整（' + rows.length + '／' + total + '），已放棄');
    out[mo.roc + '-' + mo.m] = { total: total, rows: rows };
  }
  /* 引擎月份的續約明細（全處別、精簡欄位）。KPI 因此不再依賴「續約明細」階段的全量資料。 */
  var engine = {};
  var emonths = engineMonths(env, year);
  for (var e = 0; e < emonths.length; e++) {
    var em = emonths[e];
    var erows = [], epage = 1, etotal = 0;
    while (epage <= maxPages) {
      await deps.sleep(gap);
      var eres = await deps.skyfunFetch(jar, ORIGIN + '/Renewal/SearchRenewals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: ORIGIN + '/Renewal/Renewal_Index' },
        body: JSON.stringify({
          leaseEndStart: em.roc + '/' + p2(em.m) + '/01',
          leaseEndEnd: em.roc + '/' + p2(em.m) + '/' + p2(lastDay(em.y, em.m)),
          page: epage, pageSize: 300
        })
      });
      calls += 1;
      checkRes(eres, '續約明細 ' + em.roc + '/' + em.m);
      var etext = await eres.text();
      bytes += etext.length;
      var ed = null;
      try { ed = JSON.parse(etext); } catch (x) { ed = null; }
      if (!ed || ed.success === false) throw new Error('續約明細回傳格式錯誤（' + em.roc + '/' + em.m + '）');
      var elist = Array.isArray(ed.data) ? ed.data : [];
      etotal = Number(ed.totalCount) || 0;
      for (var q = 0; q < elist.length; q++) erows.push(slimRenewal(elist[q]));
      if (elist.length < 300 || erows.length >= etotal) break;
      epage += 1;
    }
    if (erows.length !== etotal) throw new Error('續約明細 ' + em.roc + '/' + em.m + ' 列數不完整（' + erows.length + '／' + etotal + '），已放棄');
    engine[em.roc + '-' + em.m] = { total: etotal, rows: erows };
  }
  return { official: out, engine: engine, calls: calls, bytes: bytes, months: months.map(function (x) { return x.roc + '-' + x.m; }) };
}

/** 讀 KV 裡的合約／管報補充資料／續約，邊讀邊精簡＋共用字串。deps：{ kvGet, partKey, extraPartKey, KEY } */
async function readInputs(env, deps, off) {
  var K = deps.KEY;
  var meta = await deps.kvGet(env, K.meta);
  if (!meta || !meta.parts) throw new Error('KV 沒有合約資料');
  var I = makeInterner();
  var rows = [];
  for (var i = 0; i < meta.parts; i++) {
    var part = await deps.kvGet(env, deps.partKey(meta.version, i));
    if (!Array.isArray(part)) throw new Error('合約分段 ' + i + ' 讀不到');
    for (var a = 0; a < part.length; a++) rows.push(I(slimContract(part[a])));
    part = null;
  }
  var xm = await deps.kvGet(env, K.extraMeta);
  var ex = [];
  if (xm && xm.parts) {
    for (var j = 0; j < xm.parts; j++) {
      var xp = await deps.kvGet(env, deps.extraPartKey(xm.version, j));
      if (!Array.isArray(xp)) throw new Error('管報補充分段 ' + j + ' 讀不到');
      for (var b = 0; b < xp.length; b++) ex.push(I(xp[b]));
      xp = null;
    }
  }
  var ren;
  if (off && off.engine) {
    /* 引擎月份的續約明細由 kpiFetch 自己抓（不依賴續約明細階段的 KV） */
    var erows = [];
    Object.keys(off.engine).forEach(function (k) { off.engine[k].rows.forEach(function (r) { erows.push(r); }); });
    ren = { fetchedAt: off.fetchedAt, n: erows.length, st: {}, rows: erows };
  } else {
    ren = await deps.kvGet(env, K.renewals);
    if (!ren || !Array.isArray(ren.rows)) throw new Error('KV 沒有續約明細');
  }
  for (var c = 0; c < ren.rows.length; c++) I(ren.rows[c]);
  var arr = await deps.kvGet(env, K.arrears);
  return { meta: meta, rows: rows, ex: ex, ren: ren, arr: arr || { rows: [] } };
}

/** 重算並寫入快照。不碰公司系統。 */
export async function computeAndStore(env, deps, when, year) {
  var t0 = Date.now();
  var off = await deps.kvGet(env, KPI_KEY.official);
  if (!off || !off.official) throw new Error('沒有續約清單暫存檔，無法計算');
  var inp = await readInputs(env, deps, off);
  var snap = buildKpiSnapshot({
    rows: inp.rows, ex: inp.ex, ren: inp.ren, arr: inp.arr, official: off.official,
    contractsMeta: inp.meta, year: year, fromMonth: envNum(env, 'KPI_FROM_MONTH', 10)
  });
  /* 安全檢查：結構不對、或 12 月全區應續約為 0，都不覆蓋上一版 */
  var ym = snap && snap.months && snap.months[year + '-12'];
  var base = ym && ym.all && ym.all.month;
  if (!base || !(base.den > 0)) throw new Error('計算結果異常（12 月全區應續約為 0），不覆蓋上一版');
  snap.officialFetchedAt = off.fetchedAt;
  snap.officialMonths = Object.keys(off.official);
  snap.generatedBy = 'skyfun-mgr-report 排程';
  await deps.kvPut(env, KPI_KEY.snapshot, snap);
  return { ms: Date.now() - t0, rows: inp.rows.length, extra: inp.ex.length, renewals: inp.ren.rows.length };
}

export async function readSnapshot(env, deps) {
  return await deps.kvGet(env, KPI_KEY.snapshot);
}

/**
 * 排程鏈上的兩個步驟。build.phase：'kpiFetch' → 'kpiCompute' → build.kpiAfter（預設 'match'）。
 * 任何失敗都記進 status、保留上一版快照，並直接往下走，不重試。
 */
export async function advanceKpi(env, deps, build, when) {
  var year = envNum(env, 'KPI_YEAR', taipeiYM(when).y);
  var status = (await deps.kvGet(env, KPI_KEY.status)) || {};
  var next = build.kpiAfter || 'match';
  if (String(env.KPI_ENABLED || '').toLowerCase() === 'off') {
    build.phase = next; build.kpiDone = 'disabled';
    return;
  }
  if (build.phase === 'kpiFetch') {
    var t0 = Date.now();
    try {
      var got = await fetchOfficial(env, deps, when, year);
      await deps.kvPut(env, KPI_KEY.official, { fetchedAt: new Date().toISOString(), official: got.official, engine: got.engine });
      status = Object.assign({}, status, { fetch: { ok: true, at: new Date().toISOString(), ms: Date.now() - t0, calls: got.calls, bytes: got.bytes, months: got.months } });
      build.phase = 'kpiCompute';
      build.kpiTry = 0;
    } catch (err) {
      status = Object.assign({}, status, { fetch: { ok: false, at: new Date().toISOString(), error: String(err && err.message || err), stopped: !!(err && err.stop) } });
      build.phase = next; build.kpiDone = 'fetch-failed';
      deps.logPhase('kpi', { done: false, stage: 'fetch', error: status.fetch.error });
    }
    await deps.kvPut(env, KPI_KEY.status, status);
    return;
  }
  /* kpiCompute：先把嘗試次數存起來（萬一記憶體爆掉整個被砍，下一輪不會無限重算） */
  build.kpiTry = (build.kpiTry || 0) + 1;
  if (build.kpiTry > 2) {
    status = Object.assign({}, status, { compute: { ok: false, at: new Date().toISOString(), error: '連續 2 次計算沒有完成（可能記憶體或 CPU 不足），已放棄，保留上一版快照' } });
    build.phase = next; build.kpiDone = 'compute-failed';
    await deps.kvPut(env, KPI_KEY.status, status);
    return;
  }
  await deps.kvPut(env, deps.KEY.build, build);
  try {
    var r = await computeAndStore(env, deps, when, year);
    status = Object.assign({}, status, { compute: Object.assign({ ok: true, at: new Date().toISOString() }, r) });
    build.phase = next; build.kpiDone = 'ok';
    deps.logPhase('kpi', { done: true, ms: r.ms });
  } catch (err2) {
    status = Object.assign({}, status, { compute: { ok: false, at: new Date().toISOString(), error: String(err2 && err2.message || err2) } });
    build.phase = next; build.kpiDone = 'compute-failed';
    deps.logPhase('kpi', { done: false, stage: 'compute', error: status.compute.error });
  }
  await deps.kvPut(env, KPI_KEY.status, status);
}
