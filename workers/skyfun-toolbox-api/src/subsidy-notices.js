/**
 * T-159 三百億退件通知（skyfun-toolbox-api Worker）
 * 由 functions/api/subsidy-notices.js 搬來；Supabase 設定只從 env.SUPABASE_URL／env.SUPABASE_ANON_KEY 讀（未設定回 500）。
 * GET /api/subsidy-notices?county=<縣市>&type=<fix|rejection|補件通知|退件通知>&sample=1
 * - Authorization: Bearer <工具箱登入 token>；proxy 自行呼叫 RPC toolbox_me 取得 user，
 *   並以與前端 js/toolbox-auth.js canEnterAdminZone() 相同規則判斷行政專區權限（無權限 403）
 * - ?sample=1，或未設定 env.SUBSIDY_MAIL_SCAN_URL：回測試範例資料（mock:true），不呼叫上游
 * - 已設定：轉發到郵件掃描服務 <URL>/api/subsidy-notices，帶 Bearer env.SUBSIDY_MAIL_SCAN_TOKEN
 *   · 上游縣市用字（台／臺）不確定 → 呼叫上游時「不帶 county」，抓回後在本地以台→臺正規化篩選
 *   · type 只接受白名單，轉發給上游，本地也再濾一次
 *   · last_synced_at：上游有 last_synced_at 用它，否則用 generated_at
 * - 一律套用 filterNotices（與前端 js/subsidy-notices.js 同義）
 * - 補件通知若補件結果未知（fix_failed 不是 true／false）不回傳；退件通知不受此限
 * - T-206：reason 回傳前以 cleanReason 清理（去掉「如有疑問…電話…傳真」；與 subsidy-mail-scan 同規則）
 * - 絕不回傳、也不記錄任何 token
 */
import { reply, supabaseConfig, CONFIG_ERROR } from './util.js';


export const NOTICE_TYPES = ['退件通知', '補件通知'];
export const DONE_STATUS = '已完成申請';
export const SCHEMA_VERSION = 1;
export const FORBIDDEN_ERROR = '無權限檢視（僅行政專區人員）';
const UPSTREAM_TIMEOUT_MS = 10000;
const MOCK_SYNCED_AT = '2026-12-17T01:30:00.000Z';

/** type 參數白名單 → { code, label }；上游 type_code 也用同一組代碼 */
const TYPE_ALIASES = {
  fix: { code: 'fix', label: '補件通知' },
  '補件通知': { code: 'fix', label: '補件通知' },
  rejection: { code: 'rejection', label: '退件通知' },
  '退件通知': { code: 'rejection', label: '退件通知' }
};

/** 縣市名統一用「臺」（台北市 → 臺北市） */
export function normCounty(v) {
  return String(v == null ? '' : v).trim().replace(/台/g, '臺');
}

/** county 參數：只接受長度 ≤ 10、僅中文字；不合法回空字串（＝全部） */
export function sanitizeCounty(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s.length > 10 || !/^[一-鿿]+$/.test(s)) return '';
  return normCounty(s);
}

/** type 參數：白名單內回 { code, label }，其他（含空值）回 null（＝全部） */
export function sanitizeType(v) {
  const s = String(v == null ? '' : v).trim();
  return Object.prototype.hasOwnProperty.call(TYPE_ALIASES, s) ? TYPE_ALIASES[s] : null;
}

/**
 * 是否仍有待處理：
 * - 有 has_pending_fix 欄位（布林）→ 以它為準（上游目前沒有這個欄位）
 * - 沒有 → fix_failed === true 視為有待處理，其餘視為無待處理
 */
export function pendingOf(item) {
  if (item && typeof item.has_pending_fix === 'boolean') return item.has_pending_fix;
  return !!(item && item.fix_failed === true);
}

/**
 * 補件通知但補件結果未知：fix_failed 不是 true（不合格）也不是 false（合格）。
 * 退件通知即使 fix_failed 為 null 仍保留，避免誤殺真正的退件。
 */
export function isUnknownFixNotice(item) {
  if (!item || typeof item !== 'object') return false;
  if (String(item.type || '').trim() !== '補件通知') return false;
  return item.fix_failed !== true && item.fix_failed !== false;
}

