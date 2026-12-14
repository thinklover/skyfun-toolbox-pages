// AI Function 共用：同網域檢查、工具箱登入檢查、JSON 回應
import { checkToolboxToken } from './_lib.js';

export const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
export const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });

export function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

/** 通過回傳 { ok:true, body, uid, name }；否則回傳 { ok:false, response } */
export async function guard(request, env, maxBytes) {
  if (!sameOrigin(request)) return { ok: false, response: reply(403, { ok: false, error: '來源網站不允許' }) };
  let body = null;
  try {
    const raw = await request.text();
    if (raw.length > (maxBytes || 32768)) return { ok: false, response: reply(413, { ok: false, error: '內容太長，請精簡後再試' }) };
    body = JSON.parse(raw || '{}');
  } catch { return { ok: false, response: reply(400, { ok: false, error: '資料格式錯誤' }) }; }
  const token = String((body && body.token) || '').trim();
  if (!token || token.length > 4096) return { ok: false, response: reply(401, { ok: false, error: '請先登入工具箱' }) };
  let r;
  try { r = await checkToolboxToken(token, env); } catch { r = { ok: false, status: 502 }; }
  if (!r.ok) {
    const bad = r.status === 401 || r.status === 400;
    return { ok: false, response: reply(bad ? 401 : 502, { ok: false, error: bad ? '登入已失效，請重新登入工具箱' : '登入檢查暫時失敗，請稍後再試' }) };
  }
  return { ok: true, body, uid: r.uid, name: r.name || '' };
}
