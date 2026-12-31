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
 *
 * T-256b（為倢 2026-12-29 16:21「財會專區，客服要可以看到案件明細」）：
 * - 點案件列（或「查看明細」）才呼叫唯讀明細 RPC public.fin_report_cs_readonly_detail(p_token, p_id)；
 *   伺服器每次驗證登入、唯讀身分、排除名單（陳思蓓、陳品蓁）與案件是否在本人負責區域，前端不做權限判斷。
 * - 明細只顯示：表單欄位（與原明細同一套中文標籤，未知欄位也列在「其他欄位」）、處理／退件／補件資訊、
 *   送件附件、財會附件（伺服器沿用既有規則：已結案才提供）。沒有任何操作按鈕。
 * - 明細 RPC 尚未套用（找不到函式）：顯示「明細功能尚未啟用」，不報頁面錯誤，也不改呼叫其他 RPC。
 * - 附件網址只接受 https:；經 ToolboxR2.readUrl／downloadUrl 轉換後再檢查一次。
 * - 登出／換人：reset() 清掉明細；進行中的明細請求回來時若已換人、已關閉或已改開別件就丟棄。
 *   明細回傳：{ ok: true, configured: true, row: { id, createdAt, userName, fullName, office, area, issueType, payload,
 *     status, rejectReason, rejectedAt, rejectedBy, reviewNote, handledAt, handledBy, files: [..], financeFiles: [..] } }
 */
