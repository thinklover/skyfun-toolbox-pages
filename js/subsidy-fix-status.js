/**
 * T-235 三百億補件通知：行政補件狀態（正式版）
 * - 正式站與預覽站一律啟用；狀態存在共用 Worker skyfun-toolbox-api（D1），所有行政人員共用，不再使用 localStorage
 * - API（與 js/subsidy-notices.js 同一個 base URL、同一個 Bearer 工具箱登入 token）：
 *   GET  /api/subsidy-fix-status?ns=live|sample → { ok, ns, items }（items 可為陣列或以 case_key 為鍵的物件）
 *   PUT  /api/subsidy-fix-status  body { ns, case_key, county, notice_type, case_no, applicant_name, received_at, status, note, expected_updated_at }
 *        → 200 { ok, item, record }；409 { ok:false, conflict:true, error, current }（樂觀鎖衝突）
 * - 操作人與更新時間由伺服器端決定，前端不送；不提供任何圖片欄位
 * - 純函式（caseKey、validateRecord）與後端同規則
 * - T-245：紀錄另含 completed_at（行政完成時間，進入「已補件」時由伺服器寫入）、completed_by（完成人）
 */
(function () {
  'use strict';

  const API_BASE = String(window.SKYFUN_TOOLBOX_API_BASE || 'https://skyfun-toolbox-api.dahwork123.workers.dev').replace(/\/$/, '');
  const FIX_PATH = '/api/subsidy-fix-status';
  const NAMESPACES = ['live', 'sample'];
  const STATUSES = [
    { code: 'none', label: '未處理' },
    { code: 'done', label: '已補件' },
    { code: 'unable', label: '無法補件' },
    { code: 'not_needed', label: '無需補件' }
  ];
  const STATUS_CODES = STATUSES.map(function (s) { return s.code; });
  const MAX_NOTE = 500;
  const NOTICE_TYPE = '補件通知';
  const CONFLICT_MSG = '此筆補件狀態已被其他同仁更新，請確認最新狀態後再儲存';
  const FORBIDDEN_MSG = '無權限讀寫補件狀態（僅行政專區人員）';
  const LOGIN_MSG = '請先登入工具箱';
  const VIEW_ONLY_MSG = '行政專區瀏覽權限：此帳號只能查看補件狀態，不能修改。';

  /** T-256b：行政專區瀏覽者（toolbox-auth.js isAdminZoneViewOnly；舊版快取沒有此函式時視為否） */
  function isViewOnly() {
    try { return !!(window.skyfunAuth && typeof window.skyfunAuth.isAdminZoneViewOnly === 'function' && window.skyfunAuth.isAdminZoneViewOnly()); } catch (e) { return false; }
  }

  function statusLabel(code) {
    for (let i = 0; i < STATUSES.length; i++) if (STATUSES[i].code === code) return STATUSES[i].label;
    return STATUSES[0].label;
  }

  function normStatus(code) {
    return STATUS_CODES.indexOf(code) >= 0 ? code : 'none';
  }

  /** 正式版：所有主機一律啟用（保留函式供相容） */
  function isEnabledHost() {
    return true;
  }

  /**
   * 穩定案件鍵：JSON 陣列 [縣市(台→臺), 類型, 案件編號, 申請人, 收信時間]
   * API 不回傳 id；同一案件不同次補件通知收信時間不同 → 分開。後端 fixCaseKey 同規則
   */
  function caseKey(item) {
    const it = item && typeof item === 'object' ? item : {};
    const s = function (v) { return String(v == null ? '' : v).trim(); };
    return JSON.stringify([s(it.county).replace(/台/g, '臺'), s(it.type), s(it.case_no), s(it.applicant_name), s(it.received_at)]);
  }

  /** 去除半形空白、Tab、換行、全形空白（U+3000）等空白字元後是否為空 */
  function isBlankNote(v) {
    return String(v == null ? '' : v).replace(/[\s　]/g, '') === '';
  }

  /** 驗證狀態與備註；回傳錯誤訊息或 null。無需補件原因必填（只有空白字元也不行） */
  function validateRecord(rec) {
    const r = rec && typeof rec === 'object' ? rec : {};
    if (STATUS_CODES.indexOf(r.status) < 0) return '補件狀態不正確';
    const note = String(r.note == null ? '' : r.note);
    if (r.status === 'not_needed' && isBlankNote(note)) return '選擇「無需補件」時，請填寫原因';
    if (note.trim().length > MAX_NOTE) return '備註最多 ' + MAX_NOTE + ' 字';
    return null;
  }

  /** 後端紀錄 → 前端統一格式 { key, status, note, operator, updated_at, completed_at, completed_by }；不合法回 null
   *  T-245：completed_at／completed_by（行政完成時間／完成人）；後端未提供或為 null 時為 '' */
  function normRecord(r, key) {
    if (!r || typeof r !== 'object') return null;
    if (STATUS_CODES.indexOf(r.status) < 0) return null;
    return {
      key: String(key || r.case_key || ''),
      status: r.status,
      note: String(r.note == null ? '' : r.note),
      operator: String(r.operator_name || r.operator || ''),
      updated_at: String(r.updated_at || ''),
      completed_at: String(r.completed_at || ''),
      completed_by: String(r.completed_by || '')
    };
  }

  /** GET 回應的 items（陣列含 case_key，或以 case_key 為鍵的物件）→ { [caseKey]: record } */
  function recordsFromItems(items) {
    const out = {};
    if (Array.isArray(items)) {
      items.forEach(function (r) {
        const k = r && typeof r === 'object' ? String(r.case_key || '') : '';
        const n = k ? normRecord(r, k) : null;
        if (n) out[k] = n;
      });
    } else if (items && typeof items === 'object') {
      Object.keys(items).forEach(function (k) {
        const n = normRecord(items[k], k);
        if (n) out[k] = n;
      });
    }
    return out;
  }

  function defaultToken() {
    try {
      const a = window.skyfunAuth;
      return (a && typeof a.getToken === 'function' && a.getToken()) || '';
    } catch (e) {
      return '';
    }
  }

  function httpError(status, data, fallback) {
    let msg;
    if (status === 401) msg = LOGIN_MSG;
    else if (status === 403) msg = (data && data.error) || FORBIDDEN_MSG;
    else msg = (data && data.error) || fallback + '（HTTP ' + status + '）';
    const e = new Error(msg);
    e.status = status;
    return e;
  }

  /* ---------- 正式 API 儲存 ---------- */

  function createApiStore(opts) {
    const o = opts || {};
    const base = String(o.base || API_BASE).replace(/\/$/, '') + FIX_PATH;
    const doFetch = function (url, init) {
      const f = o.fetch || window.fetch;
      return f.call(window, url, init);
    };
    const tokenOf = function () {
      const t = typeof o.getToken === 'function' ? o.getToken() : defaultToken();
      if (!t) { const e = new Error(LOGIN_MSG); e.status = 401; throw e; }
      return t;
    };
    function nsOk(ns) {
      if (NAMESPACES.indexOf(ns) < 0) throw new Error('儲存區不正確');
      return ns;
    }
    return {
      kind: 'api',
      url: base,
      /** 讀出某 namespace 全部紀錄 → Promise<{ [caseKey]: record }> */
      loadAll: async function (ns) {
        nsOk(ns);
        const token = tokenOf();
        let res;
        try {
          res = await doFetch(base + '?ns=' + encodeURIComponent(ns), {
            method: 'GET',
            headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
            cache: 'no-store'
          });
        } catch (e) {
          throw new Error('連線失敗，請稍後再試');
        }
        const data = await res.json().catch(function () { return null; });
        if (!res.ok || !data || data.ok !== true) throw httpError(res.status, data, '讀取補件狀態失敗');
        return recordsFromItems(data.items);
      },
      /**
       * 寫入：先驗證；expected 為目前已知該筆的 updated_at（尚無紀錄傳 ""）
       * 409 衝突 → reject 帶 { conflict: true, current }，呼叫端需以 current 更新畫面
       */
      save: async function (ns, key, rec, item, expected) {
        nsOk(ns);
        const err = validateRecord(rec);
        if (err) throw new Error(err);
        if (!key) throw new Error('案件鍵不正確');
        /* T-256b：行政專區瀏覽者（客服 9 人）只能看補件狀態，不送 PUT */
        if (isViewOnly()) throw new Error(VIEW_ONLY_MSG);
        const token = tokenOf();
        const it = item && typeof item === 'object' ? item : {};
        const s = function (v) { return String(v == null ? '' : v).trim(); };
        const body = {
          ns: ns,
          case_key: String(key),
          county: s(it.county).replace(/台/g, '臺'),
          notice_type: s(it.type) || NOTICE_TYPE,
          case_no: s(it.case_no),
          applicant_name: s(it.applicant_name),
          received_at: s(it.received_at),
          status: rec.status,
          note: String(rec.note == null ? '' : rec.note).trim(),
          expected_updated_at: expected == null ? '' : String(expected)
        };
        let res;
        try {
          res = await doFetch(base, {
            method: 'PUT',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(body),
            cache: 'no-store'
          });
        } catch (e) {
          throw new Error('連線失敗，請稍後再試');
        }
        const data = await res.json().catch(function () { return null; });
        if (res.status === 409 || (data && data.conflict === true)) {
          const e = new Error((data && data.error) || CONFLICT_MSG);
          e.status = 409;
          e.conflict = true;
          e.current = data && data.current ? normRecord(data.current, key) : null;
          e.hasCurrent = !!(data && Object.prototype.hasOwnProperty.call(data, 'current'));
          throw e;
        }
        if (!res.ok || !data || data.ok !== true) throw httpError(res.status, data, '儲存失敗');
        const row = normRecord(data.item || data.record, key);
        if (!row) throw new Error('儲存結果格式不正確');
        return row;
      }
    };
  }

  let store = null;
  function getStore() {
    if (!store) store = createApiStore();
    return store;
  }
  /** 單元測試可注入（介面同 createApiStore） */
  function setStore(s) { store = s || null; }

  window.SubsidyFixStatus = {
    API_BASE: API_BASE,
    FIX_PATH: FIX_PATH,
    STATUSES: STATUSES,
    MAX_NOTE: MAX_NOTE,
    CONFLICT_MSG: CONFLICT_MSG,
    VIEW_ONLY_MSG: VIEW_ONLY_MSG,
    isViewOnly: isViewOnly,
    statusLabel: statusLabel,
    normStatus: normStatus,
    isEnabledHost: isEnabledHost,
    caseKey: caseKey,
    isBlankNote: isBlankNote,
    validateRecord: validateRecord,
    normRecord: normRecord,
    recordsFromItems: recordsFromItems,
    createApiStore: createApiStore,
    getStore: getStore,
    setStore: setStore
  };
})();