/**
 * 保留：類型為退件通知／補件通知，且不是「已完成申請且無待處理」；
 * 補件通知若補件結果未知則排除；
 * county 有值時只留該縣市（台／臺視為同一）；typeLabel 有值時只留該類型
 */
export function filterNotices(items, county, typeLabel) {
  const want = county ? normCounty(county) : '';
  const wantType = typeLabel ? String(typeLabel).trim() : '';
  return (Array.isArray(items) ? items : []).filter((it) => {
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

/**
 * T-206 不合格原因清理（與 subsidy-mail-scan parse.ts cleanReason 同規則）：
 * 1. null／undefined → null
 * 2. 從第一個「如有疑問」起，連同前面緊鄰的標點與空白截到結尾
 * 3. 既有「如有問題」截斷（同樣連同前面標點空白）
 * 4. 換行轉空白、去頭尾空白、去掉結尾殘留的「，,。；;、」與空白
 * 5. 結果為空 → null；長度上限 800
 */
export function cleanReason(s) {
  if (s === null || s === undefined) return null;
  let r = String(s)
    .replace(/[\s，,。.；;、]*如有疑問[\s\S]*$/, '')
    .replace(/[\s，,。.；;、]*如有問題[\s\S]*$/, '')
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim()
    .replace(/[，,。；;、\s]+$/, '');
  if (!r) return null;
  if (r.length > 800) r = r.slice(0, 800);
  return r;
}

function str(v, max) {
  if (v == null) return '';
  return String(v).slice(0, max || 500);
}

/**
 * 上游單筆正規化成固定欄位（多餘欄位丟棄）；fix_failed 只接受 true/false，其餘為 null；
 * has_pending_fix 只有布林才保留；type 缺值時以 type_code（fix/rejection）補上
 */
export function normalizeItem(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const typeCode = str(r.type_code, 20).trim();
  let type = str(r.type, 20).trim();
  if (!type && TYPE_ALIASES[typeCode] && TYPE_ALIASES[typeCode].code === typeCode) type = TYPE_ALIASES[typeCode].label;
  const out = {
    case_no: str(r.case_no, 40),
    applicant_name: str(r.applicant_name, 60),
    county: normCounty(str(r.county, 20)),
    county_source: str(r.county_source, 40),
    type,
    type_code: typeCode,
    status: str(r.status, 40).trim(),
    fix_failed: r.fix_failed === true ? true : r.fix_failed === false ? false : null,
    /* T-206：先清理再截長度（維持字串型別：空 → ''） */
    reason: cleanReason(r.reason) || '',
    contact: str(r.contact, 500),
    received_at: r.received_at ? str(r.received_at, 40) : null,
    link: str(r.link, 2000)
  };
  if (typeof r.has_pending_fix === 'boolean') out.has_pending_fix = r.has_pending_fix;
  return out;
}

/**
 * 上游回應：正式為 { schema_version, generated_at, items }；相容舊格式 { items, last_synced_at } 或直接陣列。
 * last_synced_at：優先 last_synced_at，否則 generated_at。
 */
export function normalizeUpstream(data) {
  const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  const arr = Array.isArray(data) ? data : (obj && Array.isArray(obj.items) ? obj.items : []);
  const generated = obj && obj.generated_at ? str(obj.generated_at, 40) : null;
  const synced = obj && obj.last_synced_at ? str(obj.last_synced_at, 40) : generated;
  const sv = obj && Number.isFinite(obj.schema_version) ? obj.schema_version : SCHEMA_VERSION;
  return { items: arr.map(normalizeItem), last_synced_at: synced, generated_at: generated, schema_version: sv };
}

/** 測試範例資料（假名、假電話、example.com 連結；含必須被過濾掉的列與 javascript: 連結） */
export const MOCK_ITEMS = [
  {
    case_no: '115I049713', applicant_name: '測試甲', county: '桃園市', county_source: 'subject', type: '補件通知', type_code: 'fix', status: '待補件',
    fix_failed: true, has_pending_fix: true, reason: '尚缺：新租約，需於租約到期3個月內補件', contact: '03-0000-0000（範例）',
    received_at: '2026-12-16T02:15:00.000Z', link: 'https://example.com/mail/115I049713'
  },
  {
    /* 補件結果未知 → 必須被過濾掉（補件結果未知不列入）；「台」南市仍用來測台／臺正規化時應被排除 */
    case_no: '115I000102', applicant_name: '王小明（範例）', county: '台南市', county_source: 'body', type: '補件通知', type_code: 'fix', status: '審核中',
    fix_failed: null, has_pending_fix: true, contact: '',
    received_at: '2026-12-15T09:40:00.000Z', link: 'https://example.com/mail/115I000102'
  },
  {
    case_no: '115I000103', applicant_name: '測試乙', county: '臺南市', county_source: 'subject', type: '退件通知', type_code: 'rejection', status: '退件',
    fix_failed: true, has_pending_fix: true, reason: '資格不符：家庭年所得超過標準（範例）', contact: '06-000-0000（範例）',
    received_at: '2026-12-14T03:05:00.000Z', link: 'https://example.com/mail/115I000103'
  },
  {
    /* 真正的退件通知即使補件結果未知也要保留，不可被「補件結果未知」規則誤殺 */
    case_no: '115I000110', applicant_name: '測試壬', county: '臺南市', county_source: 'subject', type: '退件通知', type_code: 'rejection', status: '退件',
    fix_failed: null, reason: '文件逾期未補（範例）', contact: '',
    received_at: '2026-12-14T04:10:00.000Z', link: 'https://example.com/mail/115I000110'
  },
  {
    /* 缺 has_pending_fix：以 fix_failed 判斷；連結為 javascript:，前端必須擋掉 */
    case_no: '115I000104', applicant_name: '測試丙', county: '高雄市', county_source: 'subject', type: '退件通知', type_code: 'rejection', status: '退件',
    fix_failed: true, reason: '租約期間不符（範例）', contact: 'sample@example.com',
    received_at: '2026-12-13T07:20:00.000Z', link: 'javascript:alert(1)'
  },
  {
    /* 已完成申請但仍有待處理（缺 has_pending_fix、fix_failed true）→ 保留 */
    case_no: '115I000105', applicant_name: '測試丁', county: '新北市', county_source: 'body', type: '補件通知', type_code: 'fix', status: '已完成申請',
    fix_failed: true, reason: '尚缺：存摺封面影本（範例）', contact: '02-0000-0000 分機 000（範例）',
    received_at: '2026-12-12T01:00:00.000Z', link: 'https://example.com/mail/115I000105'
  },
  {
    /* 已完成申請且無待處理 → 必須被過濾掉 */
    case_no: '115I000106', applicant_name: '測試戊', county: '新北市', county_source: 'body', type: '補件通知', type_code: 'fix', status: '已完成申請',
    fix_failed: false, has_pending_fix: false, reason: '', contact: '',
    received_at: '2026-12-11T01:00:00.000Z', link: 'https://example.com/mail/115I000106'
  },
  {
    /* 其他類型 → 必須被過濾掉 */
    case_no: '115I000107', applicant_name: '測試己', county: '臺北市', county_source: 'subject', type: '核定通知', type_code: 'approval', status: '核定',
    fix_failed: null, reason: '', contact: '',
    received_at: '2026-12-10T01:00:00.000Z', link: 'https://example.com/mail/115I000107'
  },
  {
    case_no: '115I000108', applicant_name: '測試庚', county: '臺北市', county_source: 'subject', type: '補件通知', type_code: 'fix', status: '審核中',
    fix_failed: false, has_pending_fix: true, reason: '', contact: '02-0000-0001（範例）',
    received_at: '2026-12-09T05:30:00.000Z', link: 'https://example.com/mail/115I000108'
  },
  {
    /* 缺收信時間 → 顯示「未知」 */
    case_no: '115I000109', applicant_name: '測試辛', county: '臺中市', county_source: 'unknown', type: '補件通知', type_code: 'fix', status: '審核中',
    fix_failed: false, reason: '', contact: '',
    received_at: null, link: 'https://example.com/mail/115I000109'
  }
];

/* ---------- 權限：與 js/toolbox-auth.js canEnterAdminZone() 同一套規則（名單改動時兩邊要一起改） ---------- */

/** toolbox-auth.js FULL_ACCESS_NAMES：全區開通 */
const FULL_ACCESS_NAMES = ['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳'];
/** toolbox-auth.js ZONES_EXCEPT_GM_BIZSUP_NAMES：總經理室、業務主管以外各專區 */
const ZONES_EXCEPT_GM_BIZSUP_NAMES = ['賴言甫'];
/** toolbox-auth.js ADMIN_ZONE_EXTRA_NAMES：行政專區個人白名單 */
const ADMIN_ZONE_EXTRA_NAMES = ['曹心彤'];
/** toolbox-auth.js MANAGER_EQUIV_NAMES：比照營業處經理（處長 2026-12-18；職稱非工讀生） */
const MANAGER_EQUIV_NAMES = ['趙韋竣', '陳佩嬋', '陳志誠'];
/**
 * toolbox-auth.js ADMIN_ZONE_CS_VIEW_NAMES（T-256b，處長 為倢 2026-12-29）：客服 9 人行政專區「瀏覽」個人名單。
 * 只放行「看」（本檔 GET /api/subsidy-notices）；之後若同一 Worker 有寫入（如 PUT /api/subsidy-fix-status），
 * 寫入請改用 canEditAdminZoneTools（＝T-256b 之前的行政專區規則），不要用 canEnterAdminZone。
 */
const ADMIN_ZONE_CS_VIEW_NAMES = ['呂佩臻', '唐郁琳', '游舒涵', '蔡佳穎', '賴言甫', '陳怡均', '李曉晶', '陳思蓓', '陳品蓁'];

/** 行政專區：原本規則＋T-256b 客服 9 人瀏覽名單（只用於讀取） */
export function canEnterAdminZone(user) {
  if (canEditAdminZoneTools(user)) return true;
  const u = user && typeof user === 'object' ? user : {};
  return ADMIN_ZONE_CS_VIEW_NAMES.includes(String(u.name || '').trim());
}

/** user 為 toolbox_me 回傳的 data.user（前端 session.supabaseUser 即此物件）；T-256b 之前的行政專區規則，寫入用這支 */
export function canEditAdminZoneTools(user) {
  const u = user && typeof user === 'object' ? user : {};
  const name = String(u.name || '').trim();
  if (FULL_ACCESS_NAMES.includes(name)) return true;
  if (ZONES_EXCEPT_GM_BIZSUP_NAMES.includes(name)) return true;
  if (ADMIN_ZONE_EXTRA_NAMES.includes(name)) return true;
  const team = String(u.team || '').trim();
  const title = String(u.jobTitle || u.job_title || '').trim();
  if (title === '工讀生') return false;
  if (team === '行政管理部' || team === '總經理室') return true;
  /* 與 toolbox-auth.js isBranchManagerOrEquiv() 相同 */
  if (title === '營業處經理' || title === '處經理' || title === '儲備處經理' || title === '儲備營業處經理') return true;
  if (MANAGER_EQUIV_NAMES.includes(name)) return true;
  if (title === '營業區協理' || title === '區協理') return true;
  if (title.indexOf('行政') >= 0) return true;
  return false;
}

/**
 * 只讀：以工具箱 token 呼叫 RPC toolbox_me，回傳 { ok:true, user } 或 { ok:false, status }。
 * cfg＝supabaseConfig(env)；fetchImpl 可注入（測試用）。
 */
export async function fetchToolboxUser(token, cfg, fetchImpl) {
  const res = await (fetchImpl || fetch)(`${cfg.url}/rest/v1/rpc/toolbox_me`, {
    method: 'POST',
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_token: token })
  });
  if (!res.ok) return { ok: false, status: res.status };
  const data = await res.json().catch(() => null);
  if (data && data.ok && data.user && typeof data.user === 'object' && (data.user.id || data.user.username)) {
    return { ok: true, user: data.user };
  }
  return { ok: false, status: 401 };
}

function bearer(request) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : '';
}

