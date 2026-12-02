/* 商辦部「營登」表單匯出：把財務回報後台勾選的多筆商辦案件，套用商辦部現用「營登」xlsx 範本。
 * 範本：admin/templates/office-register-template.xlsx（A1:R1 標題、A:S 欄寬／樣式、凍結窗格、篩選皆沿用）。
 * 一個館別一張工作表（命名「新莊營登」「中華營登」…），同館別的多筆案件由上往下排列。
 * 只讀回報單資料，不呼叫任何 API。
 */
(function (global) {
  'use strict';

  var VENUES = ['中華', '信義', '新莊', '大安', '台中'];
  var TEMPLATE_ROW = 2;
  var FIRST_COL = 1;
  var LAST_COL = 19; // S

  function str(v) { return v == null ? '' : String(v).trim(); }
  function venueShort(v) { return str(v).replace(/館$/, ''); }

  /** 是否能匯出到「營登」表：工商登記＋新合約／續約簽約，且有填合約資訊。 */
  function eligibility(row) {
    var p = (row && row.payload) || {};
    if (str(row && row.issueType) !== '商辦部') return { ok: false, reason: '非商辦部案件' };
    if (str(p.bizCase) !== '工商登記') return { ok: false, reason: '營登表只收「工商登記」案件' };
    if (str(p.officeItem) !== '新合約/續約簽約') return { ok: false, reason: '營登表只收「新合約／續約簽約」' };
    if (!str(p.contractStart) || !str(p.contractEnd)) return { ok: false, reason: '這筆沒填合約起迄（未走查帳）' };
    return { ok: true, reason: '' };
  }

  function parseNum(v) {
    var s = str(v).replace(/[,，\s元NT$]/gi, '');
    if (s === '') return null;
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  }
  function parseDate(v) {
    var m = str(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return null;
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  }
  /** 2026-01-08 → 1150108（營登表「匯款日」用民國年文字） */
  function rocText(v) {
    var m = str(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return str(v);
    return String(+m[1] - 1911) + ('0' + m[2]).slice(-2) + ('0' + m[3]).slice(-2);
  }
  function monthsInclusive(a, b) {
    if (!a || !b) return null;
    var n = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
    if (b.getUTCDate() < a.getUTCDate()) n -= 1;
    return n < 0 ? null : n + 1;
  }
  /** 從「客戶資訊」拆出 8 碼統編（沒有三聯式發票統編時才用）。 */
  function splitClient(p) {
    var info = str(p.clientInfo) || str(p.invoiceBuyer) || str(p.invoiceClient);
    var tax = str(p.invoiceTaxId);
    if (!tax) {
      var m = info.match(/(?:^|[^\d])(\d{8})(?!\d)/);
      if (m) tax = m[1];
    }
    var name = info;
    if (tax) name = name.replace(tax, '').replace(/統(?:一)?編(?:號)?[:：\s]*/g, '').replace(/[\s,，、/／()（）]+$/g, '').replace(/^[\s,，、/／()（）:：]+/, '').trim();
    return { name: name || info, tax: tax };
  }

  function mapRow(row) {
    var p = row.payload || {};
    var c = splitClient(p);
    var periods = parseNum(p.contractPeriods);
    var price = parseNum(p.periodPrice);
    var start = parseDate(p.contractStart);
    var end = parseDate(p.contractEnd);
    var remit = p.remitAmount !== undefined && str(p.remitAmount) !== '' ? p.remitAmount : p.remitTotal;
    var warn = [];
    if (!c.name) warn.push('沒有公司名稱');
    if (!c.tax) warn.push('沒有統編');
    if (price == null) warn.push('每期價格不是數字');
    if (!start || !end) warn.push('合約起迄日格式不明');
    return {
      venue: venueShort(p.venue),
      serial: str(p.contractSerial),
      company: c.name,
      tax: c.tax,
      deposit: parseNum(p.deposit),
      periods: periods != null ? periods : monthsInclusive(start, end),
      periodsFromForm: periods != null,
      price: price,
      start: start,
      end: end,
      remitDate: p.remitDate ? rocText(p.remitDate) : '',
      remitAmount: parseNum(remit),
      postage: parseNum(p.contractPostage),
      postageRaw: str(p.contractPostage),
      ref: '#' + row.id,
      warn: warn
    };
  }

  /**
   * @param {object} ExcelJS  ExcelJS 全域
   * @param {ArrayBuffer} tpl 範本 xlsx
   * @param {Array} rows      後台列資料（含 payload）
   * @returns {Promise<{buffer:ArrayBuffer, count:number, sheets:string[], skipped:Array, warnings:Array}>}
   */
  async function build(ExcelJS, tpl, rows) {
    var skipped = [];
    var items = [];
    (rows || []).forEach(function (r) {
      var e = eligibility(r);
      if (!e.ok) { skipped.push({ id: r.id, reason: e.reason }); return; }
      items.push({ row: r, m: mapRow(r) });
    });
    if (!items.length) throw new Error('勾選的案件都不能匯出到營登表' + (skipped[0] ? '：' + skipped[0].reason : ''));

    var wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl);
    var base = wb.worksheets[0];
    var baseModel = JSON.parse(JSON.stringify(base.model));

    var venueSet = {};
    items.forEach(function (it) { venueSet[it.m.venue || '未填館別'] = true; });
    var venues = Object.keys(venueSet).sort(function (a, b) {
      var ia = VENUES.indexOf(a), ib = VENUES.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });

    var sheets = {};
    venues.forEach(function (v, i) {
      var name = v + '營登';
      var ws;
      if (i === 0) {
        ws = base;
        ws.name = name;
      } else {
        ws = wb.addWorksheet(name);
        var model = JSON.parse(JSON.stringify(baseModel));
        model.name = name;
        model.id = ws.id;
        ws.model = model;
        ws.name = name;
      }
      sheets[v] = { ws: ws, next: TEMPLATE_ROW };
    });

    // 範本第 2 列的樣式（每列都沿用）
    var tplStyles = [];
    for (var c = FIRST_COL; c <= LAST_COL; c++) {
      tplStyles[c] = JSON.parse(JSON.stringify(base.getRow(TEMPLATE_ROW).getCell(c).style || {}));
    }
    var tplHeight = base.getRow(TEMPLATE_ROW).height;

    var warnings = [];
    items.sort(function (a, b) { return String(a.row.createdAt || '').localeCompare(String(b.row.createdAt || '')) || (a.row.id - b.row.id); });
    items.forEach(function (it) {
      var m = it.m;
      var sh = sheets[m.venue || '未填館別'];
      var r = sh.next++;
      var wsRow = sh.ws.getRow(r);
      if (tplHeight) wsRow.height = tplHeight;
      for (var c = FIRST_COL; c <= LAST_COL; c++) {
        wsRow.getCell(c).style = JSON.parse(JSON.stringify(tplStyles[c]));
      }
      function put(col, val) { wsRow.getCell(col).value = val; }
      put(1, m.venue);                       // A 館別
      put(2, m.serial);                      // B 序號（合約序號）
      // C 入帳：回報單沒有，留給財務
      put(4, m.company);                     // D 公司名稱
      put(5, m.tax);                         // E 統一編號
      if (m.deposit != null) put(6, m.deposit); // F 押金
      var periodsCell = m.periodsFromForm ? m.periods : { formula: '(DATEDIF(J' + r + ',K' + r + ',"M")+1)', result: m.periods == null ? 0 : m.periods };
      put(8, periodsCell);                   // H 期數
      if (m.price != null) put(9, m.price);  // I 每期價格
      put(7, { formula: 'I' + r + '*H' + r, result: (m.price != null && m.periods != null) ? m.price * m.periods : 0 }); // G 租金總額
      if (m.start) put(10, m.start);         // J
      if (m.end) put(11, m.end);             // K
      if (m.remitDate) put(12, m.remitDate); // L 匯款日（民國文字）
      if (m.remitAmount != null) put(13, m.remitAmount); // M 匯款金額
      // N 預收沖轉、O 合約狀態、P 發票號碼：財務填
      if (m.postage != null) put(17, m.postage);         // Q 郵資費存入
      else if (m.postageRaw) put(17, m.postageRaw);
      // R 郵資費提出：財務填
      put(19, '回報單' + m.ref);             // S 回報單號（對照用）
      wsRow.commit && wsRow.commit();
      if (m.warn.length) warnings.push({ id: it.row.id, venue: m.venue, serial: m.serial, warn: m.warn });
    });

    venues.forEach(function (v) {
      var ws = sheets[v].ws;
      var last = sheets[v].next - 1;
      ws.autoFilter = 'A1:S' + Math.max(last, 2);
    });
    // 標題列補 S1 對照欄
    venues.forEach(function (v) {
      var h = sheets[v].ws.getRow(1).getCell(19);
      h.value = '回報單號';
      sheets[v].ws.getColumn(19).width = 11;
    });
    wb.calcProperties = Object.assign({}, wb.calcProperties, { fullCalcOnLoad: true });
    var buffer = await wb.xlsx.writeBuffer();
    return { buffer: buffer, count: items.length, sheets: venues.map(function (v) { return v + '營登'; }), skipped: skipped, warnings: warnings };
  }

  global.OfficeRegisterXlsx = { build: build, eligibility: eligibility, mapRow: mapRow };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.OfficeRegisterXlsx;
})(typeof window !== 'undefined' ? window : globalThis);
