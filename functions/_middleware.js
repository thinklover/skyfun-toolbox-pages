import { verifyCookie, readCookie, COOKIE_NAME } from './_lib.js';

/** 需登入才能取得的路徑：/docs/* 與根目錄的 PDF／Office 檔 */
function isProtected(pathname) {
  let p = pathname;
  try { p = decodeURIComponent(pathname); } catch { /* keep */ }
  if (p === '/docs' || p.startsWith('/docs/')) return true;
  if (/^\/[^/]+\.(pdf|docx?|xlsx?|pptx?)$/i.test(p)) return true;
  return false;
}

function deniedHtml() {
  return `<!DOCTYPE html><html lang="zh-TW"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>請先登入星鴻工具箱</title>
<style>body{font-family:system-ui,-apple-system,"Noto Sans TC",sans-serif;background:#f8fafc;color:#334155;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.box{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px 24px;max-width:360px;text-align:center;box-shadow:0 4px 20px rgba(15,23,42,.06)}
a{display:inline-block;margin-top:14px;padding:10px 18px;border-radius:10px;background:#7c3aed;color:#fff;text-decoration:none;font-weight:700}</style></head>
<body><div class="box"><h1 style="font-size:1.15rem;margin:0 0 8px">🔒 此檔案需登入工具箱</h1><p id="m" style="margin:0;font-size:.92rem">正在確認登入狀態…</p><a href="/">前往工具箱登入</a></div>
<script>
(function(){
  var m=document.getElementById('m');
  var tok='';
  try{var s=JSON.parse(localStorage.getItem('skyfun-toolbox-auth-supabase-v1')||'null');tok=(s&&(s.supabaseToken||s.token))||'';}catch(e){}
  var k='tbx-docs-retry:'+location.pathname;
  if(!tok||sessionStorage.getItem(k)){m.textContent='請先登入工具箱後再開啟此檔案。';return;}
  sessionStorage.setItem(k,'1');
  fetch('/api/docs-session',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:tok})})
    .then(function(r){return r.json().catch(function(){return {};});})
    .then(function(d){if(d&&d.ok){try{localStorage.setItem('skyfun-docs-cookie-exp',String(d.exp));}catch(e){}location.reload();}else{m.textContent='登入已失效，請重新登入工具箱。';}})
    .catch(function(){m.textContent='連線失敗，請重新登入工具箱。';})
    .finally(function(){setTimeout(function(){sessionStorage.removeItem(k);},5000);});
})();
</script></body></html>`;
}

/** 部署腳本、Worker 原始碼、Functions 原始碼等非網站檔：一律 404（不論是否登入） */
const HIDDEN_PREFIXES = ['/functions/', '/scripts/', '/workers/', '/services/', '/.github/', '/.vscode/', '/supabase/', '/archive/'];

function isHidden(pathname) {
  let p = pathname;
  try { p = decodeURIComponent(pathname); } catch { /* keep */ }
  p = p.toLowerCase();
  return HIDDEN_PREFIXES.some((x) => p.startsWith(x) || p === x.slice(0, -1));
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (isHidden(url.pathname)) {
    return new Response('Not Found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  // 舊版無版次領款收據：不提供原檔，改轉到套印頁（不必先通過檔案登入牆）
  let pathDec = url.pathname;
  try { pathDec = decodeURIComponent(url.pathname); } catch { /* keep */ }
  if (pathDec === '/領款收據.pdf' || pathDec === '/docs/forms/領款收據.pdf') {
    return Response.redirect(new URL('/?page=business-receipt-print', url).toString(), 302);
  }
  if (!isProtected(url.pathname)) return next();

  const ok = await verifyCookie(env, readCookie(request, COOKIE_NAME));
  if (!ok) {
    const accept = request.headers.get('Accept') || '';
    const wantsHtml = request.method === 'GET' && /text\/html/i.test(accept) && (request.headers.get('Sec-Fetch-Dest') || 'document') === 'document';
    return new Response(wantsHtml ? deniedHtml() : 'Unauthorized: 請先登入星鴻工具箱\n', {
      status: 401,
      headers: {
        'Content-Type': wantsHtml ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex',
        Vary: 'Cookie'
      }
    });
  }
  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'private, max-age=3600');
  out.headers.append('Vary', 'Cookie');
  return out;
}
