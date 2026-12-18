/**
 * T-162 處長代管案件移轉：「2026業務顧關表」未結案客訴比對（同源 proxy，唯讀）
 * GET /api/crm-complaints
 * - Authorization: Bearer <工具箱登入 token>；以 RPC escrow_handover_list 判斷是否有「處長代管案件移轉」權限
 *   （處長／儲備處長、簡為倢／邱奕棋／黃怡婷／陳柏勳、客服部）；無 token 401、無權限 403、非 GET 405
 * - 資料來源：Google 試算表「2026業務顧關表」（目前為「知道連結者可檢視」），以 gviz CSV 匯出逐分頁讀取；
 *   不使用、也不需要任何 Google 金鑰。gviz 遇到不存在的分頁會「改回第一個分頁」，
 *   因此內容與第一個分頁完全相同的其他分頁一律視為「找不到分頁」，不重複計算。
 * - 只回未結案（A 欄不是 TRUE）且有案件地址的列，欄位只留：分頁、日期、案件地址、類別、內容（截 160 字）、級別、
 *   客服專員、營業處、處長姓名、處理負責人；不回房東／房客姓名。
 * - A 欄勾選框「結案(完成請打勾)」打勾（TRUE／✓／✔／☑／✅／1／是／Y／YES／已結案）一律視為已結案、不列入。
 * - 快取：同一個 isolate 記憶體 10 分鐘 + Cloudflare edge cache 10 分鐘；
 *   ?refresh=1 或 ?force=1（'1' 或 'true'）＝強制重整：略過記憶體快取，且抓試算表時 cacheTtl 0、cache: 'no-store'、
 *   網址加 &_=<時間> 破壞快取，確實重抓 Google 試算表；成功後更新記憶體快取。
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../_config.js';

export const SHEET_ID = '1bWcgE1Fm_W2BKLqbwvhmEmQId5vJ1FWvMwZMb1QrqD4';
export const SHEET_NAME = '2026業務顧關表';
export const TABS = ['A台北', 'B新北', 'C桃園', 'G基隆', 'Q宜蘭', 'D台中', 'L彰化', 'P南投', 'H竹市', 'J竹縣', 'E台南', 'I嘉義', 'F高雄'];
const CACHE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });

let memo = null; // { at, data }

export function tabUrl(tab) {
  return 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(tab);
}

/** RFC4180 CSV（含引號內換行、"" 跳脫） */
export function parseCsv(text) {
  const s = String(text == null ? '' : text).replace(/^\ufeff/, '');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function clip(v, max) {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

/** A 欄勾選框：打勾值＝已結案；FALSE／空白／0／否／☐／其他＝未結案 */
const CLOSED_VALUES = ['TRUE', '✓', '✔', '☑', '✅', '1', '是', 'Y', 'YES', '已結案'];
export function isClosed(v) {
  const t = String(v == null ? '' : v).replace(/[\s\uFE0E\uFE0F]+/g, '').toUpperCase();
  return CLOSED_VALUES.indexOf(t) >= 0;
}

/** ?refresh=1／?force=1（或 true）＝強制重整 */
export function isForce(params) {
  return ['refresh', 'force'].some((k) => {
    const v = String(params.get(k) || '').trim().toLowerCase();
    return v === '1' || v === 'true';
  });
}

/** 一個分頁的 CSV → { scanned, open: [...] }（第一列為表頭） */
export function openRowsOf(tab, csvText) {
  const rows = parseCsv(csvText);
  let scanned = 0;
  const open = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const addr = clip(r[5], 120);
    if (!addr) continue;
    scanned++;
    if (isClosed(r[0])) continue;
    open.push({
      tab,
      date: clip(r[1], 20),
      address: addr,
      category: clip(r[6], 40),
      content: clip(r[7], 160),
      level: clip(r[8], 10),
      agent: clip(r[2], 20),
      office: clip(r[9], 20),
      manager: clip(r[10], 20),
      owner: clip(r[11], 20)
    });
  }
  return { scanned, open };
}

async function fetchText(url, fetchImpl, refresh) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS) : 0;
  const opts = { signal: ctl ? ctl.signal : undefined };
  if (refresh) {
    url += '&_=' + Date.now();
    opts.cf = { cacheTtl: 0, cacheEverything: false };
    opts.cache = 'no-store';
  } else {
    opts.cf = { cacheTtl: 600, cacheEverything: true };
  }
  try {
    let res;
    try { res = await fetchImpl(url, opts); } catch (e) {
      /* 少數執行環境不支援 cache 選項 → 拿掉再試一次（仍有 cacheTtl 0 與快取破壞參數） */
      if (!opts.cache || !/cache/i.test(String(e && e.message))) throw e;
      delete opts.cache;
      res = await fetchImpl(url, opts);
    }
    const ct = String(res.headers && res.headers.get ? res.headers.get('content-type') || '' : '');
    const body = await res.text();
    if (!res.ok) return { ok: false, status: res.status };
    if (ct.indexOf('text/csv') < 0 && /<html/i.test(body.slice(0, 500))) return { ok: false, status: res.status, html: true };
    return { ok: true, body };
  } catch (e) {
    return { ok: false, status: 0 };
  } finally { if (timer) clearTimeout(timer); }
}

