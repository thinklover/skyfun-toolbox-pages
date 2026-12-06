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
let OFFICIAL = null, ABNORMAL_YES = new Set();
try { OFFICIAL = rd('official-renewals.json'); } catch (e) { OFFICIAL = null; }
try {
  const ab = rd('official-abnormal.json');
  (ab.yes || ab.matchNos || []).forEach(n => { if (n) ABNORMAL_YES.add(String(n)); });
} catch (e) {}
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

/* 修 1：續存包租。match-extra 的 cle 常被寫成「轉租迄日」，管報原條件 cle>月底 在 116/1、116/2 會全部落空。
   改為：原條件仍適用；否則改看同址、起租日不大於本筆轉租、迄日跨過該月底、非停用刪除的包租契約。
   下一期才送件的新包租（起租日晚於本筆轉租）不算續存，那是已續約／新約。 */
const KEEP_OLD = `  function rnSubletKeepOpen(r) {
    if (!rnIsSubletCt(r)) return false;
    const lp = rnLeasePeriod(r);
    const le = rocToDate(r.le);
    if (!le) return false;
    const mStart = monthStart(le);
    const mEnd = monthEnd(le);
    if (!rnCoverMonth(lp.cls, lp.cle, mStart, mEnd)) return false;
    if (!lp.cle || lp.cle.getTime() <= mEnd.getTime()) return false;
    return true;
  }`;
const KEEP_NEW = `  function rnBaoKeepIndex() {
    return cachedPool('rnBaoKeepIdx', () => {
      const m = new Map();
      (ROWS || []).forEach(x => {
        if (!String(x.ct || '').includes('包租')) return;
        if (/已停用|已刪除|暫存/.test(x.st || '')) return;
        const k = leaseAddrKey(x);
        if (!k || String(k).startsWith('id:')) return;
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(x);
      });
      return m;
    });
  }
  function rnSubletKeepOpen(r) {
    if (!rnIsSubletCt(r)) return false;
    const lp = rnLeasePeriod(r);
    const le = rocToDate(r.le);
    if (!le) return false;
    const mStart = monthStart(le);
    const mEnd = monthEnd(le);
    if (lp.cls && lp.cle && rnCoverMonth(lp.cls, lp.cle, mStart, mEnd) && lp.cle.getTime() > mEnd.getTime()) return true;
    const addr = rnLeaseAddr(r);
    const ls = rocToDate(r.ls);
    const list = (addr && !String(addr).startsWith('id:')) ? (rnBaoKeepIndex().get(addr) || []) : [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      const xls = rocToDate(x.ls), xle = rocToDate(x.le);
      if (!xls || !xle) continue;
      if (ls && xls.getTime() > ls.getTime()) continue;
      if (xle.getTime() > mEnd.getTime()) return true;
    }
    return false;
  }`;
if (!src.includes(KEEP_OLD)) { console.error('rnSubletKeepOpen block not found'); process.exit(4); }
src = src.replace(KEEP_OLD, KEEP_NEW);

/* 修 2：已續約。管報原條件看續約明細狀態（已生效／複審／產編）。再加：同一地址已有下一期契約，且契約狀態為複審系列（複審中、複審退件、複審通過、待產編、已生效）。不含預審。 */
const DONE_OLD = `  function rnFinishPack(due, keep, valid) {
    const done = due.filter(r => rnDoneSt(r.st || r.raw));`;
