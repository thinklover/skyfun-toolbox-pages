/**
 * 業務專區｜誠實險與工具箱
 * 誠實險投保率 × 工具箱綁定，對照公司系統在職業務，正職／兼職分開。
 */
(function () {
  'use strict';
  var FORCE_DEPLOY_ESCROW_STAFF = '20261107f';

  const COVER_GOAL = 100;
  const OFFICES = [
    '北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '宜一處',
    '桃一處', '竹一處', '中一處', '中二處', '中三處', '中四處', '中五處', '中六處',
    '彰一處', '投一處', '嘉一處', '南一處', '南二處', '高一處', '高二處'
  ];
  const REGIONS = [
    { id: 'north', label: '北區', tone: 'north', places: '台北・新北・基隆・宜蘭', teams: ['北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '宜一處'] },
    { id: 'central', label: '中區', tone: 'mid', places: '桃園・新竹・台中・彰化・南投・嘉義', teams: ['桃一處', '竹一處', '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '投一處', '嘉一處'] },
    { id: 'south', label: '南區', tone: 'south', places: '台南', teams: ['南一處', '南二處', '南區（葉建志）'] },
    { id: 'kh', label: '高雄', tone: 'kh', places: '高雄', teams: ['高一處', '高二處'] }
  ];
  const KINDS = [
    { id: 'all', label: '全部' },
    { id: '正職', label: '正職' },
    { id: '兼職', label: '兼職' }
  ];

  const state = {
    loading: false,
    loaded: false,
    error: '',
    hrError: '',
    sheetError: '',
    people: [],
    hrAllNames: [],
    insured: [],
    production: null,
    users: [],
    cases: [],
    calls: new Map(),
    casesLoaded: false,
    caseError: '',
    caseTries: 0,
    callError: '',
    openPerson: '',
    kind: 'all',
    openRegion: { ins: '', box: '' },
    openOffice: { ins: '', box: '' },
    rateHistory: [],
    rateHistoryError: '',
    rateHistoryLoaded: false,
    /** day｜week｜month：由每日快照彙整 */
    rateTrendRange: 'day',
    /** 點全區投保率／綁定率才展開五線圖 */
    rateTrendOpen: false,
    /** 第二排序：代管件數；desc=多→少、asc=少→多（第一排序固定營業處北→南） */
    idleSortDir: 'desc',
    busySortDir: 'desc',
    licenses: {},
    licensesLoaded: false,
    licenseError: '',
    hireByName: new Map(),
    /** 公司系統人事清單的到職日（Worker 名冊 people[].hireDate）；人力明細沒有的人才用 */
    companyHireByName: new Map(),
    hireError: '',
    /** 到職未滿兩個月名單的排序 */
    seniorSort: { key: 'hire', dir: 'asc' },
    /** 兩張舊卡片預設收合；點標題展開 */
    flagOpen: { idle: false, busy: false },
    sheetInsured: [],
    sheetInsuredError: '',
    plans: new Map(),
    plansReady: false,
    plansError: '',
    overrides: new Map(),
    overridesReady: false,
    overridesError: '',
    capBlocked: false,
    usedLocalRoster: false
  };

  const TREND_SERIES = [
    { id: '', name: '全區', color: '#0f766e' },
    { id: 'north', name: '北區', color: '#2563eb' },
    { id: 'central', name: '中區', color: '#d97706' },
    { id: 'south', name: '南區', color: '#059669' },
    { id: 'kh', name: '高雄', color: '#c026d3' }
  ];

  const CALL_FIELDS = [
    ['landlordDone', '房東電訪完畢'],
    ['tenantDone', '房客電訪完畢'],
    ['serviceDone', '服務狀況'],
    ['paymentDone', '款項收付'],
    ['anomalyDone', '有無異常']
  ];

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function norm(s) {
    return String(s || '')
      .replace(/\s+/g, '')
      .replace(/[A-Za-z].*$/, '')
      .replace(/[（(].*$/, '')
      .replace(/廸/g, '迪')
      .replace(/峯/g, '峰')
      .replace(/啓/g, '啟')
      .replace(/爲/g, '為')
      .trim();
  }

  function token() {
    return window.skyfunAuth?.getToken?.() || '';
  }

  /** 誠實險／工具箱綁定：已取消頁面密碼，登入即可看 */
  function gateOpen() {
    return true;
  }

  function rpaBase() {
    return String(window.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');
  }

  /** 測試站預設的名冊 Worker（含 people[].hireDate）。 */
  const PREVIEW_ROSTER_BASE = 'https://skyfun-arrears-rpa-split-preview.dahwork123.workers.dev';

  /** 人事／產件名冊（/api/hr/coverage-roster）用的 Worker 網址。
   *  1. 有 window.SKYFUN_COVERAGE_ROSTER_BASE 就用它（只影響名冊這幾支，證照、新媒合、比率不受影響）。
   *  2. 測試站 skyfun-toolbox-preview.pages.dev（含分支子網域）預設指向含 hireDate 的分段版測試 Worker。
   *  3. 其他網域（正式站、localhost）同 rpaBase()；正式 Worker 核准部署後也會帶回 hireDate。 */
  function rosterBase() {
    if (window.SKYFUN_COVERAGE_ROSTER_BASE) return String(window.SKYFUN_COVERAGE_ROSTER_BASE).replace(/\/$/, '');
    if (typeof location !== 'undefined' && /(^|\.)skyfun-toolbox-preview\.pages\.dev$/i.test(location.hostname)) return PREVIEW_ROSTER_BASE;
    return rpaBase();
  }

  function pages() {
    return [
      { mode: 'ins', el: document.getElementById('page-business-coverage') },
      { mode: 'box', el: document.getElementById('page-business-toolbox') }
    ].filter((page) => page.el);
  }

  function viewer() {
    const user = window.skyfunAuth?.getUser?.() || {};
    return {
      name: String(user.name || '').trim(),
      username: String(user.username || user.account || '').trim(),
      team: String(user.team || '').trim(),
      title: String(user.jobTitle || user.job_title || '').trim()
    };
  }

  function officeKey(value) {
    return String(value || '').replace(/\s+/g, '').replace(/營業處|管理部/g, '');
  }

  function canCheck() {
    const title = viewer().title;
    return title === '營業處經理' || title === '儲備處經理' || title === '儲備營業處經理';
  }

  /** 名單後台與預計離職／加保日：處長，以及為倢指定的邱奕棋（依姓名或帳號）。電訪仍只用 canCheck。 */
  function canEditLists() {
    if (canCheck()) return true;
    const me = viewer();
    return me.name === '邱奕棋' || me.username === '邱奕棋';
  }

  function isCapMessage(msg) {
    return /已達本輪請求上限|本輪請求上限/.test(String(msg || ''));
  }

  function coverageMerge() {
    return window.BizCoverageMerge || null;
  }

  function isSubrequestMessage(msg) {
    const lib = coverageMerge();
    return lib ? lib.isSubrequestMessage(msg) : /too many subrequests/i.test(String(msg || ''));
  }

  /** Cloudflare「Too many subrequests」英文原文不給使用者看，改成白話 */
  function explainSubrequest(kind, raw) {
    if (!isSubrequestMessage(raw)) return '';
    const prefix = kind === 'prod' ? '產件' : kind === 'escrow' ? '代管' : kind === 'sheet' ? '名冊' : '人事';
    const lib = coverageMerge();
    return `${prefix}：${lib ? lib.SUBREQUEST_MESSAGE : '公司系統同步一次要求太多，系統已改成分段讀取；若仍出現請通知管理員'}。`;
  }

  function explainCap(kind, raw) {
    if (!isCapMessage(raw)) return '';
    const prefix = kind === 'prod' ? '產件' : '人事';
    return `${prefix}：公司系統這一輪的請求次數已達自衛上限（300 次），不是投保人數上限。通常是同一時間有其他同步在跑，或代管件數從 2019 年重算時用完次數。這次沒有再向公司系統重試。請稍後再打開本頁（不要按強制重整）。`;
  }

  function todayTaipei() {
    const s = new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' });
    return new Date(s);
  }

  function addMonths(date, n) {
    const d = new Date(date.getTime());
    d.setMonth(d.getMonth() + n);
    return d;
  }

  /** 到職日：人力明細（admin_points_view）優先，沒有的才用公司系統人事清單（Worker 名冊帶回的 hireDate）。 */
  function hireDateOf(name) {
    const key = norm(name);
    return state.hireByName.get(key) || state.companyHireByName.get(key) || '';
  }

  /** 收下名冊裡的公司系統到職日（YYYY-MM-DD）；每次重讀名冊就整份換掉，不留舊的。 */
  function collectCompanyHire(list) {
    const map = new Map();
    (list || []).forEach((p) => {
      const key = norm(p && p.name);
      const d = String((p && p.hireDate) || '').slice(0, 10);
      if (key && /^\d{4}-\d{2}-\d{2}$/.test(d) && !map.has(key)) map.set(key, d);
    });
    if (map.size || !state.companyHireByName.size) state.companyHireByName = map;
  }

  /** 到職滿兩個月才列入「連續兩個月未產件又未保」。未知到職日先保留，另外列出。 */
  function hiredAtLeastTwoMonths(name) {
    const iso = hireDateOf(name);
    if (!iso) return { known: false, ok: true, hireDate: '' };
    const hire = new Date(`${iso}T00:00:00+08:00`);
    if (Number.isNaN(hire.getTime())) return { known: false, ok: true, hireDate: iso };
    return { known: true, ok: addMonths(hire, 2).getTime() <= todayTaipei().getTime(), hireDate: iso };
  }

  function overrideAction(listKind, name) {
    const key = listKind + ':' + norm(name);
    const row = state.overrides.get(key);
    return row ? row.action : '';
  }

  function sheetInsuredNames() {
    const set = new Set();
    const bags = [state.sheetInsured];
    const snap = window.SKYFUN_COVERAGE_SHEET_INSURED;
    if (snap && Array.isArray(snap.insured)) bags.push(snap.insured);
    bags.forEach((list) => {
      (list || []).forEach((row) => {
        const name = norm(row && row.name ? row.name : row);
        if (name) set.add(name);
      });
    });
    return set;
  }

  function readLocalRoster() {
    try {
      const raw = localStorage.getItem(ROSTER_CACHE_KEY);
      if (!raw) return null;
      const bag = JSON.parse(raw);
      if (!bag || !bag.at || !bag.body) return null;
      if (Date.now() - Number(bag.at) > ROSTER_CACHE_TTL_MS) return null;
      /* 舊版快取（Worker 還沒帶 hireDate）：有人但全部沒有有效到職日，直接當作沒快取 */
      const people = bag.body.people;
      if (Array.isArray(people) && people.length
        && !people.some((p) => /^\d{4}-\d{2}-\d{2}$/.test(String((p && p.hireDate) || '').slice(0, 10)))) return null;
      return bag.body;
    } catch {
      return null;
    }
  }

  function writeLocalRoster(body) {
    try {
      if (!body || !body.ok) return;
      if (body.hrError || (body.production && body.production.error)) return;
      localStorage.setItem(ROSTER_CACHE_KEY, JSON.stringify({ at: Date.now(), body }));
    } catch { /* ignore quota */ }
  }

  function casesFor(name) {
    const key = norm(name);
    return state.cases
      .filter((row) => norm(row.salesName) === key)
      .sort((a, b) => String(a.leaseStart || '9999').localeCompare(String(b.leaseStart || '9999'))
        || String(a.matchNo).localeCompare(String(b.matchNo)));
  }

  function rocDate(iso) {
    const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return '—';
    return `${Number(match[1]) - 1911}/${match[2]}/${match[3]}`;
  }

  function clock(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear() - 1911}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function ringPct(done, total) {
    if (state.hrError || !total) return null;
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  }

  /** 與行政點數良率同一套：≥90% 綠、≥80% 黃、其餘紅 */
  function coverColor(pct) {
    if (pct == null) return '#94a3b8';
    if (pct >= 90) return '#16a34a';
    if (pct >= 80) return '#f59e0b';
    return '#dc2626';
  }

  function coverDonut(done, total) {
    const known = !state.hrError;
    const pct = known ? ringPct(done, total) : null;
    const text = !known ? '無資料' : pct == null ? '—' : pct >= 100 ? '100%' : `${pct}%`;
    const CH = window.AdminPointsCharts;
    if (CH && typeof CH.donut === 'function') {
      return CH.donut({
        value: pct,
        text,
        sub: `目標 ${COVER_GOAL}%`,
        color: coverColor(pct),
        marks: [COVER_GOAL]
      });
    }
    const r = 42;
    const c = 2 * Math.PI * r;
    const dash = pct == null ? 0 : (pct / 100) * c;
    const a = (COVER_GOAL / 100) * 2 * Math.PI - Math.PI / 2;
    return `<svg class="apc-donut" viewBox="0 0 120 120">
      <circle cx="60" cy="60" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="13"/>
      ${pct == null ? '' : `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${coverColor(pct)}" stroke-width="13" stroke-linecap="round" stroke-dasharray="${dash} ${c}" transform="rotate(-90 60 60)"/>`}
      <line x1="${60 + Math.cos(a) * 34}" y1="${60 + Math.sin(a) * 34}" x2="${60 + Math.cos(a) * 54}" y2="${60 + Math.sin(a) * 54}" stroke="#0f172a" stroke-width="2"/>
      <text x="60" y="60" text-anchor="middle" class="apc-donut-main">${esc(text)}</text>
      <text x="60" y="78" text-anchor="middle" class="apc-donut-sub">目標 ${COVER_GOAL}%</text>
    </svg>`;
  }

  function ringHtml(done, total, modeTone, label) {
    return `<div class="cv-ring ${modeTone || ''}">
      <div class="cv-ring-fig" aria-hidden="true">${coverDonut(done, total)}</div>
      ${label ? `<span class="cv-ring-k">${esc(label)}</span>` : ''}
    </div>`;
  }

  function gaugeHtml(done, total, modeTone, label, meta, extraClass) {
    const known = !state.hrError;
    const pct = ringPct(done, total);
    return `<div class="cv-gauge${extraClass ? ` ${extraClass}` : ''}">
      <span class="cv-gauge-ring">${coverDonut(done, total)}</span>
      <div class="cv-gauge-text">
        <span class="cv-gauge-label">${esc(label)}</span>
        <span class="cv-gauge-meta">${known && total != null ? `<b>${done}</b>／${total} 人` : '無資料'}${meta ? ` · ${esc(meta)}` : ''}</span>
        <small>${known && pct != null ? `完成率 ${pct}% · 目標 ${COVER_GOAL}%` : '人事未對上'}</small>
      </div>
    </div>`;
  }

  function isBizOffice(office) {
    const o = String(office || '').trim();
    if (!o || /業務支援|行政管理|管理部|財務|會計|客服|資訊|總務|租賃管理/.test(o)) return false;
    return OFFICES.includes(o) || REGIONS.some((r) => r.teams.includes(o));
  }

  /** 誠實險／工具箱綁定不列入 */
  const EXCLUDE_NAMES = new Set(['尤聖權', '張孟緹']);
  const ROSTER_CACHE_KEY = 'cv-roster-cache-v1';
  const ROSTER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

  function scopedPeople() {
    const kind = state.kind === '正職' || state.kind === '兼職' ? state.kind : 'all';
    return state.people.filter((person) => {
      if (kind !== 'all' && person.kind !== kind) return false;
      if (person.lane === 'rent') return false;
      const name = String(person.name || '').trim();
      if (EXCLUDE_NAMES.has(norm(name))) return false;
      if (name === '公司' || name === '本公司' || name === '星鴻') return false;
      return isBizOffice(person.office);
    });
  }

  function isBizOrRent(person) {
    const title = String(person.title || '');
    return /業務/.test(title) || /租管師|租賃管理師/.test(title);
  }

  function ofOffice(office, mode) {
    return scopedPeople(mode).filter((p) => p.office === office);
  }

  function tally(list) {
    return {
      total: list.length,
      insured: list.filter((p) => p.insured).length,
      bound: list.filter((p) => p.bound).length
    };
  }

  /** 代管＝代管姓名是這個人的已生效案件；同地址包租與轉租算一件 */
  function escrowTotal(name) {
    const prod = state.production;
    if (!prod || prod.loading || !Array.isArray(prod.counts)) return null;
    const hit = prod.counts.find((row) => norm(row.name) === norm(name));
    if (hit) return Number(hit.total) || 0;
    return prod.cumulativeError ? null : 0;
  }

  /** 新案＝115/11/1 起新媒合（coverage-new-cases），不是代管累計 */
  function newMatchCount(name) {
    if (!state.casesLoaded) return null;
    if (state.caseError && !(state.cases || []).length) return null;
    return casesFor(name).length;
  }

  function personSub(person, extraBits) {
    const bits = [
      person.title,
      person.kind !== '未分類' ? person.kind : '',
      person.office
    ];
    const neu = newMatchCount(person.name);
    if (neu != null) bits.push(`新案 ${neu}`);
    const managed = escrowTotal(person.name);
    if (managed != null) bits.push(`代管 ${managed} 件`);
    [].concat(extraBits || []).filter(Boolean).forEach((bit) => bits.push(bit));
    return bits.filter(Boolean).join(' · ');
  }

  function personLine(person, extraBits) {
    const sub = personSub(person, extraBits);
    return `<div class="cv-person">
      <div class="cv-person-name">${esc(person.name)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>
    </div>`;
  }

  function licenseBadge(name) {
    const row = state.licenses[norm(name)];
    const status = String(row && row.status || '').trim();
    if (!status || status === '無資料' || status === '證照讀取中') return '';
    const cls = {
      '雙證都有': 'both',
      '缺租管人員': 'lease',
      '缺營業員': 'sales',
      '缺雙證': 'none'
    }[status] || 'wait';
    return `<em class="cv-lic cv-lic--${cls}">${esc(status)}</em>`;
  }
  function personHit(person, extraBits) {
    const on = norm(state.openPerson) === norm(person.name);
    const sub = personSub(person, extraBits);
    const badge = person.insured ? '' : licenseBadge(person.name);
    return `<button type="button" class="cv-person-hit${on ? ' is-on' : ''}" data-cv-person="${esc(person.name)}" aria-expanded="${on ? 'true' : 'false'}">
      <b>${esc(person.name)}</b>${badge}${sub ? `<small>${esc(sub)}</small>` : ''}
    </button>`;
  }

  function planChip(person, field, label, value, can) {
    const empty = !value;
    return `<label class="cv-chip${empty ? ' is-empty' : ''}" title="${esc(empty ? '設定' + label : label)}">
      <span>${esc(label)}</span>
      <input type="date" data-cv-plan="${field}" data-cv-plan-name="${esc(person.name)}" value="${esc(value || '')}"${can ? '' : ' disabled'}>
    </label>`;
  }

  function planFields(person) {
    const plan = state.plans.get(norm(person.name)) || {};
    const can = canEditLists() && state.plansReady;
    return `<span class="cv-plan-inline">
      ${planChip(person, 'leaveDate', '離職', plan.leaveDate || '', can)}
      ${planChip(person, 'insureDate', '加保', plan.insureDate || '', can)}
    </span>`;
  }

  function personBlock(person, extraBits, withPlan) {
    const open = norm(state.openPerson) === norm(person.name) && !person.insured;
    return `<div class="cv-person-block${open ? ' is-open' : ''}">
      <div class="cv-person-head">
        ${personHit(person, extraBits)}
        ${withPlan ? planFields(person) : ''}
      </div>
      ${open ? casePanel(person) : ''}
    </div>`;
  }

  function nameColumn(tone, title, people, emptyText, foot, clickable) {
    const rows = people.map((p) => (
      clickable ? personBlock(p.person || p, p.extra || '') : personLine(p.person || p, p.extra || '')
    )).join('');
    return `<section class="cv-col cv-col--${tone}">
      <h4>${esc(title)}<small>${people.length}</small></h4>
      ${rows || `<p class="cv-empty">${esc(emptyText)}</p>`}
      ${foot || ''}
    </section>`;
  }

  function peopleIn(teams, mode) {
    const set = new Set(teams);
    return scopedPeople(mode).filter((person) => set.has(person.office));
  }

  function officeRoster(office) {
    const kind = state.kind === '正職' || state.kind === '兼職' ? state.kind : 'all';
    return state.people.filter((person) => {
      if (person.office !== office) return false;
      if (!isBizOffice(person.office)) return false;
      const name = String(person.name || '').trim();
      if (EXCLUDE_NAMES.has(norm(name))) return false;
      if (name === '公司' || name === '本公司' || name === '星鴻') return false;
      if (kind !== 'all' && person.kind !== kind) return false;
      return person.lane !== 'rent';
    });
  }

  function officeCard(office, mode) {
    const list = ofOffice(office, mode);
    const stat = tally(list);
    const open = state.openOffice[mode] === office;
    const tone = mode === 'ins' ? 'ins' : 'box';
    const done = mode === 'ins' ? stat.insured : stat.bound;
    const ringLabel = mode === 'ins' ? '誠實險投保' : '工具箱綁定';
    let detail = '';
    if (open && mode === 'ins') {
      const roster = officeRoster(office);
      const insured = roster.filter((person) => person.insured).map((person) => ({ person }));
      const uninsured = roster.filter((person) => !person.insured).map((person) => ({ person }));
      /* 投保／查無都只比姓名，不看處別 */
      const hrNames = new Set(
        (state.hrAllNames.length ? state.hrAllNames : state.people.map((p) => p.name)).map((n) => norm(n))
      );
      const orphanNames = [];
      const orphanSeen = new Set();
      state.insured.forEach((row) => {
        if (row.office !== office) return;
        const name = norm(row.name);
        if (!name || orphanSeen.has(name) || hrNames.has(name)) return;
        orphanSeen.add(name);
        orphanNames.push(row.name);
      });
      const orphanFoot = orphanNames.length
        ? `<p class="cv-empty">名冊有、人事查無 ${orphanNames.length} 人：${esc(orphanNames.join('、'))}</p>`
        : '';
      const callOpen = !!(state.openPerson && uninsured.some((row) => norm(row.person.name) === norm(state.openPerson)));
      detail = `<div class="cv-split${callOpen ? ' cv-split--call-open' : ''}">
        ${nameColumn('ok', '已購買誠實險', insured, '這處尚無已購買', '', false)}
        ${nameColumn('ins', '未購買誠實險', uninsured, '這處都有購買', orphanFoot, true)}
      </div>`;
    } else if (open) {
      const bound = list.filter((person) => person.bound).map((person) => ({ person }));
      const unbound = list.filter((person) => !person.bound).map((person) => ({
        person,
        extra: person.toolboxTeam && person.toolboxTeam !== office ? `工具箱在${person.toolboxTeam}` : ''
      }));
      detail = `<div class="cv-split">
        ${nameColumn('ok', '已使用工具箱', bound, '這處尚無已綁定', '', false)}
        ${nameColumn('box', '未使用工具箱', unbound, '這處都有綁定', '', false)}
      </div>`;
    }
    const pct = ringPct(done, stat.total);
    return `<article class="cv-office${open ? ' is-open' : ''}">
      <button type="button" class="cv-office-hit" data-cv-office="${esc(office)}" data-cv-mode="${mode}" aria-expanded="${open ? 'true' : 'false'}">
        <span class="cv-office-top">
          <span class="cv-office-id"><b>${esc(office)}</b><i>${open ? '收合' : '看名單'}</i></span>
          <span class="cv-office-stat"><strong>${pct == null ? '—' : `${pct}%`}</strong><small>${done}／${stat.total}</small></span>
        </span>
        <div class="cv-rings">${ringHtml(done, stat.total, tone, ringLabel)}</div>
      </button>
      ${detail}
    </article>`;
  }

  function peopleForSnapshot() {
    return state.people.filter((person) => {
      if (person.lane === 'rent') return false;
      const name = String(person.name || '').trim();
      if (name === '公司' || name === '本公司' || name === '星鴻') return false;
      return isBizOffice(person.office);
    });
  }

  function taipeiDayIso() {
    const date = new Date(Date.now() + 8 * 60 * 60 * 1000);
    return date.toISOString().slice(0, 10);
  }

  function rocShortDay(iso) {
    const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return String(iso || '');
    return `${Number(match[2])}/${Number(match[3])}`;
  }

  function parseIsoDay(iso) {
    const match = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  }

  function mondayKey(iso) {
    const d = parseIsoDay(iso);
    if (!d) return String(iso || '');
    const dow = d.getUTCDay(); // 0=Sun
    const offset = dow === 0 ? -6 : 1 - dow;
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  }

  function monthKey(iso) {
    const match = String(iso || '').match(/^(\d{4})-(\d{2})/);
    return match ? `${match[1]}-${match[2]}` : String(iso || '');
  }

  function weekLabel(mondayIso) {
    const start = parseIsoDay(mondayIso);
    if (!start) return rocShortDay(mondayIso) + '週';
    const end = new Date(start.getTime());
    end.setUTCDate(end.getUTCDate() + 6);
    const a = `${start.getUTCMonth() + 1}/${start.getUTCDate()}`;
    const b = `${end.getUTCMonth() + 1}/${end.getUTCDate()}`;
    return `${a}–${b}`;
  }

  function monthLabel(ym) {
    const match = String(ym || '').match(/^(\d{4})-(\d{2})/);
    if (!match) return String(ym || '');
    const roc = Number(match[1]) - 1911;
    return `${roc}/${Number(match[2])}`;
  }

  function regionSnapshotOf(row, regionId) {
    if (!regionId) {
      return {
        insPct: row.insPct == null ? null : Number(row.insPct),
        boxPct: row.boxPct == null ? null : Number(row.boxPct)
      };
    }
    const bag = row && row.regions && row.regions[regionId];
    if (!bag) return { insPct: null, boxPct: null };
    return {
      insPct: bag.insPct == null ? null : Number(bag.insPct),
      boxPct: bag.boxPct == null ? null : Number(bag.boxPct)
    };
  }

  /** 區間彙整：取該週／月最後一筆快照（比率為時點值）；regionId 空＝全區 */
  function rateHistoryBuckets(days, range, regionId) {
    const list = Array.isArray(days) ? days.slice() : [];
    list.sort((a, b) => String(a.day).localeCompare(String(b.day)));
    if (range === 'day' || !range) {
      return list.map((row) => {
        const pct = regionSnapshotOf(row, regionId);
        return {
          key: row.day,
          label: rocShortDay(row.day),
          insPct: pct.insPct,
          boxPct: pct.boxPct,
          day: row.day
        };
      });
    }
    const map = new Map();
    list.forEach((row) => {
      const key = range === 'week' ? mondayKey(row.day) : monthKey(row.day);
      map.set(key, row);
    });
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, row]) => {
        const pct = regionSnapshotOf(row, regionId);
        return {
          key,
          label: range === 'week' ? weekLabel(key) : monthLabel(key),
          insPct: pct.insPct,
          boxPct: pct.boxPct,
          day: row.day
        };
      });
  }

  function liveRegionSnapshots() {
    const pool = peopleForSnapshot();
    const out = {};
    REGIONS.forEach((region) => {
      const list = pool.filter((person) => region.teams.includes(person.office));
      const stat = tally(list);
      out[region.id] = {
        total: stat.total,
        insDone: stat.insured,
        boxDone: stat.bound,
        insPct: ringPct(stat.insured, stat.total),
        boxPct: ringPct(stat.bound, stat.total)
      };
    });
    return out;
  }

  function mergeLiveRegionsIntoHistory(days) {
    const list = Array.isArray(days) ? days.slice() : [];
    const today = taipeiDayIso();
    const live = liveRegionSnapshots();
    const idx = list.findIndex((row) => String(row.day) === today);
    if (idx < 0) return list;
    const row = Object.assign({}, list[idx]);
    row.regions = Object.assign({}, row.regions || {}, live);
    list[idx] = row;
    return list;
  }

  function rateTrendRangeBar() {
    const cur = state.rateTrendRange === 'week' || state.rateTrendRange === 'month'
      ? state.rateTrendRange
      : 'day';
    const opts = [
      ['day', '日'],
      ['week', '周'],
      ['month', '月']
    ];
    return `<div class="cv-trend-range" role="group" aria-label="圖表區間">
      ${opts.map(([id, label]) =>
        `<button type="button" class="cv-trend-range-btn${cur === id ? ' is-on' : ''}" data-cv-trend-range="${id}">${label}</button>`
      ).join('')}
    </div>`;
  }

  function rateTrendHtml(mode) {
    if (!state.rateTrendOpen) return '';
    const metric = mode === 'box' ? 'box' : 'ins';
    const metricLabel = metric === 'box' ? '綁定率' : '投保率';
    const rawDays = state.rateHistory || [];
    if (!state.rateHistoryLoaded) {
      return `<section class="cv-zone cv-trend-zone is-open">
        <h4 class="cv-sec-title">${esc(metricLabel)}變化<small>讀取中</small></h4>
        <p class="cv-note">正在讀每日快照…</p>
      </section>`;
    }
    if (state.rateHistoryError && !rawDays.length) {
      return `<section class="cv-zone cv-trend-zone is-open">
        <div class="cv-trend-head">
          <h4 class="cv-sec-title">${esc(metricLabel)}變化</h4>
          <button type="button" class="cv-trend-close" data-cv-trend-toggle>收合</button>
        </div>
        <p class="cv-note">${esc(state.rateHistoryError)}</p>
      </section>`;
    }
    if (!rawDays.length) {
      return `<section class="cv-zone cv-trend-zone is-open">
        <div class="cv-trend-head">
          <h4 class="cv-sec-title">${esc(metricLabel)}變化<small>每日自動留點</small></h4>
          ${rateTrendRangeBar()}
          <button type="button" class="cv-trend-close" data-cv-trend-toggle>收合</button>
        </div>
        <p class="cv-note">今天起會開始累積；打開本頁就會寫入當日全區與各區比率。</p>
      </section>`;
    }
    const range = state.rateTrendRange === 'week' || state.rateTrendRange === 'month'
      ? state.rateTrendRange
      : 'day';
    const days = mergeLiveRegionsIntoHistory(rawDays);
    const baseBuckets = rateHistoryBuckets(days, range, '');
    const labels = baseBuckets.map((row) => row.label);
    const lines = TREND_SERIES.map((series, idx) => {
      const buckets = rateHistoryBuckets(days, range, series.id);
      const byKey = new Map(buckets.map((row) => [row.key, row]));
      const values = baseBuckets.map((row) => {
        const hit = byKey.get(row.key);
        if (!hit) return null;
        const v = metric === 'box' ? hit.boxPct : hit.insPct;
        return v == null ? null : Number(v);
      });
      return {
        name: series.name,
        values,
        color: series.color,
        area: idx === 0,
        thick: idx === 0,
        dash: false
      };
    });
    const hasPoint = lines.some((line) => line.values.some((v) => v != null));
    const allVals = lines.flatMap((line) => line.values).filter((v) => v != null && Number.isFinite(v));
    let yMin = 0;
    let yMax = 100;
    let yStep = 20;
    if (allVals.length) {
      const lo = Math.min(...allVals);
      const hi = Math.max(...allVals);
      const span = Math.max(8, hi - lo);
      const pad = Math.max(4, span * 0.22);
      yMin = Math.max(0, Math.floor((lo - pad) / 5) * 5);
      yMax = Math.min(100, Math.ceil((hi + pad) / 5) * 5);
      if (yMax - yMin < 12) {
        yMin = Math.max(0, yMin - 5);
        yMax = Math.min(100, yMax + 5);
      }
      const yRange = yMax - yMin;
      yStep = yRange <= 20 ? 5 : yRange <= 40 ? 10 : 20;
    }
    const rankRows = TREND_SERIES.map((series, idx) => {
      const vals = lines[idx].values;
      let last = null;
      let prev = null;
      for (let i = vals.length - 1; i >= 0; i -= 1) {
        if (vals[i] == null) continue;
        if (last == null) last = vals[i];
        else { prev = vals[i]; break; }
      }
      const delta = last != null && prev != null ? last - prev : null;
      return { series, last, delta };
    })
      .filter((row) => row.last != null)
      .sort((a, b) => b.last - a.last);
    const latestChips = rankRows.map((row, rank) => {
      const gap = Math.max(0, COVER_GOAL - row.last);
      const deltaCls = row.delta == null ? 'is-flat' : row.delta > 0 ? 'is-up' : row.delta < 0 ? 'is-down' : 'is-flat';
      const deltaTxt = row.delta == null
        ? '—'
        : `${row.delta > 0 ? '+' : ''}${Math.round(row.delta)}`;
      return `<article class="cv-trend-rank" style="--leg:${esc(row.series.color)}">
        <span class="cv-trend-rank-n">#${rank + 1}</span>
        <div class="cv-trend-rank-main">
          <b>${esc(row.series.name)}</b>
          <strong>${Math.round(row.last)}%</strong>
        </div>
        <em class="cv-trend-delta ${deltaCls}">${esc(deltaTxt)}</em>
        <span class="cv-trend-bar" aria-hidden="true"><i style="width:${Math.max(4, Math.min(100, row.last))}%"></i></span>
        <small class="cv-trend-gap">距目標還差 ${Math.round(gap)}%</small>
      </article>`;
    }).join('');
    const CH = window.AdminPointsCharts;
    const chart = !hasPoint
      ? '<p class="cv-note">尚無可用快照點。</p>'
      : CH && typeof CH.trend === 'function'
        ? CH.trend({
          id: 'cv-rate-trend-5-' + metric + '-' + range,
          labels,
          lines,
          // 目標 100% 不畫進縮放後的 Y，以免把差異壓扁；改在排名卡顯示距目標
          fmt: (v) => `${Math.round(v)}%`,
          min: yMin,
          max: yMax,
          step: yStep,
          pointLabels: 'last',
          width: 960,
          height: 320,
          padL: 52,
          padR: 28,
          padT: 28
        })
        : '<p class="cv-note">圖表元件讀不到。</p>';
    const rangeHint = range === 'week'
      ? `五區${metricLabel} · 每周最後快照（${labels.length} 週）· Y 軸依資料縮放`
      : range === 'month'
        ? `五區${metricLabel} · 每月最後快照（${labels.length} 月）· Y 軸依資料縮放`
        : `五區${metricLabel} · 每日快照（${labels.length} 點）· Y 軸依資料縮放`;
    return `<section class="cv-zone cv-trend-zone is-open">
      <div class="cv-trend-head">
        <h4 class="cv-sec-title">${esc(metricLabel)}變化<small>${esc(rangeHint)}</small></h4>
        ${rateTrendRangeBar()}
        <button type="button" class="cv-trend-close" data-cv-trend-toggle>收合</button>
      </div>
      <div class="cv-trend-legend" aria-hidden="true">
        ${TREND_SERIES.map((s) =>
          `<span class="cv-trend-leg" style="--leg:${esc(s.color)}">${esc(s.name)}</span>`
        ).join('')}
      </div>
      <div class="cv-trend-latest cv-trend-latest--rank">${latestChips || '<p class="cv-note">尚無最新比率。</p>'}</div>
      <div class="cv-trend-chart cv-trend-chart--wide">${chart}</div>
    </section>`;
  }

  function boardHtml(mode) {
    const tone = mode === 'ins' ? 'ins' : 'box';
    const title = mode === 'ins' ? '誠實險' : '工具箱綁定';
    const companyLabel = mode === 'ins' ? '全區投保率' : '全區綁定率';
    const all = tally(scopedPeople(mode));
    const companyDone = mode === 'ins' ? all.insured : all.bound;
    const openId = state.openRegion[mode];
    const openRegion = REGIONS.find((item) => item.id === openId) || null;
    const regionCards = REGIONS.map((item) => {
      const teams = regionOffices(item, mode);
      if (!teams.length) return '';
      const stat = tally(peopleIn(teams, mode));
      const done = mode === 'ins' ? stat.insured : stat.bound;
      const on = openId === item.id;
      const dim = openId && !on;
      const pct = ringPct(done, stat.total);
      const officePills = teams.length
        ? `<span class="cv-region-offices">${teams.map((office) => `<i>${esc(office)}</i>`).join('')}</span>`
        : '<span class="cv-region-offices"><em class="cv-region-none">這區沒有營業處</em></span>';
      return `<button type="button" class="cv-region-card cv-region-card--${item.tone}${on ? ' is-on' : ''}${dim ? ' is-dim' : ''}" data-cv-region="${esc(item.id)}" data-cv-mode="${mode}" aria-expanded="${on ? 'true' : 'false'}">
        <span class="cv-region-top">
          <span class="cv-region-avatar" aria-hidden="true">${esc(item.label.slice(0, 1))}</span>
          <span class="cv-region-id"><b>${esc(item.label)}</b><i class="cv-area-pill">${esc(item.label)}</i></span>
          <span class="cv-region-stat"><strong>${pct == null ? '—' : `${pct}%`}</strong><small>${done}／${stat.total} 人</small></span>
        </span>
        ${dim ? '' : officePills}
        ${dim ? '' : `<span class="cv-region-foot">
          <span class="cv-region-places" title="${esc(item.places || '')}">📍 ${esc(item.places || '—')}</span>
          ${on ? '<span class="cv-region-back">✕ 看全部</span>' : ''}
        </span>`}
      </button>`;
    }).join('');
    const offices = openRegion
      ? `<section class="cv-zone">
          <h4 class="cv-sec-title">${esc(openRegion.label)}營業處<small>點處別看未${mode === 'ins' ? '購買' : '綁定'}名單</small></h4>
          <div class="cv-offices">${regionOffices(openRegion, mode).map((office) => officeCard(office, mode)).join('')}</div>
        </section>`
      : '';
    const cols = REGIONS.filter((item) => regionOffices(item, mode).length)
      .map((item) => (!openId ? 'minmax(0, 1fr)' : item.id === openId ? 'minmax(0, 2.2fr)' : 'minmax(0, 0.85fr)'))
      .join(' ');
    return `<section class="cv-board cv-board--${mode}">
      <div class="cv-sub-bar">
        <span class="cv-sub-note"><b>${esc(title)}</b> · ${companyLabel} <b>${ringPct(companyDone, all.total) == null ? '無資料' : `${ringPct(companyDone, all.total)}%`}</b>（${companyDone}／${all.total}） · 點上方區域卡片可展開營業處</span>
      </div>
      <section class="cv-zone cv-zone--overview">
        <div class="cv-gauges">
          <button type="button" class="cv-gauge-hit${state.rateTrendOpen ? ' is-on' : ''}" data-cv-trend-toggle aria-expanded="${state.rateTrendOpen ? 'true' : 'false'}">
            ${gaugeHtml(companyDone, all.total, tone, companyLabel, '全區', 'cv-gauge--wide')}
            <span class="cv-gauge-hit-hint">${state.rateTrendOpen ? '點一下收合變化圖' : '點開看全區＋北中南高雄五條線'}</span>
          </button>
        </div>
      </section>
      ${rateTrendHtml(mode)}
      <section class="cv-zone">
        <h4 class="cv-sec-title">各區進度<small>${openRegion ? '再點一次選中的卡片回到全部' : '點卡片只看該區'}</small></h4>
        <div class="cv-region-cards${openId ? ' has-pick' : ''}" style="grid-template-columns:${cols || 'repeat(4, minmax(0, 1fr))'}">${regionCards}</div>
      </section>
      ${offices}
      ${mode === 'ins' ? flagHtml() : ''}
      ${mode === 'ins' ? seniorUninsuredHtml() : ''}
    </section>`;
  }

  function regionOffices(region, mode) {
    return region.teams.filter((team) =>
      OFFICES.includes(team) || ofOffice(team, mode).length || (mode === 'ins' && state.insured.some((row) => row.office === team))
    );
  }

  function renderBody(mode) {
    const waiting = mode === 'ins'
      ? '正在讀今天早上的誠實險資料…'
      : '正在讀今天早上的工具箱綁定…';
    if (state.loading && !state.loaded) return `<p class="cv-note">${waiting}</p>`;
    if (!token()) return '<p class="cv-error">請先登入工具箱，才能對照公司系統人事。</p>';
    const filters = KINDS.map((k) =>
      `<button type="button" class="cv-pill${state.kind === k.id ? ' is-on' : ''}" data-cv-kind="${esc(k.id)}">${esc(k.label)}</button>`
    ).join('');
    return `<div class="cv-toolbar">
        <div class="cv-pills" role="tablist">${filters}</div>
        <button type="button" class="cv-refresh" data-cv-refresh${state.loading ? ' disabled' : ''}>${state.loading ? '比對中…' : '重新整理'}</button>
      </div>
      ${state.error ? `<p class="cv-error">${esc(state.error)}</p>` : ''}
      ${state.hrError ? `<p class="cv-error">${esc(explainCap('hr', state.hrError) || explainSubrequest('hr', state.hrError) || (`人事：${state.hrError}。比率顯示無資料。`))}${state.usedLocalRoster ? ' 以下先顯示本機暫存的上一筆成功資料。' : ''}</p>` : ''}
      ${state.sheetInsuredError ? `<p class="cv-note">投保名單補齊：${esc(state.sheetInsuredError)}</p>` : ''}
      ${mode === 'ins' && state.sheetError ? `<p class="cv-note">${esc(explainSubrequest('sheet', state.sheetError) || `名冊：${state.sheetError}`)}</p>` : ''}
      ${mode === 'ins' && state.licenseError ? `<p class="cv-note">證照：${esc(state.licenseError)}</p>` : ''}
      <div class="cv-boards">
        ${boardHtml(mode)}
      </div>`;
  }

  function officeSortRank(office) {
    const o = String(office || '').trim();
    const idx = OFFICES.indexOf(o);
    if (idx >= 0) return idx;
    /* 南區別名等：盡量排在南區附近 */
    if (/南區/.test(o)) {
      const south = OFFICES.indexOf('南一處');
      return south >= 0 ? south : OFFICES.length;
    }
    return OFFICES.length + 1;
  }

  function sortIdleRows(list, dir) {
    const sign = dir === 'asc' ? 1 : -1;
    return list.slice().sort((a, b) => {
      const off = officeSortRank(a.person.office) - officeSortRank(b.person.office);
      if (off) return off;
      const ea = escrowTotal(a.person.name);
      const eb = escrowTotal(b.person.name);
      const na = ea == null ? -1 : ea;
      const nb = eb == null ? -1 : eb;
      if (na !== nb) return (na - nb) * sign;
      return String(a.person.name || '').localeCompare(String(b.person.name || ''), 'zh-Hant');
    });
  }

  function sortBusyRows(list, dir) {
    const sign = dir === 'asc' ? 1 : -1;
    return list.slice().sort((a, b) => {
      const off = officeSortRank(a.person.office) - officeSortRank(b.person.office);
      if (off) return off;
      if (a.total !== b.total) return (a.total - b.total) * sign;
      return String(a.person.name || '').localeCompare(String(b.person.name || ''), 'zh-Hant');
    });
  }

  function sortToggleHtml(which, dir, secondaryLabel) {
    const arrow = dir === 'asc' ? '少→多' : '多→少';
    return `<div class="cv-sort-bar">
      <button type="button" class="cv-sort-btn" data-cv-sort="${which}" aria-pressed="${dir === 'asc' ? 'true' : 'false'}">
        排序：營業處（北→南） → ${esc(secondaryLabel)} · <b>${arrow}</b><small>點一下切換多／少</small>
      </button>
    </div>`;
  }

  function regionLabelOf(office) {
    const o = String(office || '').trim();
    const hit = REGIONS.find((r) => r.teams.includes(o) || (r.id === 'south' && /南區/.test(o)));
    return hit ? hit.label : '未分區';
  }

  function tenureDays(iso) {
    const hire = new Date(iso + 'T00:00:00+08:00');
    const today = todayTaipei();
    const t0 = new Date(today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0') + 'T00:00:00+08:00');
    return Math.floor((t0.getTime() - hire.getTime()) / 864e5);
  }

  function tenureText(iso) {
    const days = tenureDays(iso);
    const hire = new Date(iso + 'T00:00:00+08:00');
    const today = todayTaipei();
    let months = (today.getFullYear() - hire.getFullYear()) * 12 + (today.getMonth() - hire.getMonth());
    if (today.getDate() < hire.getDate()) months -= 1;
    return Math.max(0, months) + ' 個月（' + Math.max(0, days) + ' 天）';
  }

  /**
   * 到職未滿兩個月（2026-12-15 改：原本只列未保的，現在到職未滿兩個月的人全部列出，旁邊標投保狀態）：
   * - 人員範圍＝scopedPeople()（已套用 全部／正職／兼職、排除租管線與非營業處），再套用頁面選中的地區卡片／營業處。
   * - 到職日＝人力明細 admin_points_view staff.hireDate 優先；沒有的才用公司系統人事清單（Worker 名冊 people[].hireDate）；未滿兩個月＝到職日加 2 個月 > 今天，且到職日不晚於今天（剛好滿 2 個月不列入）。
   * - 投保＝頁面已合併的 person.insured（名冊＋投保試算表＋名單後台覆寫）；該營業處投保名冊讀不到、或投保名單整段／全部讀不到而未投保的，標「無法判斷」。
   * - 表頭可點擊排序（姓名、地區／營業處、到職日、已到職、投保），再點一次反向；預設依到職日由早到晚。
   * 到職日不明的人不列入，另外列出。
   */
  const SENIOR_COLS = [
    { key: 'name', label: '姓名' },
    { key: 'place', label: '地區／營業處' },
    { key: 'hire', label: '到職日' },
    { key: 'tenure', label: '已到職' },
    { key: 'insured', label: '購買' }
  ];
  const SENIOR_INSURED_RANK = { '未購買': 0, '無法判斷': 1, '已購買': 2 };

  function seniorOfficeOrder(office) {
    let i = 0;
    for (const r of REGIONS) {
      const idx = r.teams.indexOf(office);
      if (idx >= 0) return i + idx;
      i += r.teams.length + 1;
    }
    return 999;
  }

  function seniorCompare(a, b, key) {
    const byName = () => String(a.person.name).localeCompare(String(b.person.name), 'zh-Hant');
    if (key === 'name') return byName();
    if (key === 'place') return (seniorOfficeOrder(a.person.office) - seniorOfficeOrder(b.person.office)) || byName();
    if (key === 'insured') return (SENIOR_INSURED_RANK[a.status] - SENIOR_INSURED_RANK[b.status]) || (a.hireDate < b.hireDate ? -1 : a.hireDate > b.hireDate ? 1 : 0) || byName();
    /* hire 與 tenure 都看天數：已到職天數多＝到職日早 */
    return (tenureDays(a.hireDate) - tenureDays(b.hireDate)) * (key === 'tenure' ? 1 : -1) || byName();
  }

  function seniorUninsuredHtml() {
    const head = '<h3>到職未滿兩個月';
    const sheetErr = [state.sheetError, state.sheetInsuredError].filter(Boolean).join('、');
    const insuredCount = (state.insured || []).length + (state.sheetInsured || []).length;
    const sheetAllFail = !!(sheetErr && !insuredCount);
    if (!state.hireByName.size && !state.companyHireByName.size) {
      return '<section class="cv-senior">' + head + '<small>—</small></h3><p class="cv-note">到職日還沒讀到' + (state.hireError ? '（' + esc(state.hireError) + '）' : '') + '，名單先不列出。</p></section>';
    }
    const failedOffices = new Set();
    let sheetPartFail = false;
    String(sheetErr || '').split('、').forEach((piece) => {
      const text = piece.trim();
      if (!text) return;
      const m = text.match(/^(.+?)(?:名單|名冊)讀不到/);
      if (m && !/^投保/.test(text)) failedOffices.add(m[1].trim());
      else sheetPartFail = true;
    });
    const region = REGIONS.find((item) => item.id === state.openRegion.ins) || null;
    const office = state.openOffice.ins || '';
    let pool = scopedPeople();
    if (office) pool = pool.filter((p) => p.office === office);
    else if (region) {
      const teams = new Set(regionOffices(region, 'ins'));
      pool = pool.filter((p) => teams.has(p.office));
    }
    const rows = [];
    const unreadableOffices = new Set();
    pool.forEach((person) => {
      const hire = hiredAtLeastTwoMonths(person.name);
      if (!hire.known) return;
      if (hire.ok) return;
      if (tenureDays(hire.hireDate) < 0) return;
      let status;
      if (person.insured) status = '已購買';
      else if (sheetAllFail || sheetPartFail || failedOffices.has(person.office)) {
        status = '無法判斷';
        if (failedOffices.has(person.office)) unreadableOffices.add(person.office);
      } else status = '未購買';
      rows.push({ person, hireDate: hire.hireDate, status });
    });
    const sort = state.seniorSort || { key: 'hire', dir: 'asc' };
    rows.sort((a, b) => (sort.dir === 'desc' ? -1 : 1) * seniorCompare(a, b, sort.key));
    const scopeText = office ? office : region ? region.label : '全區';
    const kindText = state.kind === '正職' || state.kind === '兼職' ? state.kind : '全部';
    const uninsuredN = rows.filter((r) => r.status === '未購買').length;
    const unknownN = rows.filter((r) => r.status === '無法判斷').length;
    const headRow = SENIOR_COLS.map((col) => {
      const active = sort.key === col.key;
      const arrow = active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '';
      return '<th scope="col" aria-sort="' + (active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none') + '">'
        + '<button type="button" class="cv-senior-sort' + (active ? ' cv-senior-sort--on' : '') + '" data-cv-senior-sort="' + col.key + '">' + esc(col.label) + '<span aria-hidden="true">' + arrow + '</span></button></th>';
    }).join('');
    const statusClass = (st) => (st === '未購買' ? 'cv-ins-no' : st === '已購買' ? 'cv-ins-yes' : 'cv-ins-unk');
    const body = rows.length
      ? '<div class="cv-senior-wrap"><table class="cv-senior-table"><thead><tr>' + headRow + '</tr></thead><tbody>' + rows.map((row) => '<tr>'
          + '<td>' + esc(row.person.name) + '</td>'
          + '<td>' + esc(regionLabelOf(row.person.office)) + '／' + esc(row.person.office) + '</td>'
          + '<td>' + esc(row.hireDate) + '</td>'
          + '<td>' + esc(tenureText(row.hireDate)) + '</td>'
          + '<td class="' + statusClass(row.status) + '">' + esc(row.status) + '</td>'
        + '</tr>').join('') + '</tbody></table></div>'
      : '<p class="cv-empty">沒有符合的人。</p>';
    return '<section class="cv-senior">'
      + head + '<small>' + rows.length + '</small>' + (rows.length ? '<small class="cv-senior-sub">未購買 ' + uninsuredN + (unknownN ? '・無法判斷 ' + unknownN : '') + '</small>' : '') + '</h3>'
      + '<p class="cv-note">到職日距今天未滿 2 個月的人都列出，旁邊標購買狀態。到職日以人力明細為主，沒有的用公司系統人事資料補。點表頭可排序，預設依到職日由早到晚。範圍：' + esc(scopeText) + '・' + esc(kindText) + '（跟著上方地區／營業處與正職／兼職切換）。</p>'
      + body
      + (sheetAllFail || sheetPartFail ? '<p class="cv-note">投保名冊這次有讀不到的部分，沒有投保紀錄的人標「無法判斷」。</p>' : '')
      + (unreadableOffices.size ? '<p class="cv-note">' + esc([...unreadableOffices].join('、')) + ' 的投保名冊讀不到，這些處沒有投保紀錄的人標「無法判斷」。</p>' : '')
      + (state.hireError ? '<p class="cv-note">到職日：' + esc(state.hireError) + '</p>' : '')
      + '</section>';
  }

  function flagHtml() {
    const prod = state.production;
    if (!prod) return '';
    if (prod.loading) return '<p class="cv-note">產件與代管件數分段讀取中…（投保率已先顯示，讀完會自動補上未產件與代管 10 件名單）</p>';
    const months = prod.months || [];
    const label = months.map((month) => month.label).join('、') || '近兩個月';
    const prodNote = prod.error
      ? `<p class="cv-note">${esc(explainCap('prod', prod.error) || explainSubrequest('prod', prod.error) || (`產件：${prod.error}。未產件與代管 10 件名單暫不列出。`))}${state.usedLocalRoster ? ' 以下先顯示本機暫存的上一筆成功資料。' : ''}</p>`
      : '';
    if (prod.error && !(prod.counts || []).length) return prodNote;
    const countOf = new Map((prod.counts || []).map((row) => [norm(row.name), row]));
    const pool = scopedPeople();
    const rows = pool.filter((person) => !person.insured).map((person) => {
      const hit = countOf.get(norm(person.name));
      const bag = hit?.months || [0, 0];
      return { person, m1: Number(bag[0]) || 0, m2: Number(bag[1]) || 0, total: Number(hit?.total) || 0 };
    });
    const idleSkippedNew = [];
    const idleSkippedNamed = [];
    const idleSkippedMatch = [];
    const hasNewMatch = (person) => {
      const neu = newMatchCount(person.name);
      return neu != null && neu >= 1;
    };
    let idle = sortIdleRows(
      rows.filter((row) => {
        if (!isBizOrRent(row.person) || row.m1 !== 0 || row.m2 !== 0) return false;
        if (hasNewMatch(row.person)) {
          idleSkippedMatch.push(row.person.name);
          return false;
        }
        const idleOv = overrideAction('idle', row.person.name);
        if (idleOv === 'remove') {
          idleSkippedNamed.push(row.person.name);
          return false;
        }
        const hire = hiredAtLeastTwoMonths(row.person.name);
        if (hire.known && !hire.ok) {
          idleSkippedNew.push(row.person.name);
          return false;
        }
        return true;
      }),
      state.idleSortDir
    );
    const busyBase = rows.filter((row) => {
      const ov = overrideAction('busy', row.person.name);
      if (ov === 'remove') return false;
      if (ov === 'add') return true;
      return row.total >= 10;
    });
    const byName = new Map(rows.map((row) => [norm(row.person.name), row]));
    scopedPeople().filter((person) => !person.insured && overrideAction('idle', person.name) === 'add').forEach((person) => {
      if (hasNewMatch(person)) {
        if (!idleSkippedMatch.includes(person.name)) idleSkippedMatch.push(person.name);
        return;
      }
      if (!idle.some((row) => norm(row.person.name) === norm(person.name))) {
        const hit = byName.get(norm(person.name)) || { person, m1: 0, m2: 0, total: 0 };
        idle.push(hit);
      }
    });
    const busy = sortBusyRows(busyBase, state.busySortDir);
    scopedPeople().filter((person) => overrideAction('busy', person.name) === 'add').forEach((person) => {
      if (!busy.some((row) => norm(row.person.name) === norm(person.name))) {
        const hit = byName.get(norm(person.name)) || { person, m1: 0, m2: 0, total: escrowTotal(person.name) || 0 };
        busy.push(hit);
      }
    });
    const line = (row, extraBits) => personBlock(row.person, extraBits, true);
    const escrowNote = prod.cumulativeError
      ? `<p class="cv-note">${esc(explainSubrequest('escrow', prod.cumulativeError) || `代管：${prod.cumulativeError}。`)}下列是目前已撈到的。</p>`
      : '';
    const openName = norm(state.openPerson);
    const openIdle = !!(openName && idle.some((row) => norm(row.person.name) === openName));
    const openBusy = !!(openName && busy.some((row) => norm(row.person.name) === openName));
    /* 兩邊都有同一人時優先加寬代管欄（電訪欄較多） */
    const idleOpen = !!state.flagOpen.idle || openIdle;
    const busyOpen = !!state.flagOpen.busy || openBusy;
    const flagsMod = openBusy ? ' cv-flags--call-open cv-flags--open-busy'
      : openIdle ? ' cv-flags--call-open cv-flags--open-idle' : '';
    return `${prodNote}<div class="cv-flags${flagsMod}">
      <section class="cv-flag${idleOpen ? '' : ' cv-flag--folded'}${openIdle && !openBusy ? ' cv-flag--call-open' : ''}">
        <h3 class="cv-flag-toggle" data-cv-fold="idle" role="button" tabindex="0" aria-expanded="${idleOpen ? 'true' : 'false'}">連續兩個月未產件又未購買<small>${idle.length}</small><span class="cv-fold-hint">${idleOpen ? '收合 ▲' : '展開 ▼'}</span></h3>
        <p>${esc(label)}認列產件都是 0，而且 115/11/1 起沒有新媒合（新案），而且沒有購買。只列到職已滿兩個月的業務、租管師（新人不列入）。預計離職／加保日期在名字列最右邊，處長及邱奕棋可以改。</p>
        <p class="cv-note"><a href="./admin/coverage-list-dashboard.html">名單後台</a>：加入或拿掉某人，並留下原因；之後可復原。處長及邱奕棋可以改。</p>
        ${idleSkippedNew.length || idleSkippedNamed.length || idleSkippedMatch.length ? `<p class="cv-note">已排除：${esc([idleSkippedNamed.length ? `指定拿掉 ${idleSkippedNamed.join('、')}` : '', idleSkippedMatch.length ? `有新案 ${idleSkippedMatch.join('、')}` : '', idleSkippedNew.length ? `未滿兩個月 ${idleSkippedNew.join('、')}` : ''].filter(Boolean).join('；'))}</p>` : ''}
        ${state.hireError ? `<p class="cv-note">到職日：${esc(state.hireError)}。有到職日的人才依兩個月規則排除。</p>` : ''}
        <p class="cv-note">第一排序：營業處北→南；第二排序：代管件數（可切換多／少）。</p>
        ${idle.length ? sortToggleHtml('idle', state.idleSortDir, '代管件數') : ''}
        ${idle.length ? `<div class="cv-flag-list">${idle.map((row) => line(row, [`近兩月產件 0`])).join('')}</div>` : '<p class="cv-empty">沒有符合的人。</p>'}
      </section>
      <section class="cv-flag${busyOpen ? '' : ' cv-flag--folded'}${openBusy ? ' cv-flag--call-open' : ''}">
        <h3 class="cv-flag-toggle" data-cv-fold="busy" role="button" tabindex="0" aria-expanded="${busyOpen ? 'true' : 'false'}">代管 10 件以上未購買<small>${busy.length}</small><span class="cv-fold-hint">${busyOpen ? '收合 ▲' : '展開 ▼'}</span></h3>
        <p>未購買，而且代管姓名是這個人的已生效案件達 10 件。同地址的包租與轉租算一件。人名下的「新案」另算 115/11/1 起新媒合，與代管件數分開。</p>
        ${escrowNote}
        ${busy.length ? sortToggleHtml('busy', state.busySortDir, '代管件數') : ''}
        ${busy.length
          ? `<div class="cv-flag-list">${busy.map((row) => line(row)).join('')}</div>`
          : '<p class="cv-empty">沒有符合的人。</p>'}
      </section>
    </div>`;
  }

  function scriptHtml() {
    return `<section class="cv-script">
      <h4>處長電訪範本</h4>
      <div class="cv-script-body">
        <p><b>開場說明</b>「您好，請問是○○先生／女士嗎？我是星鴻社會住宅○○營業處的處長○○。公司近期進行服務確認，想向您了解幾個狀況，大約耽誤您2～3分鐘，請問現在方便嗎？」</p>
        <p><b>1. 確認服務狀況</b>「目前主要是哪一位業務協助您呢？平常有事情需要協助時，是否聯繫得到，業務也有回覆或協助處理？」</p>
        <p><b>2. 確認款項收付</b>「租金、押金的金額及收付款對象，是否都與契約約定一致？有沒有不清楚或需要我們協助確認的地方？」</p>
        <p><b>3. 確認有無異常</b>「服務過程中，有沒有被要求支付事先沒有說明的費用？另外，有沒有向業務反映過，但一直沒有處理的事情？」</p>
        <p><b>結束說明</b>「謝謝您撥空協助確認。若有需要處理的事項，我會記錄並追蹤，再向您回覆。」</p>
      </div>
    </section>`;
  }

  function partyCell(name, phone) {
    return `<td class="cv-party"><b>${esc(name || '—')}</b><small>${esc(phone || '電話無資料')}</small></td>`;
  }

  function checkFieldHtml(key, label, saved, editable) {
    const time = key === 'landlordDone' ? clock(saved.landlordAt) : key === 'tenantDone' ? clock(saved.tenantAt) : '';
    return `<label class="cv-check">
      <input type="checkbox" data-cv-field="${key}"${saved[key] ? ' checked' : ''}${editable ? '' : ' disabled'}>
      <span>${esc(label)}${time ? `<small class="cv-when">${esc(time)}</small>` : ''}</span>
    </label>`;
  }

  function caseRowHtml(row) {
    const saved = state.calls.get(row.matchNo) || {};
    const editable = canCheck();
    const extension = state.extDraft && state.extDraft[row.matchNo] != null
      ? state.extDraft[row.matchNo]
      : (saved.extension || '');
    const checks = CALL_FIELDS.map(([key, label]) => checkFieldHtml(key, label, saved, editable)).join('');
    const label = row.matchLabel || row.matchNo;
    return `<tr data-cv-case="${esc(row.matchNo)}">
      <td><b>${esc(label)}</b><small>${esc(row.address || '地址無資料')}</small></td>
      <td>${esc(rocDate(row.leaseStart))}</td>
      ${partyCell(row.landlordName, row.landlordPhone)}
      ${partyCell(row.tenantName, row.tenantPhone)}
      <td><input class="cv-ext" type="text" data-cv-field="extension" inputmode="numeric" maxlength="8" placeholder="輸入分機" value="${esc(extension)}"${editable ? '' : ' disabled'}></td>
      <td class="cv-checks">
        <p class="cv-check-hint">確認無誤請打勾</p>
        ${checks}
      </td>
      <td><textarea class="cv-remark" data-cv-field="note" rows="4" maxlength="500" placeholder="填寫電訪狀況"${editable ? '' : ' disabled'}>${esc(saved.note || '')}</textarea></td>
    </tr>`;
  }

  function casePanel(person) {
    if (!person || person.insured) return '';
    const rows = casesFor(person.name);
    const mine = canCheck();
    const me = viewer();
    const note = mine
      ? '分機直接輸入。勾房東、房客電訪完畢，各自記下當下時間。再點一次名字可收合。'
      : `只有營業處經理、儲備處經理可以填。你現在是${me.team || '未分處'} ${me.title || '未設職稱'}。`;
    const body = state.caseError
      ? `<p class="cv-empty">無資料。${esc(state.caseError)}</p>`
      : !state.casesLoaded
        ? '<p class="cv-empty">正在讀早上更新的案件…</p>'
        : rows.length
          ? `<div class="cv-table-wrap"><table class="cv-table">
              <thead><tr><th>案件</th><th>起租</th><th>房東</th><th>房客</th><th>分機</th><th>電訪勾選</th><th>備註</th></tr></thead>
              <tbody>${rows.map(caseRowHtml).join('')}</tbody>
            </table></div>`
          : '<p class="cv-empty">115/11/1 起沒有新媒合（只認預審通過／複審通過／複審退件／待產編／已生效；不含再媒合／續約／一般宅／電服／爬蟲）。</p>';
    return `<section class="cv-cases">
      <p class="cv-cases-note">${note}</p>
      ${scriptHtml()}
      ${state.callError ? `<p class="cv-error">${esc(state.callError)}</p>` : ''}
      ${body}
    </section>`;
  }

  function scrollBoxes(el) {
    const boxes = [];
    let n = el && el.parentElement;
    while (n) {
      const style = getComputedStyle(n);
      if (/(auto|scroll)/.test(style.overflowY)) boxes.push(n);
      n = n.parentElement;
    }
    boxes.push(document.scrollingElement || document.documentElement);
    return boxes;
  }

  function render() {
    pages().forEach(({ mode, el }) => {
      el.classList.remove('cv-locked');
      const body = el.querySelector('.cv-body');
      if (!body) return;
      const saved = scrollBoxes(body).map((box) => ({ box, top: box.scrollTop, left: box.scrollLeft }));
      body.innerHTML = renderBody(mode);
      const keep = () => saved.forEach(({ box, top, left }) => {
        box.scrollTop = top;
        box.scrollLeft = left;
      });
      keep();
      requestAnimationFrame(keep);
    });
  }

  function joinPeople(hrPeople, insured, users) {
    const insuredNames = new Set((insured || []).map((row) => norm(row.name)));
    sheetInsuredNames().forEach((name) => insuredNames.add(name));
    const bound = new Map();
    users.forEach((user) => {
      const name = norm(user.name);
      if (name && !bound.has(name)) bound.set(name, user.team || '');
    });
    return (hrPeople || []).map((person) => {
      const name = norm(person.name);
      return {
        name: person.name,
        office: person.office || '未分處',
        title: person.title || '',
        kind: person.kind || '未分類',
        insured: (function () {
          const ov = overrideAction('insured', person.name);
          if (ov === 'add') return true;
          if (ov === 'remove') return false;
          return insuredNames.has(name);
        })(),
        bound: bound.has(name),
        toolboxTeam: bound.get(name) || '',
        lane: person.lane || ''
      };
    });
  }

  /** 產件分段：每次呼叫之間間隔，避免連續打 Worker／公司系統 */
  const PROD_STEP_GAP_MS = 400;
  /** 安全上限：單一 part 最多呼叫幾次（正常 prod-month 1～3 次、prod-total 約 4～10 次） */
  const PROD_MAX_STEPS = 40;
  /** 每次 load 遞增；背景產件迴圈發現不是最新一輪就丟掉結果 */
  let prodGen = 0;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function getJson(url, t) {
    const res = await fetch(url, { headers: { 'X-Skyfun-Session': t } });
    const data = await res.json().catch(() => ({}));
    return { res, data: data || {} };
  }

  /** 同源 Pages：投保名單分兩段讀（每段約 11 個分頁），依 part1、part2 順序合併 */
  async function loadSheetParts(t) {
    const lib = coverageMerge();
    const parts = await Promise.all(['1', '2'].map(async (part) => {
      const fallback = `投保名單（第 ${part} 段）讀不到`;
      try {
        const { res, data } = await getJson(`/api/coverage-insured-sheet?part=${part}`, t);
        if (!res.ok || !data.ok) {
          const msg = data.error || fallback;
          return { failed: true, sheetError: isSubrequestMessage(msg) ? fallback : msg };
        }
        return data;
      } catch {
        return { failed: true, sheetError: fallback };
      }
    }));
    return lib.mergeInsuredParts(parts);
  }

  function baseCacheBody() {
    return {
      ok: true,
      fetchedAt: new Date().toISOString(),
      people: (state.people || []).map((p) => ({ name: p.name, office: p.office, title: p.title, kind: p.kind, lane: p.lane, hireDate: state.companyHireByName.get(norm(p.name)) || '' })),
      hrAllNames: state.hrAllNames || [],
      insured: state.insured || [],
      hrError: '',
      sheetError: state.sheetError || '',
      production: null
    };
  }

  /** 舊版 Worker（?part=hr 沒有回 part）：整包 roster 照舊處理 */
  function applyLegacyRoster(roster) {
    let body = roster;
    state.capBlocked = isCapMessage(roster.hrError) || isCapMessage(roster.production && roster.production.error);
    state.usedLocalRoster = false;
    if (state.capBlocked || roster.hrError) {
      const cached = readLocalRoster();
      if (cached && (cached.people || []).length) {
        body = cached;
        state.usedLocalRoster = true;
      }
    }
    state.hrError = roster.hrError || '';
    state.sheetError = body.sheetError || roster.sheetError || '';
    state.insured = body.insured || [];
    state.hrAllNames = body.hrAllNames || [];
    state.production = body.production || { months: [], counts: [], error: '產件無資料' };
    if (!state.usedLocalRoster) writeLocalRoster(roster);
    collectCompanyHire(body.people || []);
    return body.people || [];
  }

  /** 新版：人事（part=hr）＋名冊（Pages 兩段）；產件之後背景分段 */
  function applyHrPart(roster, sheet) {
    state.capBlocked = isCapMessage(roster.hrError);
    state.usedLocalRoster = false;
    let cached = null;
    if (state.capBlocked || roster.hrError) {
      cached = readLocalRoster();
      if (cached && (cached.people || []).length) state.usedLocalRoster = true;
      else cached = null;
    }
    state.hrError = roster.hrError || '';
    state.sheetError = sheet.sheetError || '';
    state.insured = sheet.anyOk ? sheet.insured : ((cached && cached.insured) || []);
    state.hrAllNames = cached ? (cached.hrAllNames || []) : (roster.hrAllNames || []);
    state.production = cached && cached.production ? cached.production : { months: [], counts: [], loading: true };
    const hrPeople = cached ? (cached.people || []) : (roster.people || []);
    collectCompanyHire(hrPeople);
    return hrPeople;
  }

  /**
   * 產件背景分段：先 prod-month 依 next，再 prod-total 依 next；每次間隔約 400ms。
   * 任何一次 HTTP 非 2xx／ok:false／error 就停，不重試。完成後組成與舊版相同形狀的 production。
   */
  async function loadProductionParts(t, gen, force) {
    const lib = coverageMerge();
    const stale = () => gen !== prodGen || token() !== t;
    const refresh = force ? '&refresh=1' : '';
    const base = `${rosterBase()}/api/hr/coverage-roster`;
    let calls = 0;
    const step = async (part, cursor) => {
      if (calls > 0) await sleep(PROD_STEP_GAP_MS);
      calls += 1;
      if (stale()) return null;
      const url = `${base}?part=${part}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${refresh}`;
      try {
        const { res, data } = await getJson(url, t);
        if (!res.ok || data.ok === false) return { error: data.error || `產件讀不到（HTTP ${res.status}）` };
        return data;
      } catch (err) {
        return { error: (err && err.message) || '產件讀不到' };
      }
    };
    const input = { months: [], monthRows: [], monthPartial: false, monthError: '', totalUnits: [], totalPartial: false, totalError: '' };
    let cursor = '';
    for (let i = 0; i < PROD_MAX_STEPS; i++) {
      const data = await step('prod-month', cursor);
      if (!data || stale()) return;
      if (Array.isArray(data.months)) input.months = data.months;
      if (data.error) {
        input.monthError = data.error;
        break;
      }
      input.monthRows.push(...(data.rows || []));
      if (data.partial) input.monthPartial = true;
      if (!data.next) break;
      cursor = data.next;
      if (i === PROD_MAX_STEPS - 1) input.monthPartial = true;
    }
    if (!input.monthError) {
      cursor = '';
      for (let i = 0; i < PROD_MAX_STEPS; i++) {
        const data = await step('prod-total', cursor);
        if (!data || stale()) return;
        input.totalUnits.push(...(data.units || []));
        if (data.error) {
          input.totalError = data.error;
          break;
        }
        if (data.partial) {
          input.totalPartial = true;
          break;
        }
        if (!data.next) break;
        cursor = data.next;
        if (i === PROD_MAX_STEPS - 1) input.totalPartial = true;
      }
    }
    if (stale()) return;
    const production = lib.buildProduction(input);
    const cachedProd = state.usedLocalRoster && state.production && !state.production.loading ? state.production : null;
    if (production.error && cachedProd) {
      /* 沿用：已用本機暫存時，新的產件失敗就繼續顯示暫存的產件 */
    } else {
      state.production = production;
    }
    if (isCapMessage(production.error)) state.capBlocked = true;
    if (!state.usedLocalRoster && !state.hrError && !production.error) {
      writeLocalRoster({ ...baseCacheBody(), production });
    }
    render();
  }

  async function load(force) {
    const t = token();
    if (!t) {
      state.loaded = false;
      state.error = '';
      render();
      return;
    }
    if (state.loading) return;
    if (state.loaded && !force) return;
    state.loading = true;
    state.error = '';
    const gen = ++prodGen;
    const split = !!coverageMerge();
    let runProdParts = false;
    let sheet = null;
    render();
    try {
      const rosterUrl = split
        ? `${rosterBase()}/api/hr/coverage-roster?part=hr${force ? '&refresh=1' : ''}`
        : `${rosterBase()}/api/hr/coverage-roster${force ? '?refresh=1' : ''}`;
      const [rosterRes, sheetPack, dashRes, callRes] = await Promise.all([
        fetch(rosterUrl, { headers: { 'X-Skyfun-Session': t } }),
        split ? loadSheetParts(t) : Promise.resolve(null),
        window.skyfunAuth?.rpc ? window.skyfunAuth.rpc('toolbox_biz_bonus_ack_dash', { p_token: t }) : Promise.resolve(null),
        window.skyfunAuth?.rpc ? window.skyfunAuth.rpc('biz_coverage_call_list', { p_token: t }) : Promise.resolve(null)
      ]);
      sheet = sheetPack;
      const roster = await rosterRes.json().catch(() => ({}));
      if (!rosterRes.ok || !roster.ok) throw new Error(roster.error || '人事對照讀不到');
      if (dashRes && !dashRes.ok) throw new Error(dashRes.error || '工具箱名單讀不到');
      seedSheetInsuredFromPage();
      const legacy = !split || roster.part !== 'hr';
      const people = legacy ? applyLegacyRoster(roster) : applyHrPart(roster, sheet);
      state.users = (dashRes && dashRes.users) || [];
      state.people = joinPeople(people, state.insured, state.users);
      if (!legacy && !state.usedLocalRoster && !state.hrError) writeLocalRoster(baseCacheBody());
      runProdParts = !legacy && !state.capBlocked;
      if (!legacy && !runProdParts && state.production && state.production.loading) {
        state.production = { months: [], counts: [], error: '產件無資料' };
      }
      if (callRes && callRes.ok === false) state.callError = callRes.error || '電訪紀錄讀不到';
      state.calls = new Map(((callRes && callRes.rows) || []).map((row) => [row.matchNo, row]));
      state.loaded = true;
    } catch (err) {
      const cached = readLocalRoster();
      if (cached && (cached.people || []).length) {
        state.error = err.message || String(err);
        state.capBlocked = isCapMessage(state.error);
        state.usedLocalRoster = true;
        state.hrError = state.hrError || state.error;
        state.insured = cached.insured || [];
        state.hrAllNames = cached.hrAllNames || [];
        state.production = cached.production || { months: [], counts: [], error: '產件無資料' };
        state.people = joinPeople(cached.people || [], state.insured, state.users);
        state.loaded = true;
      } else {
        state.error = err.message || String(err);
        state.capBlocked = isCapMessage(state.error);
        state.loaded = false;
      }
    } finally {
      state.loading = false;
      render();
    }
    if (state.loaded) {
      void loadSheetInsured(t, sheet);
      void loadHireDates(t);
      void loadPlans(t);
      void loadOverrides(t);
      if (runProdParts) void loadProductionParts(t, gen, force);
      if (!state.capBlocked) {
        void loadCases(t);
        void syncRateHistory(t);
        void loadLicenses(t);
      }
    }
  }
  function applySheetInsured(rows, error) {
    state.sheetInsured = rows || [];
    if (error) state.sheetInsuredError = error;
    else state.sheetInsuredError = '';
    state.people = joinPeople((state.people || []).map((p) => ({
      name: p.name, office: p.office, title: p.title, kind: p.kind, lane: p.lane
    })), state.insured, state.users);
  }

  function seedSheetInsuredFromPage() {
    const bag = window.SKYFUN_COVERAGE_SHEET_INSURED;
    if (bag && Array.isArray(bag.insured) && bag.insured.length) {
      applySheetInsured(bag.insured, '');
      return true;
    }
    return false;
  }

  async function loadSheetInsured(t, prefetched) {
    const tokenNow = t || token();
    seedSheetInsuredFromPage();
    if (!tokenNow || !state.loaded) {
      render();
      return;
    }
    try {
      if (coverageMerge()) {
        /* 分兩段讀（Pages 每次執行子請求較少）；load() 已讀過就直接用，不重打 */
        const merged = prefetched || await loadSheetParts(tokenNow);
        if (!merged.anyOk) throw new Error(merged.sheetError || '投保試算表讀不到');
        /* 分頁讀不到的訊息已經在「名冊：」顯示，這裡不重複 */
        applySheetInsured(merged.insured || [], merged.sheetError === state.sheetError ? '' : (merged.sheetError || ''));
        render();
        return;
      }
      const res = await fetch('/api/coverage-insured-sheet', {
        headers: { 'X-Skyfun-Session': tokenNow }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || '投保試算表讀不到');
      applySheetInsured(data.insured || [], data.sheetError || '');
    } catch (err) {
      const msg = err.message || '投保試算表讀不到';
      if (!state.sheetInsured.length && msg !== state.sheetError) state.sheetInsuredError = msg;
    }
    render();
  }

  async function loadHireDates(t) {
    const tokenNow = t || token();
    if (!tokenNow || !window.skyfunAuth?.rpc) return;
    try {
      const now = todayTaipei();
      const pad = (n) => String(n).padStart(2, '0');
      const end = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const startDt = new Date(now.getTime());
      startDt.setDate(startDt.getDate() - 7);
      const start = `${startDt.getFullYear()}-${pad(startDt.getMonth() + 1)}-${pad(startDt.getDate())}`;
      const data = await window.skyfunAuth.rpc('admin_points_view', {
        p_token: tokenNow,
        p_start: start,
        p_end: end
      });
      if (!data?.ok) throw new Error(data?.error || '人力明細讀不到');
      const map = new Map();
      (data.staff || []).forEach((row) => {
        const key = norm(row.name);
        if (key && row.hireDate) map.set(key, String(row.hireDate).slice(0, 10));
      });
      state.hireByName = map;
      state.hireError = '';
    } catch (err) {
      state.hireError = err.message || '到職日讀不到';
    }
    render();
  }

  async function loadPlans(t) {
    const tokenNow = t || token();
    if (!tokenNow || !window.skyfunAuth?.rpc) return;
    try {
      const data = await window.skyfunAuth.rpc('biz_coverage_plan_list', { p_token: tokenNow });
      if (!data?.ok) {
        const msg = String(data?.error || '');
        if (/does not exist|不存在|找不到|schema cache|function/i.test(msg) || !data) {
          state.plansReady = false;
          state.plansError = '預計日期存檔尚未開通';
          render();
          return;
        }
        throw new Error(data.error || '預計日期讀不到');
      }
      const map = new Map();
      (data.rows || []).forEach((row) => {
        const key = norm(row.nameKey || row.name);
        if (!key) return;
        map.set(key, {
          leaveDate: row.leaveDate && row.leaveDate !== 'null' ? row.leaveDate : '',
          insureDate: row.insureDate && row.insureDate !== 'null' ? row.insureDate : ''
        });
      });
      state.plans = map;
      state.plansReady = true;
      state.plansError = '';
    } catch (err) {
      const msg = String(err.message || err);
      if (/does not exist|不存在|找不到|schema cache|function|42883/i.test(msg)) {
        state.plansReady = false;
        state.plansError = '預計日期存檔尚未開通';
      } else {
        state.plansReady = false;
        state.plansError = msg;
      }
    }
    render();
  }

  async function loadOverrides(t) {
    const tokenNow = t || token();
    if (!tokenNow || !window.skyfunAuth?.rpc) return;
    try {
      const data = await window.skyfunAuth.rpc('biz_coverage_override_list', {
        p_token: tokenNow,
        p_include_undone: false
      });
      if (!data?.ok) {
        const msg = String(data?.error || '');
        if (/does not exist|不存在|找不到|schema cache|function|42883/i.test(msg) || !data) {
          state.overridesReady = false;
          state.overridesError = '名單覆寫尚未開通';
          render();
          return;
        }
        throw new Error(data.error || '名單覆寫讀不到');
      }
      const map = new Map();
      (data.rows || []).forEach((row) => {
        if (!row || row.active === false || row.undoneAt) return;
        const key = String(row.listKind || '') + ':' + norm(row.nameKey || row.name);
        if (key.length > 2) map.set(key, { action: row.action, name: row.name, reason: row.reason });
      });
      state.overrides = map;
      state.overridesReady = true;
      state.overridesError = '';
      state.people = joinPeople((state.people || []).map((p) => ({
        name: p.name, office: p.office, title: p.title, kind: p.kind, lane: p.lane
      })), state.insured, state.users);
    } catch (err) {
      const msg = String(err.message || err);
      if (/does not exist|不存在|找不到|schema cache|function|42883/i.test(msg)) {
        state.overridesReady = false;
        state.overridesError = '名單覆寫尚未開通';
      } else {
        state.overridesReady = false;
        state.overridesError = msg;
      }
    }
    render();
  }

  /**
   * 證照：一次把全部未投保姓名丟給 Worker，Worker 會逐人向公司系統查明細，人數多時超過單次子請求上限。
   * 改成每批 LICENSE_BATCH 人、一批接一批（間隔 LICENSE_BATCH_GAP_MS）呼叫；任一批失敗就停止，不重試。
   */
  const LICENSE_BATCH = 6;
  const LICENSE_BATCH_GAP_MS = 600;

  async function loadLicenses(t) {
    const tokenNow = t || token();
    if (!tokenNow || !state.loaded) return;
    const names = state.people.filter((person) => !person.insured).map((person) => person.name);
    if (!names.length) {
      state.licenses = {};
      state.licensesLoaded = true;
      state.licenseError = '';
      render();
      return;
    }
    const next = {};
    let failure = '';
    for (let i = 0; i < names.length; i += LICENSE_BATCH) {
      const batch = names.slice(i, i + LICENSE_BATCH);
      if (i > 0) await sleep(LICENSE_BATCH_GAP_MS);
      try {
        const res = await fetch(rpaBase() + '/api/hr/coverage-licenses', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Skyfun-Session': tokenNow
          },
          body: JSON.stringify({ names: batch })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          const raw = String(data.error || '');
          failure = /too many subrequests/i.test(raw) ? '公司系統同步一次要求太多'
            : raw ? raw.slice(0, 80)
            : 'HTTP ' + res.status;
          break;
        }
        (data.people || []).forEach((row) => {
          const key = norm(row.name);
          if (key) next[key] = { status: row.status || '無資料' };
        });
      } catch (err) {
        failure = (err && err.message) ? String(err.message).slice(0, 80) : '連線失敗';
        break;
      }
    }
    if (failure) {
      state.licenses = Object.assign({}, state.licenses, next);
      state.licenseError = '公司系統證照這次讀不到（' + failure + '）';
    } else {
      state.licenses = next;
      state.licensesLoaded = true;
      state.licenseError = '';
    }
    render();
  }

  async function syncRateHistory(t) {
    const tokenNow = t || token();
    if (!tokenNow || !state.loaded || state.hrError) return;
    const all = tally(peopleForSnapshot());
    const payload = {
      day: taipeiDayIso(),
      total: all.total,
      insDone: all.insured,
      boxDone: all.bound,
      insPct: ringPct(all.insured, all.total),
      boxPct: ringPct(all.bound, all.total),
      regions: liveRegionSnapshots()
    };
    try {
      if (payload.insPct != null || payload.boxPct != null) {
        await fetch(`${rpaBase()}/api/hr/coverage-rate-snapshot`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Skyfun-Session': tokenNow
          },
          body: JSON.stringify(payload)
        });
      }
      const histRes = await fetch(`${rpaBase()}/api/hr/coverage-rate-history`, {
        headers: { 'X-Skyfun-Session': tokenNow }
      });
      const hist = await histRes.json().catch(() => ({}));
      if (!histRes.ok || !hist.ok) throw new Error(hist.error || '比率歷史讀不到');
      state.rateHistory = hist.days || [];
      state.rateHistoryError = '';
      state.rateHistoryLoaded = true;
    } catch (err) {
      state.rateHistoryError = err.message || String(err);
      state.rateHistoryLoaded = true;
    }
    render();
  }

  async function loadCases(t) {
    try {
      const caseRes = await fetch(`${rpaBase()}/api/hr/coverage-new-cases`, { headers: { 'X-Skyfun-Session': t } });
      const cases = await caseRes.json().catch(() => ({}));
      if (!caseRes.ok || !cases.ok) {
        state.caseError = cases.error || '新媒合讀不到';
        state.casesLoaded = true;
      } else if (cases.pending) {
        state.caseError = '';
        state.casesLoaded = false;
        if ((state.caseTries || 0) < 8) {
          state.caseTries = (state.caseTries || 0) + 1;
          setTimeout(() => { if (token()) void loadCases(token()); }, 4000);
        } else {
          state.caseError = '案件名單還沒讀完，請再按一次重新整理';
        }
      } else {
        state.cases = cases.cases || [];
        state.caseError = cases.error || '';
        state.casesLoaded = true;
        state.caseTries = 0;
      }
    } catch (err) {
      state.caseError = err.message || String(err);
      state.casesLoaded = true;
    }
    render();
  }

  function onClick(event) {
    if (event.target.closest('.cv-cases') || event.target.closest('.cv-plan-inline')) return;
    const kind = event.target.closest('[data-cv-kind]');
    if (kind) {
      state.kind = kind.getAttribute('data-cv-kind') || 'all';
      render();
      return;
    }
    if (event.target.closest('[data-cv-refresh]')) {
      if (state.capBlocked) {
        state.loaded = false;
        load(false);
        return;
      }
      state.loaded = false;
      load(true);
      return;
    }
    const seniorBtn = event.target.closest('[data-cv-senior-sort]');
    if (seniorBtn) {
      const key = seniorBtn.getAttribute('data-cv-senior-sort');
      if (SENIOR_COLS.some((col) => col.key === key)) {
        const cur = state.seniorSort || { key: 'hire', dir: 'asc' };
        state.seniorSort = cur.key === key ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' };
        render();
      }
      return;
    }
    const foldBtn = event.target.closest('[data-cv-fold]');
    if (foldBtn) {
      const which = foldBtn.getAttribute('data-cv-fold');
      if (which === 'idle' || which === 'busy') {
        state.flagOpen[which] = !state.flagOpen[which];
        render();
      }
      return;
    }
    const sortBtn = event.target.closest('[data-cv-sort]');
    if (sortBtn) {
      const which = sortBtn.getAttribute('data-cv-sort');
      if (which === 'idle') {
        state.idleSortDir = state.idleSortDir === 'desc' ? 'asc' : 'desc';
      } else if (which === 'busy') {
        state.busySortDir = state.busySortDir === 'desc' ? 'asc' : 'desc';
      }
      render();
      return;
    }
    const trendToggle = event.target.closest('[data-cv-trend-toggle]');
    if (trendToggle) {
      state.rateTrendOpen = !state.rateTrendOpen;
      render();
      return;
    }
    const rangeBtn = event.target.closest('[data-cv-trend-range]');
    if (rangeBtn) {
      const next = rangeBtn.getAttribute('data-cv-trend-range');
      if (next === 'day' || next === 'week' || next === 'month') {
        state.rateTrendRange = next;
        render();
      }
      return;
    }
    const regionBtn = event.target.closest('[data-cv-region]');
    if (regionBtn) {
      const mode = regionBtn.getAttribute('data-cv-mode') === 'box' ? 'box' : 'ins';
      const id = regionBtn.getAttribute('data-cv-region') || '';
      state.openRegion[mode] = state.openRegion[mode] === id ? '' : id;
      state.openOffice[mode] = '';
      render();
      return;
    }
    const personBtn = event.target.closest('[data-cv-person]');
    if (personBtn && !personBtn.hasAttribute('data-cv-person-close')) {
      const name = personBtn.getAttribute('data-cv-person') || '';
      state.openPerson = norm(state.openPerson) === norm(name) ? '' : name;
      state.callError = '';
      render();
      return;
    }
    if (event.target.closest('[data-cv-person-close]')) {
      state.openPerson = '';
      state.callError = '';
      render();
      return;
    }
    const office = event.target.closest('[data-cv-office]');
    if (!office) return;
    const mode = office.getAttribute('data-cv-mode') === 'box' ? 'box' : 'ins';
    const name = office.getAttribute('data-cv-office') || '';
    state.openOffice[mode] = state.openOffice[mode] === name ? '' : name;
    render();
  }

  function readCase(tr) {
    const matchNo = tr.getAttribute('data-cv-case') || '';
    const row = state.cases.find((item) => item.matchNo === matchNo);
    if (!row) return null;
    const field = (key) => tr.querySelector(`[data-cv-field="${key}"]`);
    const saved = {
      extension: String(field('extension')?.value || '').trim(),
      note: String(field('note')?.value || '').trim(),
      landlordDone: !!field('landlordDone')?.checked,
      tenantDone: !!field('tenantDone')?.checked,
      serviceDone: !!field('serviceDone')?.checked,
      paymentDone: !!field('paymentDone')?.checked,
      anomalyDone: !!field('anomalyDone')?.checked
    };
    return { row, saved };
  }

  async function onChange(event) {
    const planInput = event.target.closest('[data-cv-plan]');
    if (planInput) {
      if (!state.plansReady || !canEditLists()) return;
      const name = planInput.getAttribute('data-cv-plan-name') || '';
      const key = norm(name);
      if (!key) return;
      const root = planInput.closest('.cv-plan-inline') || planInput.parentElement;
      const leaveEl = root && root.querySelector('[data-cv-plan="leaveDate"]');
      const insureEl = root && root.querySelector('[data-cv-plan="insureDate"]');
      const leaveDate = String(leaveEl && leaveEl.value || '').trim();
      const insureDate = String(insureEl && insureEl.value || '').trim();
      const prev = state.plans.get(key) || {};
      state.plans.set(key, { leaveDate, insureDate });
      try {
        const data = await window.skyfunAuth.rpc('biz_coverage_plan_save', {
          p_token: token(),
          p_data: { name, leaveDate, insureDate }
        });
        if (!data?.ok) throw new Error(data?.error || '預計日期存檔失敗');
        if (data.row) {
          state.plans.set(norm(data.row.nameKey || name), {
            leaveDate: data.row.leaveDate && data.row.leaveDate !== 'null' ? data.row.leaveDate : '',
            insureDate: data.row.insureDate && data.row.insureDate !== 'null' ? data.row.insureDate : ''
          });
        }
        state.plansError = '';
      } catch (err) {
        state.plans.set(key, prev);
        state.plansError = err.message || String(err);
        render();
      }
      return;
    }
    const tr = event.target.closest('[data-cv-case]');
    if (!tr) return;
    const packed = readCase(tr);
    if (!packed) return;
    if (packed.saved.extension && !/^\d{1,8}$/.test(packed.saved.extension)) {
      state.extDraft = state.extDraft || {};
      state.extDraft[packed.row.matchNo] = packed.saved.extension;
      state.callError = '分機請填數字';
      render();
      return;
    }
    if (state.extDraft) delete state.extDraft[packed.row.matchNo];
    state.callError = '';
    try {
      const data = await window.skyfunAuth.rpc('biz_coverage_call_save', {
        p_token: token(),
        p_data: {
          matchNo: packed.row.matchNo,
          salesName: packed.row.salesName,
          office: packed.row.office,
          address: packed.row.address,
          leaseStart: packed.row.leaseStart,
          landlordName: packed.row.landlordName,
          tenantName: packed.row.tenantName,
          ...packed.saved
        }
      });
      if (!data?.ok) throw new Error(data?.error || '儲存失敗');
      if (data.row) state.calls.set(data.row.matchNo, data.row);
    } catch (err) {
      state.callError = err.message || String(err);
    }
    render();
  }

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const foldBtn = event.target && event.target.closest ? event.target.closest('[data-cv-fold]') : null;
    if (!foldBtn) return;
    event.preventDefault();
    foldBtn.click();
  });

  function bind() {
    pages().forEach(({ el }) => {
      if (el.dataset.cvBound === '1') return;
      el.dataset.cvBound = '1';
      const body = el.querySelector('.cv-body');
      if (body) {
        body.addEventListener('click', onClick);
        body.addEventListener('change', onChange);
      }
      new MutationObserver(() => {
        if (!el.classList.contains('hidden')) load(false);
      }).observe(el, { attributes: true, attributeFilter: ['class'] });
    });
    document.addEventListener('skyfun-auth-ready', () => {
      if (!pages().some(({ el }) => !el.classList.contains('hidden'))) return;
      if (state.loaded) render();
      else load(false);
    });
    render();
    if (token() && pages().some(({ el }) => !el.classList.contains('hidden'))) load(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
