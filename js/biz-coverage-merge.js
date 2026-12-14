/**
 * 誠實險頁：分段讀取的合併純函式（瀏覽器與 node 測試共用，不碰畫面、不打網路）。
 * - mergeInsuredParts：合併 /api/coverage-insured-sheet?part=1、?part=2（依序、第一個出現者保留）。
 * - buildProduction：把 Worker part=prod-month 的 rows 與 part=prod-total 的 units
 *   組成與舊版整包 production 相同形狀與口徑的物件。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BizCoverageMerge = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MONTH_PARTIAL_MESSAGE = '產件筆數太多，這次沒有全部撈完';
  const TOTAL_PARTIAL_MESSAGE = '代管產件沒有全部撈完';
  const SUBREQUEST_MESSAGE = '公司系統同步一次要求太多，系統已改成分段讀取；若仍出現請通知管理員';

  function isSubrequestMessage(msg) {
    return /too many subrequests/i.test(String(msg || ''));
  }

  /** 錯誤字串去重（保留順序），用「、」串接 */
  function joinErrors(list) {
    const out = [];
    (list || []).forEach((text) => {
      String(text || '').split('、').forEach((piece) => {
        const s = piece.trim();
        if (s && !out.includes(s)) out.push(s);
      });
    });
    return out.join('、');
  }

  /**
   * parts：依 part1、part2 順序；每個是 { ok, insured:[{name,office}], sheetError } 或讀取失敗時 { failed:true, sheetError }。
   * 回傳 { insured, sheetError, anyOk }。
   */
  function mergeInsuredParts(parts) {
    const insured = [];
    const seen = new Set();
    const errors = [];
    let anyOk = false;
    (parts || []).forEach((part) => {
      if (!part) return;
      if (part.sheetError) errors.push(part.sheetError);
      if (part.failed) return;
      anyOk = true;
      (Array.isArray(part.insured) ? part.insured : []).forEach((row) => {
        const name = row && row.name;
        if (!name || seen.has(name)) return;
        seen.add(name);
        insured.push(row);
      });
    });
    return { insured, sheetError: joinErrors(errors), anyOk };
  }

  /**
   * input：
   *   months        Worker 回的兩個完整業績月
   *   monthRows     prod-month 每段 rows 依序串起來：[姓名或'', slot, 去重鍵]
   *   monthPartial  任一段 partial
   *   monthError    任一段錯誤（有錯就跟舊版一樣整個產件不列，不算代管）
   *   totalUnits    prod-total 每段 units 依序串起來：[姓名或'', unitKey 或'', 去重鍵]
   *   totalPartial  某 年/類型 超過 10 頁沒掃完
   *   totalError    代管讀取錯誤（已撈到的照算）
   */
  function buildProduction(input) {
    const src = input || {};
    const months = Array.isArray(src.months) ? src.months : [];
    if (src.monthError) {
      return { months, counts: [], partial: true, error: String(src.monthError) };
    }
    const counts = new Map();
    const seenMonth = new Set();
    (src.monthRows || []).forEach((row) => {
      const name = row && row[0];
      const slot = Number(row && row[1]);
      const key = row && row[2];
      if (!key || seenMonth.has(key)) return;
      seenMonth.add(key);
      if (!name || !(slot >= 0)) return;
      const bag = counts.get(name) || [0, 0];
      bag[slot] += 1;
      counts.set(name, bag);
    });
    const totals = new Map();
    const seenEscrow = new Set();
    const unitSeen = new Set();
    (src.totalUnits || []).forEach((row) => {
      const name = row && row[0];
      const unitKey = row && row[1];
      const key = row && row[2];
      if (!key || seenEscrow.has(key)) return;
      seenEscrow.add(key);
      if (!name || !unitKey || unitSeen.has(unitKey)) return;
      unitSeen.add(unitKey);
      totals.set(name, (totals.get(name) || 0) + 1);
    });
    const names = new Set([...counts.keys(), ...totals.keys()]);
    const monthPartial = !!src.monthPartial;
    return {
      months,
      counts: [...names].map((name) => ({
        name,
        months: counts.get(name) || [0, 0],
        total: totals.has(name) ? totals.get(name) : 0
      })),
      partial: monthPartial,
      error: monthPartial ? MONTH_PARTIAL_MESSAGE : '',
      cumulativeError: src.totalError ? String(src.totalError) : (src.totalPartial ? TOTAL_PARTIAL_MESSAGE : '')
    };
  }

  return {
    MONTH_PARTIAL_MESSAGE,
    TOTAL_PARTIAL_MESSAGE,
    SUBREQUEST_MESSAGE,
    isSubrequestMessage,
    joinErrors,
    mergeInsuredParts,
    buildProduction
  };
});