const DONE_NEW = `  function rnReviewContractSt(st) {
    const s = String(st || '');
    if (/已停用|暫存|已刪除|已到期|已解約/.test(s)) return false;
    return /複審|待產編|產編|^已生效|已生效（|已生效\\(/.test(s);
  }
  function rnNextByAddr() {
    return cachedPool('rnNextByAddr', () => {
      const m = new Map();
      (ROWS || []).forEach(x => {
        if (!rnReviewContractSt(x.st)) return;
        const k = leaseAddrKey(x);
        if (k && !String(k).startsWith('id:')) {
          if (!m.has(k)) m.set(k, []);
          m.get(k).push(x);
        }
        const rel = String(x.rel || '').trim();
        if (rel) {
          const rk = 'rel:' + rel;
          if (!m.has(rk)) m.set(rk, []);
          m.get(rk).push(x);
        }
      });
      return m;
    });
  }
  function rnHasRenewedContract(r) {
    const le = rocToDate(r.le);
    const addr = rnLeaseAddr(r);
    if (!le || !addr || String(addr).startsWith('id:')) return false;
    const lo = le.getTime() - 7 * 86400000, hi = le.getTime() + 90 * 86400000;
    const selfId = r.cid || r.id;
    const idx = rnNextByAddr();
    const list = (idx.get(addr) || []).concat(idx.get('rel:' + String(r.n || '')) || []);
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (x.id === selfId || x.id === r.id) continue;
      if (String(x.rel || '').trim() === String(r.n || '') && r.n) return true;
      const xs = rocToDate(x.ls);
      if (!xs || xs.getTime() < lo || xs.getTime() > hi) continue;
      return true;
    }
    return false;
  }
  function rnFinishPack(due, keep, valid) {
    const done = due.filter(r => rnDoneSt(r.st || r.raw) || rnHasRenewedContract(r));`;
if (!src.includes(DONE_OLD)) { console.error('rnFinishPack block not found'); process.exit(5); }
src = src.replace(DONE_OLD, DONE_NEW);

const idx = src.lastIndexOf('})();');
src = src.slice(0, idx) + '\nwindow.__gt={rnMgmtOffice,rnMonthPack,rnMonthConv,rnFinishPack,uniqueByRnAddr,state,CASE_LEAVES,RENEWALS,ROWS,rnIsDueCt,rocToDate,rnRowScope,rnLeaseAddr,leaseAddrKey,monthEnd};\n' + src.slice(idx);
w.eval(src);
const g = w.__gt; if (!g) { console.error('管報 engine failed to load'); process.exit(3); }
// 管報 的「案件類型」是畫面篩選（預設只有新媒合）；續約率要看全部到期案件，所以用「全部案件類型」
g.state.types = [...g.CASE_LEAVES];

/* 修 3：續約清單是應續約的來源。管報 KV 的續約明細會漏件（例如桃園 星鴻桃園C2M10500044 在清單上、不在 renewals）。
   用契約補：代管／轉租／包租、非停用刪除暫存、迄日有效、尚未出現在續約明細。狀態用「尚未設定」，
   不沿用契約的「已生效」（那是本期還沒到期，不是已續約）。同址去重仍由 uniqueByRnAddr 處理。 */
