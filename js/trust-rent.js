/**
 * T-214 信任租調閱申請（業務專區／租管師專區共用，測試版）
 * - Worker：skyfun-trust-rent（window.SKYFUN_TRUST_RENT_API_BASE 可覆寫）
 *   POST /api/requests（multipart：只送 source_zone 與 files（重複欄位，一次上傳所有檔案）；承租人資料全由系統辨識）
 *   GET  /api/requests[?status=pending|processing|done|failed]（含 upload_mode／files／recognition／mismatches）
 *   GET  /api/files/:id/result（違例紀錄截圖，需 Bearer token，轉 Blob URL 顯示）
 * - 一律帶 Authorization: Bearer <工具箱登入 token>
 * - 全部用 createElement／textContent 建 DOM，不以 HTML 字串插入使用者或機器人資料
 * - 所有 ObjectURL（選檔預覽、截圖縮圖、燈箱）在移除／清空／重新整理／關閉／離頁時釋放
 * - 清單有待調閱／調閱中紀錄時，頁面顯示中每 15 秒靜默更新（資料沒變不重建 DOM）
 */
(function () {
  'use strict';

  /* T-232 正式版：一律連正式 Worker（window.SKYFUN_TRUST_RENT_API_BASE 可覆寫） */
  const PROD_API_BASE = 'https://skyfun-trust-rent.dahwork123.workers.dev';
  function resolveApiBase(win) {
    const w = win || {};
    return String(w.SKYFUN_TRUST_RENT_API_BASE || PROD_API_BASE).replace(/\/+$/, '');
  }
  const API_BASE = resolveApiBase(window);
  const BACK_KEY = 'tr-back';
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const PAGE_ID = 'page-trust-rent';
  const APP_ID = 'tr-app';
  const STYLE_ID = 'tr-style';

  const STATUS_LABELS = {
    pending: '待調閱',
    processing: '調閱中',
    done: '已完成',
    failed: '調閱失敗'
  };
  const STATUS_FILTERS = [
    { code: '', label: '全部' },
    { code: 'pending', label: '待調閱' },
    { code: 'processing', label: '調閱中' },
    { code: 'done', label: '已完成' },
    { code: 'failed', label: '失敗' }
  ];
  const ZONE_LABELS = { business: '業務專區', rentmgr: '租管師專區', rentmanager: '租管師專區' };

  /** 多檔上傳限制（與 Worker 一致） */
  const MAX_FILES = 10;
  const MAX_TOTAL_BYTES = 60 * 1024 * 1024;
  const PICK_ACCEPT = 'image/*,application/pdf,.pdf,.heic,.heif';
  const ALLOWED_EXT = /\.(pdf|jpe?g|png|webp|heic|heif|gif|bmp|tiff?)$/i;
  /** 瀏覽器多半無法直接預覽的圖片格式：改顯示圖示 */
  const NO_PREVIEW_EXT = /\.(heic|heif|tiff?)$/i;
  const POLL_MS = Number(window.SKYFUN_TRUST_RENT_POLL_MS) > 0 ? Number(window.SKYFUN_TRUST_RENT_POLL_MS) : 15000;

  const CATEGORY_LABELS = {
    consent: '承租同意書',
    id_front: '身分證正面',
    id_back: '身分證反面',
    combined: '合併文件',
    other: '其他',
    unreadable: '無法辨識'
  };
  const FIELD_LABELS = { tenant_name: '姓名', tenant_id_no: '身分證字號', property_address: '物件地址' };

  const state = {
    mounted: false,
    status: '',
    isSupervisor: false,
    /** T-232：'all' | 'area' | 'office' | 'self'（後端回傳；舊後端只有 is_supervisor） */
    viewScope: 'self',
    scopeLabel: '',
    /** T-232：目前月份（YYYY-MM 或 'all'），每次進入頁面預設當月（台北時區） */
    month: '',
    /** 後端回傳的有資料月份（YYYY-MM，由新到舊） */
    months: [],
    seq: 0,
    /** 清單 DOM 重建序號（截圖縮圖以此判斷是否過期） */
    renderSeq: 0,
    loading: false,
    submitting: false,
    /** 已選檔案：{ uid, file, url, key } */
    files: [],
    fileUid: 0,
    /** 清單截圖縮圖 ObjectURL：requestId → url */
    thumbUrls: {},
    /** 上次渲染的清單資料（JSON 字串），用於靜默更新比對 */
    lastListKey: '',
    hasWaiting: false,
    pollTimer: null,
    modalUrl: '',
    lastFocus: null,
    /** T-282：最近一次清單資料（狀態篩選後），供處所點選篩選重繪 */
    lastItems: [],
    /** T-282：儀表板用的同月份、不含狀態篩選的清單 */
    dashItems: [],
    dashMonth: '',
    /** T-282：達 Worker 筆數上限時提示 */
    dashLimited: false,
    /** T-282：點選的處所；空字串＝不篩 */
    officeFilter: ''
  };

  /* ---------- 小工具 ---------- */

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }

  function getToken() {
    try {
      const a = window.ToolboxAuth;
      if (a && typeof a.getToken === 'function') {
        const t = a.getToken();
        if (t) return t;
      }
    } catch (e) { /* 忽略 */ }
    try {
      const b = window.skyfunAuth;
      return (b && typeof b.getToken === 'function' && b.getToken()) || '';
    } catch (e) {
      return '';
    }
  }

  /** T-282：目前登入者（姓名／職稱／處別），供儀表板可見範圍判斷 */
  function getUser() {
    try {
      const a = window.ToolboxAuth;
      if (a && typeof a.getUser === 'function') {
        const u = a.getUser();
        if (u) return u;
      }
    } catch (e) { /* 忽略 */ }
    try {
      const b = window.skyfunAuth;
      if (b && typeof b.getUser === 'function') return b.getUser() || {};
    } catch (e) { /* 忽略 */ }
    return {};
  }

  function getBack() {
    try {
      return sessionStorage.getItem(BACK_KEY) === 'rentmanager' ? 'rentmanager' : 'business';
    } catch (e) {
      return 'business';
    }
  }

  function sourceZone() {
    return getBack() === 'rentmanager' ? 'rentmgr' : 'business';
  }

  function str(v) { return v == null ? '' : String(v).trim(); }

  function pick(obj, keys) {
    for (let i = 0; i < keys.length; i++) {
      const v = obj ? obj[keys[i]] : undefined;
      if (v != null && String(v).trim() !== '') return String(v).trim();
    }
    return '';
  }

  function formatBytes(n) {
    if (!(n >= 0)) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  /** 台北時間 YYYY/MM/DD HH:mm；SQLite「YYYY-MM-DD HH:MM:SS」無時區者視為 UTC */
  function formatTaipei(v) {
    if (v == null || v === '') return '';
    let d;
    if (typeof v === 'number') {
      d = new Date(v < 1e12 ? v * 1000 : v);
    } else {
      let s = String(v).trim();
      if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s = s.replace(' ', 'T') + 'Z';
      d = new Date(s);
    }
    if (isNaN(d.getTime())) return String(v);
    try {
      const parts = {};
      new Intl.DateTimeFormat('zh-TW', {
        timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(d).forEach(function (p) { parts[p.type] = p.value; });
      return parts.year + '/' + parts.month + '/' + parts.day + ' ' + parts.hour + ':' + parts.minute;
    } catch (e) {
      const t = new Date(d.getTime() + 8 * 3600 * 1000);
      const pad = function (x) { return String(x).padStart(2, '0'); };
      return t.getUTCFullYear() + '/' + pad(t.getUTCMonth() + 1) + '/' + pad(t.getUTCDate()) + ' ' + pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
    }
  }

  /** T-232：台北時區的 YYYY-MM（預設現在） */
  function taipeiMonth(d) {
    const date = d instanceof Date ? d : new Date();
    const t = new Date(date.getTime() + 8 * 3600 * 1000);
    return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0');
  }

  const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

  /** 月份選項：後端 months ＋ 目前選的月份 ＋ 當月（後端沒回 months 時至少有當月），由新到舊，最後是「全部」 */
  function monthOptions(months, current, thisMonth) {
    const set = {};
    (Array.isArray(months) ? months : []).forEach(function (m) { if (MONTH_RE.test(String(m))) set[m] = 1; });
    if (MONTH_RE.test(String(thisMonth))) set[thisMonth] = 1;
    if (MONTH_RE.test(String(current))) set[current] = 1;
    return Object.keys(set).sort().reverse().concat(['all']);
  }

  /**
   * T-232 前端防呆：後端已遮罩；若文字中仍出現疑似完整身分證／居留證號，顯示時改成遮罩（不還原、不另外顯示明文）
   * 格式：1 英 + 1/2/8/9 + 8 數字；舊式居留證 2 英 + 8 數字。
   */
  const FULL_ID_RE = /(^|[^A-Za-z0-9])([A-Za-z](?:[1289]|[A-Za-z])\d{8})(?!\d)/g;
  function guardId(text) {
    if (text == null || text === '') return text == null ? '' : text;
    return String(text).replace(FULL_ID_RE, function (all, pre, id) {
      const s = id.toUpperCase();
      return pre + s.slice(0, 3) + '****' + s.slice(-2);
    });
  }

  function apiErrorMessage(res, data, fallback) {
    if (res && res.status === 401) return '登入已逾時，請重新登入工具箱後再試';
    if (res && res.status === 403) return (data && (data.error || data.message)) ? String(data.error || data.message) : '您沒有使用此功能的權限';
    if (res && res.status === 413) return (data && (data.error || data.message)) ? String(data.error || data.message) : '檔案太大：每個檔案需在 10MB 以內，總計需在 60MB 以內';
    if (data && (data.error || data.message)) return String(data.error || data.message);
    return fallback + (res ? '（HTTP ' + res.status + '）' : '');
  }

  function revoke(url) {
    if (url) {
      try { URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ }
    }
  }

  /* ---------- 樣式（scoped 於 #page-trust-rent 與燈箱） ---------- */

  function injectStyle() {
    if ($(STYLE_ID)) return;
    const css = [
      '#page-trust-rent{--tr-ink:#0f172a;--tr-sub:#475569;--tr-line:#e2e8f0;--tr-brand:#0f766e;--tr-brand-2:#14b8a6;--tr-bg:#f8fafc;}',
      '#page-trust-rent .tr-wrap{display:flex;flex-direction:column;gap:1.25rem;color:var(--tr-ink);}',
      '#page-trust-rent .tr-head{background:linear-gradient(135deg,#0f766e,#0e7490);color:#fff;border-radius:18px;padding:1.4rem 1.5rem;box-shadow:0 10px 24px -14px rgba(15,118,110,.6);}',
      '#page-trust-rent .tr-kicker{font-size:.8rem;letter-spacing:.12em;opacity:.85;margin:0 0 .3rem;}',
      '#page-trust-rent .tr-title{font-size:1.6rem;font-weight:800;margin:0;letter-spacing:.02em;}',
      '#page-trust-rent .tr-sub{margin:.45rem 0 0;font-size:.95rem;opacity:.92;line-height:1.6;}',
      '#page-trust-rent .tr-privacy{display:flex;gap:.75rem;align-items:flex-start;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:14px;padding:.95rem 1.1rem;color:#065f46;line-height:1.65;font-size:.95rem;}',
      '#page-trust-rent .tr-privacy-ico{font-size:1.35rem;line-height:1.2;flex:0 0 auto;}',
      '#page-trust-rent .tr-privacy strong{display:block;margin-bottom:.15rem;color:#064e3b;}',
      '#page-trust-rent .tr-card{background:#fff;border:1px solid var(--tr-line);border-radius:18px;padding:1.25rem 1.3rem;box-shadow:0 1px 2px rgba(15,23,42,.04);}',
      '#page-trust-rent .tr-sec-title{display:flex;align-items:center;gap:.5rem;font-size:1.2rem;font-weight:800;margin:0 0 1rem;color:var(--tr-ink);}',
      '#page-trust-rent .tr-sec-num{display:inline-flex;align-items:center;justify-content:center;width:1.75rem;height:1.75rem;border-radius:999px;background:var(--tr-brand);color:#fff;font-size:.9rem;}',
      '#page-trust-rent .tr-label{font-weight:700;font-size:.95rem;color:var(--tr-ink);}',
      '#page-trust-rent .tr-req{color:#dc2626;margin-left:.2rem;}',
      '#page-trust-rent .tr-upload{margin-top:1.1rem;display:flex;flex-direction:column;gap:.55rem;min-width:0;}',
      '#page-trust-rent .tr-drop{border:2px dashed #94a3b8;border-radius:14px;padding:1rem;background:var(--tr-bg);display:flex;flex-direction:column;gap:.6rem;min-width:0;transition:background .15s,border-color .15s;}',
      '#page-trust-rent .tr-drop.has-files{border-style:solid;border-color:var(--tr-brand-2);background:#f0fdfa;}',
      '#page-trust-rent .tr-drop.is-drag{border-style:dashed;border-color:var(--tr-brand);background:#ccfbf1;box-shadow:0 0 0 4px rgba(20,184,166,.25);}',
      '#page-trust-rent .tr-drop.is-error{border-color:#f87171;background:#fef2f2;}',
      '#page-trust-rent .tr-drop-lead{margin:0;font-size:.95rem;line-height:1.6;color:var(--tr-ink);}',
      '#page-trust-rent .tr-drop-lead b{color:var(--tr-brand);}',
      '#page-trust-rent .tr-drop-hint{margin:0;font-size:.82rem;color:var(--tr-sub);line-height:1.5;}',
      '#page-trust-rent .tr-drop-btns{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;}',
      '#page-trust-rent .tr-drop-or{font-size:.82rem;color:#64748b;}',
      '#page-trust-rent .tr-file-warn{font-size:.82rem;color:#9a3412;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:.4rem .55rem;margin:0;line-height:1.5;}',
      '#page-trust-rent .tr-file-pick{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:.4rem;border-radius:10px;padding:.6rem .9rem;background:#fff;border:1px solid #cbd5e1;font-weight:700;cursor:pointer;color:var(--tr-brand);font-size:.95rem;}',
      '#page-trust-rent .tr-file-pick--main{background:var(--tr-brand);border-color:var(--tr-brand);color:#fff;}',
      '#page-trust-rent .tr-file-pick:hover{background:#f0fdfa;}',
      '#page-trust-rent .tr-file-pick--main:hover{background:#115e59;}',
      '#page-trust-rent .tr-file-pick:focus-within{outline:2px solid var(--tr-brand-2);outline-offset:1px;}',
      '#page-trust-rent .tr-file-input{position:absolute;left:0;top:0;width:1px;height:1px;opacity:0;overflow:hidden;}',
      '#page-trust-rent .tr-file-count{margin:0;font-size:.85rem;color:var(--tr-sub);font-weight:600;}',
      '#page-trust-rent .tr-file-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr;gap:.5rem;min-width:0;}',
      '@media (min-width:720px){#page-trust-rent .tr-file-list{grid-template-columns:repeat(2,minmax(0,1fr));}}',
      '#page-trust-rent .tr-file-item{display:flex;align-items:center;gap:.65rem;min-width:0;background:#fff;border:1px solid var(--tr-line);border-radius:10px;padding:.45rem .55rem;}',
      '#page-trust-rent .tr-file-thumb{flex:0 0 auto;width:56px;height:56px;border-radius:8px;background:var(--tr-bg);border:1px solid var(--tr-line);overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:1.6rem;}',
      '#page-trust-rent .tr-file-thumb img{width:100%;height:100%;object-fit:cover;}',
      '#page-trust-rent .tr-file-info{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:.1rem;}',
      '#page-trust-rent .tr-file-name{font-size:.88rem;color:var(--tr-ink);font-weight:600;margin:0;overflow-wrap:anywhere;word-break:break-all;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
      '#page-trust-rent .tr-file-size{font-size:.78rem;color:var(--tr-sub);margin:0;}',
      '#page-trust-rent .tr-file-remove{flex:0 0 auto;border:1px solid #fecaca;background:#fff;color:#b91c1c;border-radius:8px;padding:.35rem .6rem;font-size:.82rem;font-weight:700;cursor:pointer;}',
      '#page-trust-rent .tr-file-remove:hover{background:#fef2f2;}',
      '#page-trust-rent .tr-file-remove[disabled]{opacity:.55;cursor:not-allowed;}',
      '#page-trust-rent .tr-file-msg{margin:0;padding:.55rem .75rem;border-radius:10px;background:#fff7ed;border:1px solid #fed7aa;color:#9a3412;font-size:.85rem;line-height:1.55;}',
      '#page-trust-rent .tr-file-msg[hidden]{display:none;}',
      '#page-trust-rent .tr-file-msg ul{margin:.2rem 0 0;padding-left:1.1rem;}',
      '#page-trust-rent .tr-file-msg li{overflow-wrap:anywhere;word-break:break-word;}',
      '#page-trust-rent .tr-actions{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;margin-top:1.1rem;}',
      '#page-trust-rent .tr-btn{display:inline-flex;align-items:center;justify-content:center;gap:.35rem;border-radius:10px;padding:.62rem 1.1rem;font-weight:700;font-size:.95rem;border:1px solid transparent;cursor:pointer;line-height:1.2;}',
      '#page-trust-rent .tr-btn[disabled]{opacity:.55;cursor:not-allowed;}',
      '#page-trust-rent .tr-btn--primary{background:var(--tr-brand);color:#fff;}',
      '#page-trust-rent .tr-btn--primary:not([disabled]):hover{background:#115e59;}',
      '#page-trust-rent .tr-btn--ghost{background:#fff;border-color:#cbd5e1;color:var(--tr-ink);}',
      '#page-trust-rent .tr-btn--ghost:not([disabled]):hover{background:#f1f5f9;}',
      '#page-trust-rent .tr-btn--sm{padding:.4rem .75rem;font-size:.85rem;border-radius:8px;}',
      '#page-trust-rent .tr-msg{margin:.2rem 0 0;padding:.65rem .85rem;border-radius:10px;font-size:.92rem;line-height:1.55;}',
      '#page-trust-rent .tr-msg[hidden]{display:none;}',
      '#page-trust-rent .tr-msg--ok{background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;}',
      '#page-trust-rent .tr-msg--err{background:#fef2f2;color:#991b1b;border:1px solid #fecaca;}',
      '#page-trust-rent .tr-msg--info{background:#f1f5f9;color:#334155;border:1px solid #e2e8f0;}',
      '#page-trust-rent .tr-toolbar{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;justify-content:space-between;margin-bottom:.9rem;}',
      '#page-trust-rent .tr-toolbar-left{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;min-width:0;}',
      '#page-trust-rent .tr-perm{display:inline-flex;align-items:center;gap:.35rem;border-radius:999px;padding:.3rem .75rem;font-size:.82rem;font-weight:700;}',
      '#page-trust-rent .tr-perm--sup{background:#eef2ff;color:#3730a3;border:1px solid #c7d2fe;}',
      '#page-trust-rent .tr-perm--self{background:#f1f5f9;color:#334155;border:1px solid #e2e8f0;}',
      '#page-trust-rent .tr-month-wrap{display:inline-flex;align-items:center;gap:.35rem;font-size:.85rem;font-weight:700;color:var(--tr-sub);}',
      '#page-trust-rent .tr-month{border:1px solid #cbd5e1;border-radius:8px;padding:.3rem .5rem;background:#fff;color:var(--tr-ink);font-size:.88rem;font-weight:700;}',
      '#page-trust-rent .tr-filters{display:flex;flex-wrap:wrap;gap:.4rem;margin-bottom:.9rem;}',
      '#page-trust-rent .tr-filters[hidden]{display:none;}',
      '#page-trust-rent .tr-chip{border:1px solid #cbd5e1;background:#fff;border-radius:999px;padding:.32rem .85rem;font-size:.85rem;font-weight:700;color:var(--tr-sub);cursor:pointer;}',
      '#page-trust-rent .tr-chip.is-active{background:var(--tr-brand);border-color:var(--tr-brand);color:#fff;}',
      '#page-trust-rent .tr-dash{margin:0 0 .9rem;border:1px solid var(--tr-line);border-radius:12px;background:var(--tr-bg);padding:.7rem .8rem .75rem;}',
      '#page-trust-rent .tr-dash[hidden]{display:none;}',
      '#page-trust-rent .tr-dash-title{margin:0 0 .2rem;font-size:.95rem;font-weight:800;color:var(--tr-ink);}',
      '#page-trust-rent .tr-dash-hint{margin:0 0 .55rem;font-size:.78rem;color:var(--tr-sub);line-height:1.45;}',
      '#page-trust-rent .tr-dash-scroll{overflow-x:auto;}',
      '#page-trust-rent .tr-dash-table{width:100%;border-collapse:collapse;font-size:.82rem;}',
      '#page-trust-rent .tr-dash-table th,#page-trust-rent .tr-dash-table td{padding:.28rem .4rem;text-align:right;white-space:nowrap;border-bottom:1px solid #e2e8f0;}',
      '#page-trust-rent .tr-dash-table th:first-child,#page-trust-rent .tr-dash-table td:first-child{text-align:left;font-weight:700;}',
      '#page-trust-rent .tr-dash-table th{color:#64748b;font-weight:700;font-size:.75rem;}',
      '#page-trust-rent .tr-dash-table tbody tr{cursor:pointer;}',
      '#page-trust-rent .tr-dash-table tbody tr:hover{background:#f0fdfa;}',
      '#page-trust-rent .tr-dash-table tbody tr.is-active{background:#ccfbf1;}',
      '#page-trust-rent .tr-dash-table tfoot td{font-weight:800;border-bottom:0;padding-top:.4rem;}',
      '#page-trust-rent .tr-dash-bar{display:block;height:.45rem;min-width:2.4rem;background:#e2e8f0;border-radius:999px;overflow:hidden;}',
      '#page-trust-rent .tr-dash-bar>span{display:block;height:100%;background:linear-gradient(90deg,#0f766e,#14b8a6);border-radius:999px;}',
      '#page-trust-rent .tr-dash-filter{margin:.45rem 0 0;font-size:.78rem;font-weight:700;color:#0f766e;}',
      '#page-trust-rent .tr-list{display:flex;flex-direction:column;gap:.85rem;}',
      '#page-trust-rent .tr-empty{text-align:center;color:#64748b;padding:1.6rem .5rem;font-size:.95rem;}',
      '#page-trust-rent .tr-item{border:1px solid var(--tr-line);border-radius:14px;padding:1rem 1.05rem;background:#fff;display:flex;flex-direction:column;gap:.55rem;}',
      '#page-trust-rent .tr-item-top{display:flex;flex-wrap:wrap;gap:.45rem .6rem;align-items:center;}',
      '#page-trust-rent .tr-item-name{font-size:1.1rem;font-weight:800;margin:0;color:var(--tr-ink);}',
      '#page-trust-rent .tr-item-id{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88rem;color:var(--tr-sub);}',
      '#page-trust-rent .tr-tag{display:inline-flex;align-items:center;border-radius:999px;padding:.18rem .6rem;font-size:.78rem;font-weight:800;border:1px solid transparent;white-space:nowrap;}',
      '#page-trust-rent .tr-tag--pending{background:#fffbeb;color:#92400e;border-color:#fde68a;}',
      '#page-trust-rent .tr-tag--processing{background:#eff6ff;color:#1d4ed8;border-color:#bfdbfe;}',
      '#page-trust-rent .tr-tag--done{background:#ecfdf5;color:#047857;border-color:#a7f3d0;}',
      '#page-trust-rent .tr-tag--failed{background:#fef2f2;color:#b91c1c;border-color:#fecaca;}',
      '#page-trust-rent .tr-tag--unknown{background:#f1f5f9;color:#475569;border-color:#e2e8f0;}',
      '#page-trust-rent .tr-tag--zone{background:#f5f3ff;color:#6d28d9;border-color:#ddd6fe;}',
      '#page-trust-rent .tr-meta{display:grid;grid-template-columns:1fr;gap:.3rem 1rem;margin:0;font-size:.9rem;}',
      '@media (min-width:720px){#page-trust-rent .tr-meta{grid-template-columns:repeat(2,minmax(0,1fr));}}',
      '#page-trust-rent .tr-meta-row{display:flex;gap:.4rem;min-width:0;}',
      '#page-trust-rent .tr-meta-row.tr-span2{grid-column:1/-1;}',
      '#page-trust-rent .tr-meta dt{color:#64748b;flex:0 0 auto;font-weight:600;}',
      '#page-trust-rent .tr-meta dd{margin:0;color:var(--tr-ink);word-break:break-word;min-width:0;white-space:pre-wrap;}',
      '#page-trust-rent .tr-sum-row{flex-wrap:wrap;}',
      '#page-trust-rent .tr-sum{white-space:normal;flex:1 1 12rem;}',
      '#page-trust-rent .tr-sum-list{list-style:disc;margin:0;padding:0 0 0 1.2rem;display:flex;flex-direction:column;gap:.15rem;min-width:0;}',
      '#page-trust-rent .tr-sum-item{min-width:0;overflow-wrap:anywhere;word-break:break-word;}',
      '#page-trust-rent .tr-sum-k{font-weight:700;color:#334155;}',
      '#page-trust-rent .tr-sum-blocked,#page-trust-rent .tr-sum-blocked .tr-sum-k{color:#dc2626;font-weight:800;}',
      '#page-trust-rent .tr-fail{background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:10px;padding:.5rem .7rem;font-size:.88rem;margin:0;white-space:pre-wrap;word-break:break-word;}',
      '#page-trust-rent .tr-item-recog-tag{font-size:.8rem;font-weight:700;color:#0e7490;margin-left:.25rem;}',
      '#page-trust-rent .tr-wait{margin:0;font-size:.88rem;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:.45rem .7rem;}',
      '#page-trust-rent .tr-warn{margin:0;font-size:.9rem;font-weight:700;color:#9a3412;background:#fff7ed;border:1.5px solid #fb923c;border-radius:10px;padding:.5rem .7rem;overflow-wrap:anywhere;word-break:break-word;}',
      '#page-trust-rent .tr-missing{margin:0;font-size:.88rem;font-weight:700;color:#991b1b;background:#fef2f2;border:1px dashed #f87171;border-radius:10px;padding:.45rem .7rem;}',
      '#page-trust-rent .tr-recog{border:1px solid #bae6fd;background:#f0f9ff;border-radius:10px;padding:.55rem .75rem;display:flex;flex-direction:column;gap:.3rem;min-width:0;}',
      '#page-trust-rent .tr-recog-title{margin:0;font-weight:800;font-size:.9rem;color:#075985;}',
      '#page-trust-rent .tr-recog .tr-meta{font-size:.88rem;}',
      '#page-trust-rent .tr-filled{margin:0;font-size:.78rem;color:#0e7490;}',
      '#page-trust-rent .tr-up{display:flex;flex-direction:column;gap:.3rem;min-width:0;font-size:.88rem;}',
      '#page-trust-rent .tr-up-title{margin:0;font-weight:700;color:#475569;}',
      '#page-trust-rent .tr-up-list{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.35rem;min-width:0;}',
      '#page-trust-rent .tr-up-item{display:inline-flex;flex-wrap:wrap;align-items:center;gap:.3rem;max-width:100%;min-width:0;background:#f8fafc;border:1px solid var(--tr-line);border-radius:8px;padding:.2rem .5rem;}',
      '#page-trust-rent .tr-up-name{min-width:0;overflow-wrap:anywhere;word-break:break-all;color:var(--tr-ink);}',
      '#page-trust-rent .tr-up-cat{font-size:.75rem;font-weight:800;color:#0f766e;background:#ccfbf1;border-radius:999px;padding:.05rem .45rem;white-space:nowrap;}',
      '#page-trust-rent .tr-up-cat--bad{color:#991b1b;background:#fee2e2;}',
      '#page-trust-rent .tr-cleared{display:inline-flex;align-self:flex-start;align-items:center;gap:.3rem;background:#dcfce7;color:#166534;border:1px solid #86efac;border-radius:999px;padding:.25rem .7rem;font-size:.82rem;font-weight:800;}',
      '#page-trust-rent .tr-shot{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;}',
      '#page-trust-rent .tr-shot-thumb{width:96px;height:72px;border-radius:8px;border:1px solid var(--tr-line);background:var(--tr-bg);overflow:hidden;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:.72rem;cursor:pointer;padding:0;}',
      '#page-trust-rent .tr-shot-thumb img{width:100%;height:100%;object-fit:cover;}',
      '@media (max-width:639px){#page-trust-rent .tr-head{padding:1.1rem 1.1rem;border-radius:14px;}#page-trust-rent .tr-title{font-size:1.3rem;}#page-trust-rent .tr-card{padding:1rem .95rem;border-radius:14px;}#page-trust-rent .tr-actions .tr-btn--primary{width:100%;}}',
      /* 燈箱：掛在 body 下，用獨立前綴 */
      '.tr-modal{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(15,23,42,.78);}',
      '.tr-modal[hidden]{display:none;}',
      '.tr-modal-box{position:relative;background:#fff;border-radius:14px;max-width:min(1100px,96vw);max-height:92vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.35);}',
      '.tr-modal-bar{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.6rem .9rem;border-bottom:1px solid #e2e8f0;font-weight:800;color:#0f172a;font-size:.95rem;}',
      '.tr-modal-close{border:0;background:#f1f5f9;border-radius:999px;width:2.1rem;height:2.1rem;font-size:1.1rem;cursor:pointer;color:#0f172a;flex:0 0 auto;}',
      '.tr-modal-close:hover{background:#e2e8f0;}',
      '.tr-modal-body{overflow:auto;display:flex;align-items:center;justify-content:center;background:#0f172a;min-width:min(320px,90vw);min-height:200px;}',
      '.tr-modal-body img{display:block;max-width:100%;max-height:calc(92vh - 3.4rem);object-fit:contain;}',
      '.tr-modal-status{color:#e2e8f0;padding:2rem 1rem;font-size:.95rem;text-align:center;}'
    ].join('\n');
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ---------- 返回按鈕 ---------- */

  function syncBackBtn() {
    const btn = $('tr-back-btn');
    if (!btn) return;
    const back = getBack();
    btn.textContent = back === 'rentmanager' ? '← 返回租管師專區' : '← 返回業務專區';
    btn.onclick = function () {
      if (typeof window.showPage === 'function') window.showPage(getBack());
    };
  }

  /* ---------- 版面 ---------- */

  function buildHeader() {
    const head = el('header', 'tr-head');
    head.appendChild(el('p', 'tr-kicker', '星鴻社宅工具箱'));
    head.appendChild(el('h2', 'tr-title', '🔍 信任租調閱申請'));
    head.appendChild(el('p', 'tr-sub', '一次上傳承租同意書與身分證正反面，系統自動辨識每個檔案並排入調閱；完成後可在下方清單查看辨識結果與違例紀錄截圖。'));
    return head;
  }

  function buildPrivacy() {
    const box = el('div', 'tr-privacy');
    box.setAttribute('role', 'note');
    box.appendChild(el('span', 'tr-privacy-ico', '🔒'));
    const txt = el('div');
    txt.appendChild(el('strong', null, '個資保護說明'));
    txt.appendChild(el('span', null, '調閱完成並回寫結果後，系統將自動永久刪除所有上傳的原始檔案（承租同意書、身分證等照片與 PDF），僅保留違例紀錄截圖、辨識結果與查詢紀錄；紀錄僅限申請人本人、所屬處長與區主管等授權人員可檢視，承租人姓名與證號一律隱碼顯示。'));
    box.appendChild(txt);
    return box;
  }

  function buildPickButton(opts) {
    const pick = el('label', 'tr-file-pick' + (opts.main ? ' tr-file-pick--main' : ''));
    pick.appendChild(el('span', null, opts.text));
    const input = el('input', 'tr-file-input');
    input.type = 'file';
    input.id = opts.id;
    input.accept = opts.accept;
    if (opts.multiple) input.multiple = true;
    if (opts.capture) input.setAttribute('capture', opts.capture);
    input.setAttribute('aria-label', opts.aria);
    input.addEventListener('change', function () {
      const list = input.files ? Array.prototype.slice.call(input.files) : [];
      addFiles(list);
      input.value = '';
    });
    pick.appendChild(input);
    return pick;
  }

  /** 單一多檔上傳區：選擇（可多選）／拍照／拖放，可分次追加 */
  function buildUploadArea() {
    const wrap = el('div', 'tr-upload');
    const lab = el('span', 'tr-label', '上傳檔案');
    lab.id = 'tr-upload-label';
    lab.appendChild(el('span', 'tr-req', '*'));
    wrap.appendChild(lab);

    const drop = el('div', 'tr-drop');
    drop.id = 'tr-drop';
    drop.setAttribute('role', 'group');
    drop.setAttribute('aria-labelledby', 'tr-upload-label');

    const lead = el('p', 'tr-drop-lead');
    lead.appendChild(document.createTextNode('請一次上傳'));
    lead.appendChild(el('b', null, '承租同意書、身分證正面、身分證反面'));
    lead.appendChild(document.createTextNode('（可以是照片或 PDF，同意書與身分證在同一個 PDF 也可以），'));
    lead.appendChild(el('b', null, '系統會自動辨識'));
    lead.appendChild(document.createTextNode('每個檔案。'));
    drop.appendChild(lead);
    drop.appendChild(el('p', 'tr-drop-hint', '支援照片（JPG、PNG、HEIC 等）與 PDF；每檔 10MB 以內、最多 ' + MAX_FILES + ' 個檔案、合計 60MB 以內。可分次追加，也可以把檔案拖曳到這裡。'));
    drop.appendChild(el('p', 'tr-file-warn', '⚠️ 建議身分證影像加註「僅供星鴻信任租調閱使用」浮水印'));

    const btns = el('div', 'tr-drop-btns');
    btns.appendChild(buildPickButton({ id: 'tr-files-input', text: '📁 選擇檔案（可多選）', accept: PICK_ACCEPT, multiple: true, main: true, aria: '選擇要上傳的檔案（可多選）' }));
    btns.appendChild(buildPickButton({ id: 'tr-camera-input', text: '📷 拍照', accept: 'image/*', capture: 'environment', aria: '拍照上傳' }));
    btns.appendChild(el('span', 'tr-drop-or', '或拖曳檔案到此區'));
    drop.appendChild(btns);

    const count = el('p', 'tr-file-count', '尚未選擇檔案');
    count.id = 'tr-file-count';
    count.setAttribute('aria-live', 'polite');
    drop.appendChild(count);

    const list = el('ul', 'tr-file-list');
    list.id = 'tr-file-list';
    drop.appendChild(list);

    let depth = 0;
    const hasFiles = function (ev) {
      const dt = ev.dataTransfer;
      if (!dt) return false;
      const types = dt.types ? Array.prototype.slice.call(dt.types) : [];
      return types.indexOf('Files') >= 0 || (dt.files && dt.files.length > 0);
    };
    drop.addEventListener('dragenter', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      depth++;
      drop.classList.add('is-drag');
    });
    drop.addEventListener('dragover', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = state.submitting ? 'none' : 'copy';
      drop.classList.add('is-drag');
    });
    drop.addEventListener('dragleave', function () {
      depth = Math.max(0, depth - 1);
      if (!depth) drop.classList.remove('is-drag');
    });
    drop.addEventListener('drop', function (ev) {
      ev.preventDefault();
      depth = 0;
      drop.classList.remove('is-drag');
      const files = ev.dataTransfer && ev.dataTransfer.files ? Array.prototype.slice.call(ev.dataTransfer.files) : [];
      if (files.length) addFiles(files);
    });
    wrap.appendChild(drop);

    const msg = el('div', 'tr-file-msg');
    msg.id = 'tr-file-msg';
    msg.hidden = true;
    msg.setAttribute('role', 'alert');
    wrap.appendChild(msg);
    return wrap;
  }

  function buildForm() {
    const card = el('section', 'tr-card');
    card.setAttribute('aria-labelledby', 'tr-form-title');
    const h = el('h3', 'tr-sec-title');
    h.id = 'tr-form-title';
    h.appendChild(el('span', 'tr-sec-num', '1'));
    h.appendChild(el('span', null, '新增信任租調閱申請'));
    card.appendChild(h);

    const form = el('form');
    form.id = 'tr-form';
    form.noValidate = true;
    form.autocomplete = 'off';

    /* 表單只有檔案上傳區（承租人資料全由系統從檔案辨識） */
    form.appendChild(buildUploadArea());

    const actions = el('div', 'tr-actions');
    const submit = el('button', 'tr-btn tr-btn--primary', '送出調閱申請');
    submit.type = 'submit';
    submit.id = 'tr-submit';
    actions.appendChild(submit);
    const reset = el('button', 'tr-btn tr-btn--ghost', '清空');
    reset.type = 'button';
    reset.id = 'tr-reset';
    reset.addEventListener('click', function () { resetForm(); setFormMsg('', ''); });
    actions.appendChild(reset);
    form.appendChild(actions);

    const msg = el('p', 'tr-msg');
    msg.id = 'tr-form-msg';
    msg.hidden = true;
    msg.setAttribute('role', 'status');
    msg.setAttribute('aria-live', 'polite');
    form.appendChild(msg);

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      submitForm();
    });
    card.appendChild(form);
    return card;
  }

  function buildListSection() {
    const card = el('section', 'tr-card');
    card.setAttribute('aria-labelledby', 'tr-list-title');
    const h = el('h3', 'tr-sec-title');
    h.id = 'tr-list-title';
    h.appendChild(el('span', 'tr-sec-num', '2'));
    h.appendChild(el('span', null, '調閱紀錄清單'));
    card.appendChild(h);

    const bar = el('div', 'tr-toolbar');
    const left = el('div', 'tr-toolbar-left');
    const perm = el('span', 'tr-perm tr-perm--self', '僅顯示您本人送出的調閱紀錄');
    perm.id = 'tr-perm';
    left.appendChild(perm);
    /* T-232 月份篩選（所有人都顯示） */
    const monthWrap = el('label', 'tr-month-wrap');
    monthWrap.appendChild(el('span', 'tr-month-label', '月份'));
    const monthSel = el('select', 'tr-month');
    monthSel.id = 'tr-month';
    monthSel.setAttribute('aria-label', '月份篩選');
    monthSel.addEventListener('change', function () {
      const v = monthSel.value === 'all' || MONTH_RE.test(monthSel.value) ? monthSel.value : 'all';
      if (v === state.month) return;
      state.month = v;
      loadList();
    });
    monthWrap.appendChild(monthSel);
    left.appendChild(monthWrap);
    bar.appendChild(left);
    const refresh = el('button', 'tr-btn tr-btn--ghost tr-btn--sm', '🔄 重新整理');
    refresh.type = 'button';
    refresh.id = 'tr-refresh';
    refresh.addEventListener('click', function () { loadList(); });
    bar.appendChild(refresh);
    card.appendChild(bar);

    const filters = el('div', 'tr-filters');
    filters.id = 'tr-filters';
    filters.hidden = true;
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '狀態篩選');
    STATUS_FILTERS.forEach(function (sf) {
      const b = el('button', 'tr-chip' + (sf.code === state.status ? ' is-active' : ''), sf.label);
      b.type = 'button';
      b.dataset.status = sf.code;
      b.setAttribute('aria-pressed', sf.code === state.status ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (state.status === sf.code) return;
        state.status = sf.code;
        syncFilterChips();
        loadList();
      });
      filters.appendChild(b);
    });
    card.appendChild(filters);

    const dash = el('div', 'tr-dash');
    dash.id = 'tr-dash';
    dash.hidden = true;
    dash.setAttribute('aria-label', '各處所調閱件數');
    card.appendChild(dash);

    const msg = el('p', 'tr-msg');
    msg.id = 'tr-list-msg';
    msg.hidden = true;
    msg.setAttribute('role', 'status');
    card.appendChild(msg);

    const list = el('div', 'tr-list');
    list.id = 'tr-list';
    card.appendChild(list);
    return card;
  }

  function mount() {
    const app = $(APP_ID);
    if (!app) return false;
    if (state.mounted && app.querySelector('#tr-form')) return true;
    injectStyle();
    app.textContent = '';
    const wrap = el('div', 'tr-wrap');
    wrap.appendChild(buildHeader());
    wrap.appendChild(buildPrivacy());
    wrap.appendChild(buildForm());
    wrap.appendChild(buildListSection());
    app.appendChild(wrap);
    state.mounted = true;
    watchPageHidden();
    return true;
  }

  /* ---------- 表單 ---------- */

  function setFormMsg(text, kind) {
    const m = $('tr-form-msg');
    if (!m) return;
    m.textContent = text || '';
    m.hidden = !text;
    m.className = 'tr-msg' + (kind ? ' tr-msg--' + kind : '');
  }

  function fileKind(file) {
    const type = String(file.type || '').toLowerCase();
    const name = String(file.name || '');
    if (type === 'application/pdf') return 'pdf';
    if (/^image\//.test(type)) return 'image';
    if (!type || type === 'application/octet-stream') {
      if (/\.pdf$/i.test(name)) return 'pdf';
      if (ALLOWED_EXT.test(name)) return 'image';
    }
    return '';
  }

  function fileKey(file) {
    return String(file.name || '') + '|' + file.size + '|' + (file.lastModified || 0);
  }

  function totalBytes() {
    return state.files.reduce(function (s, f) { return s + (f.file.size || 0); }, 0);
  }

  function showFileIssues(issues) {
    const box = $('tr-file-msg');
    if (!box) return;
    box.textContent = '';
    if (!issues || !issues.length) {
      box.hidden = true;
      return;
    }
    box.appendChild(el('strong', null, '下列檔案未加入：'));
    const ul = el('ul');
    issues.forEach(function (t) { ul.appendChild(el('li', null, t)); });
    box.appendChild(ul);
    box.hidden = false;
  }

  /** 加入檔案（可分次追加）；不合格者不加入並逐一說明原因 */
  function addFiles(list) {
    if (state.submitting) return;
    const issues = [];
    let total = totalBytes();
    let added = 0;
    (list || []).forEach(function (file) {
      if (!file) return;
      const name = file.name || '（未命名檔案）';
      const key = fileKey(file);
      if (state.files.some(function (f) { return f.key === key; })) {
        issues.push('「' + name + '」已在清單中，不重複加入');
        return;
      }
      const kind = fileKind(file);
      if (!kind) {
        issues.push('「' + name + '」格式不支援，只接受照片或 PDF');
        return;
      }
      if (!(file.size > 0)) {
        issues.push('「' + name + '」是空檔案');
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        issues.push('「' + name + '」超過 10MB（' + formatBytes(file.size) + '），請壓縮或重新拍攝');
        return;
      }
      if (state.files.length >= MAX_FILES) {
        issues.push('「' + name + '」超過最多 ' + MAX_FILES + ' 個檔案的上限');
        return;
      }
      if (total + file.size > MAX_TOTAL_BYTES) {
        issues.push('「' + name + '」加入後總大小會超過 60MB 上限（目前已 ' + formatBytes(total) + '）');
        return;
      }
      let url = '';
      if (kind === 'image' && !NO_PREVIEW_EXT.test(name) && !/hei[cf]|tiff/i.test(file.type || '')) {
        try { url = URL.createObjectURL(file); } catch (e) { url = ''; }
      }
      state.files.push({ uid: ++state.fileUid, file: file, url: url, key: key, kind: kind });
      total += file.size;
      added++;
    });
    showFileIssues(issues);
    if (added) {
      const drop = $('tr-drop');
      if (drop) drop.classList.remove('is-error');
    }
    renderFileList();
  }

  function removeFile(uid) {
    if (state.submitting) return;
    const idx = state.files.findIndex(function (f) { return f.uid === uid; });
    if (idx < 0) return;
    revoke(state.files[idx].url);
    state.files.splice(idx, 1);
    showFileIssues([]);
    renderFileList();
  }

  function clearFiles() {
    state.files.forEach(function (f) { revoke(f.url); });
    state.files = [];
    showFileIssues([]);
    renderFileList();
  }

  function renderFileList() {
    const list = $('tr-file-list');
    const count = $('tr-file-count');
    const drop = $('tr-drop');
    if (!list) return;
    list.textContent = '';
    state.files.forEach(function (f, i) {
      const li = el('li', 'tr-file-item');
      li.dataset.uid = String(f.uid);
      const thumb = el('div', 'tr-file-thumb');
      if (f.url) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = f.url;
        img.addEventListener('error', function () {
          thumb.textContent = '🖼️';
        }, { once: true });
        thumb.appendChild(img);
      } else {
        thumb.textContent = f.kind === 'pdf' ? '📄' : '🖼️';
        thumb.setAttribute('aria-hidden', 'true');
      }
      li.appendChild(thumb);
      const info = el('div', 'tr-file-info');
      const nm = el('p', 'tr-file-name', f.file.name || ('檔案 ' + (i + 1)));
      nm.title = f.file.name || '';
      info.appendChild(nm);
      info.appendChild(el('p', 'tr-file-size', (f.kind === 'pdf' ? 'PDF' : '照片') + ' · ' + formatBytes(f.file.size)));
      li.appendChild(info);
      const rm = el('button', 'tr-file-remove', '移除');
      rm.type = 'button';
      rm.disabled = state.submitting;
      rm.setAttribute('aria-label', '移除 ' + (f.file.name || ('檔案 ' + (i + 1))));
      rm.addEventListener('click', function () { removeFile(f.uid); });
      li.appendChild(rm);
      list.appendChild(li);
    });
    if (count) {
      count.textContent = state.files.length
        ? '已選 ' + state.files.length + ' / ' + MAX_FILES + ' 個檔案，共 ' + formatBytes(totalBytes())
        : '尚未選擇檔案';
    }
    if (drop) drop.classList.toggle('has-files', state.files.length > 0);
  }

  function resetForm() {
    const form = $('tr-form');
    if (form) form.reset();
    clearFiles();
    const drop = $('tr-drop');
    if (drop) drop.classList.remove('is-error', 'is-drag');
  }

  function setSubmitting(on) {
    state.submitting = on;
    const btn = $('tr-submit');
    if (btn) {
      btn.disabled = on;
      btn.textContent = on ? '送出中，請稍候…' : '送出調閱申請';
    }
    const reset = $('tr-reset');
    if (reset) reset.disabled = on;
    ['tr-files-input', 'tr-camera-input'].forEach(function (id) {
      const inp = $(id);
      if (inp) inp.disabled = on;
    });
    Array.prototype.forEach.call(document.querySelectorAll('#tr-file-list .tr-file-remove'), function (b) { b.disabled = on; });
  }

  async function submitForm() {
    if (state.submitting) return;
    const token = getToken();
    if (!token) {
      setFormMsg('請先登入工具箱後再送出', 'err');
      return;
    }
    if (!state.files.length) {
      setFormMsg('請上傳承租同意書與身分證正反面的檔案', 'err');
      const drop = $('tr-drop');
      if (drop) {
        drop.classList.add('is-error');
        if (drop.scrollIntoView) drop.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (state.files.length > MAX_FILES || totalBytes() > MAX_TOTAL_BYTES) {
      setFormMsg('檔案超過上限：最多 ' + MAX_FILES + ' 個、合計 60MB 以內，請移除部分檔案', 'err');
      return;
    }
    /* 只送 source_zone 與 files；承租人姓名／身分證字號／地址由系統辨識（Worker 空白寫入空字串） */
    const fd = new FormData();
    fd.append('source_zone', sourceZone());
    const sending = state.files.slice();
    sending.forEach(function (f, i) {
      const fallback = '檔案' + (i + 1) + (f.kind === 'pdf' ? '.pdf' : '.jpg');
      fd.append('files', f.file, f.file.name || fallback);
    });

    setSubmitting(true);
    setFormMsg('上傳中，請勿關閉頁面…', 'info');
    try {
      const res = await fetch(API_BASE + '/api/requests', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        body: fd,
        cache: 'no-store'
      });
      const data = await res.json().catch(function () { return null; });
      if (!res.ok || (data && data.ok === false)) {
        setFormMsg(apiErrorMessage(res, data, '送出失敗，請稍後再試'), 'err');
        return;
      }
      state.submitting = false;
      resetForm();
      setFormMsg('✅ 已送出信任租調閱申請（共 ' + sending.length + ' 個檔案），系統將自動辨識並排入調閱，結果會顯示在下方清單。', 'ok');
      loadList();
    } catch (e) {
      setFormMsg('網路連線失敗，請確認網路後再試', 'err');
    } finally {
      setSubmitting(false);
    }
  }

  /* ---------- 清單 ---------- */

  function setListMsg(text, kind) {
    const m = $('tr-list-msg');
    if (!m) return;
    m.textContent = text || '';
    m.hidden = !text;
    m.className = 'tr-msg' + (kind ? ' tr-msg--' + kind : '');
  }

  function syncFilterChips() {
    const box = $('tr-filters');
    if (!box) return;
    box.hidden = !state.isSupervisor;
    Array.prototype.forEach.call(box.querySelectorAll('.tr-chip'), function (b) {
      const on = (b.dataset.status || '') === state.status;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  /** T-232：權限標籤依 view_scope 顯示 */
  function permText(scope, label) {
    const lb = str(label);
    if (scope === 'all') return '👑 全部檢視：可查看全部調閱紀錄';
    if (scope === 'area') return '🗺️ 區主管檢視：可查看' + (lb ? '「' + lb + '」' : '轄區') + '各處與您本人送出的調閱紀錄';
    if (scope === 'office') return '🏢 處長檢視：可查看' + (lb ? '「' + lb + '」' : '本處') + '與您本人送出的調閱紀錄';
    return '👤 僅顯示您本人送出的調閱紀錄';
  }

  function syncPerm() {
    const perm = $('tr-perm');
    if (perm) {
      perm.className = 'tr-perm ' + (state.isSupervisor ? 'tr-perm--sup' : 'tr-perm--self');
      perm.dataset.scope = state.viewScope;
      perm.textContent = permText(state.viewScope, state.scopeLabel);
    }
    syncFilterChips();
    syncMonthSelect();
  }

  function syncMonthSelect() {
    const sel = $('tr-month');
    if (!sel) return;
    const opts = monthOptions(state.months, state.month, taipeiMonth());
    const want = opts.join('|');
    if (sel.dataset.opts !== want) {
      sel.textContent = '';
      opts.forEach(function (m) {
        const o = document.createElement('option');
        o.value = m;
        o.textContent = m === 'all' ? '全部' : m;
        sel.appendChild(o);
      });
      sel.dataset.opts = want;
    }
    sel.value = state.month || 'all';
  }

  function revokeThumbs() {
    Object.keys(state.thumbUrls).forEach(function (k) { revoke(state.thumbUrls[k]); });
    state.thumbUrls = {};
  }

  function metaRow(dl, label, value, span2) {
    if (!value) return;
    const row = el('div', 'tr-meta-row' + (span2 ? ' tr-span2' : ''));
    row.appendChild(el('dt', null, label + '：'));
    row.appendChild(el('dd', null, value));
    dl.appendChild(row);
  }

  /* ---------- 違例摘要：精簡條列（申請人／BLL／東吳評等／罰單紀錄＋不可包租） ---------- */

  const SEE_SHOT = '請看截圖';

  function toHalfDigits(s) {
    return String(s).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
  }

  /** 去重用的正規化鍵：去空白與標點 */
  function reasonKey(s) {
    return toHalfDigits(s).replace(/[\s「」『』"'“”‘’（）()：:，,。.；;、！!]/g, '').toUpperCase();
  }

  /** 原因分類：bll／grade／ticket，其餘回傳 '' */
  function reasonCat(s) {
    const t = String(s);
    if (/BLL/i.test(t)) return 'bll';
    if (/東吳/.test(t) && /評等/.test(t)) return 'grade';
    if (/罰單|線上繳/.test(t)) return 'ticket';
    return '';
  }

  /** 罰單文字 → 不可線上繳筆數；無法判斷回傳 null（不猜） */
  function ticketBlockedCount(text) {
    const t = toHalfDigits(str(text));
    if (!t || t === SEE_SHOT || /查詢失敗|失敗|請看截圖/.test(t)) return null;
    const m = t.match(/不可線上繳(?:款|費)?(?:罰單)?\s*(\d+)\s*筆/);
    if (m) return Number(m[1]);
    if (/^(無|查無資料|查無)/.test(t)) return 0;
    return null;
  }

  /**
   * 解析違例摘要（新格式一項一行／舊格式整段）。
   * 回傳 { ok, applicant, bll, grade, ticket, reasons }；ok=false 表示 BLL 與東吳評等都解析不出來（顯示原文）。
   */
  function parseViolationSummary(raw) {
    const text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const robot = [];
    const rest = [];
    lines.forEach(function (ln) {
      const m = ln.match(/^[ \t　]*不可包租[ \t　]*[:：][ \t　]*(.*)$/);
      if (m) {
        m[1].split(/[、；;，,]/).forEach(function (r) { r = r.trim().replace(/[。.]+$/, ''); if (r) robot.push(r); });
      } else {
        rest.push(ln);
      }
    });
    const body = rest.join('\n');

    let applicant = '';
    const am = body.match(/申請人[ \t　]*[:：]?[ \t　]*([^，,。\n；;]+)/);
    if (am) applicant = am[1].trim();

    let bll = '';
    const bre = /BLL[ \t　]*[:：][ \t　]*([^\s，,。\n；;]*)/gi;
    let bm;
    while ((bm = bre.exec(body))) {
      const v = bm[1];
      if (/^是/.test(v)) { bll = '是'; break; }
      if (/^否/.test(v)) { bll = '否'; break; }
    }

    let grade = '';
    /* 「東吳評等」後面緊接 B 是另一個欄位（東吳評等B），排除；「東吳評分」不符合「評等」 */
    const gre = /東吳評等(?![BＢ])[ \t　]*[:：]?[ \t　]*([A-Za-zＡ-Ｚａ-ｚ])(?![A-Za-zＡ-Ｚａ-ｚ])/g;
    let gm;
    if ((gm = gre.exec(body))) {
      grade = gm[1].replace(/[Ａ-Ｚａ-ｚ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).toUpperCase();
    }

    let ticket = '';
    const tm = body.match(/(?:^|\n)[ \t　]*罰單紀錄[ \t　]*[:：][ \t　]*([^\n]*)/);
    if (tm && tm[1].trim()) {
      ticket = tm[1].trim();
    } else {
      const om = body.match(/(?:監理站罰單(?:紀錄)?|罰單紀錄)[ \t　]*[:：]?[ \t　]*([^。\n]+)/);
      if (om && om[1].trim()) ticket = om[1].trim().replace(/^[，,；;]+/, '').trim();
    }

    /* 前端自行判斷三項，再與機器人寫的原因合併去重 */
    const reasons = [];
    const seenCat = {};
    const seenKey = {};
    const add = function (r, cat) {
      const k = reasonKey(r);
      if (!k || seenKey[k]) return;
      if (cat && seenCat[cat]) return;
      seenKey[k] = 1;
      if (cat) seenCat[cat] = 1;
      reasons.push(r);
    };
    if (bll === '是') add('BLL 為「是」', 'bll');
    if (/^[DEF]$/.test(grade)) add('東吳評等 ' + grade, 'grade');
    const blocked = ticketBlockedCount(ticket);
    if (blocked != null && blocked > 3) add('監理站不可線上繳款罰單 ' + blocked + ' 筆（超過 3 筆）', 'ticket');
    robot.forEach(function (r) { add(r, reasonCat(r)); });

    return {
      ok: !!(bll || grade),
      applicant: applicant,
      bll: bll,
      grade: grade,
      ticket: ticket,
      reasons: reasons
    };
  }

  /** 違例摘要列：解析成功顯示條列，否則照原文 */
  function summaryRow(dl, raw) {
    if (!raw) return;
    const p = parseViolationSummary(raw);
    if (!p.ok) { metaRow(dl, '違例摘要', raw, true); return; }
    const row = el('div', 'tr-meta-row tr-span2 tr-sum-row');
    row.appendChild(el('dt', null, '違例摘要：'));
    const dd = el('dd', 'tr-sum');
    const ul = el('ul', 'tr-sum-list');
    const li = function (label, value, cls) {
      const n = el('li', 'tr-sum-item' + (cls ? ' ' + cls : ''));
      n.appendChild(el('span', 'tr-sum-k', label + '：'));
      n.appendChild(el('span', 'tr-sum-v', value));
      ul.appendChild(n);
      return n;
    };
    li('申請人', p.applicant || SEE_SHOT).dataset.k = 'applicant';
    li('BLL', p.bll || SEE_SHOT).dataset.k = 'bll';
    li('東吳評等', p.grade || SEE_SHOT).dataset.k = 'grade';
    li('罰單紀錄', p.ticket || SEE_SHOT).dataset.k = 'ticket';
    if (p.reasons.length) {
      const b = li('不可包租', p.reasons.join('、'), 'tr-sum-blocked');
      b.dataset.k = 'blocked';
      b.setAttribute('role', 'alert');
    }
    dd.appendChild(ul);
    row.appendChild(dd);
    dl.appendChild(row);
  }

  function isTrue(v) { return v === true || v === 1 || v === '1' || v === 'true'; }

  function catLabel(c) {
    const k = str(c).toLowerCase();
    return CATEGORY_LABELS[k] || CATEGORY_LABELS.other;
  }

  function asObj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
  function asArr(v) { return Array.isArray(v) ? v : []; }

  /** 依檔案序號彙整機器人辨識的類別（recognition.files 與 files[].category／categories） */
  function categoriesByIndex(it, recog) {
    const map = {};
    const add = function (idx, c) {
      const k = String(idx);
      const v = str(c).toLowerCase();
      if (!v || k === '' || k === 'undefined' || k === 'null') return;
      if (!map[k]) map[k] = [];
      if (map[k].indexOf(v) < 0) map[k].push(v);
    };
    const collect = function (f) {
      if (!f || typeof f !== 'object') return;
      if (Array.isArray(f.categories) && f.categories.length) {
        if (str(f.category).toLowerCase() === 'combined') add(f.index, 'combined');
        f.categories.forEach(function (c) { add(f.index, c); });
      } else if (f.category) {
        add(f.index, f.category);
      }
    };
    asArr(recog && recog.files).forEach(collect);
    asArr(it.files).forEach(collect);
    return map;
  }

  function describeCats(cats) {
    if (!cats || !cats.length) return '';
    const parts = cats.filter(function (c) { return c !== 'combined'; }).map(catLabel);
    if (cats.indexOf('combined') >= 0) {
      return parts.length ? CATEGORY_LABELS.combined + '（' + parts.join('、') + '）' : CATEGORY_LABELS.combined;
    }
    return parts.join('、');
  }

  function buildUploadedFiles(it, recog) {
    const files = asArr(it.files).filter(function (f) { return f && typeof f === 'object'; });
    if (!files.length) return null;
    const box = el('div', 'tr-up');
    box.appendChild(el('p', 'tr-up-title', '上傳檔案：' + files.length + ' 個'));
    const cats = categoriesByIndex(it, recog);
    const ul = el('ul', 'tr-up-list');
    files.forEach(function (f, i) {
      const li = el('li', 'tr-up-item');
      const idx = f.index != null ? f.index : i + 1;
      li.appendChild(el('span', 'tr-up-name', guardId(str(f.name)) || ('檔案 ' + idx)));
      const c = cats[String(idx)];
      if (c && c.length) {
        const bad = c.length === 1 && (c[0] === 'unreadable' || c[0] === 'other');
        li.appendChild(el('span', 'tr-up-cat' + (bad ? ' tr-up-cat--bad' : ''), '🤖 ' + describeCats(c)));
      }
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  function buildItem(it) {
    const id = pick(it, ['id', 'request_id']);
    const status = str(it.status).toLowerCase();
    const card = el('article', 'tr-item');
    const recog = asObj(it.recognition);
    const isMulti = str(it.upload_mode).toLowerCase() === 'multi';
    const filled = asArr(it.recognized_filled).map(function (x) { return str(x); });

    const top = el('div', 'tr-item-top');
    const typedName = pick(it, ['tenant_name']);
    const recogName = pick(recog, ['tenant_name']);
    /* 有姓名（同事填寫或 Worker 補上）照常顯示；只有辨識姓名加註（辨識）；都空白顯示「待辨識」 */
    const nameH = el('h4', 'tr-item-name', typedName || recogName || '待辨識');
    if (!typedName && recogName) nameH.appendChild(el('span', 'tr-item-recog-tag', '（辨識）'));
    top.appendChild(nameH);
    const idNo = guardId(pick(it, ['tenant_id_number', 'tenant_id_no', 'tenant_id']));
    if (idNo) top.appendChild(el('span', 'tr-item-id', idNo));
    const statusKey = STATUS_LABELS[status] ? status : 'unknown';
    top.appendChild(el('span', 'tr-tag tr-tag--' + statusKey, STATUS_LABELS[status] || (status || '未知狀態')));
    const zone = str(it.source_zone).toLowerCase();
    if (zone) top.appendChild(el('span', 'tr-tag tr-tag--zone', ZONE_LABELS[zone] || zone));
    card.appendChild(top);

    const dl = el('dl', 'tr-meta');
    const applicant = pick(it, ['applicant_name', 'requester_name', 'user_name']);
    const dept = pick(it, ['applicant_dept', 'applicant_department', 'requester_dept', 'dept']);
    metaRow(dl, '申請人', [applicant, dept].filter(Boolean).join('（') + (applicant && dept ? '）' : ''));
    metaRow(dl, '送單時間', formatTaipei(it.created_at || it.submitted_at));
    metaRow(dl, '物件地址', pick(it, ['property_address', 'address']), true);
    metaRow(dl, '備註', guardId(pick(it, ['note', 'remark'])), true);
    metaRow(dl, 'LoanCRM 案件編號', pick(it, ['loancrm_case_no', 'loancrm_case_id', 'loancrm_case_number']));
    summaryRow(dl, guardId(pick(it, ['violation_summary', 'result_summary'])));
    if (dl.childNodes.length) card.appendChild(dl);

    if (filled.length) {
      const names = filled.map(function (f) { return FIELD_LABELS[f] || ''; }).filter(Boolean);
      if (names.length) card.appendChild(el('p', 'tr-filled', '🤖 ' + names.join('、') + '由系統辨識補上'));
    }

    asArr(it.mismatches).forEach(function (m) {
      if (!m || typeof m !== 'object') return;
      const label = FIELD_LABELS[str(m.field)] || str(m.field) || '資料';
      const warn = el('p', 'tr-warn', '⚠️ 您填寫的' + label + '「' + guardId(str(m.submitted)) + '」與辨識結果「' + guardId(str(m.recognized)) + '」不一致，請確認');
      warn.setAttribute('role', 'alert');
      card.appendChild(warn);
    });

    if (recog && (pick(recog, ['tenant_name']) || pick(recog, ['tenant_id_no']) || pick(recog, ['property_address']))) {
      const rb = el('div', 'tr-recog');
      rb.appendChild(el('p', 'tr-recog-title', '🤖 辨識結果'));
      const rdl = el('dl', 'tr-meta');
      metaRow(rdl, '姓名', pick(recog, ['tenant_name']));
      metaRow(rdl, '身分證字號', guardId(pick(recog, ['tenant_id_no'])));
      metaRow(rdl, '物件地址', pick(recog, ['property_address']), true);
      rb.appendChild(rdl);
      card.appendChild(rb);
    }

    const missing = asArr(recog && recog.missing).map(function (m) { return str(m); }).filter(Boolean);
    if (missing.length) {
      card.appendChild(el('p', 'tr-missing', '📎 缺少：' + missing.map(function (m) { return CATEGORY_LABELS[m.toLowerCase()] || m; }).join('、')));
    }

    if (isMulti && !str(it.source_files_deleted_at)) {
      const up = buildUploadedFiles(it, recog);
      if (up) card.appendChild(up);
    }

    if (status === 'failed') {
      const reason = pick(it, ['fail_reason', 'failure_reason', 'error_message', 'error']);
      card.appendChild(el('p', 'tr-fail', '失敗原因：' + (guardId(reason) || '未提供，請洽管理員')));
    }

    if (status === 'pending' || status === 'processing') {
      card.appendChild(el('p', 'tr-wait', '⏳ 等待調閱結果，完成後會自動更新'));
    }

    if (status === 'done' || str(it.source_files_deleted_at)) {
      card.appendChild(el('span', 'tr-cleared', '✅ 上傳的原始檔案已自動清除'));
    }

    if (isTrue(it.has_result_screenshot) && id) {
      const shot = el('div', 'tr-shot');
      const thumb = el('button', 'tr-shot-thumb', '縮圖載入中…');
      thumb.type = 'button';
      thumb.setAttribute('aria-label', '放大檢視違例紀錄截圖');
      const shownName = typedName || recogName;
      const label = shownName ? shownName + ' 違例紀錄截圖' : '違例紀錄截圖';
      thumb.addEventListener('click', function () { openShot(id, label); });
      shot.appendChild(thumb);
      const btn = el('button', 'tr-btn tr-btn--ghost tr-btn--sm', '🖼️ 查看違例紀錄截圖');
      btn.type = 'button';
      btn.addEventListener('click', function () { openShot(id, label); });
      shot.appendChild(btn);
      card.appendChild(shot);
      loadThumb(id, thumb);
    }
    return card;
  }

  async function fetchResultBlob(id) {
    const token = getToken();
    if (!token) throw new Error('請先登入工具箱');
    const res = await fetch(API_BASE + '/api/files/' + encodeURIComponent(id) + '/result', {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store'
    });
    if (!res.ok) {
      const data = await res.json().catch(function () { return null; });
      throw new Error(apiErrorMessage(res, data, '截圖載入失敗'));
    }
    return res.blob();
  }

  async function loadThumb(id, holder) {
    const seq = state.renderSeq;
    try {
      const blob = await fetchResultBlob(id);
      if (seq !== state.renderSeq || !holder.isConnected) return;
      revoke(state.thumbUrls[id]);
      const url = URL.createObjectURL(blob);
      state.thumbUrls[id] = url;
      holder.textContent = '';
      const img = document.createElement('img');
      img.alt = '違例紀錄截圖縮圖';
      img.src = url;
      holder.appendChild(img);
    } catch (e) {
      if (holder.isConnected) holder.textContent = '縮圖無法載入';
    }
  }

  /** 清空清單 DOM（同時釋放截圖縮圖並讓進行中的縮圖載入失效） */
  function clearListDom(list) {
    state.renderSeq++;
    revokeThumbs();
    state.lastListKey = '';
    if (list) list.textContent = '';
  }

  /* ---------- 自動更新（有待調閱／調閱中紀錄時） ---------- */

  function pageVisible() {
    const page = $(PAGE_ID);
    if (!page || page.classList.contains('hidden')) return false;
    if (typeof document.hidden === 'boolean' && document.hidden) return false;
    return !!$('tr-list');
  }

  function stopPoll() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function schedulePoll() {
    stopPoll();
    if (!state.hasWaiting || !pageVisible()) return;
    state.pollTimer = setTimeout(pollTick, POLL_MS);
  }

  function pollTick() {
    state.pollTimer = null;
    if (!state.hasWaiting || !pageVisible()) return;
    /* 手動載入進行中：不插隊，等下一輪 */
    if (state.loading) { schedulePoll(); return; }
    loadList({ silent: true });
  }

  function itemsHaveWaiting(items) {
    return items.some(function (it) {
      const s = it && typeof it === 'object' ? str(it.status).toLowerCase() : '';
      return s === 'pending' || s === 'processing';
    });
  }

  const VIEW_SCOPES = ['all', 'area', 'office', 'self'];

  /* ---------- T-282：各處所調閱件數儀表板 ---------- */

  /** 全部處所：業主指定三人（不含工具箱全區開通的其他人） */
  const DASH_ALL_NAMES = ['簡為倢', '黃怡婷', '邱奕棋'];
  /** 與 toolbox-auth.js isBranchManagerOrEquiv 相同職稱 */
  const OFFICE_MGR_TITLES = ['營業處經理', '處經理', '儲備處經理', '儲備營業處經理'];
  /** 與 toolbox-auth.js canEnterBizSupervisor 相同職稱 */
  const REGION_TITLES = ['營業區協理', '區協理'];
  /** 與 toolbox-auth.js MANAGER_EQUIV_NAMES 相同 */
  const MANAGER_EQUIV_NAMES = ['趙韋竣', '陳佩嬋', '陳志誠'];
  /**
   * 區主管姓名 → 轄區（對齊 js/admin-points-core.js AREA_MANAGERS；
   * 信任租 Worker 的 scope_label 用北區／中區／南區）。
   */
  const AREA_MANAGERS = [
    { manager: '郭涵菲', area: '北區', heads: ['北', '基', '宜'] },
    { manager: '林敬國', area: '中區', heads: ['桃', '竹', '中', '彰', '投', '南投', '嘉'] },
    { manager: '葉芮恩', area: '南區', heads: ['南一'] },
    { manager: '葉建志', area: '南區', heads: ['南二'] },
    { manager: '林昕伶', area: '南區', heads: ['高', '屏'] },
    { manager: '林昕伶', area: '高雄', heads: ['高', '屏'] }
  ];
  const OFFICE_NUM = '一二三四五六七八九十';
  const STATUS_ORDER = ['done', 'processing', 'pending', 'failed'];
  const UNKNOWN_OFFICE = '（未填單位）';

  function userTitle(u) {
    return str(u && (u.jobTitle || u.job_title));
  }

  function userTeam(u) {
    return str(u && (u.team || u.dept || u.department));
  }

  function canonOffice(name) {
    const s = str(name);
    try {
      if (window.OfficeDirectory && typeof window.OfficeDirectory.canonical === 'function') {
        return window.OfficeDirectory.canonical(s) || s;
      }
    } catch (e) { /* 忽略 */ }
    if (s === '新北二處' || s === '北三處') return '北二處';
    return s;
  }

  function itemOffice(it) {
    const raw = pick(it, ['applicant_dept', 'applicant_department', 'requester_dept', 'dept', 'applicant_office', 'office', 'unit', 'team']);
    return canonOffice(raw) || UNKNOWN_OFFICE;
  }

  function officeParts(office) {
    const m = String(office || '').match(/^(.{1,2}?)([一二三四五六七八九十]+)處/);
    return m ? { head: m[1], unit: m[1] + m[2], num: OFFICE_NUM.indexOf(m[2][0]) } : null;
  }

  function officeInArea(office, areaLabel) {
    const area = str(areaLabel);
    if (!area) return true;
    const p = officeParts(canonOffice(office));
    if (!p) return false;
    /* Worker 對僅負責單一處所的區主管回傳「南區（南一處）」等標籤 */
    const single = area.match(/^.+（(.+處)）$/);
    if (single) return p.unit + '處' === canonOffice(single[1]);
    if (area.indexOf('、') >= 0) {
      return area.split('、').some(function (part) {
        return !!str(part) && officeInArea(office, part);
      });
    }
    for (let i = 0; i < AREA_MANAGERS.length; i++) {
      const m = AREA_MANAGERS[i];
      if (m.area !== area && m.manager !== area) continue;
      if (m.heads.indexOf(p.unit) >= 0 || m.heads.indexOf(p.head) >= 0) return true;
    }
    return false;
  }

  function officesMatch(a, b) {
    const ca = canonOffice(a);
    const cb = canonOffice(b);
    if (!ca || !cb) return false;
    try {
      if (window.OfficeDirectory && typeof window.OfficeDirectory.same === 'function') {
        return window.OfficeDirectory.same(ca, cb);
      }
    } catch (e) { /* 忽略 */ }
    return ca === cb;
  }

  function labelOffices(label) {
    return str(label).split(/[・、,，/／\s]+/).map(canonOffice).filter(Boolean);
  }

  /**
   * 儀表板可見範圍。
   * 優先：三人姓名 → 全部；Worker view_scope（清單 API 已依此裁切）；
   * 再以姓名／職稱／處別對上處長、區主管（與 toolbox-auth、office-directory、AREA_MANAGERS 相同來源）。
   */
  function dashAccess(user, viewScope, scopeLabel) {
    const u = user || {};
    const name = str(u.name);
    const title = userTitle(u);
    const team = canonOffice(userTeam(u));
    const scope = VIEW_SCOPES.indexOf(viewScope) >= 0 ? viewScope : 'self';
    const label = str(scopeLabel);

    if (DASH_ALL_NAMES.indexOf(name) >= 0) return { show: true, mode: 'all', offices: null, area: '' };

    if (scope === 'all') {
      if (name) return { show: false, mode: '', offices: null, area: '' };
      return { show: true, mode: 'all', offices: null, area: '' };
    }
    if (scope === 'area') return { show: true, mode: 'area', offices: null, area: label };
    if (scope === 'office') {
      const offices = labelOffices(label);
      if (!offices.length && team) offices.push(team);
      return { show: true, mode: 'office', offices: offices, area: '' };
    }

    if (title === '工讀生') return { show: false, mode: '', offices: null, area: '' };

    for (let i = 0; i < AREA_MANAGERS.length; i++) {
      if (AREA_MANAGERS[i].manager === name) {
        return { show: true, mode: 'area', offices: null, area: AREA_MANAGERS[i].area };
      }
    }
    if (REGION_TITLES.indexOf(title) >= 0) {
      return { show: true, mode: 'area', offices: null, area: label };
    }

    try {
      const heads = window.OfficeDirectory && window.OfficeDirectory.head;
      if (typeof heads === 'function' && team && heads(team) === name) {
        return { show: true, mode: 'office', offices: [team], area: '' };
      }
    } catch (e) { /* 忽略 */ }
    if (OFFICE_MGR_TITLES.indexOf(title) >= 0 || MANAGER_EQUIV_NAMES.indexOf(name) >= 0) {
      const offices = team ? [team] : labelOffices(label);
      if (offices.length) return { show: true, mode: 'office', offices: offices, area: '' };
    }
    return { show: false, mode: '', offices: null, area: '' };
  }

  function itemInDashScope(it, access) {
    if (!access || !access.show) return false;
    const office = itemOffice(it);
    if (access.mode === 'all') return true;
    if (access.mode === 'office') {
      const list = access.offices || [];
      if (!list.length) return true;
      for (let i = 0; i < list.length; i++) {
        if (officesMatch(office, list[i])) return true;
      }
      return false;
    }
    if (access.mode === 'area') {
      if (!access.area) return true;
      if (office === UNKNOWN_OFFICE) return false;
      if (!officeParts(office)) return true;
      return officeInArea(office, access.area);
    }
    return false;
  }

  function statusKeysOf(items) {
    const seen = {};
    (items || []).forEach(function (it) {
      const s = str(it && it.status).toLowerCase() || 'unknown';
      seen[s] = 1;
    });
    const keys = STATUS_ORDER.filter(function (k) { return seen[k]; });
    Object.keys(seen).forEach(function (k) {
      if (keys.indexOf(k) < 0) keys.push(k);
    });
    return keys.length ? keys : STATUS_ORDER.slice();
  }

  function statusLabel(code) {
    return STATUS_LABELS[code] || (code === 'unknown' ? '未知狀態' : code);
  }

  /** 依處所彙總；statuses 為資料中出現的狀態。排序：合計由大到小，同數依處所名稱。 */
  function aggregateByOffice(items, access) {
    const scoped = (Array.isArray(items) ? items : []).filter(function (it) {
      return it && typeof it === 'object' && itemInDashScope(it, access);
    });
    const statuses = statusKeysOf(scoped);
    const map = {};
    scoped.forEach(function (it) {
      const office = itemOffice(it);
      if (!map[office]) {
        map[office] = { office: office, total: 0, counts: {} };
        statuses.forEach(function (k) { map[office].counts[k] = 0; });
      }
      const st = str(it.status).toLowerCase() || 'unknown';
      if (map[office].counts[st] == null) map[office].counts[st] = 0;
      map[office].counts[st] += 1;
      map[office].total += 1;
    });
    const rows = Object.keys(map).map(function (k) { return map[k]; });
    rows.sort(function (a, b) {
      if (b.total !== a.total) return b.total - a.total;
      return String(a.office).localeCompare(String(b.office), 'zh-Hant');
    });
    const totals = { office: '合計', total: 0, counts: {} };
    statuses.forEach(function (k) { totals.counts[k] = 0; });
    rows.forEach(function (r) {
      totals.total += r.total;
      statuses.forEach(function (k) { totals.counts[k] += r.counts[k] || 0; });
    });
    return { rows: rows, statuses: statuses, totals: totals, maxTotal: rows.length ? rows[0].total : 0 };
  }

  function dashQuery() {
    const month = state.month === 'all' || MONTH_RE.test(state.month) ? state.month : taipeiMonth();
    return '?month=' + encodeURIComponent(month);
  }

  function hideDash() {
    const box = $('tr-dash');
    if (!box) return;
    box.hidden = true;
    box.textContent = '';
  }

  function renderDashboard() {
    const box = $('tr-dash');
    if (!box) return;
    const access = dashAccess(getUser(), state.viewScope, state.scopeLabel);
    if (!access.show) {
      hideDash();
      return;
    }
    const agg = aggregateByOffice(state.dashItems, access);
    box.hidden = false;
    box.textContent = '';
    box.appendChild(el('p', 'tr-dash-title', '各處所調閱件數'));
    const monthText = state.month === 'all' ? '全部月份' : (state.month || '');
    box.appendChild(el('p', 'tr-dash-hint', (monthText ? monthText + '　' : '') + '點選處所列可篩選下方清單，再點一次取消。'));
    if (state.dashLimited) {
      box.appendChild(el('p', 'tr-dash-hint', state.dashFallback ? '較完整的統計暫時無法載入，目前僅統計下方清單已載入的紀錄。' : '紀錄已達載入上限，目前件數可能少於實際件數。'));
    }

    const scroll = el('div', 'tr-dash-scroll');
    const table = el('table', 'tr-dash-table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    hr.appendChild(el('th', null, '處所'));
    hr.appendChild(el('th', null, '合計'));
    agg.statuses.forEach(function (k) { hr.appendChild(el('th', null, statusLabel(k))); });
    hr.appendChild(el('th', null, ''));
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (!agg.rows.length) {
      const tr = document.createElement('tr');
      const td = el('td', null, '目前沒有可統計的處所');
      td.colSpan = 3 + agg.statuses.length;
      td.style.textAlign = 'center';
      td.style.fontWeight = '600';
      td.style.color = '#64748b';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      agg.rows.forEach(function (r) {
        const tr = document.createElement('tr');
        tr.dataset.office = r.office;
        tr.tabIndex = 0;
        tr.setAttribute('role', 'button');
        tr.setAttribute('aria-pressed', state.officeFilter === r.office ? 'true' : 'false');
        if (state.officeFilter === r.office) tr.classList.add('is-active');
        tr.appendChild(el('td', null, r.office));
        tr.appendChild(el('td', null, String(r.total)));
        agg.statuses.forEach(function (k) { tr.appendChild(el('td', null, String(r.counts[k] || 0))); });
        const barTd = document.createElement('td');
        const bar = el('span', 'tr-dash-bar');
        const fill = document.createElement('span');
        const pct = agg.maxTotal > 0 ? Math.round((r.total / agg.maxTotal) * 100) : 0;
        fill.style.width = pct + '%';
        bar.appendChild(fill);
        barTd.appendChild(bar);
        tr.appendChild(barTd);
        const toggle = function () {
          state.officeFilter = state.officeFilter === r.office ? '' : r.office;
          renderDashboard();
          renderListItems(state.lastItems);
        };
        tr.addEventListener('click', toggle);
        tr.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            toggle();
          }
        });
        tbody.appendChild(tr);
      });
    }
    table.appendChild(tbody);

    const tfoot = document.createElement('tfoot');
    const fr = document.createElement('tr');
    fr.appendChild(el('td', null, '合計'));
    fr.appendChild(el('td', null, String(agg.totals.total)));
    agg.statuses.forEach(function (k) { fr.appendChild(el('td', null, String(agg.totals.counts[k] || 0))); });
    fr.appendChild(el('td', null, ''));
    tfoot.appendChild(fr);
    table.appendChild(tfoot);
    scroll.appendChild(table);
    box.appendChild(scroll);
    if (state.officeFilter) {
      box.appendChild(el('p', 'tr-dash-filter', '目前篩選：' + state.officeFilter + '（再點一次該列可取消）'));
    }
  }

  function renderListItems(items) {
    const list = $('tr-list');
    if (!list) return;
    const src = Array.isArray(items) ? items : [];
    const shown = state.officeFilter
      ? src.filter(function (it) { return it && typeof it === 'object' && itemOffice(it) === state.officeFilter; })
      : src;
    clearListDom(list);
    if (!shown.length) {
      const extra = state.officeFilter ? '「' + state.officeFilter + '」' : '';
      const base = emptyText(state.month, state.status);
      list.appendChild(el('p', 'tr-empty', extra ? base.replace('目前沒有', '目前沒有' + extra) : base));
    } else {
      shown.forEach(function (it) {
        if (it && typeof it === 'object') list.appendChild(buildItem(it));
      });
    }
  }

  function responseItems(data) {
    return Array.isArray(data.items) ? data.items
      : Array.isArray(data.requests) ? data.requests
        : Array.isArray(data.data) ? data.data
          : Array.isArray(data) ? data : [];
  }

  async function fetchDash(token, status) {
    const query = dashQuery() + '&limit=200' + (status ? '&status=' + encodeURIComponent(status) : '');
    const res = await fetch(API_BASE + '/api/requests' + query, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      cache: 'no-store'
    });
    const data = await res.json().catch(function () { return null; });
    if (!res.ok || !data || data.ok === false) throw new Error('dashboard load failed');
    return responseItems(data);
  }

  /** Worker 預設 100 筆、單次最多 200 筆；達上限時分狀態取得同一使用者可見的紀錄。 */
  async function completeDashItems(token, items) {
    if (items.length < 200) return { items: items, limited: false };
    const parts = await Promise.all(STATUS_ORDER.map(function (status) { return fetchDash(token, status); }));
    const all = [];
    const ids = new Set();
    let limited = false;
    parts.forEach(function (part) {
      if (part.length >= 200) limited = true;
      part.forEach(function (it) {
        if (!it) return;
        if (it.id != null) {
          const id = String(it.id);
          if (ids.has(id)) return;
          ids.add(id);
        }
        all.push(it);
      });
    });
    all.sort(function (a, b) {
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });
    return { items: all, limited: limited };
  }

  async function loadDashItems(token, seq) {
    const access = dashAccess(getUser(), state.viewScope, state.scopeLabel);
    if (!access.show) {
      state.dashItems = [];
      hideDash();
      return;
    }
    try {
      let items;
      if (!state.status && state.lastItems.length < 100) {
        items = state.lastItems.slice();
      } else if (!state.status && state.listExpanded) {
        items = state.lastItems.slice();
      } else {
        items = await fetchDash(token, '');
      }
      if (seq !== state.seq) return;
      const complete = await completeDashItems(token, items);
      if (seq !== state.seq) return;
      state.dashItems = complete.items;
      state.dashLimited = complete.limited;
      state.dashFallback = false;
      state.dashMonth = state.month;
      renderDashboard();

      // 讓點選處所後的清單與儀表板使用相同範圍的資料。
      if (complete.items.length > state.lastItems.length) {
        const desired = !state.status ? complete.items
          : complete.items.filter(function (it) { return it && str(it.status) === state.status; });
        if (desired.length > state.lastItems.length) {
          state.lastItems = desired;
          state.hasWaiting = itemsHaveWaiting(desired);
          renderListItems(desired);
        }
      }    } catch (e) {
      if (seq !== state.seq) return;
      if (!state.status) {
        state.dashItems = state.lastItems.slice();
        state.dashLimited = true;
        state.dashFallback = true;
        state.dashMonth = state.month;
        renderDashboard();
      } else {
        state.dashItems = [];
        hideDash();
      }
    }
  }

  /** T-232：清單查詢字串（月份一律帶；狀態只在主管類 view_scope !== 'self' 時帶） */
  function listQuery() {
    const p = [];
    if (state.isSupervisor && state.status) p.push('status=' + encodeURIComponent(state.status));
    const month = state.month === 'all' || MONTH_RE.test(state.month) ? state.month : taipeiMonth();
    p.push('month=' + encodeURIComponent(month));
    if (dashAccess(getUser(), state.viewScope, state.scopeLabel).show) p.push('limit=200');
    return '?' + p.join('&');
  }

  /** 空狀態文字：指定月份時前面加月份；全部月份維持原本寫法 */
  function emptyText(month, status) {
    const filterLabel = status ? '「' + (STATUS_LABELS[status] || status) + '」' : '';
    const prefix = MONTH_RE.test(String(month)) ? month + ' ' : '';
    return prefix + '目前沒有' + filterLabel + '調閱紀錄';
  }

  async function loadList(opts) {
    const silent = !!(opts && opts.silent);
    if (!mount()) return;
    if (!(state.month === 'all' || MONTH_RE.test(state.month))) {
      state.month = taipeiMonth();
      syncMonthSelect();
    }
    const list = $('tr-list');
    const token = getToken();
    const seq = ++state.seq;
    stopPoll();
    if (!token) {
      state.loading = false;
      state.hasWaiting = false;
      state.lastItems = [];
      state.dashItems = [];
      state.officeFilter = '';
      hideDash();
      clearListDom(list);
      setListMsg('請先登入工具箱後再查看調閱紀錄', 'err');
      return;
    }
    state.loading = true;
    const refreshBtn = $('tr-refresh');
    if (!silent) {
      if (refreshBtn) refreshBtn.disabled = true;
      setListMsg('載入中…', 'info');
    }
    try {
      const requestedQuery = listQuery();
      const res = await fetch(API_BASE + '/api/requests' + requestedQuery, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        cache: 'no-store'
      });
      const data = await res.json().catch(function () { return null; });
      if (seq !== state.seq) return;
      if (!res.ok || !data || data.ok === false) {
        if (silent && res.status !== 401 && res.status !== 403) {
          /* 靜默更新失敗：保留畫面，下一輪再試 */
          schedulePoll();
          return;
        }
        state.hasWaiting = false;
        state.lastItems = [];
        state.dashItems = [];
        hideDash();
        clearListDom(list);
        setListMsg(apiErrorMessage(res, data, '調閱紀錄載入失敗'), 'err');
        return;
      }
      const wasSup = state.isSupervisor;
      const vs = str(data.view_scope);
      state.viewScope = VIEW_SCOPES.indexOf(vs) >= 0 ? vs : (data.is_supervisor === true ? 'all' : 'self');
      state.scopeLabel = str(data.scope_label);
      state.isSupervisor = state.viewScope !== 'self';
      state.months = Array.isArray(data.months) ? data.months.filter(function (m) { return MONTH_RE.test(String(m)); }) : [];
      if (!state.isSupervisor) state.status = '';
      syncPerm();
      /* 首次得知是主管且已選篩選（理論上不會發生）時重新以篩選查詢 */
      if (!wasSup && state.isSupervisor && state.status) { state.loading = false; loadList(); return; }

      const items = Array.isArray(data.items) ? data.items
        : Array.isArray(data.requests) ? data.requests
          : Array.isArray(data.data) ? data.data
            : Array.isArray(data) ? data : [];
      state.lastItems = items;
      state.listExpanded = requestedQuery.indexOf('limit=200') >= 0;
      state.hasWaiting = itemsHaveWaiting(items);
      let key = '';
      try { key = JSON.stringify([state.viewScope, state.scopeLabel, state.status, state.month, state.officeFilter, items]); } catch (e) { key = ''; }
      const unchanged = silent && key && key === state.lastListKey && list && list.childNodes.length > 0;
      if (list && !unchanged) {
        renderListItems(items);
        state.lastListKey = key;
      }
      await loadDashItems(token, seq);
      if (seq !== state.seq) return;
      setListMsg('', '');
      schedulePoll();
    } catch (e) {
      if (seq !== state.seq) return;
      if (silent) { schedulePoll(); return; }
      state.hasWaiting = false;
      state.lastItems = [];
      state.dashItems = [];
      hideDash();
      clearListDom(list);
      setListMsg('網路連線失敗，請稍後按「重新整理」再試', 'err');
    } finally {
      if (seq === state.seq) {
        state.loading = false;
        if (refreshBtn && !silent) refreshBtn.disabled = false;
      }
    }
  }

  /* ---------- 燈箱 ---------- */

  function ensureModal() {
    let m = $('tr-modal');
    if (m) return m;
    injectStyle();
    m = el('div', 'tr-modal');
    m.id = 'tr-modal';
    m.hidden = true;
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.setAttribute('aria-labelledby', 'tr-modal-title');
    const box = el('div', 'tr-modal-box');
    const bar = el('div', 'tr-modal-bar');
    const title = el('span', null, '違例紀錄截圖');
    title.id = 'tr-modal-title';
    bar.appendChild(title);
    const close = el('button', 'tr-modal-close', '✕');
    close.type = 'button';
    close.id = 'tr-modal-close';
    close.setAttribute('aria-label', '關閉');
    close.addEventListener('click', closeModal);
    bar.appendChild(close);
    box.appendChild(bar);
    const body = el('div', 'tr-modal-body');
    body.id = 'tr-modal-body';
    box.appendChild(body);
    m.appendChild(box);
    m.addEventListener('click', function (ev) { if (ev.target === m) closeModal(); });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !m.hidden) closeModal();
    });
    document.body.appendChild(m);
    return m;
  }

  let modalSeq = 0;

  async function openShot(id, label) {
    const m = ensureModal();
    const body = $('tr-modal-body');
    const title = $('tr-modal-title');
    const mySeq = ++modalSeq;
    revoke(state.modalUrl);
    state.modalUrl = '';
    if (title) title.textContent = label || '違例紀錄截圖';
    if (body) {
      body.textContent = '';
      body.appendChild(el('p', 'tr-modal-status', '截圖載入中…'));
    }
    state.lastFocus = document.activeElement;
    m.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    const closeBtn = $('tr-modal-close');
    if (closeBtn) closeBtn.focus();
    try {
      const blob = await fetchResultBlob(id);
      if (mySeq !== modalSeq || m.hidden) return;
      const url = URL.createObjectURL(blob);
      state.modalUrl = url;
      if (body) {
        body.textContent = '';
        const img = document.createElement('img');
        img.alt = label || '違例紀錄截圖';
        img.src = url;
        body.appendChild(img);
      }
    } catch (e) {
      if (mySeq !== modalSeq || m.hidden) return;
      if (body) {
        body.textContent = '';
        body.appendChild(el('p', 'tr-modal-status', (e && e.message) || '截圖載入失敗'));
      }
    }
  }

  function closeModal() {
    modalSeq++;
    const m = $('tr-modal');
    if (m && !m.hidden) {
      m.hidden = true;
      document.documentElement.style.overflow = '';
      const f = state.lastFocus;
      state.lastFocus = null;
      if (f && typeof f.focus === 'function' && f.isConnected) {
        try { f.focus(); } catch (e) { /* 忽略 */ }
      }
    }
    const body = $('tr-modal-body');
    if (body) body.textContent = '';
    revoke(state.modalUrl);
    state.modalUrl = '';
  }

  /* ---------- 離頁釋放 ---------- */

  function releaseAll() {
    stopPoll();
    closeModal();
    state.renderSeq++;
    revokeThumbs();
    /* 縮圖已釋放：下次顯示時必須重建清單 */
    state.lastListKey = '';
    state.seq++;
    state.loading = false;
  }

  let pageObserver = null;
  function watchPageHidden() {
    if (pageObserver || typeof MutationObserver !== 'function') return;
    const page = $(PAGE_ID);
    if (!page) return;
    pageObserver = new MutationObserver(function () {
      if (page.classList.contains('hidden')) releaseAll();
    });
    pageObserver.observe(page, { attributes: true, attributeFilter: ['class'] });
  }

  /* 分頁切到背景停止輪詢；回到前景且有等待中紀錄時立即靜默更新並恢復輪詢 */
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      stopPoll();
      return;
    }
    if (state.hasWaiting && pageVisible() && !state.loading) loadList({ silent: true });
  });

  window.addEventListener('pagehide', function () {
    releaseAll();
    state.files.forEach(function (f) { revoke(f.url); f.url = ''; });
  });

  /* ---------- 對外 ---------- */

  function onShow() {
    syncBackBtn();
    if (!mount()) return;
    /* T-232：每次進入頁面預設當月（台北時區） */
    state.month = taipeiMonth();
    state.officeFilter = '';
    syncMonthSelect();
    loadList();
  }

  function refresh() {
    return loadList();
  }

  window.TrustRent = {
    onShow: onShow,
    refresh: refresh,
    /** T-232：供測試使用的純函式（不含任何資料） */
    _t232: {
      API_BASE: API_BASE,
      resolveApiBase: resolveApiBase,
      taipeiMonth: taipeiMonth,
      monthOptions: monthOptions,
      emptyText: emptyText,
      permText: permText,
      guardId: guardId
    },
    /** T-282：供測試使用的純函式（不含任何資料） */
    _t282: {
      dashAccess: dashAccess,
      aggregateByOffice: aggregateByOffice,
      itemOffice: itemOffice,
      officeInArea: officeInArea,
      DASH_ALL_NAMES: DASH_ALL_NAMES
    }
  };

  /* 直接以網址進入本頁（頁面已顯示）時也能渲染 */
  function bootIfVisible() {
    const page = $(PAGE_ID);
    if (page && !page.classList.contains('hidden')) onShow();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootIfVisible, { once: true });
  } else {
    bootIfVisible();
  }
})();
