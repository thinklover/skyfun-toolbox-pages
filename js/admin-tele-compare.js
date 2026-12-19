/**
 * 行政專區：電服案件比對（#page-admin-tele-compare）
 *
 * - 貼上或上傳 LINE 群組聊天紀錄（.txt）即時解析電服／客服派案
 * - 支援同步管報 Worker 合約快取（不額外打公司系統，遇 403/429/500 立即停止不重試）或匯入公司系統 CSV/JSON 比對
 * - 支援註記「待處理／已修正／不算電服件」與備註欄位，並紀錄更新人與台北時間
 * - 優先呼叫 Supabase RPC（tele_compare_*）；SQL 尚未套用時自動切換本機暫存備援模式
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'skyfun-admin-tele-compare-v1';
  var Core = global.TeleCompareCore;

  var SAMPLE_CHAT = [
    '2026.12.17 星期四',
    '16:46 莊凰_星鴻社宅 @-涵菲-',
    '派案編號：間電服彰MA1151217-20(官網)',
    '地址：彰化縣員林市光復街10號15樓之7',
    '類型：電服-間媒',
    '線上：莊凰靄',
    '線下：蕭湘芩',
    '備註：同時做收費招租',
    '來源：名單(官網)',
    '',
    '2026.12.16 星期三',
    '14:08 星華臺北專員呂小姐',
    '📌客服部派案(轉介紹)',
    '派案編號：間客服北LU1151216-01(0809來電)',
    '派案地址：臺北市萬華區貴陽街二段164巷12號四樓之12',
    '群組：已開群',
    '',
    '【系統資訊】',
    '業務：呂佩臻',
    '案件類型：新媒合-客服-間',
    '',
    '2026.10.21 星期三',
    '15:20 莊凰_星鴻社宅',
    '派案編號：間電服南MA1151021-2(FB)',
    '地址：臺南市東區自由路二段175巷13號五樓',
    '類型：電服-間媒',
    '線上：莊凰靄',
    '線下：王宥勝',
    '備註：無',
    '來源：FB',
    '',
    '2026.11.30 星期一',
    '11:05 星鴻南嘉專員李小姐',
    '📌客服部派案(轉介紹)',
    '派案編號：間客服南MI1151130-01(房東)',
    '派案地址：台南市北區小東路423巷5號九樓之2',
    '【系統資訊】',
    '業務：李曉晶',
    '案件類型：新媒合-客服-間',
    '',
    '2026.12.18 星期五',
    '10:15 電服中心',
    '派案編號：爬電服桃KI1151218-03(爬蟲)',
    '地址：桃園市桃園區新埔三街88號21樓',
    '類型：電服-爬蟲',
    '線上：王慈君',
    '線下：陳小華',
    '備註：自行確認',
    '來源：爬蟲'
  ].join('\n');

  var SAMPLE_CONTRACTS = [
    { id: 9001, n: '星鴻彰化L2M10500888', st: '已生效', ct: '代管', ft: '新媒合-電銷-間', sl: '莊凰靄', so: '彰化處', addr: '彰化縣員林市光復街10號十五樓之7', ls: '115/12/20' },
    { id: 9002, n: '星鴻臺北A2M10500666', st: '已生效', ct: '包租', ft: '新媒合-客服-間', sl: '呂佩臻', so: '北一處', addr: '台北市萬華區貴陽街二段164巷12號4樓之12', ls: '115/12/18' },
    { id: 9003, n: '星鴻臺南E2M30500263', st: '已生效', ct: '代管', ft: '新媒合-電銷-間', sl: '王宥勝', so: '台南處', addr: '臺南市東區自由路二段175巷13號5樓', ls: '115/11/01' },
    { id: 9004, n: '星鴻臺南E2M30500999', st: '待產編', ct: '代管', ft: '新媒合-電銷-間', sl: '李曉晶', so: '台南處', addr: '臺南市北區小東路423巷5號9樓之2', ls: '115/12/05' },
    { id: 9005, n: '星鴻桃園C2M10500777', st: '預審中', ct: '代管', ft: '新媒合', sl: '陳小華', so: '桃一處', addr: '桃園市桃園區新埔三街88號二十一樓', ls: '115/12/22' }
  ];

  var state = {
    mounted: false,
    mode: 'local', // 'rpc' | 'local'
    rows: [],
    parsedDispatches: [],
    contracts: [],
    contractsLabel: '',
    tab: 'mismatch',
    kind: 'all',
    source: 'all',
    query: '',
    year: 'y115', // 預設只看純 115 年（2026-01-01～2026-12-31）起租，不含 116 年
    leaseSort: 'asc', // 預設起租日由舊到新，從 115/01 開始看
    busy: false,
    statusMsg: '',
    statusTone: 'info'
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function $(id) { return document.getElementById(id); }

  function currentUserName() {
    try {
      var u = global.skyfunAuth && typeof global.skyfunAuth.getUser === 'function' ? global.skyfunAuth.getUser() : null;
      return (u && (u.name || u.username)) || '行政人員';
    } catch (_) {
      return '行政人員';
    }
  }

  function currentToken() {
    try {
      return global.skyfunAuth && typeof global.skyfunAuth.getToken === 'function' ? global.skyfunAuth.getToken() : '';
    } catch (_) {
      return '';
    }
  }

  function formatTaipeiTime(iso) {
    if (!iso) return '';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      var t = new Date(d.getTime() + 8 * 3600 * 1000);
      var pad = function (n) { return n < 10 ? '0' + n : String(n); };
      return t.getUTCFullYear() + '/' + pad(t.getUTCMonth() + 1) + '/' + pad(t.getUTCDate()) + ' ' +
        pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes()) + ' (台北)';
    } catch (_) {
      return String(iso);
    }
  }

  function isMissingRpcError(err) {
    var msg = String((err && (err.message || err.code || err.error)) || err || '');
    return /42883|PGRST202|Could not find the function|does not exist/i.test(msg);
  }

  async function callRpc(name, args) {
    if (!global.skyfunAuth || typeof global.skyfunAuth.rpc !== 'function') {
      throw new Error('PGRST202: rpc unavailable');
    }
    var token = currentToken();
    var payload = Object.assign({ p_token: token }, args || {});
    var res = await global.skyfunAuth.rpc(name, payload);
    if (res && res.error && isMissingRpcError(res.error)) throw new Error('PGRST202');
    return res;
  }

  function loadLocalRows() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORAGE_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveLocalRows(rows) {
    try {
      if (global.localStorage) global.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows || []));
    } catch (_) {}
  }

  function mergeBatchLocal(existing, incoming) {
    var byKey = Object.create(null);
    var nextId = 1;
    for (var i = 0; i < existing.length; i++) {
      var e = existing[i];
      if (e.id >= nextId) nextId = Number(e.id) + 1;
      byKey[e.dedupKey] = e;
    }
    for (var j = 0; j < incoming.length; j++) {
      var inc = incoming[j];
      var prev = byKey[inc.dedupKey];
      if (prev) {
        // 重新比對時保留既有的「已修正／不算電服件」與備註
        byKey[inc.dedupKey] = Object.assign({}, inc, {
          id: prev.id,
          trackStatus: prev.trackStatus || 'pending',
          trackNote: prev.trackNote || '',
          updatedBy: prev.updatedBy || '',
          updatedAt: prev.updatedAt || null
        });
      } else {
        byKey[inc.dedupKey] = Object.assign({}, inc, { id: nextId++ });
      }
    }
    var list = Object.keys(byKey).map(function (k) { return byKey[k]; });
    list.sort(function (a, b) {
      return String(b.dispatchDate || '').localeCompare(String(a.dispatchDate || '')) || (Number(b.id) - Number(a.id));
    });
    return list;
  }

  function setStatus(msg, tone) {
    state.statusMsg = msg || '';
    state.statusTone = tone || 'info';
    var el = $('tc-status-bar');
    if (!el) return;
    if (!state.statusMsg) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.className = 'tc-status tc-status--' + state.statusTone;
    el.textContent = state.statusMsg;
  }

  function mgrBase() {
    return String(global.MGR_REPORT_API || 'https://skyfun-mgr-report.dahwork123.workers.dev').replace(/\/$/, '');
  }

  /** 同步既有管報 Worker 合約快取（不另打公司系統，遇 403/429/500 立即停止、絕不重試） */
  async function syncContractsFromWorker() {
    if (state.busy) return;
    state.busy = true;
    setStatus('正在讀取公司系統合約快取…', 'info');
    try {
      var token = currentToken();
      var headers = token ? { Authorization: 'Bearer ' + token } : {};
      var res = await global.fetch(mgrBase() + '/api/mgr-report/contracts', { headers: headers, cache: 'no-store' });
      if (res.status === 403 || res.status === 429 || res.status >= 500) {
        setStatus('系統回傳 HTTP ' + res.status + '，依流量與安全規範已立即停止、不重試；請改用「匯入公司系統 CSV／JSON」進行離線比對。', 'error');
        return;
      }
      if (!res.ok) {
        setStatus('讀取快取失敗（HTTP ' + res.status + '），請確認權限或改用「匯入公司系統 CSV／JSON」。', 'warn');
        return;
      }
      var data = await res.json();
      var list = Core.parseContractsInput(data);
      state.contracts = list;
      state.contractsLabel = '管報快取（' + list.length + ' 筆）';
      renderMeta();
      setStatus('已載入公司系統合約快取共 ' + list.length + ' 筆，請點「開始比對並儲存清單」。', 'ok');
    } catch (e) {
      setStatus('讀取合約快取發生錯誤：' + String((e && e.message) || e) + '；可改用「匯入公司系統 CSV／JSON」。', 'error');
    } finally {
      state.busy = false;
    }
  }

  function handleChatInput(text) {
    var parsed = Core.parseLineChat(text);
    state.parsedDispatches = parsed.rows;
    var badge = $('tc-parse-summary');
    if (badge) {
      badge.textContent = parsed.rows.length
        ? ('已解析 ' + parsed.rows.length + ' 筆派案（電服 ' + parsed.teleCount + ' 筆、客服 ' + parsed.csCount + ' 筆' + (parsed.skipped ? '，略過缺欄 ' + parsed.skipped + ' 筆' : '') + '）')
        : '尚未偵測到含「派案編號」的電服或客服派案訊息';
    }
  }

  async function runCompareAndSave() {
    if (!state.parsedDispatches.length) {
      var ta = $('tc-chat-input');
      if (ta && ta.value.trim()) handleChatInput(ta.value);
    }
    if (!state.parsedDispatches.length) {
      setStatus('請先貼上或上傳 LINE 群組聊天紀錄（.txt）。', 'warn');
      return;
    }
    if (!state.contracts.length) {
      setStatus('請先「同步公司系統合約快取」或「匯入公司系統 CSV／JSON」（或點「載入範例資料」體驗）。', 'warn');
      return;
    }

    var compared = Core.compareDispatches(state.parsedDispatches, state.contracts);
    var sum = Core.summarizeRows(compared);

    if (state.mode === 'rpc') {
      try {
        var r = await callRpc('tele_compare_upsert_batch', { p_rows: compared });
        if (r && r.ok) {
          await loadRows();
          setStatus('比對完成並已同步至雲端：共 ' + sum.total + ' 筆（相符 ' + sum.ok + '、業務不符 ' + sum.salesMismatch + '、類型不符 ' + sum.typeMismatch + '、雙重不符 ' + sum.bothMismatch + '、查無地址 ' + sum.notFound + '）。', 'ok');
          return;
        }
      } catch (e) {
        if (!isMissingRpcError(e)) {
          setStatus('雲端儲存失敗：' + String((e && e.message) || e), 'error');
          return;
        }
        state.mode = 'local';
      }
    }

    state.rows = mergeBatchLocal(state.rows, compared);
    saveLocalRows(state.rows);
    renderAll();
    setStatus('比對完成（本機暫存）：共 ' + sum.total + ' 筆（相符 ' + sum.ok + '、業務不符 ' + sum.salesMismatch + '、類型不符 ' + sum.typeMismatch + '、雙重不符 ' + sum.bothMismatch + '、查無地址 ' + sum.notFound + '）。', 'ok');
  }

  async function updateTrack(id, trackStatus, trackNote) {
    var cleanStatus = Core.normalizeTrackStatus(trackStatus);
    var cleanNote = String(trackNote == null ? '' : trackNote).trim();
    var who = currentUserName();
    var nowIso = new Date().toISOString();

    if (state.mode === 'rpc') {
      try {
        var r = await callRpc('tele_compare_update_track', {
          p_id: Number(id),
          p_track_status: cleanStatus,
          p_track_note: cleanNote
        });
        if (r && r.ok) {
          for (var i = 0; i < state.rows.length; i++) {
            if (String(state.rows[i].id) === String(id)) {
              state.rows[i].trackStatus = cleanStatus;
              state.rows[i].trackNote = cleanNote;
              state.rows[i].updatedBy = (r.row && r.row.updatedBy) || who;
              state.rows[i].updatedAt = (r.row && r.row.updatedAt) || nowIso;
              break;
            }
          }
          renderAll();
          setStatus('已更新案件狀態與備註（' + Core.TRACK_LABEL[cleanStatus] + '）。', 'ok');
          return;
        }
      } catch (e) {
        if (!isMissingRpcError(e)) {
          setStatus('更新失敗：' + String((e && e.message) || e), 'error');
          return;
        }
        state.mode = 'local';
      }
    }

    for (var j = 0; j < state.rows.length; j++) {
      if (String(state.rows[j].id) === String(id)) {
        state.rows[j].trackStatus = cleanStatus;
        state.rows[j].trackNote = cleanNote;
        state.rows[j].updatedBy = who;
        state.rows[j].updatedAt = nowIso;
        break;
      }
    }
    saveLocalRows(state.rows);
    renderAll();
    setStatus('已儲存：' + Core.TRACK_LABEL[cleanStatus] + (cleanNote ? '（備註：' + cleanNote + '）' : ''), 'ok');
  }

  async function loadRows() {
    try {
      var res = await callRpc('tele_compare_list', {});
      if (res && res.ok && Array.isArray(res.rows)) {
        state.mode = 'rpc';
        state.rows = res.rows;
        renderAll();
        return;
      }
    } catch (e) {
      if (!isMissingRpcError(e)) {
        setStatus('讀取雲端資料失敗，暫改以本機暫存顯示。', 'warn');
      }
    }
    state.mode = 'local';
    state.rows = loadLocalRows();
    renderAll();
  }

  function loadSampleDemo() {
    var ta = $('tc-chat-input');
    if (ta) ta.value = SAMPLE_CHAT;
    handleChatInput(SAMPLE_CHAT);
    state.contracts = Core.parseContractsInput(SAMPLE_CONTRACTS);
    state.contractsLabel = '範例系統合約（' + state.contracts.length + ' 筆）';
    renderMeta();
    runCompareAndSave();
  }

  function exportCsv() {
    var list = sortRows(Core.filterRows(state.rows, currentFilter({ tab: state.tab, kind: state.kind })));
    if (!list.length) {
      setStatus('目前篩選條件下沒有可匯出的資料。', 'warn');
      return;
    }
    var csv = Core.toCsv(list);
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '電服案件比對_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function renderMeta() {
    var modeEl = $('tc-mode-pill');
    if (modeEl) {
      modeEl.textContent = state.mode === 'rpc' ? '雲端資料庫同步' : '本機暫存模式（待 SQL 上線後自動同步雲端）';
      modeEl.className = 'tc-mode-pill tc-mode-pill--' + state.mode;
    }
    var cEl = $('tc-contracts-badge');
    if (cEl) {
      cEl.textContent = state.contracts.length ? ('已載入系統資料：' + state.contractsLabel) : '尚未載入公司系統合約清單';
    }
  }

  /** 可點擊的篩選項目：統計卡與篩選按鈕共用同一組，點哪個就只顯示該類型 */
  var VIEWS = [
    { id: 'err_all', label: '全部錯誤', tab: 'mismatch', kind: 'all' },
    { id: 'type', label: '案件類型不符', tab: 'mismatch', kind: 'type' },
    { id: 'sales', label: '業務不符', tab: 'mismatch', kind: 'sales' },
    { id: 'both', label: '兩者皆不符', tab: 'mismatch', kind: 'both' },
    { id: 'ok', label: '相符', tab: 'ok', kind: 'all' },
    { id: 'not_found', label: '查無對應', tab: 'not_found', kind: 'all' },
    { id: 'fixed', label: '已修正', tab: 'fixed', kind: 'all' },
    { id: 'not_tele', label: '不算電服件', tab: 'not_tele', kind: 'all' },
    { id: 'errors_all', label: '全部異常（含已修正／不算電服件）', tab: 'errors_all', kind: 'all' },
    { id: 'all', label: '全部', tab: 'all', kind: 'all' }
  ];

  function currentFilter(extra) {
    return Object.assign({ source: state.source, query: state.query, year: state.year || 'all' }, extra || {});
  }

  function viewCount(v) {
    return Core.filterRows(state.rows, currentFilter({ tab: v.tab, kind: v.kind })).length;
  }

  var YEAR_OPTS = [
    { id: 'y115', label: '115年（2026）' },
    { id: 'y116', label: '116年以後（2027~）' },
    { id: 'before', label: '114年以前（~2025）' },
    { id: 'all', label: '全部年份' }
  ];

  function sortRows(list) {
    return Core.sortByLeaseStart(list, state.leaseSort === 'desc' ? 'desc' : 'asc');
  }

  /** 年份按鈕筆數：在目前的類型／狀態篩選下，各年份各有幾筆 */
  function yearCount(id) {
    return Core.filterRows(state.rows, { tab: state.tab, kind: state.kind, source: state.source, query: state.query, year: id }).length;
  }

  function renderYears() {
    var el = $('tc-years');
    if (!el) return;
    var cur = state.year || 'all';
    el.innerHTML = '<span class="tc-year-lbl">起租年份</span>' + YEAR_OPTS.map(function (y) {
      var on = cur === y.id;
      return '<button type="button" class="tc-year' + (on ? ' is-active' : '') + '" data-tc-year="' + y.id + '" aria-pressed="' + on + '">' +
        esc(y.label) + ' <b class="tc-year-n">' + yearCount(y.id) + '</b></button>';
    }).join('') + renderSortHtml() + '<span class="tc-year-hint">目前：' + esc((YEAR_OPTS.filter(function (y) { return y.id === cur; })[0] || YEAR_OPTS[3]).label) +
      (cur === 'y115' ? '，只看 115 年（2026）起租，不含 116 年；查無對應、沒有起租日的案件請切到「全部年份」' : '') + '</span>';
  }

  function renderSortHtml() {
    var asc = state.leaseSort !== 'desc';
    return '<button type="button" class="tc-sort-btn" data-tc-sort="' + (asc ? 'asc' : 'desc') + '" title="點一下切換起租日排序">' +
      '起租：' + (asc ? '由舊到新 ↑' : '由新到舊 ↓') + ' <span class="tc-sort-swap">⇄</span></button>';
  }

  function isViewActive(v) {
    if (v.tab !== state.tab) return false;
    if (v.tab === 'mismatch') return (state.kind || 'all') === v.kind;
    return true;
  }

  function applyView(id) {
    var v = VIEWS.filter(function (x) { return x.id === id; })[0];
    if (!v) return;
    state.tab = v.tab;
    state.kind = v.kind;
    renderAll();
  }

  function renderKpis() {
    var el = $('tc-kpis');
    if (!el) return;
    var cards = ['err_all', 'type', 'sales', 'both', 'ok', 'not_found', 'fixed', 'not_tele', 'all'];
    el.innerHTML = cards.map(function (id) {
      var v = VIEWS.filter(function (x) { return x.id === id; })[0];
      var on = isViewActive(v);
      var tone = { err_all: 'danger', type: 'warn', sales: 'danger', both: 'danger', ok: 'ok', fixed: 'done', not_tele: 'done' }[id] || '';
      return '<button type="button" class="tc-kpi tc-kpi--btn' + (tone ? ' tc-kpi--' + tone : '') + (on ? ' is-active' : '') + '" data-tc-view="' + id + '" aria-pressed="' + on + '">' +
        '<span class="tc-kpi-lbl">' + esc(v.label) + '</span><strong class="tc-kpi-val">' + viewCount(v) + '</strong></button>';
    }).join('');
  }

  function renderKinds() {
    var el = $('tc-kinds');
    if (!el) return;
    el.innerHTML = '<span class="tc-kind-lbl">錯誤類型</span>' + ['err_all', 'type', 'sales', 'both'].map(function (id) {
      var v = VIEWS.filter(function (x) { return x.id === id; })[0];
      var on = isViewActive(v);
      var cls = id === 'err_all' ? 'all' : id;
      return '<button type="button" class="tc-kind tc-kind--' + cls + (on ? ' is-active' : '') + '" data-tc-view="' + id + '" aria-pressed="' + on + '">' + esc(v.label) + ' (' + viewCount(v) + ')</button>';
    }).join('');
  }

  function renderTabs() {
    var el = $('tc-tabs');
    if (!el) return;
    el.innerHTML = ['fixed', 'not_tele', 'ok', 'not_found', 'errors_all', 'all'].map(function (id) {
      var v = VIEWS.filter(function (x) { return x.id === id; })[0];
      var on = isViewActive(v);
      return '<button type="button" class="tc-chip' + (on ? ' is-active' : '') + '" data-tc-view="' + id + '" aria-pressed="' + on + '">' + esc(v.label) + ' (' + viewCount(v) + ')</button>';
    }).join('');
  }

  function matchBadgeHtml(status) {
    var cls = {
      ok: 'tc-badge--ok',
      sales_mismatch: 'tc-badge--danger',
      both_mismatch: 'tc-badge--danger',
      type_mismatch: 'tc-badge--warn',
      not_found: 'tc-badge--muted'
    }[status] || 'tc-badge--muted';
    return '<span class="tc-badge ' + cls + '">' + esc(Core.MATCH_LABEL[status] || status) + '</span>';
  }

  function trackBadgeHtml(ts) {
    var norm = Core.normalizeTrackStatus(ts);
    if (norm === 'fixed') return '<span class="tc-track-tag tc-track-tag--fixed">✔ 已修正</span>';
    if (norm === 'not_tele') return '<span class="tc-track-tag tc-track-tag--not-tele">⊘ 不算電服件</span>';
    return '';
  }

  function renderList() {
    var el = $('tc-list');
    if (!el) return;
    var list = sortRows(Core.filterRows(state.rows, currentFilter({ tab: state.tab, kind: state.kind })));
    if (!list.length) {
      el.innerHTML = '<div class="tc-empty">' + ((state.year === 'y115')
        ? '115 年（2026）起租目前沒有符合條件的案件。可切換「全部年份」查看其他年份與查無對應的案件。'
        : '目前沒有符合條件的比對資料。請在上方貼上／上傳 LINE 群組聊天紀錄並載入系統資料，或點「載入範例資料」立即體驗。') + '</div>';
      return;
    }

    el.innerHTML = list.map(function (r) {
      var ts = Core.normalizeTrackStatus(r.trackStatus);
      var salesDiff = r.matchStatus === 'sales_mismatch' || r.matchStatus === 'both_mismatch';
      var typeDiff = r.matchStatus === 'type_mismatch' || r.matchStatus === 'both_mismatch';
      var metaStamp = (r.updatedBy || r.updatedAt)
        ? ('<span class="tc-audit">更新：' + esc(r.updatedBy || '') + (r.updatedAt ? ' · ' + esc(formatTaipeiTime(r.updatedAt)) : '') + '</span>')
        : '';

      return (
        '<article class="tc-item tc-item--' + esc(ts) + '" data-tc-id="' + esc(r.id) + '">' +
          '<div class="tc-item-head">' +
            '<div class="tc-item-badges">' +
              '<span class="tc-src tc-src--' + (r.source === '電服' ? 'tele' : 'cs') + '">' + esc(r.source) + '</span>' +
              matchBadgeHtml(r.matchStatus) +
              trackBadgeHtml(ts) +
              '<span class="tc-lease tc-lease--' + Core.leaseYearBucket(r) + '">' + esc(Core.formatLeaseStartLabel(r.sysLeaseStart)) + '</span>' +
              (r.dispatchDate ? '<span class="tc-date">派案 ' + esc(r.dispatchDate) + '</span>' : '') +
              (r.dispatchNo ? '<span class="tc-no">' + esc(r.dispatchNo) + '</span>' : '') +
            '</div>' +
            (r.sysMatchNo ? '<span class="tc-sys-no">' + esc(r.sysStatus ? r.sysStatus + ' · ' : '') + esc(r.sysMatchNo) + '</span>' : '') +
          '</div>' +
          '<div class="tc-addr-row">' +
            '<div><strong>群組地址：</strong>' + esc(r.address) + '</div>' +
            (r.sysAddr ? '<div class="tc-sys-addr"><strong>系統地址：</strong>' + esc(r.sysAddr) + '</div>' : '') +
          '</div>' +
          '<div class="tc-diff-grid">' +
            '<div class="tc-diff-box' + (salesDiff ? ' is-diff' : '') + '">' +
              '<span class="tc-diff-lbl">業務比對（群組線上／業務 → 公司系統）</span>' +
              '<div class="tc-diff-val">' + esc(r.groupSales || '—') + (r.offlineSales ? ' <small>（線下：' + esc(r.offlineSales) + '）</small>' : '') + ' <span class="tc-arrow">→</span> <strong>' + esc(r.sysSales || '查無') + '</strong></div>' +
            '</div>' +
            '<div class="tc-diff-box' + (typeDiff ? ' is-diff' : '') + '">' +
              '<span class="tc-diff-lbl">案件類型比對（群組對應 → 公司系統）</span>' +
              '<div class="tc-diff-val">' + esc(r.rawType || '—') + (r.expectedType && r.expectedType !== r.rawType ? ' <small>（→ ' + esc(r.expectedType) + '）</small>' : '') + ' <span class="tc-arrow">→</span> <strong>' + esc(r.sysType || '查無') + '</strong></div>' +
            '</div>' +
          '</div>' +
          '<div class="tc-track-bar">' +
            '<div class="tc-track-btns" role="group" aria-label="處理狀態">' +
              '<button type="button" class="tc-tbtn' + (ts === 'pending' ? ' is-on' : '') + '" data-tc-set="pending">待處理</button>' +
              '<button type="button" class="tc-tbtn tc-tbtn--fixed' + (ts === 'fixed' ? ' is-on' : '') + '" data-tc-set="fixed">✔ 已修正</button>' +
              '<button type="button" class="tc-tbtn tc-tbtn--not-tele' + (ts === 'not_tele' ? ' is-on' : '') + '" data-tc-set="not_tele">⊘ 不算電服件</button>' +
            '</div>' +
            '<div class="tc-note-wrap">' +
              '<input type="text" class="tc-note-input" data-tc-note value="' + esc(r.trackNote || '') + '" placeholder="填寫備註（例：不算電服件、已修正系統類型…）">' +
              '<button type="button" class="btn btn-sm tone-slate-soft" data-tc-save-note>儲存備註</button>' +
            '</div>' +
            metaStamp +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function renderAll() {
    renderMeta();
    renderYears();
    renderKpis();
    renderTabs();
    renderKinds();
    renderList();
  }

  function bindEvents() {
    var root = $('tc-root');
    if (!root || root.dataset.bound === '1') return;
    root.dataset.bound = '1';

    var ta = $('tc-chat-input');
    if (ta) {
      ta.addEventListener('input', function () { handleChatInput(ta.value); });
    }

    var chatFile = $('tc-chat-file');
    if (chatFile) {
      chatFile.addEventListener('change', function () {
        var f = chatFile.files && chatFile.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () {
          var txt = String(reader.result || '');
          if (ta) ta.value = txt;
          handleChatInput(txt);
          setStatus('已讀取群組紀錄檔：' + f.name, 'info');
        };
        reader.readAsText(f, 'utf-8');
      });
    }

    var sysFile = $('tc-sys-file');
    if (sysFile) {
      sysFile.addEventListener('change', function () {
        var f = sysFile.files && sysFile.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var list = Core.parseContractsInput(String(reader.result || ''));
            state.contracts = list;
            state.contractsLabel = f.name + '（' + list.length + ' 筆）';
            renderMeta();
            setStatus('已匯入公司系統檔案：' + f.name + '（共 ' + list.length + ' 筆合約）。', 'ok');
          } catch (e) {
            setStatus('解析公司系統檔案失敗：' + String((e && e.message) || e), 'error');
          }
        };
        reader.readAsText(f, 'utf-8');
      });
    }

    var btnSync = $('tc-btn-sync');
    if (btnSync) btnSync.addEventListener('click', syncContractsFromWorker);

    var btnRun = $('tc-btn-run');
    if (btnRun) btnRun.addEventListener('click', runCompareAndSave);

    var btnSample = $('tc-btn-sample');
    if (btnSample) btnSample.addEventListener('click', loadSampleDemo);

    var btnExport = $('tc-btn-export');
    if (btnExport) btnExport.addEventListener('click', exportCsv);

    var btnClear = $('tc-btn-clear');
    if (btnClear) {
      btnClear.addEventListener('click', function () {
        if (state.mode === 'local') {
          state.rows = [];
          saveLocalRows([]);
          renderAll();
          setStatus('已清空本機暫存清單。', 'info');
        }
      });
    }

    var srcSel = $('tc-source-filter');
    if (srcSel) {
      srcSel.addEventListener('change', function () {
        state.source = srcSel.value || 'all';
        renderAll();
      });
    }

    var searchEl = $('tc-search');
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        state.query = searchEl.value || '';
        renderAll();
      });
    }

    var yearsEl = $('tc-years');
    if (yearsEl) {
      yearsEl.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-tc-year], [data-tc-sort]') : null;
        if (!btn) return;
        if (btn.hasAttribute('data-tc-sort')) {
          state.leaseSort = state.leaseSort === 'desc' ? 'asc' : 'desc';
        } else {
          state.year = btn.getAttribute('data-tc-year') || 'all';
        }
        renderAll();
      });
    }

    var kpisEl = $('tc-kpis');
    if (kpisEl) {
      kpisEl.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-tc-view]') : null;
        if (!btn) return;
        applyView(btn.getAttribute('data-tc-view'));
      });
    }

    var kindsEl = $('tc-kinds');
    if (kindsEl) {
      kindsEl.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-tc-view]') : null;
        if (!btn) return;
        applyView(btn.getAttribute('data-tc-view'));
      });
    }

    var tabsEl = $('tc-tabs');
    if (tabsEl) {
      tabsEl.addEventListener('click', function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-tc-view]') : null;
        if (!btn) return;
        applyView(btn.getAttribute('data-tc-view'));
      });
    }

    var listEl = $('tc-list');
    if (listEl) {
      listEl.addEventListener('click', function (ev) {
        var card = ev.target && ev.target.closest ? ev.target.closest('[data-tc-id]') : null;
        if (!card) return;
        var id = card.getAttribute('data-tc-id');
        var noteInput = card.querySelector('[data-tc-note]');
        var noteVal = noteInput ? noteInput.value : '';

        var setBtn = ev.target.closest('[data-tc-set]');
        if (setBtn) {
          var nextStatus = setBtn.getAttribute('data-tc-set');
          if (nextStatus === 'not_tele' && !noteVal.trim()) {
            noteVal = '不算電服件';
            if (noteInput) noteInput.value = noteVal;
          }
          updateTrack(id, nextStatus, noteVal);
          return;
        }
        var saveBtn = ev.target.closest('[data-tc-save-note]');
        if (saveBtn) {
          var curRow = state.rows.find(function (x) { return String(x.id) === String(id); });
          updateTrack(id, curRow ? curRow.trackStatus : 'pending', noteVal);
        }
      });
    }
  }

  function mount() {
    bindEvents();
    if (!state.mounted) {
      state.mounted = true;
      loadRows();
    } else {
      renderAll();
    }
  }

  global.AdminTeleCompare = {
    mount: mount,
    refresh: loadRows,
    _test: {
      getState: function () { return state; },
      loadSampleDemo: loadSampleDemo,
      updateTrack: updateTrack,
      handleChatInput: handleChatInput
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
