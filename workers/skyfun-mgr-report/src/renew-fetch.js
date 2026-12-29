/**
 * 續約明細（Renewal/SearchRenewals）減量抓取。
 *
 * 以前：每天從頭到尾全量抓（約 3 萬筆、103 頁、約 50 分鐘、約 52 MB）。
 * 現在：只抓「視窗」＋「輪替」的月份（以租約迄日 leaseEndStart／leaseEndEnd 篩選，公司系統原生支援），其餘沿用 KV 舊資料：
 *   視窗：當月前 RENEW_WINDOW_BEFORE（預設 3）個月～後 RENEW_WINDOW_AFTER（預設 3）個月，每天都抓（狀態每天在變）。
 *   輪替：視窗以外的月份分成 7 組，每天抓其中 1 組，所以每個月份最久 7 天內一定會重抓一次（補漏、改日期、被刪除的列）。
 *   範圍：租約迄日 RENEW_LE_FROM（預設 113/01，與合約抓取的近三年一致）～RENEW_LE_TO（預設 120/12）；更早的列不再保存。
 * 任何一段抓不完整（列數 ≠ 系統回報總數）、遇到 403／429／5xx，整批放棄、保留上一版，當天不重試。
 * RENEW_MODE=legacy 可立即退回舊的全量抓法（kill switch）；沒有舊資料時自動做一次範圍內全量。
 */

/** 續約明細原始列 → KV 精簡列（與原 advanceRenewals 同欄位）。 */
export function slimRenewal(raw) {
  var st = String(raw.renewalStatus || raw.applyStatus || raw.status || '');
  return {
    id: raw.id,
    cid: raw.contractId || raw.contratId || null,
    st: st,
    raw: raw.renewalStatus || raw.status || '',
    ct: raw.contratType || raw.contractType || raw.entrustType || '',
    ft: raw.contratFromType || raw.caseType || '',
    ag: raw.sales || raw.agentName || raw.business || '',
    of: raw.salesOffice || raw.branchOfficeName || raw.escrowOfficeName || '',
    ls: raw.leaseStart || '',
    le: raw.leaseEnd || '',
    n: raw.matchNo || '',
    /* T-263：公司系統續約明細的代管營業處／租賃縣市／租賃地址（管報續約歸屬用） */
    eo: rnStr(raw.escrowOffice),
    oc: rnStr(raw.objectCity),
    ra: rnStr(raw.rentAddress)
  };
}

function rnStr(v) { return v == null ? '' : String(v).trim(); }

/** '115/03/05' → 11503；空或格式不對 → 0 */
export function ymNum(roc) {
  var m = String(roc || '').match(/^(\d+)\/(\d+)/);
  return m ? Number(m[1]) * 100 + Number(m[2]) : 0;
}

function p2(n) { return String(n).padStart(2, '0'); }
function rocParts(s, dflt) {
  var m = String(s || dflt).split('/');
  return { y: Number(m[0]), m: Number(m[1]) };
}
function idxOf(y, m) { return y * 12 + (m - 1); }
function fromIdx(i) { return { y: Math.floor(i / 12), m: (i % 12) + 1 }; }
function lastDayOfRoc(y, m) { return new Date(Date.UTC(y + 1911, m, 0)).getUTCDate(); }