(function supplementRenewals() {
  const haveN = new Set(), haveId = new Set();
  g.RENEWALS.forEach(r => { if (r.n) haveN.add(String(r.n)); haveId.add(r.id); if (r.cid) haveId.add(r.cid); });
  let n = 0;
  (g.ROWS || []).forEach(c => {
    if (!g.rnIsDueCt(c)) return;
    if (/已停用|已刪除|暫存|已解約/.test(c.st || '')) return;
    const le = g.rocToDate(c.le);
    if (!le) return;
    /* 只補「現在還會出現在續約清單」的月份：本月起迄（115/12 起）。更早的已到期案本來就不在現行清單。 */
    if (le.getTime() < new Date(YEAR, 11, 1).getTime()) return;
    if ((c.n && haveN.has(String(c.n))) || haveId.has(c.id)) return;
    const row = { id: c.id, cid: c.id, st: '尚未設定', raw: '尚未設定', ct: c.ct, ft: c.ft || '', ag: '', of: '', ls: c.ls, le: c.le, n: c.n || '', _fromContract: true };
    g.RENEWALS.push(row);
    if (c.n) haveN.add(String(c.n));
    haveId.add(c.id);
    n += 1;
  });
  process.stderr.write('supplemented renewals from contracts: ' + n + '\n');
})();
const REGION_CITIES = {
  all: null, tpe: ['臺北市'], ntpc: ['新北市'], tyn: ['桃園市'], txg: ['臺中市'], chw: ['彰化縣'],
  nan: ['南投縣'], cyi: ['嘉義市', '嘉義縣'], tnn: ['臺南市'], khh: ['高雄市']
};
const byId = a => { const m = new Map(); a.forEach(r => m.set(r.id, r)); return [...m.values()]; };
function setOf(city) { const s = new Set(['業務支援管理部']); if (city) s.supportCity = city; return s; }
function officialKey(y, m) { return (y - 1911) + '-' + m; }
function officialRawRows(y, m, cities) {
  if (!OFFICIAL) return null;
  const pack = OFFICIAL[officialKey(y, m)];
  if (!pack || !Array.isArray(pack.rows)) return null;
  if (!cities) return pack.rows.slice();
  const allow = new Set(cities);
  return pack.rows.filter(r => allow.has(String(r.objectCity || r.registerCity || '').trim()));
}
function mapOfficial(r) {
  return {
    id: r.id || r.contractId, cid: r.contractId || r.id,
    n: r.matchNo || r.n || '', st: r.renewalStatus || r.st || '', raw: r.renewalStatusRaw || r.renewalStatus || r.raw || '',
    ct: r.entrustType || r.ct || '', ft: r.caseType || r.ft || '',
    ls: r.leaseStart || r.ls || '', le: r.leaseEnd || r.le || '',
    addr: r.rentAddress || r.addr || r.ad || '', city: r.objectCity || r.city || '', of: r.escrowOffice || r.of || ''
  };
}
/** 已續約＝續約明細狀態為已生效／複審中／複審退件／複審通過／待產編（不含預審通過）。 */
function isOfficialDone(r) {
  const s = String(r.st || r.raw || '');
  if (/預審/.test(s) && !/已生效|複審通過|待產編/.test(s)) return false;
  return /已生效|複審|待產編/.test(s);
}
function normAddr(a) { return String(a || '').replace(/\s+/g, '').toLowerCase(); }
const CONTRACT_BY_ID = new Map();
(g.ROWS || []).forEach(c => { if (c && c.id != null && !CONTRACT_BY_ID.has(c.id)) CONTRACT_BY_ID.set(c.id, c); });
const EXTRA_BY_ID = {};
ex.forEach(x => { if (x && x.id != null && !EXTRA_BY_ID[x.id]) EXTRA_BY_ID[x.id] = x; });
/** 續存包租（處長定義）：該地區所有「租約期間涵蓋目標月、之後仍繼續（迄日在月底之後）」且未解約的包租與轉租契約，不限同址；分子分母各加同一批。
 *  不重複：同一地址只算一件（包租＋轉租配對算一件）；與當月應續約同址的不算（那些已在應續約）。
 *  有效狀態：已生效／解約退件／複審中／複審通過／待產編；解約中依解約日（無解約日或解約日在該月初之後仍算）。
 *  不算：預審、已停用、已解約生效、暫存、更換房東房客、已刪除、已到期。範圍＝業務支援管理部（管報歸屬），縣市＝契約縣市。 */
