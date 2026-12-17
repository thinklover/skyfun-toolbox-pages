/**
 * 租管師專區：各地區有效件數（各縣市已生效公司件）
 */
(function (global) {
  'use strict';

  var API = String(global.EFFECTIVE_CASES_API || 'https://skyfun-effective-cases.dahwork123.workers.dev').replace(/\/$/, '');

  function $(id) { return document.getElementById(id); }

  var HIDE_COUNTIES = ['苗栗縣', '雲林縣', '屏東縣', '澎湖縣', '金門縣', '連江縣'];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' });
    } catch (e) {
      return '';
    }
  }

  function num(n) {
    var v = Number(n);
    if (!Number.isFinite(v)) return '無資料';
    return v.toLocaleString('zh-TW');
  }

  function render(data) {
    var root = $('rme-body');
    var meta = $('rme-meta');
    if (!root) return;
    if (!data || !data.ok) {
      if (meta) meta.textContent = '資料期間：無資料';
      root.innerHTML = '<p class="rme-empty">無資料</p>';
      return;
    }
    var when = fmtTime(data.computedAt);
    var src = fmtTime(data.contractsFetchedAt);
    var range = data.leaseRange && data.leaseRange.start && data.leaseRange.end
      ? ('起租日 ' + data.leaseRange.start + '～' + data.leaseRange.end + '。')
      : '';
    if (meta) {
      meta.textContent = '合計 ' + num(data.total) + ' 件'
        + (when ? ('｜彙總 ' + when) : '')
        + (src ? ('｜合約快照 ' + src) : '');
    }
    var html = '<p class="rme-note">只算代管欄是「公司」、狀態已生效的件（業務欄不算）。包租與轉租同一地址只算一件，代管另計。' + esc(range) + '每天早上 8:00 依管報已抓完的合約重新彙總，不另外登入公司系統。</p>';
    (data.regions || []).forEach(function (region) {
      html += '<section class="rme-region"><h3>' + esc(region.name) + '<span>' + esc(num(region.n)) + ' 件</span></h3><div class="rme-grid">';
      (region.cities || []).forEach(function (city) {
        /* 12/17 處長 T-151：不顯示苗栗縣、雲林縣、屏東縣、澎湖縣、金門縣、連江縣。只在件數為 0 時隱藏，
           各區合計與總計一律用 Worker 給的數字（不在前端重算）；若哪天這幾縣有件數就照常顯示，避免畫面加總對不起來 */
        if (HIDE_COUNTIES.indexOf(city.city) >= 0 && !(Number(city.n) > 0)) return;
        html += '<div class="rme-card"><span>' + esc(city.city) + '</span><b>' + esc(num(city.n)) + '</b></div>';
      });
      html += '</div></section>';
    });
    if (data.other && data.other.length) {
      html += '<section class="rme-region"><h3>其他<span>' + esc(num(data.other.reduce(function (s, x) { return s + (Number(x.n) || 0); }, 0))) + ' 件</span></h3><div class="rme-grid">';
      data.other.forEach(function (city) {
        html += '<div class="rme-card"><span>' + esc(city.city) + '</span><b>' + esc(num(city.n)) + '</b></div>';
      });
      html += '</div></section>';
    }
    root.innerHTML = html;
  }

  async function mount() {
    var root = $('rme-body');
    if (root) root.innerHTML = '<p class="rme-empty">讀取中…</p>';
    try {
      var res = await fetch(API + '/api/effective-cases', { cache: 'no-cache' });
      var data = await res.json();
      render(data);
    } catch (e) {
      render(null);
    }
  }

  global.RentmgrEffective = { mount: mount };
})(window);