function envNum(env, name, fallback) {
  var n = Number(env && env[name]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** 台北現在的民國年月與「天序號」（輪替用，每天 +1）。 */
export function taipeiRoc(when) {
  var t = new Date(when.getTime() + 8 * 3600 * 1000);
  return { y: t.getUTCFullYear() - 1911, m: t.getUTCMonth() + 1, day: Math.floor(t.getTime() / 86400000) };
}

/**
 * 今天要抓哪些租約迄日區間。
 * existingCount＝KV 目前的續約筆數（0＝沒有舊資料→範圍內全量）。
 * 回傳 { mode, ranges:[{s,e,label,months}], universe:{from,to}, window:{from,to} }；s／e 是 'YYY/MM/DD'。
 */
export function planRenewRanges(env, when, existingCount) {
  var floor = rocParts(env && env.RENEW_LE_FROM, '113/01');
  /* 上限預設＝今年起第 3 年底（三年期約最晚到那時迄租），避免對空的未來月份發請求 */
  var ceil = rocParts(env && env.RENEW_LE_TO, (taipeiRoc(when).y + 3) + '/12');
  var fi = idxOf(floor.y, floor.m), ci = idxOf(ceil.y, ceil.m);
  var mk = function (a, b) {
    var A = fromIdx(a), B = fromIdx(b);
    return { s: A.y + '/' + p2(A.m) + '/01', e: B.y + '/' + p2(B.m) + '/' + p2(lastDayOfRoc(B.y, B.m)), label: A.y + '/' + p2(A.m) + (a === b ? '' : '~' + B.y + '/' + p2(B.m)), months: b - a + 1 };
  };
  var floorNum = floor.y * 100 + floor.m;
  var universe = { from: fi, to: ci };
  if (!existingCount || String(env && env.RENEW_MODE || '').toLowerCase() === 'full') {
    return { mode: 'full', ranges: [mk(fi, ci)], universe: universe, window: null, floorNum: floorNum };
  }
  var now = taipeiRoc(when);
  var cur = idxOf(now.y, now.m);
  var wFrom = Math.max(fi, cur - envNum(env, 'RENEW_WINDOW_BEFORE', 3));
  var wTo = Math.min(ci, cur + envNum(env, 'RENEW_WINDOW_AFTER', 3));
  var ranges = [mk(wFrom, wTo)];
  var slot = now.day % 7;
  for (var i = fi; i <= ci; i++) {
    if (i >= wFrom && i <= wTo) continue;
    if ((i - fi) % 7 === slot) ranges.push(mk(i, i));
  }
  return { mode: 'window', ranges: ranges, universe: universe, window: { from: wFrom, to: wTo }, floorNum: floorNum };
}

function inRanges(num, ranges) {
  for (var i = 0; i < ranges.length; i++) {
    var a = ymNum(ranges[i].s), b = ymNum(ranges[i].e);
    if (num >= a && num <= b) return true;
  }
  return false;
}

/** 把抓到的列合併進舊資料：區間內以新資料為準（舊的、已被刪除或搬走的列一併清掉），同 id 以新的為準，範圍外舊資料保留。 */
export function mergeRenewals(existingRows, fetchedRows0, ranges, floorNum) {
  var ids = Object.create(null);
  var fetchedRows = [];
  /* 公司系統分頁偶爾會讓同一列出現在相鄰兩頁（舊資料就有 200 多筆重複），同 id 只留一筆 */
  for (var i = 0; i < fetchedRows0.length; i++) {
    var key = String(fetchedRows0[i].id);
    if (ids[key]) continue;
    ids[key] = 1;
    fetchedRows.push(fetchedRows0[i]);
  }
  var kept = [];
  for (var j = 0; j < existingRows.length; j++) {
    var r = existingRows[j];
    var n = ymNum(r.le);
    if (ids[String(r.id)]) continue;
    if (n && n < floorNum) continue;
    if (n && inRanges(n, ranges)) continue;
    kept.push(r);
  }
  return kept.concat(fetchedRows);
}

/** T-267：依 id 去重（保留第一次出現的列）。公司系統 sortItems:[] 分頁不穩定會跨頁重複。 */
export function dedupeRenewRows(rows) {
  var seen = Object.create(null);
  var out = [];
  for (var i = 0; i < (rows || []).length; i++) {
    var key = String(rows[i].id);
    if (seen[key]) continue;
    seen[key] = 1;
    out.push(rows[i]);
  }
  return out;
}

function stopError(msg) { var e = new Error(msg); e.stop = true; return e; }

/**
 * 狀態機：每個排程輪最多抓 pagesPerTick 頁（與原本相同的節奏），抓完一個區間換下一個區間。
 * deps：{ KEY, kvGet, kvPut, kvDel, skyfunFetch, logPhase, SEARCH_URL, ORIGIN }
 * 回傳 { done:true } 表示寫入完成（或放棄）可進下一階段。
 */
export async function advanceRenewalsWindowed(env, deps, jar, build, when) {
  var t0 = Date.now();
  var pagesPerTick = envNum(env, 'RENEW_PAGES_PER_TICK', 4) || 4;
  var state = await deps.kvGet(env, deps.KEY.renewBuild);
  if (!state || state.v !== 2) {
    var existing = await deps.kvGet(env, deps.KEY.renewals);
    var plan = planRenewRanges(env, when, existing && Array.isArray(existing.rows) ? existing.rows.length : 0);
    state = { v: 2, mode: plan.mode, ranges: plan.ranges, floorNum: plan.floorNum, ri: 0, page: 1, rows: [], calls: 0, bytes: 0, startedAt: new Date().toISOString() };
  }
  var pages = 0;
  try {
    while (state.ri < state.ranges.length && pages < pagesPerTick) {
      var rg = state.ranges[state.ri];
      /* T-267：記住這個區間從 state.rows 的哪一列開始，完成時計算區間內唯一 id 數 */
      if (rg.from == null) {
        rg.from = 0;
        for (var pr = 0; pr < state.ri; pr++) rg.from += state.ranges[pr].got || 0;
      }
      var res = await deps.skyfunFetch(jar, deps.SEARCH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Referer: deps.ORIGIN + '/Renewal/Renewal_Index' },
        body: JSON.stringify({ leaseEndStart: rg.s, leaseEndEnd: rg.e, page: state.page, pageSize: 300, sortItems: [{ field: 'id', dir: 'asc' }] })
      });
      pages += 1; state.calls += 1;
      if (res.status === 403 || res.status === 429 || res.status >= 500) throw stopError('公司系統回應 HTTP ' + res.status + '（續約明細 ' + rg.label + '），已停止，不重試');
      if (!res.ok) throw new Error('續約查詢失敗（HTTP ' + res.status + '）');
      var text = await res.text();
      state.bytes += text.length;
      var data = null;
      try { data = JSON.parse(text); } catch (e) { data = null; }
      if (!data || data.success === false) throw new Error((data && data.message) || '續約查詢回傳格式錯誤');
      var list = Array.isArray(data.data) ? data.data : [];
      rg.total = Number(data.totalCount) || 0;
      for (var i = 0; i < list.length; i++) { rg.got = (rg.got || 0) + 1; state.rows.push(slimRenewal(list[i])); }
      if (!list.length || (rg.got || 0) >= rg.total) {
        if ((rg.got || 0) !== rg.total) throw new Error('續約明細 ' + rg.label + ' 列數不完整（' + (rg.got || 0) + '／' + rg.total + '）');
        /* T-267：列數達標但有重複列（同時代表別的列被跳過）→ 唯一 id 數 ≠ totalCount，放棄這批、保留上一版，不重試 */
        var uniqN = dedupeRenewRows(state.rows.slice(rg.from || 0)).length;
        if (uniqN !== rg.total) throw stopError('續約明細 ' + rg.label + ' 唯一筆數不完整（' + uniqN + '／' + rg.total + '，抓到 ' + (rg.got || 0) + ' 列），不覆蓋上一版');
        state.ri += 1; state.page = 1;
      } else state.page += 1;
    }
  } catch (err) {
    await deps.kvDel(env, deps.KEY.renewBuild);
    if (err && err.stop) {
      build.phase = 'arrears'; build.fail = 0;
      deps.logPhase('renewals', { done: false, stopped: true, error: String(err.message), ms: Date.now() - t0 });
      return { done: true, failed: true };
    }
    throw err;
  }
  if (state.ri < state.ranges.length) {
    await deps.kvPut(env, deps.KEY.renewBuild, state);
    deps.logPhase('renewals', { done: false, mode: state.mode, range: state.ri + '/' + state.ranges.length, rows: state.rows.length, ms: Date.now() - t0 });
    return { done: false };
  }
  /* 全部區間抓完：合併、檢查、寫入 */
  var old = await deps.kvGet(env, deps.KEY.renewals);
  var oldRows = old && Array.isArray(old.rows) ? old.rows : [];
  var merged = mergeRenewals(state.mode === 'full' ? [] : oldRows, state.rows, state.ranges, state.floorNum);
  var oldInUniverse = oldRows.filter(function (r) { var n = ymNum(r.le); return !n || n >= state.floorNum; }).length;
  if (state.mode === 'window' && oldInUniverse > 0 && merged.length < oldInUniverse * 0.9) {
    await deps.kvDel(env, deps.KEY.renewBuild);
    build.phase = 'arrears'; build.fail = 0;
    deps.logPhase('renewals', { done: false, error: '合併後筆數異常偏少（' + merged.length + '／舊 ' + oldInUniverse + '），不覆蓋上一版', ms: Date.now() - t0 });
    return { done: true, failed: true };
  }
  var st = {};
  for (var k = 0; k < merged.length; k++) st[merged[k].st] = (st[merged[k].st] || 0) + 1;
  await deps.kvPut(env, deps.KEY.renewals, {
    fetchedAt: new Date().toISOString(),
    n: merged.length,
    st: st,
    rows: merged,
    refresh: { mode: state.mode, ranges: state.ranges.map(function (x) { return x.label; }), fetched: state.rows.length, calls: state.calls, bytes: state.bytes, floor: state.floorNum, startedAt: state.startedAt }
  });
  await deps.kvDel(env, deps.KEY.renewBuild);
  build.phase = 'arrears'; build.fail = 0;
  deps.logPhase('renewals', { done: true, mode: state.mode, fetched: state.rows.length, total: merged.length, calls: state.calls, bytes: state.bytes, ms: Date.now() - t0 });
  return { done: true };
}
