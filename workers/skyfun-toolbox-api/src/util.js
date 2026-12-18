/** skyfun-toolbox-api 共用：JSON 回應、Supabase 設定（只從 env 讀，絕不回傳或記錄金鑰） */
export const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

export function reply(status, obj, extraHeaders) {
  return new Response(JSON.stringify(obj), { status, headers: Object.assign({}, JSON_HEADERS, extraHeaders || {}) });
}

export const CONFIG_ERROR = '伺服器尚未設定 SUPABASE_URL／SUPABASE_ANON_KEY';

/** env.SUPABASE_URL＋env.SUPABASE_ANON_KEY 都有才回 { url, key }，否則 null */
export function supabaseConfig(env) {
  const url = String((env && env.SUPABASE_URL) || '').trim().replace(/\/+$/, '');
  const key = String((env && env.SUPABASE_ANON_KEY) || '').trim();
  return url && key ? { url, key } : null;
}
