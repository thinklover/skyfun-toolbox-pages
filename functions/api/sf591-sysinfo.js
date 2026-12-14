// 591 自動上架：從公司系統（skyfunsystem.com）唯讀帶入「業務本人電話」與「物件車位」（處長 12/14 21:49）。
// POST { token, address?, want?: ['phone','parking'] }
//   → { ok, phone?:{value,source}|null, parking?:{car,moto,source}|null, matched?:{count}, error?, code?, stop? }
// 安全／流量（處長硬規定）：
//   - 公司系統帳密只從 env.SKYFUN_SYS_USERNAME／SKYFUN_SYS_PASSWORD 讀；不印、不回傳、不 log 帳密／cookie／token。
//   - 只做 GET／POST 查詢（登入、SearchAccount、GetById、SearchContracts、GetContract），不呼叫任何寫入端點。
//   - 每次請求最多打公司系統 6 次（含登入），兩次之間至少間隔 400ms。
//   - 公司系統回 403／429／5xx：立刻停止不重試，並冷卻 10 分鐘（冷卻中完全不打公司系統）。
//   - 每個 uid 5 秒內只允許 1 次需要打公司系統的請求；同 uid＋地址結果快取 10 分鐘，電話依姓名快取 6 小時。
//   - 電話只用 token 驗證出的登入者本人姓名，不接受前端傳入姓名；不碰緊急聯絡人欄位；不回其他個資。
import { guard, reply } from '../_aiguard.js';
import { normName, normAddrExact, snippetFromAddress, pickPhone, parseParking, pickContract, listFrom } from '../_sf591sysinfo.js';

const ORIGIN = 'https://skyfunsystem.com';
const LOGIN_URL = ORIGIN + '/Home/Login';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const MAX_CALLS = 6;
const GAP_MS = 400;
const SESSION_TTL = 20 * 60 * 1000;
const COOLDOWN_MS = 10 * 60 * 1000;
const THROTTLE_MS = 5 * 1000;
const PHONE_TTL = 6 * 60 * 60 * 1000;
const PARKING_TTL = 10 * 60 * 1000;
const MAX_TEXT = 1024 * 1024;
const PHONE_SOURCE = '公司系統帳號資料';
const PARKING_SOURCE = '公司系統合約物件資料';

/* ---------- 模組層級狀態（同一個 isolate 內共用） ---------- */
const S = {
  session: null, // { jar: Map, at }
  cooldownUntil: 0,
  cooldownMsg: '',
  phoneCache: new Map(), // name → { at, value }
  parkingCache: new Map(), // uid|addr → { at, parking, matched }
  lastByUid: new Map(), // uid → ts
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => Date.now()
};

/** 測試用：重設狀態、注入 sleep／now（正式環境不呼叫） */
export const __test = {
  reset() {
    S.session = null; S.cooldownUntil = 0; S.cooldownMsg = '';
    S.phoneCache.clear(); S.parkingCache.clear(); S.lastByUid.clear();
  },
  setSleep(fn) { S.sleep = fn; },
  setNow(fn) { S.now = fn; },
  state: S
};

class SysError extends Error {
  constructor(code, message, status) { super(message); this.code = code; this.status = status; }
}

function prune(map, ttl) {
  if (map.size < 300) return;
  const t = S.now();
  for (const [k, v] of map) if (t - (v.at || v) > ttl) map.delete(k);
}

function stopBody(msg) {
  return { ok: false, stop: true, code: 'stop', error: msg };
}

function absorb(jar, res) {
  const list = res.headers && typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const raw of list) {
    const first = String(raw || '').split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) continue;
    if (value === '' || /deleted/i.test(value)) jar.delete(name);
    else jar.set(name, value);
  }
}

