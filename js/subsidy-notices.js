/**
 * T-159 行政專區：三百億退件通知
 * - 呼叫 Worker skyfun-toolbox-api 的 GET /api/subsidy-notices（Bearer 工具箱登入 token）；?county= ?type=fix|rejection ?sample=1
 * - proxy 另查行政專區權限，403 顯示無權限訊息
 * - 類型只有「退件通知」「補件通知」；前端與後端（Worker subsidy-notices.js filterNotices）同一套過濾
 * - 補件通知若補件結果未知（fix_failed 不是 true／false）不顯示；退件通知不受此限
 * - 全部用 createElement／textContent 建 DOM，不以 HTML 字串插入資料
 */
(function () {
  'use strict';

  /* 獨立 Worker skyfun-toolbox-api（測試站與正式站統一走 Worker）。
   * T-203：租屋地址 rent_address 由共用 Worker 自己從 D1（subsidy_mail_db）只讀帶出，前端不另外呼叫其他服務。
   * window.SKYFUN_TOOLBOX_API_BASE 仍可覆寫。 */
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

  /** 補件通知但補件結果未知：fix_failed 不是 true／false。退件通知即使未知仍保留。 */
  function isUnknownFixNotice(it) {
    if (!it || typeof it !== 'object') return false;
    if (String(it.type || '').trim() !== '補件通知') return false;
    return it.fix_failed !== true && it.fix_failed !== false;
  }

  /**
   * 只留退件通知／補件通知，排除「已完成申請且無待處理」與「補件結果未知」的補件通知；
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
      if (isUnknownFixNotice(it)) return false;
      if (String(it.status || '').trim() === DONE_STATUS && !pendingOf(it)) return false;
      if (want && normCounty(it.county) !== want) return false;
      return true;
    });
  }

  /** 類型件數（以過濾後有效項目計數；county 有值時只算該縣市）→ { all, fix, rejection } */
  function countByType(items, county) {
    const valid = filterItems(items, county, '');
    const out = { all: valid.length, fix: 0, rejection: 0 };
    valid.forEach(function (it) {
      if (it.type === '補件通知') out.fix += 1;
      else if (it.type === '退件通知') out.rejection += 1;
    });
    return out;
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

  /** 租屋地址（共用 Worker 補的 rent_address）：去前後空白；沒有欄位／空值回「—」 */
  function rentAddressOf(item) {
    const v = item && typeof item === 'object' ? item.rent_address : null;
    const s = v == null ? '' : String(v).trim();
    return s || '—';
  }

  /** T-206 不合格原因清理（防呆；與 subsidy-mail-scan cleanReason 同規則）：
   * 從第一個「如有疑問」（或舊格式「如有問題」）起連同前面緊鄰的標點／空白截掉；
   * 換行轉空白、去頭尾空白與結尾殘留標點；空 → null；上限 800 字 */
  function cleanReason(v) {
    if (v === null || v === undefined) return null;
    let r = String(v)
      .replace(/[\s，,。.；;、]*如有疑問[\s\S]*$/, '')
      .replace(/[\s，,。.；;、]*如有問題[\s\S]*$/, '')
      .replace(/\s*[\r\n]+\s*/g, ' ')
      .trim()
      .replace(/[，,。；;、\s]+$/, '');
    if (!r) return null;
    if (r.length > 800) r = r.slice(0, 800);
    return r;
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

  const state = { county: '', type: '', sample: false, counts: [], typeCounts: { all: 0, fix: 0, rejection: 0 }, countsKey: null, loading: false, seq: 0 };

  function filterKey() { return state.county + '|' + state.type + '|' + (state.sample ? '1' : '0'); }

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
    const tc = state.typeCounts || { all: 0, fix: 0, rejection: 0 };
    TYPE_FILTERS.forEach(function (f) {
      const on = state.type === f.code;
      const n = f.code === 'fix' ? tc.fix : f.code === 'rejection' ? tc.rejection : tc.all;
      const b = el('button', 'sn-chip sn-type-chip' + (on ? ' is-active' : ''));
      b.type = 'button';
      b.setAttribute('data-type', f.code);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.appendChild(el('span', 'sn-chip-label', f.label));
      b.appendChild(el('span', 'sn-chip-badge', n));
      b.addEventListener('click', function () { selectType(f.code); });
      box.appendChild(b);
    });
  }

  function renderSampleToggle() {
    const cb = $('sn-sample-toggle');
    if (cb) cb.checked = !!state.sample;
  }

  const LIST_COLS = ['通知類型', '縣市', '案件編號', '申請人', '租屋地址', '補件結果', '不合格原因', '聯絡資訊', '收信時間', '原文'];
  const DASH = '—';

  function cell(tr, label, cls, text) {
    const td = el('td', cls, text);
    td.setAttribute('data-label', label);
    tr.appendChild(td);
    return td;
  }

  function renderRow(it) {
    const tr = el('tr', 'sn-item');
    tr.setAttribute('data-case', String(it.case_no || ''));
    const typeTd = cell(tr, '通知類型', 'sn-col-type');
    typeTd.appendChild(el('span', 'sn-type sn-type--' + (it.type === '退件通知' ? 'reject' : 'fix'), it.type || UNKNOWN));
    cell(tr, '縣市', 'sn-county', normCounty(it.county) || UNKNOWN);
    cell(tr, '案件編號', 'sn-case', it.case_no || UNKNOWN);
    cell(tr, '申請人', 'sn-name', it.applicant_name || UNKNOWN);
    cell(tr, '租屋地址', 'sn-address', rentAddressOf(it));
    const fx = fixLabel(it.fix_failed);
    cell(tr, '補件結果', 'sn-fix sn-fix--' + (it.fix_failed === true ? 'bad' : it.fix_failed === false ? 'ok' : 'unknown'), fx);
    const reason = cleanReason(it.reason) || '';
    cell(tr, '不合格原因', 'sn-reason', reason || UNKNOWN);
    const contact = String(it.contact == null ? '' : it.contact).trim();
    cell(tr, '聯絡資訊', 'sn-contact', contact || DASH);
    cell(tr, '收信時間', 'sn-time', fmtTaipei(it.received_at));
    const href = safeLink(it.link);
    const linkTd = cell(tr, '原文', 'sn-link', href ? '' : '無');
    if (href) {
      const a = el('a', 'sn-link-a', '開啟原文 ↗');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      linkTd.appendChild(a);
    }
    return tr;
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
    const wrap = el('div', 'sn-table-wrap');
    const table = el('table', 'sn-table');
    table.setAttribute('aria-label', '三百億退件與補件通知');
    const thead = el('thead');
    const hr = el('tr');
    LIST_COLS.forEach(function (label) { hr.appendChild(el('th', '', label)); });
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el('tbody');
    items.forEach(function (it) { tbody.appendChild(renderRow(it)); });
    table.appendChild(tbody);
    wrap.appendChild(table);
    list.appendChild(wrap);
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
    /* 件數一律以過濾後有效項目計算；列表若已帶縣市／類型條件，另查一次全部再計數，確保與條列筆數一致 */
    let pool = data.items;
    if (county || type) {
      try {
        const all = await fetchJson(buildUrl('', '', sample), token);
        if (seq !== state.seq) return null;
        if (all.res.ok && all.data && all.data.ok === true) pool = all.data.items;
      } catch (e) { /* 計數失敗不影響列表 */ }
    }
    state.counts = countByCounty(pool, type);
    state.typeCounts = countByType(pool, county);
    state.countsKey = key;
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
    isUnknownFixNotice: isUnknownFixNotice,
    typeLabelOf: typeLabelOf,
    syncedAtOf: syncedAtOf,
    pendingOf: pendingOf,
    normCounty: normCounty,
    countByCounty: countByCounty,
    countByType: countByType,
    fixLabel: fixLabel,
    rentAddressOf: rentAddressOf,
    cleanReason: cleanReason,
    fmtTaipei: fmtTaipei,
    safeLink: safeLink,
    buildUrl: buildUrl,
    _state: state
  };
})();
