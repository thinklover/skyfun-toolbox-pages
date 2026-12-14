/**
 * 誠實險投保名單：從公開 Google 試算表讀已投保姓名（不含電話）。
 * 補上正式 RPA 漏掉的「北四」分頁（gid 1145737489），並用同一套欄位規則掃所有分頁。
 * 不打公司系統 skyfunsystem.com。
 * 選用 ?part=1／?part=2：各讀一半分頁（每次約 22＋1 個子請求），回應多帶 part；不帶 part＝與舊版相同。
 */
import { checkToolboxToken } from '../_lib.js';
import { loadAllSheets } from '../_coverage-sheet-core.js';

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, max-age=60',
      ...extra
    }
  });
}

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ ok: false, error: 'method' }, 405);
  const token = request.headers.get('X-Skyfun-Session') || '';
  const auth = await checkToolboxToken(token, env);
  if (!auth.ok) return json({ ok: false, error: '請先登入工具箱' }, 401);
  try {
    const rawPart = new URL(request.url).searchParams.get('part') || '';
    if (rawPart && rawPart !== '1' && rawPart !== '2') return json({ ok: false, error: 'part 只能是 1 或 2' }, 400);
    const body = await loadAllSheets(rawPart);
    return json(body);
  } catch (err) {
    return json({ ok: false, error: err.message || '投保名單讀不到' }, 500);
  }
}
