/**
 * T-203 三百億通知頁「租屋地址」：共用 Worker skyfun-toolbox-api 自己從 D1 補 rent_address
 * （移植自測試站 T-203 的地址補齊邏輯，行為相同）
 * - 只處理 GET /api/subsidy-notices 原本會回 200 且 JSON ok === true 的成功回應；其他回應原樣不動
 * - mock === true（?sample=1 或上游未設定）：不查 D1，enrichSample 補範例地址，address_source: 'sample'
 * - 否則用 env.SUBSIDY_DB（D1 subsidy_mail_db）只讀 SELECT：
 *     1. case_no → subsidy_reject_cases（found／multi 且 addresses_json 有地址）
 *     2. normName(applicant_name)|countyKey(county) → subsidy_reject_address_cache（found／multi 且有地址）
 *     3. 都沒有 → rent_address: null、rent_address_status: 'none'
 *   多筆地址以「／」串接（去空白、去重）；address_source: 'd1'
 * - D1 未綁定或查詢失敗：仍回 200，每筆補 rent_address: null、rent_address_status: 'error'，加 warning
 * - 只執行 SELECT；不呼叫任何外部服務；不回傳、不記錄 token
 */

export const D1_BATCH = 90;
export const ADDRESS_WARNING = '租屋地址暫時無法取得';
const ADDR_SEP = '／';
const GOOD = ['found', 'multi'];

/* ---------- 正規化（同 t201 worker util.js／address.js cacheKey） ---------- */

function nfkc(v) {
  return String(v == null ? '' : v).normalize('NFKC');
}

/** 姓名：NFKC、去空白 */
export function normName(v) {
  return nfkc(v).replace(/\s+/g, '');
}

/** 縣市 key：NFKC、去空白、臺→台、長度>2 去結尾「市／縣」 */
export function countyKey(v) {
  let s = nfkc(v).replace(/\s+/g, '').replace(/臺/g, '台');
  if (s.length > 2) s = s.replace(/[市縣]$/, '');
  return s;
}

export function cacheKey(name, county) {
  return normName(name) + '|' + countyKey(county);
}

/* ---------- 地址 ---------- */

/** addresses_json → 去空白、去重後的地址字串陣列（壞 JSON 回 []） */
export function parseAddresses(raw) {
  if (raw == null || raw === '') return [];
  let arr;
  try { arr = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const a of arr) {
    const s = String(a && typeof a === 'object' ? (a.address == null ? '' : a.address) : (a == null ? '' : a)).trim();
    if (s && out.indexOf(s) < 0) out.push(s);
  }
  return out;
}

/** D1 列（address_status, addresses_json）→ { address, status } 或 null（不可用） */
export function pickAddress(row) {
  if (!row) return null;
  const status = String(row.address_status || '').trim();
  if (GOOD.indexOf(status) < 0) return null;
  const list = parseAddresses(row.addresses_json);
  if (!list.length) return null;
  return { address: list.join(ADDR_SEP), status: list.length > 1 ? 'multi' : status };
}

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

async function selectIn(db, sql, keys) {
  const rows = [];
  for (const part of chunk(keys, D1_BATCH)) {
    const q = sql.replace('{IN}', part.map(() => '?').join(','));
    const r = await db.prepare(q).bind(...part).all();
    for (const row of (r && r.results) || []) rows.push(row);
  }
  return rows;
}

/** 從 D1 查地址（只讀）→ 每個 item 補 rent_address／rent_address_status */
export async function enrichFromD1(items, db) {
  const list = Array.isArray(items) ? items : [];
  const caseNos = [...new Set(list.map((it) => String((it && it.case_no) || '').trim()).filter(Boolean))];
  const caseMap = new Map();
  if (caseNos.length) {
    const rows = await selectIn(db, 'SELECT case_no, address_status, addresses_json FROM subsidy_reject_cases WHERE case_no IN ({IN})', caseNos);
    for (const r of rows) caseMap.set(String(r.case_no), r);
  }
  const resolved = new Map();
  const needCache = new Set();
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const cn = String(it.case_no || '').trim();
    const hit = cn ? pickAddress(caseMap.get(cn)) : null;
    if (hit) { resolved.set(it, hit); continue; }
    if (normName(it.applicant_name) && countyKey(it.county)) needCache.add(cacheKey(it.applicant_name, it.county));
  }
  const cacheMap = new Map();
  if (needCache.size) {
    const rows = await selectIn(db, 'SELECT cache_key, address_status, addresses_json FROM subsidy_reject_address_cache WHERE cache_key IN ({IN})', [...needCache]);
    for (const r of rows) cacheMap.set(String(r.cache_key), r);
  }
  return list.map((it) => {
    if (!it || typeof it !== 'object') return it;
    let hit = resolved.get(it);
    if (!hit && normName(it.applicant_name) && countyKey(it.county)) hit = pickAddress(cacheMap.get(cacheKey(it.applicant_name, it.county)));
    return Object.assign({}, it, hit
      ? { rent_address: hit.address, rent_address_status: hit.status }
      : { rent_address: null, rent_address_status: 'none' });
  });
}

/** 範例資料（mock）：不查 D1，補明顯是範例的地址；每 3 筆中第 3 筆故意沒有地址，第 2 筆示範多筆 */
export function enrichSample(items) {
  return (Array.isArray(items) ? items : []).map((it, i) => {
    if (!it || typeof it !== 'object') return it;
    const county = String(it.county || '').trim() || '桃園市';
    const n = i + 1;
    if (i % 3 === 2) return Object.assign({}, it, { rent_address: null, rent_address_status: 'none' });
    if (i % 3 === 1) {
      return Object.assign({}, it, {
        rent_address: county + '範例區範例路 ' + n + ' 號' + ADDR_SEP + county + '範例區示範街 ' + n + ' 號 2 樓',
        rent_address_status: 'multi'
      });
    }
    return Object.assign({}, it, { rent_address: county + '範例區範例路 ' + n + ' 號', rent_address_status: 'found' });
  });
}

/* ---------- 套用到 /api/subsidy-notices 回應 ---------- */

/** D1 binding：測試可用 deps.subsidyDb 注入；正式用 env.SUBSIDY_DB */
function dbOf(env, deps) {
  if (deps && Object.prototype.hasOwnProperty.call(deps, 'subsidyDb')) return deps.subsidyDb;
  return env ? env.SUBSIDY_DB : undefined;
}

/**
 * 原本 subsidy-notices handle() 的回應 → 成功（200 且 ok === true）時補地址，其他原樣回傳。
 * 回應標頭（Content-Type、Cache-Control 等）沿用原本的。
 */
export async function withRentAddress(response, env, deps) {
  if (!response || response.status !== 200) return response;
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  const rebuild = (body) => {
    const headers = new Headers(response.headers);
    headers.delete('Content-Length');
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.ok !== true) return rebuild(text);

  const items = Array.isArray(data.items) ? data.items : [];
  let out;
  if (data.mock === true) {
    out = Object.assign({}, data, { items: enrichSample(items), address_source: 'sample' });
  } else {
    try {
      const db = dbOf(env, deps);
      if (!db || typeof db.prepare !== 'function') throw new Error('no db');
      out = Object.assign({}, data, { items: await enrichFromD1(items, db), address_source: 'd1' });
    } catch (e) {
      out = Object.assign({}, data, {
        items: items.map((it) => (it && typeof it === 'object'
          ? Object.assign({}, it, { rent_address: null, rent_address_status: 'error' }) : it)),
        address_source: 'd1',
        warning: ADDRESS_WARNING
      });
    }
  }
  return rebuild(JSON.stringify(out));
}
