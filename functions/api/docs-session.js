import { checkToolboxToken, signCookie, cookieHeaders, sha16, COOKIE_TTL_SEC } from '../_lib.js';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

/** POST {token}：驗證工具箱登入後發 8 小時短效簽章 cookie；DELETE：清除 */
export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status: 403, headers: JSON_HEADERS });
  let body = null;
  try { body = await request.json(); } catch { body = null; }
  const token = String((body && body.token) || '').trim();
  if (!token || token.length > 4096) {
    return new Response(JSON.stringify({ ok: false, error: 'no_token' }), { status: 401, headers: JSON_HEADERS });
  }
  let r;
  try { r = await checkToolboxToken(token, env); } catch { r = { ok: false, status: 502 }; }
  if (!r.ok) {
    const status = r.status === 401 || r.status === 400 ? 401 : 502;
    return new Response(JSON.stringify({ ok: false, error: status === 401 ? 'invalid_session' : 'upstream' }), { status, headers: JSON_HEADERS });
  }
  const { value, exp } = await signCookie(env, await sha16(r.uid));
  const h = new Headers(JSON_HEADERS);
  cookieHeaders(value, COOKIE_TTL_SEC).forEach((c) => h.append('Set-Cookie', c));
  return new Response(JSON.stringify({ ok: true, exp }), { status: 200, headers: h });
}

export async function onRequestDelete({ request }) {
  if (!sameOrigin(request)) return new Response(JSON.stringify({ ok: false }), { status: 403, headers: JSON_HEADERS });
  const h = new Headers(JSON_HEADERS);
  cookieHeaders('', 0).forEach((c) => h.append('Set-Cookie', c));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
}