const KEEP_OK_ST = /^(已生效|解約退件|複審中|複審通過|待產編)/;
const REGION_CITY_SET = new Set([].concat(...Object.values(REGION_CITIES).filter(Boolean)));
const KEEP_POOL = (function () {
  const out = [];
  (g.ROWS || []).forEach(c => {
    if (!/包租|轉租/.test(String(c.ct || ''))) return;
    const st = String(c.st || '');
    const ok = KEEP_OK_ST.test(st) || /^解約中/.test(st);
    if (!ok) return;
    const city = String(c.city || '').trim();
    if (!REGION_CITY_SET.has(city)) return;
    let sup = false;
    try { sup = g.rnMgmtOffice(c) === '業務支援管理部'; } catch (e) { sup = false; }
    if (!sup) return;
    const ls = g.rocToDate(c.ls), le = g.rocToDate(c.le);
    if (!ls || !le) return;
    const xr = EXTRA_BY_ID[c.id];
    const cdRaw = xr && xr.cd ? String(xr.cd) : '';
    const cd = cdRaw ? (g.rocToDate(cdRaw) || new Date(cdRaw)) : null;
    const addr = String(c.addr || c.ad || '').replace(/\s+/g, '').toLowerCase();
    if (!addr) return;
    out.push({ id: c.id, n: c.n || '', st: st, city: city, ls: ls.getTime(), le: le.getTime(), cd: cd && !isNaN(cd.getTime()) ? cd.getTime() : null, addr: addr, ct: c.ct });
  });
  return out;
})();
function keepCover(dueRows, y, m, cities) {
  const mStart = new Date(y, m - 1, 1).getTime();
  const mEnd = new Date(y, m, 0, 23, 59, 59, 999).getTime();
  const dueAddr = new Set();
  (dueRows || []).forEach(r => {
    let a = String(r.addr || '').replace(/\s+/g, '').toLowerCase();
    if (!a) {
      const c = CONTRACT_BY_ID.get(r.cid != null ? r.cid : r.id) || CONTRACT_BY_ID.get(r.id);
      a = c ? String(c.addr || c.ad || '').replace(/\s+/g, '').toLowerCase() : '';
    }
    if (a) dueAddr.add(a);
  });
  const allow = cities ? new Set(cities) : null;
  const byAddr = new Map();
  KEEP_POOL.forEach(c => {
    if (allow && !allow.has(c.city)) return;
    if (c.ls > mEnd || c.le <= mEnd) return;
    if (/^解約中/.test(c.st) && c.cd != null && c.cd < mStart) return;
    if (c.cd != null && c.cd < mStart) return;
    if (dueAddr.has(c.addr)) return;
    const prev = byAddr.get(c.addr);
    if (!prev || (!/包租/.test(prev.ct) && /包租/.test(c.ct))) byAddr.set(c.addr, c);
  });
  const rows = [...byAddr.values()];
  rows.sort((a, b) => String(a.n).localeCompare(String(b.n)));
  return { keep: rows.length, valid: rows.length, keepNos: rows.map(r => r.n).filter(Boolean).slice(0, 4), rows: rows };
}
function pack(y, m, metric, cities) {
  const off = officialRawRows(y, m, cities);
  let dueRows, doneRows, source;
  if (off) {
    dueRows = off.map(mapOfficial);
    doneRows = dueRows.filter(isOfficialDone);
    source = '續約清單';
  } else {
    const due = [], keep0 = [], valid0 = [];
    (cities || [null]).forEach(c => {
      const p0 = g.rnMonthPack(y, m, metric, setOf(c));
      due.push(...(p0.dueRows || [])); keep0.push(...(p0.keepRows || [])); valid0.push(...(p0.validRows || []));
    });
    const p1 = g.rnFinishPack(byId(due), byId(keep0), byId(valid0));
    dueRows = p1.dueRows || [];
    doneRows = p1.doneRows || [];
    source = '管報引擎';
  }
  const kv = keepCover(dueRows, y, m, cities);
  const dueN = dueRows.length, doneN = doneRows.length, keep = kv.keep, valid = kv.valid;
  const num = doneN + valid, den = dueN + keep;
  const p = { num: num, den: den, due: dueN, done: doneN, keep: keep, valid: valid, dueRows: dueRows, doneRows: doneRows };
  return {
    num: num, den: den, due: dueN, done: doneN, keep: keep, valid: valid,
    rate: den ? num / den : null, keepNos: kv.keepNos, doneFromReview: 0,
    conv: convFromDue(dueRows),
    rematch: rematchOf(y, m, cities),
    excl: exclFromPack(p),
    source: source
  };
}
/** 異常轉業者＝不續約明細「是否異常轉業」勾選「是」（工具箱旗標）。快照若無旗標檔，件數由畫面即時 renew-kpi 補上。 */
function isAbnTransfer(r) {
  const n = String(r.n || r.matchNo || '');
  return !!(n && ABNORMAL_YES.has(n));
}
/** 與「全部」同一套 (已續約＋包租有效)／(應續約＋包租應存續)，只從分母扣除轉業者；若轉業者誤入分子一併扣除。 */
function exclFromPack(p) {
  const dueRows = p.dueRows || [];
  const doneRows = p.doneRows || [];
  let transfer = 0, transferInDone = 0;
  dueRows.forEach(r => { if (isAbnTransfer(r)) transfer += 1; });
  doneRows.forEach(r => { if (isAbnTransfer(r)) transferInDone += 1; });
  const num = (p.num || 0) - transferInDone;
  const den = Math.max(0, (p.den || 0) - transfer);
  return {
    num: num, den: den, rate: den > 0 ? num / den : null,
    done: (p.done || 0) - transferInDone,
    due: p.due, keep: p.keep, valid: p.valid,
    transfer: transfer, transferInDone: transferInDone
  };
}
function isNoRenew(r) { return /^未續約/.test(String(r.st || r.raw || '')); }
function isBaoCt(r) { return /轉租|包租/.test(String(r.ct || '')); }
function isLeasing(r) { return /招租中/.test(String(r.st || r.raw || '')) || /再媒合/.test(String(r.ft || '')); }
/** 代管轉包租分子：必須有同址（或 rel 指向本筆）的下一期契約，ft＝代管轉包租，且契約狀態已進入複審系列或之後。不因續約明細 ft＝代管轉包租就計入。不含預審通過。 */
function signedToBaoSt(st) {
  const s = String(st || '');
  if (/已停用|暫存|已刪除|已到期|已解約/.test(s)) return false;
  return /複審|待產編|產編|^已生效|已生效（|已生效\(/.test(s);
}
const toBaoAddr = (function () {
  const m = new Map();
  (g.ROWS || []).forEach(x => {
    if (x.ft !== '代管轉包租') return;
    if (!signedToBaoSt(x.st)) return;
    const k = g.leaseAddrKey(x);
    if (k && !String(k).startsWith('id:')) {
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(x);
    }
    const rel = String(x.rel || '').trim();
    if (rel) {
      const rk = 'rel:' + rel;
      if (!m.has(rk)) m.set(rk, []);
      m.get(rk).push(x);
    }
  });
  return m;
})();
function isToBao(r) {
  const le = g.rocToDate(r.le);
  if (!le) return false;
  const ls = g.rocToDate(r.ls);
  const addr = g.rnLeaseAddr(r);
  const n = String(r.n || '');
  const list = [];
  if (addr && !String(addr).startsWith('id:')) list.push(...(toBaoAddr.get(addr) || []));
  if (n) list.push(...(toBaoAddr.get('rel:' + n) || []));
  const lo = le.getTime() - 7 * 86400000, hi = le.getTime() + 90 * 86400000;
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (x.id === r.id || x.id === r.cid || seen.has(x.id)) continue;
    seen.add(x.id);
    const xs = g.rocToDate(x.ls);
    if (!xs) continue;
    if (ls && xs.getTime() <= ls.getTime()) continue;
    if (xs.getTime() < lo || xs.getTime() > hi) continue;
    return true;
  }
  return false;
}
/** 續轉包率：分母＝應續約 − 不續約 − 包租 − 招租（同一件只扣一次）；分子＝同址下一期已簽回的代管轉包租（契約狀態為複審中／複審退件／複審通過／待產編／已生效）。不看明細 ft。迄日月份與當月續約率相同。 */
function convFromDue(dueRows) {
  const due = (dueRows || []).length;
  let noRenew = 0, bao = 0, leasing = 0, toBao = 0, sub = 0;
  (dueRows || []).forEach(r => {
    const a = isNoRenew(r), b = isBaoCt(r), c = isLeasing(r);
    if (a) noRenew += 1;
    if (b) bao += 1;
    if (c) leasing += 1;
    if (a || b || c) sub += 1;
    if (isToBao(r)) toBao += 1;
  });
  const den = due - sub;
  return {
    due, noRenew, bao, leasing, subtracted: sub, den, toBao,
    num: toBao, toLease: toBao,
    rate: den > 0 ? toBao / den : null
  };
}
const rematchAddr = (function () {
  const m = new Map();
  (g.ROWS || []).forEach(x => {
    if (/已停用|已刪除|暫存/.test(x.st || '')) return;
    const k = g.leaseAddrKey(x);
    if (k && !String(k).startsWith('id:')) {
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(x);
    }
  });
  return m;
})();
function signedBackSt(st) {
  const s = String(st || '');
  if (/已停用|暫存|已刪除|已到期|已解約/.test(s)) return false;
  return /已生效|複審|產編|預審通過/.test(s);
}
function comebackLs(r) {
  const le = g.rocToDate(r.le);
  const addr = g.rnLeaseAddr(r);
  const list = (addr && !String(addr).startsWith('id:')) ? (rematchAddr.get(addr) || []) : [];
  let best = null;
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    if (x.id === r.id || x.id === r.cid) continue;
    if (!signedBackSt(x.st)) continue;
    const xs = g.rocToDate(x.ls);
    if (!xs) continue;
    if (le && xs.getTime() < le.getTime() - 7 * 86400000) continue;
    if (!best || xs.getTime() < best.getTime()) best = xs;
  }
  return best;
}
/** 再媒合完成招租：分母＝該月招租中（再媒合／招租中、迄日≦該月底，含當月回來件）；分子＝當月再媒合回來（同址新約起租日在該月，契約狀態預審通過或之後）。分子是分母的子集。 */
function rematchOf(y, m, cities) {
  const start = new Date(y, m - 1, 1);
  const end = g.monthEnd(start);
  const rows = [];
  (cities || [null]).forEach(c => {
    const offices = setOf(c);
    (g.RENEWALS || []).forEach(r => {
      if (/已停用|已刪除/.test(r.st || '')) return;
      if (!(/再媒合/.test(String(r.ft || '')) || /招租中/.test(String(r.st || r.raw || '')))) return;
      if (!g.rnRowScope(r, offices)) return;
      rows.push(r);
    });
  });
  const uniq = g.uniqueByRnAddr(rows);
  let back = 0, open = 0;
  uniq.forEach(r => {
    const le = g.rocToDate(r.le);
    if (!le || le.getTime() > end.getTime()) return;
    const cb = comebackLs(r);
    if (cb && cb.getTime() >= start.getTime() && cb.getTime() <= end.getTime()) back += 1;
    else if ((/招租中/.test(String(r.st || ''))) && (!cb || cb.getTime() > end.getTime())) open += 1;
    else if (cb && cb.getTime() > end.getTime()) open += 1;
  });
  const den = back + open;
  return { back, open, leasing: open, num: back, den, rate: den ? back / den : null };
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
      conv: mp.conv, rematch: mp.rematch
    };
  });
  process.stderr.write(id + ' ');
}
const snap = {
  source: '管報引擎＋KPI 校正：契約補漏應續約、同址包租判斷續存、複審系列契約算已續約', scope: '業務支援管理部（支援:城市）／全部案件類型',
  generatedAt: new Date().toISOString(), contractsFetchedAt: meta.fetchedAt, renewalsFetchedAt: ren.fetchedAt,
  defs: {
    month: '當月續約率＝(已續約＋包租有效)／(應續約＋包租應存續)。應續約＝續約清單（與不續約明細同一批，物件縣市分區）。已續約＝續約明細狀態為已生效／複審中／複審退件／複審通過／待產編（不含預審通過）。續存包租（包租應存續＝包租有效）＝該地區所有租約期間涵蓋目標月、迄日在月底之後、未解約的包租與轉租契約（不限同址，同址只算一件，與當月應續約同址者不重複），分子分母各加同一批。',
    lead1: '領先續約率_次月＝目標到期月（查詢月＋1）的 (已續約＋包租有效)／(應續約＋包租應存續)；續存包租定義同當月續約率，對象月為目標月',
    lead2: '領先續約率_次次月＝同上，目標月為查詢月＋2',
    conv: '續轉包率＝代管轉包租／(應續約−不續約−包租−招租)，同一件只扣一次；分子＝同址下一期已簽回的代管轉包租，且契約狀態為複審中／複審退件／複審通過／待產編／已生效（不含預審通過；不因續約明細 ft=代管轉包租就計入）。不續約＝明細狀態「未續約*」；包租＝委託形式轉租／包租；招租＝狀態含招租中或類型含再媒合。',
    excl: '當月續約率-異常轉業者＝(已續約＋包租有效)／(應續約＋包租應存續 − 異常轉業者)。與「全部」同一應續約與已續約；異常轉業者＝不續約明細「是否異常轉業」勾選「是」（僅從不續約案件中計）。',
    rematch: '再媒合完成招租＝當月再媒合回來／當月招租中。招租中＝明細狀態含招租中，或類型為到期再媒合／解約再媒合且迄日≦該月底；回來＝同址新約起租日在該月且契約狀態為預審通過／複審系列／待產編／已生效。分子是分母的子集（沒有每日狀態快照，已回來件加回分母）。'
  }, year: YEAR, months
};
fs.writeFileSync(OUT, JSON.stringify(snap));
console.error('\nwrote', OUT);