function cookieHeader(jar) {
  return jar && jar.size ? [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ') : '';
}

/** 單次請求的公司系統呼叫器：計次、間隔、遇 403／429／5xx 立刻停止並冷卻 */
class SysClient {
  constructor(env) {
    this.env = env;
    this.calls = 0;
    this.relogged = false;
  }

  async raw(url, opts, jar) {
    if (this.calls >= MAX_CALLS) throw new SysError('budget', '公司系統查詢次數已達本次上限');
    if (this.calls > 0) await S.sleep(GAP_MS);
    this.calls += 1;
    const headers = { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Origin: ORIGIN, ...(opts.headers || {}) };
    const ck = cookieHeader(jar);
    if (ck) headers.Cookie = ck;
    let res;
    try {
      res = await fetch(url, { method: opts.method || 'GET', headers, body: opts.body, redirect: 'manual' });
    } catch (_) {
      throw new SysError('network', '公司系統連線失敗');
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      const msg = '公司系統暫時無法查詢（HTTP ' + res.status + '），已停止';
      S.cooldownUntil = S.now() + COOLDOWN_MS;
      S.cooldownMsg = msg;
      throw new SysError('stop', msg, res.status);
    }
    if (jar) absorb(jar, res);
    return res;
  }

  async login() {
    S.session = null;
    const username = String(this.env.SKYFUN_SYS_USERNAME || '').trim();
    const password = String(this.env.SKYFUN_SYS_PASSWORD || '');
    const jar = new Map();
    const page = await this.raw(LOGIN_URL, { method: 'GET', headers: { Referer: ORIGIN + '/', Accept: 'text/html,*/*' } }, jar);
    await page.text().catch(() => '');
    const res = await this.raw(LOGIN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: LOGIN_URL, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ loginAccount: username, password, rememberMe: false })
    }, jar);
    const text = await res.text().catch(() => '');
    let payload = null;
    try { payload = JSON.parse(text); } catch (_) { payload = null; }
    const bad = (payload && payload.success === false) || (!res.ok && !(payload && payload.success)) || !jar.size;
    if (bad) {
      /* 登入失敗也冷卻，避免反覆嘗試造成帳號被鎖 */
      const msg = '公司系統登入失敗，已停止';
      S.cooldownUntil = S.now() + COOLDOWN_MS;
      S.cooldownMsg = msg;
      throw new SysError('stop', msg, res.status);
    }
    S.session = { jar, at: S.now() };
  }

  async ensureSession() {
    if (!S.session || S.now() - S.session.at > SESSION_TTL) await this.login();
  }

  /** 查詢 JSON；401 或被導回登入頁時重新登入一次再試 */
  async json(path, opts) {
    await this.ensureSession();
    for (;;) {
      const res = await this.raw(ORIGIN + path, {
        ...opts,
        headers: { 'X-Requested-With': 'XMLHttpRequest', ...(opts.headers || {}) }
      }, S.session.jar);
      const text = res.status >= 300 && res.status < 400 ? '' : await res.text().catch(() => '');
      if (text.length > MAX_TEXT) throw new SysError('toolarge', '公司系統回應過大');
      let data = null;
      try { data = JSON.parse(text); } catch (_) { data = null; }
      const loc = (res.headers && res.headers.get && res.headers.get('Location')) || '';
      const toLogin = res.status === 401 || (res.status >= 300 && res.status < 400) ||
        /\/Home\/Login/i.test(loc) || (data == null && /\/Home\/Login|loginAccount/i.test(text));
      if (toLogin) {
        if (this.relogged) throw new SysError('auth', '公司系統登入狀態無效');
        this.relogged = true;
        await this.login();
        continue;
      }
      if (!res.ok) throw new SysError('http', '公司系統查詢失敗（HTTP ' + res.status + '）', res.status);
      if (data == null) throw new SysError('badjson', '公司系統回應格式不符');
      return data;
    }
  }
}

function safeId(v) {
  const s = String(v ?? '').trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(s) ? s : '';
}

async function lookupPhone(client, name) {
  const q = '/Account/SearchAccount?term=' + encodeURIComponent(name) + '&activeOnly=true';
  const found = listFrom(await client.json(q, { method: 'GET', headers: { Referer: ORIGIN + '/Account/Account_Index' } }));
  const want = normName(name);
  const exact = found.filter((r) => r && normName(r.userName) === want);
  if (exact.length !== 1) return '';
  const id = safeId(exact[0].id);
  if (!id) return '';
  const j = await client.json('/Account/GetById/' + id, { method: 'GET', headers: { Referer: ORIGIN + '/Account/Account_Index' } });
  const d = j && typeof j === 'object' && j.data && typeof j.data === 'object' ? j.data : (j || {});
  /* 只取這四個欄位；不看 emergencyContact* 與其他個資 */
  return pickPhone({ mobile: exact[0].mobile, phone1: d.phone1, phone2: d.phone2, phone3: d.phone3 });
}

