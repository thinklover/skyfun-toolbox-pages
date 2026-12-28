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

  /* ===== T-244（2026-12-28）財會後台「同一個案件合在一起顯示」＋「重複送件開放組長刪除」 ===== */

  function rowIssueType(r) {
    return String((r && r.issueType) || '').trim();
  }

  /** 可參與「同案件」分組／重複判定：有標準化地址、且非商辦部／領據照會完成（與 DB fin_report_addr_guarded 對齊；不看狀態） */
  function isGroupableRow(r) {
    if (!r) return false;
    if (EXCLUDED_TYPES[rowIssueType(r)]) return false;
    return finAddrNorm(rowAddress(r)) !== '';
  }

  /**
   * T-244 財會後台分組（不論狀態）：
   * - 有標準化地址且非商辦部／領據照會完成：同標準化地址（含已結案）合併為同一群組，位置放在該地址清單中最先出現（最新）的那一筆。
   * - 群組內：未結案在前、已結案在後；各自維持原清單順序（新到舊）。
   * - 同地址只有 1 筆 → kind:'single'；無地址、商辦部、領據照會完成 → 永遠 kind:'single'。
   * 回傳的 group 另附 openCount／closedCount。既有 groupFinanceRows 行為不變。
   */
  function groupFinanceRowsAll(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var entries = [];
    var byNorm = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (!isGroupableRow(r)) {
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
      if (e.kind !== 'group') return e;
      if (e.rows.length === 1) return { kind: 'single', row: e.rows[0] };
      var open = [];
      var closed = [];
      e.rows.forEach(function (x) { (isOpenStatus(rowStatus(x)) ? open : closed).push(x); });
      e.rows = open.concat(closed);
      e.openCount = open.length;
      e.closedCount = closed.length;
      return e;
    });
  }

  function subItemCompatible(a, b) {
    var sa = rowSubItem(a);
    var sb = rowSubItem(b);
    return !sa || !sb || sa === sb;
  }

  /** 兩筆是否構成 ADDR_DUP_TYPE 的重複（同標準化地址、同 issue_type、細項相同或任一方為空、兩筆都未結案、都不是排除類型） */
  function isDuplicatePair(a, b) {
    if (!a || !b || a === b) return false;
    if (a.id != null && b.id != null && String(a.id) === String(b.id)) return false;
    if (!isGroupableRow(a) || !isGroupableRow(b)) return false;
    if (!isOpenStatus(rowStatus(a)) || !isOpenStatus(rowStatus(b))) return false;
    if (finAddrNorm(rowAddress(a)) !== finAddrNorm(rowAddress(b))) return false;
    if (rowIssueType(a) !== rowIssueType(b)) return false;
    return subItemCompatible(a, b);
  }

  function addPairs(list, test) {
    var out = Object.create(null);
    var buckets = Object.create(null);
    list.forEach(function (r) {
      if (!isGroupableRow(r)) return;
      var k = finAddrNorm(rowAddress(r)) + '\u0001' + rowIssueType(r);
      (buckets[k] = buckets[k] || []).push(r);
    });
    Object.keys(buckets).forEach(function (k) {
      var b = buckets[k];
      for (var i = 0; i < b.length; i++) {
        for (var j = i + 1; j < b.length; j++) {
          if (!test(b[i], b[j])) continue;
          var ia = String(b[i].id);
          var ib = String(b[j].id);
          (out[ia] = out[ia] || []).push(b[j].id);
          (out[ib] = out[ib] || []).push(b[i].id);
        }
      }
    });
    return out;
  }

  /**
   * 重複送件判定（完全對齊 DB fin_report_submit 的 ADDR_DUP_TYPE）：
   * 回傳 { byId: { '<id>': [與它重複的其他 id…] }, ids: [重複件 id…], isDuplicate(id), duplicatesOf(id) }。
   * 只有 1 筆的唯一件、已結案、無地址、商辦部、領據照會完成都不算重複。
   */
  function duplicateInfo(rows) {
    var list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    var byId = addPairs(list, isDuplicatePair);
    var ids = list.filter(function (r) { return !!byId[String(r.id)]; }).map(function (r) { return r.id; });
    return {
      byId: byId,
      ids: ids,
      isDuplicate: function (id) { return !!byId[String(id)]; },
      duplicatesOf: function (id) { return (byId[String(id)] || []).slice(); }
    };
  }

  /**
   * 財會後台群組卡「⚠ 疑似重複送件」：同地址＋同類別，且
   * (a) 細項相同或任一方為空、兩筆至少一筆未結案；或 (b) 細項完全相同（不論狀態，同地址同類別同細項出現 2 筆以上）。
   * 回傳格式同 duplicateInfo。
   */
  function groupDuplicateInfo(rows) {
    var list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    var byId = addPairs(list, function (a, b) {
      if (String(a.id) === String(b.id)) return false;
      if (finAddrNorm(rowAddress(a)) !== finAddrNorm(rowAddress(b))) return false;
      if (rowIssueType(a) !== rowIssueType(b)) return false;
      var anyOpen = isOpenStatus(rowStatus(a)) || isOpenStatus(rowStatus(b));
      if (anyOpen && subItemCompatible(a, b)) return true;
      return rowSubItem(a) === rowSubItem(b);
    });
    var ids = list.filter(function (r) { return !!byId[String(r.id)]; }).map(function (r) { return r.id; });
    return {
      byId: byId,
      ids: ids,
      isDuplicate: function (id) { return !!byId[String(id)]; },
      duplicatesOf: function (id) { return (byId[String(id)] || []).slice(); }
    };
  }

  var LEADER_DELETABLE = { submitted: 1, resubmitted: 1, rejected: 1 };

  /**
   * 財會專區「刪除重複件」按鈕顯示條件（只決定顯示；DB fin_report_leader_delete_duplicate 會再驗一次）：
   * a. 登入者是組長（ctx.leaderHandle === true）
   * b. 本人送的（沒有 viaMember／viaProxy／viaArea／viaOffice 且 ctx.isSelf(userName) 為真）或組員送的（viaMember）
   * c. 狀態 submitted／resubmitted／rejected
   * d. 以 allRows（完整資料）判定為重複送件
   * @param {object} row
   * @param {Array} allRows state.mineFull || state.mine
   * @param {{leaderHandle:boolean, isSelf?:function(string):boolean}} ctx
   */
  function canLeaderDeleteDuplicate(row, allRows, ctx) {
    var c = ctx || {};
    if (!row || c.leaderHandle !== true) return false;
    if (row.viaProxy || row.viaArea || row.viaOffice) return false;
    if (!row.viaMember) {
      var selfFn = typeof c.isSelf === 'function' ? c.isSelf : null;
      if (!selfFn || !selfFn(String(row.userName || row.fullName || ''))) return false;
    }
    if (!LEADER_DELETABLE[rowStatus(row)]) return false;
    var pool = Array.isArray(allRows) ? allRows.slice() : [];
    var inPool = pool.some(function (x) { return x && String(x.id) === String(row.id); });
    if (!inPool) pool.push(row);
    return duplicateInfo(pool).isDuplicate(row.id);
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
    findSameTypeOpen: findSameTypeOpen,
    isGroupableRow: isGroupableRow,
    groupFinanceRowsAll: groupFinanceRowsAll,
    isDuplicatePair: isDuplicatePair,
    duplicateInfo: duplicateInfo,
    groupDuplicateInfo: groupDuplicateInfo,
    canLeaderDeleteDuplicate: canLeaderDeleteDuplicate
  };

  /* T-244：財會專區組長刪除重複件的可測試純函式 */
  var dupApi = {
    LEADER_DELETABLE: LEADER_DELETABLE,
    duplicateInfo: duplicateInfo,
    canLeaderDeleteDuplicate: canLeaderDeleteDuplicate
  };
  api.FinDupDelete = dupApi;

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FinAddrMerge = api;
  root.FinDupDelete = dupApi;
})(typeof window !== 'undefined' ? window : globalThis);
