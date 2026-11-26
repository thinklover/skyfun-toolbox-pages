/**
 * /docs 檔案保護：登入工具箱後向 /api/docs-session 換一張 8 小時短效簽章 cookie（HttpOnly），
 * 站內預覽、下載、新分頁開 PDF 都靠這張 cookie。登出時清除。
 */
(function () {
  'use strict';

  const EXP_KEY = 'skyfun-docs-cookie-exp';
  const REFRESH_MARGIN_SEC = 30 * 60;
  let inflight = null;

  function storedExp() {
    try { return Number(localStorage.getItem(EXP_KEY) || 0) || 0; } catch (e) { return 0; }
  }

  function reloadFailedDocsMedia() {
    document.querySelectorAll('img[src*="/docs/"]').forEach(function (img) {
      if (img.complete && img.naturalWidth === 0) {
        const src = img.getAttribute('src');
        img.removeAttribute('src');
        img.setAttribute('src', src);
      }
    });
    document.querySelectorAll('iframe[src*="docs/"]').forEach(function (fr) {
      const src = fr.getAttribute('src');
      if (src) fr.setAttribute('src', src);
    });
  }

  function ensure(force) {
    const a = window.skyfunAuth;
    const token = a && typeof a.getToken === 'function' ? a.getToken() : '';
    if (!token) return Promise.resolve(false);
    const now = Math.floor(Date.now() / 1000);
    const hasHint = document.cookie.split(/;\s*/).indexOf('tbx_docs_hint=1') >= 0;
    if (!force && hasHint && storedExp() - now > REFRESH_MARGIN_SEC) return Promise.resolve(true);
    if (inflight) return inflight;
    inflight = fetch('/api/docs-session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token })
    })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (d) {
        if (d && d.ok) {
          try { localStorage.setItem(EXP_KEY, String(d.exp || 0)); } catch (e) { /* ignore */ }
          reloadFailedDocsMedia();
          return true;
        }
        return false;
      })
      .catch(function () { return false; })
      .finally(function () { inflight = null; });
    return inflight;
  }

  function clear() {
    try { localStorage.removeItem(EXP_KEY); } catch (e) { /* ignore */ }
    return fetch('/api/docs-session', { method: 'DELETE', credentials: 'same-origin' }).catch(function () {});
  }

  window.skyfunDocsSession = { ensure: ensure, clear: clear };

  /* 登入／重新整理後：cookie 不在或快到期才向後端換新（避免每次開站都多打一次驗證） */
  document.addEventListener('skyfun-auth-ready', function () { ensure(false); });
  if (window.skyfunAuth && window.skyfunAuth.isReady && window.skyfunAuth.isReady()) ensure(false);
  /* 長時間開著頁面：每 20 分鐘檢查一次是否快到期 */
  setInterval(function () {
    if (window.skyfunAuth && window.skyfunAuth.isReady && window.skyfunAuth.isReady()) ensure(false);
  }, 20 * 60 * 1000);
  document.addEventListener('click', function (e) {
    if (e.target && e.target.closest && e.target.closest('#toolbox-logout')) clear();
  }, true);
})();
