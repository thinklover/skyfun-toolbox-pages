/**
 * 客訴處理專區（行政專區、業務主管專區共用）
 * 登錄公會通知、轉送處所主管、追蹤回覆期限、公會退件／結案。
 * 資料：資料庫函式（supabase/pending-complaint-desk-store/）套用後存公司資料庫並可由後台查看／刪除；
 *       還沒套用時只存本機瀏覽器 localStorage。
 * 20261207 guild1：主管回覆可附檔；行政記錄「回覆公會」時間；已結案後公會再退件可重新開啟（歷次退件保留）；
 *   新增「租賃管理部」（部門型單位，通知盧冠云）。資料庫部分見 supabase/pending-complaint-desk-guild-reply/。
 * 20261208 flow1：流程追蹤——填單人、目前節點／在誰手上／停留多久、卡住原因、主管可多次回覆（進度回報／正式回覆），
 *   回覆可「修改」「恢復上一版」（不覆蓋歷史，保留每一版）、主管可撤回正式回覆；案件視窗按鈕依角色與節點只顯示此刻能做的動作。
 *   資料仍整筆存在案件 JSON；資料庫補強見 supabase/pending-complaint-desk-flow/（未套用也能用）。
 * 20261208 flow2：角色依「這一筆案件」判斷（處長、區協理可主管回覆）；狀態名稱一律「待誰做什麼」；停留時間從進入這一關算；
 *   處理歷程改成一條時間軸（預設收合）；轉到下一關通知接手人（complaint_desk_flow_notify，測試模式只發簡為倢，未套用時只記錄未發送）；
 *   逾期顯示超過多久、誰還沒回；退件顯示「被○○退回：原因」；卡住原因分等內部／等外部；新增「轉錯人／改派」。
 *   資料庫部分見 supabase/pending-complaint-desk-flow2/（未套用）。
 * DOM id 一律加 cd- 前綴；localStorage key：skyfun-complaint-desk-v1
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'skyfun-complaint-desk-v1';
  var BACK_KEY = 'cd-back';

  var CITIES = '新北市 臺北市 宜蘭縣 基隆市 桃園市 新竹縣 新竹市 臺中市 南投縣 彰化縣 嘉義市 嘉義縣 臺南市 高雄市'.split(' ');
  /* 營業處名單與處長：共用 js/office-directory.js（北二、北三合併後統一叫北二處；下拉顯示處長名字） */
  var OD = global.OfficeDirectory || {
    list: function () { return '北一處 北二處 北四處 北五處 宜一處 基一處 桃一處 竹一處 中一處 中二處 中三處 中四處 中五處 中六處 彰一處 嘉一處 南一處 南二處 高一處 高二處'.split(' '); },
    canonical: function (v) { return v; },
    label: function (v) { return v; },
    same: function (a, b) { return a === b; }
  };
  var OFFICES = OD.list();
  /* 部門型單位（不是營業處）：可當作客訴轉送／指派的對象，通知的人固定（資料庫 complaint_desk_dept_contacts） */
  var DEPT_CONTACTS = { '租賃管理部': '盧冠云' };
  var DEPTS = Object.keys(DEPT_CONTACTS);
  function officeLabel(v) { return DEPT_CONTACTS[v] ? v + '（' + DEPT_CONTACTS[v] + '）' : OD.label(v); }
  function defaultSupervisor(office) {
    if (!office) return '';
    return DEPT_CONTACTS[office] || office + '負責主管';
  }
  /* 公司系統的縣市有時寫「台」；選單用「臺」 */
  function normCity(v) { return String(v || '').replace(/台/g, '臺').trim(); }
  /* 附件限制（與資料庫 bucket complaint-desk 一致） */
  var FILE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx'];
  var FILE_MAX = 10 * 1024 * 1024;
  var FILE_COUNT = 5;
  /* [公會／主管機關, 適用縣市, 嘉義市適用期數（只有嘉義市需要）] */
  var RULES = [
    ['台北公會', ['宜蘭縣', '基隆市', '臺北市']],
    ['新北公會', ['新北市']],
    ['桃園公會', ['桃園市', '新竹縣', '新竹市']],
    ['台中公會', ['臺中市', '彰化縣', '南投縣']],
    ['臺南公會', ['嘉義市', '嘉義縣', '臺南市'], 5],
    ['高雄公會', ['高雄市']],
    ['嘉義市政府', ['嘉義市'], 4]
  ];
  /* 客訴類型：公司內部客訴不需要縣市／期數／公會；中心／公會客訴才需要 */
  var TYPES = { internal: '公司內部客訴', guild: '中心/公會客訴' };
  /* 20261208 flow2：狀態名稱一律寫成「待誰做什麼」 */
  var STATES = {
    draft: '待行政轉送主管',
    waiting: '待主管回覆',
    returned: '公會退件・待主管補件回覆',
    overdue: '已逾期・待主管回覆',
    replied: '主管已回覆・待行政處理',
    closed: '已結案'
  };
  var GROUPS = [
    ['', '全部案件', '▤'],
    ['waiting', STATES.waiting, '◷'],
    ['overdue', STATES.overdue, '!'],
    ['closed', STATES.closed, '✓']
  ];

  var cases = [];
  var editing = null;
  var selectedId = null;
  var mounted = false;
  var noticeTimer = null;
  var tickTimer = null;
  var replyChecking = false;

  function $(id) { return document.getElementById('cd-' + id); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function uid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'cd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* 臺灣時間（UTC+8），格式 YYYY-MM-DDTHH:mm，可直接字串比較 */
  function taipeiTime(days, clock) {
    var local = new Date(Date.now() + 8 * 3600000 + (days || 0) * 86400000).toISOString().slice(0, 16);
    return clock ? local.slice(0, 11) + clock : local;
  }
  function displayTime(value) {
    return value ? String(value).replace('T', ' ').split('-').join('/') : '—';
  }

  /* 舊資料沒有 type，一律當作中心／公會客訴 */
  function typeOf(item) {
    return item && item.type === 'internal' ? 'internal' : 'guild';
  }

  function authorityOf(item) {
    return typeOf(item) === 'internal' ? '' : authority(item.city, item.phase);
  }

  function authority(city, phase) {
    if (!city) return '';
    if (city === '嘉義市' && !phase) return '請先輸入期數';
    for (var i = 0; i < RULES.length; i++) {
      var rule = RULES[i];
      if (rule[1].indexOf(city) >= 0 && (city !== '嘉義市' || rule[2] === parseInt(phase, 10))) return rule[0];
    }
    return '待確認';
  }

  function stateOf(item, now) {
    now = now || taipeiTime();
    if (item.closed) return 'closed';
    if (item.replied) return 'replied';
    if (item.returned) return item.returned.deadline < now ? 'overdue' : 'returned';
    if (!item.forwarded) return 'draft';
    return item.deadline < now ? 'overdue' : 'waiting';
  }

  /* ---------- 資料存取 ---------- */
  function loadCases() {
    try {
      var raw = global.localStorage.getItem(STORAGE_KEY);
      var saved = raw && JSON.parse(raw);
      if (Array.isArray(saved)) return saved;
    } catch (e) { /* 讀不到就當作沒有資料 */ }
    return [];
  }

  function persist() {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(cases));
      return true;
    } catch (e) {
      notify('已更新本頁，但瀏覽器儲存不可用，重新整理後本次操作會遺失。');
      return false;
    }
  }

  function saveItem(item) {
    var exists = cases.some(function (row) { return row.id === item.id; });
    cases = exists
      ? cases.map(function (row) { return row.id === item.id ? item : row; })
      : [item].concat(cases);
    var ok = persist();
    pushRemote(item);
    return ok;
  }

  /* ---------- 資料庫同步（supabase/pending-complaint-desk-store/） ----------
     函式已套用：案件存公司資料庫，行政與業務主管看到同一份，刪除只能到後台（admin/complaint-desk-dashboard.html）。
     函式還沒套用：維持原本只存這台電腦瀏覽器的做法（localStorage 一直都會留一份當暫存）。 */
  var remote = { on: false, pending: 0, queue: Promise.resolve(), syncing: false, error: '', scope: null };
  var MIGRATED_KEY = 'skyfun-complaint-desk-migrated-v1';

  function isDemoId(id) { return String(id || '').indexOf('cd-demo-') === 0; }

  function authReady() {
    var a = global.skyfunAuth;
    return a && typeof a.rpc === 'function' && typeof a.getToken === 'function' && a.getToken() ? a : null;
  }

  /* 資料庫回傳的可看範圍：全部處所／指定處所／只有自己登錄的 */
  function scopeText() {
    var s = remote.scope;
    if (!s) return '';
    if (s.all) return '你可以看到全部處所的案件，';
    var offs = (s.offices || []).map(function (o) { return OD.canonical(o); });
    return offs.length
      ? '你可以看到「' + offs.join('、') + '」的案件（加上自己登錄的），'
      : '你目前只看得到自己登錄的案件，';
  }

  function updateProtoNote() {
    var el = $('proto');
    if (!el) return;
    el.textContent = remote.on
      ? '案件存在公司資料庫；' + scopeText() + '要刪除案件或調整可看範圍請到後台。'
      : '操作原型：案件資料只存在這台電腦的瀏覽器，不會同步給其他人。' + (remote.error ? '（資料庫尚未啟用）' : '');
  }

  /* _ 開頭的欄位（_createdBy 等）是資料庫列表時附上的，不存回案件 JSON */
  function forServer(item) {
    var out = {};
    Object.keys(item).forEach(function (k) { if (k.charAt(0) !== '_') out[k] = item[k]; });
    return out;
  }

  function pushRemote(item) {
    var auth = authReady();
    if (!remote.on || !auth || isDemoId(item.id)) return;
    remote.pending++;
    remote.queue = remote.queue.then(function () {
      return auth.rpc('complaint_desk_save', { p_token: auth.getToken(), p_case: forServer(item) });
    }).then(function (res) {
      if (res && res.ok === false) {
        if (res.deleted) {
          cases = cases.filter(function (c) { return c.id !== item.id; });
          persist();
          if ($('detailDialog') && $('detailDialog').open && selectedId === item.id) $('detailDialog').close();
          render();
          notify('這個案件已被後台刪除。');
        } else if (res.forbidden) {
          cases = cases.filter(function (c) { return c.id !== item.id; });
          persist();
          if ($('detailDialog') && $('detailDialog').open && selectedId === item.id) $('detailDialog').close();
          render();
          notify('你沒有這個處所案件的編輯權限。');
        } else {
          notify('案件已存在本機，但同步到資料庫失敗：' + (res.error || '未知錯誤'));
        }
      }
    }).catch(function (e) {
      notify('案件已存在本機，但同步到資料庫失敗：' + (e && e.message ? e.message : e));
    }).then(function () { remote.pending--; });
  }

  async function syncFromServer() {
    var auth = authReady();
    if (!auth || remote.syncing || remote.pending > 0) return;
    remote.syncing = true;
    try {
      var res = await auth.rpc('complaint_desk_list', { p_token: auth.getToken() });
      if (remote.pending > 0) return;
      if (!res || res.ok === false || !Array.isArray(res.items)) {
        remote.on = false;
        remote.error = (res && res.error) || '資料庫沒有回應';
        updateProtoNote();
        render();
        return;
      }
      remote.on = true;
      remote.error = '';
      remote.scope = res.scope || null;
      var server = res.items.filter(function (c) { return c && c.id; });
      var failed = [];
      var migrated = false;
      try { migrated = global.localStorage.getItem(MIGRATED_KEY) === '1'; } catch (e) { migrated = false; }
      if (!migrated) {
        /* 這台電腦第一次連上資料庫：把本機原本登錄的真實案件（不含示範）上傳一次 */
        var onServer = {};
        server.forEach(function (c) { onServer[c.id] = 1; });
        var mine = cases.filter(function (c) { return !isDemoId(c.id) && !onServer[c.id]; });
        for (var i = 0; i < mine.length; i++) {
          var r = await auth.rpc('complaint_desk_save', { p_token: auth.getToken(), p_case: forServer(mine[i]) });
          if (r && r.ok) server.push(mine[i]);
          else if (!(r && (r.deleted || r.forbidden))) failed.push(mine[i]);
        }
        if (!failed.length) {
          try { global.localStorage.setItem(MIGRATED_KEY, '1'); } catch (e) { /* 存不了就下次再試 */ }
        }
      }
      cases = server.concat(failed);
      persist();
      updateProtoNote();
      render();
    } catch (e) {
      remote.on = false;
      remote.error = e && e.message ? e.message : String(e);
      updateProtoNote();
    } finally {
      remote.syncing = false;
    }
  }

  function examples() {
    function make(id, match, city, phase, office, agent, address, description, stage) {
      office = OD.canonical(office);
      var created = taipeiTime(-2, '09:30');
      var forwarded = stage === 'draft' ? '' : taipeiTime(-2, '10:00');
      var deadline = forwarded ? taipeiTime(stage === 'waiting' ? 2 : -1, '17:00') : '';
      var replied = (stage === 'closed' || stage === 'replied') ? taipeiTime(-1, '14:20') : '';
      var closed = stage === 'closed' ? taipeiTime(-1, '15:00') : '';
      var supervisor = office + '負責主管';
      var history = [[created, '行政建檔', []]];
      if (forwarded) history.push([forwarded, '行政轉送給 ' + supervisor, []]);
      var response = replied ? '已聯絡雙方並完成費用明細確認。' : '';
      if (replied) history.push([replied, '主管回覆', [['回覆內容', response]]]);
      if (closed) history.push([closed, '行政結案', []]);
      return {
        id: id, type: city ? 'guild' : 'internal', match: match, city: city, phase: phase, office: office, agent: agent,
        address: address, description: description, created: created, forwarded: forwarded,
        deadline: deadline, replied: replied, closed: closed, supervisor: supervisor,
        history: history, response: response, createdBy: '王行政（示範）'
      };
    }
    return [
      make('cd-demo-1', 'DEMO-B50001', '新北市', 5, '北一處', '陳業務（示範）', '新北市板橋區示範路 10 號', '公會通知承租人反映漏水報修後尚未收到修繕排程，請主管確認處理進度。', 'waiting'),
      make('cd-demo-2', 'DEMO-I40001', '嘉義市', 4, '嘉一處', '林業務（示範）', '嘉義市東區示範路 21 號', '收到嘉義市政府通知，承租人詢問點交後的押金退款進度。', 'overdue'),
      make('cd-demo-3', 'DEMO-I50001', '嘉義市', 5, '嘉一處', '黃業務（示範）', '嘉義市西區示範路 18 號', '臺南公會轉知租金收據資訊有誤，請確認更正方式。', 'draft'),
      make('cd-demo-5', 'DEMO-E50001', '桃園市', 5, '北五處', '吳業務（示範）', '桃園市桃園區示範路 26 號', '公會請公司說明管理費差額，處主管已提供初次回覆。', 'replied'),
      make('cd-demo-4', 'DEMO-A50001', '臺北市', 5, '北二處', '張業務（示範）', '臺北市北投區示範路 35 號', '公會轉知租客對費用結算明細有疑問。', 'closed'),
      make('cd-demo-6', 'DEMO-C50001', '', '', '北三處', '李業務（示範）', '新北市三重區示範路 8 號', '公司內部反映：租客回報冷氣故障後，業務超過三天未回覆，請處長了解原因。', 'waiting')
    ];
  }

  /* ---------- 小工具 ---------- */
  function notify(message) {
    var el = $('notice');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { el.hidden = true; }, 4500);
  }

  function optionsHtml(values, placeholder) {
    return '<option value="">' + esc(placeholder) + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
  }
  /** 處所選單：值是處名，文字後面帶處長（例：北二處（涂雅雯）） */
  function officeOptionsHtml(placeholder) {
    function opt(v) { return '<option value="' + esc(v) + '">' + esc(officeLabel(v)) + '</option>'; }
    return '<option value="">' + esc(placeholder) + '</option>' +
      '<optgroup label="營業處">' + OFFICES.map(opt).join('') + '</optgroup>' +
      '<optgroup label="部門／單位">' + DEPTS.map(opt).join('') + '</optgroup>';
  }

  function field(name) { return $('form').elements.namedItem(name); }

  function showFieldError(el, message) {
    el.setCustomValidity(message);
    el.reportValidity();
  }

  /* ---------- 畫面骨架 ---------- */
  function skeleton() {
    return '' +
      '<div class="cd-wrap">' +
      '<section id="cd-casesView" aria-labelledby="cd-pageTitle">' +
        '<div class="cd-heading"><div>' +
          '<div class="cd-title" role="heading" aria-level="2" id="cd-pageTitle">📨 客訴處理專區</div>' +
          '<p>登錄公會通知、轉送處所主管，追蹤回覆期限。到期前 3 小時與到期當下會再提醒該處處長（目前提醒未開啟，不會發 LINE）。</p>' +
          '<p class="cd-proto" id="cd-proto">操作原型：案件資料只存在這台電腦的瀏覽器，不會同步給其他人。</p>' +
        '</div><div class="cd-heading-actions">' +
          '<button type="button" class="cd-btn" id="cd-showRemindPreview">預覽到期提醒（不會發送）</button>' +
          '<button type="button" class="cd-btn" id="cd-showRules">公會對照</button>' +
          '<button type="button" class="cd-btn cd-primary" id="cd-newCase">＋ 新增客訴</button>' +
        '</div></div>' +
        '<div class="cd-stats" id="cd-stats" aria-label="案件狀態篩選"></div>' +
        '<section class="cd-panel" aria-labelledby="cd-tableTitle">' +
          '<div class="cd-panel-title"><h3 id="cd-tableTitle">客訴案件清單</h3><span class="cd-count" id="cd-resultCount" aria-live="polite"></span></div>' +
          '<div class="cd-filters">' +
            '<input class="cd-control" id="cd-search" type="search" aria-label="搜尋案件" placeholder="搜尋媒合編號、地址或業務">' +
            '<label><span class="cd-sr">客訴類型</span><select class="cd-control" id="cd-typeFilter"></select></label>' +
            '<label><span class="cd-sr">縣市</span><select class="cd-control" id="cd-cityFilter"></select></label>' +
            '<label><span class="cd-sr">處所</span><select class="cd-control" id="cd-officeFilter"></select></label>' +
            '<label><span class="cd-sr">公會／主管機關</span><select class="cd-control" id="cd-authorityFilter"></select></label>' +
            '<label><span class="cd-sr">案件狀態</span><select class="cd-control" id="cd-stateFilter"></select></label>' +
            '<button type="button" class="cd-btn" id="cd-clear">清除篩選</button>' +
          '</div>' +
          '<div class="cd-table-wrap"><table><thead><tr>' +
            '<th scope="col">媒合編號／地址</th><th scope="col">客訴類型</th><th scope="col">處所／代管業務</th><th scope="col">縣市／期數／公會</th>' +
            '<th scope="col">目前節點／在誰手上</th><th scope="col">回覆期限</th><th scope="col">狀態</th><th scope="col">操作</th>' +
          '</tr></thead><tbody id="cd-caseRows"></tbody></table></div>' +
        '</section>' +
      '</section>' +
      '<section id="cd-rulesView" hidden aria-labelledby="cd-rulesTitle">' +
        '<div class="cd-heading"><div><div class="cd-title" role="heading" aria-level="2" id="cd-rulesTitle">公會對照</div>' +
          '<p>系統依物件縣市與期數帶出公會或主管機關。</p></div>' +
          '<button type="button" class="cd-btn" id="cd-showCases">← 回客訴案件</button></div>' +
        '<div class="cd-panel cd-table-wrap"><table><thead><tr><th scope="col">公會／主管機關</th><th scope="col">適用縣市與期數</th></tr></thead>' +
        '<tbody id="cd-ruleRows"></tbody></table></div>' +
      '</section>' +

      '<dialog id="cd-formDialog" aria-labelledby="cd-formTitle"><form id="cd-form">' +
        '<div class="cd-dialog-head"><h3 id="cd-formTitle">新增客訴</h3><button type="button" class="cd-btn cd-close" data-cd-close="formDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body"><div class="cd-grid">' +
          '<label class="cd-field cd-full">客訴類型 <select class="cd-control" name="type" required></select>' +
            '<span class="cd-helper">' + (lineNotifyOn() ? '登錄後會 LINE 通知該處所的處長。' : '') + '公司內部客訴不需填縣市、期數與公會。</span></label>' +
          '<label class="cd-field cd-full">地址 <input class="cd-control" name="address" required placeholder="輸入地址後，自動帶入媒合編號、代管業務、縣市、期數、處所">' +
            '<span class="cd-helper" id="cd-addrStatus" aria-live="polite">輸入完整地址（例：桃園市中壢區華美一路181巷16號二樓）會自動帶入下面五個欄位，帶入後仍可手動修改。</span></label>' +
          '<div class="cd-field cd-full cd-addr-pick" id="cd-addrPickWrap" hidden>' +
            '<label class="cd-field">這個地址有多筆案件，請選擇 <select class="cd-control" id="cd-addrPick"></select></label>' +
            '<button type="button" class="cd-btn" id="cd-addrApplyAll">五個欄位全部改用這筆（會蓋掉手動修改）</button></div>' +
          '<label class="cd-field">媒合編號 <input class="cd-control" name="match" placeholder="例：B2M5000001" required></label>' +
          '<label class="cd-field">代管業務 <input class="cd-control" name="agent" required></label>' +
          '<label class="cd-field cd-guild-only">縣市 <select class="cd-control" name="city"></select></label>' +
          '<label class="cd-field cd-guild-only">期數 <input class="cd-control" name="phase" type="text" inputmode="text" maxlength="8" placeholder="例：5、4-1"></label>' +
          '<label class="cd-field">處所／單位（通知處長；租賃管理部通知盧冠云） <select class="cd-control" name="office" required></select></label>' +
          '<label class="cd-field cd-guild-only">隸屬公會／主管機關 <input class="cd-control" name="authorityDisplay" readonly placeholder="依縣市及期數帶入"></label>' +
          '<label class="cd-field cd-full">客訴內容 <textarea class="cd-control" name="description" required placeholder="記錄客訴事由與待確認事項（公會通知的客訴，請寫明公會來函內容）"></textarea></label>' +
        '</div>' +
        '<div class="cd-block"><h4>轉送主管</h4><div class="cd-grid">' +
          '<label class="cd-field cd-full">處所負責主管 <input class="cd-control" name="supervisor" placeholder="先選擇處所"><span class="cd-helper">依所選處所帶出職稱，可輸入實際主管姓名。</span></label>' +
          '<label class="cd-field">轉送日期時間 <input class="cd-control" name="forwarded" type="datetime-local"></label>' +
          '<label class="cd-field">必須回覆時間 <input class="cd-control" name="deadline" type="datetime-local"><span class="cd-helper">時間採臺灣時間。到期前 3 小時、以及到期當下會再提醒該處處長（目前未發送）。</span></label>' +
        '</div></div>' +
        '<p id="cd-formError" class="cd-error" role="alert" hidden></p></div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="formDialog">取消</button>' +
          '<button type="submit" class="cd-btn" value="draft">儲存待轉送</button>' +
          '<button type="submit" class="cd-btn cd-primary" value="forward">儲存並轉送</button></div>' +
      '</form></dialog>' +

      '<dialog id="cd-detailDialog" aria-labelledby="cd-detailTitle">' +
        '<div class="cd-dialog-head"><h3 id="cd-detailTitle">客訴案件明細</h3><button type="button" class="cd-btn cd-close" data-cd-close="detailDialog" aria-label="關閉">×</button></div>' +
        '<div id="cd-detailBody" class="cd-body"></div><div id="cd-detailActions" class="cd-actions"></div>' +
      '</dialog>' +

      '<dialog id="cd-returnDialog" aria-labelledby="cd-returnTitle"><form id="cd-returnForm">' +
        '<div class="cd-dialog-head"><h3 id="cd-returnTitle">公會退件，退回主管補件</h3><button type="button" class="cd-btn cd-close" data-cd-close="returnDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body cd-grid">' +
          '<p class="cd-helper cd-full">送出後案件回到「公會退件・待主管補件回覆」，由下面兩位負責補件回覆，並記在流程紀錄。</p>' +
          '<p class="cd-helper cd-full" id="cd-returnReopenNote" hidden>這個案件已結案。送出後會重新開啟，原結案紀錄與先前每一次退件都會保留在處理歷程。</p>' +
          '<label class="cd-field cd-full">公會退件原因<textarea class="cd-control" name="reason" required></textarea></label>' +
          '<label class="cd-field">處主管<input class="cd-control" name="supervisor" required></label>' +
          '<label class="cd-field">區協理<input class="cd-control" name="director" required></label>' +
          '<label class="cd-field cd-full">補件回覆期限<input class="cd-control" type="datetime-local" name="deadline" required><span class="cd-helper">時間採臺灣時間。儲存時會記錄轉送時間與兩位收件人。新期限同樣會在到期前 3 小時與到期當下再提醒（目前未發送）。</span></label>' +
        '</div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="returnDialog">取消</button>' +
          '<button type="submit" class="cd-btn cd-primary">確認退件，交回處主管補件</button></div>' +
      '</form></dialog>' +

      '<dialog id="cd-guildDialog" aria-labelledby="cd-guildTitle"><form id="cd-guildForm">' +
        '<div class="cd-dialog-head"><h3 id="cd-guildTitle">記錄已回覆公會</h3><button type="button" class="cd-btn cd-close" data-cd-close="guildDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body cd-grid">' +
          '<label class="cd-field cd-full">回覆公會的日期時間<input class="cd-control" type="datetime-local" name="at" required><span class="cd-helper">預設為現在，已經先回覆了可改成實際時間（臺灣時間）。</span></label>' +
          '<label class="cd-field cd-full">備註（選填，例：用電話／公文回覆）<textarea class="cd-control" name="note"></textarea></label>' +
        '</div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="guildDialog">取消</button>' +
          '<button type="submit" class="cd-btn cd-primary">記錄已回覆公會</button></div>' +
      '</form></dialog>' +

      '<dialog id="cd-decisionDialog" aria-labelledby="cd-decisionTitle"><form id="cd-decisionForm">' +
        '<div class="cd-dialog-head"><h3 id="cd-decisionTitle">確認結案</h3><button type="button" class="cd-btn cd-close" data-cd-close="decisionDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body"><p>確定這個案件已處理完畢？結案後清單改成「已結案」，不再提醒處長。</p>' +
          '<p class="cd-helper" id="cd-decisionGuildNote" hidden>⚠️ 這個案件還沒記錄「回覆公會」的時間。建議先按「先不要」，回明細按「記錄已回覆公會」補記。</p>' +
          '<label class="cd-field">結案備註（選填）<textarea class="cd-control" name="note"></textarea></label></div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="decisionDialog">先不要</button>' +
          '<button type="submit" class="cd-btn cd-primary" value="yes">確認結案</button></div>' +
      '</form></dialog>' +

      '<dialog id="cd-reassignDialog" aria-labelledby="cd-reassignTitle"><form id="cd-reassignForm">' +
        '<div class="cd-dialog-head"><h3 id="cd-reassignTitle">轉錯人／改派</h3><button type="button" class="cd-btn cd-close" data-cd-close="reassignDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body cd-grid"><p class="cd-helper cd-full" id="cd-reassignCurrent"></p>' +
          '<label class="cd-field cd-full">改派給（負責人姓名）<input class="cd-control" name="supervisor" required></label>' +
          '<label class="cd-field cd-full">改派原因（必填）<textarea class="cd-control" name="reason" required></textarea></label>' +
          '<p class="cd-helper cd-full">送出後「目前在誰手上」改成新的負責人，原本的負責紀錄保留在時間軸，並通知新接手的人（測試模式只發給簡為倢）。</p></div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="reassignDialog">取消</button>' +
          '<button type="submit" class="cd-btn cd-primary">確認改派</button></div>' +
      '</form></dialog>' +

      '<dialog id="cd-textDialog" aria-labelledby="cd-textTitle"><form id="cd-textForm">' +
        '<div class="cd-dialog-head"><h3 id="cd-textTitle"></h3><button type="button" class="cd-btn cd-close" data-cd-close="textDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body"><p class="cd-helper" id="cd-textHelp"></p><fieldset class="cd-field" id="cd-blockerTypeWrap" hidden><legend>在等誰</legend><label><input type="radio" name="blockerType" value="internal" checked> 等內部人員（主管、行政、業務…）</label><label><input type="radio" name="blockerType" value="external"> 等外部（房東、房客、公會、廠商…）</label></fieldset><label class="cd-field"><span id="cd-textLabel"></span><textarea class="cd-control" name="text" rows="5" required></textarea></label></div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="textDialog">取消</button>' +
          '<button type="submit" class="cd-btn cd-primary" id="cd-textSubmit">儲存</button></div>' +
      '</form></dialog>' +

      '<dialog id="cd-remindDialog" aria-labelledby="cd-remindTitle">' +
        '<div class="cd-dialog-head"><h3 id="cd-remindTitle">預覽到期提醒</h3><button type="button" class="cd-btn cd-close" data-cd-close="remindDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body">' +
          '<p class="cd-helper">只試算哪些案件會在這個時間點被提醒，不會發送 LINE。已回覆或已結案的不會列入。</p>' +
          '<label class="cd-field">模擬時間（臺灣時間）<input class="cd-control" id="cd-remindAt" type="datetime-local"></label>' +
          '<p class="cd-helper" id="cd-remindSource"></p>' +
          '<div id="cd-remindResult"></div>' +
        '</div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="remindDialog">關閉</button>' +
          '<button type="button" class="cd-btn cd-primary" id="cd-remindRun">重新試算</button></div>' +
      '</dialog>' +
      '<div class="cd-notice" role="status" id="cd-notice" hidden></div>' +
      '</div>';
  }

  /* ---------- 列表 ---------- */
  function render() {
    if (!mounted) return;
    var now = taipeiTime();
    var entries = cases.map(function (item) {
      return { item: item, status: stateOf(item, now), source: authorityOf(item) };
    });
    var statusFilter = $('stateFilter').value;
    $('stats').innerHTML = GROUPS.map(function (g) {
      var count = g[0] ? entries.filter(function (e) { return e.status === g[0]; }).length : entries.length;
      return '<button type="button" class="cd-stat" data-cd-status="' + g[0] + '" aria-pressed="' + (statusFilter === g[0]) + '">' +
        '<span class="cd-stat-icon" aria-hidden="true">' + g[2] + '</span>' +
        '<span><b>' + count + '</b><small>' + g[1] + '</small></span></button>';
    }).join('');

    var keyword = $('search').value.trim().toLowerCase();
    var typeFilter = $('typeFilter').value;
    var city = $('cityFilter').value;
    var office = $('officeFilter').value;
    var sourceFilter = $('authorityFilter').value;
    var filtered = entries.filter(function (e) {
      var item = e.item;
      return (!statusFilter || e.status === statusFilter) &&
        (!typeFilter || typeOf(item) === typeFilter) &&
        (!city || item.city === city) && (!office || OD.same(item.office, office)) &&
        (!sourceFilter || e.source === sourceFilter) &&
        (!keyword || [item.match, item.address, item.agent, fillerOf(item), item.supervisor].some(function (v) {
          return String(v || '').toLowerCase().indexOf(keyword) >= 0;
        }));
    });
    $('resultCount').textContent = filtered.length + ' 件案件';

    var rows = filtered.map(function (e) {
      var item = e.item;
      var label = e.status === 'overdue' && item.returned ? '已逾期・待主管補件回覆' : (e.status === 'replied' && typeOf(item) === 'internal' ? '主管已回覆・待行政確認結案' : (e.status === 'replied' && item.guildReplied ? '已回覆公會・待行政確認結案' : (e.status === 'replied' ? '主管已回覆・待行政回覆公會' : STATES[e.status])));
      var isInternal = typeOf(item) === 'internal';
      var lineNote = item.lineNotice
        ? '<small class="cd-line ' + (item.lineNotice.ok ? 'cd-line-ok' : 'cd-line-miss') + '">' +
          (item.lineNotice.ok ? 'LINE 已通知處長' : 'LINE 未通知到') + '</small>'
        : '';
      var guildNote = typeOf(item) !== 'internal' && item.guildReplied
        ? '<small class="cd-line cd-line-ok">已回覆公會 ' + displayTime(item.guildReplied) + '</small>' : '';
      var fileNote = Array.isArray(item.attachments) && item.attachments.length
        ? '<small class="cd-line">📎 附件 ' + item.attachments.length + '</small>' : '';
      var fl = flowOf(item, now);
      var stuck = item.blocker && item.blocker.text && e.status !== 'closed' ? blockerTypeLabel(item.blocker) + item.blocker.text : (fl.returnedBy && ['returned', 'overdue'].indexOf(e.status) >= 0 ? fl.returnedBy : (fl.auto[0] || ''));
      var filler = fillerOf(item);
      var replyCount = repliesOf(item).length;
      var reopenNote = (item.closedLog || []).length ? '<small class="cd-line cd-line-miss">公會再退件（第 ' + (item.returns || []).length + ' 次）</small>' : '';
      return '<tr>' +
        '<td><strong>' + esc(item.match) + '</strong><small>' + esc(item.address) + '</small>' +
          '<small>填單：' + esc(filler || '未記錄') + '</small></td>' +
        '<td class="cd-nowrap"><span class="cd-type cd-type-' + typeOf(item) + '">' + TYPES[typeOf(item)] + '</span></td>' +
        '<td class="cd-nowrap">' + esc(OD.canonical(item.office)) + '<small>' + esc(item.agent) + '</small></td>' +
        '<td class="cd-nowrap">' + (isInternal ? '—' : esc(item.city) + '・' + esc(item.phase) + ' 期<small>' + esc(e.source) + '</small>') + '</td>' +
        '<td class="cd-flowcell"><b>' + esc(fl.node) + '</b>' +
          (fl.owner && fl.owner !== '—' ? '<small>在 ' + esc(fl.owner) + ' 手上' + (fl.since ? '・' + stayText(fl.since, now) : '') + '</small>' : '') +
          (replyCount ? '<small>主管回覆 ' + replyCount + ' 則</small>' : '') +
          (stuck ? '<small class="cd-line cd-line-miss cd-stuck-clamp" title="' + esc(stuck) + '">⚠️ ' + esc(stuck) + '</small>' : '') + '</td>' +
        '<td class="cd-nowrap">' + displayTime(item.returned ? item.returned.deadline : item.deadline) + '</td>' +
        '<td><span class="cd-badge cd-' + e.status + '">' + label + '</span>' + lineNote + guildNote + fileNote + reopenNote + '</td>' +
        '<td><button type="button" class="cd-link" data-cd-id="' + esc(item.id) + '">查看</button></td>' +
        '</tr>';
    }).join('');

    var empty = '<tr><td class="cd-empty" colspan="8">' +
      (cases.length ? '沒有符合條件的案件' :
        '目前沒有客訴案件。可按「＋ 新增客訴」登錄' +
        (remote.on ? '。' : '，或 <button type="button" class="cd-link" id="cd-loadDemo">載入示範案件</button> 先試跑流程。')) +
      '</td></tr>';
    $('caseRows').innerHTML = rows || empty;
  }

  function showView(rulesVisible) {
    $('casesView').hidden = rulesVisible;
    $('rulesView').hidden = !rulesVisible;
  }

  /* ---------- 新增／編輯 ---------- */
  function updateAuthority() {
    field('authorityDisplay').value = authority(field('city').value, field('phase').value);
  }

  /* 公司內部客訴：隱藏縣市／期數／公會，且不必填；中心／公會客訴：三者都要填 */
  function applyTypeUi() {
    var internal = field('type').value === 'internal';
    Array.prototype.forEach.call($('form').querySelectorAll('.cd-guild-only'), function (label) {
      label.hidden = internal;
    });
    field('city').required = !internal;
    field('phase').required = !internal;
    if (internal) {
      field('city').value = '';
      field('phase').value = '';
    }
    updateAuthority();
  }

  function openForm(item) {
    editing = item || null;
    $('form').reset();
    $('formError').hidden = true;
    $('formTitle').textContent = item ? '編輯待轉送客訴' : '新增客訴';
    ['match', 'city', 'phase', 'office', 'agent', 'address', 'description', 'supervisor', 'deadline'].forEach(function (name) {
      field(name).value = (item && item[name]) || '';
    });
    field('office').value = item ? OD.canonical(item.office) : '';
    field('type').value = item ? typeOf(item) : '';
    field('forwarded').value = taipeiTime();
    applyTypeUi();
    resetAddrLookup(item);
    $('formDialog').showModal();
    field('type').focus();
  }

  function submitCase(event) {
    event.preventDefault();
    $('formError').hidden = true;
    var forward = event.submitter && event.submitter.value === 'forward';
    function read(name) { return field(name).value.trim(); }
    var type = field('type').value === 'internal' ? 'internal' : (field('type').value === 'guild' ? 'guild' : '');
    var wasEditing = !!editing;
    var item = {
      id: editing ? editing.id : uid(),
      type: type,
      history: editing ? editing.history.slice() : [],
      created: editing ? editing.created : taipeiTime(),
      supervisor: read('supervisor'),
      forwarded: forward ? read('forwarded') : '',
      deadline: read('deadline'),
      phase: type === 'guild' ? (/^\d+$/.test(read('phase')) ? Number(read('phase')) : read('phase').replace(/期$/, '')) : '',
      lineNotice: editing ? editing.lineNotice : undefined,
      createdBy: editing ? fillerOf(editing) : actorName()
    };
    if (editing) ['blocker', 'blockers', 'replies'].forEach(function (k) { if (editing[k] !== undefined) item[k] = editing[k]; });
    ['match', 'office', 'agent', 'address', 'description'].forEach(function (name) { item[name] = read(name); });
    item.office = OD.canonical(item.office);
    item.city = type === 'guild' ? read('city') : '';
    var error = '';
    if (!type) {
      error = '請選擇客訴類型。';
    } else if (!item.match || !item.agent || !item.address || !item.description || !item.office) {
      error = '請完整填寫媒合編號、代管業務、處所、地址及客訴內容。';
    } else if (type === 'guild' && (!item.city || !item.phase)) {
      error = '中心／公會客訴請填寫縣市與期數。';
    } else if (forward && (!item.supervisor || !item.forwarded || !item.deadline)) {
      error = '轉送前請填寫處所負責主管、轉送日期時間及必須回覆時間。';
    } else if (forward && item.deadline <= item.forwarded) {
      error = '必須回覆時間須晚於轉送日期時間。';
    }
    if (error) {
      $('formError').textContent = error;
      $('formError').hidden = false;
      return;
    }
    item.history.push([taipeiTime(), editing ? '行政更新待轉送案件' : '行政建檔', withActor([])]);
    if (forward) {
      item.history.push([item.forwarded, '行政轉送給 ' + item.supervisor + '（待主管回覆）', withActor([['轉給', item.supervisor], ['首次回覆期限', displayTime(item.deadline)]])]);
    }
    var ok = saveItem(item);
    $('formDialog').close();
    render();
    /* 新增客訴一律通知處長；編輯待轉送案件時，只有按「儲存並轉送」才再通知一次 */
    var needNotify = lineNotifyOn() && (!wasEditing || forward);
    if (needNotify) {
      if (ok) notify((forward ? '已記錄轉送及回覆期限' : '已儲存待轉送案件') + '，正在 LINE 通知處長…');
      runNotify(item.id, wasEditing ? 'forward' : (forward ? 'new-forward' : 'new'));
    } else if (ok) {
      notify(forward ? '已記錄轉送及回覆期限' : '已儲存待轉送案件');
    }
    /* 轉送給主管但原本的 LINE 通知沒開：用接手通知（測試模式）補記 */
    if (forward && !needNotify) notifyHandoff(item.id, 'forward', item.supervisor);
  }

  /* ---------- 地址帶入：媒合編號、代管業務、縣市、期數、處所 ---------- */
  /* 資料來源：管報 Worker 的合約清單（公司系統 Contrat/SearchContracts 的快取，每日 08:00 起更新）。
     1) 優先呼叫 /api/mgr-report/address-lookup（任何已登入者可用，含行政；Worker 核准部署後生效）。
     2) 查不到端點時（404，備援），退回下載 /api/mgr-report/contracts 在本機比對（只有儲備處經理以上、處長有權限）。
     帶入的欄位都可以手動修改；使用者改過的欄位不會再被覆蓋。 */
  var LOOKUP_FIELDS = ['match', 'agent', 'city', 'phase', 'office'];
  var lookupState = { touched: {}, auto: {}, items: [], timer: null, seq: 0, lastQuery: '', rows: null, applying: false };
  var AM = global.ComplaintAddressMatch;

  function mgrBase() { return String(global.MGR_REPORT_API || 'https://skyfun-mgr-report.dahwork123.workers.dev').replace(/\/$/, ''); }
  function authToken() {
    try { return (global.skyfunAuth && global.skyfunAuth.getToken && global.skyfunAuth.getToken()) || ''; } catch (e) { return ''; }
  }
  function setAddrStatus(text, bad) {
    var el = $('addrStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = bad ? '#b45309' : '';
  }

  async function lookupByAddress(query) {
    var token = authToken();
    if (!token) throw new Error('請先登入工具箱再查詢地址，或直接手動填寫。');
    var headers = { 'X-Skyfun-Session': token };
    var res = await fetch(mgrBase() + '/api/mgr-report/address-lookup?q=' + encodeURIComponent(query), { headers: headers, cache: 'no-store' });
    if (res.ok) {
      var data = await res.json();
      if (data && data.ok === false) throw new Error(data.error || '查詢失敗');
      return data.items || [];
    }
    if (res.status === 401) throw new Error('登入已失效，請重新登入後再試，或直接手動填寫。');
    if (res.status !== 404) throw new Error('查詢失敗（HTTP ' + res.status + '），請手動填寫。');
    /* 後端查詢端點尚未部署：退回本機比對 */
    if (!lookupState.rows) {
      var all = await fetch(mgrBase() + '/api/mgr-report/contracts', { headers: headers, cache: 'no-store' });
      if (all.status === 403) throw new Error('地址自動帶入尚未開放給你的帳號（後端待部署），請先手動填寫。');
      if (!all.ok) throw new Error('查詢失敗（HTTP ' + all.status + '），請手動填寫。');
      var pack = await all.json();
      lookupState.rows = (pack && pack.rows) || [];
    }
    var local = AM.search(lookupState.rows, query, { limit: 30 });
    if (local.ok === false) throw new Error(local.error || '查詢失敗');
    return local.items;
  }

  function pickLabel(it) {
    return [it.matchNo, it.contractType, it.status, it.leaseStart ? it.leaseStart + '～' + it.leaseEnd : '', it.address,
      it.agent ? '業務 ' + it.agent : '', it.office ? it.office : ''].filter(Boolean).join('｜');
  }

  /* 把一筆資料填進欄位；force=true 蓋掉全部，否則只填「使用者沒改過」的欄位。回傳說明文字 */
  function applyItem(it, force) {
    var notes = [];
    var internal = field('type').value === 'internal';
    lookupState.applying = true;
    function put(name, value) {
      var el = field(name);
      if (!force && lookupState.touched[name]) return;
      /* 新資料沒有這個值：只清掉「先前由地址帶入」的舊值，不動使用者自己填的 */
      if (!value) { if (force || lookupState.auto[name]) { el.value = ''; lookupState.auto[name] = false; } return; }
      el.value = value;
      lookupState.auto[name] = true;
      if (force) lookupState.touched[name] = false;
    }
    put('match', it.matchNo);
    if (!it.matchNo) notes.push('公司系統沒有媒合編號，請手動填寫');
    put('agent', it.agent);
    if (!it.agent) notes.push('公司系統沒有登記負責業務（登記為「' + (it.agentRaw || '公司') + '」），請手動填代管業務');
    if (!internal) {
      var cityName = normCity(it.city);
      if (cityName && CITIES.indexOf(cityName) < 0) {
        notes.push('公司系統的縣市是「' + cityName + '」，不在縣市選單，請手動選擇');
        cityName = '';
      }
      put('city', cityName);
      put('phase', it.phase);
      if (!cityName && !it.city) notes.push('公司系統沒有縣市資料，請手動選縣市');
      if (!it.phase) notes.push('公司系統沒有期數資料，請手動填期數');
    }
    var office = OD.canonical(it.office);
    if (office && OFFICES.indexOf(office) >= 0) {
      put('office', office);
      if (!lookupState.touched.supervisor && !field('supervisor').value) field('supervisor').value = defaultSupervisor(office);
    } else {
      put('office', '');
      notes.push('公司系統登記的處所是「' + (it.officeRaw || '空白') + '」，不在營業處名單，請手動選處所');
    }
    lookupState.applying = false;
    updateAuthority();
    return notes;
  }

  function showPick(items) {
    var wrap = $('addrPickWrap');
    lookupState.items = items;
    if (items.length <= 1) { wrap.hidden = true; return; }
    $('addrPick').innerHTML = items.map(function (it, i) {
      return '<option value="' + i + '">' + esc(pickLabel(it)) + '</option>';
    }).join('');
    wrap.hidden = false;
  }

  async function runAddrLookup() {
    var el = field('address');
    var q = el.value.trim();
    if (q.length < 6 || q === lookupState.lastQuery) return;
    lookupState.lastQuery = q;
    var seq = ++lookupState.seq;
    setAddrStatus('查詢地址中…');
    try {
      var items = await lookupByAddress(q);
      if (seq !== lookupState.seq) return;
      if (!items.length) {
        showPick([]);
        setAddrStatus('公司系統查無這個地址（請確認縣市區、路名、門牌），請手動填寫下面欄位。', true);
        return;
      }
      showPick(items);
      var notes = applyItem(items[0], false);
      var best = items[0];
      var msg = '已依地址帶入' + (items.length > 1 ? '（共 ' + items.length + ' 筆，預設選最適合的一筆，可用下拉選單換）' : '') +
        '：' + best.matchNo + '・' + best.contractType + '・' + best.status + '。帶入的欄位仍可手動修改。';
      if (best.score < 100) msg += '（地址或樓層與輸入不完全相同：' + best.address + '）';
      if (notes.length) msg += ' 注意：' + notes.join('；') + '。';
      setAddrStatus(msg, notes.length > 0 || best.score < 100);
    } catch (e) {
      if (seq !== lookupState.seq) return;
      lookupState.lastQuery = '';
      showPick([]);
      setAddrStatus((e && e.message) || '地址查詢失敗，請手動填寫。', true);
    }
  }

  function resetAddrLookup(item) {
    lookupState.touched = {};
    lookupState.auto = {};
    lookupState.items = [];
    lookupState.lastQuery = '';
    lookupState.seq++;
    /* 編輯舊案件：已經有的值一律視為手動輸入，不會被地址查詢覆蓋 */
    LOOKUP_FIELDS.concat(['supervisor']).forEach(function (name) {
      if (item && item[name]) lookupState.touched[name] = true;
    });
    if (item && item.address) lookupState.lastQuery = String(item.address).trim();
    if ($('addrPickWrap')) $('addrPickWrap').hidden = true;
    setAddrStatus('輸入完整地址（例：桃園市中壢區華美一路181巷16號二樓）會自動帶入下面五個欄位，帶入後仍可手動修改。');
  }

  function bindAddrLookup() {
    var form = $('form');
    LOOKUP_FIELDS.concat(['supervisor']).forEach(function (name) {
      var ev = field(name).tagName === 'SELECT' ? 'change' : 'input';
      field(name).addEventListener(ev, function () {
        if (!lookupState.applying) lookupState.touched[name] = !!field(name).value;
      });
    });
    field('address').addEventListener('input', function () {
      clearTimeout(lookupState.timer);
      lookupState.timer = setTimeout(runAddrLookup, 700);
    });
    field('address').addEventListener('change', runAddrLookup);
    field('type').addEventListener('change', function () {
      /* 先填地址、後選「中心／公會客訴」：補帶縣市與期數 */
      var it = lookupState.items[Number($('addrPick').value) || 0];
      if (it && field('type').value === 'guild') applyItem(it, false);
    });
    $('addrPick').addEventListener('change', function () {
      var it = lookupState.items[Number($('addrPick').value)];
      if (!it) return;
      var notes = applyItem(it, false);
      setAddrStatus('已改用 ' + it.matchNo + '（只更新你沒有手動改過的欄位）。' + (notes.length ? ' 注意：' + notes.join('；') + '。' : ''), notes.length > 0);
    });
    $('addrApplyAll').addEventListener('click', function () {
      var it = lookupState.items[Number($('addrPick').value)];
      if (!it) return;
      var notes = applyItem(it, true);
      setAddrStatus('已用 ' + it.matchNo + ' 重新帶入五個欄位。' + (notes.length ? ' 注意：' + notes.join('；') + '。' : ''), notes.length > 0);
    });
  }

  /* ---------- 到期提醒預覽（不發 LINE） ---------- */
  function parseDeadlineAt(value) {
    var v = String(value || '').trim().replace(' ', 'T');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
    if (v.length === 16) v += ':00';
    var d = new Date(v.slice(0, 19) + '+08:00');
    return isNaN(d.getTime()) ? null : d;
  }
  function effectiveDeadline(item) {
    if (item && item.returned && item.returned.deadline) return parseDeadlineAt(item.returned.deadline);
    return item ? parseDeadlineAt(item.deadline) : null;
  }
  function remindKindAt(item, now) {
    if (!item || item.closed || item.replied || !item.forwarded || isDemoId(item.id)) return '';
    var due = effectiveDeadline(item);
    if (!due) return '';
    var t = now.getTime();
    var d = due.getTime();
    if (t >= d && t < d + 24 * 3600000) return 'overdue';
    if (t >= d - 3 * 3600000 && t < d) return 'pre3h';
    return '';
  }
  function formatTaipeiInput(date) {
    return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 16);
  }
  function localRemindPreview(atValue) {
    var now = parseDeadlineAt(atValue) || parseDeadlineAt(taipeiTime()) || new Date();
    var list = [];
    cases.forEach(function (item) {
      var kind = remindKindAt(item, now);
      if (!kind) return;
      var due = effectiveDeadline(item);
      list.push({
        id: item.id,
        kind: kind,
        deadline: due ? formatTaipeiInput(due) : (item.returned && item.returned.deadline) || item.deadline || '',
        office: OD.canonical(item.office || ''),
        match: item.match || '',
        supervisor: item.supervisor || '',
        status: 'skipped',
        wouldSend: true,
        error: '本機試算（尚未經資料庫確認處長帳號）'
      });
    });
    return {
      ok: true,
      source: 'local',
      dry: true,
      lineEnabled: false,
      at: formatTaipeiInput(now),
      count: list.length,
      list: list
    };
  }
  function renderRemindPreview(data, sourceNote) {
    var el = $('remindResult');
    var src = $('remindSource');
    if (src) src.textContent = sourceNote || '';
    if (!el) return;
    if (!data || data.ok === false) {
      el.innerHTML = '<p class="cd-error">' + esc((data && data.error) || '試算失敗') + '</p>';
      return;
    }
    var rows = data.list || [];
    if (!rows.length) {
      el.innerHTML = '<p>這個時間點沒有需要提醒的案件。</p>';
      return;
    }
    el.innerHTML = '<table><thead><tr><th>提醒</th><th>媒合編號</th><th>處所</th><th>回覆期限</th><th>說明</th></tr></thead><tbody>' +
      rows.map(function (row) {
        var label = row.kind === 'pre3h' ? '到期前 3 小時' : '到期當下（逾期）';
        var note = row.wouldSend ? '將會提醒（目前不會真的發送）' : esc(row.error || row.status || '');
        if (row.candidates && row.candidates.length) note += '　收件：' + esc(row.candidates.join('、'));
        else if (row.managers && row.managers.length) note += '　收件：' + esc(row.managers.join('、'));
        return '<tr><td>' + label + '</td><td>' + esc(row.match || '—') + '</td><td>' + esc(row.office || '—') +
          '</td><td class="cd-nowrap">' + esc(displayTime(row.deadline)) + '</td><td>' + note + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  async function runRemindPreview() {
    var at = $('remindAt') ? $('remindAt').value : taipeiTime();
    var local = localRemindPreview(at);
    var auth = authReady();
    if (!auth) {
      renderRemindPreview(local, '來源：本機已載入的案件（尚未登入，無法改走資料庫試算）。不會發送 LINE。');
      return;
    }
    try {
      var res = await auth.rpc('complaint_desk_remind_preview', { p_token: auth.getToken(), p_at: at || '' });
      if (res && res.ok && Array.isArray(res.list)) {
        renderRemindPreview(res, '來源：資料庫 dry-run（與排程同一套規則）。開關目前' +
          (res.lineEnabled ? '為開啟，但這次預覽仍不會發送。' : '關閉，不會發送 LINE。'));
        return;
      }
      if (res && res.ok === false && res.error && !/complaint_desk_remind_preview|could not find|PGRST202|schema cache/i.test(res.error)) {
        renderRemindPreview(res, '');
        return;
      }
    } catch (e) {
      var msg = String((e && e.message) || e || '');
      if (!/complaint_desk_remind_preview|could not find|PGRST202|schema cache/i.test(msg)) {
        renderRemindPreview(local, '資料庫試算失敗，改用本機案件。原因：' + msg);
        return;
      }
    }
    renderRemindPreview(local, '來源：本機已載入的案件（資料庫提醒函式尚未套用）。規則相同，不會發送 LINE。');
  }
  function openRemindPreview() {
    if ($('remindAt') && !$('remindAt').value) $('remindAt').value = taipeiTime();
    $('remindDialog').showModal();
    runRemindPreview();
  }

  /* ---------- LINE 通知該營業處處長 ---------- */
  /* 開關：20261207 處長指示先關閉客訴 LINE 通知；20261208 12:20 處長指示「客訴專區的LINE通知要開啟」，改回 true。
     也可以在頁面載入前設 window.SKYFUN_COMPLAINT_LINE_NOTIFY = true。到期提醒（期限前 3 小時／逾期）是另一個開關，在資料庫 complaint_desk_remind_line。 */
  var LINE_NOTIFY_ENABLED = true;
  function lineNotifyOn() { return LINE_NOTIFY_ENABLED || global.SKYFUN_COMPLAINT_LINE_NOTIFY === true; }
  /* 後端函式 complaint_desk_notify（supabase/pending-complaint-desk-line/）依處所找「營業處經理」並推播 LINE。
     函式還沒套用、或處長沒綁 LINE 時，案件仍會留存，並在案件上記錄「LINE 未通知到」可重送。 */
  async function sendLineToManager(item, kind) {
    if (!lineNotifyOn()) return { ok: false, text: 'LINE 通知目前已關閉' };
    var auth = global.skyfunAuth;
    if (!auth || typeof auth.rpc !== 'function') return { ok: false, text: '尚未登入，無法送出 LINE 通知' };
    var token = typeof auth.getToken === 'function' ? auth.getToken() : '';
    var payload = {
      kind: kind,
      type: typeOf(item),
      match: item.match,
      office: item.office,
      agent: item.agent,
      city: item.city || '',
      phase: item.phase || '',
      authority: authorityOf(item),
      address: item.address,
      description: item.description,
      supervisor: item.supervisor || '',
      forwarded: item.forwarded || '',
      deadline: item.deadline || ''
    };
    try {
      var res = await auth.rpc('complaint_desk_notify', { p_token: token, p_data: payload });
      if (!res || res.ok === false) return { ok: false, text: (res && res.error) || 'LINE 通知失敗' };
      if (res.recipients > 0) {
        var names = (res.managers || []).join('、');
        var miss = (res.notBound || []).length ? '（' + res.notBound.join('、') + ' 尚未綁定 LINE）' : '';
        return { ok: true, text: '已 LINE 通知處長 ' + names + miss };
      }
      return { ok: false, text: res.error || '沒有可通知的處長' };
    } catch (e) {
      var msg = String((e && e.message) || e || '');
      if (/complaint_desk_notify|could not find|PGRST202|schema cache/i.test(msg)) {
        return { ok: false, text: 'LINE 通知功能尚未啟用（資料庫函式還沒套用）' };
      }
      return { ok: false, text: 'LINE 通知失敗：' + msg };
    }
  }

  async function runNotify(id, kind) {
    var item = cases.filter(function (c) { return c.id === id; })[0];
    if (!item) return;
    var result = await sendLineToManager(item, kind);
    item = cases.filter(function (c) { return c.id === id; })[0] || item;
    var time = taipeiTime();
    var updated = Object.assign({}, item, {
      lineNotice: { time: time, ok: result.ok, text: result.text },
      history: caseHistory(item).concat([[time, result.ok ? 'LINE 已通知處長' : 'LINE 未通知到處長', withActor([['結果', result.text]])]])
    });
    saveItem(updated);
    render();
    if (selectedId === id && $('detailDialog').open) openDetails(updated);
    notify(result.ok ? '✅ ' + result.text : '⚠️ ' + result.text + '。可在案件明細按「再發一次 LINE 催處長」。');
  }

  /* ---------- 回覆公會、附件、重新開啟 ---------- */
  function actorName() {
    try {
      var u = global.skyfunAuth && typeof global.skyfunAuth.getUser === 'function' ? global.skyfunAuth.getUser() : null;
      return String((u && (u.name || u.username)) || '').slice(0, 40);
    } catch (e) { return ''; }
  }
  /* 部門為客服部（toolbox-auth.js 有 isCustomerServiceDept 就用它，舊版快取則看 getUser().team）
   * T-256：有 isCustomerServiceToolUser 時改用它——客服部或客服專區個人放行（陳品蓁），客訴處理比照客服部 */
  function isCsDept() {
    var a = global.skyfunAuth;
    if (!a) return false;
    if (typeof a.isCustomerServiceToolUser === 'function') return !!a.isCustomerServiceToolUser();
    if (typeof a.isCustomerServiceDept === 'function') return !!a.isCustomerServiceDept();
    try {
      var u = typeof a.getUser === 'function' ? a.getUser() : null;
      return String((u && u.team) || '').trim() === '客服部';
    } catch (e) { return false; }
  }
  /* 「回覆公會」只給行政專區的人與客服部按（沒有權限判斷函式的本機示範不限制） */
  function canGuildReply() {
    var a = global.skyfunAuth;
    return !(a && typeof a.canEnterAdminZone === 'function') || !!a.canEnterAdminZone() || isCsDept();
  }
  function fileExtOf(name, type) {
    var m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    if (m && FILE_EXT.indexOf(m[1]) >= 0) return m[1];
    if (/pdf/.test(type || '')) return 'pdf';
    if (/jpeg/.test(type || '')) return 'jpg';
    if (/png/.test(type || '')) return 'png';
    if (/gif/.test(type || '')) return 'gif';
    if (/webp/.test(type || '')) return 'webp';
    return '';
  }
  function isImageExt(ext) { return ['jpg', 'jpeg', 'png', 'gif', 'webp'].indexOf(ext) >= 0; }
  function supabaseClient() {
    var c = global.SKYFUN_SUPABASE || {};
    if (!global.supabase || !c.url || !(c.anonKey || c.anon_key)) return null;
    /* T-207：全站共用單一 client；舊版 supabase-config.js 沒有 getSkyfunSupabase 時 fallback */
    return (typeof global.getSkyfunSupabase === 'function' ? global.getSkyfunSupabase() : null) ||
      global.supabase.createClient(c.url, c.anonKey || c.anon_key); /* T-207 fallback */
  }
  /* 檢查選的檔案；回傳錯誤文字，沒問題回傳空字串 */
  function checkFiles(files) {
    if (files.length > FILE_COUNT) return '一次最多附 ' + FILE_COUNT + ' 個檔案。';
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!fileExtOf(f.name, f.type)) return '不支援的檔案：' + f.name + '（只接受圖片、PDF、Word、Excel）。';
      if (f.size > FILE_MAX) return '檔案太大：' + f.name + '（上限 10 MB）。';
      if (f.size === 0) return '檔案是空的：' + f.name + '。';
    }
    return '';
  }
  /* 上傳到 Storage bucket complaint-desk；路徑由資料庫函式 complaint_desk_prepare_upload 產生（要通過登入與案件權限檢查）。
     失敗一律丟出 Error，呼叫端不送出回覆，避免附件默默掉了。 */
  async function uploadFiles(item, files) {
    if (!files.length) return [];
    var auth = authReady();
    var sb = supabaseClient();
    if (!auth || !sb || isDemoId(item.id) || !remote.on) {
      throw new Error('附件需要連上公司資料庫才能上傳（目前是本機暫存模式）。請先移除附件再送出，或把檔案另外傳給行政。');
    }
    var out = [];
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var ext = fileExtOf(file.name, file.type);
      var prep;
      try {
        prep = await auth.rpc('complaint_desk_prepare_upload', { p_token: auth.getToken(), p_case_id: item.id, p_ext: ext });
      } catch (e) {
        var msg = String((e && e.message) || e || '');
        if (/complaint_desk_prepare_upload|could not find|PGRST202|schema cache/i.test(msg)) {
          throw new Error('附件功能尚未啟用（資料庫函式還沒套用）。請先移除附件再送出。');
        }
        throw new Error('無法準備上傳：' + msg);
      }
      if (!prep || prep.ok === false) throw new Error((prep && prep.error) || '無法準備上傳');
      /* R2 雙寫（測試站）：先寫 R2（失敗只 warn），Supabase 上傳仍為必要步驟 */
      if (global.ToolboxR2) await global.ToolboxR2.uploadQuiet('complaint-desk', prep.path, file, file.type || 'application/octet-stream', auth.getToken());
      var up = await sb.storage.from('complaint-desk').upload(prep.path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
      if (up && up.error) throw new Error('上傳失敗：' + (up.error.message || file.name));
      out.push({ path: prep.path, url: prep.publicUrl, name: String(file.name || prep.path).slice(0, 120), kind: isImageExt(ext) ? 'image' : 'file', size: file.size, by: actorName(), time: taipeiTime() });
    }
    return out;
  }
  /* R2（測試站）：complaint-desk 公開網址轉 Worker 網址；未載入 r2-files.js 或正式站原樣回傳 */
  function r2Read(u) {
    return global.ToolboxR2 ? global.ToolboxR2.readUrl(u, 'complaint-desk') : u;
  }
  function downloadUrl(a) {
    var u = String(a.url || '');
    var r2 = global.ToolboxR2 ? global.ToolboxR2.downloadUrl(u, a.name || 'file') : u;
    if (r2 !== u) return r2;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'download=' + encodeURIComponent(a.name || 'file');
  }
  function sizeText(n) {
    n = Number(n) || 0;
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  function attachmentsHtml(item) {
    var list = Array.isArray(item.attachments) ? item.attachments : [];
    if (!list.length) return '';
    return '<div class="cd-block"><h4>主管附件（' + list.length + '）</h4><ul class="cd-files">' + list.map(function (a) {
      var safe = /^https:\/\//.test(String(a.url || ''));
      var name = esc(a.name || '附件');
      var meta = [a.by, displayTime(a.time), a.size ? sizeText(a.size) : ''].filter(function (v) { return v && v !== '—'; }).join('・');
      return '<li>' + (safe
        ? '<a href="' + esc(r2Read(a.url)) + '" target="_blank" rel="noopener noreferrer">' + (a.kind === 'image' ? '🖼 ' : '📎 ') + name + '</a>' +
          ' <a class="cd-dl" href="' + esc(downloadUrl(a)) + '" rel="noopener noreferrer">下載</a>'
        : name) + (meta ? '<small>' + esc(meta) + '</small>' : '') + '</li>';
    }).join('') + '</ul></div>';
  }
  function selectedFiles() {
    var input = document.getElementById('cd-replyFiles');
    return input && input.files ? Array.prototype.slice.call(input.files) : [];
  }

  function showGuildForm(item) {
    var form = $('guildForm');
    form.reset();
    form.elements.namedItem('at').value = taipeiTime();
    $('guildTitle').textContent = item.guildReplied ? '再記一次回覆公會' : '記錄已回覆公會';
    $('guildDialog').showModal();
  }
  function submitGuildReply(event) {
    event.preventDefault();
    var item = selectedCase();
    if (!item || stateOf(item) !== 'replied' || typeOf(item) === 'internal') return;
    var f = event.target.elements;
    var at = f.namedItem('at').value;
    var note = f.namedItem('note').value.trim();
    if (!at) return showFieldError(f.namedItem('at'), '請填回覆公會的日期時間。');
    if (at > taipeiTime()) return showFieldError(f.namedItem('at'), '回覆公會時間不能晚於現在。');
    var rec = { time: at, by: actorName(), note: note, round: (item.returns || []).length };
    $('guildDialog').close();
    var details = [['回覆公會時間', displayTime(at)]];
    if (note) details.push(['備註', note]);
    updateDetails(item, { guildReplied: at, guildReplies: (item.guildReplies || []).concat([rec]) }, '行政回覆公會', details);
  }

  /* ---------- 20261208 flow1：流程追蹤（填單人、目前節點、在誰手上、卡住原因、主管多次回覆） ----------
     全部存在案件 JSON 裡（complaint_desk_save 原樣存 data），不需改資料表；
     supabase/pending-complaint-desk-flow/ 套用後，舊案件也會帶出資料庫記錄的登錄帳號（_createdBy），並擋掉「刪掉回覆／歷程」的覆寫。 */
  var LEGACY_REPLY = { '主管回覆': 1, '處主管補件回覆': 1 };
  var REPLY_KIND = { final: '正式回覆（交回行政）', progress: '進度回報' };
  var VERSION_TYPE = { original: '原文', edit: '修改', restore: '恢復上一版' };
  var proxyOpen = {};
  var textMode = null;

  /* ---------- 20261208 flow2：角色（依案件判斷是不是負責主管）、接手通知（測試模式）、改派 ---------- */
  /* 角色改成「依這一筆案件」判斷：
     - 行政：行政管理部、總經理室、職稱含「行政」、全區開通名單（簡為倢、邱奕棋、黃怡婷）。
     - 負責主管：登入者名字＝案件的處所負責主管／退件收件處主管／退件收件區協理；或登入者是該處處長（OfficeDirectory）；
       或職稱是營業處經理／儲備處經理且處別是該處。
     - 職稱是區協理：分區對照資料庫沒有，先一律當作可回覆的主管（後端 SQL 套用後同樣放行）。
     處長、區協理以前只因「能進行政專區」就被當成行政，看不到「送出正式回覆」。 */
  var FULL_ACCESS = ['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳'];
  function meInfo() {
    try {
      var u = global.skyfunAuth && typeof global.skyfunAuth.getUser === 'function' ? global.skyfunAuth.getUser() : null;
      u = u || {};
      return {
        name: String(u.name || u.username || '').trim(),
        team: String(u.team || '').trim(),
        title: String(u.jobTitle || u.job_title || '').trim()
      };
    } catch (e) { return { name: '', team: '', title: '' }; }
  }
  function sameName(a, b) {
    a = String(a || '').replace(/\s+/g, '');
    b = String(b || '').replace(/\s+/g, '');
    return !!a && a === b;
  }
  function rolesFor(item) {
    var a = global.skyfunAuth;
    if (!a || typeof a.canEnterAdminZone !== 'function' || !authReady()) return { demo: true, admin: true, supervisor: true };
    var me = meInfo();
    var admin = FULL_ACCESS.indexOf(me.name) >= 0 || me.team === '行政管理部' || me.team === '總經理室' || me.title.indexOf('行政') >= 0;
    var names = [item.supervisor];
    if (item.returned) names.push(item.returned.supervisor, item.returned.director);
    var supervisor = names.some(function (n) { return sameName(n, me.name); });
    if (!supervisor && OD.head && sameName(OD.head(item.office), me.name)) supervisor = true;
    if (!supervisor && ['營業處經理', '儲備處經理', '儲備營業處經理'].indexOf(me.title) >= 0 && OD.teamMatches && OD.teamMatches(me.team, item.office)) supervisor = true;
    if (!supervisor && ['區協理', '營業區協理'].indexOf(me.title) >= 0) supervisor = true;
    /* 客服部比照行政；但本人就是此案負責主管時仍以主管身分處理 */
    if (!admin && !supervisor && isCsDept()) admin = true;
    if (!admin && !supervisor) supervisor = !a.canEnterAdminZone();
    return { demo: false, admin: admin, supervisor: supervisor };
  }

  /* 接手通知：沿用 complaint_desk_notify，但新的資料庫函式 complaint_desk_flow_notify
     （supabase/pending-complaint-desk-flow2/，未套用）預設「測試模式」只發給簡為倢。
     函式還沒套用時不改用舊的 complaint_desk_notify（那支會直接發給該處處長），只在時間軸記「未發送」。 */
  var HANDOFF_NOTIFY_RPC = 'complaint_desk_flow_notify';
  async function sendHandoffNotify(item, stage, to) {
    var auth = global.skyfunAuth;
    if (!auth || typeof auth.rpc !== 'function' || !authReady()) return { ok: false, text: '尚未登入，未發送 LINE' };
    try {
      var res = await auth.rpc(HANDOFF_NOTIFY_RPC, { p_token: auth.getToken(), p_data: {
        stage: stage, to: to || '', type: typeOf(item), match: item.match, office: item.office,
        address: item.address, description: item.description, supervisor: item.supervisor || '',
        deadline: (item.returned && item.returned.deadline) || item.deadline || ''
      } });
      if (!res || res.ok === false) return { ok: false, text: (res && res.error) || 'LINE 通知失敗' };
      var prefix = res.testMode ? '測試模式：只發給簡為倢' + ((res.original || []).length ? '（原本應通知：' + res.original.join('、') + '）' : '') + '；' : '';
      if (res.recipients > 0) {
        return { ok: true, text: prefix + '已 LINE 通知 ' + (res.sent || []).join('、') + ((res.notBound || []).length ? '（' + res.notBound.join('、') + ' 尚未綁定 LINE）' : ''), notBound: res.notBound || [] };
      }
      return { ok: false, text: prefix + (res.error || '沒有送達'), notBound: res.notBound || [] };
    } catch (e) {
      var msg = String((e && e.message) || e || '');
      if (/complaint_desk_flow_notify|could not find|PGRST202|schema cache/i.test(msg)) {
        return { ok: false, text: '接手通知尚未啟用（資料庫函式未套用），未發送 LINE' };
      }
      return { ok: false, text: 'LINE 通知失敗：' + msg };
    }
  }
  /* 轉到下一關後呼叫：把通知結果寫進時間軸（history） */
  async function notifyHandoff(id, stage, to) {
    var item = cases.filter(function (c) { return c.id === id; })[0];
    if (!item || isDemoId(id)) return;
    var result = await sendHandoffNotify(item, stage, to);
    item = cases.filter(function (c) { return c.id === id; })[0] || item;
    var time = taipeiTime();
    var details = [['接手人', to || '—'], ['結果', result.text]];
    var updated = Object.assign({}, item, {
      handoffNotice: { time: time, ok: result.ok, text: result.text, to: to || '', notBound: result.notBound || [] },
      history: caseHistory(item).concat([[time, result.ok ? 'LINE 通知接手人' : 'LINE 未通知到接手人', details]])
    });
    saveItem(updated);
    render();
    if (selectedId === id && $('detailDialog').open) openDetails(updated);
  }

  function openReassign(item) {
    var form = $('reassignForm');
    form.reset();
    form.elements.namedItem('supervisor').value = '';
    $('reassignCurrent').textContent = '目前負責：' + ((item.returned ? [item.returned.supervisor, item.returned.director].filter(Boolean).join('、') : item.supervisor) || '未填');
    $('reassignDialog').showModal();
  }
  function submitReassign(event) {
    event.preventDefault();
    var item = selectedCase();
    if (!item || ['draft', 'closed'].indexOf(stateOf(item)) >= 0) return;
    var f = event.target.elements;
    var to = f.namedItem('supervisor').value.trim();
    var reason = f.namedItem('reason').value.trim();
    if (!to) return showFieldError(f.namedItem('supervisor'), '請填寫改派給誰。');
    if (!reason) return showFieldError(f.namedItem('reason'), '請填寫改派原因。');
    var time = taipeiTime();
    var from = item.returned ? [item.returned.supervisor, item.returned.director].filter(Boolean).join('、') : (item.supervisor || '');
    var rec = { time: time, by: actorName(), from: from, to: to, reason: reason };
    var changes = { reassignments: (item.reassignments || []).concat([rec]) };
    if (item.returned) changes.returned = Object.assign({}, item.returned, { supervisor: to, director: item.returned.director });
    else changes.supervisor = to;
    $('reassignDialog').close();
    updateDetails(item, changes, '轉錯人／改派', [['原負責', from || '未填'], ['轉給', to], ['原因', reason]], time);
    notifyHandoff(item.id, 'reassign', to);
  }

  function fillerOf(item) { return String(item.createdBy || item._createdBy || '').trim(); }
  function withActor(details) {
    var list = (details || []).slice();
    var me = actorName();
    if (me && !list.some(function (d) { return d[0] === '處理人'; })) list.push(['處理人', me]);
    return list;
  }
  function detailValue(details, key) {
    var hit = (details || []).filter(function (d) { return d[0] === key; })[0];
    return hit ? String(hit[1] || '') : '';
  }
  function hoursBetween(from, to) {
    var a = parseDeadlineAt(from);
    var b = parseDeadlineAt(to);
    return a && b ? (b.getTime() - a.getTime()) / 3600000 : 0;
  }
  function stayText(since, now) {
    if (!since) return '';
    var h = Math.max(0, Math.floor(hoursBetween(since, now)));
    if (h < 1) return '不到 1 小時';
    var d = Math.floor(h / 24);
    return d ? d + ' 天' + (h % 24 ? ' ' + (h % 24) + ' 小時' : '') : h + ' 小時';
  }

  function repliesOf(item) {
    var legacy = caseHistory(item).filter(function (row) { return LEGACY_REPLY[row[1]]; }).map(function (row, i) {
      return {
        id: 'legacy-' + i, legacy: true, kind: 'final', time: row[0], by: detailValue(row[2], '處理人'),
        versions: [{ type: 'original', time: row[0], text: detailValue(row[2], '回覆內容') }]
      };
    });
    var list = (Array.isArray(item.replies) ? item.replies : []).filter(function (r) {
      return r && r.id && Array.isArray(r.versions) && r.versions.length;
    });
    return legacy.concat(list).sort(function (a, b) { return String(a.time).localeCompare(String(b.time)); });
  }
  function replyText(r) { return String(r.versions[r.versions.length - 1].text || ''); }
  function latestFinal(item) {
    var finals = repliesOf(item).filter(function (r) { return r.kind === 'final' && !r.withdrawn; });
    return finals[finals.length - 1] || null;
  }
  function canEditReply(item, r) {
    if (!r || r.legacy || stateOf(item) === 'closed') return false;
    var role = rolesFor(item);
    return role.demo || (!!r.by && r.by === actorName());
  }
  /* 主管撤回正式回覆：只有行政還沒回覆公會、也還沒結案時可以 */
  function canWithdraw(item) {
    if (stateOf(item) !== 'replied' || item.guildReplied) return false;
    var r = latestFinal(item);
    return !!(r && !r.legacy && canEditReply(item, r));
  }

  /* 目前節點、在誰手上、從什麼時候開始、建議下一步、自動判斷的卡住原因 */
  function flowOf(item, now) {
    now = now || taipeiTime();
    var st = stateOf(item, now);
    var internal = typeOf(item) === 'internal';
    var f = { state: st, node: '', owner: '', since: '', deadline: '', next: '', auto: [], returnedBy: '' };
    if (st === 'draft') {
      f.node = '行政建檔・待轉送主管';
      f.owner = '行政' + (fillerOf(item) ? '（' + fillerOf(item) + '）' : '');
      f.since = item.created;
      f.next = '行政：填好負責主管與回覆期限，按「編輯並轉送給主管」。';
      if (hoursBetween(item.created, now) >= 24) f.auto.push('建檔超過 1 天還沒轉送給主管');
    } else if (st === 'closed') {
      f.node = '已結案';
      f.owner = '—';
      f.since = item.closed;
      f.next = internal ? '已處理完畢。' : '已處理完畢。之後公會又退件，按「公會再次退件，重新開啟」。';
    } else if (st === 'replied') {
      f.owner = '行政';
      if (!internal && !item.guildReplied) {
        f.node = '主管已回覆・待行政回覆公會';
        f.since = item.replied;
        f.next = '行政：把主管回覆轉給公會後，按「記錄已回覆公會」；公會不接受就按「公會退件，退回主管補件」。';
        if (hoursBetween(item.replied, now) >= 24) f.auto.push('主管回覆已超過 ' + stayText(item.replied, now) + '，行政還沒回覆公會');
      } else {
        f.node = '待行政確認結案';
        f.since = internal ? item.replied : item.guildReplied;
        f.next = '行政：確認沒問題就按「確認結案」。';
      }
    } else {
      var ret = item.returned;
      f.owner = ret ? [ret.supervisor, ret.director].filter(Boolean).join('、') : (item.supervisor || '處所主管');
      f.since = ret ? ret.time : item.forwarded;
      /* 主管撤回正式回覆：從撤回時間重新算停留 */
      var wd = (item.replies || []).map(function (r) { return r && r.withdrawn && r.withdrawn.time; }).filter(Boolean).sort();
      if (wd.length && String(wd[wd.length - 1]) > String(f.since || '')) f.since = wd[wd.length - 1];
      f.deadline = ret ? ret.deadline : item.deadline;
      f.node = (ret ? '公會退件・待主管補件回覆' : '待主管回覆') + (st === 'overdue' ? '（已逾期 ' + stayText(f.deadline, now) + '，' + f.owner + ' 還沒回）' : '');
      f.next = '主管：處理完按「送出正式回覆（交回行政）」；還沒處理完可先「只回報進度」。';
      if (st === 'overdue') f.auto.push('超過期限 ' + stayText(f.deadline, now) + '（期限 ' + displayTime(f.deadline) + '），' + f.owner + ' 還沒正式回覆');
      if (ret && ret.reason) f.returnedBy = '被' + (ret.by || '行政') + '退回（公會退件）：' + ret.reason;
      if (item.lineNotice && !item.lineNotice.ok) f.auto.push('LINE 沒通知到處長：' + item.lineNotice.text);
    }
    var progress = repliesOf(item).filter(function (r) { return r.kind === 'progress'; });
    f.lastProgress = progress[progress.length - 1] || null;
    return f;
  }

  function stepsHtml(item, f) {
    var internal = typeOf(item) === 'internal';
    var steps = [['建檔', item.created], ['轉送主管', item.forwarded], ['主管回覆', item.replied]];
    if (!internal) steps.push(['回覆公會', item.guildReplied]);
    steps.push(['結案', item.closed]);
    var current = -1;
    if (f.state !== 'closed') {
      for (var i = 0; i < steps.length; i++) { if (!steps[i][1]) { current = i; break; } }
    }
    return '<ol class="cd-steps">' + steps.map(function (s, i) {
      var cls = i === current ? 'cd-step-now' : (s[1] && (current < 0 || i < current) ? 'cd-step-done' : '');
      return '<li class="' + cls + '"><b>' + s[0] + '</b><small>' + (s[1] ? displayTime(s[1]) : (i === current ? '進行中' : '—')) + '</small></li>';
    }).join('') + '</ol>';
  }

  var BLOCKER_TYPES = { internal: '等內部人員：', external: '等外部（房東、公會等）：' };
  function blockerTypeLabel(b) { return (b && BLOCKER_TYPES[b.type]) || ''; }

  function blockerHtml(item, f) {
    var lines = [];
    if (f.returnedBy && ['returned', 'overdue'].indexOf(f.state) >= 0) lines.push('<li><b>' + esc(f.returnedBy) + '</b><small>退件紀錄</small></li>');
    if (item.blocker && item.blocker.text && f.state !== 'closed') {
      lines.push('<li><b>' + esc(blockerTypeLabel(item.blocker) + item.blocker.text) + '</b><small>' + esc([item.blocker.by, displayTime(item.blocker.time)].filter(Boolean).join('・')) + ' 標記</small></li>');
    }
    f.auto.forEach(function (t) { lines.push('<li>' + esc(t) + '<small>系統判斷</small></li>'); });
    /* T-223：卡住原因按鈕（原本在底部）移到流程區；草稿與已結案不顯示（與 actionsFor 原條件相同） */
    var canMark = f.state !== 'closed' && f.state !== 'draft';
    var btns = canMark
      ? '<button type="button" class="cd-btn cd-mini" id="cd-blocker">' + (item.blocker ? '更新卡住原因' : '標記卡住原因') + '</button>' +
        (item.blocker ? '<button type="button" class="cd-btn cd-mini" id="cd-blockerClear">卡住原因已排除</button>' : '')
      : '';
    if (lines.length) {
      return '<div class="cd-stuck"><div class="cd-stuck-head"><strong>⚠️ 卡住原因</strong>' +
        (btns ? '<span class="cd-stuck-btns">' + btns + '</span>' : '') + '</div><ul>' + lines.join('') + '</ul></div>';
    }
    return btns ? '<div class="cd-blocker-bar">' + btns + '</div>' : '';
  }

  function flowSummaryHtml(f, now) {
    var node = '目前「<strong>' + esc(f.node) + '</strong>」';
    var owner = '，在 <strong>' + esc(f.owner) + '</strong> 手上';
    var stay = '已停留 ' + esc(stayText(f.since, now));
    if (f.state === 'closed') return '目前「<strong>已結案</strong>」（' + esc(displayTime(f.since)) + ' 結案）。';
    if (f.state === 'draft') return node + owner + '（' + esc(displayTime(f.since)) + ' 建檔，' + stay + '）。';
    if (f.state === 'replied') return node + owner + '（' + esc(displayTime(f.since)) + ' 進入，' + stay + '）。';
    return node + owner + '（' + esc(displayTime(f.since)) + ' 進入，' + stay + '）' +
      (f.deadline
        ? '，回覆期限 <span class="cd-deadline' + (f.state === 'overdue' ? ' cd-deadline-over' : '') + '">' + esc(displayTime(f.deadline)) + '</span>。'
        : '。');
  }

  function flowHtml(item) {
    var now = taipeiTime();
    var f = flowOf(item, now);
    var filler = fillerOf(item);
    var active = ['waiting', 'returned', 'overdue'].indexOf(f.state) >= 0;
    var progress = '';
    if (f.lastProgress && active) {
      progress = '<div class="cd-flow-progress"><div class="cd-flow-progress-head"><b>主管最近一次進度回報</b>' +
        '<small>' + esc([f.lastProgress.by, displayTime(f.lastProgress.time)].filter(function (v) { return v && v !== '—'; }).join('・')) + '</small></div>' +
        '<p class="cd-clamp-2" id="cd-progressText">' + esc(replyText(f.lastProgress)) + '</p>' +
        '<button type="button" class="cd-link cd-progress-toggle" data-cd-toggle-progress aria-expanded="false" aria-controls="cd-progressText" hidden>展開全文</button></div>';
    }
    var meta = '';
    if ((item.reassignments || []).length) {
      var ra = item.reassignments[item.reassignments.length - 1];
      meta = '<p class="cd-flow-meta">改派：' + esc(displayTime(ra.time) + '　' + (ra.from || '未填') + ' → ' + ra.to + '（' + ra.reason + '）') + '</p>';
    }
    return '<div class="cd-flow cd-flow-' + f.state + '"><div class="cd-flow-head"><h4>流程追蹤</h4>' +
      '<span class="cd-filler" title="填單人">填單：' + esc(filler || '未記錄') + '</span></div>' + stepsHtml(item, f) +
      '<p class="cd-flow-summary">' + flowSummaryHtml(f, now) + '</p>' + progress + meta +
      blockerHtml(item, f) + lineWarnHtml(item, f) + '</div>';
  }

  function lineWarnHtml(item, f) {
    var warns = [];
    var hn = item.handoffNotice;
    if (hn && f.state !== 'closed') {
      if ((hn.notBound || []).length) warns.push('接手人 ' + hn.notBound.join('、') + ' 尚未綁定 LINE，請用其他方式通知。');
      else if (!hn.ok) warns.push('接手通知：' + hn.text);
    }
    if (item.lineNotice && !item.lineNotice.ok && f.state !== 'closed' && !(hn && !hn.ok)) warns.push('LINE 通知處長：' + item.lineNotice.text);
    return warns.length ? '<div class="cd-linewarn">📵 ' + warns.map(esc).join('<br>') + '</div>' : '';
  }

  function repliesHtml(item) {
    var list = repliesOf(item);
    if (!list.length) return '';
    return '<div class="cd-block"><h4>主管回覆紀錄（共 ' + list.length + ' 則，每一次都保留）</h4><ol class="cd-replies">' + list.map(function (r, i) {
      var edits = r.versions.length - 1;
      var tags = [REPLY_KIND[r.kind] || '回覆'];
      if (r.round) tags.push('第 ' + r.round + ' 次退件後');
      if (r.onBehalf) tags.push('行政代登');
      if (r.legacy) tags.push('舊紀錄');
      if (r.withdrawn) tags.push('已撤回');
      var meta = [r.by || '未記錄回覆人', displayTime(r.time)].concat(edits ? ['已修改 ' + edits + ' 次'] : []).join('・');
      var versions = edits ? '<details class="cd-versions"><summary>看修改紀錄</summary><ol>' + r.versions.map(function (v) {
        return '<li><small>' + esc((VERSION_TYPE[v.type] || v.type) + '・' + [v.by, displayTime(v.time)].filter(Boolean).join('・')) + '</small><p>' + esc(v.text) + '</p></li>';
      }).join('') + '</ol></details>' : '';
      var btns = canEditReply(item, r) && !r.withdrawn
        ? '<div class="cd-reply-btns"><button type="button" class="cd-btn cd-mini" data-cd-edit-reply="' + esc(r.id) + '">修改</button>' +
          (edits ? '<button type="button" class="cd-btn cd-mini" data-cd-restore-reply="' + esc(r.id) + '">恢復上一版</button>' : '') + '</div>'
        : '';
      return '<li class="cd-reply cd-reply-' + esc(r.kind) + (r.withdrawn ? ' cd-reply-withdrawn' : '') + '">' +
        '<div class="cd-reply-head"><strong>第 ' + (i + 1) + ' 則・' + esc(tags.join('・')) + '</strong><small>' + esc(meta) + '</small></div>' +
        '<p>' + esc(replyText(r)) + '</p>' + versions + btns + '</li>';
    }).join('') + '</ol></div>';
  }

  /* T-223：按鈕本體維持 <button id="cd-<id>">純文字</button>（事件用 event.target.id 判斷）；
     inMenu=true 時（「更多」選單）在按鈕下方附 help 說明小字 */
  function actBtn(o, extraClass) {
    var attrs = o.form ? ' type="submit" form="' + o.form + '" value="' + o.value + '"' : ' type="button"';
    return '<button' + attrs + ' class="cd-btn' + (o.primary ? ' cd-primary' : '') + (extraClass ? ' ' + extraClass : '') +
      '" id="cd-' + o.id + '" title="' + esc(o.help) + '">' + esc(o.label) + '</button>';
  }
  function actHtml(o, inMenu) {
    if (!inMenu) return actBtn(o);
    return '<div class="cd-more-item">' + actBtn(o) + '<small>' + esc(o.help) + '</small></div>';
  }

  /* T-223：把 actionsFor 的動作（集合不變）分配到「底部主要／次要」與「更多」；卡住原因按鈕另外放在流程區 */
  function layoutActions(item, list) {
    var st = stateOf(item);
    var role = rolesFor(item);
    var internal = typeOf(item) === 'internal';
    var admin = role.admin;
    var sup = role.supervisor;
    var active = ['waiting', 'returned', 'overdue'].indexOf(st) >= 0;
    var replyOpen = active && (sup || proxyOpen[item.id]);
    var by = {};
    var used = {};
    var bar = [];
    var more = [];
    list.forEach(function (o) { by[o.id] = o; });
    function take(id, primary) {
      var o = by[id];
      if (!o || used[id]) return null;
      used[id] = true;
      return Object.assign({}, o, { primary: !!primary });
    }
    function toBar(id, primary) { var o = take(id, primary); if (o) bar.push(o); }
    function toMore(id) { var o = take(id, false); if (o) more.push(o); }
    function supOnly() {
      if (by.withdrawReply) { toBar('withdrawReply'); toMore('reassign'); } else toBar('reassign');
    }
    ['blocker', 'blockerClear'].forEach(function (id) { used[id] = true; });
    if (st === 'draft') {
      toBar('editDraft', true);
    } else if (active) {
      if (replyOpen) {
        toBar('replyFinal', true);
        toBar('replyProgress');
        toMore('reassign');
        toMore('renotify');
      } else if (admin && !sup && !proxyOpen[item.id]) {
        var urgent = st === 'overdue' || !!(item.lineNotice && !item.lineNotice.ok);
        if (urgent && lineNotifyOn()) {
          toBar('renotify', true);
          toBar('proxyReply');
        } else if (urgent) {
          toBar('proxyReply');
        } else {
          toBar('proxyReply');
          toBar('renotify');
        }
        toMore('reassign');
      }
    } else if (st === 'replied') {
      if (internal) {
        if (admin) {
          toBar('finishCase', true);
          toMore('reassign');
          toMore('withdrawReply');
        } else if (sup) supOnly();
      } else if (!item.guildReplied) {
        if (admin && canGuildReply()) {
          toBar('guildReply', true);
          toBar('returnCase');
          toMore('finishCase');
        } else if (admin) {
          toBar('returnCase');
          toBar('finishCase');
        } else if (sup) supOnly();
        toMore('reassign');
        toMore('withdrawReply');
      } else {
        if (admin) {
          toBar('finishCase', true);
          toBar('returnCase');
          toMore('guildReply');
        } else if (sup) supOnly();
        toMore('reassign');
        toMore('withdrawReply');
      }
    } else if (st === 'closed') {
      toBar('returnCase');
    }
    /* 保險：任何沒有分配到的動作一律收進「更多」，確保可用動作集合與原本完全相同 */
    list.forEach(function (o) { if (!used[o.id]) { used[o.id] = true; more.push(Object.assign({}, o, { primary: false })); } });
    return { bar: bar, more: more };
  }

  /* 依目前節點與角色，只列出「此刻能做的動作」；建議的下一步設成主要按鈕 */
  function actionsFor(item) {
    var st = stateOf(item);
    var role = rolesFor(item);
    var internal = typeOf(item) === 'internal';
    var admin = role.admin;
    var sup = role.supervisor;
    var active = ['waiting', 'returned', 'overdue'].indexOf(st) >= 0;
    var list = [];
    var replyOpen = active && (sup || proxyOpen[item.id]);
    if (st === 'draft' && admin) {
      list.push({ id: 'editDraft', label: '編輯並轉送給主管', primary: true, help: '打開表單補齊負責主管與回覆期限，按「儲存並轉送」後案件交給主管' + (lineNotifyOn() ? '，並 LINE 通知該處處長' : '') + '。' });
    }
    if (replyOpen) {
      list.push({ id: 'replyFinal', form: 'cd-replyForm', value: 'final', label: '送出正式回覆（交回行政）', primary: true,
        help: '先經 AI 檢查有沒有回答到重點；送出後案件交回行政處理，主管期限提醒停止。' });
      list.push({ id: 'replyProgress', form: 'cd-replyForm', value: 'progress', label: '只回報進度（案件仍在主管這）',
        help: '還沒處理完時先寫目前進度，大家都看得到；可以回報很多次，期限照算。' });
    }
    if (active && admin && !sup && !proxyOpen[item.id]) {
      list.push({ id: 'proxyReply', label: '代主管登錄回覆', help: '主管用電話或 LINE 回了，由行政代為登錄；回覆會標示「行政代登」。' });
    }
    if (st !== 'draft' && st !== 'closed' && (admin || sup)) {
      list.push({ id: 'reassign', label: '轉錯人／改派', help: '案件轉錯人或要換人處理時按：填新的負責人和原因，原本的負責紀錄保留在時間軸，並通知新接手的人。' });
    }
    if (active && admin && lineNotifyOn()) {
      var urgent = st === 'overdue' || (item.lineNotice && !item.lineNotice.ok);
      list.push({ id: 'renotify', label: '再發一次 LINE 催處長', primary: urgent && !replyOpen,
        help: '再發 LINE 給「' + OD.canonical(item.office) + '」處長提醒回覆，會記在流程紀錄；按了會再確認一次。' });
    }
    if (st === 'replied') {
      if (admin && !internal && canGuildReply()) {
        list.push({ id: 'guildReply', label: item.guildReplied ? '再記一次回覆公會' : '記錄已回覆公會', primary: !item.guildReplied,
          help: '已把主管回覆轉給公會後按，記下回覆時間；不會發任何通知。' });
      }
      if (admin && !internal) {
        list.push({ id: 'returnCase', label: '公會退件，退回主管補件', help: '公會不接受這次回覆時按：填退件原因與補件期限，案件回到處主管與區協理手上。' });
      }
      if (admin) {
        list.push({ id: 'finishCase', label: '確認結案', primary: internal || !!item.guildReplied,
          help: '確認處理完畢，案件改成「已結案」、不再提醒；按了會再確認一次。' });
      }
      if (sup && canWithdraw(item)) {
        list.push({ id: 'withdrawReply', label: '撤回正式回覆', help: '行政還沒回覆公會前可撤回，案件回到「待主管回覆」；原回覆保留在紀錄。' });
      }
    }
    if (st === 'closed' && admin && !internal) {
      list.push({ id: 'returnCase', label: '公會再次退件，重新開啟', help: '結案後公會又退件才用；原結案紀錄與歷次退件都會保留。' });
    }
    if (st !== 'closed' && st !== 'draft') {
      list.push({ id: 'blocker', label: item.blocker ? '更新卡住原因' : '標記卡住原因', help: '寫下為什麼還解決不了（例：等房東回覆報價），清單與明細會顯示給大家看。' });
      if (item.blocker) list.push({ id: 'blockerClear', label: '卡住原因已排除', help: '問題解決了就按，原因會留在流程紀錄。' });
    }
    return list;
  }

  /* T-223：「下一步」依身分分開寫（flowOf 的 f.next 欄位保留不動，供相容） */
  function nextStepText(item, f, role) {
    var st = f.state;
    var internal = typeOf(item) === 'internal';
    var admin = role.admin;
    var sup = role.supervisor;
    if (st === 'draft') {
      return admin ? '填好負責主管與回覆期限，按「編輯並轉送給主管」。' : '目前由行政建檔中，等待行政轉送主管。';
    }
    if (['waiting', 'returned', 'overdue'].indexOf(st) >= 0) {
      if (sup) return '處理完按「送出正式回覆（交回行政）」；還沒處理完可先「只回報進度」。';
      if (admin && proxyOpen[item.id]) return '填好回覆內容後，按「送出正式回覆（交回行政）」或「只回報進度」。';
      if (admin) {
        var urgent = st === 'overdue' || !!(item.lineNotice && !item.lineNotice.ok);
        if (urgent && lineNotifyOn()) {
          return '案件' + (st === 'overdue' ? '已逾期' : 'LINE 未送達') + '，建議先按「再發一次 LINE 催處長」；若主管已透過電話或 LINE 回覆，可按「代主管登錄回覆」。';
        }
        return '目前等待主管回覆；若主管已透過電話或 LINE 回覆，可按「代主管登錄回覆」' + (lineNotifyOn() ? '，或「再發一次 LINE 催處長」' : '') + '。';
      }
      return '目前等待主管回覆中。';
    }
    if (st === 'replied') {
      if (!internal && !item.guildReplied) {
        return admin
          ? '把主管回覆轉給公會後，按「記錄已回覆公會」；公會不接受就按「公會退件，退回主管補件」。'
          : '已交回行政處理，等待行政回覆公會' + (canWithdraw(item) ? '；如需更正可先「撤回正式回覆」' : '') + '。';
      }
      return admin
        ? '確認處理沒問題就按「確認結案」' + (!internal ? '；若公會退件則按「公會退件，退回主管補件」' : '') + '。'
        : '已交回行政確認結案。';
    }
    if (st === 'closed') {
      if (!admin) return '案件已結案，無需操作。';
      return internal ? '已處理完畢。' : '已處理完畢。之後若公會又退件，可按「公會再次退件，重新開啟」。';
    }
    return f.next || '';
  }

  function actionsHtml(item) {
    var f = flowOf(item);
    var list = actionsFor(item);
    var lay = layoutActions(item, list);
    var shown = lay.bar.concat(lay.more);
    var html = '<p class="cd-next"><b>👉 下一步</b>' + esc(nextStepText(item, f, rolesFor(item))) + '</p>';
    if (!shown.length) return html + '<p class="cd-helper cd-act-none">目前這個節點不需要你操作。</p>';
    html += '<div class="cd-act-bar">' + lay.bar.map(function (o) { return actHtml(o); }).join('') +
      (lay.more.length
        ? '<button type="button" class="cd-btn cd-more-toggle" id="cd-moreToggle" aria-expanded="false" aria-controls="cd-moreMenu">更多 ▾</button>'
        : '') + '</div>';
    if (lay.more.length) {
      html += '<div class="cd-more"><div class="cd-more-menu" id="cd-moreMenu" hidden role="group" aria-label="更多動作">' +
        lay.more.map(function (o) { return actHtml(o, true); }).join('') + '</div></div>';
    }
    html += '<details class="cd-act-helps"><summary>按鈕說明</summary><dl>' + shown.map(function (o) {
      return '<div><dt>' + esc(o.label) + '</dt><dd>' + esc(o.help) + '</dd></div>';
    }).join('') + '</dl></details>';
    return html;
  }

  function confirmAction(message) {
    return typeof global.confirm === 'function' ? global.confirm(message) : true;
  }

  function openTextDialog(mode, title, help, label, submitText, value) {
    textMode = mode;
    var form = $('textForm');
    form.reset();
    $('textTitle').textContent = title;
    $('textHelp').textContent = help;
    $('textLabel').textContent = label;
    $('textSubmit').textContent = submitText;
    form.elements.namedItem('text').value = value || '';
    $('blockerTypeWrap').hidden = mode.kind !== 'blocker';
    if (mode.kind === 'blocker') {
      var bt = form.elements.namedItem('blockerType');
      Array.prototype.forEach.call(bt, function (r) { r.checked = r.value === (mode.blockerType || 'internal'); });
    }
    $('textDialog').showModal();
  }

  function submitText(event) {
    event.preventDefault();
    var item = selectedCase();
    var mode = textMode;
    var el = event.target.elements.namedItem('text');
    var text = el.value.trim();
    if (!item || !mode) return $('textDialog').close();
    if (!text) return showFieldError(el, '請輸入內容。');
    var time = taipeiTime();
    if (mode.kind === 'blocker') {
      $('textDialog').close();
      var typeEl = event.target.elements.namedItem('blockerType');
      var b = { text: text, by: actorName(), time: time, type: typeEl && typeEl.value === 'external' ? 'external' : 'internal' };
      updateDetails(item, { blocker: b, blockers: (item.blockers || []).concat([b]) },
        item.blocker ? '更新卡住原因' : '標記卡住原因', [['卡住原因', blockerTypeLabel(b) + text]].concat(item.blocker ? [['原本的原因', item.blocker.text]] : []), time);
      return;
    }
    if (mode.kind === 'edit') {
      var replies = (item.replies || []).map(function (r) { return Object.assign({}, r, { versions: (r.versions || []).slice() }); });
      var r = replies.filter(function (x) { return x.id === mode.replyId; })[0];
      if (!r || !canEditReply(item, r)) { $('textDialog').close(); return notify('這則回覆不能修改。'); }
      var before = replyText(r);
      if (before === text) return showFieldError(el, '內容沒有改變。');
      $('textDialog').close();
      r.versions.push({ type: 'edit', text: text, time: time, by: actorName() });
      var changes = { replies: replies };
      var lf = latestFinal(Object.assign({}, item, { replies: replies }));
      if (r.kind === 'final' && lf && lf.id === r.id && stateOf(item) === 'replied') changes.response = text;
      updateDetails(item, changes, '修改主管回覆（第 ' + (repliesOf(item).map(function (x) { return x.id; }).indexOf(r.id) + 1) + ' 則）',
        [['修改前', before], ['修改後', text]], time);
    }
  }

  function restoreReply(item, id) {
    var replies = (item.replies || []).map(function (r) { return Object.assign({}, r, { versions: (r.versions || []).slice() }); });
    var r = replies.filter(function (x) { return x.id === id; })[0];
    if (!r || r.versions.length < 2 || !canEditReply(item, r)) return;
    var now = replyText(r);
    var prev = String(r.versions[r.versions.length - 2].text || '');
    var no = repliesOf(item).map(function (x) { return x.id; }).indexOf(id) + 1;
    if (!confirmAction('把第 ' + no + ' 則回覆恢復成上一版？\n\n恢復後內容：\n' + prev.slice(0, 200) + '\n\n目前內容不會刪除，會留在修改紀錄。')) return;
    var time = taipeiTime();
    r.versions.push({ type: 'restore', text: prev, time: time, by: actorName() });
    var changes = { replies: replies };
    var lf = latestFinal(Object.assign({}, item, { replies: replies }));
    if (r.kind === 'final' && lf && lf.id === r.id && stateOf(item) === 'replied') changes.response = prev;
    updateDetails(item, changes, '恢復主管回覆上一版（第 ' + no + ' 則）', [['恢復前', now], ['恢復後', prev]], time);
  }

  function withdrawReply(item) {
    if (!canWithdraw(item)) return;
    if (!confirmAction('撤回正式回覆？\n\n案件會回到「待主管回覆」，回覆期限照原本的算；原本的回覆內容會保留在回覆紀錄（標示已撤回）。')) return;
    var time = taipeiTime();
    var lf = latestFinal(item);
    var replies = (item.replies || []).map(function (r) {
      return r.id === lf.id ? Object.assign({}, r, { withdrawn: { time: time, by: actorName() } }) : r;
    });
    updateDetails(item, { replies: replies, replied: '', response: '' }, '主管撤回正式回覆（案件回到待主管回覆）', [['撤回的回覆', replyText(lf)]], time);
  }

  /* 一條時間軸：處理歷程（建檔、轉送、改派、進度回報、正式回覆、修改、恢復、退件、卡住原因、結案、LINE 通知）
     ＋主管回覆每一次「修改／恢復」版本（若歷程裡沒有對應紀錄才補），依時間排序；預設收合。 */
  function timelineHtml(item) {
    var rows = caseHistory(item).map(function (row, i) {
      return { time: row[0], seq: i, action: row[1], details: row[2] || [] };
    });
    var seen = {};
    rows.forEach(function (r) { seen[r.time + '|' + r.action] = 1; });
    repliesOf(item).forEach(function (rp, ri) {
      rp.versions.slice(1).forEach(function (v) {
        var act = (v.type === 'restore' ? '恢復主管回覆上一版' : '修改主管回覆') + '（第 ' + (ri + 1) + ' 則）';
        var dup = rows.some(function (r) { return r.time === v.time && /修改主管回覆|恢復主管回覆/.test(r.action); });
        if (!dup) rows.push({ time: v.time, seq: 1000 + ri, action: act, details: [[VERSION_TYPE[v.type] || v.type, v.text], ['處理人', v.by || '']] });
      });
      if (rp.withdrawn && rp.withdrawn.time && !rows.some(function (r) { return /撤回/.test(r.action) && r.time === rp.withdrawn.time; })) {
        rows.push({ time: rp.withdrawn.time, seq: 2000 + ri, action: '主管撤回正式回覆', details: [['處理人', rp.withdrawn.by || '']] });
      }
    });
    rows.sort(function (a, b) { return String(a.time).localeCompare(String(b.time)) || a.seq - b.seq; });
    var lis = rows.map(function (row) {
      var by = detailValue(row.details, '處理人');
      var to = detailValue(row.details, '轉給') || detailValue(row.details, '接手人') || detailValue(row.details, '退件收件人');
      var messages = row.details.filter(function (d) { return ['處理人', '轉給', '接手人'].indexOf(d[0]) < 0; }).map(function (d) {
        return '<div class="cd-history-message"><strong>' + esc(d[0]) + '</strong><p>' + esc(d[1]) + '</p></div>';
      }).join('');
      var cls = /LINE/.test(row.action) ? ' cd-tl-line' : (/退回|退件/.test(row.action) ? ' cd-tl-return' : '');
      return '<li class="' + cls.trim() + '"><strong>' + esc(row.action) + '</strong>' +
        '<time>' + displayTime(row.time) + (by ? '・' + esc(by) : '') + (to && to !== by ? ' → 轉給 ' + esc(to) : '') + '</time>' + messages + '</li>';
    }).join('');
    return '<details class="cd-block cd-timeline"><summary>時間軸：完整流程紀錄（共 ' + rows.length + ' 筆，點開查看）</summary>' +
      '<ol class="cd-history">' + (lis || '<li>尚無紀錄</li>') + '</ol></details>';
  }

  /* ---------- 明細 ---------- */
  function caseHistory(item) {
    return (item.history || []).map(function (row) {
      var time = row[0];
      var label = row[1];
      var details = row[2];
      var legacyReply = time === item.replied && label === '主管回覆' && item.response;
      return [time, label, details || (legacyReply ? [['回覆內容', item.response]] : [])];
    });
  }

  function selectedCase() {
    return cases.filter(function (item) { return item.id === selectedId; })[0];
  }

  function openDetails(item) {
    var status = stateOf(item);
    selectedId = item.id;
    var returned = item.returned;
    var statusText = flowOf(item).node;
    var internal = typeOf(item) === 'internal';
    var facts = [
      ['媒合編號', item.match], ['案件狀態', statusText],
      ['客訴類型', TYPES[typeOf(item)]], ['代管業務', item.agent],
      ['地址', item.address], ['處所', item.office],
      ['縣市／期數', internal ? '—' : item.city + '・' + item.phase + ' 期'], ['隸屬公會／主管機關', internal ? '—' : authorityOf(item)],
      ['處所負責主管', item.supervisor || '—'],
      ['回覆公會時間', internal ? '—' : (item.guildReplied ? displayTime(item.guildReplied) : (status === 'replied' ? '尚未回覆公會' : '—'))],
      ['LINE 通知處長', item.lineNotice ? displayTime(item.lineNotice.time) + '　' + item.lineNotice.text : '尚未通知'],
      ['建檔時間', displayTime(item.created)], ['首次轉送日期時間', displayTime(item.forwarded)],
      ['首次回覆期限', displayTime(item.deadline)], ['結案時間', displayTime(item.closed)]
    ];
    if (returned) {
      facts.push(
        ['最近一次退件轉送時間', displayTime(returned.time)], ['補件回覆期限', displayTime(returned.deadline)],
        ['退件收件處主管', returned.supervisor], ['退件收件區協理', returned.director]
      );
    }
    if ((item.returns || []).length) facts.push(['公會退件次數', String(item.returns.length)]);
    if ((item.closedLog || []).length) facts.push(['曾結案後重新開啟', item.closedLog.length + ' 次']);
    var fields = facts.map(function (f) {
      return '<div><dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd></div>';
    }).join('');
    /* 時間軸：處理歷程（含轉派、退件、卡住原因、結案、LINE 通知）＋主管回覆的修改／恢復版本，依時間排序；預設收合 */
    var active = ['waiting', 'returned', 'overdue'].indexOf(status) >= 0;
    var replyLabel = returned ? '補件回覆' : '主管回覆';
    var role = rolesFor(item);
    /* T-223：role 是 { demo, admin, supervisor } 物件；與 actionsFor 的 replyOpen 一致（主管，或行政已按「代主管登錄回覆」） */
    var replyVisible = active && (role.supervisor || proxyOpen[item.id]);
    var replyForm = replyVisible
      ? '<form class="cd-block" id="cd-replyForm"><h4>' + (role.admin && !role.supervisor ? '代主管登錄回覆' : '回覆這個案件') + '</h4>' +
        '<p class="cd-helper">寫完按下方「送出正式回覆（交回行政）」或「只回報進度」。每一次回覆都會保留，之後可以修改，原文不會被蓋掉。</p>' +
        '<label class="cd-field">' + replyLabel +
        '內容<textarea class="cd-control" name="response" required></textarea></label>' +
        '<label class="cd-field">附件（選填，圖片／PDF／Word／Excel，最多 ' + FILE_COUNT + ' 個、每個 10 MB）' +
        '<input class="cd-control" id="cd-replyFiles" name="files" type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"></label></form>'
      : '';
    $('detailBody').innerHTML = flowHtml(item) +
      '<div class="cd-block"><h4>案件資料</h4><dl class="cd-grid">' + fields + '</dl></div>' +
      '<div class="cd-block"><h4>客訴內容</h4><p class="cd-copy">' + esc(item.description) + '</p></div>' +
      repliesHtml(item) + attachmentsHtml(item) + replyForm +
      timelineHtml(item);
    $('detailActions').innerHTML = actionsHtml(item);
    if (!$('detailDialog').open) $('detailDialog').showModal();
    checkProgressClamp();
  }

  /* T-223：進度回報預設兩行截斷；實際超過兩行（或還量不到高度但文字較長）才顯示「展開全文」 */
  function checkProgressClamp() {
    var text = $('progressText');
    var btn = document.querySelector('#cd-detailBody [data-cd-toggle-progress]');
    if (!text || !btn) return;
    var long = text.clientHeight
      ? text.scrollHeight > text.clientHeight + 1
      : String(text.textContent || '').length > 60;
    btn.hidden = !long;
  }
  function toggleProgress(btn) {
    var text = $('progressText');
    if (!text) return;
    var expand = btn.getAttribute('aria-expanded') !== 'true';
    text.classList.toggle('cd-clamp-2', !expand);
    btn.setAttribute('aria-expanded', expand ? 'true' : 'false');
    btn.textContent = expand ? '收合' : '展開全文';
  }

  /* T-223：底部「更多」選單（行內展開面板） */
  function moreOpen() {
    var menu = $('moreMenu');
    return !!(menu && !menu.hidden);
  }
  function setMore(open, focusToggle) {
    var menu = $('moreMenu');
    var toggle = $('moreToggle');
    if (!menu || !toggle) return;
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.textContent = open ? '更多 ▴' : '更多 ▾';
    if (open && typeof menu.scrollIntoView === 'function') menu.scrollIntoView({ block: 'nearest' });
    if (focusToggle) toggle.focus();
  }

  function updateDetails(item, changes, action, details, time) {
    time = time || taipeiTime();
    var updated = Object.assign({}, item, changes, {
      history: caseHistory(item).concat([[time, action, withActor(details)]])
    });
    var ok = saveItem(updated);
    render();
    openDetails(updated);
    if (ok) notify(action + '已儲存');
  }

  function showReturnForm(item) {
    var form = $('returnForm');
    form.reset();
    Array.prototype.forEach.call(form.elements, function (el) { if (el.setCustomValidity) el.setCustomValidity(''); });
    var reopening = stateOf(item) === 'closed';
    $('returnTitle').textContent = reopening ? '公會再次退件，重新開啟案件' : '公會退件，退回主管補件';
    $('returnReopenNote').hidden = !reopening;
    form.elements.namedItem('supervisor').value = (item.returned && item.returned.supervisor) || item.supervisor || '';
    form.elements.namedItem('director').value = (item.returned && item.returned.director) || '區協理';
    $('returnDialog').showModal();
  }

  function submitReturn(event) {
    event.preventDefault();
    var item = selectedCase();
    var before = item ? stateOf(item) : '';
    if (!item || (before !== 'replied' && before !== 'closed') || typeOf(item) === 'internal') return;
    var reopen = before === 'closed';
    var f = event.target.elements;
    var time = taipeiTime();
    var returned = {
      time: time,
      by: actorName(),
      reopened: reopen,
      reason: f.namedItem('reason').value.trim(),
      supervisor: f.namedItem('supervisor').value.trim(),
      director: f.namedItem('director').value.trim(),
      deadline: f.namedItem('deadline').value
    };
    var checks = [['reason', '請輸入公會退件原因。'], ['supervisor', '請填寫處主管。'], ['director', '請填寫區協理。']];
    for (var i = 0; i < checks.length; i++) {
      if (!returned[checks[i][0]]) return showFieldError(f.namedItem(checks[i][0]), checks[i][1]);
    }
    if (returned.deadline <= time) return showFieldError(f.namedItem('deadline'), '補件期限須晚於目前的轉送時間。');
    $('returnDialog').close();
    /* returned＝目前這一輪；returns＝歷次退件完整紀錄（不會被覆蓋） */
    var changes = {
      returned: returned, replied: '', response: '', guildReplied: '',
      returns: (item.returns || []).concat([Object.assign({ round: (item.returns || []).length + 1, guildRepliedBefore: item.guildReplied || '' }, returned)])
    };
    if (reopen) {
      changes.closed = '';
      changes.closedLog = (item.closedLog || []).concat([{ closed: item.closed, reopened: time, by: returned.by, reason: returned.reason }]);
    }
    updateDetails(item, changes, reopen ? '行政重新開啟：公會再次退件並轉送' : '行政記錄公會退件並轉送', [
      ['公會退件原因', returned.reason],
      ['退件收件人', '處主管：' + returned.supervisor + ' ／ 區協理：' + returned.director],
      ['補件回覆期限', displayTime(returned.deadline)]
    ].concat(reopen ? [['原結案時間', displayTime(item.closed)], ['第幾次退件', String(changes.returns.length)]] : []), time);
    notifyHandoff(item.id, 'return', [returned.supervisor, returned.director].filter(Boolean).join('、'));
  }

  function submitDecision(event) {
    event.preventDefault();
    var item = selectedCase();
    if (!item || stateOf(item) !== 'replied') return;
    var close = !event.submitter || event.submitter.value === 'yes';
    if (!close) { $('decisionDialog').close(); return; }
    var note = event.target.elements.namedItem('note').value.trim();
    var time = taipeiTime();
    $('decisionDialog').close();
    var details = [['是否結案', close ? '是' : '否']];
    if (close && typeOf(item) !== 'internal') details.push(['回覆公會時間', item.guildReplied ? displayTime(item.guildReplied) : '未記錄']);
    if (note) details.push(['備註', note]);
    updateDetails(item, close ? { closed: time } : {}, close ? '行政確認結案' : '行政選擇暫不結案', details, time);
  }

  function submitReply(event) {
    if (event.target.id !== 'cd-replyForm') return;
    event.preventDefault();
    var item = selectedCase();
    if (!item || ['waiting', 'overdue', 'returned'].indexOf(stateOf(item)) < 0) return;
    var el = event.target.elements.namedItem('response');
    var message = el.value.trim();
    if (!message) return showFieldError(el, '請輸入回覆內容。');
    var kind = event.submitter && event.submitter.value === 'progress' ? 'progress' : 'final';
    var action = kind === 'progress' ? '主管回報進度（案件仍待主管回覆）'
      : (item.returned ? '處主管補件正式回覆（交回行政）' : '主管正式回覆（交回行政）');
    var AR = global.ComplaintAiReview;
    var auth = authReady();
    /* 送出前先請 AI 對照客訴內容檢查有沒有回答到核心；沒有 AI 檢查模組或沒登入（本機示範）就直接送出 */
    var files = selectedFiles();
    var fileErr = checkFiles(files);
    if (fileErr) return showFieldError(document.getElementById('cd-replyFiles'), fileErr);
    if (kind === 'final' && !confirmAction('送出正式回覆？\n\n送出後案件交回行政處理' + (AR && auth && !isDemoId(item.id) ? '（會先經 AI 檢查有沒有回答到重點）' : '') + '。之後仍可修改，原文會保留。')) return;
    /* 進度回報不需要 AI 檢查（不是最終答覆） */
    if (kind === 'progress' || !AR || !auth || isDemoId(item.id)) {
      if (replyChecking) return;
      replyChecking = true;
      return finishReply(item, message, null, files, action, undefined, kind).then(function () { replyChecking = false; }, function () { replyChecking = false; });
    }
    if (replyChecking) return;
    replyChecking = true;
    var complaint = item.description || '';
    if (item.returned && item.returned.reason) complaint += '\n\n【公會退件原因】' + item.returned.reason;
    AR.run({
      complaint: complaint,
      reply: message,
      context: (TYPES[typeOf(item)] || '') + (item.office ? '／' + item.office : ''),
      token: auth.getToken(),
      mount: document.getElementById('page-complaint-desk') || document.body
    }).then(function (res) {
      replyChecking = false;
      if (res && res.applied) { el.value = res.applied; el.focus(); notify('已套用 AI 建議版本，請把「（請補充：…）」換成實際內容後再送出。'); return; }
      if (!res || !res.send) return;
      var current = selectedCase() || item;
      var finalText = res.text || message;
      var rv = res.review;
      replyChecking = true;
      return finishReply(current, finalText, rv, files, action, message, 'final').then(function () { replyChecking = false; }, function () { replyChecking = false; });
    }).catch(function () { replyChecking = false; });
  }

  /* 上傳附件（有的話）→ 寫入回覆。附件上傳失敗就整筆不送出，讓主管重試或移除附件 */
  async function finishReply(current, finalText, rv, files, action, original, kind) {
    kind = kind === 'progress' ? 'progress' : 'final';
    var uploaded;
    try {
      if (files.length) notify('正在上傳 ' + files.length + ' 個附件…');
      uploaded = await uploadFiles(current, files);
    } catch (e) {
      notify('⚠️ ' + ((e && e.message) || '附件上傳失敗') + ' 回覆尚未送出。');
      return;
    }
    {
      var time = taipeiTime();
      var message = original == null ? finalText : original;
      var details = [['回覆內容', finalText]];
      if (uploaded.length) details.push(['附件', uploaded.map(function (a) { return a.name; }).join('、')]);
      if (rv) {
        var label = { polished: '用 AI 潤飾版', 'polished-edited': '用 AI 潤飾版（再修改）', original: '用原文', override: '未回答到重點，主管確認後照原文送出', skipped: '未等 AI 檢查，照原文送出' }[rv.choice] || '';
        details.push(['AI 檢查', (rv.answered === true ? '有回答到核心' : rv.answered === false ? '未回答到核心' : 'AI 檢查未完成') + (label ? '；' + label : '')]);
        if (rv.choice === 'polished' || rv.choice === 'polished-edited' || rv.choice === 'override') {
          if (finalText !== message) details.push(['原文', message]);
        }
      }
      var round = (current.returns || []).length;
      var me = actorName();
      var reply = {
        id: uid(), kind: kind, round: round, by: me, time: time, onBehalf: (function () { var rr = rolesFor(current); return rr.admin && !rr.supervisor; })(),
        versions: [{ type: 'original', text: finalText, time: time, by: me }]
      };
      if (uploaded.length) reply.files = uploaded.map(function (a) { return a.name; });
      if (reply.onBehalf) details.push(['行政代登', '是']);
      var changes = kind === 'progress'
        ? { replies: (current.replies || []).concat([reply]), progressAt: time }
        : { response: finalText, replied: time, aiReview: rv || undefined, replies: (current.replies || []).concat([reply]) };
      if (kind === 'final') delete proxyOpen[current.id];
      if (uploaded.length) {
        changes.attachments = (current.attachments || []).concat(uploaded.map(function (a) { return Object.assign({ round: round }, a); }));
      }
      updateDetails(current, changes, action, details, time);
      if (kind === 'final') notifyHandoff(current.id, 'reply-final', '行政' + (fillerOf(current) ? '（' + fillerOf(current) + '）' : ''));
    }
  }

  /* ---------- 掛載與事件 ---------- */
  function mount() {
    var root = document.getElementById('cd-root');
    if (!root || mounted) return !!mounted;
    root.innerHTML = skeleton();
    mounted = true;

    $('ruleRows').innerHTML = RULES.map(function (rule) {
      return '<tr><td><strong>' + esc(rule[0]) + '</strong></td><td>' + rule[1].map(function (city) {
        return city === '嘉義市' ? city + '（' + rule[2] + ' 期）' : city;
      }).join('、') + '</td></tr>';
    }).join('');
    $('cityFilter').innerHTML = optionsHtml(CITIES, '全部縣市');
    $('officeFilter').innerHTML = officeOptionsHtml('全部處所');
    $('authorityFilter').innerHTML = optionsHtml(RULES.map(function (r) { return r[0]; }).concat(['待確認']), '全部公會／機關');
    $('typeFilter').innerHTML = '<option value="">全部客訴類型</option>' + Object.keys(TYPES).map(function (key) {
      return '<option value="' + key + '">' + TYPES[key] + '</option>';
    }).join('');
    field('type').innerHTML = '<option value="">請選客訴類型</option>' + Object.keys(TYPES).map(function (key) {
      return '<option value="' + key + '">' + TYPES[key] + '</option>';
    }).join('');
    $('stateFilter').innerHTML = '<option value="">全部狀態</option>' + Object.keys(STATES).map(function (key) {
      return '<option value="' + key + '">' + STATES[key] + '</option>';
    }).join('');
    field('city').innerHTML = optionsHtml(CITIES, '請選縣市');
    field('office').innerHTML = officeOptionsHtml('請選處所');

    $('showRemindPreview').addEventListener('click', openRemindPreview);
    $('remindRun').addEventListener('click', runRemindPreview);
    $('showRules').addEventListener('click', function () { showView(true); });
    $('showCases').addEventListener('click', function () { showView(false); });
    $('newCase').addEventListener('click', function () { openForm(); });
    $('search').addEventListener('input', render);
    var filterNames = ['typeFilter', 'cityFilter', 'officeFilter', 'authorityFilter', 'stateFilter'];
    filterNames.forEach(function (name) { $(name).addEventListener('change', render); });
    $('clear').addEventListener('click', function () {
      $('search').value = '';
      filterNames.forEach(function (name) { $(name).value = ''; });
      render();
    });
    $('stats').addEventListener('click', function (event) {
      var button = event.target.closest('[data-cd-status]');
      if (!button) return;
      $('stateFilter').value = button.getAttribute('data-cd-status');
      render();
    });
    $('caseRows').addEventListener('click', function (event) {
      var demo = event.target.closest('#cd-loadDemo');
      if (demo) {
        if (remote.on) return;
        cases = examples();
        if (persist()) notify('已載入示範案件（資料只在本機）');
        render();
        return;
      }
      var button = event.target.closest('[data-cd-id]');
      if (!button) return;
      var id = button.getAttribute('data-cd-id');
      var item = cases.filter(function (c) { return c.id === id; })[0];
      if (item) openDetails(item);
    });
    root.addEventListener('click', function (event) {
      /* T-223：「更多」選單開關；點選單以外的地方收合 */
      if (event.target.closest('#cd-moreToggle')) setMore(!moreOpen());
      else if (moreOpen() && !event.target.closest('#cd-moreMenu')) setMore(false);
      var progressBtn = event.target.closest('[data-cd-toggle-progress]');
      if (progressBtn) toggleProgress(progressBtn);
      var closing = event.target.closest('[data-cd-close]');
      if (closing) $(closing.getAttribute('data-cd-close')).close();
      if (event.target.id === 'cd-editDraft') {
        $('detailDialog').close();
        openForm(selectedCase());
      }
      if (event.target.id === 'cd-returnCase') showReturnForm(selectedCase());
      if (event.target.id === 'cd-guildReply') { var gc = selectedCase(); if (gc) showGuildForm(gc); }
      if (event.target.id === 'cd-proxyReply') { var pc = selectedCase(); if (pc) { proxyOpen[pc.id] = true; openDetails(pc); var ta = document.querySelector('#cd-replyForm textarea'); if (ta) ta.focus(); } }
      if (event.target.id === 'cd-reassign') { var ac = selectedCase(); if (ac) openReassign(ac); }
      if (event.target.id === 'cd-blocker') {
        var bc = selectedCase();
        if (bc) openTextDialog({ kind: 'blocker', blockerType: bc.blocker && bc.blocker.type }, bc.blocker ? '更新卡住原因' : '標記卡住原因',
          '寫下這個案件為什麼還解決不了、在等誰（例：等房東回覆修繕報價、租客電話聯絡不上）。清單與明細會顯示，並記在流程紀錄。',
          '卡住原因', '儲存卡住原因', bc.blocker ? bc.blocker.text : '');
      }
      if (event.target.id === 'cd-blockerClear') {
        var cc = selectedCase();
        if (cc && cc.blocker && confirmAction('確定卡住原因「' + cc.blocker.text + '」已排除？原因會留在流程紀錄。')) {
          updateDetails(cc, { blocker: null }, '卡住原因已排除', [['原本的原因', cc.blocker.text]]);
        }
      }
      if (event.target.id === 'cd-withdrawReply') { var wc = selectedCase(); if (wc) withdrawReply(wc); }
      var editBtn = event.target.closest('[data-cd-edit-reply]');
      if (editBtn) {
        var ec = selectedCase();
        var er = ec && repliesOf(ec).filter(function (x) { return x.id === editBtn.getAttribute('data-cd-edit-reply'); })[0];
        if (er) openTextDialog({ kind: 'edit', replyId: er.id }, '修改回覆',
          '修改後會顯示新內容；原文與每一次修改都會保留在「看修改紀錄」，也記在流程紀錄。',
          '回覆內容', '儲存修改', replyText(er));
      }
      var restoreBtn = event.target.closest('[data-cd-restore-reply]');
      if (restoreBtn) { var rc = selectedCase(); if (rc) restoreReply(rc, restoreBtn.getAttribute('data-cd-restore-reply')); }
      if (event.target.id === 'cd-renotify') {
        var target = selectedCase();
        if (target && confirmAction('再發一次 LINE 給「' + OD.canonical(target.office) + '」處長，提醒回覆這個客訴？')) {
          event.target.disabled = true;
          notify('正在 LINE 通知處長…');
          runNotify(target.id, 'resend');
        }
      }
      if (event.target.id === 'cd-finishCase') {
        var fc = selectedCase();
        $('decisionGuildNote').hidden = !(fc && typeOf(fc) !== 'internal' && !fc.guildReplied);
        $('decisionForm').reset();
        $('decisionDialog').showModal();
      }
    });
    /* T-223：「更多」展開時按 Esc 只收合選單，不關閉明細視窗；未展開時照原生 Esc 關閉視窗 */
    $('detailDialog').addEventListener('keydown', function (event) {
      if ((event.key === 'Escape' || event.key === 'Esc') && moreOpen()) {
        event.preventDefault();
        event.stopPropagation();
        setMore(false, true);
      }
    }, true);
    $('detailDialog').addEventListener('cancel', function (event) {
      if (moreOpen()) {
        event.preventDefault();
        setMore(false, true);
      }
    });
    $('detailDialog').addEventListener('close', function () { setMore(false); });
    $('detailDialog').addEventListener('submit', submitReply);
    $('textForm').addEventListener('submit', submitText);
    $('reassignForm').addEventListener('submit', submitReassign);
    ['detailDialog', 'returnDialog', 'guildDialog', 'textDialog'].forEach(function (name) {
      $(name).addEventListener('input', function (event) {
        if (event.target.setCustomValidity) event.target.setCustomValidity('');
      });
    });
    $('returnForm').addEventListener('submit', submitReturn);
    $('guildForm').addEventListener('submit', submitGuildReply);
    $('decisionForm').addEventListener('submit', submitDecision);
    $('form').addEventListener('submit', submitCase);
    field('type').addEventListener('change', applyTypeUi);
    field('city').addEventListener('change', updateAuthority);
    field('phase').addEventListener('input', updateAuthority);
    field('office').addEventListener('change', function () {
      field('supervisor').value = defaultSupervisor(field('office').value);
    });
    bindAddrLookup();

    /* 逾期狀態隨時間變化：頁面開著時每分鐘重畫一次 */
    tickTimer = setInterval(function () {
      var page = document.getElementById('page-complaint-desk');
      if (!page || page.classList.contains('hidden')) return;
      var stats = $('stats');
      if (stats && !stats.contains(document.activeElement)) render();
      /* 已連資料庫：每分鐘更新一次別人的新增與後台刪除；有視窗開著（可能正在填）就先不動 */
      if (remote.on && !page.querySelector('dialog[open]')) syncFromServer();
    }, 60000);
    return true;
  }

  function backTarget() {
    var target = '';
    try { target = global.sessionStorage.getItem(BACK_KEY) || ''; } catch (e) { target = ''; }
    /* 從客服專區進來：仍有客服專區權限才回客服專區，否則照原本規則 */
    if (target === 'customer-service') {
      var csOk = global.skyfunAuth && typeof global.skyfunAuth.canEnterCustomerServiceZone === 'function'
        && global.skyfunAuth.canEnterCustomerServiceZone();
      if (csOk) return target;
      target = '';
    }
    if (target !== 'administration' && target !== 'biz-supervisor') {
      target = global.skyfunAuth && typeof global.skyfunAuth.canEnterAdminZone === 'function' && global.skyfunAuth.canEnterAdminZone()
        ? 'administration' : 'biz-supervisor';
    }
    /* 客服部不是從客服專區進來（首頁搜尋、直接開頁、重新整理）：進不去行政／業務主管專區就改回客服專區 */
    var au = global.skyfunAuth;
    if (au && isCsDept() && typeof au.canEnterCustomerServiceZone === 'function' && au.canEnterCustomerServiceZone()) {
      var noAdmin = target === 'administration' && typeof au.canEnterAdminZone === 'function' && !au.canEnterAdminZone();
      var noBiz = target === 'biz-supervisor' && typeof au.canEnterBizSupervisor === 'function' && !au.canEnterBizSupervisor();
      if (noAdmin || noBiz) target = 'customer-service';
    }
    return target;
  }

  function bindBack() {
    var btn = document.getElementById('cd-back-btn');
    if (!btn) return;
    var target = backTarget();
    btn.textContent = target === 'administration' ? '← 返回行政專區'
      : (target === 'customer-service' ? '← 返回客服專區' : '← 返回業務主管專區');
    btn.setAttribute('data-cd-target', target);
    if (!btn.getAttribute('data-cd-bound')) {
      btn.setAttribute('data-cd-bound', '1');
      btn.addEventListener('click', function () {
        if (typeof global.showPage === 'function') global.showPage(btn.getAttribute('data-cd-target') || 'administration');
      });
    }
  }

  function init() {
    if (!mount()) return;
    cases = loadCases();
    showView(false);
    bindBack();
    updateProtoNote();
    render();
    syncFromServer();
  }

  global.complaintDeskInit = init;
})(window);
