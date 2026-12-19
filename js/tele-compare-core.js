/**
 * 行政專區：電服案件比對核心（UMD，前端與 Node 單元測試共用，純邏輯、不連網）
 *
 * 功能：
 * 1. 地址國字／數字正規化（如 15樓之7 ↔ 十五樓之7、四樓之12 ↔ 4樓之12、21樓 ↔ 二十一樓、B1 ↔ 地下1樓、台北市 ↔ 臺北市）
 * 2. LINE 群組聊天紀錄解析：電服派案範本（派案編號、地址、類型、線上、線下、備註、來源）＋客服／客滿派案範本（派案編號、派案地址、業務、案件類型）
 * 3. 案件類型對應：電服-間媒↔新媒合-電銷-間、電服-直媒↔新媒合-電銷-直、電服-爬蟲↔新媒合-爬蟲、客服／客滿↔新媒合-客服-間／直
 * 4. 比對公司系統合約清單（業務姓名與案件類型）、狀態篩選、統計與 CSV 匯出
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TeleCompareCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CN_DIG = { '〇': 0, '零': 0, '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

  function cnToNum(str) {
    if (!str) return '';
    if (str.indexOf('百') >= 0 || str.indexOf('十') >= 0) {
      var total = 0;
      var cur = 0;
      for (var i = 0; i < str.length; i++) {
        var ch = str[i];
        if (CN_DIG[ch] != null) {
          cur = CN_DIG[ch];
        } else if (ch === '百') {
          total += (cur || 1) * 100;
          cur = 0;
        } else if (ch === '十') {
          total += (cur || 1) * 10;
          cur = 0;
        }
      }
      total += cur;
      return String(total);
    }
    var out = '';
    for (var j = 0; j < str.length; j++) {
      out += CN_DIG[str[j]] != null ? String(CN_DIG[str[j]]) : str[j];
    }
    return out;
  }

  /** 地址正規化：全半形一致、台→臺、去除空白與尾註、B1→地下1樓、中文數字→阿拉伯數字、樓層統一 N樓／N樓之M */
  function normAddr(raw) {
    var s = String(raw == null ? '' : raw);
    try { s = s.normalize('NFKC'); } catch (_) {}
    s = s.replace(/[\s\u200B-\u200D\uFEFF]+/g, '');
    s = s.replace(/[（(][^）)]*[）)]$/g, '');
    s = s.replace(/台/g, '臺')
      .replace(/^臺灣/, '')
      .replace(/^\d{3,6}(?=\D)/, '')
      .replace(/[－—–﹣‐‑−]/g, '-')
      .replace(/[，,。.、]/g, '');
    s = s.replace(/[Bb](\d+)/g, '地下$1樓');
    s = s.replace(/[〇零一二兩三四五六七八九十百]+/g, function (m) { return cnToNum(m); });
    s = s.replace(/\d+鄰/g, '');
    s = s.replace(/[Ff](?![A-Za-z])/g, '樓');
    s = s.replace(/(\d+)樓-(\d+)/g, '$1樓之$2');
    s = s.replace(/(\d+)-(\d+)樓/g, '$1樓之$2');
    s = s.replace(/號-(\d+)/g, '號之$1');
    s = s.replace(/(\d+)(?:樓|層)/g, '$1樓');
    s = s.replace(/(\d+樓(?:之\d+)?)室$/g, '$1');
    return s;
  }

  function splitBaseFloor(norm) {
    var m = /^(.*?號(?:之\d+)?)(.*)$/.exec(String(norm || ''));
    return m ? { base: m[1], floor: m[2] } : { base: String(norm || ''), floor: '' };
  }

  function cleanName(raw) {
    var s = String(raw == null ? '' : raw);
    try { s = s.normalize('NFKC'); } catch (_) {}
    s = s.replace(/[（(][^）)]*[）)]/g, '').trim();
    s = s.replace(/^@+/, '').trim();
    var parts = s.split(/\s+/);
    return parts[0] || '';
  }

  function mapExpectedType(source, rawType) {
    var t = String(rawType == null ? '' : rawType);
    try { t = t.normalize('NFKC'); } catch (_) {}
    t = t.replace(/[－—–﹣‐‑−]/g, '-').replace(/\s+/g, '').trim();
    if (!t) return '';
    if (/電[服電銷].*間媒?/.test(t) || t === '間媒' || t === '電服間媒') return '新媒合-電銷-間';
    if (/電[服電銷].*直媒?/.test(t) || t === '直媒' || t === '電服直媒') return '新媒合-電銷-直';
    if (t.indexOf('爬蟲') >= 0) return '新媒合-爬蟲';
    if (/客服.*間/.test(t) || /客滿.*間/.test(t)) return '新媒合-客服-間';
    if (/客服.*直/.test(t) || /客滿.*直/.test(t)) return '新媒合-客服-直';
    if (/^(?:多元|元多).*間/.test(t)) return '新媒合-多元-間';
    if (/^(?:多元|元多).*直/.test(t)) return '新媒合-多元-直';
    return t;
  }

  function makeDedupKey(item) {
    var no = String(item.dispatchNo || '').trim().replace(/\s+/g, '');
    var na = item.normAddr || normAddr(item.address || '');
    return [item.source || '', no || na, na].join('|');
  }

  /** 解析 LINE 群組聊天紀錄（支援貼上單則／多則派案，也支援完整 LINE 匯出 .txt） */
  function parseLineChat(text) {
    var raw = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    var lines = raw.split('\n');
    var curDate = '';
    var msgs = [];
    var cur = null;

    var hasHeader = /(?:^|\n)(?:\d{4}[./-]\d{2}[./-]\d{2}|\d{2}:\d{2}\s)/.test(raw);
    if (hasHeader) {
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var md = /^(\d{4}[./-]\d{2}[./-]\d{2})\s*(?:星期|週|\(|$)/.exec(line.trim());
        if (md) {
          curDate = md[1].replace(/[/-]/g, '.');
          continue;
        }
        var mt = /^(\d{2}:\d{2})\s+(.*)$/.exec(line);
        if (mt) {
          if (cur) msgs.push(cur);
          cur = { date: curDate, time: mt[1], lines: [mt[2]] };
        } else if (cur) {
          cur.lines.push(line);
        } else if (line.trim()) {
          cur = { date: curDate, time: '', lines: [line] };
        }
      }
      if (cur) msgs.push(cur);
    } else {
      // 直接貼上單則或多則派案範本（以「派案編號」切段）
      var chunks = raw.split(/(?=(?:📌|\(thumbtack\))?(?:電服派案|客服部?派案|客滿派案|派案編號[：:]))/);
      for (var k = 0; k < chunks.length; k++) {
        if (chunks[k].trim()) msgs.push({ date: '', time: '', lines: chunks[k].split('\n') });
      }
    }

    var seen = Object.create(null);
    var out = [];
    var skipped = 0;

    for (var mIdx = 0; mIdx < msgs.length; mIdx++) {
      var m = msgs[mIdx];
      var body = m.lines.join('\n');
      if (body.indexOf('派案編號') < 0) continue;

      var noM = /派案編號[：:]\s*([^\n\r]+)/.exec(body);
      var addrM = /(?:派案地址|地址)[：:]\s*([^\n\r]+)/.exec(body);
      var dispatchNo = noM ? noM[1].trim() : '';
      var address = addrM ? addrM[1].trim() : '';

      var source = '';
      var rawType = '';
      var groupSales = '';
      var offlineSales = '';
      var note = '';
      var origin = '';

      if (/(?:^|\n)\s*線上[：:]/.test(body) || /(?:^|\n)\s*類型[：:]\s*(?:電服|電電|電銷|多元|元多|客服)/.test(body)) {
        source = '電服';
        var tM = /(?:^|\n)\s*類型[：:]\s*([^\n\r]+)/.exec(body);
        var oM = /(?:^|\n)\s*線上[：:]\s*([^\n\r]+)/.exec(body);
        var offM = /(?:^|\n)\s*線下[：:]\s*([^\n\r]+)/.exec(body);
        var nM = /(?:^|\n)\s*備註[：:]\s*([^\n\r]+)/.exec(body);
        var srcM = /(?:^|\n)\s*來源[：:]\s*([^\n\r]+)/.exec(body);
        rawType = tM ? tM[1].trim() : '';
        groupSales = oM ? cleanName(oM[1]) : '';
        offlineSales = offM ? cleanName(offM[1]) : '';
        note = nM ? nM[1].trim() : '';
        origin = srcM ? srcM[1].trim() : '';
      } else if (body.indexOf('案件類型') >= 0 || body.indexOf('客服部派案') >= 0 || body.indexOf('客服派案') >= 0 || body.indexOf('客滿') >= 0 || body.indexOf('【系統資訊】') >= 0) {
        source = '客服';
        var ctM = /案件類型[：:]\s*([^\n\r]+)/.exec(body);
        var sM = /(?:^|\n)\s*業務[：:]\s*([^\n\r]+)/.exec(body);
        rawType = ctM ? ctM[1].trim() : '';
        groupSales = sM ? cleanName(sM[1]) : '';
      } else {
        skipped += 1;
        continue;
      }

      if (!address || !groupSales) {
        skipped += 1;
        continue;
      }

      var expectedType = mapExpectedType(source, rawType);
      var norm = normAddr(address);
      var rec = {
        dispatchDate: m.date || '',
        dispatchTime: m.time || '',
        source: source,
        dispatchNo: dispatchNo,
        address: address,
        normAddr: norm,
        groupSales: groupSales,
        offlineSales: offlineSales,
        rawType: rawType,
        expectedType: expectedType,
        dispatchNote: note,
        origin: origin
      };
      rec.dedupKey = makeDedupKey(rec);
      if (seen[rec.dedupKey]) continue;
      seen[rec.dedupKey] = true;
      out.push(rec);
    }

    return {
      rows: out,
      skipped: skipped,
      teleCount: out.filter(function (r) { return r.source === '電服'; }).length,
      csCount: out.filter(function (r) { return r.source === '客服'; }).length
    };
  }

  var STATUS_RANK = {
    '已生效': 9, '複審通過': 8, '複審中': 8, '解約中': 7, '更換房東房客': 7,
    '預審通過': 6, '待產編': 6, '預審中': 5, '已到期': 4, '已解約生效': 3,
    '解約退件': 3, '暫存': 2, '已停用': 0
  };

  function pickBestContract(cands) {
    return cands.slice().sort(function (a, b) {
      var actA = a.st !== '已停用' ? 1 : 0;
      var actB = b.st !== '已停用' ? 1 : 0;
      if (actA !== actB) return actB - actA;
      var rA = STATUS_RANK[a.st] != null ? STATUS_RANK[a.st] : 2;
      var rB = STATUS_RANK[b.st] != null ? STATUS_RANK[b.st] : 2;
      if (rA !== rB) return rB - rA;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    })[0];
  }

  function normalizeContractRow(r) {
    if (!r || typeof r !== 'object') return null;
    var addr = r.addr || r.rentAddress || r['租賃地址'] || r['物件地址'] || r['地址'] || '';
    if (!String(addr).trim()) return null;
    return {
      id: r.id != null ? r.id : (r['合約ID'] || r['合約編號'] || ''),
      n: String(r.n || r.matchNo || r['媒合編號'] || '').trim(),
      st: String(r.st || r.displayStatus || r.applyStatus || r['狀態'] || r['資料狀態'] || '').trim(),
      ct: String(r.ct || r.contratType || r['委託類型'] || '').trim(),
      ft: String(r.ft || r.contratFromType || r['案件類型'] || r['案件來源'] || '').trim(),
      sl: String(r.sl || r.sales || r['業務'] || r['業務姓名'] || '').trim(),
      so: String(r.so || r.salesOffice || r['營業處'] || '').trim(),
      addr: String(addr).trim(),
      ls: String(r.ls || r.leaseStart || r['起租日'] || '').trim()
    };
  }

  function parseCsvLine(line) {
    var out = [];
    var cur = '';
    var inQ = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (inQ) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else {
        if (ch === '"') inQ = true;
        else if (ch === ',') { out.push(cur); cur = ''; }
        else cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  /** 解析公司系統匯出檔（JSON 陣列／物件或 CSV） */
  function parseContractsInput(input) {
    if (Array.isArray(input)) {
      return input.map(normalizeContractRow).filter(Boolean);
    }
    if (input && typeof input === 'object') {
      var arr = input.rows || input.data || input.contracts || input.items || [];
      return Array.isArray(arr) ? arr.map(normalizeContractRow).filter(Boolean) : [];
    }
    var txt = String(input == null ? '' : input).replace(/^\uFEFF/, '').trim();
    if (!txt) return [];
    if (txt[0] === '[' || txt[0] === '{') {
      var parsed = JSON.parse(txt);
      return parseContractsInput(parsed);
    }
    var lines = txt.replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim(); });
    if (lines.length < 2) return [];
    var headers = parseCsvLine(lines[0]).map(function (h) { return h.trim(); });
    var rows = [];
    for (var i = 1; i < lines.length; i++) {
      var cols = parseCsvLine(lines[i]);
      var obj = {};
      for (var c = 0; c < headers.length; c++) obj[headers[c]] = (cols[c] || '').trim();
      var norm = normalizeContractRow(obj);
      if (norm) rows.push(norm);
    }
    return rows;
  }

  /** 比對派案清單與公司系統合約清單 */
  function compareDispatches(dispatches, rawContracts) {
    var contracts = parseContractsInput(rawContracts);
    var byNorm = Object.create(null);
    var byBase = Object.create(null);

    for (var i = 0; i < contracts.length; i++) {
      var c = contracts[i];
      var na = normAddr(c.addr);
      if (!na) continue;
      if (!byNorm[na]) byNorm[na] = [];
      byNorm[na].push(c);
      var sp = splitBaseFloor(na);
      if (sp.base) {
        if (!byBase[sp.base]) byBase[sp.base] = [];
        byBase[sp.base].push({ na: na, floor: sp.floor, row: c });
      }
    }

    var results = [];
    for (var j = 0; j < (dispatches || []).length; j++) {
      var d = dispatches[j];
      var dna = d.normAddr || normAddr(d.address);
      var cands = byNorm[dna] || [];
      var matchKind = cands.length ? 'exact' : '';

      if (!cands.length) {
        var dsp = splitBaseFloor(dna);
        var bList = byBase[dsp.base] || [];
        if (bList.length) {
          var sameFl = [];
          for (var k = 0; k < bList.length; k++) {
            if (bList[k].floor === dsp.floor) sameFl.push(bList[k].row);
          }
          if (sameFl.length) {
            cands = sameFl;
            matchKind = 'base_floor';
          } else if (!dsp.floor && bList.length === 1) {
            cands = [bList[0].row];
            matchKind = 'base_only';
          }
        }
      }

      var matchStatus = 'not_found';
      var sys = null;

      if (cands.length) {
        var exactBoth = cands.filter(function (r) {
          return cleanName(r.sl) === cleanName(d.groupSales) && (!d.expectedType || r.ft === d.expectedType);
        });
        if (exactBoth.length) {
          sys = pickBestContract(exactBoth);
          matchStatus = 'ok';
        } else {
          sys = pickBestContract(cands);
          var salesOk = cleanName(sys.sl) === cleanName(d.groupSales);
          var typeOk = d.expectedType ? (sys.ft === d.expectedType) : true;
          if (!salesOk && !typeOk) matchStatus = 'both_mismatch';
          else if (!salesOk) matchStatus = 'sales_mismatch';
          else if (!typeOk) matchStatus = 'type_mismatch';
          else matchStatus = 'ok';
        }
      }

      results.push({
        dedupKey: d.dedupKey || makeDedupKey(d),
        dispatchDate: d.dispatchDate || '',
        dispatchTime: d.dispatchTime || '',
        source: d.source || '電服',
        dispatchNo: d.dispatchNo || '',
        address: d.address || '',
        normAddr: dna,
        groupSales: d.groupSales || '',
        offlineSales: d.offlineSales || '',
        rawType: d.rawType || '',
        expectedType: d.expectedType || '',
        dispatchNote: d.dispatchNote || '',
        origin: d.origin || '',
        matchStatus: matchStatus,
        matchKind: matchKind,
        sysMatchNo: sys ? sys.n : '',
        sysStatus: sys ? sys.st : '',
        sysAddr: sys ? sys.addr : '',
        sysSales: sys ? sys.sl : '',
        sysOffice: sys ? sys.so : '',
        sysType: sys ? sys.ft : '',
        sysLeaseStart: sys ? sys.ls : '',
        trackStatus: normalizeTrackStatus(d.trackStatus),
        trackNote: String(d.trackNote || ''),
        updatedBy: String(d.updatedBy || ''),
        updatedAt: d.updatedAt || null
      });
    }
    return results;
  }

  function normalizeTrackStatus(s) {
    if (s === 'fixed' || s === 'not_tele' || s === 'pending') return s;
    return 'pending';
  }

  function isAnomaly(row) {
    return row && (row.matchStatus === 'sales_mismatch' || row.matchStatus === 'type_mismatch' || row.matchStatus === 'both_mismatch' || row.matchStatus === 'not_found');
  }

  function summarizeRows(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var s = {
      total: list.length,
      tele: 0,
      cs: 0,
      ok: 0,
      salesMismatch: 0,
      typeMismatch: 0,
      bothMismatch: 0,
      notFound: 0,
      pendingAnomaly: 0,
      fixed: 0,
      notTele: 0
    };
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (r.source === '電服') s.tele += 1;
      else if (r.source === '客服') s.cs += 1;
      if (r.matchStatus === 'ok') s.ok += 1;
      else if (r.matchStatus === 'sales_mismatch') s.salesMismatch += 1;
      else if (r.matchStatus === 'type_mismatch') s.typeMismatch += 1;
      else if (r.matchStatus === 'both_mismatch') s.bothMismatch += 1;
      else if (r.matchStatus === 'not_found') s.notFound += 1;

      var ts = normalizeTrackStatus(r.trackStatus);
      if (ts === 'fixed') s.fixed += 1;
      else if (ts === 'not_tele') s.notTele += 1;
      else if (isAnomaly(r)) s.pendingAnomaly += 1;
    }
    return s;
  }

  /** 錯誤類型：all 全部、type 案件類型不符（含兩者皆不符）、sales 業務不符（含兩者皆不符）、both 兩者皆不符 */
  function matchKind(r, kind) {
    var m = r && r.matchStatus;
    if (kind === 'type') return m === 'type_mismatch' || m === 'both_mismatch';
    if (kind === 'sales') return m === 'sales_mismatch' || m === 'both_mismatch';
    if (kind === 'both') return m === 'both_mismatch';
    return true;
  }

  function filterRows(rows, opts) {
    var o = opts || {};
    var tab = o.tab || 'all';
    var source = o.source || 'all';
    var q = String(o.query || '').trim().toLowerCase();
    var qNorm = q ? normAddr(q).toLowerCase() : '';
    var kind = o.kind || 'all';
    var year = o.year || 'all';

    return (Array.isArray(rows) ? rows : []).filter(function (r) {
      if (source !== 'all' && r.source !== source) return false;
      if (!matchKind(r, kind)) return false;
      if (!matchLeaseYear(r, year)) return false;
      var ts = normalizeTrackStatus(r.trackStatus);
      if (tab === 'anomaly') {
        if (!isAnomaly(r) || ts !== 'pending') return false;
      } else if (tab === 'mismatch') {
        if ((r.matchStatus !== 'sales_mismatch' && r.matchStatus !== 'type_mismatch' && r.matchStatus !== 'both_mismatch') || ts !== 'pending') return false;
      } else if (tab === 'errors_all') {
        if (r.matchStatus !== 'sales_mismatch' && r.matchStatus !== 'type_mismatch' && r.matchStatus !== 'both_mismatch') return false;
      } else if (tab === 'not_found') {
        if (r.matchStatus !== 'not_found') return false;
      } else if (tab === 'fixed') {
        if (ts !== 'fixed') return false;
      } else if (tab === 'not_tele') {
        if (ts !== 'not_tele') return false;
      } else if (tab === 'ok') {
        if (r.matchStatus !== 'ok') return false;
      }

      if (q) {
        var hay = [
          r.dispatchDate, r.dispatchNo, r.address, r.sysAddr, r.groupSales, r.offlineSales,
          r.sysSales, r.rawType, r.expectedType, r.sysType, r.sysMatchNo, r.trackNote, r.dispatchNote
        ].join(' ').toLowerCase();
        var hayNorm = (r.normAddr || normAddr(r.address)).toLowerCase();
        if (hay.indexOf(q) < 0 && (!qNorm || hayNorm.indexOf(qNorm) < 0)) return false;
      }
      return true;
    });
  }

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  var MATCH_LABEL = {
    ok: '完全相符',
    sales_mismatch: '業務不符',
    type_mismatch: '案件類型不符',
    both_mismatch: '業務與類型皆不符',
    not_found: '系統查無地址'
  };

  var TRACK_LABEL = {
    pending: '待處理',
    fixed: '已修正',
    not_tele: '不算電服件'
  };

  function toCsv(rows) {
    var header = [
      '派案日期', '來源', '派案編號', '群組地址', '系統地址', '媒合編號', '系統狀態',
      '系統起租日', '群組線上/業務', '系統業務', '群組類型', '預期系統類型', '系統實際類型',
      '比對結果', '處理狀態', '備註', '最後更新人', '最後更新時間'
    ];
    var lines = [header.map(csvCell).join(',')];
    for (var i = 0; i < (rows || []).length; i++) {
      var r = rows[i];
      lines.push([
        r.dispatchDate, r.source, r.dispatchNo, r.address, r.sysAddr, r.sysMatchNo, r.sysStatus,
        r.sysLeaseStart || '', r.groupSales, r.sysSales, r.rawType, r.expectedType, r.sysType,
        MATCH_LABEL[r.matchStatus] || r.matchStatus,
        TRACK_LABEL[normalizeTrackStatus(r.trackStatus)] || '待處理',
        r.trackNote, r.updatedBy, r.updatedAt || ''
      ].map(csvCell).join(','));
    }
    return '\uFEFF' + lines.join('\n');
  }

  /**
   * 起租日解析：相容民國 115/06/01、115-06-01、115.06.01 與西元 2026-06-01、2026/06/01。
   * 回傳 { year, rocYear, month, day, key }；無法解析回傳 null。
   */
  function parseLeaseStart(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return null;
    var m = s.match(/^(\d{2,4})\s*[\/.\-年]\s*(\d{1,2})\s*[\/.\-月]\s*(\d{1,2})/);
    if (!m) {
      m = s.match(/^(\d{3})(\d{2})(\d{2})$/) || s.match(/^(\d{4})(\d{2})(\d{2})$/);
      if (!m) return null;
    }
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var west = y >= 1911 ? y : y + 1911;
    return { year: west, rocYear: west - 1911, month: mo, day: d, key: west * 10000 + mo * 100 + d };
  }

  var LEASE_115_START_KEY = 20260101;
  var LEASE_116_START_KEY = 20270101;

  /** y115＝純 115 年（2026-01-01～2026-12-31）；y116＝116 年以後（2027-01-01 起）；before＝114 年以前（2025-12-31 含以前）；none＝沒有起租日 */
  function leaseYearBucket(row) {
    var p = parseLeaseStart(row && row.sysLeaseStart);
    if (!p) return 'none';
    if (p.key >= LEASE_116_START_KEY) return 'y116';
    return p.key >= LEASE_115_START_KEY ? 'y115' : 'before';
  }

  function matchLeaseYear(row, year) {
    var y = year || 'all';
    if (y === 'all') return true;
    return leaseYearBucket(row) === y;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** 例：「起租：115/06/01（115年）」；沒有起租日顯示「起租：—（無起租日）」 */
  function formatLeaseStartLabel(raw) {
    var p = parseLeaseStart(raw);
    if (!p) return '起租：—（無起租日）';
    return '起租：' + p.rocYear + '/' + pad2(p.month) + '/' + pad2(p.day) + '（' + p.rocYear + '年）';
  }

  /** 依系統起租日排序：dir='asc' 由舊到新、'desc' 由新到舊；沒有起租日的無論升降冪都排最後，同日起租維持原順序 */
  function sortByLeaseStart(rows, dir) {
    var sign = dir === 'desc' ? -1 : 1;
    return (Array.isArray(rows) ? rows : []).map(function (r, i) { return { r: r, i: i }; }).sort(function (a, b) {
      var pa = parseLeaseStart(a.r && a.r.sysLeaseStart);
      var pb = parseLeaseStart(b.r && b.r.sysLeaseStart);
      if (pa && pb && pa.key !== pb.key) return sign * (pa.key - pb.key);
      if (pa && !pb) return -1;
      if (!pa && pb) return 1;
      return a.i - b.i;
    }).map(function (x) { return x.r; });
  }

  return {
    parseLeaseStart: parseLeaseStart,
    leaseYearBucket: leaseYearBucket,
    matchLeaseYear: matchLeaseYear,
    formatLeaseStartLabel: formatLeaseStartLabel,
    sortByLeaseStart: sortByLeaseStart,
    sortByLeaseStartDesc: function (rows) { return sortByLeaseStart(rows, 'desc'); },
    cnToNum: cnToNum,
    normAddr: normAddr,
    splitBaseFloor: splitBaseFloor,
    cleanName: cleanName,
    mapExpectedType: mapExpectedType,
    makeDedupKey: makeDedupKey,
    parseLineChat: parseLineChat,
    parseContractsInput: parseContractsInput,
    compareDispatches: compareDispatches,
    normalizeTrackStatus: normalizeTrackStatus,
    isAnomaly: isAnomaly,
    summarizeRows: summarizeRows,
    filterRows: filterRows,
    matchKind: matchKind,
    toCsv: toCsv,
    MATCH_LABEL: MATCH_LABEL,
    TRACK_LABEL: TRACK_LABEL
  };
});
