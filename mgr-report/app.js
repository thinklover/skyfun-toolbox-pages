(() => {
  const NAV = ['總表數據管理','案件管理','組織管理','包租管理','政策戶管理','新件管理','續約管理','應收帳管理','業務績效表','證照檢核','開發管理','報修管理'];
  const LEASE_TARGET_RATE = 0.50;
  const WEAK_TARGET_RATE = 0.5;
  const NEW_TARGET_RATE = 0.9;
  const RENEW_TARGET_RATE = 0.8;
  const RENEW_LEAD1_RATE = 0.8;
  const RENEW_LEAD2_RATE = 0.7;
  const NEW_CHILDREN = ['新媒合','新媒合-多元-直','新媒合-多元-間','新媒合-爬蟲','新媒合-客服-直','新媒合-客服-間','新媒合-寄居蟹轉銜案','新媒合-跨區派案-直','新媒合-跨區派案-間','新媒合-電銷-直','新媒合-電銷-間'];
  const CASE_LEAVES = ['代管轉包租','包租轉代管','到期再媒合', ...NEW_CHILDREN, '解約再媒合','續約'];
  const CITIES = ['基隆市','新北市','臺北市','桃園市','新竹市','新竹縣','宜蘭縣','臺中市','彰化縣','南投縣','嘉義市','嘉義縣','臺南市','高雄市'];
  const SUPPORT_CITY_PFX = '支援:';
  const SUPPORT_CITY_IDS = CITIES.map(c => SUPPORT_CITY_PFX + c);
  const isSupportCityId = id => String(id || '').startsWith(SUPPORT_CITY_PFX);
  const supportCityName = id => String(id || '').slice(SUPPORT_CITY_PFX.length);
  /* T-263：續約比較表「業務支援管理部 → 未判定縣市」列（內部 id，不出現在篩選樹） */
  const RN_UNKNOWN_CITY = '未判定縣市';
  const SUPPORT_UNKNOWN_CITY_ID = SUPPORT_CITY_PFX + RN_UNKNOWN_CITY;
  const DEPT_CITY = {
    '01': '臺北市',
    '03': '桃園市',
    '04': '臺中市',
    '05': '臺南市',
    '06': '高雄市',
    '07': '嘉義市',
    '08': '南投縣',
    '09': '彰化縣',
    '12': '基隆市',
    '13': '宜蘭縣',
    '30': '新竹市'
  };
  function staffDeptCity(s) {
    const raw = String((s && (s.dept != null && s.dept !== '' ? s.dept : s.department)) || '').trim();
    if (!raw) return '';
    if (/大台北/.test(raw)) return '臺北市';
    const code = (raw.match(/\d+/) || [''])[0];
    if (DEPT_CITY[code]) return DEPT_CITY[code];
    if (DEPT_CITY[raw]) return DEPT_CITY[raw];
    return '';
  }
  const CITIES_NS = ['基隆市','臺北市','新北市','桃園市','新竹市','新竹縣','臺中市','彰化縣','南投縣','嘉義市','嘉義縣','臺南市','高雄市','宜蘭縣'];
  const PERIODS = ['2期','3期','3-1期','4期','4-1期','5期'];
  const REGIONS = {
    '雙北/基/宜': ['北一處','北二處','北三處','北四處','北五處','北六處','基一處','基二處','基三處','宜一處','宜二處','宜三處','蘆洲處'],
    '桃/竹/中/彰/投/嘉': ['桃一處','桃二處','桃三處','林口處','竹一處','竹二處','中一處','中二處','中三處','中四處','中五處','中六處','中七處','投一處','嘉一處','嘉二處','彰一處','彰二處'],
    '台南': ['南一處','南二處','南三處','南四處','南五處','南六處'],
    '高雄': ['高一處','高二處','高三處','高四處','高五處','高六處']
  };
  const CITY_REGIONS = [
    { id: '雙北/基/宜', cities: ['臺北市', '新北市', '基隆市', '宜蘭縣'] },
    { id: '桃/竹/中/彰/投/嘉', cities: ['桃園市', '新竹市', '新竹縣', '臺中市', '彰化縣', '南投縣', '嘉義市', '嘉義縣'] },
    { id: '台南', cities: ['臺南市'] },
    { id: '高雄', cities: ['高雄市'] }
  ];
  const SALES_OFFICES = Object.values(REGIONS).flat();
  const MULTI_OFFICES = ['多元-全居','多元-新北大管家','多元-合宜','多元-寓見','多元-都營','多元-紅租','多元開發部'];
  const BACK_OFFICES = ['財務會計部','人資部','總經理室','行銷企劃處','市調部','教育訓練部','星華整租','星耀'];
  const VALID_STATUS = new Set(['已生效','已生效(更換房東客)','更換房東房客','更換房東客(未送件)','更換房東客(審核中)','待產編','預審中','預審中已財調','預審中未財調','預審退件(預審中)','預審退件(預審中已財調)','預審退件(預審中未財調)','預審通過','複審中','複審退件(待產編)','複審退件(複審中)','複審退件(複審通過)','複審通過']);
  const PAGE = 40;
  const C_TARGET = '#1e3a8a';
  const C_ACTUAL = '#3b82f6';
  const C_YOY = '#22c55e';
  const LOOKUP = window.DASH_LOOKUP || { owners: {}, settlement: {}, targets: [] };
  LOOKUP.owners = LOOKUP.owners || {};
  LOOKUP.owners['基一處'] = '張議陽';
  LOOKUP.owners['南二處'] = '葉建志';
  LOOKUP.owners['北二處'] = '涂雅雯';
  LOOKUP.owners['北三處'] = null;
  LOOKUP.owners['雙北/基/宜'] = '王凱靖';
  (LOOKUP.targets || []).forEach(t => {
    if (Number(t.year) !== 2026) return;
    if (t.office === '北二處') t.months = Object.assign({}, t.months || {}, { 12: 24, '12': 24 });
    if (t.office === '北三處') t.months = Object.assign({}, t.months || {}, { 12: 0, '12': 0 });
  });
  const FORECAST_SKIP = new Set(['電服部', '業務支援管理部', '電銷部']);
  const FORECAST = (() => {
    const raw = window.DASH_FORECAST || { rows: [] };
    const rows = (raw.rows || []).filter(t => t && t.office && !FORECAST_SKIP.has(t.office));
    rows.forEach(t => {
      if (Number(t.year) !== 2026) return;
      if (t.office === '北五處') t.months = Object.assign({}, t.months || {}, { 10: 35, '10': 35 });
      if (t.office === '北二處') t.months = Object.assign({}, t.months || {}, { 12: 24, '12': 24 });
      if (t.office === '北三處') t.months = Object.assign({}, t.months || {}, { 12: 0, '12': 0 });
    });
    return Object.assign({}, raw, { rows });
  })();

  const $ = id => document.getElementById(id);
  const toast = (msg, ms) => { const t = $('toast'); t.textContent = msg; t.classList.remove('hidden'); setTimeout(() => t.classList.add('hidden'), ms || 2200); };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const judgeP = (label, body) => `<p><span class="judge-k">${esc(label)}：</span>${esc(String(body == null ? '' : body).replace(/\(/g, '（').replace(/\)/g, '）'))}</p>`;
  function setPieUnit(cardSel) {
    const el = document.querySelector(cardSel + ' .pie-foot');
    if (el) el.textContent = '';
  }
  const fmt = n => {
    const v = Math.round(Number(n) || 0);
    const sign = v < 0 ? '-' : '';
    return sign + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  };
  const pad = n => String(n).padStart(2, '0');
  const rocToDate = s => {
    if (!s) return null;
    const p = String(s).split(/[/-]/).map(Number);
    if (p.length < 3) return null;
    return new Date(p[0] + 1911, p[1] - 1, p[2]);
  };
  const rocToDateFlex = s => {
    if (!s) return null;
    const p = String(s).split(/[/-]/).map(Number);
    if (p.length >= 3 && p[1] && p[2]) return new Date(p[0] + 1911, p[1] - 1, p[2]);
    if (p.length >= 2 && p[1]) return new Date(p[0] + 1911, p[1] - 1, 1);
    return null;
  };
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const slash = d => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  const showDate = s => { const d = rocToDate(s); return d ? slash(d) : (s || ''); };
  const pct = n => `${(Number(n) * 100).toFixed(2)}%`;
  const signedNum = n => {
    const v = Math.round(Number(n) || 0);
    return `${v > 0 ? '+' : ''}${fmt(v)}`;
  };
  const kpiNeg = n => {
    const v = Math.round(Number(n) || 0);
    return `<span class="${v < 0 ? 'neg' : ''}">${signedNum(v)}</span>`;
  };
  const signed = n => {
    const v = Math.round(Number(n) || 0);
    const cls = v > 0 ? 'up' : (v < 0 ? 'down' : '');
    return `<span class="delta ${cls}${v < 0 ? ' thin' : ''}">${signedNum(v)}</span>`;
  };
  const roc = d => `${d.getFullYear() - 1911}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  const sameDay = (a, b) => a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const inRange = (d, a, b) => d && d >= a && d <= b;
  const normCity = s => String(s || '').replace(/台/g, '臺');
  function cityOfLease(r) {
    const raw = normCity(String((r && (r.addr || r.a)) || '').replace(/\s+/g, ''));
    const head = raw.slice(0, 3);
    if (CITIES.includes(head)) return head;
    const c = normCity(r && r.city);
    if (CITIES.includes(c)) return c;
    return '';
  }
  function citySet(rows) {
    return new Set((rows || []).map(cityOfLease).filter(c => CITIES.includes(c)));
  }
  function cityCount(rows) {
    return citySet(rows).size;
  }
  const monthStart = d => new Date(d.getFullYear(), d.getMonth(), 1);
  const monthEnd = d => new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, d.getDate());
  const lastCompleteMonth = (today) => {
    const d = new Date(today.getFullYear(), today.getMonth(), 0);
    return { start: monthStart(d), end: d };
  };

  function taiwanNow() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const g = k => Number(parts.find(p => p.type === k).value);
    return new Date(g('year'), g('month') - 1, g('day'));
  }
  function currentMonthRange(base) {
    const d = base || taiwanNow();
    const stl = LOOKUP.settlement[`${d.getFullYear()}-${pad(d.getMonth() + 1)}`];
    const start = stl && stl.leaseStart ? parseIso(stl.leaseStart) : monthStart(d);
    const end = stl && stl.leaseEnd ? parseIso(stl.leaseEnd) : monthEnd(d);
    return { start, end };
  }
  const now = taiwanNow();
  const defaultMonth = currentMonthRange(now);
  const state = {
    nav: '總表數據管理',
    types: [...NEW_CHILDREN],
    offices: ['__ALL__'],
    cities: [...CITIES],
    periods: [...PERIODS],
    start: defaultMonth.start,
    end: defaultMonth.end,
    page: 1,
    trendGrain: 'month',
    cmpGrain: 'month',
    cmpSort: '',
    cmpTblSort: '',
    cmpTblDir: 'desc',
    cmpOpen: ['全公司'],
    typeGrain: 'month',
    typeFilter: '新媒合',
    typeOpen: ['全公司'],
    typeFocus: '全公司',
    typeStaffOpen: false,
    typeStaffSort: 'total',
    typeStaffDir: 'desc',
    typeTblSort: '',
    typeTblDir: 'desc',
    srcGrain: 'month',
    srcFilter: '全部',
    srcOpen: ['全公司', '__SEL__'],
    srcFocus: '全公司',
    srcStaffOpen: false,
    srcStaffSort: 'ref',
    srcStaffDir: 'desc',
    srcTblSort: '',
    srcTblDir: 'desc',
    houseGrain: 'month',
    houseFilter: '全部',
    houseOpen: ['全公司', '__SEL__'],
    houseFocus: '全公司',
    houseStaffOpen: false,
    houseStaffSort: 'total',
    houseStaffDir: 'desc',
    houseTblSort: '',
    houseTblDir: 'desc',
    famGrain: 'month',
    famOpen: ['全公司', '__SEL__'],
    famFocus: '全公司',
    famStaffOpen: false,
    famStaffSort: 'total',
    famStaffDir: 'desc',
    famTblSort: '',
    famTblDir: 'desc',
    famHide: { 新婚: false, 育兒: false },
    famCmpKey: 'mix',
    revGrain: 'month',
    revFilter: '全部',
    revOpen: ['全公司', '__SEL__'],
    revFocus: '全公司',
    revStaffOpen: false,
    revStaffSort: 'done',
    revStaffDir: 'desc',
    revTblSort: '',
    revTblDir: 'desc',
    growGrain: 'month',
    growPick: 0,
    growStaffOpen: false,
    growStaffSort: 'total',
    growStaffDir: 'desc',
    growOpen: ['全公司'],
    growTblSort: '',
    growTblDir: 'desc',
    growFocus: '全公司',
    growMonthOpen: [],
    growHide: { 目標: false, 同期: false, 實績: false },
    cityGrowGrain: 'month',
    cityGrowPick: 0,
    cgStaffOpen: false,
    cityGrowStaffSort: 'total',
    cityGrowStaffDir: 'desc',
    cgStaffSort: 'total',
    cgStaffDir: 'desc',
    cityGrowOpen: ['全公司'],
    cityGrowTblSort: '',
    cityGrowTblDir: 'desc',
    cityGrowFocus: '全公司',
    cityGrowMonthOpen: [],
    cityGrowHide: { 同期: false, 實績: false },
    lzGrowGrain: 'month',
    lzGrowPick: 0,
    lzGrowStaffOpen: false,
    lzGrowStaffSort: 'total',
    lzGrowStaffDir: 'desc',
    lzGrowTblSort: '',
    lzGrowTblDir: 'desc',
    lzGrowOpen: ['全公司'],
    lzGrowFocus: '全公司',
    lzGrowMonthOpen: [],
    lzGrowHide: { 目標: false, 同期: false, 實績: false },
    wkGrowGrain: 'month',
    wkGrowPick: 0,
    wkGrowStaffOpen: false,
    wkGrowStaffSort: 'total',
    wkGrowStaffDir: 'desc',
    wkGrowTblSort: '',
    wkGrowTblDir: 'desc',
    wkGrowOpen: ['全公司'],
    wkGrowFocus: '全公司',
    wkGrowMonthOpen: [],
    wkGrowHide: { 目標: false, 同期: false, 實績: false },
    nwGrowGrain: 'month',
    nwGrowPick: 0,
    nwGrowStaffOpen: false,
    nwGrowStaffSort: 'total',
    nwGrowStaffDir: 'desc',
    nwGrowTblSort: '',
    nwGrowTblDir: 'desc',
    nwGrowOpen: ['全公司'],
    nwGrowFocus: '全公司',
    nwGrowMonthOpen: [],
    nwGrowHide: { 目標: false, 同期: false, 實績: false },
    lzCgGrain: 'month', lzCgPick: 0, lzCgStaffOpen: false, lzCgStaffSort: 'total', lzCgStaffDir: 'desc',
    lzCgTblSort: '', lzCgTblDir: 'desc', lzCgOpen: ['全公司'], lzCgFocus: '全公司', lzCgMonthOpen: [], lzCgHide: { 同期: false, 實績: false },
    wkCgGrain: 'month', wkCgPick: 0, wkCgStaffOpen: false, wkCgStaffSort: 'total', wkCgStaffDir: 'desc',
    wkCgTblSort: '', wkCgTblDir: 'desc', wkCgOpen: ['全公司'], wkCgFocus: '全公司', wkCgMonthOpen: [], wkCgHide: { 同期: false, 實績: false },
    nwCgGrain: 'month', nwCgPick: 0, nwCgStaffOpen: false, nwCgStaffSort: 'total', nwCgStaffDir: 'desc',
    nwCgTblSort: '', nwCgTblDir: 'desc', nwCgOpen: ['全公司'], nwCgFocus: '全公司', nwCgMonthOpen: [], nwCgHide: { 同期: false, 實績: false },
    fcstGrain: 'week',
    fcstFocus: '營業部',
    fcstOpen: ['營業部'],
    fcstHide: { 目標: false, 同期: false, 實績: false },
    fcstTblSort: '',
    fcstTblDir: 'desc',
    fcstStaffOpen: false,
    fcstStaffSort: 'total',
    fcstStaffDir: 'desc',
    crabGrain: 'month',
    crabPick: 0,
    crabStaffOpen: false,
    crabStaffSort: 'total',
    crabStaffDir: 'desc',
    crabOpen: ['全公司'],
    crabFocus: '全公司',
    crabMonthOpen: [],
    staffCase: null,
    caseSortKey: 'ls',
    caseSortDir: 'desc',
    salesNatGrain: 'month',
    natBand: 'all',
    natTblSort: 'n',
    natTblDir: 'desc',
    natPerson: null,
    natOffice: null,
    perfQ: '',
    lzTrendGrain: 'month',
    lzCmpGrain: 'month',
    lzCmpSort: '',
    lzCmpDir: 'desc',
    lzCmpOpen: ['全公司'],
    lzCmpFocus: '',
    lzTypeGrain: 'month',
    lzTypeOpen: ['全公司'],
    lzTypeFocus: '全公司',
    lzTypeTblSort: '',
    lzTypeTblDir: 'desc',
    lzTypeStaffOpen: false,
    lzTypeStaffSort: 'total',
    lzTypeStaffDir: 'desc',
    lzRevGrain: 'month',
    lzRevOpen: ['全公司'],
    lzRevFocus: '全公司',
    lzRevTblSort: '',
    lzRevTblDir: 'desc',
    lzRevStaffOpen: false,
    lzRevStaffSort: 'done',
    lzRevStaffDir: 'desc',
    wkTrendGrain: 'month',
    wkCmpGrain: 'month',
    wkCmpSort: '',
    wkCmpDir: 'desc',
    wkCmpOpen: ['全公司'],
    wkCmpFocus: '',
    wkTypeGrain: 'month',
    wkTypeOpen: ['全公司'],
    wkTypeFocus: '全公司',
    wkTypeTblSort: '',
    wkTypeTblDir: 'desc',
    wkTypeStaffOpen: false,
    wkTypeStaffSort: 'total',
    wkTypeStaffDir: 'desc',
    wkRevGrain: 'month',
    wkRevOpen: ['全公司'],
    wkRevFocus: '全公司',
    wkRevTblSort: '',
    wkRevTblDir: 'desc',
    wkRevStaffOpen: false,
    wkRevStaffSort: 'done',
    wkRevStaffDir: 'desc',
    nwTrendGrain: 'month',
    nwCmpGrain: 'month',
    nwCmpSort: '',
    nwCmpDir: 'desc',
    nwCmpOpen: ['全公司'],
    nwCmpFocus: '',
    nwTypeGrain: 'month',
    nwTypeOpen: ['全公司'],
    nwTypeFocus: '全公司',
    nwTypeTblSort: '',
    nwTypeTblDir: 'desc',
    nwTypeStaffOpen: false,
    nwTypeStaffSort: 'total',
    nwTypeStaffDir: 'desc',
    nwRevGrain: 'month',
    nwRevOpen: ['全公司'],
    nwRevFocus: '全公司',
    nwRevTblSort: '',
    nwRevTblDir: 'desc',
    nwRevStaffOpen: false,
    nwRevStaffSort: 'done',
    nwRevStaffDir: 'desc',
    arCt: '轉租',
    arAgeOpen: ['全公司'],
    arAgeFocus: '全公司',
    arAgeTblSort: '',
    arAgeTblDir: 'desc',
    arStOpen: ['全公司'],
    arStFocus: '全公司',
    arStTblSort: '',
    arStTblDir: 'desc',
    arStCt: '轉租',
    arStBand: 'all',
    arStaffOpen: false,
    arWatchOpen: ['全公司'],
    arWatchFocus: '全公司',
    arWatchBand: 'b30',
    arWatchCt: '轉租',
    arWatchStaffOpen: false,
    arAgOpen: ['全公司'],
    arAgFocus: '全公司',
    arAgBand: 'all',
    arAgCt: '轉租',
    arAgAgent: '',
    arAgStaffOpen: false,
    arAgCaseQ: '',
    arAgTn: '',
    arAgMarkTot: false,
    arStaffSort: 'amt',
    arStaffDir: 'desc',
    arDebtorTblSort: 'amt',
    arDebtorTblDir: 'desc',
    arDebtCt: '轉租',
    arDebtOff: 'all',
    arDebtBand: 'all',
    arDebtStaffOpen: false,
    arDebtTn: '',
    arDebtAddr: '',
    arDebtCaseQ: '',
    arAgentSort: 'amt',
    arAgentDir: 'desc',
    rnGrowGrain: 'month',
    rnGrowPick: 0,
    rnGrowStaffOpen: false,
    rnGrowStaffSort: 'due',
    rnGrowStaffDir: 'desc',
    rnGrowHide: { 目標: false, 實績: false, 同期: false },
    rnGrowMetric: 'month',
    rnGrowOpen: ['全公司'],
    rnGrowFocus: '全公司',
    rnGrowMonthOpen: [],
    rnGrowTblSort: '',
    rnGrowTblDir: 'desc',
    rnConvGrain: 'month',
    rnConvPick: 0,
    rnConvStaffOpen: false,
    rnConvStaffSort: 'due',
    rnConvStaffDir: 'desc',
    rnConvCaseBand: 'due',
    rnConvCaseQ: '',
    rnConvCaseAgent: '',
    rnConvHide: { 代轉包: false, 包轉代: false, 三年代管: false },
    rnConvMetric: 'month',
    rnConvOpen: ['全公司'],
    rnConvFocus: '全公司',
    rnConvMonthOpen: [],
    rnConvTblSort: '',
    rnConvTblDir: 'desc',
    rnConvRank: 'toLease',
    rnConvCmpFocus: 'toLease',
    rnConvCmpCase: null,
    rnTrendGrain: 'month',
    rnTrendMetric: 'month',
    rnCmpGrain: 'month',
    rnCmpSort: '',
    rnCmpDir: 'desc',
    rnCmpOpen: ['全公司'],
    rnCmpFocus: '',
    rnProgGrain: 'month',
    rnProgMetric: 'month',
    rnProgPick: 0,
    rnProgOpen: ['全公司'],
    rnProgCmpOpen: [],
    rnProgCmpFocus: 'work',
    rnProgCmpCase: null,
    rnWatchGrain: 'month',
    rnWatchPick: 0,
    rnWatchMode: 'd30',
    rnWatchStaffOpen: false,
    rnWatchStaffSort: 'd30',
    rnWatchStaffDir: 'desc',
    rnWatchCaseBands: ['d30'],
    rnWatchCaseAgent: '',
    rnWatchCaseQ: '',
    rnWatchOpen: ['全公司'],
    rnWatchFocus: '全公司',
    rnWatchTblSort: '',
    rnWatchTblDir: 'desc',
    rnWatchCmpCase: null,
    rnWatchHide: { '倒數30天': false, '倒數60天': false, '到期未續': false, '提前解約': false },
    rnYearQ: '',
    rnYearStaffSort: 'ytd',
    rnYearStaffDir: 'desc',
    rnYearCase: null,
    rnProgFocus: '全公司',
    rnProgTblSort: '',
    rnProgTblDir: 'desc',
    rnProgStaffOpen: false,
    rnProgStaffSort: 'work',
    rnProgStaffDir: 'desc',
    rnProgCaseBands: ['unassign', 'miss', 'early'],
    rnProgCaseAgent: '',
    rnProgCaseQ: '',
    rnProgHide: { 續約作業進行中: false, 到期未續約: false, 提前解約: false },
    orgGrain: 'month',
    orgPick: 0,
    orgStaffOpen: false,
    orgStaffSort: 'n',
    orgStaffDir: 'desc',
    orgIdleBand: 'all',
    orgMemBand: 'all',
    orgMemTen: 'all',
    orgMemIdle: 'all',
    orgMemSort: 'rank',
    orgMemDir: 'asc',
    orgMemQ: '',
    orgMemSt: 'on',
    orgTenPick: 'm0',
    orgRankPick: '',
    orgMemPick: '',
    orgMemJudgeKind: '',
    orgHrGrain: 'month',
    orgHrPeopleOpen: false,
    orgHrPeopleKey: 'on',
    orgCmpPick: 'act',
    orgStaffFilter: null,
    orgFlowGrain: 'month',
    orgFlowOpen: ['全公司'],
    orgFlowPick: '',
    orgFlowRankMetric: 'on',
    orgFlowPeopleOpen: false,
    orgFlowPeopleKey: 'left',
    orgFlowTitle: '',
    orgFlowYm: null,
    sumTab: 'kpi',
    sumGrain: 'month',
    sumPick: 0,
    sumScope: '全公司',
    sumHideZero: true,
    sumArCt: '轉租',
    sumKpiSort: null,
    sumKpiMarkBu: null,
    sumKpiMarkReg: null,
    sumWeekFocus: [],
    sumWeekKpiSort: null,
    sumWeekKpiMark: null,
    sumClosed: [],
    arCaseQ: '',
    arCaseFold: false
  };
  const draft = {};
  let charts = {};
  const staffPeople = { rev: [], src: [], house: [], fam: [], type: [], crab: [], grow: [], cg: [], fcst: [], lzGrow: [], wkGrow: [], nwGrow: [], lzCg: [], wkCg: [], nwCg: [], nat: [], lzType: [], lzRev: [], wkType: [], wkRev: [], nwType: [], nwRev: [], ar: [], rnGrow: [], rnConv: [], rnProg: [], rnWatch: [], rnYear: [], org: [], orgMem: [] };
  const ROWS = window.CONTRACTS || [];
  for (let i = 0; i < ROWS.length; i++) {
    const r = ROWS[i];
    const d = rocToDate(r.ls);
    r._lsT = d ? d.getTime() : NaN;
  }
  let rowPool = { sig: '', map: Object.create(null) };
  const dashPaint = { lease: '', weak: '', new: '', renew: '' };
  let dashJob = 0;
  function filterSig() {
    const off = selectedOffices();
    return [
      (state.types || []).join('\0'),
      isNewMatchAllSelected() ? '1' : '0',
      off ? [...off].join('\0') : '*',
      (state.offices || []).filter(isSupportCityId).join('\0'),
      state.cities.length === CITIES.length ? '*' : (state.cities || []).join('\0'),
      state.periods.length === PERIODS.length ? '*' : (state.periods || []).join('\0')
    ].join('|');
  }
  function cachedPool(key, build) {
    const sig = filterSig();
    if (rowPool.sig !== sig) rowPool = { sig, map: Object.create(null) };
    if (!rowPool.map[key]) rowPool.map[key] = build();
    return rowPool.map[key];
  }
  function sliceByRange(list, start, end, offices) {
    const a = start.getTime(), b = end.getTime();
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!officeSetHasRow(offices, r, r.so)) continue;
      const t = r._lsT;
      if (t === t && t >= a && t <= b) out.push(r);
    }
    return out;
  }
  function clearDashCache() {
    rowPool = { sig: '', map: Object.create(null) };
    dashPaint.lease = dashPaint.weak = dashPaint.new = dashPaint.renew = '';
  }
  const STAFF = (window.STAFF_META && window.STAFF_META.staff) || [];
  const STAFF_HR = (window.STAFF_HR && window.STAFF_HR.staff) || [];
  const STAFF_HR_BY_ID = new Map(STAFF_HR.map(s => [s.id, s]));
  const STAFF_HR_BY_NAME = new Map();
  STAFF_HR.forEach(s => {
    STAFF_HR_BY_NAME.set(s.name, s);
    if (s.officeName) STAFF_HR_BY_NAME.set(s.name + '\t' + s.officeName, s);
  });
  const STAFF_BY_ID = new Map(STAFF.map(s => [s.id, s]));
  const STAFF_BY_NAME = new Map();
  STAFF.forEach(s => {
    STAFF_BY_NAME.set(s.name, s);
    if (s.officeName) STAFF_BY_NAME.set(s.name + '\t' + s.officeName, s);
  });
  const ARREARS = (window.ARREARS && window.ARREARS.rows) || [];
  const AR_AGE = [
    { id: 'b17', lab: '1-7天', lo: 0, hi: 7 },
    { id: 'b814', lab: '8-14天', lo: 8, hi: 14 },
    { id: 'b1529', lab: '15-29天', lo: 15, hi: 29 },
    { id: 'b30', lab: '30天以上', lo: 30, hi: null }
  ];
  const AR_CASE_BANDS = [
    { id: 'b30', lab: '逾期30天' },
    { id: 'b1529', lab: '逾期15-29天' },
    { id: 'b814', lab: '逾期7-14天' },
    { id: 'b17', lab: '逾期1-7天' }
  ];
  const AR_STATUS = [
    { id: 'paid', lab: '已繳款' },
    { id: 'unpaid', lab: '未繳款' },
    { id: 'pending', lab: '未處理完成' },
    { id: 'legal', lab: '預計送法務部' }
  ];
  function arAgeBand(days) {
    const d = Number(days) || 0;
    if (d <= 7) return 'b17';
    if (d <= 14) return 'b814';
    if (d <= 29) return 'b1529';
    return 'b30';
  }
  function arStatusOf(r) {
    const amt = Number(r.amt) || 0;
    const t = String(r.ast || r.arrearsStatusText || '');
    if (amt <= 0 || /已繳/.test(t)) return 'paid';
    if ((Number(r.days) || 0) >= 30 || /法務/.test(t)) return 'legal';
    if (/未繳款/.test(t) && !/未處理/.test(t)) return 'unpaid';
    return 'pending';
  }
  function arNum(v) {
    if (v == null || v === '') return null;
    const n = Number(String(v).replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  function arRecvOf(r) {
    const direct = arNum(r.recv ?? r.received ?? r.paidAmt ?? r.receivedAmount);
    if (direct != null) return direct;
    const bill = arNum(r.bill ?? r.receivable ?? r.receivableAmount);
    const amt = arNum(r.amt) || 0;
    if (bill != null) return Math.max(0, bill - amt);
    return 0;
  }
  function arWarnOf(days) {
    const id = arAgeBand(days);
    return AR_CASE_BANDS.find(b => b.id === id) || AR_CASE_BANDS[3];
  }
  function arMoney(n, amt) {
    return `${fmt(n)}筆／$${fmt(amt)}`;
  }
  const MATCH_EXTRA = (window.MATCH_EXTRA && window.MATCH_EXTRA.rows) || [];
  const MATCH_EXTRA_BY_ID = new Map(MATCH_EXTRA.map(x => [x.id, x]));
  const MATCH_EXTRA_BY_N = new Map();
  MATCH_EXTRA.forEach(x => { if (x.n) MATCH_EXTRA_BY_N.set(x.n, x); });
  const ID_CLASS = window.ID_CLASS || {};
  const NL_CLASS = window.NL_CLASS || {};
  const RENEWALS = (window.RENEWALS && window.RENEWALS.rows) || [];
  function arContractOf(id) {
    if (!arContractOf.map) {
      const m = new Map();
      const add = r => { if (r && r.id != null && !m.has(String(r.id))) m.set(String(r.id), r); };
      ROWS.forEach(add);
      MATCH_EXTRA.forEach(add);
      RENEWALS.forEach(add);
      arContractOf.map = m;
    }
    return arContractOf.map.get(String(id == null ? '' : id)) || MATCH_EXTRA_BY_ID.get(id) || MATCH_EXTRA_BY_ID.get(String(id)) || null;
  }
  function arContractByNo(n) {
    if (!n) return null;
    if (!arContractByNo.map) {
      const m = new Map();
      const add = r => {
        const k = r && (r.n || r.rel);
        if (k && !m.has(String(k))) m.set(String(k), r);
      };
      ROWS.forEach(add);
      MATCH_EXTRA.forEach(add);
      RENEWALS.forEach(add);
      arContractByNo.map = m;
    }
    return arContractByNo.map.get(String(n)) || MATCH_EXTRA_BY_N.get(n) || MATCH_EXTRA_BY_N.get(String(n)) || null;
  }
  function arContractGuess(r) {
    if (!arContractGuess.idx) {
      const idx = new Map();
      const dups = new Set();
      const byAg = new Map();
      const add = (row, agent, office) => {
        if (!row || !agent || !office) return;
        const gkey = String(agent) + '\t' + String(office) + '\t' + String(row.ct || '');
        if (!byAg.has(gkey)) byAg.set(gkey, []);
        byAg.get(gkey).push(row);
        const rent = Number(row.rent);
        if (!rent) return;
        const key = gkey + '\t' + rent;
        if (dups.has(key)) return;
        const cur = idx.get(key);
        if (!cur) { idx.set(key, row); return; }
        if (row.id === cur.id) return;
        const better = row.st === '已生效' && cur.st !== '已生效';
        const worse = cur.st === '已生效' && row.st !== '已生效';
        if (better) idx.set(key, row);
        else if (!worse) { dups.add(key); idx.delete(key); }
      };
      ROWS.forEach(row => {
        add(row, row.eu, row.eo);
        add(row, row.sl, row.so);
      });
      MATCH_EXTRA.forEach(row => {
        add(row, row.eu, row.eo);
        add(row, row.sl, row.so);
      });
      RENEWALS.forEach(row => add(row, row.ag, row.of));
      arContractGuess.idx = idx;
      arContractGuess.byAg = byAg;
    }
    const gkey = String(r.agent || '') + '\t' + String(r.office || '') + '\t' + String(r.ct || '');
    const amt = Number(r.amt) || 0;
    const exact = arContractGuess.idx.get(gkey + '\t' + amt);
    if (exact) return exact;
    const rd = rocToDate(r.rd);
    const list = arContractGuess.byAg.get(gkey) || [];
    const inRange = list.filter(c => {
      if (c.st && c.st !== '已生效') return false;
      const rent = Number(c.rent) || 0;
      if (rent && amt && amt > rent + 1) return false;
      const ls = rocToDate(c.ls);
      const le = rocToDate(c.le);
      if (rd && ls && le && (rd.getTime() < ls.getTime() || rd.getTime() > le.getTime())) return false;
      return true;
    });
    if (inRange.length === 1) return inRange[0];
    if (inRange.length && inRange.every(x => x.n && x.n === inRange[0].n)) return inRange[0];
    if (inRange.length && inRange.every(x => x.tn && x.tn === inRange[0].tn)) return inRange[0];
    const ge = inRange.filter(c => Number(c.rent) >= amt).sort((a, b) => Number(a.rent) - Number(b.rent));
    if (ge.length === 1) return ge[0];
    if (ge.length && ge.every(x => x.n && x.n === ge[0].n)) return ge[0];
    if (ge.length && ge.every(x => x.tn && x.tn === ge[0].tn)) return ge[0];
    return null;
  }
  function arExtraStore() {
    try { return JSON.parse(localStorage.getItem('dashArExtra') || '{}'); } catch (e) { return {}; }
  }
  function arExtraPut(id, info) {
    if (id == null) return;
    const all = arExtraStore();
    const prev = all[String(id)] || {};
    let chg = false;
    const next = { ...prev };
    ['tn', 'addr', 'st', 'n', 'memo', 'plan'].forEach(k => {
      if (info[k] && info[k] !== prev[k]) { next[k] = info[k]; chg = true; }
    });
    if (!chg) return;
    all[String(id)] = next;
    try { localStorage.setItem('dashArExtra', JSON.stringify(all)); } catch (e) {}
  }

  function ymKey(y, m) { return `${y}-${pad(m)}`; }
  function parseIso(s) {
    if (!s) return null;
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function settleOf(y, m) { return LOOKUP.settlement[ymKey(y, m)] || null; }
  function monthsInRange(start, end) {
    const out = [];
    let y = start.getFullYear(), m = start.getMonth() + 1;
    const ey = end.getFullYear(), em = end.getMonth() + 1;
    while (y < ey || (y === ey && m <= em)) {
      out.push({ year: y, month: m });
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
    return out;
  }
  function officeMonthTarget(office, year, month) {
    const row = (LOOKUP.targets || []).find(t => t.office === office && Number(t.year) === year);
    if (!row || !row.months) return 0;
    return Number(row.months[month] || row.months[String(month)] || 0);
  }
  function officeMonthFcst(office, year, month) {
    const row = (FORECAST.rows || []).find(t => t.office === office && Number(t.year) === year);
    if (!row || !row.months) return 0;
    return Number(row.months[month] || row.months[String(month)] || 0);
  }
  function sumFcst(officeSet, year, month) {
    const offices = officeSet
      ? [...officeSet]
      : [...new Set((FORECAST.rows || []).map(t => t.office))];
    return offices.reduce((s, o) => s + officeMonthFcst(o, year, month), 0);
  }
  function sumTargets(officeSet, start, end) {
    const months = monthsInRange(start, end);
    const offices = officeSet
      ? [...officeSet]
      : [...new Set((LOOKUP.targets || []).map(t => t.office))];
    let sum = 0;
    offices.forEach(o => months.forEach(mo => { sum += officeMonthTarget(o, mo.year, mo.month); }));
    return sum;
  }
  function splitNames(s) {
    return String(s || '').split('/').map(x => x.trim()).filter(Boolean);
  }
  function ownerLabel(unit) {
    const n = LOOKUP.owners && LOOKUP.owners[unit];
    return n || '—';
  }
  function displayOwner(id, name) {
    if (id === '__SEL__') return '';
    const v = LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name);
    if (!v || v === '—') return '';
    return String(v).replace(/\s*\/\s*/g, ' ／ ');
  }
  function unitCellHtml(node, depth, togHtml) {
    const ow = displayOwner(node.id, node.name);
    return `<td class="unit-cell" style="padding-left:${6 + depth * 14}px">${togHtml}<span class="unit-stack"><span class="unit-nm">${esc(node.name)}</span>${ow ? `<span class="unit-ow">${esc(ow)}</span>` : ''}</span></td>`;
  }

  const officeParent = {};
  Object.entries(REGIONS).forEach(([r, arr]) => arr.forEach(o => officeParent[o] = { bu: '營業部', region: r }));
  ['業務支援管理部'].forEach(o => officeParent[o] = { bu: '業務支援管理部', region: '' });
  ['電服部'].forEach(o => officeParent[o] = { bu: '電服部', region: '' });
  MULTI_OFFICES.forEach(o => officeParent[o] = { bu: '多元開發部(全)', region: o === '多元-全居' ? '多元-全居' : '多元' });
  BACK_OFFICES.forEach(o => officeParent[o] = { bu: '後勤', region: '' });

  let _officesMemo = { key: null, set: null };
  function selectedOffices() {
    const key = (state.offices || []).join('\0');
    if (_officesMemo.key === key) return _officesMemo.set;
    let set = null;
    if (!state.offices.includes('__ALL__')) {
      set = new Set();
      state.offices.forEach(id => {
        if (id === '營業部') SALES_OFFICES.forEach(o => set.add(o));
        else if (REGIONS[id]) REGIONS[id].forEach(o => set.add(o));
        else if (id === '多元開發部(全)') MULTI_OFFICES.forEach(o => set.add(o));
        else if (id === '多元-全居') set.add('多元-全居');
        else if (id === '多元') MULTI_OFFICES.filter(o => o !== '多元-全居').forEach(o => set.add(o));
        else if (id === '後勤') BACK_OFFICES.forEach(o => set.add(o));
        else if (id === '業務支援管理部' || isSupportCityId(id)) set.add('業務支援管理部');
        else set.add(id);
      });
    }
    _officesMemo = { key, set };
    return set;
  }
  function selectedSupportCities() {
    const ids = state.offices || [];
    if (!ids.length || ids.includes('__ALL__')) return null;
    const cities = ids.filter(isSupportCityId).map(id => normCity(supportCityName(id)));
    if (!cities.length || cities.length === CITIES.length) return null;
    return new Set(cities);
  }
  function rowLeaseCity(r) {
    return cityOfLease(r) || normCity(r && r.city) || '';
  }
  function passSupportCity(r, so) {
    if ((so || (r && r.so)) !== '業務支援管理部') return true;
    const sc = selectedSupportCities();
    if (!sc) return true;
    return sc.has(rowLeaseCity(r));
  }
  function copyOfficeSet(set, supportCity) {
    const out = new Set(set || []);
    const city = supportCity || (set && set.supportCity);
    if (city) out.supportCity = city;
    return out;
  }
  function officeSetHasRow(offices, r, so) {
    if (!offices) return true;
    const o = so || (r && (r.so || r.office)) || '';
    if (!offices.has(o)) return false;
    if (offices.supportCity && o === '業務支援管理部') {
      const city = rowLeaseCity(r);
      /* T-263：「未判定縣市」只挑縣市無法判定（空白或不在 CITIES）的列 */
      if (offices.supportCity === RN_UNKNOWN_CITY) return !CITIES.includes(city);
      if (city !== offices.supportCity) return false;
    }
    return true;
  }

  function isNewMatchFt(ft) {
    return String(ft || '').includes('新媒合');
  }
  function isNewMatchAllSelected() {
    const t = state.types || [];
    return t.length === NEW_CHILDREN.length && NEW_CHILDREN.every(x => t.includes(x));
  }
  function passFilters(r, opts = {}) {
    const offices = selectedOffices();
    if (offices && !offices.has(r.so)) return false;
    if (!passSupportCity(r, r.so)) return false;
    if (state.cities.length !== CITIES.length && !state.cities.includes(normCity(r.city))) return false;
    if (state.periods.length !== PERIODS.length && !state.periods.includes(r.p)) return false;
    if (!opts.ignoreType) {
      if (isNewMatchAllSelected()) {
        if (!isNewMatchFt(r.ft)) return false;
      } else if (!state.types.includes(r.ft)) return false;
    }
    return true;
  }

  function isPerf(r) {
    if (r.ct === '轉租') return false;
    return /已生效|已到期|已解約|審|產編/.test(r.st || '');
  }
  function isCyclePerf(r) {
    const st = String(r.st || '');
    if (/已停用|暫存/.test(st)) return false;
    return /已生效|已到期|已解約|審|產編/.test(st);
  }
  function isNewMatchCt(r) {
    return isSubletCt(r) || isMgmtCt(r);
  }
  function isCasePerf(r) {
    if (!isCyclePerf(r)) return false;
    if (isNewMatchFt(r.ft)) return isNewMatchCt(r);
    return true;
  }
  function submitDateOf(r) {
    const extra = r && r.id != null ? MATCH_EXTRA_BY_ID.get(r.id) : null;
    return rocToDate((r && r.ad) || (extra && extra.ad) || (r && (r.sd || r.submitDate)) || '');
  }
  function isLeaseCt(r) {
    return String(r.ct || '').includes('包租');
  }
  function isMgmtCt(r) {
    return String(r.ct || '').includes('代管');
  }
  function isSubletCt(r) {
    return String(r.ct || '').includes('轉租');
  }
  function isPolicyCt(r) {
    return isSubletCt(r) || isMgmtCt(r);
  }
  function isPolicyPerf(r) {
    if (!isPolicyCt(r)) return false;
    return /已生效|已到期|已解約|審|產編/.test(r.st || '');
  }
  function isThreeYearTerm(r) {
    const ls = rocToDate(r.ls), le = rocToDate(r.le);
    if (!ls || !le) return false;
    const months = (le.getFullYear() - ls.getFullYear()) * 12 + (le.getMonth() - ls.getMonth()) - (le.getDate() < ls.getDate() ? 1 : 0);
    return months >= 35 && months <= 37;
  }
  function leaseShare(rows) {
    const list = rows || [];
    let n = 0, lease = 0, mgmt = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      n++;
      if (isSubletCt(r) || isLeaseCt(r)) lease++;
      if (isMgmtCt(r)) mgmt++;
    }
    return { n, lease, mgmt, rate: n ? lease / n : 0 };
  }
  function isWeak1(r) { return /第一類/.test(identityOf(r)); }
  function isWeak2(r) { return /第二類/.test(identityOf(r)); }
  function weakShare(rows) {
    const list = rows || [];
    let w1 = 0, w2 = 0;
    list.forEach(r => {
      if (isWeak1(r)) w1 += 1;
      else if (isWeak2(r)) w2 += 1;
    });
    const n = list.length, lease = w1 + w2;
    return { n, lease, mgmt: n - lease, w1, w2, rate: n ? lease / n : 0 };
  }
  function isNewCaseCt(r) {
    return isSubletCt(r) || isMgmtCt(r);
  }
  function isNewCaseSt(r) {
    const st = String(r.st || '');
    if (/已停用|暫存/.test(st)) return false;
    return /已生效|已到期|已解約|審|產編/.test(st);
  }
  function isNewCasePerf(r) {
    return isNewCaseCt(r) && isNewCaseSt(r);
  }
  function isFreshNew(r) {
    return newLeaseFlag(r) === true;
  }
  function isExistLease(r) {
    return /既存租約/.test(leaseCarryOf(r));
  }
  function isNewRateHit(r) {
    return isFreshNew(r) || isExistLease(r);
  }
  function newShare(rows) {
    const list = rows || [];
    let n = 0, lease = 0;
    for (let i = 0; i < list.length; i++) {
      n++;
      if (isNewRateHit(list[i])) lease++;
    }
    return { n, lease, mgmt: n - lease, rate: n ? lease / n : 0 };
  }
  function dashKind(kind) {
    if (kind === 'weak') return 'weak';
    if (kind === 'new') return 'new';
    return 'lease';
  }
  function dashPrefix(kind) {
    kind = dashKind(kind);
    if (kind === 'weak') return 'wk';
    if (kind === 'new') return 'nw';
    return 'lz';
  }
  function dashPage(kind) {
    kind = dashKind(kind);
    if (kind === 'weak') return 'page-weak';
    if (kind === 'new') return 'page-new';
    return 'page-lease';
  }
  function dashTarget(kind) {
    kind = dashKind(kind);
    if (kind === 'new') return NEW_TARGET_RATE;
    if (kind === 'weak') return WEAK_TARGET_RATE;
    return LEASE_TARGET_RATE;
  }
  function dashTgtPct(kind) {
    return (dashTarget(kind) * 100).toFixed(1) + '%';
  }
  function dashTgtLabel(kind) {
    return Math.round(dashTarget(kind) * 100) + '%';
  }
  function $d(kind, id) { return $(dashPrefix(kind) + id); }
  function dashShare(rows, kind) {
    kind = dashKind(kind);
    if (kind === 'weak') return weakShare(rows);
    if (kind === 'new') return newShare(rows);
    return leaseShare(rows);
  }
  function dashLab(kind) {
    kind = dashKind(kind);
    if (kind === 'weak') {
      return {
        piece: '政策戶件', gen: '一般戶', rate: '政策戶比率',
        peer: '同期政策戶比率', last: '上月政策戶比率',
        typeAna: '政策戶案件類型分析', revAna: '政策戶案件進度分析',
        map: '營業據點全台政策戶比率', rank: '單位政策戶比率排行榜',
        cmp: '單位政策戶比較表', month: '政策戶比較表', trend: '政策戶比率趨勢圖',
        sec: '政策戶', tgt: '政策戶目標(%)', act: '政策戶實績(%)',
        yoyR: '同期政策戶比率', lastR: '上月政策戶比率',
        yoyH: '同期政策戶%', lastH: '上月政策戶%',
        only: '僅計政策戶', typeFilter: '政策戶',
        note: '政策戶比率＝（轉租＋代管中第一類＋第二類）／（轉租＋代管）；包租未轉租不列入；未設定歸一般戶。'
      };
    }
    if (kind === 'new') {
      return {
        piece: '新件', gen: '續約件', rate: '新件比率',
        peer: '同期新件比率', last: '上月新件比率',
        typeAna: '新件案件類型分析', revAna: '新件案件進度分析',
        map: '營業據點全台新件比率', rank: '單位新件比率排行榜',
        cmp: '單位新件比較表', month: '新件比較表', trend: '新件比率趨勢圖',
        sec: '新件', tgt: '新件目標(%)', act: '新件實績(%)',
        yoyR: '同期新件比率', lastR: '上月新件比率',
        yoyH: '同期新件%', lastH: '上月新件%',
        only: '僅計新件', typeFilter: '新件',
        note: '新件率＝（新件＋既存租約）／新媒合總件數。新件、既存租約依是否帶租約；分母與新媒合同一地址去重。'
      };
    }
    return {
      piece: '包租件', gen: '代管件', rate: '包租率',
      peer: '同期包租率', last: '上月包租率',
      typeAna: '包租案件類型分析', revAna: '包租案件進度分析',
      map: '營業據點全台包租率', rank: '單位包租率排行榜',
      cmp: '單位包租比較表', month: '包租比較表', trend: '包租率趨勢圖',
      sec: '包租', tgt: '包租目標(%)', act: '包租實績(%)',
      yoyR: '同期包租率', lastR: '上月包租率',
      yoyH: '同期包租%', lastH: '上月包租%',
      only: '僅計包租', typeFilter: '包租',
      note: '包租率＝轉租件（含包租）／所選案件類型；目標%固定 50%。簽三年代管＝代管且租期約三年。'
    };
  }
  function leaseNewRows(start, end, offices, kind) {
    kind = dashKind(kind);
    const pool = cachedPool('lease:' + kind, () => {
      const pred = kind === 'weak' ? isPolicyPerf : kind === 'new' ? isCasePerf : isPerf;
      const rows = ROWS.filter(r => passFilters(r) && pred(r));
      return kind === 'new' ? uniqueByLeaseAddr(rows) : uniqueById(rows);
    });
    return sliceByRange(pool, start, end, offices);
  }
  function leaseTypeShort() {
    const lab = ddLabel('type');
    if (lab === '新媒合(全)') return '新媒合';
    if (lab === '全部案件類型') return '';
    if (lab.startsWith('已選')) return lab;
    return lab;
  }
  function leaseTypeFull() {
    return ddLabel('type');
  }
  function rateTxt(n, d, digits) {
    if (!d) return (0).toFixed(digits == null ? 1 : digits) + '%';
    return ((n / d) * 100).toFixed(digits == null ? 1 : digits) + '%';
  }
  function isValidLease(r, start, end) {
    if (r.ct === '轉租') return false;
    if (!VALID_STATUS.has(r.st)) return false;
    const ls = rocToDate(r.ls), le = rocToDate(r.le);
    if (!ls || !le) return false;
    return ls <= end && le >= start;
  }

  function startIn(r, start, end) {
    let t = r._lsT;
    if (t === undefined) {
      const d = rocToDate(r.ls);
      t = r._lsT = d ? d.getTime() : NaN;
    }
    return t === t && t >= start.getTime() && t <= end.getTime();
  }

  function uniqueById(list) {
    const m = new Map();
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (!m.has(r.id)) m.set(r.id, r);
    }
    return [...m.values()];
  }
  function leaseAddrKey(r) {
    const a = normCity(String(r.addr || r.a || '').replace(/\s+/g, ''));
    return a || ('id:' + (r.id == null ? '' : r.id));
  }
  function cycleCtRank(r) {
    const ct = String(r.ct || '');
    if (ct.includes('轉租')) return 3;
    if (ct.includes('代管')) return 2;
    if (ct.includes('包租')) return 1;
    return 0;
  }
  function uniqueByLeaseAddr(list) {
    const m = new Map();
    list.forEach(r => {
      const k = leaseAddrKey(r);
      const prev = m.get(k);
      if (!prev) { m.set(k, r); return; }
      const d = cycleCtRank(r) - cycleCtRank(prev);
      if (d > 0) m.set(k, r);
      else if (d === 0 && submitDateOf(r) && !submitDateOf(prev)) m.set(k, r);
    });
    return [...m.values()];
  }

  function uniqueUnits(list) {
    const m = new Map();
    list.forEach(r => {
      const key = r.addr || ('id:' + r.id);
      if (!m.has(key)) m.set(key, r);
    });
    return m.size;
  }

  function perfRows(start, end) {
    const pool = cachedPool('perfCase', () => ROWS.filter(r => passFilters(r) && isCasePerf(r)));
    return uniqueByLeaseAddr(sliceByRange(pool, start, end, null));
  }

  function salesOfficeSet(rows) {
    return new Set((rows || []).map(r => r.so).filter(o => SALES_OFFICES.includes(o)));
  }
  function salesOfficeCount(rows) {
    return salesOfficeSet(rows).size;
  }

  function ownerName(scopeOffices, regionName) {
    if (regionName === '營業部') return ownerLabel('營業部');
    if (regionName && LOOKUP.owners[regionName]) return LOOKUP.owners[regionName];
    if (!scopeOffices || !scopeOffices.size) return ownerLabel('全公司');
    if (scopeOffices.size === 1) return ownerLabel([...scopeOffices][0]);
    const first = [...scopeOffices][0];
    const p = officeParent[first];
    if (p && LOOKUP.owners[p.region]) return LOOKUP.owners[p.region];
    if (p && LOOKUP.owners[p.bu]) return LOOKUP.owners[p.bu];
    return '—';
  }
  function ownerNamesForSelection() {
    const names = new Set();
    const add = v => splitNames(v).forEach(n => names.add(n));
    const offices = selectedOffices();
    if (!offices) {
      Object.values(LOOKUP.owners || {}).forEach(add);
      return names;
    }
    offices.forEach(id => {
      add(LOOKUP.owners[id]);
      const p = officeParent[id];
      if (p) { add(LOOKUP.owners[p.region]); add(LOOKUP.owners[p.bu]); }
    });
    state.offices.forEach(id => add(LOOKUP.owners[id]));
    return names;
  }

  function ddLabel(kind) {
    if (kind === 'type') {
      if (state.types.length === CASE_LEAVES.length) return '全部案件類型';
      const onlyNewAll = NEW_CHILDREN.every(x => state.types.includes(x)) && state.types.length === NEW_CHILDREN.length;
      if (onlyNewAll) return '新媒合(全)';
      if (state.types.length === 1) return state.types[0];
      return `已選${state.types.length}個類型`;
    }
    if (kind === 'office') {
      if (state.offices.includes('__ALL__')) return '全公司';
      if (state.offices.length === 1) {
        const id = state.offices[0];
        return isSupportCityId(id) ? '業務支援管理部｜' + supportCityName(id) : id;
      }
      if (state.offices.length && state.offices.every(isSupportCityId)) {
        return state.offices.length === CITIES.length ? '業務支援管理部' : `業務支援管理部｜已選${state.offices.length}縣市`;
      }
      return `已選${state.offices.length}個單位`;
    }
    if (kind === 'city') {
      if (state.cities.length === CITIES.length) return '全部縣市';
      if (state.cities.length === 1) return state.cities[0];
      return `已選${state.cities.length}個縣市`;
    }
    if (kind === 'period') {
      if (state.periods.length === PERIODS.length) return '全期';
      if (state.periods.length === 1) return state.periods[0];
      return `已選${state.periods.length}個期別`;
    }
    return `${slash(state.start)} 至 ${slash(state.end)}`;
  }
  function showTarget() {
    return (state.types || []).some(t => String(t).includes('新媒合'));
  }
  function scopeNote() {
    return `資料依勾選的案件類型（${ddLabel('type')}）、營業區／處（${ddLabel('office')}）統計。`;
  }
  function typeFilterNote() {
    return `案件類型：${ddLabel('type')}`;
  }

  function closePanels() {
    document.querySelectorAll('.dd-panel').forEach(p => p.remove());
  }
  function attachPanel(btn, panel) {
    panel.addEventListener('mousedown', e => e.stopPropagation());
    panel.addEventListener('click', e => e.stopPropagation());
    btn.parentElement.appendChild(panel);
  }
  function bindDocClose() {
    if (bindDocClose.ok) return;
    bindDocClose.ok = true;
    document.addEventListener('mousedown', e => {
      if (!e.target || typeof e.target.closest !== 'function') return;
      if (e.target.closest('.dd') || e.target.closest('.dd-panel')) return;
      closePanels();
    });
  }

  function treeCheck(id, checked, getKids, selected) {
    const kids = getKids(id) || [];
    if (!kids.length) {
      if (checked) selected.add(id); else selected.delete(id);
      return;
    }
    kids.forEach(k => treeCheck(k, checked, getKids, selected));
  }

  function makeCheck(checked, indeterminate) {
    const i = document.createElement('input');
    i.type = 'checkbox';
    i.checked = checked;
    i.indeterminate = !!indeterminate;
    return i;
  }

  function openTypePanel(btn) {
    const selected = new Set(draft.types || state.types);
    const panel = document.createElement('div');
    panel.className = 'dd-panel';
    const render = () => {
      panel.innerHTML = '';
      const addLeaf = (name, indent) => {
        const row = document.createElement('div');
        row.className = 'tree-row ' + (indent ? 'indent-1' : '');
        const ck = makeCheck(selected.has(name));
        ck.onchange = () => { if (ck.checked) selected.add(name); else selected.delete(name); render(); };
        row.append(ck, document.createTextNode(name));
        panel.appendChild(row);
      };
      const allNew = NEW_CHILDREN.every(x => selected.has(x));
      const someNew = NEW_CHILDREN.some(x => selected.has(x));
      const group = document.createElement('div');
      group.className = 'tree-row';
      const arrow = document.createElement('button');
      arrow.className = 'arrow';
      arrow.dataset.open = panel.dataset.open || '1';
      arrow.textContent = arrow.dataset.open === '1' ? '▾' : '▸';
      const gck = makeCheck(allNew, someNew && !allNew);
      gck.onchange = () => { NEW_CHILDREN.forEach(x => gck.checked ? selected.add(x) : selected.delete(x)); render(); };
      arrow.onclick = e => { e.preventDefault(); panel.dataset.open = arrow.dataset.open === '1' ? '0' : '1'; render(); };
      group.append(arrow, gck, document.createTextNode('新媒合(全)'));
      panel.appendChild(group);
      if ((panel.dataset.open || '1') === '1') NEW_CHILDREN.forEach(n => addLeaf(n, true));
      ['代管轉包租','包租轉代管','到期再媒合','解約再媒合','續約'].forEach(n => addLeaf(n, false));
      actions(panel, () => { NEW_CHILDREN.concat(['代管轉包租','包租轉代管','到期再媒合','解約再媒合','續約']).forEach(x => selected.add(x)); render(); },
        () => { selected.clear(); render(); },
        () => { closePanels(); },
        () => {
          if (!selected.size) return toast('請至少選擇一個案件類型');
          state.types = [...selected];
          closePanels(); refreshFilterBtns();
        });
    };
    attachPanel(btn, panel);
    render();
  }

  function officeNodes() {
    return [
      { id: '__ALL__', name: '全公司', kids: ['營業部','業務支援管理部','電服部','多元開發部(全)','後勤'] },
      { id: '營業部', name: '營業部', kids: Object.keys(REGIONS) },
      ...Object.entries(REGIONS).map(([r, arr]) => ({ id: r, name: r, kids: arr })),
      ...SALES_OFFICES.map(o => ({ id: o, name: o, kids: [] })),
      { id: '業務支援管理部', name: '業務支援管理部', kids: SUPPORT_CITY_IDS },
      ...CITIES.map(c => ({ id: SUPPORT_CITY_PFX + c, name: c, kids: [] })),
      { id: '電服部', name: '電服部', kids: [] },
      { id: '多元開發部(全)', name: '多元開發部(全)', kids: ['多元-全居','多元'] },
      { id: '多元-全居', name: '多元-全居', kids: [] },
      { id: '多元', name: '多元', kids: [] },
      { id: '後勤', name: '後勤', kids: [] }
    ];
  }

  function collectLeaves(id, map) {
    const n = map.get(id);
    if (!n || !n.kids.length) return [id];
    return n.kids.flatMap(k => collectLeaves(k, map));
  }

  function openOfficePanel(btn) {
    const nodes = officeNodes();
    const map = new Map(nodes.map(n => [n.id, n]));
    const selected = new Set(draft.offices || state.offices);
    const open = new Set(['__ALL__','營業部','多元開發部(全)']);
    const panel = document.createElement('div');
    panel.className = 'dd-panel wide';
    const leavesOf = id => collectLeaves(id, map).filter(x => x !== id || !map.get(x).kids.length);
    const render = () => {
      panel.innerHTML = '';
      const walk = (id, depth) => {
        const n = map.get(id); if (!n) return;
        const leaves = leavesOf(id);
        const hit = leaves.filter(x => selected.has(x) || selected.has(id) || (selected.has('__ALL__') && id !== '__ALL__'));
        const all = selected.has('__ALL__') || selected.has(id) || (leaves.length && leaves.every(x => selected.has(x)));
        const some = !all && (selected.has(id) || leaves.some(x => selected.has(x)));
        const row = document.createElement('div');
        row.className = 'tree-row indent-' + Math.min(depth, 3);
        const hasKids = n.kids.length > 0;
        const arrow = document.createElement('button');
        arrow.className = 'arrow';
        arrow.textContent = hasKids ? (open.has(id) ? '▾' : '▸') : '';
        if (hasKids) arrow.onclick = e => { e.preventDefault(); open.has(id) ? open.delete(id) : open.add(id); render(); };
        const ck = makeCheck(all, some);
        ck.onchange = () => {
          if (id === '__ALL__') {
            selected.clear();
            if (ck.checked) selected.add('__ALL__');
          } else {
            selected.delete('__ALL__');
            const ls = leavesOf(id);
            if (ck.checked) ls.forEach(x => selected.add(x));
            else ls.forEach(x => selected.delete(x));
          }
          render();
        };
        row.append(arrow, ck, document.createTextNode(n.name));
        panel.appendChild(row);
        if (hasKids && open.has(id)) n.kids.forEach(k => walk(k, depth + 1));
      };
      walk('__ALL__', 0);
      actions(panel, () => { selected.clear(); selected.add('__ALL__'); render(); },
        () => { selected.clear(); render(); },
        () => closePanels(),
        () => {
          if (!selected.size) return toast('請至少選擇一個營業區/營業處');
          state.offices = [...selected];
          closePanels(); refreshFilterBtns();
        });
    };
    attachPanel(btn, panel);
    render();
  }

  function openFlatPanel(btn, items, key, emptyMsg, allLabelFn) {
    const selected = new Set(draft[key] || state[key]);
    const panel = document.createElement('div');
    panel.className = 'dd-panel';
    const render = () => {
      panel.innerHTML = '';
      items.forEach(name => {
        const row = document.createElement('div');
        row.className = 'tree-row';
        const ck = makeCheck(selected.has(name));
        ck.onchange = () => { if (ck.checked) selected.add(name); else selected.delete(name); render(); };
        row.append(ck, document.createTextNode(name));
        panel.appendChild(row);
      });
      actions(panel, () => { items.forEach(x => selected.add(x)); render(); },
        () => { selected.clear(); render(); },
        () => closePanels(),
        () => {
          if (!selected.size) return toast(emptyMsg);
          state[key] = items.filter(x => selected.has(x));
          closePanels(); refreshFilterBtns();
        });
    };
    attachPanel(btn, panel);
    render();
  }

  function openDatePanel(btn) {
    const panel = document.createElement('div');
    panel.className = 'dd-panel cal';
    let view = new Date(state.start.getFullYear(), state.start.getMonth(), 1);
    let startPick = new Date(state.start.getFullYear(), state.start.getMonth(), state.start.getDate());
    let endPick = new Date(state.end.getFullYear(), state.end.getMonth(), state.end.getDate());
    let step = 0;
    const paint = () => {
      const a = startPick <= endPick ? startPick : endPick;
      const b = startPick <= endPick ? endPick : startPick;
      const first = new Date(view.getFullYear(), view.getMonth(), 1);
      const startWeek = first.getDay();
      const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
      let cells = '';
      for (let i = 0; i < startWeek; i++) cells += '<span class="out"></span>';
      for (let d = 1; d <= days; d++) {
        const dt = new Date(view.getFullYear(), view.getMonth(), d);
        const cls = sameDay(dt, a) || sameDay(dt, b) ? 'edge' : (dt > a && dt < b ? 'in' : '');
        cells += `<span data-day="${dt.getTime()}" class="${cls}">${d}</span>`;
      }
      panel.innerHTML = `
        <div class="cal-head">
          <button type="button" data-m="-1">‹</button>
          <b>${view.getFullYear()}年${view.getMonth() + 1}月</b>
          <button type="button" data-m="1">›</button>
        </div>
        <div class="cal-grid">${['日','一','二','三','四','五','六'].map(x => `<b>${x}</b>`).join('')}${cells}</div>
        <button type="button" class="cal-quick" data-quick="month">本月</button>
        <div class="dd-actions">
          <button type="button" data-act="cancel">取消</button>
          <button type="button" class="apply" data-act="apply">套用</button>
        </div>`;
    };
    panel.addEventListener('click', e => {
      const m = e.target.getAttribute('data-m');
      if (m) {
        view = new Date(view.getFullYear(), view.getMonth() + Number(m), 1);
        paint();
        return;
      }
      if (e.target.dataset.quick === 'month') {
        const cur = currentMonthRange(taiwanNow());
        startPick = new Date(cur.start); endPick = new Date(cur.end); step = 0;
        view = new Date(cur.start.getFullYear(), cur.start.getMonth(), 1);
        paint();
        return;
      }
      if (e.target.dataset.act === 'cancel') { closePanels(); return; }
      if (e.target.dataset.act === 'apply') {
        const s = startPick <= endPick ? startPick : endPick;
        const t = startPick <= endPick ? endPick : startPick;
        state.start = s; state.end = t;
        closePanels(); refreshFilterBtns();
        return;
      }
      const cell = e.target.closest('[data-day]');
      if (!cell) return;
      const dt = new Date(Number(cell.dataset.day));
      if (step === 0) { startPick = dt; endPick = dt; step = 1; }
      else { endPick = dt; step = 0; }
      paint();
    });
    attachPanel(btn, panel);
    paint();
  }

  function actions(panel, all, clear, cancel, apply) {
    const bar = document.createElement('div');
    bar.className = 'dd-actions';
    const mk = (text, fn, cls) => { if (!fn) return; const b = document.createElement('button'); b.textContent = text; if (cls) b.className = cls; b.onclick = fn; bar.appendChild(b); };
    mk('全選', all); mk('清除', clear); mk('取消', cancel); mk('套用', apply, 'apply');
    panel.appendChild(bar);
  }

  function refreshFilterBtns() {
    ['type','office','city','period','date'].forEach(k => {
      const b = document.querySelector('[data-dd="'+k+'"]');
      if (b) b.textContent = ddLabel(k);
    });
    const pl = $('periodLabel');
    if (pl) pl.textContent = `${slash(state.start)} 至 ${slash(state.end)}`;
  }

  function renderNav() {
    $('nav').innerHTML = NAV.map(n => `<button class="nav-item ${n===state.nav?'on':''}" data-nav="${n}">${n}</button>`).join('');
    $('nav').onclick = e => {
      const n = e.target.dataset.nav; if (!n) return;
      state.nav = n;
      document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('on', b.dataset.nav === n));
      const cases = n === '案件管理';
      const sum = n === '總表數據管理';
      const org = n === '組織管理';
      const lease = n === '包租管理';
      const weak = n === '政策戶管理';
      const fresh = n === '新件管理';
      const renew = n === '續約管理';
      const ar = n === '應收帳管理';
      const perf = n === '業務績效表';
      $('page-cases').classList.toggle('hidden', !cases);
      if ($('page-sum')) $('page-sum').classList.toggle('hidden', !sum);
      if ($('page-org')) $('page-org').classList.toggle('hidden', !org);
      if ($('page-lease')) $('page-lease').classList.toggle('hidden', !lease);
      if ($('page-weak')) $('page-weak').classList.toggle('hidden', !weak);
      if ($('page-new')) $('page-new').classList.toggle('hidden', !fresh);
      if ($('page-renew')) $('page-renew').classList.toggle('hidden', !renew);
      if ($('page-ar')) $('page-ar').classList.toggle('hidden', !ar);
      if ($('page-perf')) $('page-perf').classList.toggle('hidden', !perf);
      $('page-placeholder').classList.toggle('hidden', cases || sum || org || lease || weak || fresh || renew || ar || perf);
      if ($('phTitle')) $('phTitle').textContent = n;
      if (sum) renderSumDash();
      if (org) renderOrgDash();
      if (lease) renderLeaseDash('lease');
      if (weak) renderLeaseDash('weak');
      if (fresh) renderLeaseDash('new');
      if (renew) renderRnDash();
      if (ar) renderArDash();
      if (perf) renderNatPerf(staffPeople.nat || []);
    };
  }

  function renderFilters() {
    const keys = [
      ['type', '案件類型', '全部案件類型'],
      ['office', '營業區/營業處', '全公司'],
      ['city', '縣市區域', '全部縣市'],
      ['period', '期數', '全期'],
      ['date', '日期區間', ddLabel('date')]
    ];
    $('filters').innerHTML = keys.map(([k, cap, l]) => `<div class="dd"><div class="dd-cap">${cap}</div><button class="dd-btn" data-dd="${k}">${l}</button></div>`).join('');
    $('filters').onclick = e => {
      const k = e.target.dataset.dd; if (!k) return;
      closePanels();
      if (k === 'type') openTypePanel(e.target);
      if (k === 'office') openOfficePanel(e.target);
      if (k === 'city') openFlatPanel(e.target, CITIES, 'cities', '請至少選擇一個縣市');
      if (k === 'period') openFlatPanel(e.target, PERIODS, 'periods', '請至少選擇一個期別');
      if (k === 'date') openDatePanel(e.target);
    };
    bindDocClose();
    refreshFilterBtns();
  }

  function upsert(id, type, labels, datasets, extra, extraPlugins) {
    if (charts[id]) charts[id].destroy();
    const el = $(id);
    if (!el) return;
    const opts = Object.assign({
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: datasets.length > 1 } }
    }, extra || {});
    charts[id] = new Chart(el, {
      type,
      data: { labels, datasets },
      options: opts,
      plugins: extraPlugins || []
    });
  }

  function compute() {
    const start = state.start, end = state.end;
    const thisPerf = perfRows(start, end);
    const prevStart = addMonths(start, -1), prevEnd = new Date(start.getTime() - 86400000);
    const yoyStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
    const yoyEnd = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
    const lastPerf = perfRows(monthStart(prevStart), monthEnd(prevStart));
    const yoyPerf = perfRows(yoyStart, yoyEnd);
    const offices = salesOfficeCount(thisPerf);
    const lastOff = salesOfficeCount(lastPerf);
    const yoyOff = salesOfficeCount(yoyPerf);
    const avg = offices ? thisPerf.length / offices : 0;
    const lastAvg = lastOff ? lastPerf.length / lastOff : 0;
    const yoyAvg = yoyOff ? yoyPerf.length / yoyOff : 0;
    const valid = uniqueUnits(ROWS.filter(r => passFilters(r, { ignoreType: true }) && isValidLease(r, start, end)));
    const scoped = selectedOffices() ? new Set([...selectedOffices()].filter(o => SALES_OFFICES.includes(o))) : null;
    const target = sumTargets(scoped, start, end);
    const rate = target ? thisPerf.length / target : 0;
    return { thisPerf, lastPerf, yoyPerf, offices, lastOff, yoyOff, avg, lastAvg, yoyAvg, valid, target, rate };
  }

  function renderKpis(c) {
    const n = c.thisPerf.length;
    const avg = Math.round(c.avg || 0);
    const yoyAvg = Math.round(c.yoyAvg || 0);
    const lastAvg = Math.round(c.lastAvg || 0);
    const p = Math.max(0, Math.min(100, c.rate * 100));
    const ring = `${p.toFixed(1)}%`;
    const gap = n - c.target;
    const yoyN = c.yoyPerf.length;
    const lastN = c.lastPerf.length;
    $('kpiRow').innerHTML = `
      <div class="card kpi">
        <div class="k">有效租約總數(所有案件類型)</div>
        <div class="v">${fmt(c.valid)}<span class="unit"> 件</span></div>
        <div class="s">包租代管租約執行中的總件數</div>
      </div>
      <div class="card kpi">
        <div class="k">當月業績數</div>
        <div class="v">${fmt(n)}<span class="unit"> 件</span></div>
        <div class="s">營業處數 ${fmt(c.offices)} ｜ 處均件 ${fmt(avg)}</div>
      </div>
      <div class="card kpi kpi-rate">
        <div class="main">
          <div class="k">當月達成率</div>
          <div class="v">${(Number(c.rate) * 100).toFixed(2)}<span class="unit"> %</span></div>
          <div class="s">目標 ${fmt(c.target)}件　差異 ${signed(gap)}</div>
        </div>
        <div class="rate-bar" style="--p:${p}%"><span>${ring}</span></div>
      </div>
      <div class="card kpi">
        <div class="k">同期比</div>
        <div class="v">${fmt(yoyN)}<span class="unit"> 件</span></div>
        <div class="s">差異 ${kpiNeg(n - yoyN)} ｜ 營業處數 ${fmt(c.yoyOff)} ｜ 處均件 ${fmt(yoyAvg)}</div>
      </div>
      <div class="card kpi">
        <div class="k">上月比</div>
        <div class="v">${fmt(lastN)}<span class="unit"> 件</span></div>
        <div class="s">差異 ${kpiNeg(n - lastN)} ｜ 營業處數 ${fmt(c.lastOff)} ｜ 處均件 ${fmt(lastAvg)}</div>
      </div>`;
  }

  function scopedOffices() {
    const sel = selectedOffices();
    return sel ? [...sel].filter(o => SALES_OFFICES.includes(o)) : [...SALES_OFFICES];
  }
  function monthTarget(year, month) {
    return sumTargets(new Set(scopedOffices()), new Date(year, month - 1, 1), monthEnd(new Date(year, month - 1, 1)));
  }
  function monthPerf(year, month) {
    return perfRows(new Date(year, month - 1, 1), monthEnd(new Date(year, month - 1, 1)));
  }
  function forecastMeta() {
    const lastFull = lastCompleteMonth(now).end;
    const people = STAFF.filter(s => s.status === 'NORMAL' && ['30', '40', '50', '60'].includes(String(s.title))).length || 1;
    const last3 = [1, 2, 3].map(n => {
      const d = new Date(lastFull.getFullYear(), lastFull.getMonth() - n + 1, 1);
      return perfRows(monthStart(d), monthEnd(d)).length;
    });
    const perCap = (last3.reduce((a, b) => a + b, 0) / 3) / people;
    const pred = Math.round(perCap * people);
    const curM = now.getMonth();
    const base = [curM, 10, 11].filter((m, i, arr) => m <= 11 && arr.indexOf(m) === i).filter(m => m >= curM);
    return { people, perCap, pred, lastFull, curM, base };
  }
  function cum(arr) {
    let s = 0;
    return arr.map(v => { s += Number(v || 0); return s; });
  }

  function renderTrend() {
    const year = state.end.getFullYear();
    const g = state.trendGrain || 'month';
    const fc = forecastMeta();
    const labelPlugin = {
      id: 'ptLabels',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            ctx.save();
            ctx.fillStyle = ds.borderColor || '#334155';
            ctx.font = '10px Arial, sans-serif';
            ctx.textAlign = 'center';
            const lift = di === 3 ? 16 : -12;
            ctx.fillText(fmt(v), pt.x, pt.y + lift);
            ctx.restore();
          });
        });
      }
    };
    const tideOnce = {
      id: 'tideOnce',
      afterLayout(chart) {
        if (chart.$tideOk) return;
        chart.$tideOk = true;
        requestAnimationFrame(() => { if (charts.chartTrend === chart) chart.update('none'); });
      }
    };
    const bandPlugin = {
      id: 'curBand',
      beforeDraw(chart) {
        if (g !== 'month' && g !== 'year') return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[fc.curM];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const w = 36;
        ctx.save();
        ctx.fillStyle = 'rgba(59,130,246,.07)';
        ctx.fillRect(pt.x - w / 2, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const tideFill = (ctx) => {
      const { chart } = ctx;
      const area = chart.chartArea;
      if (!area) return 'rgba(59,130,246,0.18)';
      const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
      g.addColorStop(0, 'rgba(59,130,246,0.42)');
      g.addColorStop(0.45, 'rgba(59,130,246,0.18)');
      g.addColorStop(1, 'rgba(59,130,246,0.03)');
      return g;
    };
    const lineOpt = (label, data, color, dash, tide) => ({
      label, data, borderColor: color,
      backgroundColor: tide ? tideFill : '#fff',
      tension: .35, pointRadius: 4, pointHoverRadius: 5,
      fill: tide ? 'origin' : false, spanGaps: true,
      borderDash: dash && dash.length ? dash : [],
      borderWidth: 2.75,
      borderCapStyle: 'butt',
      pointStyle: 'circle',
      pointBackgroundColor: '#fff',
      pointBorderColor: color,
      pointBorderWidth: 2,
      ...(dash && dash.length ? { segment: { borderDash: () => dash } } : {})
    });
    const cleanOpts = {
      plugins: {
        filler: { propagate: false },
        legend: {
          display: true, position: 'top', align: 'end',
          labels: {
            usePointStyle: true, pointStyle: 'line',
            boxWidth: 18, boxHeight: 6, padding: 4,
            font: { family: 'Arial', size: 11 },
            color: '#64748b',
            generateLabels(chart) {
              return chart.data.datasets.map((ds, i) => ({
                text: ds.label,
                fillStyle: ds.borderColor,
                strokeStyle: ds.borderColor,
                fontColor: '#64748b',
                lineWidth: 2,
                pointStyle: 'line',
                lineDash: Array.isArray(ds.borderDash) && ds.borderDash.length ? ds.borderDash : [],
                hidden: !chart.isDatasetVisible(i),
                datasetIndex: i
              }));
            }
          }
        }
      },
      clip: false,
      layout: { padding: { top: 4, right: 8, left: 4, bottom: 2 } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: 'Arial', size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: { grid: { color: '#f1f5f9' }, ticks: { display: false }, border: { display: false } }
      }
    };

    if (g === 'day' || g === 'week') {
      const buckets = [];
      if (g === 'day') {
        for (let d = new Date(state.start); d <= state.end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
          const s = new Date(d), e = new Date(d);
          buckets.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, s, e, y: d.getFullYear(), m: d.getMonth() + 1, days: 1 });
        }
      } else {
        let cur = new Date(state.start);
        const wd = cur.getDay();
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() - wd);
        let n = 1;
        while (cur <= state.end) {
          const s = new Date(Math.max(cur, state.start));
          const wEnd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 6);
          const e = wEnd < state.end ? wEnd : new Date(state.end);
          buckets.push({ label: 'W' + n, s, e, y: s.getFullYear(), m: s.getMonth() + 1, days: Math.round((e - s) / 86400000) + 1 });
          cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 7);
          n += 1;
        }
      }
      const actual = buckets.map(b => perfRows(b.s, b.e).length);
      const yoy = buckets.map(b => {
        const s = new Date(b.s.getFullYear() - 1, b.s.getMonth(), b.s.getDate());
        const e = new Date(b.e.getFullYear() - 1, b.e.getMonth(), b.e.getDate());
        return perfRows(s, e).length;
      });
      const target = buckets.map(b => {
        const mt = monthTarget(b.y, b.m);
        const dim = new Date(b.y, b.m, 0).getDate();
        return Math.round(mt * b.days / dim);
      });
      $('trendNote').textContent = (g === 'day' ? '逐日' : '週別') + '趨勢：依查詢期間租約起日統計業績件數。' + scopeNote();
      const daySets = [
        ...(showTarget() ? [lineOpt('目標', target, C_TARGET)] : []),
        lineOpt('本年實績', actual, C_ACTUAL, null, true),
        lineOpt('去年同期', yoy, C_YOY)
      ];
      upsert('chartTrend', 'line', buckets.map(b => b.label), daySets, cleanOpts, [tideOnce, labelPlugin]);
      return;
    }

    const labels = Array.from({ length: 12 }, (_, i) => (i + 1) + '月');
    const actual = labels.map((_, i) => monthPerf(year, i + 1).length);
    const yoy = labels.map((_, i) => monthPerf(year - 1, i + 1).length);
    const target = labels.map((_, i) => monthTarget(year, i + 1));
    const actualLine = actual.map((v, i) => i <= fc.curM ? v : null);
    const fcLine = actual.map((v, i) => {
      if (i < fc.curM) return null;
      if (i === fc.curM) return v;
      return fc.pred;
    });
    const useCum = g === 'year';
    const tData = useCum ? cum(target) : target;
    const aData = useCum ? cum(actualLine.map(v => v || 0)).map((v, i) => i <= fc.curM ? v : null) : actualLine;
    const yData = useCum ? cum(yoy) : yoy;
    const fData = useCum
      ? actual.map((_, i) => {
          if (i < fc.curM) return null;
          const base = cum(actualLine.map(v => v || 0))[fc.curM];
          return base + fc.pred * (i - fc.curM);
        })
      : fcLine;
    const baseNames = fc.base.map(m => `${year}年${m + 1}月`).join('、');
    $('trendNote').textContent = (useCum ? '年度累計' : '月別趨勢') +
      `：實績呈現至最後完整月；之後以目前正常在職業務近 3 個完整月人均產能推估至 12 月。正常在職業務 ${fmt(fc.people)} 人近 3 月人均月產能 ${fc.perCap.toFixed(1)} 件，未來每月預測 ${fmt(fc.pred)} 件。基礎月份 ${baseNames}。` +
      scopeNote();
    const monthSets = [
      ...(showTarget() ? [lineOpt('目標', tData, C_TARGET)] : []),
      lineOpt('本年各月實績', aData, C_ACTUAL, null, true),
      lineOpt('預測值（近3月在職業務人均產能）', fData, C_ACTUAL, [8, 6]),
      lineOpt('去年同期', yData, C_YOY)
    ];
    upsert('chartTrend', 'line', labels, monthSets, cleanOpts, [tideOnce, bandPlugin, labelPlugin]);
  }

  function renderMonthCmp() {
    const year = state.end.getFullYear();
    const cur = now.getMonth();
    const ytd = cur + 1;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const targetN = months.map(m => scopedOffices().filter(o => officeMonthTarget(o, year, m) > 0).length);
    const officeN = months.map(m => salesOfficeCount(monthPerf(year, m)));
    const tgt = months.map(m => monthTarget(year, m));
    const act = months.map(m => monthPerf(year, m).length);
    const yoy = months.map(m => monthPerf(year - 1, m).length);
    const ytdOffices = new Set();
    const ytdTargetOff = new Set();
    months.slice(0, ytd).forEach(m => {
      monthPerf(year, m).forEach(r => { if (SALES_OFFICES.includes(r.so)) ytdOffices.add(r.so); });
      scopedOffices().forEach(o => { if (officeMonthTarget(o, year, m) > 0) ytdTargetOff.add(o); });
    });
    const sum = (arr, n) => arr.slice(0, n).reduce((a, b) => a + b, 0);
    const ytdT = sum(tgt, ytd), ytdA = sum(act, ytd), ytdY = sum(yoy, ytd);
    const yrT = sum(tgt, 12), yrA = sum(act, 12), yrY = sum(yoy, 12);
    const yrTN = scopedOffices().filter(o => months.some(m => officeMonthTarget(o, year, m) > 0)).length;
    const yrON = (() => {
      const s = new Set();
      months.forEach(m => monthPerf(year, m).forEach(r => { if (SALES_OFFICES.includes(r.so)) s.add(r.so); }));
      return s.size;
    })();
    const ytdTN = ytdTargetOff.size, ytdON = ytdOffices.size;
    const yoyOfficeN = months.map(m => salesOfficeCount(monthPerf(year - 1, m)));
    const ytdYoyOff = new Set();
    months.slice(0, ytd).forEach(m => {
      monthPerf(year - 1, m).forEach(r => { if (SALES_OFFICES.includes(r.so)) ytdYoyOff.add(r.so); });
    });
    const ytdYoyON = ytdYoyOff.size;
    const yrYoyON = (() => {
      const s = new Set();
      months.forEach(m => monthPerf(year - 1, m).forEach(r => { if (SALES_OFFICES.includes(r.so)) s.add(r.so); }));
      return s.size;
    })();
    const dcell = v => {
      const n = Math.round(v);
      return `<td${n < 0 ? ' class="neg"' : ''}>${n > 0 ? '+' : ''}${fmt(n)}</td>`;
    };
    const rate = (a, t) => t ? ((a / t) * 100).toFixed(1) + '%' : '0.0%';
    const vs = (a, b, unit) => {
      const d = Math.round(a - b);
      if (!d) return `與${unit}持平`;
      return d > 0 ? `較${unit}多 ${fmt(d)}` : `較${unit}少 ${fmt(-d)}`;
    };
    const withT = showTarget();
    $('monthCmpNote').innerHTML =
      `據點：${cur + 1}月有業績營業處 ${fmt(officeN[cur])} 處` +
      (withT ? `，${vs(officeN[cur], targetN[cur], `目標 ${fmt(targetN[cur])} 處`)}` : '') +
      `，${vs(officeN[cur], yoyOfficeN[cur], `去年同期 ${fmt(yoyOfficeN[cur])} 處`)}。<br>` +
      `業績：${cur + 1}月實績 ${fmt(act[cur])} 件` +
      (withT ? `，${vs(act[cur], tgt[cur], `目標 ${fmt(tgt[cur])} 件`)}，達成率 ${rate(act[cur], tgt[cur])}` : '') +
      `；${vs(act[cur], yoy[cur], `去年同期 ${fmt(yoy[cur])} 件`)}。1~${ytd}月累計實績 ${fmt(ytdA)} 件` +
      (withT ? `，達成率 ${rate(ytdA, ytdT)}` : '') + '。';
    $('monthCmpTable').innerHTML = `<table class="month-cmp"><thead><tr><th></th><th>項目</th>${months.map((m, i) => `<th${i === cur ? ' class="cur"' : ''}>${m}月</th>`).join('')}<th>1~${ytd}月</th><th>年度</th></tr></thead><tbody>
      <tr><th rowspan="${withT ? 4 : 2}">據點</th>${withT ? `<td class="item">目標(數)</td>${months.map((_, i) => `<td>${fmt(targetN[i])}</td>`).join('')}<td>${fmt(ytdTN)}</td><td>${fmt(yrTN)}</td></tr>
      <tr>` : ''}<td class="item">營業處(數)</td>${months.map((_, i) => `<td>${fmt(officeN[i])}</td>`).join('')}<td>${fmt(ytdON)}</td><td>${fmt(yrON)}</td></tr>
      ${withT ? `<tr><td class="item">差異數</td>${months.map((_, i) => dcell(officeN[i] - targetN[i])).join('')}${dcell(ytdON - ytdTN)}${dcell(yrON - yrTN)}</tr>` : ''}
      <tr><td class="item">同期營業處數</td>${months.map((_, i) => `<td>${fmt(yoyOfficeN[i])}</td>`).join('')}<td>${fmt(ytdYoyON)}</td><td>${fmt(yrYoyON)}</td></tr>
      <tr class="sec"><th rowspan="${withT ? 6 : 3}">業績</th>${withT ? `<td class="item">本月目標(件)</td>${months.map((_, i) => `<td>${fmt(tgt[i])}</td>`).join('')}<td>${fmt(ytdT)}</td><td>${fmt(yrT)}</td></tr>
      <tr>` : ''}<td class="item">本月實績(件)</td>${months.map((_, i) => `<td>${fmt(act[i])}</td>`).join('')}<td>${fmt(ytdA)}</td><td>${fmt(yrA)}</td></tr>
      ${withT ? `<tr><td class="item">差異數</td>${months.map((_, i) => dcell(act[i] - tgt[i])).join('')}${dcell(ytdA - ytdT)}${dcell(yrA - yrT)}</tr>
      <tr><td class="item">達成率(%)</td>${months.map((_, i) => `<td>${rate(act[i], tgt[i])}</td>`).join('')}<td>${rate(ytdA, ytdT)}</td><td>${rate(yrA, yrT)}</td></tr>` : ''}
      <tr><td class="item">同期實績(件)</td>${months.map((_, i) => `<td>${fmt(yoy[i])}</td>`).join('')}<td>${fmt(ytdY)}</td><td>${fmt(yrY)}</td></tr>
      <tr><td class="item">差異數</td>${months.map((_, i) => dcell(act[i] - yoy[i])).join('')}${dcell(ytdA - ytdY)}${dcell(yrA - yrY)}</tr>
    </tbody></table>`;
  }

  function rankToneCount(n) {
    if (n >= 20) return 'cnt-hi';
    if (n <= 10) return 'lo';
    return '';
  }
  function rankToneRate(rate, hi, lo) {
    if (rate >= hi) return 'cnt-hi';
    if (rate <= lo) return 'lo';
    return '';
  }
  function rankRowHtml(i, name, pct, label, tone) {
    return `<div class="rank-row${tone ? ' rank-' + tone : ''}">
      <b>${i + 1}</b>
      <span>${esc(name || '—')}</span>
      <div class="rank-bar"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>
      <span class="right">${label}</span>
    </div>`;
  }
  function officeCountList(rows) {
    const map = {};
    (rows || []).forEach(r => {
      if (!(SALES_OFFICES.includes(r.so) || !selectedOffices())) return;
      if (!r.so) return;
      map[r.so] = (map[r.so] || 0) + 1;
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }
  function renderOffCountRank3(el, rows) {
    if (!el) return;
    const arr = officeCountList(rows).slice(0, 24);
    const max = Math.max(...arr.map(x => x[1]), 1);
    const cols = [arr.slice(0, 8), arr.slice(8, 16), arr.slice(16, 24)];
    el.innerHTML = `<h4>單位業績排行榜</h4>
      <p class="note">依篩選單位轄下營業處業績件數排名</p>
      <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
        const n = x[1];
        return rankRowHtml(ci * 8 + i, x[0], (n / max) * 100, fmt(n), rankToneCount(n));
      }).join('')}</div>`).join('')}</div>`;
  }
  function renderCityCountRank3(el, rows) {
    if (!el) return;
    const map = {};
    (rows || []).forEach(r => {
      const c = cityOfLease(r);
      if (!c) return;
      map[c] = (map[c] || 0) + 1;
    });
    const arr = Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant')).slice(0, 24);
    const max = Math.max(...arr.map(x => x[1]), 1);
    const cols = [arr.slice(0, 8), arr.slice(8, 16)];
    el.innerHTML = `<h4>各縣市業績排行榜</h4>
      <p class="note">依租賃地址前三字歸縣市，件數口徑與業績達成與成長分析相同</p>
      <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
        const n = x[1];
        return rankRowHtml(ci * 8 + i, x[0], (n / max) * 100, fmt(n), rankToneCount(n));
      }).join('')}</div>`).join('')}</div>`;
  }
  function officeRateList(rows, kind) {
    const map = {};
    (rows || []).forEach(r => {
      if (!(SALES_OFFICES.includes(r.so) || !selectedOffices())) return;
      if (!r.so) return;
      if (!map[r.so]) map[r.so] = [];
      map[r.so].push(r);
    });
    return Object.entries(map).map(([so, list]) => {
      const s = dashShare(list, kind);
      return [so, s.rate, s.n, s.lease];
    }).sort((a, b) => b[1] - a[1] || b[3] - a[3] || a[0].localeCompare(b[0], 'zh-Hant'));
  }
  function renderOffRateRank3(el, rows, kind) {
    if (!el) return;
    kind = dashKind(kind);
    const lab = dashLab(kind);
    const hi = dashTarget(kind);
    const lo = kind === 'new' ? 0.7 : 0.3;
    const arr = officeRateList(rows, kind).slice(0, 24);
    const max = Math.max(...arr.map(x => x[1]), 0.01);
    const cols = [arr.slice(0, 8), arr.slice(8, 16), arr.slice(16, 24)];
    el.innerHTML = `<h4>單位${esc(lab.rate)}排行榜</h4>
      <p class="note">依篩選單位轄下營業處${esc(lab.rate)}排名</p>
      <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
        const rate = x[1];
        return rankRowHtml(ci * 8 + i, x[0], (rate / max) * 100, (rate * 100).toFixed(1) + '%', rankToneRate(rate, hi, lo));
      }).join('')}</div>`).join('')}</div>`;
  }
  function renderRank(c) {
    const arr = officeCountList(c.thisPerf);
    const max = Math.max(...arr.map(x => x[1]), 1);
    $('rankList').innerHTML = arr.map((x, i) => rankRowHtml(i, x[0], (x[1] / max) * 100, fmt(x[1]), rankToneCount(x[1]))).join('')
      || '<div class="empty">無符合條件的資料</div>';
  }

  function settleWeeks(y, m) {
    const stl = settleOf(y, m);
    const from = stl && stl.calcStart ? parseIso(stl.calcStart) : new Date(y, m - 2, 22);
    const to = stl && stl.calcEnd ? parseIso(stl.calcEnd) : new Date(y, m - 1, 20);
    const weeks = [];
    let cur = new Date(from);
    while (cur <= to) {
      const wStart = new Date(cur);
      const wEnd = new Date(Math.min(cur.getTime() + 6 * 86400000, to.getTime()));
      weeks.push({ start: wStart, end: wEnd });
      cur = new Date(wEnd.getTime() + 86400000);
    }
    return weeks;
  }
  function weekSpanDays(w) {
    const a = new Date(w.start.getFullYear(), w.start.getMonth(), w.start.getDate());
    const b = new Date(w.end.getFullYear(), w.end.getMonth(), w.end.getDate());
    return Math.max(1, Math.round((b - a) / 86400000) + 1);
  }
  function splitWeekTargets(total, weeks) {
    const days = weeks.map(weekSpanDays);
    const totD = days.reduce((s, d) => s + d, 0) || 1;
    const n = Math.round(Number(total) || 0);
    const targets = days.map((d, i) => (i < days.length - 1 ? Math.round(n * d / totD) : 0));
    if (targets.length) targets[targets.length - 1] = n - targets.slice(0, -1).reduce((s, x) => s + x, 0);
    return targets;
  }
  function weekLiveIndex(weeks, y, m) {
    if (!weeks.length) return { cur: -1, live: -1, tag: '尚無週期' };
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const viewYm = y * 12 + m;
    const nowYm = today.getFullYear() * 12 + (today.getMonth() + 1);
    let cur;
    if (viewYm < nowYm) cur = weeks.length;
    else if (viewYm > nowYm) cur = -1;
    else {
      const hit = weeks.findIndex(w => today >= w.start && today <= w.end);
      if (hit >= 0) cur = hit;
      else if (today < weeks[0].start) cur = -1;
      else cur = weeks.length;
    }
    if (cur < 0) return { cur, live: -1, tag: '尚未開始' };
    if (cur >= weeks.length) return { cur, live: weeks.length - 1, tag: `W${weeks.length} 已結束` };
    return { cur, live: cur, tag: `W${cur + 1} 進行中` };
  }
  function drawSumWeekChart(labels, actual, targets, yoy, liveIdx) {
    const bandPlugin = {
      id: 'sumWeekBand',
      beforeDraw(chart) {
        if (liveIdx == null || liveIdx < 0) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[liveIdx];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        const w = bw + 12;
        ctx.save();
        ctx.fillStyle = '#e8eef6';
        ctx.fillRect(pt.x - w / 2, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'sumWeekLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            if (di === 0) {
              const base = pt.base != null ? pt.base : chartArea.bottom;
              const h = Math.abs(base - pt.y);
              if (h > 16) {
                ctx.fillStyle = '#fff';
                ctx.textBaseline = 'middle';
                ctx.fillText(fmt(Math.round(v)), pt.x, (pt.y + base) / 2);
              } else {
                ctx.fillStyle = '#1e4a7a';
                ctx.textBaseline = 'bottom';
                ctx.fillText(fmt(Math.round(v)), pt.x, pt.y - 4);
              }
            } else {
              ctx.fillStyle = ds.borderColor || '#64748b';
              ctx.textBaseline = 'bottom';
              const lift = di === 2 ? -14 : -4;
              ctx.fillText(fmt(Math.round(v)), pt.x, pt.y + lift);
            }
            ctx.restore();
          });
        });
      }
    };
    upsert('sumWeekChart', 'bar', labels, [
      {
        type: 'bar', label: '實績', data: actual,
        backgroundColor: '#1e4a7a', borderRadius: 3, order: 3,
        barPercentage: 0.55, categoryPercentage: 0.78, maxBarThickness: 36
      },
      {
        type: 'line', label: '同期', data: yoy,
        borderColor: '#22c55e', backgroundColor: '#fff', tension: 0.25,
        pointRadius: 3, pointHoverRadius: 4, fill: false, spanGaps: true, borderWidth: 2, order: 1,
        pointBackgroundColor: '#86efac', pointBorderColor: '#22c55e', pointBorderWidth: 2
      },
      {
        type: 'line', label: '目標', data: targets,
        borderColor: '#94a3b8', backgroundColor: '#fff', tension: 0.25,
        pointRadius: 3, pointHoverRadius: 4, fill: false, spanGaps: true, borderWidth: 2, order: 0,
        pointBackgroundColor: '#cbd5e1', pointBorderColor: '#94a3b8', pointBorderWidth: 2
      }
    ], {
      plugins: { legend: { display: false } },
      layout: { padding: { top: 16, right: 8 } },
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#64748b' } },
        y: { beginAtZero: true, grace: '12%', grid: { color: '#eef2f7' }, ticks: { font: { size: 10 }, color: '#94a3b8' } }
      }
    }, [bandPlugin, labelPlugin]);
  }
  function monthLeaseRange(y, m) {
    const stl = settleOf(y, m);
    return {
      start: stl && stl.leaseStart ? parseIso(stl.leaseStart) : new Date(y, m - 1, 1),
      end: stl && stl.leaseEnd ? parseIso(stl.leaseEnd) : monthEnd(new Date(y, m - 1, 1))
    };
  }
  function monthLeaseRows(y, m) {
    const { start, end } = monthLeaseRange(y, m);
    return uniqueByLeaseAddr(ROWS.filter(r => passFilters(r) && startIn(r, start, end) && isCasePerf(r)));
  }
  function bucketWeeks(rows, weeks) {
    const counts = weeks.map(() => 0);
    if (!weeks.length) return counts;
    const w1End = weeks[0].end;
    const lastEnd = weeks[weeks.length - 1].end;
    rows.forEach(r => {
      const d = submitDateOf(r);
      if (!d || d <= w1End) { counts[0] += 1; return; }
      if (d > lastEnd) { counts[counts.length - 1] += 1; return; }
      const i = weeks.findIndex(w => d >= w.start && d <= w.end);
      counts[i >= 0 ? i : counts.length - 1] += 1;
    });
    return counts;
  }
  function alignWeekCounts(src, destLen) {
    const out = Array.from({ length: destLen }, (_, i) => src[i] || 0);
    if (destLen && src.length > destLen) {
      out[destLen - 1] += src.slice(destLen).reduce((s, n) => s + n, 0);
    }
    return out;
  }
  function renderWeek() {
    const y = state.end.getFullYear(), m = state.end.getMonth() + 1;
    const weeks = settleWeeks(y, m);
    const md = d => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const monthT = monthTarget(y, m);
    const targets = splitWeekTargets(monthT, weeks);
    const actual = bucketWeeks(monthLeaseRows(y, m), weeks);
    const prevM = m === 1 ? 12 : m - 1;
    const prevY = m === 1 ? y - 1 : y;
    const lastRows = monthLeaseRows(prevY, prevM);
    const lastWeeks = settleWeeks(prevY, prevM);
    const lastM = alignWeekCounts(bucketWeeks(lastRows, lastWeeks), weeks.length);
    const yoyRows = monthLeaseRows(y - 1, m);
    const yoyWeeks = settleWeeks(y - 1, m);
    const yoy = alignWeekCounts(bucketWeeks(yoyRows, yoyWeeks), weeks.length);
    const chg = (a, b) => {
      if (!b) return '<span class="chg">—</span>';
      const p = (a - b) / b * 100;
      const cls = p < 0 ? 'down' : (p > 0 ? 'up' : '');
      const arrow = p < 0 ? '↓' : (p > 0 ? '↑' : '');
      return `<span class="chg ${cls}">${arrow} ${Math.abs(p).toFixed(1)}%</span>`;
    };
    const totT = targets.reduce((a, b) => a + b, 0);
    const totA = actual.reduce((a, b) => a + b, 0);
    const totL = lastRows.length;
    const totY = yoyRows.length;
    const rateCell = (a, t) => {
      const r = t ? Math.max(0, Math.min(100, a / t * 100)) : 0;
      return `<div class="rate-cell"><span class="rate-mini"><i style="width:${r}%"></i></span><span class="rate-pct">${t ? (a / t * 100).toFixed(1) : '0.0'}%</span></div>`;
    };
    const dcell = v => `<td class="${v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${fmt(v)}</td>`;
    const withT = showTarget();
    const body = weeks.map((w, i) => {
      const t = targets[i], a = actual[i];
      return `<tr>
        <td>${m}月W${i + 1} (${md(w.start)}-${md(w.end)})</td>
        ${withT ? `<td>${fmt(t)}</td>` : ''}<td>${fmt(a)}</td>${withT ? dcell(a - t) : ''}
        ${withT ? `<td>${rateCell(a, t)}</td>` : ''}
        <td>${fmt(lastM[i])}</td><td>${chg(a, lastM[i])}</td>
        <td>${fmt(yoy[i])}</td><td>${chg(a, yoy[i])}</td>
      </tr>`;
    }).join('');
    const weekNote = $('weekNote');
    if (weekNote) {
      weekNote.textContent = '週期實績：起租日落在該月租約區間（通常為1日至月底）才計入該月；週別依送審日期歸屬。第一週含結績起日以前送審、最後一週含結截日以後送審。上月／同期合計＝該月結績全月件數（與單位業績比較表相同）；對照週數較多時併入最後一週。新媒合案件狀態含已生效／已到期／已解約／審／產編即計入，已停用與暫存不算。包租成立後才有轉租，同一租賃地址只計1件。' +
        (withT ? '目標依結績天數比例分配：目標數／結績總天數×當週天數。' : '');
    }
    $('weekTable').innerHTML = `<table class="week-tbl"><thead><tr>
      <th>月份</th>${withT ? '<th>目標</th>' : ''}<th>實績</th>${withT ? '<th>差異</th><th class="rate-h">目標達成率</th>' : ''}
      <th>上月</th><th>上月比%</th><th>同期</th><th>同期比%</th>
    </tr></thead><tbody>${body}
      <tr class="total"><td>Total</td>${withT ? `<td>${fmt(totT)}</td>` : ''}<td>${fmt(totA)}</td>${withT ? `${dcell(totA - totT)}<td>${rateCell(totA, totT)}</td>` : ''}
      <td>${fmt(totL)}</td><td>${chg(totA, totL)}</td>
      <td>${fmt(totY)}</td><td>${chg(totA, totY)}</td></tr>
    </tbody></table>`;
    const barLabel = {
      id: 'barLabels',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null) return;
            ctx.save();
            ctx.fillStyle = '#334155';
            ctx.font = '10px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(fmt(v), pt.x, pt.y - 4);
            ctx.restore();
          });
        });
      }
    };
    upsert('chartWeek', 'bar', weeks.map((_, i) => 'W' + (i + 1)), [
      ...(withT ? [{ label: '目標', data: targets, backgroundColor: C_TARGET, borderRadius: { topLeft: 10, topRight: 10, bottomLeft: 0, bottomRight: 0 }, borderSkipped: 'bottom', barPercentage: .56, categoryPercentage: .72 }] : []),
      { label: '實績', data: actual, backgroundColor: C_ACTUAL, borderRadius: { topLeft: 10, topRight: 10, bottomLeft: 0, bottomRight: 0 }, borderSkipped: 'bottom', barPercentage: .56, categoryPercentage: .72 },
      { label: '同期', data: yoy, backgroundColor: C_YOY, borderRadius: { topLeft: 10, topRight: 10, bottomLeft: 0, bottomRight: 0 }, borderSkipped: 'bottom', barPercentage: .56, categoryPercentage: .72 }
    ], {
      plugins: {
        legend: { display: true, position: 'top', align: 'end', labels: { font: { family: 'Arial', size: 11 }, color: '#64748b', boxWidth: 10 } }
      },
      clip: false,
      layout: { padding: { top: 14 } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: 'Arial', size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: { grid: { color: '#f1f5f9' }, ticks: { display: false }, border: { display: false } }
      }
    }, [barLabel]);
  }

  const ISLANDS = new Set(['澎湖縣', '金門縣', '連江縣']);
  let twTopo = null;
  let twFeatures = null;

  function decodeArc(topo, index) {
    const raw = topo.arcs[index < 0 ? ~index : index];
    const [sx, sy] = topo.transform.scale;
    const [tx, ty] = topo.transform.translate;
    let x = 0, y = 0;
    const pts = raw.map(([dx, dy]) => {
      x += dx; y += dy;
      return [x * sx + tx, y * sy + ty];
    });
    return index < 0 ? pts.slice().reverse() : pts;
  }
  function mergeArcs(topo, indexes) {
    const pts = [];
    indexes.forEach((idx, i) => {
      const a = decodeArc(topo, idx);
      const start = i === 0 ? 0 : 1;
      for (let j = start; j < a.length; j++) pts.push(a[j]);
    });
    return pts;
  }
  function geomToPolys(topo, g) {
    const polys = g.type === 'Polygon' ? [g.arcs] : g.arcs;
    return (polys || []).map(poly => poly.map(ring => mergeArcs(topo, ring)));
  }
  function mixBlue(t) {
    const a = [210, 222, 235], b = [30, 64, 175];
    const u = Math.max(0, Math.min(1, t));
    const ch = i => Math.round(a[i] + (b[i] - a[i]) * u);
    return `rgb(${ch(0)},${ch(1)},${ch(2)})`;
  }
  function ringPath(ring, project) {
    return ring.map((p, i) => {
      const [x, y] = project(p);
      return `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
    }).join('') + 'Z';
  }
  function parseTwFeatures(topo) {
    return topo.objects.counties.geometries
      .filter(g => g.properties && !ISLANDS.has(normCity(g.properties.COUNTYNAME)))
      .map(g => ({ name: normCity(g.properties.COUNTYNAME), polys: geomToPolys(topo, g) }));
  }
  function loadTwMap() {
    if (twFeatures) return Promise.resolve(twFeatures);
    return fetch('counties-10t.json').then(r => r.json()).then(topo => {
      twTopo = topo;
      twFeatures = parseTwFeatures(topo);
      return twFeatures;
    });
  }

  function renderMap(c) {
    const counts = {};
    c.thisPerf.forEach(r => {
      const city = normCity(r.city);
      if (!city) return;
      counts[city] = (counts[city] || 0) + 1;
    });
    const draw = (features) => {
      features.forEach(f => { if (counts[f.name] == null) counts[f.name] = 0; });
      const max = Math.max(...features.map(f => counts[f.name] || 0), 1);
      const pts = [];
      features.forEach(f => f.polys.forEach(poly => poly.forEach(ring => ring.forEach(p => pts.push(p)))));
      const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
      const minLon = Math.min(...lons), maxLon = Math.max(...lons);
      const minLat = Math.min(...lats), maxLat = Math.max(...lats);
      const pad = 3, targetH = 220;
      const s = (targetH - pad * 2) / (maxLat - minLat);
      const W = Math.ceil((maxLon - minLon) * s + pad * 2);
      const H = targetH;
      const ox = pad;
      const oy = pad;
      const project = ([lon, lat]) => [ox + (lon - minLon) * s, oy + (maxLat - lat) * s];
      const paths = features.map(f => {
        const n = counts[f.name] || 0;
        const fill = n === 0 ? '#d7dee8' : mixBlue(0.28 + 0.72 * (n / max));
        const d = f.polys.map(poly => poly.map(ring => ringPath(ring, project)).join('')).join('');
        return `<path fill="${fill}" fill-rule="evenodd" d="${d}"><title>${f.name} ${fmt(n)}件</title></path>`;
      }).join('');
      $('twMap').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="臺灣本島縣市業績分佈">${paths}</svg>`;
      const ranked = CITIES.map(normCity)
        .map(name => [name, counts[name] || 0])
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
      $('twMapTitle').innerHTML = `營業據點全台分佈 <span class="tw-n">｜ ${fmt(CITIES.length)}處</span>`;
      $('twRank').innerHTML = ranked.map((x, i) =>
        `<div class="tw-rank-row"><span class="tw-no">${i + 1}</span><span class="city">${x[0]}</span><span class="cnt">${fmt(x[1])}</span></div>`
      ).join('') || '<div class="empty">無符合條件的資料</div>';
    };
    loadTwMap().then(draw).catch(() => {
      $('twMap').innerHTML = '<div class="empty">地圖資料載入失敗</div>';
    });
  }

  function unitOfficeSet(id) {
    let set = null;
    if (id === '__SEL__' || id === '管轄單位加總') set = selectedOffices();
    else if (!id || id === '全公司' || id === '__ALL__') set = null;
    else if (id === '營業部') set = new Set(SALES_OFFICES);
    else if (id === '電銷部' || id === '電服部') set = new Set(['電服部']);
    else if (id === '多元開發部' || id === '多元開發部(全)') set = new Set(MULTI_OFFICES);
    else if (id === '後勤') set = new Set(BACK_OFFICES);
    else if (REGIONS[id]) set = new Set(REGIONS[id]);
    else if (id === '業務支援管理部') set = new Set(['業務支援管理部']);
    else if (isSupportCityId(id)) {
      set = new Set(['業務支援管理部']);
      set.supportCity = normCity(supportCityName(id));
    }
    else set = new Set([id]);
    const sel = selectedOffices();
    if (sel && set) {
      const out = copyOfficeSet([...set].filter(o => sel.has(o)), set.supportCity);
      const sc = selectedSupportCities();
      if (out.supportCity && sc && !sc.has(out.supportCity)) return new Set();
      return out;
    }
    if (sel && !set) return sel;
    return set;
  }
  function unitPerf(offices, start, end) {
    return uniqueByLeaseAddr(ROWS.filter(r => {
      if (!passFilters(r)) return false;
      if (!officeSetHasRow(offices, r, r.so)) return false;
      return startIn(r, start, end) && isCasePerf(r);
    }));
  }
  function unitStaff(offices) {
    return STAFF.filter(s => s.status === 'NORMAL' && (!offices || offices.has(s.officeName)));
  }
  function cmpRange() {
    const y = state.end.getFullYear();
    const m = state.end.getMonth() + 1;
    if (state.cmpGrain === 'year') {
      const jan = monthLeaseRange(y, 1);
      const dec = monthLeaseRange(y, 12);
      const pjan = monthLeaseRange(y - 1, 1);
      const pdec = monthLeaseRange(y - 1, 12);
      return {
        start: jan.start, end: dec.end,
        lastStart: pjan.start, lastEnd: pdec.end,
        yoyStart: pjan.start, yoyEnd: pdec.end
      };
    }
    const now = monthLeaseRange(y, m);
    const prev = addMonths(new Date(y, m - 1, 1), -1);
    const last = monthLeaseRange(prev.getFullYear(), prev.getMonth() + 1);
    const yoy = monthLeaseRange(y - 1, m);
    return {
      start: now.start, end: now.end,
      lastStart: last.start, lastEnd: last.end,
      yoyStart: yoy.start, yoyEnd: yoy.end
    };
  }
  function cmpChg(a, b) {
    if (!b) return '<span class="chg">—</span>';
    const p = (a - b) / b * 100;
    const cls = p < 0 ? 'down' : (p > 0 ? 'up' : '');
    const arrow = p < 0 ? '↓' : (p > 0 ? '↑' : '');
    return `<span class="chg ${cls}">${arrow} ${Math.abs(p).toFixed(1)}%</span>`;
  }
  function unitTree() {
    return {
      id: '全公司', name: '全公司',
      kids: [
        {
          id: '營業部', name: '營業部',
          kids: Object.entries(REGIONS).map(([r, arr]) => ({
            id: r, name: r, kids: arr.map(o => ({ id: o, name: o, kids: [] }))
          }))
        },
        {
          id: '業務支援管理部', name: '業務支援管理部',
          kids: CITIES.map(c => ({ id: SUPPORT_CITY_PFX + c, name: c, kids: [] }))
        },
        { id: '電銷部', name: '電銷部', kids: [] },
        { id: '多元開發部', name: '多元開發部', kids: MULTI_OFFICES.map(o => ({ id: o, name: o, kids: [] })) },
        { id: '後勤', name: '後勤', kids: BACK_OFFICES.map(o => ({ id: o, name: o, kids: [] })) }
      ]
    };
  }
  const SALES_OFFICE_SET = new Set(SALES_OFFICES);
  function pruneIdleSalesOffices(node, hasPerf) {
    if (!node) return null;
    const kids = (node.kids || []).map(k => pruneIdleSalesOffices(k, hasPerf)).filter(Boolean);
    if (SALES_OFFICE_SET.has(node.id) && !hasPerf(node)) return null;
    if (isSupportCityId(node.id) && !hasPerf(node)) return null;
    if (REGIONS[node.id] && !kids.length) return null;
    return { ...node, kids };
  }
  function aliasUnitId(id) {
    if (id === '電服部') return '電銷部';
    if (id === '多元開發部(全)') return '多元開發部';
    return id;
  }
  function findUnitNode(node, id) {
    const want = aliasUnitId(id);
    if (node.id === want || node.id === id) return node;
    for (const k of node.kids || []) {
      const hit = findUnitNode(k, id);
      if (hit) return hit;
    }
    return null;
  }
  function cloneUnitNode(node) {
    return { id: node.id, name: node.name, kids: (node.kids || []).map(cloneUnitNode) };
  }
  function scopedUnitTree() {
    const full = unitTree();
    const ids = state.offices || [];
    if (!ids.length || ids.includes('__ALL__')) return full;
    const mapped = [...new Set(ids.map(aliasUnitId))];
    const picked = mapped.map(id => findUnitNode(full, id)).filter(Boolean).map(cloneUnitNode);
    if (!picked.length) return full;
    if (picked.length === 1) return picked[0];
    const top = picked.filter(n => !picked.some(p => p !== n && findUnitNode(p, n.id)));
    return { id: '__SEL__', name: '管轄單位加總', kids: top };
  }
  function selectedSalesOfficeLeaves() {
    const ids = (state.offices || []).map(aliasUnitId);
    if (!ids.length || ids.includes('__ALL__')) return [];
    return ids.filter(id => SALES_OFFICE_SET.has(id));
  }
  function onlySalesOfficeFilter() {
    const ids = (state.offices || []).map(aliasUnitId);
    if (!ids.length || ids.includes('__ALL__')) return false;
    return ids.every(id => SALES_OFFICE_SET.has(id));
  }
  function officeFilterKind() {
    const ids = (state.offices || []).map(aliasUnitId);
    const leaves = selectedSalesOfficeLeaves();
    if (!ids.length || ids.includes('__ALL__')) return 'all';
    if (ids.includes('營業部') || (leaves.length === SALES_OFFICES.length && leaves.every(o => SALES_OFFICE_SET.has(o)))) return 'bu';
    const regionHit = Object.entries(REGIONS).find(([, arr]) => arr.length && arr.length === leaves.length && arr.every(o => leaves.includes(o)));
    if (regionHit && leaves.length) return 'region';
    if (leaves.length && ids.every(id => SALES_OFFICE_SET.has(id))) return 'offices';
    return 'mixed';
  }

  function renderCmp() {
    const { start, end, lastStart, lastEnd, yoyStart, yoyEnd } = cmpRange();
    const open = new Set(state.cmpOpen || []);
    const withT = showTarget();
    const cmpSort = $('cmpSort');
    if (cmpSort) {
      [...cmpSort.options].forEach(o => {
        if (['target', 'gap', 'rate'].includes(o.value)) o.hidden = !withT;
      });
      if (!withT && ['target', 'gap', 'rate'].includes(cmpSort.value)) cmpSort.value = 'actual';
    }
    const metrics = (id) => {
      const offices = unitOfficeSet(id);
      const nowRows = unitPerf(offices, start, end);
      const lastRows = unitPerf(offices, lastStart, lastEnd);
      const yoyRows = unitPerf(offices, yoyStart, yoyEnd);
      const n = nowRows.length, last = lastRows.length, yoy = yoyRows.length;
      const target = sumTargets(offices, start, end);
      const people = unitStaff(offices);
      const active = people.filter(s => nowRows.some(r => r.sl === s.name)).length;
      return {
        actual: n, target, gap: n - target, rate: target ? n / target : 0,
        last, yoy, people: people.length, moved: active,
        lastPct: last ? (n - last) / last : (n ? 1 : 0),
        yoyPct: yoy ? (n - yoy) / yoy : (n ? 1 : 0),
        util: people.length ? active / people.length : 0,
        avg: people.length ? n / people.length : 0
      };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      return { ...node, kids, m: metrics(node.id) };
    };
    const ownerOf = (id, name) => {
      if (id === '__SEL__') return '—';
      return LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.m && n.m.actual) || decorate(scopedUnitTree());
    let sortKey = state.cmpTblSort || state.cmpSort || '';
    if (!withT && ['target', 'gap', 'rate'].includes(sortKey)) sortKey = 'actual';
    if (sortKey) {
      sortUnitTree(root, n => {
        if (sortKey === 'name') return n.name;
        if (sortKey === 'owner') return ownerOf(n.id, n.name);
        return n.m[sortKey];
      }, state.cmpTblDir || 'desc');
    }
    const rateCell = (a, t) => {
      const r = t ? Math.max(0, Math.min(100, a / t * 100)) : 0;
      return `<div class="rate-cell"><span class="rate-mini"><i style="width:${r}%"></i></span><span class="rate-pct">${t ? (a / t * 100).toFixed(1) : '0.0'}%</span></div>`;
    };
    const gapHtml = v => {
      const n = Math.round(v);
      return `<span class="${n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${fmt(n)}</span>`;
    };
    const rows = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const pad = 6 + depth * 14;
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-unit="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const m = node.m;
      const on = node.id === root.id ? ' on' : '';
      rows.push(`<tr class="${on}">
        <td class="left unit-name" style="padding-left:${pad}px">${tog}<span>${node.name}</span></td>
        <td class="left">${ownerOf(node.id, node.name) || '—'}</td>
        ${withT ? `<td>${fmt(m.target)}</td>` : ''}
        <td>${fmt(m.actual)}</td>
        ${withT ? `<td>${gapHtml(m.gap)}</td><td class="rate-h">${rateCell(m.actual, m.target)}</td>` : ''}
        <td>${fmt(m.last)}</td>
        <td>${cmpChg(m.actual, m.last)}</td>
        <td>${fmt(m.yoy)}</td>
        <td>${cmpChg(m.actual, m.yoy)}</td>
        <td>${fmt(m.people)}</td>
        <td>${fmt(m.moved)}</td>
        <td>${pct(m.util)}</td>
        <td>${m.avg ? m.avg.toFixed(1) : '0.0'}</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $('cmpTable').innerHTML = `<table class="unit-cmp"><colgroup>
      <col class="u"><col class="o">${withT ? '<col class="n"><col class="n"><col class="n"><col class="rate">' : '<col class="n">'}
      <col class="n"><col class="n"><col class="n"><col class="n"><col class="n"><col class="n"><col class="n"><col class="n">
    </colgroup><thead><tr>
      ${tblTh('cmp', 'name', '單位')}${tblTh('cmp', 'owner', '擔當者')}${withT ? tblTh('cmp', 'target', '目標') : ''}${tblTh('cmp', 'actual', '實績')}${withT ? `${tblTh('cmp', 'gap', '差異')}${tblTh('cmp', 'rate', '目標達成率', 'rate-h')}` : ''}
      ${tblTh('cmp', 'last', '上月')}${tblTh('cmp', 'lastPct', '上月比')}${tblTh('cmp', 'yoy', '同期')}${tblTh('cmp', 'yoyPct', '同期比')}
      ${tblTh('cmp', 'people', '組織人數')}${tblTh('cmp', 'moved', '實動人數')}${tblTh('cmp', 'util', '人員稼動')}${tblTh('cmp', 'avg', '人均件數')}
    </tr></thead><tbody>${rows.join('')}</tbody></table>`;
    renderPerfCmpIntel(root, withT);
  }
  function perfCmpJudgeLines(root, withT) {
    const m = root.m || {};
    const name = root.name || '所選單位';
    if (!m.actual && !m.target) return [`${name}在此期間無符合件數。`];
    const pp = v => `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}`;
    const lines = [];
    if (withT) {
      lines.push(`${name}實績 ${fmt(m.actual)} 件，目標 ${fmt(m.target)} 件，達成率 ${(m.rate * 100).toFixed(1)}%，差異 ${m.gap > 0 ? '+' : ''}${fmt(m.gap)} 件。`);
    } else {
      lines.push(`${name}實績 ${fmt(m.actual)} 件。`);
    }
    lines.push(`去年同期 ${fmt(m.yoy)} 件，同期比 ${pp(m.yoyPct * 100)}%。`);
    lines.push(`上月 ${fmt(m.last)} 件，上月比 ${pp(m.lastPct * 100)}%。`);
    if (m.people) lines.push(`組織 ${fmt(m.people)} 人、實動 ${fmt(m.moved)} 人，稼動 ${pct(m.util)}，人均 ${m.avg ? m.avg.toFixed(1) : '0.0'} 件。`);
    return lines;
  }
  function perfCmpClusterLines(root, withT) {
    const kids = (root.kids || []).filter(k => k.m && (k.m.actual || k.m.target));
    if (!kids.length) return ['所選範圍目前沒有可展開的下層單位，依本列數字判讀即可。'];
    const byRate = [...kids].sort((a, b) => (withT ? (b.m.rate - a.m.rate) : (b.m.actual - a.m.actual)) || b.m.actual - a.m.actual || a.name.localeCompare(b.name, 'zh-Hant'));
    const byN = [...kids].sort((a, b) => b.m.actual - a.m.actual || a.name.localeCompare(b.name, 'zh-Hant'));
    const hi = byRate[0];
    const lo = byRate[byRate.length - 1];
    const top = byN[0];
    const lines = [];
    const rateBit = n => withT ? `，達成率 ${(n.m.rate * 100).toFixed(1)}%` : '';
    if (hi) lines.push(`${hi.name}實績 ${fmt(hi.m.actual)} 件${rateBit(hi)}，為下層最高。`);
    if (lo && lo !== hi) lines.push(`${lo.name}實績 ${fmt(lo.m.actual)} 件${rateBit(lo)}，為下層最低。`);
    if (top && root.m && root.m.actual) lines.push(`${top.name}總件 ${fmt(top.m.actual)} 件，占${root.name} ${revPct(top.m.actual, root.m.actual)}%。`);
    if (withT) {
      const below = kids.filter(k => k.m.target && k.m.rate < 1);
      if (below.length) lines.push(`下層 ${fmt(below.length)} 個單位未達目標 100%，宜優先看件數較多且達成率偏低者。`);
    }
    return lines;
  }
  function renderPerfCmpIntel(root, withT) {
    const name = root.name || '所選單位';
    if ($('cmpJudge')) $('cmpJudge').innerHTML = `<h4>智慧分析（${esc(name)}）</h4>${perfCmpJudgeLines(root, withT).map(t => `<p>${esc(t)}</p>`).join('')}`;
    if ($('cmpFocusNote')) $('cmpFocusNote').innerHTML = `<h4>單位觀察：下層結構</h4>${perfCmpClusterLines(root, withT).map(t => `<p>${esc(t)}</p>`).join('')}`;
  }

  function isCrabFt(r) {
    return String(r.ft || '').includes('寄居');
  }
  function crabNormSo(so) {
    return so === '電銷部' ? '電服部' : (so || '—');
  }
  function crabOfficeOf(r, reassign) {
    const so = crabNormSo(r.so);
    if (reassign && isCrabFt(r) && so === '電服部') return '北一處';
    return so;
  }
  function crabUniverse(start, end) {
    return uniqueById(ROWS.filter(r => {
      if (state.cities.length !== CITIES.length && !state.cities.includes(normCity(r.city))) return false;
      if (state.periods.length !== PERIODS.length && !state.periods.includes(r.p)) return false;
      if (!NEW_CHILDREN.includes(r.ft)) return false;
      if (!isPerf(r)) return false;
      return startIn(r, start, end);
    }));
  }
  function crabKeep(r, reassign) {
    const so = crabOfficeOf(r, reassign);
    const offices = selectedOffices();
    if (offices && !offices.has(so)) return false;
    if (!passSupportCity(r, so)) return false;
    return true;
  }
  function crabNewRows(start, end, reassign) {
    const use = reassign == null ? true : !!reassign;
    return crabUniverse(start, end).filter(r => crabKeep(r, use));
  }
  function crabSplit(rows) {
    const crab = rows.filter(isCrabFt);
    return { all: rows.length, crab: crab.length, non: rows.length - crab.length };
  }
  function crabByOffice(rows, reassign) {
    const m = new Map();
    rows.forEach(r => {
      const so = crabOfficeOf(r, reassign == null ? true : !!reassign);
      if (!m.has(so)) m.set(so, { all: 0, crab: 0, non: 0 });
      const o = m.get(so);
      o.all += 1;
      if (isCrabFt(r)) o.crab += 1; else o.non += 1;
    });
    return m;
  }
  function crabSigned(n) {
    const v = Math.round(Number(n) || 0);
    return (v > 0 ? '+' : '') + fmt(v);
  }
  function crabMom(now, prev) {
    if (!prev) return null;
    return (now - prev) / prev * 100;
  }
  function crabMomTxt(now, prev) {
    const p = crabMom(now, prev);
    if (p == null || !isFinite(p)) return '—';
    return `${p > 0 ? '+' : ''}${p.toFixed(1)}%`;
  }
  function crabCls(n) {
    if (n > 0) return 'pos';
    if (n < 0) return 'neg';
    return '';
  }
  function crabPpTxt(n) {
    if (n == null || !isFinite(n)) return '—';
    const r = Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
    return `${n > 0 ? '+' : ''}${r}%`;
  }
  function crabTd(n, cls) {
    return `<td class="${cls || ''}">${n}</td>`;
  }
  function crabTint(n) {
    if (n > 0) return 'tint-up';
    if (n < 0) return 'tint-dn';
    return '';
  }
  function renderCrabImpact() {
    if (!$('crabKpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.crabGrain || 'month';
    const isYear = grain === 'year';
    const pick = state.crabPick || filterM;
    const viewM = isYear ? filterM : pick;
    const prev = addMonths(new Date(y, viewM - 1, 1), -1);
    const py = prev.getFullYear(), pm = prev.getMonth() + 1;
    const salesSo = so => SALES_OFFICES.includes(so);
    const officesWith = (rows, reassign) => new Set(rows.map(r => crabOfficeOf(r, reassign)).filter(salesSo));
    const salesNon = (rows, reassign) => rows.filter(r => !isCrabFt(r) && salesSo(crabOfficeOf(r, reassign))).length;
    const pack = (rows, reassign) => {
      const sp = crabSplit(rows);
      const offN = officesWith(rows, reassign).size;
      const sNon = salesNon(rows, reassign);
      return { rows, ...sp, offN, sNon, avg: offN ? sNon / offN : 0, share: sp.all ? sp.crab / sp.all : 0 };
    };
    const monthRows = i => {
      const start = new Date(y, i - 1, 1);
      return crabUniverse(start, monthEnd(start));
    };
    const cachedMonths = Array.from({ length: 12 }, (_, i) => monthRows(i + 1));
    const nodePack = (set, i) => {
      const rows = cachedMonths[i - 1].filter(r => {
        const so = crabOfficeOf(r, true);
        if (!crabKeep(r, true)) return false;
        return officeSetHasRow(set, r, so);
      });
      return { i, rows, ...crabSplit(rows) };
    };
    const yoyNodePack = (set, i) => {
      const start = new Date(y - 1, i - 1, 1);
      const rows = crabUniverse(start, monthEnd(start)).filter(r => {
        if (!crabKeep(r, false)) return false;
        return officeSetHasRow(set, r, crabOfficeOf(r, false));
      });
      return { i, rows, ...crabSplit(rows) };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const set = unitOfficeSet(node.id);
      const mm = Array.from({ length: 12 }, (_, i) => nodePack(set, i + 1));
      const now = isYear
        ? mm.filter(x => x.i <= viewM).reduce((a, x) => ({ all: a.all + x.all, crab: a.crab + x.crab, non: a.non + x.non, rows: a.rows.concat(x.rows) }), { all: 0, crab: 0, non: 0, rows: [] })
        : mm[viewM - 1];
      const lastN = isYear
        ? Array.from({ length: viewM }, (_, i) => yoyNodePack(set, i + 1)).reduce((a, x) => ({ all: a.all + x.all, non: a.non + x.non }), { all: 0, non: 0 })
        : (viewM === 1 ? yoyNodePack(set, 12) : mm[viewM - 2]);
      const lastNon = isYear ? lastN.all : lastN.non;
      return { ...node, kids, rows: now.rows || [], c: { all: now.all, crab: now.crab, non: now.non, lastNon }, months: mm };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.crab) || decorate(scopedUnitTree());
    const open = new Set(state.crabOpen || []);
    const monthOpen = new Set(state.crabMonthOpen || []);
    if (!findUnitNode(root, state.crabFocus || '')) state.crabFocus = root.id;
    const focus = state.crabFocus || root.id;
    const focusNode = findUnitNode(root, focus) || root;
    const focusSet = unitOfficeSet(focusNode.id);
    const months = (focusNode.months || []).map(x => ({ i: x.i, ...pack(x.rows || [], true) }));
    const yoyMonths = Array.from({ length: 12 }, (_, i) => {
      const p = yoyNodePack(focusSet, i + 1);
      return { i: i + 1, ...pack(p.rows || [], false) };
    });
    const sumPack = list => list.reduce((a, x) => ({
      all: a.all + x.all, crab: a.crab + x.crab, non: a.non + x.non, sNon: a.sNon + x.sNon, rows: a.rows.concat(x.rows)
    }), { all: 0, crab: 0, non: 0, sNon: 0, rows: [] });
    const finishYtd = (s, thru, srcMonths) => {
      const offKeys = new Set();
      srcMonths.filter(x => x.i <= thru).forEach(x => officesWith(x.rows, true).forEach(o => offKeys.add(o)));
      const offN = offKeys.size;
      return { ...s, offN, avg: offN ? s.sNon / offN : 0, share: s.all ? s.crab / s.all : 0 };
    };
    const ytd = finishYtd(sumPack(months.filter(x => x.i <= viewM)), viewM, months);
    const yoyYtd = finishYtd(sumPack(yoyMonths.filter(x => x.i <= viewM)), viewM, yoyMonths);
    const curM = months[viewM - 1];
    const lastM = viewM === 1
      ? pack(crabNewRows(new Date(y - 1, 11, 1), monthEnd(new Date(y - 1, 11, 1)), true), true)
      : months[viewM - 2];
    const yoyM = yoyMonths[viewM - 1];
    const cur = isYear ? ytd : curM;
    const last = isYear ? { all: 0, crab: 0, non: 0, offN: 0, sNon: 0, avg: 0, share: 0, rows: [] } : lastM;
    const yoy = isYear ? yoyYtd : yoyM;
    const yoyDev = yoy.all;
    const curRows = cur.rows || [];
    const lastRows = last.rows || [];
    const moved = curRows.filter(r => isCrabFt(r) && crabNormSo(r.so) === '電服部').length;
    const curShare = cur.share, lastShare = last.share;
    const pp = (curShare - lastShare) * 100;
    const dAll = cur.all - last.all, dCrab = cur.crab - last.crab, dNon = cur.non - last.non;
    const dOff = cur.offN - last.offN, dAvg = cur.avg - last.avg;
    const yoyNonPct = yoyDev ? (cur.non - yoyDev) / yoyDev * 100 : null;
    const yoyOffPct = yoy.offN ? (cur.offN - yoy.offN) / yoy.offN * 100 : null;
    const yoyAvgBase = yoy.offN ? yoyDev / yoy.offN : 0;
    const yoyAvgPct = yoyAvgBase ? (cur.avg - yoyAvgBase) / yoyAvgBase * 100 : null;
    if ($('crabSeg')) $('crabSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('crabStaffBtn')) $('crabStaffBtn').classList.toggle('on', !!state.crabStaffOpen);
    $('crabNote').textContent = `起租月口徑｜包租、代管（不含轉租）｜新媒合｜排除暫存／停用｜轉銜不列開發｜電服轉銜案件預設改歸北一處，各月皆同（本期 ${fmt(moved)} 件）｜目前單位：${focusNode.name}｜點柱狀切換月份`;
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const lastLab = isYear ? '' : `${pm}月`;
    $('crabKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${lab}全部新媒合</div>
        <div class="v">${fmt(cur.all)}<span class="unit"> 件</span></div>
        <div class="s">${isYear ? `轉銜${fmt(cur.crab)}件不列開發` : `較${lastLab}${fmt(last.all)}件${last.all >= cur.all ? '少' : '多'}${fmt(Math.abs(cur.all - last.all))}件`}</div>
      </div>
      <div class="card kpi">
        <div class="k">${lab}轉銜案件</div>
        <div class="v">${fmt(cur.crab)}<span class="unit"> 件</span></div>
        <div class="s">占${lab}${revPct(cur.crab, cur.all)}％｜不列開發</div>
      </div>
      <div class="card kpi">
        <div class="k">${lab}非轉銜</div>
        <div class="v">${fmt(cur.non)}<span class="unit"> 件</span></div>
        <div class="s">${isYear ? `開發件＝非轉銜` : `較${lastLab}${fmt(last.non)}件${last.non >= cur.non ? '少' : '多'}${fmt(Math.abs(cur.non - last.non))}件`}</div>
      </div>
      <div class="card kpi ${(!isYear && crabMom(cur.non, last.non) < 0) || (isYear && yoyNonPct < 0) ? 'down' : ''}">
        <div class="k">${isYear ? '非轉銜同期比' : '非轉銜上月比'}</div>
        <div class="v">${isYear ? (yoyNonPct == null ? '—' : crabPpTxt(yoyNonPct)) : crabMomTxt(cur.non, last.non)}</div>
        <div class="s">${isYear ? '去年無轉銜，以今年非轉銜對去年全部' : `不以情境值代替${lastLab}資料`}</div>
      </div>`;
    const dash = '—';
    const yoyShare = 0;
    const ytdDiffNon = cur.non - yoyDev;
    const ytdDiffOff = cur.offN - yoy.offN;
    const ytdDiffAvg = cur.avg - yoyAvgBase;
    const markDiff = (txt, n) => crabTd(txt, `${crabCls(n)} ${crabTint(n)}`.trim());
    const cmpHead = isYear
      ? `<th>比較項目</th><th>1–${viewM}月</th><th>累計差異</th><th>同期1–${viewM}月</th><th>同期比</th>`
      : `<th>比較項目</th><th>${viewM}月</th><th>${pm}月</th><th>差異</th><th>上月比</th><th>同期</th><th>同期比</th>`;
    const yearRows = `
      <tr><td>有業績營業處數</td><td>${fmt(cur.offN)}</td>${crabTd(crabSigned(ytdDiffOff) + '處', crabCls(ytdDiffOff))}<td>${fmt(yoy.offN)}</td>${crabTd(yoy.offN ? crabPpTxt(yoyOffPct) : dash, crabCls(yoyOffPct))}</tr>
      <tr><td>全部新媒合</td><td>${fmt(cur.all)}</td><td>${dash}</td><td>${fmt(yoyDev)}</td><td>${dash}</td></tr>
      <tr><td>寄居蟹轉銜</td><td>${fmt(cur.crab)}</td><td>${dash}</td><td>0</td><td>${dash}</td></tr>
      <tr class="mark"><td>非轉銜新媒合</td><td>${fmt(cur.non)}</td>${markDiff(crabSigned(ytdDiffNon), ytdDiffNon)}<td>${fmt(yoyDev)}</td>${markDiff(yoyDev ? crabPpTxt(yoyNonPct) : dash, yoyNonPct)}</tr>
      <tr><td>轉銜占比</td><td>${revPct(cur.crab, cur.all)}%</td><td>${dash}</td><td>${yoyShare.toFixed(1)}%</td><td>${dash}</td></tr>
      <tr><td>非轉銜營業處均件</td><td>${cur.avg.toFixed(2)}</td>${crabTd(`${ytdDiffAvg >= 0 ? '+' : ''}${ytdDiffAvg.toFixed(2)}`, crabCls(ytdDiffAvg))}<td>${yoyAvgBase.toFixed(2)}</td>${crabTd(yoyAvgBase ? crabPpTxt(yoyAvgPct) : dash, crabCls(yoyAvgPct))}</tr>`;
    const monthRowsHtml = `
      <tr><td>有業績營業處數</td><td>${fmt(cur.offN)}</td><td>${fmt(last.offN)}</td>
        ${crabTd(crabSigned(dOff) + '處', crabCls(dOff))}
        ${crabTd(crabMomTxt(cur.offN, last.offN), crabCls(dOff))}
        <td>${fmt(yoy.offN)}</td>${crabTd(yoy.offN ? crabPpTxt(yoyOffPct) : dash, crabCls(yoyOffPct))}</tr>
      <tr><td>全部新媒合</td><td>${fmt(cur.all)}</td><td>${fmt(last.all)}</td>
        ${crabTd(crabSigned(dAll), crabCls(dAll))}
        ${crabTd(crabMomTxt(cur.all, last.all), crabCls(dAll))}
        <td>${fmt(yoyDev)}</td><td>${dash}</td></tr>
      <tr><td>寄居蟹轉銜</td><td>${fmt(cur.crab)}</td><td>${fmt(last.crab)}</td>
        ${crabTd(crabSigned(dCrab), crabCls(dCrab))}
        ${crabTd(crabMomTxt(cur.crab, last.crab), crabCls(dCrab))}
        <td>0</td><td>${dash}</td></tr>
      <tr class="mark"><td>非轉銜新媒合</td><td>${fmt(cur.non)}</td><td>${fmt(last.non)}</td>
        ${markDiff(crabSigned(dNon), dNon)}
        ${markDiff(crabMomTxt(cur.non, last.non), dNon)}
        <td>${fmt(yoyDev)}</td>${markDiff(yoyDev ? crabPpTxt(yoyNonPct) : dash, yoyNonPct)}</tr>
      <tr><td>轉銜占比</td><td>${revPct(cur.crab, cur.all)}%</td><td>${revPct(last.crab, last.all)}%</td>
        ${crabTd(crabPpTxt(pp), crabCls(pp))}
        ${crabTd(crabPpTxt(pp), crabCls(pp))}
        <td>${yoyShare.toFixed(1)}%</td><td>${dash}</td></tr>
      <tr><td>非轉銜營業處均件</td><td>${cur.avg.toFixed(2)}</td><td>${last.avg.toFixed(2)}</td>
        ${crabTd(`${dAvg >= 0 ? '+' : ''}${dAvg.toFixed(2)}`, crabCls(dAvg))}
        ${crabTd(crabMomTxt(cur.avg, last.avg), crabCls(dAvg))}
        <td>${yoyAvgBase.toFixed(2)}</td>${crabTd(yoyAvgBase ? crabPpTxt(yoyAvgPct) : dash, crabCls(yoyAvgPct))}</tr>`;
    $('crabCmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>${cmpHead}</tr></thead><tbody>${isYear ? yearRows : monthRowsHtml}</tbody></table>`;
    const dropShare = dAll ? Math.abs(dNon) / Math.abs(dAll) * 100 : 0;
    const n1 = crabByOffice(curRows).get('北一處') || { all: 0, crab: 0, non: 0 };
    const tel = crabByOffice(curRows).get('電服部') || { all: 0, crab: 0, non: 0 };
    const telRaw = crabByOffice(curRows, false).get('電服部') || { all: 0, crab: 0, non: 0 };
    $('crabJudge').innerHTML = isYear ? `<h4>管理結論（${esc(focusNode.name)}）</h4>
      <p>${esc(`1至${viewM}月全部${fmt(cur.all)}件，轉銜${fmt(cur.crab)}件不列開發；開發件以非轉銜${fmt(cur.non)}件計，較去年同期${fmt(yoyDev)}件${ytdDiffNon >= 0 ? '增' : '減'}${fmt(Math.abs(ytdDiffNon))}件，同期比${yoyNonPct == null ? '—' : crabPpTxt(yoyNonPct)}。`)}</p>
      <p>去年沒有轉銜案件，屬今年特殊狀況。同期欄為去年1至${viewM}月全部新媒合；同期比只比較今年非轉銜與去年全部，不做含轉銜的年增比較。</p>
      <p>${esc(`電服轉銜案件預設改歸北一處，各月皆同（本期改歸${fmt(moved)}件），公司總量不變；目前北一處${fmt(n1.all)}件、電服${fmt(tel.all)}件。`)}</p>
      <p>${esc(`1至${viewM}月轉銜占${revPct(cur.crab, cur.all)}%。有業績營業處數${fmt(cur.offN)}處，去年同期${fmt(yoy.offN)}處；非轉銜營業處均件${cur.avg.toFixed(2)}，去年${yoyAvgBase.toFixed(2)}。`)}</p>`
    : `<h4>管理結論（${esc(focusNode.name)}）</h4>
      <p>${esc(`${viewM}月較${pm}月${dAll < 0 ? '減' : '增'}${fmt(Math.abs(dAll))}件中，非轉銜${dNon < 0 ? '少' : '多'}${fmt(Math.abs(dNon))}件，占變量${dropShare.toFixed(1)}%；轉銜不列開發，不宜將月減主要歸因轉銜增減。`)}</p>
      <p>${esc(`轉銜${dCrab < 0 ? '少' : '多'}${fmt(Math.abs(dCrab))}件，占比${pp >= 0 ? '升' : '降'}${crabPpTxt(Math.abs(pp))}；開發觀察以非轉銜為準。`)}</p>
      <p>${esc(yoyDev ? `去年${viewM}月無轉銜（${fmt(yoyDev)}件皆視為非轉銜）。同期比僅今年非轉銜${fmt(cur.non)}件對去年全部，${crabPpTxt(yoyNonPct)}。` : '去年同期基期尚缺，暫不列同期比。')}</p>
      <p>${esc(`電服轉銜案件預設改歸北一處，各月皆同${moved ? `（本期${fmt(moved)}件）` : ''}，公司總量不變；北一處${fmt(n1.all)}件、電服${fmt(tel.all)}件。`)}</p>
      <p>${esc(`有業績營業處數${fmt(cur.offN)}處，去年同期${fmt(yoy.offN)}處。非轉銜營業處均件${cur.avg.toFixed(2)}，去年（全部÷處數）${yoyAvgBase.toFixed(2)}。`)}</p>`;
    $('crabTrendNote').textContent = `深藍非轉銜、淺藍轉銜；點柱切換本月數字。柱內為件數，柱上為總件與轉銜占比。1至${filterM}月累計${fmt(finishYtd(sumPack(months.filter(x => x.i <= filterM)), filterM, months).all)}件。`;
    const maxBar = Math.max(...months.map(x => x.all), 1);
    $('crabMonthBars').innerHTML = `<div class="crab-vbars">${months.map(x => {
      const h = x.all ? Math.max(8, (x.all / maxBar) * 100) : 3;
      const crabH = x.all ? (x.crab / x.all) * 100 : 0;
      const nonH = x.all ? (x.non / x.all) * 100 : 0;
      const on = !isYear && x.i === viewM;
      return `<div class="crab-vcol${on ? ' on' : ''}" data-crab-m="${x.i}">
        <div class="crab-vnum">${x.all ? fmt(x.all) : '—'}</div>
        <div class="crab-vpct">${x.all ? revPct(x.crab, x.all) + '%' : ''}</div>
        <div class="crab-vtrack"><div class="crab-vbar" style="height:${h}%">
          <i class="non" style="flex:${Math.max(nonH, x.non ? 0.01 : 0.001)}">${x.non ? fmt(x.non) : ''}</i>
          <i class="crab" style="flex:${Math.max(crabH, x.crab ? 0.01 : 0)}">${x.crab ? fmt(x.crab) : ''}</i>
        </div></div>
        <div class="crab-vlbl">${x.i}月</div>
      </div>`;
    }).join('')}</div>`;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-crab-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      const d = node.c.non - node.c.lastNon;
      html.push(`<tr class="${on}" data-crab-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td class="v num-hit" data-crab-months="${node.id}">${fmt(node.c.all)}</td>
        <td class="v num-hit" data-crab-months="${node.id}">${fmt(node.c.crab)}</td>
        <td class="v num-hit" data-crab-months="${node.id}">${fmt(node.c.non)}</td>
        <td class="v num-hit" data-crab-months="${node.id}">${fmt(node.c.lastNon)}</td>
        <td class="${crabCls(d)}">${crabSigned(d)}</td>
        <td class="${crabCls(d)}">${isYear ? (node.c.lastNon ? crabPpTxt((node.c.non - node.c.lastNon) / node.c.lastNon * 100) : '—') : crabMomTxt(node.c.non, node.c.lastNon)}</td>
      </tr>`);
      if (monthOpen.has(node.id)) {
        html.push(`<tr class="crab-mdetail"><td colspan="7"><table class="crab-mini"><thead><tr>
          <th>月</th><th>全部</th><th>轉銜</th><th>非轉銜</th><th>轉銜占比</th>
        </tr></thead><tbody>${node.months.map(x => `<tr class="${x.i === viewM ? 'on' : ''}">
          <td>${x.i}月</td><td>${fmt(x.all)}</td><td>${fmt(x.crab)}</td><td>${fmt(x.non)}</td>
          <td>${x.all ? revPct(x.crab, x.all) + '%' : '—'}</td>
        </tr>`).join('')}</tbody></table></td></tr>`);
      }
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $('crabUnitNote').textContent = `僅列有轉銜的單位｜點數字展開月細｜電服轉銜預設改歸北一處｜${isYear ? `1–${viewM}月對去年1–${viewM}月（去年無轉銜）` : `上月為${pm}月非轉銜`}`;
    $('crabUnitTbl').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      <th>單位／擔當者</th><th>${isYear ? `1–${viewM}月全部` : `${viewM}月全部`}</th><th>${isYear ? `1–${viewM}月轉銜` : `${viewM}月轉銜`}</th>
      <th>${isYear ? `1–${viewM}月非轉銜` : `${viewM}月非轉銜`}</th><th>${isYear ? `去年1–${viewM}月` : `${pm}月非轉銜`}</th>
      <th>${isYear ? '累計差異' : '非轉銜增減'}</th><th>${isYear ? '同期比' : '非轉銜上月比'}</th>
    </tr></thead><tbody>${html.join('')}</tbody></table>`;

    const lastOff = crabByOffice(lastRows);
    const n1Last = lastOff.get('北一處') || { non: 0, all: 0 };
    const telLast = lastOff.get('電服部') || { non: 0 };
    const n5 = crabByOffice(curRows).get('北五處') || { all: 0, crab: 0, non: 0 };
    const n1d = n1.non - n1Last.non;
    const teld = tel.non - telLast.non;
    const scopeTop = focusNode.id === '全公司' || focusNode.id === '營業部' || focusNode.id === '__SEL__';
    $('crabUnitJudge').innerHTML = `<h4>解讀歸屬與非轉銜開發</h4>
      ${scopeTop ? (isYear ? `
      <p>${esc(`1至${viewM}月北一處全部${fmt(n1.all)}件（含轉銜${fmt(n1.crab)}件，不列開發）；非轉銜${fmt(n1.non)}件。電服轉銜預設改歸北一處，只改歸屬、不增加開發件。`)}</p>
      <p>${esc(`電服累計${fmt(tel.all)}件皆為非轉銜；開發觀察以此列。`)}</p>
      <p>${esc(`北五處非轉銜${fmt(n5.non)}件；轉銜${fmt(n5.crab)}件不列該處開發。`)}</p>` : `
      <p>${esc(`北一處：${viewM}月全部${fmt(n1.all)}件（含轉銜${fmt(n1.crab)}件，不列開發）；非轉銜${fmt(n1.non)}件，較${pm}月${fmt(n1Last.non)}件${n1d < 0 ? '減' : '增'}${fmt(Math.abs(n1d))}件。電服轉銜預設改歸北一處，各月皆同${moved ? `（本期移入${fmt(moved)}件）` : ''}，只改歸屬、不增加開發件。`)}</p>
      <p>${esc(`電服：改歸後${viewM}月${fmt(tel.all)}件皆為非轉銜；開發觀察以此列。原始含轉銜${fmt(telRaw.all)}件。`)}</p>
      <p>${esc(`北五處非轉銜${fmt(n5.non)}件；轉銜${fmt(n5.crab)}件不列該處開發。`)}</p>`) : `
      <p>${esc(`${focusNode.name}：${lab}全部${fmt(cur.all)}件（轉銜${fmt(cur.crab)}件不列開發）；非轉銜${fmt(cur.non)}件${isYear ? '' : `，較${pm}月${fmt(last.non)}件${dNon < 0 ? '減' : '增'}${fmt(Math.abs(dNon))}件`}。`)}</p>
      <p>電服轉銜案件預設改歸北一處，只改歸屬、不增加開發件。</p>`}`;
    const curOffMap = crabByOffice(curRows);
    const supportNon = ((lastOff.get('業務支援管理部') || { non: 0 }).non) - ((curOffMap.get('業務支援管理部') || { non: 0 }).non);
    const dNonS = cur.sNon - last.sNon;
    $('crabTrack').innerHTML = `<h4>管理追蹤重點</h4>
      ${isYear ? `
      <p>${esc(`1至${viewM}月開發件（非轉銜）${fmt(cur.non)}件，同期比${yoyNonPct == null ? '—' : crabPpTxt(yoyNonPct)}。轉銜${fmt(cur.crab)}件另列專案，不計開發達成。`)}</p>
      <p>累計分析不以單月增減解讀開發能力；結績後重跑。</p>` : `
      <p>${esc(`開發件（非轉銜）${dNon < 0 ? '減少' : '增加'}${fmt(Math.abs(dNon))}件。轉銜${fmt(cur.crab)}件另列專案，不計開發達成。`)}</p>
      <p>${esc(`營業處非轉銜${dNonS < 0 ? '減' : '增'}${fmt(Math.abs(dNonS))}件，電服非轉銜${teld < 0 ? '減' : '增'}${fmt(Math.abs(teld))}件，支援變動${fmt(Math.abs(supportNon))}件。`)}</p>
      <p>${esc(`${pm}月對${viewM}月為目前進度，結績後重跑；不因轉銜件數解讀開發能力。`)}</p>`}`;
    renderCrabStaff(focusNode.rows || [], focusNode.name || '全公司');
  }
  function renderCrabStaff(rows, scopeName) {
    const box = $('crabStaffBox');
    if (!box) return;
    bindStaffBox('crabStaffBox', 'crab');
    box.classList.toggle('hidden', !state.crabStaffOpen);
    if (!state.crabStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'crab') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = crabOfficeOf(r, true);
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => {
      const crab = p.rows.filter(isCrabFt).length;
      const non = p.rows.length - crab;
      return { ...p, crab, non, total: p.rows.length };
    }), state.crabStaffSort || 'total', state.crabStaffDir || 'desc');
    staffPeople.crab = people;
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 轉銜專案業務明細（轉銜不列開發）')}
      <p class="src-staff-k">非轉銜${fmt(people.reduce((s, p) => s + p.non, 0))}件、轉銜${fmt(people.reduce((s, p) => s + p.crab, 0))}件。點數字展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office" class="${staffSortMark('crab', 'office')}">業務營業處</th>
        <th data-sort="name" class="${staffSortMark('crab', 'name')}">業務</th>
        <th data-sort="non" class="${staffSortMark('crab', 'non')}">非轉銜</th>
        <th data-sort="crab" class="${staffSortMark('crab', 'crab')}">轉銜</th>
        <th data-sort="total" class="${staffSortMark('crab', 'total')}">總件數</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.non, 'non')}${numTd(p.crab, 'crab')}${numTd(p.total, 'total')}
        </tr>`).join('') || '<tr><td colspan="5">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('crab')}`;
  }

  function renderGrowAnalysis() {
    if (!$('growKpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.growGrain || 'month';
    const isYear = grain === 'year';
    const pick = state.growPick || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const prev = addMonths(new Date(y, viewM - 1, 1), -1);
    const py = prev.getFullYear(), pm = prev.getMonth() + 1;
    const typeLab = leaseTypeShort() || '新媒合';
    const officeLab = ddLabel('office');
    const rocY = y - 1911;
    const monthsAll = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return { m, rows: monthLeaseRows(y, m), yoyRows: monthLeaseRows(y - 1, m) };
    });
    const lastYearLast = monthLeaseRows(py, pm);
    const packRows = (rows, yoyRows, tgt) => {
      const n = rows.length;
      const yoyN = yoyRows.length;
      return { rows, n, yoyN, tgt, offN: salesOfficeCount(rows), yoyOff: salesOfficeCount(yoyRows) };
    };
    const keepOf = set => r => officeSetHasRow(set, r, r.so);
    const tgtOf = (set, yy, mm) => sumTargets(set || new Set(scopedOffices()), new Date(yy, mm - 1, 1), monthEnd(new Date(yy, mm - 1, 1)));
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const set = unitOfficeSet(node.id);
      const keep = keepOf(set);
      const mm = monthsAll.map(x => {
        const rows = x.rows.filter(keep);
        const yoyRows = x.yoyRows.filter(keep);
        return { m: x.m, rows, yoyRows, n: rows.length, yoyN: yoyRows.length, tgt: tgtOf(set, y, x.m) };
      });
      const lastRows = lastYearLast.filter(keep);
      const ytdRows = mm.filter(x => x.m <= viewM).flatMap(x => x.rows);
      const ytdYoyRows = mm.filter(x => x.m <= viewM).flatMap(x => x.yoyRows);
      const ytdN = ytdRows.length;
      const ytdTgt = mm.filter(x => x.m <= viewM).reduce((s, x) => s + x.tgt, 0);
      const ytdYoy = ytdYoyRows.length;
      const now = mm[viewM - 1];
      const lastN = lastRows.length;
      const lastTgt = tgtOf(set, py, pm);
      return {
        ...node, kids, months: mm, lastRows, ytdRows,
        c: {
          n: isYear ? ytdN : now.n,
          last: isYear ? ytdYoy : lastN,
          yoy: isYear ? ytdYoy : now.yoyN,
          tgt: isYear ? ytdTgt : now.tgt,
          lastTgt: isYear ? 0 : lastTgt,
          offN: salesOfficeCount(isYear ? ytdRows : now.rows),
          lastOff: isYear ? 0 : salesOfficeCount(lastRows),
          yoyOff: salesOfficeCount(isYear ? ytdYoyRows : now.yoyRows),
          rows: isYear ? ytdRows : now.rows
        }
      };
    };
    const keepLeaves = new Set(officeFilterKind() === 'offices' ? selectedSalesOfficeLeaves() : []);
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => {
      if (!SALES_OFFICE_SET.has(n.id)) return true;
      if (keepLeaves.has(n.id)) return true;
      return !!(n.c && n.c.tgt);
    }) || decorate(scopedUnitTree());
    const gSort = state.growTblSort || '';
    if (gSort) {
      sortUnitTree(root, n => {
        if (gSort === 'name') return n.name;
        if (gSort === 'tgt') return n.c.tgt;
        if (gSort === 'n') return n.c.n;
        if (gSort === 'd') return n.c.n - n.c.tgt;
        if (gSort === 'hit') return n.c.tgt ? n.c.n / n.c.tgt : 0;
        if (gSort === 'last') return n.c.last;
        if (gSort === 'lastP') return n.c.last ? (n.c.n - n.c.last) / n.c.last : 0;
        if (gSort === 'yoy') return n.c.yoy;
        if (gSort === 'yoyP') return n.c.yoy ? (n.c.n - n.c.yoy) / n.c.yoy : 0;
        return n.c.n;
      }, state.growTblDir || 'desc');
    }
    const open = new Set(state.growOpen || []);
    const monthOpen = new Set(state.growMonthOpen || []);
    if (!findUnitNode(root, state.growFocus || '')) state.growFocus = root.id;
    const focus = state.growFocus || root.id;
    const focusNode = findUnitNode(root, focus) || root;
    const months = focusNode.months.map(x => ({
      ...x,
      offN: salesOfficeCount(x.rows),
      yoyOff: salesOfficeCount(x.yoyRows)
    }));
    const sumThru = (list, thru, key) => list.filter(x => x.m <= thru).reduce((s, x) => s + x[key], 0);
    const fc = focusNode.c;
    const ytdYoyTgt = sumTargets(unitOfficeSet(focusNode.id) || new Set(scopedOffices()), new Date(y - 1, 0, 1), monthEnd(new Date(y - 1, viewM - 1, 1)));
    const cur = {
      n: fc.n, tgt: fc.tgt, offN: fc.offN, rows: fc.rows, yoyN: fc.yoy, yoyOff: fc.yoyOff
    };
    const last = isYear
      ? { n: 0, tgt: 0, offN: 0, rows: [] }
      : { n: fc.last, tgt: fc.lastTgt, offN: fc.lastOff, rows: focusNode.lastRows };
    const yoy = { n: fc.yoy, offN: fc.yoyOff };
    const ytdN = isYear ? cur.n : sumThru(months, viewM, 'n');
    const ytdTgt = isYear ? cur.tgt : sumThru(months, viewM, 'tgt');
    const ytdYoy = isYear ? yoy.n : sumThru(months, viewM, 'yoyN');
    const avg = cur.offN ? cur.n / cur.offN : 0;
    const lastAvg = last.offN ? last.n / last.offN : 0;
    const yoyAvg = yoy.offN ? yoy.n / yoy.offN : 0;
    const rate = cur.tgt ? cur.n / cur.tgt : 0;
    const lastRate = last.tgt ? last.n / last.tgt : 0;
    const yoyRate = 0;
    const momPct = last.n ? (cur.n - last.n) / last.n * 100 : null;
    const yoyPct = yoy.n ? (cur.n - yoy.n) / yoy.n * 100 : null;
    const ytdRate = ytdTgt ? ytdN / ytdTgt : 0;
    const ytdYoyRate = ytdYoyTgt ? ytdYoy / ytdYoyTgt : 0;
    if ($('growSeg')) $('growSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('growStaffBtn')) $('growStaffBtn').classList.toggle('on', !!state.growStaffOpen);
    $('growTitle').textContent = `${typeLab}業績達成與成長分析`;
    $('growMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ ${typeLab} ｜ 1–${viewM}月累計 ｜ 目前單位：${focusNode.name}｜目標＝預算（營業處目標）｜${grain === 'day' ? '趨勢為當月逐日' : grain === 'week' ? '趨勢為當月週別' : '點柱切換月份'}`;
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const lastLab = `${pm}月`;
    const momTxt = crabMomTxt(cur.n, last.n);
    const yoyTxt = yoyPct == null ? '—' : crabPpTxt(yoyPct);
    const signedHtml = (n, unit) => {
      const v = Math.round(Number(n) || 0);
      const cls = crabCls(v);
      const body = `${v > 0 ? '+' : ''}${fmt(v)}${unit || '件'}`;
      return cls ? `<span class="${cls}">${body}</span>` : body;
    };
    const pctHtml = p => {
      if (p == null || !isFinite(p)) return '—';
      const cls = crabCls(p);
      const t = crabPpTxt(p);
      return cls ? `<span class="${cls}">${t}</span>` : t;
    };
    const tgtGap = cur.n - Math.round(cur.tgt);
    const yoyGap = cur.n - yoy.n;
    $('growKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${lab}${esc(typeLab)}件數</div>
        <div class="v">${fmt(cur.n)}<span class="unit"> 件</span></div>
        <div class="s">${isYear
          ? `同期${fmt(yoy.n)}件（${signedHtml(yoyGap)}）`
          : `上月比 ${pctHtml(momPct)}（${lastLab}${fmt(last.n)}件）`}</div>
      </div>
      <div class="card kpi">
        <div class="k">${lab}目標達成率${cur.tgt
          ? `<span class="fcst-hit ${cur.n >= cur.tgt ? 'ok' : 'no'}">${cur.n >= cur.tgt ? '已達標' : '未達標'}</span>`
          : ''}</div>
        <div class="v">${(rate * 100).toFixed(1)}%</div>
        <div class="s">目標${fmt(Math.round(cur.tgt))}件（${signedHtml(tgtGap)}）</div>
      </div>
      <div class="card kpi ${yoyPct < 0 ? 'down' : (yoyPct > 0 ? 'up' : '')}">
        <div class="k">同期成長</div>
        <div class="v">${yoyTxt}</div>
        <div class="s">同期${fmt(yoy.n)}件（${signedHtml(yoyGap)}）</div>
      </div>
      <div class="card kpi">
        <div class="k">1–${viewM}月累計達成率</div>
        <div class="v">${(ytdRate * 100).toFixed(1)}%</div>
        <div class="s">累計${fmt(ytdN)}件｜目標${fmt(Math.round(ytdTgt))}件</div>
      </div>`;
    const dOff = cur.offN - last.offN;
    const dN = cur.n - last.n;
    const dAvg = avg - lastAvg;
    const dTgt = cur.tgt - last.tgt;
    const dRate = (rate - lastRate) * 100;
    const yoyOffPct = yoy.offN ? (cur.offN - yoy.offN) / yoy.offN * 100 : null;
    const yoyNPct = yoy.n ? (cur.n - yoy.n) / yoy.n * 100 : null;
    const yoyAvgPct = yoyAvg ? (avg - yoyAvg) / yoyAvg * 100 : null;
    const yoyTgtPct = null;
    const yoyRatePp = null;
    const dash = '—';
    const markDiff = (txt, n) => crabTd(txt, `${crabCls(n)} ${crabTint(n)}`.trim());
    const rateCell = v => `${(v * 100).toFixed(1)}%`;
    const hitTd = (act, tgt) => tgt
      ? crabTd(rateCell(act / tgt), crabCls(act / tgt - 1))
      : `<td>${dash}</td>`;
    const focusOffSet = unitOfficeSet(focusNode.id);
    const salesInFocus = SALES_OFFICES.filter(o => !focusOffSet || focusOffSet.has(o));
    const hasTgt = o => isYear
      ? Array.from({ length: viewM }, (_, i) => officeMonthTarget(o, y, i + 1)).some(v => v > 0)
      : officeMonthTarget(o, y, viewM) > 0;
    const tgtOffN = salesInFocus.filter(hasTgt).length;
    const tgtRound = Math.round(cur.tgt);
    const dTgtN = cur.n - tgtRound;
    const dOffTgt = cur.offN - tgtOffN;
    const tgtAvg = tgtOffN ? cur.tgt / tgtOffN : 0;
    const dTgtAvg = avg - tgtAvg;
    const cmpHead = isYear
      ? `<th>比較項目</th><th>目標</th><th>實績</th><th>差異</th><th>達成率</th><th>同期</th><th>同期比</th>`
      : `<th>比較項目</th><th>目標</th><th>實績</th><th>差異</th><th>達成率</th><th>上月</th><th>上月比</th><th>同期</th><th>同期比</th>`;
    const yearRows = `
      <tr><td>有業績營業處數</td><td>${fmt(tgtOffN)}</td><td>${fmt(cur.offN)}</td>
        ${crabTd(crabSigned(dOffTgt) + '處', crabCls(dOffTgt))}
        ${hitTd(cur.offN, tgtOffN)}
        <td>${fmt(yoy.offN)}</td>${crabTd(yoy.offN ? crabPpTxt(yoyOffPct) : dash, crabCls(yoyOffPct))}</tr>
      <tr class="mark"><td>${esc(typeLab)}件數</td><td>${fmt(tgtRound)}</td><td>${fmt(cur.n)}</td>
        ${markDiff(crabSigned(dTgtN), dTgtN)}
        ${hitTd(cur.n, cur.tgt)}
        <td>${fmt(yoy.n)}</td>${markDiff(yoy.n ? crabPpTxt(yoyNPct) : dash, yoyNPct)}</tr>
      <tr><td>處均件數</td><td>${tgtAvg.toFixed(2)}</td><td>${avg.toFixed(2)}</td>
        ${crabTd(`${dTgtAvg >= 0 ? '+' : ''}${dTgtAvg.toFixed(2)}`, crabCls(dTgtAvg))}
        ${hitTd(avg, tgtAvg)}
        <td>${yoyAvg.toFixed(2)}</td>${crabTd(yoyAvg ? crabPpTxt(yoyAvgPct) : dash, crabCls(yoyAvgPct))}</tr>`;
    const monthRowsHtml = `
      <tr><td>有業績營業處數</td><td>${fmt(tgtOffN)}</td><td>${fmt(cur.offN)}</td>
        ${crabTd(crabSigned(dOffTgt) + '處', crabCls(dOffTgt))}
        ${hitTd(cur.offN, tgtOffN)}
        <td>${fmt(last.offN)}</td>
        ${crabTd(crabMomTxt(cur.offN, last.offN), crabCls(dOff))}
        <td>${fmt(yoy.offN)}</td>${crabTd(yoy.offN ? crabPpTxt(yoyOffPct) : dash, crabCls(yoyOffPct))}</tr>
      <tr class="mark"><td>${esc(typeLab)}件數</td><td>${fmt(tgtRound)}</td><td>${fmt(cur.n)}</td>
        ${markDiff(crabSigned(dTgtN), dTgtN)}
        ${hitTd(cur.n, cur.tgt)}
        <td>${fmt(last.n)}</td>
        ${markDiff(crabMomTxt(cur.n, last.n), dN)}
        <td>${fmt(yoy.n)}</td>${markDiff(yoy.n ? crabPpTxt(yoyNPct) : dash, yoyNPct)}</tr>
      <tr><td>處均件數</td><td>${tgtAvg.toFixed(2)}</td><td>${avg.toFixed(2)}</td>
        ${crabTd(`${dTgtAvg >= 0 ? '+' : ''}${dTgtAvg.toFixed(2)}`, crabCls(dTgtAvg))}
        ${hitTd(avg, tgtAvg)}
        <td>${lastAvg.toFixed(2)}</td>
        ${crabTd(crabMomTxt(avg, lastAvg), crabCls(dAvg))}
        <td>${yoyAvg.toFixed(2)}</td>${crabTd(yoyAvg ? crabPpTxt(yoyAvgPct) : dash, crabCls(yoyAvgPct))}</tr>`;
    $('growCmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>${cmpHead}</tr></thead><tbody>${isYear ? yearRows : monthRowsHtml}</tbody></table>`;
    const gapAbs = Math.abs(Math.round(cur.tgt - cur.n));
    const offNow = salesOfficeSet(cur.rows);
    const offMom = salesOfficeSet(last.rows || []);
    const yoyRowsNow = isYear
      ? (focusNode.months || []).filter(x => x.m <= viewM).flatMap(x => x.yoyRows || [])
      : (((focusNode.months || [])[viewM - 1] || {}).yoyRows || []);
    const offYoySet = salesOfficeSet(yoyRowsNow);
    const offPair = fromSet => {
      const added = [...offNow].filter(o => !fromSet.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      const dropped = [...fromSet].filter(o => !offNow.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      return { added, dropped };
    };
    const momOff = offPair(offMom);
    const yoyOff = offPair(offYoySet);
    const offMomBit = isYear ? '' : (() => {
      const bits = [];
      if (momOff.dropped.length) bits.push(`減少${momOff.dropped.join('、')}`);
      if (momOff.added.length) bits.push(`新增${momOff.added.join('、')}`);
      return bits.length ? `較${pm}月${bits.join('，')}` : '';
    })();
    const offYoyBit = (() => {
      const lab = isYear ? '去年同期' : '去年同月';
      const bits = [];
      if (yoyOff.dropped.length) bits.push(`減少${yoyOff.dropped.length}處(${yoyOff.dropped.join('、')})`);
      if (yoyOff.added.length) bits.push(`增加${yoyOff.added.length}處(${yoyOff.added.join('、')})`);
      return bits.length ? `較${lab}${bits.join('，')}` : '';
    })();
    const offBody = [`有業績營業處數${fmt(cur.offN)}處`, offMomBit, offYoyBit].filter(Boolean).join('，') + '。';
    const peak = [...(focusNode.months || []).filter(x => x.m <= viewM)].sort((a, b) => b.n - a.n)[0];
    const avgTxt = v => Number(v || 0).toFixed(2);
    const pieceChg = (now, prev) => {
      const d = Math.round(Number(now) - Number(prev));
      if (!d) return '持平';
      return `${d > 0 ? '+' : '-'}${fmt(Math.abs(d))}件`;
    };
    const avgChg = (now, prev) => {
      const d = Number(now) - Number(prev);
      if (!isFinite(d) || Math.abs(d) < 0.005) return '持平';
      return `${d > 0 ? '+' : '-'}${Math.abs(d).toFixed(2)}件`;
    };
    const pctParen = (now, prev) => {
      if (!prev) return '';
      return `(${crabPpTxt((now - prev) / prev * 100)})`;
    };
    const yoyLab = isYear ? '去年同期' : '去年同月';
    const momBody = `${viewM}月${fmt(cur.n)}件，較${pm}月${pieceChg(cur.n, last.n)}${pctParen(cur.n, last.n)}，單位均件${avgTxt(avg)}件，較${pm}月${avgChg(avg, lastAvg)}。`;
    const yoyBody = yoy.n
      ? `較${yoyLab}${pieceChg(cur.n, yoy.n)}${pctParen(cur.n, yoy.n)}，單位均件較去年${pieceChg(avg, yoyAvg)}(同期${avgTxt(yoyAvg)}件)。`
      : '去年同期基期尚缺，暫不列同期比。';
    const countSo = rows => {
      const m = new Map();
      (rows || []).forEach(r => {
        if (!SALES_OFFICES.includes(r.so)) return;
        m.set(r.so, (m.get(r.so) || 0) + 1);
      });
      return m;
    };
    const nowByOff = countSo(cur.rows);
    const hitList = salesInFocus.map(o => {
      const n = nowByOff.get(o) || 0;
      const tgt = isYear
        ? sumTargets(new Set([o]), new Date(y, 0, 1), monthEnd(new Date(y, viewM - 1, 1)))
        : officeMonthTarget(o, y, viewM);
      return { o, n, tgt, rate: tgt ? n / tgt : 0 };
    }).filter(x => x.tgt > 0 && x.n >= x.tgt).sort((a, b) => (b.rate - a.rate) || (b.n - a.n) || a.o.localeCompare(b.o, 'zh-Hant'));
    const tgtGapTxt = !cur.tgt
      ? '預算資料尚缺'
      : (rate < 1 ? `低於目標 ${fmt(gapAbs)} 件` : (rate > 1 ? `高於目標 ${fmt(gapAbs)} 件` : '已達目標'));
    const expandTxt = tgtOffN && tgtOffN !== cur.offN
      ? `拓展營業處有業績${fmt(cur.offN)}處，較目標${fmt(tgtOffN)}處${cur.offN < tgtOffN ? '少' : '多'}${fmt(Math.abs(cur.offN - tgtOffN))}處。`
      : '';
    const tgtBody = [`${lab}達成率${(rate * 100).toFixed(1)}%，${tgtGapTxt}。`, expandTxt].filter(Boolean).join('');
    const hitBody = hitList.length
      ? `業績達標${hitList.map(x => `${x.o}${fmt(x.n)}件（${(x.rate * 100).toFixed(1)}%）`).join('、')}。`
      : '本期無營業處達標。';
    const ytdYoyPct = ytdYoy ? (ytdN - ytdYoy) / ytdYoy * 100 : null;
    const ytdBody = `1–${viewM}月累計${fmt(ytdN)}件，累計達成率${(ytdRate * 100).toFixed(1)}%${peak ? `，單月最高${peak.m}月${fmt(peak.n)}件` : ''}。${ytdYoyPct == null ? '' : `累計同期比${crabPpTxt(ytdYoyPct)}。`}`;
    $('growJudge').innerHTML = `<h4>管理結論（${esc(focusNode.name)}）</h4>
      ${isYear ? '' : judgeP('上月比', momBody)}
      ${judgeP('同期比', yoyBody)}
      ${judgeP('目標比', tgtBody)}
      ${judgeP('達成率', hitBody)}
      ${judgeP('單位差異', offBody)}
      ${judgeP('累計', ytdBody)}`;
    const fineGrain = grain === 'day' || grain === 'week';
    let labels = months.map(x => `${x.m}月`);
    let actual = months.map(x => {
      if (x.m > filterM) return null;
      return isYear ? sumThru(months, x.m, 'n') : x.n;
    });
    let yoyLine = months.map(x => isYear ? sumThru(months, x.m, 'yoyN') : x.yoyN);
    let tgtLine = months.map(x => isYear ? sumThru(months, x.m, 'tgt') : x.tgt);
    if (fineGrain) {
      const dim = new Date(y, viewM, 0).getDate();
      const ms = new Date(y, viewM - 1, 1);
      const me = monthEnd(new Date(y, viewM - 1, 1));
      const buckets = [];
      if (grain === 'day') {
        for (let d = 1; d <= dim; d++) {
          const dt = new Date(y, viewM - 1, d);
          buckets.push({ label: `${viewM}/${d}`, s: dt, e: dt, days: 1 });
        }
      } else {
        let curD = new Date(ms);
        const wd = curD.getDay();
        curD = new Date(curD.getFullYear(), curD.getMonth(), curD.getDate() - wd);
        let n = 1;
        while (curD <= me) {
          const wEnd = new Date(curD.getFullYear(), curD.getMonth(), curD.getDate() + 6);
          const s = curD < ms ? new Date(ms) : new Date(curD);
          const e = wEnd > me ? new Date(me) : wEnd;
          if (s <= e) buckets.push({
            label: 'W' + n,
            s, e,
            days: Math.round((e - s) / 86400000) + 1
          });
          curD = new Date(curD.getFullYear(), curD.getMonth(), curD.getDate() + 7);
          n += 1;
        }
      }
      const monthRows = ((focusNode.months || [])[viewM - 1] || {});
      const actRows = monthRows.rows || [];
      const yoyRows = monthRows.yoyRows || [];
      const monthTgt = monthRows.tgt || 0;
      labels = buckets.map(b => b.label);
      actual = buckets.map(b => actRows.filter(r => startIn(r, b.s, b.e)).length);
      yoyLine = buckets.map(b => {
        const s = new Date(b.s.getFullYear() - 1, b.s.getMonth(), b.s.getDate());
        const e = new Date(b.e.getFullYear() - 1, b.e.getMonth(), b.e.getDate());
        return yoyRows.filter(r => startIn(r, s, e)).length;
      });
      tgtLine = buckets.map(b => Math.round(monthTgt * b.days / dim));
    }
    $('growChartTitle').textContent = grain === 'day'
      ? `${viewM}月逐日業績趨勢`
      : grain === 'week'
        ? `${viewM}月週別業績趨勢`
        : (isYear ? `1–${viewM}月累計趨勢` : '1–12月業績趨勢');
    $('growChartNote').textContent = fineGrain
      ? `深藍柱為實績、綠線為去年同期、灰線為預算（依當月營業處目標按天數比例）。`
      : `深藍柱為實績、綠線為去年同期、灰線為預算（Dashboard 營業處目標）；${filterM < 12 ? `${filterM + 1}–12月尚未結算` : '全年已列入'}。點柱切換月份。`;
    const bandPlugin = {
      id: 'growBand',
      beforeDraw(chart) {
        if (isYear || fineGrain) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        const w = bw + 10;
        ctx.save();
        ctx.fillStyle = '#e8eef6';
        ctx.fillRect(pt.x - w / 2, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'growLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            if (di === 0 && !fineGrain && i + 1 > filterM) {
              ctx.fillStyle = '#94a3b8';
              ctx.fillText('未結算', pt.x, chartArea.bottom - 6);
              ctx.restore();
              return;
            }
            if (v == null || !pt) { ctx.restore(); return; }
            if (di === 0) {
              ctx.fillStyle = '#fff';
              const base = pt.base != null ? pt.base : chartArea.bottom;
              const h = Math.abs(base - pt.y);
              if (h > 16) {
                ctx.textBaseline = 'middle';
                ctx.fillText(fmt(Math.round(v)), pt.x, (pt.y + base) / 2);
              } else {
                ctx.fillStyle = '#1e4a7a';
                ctx.textBaseline = 'bottom';
                ctx.fillText(fmt(Math.round(v)), pt.x, pt.y - 4);
              }
            } else {
              ctx.fillStyle = ds.borderColor || '#64748b';
              const lift = di === 2 ? -14 : -4;
              ctx.fillText(fmt(Math.round(v)), pt.x, pt.y + lift);
            }
            ctx.restore();
          });
        });
      }
    };
    const hide = state.growHide || {};
    upsert('growChart', 'bar', labels, [
      {
        type: 'bar', label: '實績', data: actual, hidden: !!hide['實績'],
        backgroundColor: '#1e4a7a', borderRadius: 3, order: 3,
        barPercentage: fineGrain ? 0.72 : 0.55, categoryPercentage: 0.78, maxBarThickness: fineGrain ? 18 : 26
      },
      {
        type: 'line', label: '同期', data: yoyLine, hidden: !!hide['同期'],
        borderColor: '#22c55e',
        backgroundColor: '#fff', tension: 0.25, pointRadius: 3, pointHoverRadius: 4,
        fill: false, spanGaps: true, borderWidth: 2, order: 1,
        pointBackgroundColor: '#86efac', pointBorderColor: '#22c55e', pointBorderWidth: 2
      },
      {
        type: 'line', label: '目標', data: tgtLine, hidden: !!hide['目標'],
        borderColor: '#94a3b8',
        backgroundColor: '#fff', tension: 0.25, pointRadius: 3, pointHoverRadius: 4,
        fill: false, spanGaps: true, borderWidth: 2, order: 0,
        pointBackgroundColor: '#cbd5e1', pointBorderColor: '#94a3b8', pointBorderWidth: 2
      }
    ], {
      plugins: {
        legend: { display: false }
      },
      layout: { padding: { top: 2, right: 4 } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (fineGrain || !els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state.growPick = i;
        state.growGrain = 'month';
        renderGrowAnalysis();
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: fineGrain ? 10 : 11 }, color: '#64748b', maxRotation: 0, autoSkip: true } },
        y: { beginAtZero: true, grid: { color: '#eef2f7' }, ticks: { font: { size: 10 }, color: '#94a3b8' } }
      }
    }, [bandPlugin, labelPlugin]);
    if ($('growLegend')) {
      $('growLegend').querySelectorAll('[data-grow-ds]').forEach(b => {
        b.classList.toggle('off', !!hide[b.dataset.growDs]);
      });
    }
    const unitHead = isYear
      ? `${tblTh('grow', 'name', '單位／擔當者')}${tblTh('grow', 'tgt', '目標')}${tblTh('grow', 'n', '實績')}${tblTh('grow', 'd', '差異')}${tblTh('grow', 'hit', '達成率')}${tblTh('grow', 'yoy', '同期')}${tblTh('grow', 'yoyP', '同期比')}`
      : `${tblTh('grow', 'name', '單位／擔當者')}${tblTh('grow', 'tgt', '目標')}${tblTh('grow', 'n', '實績')}${tblTh('grow', 'd', '差異')}${tblTh('grow', 'hit', '達成率')}${tblTh('grow', 'last', '上月')}${tblTh('grow', 'lastP', '上月比')}${tblTh('grow', 'yoy', '同期')}${tblTh('grow', 'yoyP', '同期比')}`;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-grow-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      const nTgt = Math.round(node.c.tgt || 0);
      const dTgt = node.c.n - nTgt;
      const hit = node.c.tgt ? node.c.n / node.c.tgt : null;
      const momD = node.c.n - node.c.last;
      const yoyP = node.c.yoy ? (node.c.n - node.c.yoy) / node.c.yoy * 100 : null;
      const tgtTd = `<td class="v">${fmt(nTgt)}</td>`;
      const actTd = `<td class="v num-hit" data-grow-months="${node.id}">${fmt(node.c.n)}</td>`;
      const hitTdU = hit == null ? `<td>${dash}</td>` : crabTd(rateCell(hit), crabCls(hit - 1));
      if (isYear) {
        html.push(`<tr class="${on}" data-grow-focus="${node.id}">
          ${unitCellHtml(node, depth, tog)}
          ${tgtTd}${actTd}
          ${crabTd(crabSigned(dTgt), crabCls(dTgt))}
          ${hitTdU}
          <td class="v num-hit" data-grow-months="${node.id}">${fmt(node.c.yoy)}</td>
          ${crabTd(yoyP == null ? dash : crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      } else {
        html.push(`<tr class="${on}" data-grow-focus="${node.id}">
          ${unitCellHtml(node, depth, tog)}
          ${tgtTd}${actTd}
          ${crabTd(crabSigned(dTgt), crabCls(dTgt))}
          ${hitTdU}
          <td class="v num-hit" data-grow-months="${node.id}">${fmt(node.c.last)}</td>
          ${crabTd(crabMomTxt(node.c.n, node.c.last), crabCls(momD))}
          <td class="v num-hit" data-grow-months="${node.id}">${fmt(node.c.yoy)}</td>
          ${crabTd(yoyP == null ? dash : crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      }
      if (monthOpen.has(node.id)) {
        html.push(`<tr class="crab-mdetail"><td colspan="${isYear ? 7 : 9}"><table class="crab-mini"><thead><tr>
          <th>月</th><th>目標</th><th>實績</th><th>達成率</th><th>去年同月</th><th>同期比</th>
        </tr></thead><tbody>${node.months.map(x => {
          const yp = x.yoyN ? (x.n - x.yoyN) / x.yoyN * 100 : null;
          const hr = x.tgt ? x.n / x.tgt : null;
          return `<tr class="${x.m === viewM ? 'on' : ''}">
            <td>${x.m}月</td><td>${fmt(Math.round(x.tgt || 0))}</td><td>${fmt(x.n)}</td>
            <td class="${hr == null ? '' : crabCls(hr - 1)}">${hr == null ? dash : rateCell(hr)}</td>
            <td>${fmt(x.yoyN)}</td>
            <td class="${crabCls(yp)}">${yp == null ? dash : crabPpTxt(yp)}</td>
          </tr>`;
        }).join('')}</tbody></table></td></tr>`);
      }
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if ($('growUnitNote')) {
      $('growUnitNote').textContent = isYear
        ? `點單位查閱｜點數字展開月細｜目標＝預算｜1–${viewM}月對去年1–${viewM}月`
        : `點單位查閱｜點數字展開月細｜目標＝預算｜上月為${pm}月`;
    }
    if ($('growUnitTbl')) {
      $('growUnitTbl').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>${unitHead}</tr></thead><tbody>${html.join('')}</tbody></table>`;
    }
    renderOffCountRank3($('growOffRank'), cur.rows || []);
    renderGrowStaff(cur.rows || [], focusNode.name || officeLab);
  }
  function renderGrowStaff(rows, scopeName) {
    const box = $('growStaffBox');
    if (!box) return;
    bindStaffBox('growStaffBox', 'grow');
    box.classList.toggle('hidden', !state.growStaffOpen);
    if (!state.growStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'grow') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => ({ ...p, total: p.rows.length })), state.growStaffSort || 'total', state.growStaffDir || 'desc');
    staffPeople.grow = people;
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 業績達成業務明細')}
      <p class="src-staff-k">共 ${fmt(people.reduce((s, p) => s + p.total, 0))} 件。點數字展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office" class="${staffSortMark('grow', 'office')}">業務營業處</th>
        <th data-sort="name" class="${staffSortMark('grow', 'name')}">業務</th>
        <th data-sort="total" class="${staffSortMark('grow', 'total')}">件數</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.total, 'total')}
        </tr>`).join('') || '<tr><td colspan="3">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('grow')}`;
  }

  function cityGrowSelRoot() {
    const cityFiltered = (state.cities || []).length && (state.cities || []).length !== CITIES.length;
    const officeSel = officeFilterKind() === 'offices' && selectedSalesOfficeLeaves().length;
    return cityFiltered || officeSel;
  }
  function cityGrowTree() {
    const allow = new Set((state.cities || []).map(normCity));
    const allCities = !allow.size || allow.size === CITIES.length;
    const cityNode = city => ({
      id: 'cgC:' + city, name: city, kind: 'city', cities: [city], kids: []
    });
    const ns = CITIES_NS.filter(c => CITIES.includes(c));
    if (cityGrowSelRoot()) {
      const cities = ns.filter(c => allCities || allow.has(c));
      return {
        id: '__SEL__', name: '管轄縣市加總', kind: 'all', cities: null,
        kids: (cities.length ? cities : ns).map(cityNode)
      };
    }
    return {
      id: '全公司', name: '全公司', kind: 'all', cities: null,
      kids: CITY_REGIONS.map(reg => {
        const cities = reg.cities.filter(c => allCities || allow.has(c));
        return {
          id: reg.id, name: reg.id, kind: 'region', cities,
          kids: cities.map(cityNode)
        };
      }).filter(r => r.kids.length)
    };
  }
  function cityGrowKeep(node, r) {
    const c = cityOfLease(r);
    if (node.kind === 'all') return true;
    if (node.kind === 'region' || node.kind === 'city') return (node.cities || []).includes(c);
    if (node.kind === 'office') return c === node.city && r.so === node.so;
    return true;
  }
  function cityGrowTgtSet(node) {
    if (node.kind === 'office' && node.so) return new Set([node.so]);
    if (node.kind === 'region' && REGIONS[node.id]) {
      const sel = selectedOffices();
      const set = new Set(REGIONS[node.id]);
      return sel ? new Set([...set].filter(o => sel.has(o))) : set;
    }
    if (node.kind === 'all') return unitOfficeSet(node.id) || new Set(scopedOffices());
    return new Set();
  }
  function renderCityGrowAnalysis() {
    if (!$('cgKpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.cityGrowGrain || 'month';
    const isYear = grain === 'year';
    const pick = state.cityGrowPick || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const prev = addMonths(new Date(y, viewM - 1, 1), -1);
    const py = prev.getFullYear(), pm = prev.getMonth() + 1;
    const typeLab = leaseTypeShort() || '新媒合';
    const officeLab = ddLabel('office');
    const rocY = y - 1911;
    const monthsAll = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return { m, rows: monthLeaseRows(y, m), yoyRows: monthLeaseRows(y - 1, m) };
    });
    const lastYearLast = monthLeaseRows(py, pm);
    const tgtOf = (node, yy, mm) => {
      const set = cityGrowTgtSet(node);
      if (!set || !set.size) return 0;
      return sumTargets(set, new Date(yy, mm - 1, 1), monthEnd(new Date(yy, mm - 1, 1)));
    };
    const decorate = (node) => {
      const keep = r => cityGrowKeep(node, r);
      const mm = monthsAll.map(x => {
        const rows = x.rows.filter(keep);
        const yoyRows = x.yoyRows.filter(keep);
        return { m: x.m, rows, yoyRows, n: rows.length, yoyN: yoyRows.length, tgt: tgtOf(node, y, x.m) };
      });
      const lastRows = lastYearLast.filter(keep);
      const ytdRows = mm.filter(x => x.m <= viewM).flatMap(x => x.rows);
      const ytdYoyRows = mm.filter(x => x.m <= viewM).flatMap(x => x.yoyRows);
      const ytdN = ytdRows.length;
      const ytdTgt = mm.filter(x => x.m <= viewM).reduce((s, x) => s + x.tgt, 0);
      const ytdYoy = ytdYoyRows.length;
      const nowM = mm[viewM - 1];
      const lastN = lastRows.length;
      const lastTgt = tgtOf(node, py, pm);
      let kids;
      if (node.kind === 'city') {
        const sos = [...new Set(mm.flatMap(x => x.rows).map(r => r.so).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b, 'zh-Hant'));
        kids = sos.map(so => decorate({
          id: 'cgO:' + node.name + ':' + so,
          name: so, kind: 'office', city: node.name, so, kids: []
        }));
      } else {
        kids = (node.kids || []).map(decorate);
      }
      return {
        ...node, kids, months: mm, lastRows, ytdRows,
        c: {
          n: isYear ? ytdN : nowM.n,
          last: isYear ? ytdYoy : lastN,
          yoy: isYear ? ytdYoy : nowM.yoyN,
          tgt: isYear ? ytdTgt : nowM.tgt,
          lastTgt: isYear ? 0 : lastTgt,
          offN: salesOfficeCount(isYear ? ytdRows : nowM.rows),
          lastOff: isYear ? 0 : salesOfficeCount(lastRows),
          yoyOff: salesOfficeCount(isYear ? ytdYoyRows : nowM.yoyRows),
          cityN: cityCount(isYear ? ytdRows : nowM.rows),
          lastCity: isYear ? 0 : cityCount(lastRows),
          yoyCity: cityCount(isYear ? ytdYoyRows : nowM.yoyRows),
          rows: isYear ? ytdRows : nowM.rows
        }
      };
    };
    const prune = node => {
      const kids = (node.kids || []).map(prune).filter(Boolean);
      const n = node.c || {};
      if (node.kind === 'office') {
        const any = (node.months || []).some(x => x.n || x.yoyN) || n.last;
        if (!any) return null;
      }
      if (node.kind === 'city' && !kids.length && !(n.n || n.last || n.yoy)) return null;
      if (node.kind === 'region' && !kids.length) return null;
      return { ...node, kids };
    };
    const root = prune(decorate(cityGrowTree())) || decorate(cityGrowTree());
    const gSort = state.cityGrowTblSort || '';
    if (gSort) {
      sortUnitTree(root, n => {
        if (gSort === 'name') return n.name;
        if (gSort === 'n') return n.c.n;
        if (gSort === 'last') return n.c.last;
        if (gSort === 'd') return n.c.n - n.c.last;
        if (gSort === 'lastP') return n.c.last ? (n.c.n - n.c.last) / n.c.last : 0;
        if (gSort === 'yoy') return n.c.yoy;
        if (gSort === 'yoyP') return n.c.yoy ? (n.c.n - n.c.yoy) / n.c.yoy : 0;
        return n.c.n;
      }, state.cityGrowTblDir || 'desc');
    }
    const open = new Set(state.cityGrowOpen || ['全公司']);
    if (root.id === '__SEL__') {
      open.add('__SEL__');
      if ((root.kids || []).length === 1) open.add(root.kids[0].id);
    }
    const monthOpen = new Set(state.cityGrowMonthOpen || []);
    if (!findUnitNode(root, state.cityGrowFocus || '')) state.cityGrowFocus = root.id;
    const focus = state.cityGrowFocus || root.id;
    const focusNode = findUnitNode(root, focus) || root;
    const months = focusNode.months.map(x => ({
      ...x,
      offN: salesOfficeCount(x.rows),
      yoyOff: salesOfficeCount(x.yoyRows),
      cityN: cityCount(x.rows),
      yoyCity: cityCount(x.yoyRows)
    }));
    const sumThru = (list, thru, key) => list.filter(x => x.m <= thru).reduce((s, x) => s + x[key], 0);
    const fc = focusNode.c;
    const ytdYoyTgt = (() => {
      const set = cityGrowTgtSet(focusNode);
      if (!set || !set.size) return 0;
      return sumTargets(set, new Date(y - 1, 0, 1), monthEnd(new Date(y - 1, viewM - 1, 1)));
    })();
    const cur = { n: fc.n, tgt: fc.tgt, offN: fc.offN, cityN: fc.cityN, rows: fc.rows, yoyN: fc.yoy, yoyOff: fc.yoyOff, yoyCity: fc.yoyCity };
    const last = isYear
      ? { n: 0, tgt: 0, offN: 0, cityN: 0, rows: [] }
      : { n: fc.last, tgt: fc.lastTgt, offN: fc.lastOff, cityN: fc.lastCity, rows: focusNode.lastRows };
    const yoy = { n: fc.yoy, offN: fc.yoyOff, cityN: fc.yoyCity };
    const ytdN = isYear ? cur.n : sumThru(months, viewM, 'n');
    const ytdTgt = isYear ? cur.tgt : sumThru(months, viewM, 'tgt');
    const ytdYoy = isYear ? yoy.n : sumThru(months, viewM, 'yoyN');
    const avg = cur.cityN ? cur.n / cur.cityN : 0;
    const lastAvg = last.cityN ? last.n / last.cityN : 0;
    const yoyAvg = yoy.cityN ? yoy.n / yoy.cityN : 0;
    const rate = cur.tgt ? cur.n / cur.tgt : 0;
    const lastRate = last.tgt ? last.n / last.tgt : 0;
    const momPct = last.n ? (cur.n - last.n) / last.n * 100 : null;
    const yoyPct = yoy.n ? (cur.n - yoy.n) / yoy.n * 100 : null;
    const ytdRate = ytdTgt ? ytdN / ytdTgt : 0;
    const ytdYoyRate = ytdYoyTgt ? ytdYoy / ytdYoyTgt : 0;
    if ($('cgSeg')) $('cgSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('cgStaffBtn')) $('cgStaffBtn').classList.toggle('on', !!state.cgStaffOpen);
    $('cgTitle').textContent = '縣市業績概況與成長分析';
    $('cgMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ ${typeLab} ｜ 1–${viewM}月累計 ｜ 目前單位：${focusNode.name}｜${grain === 'day' ? '趨勢為當月逐日' : grain === 'week' ? '起租日歸月、送審日歸週' : '點柱切換月份'}｜縣市依租賃地址前三字`;
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const lastLab = `${pm}月`;
    const yoyTxt = yoyPct == null ? '—' : crabPpTxt(yoyPct);
    const signedHtml = (n, unit) => {
      const v = Math.round(Number(n) || 0);
      const cls = crabCls(v);
      const body = `${v > 0 ? '+' : ''}${fmt(v)}${unit || '件'}`;
      return cls ? `<span class="${cls}">${body}</span>` : body;
    };
    const pctHtml = p => {
      if (p == null || !isFinite(p)) return '—';
      const cls = crabCls(p);
      const t = crabPpTxt(p);
      return cls ? `<span class="${cls}">${t}</span>` : t;
    };
    const yoyGap = cur.n - yoy.n;
    const ytdGap = ytdN - ytdYoy;
    $('cgKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${lab}${esc(typeLab)}件數</div>
        <div class="v">${fmt(cur.n)}<span class="unit"> 件</span></div>
        <div class="s">${isYear
          ? `同期${fmt(yoy.n)}件（${signedHtml(yoyGap)}）`
          : `上月比 ${pctHtml(momPct)}（${lastLab}${fmt(last.n)}件）`}</div>
      </div>
      <div class="card kpi ${!isYear && momPct < 0 ? 'down' : (!isYear && momPct > 0 ? 'up' : '')}">
        <div class="k">上月成長</div>
        <div class="v">${isYear ? '—' : pctHtml(momPct)}</div>
        <div class="s">${isYear ? '年度累計不列上月比' : `${lastLab}${fmt(last.n)}件（${signedHtml(cur.n - last.n)}）`}</div>
      </div>
      <div class="card kpi ${yoyPct < 0 ? 'down' : (yoyPct > 0 ? 'up' : '')}">
        <div class="k">同期成長</div>
        <div class="v">${yoyTxt}</div>
        <div class="s">同期${fmt(yoy.n)}件（${signedHtml(yoyGap)}）</div>
      </div>
      <div class="card kpi">
        <div class="k">1–${viewM}月累計媒合件數</div>
        <div class="v">${fmt(ytdN)}<span class="unit"> 件</span></div>
        <div class="s">同期${fmt(ytdYoy)}件（${signedHtml(ytdGap)}）</div>
      </div>`;
    const dCity = cur.cityN - last.cityN;
    const dN = cur.n - last.n;
    const dAvg = avg - lastAvg;
    const yoyCityPct = yoy.cityN ? (cur.cityN - yoy.cityN) / yoy.cityN * 100 : null;
    const yoyNPct = yoy.n ? (cur.n - yoy.n) / yoy.n * 100 : null;
    const yoyAvgPct = yoyAvg ? (avg - yoyAvg) / yoyAvg * 100 : null;
    const dash = '—';
    const markDiff = (txt, n) => crabTd(txt, `${crabCls(n)} ${crabTint(n)}`.trim());
    const yoyRowsCmp = isYear
      ? (focusNode.months || []).filter(x => x.m <= viewM).flatMap(x => x.yoyRows || [])
      : (((focusNode.months || [])[viewM - 1] || {}).yoyRows || []);
    const crabN = rows => (rows || []).filter(isCrabFt).length;
    const nonN = rows => (rows || []).filter(r => !isCrabFt(r)).length;
    const curCrab = crabN(cur.rows), lastCrab = crabN(last.rows), yoyCrab = crabN(yoyRowsCmp);
    const curNon = nonN(cur.rows), lastNon = nonN(last.rows), yoyNon = nonN(yoyRowsCmp);
    const yoyCrabPct = yoyCrab ? (curCrab - yoyCrab) / yoyCrab * 100 : null;
    const yoyNonPctCg = yoyNon ? (curNon - yoyNon) / yoyNon * 100 : null;
    const dCrab = curCrab - lastCrab;
    const dNonCg = curNon - lastNon;
    const cmpHead = isYear
      ? `<th>比較項目</th><th>1–${viewM}月</th><th>累計差異</th><th>同期1–${viewM}月</th><th>同期比</th>`
      : `<th>比較項目</th><th>${viewM}月</th><th>${pm}月</th><th>差異</th><th>上月比</th><th>同期</th><th>同期比</th>`;
    const yearRows = `
      <tr><td>有業績縣市數</td><td>${fmt(cur.cityN)}</td>${crabTd(crabSigned(cur.cityN - yoy.cityN) + '市', crabCls(cur.cityN - yoy.cityN))}<td>${fmt(yoy.cityN)}</td>${crabTd(yoy.cityN ? crabPpTxt(yoyCityPct) : dash, crabCls(yoyCityPct))}</tr>
      <tr class="mark"><td>${esc(typeLab)}件數</td><td>${fmt(cur.n)}</td>${markDiff(crabSigned(cur.n - yoy.n), cur.n - yoy.n)}<td>${fmt(yoy.n)}</td>${markDiff(yoy.n ? crabPpTxt(yoyNPct) : dash, yoyNPct)}</tr>
      <tr><td>轉銜案件數</td><td>${fmt(curCrab)}</td>${crabTd(crabSigned(curCrab - yoyCrab), crabCls(curCrab - yoyCrab))}<td>${fmt(yoyCrab)}</td>${crabTd(yoyCrab ? crabPpTxt(yoyCrabPct) : dash, crabCls(yoyCrabPct))}</tr>
      <tr><td>非轉銜案件數</td><td>${fmt(curNon)}</td>${crabTd(crabSigned(curNon - yoyNon), crabCls(curNon - yoyNon))}<td>${fmt(yoyNon)}</td>${crabTd(yoyNon ? crabPpTxt(yoyNonPctCg) : dash, crabCls(yoyNonPctCg))}</tr>
      <tr><td>縣市均件</td><td>${avg.toFixed(2)}</td>${crabTd(`${(avg - yoyAvg) >= 0 ? '+' : ''}${(avg - yoyAvg).toFixed(2)}`, crabCls(avg - yoyAvg))}<td>${yoyAvg.toFixed(2)}</td>${crabTd(yoyAvg ? crabPpTxt(yoyAvgPct) : dash, crabCls(yoyAvgPct))}</tr>`;
    const monthRowsHtml = `
      <tr><td>有業績縣市數</td><td>${fmt(cur.cityN)}</td><td>${fmt(last.cityN)}</td>
        ${crabTd(crabSigned(dCity) + '市', crabCls(dCity))}
        ${crabTd(crabMomTxt(cur.cityN, last.cityN), crabCls(dCity))}
        <td>${fmt(yoy.cityN)}</td>${crabTd(yoy.cityN ? crabPpTxt(yoyCityPct) : dash, crabCls(yoyCityPct))}</tr>
      <tr class="mark"><td>${esc(typeLab)}件數</td><td>${fmt(cur.n)}</td><td>${fmt(last.n)}</td>
        ${markDiff(crabSigned(dN), dN)}
        ${markDiff(crabMomTxt(cur.n, last.n), dN)}
        <td>${fmt(yoy.n)}</td>${markDiff(yoy.n ? crabPpTxt(yoyNPct) : dash, yoyNPct)}</tr>
      <tr><td>轉銜案件數</td><td>${fmt(curCrab)}</td><td>${fmt(lastCrab)}</td>
        ${crabTd(crabSigned(dCrab), crabCls(dCrab))}
        ${crabTd(crabMomTxt(curCrab, lastCrab), crabCls(dCrab))}
        <td>${fmt(yoyCrab)}</td>${crabTd(yoyCrab ? crabPpTxt(yoyCrabPct) : dash, crabCls(yoyCrabPct))}</tr>
      <tr><td>非轉銜案件數</td><td>${fmt(curNon)}</td><td>${fmt(lastNon)}</td>
        ${crabTd(crabSigned(dNonCg), crabCls(dNonCg))}
        ${crabTd(crabMomTxt(curNon, lastNon), crabCls(dNonCg))}
        <td>${fmt(yoyNon)}</td>${crabTd(yoyNon ? crabPpTxt(yoyNonPctCg) : dash, crabCls(yoyNonPctCg))}</tr>
      <tr><td>縣市均件</td><td>${avg.toFixed(2)}</td><td>${lastAvg.toFixed(2)}</td>
        ${crabTd(`${dAvg >= 0 ? '+' : ''}${dAvg.toFixed(2)}`, crabCls(dAvg))}
        ${crabTd(crabMomTxt(avg, lastAvg), crabCls(dAvg))}
        <td>${yoyAvg.toFixed(2)}</td>${crabTd(yoyAvg ? crabPpTxt(yoyAvgPct) : dash, crabCls(yoyAvgPct))}</tr>`;
    $('cgCmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>${cmpHead}</tr></thead><tbody>${isYear ? yearRows : monthRowsHtml}</tbody></table>`;
    const gapAbs = Math.abs(Math.round(cur.tgt - cur.n));
    const cityNow = citySet(cur.rows);
    const cityMom = citySet(last.rows || []);
    const yoyRowsNow = isYear
      ? (focusNode.months || []).filter(x => x.m <= viewM).flatMap(x => x.yoyRows || [])
      : (((focusNode.months || [])[viewM - 1] || {}).yoyRows || []);
    const cityYoySet = citySet(yoyRowsNow);
    const cityPair = fromSet => {
      const added = [...cityNow].filter(o => !fromSet.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      const dropped = [...fromSet].filter(o => !cityNow.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      return { added, dropped };
    };
    const momCity = cityPair(cityMom);
    const yoyCityDiff = cityPair(cityYoySet);
    const cityMomBit = isYear ? '' : (() => {
      const bits = [];
      if (momCity.dropped.length) bits.push(`減少${momCity.dropped.join('、')}`);
      if (momCity.added.length) bits.push(`新增${momCity.added.join('、')}`);
      return bits.length ? `較${pm}月${bits.join('，')}` : '';
    })();
    const cityYoyBit = (() => {
      const yoyLab2 = isYear ? '去年同期' : '去年同月';
      const bits = [];
      if (yoyCityDiff.dropped.length) bits.push(`減少${yoyCityDiff.dropped.length}市(${yoyCityDiff.dropped.join('、')})`);
      if (yoyCityDiff.added.length) bits.push(`增加${yoyCityDiff.added.length}市(${yoyCityDiff.added.join('、')})`);
      return bits.length ? `較${yoyLab2}${bits.join('，')}` : '';
    })();
    const offBody = [`有業績縣市數${fmt(cur.cityN)}市`, cityMomBit, cityYoyBit].filter(Boolean).join('，') + '。';
    const peak = [...(focusNode.months || []).filter(x => x.m <= viewM)].sort((a, b) => b.n - a.n)[0];
    const avgTxt = v => Number(v || 0).toFixed(2);
    const pieceChg = (nowN, prevN) => {
      const d = Math.round(Number(nowN) - Number(prevN));
      if (!d) return '持平';
      return `${d > 0 ? '+' : '-'}${fmt(Math.abs(d))}件`;
    };
    const avgChg = (nowN, prevN) => {
      const d = Number(nowN) - Number(prevN);
      if (!isFinite(d) || Math.abs(d) < 0.005) return '持平';
      return `${d > 0 ? '+' : '-'}${Math.abs(d).toFixed(2)}件`;
    };
    const pctParen = (nowN, prevN) => {
      if (!prevN) return '';
      return `(${crabPpTxt((nowN - prevN) / prevN * 100)})`;
    };
    const yoyLab = isYear ? '去年同期' : '去年同月';
    const momBody = `${viewM}月${fmt(cur.n)}件，較${pm}月${pieceChg(cur.n, last.n)}${pctParen(cur.n, last.n)}，縣市均件${avgTxt(avg)}件，較${pm}月${avgChg(avg, lastAvg)}。`;
    const yoyBody = yoy.n
      ? `較${yoyLab}${pieceChg(cur.n, yoy.n)}${pctParen(cur.n, yoy.n)}，縣市均件較去年${pieceChg(avg, yoyAvg)}(同期${avgTxt(yoyAvg)}件)。`
      : '去年同期基期尚缺，暫不列同期比。';
    const countSo = rows => {
      const m = new Map();
      (rows || []).forEach(r => {
        if (!SALES_OFFICES.includes(r.so)) return;
        m.set(r.so, (m.get(r.so) || 0) + 1);
      });
      return m;
    };
    const nowByOff = countSo(cur.rows);
    const tgtSet = cityGrowTgtSet(focusNode);
    const salesInFocus = tgtSet && tgtSet.size
      ? SALES_OFFICES.filter(o => tgtSet.has(o))
      : [...nowByOff.keys()].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    const hasTgt = o => isYear
      ? Array.from({ length: viewM }, (_, i) => officeMonthTarget(o, y, i + 1)).some(v => v > 0)
      : officeMonthTarget(o, y, viewM) > 0;
    const tgtOffN = salesInFocus.filter(hasTgt).length;
    const hitList = salesInFocus.map(o => {
      const n = nowByOff.get(o) || 0;
      const tgt = isYear
        ? sumTargets(new Set([o]), new Date(y, 0, 1), monthEnd(new Date(y, viewM - 1, 1)))
        : officeMonthTarget(o, y, viewM);
      return { o, n, tgt, rate: tgt ? n / tgt : 0 };
    }).filter(x => x.tgt > 0 && x.n >= x.tgt).sort((a, b) => (b.rate - a.rate) || (b.n - a.n) || a.o.localeCompare(b.o, 'zh-Hant'));
    const tgtGapTxt = !cur.tgt
      ? '目標資料尚缺'
      : (rate < 1 ? `低於目標 ${fmt(gapAbs)} 件` : (rate > 1 ? `高於目標 ${fmt(gapAbs)} 件` : '已達目標'));
    const expandTxt = tgtOffN && tgtOffN !== cur.offN
      ? `拓展營業處有業績${fmt(cur.offN)}處，較目標${fmt(tgtOffN)}處${cur.offN < tgtOffN ? '少' : '多'}${fmt(Math.abs(cur.offN - tgtOffN))}處。`
      : '';
    const tgtBody = [`${lab}達成率${cur.tgt ? (rate * 100).toFixed(1) + '%' : '—'}，${tgtGapTxt}。`, expandTxt].filter(Boolean).join('');
    const hitBody = hitList.length
      ? `業績達標${hitList.map(x => `${x.o}${fmt(x.n)}件（${(x.rate * 100).toFixed(1)}%）`).join('、')}。`
      : '本期無營業處達標。';
    const ytdYoyPct = ytdYoy ? (ytdN - ytdYoy) / ytdYoy * 100 : null;
    const ytdBody = `1–${viewM}月累計${fmt(ytdN)}件${ytdTgt ? `，累計達成率${(ytdRate * 100).toFixed(1)}%` : ''}${peak ? `，單月最高${peak.m}月${fmt(peak.n)}件` : ''}。${ytdYoyPct == null ? '' : `累計同期比${crabPpTxt(ytdYoyPct)}。`}`;
    $('cgJudge').innerHTML = `<h4>管理結論（${esc(focusNode.name)}）</h4>
      ${isYear ? '' : judgeP('上月比', momBody)}
      ${judgeP('同期比', yoyBody)}
      ${judgeP('目標比', tgtBody)}
      ${judgeP('達成率', hitBody)}
      ${judgeP('單位差異', offBody)}
      ${judgeP('累計', ytdBody)}`;
    const isWeek = grain === 'week';
    const fineGrain = grain === 'day' || isWeek;
    const md = d => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const weeks = settleWeeks(y, viewM);
    const yoyWeeks = settleWeeks(y - 1, viewM);
    const weekDays = w => {
      const a = new Date(w.start.getFullYear(), w.start.getMonth(), w.start.getDate());
      const b = new Date(w.end.getFullYear(), w.end.getMonth(), w.end.getDate());
      return Math.max(1, Math.round((b - a) / 86400000) + 1);
    };
    const wDays = weeks.map(weekDays);
    const monthRowsFg = ((focusNode.months || [])[viewM - 1] || {});
    const weekAct = bucketWeeks(monthRowsFg.rows || [], weeks);
    const weekYoy = weeks.map((_, i) => (bucketWeeks(monthRowsFg.yoyRows || [], yoyWeeks)[i] || 0));
    const weekBox = $('cgWeekBox');
    if (weekBox) weekBox.classList.toggle('hidden', !isWeek);
    if (isWeek && $('cgWeekTbl')) {
      const day0 = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
      const today = day0(now);
      let curWi = weeks.findIndex(w => day0(w.start) <= today && today <= day0(w.end));
      const allowC = new Set((state.cities || []).map(normCity));
      const allC = !allowC.size || allowC.size === CITIES.length;
      const cityCols = CITIES_NS.filter(c => CITIES.includes(c) && (allC || allowC.has(c)));
      const monthRowsAll = ((root.months || [])[viewM - 1] || {}).rows || [];
      const cityWeek = cityCols.map(city => bucketWeeks(monthRowsAll.filter(r => cityOfLease(r) === city), weeks));
      const twWeek = bucketWeeks(monthRowsAll, weeks);
      const allDays = weeks.length
        ? Math.max(1, Math.round((day0(weeks[weeks.length - 1].end) - day0(weeks[0].start)) / 86400000) + 1)
        : 0;
      const cityHead = cityCols.map(c => `<th>${esc(c)}</th>`).join('');
      const cells = (arr, lastHi) => arr.map((n, i) => `<td${lastHi && i === arr.length - 1 ? ' class="hi"' : ''}>${fmt(n)}</td>`).join('');
      const rowNums = i => cityCols.map((_, ci) => cityWeek[ci][i] || 0).concat([twWeek[i] || 0]);
      const allNums = cityCols.map((_, ci) => cityWeek[ci].reduce((s, n) => s + n, 0)).concat([twWeek.reduce((s, n) => s + n, 0)]);
      $('cgWeekTbl').innerHTML = `<table class="crab-tbl cg-week-city"><thead><tr>
        <th>週別／日期</th><th>天數</th>${cityHead}<th class="hi">全台合計</th>
      </tr></thead><tbody>${weeks.map((w, i) => `<tr class="${i === curWi ? 'mark' : ''}">
          <td>W${i + 1}　${md(w.start)}–${md(w.end)}</td>
          <td>${fmt(wDays[i])}</td>${cells(rowNums(i), true)}
        </tr>`).join('')}${weeks.length ? `<tr class="total">
          <td>All　${md(weeks[0].start)}–${md(weeks[weeks.length - 1].end)}</td>
          <td>${fmt(allDays)}</td>${cells(allNums, true)}
        </tr>` : ''}</tbody></table>`;
      const cgWeekTblEl = $('cgWeekTbl').querySelector('table');
      const cgWeekC1 = cgWeekTblEl && cgWeekTblEl.querySelector('th');
      if (cgWeekTblEl && cgWeekC1) cgWeekTblEl.style.setProperty('--cg-week-c1', cgWeekC1.getBoundingClientRect().width + 'px');
    }
    let labels = months.map(x => `${x.m}月`);
    let actual = months.map(x => {
      if (x.m > filterM) return null;
      return isYear ? sumThru(months, x.m, 'n') : x.n;
    });
    let yoyLine = months.map(x => isYear ? sumThru(months, x.m, 'yoyN') : x.yoyN);
    if (isWeek) {
      labels = weeks.map((_, i) => 'W' + (i + 1));
      actual = weekAct;
      yoyLine = weekYoy;
    } else if (grain === 'day') {
      const dim = new Date(y, viewM, 0).getDate();
      const buckets = [];
      for (let d = 1; d <= dim; d++) {
        const dt = new Date(y, viewM - 1, d);
        buckets.push({ label: `${viewM}/${d}`, s: dt, e: dt, days: 1 });
      }
      const actRows = monthRowsFg.rows || [];
      const yoyRowsFg = monthRowsFg.yoyRows || [];
      labels = buckets.map(b => b.label);
      actual = buckets.map(b => actRows.filter(r => startIn(r, b.s, b.e)).length);
      yoyLine = buckets.map(b => {
        const s = new Date(b.s.getFullYear() - 1, b.s.getMonth(), b.s.getDate());
        const e = new Date(b.e.getFullYear() - 1, b.e.getMonth(), b.e.getDate());
        return yoyRowsFg.filter(r => startIn(r, s, e)).length;
      });
    }
    $('cgChartTitle').textContent = grain === 'day'
      ? `${viewM}月逐日業績趨勢`
      : grain === 'week'
        ? `${viewM}月週別業績趨勢`
        : (isYear ? `1–${viewM}月累計趨勢` : '1–12月業績趨勢');
    $('cgChartNote').textContent = isWeek
      ? '深藍柱為實績（起租日歸月、送審日歸週；狀態含已生效／已到期／已解約／審／產編；同地址只計1件優先轉租）、綠線為去年同期。'
      : grain === 'day'
        ? `深藍柱為實績、綠線為去年同期。`
        : `深藍柱為實績、綠線為去年同期；${filterM < 12 ? `${filterM + 1}–12月尚未結算` : '全年已列入'}。點柱切換月份。`;
    const bandPlugin = {
      id: 'cgBand',
      beforeDraw(chart) {
        if (isYear || fineGrain) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        const w = bw + 10;
        ctx.save();
        ctx.fillStyle = '#e8eef6';
        ctx.fillRect(pt.x - w / 2, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'cgLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            if (di === 0 && !fineGrain && i + 1 > filterM) {
              ctx.fillStyle = '#94a3b8';
              ctx.fillText('未結算', pt.x, chartArea.bottom - 6);
              ctx.restore();
              return;
            }
            if (v == null || !pt) { ctx.restore(); return; }
            if (di === 0) {
              ctx.fillStyle = '#fff';
              const base = pt.base != null ? pt.base : chartArea.bottom;
              const h = Math.abs(base - pt.y);
              if (h > 16) {
                ctx.textBaseline = 'middle';
                ctx.fillText(fmt(Math.round(v)), pt.x, (pt.y + base) / 2);
              } else {
                ctx.fillStyle = '#1e4a7a';
                ctx.textBaseline = 'bottom';
                ctx.fillText(fmt(Math.round(v)), pt.x, pt.y - 4);
              }
            } else {
              ctx.fillStyle = ds.borderColor || '#64748b';
              ctx.fillText(fmt(Math.round(v)), pt.x, pt.y - 4);
            }
            ctx.restore();
          });
        });
      }
    };
    const hide = state.cityGrowHide || {};
    upsert('cgChart', 'bar', labels, [
      {
        type: 'bar', label: '實績', data: actual, hidden: !!hide['實績'],
        backgroundColor: '#1e4a7a', borderRadius: 3, order: 3,
        barPercentage: fineGrain ? 0.72 : 0.55, categoryPercentage: 0.78, maxBarThickness: fineGrain ? 18 : 26
      },
      {
        type: 'line', label: '同期', data: yoyLine, hidden: !!hide['同期'],
        borderColor: '#22c55e',
        backgroundColor: '#fff', tension: 0.25, pointRadius: 3, pointHoverRadius: 4,
        fill: false, spanGaps: true, borderWidth: 2, order: 1,
        pointBackgroundColor: '#86efac', pointBorderColor: '#22c55e', pointBorderWidth: 2
      }
    ], {
      plugins: { legend: { display: false } },
      layout: { padding: { top: 2, right: 4 } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (fineGrain || !els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state.cityGrowPick = i;
        state.cityGrowGrain = 'month';
        renderCityGrowAnalysis();
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: fineGrain ? 10 : 11 }, color: '#64748b', maxRotation: 0, autoSkip: true } },
        y: { beginAtZero: true, grid: { color: '#eef2f7' }, ticks: { font: { size: 10 }, color: '#94a3b8' } }
      }
    }, [bandPlugin, labelPlugin]);
    if ($('cgLegend')) {
      $('cgLegend').querySelectorAll('[data-cg-ds]').forEach(b => {
        b.classList.toggle('off', !!hide[b.dataset.cgDs]);
      });
    }
    const unitHead = isYear
      ? `${tblTh('cityGrow', 'name', '縣市區域')}${tblTh('cityGrow', 'n', `1–${viewM}月`)}${tblTh('cityGrow', 'd', '累計差異')}${tblTh('cityGrow', 'yoy', `同期1–${viewM}月`)}${tblTh('cityGrow', 'yoyP', '同期比')}`
      : `${tblTh('cityGrow', 'name', '縣市區域')}${tblTh('cityGrow', 'n', `${viewM}月`)}${tblTh('cityGrow', 'last', `${pm}月`)}${tblTh('cityGrow', 'd', '差異')}${tblTh('cityGrow', 'lastP', '上月比')}${tblTh('cityGrow', 'yoy', '同期')}${tblTh('cityGrow', 'yoyP', '同期比')}`;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-cg-open="${esc(node.id)}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      const d = node.c.n - node.c.last;
      const yoyP = node.c.yoy ? (node.c.n - node.c.yoy) / node.c.yoy * 100 : null;
      const ownerNode = node.kind === 'office' ? { id: node.so, name: node.name } : node;
      if (isYear) {
        html.push(`<tr class="${on}" data-cg-focus="${esc(node.id)}">
          ${unitCellHtml(ownerNode, depth, tog)}
          <td class="v num-hit" data-cg-months="${esc(node.id)}">${fmt(node.c.n)}</td>
          ${crabTd(crabSigned(d), crabCls(d))}
          <td class="v num-hit" data-cg-months="${esc(node.id)}">${fmt(node.c.yoy)}</td>
          ${crabTd(yoyP == null ? dash : crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      } else {
        html.push(`<tr class="${on}" data-cg-focus="${esc(node.id)}">
          ${unitCellHtml(ownerNode, depth, tog)}
          <td class="v num-hit" data-cg-months="${esc(node.id)}">${fmt(node.c.n)}</td>
          <td class="v num-hit" data-cg-months="${esc(node.id)}">${fmt(node.c.last)}</td>
          ${crabTd(crabSigned(d), crabCls(d))}
          ${crabTd(crabMomTxt(node.c.n, node.c.last), crabCls(d))}
          <td class="v num-hit" data-cg-months="${esc(node.id)}">${fmt(node.c.yoy)}</td>
          ${crabTd(yoyP == null ? dash : crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      }
      if (monthOpen.has(node.id)) {
        html.push(`<tr class="crab-mdetail"><td colspan="${isYear ? 5 : 7}"><table class="crab-mini"><thead><tr>
          <th>月</th><th>${esc(typeLab)}</th><th>去年同月</th><th>同期比</th>
        </tr></thead><tbody>${node.months.map(x => {
          const yp = x.yoyN ? (x.n - x.yoyN) / x.yoyN * 100 : null;
          return `<tr class="${x.m === viewM ? 'on' : ''}">
            <td>${x.m}月</td><td>${fmt(x.n)}</td><td>${fmt(x.yoyN)}</td>
            <td class="${crabCls(yp)}">${yp == null ? dash : crabPpTxt(yp)}</td>
          </tr>`;
        }).join('')}</tbody></table></td></tr>`);
      }
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if ($('cgUnitNote')) {
      $('cgUnitNote').textContent = isYear
        ? `點縣市區域查閱｜點數字展開月細｜1–${viewM}月對去年1–${viewM}月`
        : `點縣市區域查閱｜點數字展開月細｜上月為${pm}月｜縣市展開為營業處`;
    }
    if ($('cgUnitTbl')) {
      $('cgUnitTbl').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>${unitHead}</tr></thead><tbody>${html.join('')}</tbody></table>`;
    }
    const rankRows = isYear ? (root.ytdRows || root.c.rows || []) : (((root.months || [])[viewM - 1] || {}).rows || root.c.rows || []);
    renderCityCountRank3($('cgOffRank'), rankRows);
    renderCityGrowStaff(cur.rows || [], focusNode.name || officeLab);
  }
  function renderCityGrowStaff(rows, scopeName) {
    const box = $('cgStaffBox');
    if (!box) return;
    bindStaffBox('cgStaffBox', 'cg');
    box.classList.toggle('hidden', !state.cgStaffOpen);
    if (!state.cgStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'cg') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => ({ ...p, total: p.rows.length })), state.cgStaffSort || 'total', state.cgStaffDir || 'desc');
    staffPeople.cg = people;
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 縣市業績業務明細')}
      <p class="src-staff-k">共 ${fmt(people.reduce((s, p) => s + p.total, 0))} 件。點數字展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office" class="${staffSortMark('cg', 'office')}">業務營業處</th>
        <th data-sort="name" class="${staffSortMark('cg', 'name')}">業務</th>
        <th data-sort="total" class="${staffSortMark('cg', 'total')}">件數</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.total, 'total')}
        </tr>`).join('') || '<tr><td colspan="3">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('cg')}`;
  }

  function cityRateGrowCfg(kind) {
    const base = rateGrowCfg(kind);
    if (base.kind === 'weak') {
      return Object.assign({}, base, {
        pfx: 'wkCg', ds: 'wkcg',
        title: '縣市政策戶比率概況與成長分析',
        staffKind: 'wkCg',
        staffHead: '縣市政策戶比率業務明細',
        rankTitle: '各縣市政策戶比率排行榜',
        rankNote: '依租賃地址前三字歸縣市，口徑與政策戶比率達成與成長分析相同'
      });
    }
    if (base.kind === 'new') {
      return Object.assign({}, base, {
        pfx: 'nwCg', ds: 'nwcg',
        title: '縣市新件率概況與成長分析',
        staffKind: 'nwCg',
        staffHead: '縣市新件率業務明細',
        rankTitle: '各縣市新件率排行榜',
        rankNote: '依租賃地址前三字歸縣市，口徑與新件率達成與成長分析相同'
      });
    }
    return Object.assign({}, base, {
      pfx: 'lzCg', ds: 'lzcg',
      title: '縣市包租率概況與成長分析',
      staffKind: 'lzCg',
      staffHead: '縣市包租率業務明細',
      rankTitle: '各縣市包租率排行榜',
      rankNote: '依租賃地址前三字歸縣市，口徑與包租率達成與成長分析相同'
    });
  }
  function renderCityRateRank3(el, rows, cfg) {
    if (!el) return;
    const map = {};
    (rows || []).forEach(r => {
      const c = cityOfLease(r);
      if (!c) return;
      if (!map[c]) map[c] = [];
      map[c].push(r);
    });
    const tgt = dashTarget(cfg.kind);
    const arr = Object.entries(map).map(([c, list]) => {
      const n = list.length, hit = list.filter(cfg.isHit).length;
      return [c, n ? hit / n : 0, hit, n];
    }).sort((a, b) => b[1] - a[1] || b[2] - a[2] || a[0].localeCompare(b[0], 'zh-Hant')).slice(0, 16);
    const max = Math.max(...arr.map(x => x[1]), 0.01);
    const cols = [arr.slice(0, 8), arr.slice(8, 16)];
    el.innerHTML = `<h4>${esc(cfg.rankTitle)}</h4>
      <p class="note">${esc(cfg.rankNote)}</p>
      <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
        const rate = x[1];
        return rankRowHtml(ci * 8 + i, x[0], (rate / max) * 100, (rate * 100).toFixed(1) + '%', rankToneRate(rate, tgt, tgt * 0.6));
      }).join('')}</div>`).join('')}</div>`;
  }
  function renderLzCityGrowAnalysis() { renderCityRateGrow('lease'); }
  function renderWkCityGrowAnalysis() { renderCityRateGrow('weak'); }
  function renderNwCityGrowAnalysis() { renderCityRateGrow('new'); }
  function renderCityRateGrow(kind) {
    const cfg = cityRateGrowCfg(kind);
    if (!$(cfg.pfx + 'Kpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state[cfg.pfx + 'Grain'] || 'month';
    const isYear = grain === 'year';
    const pick = state[cfg.pfx + 'Pick'] || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const prev = addMonths(new Date(y, viewM - 1, 1), -1);
    const py = prev.getFullYear(), pm = prev.getMonth() + 1;
    const typeLab = leaseTypeShort() || '新媒合';
    const officeLab = ddLabel('office');
    const rocY = y - 1911;
    const tgtRate = dashTarget(cfg.kind);
    const monthsAll = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return { m, rows: cfg.monthRows(y, m), yoyRows: cfg.monthRows(y - 1, m) };
    });
    const lastYearLast = cfg.monthRows(py, pm);
    const pack = rows => {
      const list = rows || [];
      const n = list.length;
      const lease = list.filter(cfg.isHit).length;
      return { n, lease, rate: n ? lease / n : 0, rows: list };
    };
    const decorate = (node) => {
      const keep = r => cityGrowKeep(node, r);
      const mm = monthsAll.map(x => {
        const rows = x.rows.filter(keep);
        const yoyRows = x.yoyRows.filter(keep);
        const a = pack(rows), b = pack(yoyRows);
        return { m: x.m, rows, yoyRows, n: a.n, lease: a.lease, rate: a.rate, yoyN: b.n, yoyLease: b.lease, yoyRate: b.rate };
      });
      const lastRows = lastYearLast.filter(keep);
      const lastP = pack(lastRows);
      const ytdRows = mm.filter(x => x.m <= viewM).flatMap(x => x.rows);
      const ytdYoyRows = mm.filter(x => x.m <= viewM).flatMap(x => x.yoyRows);
      const nowM = mm[viewM - 1];
      const ytd = pack(ytdRows);
      const ytdYoy = pack(ytdYoyRows);
      const nowP = pack(nowM.rows);
      let kids;
      if (node.kind === 'city') {
        const sos = [...new Set(mm.flatMap(x => x.rows).map(r => r.so).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b, 'zh-Hant'));
        kids = sos.map(so => decorate({
          id: cfg.pfx + 'O:' + node.name + ':' + so,
          name: so, kind: 'office', city: node.name, so, kids: []
        }));
      } else {
        kids = (node.kids || []).map(decorate);
      }
      return {
        ...node, kids, months: mm, lastRows, ytdRows,
        c: {
          n: isYear ? ytd.n : nowP.n,
          lease: isYear ? ytd.lease : nowP.lease,
          rate: isYear ? ytd.rate : nowP.rate,
          last: isYear ? ytdYoy.n : lastP.n,
          lastLease: isYear ? ytdYoy.lease : lastP.lease,
          lastRate: isYear ? ytdYoy.rate : lastP.rate,
          yoy: isYear ? ytdYoy.n : nowM.yoyN,
          yoyLease: isYear ? ytdYoy.lease : nowM.yoyLease,
          yoyRate: isYear ? ytdYoy.rate : nowM.yoyRate,
          cityN: cityCount(isYear ? ytdRows : nowP.rows),
          lastCity: isYear ? 0 : cityCount(lastRows),
          yoyCity: cityCount(isYear ? ytdYoyRows : nowM.yoyRows),
          rows: isYear ? ytdRows : nowP.rows
        }
      };
    };
    const prune = node => {
      const kids = (node.kids || []).map(prune).filter(Boolean);
      const n = node.c || {};
      if (node.kind === 'office') {
        const any = (node.months || []).some(x => x.n || x.yoyN) || n.last;
        if (!any) return null;
      }
      if (node.kind === 'city' && !kids.length && !(n.n || n.last || n.yoy)) return null;
      if (node.kind === 'region' && !kids.length) return null;
      return { ...node, kids };
    };
    const root = prune(decorate(cityGrowTree())) || decorate(cityGrowTree());
    const gSort = state[cfg.pfx + 'TblSort'] || '';
    if (gSort) {
      sortUnitTree(root, n => {
        if (gSort === 'name') return n.name;
        if (gSort === 'n' || gSort === 'rate') return n.c.rate;
        if (gSort === 'last') return n.c.lastRate;
        if (gSort === 'd' || gSort === 'lastP') return n.c.rate - n.c.lastRate;
        if (gSort === 'yoy') return n.c.yoyRate;
        if (gSort === 'yoyP') return n.c.rate - n.c.yoyRate;
        return n.c.rate;
      }, state[cfg.pfx + 'TblDir'] || 'desc');
    }
    const open = new Set(state[cfg.pfx + 'Open'] || ['全公司']);
    if (root.id === '__SEL__') {
      open.add('__SEL__');
      if ((root.kids || []).length === 1) open.add(root.kids[0].id);
    }
    const monthOpen = new Set(state[cfg.pfx + 'MonthOpen'] || []);
    if (!findUnitNode(root, state[cfg.pfx + 'Focus'] || '')) state[cfg.pfx + 'Focus'] = root.id;
    const focus = state[cfg.pfx + 'Focus'] || root.id;
    const focusNode = findUnitNode(root, focus) || root;
    const months = focusNode.months;
    const sumThru = (list, thru, key) => list.filter(x => x.m <= thru).reduce((s, x) => s + x[key], 0);
    const thruRate = (list, thru, leaseK, nK) => {
      const n = sumThru(list, thru, nK);
      return n ? sumThru(list, thru, leaseK) / n : 0;
    };
    const fc = focusNode.c;
    const rate = fc.rate, lastRate = fc.lastRate, yoyRate = fc.yoyRate;
    const ytdR = isYear ? rate : thruRate(months, viewM, 'lease', 'n');
    const ytdYoyR = isYear ? yoyRate : thruRate(months, viewM, 'yoyLease', 'yoyN');
    const ytdLeaseN = sumThru(months, viewM, 'lease');
    const ytdTotalN = sumThru(months, viewM, 'n');
    const momPp = (rate - lastRate) * 100;
    const yoyPp = (rate - yoyRate) * 100;
    const ytdPp = (ytdR - ytdYoyR) * 100;
    if ($(cfg.pfx + 'Seg')) $(cfg.pfx + 'Seg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($(cfg.pfx + 'StaffBtn')) $(cfg.pfx + 'StaffBtn').classList.toggle('on', !!state[cfg.pfx + 'StaffOpen']);
    $(cfg.pfx + 'Title').textContent = cfg.title;
    $(cfg.pfx + 'Meta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ ${typeLab} ｜ ${cfg.formula || (cfg.rateName + '＝' + cfg.piece + '件／' + typeLab)} ｜ 目前單位：${focusNode.name}｜${grain === 'day' ? '趨勢為當月逐日' : grain === 'week' ? '起租日歸月、送審日歸週' : '點柱切換月份'}｜縣市依租賃地址前三字`;
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const lastLab = `${pm}月`;
    const dash = '—';
    const pctHtml = p => {
      if (p == null || !isFinite(p)) return dash;
      const cls = crabCls(p);
      const t = crabPpTxt(p);
      return cls ? `<span class="${cls}">${t}</span>` : t;
    };
    const rateTxtN = v => `${((v || 0) * 100).toFixed(1)}%`;
    const signedHtml = (n, unit) => {
      const v = Number(n) || 0;
      const cls = crabCls(v);
      const body = `${v > 0 ? '+' : ''}${v.toFixed(1)}${unit || '%'}`;
      return cls ? `<span class="${cls}">${body}</span>` : body;
    };
    $(cfg.pfx + 'Kpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${lab}${esc(cfg.rateName)}</div>
        <div class="v">${rateTxtN(rate)}</div>
        <div class="s">${isYear
          ? `同期${rateTxtN(yoyRate)}（${signedHtml(yoyPp)}）`
          : `上月比 ${pctHtml(momPp)}（${lastLab}${rateTxtN(lastRate)}）`}</div>
      </div>
      <div class="card kpi ${!isYear && momPp < 0 ? 'down' : (!isYear && momPp > 0 ? 'up' : '')}">
        <div class="k">上月成長</div>
        <div class="v">${isYear ? dash : pctHtml(momPp)}</div>
        <div class="s">${isYear ? '年度累計不列上月比' : `${lastLab}${rateTxtN(lastRate)}（${signedHtml(momPp)}）`}</div>
      </div>
      <div class="card kpi ${yoyPp < 0 ? 'down' : (yoyPp > 0 ? 'up' : '')}">
        <div class="k">同期成長</div>
        <div class="v">${pctHtml(yoyPp)}</div>
        <div class="s">同期${rateTxtN(yoyRate)}（${signedHtml(yoyPp)}）</div>
      </div>
      <div class="card kpi">
        <div class="k">1–${viewM}月累計${esc(cfg.rateName)}</div>
        <div class="v">${rateTxtN(ytdR)}</div>
        <div class="s">${esc(cfg.pieceShort)}${fmt(ytdLeaseN)}／${fmt(ytdTotalN)}件（${signedHtml(ytdPp)}）</div>
      </div>`;
    const dCity = fc.cityN - fc.lastCity;
    const yoyCityPct = fc.yoyCity ? (fc.cityN - fc.yoyCity) / fc.yoyCity * 100 : null;
    const markDiff = (txt, n) => crabTd(txt, `${crabCls(n)} ${crabTint(n)}`.trim());
    const dLease = fc.lease - fc.lastLease;
    const yoyLeasePct = fc.yoyLease ? (fc.lease - fc.yoyLease) / fc.yoyLease * 100 : null;
    const dN = fc.n - fc.last;
    const yoyNPct = fc.yoy ? (fc.n - fc.yoy) / fc.yoy * 100 : null;
    const cmpHead = isYear
      ? `<th>比較項目</th><th>1–${viewM}月</th><th>累計差異</th><th>同期1–${viewM}月</th><th>同期比</th>`
      : `<th>比較項目</th><th>${viewM}月</th><th>${pm}月</th><th>差異</th><th>上月比</th><th>同期</th><th>同期比</th>`;
    const yearRows = `
      <tr><td>有業績縣市數</td><td>${fmt(fc.cityN)}</td>${crabTd(crabSigned(fc.cityN - fc.yoyCity) + '市', crabCls(fc.cityN - fc.yoyCity))}<td>${fmt(fc.yoyCity)}</td>${crabTd(fc.yoyCity ? crabPpTxt(yoyCityPct) : dash, crabCls(yoyCityPct))}</tr>
      <tr class="mark"><td>${esc(cfg.rateName)}</td><td>${rateTxtN(rate)}</td>${markDiff(crabPpTxt(yoyPp), yoyPp)}<td>${rateTxtN(yoyRate)}</td>${markDiff(crabPpTxt(yoyPp), yoyPp)}</tr>
      <tr><td>${esc(cfg.pieceN)}</td><td>${fmt(fc.lease)}</td>${crabTd(crabSigned(fc.lease - fc.yoyLease), crabCls(fc.lease - fc.yoyLease))}<td>${fmt(fc.yoyLease)}</td>${crabTd(yoyLeasePct == null ? dash : crabPpTxt(yoyLeasePct), crabCls(yoyLeasePct))}</tr>
      <tr><td>總件數</td><td>${fmt(fc.n)}</td>${crabTd(crabSigned(fc.n - fc.yoy), crabCls(fc.n - fc.yoy))}<td>${fmt(fc.yoy)}</td>${crabTd(yoyNPct == null ? dash : crabPpTxt(yoyNPct), crabCls(yoyNPct))}</tr>`;
    const monthRowsHtml = `
      <tr><td>有業績縣市數</td><td>${fmt(fc.cityN)}</td><td>${fmt(fc.lastCity)}</td>
        ${crabTd(crabSigned(dCity) + '市', crabCls(dCity))}
        ${crabTd(crabMomTxt(fc.cityN, fc.lastCity), crabCls(dCity))}
        <td>${fmt(fc.yoyCity)}</td>${crabTd(fc.yoyCity ? crabPpTxt(yoyCityPct) : dash, crabCls(yoyCityPct))}</tr>
      <tr class="mark"><td>${esc(cfg.rateName)}</td><td>${rateTxtN(rate)}</td><td>${rateTxtN(lastRate)}</td>
        ${markDiff(crabPpTxt(momPp), momPp)}
        ${markDiff(crabPpTxt(momPp), momPp)}
        <td>${rateTxtN(yoyRate)}</td>${markDiff(crabPpTxt(yoyPp), yoyPp)}</tr>
      <tr><td>${esc(cfg.pieceN)}</td><td>${fmt(fc.lease)}</td><td>${fmt(fc.lastLease)}</td>
        ${crabTd(crabSigned(dLease), crabCls(dLease))}
        ${crabTd(crabMomTxt(fc.lease, fc.lastLease), crabCls(dLease))}
        <td>${fmt(fc.yoyLease)}</td>${crabTd(yoyLeasePct == null ? dash : crabPpTxt(yoyLeasePct), crabCls(yoyLeasePct))}</tr>
      <tr><td>總件數</td><td>${fmt(fc.n)}</td><td>${fmt(fc.last)}</td>
        ${crabTd(crabSigned(dN), crabCls(dN))}
        ${crabTd(crabMomTxt(fc.n, fc.last), crabCls(dN))}
        <td>${fmt(fc.yoy)}</td>${crabTd(yoyNPct == null ? dash : crabPpTxt(yoyNPct), crabCls(yoyNPct))}</tr>`;
    $(cfg.pfx + 'CmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>${cmpHead}</tr></thead><tbody>${isYear ? yearRows : monthRowsHtml}</tbody></table>`;
    const cityNow = citySet(fc.rows);
    const cityMom = citySet(focusNode.lastRows || []);
    const yoyRowsNow = isYear
      ? (focusNode.months || []).filter(x => x.m <= viewM).flatMap(x => x.yoyRows || [])
      : (((focusNode.months || [])[viewM - 1] || {}).yoyRows || []);
    const cityPair = fromSet => {
      const added = [...cityNow].filter(o => !fromSet.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      const dropped = [...fromSet].filter(o => !cityNow.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      return { added, dropped };
    };
    const momCity = cityPair(cityMom);
    const yoyCityDiff = cityPair(citySet(yoyRowsNow));
    const cityMomBit = isYear ? '' : (() => {
      const bits = [];
      if (momCity.dropped.length) bits.push(`減少${momCity.dropped.join('、')}`);
      if (momCity.added.length) bits.push(`新增${momCity.added.join('、')}`);
      return bits.length ? `較${pm}月${bits.join('，')}` : '';
    })();
    const cityYoyBit = (() => {
      const yoyLab2 = isYear ? '去年同期' : '去年同月';
      const bits = [];
      if (yoyCityDiff.dropped.length) bits.push(`減少${yoyCityDiff.dropped.length}市(${yoyCityDiff.dropped.join('、')})`);
      if (yoyCityDiff.added.length) bits.push(`增加${yoyCityDiff.added.length}市(${yoyCityDiff.added.join('、')})`);
      return bits.length ? `較${yoyLab2}${bits.join('，')}` : '';
    })();
    const offBody = [`有業績縣市數${fmt(fc.cityN)}市`, cityMomBit, cityYoyBit].filter(Boolean).join('，') + '。';
    const peak = [...(focusNode.months || []).filter(x => x.m <= viewM)].sort((a, b) => b.rate - a.rate)[0];
    const yoyLab = isYear ? '去年同期' : '去年同月';
    const momBody = `${viewM}月${cfg.rateName}${rateTxtN(rate)}，較${pm}月${crabPpTxt(momPp)}，${cfg.pieceN}${fmt(fc.lease)}件。`;
    const yoyBody = `較${yoyLab}${crabPpTxt(yoyPp)}（同期${rateTxtN(yoyRate)}）。`;
    const ytdBody = `1–${viewM}月累計${cfg.rateName}${rateTxtN(ytdR)}，${cfg.pieceShort}${fmt(ytdLeaseN)}／${fmt(ytdTotalN)}件${peak ? `，單月最高${peak.m}月${rateTxtN(peak.rate)}` : ''}。累計同期比${crabPpTxt(ytdPp)}。`;
    $(cfg.pfx + 'Judge').innerHTML = `<h4>管理結論（${esc(focusNode.name)}）</h4>
      ${isYear ? '' : judgeP('上月比', momBody)}
      ${judgeP('同期比', yoyBody)}
      ${judgeP('單位差異', offBody)}
      ${judgeP('累計', ytdBody)}`;
    const isWeek = grain === 'week';
    const fineGrain = grain === 'day' || isWeek;
    const md = d => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const weeks = settleWeeks(y, viewM);
    const yoyWeeks = settleWeeks(y - 1, viewM);
    const weekDays = w => {
      const a = new Date(w.start.getFullYear(), w.start.getMonth(), w.start.getDate());
      const b = new Date(w.end.getFullYear(), w.end.getMonth(), w.end.getDate());
      return Math.max(1, Math.round((b - a) / 86400000) + 1);
    };
    const wDays = weeks.map(weekDays);
    const monthRowsFg = ((focusNode.months || [])[viewM - 1] || {});
    const hitRows = rows => (rows || []).filter(cfg.isHit);
    const weekRate = (rows, wks) => {
      const tot = bucketWeeks(rows || [], wks);
      const hit = bucketWeeks(hitRows(rows), wks);
      return tot.map((n, i) => n ? hit[i] / n * 100 : 0);
    };
    const weekAct = weekRate(monthRowsFg.rows || [], weeks);
    const weekYoy = weekRate(monthRowsFg.yoyRows || [], yoyWeeks);
    const weekBox = $(cfg.pfx + 'WeekBox');
    if (weekBox) weekBox.classList.toggle('hidden', !isWeek);
    if (isWeek && $(cfg.pfx + 'WeekTbl')) {
      const day0 = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
      const today = day0(now);
      let curWi = weeks.findIndex(w => day0(w.start) <= today && today <= day0(w.end));
      const allowC = new Set((state.cities || []).map(normCity));
      const allC = !allowC.size || allowC.size === CITIES.length;
      const cityCols = CITIES_NS.filter(c => CITIES.includes(c) && (allC || allowC.has(c)));
      const monthRowsAll = ((root.months || [])[viewM - 1] || {}).rows || [];
      const cityWeek = cityCols.map(city => bucketWeeks(hitRows(monthRowsAll.filter(r => cityOfLease(r) === city)), weeks));
      const twWeek = bucketWeeks(hitRows(monthRowsAll), weeks);
      const allDays = weeks.length
        ? Math.max(1, Math.round((day0(weeks[weeks.length - 1].end) - day0(weeks[0].start)) / 86400000) + 1)
        : 0;
      const cityHead = cityCols.map(c => `<th>${esc(c)}</th>`).join('');
      const cells = arr => arr.map((n, i) => `<td${i === arr.length - 1 ? ' class="hi"' : ''}>${fmt(n)}</td>`).join('');
      const rowNums = i => cityCols.map((_, ci) => cityWeek[ci][i] || 0).concat([twWeek[i] || 0]);
      const allNums = cityCols.map((_, ci) => cityWeek[ci].reduce((s, n) => s + n, 0)).concat([twWeek.reduce((s, n) => s + n, 0)]);
      $(cfg.pfx + 'WeekTbl').innerHTML = `<table class="crab-tbl cg-week-city"><thead><tr>
        <th>週別／日期</th><th>天數</th>${cityHead}<th class="hi">全台合計</th>
      </tr></thead><tbody>${weeks.map((w, i) => `<tr class="${i === curWi ? 'mark' : ''}">
          <td>W${i + 1}　${md(w.start)}–${md(w.end)}</td>
          <td>${fmt(wDays[i])}</td>${cells(rowNums(i))}
        </tr>`).join('')}${weeks.length ? `<tr class="total">
          <td>All　${md(weeks[0].start)}–${md(weeks[weeks.length - 1].end)}</td>
          <td>${fmt(allDays)}</td>${cells(allNums)}
        </tr>` : ''}</tbody></table>`;
      const tbl = $(cfg.pfx + 'WeekTbl').querySelector('table');
      const c1 = tbl && tbl.querySelector('th');
      if (tbl && c1) tbl.style.setProperty('--cg-week-c1', c1.getBoundingClientRect().width + 'px');
    }
    let labels = months.map(x => `${x.m}月`);
    let actual = months.map(x => {
      if (x.m > filterM) return null;
      return isYear ? thruRate(months, x.m, 'lease', 'n') * 100 : x.rate * 100;
    });
    let yoyLine = months.map(x => isYear ? thruRate(months, x.m, 'yoyLease', 'yoyN') * 100 : x.yoyRate * 100);
    if (isWeek) {
      labels = weeks.map((_, i) => 'W' + (i + 1));
      actual = weekAct;
      yoyLine = weekYoy;
    } else if (grain === 'day') {
      const dim = new Date(y, viewM, 0).getDate();
      const actRows = monthRowsFg.rows || [];
      const yoyRowsFg = monthRowsFg.yoyRows || [];
      const dayRate = (list, s, e) => {
        const rows = list.filter(r => startIn(r, s, e));
        const n = rows.length;
        return n ? rows.filter(cfg.isHit).length / n * 100 : 0;
      };
      labels = Array.from({ length: dim }, (_, i) => `${viewM}/${i + 1}`);
      actual = Array.from({ length: dim }, (_, i) => {
        const dt = new Date(y, viewM - 1, i + 1);
        return dayRate(actRows, dt, dt);
      });
      yoyLine = Array.from({ length: dim }, (_, i) => {
        const s = new Date(y - 1, viewM - 1, i + 1);
        return dayRate(yoyRowsFg, s, s);
      });
    }
    $(cfg.pfx + 'ChartTitle').textContent = grain === 'day'
      ? `${viewM}月逐日${cfg.rateName}趨勢`
      : grain === 'week'
        ? `${viewM}月週別${cfg.rateName}趨勢`
        : (isYear ? `1–${viewM}月累計${cfg.rateName}趨勢` : `1–12月${cfg.rateName}趨勢`);
    $(cfg.pfx + 'ChartNote').textContent = isWeek
      ? `深藍柱為${cfg.rateName}（起租日歸月、送審日歸週）、綠線為去年同期；週期表明細為${cfg.pieceN}。`
      : grain === 'day'
        ? `深藍柱為${cfg.rateName}、綠線為去年同期。`
        : `深藍柱為${cfg.rateName}、綠線為去年同期；${filterM < 12 ? `${filterM + 1}–12月尚未結算` : '全年已列入'}。點柱切換月份。`;
    const bandPlugin = {
      id: cfg.pfx + 'Band',
      beforeDraw(chart) {
        if (isYear || fineGrain) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        const w = bw + 10;
        ctx.save();
        ctx.fillStyle = '#e8eef6';
        ctx.fillRect(pt.x - w / 2, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const fmtPct = v => (Math.round(Number(v) * 10) / 10).toFixed(1);
    const labelPlugin = {
      id: cfg.pfx + 'Labels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            if (di === 0 && !fineGrain && i + 1 > filterM) {
              ctx.fillStyle = '#94a3b8';
              ctx.fillText('未結算', pt.x, chartArea.bottom - 6);
              ctx.restore();
              return;
            }
            if (v == null || !pt) { ctx.restore(); return; }
            if (di === 0) {
              ctx.fillStyle = '#fff';
              const base = pt.base != null ? pt.base : chartArea.bottom;
              const h = Math.abs(base - pt.y);
              if (h > 16) {
                ctx.textBaseline = 'middle';
                ctx.fillText(fmtPct(v), pt.x, (pt.y + base) / 2);
              } else {
                ctx.fillStyle = '#1e4a7a';
                ctx.textBaseline = 'bottom';
                ctx.fillText(fmtPct(v), pt.x, pt.y - 4);
              }
            } else {
              ctx.fillStyle = ds.borderColor || '#64748b';
              ctx.fillText(fmtPct(v), pt.x, pt.y - 4);
            }
            ctx.restore();
          });
        });
      }
    };
    const hide = state[cfg.pfx + 'Hide'] || {};
    upsert(cfg.pfx + 'Chart', 'bar', labels, [
      {
        type: 'bar', label: '實績', data: actual, hidden: !!hide['實績'],
        backgroundColor: '#1e4a7a', borderRadius: 3, order: 3,
        barPercentage: fineGrain ? 0.72 : 0.55, categoryPercentage: 0.78, maxBarThickness: fineGrain ? 18 : 26
      },
      {
        type: 'line', label: '同期', data: yoyLine, hidden: !!hide['同期'],
        borderColor: '#22c55e',
        backgroundColor: '#fff', tension: 0.25, pointRadius: 3, pointHoverRadius: 4,
        fill: false, spanGaps: true, borderWidth: 2, order: 1,
        pointBackgroundColor: '#86efac', pointBorderColor: '#22c55e', pointBorderWidth: 2
      }
    ], {
      plugins: { legend: { display: false } },
      layout: { padding: { top: 2, right: 4 } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (fineGrain || !els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state[cfg.pfx + 'Pick'] = i;
        state[cfg.pfx + 'Grain'] = 'month';
        renderCityRateGrow(cfg.kind);
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: fineGrain ? 10 : 11 }, color: '#64748b', maxRotation: 0, autoSkip: true } },
        y: {
          beginAtZero: true, suggestedMax: cfg.yMax,
          grid: { color: '#eef2f7' },
          ticks: { font: { size: 10 }, color: '#94a3b8', callback: v => v + '%' }
        }
      }
    }, [bandPlugin, labelPlugin]);
    if ($(cfg.pfx + 'Legend')) {
      $(cfg.pfx + 'Legend').querySelectorAll(`[data-${cfg.ds}-ds]`).forEach(b => {
        b.classList.toggle('off', !!hide[b.dataset[cfg.ds + 'Ds']]);
      });
    }
    const unitHead = isYear
      ? `${tblTh(cfg.pfx, 'name', '縣市區域')}${tblTh(cfg.pfx, 'n', `1–${viewM}月`)}${tblTh(cfg.pfx, 'd', '累計差異')}${tblTh(cfg.pfx, 'yoy', `同期1–${viewM}月`)}${tblTh(cfg.pfx, 'yoyP', '同期比')}`
      : `${tblTh(cfg.pfx, 'name', '縣市區域')}${tblTh(cfg.pfx, 'n', `${viewM}月`)}${tblTh(cfg.pfx, 'last', `${pm}月`)}${tblTh(cfg.pfx, 'd', '差異')}${tblTh(cfg.pfx, 'lastP', '上月比')}${tblTh(cfg.pfx, 'yoy', '同期')}${tblTh(cfg.pfx, 'yoyP', '同期比')}`;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-${cfg.ds}-open="${esc(node.id)}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      const dPp = (node.c.rate - node.c.lastRate) * 100;
      const yoyP = (node.c.rate - node.c.yoyRate) * 100;
      const ownerNode = node.kind === 'office' ? { id: node.so, name: node.name } : node;
      if (isYear) {
        html.push(`<tr class="${on}" data-${cfg.ds}-focus="${esc(node.id)}">
          ${unitCellHtml(ownerNode, depth, tog)}
          <td class="v num-hit" data-${cfg.ds}-months="${esc(node.id)}">${rateTxtN(node.c.rate)}</td>
          ${crabTd(crabPpTxt(dPp), crabCls(dPp))}
          <td class="v num-hit" data-${cfg.ds}-months="${esc(node.id)}">${rateTxtN(node.c.yoyRate)}</td>
          ${crabTd(crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      } else {
        html.push(`<tr class="${on}" data-${cfg.ds}-focus="${esc(node.id)}">
          ${unitCellHtml(ownerNode, depth, tog)}
          <td class="v num-hit" data-${cfg.ds}-months="${esc(node.id)}">${rateTxtN(node.c.rate)}</td>
          <td class="v num-hit" data-${cfg.ds}-months="${esc(node.id)}">${rateTxtN(node.c.lastRate)}</td>
          ${crabTd(crabPpTxt(dPp), crabCls(dPp))}
          ${crabTd(crabPpTxt(dPp), crabCls(dPp))}
          <td class="v num-hit" data-${cfg.ds}-months="${esc(node.id)}">${rateTxtN(node.c.yoyRate)}</td>
          ${crabTd(crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      }
      if (monthOpen.has(node.id)) {
        html.push(`<tr class="crab-mdetail"><td colspan="${isYear ? 5 : 7}"><table class="crab-mini"><thead><tr>
          <th>月</th><th>${esc(cfg.rateName)}</th><th>去年同月</th><th>同期比</th>
        </tr></thead><tbody>${node.months.map(x => {
          const yp = (x.rate - x.yoyRate) * 100;
          return `<tr class="${x.m === viewM ? 'on' : ''}">
            <td>${x.m}月</td><td>${rateTxtN(x.rate)}</td><td>${rateTxtN(x.yoyRate)}</td>
            <td class="${crabCls(yp)}">${crabPpTxt(yp)}</td>
          </tr>`;
        }).join('')}</tbody></table></td></tr>`);
      }
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if ($(cfg.pfx + 'UnitNote')) {
      $(cfg.pfx + 'UnitNote').textContent = isYear
        ? `點縣市區域查閱｜點數字展開月細｜1–${viewM}月對去年1–${viewM}月｜數字為${cfg.rateName}`
        : `點縣市區域查閱｜點數字展開月細｜上月為${pm}月｜縣市展開為營業處｜數字為${cfg.rateName}`;
    }
    if ($(cfg.pfx + 'UnitTbl')) {
      $(cfg.pfx + 'UnitTbl').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>${unitHead}</tr></thead><tbody>${html.join('')}</tbody></table>`;
    }
    const rankRows = isYear ? (root.ytdRows || root.c.rows || []) : (((root.months || [])[viewM - 1] || {}).rows || root.c.rows || []);
    renderCityRateRank3($(cfg.pfx + 'OffRank'), rankRows, cfg);
    renderCityRateGrowStaff(cfg, fc.rows || [], focusNode.name || officeLab);
  }
  function renderCityRateGrowStaff(cfg, rows, scopeName) {
    const box = $(cfg.pfx + 'StaffBox');
    if (!box) return;
    bindStaffBox(cfg.pfx + 'StaffBox', cfg.staffKind);
    box.classList.toggle('hidden', !state[cfg.pfx + 'StaffOpen']);
    if (!state[cfg.pfx + 'StaffOpen']) {
      if (state.staffCase && state.staffCase.kind === cfg.staffKind) state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => ({
      ...p, total: p.rows.length, hit: p.rows.filter(cfg.isHit).length
    })), state[cfg.pfx + 'StaffSort'] || 'total', state[cfg.pfx + 'StaffDir'] || 'desc');
    staffPeople[cfg.staffKind] = people;
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ ' + esc(cfg.staffHead))}
      <p class="src-staff-k">${esc(cfg.pieceN)} ${fmt(people.reduce((s, p) => s + p.hit, 0))} 件。點數字展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office" class="${staffSortMark(cfg.staffKind, 'office')}">業務營業處</th>
        <th data-sort="name" class="${staffSortMark(cfg.staffKind, 'name')}">業務</th>
        <th data-sort="hit" class="${staffSortMark(cfg.staffKind, 'hit')}">${esc(cfg.staffCol)}</th>
        <th data-sort="total" class="${staffSortMark(cfg.staffKind, 'total')}">件數</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.hit, 'hit')}${numTd(p.total, 'total')}
        </tr>`).join('') || '<tr><td colspan="4">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel(cfg.staffKind)}`;
  }

  function leaseOfficeSet(rows) {
    return new Set((rows || []).filter(isLeaseCt).map(r => r.so).filter(o => SALES_OFFICES.includes(o)));
  }
  function mgmtToLeaseRows(year, month) {
    const start = new Date(year, month - 1, 1);
    const end = monthEnd(new Date(year, month - 1, 1));
    const pool = cachedPool('toLease', () => uniqueById(ROWS.filter(r =>
      passFilters(r, { ignoreType: true }) &&
      r.ft === '代管轉包租' &&
      isPerf(r)
    )));
    return sliceByRange(pool, start, end, null);
  }
  function rateGrowCfg(kind) {
    kind = dashKind(kind);
    if (kind === 'weak') {
      return {
        kind, pfx: 'wkGrow', ds: 'wkgrow',
        title: '政策戶比率達成與成長分析',
        rateName: '政策戶比率', piece: '政策戶', pieceShort: '政策', pieceN: '政策戶件數',
        offN: '有業績營業處數', tgtName: '目標政策戶比率',
        formula: '政策戶比率＝（轉租＋代管中第一類＋第二類）／（轉租＋代管）',
        monthRows: (y, m) => leaseNewRows(new Date(y, m - 1, 1), monthEnd(new Date(y, m - 1, 1)), null, 'weak'),
        isHit: r => isWeak1(r) || isWeak2(r),
        officeSet: salesOfficeSet,
        card4: 'ytd', yMax: 70, staffKind: 'wkGrow',
        staffHead: '政策戶比率業務明細', staffCol: '政策戶件'
      };
    }
    if (kind === 'new') {
      return {
        kind, pfx: 'nwGrow', ds: 'nwgrow',
        title: '新件率達成與成長分析',
        rateName: '新件率', piece: '新件', pieceShort: '新件', pieceN: '新件件數',
        offN: '有業績營業處數', tgtName: '目標新件率',
        formula: '新件率＝（新件＋既存租約）／新媒合總件數',
        monthRows: (y, m) => leaseNewRows(new Date(y, m - 1, 1), monthEnd(new Date(y, m - 1, 1)), null, 'new'),
        isHit: isNewRateHit,
        officeSet: salesOfficeSet,
        card4: 'ytd', yMax: 100, staffKind: 'nwGrow',
        staffHead: '新件率業務明細', staffCol: '新件＋既存'
      };
    }
    return {
      kind: 'lease', pfx: 'lzGrow', ds: 'lzgrow',
      title: '包租率達成與成長分析',
      rateName: '包租率', piece: '包租', pieceShort: '包租', pieceN: '包租件數',
      offN: '有業績營業處數', tgtName: '目標包租率',
      formula: null,
      monthRows: (y, m) => leaseNewRows(new Date(y, m - 1, 1), monthEnd(new Date(y, m - 1, 1)), null, 'lease'),
      isHit: isLeaseCt,
      officeSet: salesOfficeSet,
      card4: 'yr3', yMax: 70, staffKind: 'lzGrow',
      staffHead: '包租率業務明細', staffCol: '包租件'
    };
  }
  function renderLzGrowAnalysis() { renderRateGrow('lease'); }
  function renderWkGrowAnalysis() { renderRateGrow('weak'); }
  function renderNwGrowAnalysis() { renderRateGrow('new'); }
  function renderRateGrow(kind) {
    const cfg = rateGrowCfg(kind);
    const el = $(cfg.pfx + 'Kpis');
    if (!el) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state[cfg.pfx + 'Grain'] || 'month';
    const isYear = grain === 'year';
    const pick = state[cfg.pfx + 'Pick'] || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const prev = addMonths(new Date(y, viewM - 1, 1), -1);
    const py = prev.getFullYear(), pm = prev.getMonth() + 1;
    const typeLab = leaseTypeShort() || '新媒合';
    const officeLab = ddLabel('office');
    const rocY = y - 1911;
    const tgtRate = dashTarget(cfg.kind);
    const monthsAll = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return { m, rows: cfg.monthRows(y, m), yoyRows: cfg.monthRows(y - 1, m) };
    });
    const lastYearLast = cfg.monthRows(py, pm);
    const toLeaseAll = cfg.kind === 'lease'
      ? Array.from({ length: 12 }, (_, i) => ({
          m: i + 1,
          rows: mgmtToLeaseRows(y, i + 1),
          yoyRows: mgmtToLeaseRows(y - 1, i + 1)
        }))
      : [];
    const lastToLeaseAll = cfg.kind === 'lease' ? mgmtToLeaseRows(py, pm) : [];
    const keepOf = set => r => officeSetHasRow(set, r, r.so);
    const pack = rows => {
      const n = (rows || []).length;
      const lease = (rows || []).filter(cfg.isHit).length;
      return { n, lease, rate: n ? lease / n : 0, offN: cfg.officeSet(rows).size, rows: rows || [] };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const set = unitOfficeSet(node.id);
      const keep = keepOf(set);
      const mm = monthsAll.map(x => {
        const rows = x.rows.filter(keep);
        const yoyRows = x.yoyRows.filter(keep);
        const a = pack(rows), b = pack(yoyRows);
        return { m: x.m, rows, yoyRows, n: a.n, lease: a.lease, rate: a.rate, yoyN: b.n, yoyLease: b.lease, yoyRate: b.rate };
      });
      const lastRows = lastYearLast.filter(keep);
      const lastP = pack(lastRows);
      const ytdRows = mm.filter(x => x.m <= viewM).flatMap(x => x.rows);
      const ytdYoyRows = mm.filter(x => x.m <= viewM).flatMap(x => x.yoyRows);
      const now = mm[viewM - 1];
      const ytd = pack(ytdRows);
      const ytdYoy = pack(ytdYoyRows);
      const nowP = pack(now.rows);
      const toLeaseN = src => (src || []).filter(keep).length;
      const toNow = cfg.kind === 'lease' ? toLeaseN((toLeaseAll[viewM - 1] || {}).rows) : 0;
      const toLast = cfg.kind === 'lease' ? toLeaseN(lastToLeaseAll) : 0;
      const toYoy = cfg.kind === 'lease' ? toLeaseN((toLeaseAll[viewM - 1] || {}).yoyRows) : 0;
      const toYtd = cfg.kind === 'lease' ? toLeaseAll.filter(x => x.m <= viewM).flatMap(x => x.rows).filter(keep).length : 0;
      const toYtdYoy = cfg.kind === 'lease' ? toLeaseAll.filter(x => x.m <= viewM).flatMap(x => x.yoyRows).filter(keep).length : 0;
      return {
        ...node, kids, months: mm, lastRows, ytdRows,
        c: {
          n: isYear ? ytd.n : nowP.n,
          lease: isYear ? ytd.lease : nowP.lease,
          rate: isYear ? ytd.rate : nowP.rate,
          last: isYear ? ytdYoy.n : lastP.n,
          lastLease: isYear ? ytdYoy.lease : lastP.lease,
          lastRate: isYear ? ytdYoy.rate : lastP.rate,
          yoy: isYear ? ytdYoy.n : now.yoyN,
          yoyLease: isYear ? ytdYoy.lease : now.yoyLease,
          yoyRate: isYear ? ytdYoy.rate : now.yoyRate,
          offN: isYear ? ytd.offN : nowP.offN,
          lastOff: isYear ? 0 : lastP.offN,
          yoyOff: isYear ? ytdYoy.offN : pack(now.yoyRows).offN,
          toLease: isYear ? toYtd : toNow,
          lastToLease: isYear ? toYtdYoy : toLast,
          yoyToLease: isYear ? toYtdYoy : toYoy,
          rows: isYear ? ytdRows : now.rows
        }
      };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.n) || decorate(scopedUnitTree());
    const rgSort = state[cfg.pfx + 'TblSort'] || '';
    if (rgSort) {
      sortUnitTree(root, n => {
        if (rgSort === 'name') return n.name;
        if (rgSort === 'n' || rgSort === 'rate') return n.c.rate;
        if (rgSort === 'last') return n.c.lastRate;
        if (rgSort === 'd' || rgSort === 'lastP') return n.c.rate - n.c.lastRate;
        if (rgSort === 'yoy') return n.c.yoyRate;
        if (rgSort === 'yoyP') return n.c.rate - n.c.yoyRate;
        return n.c.rate;
      }, state[cfg.pfx + 'TblDir'] || 'desc');
    }
    const open = new Set(state[cfg.pfx + 'Open'] || []);
    const monthOpen = new Set(state[cfg.pfx + 'MonthOpen'] || []);
    if (!findUnitNode(root, state[cfg.pfx + 'Focus'] || '')) state[cfg.pfx + 'Focus'] = root.id;
    const focus = state[cfg.pfx + 'Focus'] || root.id;
    const focusNode = findUnitNode(root, focus) || root;
    const months = focusNode.months;
    const sumThru = (list, thru, key) => list.filter(x => x.m <= thru).reduce((s, x) => s + x[key], 0);
    const thruRate = (list, thru, leaseK, nK) => {
      const n = sumThru(list, thru, nK);
      return n ? sumThru(list, thru, leaseK) / n : 0;
    };
    const fc = focusNode.c;
    const rate = fc.rate, lastRate = fc.lastRate, yoyRate = fc.yoyRate;
    const hit = tgtRate ? rate / tgtRate : 0;
    const lastHit = tgtRate ? lastRate / tgtRate : 0;
    const ytdR = isYear ? rate : thruRate(months, viewM, 'lease', 'n');
    const ytdHit = tgtRate ? ytdR / tgtRate : 0;
    const ytdYoyR = isYear ? yoyRate : thruRate(months, viewM, 'yoyLease', 'yoyN');
    const momPp = (rate - lastRate) * 100;
    const yoyPp = (rate - yoyRate) * 100;
    const ytdPp = (ytdR - ytdYoyR) * 100;
    if ($(cfg.pfx + 'Seg')) $(cfg.pfx + 'Seg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($(cfg.pfx + 'StaffBtn')) $(cfg.pfx + 'StaffBtn').classList.toggle('on', !!state[cfg.pfx + 'StaffOpen']);
    $(cfg.pfx + 'Title').textContent = cfg.title;
    $(cfg.pfx + 'Meta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ ${typeLab} ｜ ${cfg.formula || (cfg.rateName + '＝' + cfg.piece + '件／' + typeLab)} ｜ 目標 ${ (tgtRate * 100).toFixed(0) }% ｜ 目前單位：${focusNode.name}｜點線切換月份`;
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const lastLab = `${pm}月`;
    const pctHtml = p => {
      if (p == null || !isFinite(p)) return '—';
      const cls = crabCls(p);
      const t = crabPpTxt(p);
      return cls ? `<span class="${cls}">${t}</span>` : t;
    };
    const rateTxtN = v => `${((v || 0) * 100).toFixed(1)}%`;
    const lastPack = pack(focusNode.lastRows || []);
    const nowMonthPack = pack((months[viewM - 1] || {}).rows || []);
    const momPpCard = (nowMonthPack.rate - lastPack.rate) * 100;
    const yr3N = (fc.rows || []).filter(r => isMgmtCt(r) && isThreeYearTerm(r)).length;
    const ytdLeaseN = sumThru(months, viewM, 'lease');
    const ytdTotalN = sumThru(months, viewM, 'n');
    const kpi4 = cfg.card4 === 'ytd'
      ? `<div class="card kpi">
        <div class="k">1–${viewM}月累計${cfg.rateName}</div>
        <div class="v">${rateTxtN(ytdR)}</div>
        <div class="s">${cfg.pieceShort}${fmt(ytdLeaseN)}／${fmt(ytdTotalN)}件</div>
      </div>`
      : `<div class="card kpi">
        <div class="k">簽三年代管件數</div>
        <div class="v">${fmt(yr3N)}<span class="unit"> 件</span></div>
        <div class="s">占總數 ${rateTxt(yr3N, fc.n, 1)}</div>
      </div>`;
    $(cfg.pfx + 'Kpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${lab}${cfg.rateName}</div>
        <div class="v">${rateTxtN(rate)}</div>
        <div class="s">目標${(tgtRate * 100).toFixed(0)}%（${pctHtml((rate - tgtRate) * 100)}）</div>
      </div>
      <div class="card kpi ${momPpCard < 0 ? 'down' : (momPpCard > 0 ? 'up' : '')}">
        <div class="k">上月成長</div>
        <div class="v">${pctHtml(momPpCard)}</div>
        <div class="s">${lastLab}${rateTxtN(lastPack.rate)}｜${cfg.pieceShort}${fmt(lastPack.lease)}／${fmt(lastPack.n)}件</div>
      </div>
      <div class="card kpi ${yoyPp < 0 ? 'down' : (yoyPp > 0 ? 'up' : '')}">
        <div class="k">同期成長</div>
        <div class="v">${pctHtml(yoyPp)}</div>
        <div class="s">同期${rateTxtN(yoyRate)}｜${cfg.pieceShort}${fmt(fc.yoyLease)}／${fmt(fc.yoy)}件</div>
      </div>
      ${kpi4}`;
    const dash = '—';
    const dOff = fc.offN - fc.lastOff;
    const dLease = fc.lease - fc.lastLease;
    const yoyOffPct = fc.yoyOff ? (fc.offN - fc.yoyOff) / fc.yoyOff * 100 : null;
    const yoyLeasePct = fc.yoyLease ? (fc.lease - fc.yoyLease) / fc.yoyLease * 100 : null;
    const cmpHead = isYear
      ? `<th>比較項目</th><th>1–${viewM}月</th><th>累計差異</th><th>同期1–${viewM}月</th><th>同期比</th>`
      : `<th>比較項目</th><th>${viewM}月</th><th>${pm}月</th><th>差異</th><th>上月比</th><th>同期</th><th>同期比</th>`;
    const yearRows = `
      <tr><td>${cfg.offN}</td><td>${fmt(fc.offN)}</td>${crabTd(crabSigned(fc.offN - fc.yoyOff) + '處', crabCls(fc.offN - fc.yoyOff))}<td>${fmt(fc.yoyOff)}</td>${crabTd(fc.yoyOff ? crabPpTxt(yoyOffPct) : dash, crabCls(yoyOffPct))}</tr>
      <tr class="mark"><td>${cfg.rateName}</td><td>${rateTxtN(rate)}</td>${crabTd(crabPpTxt(yoyPp), crabCls(yoyPp))}<td>${rateTxtN(yoyRate)}</td>${crabTd(crabPpTxt(yoyPp), crabCls(yoyPp))}</tr>
      <tr><td>${cfg.pieceN}</td><td>${fmt(fc.lease)}</td>${crabTd(crabSigned(fc.lease - fc.yoyLease), crabCls(fc.lease - fc.yoyLease))}<td>${fmt(fc.yoyLease)}</td>${crabTd(fc.yoyLease ? crabPpTxt(yoyLeasePct) : dash, crabCls(yoyLeasePct))}</tr>
      <tr><td>總件數</td><td>${fmt(fc.n)}</td>${crabTd(crabSigned(fc.n - fc.yoy), crabCls(fc.n - fc.yoy))}<td>${fmt(fc.yoy)}</td>${crabTd(fc.yoy ? crabPpTxt((fc.n - fc.yoy) / fc.yoy * 100) : dash, crabCls(fc.n - fc.yoy))}</tr>
      <tr><td>${cfg.tgtName}</td><td>${rateTxtN(tgtRate)}</td><td>${dash}</td><td>${rateTxtN(tgtRate)}</td><td>${dash}</td></tr>
      <tr><td>目標達成率</td><td>${rateTxtN(hit)}</td>${crabTd(crabPpTxt((hit - (tgtRate ? yoyRate / tgtRate : 0)) * 100), crabCls(hit - (tgtRate ? yoyRate / tgtRate : 0)))}<td>${rateTxtN(tgtRate ? yoyRate / tgtRate : 0)}</td><td>${dash}</td></tr>${cfg.kind === 'lease' ? `
      <tr><td>代管轉包租</td><td>${fmt(fc.toLease)}</td>${crabTd(crabSigned(fc.toLease - fc.yoyToLease), crabCls(fc.toLease - fc.yoyToLease))}<td>${fmt(fc.yoyToLease)}</td>${crabTd(fc.yoyToLease ? crabPpTxt((fc.toLease - fc.yoyToLease) / fc.yoyToLease * 100) : dash, crabCls(fc.toLease - fc.yoyToLease))}</tr>` : ''}`;
    const monthRowsHtml = `
      <tr><td>${cfg.offN}</td><td>${fmt(fc.offN)}</td><td>${fmt(fc.lastOff)}</td>
        ${crabTd(crabSigned(dOff) + '處', crabCls(dOff))}
        ${crabTd(crabMomTxt(fc.offN, fc.lastOff), crabCls(dOff))}
        <td>${fmt(fc.yoyOff)}</td>${crabTd(fc.yoyOff ? crabPpTxt(yoyOffPct) : dash, crabCls(yoyOffPct))}</tr>
      <tr class="mark"><td>${cfg.rateName}</td><td>${rateTxtN(rate)}</td><td>${rateTxtN(lastRate)}</td>
        ${crabTd(crabPpTxt(momPp), crabCls(momPp))}
        ${crabTd(crabPpTxt(momPp), crabCls(momPp))}
        <td>${rateTxtN(yoyRate)}</td>${crabTd(crabPpTxt(yoyPp), crabCls(yoyPp))}</tr>
      <tr><td>${cfg.pieceN}</td><td>${fmt(fc.lease)}</td><td>${fmt(fc.lastLease)}</td>
        ${crabTd(crabSigned(dLease), crabCls(dLease))}
        ${crabTd(crabMomTxt(fc.lease, fc.lastLease), crabCls(dLease))}
        <td>${fmt(fc.yoyLease)}</td>${crabTd(fc.yoyLease ? crabPpTxt(yoyLeasePct) : dash, crabCls(yoyLeasePct))}</tr>
      <tr><td>總件數</td><td>${fmt(fc.n)}</td><td>${fmt(fc.last)}</td>
        ${crabTd(crabSigned(fc.n - fc.last), crabCls(fc.n - fc.last))}
        ${crabTd(crabMomTxt(fc.n, fc.last), crabCls(fc.n - fc.last))}
        <td>${fmt(fc.yoy)}</td>${crabTd(fc.yoy ? crabPpTxt((fc.n - fc.yoy) / fc.yoy * 100) : dash, crabCls(fc.n - fc.yoy))}</tr>
      <tr><td>${cfg.tgtName}</td><td>${rateTxtN(tgtRate)}</td><td>${rateTxtN(tgtRate)}</td>
        ${crabTd('0.0%', '')}<td>${dash}</td><td>${rateTxtN(tgtRate)}</td><td>${dash}</td></tr>
      <tr><td>目標達成率</td><td>${rateTxtN(hit)}</td><td>${rateTxtN(lastHit)}</td>
        ${crabTd(crabPpTxt((hit - lastHit) * 100), crabCls(hit - lastHit))}
        ${crabTd(crabPpTxt((hit - lastHit) * 100), crabCls(hit - lastHit))}
        <td>${rateTxtN(tgtRate ? yoyRate / tgtRate : 0)}</td>
        ${crabTd(crabPpTxt((hit - (tgtRate ? yoyRate / tgtRate : 0)) * 100), crabCls(hit - (tgtRate ? yoyRate / tgtRate : 0)))}</tr>${cfg.kind === 'lease' ? `
      <tr><td>代管轉包租</td><td>${fmt(fc.toLease)}</td><td>${fmt(fc.lastToLease)}</td>
        ${crabTd(crabSigned(fc.toLease - fc.lastToLease), crabCls(fc.toLease - fc.lastToLease))}
        ${crabTd(crabMomTxt(fc.toLease, fc.lastToLease), crabCls(fc.toLease - fc.lastToLease))}
        <td>${fmt(fc.yoyToLease)}</td>
        ${crabTd(fc.yoyToLease ? crabPpTxt((fc.toLease - fc.yoyToLease) / fc.yoyToLease * 100) : dash, crabCls(fc.toLease - fc.yoyToLease))}</tr>` : ''}`;
    $(cfg.pfx + 'CmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>${cmpHead}</tr></thead><tbody>${isYear ? yearRows : monthRowsHtml}</tbody></table>`;
    const offNow = cfg.officeSet(fc.rows);
    const offPrev = cfg.officeSet(isYear
      ? (focusNode.months || []).filter(x => x.m <= viewM).flatMap(x => x.yoyRows || [])
      : (focusNode.lastRows || []));
    const offAdded = [...offNow].filter(o => !offPrev.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    const offDropped = [...offPrev].filter(o => !offNow.has(o)).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    const offBaseLab = isYear ? '去年同期' : `${pm}月`;
    const offBits = [];
    if (offDropped.length) offBits.push(`減少${offDropped.join('、')}`);
    if (offAdded.length) offBits.push(`新增${offAdded.join('、')}`);
    const offLine = offBits.length
      ? `${cfg.offN}${fmt(fc.offN)}處，較${offBaseLab}${offBits.join('，')}。`
      : `${cfg.offN}${fmt(fc.offN)}處，與${offBaseLab}相同。`;
    const gapPp = (tgtRate - rate) * 100;
    const peakR = [...(focusNode.months || []).filter(x => x.m <= viewM)].sort((a, b) => b.rate - a.rate)[0];
    const momBody = Math.abs(momPp) < 0.05
      ? `${viewM}月${cfg.rateName}與${pm}月持平（${rateTxtN(rate)}）。`
      : `${viewM}月${cfg.rateName}較${pm}月${momPp < 0 ? '降' : '升'}${Math.abs(momPp).toFixed(1)}%（${rateTxtN(rate)}）。`;
    const yoyBody = isYear
      ? `1至${viewM}月${cfg.rateName}${rateTxtN(rate)}，較去年同期${rateTxtN(yoyRate)}${yoyPp >= 0 ? '升' : '降'}${Math.abs(yoyPp).toFixed(1)}%。`
      : `較去年同月${yoyPp >= 0 ? '升' : '降'}${Math.abs(yoyPp).toFixed(1)}%（同期${rateTxtN(yoyRate)}）。`;
    const tgtBody = `${lab}達成率${(hit * 100).toFixed(1)}%，${rate < tgtRate ? `低於目標 ${Math.abs(gapPp).toFixed(1)}%` : `已達或超過 ${(tgtRate * 100).toFixed(0)}% 目標`}。`;
    const ytdBody = `1–${viewM}月累計${cfg.rateName}${rateTxtN(ytdR)}，達成率${(ytdHit * 100).toFixed(1)}%${peakR ? `，單月最高${peakR.m}月${rateTxtN(peakR.rate)}` : ''}。`;
    const offBody = `${offLine}`;
    $(cfg.pfx + 'Judge').innerHTML = `<h4>管理結論（${esc(focusNode.name)}）</h4>
      ${isYear ? '' : judgeP('上月比', momBody)}
      ${judgeP('同期比', yoyBody)}
      ${judgeP('目標比', tgtBody)}
      ${judgeP('單位差異', offBody)}
      ${judgeP('累計', ytdBody)}`;
    const labels = months.map(x => `${x.m}月`);
    const actual = months.map(x => {
      if (x.m > filterM) return null;
      return (isYear ? thruRate(months, x.m, 'lease', 'n') : x.rate) * 100;
    });
    const yoyLine = months.map(x => (isYear ? thruRate(months, x.m, 'yoyLease', 'yoyN') : x.yoyRate) * 100);
    const tgtLine = months.map(() => tgtRate * 100);
    $(cfg.pfx + 'ChartTitle').textContent = isYear ? `1–${viewM}月累計${cfg.rateName}` : `1–12月${cfg.rateName}趨勢`;
    $(cfg.pfx + 'ChartNote').textContent = `藍線為${cfg.rateName}、綠線為去年同期、深藍線為目標 ${(tgtRate * 100).toFixed(0)}%；${filterM < 12 ? `${filterM + 1}–12月以近3月均值推估` : '全年已列入'}。點線切換月份。`;
    const last3Rates = months.filter(x => x.m < filterM && x.m >= filterM - 3).map(x =>
      (isYear ? thruRate(months, x.m, 'lease', 'n') : x.rate) * 100
    );
    const pred = last3Rates.length ? last3Rates.reduce((s, v) => s + v, 0) / last3Rates.length : null;
    const fData = months.map((_, i) => {
      if (i + 1 < filterM) return null;
      if (i + 1 === filterM) return actual[i];
      return pred;
    });
    const bandPlugin = {
      id: cfg.pfx + 'Band',
      beforeDraw(chart) {
        if (isYear) return;
        const meta = chart.getDatasetMeta(1);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const w = 36;
        ctx.save();
        ctx.fillStyle = 'rgba(59,130,246,.07)';
        ctx.fillRect(pt.x - w / 2, chartArea.top, w, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: cfg.pfx + 'Labels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        const em = 12;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          const isPred = ds.label === '預測值';
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            let below = isPred;
            let y = below ? pt.y + em : pt.y - em;
            if (!below && chartArea && y < chartArea.top + 2) {
              below = true;
              y = pt.y + em;
            }
            ctx.save();
            ctx.fillStyle = ds.borderColor || '#334155';
            ctx.font = '10px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = below ? 'top' : 'bottom';
            ctx.fillText(Number(v).toFixed(1), pt.x, y);
            ctx.restore();
          });
        });
      }
    };
    const tideFill = (ctx) => {
      const { chart } = ctx;
      const area = chart && chart.chartArea;
      if (!area) return 'rgba(59,130,246,0.18)';
      const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
      g.addColorStop(0, 'rgba(37,99,235,0.42)');
      g.addColorStop(0.45, 'rgba(96,165,250,0.22)');
      g.addColorStop(1, 'rgba(191,219,254,0.04)');
      return g;
    };
    const lineOpt = (label, data, color, dash, tide, hidden) => ({
      label, data, hidden: !!hidden,
      borderColor: color,
      backgroundColor: tide ? tideFill : '#fff',
      tension: .35, pointRadius: 4, pointHoverRadius: 5,
      fill: tide ? 'origin' : false, spanGaps: true,
      borderDash: dash && dash.length ? dash : [],
      borderWidth: 2.75,
      pointBackgroundColor: '#fff',
      pointBorderColor: color,
      pointBorderWidth: 2,
      ...(dash && dash.length ? { segment: { borderDash: () => dash } } : {})
    });
    const hide = state[cfg.pfx + 'Hide'] || {};
    upsert(cfg.pfx + 'Chart', 'line', labels, [
      lineOpt('目標', tgtLine, C_TARGET, null, false, hide['目標']),
      lineOpt('實績', actual, C_ACTUAL, null, true, hide['實績']),
      lineOpt('預測值', fData, C_ACTUAL, [8, 6], false, hide['實績']),
      lineOpt('同期', yoyLine, C_YOY, null, false, hide['同期'])
    ], {
      plugins: { legend: { display: false }, filler: { propagate: false } },
      clip: false,
      layout: { padding: { top: 8, right: 8, left: 4, bottom: 2 } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (!els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state[cfg.pfx + 'Pick'] = i;
        state[cfg.pfx + 'Grain'] = 'month';
        renderRateGrow(cfg.kind);
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: {
          min: 0, max: cfg.yMax, grid: { color: '#f1f5f9' },
          ticks: { font: { size: 10 }, color: '#94a3b8', callback: v => v + '%' },
          border: { display: false }
        }
      }
    }, [bandPlugin, labelPlugin]);
    if ($(cfg.pfx + 'Legend')) {
      $(cfg.pfx + 'Legend').querySelectorAll(`[data-${cfg.ds}-ds]`).forEach(b => {
        b.classList.toggle('off', !!hide[b.dataset[cfg.ds + 'Ds']]);
      });
    }
    const unitHead = isYear
      ? `${tblTh(cfg.pfx, 'name', '單位／擔當者')}${tblTh(cfg.pfx, 'n', `1–${viewM}月`)}${tblTh(cfg.pfx, 'd', '累計差異')}${tblTh(cfg.pfx, 'yoy', `同期1–${viewM}月`)}${tblTh(cfg.pfx, 'yoyP', '同期比')}`
      : `${tblTh(cfg.pfx, 'name', '單位／擔當者')}${tblTh(cfg.pfx, 'n', `${viewM}月`)}${tblTh(cfg.pfx, 'last', `${pm}月`)}${tblTh(cfg.pfx, 'd', '差異')}${tblTh(cfg.pfx, 'lastP', '上月比')}${tblTh(cfg.pfx, 'yoy', '同期')}${tblTh(cfg.pfx, 'yoyP', '同期比')}`;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-${cfg.ds}-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      const dPp = (node.c.rate - node.c.lastRate) * 100;
      const yoyP = (node.c.rate - node.c.yoyRate) * 100;
      if (isYear) {
        html.push(`<tr class="${on}" data-${cfg.ds}-focus="${node.id}">
          ${unitCellHtml(node, depth, tog)}
          <td class="v num-hit" data-${cfg.ds}-months="${node.id}">${rateTxtN(node.c.rate)}</td>
          ${crabTd(crabPpTxt(dPp), crabCls(dPp))}
          <td class="v num-hit" data-${cfg.ds}-months="${node.id}">${rateTxtN(node.c.yoyRate)}</td>
          ${crabTd(crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      } else {
        html.push(`<tr class="${on}" data-${cfg.ds}-focus="${node.id}">
          ${unitCellHtml(node, depth, tog)}
          <td class="v num-hit" data-${cfg.ds}-months="${node.id}">${rateTxtN(node.c.rate)}</td>
          <td class="v num-hit" data-${cfg.ds}-months="${node.id}">${rateTxtN(node.c.lastRate)}</td>
          ${crabTd(crabPpTxt(dPp), crabCls(dPp))}
          ${crabTd(crabPpTxt(dPp), crabCls(dPp))}
          <td class="v num-hit" data-${cfg.ds}-months="${node.id}">${rateTxtN(node.c.yoyRate)}</td>
          ${crabTd(crabPpTxt(yoyP), crabCls(yoyP))}
        </tr>`);
      }
      if (monthOpen.has(node.id)) {
        html.push(`<tr class="crab-mdetail"><td colspan="${isYear ? 5 : 7}"><table class="crab-mini"><thead><tr>
          <th>月</th><th>${cfg.rateName}</th><th>去年同月</th><th>同期比</th>
        </tr></thead><tbody>${node.months.map(x => {
          const yp = (x.rate - x.yoyRate) * 100;
          return `<tr class="${x.m === viewM ? 'on' : ''}">
            <td>${x.m}月</td><td>${rateTxtN(x.rate)}</td><td>${rateTxtN(x.yoyRate)}</td>
            <td class="${crabCls(yp)}">${crabPpTxt(yp)}</td>
          </tr>`;
        }).join('')}</tbody></table></td></tr>`);
      }
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $(cfg.pfx + 'UnitNote').textContent = isYear
      ? `點單位查閱｜點數字展開月細｜1–${viewM}月對去年1–${viewM}月｜數字為${cfg.rateName}`
      : `點單位查閱｜點數字展開月細｜上月為${pm}月｜數字為${cfg.rateName}`;
    $(cfg.pfx + 'UnitTbl').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>${unitHead}</tr></thead><tbody>${html.join('')}</tbody></table>`;
    renderOffRateRank3($(cfg.pfx + 'OffRank'), fc.rows || [], cfg.kind);
    renderRateGrowStaff(cfg, (fc.rows || []).filter(cfg.isHit), focusNode.name || officeLab);
  }
  function renderRateGrowStaff(cfg, rows, scopeName) {
    const box = $(cfg.pfx + 'StaffBox');
    if (!box) return;
    bindStaffBox(cfg.pfx + 'StaffBox', cfg.staffKind);
    box.classList.toggle('hidden', !state[cfg.pfx + 'StaffOpen']);
    if (!state[cfg.pfx + 'StaffOpen']) {
      if (state.staffCase && state.staffCase.kind === cfg.staffKind) state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => ({ ...p, total: p.rows.length })), state[cfg.pfx + 'StaffSort'] || 'total', state[cfg.pfx + 'StaffDir'] || 'desc');
    staffPeople[cfg.staffKind] = people;
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ ' + cfg.staffHead)}
      <p class="src-staff-k">${cfg.piece} ${fmt(people.reduce((s, p) => s + p.total, 0))} 件。點數字展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office" class="${staffSortMark(cfg.staffKind, 'office')}">業務營業處</th>
        <th data-sort="name" class="${staffSortMark(cfg.staffKind, 'name')}">業務</th>
        <th data-sort="total" class="${staffSortMark(cfg.staffKind, 'total')}">${cfg.staffCol}</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.total, 'total')}
        </tr>`).join('') || '<tr><td colspan="3">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel(cfg.staffKind)}`;
  }

  function fcstScopeOffices() {
    const all = [...SALES_OFFICES];
    const sel = selectedOffices();
    if (!sel) return all;
    return all.filter(o => sel.has(o) || sel.has(crabNormSo(o)));
  }
  function fcstStaffPool(offices) {
    const set = offices instanceof Set ? offices : new Set(offices || []);
    const src = STAFF_HR.length ? STAFF_HR : STAFF;
    return src.filter(s => {
      if (String(s.status || 'NORMAL') !== 'NORMAL') return false;
      if (!['30', '40', '50', '60'].includes(String(s.title))) return false;
      const so = crabNormSo(s.officeName || s.office || '');
      return !set.size || set.has(so);
    });
  }
  function fcstIsPartTime(s) {
    return ['63', '99'].includes(String(s.title));
  }
  function fcstManpowerPool(offices) {
    const set = offices instanceof Set ? offices : new Set(offices || []);
    const src = STAFF_HR.length ? STAFF_HR : STAFF;
    return src.filter(s => {
      if (String(s.status || 'NORMAL') !== 'NORMAL') return false;
      if (!['30', '40', '50', '60', '63', '99'].includes(String(s.title))) return false;
      const so = crabNormSo(s.officeName || s.office || '');
      return !set.size || set.has(so);
    });
  }
  function fcstNameKey(n) {
    return String(n || '').replace(/\s+/g, '').replace(/[（(][^）)]*[）)]/g, '');
  }
  function fcstHireDate(s) {
    const raw = s && (s.reportDate || s.onboardDate || s.hireDate || s.joinDate);
    if (!raw) return null;
    const str = String(raw);
    if (/^\d{4}-/.test(str)) return parseIso(str.slice(0, 10));
    return rocToDate(str);
  }
  function orgLeaveDate(s) {
    const raw = s && (s.leaveDate || s.resignDate || s.quitDate || s.lastWorkDate || s.stopDate || s.offboardDate);
    if (!raw) return null;
    const str = String(raw);
    if (/^\d{4}-/.test(str)) return parseIso(str.slice(0, 10));
    return rocToDate(str);
  }
  function orgIsNormalStatus(s) {
    const st = String((s && s.status) || '').trim();
    return st === 'NORMAL' || st === '正常';
  }
  function orgShowYearQuit(p, y) {
    return !!(p.leave && p.leave.getFullYear() === y);
  }
  function fcstUnder3m(hire, asOf) {
    if (!hire || !asOf) return false;
    const lim = new Date(asOf.getFullYear(), asOf.getMonth() - 3, asOf.getDate());
    return hire > lim;
  }
  function fcstManpowerLines(offices, rows, asOfDate) {
    const staff = fcstManpowerPool(offices);
    const byOff = new Map();
    const byName = new Map();
    (rows || []).forEach(r => {
      const k = fcstNameKey(r.sl);
      if (!k || k === '公司') return;
      const ok = crabNormSo(r.so) + '\t' + k;
      byOff.set(ok, (byOff.get(ok) || 0) + 1);
      byName.set(k, (byName.get(k) || 0) + 1);
    });
    const used = new Set();
    const people = staff.map(s => {
      const k = fcstNameKey(s.name);
      const so = crabNormSo(s.officeName || s.office || '');
      const n = byOff.get(so + '\t' + k) || byName.get(k) || 0;
      used.add(k);
      return { name: s.name, n, pt: fcstIsPartTime(s), hire: fcstHireDate(s) };
    });
    byName.forEach((n, k) => {
      if (used.has(k) || n <= 0) return;
      people.push({ name: k, n, pt: false, hire: null });
    });
    people.sort((a, b) => (b.n - a.n) || a.name.localeCompare(b.name, 'zh-Hant'));
    const bandOf = min => min === 4
      ? people.filter(p => p.n >= 4)
      : people.filter(p => p.n === min);
    const zero = people.filter(p => p.n <= 0);
    const ft = staff.filter(s => !fcstIsPartTime(s)).length;
    const pt = staff.filter(s => fcstIsPartTime(s)).length;
    return [
      `組織人力業績貢獻：正職${fmt(ft)}人、兼職${fmt(pt)}人`,
      `產4件以上${fmt(bandOf(4).length)}位；產3件以上${fmt(bandOf(3).length)}位；產2件以上${fmt(bandOf(2).length)}位；產1件以上${fmt(bandOf(1).length)}位；尚未產件${fmt(zero.length)}位`
    ];
  }
  const ORG_HR_TITLES = new Set(['25', '30', '40', '50', '60', '63', '99']);
  const ORG_TITLES = ORG_HR_TITLES;
  const ORG_MGR_TITLES = new Set(['30', '40', '50']);
  const ORG_CHART_RANKS = [
    { t: '40', lab: '業務經理' },
    { t: '50', lab: '業務副理' },
    { t: '60', lab: '業務主任' }
  ];
  const ORG_MOVE_RANKS = [
    { t: '25', lab: '儲備處經理' },
    { t: '30', lab: '業務協理' },
    { t: '40', lab: '業務經理' },
    { t: '50', lab: '業務副理' },
    { t: '60', lab: '業務主任' },
    { t: '63', lab: '業務助理' },
    { t: '99', lab: '工讀生' }
  ];
  const ORG_FLOW_RANKS = ORG_MOVE_RANKS.filter(r => r.t !== '99');
  const ORG_TEN_BANDS = [
    { id: 'y2', lab: '滿2年', test: m => m >= 24 },
    { id: 'y1', lab: '滿1年至未滿2年', test: m => m >= 12 && m < 24 },
    { id: 'm3', lab: '滿3個月至未滿1年', test: m => m >= 3 && m < 12 },
    { id: 'm0', lab: '未滿3個月', test: m => m < 3 }
  ];
  function orgIsPT(s) {
    const t = String((s && s.title) || '');
    if (t === '63' || t === '99') return true;
    return /兼職|助理/.test(String((s && s.titleName) || ''));
  }
  function orgTenureMonths(hire, asOf) {
    if (!hire || !asOf) return null;
    let months = (asOf.getFullYear() - hire.getFullYear()) * 12 + (asOf.getMonth() - hire.getMonth());
    if (asOf.getDate() < hire.getDate()) months -= 1;
    return Math.max(0, months);
  }
  function orgTenure(hire, asOf) {
    const months = orgTenureMonths(hire, asOf);
    if (months == null) return '—';
    return `${Math.floor(months / 12)}年${months % 12}月`;
  }
  function orgStaffMeta(s) {
    if (!s) return {};
    if (s.supervisor) return s;
    if (s.id != null && STAFF_BY_ID.has(s.id)) return STAFF_BY_ID.get(s.id);
    const office = s.officeName || s.office || '';
    return STAFF_BY_NAME.get((s.name || '') + '\t' + office) || STAFF_BY_NAME.get(s.name) || s;
  }
  function orgSupervisor(s) {
    const v = (s && s.supervisor) || orgStaffMeta(s).supervisor || '';
    return v || '—';
  }
  function orgPersonPieceStats(p, asOf) {
    const name = fcstNameKey(p.name);
    const hire = p.hire;
    const leave = p.leave;
    const end = (leave && (!asOf || leave < asOf)) ? leave : (asOf || taiwanNow());
    const start = hire || new Date(2011, 0, 1);
    const rows = uniqueByLeaseAddr(ROWS.filter(r => {
      if (fcstNameKey(r.sl) !== name) return false;
      if (!isNewMatchFt(r.ft) || !isCasePerf(r)) return false;
      return startIn(r, start, end);
    }));
    const n = rows.length;
    const months = orgTenureMonths(hire, end);
    const avg = n && months != null ? n / Math.max(months, 1) : (n ? n : 0);
    return { n, avg, months };
  }
  function orgMonthSlot(y, m, n, hire, leave) {
    const start = new Date(y, m - 1, 1);
    const end = monthEnd(start);
    if (leave && start > leave) return 'post';
    if (n > 0) return 'n';
    if (hire && end < hire) return 'pre';
    return 'empty';
  }
  function orgLeftThisYear(leave, y) {
    return !!(leave && leave.getFullYear() === y);
  }
  function orgHrKeepOffice(s, set) {
    const so = crabNormSo(s.officeName || s.office || '');
    if (set && !set.has(so)) return false;
    if (set && set.supportCity && so === '業務支援管理部') return staffDeptCity(s) === set.supportCity;
    return true;
  }
  function orgHrRoster(offices) {
    const set = offices instanceof Set ? offices : (offices ? new Set(offices) : null);
    const src = STAFF_HR.length ? STAFF_HR : STAFF;
    const rows = [];
    const seen = new Set();
    src.forEach(s => {
      if (!ORG_HR_TITLES.has(String(s.title))) return;
      if (!orgHrKeepOffice(s, set)) return;
      const id = s.id != null ? s.id : 'n:' + s.name;
      seen.add(id);
      rows.push({
        id, name: s.name, title: String(s.title),
        office: crabNormSo(s.officeName || s.office || ''),
        hire: fcstHireDate(s),
        leave: orgLeaveDate(s),
        left: !orgIsNormalStatus(s),
        pt: orgIsPT(s),
        titleName: s.titleName || '',
        staff: s
      });
    });
    if (STAFF_HR.length && STAFF.length) {
      STAFF.forEach(s => {
        const id = s.id != null ? s.id : 'n:' + s.name;
        if (seen.has(id)) return;
        if (!ORG_HR_TITLES.has(String(s.title))) return;
        if (!orgHrKeepOffice(s, set)) return;
        seen.add(id);
        rows.push({
          id, name: s.name, title: String(s.title),
          office: crabNormSo(s.officeName || s.office || ''),
          hire: fcstHireDate(s),
          leave: orgLeaveDate(s),
          left: true,
          pt: orgIsPT(s),
          titleName: s.titleName || '',
          staff: s
        });
      });
    }
    return rows;
  }
  function orgFlowRoster(offices) {
    return orgHrRoster(offices).filter(p => String(p.title) !== '99');
  }
  function orgRateTxt(on, left) {
    const den = on + left;
    if (!den) return '0%';
    return Math.round(on / den * 100) + '%';
  }
  function orgDashN(n) {
    return fmt(n || 0);
  }
  function orgNumTd(n, key, extra) {
    const v = Number(n) || 0;
    if (!v) return `<td class="v empty ${extra || ''}">0</td>`;
    return `<td class="v num-hit ${extra || ''}" data-k="${esc(key)}">${fmt(v)}</td>`;
  }
  function orgCaseCt(r) {
    const extra = r && r.id != null ? MATCH_EXTRA_BY_ID.get(r.id) : null;
    return String((r && r.ct) || (extra && extra.ct) || '');
  }
  function orgIsLeaseRow(r) {
    return orgCaseCt(r).includes('包租');
  }
  function orgUnitMgr(tree, offices) {
    const fromTree = displayOwner(tree.id, tree.name);
    if (fromTree) return fromTree;
    const v = ownerName(offices, tree.name);
    return v && v !== '—' ? String(v).replace(/\s*\/\s*/g, ' ／ ') : '';
  }
  function orgHrInRange(d, y, viewM, ytd) {
    if (!d) return false;
    if (d.getFullYear() !== y) return false;
    const m = d.getMonth() + 1;
    return ytd ? m >= 1 && m <= viewM : m === viewM;
  }
  function orgOnAt(p, asOf) {
    if (!asOf) return false;
    if (p.hire && p.hire > asOf) return false;
    if (p.leave && p.leave <= asOf) return false;
    if (!p.leave && p.left) return false;
    return true;
  }
  function orgMonthSnap(roster, y, m) {
    const end = monthEnd(new Date(y, m - 1, 1));
    const start = monthEnd(new Date(y, m - 1, 0));
    const onStart = roster.filter(p => orgOnAt(p, start));
    const onEnd = roster.filter(p => orgOnAt(p, end));
    const hired = roster.filter(p => p.hire && p.hire.getFullYear() === y && p.hire.getMonth() + 1 === m);
    const left = roster.filter(p => p.leave && p.leave.getFullYear() === y && p.leave.getMonth() + 1 === m);
    const avg = (onStart.length + onEnd.length) / 2;
    return {
      onStart, onEnd, hired, left, avg,
      rate: avg ? left.length / avg : 0
    };
  }
  function orgPeriodSnap(roster, y, viewM, ytd) {
    if (!ytd) return orgMonthSnap(roster, y, viewM);
    const months = [];
    for (let i = 1; i <= viewM; i++) months.push(orgMonthSnap(roster, y, i));
    const end = months[months.length - 1];
    const hired = roster.filter(p => orgHrInRange(p.hire, y, viewM, true));
    const left = roster.filter(p => orgHrInRange(p.leave, y, viewM, true));
    const avg = months.reduce((s, x) => s + x.avg, 0) / (months.length || 1);
    return {
      onStart: months[0].onStart,
      onEnd: end.onEnd,
      hired, left, avg,
      rate: avg ? left.length / avg : 0,
      months
    };
  }
  function orgFlowRateTxt(rate) {
    return ((rate || 0) * 100).toFixed(1) + '%';
  }
  function orgFlowPp(a, b) {
    const n = ((a || 0) - (b || 0)) * 100;
    return crabPpTxt(n);
  }
  function orgHrDay(d) {
    return d ? slash(d) : '0';
  }
  function orgHrTd(n, key, extra) {
    return `<td class="v num-hit ${extra || ''}" data-org-hr="${esc(key)}">${orgDashN(n)}</td>`;
  }
  function orgHrFilterPeople(on, hired, left, key, asOf) {
    const hiredIds = new Set(hired.map(p => p.id));
    const startAll = on.filter(p => !hiredIds.has(p.id)).concat(left);
    if (!key || key === 'on') return on.slice();
    if (key === 'hired') return hired.slice();
    if (key === 'left') return left.slice();
    const parts = String(key).split('|');
    const kind = parts[0], id = parts[1], field = parts[2];
    let base = on;
    if (field === 'out') base = left;
    else if (field === 'in') base = hired;
    else if (field === 'start') base = startAll;
    if (kind === 'ten' && id && id !== 'sum') {
      const band = ORG_TEN_BANDS.find(b => b.id === id);
      return base.filter(p => {
        const m = orgTenureMonths(p.hire, asOf);
        if (m == null) return band && band.id === 'm0';
        return band ? band.test(m) : true;
      });
    }
    if (kind === 'rank' && id && id !== 'sum') return base.filter(p => p.title === id);
    return base.slice();
  }
  function orgHrPeopleLabel(key) {
    if (key === 'on' || !key) return '期末在職';
    if (key === 'hired') return '新進';
    if (key === 'left') return '離職';
    const parts = String(key).split('|');
    const kind = parts[0], id = parts[1], field = parts[2];
    const fieldLab = field === 'out' ? '離職' : field === 'in' ? '新進' : field === 'start' ? '期初' : '在職';
    if (kind === 'ten') {
      const band = ORG_TEN_BANDS.find(b => b.id === id);
      return (band ? band.lab : '合計') + '｜' + fieldLab;
    }
    if (kind === 'rank') {
      const rk = ORG_MOVE_RANKS.find(r => r.t === id);
      return (rk ? rk.lab : '合計') + '｜' + fieldLab;
    }
    return '人員明細';
  }
  function renderOrgHr(tree, offices, y, viewM, rocY) {
    if (!$('orgHrKpis')) return;
    const asOf = monthEnd(new Date(y, viewM - 1, 1));
    const ytd = (state.orgHrGrain || 'month') === 'ytd';
    const rangeLab = ytd ? `1–${viewM}月` : `${viewM}月`;
    const roster = orgHrRoster(offices);
    const snap = orgPeriodSnap(roster, y, viewM, ytd);
    const on = snap.onEnd;
    const hired = snap.hired;
    const left = snap.left;
    const byTitle = (list, t) => list.filter(p => p.title === t);
    const bandOf = (list, band) => list.filter(p => {
      const m = orgTenureMonths(p.hire, asOf);
      if (m == null) return band.id === 'm0';
      return band.test(m);
    });
    const mid = ORG_TEN_BANDS.find(b => b.id === 'm3');
    const midOn = bandOf(on, mid).length;
    const midLeft = bandOf(left, mid).length;
    const m0 = ORG_TEN_BANDS.find(b => b.id === 'm0');
    const m0On = bandOf(on, m0).length;
    const mgr = orgUnitMgr(tree, offices);
    if ($('orgHrTitle')) $('orgHrTitle').textContent = '組織人員分析';
    if ($('orgHrSeg')) $('orgHrSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === (ytd ? 'ytd' : 'month')));
    if ($('orgHrMeta')) $('orgHrMeta').textContent = `${rocY}年${viewM}月 ｜ ${tree.name}${mgr ? ' ｜ 主管 ' + mgr : ''} ｜ ${ytd ? '累計至當月' : '當月'} ｜ 年資依報到日至${viewM}月底`;
    $('orgHrKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">期末在職人數</div>
        <div class="v">${fmt(on.length)}<span class="unit"> 人</span></div>
        <div class="s">正職 ${fmt(on.filter(p => !p.pt).length)}人 ‧ 兼職 ${fmt(on.filter(p => p.pt).length)}人</div>
      </div>
      <div class="card kpi">
        <div class="k">整體留任率</div>
        <div class="v">${orgRateTxt(on.length, left.length)}</div>
        <div class="s">${mid.lab} ${orgRateTxt(midOn, midLeft)}</div>
      </div>
      <div class="card kpi">
        <div class="k">${ytd ? '累計新進' : '當月新進'}</div>
        <div class="v">${fmt(hired.length)}<span class="unit"> 人</span></div>
        <div class="s">${rangeLab}職級異動</div>
      </div>
      <div class="card kpi">
        <div class="k">${ytd ? '累計離職' : '當月離職'}</div>
        <div class="v">${fmt(left.length)}<span class="unit"> 人</span></div>
        <div class="s">${rangeLab}職級異動</div>
      </div>`;
    if ($('orgTreeNote')) $('orgTreeNote').textContent = `截至 ${viewM} 月組織狀況`;
    const kidHtml = ORG_CHART_RANKS.map(rk => {
      const onN = byTitle(on, rk.t).length;
      const inN = byTitle(hired, rk.t).length;
      const outN = byTitle(left, rk.t).length;
      return `<div class="org-tree-kid">
        <div class="role">${esc(rk.lab)}</div>
        <div class="n">${fmt(onN)}</div>
        <div class="mv">新進 ${inN} ‧ <span class="${outN ? 'left' : ''}">離職 ${outN}</span></div>
      </div>`;
    }).join('');
    if ($('orgTree')) $('orgTree').innerHTML = `
      <div class="org-tree-top">
        <div class="nm">${esc(tree.name)}</div>
        <div class="ow">主管 ${esc(mgr || '—')}</div>
      </div>
      <div class="org-tree-stem"></div>
      <div class="org-tree-h"><i></i><i></i><i></i></div>
      <div class="org-tree-kids">${kidHtml}</div>
      <div class="org-tree-foot">依職級呈現期末在職人數，異動為 ${rangeLab}。</div>`;
    const tenRows = ORG_TEN_BANDS.map(b => {
      const onN = bandOf(on, b).length;
      const outN = bandOf(left, b).length;
      return { lab: b.lab, onN, outN, rate: orgRateTxt(onN, outN), id: b.id };
    });
    const totOn = on.length, totLeft = left.length;
    const watch = [...tenRows].filter(r => r.onN + r.outN > 0).sort((a, b) => {
      const ra = a.onN + a.outN ? a.onN / (a.onN + a.outN) : 1;
      const rb = b.onN + b.outN ? b.onN / (b.onN + b.outN) : 1;
      return ra - rb;
    })[0];
    const leftTop = [...ORG_MOVE_RANKS]
      .map(rk => ({ lab: rk.lab, n: byTitle(left, rk.t).length }))
      .filter(x => x.n > 0)
      .sort((a, b) => b.n - a.n)[0];
    const onFt = on.filter(p => !p.pt).length;
    const onPt = on.filter(p => p.pt).length;
    if ($('orgHrJudge')) $('orgHrJudge').innerHTML = `<h4>管理說明（${esc(tree.name)}）</h4>
      ${judgeP('人力', `期末在職${fmt(on.length)}人（正職${fmt(onFt)}、兼職${fmt(onPt)}），整體留任率${orgRateTxt(on.length, left.length)}。${mgr ? '主管' + mgr + '。' : ''}`)}
      ${judgeP('年資', watch
        ? `${watch.lab}留任率${watch.rate}（在職${fmt(watch.onN)}、離職${fmt(watch.outN)}），為需關注區間。`
        : '本期無年資分布資料。')}
      ${judgeP('異動', `${rangeLab}新進${fmt(hired.length)}人、離職${fmt(left.length)}人${leftTop ? '；離職最多為' + leftTop.lab + fmt(leftTop.n) + '人' : ''}。`)}
      ${judgeP('增員', (hired.length ? `${rangeLab}新進${fmt(hired.length)}人。` : '組織無增加新人為重要警訊。') + `未滿3個月人數實績為${fmt(m0On)}人。`)}`;
    const tenPick = state.orgTenPick || 'm0';
    if ($('orgTenTbl')) $('orgTenTbl').innerHTML = `<table class="crab-tbl org-hr-tbl org-ten-tbl"><thead><tr>
      <th>年資</th><th>在職</th><th>離職</th><th>留任率</th>
    </tr></thead><tbody>
      ${tenRows.map(r => `<tr data-org-ten="${r.id}" class="${tenPick === r.id ? 'on' : ''}">
        <td>${esc(r.lab)}</td>
        ${orgHrTd(r.onN, 'ten|' + r.id + '|on')}
        ${orgHrTd(r.outN, 'ten|' + r.id + '|out', r.outN ? 'left' : '')}
        <td>${r.rate}</td>
      </tr>`).join('')}
    </tbody><tfoot><tr data-org-ten="sum">
      <td>合計</td>
      ${orgHrTd(totOn, 'ten|sum|on')}
      ${orgHrTd(totLeft, 'ten|sum|out', totLeft ? 'left' : '')}
      <td>${orgRateTxt(totOn, totLeft)}</td>
    </tr></tfoot></table>`;
    const rankRows = ORG_MOVE_RANKS.map(rk => {
      const onN = byTitle(on, rk.t).length;
      const inN = byTitle(hired, rk.t).length;
      const outN = byTitle(left, rk.t).length;
      const startN = Math.max(0, onN - inN + outN);
      return { t: rk.t, lab: rk.lab, startN, onN, inN, outN };
    });
    const sumIn = rankRows.reduce((s, r) => s + r.inN, 0);
    const sumOut = rankRows.reduce((s, r) => s + r.outN, 0);
    const sumOn = rankRows.reduce((s, r) => s + r.onN, 0);
    const sumStart = rankRows.reduce((s, r) => s + r.startN, 0);
    const rankPick = state.orgRankPick || '';
    const inLab = ytd ? '累計新進' : '當月新進';
    const outLab = ytd ? '累計離職' : '當月離職';
    if ($('orgRankTbl')) $('orgRankTbl').innerHTML = `<table class="crab-tbl org-hr-tbl org-rank-tbl"><thead><tr>
      <th>職稱</th><th>期初人數</th><th>${esc(inLab)}</th><th>${esc(outLab)}</th><th>期末人數</th>
    </tr></thead><tbody>
      ${rankRows.map(r => `<tr data-org-rank="${r.t}" class="${rankPick === r.t ? 'on' : ''}">
        <td>${esc(r.lab)}</td>
        ${orgHrTd(r.startN, 'rank|' + r.t + '|start')}
        ${orgHrTd(r.inN, 'rank|' + r.t + '|in')}
        ${orgHrTd(r.outN, 'rank|' + r.t + '|out', r.outN ? 'left' : '')}
        ${orgHrTd(r.onN, 'rank|' + r.t + '|on')}
      </tr>`).join('')}
    </tbody><tfoot><tr data-org-rank="sum" class="${rankPick === 'sum' ? 'on' : ''}">
      <td>合計</td>
      ${orgHrTd(sumStart, 'rank|sum|start')}
      ${orgHrTd(sumIn, 'rank|sum|in')}
      ${orgHrTd(sumOut, 'rank|sum|out', sumOut ? 'left' : '')}
      ${orgHrTd(sumOn, 'rank|sum|on')}
    </tr></tfoot></table>`;
    if ($('orgHrPeopleBtn')) $('orgHrPeopleBtn').classList.toggle('on', !!state.orgHrPeopleOpen);
    const pbox = $('orgHrPeopleBox');
    if (pbox) {
      if (!state.orgHrPeopleOpen) {
        pbox.classList.add('hidden');
        pbox.innerHTML = '';
      } else {
        const key = state.orgHrPeopleKey || 'on';
        const list = orgHrFilterPeople(on, hired, left, key, asOf)
          .slice()
          .sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hant'));
        pbox.classList.remove('hidden');
        pbox.innerHTML = `${staffHead('人員明細 ｜ ' + orgHrPeopleLabel(key) + ' ｜ ' + fmt(list.length) + '人')}
          <div class="src-staff-scroll"><table class="src-combo org-hr-people-tbl">
            <thead><tr><th>業務</th><th>職稱</th><th>到職日</th><th>離職日</th><th>年資</th></tr></thead>
            <tbody>${list.length ? list.map(p => `<tr>
              <td>${esc(p.name)}</td>
              <td>${esc(p.titleName || orgTitleOf(p.staff || p))}</td>
              <td>${orgHrDay(p.hire)}</td>
              <td>${orgHrDay(p.leave)}</td>
              <td>${esc(orgTenure(p.hire, asOf))}</td>
            </tr>`).join('') : `<tr><td colspan="5" class="muted">無符合人員</td></tr>`}</tbody>
          </table></div>`;
      }
    }
  }
  function renderOrgFlow(tree, offices, y, viewM, rocY) {
    if (!$('orgFlowKpis')) return;
    const pickYm = state.orgFlowYm;
    const pickIdx = pickYm ? pickYm.y * 12 + pickYm.m : 0;
    const dashIdx = y * 12 + viewM;
    const flowY = pickYm && pickIdx <= dashIdx ? pickYm.y : y;
    const flowM = pickYm && pickIdx <= dashIdx ? pickYm.m : viewM;
    const flowRoc = flowY - 1911;
    const ytd = (state.orgFlowGrain || 'month') === 'ytd';
    const rangeLab = ytd ? `1–${flowM}月` : `${flowM}月`;
    const asOf = monthEnd(new Date(flowY, flowM - 1, 1));
    const roster = orgFlowRoster(offices);
    const snap = orgPeriodSnap(roster, flowY, flowM, ytd);
    const ytdSnap = orgPeriodSnap(roster, flowY, flowM, true);
    const on = snap.onEnd;
    const left = snap.left;
    const hired = snap.hired;
    const avgN = snap.avg;
    const rate = snap.rate;
    const periodS = `${ytd ? 1 : viewM}/1～${viewM}/${asOf.getDate()}期間人數`;
    const mid = ORG_TEN_BANDS.find(b => b.id === 'm3');
    const bandLeft = band => left.filter(p => {
      const m = orgTenureMonths(p.hire, p.leave || asOf);
      if (m == null) return band.id === 'm0';
      return band.test(m);
    });
    const midLeft = bandLeft(mid);
    const mgr = orgUnitMgr(tree, offices);
    if ($('orgFlowSeg')) $('orgFlowSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === (ytd ? 'ytd' : 'month')));
    if ($('orgFlowMeta')) $('orgFlowMeta').textContent = `${flowRoc}年${flowM}月 ｜ ${tree.name}${mgr ? ' ｜ 主管 ' + mgr : ''} ｜ ${ytd ? '累計至當月' : '當月'} ｜ 點柱狀月份切換圖卡與人員明細 ｜ 離職率＝期間離職÷期間平均在職`;
    if ($('orgFlowPeopleBtn')) $('orgFlowPeopleBtn').classList.toggle('on', !!state.orgFlowPeopleOpen);
    $('orgFlowKpis').innerHTML = `
      <div class="card kpi" data-org-flow-ppl="left">
        <div class="k">離職率</div>
        <div class="v">${orgFlowRateTxt(rate)}</div>
        <div class="s">平均在職 ${avgN.toFixed(1)}人 ‧ 離職 ${fmt(left.length)}人</div>
      </div>
      <div class="card kpi" data-org-flow-ppl="left">
        <div class="k">${ytd ? '累計離職人數' : '當月離職人數'}</div>
        <div class="v">${fmt(left.length)}<span class="unit"> 人</span></div>
        <div class="s">${periodS}</div>
      </div>
      <div class="card kpi" data-org-flow-ppl="on">
        <div class="k">在職人數</div>
        <div class="v">${fmt(on.length)}<span class="unit"> 人</span></div>
        <div class="s">正職 ${fmt(on.filter(p => !p.pt).length)}人 ‧ 兼職 ${fmt(on.filter(p => p.pt).length)}人</div>
      </div>
      <div class="card kpi" data-org-flow-ppl="ytdLeft">
        <div class="k">累計離職</div>
        <div class="v">${fmt(ytdSnap.left.length)}<span class="unit"> 人</span></div>
        <div class="s">1–${flowM}月職級異動</div>
      </div>`;
    const hist = [];
    for (let i = 5; i >= 0; i--) {
      let yy = y, mm = viewM - i;
      while (mm <= 0) { mm += 12; yy -= 1; }
      const s = orgMonthSnap(roster, yy, mm);
      hist.push({
        y: yy, m: mm,
        lab: mm + '月',
        start: s.onStart.length,
        on: s.onEnd.length,
        inn: s.hired.length,
        out: s.left.length
      });
    }
    const steps = [];
    hist.forEach(x => {
      steps.push({ ...x, kind: 'on', lab: x.lab });
      steps.push({ ...x, kind: 'in', lab: '新進' });
      steps.push({ ...x, kind: 'out', lab: '離職' });
    });
    const last = hist[hist.length - 1];
    if (last) {
      const nextM = viewM === 12 ? 1 : viewM + 1;
      const nextY = viewM === 12 ? y + 1 : y;
      steps.push({ y: nextY, m: nextM, kind: 'on', lab: nextM + '月', start: last.on, on: last.on, inn: 0, out: 0 });
    }
    const isFlowSel = s => s && s.y === flowY && s.m === flowM;
    const barLab = {
      id: 'orgFlowBarLab',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const s = steps[i];
            if (!s || !pt) return;
            let lab = '';
            if (s.kind === 'on' && di === 0) lab = fmt(s.start);
            else if (s.kind === 'in' && di === 1 && s.inn) lab = String(s.inn);
            else if (s.kind === 'out' && di === 2 && s.out) lab = '-' + s.out;
            if (!lab) return;
            ctx.save();
            ctx.fillStyle = s.kind === 'out' ? '#9e1a32' : (s.kind === 'in' ? '#1d4ed8' : '#1e3a5f');
            ctx.font = '10px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(lab, pt.x, pt.y - 4);
            ctx.restore();
          });
        });
      }
    };
    upsert('orgFlowChart', 'bar', steps.map(s => s.lab), [
      {
        label: '在職',
        data: steps.map(s => s.kind === 'on' ? s.start : null),
        backgroundColor: steps.map(s => s.kind === 'on' && isFlowSel(s) ? '#0f2744' : '#1e3a5f'),
        borderColor: '#1e3a5f',
        borderWidth: 0,
        borderRadius: 2,
        skipNull: true,
        order: 2
      },
      {
        label: '新進',
        data: steps.map(s => s.kind === 'in' && s.inn ? [s.start, s.start + s.inn] : null),
        backgroundColor: steps.map(s => s.kind === 'in' && isFlowSel(s) ? '#2563eb' : '#60a5fa'),
        borderColor: '#60a5fa',
        borderWidth: 0,
        borderRadius: 2,
        skipNull: true,
        order: 1
      },
      {
        label: '離職',
        data: steps.map(s => s.kind === 'out' && s.out ? [s.start + s.inn - s.out, s.start + s.inn] : null),
        backgroundColor: steps.map(s => s.kind === 'out' && isFlowSel(s) ? '#7f1d1d' : '#9e1a32'),
        borderColor: '#9e1a32',
        borderWidth: 0,
        borderRadius: 2,
        skipNull: true,
        order: 0
      }
    ], {
      layout: { padding: { top: 14, left: 4, right: 8 } },
      plugins: { legend: { display: false } },
      datasets: { bar: { categoryPercentage: 0.88, barPercentage: 0.96 } },
      interaction: { mode: 'index', intersect: false },
      onHover: (evt, els) => {
        const t = evt && (evt.native && evt.native.target || evt.chart && evt.chart.canvas);
        if (t && t.style) t.style.cursor = els && els.length ? 'pointer' : 'default';
      },
      onClick: (evt, els) => {
        if (!els.length) return;
        const s = steps[els[0].index];
        if (!s || !s.m) return;
        if (s.y * 12 + s.m > y * 12 + viewM) return;
        state.orgFlowYm = { y: s.y, m: s.m };
        state.orgFlowGrain = 'month';
        state.orgFlowPeopleKey = s.kind === 'out' ? 'left' : (s.kind === 'in' ? 'hired' : 'on');
        state.orgFlowTitle = '';
        state.orgFlowPeopleOpen = true;
        renderOrgDash();
        if ($('orgFlowPeopleBox')) $('orgFlowPeopleBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      },
      scales: {
        x: {
          stacked: false,
          grid: { display: false },
          border: { display: false },
          ticks: {
            font: { size: 10 },
            maxRotation: 0,
            minRotation: 0,
            autoSkip: false
          }
        },
        y: {
          stacked: false,
          beginAtZero: true,
          border: { display: false },
          grid: { display: false, drawBorder: false },
          ticks: { display: false }
        }
      }
    }, [barLab]);
    const watchBand = [...ORG_TEN_BANDS].map(b => ({ lab: b.lab, n: bandLeft(b).length })).sort((a, b) => b.n - a.n)[0];
    if ($('orgFlowJudge')) $('orgFlowJudge').innerHTML = `<h4>管理說明（${esc(tree.name)}）</h4>
      ${judgeP('離職率', `${rangeLab}離職${fmt(left.length)}人，平均在職${avgN.toFixed(1)}人，離職率${orgFlowRateTxt(rate)}。`)}
      ${judgeP('人力', `期末在職${fmt(on.length)}人（正職${fmt(on.filter(p => !p.pt).length)}、兼職${fmt(on.filter(p => p.pt).length)}），${rangeLab}到職${fmt(hired.length)}人。`)}
      ${judgeP('關注', watchBand && watchBand.n
        ? `${watchBand.lab}離職${fmt(watchBand.n)}人，為需關注年資區間。`
        : '本期無離職人員。')}`;
    const open = new Set(state.orgFlowOpen || ['全公司']);
    const pick = state.orgFlowPick || '';
    const metricsOf = id => {
      const set = unitOfficeSet(id);
      const rs = orgFlowRoster(set);
      const now = orgPeriodSnap(rs, flowY, flowM, ytd);
      const byT = t => ({
        on: now.onEnd.filter(p => p.title === t).length,
        inn: now.hired.filter(p => p.title === t).length,
        out: now.left.filter(p => p.title === t).length
      });
      const ranks = {};
      ORG_FLOW_RANKS.forEach(rk => { ranks[rk.t] = byT(rk.t); });
      return {
        start: now.onStart.length, end: now.onEnd.length, out: now.left.length, inn: now.hired.length, rate: now.rate,
        ranks, now
      };
    };
    const decorate = node => ({ ...node, kids: (node.kids || []).map(decorate), m: metricsOf(node.id) });
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.m && (n.m.end || n.m.out || n.m.inn || n.m.start)) || decorate(scopedUnitTree());
    const flowTd = (n, kind, uid) => `<td class="v num-hit" data-org-flow="${esc(kind)}" data-org-flow-u="${esc(uid)}">${fmt(n)}</td>`;
    const rateTd = (rate, uid) => `<td class="v num-hit" data-org-flow="left" data-org-flow-u="${esc(uid)}">${orgFlowRateTxt(rate)}</td>`;
    const nameCell = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-org-flow-open="${esc(node.id)}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      return unitCellHtml(node, depth, tog);
    };
    const rows = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const m = node.m;
      const onCls = pick === node.id || (!pick && node.id === root.id) ? ' on' : '';
      rows.push(`<tr class="${onCls}" data-org-flow-row="${esc(node.id)}">
        ${nameCell(node, depth)}
        ${flowTd(m.start, 'start', node.id)}
        ${flowTd(m.end, 'on', node.id)}
        ${flowTd(m.out, 'left', node.id)}
        ${rateTd(m.rate, node.id)}
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if ($('orgFlowUnitNote')) $('orgFlowUnitNote').textContent = `點單位展開明細；點數字帶出人員。離職率＝期間離職÷期間平均在職。`;
    if ($('orgFlowUnitTbl')) $('orgFlowUnitTbl').innerHTML = `<table class="unit-cmp org-flow-tbl"><thead><tr>
      <th>單位／擔當者</th><th>月初人數</th><th>月末人數</th><th>離職人數</th><th>離職率</th>
    </tr></thead><tbody>${rows.join('')}</tbody></table>`;
    const metric = state.orgFlowRankMetric || 'on';
    if ($('orgFlowRankSeg')) $('orgFlowRankSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === metric));
    const rankKey = metric === 'in' ? 'inn' : (metric === 'out' ? 'out' : 'on');
    const rankRows = [];
    const walkR = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const m = node.m;
      const onCls = pick === node.id || (!pick && node.id === root.id) ? ' on' : '';
      const cells = ORG_FLOW_RANKS.map(rk => {
        const n = (m.ranks[rk.t] || {})[rankKey] || 0;
        return `<td class="v num-hit" data-org-flow="${esc(metric === 'in' ? 'hired' : (metric === 'out' ? 'left' : 'on'))}" data-org-flow-u="${esc(node.id)}" data-org-flow-t="${esc(rk.t)}">${fmt(n)}</td>`;
      }).join('');
      const sum = ORG_FLOW_RANKS.reduce((s, rk) => s + ((m.ranks[rk.t] || {})[rankKey] || 0), 0);
      rankRows.push(`<tr class="${onCls}" data-org-flow-row="${esc(node.id)}">
        ${nameCell(node, depth)}
        ${cells}
        <td class="v">${fmt(sum)}</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walkR(k, depth + 1));
    };
    walkR(root, 0);
    if ($('orgFlowRankTbl')) $('orgFlowRankTbl').innerHTML = `<table class="unit-cmp org-flow-tbl"><thead><tr>
      <th>單位／擔當者</th>${ORG_FLOW_RANKS.map(rk => `<th>${esc(rk.lab)}</th>`).join('')}<th>合計</th>
    </tr></thead><tbody>${rankRows.join('')}</tbody></table>`;
    const pbox = $('orgFlowPeopleBox');
    if (pbox) {
      if (!state.orgFlowPeopleOpen) {
        pbox.classList.add('hidden');
        pbox.innerHTML = '';
      } else {
        const key = state.orgFlowPeopleKey || 'left';
        const uid = state.orgFlowPick && state.orgFlowPick !== root.id ? state.orgFlowPick : tree.id;
        const set = unitOfficeSet(uid);
        const rs = orgFlowRoster(set);
        const sn = orgPeriodSnap(rs, flowY, flowM, ytd);
        const title = state.orgFlowTitle || '';
        let list = sn.onEnd;
        let lab = '月末在職';
        if (key === 'left' || key === 'ytdLeft') { list = key === 'ytdLeft' ? orgPeriodSnap(rs, flowY, flowM, true).left : sn.left; lab = '離職'; }
        else if (key === 'hired') { list = sn.hired; lab = '到職'; }
        else if (key === 'start') { list = sn.onStart; lab = '月初在職'; }
        else if (key === 'on') { list = sn.onEnd; lab = '月末在職'; }
        if (title) list = list.filter(p => p.title === title);
        const rk = ORG_MOVE_RANKS.find(r => r.t === title);
        list = [...list].sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hant'));
        pbox.classList.remove('hidden');
        pbox.innerHTML = `${staffHead('人員明細 ｜ ' + flowM + '月 ｜ ' + lab + (rk ? '｜' + rk.lab : '') + ' ｜ ' + fmt(list.length) + '人')}
          <div class="src-staff-scroll"><table class="src-combo org-flow-people-tbl">
            <thead><tr><th>業務</th><th>職稱</th><th>到職日</th><th>離職日</th><th>年資</th><th>累計總件數</th><th>月均件數</th><th>直屬主管</th></tr></thead>
            <tbody>${list.length ? list.map(p => {
              const tenEnd = p.leave && p.leave < asOf ? p.leave : asOf;
              const st = orgPersonPieceStats(p, tenEnd);
              return `<tr>
              <td>${esc(p.name)}</td>
              <td>${esc(p.titleName || orgTitleOf(p.staff || p))}</td>
              <td>${orgHrDay(p.hire)}</td>
              <td>${orgHrDay(p.leave)}</td>
              <td>${esc(orgTenure(p.hire, tenEnd))}</td>
              <td>${fmt(st.n)}</td>
              <td>${st.n ? st.avg.toFixed(1) : '0.0'}</td>
              <td>${esc(orgSupervisor(p.staff || p))}</td>
            </tr>`;
            }).join('') : `<tr><td colspan="8" class="muted">無符合人員</td></tr>`}</tbody>
          </table></div>`;
      }
    }
  }
  function orgPersonRows(p, rows) {
    const k = fcstNameKey(p.name);
    const so = p.office;
    const hit = (rows || []).filter(r => fcstNameKey(r.sl) === k);
    const same = hit.filter(r => crabNormSo(r.so) === so);
    return same.length ? same : hit;
  }
  function orgTitleOf(s) {
    if (s && s.titleName) return s.titleName;
    const map = {
      '25': '儲備處經理', '30': '業務協理', '40': '業務經理', '50': '業務副理', '60': '業務主任',
      '63': '業務助理', '99': '兼職'
    };
    return map[String((s && s.title) || '')] || '—';
  }
  function orgStaffPool(offices) {
    const set = offices instanceof Set ? offices : (offices ? new Set(offices) : null);
    const src = STAFF_HR.length ? STAFF_HR : STAFF;
    return src.filter(s => {
      if (!orgIsNormalStatus(s)) return false;
      if (!ORG_TITLES.has(String(s.title))) return false;
      return orgHrKeepOffice(s, set);
    });
  }
  function orgMemStaffPool(offices) {
    const set = offices instanceof Set ? offices : (offices ? new Set(offices) : null);
    const src = STAFF_HR.length ? STAFF_HR : STAFF;
    const rows = [];
    const seen = new Set();
    src.forEach(s => {
      if (!ORG_TITLES.has(String(s.title))) return;
      if (!orgHrKeepOffice(s, set)) return;
      const id = s.id != null ? s.id : 'n:' + s.name;
      seen.add(id);
      rows.push({ staff: s, left: !orgIsNormalStatus(s) });
    });
    if (STAFF_HR.length && STAFF.length) {
      STAFF.forEach(s => {
        const id = s.id != null ? s.id : 'n:' + s.name;
        if (seen.has(id)) return;
        if (!ORG_TITLES.has(String(s.title))) return;
        if (!orgHrKeepOffice(s, set)) return;
        seen.add(id);
        rows.push({ staff: s, left: true });
      });
    }
    return rows;
  }
  function orgMonthRows(y, m, offices) {
    const stl = settleOf(y, m);
    const start = stl && stl.leaseStart ? parseIso(stl.leaseStart) : new Date(y, m - 1, 1);
    const end = stl && stl.leaseEnd ? parseIso(stl.leaseEnd) : monthEnd(new Date(y, m - 1, 1));
    const set = offices instanceof Set ? offices : (offices ? new Set(offices) : selectedOffices());
    return uniqueByLeaseAddr(ROWS.filter(r => {
      if (!isNewMatchFt(r.ft)) return false;
      if (!isCasePerf(r)) return false;
      if (!startIn(r, start, end)) return false;
      if (state.cities.length !== CITIES.length && !state.cities.includes(normCity(r.city))) return false;
      if (state.periods.length !== PERIODS.length && !state.periods.includes(r.p)) return false;
      if (!officeSetHasRow(set, r, r.so) && !officeSetHasRow(set, r, crabNormSo(r.so))) return false;
      return true;
    }));
  }
  function orgCountByStaff(rows) {
    const byOff = new Map();
    const byName = new Map();
    (rows || []).forEach(r => {
      const k = fcstNameKey(r.sl);
      if (!k || k === '公司') return;
      const so = crabNormSo(r.so);
      byOff.set(so + '\t' + k, (byOff.get(so + '\t' + k) || 0) + 1);
      byName.set(k, (byName.get(k) || 0) + 1);
    });
    return { byOff, byName };
  }
  function orgStaffN(s, counts) {
    const k = fcstNameKey(s.name);
    const so = crabNormSo(s.officeName || s.office || '');
    return counts.byOff.get(so + '\t' + k) || counts.byName.get(k) || 0;
  }
  function orgSplit(rows) {
    const crab = (rows || []).filter(isCrabFt).length;
    const all = (rows || []).length;
    return { all, crab, non: all - crab };
  }
  function orgPackPeople(staff, rows) {
    const counts = orgCountByStaff(rows);
    const used = new Set();
    const people = staff.map(s => {
      const k = fcstNameKey(s.name);
      const n = orgStaffN(s, counts);
      used.add(k);
      const mine = (rows || []).filter(r => fcstNameKey(r.sl) === k);
      return {
        name: s.name,
        office: crabNormSo(s.officeName || s.office || ''),
        title: orgTitleOf(s),
        pt: orgIsPT(s),
        mgr: ORG_MGR_TITLES.has(String(s.title)),
        hire: fcstHireDate(s),
        n,
        crab: mine.filter(isCrabFt).length,
        non: mine.filter(r => !isCrabFt(r)).length,
        rows: mine,
        staff: s
      };
    });
    return people;
  }
  function orgUtil(act, head) {
    return head ? act / head : 0;
  }
  function renderOrgDash() {
    if ($('page-org') && $('page-org').classList.contains('hidden')) return;
    if (!$('orgKpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.orgGrain || 'month';
    const isYear = grain === 'year';
    const pick = state.orgPick || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const prev = addMonths(new Date(y, viewM - 1, 1), -1);
    const py = prev.getFullYear(), pm = prev.getMonth() + 1;
    const rocY = y - 1911;
    const officeLab = ddLabel('office');
    const tree = scopedUnitTree();
    const focusSet = unitOfficeSet(tree.id);
    const orgSnap = orgPeriodSnap(orgHrRoster(focusSet), y, viewM, isYear);
    const staff = orgSnap.onEnd.map(p => p.staff).filter(Boolean);
    const monthRows = Array.from({ length: 12 }, (_, i) => orgMonthRows(y, i + 1, focusSet));
    const yoyRows = Array.from({ length: 12 }, (_, i) => orgMonthRows(y - 1, i + 1, focusSet));
    const rowsNow = isYear ? monthRows.filter((_, i) => i < viewM).flat() : monthRows[viewM - 1];
    const rowsLast = isYear ? [] : (viewM === 1 ? orgMonthRows(y - 1, 12, focusSet) : monthRows[viewM - 2]);
    const rowsYoy = isYear ? yoyRows.filter((_, i) => i < viewM).flat() : yoyRows[viewM - 1];
    const people = orgPackPeople(staff, rowsNow);
    const splitNow = orgSplit(rowsNow);
    const splitLast = orgSplit(rowsLast);
    const splitYoy = orgSplit(rowsYoy);
    const tally = list => {
      const ft = list.filter(p => !p.pt);
      const pt = list.filter(p => p.pt);
      const act = list.filter(p => p.n > 0);
      const actFt = ft.filter(p => p.n > 0);
      const actPt = pt.filter(p => p.n > 0);
      const mgrN = list.filter(p => p.mgr).reduce((s, p) => s + p.n, 0);
      const orgN = list.reduce((s, p) => s + p.n, 0);
      return {
        head: list.length, headFt: ft.length, headPt: pt.length,
        act: act.length, actFt: actFt.length, actPt: actPt.length,
        util: orgUtil(act.length, list.length),
        utilFt: orgUtil(actFt.length, ft.length),
        utilPt: orgUtil(actPt.length, pt.length),
        mgrN, orgN,
        per: act.length ? orgN / act.length : 0
      };
    };
    const nowH = tally(people);
    const caseMom = splitLast.all ? (splitNow.all - splitLast.all) / splitLast.all * 100 : null;
    const caseYoy = splitYoy.all ? (splitNow.all - splitYoy.all) / splitYoy.all * 100 : null;
    if ($('orgSeg')) $('orgSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('orgStaffBtn')) $('orgStaffBtn').classList.toggle('on', !!state.orgStaffOpen);
    const orgMgr = orgUnitMgr(tree, focusSet);
    $('orgTitle').textContent = orgMgr ? `${orgMgr}｜組織管理分析` : '組織管理分析';
    $('orgMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ 新媒合 ｜ ${isYear ? `1–${viewM}月累計` : '當月'} ｜ 目前單位：${tree.name}${orgMgr ? ' ｜ 營業處經理 ' + orgMgr : ''} ｜ 點柱切換月份`;
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const pctHtml = p => {
      if (p == null || !isFinite(p)) return '—';
      const t = crabPpTxt(p);
      const cls = crabCls(p);
      return cls ? `<span class="${cls}">${t}</span>` : t;
    };
    $('orgKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">組織人數</div>
        <div class="v">${fmt(nowH.head)}<span class="unit"> 人</span></div>
        <div class="s">正職${fmt(nowH.headFt)}人 ｜ 兼職${fmt(nowH.headPt)}人</div>
      </div>
      <div class="card kpi">
        <div class="k">實動人數</div>
        <div class="v">${fmt(nowH.act)}<span class="unit"> 人</span></div>
        <div class="s">當月有產件的組織成員</div>
      </div>
      <div class="card kpi">
        <div class="k">人員稼動率</div>
        <div class="v">${(nowH.util * 100).toFixed(1)}<span class="unit"> %</span></div>
        <div class="s">實動人數 ÷ 組織人數</div>
      </div>
      <div class="card kpi">
        <div class="k">${lab}新媒合</div>
        <div class="v">${fmt(splitNow.all)}<span class="unit"> 件</span></div>
        <div class="s">${isYear ? `同期比 ${pctHtml(caseYoy)}` : `上月比 ${pctHtml(caseMom)}`}</div>
      </div>`;
    const months = monthRows.map((rows, i) => ({ i: i + 1, ...orgSplit(rows) }));
    const ytdAll = months.filter(x => x.i <= filterM).reduce((s, x) => s + x.all, 0);
    $('orgChartTitle').textContent = '1-12月新媒合趨勢';
    $('orgChartNote').textContent = `深藍非轉銜、淺藍轉銜；點柱切換本月數字。柱內為件數，柱上為總件與轉銜占比。1至${filterM}月累計${fmt(ytdAll)}件。`;
    const maxBar = Math.max(...months.map(x => x.all), 1);
    $('orgMonthBars').innerHTML = `<div class="crab-vbars">${months.map(x => {
      const h = x.all ? Math.max(8, (x.all / maxBar) * 100) : 3;
      const crabH = x.all ? (x.crab / x.all) * 100 : 0;
      const nonH = x.all ? (x.non / x.all) * 100 : 0;
      const on = !isYear && x.i === viewM;
      const muted = x.i > filterM;
      return `<div class="crab-vcol${on ? ' on' : ''}${muted ? ' off' : ''}" data-org-m="${x.i}">
        <div class="crab-vnum">${muted ? '' : fmt(x.all || 0)}</div>
        <div class="crab-vpct">${x.all ? revPct(x.crab, x.all) + '%' : ''}</div>
        <div class="crab-vtrack"><div class="crab-vbar" style="height:${h}%">
          <i class="non" style="flex:${Math.max(nonH, x.non ? 0.01 : 0.001)}">${x.non ? fmt(x.non) : ''}</i>
          <i class="crab" style="flex:${Math.max(crabH, x.crab ? 0.01 : 0)}">${x.crab ? fmt(x.crab) : ''}</i>
        </div></div>
        <div class="crab-vlbl">${x.i}月</div>
      </div>`;
    }).join('')}</div>`;
    const ranked = [...people].sort((a, b) => (b.n - a.n) || a.name.localeCompare(b.name, 'zh-Hant'));
    const maxN = Math.max(...ranked.map(p => p.n), 1);
    const nCol = Math.max(3, Math.ceil(ranked.length / 8) || 3);
    const cols = Array.from({ length: nCol }, (_, i) => ranked.slice(i * 8, i * 8 + 8));
    const rankWide = ranked.length > 24;
    $('orgOffRank').innerHTML = `<h4>組織業績排行榜</h4>
      <p class="note">依篩選單位轄下組織成員新媒合件數排名</p>
      <div class="org-rank-scroll"><div class="off-rank-3${rankWide ? ' org-rank-wide' : ''}"${rankWide ? ` style="grid-template-columns:repeat(${nCol},minmax(200px,1fr));min-width:${nCol * 220}px"` : ''}>${cols.map((col, ci) => `<div class="rank-list">${col.map((p, i) => rankRowHtml(ci * 8 + i, p.name, (p.n / maxN) * 100, fmt(p.n), p.n >= 5 ? 'cnt-hi' : (p.n === 1 ? 'lo' : ''))).join('')}</div>`).join('')}</div></div>`;
    const share = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '0%';
    const rateTxt = v => (v * 100).toFixed(1) + '%';
    const mgrFt = people.filter(p => p.mgr && !p.pt).reduce((s, p) => s + p.n, 0);
    const mgrPt = people.filter(p => p.mgr && p.pt).reduce((s, p) => s + p.n, 0);
    const orgFt = people.filter(p => !p.pt).reduce((s, p) => s + p.n, 0);
    const orgPt = people.filter(p => p.pt).reduce((s, p) => s + p.n, 0);
    const cmpPick = state.orgCmpPick || 'act';
    const cmpCase = (n, row, pt) => `<td class="v num-hit" data-org-cmp-case="${row}" data-org-cmp-pt="${pt}">${fmt(n)}</td>`;
    const cmpTr = (id, cells) => `<tr data-org-cmp="${id}" class="${cmpPick === id ? 'on' : ''}">${cells}</tr>`;
    $('orgCmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>
      <th>比較項目</th><th>正職</th><th>兼職</th><th>合計</th><th>正職%</th><th>兼職%</th>
    </tr></thead><tbody>
      ${cmpTr('head', `<td>組織人數</td><td>${fmt(nowH.headFt)}</td><td>${fmt(nowH.headPt)}</td><td>${fmt(nowH.head)}</td><td>${share(nowH.headFt, nowH.head)}</td><td>${share(nowH.headPt, nowH.head)}</td>`)}
      ${cmpTr('act', `<td>實動人數</td><td>${fmt(nowH.actFt)}</td><td>${fmt(nowH.actPt)}</td><td>${fmt(nowH.act)}</td><td>${share(nowH.actFt, nowH.act)}</td><td>${share(nowH.actPt, nowH.act)}</td>`)}
      ${cmpTr('util', `<td>稼動率</td><td>${rateTxt(nowH.utilFt)}</td><td>${rateTxt(nowH.utilPt)}</td><td>${rateTxt(nowH.util)}</td><td>${share(nowH.actFt, nowH.headFt)}</td><td>${share(nowH.actPt, nowH.headPt)}</td>`)}
      ${cmpTr('mgr', `<td>主管個人件數</td>${cmpCase(mgrFt, 'mgr', 'ft')}${cmpCase(mgrPt, 'mgr', 'pt')}${cmpCase(nowH.mgrN, 'mgr', 'all')}<td>${share(mgrFt, nowH.mgrN)}</td><td>${share(mgrPt, nowH.mgrN)}</td>`)}
      ${cmpTr('orgN', `<td>組織件數</td>${cmpCase(orgFt, 'org', 'ft')}${cmpCase(orgPt, 'org', 'pt')}${cmpCase(nowH.orgN, 'org', 'all')}<td>${share(orgFt, nowH.orgN)}</td><td>${share(orgPt, nowH.orgN)}</td>`)}
      ${cmpTr('per', `<td>人均件</td><td>${nowH.actFt ? (orgFt / nowH.actFt).toFixed(2) : '0'}</td><td>${nowH.actPt ? (orgPt / nowH.actPt).toFixed(2) : '0'}</td><td>${nowH.act ? nowH.per.toFixed(2) : '0'}</td><td>0%</td><td>0%</td>`)}
    </tbody></table>`;
    const countCache = {};
    const monthCountsAt = (yy, mm) => {
      const k = yy + '/' + mm;
      if (!countCache[k]) {
        const rows = yy === y ? monthRows[mm - 1] : orgMonthRows(yy, mm, focusSet);
        countCache[k] = orgCountByStaff(rows);
      }
      return countCache[k];
    };
    const last4 = [];
    for (let i = 3; i >= 0; i--) {
      let yy = y, mm = viewM - i;
      while (mm <= 0) { mm += 12; yy -= 1; }
      last4.push({ y: yy, m: mm, counts: monthCountsAt(yy, mm) });
    }
    const idleOf = p => {
      let n = 0;
      for (let back = 0; back < 12; back++) {
        let yy = y, mm = viewM - back;
        while (mm <= 0) { mm += 12; yy -= 1; }
        const counts = monthCountsAt(yy, mm);
        if (orgStaffN(p.staff, counts) > 0) break;
        const hire = p.hire;
        const leave = p.leave || orgLeaveDate(p.staff);
        const start = new Date(yy, mm - 1, 1);
        const end = monthEnd(start);
        if (hire && hire > end) break;
        if (leave && start > leave) break;
        n += 1;
      }
      return n;
    };
    const snapRows = monthRows[viewM - 1] || [];
    const asOf = monthEnd(new Date(y, viewM - 1, 1));
    const enrichMem = (p, left) => {
      const leave = orgLeaveDate(p.staff);
      const tenEnd = (left && leave && leave < asOf) ? leave : asOf;
      const monthsN = Array.from({ length: 12 }, (_, i) => orgStaffN(p.staff, monthCountsAt(y, i + 1)));
      const ytd = monthsN.slice(0, viewM).reduce((s, n) => s + n, 0);
      const rowsByMonth = monthRows.map(rows => orgPersonRows(p, rows));
      const ytdRows = uniqueById(rowsByMonth.slice(0, viewM).flat());
      const leaseRows = ytdRows.filter(orgIsLeaseRow);
      const mgmtRows = ytdRows.filter(r => !orgIsLeaseRow(r));
      const tenM = orgTenureMonths(p.hire, tenEnd);
      const packed = {
        ...p,
        left: !!left,
        leave,
        idle: idleOf({ ...p, leave }),
        m4: last4.map(x => orgStaffN(p.staff, x.counts)),
        monthsN,
        ytd,
        avg: viewM ? ytd / viewM : 0,
        years: orgTenure(p.hire, tenEnd),
        tenM,
        under3: (tenM ?? 99) < 3,
        stLab: left ? '離職' : '在職',
        rowsByMonth,
        rows: ytdRows,
        leaseRows,
        mgmtRows,
        leaseN: leaseRows.length,
        mgmtN: mgmtRows.length
      };
      return packed;
    };
    const peopleX = people.map(p => enrichMem(p, false));
    const rankedYtd = [...peopleX].sort((a, b) => (b.ytd - a.ytd) || a.name.localeCompare(b.name, 'zh-Hant'));
    rankedYtd.forEach((p, i) => { p.rank = p.ytd > 0 ? i + 1 : 0; });
    const onIds = new Set(people.map(p => (p.staff && p.staff.id != null ? p.staff.id : 'n:' + p.name)));
    const leftStaff = orgMemStaffPool(focusSet)
      .filter(x => x.left)
      .map(x => x.staff)
      .filter(s => !onIds.has(s.id != null ? s.id : 'n:' + s.name));
    const leftPeopleX = orgPackPeople(leftStaff, rowsNow).map(p => enrichMem(p, true))
      .filter(p => orgShowYearQuit(p, y));
    const rankedLeft = [...leftPeopleX].sort((a, b) => (b.ytd - a.ytd) || a.name.localeCompare(b.name, 'zh-Hant'));
    rankedLeft.forEach((p, i) => { p.rank = p.ytd > 0 ? i + 1 : 0; });
    const memPeopleX = peopleX.concat(leftPeopleX);
    const idlePeople = peopleX.filter(p => p.idle > 0);
    const band = state.orgIdleBand || 'all';
    const bandOf = p => (p.idle >= 4 ? 4 : p.idle);
    const shown = idlePeople.filter(p => band === 'all' || bandOf(p) === Number(band)).sort((a, b) => (b.idle - a.idle) || a.name.localeCompare(b.name, 'zh-Hant'));
    const n4 = idlePeople.filter(p => p.idle >= 4).length;
    const n3 = idlePeople.filter(p => p.idle === 3).length;
    const n2 = idlePeople.filter(p => p.idle === 2).length;
    const n1 = idlePeople.filter(p => p.idle === 1).length;
    $('orgIdleSeg').innerHTML = [
      ['all', `全部${idlePeople.length}`],
      ['4', `4個月以上 ${n4}`],
      ['3', `3個月 ${n3}`],
      ['2', `2個月 ${n2}`],
      ['1', `1個月 ${n1}`]
    ].map(([id, lab2]) => `<button type="button" data-org-idle="${id}" class="${band === id ? 'on' : ''}">${lab2}</button>`).join('');
    const idleLab = n => n >= 4 ? '4個月以上' : `${n}個月`;
    const idleCls = n => n >= 4 ? 'idle-4' : (n === 3 ? 'idle-3' : (n === 2 ? 'idle-2' : 'idle-1'));
    const mTh = last4.map(x => `<th>${x.m}月</th>`).join('');
    $('orgIdleTbl').innerHTML = `<table class="crab-tbl org-idle-tbl"><thead><tr>
      <th>姓名</th><th>職稱</th><th>正兼職</th>${mTh}<th>未產件期間</th>
    </tr></thead><tbody>
      ${shown.map(p => `<tr>
        <td>${esc(p.name)}</td><td>${esc(p.title)}</td><td>${p.pt ? '兼職' : '正職'}</td>
        ${p.m4.map(n => `<td class="v">${fmt(n || 0)}</td>`).join('')}
        <td><span class="org-idle-tag ${idleCls(p.idle)}">${idleLab(p.idle)}</span></td>
      </tr>`).join('') || '<tr><td colspan="8">目前沒有連續未產件人員</td></tr>'}
    </tbody></table>`;
    const idleTop = idlePeople.filter(p => p.idle >= 4).slice(0, 4).map(p => p.name);
    $('orgJudge').innerHTML = `<h4>管理結論（${esc(tree.name)}）</h4>
      ${judgeP('人力', `${lab}組織${fmt(nowH.head)}人（正職${fmt(nowH.headFt)}、兼職${fmt(nowH.headPt)}），實動${fmt(nowH.act)}人，稼動率${(nowH.util * 100).toFixed(1)}%。`)}
      ${judgeP('產件', `${lab}新媒合${fmt(splitNow.all)}件，非轉銜${fmt(splitNow.non)}件、轉銜${fmt(splitNow.crab)}件；人均${nowH.act ? nowH.per.toFixed(2) : '0'}件。`)}
      ${judgeP('未產件', idlePeople.length
        ? `連續未產件${fmt(idlePeople.length)}人，其中4個月以上${fmt(n4)}人${idleTop.length ? '（' + idleTop.join('、') + '）' : ''}。`
        : '本期組織成員皆有產件。')}`;
    const memTen = state.orgMemTen || 'all';
    const memIdle = state.orgMemIdle || 'all';
    const memSt = state.orgMemSt || 'on';
    const memQ = String(state.orgMemQ || '').trim();
    const memBySt = memPeopleX.filter(p => memSt === 'all' || (memSt === 'left' ? p.left : !p.left));
    const memBandOf = p => (p.idle >= 4 ? 4 : p.idle);
    const memTenOk = p => {
      if (memTen === 'all') return true;
      if (memTen === 'y2') return (p.tenM ?? -1) >= 24;
      if (memTen === 'y1') return (p.tenM ?? -1) >= 12 && p.tenM < 24;
      if (memTen === 'm3y') return (p.tenM ?? -1) >= 3 && p.tenM < 12;
      if (memTen === 'u3') return p.under3;
      return true;
    };
    const memIdleOk = p => memIdle === 'all' || (p.idle > 0 && memBandOf(p) === Number(memIdle));
    let memList = memBySt.filter(p => memTenOk(p) && memIdleOk(p));
    if (memQ) memList = memList.filter(p => p.name.includes(memQ) || p.title.includes(memQ) || p.office.includes(memQ));
    const memSort = state.orgMemSort || 'rank';
    const memDir = state.orgMemDir || 'asc';
    const memSign = memDir === 'asc' ? 1 : -1;
    const memVal = p => {
      if (memSort === 'name') return p.name;
      if (memSort === 'title') return p.title;
      if (memSort === 'st') return p.stLab;
      if (memSort === 'pt') return p.pt ? 1 : 0;
      if (memSort === 'years') return p.tenM ?? -1;
      if (/^m\d+$/.test(memSort)) return p.monthsN[Number(memSort.slice(1)) - 1] || 0;
      if (memSort === 'ytd') return p.ytd || 0;
      if (memSort === 'rank') return p.rank > 0 ? p.rank : 9999;
      if (memSort === 'avg') return p.avg || 0;
      if (memSort === 'lease') return p.leaseN || 0;
      if (memSort === 'mgmt') return p.mgmtN || 0;
      return p.rank > 0 ? p.rank : 9999;
    };
    memList = [...memList].sort((a, b) => {
      const la = a.left ? 1 : 0, lb = b.left ? 1 : 0;
      if (la !== lb) return la - lb;
      const va = memVal(a), vb = memVal(b);
      const cmp = typeof va === 'string'
        ? va.localeCompare(vb, 'zh-Hant')
        : (va - vb);
      return memSign * cmp || a.name.localeCompare(b.name, 'zh-Hant');
    });
    const idleN4 = memBySt.filter(p => p.idle >= 4).length;
    const idleN3 = memBySt.filter(p => p.idle === 3).length;
    const idleN2 = memBySt.filter(p => p.idle === 2).length;
    const idleN1 = memBySt.filter(p => p.idle === 1).length;
    const tenY2 = memBySt.filter(p => (p.tenM ?? -1) >= 24).length;
    const tenY1 = memBySt.filter(p => (p.tenM ?? -1) >= 12 && p.tenM < 24).length;
    const tenM3 = memBySt.filter(p => (p.tenM ?? -1) >= 3 && p.tenM < 12).length;
    const under3N = memBySt.filter(p => p.under3).length;
    const tenOn = id => memTen === id ? ' on' : '';
    const idleOn = id => memIdle === id ? ' on' : '';
    if ($('orgMemSeg')) $('orgMemSeg').innerHTML = [
      ['all', `全部${memBySt.length}`, 'org-mem-all', memTen === 'all' && memIdle === 'all' ? ' on' : ''],
      ['y2', `年資>2年 ${tenY2}`, 'org-mem-ten', tenOn('y2')],
      ['y1', `年資滿1年未滿2年 ${tenY1}`, 'org-mem-ten', tenOn('y1')],
      ['m3y', `年資滿3個月未滿1年 ${tenM3}`, 'org-mem-ten', tenOn('m3y')],
      ['u3', `年資<3個月 ${under3N}`, 'org-mem-ten', tenOn('u3')],
      ['4', `4個月以上 ${idleN4}`, 'org-mem-idle', idleOn('4')],
      ['3', `3個月 ${idleN3}`, 'org-mem-idle', idleOn('3')],
      ['2', `2個月 ${idleN2}`, 'org-mem-idle', idleOn('2')],
      ['1', `1個月 ${idleN1}`, 'org-mem-idle', idleOn('1')]
    ].map(([id, lab2, cls, on]) => `<button type="button" data-org-mem="${id}" class="${cls}${on}">${lab2}</button>`).join('');
    renderOrgHr(tree, focusSet, y, viewM, rocY);
    renderOrgFlow(tree, focusSet, y, viewM, rocY);
    if ($('orgMemQ') && $('orgMemQ') !== document.activeElement) $('orgMemQ').value = state.orgMemQ || '';
    if ($('orgMemSt') && $('orgMemSt') !== document.activeElement) $('orgMemSt').value = memSt;
    const memPick = state.orgMemPick || '';
    const memMark = key => memSort === key ? ' sort-on' : '';
    staffPeople.orgMem = memPeopleX;
    const byName = (a, b) => a.name.localeCompare(b.name, 'zh-Hant');
    const hiredYear = [...memPeopleX].filter(p => p.hire && p.hire.getFullYear() === y).sort(byName);
    const quitYear = [...leftPeopleX].sort(byName);
    const tenAvg = test => {
      const list = peopleX.filter(p => test(p.tenM ?? -1));
      if (!list.length) return '0';
      return (list.reduce((s, p) => s + (p.avg || 0), 0) / list.length).toFixed(1);
    };
    const memYtd = peopleX.reduce((s, p) => s + (p.ytd || 0), 0);
    const hitN = (n, kind, on) => `<button type="button" class="num-hit-txt${on ? ' on' : ''}" data-org-mem-judge="${kind}">${fmt(n)}</button>`;
    const judgeKind = state.orgMemJudgeKind || '';
    if ($('orgMemJudge')) $('orgMemJudge').innerHTML = `<h4>組織管理分析說明（${esc(tree.name)}）</h4>
      ${judgeP('人力', `在職${fmt(peopleX.length)}人，當年度離職${fmt(leftPeopleX.length)}人。`)}
      ${judgeP('產件', `${lab}在職累計新媒合${fmt(memYtd)}件；連續未產件${fmt(idlePeople.length)}人${n4 ? '，其中4個月以上' + fmt(n4) + '人' : ''}。年資>2年均產${tenAvg(m => m >= 24)}件，年資滿1年未滿2年均產${tenAvg(m => m >= 12 && m < 24)}件，年資滿3個月未滿1年均產${tenAvg(m => m >= 3 && m < 12)}件，年資<3個月均產${tenAvg(m => m >= 0 && m < 3)}件。`)}
      <p><span class="judge-k">異動：</span>當年度到職${hitN(hiredYear.length, 'hired', judgeKind === 'hired')}人，離職${hitN(quitYear.length, 'left', judgeKind === 'left')}人。</p>`;
    const nbox = $('orgMemJudgeNames');
    if (nbox) {
      const kind = judgeKind;
      const list = kind === 'hired' ? hiredYear : (kind === 'left' ? quitYear : []);
      const lab2 = kind === 'hired' ? '當年度到職' : (kind === 'left' ? '當年度離職' : '');
      if (!kind) {
        nbox.classList.add('hidden');
        nbox.innerHTML = '';
      } else {
        nbox.classList.remove('hidden');
        nbox.innerHTML = `${staffHead(lab2 + ' ｜ ' + fmt(list.length) + '人')}
          <div class="src-staff-scroll"><table class="src-combo org-hr-people-tbl">
            <thead><tr><th>業務</th><th>職稱</th><th>到職日</th><th>離職日</th><th>年資</th></tr></thead>
            <tbody>${list.length ? list.map(p => `<tr>
              <td>${esc(p.name)}</td>
              <td>${esc(p.title)}</td>
              <td>${orgHrDay(p.hire)}</td>
              <td>${orgHrDay(p.leave)}</td>
              <td>${esc(orgTenure(p.hire, (p.left && p.leave && p.leave < asOf) ? p.leave : asOf))}</td>
            </tr>`).join('') : `<tr><td colspan="5" class="muted">無符合人員</td></tr>`}</tbody>
          </table></div>`;
      }
    }
    if ($('orgMemTbl')) $('orgMemTbl').innerHTML = `<table class="crab-tbl org-mem-tbl"><thead><tr>
      <th data-org-mem-sort="name" class="${memMark('name')}">成員</th>
      <th data-org-mem-sort="title" class="${memMark('title')}">職稱</th>
      <th data-org-mem-sort="st" class="${memMark('st')}">狀態</th>
      <th data-org-mem-sort="pt" class="${memMark('pt')}">正兼職</th>
      <th data-org-mem-sort="years" class="${memMark('years')}">年資</th>
      ${Array.from({ length: 12 }, (_, i) => `<th data-org-mem-sort="m${i + 1}" class="num-col${i + 1 === viewM ? ' on-m' : ''}${memMark('m' + (i + 1))}">${i + 1}月</th>`).join('')}
      <th data-org-mem-sort="ytd" class="num-col${memMark('ytd')}">累計</th>
      <th data-org-mem-sort="rank" class="num-col${memMark('rank')}">排名</th>
      <th data-org-mem-sort="avg" class="num-col${memMark('avg')}">月均產</th>
      <th data-org-mem-sort="lease" class="num-col${memMark('lease')}">包租</th>
      <th data-org-mem-sort="mgmt" class="num-col${memMark('mgmt')}">代管</th>
    </tr></thead><tbody>
      ${memList.map(p => {
        const id = p.office + '\t' + p.name;
        const cls = [memPick === id ? 'on' : '', p.under3 && !p.left ? 'org-new' : '', p.left ? 'org-left' : ''].filter(Boolean).join(' ');
        const monthTd = (n, i) => {
          const extra = i + 1 === viewM ? 'on-m' : '';
          const slot = orgMonthSlot(y, i + 1, n, p.hire, p.leave);
          if (slot === 'post') return `<td class="v num-col post ${extra}">已離職</td>`;
          if (i + 1 > filterM) return '<td class="v"></td>';
          if (slot === 'pre') return `<td class="v num-col pre ${extra}">未到職</td>`;
          return orgNumTd(n, 'm' + (i + 1), `num-col ${extra}`);
        };
        return `<tr data-org-mem-row="${esc(id)}" class="${cls}">
        <td class="name-hit">${esc(p.name)}</td>
        <td>${esc(p.title)}</td>
        <td>${esc(p.stLab)}</td>
        <td>${p.pt ? '兼職' : '正職'}</td>
        <td>${esc(p.years)}</td>
        ${p.monthsN.map((n, i) => monthTd(n, i)).join('')}
        ${orgNumTd(p.ytd, 'ytd', 'num-col')}
        <td class="v num-col">${p.rank || 0}</td>
        <td class="v num-col">${(p.avg || 0).toFixed(1)}</td>
        ${orgNumTd(p.leaseN, 'lease', 'num-col')}
        ${orgNumTd(p.mgmtN, 'mgmt', 'num-col')}
      </tr>`;
      }).join('') || '<tr><td colspan="22">無符合條件的人員</td></tr>'}
    </tbody></table>`;
    bindStaffBox('orgMemCase', 'orgMem');
    if ($('orgMemCase')) $('orgMemCase').innerHTML = staffCasePanel('orgMem');
    const box = $('orgStaffBox');
    bindStaffBox('orgStaffBox', 'org');
    box.classList.toggle('hidden', !state.orgStaffOpen);
    if (!state.orgStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'org') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const flt = state.orgStaffFilter;
    let staffSrc = people;
    if (flt) {
      if (flt.row === 'mgr') staffSrc = staffSrc.filter(p => p.mgr);
      if (flt.pt === 'ft') staffSrc = staffSrc.filter(p => !p.pt);
      if (flt.pt === 'pt') staffSrc = staffSrc.filter(p => p.pt);
    }
    const sorted = sortStaffPeople(staffSrc.map(p => ({ ...p, total: p.n })), state.orgStaffSort || 'n', state.orgStaffDir || 'desc');
    staffPeople.org = sorted;
    const fltLab = flt
      ? ' ｜ ' + (flt.row === 'mgr' ? '主管個人件數' : '組織件數') + (flt.pt === 'ft' ? '｜正職' : flt.pt === 'pt' ? '｜兼職' : '｜合計')
      : '';
    box.innerHTML = `
      ${staffHead(esc(tree.name) + ' ｜ 組織成員案件明細' + fltLab)}
      <p class="src-staff-k">組織${fmt(nowH.head)}人、實動${fmt(nowH.act)}人。點數字展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office" class="${staffSortMark('org', 'office')}">營業處</th>
        <th data-sort="name" class="${staffSortMark('org', 'name')}">姓名</th>
        <th data-sort="title" class="${staffSortMark('org', 'title')}">職稱</th>
        <th data-sort="n" class="${staffSortMark('org', 'n')}">件數</th>
        <th data-sort="non" class="${staffSortMark('org', 'non')}">非轉銜</th>
        <th data-sort="crab" class="${staffSortMark('org', 'crab')}">轉銜</th>
      </tr></thead><tbody>
        ${sorted.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td><td>${esc(p.title)}</td>
          ${orgNumTd(p.n, 'n')}${orgNumTd(p.non, 'non')}${orgNumTd(p.crab, 'crab')}
        </tr>`).join('') || '<tr><td colspan="6">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('org')}`;
    installSnapButtons();
  }
  function fcstKeep(set, r) {
    return officeSetHasRow(set, r, r.so) || officeSetHasRow(set, r, crabNormSo(r.so));
  }
  function skyfunMonthPerf(year, month) {
    return monthLeaseRows(year, month);
  }
  function fcstPack(offices, year, month, isYear) {
    const set = copyOfficeSet(offices);
    const fromM = isYear ? 1 : month;
    const rows = [];
    let fcst = 0;
    for (let mm = fromM; mm <= month; mm++) {
      skyfunMonthPerf(year, mm).forEach(r => { if (fcstKeep(set, r)) rows.push(r); });
      fcst += sumFcst(set, year, mm);
    }
    const lastRows = [];
    if (isYear) {
      for (let mm = fromM; mm <= month; mm++) {
        skyfunMonthPerf(year - 1, mm).forEach(r => { if (fcstKeep(set, r)) lastRows.push(r); });
      }
    } else {
      const prev = addMonths(new Date(year, month - 1, 1), -1);
      skyfunMonthPerf(prev.getFullYear(), prev.getMonth() + 1).forEach(r => { if (fcstKeep(set, r)) lastRows.push(r); });
    }
    const act = uniqueById(rows).length;
    const last = uniqueById(lastRows).length;
    const staff = fcstStaffPool(set);
    const movers = new Set(rows.map(r => r.sl).filter(s => s && s !== '公司'));
    const active = movers.size;
    const total = staff.length;
    return {
      fcst, act, last, gap: act - fcst, mom: act - last,
      pct: fcst ? act / fcst : null,
      active, total, rate: total ? active / total : 0,
      avg: active ? act / active : 0, rows: uniqueById(rows)
    };
  }
  function fcstOfficesOf(id) {
    const all = fcstScopeOffices();
    const set = unitOfficeSet(!id || id === '營業部' ? '營業部' : id);
    if (!set) return all;
    return all.filter(o => set.has(o));
  }
  function renderFcstAnalysis() {
    if (!$('fcstKpis')) return;
    const y = state.end.getFullYear();
    const m = state.end.getMonth() + 1;
    const grain = state.fcstGrain || 'week';
    const isYear = grain === 'year';
    const isWeek = grain === 'week';
    const typeLab = leaseTypeShort() || '新媒合';
    const offices = fcstScopeOffices();
    const decorate = node => {
      const kids = (node.kids || []).map(decorate);
      let offs;
      if (node.id === '__SEL__' || node.id === '營業部') offs = offices.slice();
      else if (REGIONS[node.id]) offs = offices.filter(o => (REGIONS[node.id] || []).includes(o));
      else offs = offices.filter(o => o === node.id);
      return { ...node, kids, offices: offs, c: fcstPack(offs, y, m, isYear) };
    };
    const leafIds = selectedSalesOfficeLeaves();
    const keepLeaves = new Set(officeFilterKind() === 'offices' ? leafIds : []);
    const rawRoot = officeFilterKind() === 'offices' && leafIds.length
      ? {
          id: '__SEL__', name: '管轄單位加總',
          kids: leafIds.filter(o => offices.includes(o)).map(o => ({ id: o, name: o, kids: [] }))
        }
      : {
          id: '營業部', name: '營業部',
          kids: Object.entries(REGIONS).map(([r, arr]) => ({
            id: r, name: r,
            kids: arr.filter(o => offices.includes(o)).map(o => ({ id: o, name: o, kids: [] }))
          })).filter(n => n.kids.length)
        };
    const prune = node => {
      const kids = (node.kids || []).map(prune).filter(Boolean);
      if (SALES_OFFICE_SET.has(node.id) && !keepLeaves.has(node.id) && !(node.c.fcst || node.c.act)) return null;
      if (REGIONS[node.id] && !kids.length) return null;
      return { ...node, kids };
    };
    const root = prune(decorate(rawRoot)) || decorate(rawRoot);
    const gSort = state.fcstTblSort || '';
    if (gSort) {
      sortUnitTree(root, n => {
        if (gSort === 'name') return n.name;
        if (gSort === 'owner') return displayOwner(n.id, n.name) || '';
        if (gSort === 'fcst') return n.c.fcst;
        if (gSort === 'act') return n.c.act;
        if (gSort === 'pct') return n.c.pct || 0;
        if (gSort === 'gap') return n.c.gap;
        if (gSort === 'last') return n.c.last;
        if (gSort === 'mom') return n.c.mom;
        if (gSort === 'active') return n.c.active;
        if (gSort === 'avg') return n.c.avg;
        return n.c.gap;
      }, state.fcstTblDir || 'desc');
    }
    const open = new Set(state.fcstOpen || ['營業部']);
    if (!findUnitNode(root, state.fcstFocus || '')) state.fcstFocus = root.id;
    const focus = state.fcstFocus || root.id;
    const focusNode = findUnitNode(root, focus) || root;
    const focusOffices = focusNode.offices || fcstOfficesOf(focus);
    const all = focusNode.c || fcstPack(focusOffices, y, m, isYear);
    const done = all.pct == null ? 0 : all.pct;
    const short = all.fcst - all.act;
    const signedHtml = (n, unit) => {
      const v = Math.round(Number(n) || 0);
      const cls = crabCls(v);
      const body = `${v > 0 ? '+' : ''}${fmt(v)}${unit || ''}`;
      return cls ? `<span class="${cls}">${body}</span>` : body;
    };
    const pctTxt = p => p == null || !isFinite(p) ? '—' : (p * 100).toFixed(1) + '%';
    const lastLab = isYear ? '同期' : '上月';
    const lastLabKpi = isYear ? '同期' : '上月';
    if ($('fcstSeg')) $('fcstSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('fcstStaffBtn')) $('fcstStaffBtn').classList.toggle('on', !!state.fcstStaffOpen);
    const periodStart = isYear ? new Date(y, 0, 1) : monthStart(state.end);
    const periodEnd = monthEnd(state.end);
    const grainLab = isWeek ? '週別' : (isYear ? `年度累計1–${m}月` : '月別');
    $('fcstMeta').textContent = `統計期間：${slash(periodStart)}～${slash(periodEnd)}｜${ddLabel('office')}｜${focusNode.name}｜${typeLab}｜${grainLab}`;
    $('fcstKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${isYear ? '累計實績' : '當月實績'}</div>
        <div class="v">${fmt(all.act)}<span class="unit"> 件</span></div>
        <div class="s">${lastLabKpi}${fmt(all.last)}件｜差異${signedHtml(all.mom, '件')}</div>
      </div>
      <div class="card kpi">
        <div class="k">${isYear ? '累計目標' : '本月目標'}</div>
        <div class="v">${fmt(all.fcst)}<span class="unit"> 件</span></div>
        <div class="s">${short > 0 ? `距目標尚差${fmt(short)}件` : (short < 0 ? `超出目標${fmt(-short)}件` : '已達目標')}</div>
      </div>
      <div class="card kpi">
        <div class="k">目標完成率${all.fcst
          ? `<span class="fcst-hit ${all.act >= all.fcst ? 'ok' : 'no'}">${all.act >= all.fcst ? '已達標' : '未達標'}</span>`
          : ''}</div>
        <div class="v">${(done * 100).toFixed(1)}%</div>
        <div class="s">實績${fmt(all.act)}件 ÷ 目標${fmt(all.fcst)}件</div>
      </div>
      <div class="card kpi">
        <div class="k">實動人力</div>
        <div class="v">${fmt(all.active)}<span class="unit"> 人</span></div>
        <div class="s">總人數${fmt(all.total)}人｜實動率${(all.rate * 100).toFixed(1)}%</div>
      </div>`;
    const dcell = n => crabTd(crabSigned(n), crabCls(n));
    const unitHead = `${tblTh('fcst', 'name', '單位／擔當者')}${tblTh('fcst', 'fcst', '目標')}${tblTh('fcst', 'act', '實績')}${tblTh('fcst', 'gap', '差異')}${tblTh('fcst', 'pct', '達成率')}${tblTh('fcst', 'active', '實動')}${tblTh('fcst', 'avg', '均件')}${tblTh('fcst', 'last', lastLab)}${tblTh('fcst', 'mom', '差異')}`;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-fcst-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      html.push(`<tr class="${on}" data-fcst-focus="${esc(node.id)}">
        ${unitCellHtml(node, depth, tog)}
        <td class="v">${fmt(node.c.fcst)}</td><td class="v">${fmt(node.c.act)}</td>
        ${dcell(node.c.gap)}<td class="v">${pctTxt(node.c.pct)}</td>
        <td class="v">${fmt(node.c.active)}</td><td class="v">${node.c.avg ? node.c.avg.toFixed(1) : '—'}</td>
        <td class="v">${fmt(node.c.last)}</td>${dcell(node.c.mom)}
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if ($('fcstUnitNote')) $('fcstUnitNote').textContent = '點單位查閱｜目標：Dashboard_營業處預估（業務版）';
    if ($('fcstUnitTbl')) $('fcstUnitTbl').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>${unitHead}</tr></thead><tbody>${html.join('')}</tbody></table>`;
    const md = d => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    const weeks = settleWeeks(y, m);
    const weekDays = w => {
      const a = new Date(w.start.getFullYear(), w.start.getMonth(), w.start.getDate());
      const b = new Date(w.end.getFullYear(), w.end.getMonth(), w.end.getDate());
      return Math.max(1, Math.round((b - a) / 86400000) + 1);
    };
    const days = weeks.map(weekDays);
    const totalDays = days.reduce((s, d) => s + d, 0) || 1;
    const monthFcst = isYear ? all.fcst : sumFcst(new Set(focusOffices), y, m);
    const weekFcst = days.map((d, i) => i < days.length - 1 ? Math.round(monthFcst * d / totalDays) : 0);
    if (weekFcst.length) weekFcst[weekFcst.length - 1] = monthFcst - weekFcst.slice(0, -1).reduce((s, n) => s + n, 0);
    const weekRows = skyfunMonthPerf(y, m).filter(r => fcstKeep(new Set(focusOffices), r));
    const weekAct = bucketWeeks(weekRows, weeks);
    const yoyWeeks = settleWeeks(y - 1, m);
    const yoyRows = skyfunMonthPerf(y - 1, m).filter(r => fcstKeep(new Set(focusOffices), r));
    const weekYoy = weeks.map((_, i) => (bucketWeeks(yoyRows, yoyWeeks)[i] || 0));
    const weekBox = $('fcstWeekBox');
    if (weekBox) weekBox.classList.toggle('hidden', !isWeek);
    const day0 = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const today = day0(now);
    let curWi = weeks.findIndex(w => day0(w.start) <= today && today <= day0(w.end));
    const weekCums = [];
    let runT = 0, runA = 0;
    weeks.forEach((_, i) => {
      runT += weekFcst[i] || 0;
      runA += weekAct[i] || 0;
      weekCums.push({ t: weekFcst[i] || 0, a: weekAct[i] || 0, cumT: runT, cumA: runA });
    });
    if (isWeek && $('fcstWeekTbl')) {
      $('fcstWeekTbl').innerHTML = `<table class="crab-tbl"><thead><tr>
        <th>週別／日期</th><th>天數</th><th>目標</th><th>實績</th><th>差異</th>
        <th class="hi">目標累計</th><th>實績累計</th><th>差異</th><th class="hi">達成率</th>
      </tr></thead><tbody>${weeks.map((w, i) => {
        const c = weekCums[i];
        const gap = c.a - c.t, cgap = c.cumA - c.cumT;
        const rate = c.cumT ? c.cumA / c.cumT : null;
        return `<tr class="${i === curWi ? 'mark' : ''}">
          <td>W${i + 1}　${md(w.start)}–${md(w.end)}</td>
          <td>${fmt(days[i])}</td><td>${fmt(c.t)}</td><td>${fmt(c.a)}</td>${dcell(gap)}
          <td>${fmt(c.cumT)}</td><td>${fmt(c.cumA)}</td>${dcell(cgap)}
          <td>${pctTxt(rate)}</td>
        </tr>`;
      }).join('')}</tbody></table>`;
    }
    let asOf = curWi;
    if (asOf < 0) {
      for (let i = weeks.length - 1; i >= 0; i--) {
        if (day0(weeks[i].end) <= today) { asOf = i; break; }
      }
    }
    const as = asOf >= 0 && weekCums[asOf] ? weekCums[asOf] : { cumT: all.fcst, cumA: all.act };
    const cutoff = weeks.length ? day0(weeks[weeks.length - 1].end) : monthEnd(new Date(y, m - 1, 1));
    const cutoffDay = cutoff.getDate();
    const monthStartD = new Date(y, m - 1, 1);
    let leftDays = 0;
    if (today > cutoff) leftDays = 0;
    else if (today < monthStartD) leftDays = cutoffDay;
    else leftDays = Math.round((cutoff - today) / 86400000) + 1;
    const lag = as.cumT - as.cumA;
    const asRate = as.cumT ? as.cumA / as.cumT : null;
    const stillNeed = Math.max(0, monthFcst - as.cumA);
    const perWeek = leftDays > 0 && stillNeed > 0 ? Math.ceil(stillNeed * 7 / leftDays) : 0;
    const lagTxt = lag > 0 ? `較目標落差${fmt(lag)}件` : (lag < 0 ? `較目標超出${fmt(-lag)}件` : '已達當週累計目標');
    const asOfEnd = asOf >= 0 ? day0(weeks[asOf].end) : cutoff;
    const asOfDate = today < monthStartD ? monthStartD : (today > cutoff ? cutoff : today);
    const contribRows = [];
    const fromM = isYear ? 1 : m;
    for (let mm = fromM; mm <= m; mm++) {
      skyfunMonthPerf(y, mm).forEach(r => {
        if (!fcstKeep(new Set(focusOffices), r)) return;
        if (isWeek && mm === m) {
          const d = submitDateOf(r);
          if (d && d > asOfEnd) return;
        }
        contribRows.push(r);
      });
    }
    const manLines = fcstManpowerLines(focusOffices, uniqueById(contribRows), asOfDate);
    $('fcstJudge').innerHTML = `<h4>管理重點（${esc(focusNode.name)}）</h4>
      <p>${esc(`截至當週，實績累計${fmt(as.cumA)}件，${lagTxt}，達成率${pctTxt(asRate)}，本月結截日${fmt(cutoffDay)}號，剩餘${fmt(leftDays)}天，平均每週須達${fmt(perWeek)}件才可達標。`)}</p>
      ${manLines.map(line => `<p>${esc(line)}</p>`).join('')}`;
    const hide = state.fcstHide || {};
    let labels, actual, yoyLine, tgtLine, chartTitle, chartNote;
    if (isWeek) {
      labels = weeks.map((_, i) => 'W' + (i + 1));
      actual = weekAct;
      yoyLine = weekYoy;
      tgtLine = weekFcst;
      chartTitle = `${m}月週別業績趨勢`;
      chartNote = '深藍柱為實績（起租日歸月、送審日歸週；狀態含已生效／已到期／已解約／審／產編）、綠線為去年同期、灰線為目標（依當月目標按結績天數比例）。';
    } else {
      const months = Array.from({ length: 12 }, (_, i) => i + 1);
      const set = new Set(focusOffices);
      const packs = months.map(mm => ({
        act: mm > m ? null : uniqueById(skyfunMonthPerf(y, mm).filter(r => fcstKeep(set, r))).length,
        yoy: uniqueById(skyfunMonthPerf(y - 1, mm).filter(r => fcstKeep(set, r))).length,
        fcst: sumFcst(set, y, mm)
      }));
      labels = months.map(mm => mm + '月');
      if (isYear) {
        let ca = 0, cy = 0, ct = 0;
        actual = packs.map((p, i) => {
          if (i + 1 > m) return null;
          ca += p.act || 0; return ca;
        });
        yoyLine = packs.map((p, i) => { cy += p.yoy || 0; return i + 1 > m ? cy : cy; });
        tgtLine = packs.map((p, i) => { ct += p.fcst || 0; return ct; });
        chartTitle = `1–${m}月累計趨勢`;
        chartNote = '深藍柱為累計實績、綠線為去年同期累計、灰線為目標累計。';
      } else {
        actual = packs.map((p, i) => i + 1 > m ? null : p.act);
        yoyLine = packs.map(p => p.yoy);
        tgtLine = packs.map(p => p.fcst);
        chartTitle = '1–12月業績趨勢';
        chartNote = `深藍柱為實績、綠線為去年同期、灰線為目標；${m < 12 ? `${m + 1}–12月尚未結算` : '全年已列入'}。`;
      }
    }
    if ($('fcstChartTitle')) $('fcstChartTitle').textContent = chartTitle;
    if ($('fcstChartNote')) $('fcstChartNote').textContent = chartNote;
    const bandPlugin = {
      id: 'fcstBand',
      beforeDraw(chart) {
        if (isWeek || isYear) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[m - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        ctx.save();
        ctx.fillStyle = '#e8eef6';
        ctx.fillRect(pt.x - (bw + 10) / 2, chartArea.top, bw + 10, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'fcstLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            if (di === 0 && !isWeek && i + 1 > m) {
              ctx.fillStyle = '#94a3b8';
              ctx.fillText('未結算', pt.x, chartArea.bottom - 6);
              ctx.restore();
              return;
            }
            if (v == null || !pt) { ctx.restore(); return; }
            if (di === 0) {
              ctx.fillStyle = '#fff';
              const base = pt.base != null ? pt.base : chartArea.bottom;
              const h = Math.abs(base - pt.y);
              if (h > 16) {
                ctx.textBaseline = 'middle';
                ctx.fillText(fmt(Math.round(v)), pt.x, (pt.y + base) / 2);
              } else {
                ctx.fillStyle = '#1e4a7a';
                ctx.textBaseline = 'bottom';
                ctx.fillText(fmt(Math.round(v)), pt.x, pt.y - 4);
              }
            } else {
              ctx.fillStyle = ds.borderColor || '#64748b';
              ctx.fillText(fmt(Math.round(v)), pt.x, pt.y + (di === 2 ? -14 : -4));
            }
            ctx.restore();
          });
        });
      }
    };
    if ($('fcstChart')) {
      upsert('fcstChart', 'bar', labels, [
        {
          type: 'bar', label: '實績', data: actual, hidden: !!hide['實績'],
          backgroundColor: '#1e4a7a', borderRadius: 3, order: 3,
          barPercentage: isWeek ? 0.55 : 0.55, categoryPercentage: 0.72, maxBarThickness: 26
        },
        {
          type: 'line', label: '同期', data: yoyLine, hidden: !!hide['同期'],
          borderColor: '#22c55e', backgroundColor: '#fff', tension: 0.25, pointRadius: 3, pointHoverRadius: 4,
          fill: false, spanGaps: true, borderWidth: 2, order: 1,
          pointBackgroundColor: '#86efac', pointBorderColor: '#22c55e', pointBorderWidth: 2
        },
        {
          type: 'line', label: '目標', data: tgtLine, hidden: !!hide['目標'],
          borderColor: '#94a3b8', backgroundColor: '#fff', tension: 0.25, pointRadius: 3, pointHoverRadius: 4,
          fill: false, spanGaps: true, borderWidth: 2, order: 0,
          pointBackgroundColor: '#cbd5e1', pointBorderColor: '#94a3b8', pointBorderWidth: 2
        }
      ], {
        plugins: { legend: { display: false } },
        layout: { padding: { top: 2, right: 4 } },
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#64748b' } },
          y: { beginAtZero: true, grid: { color: '#eef2f7' }, ticks: { font: { size: 10 }, color: '#94a3b8' } }
        }
      }, [bandPlugin, labelPlugin]);
    }
    if ($('fcstLegend')) {
      $('fcstLegend').querySelectorAll('[data-fcst-ds]').forEach(b => {
        b.classList.toggle('off', !!hide[b.dataset.fcstDs]);
      });
    }
    renderFcstStaff(focusNode.name, focusOffices);
  }
  function renderFcstStaff(scopeName, offices) {
    const box = $('fcstStaffBox');
    if (!box) return;
    bindStaffBox('fcstStaffBox', 'fcst');
    box.classList.toggle('hidden', !state.fcstStaffOpen);
    if (!state.fcstStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'fcst') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const y = state.end.getFullYear();
    const viewM = state.end.getMonth() + 1;
    const set = new Set(offices || []);
    const map = new Map();
    for (let mm = 1; mm <= 12; mm++) {
      skyfunMonthPerf(y, mm).forEach(r => {
        if (!fcstKeep(set, r)) return;
        const name = r.sl || '—';
        const office = r.so || '—';
        const key = office + '\t' + name;
        if (!map.has(key)) {
          const months = Array(12).fill(0);
          map.set(key, { office, name, rows: [], months });
        }
        const p = map.get(key);
        p.rows.push({ ...r, m: mm });
        p.months[mm - 1] += 1;
      });
    }
    const people = sortStaffPeople([...map.values()].map(p => {
      const row = { office: p.office, name: p.name, rows: p.rows, total: p.rows.length };
      p.months.forEach((n, i) => { row['m' + (i + 1)] = n; });
      return row;
    }), state.fcstStaffSort || 'total', state.fcstStaffDir || 'desc');
    staffPeople.fcst = people;
    const mTh = Array.from({ length: 12 }, (_, i) => {
      const mm = i + 1;
      const cur = mm === viewM ? ' cur' : '';
      return `<th data-sort="m${mm}" class="${staffSortMark('fcst', 'm' + mm)}${cur}">${mm}月</th>`;
    }).join('');
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 營業預估差異業務明細')}
      <p class="src-staff-k">共 ${fmt(people.reduce((s, p) => s + p.total, 0))} 件。點數字展開案件明細，當月以粗體呈現</p>
      <div class="src-staff-scroll"><table class="src-combo fcst-mth"><thead><tr>
        <th data-sort="office" class="${staffSortMark('fcst', 'office')}">業務營業處</th>
        <th data-sort="name" class="${staffSortMark('fcst', 'name')}">業務</th>
        ${mTh}
        <th data-sort="total" class="${staffSortMark('fcst', 'total')}">年度件數</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${Array.from({ length: 12 }, (_, i) => numTd(p['m' + (i + 1)], 'm' + (i + 1), i + 1 === viewM ? 'cur' : '')).join('')}
          ${numTd(p.total, 'total')}
        </tr>`).join('') || '<tr><td colspan="15">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('fcst')}`;
  }

  const TYPE_COLS = [
    { id: '新媒合', label: '新媒合(全)', match: ft => isNewMatchFt(ft) },
    { id: '再媒合', label: '再媒合(全)', match: ft => ft === '到期再媒合' || ft === '解約再媒合' },
    { id: '續約', label: '續約', match: ft => ft === '續約' },
    { id: '代管轉包租', label: '代轉包', match: ft => ft === '代管轉包租' },
    { id: '包租轉代管', label: '包轉代', match: ft => ft === '包租轉代管' }
  ];
  const TYPE_PIE = [
    { id: '新媒合', inner: '#3d7a6a', outer: '#c5d9a8', match: ft => ft === '新媒合' },
    { id: '寄居', inner: '#5a9a8a', outer: '#d4e8c8', match: ft => ft.includes('寄居') },
    { id: '電銷', inner: '#7eb89a', outer: '#e0e8c0', match: ft => ft.includes('電銷') },
    { id: '客服', inner: '#a8c9a0', outer: '#eef4d8', match: ft => ft.includes('客服') },
    { id: '跨區', inner: '#c5d9a8', outer: '#f4f8e8', match: ft => ft.includes('跨區') },
    { id: '多元', inner: '#6aab90', outer: '#d8edcc', match: ft => ft.includes('多元') },
    { id: '爬蟲', inner: '#8fc4a8', outer: '#e8f2d8', match: ft => ft.includes('爬蟲') }
  ];
  const TYPE_HEAT = [
    {
      group: '新媒合(全)', cls: 'g-type-new', leafCls: 'leaf-type-new',
      leaves: [
        { id: '新媒合', short: '新媒合' },
        { id: '新媒合-電銷-直', short: '電銷-直' },
        { id: '新媒合-電銷-間', short: '電銷-間' },
        { id: '新媒合-爬蟲', short: '爬蟲' },
        { id: '新媒合-客服-直', short: '客服-直' },
        { id: '新媒合-客服-間', short: '客服-間' },
        { id: '新媒合-寄居蟹轉銜案', short: '寄居轉銜' },
        { id: '新媒合-跨區派案-直', short: '跨區-直' },
        { id: '新媒合-跨區派案-間', short: '跨區-間' },
        { id: '新媒合-多元-直', short: '多元-直' },
        { id: '新媒合-多元-間', short: '多元-間' }
      ]
    },
    {
      group: '再媒合(全)', cls: 'g-type-re', leafCls: 'leaf-type-re',
      leaves: [
        { id: '到期再媒合', short: '到期再媒' },
        { id: '解約再媒合', short: '解約再媒' }
      ]
    }
  ];
  const TYPE_HEAT_LEAVES = TYPE_HEAT.flatMap(g => g.leaves);
  const CASE_COLS = [
    { id: 'sl', label: '業務' },
    { id: 'so', label: '營業處' },
    { id: 'ft', label: '案件類型' },
    { id: 'ct', label: '契約型式' },
    { id: 'st', label: '狀態' },
    { id: 'n', label: '媒合編號' },
    { id: 'city', label: '縣市' },
    { id: 'addr', label: '租賃地址' },
    { id: 'ls', label: '租約起日' },
    { id: 'le', label: '租約迄日' },
    { id: 'i', label: '身分別' },
    { id: 'src', label: '媒合來源' },
    { id: 'house', label: '房屋類型' },
    { id: 'p', label: '期數' },
    { id: 'nl', label: '是否帶租約' }
  ];
  const FAM_CASE_COLS = CASE_COLS.map(c => {
    if (c.id === 'nl') return { id: 'fam', label: '婚育家庭類別' };
    if (c.id === 'so') return { id: 'so', label: '業務營業處' };
    return c;
  });
  const RN_CASE_COLS = [
    { id: 'sl', label: '代管人員' },
    { id: 'so', label: '代管營業處' },
    { id: 'ft', label: '案件類型' },
    { id: 'ct', label: '契約型式' },
    { id: 'st', label: '狀態' },
    { id: 'n', label: '媒合編號' },
    { id: 'city', label: '縣市' },
    { id: 'addr', label: '租賃地址' },
    { id: 'ls', label: '租約起日' },
    { id: 'le', label: '租約迄日' },
    { id: 'rent', label: '租金' },
    { id: 'll', label: '房東姓名' },
    { id: 'tn', label: '房客姓名' },
    { id: 'repair', label: '修繕補助餘額' },
    { id: 'notary', label: '公證費餘額' }
  ];
  const TYPE_GROUP_COLOR = {
    新媒合: { inner: '#3d7a6a', outer: '#c5d9a8' },
    再媒合: { inner: '#5a9a8a', outer: '#d4e8c8' },
    續約: { inner: '#7eb89a', outer: '#e0e8c0' },
    代轉包: { inner: '#a8c9a0', outer: '#eef4d8' },
    包轉代: { inner: '#c5d9a8', outer: '#f4f8e8' }
  };
  const SRC_HEAT = ['591', '人脈', '通路', '仲介', '其他', '既有'];
  const SRC_GROUPS = [
    { id: '轉介紹', short: '轉介', inner: '#c4a035', outer: '#f3e4a8' },
    { id: '陌生開發', short: '陌生', inner: '#5a5a5a', outer: '#c8c8c8' }
  ];
  const SRC_LEAF_PAL = {
    轉介紹: [
      { inner: '#c4a035', outer: '#f3e4a8' },
      { inner: '#d4b84a', outer: '#f8efc8' },
      { inner: '#b89020', outer: '#ead98a' },
      { inner: '#e0c86a', outer: '#faf4dc' },
      { inner: '#a87c18', outer: '#f0d878' },
      { inner: '#c4a035', outer: '#fff6d8' }
    ],
    陌生開發: [
      { inner: '#3a3a3a', outer: '#d0d0d0' },
      { inner: '#5a5a5a', outer: '#c8c8c8' },
      { inner: '#7a7a7a', outer: '#e0e0e0' },
      { inner: '#4a4a4a', outer: '#b8b8b8' },
      { inner: '#8a8a8a', outer: '#ececec' },
      { inner: '#2e2e2e', outer: '#c0c0c0' }
    ]
  };
  const HOUSE_GROUPS = [
    { id: '獨套', short: '獨套', inner: '#3a3a3a', outer: '#c8c8c8', match: h => /獨立套房/.test(h) },
    { id: '整棟(戶)', short: '整棟(戶)', inner: '#2a5c32', outer: '#8fbf90', match: h => /整棟/.test(h) }
  ];
  const REV_GROUPS = [
    { id: '已生效', short: '已生效', inner: '#1e4a7a', outer: '#9bb8d4' },
    { id: '待產編', short: '待產編', inner: '#3d6a94', outer: '#c5d6e8' },
    { id: '複審', short: '複審', inner: '#5a8ab0', outer: '#d0e0ee' },
    { id: '預審', short: '預審', inner: '#7aa3c4', outer: '#e0ebf4' }
  ];
  const REV_LEAVES = REV_GROUPS.map(g => ({ id: g.id, group: g.id, leaf: g.id, inner: g.inner, outer: g.outer }));
  const HOUSE_BY_N = new Map();
  const HOUSE_BY_ADDR = new Map();
  const MATCH_BY_N = new Map();
  const MATCH_BY_ADDR = new Map();
  function matchIdRank(m) {
    const i = String((m && m.i) || '');
    if (/第一類|第二類|一般戶/.test(i)) return 2;
    if (i && i !== '未設定') return 1;
    return 0;
  }
  function betterMatchRow(a, b) {
    if (!a) return b;
    if (!b) return a;
    const ra = matchIdRank(a), rb = matchIdRank(b);
    if (rb !== ra) return rb > ra ? b : a;
    return String(b.n || '').length > String(a.n || '').length ? b : a;
  }
  (window.MATCH_ROWS || []).forEach(r => {
    const h = String(r.h || '');
    if (r.n) {
      HOUSE_BY_N.set(r.n, h);
      MATCH_BY_N.set(r.n, betterMatchRow(MATCH_BY_N.get(r.n), r));
    }
    if (r.a) {
      HOUSE_BY_ADDR.set(r.a, h);
      HOUSE_BY_ADDR.set(r.a + '|' + (r.ls || ''), h);
      const kAddr = r.a;
      const kLs = r.a + '|' + (r.ls || '');
      const kCt = r.a + '|' + (r.ls || '') + '|' + (r.c || '');
      MATCH_BY_ADDR.set(kAddr, betterMatchRow(MATCH_BY_ADDR.get(kAddr), r));
      MATCH_BY_ADDR.set(kLs, betterMatchRow(MATCH_BY_ADDR.get(kLs), r));
      MATCH_BY_ADDR.set(kCt, r);
    }
  });
  function houseOf(r) {
    return r.h
      || (MATCH_EXTRA_BY_ID.get(r.id) || {}).h
      || (r.n && (MATCH_EXTRA_BY_N.get(r.n) || {}).h)
      || HOUSE_BY_N.get(r.n)
      || HOUSE_BY_ADDR.get((r.addr || '') + '|' + (r.ls || ''))
      || HOUSE_BY_ADDR.get(r.addr)
      || '';
  }
  function houseGroupOf(r) {
    const h = String(houseOf(r)).replace(/（/g, '(').replace(/）/g, ')');
    return HOUSE_GROUPS.find(g => g.match(h)) || null;
  }
  function matchNoIsFull(n) {
    return /[A-Za-z]\dM\d{3}\d{4,}/.test(String(n || ''));
  }
  function matchRowOf(r) {
    if (!r) return null;
    const n = String(r.n || '');
    if (n && MATCH_BY_N.has(n)) return MATCH_BY_N.get(n);
    const extraByCid = r.cid != null ? MATCH_EXTRA_BY_ID.get(r.cid) : null;
    const c = (typeof rnContract === 'function' ? rnContract(r) : null) || extraByCid || {};
    const addr = r.addr || r.a || c.addr || c.a || '';
    const ls = r.ls || c.ls || '';
    const ct = r.ct || c.ct || '';
    if (addr && ls && ct && MATCH_BY_ADDR.has(addr + '|' + ls + '|' + ct)) return MATCH_BY_ADDR.get(addr + '|' + ls + '|' + ct);
    if (addr && ls && MATCH_BY_ADDR.has(addr + '|' + ls)) return MATCH_BY_ADDR.get(addr + '|' + ls);
    return extraByCid || (n && MATCH_EXTRA_BY_N.get(n)) || null;
  }
  function matchExtraOf(r) {
    if (r && r.cid != null) {
      const byCid = MATCH_EXTRA_BY_ID.get(r.cid);
      if (byCid) return byCid;
    }
    if (r && r.id != null) {
      const byId = MATCH_EXTRA_BY_ID.get(r.id);
      if (byId) return byId;
    }
    const addr = r.addr || '';
    const ls = r.ls || '';
    const ct = r.ct || '';
    const n = r.n || '';
    const byCt = MATCH_BY_ADDR.get(addr + '|' + ls + '|' + ct);
    if (byCt) return byCt;
    const byLs = MATCH_BY_ADDR.get(addr + '|' + ls);
    if (byLs) return byLs;
    if (matchNoIsFull(n)) {
      const extraN = MATCH_EXTRA_BY_N.get(n);
      if (extraN) return extraN;
      const byN = MATCH_BY_N.get(n);
      if (byN && (!byN.a || byN.a === addr)) return byN;
    }
    return null;
  }
  function identityOf(r) {
    const live = r && r.id != null ? (ID_CLASS[r.id] || ID_CLASS[String(r.id)] || '') : '';
    const raw = String((r && r.i) || live || (matchExtraOf(r) || {}).i || '');
    return raw === '未設定' ? '' : raw;
  }
  function isSuiteHouse(r) {
    return /套房/.test(String(houseOf(r)));
  }
  function isWeakId(r) {
    return /第一類|第二類/.test(identityOf(r));
  }
  function leaseCarryOf(r) {
    const m = matchExtraOf(r) || {};
    const live = r && r.id != null ? (NL_CLASS[r.id] || NL_CLASS[String(r.id)] || '') : '';
    const v = r.nl != null && r.nl !== ''
      ? r.nl
      : (r.newLease != null && r.newLease !== ''
        ? r.newLease
        : (r.hasExistingLease != null && r.hasExistingLease !== ''
          ? r.hasExistingLease
          : (live || m.nl)));
    return v == null ? '' : String(v);
  }
  function newLeaseFlag(r) {
    const v = leaseCarryOf(r);
    if (!v) return null;
    return /新件/.test(v);
  }
  function famRaw(r) {
    const m = matchExtraOf(r) || {};
    const v = r.fam != null && r.fam !== '' ? r.fam : (r.family != null && r.family !== '' ? r.family : (m.fam != null && m.fam !== '' ? m.fam : m.family));
    return String(v == null ? '' : v).trim();
  }
  function famKind(r) {
    const s = famRaw(r);
    if (!s || s === '0' || s === 'null') return '';
    if (s === '4' || /非婚育/.test(s) || /非新婚無育兒/.test(s)) return 'none';
    if (s === '1' || s === '3' || /有育兒/.test(s) || (/育兒/.test(s) && !/新婚無育兒/.test(s))) return 'kid';
    if (s === '2' || /新婚無育兒/.test(s) || /新婚/.test(s)) return 'wed';
    return '';
  }
  function isWedFam(r) { return famKind(r) === 'wed'; }
  function isKidFam(r) { return famKind(r) === 'kid'; }
  function isMixFam(r) { const k = famKind(r); return k === 'wed' || k === 'kid'; }
  function isNoneFam(r) { return famKind(r) === 'none'; }
  function famLabel(r) {
    const k = famKind(r);
    if (k === 'wed') return '新婚家庭';
    if (k === 'kid') return '育兒家庭';
    if (k === 'none') return '非婚育家庭';
    return famRaw(r) || '';
  }
  function familyFlag(r) {
    const k = famKind(r);
    if (!k) return null;
    return k !== 'none';
  }
  function famStBucket(r) {
    const st = String(r.st || '');
    if (/解約/.test(st)) return 'early';
    if (/已到期/.test(st)) return 'due';
    if (/已生效/.test(st)) return 'live';
    if (/複審/.test(st)) return 'rev';
    if (/預審/.test(st)) return 'pre';
    return '';
  }
  function isLeaseMgmt(r) {
    const ct = String(r.ct || '');
    if (ct.includes('轉租')) return false;
    return ct.includes('包租') || ct.includes('代管');
  }
  function reviewOf(r) {
    const st = String(r.st || '');
    let id = null;
    if (st.includes('已生效')) id = '已生效';
    else if (st.includes('產編')) id = '待產編';
    else if (st.includes('複審')) id = '複審';
    else if (st.includes('預審')) id = '預審';
    if (!id) return null;
    const g = REV_GROUPS.find(x => x.id === id);
    return { id, group: id, leaf: id, inner: g.inner, outer: g.outer };
  }
  function revRows(offices, start, end, opts = {}) {
    const key = 'rev:' + (opts.ignoreType ? 'i' : '') + (opts.onlyNew ? 'N' : '') + (opts.onlyWeak ? 'W' : '') + (opts.onlyFresh ? 'F' : '') + (opts.onlyLease ? 'L' : '');
    const pool = cachedPool(key, () => uniqueById(ROWS.filter(r => {
      if (!passFilters(r, { ignoreType: !!opts.ignoreType || !!opts.onlyNew })) return false;
      if (opts.onlyWeak) {
        if (!isPolicyCt(r) || !isWeakId(r)) return false;
      } else if (opts.onlyFresh) {
        if (!isNewCasePerf(r) || !isFreshNew(r)) return false;
      } else if (opts.onlyLease) {
        if (!isLeaseMgmt(r) || !isLeaseCt(r)) return false;
      } else {
        if (!isNewMatchCt(r)) return false;
      }
      if (opts.onlyNew && !isNewMatchFt(r.ft)) return false;
      return !!reviewOf(r);
    })));
    return sliceByRange(pool, start, end, offices);
  }
  const SRC_LEAVES = SRC_GROUPS.flatMap(g => SRC_HEAT.map((leaf, i) => ({
    id: `${g.id}-${leaf}`, group: g.id, leaf, ...(SRC_LEAF_PAL[g.id][i])
  })));
  function typeRange() {
    if (state.typeGrain === 'year') {
      const y = state.end.getFullYear();
      return { start: new Date(y, 0, 1), end: new Date(y, 11, 31) };
    }
    return { start: state.start, end: state.end };
  }
  function typeRows(offices, start, end, opts = {}) {
    const key = 'type:' + (opts.ignoreType ? 'i' : '') + (opts.onlyLease ? 'L' : '') + (opts.onlyWeak ? 'W' : '') + (opts.onlyFresh ? 'F' : '');
    const pool = cachedPool(key, () => uniqueById(ROWS.filter(r => {
      if (!passFilters(r, opts)) return false;
      if (opts.onlyLease && !isLeaseCt(r)) return false;
      if (opts.onlyWeak) return isWeakId(r) && isPolicyPerf(r);
      if (opts.onlyFresh) return isFreshNew(r) && isNewCasePerf(r);
      return isCasePerf(r);
    })));
    return sliceByRange(pool, start, end, offices);
  }
  function typeBarLeaves(filter) {
    if (filter === '總件數') return CASE_LEAVES;
    if (filter === '新媒合') return NEW_CHILDREN;
    if (filter === '再媒合') return ['到期再媒合', '解約再媒合'];
    return [filter];
  }
  function typePal(id) {
    if (id === '新媒合' || id === '新媒合(全)') return TYPE_GROUP_COLOR.新媒合;
    if (id === '再媒合' || id === '再媒合(全)') return TYPE_GROUP_COLOR.再媒合;
    return TYPE_GROUP_COLOR[id] || TYPE_GROUP_COLOR.新媒合;
  }
  function typePieLayers(focusRows, filter) {
    if (filter === '新媒合') {
      const rows = focusRows.filter(r => NEW_CHILDREN.includes(r.ft));
      const inner = TYPE_PIE.map(g => ({
        id: g.id, n: rows.filter(r => g.match(r.ft)).length, inner: g.inner, outer: g.outer
      })).filter(x => x.n);
      const outer = inner.flatMap(g => {
        const pie = TYPE_PIE.find(p => p.id === g.id);
        return TYPE_HEAT[0].leaves.filter(l => pie && pie.match(l.id)).map(l => ({
          id: l.short, n: rows.filter(r => r.ft === l.id).length, inner: g.inner, outer: g.outer
        }));
      }).filter(x => x.n);
      return { inner, outer, total: rows.length };
    }
    if (filter === '再媒合') {
      const rows = focusRows.filter(r => r.ft === '到期再媒合' || r.ft === '解約再媒合');
      const c = typePal('再媒合');
      const outer = TYPE_HEAT[1].leaves.map(l => ({
        id: l.short, n: rows.filter(r => r.ft === l.id).length, inner: c.inner, outer: c.outer
      })).filter(x => x.n);
      const inner = [{ id: '再媒合', n: rows.length, inner: c.inner, outer: c.outer }].filter(x => x.n);
      return { inner, outer, total: rows.length };
    }
    if (filter === '總件數') {
      const inner = TYPE_COLS.map(g => {
        const c = typePal(g.id);
        return { id: g.label, n: focusRows.filter(r => g.match(r.ft)).length, inner: c.inner, outer: c.outer };
      }).filter(x => x.n);
      const extras = [
        { short: '續約', ft: '續約', pal: '續約' },
        { short: '代轉包', ft: '代管轉包租', pal: '代轉包' },
        { short: '包轉代', ft: '包租轉代管', pal: '包轉代' }
      ];
      const outer = [
        ...TYPE_HEAT.flatMap(g => g.leaves.map(l => {
          const pie = TYPE_PIE.find(p => p.match(l.id));
          const c = pie || typePal(g.group.includes('再') ? '再媒合' : '新媒合');
          return { id: l.short, n: focusRows.filter(r => r.ft === l.id).length, inner: c.inner, outer: c.outer };
        })),
        ...extras.map(x => {
          const c = typePal(x.pal);
          return { id: x.short, n: focusRows.filter(r => r.ft === x.ft).length, inner: c.inner, outer: c.outer };
        })
      ].filter(x => x.n);
      return { inner, outer, total: focusRows.length };
    }
    const col = TYPE_COLS.find(c => c.id === filter);
    const c = typePal(col ? col.id : '新媒合');
    const n = focusRows.filter(r => (col || { match: ft => ft === filter }).match(r.ft)).length;
    const slice = { id: col ? col.label : filter, n, inner: c.inner, outer: c.outer };
    return { inner: n ? [slice] : [], outer: n ? [slice] : [], total: n };
  }

  function typeJudgeLines(node, scopeLabel) {
    const c = node.c || {};
    const total = c.total || 0;
    const newN = c['新媒合'] || 0;
    const reN = c['再媒合'] || 0;
    const renew = c['續約'] || 0;
    const toLease = c['代管轉包租'] || 0;
    const toMgmt = c['包租轉代管'] || 0;
    const lines = [];
    if (!total) return [`${scopeLabel}在此期間無符合件數。`];
    const main = newN + renew;
    lines.push(`新媒合與續約合計 ${fmt(main)} 件，占全部 ${revPct(main, total)}%，是主要案件來源。`);
    const again = reN + renew;
    lines.push(`再媒合及續約合計 ${fmt(again)} 件（${revPct(again, total)}%）；建議分列追蹤原有案件的再次媒合與續約作業。`);
    const gap = Math.abs(toLease - toMgmt);
    lines.push(`代管轉包租 ${fmt(toLease)} 件、包租轉代管 ${fmt(toMgmt)} 件，兩類案件量相差 ${fmt(gap)} 件；不直接視為有效戶數淨增加。`);
    return lines;
  }
  function typeClusterLines(node, scopeLabel) {
    const c = node.c || {};
    const peers = revPeers(node);
    const kids = (node.kids || []).filter(k => k.c && k.c.total);
    const pool = peers.length ? peers : kids;
    const lines = [];
    const pick = (key) => [...pool].sort((a, b) => (b.c[key] || 0) - (a.c[key] || 0) || a.name.localeCompare(b.name, 'zh-Hant'))[0];
    const maxNew = pick('新媒合');
    if (maxNew && maxNew.c['新媒合'] && c['新媒合']) {
      lines.push(`${maxNew.name}新媒合 ${fmt(maxNew.c['新媒合'])}件，占${scopeLabel}新媒合 ${revPct(maxNew.c['新媒合'], c['新媒合'])}%。`);
    }
    const topKid = [...kids].sort((a, b) => (b.c.total || 0) - (a.c.total || 0))[0];
    if (topKid && c.total) {
      lines.push(`${topKid.name} ${fmt(topKid.c.total)}件，占${scopeLabel} ${revPct(topKid.c.total, c.total)}%；續約 ${fmt(topKid.c['續約'] || 0)}件。`);
    }
    const maxRe = pick('再媒合');
    if (maxRe && maxRe.c['再媒合'] && c['再媒合']) {
      lines.push(`${maxRe.name}再媒合 ${fmt(maxRe.c['再媒合'])}件，占${scopeLabel}再媒合 ${revPct(maxRe.c['再媒合'], c['再媒合'])}%，宜與續約分列追蹤。`);
    }
    if (!lines.length) lines.push('案件類型分散，依各單位表列逐筆檢視即可。');
    return lines;
  }
  function typeShareBars(items, den, colors, opts = {}) {
    const maxBar = Math.max(...items.map(x => x.n), 1);
    const row = (x, i) => x
      ? `<span class="lab">${esc(x.lab)}</span>
      <span class="track"><i style="width:${(x.n / maxBar) * 100}%;background:${x.color || colors[Math.min(i, colors.length - 1)]}"></i></span>
      <span class="n">${fmt(x.n)}件 / ${revPct(x.n, den)}%</span>`
      : '<span></span><span></span><span></span>';
    let body;
    if (opts.twoCol && items.length > 6) {
      const mid = Math.ceil(items.length / 2);
      const left = items.slice(0, mid);
      const right = items.slice(mid);
      body = `<div class="rev-dist type-new-dist">${left.map((x, i) => row(x, i) + row(right[i], i + mid)).join('')}</div>`;
    } else {
      body = `<div class="rev-dist">${items.map((x, i) => row(x, i)).join('')}</div>`;
    }
    const note = opts.note ? `<p class="note">${esc(opts.note)}</p>` : '';
    return body + note;
  }
  function renderTypeAnalysis() {
    const { start, end } = typeRange();
    const open = new Set(state.typeOpen || []);
    if (charts.chartTypePie) {
      charts.chartTypePie.destroy();
      delete charts.chartTypePie;
    }
    $('typePeriod').textContent = `統計期間：${slash(start)}～${slash(end)}　案件類型：全部案件類型`;
    const countsOf = (rows) => {
      const out = {};
      TYPE_COLS.forEach(c => { out[c.id] = rows.filter(r => c.match(r.ft)).length; });
      out.total = rows.length;
      return out;
    };
    const ownerOf = (id, name) => {
      if (id === '__SEL__') return '—';
      return LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const rows = typeRows(unitOfficeSet(node.id), start, end, { ignoreType: true });
      return { ...node, kids, rows, c: countsOf(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.total) || decorate(scopedUnitTree());
    const typeKey = state.typeTblSort || '';
    if (typeKey) {
      sortUnitTree(root, n => {
        if (typeKey === 'name') return n.name;
        if (typeKey === 'owner') return ownerOf(n.id, n.name);
        if (typeKey === 'total') return n.c.total;
        return n.c[typeKey];
      }, state.typeTblDir || 'desc');
    }
    if (!findUnitNode(root, state.typeFocus || '')) state.typeFocus = root.id;
    const focus = state.typeFocus || root.id;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const pad = 6 + depth * 14;
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-type-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      html.push(`<tr class="${on}" data-type-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(node.c.total)}</td>
        ${TYPE_COLS.map(c => `<td>${fmt(node.c[c.id])}</td>`).join('')}
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $('typeTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('type', 'name', '單位／擔當者')}${tblTh('type', 'total', '總件數')}${TYPE_COLS.map(c => tblTh('type', c.id, c.label)).join('')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;

    const findNode = (node, id) => node.id === id ? node : (node.kids || []).reduce((hit, k) => hit || findNode(k, id), null);
    const focusNode = findNode(root, focus) || root;
    const focusRows = focusNode.rows || [];
    const c = focusNode.c;
    const scopeName = focusNode.name || ddLabel('office');
    const newN = c['新媒合'] || 0;
    const reN = c['再媒合'] || 0;
    const renew = c['續約'] || 0;
    $('typeKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">總案件數</div>
        <div class="v">${fmt(c.total)}<span class="unit"> 件</span></div>
        <div class="s">畫面統計母體</div>
      </div>
      <div class="card kpi">
        <div class="k">新媒合</div>
        <div class="v">${fmt(newN)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(newN, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">續約</div>
        <div class="v">${fmt(renew)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(renew, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">再媒合</div>
        <div class="v">${fmt(reN)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(reN, c.total)}%</div>
      </div>`;
    const dist = [
      { id: '新媒合', n: newN, color: '#1e4a7a' },
      { id: '續約', n: renew, color: '#6d9fc8' },
      { id: '再媒合', n: reN, color: '#93c5fd' },
      { id: '代管轉包租', n: c['代管轉包租'] || 0, color: '#d97706' },
      { id: '包租轉代管', n: c['包租轉代管'] || 0, color: '#94a3b8' }
    ];
    $('typeDist').innerHTML = typeShareBars(dist.map(x => ({ lab: x.id, n: x.n, color: x.color })), c.total, ['#1e4a7a']);
    const newLeaves = TYPE_HEAT[0].leaves.map(l => ({
      lab: l.short,
      n: focusRows.filter(r => r.ft === l.id).length,
      color: /寄居/.test(l.id) ? '#9e1a32' : undefined
    }));
    const reLeaves = TYPE_HEAT[1].leaves.map(l => ({
      lab: l.short === '到期再媒' ? '到期再媒合' : (l.short === '解約再媒' ? '解約再媒合' : l.short),
      n: focusRows.filter(r => r.ft === l.id).length
    }));
    const newBlues = ['#1e4a7a', '#245c8c', '#2f6aa3', '#3d7a6a', '#4a86b8', '#5a9a8a', '#6d9fc8', '#7eb89a', '#93c5fd', '#a8c9a0', '#b6d4ee'];
    const reBlues = ['#1e4a7a', '#93c5fd'];
    $('typeNewDist').innerHTML = typeShareBars(newLeaves, newN, newBlues, {
      twoCol: true,
      note: `分母為新媒合(全) ${fmt(newN)} 件；占比相對新媒合(全)。`
    });
    $('typeReDist').innerHTML = typeShareBars(reLeaves, reN, reBlues, {
      note: `分母為再媒合(全) ${fmt(reN)} 件；占比相對再媒合(全)。`
    });
    const judge = typeJudgeLines(focusNode, scopeName);
    $('typeJudge').innerHTML = `<h4>管理判讀</h4>${judge.map(t => `<p>${esc(t)}</p>`).join('')}`;
    const cluster = typeClusterLines(focusNode, scopeName);
    $('typeFocusNote').innerHTML = `<h4>單位觀察：依篩選範圍看結構</h4>${cluster.map(t => `<p>${esc(t)}</p>`).join('')}`;
    const unitName = focusNode.name || '全公司';
    const tBtn = $('typeStaffBtn');
    if (tBtn) tBtn.classList.toggle('on', !!state.typeStaffOpen);
    renderTypeStaff(focusRows, unitName);
  }

  /* T-267：公司系統媒合來源代碼 → 中文標籤（取自公司系統表單下拉選單）；null、空、04、未知代碼＝未填來源 */
  const SRC_CODE_LABEL = {
    '00-591': '陌生開發-591',
    '00-Path': '陌生開發-通路',
    '00-People': '陌生開發-人脈推廣',
    '00-99': '陌生開發-其他',
    '00-Introduce': '轉介紹-人脈推廣',
    '00-Introduce2': '轉介紹-既有房東客',
    'Introduce-other': '轉介紹-其他',
    'Introduce-broker': '轉介紹-仲介'
  };
  const SRC_UNFILLED = { id: '未填來源', group: '未填來源', leaf: '未填來源' };
  /* 來源原始值：合約列有 src 欄位（公司系統清單）就以它為準；舊快取沒有 src 才退回 ms／source／補充資料 */
  function caseSourceRaw(r) {
    if (!r) return '';
    if (Object.prototype.hasOwnProperty.call(r, 'src')) return String(r.src == null ? '' : r.src).trim();
    const pick = v => (v == null ? '' : String(v).trim());
    return pick(r.ms) || pick(r.source) || pick((matchExtraOf(r) || {}).src);
  }
  /* 代碼轉中文標籤；其他值（已是中文、04 等未知代碼）原樣回傳，交給 caseSource 判斷（未知代碼對不到組別＝未填來源） */
  function srcLabelOf(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s || s === 'null' || s === 'undefined') return '';
    return Object.prototype.hasOwnProperty.call(SRC_CODE_LABEL, s) ? SRC_CODE_LABEL[s] : s;
  }
  function caseSource(r) {
    const raw = srcLabelOf(caseSourceRaw(r)).replace('人脈推廣', '人脈').replace('既有房東客', '既有');
    if (raw) {
      const hit = SRC_LEAVES.find(x => raw === x.id || raw === x.leaf || (raw.includes(x.leaf) && raw.includes(x.group.slice(0, 2))));
      if (hit) return hit;
      const group = raw.includes('陌生') ? '陌生開發' : (raw.includes('轉介') ? '轉介紹' : '');
      if (group) {
        const leaf = SRC_LEAVES.find(x => x.group === group && raw.includes(x.leaf));
        return leaf || SRC_LEAVES.find(x => x.group === group && x.leaf === '其他');
      }
    }
    /* T-267：查不到或未填來源一律歸「未填來源」，不再用 id 雜湊隨機分配 */
    return SRC_UNFILLED;
  }
  function srcRange() {
    if (state.srcGrain === 'year') {
      const y = state.end.getFullYear();
      return { start: new Date(y, 0, 1), end: new Date(y, 11, 31) };
    }
    return { start: state.start, end: state.end };
  }
  function srcBarLeaves(filter) {
    if (filter === '全部' || filter === '轉介紹' || filter === '陌生開發') {
      return SRC_LEAVES.filter(x => filter === '全部' || x.group === filter);
    }
    return SRC_LEAVES.filter(x => x.id === filter);
  }

  function srcLeafN(rows, group, leaf) {
    return rows.filter(r => {
      const s = caseSource(r);
      return s && s.group === group && s.leaf === leaf;
    }).length;
  }
  function srcJudgeLines(node, rows) {
    const c = node.c;
    const lines = [];
    if (!c.total) return ['此範圍目前無來源件數。'];
    const gap = Math.abs(c.refRate - c.coldRate);
    if (gap < 0.08) lines.push('轉介紹與陌生開發比重接近。');
    else if (c.ref > c.cold) lines.push(`轉介紹比重較高，較陌生開發多 ${fmt(c.ref - c.cold)} 件。`);
    else lines.push(`陌生開發比重較高，較轉介紹多 ${fmt(c.cold - c.ref)} 件。`);
    if (c.unfilled) lines.push(`未填來源 ${fmt(c.unfilled)} 件，占全部 ${revPct(c.unfilled, c.total)}%，未列入轉介紹或陌生開發。`);
    SRC_HEAT.map(leaf => ({
      leaf, n: srcLeafN(rows, '轉介紹', leaf) + srcLeafN(rows, '陌生開發', leaf)
    })).filter(x => x.n).sort((a, b) => b.n - a.n).slice(0, 2).forEach(x => {
      lines.push(`${x.leaf}合計 ${fmt(x.n)} 件，占全部 ${revPct(x.n, c.total)}%。`);
    });
    const peers = revPeers(node).filter(p => p.c && p.c.total >= 8);
    if (peers.length >= 2) {
      const hi = [...peers].sort((a, b) => b.c.refRate - a.c.refRate)[0];
      const lo = [...peers].sort((a, b) => a.c.refRate - b.c.refRate)[0];
      if (hi) lines.push(`${hi.name}轉介紹占比 ${revPct(hi.c.ref, hi.c.total)}%，四區最高。`);
      if (lo && lo !== hi) lines.push(`${lo.name}轉介紹占比 ${revPct(lo.c.ref, lo.c.total)}%，四區最低。`);
    }
    return lines;
  }
  function srcComboLines(node, scopeLabel) {
    const c = node.c;
    const peers = revPeers(node).filter(p => p.c && p.c.total);
    const lines = [];
    const top = [...peers].sort((a, b) => b.c.total - a.c.total)[0];
    if (top) lines.push(`${top.name}：${fmt(top.c.total)} 件，為區域件數最多。`);
    if (top && c.ref) lines.push(`轉介紹 ${fmt(top.c.ref)} 件，占${scopeLabel}轉介紹 ${revPct(top.c.ref, c.ref)}%。`);
    if (top && c.cold) lines.push(`陌生開發 ${fmt(top.c.cold)} 件，占${scopeLabel}陌生開發 ${revPct(top.c.cold, c.cold)}%。`);
    if (!lines.length) lines.push('來源結構分散，依各單位表列檢視即可。');
    return lines;
  }
  function srcTrackLines(node) {
    const peers = revPeers(node).filter(p => p.c && p.c.total >= 8);
    if (peers.length < 2) return ['依各單位來源細項核對填報完整性即可。'];
    const hi = [...peers].sort((a, b) => b.c.refRate - a.c.refRate)[0];
    const lo = [...peers].sort((a, b) => a.c.refRate - b.c.refRate)[0];
    const lines = [];
    if (hi) lines.push(`${hi.name}：檢視可複製的房東客與人脈轉介做法。`);
    if (lo && lo !== hi) lines.push(`${lo.name}：核對來源填報，再檢視轉介案件拓展。`);
    return lines;
  }
  function renderSourceAnalysis() {
    const { start, end } = srcRange();
    const open = new Set(state.srcOpen || []);
    if (charts.chartSrcPie) {
      charts.chartSrcPie.destroy();
      delete charts.chartSrcPie;
    }
    $('srcPeriod').textContent = `統計期間：${slash(start)}～${slash(end)}　${typeFilterNote()}`;
    const ownerOf = (id, name) => displayOwner(id, name) || '—';
    const countsOf = (rows) => {
      const tagged = rows.map(r => caseSource(r));
      const ref = tagged.filter(s => s && s.group === '轉介紹').length;
      const cold = tagged.filter(s => s && s.group === '陌生開發').length;
      const total = rows.length;
      /* T-267：未填來源另計，轉介紹＋陌生開發＋未填來源＝總件數 */
      const unfilled = total - ref - cold;
      return { ref, cold, unfilled, total, refRate: total ? ref / total : 0, coldRate: total ? cold / total : 0 };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const rows = typeRows(unitOfficeSet(node.id), start, end);
      return { ...node, kids, rows, c: countsOf(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.total) || decorate(scopedUnitTree());
    const srcKey = state.srcTblSort || '';
    if (srcKey) sortUnitTree(root, n => {
      if (srcKey === 'name') return n.name;
      if (srcKey === 'owner') return ownerOf(n.id, n.name);
      if (srcKey === 'ref') return n.c.ref;
      if (srcKey === 'cold') return n.c.cold;
      if (srcKey === 'unfilled') return n.c.unfilled;
      if (srcKey === 'refRate') return n.c.refRate;
      if (srcKey === 'coldRate') return n.c.coldRate;
      return n.c.total;
    }, state.srcTblDir || 'desc');
    if (!findUnitNode(root, state.srcFocus || '')) state.srcFocus = root.id;
    const focus = state.srcFocus || root.id;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-src-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      html.push(`<tr class="${on}" data-src-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(node.c.total)}</td>
        <td>${fmt(node.c.ref)}</td>
        <td>${fmt(node.c.cold)}</td>
        <td>${fmt(node.c.unfilled)}</td>
        <td>${Math.round(node.c.refRate * 100)}%</td>
        <td>${Math.round(node.c.coldRate * 100)}%</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $('srcTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('src', 'name', '單位／擔當者')}${tblTh('src', 'total', '總件數')}${tblTh('src', 'ref', '轉介紹')}${tblTh('src', 'cold', '陌生開發')}${tblTh('src', 'unfilled', '未填來源')}${tblTh('src', 'refRate', '轉介%')}${tblTh('src', 'coldRate', '陌開%')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;

    const findNode = (node, id) => node.id === id ? node : (node.kids || []).reduce((hit, k) => hit || findNode(k, id), null);
    const focusNode = findNode(root, focus) || root;
    const focusRows = focusNode.rows || [];
    const c = focusNode.c;
    const scopeName = focusNode.name || ddLabel('office');
    const onlyNew = (state.types || []).length === NEW_CHILDREN.length && NEW_CHILDREN.every(t => state.types.includes(t));
    const diff = Math.abs(c.ref - c.cold);
    const more = c.cold > c.ref ? '陌生開發較多' : (c.ref > c.cold ? '轉介紹較多' : '兩類件數相同');
    $('srcKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${onlyNew ? '新媒合總數' : '案件總數'}</div>
        <div class="v">${fmt(c.total)}<span class="unit"> 件</span></div>
        <div class="s">附件統計</div>
      </div>
      <div class="card kpi">
        <div class="k">轉介紹</div>
        <div class="v">${fmt(c.ref)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(c.ref, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">陌生開發</div>
        <div class="v">${fmt(c.cold)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(c.cold, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">未填來源</div>
        <div class="v">${fmt(c.unfilled)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(c.unfilled, c.total)}%（公司系統未填或代碼不明）</div>
      </div>
      <div class="card kpi">
        <div class="k">兩類件數差</div>
        <div class="v">${fmt(diff)}<span class="unit"> 件</span></div>
        <div class="s">${more}</div>
      </div>`;
    const maxPair = Math.max(1, ...SRC_HEAT.map(l => Math.max(srcLeafN(focusRows, '轉介紹', l), srcLeafN(focusRows, '陌生開發', l))));
    $('srcPair').innerHTML = `<div class="src-pair">
      <span class="h">來源細項</span><span class="h">轉介紹</span><span class="h"></span><span class="h">陌生開發</span><span class="h"></span>
      ${SRC_HEAT.map(l => {
        const a = srcLeafN(focusRows, '轉介紹', l);
        const b = srcLeafN(focusRows, '陌生開發', l);
        return `<span class="lab">${esc(l)}</span>
          <span class="track"><i style="width:${(a / maxPair) * 100}%;background:#1e4a7a"></i></span>
          <span class="n">${fmt(a)}</span>
          <span class="track"><i style="width:${(b / maxPair) * 100}%;background:#93c5fd"></i></span>
          <span class="n">${fmt(b)}</span>`;
      }).join('')}
    </div>`;
    const judge = srcJudgeLines(focusNode, focusRows);
    $('srcJudge').innerHTML = `<h4>附件可觀察的來源結構</h4>${judge.map(t => `<p>${esc(t)}</p>`).join('')}`;
    const track = srcTrackLines(focusNode);
    $('srcTrack').innerHTML = `<h4>建議追蹤事項</h4>${track.map(t => `<p>${esc(t)}</p>`).join('')}`;
    const combo = srcComboLines(focusNode, scopeName);
    $('srcFocusNote').innerHTML = `<h4>案件量與來源組合</h4>${combo.map(t => `<p>${esc(t)}</p>`).join('')}`;
    const btn = $('srcStaffBtn');
    if (btn) btn.classList.toggle('on', !!state.srcStaffOpen);
    renderSrcStaff(focusRows, focusNode.name || '全公司');
  }

  function houseRange() {
    if (state.houseGrain === 'year') {
      const y = state.end.getFullYear();
      return { start: new Date(y, 0, 1), end: new Date(y, 11, 31) };
    }
    return { start: state.start, end: state.end };
  }
  function houseJudgeLines(node) {
    const c = node.c;
    if (!c.total) return ['此範圍目前無案件。'];
    return [
      `先核對分類涵蓋範圍：${fmt(c.total)} 件中有 ${fmt(c.other)} 件未在「獨套、整棟（戶）」欄位呈現。`,
      `尚無法判斷這 ${fmt(c.other)} 件屬其他類型、欄位未填或統計對應問題，應保留差額供追查。`
    ];
  }
  function houseCheckLines(node) {
    const peers = revPeers(node).filter(p => p.c && p.c.total);
    if (!peers.length) return ['依各單位表列核對未分類件數即可。'];
    const mostOther = [...peers].sort((a, b) => b.c.other - a.c.other)[0];
    const lowCover = [...peers].filter(p => p.c.total >= 8).sort((a, b) => a.c.cover - b.c.cover)[0];
    const lines = [];
    if (mostOther) lines.push(`${mostOther.name}：差額 ${fmt(mostOther.c.other)} 件。`);
    if (lowCover) lines.push(`分類涵蓋率 ${revPct(lowCover.c.shown, lowCover.c.total)}%，四個區域中最低。`);
    const second = [...peers].sort((a, b) => b.c.other - a.c.other)[1];
    if (second && second.c.other) lines.push(`${second.name}：差額 ${fmt(second.c.other)} 件，涵蓋率 ${revPct(second.c.shown, second.c.total)}%。`);
    return lines;
  }
  function houseShownLines(node, scopeLabel) {
    const c = node.c;
    const peers = revPeers(node).filter(p => p.c && p.c.shown);
    const topWhole = [...peers].sort((a, b) => b.c.whole - a.c.whole)[0];
    const lines = [];
    if (topWhole) {
      lines.push(`${topWhole.name}整棟（戶）${fmt(topWhole.c.whole)} 件，為四區最多。`);
      if (c.whole) lines.push(`占${scopeLabel}已呈現整棟（戶）${fmt(c.whole)} 件的 ${revPct(topWhole.c.whole, c.whole)}%。`);
    }
    const depts = (node.kids || []).filter(k => k.c && k.c.shown);
    const topDept = [...depts].sort((a, b) => b.c.cover - a.c.cover || b.c.shown - a.c.shown)[0];
    if (topDept) lines.push(`${topDept.name}已呈現 ${fmt(topDept.c.shown)} 件，分類涵蓋率 ${revPct(topDept.c.shown, topDept.c.total)}%。`);
    if (!lines.length) lines.push('已呈現類型分散，依表列逐單位核對即可。');
    return lines;
  }
  function renderHouseAnalysis() {
    const { start, end } = houseRange();
    const open = new Set(state.houseOpen || []);
    if (charts.chartHousePie) {
      charts.chartHousePie.destroy();
      delete charts.chartHousePie;
    }
    $('housePeriod').textContent = `統計期間：${slash(start)}～${slash(end)}　${typeFilterNote()}`;
    const ownerOf = (id, name) => displayOwner(id, name) || '—';
    const countsOf = (rows) => {
      const solo = rows.filter(r => (houseGroupOf(r) || {}).id === '獨套').length;
      const whole = rows.filter(r => (houseGroupOf(r) || {}).id === '整棟(戶)').length;
      const total = rows.length;
      const shown = solo + whole;
      const other = Math.max(0, total - shown);
      return {
        solo, whole, other, shown, total,
        soloRate: total ? solo / total : 0,
        wholeRate: total ? whole / total : 0,
        cover: total ? shown / total : 0
      };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const rows = typeRows(unitOfficeSet(node.id), start, end);
      return { ...node, kids, rows, c: countsOf(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.total) || decorate(scopedUnitTree());
    const houseKey = state.houseTblSort || '';
    if (houseKey) sortUnitTree(root, n => {
      if (houseKey === 'name') return n.name;
      if (houseKey === 'owner') return ownerOf(n.id, n.name);
      if (houseKey === 'solo') return n.c.solo;
      if (houseKey === 'whole') return n.c.whole;
      if (houseKey === 'other') return n.c.other;
      if (houseKey === 'cover') return n.c.cover;
      return n.c.total;
    }, state.houseTblDir || 'desc');
    if (!findUnitNode(root, state.houseFocus || '')) state.houseFocus = root.id;
    const focus = state.houseFocus || root.id;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-house-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      html.push(`<tr class="${on}" data-house-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(node.c.total)}</td>
        <td>${fmt(node.c.whole)}</td>
        <td>${fmt(node.c.solo)}</td>
        <td>${fmt(node.c.other)}</td>
        <td>${revPct(node.c.shown, node.c.total)}%</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $('houseTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('house', 'name', '單位／擔當者')}${tblTh('house', 'total', '總件數')}${tblTh('house', 'whole', '整棟(戶)')}${tblTh('house', 'solo', '獨套')}${tblTh('house', 'other', '未於兩類呈現')}${tblTh('house', 'cover', '分類涵蓋率')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;

    const findNode = (node, id) => node.id === id ? node : (node.kids || []).reduce((hit, k) => hit || findNode(k, id), null);
    const focusNode = findNode(root, focus) || root;
    const c = focusNode.c;
    const scopeName = focusNode.name || ddLabel('office');
    const onlyNew = (state.types || []).length === NEW_CHILDREN.length && NEW_CHILDREN.every(t => state.types.includes(t));
    $('houseKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${onlyNew ? '新媒合總數' : '案件總數'}</div>
        <div class="v">${fmt(c.total)}<span class="unit"> 件</span></div>
        <div class="s">附件統計母體</div>
      </div>
      <div class="card kpi">
        <div class="k">整棟（戶）</div>
        <div class="v">${fmt(c.whole)}<span class="unit"> 件</span></div>
        <div class="s">占總件數 ${revPct(c.whole, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">獨套</div>
        <div class="v">${fmt(c.solo)}<span class="unit"> 件</span></div>
        <div class="s">占總件數 ${revPct(c.solo, c.total)}%</div>
      </div>
      <div class="card kpi amber">
        <div class="k">未於兩類呈現</div>
        <div class="v">${fmt(c.other)}<span class="unit"> 件</span></div>
        <div class="s">占總件數 ${revPct(c.other, c.total)}%</div>
      </div>`;
    const distTitle = $('houseDistTitle');
    if (distTitle) distTitle.textContent = `全部案件結構（分母 ${fmt(c.total)} 件）`;
    $('houseDist').innerHTML = typeShareBars([
      { lab: '整棟（戶）', n: c.whole, color: '#1e4a7a' },
      { lab: '獨套', n: c.solo, color: '#6d9fc8' },
      { lab: '未於兩類呈現', n: c.other, color: '#c4a035' }
    ], c.total, ['#1e4a7a']);
    const shownN = c.shown || 1;
    $('houseMix').innerHTML = `<h4>已呈現類型的內部占比（分母 ${fmt(c.shown)} 件）</h4>
      <p>整棟（戶）${fmt(c.whole)} 件，占 ${revPct(c.whole, shownN)}%。</p>
      <p>獨套 ${fmt(c.solo)} 件，占 ${revPct(c.solo, shownN)}%。</p>
      <p>${fmt(c.shown)} 件 = ${fmt(c.whole)} + ${fmt(c.solo)}，僅占總件數 ${revPct(c.shown, c.total)}%。</p>
      <p class="note" style="color:#c47b16">附件圖表的 ${revPct(c.whole, shownN)}% 不等於占全部案件比例。</p>`;
    $('houseJudge').innerHTML = `<h4>管理判讀</h4>${houseJudgeLines(focusNode).map(t => `<p>${esc(t)}</p>`).join('')}`;
    $('houseCheck').innerHTML = `<h4>優先核對單位</h4>${houseCheckLines(focusNode).map(t => `<p>${esc(t)}</p>`).join('')}`;
    $('houseFocusNote').innerHTML = `<h4>已呈現類型的件數分布</h4>${houseShownLines(focusNode, scopeName).map(t => `<p>${esc(t)}</p>`).join('')}`;
    const hBtn = $('houseStaffBtn');
    if (hBtn) hBtn.classList.toggle('on', !!state.houseStaffOpen);
    renderHouseStaff(focusNode.rows || [], focusNode.name || '全公司');
  }
  function famRange() {
    if (state.famGrain === 'year') {
      const y = state.end.getFullYear();
      return { start: new Date(y, 0, 1), end: new Date(y, 11, 31) };
    }
    return { start: state.start, end: state.end };
  }
  function isFamSt(r) {
    const st = String(r.st || '');
    if (/已停用|暫存/.test(st)) return false;
    return /已生效|已到期|已解約|審|產編/.test(st);
  }
  function isFamFt(r) {
    return String(r.ft || '').includes('新媒合');
  }
  function famRows(offices, start, end) {
    return typeRows(offices, start, end, { ignoreType: true }).filter(r => isFamSt(r) && isFamFt(r));
  }
  function famCountsOf(rows) {
    const list = rows || [];
    const wed = list.filter(isWedFam).length;
    const kid = list.filter(isKidFam).length;
    const mix = list.filter(isMixFam).length;
    const none = list.filter(isNoneFam).length;
    const total = list.length;
    const ref = list.filter(r => { const s = caseSource(r); return s && s.group === '轉介紹'; }).length;
    const stOf = subset => {
      const out = { pre: 0, rev: 0, live: 0, due: 0, early: 0 };
      subset.forEach(r => { const b = famStBucket(r); if (b) out[b] += 1; });
      return out;
    };
    return {
      wed, kid, mix, none, total, ref,
      refRate: total ? ref / total : 0,
      mixRate: total ? mix / total : 0,
      stAll: stOf(list),
      stMix: stOf(list.filter(isMixFam)),
      stWed: stOf(list.filter(isWedFam)),
      stKid: stOf(list.filter(isKidFam)),
      stNone: stOf(list.filter(isNoneFam))
    };
  }
  function famComboLines(node) {
    const peers = revPeers(node).filter(p => p.c && p.c.mix);
    const top = [...peers].sort((a, b) => b.c.mix - a.c.mix)[0];
    if (top) return [`${top.name}：${fmt(top.c.mix)} 件，為區域婚育件數最多。`];
    return ['此範圍婚育件數分散，依各單位表列檢視即可。'];
  }
  function famJudgeLines(node) {
    const c = node.c;
    if (!c.total) return ['此範圍目前無案件。'];
    return [
      `婚育合計 ${fmt(c.mix)} 件，占全部 ${revPct(c.mix, c.total)}%；新婚 ${fmt(c.wed)} 件、育兒 ${fmt(c.kid)} 件。`,
      `非婚育 ${fmt(c.none)} 件，占全部 ${revPct(c.none, c.total)}%。`
    ];
  }
  function renderFamAnalysis() {
    if (!$('famKpis')) return;
    const { start, end } = famRange();
    const open = new Set(state.famOpen || []);
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const isYear = state.famGrain === 'year';
    $('famPeriod').textContent = `統計期間：${slash(start)}～${slash(end)}　案件類型：名稱含新媒合　狀態：已生效／已到期／已解約生效（含審、產編）　歸屬業務營業處　資料來源：媒合管理＞契約資料查詢「婚育家庭類別」`;
    const ownerOf = (id, name) => displayOwner(id, name) || '—';
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const rows = famRows(unitOfficeSet(node.id), start, end);
      return { ...node, kids, rows, c: famCountsOf(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.total) || decorate(scopedUnitTree());
    const famKey = state.famTblSort || '';
    if (famKey) sortUnitTree(root, n => {
      if (famKey === 'name') return n.name;
      if (famKey === 'owner') return ownerOf(n.id, n.name);
      if (famKey === 'wed') return n.c.wed;
      if (famKey === 'kid') return n.c.kid;
      if (famKey === 'mix') return n.c.mix;
      if (famKey === 'none') return n.c.none;
      if (famKey === 'refRate') return n.c.refRate;
      if (famKey === 'mixRate') return n.c.mixRate;
      return n.c.total;
    }, state.famTblDir || 'desc');
    if (!findUnitNode(root, state.famFocus || '')) state.famFocus = root.id;
    const focus = state.famFocus || root.id;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-fam-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      html.push(`<tr class="${on}" data-fam-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(node.c.total)}</td>
        <td>${fmt(node.c.wed)}</td>
        <td>${fmt(node.c.kid)}</td>
        <td>${fmt(node.c.mix)}</td>
        <td>${fmt(node.c.none)}</td>
        <td>${Math.round(node.c.mixRate * 100)}%</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $('famTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('fam', 'name', '單位／擔當者')}${tblTh('fam', 'total', '總件數')}${tblTh('fam', 'wed', '新婚')}${tblTh('fam', 'kid', '育兒')}${tblTh('fam', 'mix', '婚育件數')}${tblTh('fam', 'none', '非婚育')}${tblTh('fam', 'mixRate', '婚育占比')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;
    const findNode = (node, id) => node.id === id ? node : (node.kids || []).reduce((hit, k) => hit || findNode(k, id), null);
    const focusNode = findNode(root, focus) || root;
    const focusRows = focusNode.rows || [];
    const c = focusNode.c;
    const scopeName = focusNode.name || ddLabel('office');
    $('famKpis').innerHTML = `
      <div class="card kpi hot">
        <div class="k">新婚+育兒件數</div>
        <div class="v">${fmt(c.mix)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(c.mix, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">新婚件數</div>
        <div class="v">${fmt(c.wed)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(c.wed, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">育兒件數</div>
        <div class="v">${fmt(c.kid)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(c.kid, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">非婚育件數</div>
        <div class="v">${fmt(c.none)}<span class="unit"> 件</span></div>
        <div class="s">占全部 ${revPct(c.none, c.total)}%</div>
      </div>`;
    const pm = filterM === 1 ? 12 : filterM - 1;
    const lastStart = isYear ? new Date(y - 1, 0, 1) : monthStart(addMonths(start, -1));
    const lastEnd = isYear ? monthEnd(new Date(y - 1, filterM - 1, 1)) : monthEnd(lastStart);
    const yoyStart = isYear ? new Date(y - 1, 0, 1) : new Date(y - 1, filterM - 1, 1);
    const yoyEnd = isYear ? monthEnd(new Date(y - 1, filterM - 1, 1)) : monthEnd(yoyStart);
    const lastC = famCountsOf(famRows(unitOfficeSet(focusNode.id), lastStart, lastEnd));
    const yoyC = famCountsOf(famRows(unitOfficeSet(focusNode.id), yoyStart, yoyEnd));
    const cmpKey = state.famCmpKey || 'mix';
    const famCmpRow = (lab, key, now, last, yoy) => {
      const d = now - last;
      const yoyP = yoy ? (now - yoy) / yoy * 100 : null;
      const on = key === cmpKey ? ' mark' : '';
      if (isYear) {
        const yd = now - yoy;
        return `<tr class="${on}" data-fam-cmp="${key}"><td>${esc(lab)}</td><td>${fmt(now)}</td>${crabTd(crabSigned(yd), crabCls(yd))}<td>${fmt(yoy)}</td>${crabTd(yoy ? crabPpTxt(yoyP) : '—', crabCls(yoyP))}</tr>`;
      }
      return `<tr class="${on}" data-fam-cmp="${key}"><td>${esc(lab)}</td><td>${fmt(now)}</td><td>${fmt(last)}</td>
        ${crabTd(crabSigned(d), crabCls(d))}
        ${crabTd(crabMomTxt(now, last), crabCls(d))}
        <td>${fmt(yoy)}</td>
        ${crabTd(yoy ? crabPpTxt(yoyP) : '—', crabCls(yoyP))}</tr>`;
    };
    $('famCmpTbl').innerHTML = `<p class="note">婚育總件數＝新婚件數＋育兒件數；點列切換深底。</p>
      <table class="crab-tbl"><thead><tr>
      ${isYear
        ? `<th>比較項目</th><th>1–${filterM}月</th><th>累計差異</th><th>同期1–${filterM}月</th><th>同期比</th>`
        : `<th>比較項目</th><th>${filterM}月</th><th>${pm}月</th><th>差異</th><th>上月比</th><th>同期</th><th>同期比</th>`}
    </tr></thead><tbody>
      ${famCmpRow('婚育總件數', 'mix', c.mix, lastC.mix, yoyC.mix)}
      ${famCmpRow('新婚件數', 'wed', c.wed, lastC.wed, yoyC.wed)}
      ${famCmpRow('育兒件數', 'kid', c.kid, lastC.kid, yoyC.kid)}
      ${famCmpRow('非婚育件數', 'none', c.none, lastC.none, yoyC.none)}
    </tbody></table>`;
    const combo = famComboLines(focusNode);
    $('famFocusNote').innerHTML = `<h4>婚育分析說明</h4>${combo.map(t => `<p>${esc(t)}</p>`).join('')}`;
    $('famJudge').innerHTML = `<h4>附件可觀察的來源結構</h4>${famJudgeLines(focusNode).map(t => `<p>${esc(t)}</p>`).join('')}`;
    const offStats = SALES_OFFICES.map(o => {
      const rows = focusRows.filter(r => r.so === o);
      return { name: o, wed: rows.filter(isWedFam).length, kid: rows.filter(isKidFam).length };
    }).filter(x => x.wed || x.kid).sort((a, b) => (b.wed + b.kid) - (a.wed + a.kid)).slice(0, 12);
    const maxPair = Math.max(1, ...offStats.map(x => Math.max(x.wed, x.kid)));
    $('famPair').innerHTML = offStats.length ? `<div class="src-pair fam-pair">
      <span class="h">來源細項</span><span class="h">新婚</span><span class="h">育兒</span>
      ${offStats.map(x => `<span class="lab">${esc(x.name)}</span>
        <span class="pair"><span class="track"><i style="width:${(x.wed / maxPair) * 100}%;background:#be185d"></i></span><span class="n">${fmt(x.wed)}</span></span>
        <span class="pair"><span class="track"><i style="width:${(x.kid / maxPair) * 100}%;background:#fde8f1"></i></span><span class="n">${fmt(x.kid)}</span></span>`).join('')}
    </div>` : '<p class="note">此範圍無婚育案件可列示。</p>';
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const focusSet = unitOfficeSet(focusNode.id);
    const monthP = months.map(m => {
      if (m > filterM) return { wed: null, kid: null };
      const st = new Date(y, m - 1, 1);
      const en = monthEnd(st);
      const rows = famRows(focusSet, st, en);
      return { wed: rows.filter(isWedFam).length, kid: rows.filter(isKidFam).length };
    });
    const hide = state.famHide || {};
    $('famChartTitle').textContent = isYear ? `1–${filterM}月案件結構` : '1–12月案件結構';
    $('famChartNote').textContent = `資料來源：星鴻媒合管理＞契約資料查詢「婚育家庭類別」。案件類型凡名稱含「新媒合」均列入。狀態：已生效、已到期、已解約生效（含審、產編）；剔除已停用／暫存。每件僅一個類別：新婚家庭、育兒家庭、非婚育家庭。柱為每月起租案件堆疊。${filterM < 12 ? `${filterM + 1}月以後尚未列入。` : ''}`;
    const bandPlugin = {
      id: 'famBand',
      beforeDraw(chart) {
        if (isYear) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[filterM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        ctx.save();
        ctx.fillStyle = 'rgba(59,130,246,.07)';
        ctx.fillRect(pt.x - (bw + 10) / 2, chartArea.top, bw + 10, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'famLabels',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !v || !pt) return;
            const base = pt.base != null ? pt.base : pt.y;
            const h = Math.abs(base - pt.y);
            if (h <= 14) return;
            ctx.save();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = '10px Arial, sans-serif';
            ctx.fillStyle = ds.label === '育兒' ? '#9d174d' : '#fff';
            ctx.fillText(fmt(Math.round(v)), pt.x, (pt.y + base) / 2);
            ctx.restore();
          });
        });
        monthP.forEach((p, i) => {
          if (p.wed == null) return;
          const tot = (hide['新婚'] ? 0 : (p.wed || 0)) + (hide['育兒'] ? 0 : (p.kid || 0));
          const topDs = [...chart.data.datasets].reverse().find((ds, idx) => {
            const di = chart.data.datasets.length - 1 - idx;
            return chart.isDatasetVisible(di);
          });
          const di = chart.data.datasets.indexOf(topDs);
          const meta = di >= 0 ? chart.getDatasetMeta(di) : null;
          const pt = meta && meta.data[i];
          if (!pt || !tot) return;
          ctx.save();
          ctx.fillStyle = '#1e3a5f';
          ctx.font = '10px Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(fmt(tot), pt.x, pt.y - 4);
          ctx.restore();
        });
      }
    };
    upsert('famChart', 'bar', months.map(m => `${m}月`), [
      { label: '新婚', data: monthP.map(p => p.wed), hidden: !!hide['新婚'], backgroundColor: '#be185d', stack: 's', borderRadius: 0, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '育兒', data: monthP.map(p => p.kid), hidden: !!hide['育兒'], backgroundColor: '#fde8f1', stack: 's', borderRadius: { topLeft: 3, topRight: 3, bottomLeft: 0, bottomRight: 0 }, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 }
    ], {
      clip: false,
      layout: { padding: { top: 18, right: 8, left: 4, bottom: 2 } },
      plugins: { legend: { display: false } },
      interaction: { mode: 'index', intersect: false },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: { stacked: true, beginAtZero: true, grace: '18%', grid: { color: '#f1f5f9' }, ticks: { font: { size: 10 }, color: '#94a3b8' }, border: { display: false } }
      }
    }, [bandPlugin, labelPlugin]);
    if ($('famLegend')) $('famLegend').querySelectorAll('[data-fam-ds]').forEach(b => b.classList.toggle('off', !!hide[b.dataset.famDs]));
    const fBtn = $('famStaffBtn');
    if (fBtn) fBtn.classList.toggle('on', !!state.famStaffOpen);
    renderFamStaff(focusRows, focusNode.name || '全公司');
  }
  function renderFamStaff(rows, scopeName) {
    const box = $('famStaffBox');
    if (!box) return;
    bindStaffBox('famStaffBox', 'fam');
    box.classList.toggle('hidden', !state.famStaffOpen);
    if (!state.famStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'fam') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => {
      const wed = p.rows.filter(isWedFam).length;
      const kid = p.rows.filter(isKidFam).length;
      const mix = p.rows.filter(isMixFam).length;
      const none = p.rows.filter(isNoneFam).length;
      const total = p.rows.length;
      return { ...p, wed, kid, mix, none, total, mixRate: total ? mix / total : 0 };
    }), state.famStaffSort || 'total', state.famStaffDir || 'desc');
    staffPeople.fam = people;
    const total = rows.length;
    const mixN = people.reduce((a, p) => a + p.mix, 0);
    const top = [...people].sort((a, b) => b.mix - a.mix)[0];
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 婚育家庭業務明細查詢')}
      <p class="src-staff-k">媒合總件數${fmt(total)}件，${fmt(people.length)}位業務；婚育${fmt(mixN)}件，占整體${total ? (mixN / total * 100).toFixed(1) : '0.0'}%${top && top.mix ? `，婚育最高業務${esc(top.name)}${fmt(top.mix)}件` : ''}</p>
      <p class="src-staff-k">點表頭排序；點業務姓名展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead>
        <tr>
          <th data-sort="office" class="${staffSortMark('fam', 'office')}">業務營業處</th>
          <th data-sort="name" class="${staffSortMark('fam', 'name')}">業務</th>
          <th data-sort="wed" class="${staffSortMark('fam', 'wed')}">新婚</th>
          <th data-sort="kid" class="${staffSortMark('fam', 'kid')}">育兒</th>
          <th data-sort="mix" class="${staffSortMark('fam', 'mix')}">新婚+育兒</th>
          <th data-sort="none" class="${staffSortMark('fam', 'none')}">非婚育</th>
          <th data-sort="total" class="${staffSortMark('fam', 'total')}">總件數</th>
          <th>婚育%</th>
        </tr>
      </thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.wed, 'wed')}${numTd(p.kid, 'kid')}${numTd(p.mix, 'mix')}${numTd(p.none, 'none')}${numTd(p.total, 'total')}
          <td>${Math.round(p.mixRate * 100)}%</td>
        </tr>`).join('') || '<tr><td colspan="8">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('fam')}`;
  }
  function fitPieWrap(cardSel) {
    const wrap = document.querySelector(cardSel + ' .type-pie-wrap');
    if (!wrap) return;
    wrap.style.height = wrap.clientWidth + 'px';
    const canvas = wrap.querySelector('canvas');
    if (canvas && charts[canvas.id]) charts[canvas.id].resize();
  }

  function revRange() {
    if (state.revGrain === 'year') {
      const y = state.end.getFullYear();
      return { start: new Date(y, 0, 1), end: new Date(y, 11, 31) };
    }
    return { start: state.start, end: state.end };
  }
  function revPct(n, d) {
    return d ? (n / d * 100).toFixed(1) : '0.0';
  }
  function revWalkUnits(node, acc) {
    acc.push(node);
    (node.kids || []).forEach(k => revWalkUnits(k, acc));
    return acc;
  }
  function revPeers(node) {
    const regionIds = new Set(Object.keys(REGIONS));
    const regions = [];
    const walk = n => {
      if (regionIds.has(n.id) || regionIds.has(n.name)) regions.push(n);
      (n.kids || []).forEach(walk);
    };
    walk(node);
    if (regions.length >= 2) return regions;
    const kids = (node.kids || []).filter(k => k.c && k.c.total);
    if (kids.length >= 2) return kids;
    return revWalkUnits(node, []).filter(n => n !== node && n.c && n.c.total);
  }
  function revPriorityItems(rows) {
    const stOf = r => String(r.st || '');
    const wait = rows.filter(r => (reviewOf(r) || {}).id === '待產編');
    const passRe = rows.filter(r => {
      const st = stOf(r);
      return st.includes('複審通過') && !st.includes('退件');
    });
    const rejRe = rows.filter(r => stOf(r).includes('複審退件'));
    const rejPre = rows.filter(r => stOf(r).includes('預審退件'));
    const reIng = rows.filter(r => stOf(r).includes('複審中') && !stOf(r).includes('退件'));
    const prePass = rows.filter(r => stOf(r).includes('預審通過') && !stOf(r).includes('退件'));
    const preIng = rows.filter(r => {
      const st = stOf(r);
      return (reviewOf(r) || {}).id === '預審' && !st.includes('退件') && !st.includes('預審通過');
    });
    return [
      { id: '待產編', n: wait.length, hint: '確認產編前置條件，盡快排定完成日。' },
      { id: '複審通過', n: passRe.length, hint: '確認後續產編程序，可視為接近已生效。' },
      { id: '退件', n: rejRe.length + rejPre.length, hint: `複審退件 ${fmt(rejRe.length)}件、預審退件 ${fmt(rejPre.length)}件，追蹤協助。` },
      { id: '複審中', n: reIng.length, hint: '掌握審核進度與補件時程，避免卡關。' },
      { id: '預審通過', n: prePass.length, hint: '盡快送複審，縮短待推進時間。' },
      { id: '預審中', n: preIng.length, hint: '確認財調與文件齊備，加速預審完成。' }
    ].filter(x => x.n > 0).slice(0, 3);
  }
  function revJudgeLines(node, scopeLabel) {
    const c = node.c;
    const peers = revPeers(node);
    const lines = [];
    const desc = revWalkUnits(node, []).filter(n => n !== node && n.c && n.c.pending);
    const poolPend = (peers.length ? peers : desc).filter(n => n.c.pending);
    const maxPend = [...poolPend].sort((a, b) => b.c.pending - a.c.pending || a.name.localeCompare(b.name, 'zh-Hant'))[0];
    if (maxPend && c.pending) {
      lines.push(`優先追蹤${maxPend.name}：${fmt(maxPend.c.pending)}件待推進，占${scopeLabel}未生效案件 ${revPct(maxPend.c.pending, c.pending)}%。`);
    }
    const rated = (peers.length ? peers : desc).filter(p => p.c.total >= 8);
    const pool = rated.length >= 2 ? rated : (peers.length ? peers : desc).filter(p => p.c.total);
    if (pool.length >= 2) {
      const low = [...pool].sort((a, b) => a.c.rate - b.c.rate || b.c.pending - a.c.pending)[0];
      if (low) {
        const where = peers.length >= 2 && Object.keys(REGIONS).includes(low.name) ? '在所選區域中最低' : '在所選可比單位中最低';
        lines.push(`${low.name}生效率 ${revPct(low.c.done, low.c.total)}%，${where}，建議檢視複審及待產編的輔件需求。`);
      }
    }
    if (c.wait) {
      const nextDone = c.done + c.wait;
      lines.push(`情境試算：若 ${fmt(c.wait)}件待產編全數生效，已生效可達 ${fmt(nextDone)}件，生效率達 ${revPct(nextDone, c.total)}%。`);
    } else if (c.re) {
      const nextDone = c.done + c.re;
      lines.push(`情境試算：若 ${fmt(c.re)}件複審全數生效，已生效可達 ${fmt(nextDone)}件，生效率達 ${revPct(nextDone, c.total)}%。`);
    }
    if (!lines.length) lines.push(`${scopeLabel}在此期間無待推進案件，維持已生效節奏即可。`);
    return lines;
  }
  function revClusterLines(node, scopeLabel) {
    const c = node.c;
    const peers = revPeers(node);
    const kids = (node.kids || []).filter(k => k.c && k.c.pending);
    const desc = revWalkUnits(node, []).filter(n => n !== node && n.c && n.c.total);
    const lines = [];
    const maxRe = [...(peers.length ? peers : desc)].sort((a, b) => b.c.re - a.c.re)[0];
    if (maxRe && maxRe.c.re && c.re) {
      lines.push(`${maxRe.name}：複審 ${fmt(maxRe.c.re)}件，占${scopeLabel}複審 ${revPct(maxRe.c.re, c.re)}%。`);
    }
    const topKid = [...kids].sort((a, b) => b.c.pending - a.c.pending)[0];
    if (topKid && c.pending) {
      lines.push(`${topKid.name}待推進 ${fmt(topKid.c.pending)}件，占${scopeLabel}待推進 ${revPct(topKid.c.pending, c.pending)}%。`);
    }
    const deptIds = new Set(['電銷部', '多元開發部', '後勤', '業務支援管理部']);
    const small = (desc.filter(n => deptIds.has(n.id) && n.c.wait && n.c.re)[0]
      || desc.filter(n => n.c.total && n.c.total < 60 && n.c.wait && n.c.re)
        .sort((a, b) => a.c.total - b.c.total)[0]);
    if (small) {
      lines.push(`${small.name}待產編 ${fmt(small.c.wait)}件，與複審 ${fmt(small.c.re)}件可分兩條清單追蹤。`);
    }
    if (!lines.length) lines.push('待推進件數分散，依各單位表列逐筆清點即可。');
    return lines;
  }
  function renderReviewAnalysis() {
    const { start, end } = revRange();
    const open = new Set(state.revOpen || []);
    if (charts.chartRevPie) {
      charts.chartRevPie.destroy();
      delete charts.chartRevPie;
    }
    $('revPeriod').textContent = `統計期間：${slash(start)}～${slash(end)}　${typeFilterNote()}　僅計轉租、代管`;
    const ownerOf = (id, name) => {
      if (id === '__SEL__') return '—';
      return LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    };
    const countsOf = (rows) => {
      const tagged = rows.map(reviewOf);
      const done = tagged.filter(s => s && s.id === '已生效').length;
      const wait = tagged.filter(s => s && s.id === '待產編').length;
      const re = tagged.filter(s => s && s.id === '複審').length;
      const pre = tagged.filter(s => s && s.id === '預審').length;
      const total = rows.length;
      const pending = wait + re + pre;
      return { done, wait, re, pre, pending, total, rate: total ? done / total : 0 };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const rows = revRows(unitOfficeSet(node.id), start, end);
      return { ...node, kids, rows, c: countsOf(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.total) || decorate(scopedUnitTree());
    const revKey = state.revTblSort || '';
    if (revKey) sortUnitTree(root, n => {
      if (revKey === 'name') return n.name;
      if (revKey === 'owner') return ownerOf(n.id, n.name);
      if (revKey === 'done') return n.c.done;
      if (revKey === 'wait') return n.c.wait;
      if (revKey === 're') return n.c.re;
      if (revKey === 'pre') return n.c.pre;
      if (revKey === 'pending') return n.c.pending;
      if (revKey === 'rate') return n.c.rate;
      return n.c.total;
    }, state.revTblDir || 'desc');
    if (!findUnitNode(root, state.revFocus || '')) state.revFocus = root.id;
    const focus = state.revFocus || root.id;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const pad = 6 + depth * 14;
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-rev-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focus ? ' on' : '';
      html.push(`<tr class="${on}" data-rev-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(node.c.total)}</td>
        <td>${fmt(node.c.done)}</td>
        <td>${fmt(node.c.wait)}</td>
        <td>${fmt(node.c.re)}</td>
        <td>${fmt(node.c.pre)}</td>
        <td>${fmt(node.c.pending)}</td>
        <td>${revPct(node.c.done, node.c.total)}%</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $('revTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('rev', 'name', '單位／擔當者')}${tblTh('rev', 'total', '總件數')}${tblTh('rev', 'done', '已生效')}${tblTh('rev', 'wait', '待產編')}${tblTh('rev', 're', '複審')}${tblTh('rev', 'pre', '預審')}${tblTh('rev', 'pending', '待推進')}${tblTh('rev', 'rate', '生效率')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;

    const findNode = (node, id) => node.id === id ? node : (node.kids || []).reduce((hit, k) => hit || findNode(k, id), null);
    const focusNode = findNode(root, focus) || root;
    const c = focusNode.c;
    const scopeName = focusNode.name || ddLabel('office');
    const salesN = new Set((focusNode.rows || []).map(r => r.sl).filter(Boolean)).size;
    const pendingShare = revPct(c.pending, c.total);
    const reShare = revPct(c.re, c.pending);
    $('revKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">案件總數</div>
        <div class="v">${fmt(c.total)}<span class="unit"> 件</span></div>
        <div class="s">${fmt(salesN)} 位業務</div>
      </div>
      <div class="card kpi">
        <div class="k">已生效</div>
        <div class="v">${fmt(c.done)}<span class="unit"> 件</span></div>
        <div class="s">案件生效率 ${revPct(c.done, c.total)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">尚待推進</div>
        <div class="v">${fmt(c.pending)}<span class="unit"> 件</span></div>
        <div class="s">占全案 ${pendingShare}%</div>
      </div>
      <div class="card kpi">
        <div class="k">複審案件</div>
        <div class="v">${fmt(c.re)}<span class="unit"> 件</span></div>
        <div class="s">占待推進 ${c.pending ? reShare : '0.0'}%</div>
      </div>`;
    const dist = [
      { id: '已生效', n: c.done, color: '#1e4a7a' },
      { id: '待產編', n: c.wait, color: '#6d9fc8' },
      { id: '複審', n: c.re, color: '#d97706' },
      { id: '預審', n: c.pre, color: '#93c5fd' }
    ];
    const maxBar = Math.max(...dist.map(x => x.n), 1);
    $('revDist').innerHTML = `<div class="rev-dist">${dist.map(x => `
      <span class="lab">${x.id}</span>
      <span class="track"><i style="width:${(x.n / maxBar) * 100}%;background:${x.color}"></i></span>
      <span class="n">${fmt(x.n)}件 / ${revPct(x.n, c.total)}%</span>`).join('')}</div>`;
    const prio = revPriorityItems(focusNode.rows || []);
    $('revPrio').innerHTML = prio.length
      ? prio.map((x, i) => `<div class="rev-prio-item"><b>${String(i + 1).padStart(2, '0')}</b><div><div class="t">${esc(x.id)} ${fmt(x.n)}件</div><div class="h">${esc(x.hint)}</div></div></div>`).join('')
      : '<p>目前沒有待推進狀態可排序。</p>';
    const judge = revJudgeLines(focusNode, scopeName);
    $('revJudge').innerHTML = `<h4>管理判讀</h4>${judge.map(t => `<p>${esc(t)}</p>`).join('')}`;
    const cluster = revClusterLines(focusNode, scopeName);
    $('revFocusNote').innerHTML = `<h4>${c.pending ? '案件集中：先處理量大的積壓' : '案件集中：目前無積壓'}</h4>${cluster.map(t => `<p>${esc(t)}</p>`).join('')}`;
    const btn = $('revStaffBtn');
    if (btn) btn.classList.toggle('on', !!state.revStaffOpen);
    renderRevStaff(focusNode.rows || [], focusNode.name || '全公司');
  }
  function sortStaffPeople(people, key, dir) {
    const sign = dir === 'asc' ? 1 : -1;
    return people.sort((a, b) => {
      const av = a[key], bv = b[key];
      if (typeof av === 'string' || typeof bv === 'string') {
        const cmp = String(av || '').localeCompare(String(bv || ''), 'zh-Hant');
        return (cmp || a.name.localeCompare(b.name, 'zh-Hant')) * sign;
      }
      const d = (Number(av) || 0) - (Number(bv) || 0);
      return (d || a.name.localeCompare(b.name, 'zh-Hant')) * sign;
    });
  }
  function staffSortMark(kind, key) {
    return state[kind + 'StaffSort'] === key ? ' sort-on' : '';
  }
  function setStaffSort(kind, key) {
    if (state[kind + 'StaffSort'] === key) {
      state[kind + 'StaffDir'] = (state[kind + 'StaffDir'] || 'desc') === 'desc' ? 'asc' : 'desc';
    } else {
      state[kind + 'StaffSort'] = key;
      state[kind + 'StaffDir'] = (key === 'name' || key === 'office') ? 'asc' : 'desc';
    }
  }
  function isRnCaseView() {
    const k = state.staffCase && state.staffCase.kind;
    return k === 'rnGrow' || k === 'rnConv' || k === 'rnProg' || k === 'rnWatch' || k === 'rnYear' || !!state.rnProgStaffOpen || !!state.rnConvStaffOpen || !!state.rnWatchStaffOpen || !!state.rnProgCmpCase || !!state.rnConvCmpCase || !!state.rnWatchCmpCase;
  }
  function caseMoney(v) {
    if (v == null || v === '') return '';
    const n = Number(String(v).replace(/,/g, ''));
    if (!isFinite(n)) return String(v);
    return fmt(n);
  }
  function casePartyPick(a, b) {
    if (a != null && a !== '') return a;
    if (b != null && b !== '') return b;
    return '';
  }
  function casePartyOf(r) {
    const hit = (typeof rnRenewHit === 'function' ? rnRenewHit(r) : null) || r || {};
    const m = matchRowOf(r) || matchExtraOf(r) || {};
    const c = (typeof rnContract === 'function' ? rnContract(r) : null) || {};
    return {
      rent: casePartyPick(r && r.rent, casePartyPick(hit.rent, casePartyPick(m.rent, m.r != null ? m.r : c.rent))),
      ll: (r && (r.ll || r.l)) || hit.ll || hit.l || m.ll || m.l || c.ll || c.l || '',
      tn: (r && (r.tn || r.t)) || hit.tn || hit.t || m.tn || m.t || c.tn || c.t || '',
      repair: casePartyPick(r && r.repair, casePartyPick(hit.repair, m.repair)),
      notary: casePartyPick(r && r.notary, casePartyPick(hit.notary, m.notary))
    };
  }
  function sortCaseRows(rows) {
    const key = state.caseSortKey || 'ls';
    const sign = state.caseSortDir === 'asc' ? 1 : -1;
    const val = r => {
      if (key === 'ls' || key === 'le') return rocToDate(r[key]) ? rocToDate(r[key]).getTime() : 0;
      if (key === 'city') return normCity(r.city);
      if (key === 'i') return identityOf(r);
      if (key === 'nl') return leaseCarryOf(r);
      if (key === 'fam') return famLabel(r);
      if (key === 'rent' || key === 'repair' || key === 'notary') {
        const p = casePartyOf(r);
        const n = Number(String(p[key] == null ? '' : p[key]).replace(/,/g, ''));
        return isFinite(n) ? n : 0;
      }
      if (key === 'll' || key === 'tn') return casePartyOf(r)[key] || '';
      if (key === 'sl' && isRnCaseView()) return rnMgmtAgent(r) || r.eu || r.ag || '';
      if (key === 'so' && isRnCaseView()) return rnMgmtOffice(r);
      return r[key] == null ? '' : r[key];
    };
    return [...rows].sort((a, b) => {
      const av = val(a), bv = val(b);
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * sign;
      return String(av).localeCompare(String(bv), 'zh-Hant') * sign;
    });
  }
  function staffHead(title) {
    return `<div class="staff-case-head"><h4>${title}</h4><button type="button" class="tool-btn close-btn" data-close-staff>關閉</button></div>`;
  }
  function tblTh(kind, key, label, extra) {
    return `<th data-tbl-sort="${key}" class="${state[kind + 'TblSort'] === key ? 'sort-on' : ''}${extra ? ' ' + extra : ''}">${label}</th>`;
  }
  function setTblSort(kind, key) {
    if (state[kind + 'TblSort'] === key) {
      state[kind + 'TblDir'] = (state[kind + 'TblDir'] || 'desc') === 'desc' ? 'asc' : 'desc';
    } else {
      state[kind + 'TblSort'] = key;
      state[kind + 'TblDir'] = (key === 'name' || key === 'owner') ? 'asc' : 'desc';
    }
  }
  function sortUnitTree(node, valFn, dir) {
    if (!node.kids || !node.kids.length) return;
    const sign = dir === 'asc' ? 1 : -1;
    node.kids.sort((a, b) => {
      const av = valFn(a), bv = valFn(b);
      if (typeof av === 'string' || typeof bv === 'string') {
        return String(av || '').localeCompare(String(bv || ''), 'zh-Hant') * sign;
      }
      return ((Number(av) || 0) - (Number(bv) || 0)) * sign;
    });
    node.kids.forEach(k => sortUnitTree(k, valFn, dir));
  }
  function numTd(n, key, extra) {
    if (!n) return `<td class="v empty ${extra || ''}">—</td>`;
    return `<td class="v num-hit ${extra || ''}" data-k="${esc(key)}">${fmt(n)}</td>`;
  }
  function filterStaffCases(p, kind, k) {
    if (!p) return [];
    if (k === 'total') return p.rows;
    if (kind === 'rev' || kind === 'lzRev' || kind === 'wkRev') {
      if (k === 'donePct') return p.rows.filter(r => (reviewOf(r) || {}).id === '已生效');
      if (k === 'reviewPct') return p.rows.filter(r => {
        const id = (reviewOf(r) || {}).id;
        return id === '待產編' || id === '預審' || id === '複審';
      });
      return p.rows.filter(r => (reviewOf(r) || {}).id === k);
    }
    if (kind === 'crab' || kind === 'org') {
      if (k === 'non') return p.rows.filter(r => !isCrabFt(r));
      if (k === 'crab') return p.rows.filter(isCrabFt);
    }
    if (kind === 'orgMem') {
      if (k === 'ytd' || k === 'total') return p.rows || [];
      const mm = /^m(\d+)$/.exec(String(k));
      if (mm) return (p.rowsByMonth && p.rowsByMonth[Number(mm[1]) - 1]) || [];
      if (k === 'lease') return p.leaseRows || (p.rows || []).filter(orgIsLeaseRow);
      if (k === 'mgmt') return p.mgmtRows || (p.rows || []).filter(r => !orgIsLeaseRow(r));
    }
    if (kind === 'src') {
      if (k === 'ref') return p.rows.filter(r => (srcLeafOf(r) || {}).group === '轉介紹');
      if (k === 'cold') return p.rows.filter(r => (srcLeafOf(r) || {}).group === '陌生開發');
      if (k === 'unfilled') return p.rows.filter(r => (srcLeafOf(r) || {}).group === '未填來源');
      const parts = String(k).split('|');
      if (parts.length === 2) return p.rows.filter(r => {
        const s = srcLeafOf(r);
        return s && s.group === parts[0] && s.leaf === parts[1];
      });
    }
    if (kind === 'ar') {
      if (k === 'paid' || k === 'recv') return p.rows.filter(r => arRecvOf(r) > 0);
      if (k === 'unpaid') return p.rows.filter(r => arStatusOf(r) === 'unpaid');
      if (k === 'pending') return p.rows.filter(r => arStatusOf(r) === 'pending');
      if (k === 'open') return p.rows.filter(r => {
        const st = arStatusOf(r);
        return st === 'unpaid' || st === 'pending';
      });
      if (k === 'legal') return p.rows.filter(r => arStatusOf(r) === 'legal');
      if (k === 'debt') return p.rows.filter(r => arStatusOf(r) !== 'paid');
      if (k === 'b17' || k === 'b814' || k === 'b1529' || k === 'b30') return p.rows.filter(r => arAgeBand(r.days) === k);
      return p.rows;
    }
    if (kind === 'fcst') {
      const mm = /^m(\d+)$/.exec(String(k));
      if (mm) {
        const month = Number(mm[1]);
        return p.rows.filter(r => {
          if (Number(r.m) === month) return true;
          const d = rocToDate(r.ls);
          return d && d.getMonth() + 1 === month;
        });
      }
    }
    if (kind === 'rnGrow') {
      if (k === 'due' || k === 'total') return p.dueRows || p.rows || [];
      if (k === 'keep') return p.keepRows || [];
      if (k === 'done') return p.doneRows || [];
      if (k === 'valid') return p.validRows || [];
      if (k === 'wait') return p.waitRows || [];
      if (k === 'rate') return uniqueById([...(p.dueRows || []), ...(p.keepRows || [])]);
    }
    if (kind === 'rnConv') {
      if (k === 'due' || k === 'total') return p.dueRows || p.rows || [];
      if (k === 'done') return p.doneRows || [];
      if (k === 'toLease') return p.toLeaseRows || [];
      if (k === 'toMgmt') return p.toMgmtRows || [];
      if (k === 'yr3') return p.yr3Rows || [];
    }
    if (kind === 'rnProg') {
      if (k === 'work' || k === 'total') return p.workRows || p.rows || [];
      if (k === 'review') return p.reviewRows || [];
      if (k === 'assign') return p.assignRows || [];
      if (k === 'unassign') return p.unassignRows || [];
      if (k === 'miss') return p.missRows || [];
      if (k === 'early') return p.earlyRows || [];
    }
    if (kind === 'rnWatch') {
      if (k === 'd30' || k === 'total') return p.d30Rows || p.rows || [];
      if (k === 'd60') return p.d60Rows || [];
      if (k === 'done') return p.doneRows || [];
      if (k === 'miss') return p.missRows || [];
      if (k === 'early') return p.earlyRows || [];
    }
    if (kind === 'rnYear') {
      const mm = /^m(\d+)$/.exec(String(k));
      if (mm) return (p.months && p.months[Number(mm[1])]) || [];
      if (k === 'year') return p.yearRows || [];
      if (k === 'ytd' || k === 'total') return p.rows || [];
      if (k === 'done') return p.doneRows || [];
      if (k === 'review') return p.reviewRows || [];
      if (k === 'assign') return p.assignRows || [];
      if (k === 'unassign') return p.unassignRows || [];
      if (k === 'miss') return p.missRows || [];
      if (k === 'early') return p.earlyRows || [];
    }
    if ((kind === 'lzCg' || kind === 'wkCg' || kind === 'nwCg') && k === 'hit') {
      const hitFn = kind === 'wkCg' ? (r => isWeak1(r) || isWeak2(r)) : (kind === 'nwCg' ? isNewRateHit : isLeaseCt);
      return p.rows.filter(hitFn);
    }
    if (kind === 'house') return p.rows.filter(r => (houseGroupOf(r) || {}).id === k);
    if (kind === 'fam') {
      if (k === 'wed') return p.rows.filter(isWedFam);
      if (k === 'kid') return p.rows.filter(isKidFam);
      if (k === 'none') return p.rows.filter(isNoneFam);
      if (k === 'mix') return p.rows.filter(isMixFam);
    }
    if (kind === 'type' || kind === 'lzType' || kind === 'wkType') {
      if (k === 'newN' || k === '新媒合') return p.rows.filter(r => NEW_CHILDREN.includes(r.ft));
      if (k === 'reN' || k === '再媒合') return p.rows.filter(r => r.ft === '到期再媒合' || r.ft === '解約再媒合');
      if (k === 'renew') return p.rows.filter(r => r.ft === '續約');
      if (k === 'toLease') return p.rows.filter(r => r.ft === '代管轉包租');
      if (k === 'toMgmt') return p.rows.filter(r => r.ft === '包租轉代管');
      if (TYPE_HEAT_LEAVES.some(l => l.id === k)) return p.rows.filter(r => r.ft === k);
      const col = TYPE_COLS.find(c => c.id === k);
      return col ? p.rows.filter(r => col.match(r.ft)) : p.rows;
    }
    return p.rows;
  }
  function caseKeyLabel(kind, k) {
    if (k === 'total') return kind === 'fcst' ? '年度件數' : (kind === 'rnGrow' ? '應續約' : '總件數');
    if (kind === 'rnGrow') {
      if (k === 'due') return '應續約';
      if (k === 'keep') return '包租應存續';
      if (k === 'done') return '已續約';
      if (k === 'valid') return '包租有效件';
      if (k === 'wait') return '待續約';
      if (k === 'rate') return '續約率';
    }
    if (kind === 'rnConv') {
      if (k === 'due') return '應續約';
      if (k === 'done') return '已續約';
      if (k === 'toLease') return '續約轉包租(代轉包)';
      if (k === 'toMgmt') return '續約轉代管(包轉代)';
      if (k === 'yr3') return '簽三年代管';
    }
    if (kind === 'rnProg') {
      if (k === 'work') return '續約進行中';
      if (k === 'review') return '審件中';
      if (k === 'assign') return '已派案';
      if (k === 'unassign') return '未派案';
      if (k === 'miss') return '到期未續';
      if (k === 'early') return '提前解約';
    }
    if (kind === 'rnWatch') {
      if (k === 'd30') return '倒數30天';
      if (k === 'd60') return '倒數60天';
      if (k === 'done') return '已續約';
      if (k === 'miss') return '到期未續';
      if (k === 'early') return '提前解約';
    }
    if (kind === 'rnYear') {
      if (k === 'ytd') return '1–' + (state.end.getMonth() + 1) + '累計';
      if (k === 'year') return '1–12月';
      if (k === 'done') return '已續約';
      if (k === 'review') return '審件中';
      if (k === 'assign') return '已派案';
      if (k === 'unassign') return '未派案';
      if (k === 'miss') return '到期未續';
      if (k === 'early') return '提前解約';
    }
    if (k === 'hit') return kind === 'wkCg' ? '政策戶件' : (kind === 'nwCg' ? '新件＋既存' : '包租件');
    {
      const mm = /^m(\d+)$/.exec(String(k));
      if (mm) return mm[1] + '月';
    }
    if (kind === 'ar') {
      if (k === 'recv') return '實收金額';
      if (k === 'open') return '未處理完成未繳款';
      if (k === 'debt') return '欠款總計';
      const hit = AR_STATUS.find(s => s.id === k) || AR_AGE.find(s => s.id === k);
      if (hit) return hit.lab;
      if (k === 'n' || k === 'amt') return '欠款';
    }
    if (kind === 'src') {
      if (k === 'ref') return '轉介紹';
      if (k === 'cold') return '陌生開發';
      if (k === 'unfilled') return '未填來源';
      return String(k).replace('|', '-');
    }
    if (kind === 'house') return k === 'solo' ? '獨套' : (k === 'whole' ? '整棟(戶)' : k);
    if (kind === 'fam') {
      if (k === 'wed') return '新婚';
      if (k === 'kid') return '育兒';
      if (k === 'none') return '非婚育';
      if (k === 'mix') return '婚育';
    }
    if (kind === 'rev' || kind === 'lzRev' || kind === 'wkRev') {
      if (k === 'donePct') return '已生效%';
      if (k === 'reviewPct') return '審件中%';
    }
    if (kind === 'crab') {
      if (k === 'non') return '非轉銜';
      if (k === 'crab') return '轉銜';
    }
    if (kind === 'orgMem') {
      if (k === 'ytd') return '累計';
      if (k === 'lease') return '包租';
      if (k === 'mgmt') return '代管';
    }
    if (kind === 'type' || kind === 'lzType' || kind === 'wkType') {
      if (k === 'newN') return '新媒合';
      if (k === 'reN') return '再媒合';
      if (k === 'renew') return '續約';
      if (k === 'toLease') return '代轉包';
      if (k === 'toMgmt') return '包轉代';
      const leaf = TYPE_HEAT_LEAVES.find(l => l.id === k);
      return leaf ? leaf.short : k;
    }
    return k;
  }
  function caseRowsHtml(rows) {
    if (state.staffCase && state.staffCase.kind === 'ar') return arCaseRowsHtml(rows);
    const sorted = sortCaseRows(rows);
    if (!sorted.length) return '<div class="empty">無符合條件的資料</div>';
    const rn = isRnCaseView();
    const cols = rn ? RN_CASE_COLS : ((state.staffCase && state.staffCase.kind === 'fam') ? FAM_CASE_COLS : CASE_COLS);
    const cell = (r, id) => {
      if (id === 'so' && rn) return esc(rnMgmtOffice(r));
      if (id === 'sl' && rn) return esc(rnMgmtAgent(r) || r.eu || r.ag || '');
      if (id === 'city') return esc(normCity(r.city || (rnContract(r) || {}).city || ''));
      if (id === 'ls' || id === 'le') return esc(showDate(r[id] || (rnContract(r) || {})[id]));
      if (id === 'addr') return esc(r.addr || r.a || (rnContract(r) || {}).addr || '');
      if (id === 'n') return esc(r.n || (rnContract(r) || {}).n || '');
      if (id === 'ft') return esc(r.ft || (rnContract(r) || {}).ft || '');
      if (id === 'ct') return esc(r.ct || (rnContract(r) || {}).ct || '');
      if (id === 'st') {
        const txt = r.st || r.raw || '';
        if (state.rnProgStaffOpen || state.rnConvStaffOpen || state.rnWatchStaffOpen) {
          const tone = rnProgToneOf(r);
          return tone ? `<span class="ar-warn ar-warn-${tone}">${esc(txt)}</span>` : esc(txt);
        }
        return esc(txt);
      }
      if (id === 'rent' || id === 'll' || id === 'tn' || id === 'repair' || id === 'notary') {
        const p = casePartyOf(r);
        return id === 'll' || id === 'tn' ? esc(p[id] || '') : esc(caseMoney(p[id]));
      }
      if (id === 'i') return esc(identityOf(r));
      if (id === 'nl') return esc(leaseCarryOf(r));
      if (id === 'fam') return esc(famLabel(r));
      if (id === 'src') {
        const s = caseSource(r);
        if (!s || s.group === '未填來源') return esc('未填來源');
        return esc((s.group === '轉介紹' ? '轉介' : '陌生') + '-' + s.leaf);
      }
      if (id === 'house') {
        const h = houseGroupOf(r);
        return esc(h ? h.short : (houseOf(r) || ''));
      }
      return esc(r[id] == null ? '' : r[id]);
    };
    return `<table class="staff-case-tbl"><thead><tr>
      ${cols.map(c => `<th data-case-sort="${c.id}" class="${state.caseSortKey === c.id ? 'sort-on' : ''}">${c.label}</th>`).join('')}
    </tr></thead><tbody>
      ${sorted.map(r => `<tr>${cols.map(c => `<td>${cell(r, c.id)}</td>`).join('')}</tr>`).join('')}
    </tbody></table>`;
  }
  function rnYearCaseMonthBar(c, p) {
    if (!c || !p) return '';
    const viewM = state.end.getMonth() + 1;
    const btn = (key, lab, n) => `<button type="button" class="tool-btn${c.key === key ? ' on' : ''}" data-rn-year-case-k="${esc(key)}">${esc(lab)} ${fmt(n)}</button>`;
    const monthBtns = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return btn('m' + m, m + '月', (p.months && p.months[m] || []).length);
    }).join('');
    return `<div class="rn-year-case-seg">${monthBtns}${btn('ytd', '1–' + viewM + '累計', (p.rows || []).length)}${btn('year', '1–12月', (p.yearRows || []).length)}</div>`;
  }
  function staffCasePanel(kind) {
    const c = state.staffCase;
    if (!c || c.kind !== kind) return '';
    const p = (staffPeople[kind] || []).find(x => x.office === c.office && x.name === c.name);
    const rows = filterStaffCases(p, kind, c.key);
    const shown = kind === 'ar' ? arCaseFilterRows(rows) : rows;
    const monthBar = kind === 'rnYear' ? rnYearCaseMonthBar(c, p) : '';
    const arTools = kind === 'ar' ? `<div class="ar-case-tools">
        <input type="search" class="ar-case-q" data-ar-case-q placeholder="搜尋姓名" value="${esc(state.arCaseQ || '')}" autocomplete="off" />
        ${AR_CASE_BANDS.map(b => `<button type="button" class="ar-case-band ar-warn-${b.id}${c.key === b.id ? ' on' : ''}" data-ar-case-band="${b.id}">${esc(b.lab)}</button>`).join('')}
      </div>` : '';
    return `<div class="staff-case">
      <div class="staff-case-head">
        <h4>${esc(c.name)}（${esc(c.office)}）｜${esc(c.label)}　業務案件明細　共${fmt(shown.length)}筆</h4>
        ${arTools}
        ${kind === 'ar' ? `<button type="button" class="snap-btn snap-btn-inline" data-ar-snap title="複製此區塊圖片，可貼到 PowerPoint">擷取</button>` : ''}
        <button type="button" class="tool-btn close-btn" data-close-case>關閉</button>
      </div>
      ${monthBar}
      <div class="staff-case-scroll">${caseRowsHtml(rows)}</div>
    </div>`;
  }
  function handleStaffBoxClick(kind, e) {
    if (e.target.closest('[data-close-staff]')) {
      state[kind + 'StaffOpen'] = false;
      if (state.staffCase && state.staffCase.kind === kind) state.staffCase = null;
      refreshStaffKind(kind);
      return;
    }
    if (e.target.closest('[data-close-case]')) {
      if (state.staffCase && state.staffCase.kind === kind) state.staffCase = null;
      refreshStaffKind(kind);
      return;
    }
    const progBand = e.target.closest('[data-rnprog-band]');
    if (progBand && kind === 'rnProg') {
      const id = progBand.getAttribute('data-rnprog-band');
      const cur = new Set(state.rnProgCaseBands && state.rnProgCaseBands.length ? state.rnProgCaseBands : ['unassign', 'miss', 'early']);
      if (cur.has(id)) {
        if (cur.size > 1) cur.delete(id);
      } else cur.add(id);
      state.rnProgCaseBands = [...cur];
      refreshStaffKind(kind);
      return;
    }
    if (e.target.closest('[data-rnprog-snap]') && kind === 'rnProg') {
      snapBlock(e.target.closest('.src-staff') || e.target.closest('.staff-case'), e.target.closest('button'));
      return;
    }
    const convBand = e.target.closest('[data-rnconv-band]');
    if (convBand && kind === 'rnConv') {
      state.rnConvCaseBand = convBand.getAttribute('data-rnconv-band') || 'due';
      refreshStaffKind(kind);
      return;
    }
    if (e.target.closest('[data-rnconv-snap]') && kind === 'rnConv') {
      snapBlock(e.target.closest('.src-staff') || e.target.closest('.staff-case'), e.target.closest('button'));
      return;
    }
    const watchBand = e.target.closest('[data-rnwatch-band]');
    if (watchBand && kind === 'rnWatch') {
      const id = watchBand.getAttribute('data-rnwatch-band');
      const cur = new Set(state.rnWatchCaseBands && state.rnWatchCaseBands.length ? state.rnWatchCaseBands : ['d30']);
      if (cur.has(id)) {
        if (cur.size > 1) cur.delete(id);
      } else cur.add(id);
      state.rnWatchCaseBands = [...cur];
      refreshStaffKind(kind);
      return;
    }
    if (e.target.closest('[data-rnwatch-snap]') && kind === 'rnWatch') {
      snapBlock(e.target.closest('.src-staff') || e.target.closest('.staff-case'), e.target.closest('button'));
      return;
    }
    if (e.target.closest('[data-ar-snap]') && kind === 'ar') {
      const panel = e.target.closest('.staff-case');
      snapBlock(panel, e.target.closest('button'));
      return;
    }
    const bandBtn = e.target.closest('[data-ar-case-band]');
    if (bandBtn && kind === 'ar' && state.staffCase && state.staffCase.kind === 'ar') {
      const id = bandBtn.getAttribute('data-ar-case-band');
      const hit = AR_CASE_BANDS.find(b => b.id === id);
      if (state.staffCase.key === id) {
        state.staffCase.key = 'total';
        state.staffCase.label = '欠款';
      } else {
        state.staffCase.key = id;
        state.staffCase.label = hit ? hit.lab : id;
      }
      refreshStaffKind(kind);
      return;
    }
    const caseTh = e.target.closest('th[data-case-sort]');
    if (caseTh) {
      const key = caseTh.dataset.caseSort;
      if (state.caseSortKey === key) state.caseSortDir = state.caseSortDir === 'desc' ? 'asc' : 'desc';
      else { state.caseSortKey = key; state.caseSortDir = 'asc'; }
      refreshStaffKind(kind);
      return;
    }
    const th = e.target.closest('th[data-sort]');
    if (th) {
      setStaffSort(kind, th.dataset.sort);
      refreshStaffKind(kind);
      return;
    }
    const nameTd = e.target.closest('td.name-hit');
    if (nameTd) {
      const tr = nameTd.closest('tr');
      const office = (tr.children[0] && tr.children[0].textContent) || '—';
      const name = nameTd.textContent || '—';
      state.staffCase = { kind, office, name, key: 'total', label: '全部' };
      refreshStaffKind(kind);
      return;
    }
    const td = e.target.closest('td.num-hit');
    if (!td) return;
    const tr = td.closest('tr');
    if (!tr) return;
    const office = (tr.children[0] && tr.children[0].textContent) || '—';
    const name = (tr.querySelector('.name-hit') && tr.querySelector('.name-hit').textContent) || (tr.children[1] && tr.children[1].textContent) || '—';
    const key = td.dataset.k;
    state.staffCase = { kind, office, name, key, label: caseKeyLabel(kind, key) };
    refreshStaffKind(kind);
  }
  function refreshStaffKind(kind) {
    if (kind === 'rev') renderReviewAnalysis();
    else if (kind === 'src') renderSourceAnalysis();
    else if (kind === 'house') renderHouseAnalysis();
    else if (kind === 'fam') renderFamAnalysis();
    else if (kind === 'type') renderTypeAnalysis();
    else if (kind === 'lzType') renderLeaseType('lease');
    else if (kind === 'lzRev') renderLeaseReview('lease');
    else if (kind === 'wkType') renderLeaseType('weak');
    else if (kind === 'wkRev') renderLeaseReview('weak');
    else if (kind === 'nwType') renderLeaseType('new');
    else if (kind === 'nwRev') renderLeaseReview('new');
    else if (kind === 'ar') renderArDash();
    else if (kind === 'crab') renderCrabImpact();
    else if (kind === 'grow') renderGrowAnalysis();
    else if (kind === 'lzGrow') renderLzGrowAnalysis();
    else if (kind === 'wkGrow') renderWkGrowAnalysis();
    else if (kind === 'nwGrow') renderNwGrowAnalysis();
    else if (kind === 'lzCg') renderCityRateGrow('lease');
    else if (kind === 'wkCg') renderCityRateGrow('weak');
    else if (kind === 'nwCg') renderCityRateGrow('new');
    else if (kind === 'rnGrow') renderRnDash();
    else if (kind === 'rnConv') renderRnConv();
    else if (kind === 'rnProg') renderRnProg();
    else if (kind === 'rnWatch') renderRnWatch();
    else if (kind === 'rnYear') renderRnYear();
    else if (kind === 'fcst') renderFcstAnalysis();
    else if (kind === 'org' || kind === 'orgMem') renderOrgDash();
    else if (kind === 'cg') renderCityGrowAnalysis();
    else if (kind === 'nat') renderSalesRanks();
  }
  function bindStaffBox(id, kind) {
    const box = $(id);
    if (!box || box.dataset.bound === '1') return;
    box.dataset.bound = '1';
    box.addEventListener('click', e => handleStaffBoxClick(kind, e));
    if (kind === 'ar') {
      box.addEventListener('input', e => {
        const inp = e.target.closest('[data-ar-case-q]');
        if (!inp) return;
        state.arCaseQ = inp.value;
        const c = state.staffCase;
        if (!c || c.kind !== 'ar') return;
        const p = (staffPeople.ar || []).find(x => x.office === c.office && x.name === c.name);
        const rows = arCaseFilterRows(filterStaffCases(p, 'ar', c.key));
        const scroll = box.querySelector('.staff-case-scroll');
        if (scroll) scroll.innerHTML = arCaseRowsHtml(filterStaffCases(p, 'ar', c.key));
        const h4 = box.querySelector('.staff-case h4');
        if (h4) h4.textContent = `${c.name}（${c.office}）｜${c.label}　業務案件明細　共${fmt(rows.length)}筆`;
      });
    }
    if (kind === 'rnConv') {
      box.addEventListener('input', e => {
        const inp = e.target.closest('[data-rnconv-case-q]');
        if (!inp) return;
        state.rnConvCaseQ = inp.value;
        refreshStaffKind('rnConv');
      });
      box.addEventListener('change', e => {
        const sel = e.target.closest('[data-rnconv-case-agent]');
        if (!sel) return;
        state.rnConvCaseAgent = sel.value || '';
        refreshStaffKind('rnConv');
      });
    }
    if (kind === 'rnProg') {
      box.addEventListener('input', e => {
        const inp = e.target.closest('[data-rnprog-case-q]');
        if (!inp) return;
        state.rnProgCaseQ = inp.value;
        refreshStaffKind('rnProg');
      });
      box.addEventListener('change', e => {
        const sel = e.target.closest('[data-rnprog-case-agent]');
        if (!sel) return;
        state.rnProgCaseAgent = sel.value || '';
        refreshStaffKind('rnProg');
      });
    }
    if (kind === 'rnWatch') {
      box.addEventListener('input', e => {
        const inp = e.target.closest('[data-rnwatch-case-q]');
        if (!inp) return;
        state.rnWatchCaseQ = inp.value;
        refreshStaffKind('rnWatch');
      });
      box.addEventListener('change', e => {
        const sel = e.target.closest('[data-rnwatch-case-agent]');
        if (!sel) return;
        state.rnWatchCaseAgent = sel.value || '';
        refreshStaffKind('rnWatch');
      });
    }
  }
  function tallyStatus(rows, groupId) {
    const m = new Map();
    rows.forEach(r => {
      const t = reviewOf(r);
      if (!t || t.id !== groupId) return;
      const st = String(r.st || '—');
      m.set(st, (m.get(st) || 0) + 1);
    });
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }
  function renderRevStaff(rows, scopeName, opts) {
    const cfg = Object.assign({ boxId: 'revStaffBox', kind: 'rev', openKey: 'revStaffOpen', title: '業績審件進度業務明細查詢' }, opts || {});
    const box = $(cfg.boxId);
    if (!box) return;
    bindStaffBox(cfg.boxId, cfg.kind);
    const open = !!state[cfg.openKey];
    box.classList.toggle('hidden', !open);
    if (!open) {
      if (state.staffCase && state.staffCase.kind === cfg.kind) state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => {
      const lists = {
        已生效: tallyStatus(p.rows, '已生效'),
        待產編: tallyStatus(p.rows, '待產編'),
        複審: tallyStatus(p.rows, '複審'),
        預審: tallyStatus(p.rows, '預審')
      };
      const done = lists.已生效.reduce((s, x) => s + x[1], 0);
      const wait = lists.待產編.reduce((s, x) => s + x[1], 0);
      const re = lists.複審.reduce((s, x) => s + x[1], 0);
      const pre = lists.預審.reduce((s, x) => s + x[1], 0);
      const total = p.rows.length;
      return {
        ...p, done, wait, re, pre, total, lists,
        donePct: total ? done / total : 0,
        reviewPct: total ? (wait + re + pre) / total : 0
      };
    }), state[cfg.kind + 'StaffSort'] || 'done', state[cfg.kind + 'StaffDir'] || 'desc');
    staffPeople[cfg.kind] = people;
    const total = rows.length;
    const doneN = people.reduce((s, p) => s + p.done, 0);
    const top = [...people].sort((a, b) => b.done - a.done)[0];
    const listCell = (items, n, max, from, to, key) => {
      if (!n) return '<td class="v empty detail">—</td>';
      const t = n / Math.max(max, 1);
      const bg = mixHex(from, to, Math.min(1, 0.15 + t * 0.85));
      const color = t > 0.55 ? '#fff' : '#334155';
      const text = items.map(([k, v]) => `${esc(k)} ${fmt(v)}`).join('、');
      return `<td class="v detail num-hit" data-k="${esc(key)}" style="background:${bg};color:${color}"><span>${text}</span></td>`;
    };
    const maxD = Math.max(1, ...people.map(p => p.done));
    const maxW = Math.max(1, ...people.map(p => p.wait));
    const maxR = Math.max(1, ...people.map(p => p.re));
    const maxP = Math.max(1, ...people.map(p => p.pre));
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ ' + cfg.title)}
      <p class="src-staff-k">${cfg.kind === 'lzRev' ? '包租／代管（不含轉租）' : '轉租／代管'}共${fmt(total)}件，${fmt(people.length)}位業務；已生效${fmt(doneN)}件，占整體${total ? (doneN / total * 100).toFixed(1) : '0.0'}%${top && top.done ? `，已生效最高業務${esc(top.name)}${fmt(top.done)}件` : ''}</p>
      <p class="src-staff-k">點表頭排序；點業務姓名展開案件明細。右側列出該進度全部狀態與件數</p>
      <div class="src-staff-scroll"><table class="src-combo rev-combo"><colgroup>
        <col style="width:9em"><col>
        <col><col><col><col><col><col><col>
        <col><col><col><col>
      </colgroup><thead>
        <tr>
          <th data-sort="office" class="${staffSortMark(cfg.kind, 'office')}">業務營業處</th>
          <th data-sort="name" class="${staffSortMark(cfg.kind, 'name')}">業務</th>
          <th data-sort="done" class="${staffSortMark(cfg.kind, 'done')}">已生效</th>
          <th data-sort="wait" class="${staffSortMark(cfg.kind, 'wait')}">待產編</th>
          <th data-sort="re" class="${staffSortMark(cfg.kind, 're')}">複審</th>
          <th data-sort="pre" class="${staffSortMark(cfg.kind, 'pre')}">預審</th>
          <th data-sort="total" class="${staffSortMark(cfg.kind, 'total')}">總件數</th>
          <th data-sort="donePct" class="${staffSortMark(cfg.kind, 'donePct')}">已生效%</th>
          <th data-sort="reviewPct" class="${staffSortMark(cfg.kind, 'reviewPct')}">審件中%</th>
          <th class="g-rev-a" data-sort="done">已生效</th><th class="g-rev-b" data-sort="wait">待產編</th>
          <th class="g-rev-c" data-sort="re">複審</th><th class="g-rev-d" data-sort="pre">預審</th>
        </tr>
      </thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.done, '已生效')}${numTd(p.wait, '待產編')}${numTd(p.re, '複審')}${numTd(p.pre, '預審')}${numTd(p.total, 'total')}
          <td>${(p.donePct * 100).toFixed(1)}%</td><td>${(p.reviewPct * 100).toFixed(1)}%</td>
          ${listCell(p.lists.已生效, p.done, maxD, '#e8f0f8', '#1e4a7a', '已生效')}
          ${listCell(p.lists.待產編, p.wait, maxW, '#eef4fa', '#3d6a94', '待產編')}
          ${listCell(p.lists.複審, p.re, maxR, '#f2f6fb', '#5a8ab0', '複審')}
          ${listCell(p.lists.預審, p.pre, maxP, '#f6f9fc', '#7aa3c4', '預審')}
        </tr>`).join('') || '<tr><td colspan="11">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel(cfg.kind)}`;
  }

  function mixHex(a, b, t) {
    const p = x => [parseInt(x.slice(1, 3), 16), parseInt(x.slice(3, 5), 16), parseInt(x.slice(5, 7), 16)];
    const A = p(a), B = p(b);
    return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`;
  }
  function srcLeafOf(r) {
    const s = caseSource(r);
    return s ? { group: s.group, leaf: s.leaf } : null;
  }
  function renderSrcStaff(rows, scopeName) {
    const box = $('srcStaffBox');
    if (!box) return;
    bindStaffBox('srcStaffBox', 'src');
    box.classList.toggle('hidden', !state.srcStaffOpen);
    if (!state.srcStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'src') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => {
      const tagged = p.rows.map(srcLeafOf).filter(Boolean);
      const ref = tagged.filter(s => s.group === '轉介紹').length;
      const cold = tagged.filter(s => s.group === '陌生開發').length;
      const total = p.rows.length;
      const unfilled = total - ref - cold;
      const heat = { 轉介紹: {}, 陌生開發: {} };
      SRC_HEAT.forEach(leaf => {
        heat.轉介紹[leaf] = tagged.filter(s => s.group === '轉介紹' && s.leaf === leaf).length;
        heat.陌生開發[leaf] = tagged.filter(s => s.group === '陌生開發' && s.leaf === leaf).length;
      });
      const flat = {};
      SRC_HEAT.forEach(leaf => {
        flat['轉介紹|' + leaf] = heat.轉介紹[leaf];
        flat['陌生開發|' + leaf] = heat.陌生開發[leaf];
      });
      return { ...p, ref, cold, unfilled, total, refRate: total ? ref / total : 0, coldRate: total ? cold / total : 0, heat, ...flat };
    }), state.srcStaffSort || 'ref', state.srcStaffDir || 'desc');
    staffPeople.src = people;
    const total = rows.length;
    const refN = rows.filter(r => (srcLeafOf(r) || {}).group === '轉介紹').length;
    const netN = rows.filter(r => { const s = srcLeafOf(r); return s && s.group === '轉介紹' && s.leaf === '人脈'; }).length;
    const top = [...people].sort((a, b) => b.ref - a.ref)[0];
    const k1 = `媒合總件數${fmt(total)}件，${fmt(people.length)}位業務`;
    const k2 = `轉介紹件數${fmt(refN)}，占整體${total ? (refN / total * 100).toFixed(1) : '0.0'}%；人脈來源${fmt(netN)}，占轉介紹${refN ? (netN / refN * 100).toFixed(1) : '0.0'}%` +
      (top && top.ref ? `，轉介紹最高業務${top.name}${fmt(top.ref)}件，占個人業績${top.total ? Math.round(top.ref / top.total * 1000) / 10 : 0}%` : '');
    const maxRef = Math.max(1, ...people.flatMap(p => SRC_HEAT.map(l => p.heat.轉介紹[l])));
    const maxCold = Math.max(1, ...people.flatMap(p => SRC_HEAT.map(l => p.heat.陌生開發[l])));
    const cell = (n, max, from, to, key, extra) => {
      const cls = extra || '';
      if (!n) return `<td class="v empty${cls}">—</td>`;
      const t = n / max;
      const bg = mixHex(from, to, Math.min(1, 0.15 + t * 0.85));
      const color = t > 0.55 ? '#fff' : '#334155';
      return `<td class="v num-hit${cls}" data-k="${esc(key)}" style="background:${bg};color:${color}">${fmt(n)}</td>`;
    };
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 媒合來源業務明細查詢')}
      <p class="src-staff-k">${k1}；${k2}</p>
      <p class="src-staff-k">點表頭排序；點業務姓名展開案件明細。色塊越深，該來源件數越多</p>
      <div class="src-staff-scroll"><table class="src-combo src-heat"><thead>
        <tr>
          <th rowspan="2" data-sort="office" class="${staffSortMark('src', 'office')}">業務營業處</th>
          <th rowspan="2" data-sort="name" class="${staffSortMark('src', 'name')}">業務</th>
          <th rowspan="2" data-sort="ref" class="${staffSortMark('src', 'ref')}">轉介紹</th>
          <th rowspan="2" data-sort="cold" class="${staffSortMark('src', 'cold')}">陌生開發</th>
          <th rowspan="2" data-sort="unfilled" class="${staffSortMark('src', 'unfilled')}">未填來源</th>
          <th rowspan="2" data-sort="total" class="${staffSortMark('src', 'total')}">總件數</th>
          <th rowspan="2">轉介%</th><th rowspan="2">陌開%</th>
          <th class="g-ref" colspan="${SRC_HEAT.length}">轉介紹</th>
          <th class="g-cold" colspan="${SRC_HEAT.length}">陌生開發</th>
        </tr>
        <tr>${SRC_HEAT.map(l => `<th class="leaf-ref" data-sort="轉介紹|${l}">${l}</th>`).join('')}${SRC_HEAT.map(l => `<th class="leaf-cold" data-sort="陌生開發|${l}">${l}</th>`).join('')}</tr>
      </thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.ref, 'ref')}${numTd(p.cold, 'cold')}${numTd(p.unfilled, 'unfilled')}${numTd(p.total, 'total')}
          <td>${Math.round(p.refRate * 100)}%</td><td>${Math.round(p.coldRate * 100)}%</td>
          ${SRC_HEAT.map(l => cell(p.heat.轉介紹[l], maxRef, '#fff6d8', '#c4a035', '轉介紹|' + l)).join('')}
          ${SRC_HEAT.map((l, i) => cell(p.heat.陌生開發[l], maxCold, '#f0f0f0', '#4a4a4a', '陌生開發|' + l, i === 0 ? ' split-cold' : '')).join('')}
        </tr>`).join('') || '<tr><td colspan="20">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('src')}`;
  }
  function renderHouseStaff(rows, scopeName) {
    const box = $('houseStaffBox');
    if (!box) return;
    bindStaffBox('houseStaffBox', 'house');
    box.classList.toggle('hidden', !state.houseStaffOpen);
    if (!state.houseStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'house') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => {
      const solo = p.rows.filter(r => (houseGroupOf(r) || {}).id === '獨套').length;
      const whole = p.rows.filter(r => (houseGroupOf(r) || {}).id === '整棟(戶)').length;
      const total = p.rows.length;
      return { ...p, solo, whole, total, soloRate: total ? solo / total : 0, wholeRate: total ? whole / total : 0 };
    }), state.houseStaffSort || 'total', state.houseStaffDir || 'desc');
    staffPeople.house = people;
    const total = rows.length;
    const soloN = people.reduce((a, p) => a + p.solo, 0);
    const top = [...people].sort((a, b) => b.solo - a.solo)[0];
    const cell = (n, max, from, to, key) => {
      if (!n) return '<td class="v empty">—</td>';
      const t = n / Math.max(max, 1);
      const bg = mixHex(from, to, Math.min(1, 0.15 + t * 0.85));
      const color = t > 0.55 ? '#fff' : '#334155';
      return `<td class="v num-hit" data-k="${esc(key)}" style="background:${bg};color:${color}">${fmt(n)}</td>`;
    };
    const maxS = Math.max(1, ...people.map(p => p.solo));
    const maxW = Math.max(1, ...people.map(p => p.whole));
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 房屋類型業務明細查詢')}
      <p class="src-staff-k">媒合總件數${fmt(total)}件，${fmt(people.length)}位業務；獨套${fmt(soloN)}件，占整體${total ? (soloN / total * 100).toFixed(1) : '0.0'}%${top && top.solo ? `，獨套最高業務${esc(top.name)}${fmt(top.solo)}件` : ''}</p>
      <p class="src-staff-k">點表頭排序；點業務姓名展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead>
        <tr>
          <th data-sort="office" class="${staffSortMark('house', 'office')}">業務營業處</th>
          <th data-sort="name" class="${staffSortMark('house', 'name')}">業務</th>
          <th data-sort="solo" class="${staffSortMark('house', 'solo')}">獨套</th>
          <th data-sort="whole" class="${staffSortMark('house', 'whole')}">整棟(戶)</th>
          <th data-sort="total" class="${staffSortMark('house', 'total')}">總件數</th>
          <th>獨套%</th><th>整棟%</th>
          <th class="g-house-b" data-sort="solo">獨套</th><th class="g-house-a" data-sort="whole">整棟(戶)</th>
        </tr>
      </thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.solo, '獨套')}${numTd(p.whole, '整棟(戶)')}${numTd(p.total, 'total')}
          <td>${Math.round(p.soloRate * 100)}%</td><td>${Math.round(p.wholeRate * 100)}%</td>
          ${cell(p.solo, maxS, '#f0f0f0', '#3a3a3a', '獨套')}
          ${cell(p.whole, maxW, '#d8ead8', '#2a5c32', '整棟(戶)')}
        </tr>`).join('') || '<tr><td colspan="9">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('house')}`;
  }
  function renderTypeStaff(rows, scopeName, opts) {
    const cfg = Object.assign({ boxId: 'typeStaffBox', kind: 'type', openKey: 'typeStaffOpen', title: '案件類型業務明細查詢' }, opts || {});
    const box = $(cfg.boxId);
    if (!box) return;
    bindStaffBox(cfg.boxId, cfg.kind);
    const open = !!state[cfg.openKey];
    box.classList.toggle('hidden', !open);
    if (!open) {
      if (state.staffCase && state.staffCase.kind === cfg.kind) state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = r.so || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => {
      const newN = p.rows.filter(r => NEW_CHILDREN.includes(r.ft)).length;
      const reN = p.rows.filter(r => r.ft === '到期再媒合' || r.ft === '解約再媒合').length;
      const renew = p.rows.filter(r => r.ft === '續約').length;
      const toLease = p.rows.filter(r => r.ft === '代管轉包租').length;
      const toMgmt = p.rows.filter(r => r.ft === '包租轉代管').length;
      const total = p.rows.length;
      const heat = {};
      TYPE_HEAT_LEAVES.forEach(l => { heat[l.id] = p.rows.filter(r => r.ft === l.id).length; });
      return { ...p, newN, reN, renew, toLease, toMgmt, total, ...heat };
    }), state[cfg.kind + 'StaffSort'] || 'total', state[cfg.kind + 'StaffDir'] || 'desc');
    staffPeople[cfg.kind] = people;
    const total = rows.length;
    const maxNew = Math.max(1, ...people.flatMap(p => TYPE_HEAT[0].leaves.map(l => p[l.id])));
    const maxRe = Math.max(1, ...people.flatMap(p => TYPE_HEAT[1].leaves.map(l => p[l.id])));
    const cell = (n, max, from, to, key) => {
      if (!n) return '<td class="v empty">—</td>';
      const t = n / max;
      const bg = mixHex(from, to, Math.min(1, 0.15 + t * 0.85));
      const color = t > 0.55 ? '#fff' : '#334155';
      return `<td class="v num-hit" data-k="${esc(key)}" style="background:${bg};color:${color}">${fmt(n)}</td>`;
    };
    const leafHead = TYPE_HEAT.map(g => g.leaves.map(l =>
      `<th class="${g.leafCls}" data-sort="${l.id}">${l.short}</th>`).join('')).join('');
    const colSpan = 8 + TYPE_HEAT_LEAVES.length;
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ ' + cfg.title)}
      <p class="src-staff-k">媒合總件數${fmt(total)}件，${fmt(people.length)}位業務。點表頭排序；點業務姓名展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo src-heat"><thead>
        <tr>
          <th rowspan="2" data-sort="office" class="${staffSortMark(cfg.kind, 'office')}">業務營業處</th>
          <th rowspan="2" data-sort="name" class="${staffSortMark(cfg.kind, 'name')}">業務</th>
          <th rowspan="2" data-sort="newN" class="${staffSortMark(cfg.kind, 'newN')}">新媒合(全)</th>
          <th rowspan="2" data-sort="reN" class="${staffSortMark(cfg.kind, 'reN')}">再媒合(全)</th>
          <th rowspan="2" data-sort="renew" class="${staffSortMark(cfg.kind, 'renew')}">續約</th>
          <th rowspan="2" data-sort="toLease" class="${staffSortMark(cfg.kind, 'toLease')}">代轉包</th>
          <th rowspan="2" data-sort="toMgmt" class="${staffSortMark(cfg.kind, 'toMgmt')}">包轉代</th>
          <th rowspan="2" data-sort="total" class="${staffSortMark(cfg.kind, 'total')}">總件數</th>
          ${TYPE_HEAT.map(g => `<th class="${g.cls}" colspan="${g.leaves.length}">${g.group}</th>`).join('')}
        </tr>
        <tr>${leafHead}</tr>
      </thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.newN, 'newN')}${numTd(p.reN, 'reN')}${numTd(p.renew, 'renew')}${numTd(p.toLease, 'toLease')}${numTd(p.toMgmt, 'toMgmt')}${numTd(p.total, 'total')}
          ${TYPE_HEAT[0].leaves.map(l => cell(p[l.id], maxNew, '#e8f0f8', '#1e4a7a', l.id)).join('')}
          ${TYPE_HEAT[1].leaves.map(l => cell(p[l.id], maxRe, '#eef4fa', '#5a8ab0', l.id)).join('')}
        </tr>`).join('') || `<tr><td colspan="${colSpan}">無資料</td></tr>`}
      </tbody></table></div>
      ${staffCasePanel(cfg.kind)}`;
  }

  function drawTypeBars(id, labels, data, color) {
    const el = $(id);
    if (!el) return;
    const max = Math.max(1, ...data);
    el.innerHTML = labels.map((lab, i) => `
      <span class="lab">${lab}</span>
      <span class="track"><i style="width:${(data[i] / max) * 100}%;background:${color || '#6d9fc8'}"></i></span>
      <span class="n">${fmt(data[i])}</span>`).join('');
  }
  function drawHBars(id, labels, data, color) {
    const canvas = $(id);
    if (!canvas) return;
    const wrap = canvas.parentElement;
    wrap.style.height = `${Math.max(160, labels.length * 22 + 12)}px`;
    const yW = Math.min(240, Math.max(88, ...labels.map(l => String(l).length * 14 + 16)));
    upsert(id, 'bar', labels, [{
      data, backgroundColor: color || '#6d9fc8', borderRadius: 4,
      barThickness: 8, maxBarThickness: 8, categoryPercentage: 1, barPercentage: 1
    }], {
      indexAxis: 'y',
      clip: false,
      plugins: { legend: { display: false } },
      layout: { padding: { right: 28, top: 2, bottom: 2, left: 0 } },
      scales: {
        x: { display: false, grid: { display: false }, border: { display: false } },
        y: {
          grid: { display: false },
          border: { display: false },
          afterFit(sc) {
            const ctx = sc.chart.ctx;
            ctx.save();
            ctx.font = '12px "Microsoft JhengHei", Arial, sans-serif';
            const w = Math.max(...labels.map(l => ctx.measureText(String(l)).width), 72);
            sc.width = Math.min(240, Math.ceil(w) + 14);
            ctx.restore();
          },
          ticks: { display: false }
        }
      }
    }, [{
      id: 'barN-' + id,
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const meta = chart.getDatasetMeta(0);
        if (!meta || !meta.data) return;
        const left = chart.chartArea.left;
        meta.data.forEach((pt, i) => {
          if (!pt) return;
          ctx.save();
          ctx.fillStyle = '#334155';
          ctx.font = '12px "Microsoft JhengHei", Arial, sans-serif';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'right';
          ctx.fillText(String(labels[i]), left - 8, pt.y);
          ctx.textAlign = 'left';
          ctx.font = '12px Arial, sans-serif';
          ctx.fillText(fmt(data[i]), pt.x + 6, pt.y);
          ctx.restore();
        });
      }
    }]);
  }

  function arcCenter(chart) {
    const a = chart.chartArea;
    return { x: (a.left + a.right) / 2, y: (a.top + a.bottom) / 2 };
  }
  function contrastInk(hex) {
    const m = String(hex || '').replace('#', '');
    if (m.length !== 6) return '#1e3a8a';
    const r = parseInt(m.slice(0, 2), 16) / 255;
    const g = parseInt(m.slice(2, 4), 16) / 255;
    const b = parseInt(m.slice(4, 6), 16) / 255;
    const lin = c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return L > 0.48 ? '#1e3a8a' : '#fff';
  }
  function drawLayeredDonut(id, { outer, inner, total, centerTitle, centerColor, innerMode }) {
    const tot = total || 1;
    const hasOuter = !!(outer && outer.length);
    const pieSets = hasOuter
      ? [
          {
            data: outer.map(x => x.n),
            backgroundColor: outer.map(x => x.outer || x.inner),
            borderWidth: 0,
            weight: 1
          },
          {
            data: inner.map(x => x.n),
            backgroundColor: inner.map(x => x.inner),
            borderWidth: 0,
            weight: 1
          }
        ]
      : [{
          data: inner.map(x => x.n),
          backgroundColor: inner.map(x => x.inner),
          borderWidth: 0
        }];
    upsert(id, 'doughnut', [], pieSets, {
      cutout: '32%',
      clip: false,
      interaction: { mode: 'nearest', intersect: true },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: () => '',
            label(ctx) {
              const arr = (hasOuter && ctx.datasetIndex === 0) ? outer : inner;
              const item = arr[ctx.dataIndex];
              return item ? `${item.id} ${fmt(item.n)}件` : '';
            }
          }
        }
      },
      layout: { padding: 44 }
    }, [{
      id: 'donutDecor-' + id,
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        const outerMeta = chart.getDatasetMeta(0);
        const innerMeta = chart.data.datasets.length > 1 ? chart.getDatasetMeta(1) : null;
        const FONT = '11px "Microsoft JhengHei", sans-serif';
        ctx.font = FONT;
        const fitTwo = (arc, line1, line2, fill) => {
          const ang = (arc.startAngle + arc.endAngle) / 2;
          const rr = (arc.innerRadius + arc.outerRadius) / 2;
          const x = arc.x + Math.cos(ang) * rr;
          const y = arc.y + Math.sin(ang) * rr;
          ctx.save();
          ctx.fillStyle = fill;
          ctx.font = FONT;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(line1, x, y - 1);
          if (line2) {
            ctx.textBaseline = 'top';
            ctx.fillText(line2, x, y + 1);
          }
          ctx.restore();
        };
        if (innerMeta) {
          innerMeta.data.forEach((arc, i) => {
            const item = inner[i];
            if (!item || !item.n) return;
            const p = item.n / tot;
            if (p < 0.08) return;
            const ink = contrastInk(item.inner);
            if (innerMode === 'namePct') fitTwo(arc, item.id, `${(p * 100).toFixed(1)}%`, ink);
            else fitTwo(arc, `${(p * 100).toFixed(1)}%`, '', ink);
          });
        }
        const outerItems = [];
        outerMeta.data.forEach((arc, i) => {
          const item = (hasOuter ? outer[i] : inner[i]);
          if (!item || !item.n) return;
          const p = item.n / tot;
          const name = item.id;
          const cnt = `${fmt(item.n)}件`;
          const midR = (arc.innerRadius + arc.outerRadius) / 2;
          const arcLen = (arc.endAngle - arc.startAngle) * midR;
          const need = Math.max(ctx.measureText(name).width, ctx.measureText(cnt).width) + 8;
          const band = arc.outerRadius - arc.innerRadius;
          const sliceFill = hasOuter ? (item.outer || item.inner) : item.inner;
          if (arcLen >= need && band >= 22) fitTwo(arc, name, cnt, contrastInk(sliceFill));
          else {
            const ang = (arc.startAngle + arc.endAngle) / 2;
            outerItems.push({
              arc, name, cnt, stroke: item.inner || '#94a3b8', ang,
              right: Math.cos(ang) >= 0,
              y: arc.y + Math.sin(ang) * (arc.outerRadius + 8)
            });
          }
        });
        const GAP = 26;
        const top = 14, bot = chart.height - 14;
        ['left', 'right'].forEach(side => {
          const list = outerItems.filter(x => x.right === (side === 'right')).sort((a, b) => a.y - b.y);
          list.forEach(x => { x.y = Math.max(top, Math.min(bot, x.y)); });
          for (let n = 0; n < 10; n++) {
            for (let i = 1; i < list.length; i++) {
              if (list[i].y - list[i - 1].y < GAP) list[i].y = list[i - 1].y + GAP;
            }
            if (list.length && list[list.length - 1].y > bot) {
              list[list.length - 1].y = bot;
              for (let i = list.length - 2; i >= 0; i--) {
                if (list[i + 1].y - list[i].y < GAP) list[i].y = list[i + 1].y - GAP;
              }
            }
          }
        });
        outerItems.forEach(x => {
          const { arc, name, cnt, stroke, ang, right, y } = x;
          const cos = Math.cos(ang), sin = Math.sin(ang);
          const x1 = arc.x + cos * arc.outerRadius;
          const y1 = arc.y + sin * arc.outerRadius;
          const xSide = right ? chart.width - 8 : 8;
          const xMid = right
            ? Math.min(arc.x + arc.outerRadius + 12, xSide - 4)
            : Math.max(arc.x - arc.outerRadius - 12, xSide + 4);
          ctx.save();
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(xMid, y);
          ctx.lineTo(xSide, y);
          ctx.stroke();
          ctx.fillStyle = '#334155';
          ctx.font = FONT;
          ctx.textAlign = right ? 'right' : 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(name, xSide, y - 1);
          ctx.textBaseline = 'top';
          ctx.fillText(cnt, xSide, y + 1);
          ctx.restore();
        });
        const c = arcCenter(chart);
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = centerColor || '#365a8a';
        ctx.font = '700 14px "Microsoft JhengHei", sans-serif';
        const title = String(centerTitle || '');
        const maxW = Math.max(72, (chart.getDatasetMeta(chart.data.datasets.length > 1 ? 1 : 0).data[0]?.innerRadius || 50) * 1.6);
        const titleLines = (() => {
          if (ctx.measureText(title).width <= maxW) return [title];
          const mid = Math.ceil(title.length / 2);
          return [title.slice(0, mid), title.slice(mid)];
        })();
        titleLines.forEach((ln, i) => {
          ctx.fillText(ln, c.x, c.y - 22 - (titleLines.length - 1 - i) * 16);
        });
        ctx.font = '700 30px Arial, sans-serif';
        ctx.fillText(fmt(total || 0), c.x, c.y + 8);
        ctx.font = '12px "Microsoft JhengHei", sans-serif';
        ctx.fillStyle = '#64748b';
        ctx.fillText('件', c.x, c.y + 30);
        ctx.restore();
      }
    }]);
  }

  function salesRankRange(grain) {
    if (grain === 'year') {
      const y = state.end.getFullYear();
      return { start: new Date(y, 0, 1), end: monthEnd(new Date(y, state.end.getMonth(), 1)) };
    }
    return { start: state.start, end: state.end };
  }
  function natIsCo(name) {
    const s = String(name || '');
    return !s || s === '—' || /公司/.test(s);
  }
  function natRegionOf(office) {
    const so = crabNormSo(office);
    if (so === '電服部' || so === '電銷部') return '電服部';
    if (so === '業務支援管理部') return '業務支援管理部';
    for (const [reg, arr] of Object.entries(REGIONS)) {
      if (arr.includes(so)) return reg;
    }
    return so || '其他';
  }
  function natTenure(days) {
    if (days == null || !isFinite(days) || days < 0) return '—';
    if (days < 365) return `${Math.round(days)}天`;
    const y = Math.floor(days / 365);
    const m = Math.floor((days % 365) / 30);
    return m ? `${y}年${m}月` : `${y}年`;
  }
  function natFirstSeen() {
    const m = new Map();
    ROWS.forEach(r => {
      const name = r.sl || '';
      if (!name || natIsCo(name)) return;
      const d = rocToDate(r.ls);
      if (!d) return;
      const k = name;
      if (!m.has(k) || d < m.get(k)) m.set(k, d);
    });
    return m;
  }
  function natBand(n, span) {
    if (n >= 10 * span) return '前段';
    if (n >= 5 * span) return '中段';
    if (n >= 1) return '後段';
    return '0件';
  }
  const NAT_PENDING = '<span class="nat-pending">待確認資料來源</span>';
  function natPctTxt(n, den) {
    if (!den) return '—';
    return ((n / den) * 100).toFixed(1) + '%';
  }
  function natStaffOf(name, office) {
    const hr = (office && STAFF_HR_BY_NAME.get(name + '\t' + office)) || STAFF_HR_BY_NAME.get(name) || null;
    const base = STAFF.find(x => x.name === name && (!office || x.officeName === office))
      || STAFF.find(x => x.name === name)
      || null;
    if (hr && base) return { ...base, ...hr };
    return hr || base || null;
  }
  function natStaffTitle(name, office) {
    const s = natStaffOf(name, office);
    if (s && s.titleName) return s.titleName;
    if (!s || s.title == null || s.title === '') return '待確認資料來源';
    const map = {
      '10': '營業區協理', '20': '營業處經理', '25': '儲備處經理',
      '30': '業務協理', '40': '業務經理', '50': '業務副理', '60': '業務主任',
      '62': '管理師', '63': '業務助理', '70': '主管', '73': '行政'
    };
    return map[String(s.title)] || '待確認資料來源';
  }
  function natHireDate(name, office) {
    const s = natStaffOf(name, office);
    if (!s) return null;
    const raw = s.reportDate || s.onboardDate || s.hireDate || s.joinDate || s.hd || s.hire;
    if (!raw) return null;
    const str = String(raw);
    if (/^\d{4}-/.test(str)) return parseIso(str.slice(0, 10));
    return rocToDate(str);
  }
  function natTenureLong(days) {
    if (days == null || !isFinite(days) || days < 0) return null;
    const y = Math.floor(days / 365);
    const rem = days % 365;
    const m = Math.floor(rem / 30);
    const d = rem % 30;
    return `${y}年${m}個月又${d}天`;
  }
  function natFilled(v) {
    const s = String(v == null ? '' : v).trim();
    return !!(s && s !== '—' && s !== '-' && s !== 'null');
  }
  function natAgentKey(s) {
    return String(s == null ? '' : s).replace(/\s*\([^)]*\)\s*$/, '').trim();
  }
  function natArrearsOf(name, office) {
    const key = natAgentKey(name);
    const all = ARREARS.filter(r => natAgentKey(r.agent) === key);
    if (!office) return all;
    const hit = all.filter(r => r.office === office);
    return hit.length ? hit : all;
  }
  function natArrearsPack(rows, lo, hi) {
    const list = rows.filter(r => {
      const d = Number(r.days) || 0;
      return d >= lo && (hi == null || d <= hi);
    });
    return { n: list.length, amt: list.reduce((s, x) => s + (Number(x.amt) || 0), 0) };
  }
  function natArrearsTxt(pack) {
    if (!ARREARS.length) return NAT_PENDING;
    return `${fmt(pack.n)}筆／$${fmt(pack.amt)}`;
  }
  function natArrearsMonth(rows, y, m, lo, hi) {
    const list = rows.filter(r => {
      const d = rocToDate(r.rd);
      return d && d.getFullYear() === y && d.getMonth() + 1 === m;
    });
    return natArrearsPack(list, lo, hi);
  }
  function natLicenses(name, office) {
    const s = natStaffOf(name, office);
    if (!s) return { n: null, broker: null, lease: null };
    const hasKeys = ['brokerNo', 'broker', 'leaseNo', 'leaseMgrNo']
      .some(k => Object.prototype.hasOwnProperty.call(s, k));
    if (!hasKeys) return { n: null, broker: null, lease: null };
    const broker = natFilled(s.brokerNo || s.broker) && natFilled(s.brokerExp || s.brokerExpiry);
    const lease = natFilled(s.leaseNo || s.leaseMgrNo) && natFilled(s.leaseExp || s.leaseExpiry);
    return { n: (broker ? 1 : 0) + (lease ? 1 : 0), broker: broker ? 1 : 0, lease: lease ? 1 : 0 };
  }
  function natPersonYearRows(name, office, y, kind) {
    return uniqueById(ROWS.filter(r => {
      const ok = kind === 'policy' ? isPolicyPerf(r) : isPerf(r);
      if (!ok || !NEW_CHILDREN.includes(r.ft)) return false;
      if ((r.sl || '') !== name) return false;
      if (office && crabNormSo(r.so) !== office) return false;
      const d = rocToDate(r.ls);
      return d && d.getFullYear() === y;
    }));
  }
  function natSrcRef(r) {
    /* T-267：與 caseSource 同一個來源值與代碼對照（00-Introduce、00-Introduce2、Introduce-other、Introduce-broker＝轉介紹） */
    return caseSource(r).group === '轉介紹';
  }
  function natMonthPack(list, y, m, policyList) {
    const rows = list.filter(r => {
      const d = rocToDate(r.ls);
      return d && d.getFullYear() === y && d.getMonth() + 1 === m;
    });
    const lease = rows.filter(r => String(r.ct || '').includes('包租')).length;
    const mgmt = rows.filter(r => String(r.ct || '').includes('代管')).length;
    const ref = rows.filter(natSrcRef).length;
    const suite = rows.filter(isSuiteHouse).length;
    const policyRows = (policyList || []).filter(r => {
      const d = rocToDate(r.ls);
      return d && d.getFullYear() === y && d.getMonth() + 1 === m;
    });
    const weak = policyRows.filter(isWeakId).length;
    const policyN = policyRows.length;
    const newFlags = rows.map(newLeaseFlag);
    const famFlags = rows.map(familyFlag);
    const hasNew = newFlags.some(v => v != null) || !!MATCH_EXTRA.length;
    const hasFam = famFlags.some(v => v != null) || !!MATCH_EXTRA.length;
    const newN = rows.filter(isNewRateHit).length;
    const famN = rows.filter(r => familyFlag(r) === true).length;
    return { n: rows.length, lease, mgmt, ref, suite, weak, policyN, newN, famN, hasNew, hasFam, rows };
  }
  function natMonthBounds(y, m) {
    return { start: new Date(y, m - 1, 1), end: new Date(y, m, 0) };
  }
  function natTermDate(r) {
    const m = matchExtraOf(r) || {};
    return rocToDate(r.cd || m.cd || '');
  }
  function natValidInMonth(r, y, m) {
    const { start, end } = natMonthBounds(y, m);
    const ls = rocToDate(r.ls), le = rocToDate(r.le);
    if (!ls || !le) return false;
    if (!(ls <= end && le >= start)) return false;
    const cd = natTermDate(r);
    if (cd && cd < start) return false;
    return true;
  }
  function natRenewDone(st) {
    const s = String(st || '');
    if (/未續約|提前解約|解約中|已解約|尚未設定|未派案/.test(s)) return false;
    return /已生效|複審|產編/.test(s);
  }
  function natRenewOf(name, office) {
    const key = natAgentKey(name);
    const all = RENEWALS.filter(r => natAgentKey(r.ag) === key);
    if (!office) return all;
    const hit = all.filter(r => r.of === office);
    return hit.length ? hit : all;
  }
  function natDueInMonth(list, y, m) {
    return list.filter(r => {
      const d = rocToDate(r.le);
      return d && d.getFullYear() === y && d.getMonth() + 1 === m;
    });
  }
  function natDueInRange(list, y, mFrom, mTo) {
    const a = [];
    for (let m = mFrom; m <= mTo; m++) a.push(...natDueInMonth(list, y, m));
    return a;
  }
  function natOpenLease(name, office, y, m, kind) {
    return uniqueById(ROWS.filter(r => {
      if (kind === '包租' && !String(r.ct || '').includes('包租')) return false;
      if (kind === '轉租' && !String(r.ct || '').includes('轉租')) return false;
      if (kind === '代管' && !String(r.ct || '').includes('代管')) return false;
      const extra = matchExtraOf(r) || {};
      const agent = natAgentKey(extra.eu || r.eu || r.sl || extra.sl || '');
      if (agent !== natAgentKey(name)) return false;
      if (office && crabNormSo(r.so || extra.eo || extra.so) !== office && extra.eo !== office) return false;
      return natValidInMonth(r, y, m);
    }));
  }
  function natHasAnniversary(ls, le, y, m) {
    const start = rocToDate(ls), end = rocToDate(le);
    if (!start || !end) return false;
    for (let yy = start.getFullYear() + 1; yy <= end.getFullYear(); yy++) {
      const d = new Date(yy, start.getMonth(), start.getDate());
      if (d >= end) break;
      if (d.getFullYear() === y && d.getMonth() + 1 === m) return true;
    }
    return false;
  }
  function natSurviveN(name, office, y, mFrom, mTo) {
    let n = 0;
    for (let m = mFrom; m <= mTo; m++) {
      n += natOpenLease(name, office, y, m, '轉租').filter(r => natHasAnniversary(r.ls, r.le, y, m)).length;
    }
    return n;
  }
  function natRenewPack(name, office, y, mFrom, mTo, asOfM) {
    const due = natDueInRange(natRenewOf(name, office), y, mFrom, mTo);
    const done = due.filter(r => natRenewDone(r.st || r.raw));
    const openLease = natOpenLease(name, office, y, asOfM, '包租');
    const surv = natSurviveN(name, office, y, mFrom, mTo);
    const num = done.length + surv;
    const den = due.length + openLease.length;
    return { due: due.length, done: done.length, open: openLease.length, surv, num, den };
  }
  function natRenewTxt(pack) {
    if (!RENEWALS.length) return NAT_PENDING;
    if (!pack.den) return '—';
    return `${fmt(pack.num)} / ${fmt(pack.den)} = ${natPctTxt(pack.num, pack.den)}`;
  }
  const RN_BY_CID = new Map(ROWS.map(r => [r.id, r]));
  const RN_BY_N = new Map();
  ROWS.forEach(r => { if (r.n) RN_BY_N.set(r.n, r); });
  const RN_RENEW_BY_N = new Map();
  const RN_RENEW_BY_CID = new Map();
  const RN_RENEW_BY_ID = new Map();
  const RN_RENEW_BY_ADDR_LS = new Map();
  const RN_RENEW_BY_STEM = new Map();
  function rnMatchStem(n) {
    const m = String(n || '').match(/[A-Za-z]?(\dM\d{3,}\d*(?:-\d+)?)/);
    return m ? m[1].toUpperCase() : '';
  }
  function rnHasParty(x) {
    if (!x) return false;
    return (x.rent != null && x.rent !== '') || !!x.ll || !!x.tn
      || (x.repair != null && x.repair !== '') || (x.notary != null && x.notary !== '');
  }
  function rnRenewHit(r, viaC) {
    if (!r) return null;
    let hit = null;
    if (r.n) hit = RN_RENEW_BY_N.get(r.n) || null;
    if (!rnHasParty(hit) && r.cid != null) hit = RN_RENEW_BY_CID.get(r.cid) || hit;
    if (!rnHasParty(hit) && r.id != null) hit = RN_RENEW_BY_ID.get(r.id) || hit;
    const addr = rnNormAddr(r.addr || r.a);
    const ls = r.ls || '';
    if (!rnHasParty(hit) && addr && ls) hit = RN_RENEW_BY_ADDR_LS.get(addr + '|' + ls) || hit;
    const stem = rnMatchStem(r.n);
    if (!rnHasParty(hit) && stem && ls) hit = RN_RENEW_BY_STEM.get(stem + '|' + ls) || hit;
    if (!rnHasParty(hit) && stem) hit = RN_RENEW_BY_STEM.get(stem) || hit;
    if (!rnHasParty(hit) && !viaC) {
      const c = rnContract(r);
      if (c && c !== r) {
        const via = rnRenewHit({ n: c.n, cid: c.id, addr: c.addr || c.a, ls: r.ls || c.ls, id: r.id }, true);
        if (rnHasParty(via)) hit = via;
      }
    }
    return rnHasParty(hit) ? hit : (hit || null);
  }
  RENEWALS.forEach(r => {
    if (r.n) RN_RENEW_BY_N.set(r.n, r);
    if (r.cid != null) RN_RENEW_BY_CID.set(r.cid, r);
    if (r.id != null) RN_RENEW_BY_ID.set(r.id, r);
    const addr = String(r.addr || '').replace(/\s+/g, '');
    if (addr && r.ls) RN_RENEW_BY_ADDR_LS.set(addr + '|' + r.ls, r);
    const stem = rnMatchStem(r.n);
    if (stem) {
      RN_RENEW_BY_STEM.set(stem, r);
      if (r.ls) RN_RENEW_BY_STEM.set(stem + '|' + r.ls, r);
    }
  });
  function rnPrevOf(r) {
    if (r._rnPrev !== undefined) return r._rnPrev;
    let hit = null;
    const rel = String(r.rel || '').trim();
    if (rel) hit = RN_BY_N.get(rel) || RN_RENEW_BY_N.get(rel) || null;
    if (!hit || hit === r) {
      const n = String(r.n || '').trim();
      if (n) {
        const stem = n.replace(/\d{5}$/, '');
        hit = (stem && stem !== n && RN_RENEW_BY_N.get(stem)) || RN_RENEW_BY_N.get(n) || null;
        if (hit && (hit === r || hit.id === r.id || hit.cid === r.id)) hit = null;
      }
    }
    if (hit === r) hit = null;
    r._rnPrev = hit;
    return hit;
  }
  function rnContract(r) {
    return RN_BY_CID.get(r.cid) || (r.n && RN_BY_N.get(r.n)) || null;
  }
  function rnNormAddr(a) {
    return String(a || '').replace(/\s+/g, '');
  }
  function rnLeaseAddr(r) {
    if (r._rnAddr) return r._rnAddr;
    const c = (r.addr || r.a) ? r : (rnContract(r) || r);
    r._rnAddr = leaseAddrKey({ addr: r.addr || r.a || c.addr || c.a, id: r.id });
    return r._rnAddr;
  }
  function uniqueByRnAddr(list) {
    const m = new Map();
    const rank = r => cycleCtRank(r) * 10 + (rnDoneSt(r.st || r.raw) ? 1 : 0);
    (list || []).forEach(r => {
      const k = rnLeaseAddr(r);
      const prev = m.get(k);
      if (!prev || rank(r) > rank(prev)) m.set(k, r);
    });
    return [...m.values()];
  }
  function rnTermMonths(r) {
    const ls = rocToDate(r.ls), le = rocToDate(r.le);
    if (!ls || !le) return 0;
    return (le.getFullYear() - ls.getFullYear()) * 12 + (le.getMonth() - ls.getMonth()) - (le.getDate() < ls.getDate() ? 1 : 0);
  }
  function rnIsOneYearTerm(r) {
    const m = rnTermMonths(r);
    return m >= 11 && m <= 13;
  }
  function rnIsConvDueCt(r) {
    const ct = String(r.ct || '');
    return ct.includes('轉租') || ct.includes('代管') || ct.includes('包租');
  }
  function rnIsLeaseLike(r) {
    return isLeaseCt(r) || rnIsSubletCt(r);
  }
  function rnEffSt(st) {
    return /已生效/.test(String(st || '')) && !/已停用|暫存/.test(String(st || ''));
  }
  function rnLeTime(r) {
    if (r._leT !== undefined) return r._leT;
    const d = rocToDate(r.le);
    r._leT = d ? d.getTime() : NaN;
    return r._leT;
  }
  /* T-263：續約列是否帶有公司系統續約明細欄位（新版 slimRenewal 或測試版補充檔才有 eo／oc／ra）。
     同時要求 oc 為字串：合約／媒合補充資料也有 eo（＝業績歸屬處），經 rnCaseTag 展開後不可被誤認為公司系統代管營業處。
     沒有新欄位（舊快取尚未重抓）→ 一律走舊算法。 */
  function rnHasSysOffice(r) {
    return !!r && typeof r.eo === 'string' && typeof r.oc === 'string' && r.eo.trim() !== '';
  }
  /* 公司系統續約明細的縣市：租賃縣市 oc（須為已知縣市）→ 租賃地址 ra 開頭；都沒有 → '' */
  function rnSysCity(r) {
    if (!r) return '';
    const oc = typeof r.oc === 'string' ? normCity(r.oc.replace(/\s+/g, '')) : '';
    if (CITIES.includes(oc)) return oc;
    const ra = typeof r.ra === 'string' ? normCity(r.ra.replace(/\s+/g, '')).slice(0, 3) : '';
    if (CITIES.includes(ra)) return ra;
    return '';
  }
  /* 續約專用縣市（範圍／業務支援管理部縣市列用）：公司系統 oc／ra 優先，否則與原本 rnRowScope 的合約縣市算法相同 */
  function rnRenewalCity(r) {
    if (!r) return '';
    if (r._rnCity !== undefined) return r._rnCity;
    let city = rnSysCity(r);
    if (!city) city = rowLeaseCity(r.city ? r : Object.assign({}, r, { city: (rnContract(r) || {}).city || '' }));
    r._rnCity = city;
    return city;
  }
  /* 交給 officeSetHasRow／passSupportCity 的續約列：city＝續約專用縣市，addr／a 清空（不改全域 rowLeaseCity） */
  function rnScopeTag(r) {
    return Object.assign({}, r, { city: rnRenewalCity(r), addr: '', a: '' });
  }
  function rnMgmtOffice(r) {
    if (r._rnSo) return r._rnSo;
    if (rnHasSysOffice(r)) {
      r._rnSo = crabNormSo(r.eo.trim());
      return r._rnSo;
    }
    const c = rnContract(r) || {};
    const extra = matchExtraOf(c) || matchExtraOf(r) || {};
    const raw = r.of || extra.eo || r.eo || c.eo || extra.of || c.of || '';
    r._rnSo = crabNormSo(raw);
    return r._rnSo;
  }
  function rnMgmtAgent(r) {
    const c = rnContract(r) || {};
    const extra = matchExtraOf(c) || matchExtraOf(r) || {};
    return r.eu || extra.eu || r.ag || c.eu || extra.ag || '';
  }
  function rnCaseTag(r) {
    const c = rnContract(r) || {};
    const party = casePartyOf(r);
    return {
      ...c,
      ...r,
      sl: rnMgmtAgent(r) || '',
      so: rnMgmtOffice(r),
      city: r.city || c.city || '',
      addr: r.addr || r.a || c.addr || c.a || '',
      p: r.p || c.p || '',
      rent: party.rent,
      ll: party.ll,
      tn: party.tn,
      repair: party.repair,
      notary: party.notary
    };
  }
  function rnCityPeriodOk(r) {
    if (state.cities.length === CITIES.length) return true;
    const c = r.city ? r : (rnContract(r) || r);
    /* T-263：公司系統 oc／ra 優先；舊快取沒有時與原本相同 */
    const city = rnSysCity(r) || normCity((c && c.city) || cityOfLease(c) || '');
    if (!city) return true;
    return state.cities.includes(city);
  }
  function rnRowScope(r, offices) {
    const set = offices === undefined ? selectedOffices() : offices;
    const so = rnMgmtOffice(r);
    const tagged = rnScopeTag(r);
    if (set && !officeSetHasRow(set, tagged, so) && !officeSetHasRow(set, tagged, crabNormSo(so))) return false;
    if (!passSupportCity(tagged, so)) return false;
    return rnCityPeriodOk(r);
  }
  function rnActiveRow(r) {
    return !/已停用|已刪除/.test(r.st || '');
  }
  function rnIsDueCt(r) {
    const ct = String(r.ct || '');
    return ct.includes('轉租') || ct.includes('代管') || ct.includes('包租');
  }
  function rnSubletKeepOpen(r) {
    if (!rnIsSubletCt(r)) return false;
    const lp = rnLeasePeriod(r);
    const le = rocToDate(r.le);
    if (!le) return false;
    const mStart = monthStart(le);
    const mEnd = monthEnd(le);
    if (!rnCoverMonth(lp.cls, lp.cle, mStart, mEnd)) return false;
    if (!lp.cle || lp.cle.getTime() <= mEnd.getTime()) return false;
    return true;
  }
  function rnDoneSt(st) {
    const s = String(st || '');
    if (/已停用|暫存/.test(s)) return false;
    return /已生效|複審|產編/.test(s);
  }
  function rnParseDay(s) {
    if (!s) return null;
    const str = String(s).trim();
    if (!str) return null;
    if (/^\d{4}-/.test(str)) return parseIso(str.slice(0, 10));
    return rocToDate(str) || rocToDateFlex(str);
  }
  function rnCancelDate(r) {
    const extra = matchExtraOf(r) || {};
    const c = rnContract(r) || {};
    return rnParseDay(r.cd || extra.cd || c.cd || '');
  }
  function rnLeasePeriod(r) {
    if (r._rnLp) return r._rnLp;
    const c = rnContract(r) || {};
    const extra = matchExtraOf(c) || matchExtraOf(r) || {};
    const ls = rnParseDay(r.ls) || rocToDate(r.ls);
    const cls = rnParseDay(c.cls || extra.cls || '') || ls;
    let cle = rnParseDay(c.cle || extra.cle || '');
    if (!cle && cls) cle = new Date(cls.getFullYear() + 3, cls.getMonth(), cls.getDate() - 1);
    r._rnLp = { cls, cle, cd: rnCancelDate(r) };
    return r._rnLp;
  }
  function rnIsSubletCt(r) {
    return String(r.ct || '').includes('轉租');
  }
  function rnCoverMonth(cls, cle, mStart, mEnd) {
    if (!cls || !cle) return false;
    return cls.getTime() <= mEnd.getTime() && cle.getTime() >= mStart.getTime();
  }
  function rnInRangeT(t, start, end) {
    return t === t && t >= start.getTime() && t <= end.getTime();
  }
  function rnLeadWindow(queryEnd, leadMonths) {
    const end = monthEnd(addMonths(monthStart(queryEnd), leadMonths));
    const start = monthStart(addMonths(end, -11));
    return { start, end };
  }
  function rnMetricRange(metric, queryStart, queryEnd) {
    if (metric === 'lead1') return rnLeadWindow(queryEnd, 1);
    if (metric === 'lead2') return rnLeadWindow(queryEnd, 2);
    return { start: queryStart, end: queryEnd };
  }
  function rnTgtOf(metric) {
    if (metric === 'lead1') return RENEW_LEAD1_RATE;
    if (metric === 'lead2') return RENEW_LEAD2_RATE;
    return RENEW_TARGET_RATE;
  }
  function rnMetricPrefix(metric) {
    if (metric === 'lead1') return '領先1M';
    if (metric === 'lead2') return '領先2M';
    return '當月';
  }
  function rnMetricFull(metric) {
    if (metric === 'lead1') return '領先1M續約率';
    if (metric === 'lead2') return '領先2M續約率';
    return '當月續約率';
  }
  function rnFinishPack(due, keep, valid) {
    const done = due.filter(r => rnDoneSt(r.st || r.raw));
    const miss = due.filter(r => /未續約|未續回/.test(r.st || ''));
    const early = due.filter(r => /提前解約/.test(r.st || ''));
    const keepN = keep.length, validN = valid.length;
    const num = done.length + validN;
    const den = due.length + keepN;
    return {
      due: due.length, done: done.length, keep: keepN, valid: validN,
      open: keepN, surv: validN,
      num, den, rate: den ? num / den : 0,
      dueRows: due, doneRows: done, keepRows: keep, validRows: valid,
      miss: miss.length, early: early.length, missRows: miss, earlyRows: early
    };
  }
  function rnUniverse(start, end) {
    const top = selectedOffices();
    const ck = 'rnU|' + start.getTime() + '|' + end.getTime() + '|' + (top ? [...top].sort().join('\0') : '*') + '|' + (state.cities || []).join('\0');
    return cachedPool(ck, () => {
      const due = uniqueByRnAddr(RENEWALS.filter(r => {
        if (!rnActiveRow(r)) return false;
        if (!rnIsDueCt(r)) return false;
        if (!rnRowScope(r, top)) return false;
        if (!rnInRangeT(rnLeTime(r), start, end)) return false;
        if (rnSubletKeepOpen(r)) return false;
        return true;
      }));
      const dueAddr = new Set(due.map(rnLeaseAddr));
      const keep = [];
      const valid = [];
      for (let i = 0; i < RENEWALS.length; i++) {
        const r = RENEWALS[i];
        if (!rnActiveRow(r)) continue;
        if (!rnIsSubletCt(r)) continue;
        if (!rnRowScope(r, top)) continue;
        if (!rnInRangeT(rnLeTime(r), start, end)) continue;
        if (!rnSubletKeepOpen(r)) continue;
        if (dueAddr.has(rnLeaseAddr(r))) continue;
        keep.push(r);
        const lp = rnLeasePeriod(r);
        const le = rocToDate(r.le);
        const mStart = le ? monthStart(le) : start;
        if (!lp.cd || lp.cd.getTime() >= mStart.getTime()) valid.push(r);
      }
      return rnFinishPack(due, uniqueByRnAddr(keep), uniqueByRnAddr(valid));
    });
  }
  function rnPackRange(start, end, offices) {
    const uni = rnUniverse(start, end);
    const set = offices;
    if (!set) return uni;
    const hit = r => officeSetHasRow(set, rnScopeTag(r), rnMgmtOffice(r));
    return rnFinishPack(uni.dueRows.filter(hit), uni.keepRows.filter(hit), uni.validRows.filter(hit));
  }
  function rnPack(y, mFrom, mTo, offices) {
    return rnPackRange(new Date(y, mFrom - 1, 1), monthEnd(new Date(y, mTo - 1, 1)), offices);
  }
  function rnMonthPack(year, month, metric, offices) {
    const q1 = new Date(year, month - 1, 1);
    const q2 = monthEnd(q1);
    const rg = rnMetricRange(metric || 'month', q1, q2);
    return rnPackRange(rg.start, rg.end, offices);
  }
  function rnMonthIdxKey(t) {
    const d = new Date(t);
    return d.getFullYear() * 12 + d.getMonth();
  }
  function rnPushMonthIdx(map, k, r) {
    let a = map.get(k);
    if (!a) { a = []; map.set(k, a); }
    a.push(r);
  }
  function rnRowsFromMonthIdx(idx, start, end, timeFn) {
    const out = [];
    const k1 = rnMonthIdxKey(start.getTime());
    const k2 = rnMonthIdxKey(end.getTime());
    for (let k = k1; k <= k2; k++) {
      const a = idx.get(k);
      if (a) out.push.apply(out, a);
    }
    const a = start.getTime(), b = end.getTime();
    if (!out.length) return out;
    return out.filter(r => {
      const t = timeFn(r);
      return t === t && t >= a && t <= b;
    });
  }
  function rnRenewLeIndex() {
    return cachedPool('rnLeIdx', () => {
      const map = new Map();
      for (let i = 0; i < RENEWALS.length; i++) {
        const r = RENEWALS[i];
        if (!rnActiveRow(r) || !rnIsConvDueCt(r)) continue;
        const t = rnLeTime(r);
        if (t !== t) continue;
        rnPushMonthIdx(map, rnMonthIdxKey(t), r);
      }
      return map;
    });
  }
  function rnConvFtPool(ft) {
    return cachedPool('rnCft|' + ft, () => uniqueById(ROWS.filter(r => {
      if (r.ft !== ft) return false;
      if (/已停用|已刪除|暫存/.test(r.st || '')) return false;
      if (ft === '代管轉包租' && !(rnIsSubletCt(r) || isLeaseCt(r))) return false;
      if (ft === '包租轉代管' && !isMgmtCt(r)) return false;
      return true;
    })));
  }
  function rnConvFtIndex(ft) {
    return cachedPool('rnCftI|' + ft, () => {
      const map = new Map();
      const pool = rnConvFtPool(ft);
      for (let i = 0; i < pool.length; i++) {
        const r = pool[i];
        const t = r._lsT;
        if (t !== t) continue;
        rnPushMonthIdx(map, rnMonthIdxKey(t), r);
      }
      return map;
    });
  }
  function rnConvFtRows(ft, start, end, offices) {
    const rows = rnRowsFromMonthIdx(rnConvFtIndex(ft), start, end, r => r._lsT);
    const scoped = offices ? rows.filter(r => rnRowScope(r, offices)) : rows.filter(r => rnRowScope(r));
    return uniqueByRnAddr(scoped);
  }
  function rnDueLookup(dueRows) {
    const byAddr = new Map(), byN = new Map();
    (dueRows || []).forEach(d => {
      const a = rnLeaseAddr(d);
      if (a && !String(a).startsWith('id:')) byAddr.set(a, d);
      const n = String(d.n || '').trim();
      if (n) {
        byN.set(n, d);
        byN.set(n.replace(/\d{5}$/, ''), d);
      }
    });
    return { byAddr, byN };
  }
  function rnOldOf(r, dueLook) {
    const prev = rnPrevOf(r);
    if (prev) return prev;
    if (!dueLook) return null;
    const a = rnLeaseAddr(r);
    if (a && dueLook.byAddr.has(a)) return dueLook.byAddr.get(a);
    const n = String(r.n || '').trim();
    if (n && dueLook.byN.has(n)) return dueLook.byN.get(n);
    const stem = n.replace(/\d{5}$/, '');
    if (stem && dueLook.byN.has(stem)) return dueLook.byN.get(stem);
    const rel = String(r.rel || '').trim();
    if (rel && dueLook.byN.has(rel)) return dueLook.byN.get(rel);
    return null;
  }
  function rnIsYr3FromExpiry(r, old) {
    if (r.ft === '包租轉代管') return true;
    if (old && rnIsLeaseLike(old)) return true;
    if (old && isMgmtCt(old) && rnIsOneYearTerm(old)) return true;
    return false;
  }
  function rnYr3Pool() {
    return cachedPool('rnYr3p', () => ROWS.filter(r => {
      if (/已停用|已刪除|暫存/.test(r.st || '')) return false;
      return isMgmtCt(r) && isThreeYearTerm(r);
    }));
  }
  function rnYr3Index() {
    return cachedPool('rnYr3i', () => {
      const map = new Map();
      const pool = rnYr3Pool();
      for (let i = 0; i < pool.length; i++) {
        const r = pool[i];
        const t = r._lsT;
        if (t !== t) continue;
        rnPushMonthIdx(map, rnMonthIdxKey(t), r);
      }
      return map;
    });
  }
  function rnYr3Rows(start, end, offices, dueRows) {
    const cand = rnRowsFromMonthIdx(rnYr3Index(), start, end, r => r._lsT).filter(r => rnRowScope(r, offices));
    const look = rnDueLookup(dueRows);
    return uniqueByRnAddr(cand.filter(r => rnIsYr3FromExpiry(r, rnOldOf(r, look))));
  }
  function rnConvDueRows(start, end, offices) {
    const top = selectedOffices();
    const rows = rnRowsFromMonthIdx(rnRenewLeIndex(), start, end, rnLeTime).filter(r => rnRowScope(r, top));
    const all = uniqueByRnAddr(rows);
    if (!offices) return all;
    return uniqueByRnAddr(all.filter(r => officeSetHasRow(offices, rnScopeTag(r), rnMgmtOffice(r))));
  }
  function rnConvSnap(start, end) {
    const top = selectedOffices();
    const ck = 'rnCS|' + start.getTime() + '|' + end.getTime() + '|' + (top ? [...top].sort().join('\0') : '*') + '|' + (state.cities || []).join('\0');
    return cachedPool(ck, () => {
      const dueRaw = rnRowsFromMonthIdx(rnRenewLeIndex(), start, end, rnLeTime).filter(r => rnRowScope(r, top));
      const toLease = rnRowsFromMonthIdx(rnConvFtIndex('代管轉包租'), start, end, r => r._lsT).filter(r => rnRowScope(r, top));
      const toMgmt = rnRowsFromMonthIdx(rnConvFtIndex('包租轉代管'), start, end, r => r._lsT).filter(r => rnRowScope(r, top));
      const look = rnDueLookup(dueRaw);
      const yr3 = rnRowsFromMonthIdx(rnYr3Index(), start, end, r => r._lsT).filter(r => rnRowScope(r, top) && rnIsYr3FromExpiry(r, rnOldOf(r, look)));
      const map = {};
      const add = (r, key) => {
        const so = rnMgmtOffice(r);
        if (!so || so === '—') return;
        if (!map[so]) map[so] = { due: [], toLease: [], toMgmt: [], yr3: [] };
        map[so][key].push(r);
      };
      dueRaw.forEach(r => add(r, 'due'));
      toLease.forEach(r => add(r, 'toLease'));
      toMgmt.forEach(r => add(r, 'toMgmt'));
      yr3.forEach(r => add(r, 'yr3'));
      Object.keys(map).forEach(so => {
        const x = map[so];
        x.due = uniqueByRnAddr(x.due);
        x.toLease = uniqueByRnAddr(x.toLease);
        x.toMgmt = uniqueByRnAddr(x.toMgmt);
        x.yr3 = uniqueByRnAddr(x.yr3);
      });
      return map;
    });
  }
  function rnConvMergeOfficeMaps(maps) {
    const out = {};
    (maps || []).forEach(map => {
      Object.keys(map || {}).forEach(so => {
        if (!out[so]) out[so] = { due: [], toLease: [], toMgmt: [], yr3: [] };
        const x = map[so], o = out[so];
        o.due.push.apply(o.due, x.due);
        o.toLease.push.apply(o.toLease, x.toLease);
        o.toMgmt.push.apply(o.toMgmt, x.toMgmt);
        o.yr3.push.apply(o.yr3, x.yr3);
      });
    });
    Object.keys(out).forEach(so => {
      const x = out[so];
      x.due = uniqueByRnAddr(x.due);
      x.toLease = uniqueByRnAddr(x.toLease);
      x.toMgmt = uniqueByRnAddr(x.toMgmt);
      x.yr3 = uniqueByRnAddr(x.yr3);
    });
    return out;
  }
  function rnConvFromMap(map, set) {
    const due = [], toLease = [], toMgmt = [], yr3 = [];
    const visit = so => {
      const x = map[so];
      if (!x) return;
      due.push.apply(due, x.due);
      toLease.push.apply(toLease, x.toLease);
      toMgmt.push.apply(toMgmt, x.toMgmt);
      yr3.push.apply(yr3, x.yr3);
    };
    if (!set) Object.keys(map || {}).forEach(visit);
    else set.forEach(so => visit(so));
    const keep = r => officeSetHasRow(set, rnScopeTag(r), rnMgmtOffice(r) || r.of || r.so);
    const dueRows = uniqueByRnAddr(set && set.supportCity ? due.filter(keep) : due);
    const doneRows = dueRows.filter(r => rnDoneSt(r.st || r.raw));
    return rnConvFinish({
      due: dueRows.length, done: doneRows.length,
      rate: dueRows.length ? doneRows.length / dueRows.length : 0,
      dueRows, doneRows
    }, uniqueByRnAddr(set && set.supportCity ? toLease.filter(keep) : toLease), uniqueByRnAddr(set && set.supportCity ? toMgmt.filter(keep) : toMgmt), uniqueByRnAddr(set && set.supportCity ? yr3.filter(keep) : yr3));
  }
  function rnConvDueKeys(dueRows) {
    const keys = new Set();
    (dueRows || []).forEach(r => {
      const n = String(r.n || '').trim();
      if (n) {
        keys.add(n);
        keys.add(n.replace(/\d{5}$/, ''));
      }
      const rel = String(r.rel || '').trim();
      if (rel) {
        keys.add(rel);
        keys.add(rel.replace(/\d{5}$/, ''));
      }
      const addr = rnLeaseAddr(r);
      if (addr && !addr.startsWith('id:')) keys.add('a:' + addr);
    });
    return keys;
  }
  function rnConvSplit(rows, dueRows) {
    const keys = rnConvDueKeys(dueRows);
    const rn = [], re = [];
    (rows || []).forEach(r => {
      const n = String(r.n || '').trim();
      const rel = String(r.rel || '').trim();
      const addr = rnLeaseAddr(r);
      const hit = (n && (keys.has(n) || keys.has(n.replace(/\d{5}$/, ''))))
        || (rel && (keys.has(rel) || keys.has(rel.replace(/\d{5}$/, ''))))
        || (addr && !addr.startsWith('id:') && keys.has('a:' + addr));
      (hit ? rn : re).push(r);
    });
    return { rn, re };
  }
  function rnConvFinish(pack, toLease, toMgmt, yr3) {
    const splitL = rnConvSplit(toLease, pack.dueRows);
    const splitM = rnConvSplit(toMgmt, pack.dueRows);
    const due = pack.due || 0;
    return {
      due, done: pack.done || 0, rate: pack.rate || 0,
      dueRows: pack.dueRows || [], doneRows: pack.doneRows || [],
      toLease: toLease.length, toMgmt: toMgmt.length, yr3: yr3.length,
      toLeaseRows: toLease, toMgmtRows: toMgmt, yr3Rows: yr3,
      toLeaseRn: splitL.rn.length, toLeaseRe: splitL.re.length,
      toMgmtRn: splitM.rn.length, toMgmtRe: splitM.re.length,
      toLeaseRnRows: splitL.rn, toLeaseReRows: splitL.re,
      toMgmtRnRows: splitM.rn, toMgmtReRows: splitM.re,
      toLeaseRate: due ? toLease.length / due : 0,
      toMgmtRate: due ? toMgmt.length / due : 0,
      yr3Rate: due ? yr3.length / due : 0
    };
  }
  function rnConvRange(start, end, offices) {
    return rnConvFromMap(rnConvSnap(start, end), offices);
  }
  function rnMonthConv(year, month, metric, offices) {
    const q1 = new Date(year, month - 1, 1);
    const q2 = monthEnd(q1);
    const rg = rnMetricRange(metric || 'month', q1, q2);
    return rnConvRange(rg.start, rg.end, offices);
  }
  function rnConvOf(y, mFrom, mTo, metric, offices) {
    if (mFrom === mTo) return rnMonthConv(y, mFrom, metric, offices);
    if ((metric || 'month') === 'month') {
      return rnConvRange(new Date(y, mFrom - 1, 1), monthEnd(new Date(y, mTo - 1, 1)), offices);
    }
    const maps = [];
    for (let m = mFrom; m <= mTo; m++) {
      const q1 = new Date(y, m - 1, 1);
      const rg = rnMetricRange(metric, q1, monthEnd(q1));
      maps.push(rnConvSnap(rg.start, rg.end));
    }
    return rnConvFromMap(rnConvMergeOfficeMaps(maps), offices);
  }
  function rnRateOf(y, mFrom, mTo, metric, offices) {
    if (mFrom === mTo) return rnMonthPack(y, mFrom, metric, offices);
    if ((metric || 'month') === 'month') return rnPack(y, mFrom, mTo, offices);
    const due = [], keep = [], valid = [];
    for (let m = mFrom; m <= mTo; m++) {
      const p = rnMonthPack(y, m, metric, offices);
      due.push.apply(due, p.dueRows || []);
      keep.push.apply(keep, p.keepRows || []);
      valid.push.apply(valid, p.validRows || []);
    }
    return rnFinishPack(uniqueByRnAddr(due), uniqueByRnAddr(keep), uniqueByRnAddr(valid));
  }
  function rnMergeConvRate(conv, rate) {
    return Object.assign({}, conv, {
      den: rate.den, num: rate.num, rnRate: rate.rate,
      keep: rate.keep, valid: rate.valid,
      keepRows: rate.keepRows || [], validRows: rate.validRows || [],
      rnDueRows: rate.dueRows || [], rnDoneRows: rate.doneRows || []
    });
  }
  function rnConvOfficeCounts(rows) {
    const allow = selectedOffices();
    const map = {};
    const seed = so => {
      if (!so || so === '—') return;
      if (allow && !allow.has(so) && !allow.has(crabNormSo(so))) return;
      if (map[so] == null) map[so] = 0;
    };
    SALES_OFFICES.forEach(seed);
    MULTI_OFFICES.forEach(seed);
    ['電服部', '業務支援管理部'].forEach(seed);
    (rows || []).forEach(r => {
      const so = rnMgmtOffice(r);
      seed(so);
      if (so && map[so] != null) map[so] += 1;
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }
  function rnConvRowMap(rows) {
    const map = {};
    (rows || []).forEach(r => {
      const so = rnMgmtOffice(r);
      if (!so || so === '—') return;
      if (!map[so]) map[so] = [];
      map[so].push(r);
    });
    return map;
  }
  function rnRowsFromMap(map, set) {
    if (!set) return uniqueById(Object.values(map).flat());
    const out = [];
    set.forEach(so => { if (map[so]) out.push(...map[so]); });
    return uniqueById(out);
  }
  function rnBucketOffices(uni) {
    const map = {};
    const add = (r, key) => {
      const so = rnMgmtOffice(r);
      if (!so || so === '—') return;
      if (!map[so]) map[so] = { due: [], keep: [], valid: [] };
      map[so][key].push(r);
    };
    (uni.dueRows || []).forEach(r => add(r, 'due'));
    (uni.keepRows || []).forEach(r => add(r, 'keep'));
    (uni.validRows || []).forEach(r => add(r, 'valid'));
    return map;
  }
  function rnMergeMaps(maps) {
    const out = {};
    (maps || []).forEach(map => {
      Object.keys(map || {}).forEach(so => {
        if (!out[so]) out[so] = { due: [], keep: [], valid: [] };
        const x = map[so];
        out[so].due.push.apply(out[so].due, x.due);
        out[so].keep.push.apply(out[so].keep, x.keep);
        out[so].valid.push.apply(out[so].valid, x.valid);
      });
    });
    return out;
  }
  function rnPackFromMap(map, set) {
    const due = [], keep = [], valid = [];
    Object.keys(map || {}).forEach(so => {
      if (set && !set.has(so) && !set.has(crabNormSo(so))) return;
      const x = map[so];
      const keepCity = r => !set || !set.supportCity || officeSetHasRow(set, rnScopeTag(r), so);
      due.push.apply(due, (x.due || []).filter(keepCity));
      keep.push.apply(keep, (x.keep || []).filter(keepCity));
      valid.push.apply(valid, (x.valid || []).filter(keepCity));
    });
    return rnFinishPack(uniqueById(due), uniqueById(keep), uniqueById(valid));
  }
  const RN_PROG_GROUPS = [
    { id: '審件中', bucket: 'review', leaves: [
      { id: '預審中', color: '#1e4a7a' },
      { id: '複審中', color: '#3b82f6' },
      { id: '待產編', color: '#93c5fd' }
    ] },
    { id: '已派案', bucket: 'assign', leaves: [
      { id: '(處理中)-包租', color: '#1e4a7a' },
      { id: '(處理中)-代管', color: '#5b92c8' },
      { id: '(處理中)-招租中', color: '#b6d4ee' }
    ] },
    { id: '未派案', bucket: 'unassign', leaves: [
      { id: '收資料中', color: '#334155' },
      { id: '協調中', color: '#64748b' },
      { id: '未連繫上', color: '#cbd5e1' }
    ] },
    { id: '到期未續約', bucket: 'miss', leaves: [
      { id: '賣房', color: '#475569' },
      { id: '不想續約', color: '#64748b' },
      { id: '轉業者', color: '#94a3b8' },
      { id: '收回自用', color: '#b6c2d1' },
      { id: '聯繫不上', color: '#cbd5e1' },
      { id: '其他', color: '#e2e8f0' }
    ] },
    { id: '提前解約', bucket: 'early', leaves: [
      { id: '解約中', color: '#9f1239' },
      { id: '重新招房客', color: '#be123c' },
      { id: '房東收回自住', color: '#e11d48' },
      { id: '房東不繼續合作', color: '#f43f5e' },
      { id: '房東要賣房', color: '#fb7185' },
      { id: '房東轉業者', color: '#fda4af' },
      { id: '承租人因素', color: '#fecdd3' },
      { id: '其他因素', color: '#fecaca' },
      { id: '其他', color: '#ffe4e6' }
    ] }
  ];
  function rnProgLeafN(t, groupId, leafId) {
    return (((t || {}).leaves || {})[groupId] || {})[leafId] || 0;
  }
  const RN_PROG_BAND_TONE = {
    work: 'b17', review: 'b17', assign: 'b814',
    unassign: 'b1529', miss: 'b30', early: 'b30'
  };
  function rnProgToneOf(r) {
    const b = (rnProgOf(r) || {}).bucket;
    if (b === 'review') return RN_PROG_BAND_TONE.review;
    if (b === 'assign') return RN_PROG_BAND_TONE.assign;
    if (b === 'unassign') return RN_PROG_BAND_TONE.unassign;
    if (b === 'miss') return RN_PROG_BAND_TONE.miss;
    if (b === 'early') return RN_PROG_BAND_TONE.early;
    if (b === 'done' || b === 'other') return '';
    return RN_PROG_BAND_TONE.work;
  }
  function rnProgGroupKids(groupId) {
    const g = RN_PROG_GROUPS.find(x => x.id === groupId);
    return ((g && g.leaves) || []).map(l => ({
      id: groupId + '/' + l.id,
      lab: l.id,
      val: t => rnProgLeafN(t, groupId, l.id),
      rows: t => (((t.leafRows || {})[groupId] || {})[l.id] || [])
    }));
  }
  const RN_PROG_CMP = [
    {
      id: 'work', lab: '續約作業進行中', val: t => t.work, rows: t => t.workRows || [], kids: [
        { id: 'review', lab: '審件中', val: t => t.review, rows: t => t.reviewRows || [], kids: rnProgGroupKids('審件中') },
        { id: 'assign', lab: '已派案', val: t => t.assign, rows: t => t.assignRows || [], kids: rnProgGroupKids('已派案') },
        { id: 'unassign', lab: '未派案', val: t => t.unassign, rows: t => t.unassignRows || [], kids: rnProgGroupKids('未派案') }
      ]
    },
    { id: 'fail', lab: '未續回總件數', val: t => t.fail, rows: t => t.failRows || [] },
    { id: 'miss', lab: '到期未續約', val: t => t.miss, rows: t => t.missRows || [], kids: rnProgGroupKids('到期未續約') },
    { id: 'early', lab: '提前解約', val: t => t.early, rows: t => t.earlyRows || [], kids: rnProgGroupKids('提前解約') }
  ];
  function rnProgFindCmp(id, nodes) {
    const list = nodes || RN_PROG_CMP;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.id === id) return n;
      const hit = n.kids && rnProgFindCmp(id, n.kids);
      if (hit) return hit;
    }
    return null;
  }
  function rnProgOf(r) {
    const s = String(r.st || '').trim();
    const ct = String(r.ct || '');
    if (/^(已生效|已到期|已解約生效|暫存|尚未設定)$/.test(s)) {
      return { bucket: 'done', group: '已續約', leaf: s };
    }
    if (/提前解約/.test(s) || s === '解約中') {
      const raw = s === '解約中' ? '解約中' : (s.replace(/^提前解約-?/, '') || '其他');
      let leaf = '其他';
      if (raw === '解約中' || s === '解約中') leaf = '解約中';
      else if (/重新招/.test(raw)) leaf = '重新招房客';
      else if (/收回自住/.test(raw)) leaf = '房東收回自住';
      else if (/不繼續/.test(raw)) leaf = '房東不繼續合作';
      else if (/要賣|賣房/.test(raw)) leaf = '房東要賣房';
      else if (/轉業/.test(raw)) leaf = '房東轉業者';
      else if (/承租人/.test(raw)) leaf = '承租人因素';
      else if (/其他因素/.test(raw)) leaf = '其他因素';
      else if (raw === '其他') leaf = '其他';
      else leaf = raw;
      const known = (RN_PROG_GROUPS.find(g => g.id === '提前解約') || {}).leaves || [];
      if (!known.some(l => l.id === leaf)) leaf = '其他';
      return { bucket: 'early', group: '提前解約', leaf };
    }
    if (/未續約|未續回/.test(s)) {
      let raw = s.replace(/^未續約-?/, '').replace(/^未續回-?/, '') || '其他';
      if (/賣房|要賣/.test(raw)) raw = '賣房';
      else if (/不想續/.test(raw)) raw = '不想續約';
      else if (/轉業/.test(raw)) raw = '轉業者';
      else if (/收回|自用|自住/.test(raw)) raw = '收回自用';
      else if (/聯繫/.test(raw)) raw = '聯繫不上';
      else raw = '其他';
      return { bucket: 'miss', group: '到期未續約', leaf: raw };
    }
    if (/預審/.test(s)) return { bucket: 'review', group: '審件中', leaf: '預審中' };
    if (/複審/.test(s)) return { bucket: 'review', group: '審件中', leaf: '複審中' };
    if (/產編/.test(s)) return { bucket: 'review', group: '審件中', leaf: '待產編' };
    if (/招租/.test(s)) return { bucket: 'assign', group: '已派案', leaf: '(處理中)-招租中' };
    if (/已派案|處理中/.test(s)) {
      if (/轉租|包租/.test(s) || ct.includes('包租')) {
        return { bucket: 'assign', group: '已派案', leaf: '(處理中)-包租' };
      }
      return { bucket: 'assign', group: '已派案', leaf: '(處理中)-代管' };
    }
    if (/收資料/.test(s)) return { bucket: 'unassign', group: '未派案', leaf: '收資料中' };
    if (/協調|協議/.test(s)) return { bucket: 'unassign', group: '未派案', leaf: '協調中' };
    if (/未連|未進|未派案/.test(s)) return { bucket: 'unassign', group: '未派案', leaf: '未連繫上' };
    return { bucket: 'other', group: '', leaf: s };
  }
  function rnProgRowsOf(y, m, metric, offices) {
    const p = rnMonthPack(y, m, metric, offices);
    return uniqueById([...(p.dueRows || []), ...(p.keepRows || [])]);
  }
  function rnProgTally(rows) {
    const list = rows || [];
    const out = {
      n: list.length, work: 0, miss: 0, early: 0, done: 0,
      review: 0, assign: 0, unassign: 0,
      rows: list, workRows: [], missRows: [], earlyRows: [],
      reviewRows: [], assignRows: [], unassignRows: [],
      leaves: {}, leafRows: {}
    };
    RN_PROG_GROUPS.forEach(g => {
      out.leaves[g.id] = {};
      out.leafRows[g.id] = {};
      g.leaves.forEach(l => { out.leaves[g.id][l.id] = 0; out.leafRows[g.id][l.id] = []; });
    });
    list.forEach(r => {
      const t = rnProgOf(r);
      if (t.bucket === 'done' || t.bucket === 'other') { out.done += 1; return; }
      if (t.bucket === 'miss') { out.miss += 1; out.missRows.push(r); }
      else if (t.bucket === 'early') { out.early += 1; out.earlyRows.push(r); }
      else {
        out.work += 1;
        out.workRows.push(r);
        if (t.bucket === 'review') { out.review += 1; out.reviewRows.push(r); }
        else if (t.bucket === 'assign') { out.assign += 1; out.assignRows.push(r); }
        else { out.unassign += 1; out.unassignRows.push(r); }
      }
      if (out.leaves[t.group] && t.leaf in out.leaves[t.group]) {
        out.leaves[t.group][t.leaf] += 1;
        out.leafRows[t.group][t.leaf].push(r);
      }
    });
    out.fail = out.miss + out.early;
    out.failRows = out.missRows.concat(out.earlyRows);
    return out;
  }
  function rnNextYM(y, m) {
    return m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
  }
  function rnWatchOpenRows(rows) {
    return (rows || []).filter(r => !rnEffSt(r.st || r.raw));
  }
  function rnWatchPack(y, m, offices) {
    const p30 = rnPack(y, m, m, offices);
    const nx = rnNextYM(y, m);
    const p60 = rnPack(nx.y, nx.m, nx.m, offices);
    const prog = rnProgTally(rnProgRowsOf(y, m, 'month', offices));
    const dueRows = p30.dueRows || [];
    const d30Rows = rnWatchOpenRows(dueRows);
    const d60Rows = rnWatchOpenRows(p60.dueRows || []);
    return {
      due: dueRows.length, dueRows,
      d30: d30Rows.length, d30Rows,
      d60: d60Rows.length, d60Rows,
      done: p30.done, doneRows: p30.doneRows || [],
      miss: prog.miss, missRows: prog.missRows || [],
      early: prog.early, earlyRows: prog.earlyRows || [],
      rate: p30.rate
    };
  }
  function rnWatchMerge(list) {
    const out = { dueRows: [], d30Rows: [], d60Rows: [], doneRows: [], missRows: [], earlyRows: [] };
    (list || []).forEach(p => {
      out.dueRows.push.apply(out.dueRows, p.dueRows || []);
      out.d30Rows.push.apply(out.d30Rows, p.d30Rows || []);
      out.d60Rows.push.apply(out.d60Rows, p.d60Rows || []);
      out.doneRows.push.apply(out.doneRows, p.doneRows || []);
      out.missRows.push.apply(out.missRows, p.missRows || []);
      out.earlyRows.push.apply(out.earlyRows, p.earlyRows || []);
    });
    out.dueRows = uniqueById(out.dueRows);
    out.d30Rows = uniqueById(out.d30Rows);
    out.d60Rows = uniqueById(out.d60Rows);
    out.doneRows = uniqueById(out.doneRows);
    out.missRows = uniqueById(out.missRows);
    out.earlyRows = uniqueById(out.earlyRows);
    out.due = out.dueRows.length;
    out.d30 = out.d30Rows.length;
    out.d60 = out.d60Rows.length;
    out.done = out.doneRows.length;
    out.miss = out.missRows.length;
    out.early = out.earlyRows.length;
    out.rate = out.due ? out.done / out.due : 0;
    return out;
  }
  function rnWatchVal(p, id) {
    if (id === 'd30') return p.d30 || 0;
    if (id === 'd60') return p.d60 || 0;
    if (id === 'done') return p.done || 0;
    if (id === 'miss') return p.miss || 0;
    if (id === 'early') return p.early || 0;
    return 0;
  }
  function rnWatchRows(p, id) {
    if (id === 'd30') return p.d30Rows || [];
    if (id === 'd60') return p.d60Rows || [];
    if (id === 'done') return p.doneRows || [];
    if (id === 'miss') return p.missRows || [];
    if (id === 'early') return p.earlyRows || [];
    return [];
  }
  const RN_WATCH_ST = [
    { id: 'review', lab: '審件中' },
    { id: 'assign', lab: '已派案' },
    { id: 'unassign', lab: '未派案' },
    { id: 'miss', lab: '到期未續' },
    { id: 'early', lab: '提前解約' }
  ];
  function rnWatchStRows(rows, bucket) {
    if (!bucket) return rows || [];
    return (rows || []).filter(r => rnProgOf(r).bucket === bucket);
  }
  function rnWatchStTally(rows) {
    return rnProgTally(rows || []);
  }
  function renderRnWatchRank(el, rows, title) {
    if (!el) return;
    const map = {};
    (rows || []).forEach(r => {
      const so = rnMgmtOffice(r);
      if (!so || so === '—') return;
      map[so] = (map[so] || 0) + 1;
    });
    const arr = Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant')).slice(0, 24);
    const max = Math.max(...arr.map(x => x[1]), 1);
    const cols = [arr.slice(0, 8), arr.slice(8, 16), arr.slice(16, 24)];
    el.innerHTML = `<h4>${esc(title)}</h4>
      <p class="note">依代管營業處件數排名，已生效已續回不列入</p>
      <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
        const n = x[1];
        return rankRowHtml(ci * 8 + i, x[0], (n / max) * 100, fmt(n), rankToneCount(n));
      }).join('')}</div>`).join('')}</div>`;
  }
  function rnWhy(due) {
    const map = new Map();
    (due || []).forEach(r => {
      const st = String(r.st || '');
      if (!st.startsWith('未續約')) return;
      const lab = st.replace(/^未續約-?/, '') || '其他';
      map.set(lab, (map.get(lab) || 0) + 1);
    });
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }
  function rnPct2(v) {
    return `${((v || 0) * 100).toFixed(2)}%`;
  }
  function rnPpTxt(n) {
    if (n == null || !isFinite(n)) return '—';
    return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
  }
  function rnOfficeRateList(start, end) {
    const uni = rnUniverse(start, end);
    const map = {};
    const add = (r, key) => {
      const so = rnMgmtOffice(r);
      if (!so || so === '—') return;
      if (selectedOffices() && !selectedOffices().has(so)) return;
      if (!SALES_OFFICES.includes(so) && selectedOffices()) return;
      if (!map[so]) map[so] = { due: [], keep: [], done: [], valid: [] };
      map[so][key].push(r);
    };
    uni.dueRows.forEach(r => add(r, 'due'));
    uni.keepRows.forEach(r => add(r, 'keep'));
    uni.doneRows.forEach(r => add(r, 'done'));
    uni.validRows.forEach(r => add(r, 'valid'));
    return Object.keys(map).map(so => {
      const x = map[so];
      const den = x.due.length + x.keep.length;
      const num = x.done.length + x.valid.length;
      return [so, den ? num / den : 0, den, num];
    }).sort((a, b) => b[1] - a[1] || b[3] - a[3] || a[0].localeCompare(b[0], 'zh-Hant'));
  }
  function rnOverviewRange(metric) {
    return rnMetricRange(metric || state.rnTrendMetric || 'month', state.start, state.end);
  }
  function renderRnKpis() {
    const monthP = rnPackRange(state.start, state.end);
    const leadRg = rnLeadWindow(state.end, 1);
    const leadP = rnPackRange(leadRg.start, leadRg.end);
    const tgtM = RENEW_TARGET_RATE;
    const tgt1 = RENEW_LEAD1_RATE;
    const gapM = (monthP.rate - tgtM) * 100;
    const gap1 = (leadP.rate - tgt1) * 100;
    const pp = (n) => `<span class="${n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${n.toFixed(1)}%</span>`;
    const pM = Math.max(0, Math.min(100, monthP.rate * 100));
    const p1 = Math.max(0, Math.min(100, leadP.rate * 100));
    const convP = rnConvRange(state.start, state.end);
    const toLeasePct = convP.due ? ((convP.toLease / convP.due) * 100).toFixed(2) : '0.00';
    if (!$('rnKpiRow')) return;
    $('rnKpiRow').innerHTML = `
      <div class="card kpi">
        <div class="k">應續約</div>
        <div class="v">${fmt(monthP.due)}<span class="unit"> 件</span></div>
        <div class="s">租約到期應續回案件</div>
      </div>
      <div class="card kpi">
        <div class="k">已完成續約</div>
        <div class="v">${fmt(monthP.done)}<span class="unit"> 件</span></div>
        <div class="s">已生效續約案件數</div>
      </div>
      <div class="card kpi kpi-rate">
        <div class="main">
          <div class="k">當月續約率</div>
          <div class="v">${(monthP.rate * 100).toFixed(2)}<span class="unit"> %</span></div>
          <div class="s">目標 ${Math.round(tgtM * 100)}%　差異 ${pp(gapM)}</div>
        </div>
        <div class="rate-bar" style="--p:${pM}%"><span>${pM.toFixed(1)}%</span></div>
      </div>
      <div class="card kpi kpi-rate">
        <div class="main">
          <div class="k">領先1M續約率</div>
          <div class="v">${(leadP.rate * 100).toFixed(2)}<span class="unit"> %</span></div>
          <div class="s">目標 ${Math.round(tgt1 * 100)}%　差異 ${pp(gap1)}</div>
        </div>
        <div class="rate-bar" style="--p:${p1}%"><span>${p1.toFixed(1)}%</span></div>
      </div>
      <div class="card kpi">
        <div class="k">未續回、提前解約</div>
        <div class="v">${fmt(monthP.miss + monthP.early)}<span class="unit"> 件</span></div>
        <div class="s">未續回 ${fmt(monthP.miss)} 件 ｜ 提前解約 ${fmt(monthP.early)} 件</div>
      </div>
      <div class="card kpi">
        <div class="k">續約轉包租(代轉包)</div>
        <div class="v">${fmt(convP.toLease)}<span class="unit"> 件</span></div>
        <div class="s">代管到期轉包租 ｜ 占 ${toLeasePct}%</div>
      </div>`;
  }
  function renderRnTrend() {
    const metric = state.rnTrendMetric || 'month';
    const g = state.rnTrendGrain || 'month';
    const tgt = rnTgtOf(metric);
    const year = state.end.getFullYear();
    const curM = now.getMonth();
    const metricLab = metric === 'lead1' ? '領先1M續約率' : (metric === 'lead2' ? '領先2M續約率' : '當月續約率');
    if ($('rnTrendTitle')) $('rnTrendTitle').textContent = `全部案件類型 ${metricLab}趨勢圖`;
    if ($('rnTrendMetric')) $('rnTrendMetric').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === metric));
    if ($('rnTrendSeg')) $('rnTrendSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    const lastFull = lastCompleteMonth(now).end;
    const last3 = [1, 2, 3].map(n => {
      const d = new Date(lastFull.getFullYear(), lastFull.getMonth() - n + 1, 1);
      return rnMonthPack(d.getFullYear(), d.getMonth() + 1, metric).rate * 100;
    });
    const pred = last3.reduce((a, b) => a + b, 0) / 3;
    const pctLabel = {
      id: 'rnPtLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        const legendBottom = chart.legend && Number.isFinite(chart.legend.bottom) ? chart.legend.bottom : (chartArea ? chartArea.top : 0);
        const em = 12;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          const isPred = ds.label === '預測值';
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            let below = isPred;
            let y = below ? pt.y + em : pt.y - em;
            if (!below && y < legendBottom + em) { below = true; y = pt.y + em; }
            if (y < legendBottom + em) return;
            ctx.save();
            ctx.fillStyle = ds.borderColor || '#334155';
            ctx.font = '10px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = below ? 'top' : 'bottom';
            ctx.fillText(Number(v).toFixed(1), pt.x, y);
            ctx.restore();
          });
        });
      }
    };
    const tideOnce = {
      id: 'rnTideOnce',
      afterLayout(chart) {
        if (chart.$tideOk) return;
        chart.$tideOk = true;
        requestAnimationFrame(() => { if (charts.rnChartTrend === chart) chart.update('none'); });
      }
    };
    const tideFill = (ctx) => {
      const { chart } = ctx;
      const area = chart.chartArea;
      if (!area) return 'rgba(37,99,235,0.18)';
      const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
      g.addColorStop(0, 'rgba(37,99,235,0.42)');
      g.addColorStop(0.45, 'rgba(96,165,250,0.22)');
      g.addColorStop(1, 'rgba(191,219,254,0.04)');
      return g;
    };
    const lineOpt = (label, data, color, dash, tide) => ({
      label, data, borderColor: color,
      backgroundColor: tide ? tideFill : '#fff',
      tension: .35, pointRadius: 4, fill: tide ? 'origin' : false, spanGaps: true,
      borderDash: dash || [], borderWidth: 2.75,
      pointBackgroundColor: '#fff', pointBorderColor: color, pointBorderWidth: 2
    });
    const yScaleOf = (...series) => {
      const vals = series.flat().filter(v => v != null && isFinite(v));
      if (!vals.length) return { min: 0, max: 100 };
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const pad = Math.max(4, (hi - lo) * 0.18);
      let min = Math.floor((lo - pad) / 10) * 10;
      let max = Math.ceil((hi + pad) / 10) * 10;
      if (max > 100) max = 100;
      if (min < 0) min = 0;
      if (min >= max) min = Math.max(0, max - 10);
      if (max - min < 20) min = Math.max(0, max - 20);
      return { min, max };
    };
    const cleanOptsOf = (ymin, ymax) => ({
      plugins: {
        filler: { propagate: false },
        legend: {
          display: true, position: 'top', align: 'end',
          labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 18, boxHeight: 6, padding: 4, font: { family: 'Arial', size: 11 }, color: '#64748b' }
        }
      },
      clip: false,
      layout: { padding: { top: 4, right: 8, left: 4, bottom: 2 } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: 'Arial', size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: { min: ymin, max: ymax, grid: { color: '#f1f5f9' }, ticks: { callback: v => v + '%', font: { family: 'Arial', size: 10 }, color: '#94a3b8' }, border: { display: false } }
      }
    });
    if (g === 'day' || g === 'week') {
      const days = [];
      for (let d = new Date(state.start); d <= state.end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(new Date(d));
      const buckets = g === 'day'
        ? days.map(d => ({ s: d, e: d, label: (d.getMonth() + 1) + '/' + d.getDate() }))
        : (() => {
            const out = [];
            let i = 0;
            while (i < days.length) {
              const chunk = days.slice(i, i + 7);
              out.push({ s: chunk[0], e: chunk[chunk.length - 1], label: 'W' + (out.length + 1) });
              i += 7;
            }
            return out;
          })();
      const actual = buckets.map(b => rnPackRange(b.s, b.e).rate * 100);
      const yoy = buckets.map(b => rnPackRange(
        new Date(b.s.getFullYear() - 1, b.s.getMonth(), b.s.getDate()),
        new Date(b.e.getFullYear() - 1, b.e.getMonth(), b.e.getDate())
      ).rate * 100);
      if ($('rnTrendNote')) $('rnTrendNote').textContent = (g === 'day' ? '逐日' : '週別') + metricLab + '：依租約迄日落在該段。目標線 ' + Math.round(tgt * 100) + '%。歸屬代管營業處。';
      const tgtLine = buckets.map(() => tgt * 100);
      const yb = yScaleOf(tgtLine, actual, yoy);
      upsert('rnChartTrend', 'line', buckets.map(b => b.label), [
        lineOpt('目標', tgtLine, C_TARGET),
        lineOpt('本年實績', actual, C_ACTUAL, null, true),
        lineOpt('去年同期', yoy, C_YOY)
      ], cleanOptsOf(yb.min, yb.max), [tideOnce, pctLabel]);
      return;
    }
    const labels = Array.from({ length: 12 }, (_, i) => (i + 1) + '月');
    const monthly = labels.map((_, i) => rnMonthPack(year, i + 1, metric));
    const yoyM = labels.map((_, i) => rnMonthPack(year - 1, i + 1, metric));
    const useCum = g === 'year';
    const aData = useCum
      ? labels.map((_, i) => i <= curM
        ? (metric === 'month'
          ? rnPackRange(new Date(year, 0, 1), monthEnd(new Date(year, i, 1))).rate * 100
          : rnMonthPack(year, i + 1, metric).rate * 100)
        : null)
      : monthly.map((s, i) => i <= curM ? s.rate * 100 : null);
    const yData = useCum
      ? labels.map((_, i) => metric === 'month'
        ? rnPackRange(new Date(year - 1, 0, 1), monthEnd(new Date(year - 1, i, 1))).rate * 100
        : rnMonthPack(year - 1, i + 1, metric).rate * 100)
      : yoyM.map(s => s.rate * 100);
    const fData = labels.map((_, i) => {
      if (i < curM) return null;
      if (i === curM) return aData[curM];
      return pred;
    });
    if ($('rnTrendNote')) $('rnTrendNote').textContent = (useCum ? '年度累計' : '月別趨勢') +
      '：' + metricLab + '＝（已續約＋包租有效）／（應續約＋包租應存續）。目標 ' + Math.round(tgt * 100) + '%。領先1M 為查詢月底往後1個月的12個月窗。歸屬代管營業處。';
    const tgtLine = labels.map(() => tgt * 100);
    const yb = yScaleOf(tgtLine, aData, fData, yData);
    upsert('rnChartTrend', 'line', labels, [
      lineOpt('目標', tgtLine, C_TARGET),
      lineOpt('本年各月實績', aData, C_ACTUAL, null, true),
      lineOpt('預測值', fData, C_ACTUAL, [8, 6]),
      lineOpt('去年同期', yData, C_YOY)
    ], cleanOptsOf(yb.min, yb.max), [tideOnce, pctLabel]);
  }
  function renderRnOfficeRankInto(el, start, end, asPanel) {
    if (!el) return;
    const arr = rnOfficeRateList(start, end);
    const max = Math.max(...arr.map(x => x[1]), 0.01);
    const rows = arr.map((x, i) => rankRowHtml(i, x[0], (x[1] / max) * 100, (x[1] * 100).toFixed(1) + '%', rankToneRate(x[1], 0.8, 0.5))).join('')
      || '<div class="empty">無符合條件的資料</div>';
    if (asPanel) {
      const cols = [arr.slice(0, 8), arr.slice(8, 16), arr.slice(16, 24)];
      el.innerHTML = `<h4>單位續約率排行榜</h4>
        <p class="note">依篩選單位轄下代管營業處續約率排名</p>
        <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
          const rate = x[1];
          return rankRowHtml(ci * 8 + i, x[0], (rate / max) * 100, (rate * 100).toFixed(1) + '%', rankToneRate(rate, 0.8, 0.5));
        }).join('')}</div>`).join('') || '<div class="empty">無符合條件的資料</div>'}</div>`;
      return;
    }
    el.innerHTML = rows;
  }
  function renderRnRank() {
    const metric = state.rnTrendMetric || 'month';
    const rg = rnOverviewRange(metric);
    if ($('rnRankTitle')) $('rnRankTitle').textContent = '單位續約率排行榜';
    if ($('rnRankNote')) $('rnRankNote').textContent = '依篩選單位轄下代管營業處續約率排名';
    renderRnOfficeRankInto($('rnRankList'), rg.start, rg.end, false);
  }
  function renderRnMonth() {
    const year = state.end.getFullYear();
    const cur = now.getMonth();
    const ytd = cur + 1;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const pack = months.map(m => ({
      s: rnMonthPack(year, m, 'month'),
      yoy: rnMonthPack(year - 1, m, 'month'),
      prev: m === 1 ? rnMonthPack(year - 1, 12, 'month') : rnMonthPack(year, m - 1, 'month')
    }));
    const ytdS = rnPackRange(new Date(year, 0, 1), monthEnd(new Date(year, ytd - 1, 1)));
    const yrS = rnPackRange(new Date(year, 0, 1), monthEnd(new Date(year, 11, 1)));
    const ytdY = rnPackRange(new Date(year - 1, 0, 1), monthEnd(new Date(year - 1, ytd - 1, 1)));
    const yrY = rnPackRange(new Date(year - 1, 0, 1), monthEnd(new Date(year - 1, 11, 1)));
    const tgt = RENEW_TARGET_RATE;
    const dpp = (a, b) => {
      const n = (a - b) * 100;
      return `<td${n < 0 ? ' class="neg"' : ''}>${n > 0 ? '+' : ''}${n.toFixed(1)}</td>`;
    };
    const curS = pack[cur].s;
    if ($('rnMonthTitle')) $('rnMonthTitle').textContent = '全部案件類型 續約率比較表';
    if ($('rnMonthNote')) $('rnMonthNote').textContent =
      `${cur + 1}月續約率 ${rateTxt(curS.num, curS.den, 1)}（${fmt(curS.num)}／${fmt(curS.den)}），目標 ${Math.round(tgt * 100)}%，差異 ${((curS.rate - tgt) * 100).toFixed(1)}%。`;
    const col = (fn) => months.map((_, i) => fn(pack[i], i)).join('');
    if ($('rnMonthTable')) $('rnMonthTable').innerHTML = `<table class="month-cmp lz-month"><thead><tr><th></th><th>項目</th>${months.map((m, i) => `<th${i === cur ? ' class="cur"' : ''}>${m}月</th>`).join('')}<th>1~${ytd}月</th><th>年度</th></tr></thead><tbody>
      <tr><th rowspan="11">續約</th><td class="item">應續約</td>${col(p => `<td>${fmt(p.s.due)}</td>`)}<td>${fmt(ytdS.due)}</td><td>${fmt(yrS.due)}</td></tr>
      <tr><td class="item">包租應存續案件</td>${col(p => `<td>${fmt(p.s.keep)}</td>`)}<td>${fmt(ytdS.keep)}</td><td>${fmt(yrS.keep)}</td></tr>
      <tr><td class="item">已續約</td>${col(p => `<td>${fmt(p.s.done)}</td>`)}<td>${fmt(ytdS.done)}</td><td>${fmt(yrS.done)}</td></tr>
      <tr><td class="item">包租有效案件</td>${col(p => `<td>${fmt(p.s.valid)}</td>`)}<td>${fmt(ytdS.valid)}</td><td>${fmt(yrS.valid)}</td></tr>
      <tr><td class="item">續約率目標</td>${months.map(() => `<td>${(tgt * 100).toFixed(1)}%</td>`).join('')}<td>${(tgt * 100).toFixed(1)}%</td><td>${(tgt * 100).toFixed(1)}%</td></tr>
      <tr><td class="item">續約率</td>${col(p => `<td>${rateTxt(p.s.num, p.s.den, 1)}</td>`)}<td>${rateTxt(ytdS.num, ytdS.den, 1)}</td><td>${rateTxt(yrS.num, yrS.den, 1)}</td></tr>
      <tr><td class="item">差異%</td>${col(p => dpp(p.s.rate, tgt))}${dpp(ytdS.rate, tgt)}${dpp(yrS.rate, tgt)}</tr>
      <tr class="lz-split"><td class="item">同期續約率</td>${col(p => `<td>${rateTxt(p.yoy.num, p.yoy.den, 1)}</td>`)}<td>${rateTxt(ytdY.num, ytdY.den, 1)}</td><td>${rateTxt(yrY.num, yrY.den, 1)}</td></tr>
      <tr><td class="item">同期比</td>${col(p => dpp(p.s.rate, p.yoy.rate))}${dpp(ytdS.rate, ytdY.rate)}${dpp(yrS.rate, yrY.rate)}</tr>
      <tr><td class="item">上月續約率</td>${col(p => `<td>${rateTxt(p.prev.num, p.prev.den, 1)}</td>`)}${ytd >= 2 ? `<td>${rateTxt(pack[ytd - 2].s.num, pack[ytd - 2].s.den, 1)}</td>` : '<td>—</td>'}<td>—</td></tr>
      <tr><td class="item">差異%</td>${col(p => dpp(p.s.rate, p.prev.rate))}<td>—</td><td>—</td></tr>
    </tbody></table>`;
  }
  function renderRnMap() {
    const rg = rnOverviewRange('month');
    const uni = rnUniverse(rg.start, rg.end);
    const groups = {};
    const put = (r, key) => {
      const city = rnSysCity(r) || cityOfLease(rnContract(r) || r) || normCity(r.city);
      if (!city) return;
      if (!groups[city]) groups[city] = { due: [], keep: [], done: [], valid: [] };
      groups[city][key].push(r);
    };
    uni.dueRows.forEach(r => put(r, 'due'));
    uni.keepRows.forEach(r => put(r, 'keep'));
    uni.doneRows.forEach(r => put(r, 'done'));
    uni.validRows.forEach(r => put(r, 'valid'));
    const rates = {};
    Object.keys(groups).forEach(city => {
      const g = groups[city];
      const den = g.due.length + g.keep.length;
      const num = g.done.length + g.valid.length;
      rates[city] = { n: den, lease: num, rate: den ? num / den : 0 };
    });
    const draw = (features) => {
      features.forEach(f => { if (!rates[f.name]) rates[f.name] = { n: 0, lease: 0, rate: 0 }; });
      const max = Math.max(...features.map(f => (rates[f.name] || {}).rate || 0), 0.01);
      const pts = [];
      features.forEach(f => f.polys.forEach(poly => poly.forEach(ring => ring.forEach(p => pts.push(p)))));
      const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
      const minLon = Math.min(...lons), maxLon = Math.max(...lons);
      const minLat = Math.min(...lats), maxLat = Math.max(...lats);
      const pad = 3, targetH = 220;
      const s = (targetH - pad * 2) / (maxLat - minLat);
      const W = Math.ceil((maxLon - minLon) * s + pad * 2);
      const H = targetH;
      const project = ([lon, lat]) => [pad + (lon - minLon) * s, pad + (maxLat - lat) * s];
      const paths = features.map(f => {
        const sh = rates[f.name] || { n: 0, rate: 0 };
        const fill = !sh.n ? '#d7dee8' : mixBlue(0.28 + 0.72 * (sh.rate / max));
        const d = f.polys.map(poly => poly.map(ring => ringPath(ring, project)).join('')).join('');
        return `<path fill="${fill}" fill-rule="evenodd" d="${d}"><title>${f.name} ${rateTxt(sh.lease || 0, sh.n, 1)}</title></path>`;
      }).join('');
      if ($('rnMap')) $('rnMap').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="營業據點全台續約率">${paths}</svg>`;
      const ranked = CITIES.map(normCity)
        .map(name => [name, rates[name] || { n: 0, lease: 0, rate: 0 }])
        .sort((a, b) => b[1].rate - a[1].rate || a[0].localeCompare(b[0], 'zh-Hant'));
      if ($('rnMapTitle')) $('rnMapTitle').innerHTML = `營業據點全台續約率 <span class="tw-n">｜ ${fmt(CITIES.length)}處</span>`;
      if ($('rnRank')) $('rnRank').innerHTML = ranked.map((x, i) =>
        `<div class="tw-rank-row"><span class="tw-no">${i + 1}</span><span class="city">${x[0]}</span><span class="cnt">${(x[1].rate * 100).toFixed(1)}%</span></div>`
      ).join('');
    };
    loadTwMap().then(draw).catch(() => { if ($('rnMap')) $('rnMap').innerHTML = '<div class="empty">地圖資料載入失敗</div>'; });
  }
  function rnCmpTh(key, label, extra) {
    const on = (state.rnCmpSort || 'rate') === key ? ' sort-on' : '';
    return `<th data-tbl-sort="${key}" class="${extra || ''}${on}">${label}</th>`;
  }
  /* T-263：業務支援管理部底下，所選期間有「營業處＝業務支援管理部但續約縣市無法判定」的件（應續約或包租應存續 > 0）
     → 縣市列最後加「未判定縣市」，讓總計＝各縣市列＋未判定縣市列；沒有資料時不出現。 */
  function rnCmpAddUnknownCity(root, metrics) {
    const node = root && findUnitNode(root, '業務支援管理部');
    if (!node || !Array.isArray(node.kids)) return null;
    if (node.kids.some(k => k.id === SUPPORT_UNKNOWN_CITY_ID)) return null;
    const m = metrics(SUPPORT_UNKNOWN_CITY_ID);
    if (!m || !((m.due || 0) > 0 || (m.keep || 0) > 0)) return null;
    const kid = { id: SUPPORT_UNKNOWN_CITY_ID, name: RN_UNKNOWN_CITY, kids: [], m };
    node.kids.push(kid);
    return kid;
  }
  function renderRnCmp() {
    const grain = state.rnCmpGrain || 'month';
    const y = state.end.getFullYear();
    const start = grain === 'year' ? new Date(y, 0, 1) : state.start;
    const end = grain === 'year' ? new Date(y, 11, 31) : state.end;
    const lastStart = addMonths(start, -1), lastEnd = addMonths(end, -1);
    const yoyStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
    const yoyEnd = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
    const open = new Set(state.rnCmpOpen || []);
    const tgt = RENEW_TARGET_RATE;
    const metrics = (id) => {
      const offices = unitOfficeSet(id);
      const s = rnPackRange(start, end, offices);
      const last = rnPackRange(lastStart, lastEnd, offices);
      const yoy = rnPackRange(yoyStart, yoyEnd, offices);
      const conv = rnConvRange(start, end, offices);
      return {
        due: s.due, keep: s.keep, done: s.done, valid: s.valid,
        n: s.den, num: s.num, rate: s.rate,
        gap: (s.rate - tgt) * 100,
        yoyRate: yoy.rate, lastRate: last.rate,
        yoyPp: (s.rate - yoy.rate) * 100,
        lastPp: (s.rate - last.rate) * 100,
        toLease: conv.toLease || 0,
        yr3: conv.yr3 || 0,
        tgt: tgt * 100
      };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      return { ...node, kids, m: metrics(node.id) };
    };
    const ownerOf = (id, name) => LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.m && (n.m.n || n.m.due || n.m.keep)) || decorate(scopedUnitTree());
    rnCmpAddUnknownCity(root, metrics);
    const sortKey = state.rnCmpSort || '';
    if (sortKey) sortUnitTree(root, n => (sortKey === 'name' ? n.name : (sortKey === 'owner' ? ownerOf(n.id, n.name) : n.m[sortKey])), state.rnCmpDir || 'desc');
    if (!findUnitNode(root, state.rnCmpFocus || '')) state.rnCmpFocus = root.id;
    const focusId = state.rnCmpFocus || root.id;
    const dpp = v => `<span class="${v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${v.toFixed(1)}%</span>`;
    const bar = rate => `<div class="rate-cell"><span class="rate-mini"><i style="width:${Math.max(0, Math.min(100, rate * 100))}%"></i></span><span class="rate-pct">${(rate * 100).toFixed(1)}%</span></div>`;
    const rows = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const pad = 6 + depth * 14;
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-rn-unit="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const m = node.m;
      const on = node.id === focusId ? ' on' : '';
      rows.push(`<tr class="${on}" data-rn-cmp-row="${node.id}">
        <td class="left unit-name" style="padding-left:${pad}px">${tog}<span>${node.name}</span></td>
        <td class="left">${ownerOf(node.id, node.name)}</td>
        <td>${fmt(m.due)}</td><td>${fmt(m.keep)}</td><td>${fmt(m.done)}</td><td>${fmt(m.valid)}</td>
        <td class="col-tgt">${(tgt * 100).toFixed(1)}%</td>
        <td class="rate-h">${bar(m.rate)}</td>
        <td class="col-diff">${dpp(m.gap)}</td>
        <td>${(m.yoyRate * 100).toFixed(1)}%</td><td>${cmpChg(m.rate, m.yoyRate)}</td>
        <td>${(m.lastRate * 100).toFixed(1)}%</td><td>${cmpChg(m.rate, m.lastRate)}</td>
        <td>${fmt(m.toLease)}</td><td>${fmt(m.yr3)}</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    const focusNode = findUnitNode(root, focusId) || root;
    if ($('rnCmpTable')) $('rnCmpTable').innerHTML = `<table class="unit-cmp lz-cmp"><thead><tr>
      ${rnCmpTh('name', '單位')}${rnCmpTh('owner', '擔當者')}${rnCmpTh('due', '應續約')}${rnCmpTh('keep', '包租應存續')}${rnCmpTh('done', '已續約')}${rnCmpTh('valid', '包租有效件')}
      ${rnCmpTh('tgt', '續約率目標', 'col-tgt')}${rnCmpTh('rate', '續約率', 'rate-h')}${rnCmpTh('gap', '差異%', 'col-diff')}
      ${rnCmpTh('yoyRate', '同期續約%')}${rnCmpTh('yoyPp', '同期比')}${rnCmpTh('lastRate', '上月續約%')}${rnCmpTh('lastPp', '上月比')}
      ${rnCmpTh('toLease', '續約代轉包件數')}${rnCmpTh('yr3', '簽三年代管件數')}
    </tr></thead><tbody>${rows.join('')}</tbody></table>`;
    const m = focusNode.m || {};
    const name = focusNode.name || '所選單位';
    if ($('rnCmpJudge')) $('rnCmpJudge').innerHTML = `<h4>智慧分析（${esc(name)}）</h4>
      <p>${esc(`${name}續約率 ${(m.rate * 100).toFixed(1)}%（${fmt(m.num)}／${fmt(m.n)}），目標 ${Math.round(tgt * 100)}%，差異 ${(m.gap > 0 ? '+' : '')}${(m.gap || 0).toFixed(1)}%。`)}</p>
      <p>${esc(`應續約 ${fmt(m.due)}、已續約 ${fmt(m.done)}；包租應存續 ${fmt(m.keep)}、包租有效 ${fmt(m.valid)}。`)}</p>
      <p>${esc(`去年同期 ${(m.yoyRate * 100).toFixed(1)}%，上月 ${(m.lastRate * 100).toFixed(1)}%。續約代轉包 ${fmt(m.toLease || 0)} 件、簽三年代管 ${fmt(m.yr3 || 0)} 件。歸屬代管營業處，案件類型為全部類別。`)}</p>`;
    const kids = (focusNode.kids || []).filter(k => k.m && k.m.n);
    const hi = [...kids].sort((a, b) => b.m.rate - a.m.rate)[0];
    if ($('rnCmpFocusNote')) $('rnCmpFocusNote').innerHTML = `<h4>單位觀察：下層結構</h4>${
      kids.length
        ? `<p>${esc(hi ? `${hi.name}續約率 ${(hi.m.rate * 100).toFixed(1)}%，為下層最高。` : '下層無可比較單位。')}</p>`
        : '<p>所選範圍目前沒有可展開的下層單位，依本列數字判讀即可。</p>'
    }`;
  }
  function renderRnOverview() {
    const paintKey = filterSig() + '|' + iso(state.start) + '|' + iso(state.end) + '|' + (state.rnTrendMetric || 'month') + '|' + (state.rnTrendGrain || 'month') + '|' + (state.rnCmpGrain || 'month');
    if (dashPaint.renew === paintKey) return;
    renderRnKpis();
    const job = ++dashJob;
    const steps = [renderRnTrend, renderRnRank, renderRnMonth, renderRnMap, renderRnCmp, () => { dashPaint.renew = paintKey; }];
    let i = 0;
    const tick = () => {
      if (job !== dashJob) return;
      steps[i++]();
      if (i < steps.length) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function renderRnGrowUnits(y, viewM, metric, isYear, pm, py, filterM, focusId) {
    const note = $('rnGrowUnitNote');
    const box = $('rnGrowUnitTbl');
    if (!box) return;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const mm = months.map(m => ({
      m,
      map: rnBucketOffices(rnMonthPack(y, m, metric)),
      yoyMap: rnBucketOffices(rnMonthPack(y - 1, m, metric))
    }));
    const lastMap = rnBucketOffices(rnMonthPack(py, pm, metric));
    const ytdMaps = mm.filter(x => x.m <= viewM).map(x => x.map);
    const ytdYoyMaps = mm.filter(x => x.m <= viewM).map(x => x.yoyMap);
    const ytdMap = rnMergeMaps(ytdMaps);
    const ytdYoyMap = rnMergeMaps(ytdYoyMaps);
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const set = unitOfficeSet(node.id);
      const monthPacks = mm.map(x => ({
        m: x.m,
        p: rnPackFromMap(x.map, set),
        yoy: rnPackFromMap(x.yoyMap, set)
      }));
      const now = isYear ? rnPackFromMap(ytdMap, set) : monthPacks[viewM - 1].p;
      const last = isYear ? rnPackFromMap(ytdYoyMap, set) : rnPackFromMap(lastMap, set);
      return {
        ...node, kids, months: monthPacks,
        c: {
          due: now.due, keep: now.keep, done: now.done, valid: now.valid,
          wait: Math.max(0, now.due - now.done),
          rate: now.rate, lastRate: last.rate,
          lastPp: (now.rate - last.rate) * 100
        }
      };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && (n.c.due || n.c.keep || n.c.done)) || decorate(scopedUnitTree());
    const sortKey = state.rnGrowTblSort || '';
    if (sortKey) {
      sortUnitTree(root, n => {
        if (sortKey === 'name') return n.name;
        return n.c[sortKey];
      }, state.rnGrowTblDir || 'desc');
    }
    const open = new Set(state.rnGrowOpen || []);
    const monthOpen = new Set(state.rnGrowMonthOpen || []);
    const lastLab = isYear ? '同期比' : '上月比';
    const unitHead = `${tblTh('rnGrow', 'name', '單位／擔當者')}${tblTh('rnGrow', 'due', '應續約')}${tblTh('rnGrow', 'keep', '包應續')}${tblTh('rnGrow', 'done', '已續約')}${tblTh('rnGrow', 'valid', '包有效')}${tblTh('rnGrow', 'wait', '待續約')}${tblTh('rnGrow', 'rate', '續約率')}${tblTh('rnGrow', 'lastPp', lastLab)}`;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-rngu-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const on = node.id === focusId ? ' on' : '';
      const c = node.c;
      html.push(`<tr class="${on}" data-rngu-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td class="v num-hit" data-rngu-months="${node.id}">${fmt(c.due)}</td>
        <td class="v num-hit" data-rngu-months="${node.id}">${fmt(c.keep)}</td>
        <td class="v num-hit" data-rngu-months="${node.id}">${fmt(c.done)}</td>
        <td class="v num-hit" data-rngu-months="${node.id}">${fmt(c.valid)}</td>
        <td class="v num-hit" data-rngu-months="${node.id}">${fmt(c.wait)}</td>
        <td class="v num-hit" data-rngu-months="${node.id}">${(c.rate * 100).toFixed(1)}%</td>
        ${crabTd(crabPpTxt(c.lastPp), crabCls(c.lastPp))}
      </tr>`);
      if (monthOpen.has(node.id)) {
        html.push(`<tr class="crab-mdetail"><td colspan="8"><table class="crab-mini"><thead><tr>
          <th>月</th><th>應續約</th><th>已續約</th><th>待續約</th><th>續約率</th><th>同期比</th>
        </tr></thead><tbody>${node.months.map(x => {
          const yp = (x.p.rate - x.yoy.rate) * 100;
          const wait = Math.max(0, x.p.due - x.p.done);
          return `<tr class="${x.m === viewM ? 'on' : ''}">
            <td>${x.m}月</td><td>${fmt(x.p.due)}</td><td>${fmt(x.p.done)}</td><td>${fmt(wait)}</td>
            <td>${(x.p.rate * 100).toFixed(1)}%</td>
            <td class="${crabCls(yp)}">${crabPpTxt(yp)}</td>
          </tr>`;
        }).join('')}</tbody></table></td></tr>`);
      }
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if (note) {
      note.textContent = isYear
        ? `點選單位展開案件明細，再點一次關閉｜點數字展開月細｜1–${viewM}月對去年1–${viewM}月｜數字為續約件數與續約率`
        : `點選單位展開案件明細，再點一次關閉｜點數字展開月細｜上月為${pm}月｜數字為續約件數與續約率`;
    }
    box.innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>${unitHead}</tr></thead><tbody>${html.join('')}</tbody></table>`;
  }
  function renderRnDash() {
    if ($('page-renew') && $('page-renew').classList.contains('hidden')) return;
    if ($('rnKpiRow')) renderRnOverview();
    if (!$('rnGrowKpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.rnGrowGrain || 'month';
    const metric = state.rnGrowMetric || 'month';
    const isYear = grain === 'year';
    const pick = state.rnGrowPick || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const pm = viewM === 1 ? 12 : viewM - 1;
    const py = viewM === 1 ? y - 1 : y;
    const rocY = y - 1911;
    const tgt = RENEW_TARGET_RATE;
    const metricTgt = rnTgtOf(metric);
    const metricLab = rnMetricFull(metric);
    const qEnd = monthEnd(new Date(y, viewM - 1, 1));
    const tree0 = scopedUnitTree();
    if (!findUnitNode(tree0, state.rnGrowFocus || '')) state.rnGrowFocus = tree0.id || '全公司';
    const focusId = state.rnGrowFocus || tree0.id || '全公司';
    const focusSet = unitOfficeSet(focusId);
    const focusName = (findUnitNode(tree0, focusId) || tree0).name || ddLabel('office');
    const nowP = isYear ? rnPack(y, 1, viewM, focusSet) : rnPack(y, viewM, viewM, focusSet);
    const lastP = isYear ? rnPack(y - 1, 1, viewM, focusSet) : rnPack(py, pm, pm, focusSet);
    const yoyP = isYear ? rnPack(y - 1, 1, viewM, focusSet) : rnPack(y - 1, viewM, viewM, focusSet);
    const ytdP = rnPack(y, 1, viewM, focusSet);
    const monthP = rnPack(y, viewM, viewM, focusSet);
    const lead1w = rnLeadWindow(qEnd, 1);
    const lead2w = rnLeadWindow(qEnd, 2);
    const lead1 = rnPackRange(lead1w.start, lead1w.end, focusSet);
    const lead2 = rnPackRange(lead2w.start, lead2w.end, focusSet);
    const rate = nowP.rate, lastRate = lastP.rate, yoyRate = yoyP.rate, ytdR = ytdP.rate;
    const momPp = (rate - lastRate) * 100;
    const yoyPp = (rate - yoyRate) * 100;
    const gapPp = (rate - tgt) * 100;
    const g1 = (lead1.rate - RENEW_LEAD1_RATE) * 100;
    const g2 = (lead2.rate - RENEW_LEAD2_RATE) * 100;
    const officeLab = ddLabel('office');
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const pctHtml = p => {
      if (p == null || !isFinite(p)) return '—';
      const cls = crabCls(p);
      const t = crabPpTxt(p);
      return cls ? `<span class="${cls}">${t}</span>` : t;
    };
    if ($('rnGrowMetric')) $('rnGrowMetric').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === metric));
    if ($('rnGrowSeg')) $('rnGrowSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('rnGrowStaffBtn')) $('rnGrowStaffBtn').classList.toggle('on', !!state.rnGrowStaffOpen);
    $('rnGrowTitle').textContent = `${rnMetricPrefix(metric)}續約率達成與成長分析`;
    $('rnGrowMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ 全部案件類型 ｜ 代管營業處 ｜ 目前單位：${focusName} ｜ 當月目標 ${(tgt * 100).toFixed(0)}% ｜ 領先1M目標 ${(RENEW_LEAD1_RATE * 100).toFixed(0)}% ｜ 點線切換月份`;
    $('rnGrowKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">${lab}續約率</div>
        <div class="v">${rnPct2(rate)}</div>
        <div class="s">目標${(tgt * 100).toFixed(0)}%（${pctHtml(gapPp)}）</div>
      </div>
      <div class="card kpi tone-blue">
        <div class="k">領先1M</div>
        <div class="v">${(lead1.rate * 100).toFixed(1)}%</div>
        <div class="s">距${(RENEW_LEAD1_RATE * 100).toFixed(0)}%目標（${pctHtml(g1)}）</div>
      </div>
      <div class="card kpi tone-gray">
        <div class="k">領先2M</div>
        <div class="v">${(lead2.rate * 100).toFixed(1)}%</div>
        <div class="s">距${(RENEW_LEAD2_RATE * 100).toFixed(0)}%目標（${pctHtml(g2)}）</div>
      </div>
      <div class="card kpi">
        <div class="k">1–${viewM}月累計續約率</div>
        <div class="v">${(ytdR * 100).toFixed(1)}%</div>
        <div class="s">累計已生效 ${fmt(ytdP.done)}件</div>
      </div>`;
    const cols = [
      { p: monthP, tgt: RENEW_TARGET_RATE },
      { p: lead1, tgt: RENEW_LEAD1_RATE },
      { p: lead2, tgt: RENEW_LEAD2_RATE },
      { p: ytdP, tgt: RENEW_TARGET_RATE }
    ];
    const tdRate = c => `<td>${rnPct2(c.p.rate)}</td>`;
    const tdTgt = c => `<td>${rnPct2(c.tgt)}</td>`;
    const tdGap = c => crabTd(crabPpTxt((c.p.rate - c.tgt) * 100), crabCls((c.p.rate - c.tgt) * 100));
    const tdDen = c => `<td>${fmt(c.p.den)}</td>`;
    const tdNum = c => `<td>${fmt(c.p.num)}</td>`;
    $('rnGrowCmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>
      <th>比較項目</th><th>${viewM}月續約率</th><th>領先1M續約</th><th>領先2M續約</th><th>1–${viewM}月累計續約率</th>
    </tr></thead><tbody>
      <tr class="mark"><td>續約率</td>${cols.map(tdRate).join('')}</tr>
      <tr><td>目標</td>${cols.map(tdTgt).join('')}</tr>
      <tr><td>差異</td>${cols.map(tdGap).join('')}</tr>
      <tr><td>應續約件數</td>${cols.map(tdDen).join('')}</tr>
      <tr><td>已續約件數</td>${cols.map(tdNum).join('')}</tr>
    </tbody></table>`;
    const ytdGap = (tgt - ytdR) * 100;
    $('rnGrowJudge').innerHTML = `<h4>管理結論（${esc(focusName)}）</h4>
      <p>${esc(`${viewM}月續約率${rnPct2(rate)}，${rate < tgt ? `低於目標${Math.abs(gapPp).toFixed(1)}%` : `已達或超過 ${Math.round(tgt * 100)}% 目標`}。`)}</p>
      <p>${esc(`領先1M ${ (lead1.rate * 100).toFixed(1) }%，${g1 < 0 ? `低於目標${Math.abs(g1).toFixed(1)}%` : `已達或超過 ${(RENEW_LEAD1_RATE * 100).toFixed(0)}% 目標`}；領先2M ${(lead2.rate * 100).toFixed(1)}%，${g2 < 0 ? `低於目標${Math.abs(g2).toFixed(1)}%` : `已達或超過 ${(RENEW_LEAD2_RATE * 100).toFixed(0)}% 目標`}。`)}</p>
      <p>${esc(`1–${viewM}月累計${(ytdR * 100).toFixed(1)}%，距${Math.round(tgt * 100)}%目標仍差${Math.abs(ytdGap).toFixed(1)}%。`)}</p>`;
    renderRnGrowUnits(y, viewM, metric, isYear, pm, py, filterM, focusId);
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const packOf = (yy, m) => (isYear && metric === 'month') ? rnPack(yy, 1, m, focusSet) : rnMonthPack(yy, m, metric, focusSet);
    const actual = months.map(m => (m > filterM ? null : packOf(y, m).rate * 100));
    const yoyLine = months.map(m => packOf(y - 1, m).rate * 100);
    const tgtLine = months.map(() => metricTgt * 100);
    const labels = months.map(m => `${m}月`);
    const last3 = months.filter(m => m < filterM && m >= filterM - 3).map(m => packOf(y, m).rate * 100);
    const pred = last3.length ? last3.reduce((s, v) => s + v, 0) / last3.length : null;
    const fData = months.map((_, i) => {
      if (i + 1 < filterM) return null;
      if (i + 1 === filterM) return actual[i];
      return pred;
    });
    const yScaleOf = (...series) => {
      const vals = series.flat().filter(v => v != null && isFinite(v));
      if (!vals.length) return { min: 0, max: 100 };
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const pad = Math.max(4, (hi - lo) * 0.18);
      let min = Math.floor((lo - pad) / 10) * 10;
      let max = Math.ceil((hi + pad) / 10) * 10;
      if (max > 100) max = 100;
      if (min < 0) min = 0;
      if (min >= max) min = Math.max(0, max - 10);
      if (max - min < 20) min = Math.max(0, max - 20);
      return { min, max };
    };
    const yb = yScaleOf(tgtLine, actual, fData, yoyLine);
    $('rnGrowChartTitle').textContent = (isYear && metric === 'month')
      ? `1–${viewM}月累計續約率`
      : `1–12月${metricLab}趨勢`;
    $('rnGrowChartNote').textContent =
      `藍線為${metricLab}、綠線為去年同期、深藍線為目標 ${(metricTgt * 100).toFixed(0)}%；${filterM < 12 ? `${filterM + 1}–12月以近3月均值推估` : '全年已列入'}。點線切換月份。` +
      `領先1M續約率：統計期間 ${slash(lead1w.start)}～${slash(lead1w.end)}。領先2M續約率：統計期間 ${slash(lead2w.start)}～${slash(lead2w.end)}。已續約採查詢當下狀態，不另以完成日期篩選。`;
    const bandPlugin = {
      id: 'rnGrowBand',
      beforeDraw(chart) {
        if (isYear) return;
        const meta = chart.getDatasetMeta(1);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        ctx.save();
        ctx.fillStyle = 'rgba(59,130,246,.07)';
        ctx.fillRect(pt.x - 18, chartArea.top, 36, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'rnGrowLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        const em = 12;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          const isPred = ds.label === '預測值';
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            let below = isPred;
            let yy = below ? pt.y + em : pt.y - em;
            if (!below && chartArea && yy < chartArea.top + 2) { below = true; yy = pt.y + em; }
            ctx.save();
            ctx.fillStyle = ds.borderColor || '#334155';
            ctx.font = '10px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = below ? 'top' : 'bottom';
            ctx.fillText(Number(v).toFixed(1), pt.x, yy);
            ctx.restore();
          });
        });
      }
    };
    const tideFill = (ctx) => {
      const { chart } = ctx;
      const area = chart && chart.chartArea;
      if (!area) return 'rgba(59,130,246,0.18)';
      const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
      g.addColorStop(0, 'rgba(37,99,235,0.42)');
      g.addColorStop(0.45, 'rgba(96,165,250,0.22)');
      g.addColorStop(1, 'rgba(191,219,254,0.04)');
      return g;
    };
    const hide = state.rnGrowHide || {};
    const lineOpt = (label, data, color, dash, tide, hidden) => ({
      label, data, hidden: !!hidden,
      borderColor: color,
      backgroundColor: tide ? tideFill : '#fff',
      tension: .35, pointRadius: 4, pointHoverRadius: 5,
      fill: tide ? 'origin' : false, spanGaps: true,
      borderDash: dash && dash.length ? dash : [],
      borderWidth: 2.75,
      pointBackgroundColor: '#fff',
      pointBorderColor: color,
      pointBorderWidth: 2
    });
    upsert('rnGrowChart', 'line', labels, [
      lineOpt('目標', tgtLine, C_TARGET, null, false, hide['目標']),
      lineOpt('實績', actual, C_ACTUAL, null, true, hide['實績']),
      lineOpt('預測值', fData, C_ACTUAL, [8, 6], false, hide['實績']),
      lineOpt('同期', yoyLine, C_YOY, null, false, hide['同期'])
    ], {
      plugins: { legend: { display: false }, filler: { propagate: false } },
      clip: false,
      layout: { padding: { top: 8, right: 8, left: 4, bottom: 2 } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (!els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state.rnGrowPick = i;
        state.rnGrowGrain = 'month';
        renderRnDash();
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: {
          min: yb.min, max: yb.max, grid: { color: '#f1f5f9' },
          ticks: { font: { size: 10 }, color: '#94a3b8', callback: v => v + '%' },
          border: { display: false }
        }
      }
    }, [bandPlugin, labelPlugin]);
    if ($('rnGrowLegend')) {
      $('rnGrowLegend').querySelectorAll('[data-rngrow-ds]').forEach(b => {
        b.classList.toggle('off', !!hide[b.dataset.rngrowDs]);
      });
    }
    const rankRg = (isYear && metric === 'month')
      ? { start: new Date(y, 0, 1), end: qEnd }
      : rnMetricRange(metric, new Date(y, viewM - 1, 1), qEnd);
    renderRnOfficeRankInto($('rnGrowOffRank'), rankRg.start, rankRg.end, true);
    const fig1 = cachedPool('rnFig1|' + y + '|' + viewM, () => uniqueById(ROWS.filter(r => {
      if (!rnRowScope(r)) return false;
      if (r.ft !== '續約') return false;
      if (!/已生效/.test(r.st || '')) return false;
      const d = rocToDate(r.ls);
      return d && d.getFullYear() === y && d.getMonth() + 1 === viewM;
    }))).length;
    const att = nowP.dueRows.filter(r => /已生效/.test(r.st || '')).length;
    const early = nowP.dueRows.filter(r => /提前解約/.test(r.st || '')).length;
    $('rnGrowAudit').innerHTML = `<h4>資料核對</h4>
      <p>應續約 ${fmt(nowP.due)}、已續約 ${fmt(nowP.done)}、包租應存續 ${fmt(nowP.keep)}、包租有效 ${fmt(nowP.valid)}。契約已生效續約 ${fmt(fig1)} 件（起租日當月，僅供對照）。</p>
      <p>當月續約率＝（已續約＋包租有效）／（應續約＋包租應存續）。應續約：續約明細、包租／轉租／代管、迄日落在統計期間、同一地址不重複；三年包租與轉租同期到期只列應續約。已續約：應續約中狀態含已生效／複審／產編。包租應存續：轉租迄日在期間內且包租三年期間仍跨過該月底（包租尚未到期）；與應續約同一地址不重複。包租有效：包租應存續中，解約日在迄日當月或之後（無解約日亦計）。</p>`;
    renderRnGrowStaff(nowP);
    requestAnimationFrame(() => {
      renderRnConv(true);
      requestAnimationFrame(() => renderRnProg());
    });
  }
  function renderRnGrowStaff(pack) {
    const box = $('rnGrowStaffBox');
    if (!box) return;
    bindStaffBox('rnGrowStaffBox', 'rnGrow');
    box.classList.toggle('hidden', !state.rnGrowStaffOpen);
    if (!state.rnGrowStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'rnGrow') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const tag = (r) => rnCaseTag(r);
    const map = new Map();
    const add = (r, key) => {
      const row = tag(r);
      const name = row.sl || '—';
      const office = row.so || '—';
      const k = office + '\t' + name;
      if (!map.has(k)) map.set(k, { office, name, due: [], keep: [], done: [], valid: [] });
      map.get(k)[key].push(row);
    };
    (pack.dueRows || []).forEach(r => add(r, 'due'));
    (pack.keepRows || []).forEach(r => add(r, 'keep'));
    (pack.doneRows || []).forEach(r => add(r, 'done'));
    (pack.validRows || []).forEach(r => add(r, 'valid'));
    const people = sortStaffPeople([...map.values()].map(p => {
      const due = uniqueById(p.due);
      const keep = uniqueById(p.keep);
      const done = uniqueById(p.done);
      const valid = uniqueById(p.valid);
      const wait = due.filter(r => !rnDoneSt(r.st || r.raw));
      const den = due.length + keep.length;
      const num = done.length + valid.length;
      return {
        office: p.office, name: p.name,
        due: due.length, keep: keep.length, done: done.length, valid: valid.length,
        wait: wait.length, rate: den ? num / den : 0, total: due.length,
        rows: due, dueRows: due, keepRows: keep, doneRows: done, validRows: valid, waitRows: wait
      };
    }), state.rnGrowStaffSort || 'due', state.rnGrowStaffDir || 'desc');
    staffPeople.rnGrow = people;
    const dueN = people.reduce((s, p) => s + p.due, 0);
    box.innerHTML = `
      ${staffHead('續約明細 ｜ 應到期可續約案件')}
      <p class="src-staff-k">應續約 ${fmt(dueN)} 件。點數字展開案件明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office" class="${staffSortMark('rnGrow', 'office')}">代管營業處</th>
        <th data-sort="name" class="${staffSortMark('rnGrow', 'name')}">代管人員</th>
        <th data-sort="due" class="${staffSortMark('rnGrow', 'due')}">應續約</th>
        <th data-sort="keep" class="${staffSortMark('rnGrow', 'keep')}">包租應存續</th>
        <th data-sort="done" class="${staffSortMark('rnGrow', 'done')}">已續約</th>
        <th data-sort="valid" class="${staffSortMark('rnGrow', 'valid')}">包租有效件</th>
        <th data-sort="wait" class="${staffSortMark('rnGrow', 'wait')}">待續約</th>
        <th data-sort="rate" class="${staffSortMark('rnGrow', 'rate')}">續約率</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td><td class="name-hit">${esc(p.name)}</td>
          ${numTd(p.due, 'due')}${numTd(p.keep, 'keep')}${numTd(p.done, 'done')}${numTd(p.valid, 'valid')}${numTd(p.wait, 'wait')}
          <td class="v">${(p.rate * 100).toFixed(1)}%</td>
        </tr>`).join('') || '<tr><td colspan="8">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('rnGrow')}`;
  }
  function renderRnConvRank(el, rankKind, dueRows, toLeaseRows, start, end) {
    if (!el) return;
    const rank = rankKind || 'toLease';
    const tabs = `<div class="rn-rank-tabs" id="rnConvRankSeg">
      <button type="button" data-rk="rate"${rank === 'rate' ? ' class="on"' : ''}>單位續約率排行榜</button>
      <button type="button" data-rk="toLease"${rank === 'toLease' ? ' class="on"' : ''}>續約轉包租(代轉包)件數排行榜</button>
    </div>`;
    if (rank === 'rate') {
      const arr = rnOfficeRateList(start, end);
      const max = Math.max(...arr.map(x => x[1]), 0.01);
      const cols = [arr.slice(0, 8), arr.slice(8, 16), arr.slice(16, 24)];
      el.innerHTML = `${tabs}
        <p class="note">依篩選單位轄下代管營業處續約率排名</p>
        <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
          const rate = x[1];
          return rankRowHtml(ci * 8 + i, x[0], (rate / max) * 100, (rate * 100).toFixed(1) + '%', rankToneRate(rate, 0.8, 0.5));
        }).join('')}</div>`).join('') || '<div class="empty">無符合條件的資料</div>'}</div>`;
      return;
    }
    const arr = rnConvOfficeCounts(toLeaseRows);
    const max = Math.max(...arr.map(x => x[1]), 1);
    const cols = [arr.slice(0, 8), arr.slice(8, 16), arr.slice(16, 24)];
    el.innerHTML = `${tabs}
      <p class="note">依篩選單位轄下代管營業處代轉包件數排名</p>
      <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) => {
        const n = x[1];
        return rankRowHtml(ci * 8 + i, x[0], (n / max) * 100, fmt(n), n >= 5 ? 'cnt-hi' : (n <= 0 ? 'lo' : ''));
      }).join('')}</div>`).join('') || '<div class="empty">無符合條件的資料</div>'}</div>`;
  }
  function renderRnConv(skipProg) {
    if ($('page-renew') && $('page-renew').classList.contains('hidden')) return;
    if (!$('rnConvKpis')) {
      if (!skipProg) renderRnProg();
      return;
    }
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.rnConvGrain || 'month';
    const metric = state.rnConvMetric || 'month';
    const isYear = grain === 'year';
    const pick = state.rnConvPick || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const pm = viewM === 1 ? 12 : viewM - 1;
    const py = viewM === 1 ? y - 1 : y;
    const rocY = y - 1911;
    const tree0 = scopedUnitTree();
    if (!findUnitNode(tree0, state.rnConvFocus || '')) state.rnConvFocus = tree0.id || '全公司';
    const focusId = state.rnConvFocus || tree0.id || '全公司';
    const focusSet = unitOfficeSet(focusId);
    const focusName = (findUnitNode(tree0, focusId) || tree0).name || ddLabel('office');
    const officeLab = ddLabel('office');
    const nowP = rnMergeConvRate(
      rnConvOf(y, isYear ? 1 : viewM, viewM, metric, focusSet),
      rnRateOf(y, isYear ? 1 : viewM, viewM, metric, focusSet)
    );
    const lastP = rnMergeConvRate(
      isYear ? rnConvOf(y - 1, 1, viewM, metric, focusSet) : rnConvOf(py, pm, pm, metric, focusSet),
      isYear ? rnRateOf(y - 1, 1, viewM, metric, focusSet) : rnRateOf(py, pm, pm, metric, focusSet)
    );
    const yoyP = rnMergeConvRate(
      isYear ? rnConvOf(y - 1, 1, viewM, metric, focusSet) : rnConvOf(y - 1, viewM, viewM, metric, focusSet),
      isYear ? rnRateOf(y - 1, 1, viewM, metric, focusSet) : rnRateOf(y - 1, viewM, viewM, metric, focusSet)
    );
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const pctOf = (n, d) => (d ? ((n / d) * 100).toFixed(2) : '0.00');
    if ($('rnConvMetric')) $('rnConvMetric').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === metric));
    if ($('rnConvSeg')) $('rnConvSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('rnConvStaffBtn')) $('rnConvStaffBtn').classList.toggle('on', !!state.rnConvStaffOpen);
    $('rnConvTitle').textContent = `${rnMetricPrefix(metric)}應續租約轉包租案件分析`;
    $('rnConvMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ 包租、轉租、代管 ｜ 租賃地址不重複 ｜ 代管營業處 ｜ 目前單位：${focusName} ｜ 點線切換月份`;
    $('rnConvKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">已續約<span class="kpi-subk">／應續約</span></div>
        <div class="v">${fmt(nowP.num)}／${fmt(nowP.den)}</div>
        <div class="s">已續約＋包有效／應續約＋包應續｜續約率 ${pctOf(nowP.num, nowP.den)}%</div>
      </div>
      <div class="card kpi tone-blue">
        <div class="k">續約轉包租(代轉包)</div>
        <div class="v">${fmt(nowP.toLease)}<span class="unit"> 件</span></div>
        <div class="s">代管到期轉包租 ｜ 占 ${pctOf(nowP.toLease, nowP.due)}%</div>
      </div>
      <div class="card kpi tone-red">
        <div class="k">續約轉代管(包轉代)</div>
        <div class="v">${fmt(nowP.toMgmt)}<span class="unit"> 件</span></div>
        <div class="s">包租到期轉代管 ｜ 占 ${pctOf(nowP.toMgmt, nowP.due)}%</div>
      </div>
      <div class="card kpi">
        <div class="k">簽三年代管件數</div>
        <div class="v">${fmt(nowP.yr3)}<span class="unit"> 件</span></div>
        <div class="s">占應續約 ${pctOf(nowP.yr3, nowP.due)}%</div>
      </div>`;
    const dash = '—';
    const numTdCmp = (n, id, src) => `<td class="num-hit" data-rncc-case="${esc(id)}" data-rncc-src="${src}">${fmt(n)}</td>`;
    const countCells = (id, a, b, c) => {
      const d = a - b, yp = c ? (a - c) / c * 100 : null;
      return `${numTdCmp(a, id, 'now')}${numTdCmp(b, id, 'last')}
        ${crabTd(crabSigned(d), crabCls(d))}
        ${crabTd(crabMomTxt(a, b), crabCls(d))}
        ${numTdCmp(c, id, 'yoy')}${crabTd(c ? crabPpTxt(yp) : dash, crabCls(yp))}`;
    };
    const yCells = (id, a, c) => {
      const d = a - c, yp = c ? (a - c) / c * 100 : null;
      return `${numTdCmp(a, id, 'now')}
        ${crabTd(crabSigned(d), crabCls(d))}
        ${numTdCmp(c, id, 'yoy')}${crabTd(c ? crabPpTxt(yp) : dash, crabCls(yp))}`;
    };
    const rateTxt = v => `${((Number(v) || 0) * 100).toFixed(1)}%`;
    const rateCells = (a, b, c) => {
      const d = (a - b) * 100, yp = (a - c) * 100;
      return `<td>${rateTxt(a)}</td><td>${rateTxt(b)}</td>
        ${crabTd(crabPpTxt(d), crabCls(d))}
        ${crabTd(crabPpTxt(d), crabCls(d))}
        <td>${rateTxt(c)}</td>${crabTd(c ? crabPpTxt(yp) : dash, crabCls(yp))}`;
    };
    const yRateCells = (a, c) => {
      const d = (a - c) * 100;
      return `<td>${rateTxt(a)}</td>${crabTd(crabPpTxt(d), crabCls(d))}<td>${rateTxt(c)}</td>${crabTd(c ? crabPpTxt(d) : dash, crabCls(d))}`;
    };
    const cmpDefs = [
      { id: 'den', lab: '應續約+包應續', val: p => p.den, rows: p => (p.rnDueRows || []).concat(p.keepRows || []) },
      { id: 'num', lab: '已續約+包有效', val: p => p.num, rows: p => (p.rnDoneRows || []).concat(p.validRows || []) },
      { id: 'rate', lab: '續約率', val: p => p.rnRate, kind: 'rate', rows: () => [] },
      { id: 'toLease', lab: '續約轉包租(代轉包)', val: p => p.toLease, rows: p => p.toLeaseRows },
      { id: 'toMgmt', lab: '續約轉代管(包轉代)', val: p => p.toMgmt, rows: p => p.toMgmtRows },
      { id: 'yr3', lab: '簽三年代管件數', val: p => p.yr3, rows: p => p.yr3Rows }
    ];
    const cmpFocus = state.rnConvCmpFocus || 'toLease';
    const cmpRows = cmpDefs.map(d => {
      const cells = d.kind === 'rate'
        ? (isYear ? yRateCells(d.val(nowP), d.val(yoyP)) : rateCells(d.val(nowP), d.val(lastP), d.val(yoyP)))
        : (isYear ? yCells(d.id, d.val(nowP), d.val(yoyP)) : countCells(d.id, d.val(nowP), d.val(lastP), d.val(yoyP)));
      return `<tr class="${d.id === cmpFocus ? 'mark' : ''}" data-rncc-id="${d.id}">
      <td>${esc(d.lab)}</td>
      ${cells}
    </tr>`;
    }).join('');
    const caseInfo = state.rnConvCmpCase;
    const caseDef = caseInfo ? cmpDefs.find(d => d.id === caseInfo.id) : null;
    const caseP = caseInfo && caseInfo.src === 'last' ? lastP : (caseInfo && caseInfo.src === 'yoy' ? yoyP : nowP);
    const caseRows = caseDef ? (caseDef.rows(caseP) || []) : [];
    const caseSrcLab = !caseInfo ? '' : (caseInfo.src === 'last' ? `${pm}月` : (caseInfo.src === 'yoy' ? '同期' : (isYear ? `1–${viewM}月` : `${viewM}月`)));
    const caseHtml = caseDef ? `<div class="staff-case">
      <div class="staff-case-head">
        <h4>${esc(focusName)}｜${esc(caseDef.lab)}　${esc(caseSrcLab)}　案件明細　共${fmt(caseRows.length)}筆</h4>
        <button type="button" class="tool-btn close-btn" data-close-rncc-case>關閉</button>
      </div>
      <div class="staff-case-scroll">${caseRowsHtml(caseRows)}</div>
    </div>` : '';
    $('rnConvCmpTbl').innerHTML = (isYear
      ? `<table class="crab-tbl"><thead><tr><th>比較項目</th><th>1–${viewM}月</th><th>累計差異</th><th>同期1–${viewM}月</th><th>同期比</th></tr></thead><tbody>${cmpRows}</tbody></table>`
      : `<table class="crab-tbl"><thead><tr><th>比較項目</th><th>${viewM}月</th><th>${pm}月</th><th>差異</th><th>上月比</th><th>同期</th><th>同期比</th></tr></thead><tbody>${cmpRows}</tbody></table>`) + caseHtml;
    $('rnConvJudge').innerHTML = `<h4>管理結論（${esc(focusName)}）</h4>
      <p>${esc(`${lab}應續約＋包應續 ${fmt(nowP.den)} 件，已續約＋包有效 ${fmt(nowP.num)} 件，續約率 ${rnPct2(nowP.rnRate)}。`)}</p>
      <p>${esc(`代管到期轉包租 ${fmt(nowP.toLease)} 件，占應續約 ${pctOf(nowP.toLease, nowP.due)}%；包租到期轉代管 ${fmt(nowP.toMgmt)} 件，占應續約 ${pctOf(nowP.toMgmt, nowP.due)}%。`)}</p>
      <p>${esc(`三年代管 ${fmt(nowP.yr3)} 件（包租到期改三年或代管一年改三年），占應續約 ${pctOf(nowP.yr3, nowP.due)}%。較${isYear ? '去年同期' : pm + '月'}代轉包 ${nowP.toLease - lastP.toLease >= 0 ? '增' : '減'}${fmt(Math.abs(nowP.toLease - lastP.toLease))} 件，包轉代 ${nowP.toMgmt - lastP.toMgmt >= 0 ? '增' : '減'}${fmt(Math.abs(nowP.toMgmt - lastP.toMgmt))} 件。`)}</p>`;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const monthP = months.map(m => {
      if (m > filterM) return { toLease: null, toMgmt: null, yr3: null };
      return isYear ? rnConvOf(y, 1, m, metric, focusSet) : rnMonthConv(y, m, metric, focusSet);
    });
    const leaseD = monthP.map(p => p.toLease);
    const mgmtD = monthP.map(p => p.toMgmt);
    const yr3D = monthP.map(p => p.yr3);
    const labels = months.map(m => `${m}月`);
    const hide = state.rnConvHide || {};
    $('rnConvChartTitle').textContent = isYear ? `1–${viewM}月累計案件結構` : '1–12月案件結構';
    $('rnConvChartNote').textContent = `柱為代轉包、包轉代、三年代管堆疊；數字為件數。應續約＝包租、轉租、代管（地址不重複）。代轉包＝代管到期轉包租；包轉代＝包租到期轉代管；三年代管＝包租到期改三年或代管一年改三年。${filterM < 12 ? `${filterM + 1}–12月尚未列入。` : ''}點柱切換月份。`;
    const bandPlugin = {
      id: 'rnConvBand',
      beforeDraw(chart) {
        if (isYear) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        ctx.save();
        ctx.fillStyle = 'rgba(59,130,246,.07)';
        ctx.fillRect(pt.x - (bw + 10) / 2, chartArea.top, bw + 10, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'rnConvLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            const base = pt.base != null ? pt.base : chartArea.bottom;
            const h = Math.abs(base - pt.y);
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            if (h > 14 && v) {
              ctx.fillStyle = (ds.label === '三年代管' || ds.label === '包轉代') ? '#1e3a5f' : '#fff';
              ctx.textBaseline = 'middle';
              ctx.fillText(fmt(Math.round(v)), pt.x, (pt.y + base) / 2);
            }
            ctx.restore();
          });
        });
        monthP.forEach((p, i) => {
          if (p.toLease == null) return;
          const tot = (hide['代轉包'] ? 0 : (p.toLease || 0)) + (hide['包轉代'] ? 0 : (p.toMgmt || 0)) + (hide['三年代管'] ? 0 : (p.yr3 || 0));
          const topDs = [...chart.data.datasets].reverse().find((ds, idx) => {
            const di = chart.data.datasets.length - 1 - idx;
            return chart.isDatasetVisible(di) && (ds.data[i] || 0) >= 0;
          });
          const di = chart.data.datasets.indexOf(topDs);
          const meta = di >= 0 ? chart.getDatasetMeta(di) : null;
          const pt = meta && meta.data[i];
          if (!pt || tot == null) return;
          ctx.save();
          ctx.fillStyle = '#1e3a5f';
          ctx.font = '10px Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(fmt(tot), pt.x, pt.y - 4);
          ctx.restore();
        });
      }
    };
    upsert('rnConvChart', 'bar', labels, [
      { label: '代轉包', data: leaseD, hidden: !!hide['代轉包'], backgroundColor: '#1e4a7a', stack: 's', borderRadius: 0, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '包轉代', data: mgmtD, hidden: !!hide['包轉代'], backgroundColor: '#93c5fd', stack: 's', barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '三年代管', data: yr3D, hidden: !!hide['三年代管'], backgroundColor: '#facc15', stack: 's', borderRadius: { topLeft: 3, topRight: 3, bottomLeft: 0, bottomRight: 0 }, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 }
    ], {
      clip: false,
      layout: { padding: { top: 18, right: 8, left: 4, bottom: 2 } },
      plugins: { legend: { display: false } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (!els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state.rnConvPick = i;
        state.rnConvGrain = 'month';
        renderRnConv();
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: { stacked: true, beginAtZero: true, grace: '18%', grid: { color: '#f1f5f9' }, ticks: { font: { size: 10 }, color: '#94a3b8' }, border: { display: false } }
      }
    }, [bandPlugin, labelPlugin]);
    if ($('rnConvLegend')) {
      $('rnConvLegend').querySelectorAll('[data-rnc-ds]').forEach(b => b.classList.toggle('off', !!hide[b.dataset.rncDs]));
    }
    const rankRg = (isYear && metric === 'month')
      ? { start: new Date(y, 0, 1), end: monthEnd(new Date(y, viewM - 1, 1)) }
      : rnMetricRange(metric, new Date(y, viewM - 1, 1), monthEnd(new Date(y, viewM - 1, 1)));
    renderRnConvRank($('rnConvOffRank'), state.rnConvRank, nowP.dueRows, nowP.toLeaseRows, rankRg.start, rankRg.end);
    renderRnConvUnits(y, viewM, metric, isYear, pm, py, filterM, focusId);
    renderRnConvStaff(nowP, focusName);
    if (!skipProg) renderRnProg();
  }
  function renderRnConvUnits(y, viewM, metric, isYear, pm, py, filterM, focusId) {
    const note = $('rnConvUnitNote');
    const box = $('rnConvUnitTbl');
    if (!box) return;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const snapOf = (yy, m) => {
      const q1 = new Date(yy, m - 1, 1);
      const rg = rnMetricRange(metric, q1, monthEnd(q1));
      return rnConvSnap(rg.start, rg.end);
    };
    const rateOfM = (yy, m) => rnMonthPack(yy, m, metric, null);
    const mm = months.map(m => ({ m, map: snapOf(y, m), yoyMap: snapOf(y - 1, m), rate: rateOfM(y, m), yoyRate: rateOfM(y - 1, m) }));
    const lastRateAll = rnMonthPack(py, pm, metric, null);
    const ytdMaps = mm.filter(x => x.m <= viewM).map(x => x.map);
    const ytdYoyMaps = mm.filter(x => x.m <= viewM).map(x => x.yoyMap);
    const ytdMap = (metric === 'month')
      ? rnConvSnap(new Date(y, 0, 1), monthEnd(new Date(y, viewM - 1, 1)))
      : rnConvMergeOfficeMaps(ytdMaps);
    const ytdYoyMap = (metric === 'month')
      ? rnConvSnap(new Date(y - 1, 0, 1), monthEnd(new Date(y - 1, viewM - 1, 1)))
      : rnConvMergeOfficeMaps(ytdYoyMaps);
    const ytdRateAll = rnRateOf(y, 1, viewM, metric, null);
    const ytdYoyRateAll = rnRateOf(y - 1, 1, viewM, metric, null);
    const rateForSet = (pack, set) => {
      if (!set) return pack;
      const hit = r => officeSetHasRow(set, rnScopeTag(r), rnMgmtOffice(r));
      return rnFinishPack((pack.dueRows || []).filter(hit), (pack.keepRows || []).filter(hit), (pack.validRows || []).filter(hit));
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const set = unitOfficeSet(node.id);
      const monthPacks = mm.map(x => {
        const conv = rnConvFromMap(x.map, set);
        const rate = rateForSet(x.rate, set);
        return {
          m: x.m,
          p: conv,
          rate,
          yoy: rnConvFromMap(x.yoyMap, set),
          yoyRate: rateForSet(x.yoyRate, set)
        };
      });
      const nowC = isYear ? rnConvFromMap(ytdMap, set) : monthPacks[viewM - 1].p;
      const nowR = isYear ? rateForSet(ytdRateAll, set) : monthPacks[viewM - 1].rate;
      const lastR = isYear ? rateForSet(ytdYoyRateAll, set) : rateForSet(lastRateAll, set);
      return {
        ...node, kids, months: monthPacks,
        c: {
          due: nowR.den, done: nowR.num, rate: nowR.rate,
          toLease: nowC.toLease, toMgmt: nowC.toMgmt, yr3: nowC.yr3,
          lastPp: (nowR.rate - lastR.rate) * 100
        }
      };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && (n.c.due || n.c.done || n.c.toLease || n.c.toMgmt || n.c.yr3)) || decorate(scopedUnitTree());
    const sortKey = state.rnConvTblSort || '';
    if (sortKey) {
      sortUnitTree(root, n => (sortKey === 'name' ? n.name : n.c[sortKey]), state.rnConvTblDir || 'desc');
    }
    const open = new Set(state.rnConvOpen || []);
    const monthOpen = new Set(state.rnConvMonthOpen || []);
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-rnc-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const c = node.c;
      html.push(`<tr class="${node.id === focusId ? ' on' : ''}" data-rnc-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td class="v num-hit" data-rnc-months="${node.id}">${fmt(c.due)}</td>
        <td class="v num-hit" data-rnc-months="${node.id}">${fmt(c.done)}</td>
        <td class="v num-hit" data-rnc-months="${node.id}">${(c.rate * 100).toFixed(1)}%</td>
        <td class="v num-hit" data-rnc-months="${node.id}">${fmt(c.toLease)}</td>
        <td class="v num-hit" data-rnc-months="${node.id}">${fmt(c.toMgmt)}</td>
        <td class="v num-hit" data-rnc-months="${node.id}">${fmt(c.yr3)}</td>
      </tr>`);
      if (monthOpen.has(node.id)) {
        html.push(`<tr class="crab-mdetail"><td colspan="7"><table class="crab-mini"><thead><tr>
          <th>月</th><th>應續約+包應續</th><th>已續約+包有效</th><th>續約率</th><th>代轉包</th><th>包轉代</th><th>三年代管</th>
        </tr></thead><tbody>${node.months.map(x => `<tr class="${x.m === viewM ? 'on' : ''}">
            <td>${x.m}月</td><td>${fmt(x.rate.den)}</td><td>${fmt(x.rate.num)}</td>
            <td>${(x.rate.rate * 100).toFixed(1)}%</td>
            <td>${fmt(x.p.toLease)}</td><td>${fmt(x.p.toMgmt)}</td><td>${fmt(x.p.yr3)}</td>
          </tr>`).join('')}</tbody></table></td></tr>`);
      }
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if (note) note.textContent = `點選單位展開案件明細，再點一次關閉｜上月為${pm}月｜數字為簽約執行件數`;
    box.innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('rnConv', 'name', '單位／擔當者')}${tblTh('rnConv', 'due', '應續約+包應續')}${tblTh('rnConv', 'done', '已續約+包有效')}${tblTh('rnConv', 'rate', '續約率')}${tblTh('rnConv', 'toLease', '續約代轉包')}${tblTh('rnConv', 'toMgmt', '續約包轉代')}${tblTh('rnConv', 'yr3', '三年代管')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;
  }
  function renderRnConvStaff(pack, scopeName) {
    const box = $('rnConvStaffBox');
    if (!box) return;
    bindStaffBox('rnConvStaffBox', 'rnConv');
    box.classList.toggle('hidden', !state.rnConvStaffOpen);
    if (!state.rnConvStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'rnConv') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const due = uniqueById((pack.rnDueRows || pack.dueRows || []).concat(pack.keepRows || []));
    const done = uniqueById((pack.rnDoneRows || pack.doneRows || []).concat(pack.validRows || []));
    const toLease = uniqueById(pack.toLeaseRows || []);
    const toMgmt = uniqueById(pack.toMgmtRows || []);
    const yr3 = uniqueById(pack.yr3Rows || []);
    const all = uniqueById(due.concat(done, toLease, toMgmt, yr3));
    const bands = [
      { id: 'all', lab: '全部', rows: all, tone: '' },
      { id: 'due', lab: '應續約+包應續', rows: due, tone: 'b30' },
      { id: 'done', lab: '已續約+包有效', rows: done, tone: 'b17' },
      { id: 'toLease', lab: '代轉包', rows: toLease, tone: 'b814' },
      { id: 'toMgmt', lab: '包轉代', rows: toMgmt, tone: 'b1529' },
      { id: 'yr3', lab: '簽三年代管', rows: yr3, tone: 'b814' }
    ];
    const bandId = bands.some(b => b.id === state.rnConvCaseBand) ? state.rnConvCaseBand : 'due';
    state.rnConvCaseBand = bandId;
    const band = bands.find(b => b.id === bandId) || bands[1];
    const agentName = (r) => String(rnMgmtAgent(r) || r.eu || r.ag || r.sl || '').trim();
    const agents = [...new Set(all.map(agentName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    if (state.rnConvCaseAgent && !agents.includes(state.rnConvCaseAgent)) state.rnConvCaseAgent = '';
    const agent = String(state.rnConvCaseAgent || '').trim();
    const q = String(state.rnConvCaseQ || '').trim().toLowerCase();
    const tagged = (band.rows || []).map(r => rnCaseTag(r));
    const rows = tagged.filter(r => {
      const sl = agentName(r);
      if (agent && sl !== agent) return false;
      if (!q) return true;
      const so = String(rnMgmtOffice(r) || r.so || '').toLowerCase();
      const tn = String(r.tn || r.ln || '').toLowerCase();
      return sl.toLowerCase().includes(q) || so.includes(q) || tn.includes(q);
    });
    staffPeople.rnConv = [];
    box.innerHTML = `
      <div class="staff-case-head">
        <h4>${esc(scopeName || '')} ｜ ${esc(band.lab)}　業務案件明細　共${fmt(rows.length)}筆</h4>
        <select class="ar-case-q ar-case-agent" data-rnconv-case-agent>
          <option value="">全部業務</option>
          ${agents.map(n => `<option value="${esc(n)}"${n === agent ? ' selected' : ''}>${esc(n)}</option>`).join('')}
        </select>
        <input type="search" class="ar-case-q" data-rnconv-case-q placeholder="搜尋姓名" value="${esc(state.rnConvCaseQ || '')}" autocomplete="off" />
        <div class="seg" id="rnConvCaseSeg">
          ${bands.map(b => `<button type="button" data-rnconv-band="${b.id}" class="${b.id === bandId ? 'on' : ''}">${esc(b.lab)}</button>`).join('')}
        </div>
        <button type="button" class="snap-btn snap-btn-inline" data-rnconv-snap title="複製此區塊圖片，可貼到 PowerPoint">擷取</button>
        <button type="button" class="tool-btn close-btn" data-close-staff>關閉</button>
      </div>
      <div class="staff-case-scroll">${caseRowsHtml(rows)}</div>`;
  }
  function renderRnProg() {
    if ($('page-renew') && $('page-renew').classList.contains('hidden')) return;
    if (!$('rnProgKpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.rnProgGrain || 'month';
    const metric = state.rnProgMetric || 'month';
    const isYear = grain === 'year';
    const pick = state.rnProgPick || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const pm = viewM === 1 ? 12 : viewM - 1;
    const py = viewM === 1 ? y - 1 : y;
    const rocY = y - 1911;
    const tree0 = scopedUnitTree();
    if (!findUnitNode(tree0, state.rnProgFocus || '')) state.rnProgFocus = tree0.id || '全公司';
    const focusId = state.rnProgFocus || tree0.id || '全公司';
    const focusSet = unitOfficeSet(focusId);
    const focusName = (findUnitNode(tree0, focusId) || tree0).name || ddLabel('office');
    const officeLab = ddLabel('office');
    const rowsNow = isYear ? uniqueById(Array.from({ length: viewM }, (_, i) => rnProgRowsOf(y, i + 1, metric, focusSet)).flat()) : rnProgRowsOf(y, viewM, metric, focusSet);
    const rowsLast = isYear
      ? uniqueById(Array.from({ length: viewM }, (_, i) => rnProgRowsOf(y - 1, i + 1, metric, focusSet)).flat())
      : rnProgRowsOf(py, pm, metric, focusSet);
    const rowsYoy = isYear
      ? uniqueById(Array.from({ length: viewM }, (_, i) => rnProgRowsOf(y - 1, i + 1, metric, focusSet)).flat())
      : rnProgRowsOf(y - 1, viewM, metric, focusSet);
    const nowT = rnProgTally(rowsNow);
    const lastT = rnProgTally(rowsLast);
    const yoyT = rnProgTally(rowsYoy);
    const den = Math.max(nowT.n, 1);
    const pctOf = (n) => ((n / den) * 100).toFixed(1) + '%';
    const packNow = isYear ? rnPack(y, 1, viewM, focusSet) : rnMonthPack(y, viewM, metric, focusSet);
    const tgt = rnTgtOf(metric);
    const gap = (packNow.rate - tgt) * 100;
    const pp = (n) => `<span class="${n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${n.toFixed(1)}%</span>`;
    const rateLab = isYear ? `1–${viewM}月續約率` : rnMetricFull(metric);
    if ($('rnProgMetric')) $('rnProgMetric').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === metric));
    if ($('rnProgSeg')) $('rnProgSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('rnProgStaffBtn')) $('rnProgStaffBtn').classList.toggle('on', !!state.rnProgStaffOpen);
    $('rnProgTitle').textContent = `${rnMetricPrefix(metric)}續約執行進度分析`;
    const dueN = (packNow.dueRows || []).length;
    const effN = (packNow.dueRows || []).filter(r => rnEffSt(r.st)).length;
    $('rnProgMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ 全部案件類型 ｜ 代管營業處 ｜ 目前單位：${focusName} ｜ 點線切換月份`;
    $('rnProgKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">應續約</div>
        <div class="v">${fmt(dueN)}<span class="unit"> 件</span></div>
        <div class="s">租約到期應續回案件</div>
      </div>
      <div class="card kpi">
        <div class="k">已續約</div>
        <div class="v">${fmt(effN)}<span class="unit"> 件</span></div>
        <div class="s">已生效續約件數</div>
      </div>
      <div class="card kpi">
        <div class="k">${rateLab}</div>
        <div class="v">${(packNow.rate * 100).toFixed(2)}<span class="unit"> %</span></div>
        <div class="s">目標 ${Math.round(tgt * 100)}%　差異 ${pp(gap)}</div>
      </div>
      <div class="card kpi tone-red">
        <div class="k">未續回總件數</div>
        <div class="v">${fmt(nowT.fail)}<span class="unit"> 件</span></div>
        <div class="s">到期未續 ${fmt(nowT.miss)} ｜ 提前解約 ${fmt(nowT.early)}</div>
      </div>`;
    const dash = '—';
    const cmpOpen = new Set(state.rnProgCmpOpen || []);
    const cmpFocus = state.rnProgCmpFocus || 'work';
    const numTdCmp = (n, id, src) => `<td class="num-hit" data-rnpc-case="${esc(id)}" data-rnpc-src="${src}">${fmt(n)}</td>`;
    const countCells = (id, a, b, c) => {
      const d = a - b, yp = c ? (a - c) / c * 100 : null;
      return `${numTdCmp(a, id, 'now')}${numTdCmp(b, id, 'last')}
        ${crabTd(crabSigned(d), crabCls(d))}
        ${crabTd(crabMomTxt(a, b), crabCls(d))}
        ${numTdCmp(c, id, 'yoy')}${crabTd(c ? crabPpTxt(yp) : dash, crabCls(yp))}`;
    };
    const yCells = (id, a, c) => {
      const d = a - c, yp = c ? (a - c) / c * 100 : null;
      return `${numTdCmp(a, id, 'now')}
        ${crabTd(crabSigned(d), crabCls(d))}
        ${numTdCmp(c, id, 'yoy')}${crabTd(c ? crabPpTxt(yp) : dash, crabCls(yp))}`;
    };
    const cmpRows = [];
    const walkCmp = (node, depth) => {
      const kids = node.kids || [];
      const hasKids = kids.length > 0;
      const isOpen = cmpOpen.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-rnpc-open="${esc(node.id)}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const a = node.val(nowT) || 0;
      const b = node.val(lastT) || 0;
      const c = node.val(yoyT) || 0;
      const cls = [node.id === cmpFocus ? 'on' : '', hasKids ? 'rn-cmp-exp' : ''].filter(Boolean).join(' ');
      cmpRows.push(`<tr class="${cls}" data-rnpc-id="${esc(node.id)}">
        <td class="unit-name" style="padding-left:${6 + depth * 14}px">${tog}<span>${esc(node.lab)}</span></td>
        ${isYear ? yCells(node.id, a, c) : countCells(node.id, a, b, c)}
      </tr>`);
      if (hasKids && isOpen) kids.forEach(k => walkCmp(k, depth + 1));
    };
    RN_PROG_CMP.forEach(n => walkCmp(n, 0));
    const caseInfo = state.rnProgCmpCase;
    const caseNode = caseInfo ? rnProgFindCmp(caseInfo.id) : null;
    const caseT = caseInfo && caseInfo.src === 'last' ? lastT : (caseInfo && caseInfo.src === 'yoy' ? yoyT : nowT);
    const caseRows = caseNode && caseNode.rows ? caseNode.rows(caseT) : [];
    const caseSrcLab = !caseInfo ? '' : (caseInfo.src === 'last' ? `${pm}月` : (caseInfo.src === 'yoy' ? '同期' : (isYear ? `1–${viewM}月` : `${viewM}月`)));
    const caseHtml = caseNode ? `<div class="staff-case">
      <div class="staff-case-head">
        <h4>${esc(focusName)}｜${esc(caseNode.lab)}　${esc(caseSrcLab)}　案件明細　共${fmt(caseRows.length)}筆</h4>
        <button type="button" class="tool-btn close-btn" data-close-rnpc-case>關閉</button>
      </div>
      <div class="staff-case-scroll">${caseRowsHtml(caseRows)}</div>
    </div>` : '';
    $('rnProgCmpTbl').innerHTML = (isYear
      ? `<table class="crab-tbl"><thead><tr><th>比較項目</th><th>1–${viewM}月</th><th>累計差異</th><th>同期1–${viewM}月</th><th>同期比</th></tr></thead><tbody>
          ${cmpRows.join('')}
        </tbody></table>`
      : `<table class="crab-tbl"><thead><tr><th>比較項目</th><th>${viewM}月</th><th>${pm}月</th><th>差異</th><th>上月比</th><th>同期</th><th>同期比</th></tr></thead><tbody>
          ${cmpRows.join('')}
        </tbody></table>`) + caseHtml;
    $('rnProgJudge').innerHTML = `<h4>管理結論（${esc(focusName)}）</h4>
      <p>${esc(`${viewM}月續約作業進行中 ${fmt(nowT.work)} 件（審件中 ${fmt(nowT.review)}、已派案 ${fmt(nowT.assign)}、未派案 ${fmt(nowT.unassign)}）。`)}</p>
      <p>${esc(`到期未續約 ${fmt(nowT.miss)} 件、提前解約 ${fmt(nowT.early)} 件，未續回總件數 ${fmt(nowT.fail)} 件，占結構 ${pctOf(nowT.fail)}。`)}</p>
      <p>${esc(`較${isYear ? '去年同期' : pm + '月'}進行中 ${nowT.work - lastT.work >= 0 ? '增' : '減'}${fmt(Math.abs(nowT.work - lastT.work))} 件，未續回 ${nowT.fail - lastT.fail >= 0 ? '增' : '減'}${fmt(Math.abs(nowT.fail - lastT.fail))} 件。`)}</p>`;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const monthTally = months.map(m => {
      if (m > filterM) return { work: null, miss: null, early: null };
      const rows = (isYear
        ? uniqueById(Array.from({ length: m }, (_, i) => rnProgRowsOf(y, i + 1, metric, focusSet)).flat())
        : rnProgRowsOf(y, m, metric, focusSet));
      return rnProgTally(rows);
    });
    const workD = monthTally.map(t => t.work);
    const missD = monthTally.map(t => t.miss);
    const earlyD = monthTally.map(t => t.early);
    const labels = months.map(m => `${m}月`);
    const hide = state.rnProgHide || {};
    $('rnProgChartTitle').textContent = isYear ? `1–${viewM}月累計案件結構` : '1–12月案件結構';
    $('rnProgChartNote').textContent = `柱為續約作業進行中、到期未續約、提前解約堆疊；數字為件數。結構＝應續約＋包租應存續。${filterM < 12 ? `${filterM + 1}–12月尚未列入。` : ''}點柱切換月份。`;
    const bandPlugin = {
      id: 'rnProgBand',
      beforeDraw(chart) {
        if (isYear) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        ctx.save();
        ctx.fillStyle = 'rgba(59,130,246,.07)';
        ctx.fillRect(pt.x - (bw + 10) / 2, chartArea.top, bw + 10, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'rnProgLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        const vis = chart.data.datasets.map((ds, di) => chart.getDatasetMeta(di)).filter((m, i) => chart.isDatasetVisible(i));
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            const base = pt.base != null ? pt.base : chartArea.bottom;
            const h = Math.abs(base - pt.y);
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            if (h > 14 && v) {
              ctx.fillStyle = '#fff';
              ctx.textBaseline = 'middle';
              ctx.fillText(fmt(Math.round(v)), pt.x, (pt.y + base) / 2);
            }
            ctx.restore();
          });
        });
        monthTally.forEach((t, i) => {
          if (t.work == null) return;
          const tot = (t.work || 0) + (t.miss || 0) + (t.early || 0);
          const topDs = [...chart.data.datasets].reverse().find((ds, idx) => {
            const di = chart.data.datasets.length - 1 - idx;
            return chart.isDatasetVisible(di) && (ds.data[i] || 0) >= 0;
          });
          const di = chart.data.datasets.indexOf(topDs);
          const meta = di >= 0 ? chart.getDatasetMeta(di) : null;
          const pt = meta && meta.data[i];
          if (!pt || tot == null) return;
          ctx.save();
          ctx.fillStyle = '#1e3a5f';
          ctx.font = '10px Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(fmt(tot), pt.x, pt.y - 4);
          ctx.restore();
        });
      }
    };
    upsert('rnProgChart', 'bar', labels, [
      { label: '續約作業進行中', data: workD, hidden: !!hide['續約作業進行中'], backgroundColor: '#1e4a7a', stack: 's', borderRadius: 0, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '到期未續約', data: missD, hidden: !!hide['到期未續約'], backgroundColor: '#94a3b8', stack: 's', barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '提前解約', data: earlyD, hidden: !!hide['提前解約'], backgroundColor: '#e11d48', stack: 's', borderRadius: { topLeft: 3, topRight: 3, bottomLeft: 0, bottomRight: 0 }, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 }
    ], {
      clip: false,
      layout: { padding: { top: 18, right: 8, left: 4, bottom: 2 } },
      plugins: { legend: { display: false } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (!els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state.rnProgPick = i;
        state.rnProgGrain = 'month';
        renderRnProg();
      },
      scales: {
        x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: { stacked: true, beginAtZero: true, grace: '18%', grid: { color: '#f1f5f9' }, ticks: { font: { size: 10 }, color: '#94a3b8' }, border: { display: false } }
      }
    }, [bandPlugin, labelPlugin]);
    if ($('rnProgLegend')) {
      $('rnProgLegend').querySelectorAll('[data-rnprog-ds]').forEach(b => b.classList.toggle('off', !!hide[b.dataset.rnprogDs]));
    }
    const boxOf = g => {
      const leaves = g.leaves
        .map(l => ({ lab: l.id, n: (nowT.leaves[g.id] || {})[l.id] || 0, color: l.color }))
        .filter(x => x.n > 0);
      if (!leaves.length) return '';
      const sum = leaves.reduce((s, x) => s + x.n, 0);
      const twoCol = leaves.length > 4;
      return `<div class="rn-prog-box rev-panel"><h4>${esc(g.id)}</h4>
        ${typeShareBars(leaves, sum, leaves.map(x => x.color), { twoCol })}
      </div>`;
    };
    const topIds = ['審件中', '已派案', '未派案'];
    const botIds = ['到期未續約', '提前解約'];
    const byId = id => RN_PROG_GROUPS.find(g => g.id === id);
    $('rnProgDist').innerHTML = `
      <div class="rn-prog-row rn-prog-row-3">${topIds.map(id => boxOf(byId(id))).join('')}</div>
      <div class="rn-prog-row rn-prog-row-2">${botIds.map(id => boxOf(byId(id))).join('')}</div>`;
    const monthMaps = months.map(m => rnBucketOffices(rnMonthPack(y, m, metric)));
    const lastMap = rnBucketOffices(rnMonthPack(py, pm, metric));
    const ytdMap = rnMergeMaps(monthMaps.filter((_, i) => i < viewM));
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const set = unitOfficeSet(node.id);
      const pack = isYear ? rnPackFromMap(ytdMap, set) : rnPackFromMap(monthMaps[viewM - 1], set);
      const rows = uniqueById([...(pack.dueRows || []), ...(pack.keepRows || [])]);
      return { ...node, kids, t: rnProgTally(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.t && n.t.n) || decorate(scopedUnitTree());
    const sortKey = state.rnProgTblSort || '';
    if (sortKey) {
      sortUnitTree(root, n => (sortKey === 'name' ? n.name : n.t[sortKey]), state.rnProgTblDir || 'desc');
    }
    const open = new Set(state.rnProgOpen || []);
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-rnp-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const t = node.t;
      html.push(`<tr class="${node.id === focusId ? ' on' : ''}" data-rnp-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(t.work)}</td><td>${fmt(t.review)}</td><td>${fmt(t.assign)}</td>
        <td>${fmt(t.unassign)}</td><td>${fmt(t.miss)}</td><td>${fmt(t.early)}</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if ($('rnProgUnitNote')) $('rnProgUnitNote').textContent = `點選單位展開案件明細，再點一次關閉｜上月為${pm}月｜數字為續約執行件數`;
    if ($('rnProgUnitTbl')) $('rnProgUnitTbl').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('rnProg', 'name', '單位／擔當者')}${tblTh('rnProg', 'work', '續約進行中')}${tblTh('rnProg', 'review', '審件中')}${tblTh('rnProg', 'assign', '已派案')}${tblTh('rnProg', 'unassign', '未派案')}${tblTh('rnProg', 'miss', '到期未續')}${tblTh('rnProg', 'early', '提前解約')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;
    renderRnProgStaff(nowT, focusName);
    renderRnWatch();
  }
  function renderRnProgStaff(tally, scopeName) {
    const box = $('rnProgStaffBox');
    if (!box) return;
    bindStaffBox('rnProgStaffBox', 'rnProg');
    box.classList.toggle('hidden', !state.rnProgStaffOpen);
    if (!state.rnProgStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'rnProg') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const bands = [
      { id: 'review', lab: '審件中', rows: tally.reviewRows || [] },
      { id: 'assign', lab: '已派案', rows: tally.assignRows || [] },
      { id: 'unassign', lab: '未派案', rows: tally.unassignRows || [] },
      { id: 'miss', lab: '到期未續', rows: tally.missRows || [] },
      { id: 'early', lab: '提前解約', rows: tally.earlyRows || [] }
    ];
    const rawBands = ((state.rnProgCaseBands && state.rnProgCaseBands.length) ? state.rnProgCaseBands : ['unassign', 'miss', 'early']).filter(id => id !== 'work');
    const ids = new Set(rawBands.length ? rawBands : ['unassign', 'miss', 'early']);
    state.rnProgCaseBands = [...ids];
    const picked = bands.filter(b => ids.has(b.id));
    const lab = picked.map(b => b.lab).join('、') || '未派案、到期未續、提前解約';
    const merged = [];
    picked.forEach(b => merged.push.apply(merged, b.rows || []));
    const agentName = (r) => String(rnMgmtAgent(r) || r.eu || r.ag || r.sl || '').trim();
    const allRows = uniqueById(bands.reduce((a, b) => a.concat(b.rows || []), []));
    const agents = [...new Set(allRows.map(agentName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    if (state.rnProgCaseAgent && !agents.includes(state.rnProgCaseAgent)) state.rnProgCaseAgent = '';
    const agent = String(state.rnProgCaseAgent || '').trim();
    const q = String(state.rnProgCaseQ || '').trim().toLowerCase();
    const rows = uniqueById(merged).map(r => rnCaseTag(r)).filter(r => {
      const sl = agentName(r);
      if (agent && sl !== agent) return false;
      if (!q) return true;
      const so = String(rnMgmtOffice(r) || r.so || '').toLowerCase();
      const tn = String(r.tn || r.ln || '').toLowerCase();
      return sl.toLowerCase().includes(q) || so.includes(q) || tn.includes(q);
    });
    staffPeople.rnProg = [];
    box.innerHTML = `
      <div class="staff-case-head">
        <h4>${esc(scopeName)} ｜ 續約執行進度明細　${esc(lab)}　共${fmt(rows.length)}筆</h4>
        <select class="ar-case-q ar-case-agent" data-rnprog-case-agent>
          <option value="">全部業務</option>
          ${agents.map(n => `<option value="${esc(n)}"${n === agent ? ' selected' : ''}>${esc(n)}</option>`).join('')}
        </select>
        <input type="search" class="ar-case-q" data-rnprog-case-q placeholder="搜尋姓名" value="${esc(state.rnProgCaseQ || '')}" autocomplete="off" />
        <div class="ar-case-tools">
          ${bands.map(b => `<button type="button" class="ar-case-band ar-warn-${RN_PROG_BAND_TONE[b.id]}${ids.has(b.id) ? ' on' : ''}" data-rnprog-band="${b.id}">${esc(b.lab)}</button>`).join('')}
        </div>
        <button type="button" class="snap-btn snap-btn-inline" data-rnprog-snap title="複製此區塊圖片，可貼到 PowerPoint">擷取</button>
        <button type="button" class="tool-btn close-btn" data-close-staff>關閉</button>
      </div>
      <div class="staff-case-scroll">${caseRowsHtml(rows)}</div>`;
  }
  function renderRnWatch() {
    if ($('page-renew') && $('page-renew').classList.contains('hidden')) return;
    if (!$('rnWatchKpis')) return;
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const grain = state.rnWatchGrain || 'month';
    const isYear = grain === 'year';
    const pick = state.rnWatchPick || filterM;
    const viewM = Math.min(isYear ? filterM : pick, filterM);
    const pm = viewM === 1 ? 12 : viewM - 1;
    const py = viewM === 1 ? y - 1 : y;
    const rocY = y - 1911;
    const tree0 = scopedUnitTree();
    if (!findUnitNode(tree0, state.rnWatchFocus || '')) state.rnWatchFocus = tree0.id || '全公司';
    const focusId = state.rnWatchFocus || tree0.id || '全公司';
    const focusSet = unitOfficeSet(focusId);
    const focusName = (findUnitNode(tree0, focusId) || tree0).name || ddLabel('office');
    const officeLab = ddLabel('office');
    const mode = state.rnWatchMode || 'd30';
    const nowP = isYear ? rnWatchMerge(Array.from({ length: viewM }, (_, i) => rnWatchPack(y, i + 1, focusSet))) : rnWatchPack(y, viewM, focusSet);
    const lastP = isYear ? rnWatchMerge(Array.from({ length: viewM }, (_, i) => rnWatchPack(y - 1, i + 1, focusSet))) : rnWatchPack(py, pm, focusSet);
    const yoyP = isYear ? rnWatchMerge(Array.from({ length: viewM }, (_, i) => rnWatchPack(y - 1, i + 1, focusSet))) : rnWatchPack(y - 1, viewM, focusSet);
    const lab = isYear ? `1–${viewM}月` : `${viewM}月`;
    const pctOf = (n, d) => (d ? ((n / d) * 100).toFixed(2) : '0.00');
    if ($('rnWatchMode')) $('rnWatchMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.w === mode));
    if ($('rnWatchSeg')) $('rnWatchSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    if ($('rnWatchStaffBtn')) $('rnWatchStaffBtn').classList.toggle('on', !!state.rnWatchStaffOpen);
    $('rnWatchTitle').textContent = '近三個月續約案件、未續回案件監控分析';
    $('rnWatchMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ 包租、轉租、代管 ｜ 租賃地址不重複 ｜ 代管營業處 ｜ 目前單位：${focusName} ｜ 點線切換月份`;
    $('rnWatchKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">當月倒數30天未續回</div>
        <div class="v">${fmt(nowP.d30)}<span class="unit"> 件</span></div>
        <div class="s">租約迄日在當月未續回</div>
      </div>
      <div class="card kpi tone-blue">
        <div class="k">當月倒數60天可續約</div>
        <div class="v">${fmt(nowP.d60)}<span class="unit"> 件</span></div>
        <div class="s">下月到期可先續</div>
      </div>
      <div class="card kpi tone-red">
        <div class="k">到期未續</div>
        <div class="v">${fmt(nowP.miss)}<span class="unit"> 件</span></div>
        <div class="s">占倒數30天 ${pctOf(nowP.miss, nowP.d30)}%</div>
      </div>
      <div class="card kpi tone-red">
        <div class="k">提前解約</div>
        <div class="v">${fmt(nowP.early)}<span class="unit"> 件</span></div>
        <div class="s">占倒數30天 ${pctOf(nowP.early, nowP.d30)}%</div>
      </div>`;
    const cmpDefs = [
      { id: 'd30', lab: '倒數30天' },
      { id: 'd60', lab: '倒數60天' },
      { id: 'miss', lab: '到期未續' },
      { id: 'early', lab: '提前解約' }
    ];
    const cmpRows = cmpDefs.map(d => {
      const t = rnWatchStTally(rnWatchRows(nowP, d.id));
      const cells = RN_WATCH_ST.map(c => `<td class="num-hit" data-rnwc-case="${esc(d.id)}" data-rnwc-st="${esc(c.id)}">${fmt(t[c.id] || 0)}</td>`).join('');
      return `<tr class="${d.id === mode ? 'mark' : ''}" data-rnwc-id="${d.id}"><td>${esc(d.lab)}</td>${cells}</tr>`;
    }).join('');
    const caseInfo = state.rnWatchCmpCase;
    const caseDef = caseInfo ? cmpDefs.find(d => d.id === caseInfo.id) : null;
    const stDef = caseInfo && caseInfo.st ? RN_WATCH_ST.find(c => c.id === caseInfo.st) : null;
    let caseRows = caseDef ? rnWatchRows(nowP, caseDef.id) : [];
    if (caseDef && stDef) caseRows = rnWatchStRows(caseRows, stDef.id);
    const caseHtml = caseDef ? `<div class="staff-case">
      <div class="staff-case-head">
        <h4>${esc(focusName)}｜${esc(caseDef.lab)}${stDef ? '｜' + stDef.lab : ''}　${esc(lab)}　案件明細　共${fmt(caseRows.length)}筆</h4>
        <button type="button" class="tool-btn close-btn" data-close-rnwc-case>關閉</button>
      </div>
      <div class="staff-case-scroll">${caseRowsHtml(caseRows)}</div>
    </div>` : '';
    $('rnWatchCmpTbl').innerHTML = `<table class="crab-tbl"><thead><tr>
      <th>比較項目</th>${RN_WATCH_ST.map(c => `<th>${esc(c.lab)}</th>`).join('')}
    </tr></thead><tbody>${cmpRows}</tbody></table>` + caseHtml;
    const m1 = Math.max(1, viewM - 2);
    const recent = Array.from({ length: viewM - m1 + 1 }, (_, i) => rnWatchPack(y, m1 + i, focusSet));
    const recentDue = recent.reduce((s, p) => s + (p.due || p.d30), 0);
    const recentMiss = recent.reduce((s, p) => s + p.miss, 0);
    const recentEarly = recent.reduce((s, p) => s + p.early, 0);
    $('rnWatchJudge').innerHTML = `<h4>管理結論（${esc(focusName)}）</h4>
      <p>${esc(`${lab}倒數30天未續回 ${fmt(nowP.d30)} 件（已生效已續回 ${fmt(nowP.done)} 件不列入），續約率 ${rnPct2(nowP.rate)}。`)}</p>
      <p>${esc(`倒數60天尚未已生效 ${fmt(nowP.d60)} 件；到期未續 ${fmt(nowP.miss)} 件，提前解約 ${fmt(nowP.early)} 件。`)}</p>
      <p>${esc(`近三個月（${m1}–${viewM}月）應續回 ${fmt(recentDue)} 件，到期未續 ${fmt(recentMiss)}、提前解約 ${fmt(recentEarly)}。較${isYear ? '去年同期' : pm + '月'}倒數30天 ${nowP.d30 - lastP.d30 >= 0 ? '增' : '減'}${fmt(Math.abs(nowP.d30 - lastP.d30))} 件。`)}</p>`;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const monthP = months.map(m => (m > filterM ? { d30: null, d60: null, miss: null, early: null } : (isYear
      ? rnWatchMerge(Array.from({ length: m }, (_, i) => rnWatchPack(y, i + 1, focusSet)))
      : rnWatchPack(y, m, focusSet))));
    const hide = state.rnWatchHide || {};
    const modeLab = ({ d30: '倒數30天', d60: '倒數60天', miss: '到期未續', early: '提前解約' })[mode];
    $('rnWatchChartTitle').textContent = isYear ? `1–${viewM}月累計案件結構` : '1–12月案件結構';
    $('rnWatchChartNote').textContent = `右上4鈕預設倒數30天，切換後柱圖只顯示該項。倒數30天＝當月到期且尚未已生效（已生效＝已續回，不列入）。倒數60天＝下月到期可先續且尚未已生效。${filterM < 12 ? `${filterM + 1}–12月尚未列入。` : ''}點柱切換月份。`;
    const vis = key => !hide[key] && (modeLab === key);
    const bandPlugin = {
      id: 'rnWatchBand',
      beforeDraw(chart) {
        if (isYear) return;
        const meta = chart.getDatasetMeta(0);
        const pt = meta && meta.data[viewM - 1];
        if (!pt) return;
        const { ctx, chartArea } = chart;
        const bw = typeof pt.width === 'number' ? pt.width : 24;
        ctx.save();
        ctx.fillStyle = 'rgba(59,130,246,.07)';
        ctx.fillRect(pt.x - (bw + 10) / 2, chartArea.top, bw + 10, chartArea.bottom - chartArea.top);
        ctx.restore();
      }
    };
    const labelPlugin = {
      id: 'rnWatchLabels',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '10px Arial, sans-serif';
            ctx.fillStyle = '#1e3a5f';
            ctx.textBaseline = 'bottom';
            ctx.fillText(fmt(Math.round(v)), pt.x, pt.y - 4);
            ctx.restore();
          });
        });
      }
    };
    upsert('rnWatchChart', 'bar', months.map(m => `${m}月`), [
      { label: '倒數30天', data: monthP.map(p => p.d30), hidden: !vis('倒數30天'), backgroundColor: '#1e4a7a', borderRadius: 3, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '倒數60天', data: monthP.map(p => p.d60), hidden: !vis('倒數60天'), backgroundColor: '#93c5fd', borderRadius: 3, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '到期未續', data: monthP.map(p => p.miss), hidden: !vis('到期未續'), backgroundColor: '#facc15', borderRadius: 3, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 },
      { label: '提前解約', data: monthP.map(p => p.early), hidden: !vis('提前解約'), backgroundColor: '#f59e0b', borderRadius: 3, barPercentage: 0.58, categoryPercentage: 0.78, maxBarThickness: 28 }
    ], {
      clip: false,
      layout: { padding: { top: 18, right: 8, left: 4, bottom: 2 } },
      plugins: { legend: { display: false } },
      interaction: { mode: 'index', intersect: false },
      onClick: (evt, els) => {
        if (!els.length) return;
        const i = els[0].index + 1;
        if (i > filterM) return;
        state.rnWatchPick = i;
        state.rnWatchGrain = 'month';
        renderRnWatch();
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: { beginAtZero: true, grace: '18%', grid: { color: '#f1f5f9' }, ticks: { font: { size: 10 }, color: '#94a3b8' }, border: { display: false } }
      }
    }, [bandPlugin, labelPlugin]);
    if ($('rnWatchLegend')) {
      $('rnWatchLegend').querySelectorAll('[data-rnw-ds]').forEach(b => {
        b.classList.toggle('off', b.dataset.rnwDs !== modeLab);
      });
    }
    const rankTitle = ({ d30: '倒數30天未續回單位件數', d60: '倒數60天未續回單位件數', miss: '到期未續單位件數', early: '提前解約單位件數' })[mode] || '倒數30天未續回單位件數';
    renderRnWatchRank($('rnWatchOffRank'), rnWatchRows(nowP, mode), rankTitle);
    renderRnWatchUnits(y, viewM, isYear, pm, py, filterM, focusId, nowP);
    renderRnWatchStaff(nowP, focusName);
    renderRnYear();
  }
  function renderRnWatchUnits(y, viewM, isYear, pm, py, filterM, focusId) {
    const note = $('rnWatchUnitNote');
    const box = $('rnWatchUnitTbl');
    if (!box) return;
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const set = unitOfficeSet(node.id);
      const now = isYear ? rnWatchMerge(Array.from({ length: viewM }, (_, i) => rnWatchPack(y, i + 1, set))) : rnWatchPack(y, viewM, set);
      return { ...node, kids, c: now };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && (n.c.d30 || n.c.d60 || n.c.done || n.c.miss || n.c.early)) || decorate(scopedUnitTree());
    const sortKey = state.rnWatchTblSort || '';
    if (sortKey) {
      sortUnitTree(root, n => (sortKey === 'name' ? n.name : n.c[sortKey]), state.rnWatchTblDir || 'desc');
    }
    const open = new Set(state.rnWatchOpen || []);
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-rnw-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const c = node.c;
      html.push(`<tr class="${node.id === focusId ? ' on' : ''}" data-rnw-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td class="v">${fmt(c.d30)}</td>
        <td class="v">${fmt(c.d60)}</td>
        <td class="v">${fmt(c.done)}</td>
        <td class="v">${fmt(c.miss)}</td>
        <td class="v">${fmt(c.early)}</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    if (note) note.textContent = `點選單位看上月為${pm}月｜數字為簽約執行件數`;
    box.innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh('rnWatch', 'name', '單位／擔當者')}${tblTh('rnWatch', 'd30', '倒數30天')}${tblTh('rnWatch', 'd60', '倒數60天')}${tblTh('rnWatch', 'done', '續約')}${tblTh('rnWatch', 'miss', '到期未續')}${tblTh('rnWatch', 'early', '提前解約')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;
  }
  function renderRnWatchStaff(pack, scopeName) {
    const box = $('rnWatchStaffBox');
    if (!box) return;
    bindStaffBox('rnWatchStaffBox', 'rnWatch');
    box.classList.toggle('hidden', !state.rnWatchStaffOpen);
    if (!state.rnWatchStaffOpen) {
      if (state.staffCase && state.staffCase.kind === 'rnWatch') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const bands = [
      { id: 'd30', lab: '倒數30天', rows: pack.d30Rows || [], tone: 'b17' },
      { id: 'd60', lab: '倒數60天', rows: pack.d60Rows || [], tone: 'b814' },
      { id: 'done', lab: '續約', rows: pack.doneRows || [], tone: 'b1529' },
      { id: 'miss', lab: '到期未續', rows: pack.missRows || [], tone: 'b30' },
      { id: 'early', lab: '提前解約', rows: pack.earlyRows || [], tone: 'b30' }
    ];
    const ids = new Set((state.rnWatchCaseBands && state.rnWatchCaseBands.length) ? state.rnWatchCaseBands : ['d30']);
    const picked = bands.filter(b => ids.has(b.id));
    const lab = picked.map(b => b.lab).join('、') || '倒數30天';
    const merged = [];
    picked.forEach(b => merged.push.apply(merged, b.rows || []));
    const agentName = (r) => String(rnMgmtAgent(r) || r.eu || r.ag || r.sl || '').trim();
    const allRows = uniqueById(bands.reduce((a, b) => a.concat(b.rows || []), []));
    const agents = [...new Set(allRows.map(agentName).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    if (state.rnWatchCaseAgent && !agents.includes(state.rnWatchCaseAgent)) state.rnWatchCaseAgent = '';
    const agent = String(state.rnWatchCaseAgent || '').trim();
    const q = String(state.rnWatchCaseQ || '').trim().toLowerCase();
    const rows = uniqueById(merged).map(r => rnCaseTag(r)).filter(r => {
      const sl = agentName(r);
      if (agent && sl !== agent) return false;
      if (!q) return true;
      const so = String(rnMgmtOffice(r) || r.so || '').toLowerCase();
      const tn = String(r.tn || r.ln || '').toLowerCase();
      return sl.toLowerCase().includes(q) || so.includes(q) || tn.includes(q);
    });
    staffPeople.rnWatch = [];
    box.innerHTML = `
      <div class="staff-case-head">
        <h4>${esc(scopeName || '')} ｜ 近三個月監控明細　${esc(lab)}　共${fmt(rows.length)}筆</h4>
        <select class="ar-case-q ar-case-agent" data-rnwatch-case-agent data-snap-label="${esc(agent || '全部業務')}">
          <option value="">全部業務</option>
          ${agents.map(n => `<option value="${esc(n)}"${n === agent ? ' selected' : ''}>${esc(n)}</option>`).join('')}
        </select>
        <input type="search" class="ar-case-q" data-rnwatch-case-q placeholder="搜尋姓名" value="${esc(state.rnWatchCaseQ || '')}" autocomplete="off" />
        <div class="seg" id="rnWatchCaseSeg">
          ${bands.map(b => `<button type="button" data-rnwatch-band="${b.id}" class="${ids.has(b.id) ? 'on' : ''}">${esc(b.lab)}</button>`).join('')}
        </div>
        <button type="button" class="snap-btn snap-btn-inline" data-rnwatch-snap title="複製此區塊圖片，可貼到 PowerPoint">擷取</button>
        <button type="button" class="tool-btn close-btn" data-close-staff>關閉</button>
      </div>
      <div class="staff-case-scroll">${caseRowsHtml(rows)}</div>`;
  }
  function renderRnYear() {
    if ($('page-renew') && $('page-renew').classList.contains('hidden')) return;
    const box = $('rnYearTbl');
    if (!box) return;
    const y = state.end.getFullYear();
    const viewM = state.end.getMonth() + 1;
    const rocY = y - 1911;
    const offices = selectedOffices();
    if ($('rnYearTitle')) $('rnYearTitle').textContent = `${rocY}年當年度可續約年度總表`;
    if ($('rnYearMeta')) $('rnYearMeta').textContent = `${rocY}年1–12月 ｜ ${ddLabel('office')} ｜ 數字為該月到期可續約件數。累計為1–${viewM}月。點列反白，點數字看案件明細`;
    const monthRows = [null];
    for (let m = 1; m <= 12; m++) monthRows[m] = rnPack(y, m, m, offices).dueRows || [];
    const progRows = uniqueById(Array.from({ length: viewM }, (_, i) => rnProgRowsOf(y, i + 1, 'month', offices)).flat());
    const progT = rnProgTally(progRows);
    const map = new Map();
    const personOf = (r) => {
      const t = rnCaseTag(r);
      return { name: t.sl || r.ag || '—', office: t.so || rnMgmtOffice(r) || '—' };
    };
    const ensure = (r) => {
      const { name, office } = personOf(r);
      const k = office + '\t' + name;
      if (!map.has(k)) {
        map.set(k, {
          office, name, months: Array.from({ length: 13 }, () => []),
          reviewRows: [], assignRows: [], unassignRows: [], missRows: [], earlyRows: []
        });
      }
      return map.get(k);
    };
    for (let m = 1; m <= 12; m++) {
      monthRows[m].forEach(r => ensure(r).months[m].push(r));
    }
    (progT.reviewRows || []).forEach(r => ensure(r).reviewRows.push(r));
    (progT.assignRows || []).forEach(r => ensure(r).assignRows.push(r));
    (progT.unassignRows || []).forEach(r => ensure(r).unassignRows.push(r));
    (progT.missRows || []).forEach(r => ensure(r).missRows.push(r));
    (progT.earlyRows || []).forEach(r => ensure(r).earlyRows.push(r));
    const q = String(state.rnYearQ || '').trim().toLowerCase();
    let people = [...map.values()].map(p => {
      const months = p.months.map(arr => uniqueById(arr || []));
      const ytdRows = uniqueById(months.slice(1, viewM + 1).flat());
      const yearRows = uniqueById(months.slice(1, 13).flat());
      const doneRows = ytdRows.filter(r => rnEffSt(r.st || r.raw));
      const hr = STAFF_HR_BY_NAME.get(p.name + '\t' + p.office) || STAFF_HR_BY_NAME.get(p.name) || {};
      return {
        office: p.office, name: p.name, title: hr.titleName || hr.title || '',
        months, ytd: ytdRows.length, rows: ytdRows, year: yearRows.length, yearRows,
        done: doneRows.length, doneRows,
        review: uniqueById(p.reviewRows).length, reviewRows: uniqueById(p.reviewRows),
        assign: uniqueById(p.assignRows).length, assignRows: uniqueById(p.assignRows),
        unassign: uniqueById(p.unassignRows).length, unassignRows: uniqueById(p.unassignRows),
        miss: uniqueById(p.missRows).length, missRows: uniqueById(p.missRows),
        early: uniqueById(p.earlyRows).length, earlyRows: uniqueById(p.earlyRows)
      };
    });
    if (q) {
      people = people.filter(p => (p.name + p.office + p.title).toLowerCase().includes(q));
    }
    people =     sortStaffPeople(people.map(p => {
      const o = { ...p };
      for (let m = 1; m <= 12; m++) o['m' + m] = (p.months[m] || []).length;
      return o;
    }), state.rnYearStaffSort || 'ytd', state.rnYearStaffDir || 'desc');
    staffPeople.rnYear = people;
    const nowCls = m => (m === viewM ? 'rn-year-now' : '');
    const monthHeads = Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      return `<th data-sort="m${m}" class="${staffSortMark('rnYear', 'm' + m)} ${nowCls(m)}">${m}月</th>`;
    }).join('');
    box.innerHTML = `<table class="rn-year-tbl"><thead><tr>
      <th data-sort="name" class="${staffSortMark('rnYear', 'name')}">代管人員</th>
      <th data-sort="office" class="${staffSortMark('rnYear', 'office')}">代管營業處</th>
      ${monthHeads}
      <th data-sort="ytd" class="${staffSortMark('rnYear', 'ytd')}">1–${viewM}累計</th>
      <th data-sort="done" class="${staffSortMark('rnYear', 'done')}">已續約</th>
      <th data-sort="review" class="${staffSortMark('rnYear', 'review')}">審件中</th>
      <th data-sort="assign" class="${staffSortMark('rnYear', 'assign')}">已派案</th>
      <th data-sort="unassign" class="${staffSortMark('rnYear', 'unassign')}">未派案</th>
      <th data-sort="miss" class="${staffSortMark('rnYear', 'miss')}">到期未續</th>
      <th data-sort="early" class="${staffSortMark('rnYear', 'early')}">提前解約</th>
    </tr></thead><tbody>
      ${people.map(p => {
      const on = state.staffCase && state.staffCase.kind === 'rnYear' && state.staffCase.office === p.office && state.staffCase.name === p.name;
      const cells = Array.from({ length: 12 }, (_, i) => {
        const m = i + 1;
        const n = (p.months[m] || []).length;
        return `<td class="v num-hit ${nowCls(m)}" data-k="m${m}">${fmt(n)}</td>`;
      }).join('');
      return `<tr class="${on ? 'mark' : ''}" data-office="${esc(p.office)}" data-name="${esc(p.name)}">
        <td class="name-hit">${esc(p.name)}</td>
        <td>${esc(p.office)}</td>
        ${cells}
        ${['ytd','done','review','assign','unassign','miss','early'].map(k => `<td class="v num-hit" data-k="${k}">${fmt(p[k] || 0)}</td>`).join('')}
      </tr>`;
    }).join('') || '<tr><td colspan="21">無資料</td></tr>'}
    </tbody></table>`;
    const caseBox = $('rnYearCaseBox');
    if (caseBox) caseBox.innerHTML = staffCasePanel('rnYear');
  }
  function renderNatPerf(allPeople) {
    const box = $('natPerf');
    if (!box) return;
    const name = state.natPerson;
    const office = state.natOffice;
    if (!name) {
      box.innerHTML = `<div class="rev-panel nat-perf">
        <h4>業務績效表</h4>
        <p class="note">請輸入業務姓名關鍵字，或從全台業務分析點選姓名。</p>
      </div>`;
      return;
    }
    const y = state.end.getFullYear();
    const viewM = state.end.getMonth() + 1;
    const asOf = state.end;
    const yearRows = natPersonYearRows(name, office, y);
    const policyYear = natPersonYearRows(name, office, y, 'policy');
    const emptyPack = { n: 0, lease: 0, mgmt: 0, ref: 0, suite: 0, weak: 0, policyN: 0, newN: 0, famN: 0, hasNew: false, hasFam: false, rows: [] };
    const months = Array.from({ length: 12 }, (_, i) => i + 1 > viewM ? emptyPack : natMonthPack(yearRows, y, i + 1, policyYear));
    const ytd = months.slice(0, viewM);
    const ytdN = ytd.reduce((s, x) => s + x.n, 0);
    const ytdLease = ytd.reduce((s, x) => s + x.lease, 0);
    const ytdMgmt = ytd.reduce((s, x) => s + x.mgmt, 0);
    const ytdRef = ytd.reduce((s, x) => s + x.ref, 0);
    const ytdSuite = ytd.reduce((s, x) => s + x.suite, 0);
    const ytdWeak = ytd.reduce((s, x) => s + x.weak, 0);
    const ytdPolicy = ytd.reduce((s, x) => s + (x.policyN || 0), 0);
    const ytdNew = ytd.reduce((s, x) => s + x.newN, 0);
    const ytdFam = ytd.reduce((s, x) => s + x.famN, 0);
    const ytdHasNew = ytd.some(x => x.hasNew);
    const ytdHasFam = ytd.some(x => x.hasFam);
    const hire = natHireDate(name, office);
    const days = hire ? Math.round((asOf - hire) / 86400000) + 1 : null;
    const title = natStaffTitle(name, office);
    const lic = natLicenses(name, office);
    const cur = months[viewM - 1];
    const m1 = viewM >= 2 ? months[viewM - 2] : null;
    const m2 = viewM >= 3 ? months[viewM - 3] : null;
    const firstCase = natFirstSeen().get(name);
    const tenureStart = hire || firstCase;
    const calMonths = tenureStart && tenureStart.getFullYear() === y
      ? Math.max(1, viewM - tenureStart.getMonth())
      : viewM;
    const avg = calMonths ? (ytdN / calMonths) : 0;
    let streak = 0;
    for (let m = viewM - 1; m >= 1; m--) {
      if (months[m - 1].n === 0) streak += 1;
      else break;
    }
    const ranked = [...allPeople].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'zh-Hant'));
    const me = ranked.find(p => p.name === name && p.office === office);
    const natRank = me ? me.rank : '—';
    const officePeers = ranked.filter(p => p.office === office);
    const offRank = me ? officePeers.findIndex(p => p.name === name && p.office === office) + 1 : '—';
    const natN = ranked.length;
    const offN = officePeers.length;
    const share = me && allPeople.reduce((s, p) => s + p.n, 0)
      ? ((me.n / allPeople.reduce((s, p) => s + p.n, 0)) * 100).toFixed(1)
      : '0.0';
    const activeMgmt = uniqueById(ROWS.filter(r => {
      if ((r.sl || '') !== name || crabNormSo(r.so) !== office) return false;
      if (!String(r.ct || '').includes('代管')) return false;
      if (!/已生效/.test(r.st || '')) return false;
      const ls = rocToDate(r.ls);
      const le = rocToDate(r.le);
      if (!ls || ls > asOf) return false;
      if (le && le < asOf) return false;
      return true;
    })).length;
    const maxBar = Math.max(...months.map(x => x.n), 1);
    const cell = (pack, kind) => {
      if (!pack) return '—';
      if (kind === 'n') return fmt(pack.n);
      if (kind === 'lease') return pack.n ? natPctTxt(pack.lease, pack.n) : '—';
      if (kind === 'weak') return natPctTxt(pack.weak, pack.policyN);
      if (kind === 'new') return pack.hasNew ? (pack.n ? natPctTxt(pack.newN, pack.n) : '—') : NAT_PENDING;
      if (kind === 'ref') return pack.n ? natPctTxt(pack.ref, pack.n) : '—';
      if (kind === 'suite') return pack.n ? natPctTxt(pack.suite, pack.n) : '—';
      if (kind === 'fam') return pack.hasFam ? fmt(pack.famN) : NAT_PENDING;
      return NAT_PENDING;
    };
    const ytdCell = kind => {
      if (kind === 'n') return `1至${viewM}月${fmt(ytdN)}件`;
      if (kind === 'lease') return `${fmt(ytdLease)} / ${fmt(ytdN)} = ${natPctTxt(ytdLease, ytdN)}`;
      if (kind === 'weak') return `${fmt(ytdWeak)} / ${fmt(ytdPolicy)} = ${natPctTxt(ytdWeak, ytdPolicy)}`;
      if (kind === 'new') return ytdHasNew ? `${fmt(ytdNew)} / ${fmt(ytdN)} = ${natPctTxt(ytdNew, ytdN)}` : '待確認資料來源';
      if (kind === 'ref') return `${fmt(ytdRef)} / ${fmt(ytdN)} = ${natPctTxt(ytdRef, ytdN)}`;
      if (kind === 'suite') return `${fmt(ytdSuite)} / ${fmt(ytdN)} = ${natPctTxt(ytdSuite, ytdN)}`;
      if (kind === 'fam') return ytdHasFam ? `${fmt(ytdFam)}件` : '待確認資料來源';
      return '待確認資料來源';
    };
    const arrAll = natArrearsOf(name, office);
    const arrCell = (packM, lo, hi) => {
      if (!packM) return '—';
      return natArrearsTxt(natArrearsMonth(arrAll, y, packM, lo, hi));
    };
    const arrYtd = (lo, hi) => {
      const p = natArrearsPack(arrAll, lo, hi);
      if (!ARREARS.length) return '待確認資料來源（催收管理）';
      return `${fmt(p.n)}筆／$${fmt(p.amt)}`;
    };
    const rnCell = (mm, lead) => {
      if (!mm) return '—';
      if (lead) return natRenewTxt(natRenewPack(name, office, y, 1, Math.min(12, mm + 1), mm));
      return natRenewTxt(natRenewPack(name, office, y, mm, mm, mm));
    };
    const rnYtd = lead => {
      if (lead) return natRenewTxt(natRenewPack(name, office, y, 1, Math.min(12, viewM + 1), viewM));
      return natRenewTxt(natRenewPack(name, office, y, 1, viewM, viewM));
    };
    const mLab = m => `${m}月`;
    const tenureTxt = natTenureLong(days);
    const licHtml = lic.n == null
      ? `<div class="v nat-pending">待確認資料來源</div><div class="s">員工資料管理：不動產營業員證號／租賃管理人員證號</div>`
      : `<div class="v">${fmt(lic.n)}<span class="unit"> 張</span></div><div class="s">營業員${fmt(lic.broker)}、租管證${fmt(lic.lease)}</div>`;
    const monthBars = months.map((x, i) => {
      const h = x.n ? Math.max(8, (x.n / maxBar) * 100) : 3;
      const on = i + 1 === viewM ? ' on' : '';
      return `<div class="crab-vcol${on}">
        <div class="crab-vnum">${x.n ? fmt(x.n) : '—'}</div>
        <div class="crab-vpct">${x.n ? natPctTxt(x.mgmt, x.n) : ''}</div>
        <div class="crab-vtrack"><div class="crab-vbar" style="height:${h}%">
          <i class="lease" style="flex:${Math.max(x.n ? x.lease / x.n * 100 : 0, x.lease ? 0.01 : 0.001)}">${x.lease ? fmt(x.lease) : ''}</i>
          <i class="mgmt" style="flex:${Math.max(x.n ? x.mgmt / x.n * 100 : 0, x.mgmt ? 0.01 : 0)}">${x.mgmt ? fmt(x.mgmt) : ''}</i>
        </div></div>
        <div class="crab-vlbl">${i + 1}月</div>
      </div>`;
    }).join('');
    box.innerHTML = `<div class="nat-perf">
      <h4>業務績效表　${esc(name)}</h4>
      <p class="note">${y}年${viewM}月｜${esc(office || '—')}｜年度業績截至${viewM}月</p>
      <div class="rev-kpis nat-perf-kpis">
        <div class="card kpi"><div class="k">新媒合業績</div><div class="v">${fmt(cur.n)}<span class="unit"> 件</span></div>
          <div class="s">包租${fmt(cur.lease)}／代管${fmt(cur.mgmt)}｜1-${viewM}月${fmt(ytdN)}件</div></div>
        <div class="card kpi"><div class="k">${esc(name)}年資</div>
          ${tenureTxt ? `<div class="v" style="font-size:20px">${esc(tenureTxt)}</div>` : `<div class="v nat-pending">待確認資料來源</div>`}
          <div class="s">${esc(title)}</div></div>
        <div class="card kpi"><div class="k">持有證照數</div>${licHtml}</div>
        <div class="card kpi"><div class="k">檔內有效代管</div><div class="v">${fmt(activeMgmt)}<span class="unit"> 件</span></div>
          <div class="s">依代管，起日≤基準日且已生效</div></div>
      </div>
      <div class="rev-board nat-perf-board">
        <div class="rev-main">
          <div class="rev-panel">
            <h4>每月新媒合：包租與代管合併</h4>
            <p class="nat-legend"><span><i class="lease"></i>包租</span><span><i class="mgmt"></i>代管</span></p>
            <div class="crab-vbars nat-vbars">${monthBars}</div>
            <p class="note">柱上為當月總件，柱內為包租／代管件數。11月預起租不納入。</p>
          </div>
        </div>
        <div class="rev-side">
          <div class="rev-panel">
            <h4>近3個月關鍵數字與今年度說明</h4>
        <div class="nat-perf-tbl"><table class="type-tbl ana-tbl"><thead><tr>
          <th>項目</th><th>${m2 ? mLab(viewM - 2) : '—'}</th><th>${m1 ? mLab(viewM - 1) : '—'}</th><th>${mLab(viewM)}</th><th>今年度成績／說明</th>
        </tr></thead><tbody>
          <tr><td>新媒合件數</td><td>${cell(m2, 'n')}</td><td>${cell(m1, 'n')}</td><td>${cell(cur, 'n')}</td><td>${ytdCell('n')}</td></tr>
          <tr><td>包租率</td><td>${cell(m2, 'lease')}</td><td>${cell(m1, 'lease')}</td><td>${cell(cur, 'lease')}</td><td>${ytdCell('lease')}</td></tr>
          <tr><td>政策戶比</td><td>${cell(m2, 'weak')}</td><td>${cell(m1, 'weak')}</td><td>${cell(cur, 'weak')}</td><td>${ytdCell('weak')}</td></tr>
          <tr><td>新件率</td><td>${cell(m2, 'new')}</td><td>${cell(m1, 'new')}</td><td>${cell(cur, 'new')}</td><td>${ytdCell('new')}</td></tr>
          <tr><td>轉介比</td><td>${cell(m2, 'ref')}</td><td>${cell(m1, 'ref')}</td><td>${cell(cur, 'ref')}</td><td>${ytdCell('ref')}</td></tr>
          <tr><td>套房比</td><td>${cell(m2, 'suite')}</td><td>${cell(m1, 'suite')}</td><td>${cell(cur, 'suite')}</td><td>${ytdCell('suite')}</td></tr>
          <tr><td>婚育件數</td><td>${cell(m2, 'fam')}</td><td>${cell(m1, 'fam')}</td><td>${cell(cur, 'fam')}</td><td>${ytdCell('fam')}</td></tr>
          <tr><td>續約率</td><td>${rnCell(m2 && (viewM - 2), false)}</td><td>${rnCell(m1 && (viewM - 1), false)}</td><td>${rnCell(viewM, false)}</td><td>${rnYtd(false)}</td></tr>
          <tr><td>領先續約率</td><td>${rnCell(m2 && (viewM - 2), true)}</td><td>${rnCell(m1 && (viewM - 1), true)}</td><td>${rnCell(viewM, true)}</td><td>${rnYtd(true)}</td></tr>
          <tr><td>應收／欠租30天以上</td><td>${arrCell(m2 && (viewM - 2), 30, null)}</td><td>${arrCell(m1 && (viewM - 1), 30, null)}</td><td>${arrCell(viewM, 30, null)}</td><td>${arrYtd(30, null)}</td></tr>
          <tr><td>應收／欠租15-29天</td><td>${arrCell(m2 && (viewM - 2), 15, 29)}</td><td>${arrCell(m1 && (viewM - 1), 15, 29)}</td><td>${arrCell(viewM, 15, 29)}</td><td>${arrYtd(15, 29)}</td></tr>
          <tr><td>記過／重大缺失</td><td>${NAT_PENDING}</td><td>${NAT_PENDING}</td><td>${NAT_PENDING}</td><td>待確認資料來源</td></tr>
        </tbody></table></div>
        <p class="note">包租率＝包租件／新媒合；政策戶比＝（轉租＋代管中第一類＋第二類）／（轉租＋代管）；包租未轉租不列入。新件率＝（新件＋既存租約）／新媒合；轉介比＝來源含轉介紹／新媒合；套房比＝房屋類型含套房／新媒合。婚育＝新婚家庭＋育兒家庭。續約率＝（已續約＋包租有效）／（應續約＋包租應存續）；領先1M 為查詢月底往後1個月的12個月窗。應收＝催收查詢列筆數／欠款合計。</p>
          </div>
        </div>
      </div>
      <div class="rev-mid" style="margin-top:10px">
        <div class="rev-panel">
          <h4>排名、月均與未產件提醒</h4>
          <p>${esc(`本月屬${me ? me.band : '—'}（依目前全台分組）；${office || '—'}第${offRank}名／${fmt(offN)}位。`)}</p>
          <p>${esc(`全台第${natRank}名／${fmt(natN)}位；占公司本期${share}%。`)}</p>
          <p>${esc(`到職月至今月${avg.toFixed(1)}件 = ${fmt(ytdN)}件÷${fmt(calMonths)}個日曆月。`)}</p>
          <p>${esc(`完整月份連續未產件：${fmt(streak)}個月；未滿到職月及當月不作定案。`)}</p>
        </div>
        <div class="rev-panel">
          <h4>指標定義（尚未串接者先標示）</h4>
          <p>年資依員工資料管理「報到日期」。證照依不動產營業員證號、租賃管理人員證號（有證號即計1張，先不看到期日）。</p>
          <p>續約：續約明細管理。當月續約率＝（已續約＋包租有效）／（應續約＋包租應存續）。應續約＝包租／轉租／代管、剔除已停用／已刪除、迄日落在統計期間、同一地址不重複；三年包租與轉租同期到期只列應續約。已續約＝應續約中狀態含已生效／複審／產編。包租應存續＝轉租迄日在期間內且包租三年仍跨過該月底，不與應續約同一地址。包租有效＝包租應存續且當月仍有效。歸屬代管營業處。領先1M例：2026/10 的統計期間為 2025/12/1～2026/11/30。</p>
          <p>應收：催收管理＞催收查詢。檔內有效代管＝代管且已生效、租約起日≤基準日、迄日未過；解約日落在查詢月當月仍計有效。</p>
        </div>
      </div>
    </div>`;
  }
  function renderSalesRanks() {
    const box = $('natDash');
    if (!box) return;
    const grain = state.salesNatGrain || 'month';
    if ($('salesNatSeg')) $('salesNatSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === grain));
    const { start, end } = salesRankRange(grain);
    const span = grain === 'year' ? (end.getMonth() - start.getMonth() + 1) : 1;
    const rows = uniqueByLeaseAddr(ROWS.filter(r => passFilters(r) && isCasePerf(r) && startIn(r, start, end) && NEW_CHILDREN.includes(r.ft)));
    const firstSeen = natFirstSeen();
    const asOf = end;
    const map = new Map();
    const co = { n: 0, lease: 0, mgmt: 0, crab: 0 };
    rows.forEach(r => {
      const name = r.sl || '—';
      const office = crabNormSo(r.so);
      if (natIsCo(name)) {
        co.n += 1;
        if (isSubletCt(r)) co.lease += 1;
        if (isMgmtCt(r)) co.mgmt += 1;
        if (isCrabFt(r)) co.crab += 1;
        return;
      }
      const key = name + '\t' + office;
      if (!map.has(key)) map.set(key, { name, office, n: 0, lease: 0, mgmt: 0, crab: 0, non: 0, done: 0, rows: [] });
      const p = map.get(key);
      p.n += 1;
      p.rows.push(r);
      if (isSubletCt(r)) p.lease += 1;
      if (isMgmtCt(r)) p.mgmt += 1;
      if (isCrabFt(r)) p.crab += 1; else p.non += 1;
      if (/已生效/.test(r.st || '')) p.done += 1;
    });
    const people = [...map.values()].map(p => {
      const first = firstSeen.get(p.name);
      const days = first ? Math.round((asOf - first) / 86400000) + 1 : null;
      return { ...p, days, tenure: natTenure(days), band: natBand(p.n, span), region: natRegionOf(p.office) };
    }).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'zh-Hant'));
    let rk = 0, prevN = null;
    people.forEach((p, i) => {
      if (prevN == null || p.n !== prevN) rk = i + 1;
      prevN = p.n;
      p.rank = rk;
    });
    staffPeople.nat = people;
    const bandSel = state.natBand || 'all';
    if ($('natBandSel')) $('natBandSel').value = bandSel;
    const total = rows.length;
    const leaseN = rows.filter(isSubletCt).length;
    const mgmtN = rows.filter(isMgmtCt).length;
    const crabN = rows.filter(isCrabFt).length;
    const front = people.filter(p => p.band === '前段');
    const mid = people.filter(p => p.band === '中段');
    const back = people.filter(p => p.band === '後段');
    const salesN = people.length;
    const sumN = arr => arr.reduce((s, p) => s + p.n, 0);
    const avgN = arr => arr.length ? sumN(arr) / arr.length : 0;
    const frontN = sumN(front), midN = sumN(mid), backN = sumN(back);
    const top = people[0];
    const low = people.filter(p => p.n === 1);
    const staffSales = STAFF.filter(s => s.status === 'NORMAL' && String(s.title) === '60');
    const named = new Set(people.map(p => p.name));
    const zero = staffSales.filter(s => !named.has(s.name) && (!selectedOffices() || selectedOffices().has(s.officeName)));
    const hi = 10 * span, midLo = 5 * span, backHi = 5 * span - 1;
    const mLab = grain === 'year' ? `1–${end.getMonth() + 1}月` : `${end.getMonth() + 1}月`;
    if ($('natNote')) $('natNote').textContent = `比較母體：${fmt(salesN)}位業務${fmt(total - co.n)}件${co.n ? ' + 公司名義' + fmt(co.n) + '件' : ''}，共${fmt(total)}件｜前段≥${hi}件、中段${midLo}至${hi - 1}件、後段1至${backHi}件｜依${mLab}件數分組`;
    const bandRow = (name, gate, arr, n) => `<tr data-nat-band="${name}" class="${bandSel === name ? 'band-on' : ''}">
      <td>${name}</td><td>${gate}</td><td>${fmt(arr.length)}</td>
      <td>${salesN ? ((arr.length / salesN) * 100).toFixed(1) : '0.0'}%</td>
      <td>${fmt(n)}</td><td>${total ? ((n / total) * 100).toFixed(1) : '0.0'}%</td>
      <td>${arr.length ? avgN(arr).toFixed(2) + '件' : '—'}</td>
    </tr>`;
    const viewPeopleAll = bandSel === 'all' ? people : people.filter(p => p.band === bandSel);
    const viewRows = bandSel === 'all' ? rows : viewPeopleAll.flatMap(p => p.rows);
    const viewTotal = viewRows.length;
    const viewLease = viewRows.filter(isSubletCt).length;
    const viewMgmt = viewRows.filter(isMgmtCt).length;
    const viewCrab = viewRows.filter(isCrabFt).length;
    const viewSalesN = viewPeopleAll.length;
    const viewCo = bandSel === 'all' ? co : { n: 0, lease: 0, mgmt: 0, crab: 0 };
    const sortKeyMap = { rank: 'rank', n: 'n', name: 'name', office: 'office', days: 'days', lease: 'lease', mgmt: 'mgmt', band: 'band' };
    const sortKey = sortKeyMap[state.natTblSort] || 'n';
    const viewPeople = sortStaffPeople(viewPeopleAll.slice(), sortKey, state.natTblDir || 'desc');
    const natTh = (key, label) => `<th data-nat-sort="${key}" class="${state.natTblSort === key ? 'sort-on' : ''}">${label}</th>`;
    const rankRows = viewPeople.map(p => {
      const w = p.n ? 100 : 0;
      const pick = state.natPerson === p.name && state.natOffice === p.office ? ' pick' : '';
      return `<tr class="${pick}">
        <td>${p.rank}</td>
        <td class="name-hit" data-nat-person="${esc(p.name)}" data-nat-office="${esc(p.office)}">${esc(p.name)}</td>
        <td>${esc(p.office)}</td><td>${esc(p.tenure)}</td>
        <td><div class="nat-stack"><i class="lease" style="width:${p.n ? (p.lease / p.n) * w : 0}%"></i><i class="mgmt" style="width:${p.n ? (p.mgmt / p.n) * w : 0}%"></i></div></td>
        <td>${fmt(p.n)}</td><td>${fmt(p.lease)}</td><td>${fmt(p.mgmt)}</td><td>${p.band}</td>
      </tr>`;
    }).join('');
    const kpiTotal = viewTotal;
    const kpiSales = viewSalesN;
    const kpiLease = viewLease;
    const kpiMgmt = viewMgmt;
    const kpiCrab = viewCrab;
    const viewTop = viewPeopleAll.slice().sort((a, b) => b.n - a.n)[0];
    const viewLow = viewPeopleAll.filter(p => p.n === 1);
    const viewFront = viewPeopleAll.filter(p => p.band === '前段');
    const viewMid = viewPeopleAll.filter(p => p.band === '中段');
    const viewBack = viewPeopleAll.filter(p => p.band === '後段');
    const sumView = arr => arr.reduce((s, p) => s + p.n, 0);
    const regionOrder = [...Object.keys(REGIONS), '電服部', '業務支援管理部'];
    const regionMap = new Map();
    viewPeopleAll.forEach(p => {
      if (!regionMap.has(p.region)) regionMap.set(p.region, { name: p.region, n: 0, people: 0, front: 0, mid: 0, back: 0 });
      const o = regionMap.get(p.region);
      o.n += p.n; o.people += 1;
      if (p.band === '前段') o.front += 1;
      else if (p.band === '中段') o.mid += 1;
      else if (p.band === '後段') o.back += 1;
    });
    const regions = regionOrder.filter(k => regionMap.has(k)).map(k => regionMap.get(k));
    const maxReg = Math.max(...regions.map(r => r.n), 1);
    const lowBy = new Map();
    viewLow.forEach(p => lowBy.set(p.region, (lowBy.get(p.region) || 0) + 1));
    const lowArr = [...lowBy.entries()].sort((a, b) => b[1] - a[1]);
    const newStaff = viewPeopleAll.filter(p => p.days != null && p.days >= 1 && p.days <= 180);
    const bucket = (a, b) => newStaff.filter(p => p.days >= a && p.days <= b);
    const b1 = bucket(1, 30), b2 = bucket(31, 90), b3 = bucket(91, 180);
    const newZero = zero.length;
    const next = newStaff.filter(p => p.non >= 2 && p.non <= 3).sort((a, b) => b.non - a.non || a.days - b.days).slice(0, 12);
    const frontShare = total ? frontN / total * 100 : 0;
    const frontMidP = salesN ? (front.length + mid.length) / salesN * 100 : 0;
    const bandDist = [
      { id: '前段', n: frontN, color: '#1e4a7a' },
      { id: '中段', n: midN, color: '#6d9fc8' },
      { id: '後段', n: backN, color: '#93c5fd' }
    ];
    const maxBand = Math.max(...bandDist.map(x => x.n), 1);
    box.innerHTML = `
      <div class="rev-board">
        <div class="rev-main">
          <div class="rev-kpis">
            <div class="card kpi"><div class="k">新媒合總量</div><div class="v">${fmt(kpiTotal)}<span class="unit"> 件</span></div><div class="s">含寄居蟹轉銜 ${fmt(kpiCrab)} 件${bandSel !== 'all' ? '｜組別 ' + bandSel : ''}</div></div>
            <div class="card kpi"><div class="k">有業績業務</div><div class="v">${fmt(kpiSales)}<span class="unit"> 位</span></div><div class="s">${viewCo.n ? '另有公司名義' + fmt(viewCo.n) + '件待核，不列人員' : (bandSel === 'all' ? '依目前篩選範圍' : '僅列' + bandSel)}</div></div>
            <div class="card kpi"><div class="k">包租件數</div><div class="v">${fmt(kpiLease)}<span class="unit"> 件</span></div><div class="s">占全部 ${revPct(kpiLease, kpiTotal)}%</div></div>
            <div class="card kpi"><div class="k">代管件數</div><div class="v">${fmt(kpiMgmt)}<span class="unit"> 件</span></div><div class="s">占全部 ${revPct(kpiMgmt, kpiTotal)}%</div></div>
          </div>
          <div class="rev-panel">
            <h4>業績分組結構（前段／中段／後段）</h4>
            <div class="table-scroll"><table class="type-tbl ana-tbl nat-band-tbl"><thead><tr>
              <th>分組</th><th>件數門檻</th><th>人數</th><th>人數占比</th><th>業績件數</th><th>貢獻占比</th><th>平均每人</th>
            </tr></thead><tbody>
              ${bandRow('前段', `${hi}件以上`, front, frontN)}
              ${bandRow('中段', `${midLo}至${hi - 1}件`, mid, midN)}
              ${bandRow('後段', `1至${backHi}件`, back, backN)}
              ${co.n ? `<tr><td>公司名義待核</td><td>不列入人員</td><td>—</td><td>—</td><td>${fmt(co.n)}</td><td>${revPct(co.n, total)}%</td><td>—</td></tr>` : ''}
            </tbody></table></div>
            <div class="rev-dist" style="margin-top:10px">${bandDist.map(x => `
              <span class="lab">${x.id}</span>
              <span class="track"><i style="width:${(x.n / maxBand) * 100}%;background:${x.color}"></i></span>
              <span class="n">${fmt(x.n)}件 / ${revPct(x.n, total)}%</span>`).join('')}</div>
          </div>
          <div class="rev-mid">
            <div class="rev-panel">
              <h4>高貢獻與低件數觀察</h4>
              <p>${esc(viewTop ? `最高：${viewTop.name} ${fmt(viewTop.n)}件，占目前範圍 ${revPct(viewTop.n, kpiTotal)}%。` : '尚無業務件數。')}</p>
              <p>${esc(`前段${fmt(viewFront.length)}人貢獻${revPct(sumView(viewFront), kpiTotal)}%；前中段${fmt(viewFront.length + viewMid.length)}人，占有業績${kpiSales ? ((viewFront.length + viewMid.length) / kpiSales * 100).toFixed(1) : '0.0'}%。`)}</p>
              <p>${esc(`最低有紀錄件數為1件，共${fmt(viewLow.length)}人，占有業績人數${kpiSales ? ((viewLow.length / kpiSales) * 100).toFixed(1) : '0.0'}%。`)}</p>
              <p>${esc(`該${fmt(viewLow.length)}人合計${fmt(sumView(viewLow))}件，占總量${revPct(sumView(viewLow), kpiTotal)}%；無法據此判定能力。`)}</p>
            </div>
            <div class="rev-panel">
              <h4>組別的管理方向</h4>
              <div class="rev-prio-item"><b>01</b><div><div class="t">前段</div><div class="h">辨識轉銜與自行開發，檢視可複製方法。</div></div></div>
              <div class="rev-prio-item"><b>02</b><div><div class="t">中段</div><div class="h">確認接近${hi}件的人員與可推進案件。</div></div></div>
              <div class="rev-prio-item"><b>03</b><div><div class="t">後段</div><div class="h">分看年資、投入時間、來源及待審案件。</div></div></div>
              <div class="rev-prio-item"><b>04</b><div><div class="t">0件</div><div class="h">另需完整在職業務名冊，不以本檔推算。</div></div></div>
            </div>
          </div>
        </div>
        <div class="rev-side">
          <p class="nat-legend"><span><i class="lease"></i>包租</span><span><i class="mgmt"></i>代管</span></p>
          <div class="nat-staff-scroll"><table class="type-tbl ana-tbl nat-staff-tbl"><thead><tr>
            ${natTh('rank', '名次')}${natTh('name', '業務')}${natTh('office', '營業處')}${natTh('days', '年資')}${natTh('n', '件數結構')}${natTh('n', '總數')}${natTh('lease', '包租')}${natTh('mgmt', '代管')}${natTh('band', '組別')}
          </tr></thead><tbody>${rankRows || '<tr><td colspan="9">無資料</td></tr>'}</tbody></table></div>
        </div>
      </div>
      <div class="rev-board">
        <div class="rev-main">
          <div class="rev-panel">
            <h4>區域貢獻（與人數結構一起看）</h4>
            <div class="rev-dist">${regions.map(r => `
              <span class="lab">${esc(r.name)}</span>
              <span class="track"><i style="width:${(r.n / maxReg) * 100}%;background:#1e4a7a"></i></span>
              <span class="n">${fmt(r.n)}件 / ${revPct(r.n, kpiTotal)}%</span>`).join('')}</div>
          </div>
          <div class="rev-mid">
            <div class="rev-panel">
              <h4>最低件數群的分布（每人1件）</h4>
              ${lowArr.map(([k, n]) => `<p>${esc(k)}：${fmt(n)}人，占1件群${viewLow.length ? ((n / viewLow.length) * 100).toFixed(1) : '0.0'}%</p>`).join('') || '<p>目前沒有1件業務。</p>'}
            </div>
            <div class="rev-panel">
              <h4>培育觀察原則</h4>
              <p>先看非轉銜量，避免把公會／電服派入案件全視為新人自行開發能力。</p>
              <p>已生效不等於一次通過；不把短期件數直接年化。</p>
              <p>${esc(`目前範圍${fmt(kpiSales)}位有業績者與首案180天內新進，不是同一個人數分母。`)}</p>
            </div>
          </div>
        </div>
        <div class="rev-side">
          <div class="table-scroll"><table class="type-tbl ana-tbl"><thead><tr>
            <th>區域／部門</th><th>業務人數</th><th>前段</th><th>中段</th><th>後段</th><th>總件數</th><th>人均件</th><th>全台貢獻</th>
          </tr></thead><tbody>
            ${regions.map(r => `<tr>
              <td>${esc(r.name)}</td><td>${fmt(r.people)}</td><td>${fmt(r.front)}</td><td>${fmt(r.mid)}</td><td>${fmt(r.back)}</td>
              <td>${fmt(r.n)}</td><td>${r.people ? (r.n / r.people).toFixed(2) : '—'}</td><td>${revPct(r.n, kpiTotal)}%</td>
            </tr>`).join('')}
            ${viewCo.n ? `<tr><td>公司名義待核</td><td>0</td><td>0</td><td>0</td><td>0</td><td>${fmt(viewCo.n)}</td><td>—</td><td>${revPct(viewCo.n, kpiTotal)}%</td></tr>` : ''}
          </tbody></table></div>
        </div>
      </div>
      <div class="rev-board">
        <div class="rev-main">
          <div class="rev-kpis">
            <div class="card kpi"><div class="k">符合定義新進業務</div><div class="v">${fmt(newStaff.length)}<span class="unit"> 位</span></div><div class="s">首案1至180天｜職稱業務</div></div>
            <div class="card kpi"><div class="k">有${mLab}新媒合紀錄</div><div class="v">${fmt(newStaff.filter(p => p.n).length)}<span class="unit"> 位</span></div><div class="s">占新進 ${newStaff.length ? ((newStaff.filter(p => p.n).length / newStaff.length) * 100).toFixed(1) : '0.0'}%</div></div>
            <div class="card kpi"><div class="k">${mLab}無符合條件紀錄</div><div class="v">${fmt(newZero)}<span class="unit"> 位</span></div><div class="s">在職業務名冊本期0件</div></div>
            <div class="card kpi"><div class="k">新進非轉銜案件</div><div class="v">${fmt(newStaff.reduce((s, p) => s + p.non, 0))}<span class="unit"> 件</span></div><div class="s">另有轉銜 ${fmt(newStaff.reduce((s, p) => s + p.crab, 0))} 件</div></div>
          </div>
          <div class="rev-panel">
            <h4>到職天數與${mLab}表現</h4>
            <div class="table-scroll"><table class="type-tbl ana-tbl"><thead><tr>
              <th>到職天數</th><th>在職新進人數</th><th>有業績人數</th><th>有業績占比</th><th>非轉銜件數</th><th>非轉銜已生效</th>
            </tr></thead><tbody>
              ${[[b1, '1至30天'], [b2, '31至90天'], [b3, '91至180天']].map(([arr, lab]) => `<tr>
                <td>${lab}</td><td>${fmt(arr.length)}</td><td>${fmt(arr.filter(p => p.n).length)}</td>
                <td>${arr.length ? ((arr.filter(p => p.n).length / arr.length) * 100).toFixed(1) : '0.0'}%</td>
                <td>${fmt(arr.reduce((s, p) => s + p.non, 0))}</td>
                <td>${fmt(arr.reduce((s, p) => s + p.done, 0))}</td>
              </tr>`).join('')}
              <tr><td>合計</td><td>${fmt(newStaff.length)}</td><td>${fmt(newStaff.filter(p => p.n).length)}</td>
                <td>${newStaff.length ? ((newStaff.filter(p => p.n).length / newStaff.length) * 100).toFixed(1) : '0.0'}%</td>
                <td>${fmt(newStaff.reduce((s, p) => s + p.non, 0))}</td>
                <td>${fmt(newStaff.reduce((s, p) => s + p.done, 0))}</td></tr>
            </tbody></table></div>
          </div>
          <div class="rev-mid">
            <div class="rev-panel">
              <h4>0件新人的輔導盤點</h4>
              <p>${esc(`在職業務名冊中，本期無新媒合紀錄${fmt(newZero)}人。`)}</p>
              <p>先確認到職日、是否承辦其他案件與有無帶教。</p>
              <p>每位安排首案目標及每週跟進，勿直接列為後段績差。</p>
            </div>
            <div class="rev-panel">
              <h4>建議30天培育追蹤欄位</h4>
              <p>人選、師傅、開發來源、本人實際承辦程度。</p>
              <p>新接續／帶看／簽約件數、非轉銜新媒合。</p>
              <p>首次送件通過情形、缺失類型及補件完成日。</p>
              <p>主管每週盤點；第30天檢視持續產出與品質。</p>
            </div>
          </div>
        </div>
        <div class="rev-side">
          <div class="rev-panel">
            <h4>次梯隊、首案輔導與追蹤安排</h4>
            <p class="note">補足0件新人觀察｜不以年資推定能力或離職風險</p>
            <div class="table-scroll"><table class="type-tbl ana-tbl nat-next-tbl"><thead><tr>
              <th>觀察人選</th><th>營業處</th><th>到職天數</th><th>非轉銜</th><th>轉銜</th><th>非轉銜已生效</th>
            </tr></thead><tbody>
              ${next.map(p => `<tr>
                <td class="name-hit" data-nat-next="${esc(p.name)}" data-nat-office="${esc(p.office)}">${esc(p.name)}</td>
                <td>${esc(p.office)}</td><td>${fmt(p.days)}</td>
                <td>${fmt(p.non)}</td><td>${fmt(p.crab)}</td><td>${fmt(p.done)}</td>
              </tr>`).join('') || '<tr><td colspan="6">目前沒有2至3件非轉銜的新進觀察人選</td></tr>'}
            </tbody></table></div>
            ${staffCasePanel('nat')}
          </div>
        </div>
      </div>
      <p class="note foot-note">年資以本公司系統首案日推估，無法判斷是否為轉職資深業務。分母：人數占比÷${fmt(salesN)}，貢獻占比÷${fmt(total)}。後段為1至${backHi}件，5件列入中段。</p>`;
  }

  function renderLeaseDash(kind) {
    kind = dashKind(kind);
    const page = dashPage(kind);
    if (!$(page) || $(page).classList.contains('hidden')) return;
    const paintKey = filterSig() + '|' + iso(state.start) + '|' + iso(state.end);
    if (dashPaint[kind] === paintKey) return;
    const job = ++dashJob;
    const lab = dashLab(kind);
    const thisRows = leaseNewRows(state.start, state.end, null, kind);
    const lastStart = monthStart(addMonths(state.start, -1));
    const lastRows = leaseNewRows(lastStart, monthEnd(lastStart), null, kind);
    const yoyRows = leaseNewRows(
      new Date(state.start.getFullYear() - 1, state.start.getMonth(), state.start.getDate()),
      new Date(state.end.getFullYear() - 1, state.end.getMonth(), state.end.getDate()),
      null, kind
    );
    const thisS = dashShare(thisRows, kind);
    const lastS = dashShare(lastRows, kind);
    const yoyS = dashShare(yoyRows, kind);
    const yr3 = thisRows.filter(r => isMgmtCt(r) && isThreeYearTerm(r)).length;
    const typeShort = leaseTypeShort() || '新媒合';
    const tgt = dashTarget(kind);
    const gapPp = (thisS.rate - tgt) * 100;
    const yoyPp = (thisS.rate - yoyS.rate) * 100;
    const lastPp = (thisS.rate - lastS.rate) * 100;
    const p = Math.max(0, Math.min(100, thisS.rate * 100));
    const pp = (n) => `<span class="${n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${n.toFixed(1)}%</span>`;
    const crabN = kind === 'weak'
      ? thisRows.filter(r => isWeakId(r) && isCrabFt(r)).length
      : thisRows.filter(r => isLeaseCt(r) && isCrabFt(r)).length;
    const crabLab = kind === 'weak' ? '寄居蟹政策戶' : '寄居蟹包租';
    const mixLine = kind === 'weak'
      ? `第一類${fmt(thisS.w1 || 0)}件，第二類${fmt(thisS.w2 || 0)}件，一般戶${fmt(thisS.mgmt)}件`
      : kind === 'new'
        ? '有效租約數'
        : `包租${fmt(thisS.lease)}件，代管${fmt(thisS.mgmt)}件`;
    const pieceSub = kind === 'new'
        ? '是否帶租約＝新件＋既存租約'
      : `${crabLab}${fmt(crabN)}件，占${rateTxt(crabN, thisS.lease, 0)}`;
    const pieceTitle = kind === 'weak' ? '政策戶件數' : kind === 'new' ? '新件＋既存' : '包租件數';
    const rateCard = `
      <div class="card kpi kpi-rate">
        <div class="main">
          <div class="k">${lab.rate}</div>
          <div class="v">${(thisS.rate * 100).toFixed(2)}<span class="unit"> %</span></div>
          <div class="s">目標${dashTgtLabel(kind)}　差異 ${pp(gapPp)}</div>
        </div>
        <div class="rate-bar" style="--p:${p}%"><span>${p.toFixed(1)}%</span></div>
      </div>
      <div class="card kpi">
        <div class="k">${lab.peer}</div>
        <div class="v">${(yoyS.rate * 100).toFixed(2)}<span class="unit"> %</span></div>
        <div class="s">同期比差異 ${pp(yoyPp)}</div>
      </div>
      <div class="card kpi">
        <div class="k">${lab.last}</div>
        <div class="v">${(lastS.rate * 100).toFixed(2)}<span class="unit"> %</span></div>
        <div class="s">上月比差異 ${pp(lastPp)}</div>
      </div>`;
    const yr3Card = kind === 'weak' || kind === 'new' ? '' : `
      <div class="card kpi">
        <div class="k">簽三年代管件數</div>
        <div class="v">${fmt(yr3)}<span class="unit"> 件</span></div>
        <div class="s">占總件數${rateTxt(yr3, thisS.n, 1)}</div>
      </div>`;
    $d(kind, 'KpiRow').innerHTML = `
      <div class="card kpi">
        <div class="k">${esc(typeShort)}總件數</div>
        <div class="v">${fmt(thisS.n)}<span class="unit"> 件</span></div>
        <div class="s">${mixLine}</div>
      </div>
      <div class="card kpi">
        <div class="k">${esc(typeShort)}${pieceTitle}</div>
        <div class="v">${fmt(thisS.lease)}<span class="unit"> 件</span></div>
        <div class="s">${pieceSub}</div>
      </div>
      ${rateCard}${yr3Card}`;
    const steps = [
      () => {
        if (kind === 'lease') { renderLzGrowAnalysis(); renderCityRateGrow('lease'); }
        else if (kind === 'weak') { renderWkGrowAnalysis(); renderCityRateGrow('weak'); }
        else { renderNwGrowAnalysis(); renderCityRateGrow('new'); }
      },
      () => {
        renderLeaseTrend(kind);
        renderLeaseRank(thisRows, kind);
        renderLeaseMonth(kind);
        renderLeaseMap(thisRows, kind);
      },
      () => {
        renderLeaseCmp(kind);
        renderLeaseType(kind);
        renderLeaseReview(kind);
        dashPaint[kind] = paintKey;
      }
    ];
    let si = 0;
    const tick = () => {
      if (job !== dashJob) return;
      steps[si++]();
      if (si < steps.length) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function leaseMonthShare(year, month, kind) {
    return dashShare(leaseNewRows(new Date(year, month - 1, 1), monthEnd(new Date(year, month - 1, 1)), null, kind), kind);
  }
  function leaseYtdShare(year, throughM, kind) {
    return dashShare(leaseNewRows(new Date(year, 0, 1), monthEnd(new Date(year, throughM - 1, 1)), null, kind), kind);
  }
  function renderLeaseTrend(kind) {
    kind = dashKind(kind);
    const pfx = dashPrefix(kind);
    const lab = dashLab(kind);
    const year = state.end.getFullYear();
    const g = state[pfx + 'TrendGrain'] || 'month';
    const lastFull = lastCompleteMonth(now).end;
    const last3 = [1, 2, 3].map(n => {
      const d = new Date(lastFull.getFullYear(), lastFull.getMonth() - n + 1, 1);
      return dashShare(leaseNewRows(monthStart(d), monthEnd(d), null, kind), kind).rate * 100;
    });
    const pred = last3.reduce((a, b) => a + b, 0) / 3;
    const curM = now.getMonth();
    const pctLabel = {
      id: pfx + 'PtLabels',
      afterDatasetsDraw(chart) {
        const { ctx, chartArea } = chart;
        const legendBottom = chart.legend && Number.isFinite(chart.legend.bottom) ? chart.legend.bottom : (chartArea ? chartArea.top : 0);
        const em = 12;
        chart.data.datasets.forEach((ds, di) => {
          const meta = chart.getDatasetMeta(di);
          if (!meta.visible) return;
          const isPred = ds.label === '預測值';
          meta.data.forEach((pt, i) => {
            const v = ds.data[i];
            if (v == null || !pt) return;
            let below = isPred;
            let y = below ? pt.y + em : pt.y - em;
            if (!below && y < legendBottom + em) {
              below = true;
              y = pt.y + em;
            }
            if (y < legendBottom + em) return;
            ctx.save();
            ctx.fillStyle = ds.borderColor || '#334155';
            ctx.font = '10px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = below ? 'top' : 'bottom';
            ctx.fillText(Number(v).toFixed(1), pt.x, y);
            ctx.restore();
          });
        });
      }
    };
    const tideFill = (ctx) => {
      const { chart } = ctx;
      const area = chart && chart.chartArea;
      if (!area) return 'rgba(59,130,246,0.18)';
      const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
      g.addColorStop(0, 'rgba(37,99,235,0.42)');
      g.addColorStop(0.45, 'rgba(96,165,250,0.22)');
      g.addColorStop(1, 'rgba(191,219,254,0.04)');
      return g;
    };
    const lineOpt = (label, data, color, dash, tide) => ({
      label, data, borderColor: color,
      backgroundColor: tide ? tideFill : '#fff',
      tension: .35, pointRadius: 4, fill: tide ? 'origin' : false, spanGaps: true,
      borderDash: dash || [], borderWidth: 2.75,
      pointBackgroundColor: '#fff', pointBorderColor: color, pointBorderWidth: 2
    });
    const cleanOpts = {
      plugins: {
        filler: { propagate: false },
        legend: {
          display: true, position: 'top', align: 'end',
          labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 18, boxHeight: 6, padding: 4, font: { family: 'Arial', size: 11 }, color: '#64748b' }
        }
      },
      clip: false,
      layout: { padding: { top: 4, right: 8, left: 4, bottom: 2 } },
      scales: {
        x: { grid: { display: false }, ticks: { font: { family: 'Arial', size: 11 }, color: '#94a3b8' }, border: { display: false } },
        y: kind === 'lease'
          ? { min: 0, max: 70, grid: { color: '#f1f5f9' }, ticks: { callback: v => v + '%', font: { family: 'Arial', size: 10 }, color: '#94a3b8' }, border: { display: false } }
          : { grid: { color: '#f1f5f9' }, ticks: { stepSize: 10, callback: v => v + '%', font: { family: 'Arial', size: 10 }, color: '#94a3b8' }, border: { display: false } }
      }
    };
    const rateOf = rows => dashShare(rows, kind).rate * 100;
    if (g === 'day' || g === 'week') {
      const buckets = [];
      if (g === 'day') {
        for (let d = new Date(state.start); d <= state.end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
          buckets.push({ label: `${d.getMonth() + 1}/${d.getDate()}`, s: new Date(d), e: new Date(d) });
        }
      } else {
        let cur = new Date(state.start);
        cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() - cur.getDay());
        let n = 1;
        while (cur <= state.end) {
          const s = new Date(Math.max(cur, state.start));
          const wEnd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 6);
          const e = wEnd < state.end ? wEnd : new Date(state.end);
          buckets.push({ label: 'W' + n, s, e });
          cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 7);
          n += 1;
        }
      }
      const actual = buckets.map(b => rateOf(leaseNewRows(b.s, b.e, null, kind)));
      const yoy = buckets.map(b => rateOf(leaseNewRows(new Date(b.s.getFullYear() - 1, b.s.getMonth(), b.s.getDate()), new Date(b.e.getFullYear() - 1, b.e.getMonth(), b.e.getDate()), null, kind)));
      const target = buckets.map(() => dashTarget(kind) * 100);
      if ($d(kind, 'TrendTitle')) $d(kind, 'TrendTitle').textContent = `${leaseTypeShort() || leaseTypeFull()} ${lab.trend}`;
      $d(kind, 'TrendNote').textContent = (g === 'day' ? '逐日' : '週別') + lab.rate + '：' + lab.note + '目標線固定 ' + dashTgtLabel(kind) + '。';
      upsert(pfx + 'ChartTrend', 'line', buckets.map(b => b.label), [
        lineOpt('目標', target, C_TARGET),
        lineOpt('本年實績', actual, C_ACTUAL, null, true),
        lineOpt('去年同期', yoy, C_YOY)
      ], cleanOpts, [pctLabel]);
      return;
    }
    const labels = Array.from({ length: 12 }, (_, i) => (i + 1) + '月');
    const monthly = labels.map((_, i) => leaseMonthShare(year, i + 1, kind));
    const yoyM = labels.map((_, i) => leaseMonthShare(year - 1, i + 1, kind));
    const actual = monthly.map((s, i) => i <= curM ? s.rate * 100 : null);
    const yoy = yoyM.map(s => s.rate * 100);
    const target = labels.map(() => dashTarget(kind) * 100);
    const useCum = g === 'year';
    const aData = useCum
      ? labels.map((_, i) => i <= curM ? leaseYtdShare(year, i + 1, kind).rate * 100 : null)
      : actual;
    const yData = useCum ? labels.map((_, i) => leaseYtdShare(year - 1, i + 1, kind).rate * 100) : yoy;
    const fData = useCum
      ? labels.map((_, i) => i < curM ? null : (i === curM ? aData[curM] : pred))
      : labels.map((_, i) => {
          if (i < curM) return null;
          if (i === curM) return actual[i];
          return pred;
        });
    if ($d(kind, 'TrendTitle')) $d(kind, 'TrendTitle').textContent = `${leaseTypeShort() || leaseTypeFull()} ${lab.trend}`;
    $d(kind, 'TrendNote').textContent = (useCum ? '年度累計' : '月別趨勢') +
      '：' + lab.note + '目標線固定 ' + dashTgtLabel(kind) + '。實績至本月，之後以近 3 個完整月均值推估。';
    upsert(pfx + 'ChartTrend', 'line', labels, [
      lineOpt('目標', target, C_TARGET),
      lineOpt('本年各月實績', aData, C_ACTUAL, null, true),
      lineOpt('預測值', fData, C_ACTUAL, [8, 6]),
      lineOpt('去年同期', yData, C_YOY)
    ], cleanOpts, [pctLabel]);
  }
  function renderLeaseRank(rows, kind) {
    kind = dashKind(kind);
    const lab = dashLab(kind);
    if ($d(kind, 'RankTitle')) $d(kind, 'RankTitle').textContent = lab.rank;
    if ($d(kind, 'RankNote')) $d(kind, 'RankNote').textContent = `依篩選單位轄下營業處${lab.rate}排名`;
    const map = {};
    (rows || []).forEach(r => {
      if (!(SALES_OFFICES.includes(r.so) || !selectedOffices())) return;
      if (!map[r.so]) map[r.so] = [];
      map[r.so].push(r);
    });
    const arr = Object.entries(map).map(([so, rows]) => {
      const s = dashShare(rows, kind);
      return [so, s.rate, s.n, s.lease];
    }).sort((a, b) => b[1] - a[1] || b[3] - a[3] || a[0].localeCompare(b[0], 'zh-Hant'));
    const max = Math.max(...arr.map(x => x[1]), 0.01);
    const hi = dashTarget(kind);
    const lo = kind === 'new' ? 0.7 : 0.3;
    $d(kind, 'RankList').innerHTML = arr.map((x, i) => rankRowHtml(i, x[0], (x[1] / max) * 100, (x[1] * 100).toFixed(1) + '%', rankToneRate(x[1], hi, lo))).join('')
      || '<div class="empty">無符合條件的資料</div>';
  }
  function renderLeaseMonth(kind) {
    kind = dashKind(kind);
    const lab = dashLab(kind);
    const year = state.end.getFullYear();
    const cur = now.getMonth();
    const ytd = cur + 1;
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const pack = months.map(m => {
      const s = leaseMonthShare(year, m, kind);
      const yoy = leaseMonthShare(year - 1, m, kind);
      const prev = m === 1 ? leaseMonthShare(year - 1, 12, kind) : leaseMonthShare(year, m - 1, kind);
      return { s, yoy, prev };
    });
    const ytdS = leaseYtdShare(year, ytd, kind);
    const yrS = leaseYtdShare(year, 12, kind);
    const ytdY = leaseYtdShare(year - 1, ytd, kind);
    const yrY = leaseYtdShare(year - 1, 12, kind);
    const dpp = (a, b) => {
      const n = (a - b) * 100;
      return `<td${n < 0 ? ' class="neg"' : ''}>${n > 0 ? '+' : ''}${n.toFixed(1)}</td>`;
    };
    const curS = pack[cur].s;
    const typeLab = leaseTypeFull();
    if ($d(kind, 'MonthTitle')) $d(kind, 'MonthTitle').textContent = `${typeLab} ${lab.month}`;
    $d(kind, 'MonthNote').textContent =
      `${cur + 1}月${lab.rate} ${rateTxt(curS.lease, curS.n, 1)}（${fmt(curS.lease)}／${fmt(curS.n)}），目標 ${dashTgtLabel(kind)}，差異 ${((curS.rate - dashTarget(kind)) * 100).toFixed(1)}%。`;
    const col = (fn) => months.map((_, i) => fn(pack[i], i)).join('');
    const pieceLab = kind === 'new' ? '新件' : lab.piece.replace('件', '');
    const genRow = kind === 'new' ? '' : `<tr><td class="item">${lab.gen.replace('件', '')}</td>${col(p => `<td>${fmt(p.s.mgmt)}</td>`)}<td>${fmt(ytdS.mgmt)}</td><td>${fmt(yrS.mgmt)}</td></tr>`;
    const span = kind === 'new' ? 9 : 10;
    $d(kind, 'MonthTable').innerHTML = `<table class="month-cmp lz-month"><thead><tr><th></th><th>項目</th>${months.map((m, i) => `<th${i === cur ? ' class="cur"' : ''}>${m}月</th>`).join('')}<th>1~${ytd}月</th><th>年度</th></tr></thead><tbody>
      <tr><th rowspan="${span}">${lab.sec}</th><td class="item">總件數</td>${col(p => `<td>${fmt(p.s.n)}</td>`)}<td>${fmt(ytdS.n)}</td><td>${fmt(yrS.n)}</td></tr>
      <tr><td class="item">${esc(pieceLab)}</td>${col(p => `<td>${fmt(p.s.lease)}</td>`)}<td>${fmt(ytdS.lease)}</td><td>${fmt(yrS.lease)}</td></tr>
      ${genRow}
      <tr><td class="item">${lab.tgt}</td>${months.map(() => `<td>${dashTgtPct(kind)}</td>`).join('')}<td>${dashTgtPct(kind)}</td><td>${dashTgtPct(kind)}</td></tr>
      <tr><td class="item">${lab.act}</td>${col(p => `<td>${rateTxt(p.s.lease, p.s.n, 1)}</td>`)}<td>${rateTxt(ytdS.lease, ytdS.n, 1)}</td><td>${rateTxt(yrS.lease, yrS.n, 1)}</td></tr>
      <tr><td class="item">差異%</td>${col(p => dpp(p.s.rate, dashTarget(kind)))}${dpp(ytdS.rate, dashTarget(kind))}${dpp(yrS.rate, dashTarget(kind))}</tr>
      <tr class="lz-split"><td class="item">${lab.yoyR}</td>${col(p => `<td>${rateTxt(p.yoy.lease, p.yoy.n, 1)}</td>`)}<td>${rateTxt(ytdY.lease, ytdY.n, 1)}</td><td>${rateTxt(yrY.lease, yrY.n, 1)}</td></tr>
      <tr><td class="item">同期比</td>${col(p => dpp(p.s.rate, p.yoy.rate))}${dpp(ytdS.rate, ytdY.rate)}${dpp(yrS.rate, yrY.rate)}</tr>
      <tr><td class="item">${lab.lastR}</td>${col(p => `<td>${rateTxt(p.prev.lease, p.prev.n, 1)}</td>`)}${months.slice(0, ytd).length ? `<td>${rateTxt(pack[Math.max(0, ytd - 2)].s.lease, pack[Math.max(0, ytd - 2)].s.n, 1)}</td>` : '<td>—</td>'}<td>—</td></tr>
      <tr><td class="item">差異%</td>${col(p => dpp(p.s.rate, p.prev.rate))}<td>—</td><td>—</td></tr>
    </tbody></table>`;
  }
  function renderLeaseMap(rows, kind) {
    kind = dashKind(kind);
    const lab = dashLab(kind);
    const groups = {};
    (rows || []).forEach(r => {
      const city = normCity(r.city);
      if (!city) return;
      if (!groups[city]) groups[city] = [];
      groups[city].push(r);
    });
    const rates = {};
    Object.keys(groups).forEach(city => { rates[city] = dashShare(groups[city], kind); });
    const draw = (features) => {
      features.forEach(f => { if (!rates[f.name]) rates[f.name] = { n: 0, lease: 0, rate: 0 }; });
      const max = Math.max(...features.map(f => (rates[f.name] || {}).rate || 0), 0.01);
      const pts = [];
      features.forEach(f => f.polys.forEach(poly => poly.forEach(ring => ring.forEach(p => pts.push(p)))));
      const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
      const minLon = Math.min(...lons), maxLon = Math.max(...lons);
      const minLat = Math.min(...lats), maxLat = Math.max(...lats);
      const pad = 3, targetH = 220;
      const s = (targetH - pad * 2) / (maxLat - minLat);
      const W = Math.ceil((maxLon - minLon) * s + pad * 2);
      const H = targetH;
      const project = ([lon, lat]) => [pad + (lon - minLon) * s, pad + (maxLat - lat) * s];
      const paths = features.map(f => {
        const sh = rates[f.name] || { n: 0, rate: 0 };
        const fill = !sh.n ? '#d7dee8' : mixBlue(0.28 + 0.72 * (sh.rate / max));
        const d = f.polys.map(poly => poly.map(ring => ringPath(ring, project)).join('')).join('');
        return `<path fill="${fill}" fill-rule="evenodd" d="${d}"><title>${f.name} ${rateTxt(sh.lease || 0, sh.n, 1)}</title></path>`;
      }).join('');
      $d(kind, 'Map').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${lab.map}">${paths}</svg>`;
      const ranked = CITIES.map(normCity)
        .map(name => [name, rates[name] || { n: 0, lease: 0, rate: 0 }])
        .sort((a, b) => b[1].rate - a[1].rate || a[0].localeCompare(b[0], 'zh-Hant'));
      $d(kind, 'MapTitle').innerHTML = `${lab.map} <span class="tw-n">｜ ${fmt(CITIES.length)}處</span>`;
      $d(kind, 'Rank').innerHTML = ranked.map((x, i) =>
        `<div class="tw-rank-row"><span class="tw-no">${i + 1}</span><span class="city">${x[0]}</span><span class="cnt">${(x[1].rate * 100).toFixed(1)}%</span></div>`
      ).join('');
    };
    loadTwMap().then(draw).catch(() => { $d(kind, 'Map').innerHTML = '<div class="empty">地圖資料載入失敗</div>'; });
  }
  function cmpTh(kind, key, label, extra) {
    const pfx = dashPrefix(kind);
    const on = (state[pfx + 'CmpSort'] || 'rate') === key ? ' sort-on' : '';
    return `<th data-tbl-sort="${key}" class="${extra || ''}${on}">${label}</th>`;
  }
  function renderLeaseCmp(kind) {
    kind = dashKind(kind);
    const pfx = dashPrefix(kind);
    const lab = dashLab(kind);
    const grain = state[pfx + 'CmpGrain'] || 'month';
    const y = state.end.getFullYear();
    const start = grain === 'year' ? new Date(y, 0, 1) : state.start;
    const end = grain === 'year' ? new Date(y, 11, 31) : state.end;
    const lastStart = addMonths(start, -1), lastEnd = addMonths(end, -1);
    const yoyStart = new Date(start.getFullYear() - 1, start.getMonth(), start.getDate());
    const yoyEnd = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate());
    const open = new Set(state[pfx + 'CmpOpen'] || []);
    const metrics = (id) => {
      const offices = unitOfficeSet(id);
      const nowRows = leaseNewRows(start, end, offices, kind);
      const lastRows = leaseNewRows(lastStart, lastEnd, offices, kind);
      const yoyRows = leaseNewRows(yoyStart, yoyEnd, offices, kind);
      const s = dashShare(nowRows, kind);
      const last = dashShare(lastRows, kind);
      const yoy = dashShare(yoyRows, kind);
      return {
        n: s.n, lease: s.lease, mgmt: s.mgmt, rate: s.rate,
        w1: s.w1 || 0, w2: s.w2 || 0,
        gap: (s.rate - dashTarget(kind)) * 100,
        yoyRate: yoy.rate, lastRate: last.rate,
        yoyPp: (s.rate - yoy.rate) * 100,
        lastPp: (s.rate - last.rate) * 100,
        yr3: nowRows.filter(r => isMgmtCt(r) && isThreeYearTerm(r)).length,
        toLease: kind === 'lease' ? rnConvFtRows('代管轉包租', start, end, offices).length : 0,
        tgt: dashTarget(kind) * 100
      };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      return { ...node, kids, m: metrics(node.id) };
    };
    const ownerOf = (id, name) => LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.m && n.m.n) || decorate(scopedUnitTree());
    const sortKey = state[pfx + 'CmpSort'] || '';
    if (sortKey) sortUnitTree(root, n => (sortKey === 'name' ? n.name : (sortKey === 'owner' ? ownerOf(n.id, n.name) : n.m[sortKey])), state[pfx + 'CmpDir'] || 'desc');
    if (!findUnitNode(root, state[pfx + 'CmpFocus'] || '')) state[pfx + 'CmpFocus'] = root.id;
    const focusId = state[pfx + 'CmpFocus'] || root.id;
    const dpp = v => `<span class="${v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${v.toFixed(1)}%</span>`;
    const bar = rate => `<div class="rate-cell"><span class="rate-mini"><i style="width:${Math.max(0, Math.min(100, rate * 100))}%"></i></span><span class="rate-pct">${(rate * 100).toFixed(1)}%</span></div>`;
    const rows = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const pad = 6 + depth * 14;
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-${pfx}-unit="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const m = node.m;
      const on = node.id === focusId ? ' on' : '';
      const genTd = kind === 'new' ? '' : `<td class="col-gen">${fmt(m.mgmt)}</td>`;
      rows.push(`<tr class="${on}" data-${pfx}-cmp-row="${node.id}">
        <td class="left unit-name" style="padding-left:${pad}px">${tog}<span>${node.name}</span></td>
        <td class="left">${ownerOf(node.id, node.name)}</td>
        <td>${fmt(m.n)}</td><td>${fmt(m.lease)}</td>${genTd}
        <td class="col-tgt">${dashTgtPct(kind)}</td>
        <td class="rate-h">${bar(m.rate)}</td>
        <td class="col-diff">${dpp(m.gap)}</td>
        <td>${(m.yoyRate * 100).toFixed(1)}%</td><td>${cmpChg(m.rate, m.yoyRate)}</td>
        <td>${(m.lastRate * 100).toFixed(1)}%</td><td>${cmpChg(m.rate, m.lastRate)}</td>
        ${kind === 'lease' ? `<td>${fmt(m.toLease)}</td>` : ''}
        ${kind === 'weak' || kind === 'new' ? '' : `<td>${fmt(m.yr3)}</td>`}
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    const focusNode = findUnitNode(root, focusId) || root;
    const yoyH = lab.yoyH;
    const lastH = lab.lastH;
    const genTh = kind === 'new' ? '' : cmpTh(kind, 'mgmt', lab.gen, 'col-gen');
    const toLeaseTh = kind === 'lease' ? cmpTh(kind, 'toLease', '續約代轉包件數') : '';
    const yr3Th = kind === 'weak' || kind === 'new' ? '' : cmpTh(kind, 'yr3', '簽三年代管件數');
    $d(kind, 'CmpTable').innerHTML = `<table class="unit-cmp lz-cmp lz-kind-${kind}"><thead><tr>
      ${cmpTh(kind, 'name', '單位')}${cmpTh(kind, 'owner', '擔當者')}${cmpTh(kind, 'n', '總件數')}${cmpTh(kind, 'lease', lab.piece)}${genTh}
      ${cmpTh(kind, 'tgt', '目標%', 'col-tgt')}${cmpTh(kind, 'rate', lab.rate, 'rate-h')}${cmpTh(kind, 'gap', '差異%', 'col-diff')}
      ${cmpTh(kind, 'yoyRate', yoyH)}${cmpTh(kind, 'yoyPp', '同期比')}${cmpTh(kind, 'lastRate', lastH)}${cmpTh(kind, 'lastPp', '上月比')}
      ${toLeaseTh}${yr3Th}
    </tr></thead><tbody>${rows.join('')}</tbody></table>`;
    renderLeaseCmpIntel(focusNode, kind);
  }
  function leaseCmpJudgeLines(root, kind) {
    const lab = dashLab(kind);
    const m = root.m || {};
    const name = root.name || '所選單位';
    if (!m.n) return [`${name}在此期間無符合件數。`];
    const pp = v => `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
    const lines = [
      `${name}${lab.rate} ${(m.rate * 100).toFixed(1)}%（${fmt(m.lease)}／${fmt(m.n)}），目標 ${dashTgtLabel(kind)}，差異 ${pp(m.gap)}%。`,
      `去年同期 ${(m.yoyRate * 100).toFixed(1)}%，同期比 ${pp(m.yoyPp)}%。`,
      `上月 ${(m.lastRate * 100).toFixed(1)}%，上月比 ${pp(m.lastPp)}%。`
    ];
    if (kind === 'weak') {
      lines.push(`政策戶中第一類 ${fmt(m.w1)} 件、第二類 ${fmt(m.w2)} 件；一般戶 ${fmt(m.mgmt)} 件。`);
    } else if (kind === 'new') {
      lines.push(`新件＋既存租約 ${fmt(m.lease)} 件，分母為新媒合 ${fmt(m.n)} 件。`);
    } else {
      lines.push(`包租 ${fmt(m.lease)} 件、代管 ${fmt(m.mgmt)} 件；續約代轉包 ${fmt(m.toLease || 0)} 件；簽三年代管 ${fmt(m.yr3)} 件。`);
    }
    return lines;
  }
  function leaseCmpClusterLines(root, kind) {
    const lab = dashLab(kind);
    const kids = (root.kids || []).filter(k => k.m && k.m.n);
    if (!kids.length) return ['所選範圍目前沒有可展開的下層單位，依本列數字判讀即可。'];
    const byRate = [...kids].sort((a, b) => b.m.rate - a.m.rate || b.m.n - a.m.n || a.name.localeCompare(b.name, 'zh-Hant'));
    const byN = [...kids].sort((a, b) => b.m.n - a.m.n || a.name.localeCompare(b.name, 'zh-Hant'));
    const hi = byRate[0];
    const lo = byRate[byRate.length - 1];
    const top = byN[0];
    const lines = [];
    if (hi) lines.push(`${hi.name}${lab.rate} ${(hi.m.rate * 100).toFixed(1)}%（${fmt(hi.m.lease)}／${fmt(hi.m.n)}），為下層最高。`);
    if (lo && lo !== hi) lines.push(`${lo.name} ${(lo.m.rate * 100).toFixed(1)}%（${fmt(lo.m.lease)}／${fmt(lo.m.n)}），為下層最低。`);
    if (top && root.m && root.m.n) lines.push(`${top.name}總件 ${fmt(top.m.n)} 件，占${root.name} ${revPct(top.m.n, root.m.n)}%。`);
    const below = kids.filter(k => k.m.rate < dashTarget(kind));
    if (below.length) lines.push(`下層 ${fmt(below.length)} 個單位低於目標 ${dashTgtLabel(kind)}，宜優先看件數較多且比率偏低者。`);
    return lines;
  }
  function renderLeaseCmpIntel(root, kind) {
    const name = root.name || '所選單位';
    const judge = $d(kind, 'CmpJudge');
    const note = $d(kind, 'CmpFocusNote');
    if (judge) judge.innerHTML = `<h4>智慧分析（${esc(name)}）</h4>${leaseCmpJudgeLines(root, kind).map(t => `<p>${esc(t)}</p>`).join('')}`;
    if (note) note.innerHTML = `<h4>單位觀察：下層結構</h4>${leaseCmpClusterLines(root, kind).map(t => `<p>${esc(t)}</p>`).join('')}`;
  }
  function renderLeaseType(kind) {
    kind = dashKind(kind);
    const pfx = dashPrefix(kind);
    const lab = dashLab(kind);
    const tk = pfx + 'Type';
    const grain = state[tk + 'Grain'] || 'month';
    const y = state.end.getFullYear();
    const start = grain === 'year' ? new Date(y, 0, 1) : state.start;
    const end = grain === 'year' ? new Date(y, 11, 31) : state.end;
    const open = new Set(state[tk + 'Open'] || []);
    const typeOpt = kind === 'weak'
      ? { ignoreType: true, onlyWeak: true }
      : kind === 'new'
        ? { onlyFresh: true }
        : { ignoreType: true, onlyLease: true };
    $d(kind, 'TypePeriod').textContent = `統計期間：${slash(start)}～${slash(end)}　案件類型：${lab.typeFilter}`;
    const countsOf = (rows) => {
      const out = {};
      TYPE_COLS.forEach(c => { out[c.id] = rows.filter(r => c.match(r.ft)).length; });
      out.total = rows.length;
      return out;
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const rows = typeRows(unitOfficeSet(node.id), start, end, typeOpt);
      return { ...node, kids, rows, c: countsOf(rows) };
    };
    const ownerOf = (id, name) => LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.total) || decorate(scopedUnitTree());
    const typeSort = state[tk + 'TblSort'] || '';
    if (typeSort) {
      sortUnitTree(root, n => {
        if (typeSort === 'name') return n.name;
        if (typeSort === 'owner') return ownerOf(n.id, n.name);
        return n.c[typeSort] == null ? n.c.total : n.c[typeSort];
      }, state[tk + 'TblDir'] || 'desc');
    }
    if (!findUnitNode(root, state[tk + 'Focus'] || '')) state[tk + 'Focus'] = root.id;
    const focus = state[tk + 'Focus'] || root.id;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-${pfx}-type-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      html.push(`<tr class="${node.id === focus ? 'on' : ''}" data-${pfx}-type-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(node.c.total)}</td>
        ${TYPE_COLS.map(c => `<td>${fmt(node.c[c.id])}</td>`).join('')}
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $d(kind, 'TypeTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh(tk, 'name', '單位／擔當者')}${tblTh(tk, 'total', '總件數')}${TYPE_COLS.map(c => tblTh(tk, c.id, c.label)).join('')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;
    const findNode = (node, id) => node.id === id ? node : (node.kids || []).reduce((hit, k) => hit || findNode(k, id), null);
    const focusNode = findNode(root, focus) || root;
    const c = focusNode.c;
    const scopeName = focusNode.name || '全公司';
    const newN = c['新媒合'] || 0, reN = c['再媒合'] || 0, renew = c['續約'] || 0;
    const tag = lab.sec;
    $d(kind, 'TypeKpis').innerHTML = `
      <div class="card kpi"><div class="k">${tag}案件數</div><div class="v">${fmt(c.total)}<span class="unit"> 件</span></div><div class="s">畫面統計母體</div></div>
      <div class="card kpi"><div class="k">${tag}新媒合件數</div><div class="v">${fmt(newN)}<span class="unit"> 件</span></div><div class="s">占全部 ${revPct(newN, c.total)}%</div></div>
      <div class="card kpi"><div class="k">${tag}續約件數</div><div class="v">${fmt(renew)}<span class="unit"> 件</span></div><div class="s">占全部 ${revPct(renew, c.total)}%</div></div>
      <div class="card kpi"><div class="k">${tag}再媒合件數</div><div class="v">${fmt(reN)}<span class="unit"> 件</span></div><div class="s">占全部 ${revPct(reN, c.total)}%</div></div>`;
    const dist = [
      { id: '新媒合', n: newN, color: '#1e4a7a' },
      { id: '續約', n: renew, color: '#6d9fc8' },
      { id: '再媒合', n: reN, color: '#93c5fd' },
      { id: '代管轉包租', n: c['代管轉包租'] || 0, color: '#d97706' },
      { id: '包租轉代管', n: c['包租轉代管'] || 0, color: '#94a3b8' }
    ];
    $d(kind, 'TypeDist').innerHTML = typeShareBars(dist.map(x => ({ lab: x.id, n: x.n, color: x.color })), c.total, ['#1e4a7a']);
    const focusRows = focusNode.rows || [];
    const newLeaves = TYPE_HEAT[0].leaves.map(l => ({ lab: l.short, n: focusRows.filter(r => r.ft === l.id).length, color: /寄居/.test(l.id) ? '#9e1a32' : undefined }));
    const reLeaves = TYPE_HEAT[1].leaves.map(l => ({ lab: l.short === '到期再媒' ? '到期再媒合' : '解約再媒合', n: focusRows.filter(r => r.ft === l.id).length }));
    $d(kind, 'TypeNewDist').innerHTML = typeShareBars(newLeaves, newN, ['#1e4a7a', '#245c8c', '#2f6aa3', '#3d7a6a', '#4a86b8', '#5a9a8a', '#6d9fc8', '#7eb89a', '#93c5fd', '#a8c9a0', '#b6d4ee'], { twoCol: true, note: `分母為${tag}新媒合 ${fmt(newN)} 件。` });
    $d(kind, 'TypeReDist').innerHTML = typeShareBars(reLeaves, reN, ['#1e4a7a', '#93c5fd'], { note: `分母為${tag}再媒合 ${fmt(reN)} 件。` });
    $d(kind, 'TypeJudge').innerHTML = `<h4>管理判讀</h4>${typeJudgeLines(focusNode, scopeName).map(t => `<p>${esc(t)}</p>`).join('')}`;
    $d(kind, 'TypeFocusNote').innerHTML = `<h4>單位觀察：依篩選範圍看結構</h4>${typeClusterLines(focusNode, scopeName).map(t => `<p>${esc(t)}</p>`).join('')}`;
    const tBtn = $d(kind, 'TypeStaffBtn');
    if (tBtn) tBtn.classList.toggle('on', !!state[tk + 'StaffOpen']);
    renderTypeStaff(focusRows, scopeName, { boxId: pfx + 'TypeStaffBox', kind: tk, openKey: tk + 'StaffOpen', title: lab.typeAna + '業務明細查詢' });
  }
  function renderLeaseReview(kind) {
    kind = dashKind(kind);
    const pfx = dashPrefix(kind);
    const lab = dashLab(kind);
    const rk = pfx + 'Rev';
    const grain = state[rk + 'Grain'] || 'month';
    const y = state.end.getFullYear();
    const start = grain === 'year' ? new Date(y, 0, 1) : state.start;
    const end = grain === 'year' ? new Date(y, 11, 31) : state.end;
    const open = new Set(state[rk + 'Open'] || []);
    const revOpt = kind === 'weak'
      ? { onlyWeak: true, onlyNew: true }
      : kind === 'new'
        ? { onlyFresh: true }
        : { onlyLease: true, onlyNew: true };
    $d(kind, 'RevPeriod').textContent = `統計期間：${slash(start)}～${slash(end)}　案件類型：${kind === 'new' ? (leaseTypeFull() || '新媒合(全)') : '新媒合(全)'}　${lab.only}`;
    const countsOf = (rows) => {
      const tagged = rows.map(reviewOf);
      const done = tagged.filter(s => s && s.id === '已生效').length;
      const wait = tagged.filter(s => s && s.id === '待產編').length;
      const re = tagged.filter(s => s && s.id === '複審').length;
      const pre = tagged.filter(s => s && s.id === '預審').length;
      const total = rows.length;
      return { done, wait, re, pre, pending: wait + re + pre, total, rate: total ? done / total : 0 };
    };
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const rows = revRows(unitOfficeSet(node.id), start, end, revOpt);
      return { ...node, kids, rows, c: countsOf(rows) };
    };
    const ownerOf = (id, name) => LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.c && n.c.total) || decorate(scopedUnitTree());
    const revSort = state[rk + 'TblSort'] || '';
    if (revSort) {
      sortUnitTree(root, n => {
        if (revSort === 'name') return n.name;
        if (revSort === 'owner') return ownerOf(n.id, n.name);
        return n.c[revSort] == null ? n.c.total : n.c[revSort];
      }, state[rk + 'TblDir'] || 'desc');
    }
    if (!findUnitNode(root, state[rk + 'Focus'] || '')) state[rk + 'Focus'] = root.id;
    const focus = state[rk + 'Focus'] || root.id;
    const html = [];
    const walk = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || open.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-${pfx}-rev-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      html.push(`<tr class="${node.id === focus ? 'on' : ''}" data-${pfx}-rev-focus="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td>${fmt(node.c.total)}</td><td>${fmt(node.c.done)}</td><td>${fmt(node.c.wait)}</td>
        <td>${fmt(node.c.re)}</td><td>${fmt(node.c.pre)}</td><td>${fmt(node.c.pending)}</td>
        <td>${revPct(node.c.done, node.c.total)}%</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walk(k, depth + 1));
    };
    walk(root, 0);
    $d(kind, 'RevTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${tblTh(rk, 'name', '單位／擔當者')}${tblTh(rk, 'total', '總件數')}${tblTh(rk, 'done', '已生效')}${tblTh(rk, 'wait', '待產編')}${tblTh(rk, 're', '複審')}${tblTh(rk, 'pre', '預審')}${tblTh(rk, 'pending', '待推進')}${tblTh(rk, 'rate', '生效率')}
    </tr></thead><tbody>${html.join('')}</tbody></table>`;
    const findNode = (node, id) => node.id === id ? node : (node.kids || []).reduce((hit, k) => hit || findNode(k, id), null);
    const focusNode = findNode(root, focus) || root;
    const c = focusNode.c;
    const scopeName = focusNode.name || '全公司';
    const salesN = new Set((focusNode.rows || []).map(r => r.sl).filter(Boolean)).size;
    $d(kind, 'RevKpis').innerHTML = `
      <div class="card kpi"><div class="k">案件總數</div><div class="v">${fmt(c.total)}<span class="unit"> 件</span></div><div class="s">${fmt(salesN)} 位業務</div></div>
      <div class="card kpi"><div class="k">已生效</div><div class="v">${fmt(c.done)}<span class="unit"> 件</span></div><div class="s">案件生效率 ${revPct(c.done, c.total)}%</div></div>
      <div class="card kpi"><div class="k">尚待推進</div><div class="v">${fmt(c.pending)}<span class="unit"> 件</span></div><div class="s">占全案 ${revPct(c.pending, c.total)}%</div></div>
      <div class="card kpi"><div class="k">複審案件</div><div class="v">${fmt(c.re)}<span class="unit"> 件</span></div><div class="s">占待推進 ${c.pending ? revPct(c.re, c.pending) : '0.0'}%</div></div>`;
    const dist = [
      { id: '已生效', n: c.done, color: '#1e4a7a' },
      { id: '待產編', n: c.wait, color: '#6d9fc8' },
      { id: '複審', n: c.re, color: '#d97706' },
      { id: '預審', n: c.pre, color: '#93c5fd' }
    ];
    const maxBar = Math.max(...dist.map(x => x.n), 1);
    $d(kind, 'RevDist').innerHTML = `<div class="rev-dist">${dist.map(x => `
      <span class="lab">${x.id}</span>
      <span class="track"><i style="width:${(x.n / maxBar) * 100}%;background:${x.color}"></i></span>
      <span class="n">${fmt(x.n)}件 / ${revPct(x.n, c.total)}%</span>`).join('')}</div>`;
    const prio = revPriorityItems(focusNode.rows || []);
    $d(kind, 'RevPrio').innerHTML = prio.length
      ? prio.map((x, i) => `<div class="rev-prio-item"><b>${String(i + 1).padStart(2, '0')}</b><div><div class="t">${esc(x.id)} ${fmt(x.n)}件</div><div class="h">${esc(x.hint)}</div></div></div>`).join('')
      : '<p>目前沒有待推進狀態可排序。</p>';
    $d(kind, 'RevJudge').innerHTML = `<h4>管理判讀</h4>${revJudgeLines(focusNode, scopeName).map(t => `<p>${esc(t)}</p>`).join('')}`;
    $d(kind, 'RevFocusNote').innerHTML = `<h4>${c.pending ? '案件集中：先處理量大的積壓' : '案件集中：目前無積壓'}</h4>${revClusterLines(focusNode, scopeName).map(t => `<p>${esc(t)}</p>`).join('')}`;
    const rBtn = $d(kind, 'RevStaffBtn');
    if (rBtn) rBtn.classList.toggle('on', !!state[rk + 'StaffOpen']);
    renderRevStaff(focusNode.rows || [], scopeName, { boxId: pfx + 'RevStaffBox', kind: rk, openKey: rk + 'StaffOpen', title: lab.revAna + '業務明細查詢' });
  }

  function arRows() {
    const ct = state.arCt || 'all';
    const offices = selectedOffices();
    return ARREARS.filter(r => {
      if (ct !== 'all' && !String(r.ct || '').includes(ct)) return false;
      if (offices && !offices.has(r.office)) return false;
      return true;
    });
  }
  function arDedupAddr(rows) {
    const m = new Map();
    (rows || []).forEach(r => {
      const info = arInfoOf(r);
      const addr = String(info.addr || '').trim();
      const k = addr ? addr + '\t' + (r.cat || 'rent') : String(r.id);
      const prev = m.get(k);
      if (!prev || (Number(r.days) || 0) > (Number(prev.days) || 0)) m.set(k, r);
    });
    return [...m.values()];
  }
  const AR_WATCH_BANDS = [
    { id: 'b17', lab: '逾期1-7天', short: '1-7天' },
    { id: 'b814', lab: '逾期8-14天', short: '8-14天' },
    { id: 'b1529', lab: '逾期15-29天', short: '15-29天' },
    { id: 'b30', lab: '逾期30天', short: '30天以上' }
  ];
  function arWatchBandLab(id) {
    if (!id || id === 'all') return '全部';
    return (AR_WATCH_BANDS.find(b => b.id === id) || {}).lab || id;
  }
  function arPack(rows) {
    const list = rows || [];
    const out = { n: list.length, amt: 0, tenants: new Set(), recv: { n: 0, amt: 0 }, open: { n: 0, amt: 0 } };
    AR_AGE.forEach(b => { out[b.id] = { n: 0, amt: 0, tenants: new Set() }; });
    AR_STATUS.forEach(s => { out[s.id] = { n: 0, amt: 0 }; });
    list.forEach(r => {
      const amt = Number(r.amt) || 0;
      const recv = arRecvOf(r);
      out.amt += amt;
      out.tenants.add(r.id);
      if (recv > 0) { out.recv.n += 1; out.recv.amt += recv; }
      const band = arAgeBand(r.days);
      out[band].n += 1;
      out[band].amt += amt;
      out[band].tenants.add(r.id);
      const st = arStatusOf(r);
      if (!out[st]) out[st] = { n: 0, amt: 0 };
      out[st].n += 1;
      out[st].amt += amt;
      if (st === 'unpaid' || st === 'pending') {
        out.open.n += 1;
        out.open.amt += amt;
      }
    });
    out.tenants = out.tenants.size;
    AR_AGE.forEach(b => { out[b.id].tenants = out[b.id].tenants.size; });
    return out;
  }
  function arInfoOf(r) {
    const saved = arExtraStore()[String(r.id)] || {};
    const c = arContractOf(r.cid || r.id) || {};
    const n0 = r.n || r.matchNo || saved.n || c.n || '';
    let extra = arContractByNo(n0) || arContractGuess(r) || {};
    if (extra.id && !(extra.addr || extra.a)) extra = arContractOf(extra.id) || extra;
    if (extra.n && !(extra.addr || extra.a)) extra = arContractByNo(extra.n) || extra;
    const info = {
      tn: r.tn || r.tenant || saved.tn || c.tn || c.t || extra.tn || extra.t || '',
      addr: r.addr || r.a || r.address || saved.addr || c.addr || c.a || extra.addr || extra.a || '',
      st: r.st || r.status || saved.st || c.st || c.raw || extra.st || '',
      n: n0 || extra.n || extra.rel || saved.n || '',
      memo: String(r.memo || r.note || saved.memo || '').trim(),
      plan: String(r.plan || saved.plan || '').trim()
    };
    arExtraPut(r.id, info);
    return info;
  }
  function arCityOf(r) {
    const hit = rowLeaseCity(r);
    if (hit) return hit;
    const addr = arInfoOf(r).addr;
    return addr ? cityOfLease({ addr, a: addr, city: r && r.city }) : '';
  }
  function arKeepOffice(offices, r) {
    if (!offices) return true;
    const o = r.office || '';
    if (!offices.has(o)) return false;
    if (offices.supportCity && o === '業務支援管理部' && arCityOf(r) !== offices.supportCity) return false;
    return true;
  }
  function arCtName(ct) {
    if (!ct || ct === 'all') return '全部';
    return ct;
  }
  function arPickRows(ct, band) {
    const offices = selectedOffices();
    return ARREARS.filter(r => {
      if (ct && ct !== 'all' && !String(r.ct || '').includes(ct)) return false;
      if (band && band !== 'all' && arAgeBand(r.days) !== band) return false;
      if (offices && !offices.has(r.office)) return false;
      return true;
    });
  }
  function arWatchSourceRows() {
    return arPickRows(state.arWatchCt || '轉租', 'all');
  }
  function arTenantGroups(rows) {
    const map = new Map();
    (rows || []).forEach(r => {
      const info = arInfoOf(r);
      const tn = info.tn || '—';
      if (!map.has(tn)) map.set(tn, { tn, addr: info.addr || '', n: 0, amt: 0, days: 0, office: r.office, agent: r.agent });
      const o = map.get(tn);
      o.n += 1;
      o.amt += Number(r.amt) || 0;
      o.days = Math.max(o.days, Number(r.days) || 0);
      if (r.office) o.office = r.office;
      if (r.agent) o.agent = r.agent;
      if (info.addr) o.addr = info.addr;
    });
    return [...map.values()];
  }
  function arAgentRankList(rows) {
    const map = new Map();
    (rows || []).forEach(r => {
      const name = String(r.agent || '—');
      if (!map.has(name)) map.set(name, { name, n: 0, amt: 0 });
      const o = map.get(name);
      o.n += 1;
      o.amt += Number(r.amt) || 0;
    });
    return [...map.values()].sort((a, b) => b.amt - a.amt || b.n - a.n || a.name.localeCompare(b.name, 'zh-Hant'));
  }
  function arStSourceRows() {
    return arPickRows(state.arStCt || '轉租', state.arStBand || 'all');
  }
  function arCaseFilterRows(rows, qRaw) {
    const q = String(qRaw !== undefined ? qRaw : (state.arCaseQ || '')).trim();
    if (!q) return rows || [];
    return (rows || []).filter(r => {
      const info = arInfoOf(r);
      const hay = [r.agent, r.office, info.tn, info.addr, info.n, info.st, r.id, r.ct, r.rd].join('\t');
      return hay.includes(q);
    });
  }
  function arCaseRowsHtml(rows, qRaw) {
    const list = arCaseFilterRows(rows, qRaw).slice().sort((a, b) => (Number(b.days) || 0) - (Number(a.days) || 0));
    if (!list.length) return '<div class="empty">無符合條件的資料</div>';
    return `<table class="staff-case-tbl ar-case-tbl"><thead><tr>
      <th>帳齡警示</th><th>代管人員</th><th>承租人</th><th>欠租天數</th><th>欠租金額</th><th>類別</th><th>委託形式</th><th>應收款日</th><th>合約狀態</th><th>催收狀態</th><th>媒合/轉租編號</th><th>地址</th>
    </tr></thead><tbody>${list.map((r, i) => {
      const info = arInfoOf(r);
      const warn = arWarnOf(r.days);
      const memo = info.memo;
      const plan = info.plan;
      const alt = i % 2 ? ' alt' : '';
      const note = (memo || plan) ? `<tr class="ar-case-note${alt}"><td></td><td colspan="11">${memo ? `<div><b>案件備註</b>${esc(memo)}</div>` : ''}${plan ? `<div><b>當月催收記錄</b>${esc(plan)}</div>` : ''}</td></tr>` : '';
      return `<tr class="ar-case-main${alt}">
      <td><span class="ar-warn ar-warn-${warn.id}">${esc(warn.lab)}</span></td>
      <td>${esc(r.agent || '')}</td>
      <td>${esc(info.tn)}</td>
      <td class="neg">${fmt(r.days)}天</td>
      <td class="neg">$${fmt(r.amt)}</td>
      <td>${esc(r.cat === 'deposit' ? '押金' : '租金')}</td>
      <td>${esc(r.ct || '')}</td>
      <td>${esc(showDate(r.rd) || r.rd || '')}</td>
      <td>${esc(info.st)}</td>
      <td>${esc((AR_STATUS.find(s => s.id === arStatusOf(r)) || {}).lab || '')}</td>
      <td>${esc(info.n)}</td>
      <td>${esc(info.addr)}</td>
    </tr>${note}`;
    }).join('')}</tbody></table>`;
  }
  function arOpenStaff(name, office, key, label) {
    state.arStaffOpen = true;
    state.staffCase = { kind: 'ar', office: office || '—', name: name || '—', key: key || 'total', label: label || '欠款' };
    renderArDash();
  }
  function renderArStaff(rows, scopeName) {
    const box = $('arStaffBox');
    if (!box) return;
    bindStaffBox('arStaffBox', 'ar');
    const open = !!state.arStaffOpen;
    box.classList.toggle('hidden', !open);
    if (!open) {
      if (state.staffCase && state.staffCase.kind === 'ar') state.staffCase = null;
      box.innerHTML = '';
      return;
    }
    const map = new Map();
    rows.forEach(r => {
      const name = r.agent || '—';
      const office = r.office || '—';
      const key = office + '\t' + name;
      if (!map.has(key)) map.set(key, { office, name, rows: [] });
      map.get(key).rows.push(r);
    });
    const people = sortStaffPeople([...map.values()].map(p => {
      const pk = arPack(p.rows);
      return {
        ...p, n: pk.n, amt: pk.amt, total: pk.n,
        paid: pk.paid.n, open: pk.open.n, legal: pk.legal.n,
        b17: pk.b17.n, b814: pk.b814.n, b1529: pk.b1529.n, b30: pk.b30.n
      };
    }), state.arStaffSort || 'amt', state.arStaffDir || 'desc');
    staffPeople.ar = people;
    const btn = $('arStaffBtn');
    if (btn) btn.classList.toggle('on', true);
    box.innerHTML = `
      ${staffHead(esc(scopeName) + ' ｜ 應收帳款業務明細查詢')}
      <p class="src-staff-k">${fmt(rows.length)}筆，${fmt(people.length)}位業務。點表頭排序；點業務姓名或數字展開明細</p>
      <div class="src-staff-scroll"><table class="src-combo"><thead><tr>
        <th data-sort="office">代管營業處</th>
        <th data-sort="name">業務</th>
        <th data-sort="n">筆數</th>
        <th data-sort="amt">金額</th>
        <th data-sort="paid">已繳款</th>
        <th data-sort="open">未處理完成未繳款</th>
        <th data-sort="legal">預計送法務部</th>
        <th data-sort="b17">1-7天</th>
        <th data-sort="b814">8-14天</th>
        <th data-sort="b1529">15-29天</th>
        <th data-sort="b30">30天以上</th>
      </tr></thead><tbody>
        ${people.map(p => `<tr>
          <td>${esc(p.office)}</td>
          <td class="name-hit ar-hit">${esc(p.name)}</td>
          <td class="num-hit" data-k="n">${fmt(p.n)}</td>
          <td class="num-hit" data-k="amt">$${fmt(p.amt)}</td>
          <td class="num-hit" data-k="paid">${fmt(p.paid)}</td>
          <td class="num-hit" data-k="open">${fmt(p.open)}</td>
          <td class="num-hit" data-k="legal">${fmt(p.legal)}</td>
          <td class="num-hit" data-k="b17">${fmt(p.b17)}</td>
          <td class="num-hit" data-k="b814">${fmt(p.b814)}</td>
          <td class="num-hit" data-k="b1529">${fmt(p.b1529)}</td>
          <td class="num-hit" data-k="b30">${fmt(p.b30)}</td>
        </tr>`).join('') || '<tr><td colspan="11">無資料</td></tr>'}
      </tbody></table></div>
      ${staffCasePanel('ar')}`;
  }
  function renderArWatch(all) {
    if (!$('arWatchKpis')) return;
    const y = state.end.getFullYear();
    const viewM = state.end.getMonth() + 1;
    const rocY = y - 1911;
    const pm = viewM === 1 ? 12 : viewM - 1;
    const srcAll = arWatchSourceRows();
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const offices = unitOfficeSet(node.id);
      const rows = srcAll.filter(r => arKeepOffice(offices, r));
      return { ...node, kids, rows, m: arPack(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => (n.m && n.m.n) || !!displayOwner(n.id, n.name)) || decorate(scopedUnitTree());
    if (!findUnitNode(root, state.arWatchFocus || '')) state.arWatchFocus = root.id;
    const focus = findUnitNode(root, state.arWatchFocus) || root;
    const band = state.arWatchBand || 'all';
    const uniq = focus.rows || [];
    const scoped = band === 'all' ? uniq : uniq.filter(r => arAgeBand(r.days) === band);
    const fm = arPack(uniq);
    const officeLab = ddLabel('office');
    const ctLab = state.arWatchCt || '轉租';
    $('arWatchMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ ${arCtName(ctLab)} ｜ 催收查詢筆數 ｜ 代管營業處 ｜ 目前單位：${focus.name}`;
    if ($('arWatchCt')) $('arWatchCt').value = ctLab;
    if ($('arWatchSeg')) $('arWatchSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.arWband || 'all') === band));
    if ($('arWatchStaffBtn')) $('arWatchStaffBtn').classList.toggle('on', !!state.arWatchStaffOpen);
    const share = id => fm.amt ? ((fm[id].amt / fm.amt) * 100).toFixed(1) : '0.0';
    $('arWatchKpis').innerHTML = AR_WATCH_BANDS.map(b => {
      const on = band === b.id ? ' on' : '';
      const tone = b.id === 'b30' ? ' tone-red' : '';
      return `<div class="card kpi${tone}${on}" data-ar-wband="${b.id}">
        <div class="k">${esc(b.lab)}</div>
        <div class="v">${fmt(fm[b.id].amt)}<span class="unit"> 元</span></div>
        <div class="s">${fmt(fm[b.id].n)}筆 · 金額占 ${share(b.id)}%</div>
      </div>`;
    }).join('');
    const maxAmt = Math.max(...AR_WATCH_BANDS.map(b => fm[b.id].amt), 1);
    $('arWatchBars').innerHTML = AR_WATCH_BANDS.map(b => {
      const h = Math.max(12, Math.round((fm[b.id].amt / maxAmt) * 100));
      const on = band === b.id ? ' on' : '';
      return `<div class="ar-watch-col${on}" data-ar-wband="${b.id}">
        <div class="ar-watch-amt">$${fmt(fm[b.id].amt)}</div>
        <div class="ar-watch-track"><div class="ar-watch-bar ${b.id}" style="height:${h}%">${fmt(fm[b.id].n)}筆</div></div>
        <div class="ar-watch-lbl">${esc(b.short)}</div>
      </div>`;
    }).join('');
    const offArr = Object.values(uniq.reduce((m, r) => {
      const name = r.office || '—';
      if (!m[name]) m[name] = { name, n: 0, amt: 0 };
      if (band === 'all' || arAgeBand(r.days) === band) {
        m[name].n += 1;
        m[name].amt += Number(r.amt) || 0;
      }
      return m;
    }, {})).filter(x => x.n).sort((a, b) => b.amt - a.amt || b.n - a.n || a.name.localeCompare(b.name, 'zh-Hant')).slice(0, 24);
    const maxOff = Math.max(...offArr.map(x => x.amt), 1);
    const cols = [offArr.slice(0, 8), offArr.slice(8, 16), offArr.slice(16, 24)];
    $('arWatchOffRank').innerHTML = `<h4>營業處欠租排行榜</h4>
      <p class="note">依篩選單位轄下代管營業處欠租筆數金額排名</p>
      <div class="off-rank-3">${cols.map((col, ci) => `<div class="rank-list">${col.map((x, i) =>
        `<div class="rank-row" data-ar-watch-rank="${esc(x.name)}">
          <b>${ci * 8 + i + 1}</b>
          <span>${esc(x.name)}</span>
          <div class="rank-bar"><i style="width:${Math.max(0, Math.min(100, (x.amt / maxOff) * 100))}%"></i></div>
          <span class="right">${fmt(x.n)}筆／$${fmt(x.amt)}</span>
        </div>`).join('')}</div>`).join('')}</div>`;
    const bandPack = id => arPack(uniq.filter(r => arAgeBand(r.days) === id));
    const statRows = AR_WATCH_BANDS.map(b => {
      const p = bandPack(b.id);
      const cls = band === b.id ? 'mark' : '';
      return `<tr class="${cls}" data-ar-wband="${b.id}">
        <td>${esc(b.lab)}</td>
        <td>${fmt(p.n)}</td>
        <td>$${fmt(p.amt)}</td>
        <td>${fmt(p.legal.n)}</td>
        <td>${fmt(p.open.n)}</td>
      </tr>`;
    }).join('');
    $('arWatchStatTbl').innerHTML = `<h4>帳齡與催收狀態</h4><table class="crab-tbl ar-watch-stat"><thead><tr>
      <th>帳齡</th><th>筆數</th><th>欠款金額</th><th>預計送法務部</th><th>未處理完成未繳款</th>
    </tr></thead><tbody>
      ${statRows}
      <tr class="total${band === 'all' ? ' mark' : ''}" data-ar-wband="all"><td>合計</td><td>${fmt(fm.n)}</td><td>$${fmt(fm.amt)}</td><td>${fmt(fm.legal.n)}</td><td>${fmt(fm.open.n)}</td></tr>
    </tbody></table>`;
    const maxDays = uniq.reduce((s, r) => Math.max(s, Number(r.days) || 0), 0);
    const peak = AR_WATCH_BANDS.slice().sort((a, b) => fm[b.id].amt - fm[a.id].amt || fm[b.id].n - fm[a.id].n)[0];
    const peakPct = share(peak.id);
    const wLegal = fm.b30.n ? '，目前均標示「預計送法務部」' : '';
    const wPeak = `${peak.short}共 ${fmt(fm[peak.id].n)} 筆、$${fmt(fm[peak.id].amt)}，金額占 ${peakPct}%，為金額與筆數最高的帳齡區間`;
    $('arWatchJudge').innerHTML = `<h4>管理結論</h4>${fm.n ? `
      <p>${esc(`${fmt(fm.n)} 筆欠款共 $${fmt(fm.amt)}，最長帳齡 ${fmt(maxDays)} 天。`)}</p>
      ${peak.id === 'b30'
        ? `<p>${esc(wPeak + wLegal + '。')}</p>`
        : `<p>${esc(wPeak + '。')}</p><p>${esc(`30 天以上共 ${fmt(fm.b30.n)} 筆、$${fmt(fm.b30.amt)}${wLegal}。`)}</p>`}` : '<p>目前範圍無欠租案件。</p>'}`;
    const wOpen = new Set(state.arWatchOpen || []);
    const wRows = [];
    const walkW = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || wOpen.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-ar-watch-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const m = node.m;
      const cells = AR_WATCH_BANDS.map(b => `<td class="ar-hit" data-ar-wband="${b.id}">${fmt(m[b.id].n)}筆／$${fmt(m[b.id].amt)}</td>`).join('');
      wRows.push(`<tr class="${node.id === state.arWatchFocus ? 'on' : ''}" data-ar-watch-row="${node.id}">
        ${unitCellHtml(node, depth, tog)}${cells}
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walkW(k, depth + 1));
    };
    walkW(root, 0);
    $('arWatchUnitNote').textContent = `點單位查閱｜上月為${pm}月｜數字為催收執行件數`;
    $('arWatchUnitTbl').innerHTML = `<table class="type-tbl ana-tbl ar-watch-unit"><thead><tr>
      <th>單位／擔當者</th>
      ${AR_WATCH_BANDS.map(b => `<th class="${b.id === 'b30' ? 'b30h' : ''}">${esc(b.lab)}</th>`).join('')}
    </tr></thead><tbody>${wRows.join('')}</tbody></table>`;
    const box = $('arWatchStaffBox');
    if (box) {
      const open = !!state.arWatchStaffOpen;
      box.classList.toggle('hidden', !open);
      if (!open) box.innerHTML = '';
      else {
        box.innerHTML = `<div class="staff-case">
          <div class="staff-case-head">
            <h4>${esc(focus.name)}｜${esc(arWatchBandLab(band))}　欠租案件明細　共${fmt(scoped.length)}筆</h4>
            <button type="button" class="snap-btn snap-btn-inline" data-ar-watch-snap title="複製此區塊圖片，可貼到 PowerPoint">擷取</button>
            <button type="button" class="tool-btn close-btn" data-ar-watch-close>關閉</button>
          </div>
          <div class="staff-case-scroll">${arCaseRowsHtml(scoped)}</div>
        </div>`;
      }
    }
  }
  function renderArAgWatch() {
    if (!$('arAgKpis')) return;
    const y = state.end.getFullYear();
    const viewM = state.end.getMonth() + 1;
    const rocY = y - 1911;
    const pm = viewM === 1 ? 12 : viewM - 1;
    const ctLab = state.arAgCt || '轉租';
    const pool = arPickRows(ctLab, 'all');
    const agents = arAgentRankList(pool);
    const sel = $('arAgAgent');
    if (sel) {
      const cur = state.arAgAgent;
      const pick = (cur && agents.some(a => a.name === cur)) ? cur : (agents[0] ? agents[0].name : '');
      state.arAgAgent = pick;
      sel.innerHTML = agents.map(a => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join('') || '<option value="">—</option>';
      sel.value = pick;
    }
    const agent = state.arAgAgent || '';
    const srcAll = pool.filter(r => String(r.agent || '—') === agent);
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const offices = unitOfficeSet(node.id);
      const rows = srcAll.filter(r => arKeepOffice(offices, r));
      return { ...node, kids, rows, m: arPack(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.m && n.m.n) || decorate(scopedUnitTree());
    if (!findUnitNode(root, state.arAgFocus || '')) state.arAgFocus = root.id;
    const focus = findUnitNode(root, state.arAgFocus) || root;
    const band = state.arAgBand || 'all';
    const uniq = focus.rows || [];
    const scoped = band === 'all' ? uniq : uniq.filter(r => arAgeBand(r.days) === band);
    const fm = arPack(uniq);
    const officeLab = ddLabel('office');
    const agentLab = agent || '—';
    $('arAgMeta').textContent = `${rocY}年${viewM}月 ｜ ${officeLab} ｜ ${arCtName(ctLab)} ｜ ${agentLab} ｜ 催收查詢筆數 ｜ 代管營業處 ｜ 目前單位：${focus.name}`;
    if ($('arAgCt')) $('arAgCt').value = ctLab;
    if ($('arAgSeg')) $('arAgSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.arAgBand || 'all') === band));
    if ($('arAgStaffBtn')) $('arAgStaffBtn').classList.toggle('on', !!state.arAgStaffOpen);
    if ($('arAgBarsTitle')) $('arAgBarsTitle').textContent = `${agentLab}欠租帳齡分布`;
    const share = id => fm.amt ? ((fm[id].amt / fm.amt) * 100).toFixed(1) : '0.0';
    $('arAgKpis').innerHTML = AR_WATCH_BANDS.map(b => {
      const on = band === b.id ? ' on' : '';
      const tone = b.id === 'b30' ? ' tone-red' : '';
      return `<div class="card kpi${tone}${on}" data-ar-ag-band="${b.id}">
        <div class="k">${esc(b.lab)}</div>
        <div class="v">${fmt(fm[b.id].amt)}<span class="unit"> 元</span></div>
        <div class="s">${fmt(fm[b.id].n)}筆 · 金額占 ${share(b.id)}%</div>
      </div>`;
    }).join('');
    const maxAmt = Math.max(...AR_WATCH_BANDS.map(b => fm[b.id].amt), 1);
    $('arAgBars').innerHTML = AR_WATCH_BANDS.map(b => {
      const h = Math.max(12, Math.round((fm[b.id].amt / maxAmt) * 100));
      const on = band === b.id ? ' on' : '';
      return `<div class="ar-watch-col${on}" data-ar-ag-band="${b.id}">
        <div class="ar-watch-amt">$${fmt(fm[b.id].amt)}</div>
        <div class="ar-watch-track"><div class="ar-watch-bar ${b.id}" style="height:${h}%">${fmt(fm[b.id].n)}筆</div></div>
        <div class="ar-watch-lbl">${esc(b.short)}</div>
      </div>`;
    }).join('');
    const tnRank = arTenantGroups(scoped).sort((a, b) => b.amt - a.amt || b.n - a.n || a.tn.localeCompare(b.tn, 'zh-Hant'));
    const tnMax = Math.max(1, ...tnRank.map(t => t.amt));
    const tnColN = Math.max(1, Math.ceil(tnRank.length / 8));
    const tnCols = Array.from({ length: tnColN }, (_, c) => tnRank.slice(c * 8, c * 8 + 8));
    const tnWide = tnColN > 3;
    $('arAgOffRank').innerHTML = `<h4>${esc(agentLab)} ${esc(arCtName(ctLab))}案件｜承租人欠款排行榜</h4>
      <p class="note">依篩選範圍承租人欠租筆數金額排名</p>
      ${tnRank.length ? `<div class="ar-debt-rank-scroll"><div class="off-rank-3${tnWide ? ' ar-debt-rank-wide' : ''}"${tnWide ? ` style="grid-template-columns:repeat(${tnColN},minmax(220px,1fr));min-width:${tnColN * 240}px"` : ''}>${tnCols.map((col, ci) => `<div class="rank-list">${col.map((t, i) =>
        `<div class="rank-row" data-ar-ag-tn="${esc(t.tn)}">
          <b>${ci * 8 + i + 1}</b>
          <span>${esc(t.tn)}</span>
          <div class="rank-bar"><i style="width:${Math.max(0, Math.min(100, (t.amt / tnMax) * 100))}%"></i></div>
          <span class="right">${fmt(t.n)}筆／$${fmt(t.amt)}</span>
        </div>`).join('')}</div>`).join('')}</div></div>` : '<p class="note">目前沒有承租人欠款資料。</p>'}`;
    const bandPack = id => arPack(uniq.filter(r => arAgeBand(r.days) === id));
    const totMark = band === 'all' && !!state.arAgMarkTot;
    const statRows = AR_WATCH_BANDS.map(b => {
      const p = bandPack(b.id);
      const cls = totMark ? '' : ((band === 'all' ? b.id === 'b30' : b.id === band) ? 'mark' : '');
      return `<tr class="${cls}" data-ar-ag-band="${b.id}">
        <td>${esc(b.lab)}</td>
        <td>${fmt(p.n)}</td>
        <td>$${fmt(p.amt)}</td>
        <td>${fmt(p.legal.n)}</td>
        <td>${fmt(p.open.n)}</td>
      </tr>`;
    }).join('');
    $('arAgStatTbl').innerHTML = `<h4>帳齡與催收狀態</h4><table class="crab-tbl ar-watch-stat"><thead><tr>
      <th>帳齡</th><th>筆數</th><th>欠款金額</th><th>預計送法務部</th><th>未處理完成未繳款</th>
    </tr></thead><tbody>
      ${statRows}
      <tr class="total${totMark ? ' mark' : ''}" data-ar-ag-tot="1"><td>合計</td><td>${fmt(fm.n)}</td><td>$${fmt(fm.amt)}</td><td>${fmt(fm.legal.n)}</td><td>${fmt(fm.open.n)}</td></tr>
    </tbody></table>`;
    const maxDays = uniq.reduce((s, r) => Math.max(s, Number(r.days) || 0), 0);
    const peak = AR_WATCH_BANDS.slice().sort((a, b) => fm[b.id].amt - fm[a.id].amt || fm[b.id].n - fm[a.id].n)[0];
    const peakPct = share(peak.id);
    const agLegal = fm.b30.n ? '，目前均標示「預計送法務部」' : '';
    const agPeak = `${peak.short}共 ${fmt(fm[peak.id].n)} 筆、$${fmt(fm[peak.id].amt)}，金額占 ${peakPct}%，為金額與筆數最高的帳齡區間`;
    $('arAgJudge').innerHTML = `<h4>管理結論</h4>${fm.n ? `
      <p>${esc(`${agentLab}｜${fmt(fm.n)} 筆欠款共 $${fmt(fm.amt)}，最長帳齡 ${fmt(maxDays)} 天。`)}</p>
      ${peak.id === 'b30'
        ? `<p>${esc(agPeak + agLegal + '。')}</p>`
        : `<p>${esc(agPeak + '。')}</p><p>${esc(`30 天以上共 ${fmt(fm.b30.n)} 筆、$${fmt(fm.b30.amt)}${agLegal}。`)}</p>`}` : '<p>目前範圍無欠租案件。</p>'}`;
    const tnBy = new Map();
    uniq.forEach(r => {
      const tn = arInfoOf(r).tn || '—';
      if (!tnBy.has(tn)) tnBy.set(tn, []);
      tnBy.get(tn).push(r);
    });
    const tnRows = [...tnBy.entries()].map(([tn, rs]) => ({ tn, m: arPack(rs) }))
      .sort((a, b) => b.m.amt - a.m.amt || b.m.n - a.m.n || a.tn.localeCompare(b.tn, 'zh-Hant'));
    const selTn = state.arAgTn || '';
    $('arAgUnitNote').textContent = `點承租人查閱｜上月為${pm}月｜數字為催收執行件數`;
    $('arAgUnitTbl').innerHTML = `<table class="type-tbl ana-tbl ar-watch-unit ar-ag-tn-tbl"><thead><tr>
      <th>承租人</th>
      ${AR_WATCH_BANDS.map(b => `<th class="${b.id === 'b30' ? 'b30h' : ''}">${esc(b.lab)}</th>`).join('')}
    </tr></thead><tbody>${tnRows.map(t => `<tr class="${t.tn === selTn ? 'on' : ''}" data-ar-ag-tn="${esc(t.tn)}">
      <td class="ar-left">${esc(t.tn)}</td>
      ${AR_WATCH_BANDS.map(b => `<td class="ar-hit" data-ar-ag-band="${b.id}">${fmt(t.m[b.id].n)}筆／$${fmt(t.m[b.id].amt)}</td>`).join('')}
    </tr>`).join('') || '<tr><td colspan="5">無資料</td></tr>'}</tbody></table>`;
    const box = $('arAgStaffBox');
    if (box) {
      const open = !!state.arAgStaffOpen;
      box.classList.toggle('hidden', !open);
      if (!open) box.innerHTML = '';
      else {
        const shown = arCaseFilterRows(scoped, state.arAgCaseQ);
        box.innerHTML = `<div class="staff-case">
          <div class="staff-case-head">
            <h4>${esc(agentLab)}｜${esc(focus.name)}｜${esc(arWatchBandLab(band))}　欠租案件明細　共<span data-ar-ag-n>${fmt(shown.length)}</span>筆</h4>
            <input type="search" class="ar-case-q" data-ar-ag-q placeholder="搜尋姓名" value="${esc(state.arAgCaseQ || '')}" autocomplete="off" />
            <button type="button" class="snap-btn snap-btn-inline" data-ar-ag-snap title="複製此區塊圖片，可貼到 PowerPoint">擷取</button>
            <button type="button" class="tool-btn close-btn" data-ar-ag-close>關閉</button>
          </div>
          <div class="staff-case-scroll">${arCaseRowsHtml(scoped, state.arAgCaseQ)}</div>
        </div>`;
      }
    }
  }
  function renderArDash() {
    if (!$('page-ar') || $('page-ar').classList.contains('hidden')) return;
    const all = arRows();
    const tot = arPack(all);
    const ctLab = state.arCt === 'all' ? '' : (state.arCt || '');
    const title = ctLab ? `${ctLab}約應收帳款總額` : '應收帳款總額';
    const card = (k, v, s) => `<div class="card kpi"><div class="k">${k}</div><div class="v">${v}<span class="unit"> 元</span></div><div class="s">${s}</div></div>`;
    $('arKpiRow').innerHTML = [
      card(title, fmt(tot.amt), `${fmt(tot.n)}筆 ｜ ${fmt(tot.tenants)}個承租戶`),
      ...AR_AGE.map(b => {
        const p = tot.amt ? (tot[b.id].amt / tot.amt * 100) : 0;
        return card(b.lab, fmt(tot[b.id].amt), `${fmt(tot[b.id].n)}筆 ｜ ${fmt(tot[b.id].tenants)}個承租戶 ｜ 占比${p.toFixed(1)}%`);
      })
    ].join('');
    const ownerOf = (id, name) => LOOKUP.owners[id] || LOOKUP.owners[name] || ownerName(unitOfficeSet(id), name) || '—';
    const decorate = (node) => {
      const kids = (node.kids || []).map(decorate);
      const offices = unitOfficeSet(node.id);
      const rows = all.filter(r => arKeepOffice(offices, r));
      return { ...node, kids, rows, m: arPack(rows) };
    };
    const root = pruneIdleSalesOffices(decorate(scopedUnitTree()), n => n.m && n.m.n) || decorate(scopedUnitTree());
    const ageKey = state.arAgeTblSort || '';
    if (ageKey) sortUnitTree(root, n => {
      if (ageKey === 'name') return n.name;
      if (ageKey === 'owner') return ownerOf(n.id, n.name);
      if (ageKey === 'share30') return n.m.amt ? n.m.b30.amt / n.m.amt : 0;
      if (ageKey.endsWith('N')) return (n.m[ageKey.slice(0, -1)] || n.m).n;
      if (n.m[ageKey] && typeof n.m[ageKey] === 'object') return n.m[ageKey].amt;
      return n.m[ageKey];
    }, state.arAgeTblDir || 'desc');
    if (!findUnitNode(root, state.arAgeFocus || '')) state.arAgeFocus = root.id;
    const ageOpen = new Set(state.arAgeOpen || []);
    const ageRows = [];
    const walkAge = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || ageOpen.has(node.id);
      const pad = 6 + depth * 14;
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-ar-age-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const m = node.m;
      const on = node.id === state.arAgeFocus ? ' on' : '';
      const bandCells = AR_AGE.map(b => `<td class="ar-hit" data-ar-band="${b.id}">${fmt(m[b.id].n)}</td><td class="ar-hit" data-ar-band="${b.id}">$${fmt(m[b.id].amt)}</td>`).join('');
      ageRows.push(`<tr class="${on}" data-ar-age-row="${node.id}">
        <td class="left unit-name" style="padding-left:${pad}px">${tog}<span>${esc(node.name)}</span></td>
        <td class="left">${esc(ownerOf(node.id, node.name))}</td>
        <td class="ar-hit" data-ar-band="n">${fmt(m.n)}</td>
        <td class="ar-hit" data-ar-band="amt">$${fmt(m.amt)}</td>
        ${bandCells}
        <td>${m.amt ? ((m.b30.amt / m.amt) * 100).toFixed(1) : '0.0'}%</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walkAge(k, depth + 1));
    };
    walkAge(root, 0);
    const ageTh = (key, lab) => `<th data-tbl-sort="${key}" class="${state.arAgeTblSort === key ? 'sort-on' : ''}">${lab}</th>`;
    $('arAgeTable').innerHTML = `<table class="unit-cmp lz-cmp ar-age-tbl"><thead><tr>
      ${ageTh('name', '單位')}${ageTh('owner', '擔當者')}${ageTh('n', '筆數')}${ageTh('amt', '欠款金額')}
      ${AR_AGE.map(b => `${ageTh(b.id + 'N', '筆數')}${ageTh(b.id, b.lab)}`).join('')}
      ${ageTh('share30', '30天以上占比')}
    </tr></thead><tbody>${ageRows.join('')}</tbody></table>`;
    if ($('arCtFilter')) $('arCtFilter').value = state.arCt || '轉租';

    const stAll = arStSourceRows();
    const decorateSt = (node) => {
      const kids = (node.kids || []).map(decorateSt);
      const offices = unitOfficeSet(node.id);
      const rows = stAll.filter(r => arKeepOffice(offices, r));
      return { ...node, kids, rows, m: arPack(rows) };
    };
    const stRoot = pruneIdleSalesOffices(decorateSt(scopedUnitTree()), n => n.m && n.m.n) || decorateSt(scopedUnitTree());
    const stOpen = new Set(state.arStOpen || []);
    const stKey = state.arStTblSort || '';
    if (stKey) sortUnitTree(stRoot, n => {
      if (stKey === 'name') return n.name;
      if (stKey === 'owner') return ownerOf(n.id, n.name);
      if (stKey === 'paid') return n.m.recv.amt;
      if (stKey === 'unpaid' || stKey === 'pending' || stKey === 'open' || stKey === 'legal') return (n.m[stKey] || {}).n || 0;
      if (stKey === 'debt') return ((n.m.unpaid || {}).amt || 0) + ((n.m.pending || {}).amt || 0) + ((n.m.legal || {}).amt || 0);
      if (stKey === 'paidAmt' || stKey === 'openAmt' || stKey === 'legalAmt' || stKey === 'unpaidAmt' || stKey === 'pendingAmt') return n.m[stKey.replace('Amt', '')].amt;
      return n.m.n;
    }, state.arStTblDir || 'desc');
    if (!findUnitNode(stRoot, state.arStFocus || '')) state.arStFocus = stRoot.id;
    const stRows = [];
    const walkSt = (node, depth) => {
      const hasKids = node.kids && node.kids.length;
      const isOpen = node.id === '__SEL__' || stOpen.has(node.id);
      const tog = hasKids
        ? `<button type="button" class="unit-tog" data-ar-st-open="${node.id}">${isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const m = node.m;
      const debtN = (m.unpaid.n || 0) + (m.pending.n || 0) + (m.legal.n || 0);
      const debtAmt = (m.unpaid.amt || 0) + (m.pending.amt || 0) + (m.legal.amt || 0);
      stRows.push(`<tr class="${node.id === state.arStFocus ? 'on' : ''}" data-ar-st-row="${node.id}">
        ${unitCellHtml(node, depth, tog)}
        <td class="ar-hit" data-ar-st="unpaid">${arMoney(m.unpaid.n, m.unpaid.amt)}</td>
        <td class="ar-hit" data-ar-st="pending">${arMoney(m.pending.n, m.pending.amt)}</td>
        <td class="ar-hit" data-ar-st="legal">${arMoney(m.legal.n, m.legal.amt)}</td>
        <td class="ar-hit" data-ar-st="debt">${arMoney(debtN, debtAmt)}</td>
      </tr>`);
      if (hasKids && isOpen) node.kids.forEach(k => walkSt(k, depth + 1));
    };
    walkSt(stRoot, 0);
    const stTh = (key, lab) => `<th data-tbl-sort="${key}" class="${state.arStTblSort === key ? 'sort-on' : ''}">${lab}</th>`;
    $('arStTable').innerHTML = `<table class="type-tbl ana-tbl"><thead><tr>
      ${stTh('name', '單位／擔當者')}
      ${stTh('unpaid', '未繳款')}
      ${stTh('pending', '未處理完成')}
      ${stTh('legal', '預計送法務部')}
      ${stTh('debt', '欠款總計')}
    </tr></thead><tbody>${stRows.join('')}</tbody></table>`;

    const focus = findUnitNode(stRoot, state.arStFocus) || stRoot;
    const fm = focus.m;
    const unpaidN = (fm.unpaid.n || 0) + (fm.pending.n || 0) + (fm.legal.n || 0);
    const unpaidAmt = (fm.unpaid.amt || 0) + (fm.pending.amt || 0) + (fm.legal.amt || 0);
    const stCt = state.arStCt || '轉租';
    const stBand = state.arStBand || 'all';
    if ($('arStCt')) $('arStCt').value = stCt;
    if ($('arStSeg')) $('arStSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.arSband || 'all') === stBand));
    $('arStPeriod').textContent = `資料來源：催收管理＞催收查詢　合約狀態：${arCtName(stCt)}　單位：${focus.name}`;
    $('arStKpis').innerHTML = `
      <div class="card kpi">
        <div class="k">未繳款</div>
        <div class="v">${fmt(fm.unpaid.n)}<span class="unit"> 筆</span></div>
        <div class="s">$${fmt(fm.unpaid.amt)}</div>
      </div>
      <div class="card kpi">
        <div class="k">未處理完成</div>
        <div class="v">${fmt(fm.pending.n)}<span class="unit"> 筆</span></div>
        <div class="s">$${fmt(fm.pending.amt)}</div>
      </div>
      <div class="card kpi">
        <div class="k">預計送法務部</div>
        <div class="v">${fmt(fm.legal.n)}<span class="unit"> 筆</span></div>
        <div class="s">$${fmt(fm.legal.amt)}</div>
      </div>
      <div class="card kpi">
        <div class="k">欠款金額</div>
        <div class="v">${fmt(unpaidN)}<span class="unit"> 筆</span></div>
        <div class="s">$${fmt(unpaidAmt)}</div>
      </div>`;
    const pal = { unpaid: '#94a3b8', pending: '#1e4a7a', legal: '#64748b' };
    const dist = AR_STATUS.filter(s => s.id !== 'paid').map(s => ({ lab: s.lab, n: (fm[s.id] || {}).n || 0, color: pal[s.id], id: s.id }));
    const distN = dist.reduce((s, x) => s + x.n, 0);
    $('arStDist').innerHTML = typeShareBars(dist, distN, ['#1e4a7a'], { note: '筆數占比；催收狀態依星鴻催收查詢，逾期 30 天以上列為預計送法務部。' });
    const agePal = { b17: '#9ccc65', b814: '#f5c242', b1529: '#ef7d3b', b30: '#9f1239' };
    const ageDist = AR_AGE.map(b => ({ lab: b.lab, n: fm[b.id].n, color: agePal[b.id] }));
    if ($('arAgeDist')) {
      $('arAgeDist').innerHTML = typeShareBars(ageDist, fm.n, ['#1e4a7a'], { note: '依欠租天數分組，分母為目前範圍催收筆數。' });
    }
    const topLegal = [...(focus.kids || [])].sort((a, b) => b.m.legal.amt - a.m.legal.amt)[0];
    $('arStJudge').innerHTML = `<h4>管理判讀</h4>
      <p>${esc(focus.name)}未收 ${fmt(unpaidAmt)} 元、${fmt(unpaidN)} 筆；預計送法務部 ${fmt(fm.legal.n)} 筆／$${fmt(fm.legal.amt)}。</p>
      <p>${topLegal ? `${esc(topLegal.name)}預計送法務部金額 $${fmt(topLegal.m.legal.amt)}，為下層最高。` : '目前範圍無下層單位可比較。'}</p>`;
    $('arStFocusNote').innerHTML = `<h4>單位觀察</h4>
      <p>點單位列可切換分析範圍；點狀態數字可開啟該單位業務明細。</p>
      <p>未繳款 ${arMoney(fm.unpaid.n, fm.unpaid.amt)}；未處理完成 ${arMoney(fm.pending.n, fm.pending.amt)}。</p>`;
    renderArStaff(focus.rows || stAll, focus.name);
    renderArWatch(all);
    renderArAgWatch();
    renderArDebtDash();
    const sBtn = $('arStaffBtn');
    if (sBtn) sBtn.classList.toggle('on', !!state.arStaffOpen);
  }
  function renderArDebtDash() {
    if (!$('arDebtorTable')) return;
    const y = state.end.getFullYear();
    const viewM = state.end.getMonth() + 1;
    const rocY = y - 1911;
    const ctLab = state.arDebtCt || '轉租';
    const band = state.arDebtBand || 'all';
    const offKey = state.arDebtOff || 'all';
    const pool = arPickRows(ctLab, 'all');
    const offices = [...new Set(pool.map(r => r.office).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    if ($('arDebtOff')) {
      $('arDebtOff').innerHTML = `<option value="all">全部營業處</option>` + offices.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
      $('arDebtOff').value = offices.includes(offKey) ? offKey : 'all';
      if (!offices.includes(offKey)) state.arDebtOff = 'all';
    }
    if ($('arDebtCt')) $('arDebtCt').value = ctLab;
    if ($('arDebtBand')) $('arDebtBand').value = band;
    const offNow = state.arDebtOff || 'all';
    const rows = pool.filter(r => {
      if (offNow !== 'all' && r.office !== offNow) return false;
      if (band !== 'all' && arAgeBand(r.days) !== band) return false;
      return true;
    });
    const baseRows = pool.filter(r => band === 'all' || arAgeBand(r.days) === band);
    const totAmt = rows.reduce((s, r) => s + (Number(r.amt) || 0), 0);
    const baseAmt = baseRows.reduce((s, r) => s + (Number(r.amt) || 0), 0);
    const tenants = arTenantGroups(rows);
    const maxDays = tenants.reduce((s, t) => Math.max(s, t.days), 0);
    const longest = tenants.filter(t => t.days === maxDays && maxDays > 0);
    const over30 = tenants.filter(t => t.days >= 30);
    const over30Amt = over30.reduce((s, t) => s + t.amt, 0);
    const share = baseAmt ? ((totAmt / baseAmt) * 100).toFixed(1) : '0.0';
    const officeLab = offNow === 'all' ? '全部營業處' : offNow;
    const bandLab = band === 'all' ? '全部欠租天數' : arWatchBandLab(band);
    if ($('arDebtMeta')) $('arDebtMeta').textContent = `${rocY}年${viewM}月 ｜ ${ddLabel('office')} ｜ ${arCtName(ctLab)} ｜ ${officeLab} ｜ ${bandLab} ｜ 催收查詢筆數 ｜ 目前單位：${officeLab}`;
    if ($('arDebtStaffBtn')) $('arDebtStaffBtn').classList.toggle('on', !!state.arDebtStaffOpen);
    if ($('arDebtKpis')) {
      $('arDebtKpis').innerHTML = `
        <div class="card kpi">
          <div class="k">欠款合計</div>
          <div class="v">${fmt(totAmt)}<span class="unit"> 元</span></div>
          <div class="s">${fmt(rows.length)}筆${offNow === 'all' ? '' : ` · 金額占 ${share}%`}</div>
        </div>
        <div class="card kpi">
          <div class="k">欠款承租人數</div>
          <div class="v">${fmt(tenants.length)}<span class="unit"> 人</span></div>
          <div class="s">共${fmt(rows.length)}筆欠租</div>
        </div>
        <div class="card kpi">
          <div class="k">最長欠租天數</div>
          <div class="v">${fmt(maxDays)}<span class="unit"> 天</span></div>
          <div class="s">${longest.length ? longest.map(t => t.tn).slice(0, 3).join('、') : '—'}</div>
        </div>
        <div class="card kpi">
          <div class="k">最長欠租達30天</div>
          <div class="v">${fmt(over30.length)}<span class="unit"> 人</span></div>
          <div class="s">承租人欠款合計 $${fmt(over30Amt)}</div>
        </div>`;
    }
    const top = tenants.slice().sort((a, b) => b.amt - a.amt || b.n - a.n || a.tn.localeCompare(b.tn, 'zh-Hant'));
    const topMax = Math.max(1, ...top.map(t => t.amt));
    const nCol = Math.max(1, Math.ceil(top.length / 8));
    const topCols = Array.from({ length: nCol }, (_, c) => top.slice(c * 8, c * 8 + 8));
    const wide = nCol > 3;
    if ($('arDebtTop')) {
      $('arDebtTop').innerHTML = `<h4>承租人欠租排行榜</h4>
        <p class="note">依篩選範圍承租人欠租筆數金額排名</p>
        ${top.length ? `<div class="ar-debt-rank-scroll"><div class="off-rank-3${wide ? ' ar-debt-rank-wide' : ''}"${wide ? ` style="grid-template-columns:repeat(${nCol},minmax(220px,1fr));min-width:${nCol * 240}px"` : ''}>${topCols.map((col, ci) => `<div class="rank-list">${col.map((t, i) =>
          `<div class="rank-row" data-ar-agent="${esc(t.agent || '')}" data-ar-office="${esc(t.office || '')}">
            <b>${ci * 8 + i + 1}</b>
            <span>${esc(t.tn)}</span>
            <div class="rank-bar"><i style="width:${Math.max(0, Math.min(100, (t.amt / topMax) * 100))}%"></i></div>
            <span class="right">${fmt(t.n)}筆／$${fmt(t.amt)}</span>
          </div>`).join('')}</div>`).join('')}</div></div>` : '<p class="note">目前沒有承租人欠款資料。</p>'}`;
    }
    const offMap = new Map();
    baseRows.forEach(r => {
      const name = r.office || '—';
      if (!offMap.has(name)) offMap.set(name, { name, tns: new Set(), n: 0, amt: 0 });
      const o = offMap.get(name);
      o.tns.add(arInfoOf(r).tn || '—');
      o.n += 1;
      o.amt += Number(r.amt) || 0;
    });
    const offRows = [...offMap.values()].map(o => ({ ...o, people: o.tns.size })).sort((a, b) => b.amt - a.amt || b.n - a.n);
    const offN = offRows.reduce((s, o) => s + o.n, 0);
    const offAmt = offRows.reduce((s, o) => s + o.amt, 0);
    const offPeople = offRows.reduce((s, o) => s + o.people, 0);
    const totOn = offNow === 'all';
    if ($('arDebtOffTbl')) {
      $('arDebtOffTbl').innerHTML = `<h4>代管營業處比較</h4>
        <div class="ar-debt-off-scroll"><table class="crab-tbl ar-watch-stat"><thead><tr>
          <th>代管營業處</th><th>承租人數</th><th>欠租筆數</th><th>欠款金額</th><th>金額占比</th>
        </tr></thead><tbody>
          ${offRows.map(o => `<tr class="${!totOn && o.name === offNow ? 'on' : ''}" data-ar-debt-off="${esc(o.name)}">
            <td class="ar-hit">${esc(o.name)}</td>
            <td>${fmt(o.people)}</td>
            <td>${fmt(o.n)}</td>
            <td>$${fmt(o.amt)}</td>
            <td>${offAmt ? ((o.amt / offAmt) * 100).toFixed(1) : '0.0'}%</td>
          </tr>`).join('') || '<tr><td colspan="5">無資料</td></tr>'}
        </tbody>
        <tfoot><tr class="total${totOn ? ' on' : ''}" data-ar-debt-off="all"><td>合計</td><td>${fmt(offPeople)}</td><td>${fmt(offN)}</td><td>$${fmt(offAmt)}</td><td>100.0%</td></tr></tfoot>
        </table></div>`;
    }
    const peak = totOn ? offRows[0] : (offRows.find(o => o.name === offNow) || offRows[0]);
    if ($('arDebtJudge')) {
      $('arDebtJudge').innerHTML = `<h4>管理結論</h4>${rows.length ? `
        <p>${esc(officeLab)}｜${fmt(rows.length)} 筆欠款共 $${fmt(totAmt)}，承租人 ${fmt(tenants.length)} 人，最長帳齡 ${fmt(maxDays)} 天${longest[0] ? `（${longest[0].tn}）` : ''}。</p>
        <p>最長欠租達 30 天共 ${fmt(over30.length)} 人、$${fmt(over30Amt)}。</p>
        <p>${peak ? `${esc(peak.name)}欠款 $${fmt(peak.amt)}，為篩選範圍營業處最高。` : ''}</p>` : '<p>目前範圍無欠租案件。</p>'}`;
    }
    const debtors = [...rows.reduce((m, r) => {
      const info = arInfoOf(r);
      const tn = info.tn || '—';
      const addr = info.addr || '—';
      const key = tn + '\t' + addr;
      if (!m.has(key)) m.set(key, { tn, addr, n: 0, amt: 0, days: 0, office: r.office, agent: r.agent, rows: [] });
      const o = m.get(key);
      o.n += 1;
      o.amt += Number(r.amt) || 0;
      o.days = Math.max(o.days, Number(r.days) || 0);
      o.office = r.office || o.office;
      o.agent = r.agent || o.agent;
      o.rows.push(r);
      return m;
    }, new Map()).values()].sort((a, b) => {
      const dir = state.arDebtorTblDir === 'asc' ? 1 : -1;
      const k = state.arDebtorTblSort || 'amt';
      if (k === 'agent' || k === 'office' || k === 'tn' || k === 'addr') return String(a[k] || '').localeCompare(String(b[k] || ''), 'zh-Hant') * dir;
      return ((a[k] || 0) - (b[k] || 0)) * dir;
    });
    const dTh = (key, lab) => `<th data-tbl-sort="${key}" class="${state.arDebtorTblSort === key ? 'sort-on' : ''}">${lab}</th>`;
    const selTn = state.arDebtTn || '';
    const selAddr = state.arDebtAddr || '';
    $('arDebtorTable').innerHTML = `<h4>承租人明細</h4>
      <div class="ar-debtor-scroll"><table class="crab-tbl ar-debtor-tbl"><thead><tr>
      ${dTh('tn', '承租人')}${dTh('addr', '地址')}${dTh('agent', '代管業務')}${dTh('n', '筆數')}${dTh('amt', '欠租金額')}${dTh('days', '欠租天')}
    </tr></thead><tbody>${debtors.map(d => `<tr class="${d.tn === selTn && d.addr === selAddr ? 'on' : ''}" data-ar-debt-tn="${esc(d.tn)}" data-ar-debt-addr="${esc(d.addr)}">
      <td class="ar-hit ar-left">${esc(d.tn)}</td>
      <td class="ar-debt-addr ar-left">${esc(d.addr)}</td>
      <td class="ar-left">${esc(d.agent || '—')}</td>
      <td>${fmt(d.n)}</td>
      <td>$${fmt(d.amt)}</td>
      <td>${fmt(d.days)}</td>
    </tr>`).join('') || '<tr><td colspan="6">無資料</td></tr>'}</tbody></table></div>`;
    const box = $('arDebtStaffBox');
    if (box) {
      const open = !!state.arDebtStaffOpen;
      box.classList.toggle('hidden', !open);
      if (!open) box.innerHTML = '';
      else {
        const shown = arCaseFilterRows(rows, state.arDebtCaseQ);
        box.innerHTML = `<div class="staff-case">
          <div class="staff-case-head">
            <h4>${esc(officeLab)}｜${esc(arCtName(ctLab))}｜${esc(bandLab)}　欠租案件明細　共<span data-ar-debt-n>${fmt(shown.length)}</span>筆</h4>
            <input type="search" class="ar-case-q" data-ar-debt-q placeholder="搜尋姓名" value="${esc(state.arDebtCaseQ || '')}" autocomplete="off" />
            <button type="button" class="snap-btn snap-btn-inline" data-ar-debt-snap title="複製此區塊圖片，可貼到 PowerPoint">擷取</button>
            <button type="button" class="tool-btn close-btn" data-ar-debt-close>關閉</button>
          </div>
          <div class="staff-case-scroll">${arCaseRowsHtml(rows, state.arDebtCaseQ)}</div>
        </div>`;
      }
    }
  }

  function settleDaysOf(y, m) {
    const s = settleOf(y, m);
    if (s && s.calcStart && s.calcEnd) {
      const a = parseIso(s.calcStart), b = parseIso(s.calcEnd);
      if (a && b) return Math.max(1, Math.round((b - a) / 86400000));
    }
    return monthEnd(new Date(y, m - 1, 1)).getDate();
  }
  function sumIsSuite(r) {
    return /套房/.test(houseOf(r) || '');
  }
  function sumIsRef(r) {
    const s = srcLeafOf(r);
    return !!(s && s.group === '轉介紹');
  }
  function renderSumDash() {
    const box = $('sumBody');
    if (!box || ($('page-sum') && $('page-sum').classList.contains('hidden'))) return;
    const tab = state.sumTab || 'match';
    const y = state.end.getFullYear();
    const filterM = state.end.getMonth() + 1;
    const isYear = (state.sumGrain || 'month') === 'year';
    const pick = state.sumPick || filterM;
    const viewM = Math.min(pick, filterM);
    const m = viewM;
    const roc = y - 1911;
    const start = isYear ? new Date(y, 0, 1) : new Date(y, viewM - 1, 1);
    const end = monthEnd(new Date(y, viewM - 1, 1));
    const lastStart = isYear ? new Date(y - 1, 0, 1) : monthStart(addMonths(start, -1));
    const lastEnd = isYear ? monthEnd(new Date(y - 1, viewM - 1, 1)) : monthEnd(lastStart);
    const days = settleDaysOf(y, viewM);
    const scope = state.sumScope || '全公司';
    const hideZero = state.sumHideZero !== false;
    const rnTgt = RENEW_TARGET_RATE;
    const tabs = { kpi: '關鍵指標總表', match: '新媒合', lease: '包租率', weak: '政策戶比率', new: '新件率', ref: '轉介比率', suite: '套房比率', fam: '婚育比', renew: '續約率', ar: '應收帳款比率' };
    if ($('sumTabSeg')) $('sumTabSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
    if ($('sumGrainSeg')) $('sumGrainSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === (isYear ? 'year' : 'month')));
    if ($('sumHideZero')) $('sumHideZero').classList.toggle('on', hideZero);
    const monSel = $('sumMonth');
    if (monSel && !monSel.dataset.ready) {
      monSel.innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}月</option>`).join('');
      monSel.dataset.ready = '1';
    }
    if (monSel) monSel.value = String(viewM);
    if ($('sumTitle')) $('sumTitle').textContent = '總表數據管理｜' + (tabs[tab] || '');
    const weekCardOn = tab === 'kpi';
    if ($('sumWeekCard')) $('sumWeekCard').classList.toggle('hidden', !weekCardOn);
    if ($('sumArCt')) {
      $('sumArCt').classList.toggle('hidden', tab !== 'ar' && tab !== 'kpi');
      $('sumArCt').value = state.sumArCt || '轉租';
    }
    if ($('sumArCtLab')) $('sumArCtLab').classList.toggle('hidden', tab !== 'ar' && tab !== 'kpi');
    const arCtLab = arCtName(state.sumArCt || '轉租');
    if ($('sumMeta')) $('sumMeta').textContent = `${roc}年${isYear ? '1–' + viewM + '月累計' : viewM + '月'} ｜ ${scope}${tab === 'ar' || tab === 'kpi' ? ' ｜ ' + arCtLab : ''}${tab === 'fam' ? ' ｜ 歸屬業務營業處' : ''}${tab === 'kpi' ? ' ｜ 目標＝預估 ｜ 包租率＝轉租／新媒合' : ''} ｜ 結績總天數 ${days} 天 ｜ 點上方單位只看當區；負數紅字`;
    const rowCache = new Map();
    const rowsOf = (id, which, kind) => {
      const k = kind || tab;
      const key = id + '|' + which + '|' + k;
      if (rowCache.has(key)) return rowCache.get(key);
      const set = unitOfficeSet(id);
      const st = which === 'last' ? lastStart : start;
      const en = which === 'last' ? lastEnd : end;
      let rows = [];
      if (k === 'lease') rows = leaseNewRows(st, en, set, 'lease');
      else if (k === 'weak') rows = leaseNewRows(st, en, set, 'weak');
      else if (k === 'new') rows = leaseNewRows(st, en, set, 'new');
      else if (k === 'renew' || k === 'ar') rows = [];
      else rows = unitPerf(set, st, en);
      rowCache.set(key, rows);
      return rows;
    };
    const staffOf = id => unitStaff(unitOfficeSet(id));
    const packMatch = (id, which) => {
      const rows = rowsOf(id, which, 'match');
      const n = rows.length;
      const set = unitOfficeSet(id);
      const roster = orgHrRoster(set).filter(p => !p.left);
      const people = roster;
      const moved = roster.filter(p => rows.some(r => r.sl === p.name)).length;
      const tgt = which === 'last' ? sumTargets(set, lastStart, lastEnd) : sumTargets(set, start, end);
      let fcst = 0;
      if (which !== 'last') {
        const yy = start.getFullYear();
        for (let mm = start.getMonth() + 1; mm <= end.getMonth() + 1; mm++) fcst += sumFcst(set, yy, mm);
      }
      return { n, tgt, fcst, people: people.length, moved, rows };
    };
    const packLease = (id, which) => {
      const rows = rowsOf(id, which, 'lease');
      const s = leaseShare(rows);
      const yr3 = rows.filter(r => isMgmtCt(r) && isThreeYearTerm(r)).length;
      const set = unitOfficeSet(id);
      let toLease = 0;
      const y0 = which === 'last' ? lastStart.getFullYear() : y;
      const m0 = which === 'last' ? lastStart.getMonth() + 1 : start.getMonth() + 1;
      const m1 = which === 'last' ? lastEnd.getMonth() + 1 : viewM;
      for (let mm = m0; mm <= m1; mm++) {
        toLease += mgmtToLeaseRows(y0, mm).filter(r => officeSetHasRow(set, r, r.so)).length;
      }
      const re = uniqueById(ROWS.filter(r =>
        (r.ft === '到期再媒合' || r.ft === '解約再媒合') && isCyclePerf(r) &&
        startIn(r, which === 'last' ? lastStart : start, which === 'last' ? lastEnd : end) &&
        officeSetHasRow(set, r, r.so)
      )).length;
      return { n: s.n, lease: s.lease, mgmt: s.mgmt, rate: s.rate, yr3, toLease, re, rows };
    };
    const packWeak = (id, which) => {
      const rows = rowsOf(id, which, 'weak');
      const s = weakShare(rows);
      return { n: s.n, lease: s.lease, mgmt: s.mgmt, rate: s.rate, rows };
    };
    const packNew = (id, which) => {
      const rows = rowsOf(id, which, 'new');
      const s = newShare(rows);
      const non = rows.filter(r => !isCrabFt(r));
      const newNon = non.filter(isNewRateHit).length;
      return { n: s.n, lease: s.lease, rate: s.rate, cut: non.length ? newNon / non.length : 0, rows };
    };
    const packRef = (id, which) => {
      const rows = rowsOf(id, which);
      const ref = rows.filter(sumIsRef).length;
      return { n: rows.length, ref, cold: rows.length - ref, rate: rows.length ? ref / rows.length : 0, rows };
    };
    const packSuite = (id, which) => {
      const rows = rowsOf(id, which);
      const suite = rows.filter(sumIsSuite).length;
      return { n: rows.length, suite, whole: rows.length - suite, rate: rows.length ? suite / rows.length : 0, rows };
    };
    const packFam = (id, which) => {
      const st = which === 'last' ? lastStart : start;
      const en = which === 'last' ? lastEnd : end;
      const rows = famRows(unitOfficeSet(id), st, en);
      const wed = rows.filter(isWedFam).length;
      const kid = rows.filter(isKidFam).length;
      const mix = rows.filter(isMixFam).length;
      return { n: rows.length, wed, kid, mix, rate: rows.length ? mix / rows.length : 0, rows };
    };
    const packRn = (id, which) => {
      const st = which === 'last' ? lastStart : start;
      const en = which === 'last' ? lastEnd : end;
      const set = unitOfficeSet(id);
      const p = rnPackRange(st, en, set);
      const qEnd = which === 'last' ? lastEnd : end;
      const lead1 = rnPackRange(rnLeadWindow(qEnd, 1).start, rnLeadWindow(qEnd, 1).end, set);
      const lead2 = rnPackRange(rnLeadWindow(qEnd, 2).start, rnLeadWindow(qEnd, 2).end, set);
      const conv = rnConvRange(st, en, set);
      return {
        due: p.due, keep: p.keep, done: p.done, valid: p.valid,
        miss: p.miss || 0, early: p.early || 0,
        rate: p.rate, den: p.den, num: p.num,
        lead1: lead1.rate, lead2: lead2.rate,
        toLease: conv.toLease || 0, yr3: conv.yr3 || 0
      };
    };
    const packAr = (id) => {
      const set = unitOfficeSet(id);
      const ct = state.sumArCt || '轉租';
      const rows = ARREARS.filter(r => {
        if (ct && ct !== 'all' && !String(r.ct || '').includes(ct)) return false;
        const so = crabNormSo(r.office);
        return officeSetHasRow(set, { so, city: r.city, addr: r.addr }, so);
      });
      return arPack(rows);
    };
    const packKpi = (id) => {
      const m = packMatch(id);
      const w = packWeak(id);
      const nw = packNew(id);
      const f = packFam(id);
      const rn = packRn(id);
      const ar = packAr(id);
      const leaseN = (m.rows || []).filter(r => isSubletCt(r) || isLeaseCt(r)).length;
      const fcst = m.fcst || 0;
      return {
        tgt: fcst, n: m.n, hit: fcst ? m.n / fcst : 0,
        people: m.people || 0,
        moved: m.moved || 0, avg: m.people ? m.n / m.people : 0,
        leaseN, leaseRate: m.n ? leaseN / m.n : 0,
        weakRate: w.rate, newRate: nw.rate,
        famN: f.mix, famRate: f.rate,
        rnRate: rn.rate, lead1: rn.lead1,
        arN: ar.n, arAmt: ar.amt,
        ar1529n: (ar.b1529 && ar.b1529.n) || 0,
        ar1529amt: (ar.b1529 && ar.b1529.amt) || 0,
        ar30n: (ar.b30 && ar.b30.n) || 0,
        ar30amt: (ar.b30 && ar.b30.amt) || 0
      };
    };
    const metricOf = (id, which) => {
      if (tab === 'kpi') return packKpi(id);
      if (tab === 'lease') return packLease(id, which);
      if (tab === 'weak') return packWeak(id, which);
      if (tab === 'new') return packNew(id, which);
      if (tab === 'ref') return packRef(id, which);
      if (tab === 'suite') return packSuite(id, which);
      if (tab === 'fam') return packFam(id, which);
      if (tab === 'renew') return packRn(id, which);
      if (tab === 'ar') return packAr(id);
      return packMatch(id, which);
    };
    const inScope = o => {
      if (scope === '全公司') return true;
      if (REGIONS[scope]) return REGIONS[scope].includes(o);
      return o === scope;
    };
    const ytdStart = new Date(y, 0, 1);
    const ytdNCache = new Map();
    const ytdMatchN = id => {
      if (ytdNCache.has(id)) return ytdNCache.get(id);
      const n = unitPerf(unitOfficeSet(id), ytdStart, end).length;
      ytdNCache.set(id, n);
      return n;
    };
    const hasYtdPerf = id => ytdMatchN(id) > 0;
    const hasPerf = now => !!(now.n || now.due || now.amt);
    const shownOffices = SALES_OFFICES.filter(o => {
      if (!inScope(o)) return false;
      if (hideZero && !hasYtdPerf(o)) return false;
      const now = metricOf(o);
      if (isYear) return hideZero ? hasPerf(now) : true;
      const last = tab === 'ar' ? now : metricOf(o, 'last');
      const ln = last.n || last.due || 0;
      return hasPerf(now) || ln || now.tgt || now.fcst || now.people;
    });
    const regionShown = id => REGIONS[id].some(o => shownOffices.includes(o));
    const supportCityLeaves = () => CITIES.map(c => SUPPORT_CITY_PFX + c).filter(id => {
      if (hideZero && !hasYtdPerf(id)) return false;
      const now = metricOf(id);
      if (isYear) return hideZero ? hasPerf(now) : true;
      if (tab === 'ar') return hasPerf(now);
      const last = metricOf(id, 'last');
      const ln = last.n || last.due || 0;
      return hasPerf(now) || ln;
    });
    const cityLeaf = id => ({ id, name: supportCityName(id), kind: 'scity', kids: [] });
    const buKids = [];
    Object.entries(REGIONS).forEach(([rid, arr]) => {
      if (!regionShown(rid)) return;
      const kids = arr.filter(o => shownOffices.includes(o)).map(o => ({ id: o, name: o, kind: 'office', region: rid, kids: [] }));
      if (!kids.length) return;
      buKids.push({ id: rid, name: rid, kind: 'region', kids });
    });
    const supportKids = supportCityLeaves().map(cityLeaf);
    const showSupport = !(hideZero && !hasYtdPerf('業務支援管理部')) && (!isYear || hasPerf(metricOf('業務支援管理部')) || !hideZero);
    const showTel = !(hideZero && !hasYtdPerf('電服部')) && (!isYear || hasPerf(metricOf('電服部')) || !hideZero);
    const shownMulti = MULTI_OFFICES.filter(o => {
      if (hideZero && !hasYtdPerf(o)) return false;
      const now = metricOf(o);
      if (isYear) return hideZero ? hasPerf(now) : true;
      const last = tab === 'ar' ? now : metricOf(o, 'last');
      const ln = last.n || last.due || 0;
      return hasPerf(now) || ln || now.tgt || now.fcst || now.people;
    });
    const multiKids = shownMulti.map(o => ({ id: o, name: o, kind: 'office', kids: [] }));
    const showMulti = !(hideZero && !hasYtdPerf('多元開發部')) && (!isYear || hasPerf(metricOf('多元開發部')) || !hideZero);
    let root;
    if (scope === '全公司') {
      const kids = [{ id: '營業部', name: '營業部', kind: 'dept', kids: buKids }];
      if (showSupport) kids.push({ id: '業務支援管理部', name: '業務支援管理部', kind: 'support', kids: supportKids });
      if (showTel) kids.push({ id: '電服部', name: '電服部', kind: 'tel', kids: [] });
      if (showMulti) kids.push({ id: '多元開發部', name: '多元開發部', kind: 'dept', kids: multiKids });
      root = { id: '全公司', name: '全公司', kind: 'co', kids };
    } else if (scope === '營業部') {
      root = { id: '營業部', name: '營業部', kind: 'dept', kids: buKids };
    } else if (scope === '業務支援管理部') {
      root = { id: '業務支援管理部', name: '業務支援管理部', kind: 'support', kids: supportKids };
    } else if (scope === '多元開發部' || scope === '多元開發部(全)') {
      root = { id: '多元開發部', name: '多元開發部', kind: 'dept', kids: multiKids };
    } else if (isSupportCityId(scope)) {
      root = cityLeaf(scope);
    } else if (REGIONS[scope]) {
      root = {
        id: scope, name: scope, kind: 'region',
        kids: REGIONS[scope].filter(o => shownOffices.includes(o)).map(o => ({ id: o, name: o, kind: 'office', region: scope, kids: [] }))
      };
    } else {
      root = { id: scope, name: scope, kind: 'bu', kids: [] };
    }
    if (tab === 'kpi' && state.sumKpiSort && state.sumKpiSort.k) {
      const sk = state.sumKpiSort;
      const lowerK = sk.k === 'arN' || sk.k === 'arAmt' || sk.k === 'ar1529n' || sk.k === 'ar1529amt';
      const kpiSortMemo = new Map();
      const kpiSortVal = id => {
        if (kpiSortMemo.has(id)) return kpiSortMemo.get(id);
        const x = packKpi(id);
        const v = x[sk.k];
        kpiSortMemo.set(id, v);
        return v;
      };
      const sortKids = node => {
        (node.kids || []).forEach(sortKids);
        if (!(node.kids && node.kids.length)) return;
        node.kids.sort((a, b) => {
          const va = Number(kpiSortVal(a.id));
          const vb = Number(kpiSortVal(b.id));
          const na = va === va ? va : (lowerK ? Infinity : -Infinity);
          const nb = vb === vb ? vb : (lowerK ? Infinity : -Infinity);
          if (na !== nb) {
            const raw = lowerK ? na - nb : nb - na;
            return sk.dir === 'asc' ? -raw : raw;
          }
          return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
        });
      };
      sortKids(root);
    }
    const sumClosed = new Set(state.sumClosed || []);
    const leaves = [];
    const walkSum = (node, depth) => {
      const kids = node.kids || [];
      const hasKids = kids.length > 0;
      const isOpen = !sumClosed.has(node.id);
      leaves.push({ ...node, depth, hasKids, isOpen });
      if (hasKids && isOpen) kids.forEach(k => walkSum(k, depth + 1));
    };
    walkSum(root, 0);
    const foldIds = [];
    const walkFold = n => {
      if (n.kids && n.kids.length) {
        if (n.id !== root.id) foldIds.push(n.id);
        n.kids.forEach(walkFold);
      }
    };
    walkFold(root);
    state.sumFoldIds = foldIds;
    const allFolded = foldIds.length > 0 && foldIds.every(id => sumClosed.has(id));
    if ($('sumFoldBtn')) $('sumFoldBtn').textContent = allFolded ? '全部展開' : '全部收合';
    const rankKey = row => {
      const x = metricOf(row.id);
      if (tab === 'match') return x.tgt ? x.n / x.tgt : 0;
      if (tab === 'fam') return x.mix || 0;
      if (tab === 'renew') return x.lead1 || 0;
      if (tab === 'lease' || tab === 'weak' || tab === 'new' || tab === 'ref' || tab === 'suite') return x.rate || 0;
      return x.n || 0;
    };
    const rankSrc = shownOffices.map(o => ({ id: o, v: rankKey({ id: o }) })).sort((a, b) => b.v - a.v);
    const rankMap = {};
    rankSrc.forEach((x, i) => { rankMap[x.id] = i + 1; });
    const medal = id => {
      const r = rankMap[id];
      if (!r) return '—';
      return r <= 3 ? `<b>${r}</b>` : String(r);
    };
    const signed = v => {
      const n = Math.round(v || 0);
      const t = (n > 0 ? '+' : '') + fmt(n);
      return n < 0 ? `<span class="neg">${t}</span>` : t;
    };
    const pct1 = v => ((v || 0) * 100).toFixed(0) + '%';
    const pct1d = v => ((v || 0) * 100).toFixed(1) + '%';
    const bar = (v, max, lab) => {
      const p = Math.max(0, Math.min(100, (max ? v / max : v) * 100));
      return `<span class="sum-bar"><i><b style="width:${p}%"></b></i><span>${lab || pct1(max ? v / max : v)}</span></span>`;
    };
    const coRn = packRn('營業部');
    const coNew = packNew('營業部');
    const coNewLast = packNew('營業部', 'last');
    const coWeak = packWeak('營業部');
    const coWeakLast = packWeak('營業部', 'last');
    const coLease = packLease('營業部');
    const coLeaseLast = packLease('營業部', 'last');
    const rateTone = (v, tgt, avg) => {
      const n = v || 0;
      if (n >= tgt) return `<span class="sum-hit">${pct1(n)}</span>`;
      if (avg != null && n < avg) return `<span class="neg">${pct1(n)}</span>`;
      return pct1(n);
    };
    const matchNTone = (n, fcst) => {
      if ((n || 0) < 10) return `<span class="neg">${fmt(n)}</span>`;
      if (fcst != null && n > fcst) return `<span class="sum-hit">${fmt(n)}</span>`;
      return fmt(n);
    };
    const ownerChip = (id, name) => {
      const ow = id === '全公司' ? '營運部長' : (displayOwner(id, name) || ownerLabel(id) || '—');
      return `<button type="button" class="sum-owner${scope === id ? ' on' : ''}" data-sum-scope="${esc(id)}"><div class="k">${esc(name)}</div><div class="v">${esc(ow)}</div></button>`;
    };
    const ownerStrip = `<div class="sum-owners" id="sumOwners">
      ${ownerChip('全公司', '全公司')}
      ${Object.keys(REGIONS).map(r => ownerChip(r, r)).join('')}
      ${ownerChip('業務支援管理部', '業務支援管理部')}
      ${ownerChip('電服部', '電服部')}
      ${ownerChip('多元開發部', '多元開發部')}
    </div>`;
    if (tab === 'kpi') {
      const kpiMemo = new Map();
      const kpiOf = id => {
        if (kpiMemo.has(id)) return kpiMemo.get(id);
        const x = packKpi(id);
        kpiMemo.set(id, x);
        return x;
      };
      const officeIds = shownOffices.filter(o => SALES_OFFICES.includes(o) || isSupportCityId(o));
      const avgOf = key => {
        const vs = officeIds.map(id => Number(kpiOf(id)[key])).filter(v => v === v);
        return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
      };
      const rankOf = (key, ids) => {
        const arr = (ids || officeIds).map(id => ({ id, v: Number(kpiOf(id)[key]) })).filter(x => x.v === x.v);
        arr.sort((a, b) => b.v - a.v);
        const map = {};
        arr.forEach((x, i) => { map[x.id] = i + 1; });
        return map;
      };
      const avgs = {
        hit: avgOf('hit'), leaseRate: avgOf('leaseRate'), weakRate: avgOf('weakRate'),
        newRate: avgOf('newRate'), rnRate: avgOf('rnRate'), lead1: avgOf('lead1'),
        ar1529amt: avgOf('ar1529amt'), ar30amt: avgOf('ar30amt')
      };
      const ranks = {
        leaseRate: rankOf('leaseRate'), weakRate: rankOf('weakRate'), newRate: rankOf('newRate'),
        lead1: rankOf('lead1'), famRate: rankOf('famRate')
      };
      const regionIds = Object.keys(REGIONS).filter(rid => regionShown(rid));
      const regionRanks = {
        leaseRate: rankOf('leaseRate', regionIds), weakRate: rankOf('weakRate', regionIds),
        newRate: rankOf('newRate', regionIds), lead1: rankOf('lead1', regionIds),
        famRate: rankOf('famRate', regionIds)
      };
      const tgts = {
        hit: 1, leaseRate: LEASE_TARGET_RATE, weakRate: WEAK_TARGET_RATE,
        newRate: NEW_TARGET_RATE, rnRate: rnTgt, lead1: RENEW_LEAD1_RATE
      };
      const isOff = kind => kind === 'office' || kind === 'scity';
      const tone = (id, kind, key, val, html) => {
        const n = val || 0;
        const off = isOff(kind);
        if (key === 'n') {
          if (!off) return html;
          if (n >= 20) return `<span class="sum-hit">${html}</span>`;
          if (n < 10) return `<span class="neg">${html}</span>`;
          return html;
        }
        if (key === 'moved') {
          if (n >= 8) return `<span class="sum-hit">${html}</span>`;
          return html;
        }
        if (key === 'famN') {
          if (!off) return html;
          if (n >= 5) return `<span class="sum-hit">${html}</span>`;
          if (n === 0) return `<span class="neg">${html}</span>`;
          return html;
        }
        if (key === 'ar1529amt' || key === 'ar30amt') {
          if (!off) return html;
          if (n > (avgs[key] || 0)) return `<span class="neg">${html}</span>`;
          return html;
        }
        const tgt = tgts[key];
        if (tgt != null && n >= tgt) return `<span class="sum-hit">${html}</span>`;
        if (off && avgs[key] != null && n < avgs[key]) return `<span class="neg">${html}</span>`;
        return html;
      };
      const rkCell = (id, kind, key) => {
        const map = kind === 'region' ? regionRanks[key] : (isOff(kind) ? ranks[key] : null);
        if (!map) return '';
        const r = map[id];
        if (!r) return '—';
        return r <= 3 ? `<b>${r}</b>` : String(r);
      };
      const sk = state.sumKpiSort || {};
      const th = (key, lab) => {
        const on = sk.k === key;
        const mark = on ? (sk.dir === 'asc' ? ' ▲' : ' ▼') : '';
        return `<th data-kpi-sort="${key}" class="${on ? 'kpi-on' : ''}">${lab}${mark}</th>`;
      };
      const clsOfK = kind => kind === 'co' ? 'tot'
        : (kind === 'dept' || kind === 'support' || kind === 'tel' || kind === 'bu') ? 'tot-sub'
        : (kind === 'region' ? 'reg' : '');
      const markOf = tbl => tbl === 'reg'
        ? (state.sumKpiMarkReg || { id: '全公司', kind: 'co' })
        : tbl === 'bu'
          ? (state.sumKpiMarkBu || { id: '營業部', kind: 'co' })
          : null;
      const arPair = (n, amt) => `${fmt(n)}／$${fmt(amt)}`;
      const rowOf = (leaf, tbl) => {
        const x = kpiOf(leaf.id);
        const ow = leaf.id === '全公司' || leaf.id === '營業部' ? '營運部長' : (displayOwner(leaf.id, leaf.name) || '—');
        const kpiMark = markOf(tbl);
        const marked = !!(kpiMark && leaf.id === kpiMark.id && leaf.kind === kpiMark.kind);
        let cls = clsOfK(leaf.kind);
        if (marked) cls = 'tot';
        else if (leaf.kind === 'co') cls = 'tot-sub';
        const nameCls = (isOff(leaf.kind) || leaf.kind === 'region') ? ' kpi-name' : '';
        const unitTd = `<td class="sum-unit${leaf.kind === 'scity' ? ' city' : ''}${nameCls}" data-sum-scope="${esc(leaf.id)}"><span>${esc(leaf.name)}</span></td>`;
        const t = (key, html) => tone(leaf.id, leaf.kind, key, x[key], html);
        return `<tr class="${cls}" data-kpi-row="${esc(leaf.id)}" data-kpi-kind="${esc(leaf.kind)}" data-kpi-tbl="${esc(tbl || 'bu')}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(x.tgt)}</td>
          <td>${t('n', fmt(x.n))}</td>
          <td>${t('hit', pct1(x.hit))}</td>
          <td>${fmt(x.people)}</td>
          <td>${t('moved', fmt(x.moved))}</td>
          <td>${(x.avg || 0).toFixed(1)}</td>
          <td>${t('leaseRate', pct1(x.leaseRate))}</td>
          <td>${rkCell(leaf.id, leaf.kind, 'leaseRate')}</td>
          <td>${t('weakRate', pct1(x.weakRate))}</td>
          <td>${rkCell(leaf.id, leaf.kind, 'weakRate')}</td>
          <td>${t('newRate', pct1(x.newRate))}</td>
          <td>${rkCell(leaf.id, leaf.kind, 'newRate')}</td>
          <td>${t('rnRate', pct1(x.rnRate))}</td>
          <td>${t('lead1', pct1(x.lead1))}</td>
          <td>${rkCell(leaf.id, leaf.kind, 'lead1')}</td>
          <td>${t('famN', fmt(x.famN))}</td>
          <td>${pct1(x.famRate)}</td>
          <td>${rkCell(leaf.id, leaf.kind, 'famRate')}</td>
          <td>${t('ar1529amt', arPair(x.ar1529n, x.ar1529amt))}</td>
          <td>${t('ar30amt', arPair(x.ar30n, x.ar30amt))}</td>
        </tr>`;
      };
      const head1 = `<tr>
        <th rowspan="2">單位</th><th rowspan="2">單位主管</th>
        <th class="kpi-g" colspan="6">新媒合達成率100%</th>
        <th class="kpi-g" colspan="2">包租率50%</th>
        <th class="kpi-g" colspan="2">政策戶率50%</th>
        <th class="kpi-g" colspan="2">新件率90%</th>
        <th class="kpi-g" colspan="3">續約率80%</th>
        <th class="kpi-g" colspan="3">婚育率</th>
        <th class="kpi-g" colspan="2">應收帳款</th>
      </tr><tr>
        ${th('tgt', '目標')}${th('n', '新媒合')}${th('hit', '達成率')}${th('people', '組織')}${th('moved', '實動')}${th('avg', '均件')}
        ${th('leaseRate', '包租率')}${th('leaseRate', '排名')}
        ${th('weakRate', '政策戶')}${th('weakRate', '排名')}
        ${th('newRate', '新件率')}${th('newRate', '排名')}
        ${th('rnRate', '當月')}${th('lead1', '領先1M')}${th('lead1', '排名')}
        ${th('famN', '婚育數')}${th('famRate', '婚育率')}${th('famRate', '排名')}
        ${th('ar1529amt', '帳齡15-29天')}${th('ar30amt', '帳齡30天↑')}
      </tr>`;
      const kpiWrap = (rows, tbl) => `<div class="sum-tbl-wrap kpi-block"><table class="sum-tbl kpi-all"><thead>${head1}</thead>
        <tbody>${rows.map(r => rowOf(r, tbl || 'bu')).join('')}</tbody></table></div>`;
      const kpiSub = t => `<h4 class="kpi-sub">${t}</h4>`;
      const kpiSec = html => `<div class="kpi-sec">${html}</div>`;
      const kpiNote = '<p class="note">表頭可點選排序。本頁目標＝預估。包租率＝轉租件／新媒合。新媒合≥20件藍字、低於10件紅字；實動≥8人藍字；包租／政策戶／新件／續約達標藍字、低於平均值紅字；婚育數≥5藍字、0件紅字；帳齡金額大於平均值紅字。應收列筆數／金額。</p>';
      const nodeOf = (id, name, kind, depth) => ({ id, name, kind, depth: depth || 0, hasKids: false, isOpen: false, kids: [] });
      const sortNodes = arr => {
        if (!(state.sumKpiSort && state.sumKpiSort.k) || !arr.length) return arr;
        const sk = state.sumKpiSort;
        const lowerK = sk.k === 'ar1529amt' || sk.k === 'ar30amt' || sk.k === 'arN' || sk.k === 'arAmt';
        return arr.slice().sort((a, b) => {
          const va = Number(kpiOf(a.id)[sk.k]);
          const vb = Number(kpiOf(b.id)[sk.k]);
          const na = va === va ? va : (lowerK ? Infinity : -Infinity);
          const nb = vb === vb ? vb : (lowerK ? Infinity : -Infinity);
          if (na !== nb) {
            const raw = lowerK ? na - nb : nb - na;
            return sk.dir === 'asc' ? -raw : raw;
          }
          return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
        });
      };
      const salesIds = shownOffices.filter(o => SALES_OFFICES.includes(o));
      const buRows = [nodeOf('營業部', '營業部', 'co', 0)].concat(
        sortNodes(salesIds.map(o => nodeOf(o, o, 'office', 1)))
      );
      const regionRows = [];
      if (scope === '全公司' || scope === '營業部') {
        if (scope === '全公司') regionRows.push(nodeOf('全公司', '全公司', 'co', 0));
        regionRows.push(nodeOf('營業部', '營業部', 'dept', 0));
        const regs = Object.keys(REGIONS).filter(rid => regionShown(rid)).map(rid => nodeOf(rid, rid, 'region', 1));
        regionRows.push(...sortNodes(regs));
        if (showSupport) regionRows.push(nodeOf('業務支援管理部', '業務支援管理部', 'support', 0));
        if (showTel) regionRows.push(nodeOf('電服部', '電服部', 'tel', 0));
        if (showMulti) regionRows.push(nodeOf('多元開發部', '多元開發部', 'dept', 0));
      } else if (REGIONS[scope]) {
        regionRows.push(nodeOf(scope, scope, 'region', 0));
      }
      const blocks = [];
      if (scope === '全公司' || scope === '營業部' || SALES_OFFICES.includes(scope) || REGIONS[scope]) {
        let buShow = buRows;
        if (SALES_OFFICES.includes(scope)) buShow = [nodeOf('營業部', '營業部', 'co', 0), nodeOf(scope, scope, 'office', 1)];
        else if (REGIONS[scope]) {
          const kids = (REGIONS[scope] || []).filter(o => salesIds.includes(o)).map(o => nodeOf(o, o, 'office', 1));
          buShow = [nodeOf('營業部', '營業部', 'co', 0)].concat(sortNodes(kids));
        }
        if (buShow.length) blocks.push(kpiSec(kpiSub('營業處指標排名') + kpiNote + kpiWrap(buShow, 'bu')));
      }
      if (regionRows.length) blocks.push(kpiSec(kpiSub('營業區指標排名') + kpiWrap(regionRows, 'reg')));
      if (scope === '業務支援管理部' || isSupportCityId(scope)) {
        const cities = sortNodes(supportCityLeaves().map(id => nodeOf(id, supportCityName(id), 'scity', 1)));
        blocks.push(kpiSec(kpiWrap([nodeOf('業務支援管理部', '業務支援管理部', 'support', 0)].concat(cities))));
      }
      if (scope === '多元開發部' || scope === '多元開發部(全)' || shownMulti.includes(scope)) {
        const kids = sortNodes(shownMulti.map(o => nodeOf(o, o, 'office', 1)));
        blocks.push(kpiSec(kpiWrap([nodeOf('多元開發部', '多元開發部', 'dept', 0)].concat(kids))));
      }
      if (scope === '電服部') blocks.push(kpiSec(kpiWrap([nodeOf('電服部', '電服部', 'tel', 0)])));
      const weekBlock = (() => {
        const weeks = settleWeeks(y, viewM);
        const md = d => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
        const wStart = new Date(y, viewM - 1, 1);
        const wEnd = monthEnd(wStart);
        const offices = SALES_OFFICES.filter(o => {
          if (!inScope(o)) return false;
          const set = unitOfficeSet(o);
          return sumFcst(set, y, viewM) > 0 || unitPerf(set, wStart, wEnd).length > 0;
        });
        let sel = state.sumWeekFocus;
        if (!Array.isArray(sel)) sel = (!sel || sel === '營業部') ? [] : [sel];
        sel = sel.filter(o => offices.includes(o));
        state.sumWeekFocus = sel;
        const allMode = !sel.length;
        const focusSet = allMode ? unitOfficeSet('營業部') : new Set(sel);
        const rows = unitPerf(focusSet, wStart, wEnd);
        const monthT = sumFcst(focusSet, y, viewM);
        const targets = splitWeekTargets(monthT, weeks);
        const actual = bucketWeeks(rows, weeks);
        const yoyWeeks = settleWeeks(y - 1, viewM);
        const yoyRows = unitPerf(focusSet, new Date(y - 1, viewM - 1, 1), monthEnd(new Date(y - 1, viewM - 1, 1)));
        const yoy = alignWeekCounts(bucketWeeks(yoyRows, yoyWeeks), weeks.length);
        const live = weekLiveIndex(weeks, y, viewM);
        const dash = i => live.live < 0 || i > live.live;
        const cumAt = i => {
          const t = targets.slice(0, i + 1).reduce((s, n) => s + n, 0);
          const a = dash(i) ? null : actual.slice(0, i + 1).reduce((s, n) => s + n, 0);
          return { t, a };
        };
        const wkT = live.live >= 0 ? targets[live.live] : (targets[0] || 0);
        const wkA = live.live >= 0 ? actual[live.live] : 0;
        const run = live.live >= 0 ? cumAt(live.live) : { t: 0, a: 0 };
        const runA = run.a || 0;
        const weekHitDen = run.t || 0;
        const weekHit = weekHitDen ? Math.round(runA / weekHitDen * 100) : 0;
        const people = orgHrRoster(focusSet).filter(p => !p.left).length;
        const movedOf = list => new Set((list || []).map(r => r.sl).filter(s => s && s !== '公司')).size;
        const moved = movedOf(rows);
        const avg = moved ? (runA / moved).toFixed(1) : '0.0';
        const focusLab = allMode ? '營業部總覽' : (sel.length === 1 ? sel[0] : `合計（${sel.length}處）`);
        const period = weeks.length ? `${md(weeks[0].start)}–${md(weeks[weeks.length - 1].end)}` : '—';
        const pair = (a, b) => `${fmt(a)}／${fmt(b)}`;
        const dtxt = v => (v > 0 ? '+' : '') + fmt(v);
        const dcls = v => (v < 0 ? 'neg' : (v > 0 ? 'pos' : ''));
        const body = weeks.map((w, i) => {
          const c = cumAt(i);
          const hide = dash(i);
          const hitPct = targets[i] ? (actual[i] / targets[i] * 100) : null;
          const wGap = actual[i] - targets[i];
          return `<tr class="${i === live.live ? 'on' : ''}">
            <td>W${i + 1}</td>
            <td>${md(w.start)}–${md(w.end)}</td>
            <td>${fmt(targets[i])}</td>
            <td>${hide ? '—' : fmt(actual[i])}</td>
            <td class="${hide ? '' : dcls(wGap)}">${hide ? '—' : dtxt(wGap)}</td>
            <td class="${hide || hitPct == null ? '' : dcls(hitPct - 100)}">${hide || hitPct == null ? '—' : hitPct.toFixed(1) + '%'}</td>
            <td>${fmt(c.t)}</td>
            <td>${hide ? '—' : fmt(c.a)}</td>
            <td class="${hide ? '' : dcls((c.a || 0) - c.t)}">${hide ? '—' : dtxt((c.a || 0) - c.t)}</td>
          </tr>`;
        }).join('') || '<tr><td colspan="9">尚無結績週期</td></tr>';
        const pills = [`<button type="button" data-sum-week-focus="營業部" class="${allMode ? 'on' : ''}">營業部總覽</button>`]
          .concat(offices.map(o => `<button type="button" data-sum-week-focus="${esc(o)}" class="${sel.includes(o) ? 'on' : ''}">${esc(o)}</button>`))
          .join('');
        const weekKpiMemo = new Map();
        const weekKpiOf = id => {
          if (weekKpiMemo.has(id)) return weekKpiMemo.get(id);
          const set = id === '__WEEKSEL__' ? focusSet : unitOfficeSet(id);
          let base;
          if (id === '__WEEKSEL__') {
            const parts = sel.map(packKpi);
            const sumK = k => parts.reduce((s, p) => s + (Number(p[k]) || 0), 0);
            const nAll = sumK('n') || 0;
            const wavg = k => nAll ? parts.reduce((s, p) => s + (Number(p[k]) || 0) * (p.n || 0), 0) / nAll : 0;
            base = {
              tgt: sumK('tgt'), n: nAll, hit: 0,
              people: sumK('people'), moved: sumK('moved'), avg: 0,
              leaseN: sumK('leaseN'), leaseRate: 0,
              weakRate: wavg('weakRate'), newRate: wavg('newRate'),
              famN: sumK('famN'), famRate: wavg('famRate'),
              rnRate: wavg('rnRate'), lead1: wavg('lead1'),
              ar1529n: sumK('ar1529n'), ar1529amt: sumK('ar1529amt'),
              ar30n: sumK('ar30n'), ar30amt: sumK('ar30amt')
            };
          } else {
            base = packKpi(id);
          }
          const all = unitPerf(set, wStart, wEnd);
          const counts = bucketWeeks(all, weeks);
          const liveIdx = live.live;
          const n = liveIdx < 0 ? 0 : counts.slice(0, liveIdx + 1).reduce((s, x) => s + x, 0);
          const monthFcst = sumFcst(set, y, viewM);
          const wt = splitWeekTargets(monthFcst, weeks);
          const tgt = liveIdx < 0 ? 0 : wt.slice(0, liveIdx + 1).reduce((s, x) => s + x, 0);
          const wtdRows = liveIdx < 0 ? [] : all.filter(r => {
            const d = submitDateOf(r);
            if (!d || d <= weeks[0].end) return true;
            if (d > weeks[weeks.length - 1].end) return liveIdx >= weeks.length - 1;
            const i = weeks.findIndex(w => d >= w.start && d <= w.end);
            return (i >= 0 ? i : weeks.length - 1) <= liveIdx;
          });
          const roster = orgHrRoster(set).filter(p => !p.left);
          const people = roster.length;
          const moved = movedOf(wtdRows);
          const leaseN = wtdRows.filter(r => isSubletCt(r) || isLeaseCt(r)).length;
          const x = {
            ...base,
            tgt, n, hit: tgt ? n / tgt : 0,
            people, moved, avg: moved ? n / moved : 0,
            leaseN, leaseRate: n ? leaseN / n : 0
          };
          weekKpiMemo.set(id, x);
          return x;
        };
        const weekAvgOf = key => {
          const vs = offices.map(id => Number(weekKpiOf(id)[key])).filter(v => v === v);
          return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : 0;
        };
        const wAvgs = {
          hit: weekAvgOf('hit'), leaseRate: weekAvgOf('leaseRate'), weakRate: weekAvgOf('weakRate'),
          newRate: weekAvgOf('newRate'), rnRate: weekAvgOf('rnRate'), lead1: weekAvgOf('lead1'),
          ar1529amt: weekAvgOf('ar1529amt'), ar30amt: weekAvgOf('ar30amt')
        };
        const weekTone = (id, kind, key, val, html) => {
          const n = val || 0;
          const off = kind === 'office' || kind === 'scity';
          if (key === 'n') {
            if (!off) return html;
            if (n >= 20) return `<span class="sum-hit">${html}</span>`;
            if (n < 10) return `<span class="neg">${html}</span>`;
            return html;
          }
          if (key === 'moved') return n >= 8 ? `<span class="sum-hit">${html}</span>` : html;
          if (key === 'famN') {
            if (!off) return html;
            if (n >= 5) return `<span class="sum-hit">${html}</span>`;
            if (n === 0) return `<span class="neg">${html}</span>`;
            return html;
          }
          if (key === 'ar1529amt' || key === 'ar30amt') {
            if (!off) return html;
            if (n > (wAvgs[key] || 0)) return `<span class="neg">${html}</span>`;
            return html;
          }
          const tgt = tgts[key];
          if (tgt != null && n >= tgt) return `<span class="sum-hit">${html}</span>`;
          if (off && wAvgs[key] != null && n < wAvgs[key]) return `<span class="neg">${html}</span>`;
          return html;
        };
        const skW = state.sumWeekKpiSort || {};
        const thW = (key, lab) => {
          const on = skW.k === key;
          const mark = on ? (skW.dir === 'asc' ? ' ▲' : ' ▼') : '';
          return `<th data-week-kpi-sort="${key}" class="${on ? 'kpi-on' : ''}">${lab}${mark}</th>`;
        };
        const weekMark = allMode
          ? (state.sumWeekKpiMark || { id: '營業部', kind: 'co' })
          : (sel.length === 1
            ? { id: sel[0], kind: 'office' }
            : (state.sumWeekKpiMark && (state.sumWeekKpiMark.id === '__WEEKSEL__' || sel.includes(state.sumWeekKpiMark.id))
              ? state.sumWeekKpiMark
              : { id: '__WEEKSEL__', kind: 'co' }));
        const weekHead = `<tr>
          <th rowspan="2">單位</th><th rowspan="2">單位主管</th>
          <th class="kpi-g" colspan="6">新媒合達成率100%</th>
          <th class="kpi-g" colspan="2">包租率50%</th>
          <th class="kpi-g" colspan="2">政策戶率50%</th>
          <th class="kpi-g" colspan="2">新件率90%</th>
          <th class="kpi-g" colspan="3">續約率80%</th>
          <th class="kpi-g" colspan="3">婚育率</th>
          <th class="kpi-g" colspan="2">應收帳款</th>
        </tr><tr>
          ${thW('tgt', '目標')}${thW('n', '新媒合')}${thW('hit', '達成率')}${thW('people', '組織')}${thW('moved', '實動')}${thW('avg', '均件')}
          ${thW('leaseRate', '包租率')}<th>排名</th>
          ${thW('weakRate', '政策戶')}<th>排名</th>
          ${thW('newRate', '新件率')}<th>排名</th>
          ${thW('rnRate', '當月')}${thW('lead1', '領先1M')}<th>排名</th>
          ${thW('famN', '婚育數')}${thW('famRate', '婚育率')}<th>排名</th>
          ${thW('ar1529amt', '帳齡15-29天')}${thW('ar30amt', '帳齡30天↑')}
        </tr>`;
        const weekRankOf = key => {
          const arr = offices.map(id => ({ id, v: Number(weekKpiOf(id)[key]) })).filter(x => x.v === x.v);
          arr.sort((a, b) => b.v - a.v);
          const map = {};
          arr.forEach((x, i) => { map[x.id] = i + 1; });
          return map;
        };
        const wRanks = {
          leaseRate: weekRankOf('leaseRate'), weakRate: weekRankOf('weakRate'),
          newRate: weekRankOf('newRate'), lead1: weekRankOf('lead1'), famRate: weekRankOf('famRate')
        };
        const weekRk = (id, kind, key) => {
          if (kind !== 'office') return '';
          const r = (wRanks[key] || {})[id];
          if (!r) return '—';
          return r <= 3 ? `<b>${r}</b>` : String(r);
        };
        const fillRk = leaf => {
          const x = weekKpiOf(leaf.id);
          const ow = leaf.id === '__WEEKSEL__' ? '—'
            : (leaf.id === '全公司' || leaf.id === '營業部' ? '營運部長' : (displayOwner(leaf.id, leaf.name) || '—'));
          const marked = leaf.id === weekMark.id && leaf.kind === weekMark.kind;
          let cls = clsOfK(leaf.kind);
          if (marked) cls = 'tot';
          else if (leaf.kind === 'co') cls = 'tot-sub';
          const nameCls = (leaf.kind === 'office' || leaf.kind === 'region') ? ' kpi-name' : '';
          const t = (key, html) => weekTone(leaf.id, leaf.kind, key, x[key], html);
          const rk = key => weekRk(leaf.id, leaf.kind, key);
          return `<tr class="${cls}" data-week-kpi-row="${esc(leaf.id)}" data-week-kpi-kind="${esc(leaf.kind)}">
            <td class="sum-unit${nameCls}"><span>${esc(leaf.name)}</span></td><td>${esc(ow)}</td>
            <td>${fmt(x.tgt)}</td>
            <td>${t('n', fmt(x.n))}</td>
            <td>${t('hit', pct1(x.hit))}</td>
            <td>${fmt(x.people)}</td>
            <td>${t('moved', fmt(x.moved))}</td>
            <td>${(x.avg || 0).toFixed(1)}</td>
            <td>${t('leaseRate', pct1(x.leaseRate))}</td>
            <td>${rk('leaseRate')}</td>
            <td>${t('weakRate', pct1(x.weakRate))}</td>
            <td>${rk('weakRate')}</td>
            <td>${t('newRate', pct1(x.newRate))}</td>
            <td>${rk('newRate')}</td>
            <td>${t('rnRate', pct1(x.rnRate))}</td>
            <td>${t('lead1', pct1(x.lead1))}</td>
            <td>${rk('lead1')}</td>
            <td>${t('famN', fmt(x.famN))}</td>
            <td>${pct1(x.famRate)}</td>
            <td>${rk('famRate')}</td>
            <td>${t('ar1529amt', arPair(x.ar1529n, x.ar1529amt))}</td>
            <td>${t('ar30amt', arPair(x.ar30n, x.ar30amt))}</td>
          </tr>`;
        };
        const weekNodes = allMode
          ? [nodeOf('營業部', '營業部', 'co', 0)].concat(offices.map(o => nodeOf(o, o, 'office', 1)))
          : (sel.length > 1 ? [nodeOf('__WEEKSEL__', `合計（${sel.length}處）`, 'co', 0)] : [])
            .concat(offices.filter(o => sel.includes(o)).map(o => nodeOf(o, o, 'office', 1)));
        if (skW.k && weekNodes.length > 1) {
          const lowerK = skW.k === 'ar1529amt' || skW.k === 'ar30amt';
          const hasHead = weekNodes[0] && weekNodes[0].kind === 'co';
          const head = hasHead ? weekNodes[0] : null;
          const rest = (hasHead ? weekNodes.slice(1) : weekNodes.slice()).sort((a, b) => {
            const va = Number(weekKpiOf(a.id)[skW.k]);
            const vb = Number(weekKpiOf(b.id)[skW.k]);
            const na = va === va ? va : (lowerK ? Infinity : -Infinity);
            const nb = vb === vb ? vb : (lowerK ? Infinity : -Infinity);
            if (na !== nb) {
              const raw = lowerK ? na - nb : nb - na;
              return skW.dir === 'asc' ? -raw : raw;
            }
            return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
          });
          weekNodes.length = 0;
          if (head) weekNodes.push(head);
          weekNodes.push(...rest);
        }
        const weekThru = live.live >= 0 ? `W1–W${live.live + 1}` : '尚未開始';
        const wkGap = wkA - wkT;
        const yoyWk = live.live >= 0 ? (yoy[live.live] || 0) : 0;
        const yoyCum = live.live >= 0 ? yoy.slice(0, live.live + 1).reduce((s, n) => s + n, 0) : 0;
        const leftW = live.live >= 0 ? Math.max(0, weeks.length - live.live - 1) : weeks.length;
        const remain = Math.max(0, monthT - runA);
        const perW = leftW ? Math.ceil(remain / leftW) : remain;
        const wkRate = wkT ? (wkA / wkT * 100).toFixed(1) : '0.0';
        const weekJudge = `<div class="rev-panel sum-week-judge">
          <h4>智慧分析（${esc(focusLab)}）</h4>
          ${judgeP('本週', live.live < 0
            ? '本月結績週期尚未開始。'
            : `W${live.live + 1}實績${fmt(wkA)}件、目標${fmt(wkT)}件，當週達成率${wkRate}%${wkGap >= 0 ? '，超前' : '，落後'}${fmt(Math.abs(wkGap))}件。`)}
          ${judgeP('週累計', `累計實績${fmt(runA)}件、累計目標${fmt(run.t || 0)}件，週累計達成率${weekHit}%${weekHitDen && runA >= weekHitDen ? '，已達標。' : '，未達標。'}`)}
          ${judgeP('全期', `全月預估${fmt(monthT)}件，目前完成${fmt(runA)}件（${monthT ? Math.round(runA / monthT * 100) : 0}%），尚差${fmt(remain)}件${leftW ? `，剩餘${leftW}週平均每週須${fmt(perW)}件。` : '。'}`)}
          ${judgeP('同期', `本週同期${fmt(yoyWk)}件，${wkA >= yoyWk ? '優於' : '低於'}去年同期${fmt(Math.abs(wkA - yoyWk))}件；累計同期${fmt(yoyCum)}件，累計${runA >= yoyCum ? '優於' : '低於'}同期${fmt(Math.abs(runA - yoyCum))}件。`)}
          ${judgeP('動能', `組織${fmt(people)}人、實動${fmt(moved)}人（${people ? ((moved / people) * 100).toFixed(1) : '0.0'}%），均件${avg}件／人。`)}
        </div>`;
        const weekKpiTbl = `<div class="kpi-sec sum-week-kpi">
          <h4 class="kpi-sub">營業處指標排名｜累計至當週（${weekThru}）</h4>
          <p class="note">表頭可點選排序。目標、新媒合為累計至當週。新媒合≥20件藍字、低於10件紅字；實動≥8人藍字；包租／政策戶／新件／續約達標藍字、低於平均值紅字；婚育數≥5藍字、0件紅字；帳齡金額大於平均值紅字。</p>
          <div class="sum-tbl-wrap kpi-block"><table class="sum-tbl kpi-all"><thead>${weekHead}</thead>
            <tbody>${weekNodes.map(fillRk).join('')}</tbody></table></div>
        </div>`;
        const html = `<div class="kpi-sec sum-week-sec">
          <div class="unit-cmp-head">
            <div>
              <h3>每週目標與實績進度表</h3>
              <p class="note">結績週期 ${period} ｜ 新媒合 ｜ 目標＝預估，依結績天數比例分配 ｜ 點單位可複選</p>
            </div>
          </div>
          <div class="sum-week-tools">
            <div class="seg">${pills}</div>
          </div>
          <div class="sum-week-title">
            <h4>${esc(focusLab)}</h4>
            <span class="sum-week-tag">${esc(live.tag)}</span>
          </div>
          <div class="rev-kpis grow-kpis sum-week-kpis">
            <div class="card kpi">
              <div class="k">本週實績／目標</div>
              <div class="v">${pair(wkA, wkT)}<span class="unit"> 件</span></div>
            </div>
            <div class="card kpi">
              <div class="k">累計實績／週末目標</div>
              <div class="v">${pair(runA, run.t)}<span class="unit"> 件</span></div>
            </div>
            <div class="card kpi">
              <div class="k">週累計達成率${weekHitDen ? `<span class="fcst-hit ${runA >= weekHitDen ? 'ok' : 'no'}">${runA >= weekHitDen ? '已達標' : '未達標'}</span>` : ''}</div>
              <div class="v">${weekHit}%<span class="unit"> ｜ ${pair(runA, weekHitDen)} 件</span></div>
            </div>
            <div class="card kpi">
              <div class="k">組織人數</div>
              <div class="v">${fmt(people)}<span class="unit"> 人</span></div>
            </div>
            <div class="card kpi">
              <div class="k">實動人數</div>
              <div class="v">${fmt(moved)}<span class="unit"> 人</span></div>
            </div>
            <div class="card kpi">
              <div class="k">均件</div>
              <div class="v">${avg}<span class="unit"> 件／人</span></div>
            </div>
          </div>
          <div class="sum-week-board">
            <div class="rev-panel sum-week-chart-box">
              <div class="grow-chart-head">
                <h4>${viewM}月週別業績趨勢</h4>
                <div class="grow-legend">
                  <span><i class="lg-tgt"></i>目標</span>
                  <span><i class="lg-yoy"></i>同期</span>
                  <span><i class="lg-act"></i>實績</span>
                </div>
              </div>
              <div class="chart-h grow-chart"><canvas id="sumWeekChart"></canvas></div>
              <p class="note">深藍柱為實績（起租日歸月、送審日歸週）、綠線為去年同期、灰線為預估（依當月預估按結績天數比例）。</p>
            </div>
            <div class="sum-week-side">
              <div class="sum-tbl-wrap kpi-block">
                <table class="type-tbl ana-tbl">
                  <thead><tr>
                    <th>週別</th><th>日期</th><th>週目標</th><th>週實績</th><th>差異</th><th>當週達成率</th><th>累計目標</th><th>累計實績</th><th>累計差異</th>
                  </tr></thead>
                  <tbody>${body}</tbody>
                </table>
              </div>
              ${weekJudge}
            </div>
          </div>
        </div>${weekKpiTbl}`;
        return { html, labels: weeks.map((_, i) => 'W' + (i + 1)), actual, targets, yoy, live: live.live };
      })();
      box.innerHTML = `<div class="sum-layout kpi-only">
        <div>
          <p class="sum-days">${roc}/${pad(viewM)}/${pad(end.getDate())}　${isYear ? '1–' + viewM + '月累計' : '當月'}　結績總天數 ${fmt(days)} 天</p>
          ${ownerStrip}
          <div class="kpi-blocks">${blocks.join('')}</div>
        </div>
      </div>`;
      const weekMount = $('sumWeekMount');
      if (weekMount) weekMount.innerHTML = weekBlock.html;
      drawSumWeekChart(weekBlock.labels, weekBlock.actual, weekBlock.targets, weekBlock.yoy, weekBlock.live);
      installSnapButtons();
      return;
    }
    const packBand = (id, which) => {
      const set = unitOfficeSet(id);
      const st = which === 'last' ? lastStart : start;
      const en = which === 'last' ? lastEnd : end;
      const rows = unitPerf(set, st, en);
      const people = staffOf(id);
      const moved = people.filter(s => rows.some(r => r.sl === s.name)).length;
      return { n: rows.length, moved, people: people.length };
    };
    const bandIds = (scope === '業務支援管理部' || isSupportCityId(scope))
      ? supportCityLeaves()
      : shownOffices.filter(hasYtdPerf);
    const bandOffices = bandIds.map(o => {
      const nm = isSupportCityId(o) ? supportCityName(o) : o;
      if (tab === 'lease') {
        const now = packLease(o);
        const last = packLease(o, 'last');
        return {
          id: o, name: nm, sort: now.rate || 0,
          rate: now.rate, toLease: now.toLease, yr3: now.yr3,
          lastRate: last.rate, diffPp: ((now.rate || 0) - (last.rate || 0)) * 100
        };
      }
      if (tab === 'weak') {
        const now = packWeak(o);
        const last = packWeak(o, 'last');
        return {
          id: o, name: nm, sort: now.rate || 0,
          rate: now.rate, weakN: now.lease, gen: now.mgmt,
          lastRate: last.rate, diffPp: ((now.rate || 0) - (last.rate || 0)) * 100
        };
      }
      if (tab === 'new') {
        const now = packNew(o);
        const last = packNew(o, 'last');
        return {
          id: o, name: nm, sort: now.rate || 0,
          rate: now.rate, cut: now.cut,
          lastRate: last.rate, diffPp: ((now.rate || 0) - (last.rate || 0)) * 100
        };
      }
      if (tab === 'ref') {
        const now = packRef(o);
        const last = packRef(o, 'last');
        return {
          id: o, name: nm, sort: now.rate || 0,
          rate: now.rate, ref: now.ref, cold: now.cold,
          lastRate: last.rate, diffPp: ((now.rate || 0) - (last.rate || 0)) * 100
        };
      }
      if (tab === 'suite') {
        const now = packSuite(o);
        const last = packSuite(o, 'last');
        return {
          id: o, name: nm, sort: now.rate || 0,
          rate: now.rate, suite: now.suite, whole: now.whole,
          lastRate: last.rate, diffPp: ((now.rate || 0) - (last.rate || 0)) * 100
        };
      }
      if (tab === 'fam') {
        const now = packFam(o);
        const last = packFam(o, 'last');
        return {
          id: o, name: nm, sort: now.mix || 0,
          mix: now.mix, wed: now.wed, kid: now.kid,
          lastMix: last.mix, diffN: (now.mix || 0) - (last.mix || 0)
        };
      }
      if (tab === 'renew') {
        const now = packRn(o);
        return {
          id: o, name: nm, sort: now.lead1 || 0,
          rate: now.rate, lead1: now.lead1,
          toLease: now.toLease, yr3: now.yr3
        };
      }
      if (tab === 'match') {
        const now = packMatch(o);
        const last = packMatch(o, 'last');
        return {
          id: o, name: nm, sort: now.n,
          n: now.n, fcst: now.fcst, moved: now.moved,
          avg: now.people ? now.n / now.people : 0, last: last.n
        };
      }
      const now = packBand(o);
      const last = packBand(o, 'last');
      return { id: o, name: nm, sort: now.n, n: now.n, moved: now.moved, avg: now.people ? now.n / now.people : 0, last: last.n, diff: now.n - last.n };
    }).sort((a, b) => b.sort - a.sort || a.name.localeCompare(b.name, 'zh-Hant'));
    let front = [], mid = [], back = [];
    if (bandOffices.length <= 5) front = bandOffices;
    else if (bandOffices.length <= 10) {
      front = bandOffices.slice(0, 5);
      back = bandOffices.slice(5);
    } else {
      front = bandOffices.slice(0, 5);
      back = bandOffices.slice(-5);
      mid = bandOffices.slice(5, -5);
    }
    const bandTbl = (title, arr) => {
      const leaseHead = '<th>單位</th><th>排名</th><th>包租%</th><th>代轉包</th><th>代3年</th><th>上月包%</th><th>差異%</th>';
      const weakHead = '<th>單位</th><th>排名</th><th>政策%</th><th>政策戶</th><th>一般戶</th><th>上月%</th><th>差異%</th>';
      const newHead = '<th>單位</th><th>排名</th><th>新件%</th><th>扣轉銜新件%</th><th>上月%</th><th>差異%</th>';
      const refHead = '<th>單位</th><th>排名</th><th>轉介%</th><th>轉介</th><th>陌生</th><th>上月%</th><th>差異%</th>';
      const suiteHead = '<th>單位</th><th>排名</th><th>套房%</th><th>套房</th><th>整棟</th><th>上月%</th><th>差異%</th>';
      const famHead = '<th>單位</th><th>排名</th><th>婚育總數</th><th>新婚</th><th>育兒</th><th>上月婚育</th><th>差異</th>';
      const rnHead = '<th>單位</th><th>排名</th><th>續約%</th><th>領先1M%</th><th>代轉包</th><th>代3年</th>';
      const matchHead = '<th>單位</th><th>排名</th><th>預估</th><th>實績</th><th>實動</th><th>均件</th><th>上月</th>';
      const head = ({ match: matchHead, lease: leaseHead, weak: weakHead, new: newHead, ref: refHead, suite: suiteHead, fam: famHead, renew: rnHead })[tab] || matchHead;
      const rows = arr.map((x, i) => {
        if (tab === 'lease') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td><td>${rateTone(x.rate, LEASE_TARGET_RATE, coLease.rate)}</td>
            <td>${fmt(x.toLease)}</td><td>${fmt(x.yr3)}</td>
            <td>${rateTone(x.lastRate, LEASE_TARGET_RATE, coLeaseLast.rate)}</td><td>${signed(x.diffPp)}</td>
          </tr>`;
        }
        if (tab === 'weak') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td><td>${rateTone(x.rate, WEAK_TARGET_RATE, coWeak.rate)}</td>
            <td>${fmt(x.weakN)}</td><td>${fmt(x.gen)}</td>
            <td>${rateTone(x.lastRate, WEAK_TARGET_RATE, coWeakLast.rate)}</td><td>${signed(x.diffPp)}</td>
          </tr>`;
        }
        if (tab === 'new') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td><td>${rateTone(x.rate, NEW_TARGET_RATE, coNew.rate)}</td>
            <td>${rateTone(x.cut, NEW_TARGET_RATE, coNew.cut)}</td>
            <td>${rateTone(x.lastRate, NEW_TARGET_RATE, coNewLast.rate)}</td><td>${signed(x.diffPp)}</td>
          </tr>`;
        }
        if (tab === 'ref') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td><td>${pct1(x.rate)}</td>
            <td>${fmt(x.ref)}</td><td>${fmt(x.cold)}</td>
            <td>${pct1(x.lastRate)}</td><td>${signed(x.diffPp)}</td>
          </tr>`;
        }
        if (tab === 'suite') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td><td>${pct1(x.rate)}</td>
            <td>${fmt(x.suite)}</td><td>${fmt(x.whole)}</td>
            <td>${pct1(x.lastRate)}</td><td>${signed(x.diffPp)}</td>
          </tr>`;
        }
        if (tab === 'fam') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td><td>${fmt(x.mix)}</td>
            <td>${fmt(x.wed)}</td><td>${fmt(x.kid)}</td>
            <td>${fmt(x.lastMix)}</td><td>${signed(x.diffN)}</td>
          </tr>`;
        }
        if (tab === 'renew') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td><td>${rateTone(x.rate, rnTgt, coRn.rate)}</td>
            <td>${rateTone(x.lead1, RENEW_LEAD1_RATE, coRn.lead1)}</td>
            <td>${fmt(x.toLease)}</td><td>${fmt(x.yr3)}</td>
          </tr>`;
        }
        if (tab === 'match') {
          return `<tr>
            <td>${esc(x.name)}</td><td>${i + 1}</td>
            <td>${fmt(x.fcst)}</td><td>${matchNTone(x.n, x.fcst)}</td>
            <td>${fmt(x.moved)}</td>
            <td>${x.avg.toFixed(1)}</td><td>${fmt(x.last)}</td>
          </tr>`;
        }
        return `<tr>
          <td>${esc(x.name)}</td><td>${i + 1}</td><td>${fmt(x.n)}</td><td>${fmt(x.moved)}</td>
          <td>${x.avg.toFixed(1)}</td><td>${fmt(x.last)}</td><td>${signed(x.diff)}</td>
        </tr>`;
      }).join('') || '<tr><td colspan="7" class="muted">無</td></tr>';
      return `<div class="sum-band"><h4>${esc(title)}</h4>
        <table><thead><tr>${head}</tr></thead>
        <tbody>${rows}</tbody></table></div>`;
    };
    const bandFront = bandTbl('前段前5名', front);
    const bandMid = bandTbl('中段（扣除前後5名）', mid);
    const bandBack = bandTbl('後段後5名', back);
    const scopeRoot = scope === '全公司' ? '營業部' : scope;
    const judgeMatch = () => {
      const p = packBand(scopeRoot);
      const avg = p.people ? p.n / p.people : 0;
      const backLabs = back.map(x => `<span class="neg">${esc(x.name)}（${fmt(x.n)}）</span>`).join('、');
      return `${judgeP('均件', `營業處整體業績平均件數 ${avg.toFixed(1)} 件。`)}
        ${judgeP('標準', '單一營業處單月目標20件，實動8人。')}
        <p><span class="judge-k">後段：</span>${back.length ? backLabs : '本期無後段單位。'}</p>`;
    };
    const judgeRate = (label, tgt, ok) => {
      const now = metricOf(scopeRoot);
      const rows = shownOffices.filter(hasYtdPerf).map(o => ({ name: o, x: metricOf(o) })).filter(r => ok(r.x));
      const avg = rows.length ? rows.reduce((s, r) => s + (r.x.rate || 0), 0) / rows.length : 0;
      const names = rows.filter(r => (r.x.rate || 0) < avg)
        .sort((a, b) => (a.x.rate || 0) - (b.x.rate || 0))
        .map(r => `${r.name}（${pct1(r.x.rate)}）`);
      const hit = (now.rate || 0) >= tgt;
      return `${judgeP('目標', `${label}目標 ${pct1(tgt)}。`)}
        ${judgeP('達成', `${scope}整體${label} ${pct1(now.rate)}，${hit ? '已達標。' : '未達標。'}`)}
        ${judgeP('低於全單位平均值', names.length
          ? `全單位平均 ${pct1(avg)}，低於平均單位 ${names.join('、')}。`
          : `本期${scope}無低於全單位平均值的單位。`)}`;
    };
    const judgeRef = () => {
      const now = metricOf(scopeRoot);
      const lows = shownOffices.filter(hasYtdPerf).map(o => ({ name: o, x: metricOf(o) }))
        .filter(r => r.x.n).sort((a, b) => (a.x.rate || 0) - (b.x.rate || 0)).slice(0, 5)
        .map(r => `${r.name}（${pct1(r.x.rate)}）`);
      return `${judgeP('轉介', `${scope}轉介 ${fmt(now.ref)} 件、陌生 ${fmt(now.cold)} 件，轉介率 ${pct1(now.rate)}。`)}
        ${judgeP('偏低', lows.length ? `轉介率較低單位 ${lows.join('、')}。` : '本期無轉介案件。')}`;
    };
    const judgeSuite = () => {
      const now = metricOf(scopeRoot);
      return `${judgeP('套房', `${scope}套房 ${fmt(now.suite)} 件、整棟 ${fmt(now.whole)} 件，套房率 ${pct1(now.rate)}。`)}
        ${judgeP('結構', now.n ? `套房占比 ${pct1(now.rate)}，整棟占比 ${pct1(now.n ? now.whole / now.n : 0)}。` : '本期無案件。')}`;
    };
    const judgeFam = () => {
      const now = metricOf(scopeRoot);
      return `${judgeP('婚育', `${scope}新婚 ${fmt(now.wed)} 件、育兒 ${fmt(now.kid)} 件，婚育率 ${pct1(now.rate)}。`)}
        ${judgeP('結構', now.n ? `婚育占比 ${pct1(now.rate)}，非婚育占比 ${pct1(now.n ? (now.n - now.mix) / now.n : 0)}。` : '本期無案件。')}`;
    };
    const judgeAr = () => {
      const now = metricOf(scopeRoot);
      const heavy = shownOffices.filter(hasYtdPerf).map(o => ({ name: o, x: metricOf(o) }))
        .filter(r => r.x.b30 && r.x.b30.n).sort((a, b) => (b.x.b30.n || 0) - (a.x.b30.n || 0)).slice(0, 5)
        .map(r => `${r.name}（${fmt(r.x.b30.n)}筆）`);
      return `${judgeP('合計', `${scope}${arCtLab}應收 ${fmt(now.n)} 筆、金額 $${fmt(now.amt)}。`)}
        ${judgeP('逾期30天↑', heavy.length ? `30天以上較多單位 ${heavy.join('、')}，請說明催收進度。` : '本期無30天以上應收單位。')}`;
    };
    const judgeBody = tab === 'lease' ? judgeRate('包租率', LEASE_TARGET_RATE, x => x.n)
      : tab === 'weak' ? judgeRate('政策戶比率', WEAK_TARGET_RATE, x => x.n)
      : tab === 'new' ? judgeRate('新件率', NEW_TARGET_RATE, x => x.n)
      : tab === 'renew' ? judgeRate('續約率', rnTgt, x => x.due)
      : tab === 'ref' ? judgeRef()
      : tab === 'suite' ? judgeSuite()
      : tab === 'fam' ? judgeFam()
      : tab === 'ar' ? judgeAr()
      : judgeMatch();
    const judge = `<div class="rev-panel sum-judge"><h4>管理總表說明</h4>${judgeBody}</div>`;
    const clsOf = kind => kind === 'co' ? 'tot'
      : (kind === 'dept' || kind === 'support' || kind === 'tel' || kind === 'bu') ? 'tot-sub'
      : (kind === 'region' ? 'reg' : '');
    const rowHtml = leaf => {
      const now = metricOf(leaf.id);
      const last = tab === 'ar' ? now : metricOf(leaf.id, 'last');
      const ow = leaf.id === '全公司' || leaf.id === '營業部' ? '營運部長' : (displayOwner(leaf.id, leaf.name) || '—');
      const cls = clsOf(leaf.kind);
      const pad = 6 + (leaf.depth || 0) * 14;
      const tog = leaf.hasKids
        ? `<button type="button" class="unit-tog" data-sum-open="${esc(leaf.id)}">${leaf.isOpen ? '▾' : '▸'}</button>`
        : `<span class="unit-tog-sp"></span>`;
      const unitTd = `<td class="sum-unit${leaf.kind === 'scity' ? ' city' : ''}" data-sum-scope="${esc(leaf.id)}" style="padding-left:${pad}px">${tog}<span>${esc(leaf.name)}</span></td>`;
      if (tab === 'match') {
        const hit = now.tgt ? now.n / now.tgt : 0;
        const util = now.people ? now.moved / now.people : 0;
        const avg = now.people ? now.n / now.people : 0;
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(now.tgt)}</td><td>${fmt(now.fcst)}</td><td>${matchNTone(now.n, now.fcst)}</td>
          <td>${signed(now.n - now.fcst)}</td><td>${pct1(hit)}</td>
          <td>${leaf.kind === 'office' ? medal(leaf.id) : ''}</td>
          <td>${bar(hit, 1)}</td>
          <td>${fmt(now.people)}</td><td>${fmt(now.moved)}</td><td>${pct1(util)}</td>
          <td>${avg.toFixed(1)}</td><td>${fmt(last.n)}</td><td>${signed(now.n - last.n)}</td>
        </tr>`;
      }
      if (tab === 'lease') {
        const gap = (now.rate - LEASE_TARGET_RATE) * 100;
        const leasePct = rateTone(now.rate, LEASE_TARGET_RATE, coLease.rate);
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(now.lease)}</td><td>${fmt(now.mgmt)}</td><td>${fmt(now.n)}</td>
          <td>${leasePct}</td>
          <td>${leaf.kind === 'office' ? medal(leaf.id) : ''}</td>
          <td>${bar(now.rate, 1, leasePct)}</td>
          <td>${signed(gap)}</td><td>${fmt(now.yr3)}</td><td>${fmt(now.toLease)}</td><td>${fmt(now.re)}</td>
          <td>${rateTone(last.rate, LEASE_TARGET_RATE, coLeaseLast.rate)}</td>
          <td>${signed((now.rate - last.rate) * 100)}</td>
        </tr>`;
      }
      if (tab === 'weak') {
        const gap = (now.rate - WEAK_TARGET_RATE) * 100;
        const weakPct = rateTone(now.rate, WEAK_TARGET_RATE, coWeak.rate);
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(now.lease)}</td><td>${fmt(now.mgmt)}</td><td>${fmt(now.n)}</td>
          <td>${weakPct}</td>
          <td>${leaf.kind === 'office' ? medal(leaf.id) : ''}</td>
          <td>${bar(now.rate, 1, weakPct)}</td>
          <td>${signed(gap)}</td>
          <td>${rateTone(last.rate, WEAK_TARGET_RATE, coWeakLast.rate)}</td>
          <td>${signed((now.rate - last.rate) * 100)}</td>
        </tr>`;
      }
      if (tab === 'new') {
        const gap = (now.rate - NEW_TARGET_RATE) * 100;
        const newPct = rateTone(now.rate, NEW_TARGET_RATE, coNew.rate);
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${newPct}</td>
          <td>${leaf.kind === 'office' ? medal(leaf.id) : ''}</td>
          <td>${bar(now.rate, 1, newPct)}</td>
          <td>${signed(gap)}</td>
          <td>${rateTone(last.rate, NEW_TARGET_RATE, coNewLast.rate)}</td><td>${signed((now.rate - last.rate) * 100)}</td>
          <td>${rateTone(now.cut, NEW_TARGET_RATE, coNew.cut)}</td>
          <td>${rateTone(last.cut, NEW_TARGET_RATE, coNewLast.cut)}</td>
          <td>${signed((now.cut - last.cut) * 100)}</td>
        </tr>`;
      }
      if (tab === 'ref') {
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(now.ref)}</td><td>${fmt(now.cold)}</td><td>${fmt(now.n)}</td>
          <td>${pct1(now.rate)}</td><td>${bar(now.rate, 1)}</td>
          <td>${fmt(last.ref)}</td><td>${fmt(last.cold)}</td><td>${fmt(last.n)}</td>
          <td>${pct1(last.rate)}</td><td>${signed((now.rate - last.rate) * 100)}</td>
        </tr>`;
      }
      if (tab === 'suite') {
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(now.suite)}</td><td>${fmt(now.whole)}</td><td>${fmt(now.n)}</td>
          <td>${pct1(now.rate)}</td><td>${bar(now.rate, 1)}</td>
          <td>${fmt(last.suite)}</td><td>${fmt(last.whole)}</td><td>${fmt(last.n)}</td>
          <td>${pct1(last.rate)}</td><td>${signed((now.rate - last.rate) * 100)}</td>
        </tr>`;
      }
      if (tab === 'fam') {
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(now.wed)}</td><td>${fmt(now.kid)}</td><td>${fmt(now.mix)}</td><td>${fmt(now.n)}</td>
          <td>${pct1(now.rate)}</td><td>${bar(now.rate, 1)}</td>
          <td>${fmt(last.wed)}</td><td>${fmt(last.kid)}</td><td>${fmt(last.mix)}</td>
          <td>${pct1(last.rate)}</td><td>${signed((now.rate - last.rate) * 100)}</td>
        </tr>`;
      }
      if (tab === 'renew') {
        const gap = now.done - now.due;
        return `<tr class="${cls}">
          ${unitTd}<td>${esc(ow)}</td>
          <td>${fmt(now.due)}</td><td>${fmt(now.keep)}</td><td>${fmt(now.done)}</td><td>${fmt(now.valid)}</td>
          <td>${signed(gap)}</td><td>${rateTone(now.rate, rnTgt, coRn.rate)}</td>
          <td>${leaf.kind === 'office' ? medal(leaf.id) : ''}</td>
          <td>${bar(now.rate, 1, rateTone(now.rate, rnTgt, coRn.rate))}</td>
          <td>${fmt(now.miss)}</td><td>${fmt(now.early)}</td>
          <td>${fmt(now.toLease)}</td><td>${fmt(now.yr3)}</td>
          <td>${rateTone(now.lead1, RENEW_LEAD1_RATE, coRn.lead1)}</td>
          <td>${rateTone(now.lead2, RENEW_LEAD2_RATE, coRn.lead2)}</td>
        </tr>`;
      }
      const a = now;
      const cell = b => `${fmt(b.n)}／$${fmt(b.amt)}`;
      return `<tr class="${cls}">
        ${unitTd}<td>${esc(ow)}</td>
        <td>${cell(a.b17)}</td><td>${cell(a.b814)}</td><td>${cell(a.b1529)}</td><td>${cell(a.b30)}</td>
        <td>${fmt(a.n)}／$${fmt(a.amt)}</td>
      </tr>`;
    };
    const heads = {
      match: '<th>營業處</th><th>擔當者</th><th>目標</th><th>預估</th><th>實績</th><th>預估差</th><th>達成率</th><th>排名</th><th class="sum-prog">目標達成進度</th><th>組織</th><th>實動</th><th>稼動%</th><th>均件</th><th>上月比</th><th>差異</th>',
      lease: '<th>營業處</th><th>擔當者</th><th>包租</th><th>代管</th><th>合計</th><th>包租%</th><th>排名</th><th class="sum-prog">包租進度</th><th>目標差%</th><th>代3年</th><th>代轉包</th><th>再媒合</th><th>上月包租%</th><th>上月比</th>',
      weak: '<th>營業處</th><th>擔當者</th><th>政策</th><th>一般</th><th>合計</th><th>政策%</th><th>排名</th><th class="sum-prog">政策進度</th><th>目標差%</th><th>上月政策%</th><th>上月比</th>',
      new: '<th>營業處</th><th>擔當者</th><th>新件%</th><th>排名</th><th class="sum-prog">目標進度</th><th>目標差%</th><th>上月新件%</th><th>上月比</th><th>扣轉銜新件%</th><th>上月扣轉銜</th><th>扣轉銜差異</th>',
      ref: '<th>營業處</th><th>擔當者</th><th>轉介</th><th>陌生</th><th>總件數</th><th>轉介%</th><th class="sum-prog">轉介進度</th><th>上月轉介</th><th>上月陌生</th><th>上月總件</th><th>上月轉介%</th><th>差異%</th>',
      suite: '<th>營業處</th><th>擔當者</th><th>套房</th><th>整棟</th><th>總件數</th><th>套房%</th><th class="sum-prog">套房進度</th><th>上月套房</th><th>上月整棟</th><th>上月總件</th><th>上月套房%</th><th>差異%</th>',
      fam: '<th>營業處</th><th>擔當者</th><th>新婚</th><th>育兒</th><th>婚育總數</th><th>新媒合數</th><th>婚育%</th><th class="sum-prog">婚育進度</th><th>上月新婚</th><th>上月育兒</th><th>上月總件</th><th>上月婚育%</th><th>差異%</th>',
      renew: '<th>營業處</th><th>擔當者</th><th>應續約</th><th>未包件</th><th>已續約</th><th>未包續</th><th>差異</th><th>續約%</th><th>排名</th><th class="sum-prog">續約進度</th><th>到期未續</th><th>提前解約</th><th>代轉包</th><th>代3年</th><th>領先1M%</th><th>領先2M%</th>',
      ar: '<th>營業處</th><th>擔當者</th><th>7天↓ 筆數／金額</th><th>8-14天</th><th>15-29天</th><th>30天↑</th><th>合計</th>'
    };
    const table = `<div class="sum-tbl-wrap"><table class="sum-tbl"><thead><tr>${heads[tab]}</tr></thead>
      <tbody>${leaves.map(rowHtml).join('')}</tbody></table></div>`;
    box.innerHTML = `<div class="sum-layout">
      <div>${judge}${bandFront}${bandMid}${bandBack}</div>
      <div>
        <p class="sum-days">${roc}/${pad(viewM)}/${pad(end.getDate())}　${isYear ? '1–' + viewM + '月累計' : '當月'}　結績總天數 ${fmt(days)} 天</p>
        ${ownerStrip}
        ${table}
      </div>
    </div>`;
    installSnapButtons();
  }

  function twAt(iso) {
    if (!iso) return '無';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '無';
    return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
  }
  function fillDataStamp() {
    const sky = window.SKYFUN_PERF && window.SKYFUN_PERF.fetchedAt;
    const meta = window.CONTRACTS_META || {};
    const stamp = sky || meta.fetchedAt || meta.refreshedAt;
    if ($('updateAt')) $('updateAt').textContent = twAt(stamp);
    if ($('dataHint')) $('dataHint').textContent = '';
  }
  function renderAll() {
    clearDashCache();
    const c = compute();
    fillDataStamp();
    renderKpis(c); renderTrend(); renderMonthCmp(); renderRank(c); renderWeek(); renderMap(c); renderCmp(c); renderGrowAnalysis(); renderFcstAnalysis(); renderCityGrowAnalysis(); renderCrabImpact(); renderReviewAnalysis(); renderTypeAnalysis(); renderSourceAnalysis(); renderHouseAnalysis(); renderFamAnalysis(); renderSalesRanks();
    renderNatPerf(staffPeople.nat || []);
    renderLeaseDash('lease');
    renderLeaseDash('weak');
    renderLeaseDash('new');
    renderArDash();
    renderRnDash();
    renderOrgDash();
    renderSumDash();
    installSnapButtons();
  }

  function snapToast(msg) {
    let el = document.getElementById('snapToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'snapToast';
      el.className = 'snap-toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(snapToast._t);
    snapToast._t = setTimeout(() => { el.hidden = true; }, 2200);
  }
  function snapFileName(el) {
    const t = el.querySelector('h3, h4, .k');
    const raw = (t && t.textContent || '區塊').replace(/\s+/g, ' ').trim().slice(0, 40);
    return (raw || '區塊') + '.png';
  }
  // T-264：截圖要包含區塊內全部已呈現內容（捲動容器內的最右欄、最後一列）。
  // 做法：只在 html2canvas 的 clone 文件內展開，原頁面 DOM / inline style / 捲動位置都不動。
  /** 瀏覽器 canvas 上限（保守值）。iOS / Safari / 行動裝置面積約 16.7M px；桌機 Chrome、Firefox 單邊 32767。 */
  function snapCanvasLimits(ua, touchPoints) {
    const s = String(ua || '');
    const ios = /iP(hone|ad|od)/.test(s) || (/Macintosh/.test(s) && (touchPoints || 0) > 1);
    const safari = /Safari/.test(s) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Edg\/|OPR|Android/.test(s);
    const mobile = /Android|Mobile/.test(s);
    if (ios || safari) return { maxSide: 16384, maxArea: 16000000 };
    if (mobile) return { maxSide: 16384, maxArea: 16000000 };
    return { maxSide: 32000, maxArea: 64000000 };
  }
  /** 小圖維持 scale 2；只有超過上限才降低，確保仍是一張完整圖片。 */
  function snapPickScale(w, h, lim, base) {
    const want = base || 2;
    const W = Math.max(1, Math.ceil(Number(w) || 0));
    const H = Math.max(1, Math.ceil(Number(h) || 0));
    const L = lim || { maxSide: 16384, maxArea: 16000000 };
    let s = Math.min(want, L.maxSide / W, L.maxSide / H, Math.sqrt(L.maxArea / (W * H)));
    if (s >= want) return want;
    s = Math.floor(s * 100) / 100;
    while (s > 0.01 && (Math.floor(W * s) > L.maxSide || Math.floor(H * s) > L.maxSide || Math.floor(W * s) * Math.floor(H * s) > L.maxArea)) s = Math.round((s - 0.01) * 100) / 100;
    return Math.max(0.01, s);
  }
  function snapIsScroller(n, cs) {
    if (!n || !cs || /^(TEXTAREA|SELECT|INPUT)$/i.test(n.tagName || '')) return false;
    const re = /^(auto|scroll|overlay)$/;
    return re.test(cs.overflowX || '') || re.test(cs.overflowY || '');
  }
  /**
   * 捲動容器截圖時要展開的軸：auto/scroll 的軸一定展開；另一軸若是 hidden/clip 且裁到實際資料也展開
   * （例如 overflow-x:auto + overflow-y:hidden 但內容比容器高）。
   */
  function snapScrollAxes(n, cs) {
    const re = /^(auto|scroll|overlay)$/;
    let x = re.test(cs.overflowX || '');
    let y = re.test(cs.overflowY || '');
    if (!x && n.scrollWidth > n.clientWidth + 1 && snapClipsContent(n, cs, 'x')) x = true;
    if (!y && n.scrollHeight > n.clientHeight + 1 && snapClipsContent(n, cs, 'y')) y = true;
    return { x, y };
  }
  /** overflow hidden / clip 的容器是否裁到表格或實際資料（文字、按鈕、圖）。省略號、進度條等裝飾不算。axis 'x'/'y' 只看單一軸。 */
  function snapClipsContent(n, cs, axis) {
    if (!n || !cs || /^(TEXTAREA|SELECT|INPUT|IMG|CANVAS|SVG|VIDEO|IFRAME)$/i.test(n.tagName || '')) return false;
    const clip = /^(hidden|clip)$/;
    if (!clip.test(cs.overflowX || '') && !clip.test(cs.overflowY || '')) return false;
    if (!/^(block|flex|grid|flow-root|list-item)$/.test(cs.display || 'block')) return false;
    if (/ellipsis/.test(cs.textOverflow || '')) return false;
    const overW = axis !== 'y' && n.scrollWidth > n.clientWidth + 1;
    const overH = axis !== 'x' && n.scrollHeight > n.clientHeight + 1;
    if (!overW && !overH) return false;
    const r = n.getBoundingClientRect();
    const out = d => {
      const q = d.getBoundingClientRect();
      return (overW && q.right > r.right + 1) || (overH && q.bottom > r.bottom + 1);
    };
    if ([...n.querySelectorAll('table')].some(out)) return true;
    if ([...n.querySelectorAll('button, img, canvas, svg, input, .snap-select')].some(out)) return true;
    const leaves = n.querySelectorAll('*');
    for (let i = 0; i < leaves.length && i < 5000; i++) {
      const d = leaves[i];
      if (!(d.children && d.children.length) && (d.textContent || '').trim() && out(d)) return true;
    }
    return false;
  }
  /**
   * 橫向排行榜（捲動容器內單一 grid，子項為多個相同的欄，如 .off-rank-3 的 .rank-list）：
   * 截圖時改成多列換行，避免整張卡片被拉到數千 px。回傳換行計畫或 null。
   */
  function snapWrapPlan(n, win) {
    const px = v => parseFloat(v) || 0;
    if (!n || !n.children || n.children.length !== 1) return null;
    if (!(n.scrollWidth > n.clientWidth + 1)) return null;
    const g = n.children[0];
    const gcs = win.getComputedStyle(g);
    if (!gcs || !/grid/.test(gcs.display || '')) return null;
    const cols = [...g.children];
    if (cols.length < 2 || g.querySelector('table')) return null;
    if (cols.some(c => c.tagName !== cols[0].tagName || (c.className || '') !== (cols[0].className || ''))) return null;
    const ncs = win.getComputedStyle(n);
    const avail = n.clientWidth - px(ncs.paddingLeft) - px(ncs.paddingRight);
    const gap = px(gcs.columnGap);
    const rowGap = Math.max(px(gcs.rowGap), 8);
    let colW = 0;
    let colH = 0;
    cols.forEach(c => {
      const q = c.getBoundingClientRect();
      colW = Math.max(colW, q.width);
      colH = Math.max(colH, q.height);
    });
    if (!(colW > 0) || !(avail > 0)) return null;
    const k = Math.max(1, Math.min(cols.length, Math.floor((avail + gap) / (colW + gap))));
    if (k >= cols.length) return null;
    const rows = Math.ceil(cols.length / k);
    const newH = rows * colH + (rows - 1) * rowGap;
    const gh = g.getBoundingClientRect().height;
    return { grid: g, k, rowGap, extraH: Math.max(0, Math.ceil(newH - gh)) };
  }
  /** 應收帳款明細表：width:max-content 被長備註列（tr.ar-case-note）撐寬的表格 */
  function snapNoteTables(root) {
    return [...root.querySelectorAll('table.ar-case-tbl')].filter(t => t.querySelector('tr.ar-case-note'));
  }
  function snapIsNoteRow(tr) {
    return (' ' + (tr.className || '') + ' ').includes(' ar-case-note ');
  }
  /** 節點內容（文字／行內元素）實際寬度，唯讀量測 */
  function snapContentWidth(node, win) {
    const doc = node.ownerDocument || (win && win.document);
    if (!doc || !doc.createRange) return 0;
    const rg = doc.createRange();
    rg.selectNodeContents(node);
    return rg.getBoundingClientRect().width || 0;
  }
  /** 表格父容器可用內寬（「原容器寬度」） */
  function snapNoteAvail(t, win) {
    const px = v => parseFloat(v) || 0;
    const box = t.parentElement;
    if (!box) return 0;
    const bcs = win.getComputedStyle(box) || {};
    return Math.floor(box.clientWidth - px(bcs.paddingLeft) - px(bcs.paddingRight));
  }
  /**
   * 原頁面唯讀估計：備註換行後的表格寬度（主要資料欄所需寬度與原容器寬度取大）
   * 及備註換行增加的高度。不需處理時回傳 null。
   */
  function snapNoteTablePlan(t, win) {
    const px = v => parseFloat(v) || 0;
    const avail = snapNoteAvail(t, win);
    const before = t.getBoundingClientRect().width;
    if (!(before > avail + 1)) return null;
    const cols = [];
    t.querySelectorAll('tr').forEach(tr => {
      if (snapIsNoteRow(tr)) return;
      let ci = 0;
      [...tr.children].forEach(td => {
        const span = Math.max(1, td.colSpan || 1);
        if (span === 1) {
          const cs = win.getComputedStyle(td) || {};
          const w = snapContentWidth(td, win) + px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth);
          cols[ci] = Math.max(cols[ci] || 0, w);
        }
        ci += span;
      });
    });
    const tcs = win.getComputedStyle(t) || {};
    const mainW = Math.ceil(cols.reduce((a, b) => a + (b || 0), 0) + px(tcs.borderLeftWidth) + px(tcs.borderRightWidth));
    const w = Math.max(mainW, avail);
    if (!(w < before - 1)) return null;
    // 備註換行後的額外高度：每段文字目前的單行寬度 ÷ 新的備註欄寬
    let extraH = 0;
    t.querySelectorAll('tr').forEach(tr => {
      if (!snapIsNoteRow(tr)) return;
      const cells = [...tr.children];
      const cell = cells[cells.length - 1];
      if (!cell) return;
      const cs = win.getComputedStyle(cell) || {};
      const lead = cells.slice(0, -1).reduce((a, c, i) => a + (cols[i] || 0), 0);
      const cellW = Math.max(40, w - lead - px(cs.paddingLeft) - px(cs.paddingRight));
      const lh = px(cs.lineHeight) || (px(cs.fontSize) || 12) * 1.55;
      const parts = cell.children && cell.children.length ? [...cell.children] : [cell];
      parts.forEach(d => {
        const lines = Math.ceil(snapContentWidth(d, win) / cellW);
        if (lines > 1) extraH += (lines - 1) * lh;
      });
    });
    return { table: t, w, shrink: before - w, extraH: Math.ceil(extraH) };
  }
  /** 估計展開後尺寸（原頁面唯讀量測，用來先決定 scale） */
  function snapEstimateSize(el, win) {
    const r = el.getBoundingClientRect();
    // 備註會換行的明細表：寬度以主要資料欄為準，不用長備註撐出的 max-content 寬度
    const notes = snapNoteTables(el).map(t => snapNoteTablePlan(t, win)).filter(Boolean);
    const sw = n => {
      let cut = 0;
      notes.forEach(p => { if (n === p.table || (n.contains && n.contains(p.table))) cut = Math.max(cut, p.shrink); });
      return Math.max(n.clientWidth || 0, (n.scrollWidth || 0) - cut);
    };
    // 沒有捲動容器、直接溢出卡片的內容（overflow visible 或根元素本身固定高度）
    let extraW = Math.max(0, sw(el) - (el.clientWidth || 0));
    let extraH = Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
    notes.forEach(p => { extraH += p.extraH; });
    [el, ...el.querySelectorAll('*')].forEach(n => {
      const cs = win.getComputedStyle(n);
      if (!cs) return;
      let ax = { x: true, y: true };
      if (snapIsScroller(n, cs)) {
        // 橫向排行榜截圖時會換行：只增加高度，不增加寬度
        const plan = snapWrapPlan(n, win);
        if (plan) { extraH += plan.extraH; return; }
        ax = snapScrollAxes(n, cs);
      } else if (n === el || !snapClipsContent(n, cs)) return;
      if (ax.x) extraW = Math.max(extraW, sw(n) - (n.clientWidth || 0));
      if (ax.y) extraH += Math.max(0, (n.scrollHeight || 0) - (n.clientHeight || 0));
    });
    return { w: Math.ceil(r.width + extraW), h: Math.ceil(r.height + extraH) };
  }
  /**
   * clone 內：明細表的長備註換行，表格寬度改為主要資料欄所需寬度（不小於原容器寬度）。
   * 全部列、欄與備註文字都保留，只改寬度與換行。回傳處理的表格數。
   */
  function snapFitNoteTables(root, win) {
    const imp = (n, k, v) => n.style.setProperty(k, v, 'important');
    let fitted = 0;
    snapNoteTables(root).forEach(t => {
      const avail = snapNoteAvail(t, win);
      const before = t.getBoundingClientRect().width;
      if (!(before > avail + 1)) return;
      // 暫時隱藏備註列，量主要資料欄的 max-content 寬度
      const notes = [...t.querySelectorAll('tr')].filter(snapIsNoteRow);
      notes.forEach(tr => imp(tr, 'display', 'none'));
      const mainW = Math.ceil(t.getBoundingClientRect().width);
      notes.forEach(tr => tr.style.removeProperty('display'));
      const w = Math.max(mainW, avail);
      if (!(w < before - 1)) return;
      notes.forEach(tr => [...tr.children].forEach(td => {
        imp(td, 'white-space', 'normal');
        imp(td, 'overflow-wrap', 'anywhere');
        imp(td, 'word-break', 'break-word');
      }));
      imp(t, 'box-sizing', 'border-box');
      imp(t, 'width', w + 'px');
      imp(t, 'min-width', w + 'px');
      imp(t, 'max-width', w + 'px');
      fitted++;
    });
    return fitted;
  }
  /**
   * 在 clone 內：取消 sticky、橫向排行榜換行、由內而外展開捲動容器與裁到資料的 hidden/clip 容器、
   * 溢出的工具列換行，最後只把根元素加寬／加高到實際內容需要的尺寸。
   */
  function snapExpandClone(root, win) {
    const px = v => parseFloat(v) || 0;
    const imp = (n, k, v) => n.style.setProperty(k, v, 'important');
    const clipRe = /^(hidden|clip)$/;
    const all = [root, ...root.querySelectorAll('*')];
    const scrollers = new Set();
    const clippers = new Set();
    let sticky = 0;
    all.forEach(n => {
      if (!n.style) return;
      const cs = win.getComputedStyle(n);
      if (!cs) return;
      if (/sticky/.test(cs.position || '')) {
        // sticky 在展開後會黏到 clone 視窗上，造成表頭/欄位重複或遮住內容
        imp(n, 'position', 'relative');
        imp(n, 'top', 'auto'); imp(n, 'right', 'auto'); imp(n, 'bottom', 'auto'); imp(n, 'left', 'auto');
        sticky++;
      }
      if (snapIsScroller(n, cs)) scrollers.add(n);
      else if (n !== root && (clipRe.test(cs.overflowX || '') || clipRe.test(cs.overflowY || ''))) clippers.add(n);
    });
    // 0) 應收帳款明細表：長備註換行，表格不再被備註撐寬（須在展開捲動容器之前）
    const noteTables = snapFitNoteTables(root, win);
    // 1) 橫向排行榜：改成多列換行（保留全部項目，列優先排列維持原本順序）
    const wrapped = [];
    scrollers.forEach(n => {
      const plan = snapWrapPlan(n, win);
      if (!plan) return;
      const g = plan.grid;
      imp(g, 'grid-template-columns', `repeat(${plan.k}, minmax(0, 1fr))`);
      imp(g, 'grid-auto-flow', 'row');
      imp(g, 'row-gap', plan.rowGap + 'px');
      imp(g, 'width', 'auto');
      imp(g, 'min-width', '0');
      imp(g, 'max-width', '100%');
      n.scrollTop = 0;
      n.scrollLeft = 0;
      imp(n, 'overflow', 'visible');
      imp(n, 'max-height', 'none');
      imp(n, 'height', 'auto');
      wrapped.push(n);
    });
    wrapped.forEach(n => scrollers.delete(n));
    // 2) 由內而外展開：捲動容器 + 裁到表格/資料的 hidden/clip 容器
    const expanded = [];
    for (let i = all.length - 1; i >= 0; i--) {
      const n = all[i];
      const isScroll = scrollers.has(n);
      if (!isScroll && !clippers.has(n)) continue;
      const cs = win.getComputedStyle(n);
      let canX = true;
      let canY = true;
      if (isScroll) {
        // 單軸 auto/scroll、另一軸 hidden：hidden 軸若裁到資料也一起展開
        const ax = snapScrollAxes(n, cs);
        canX = ax.x;
        canY = ax.y;
      } else if (!snapClipsContent(n, cs)) continue;
      const overW = canX && n.scrollWidth > n.clientWidth + 1;
      const overH = canY && n.scrollHeight > n.clientHeight + 1;
      if (!overW && !overH) continue;
      const fullW = Math.ceil(n.scrollWidth + px(cs.borderLeftWidth) + px(cs.borderRightWidth));
      n.scrollTop = 0;
      n.scrollLeft = 0;
      const parentCs = n.parentElement ? win.getComputedStyle(n.parentElement) : null;
      const flexCol = parentCs && /flex/.test(parentCs.display || '') && /column/.test(parentCs.flexDirection || '');
      const flexRow = parentCs && /flex/.test(parentCs.display || '') && !/column/.test(parentCs.flexDirection || '');
      if (canX && canY) imp(n, 'overflow', 'visible');
      if (overH) {
        imp(n, 'max-height', 'none');
        imp(n, 'height', 'auto');
        if (flexCol) imp(n, 'flex-shrink', '0');
      }
      if (overW) {
        const w = (canX && canY) ? fullW : fullW + 1;
        imp(n, 'box-sizing', 'border-box');
        imp(n, 'max-width', 'none');
        imp(n, 'width', w + 'px');
        imp(n, 'min-width', w + 'px');
        if (flexRow) imp(n, 'flex-shrink', '0');
      }
      expanded.push(n);
    }
    // 3) 工具列（含按鈕等控制項的 flex 列）溢出：改為可換行，讓控制項完整出現
    let bars = 0;
    const CTRL = 'button, select, input, label, a, .snap-select';
    all.forEach(n => {
      if (!n.style || !n.children || !n.children.length) return;
      const cs = win.getComputedStyle(n);
      if (!cs || !/flex/.test(cs.display || '') || /column/.test(cs.flexDirection || '')) return;
      if (!(n.scrollWidth > n.clientWidth + 1)) return;
      const nr = n.getBoundingClientRect();
      if (nr.height > 160 || n.querySelector('table') || !n.querySelector(CTRL)) return;
      const edge = nr.right - px(cs.borderRightWidth) - px(cs.paddingRight);
      if (!/^wrap/.test(cs.flexWrap || '')) imp(n, 'flex-wrap', 'wrap');
      [...n.children].forEach(c => {
        if (!c.style || c.getBoundingClientRect().right <= edge + 1) return;
        imp(c, 'flex-shrink', '1');
        imp(c, 'min-width', '0');
        imp(c, 'max-width', '100%');
        const ccs = win.getComputedStyle(c);
        if (ccs && /flex/.test(ccs.display || '') && !/^wrap/.test(ccs.flexWrap || '')) imp(c, 'flex-wrap', 'wrap');
      });
      bars++;
    });
    // 中間層若把展開／換行後的內容裁掉，放開該層
    const grown = expanded.concat(wrapped);
    const unclipAncestors = () => grown.forEach(n => {
      const r = n.getBoundingClientRect();
      for (let a = n.parentElement; a && a !== root; a = a.parentElement) {
        const acs = win.getComputedStyle(a);
        if (acs.overflowX === 'visible' && acs.overflowY === 'visible') continue;
        const ar = a.getBoundingClientRect();
        const cutX = r.right > ar.right + 1;
        const cutY = r.bottom > ar.bottom + 1;
        if (!cutX && !cutY) continue;
        imp(a, 'overflow', 'visible');
        if (cutY) { imp(a, 'max-height', 'none'); imp(a, 'height', 'auto'); }
      }
    });
    // 量測根元素內實際內容的右緣／下緣（只往下看有溢出且未裁切的節點，避免掃整張表）
    const measure = () => {
      const rr = root.getBoundingClientRect();
      const rcs = win.getComputedStyle(root);
      const innerR = rr.right - px(rcs.borderRightWidth) - px(rcs.paddingRight);
      const innerB = rr.bottom - px(rcs.borderBottomWidth) - px(rcs.paddingBottom);
      let needR = 0;
      let needB = 0;
      const visit = n => {
        [...(n.children || [])].forEach(c => {
          const cs = win.getComputedStyle(c);
          if (!cs || cs.display === 'none' || /fixed/.test(cs.position || '')) return;
          const q = c.getBoundingClientRect();
          if (q.width <= 0 && q.height <= 0) { visit(c); return; }
          needR = Math.max(needR, q.right - innerR);
          needB = Math.max(needB, q.bottom - innerB);
          const vis = (cs.overflowX || 'visible') === 'visible' && (cs.overflowY || 'visible') === 'visible';
          if (vis && (c.scrollWidth > c.clientWidth + 1 || c.scrollHeight > c.clientHeight + 1)) visit(c);
        });
      };
      visit(root);
      return { rr, needR, needB };
    };
    let widened = false;
    let grewH = false;
    let prevR = Infinity;
    for (let round = 0; round < 6; round++) {
      unclipAncestors();
      const m = measure();
      let changed = false;
      if (m.needB > 1 && !grewH) {
        // 根元素固定高度（如 .rank-card 絕對定位 inset:0）也要完整顯示；只做一次，不重複空轉
        const rcs = win.getComputedStyle(root);
        imp(root, 'max-height', 'none');
        imp(root, 'height', 'auto');
        imp(root, 'align-self', 'flex-start');
        if (/absolute|fixed/.test(rcs.position || '')) imp(root, 'bottom', 'auto');
        if (rcs.overflowX !== 'visible' || rcs.overflowY !== 'visible') imp(root, 'overflow', 'visible');
        grewH = true;
        changed = true;
      }
      if (m.needR > 0.5) {
        // 加寬後缺口沒有縮小＝內容會跟著根元素一起變寬，停止以免無限擴大
        if (m.needR >= prevR - 0.5) break;
        prevR = m.needR;
        const w = Math.ceil(m.rr.width + m.needR);
        imp(root, 'box-sizing', 'border-box');
        imp(root, 'max-width', 'none');
        imp(root, 'width', w + 'px');
        imp(root, 'min-width', w + 'px');
        widened = true;
        changed = true;
      }
      if (!changed) break;
    }
    const fr = root.getBoundingClientRect();
    return { expanded: expanded.length, wrapped: wrapped.length, noteTables, bars, sticky, widened, grewH, w: Math.ceil(fr.width), h: Math.ceil(fr.height) };
  }
  const SNAP_BTN_SEL = '.snap-btn, [data-ar-snap], [data-ar-watch-snap], [data-ar-ag-snap], [data-ar-debt-snap], [data-rnprog-snap], [data-rnconv-snap], [data-rnwatch-snap], [data-week-kpi-snap]';
  let snapBusy = false;
  async function snapBlock(el, btn) {
    if (!el) return;
    if (!window.html2canvas) {
      snapToast('擷取元件尚未載入，請重新整理頁面');
      return;
    }
    if (snapBusy) {
      snapToast('正在擷取其他區塊，請稍候');
      return;
    }
    snapBusy = true;
    const prev = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '擷取中…'; }
    const winX = window.pageXOffset;
    const winY = window.pageYOffset;
    const restoreWinScroll = () => {
      if (window.pageXOffset !== winX || window.pageYOffset !== winY) window.scrollTo(winX, winY);
    };
    // select 轉文字：只讀原頁面，不寫入任何屬性
    const selLabels = [...el.querySelectorAll('select')].map(sel => {
      const opt = sel.options[sel.selectedIndex];
      return (opt && (opt.textContent || opt.text)) || sel.getAttribute('data-snap-label') || sel.value || '';
    });
    const lim = snapCanvasLimits(navigator.userAgent, navigator.maxTouchPoints);
    let measured = null;
    try {
      const est = snapEstimateSize(el, window);
      const render = async scale => {
        const opts = {
          scale,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
          imageTimeout: 4000,
          onclone: (doc, cloned) => {
            const root = cloned || (el.id ? doc.getElementById(el.id) : null);
            doc.querySelectorAll(SNAP_BTN_SEL).forEach(b => { b.style.display = 'none'; });
            if (!root) return;
            const sels = [...root.querySelectorAll('select')];
            sels.forEach((sel, i) => {
              let text = sels.length === selLabels.length ? selLabels[i] : '';
              if (!text) {
                const opt = sel.options && sel.options[sel.selectedIndex];
                text = (opt && (opt.textContent || opt.text)) || sel.getAttribute('data-snap-label') || sel.value || '';
              }
              const lab = doc.createElement('span');
              lab.className = 'snap-select';
              lab.textContent = text;
              if (sel.parentNode) sel.parentNode.replaceChild(lab, sel);
            });
            measured = snapExpandClone(root, doc.defaultView || window);
            // html2canvas 1.4.1 在 onclone 之後才讀 scale；展開後若超過上限就再降
            const exact = snapPickScale(measured.w, measured.h, lim, 2);
            if (exact < opts.scale) opts.scale = exact;
          }
        };
        const canvas = await window.html2canvas(el, opts);
        restoreWinScroll();
        if (!canvas || !canvas.width || !canvas.height) throw new Error('empty');
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('empty');
        return { blob, scale: opts.scale };
      };
      const first = snapPickScale(est.w, est.h, lim, 2);
      let out;
      try {
        out = await render(first);
      } catch (err) {
        restoreWinScroll();
        // 失敗多半是 canvas 過大：以更保守的上限重試一次，仍輸出完整一張圖
        const size = measured || est;
        const retry = Math.min(first / 2, snapPickScale(size.w, size.h, { maxSide: lim.maxSide / 2, maxArea: lim.maxArea / 4 }, 2));
        if (!(retry > 0 && retry < first)) throw err;
        out = await render(retry);
      }
      const blob = out.blob;
      let copied = false;
      if (navigator.clipboard && window.ClipboardItem) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          copied = true;
        } catch (err) { copied = false; }
      }
      if (copied) snapToast('已複製圖片，可貼到 PowerPoint');
      else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = snapFileName(el);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        snapToast('已下載 PNG，可插入 PowerPoint');
      }
    } catch (err) {
      snapToast('擷取失敗，請再試一次');
    } finally {
      restoreWinScroll();
      snapBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = prev || '擷取'; }
    }
  }
  function snapSkip(el) {
    if (!el) return true;
    if (el.matches('section.kpi-row, .grow-kpis, .rev-kpis, .sum-judge, .sum-band, .sum-tbl-wrap, .trend-card')) return true;
    if (el.closest('.ar-watch-card, .ar-st-card, .ar-debt-card') && !el.matches('.ar-watch-card, .ar-st-card, .ar-debt-card')) return true;
    if (el.closest('#sumBody, .sum-layout, #sumWeekMount')) return true;
    if (el.querySelector(':scope > .trend-head') || el.querySelector(':scope > .grow-chart-head')) return true;
    if (el.id && /(Judge|FocusNote)$/.test(el.id)) return true;
    const h = el.querySelector(':scope > h4');
    const t = (h && h.textContent || '').trim();
    return /^管理(重點|結論|總表說明)/.test(t);
  }
  function installSnapButtons() {
    const sel = 'article.card, section.kpi-row, .rev-panel, .org-idle-box, .sum-judge, .sum-band, .sum-tbl-wrap, .grow-kpis, .rev-kpis';
    document.querySelectorAll('.snap-btn').forEach(b => {
      if (b.closest('#sumWeekMount')) {
        b.remove();
        return;
      }
      const host = b.closest(sel);
      if (!host || snapSkip(host) || (b.parentElement && b.parentElement.matches('.trend-head, .grow-chart-head'))) {
        b.remove();
        return;
      }
      if (b.textContent !== '擷取中…') b.textContent = '擷取';
    });
    document.querySelectorAll(sel).forEach(el => {
      if (snapSkip(el)) return;
      if (el.querySelector(':scope > .snap-btn') || el.querySelector('.unit-cmp-tools > .snap-btn') || el.querySelector('.org-idle-head > .snap-btn')) return;
      el.classList.add('snap-box');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'snap-btn';
      b.textContent = '擷取';
      b.title = '複製此區塊圖片，可貼到 PowerPoint';
      b.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        snapBlock(el, b);
      });
      const tools = el.querySelector(':scope > .unit-cmp-head .unit-cmp-tools')
        || el.querySelector(':scope > .org-idle-head')
        || el.querySelector(':scope .org-idle-head');
      if (tools) {
        b.classList.add('snap-btn-inline');
        tools.appendChild(b);
      } else {
        el.appendChild(b);
      }
    });
  }

  function perfNameList() {
    const seen = new Map();
    STAFF_HR.forEach(s => {
      if (!s.name) return;
      const office = s.officeName || s.office || '';
      const key = s.name + '\t' + office;
      if (!seen.has(key)) seen.set(key, { name: s.name, office, title: s.titleName || '' });
    });
    ROWS.forEach(r => {
      const name = r.sl;
      if (!name) return;
      const office = crabNormSo(r.so);
      const key = name + '\t' + office;
      if (!seen.has(key)) seen.set(key, { name, office, title: '' });
    });
    return [...seen.values()];
  }
  function renderPerfHits() {
    const box = $('perfNameHits');
    const inp = $('perfNameQ');
    if (!box || !inp) return;
    const q = String(inp.value || '').trim();
    state.perfQ = q;
    if (!q) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const hits = perfNameList().filter(p => p.name.includes(q)).slice(0, 20);
    if (!hits.length) {
      box.classList.remove('hidden');
      box.innerHTML = `<button type="button" disabled>找不到「${esc(q)}」</button>`;
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = hits.map(p => `<button type="button" data-nat-person="${esc(p.name)}" data-nat-office="${esc(p.office)}">${esc(p.name)}<span class="off">${esc(p.office)}${p.title ? '　' + esc(p.title) : ''}</span></button>`).join('');
  }
  function pickPerfPerson(name, office) {
    state.natPerson = name;
    state.natOffice = office;
    const inp = $('perfNameQ');
    if (inp) inp.value = name;
    const hits = $('perfNameHits');
    if (hits) { hits.classList.add('hidden'); hits.innerHTML = ''; }
    renderNatPerf(staffPeople.nat || []);
  }

  renderNav();
  renderFilters();
  if ($('sumTabSeg')) $('sumTabSeg').onclick = e => {
    const t = e.target.dataset.t; if (!t) return;
    state.sumTab = t;
    renderSumDash();
  };
  if ($('sumGrainSeg')) $('sumGrainSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.sumGrain = g;
    renderSumDash();
  };
  if ($('sumHideZero')) $('sumHideZero').onclick = () => {
    state.sumHideZero = !state.sumHideZero;
    renderSumDash();
  };
  if ($('sumFoldBtn')) $('sumFoldBtn').onclick = () => {
    const ids = state.sumFoldIds || [];
    const closed = new Set(state.sumClosed || []);
    const allFolded = ids.length > 0 && ids.every(id => closed.has(id));
    state.sumClosed = allFolded ? [] : ids;
    renderSumDash();
  };
  if ($('sumMonth')) $('sumMonth').onchange = e => {
    const v = Number(e.target.value);
    if (!v) return;
    state.sumPick = v;
    renderSumDash();
  };
  if ($('sumArCt')) $('sumArCt').onchange = e => {
    state.sumArCt = e.target.value || '轉租';
    renderSumDash();
  };
  const onSumWeekChange = e => {
    const sel = e.target.closest('[data-sum-week-more]');
    if (!sel) return;
    const v = sel.value;
    if (!v) return;
    state.sumWeekFocus = v === '營業部' ? [] : [v];
    renderSumDash();
  };
  const onSumUiClick = e => {
    const sortTh = e.target.closest('th[data-kpi-sort]');
    if (sortTh) {
      const k = sortTh.getAttribute('data-kpi-sort');
      const cur = state.sumKpiSort || {};
      state.sumKpiSort = { k, dir: cur.k === k && cur.dir === 'desc' ? 'asc' : 'desc' };
      renderSumDash();
      return;
    }
    const tog = e.target.closest('[data-sum-open]');
    if (tog) {
      const id = tog.getAttribute('data-sum-open');
      const closed = new Set(state.sumClosed || []);
      if (closed.has(id)) closed.delete(id); else closed.add(id);
      state.sumClosed = [...closed];
      renderSumDash();
      return;
    }
    const weekBtn = e.target.closest('[data-sum-week-focus]');
    if (weekBtn) {
      const id = weekBtn.getAttribute('data-sum-week-focus') || '營業部';
      if (id === '營業部') {
        state.sumWeekFocus = [];
        state.sumWeekKpiSort = null;
        state.sumWeekKpiMark = { id: '營業部', kind: 'co' };
      } else {
        let cur = state.sumWeekFocus;
        if (!Array.isArray(cur)) cur = (!cur || cur === '營業部') ? [] : [cur];
        cur = cur.includes(id) ? cur.filter(x => x !== id) : cur.concat(id);
        state.sumWeekFocus = cur;
        if (!cur.length) {
          state.sumWeekKpiMark = { id: '營業部', kind: 'co' };
        } else if (cur.length === 1) {
          state.sumWeekKpiMark = { id: cur[0], kind: 'office' };
        } else {
          state.sumWeekKpiMark = { id: '__WEEKSEL__', kind: 'co' };
        }
      }
      renderSumDash();
      return;
    }
    const weekSortTh = e.target.closest('th[data-week-kpi-sort]');
    if (weekSortTh) {
      const k = weekSortTh.getAttribute('data-week-kpi-sort');
      const cur = state.sumWeekKpiSort || {};
      state.sumWeekKpiSort = { k, dir: cur.k === k && cur.dir === 'desc' ? 'asc' : 'desc' };
      renderSumDash();
      return;
    }
    const weekKpiRow = e.target.closest('tr[data-week-kpi-row]');
    if (weekKpiRow) {
      state.sumWeekKpiMark = {
        id: weekKpiRow.getAttribute('data-week-kpi-row') || '營業部',
        kind: weekKpiRow.getAttribute('data-week-kpi-kind') || 'co'
      };
      renderSumDash();
      return;
    }
    const kpiRow = e.target.closest('table.kpi-all tbody tr[data-kpi-row]');
    if (kpiRow) {
      const next = {
        id: kpiRow.getAttribute('data-kpi-row') || '營業部',
        kind: kpiRow.getAttribute('data-kpi-kind') || 'co'
      };
      if ((kpiRow.getAttribute('data-kpi-tbl') || 'bu') === 'reg') state.sumKpiMarkReg = next;
      else state.sumKpiMarkBu = next;
      renderSumDash();
      return;
    }
    const chip = e.target.closest('[data-sum-scope]');
    if (!chip) return;
    state.sumKpiSort = null;
    state.sumKpiMarkBu = null;
    state.sumKpiMarkReg = null;
    state.sumScope = chip.getAttribute('data-sum-scope') || '全公司';
    renderSumDash();
  };
  if ($('sumBody')) {
    $('sumBody').addEventListener('change', onSumWeekChange);
    $('sumBody').onclick = onSumUiClick;
  }
  if ($('sumWeekCard')) {
    $('sumWeekCard').addEventListener('change', onSumWeekChange);
    $('sumWeekCard').onclick = onSumUiClick;
  }
  $('trendSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.trendGrain = g;
    $('trendSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderTrend();
  };
  $('cmpSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.cmpGrain = g;
    $('cmpSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderCmp();
  };
  $('cmpSort').onchange = e => {
    state.cmpSort = e.target.value;
    state.cmpTblSort = e.target.value;
    state.cmpTblDir = 'desc';
    renderCmp();
  };
  $('cmpTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('cmp', sortTh.dataset.tblSort);
      if (['actual', 'target', 'gap', 'rate'].includes(state.cmpTblSort)) {
        state.cmpSort = state.cmpTblSort;
        const sel = $('cmpSort');
        if (sel) sel.value = state.cmpTblSort;
      }
      renderCmp();
      return;
    }
    const btn = e.target.closest('[data-unit]');
    if (!btn) return;
    const id = btn.dataset.unit;
    const open = new Set(state.cmpOpen || []);
    if (open.has(id)) open.delete(id); else open.add(id);
    state.cmpOpen = [...open];
    renderCmp();
  };
  $('typeSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.typeGrain = g;
    $('typeSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderTypeAnalysis();
  };
  $('typeStaffBtn').onclick = () => {
    state.typeStaffOpen = !state.typeStaffOpen;
    renderTypeAnalysis();
  };
  $('typeTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('type', sortTh.dataset.tblSort);
      renderTypeAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-type-open]');
    if (openBtn) {
      const id = openBtn.dataset.typeOpen;
      const open = new Set(state.typeOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.typeOpen = [...open];
      renderTypeAnalysis();
      return;
    }
    const row = e.target.closest('[data-type-focus]');
    if (!row) return;
    state.typeFocus = row.dataset.typeFocus;
    renderTypeAnalysis();
  };
  $('srcSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.srcGrain = g;
    $('srcSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderSourceAnalysis();
  };
  $('srcTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('src', sortTh.dataset.tblSort);
      renderSourceAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-src-open]');
    if (openBtn) {
      const id = openBtn.dataset.srcOpen;
      const open = new Set(state.srcOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.srcOpen = [...open];
      renderSourceAnalysis();
      return;
    }
    const row = e.target.closest('[data-src-focus]');
    if (!row) return;
    state.srcFocus = row.dataset.srcFocus;
    renderSourceAnalysis();
  };
  $('srcStaffBtn').onclick = () => {
    state.srcStaffOpen = !state.srcStaffOpen;
    renderSourceAnalysis();
  };
  $('houseStaffBtn').onclick = () => {
    state.houseStaffOpen = !state.houseStaffOpen;
    renderHouseAnalysis();
  };
  if ($('famSeg')) $('famSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.famGrain = g;
    $('famSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderFamAnalysis();
  };
  if ($('famLegend')) $('famLegend').onclick = e => {
    const b = e.target.closest('[data-fam-ds]');
    if (!b) return;
    state.famHide = state.famHide || {};
    state.famHide[b.dataset.famDs] = !state.famHide[b.dataset.famDs];
    renderFamAnalysis();
  };
  if ($('famStaffBtn')) $('famStaffBtn').onclick = () => {
    state.famStaffOpen = !state.famStaffOpen;
    renderFamAnalysis();
  };
  if ($('famCmpTbl')) $('famCmpTbl').onclick = e => {
    const row = e.target.closest('[data-fam-cmp]');
    if (!row) return;
    state.famCmpKey = row.getAttribute('data-fam-cmp') || 'mix';
    renderFamAnalysis();
  };
  if ($('famTable')) $('famTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('fam', sortTh.dataset.tblSort);
      renderFamAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-fam-open]');
    if (openBtn) {
      const id = openBtn.dataset.famOpen;
      const open = new Set(state.famOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.famOpen = [...open];
      renderFamAnalysis();
      return;
    }
    const row = e.target.closest('[data-fam-focus]');
    if (!row) return;
    state.famFocus = row.dataset.famFocus;
    renderFamAnalysis();
  };
  $('salesNatSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.salesNatGrain = g;
    $('salesNatSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderSalesRanks();
  };
  if ($('natBandSel')) $('natBandSel').onchange = e => {
    state.natBand = e.target.value || 'all';
    renderSalesRanks();
  };
  $('natDash').onclick = e => {
    if (e.target.closest('[data-close-case]')) {
      if (state.staffCase && state.staffCase.kind === 'nat') state.staffCase = null;
      renderSalesRanks();
      return;
    }
    const caseTh = e.target.closest('th[data-case-sort]');
    if (caseTh) {
      const key = caseTh.dataset.caseSort;
      if (state.caseSortKey === key) state.caseSortDir = state.caseSortDir === 'desc' ? 'asc' : 'desc';
      else { state.caseSortKey = key; state.caseSortDir = 'asc'; }
      renderSalesRanks();
      return;
    }
    const nextEl = e.target.closest('[data-nat-next]');
    if (nextEl) {
      state.staffCase = { kind: 'nat', office: nextEl.dataset.natOffice, name: nextEl.dataset.natNext, key: 'total', label: '全部' };
      renderSalesRanks();
      return;
    }
    const sortTh = e.target.closest('th[data-nat-sort]');
    if (sortTh) {
      const key = sortTh.dataset.natSort;
      if (state.natTblSort === key) state.natTblDir = (state.natTblDir || 'desc') === 'desc' ? 'asc' : 'desc';
      else {
        state.natTblSort = key;
        state.natTblDir = (key === 'name' || key === 'office' || key === 'band') ? 'asc' : 'desc';
      }
      renderSalesRanks();
      return;
    }
    const person = e.target.closest('[data-nat-person]');
    if (person) {
      pickPerfPerson(person.dataset.natPerson, person.dataset.natOffice);
      state.nav = '業務績效表';
      document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('on', b.dataset.nav === '業務績效表'));
      $('page-cases').classList.add('hidden');
      if ($('page-perf')) $('page-perf').classList.remove('hidden');
      $('page-placeholder').classList.add('hidden');
      renderNatPerf(staffPeople.nat || []);
      return;
    }
    const band = e.target.closest('[data-nat-band]');
    if (!band) return;
    const v = band.dataset.natBand;
    state.natBand = state.natBand === v ? 'all' : v;
    renderSalesRanks();
  };
  $('revSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.revGrain = g;
    $('revSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderReviewAnalysis();
  };
  if ($('orgHrSeg')) $('orgHrSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.orgHrGrain = g;
    $('orgHrSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderOrgDash();
  };
  if ($('orgSeg')) $('orgSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.orgGrain = g;
    $('orgSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderOrgDash();
  };
  if ($('orgStaffBtn')) $('orgStaffBtn').onclick = () => {
    state.orgStaffOpen = !state.orgStaffOpen;
    state.orgStaffFilter = null;
    renderOrgDash();
  };
  if ($('orgHrPeopleBtn')) $('orgHrPeopleBtn').onclick = () => {
    state.orgHrPeopleOpen = !state.orgHrPeopleOpen;
    if (state.orgHrPeopleOpen) state.orgHrPeopleKey = 'on';
    renderOrgDash();
    if (state.orgHrPeopleOpen && $('orgHrPeopleBox')) $('orgHrPeopleBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  if ($('orgHrPeopleBox')) $('orgHrPeopleBox').onclick = e => {
    if (!e.target.closest('[data-close-staff]')) return;
    state.orgHrPeopleOpen = false;
    renderOrgDash();
  };
  if ($('orgFlowSeg')) $('orgFlowSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.orgFlowGrain = g;
    renderOrgDash();
  };
  if ($('orgFlowPeopleBtn')) $('orgFlowPeopleBtn').onclick = () => {
    state.orgFlowPeopleOpen = !state.orgFlowPeopleOpen;
    if (state.orgFlowPeopleOpen) state.orgFlowPeopleKey = 'left';
    state.orgFlowTitle = '';
    renderOrgDash();
    if (state.orgFlowPeopleOpen && $('orgFlowPeopleBox')) $('orgFlowPeopleBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  if ($('orgFlowPeopleBox')) $('orgFlowPeopleBox').onclick = e => {
    if (!e.target.closest('[data-close-staff]')) return;
    state.orgFlowPeopleOpen = false;
    renderOrgDash();
  };
  if ($('orgFlowKpis')) $('orgFlowKpis').onclick = e => {
    const kpi = e.target.closest('[data-org-flow-ppl]');
    if (!kpi) return;
    state.orgFlowPeopleKey = kpi.getAttribute('data-org-flow-ppl');
    state.orgFlowTitle = '';
    state.orgFlowPeopleOpen = true;
    renderOrgDash();
    if ($('orgFlowPeopleBox')) $('orgFlowPeopleBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  if ($('orgFlowRankSeg')) $('orgFlowRankSeg').onclick = e => {
    const btn = e.target.closest('[data-m]');
    if (!btn) return;
    state.orgFlowRankMetric = btn.dataset.m;
    renderOrgDash();
  };
  const onOrgFlowTbl = e => {
    const tog = e.target.closest('[data-org-flow-open]');
    if (tog) {
      const id = tog.getAttribute('data-org-flow-open');
      const open = new Set(state.orgFlowOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.orgFlowOpen = [...open];
      renderOrgDash();
      return;
    }
    const hit = e.target.closest('[data-org-flow]');
    if (hit) {
      const tr = hit.closest('[data-org-flow-row]');
      if (tr) state.orgFlowPick = tr.getAttribute('data-org-flow-row');
      state.orgFlowPeopleKey = hit.getAttribute('data-org-flow');
      state.orgFlowTitle = hit.getAttribute('data-org-flow-t') || '';
      if (hit.getAttribute('data-org-flow-u')) state.orgFlowPick = hit.getAttribute('data-org-flow-u');
      state.orgFlowPeopleOpen = true;
      renderOrgDash();
      if ($('orgFlowPeopleBox')) $('orgFlowPeopleBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const tr = e.target.closest('[data-org-flow-row]');
    if (!tr) return;
    const id = tr.getAttribute('data-org-flow-row');
    state.orgFlowPick = state.orgFlowPick === id ? '' : id;
    renderOrgDash();
  };
  if ($('orgFlowUnitTbl')) $('orgFlowUnitTbl').onclick = onOrgFlowTbl;
  if ($('orgFlowRankTbl')) $('orgFlowRankTbl').onclick = onOrgFlowTbl;
  if ($('orgCmpTbl')) $('orgCmpTbl').onclick = e => {
    const hit = e.target.closest('[data-org-cmp-case]');
    if (hit) {
      const tr = hit.closest('[data-org-cmp]');
      if (tr) state.orgCmpPick = tr.getAttribute('data-org-cmp');
      state.orgStaffFilter = { row: hit.getAttribute('data-org-cmp-case'), pt: hit.getAttribute('data-org-cmp-pt') || 'all' };
      state.orgStaffOpen = true;
      renderOrgDash();
      const box = $('orgStaffBox');
      if (box) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const tr = e.target.closest('[data-org-cmp]');
    if (!tr) return;
    state.orgCmpPick = tr.getAttribute('data-org-cmp');
    renderOrgDash();
  };
  if ($('orgMonthBars')) $('orgMonthBars').onclick = e => {
    const col = e.target.closest('[data-org-m]');
    if (!col) return;
    const m = Number(col.dataset.orgM);
    if (!m || m > state.end.getMonth() + 1) return;
    state.orgPick = m;
    state.orgGrain = 'month';
    renderOrgDash();
  };
  if ($('orgIdleSeg')) $('orgIdleSeg').onclick = e => {
    const btn = e.target.closest('[data-org-idle]');
    if (!btn) return;
    state.orgIdleBand = btn.dataset.orgIdle;
    renderOrgDash();
  };
  if ($('orgMemSeg')) $('orgMemSeg').onclick = e => {
    const btn = e.target.closest('[data-org-mem]');
    if (!btn) return;
    const id = btn.dataset.orgMem;
    if (id === 'all') {
      state.orgMemTen = 'all';
      state.orgMemIdle = 'all';
    } else if (['y2', 'y1', 'm3y', 'u3'].includes(id)) {
      state.orgMemTen = state.orgMemTen === id ? 'all' : id;
    } else {
      state.orgMemIdle = state.orgMemIdle === id ? 'all' : id;
    }
    renderOrgDash();
  };
  if ($('orgTenTbl')) $('orgTenTbl').onclick = e => {
    const hit = e.target.closest('[data-org-hr]');
    if (hit) {
      const tr = e.target.closest('[data-org-ten]');
      const id = tr && tr.getAttribute('data-org-ten');
      if (id && id !== 'sum') state.orgTenPick = id;
      state.orgHrPeopleKey = hit.getAttribute('data-org-hr');
      state.orgHrPeopleOpen = true;
      renderOrgDash();
      if ($('orgHrPeopleBox')) $('orgHrPeopleBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const tr = e.target.closest('[data-org-ten]');
    if (!tr) return;
    const id = tr.getAttribute('data-org-ten');
    if (id === 'sum') return;
    state.orgTenPick = state.orgTenPick === id ? 'm0' : id;
    renderOrgDash();
  };
  if ($('orgRankTbl')) $('orgRankTbl').onclick = e => {
    const hit = e.target.closest('[data-org-hr]');
    if (hit) {
      const tr = e.target.closest('[data-org-rank]');
      if (tr) state.orgRankPick = tr.getAttribute('data-org-rank');
      state.orgHrPeopleKey = hit.getAttribute('data-org-hr');
      state.orgHrPeopleOpen = true;
      renderOrgDash();
      if ($('orgHrPeopleBox')) $('orgHrPeopleBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const tr = e.target.closest('[data-org-rank]');
    if (!tr) return;
    const id = tr.getAttribute('data-org-rank');
    state.orgRankPick = state.orgRankPick === id ? '' : id;
    renderOrgDash();
  };
  if ($('orgMemTbl')) $('orgMemTbl').onclick = e => {
    const th = e.target.closest('th[data-org-mem-sort]');
    if (th) {
      const key = th.dataset.orgMemSort;
      if (state.orgMemSort === key) state.orgMemDir = state.orgMemDir === 'desc' ? 'asc' : 'desc';
      else {
        state.orgMemSort = key;
        state.orgMemDir = /^(name|title|st|pt|years)$/.test(key) ? 'asc' : 'desc';
      }
      renderOrgDash();
      return;
    }
    const tr = e.target.closest('tr[data-org-mem-row]');
    if (!tr) return;
    const id = tr.getAttribute('data-org-mem-row');
    const parts = id.split('\t');
    const office = parts[0] || '—';
    const name = parts.slice(1).join('\t') || '—';
    const td = e.target.closest('td.num-hit, td.name-hit');
    if (state.orgMemPick === id) {
      state.orgMemPick = '';
      if (state.staffCase && state.staffCase.kind === 'orgMem' && state.staffCase.name === name) state.staffCase = null;
      renderOrgDash();
      return;
    }
    state.orgMemPick = id;
    if (td && td.classList.contains('num-hit')) {
      const key = td.dataset.k;
      state.staffCase = { kind: 'orgMem', office, name, key, label: caseKeyLabel('orgMem', key) };
    } else if (td && td.classList.contains('name-hit')) {
      state.staffCase = { kind: 'orgMem', office, name, key: 'ytd', label: '累計' };
    }
    renderOrgDash();
    const pan = $('orgMemCase');
    if (pan && pan.querySelector('.staff-case')) pan.scrollIntoView({ block: 'nearest' });
  };
  if ($('orgMemSt')) $('orgMemSt').onchange = e => {
    state.orgMemSt = e.target.value || 'on';
    renderOrgDash();
  };
  if ($('orgMemQ')) $('orgMemQ').addEventListener('input', e => {
    state.orgMemQ = e.target.value;
    renderOrgDash();
    const inp = $('orgMemQ');
    if (inp) {
      inp.focus();
      const n = inp.value.length;
      inp.setSelectionRange(n, n);
    }
  });
  if ($('orgMemJudge')) $('orgMemJudge').onclick = e => {
    const btn = e.target.closest('[data-org-mem-judge]');
    if (!btn) return;
    const k = btn.getAttribute('data-org-mem-judge');
    state.orgMemJudgeKind = state.orgMemJudgeKind === k ? '' : k;
    renderOrgDash();
    if (state.orgMemJudgeKind && $('orgMemJudgeNames')) $('orgMemJudgeNames').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  if ($('orgMemJudgeNames')) $('orgMemJudgeNames').onclick = e => {
    if (!e.target.closest('[data-close-staff]')) return;
    state.orgMemJudgeKind = '';
    renderOrgDash();
  };
  $('growSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.growGrain = g;
    $('growSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderGrowAnalysis();
  };
  $('growStaffBtn').onclick = () => {
    state.growStaffOpen = !state.growStaffOpen;
    renderGrowAnalysis();
  };
  $('fcstSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.fcstGrain = g;
    $('fcstSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderFcstAnalysis();
  };
  $('fcstStaffBtn').onclick = () => {
    state.fcstStaffOpen = !state.fcstStaffOpen;
    renderFcstAnalysis();
  };
  if ($('fcstLegend')) $('fcstLegend').onclick = e => {
    const btn = e.target.closest('[data-fcst-ds]');
    if (!btn) return;
    const key = btn.dataset.fcstDs;
    state.fcstHide = state.fcstHide || { 目標: false, 同期: false, 實績: false };
    state.fcstHide[key] = !state.fcstHide[key];
    const ch = charts.fcstChart;
    if (ch) {
      const i = ch.data.datasets.findIndex(d => d.label === key);
      if (i >= 0) {
        ch.setDatasetVisibility(i, !state.fcstHide[key]);
        ch.update();
      }
    }
    btn.classList.toggle('off', !!state.fcstHide[key]);
  };
  if ($('fcstUnitTbl')) $('fcstUnitTbl').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('fcst', sortTh.dataset.tblSort);
      renderFcstAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-fcst-open]');
    if (openBtn) {
      const id = openBtn.dataset.fcstOpen;
      const next = new Set(state.fcstOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.fcstOpen = [...next];
      renderFcstAnalysis();
      return;
    }
    const row = e.target.closest('[data-fcst-focus]');
    if (!row) return;
    state.fcstFocus = row.dataset.fcstFocus;
    renderFcstAnalysis();
  };
  $('growLegend').onclick = e => {
    const btn = e.target.closest('[data-grow-ds]');
    if (!btn) return;
    const key = btn.dataset.growDs;
    state.growHide = state.growHide || { 目標: false, 同期: false, 實績: false };
    state.growHide[key] = !state.growHide[key];
    const ch = charts.growChart;
    if (ch) {
      const i = ch.data.datasets.findIndex(d => d.label === key);
      if (i >= 0) {
        ch.setDatasetVisibility(i, !state.growHide[key]);
        ch.update();
      }
    }
    btn.classList.toggle('off', !!state.growHide[key]);
  };
  $('growUnitTbl').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('grow', sortTh.dataset.tblSort);
      renderGrowAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-grow-open]');
    if (openBtn) {
      const id = openBtn.dataset.growOpen;
      const next = new Set(state.growOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.growOpen = [...next];
      renderGrowAnalysis();
      return;
    }
    const monthTd = e.target.closest('[data-grow-months]');
    if (monthTd) {
      const id = monthTd.dataset.growMonths;
      const next = new Set(state.growMonthOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.growMonthOpen = [...next];
      renderGrowAnalysis();
      return;
    }
    const row = e.target.closest('[data-grow-focus]');
    if (!row) return;
    state.growFocus = row.dataset.growFocus;
    renderGrowAnalysis();
  };
  if ($('cgSeg')) $('cgSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.cityGrowGrain = g;
    $('cgSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderCityGrowAnalysis();
  };
  if ($('cgStaffBtn')) $('cgStaffBtn').onclick = () => {
    state.cgStaffOpen = !state.cgStaffOpen;
    renderCityGrowAnalysis();
  };
  if ($('cgLegend')) $('cgLegend').onclick = e => {
    const btn = e.target.closest('[data-cg-ds]');
    if (!btn) return;
    const key = btn.dataset.cgDs;
    state.cityGrowHide = state.cityGrowHide || { 同期: false, 實績: false };
    state.cityGrowHide[key] = !state.cityGrowHide[key];
    const ch = charts.cgChart;
    if (ch) {
      const i = ch.data.datasets.findIndex(d => d.label === key);
      if (i >= 0) {
        ch.setDatasetVisibility(i, !state.cityGrowHide[key]);
        ch.update();
      }
    }
    btn.classList.toggle('off', !!state.cityGrowHide[key]);
  };
  if ($('cgUnitTbl')) $('cgUnitTbl').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('cityGrow', sortTh.dataset.tblSort);
      renderCityGrowAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-cg-open]');
    if (openBtn) {
      const id = openBtn.dataset.cgOpen;
      const next = new Set(state.cityGrowOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.cityGrowOpen = [...next];
      renderCityGrowAnalysis();
      return;
    }
    const monthTd = e.target.closest('[data-cg-months]');
    if (monthTd) {
      const id = monthTd.dataset.cgMonths;
      const next = new Set(state.cityGrowMonthOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.cityGrowMonthOpen = [...next];
      renderCityGrowAnalysis();
      return;
    }
    const row = e.target.closest('[data-cg-focus]');
    if (!row) return;
    state.cityGrowFocus = row.dataset.cgFocus;
    renderCityGrowAnalysis();
  };
  const bindRateGrowUi = kind => {
    const cfg = rateGrowCfg(kind);
    const seg = $(cfg.pfx + 'Seg');
    if (seg) seg.onclick = e => {
      const g = e.target.dataset.g; if (!g) return;
      state[cfg.pfx + 'Grain'] = g;
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
      renderRateGrow(cfg.kind);
    };
    const staffBtn = $(cfg.pfx + 'StaffBtn');
    if (staffBtn) staffBtn.onclick = () => {
      state[cfg.pfx + 'StaffOpen'] = !state[cfg.pfx + 'StaffOpen'];
      renderRateGrow(cfg.kind);
    };
    const legend = $(cfg.pfx + 'Legend');
    if (legend) legend.onclick = e => {
      const btn = e.target.closest(`[data-${cfg.ds}-ds]`);
      if (!btn) return;
      const key = btn.dataset[cfg.ds + 'Ds'];
      state[cfg.pfx + 'Hide'] = state[cfg.pfx + 'Hide'] || { 目標: false, 同期: false, 實績: false };
      state[cfg.pfx + 'Hide'][key] = !state[cfg.pfx + 'Hide'][key];
      const ch = charts[cfg.pfx + 'Chart'];
      if (ch) {
        const vis = !state[cfg.pfx + 'Hide'][key];
        ch.data.datasets.forEach((d, i) => {
          if (d.label === key || (key === '實績' && d.label === '預測值')) {
            ch.setDatasetVisibility(i, vis);
          }
        });
        ch.update();
      }
      btn.classList.toggle('off', !!state[cfg.pfx + 'Hide'][key]);
    };
    const unitTbl = $(cfg.pfx + 'UnitTbl');
    if (unitTbl) unitTbl.onclick = e => {
      const sortTh = e.target.closest('th[data-tbl-sort]');
      if (sortTh) {
        setTblSort(cfg.pfx, sortTh.dataset.tblSort);
        renderRateGrow(cfg.kind);
        return;
      }
      const openBtn = e.target.closest(`[data-${cfg.ds}-open]`);
      if (openBtn) {
        const id = openBtn.dataset[cfg.ds + 'Open'];
        const next = new Set(state[cfg.pfx + 'Open'] || []);
        if (next.has(id)) next.delete(id); else next.add(id);
        state[cfg.pfx + 'Open'] = [...next];
        renderRateGrow(cfg.kind);
        return;
      }
      const monthTd = e.target.closest(`[data-${cfg.ds}-months]`);
      if (monthTd) {
        const id = monthTd.dataset[cfg.ds + 'Months'];
        const next = new Set(state[cfg.pfx + 'MonthOpen'] || []);
        if (next.has(id)) next.delete(id); else next.add(id);
        state[cfg.pfx + 'MonthOpen'] = [...next];
        renderRateGrow(cfg.kind);
        return;
      }
      const row = e.target.closest(`[data-${cfg.ds}-focus]`);
      if (!row) return;
      state[cfg.pfx + 'Focus'] = row.dataset[cfg.ds + 'Focus'];
      renderRateGrow(cfg.kind);
    };
  };
  bindRateGrowUi('lease');
  bindRateGrowUi('weak');
  bindRateGrowUi('new');
  const bindCityRateGrowUi = kind => {
    const cfg = cityRateGrowCfg(kind);
    const seg = $(cfg.pfx + 'Seg');
    if (seg) seg.onclick = e => {
      const g = e.target.dataset.g; if (!g) return;
      state[cfg.pfx + 'Grain'] = g;
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
      renderCityRateGrow(cfg.kind);
    };
    const staffBtn = $(cfg.pfx + 'StaffBtn');
    if (staffBtn) staffBtn.onclick = () => {
      state[cfg.pfx + 'StaffOpen'] = !state[cfg.pfx + 'StaffOpen'];
      renderCityRateGrow(cfg.kind);
    };
    const legend = $(cfg.pfx + 'Legend');
    if (legend) legend.onclick = e => {
      const btn = e.target.closest(`[data-${cfg.ds}-ds]`);
      if (!btn) return;
      const key = btn.dataset[cfg.ds + 'Ds'];
      state[cfg.pfx + 'Hide'] = state[cfg.pfx + 'Hide'] || { 同期: false, 實績: false };
      state[cfg.pfx + 'Hide'][key] = !state[cfg.pfx + 'Hide'][key];
      const ch = charts[cfg.pfx + 'Chart'];
      if (ch) {
        const i = ch.data.datasets.findIndex(d => d.label === key);
        if (i >= 0) {
          ch.setDatasetVisibility(i, !state[cfg.pfx + 'Hide'][key]);
          ch.update();
        }
      }
      btn.classList.toggle('off', !!state[cfg.pfx + 'Hide'][key]);
    };
    const unitTbl = $(cfg.pfx + 'UnitTbl');
    if (unitTbl) unitTbl.onclick = e => {
      const sortTh = e.target.closest('th[data-tbl-sort]');
      if (sortTh) {
        setTblSort(cfg.pfx, sortTh.dataset.tblSort);
        renderCityRateGrow(cfg.kind);
        return;
      }
      const openBtn = e.target.closest(`[data-${cfg.ds}-open]`);
      if (openBtn) {
        const id = openBtn.dataset[cfg.ds + 'Open'];
        const next = new Set(state[cfg.pfx + 'Open'] || []);
        if (next.has(id)) next.delete(id); else next.add(id);
        state[cfg.pfx + 'Open'] = [...next];
        renderCityRateGrow(cfg.kind);
        return;
      }
      const monthTd = e.target.closest(`[data-${cfg.ds}-months]`);
      if (monthTd) {
        const id = monthTd.dataset[cfg.ds + 'Months'];
        const next = new Set(state[cfg.pfx + 'MonthOpen'] || []);
        if (next.has(id)) next.delete(id); else next.add(id);
        state[cfg.pfx + 'MonthOpen'] = [...next];
        renderCityRateGrow(cfg.kind);
        return;
      }
      const row = e.target.closest(`[data-${cfg.ds}-focus]`);
      if (!row) return;
      state[cfg.pfx + 'Focus'] = row.dataset[cfg.ds + 'Focus'];
      renderCityRateGrow(cfg.kind);
    };
  };
  bindCityRateGrowUi('lease');
  bindCityRateGrowUi('weak');
  bindCityRateGrowUi('new');
  if ($('rnTrendMetric')) $('rnTrendMetric').onclick = e => {
    const m = e.target.dataset.m; if (!m) return;
    state.rnTrendMetric = m;
    dashPaint.renew = '';
    renderRnTrend();
    renderRnRank();
  };
  if ($('rnTrendSeg')) $('rnTrendSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.rnTrendGrain = g;
    dashPaint.renew = '';
    renderRnTrend();
  };
  if ($('rnCmpSeg')) $('rnCmpSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.rnCmpGrain = g;
    dashPaint.renew = '';
    $('rnCmpSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderRnCmp();
  };
  if ($('rnCmpSort')) $('rnCmpSort').onchange = e => {
    state.rnCmpSort = e.target.value;
    renderRnCmp();
  };
  if ($('rnCmpTable')) $('rnCmpTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      const key = sortTh.dataset.tblSort;
      if (state.rnCmpSort === key) {
        state.rnCmpDir = (state.rnCmpDir || 'desc') === 'desc' ? 'asc' : 'desc';
      } else {
        state.rnCmpSort = key;
        state.rnCmpDir = (key === 'name' || key === 'owner') ? 'asc' : 'desc';
      }
      const sel = $('rnCmpSort');
      if (sel && [...sel.options].some(o => o.value === key)) sel.value = key;
      renderRnCmp();
      return;
    }
    const btn = e.target.closest('[data-rn-unit]');
    if (btn) {
      const id = btn.getAttribute('data-rn-unit');
      const open = new Set(state.rnCmpOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.rnCmpOpen = [...open];
      renderRnCmp();
      return;
    }
    const tr = e.target.closest('tr[data-rn-cmp-row]');
    if (!tr) return;
    state.rnCmpFocus = tr.getAttribute('data-rn-cmp-row');
    renderRnCmp();
  };
  if ($('rnGrowMetric')) $('rnGrowMetric').onclick = e => {
    const m = e.target.dataset.m; if (!m) return;
    state.rnGrowMetric = m;
    $('rnGrowMetric').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
    renderRnDash();
  };
  if ($('rnGrowUnitTbl')) $('rnGrowUnitTbl').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('rnGrow', sortTh.dataset.tblSort);
      renderRnDash();
      return;
    }
    const openBtn = e.target.closest('[data-rngu-open]');
    if (openBtn) {
      const id = openBtn.dataset.rnguOpen;
      const next = new Set(state.rnGrowOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.rnGrowOpen = [...next];
      renderRnDash();
      return;
    }
    const monthTd = e.target.closest('[data-rngu-months]');
    if (monthTd) {
      const id = monthTd.dataset.rnguMonths;
      const next = new Set(state.rnGrowMonthOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.rnGrowMonthOpen = [...next];
      renderRnDash();
      return;
    }
    const row = e.target.closest('[data-rngu-focus]');
    if (!row) return;
    const id = row.dataset.rnguFocus;
    const same = (state.rnGrowFocus || '') === id;
    if (same && state.rnGrowStaffOpen) {
      state.rnGrowStaffOpen = false;
    } else {
      state.rnGrowFocus = id;
      state.rnGrowStaffOpen = true;
    }
    renderRnDash();
    if (state.rnGrowStaffOpen) {
      const box = $('rnGrowStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('rnGrowSeg')) $('rnGrowSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.rnGrowGrain = g;
    $('rnGrowSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderRnDash();
  };
  if ($('rnGrowStaffBtn')) $('rnGrowStaffBtn').onclick = () => {
    state.rnGrowStaffOpen = !state.rnGrowStaffOpen;
    renderRnDash();
  };
  if ($('rnGrowLegend')) $('rnGrowLegend').onclick = e => {
    const btn = e.target.closest('[data-rngrow-ds]');
    if (!btn) return;
    const key = btn.dataset.rngrowDs;
    state.rnGrowHide = state.rnGrowHide || { 目標: false, 實績: false, 同期: false };
    state.rnGrowHide[key] = !state.rnGrowHide[key];
    const ch = charts.rnGrowChart;
    if (ch) {
      const vis = !state.rnGrowHide[key];
      ch.data.datasets.forEach((d, i) => {
        if (d.label === key || (key === '實績' && d.label === '預測值')) ch.setDatasetVisibility(i, vis);
      });
      ch.update();
    }
    btn.classList.toggle('off', !!state.rnGrowHide[key]);
  };
  if ($('rnConvMetric')) $('rnConvMetric').onclick = e => {
    const m = e.target.dataset.m; if (!m) return;
    state.rnConvMetric = m;
    renderRnConv();
  };
  if ($('rnConvSeg')) $('rnConvSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.rnConvGrain = g;
    renderRnConv();
  };
  if ($('rnConvStaffBtn')) $('rnConvStaffBtn').onclick = () => {
    state.rnConvStaffOpen = !state.rnConvStaffOpen;
    renderRnConv();
  };
  if ($('rnConvLegend')) $('rnConvLegend').onclick = e => {
    const btn = e.target.closest('[data-rnc-ds]');
    if (!btn) return;
    const key = btn.dataset.rncDs;
    state.rnConvHide = state.rnConvHide || { 代轉包: false, 包轉代: false, 三年代管: false };
    state.rnConvHide[key] = !state.rnConvHide[key];
    const ch = charts.rnConvChart;
    if (ch) {
      const vis = !state.rnConvHide[key];
      ch.data.datasets.forEach((d, i) => {
        if (d.label === key) ch.setDatasetVisibility(i, vis);
      });
      ch.update();
    }
    btn.classList.toggle('off', !!state.rnConvHide[key]);
  };
  if ($('rnConvOffRank')) $('rnConvOffRank').onclick = e => {
    const btn = e.target.closest('[data-rk]');
    if (!btn) return;
    state.rnConvRank = btn.dataset.rk;
    renderRnConv();
  };
  if ($('rnConvCmpTbl')) $('rnConvCmpTbl').onclick = e => {
    if (e.target.closest('[data-close-rncc-case]')) {
      state.rnConvCmpCase = null;
      renderRnConv();
      return;
    }
    const caseTh = e.target.closest('th[data-case-sort]');
    if (caseTh) {
      const key = caseTh.dataset.caseSort;
      if (state.caseSortKey === key) state.caseSortDir = state.caseSortDir === 'desc' ? 'asc' : 'desc';
      else { state.caseSortKey = key; state.caseSortDir = 'asc'; }
      renderRnConv();
      return;
    }
    const td = e.target.closest('[data-rncc-case]');
    if (td) {
      state.rnConvCmpFocus = td.dataset.rnccCase || 'toLease';
      state.rnConvCmpCase = { id: td.dataset.rnccCase, src: td.dataset.rnccSrc || 'now' };
      renderRnConv();
      return;
    }
    const tr = e.target.closest('tr[data-rncc-id]');
    if (!tr) return;
    state.rnConvCmpFocus = tr.getAttribute('data-rncc-id') || 'toLease';
    renderRnConv();
  };
  if ($('rnConvUnitTbl')) $('rnConvUnitTbl').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('rnConv', sortTh.dataset.tblSort);
      renderRnConv();
      return;
    }
    const openBtn = e.target.closest('[data-rnc-open]');
    if (openBtn) {
      const id = openBtn.dataset.rncOpen;
      const next = new Set(state.rnConvOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.rnConvOpen = [...next];
      renderRnConv();
      return;
    }
    const monthTd = e.target.closest('[data-rnc-months]');
    if (monthTd) {
      const id = monthTd.dataset.rncMonths;
      const next = new Set(state.rnConvMonthOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.rnConvMonthOpen = [...next];
      renderRnConv();
      return;
    }
    const row = e.target.closest('[data-rnc-focus]');
    if (!row) return;
    const id = row.dataset.rncFocus;
    const same = (state.rnConvFocus || '') === id;
    if (same && state.rnConvStaffOpen) {
      state.rnConvStaffOpen = false;
    } else {
      state.rnConvFocus = id;
      state.rnConvStaffOpen = true;
    }
    renderRnConv();
    if (state.rnConvStaffOpen) {
      const box = $('rnConvStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('rnProgMetric')) $('rnProgMetric').onclick = e => {
    const m = e.target.dataset.m; if (!m) return;
    state.rnProgMetric = m;
    renderRnProg();
  };
  if ($('rnProgSeg')) $('rnProgSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.rnProgGrain = g;
    renderRnProg();
  };
  if ($('rnProgStaffBtn')) $('rnProgStaffBtn').onclick = () => {
    state.rnProgStaffOpen = !state.rnProgStaffOpen;
    renderRnProg();
  };
  if ($('rnProgCmpTbl')) $('rnProgCmpTbl').onclick = e => {
    if (e.target.closest('[data-close-rnpc-case]')) {
      state.rnProgCmpCase = null;
      renderRnProg();
      return;
    }
    const caseTh = e.target.closest('th[data-case-sort]');
    if (caseTh) {
      const key = caseTh.dataset.caseSort;
      if (state.caseSortKey === key) state.caseSortDir = state.caseSortDir === 'desc' ? 'asc' : 'desc';
      else { state.caseSortKey = key; state.caseSortDir = 'asc'; }
      renderRnProg();
      return;
    }
    const num = e.target.closest('[data-rnpc-case]');
    if (num) {
      const id = num.dataset.rnpcCase;
      const src = num.dataset.rnpcSrc || 'now';
      state.rnProgCmpFocus = id;
      if (state.rnProgCmpCase && state.rnProgCmpCase.id === id && state.rnProgCmpCase.src === src) state.rnProgCmpCase = null;
      else state.rnProgCmpCase = { id, src };
      renderRnProg();
      return;
    }
    const openBtn = e.target.closest('[data-rnpc-open]');
    if (openBtn) {
      const id = openBtn.dataset.rnpcOpen;
      const next = new Set(state.rnProgCmpOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.rnProgCmpOpen = [...next];
      state.rnProgCmpFocus = id;
      renderRnProg();
      return;
    }
    const row = e.target.closest('tr[data-rnpc-id]');
    if (!row) return;
    state.rnProgCmpFocus = row.dataset.rnpcId;
    renderRnProg();
  };
  if ($('rnProgLegend')) $('rnProgLegend').onclick = e => {
    const btn = e.target.closest('[data-rnprog-ds]');
    if (!btn) return;
    const key = btn.dataset.rnprogDs;
    state.rnProgHide = state.rnProgHide || { 續約作業進行中: false, 到期未續約: false, 提前解約: false };
    state.rnProgHide[key] = !state.rnProgHide[key];
    const ch = charts.rnProgChart;
    if (ch) {
      const vis = !state.rnProgHide[key];
      ch.data.datasets.forEach((d, i) => {
        if (d.label === key) ch.setDatasetVisibility(i, vis);
      });
      ch.update();
    }
    btn.classList.toggle('off', !!state.rnProgHide[key]);
  };
  if ($('rnProgUnitTbl')) $('rnProgUnitTbl').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('rnProg', sortTh.dataset.tblSort);
      renderRnProg();
      return;
    }
    const openBtn = e.target.closest('[data-rnp-open]');
    if (openBtn) {
      const id = openBtn.dataset.rnpOpen;
      const next = new Set(state.rnProgOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.rnProgOpen = [...next];
      renderRnProg();
      return;
    }
    const row = e.target.closest('[data-rnp-focus]');
    if (!row) return;
    const id = row.dataset.rnpFocus;
    const same = (state.rnProgFocus || '') === id;
    if (same && state.rnProgStaffOpen) {
      state.rnProgStaffOpen = false;
    } else {
      state.rnProgFocus = id;
      state.rnProgStaffOpen = true;
    }
    renderRnProg();
    if (state.rnProgStaffOpen) {
      const box = $('rnProgStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('rnWatchMode')) $('rnWatchMode').onclick = e => {
    const w = e.target.dataset.w; if (!w) return;
    state.rnWatchMode = w;
    state.rnWatchCmpCase = null;
    renderRnWatch();
  };
  if ($('rnWatchSeg')) $('rnWatchSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.rnWatchGrain = g;
    renderRnWatch();
  };
  if ($('rnWatchStaffBtn')) $('rnWatchStaffBtn').onclick = () => {
    state.rnWatchStaffOpen = !state.rnWatchStaffOpen;
    renderRnWatch();
  };
  if ($('rnWatchLegend')) $('rnWatchLegend').onclick = e => {
    const btn = e.target.closest('[data-rnw-ds]');
    if (!btn) return;
    const key = btn.dataset.rnwDs;
    const map = { '倒數30天': 'd30', '倒數60天': 'd60', '到期未續': 'miss', '提前解約': 'early' };
    if (map[key]) {
      state.rnWatchMode = map[key];
      state.rnWatchCmpCase = null;
      renderRnWatch();
    }
  };
  if ($('rnWatchCmpTbl')) $('rnWatchCmpTbl').onclick = e => {
    if (e.target.closest('[data-close-rnwc-case]')) {
      state.rnWatchCmpCase = null;
      renderRnWatch();
      return;
    }
    const td = e.target.closest('[data-rnwc-case]');
    if (td) {
      state.rnWatchCmpCase = { id: td.dataset.rnwcCase, st: td.dataset.rnwcSt || '' };
      state.rnWatchMode = td.dataset.rnwcCase || state.rnWatchMode;
      renderRnWatch();
      return;
    }
    const tr = e.target.closest('tr[data-rnwc-id]');
    if (!tr) return;
    state.rnWatchMode = tr.getAttribute('data-rnwc-id') || 'd30';
    state.rnWatchCmpCase = null;
    renderRnWatch();
  };
  if ($('rnWatchUnitTbl')) $('rnWatchUnitTbl').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('rnWatch', sortTh.dataset.tblSort);
      renderRnWatch();
      return;
    }
    const openBtn = e.target.closest('[data-rnw-open]');
    if (openBtn) {
      const id = openBtn.dataset.rnwOpen;
      const next = new Set(state.rnWatchOpen || []);
      if (next.has(id)) next.delete(id); else next.add(id);
      state.rnWatchOpen = [...next];
      renderRnWatch();
      return;
    }
    const row = e.target.closest('[data-rnw-focus]');
    if (!row) return;
    const id = row.dataset.rnwFocus;
    const same = (state.rnWatchFocus || '') === id;
    if (same && state.rnWatchStaffOpen) {
      state.rnWatchStaffOpen = false;
    } else {
      state.rnWatchFocus = id;
      state.rnWatchStaffOpen = true;
    }
    renderRnWatch();
    if (state.rnWatchStaffOpen) {
      const box = $('rnWatchStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('rnYearQ')) $('rnYearQ').oninput = e => {
    state.rnYearQ = e.target.value || '';
    renderRnYear();
  };
  const onRnYearClick = e => {
    if (e.target.closest('[data-close-case]')) {
      if (state.staffCase && state.staffCase.kind === 'rnYear') state.staffCase = null;
      renderRnYear();
      return;
    }
    const mk = e.target.closest('[data-rn-year-case-k]');
    if (mk && state.staffCase && state.staffCase.kind === 'rnYear') {
      const key = mk.getAttribute('data-rn-year-case-k');
      state.staffCase = { ...state.staffCase, key, label: caseKeyLabel('rnYear', key) };
      renderRnYear();
      return;
    }
    const caseTh = e.target.closest('th[data-case-sort]');
    if (caseTh) {
      const key = caseTh.dataset.caseSort;
      if (state.caseSortKey === key) state.caseSortDir = state.caseSortDir === 'desc' ? 'asc' : 'desc';
      else { state.caseSortKey = key; state.caseSortDir = 'asc'; }
      renderRnYear();
      return;
    }
    const th = e.target.closest('th[data-sort]');
    if (th) {
      setStaffSort('rnYear', th.dataset.sort);
      renderRnYear();
      return;
    }
    const tr = e.target.closest('tr[data-name]');
    if (!tr || !tr.closest('tbody')) return;
    const office = tr.getAttribute('data-office') || '—';
    const name = tr.getAttribute('data-name') || '—';
    const td = e.target.closest('td.num-hit');
    const key = td && td.dataset.k ? td.dataset.k : 'ytd';
    state.staffCase = { kind: 'rnYear', office, name, key, label: caseKeyLabel('rnYear', key) };
    renderRnYear();
  };
  if ($('rnYearTbl')) $('rnYearTbl').onclick = onRnYearClick;
  if ($('rnYearCaseBox')) $('rnYearCaseBox').onclick = onRnYearClick;
  $('crabSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.crabGrain = g;
    $('crabSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderCrabImpact();
  };
  $('crabStaffBtn').onclick = () => {
    state.crabStaffOpen = !state.crabStaffOpen;
    renderCrabImpact();
  };
  $('crabMonthBars').onclick = e => {
    const col = e.target.closest('[data-crab-m]');
    if (!col) return;
    state.crabPick = Number(col.dataset.crabM);
    state.crabGrain = 'month';
    renderCrabImpact();
  };
  $('crabUnitTbl').onclick = e => {
    const openBtn = e.target.closest('[data-crab-open]');
    if (openBtn) {
      const id = openBtn.dataset.crabOpen;
      const open = new Set(state.crabOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.crabOpen = [...open];
      renderCrabImpact();
      return;
    }
    const monthTd = e.target.closest('[data-crab-months]');
    if (monthTd) {
      const id = monthTd.dataset.crabMonths;
      const open = new Set(state.crabMonthOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.crabMonthOpen = [...open];
      renderCrabImpact();
      return;
    }
    const row = e.target.closest('[data-crab-focus]');
    if (!row) return;
    state.crabFocus = row.dataset.crabFocus;
    renderCrabImpact();
  };
  $('revTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('rev', sortTh.dataset.tblSort);
      renderReviewAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-rev-open]');
    if (openBtn) {
      const id = openBtn.dataset.revOpen;
      const open = new Set(state.revOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.revOpen = [...open];
      renderReviewAnalysis();
      return;
    }
    const row = e.target.closest('[data-rev-focus]');
    if (!row) return;
    state.revFocus = row.dataset.revFocus;
    renderReviewAnalysis();
  };
  $('revStaffBtn').onclick = () => {
    state.revStaffOpen = !state.revStaffOpen;
    renderReviewAnalysis();
  };
  $('houseSeg').onclick = e => {
    const g = e.target.dataset.g; if (!g) return;
    state.houseGrain = g;
    $('houseSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
    renderHouseAnalysis();
  };
  $('houseTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) {
      setTblSort('house', sortTh.dataset.tblSort);
      renderHouseAnalysis();
      return;
    }
    const openBtn = e.target.closest('[data-house-open]');
    if (openBtn) {
      const id = openBtn.dataset.houseOpen;
      const open = new Set(state.houseOpen || []);
      if (open.has(id)) open.delete(id); else open.add(id);
      state.houseOpen = [...open];
      renderHouseAnalysis();
      return;
    }
    const row = e.target.closest('[data-house-focus]');
    if (!row) return;
    state.houseFocus = row.dataset.houseFocus;
    renderHouseAnalysis();
  };
  if ($('perfNameQ')) {
    $('perfNameQ').oninput = () => renderPerfHits();
    $('perfNameQ').onfocus = () => { if ($('perfNameQ').value.trim()) renderPerfHits(); };
  }
  if ($('perfNameHits')) {
    $('perfNameHits').onclick = e => {
      const btn = e.target.closest('[data-nat-person]');
      if (!btn) return;
      pickPerfPerson(btn.dataset.natPerson, btn.dataset.natOffice);
    };
  }
  document.addEventListener('click', e => {
    if (e.target.closest('.perf-search')) return;
    const hits = $('perfNameHits');
    if (hits) hits.classList.add('hidden');
  });
  function bindDashUi(kind) {
    const pfx = dashPrefix(kind);
    const redraw = () => renderLeaseDash(kind);
    const el = (id) => $d(kind, id);
    if (el('TrendSeg')) el('TrendSeg').onclick = e => {
      const g = e.target.dataset.g; if (!g) return;
      state[pfx + 'TrendGrain'] = g;
      el('TrendSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
      renderLeaseTrend(kind);
    };
    if (el('CmpSeg')) el('CmpSeg').onclick = e => {
      const g = e.target.dataset.g; if (!g) return;
      state[pfx + 'CmpGrain'] = g;
      el('CmpSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
      renderLeaseCmp(kind);
    };
    if (el('CmpSort')) el('CmpSort').onchange = e => {
      state[pfx + 'CmpSort'] = e.target.value;
      renderLeaseCmp(kind);
    };
    if (el('CmpTable')) el('CmpTable').onclick = e => {
      const sortTh = e.target.closest('th[data-tbl-sort]');
      if (sortTh) {
        const key = sortTh.dataset.tblSort;
        if (state[pfx + 'CmpSort'] === key) {
          state[pfx + 'CmpDir'] = (state[pfx + 'CmpDir'] || 'desc') === 'desc' ? 'asc' : 'desc';
        } else {
          state[pfx + 'CmpSort'] = key;
          state[pfx + 'CmpDir'] = (key === 'name' || key === 'owner') ? 'asc' : 'desc';
        }
        const sel = el('CmpSort');
        if (sel && [...sel.options].some(o => o.value === key)) sel.value = key;
        renderLeaseCmp(kind);
        return;
      }
      const btn = e.target.closest(`[data-${pfx}-unit]`);
      if (btn) {
        const id = btn.getAttribute(`data-${pfx}-unit`);
        const open = new Set(state[pfx + 'CmpOpen'] || []);
        if (open.has(id)) open.delete(id); else open.add(id);
        state[pfx + 'CmpOpen'] = [...open];
        renderLeaseCmp(kind);
        return;
      }
      const tr = e.target.closest(`tr[data-${pfx}-cmp-row]`);
      if (!tr) return;
      state[pfx + 'CmpFocus'] = tr.getAttribute(`data-${pfx}-cmp-row`);
      renderLeaseCmp(kind);
    };
    if (el('TypeStaffBtn')) el('TypeStaffBtn').onclick = () => {
      state[pfx + 'TypeStaffOpen'] = !state[pfx + 'TypeStaffOpen'];
      renderLeaseType(kind);
    };
    if (el('RevStaffBtn')) el('RevStaffBtn').onclick = () => {
      state[pfx + 'RevStaffOpen'] = !state[pfx + 'RevStaffOpen'];
      renderLeaseReview(kind);
    };
    if (el('TypeSeg')) el('TypeSeg').onclick = e => {
      const g = e.target.dataset.g; if (!g) return;
      state[pfx + 'TypeGrain'] = g;
      el('TypeSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
      renderLeaseType(kind);
    };
    if (el('TypeTable')) el('TypeTable').onclick = e => {
      const sortTh = e.target.closest('th[data-tbl-sort]');
      if (sortTh) { setTblSort(pfx + 'Type', sortTh.dataset.tblSort); renderLeaseType(kind); return; }
      const openBtn = e.target.closest(`[data-${pfx}-type-open]`);
      if (openBtn) {
        const id = openBtn.getAttribute(`data-${pfx}-type-open`);
        const open = new Set(state[pfx + 'TypeOpen'] || []);
        if (open.has(id)) open.delete(id); else open.add(id);
        state[pfx + 'TypeOpen'] = [...open];
        renderLeaseType(kind);
        return;
      }
      const row = e.target.closest(`[data-${pfx}-type-focus]`);
      if (!row) return;
      state[pfx + 'TypeFocus'] = row.getAttribute(`data-${pfx}-type-focus`);
      renderLeaseType(kind);
    };
    if (el('RevSeg')) el('RevSeg').onclick = e => {
      const g = e.target.dataset.g; if (!g) return;
      state[pfx + 'RevGrain'] = g;
      el('RevSeg').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.g === g));
      renderLeaseReview(kind);
    };
    if (el('RevTable')) el('RevTable').onclick = e => {
      const sortTh = e.target.closest('th[data-tbl-sort]');
      if (sortTh) { setTblSort(pfx + 'Rev', sortTh.dataset.tblSort); renderLeaseReview(kind); return; }
      const openBtn = e.target.closest(`[data-${pfx}-rev-open]`);
      if (openBtn) {
        const id = openBtn.getAttribute(`data-${pfx}-rev-open`);
        const open = new Set(state[pfx + 'RevOpen'] || []);
        if (open.has(id)) open.delete(id); else open.add(id);
        state[pfx + 'RevOpen'] = [...open];
        renderLeaseReview(kind);
        return;
      }
      const row = e.target.closest(`[data-${pfx}-rev-focus]`);
      if (!row) return;
      state[pfx + 'RevFocus'] = row.getAttribute(`data-${pfx}-rev-focus`);
      renderLeaseReview(kind);
    };
  }
  bindDashUi('lease');
  bindDashUi('weak');
  bindDashUi('new');
  if ($('arCtFilter')) $('arCtFilter').onchange = e => { state.arCt = e.target.value; renderArDash(); };
  if ($('arWatchCt')) $('arWatchCt').onchange = e => {
    state.arWatchCt = e.target.value || '轉租';
    renderArDash();
  };
  if ($('arStCt')) $('arStCt').onchange = e => {
    state.arStCt = e.target.value || '轉租';
    renderArDash();
  };
  if ($('arStSeg')) $('arStSeg').onclick = e => {
    const b = e.target.closest('[data-ar-sband]');
    if (!b) return;
    state.arStBand = b.getAttribute('data-ar-sband') || 'all';
    renderArDash();
  };
  if ($('arStaffBtn')) $('arStaffBtn').onclick = () => { state.arStaffOpen = !state.arStaffOpen; renderArDash(); };
  function arWatchSetBand(id) {
    const next = id || 'all';
    state.arWatchBand = (state.arWatchBand === next && next !== 'all') ? 'all' : next;
    renderArDash();
  }
  if ($('arWatchSeg')) $('arWatchSeg').onclick = e => {
    const b = e.target.closest('[data-ar-wband]');
    if (!b) return;
    state.arWatchBand = b.getAttribute('data-ar-wband') || 'all';
    renderArDash();
  };
  if ($('arWatchStaffBtn')) $('arWatchStaffBtn').onclick = () => {
    state.arWatchStaffOpen = !state.arWatchStaffOpen;
    renderArDash();
  };
  if ($('arWatchKpis')) $('arWatchKpis').onclick = e => {
    const b = e.target.closest('[data-ar-wband]');
    if (b) arWatchSetBand(b.getAttribute('data-ar-wband'));
  };
  if ($('arWatchBars')) $('arWatchBars').onclick = e => {
    const b = e.target.closest('[data-ar-wband]');
    if (b) arWatchSetBand(b.getAttribute('data-ar-wband'));
  };
  if ($('arWatchOffRank')) $('arWatchOffRank').onclick = e => {
    const hit = e.target.closest('[data-ar-watch-rank]');
    if (!hit) return;
    const id = hit.getAttribute('data-ar-watch-rank');
    if (id) {
      state.arWatchFocus = id;
      state.arWatchStaffOpen = true;
      renderArDash();
    }
  };
  if ($('arWatchStatTbl')) $('arWatchStatTbl').onclick = e => {
    const tr = e.target.closest('tr[data-ar-wband]');
    if (!tr) return;
    const next = tr.getAttribute('data-ar-wband') || 'all';
    const same = (state.arWatchBand || 'all') === next;
    if (same && state.arWatchStaffOpen) {
      state.arWatchStaffOpen = false;
    } else {
      state.arWatchBand = next;
      state.arWatchStaffOpen = true;
    }
    renderArDash();
    if (state.arWatchStaffOpen) {
      const box = $('arWatchStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('arWatchUnitTbl')) $('arWatchUnitTbl').onclick = e => {
    const btn = e.target.closest('[data-ar-watch-open]');
    if (btn) { arToggle('arWatchOpen', btn.getAttribute('data-ar-watch-open')); renderArDash(); return; }
    const hit = e.target.closest('.ar-hit');
    const tr = e.target.closest('tr[data-ar-watch-row]');
    if (!tr) return;
    state.arWatchFocus = tr.getAttribute('data-ar-watch-row');
    if (hit) {
      const bid = hit.getAttribute('data-ar-wband');
      if (bid) state.arWatchBand = bid;
      state.arWatchStaffOpen = true;
    }
    renderArDash();
  };
  if ($('arWatchStaffBox')) $('arWatchStaffBox').onclick = e => {
    if (e.target.closest('[data-ar-watch-close]')) {
      state.arWatchStaffOpen = false;
      renderArDash();
      return;
    }
    if (e.target.closest('[data-ar-watch-snap]')) {
      const panel = e.target.closest('#arWatchStaffBox') || $('arWatchStaffBox');
      snapBlock(panel, e.target.closest('button'));
    }
  };
  if ($('arAgAgent')) $('arAgAgent').onchange = e => {
    state.arAgAgent = e.target.value || '';
    state.arAgFocus = '全公司';
    renderArDash();
  };
  if ($('arAgCt')) $('arAgCt').onchange = e => {
    state.arAgCt = e.target.value || '轉租';
    state.arAgAgent = '';
    state.arAgFocus = '全公司';
    renderArDash();
  };
  function arAgSetBand(id) {
    const next = id || 'all';
    state.arAgBand = (state.arAgBand === next && next !== 'all') ? 'all' : next;
    if (state.arAgBand !== 'all') state.arAgMarkTot = false;
    renderArDash();
  }
  if ($('arAgSeg')) $('arAgSeg').onclick = e => {
    const b = e.target.closest('[data-ar-ag-band]');
    if (!b) return;
    state.arAgBand = b.getAttribute('data-ar-ag-band') || 'all';
    if (state.arAgBand !== 'all') state.arAgMarkTot = false;
    else state.arAgMarkTot = false;
    renderArDash();
  };
  if ($('arAgStaffBtn')) $('arAgStaffBtn').onclick = () => {
    state.arAgStaffOpen = !state.arAgStaffOpen;
    if (!state.arAgStaffOpen) {
      state.arAgCaseQ = '';
      state.arAgTn = '';
    }
    renderArDash();
  };
  if ($('arAgKpis')) $('arAgKpis').onclick = e => {
    const b = e.target.closest('[data-ar-ag-band]');
    if (b) arAgSetBand(b.getAttribute('data-ar-ag-band'));
  };
  if ($('arAgBars')) $('arAgBars').onclick = e => {
    const b = e.target.closest('[data-ar-ag-band]');
    if (b) arAgSetBand(b.getAttribute('data-ar-ag-band'));
  };
  if ($('arAgOffRank')) $('arAgOffRank').onclick = e => {
    const hit = e.target.closest('[data-ar-ag-tn]');
    if (!hit) return;
    const tn = hit.getAttribute('data-ar-ag-tn') || '';
    state.arAgTn = tn;
    state.arAgCaseQ = tn;
    state.arAgStaffOpen = true;
    renderArDash();
    const box = $('arAgStaffBox');
    if (box) box.scrollIntoView({ block: 'nearest' });
  };
  if ($('arAgStatTbl')) $('arAgStatTbl').onclick = e => {
    const tot = e.target.closest('tr[data-ar-ag-tot]');
    const tr = tot || e.target.closest('tr[data-ar-ag-band]');
    if (!tr) return;
    const next = tot ? 'all' : (tr.getAttribute('data-ar-ag-band') || 'all');
    const same = tot
      ? ((state.arAgBand || 'all') === 'all' && !!state.arAgMarkTot)
      : ((state.arAgBand || 'all') === next && !state.arAgMarkTot);
    if (same && state.arAgStaffOpen) {
      state.arAgStaffOpen = false;
    } else {
      state.arAgBand = next;
      state.arAgMarkTot = !!tot;
      state.arAgStaffOpen = true;
    }
    renderArDash();
    if (state.arAgStaffOpen) {
      const box = $('arAgStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('arAgUnitTbl')) $('arAgUnitTbl').onclick = e => {
    const tr = e.target.closest('tr[data-ar-ag-tn]');
    if (!tr) return;
    const tn = tr.getAttribute('data-ar-ag-tn') || '';
    const hit = e.target.closest('.ar-hit');
    const same = state.arAgTn === tn && !hit;
    if (same) {
      state.arAgTn = '';
      state.arAgCaseQ = '';
    } else {
      state.arAgTn = tn;
      state.arAgCaseQ = tn;
      state.arAgStaffOpen = true;
      if (hit) {
        const bid = hit.getAttribute('data-ar-ag-band');
        if (bid) {
          state.arAgBand = bid;
          state.arAgMarkTot = false;
        }
      }
    }
    renderArDash();
    if (!same) {
      const box = $('arAgStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('arAgStaffBox')) {
    $('arAgStaffBox').onclick = e => {
      if (e.target.closest('[data-ar-ag-close]')) {
        state.arAgStaffOpen = false;
        state.arAgCaseQ = '';
        state.arAgTn = '';
        renderArDash();
        return;
      }
      if (e.target.closest('[data-ar-ag-snap]')) {
        const panel = e.target.closest('#arAgStaffBox') || $('arAgStaffBox');
        snapBlock(panel, e.target.closest('button'));
      }
    };
    $('arAgStaffBox').addEventListener('input', e => {
      const inp = e.target.closest('[data-ar-ag-q]');
      if (!inp) return;
      state.arAgCaseQ = inp.value;
      const box = $('arAgStaffBox');
      const scroll = box && box.querySelector('.staff-case-scroll');
      const nEl = box && box.querySelector('[data-ar-ag-n]');
      const ctLab = state.arAgCt || '轉租';
      const agent = state.arAgAgent || '';
      const band = state.arAgBand || 'all';
      const pool = arPickRows(ctLab, 'all').filter(r => String(r.agent || '—') === agent);
      const offices = unitOfficeSet(state.arAgFocus || '全公司');
      const uniq = pool.filter(r => arKeepOffice(offices, r));
      const scoped = band === 'all' ? uniq : uniq.filter(r => arAgeBand(r.days) === band);
      const shown = arCaseFilterRows(scoped, state.arAgCaseQ);
      if (scroll) scroll.innerHTML = arCaseRowsHtml(scoped, state.arAgCaseQ);
      if (nEl) nEl.textContent = fmt(shown.length);
    });
  }
  function arToggle(setKey, id) {
    const open = new Set(state[setKey] || []);
    if (open.has(id)) open.delete(id); else open.add(id);
    state[setKey] = [...open];
  }
  if ($('arAgeTable')) $('arAgeTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) { setTblSort('arAge', sortTh.dataset.tblSort); renderArDash(); return; }
    const btn = e.target.closest('[data-ar-age-open]');
    if (btn) { arToggle('arAgeOpen', btn.getAttribute('data-ar-age-open')); renderArDash(); return; }
    const hit = e.target.closest('.ar-hit');
    const tr = e.target.closest('tr[data-ar-age-row]');
    if (!tr) return;
    const id = tr.getAttribute('data-ar-age-row');
    state.arAgeFocus = id;
    state.arStFocus = id;
    if (hit) state.arStaffOpen = true;
    renderArDash();
  };
  if ($('arStTable')) $('arStTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) { setTblSort('arSt', sortTh.dataset.tblSort); renderArDash(); return; }
    const btn = e.target.closest('[data-ar-st-open]');
    if (btn) { arToggle('arStOpen', btn.getAttribute('data-ar-st-open')); renderArDash(); return; }
    const hit = e.target.closest('.ar-hit');
    const tr = e.target.closest('tr[data-ar-st-row]');
    if (!tr) return;
    const id = tr.getAttribute('data-ar-st-row');
    state.arStFocus = id;
    state.arAgeFocus = id;
    if (hit) state.arStaffOpen = true;
    renderArDash();
  };
  if ($('arDebtCt')) $('arDebtCt').onchange = e => {
    state.arDebtCt = e.target.value || '轉租';
    state.arDebtOff = 'all';
    renderArDash();
  };
  if ($('arDebtOff')) $('arDebtOff').onchange = e => {
    state.arDebtOff = e.target.value || 'all';
    renderArDash();
  };
  if ($('arDebtBand')) $('arDebtBand').onchange = e => {
    state.arDebtBand = e.target.value || 'all';
    renderArDash();
  };
  if ($('arDebtStaffBtn')) $('arDebtStaffBtn').onclick = () => {
    state.arDebtStaffOpen = !state.arDebtStaffOpen;
    if (!state.arDebtStaffOpen) {
      state.arDebtTn = '';
      state.arDebtAddr = '';
      state.arDebtCaseQ = '';
    }
    renderArDash();
  };
  if ($('arDebtOffTbl')) $('arDebtOffTbl').onclick = e => {
    const tr = e.target.closest('tr[data-ar-debt-off]');
    if (!tr) return;
    const id = tr.getAttribute('data-ar-debt-off') || 'all';
    state.arDebtOff = (id !== 'all' && state.arDebtOff === id) ? 'all' : id;
    renderArDash();
  };
  if ($('arDebtTop')) $('arDebtTop').onclick = e => {
    const hit = e.target.closest('[data-ar-agent]');
    if (!hit) return;
    arOpenStaff(hit.getAttribute('data-ar-agent'), hit.getAttribute('data-ar-office'), 'total', '欠款大戶');
  };
  if ($('arDebtorTable')) $('arDebtorTable').onclick = e => {
    const sortTh = e.target.closest('th[data-tbl-sort]');
    if (sortTh) { setTblSort('arDebtor', sortTh.dataset.tblSort); renderArDash(); return; }
    const tr = e.target.closest('tr[data-ar-debt-tn]');
    if (!tr) return;
    const tn = tr.getAttribute('data-ar-debt-tn') || '';
    const addr = tr.getAttribute('data-ar-debt-addr') || '';
    const same = state.arDebtTn === tn && state.arDebtAddr === addr;
    if (same) {
      state.arDebtTn = '';
      state.arDebtAddr = '';
      state.arDebtCaseQ = '';
    } else {
      state.arDebtTn = tn;
      state.arDebtAddr = addr;
      state.arDebtCaseQ = tn;
      state.arDebtStaffOpen = true;
    }
    renderArDash();
    if (!same) {
      const box = $('arDebtStaffBox');
      if (box) box.scrollIntoView({ block: 'nearest' });
    }
  };
  if ($('arDebtStaffBox')) {
    $('arDebtStaffBox').onclick = e => {
      if (e.target.closest('[data-ar-debt-close]')) {
        state.arDebtStaffOpen = false;
        state.arDebtTn = '';
        state.arDebtAddr = '';
        state.arDebtCaseQ = '';
        renderArDash();
        return;
      }
      if (e.target.closest('[data-ar-debt-snap]')) {
        snapBlock($('arDebtStaffBox'), e.target.closest('button'));
      }
    };
    $('arDebtStaffBox').addEventListener('input', e => {
      const inp = e.target.closest('[data-ar-debt-q]');
      if (!inp) return;
      state.arDebtCaseQ = inp.value;
      const box = $('arDebtStaffBox');
      const scroll = box && box.querySelector('.staff-case-scroll');
      const nEl = box && box.querySelector('[data-ar-debt-n]');
      const ctLab = state.arDebtCt || '轉租';
      const band = state.arDebtBand || 'all';
      const offNow = state.arDebtOff || 'all';
      const pool = arPickRows(ctLab, 'all');
      const rows = pool.filter(r => {
        if (offNow !== 'all' && r.office !== offNow) return false;
        if (band !== 'all' && arAgeBand(r.days) !== band) return false;
        return true;
      });
      const shown = arCaseFilterRows(rows, state.arDebtCaseQ);
      if (scroll) scroll.innerHTML = arCaseRowsHtml(rows, state.arDebtCaseQ);
      if (nEl) nEl.textContent = fmt(shown.length);
    });
  }
  $('btnQuery').onclick = () => { state.page = 1; renderAll(); };
  function dashApiBases() {
    const here = location.origin;
    if (/:8765|:8768/.test(here)) return [here];
    return [here, 'http://127.0.0.1:8765'];
  }
  function skyfunPullSnippet() {
    return "(function(){var a=['http://127.0.0.1:8765/skyfun-pull.js'];(function n(i){if(i>=a.length)return;fetch(a[i]+'?t='+Date.now()).then(function(r){if(!r.ok)throw 0;return r.text()}).then(function(t){eval(t)}).catch(function(){n(i+1)})})(0)})();";
  }
  async function dashApi(path, opts) {
    const o = opts || {};
    let last = null;
    const bases = dashApiBases();
    for (let i = 0; i < bases.length; i++) {
      try {
        const res = await fetch(bases[i] + path, o);
        if (res.status !== 404) return res;
        last = new Error('找不到更新服務');
      } catch (err) { last = err; }
    }
    throw last || new Error('儀表板服務未開啟');
  }
  function fmtWait(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + ' 秒';
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m < 60) return r ? (m + ' 分 ' + r + ' 秒') : (m + ' 分鐘');
    const h = Math.floor(m / 60);
    const mm = m % 60;
    return mm ? (h + ' 小時 ' + mm + ' 分') : (h + ' 小時');
  }
  function showUpdateProg(job, t0) {
    const box = $('updateProg');
    if (!box) return;
    const pct = Math.max(0, Math.min(99, Number(job && job.pct) || 0));
    const stage = (job && job.stage) || '';
    const start = t0 || (job && job.requestedAt ? Date.parse(job.requestedAt) : Date.now());
    const elapsed = Date.now() - (start || Date.now());
    const liveAt = Date.parse((window.SKYFUN_PERF && window.SKYFUN_PERF.fetchedAt) || '') || 0;
    const dataIn = !!(liveAt && start && liveAt + 5000 >= start);
    let waiting = !stage || stage === 'waiting' || pct < 2;
    if (dataIn && waiting) waiting = false;
    let etaTxt = '';
    if (dataIn && (!stage || stage === 'waiting' || pct < 2)) {
      etaTxt = '。續約與契約已寫入本機，正在收尾（催收／標記完成）。請不要重整星鴻頁，以免重跑';
    } else if (waiting) {
      etaTxt = elapsed > 12000
        ? '。星鴻還沒連上本機。請用 Chrome 打開已登入的星鴻合約頁 → chrome://extensions 重新載入「社宅儀表板星鴻擷取」→ 再重整星鴻頁'
        : '。還沒開始抓；開始後大約 8–15 分鐘';
    } else if (pct >= 6) {
      const remain = elapsed * (100 - pct) / pct;
      etaTxt = '，預估還要約 ' + fmtWait(remain);
    } else {
      etaTxt = '。已開始抓取，續約改為按年下載';
    }
    box.hidden = false;
    box.classList.remove('hidden');
    box.classList.toggle('wait', waiting);
    if ($('updateProgLabel')) {
      $('updateProgLabel').textContent = (dataIn && waiting === false && (!job || !job.label || job.label === '等待星鴻開始擷取'))
        ? '資料已寫入，正在收尾'
        : ((job && job.label) || (waiting ? '等待星鴻開始擷取' : '更新中'));
    }
    if ($('updateProgPct')) $('updateProgPct').textContent = waiting ? '準備中' : ((dataIn && pct < 2) ? '收尾中' : (pct + '%'));
    if ($('updateProgFill')) $('updateProgFill').style.width = (waiting ? 28 : pct) + '%';
    if ($('updateProgSub')) {
      const detail = (job && job.detail) || '';
      $('updateProgSub').textContent = (detail ? detail + '。' : '') + '已過 ' + fmtWait(elapsed) + etaTxt + '。請保持星鴻分頁已登入。';
    }
  }
  function hideUpdateProg() {
    const box = $('updateProg');
    if (!box) return;
    box.hidden = true;
    box.classList.add('hidden');
    box.classList.remove('wait');
  }
  async function runDashUpdate() {
    const btn = $('btnUpdate');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = '更新中…';
    const t0 = Date.now();
    showUpdateProg({ stage: 'waiting', label: '等待星鴻開始擷取', pct: 0, detail: '還沒開始抓資料' }, t0);
    toast('正在重抓契約、續約、催收、員工與業績預估…請保持星鴻已登入', 4000);
    try {
      try { await navigator.clipboard.writeText(skyfunPullSnippet()); } catch (_) {}
      try { window.open('https://skyfunsystem.com/Contrat/Contrat_Index', 'skyfunDashSync'); } catch (_) {}
      const startRes = await dashApi('/api/skyfun-refresh', { method: 'POST' });
      const ct = (startRes.headers.get('content-type') || '');
      if (!ct.includes('json')) throw new Error('本機更新服務不是最新版，請改用「啟動儀表板.bat」開啟 http://127.0.0.1:8765/');
      const start = await startRes.json();
      if (!startRes.ok || !start.ok) throw new Error((start && start.error) || '無法啟動星鴻擷取');
      const jobId = start.id;
      const deadline = t0 + 3600000;
      let job = null;
      let warned = false;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 1500));
        const stRes = await dashApi('/api/skyfun-job', { cache: 'no-store' });
        job = await stRes.json();
        showUpdateProg(job || {}, t0);
        if (job && job.id === jobId && job.done) break;
        if (!warned && Date.now() - t0 > 12000 && job && job.pull && !job.done && (!job.stage || job.stage === 'waiting')) {
          warned = true;
          toast('星鴻尚未開始傳資料。請到已登入的星鴻分頁按 Ctrl+Shift+I（不要按 F12），切到 Console 貼上後 Enter（指令已複製）', 9000);
        }
      }
      if (!job || job.id !== jobId || !job.done) {
        throw new Error('等待星鴻資料逾時。請先登入星鴻；必要時在星鴻分頁按 Ctrl+Shift+I，Console 貼上已複製的擷取指令');
      }
      if (job.jobOk === false) throw new Error(job.error || '星鴻擷取失敗');
      toast('已從星鴻重抓 ' + (job.n || '') + ' 筆，重新載入畫面');
      const url = new URL(location.href);
      url.searchParams.set('v', String(Date.now()));
      location.replace(url.toString());
    } catch (err) {
      hideUpdateProg();
      toast((err && err.message) || '更新失敗。請先登入星鴻合約頁，並用「啟動儀表板.bat」開啟本機服務', 6000);
      if (btn) { btn.disabled = false; btn.textContent = prev; }
    }
  }
  if ($('btnUpdate')) $('btnUpdate').onclick = runDashUpdate;
  (async function watchUpdateProg() {
    let sawPull = false;
    for (;;) {
      await new Promise(r => setTimeout(r, 1500));
      const btn = $('btnUpdate');
      if (btn && btn.disabled) continue;
      try {
        const stRes = await dashApi('/api/skyfun-job', { cache: 'no-store' });
        const job = await stRes.json();
        if (job && job.pull && !job.done) {
          sawPull = true;
          showUpdateProg(job);
        } else if (sawPull && job && job.done) {
          sawPull = false;
          hideUpdateProg();
          if (job.jobOk !== false) location.reload();
        } else if (!sawPull) hideUpdateProg();
      } catch (_) {}
    }
  })();
  renderAll();
})();