(function (global) {
  'use strict';

  var RPC = 'fin_report_cs_readonly';
  var ROOT_ID = 'fin-cs-readonly-root';
  var NOT_CONFIGURED = '唯讀模式：尚未設定負責區域，請洽管理員';
  var STATUS_TEXT = { submitted: '待處理', resubmitted: '已補件・待處理', processing: '處理中', rejected: '已退回', closed: '已結案' };
  var DETAIL_RPC = 'fin_report_cs_readonly_detail';
  var DETAIL_MSG = {
    loading: '載入案件明細中…',
    disabled: '明細功能尚未啟用，請洽管理員（列表仍可正常查看）。',
    notFound: '找不到此案件，或不在你的負責區域。',
    forbidden: '此帳號不能查看財會案件明細。',
    login: '登入已過期，請重新登入後再查看。',
    failed: '明細載入失敗，請稍後再試。'
  };
  /* 處理紀錄與止付紀錄：原明細不列在一般欄位，唯讀明細改用中文標籤另列 */
  var PROCESS_LABELS = {
    resubmittedAt: '最近補件時間',
    stopPaused: '已暫停止付', stopPausedAt: '暫停止付時間', stopPausedBy: '暫停止付操作人', stopPauseReason: '暫停止付原因',
    stopCancelled: '已取消止付', stopCancelledAt: '取消止付時間', stopCancelledBy: '取消止付操作人', stopCancelReason: '取消止付原因',
    stopUncancelledAt: '恢復止付時間', stopUncancelledBy: '恢復止付操作人'
  };
  var LOG_KEYS = { editHistory: '補件紀錄', statusResetLog: '退回待處理紀錄', emergencyEditLog: '緊急聯絡人修改紀錄' };
  var LOG_FIELD_LABELS = {
    at: '時間', by: '操作人', note: '說明', rejectReason: '當時退件原因', rejectedAt: '當時退件時間',
    changed: '修改欄位', addedFiles: '新增附件數', removedFiles: '移除附件數', from: '原狀態', to: '新內容', key: '欄位'
  };
  var MAX_TEXT = 4000;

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
    search: '',
    /* 唯讀明細：一次只開一件 */
    detail: { id: 0, seq: 0, loading: false, row: null, msg: '', code: '' }
  };

  function auth() { return global.skyfunAuth || null; }
  function doc() { return global.document; }
  function $(id) { var d = doc(); return d ? d.getElementById(id) : null; }

  function isActive() {
    try {
      var a = auth();
      if (!(a && typeof a.isFinanceCsReadonly === 'function' && a.isFinanceCsReadonly())) return false;
      /* T-281：送件啟用後，沒有負責區域或目前在「我的案件」分頁時不顯示唯讀畫面 */
      try {
        if (typeof a.isFinanceCsSubmitEnabled === 'function' && a.isFinanceCsSubmitEnabled()) {
          if (typeof a.finCsZoneView === 'function' && !a.finCsZoneView()) return false;
          if (typeof a.finCsSubmitTab === 'function' && a.finCsSubmitTab() === 'mine') return false;
        }
      } catch (e2) { /* ignore */ }
      return true;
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
    clearDetail();
  }

  /** 關閉並清掉明細；遞增 seq 讓進行中的明細請求回來時被丟棄 */
  function clearDetail() {
    var d = state.detail;
    d.seq += 1;
    d.id = 0;
    d.loading = false;
    d.row = null;
    d.msg = '';
    d.code = '';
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

  /* ===================== T-256b 唯讀明細 ===================== */

  /** 明細 RPC 尚未套用：PostgREST 找不到函式（PGRST202）／schema cache／404 */
  function isMissingFn(e) {
    if (!e) return false;
    var code = String(e.code || '');
    var msg = String(e.message || e || '');
    if (code === 'PGRST202' || code === '42883') return true;
    return /could not find the function/i.test(msg) ||
      (msg.indexOf(DETAIL_RPC) >= 0 && /schema cache|does not exist/i.test(msg));
  }

  function clip(s, n) {
    s = String(s == null ? '' : s);
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  /** 只允許 https: 的絕對網址；回傳正規化後字串，不合法回 '' */
  function safeHttpsUrl(u) {
    if (typeof u !== 'string') return '';
    var s = u.trim();
    if (!s || s.length > 2000 || !/^https:\/\//i.test(s)) return '';
    if (/[\u0000-\u001f\u007f\s"'<>\\`]/.test(s)) return '';
    try {
      if (typeof URL === 'function') {
        var p = new URL(s);
        if (p.protocol !== 'https:' || !p.hostname) return '';
        return p.href;
      }
    } catch (e) { return ''; }
    return s;
  }

  function r2() { return global.ToolboxR2 || null; }

  /** 開啟用網址：測試站／正式站經 R2 Worker（/f/fin-report/…，R2 沒有會 302 回 Supabase）；轉換後仍須是 https */
  function openUrl(u) {
    var base = safeHttpsUrl(u);
    if (!base) return '';
    var out = base;
    try { var R = r2(); if (R && typeof R.readUrl === 'function') out = R.readUrl(base, 'fin-report'); } catch (e) { out = base; }
    return safeHttpsUrl(out) || base;
  }

  /** 下載用網址：R2 Worker 支援 ?download=；Supabase 公開網址支援 ?download=；其他維持原網址（另加 download 屬性） */
  function downloadUrl(u, name) {
    var base = safeHttpsUrl(u);
    if (!base) return '';
    var out = '';
    try {
      var R = r2();
      if (R && typeof R.downloadUrl === 'function') out = R.downloadUrl(base, name || '', 'fin-report');
    } catch (e) { out = ''; }
    out = safeHttpsUrl(out);
    if (out && out !== base) return out;
    if (/\/storage\/v1\/object\/public\//.test(base) && name) {
      return base + (base.indexOf('?') >= 0 ? '&' : '?') + 'download=' + encodeURIComponent(String(name));
    }
    return base;
  }

  function cleanFiles(arr, fallbackName) {
    return (Array.isArray(arr) ? arr : []).map(function (f) {
      if (!f || typeof f !== 'object') return null;
      var url = safeHttpsUrl(f.url);
      return {
        id: f.id,
        name: clip(String(f.name || '').trim() || fallbackName, 200),
        kind: f.kind === 'image' ? 'image' : 'file',
        url: url
      };
    }).filter(Boolean);
  }

  function cleanDetailRow(r) {
    if (!r || typeof r !== 'object') return null;
    var id = Number(r.id);
    if (!isFinite(id) || id <= 0) return null;
    var p = r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload) ? r.payload : {};
    return {
      id: id,
      createdAt: r.createdAt || '',
      userName: String(r.userName || ''),
      fullName: String(r.fullName || ''),
      office: String(r.office || ''),
      area: String(r.area || ''),
      issueType: String(r.issueType || ''),
      payload: p,
      status: String(r.status || 'submitted'),
      rejectReason: String(r.rejectReason || ''),
      rejectedAt: r.rejectedAt || '',
      rejectedBy: String(r.rejectedBy || ''),
      reviewNote: String(r.reviewNote || ''),
      handledAt: r.handledAt || '',
      handledBy: String(r.handledBy || ''),
      /* T-279 出帳完成日：伺服器回 'YYYY-MM-DD'；舊件／資料庫未更新 → '' */
      expectedPayDate: typeof r.expectedPayDate === 'string' ? r.expectedPayDate.trim() : '',
      files: cleanFiles(r.files, '附件'),
      /* 財會附件：伺服器只在已結案時提供（與原畫面相同）；前端再保險只在 closed 顯示 */
      financeFiles: String(r.status || '') === 'closed' ? cleanFiles(r.financeFiles, '財務提供檔案') : []
    };
  }

  function view() {
    try {
      var F = global.FinReport;
      return F && F.csReadonlyView && typeof F.csReadonlyView.payloadEntries === 'function' ? F.csReadonlyView : null;
    } catch (e) { return null; }
  }

  function labelOf(key) {
    if (Object.prototype.hasOwnProperty.call(PROCESS_LABELS, key)) return PROCESS_LABELS[key];
    if (Object.prototype.hasOwnProperty.call(LOG_KEYS, key)) return LOG_KEYS[key];
    var v = view();
    if (v) { try { var l = v.payloadFieldLabel(key); if (l) return String(l); } catch (e) { /* ignore */ } }
    return String(key);
  }

  function looksLikeTime(k, v) {
    return typeof v === 'string' && /(At|Date|Time)$|^at$/.test(k) && /^\d{4}-\d{2}-\d{2}T/.test(v);
  }

  /** 任意值 → 可讀文字（物件／陣列也展開，不會出現 [object Object]）；長度上限 MAX_TEXT */
  function flatText(v, depth, keyHint) {
    depth = depth || 0;
    if (v == null || v === '') return '';
    if (typeof v === 'boolean') return v ? '是' : '否';
    if (typeof v === 'number') return isFinite(v) ? String(v) : '';
    if (typeof v === 'string') return looksLikeTime(keyHint || '', v) ? fmtWhen(v) : v;
    if (depth > 4) return '…';
    if (Array.isArray(v)) {
      return v.map(function (x) { return flatText(x, depth + 1, keyHint); }).filter(Boolean).join('、');
    }
    if (typeof v === 'object') {
      return Object.keys(v).map(function (k) {
        var t = flatText(v[k], depth + 1, k);
        if (!t) return '';
        var lab = Object.prototype.hasOwnProperty.call(LOG_FIELD_LABELS, k) ? LOG_FIELD_LABELS[k] : labelOf(k);
        return lab + '：' + t;
      }).filter(Boolean).join('；');
    }
    return '';
  }

  function dlHtml(items) {
    items = items.filter(function (x) { return x && x.value !== '' && x.value != null; });
    if (!items.length) return '';
    return '<dl class="fin-cs-ro-dl">' + items.map(function (x) {
      return '<div class="fin-cs-ro-dl-row"><dt>' + esc(x.label) + '</dt><dd>' + esc(clip(x.value, MAX_TEXT)) + '</dd></div>';
    }).join('') + '</dl>';
  }

  function sectionHtml(title, inner, key) {
    if (!inner) return '';
    return '<section class="fin-cs-ro-sec" data-fin-cs-ro-sec="' + esc(key) + '"><h4 class="fin-cs-ro-sec-title">' + esc(title) + '</h4>' + inner + '</section>';
  }

  /** 補件紀錄／退回待處理紀錄：每筆一行，changed 展開成「欄位：原→新」 */
  function logListHtml(key, arr) {
    if (!Array.isArray(arr) || !arr.length) return '';
    var items = arr.map(function (e) {
      if (!e || typeof e !== 'object') return flatText(e);
      var parts = [];
      if (e.at) parts.push('時間：' + fmtWhen(e.at));
      if (e.by) parts.push('操作人：' + flatText(e.by));
      if (key === 'statusResetLog' && e.from) parts.push('原狀態：' + (STATUS_TEXT[e.from] || flatText(e.from)));
      if (e.rejectReason) parts.push('當時退件原因：' + flatText(e.rejectReason));
      if (e.rejectedAt) parts.push('當時退件時間：' + fmtWhen(e.rejectedAt));
      if (e.note) parts.push('說明：' + flatText(e.note));
      if (Array.isArray(e.changed) && e.changed.length) {
        parts.push('修改欄位：' + e.changed.map(function (c) {
          if (!c || typeof c !== 'object') return flatText(c);
          return labelOf(String(c.key || '')) + '「' + flatText(c.from) + '」→「' + flatText(c.to) + '」';
        }).join('、'));
      }
      if (Number(e.addedFiles) > 0) parts.push('新增附件 ' + Number(e.addedFiles) + ' 個');
      if (Number(e.removedFiles) > 0) parts.push('移除附件 ' + Number(e.removedFiles) + ' 個');
      var known = { at: 1, by: 1, from: 1, rejectReason: 1, rejectedAt: 1, note: 1, changed: 1, addedFiles: 1, removedFiles: 1 };
      Object.keys(e).forEach(function (k) {
        if (known[k] || (key !== 'statusResetLog' && k === 'from')) return;
        var t = flatText(e[k], 1, k);
        if (t) parts.push((LOG_FIELD_LABELS[k] || labelOf(k)) + '：' + t);
      });
      return parts.join('；');
    }).filter(Boolean);
    if (!items.length) return '';
    return '<ol class="fin-cs-ro-log">' + items.map(function (t) { return '<li>' + esc(clip(t, MAX_TEXT)) + '</li>'; }).join('') + '</ol>';
  }

  function filesHtml(files, kind) {
    if (!files.length) return '<p class="fin-cs-ro-empty">無' + (kind === 'finance' ? '財會附件' : '附件') + '</p>';
    return '<ul class="fin-cs-ro-files" data-fin-cs-ro-files="' + esc(kind) + '">' + files.map(function (f) {
      var o = openUrl(f.url);
      var dl = downloadUrl(f.url, f.name);
      if (!o) {
        return '<li class="fin-cs-ro-file is-bad"><span class="fin-cs-ro-file-name">' + esc(f.name) + '</span>' +
          '<span class="fin-cs-ro-file-note">（附件網址無效，無法開啟）</span></li>';
      }
      var thumb = f.kind === 'image'
        ? '<img class="fin-cs-ro-thumb" src="' + esc(o) + '" alt="" loading="lazy" referrerpolicy="no-referrer" />'
        : '';
      return '<li class="fin-cs-ro-file">' + thumb +
        '<a class="fin-cs-ro-file-open" href="' + esc(o) + '" target="_blank" rel="noopener noreferrer">' + esc(f.name) + '</a>' +
        '<a class="fin-cs-ro-file-dl" href="' + esc(dl || o) + '" download="' + esc(f.name) + '" target="_blank" rel="noopener noreferrer">下載</a>' +
        '</li>';
    }).join('') + '</ul>';
  }

  /** 明細內容（全部經 esc；FinReport 的公司系統比對 HTML 也是 FinReport 內部 esc 後的字串） */
  function detailBodyHtml(r) {
    var p = r.payload || {};
    var used = {};
    var html = '';

    /* 1. 基本資訊 */
    var basic = [
      { label: '案件編號', value: '#' + r.id },
      { label: '類型', value: r.issueType },
      { label: '狀態', value: STATUS_TEXT[r.status] || r.status },
      { label: '處所', value: r.office },
      { label: '地區', value: r.area },
      { label: '填寫人', value: r.fullName },
      { label: '送件帳號', value: r.userName && r.userName !== r.fullName ? r.userName : '' },
      { label: '送出時間', value: fmtWhen(r.createdAt) }
    ];
    html += sectionHtml('基本資訊', dlHtml(basic), 'basic');

    /* 2. 處理／退件／補件資訊 */
    var proc = [];
    if (r.handledAt) proc.push({ label: '處理時間', value: fmtWhen(r.handledAt) });
    if (r.handledBy) proc.push({ label: '處理人', value: r.handledBy });
    /* T-279：已結案且有日期才顯示（字串直接轉 YYYY/MM/DD，不經時區） */
    var payM = r.status === 'closed' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(r.expectedPayDate || '') : null;
    if (payM) proc.push({ label: '出帳完成日', value: payM[1] + '/' + payM[2] + '/' + payM[3] });
    if (r.reviewNote) proc.push({ label: r.status === 'closed' ? '通過備註' : '財務備註', value: r.reviewNote });
    if (r.rejectReason) proc.push({ label: r.status === 'rejected' ? '退件原因' : '前次退件原因', value: r.rejectReason });
    if (r.rejectedAt) proc.push({ label: r.status === 'rejected' ? '退件時間' : '前次退件時間', value: fmtWhen(r.rejectedAt) });
    if (r.rejectedBy) proc.push({ label: r.status === 'rejected' ? '退件人' : '前次退件人', value: r.rejectedBy });
    Object.keys(PROCESS_LABELS).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(p, k)) return;
      used[k] = true;
      var t = flatText(p[k], 0, k);
      if (k === 'stopPaused' || k === 'stopCancelled') { if (!(p[k] === true || String(p[k]) === 'true')) return; t = '是'; }
      if (t) proc.push({ label: PROCESS_LABELS[k], value: t });
    });
    var procHtml = dlHtml(proc);
    Object.keys(LOG_KEYS).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(p, k)) return;
      used[k] = true;
      var l = Array.isArray(p[k]) ? logListHtml(k, p[k]) : (flatText(p[k]) ? '<p>' + esc(clip(flatText(p[k]), MAX_TEXT)) + '</p>' : '');
      if (l) procHtml += '<div class="fin-cs-ro-logwrap"><h5 class="fin-cs-ro-sub">' + esc(LOG_KEYS[k]) + '</h5>' + l + '</div>';
    });
    html += sectionHtml('處理／退件／補件資訊', procHtml, 'process');

    /* 3. 表單欄位（與原明細同一套標籤與順序） */
    var v = view();
    var entries = [];
    if (v) {
      try { entries = v.payloadEntries(p, r.issueType) || []; } catch (e) { entries = []; }
    }
    var fields = [];
    entries.forEach(function (e) {
      if (!e) return;
      if (e.key) used[e.key] = true;
      if (e.key === 'emergencyContacts') {
        Object.keys(p).forEach(function (k) { if (/^emergency(Name|Phone|Relation)\d+$|^emergencyCount$/.test(k)) used[k] = true; });
      }
      fields.push({ label: String(e.label || e.key || ''), value: String(e.value == null ? '' : e.value) });
    });
    html += sectionHtml('表單內容', dlHtml(fields) || '<p class="fin-cs-ro-empty">無欄位資料</p>', 'fields');

    /* 公司系統比對（原明細同一個區塊） */
    if (p.companyCompare && typeof p.companyCompare === 'object') {
      used.companyCompare = true;
      var cmp = '';
      if (v && typeof v.companyCompareHtml === 'function') {
        try { cmp = String(v.companyCompareHtml(p.companyCompare) || ''); } catch (e) { cmp = ''; }
      }
      if (!cmp) {
        var ct = flatText(p.companyCompare, 0, 'companyCompare');
        cmp = ct ? '<p>' + esc(clip(ct, MAX_TEXT)) + '</p>' : '';
      }
      html += sectionHtml('公司系統比對', cmp, 'compare');
    }

    /* 4. 其他欄位：上面沒列到的任何欄位（含未知欄位、原明細隱藏的租期等），一律中文標籤＋可讀文字 */
    var others = [];
    Object.keys(p).forEach(function (k) {
      if (used[k]) return;
      var t = flatText(p[k], 0, k);
      if (t) others.push({ label: labelOf(k), value: t });
    });
    html += sectionHtml('其他欄位', dlHtml(others), 'others');

    /* 5. 附件 */
    html += sectionHtml('送件附件', filesHtml(r.files, 'files'), 'files');
    if (r.status === 'closed') {
      html += sectionHtml('財會附件（財務提供檔案）', filesHtml(r.financeFiles, 'finance'), 'finance-files');
    } else {
      html += sectionHtml('財會附件（財務提供檔案）', '<p class="fin-cs-ro-empty">案件結案後才會顯示財會附件。</p>', 'finance-files');
    }
    return html;
  }

  function detailPanelHtml(id) {
    var d = state.detail;
    if (d.id !== id) return '';
    var inner;
    if (d.loading) inner = '<p class="fin-cs-ro-msg" data-fin-cs-ro-detail-msg="loading">' + esc(DETAIL_MSG.loading) + '</p>';
    else if (d.row && d.row.id === id) inner = detailBodyHtml(d.row);
    else inner = '<p class="fin-cs-ro-msg fin-cs-ro-msg--warn" data-fin-cs-ro-detail-msg="' + esc(d.code || 'failed') + '">' + esc(d.msg || DETAIL_MSG.failed) + '</p>';
    return '<div class="fin-cs-ro-detail" data-fin-cs-ro-detail="' + esc(id) + '">' + inner + '</div>';
  }

  function msgForResponse(res) {
    if (res && res.ok === true && res.configured === false) return { code: 'not-configured', msg: NOT_CONFIGURED };
    var c = res && res.code ? String(res.code) : '';
    if (c === 'not_found') return { code: 'not_found', msg: DETAIL_MSG.notFound };
    if (c === 'forbidden' || c === 'readonly') return { code: 'forbidden', msg: DETAIL_MSG.forbidden };
    if (c === 'login') return { code: 'login', msg: DETAIL_MSG.login };
    return { code: 'failed', msg: DETAIL_MSG.failed };
  }

  /** 點案件：同一件再點一次就收合；否則載入明細（舊請求結果一律丟棄） */
  async function openDetail(id) {
    id = Number(id);
    if (!isFinite(id) || id <= 0) return;
    var d = state.detail;
    if (d.id === id) { clearDetail(); render(); return; }
    clearDetail();
    var a = auth();
    var key = sessionKey();
    if (!isActive() || !key || key !== state.key || !a || typeof a.rpc !== 'function') { render(); return; }
    d.id = id;
    d.loading = true;
    var my = d.seq;
    render();
    var res = null;
    var missing = false;
    try {
      res = await a.rpc(DETAIL_RPC, { p_token: token(), p_id: id });
    } catch (e) {
      res = null;
      missing = isMissingFn(e);
    }
    /* 換人／登出／已關閉／改開別件：丟棄 */
    if (my !== state.detail.seq || state.detail.id !== id || sessionKey() !== key || state.key !== key || !isActive()) return;
    d.loading = false;
    var row = res && res.ok === true && res.configured === true ? cleanDetailRow(res.row) : null;
    if (row && row.id === id) {
      d.row = row;
      d.code = '';
      d.msg = '';
    } else if (missing) {
      d.row = null;
      d.code = 'disabled';
      d.msg = DETAIL_MSG.disabled;
    } else {
      var m = res ? msgForResponse(res) : { code: 'failed', msg: DETAIL_MSG.failed };
      d.row = null;
      d.code = m.code;
      d.msg = m.msg;
    }
    render();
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
    var open = state.detail.id === r.id;
    return '<li class="fin-cs-ro-row' + (open ? ' is-open' : '') + '" data-fin-cs-ro-id="' + esc(r.id) + '" title="點擊查看或收合明細">' +
      '<div class="fin-cs-ro-row-head"><span class="fin-cs-ro-status fin-cs-ro-status--' + esc(r.status) + '">' + esc(status) + '</span>' +
      '<span class="fin-cs-ro-type">' + esc(r.issueType) + (r.item ? '｜' + esc(r.item) : '') + '</span>' +
      '<span class="fin-cs-ro-no">#' + esc(r.id) + '</span></div>' +
      (r.address ? '<p class="fin-cs-ro-addr">' + esc(r.address) + '</p>' : '') +
      '<p class="fin-cs-ro-meta">' + meta.join('　') + '</p>' + extra +
      '<p class="fin-cs-ro-open-wrap"><button type="button" class="btn btn-sm tone-slate-soft fin-cs-ro-open" data-fin-cs-ro-open="' + esc(r.id) + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        (open ? '收合明細' : '查看明細') + '</button></p>' +
      detailPanelHtml(r.id) +
      '</li>';
  }

  function submitEnabled() {
    try {
      var a = auth();
      return !!(a && typeof a.isFinanceCsSubmitEnabled === 'function' && a.isFinanceCsSubmitEnabled());
    } catch (e) { return false; }
  }

  function headHtml() {
    if (submitEnabled()) {
      return '<header class="adz-head"><div>' +
        '<p class="adz-kicker">星鴻社宅工具箱</p>' +
        '<h2 class="adz-title">📒 負責區域案件</h2>' +
        '<p class="adz-sub">此清單只能查看負責區域的案件，不能在這裡送件、補件、編輯、刪除或上傳附件。要新增或修改自己的案件，請切換到「新增案件／我的案件」。點案件可查看明細與附件。</p>' +
        '</div></header>';
    }
    return '<header class="adz-head"><div>' +
      '<p class="adz-kicker">星鴻社宅工具箱</p>' +
      '<h2 class="adz-title">📒 財會專區（唯讀）</h2>' +
      '<p class="adz-sub">此帳號只能查看負責區域的財會案件，不能送件、補件、編輯、刪除或上傳附件。點案件可查看明細與附件。</p>' +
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
      var el = ev.target && ev.target.closest ? ev.target : null;
      if (!el) return;
      var more = el.closest('[data-fin-cs-ro-more]');
      if (more) {
        if (state.loading || !state.hasMore) return;
        void load(true);
        return;
      }
      /* 明細內（附件連結、公司系統比對展開等）不切換開合 */
      if (el.closest('[data-fin-cs-ro-detail]')) return;
      var btn = el.closest('[data-fin-cs-ro-open]');
      var row = btn || el.closest('[data-fin-cs-ro-id]');
      if (!row) return;
      var id = Number(row.getAttribute(btn ? 'data-fin-cs-ro-open' : 'data-fin-cs-ro-id'));
      if (!isFinite(id) || id <= 0) return;
      void openDetail(id);
    });
  }

  /** 進入財會專區（唯讀使用者）：顯示唯讀畫面並向伺服器載入（換人或第一次才重抓） */
  function show() {
    bindRoot();
    if (!isActive()) { sync(); return Promise.resolve(); }
    /* 前一位一般使用者留在原財會畫面（已被 CSS 隱藏）的資料一併清掉。
     * T-281 送件啟用後同一人切回區域分頁時，resetForCsReadonly 不會清表單。 */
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
    DETAIL_RPC: DETAIL_RPC,
    DETAIL_MSG: DETAIL_MSG,
    openDetail: openDetail,
    closeDetail: function () { clearDetail(); render(); },
    _test: {
      state: state, applyResponse: applyResponse, render: render, reset: reset, load: load, filteredRows: filteredRows,
      openDetail: openDetail, clearDetail: clearDetail, safeHttpsUrl: safeHttpsUrl, openUrl: openUrl, downloadUrl: downloadUrl,
      cleanDetailRow: cleanDetailRow, detailBodyHtml: detailBodyHtml, isMissingFn: isMissingFn, flatText: flatText
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