/** 抓 13 個分頁並整理；fetchImpl 可注入（測試用） */
export async function loadComplaints(fetchImpl, opts) {
  const f = fetchImpl || fetch;
  const refresh = !!(opts && opts.refresh);
  const texts = await Promise.all(TABS.map((t) => fetchText(tabUrl(t), f, refresh)));
  const first = texts[0] && texts[0].ok ? texts[0].body : null;
  const tabs = [];
  let scanned = 0;
  let open = [];
  TABS.forEach((t, i) => {
    const r = texts[i];
    if (!r || !r.ok) { tabs.push({ tab: t, ok: false, error: r && r.html ? '沒有讀取權限' : '讀取失敗' + (r && r.status ? '（' + r.status + '）' : '') }); return; }
    if (i > 0 && first != null && r.body === first) { tabs.push({ tab: t, ok: false, error: '找不到分頁' }); return; }
    const o = openRowsOf(t, r.body);
    scanned += o.scanned;
    open = open.concat(o.open);
    tabs.push({ tab: t, ok: true, scanned: o.scanned, open: o.open.length });
  });
  const okTabs = tabs.filter((t) => t.ok).length;
  return {
    ok: okTabs > 0,
    source: SHEET_NAME,
    fetchedAt: new Date().toISOString(),
    scanned,
    openCount: open.length,
    partial: okTabs < TABS.length,
    tabs,
    items: open,
    error: okTabs ? '' : '讀不到顧關表（可能已取消「知道連結者可檢視」）'
  };
}

async function hasScope(token, env, fetchImpl) {
  const url = (env && env.SUPABASE_URL) || SUPABASE_URL;
  const key = (env && env.SUPABASE_ANON_KEY) || SUPABASE_ANON_KEY;
  try {
    const res = await (fetchImpl || fetch)(url + '/rest/v1/rpc/escrow_handover_list', {
      method: 'POST',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: token })
    });
    if (!res.ok) return false;
    const j = await res.json();
    return !!(j && j.ok === true);
  } catch (e) { return false; }
}

export function _resetMemo() { memo = null; }

export async function handle(request, env, deps) {
  const d = deps || {};
  if (request.method !== 'GET') return reply(405, { ok: false, error: '只接受 GET' });
  const m = String(request.headers.get('Authorization') || '').match(/^Bearer\s+(\S{8,400})$/);
  if (!m) return reply(401, { ok: false, error: '請先登入工具箱' });
  if (!(await hasScope(m[1], env, d.authFetch))) return reply(403, { ok: false, error: '無權限檢視（僅處長代管案件移轉可用）' });
  const refresh = isForce(new URL(request.url).searchParams);
  const now = Date.now();
  if (!refresh && memo && now - memo.at < CACHE_MS) return reply(200, Object.assign({ cached: true }, memo.data));
  const data = await loadComplaints(d.sheetFetch, { refresh });
  if (data.ok) memo = { at: now, data };
  return reply(data.ok ? 200 : 502, data);
}

export const onRequest = (ctx) => handle(ctx.request, ctx.env);
