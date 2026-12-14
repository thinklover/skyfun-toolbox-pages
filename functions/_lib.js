import { SUPABASE_URL, SUPABASE_ANON_KEY, EMBEDDED_COOKIE_SECRET } from './_config.js';

export const COOKIE_NAME = 'tbx_docs';
export const COOKIE_TTL_SEC = 8 * 60 * 60; // 8 小時

const enc = new TextEncoder();

function b64url(buf) {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacKey(env) {
  const secret = (env && env.DOCS_COOKIE_SECRET) || EMBEDDED_COOKIE_SECRET;
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sha16(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(String(s)));
  return b64url(d).slice(0, 16);
}

export async function signCookie(env, uidHash, nowSec) {
  const exp = (nowSec || Math.floor(Date.now() / 1000)) + COOKIE_TTL_SEC;
  const payload = `v1.${exp}.${uidHash}`;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(payload));
  return { value: `${payload}.${b64url(sig)}`, exp };
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function verifyCookie(env, value) {
  const parts = String(value || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(parts[2])) return false;
  const payload = `${parts[0]}.${parts[1]}.${parts[2]}`;
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(payload));
  return timingSafeEqual(b64url(sig), parts[3]);
}

export function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return '';
}

export function cookieHeaders(value, maxAge) {
  return [
    `${COOKIE_NAME}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`,
    /* 給前端判斷 cookie 是否還在（不含任何憑證） */
    `tbx_docs_hint=${maxAge > 0 ? '1' : ''}; Path=/; Max-Age=${maxAge}; Secure; SameSite=Lax`
  ];
}

/** 只讀：以工具箱 token 呼叫既有 RPC toolbox_me（與前端每次開站相同的呼叫） */
export async function checkToolboxToken(token, env) {
  /* DOCS_AUTH_UPSTREAM 僅供本機測試指向假伺服器；正式不設定 */
  const base = (env && env.DOCS_AUTH_UPSTREAM) || SUPABASE_URL;
  const res = await fetch(`${base}/rest/v1/rpc/toolbox_me`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_token: token })
  });
  if (!res.ok) return { ok: false, status: res.status };
  const data = await res.json().catch(() => null);
  if (data && data.ok && data.user && (data.user.id || data.user.username)) {
    /* name：工具箱登入者姓名（空則用 username）；既有呼叫端只用 uid，不受影響 */
    const name = String(data.user.name || '').trim() || String(data.user.username || '').trim();
    return { ok: true, uid: String(data.user.id || data.user.username), name };
  }
  return { ok: false, status: 401 };
}
