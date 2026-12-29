/**
 * T-256（處長 為倢 2026-12-29）：財會專區「唯讀模式」畫面——給部門＝客服部的人與個人「陳品蓁」。
 *
 * - 是否唯讀由 toolbox-auth.js 的 skyfunAuth.isFinanceCsReadonly() 決定（賴言甫等原本就有財會權限的人不算唯讀，照舊走原畫面）。
 * - 只呼叫新的 RPC public.fin_report_cs_readonly(p_token)（載入更多時另帶 p_before_id）；不呼叫 fin_report_mine、
 *   fin_report_list_for_finance 或任何其他財會查詢，也沒有任何送件／補件／編輯／刪除／止付／改狀態／上傳按鈕。
 * - 只顯示伺服器依「個人負責區域」（public.fin_report_cs_viewer_scopes）篩出的案件；前端不猜、不寫死任何人的區域。
 * - RPC 尚未套用（找不到函式）、呼叫失敗、或回傳尚未設定區域：一律顯示「唯讀模式：尚未設定負責區域，請洽管理員」，不丟出頁面錯誤。
 * - 登入切換、登出：toolbox-auth.js 的 syncAdminZoneEntry 會呼叫 FinCsReadonly.sync()，清掉畫面與記憶體中的資料；
 *   進行中的請求回來時若已換人（token／帳號不同）就丟棄。
 *
 * 約定的回傳格式（成功）：
 *   { ok: true, configured: true|false, offices: [..], areas: [..], rows: [ 列 ], hasMore: bool, nextBeforeId: number|null }
 *   列：{ id, createdAt, office, area, issueType, item, status, address, fullName, handledAt, rejectedAt, rejectReason, stopPaused }
 * 失敗：{ ok: false, code: 'login'|'forbidden'|..., error }
 */
