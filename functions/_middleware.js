import { verifyCookie, readCookie, COOKIE_NAME } from './_lib.js';
import { LOGIN_PAGE_HTML } from './_login-page.js';

/**
 * 全站登入牆（預設拒絕）：
 * - 隱藏前綴一律 404；舊版領款收據 302 到套印頁。
 * - 公開白名單（外部作答頁 quiz、404、logo、插圖、登入頁需要的設定檔、/api/*、字型）一律放行。
 * - 其餘全部需要有效 tbx_docs cookie：
 *   - 內部 HTML 頁（/、*.html、目錄、無副檔名路徑）GET/HEAD → 回輕量登入頁（200）
 *   - 其他資源（/js、/css、/assets 內部目錄、/data、/docs、根目錄 PDF/Office、/files、/extensions、/mgr-report 資料…）→ 401
 *     （瀏覽器直接開分頁導覽時，回同一個輕量登入頁但維持 401，登入後自動重新載入原檔）
 */

/** 部署腳本、Worker 原始碼、Functions 原始碼等非網站檔：一律 404（不論是否登入） */
const HIDDEN_PREFIXES = ['/functions/', '/scripts/', '/workers/', '/services/', '/.github/', '/.vscode/', '/supabase/', '/archive/'];

/** 免登入（完整路徑，解碼後比對） */
const PUBLIC_EXACT = new Set([
  '/quiz.html',
  '/quiz', // Cloudflare Pages 會把 /quiz.html 308 到 /quiz
  '/404.html',
  '/404',
  '/assets/skyfun-logo.png',
  '/css/quiz.css',
  '/js/quiz.js',
  '/js/supabase-config.js',
  '/js/skyfun-departments.js',
  '/favicon.ico',
  '/robots.txt'
]);

/** 免登入（前綴） */
const PUBLIC_PREFIXES = ['/api/', '/fonts/', '/cdn-cgi/'];

/** 免登入（樣式）：外部作答頁與首頁插圖 */
const PUBLIC_PATTERNS = [/^\/assets\/illus-[A-Za-z0-9_-]+\.svg$/];

const NOINDEX_HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', Vary: 'Cookie' };

function decodePath(pathname) {
  try { return decodeURIComponent(pathname); } catch { return null; }
}

function isHidden(pathname) {
  const p = (decodePath(pathname) ?? pathname).toLowerCase();
  return HIDDEN_PREFIXES.some((x) => p.startsWith(x) || p === x.slice(0, -1));
}

/** 白名單只認「乾淨」路徑：解碼失敗、含 ..、反斜線、空段一律不算公開（交給登入牆） */
export function isPublic(pathname) {
  const p = decodePath(pathname);
  if (p === null) return false;
  if (/\\|\/\/|(^|\/)\.\.?(\/|$)|[\0-\x1f]/.test(p)) return false;
  if (PUBLIC_EXACT.has(p)) return true;
  if (PUBLIC_PREFIXES.some((x) => p.startsWith(x))) return true;
  return PUBLIC_PATTERNS.some((re) => re.test(p));
}

/** 內部 HTML 頁：/、目錄（/mgr-report/）、*.html、Pages 無副檔名形式（/admin/foo、/growth-compass） */
export function isHtmlPage(pathname) {
  const p = decodePath(pathname) ?? pathname;
  if (p.endsWith('/')) return true;
  const last = p.slice(p.lastIndexOf('/') + 1);
  if (/\.html?$/i.test(last)) return true;
  return !last.includes('.');
}

function loginPage(request, status) {
  return new Response(request.method === 'HEAD' ? null : LOGIN_PAGE_HTML, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...NOINDEX_HEADERS }
  });
}

function unauthorized() {
  return new Response('Unauthorized: 請先登入星鴻工具箱\n', {
    status: 401,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', ...NOINDEX_HEADERS }
  });
}

/** 瀏覽器在網址列／新分頁直接開檔（例如 PDF）：回登入頁讓使用者登入後自動重新載入 */
function isDocumentNavigation(request) {
  if (request.method !== 'GET') return false;
  const accept = request.headers.get('Accept') || '';
  const dest = request.headers.get('Sec-Fetch-Dest');
  return /text\/html/i.test(accept) && (!dest || dest === 'document');
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (isHidden(url.pathname)) {
    return new Response('Not Found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  // 舊版無版次領款收據：不提供原檔，改轉到套印頁（不必先通過登入牆）
  const pathDec = decodePath(url.pathname) ?? url.pathname;
  if (pathDec === '/領款收據.pdf' || pathDec === '/docs/forms/領款收據.pdf') {
    return Response.redirect(new URL('/?page=business-receipt-print', url).toString(), 302);
  }
  if (isPublic(url.pathname)) return next();

  const ok = await verifyCookie(env, readCookie(request, COOKIE_NAME));
  if (!ok) {
    const method = request.method;
    if (isHtmlPage(url.pathname)) {
      if (method === 'GET' || method === 'HEAD') return loginPage(request, 200);
      return unauthorized();
    }
    if (isDocumentNavigation(request)) return loginPage(request, 401);
    return unauthorized();
  }

  const res = await next();
  const out = new Response(res.body, res);
  const type = out.headers.get('Content-Type') || '';
  // HTML 每次重新驗證（部署後立即生效）；其他受保護資源只允許瀏覽器私有快取
  out.headers.set('Cache-Control', /text\/html/i.test(type) || isHtmlPage(url.pathname) ? 'private, no-cache' : 'private, max-age=3600');
  out.headers.append('Vary', 'Cookie');
  return out;
}
