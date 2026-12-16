/**
 * 行政計分表｜行政專區（沿用會議計分中心的版面與操作，對象全部是行政人員）
 * 資料獨立：asb_* 資料表／RPC，不碰總經理室的 msb_*。
 * 工具箱小幫手撰寫（Claude Code 額度用盡，由小幫手接手；處長 12/14）。
 */
(function () {
  'use strict';

  const ROOT = '#page-admin-scoreboard';
  const DEFAULT_PROJECT = '一般加減分';

  const state = {
    view: 'dash',
    month: '',
    year: '',
    span: 'month',
    scoreMonth: '',
    people: [],
    projects: [],
    entries: [],
    recordsEntries: [],
    bonusRecords: [],
    editors: [],
    editorQuery: '',
    editId: null,
    busy: false,
    formDirty: false,
    filter: { q: '', projectId: '', from: '', to: '', recordsAligned: true, periodLabel: '' },
    canViewAll: false,
    canEdit: false,
    canManage: false,
    viewerId: '',
    region: '',
    regionMap: null,
    regionState: 'idle',
    q: '',
    expandedPersonId: '',
    entryBonusBaseline: '',
    reloadSeq: 0,
    unavailable: false,
    bound: false
  };

  function $(id) { return document.getElementById(id); }
  function token() {
    try { return window.skyfunAuth?.getToken?.() || ''; } catch (_) { return ''; }
  }
  async function rpc(name, args) {
    if (!window.skyfunAuth?.rpc) throw new Error('請先登入工具箱');
    return window.skyfunAuth.rpc(name, args);
  }
  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function setMsg(text, kind, elId) {
    const el = $(elId || 'asb-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'asb-msg' + (kind ? ' is-' + kind : '');
  }
  /** 資料庫函式還沒建立（SQL 尚未套用）的各種錯誤長相 */
  function isMissingFunction(err) {
    const code = String(err && err.code || '');
    const msg = String(err && err.message || '');
    return code === 'PGRST202' || code === '42883' || code === '404' || code === 'PGRST204'
      || /could not find the function|schema cache|function .* does not exist|asb_[a-z_]+.* does not exist/i.test(msg);
  }
  function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function currentMonth() { return todayStr().slice(0, 7); }
  function fmtDate(d) {
    const s = String(d || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.replace(/-/g, '/') : (s || '—');
  }
  function numOrNull(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function scoreText(v) {
    const n = numOrNull(v);
    if (n == null) return '—';
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  }
  function bonusAmount(v) {
    const n = numOrNull(v);
    if (n == null || n === 0) return null;
    return n;
  }
  function bonusCellHtml(p) {
    const n = bonusAmount(p && p.bonus);
    const status = String((p && p.bonusStatus) || '').trim();
    if (n == null) return '<span class="asb-nil">—</span>';
    const badge = (status === '待發放' || status === '已發放')
      ? ' <span class="asb-chip">' + esc(status) + '</span>' : '';
    return '<span class="asb-bonus">' + esc(n.toLocaleString('zh-TW')) + '</span>' + badge;
  }
  function scoreCellHtml(v) {
    const n = numOrNull(v);
    if (n == null) return '<span class="asb-nil">—</span>';
    return esc(scoreText(v));
  }
  function personTitle(p) { return String((p && (p.title || p.jobTitle)) || '').trim(); }
  function isMine(p) {
    return !!(state.viewerId && p && p.accountId && String(p.accountId) === String(state.viewerId));
  }
  function normName(s) { return String(s || '').replace(/\s+/g, '').trim(); }
  /** 主管 → 行政專員組長 → 行政專員 → 其他 */
  function titleRank(p) {
    const t = personTitle(p);
    if (/組長/.test(t)) return 1;
    if (/主管|經理|部長|協理|副理/.test(t)) return 0;
    if (/專員/.test(t)) return 2;
    return 3;
  }
  function sortPeople(list) {
    return list.slice().sort((a, b) =>
      titleRank(a) - titleRank(b)
      || (numOrNull(a.sort) || 0) - (numOrNull(b.sort) || 0)
      || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant')
      || Number(a.id) - Number(b.id));
  }

  /* ---------- 權限／畫面開關 ---------- */
  function applyAccess() {
    document.querySelectorAll(ROOT + ' .asb-edit-only').forEach((el) => { el.hidden = !state.canEdit; });
    const settingsBtn = document.querySelector(ROOT + ' [data-asb-view="settings"]');
    if (settingsBtn) settingsBtn.hidden = !(state.canEdit || state.canManage);
    const note = $('asb-scope-note');
    if (note) {
      if (!state.unavailable && !state.canViewAll) {
        note.hidden = false;
        note.textContent = '你只能看到自己的分數、獎金與加減分紀錄。';
      } else {
        note.hidden = true;
        note.textContent = '';
      }
    }
    if (!state.canEdit && !state.canManage && state.view === 'settings') setView('dash');
  }
  function showUnavailable(on) {
    state.unavailable = !!on;
    const box = $('asb-unavailable');
    if (box) box.hidden = !on;
    document.querySelectorAll(ROOT + ' [data-asb-panel]').forEach((panel) => {
      panel.style.display = on ? 'none' : '';
    });
    const nav = document.querySelector(ROOT + ' .asb-bar-nav');
    if (nav) nav.style.display = on ? 'none' : '';
    if (on) setMsg('');
  }

  /* ---------- 明細／排名 ---------- */
  function personEntries(personId) {
    const id = String(personId || '');
    const yearMode = state.span === 'year';
    const year = state.year || currentMonth().slice(0, 4);
    const month = state.scoreMonth || state.month || currentMonth();
    const src = (state.entries && state.entries.length) ? state.entries : (state.recordsEntries || []);
    return src.filter((e) => {
      if (String(e.personId) !== id) return false;
      const d = String(e.scoreDate || '');
      if (yearMode) return d.slice(0, 4) === year;
      return !month || d.slice(0, 7) === month;
    }).sort((a, b) => String(b.scoreDate || '').localeCompare(String(a.scoreDate || '')));
  }
  /** 總表分數：有加減分紀錄就用合計，否則用手動月份分數 */
  function personDisplayScore(p) {
    const list = personEntries(p && p.id);
    if (list.length) {
      let sum = 0;
      let any = false;
      list.forEach((e) => {
        const n = numOrNull(e.score);
        if (n == null) return;
        sum += n;
        any = true;
      });
      if (any) return sum;
    }
    return numOrNull(p && p.score);
  }
  function detailRowHtml(p) {
    const list = personEntries(p.id);
    const body = list.length
      ? '<ul class="asb-detail-list">' + list.map((e) => {
        const score = Number(e.score);
        const cls = score > 0 ? 'pos' : (score < 0 ? 'neg' : '');
        return '<li>'
          + '<span class="asb-detail-date">' + esc(fmtDate(e.scoreDate)) + '</span>'
          + '<span class="asb-detail-item">' + esc(e.item || e.projectName || '加減分') + '</span>'
          + '<span class="asb-detail-score ' + cls + '">' + esc(scoreText(e.score)) + '</span>'
          + '<span class="asb-detail-note">' + esc(e.note || '') + '</span>'
          + '</li>';
      }).join('') + '</ul>'
      : '<p class="asb-detail-empty">' + (state.span === 'year' ? '本年度尚無加減分明細' : '本月尚無加減分明細') + '</p>';
    return '<tr class="asb-detail-row" data-asb-detail-for="' + esc(p.id) + '"><td colspan="5"><div class="asb-detail-sheet">' + body + '</div></td></tr>';
  }
  /* 地區：取自行政點數的人事名單 admin_points_staff.region（經既有 admin_points_view，唯讀），以姓名比對 */
  const UNZONED = '未分區';
  const REGION_ORDER = ['大台北', '台北', '新北', '基隆', '宜蘭', '桃園', '新竹', '台中', '彰化', '嘉義', '台南', '高雄'];
  function regionRankOf(r) {
    if (r === UNZONED) return 1000;
    const i = REGION_ORDER.indexOf(r);
    return i < 0 ? 500 : i;
  }
  function personRegion(p) {
    const m = state.regionMap;
    if (!m) return UNZONED;
    return m.get(normName(p && p.name)) || UNZONED;
  }
  function regionActive() {
    return state.span !== 'year' && state.regionState === 'ok' && state.canViewAll;
  }
  async function loadRegions() {
    if (state.regionState === 'ok' || state.regionState === 'loading') return;
    state.regionState = 'loading';
    try {
      const today = todayStr();
      const res = await rpc('admin_points_view', { p_token: token(), p_start: today.slice(0, 8) + '01', p_end: today });
      if (!res || !Array.isArray(res.staff)) throw new Error('地區資料讀不到');
      const map = new Map();
      res.staff.forEach((s) => {
        const key = normName(s && s.name);
        const region = String((s && s.region) || '').trim();
        if (!key || !region) return;
        const active = String(s.status || '') === '在職';
        const prev = map.get(key);
        if (!prev || (active && !prev.active)) map.set(key, { region, active });
      });
      const out = new Map();
      map.forEach((v, k) => out.set(k, v.region));
      state.regionMap = out;
      state.regionState = 'ok';
    } catch (_) {
      state.regionMap = null;
      state.regionState = 'fail';
    }
  }
  function syncRegionSelect() {
    const sel = $('asb-region');
    if (!sel) return;
    const show = regionActive();
    sel.hidden = !show;
    if (!show) return;
    const set = new Set();
    (state.people || []).forEach((p) => set.add(personRegion(p)));
    const regions = [...set].sort((a, b) => regionRankOf(a) - regionRankOf(b) || a.localeCompare(b, 'zh-Hant'));
    if (state.region && !set.has(state.region)) state.region = '';
    sel.innerHTML = '<option value="">全部地區</option>' + regions.map((r) => '<option value="' + esc(r) + '">' + esc(r) + '</option>').join('');
    sel.value = state.region || '';
  }
  function filteredPeople() {
    const q = String(state.q || '').trim().toLowerCase();
    let list = sortPeople(state.people || []);
    if (regionActive() && state.region) list = list.filter((p) => personRegion(p) === state.region);
    if (q) {
      list = list.filter((p) =>
        String(p.name || '').toLowerCase().includes(q) || personTitle(p).toLowerCase().includes(q));
    }
    return list;
  }
  function rankList(people, limit, valueOf) {
    const pick = typeof valueOf === 'function' ? valueOf : personDisplayScore;
    return (people || [])
      .map((p) => ({ p, score: pick(p) }))
      .filter((x) => x.score != null && x.score > 0)
      .sort((a, b) => b.score - a.score || String(a.p.name || '').localeCompare(String(b.p.name || ''), 'zh-Hant'))
      .slice(0, limit);
  }
  function rankCardsHtml(rows, unit) {
    const suffix = unit || '分';
    if (!rows.length) {
      return '<p class="asb-rank-empty">' + (suffix === '元' ? '目前沒有可排名的獎金' : '目前沒有可排名的分數') + '</p>';
    }
    return '<ol class="asb-rank-list">' + rows.map((row, i) => {
      const p = row.p;
      const medal = i === 0 ? 'is-gold' : (i === 1 ? 'is-silver' : (i === 2 ? 'is-bronze' : ''));
      const text = suffix === '元' ? Number(row.score).toLocaleString('zh-TW') : scoreText(row.score);
      return '<li class="asb-rank-card ' + medal + '">'
        + '<span class="asb-rank-no">' + (i + 1) + '</span>'
        + '<div class="asb-rank-meta"><b class="asb-rank-name">' + esc(p.name || '—') + '</b>'
        + '<span class="asb-rank-dept">' + esc(personTitle(p) || '行政管理部') + '</span></div>'
        + '<span class="asb-rank-score">' + esc(text) + ' <small>' + suffix + '</small></span>'
        + '</li>';
    }).join('') + '</ol>';
  }
  function renderRankDash() {
    const box = $('asb-rank-dash');
    if (!box) return;
    const list = filteredPeople();
    const period = state.span === 'year'
      ? ((state.year || currentMonth().slice(0, 4)) + ' 年')
      : ((state.scoreMonth || state.month || currentMonth()) + ' 月');
    box.innerHTML = '<div class="asb-rank-head"><h3 class="asb-rank-title">行政排名儀表板</h3>'
      + '<p class="asb-rank-sub">' + esc(period) + (regionActive() && state.region ? '｜' + esc(state.region) : '') + '｜分數與獎金皆由高到低（僅正數）</p></div>'
      + '<div class="asb-rank-grid asb-rank-grid--admin">'
      + '<article class="asb-rank-col"><h4>行政分數前五</h4>' + rankCardsHtml(rankList(list, 5)) + '</article>'
      + '<article class="asb-rank-col"><h4>行政獎金前五</h4>' + rankCardsHtml(rankList(list, 5, (p) => bonusAmount(p.bonus)), '元') + '</article>'
      + '</div>';
  }
  function peopleRowHtml(p) {
    const title = personTitle(p);
    const open = String(state.expandedPersonId) === String(p.id);
    const yearMode = state.span === 'year';
    const edit = state.canEdit;
    const marks = [
      isMine(p) ? '<span class="asb-you">你</span>' : '',
      open ? '<span class="asb-chip asb-chip--on">明細</span>' : ''
    ].filter(Boolean).join(' ');
    const showScore = personDisplayScore(p);
    const scoreCell = yearMode
      ? scoreCellHtml(showScore)
      : '<button type="button" class="asb-cell-btn" data-asb-score-person="' + esc(p.id) + '" ' + (edit ? '' : 'disabled') + '>' + scoreCellHtml(showScore) + '</button>';
    const bonusCell = yearMode
      ? bonusCellHtml(p)
      : '<button type="button" class="asb-cell-btn" data-asb-score-person="' + esc(p.id) + '" ' + (edit ? '' : 'disabled') + '>' + bonusCellHtml(p) + '</button>';
    const acts = edit
      ? '<td class="act"><button type="button" class="asb-act-btn is-plus" data-asb-add="' + esc(p.id) + '">加減分</button></td>'
      : '<td class="act"></td>';
    const main = '<tr class="asb-person-row' + (open ? ' is-open' : '') + '" data-asb-expand="' + esc(p.id) + '" tabindex="0">'
      + '<td class="asb-title-cell">' + esc(title || '—') + '</td>'
      + '<td><span class="asb-name">' + esc(p.name) + '</span> ' + marks + '</td>'
      + '<td class="num">' + scoreCell + '</td>'
      + '<td class="num">' + bonusCell + '</td>'
      + acts + '</tr>';
    return open ? main + detailRowHtml(p) : main;
  }
  function renderPeopleTable() {
    const host = $('asb-people');
    const note = $('asb-score-month-note');
    if (!host) return;
    const month = state.scoreMonth || state.month || currentMonth();
    if (note) {
      note.textContent = state.span === 'year'
        ? ('分數為 ' + (state.year || month.slice(0, 4)) + ' 年加減分合計；獎金為各月加總。')
        : ('分數為 ' + month + ' 加減分合計（無紀錄時顯示手動分數）；獎金為手動輸入。');
    }
    syncRegionSelect();
    renderRankDash();
    const list = filteredPeople();
    const table = (rows) => '<div class="asb-table-wrap"><table class="asb-table">'
      + '<colgroup><col class="asb-col-title"><col class="asb-col-name"><col class="asb-col-score"><col class="asb-col-bonus"><col class="asb-col-act"></colgroup>'
      + '<thead><tr><th>職別</th><th>姓名</th><th class="num">分數</th><th class="num">獎金</th><th class="act"></th></tr></thead>'
      + '<tbody>' + (rows.length ? rows.map(peopleRowHtml).join('') : '<tr><td colspan="5" class="asb-empty">尚無人員</td></tr>') + '</tbody>'
      + '</table></div>';
    if (regionActive() && list.length) {
      const groups = new Map();
      list.forEach((p) => {
        const r = personRegion(p);
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(p);
      });
      const regions = [...groups.keys()].sort((a, b) => regionRankOf(a) - regionRankOf(b) || a.localeCompare(b, 'zh-Hant'));
      host.innerHTML = '<div class="asb-zones">' + regions.map((r) =>
        '<section class="asb-zone' + (r === UNZONED ? ' asb-zone--none' : '') + '" data-asb-region="' + esc(r) + '">'
        + '<div class="asb-zone-head"><h3 class="asb-zone-title">' + esc(r) + '</h3><span class="asb-zone-meta">' + groups.get(r).length + ' 人</span></div>'
        + table(groups.get(r)) + '</section>').join('') + '</div>';
      return;
    }
    host.innerHTML = table(list);
  }

  /* ---------- 紀錄頁 ---------- */
  function bonusRecordRows() {
    return (state.bonusRecords || []).map((r) => {
      const period = String(r.periodMonth || '').slice(0, 7);
      const updated = String(r.updatedAt || '').slice(0, 10);
      return {
        kind: 'bonus', id: 'b-' + r.id, monthScoreId: r.id,
        scoreDate: updated || (period ? period + '-01' : ''), periodMonth: period,
        personId: r.personId, personName: r.personName || '',
        projectId: '', projectName: '當月獎金', item: '獎金', score: null,
        bonus: r.bonus, bonusStatus: r.bonusStatus || '', note: r.note || ''
      };
    });
  }
  function allRecordRows() {
    const scores = (state.recordsEntries || []).map((e) => Object.assign({}, e, { kind: 'score', bonus: null }));
    return scores.concat(bonusRecordRows()).sort((a, b) =>
      String(b.scoreDate || '').localeCompare(String(a.scoreDate || '')) || String(b.id).localeCompare(String(a.id)));
  }
  function periodBounds(monthOrYear) {
    const raw = String(monthOrYear || '').trim();
    if (/^\d{4}-\d{2}$/.test(raw)) {
      const y = Number(raw.slice(0, 4));
      const m = Number(raw.slice(5, 7));
      const last = new Date(y, m, 0).getDate();
      return { from: raw + '-01', to: raw + '-' + String(last).padStart(2, '0'), label: raw.replace('-', '年') + '月' };
    }
    if (/^\d{4}$/.test(raw)) return { from: raw + '-01-01', to: raw + '-12-31', label: raw + '年' };
    return null;
  }
  function syncRecordsPeriodFilter() {
    const key = state.span === 'year'
      ? (state.year || currentMonth().slice(0, 4))
      : (state.scoreMonth || state.month || currentMonth());
    const b = periodBounds(key);
    if (!b) return;
    state.filter.from = b.from;
    state.filter.to = b.to;
    state.filter.recordsAligned = true;
    state.filter.periodLabel = b.label;
    if ($('asb-date-from')) $('asb-date-from').value = b.from;
    if ($('asb-date-to')) $('asb-date-to').value = b.to;
  }
  function filteredRecords() {
    const q = String(state.filter.q || '').trim().toLowerCase();
    const from = String(state.filter.from || '').slice(0, 10);
    const to = String(state.filter.to || '').slice(0, 10);
    const fromM = from.slice(0, 7);
    const toM = to.slice(0, 7);
    return allRecordRows().filter((e) => {
      if (state.filter.projectId) {
        if (e.kind === 'bonus') return false;
        if (String(e.projectId) !== String(state.filter.projectId)) return false;
      }
      if (e.kind === 'bonus') {
        const pm = String(e.periodMonth || '').slice(0, 7);
        if (fromM && pm && pm < fromM) return false;
        if (toM && pm && pm > toM) return false;
      } else {
        const d = String(e.scoreDate || '').slice(0, 10);
        if (from && d && d < from) return false;
        if (to && d && d > to) return false;
      }
      if (!q) return true;
      return [e.personName, e.projectName, e.item, e.note, e.bonus, e.bonusStatus, e.periodMonth].join(' ').toLowerCase().includes(q);
    });
  }
  function renderRecords() {
    const table = $('asb-all-table');
    if (!table) return;
    const list = filteredRecords();
    if ($('asb-records-count')) {
      const align = state.filter.recordsAligned && state.filter.periodLabel
        ? '（對齊總表 ' + state.filter.periodLabel + '）'
        : ((state.filter.from || state.filter.to) ? '（已套用日期篩選）' : '（全部月份）');
      $('asb-records-count').textContent = '共 ' + list.length + ' 筆' + align;
    }
    const edit = state.canEdit;
    table.innerHTML = '<thead><tr><th>日期</th><th>人員</th><th>專案</th><th>項目</th><th class="num">分數</th><th class="num">獎金</th><th>備註</th>' + (edit ? '<th></th>' : '') + '</tr></thead><tbody>'
      + (list.length ? list.map((e) => {
        const isBonus = e.kind === 'bonus';
        const score = Number(e.score);
        const cls = !isBonus && score > 0 ? 'pos' : (!isBonus && score < 0 ? 'neg' : '');
        const bonusTxt = bonusAmount(e.bonus) != null
          ? (Number(e.bonus).toLocaleString('zh-TW') + (e.bonusStatus ? '（' + e.bonusStatus + '）' : ''))
          : '—';
        const acts = edit
          ? (isBonus
            ? '<td class="act"><button type="button" class="asb-link" data-asb-score-person="' + esc(e.personId) + '">編獎金</button></td>'
            : '<td class="act"><button type="button" class="asb-link" data-asb-edit="' + esc(e.id) + '">編</button> <button type="button" class="asb-link" data-asb-del="' + esc(e.id) + '">刪</button></td>')
          : '';
        return '<tr>'
          + '<td>' + esc(isBonus && e.periodMonth ? e.periodMonth.replace('-', '/') : fmtDate(e.scoreDate)) + '</td>'
          + '<td>' + esc(e.personName) + '</td><td>' + esc(e.projectName) + '</td><td>' + esc(e.item) + '</td>'
          + '<td class="num ' + cls + '">' + (isBonus ? '—' : esc(scoreText(e.score))) + '</td>'
          + '<td class="num">' + esc(bonusTxt) + '</td><td>' + esc(e.note || '') + '</td>' + acts + '</tr>';
      }).join('') : '<tr><td colspan="8" class="asb-empty">尚無紀錄</td></tr>') + '</tbody>';
  }
  function exportCsv(list) {
    const rows = [['計分日期', '人員', '專案', '加減分項目', '分數', '獎金', '備註']];
    (list || []).forEach((e) => {
      const dateLabel = e.kind === 'bonus' && e.periodMonth ? e.periodMonth : fmtDate(e.scoreDate);
      rows.push([dateLabel, e.personName, e.projectName, e.item, e.kind === 'bonus' ? '' : e.score,
        bonusAmount(e.bonus) != null ? e.bonus : '', e.note || '']);
    });
    const csv = rows.map((r) => r.map((c) => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '行政計分_' + (state.month || 'all') + '.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /* ---------- 設定頁 ---------- */
  function renderSettings() {
    const peopleBox = $('asb-people-list');
    if (peopleBox) {
      const people = sortPeople(state.people || []);
      peopleBox.innerHTML = people.length ? people.map((p) =>
        '<li class="asb-person-item"><div class="asb-list-main"><b>' + esc(p.name) + '</b>'
        + (personTitle(p) ? ' <small>' + esc(personTitle(p)) + '</small>' : '')
        + (p.accountId ? ' <span class="asb-tag asb-tag--sync">已綁帳號</span>' : ' <span class="asb-tag">手動新增</span>')
        + '</div><div class="asb-list-acts">'
        + (p.accountId ? '' : '<button type="button" class="asb-link" data-asb-rename="' + esc(p.id) + '">改名／職別</button>')
        + '<button type="button" class="asb-link asb-link--danger" data-asb-rm-person="' + esc(p.id) + '" data-asb-rm-name="' + esc(p.name) + '">移除</button>'
        + '</div></li>').join('') : '<li class="asb-empty">尚無人員</li>';
    }
    const projBox = $('asb-projects-list');
    if (projBox) {
      projBox.innerHTML = (state.projects || []).length ? state.projects.map((pr) =>
        '<li class="asb-person-item"><div class="asb-list-main"><b>' + esc(pr.name) + '</b>'
        + (pr.name === DEFAULT_PROJECT ? ' <span class="asb-tag">預設</span>' : '') + '</div>'
        + '<div class="asb-list-acts">' + (pr.name === DEFAULT_PROJECT ? ''
          : '<button type="button" class="asb-link asb-link--danger" data-asb-rm-project="' + esc(pr.id) + '" data-asb-rm-name="' + esc(pr.name) + '">移除</button>')
        + '</div></li>').join('') : '<li class="asb-empty">尚無專案</li>';
    }
    renderEditors();
  }
  function editorRows() {
    const q = String(state.editorQuery || '').trim().toLowerCase();
    const all = state.editors || [];
    if (!q) return all.filter((a) => a.on);
    return all.filter((a) => [a.name, a.team, a.title].join(' ').toLowerCase().includes(q));
  }
  function renderEditors() {
    const box = $('asb-editors');
    if (!box) return;
    box.hidden = !state.canManage;
    const list = $('asb-editors-list');
    if (!list || !state.canManage) return;
    const q = String(state.editorQuery || '').trim();
    const rows = editorRows();
    if (!rows.length) {
      list.innerHTML = '<p class="asb-empty">' + (q ? '沒有符合的帳號' : '目前沒有人有加減分權限。搜尋姓名後勾選，才會開啟。') + '</p>';
      return;
    }
    list.innerHTML = rows.map((a) => '<label class="asb-editor-row">'
      + '<input type="checkbox" data-asb-editor="' + esc(a.id) + '" ' + (a.on ? 'checked' : '') + '>'
      + '<span><b>' + esc(a.name || '未命名') + '</b><small>' + esc([a.team, a.title].filter(Boolean).join(' · ') || '未填單位') + '</small></span></label>').join('');
  }
  async function loadEditors() {
    if (!state.canManage) return;
    try {
      const res = await rpc('asb_editors_list', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '權限名單讀不到');
      state.editors = res.accounts || [];
    } catch (err) {
      state.editors = [];
      setMsg(err.message || String(err), 'err');
    }
    renderEditors();
  }
  async function toggleEditor(accountId, on, input) {
    if (!state.canManage || !accountId) return;
    if (input) input.disabled = true;
    try {
      const res = await rpc('asb_editors_set', { p_token: token(), p_account_id: accountId, p_on: !!on });
      if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      const row = state.editors.find((a) => String(a.id) === String(accountId));
      if (row) row.on = !!on;
    } catch (err) {
      if (input) input.checked = !on;
      setMsg(err.message || String(err), 'err');
    } finally {
      if (input) input.disabled = false;
    }
  }
  async function simpleAction(label, fn, okText) {
    if (!state.canEdit) { setMsg('沒有權限' + label, 'err'); return; }
    setMsg(label + '中…');
    try {
      const res = await fn();
      if (!res?.ok) throw new Error(res?.error || (label + '失敗'));
      await reload();
      if (state.view === 'settings') renderSettings();
      setMsg(okText || ('已' + label), 'ok');
    } catch (err) {
      setMsg(err.message || String(err), 'err');
    }
  }

  /* ---------- 選單／彈窗 ---------- */
  function defaultProjectId() {
    const all = state.projects || [];
    const hit = all.find((p) => p.name === DEFAULT_PROJECT) || all.find((p) => /一般|加減分/.test(String(p.name || ''))) || all[0];
    return hit ? String(hit.id) : '';
  }
  function fillSelects(preferPersonId) {
    const people = sortPeople(state.people || []);
    const peopleOpts = people.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + (personTitle(p) ? '（' + esc(personTitle(p)) + '）' : '') + '</option>').join('');
    const projectOpts = (state.projects || []).map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('');
    ['asb-person', 'asb-month-person'].forEach((id) => {
      const el = $(id);
      if (!el) return;
      const keep = preferPersonId != null ? String(preferPersonId) : el.value;
      el.innerHTML = '<option value="">請選擇</option>' + peopleOpts;
      if (keep && [...el.options].some((o) => o.value === keep)) el.value = keep;
    });
    if ($('asb-project')) {
      const keep = $('asb-project').value;
      $('asb-project').innerHTML = projectOpts;
      $('asb-project').value = (keep && [...$('asb-project').options].some((o) => o.value === keep)) ? keep : defaultProjectId();
    }
    if ($('asb-filter-project')) {
      const keep = $('asb-filter-project').value;
      $('asb-filter-project').innerHTML = '<option value="">全部專案</option>' + projectOpts;
      if (keep) $('asb-filter-project').value = keep;
    }
  }
  function setView(view) {
    state.view = view;
    document.querySelectorAll(ROOT + ' [data-asb-view]').forEach((btn) => {
      btn.classList.toggle('is-on', btn.getAttribute('data-asb-view') === view);
    });
    document.querySelectorAll(ROOT + ' [data-asb-panel]').forEach((panel) => {
      panel.hidden = panel.getAttribute('data-asb-panel') !== view;
    });
    if (view === 'settings') void loadEditors();
  }
  function periodFromDate(dateStr) {
    const s = String(dateStr || '').slice(0, 7);
    return /^\d{4}-\d{2}$/.test(s) ? s : (state.scoreMonth || state.month || currentMonth());
  }
  function personMonthBonusValue(personId, periodMonth) {
    const person = (state.people || []).find((p) => String(p.id) === String(personId));
    if (!person) return '';
    const viewMonth = state.scoreMonth || state.month || currentMonth();
    if (periodMonth && periodMonth !== viewMonth) return '';
    const n = bonusAmount(person.bonus);
    return n != null ? String(person.bonus) : '';
  }
  function syncEntryBonusField(personId) {
    const input = $('asb-bonus');
    if (!input) return;
    const period = periodFromDate($('asb-date')?.value);
    const viewMonth = state.scoreMonth || state.month || currentMonth();
    const canEditBonus = state.span !== 'year' && period === viewMonth;
    input.disabled = !canEditBonus;
    input.placeholder = canEditBonus ? '選填，寫入當月獎金' : '請切到該月份後再改獎金';
    if (!canEditBonus) { input.value = ''; state.entryBonusBaseline = ''; return; }
    const val = personMonthBonusValue(personId || $('asb-person')?.value || '', period);
    input.value = val;
    state.entryBonusBaseline = val;
  }
  let formBaseline = '';
  function snapshotForm() {
    return ['asb-person', 'asb-project', 'asb-date', 'asb-score', 'asb-bonus', 'asb-item', 'asb-note']
      .map((id) => String($(id)?.value ?? '')).join('|');
  }
  function markFormClean() { formBaseline = snapshotForm(); state.formDirty = false; }
  function checkDirty() { state.formDirty = snapshotForm() !== formBaseline; return state.formDirty; }
  function openModal(editId, personId, asMinus) {
    const e = editId != null
      ? ((state.recordsEntries || []).find((x) => String(x.id) === String(editId))
        || (state.entries || []).find((x) => String(x.id) === String(editId)))
      : null;
    state.editId = e ? e.id : null;
    fillSelects(personId || (e && e.personId));
    if (e) {
      $('asb-person').value = String(e.personId);
      $('asb-project').value = String(e.projectId || defaultProjectId());
      $('asb-date').value = String(e.scoreDate || '').slice(0, 10);
      $('asb-score').value = String(e.score);
      $('asb-item').value = e.item || '加減分';
      $('asb-note').value = e.note || '';
      $('asb-form-title').textContent = '編輯加減分';
      syncEntryBonusField(e.personId);
    } else {
      $('asb-entry-form')?.reset();
      fillSelects(personId || '');
      $('asb-date').value = todayStr();
      $('asb-item').value = '加減分';
      $('asb-project').value = defaultProjectId();
      if (personId) $('asb-person').value = String(personId);
      if (asMinus) $('asb-score').value = '-';
      $('asb-form-title').textContent = '加減分';
      syncEntryBonusField(personId || '');
    }
    setMsg('', '', 'asb-form-msg');
    const modal = $('asb-modal');
    if (modal) modal.hidden = false;
    markFormClean();
  }
  function closeModal(force) {
    if (!force && checkDirty() && !window.confirm('尚未儲存，確定關閉？')) return false;
    if ($('asb-modal')) $('asb-modal').hidden = true;
    state.editId = null;
    state.formDirty = false;
    return true;
  }
  function openMonthModal(personId) {
    if (!state.canEdit) return;
    fillSelects(personId);
    const person = (state.people || []).find((p) => String(p.id) === String(personId));
    $('asb-month-person').value = person ? String(person.id) : '';
    $('asb-month-period').value = state.scoreMonth && /^\d{4}-\d{2}$/.test(state.scoreMonth) ? state.scoreMonth : (state.month || currentMonth());
    const ds = person ? personDisplayScore(person) : null;
    $('asb-month-score').value = ds != null ? String(ds) : '';
    $('asb-month-bonus').value = person && bonusAmount(person.bonus) != null ? String(person.bonus) : '';
    $('asb-month-status').value = person ? (person.bonusStatus || '') : '';
    $('asb-month-note').value = person ? (person.monthNote || '') : '';
    setMsg('', '', 'asb-month-msg');
    if ($('asb-month-modal')) $('asb-month-modal').hidden = false;
  }
  function closeMonthModal() { if ($('asb-month-modal')) $('asb-month-modal').hidden = true; }

  /* ---------- 載入 ---------- */
  async function fetchList(month) {
    const res = await rpc('asb_list', { p_token: token(), p_month: month });
    if (!res?.ok) throw new Error(res?.error || '載入失敗');
    return res;
  }
  async function loadYearEntries(year) {
    try {
      const all = await fetchList(year + '-01|all');
      if (state.span !== 'year' || state.year !== year) return;
      state.entries = (all.entries || []).filter((e) => String(e.scoreDate || '').slice(0, 4) === year);
      if (state.view !== 'records') state.recordsEntries = state.entries.slice();
      if (state.expandedPersonId) renderPeopleTable();
    } catch (_) { /* 年度總表先顯示，明細晚一點補上 */ }
  }
  async function reload() {
    if (!token()) { setMsg('請先登入工具箱', 'err'); return; }
    const seq = ++state.reloadSeq;
    setMsg('載入中…');
    try {
      const yearMode = state.span === 'year';
      const year = state.year || currentMonth().slice(0, 4);
      const month = yearMode ? (year + '-01') : (state.month || currentMonth());
      const dash = await fetchList(month);
      if (seq !== state.reloadSeq) return;
      if (state.unavailable) showUnavailable(false);
      state.canViewAll = !!dash.canViewAll;
      state.canEdit = !!dash.canEdit;
      state.canManage = !!dash.canManage;
      state.viewerId = dash.viewerId || '';
      state.scoreMonth = yearMode ? year : (dash.scoreMonth || month);
      state.people = dash.people || [];
      if (yearMode) {
        const yr = await rpc('asb_year_scores', { p_token: token(), p_year: year });
        if (seq !== state.reloadSeq) return;
        if (!yr?.ok) throw new Error(yr?.error || '年度分數讀不到');
        const byId = new Map((yr.people || []).map((row) => [String(row.id), row]));
        state.people = state.people.map((p) => {
          const hit = byId.get(String(p.id));
          return Object.assign({}, p, {
            score: hit && hit.score != null ? hit.score : null,
            bonus: hit && hit.bonus != null ? hit.bonus : null,
            bonusStatus: ''
          });
        });
      }
      state.projects = dash.projects || [];
      state.entries = yearMode ? [] : (dash.entries || []);
      if (yearMode) void loadYearEntries(year);
      if (state.view === 'records') {
        const all = await fetchList(month + '|all');
        if (seq !== state.reloadSeq) return;
        state.recordsEntries = all.entries || [];
      } else {
        state.recordsEntries = state.entries.slice();
      }
      state.bonusRecords = dash.bonusRecords || [];
      if (state.canViewAll && state.span !== 'year') await loadRegions();
      if (seq !== state.reloadSeq) return;
      setMsg('');
      renderAll();
    } catch (err) {
      if (seq !== state.reloadSeq) return;
      if (isMissingFunction(err)) { showUnavailable(true); return; }
      setMsg(err.message || String(err), 'err');
    }
  }
  function renderAll() {
    applyAccess();
    if (state.view === 'dash') renderPeopleTable();
    if (state.view === 'records') {
      fillSelects();
      if (state.filter.recordsAligned) syncRecordsPeriodFilter();
      renderRecords();
    }
    if (state.view === 'settings') renderSettings();
  }
  function syncSpanUi() {
    const span = state.span === 'year' ? 'year' : 'month';
    document.querySelectorAll(ROOT + ' [data-asb-span]').forEach((btn) => {
      btn.classList.toggle('is-on', btn.getAttribute('data-asb-span') === span);
    });
    if ($('asb-month')) $('asb-month').hidden = span === 'year';
    if ($('asb-year')) {
      $('asb-year').hidden = span !== 'year';
      if (state.year) $('asb-year').value = state.year;
    }
  }

  /* ---------- 事件 ---------- */
  async function onClick(e) {
    const spanBtn = e.target.closest('[data-asb-span]');
    if (spanBtn) {
      state.span = spanBtn.getAttribute('data-asb-span') === 'year' ? 'year' : 'month';
      if (state.span === 'year') state.year = String($('asb-year')?.value || state.month || currentMonth()).slice(0, 4);
      syncSpanUi();
      await reload();
      return;
    }
    const viewBtn = e.target.closest('[data-asb-view]');
    if (viewBtn) {
      const next = viewBtn.getAttribute('data-asb-view');
      const same = state.view === next;
      if (next === 'records') { state.filter.recordsAligned = true; }
      setView(next);
      if (same) renderAll(); else await reload();
      return;
    }
    if (e.target.closest('[data-asb-close]')) { closeModal(false); return; }
    if (e.target.closest('[data-asb-month-close]')) { closeMonthModal(); return; }
    if (e.target.id === 'asb-open-add') { if (state.canEdit) openModal(null, null, false); return; }
    const addBtn = e.target.closest('[data-asb-add]');
    if (addBtn) { if (state.canEdit) openModal(null, addBtn.getAttribute('data-asb-add'), false); return; }
    const scorePerson = e.target.closest('[data-asb-score-person]');
    if (scorePerson && state.canEdit) { openMonthModal(scorePerson.getAttribute('data-asb-score-person')); return; }
    const expandRow = e.target.closest('tr[data-asb-expand]');
    if (expandRow && !e.target.closest('button, a, input, select, textarea, label')) {
      const pid = expandRow.getAttribute('data-asb-expand') || '';
      state.expandedPersonId = String(state.expandedPersonId) === String(pid) ? '' : pid;
      renderPeopleTable();
      return;
    }
    if (e.target.id === 'asb-export-records') { exportCsv(filteredRecords()); return; }
    if (e.target.id === 'asb-filter-clear') {
      state.filter = { q: '', projectId: '', from: '', to: '', recordsAligned: false, periodLabel: '' };
      ['asb-q', 'asb-filter-project', 'asb-date-from', 'asb-date-to'].forEach((id) => { if ($(id)) $(id).value = ''; });
      renderRecords();
      return;
    }
    const edit = e.target.closest('[data-asb-edit]');
    if (edit) { if (state.canEdit) openModal(edit.getAttribute('data-asb-edit')); return; }
    const del = e.target.closest('[data-asb-del]');
    if (del) {
      if (!state.canEdit) return;
      if (!window.confirm('確定刪除此筆？')) return;
      try {
        const res = await rpc('asb_entry_delete', { p_token: token(), p_id: Number(del.getAttribute('data-asb-del')) });
        if (!res?.ok) throw new Error(res?.error || '刪除失敗');
        setMsg('已刪除', 'ok');
        await reload();
      } catch (err) { setMsg(err.message || String(err), 'err'); }
      return;
    }
    const rmP = e.target.closest('[data-asb-rm-person]');
    if (rmP) {
      const id = Number(rmP.getAttribute('data-asb-rm-person'));
      const name = rmP.getAttribute('data-asb-rm-name') || '這位人員';
      if (!window.confirm('確定移除「' + name + '」？移除後總表不會再顯示。')) return;
      await simpleAction('移除', () => rpc('asb_person_remove', { p_token: token(), p_id: id }), '已移除「' + name + '」');
      return;
    }
    const rn = e.target.closest('[data-asb-rename]');
    if (rn) {
      const id = Number(rn.getAttribute('data-asb-rename'));
      const p = (state.people || []).find((x) => Number(x.id) === id);
      if (!p) return;
      const name = window.prompt('姓名', p.name || '');
      if (name == null) return;
      const title = window.prompt('職別（可留空）', personTitle(p));
      if (title == null) return;
      await simpleAction('修改', () => rpc('asb_person_patch', { p_token: token(), p_id: id, p_data: { name: name.trim(), jobTitle: title.trim() } }), '已修改');
      return;
    }
    const rmPr = e.target.closest('[data-asb-rm-project]');
    if (rmPr) {
      const name = rmPr.getAttribute('data-asb-rm-name') || '這個專案';
      if (!window.confirm('確定移除專案「' + name + '」？')) return;
      await simpleAction('移除', () => rpc('asb_project_remove', { p_token: token(), p_id: Number(rmPr.getAttribute('data-asb-rm-project')) }), '已移除專案');
      return;
    }
    if (e.target.id === 'asb-add-person') {
      const name = ($('asb-new-person')?.value || '').trim();
      const title = ($('asb-new-person-title')?.value || '').trim();
      await simpleAction('新增', () => rpc('asb_person_add', { p_token: token(), p_name: name, p_job_title: title }), '已新增人員');
      if ($('asb-new-person')) $('asb-new-person').value = '';
      if ($('asb-new-person-title')) $('asb-new-person-title').value = '';
      return;
    }
    if (e.target.id === 'asb-add-project') {
      const name = ($('asb-new-project')?.value || '').trim();
      await simpleAction('新增', () => rpc('asb_project_add', { p_token: token(), p_name: name }), '已新增專案');
      if ($('asb-new-project')) $('asb-new-project').value = '';
      return;
    }
  }
  async function submitMonth(ev) {
    ev.preventDefault();
    if (!state.canEdit || state.busy) return;
    state.busy = true;
    const btn = $('asb-month-save');
    if (btn) { btn.disabled = true; btn.textContent = '儲存中…'; }
    try {
      const personId = Number($('asb-month-person')?.value || 0) || null;
      const res = await rpc('asb_month_score_upsert', {
        p_token: token(),
        p_data: {
          personId,
          periodMonth: $('asb-month-period')?.value || state.month,
          score: $('asb-month-score')?.value || '',
          bonus: $('asb-month-bonus')?.value || '',
          bonusStatus: $('asb-month-status')?.value || '',
          note: $('asb-month-note')?.value || ''
        }
      });
      if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      closeMonthModal();
      const pm = $('asb-month-period')?.value;
      if (pm && pm !== state.month && state.span !== 'year') {
        state.month = pm;
        if ($('asb-month')) $('asb-month').value = pm;
      }
      setMsg('已儲存這個月的分數', 'ok');
      await reload();
    } catch (err) {
      setMsg(err.message || String(err), 'err', 'asb-month-msg');
    } finally {
      state.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
    }
  }
  async function submitEntry(ev) {
    ev.preventDefault();
    if (state.busy || !state.canEdit) return;
    state.busy = true;
    const btn = $('asb-save');
    if (btn) { btn.disabled = true; btn.textContent = '儲存中…'; }
    try {
      const personId = Number($('asb-person')?.value || 0) || null;
      const projectId = Number($('asb-project')?.value || defaultProjectId() || 0) || null;
      const item = String($('asb-item')?.value || $('asb-note')?.value || '加減分').trim() || '加減分';
      const scoreVal = numOrNull($('asb-score')?.value);
      const hasScoreEntry = scoreVal != null && scoreVal !== 0;
      const bonusInput = $('asb-bonus');
      const bonusRaw = String(bonusInput?.value || '').trim();
      const bonusEnabled = !!(bonusInput && !bonusInput.disabled);
      const bonusChanged = bonusEnabled && bonusRaw !== String(state.entryBonusBaseline || '').trim();
      const bonusOnly = !hasScoreEntry && bonusEnabled && bonusRaw !== '';
      const shouldSaveBonus = bonusChanged || bonusOnly;
      if (!personId) throw new Error('請選加分人員');
      if (!hasScoreEntry && !shouldSaveBonus) {
        if (bonusInput?.disabled) throw new Error('分數為 0 時請切到該月份再填獎金，或填非 0 分數');
        throw new Error('請填非 0 分數，或填寫獎金');
      }
      if (hasScoreEntry) {
        if (!projectId) throw new Error('尚無可寫入的專案，請稍後再試或通知管理員');
        const res = await rpc('asb_entry_save', {
          p_token: token(),
          p_data: {
            id: state.editId,
            personId,
            projectId,
            scoreDate: $('asb-date')?.value || '',
            score: $('asb-score')?.value || '',
            item,
            note: $('asb-note')?.value || ''
          }
        });
        if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      }
      if (shouldSaveBonus && personId) {
        const person = (state.people || []).find((p) => String(p.id) === String(personId));
        const period = periodFromDate($('asb-date')?.value);
        /* 分數以加減分紀錄合計為準；存獎金時重算含本筆，避免用舊合計蓋掉總表 */
        let keepScore = person ? personDisplayScore(person) : null;
        if (hasScoreEntry && period) {
          if (state.editId) {
            const old = (state.recordsEntries || state.entries || []).find((x) => String(x.id) === String(state.editId));
            const oldScore = old ? numOrNull(old.score) : null;
            if (old && String(old.scoreDate || '').slice(0, 7) === period && oldScore != null) {
              keepScore = (keepScore == null ? 0 : keepScore) - oldScore;
            }
          }
          keepScore = (keepScore == null ? 0 : keepScore) + scoreVal;
        }
        const formNote = String($('asb-note')?.value || '').trim();
        const bonusRes = await rpc('asb_month_score_upsert', {
          p_token: token(),
          p_data: {
            personId,
            periodMonth: period,
            score: keepScore != null ? String(keepScore) : '',
            keepScore: !hasScoreEntry,
            bonus: bonusRaw,
            bonusStatus: person ? (person.bonusStatus || '') : '',
            note: bonusOnly && formNote ? formNote : (person ? (person.monthNote || '') : '')
          }
        });
        if (!bonusRes?.ok) throw new Error(bonusRes?.error || '獎金儲存失敗');
      }
      const wasEdit = !!state.editId;
      markFormClean();
      closeModal(true);
      let okMsg = '已新增';
      if (wasEdit) okMsg = '已更新';
      else if (!hasScoreEntry && shouldSaveBonus) okMsg = '已更新獎金';
      else if (hasScoreEntry && shouldSaveBonus) okMsg = '已新增，獎金已更新';
      setMsg(okMsg, 'ok');
      await reload();
    } catch (err) {
      setMsg(err.message || String(err), 'err', 'asb-form-msg');
    } finally {
      state.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
    }
  }
  function bind() {
    if (state.bound) return;
    state.bound = true;
    state.month = currentMonth();
    state.year = state.month.slice(0, 4);
    if ($('asb-month')) $('asb-month').value = state.month;
    if ($('asb-year')) $('asb-year').value = state.year;
    syncSpanUi();
    document.addEventListener('click', (e) => {
      if (!e.target.closest(ROOT)) return;
      onClick(e);
    });
    $('asb-month')?.addEventListener('change', async (e) => {
      state.month = e.target.value || currentMonth();
      state.year = state.month.slice(0, 4);
      if ($('asb-year')) $('asb-year').value = state.year;
      await reload();
    });
    $('asb-year')?.addEventListener('change', async (e) => {
      const y = String(e.target.value || '').trim();
      if (!/^\d{4}$/.test(y)) return;
      state.year = y;
      await reload();
    });
    $('asb-region')?.addEventListener('change', () => {
      state.region = $('asb-region')?.value || '';
      renderPeopleTable();
    });
    let staffTimer = null;
    $('asb-staff-q')?.addEventListener('input', () => {
      state.q = $('asb-staff-q')?.value || '';
      clearTimeout(staffTimer);
      staffTimer = setTimeout(renderPeopleTable, 160);
    });
    ['asb-q', 'asb-filter-project', 'asb-date-from', 'asb-date-to'].forEach((id) => {
      const sync = () => {
        state.filter.q = $('asb-q')?.value || '';
        state.filter.projectId = $('asb-filter-project')?.value || '';
        state.filter.from = $('asb-date-from')?.value || '';
        state.filter.to = $('asb-date-to')?.value || '';
        state.filter.recordsAligned = false;
        state.filter.periodLabel = '';
        renderRecords();
      };
      $(id)?.addEventListener('input', sync);
      $(id)?.addEventListener('change', sync);
    });
    $('asb-entry-form')?.addEventListener('input', checkDirty);
    $('asb-entry-form')?.addEventListener('change', checkDirty);
    $('asb-person')?.addEventListener('change', () => { syncEntryBonusField($('asb-person')?.value || ''); checkDirty(); });
    $('asb-date')?.addEventListener('change', () => { syncEntryBonusField($('asb-person')?.value || ''); checkDirty(); });
    $('asb-entry-form')?.addEventListener('submit', submitEntry);
    $('asb-month-form')?.addEventListener('submit', submitMonth);
    $('asb-editor-q')?.addEventListener('input', (e) => { state.editorQuery = e.target.value || ''; renderEditors(); });
    document.addEventListener('change', (e) => {
      const box = e.target.closest?.('[data-asb-editor]');
      if (!box) return;
      toggleEditor(box.getAttribute('data-asb-editor'), box.checked, box);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if ($('asb-month-modal') && !$('asb-month-modal').hidden) closeMonthModal();
      else if ($('asb-modal') && !$('asb-modal').hidden) closeModal(false);
    });
    setView('dash');
  }

  window.AdminScoreboard = {
    onShow() {
      bind();
      setView('dash');
      reload();
    }
  };
})();