async function lookupParking(client, address) {
  const snippet = snippetFromAddress(address);
  if (!snippet) return { parking: null, matched: { count: 0 } };
  const referer = ORIGIN + '/Contrat/Contrat_Index';
  const j = await client.json('/Contrat/SearchContracts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Referer: referer },
    body: JSON.stringify({ page: 1, pageSize: 30, sortItems: [], rentAddress: snippet })
  });
  const { count, best } = pickContract(listFrom(j), address);
  if (!best) return { parking: null, matched: { count: 0 } };
  const id = safeId(best.id);
  if (!id) return { parking: null, matched: { count: 0 } };
  const c = await client.json('/Contrat/GetContract/' + id, { method: 'GET', headers: { Referer: referer } });
  const p = parseParking(c);
  return { parking: { car: p.car, moto: p.moto, source: PARKING_SOURCE }, matched: { count } };
}

function log(obj) {
  /* 只記流程數字，不記姓名、地址、帳密、cookie、token */
  try { console.log(JSON.stringify({ fn: 'sf591-sysinfo', ...obj })); } catch (_) { /* ignore */ }
}

export async function onRequestPost({ request, env }) {
  const g = await guard(request, env, 4096);
  if (!g.ok) return g.response;
  const e = env || {};
  if (!String(e.SKYFUN_SYS_USERNAME || '').trim() || !String(e.SKYFUN_SYS_PASSWORD || '')) {
    return reply(200, { ok: false, error: '公司系統查詢尚未啟用', code: 'disabled' });
  }
  if (S.now() < S.cooldownUntil) return reply(200, stopBody(S.cooldownMsg || '公司系統暫時無法查詢，已停止'));

  const rawWant = Array.isArray(g.body.want) ? g.body.want : ['phone', 'parking'];
  const wantPhone = rawWant.includes('phone');
  const wantParking = rawWant.includes('parking');
  const address = String(g.body.address || '').trim().slice(0, 200);
  const name = String(g.name || '').trim();
  const uid = String(g.uid);
  const out = { ok: true };
  const now = S.now();

  /* 先看快取 */
  let needPhone = false;
  if (wantPhone) {
    if (!name) out.phone = null;
    else {
      const hit = S.phoneCache.get(name);
      if (hit && now - hit.at < PHONE_TTL) out.phone = hit.value ? { value: hit.value, source: PHONE_SOURCE } : null;
      else needPhone = true;
    }
  }
  let needParking = false;
  const pkey = uid + '|' + normAddrExact(address);
  if (wantParking) {
    if (!address) { out.parking = null; out.matched = { count: 0 }; }
    else {
      const hit = S.parkingCache.get(pkey);
      if (hit && now - hit.at < PARKING_TTL) { out.parking = hit.parking; out.matched = hit.matched; }
      else needParking = true;
    }
  }
  if (!needPhone && !needParking) return reply(200, out);

  /* 需要打公司系統：每個 uid 5 秒內只允許 1 次 */
  const last = S.lastByUid.get(uid) || 0;
  if (now - last < THROTTLE_MS) {
    return reply(429, { ok: false, code: 'throttle', error: '查詢太頻繁，請稍候再試', retryAfter: Math.ceil((THROTTLE_MS - (now - last)) / 1000) });
  }
  S.lastByUid.set(uid, now);
  prune(S.lastByUid, 60 * 1000);

  const client = new SysClient(e);
  const started = S.now();
  try {
    if (needPhone) {
      const value = await lookupPhone(client, name);
      S.phoneCache.set(name, { at: S.now(), value });
      prune(S.phoneCache, PHONE_TTL);
      out.phone = value ? { value, source: PHONE_SOURCE } : null;
    }
    if (needParking) {
      const r = await lookupParking(client, address);
      S.parkingCache.set(pkey, { at: S.now(), parking: r.parking, matched: r.matched });
      prune(S.parkingCache, PARKING_TTL);
      out.parking = r.parking;
      out.matched = r.matched;
    }
    log({ ok: true, calls: client.calls, ms: S.now() - started, phone: needPhone ? !!out.phone : undefined, parking: needParking ? !!out.parking : undefined });
    return reply(200, out);
  } catch (err) {
    const code = (err && err.code) || 'error';
    log({ ok: false, calls: client.calls, ms: S.now() - started, code, status: err && err.status });
    if (code === 'stop') return reply(200, stopBody(err.message));
    return reply(502, { ok: false, code, error: (err && err.message) || '公司系統查詢失敗' });
  }
}
