/* 商辦部「辦公室租金／影印費」表單匯出：套用商辦部現用表單範本（兩個工作表）。
 * 範本：admin/templates/office-rent-copy-template.xlsx
 * 辦公室出租、辦公室繳租 →「辦公室租金」；影印／傳真費 →「影印費」。
 * 沒有對應資料的欄位留空，不編造。只讀回報單，不呼叫任何 API。
 */
(function (global) {
  'use strict';

  function str(v) { return v == null ? '' : String(v).trim(); }
  function venueShort(v) { return str(v).replace(/館$/, ''); }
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
  /** 2026-01-08 → 11501（沒填月份欄時才從匯款日轉） */
  function rocMonth(v) {
    var m = str(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!m) return '';
    return String(+m[1] - 1911) + ('0' + m[2]).slice(-2);
  }
  function normalizeRocMonth(v) {
    var s = str(v).replace(/\s+/g, '');
    if (!s) return '';
    var m = s.match(/^(\d{2,3})[\/\-年](\d{1,2})月?$/);
    if (!m) m = s.match(/^(\d{3})(\d{2})$/) || s.match(/^(\d{2})(\d{2})$/);
    if (!m) return '';
    var mo = String(m[2]).length === 1 ? '0' + m[2] : m[2];
    if (+mo < 1 || +mo > 12) return '';
    return m[1] + mo;
  }
  function currentRocYear() {
    var y = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric' }).format(new Date()));
    return y - 1911;
  }
  function updateRentYearHeaders(ws) {
    var year = currentRocYear();
    var starts = [11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31, 33];
    starts.forEach(function (col, i) {
      var text = year + '年' + ('0' + (i + 1)).slice(-2) + '月份租金';
      ws.getRow(1).getCell(col).value = text;
    });
  }
  function invoiceKind(v) {
    var s = str(v);
    if (s.indexOf('三聯') >= 0) return '三聯式';
    if (s.indexOf('二聯') >= 0) return '二聯式';
    return s;
  }
  function splitClient(p) {
    var info = str(p.clientInfo) || str(p.invoiceBuyer) || str(p.invoiceClient);
    var tax = str(p.invoiceTaxId);
    if (!tax) {
      var m = info.match(/(?:^|[^\d])(\d{8})(?!\d)/);
      if (m) tax = m[1];
    }
    var name = info;
    if (tax) {
      name = name.replace(tax, '').replace(/統(?:一)?編(?:號)?[:：\s]*/g, '')
        .replace(/[\s,，、/／()（）]+$/g, '').replace(/^[\s,，、/／()（）:：]+/, '').trim();
    }
    return { name: name || info, tax: tax };
  }
  function isCopyIncome(v) {
    return v === '影印/傳真費' || v === '影印費' || v === '傳真費';
  }

  /** 'rent' | 'copy' | '' */
  function kindOf(row) {
    var p = (row && row.payload) || {};
    if (str(row && row.issueType) !== '商辦部') return '';
    if (str(p.bizCase) === '辦公室出租' || str(p.bizIncome) === '辦公室繳租') return 'rent';
    if (isCopyIncome(p.bizIncome)) return 'copy';
    return '';
  }
  function eligibility(row) {
    var k = kindOf(row);
    if (k) return { ok: true, kind: k, reason: '' };
    return { ok: false, kind: '', reason: '不是辦公室出租／辦公室繳租或影印／傳真費案件' };
  }

  function styleOf(cell) {
    return JSON.parse(JSON.stringify(cell.style || {}));
  }
  function applyStyle(cell, style) {
    cell.style = JSON.parse(JSON.stringify(style || {}));
  }
  function copyRowStyle(ws, fromR, toR, lastCol, height) {
    var src = ws.getRow(fromR);
    var dst = ws.getRow(toR);
    if (height) dst.height = height;
    for (var c = 1; c <= lastCol; c++) applyStyle(dst.getCell(c), styleOf(src.getCell(c)));
  }

  function fillRentRow(ws, r, row) {
    var p = row.payload || {};
    var c = splitClient(p);
    var styles = [];
    var tpl = ws.getRow(3);
    var last = 34;
    for (var i = 1; i <= last; i++) styles[i] = styleOf(tpl.getCell(i));
    copyRowStyle(ws, 3, r, last, tpl.height || 30);
    function put(col, val) {
      if (val === '' || val == null) return;
      ws.getRow(r).getCell(col).value = val;
    }
    put(1, venueShort(p.venue));
    put(2, str(p.officeRoom));
    put(3, '國泰'); // 入帳：處長核定匯出預設，表單不加欄位
    put(4, c.name);
    put(5, c.tax);
    var dep = parseNum(p.deposit);
    if (dep == null) dep = parseNum(p.remitDeposit);
    if (dep != null) put(6, dep);
    put(7, '月繳'); // 繳款：處長核定匯出預設，表單不加欄位
    var price = parseNum(p.periodPrice);
    if (price == null) price = parseNum(p.remitRent);
    if (price != null) put(8, price);
    var start = parseDate(p.contractStart);
    var end = parseDate(p.contractEnd);
    if (start) put(10 - 1, start); // I
    if (end) put(10, end);         // J
    // K–AH 各月租金入賬日、發票號碼：表單沒有月份明細，全部留空
    var warn = [];
    if (!c.name) warn.push('沒有公司名稱');
    if (!c.tax) warn.push('沒有統編');
    if (!str(p.officeRoom)) warn.push('沒有辦公室房號');
    if (price == null) warn.push('沒有月租金');
    if (!start || !end) warn.push('沒有合約起迄');
    return warn;
  }

  function fillCopyRow(ws, r, row) {
    var p = row.payload || {};
    var c = splitClient(p);
    copyRowStyle(ws, 2, r, 7, ws.getRow(2).height);
    function put(col, val) {
      if (val === '' || val == null) return;
      ws.getRow(r).getCell(col).value = val;
    }
    put(1, venueShort(p.venue));
    var month = normalizeRocMonth(p.copyMonth) || (p.remitDate ? rocMonth(p.remitDate) : '');
    put(2, month);
    put(3, c.name);
    var attr = str(p.bizIncome);
    if (attr === '影印費' || attr === '傳真費' || attr === '影印/傳真費') put(4, attr);
    var amt = parseNum(p.remitAmount);
    if (amt == null) amt = parseNum(p.remitCopy);
    if (amt == null) amt = parseNum(p.invoiceAmount);
    if (amt != null) put(5, amt);
    // F 發票號碼：表單沒有，留空
    put(7, invoiceKind(p.invoiceType));
    var warn = [];
    if (!c.name) warn.push('沒有公司名稱');
    if (!month) warn.push('沒有月份');
    if (amt == null) warn.push('沒有金額');
    return warn;
  }

  /**
   * @returns {Promise<{buffer:ArrayBuffer, count:number, sheets:string[], rent:number, copy:number, skipped:Array, warnings:Array}>}
   */
  async function build(ExcelJS, tpl, rows) {
    var rentRows = [];
    var copyRows = [];
    var skipped = [];
    (rows || []).forEach(function (r) {
      var k = kindOf(r);
      if (k === 'rent') rentRows.push(r);
      else if (k === 'copy') copyRows.push(r);
      else skipped.push({ id: r.id, reason: eligibility(r).reason });
    });
    if (!rentRows.length && !copyRows.length) {
      throw new Error('勾選的案件都不能匯出到辦公室租金／影印費表' + (skipped[0] ? '：' + skipped[0].reason : ''));
    }
    function byTime(a, b) {
      return String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || (a.id - b.id);
    }
    rentRows.sort(byTime);
    copyRows.sort(byTime);

    var wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl);
    var rentWs = wb.getWorksheet('辦公室租金') || wb.worksheets[0];
    var copyWs = wb.getWorksheet('影印費') || wb.worksheets[1];
    function clearRowValues(ws, r, lastCol) {
      var row = ws.getRow(r);
      for (var c = 1; c <= lastCol; c++) row.getCell(c).value = null;
    }
    // 清掉範本裡的示範列，只留標題與樣式
    clearRowValues(rentWs, 3, 34);
    for (var cr = 2; cr <= Math.max(copyWs.rowCount, 3); cr++) clearRowValues(copyWs, cr, 7);
    updateRentYearHeaders(rentWs);
    var warnings = [];

    rentRows.forEach(function (row, i) {
      var r = 3 + i;
      var w = fillRentRow(rentWs, r, row);
      if (w.length) warnings.push({ id: row.id, sheet: '辦公室租金', warn: w });
    });
    if (rentRows.length) rentWs.autoFilter = 'A2:AH' + (2 + rentRows.length);

    copyRows.forEach(function (row, i) {
      var r = 2 + i;
      var w = fillCopyRow(copyWs, r, row);
      if (w.length) warnings.push({ id: row.id, sheet: '影印費', warn: w });
    });

    var sheets = [];
    if (rentRows.length) sheets.push('辦公室租金');
    if (copyRows.length) sheets.push('影印費');
    var buffer = await wb.xlsx.writeBuffer();
    return {
      buffer: buffer,
      count: rentRows.length + copyRows.length,
      rent: rentRows.length,
      copy: copyRows.length,
      sheets: sheets,
      skipped: skipped,
      warnings: warnings
    };
  }

  global.OfficeRentCopyXlsx = { build: build, kindOf: kindOf, eligibility: eligibility };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.OfficeRentCopyXlsx;
})(typeof window !== 'undefined' ? window : globalThis);
