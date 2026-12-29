/**
 * T-159 行政專區：三百億退件通知
 * - 呼叫 Worker skyfun-toolbox-api 的 GET /api/subsidy-notices（Bearer 工具箱登入 token）；?county= ?type=fix|rejection ?sample=1
 * - proxy 另查行政專區權限，403 顯示無權限訊息
 * - 類型只有「退件通知」「補件通知」；前端與後端（Worker subsidy-notices.js filterNotices）同一套過濾
 * - 補件通知若補件結果未知（fix_failed 不是 true／false）不顯示；退件通知不受此限
 * - 全部用 createElement／textContent 建 DOM，不以 HTML 字串插入資料
 * - T-235（正式版，見 js/subsidy-fix-status.js）：補件通知下方加「行政補件狀態」列（未處理／已補件／無法補件／無需補件），
 *   上方加補件狀態篩選與關鍵字搜尋；狀態存共用 Worker（GET／PUT /api/subsidy-fix-status，樂觀鎖）；不提供圖片功能
 * - T-239：不再每筆常駐「行政補件狀態」列；補件通知列只顯示狀態徽章，點選（或 Enter／空白鍵）該列才開啟補件狀態視窗
 *   （#sn-fix-modal，含「已補件」勾選框）；退件通知列不可點。移除「原文」欄（郵件原文連結）。
 * - T-245：列表新增「行政完成時間」欄（已補件才顯示 completed_at＋完成人；舊資料無 completed_at 時以 updated_at
 *   fallback 並加註「（依最後更新）」；其他狀態與退件通知顯示「—」）。視窗內分開顯示「行政完成時間」與「最後更新」。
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

  /** T-245：資料庫時間字串 → 台北時間。無時區的 SQLite 格式（YYYY-MM-DD HH:MM[:SS]）視為 UTC（datetime('now')） */
  const NO_TZ_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;
  function fmtDbTime(v) {
    const s = String(v == null ? '' : v).trim();
    const m = NO_TZ_RE.exec(s);
    return fmtTaipei(m ? m[1] + 'T' + m[2] + 'Z' : s);
  }

  const FALLBACK_NOTE = '（依最後更新）';

  /**
   * T-245：行政完成時間資訊（只有「已補件」才有）
   * → null（非已補件）或 { at, by, fallback }；fallback=true 表示沒有 completed_at，改用 updated_at（依最後更新）
   */
  function completedInfo(rec) {
    if (!rec || rec.status !== 'done') return null;
    const at = String(rec.completed_at || '').trim();
    if (at) return { at: fmtDbTime(at), by: String(rec.completed_by || '').trim(), fallback: false };
    const up = String(rec.updated_at || '').trim();
    if (!up) return null;
    return { at: fmtDbTime(up), by: '', fallback: true };
  }

  /** T-245：行政完成時間純文字（列表 title／測試用）；無則「—」 */
  function completedText(rec) {
    const c = completedInfo(rec);
    if (!c) return '—';
    if (c.fallback) return c.at + FALLBACK_NOTE;
    return c.at + (c.by ? '・' + c.by : '');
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

  /* ---------- T-235 行政補件狀態＋搜尋（純函式） ---------- */

  const FIX_FILTERS = [
    { code: '', label: '全部' },
    { code: 'none', label: '未處理' },
    { code: 'done', label: '已補件' },
    { code: 'unable', label: '無法補件' },
    { code: 'not_needed', label: '無需補件' }
  ];
  const FIX_CODES = ['none', 'done', 'unable', 'not_needed'];

  function fixApi() { return window.SubsidyFixStatus || null; }

  /** 案件鍵（與 js/subsidy-fix-status.js caseKey、backend-prod 同規則） */
  function caseKeyOf(it) {
    const f = fixApi();
    if (f) return f.caseKey(it);
    const s = function (v) { return String(v == null ? '' : v).trim(); };
    const o = it || {};
    return JSON.stringify([normCounty(o.county), s(o.type), s(o.case_no), s(o.applicant_name), s(o.received_at)]);
  }

  /** 關鍵字搜尋：案件編號、申請人、縣市、租屋地址、不合格原因（不分大小寫、台／臺同一） */
  function matchesSearch(it, q) {
    const want = normCounty(q).toLowerCase();
    if (!want) return true;
    if (!it || typeof it !== 'object') return false;
    const hay = [it.case_no, it.applicant_name, normCounty(it.county), it.rent_address, cleanReason(it.reason)]
      .map(function (v) { return normCounty(v == null ? '' : v).toLowerCase(); }).join('\n');
    return want.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
  }

  /** 補件通知的行政補件狀態（沒有紀錄＝未處理）；退件通知回空字串 */
  function fixStatusOf(it, records) {
    if (!it || String(it.type || '').trim() !== '補件通知') return '';
    const r = records && records[caseKeyOf(it)];
    return r && FIX_CODES.indexOf(r.status) >= 0 ? r.status : 'none';
  }

  /** 前端本機篩選：搜尋＋補件狀態（fixCode 有值時只留該狀態的補件通知） */
  function applyLocalFilters(items, opts) {
    const o = opts || {};
    return (Array.isArray(items) ? items : []).filter(function (it) {
      if (!matchesSearch(it, o.search)) return false;
      if (o.fixCode && fixStatusOf(it, o.records) !== o.fixCode) return false;
      return true;
    });
  }

  /**
   * 補件狀態筆數：以縣市＋類型＋搜尋過濾後計算
   * - all：全部通知（含退件通知）＝點「全部」後列表筆數
   * - none／done／unable／not_needed：只計補件通知
   * - fixTotal：補件通知合計（四種狀態相加）
   */
  function countByFixStatus(items, records, county, typeCode, search) {
    const base = applyLocalFilters(filterItems(items, county, typeCode), { search: search });
    const out = { all: base.length, fixTotal: 0, none: 0, done: 0, unable: 0, not_needed: 0 };
    base.forEach(function (it) {
      const s = fixStatusOf(it, records);
      if (s) { out[s] += 1; out.fixTotal += 1; }
    });
    return out;
  }

  /* ---------- 畫面 ---------- */

  const state = {
    county: '', type: '', sample: false, counts: [], typeCounts: { all: 0, fix: 0, rejection: 0 }, countsKey: null, loading: false, seq: 0,
    /* T-235 */
    fixEnabled: false, search: '', fixFilter: '', fixCounts: null, records: {}, recordsNs: '', storeError: '',
    lastData: null, lastPool: null, modal: null
  };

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

  /* T-239：移除「原文」欄 */
  /* T-245：新增「行政完成時間」欄（收信時間前） */
  const LIST_COLS = ['通知類型', '縣市', '案件編號', '申請人', '租屋地址', '補件結果', '不合格原因', '聯絡資訊', '行政完成時間', '收信時間'];
  const DASH = '—';
  const ROW_TITLE = '點選以設定補件狀態';

  function cell(tr, label, cls, text) {
    const td = el('td', cls, text);
    td.setAttribute('data-label', label);
    tr.appendChild(td);
    return td;
  }

  function isFixNotice(it) {
    return !!it && String(it.type || '').trim() === '補件通知';
  }

  /** 最後操作說明（台北時間）；沒有紀錄回空字串 */
  function metaText(rec) {
    if (!rec || !rec.updated_at) return '';
    return '最後更新：' + (rec.operator || '未知') + '・' + fmtDbTime(rec.updated_at) + '（台北時間）';
  }

  /** T-245：視窗內「行政完成時間」說明；非已補件顯示「—」 */
  function completedMetaText(rec) {
    const c = completedInfo(rec);
    if (!c) return '行政完成時間：—';
    if (c.fallback) return '行政完成時間：' + c.at + '（台北時間）' + FALLBACK_NOTE;
    return '行政完成時間：' + c.at + '（台北時間）' + (c.by ? '・完成人：' + c.by : '');
  }

  /** T-245：列表「行政完成時間」欄內容（包一層 span：手機卡片 td 為 grid） */
  function renderCompletedCell(tr, it) {
    const td = cell(tr, '行政完成時間', 'sn-done-at');
    const rec = state.fixEnabled && isFixNotice(it) ? (state.records[caseKeyOf(it)] || null) : null;
    const c = rec && fixStatusOf(it, state.records) === 'done' ? completedInfo(rec) : null;
    const wrap = el('span', 'sn-done-wrap');
    if (!c) {
      wrap.textContent = DASH;
      td.classList.add('sn-done-at--none');
    } else {
      wrap.appendChild(el('span', 'sn-done-time', c.at));
      if (c.fallback) {
        td.classList.add('sn-done-at--fallback');
        wrap.appendChild(el('span', 'sn-done-fallback', FALLBACK_NOTE));
      } else if (c.by) {
        wrap.appendChild(el('span', 'sn-done-by', c.by));
      }
      td.title = '行政完成時間（台北時間）：' + completedText(rec);
    }
    td.appendChild(wrap);
    return td;
  }

  /** 點選列內可互動元素或正在選取文字時不開視窗 */
  function shouldIgnoreRowClick(e, tr) {
    const t = e && e.target;
    if (t && t !== tr && typeof t.closest === 'function') {
      const hit = t.closest('a, button, input, select, textarea, label, summary, [contenteditable=""], [contenteditable="true"]');
      if (hit && tr.contains(hit)) return true;
    }
    try {
      const sel = window.getSelection && window.getSelection();
      if (sel && !sel.isCollapsed && String(sel).trim() && sel.anchorNode && tr.contains(sel.anchorNode)) return true;
    } catch (err) { /* 忽略 */ }
    return false;
  }

  /** T-239：補件通知列可點選開啟補件狀態視窗（滑鼠、Enter、空白鍵） */
  function makeRowClickable(tr, it) {
    const key = caseKeyOf(it);
    tr.classList.add('sn-fix-item');
    tr.setAttribute('data-key', key);
    tr.setAttribute('tabindex', '0');
    tr.setAttribute('aria-haspopup', 'dialog');
    tr.setAttribute('title', ROW_TITLE);
    tr.addEventListener('click', function (e) {
      if (shouldIgnoreRowClick(e, tr)) return;
      openFixModal(it, {});
    });
    tr.addEventListener('keydown', function (e) {
      if (e.target !== tr) return;
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        openFixModal(it, {});
      }
    });
  }

  function renderRow(it) {
    const tr = el('tr', 'sn-item');
    tr.setAttribute('data-case', String(it.case_no || ''));
    const typeTd = cell(tr, '通知類型', 'sn-col-type');
    /* 包一層：手機卡片 td 為 grid，內容需在同一格 */
    const typeWrap = el('span', 'sn-type-wrap');
    typeWrap.appendChild(el('span', 'sn-type sn-type--' + (it.type === '退件通知' ? 'reject' : 'fix'), it.type || UNKNOWN));
    typeTd.appendChild(typeWrap);
    if (state.fixEnabled && isFixNotice(it)) {
      const f = fixApi();
      const status = fixStatusOf(it, state.records);
      const rec = state.records[caseKeyOf(it)] || null;
      tr.setAttribute('data-fix-status', status);
      const badge = el('span', 'sn-fix-badge sn-fix-badge--' + status, f.statusLabel(status));
      badge.setAttribute('data-fix-status', status);
      const meta = metaText(rec);
      badge.title = '補件狀態：' + f.statusLabel(status) + (meta ? '（' + meta + '）' : '');
      typeWrap.appendChild(badge);
      makeRowClickable(tr, it);
    }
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
    renderCompletedCell(tr, it);
    cell(tr, '收信時間', 'sn-time', fmtTaipei(it.received_at));
    return tr;
  }

  function renderList(items, data) {
    const list = $('sn-list');
    if (!list) return;
    list.textContent = '';
    if (!items.length) {
      const box = el('div', 'sn-empty');
      const filtered = state.fixEnabled && (state.search || state.fixFilter);
      box.appendChild(el('p', 'sn-empty-title', filtered ? '沒有符合篩選條件的通知' : EMPTY_MSG));
      if (data && data.mock === false) box.appendChild(el('p', 'sn-empty-note', EMPTY_LIVE_NOTE));
      list.appendChild(box);
      return;
    }
    const wrap = el('div', 'sn-table-wrap');
    const table = el('table', 'sn-table' + (state.fixEnabled ? ' sn-table--fix' : ''));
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
      if (res.status === 401) { setMsg('請先登入工具箱', true); if (list) list.textContent = ''; clearFixData(); return null; }
      if (res.status === 403) { setMsg((data && data.error) || FORBIDDEN_MSG, true); if (list) list.textContent = ''; clearFixData(); return null; }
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
    /* 件數一律以過濾後有效項目計算；列表若已帶縣市／類型條件，另查一次全部再計數，確保與條列筆數一致 */
    let pool = data.items;
    if (county || type) {
      try {
        const all = await fetchJson(buildUrl('', '', sample), token);
        if (seq !== state.seq) return null;
        if (all.res.ok && all.data && all.data.ok === true) pool = all.data.items;
      } catch (e) { /* 計數失敗不影響列表 */ }
    }
    if (state.fixEnabled) {
      await loadRecords(nsOf(data));
      if (seq !== state.seq) return null;
    }
    state.lastData = data;
    state.lastPool = Array.isArray(pool) ? pool : [];
    state.countsKey = key;
    setMsg('', false);
    renderMeta(data);
    return renderAll();
  }

  /**
   * 以目前資料在本機重算列表與所有筆數（搜尋、補件狀態篩選、儲存後都走這裡，不重新向後端抓取）
   * 縣市／類型件數也套用搜尋與補件狀態條件，讓所有徽章與列表一致
   */
  function renderAll() {
    const data = state.lastData;
    if (!data) return null;
    const pool = state.lastPool || [];
    const local = { search: state.fixEnabled ? state.search : '', fixCode: state.fixEnabled ? state.fixFilter : '', records: state.records };
    const items = applyLocalFilters(filterItems(data.items, state.county, state.type), local);
    const localPool = applyLocalFilters(pool, local);
    state.counts = countByCounty(localPool, state.type);
    state.typeCounts = countByType(localPool, state.county);
    state.fixCounts = state.fixEnabled ? countByFixStatus(pool, state.records, state.county, state.type, local.search) : null;
    renderChips();
    renderTypeChips();
    renderFixChips();
    renderFixNote();
    renderList(items, data);
    return items;
  }

  /* ---------- T-235 行政補件狀態（正式版，存共用 Worker） ---------- */

  function nsOf(data) {
    return (state.sample || (data && (data.mock === true || data.sample === true))) ? 'sample' : 'live';
  }

  /** 讀取補件狀態；失敗（401／403／網路錯誤等）時清單照常顯示，只在提示區說明 */
  async function loadRecords(ns) {
    const f = fixApi();
    state.recordsNs = ns;
    try {
      state.records = (await f.getStore().loadAll(ns)) || {};
      state.storeError = '';
    } catch (e) {
      state.records = {};
      state.storeError = '補件狀態暫時無法讀取（' + ((e && e.message) || '未知錯誤') + '），以下狀態可能不是最新，請稍後按「重新整理」。';
    }
  }

  /** 401／403：清除新篩選筆數與資料，避免殘留 */
  function clearFixData() {
    state.lastData = null;
    state.lastPool = null;
    state.fixCounts = null;
    state.records = {};
    state.recordsNs = '';
    closeFixModal({ noFocus: true });
    const box = $('sn-fix-filter');
    if (box) box.textContent = '';
  }

  /** 確保搜尋框、補件狀態篩選列、儲存提示存在（index.html 有靜態容器就沿用；沒有時自動建立在 #sn-msg 前） */
  function ensureFixUi() {
    const anchor = $('sn-msg') || $('sn-list');
    const parent = anchor && anchor.parentNode;
    const make = function (id, tag, cls, attrs) {
      let n = $(id);
      if (!n && parent) {
        n = el(tag, cls);
        n.id = id;
        Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
        parent.insertBefore(n, anchor);
      }
      return n;
    };
    const note = make('sn-fix-local-note', 'p', 'sn-fix-local-note', { role: 'note' });
    const wrap = make('sn-search-wrap', 'div', 'sn-search-wrap');
    if (wrap && !$('sn-search')) {
      const lab = el('label', 'sn-search-label', '搜尋');
      lab.setAttribute('for', 'sn-search');
      const inp = el('input', 'sn-search-input');
      inp.id = 'sn-search';
      inp.type = 'search';
      inp.setAttribute('autocomplete', 'off');
      inp.placeholder = '案件編號、申請人、縣市、租屋地址、不合格原因';
      wrap.appendChild(lab);
      wrap.appendChild(inp);
    }
    const filter = make('sn-fix-filter', 'div', 'sn-chips sn-fix-filter', { role: 'group', 'aria-label': '補件狀態篩選' });
    [note, wrap, filter].forEach(function (n) { if (n) n.hidden = false; });
    const inp = $('sn-search');
    if (inp && !inp.getAttribute('data-bound')) {
      inp.setAttribute('data-bound', '1');
      inp.addEventListener('input', function () { setSearch(inp.value); });
    }
  }

  function renderFixNote() {
    const n = $('sn-fix-local-note');
    if (!n || !state.fixEnabled) return;
    let t = '補件狀態儲存在工具箱伺服器，所有行政人員共用；若同時有其他同仁修改同一筆，儲存時會提示。';
    if (state.recordsNs === 'sample') t += '（目前為範例資料，與即時資料分開保存）';
    n.textContent = t;
    n.classList.toggle('sn-fix-local-note--error', !!state.storeError);
    if (state.storeError) n.appendChild(el('span', 'sn-fix-store-error', ' ' + state.storeError));
  }

  function renderFixChips() {
    const box = $('sn-fix-filter');
    if (!box || !state.fixEnabled) return;
    box.textContent = '';
    const c = state.fixCounts;
    if (!c) return;
    box.appendChild(el('span', 'sn-fix-filter-title', '補件狀態'));
    FIX_FILTERS.forEach(function (f) {
      const on = state.fixFilter === f.code;
      const b = el('button', 'sn-chip sn-fix-chip' + (f.code ? ' sn-fix-chip--' + f.code : '') + (on ? ' is-active' : ''));
      b.type = 'button';
      b.setAttribute('data-fix-status', f.code);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.appendChild(el('span', 'sn-chip-label', f.label));
      b.appendChild(el('span', 'sn-chip-badge', f.code ? c[f.code] : c.all));
      if (!f.code) b.title = '全部通知（含退件通知 ' + (c.all - c.fixTotal) + ' 筆）';
      b.addEventListener('click', function () { selectFixStatus(f.code); });
      box.appendChild(b);
    });
    const hint = el('span', 'sn-fix-filter-hint', '「全部」含退件通知 ' + (c.all - c.fixTotal) + ' 筆；各補件狀態只計補件通知（共 ' + c.fixTotal + ' 筆）');
    hint.id = 'sn-fix-filter-hint';
    box.appendChild(hint);
  }

  function findItemByKey(key) {
    const list = (state.lastData && state.lastData.items) || [];
    for (let i = 0; i < list.length; i++) if (caseKeyOf(list[i]) === key) return list[i];
    return null;
  }

  /* ----- 操作視窗 ----- */

  function onDocKeydown(e) {
    if ((e.key === 'Escape' || e.key === 'Esc') && state.modal) { e.preventDefault(); closeFixModal(); }
  }

  function setModalError(m, text, isConflict) {
    const p = m.root.querySelector('.sn-fix-error');
    if (!p) return;
    p.textContent = text || '';
    p.hidden = !text;
    p.classList.toggle('sn-fix-error--conflict', !!(text && isConflict));
  }

  function syncReasonHint(m) {
    const req = m.root.querySelector('.sn-fix-note-req');
    const ta = m.root.querySelector('.sn-fix-note-input');
    const need = m.draft.status === 'not_needed';
    if (req) req.hidden = !need;
    if (ta) {
      ta.required = need;
      ta.setAttribute('aria-required', need ? 'true' : 'false');
      ta.placeholder = need ? '請填寫無需補件的原因（必填）' : '備註（選填）';
    }
    m.root.querySelectorAll('.sn-fix-status-opt').forEach(function (lab) {
      const inp = lab.querySelector('input');
      lab.classList.toggle('is-active', !!(inp && inp.checked));
    });
    /* 「已補件」勾選框：只有草稿狀態為已補件時打勾 */
    const cb = m.root.querySelector('input.sn-fix-check');
    if (cb) {
      cb.checked = m.draft.status === 'done';
      const lab = cb.closest ? cb.closest('.sn-fix-check-label') : null;
      if (lab) lab.classList.toggle('is-active', cb.checked);
    }
    const hint = m.root.querySelector('.sn-fix-check-hint');
    if (hint && m.draft.status !== 'done') hint.hidden = true;
  }

  /** 視窗內「已補件」勾選框：把草稿狀態設為已補件（不直接送出）；已是已補件時維持打勾並提示改用下方選項 */
  function onModalCheckClick(m, e) {
    const cb = e.currentTarget || e.target;
    const hint = m.root.querySelector('.sn-fix-check-hint');
    if (m.draft.status === 'done') {
      /* 不用 preventDefault（被取消的點擊會在事件後還原勾選狀態）；直接維持打勾 */
      if (cb) cb.checked = true;
      if (hint) hint.hidden = false;
      return;
    }
    m.draft.status = 'done';
    const r = m.root.querySelector('input.sn-fix-radio[value="done"]');
    if (r) r.checked = true;
    setModalError(m, '');
    syncReasonHint(m);
  }

  /** 視窗內顯示目前已存的原因／備註（沒有則移除） */
  function syncModalNote(m, rec) {
    const dlg = m.root.querySelector('.sn-fix-dialog');
    if (!dlg) return;
    let p = dlg.querySelector('.sn-fix-modal-note');
    if (!rec || !rec.note) { if (p) p.parentNode.removeChild(p); return; }
    if (!p) {
      p = el('p', 'sn-fix-note sn-fix-modal-note');
      const anchor = dlg.querySelector('.sn-fix-check-row') || dlg.querySelector('.sn-fix-statuses');
      dlg.insertBefore(p, anchor || null);
    }
    p.textContent = (rec.status === 'not_needed' ? '原因：' : '備註：') + rec.note;
  }

  /** 關閉視窗後焦點回到原本那一列（列表重繪後以 data-key 尋找） */
  function focusRowByKey(key) {
    if (!key) return;
    const list = $('sn-list');
    if (!list) return;
    const rows = list.querySelectorAll('tr.sn-fix-item');
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-key') === key) {
        try { rows[i].focus(); } catch (e) { /* 忽略 */ }
        return;
      }
    }
  }

  /** 開啟補件狀態視窗；opts.fromCheck（點「已補件」勾選框）且目前未處理時預選「已補件」 */
  function openFixModal(it, opts) {
    const f = fixApi();
    if (!state.fixEnabled || !f || !it || String(it.type || '').trim() !== '補件通知') return null;
    const o = opts || {};
    closeFixModal({ noFocus: true });
    const key = caseKeyOf(it);
    const rec = state.records[key] || null;
    let status = rec ? f.normStatus(rec.status) : 'none';
    if (o.fromCheck && status === 'none') status = 'done';
    const m = {
      key: key, ns: state.recordsNs || nsOf(state.lastData), item: it, saving: false,
      /* 樂觀鎖：目前已知該筆的 updated_at（尚無紀錄＝""） */
      expected: rec && rec.updated_at ? String(rec.updated_at) : '',
      draft: { status: status, note: rec ? String(rec.note || '') : '' }
    };

    const root = el('div', 'sn-fix-modal');
    root.id = 'sn-fix-modal';
    const dlg = el('div', 'sn-fix-dialog');
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'sn-fix-title');
    dlg.setAttribute('data-key', key);
    dlg.setAttribute('data-case', String(it.case_no || ''));
    root.appendChild(dlg);
    m.root = root;

    const x = el('button', 'sn-fix-close', '×');
    x.type = 'button';
    x.setAttribute('aria-label', '關閉');
    x.addEventListener('click', function () { closeFixModal(); });
    dlg.appendChild(x);
    const h = el('h3', 'sn-fix-heading', '補件狀態：' + (it.case_no || UNKNOWN) + '　' + (it.applicant_name || ''));
    h.id = 'sn-fix-title';
    dlg.appendChild(h);
    dlg.appendChild(el('p', 'sn-fix-sub', (normCounty(it.county) || UNKNOWN) + '・收信 ' + fmtTaipei(it.received_at) + '・補件結果（郵件）：' + fixLabel(it.fix_failed)));
    /* T-245：「行政完成時間」與「最後更新」分開顯示 */
    dlg.appendChild(el('p', 'sn-fix-sub sn-fix-modal-done', completedMetaText(rec)));
    if (rec && rec.updated_at) dlg.appendChild(el('p', 'sn-fix-sub sn-fix-modal-meta', metaText(rec)));
    if (rec && rec.note) dlg.appendChild(el('p', 'sn-fix-note sn-fix-modal-note', (rec.status === 'not_needed' ? '原因：' : '備註：') + rec.note));

    /* T-239：原本列上的「已補件」勾選框移到視窗內 */
    const checkRow = el('div', 'sn-fix-check-row');
    const cLab = el('label', 'sn-fix-check-label');
    const cb = el('input', 'sn-fix-check');
    cb.type = 'checkbox';
    cb.id = 'sn-fix-check';
    cb.checked = m.draft.status === 'done';
    cb.setAttribute('aria-describedby', 'sn-fix-check-hint');
    cb.addEventListener('click', function (e) { onModalCheckClick(m, e); });
    cLab.appendChild(cb);
    cLab.appendChild(el('span', '', '已補件'));
    checkRow.appendChild(cLab);
    const cHint = el('span', 'sn-fix-check-hint', '目前已是「已補件」；若要改為其他狀態，請在下方選擇。');
    cHint.id = 'sn-fix-check-hint';
    cHint.hidden = true;
    checkRow.appendChild(cHint);
    dlg.appendChild(checkRow);

    const fs = el('fieldset', 'sn-fix-statuses');
    fs.appendChild(el('legend', 'sn-fix-legend', '補件狀態'));
    f.STATUSES.forEach(function (s) {
      const lab = el('label', 'sn-fix-status-opt sn-fix-status-opt--' + s.code);
      const r = el('input', 'sn-fix-radio');
      r.type = 'radio';
      r.name = 'sn-fix-status';
      r.value = s.code;
      r.checked = m.draft.status === s.code;
      r.addEventListener('change', function () {
        if (!r.checked) return;
        m.draft.status = s.code;
        setModalError(m, '');
        syncReasonHint(m);
      });
      lab.appendChild(r);
      lab.appendChild(el('span', '', s.label));
      fs.appendChild(lab);
    });
    dlg.appendChild(fs);

    const nl = el('label', 'sn-fix-note-label');
    nl.setAttribute('for', 'sn-fix-note');
    nl.appendChild(el('span', '', '原因／備註'));
    nl.appendChild(el('span', 'sn-fix-note-req', '（無需補件必填）'));
    dlg.appendChild(nl);
    const ta = el('textarea', 'sn-fix-note-input');
    ta.id = 'sn-fix-note';
    ta.rows = 3;
    ta.maxLength = f.MAX_NOTE;
    ta.value = m.draft.note;
    ta.addEventListener('input', function () { m.draft.note = ta.value; });
    dlg.appendChild(ta);

    const err = el('p', 'sn-fix-error');
    err.id = 'sn-fix-error';
    err.setAttribute('role', 'alert');
    err.hidden = true;
    dlg.appendChild(err);

    const foot = el('div', 'sn-fix-actions');
    const cancel = el('button', 'btn btn-sm tone-slate-soft sn-fix-cancel', '取消');
    cancel.id = 'sn-fix-cancel';
    cancel.type = 'button';
    cancel.addEventListener('click', function () { closeFixModal(); });
    const save = el('button', 'btn btn-sm sn-fix-save', '儲存');
    save.id = 'sn-fix-save';
    save.type = 'button';
    save.addEventListener('click', function () { saveFixModal(); });
    /* T-256b：行政專區瀏覽者（客服 9 人）只能看補件狀態：儲存鈕停用並註明 */
    const fv = fixApi();
    if (fv && typeof fv.isViewOnly === 'function' && fv.isViewOnly()) {
      save.disabled = true;
      save.title = fv.VIEW_ONLY_MSG || '';
      foot.appendChild(el('span', 'sn-fix-view-only', '僅供查看'));
    }
    foot.appendChild(cancel);
    foot.appendChild(save);
    dlg.appendChild(foot);

    root.addEventListener('click', function (e) { if (e.target === root) closeFixModal(); });
    document.body.appendChild(root);
    state.modal = m;
    document.addEventListener('keydown', onDocKeydown);
    syncReasonHint(m);
    try { ta.focus(); } catch (e) { /* 忽略 */ }
    return root;
  }

  /** 關閉視窗＝放棄草稿（不保存）；焦點回到原本那一列（opts.noFocus 時不移動焦點） */
  function closeFixModal(opts) {
    const m = state.modal;
    if (!m) return;
    state.modal = null;
    if (m.root && m.root.parentNode) m.root.parentNode.removeChild(m.root);
    document.removeEventListener('keydown', onDocKeydown);
    if (!(opts && opts.noFocus)) focusRowByKey(m.key);
  }

  /** 以伺服器回傳的紀錄更新（或移除）某一筆的畫面狀態 */
  function applyRecord(ns, key, row) {
    if (ns !== state.recordsNs) return;
    const next = Object.assign({}, state.records);
    if (row) next[key] = row;
    else delete next[key];
    state.records = next;
  }

  /** 409 衝突的中文說明（含目前最新狀態與最後操作人） */
  function conflictText(cur) {
    const f = fixApi();
    let t = '⚠️ 儲存未完成：此筆補件狀態已被其他同仁更新，您的修改尚未寫入。';
    if (cur) {
      t += '\n目前最新狀態：「' + f.statusLabel(cur.status) + '」';
      if (cur.operator || cur.updated_at) t += '（最後更新：' + (cur.operator || '未知') + '・' + fmtDbTime(cur.updated_at) + '）';
      if (cur.status === 'done') t += '\n' + completedMetaText(cur);
      if (cur.note) t += '\n' + (cur.status === 'not_needed' ? '原因：' : '備註：') + cur.note;
    } else {
      t += '\n目前已沒有這筆紀錄（可能已被清除）。';
    }
    t += '\n列表已更新為最新狀態；請確認後，若仍要改成您選的狀態，請再按一次「儲存」。';
    return t;
  }

  /** 衝突後更新視窗內「行政完成時間」與「最後更新」說明 */
  function syncModalMeta(m, cur) {
    const dlg = m.root.querySelector('.sn-fix-dialog');
    if (!dlg) return;
    syncModalNote(m, cur);
    let d = dlg.querySelector('.sn-fix-modal-done');
    if (!d) {
      d = el('p', 'sn-fix-sub sn-fix-modal-done');
      const anchor = dlg.querySelector('.sn-fix-modal-meta') || dlg.querySelector('.sn-fix-modal-note') || dlg.querySelector('.sn-fix-check-row');
      dlg.insertBefore(d, anchor || null);
    }
    d.textContent = completedMetaText(cur);
    let p = dlg.querySelector('.sn-fix-modal-meta');
    if (!cur || !cur.updated_at) { if (p) p.parentNode.removeChild(p); return; }
    if (!p) {
      p = el('p', 'sn-fix-sub sn-fix-modal-meta');
      const fs = dlg.querySelector('.sn-fix-statuses');
      dlg.insertBefore(p, fs || null);
    }
    p.textContent = metaText(cur);
  }

  /**
   * 儲存：先驗證（無需補件原因必填）；PUT 帶 expected_updated_at（樂觀鎖）
   * - 成功：以伺服器回傳紀錄更新畫面並關閉視窗
   * - 409 衝突：以 current（沒有時重新 GET）更新該筆畫面狀態，視窗不關、顯示衝突訊息，絕不靜默覆蓋
   * - 其他失敗：保留原資料、視窗不關、顯示錯誤
   */
  async function saveFixModal() {
    const m = state.modal;
    const f = fixApi();
    if (!m || m.saving) return null;
    /* T-256b：行政專區瀏覽者只能看，不送出 */
    if (f && typeof f.isViewOnly === 'function' && f.isViewOnly()) {
      setModalError(m, f.VIEW_ONLY_MSG || '此帳號只能查看補件狀態，不能修改。');
      return null;
    }
    const ta = m.root.querySelector('.sn-fix-note-input');
    if (ta) m.draft.note = ta.value;
    const rec = { status: m.draft.status, note: String(m.draft.note || '') };
    const err = f.validateRecord(rec);
    if (err) {
      setModalError(m, err);
      if (ta && rec.status === 'not_needed') { try { ta.focus(); } catch (e) { /* 忽略 */ } }
      return null;
    }
    m.saving = true;
    setModalError(m, '');
    const btn = m.root.querySelector('.sn-fix-save');
    if (btn) { btn.disabled = true; btn.textContent = '儲存中…'; }
    const done = function () {
      m.saving = false;
      if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
    };
    try {
      const row = await f.getStore().save(m.ns, m.key, rec, m.item, m.expected);
      applyRecord(m.ns, m.key, row);
      /* 先重繪列表（徽章立即更新），再關閉視窗讓焦點回到新的那一列 */
      renderAll();
      if (state.modal === m) closeFixModal();
      return row;
    } catch (e) {
      if (e && e.conflict) {
        let cur = e.current || null;
        if (!cur && !e.hasCurrent) {
          /* 後端沒帶 current：重新 GET 取得最新狀態 */
          try {
            const all = (await f.getStore().loadAll(m.ns)) || {};
            cur = all[m.key] || null;
          } catch (e2) { cur = (state.records[m.key] || null); }
        }
        applyRecord(m.ns, m.key, cur);
        m.expected = cur && cur.updated_at ? String(cur.updated_at) : '';
        renderAll();
        done();
        if (state.modal === m) {
          syncModalMeta(m, cur);
          setModalError(m, conflictText(cur), true);
        }
        return null;
      }
      done();
      setModalError(m, '儲存失敗，原資料未變更：' + ((e && e.message) || '未知錯誤'));
      return null;
    }
  }

  function selectFixStatus(code) {
    state.fixFilter = FIX_CODES.indexOf(code) >= 0 ? code : '';
    return renderAll();
  }

  function setSearch(q) {
    state.search = String(q == null ? '' : q).trim().slice(0, 100);
    const inp = $('sn-search');
    if (inp && inp.value.trim() !== state.search) inp.value = state.search;
    return renderAll();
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

  /** 正式版：正式站與預覽站一律啟用（只要 js/subsidy-fix-status.js 已載入） */
  function isFixEnabled() {
    const f = fixApi();
    return !!(f && typeof f.getStore === 'function');
  }

  let bound = false;
  function mount() {
    state.fixEnabled = isFixEnabled();
    if (state.fixEnabled) ensureFixUi();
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
    /* T-245 */
    fmtDbTime: fmtDbTime,
    completedInfo: completedInfo,
    completedText: completedText,
    completedMetaText: completedMetaText,
    safeLink: safeLink,
    buildUrl: buildUrl,
    /* T-235 */
    FIX_FILTERS: FIX_FILTERS,
    isFixEnabled: isFixEnabled,
    caseKeyOf: caseKeyOf,
    matchesSearch: matchesSearch,
    fixStatusOf: fixStatusOf,
    applyLocalFilters: applyLocalFilters,
    countByFixStatus: countByFixStatus,
    selectFixStatus: selectFixStatus,
    setSearch: setSearch,
    renderAll: renderAll,
    openFixModal: openFixModal,
    closeFixModal: closeFixModal,
    saveFixModal: saveFixModal,
    findItemByKey: findItemByKey,
    _state: state
  };
})();
