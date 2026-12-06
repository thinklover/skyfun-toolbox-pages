/**
 * 營業處名單（全站共用）
 * - 北二處、北三處已合併為「新北二處」（處長：涂雅雯）。
 * - 舊資料（資料庫、舊紀錄）仍可能寫「北二處／北三處」，讀取與顯示一律換成新名稱，不必改資料。
 * - 桃一處已列入名單。
 * 處長名字依 mgr-report 的處長對照表（新北二處依主管指示為涂雅雯）。
 */
(function (global) {
  'use strict';

  var ALIAS = { '北二處': '新北二處', '北三處': '新北二處' };

  var HEAD = {
    '北一處': '曾胥焱',
    '新北二處': '涂雅雯',
    '北五處': '陳玉原',
    '宜一處': '康舒凱',
    '基一處': '張議陽',
    '桃一處': '簡為倢',
    '竹一處': '蔡佳祐',
    '中一處': '黃岳澤',
    '中二處': '賴重丞',
    '中三處': '吳震',
    '中四處': '吳清蓮',
    '中五處': '童翊桓',
    '中六處': '蘇睿雅',
    '彰一處': '蕭湘芩',
    '嘉一處': '葉孟德',
    '南一處': '林信良',
    '南二處': '葉建志',
    '高一處': '張瑜心',
    '高二處': '陳柏達'
  };

  var LIST = [
    '北一處', '新北二處', '北四處', '北五處', '宜一處', '基一處', '桃一處', '竹一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '嘉一處',
    '南一處', '南二處', '高一處', '高二處'
  ];

  /** 舊名稱 → 新名稱；不在對照表的原樣回傳 */
  function canonical(name) {
    var s = String(name == null ? '' : name).trim();
    return ALIAS[s] || s;
  }

  /** 處長名字；沒有對照的回傳空字串 */
  function head(name) {
    return HEAD[canonical(name)] || '';
  }

  /** 下拉選單用文字：「新北二處（涂雅雯）」；沒有處長的只顯示處名 */
  function label(name) {
    var c = canonical(name);
    var h = HEAD[c];
    return h ? c + '（' + h + '）' : c;
  }

  /** 比對兩個處名是否同一個處（舊名與新名視為同一處） */
  function same(a, b) {
    return !!a && canonical(a) === canonical(b);
  }

  /** 資料庫 team 欄位是否屬於該處（新北二處包含 北二處、北三處 的舊寫法） */
  function teamMatches(team, name) {
    var t = String(team || '');
    var c = canonical(name);
    if (!c) return false;
    if (t.indexOf(c) >= 0) return true;
    return Object.keys(ALIAS).some(function (old) {
      return ALIAS[old] === c && t.indexOf(old) >= 0;
    });
  }

  global.OfficeDirectory = {
    list: function () { return LIST.slice(); },
    canonical: canonical,
    head: head,
    label: label,
    same: same,
    teamMatches: teamMatches
  };
})(window);
