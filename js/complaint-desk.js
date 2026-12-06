/**
 * 客訴處理專區（行政專區、業務主管專區共用）
 * 登錄公會通知、轉送處所主管、追蹤回覆期限、公會退件／結案。
 * 操作原型：資料只存在本機瀏覽器 localStorage，不寫入任何遠端資料庫。
 * DOM id 一律加 cd- 前綴；localStorage key：skyfun-complaint-desk-v1
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'skyfun-complaint-desk-v1';
  var BACK_KEY = 'cd-back';

  var CITIES = '新北市 臺北市 宜蘭縣 基隆市 桃園市 新竹縣 新竹市 臺中市 南投縣 彰化縣 嘉義市 嘉義縣 臺南市 高雄市'.split(' ');
  var OFFICES = '北一處 北二處 北三處 北四處 北五處 宜一處 基一處 竹一處 中一處 中二處 中三處 中四處 中五處 中六處 彰一處 嘉一處 南一處 南二處 高一處 高二處'.split(' ');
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
  var STATES = {
    draft: '待轉送',
    waiting: '待主管回覆',
    returned: '退件待補件',
    overdue: '已逾期',
    replied: '已回覆',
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

  function authority(city, phase) {
    if (!city) return '';
    if (city === '嘉義市' && !phase) return '請先輸入期數';
    for (var i = 0; i < RULES.length; i++) {
      var rule = RULES[i];
      if (rule[1].indexOf(city) >= 0 && (city !== '嘉義市' || rule[2] === Number(phase))) return rule[0];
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
    return persist();
  }

  function examples() {
    function make(id, match, city, phase, office, agent, address, description, stage) {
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
        id: id, match: match, city: city, phase: phase, office: office, agent: agent,
        address: address, description: description, created: created, forwarded: forwarded,
        deadline: deadline, replied: replied, closed: closed, supervisor: supervisor,
        history: history, response: response
      };
    }
    return [
      make('cd-demo-1', 'DEMO-B50001', '新北市', 5, '北一處', '陳業務（示範）', '新北市板橋區示範路 10 號', '公會通知承租人反映漏水報修後尚未收到修繕排程，請主管確認處理進度。', 'waiting'),
      make('cd-demo-2', 'DEMO-I40001', '嘉義市', 4, '嘉一處', '林業務（示範）', '嘉義市東區示範路 21 號', '收到嘉義市政府通知，承租人詢問點交後的押金退款進度。', 'overdue'),
      make('cd-demo-3', 'DEMO-I50001', '嘉義市', 5, '嘉一處', '黃業務（示範）', '嘉義市西區示範路 18 號', '臺南公會轉知租金收據資訊有誤，請確認更正方式。', 'draft'),
      make('cd-demo-5', 'DEMO-E50001', '桃園市', 5, '北五處', '吳業務（示範）', '桃園市桃園區示範路 26 號', '公會請公司說明管理費差額，處主管已提供初次回覆。', 'replied'),
      make('cd-demo-4', 'DEMO-A50001', '臺北市', 5, '北二處', '張業務（示範）', '臺北市北投區示範路 35 號', '公會轉知租客對費用結算明細有疑問。', 'closed')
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
          '<p>登錄公會通知、轉送處所主管，追蹤回覆期限。</p>' +
          '<p class="cd-proto">操作原型：案件資料只存在這台電腦的瀏覽器，不會同步給其他人。</p>' +
        '</div><div class="cd-heading-actions">' +
          '<button type="button" class="cd-btn" id="cd-showRules">公會對照</button>' +
          '<button type="button" class="cd-btn cd-primary" id="cd-newCase">＋ 新增客訴</button>' +
        '</div></div>' +
        '<div class="cd-stats" id="cd-stats" aria-label="案件狀態篩選"></div>' +
        '<section class="cd-panel" aria-labelledby="cd-tableTitle">' +
          '<div class="cd-panel-title"><h3 id="cd-tableTitle">客訴案件清單</h3><span class="cd-count" id="cd-resultCount" aria-live="polite"></span></div>' +
          '<div class="cd-filters">' +
            '<input class="cd-control" id="cd-search" type="search" aria-label="搜尋案件" placeholder="搜尋媒合編號、地址或業務">' +
            '<label><span class="cd-sr">縣市</span><select class="cd-control" id="cd-cityFilter"></select></label>' +
            '<label><span class="cd-sr">處所</span><select class="cd-control" id="cd-officeFilter"></select></label>' +
            '<label><span class="cd-sr">公會／主管機關</span><select class="cd-control" id="cd-authorityFilter"></select></label>' +
            '<label><span class="cd-sr">案件狀態</span><select class="cd-control" id="cd-stateFilter"></select></label>' +
            '<button type="button" class="cd-btn" id="cd-clear">清除篩選</button>' +
          '</div>' +
          '<div class="cd-table-wrap"><table><thead><tr>' +
            '<th scope="col">媒合編號／地址</th><th scope="col">處所／代管業務</th><th scope="col">縣市／期數／公會</th>' +
            '<th scope="col">轉送主管</th><th scope="col">回覆期限</th><th scope="col">狀態</th><th scope="col">操作</th>' +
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
          '<label class="cd-field">媒合編號 <input class="cd-control" name="match" placeholder="例：B2M5000001" required></label>' +
          '<label class="cd-field">代管業務 <input class="cd-control" name="agent" required></label>' +
          '<label class="cd-field">縣市 <select class="cd-control" name="city" required></select></label>' +
          '<label class="cd-field">期數 <input class="cd-control" name="phase" type="number" min="1" step="1" placeholder="例：5" required></label>' +
          '<label class="cd-field">處所 <select class="cd-control" name="office" required></select></label>' +
          '<label class="cd-field">隸屬公會／主管機關 <input class="cd-control" name="authorityDisplay" readonly placeholder="依縣市及期數帶入"></label>' +
          '<label class="cd-field cd-full">地址 <input class="cd-control" name="address" required></label>' +
          '<label class="cd-field cd-full">客訴內容 <textarea class="cd-control" name="description" required placeholder="記錄公會通知的客訴事由與待確認事項"></textarea></label>' +
        '</div>' +
        '<div class="cd-block"><h4>轉送主管</h4><div class="cd-grid">' +
          '<label class="cd-field cd-full">處所負責主管 <input class="cd-control" name="supervisor" placeholder="先選擇處所"><span class="cd-helper">依所選處所帶出職稱，可輸入實際主管姓名。</span></label>' +
          '<label class="cd-field">轉送日期時間 <input class="cd-control" name="forwarded" type="datetime-local"></label>' +
          '<label class="cd-field">必須回覆時間 <input class="cd-control" name="deadline" type="datetime-local"><span class="cd-helper">時間採臺灣時間。</span></label>' +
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
        '<div class="cd-dialog-head"><h3 id="cd-returnTitle">公會退件／轉送</h3><button type="button" class="cd-btn cd-close" data-cd-close="returnDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body cd-grid">' +
          '<label class="cd-field cd-full">公會退件原因<textarea class="cd-control" name="reason" required></textarea></label>' +
          '<label class="cd-field">處主管<input class="cd-control" name="supervisor" required></label>' +
          '<label class="cd-field">區協理<input class="cd-control" name="director" required></label>' +
          '<label class="cd-field cd-full">補件回覆期限<input class="cd-control" type="datetime-local" name="deadline" required><span class="cd-helper">時間採臺灣時間。儲存時會記錄轉送時間與兩位收件人。</span></label>' +
        '</div>' +
        '<div class="cd-actions"><button type="button" class="cd-btn" data-cd-close="returnDialog">取消</button>' +
          '<button type="submit" class="cd-btn cd-primary">退件給處主管與區協理</button></div>' +
      '</form></dialog>' +

      '<dialog id="cd-decisionDialog" aria-labelledby="cd-decisionTitle"><form id="cd-decisionForm">' +
        '<div class="cd-dialog-head"><h3 id="cd-decisionTitle">是否結案</h3><button type="button" class="cd-btn cd-close" data-cd-close="decisionDialog" aria-label="關閉">×</button></div>' +
        '<div class="cd-body"><label class="cd-field">結案決定備註（選填）<textarea class="cd-control" name="note"></textarea></label></div>' +
        '<div class="cd-actions"><button type="submit" class="cd-btn" value="no">否，暫不結案</button>' +
          '<button type="submit" class="cd-btn cd-primary" value="yes">是，確認結案</button></div>' +
      '</form></dialog>' +

      '<div class="cd-notice" role="status" id="cd-notice" hidden></div>' +
      '</div>';
  }

  /* ---------- 列表 ---------- */
  function render() {
    if (!mounted) return;
    var now = taipeiTime();
    var entries = cases.map(function (item) {
      return { item: item, status: stateOf(item, now), source: authority(item.city, item.phase) };
    });
    var statusFilter = $('stateFilter').value;
    $('stats').innerHTML = GROUPS.map(function (g) {
      var count = g[0] ? entries.filter(function (e) { return e.status === g[0]; }).length : entries.length;
      return '<button type="button" class="cd-stat" data-cd-status="' + g[0] + '" aria-pressed="' + (statusFilter === g[0]) + '">' +
        '<span class="cd-stat-icon" aria-hidden="true">' + g[2] + '</span>' +
        '<span><b>' + count + '</b><small>' + g[1] + '</small></span></button>';
    }).join('');

    var keyword = $('search').value.trim().toLowerCase();
    var city = $('cityFilter').value;
    var office = $('officeFilter').value;
    var sourceFilter = $('authorityFilter').value;
    var filtered = entries.filter(function (e) {
      var item = e.item;
      return (!statusFilter || e.status === statusFilter) &&
        (!city || item.city === city) && (!office || item.office === office) &&
        (!sourceFilter || e.source === sourceFilter) &&
        (!keyword || [item.match, item.address, item.agent].some(function (v) {
          return String(v || '').toLowerCase().indexOf(keyword) >= 0;
        }));
    });
    $('resultCount').textContent = filtered.length + ' 件案件';

    var rows = filtered.map(function (e) {
      var item = e.item;
      var label = e.status === 'overdue' && item.returned ? '補件逾期' : STATES[e.status];
      return '<tr>' +
        '<td><strong>' + esc(item.match) + '</strong><small>' + esc(item.address) + '</small></td>' +
        '<td class="cd-nowrap">' + esc(item.office) + '<small>' + esc(item.agent) + '</small></td>' +
        '<td class="cd-nowrap">' + esc(item.city) + '・' + esc(item.phase) + ' 期<small>' + esc(e.source) + '</small></td>' +
        '<td class="cd-nowrap">' + (item.forwarded ? esc(item.supervisor) + '<small>' + displayTime(item.forwarded) + '</small>' : '—') + '</td>' +
        '<td class="cd-nowrap">' + displayTime(item.returned ? item.returned.deadline : item.deadline) + '</td>' +
        '<td><span class="cd-badge cd-' + e.status + '">' + label + '</span></td>' +
        '<td><button type="button" class="cd-link" data-cd-id="' + esc(item.id) + '">查看</button></td>' +
        '</tr>';
    }).join('');

    var empty = '<tr><td class="cd-empty" colspan="7">' +
      (cases.length ? '沒有符合條件的案件' :
        '目前沒有客訴案件。可按「＋ 新增客訴」登錄，或 <button type="button" class="cd-link" id="cd-loadDemo">載入示範案件</button> 先試跑流程。') +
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

  function openForm(item) {
    editing = item || null;
    $('form').reset();
    $('formError').hidden = true;
    $('formTitle').textContent = item ? '編輯待轉送客訴' : '新增客訴';
    ['match', 'city', 'phase', 'office', 'agent', 'address', 'description', 'supervisor', 'deadline'].forEach(function (name) {
      field(name).value = (item && item[name]) || '';
    });
    field('forwarded').value = taipeiTime();
    updateAuthority();
    $('formDialog').showModal();
    field('match').focus();
  }

  function submitCase(event) {
    event.preventDefault();
    $('formError').hidden = true;
    var forward = event.submitter && event.submitter.value === 'forward';
    function read(name) { return field(name).value.trim(); }
    var item = {
      id: editing ? editing.id : uid(),
      history: editing ? editing.history.slice() : [],
      created: editing ? editing.created : taipeiTime(),
      supervisor: read('supervisor'),
      forwarded: forward ? read('forwarded') : '',
      deadline: read('deadline'),
      phase: Number(read('phase'))
    };
    ['match', 'city', 'office', 'agent', 'address', 'description'].forEach(function (name) { item[name] = read(name); });
    var error = '';
    if (!item.match || !item.agent || !item.address || !item.description) {
      error = '請完整填寫媒合編號、代管業務、地址及客訴內容。';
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
    item.history.push([taipeiTime(), editing ? '行政更新待轉送案件' : '行政建檔', []]);
    if (forward) {
      item.history.push([item.forwarded, '行政轉送給 ' + item.supervisor, [['首次回覆期限', displayTime(item.deadline)]]]);
    }
    var ok = saveItem(item);
    $('formDialog').close();
    render();
    if (ok) notify(forward ? '已記錄轉送及回覆期限' : '已儲存待轉送案件');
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
    var statusText = status === 'overdue' && returned ? '補件逾期' : STATES[status];
    var facts = [
      ['媒合編號', item.match], ['案件狀態', statusText],
      ['地址', item.address], ['代管業務', item.agent],
      ['縣市／期數', item.city + '・' + item.phase + ' 期'], ['隸屬公會／主管機關', authority(item.city, item.phase)],
      ['處所', item.office], ['處所負責主管', item.supervisor || '—'],
      ['建檔時間', displayTime(item.created)], ['首次轉送日期時間', displayTime(item.forwarded)],
      ['首次回覆期限', displayTime(item.deadline)], ['結案時間', displayTime(item.closed)]
    ];
    if (returned) {
      facts.push(
        ['最近一次退件轉送時間', displayTime(returned.time)], ['補件回覆期限', displayTime(returned.deadline)],
        ['退件收件處主管', returned.supervisor], ['退件收件區協理', returned.director]
      );
    }
    var fields = facts.map(function (f) {
      return '<div><dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd></div>';
    }).join('');
    var log = caseHistory(item).map(function (row) {
      var messages = row[2].map(function (d) {
        return '<div class="cd-history-message"><strong>' + esc(d[0]) + '</strong><p>' + esc(d[1]) + '</p></div>';
      }).join('');
      return '<li><strong>' + esc(row[1]) + '</strong><time>' + displayTime(row[0]) + '</time>' + messages + '</li>';
    }).join('');
    var active = ['waiting', 'returned', 'overdue'].indexOf(status) >= 0;
    var replyLabel = returned ? '補件回覆' : '主管回覆';
    var replyForm = active
      ? '<form class="cd-block" id="cd-replyForm"><label class="cd-field">' + replyLabel +
        '內容<textarea class="cd-control" name="response" required></textarea></label></form>'
      : '';
    $('detailBody').innerHTML = '<dl class="cd-grid">' + fields + '</dl>' +
      '<div class="cd-block"><h4>客訴內容</h4><p class="cd-copy">' + esc(item.description) + '</p></div>' +
      '<div class="cd-block"><h4>處理歷程</h4><ol class="cd-history">' + log + '</ol></div>' + replyForm;
    var actions = ['<button type="button" class="cd-btn" data-cd-close="detailDialog">關閉</button>'];
    if (status === 'draft') actions.push('<button type="button" class="cd-btn cd-primary" id="cd-editDraft">編輯／轉送主管</button>');
    if (active) actions.push('<button type="submit" class="cd-btn cd-primary" form="cd-replyForm">儲存' + replyLabel + '</button>');
    if (status === 'replied') {
      actions.push(
        '<button type="button" class="cd-btn" id="cd-returnCase">公會退件／轉送</button>',
        '<button type="button" class="cd-btn cd-primary" id="cd-finishCase">是否結案</button>'
      );
    }
    $('detailActions').innerHTML = actions.join('');
    if (!$('detailDialog').open) $('detailDialog').showModal();
  }

  function updateDetails(item, changes, action, details, time) {
    time = time || taipeiTime();
    var updated = Object.assign({}, item, changes, {
      history: caseHistory(item).concat([[time, action, details || []]])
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
    form.elements.namedItem('supervisor').value = (item.returned && item.returned.supervisor) || item.supervisor || '';
    form.elements.namedItem('director').value = (item.returned && item.returned.director) || '區協理';
    $('returnDialog').showModal();
  }

  function submitReturn(event) {
    event.preventDefault();
    var item = selectedCase();
    if (!item || stateOf(item) !== 'replied') return;
    var f = event.target.elements;
    var time = taipeiTime();
    var returned = {
      time: time,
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
    updateDetails(item, { returned: returned, replied: '', response: '' }, '行政記錄公會退件並轉送', [
      ['公會退件原因', returned.reason],
      ['退件收件人', '處主管：' + returned.supervisor + ' ／ 區協理：' + returned.director],
      ['補件回覆期限', displayTime(returned.deadline)]
    ], time);
  }

  function submitDecision(event) {
    event.preventDefault();
    var item = selectedCase();
    if (!item || stateOf(item) !== 'replied') return;
    var close = event.submitter && event.submitter.value === 'yes';
    var note = event.target.elements.namedItem('note').value.trim();
    var time = taipeiTime();
    $('decisionDialog').close();
    var details = [['是否結案', close ? '是' : '否']];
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
    var time = taipeiTime();
    updateDetails(item, { response: message, replied: time }, item.returned ? '處主管補件回覆' : '主管回覆',
      [['回覆內容', message]], time);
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
    $('officeFilter').innerHTML = optionsHtml(OFFICES, '全部處所');
    $('authorityFilter').innerHTML = optionsHtml(RULES.map(function (r) { return r[0]; }).concat(['待確認']), '全部公會／機關');
    $('stateFilter').innerHTML = '<option value="">全部狀態</option>' + Object.keys(STATES).map(function (key) {
      return '<option value="' + key + '">' + STATES[key] + '</option>';
    }).join('');
    field('city').innerHTML = optionsHtml(CITIES, '請選縣市');
    field('office').innerHTML = optionsHtml(OFFICES, '請選處所');

    $('showRules').addEventListener('click', function () { showView(true); });
    $('showCases').addEventListener('click', function () { showView(false); });
    $('newCase').addEventListener('click', function () { openForm(); });
    $('search').addEventListener('input', render);
    var filterNames = ['cityFilter', 'officeFilter', 'authorityFilter', 'stateFilter'];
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
      var closing = event.target.closest('[data-cd-close]');
      if (closing) $(closing.getAttribute('data-cd-close')).close();
      if (event.target.id === 'cd-editDraft') {
        $('detailDialog').close();
        openForm(selectedCase());
      }
      if (event.target.id === 'cd-returnCase') showReturnForm(selectedCase());
      if (event.target.id === 'cd-finishCase') {
        $('decisionForm').reset();
        $('decisionDialog').showModal();
      }
    });
    $('detailDialog').addEventListener('submit', submitReply);
    ['detailDialog', 'returnDialog'].forEach(function (name) {
      $(name).addEventListener('input', function (event) {
        if (event.target.setCustomValidity) event.target.setCustomValidity('');
      });
    });
    $('returnForm').addEventListener('submit', submitReturn);
    $('decisionForm').addEventListener('submit', submitDecision);
    $('form').addEventListener('submit', submitCase);
    field('city').addEventListener('change', updateAuthority);
    field('phase').addEventListener('input', updateAuthority);
    field('office').addEventListener('change', function () {
      field('supervisor').value = field('office').value ? field('office').value + '負責主管' : '';
    });

    /* 逾期狀態隨時間變化：頁面開著時每分鐘重畫一次 */
    tickTimer = setInterval(function () {
      var page = document.getElementById('page-complaint-desk');
      if (!page || page.classList.contains('hidden')) return;
      var stats = $('stats');
      if (stats && !stats.contains(document.activeElement)) render();
    }, 60000);
    return true;
  }

  function backTarget() {
    var target = '';
    try { target = global.sessionStorage.getItem(BACK_KEY) || ''; } catch (e) { target = ''; }
    if (target !== 'administration' && target !== 'biz-supervisor') {
      target = global.skyfunAuth && typeof global.skyfunAuth.canEnterAdminZone === 'function' && global.skyfunAuth.canEnterAdminZone()
        ? 'administration' : 'biz-supervisor';
    }
    return target;
  }

  function bindBack() {
    var btn = document.getElementById('cd-back-btn');
    if (!btn) return;
    var target = backTarget();
    btn.textContent = target === 'administration' ? '← 返回行政專區' : '← 返回業務主管專區';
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
    render();
  }

  global.complaintDeskInit = init;
})(window);
