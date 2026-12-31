/**
 * T-281（為倢 2026-12-31 13:28）：財會專區客服送件。
 * - 先呼叫輕量 RPC fin_report_cs_submit_status；函式不存在（SQL 尚未套用）時維持原唯讀畫面並提示尚未啟用。
 * - 啟用後可切換「負責區域案件」（原唯讀畫面）與「新增案件／我的案件」（重用 fin-report.js）。
 * - 陳思蓓、陳品蓁維持原本排除，不進入本流程。
 * - 登入切換／登出：清掉狀態與畫面，避免把上一位的資料顯示給下一位。
 */
(function (global) {
  'use strict';

  var STATUS_RPC = 'fin_report_cs_submit_status';
  var BAR_ID = 'fin-cs-submit-bar';
  var DISABLED_MSG = '客服送件功能尚未啟用，目前仍只能查看負責區域的案件。';

  var state = {
    key: '',
    seq: 0,
    loading: false,
    ready: false
  };
  var inflight = null;

  function auth() { return global.skyfunAuth || null; }
  function doc() { return global.document; }
  function $(id) { var d = doc(); return d ? d.getElementById(id) : null; }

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

  function isCandidate() {
    try {
      var a = auth();
      return !!(a && typeof a.isFinanceCsSubmitCandidate === 'function' && a.isFinanceCsSubmitCandidate());
    } catch (e) { return false; }
  }

  function isEnabled() {
    try {
      var a = auth();
      return !!(a && typeof a.isFinanceCsSubmitEnabled === 'function' && a.isFinanceCsSubmitEnabled());
    } catch (e) { return false; }
  }

  function zoneView() {
    try {
      var a = auth();
      if (a && typeof a.finCsZoneView === 'function') return !!a.finCsZoneView();
    } catch (e) { /* ignore */ }
    return false;
  }

  function currentTab() {
    try {
      var a = auth();
      if (a && typeof a.finCsSubmitTab === 'function') return a.finCsSubmitTab() === 'mine' ? 'mine' : 'zone';
    } catch (e) { /* ignore */ }
    return 'zone';
  }

  function missing() {
    try {
      var a = auth();
      return !!(a && typeof a.isFinCsSubmitMissing === 'function' && a.isFinCsSubmitMissing());
    } catch (e) { return false; }
  }

  function reset() {
    state.seq += 1;
    state.key = '';
    state.loading = false;
    state.ready = false;
    inflight = null;
    try {
      var a = auth();
      if (a && typeof a.resetFinCsSubmitRt === 'function') a.resetFinCsSubmitRt();
    } catch (e) { /* ignore */ }
    try {
      if (global.FinReport && typeof global.FinReport.resetForCsSubmitSwitch === 'function') {
        global.FinReport.resetForCsSubmitSwitch();
      }
    } catch (e2) { /* ignore */ }
    renderBar();
  }

  function bindBar(bar) {
    if (!bar || bar.getAttribute('data-fin-cs-submit-bound') === '1') return;
    bar.setAttribute('data-fin-cs-submit-bound', '1');
    bar.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-fin-cs-tab]') : null;
      if (!btn) return;
      setTab(btn.getAttribute('data-fin-cs-tab'));
    });
  }

  function ensureBar() {
    var page = $('page-finance');
    if (!page) return null;
    var bar = $(BAR_ID);
    if (bar) {
      /* index.html 已有 #fin-cs-submit-bar，仍須綁定分頁點擊 */
      bindBar(bar);
      return bar;
    }
    bar = doc().createElement('div');
    bar.id = BAR_ID;
    bar.className = 'fin-cs-submit-bar';
    bar.hidden = true;
    bar.setAttribute('aria-live', 'polite');
    var back = $('fin-back-btn');
    if (back && back.parentNode === page) page.insertBefore(bar, back.nextSibling);
    else page.insertBefore(bar, page.firstChild);
    bindBar(bar);
    return bar;
  }

  function peekOpenIssue() {
    try {
      return (global.sessionStorage && global.sessionStorage.getItem('fin-open-issue')) || '';
    } catch (e) { return ''; }
  }

  /** 從首頁帶案件類型進來時，啟用後切到「新增案件／我的案件」 */
  function maybeOpenMineForIssue() {
    if (!isEnabled() || !peekOpenIssue()) return;
    try {
      var a = auth();
      if (a && typeof a.setFinCsSubmitTab === 'function') a.setFinCsSubmitTab('mine');
    } catch (e) { console.error('[fin-cs-submit] open-issue tab', e); }
  }

  function renderBar() {
    var bar = ensureBar();
    if (!bar) return;
    if (!isCandidate()) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }
    if (!state.ready && state.loading) {
      bar.hidden = false;
      bar.innerHTML = '<p class="fin-cs-submit-note">正在確認客服送件功能是否已啟用…</p>';
      return;
    }
    if (!isEnabled()) {
      bar.hidden = false;
      bar.innerHTML = '<p class="fin-cs-submit-note fin-cs-submit-note--warn" data-fin-cs-submit="disabled">' +
        DISABLED_MSG + '</p>';
      return;
    }
    var tab = currentTab();
    var html = '<div class="fin-cs-submit-tabs" role="tablist" aria-label="財會專區畫面切換">';
    if (zoneView()) {
      html += '<button type="button" class="fin-cs-submit-tab' + (tab === 'zone' ? ' is-on' : '') +
        '" role="tab" data-fin-cs-tab="zone" aria-selected="' + (tab === 'zone' ? 'true' : 'false') + '">負責區域案件</button>';
    }
    html += '<button type="button" class="fin-cs-submit-tab' + (tab === 'mine' ? ' is-on' : '') +
      '" role="tab" data-fin-cs-tab="mine" aria-selected="' + (tab === 'mine' ? 'true' : 'false') + '">新增案件／我的案件</button>';
    html += '</div>';
    html += '<p class="fin-cs-submit-note">' + (tab === 'mine'
      ? '只能查看、修改、補件自己填的案件。別人的案件請用「負責區域案件」查看。處理中與已結案不能改。'
      : '此畫面只能查看負責區域的案件。要送件或修改自己的案件，請切換到「新增案件／我的案件」。') + '</p>';
    bar.hidden = false;
    bar.innerHTML = html;
  }

  function applyTabUi() {
    try {
      var a = auth();
      if (a && typeof a.setFinCsSubmitTab === 'function') a.setFinCsSubmitTab(currentTab());
    } catch (e) { /* ignore */ }
    var html = doc() && doc().documentElement;
    if (html) {
      var on = isEnabled();
      html.classList.toggle('fin-cs-submit', on);
      html.classList.toggle('fin-cs-tab-mine', on && currentTab() === 'mine');
      html.classList.toggle('fin-cs-tab-zone', on && currentTab() === 'zone');
    }
    renderBar();
  }

  function setTab(tab) {
    if (!isEnabled()) return;
    try {
      var a = auth();
      if (a && typeof a.setFinCsSubmitTab === 'function') a.setFinCsSubmitTab(tab);
    } catch (e) { /* ignore */ }
    applyTabUi();
    var page = $('page-finance');
    var onFinance = !!(page && !page.classList.contains('hidden'));
    if (!onFinance) return;
    if (currentTab() === 'mine') {
      try {
        if (global.FinReport && typeof global.FinReport.onShow === 'function') global.FinReport.onShow();
      } catch (e2) { console.error('[fin-cs-submit] onShow', e2); }
    } else {
      /* 同一使用者切回區域分頁：保留正在填的表單，只切畫面 */
      try {
        if (global.FinReport && typeof global.FinReport.invalidateCsMineLoad === 'function') {
          global.FinReport.invalidateCsMineLoad();
        }
      } catch (e3) { console.error('[fin-cs-submit] invalidate mine', e3); }
      try {
        if (global.FinCsReadonly && typeof global.FinCsReadonly.show === 'function') void global.FinCsReadonly.show();
      } catch (e4) { console.error('[fin-cs-submit] zone show', e4); }
    }
  }

  async function ensureStatus() {
    var a = auth();
    var key = sessionKey();
    if (!isCandidate() || !key || !a || typeof a.rpc !== 'function') {
      state.ready = true;
      renderBar();
      return { enabled: false };
    }
    if (state.key !== key) {
      reset();
      state.key = key;
    }
    if (state.ready && state.key === key) {
      maybeOpenMineForIssue();
      applyTabUi();
      return { enabled: isEnabled() };
    }
    if (inflight && state.key === key) return inflight;
    var my = ++state.seq;
    state.loading = true;
    renderBar();
    inflight = (async function () {
      var res = null;
      var err = null;
      try {
        res = await a.rpc(STATUS_RPC, { p_token: token() });
      } catch (e) {
        err = e;
      }
      if (my !== state.seq || sessionKey() !== key) return { enabled: false, stale: true };
      try {
        if (typeof a.applyFinCsSubmitStatus === 'function') a.applyFinCsSubmitStatus(res, err);
      } catch (e2) { /* ignore */ }
      state.loading = false;
      state.ready = true;
      inflight = null;
      try { if (typeof a.syncAdminZoneEntry === 'function') a.syncAdminZoneEntry(); } catch (e3) { /* ignore */ }
      maybeOpenMineForIssue();
      applyTabUi();
      return { enabled: isEnabled(), missing: missing() };
    })();
    return inflight;
  }

  function sync() {
    var key = isCandidate() ? sessionKey() : '';
    if (!key || state.key !== key) {
      if (state.key && state.key !== key) reset();
      state.key = key;
    }
    if (!isCandidate()) {
      renderBar();
      return Promise.resolve();
    }
    var page = $('page-finance');
    var onFinance = !!(page && !page.classList.contains('hidden'));
    renderBar();
    if (onFinance) return ensureStatus();
    return Promise.resolve();
  }

  global.FinCsSubmit = {
    STATUS_RPC: STATUS_RPC,
    DISABLED_MSG: DISABLED_MSG,
    ensureStatus: ensureStatus,
    sync: sync,
    reset: reset,
    setTab: setTab,
    applyTabUi: applyTabUi,
    maybeOpenMineForIssue: maybeOpenMineForIssue,
    isEnabled: isEnabled,
    _test: { state: state, renderBar: renderBar, sessionKey: sessionKey, applyTabUi: applyTabUi, ensureBar: ensureBar }
  };
})(typeof window !== 'undefined' ? window : globalThis);
