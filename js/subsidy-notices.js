/**
 * T-159 行政專區：三百億退件通知
 * - 呼叫 Worker skyfun-toolbox-api 的 GET /api/subsidy-notices（Bearer 工具箱登入 token）；?county= ?type=fix|rejection ?sample=1
 * - proxy 另查行政專區權限，403 顯示無權限訊息
 * - 類型只有「退件通知」「補件通知」；前端與後端（functions/api/subsidy-notices.js filterNotices）同一套過濾
 * - 全部用 createElement／textContent 建 DOM，不以 HTML 字串插入資料
 */
(function () {
  'use strict';

  /* 獨立 Worker skyfun-toolbox-api（測試站與正式站統一走 Worker） */
  const API = String(window.SKYFUN_TOOLBOX_API_BASE || 'https://skyfun-toolbox-api.dahwork123.workers.dev').replace(/\/$/, '') + '/api/subsidy-notices';
  const NOTICE_TYPES = ['退件通知', '補件通知'];
  const DONE_STATUS = '已完成申請';
  const UNKNOWN = '未知';
  /** 類型篩選：代碼 → 中文（與 proxy TYPE_ALIASES 一致） */
  const TYPE_FILTERS = [
    { code: '', label: '全部' },
    { code: 'fix', label: '補件通知' },
    { code: 'rejection', label: '退件通知' }
  ];
  const FORBIDDEN_MSG = '無權限檢視（僅行政專區人員）';
  const EMPTY_MSG = '目前沒有待處理的退件／補件通知';
  const EMPTY_LIVE_NOTE = '郵件掃描服務已上線，尚無資料或尚未同步';
  const BANNER_SAMPLE = '目前顯示範例資料（非即時）';
  const BANNER_MOCK = '目前為測試範例資料，待郵件掃描服務上線後自動切換即時資料';
  const COUNTY_ORDER = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '基隆市', '新竹市', '嘉義市', '新竹縣', '苗栗縣',
    '彰化縣', '南投縣', '雲林縣', '嘉義縣', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '澎湖縣', '金門縣', '連江縣'];

  /* ---------- 純函式（可單元測試） ---------- */

  /** 縣市名統一用「臺」 */
  function normCounty(v) {
    return String(v == null ? '' : v).trim().replace(/台/g, '臺');
  }

  /** 是否仍有待處理：有 has_pending_fix（布林）以它為準；否則 fix_failed === true 才算有待處理 */
  function pendingOf(item) {
    if (item && typeof item.has_pending_fix === 'boolean') return item.has_pending_fix;
    return !!(item && item.fix_failed === true);
  }

  /** 類型代碼（fix／rejection）→ 中文；其他回空字串（＝全部） */
  function typeLabelOf(code) {
    for (let i = 0; i < TYPE_FILTERS.length; i++) {
      if (TYPE_FILTERS[i].code && TYPE_FILTERS[i].code === code) return TYPE_FILTERS[i].label;
    }
    return '';
  }

  /**
   * 只留退件通知／補件通知，排除「已完成申請且無待處理」；
   * county 有值時只留該縣市（台／臺同一）；typeCode（fix／rejection）有值時只留該類型
   */
  function filterItems(items, county, typeCode) {
    const want = county ? normCounty(county) : '';
    const wantType = typeLabelOf(typeCode);
    return (Array.isArray(items) ? items : []).filter(function (it) {
      if (!it || typeof it !== 'object') return false;
      const t = String(it.type || '').trim();
      if (NOTICE_TYPES.indexOf(t) < 0) return false;
      if (wantType && t !== wantType) return false;
      if (String(it.status || '').trim() === DONE_STATUS && !pendingOf(it)) return false;
      if (want && normCounty(it.county) !== want) return false;
      return true;
    });
  }

  /** 各縣市件數（以過濾後資料計數）→ [{ county, count }]，依 22 縣市順序，其他排最後 */
  function countByCounty(items, typeCode) {
    const map = {};
    filterItems(items, '', typeCode).forEach(function (it) {
      const c = normCounty(it.county) || UNKNOWN;
      map[c] = (map[c] || 0) + 1;
    });
    return Object.keys(map).sort(function (a, b) {
      const ia = COUNTY_ORDER.indexOf(a); const ib = COUNTY_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'zh-Hant');
    }).map(function (c) { return { county: c, count: map[c] }; });
  }

  /** 補件結果三態 */
  function fixLabel(v) {
    if (v === true) return '不合格';
    if (v === false) return '合格';
    return UNKNOWN;
  }

  /** ISO → 台北時間 YYYY/MM/DD HH:mm（臺灣無日光節約，固定 +8）；無或無效回「未知」 */
  function fmtTaipei(iso) {
    if (!iso) return UNKNOWN;
    const t = Date.parse(String(iso));
    if (!Number.isFinite(t)) return UNKNOWN;
    const d = new Date(t + 8 * 3600 * 1000);
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + '/' + p(d.getUTCMonth() + 1) + '/' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }

  /** 只允許 http:// 或 https:// 連結，其他回空字串（不顯示） */
  function safeLink(v) {
    const s = String(v == null ? '' : v).trim();
    if (!/^https?:\/\//i.test(s)) return '';
    try {
      const u = new URL(s);
      return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
    } catch (e) {
      return '';
    }
  }

  /** 組查詢網址：county（台→臺）、type 只帶白名單代碼、sample 為 true 帶 sample=1 */
  function buildUrl(county, typeCode, sample) {
    const q = [];
    const c = normCounty(county);
    if (c) q.push('county=' + encodeURIComponent(c));
    if (typeLabelOf(typeCode)) q.push('type=' + encodeURIComponent(typeCode));
    if (sample) q.push('sample=1');
    return q.length ? API + '?' + q.join('&') : API;
  }

  /** 最後同步時間：優先 last_synced_at，否則 generated_at */
  function syncedAtOf(data) {
    if (!data) return null;
    return data.last_synced_at != null && data.last_synced_at !== '' ? data.last_synced_at : (data.generated_at || null);
  }

  /* ---------- 畫面 ---------- */

  const state = { county: '', type: '', sample: false, counts: [], countsKey: null, loading: false, seq: 0 };

  function filterKey() { return state.type + '|' + (state.sample ? '1' : '0'); }

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }

  function getToken() {
    try {
      const a = window.skyfunAuth;
      return (a && typeof a.getToken === 'function' && a.getToken()) || '';
    } catch (e) {
      return '';
    }
  }

  function setMsg(text, isError) {
    const m = $('sn-msg');
    if (!m) return;
    m.textContent = text || '';
    m.hidden = !text;
    m.classList.toggle('sn-msg--error', !!isError);
  }

  function renderChips() {
    const box = $('sn-county-chips');
    if (!box) return;
    box.textContent = '';
    const total = state.counts.reduce(function (s, x) { return s + x.count; }, 0);
    const mk = function (county, label, count) {
      const b = el('button', 'sn-chip' + (state.county === county ? ' is-active' : ''));
      b.type = 'button';
      b.setAttribute('data-county', county);
      b.setAttribute('aria-pressed', state.county === county ? 'true' : 'false');
      b.appendChild(el('span', 'sn-chip-label', label));
      b.appendChild(el('span', 'sn-chip-badge', count));
      b.addEventListener('click', function () { selectCounty(county); });
      return b;
    };
    box.appendChild(mk('', '全部縣市', total));
    state.counts.forEach(function (x) { box.appendChild(mk(x.county, x.county, x.count)); });
  }

  function renderTypeChips() {
    const box = $('sn-type-chips');
    if (!box) return;
    box.textContent = '';
    TYPE_FILTERS.forEach(function (f) {
      const on = state.type === f.code;
      const b = el('button', 'sn-chip sn-type-chip' + (on ? ' is-active' : ''), f.label);
      b.type = 'button';
      b.setAttribute('data-type', f.code);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.addEventListener('click', function () { selectType(f.code); });
      box.appendChild(b);
    });
  }

  function renderSampleToggle() {
    const cb = $('sn-sample-toggle');
    if (cb) cb.checked = !!state.sample;
  }

  function field(dl, label, value, cls) {
    const row = el('div', 'sn-row');
    row.appendChild(el('dt', 'sn-k', label));
    const dd = el('dd', 'sn-v' + (cls ? ' ' + cls : ''), value);
    row.appendChild(dd);
    dl.appendChild(row);
    return dd;
  }

  function renderCard(it) {
    const card = el('article', 'sn-card');
    card.setAttribute('data-case', String(it.case_no || ''));
    const head = el('div', 'sn-card-head');
    head.appendChild(el('span', 'sn-type sn-type--' + (it.type === '退件通知' ? 'reject' : 'fix'), it.type || UNKNOWN));
    head.appendChild(el('span', 'sn-county', normCounty(it.county) || UNKNOWN));
    card.appendChild(head);
    const dl = el('dl', 'sn-dl');
    field(dl, '案件編號', it.case_no || UNKNOWN, 'sn-case');
    field(dl, '申請人', it.applicant_name || UNKNOWN, 'sn-name');
    const fx = fixLabel(it.fix_failed);
    field(dl, '補件結果', fx, 'sn-fix sn-fix--' + (it.fix_failed === true ? 'bad' : it.fix_failed === false ? 'ok' : 'unknown'));
    const reason = String(it.reason == null ? '' : it.reason).trim();
    field(dl, '不合格原因', reason || UNKNOWN, 'sn-reason');
    const contact = String(it.contact == null ? '' : it.contact).trim();
    field(dl, '聯絡資訊', contact || UNKNOWN, 'sn-contact');
    field(dl, '縣市', normCounty(it.county) || UNKNOWN, 'sn-county-v');
    field(dl, '通知類型', it.type || UNKNOWN, 'sn-type-v');
    field(dl, '收信時間', fmtTaipei(it.received_at), 'sn-time');
    const href = safeLink(it.link);
    const linkDd = field(dl, '原文連結', href ? '' : '無', 'sn-link');
    if (href) {
      const a = el('a', 'sn-link-a', '開啟原文 ↗');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      linkDd.appendChild(a);
    }
    card.appendChild(dl);
    return card;
  }

  function renderList(items, data) {
    const list = $('sn-list');
    if (!list) return;
    list.textContent = '';
    if (!items.length) {
      const box = el('div', 'sn-empty');
      box.appendChild(el('p', 'sn-empty-title', EMPTY_MSG));
      if (data && data.mock === false) box.appendChild(el('p', 'sn-empty-note', EMPTY_LIVE_NOTE));
      list.appendChild(box);
      return;
    }
    items.forEach(function (it) { list.appendChild(renderCard(it)); });
  }

  function renderMeta(data) {
    const s = $('sn-synced');
    if (s) s.textContent = '最後同步：' + fmtTaipei(syncedAtOf(data));
    const b = $('sn-mock-banner');
    if (b) {
      const mock = !!(data && data.mock === true);
      b.hidden = !mock;
      if (mock) b.textContent = (state.sample || data.sample === true) ? BANNER_SAMPLE : BANNER_MOCK;
    }
  }

  async function fetchJson(url, token) {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store'
    });
    const data = await res.json().catch(function () { return null; });
    return { res: res, data: data };
  }

  async function load() {
    const token = getToken();
    const list = $('sn-list');
    if (!token) {
      if (list) list.textContent = '';
      setMsg('請先登入工具箱', true);
      return null;
    }
    const seq = ++state.seq;
    const county = state.county;
    const type = state.type;
    const sample = state.sample;
    const key = filterKey();
    state.loading = true;
    setMsg('載入中…', false);
    let data = null;
    try {
      const r = await fetchJson(buildUrl(county, type, sample), token);
      const res = r.res;
      data = r.data;
      if (seq !== state.seq) return null;
      if (res.status === 401) { setMsg('請先登入工具箱', true); if (list) list.textContent = ''; return null; }
      if (res.status === 403) { setMsg((data && data.error) || FORBIDDEN_MSG, true); if (list) list.textContent = ''; return null; }
      if (!res.ok || !data || data.ok !== true) {
        setMsg((data && data.error) || ('載入失敗（HTTP ' + res.status + '）'), true);
        return null;
      }
    } catch (e) {
      if (seq !== state.seq) return null;
      setMsg('連線失敗，請稍後再試', true);
      return null;
    } finally {
      if (seq === state.seq) state.loading = false;
    }
    const items = filterItems(data.items, county, type);
    /* 「全部縣市」查詢時更新徽章件數；選單一縣市時保留全部的計數（類型／範例切換後計數過期 → 另查一次全部） */
    if (!county) {
      state.counts = countByCounty(data.items, type);
      state.countsKey = key;
    } else if (state.countsKey !== key) {
      try {
        const all = await fetchJson(buildUrl('', type, sample), token);
        if (seq !== state.seq) return null;
        if (all.res.ok && all.data && all.data.ok === true) {
          state.counts = countByCounty(all.data.items, type);
          state.countsKey = key;
        }
      } catch (e) { /* 計數失敗不影響列表 */ }
    }
    setMsg('', false);
    renderMeta(data);
    renderChips();
    renderTypeChips();
    renderList(items, data);
    return items;
  }

  function selectCounty(county) {
    state.county = normCounty(county);
    renderChips();
    return load();
  }

  function selectType(code) {
    state.type = typeLabelOf(code) ? code : '';
    renderTypeChips();
    return load();
  }

  function setSample(on) {
    state.sample = !!on;
    renderSampleToggle();
    return load();
  }

  let bound = false;
  function mount() {
    if (!bound) {
      bound = true;
      const r = $('sn-refresh');
      if (r) r.addEventListener('click', function () { load(); });
      const cb = $('sn-sample-toggle');
      if (cb) cb.addEventListener('change', function () { setSample(cb.checked); });
    }
    renderChips();
    renderTypeChips();
    renderSampleToggle();
    return load();
  }

  window.SubsidyNotices = {
    mount: mount,
    load: load,
    selectCounty: selectCounty,
    selectType: selectType,
    setSample: setSample,
    filterItems: filterItems,
    typeLabelOf: typeLabelOf,
    syncedAtOf: syncedAtOf,
    pendingOf: pendingOf,
    normCounty: normCounty,
    countByCounty: countByCounty,
    fixLabel: fixLabel,
    fmtTaipei: fmtTaipei,
    safeLink: safeLink,
    buildUrl: buildUrl,
    _state: state
  };
})();
