/* 財會專區：同地址自動合併與補新增類別共用純函式（2026-12-19）
 * 供前台 js/fin-report.js 與財會後台 admin/fin-report-dashboard.html 共用。 */
(function (root) {
  'use strict';

  var OPEN_STATUSES = { submitted: 1, resubmitted: 1, processing: 1, rejected: 1 };
  var EXCLUDED_TYPES = { '商辦部': 1, '領據照會完成': 1 };

  /** 地址標準化：全形轉半形、小寫、臺→台、去除所有空白（與 DB public.fin_report_addr_norm 對齊） */
  function finAddrNorm(v) {
    return String(v == null ? '' : v)
      .replace(/[\uff01-\uff5e]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
      .toLowerCase()
      .replace(/臺/g, '台')
      .replace(/[\s\u00a0\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff]+/g, '');
  }

  function rowStatus(r) {
    var st = String((r && r.status) || '').trim();
    return st || 'submitted';
  }

  function isOpenStatus(status) {
    var st = String(status || '').trim() || 'submitted';
    return !!OPEN_STATUSES[st];
  }

  function rowAddress(r) {
    if (!r) return '';
    var p = r.payload && typeof r.payload === 'object' ? r.payload : null;
    var a = p ? (p.address || '') : (r.address || '');
    return String(a || '').trim();
  }

  function rowSubItem(r) {
    if (!r) return '';
    var p = r.payload && typeof r.payload === 'object' ? r.payload : null;
    if (p) {
      return String(
        p.pkgItem || p.payItem || p.collectItem || p.suppItem || p.genItem || p.officeItem || p.stopCategory || ''
      ).trim();
    }
    return String(r.item || '').trim();
  }

  function isMergeableOpenRow(r) {
    if (!r) return false;
    if (!isOpenStatus(rowStatus(r))) return false;
    var typ = String(r.issueType || '').trim();
    if (EXCLUDED_TYPES[typ]) return false;
    return finAddrNorm(rowAddress(r)) !== '';
  }

  /**
   * 將財會後台已篩選的案件列做「未結案同地址自動合併」：
   * - 未結案且具標準化地址者：同地址合併為單一群組，位置保留在最新一筆的位置。
   * - 同一地址只有 1 筆未結案時仍回傳 kind:'single'（不額外包群組卡）。
   * - 同一地址有 2 筆以上未結案時回傳 kind:'group'，內含依新到舊排序的 rows。
   * - 已結案（closed）或無地址或排除類型（商辦部／領據照會完成）：永遠獨立為 kind:'single'，不與未結案混併。
   */
  function groupFinanceRows(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var entries = [];
    var byNorm = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!isMergeableOpenRow(r)) {
        entries.push({ kind: 'single', row: r });
        continue;
      }
      var norm = finAddrNorm(rowAddress(r));
      if (!byNorm[norm]) {
        var grp = { kind: 'group', key: norm, address: rowAddress(r), rows: [r] };
        byNorm[norm] = grp;
        entries.push(grp);
      } else {
        byNorm[norm].rows.push(r);
      }
    }
    return entries.map(function (e) {
      if (e.kind === 'group' && e.rows.length === 1) {
        return { kind: 'single', row: e.rows[0] };
      }
      return e;
    });
  }

  /** 列出同標準化地址的所有未結案案件（用於前台「＋ 新增類別」提示已送出類別與防同類重複） */
  function openRowsAtAddress(rows, address) {
    var norm = finAddrNorm(address);
    if (!norm) return [];
    var list = Array.isArray(rows) ? rows : [];
    return list.filter(function (r) {
      return isMergeableOpenRow(r) && finAddrNorm(rowAddress(r)) === norm;
    });
  }

  /** 檢查同標準化地址是否已有「相同案件類型（＋相同細項）」的未結案案件 */
  function findSameTypeOpen(rows, address, issueType, subItem) {
    var typ = String(issueType || '').trim();
    if (!typ || EXCLUDED_TYPES[typ]) return null;
    var sub = String(subItem || '').trim();
    var open = openRowsAtAddress(rows, address);
    for (var i = 0; i < open.length; i++) {
      var r = open[i];
      if (String(r.issueType || '').trim() !== typ) continue;
      var rSub = rowSubItem(r);
      if (!sub || !rSub || rSub === sub) return r;
    }
    return null;
  }

  var api = {
    OPEN_STATUSES: OPEN_STATUSES,
    EXCLUDED_TYPES: EXCLUDED_TYPES,
    finAddrNorm: finAddrNorm,
    rowStatus: rowStatus,
    isOpenStatus: isOpenStatus,
    rowAddress: rowAddress,
    rowSubItem: rowSubItem,
    isMergeableOpenRow: isMergeableOpenRow,
    groupFinanceRows: groupFinanceRows,
    openRowsAtAddress: openRowsAtAddress,
    findSameTypeOpen: findSameTypeOpen
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FinAddrMerge = api;
})(typeof window !== 'undefined' ? window : globalThis);
