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
  /*
   * 登出（右上角 #toolbox-logout、身分確認頁 #toolbox-identity-logout）：
   * 等 toolbox-auth 的 logout() 清掉 localStorage 登入資料後，清除 cookie 並重新整理，
   * 讓伺服器改回輕量登入頁（否則輕量登入頁會用殘留 token 自動登回來）。
   */
  const AUTH_KEY = 'skyfun-toolbox-auth-supabase-v1';
  const LOGOUT_WAIT_MS = 15000;
  let loggingOut = false;

  function hasAuth() {
    try { return !!localStorage.getItem(AUTH_KEY); } catch (e) { return false; }
  }

  function logoutAndReload() {
    if (loggingOut) return Promise.resolve();
    loggingOut = true;
    const start = Date.now();
    return new Promise(function (resolve) {
      (function wait() {
        if (hasAuth() && Date.now() - start < LOGOUT_WAIT_MS) { setTimeout(wait, 100); return; }
        /* 逾時仍未清掉（例如伺服器登出卡住）：本機直接清，避免登入頁自動登回 */
        try { localStorage.removeItem(AUTH_KEY); } catch (e) { /* ignore */ }
        resolve();
      })();
    })
      .then(clear)
      .then(function () {
        try { sessionStorage.removeItem('tbx-login-auto'); } catch (e) { /* ignore */ }
        location.reload();
      });
  }

  window.skyfunDocsSession.logoutAndReload = logoutAndReload;

  document.addEventListener('click', function (e) {
    if (e.target && e.target.closest && e.target.closest('#toolbox-logout, #toolbox-identity-logout')) logoutAndReload();
  }, true);
})();
