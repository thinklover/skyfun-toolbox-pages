/* 公會實地訪查專區（工具箱意見回饋 #8，2026-12-19）
 * 入口：行政專區、業務主管專區 → showPage('guild-visit') → window.GuildVisit.onShow()
 * 流程：行政建檔派區協理 → 區協理派處長 → 處長回覆實際日期時間／到場業務 → 行政通知公會 → 結案
 * 後端：supabase/pending-guild-visit-20261219（guild_visit_* RPC）。
 *   資料庫尚未套用（找不到函式）時自動改用 localStorage 預覽模式，LINE 只紀錄不實發。
 * 安全：非正式站（hostname !== toolbox.skyfunsystem.com）所有會發 LINE 的 RPC 一律帶 p_test: true。 */
(function (global) {
  'use strict';

  var PROD_HOST = 'toolbox.skyfunsystem.com';
  var PREVIEW_KEY = 'skyfun_guild_visit_preview_v1';
  var BACK_KEY = 'gv-back';
  var RPA_BASE = String(global.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');

  var STATUS = {
    assigned_assoc: '已派區協理',
    assigned_manager: '已派處長',
    manager_replied: '處長已回覆',
    guild_notified: '已通知公會',
    closed: '已結案'
  };
  var STATUS_ORDER = ['assigned_assoc', 'assigned_manager', 'manager_replied', 'guild_notified', 'closed'];
  var FILTERS = [
    ['all', '全部'],
    ['assigned_assoc', '待區協理派案'],
    ['assigned_manager', '待處長回覆'],
    ['manager_replied', '待通知公會'],
    ['guild_notified', '待結案'],
    ['closed', '已結案']
  ];
  var GUILDS = [
    '台北市租賃住宅服務商業同業公會',
    '新北市租賃住宅服務商業同業公會',
    '桃園市租賃住宅服務商業同業公會',
    '台中市租賃住宅服務商業同業公會',
    '台南市租賃住宅服務商業同業公會',
    '高雄市租賃住宅服務商業同業公會',
    '其他'
  ];
  var CITIES = ('臺北市 新北市 桃園市 臺中市 臺南市 高雄市 基隆市 新竹市 嘉義市 新竹縣 苗栗縣 彰化縣 南投縣 雲林縣 '
    + '嘉義縣 屏東縣 宜蘭縣 花蓮縣 臺東縣 澎湖縣 金門縣 連江縣').split(' ');

  var PREVIEW_ASSOCS = ['林敬國', '林昕伶', '郭涵菲', '葉芮恩'].map(function (n, i) {
    return { uid: 'pv-assoc-' + (i + 1), name: n, team: '業務協理區', lineBound: true };
  });
  var PREVIEW_MANAGERS = [
    { uid: 'pv-mgr-1', name: '示範處長甲', team: '北一處', lineBound: true },
    { uid: 'pv-mgr-2', name: '示範處長乙', team: '桃一處', lineBound: true },
    { uid: 'pv-mgr-3', name: '示範處長丙', team: '中一處', lineBound: false },
    { uid: 'pv-mgr-4', name: '示範處長丁', team: '高一處', lineBound: true }
  ];
  var PREVIEW_SALES = [
    { uid: 'pv-sales-1', name: '示範業務王小明', team: '北一處' },
    { uid: 'pv-sales-2', name: '示範業務陳小華', team: '桃一處' },
    { uid: 'pv-sales-3', name: '示範業務李小美', team: '中一處' },
    { uid: 'pv-sales-4', name: '示範業務張大同', team: '高一處' }
  ];

  var state = {
    mode: 'idle', // idle | loading | db | preview | error
    error: '',
    actor: null,
    assocs: [],
    managers: [],
    sales: [],
    items: [],
    log: [],
    filter: 'all',
    q: '',
    selectedId: null,
    showCreate: false,
    busy: false,
    flash: null,
    lookup: { create: { items: [], stopped: false }, mgr: { items: [], stopped: false } }
  };
  var root = null;

  /* ---------- 小工具 ---------- */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function str(v) { return String(v == null ? '' : v).trim(); }
  function isProdHost() {
    try { return String(global.location && global.location.hostname || '') === PROD_HOST; } catch (e) { return false; }
  }
  function testFlag() { return !isProdHost(); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function addDays(base, n) { var d = new Date(base.getTime()); d.setDate(d.getDate() + n); return d; }
  function fmtTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return ymd(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function range(a, b, sep) { a = str(a); b = str(b); if (!a && !b) return ''; return a + (sep || ' ～ ') + b; }
  function normCity(v) { return str(v).replace(/台/g, '臺'); }
  function inferCity(addr) {
    var s = normCity(addr).replace(/^\d{3,6}\s*/, '').replace(/\s+/g, '');
    for (var i = 0; i < CITIES.length; i++) if (s.indexOf(CITIES[i]) === 0) return CITIES[i];
    for (var j = 0; j < CITIES.length; j++) if (s.indexOf(CITIES[j]) >= 0) return CITIES[j];
    return '';
  }
  function auth() { return global.skyfunAuth || null; }
  function token() {
    try { var a = auth(); return (a && a.getToken && a.getToken()) || ''; } catch (e) { return ''; }
  }
  function currentUser() {
    try { var a = auth(); return (a && a.getUser && a.getUser()) || null; } catch (e) { return null; }
  }
  function isMissingRpc(err) {
    var code = String((err && (err.code || err.status)) || '');
    var msg = String((err && (err.message || err.error)) || err || '');
    return code === 'PGRST202' || code === '404' || code === '42883'
      || /could not find the function|schema cache|does not exist|\b404\b/i.test(msg);
  }
  function findBy(list, uid) {
    for (var i = 0; i < list.length; i++) if (list[i].uid === uid) return list[i];
    return null;
  }
  function findByName(list, name) {
    name = str(name);
    if (!name) return null;
    for (var i = 0; i < list.length; i++) if (str(list[i].name) === name) return list[i];
    return null;
  }
  function itemById(id) {
    for (var i = 0; i < state.items.length; i++) if (String(state.items[i].id) === String(id)) return state.items[i];
    return null;
  }
  function mgrLabel(m) { return m ? (str(m.team) ? str(m.team) + '｜' : '') + str(m.name) : ''; }

  /* ---------- 檢核（前端；資料庫會再檢核一次） ---------- */
  function validateCreate(p) {
    if (!p.visitDateStart || !p.visitDateEnd) return '請選擇訪查日期區間';
    if (p.visitDateEnd < p.visitDateStart) return '訪查日期區間的結束日不可早於開始日';
    if (!p.visitTimeStart || !p.visitTimeEnd) return '請填寫訪查時間區間';
    if (!p.assocUid) return '請選擇接案區協理';
    if (!p.guildName) return '請選擇或輸入所屬公會';
    if (!p.city) return '請選擇縣市';
    if (!p.allowSalesPickAddress && !p.address) return '請填寫訪查地址（或勾選「業務自行挑選地址」）';
    return '';
  }
  function validateManager(item, p) {
    if (!p.confirmedVisitDate) return '請選擇實際配合日期';
    if (p.confirmedVisitDate < item.visitDateStart || p.confirmedVisitDate > item.visitDateEnd) {
      return '實際配合日期需在訪查日期區間內（' + item.visitDateStart + ' ～ ' + item.visitDateEnd + '）';
    }
    if (!p.confirmedVisitTime) return '請填寫實際配合時間';
    if (!str(item.address) && !p.address) return '請填寫訪查地址';
    if (!p.attendSalesName) return '請填寫到場業務';
    return '';
  }

  /* ---------- 權限（前端只決定按鈕顯示；資料庫才是真正把關） ---------- */
  function isAdminish() { var a = state.actor || {}; return !!(a.isAdmin || a.isSuper); }
  function canAssign(it) {
    var a = state.actor || {};
    return (it.status === 'assigned_assoc' || it.status === 'assigned_manager') && !!(a.isSuper || (a.uid && it.assocUid === a.uid));
  }
  function canManagerSubmit(it) {
    var a = state.actor || {};
    return (it.status === 'assigned_manager' || it.status === 'manager_replied') && !!(a.isSuper || (a.uid && it.managerUid === a.uid));
  }
  function canNotifyGuild(it) { return it.status === 'manager_replied' && isAdminish(); }
  function canClose(it) { return (it.status === 'manager_replied' || it.status === 'guild_notified') && isAdminish(); }

  /* ---------- LINE 訊息（預覽模式記錄用；正式版由資料庫組字） ---------- */
  function msgCreate(it) {
    return '【星鴻工具箱｜公會實地訪查派案】\n案件：#' + it.id + '\n所屬公會：' + it.guildName + '\n縣市：' + it.city
      + '\n訪查日期：' + range(it.visitDateStart, it.visitDateEnd) + '\n訪查時間：' + range(it.visitTimeStart, it.visitTimeEnd)
      + '\n訪查地址：' + (it.address || (it.allowSalesPickAddress ? '（業務自行挑選）' : '')) + '\n派案注意事項：' + (it.dispatchNote || '—')
      + '\n派案行政：' + it.adminName + '\n請至工具箱「公會實地訪查專區」派給處長。';
  }
  function msgAssign(it) {
    return '【星鴻工具箱｜公會實地訪查：請安排訪查】\n案件：#' + it.id + '\n所屬公會：' + it.guildName + '\n縣市：' + it.city
      + '\n訪查日期：' + range(it.visitDateStart, it.visitDateEnd) + '\n訪查時間：' + range(it.visitTimeStart, it.visitTimeEnd)
      + '\n訪查地址：' + (it.address || '（請業務自行挑選）') + '\n區協理：' + it.assocName
      + (it.supervisorReply ? '\n主管回覆：' + it.supervisorReply : '') + '\n請至工具箱選定實際配合日期時間與到場業務後送出。';
  }
  function msgSubmit(it) {
    return '【星鴻工具箱｜公會實地訪查：處長已回覆】\n案件：#' + it.id + '\n所屬公會：' + it.guildName
      + '\n實際配合日期：' + it.confirmedVisitDate + '\n實際配合時間：' + it.confirmedVisitTime + '\n訪查地址：' + it.address
      + '\n到場業務：' + it.attendSalesName + '\n處長：' + mgrLabel({ team: it.managerOffice, name: it.managerName })
      + (it.supervisorReply ? '\n主管回覆：' + it.supervisorReply : '') + '\n請至工具箱通知公會。';
  }

  /* ---------- 預覽模式（localStorage） ---------- */
  function previewSeed() {
    var today = new Date();
    var u = currentUser();
    var adminName = (u && str(u.name)) || '預覽行政';
    var it = {
      id: 1, status: 'assigned_assoc',
      visitDateStart: ymd(addDays(today, 7)), visitDateEnd: ymd(addDays(today, 14)), confirmedVisitDate: '',
      visitTimeStart: '10:00', visitTimeEnd: '16:00', confirmedVisitTime: '',
      allowSalesPickAddress: true, address: '', matchNo: '',
      dispatchNote: '【範例案件】公會抽查 1 間代管物件，請業務自行挑選地址並攜帶租約影本。',
      attendSalesUid: null, attendSalesName: '',
      adminUid: 'pv-admin', adminName: adminName,
      assocUid: PREVIEW_ASSOCS[0].uid, assocName: PREVIEW_ASSOCS[0].name,
      guildName: GUILDS[0], city: '臺北市',
      managerUid: null, managerName: '', managerOffice: '',
      supervisorReply: '',
      assignedManagerAt: null, managerRepliedAt: null,
      guildNotifiedAt: null, guildNotifiedByName: '', closedAt: null, closedByName: '',
      lastNotifyStatus: 'test_mode', lastNotifyError: '', lastNotifyAt: new Date().toISOString(),
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), sample: true
    };
    return { v: 1, seq: 1, items: [it], log: [{ at: new Date().toISOString(), event: '範例案件建檔', to: [it.assocName], text: msgCreate(it) }] };
  }
  function previewLoad() {
    var data = null;
    try { data = JSON.parse(global.localStorage.getItem(PREVIEW_KEY) || 'null'); } catch (e) { data = null; }
    if (!data || !Array.isArray(data.items)) {
      data = previewSeed();
      previewSave(data);
    }
    if (!Array.isArray(data.log)) data.log = [];
    return data;
  }
  function previewSave(data) {
    try { global.localStorage.setItem(PREVIEW_KEY, JSON.stringify(data)); } catch (e) { /* 本機空間不足時仍可操作 */ }
  }
  /* T-256b：行政專區瀏覽者（客服 9 人）在預覽模式也只能看，不給行政／區協理／處長／總經理室任何操作角色 */
  function isAdminZoneViewOnly() {
    try {
      var a = global.skyfunAuth;
      return !!(a && typeof a.isAdminZoneViewOnly === 'function' && a.isAdminZoneViewOnly());
    } catch (e) { return false; }
  }
  function previewActor() {
    var u = currentUser();
    if (isAdminZoneViewOnly()) {
      return { uid: 'pv-viewer', name: (u && str(u.name)) || '預覽瀏覽者', isAdmin: false, isAssoc: false, isManager: false, isSuper: false, preview: true, viewOnly: true };
    }
    return { uid: 'pv-admin', name: (u && str(u.name)) || '預覽行政', isAdmin: true, isAssoc: true, isManager: true, isSuper: true, preview: true };
  }
  function previewLog(data, event, to, text) {
    data.log.unshift({ at: new Date().toISOString(), event: event, to: to, text: text });
    if (data.log.length > 50) data.log.length = 50;
  }
  function previewNotify(names) {
    return { sent: false, testMode: true, recipients: names.length, preview: true };
  }

  var previewApi = {
    init: function () {
      var data = previewLoad();
      return { ok: true, actor: previewActor(), assocs: PREVIEW_ASSOCS, managers: PREVIEW_MANAGERS, sales: PREVIEW_SALES, items: data.items, log: data.log };
    },
    create: function (p) {
      var err = validateCreate(p);
      if (err) return { ok: false, error: err };
      var data = previewLoad();
      var a = findBy(PREVIEW_ASSOCS, p.assocUid);
      if (!a) return { ok: false, error: '找不到接案區協理' };
      var now = new Date().toISOString();
      var actor = previewActor();
      var salesHit = p.attendSalesUid ? findBy(PREVIEW_SALES, p.attendSalesUid) : findByName(PREVIEW_SALES, p.attendSalesName);
      data.seq = (data.seq || data.items.length) + 1;
      var it = {
        id: data.seq, status: 'assigned_assoc',
        visitDateStart: p.visitDateStart, visitDateEnd: p.visitDateEnd, confirmedVisitDate: '',
        visitTimeStart: p.visitTimeStart, visitTimeEnd: p.visitTimeEnd, confirmedVisitTime: '',
        allowSalesPickAddress: !!p.allowSalesPickAddress, address: p.address, matchNo: p.matchNo,
        dispatchNote: p.dispatchNote,
        attendSalesUid: salesHit ? salesHit.uid : null, attendSalesName: p.attendSalesName,
        adminUid: actor.uid, adminName: actor.name,
        assocUid: a.uid, assocName: a.name,
        guildName: p.guildName, city: p.city,
        managerUid: null, managerName: '', managerOffice: '', supervisorReply: '',
        assignedManagerAt: null, managerRepliedAt: null, guildNotifiedAt: null, guildNotifiedByName: '',
        closedAt: null, closedByName: '',
        lastNotifyStatus: 'test_mode', lastNotifyError: '', lastNotifyAt: now, createdAt: now, updatedAt: now
      };
      data.items.unshift(it);
      previewLog(data, '行政建檔 → 通知區協理', [a.name], msgCreate(it));
      previewSave(data);
      return { ok: true, item: it, notify: previewNotify([a.name]) };
    },
    assignManager: function (id, managerUid, reply) {
      var data = previewLoad();
      var it = data.items.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!it) return { ok: false, error: '找不到案件' };
      if (it.status !== 'assigned_assoc' && it.status !== 'assigned_manager') return { ok: false, error: '此案件目前狀態不能再派處長' };
      var m = findBy(PREVIEW_MANAGERS, managerUid);
      if (!m) return { ok: false, error: '請選擇處長' };
      var now = new Date().toISOString();
      it.managerUid = m.uid; it.managerName = m.name; it.managerOffice = m.team;
      if (str(reply)) it.supervisorReply = str(reply);
      it.status = 'assigned_manager'; it.assignedManagerAt = now; it.updatedAt = now;
      it.lastNotifyStatus = 'test_mode'; it.lastNotifyAt = now;
      previewLog(data, '區協理派案 → 通知處長', [mgrLabel(m)], msgAssign(it));
      previewSave(data);
      return { ok: true, item: it, notify: previewNotify([m.name]) };
    },
    managerSubmit: function (id, p) {
      var data = previewLoad();
      var it = data.items.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!it) return { ok: false, error: '找不到案件' };
      if (it.status !== 'assigned_manager' && it.status !== 'manager_replied') return { ok: false, error: '此案件目前狀態不能送出處長回覆' };
      var err = validateManager(it, p);
      if (err) return { ok: false, error: err };
      var now = new Date().toISOString();
      var s = p.attendSalesUid ? findBy(PREVIEW_SALES, p.attendSalesUid) : findByName(PREVIEW_SALES, p.attendSalesName);
      it.confirmedVisitDate = p.confirmedVisitDate;
      it.confirmedVisitTime = p.confirmedVisitTime;
      if (p.address) it.address = p.address;
      if (p.matchNo) it.matchNo = p.matchNo;
      if (p.city) it.city = p.city;
      it.attendSalesName = p.attendSalesName;
      it.attendSalesUid = s ? s.uid : null;
      if (str(p.supervisorReply)) it.supervisorReply = str(p.supervisorReply);
      it.status = 'manager_replied'; it.managerRepliedAt = now; it.updatedAt = now;
      it.lastNotifyStatus = 'test_mode'; it.lastNotifyAt = now;
      previewLog(data, '處長回覆 → 通知建檔行政', [it.adminName], msgSubmit(it));
      previewSave(data);
      return { ok: true, item: it, notify: previewNotify([it.adminName]) };
    },
    notifyGuild: function (id) {
      var data = previewLoad();
      var it = data.items.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!it) return { ok: false, error: '找不到案件' };
      if (it.status !== 'manager_replied') return { ok: false, error: '處長回覆後才能通知公會' };
      var now = new Date().toISOString();
      it.status = 'guild_notified'; it.guildNotifiedAt = now; it.guildNotifiedByName = previewActor().name; it.updatedAt = now;
      previewLog(data, '行政已通知公會（僅紀錄）', [], '案件 #' + it.id + ' 已通知 ' + it.guildName + '。');
      previewSave(data);
      return { ok: true, item: it };
    },
    close: function (id) {
      var data = previewLoad();
      var it = data.items.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!it) return { ok: false, error: '找不到案件' };
      if (it.status !== 'manager_replied' && it.status !== 'guild_notified') return { ok: false, error: '此案件目前狀態不能結案' };
      var now = new Date().toISOString();
      it.status = 'closed'; it.closedAt = now; it.closedByName = previewActor().name; it.updatedAt = now;
      previewLog(data, '行政結案（僅紀錄）', [], '案件 #' + it.id + ' 已結案。');
      previewSave(data);
      return { ok: true, item: it };
    }
  };

  /* ---------- 真實資料庫 RPC ---------- */
  function rpc(name, args) { return auth().rpc(name, args); }
  var dbApi = {
    init: function () { return rpc('guild_visit_init', { p_token: token() }); },
    create: function (p) { return rpc('guild_visit_create', { p_token: token(), p_payload: p, p_test: testFlag() }); },
    assignManager: function (id, managerUid, reply) {
      return rpc('guild_visit_assign_manager', { p_token: token(), p_id: Number(id), p_manager_uid: managerUid, p_reply: reply || '', p_test: testFlag() });
    },
    managerSubmit: function (id, p) {
      return rpc('guild_visit_manager_submit', { p_token: token(), p_id: Number(id), p_payload: p, p_test: testFlag() });
    },
    notifyGuild: function (id) { return rpc('guild_visit_notify_guild', { p_token: token(), p_id: Number(id) }); },
    close: function (id) { return rpc('guild_visit_close', { p_token: token(), p_id: Number(id) }); }
  };
  function api() { return state.mode === 'preview' ? previewApi : dbApi; }

  /* ---------- 公司系統地址查詢（RPA Worker） ---------- */
  function isStopHttp(s) { return s === 403 || s === 429 || s === 500; }
  function stopError(status) {
    var e = new Error('公司系統查詢中止（HTTP ' + status + '），已停止，未重試。請改手動填寫地址與到場業務。');
    e.stopHttp = status;
    return e;
  }
  function rpaHeaders() {
    var t = token();
    return t ? { 'X-Skyfun-Session': t } : {};
  }
  async function rpaGet(path) {
    var res = await global.fetch(RPA_BASE + path, { headers: rpaHeaders(), cache: 'no-store' });
    if (isStopHttp(res.status)) throw stopError(res.status);
    var data = {};
    try { data = await res.json(); } catch (e) { data = {}; }
    if (!res.ok || (data && data.ok === false)) throw new Error((data && (data.message || data.error)) || ('查詢失敗（HTTP ' + res.status + '），請手動填寫。'));
    return data || {};
  }
  async function searchAddresses(q) {
    var data = await rpaGet('/termination/address-search?q=' + encodeURIComponent(q));
    var list = Array.isArray(data.addresses) ? data.addresses : (Array.isArray(data.items) ? data.items : []);
    return list.map(function (x) { return typeof x === 'string' ? x : str(x && (x.address || x.label)); }).filter(Boolean);
  }
  async function lookupAddress(addr) {
    var data = await rpaGet('/termination/lookup?address=' + encodeURIComponent(addr));
    return data.record || data;
  }

  /* ---------- 畫面 ---------- */
  function mount() {
    root = document.getElementById('gv-root');
    if (!root) return false;
    if (!root.getAttribute('data-gv-ready')) {
      root.setAttribute('data-gv-ready', '1');
      root.innerHTML = '<div class="gv-shell">'
        + '<div class="gv-head"><div><h2 class="gv-title">公會實地訪查專區</h2>'
        + '<p class="gv-sub">行政建檔派區協理 → 區協理派處長 → 處長回覆實際日期時間與到場業務 → 行政通知公會 → 結案</p></div>'
        + '<div class="gv-who" id="gv-who"></div></div>'
        + '<div id="gv-banner"></div><div id="gv-flash" aria-live="polite"></div>'
        + '<div class="gv-stats" id="gv-stats"></div>'
        + '<div class="gv-toolbar" id="gv-toolbar"></div>'
        + '<div id="gv-create"></div>'
        + '<div class="gv-main"><div class="gv-list-wrap" id="gv-list"></div><div class="gv-detail" id="gv-detail"></div></div>'
        + '<div id="gv-log"></div>'
        + '</div>';
      root.addEventListener('click', onClick);
      root.addEventListener('change', onChange);
      root.addEventListener('input', onInput);
    }
    return true;
  }
  function $(id) { return document.getElementById(id); }

  function setFlash(text, kind) {
    state.flash = text ? { text: text, kind: kind || 'ok' } : null;
    var el = $('gv-flash');
    if (!el) return;
    el.innerHTML = state.flash ? '<div class="gv-flash gv-flash--' + esc(state.flash.kind) + '">' + esc(state.flash.text) + '</div>' : '';
  }

  function renderAll() {
    if (!root) return;
    renderWho();
    renderBanner();
    renderStats();
    renderToolbar();
    renderCreate();
    renderList();
    renderDetail();
    renderLog();
  }
  function renderWho() {
    var el = $('gv-who');
    if (!el) return;
    var a = state.actor;
    if (!a) { el.textContent = ''; return; }
    var roles = [];
    if (a.preview) roles.push('預覽（全部角色）');
    else {
      if (a.isSuper) roles.push('全權');
      if (a.isAdmin) roles.push('行政');
      if (a.isAssoc) roles.push('區協理');
      if (a.isManager) roles.push('處長');
    }
    el.innerHTML = '<span>目前身分：<b>' + esc(a.name) + '</b></span><span class="gv-role">' + esc(roles.join('・')) + '</span>'
      + (testFlag() ? '<span class="gv-tag gv-tag--test">測試站：LINE 一律測試模式</span>' : '');
  }
  function renderBanner() {
    var el = $('gv-banner');
    if (!el) return;
    if (state.mode === 'loading') { el.innerHTML = '<div class="gv-note">載入中…</div>'; return; }
    if (state.mode === 'error') {
      el.innerHTML = '<div class="gv-flash gv-flash--err">' + esc(state.error) + ' <button type="button" class="gv-btn gv-btn--ghost" data-gv-act="reload">重新載入</button></div>';
      return;
    }
    if (state.mode === 'preview') {
      el.innerHTML = '<div class="gv-preview-banner" id="gv-preview-banner" role="status">'
        + '<strong>⚠ 目前為測試預覽模式（尚未套用資料庫），所有資料僅暫存於本機、LINE 通知僅紀錄不實發</strong>'
        + '<span>你目前同時擁有行政／區協理／處長權限，可直接點完 5 階段流程。資料庫套用後會自動切換為真實資料。</span>'
        + '<button type="button" class="gv-btn gv-btn--ghost" data-gv-act="reset-preview">重設預覽資料</button></div>';
      return;
    }
    el.innerHTML = '';
  }
  function counts() {
    var c = { all: state.items.length };
    STATUS_ORDER.forEach(function (s) { c[s] = 0; });
    state.items.forEach(function (it) { if (c[it.status] != null) c[it.status] += 1; });
    return c;
  }
  function renderStats() {
    var el = $('gv-stats');
    if (!el) return;
    var c = counts();
    el.innerHTML = FILTERS.map(function (f) {
      return '<button type="button" class="gv-stat gv-stat--' + f[0] + (state.filter === f[0] ? ' is-on' : '') + '" data-gv-act="filter" data-v="' + f[0] + '">'
        + '<span class="gv-stat-n">' + (c[f[0]] || 0) + '</span><span class="gv-stat-l">' + esc(f[1]) + '</span></button>';
    }).join('');
  }
  function renderToolbar() {
    var el = $('gv-toolbar');
    if (!el) return;
    el.innerHTML = '<label class="gv-sr" for="gv-filter">狀態篩選</label>'
      + '<select id="gv-filter" class="gv-input gv-input--sm" data-gv-filter>'
      + FILTERS.map(function (f) { return '<option value="' + f[0] + '"' + (state.filter === f[0] ? ' selected' : '') + '>' + esc(f[1]) + '</option>'; }).join('')
      + '</select>'
      + '<input type="search" id="gv-search" class="gv-input gv-search" placeholder="搜尋：地址、公會、縣市、區協理、處長、業務、案號…" value="' + esc(state.q) + '">'
      + '<span class="gv-grow"></span>'
      + '<button type="button" class="gv-btn gv-btn--ghost" data-gv-act="export">匯出 CSV</button>'
      + (isAdminish() ? '<button type="button" class="gv-btn gv-btn--primary" data-gv-act="toggle-create">' + (state.showCreate ? '收合建檔表單' : '＋ 行政建檔派案') + '</button>' : '');
  }

  function cityOptions(sel) {
    return '<option value="">請選擇縣市</option>' + CITIES.map(function (c) {
      return '<option value="' + c + '"' + (c === sel ? ' selected' : '') + '>' + c + '</option>';
    }).join('');
  }
  function salesDatalist() {
    return '<datalist id="gv-sales-dl">' + state.sales.map(function (s) {
      return '<option value="' + esc(s.name) + '">' + esc(s.team || '') + '</option>';
    }).join('') + '</datalist>';
  }
  function lookupBlock(scope) {
    return '<div class="gv-lookup"><button type="button" class="gv-btn gv-btn--ghost" data-gv-act="lookup" data-scope="' + scope + '">🔎 查詢公司系統</button>'
      + '<span class="gv-lookup-status" data-gv-lookup-status="' + scope + '">輸入地址關鍵字後查詢，可帶入地址、縣市、媒合編號與到場業務；查不到也可手動填寫。</span></div>'
      + '<div class="gv-lookup-list" data-gv-lookup-list="' + scope + '"></div>';
  }

  function renderCreate() {
    var el = $('gv-create');
    if (!el) return;
    if (!state.showCreate || !isAdminish()) { el.innerHTML = ''; return; }
    var a = state.actor || {};
    el.innerHTML = '<form class="gv-card gv-form" data-gv-form="create" autocomplete="off" onsubmit="return false">'
      + '<h3 class="gv-card-title">Step 1｜行政建檔，派給區協理</h3>'
      + '<div class="gv-grid">'
      + '<div class="gv-field"><span class="gv-label">① 訪查日期區間 <i>必填</i></span><div class="gv-pair">'
      + '<input type="date" class="gv-input" name="visitDateStart" aria-label="訪查日期起"><span>～</span><input type="date" class="gv-input" name="visitDateEnd" aria-label="訪查日期迄"></div></div>'
      + '<div class="gv-field"><span class="gv-label">② 訪查時間區間 <i>必填</i></span><div class="gv-pair">'
      + '<input type="time" class="gv-input" name="visitTimeStart" aria-label="訪查時間起"><span>～</span><input type="time" class="gv-input" name="visitTimeEnd" aria-label="訪查時間迄"></div></div>'
      + '<div class="gv-field gv-field--wide"><span class="gv-label">③ 訪查地址</span>'
      + '<label class="gv-check"><input type="checkbox" name="allowSalesPickAddress"> 業務自行挑選地址（由處長／業務回覆時再填）</label>'
      + '<input type="text" class="gv-input" name="address" placeholder="例：臺北市中山區南京東路二段100號5樓">'
      + lookupBlock('create')
      + '<input type="hidden" name="matchNo"><div class="gv-hint" data-gv-matchno></div></div>'
      + '<div class="gv-field"><span class="gv-label">⑨ 縣市 <i>必填</i></span><select class="gv-input" name="city">' + cityOptions('') + '</select></div>'
      + '<div class="gv-field"><span class="gv-label">⑧ 所屬公會 <i>必填</i></span><select class="gv-input" name="guildSel">'
      + '<option value="">請選擇公會</option>' + GUILDS.map(function (g) { return '<option value="' + esc(g) + '">' + esc(g) + '</option>'; }).join('')
      + '</select><input type="text" class="gv-input gv-guild-custom" name="guildCustom" placeholder="選「其他」時請輸入公會名稱" disabled></div>'
      + '<div class="gv-field"><span class="gv-label">⑦ 接案區協理 <i>必填</i></span><select class="gv-input" name="assocUid">'
      + '<option value="">請選擇區協理</option>' + state.assocs.map(function (x) {
        return '<option value="' + esc(x.uid) + '">' + esc(x.name) + (x.lineBound === false ? '（未綁 LINE）' : '') + '</option>';
      }).join('') + '</select></div>'
      + '<div class="gv-field"><span class="gv-label">⑤ 到場業務（可先留空，處長回覆時填）</span>'
      + '<input type="text" class="gv-input" name="attendSalesName" list="gv-sales-dl" placeholder="公司系統帶出或從名單挑選／手動輸入"><input type="hidden" name="attendSalesUid"></div>'
      + '<div class="gv-field"><span class="gv-label">⑥ 派案行政</span><input type="text" class="gv-input" value="' + esc(a.name || '') + '" readonly aria-label="派案行政"></div>'
      + '<div class="gv-field gv-field--wide"><span class="gv-label">④ 派案注意事項</span><textarea class="gv-input" name="dispatchNote" rows="3" placeholder="例：需攜帶租約影本、物件現況照片…"></textarea></div>'
      + '</div>' + salesDatalist()
      + '<div class="gv-actions"><button type="button" class="gv-btn gv-btn--primary" data-gv-act="create-submit">送出並 LINE 通知區協理</button>'
      + '<button type="button" class="gv-btn gv-btn--ghost" data-gv-act="toggle-create">取消</button></div>'
      + '</form>';
  }

  function matchQ(it, q) {
    if (!q) return true;
    var hay = ['#' + it.id, it.id, it.address, it.matchNo, it.guildName, it.city, it.assocName, it.managerName, it.managerOffice,
      it.attendSalesName, it.adminName, it.dispatchNote, it.supervisorReply, STATUS[it.status]].join(' ').toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every(function (w) { return hay.indexOf(w) >= 0; });
  }
  function visibleItems() {
    var q = str(state.q);
    return state.items.filter(function (it) {
      return (state.filter === 'all' || it.status === state.filter) && matchQ(it, q);
    });
  }
  function badge(status) { return '<span class="gv-badge gv-badge--' + esc(status) + '">' + esc(STATUS[status] || status) + '</span>'; }
  function nextHint(it) {
    switch (it.status) {
      case 'assigned_assoc': return '待 ' + (it.assocName || '區協理') + ' 派處長';
      case 'assigned_manager': return '待 ' + (it.managerName || '處長') + ' 回覆';
      case 'manager_replied': return '待行政通知公會';
      case 'guild_notified': return '待行政結案';
      default: return '已完成';
    }
  }
  function renderList() {
    var el = $('gv-list');
    if (!el) return;
    if (state.mode === 'loading' || state.mode === 'idle') { el.innerHTML = ''; return; }
    var rows = visibleItems();
    if (!rows.length) {
      el.innerHTML = '<div class="gv-empty">' + (state.items.length ? '沒有符合條件的案件' : '目前沒有你可以查看的訪查案件') + '</div>';
      return;
    }
    el.innerHTML = '<div class="gv-table-scroll"><table class="gv-table"><thead><tr>'
      + '<th>案號</th><th>狀態</th><th>所屬公會／縣市</th><th>訪查日期</th><th>訪查地址</th><th>區協理</th><th>處長</th><th>到場業務</th><th>下一步</th>'
      + '</tr></thead><tbody>'
      + rows.map(function (it) {
        var date = it.confirmedVisitDate ? '<b>' + esc(it.confirmedVisitDate) + '</b> ' + esc(it.confirmedVisitTime)
          : esc(range(it.visitDateStart, it.visitDateEnd, '～'));
        return '<tr data-gv-row="' + esc(it.id) + '" data-gv-act="select" data-id="' + esc(it.id) + '"' + (String(state.selectedId) === String(it.id) ? ' class="is-on"' : '') + '>'
          + '<td>#' + esc(it.id) + '</td><td>' + badge(it.status) + '</td>'
          + '<td>' + esc(it.guildName) + '<div class="gv-sub2">' + esc(it.city) + '</div></td>'
          + '<td>' + date + '</td>'
          + '<td class="gv-addr">' + (it.address ? esc(it.address) : (it.allowSalesPickAddress ? '<span class="gv-muted">業務自行挑選</span>' : '')) + '</td>'
          + '<td>' + esc(it.assocName) + '</td><td>' + esc(mgrLabel({ team: it.managerOffice, name: it.managerName })) + '</td>'
          + '<td>' + esc(it.attendSalesName) + '</td><td class="gv-next">' + esc(nextHint(it)) + '</td></tr>';
      }).join('')
      + '</tbody></table></div>';
  }

  function dl(label, value, cls) {
    return '<div class="gv-dl' + (cls ? ' ' + cls : '') + '"><dt>' + esc(label) + '</dt><dd>' + (value || '<span class="gv-muted">—</span>') + '</dd></div>';
  }
  function timeline(it) {
    var idx = STATUS_ORDER.indexOf(it.status);
    var steps = [
      ['行政建檔', it.createdAt, it.adminName],
      ['派給處長', it.assignedManagerAt, it.assocName],
      ['處長回覆', it.managerRepliedAt, it.managerName],
      ['通知公會', it.guildNotifiedAt, it.guildNotifiedByName],
      ['結案', it.closedAt, it.closedByName]
    ];
    return '<ol class="gv-steps">' + steps.map(function (s, i) {
      var done = i <= idx && (i === 0 || s[1]);
      return '<li class="' + (done ? 'is-done' : (i === idx + 1 ? 'is-next' : '')) + '"><b>' + (i + 1) + '. ' + esc(s[0]) + '</b>'
        + (s[1] ? '<small>' + esc(fmtTime(s[1])) + (s[2] ? '・' + esc(s[2]) : '') + '</small>' : '') + '</li>';
    }).join('') + '</ol>';
  }
  function notifyText(it) {
    if (!it.lastNotifyStatus) return '';
    var map = { sent: '已送出', not_bound: '對方未綁定 LINE', failed: '發送失敗', test_mode: '測試模式（未實發）' };
    return esc(map[it.lastNotifyStatus] || it.lastNotifyStatus) + (it.lastNotifyAt ? '・' + esc(fmtTime(it.lastNotifyAt)) : '')
      + (it.lastNotifyError ? '・' + esc(it.lastNotifyError) : '');
  }
  function renderDetail() {
    var el = $('gv-detail');
    if (!el) return;
    var it = state.selectedId != null ? itemById(state.selectedId) : null;
    if (!it) {
      el.innerHTML = '<div class="gv-card gv-detail-empty">點選左側案件查看詳情與操作</div>';
      return;
    }
    var html = '<div class="gv-card" data-gv-detail="' + esc(it.id) + '">'
      + '<div class="gv-detail-head"><h3 class="gv-card-title">案件 #' + esc(it.id) + ' ' + badge(it.status) + '</h3>'
      + '<button type="button" class="gv-btn gv-btn--ghost gv-btn--sm" data-gv-act="close-detail">關閉</button></div>'
      + timeline(it)
      + '<dl class="gv-dls">'
      + dl('① 訪查日期區間', esc(range(it.visitDateStart, it.visitDateEnd)) + (it.confirmedVisitDate ? '<div class="gv-ok">實際配合：' + esc(it.confirmedVisitDate) + '</div>' : ''))
      + dl('② 訪查時間區間', esc(range(it.visitTimeStart, it.visitTimeEnd)) + (it.confirmedVisitTime ? '<div class="gv-ok">實際配合：' + esc(it.confirmedVisitTime) + '</div>' : ''))
      + dl('③ 訪查地址', (it.address ? esc(it.address) : (it.allowSalesPickAddress ? '<span class="gv-muted">業務自行挑選（待處長回覆）</span>' : ''))
        + (it.matchNo ? '<div class="gv-sub2">媒合編號：' + esc(it.matchNo) + '</div>' : ''), 'gv-dl--wide')
      + dl('④ 派案注意事項', esc(it.dispatchNote).replace(/\n/g, '<br>'), 'gv-dl--wide')
      + dl('⑤ 到場業務', esc(it.attendSalesName))
      + dl('⑥ 派案行政', esc(it.adminName))
      + dl('⑦ 接案區協理', esc(it.assocName))
      + dl('⑧ 所屬公會', esc(it.guildName))
      + dl('⑨ 縣市', esc(it.city))
      + dl('⑩ 處長', esc(mgrLabel({ team: it.managerOffice, name: it.managerName })))
      + dl('⑪ 主管回覆', esc(it.supervisorReply).replace(/\n/g, '<br>'), 'gv-dl--wide')
      + dl('最近 LINE 通知', notifyText(it), 'gv-dl--wide')
      + '</dl>';

    if (canAssign(it)) {
      html += '<form class="gv-form gv-step" data-gv-form="assign" onsubmit="return false"><h4>Step 2｜區協理接案，派給處長</h4>'
        + '<div class="gv-field"><span class="gv-label">⑩ 處長 <i>必填</i></span><select class="gv-input" name="managerUid"><option value="">請選擇處長（營業處｜姓名）</option>'
        + state.managers.map(function (m) {
          return '<option value="' + esc(m.uid) + '"' + (m.uid === it.managerUid ? ' selected' : '') + '>' + esc(mgrLabel(m)) + (m.lineBound === false ? '（未綁 LINE）' : '') + '</option>';
        }).join('') + '</select></div>'
        + '<div class="gv-field"><span class="gv-label">⑪ 主管回覆（選填）</span><textarea class="gv-input" name="supervisorReply" rows="2">' + esc(it.supervisorReply) + '</textarea></div>'
        + '<div class="gv-actions"><button type="button" class="gv-btn gv-btn--primary" data-gv-act="assign-submit" data-id="' + esc(it.id) + '">'
        + (it.status === 'assigned_manager' ? '改派並 LINE 通知處長' : '派給處長並 LINE 通知') + '</button></div></form>';
    }
    if (canManagerSubmit(it)) {
      var needAddr = it.allowSalesPickAddress || !str(it.address);
      html += '<form class="gv-form gv-step" data-gv-form="mgr" onsubmit="return false"><h4>Step 3｜處長派案完畢送出</h4><div class="gv-grid">'
        + '<div class="gv-field"><span class="gv-label">① 實際配合日期 <i>必填</i></span><input type="date" class="gv-input" name="confirmedVisitDate" min="' + esc(it.visitDateStart)
        + '" max="' + esc(it.visitDateEnd) + '" value="' + esc(it.confirmedVisitDate || it.visitDateStart) + '"><div class="gv-hint">需在 ' + esc(range(it.visitDateStart, it.visitDateEnd)) + ' 內</div></div>'
        + '<div class="gv-field"><span class="gv-label">② 實際配合時間 <i>必填</i></span><input type="time" class="gv-input" name="confirmedVisitTime" value="' + esc(it.confirmedVisitTime || it.visitTimeStart) + '">'
        + '<div class="gv-hint">建議時段 ' + esc(range(it.visitTimeStart, it.visitTimeEnd)) + '</div></div>'
        + (needAddr
          ? '<div class="gv-field gv-field--wide"><span class="gv-label">③ 訪查地址' + (str(it.address) ? '' : ' <i>必填</i>') + '</span>'
            + '<input type="text" class="gv-input" name="address" value="' + esc(it.address) + '" placeholder="可查公司系統帶入或手動填寫">' + lookupBlock('mgr')
            + '<input type="hidden" name="matchNo" value="' + esc(it.matchNo) + '"><input type="hidden" name="city" value="' + esc(it.city) + '"><div class="gv-hint" data-gv-matchno></div></div>'
          : '')
        + '<div class="gv-field"><span class="gv-label">⑤ 到場業務 <i>必填</i></span><input type="text" class="gv-input" name="attendSalesName" list="gv-sales-dl" value="' + esc(it.attendSalesName)
        + '" placeholder="從名單挑選或手動輸入"><input type="hidden" name="attendSalesUid" value="' + esc(it.attendSalesUid || '') + '"></div>'
        + '<div class="gv-field gv-field--wide"><span class="gv-label">⑪ 主管回覆</span><textarea class="gv-input" name="supervisorReply" rows="2">' + esc(it.supervisorReply) + '</textarea></div>'
        + '</div>' + salesDatalist()
        + '<div class="gv-actions"><button type="button" class="gv-btn gv-btn--primary" data-gv-act="manager-submit" data-id="' + esc(it.id) + '">派案完畢送出並 LINE 通知行政</button></div></form>';
    }
    if (canNotifyGuild(it) || canClose(it)) {
      html += '<div class="gv-form gv-step"><h4>Step 4／5｜行政通知公會、結案</h4><div class="gv-actions">'
        + (canNotifyGuild(it) ? '<button type="button" class="gv-btn gv-btn--primary" data-gv-act="notify-guild" data-id="' + esc(it.id) + '">已通知公會</button>' : '')
        + (canClose(it) ? '<button type="button" class="gv-btn gv-btn--dark" data-gv-act="close" data-id="' + esc(it.id) + '">結案</button>' : '')
        + '</div></div>';
    }
    html += '</div>';
    el.innerHTML = html;
  }
  function renderLog() {
    var el = $('gv-log');
    if (!el) return;
    if (state.mode !== 'preview') { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="gv-card gv-log"><h3 class="gv-card-title">模擬 LINE 通知紀錄（預覽模式，未實發）</h3>'
      + (state.log.length ? '<ul>' + state.log.map(function (l) {
        return '<li data-gv-log><div class="gv-log-head"><b>' + esc(l.event) + '</b><span>' + esc(fmtTime(l.at)) + '</span>'
          + (l.to && l.to.length ? '<span>收件：' + esc(l.to.join('、')) + '</span>' : '') + '</div><pre>' + esc(l.text) + '</pre></li>';
      }).join('') + '</ul>' : '<div class="gv-muted">尚無紀錄</div>')
      + '</div>';
  }

  /* ---------- 資料 ---------- */
  function applyInit(res) {
    state.actor = res.actor || null;
    state.assocs = Array.isArray(res.assocs) ? res.assocs : [];
    state.managers = Array.isArray(res.managers) ? res.managers : [];
    state.sales = Array.isArray(res.sales) ? res.sales : [];
    state.items = Array.isArray(res.items) ? res.items : [];
    state.log = Array.isArray(res.log) ? res.log : [];
    if (state.selectedId != null && !itemById(state.selectedId)) state.selectedId = null;
  }
  async function load() {
    state.mode = 'loading';
    renderAll();
    var a = auth();
    if (!a || typeof a.rpc !== 'function') {
      state.mode = 'preview';
      applyInit(previewApi.init());
      renderAll();
      return;
    }
    try {
      var res = await dbApi.init();
      if (!res || res.ok === false) {
        if (res && isMissingRpc(res.error)) throw Object.assign(new Error(res.error), { code: 'PGRST202' });
        state.mode = 'error';
        state.error = (res && res.error) || '載入失敗，請稍後再試';
        renderAll();
        return;
      }
      state.mode = 'db';
      applyInit(res);
    } catch (err) {
      if (isMissingRpc(err)) {
        state.mode = 'preview';
        applyInit(previewApi.init());
      } else {
        state.mode = 'error';
        state.error = '載入失敗：' + ((err && err.message) || err);
      }
    }
    renderAll();
  }
  function upsertItem(item) {
    if (!item) return;
    for (var i = 0; i < state.items.length; i++) {
      if (String(state.items[i].id) === String(item.id)) { state.items[i] = item; return; }
    }
    state.items.unshift(item);
  }
  function notifyMsg(n, who) {
    if (!n) return '';
    if (n.preview) return '（預覽模式：已記錄模擬 LINE 通知 ' + who + '，未實發）';
    if (n.testMode || n.test_mode) return '（測試模式：LINE 未實發）';
    if (n.sent) return '，已 LINE 通知' + who;
    if (n.error) return '，但 LINE 通知未送出：' + n.error;
    return '，LINE 通知未送出（' + who + '可能未綁定 LINE）';
  }
  async function runAction(fn, okText, who) {
    if (state.busy) return;
    state.busy = true;
    try {
      var res = await fn();
      if (!res || res.ok === false) {
        setFlash((res && res.error) || '操作失敗', 'err');
        return;
      }
      if (state.mode === 'preview') {
        applyInit(previewApi.init());
      } else if (res.item) {
        upsertItem(res.item);
      } else {
        var again = await dbApi.init();
        if (again && again.ok !== false) applyInit(again);
      }
      if (res.item) state.selectedId = res.item.id;
      renderAll();
      setFlash(okText + notifyMsg(res.notify, who), 'ok');
    } catch (err) {
      setFlash('操作失敗：' + ((err && err.message) || err), 'err');
    } finally {
      state.busy = false;
    }
  }

  /* ---------- 表單 ---------- */
  function fv(form, name) {
    var el = form.elements[name];
    if (!el) return '';
    if (el.type === 'checkbox') return !!el.checked;
    return str(el.value);
  }
  function readCreate(form) {
    var sel = fv(form, 'guildSel');
    var guild = sel === '其他' ? fv(form, 'guildCustom') : sel;
    var salesName = fv(form, 'attendSalesName');
    var salesUid = fv(form, 'attendSalesUid');
    var hit = findByName(state.sales, salesName);
    if (!salesUid && hit) salesUid = hit.uid;
    return {
      visitDateStart: fv(form, 'visitDateStart'), visitDateEnd: fv(form, 'visitDateEnd'),
      visitTimeStart: fv(form, 'visitTimeStart'), visitTimeEnd: fv(form, 'visitTimeEnd'),
      allowSalesPickAddress: fv(form, 'allowSalesPickAddress'),
      address: fv(form, 'address'), matchNo: fv(form, 'matchNo'),
      dispatchNote: fv(form, 'dispatchNote'),
      attendSalesName: salesName, attendSalesUid: salesUid || null,
      assocUid: fv(form, 'assocUid'),
      guildName: guild, city: fv(form, 'city')
    };
  }
  function readMgr(form) {
    var salesName = fv(form, 'attendSalesName');
    var salesUid = fv(form, 'attendSalesUid');
    var hit = findByName(state.sales, salesName);
    if (hit) salesUid = hit.uid;
    else if (salesUid) {
      var cur = findBy(state.sales, salesUid);
      if (!cur || str(cur.name) !== salesName) salesUid = '';
    }
    var p = {
      confirmedVisitDate: fv(form, 'confirmedVisitDate'), confirmedVisitTime: fv(form, 'confirmedVisitTime'),
      attendSalesName: salesName, attendSalesUid: salesUid || null,
      supervisorReply: fv(form, 'supervisorReply')
    };
    if (form.elements.address) {
      p.address = fv(form, 'address');
      p.matchNo = fv(form, 'matchNo');
      p.city = fv(form, 'city') || inferCity(p.address);
    }
    return p;
  }

  function lookupStatus(scope, text, bad) {
    var el = root.querySelector('[data-gv-lookup-status="' + scope + '"]');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-bad', !!bad);
  }
  function formOf(scope) { return root.querySelector('[data-gv-form="' + scope + '"]'); }

  async function doLookup(scope) {
    var form = formOf(scope);
    if (!form) return;
    var q = fv(form, 'address');
    var listEl = root.querySelector('[data-gv-lookup-list="' + scope + '"]');
    if (listEl) listEl.innerHTML = '';
    if (q.length < 4) { lookupStatus(scope, '請先輸入至少 4 個字的地址關鍵字（例：路名＋門牌）', true); return; }
    if (state.mode === 'preview' && !token()) {
      lookupStatus(scope, '預覽模式未登入，無法查詢公司系統，請直接手動填寫。', true);
      return;
    }
    lookupStatus(scope, '查詢公司系統中…');
    try {
      var list = await searchAddresses(q);
      state.lookup[scope].items = list;
      if (!list.length) { lookupStatus(scope, '公司系統查無此地址，請手動填寫。', true); return; }
      if (listEl) {
        listEl.innerHTML = list.slice(0, 20).map(function (addr, i) {
          return '<button type="button" class="gv-pick" data-gv-act="pick-addr" data-scope="' + scope + '" data-i="' + i + '">' + esc(addr) + '</button>';
        }).join('');
      }
      lookupStatus(scope, '找到 ' + list.length + ' 筆，請點選要帶入的地址：');
    } catch (err) {
      lookupStatus(scope, (err && err.message) || '查詢失敗，請手動填寫。', true);
    }
  }
  async function pickAddr(scope, i) {
    var form = formOf(scope);
    var addr = state.lookup[scope].items[i];
    if (!form || !addr) return;
    var listEl = root.querySelector('[data-gv-lookup-list="' + scope + '"]');
    form.elements.address.value = addr;
    var city = inferCity(addr);
    if (city && form.elements.city) form.elements.city.value = city;
    lookupStatus(scope, '帶入媒合編號與到場業務中…');
    try {
      var rec = await lookupAddress(addr);
      if (listEl) listEl.innerHTML = '';
      var notes = [];
      if (rec.address) form.elements.address.value = str(rec.address);
      var c2 = normCity(rec.city) || inferCity(rec.address || addr);
      if (c2 && CITIES.indexOf(c2) >= 0 && form.elements.city) form.elements.city.value = c2;
      var matchNo = str(rec.matchNo || rec.match_no);
      if (form.elements.matchNo) form.elements.matchNo.value = matchNo;
      var mEl = form.querySelector('[data-gv-matchno]');
      if (mEl) mEl.textContent = matchNo ? '媒合編號：' + matchNo : '';
      if (!matchNo) notes.push('公司系統沒有媒合編號');
      var sales = str(rec.salesName || rec.agentName || rec.handlerName || rec.agent);
      if (sales) {
        form.elements.attendSalesName.value = sales;
        var hit = findByName(state.sales, sales);
        form.elements.attendSalesUid.value = hit ? hit.uid : '';
        if (!hit) notes.push('到場業務「' + sales + '」不在帳號名單，已保留姓名，可再手動修改');
      } else {
        notes.push('公司系統沒有登記業務，請從名單挑選或手動輸入到場業務');
      }
      lookupStatus(scope, '已帶入公司系統資料' + (notes.length ? '；' + notes.join('；') : '') + '。', notes.length > 0);
    } catch (err) {
      lookupStatus(scope, '已帶入地址；' + ((err && err.message) || '公司系統明細查詢失敗，請手動填寫到場業務。'), true);
    }
  }

  /* ---------- CSV ---------- */
  var CSV_COLS = [
    ['案號', 'id'], ['狀態', function (it) { return STATUS[it.status] || it.status; }],
    ['訪查日期起', 'visitDateStart'], ['訪查日期迄', 'visitDateEnd'], ['實際配合日期', 'confirmedVisitDate'],
    ['訪查時間起', 'visitTimeStart'], ['訪查時間迄', 'visitTimeEnd'], ['實際配合時間', 'confirmedVisitTime'],
    ['業務自行挑選地址', function (it) { return it.allowSalesPickAddress ? '是' : '否'; }],
    ['訪查地址', 'address'], ['媒合編號', 'matchNo'], ['派案注意事項', 'dispatchNote'],
    ['到場業務', 'attendSalesName'], ['派案行政', 'adminName'], ['接案區協理', 'assocName'],
    ['所屬公會', 'guildName'], ['縣市', 'city'], ['處長營業處', 'managerOffice'], ['處長', 'managerName'],
    ['主管回覆', 'supervisorReply'],
    ['建檔時間', function (it) { return fmtTime(it.createdAt); }],
    ['派處長時間', function (it) { return fmtTime(it.assignedManagerAt); }],
    ['處長回覆時間', function (it) { return fmtTime(it.managerRepliedAt); }],
    ['通知公會時間', function (it) { return fmtTime(it.guildNotifiedAt); }], ['通知公會人員', 'guildNotifiedByName'],
    ['結案時間', function (it) { return fmtTime(it.closedAt); }], ['結案人員', 'closedByName']
  ];
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function buildCsv(items) {
    var lines = [CSV_COLS.map(function (c) { return csvCell(c[0]); }).join(',')];
    (items || []).forEach(function (it) {
      lines.push(CSV_COLS.map(function (c) { return csvCell(typeof c[1] === 'function' ? c[1](it) : it[c[1]]); }).join(','));
    });
    return '﻿' + lines.join('\r\n');
  }
  function exportCsv() {
    var rows = visibleItems();
    if (!rows.length) { setFlash('目前篩選沒有可匯出的案件', 'err'); return; }
    var csv = buildCsv(rows);
    state.lastCsv = csv;
    try {
      var blob = new global.Blob([csv], { type: 'text/csv;charset=utf-8' });
      var url = global.URL && global.URL.createObjectURL ? global.URL.createObjectURL(blob) : 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
      var a = document.createElement('a');
      a.href = url;
      a.download = '公會實地訪查_' + ymd(new Date()) + '.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (global.URL && global.URL.revokeObjectURL && /^blob:/.test(url)) setTimeout(function () { global.URL.revokeObjectURL(url); }, 1000);
    } catch (e) { /* 舊瀏覽器：至少保留 state.lastCsv */ }
    setFlash('已匯出 ' + rows.length + ' 筆 CSV', 'ok');
  }

  /* ---------- 事件 ---------- */
  function onClick(ev) {
    var t = ev.target.closest('[data-gv-act]');
    if (!t || !root.contains(t)) return;
    var act = t.getAttribute('data-gv-act');
    var id = t.getAttribute('data-id');
    if (act === 'filter') { state.filter = t.getAttribute('data-v') || 'all'; renderStats(); renderToolbar(); renderList(); return; }
    if (act === 'toggle-create') { state.showCreate = !state.showCreate; renderToolbar(); renderCreate(); return; }
    if (act === 'select') { state.selectedId = id; renderList(); renderDetail(); return; }
    if (act === 'close-detail') { state.selectedId = null; renderList(); renderDetail(); return; }
    if (act === 'reload') { load(); return; }
    if (act === 'export') { exportCsv(); return; }
    if (act === 'lookup') { doLookup(t.getAttribute('data-scope')); return; }
    if (act === 'pick-addr') { pickAddr(t.getAttribute('data-scope'), Number(t.getAttribute('data-i'))); return; }
    if (act === 'reset-preview') {
      if (global.confirm && !global.confirm('確定清除本機預覽資料並重設範例案件？')) return;
      try { global.localStorage.removeItem(PREVIEW_KEY); } catch (e) { /* ignore */ }
      state.selectedId = null;
      applyInit(previewApi.init());
      renderAll();
      setFlash('已重設預覽資料', 'ok');
      return;
    }
    if (act === 'create-submit') {
      var form = formOf('create');
      var p = readCreate(form);
      var err = validateCreate(p);
      if (err) { setFlash(err, 'err'); return; }
      runAction(function () { return api().create(p); }, '已建檔並派給區協理', '區協理').then(function () {
        if (state.flash && state.flash.kind === 'ok') { state.showCreate = false; renderToolbar(); renderCreate(); }
      });
      return;
    }
    var it = itemById(id);
    if (!it) return;
    if (act === 'assign-submit') {
      var f2 = formOf('assign');
      var mu = fv(f2, 'managerUid');
      if (!mu) { setFlash('請選擇處長', 'err'); return; }
      var reply = fv(f2, 'supervisorReply');
      runAction(function () { return api().assignManager(it.id, mu, reply); }, '已派給處長', '處長');
      return;
    }
    if (act === 'manager-submit') {
      var p3 = readMgr(formOf('mgr'));
      var e3 = validateManager(it, p3);
      if (e3) { setFlash(e3, 'err'); return; }
      runAction(function () { return api().managerSubmit(it.id, p3); }, '已送出處長回覆', '建檔行政');
      return;
    }
    if (act === 'notify-guild') {
      if (global.confirm && !global.confirm('確認已通知「' + it.guildName + '」？將記錄通知時間與操作人。')) return;
      runAction(function () { return api().notifyGuild(it.id); }, '已記錄通知公會');
      return;
    }
    if (act === 'close') {
      if (global.confirm && !global.confirm('確定將案件 #' + it.id + ' 結案？')) return;
      runAction(function () { return api().close(it.id); }, '已結案');
    }
  }
  function onChange(ev) {
    var t = ev.target;
    if (t.matches('[data-gv-filter]')) { state.filter = t.value; renderStats(); renderList(); return; }
    var form = t.closest('[data-gv-form]');
    if (!form) return;
    if (t.name === 'guildSel') {
      var c = form.elements.guildCustom;
      c.disabled = t.value !== '其他';
      if (!c.disabled) c.focus();
    }
    if (t.name === 'allowSalesPickAddress') {
      form.elements.address.placeholder = t.checked ? '可留空，由處長／業務回覆時再填' : '例：臺北市中山區南京東路二段100號5樓';
    }
    if (t.name === 'address' && form.elements.city) {
      var c2 = inferCity(t.value);
      if (c2 && !form.elements.city.value) form.elements.city.value = c2;
    }
    if (t.name === 'attendSalesName') {
      var hit = findByName(state.sales, t.value);
      form.elements.attendSalesUid.value = hit ? hit.uid : '';
    }
  }
  function onInput(ev) {
    if (ev.target.id === 'gv-search') {
      state.q = ev.target.value;
      renderList();
    }
  }

  /* ---------- 返回按鈕 ---------- */
  function bindBack() {
    var btn = document.getElementById('gv-back-btn');
    if (!btn) return;
    var from = '';
    try { from = global.sessionStorage.getItem(BACK_KEY) || ''; } catch (e) { from = ''; }
    var target = from === 'administration' || from === 'biz-supervisor' ? from : 'home';
    btn.textContent = target === 'administration' ? '← 返回行政專區' : (target === 'biz-supervisor' ? '← 返回業務主管專區' : '← 返回首頁');
    btn.setAttribute('data-gv-target', target);
    if (!btn.getAttribute('data-gv-bound')) {
      btn.setAttribute('data-gv-bound', '1');
      btn.addEventListener('click', function () {
        if (typeof global.showPage === 'function') global.showPage(btn.getAttribute('data-gv-target') || 'home');
      });
    }
  }

  function onShow() {
    bindBack();
    if (!mount()) return Promise.resolve();
    setFlash('');
    return load();
  }

  global.GuildVisit = {
    onShow: onShow,
    reload: load,
    buildCsv: buildCsv,
    inferCity: inferCity,
    isProdHost: isProdHost,
    PREVIEW_KEY: PREVIEW_KEY,
    STATUS: STATUS,
    CITIES: CITIES,
    GUILDS: GUILDS,
    _state: state
  };
})(typeof window !== 'undefined' ? window : globalThis);
