/**
 * 客訴回報：用地址查案件（媒合編號、代管業務、縣市、期數、處所）
 * 資料來源：管報 Worker 的合約清單（公司系統 Contrat/SearchContracts），每筆有
 *   n 媒合編號、sl 業務、so 營業處、city 縣市、p 期數、addr 地址、st 狀態、ct 委託類型、ls／le 起迄日。
 * 這個檔案前端與 Worker 共用（UMD），只做比對，不連網、不存資料。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ComplaintAddressMatch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CN = { '〇': 0, '零': 0, '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

  function cnToNum(str) {
    if (str.indexOf('十') < 0) {
      var n = '';
      for (var i = 0; i < str.length; i++) n += CN[str[i]];
      return n;
    }
    var parts = str.split('十');
    var tens = parts[0] ? CN[parts[0]] : 1;
    var ones = parts[1] ? CN[parts[1]] : 0;
    return String(tens * 10 + ones);
  }

  /** 地址正規化：全形→半形、台→臺、中文數字→阿拉伯數字、樓層統一寫成「N樓」「N樓之M」，去掉空白、郵遞區號、鄰 */
  function normAddr(input) {
    var s = String(input == null ? '' : input);
    try { s = s.normalize('NFKC'); } catch (e) { /* keep */ }
    s = s.replace(/[\s\u200B-\u200D\uFEFF]/g, '')
      .replace(/台/g, '臺')
      .replace(/^臺灣/, '')
      .replace(/^\d{3,6}(?=\D)/, '')
      .replace(/[－—–﹣‐‑]/g, '-')
      .replace(/[，,。.、]/g, '');
    s = s.replace(/[〇零一二兩三四五六七八九十]+/g, function (m) { return cnToNum(m); });
    s = s.replace(/\d+鄰/g, '').replace(/[Ff](?![A-Za-z])/g, '樓');
    s = s.replace(/(\d+)樓-(\d+)/g, '$1樓之$2');
    s = s.replace(/(\d+)-(\d+)樓/g, '$1樓之$2');
    s = s.replace(/號-(\d+)/g, '號之$1');
    s = s.replace(/(\d+)(?:樓|層)/g, '$1樓');
    return s;
  }

  /** 拆成「到號為止」與「樓層以後」兩段 */
  function splitFloor(norm) {
    var m = /^(.*?號)(.*)$/.exec(norm);
    return m ? { base: m[1], floor: m[2] } : { base: norm, floor: '' };
  }

  function cleanPeriod(p) {
    return String(p || '').replace(/\s+/g, '').replace(/期$/, '');
  }

  function isManaged(row) { return row.ct === '代管'; }
  var STATUS_RANK = { '已生效': 9, '解約中': 7, '更換房東房客': 7, '複審通過': 8, '複審中': 8, '預審通過': 6, '預審中': 5, '待產編': 6, '已到期': 4, '已解約生效': 3, '解約退件': 3, '暫存': 1, '已停用': 0 };

  function dateKey(s) {
    var m = /^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/.exec(String(s || ''));
    return m ? (+m[1]) * 10000 + (+m[2]) * 100 + (+m[3]) : 0;
  }

  /** 合約排序：代管 > 其他、狀態有效 > 失效、起租日新 > 舊 */
  function contractRank(row) {
    return (isManaged(row) ? 1000000000 : 0) + (STATUS_RANK[row.st] == null ? 2 : STATUS_RANK[row.st]) * 100000000 / 10 + dateKey(row.ls) / 1000;
  }

  function isHumanSales(name) {
    var s = String(name || '').trim();
    return !!s && s !== '公司' && s !== '—';
  }

  /**
   * rows：管報合約清單；query：使用者輸入的地址；opts.limit 最多回傳幾筆（預設 30）
   * 回傳 { ok, query, exactFloor, items:[{ matchNo, agent, city, phase, office, address, contractType, status, leaseStart, leaseEnd, score }] }
   * items 依「地址吻合度 → 合約排序」由好到壞，第一筆就是建議帶入的。
   */
  function search(rows, query, opts) {
    var limit = (opts && opts.limit) || 30;
    var q = normAddr(query);
    var res = { ok: true, query: String(query || ''), items: [] };
    if (q.replace(/\d/g, '').length < 2 && q.length < 4) return { ok: false, query: res.query, error: '請至少輸入路名或更完整的地址', items: [] };
    var qs = splitFloor(q);
    var qHasNo = /號/.test(q);
    var qHasFloor = !!qs.floor;
    var hits = [];
    var byAddr = {};
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || !r.addr) continue;
      var na = r._na || (r._na = normAddr(r.addr));
      byAddr[na] = byAddr[na] || [];
      byAddr[na].push(r);
      var score = 0;
      if (na === q) score = 100;
      else if (qHasNo) {
        var rs = splitFloor(na);
        var cut = rs.base.length - qs.base.length;
        /* 查詢可以省略縣市區，但門牌前一個字不能是數字（避免 16 號比到 116 號） */
        if (cut >= 0 && rs.base.slice(cut) === qs.base && (cut === 0 || !/\d$/.test(rs.base.slice(0, cut)))) {
          if (!qHasFloor) score = 80;
          else if (rs.floor === qs.floor) score = 100;
          else score = 60; /* 同一門牌、不同樓層 */
        }
      } else if (na.indexOf(q) >= 0) score = 50;
      if (score) hits.push({ row: r, score: score });
    }
    if (hits.length) {
      var top = 0;
      hits.forEach(function (h) { if (h.score > top) top = h.score; });
      res.exactFloor = top === 100;
    }
    hits.sort(function (a, b) {
      return b.score - a.score || contractRank(b.row) - contractRank(a.row);
    });
    var items = [];
    var seen = {};
    for (var k = 0; k < hits.length && items.length < limit; k++) {
      var row = hits[k].row;
      var key = row.n || row.id;
      if (seen[key]) continue;
      seen[key] = 1;
      /* 業務是「公司」（包租／轉租／業支代案）時，改用同地址代管合約上的業務與處所 */
      var agent = row.sl;
      var office = row.so;
      var sibs = byAddr[row._na] || [];
      if (!isHumanSales(agent)) {
        var sib = sibs.filter(function (x) { return isManaged(x) && isHumanSales(x.sl) && x.st !== '已停用'; })
          .sort(function (a, b) { return contractRank(b) - contractRank(a); })[0];
        if (sib) { agent = sib.sl; office = sib.so; }
      }
      items.push({
        matchNo: row.n || '',
        agent: isHumanSales(agent) ? agent : '',
        agentRaw: row.sl || '',
        officeRaw: row.so || '',
        city: row.city || '',
        phase: cleanPeriod(row.p),
        office: office || '',
        address: row.addr,
        contractType: row.ct || '',
        status: row.st || '',
        leaseStart: row.ls || '',
        leaseEnd: row.le || '',
        score: hits[k].score
      });
    }
    res.items = items;
    return res;
  }

  return { normAddr: normAddr, splitFloor: splitFloor, search: search, cleanPeriod: cleanPeriod };
});
