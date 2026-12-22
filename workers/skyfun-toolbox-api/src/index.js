/**
 * skyfun-toolbox-api：工具箱共用 API Worker（測試站與正式站前端都直接呼叫這個 Worker）
 *   GET /health
 *   GET /api/crm-complaints   顧關表未結案客訴比對（T-162，./crm-complaints.js）
 *   GET /api/subsidy-notices  三百億退件通知（T-159，./subsidy-notices.js；T-203 成功時由 ./subsidy-address.js
 *                             從 D1 env.SUBSIDY_DB 只讀補 rent_address）
 * - CORS：只對 env.ALLOWED_ORIGINS 白名單內的 Origin 回 Access-Control-Allow-Origin（所有回應都套用，含錯誤）
 * - 密鑰（SUPABASE_URL、SUPABASE_ANON_KEY、SUBSIDY_MAIL_SCAN_URL、SUBSIDY_MAIL_SCAN_TOKEN）只從 env 讀，
 *   用 wrangler secret put 設定；不回傳、不記錄
 */
import * as crm from './crm-complaints.js';
import * as subsidy from './subsidy-notices.js';
import * as address from './subsidy-address.js';
import { reply } from './util.js';

export const SERVICE = 'skyfun-toolbox-api';
export const DEFAULT_ORIGINS = ['https://toolbox.skyfunsystem.com', 'https://skyfun-toolbox-preview.pages.dev'];
const ALLOW_METHODS = 'GET, OPTIONS';
const ALLOW_HEADERS = 'Authorization, Content-Type';

export function allowedOrigins(env) {
  const list = String((env && env.ALLOWED_ORIGINS) || '').split(',').map((s) => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_ORIGINS.slice();
}

/** 回傳允許的 Origin（原字串），不允許回 '' */
export function corsOrigin(request, env) {
  const origin = request.headers.get('Origin') || '';
  return origin && allowedOrigins(env).indexOf(origin) >= 0 ? origin : '';
}

/** 在回應上加 CORS 標頭（Vary: Origin 一律帶，避免快取混用不同 Origin 的回應） */
export function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  const origin = corsOrigin(request, env);
  if (origin) headers.set('Access-Control-Allow-Origin', origin);
  else headers.delete('Access-Control-Allow-Origin');
  const vary = headers.get('Vary');
  if (!vary) headers.set('Vary', 'Origin');
  else if (!/(^|,)\s*origin\s*(,|$)/i.test(vary)) headers.set('Vary', vary + ', Origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function preflight(request, env) {
  const headers = new Headers({ Vary: 'Origin' });
  const origin = corsOrigin(request, env);
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', ALLOW_METHODS);
    headers.set('Access-Control-Allow-Headers', ALLOW_HEADERS);
    headers.set('Access-Control-Max-Age', '86400');
  }
  return new Response(null, { status: 204, headers });
}

const ROUTES = {
  '/health': () => reply(200, { ok: true, service: SERVICE }),
  '/api/crm-complaints': (request, env, deps) => crm.handle(request, env, deps),
  /* T-203：成功回應再由 ./subsidy-address.js 從 D1（env.SUBSIDY_DB）只讀補 rent_address */
  '/api/subsidy-notices': async (request, env, deps) => address.withRentAddress(await subsidy.handle(request, env, deps), env, deps)
};

/**
 * 路由（未加 CORS）；deps 可注入 { authFetch, sheetFetch, upstreamFetch, subsidyDb }（測試用）
 */
async function route(request, env, deps) {
  const pathname = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
  if (request.method === 'OPTIONS') return preflight(request, env);
  const fn = Object.prototype.hasOwnProperty.call(ROUTES, pathname) ? ROUTES[pathname] : null;
  if (!fn) return reply(404, { ok: false, error: '找不到此路徑' });
  if (request.method !== 'GET') return reply(405, { ok: false, error: '只接受 GET' }, { Allow: ALLOW_METHODS });
  return fn(request, env || {}, deps);
}

export async function handle(request, env, deps) {
  let res;
  try {
    res = await route(request, env || {}, deps);
  } catch (e) {
    res = reply(500, { ok: false, error: '伺服器錯誤' });
  }
  return withCors(res, request, env || {});
}

/* 測試用具名 export */
export const isClosed = crm.isClosed;
export const isForce = crm.isForce;
export const openRowsOf = crm.openRowsOf;
export const parseCsv = crm.parseCsv;
export const loadComplaints = crm.loadComplaints;
export const _resetMemo = crm._resetMemo;
export const handleCrmComplaints = crm.handle;
export const handleSubsidyNotices = subsidy.handle;
export const canEnterAdminZone = subsidy.canEnterAdminZone;
export const filterNotices = subsidy.filterNotices;
export const normalizeUpstream = subsidy.normalizeUpstream;
export const MOCK_ITEMS = subsidy.MOCK_ITEMS;

export default {
  fetch(request, env) {
    return handle(request, env);
  }
};