(function (global) {
  'use strict';

  var RPC = 'fin_report_cs_readonly';
  var ROOT_ID = 'fin-cs-readonly-root';
  var NOT_CONFIGURED = '唯讀模式：尚未設定負責區域，請洽管理員';
  var STATUS_TEXT = { submitted: '待處理', resubmitted: '已補件・待處理', processing: '處理中', rejected: '已退回', closed: '已結案' };

  var state = {
    key: '',        /* 目前資料屬於哪個登入（帳號 id＋token）；換人就清空 */
    seq: 0,         /* 每次請求遞增；舊請求回來時丟棄 */
    loading: false,
    loaded: false,
    configured: false,
    failed: false,
    offices: [],
    areas: [],
    rows: [],
    hasMore: false,
    nextBeforeId: null,
    search: ''
  };

  function auth() { return global.skyfunAuth || null; }
  function doc() { return global.document; }
  function $(id) { var d = doc(); return d ? d.getElementById(id) : null; }

  function isActive() {
    try {
      var a = auth();
      return !!(a && typeof a.isFinanceCsReadonly === 'function' && a.isFinanceCsReadonly());
    } catch (e) { return false; }
  }

  function token() {
    try { var a = auth(); return (a && typeof a.getToken === 'function' && a.getToken()) || ''; } catch (e) { return ''; }
  }

  function sessionKey() {
    var u = null;
    try { var a = auth(); u = a && typeof a.getUser === 'function' ? a.getUser() : null; } catch (e) { u = null; }
    var t = token();
    if (!u || !t) return '';
    return String(u.id || u.username || '') + '|' + t;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtWhen(v) {
    if (!v) return '';
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(v).slice(0, 16);
    try {
      return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch (e) {
      return d.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function reset() {
    state.seq += 1;
    state.key = '';
    state.loading = false;
    state.loaded = false;
    state.configured = false;
    state.failed = false;
    state.offices = [];
    state.areas = [];
    state.rows = [];
    state.hasMore = false;
    state.nextBeforeId = null;
    state.search = '';
  }

  function strList(v) {
    return Array.isArray(v) ? v.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean) : [];
  }

  function cleanRow(r) {
    if (!r || typeof r !== 'object') return null;
    var id = Number(r.id);
    if (!isFinite(id) || id <= 0) return null;
    return {
      id: id,
      createdAt: r.createdAt || '',
      office: String(r.office || ''),
      area: String(r.area || ''),
      issueType: String(r.issueType || ''),
      item: String(r.item || ''),
      status: String(r.status || 'submitted'),
      address: String(r.address || ''),
      fullName: String(r.fullName || ''),
      handledAt: r.handledAt || '',
      rejectedAt: r.rejectedAt || '',
      rejectReason: String(r.rejectReason || ''),
      stopPaused: r.stopPaused === true
    };
  }

  /** 伺服器回應 → 狀態。回傳 true 表示已設定區域且資料可用。 */
  function applyResponse(res, append) {
    if (!res || res.ok !== true || res.configured !== true) {
      state.configured = false;
      state.failed = !(res && res.ok === true);
      state.rows = [];
      state.hasMore = false;
      state.nextBeforeId = null;
      state.offices = [];
      state.areas = [];
      return false;
    }
    state.configured = true;
    state.failed = false;
    state.offices = strList(res.offices);
    state.areas = strList(res.areas);
    var rows = (Array.isArray(res.rows) ? res.rows : []).map(cleanRow).filter(Boolean);
    if (append) {
      var seen = {};
      state.rows.forEach(function (r) { seen[r.id] = true; });
      rows.forEach(function (r) { if (!seen[r.id]) state.rows.push(r); });
    } else {
      state.rows = rows;
    }
    state.hasMore = res.hasMore === true;
    var next = Number(res.nextBeforeId);
    state.nextBeforeId = state.hasMore && isFinite(next) && next > 0 ? next : null;
    if (!state.nextBeforeId) state.hasMore = false;
    return true;
  }

  async function load(append) {
    var a = auth();
    var key = sessionKey();
    if (!isActive() || !key || !a || typeof a.rpc !== 'function') {
      applyResponse(null, false);
      state.loaded = true;
      render();
      return;
    }
    if (state.key !== key) {
      reset();
      state.key = key;
    }
    var my = ++state.seq;
    state.loading = true;
    render();
    var args = { p_token: token() };
    if (append && state.nextBeforeId) args.p_before_id = state.nextBeforeId;
    var res = null;
    try {
      res = await a.rpc(RPC, args);
    } catch (e) {
      /* RPC 尚未套用（PGRST202／找不到函式）、網路錯誤、逾時：一律當作尚未設定，不往外丟、不改呼叫其他財會查詢 */
      res = null;
    }
    /* 換人／登出／又發了新請求：丟棄這次結果 */
    if (my !== state.seq || sessionKey() !== state.key || !isActive()) return;
    state.loading = false;
    state.loaded = true;
    if (append && !(res && res.ok === true && res.configured === true)) {
      /* 載入更多失敗：保留已載入的列，只停止「載入更多」 */
      state.hasMore = false;
      state.nextBeforeId = null;
    } else {
      applyResponse(res, append);
    }
    render();
  }

  function filteredRows() {
    var q = String(state.search || '').replace(/\s+/g, '').toLowerCase();
    if (!q) return state.rows;
    return state.rows.filter(function (r) {
      var hay = [r.id, r.office, r.area, r.issueType, r.item, STATUS_TEXT[r.status] || r.status, r.address, r.fullName]
        .join(' ').replace(/\s+/g, '').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function rowHtml(r) {
    var status = STATUS_TEXT[r.status] || r.status || '待處理';
    var meta = [];
    if (r.office) meta.push('處所：' + esc(r.office));
    if (r.area) meta.push('地區：' + esc(r.area));
    if (r.fullName) meta.push('填寫人：' + esc(r.fullName));
    if (r.createdAt) meta.push('送出：' + esc(fmtWhen(r.createdAt)));
    if (r.handledAt) meta.push('處理：' + esc(fmtWhen(r.handledAt)));
    var extra = '';
    if (r.status === 'rejected' && r.rejectReason) extra += '<p class="fin-cs-ro-reason">退件原因：' + esc(r.rejectReason) + '</p>';
    if (r.stopPaused) extra += '<p class="fin-cs-ro-reason">已暫停止付</p>';
    return '<li class="fin-cs-ro-row" data-fin-cs-ro-id="' + esc(r.id) + '">' +
      '<div class="fin-cs-ro-row-head"><span class="fin-cs-ro-status fin-cs-ro-status--' + esc(r.status) + '">' + esc(status) + '</span>' +
      '<span class="fin-cs-ro-type">' + esc(r.issueType) + (r.item ? '｜' + esc(r.item) : '') + '</span>' +
      '<span class="fin-cs-ro-no">#' + esc(r.id) + '</span></div>' +
      (r.address ? '<p class="fin-cs-ro-addr">' + esc(r.address) + '</p>' : '') +
      '<p class="fin-cs-ro-meta">' + meta.join('　') + '</p>' + extra +
      '</li>';
  }

  function headHtml() {
    return '<header class="adz-head"><div>' +
      '<p class="adz-kicker">星鴻社宅工具箱</p>' +
      '<h2 class="adz-title">📒 財會專區（唯讀）</h2>' +
      '<p class="adz-sub">此帳號只能查看負責區域的財會案件，不能送件、補件、編輯、刪除或上傳附件。</p>' +
      '</div></header>';
  }

  function render() {
    var root = $(ROOT_ID);
    if (!root) return;
    if (!isActive()) {
      root.hidden = true;
      root.innerHTML = '';
      return;
    }
    root.hidden = false;
    var html = headHtml();
    if (state.loading && !state.rows.length) {
      html += '<p class="fin-cs-ro-msg" data-fin-cs-ro="loading">唯讀模式：載入負責區域的案件中…</p>';
      root.innerHTML = html;
      return;
    }
    if (!state.configured) {
      html += '<p class="fin-cs-ro-msg fin-cs-ro-msg--warn" data-fin-cs-ro="not-configured">' + esc(NOT_CONFIGURED) + '</p>';
      root.innerHTML = html;
      return;
    }
    var scope = [];
    if (state.offices.length) scope.push('營業處：' + state.offices.map(esc).join('、'));
    if (state.areas.length) scope.push('地區：' + state.areas.map(esc).join('、'));
    html += '<p class="fin-cs-ro-scope" data-fin-cs-ro="scope">負責區域　' + scope.join('　') + '</p>';
    html += '<div class="fin-search-bar"><label class="sr-only" for="fin-cs-ro-search">搜尋案件</label>' +
      '<input id="fin-cs-ro-search" type="search" placeholder="快速搜尋：地址／項目／填寫人／類型…" autocomplete="off" value="' + esc(state.search) + '" /></div>';
    var list = filteredRows();
    if (!list.length) {
      html += '<p class="fin-cs-ro-msg" data-fin-cs-ro="empty">' + (state.rows.length ? '沒有符合搜尋的案件。' : '負責區域目前沒有財會案件。') + '</p>';
    } else {
      html += '<p class="fin-cs-ro-count">共 ' + list.length + ' 件' + (state.hasMore ? '（還有較舊的案件）' : '') + '</p>';
      html += '<ul class="fin-cs-ro-list" data-fin-cs-ro="list">' + list.map(rowHtml).join('') + '</ul>';
    }
    if (state.hasMore) {
      html += '<p><button type="button" class="btn btn-sm tone-slate-soft" data-fin-cs-ro-more="1"' + (state.loading ? ' disabled' : '') + '>' +
        (state.loading ? '載入中…' : '載入更多較舊案件') + '</button></p>';
    }
    root.innerHTML = html;
  }

  function bindRoot() {
    var root = $(ROOT_ID);
    if (!root || root.getAttribute('data-fin-cs-ro-bound')) return;
    root.setAttribute('data-fin-cs-ro-bound', '1');
    root.addEventListener('input', function (ev) {
      var t = ev.target;
      if (!t || t.id !== 'fin-cs-ro-search') return;
      state.search = String(t.value || '').slice(0, 80);
      var pos = t.selectionStart;
      render();
      var again = $('fin-cs-ro-search');
      if (again) {
        again.focus();
        try { again.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
      }
    });
    root.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('[data-fin-cs-ro-more]') : null;
      if (!t || state.loading || !state.hasMore) return;
      void load(true);
    });
  }

  /** 進入財會專區（唯讀使用者）：顯示唯讀畫面並向伺服器載入（換人或第一次才重抓） */
  function show() {
    bindRoot();
    if (!isActive()) { sync(); return Promise.resolve(); }
    /* 前一位一般使用者留在原財會畫面（已被 CSS 隱藏）的資料一併清掉 */
    try { if (global.FinReport && typeof global.FinReport.resetForCsReadonly === 'function') global.FinReport.resetForCsReadonly(); } catch (e) { /* ignore */ }
    var key = sessionKey();
    if (state.key !== key || !state.loaded) {
      reset();
      state.key = key;
      return load(false);
    }
    render();
    return Promise.resolve();
  }

  /** 登入／登出／換人時由 toolbox-auth.js 呼叫：不再唯讀或已換人就清掉資料；仍在財會頁且唯讀則重載 */
  function sync() {
    var active = isActive();
    var key = active ? sessionKey() : '';
    if (!active || state.key !== key) reset();
    var page = $('page-finance');
    var onFinance = !!(page && !page.classList.contains('hidden'));
    if (active && onFinance) {
      void show();
      return;
    }
    render();
  }

  global.FinCsReadonly = {
    show: show,
    sync: sync,
    isActive: isActive,
    NOT_CONFIGURED: NOT_CONFIGURED,
    _test: { state: state, applyResponse: applyResponse, render: render, reset: reset, load: load, filteredRows: filteredRows }
  };
})(typeof window !== 'undefined' ? window : globalThis);