function mockReply(county, type, sample) {
  const items = filterNotices(MOCK_ITEMS.map(normalizeItem), county, type ? type.label : '');
  return reply(200, {
    ok: true, mock: true, sample: !!sample, schema_version: SCHEMA_VERSION,
    generated_at: MOCK_SYNCED_AT, last_synced_at: MOCK_SYNCED_AT, items
  });
}

/** GET /api/subsidy-notices；deps.authFetch／deps.upstreamFetch 可注入（測試用） */
export async function handle(request, env, deps) {
  const d = deps || {};
  if (request.method !== 'GET') return reply(405, { ok: false, error: '不支援此方法' }, { Allow: 'GET' });
  const token = bearer(request);
  if (!token || token.length > 4096) return reply(401, { ok: false, error: '請先登入工具箱' });
  const cfg = supabaseConfig(env);
  if (!cfg) return reply(500, { ok: false, error: CONFIG_ERROR });
  let auth;
  try { auth = await fetchToolboxUser(token, cfg, d.authFetch); } catch { auth = { ok: false, status: 502 }; }
  if (!auth || !auth.ok) {
    const bad = auth && (auth.status === 401 || auth.status === 400);
    return bad
      ? reply(401, { ok: false, error: '請先登入工具箱' })
      : reply(502, { ok: false, error: '登入檢查暫時失敗，請稍後再試' });
  }
  if (!canEnterAdminZone(auth.user)) return reply(403, { ok: false, error: FORBIDDEN_ERROR });

  const url = new URL(request.url);
  const county = sanitizeCounty(url.searchParams.get('county'));
  const type = sanitizeType(url.searchParams.get('type'));
  const sample = url.searchParams.get('sample') === '1';
  const binding = env && env.SUBSIDY_MAIL_SCAN && typeof env.SUBSIDY_MAIL_SCAN.fetch === 'function' ? env.SUBSIDY_MAIL_SCAN : null;
  let base = String((env && env.SUBSIDY_MAIL_SCAN_URL) || '').trim().replace(/\/+$/, '');
  /* 有 Service Binding 但未設定 URL：用內部假網域（binding 只看 path/query） */
  if (!base && env && env.SUBSIDY_MAIL_SCAN) base = 'https://subsidy-mail-scan.internal';

  if (sample || !base) return mockReply(county, type, sample);

  /* 不帶 county（上游台／臺用字不確定），本地再篩；type 走白名單代碼 */
  const target = new URL(base + '/api/subsidy-notices');
  if (type) target.searchParams.set('type', type.code);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  let res;
  try {
    const opts = {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + String((env && env.SUBSIDY_MAIL_SCAN_TOKEN) || ''), Accept: 'application/json' },
      signal: ctrl.signal
    };
    /* 優先序：測試注入 → Service Binding（同帳號 workers.dev 互呼會 404）→ 全域 fetch */
    if (d.upstreamFetch) res = await d.upstreamFetch(target.toString(), opts);
    else if (binding) res = await binding.fetch(target.toString(), opts);
    else res = await fetch(target.toString(), opts);
  } catch (e) {
    clearTimeout(timer);
    const timeout = e && e.name === 'AbortError';
    return reply(502, { ok: false, error: timeout ? '郵件掃描服務逾時，請稍後再試' : '郵件掃描服務暫時無法使用（連線失敗）' });
  }
  if (!res.ok) {
    clearTimeout(timer);
    return reply(502, { ok: false, error: '郵件掃描服務暫時無法使用（HTTP ' + res.status + '）' });
  }
  let data;
  /* 讀 body 也算在 10 秒逾時內 */
  try { data = await res.json(); } catch { return reply(502, { ok: false, error: '郵件掃描服務回應格式錯誤' }); } finally { clearTimeout(timer); }
  const norm = normalizeUpstream(data);
  return reply(200, {
    ok: true, mock: false, sample: false, schema_version: norm.schema_version,
    generated_at: norm.generated_at, last_synced_at: norm.last_synced_at,
    items: filterNotices(norm.items, county, type ? type.label : '')
  });
}
