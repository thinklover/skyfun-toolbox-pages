/* 全站登入牆：functions/_middleware.js、輕量登入頁、js/docs-session.js 登出清 cookie
 * node --test test/auth-wall.test.mjs
 * （登入頁前端流程測試需要 jsdom；缺少時設 NODE_PATH=/workspace/fin-exact-address-20261214-test/jsd/node_modules，否則該組測試略過） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { registerHooks, createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');

/* functions/_config.js 是本機金鑰檔（不進 git）：測試時一律換成假設定，不讀真實檔案 */
const TEST_SECRET = 'test-only-cookie-secret-not-real';
const FAKE_CONFIG = `export const SUPABASE_URL='https://example.supabase.co';export const SUPABASE_ANON_KEY='anon-test';export const EMBEDDED_COOKIE_SECRET='embedded-fallback-not-used';`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/(^|\/)_config\.js$/.test(specifier) && context.parentURL && context.parentURL.includes('/functions/')) {
      return { url: 'data:text/javascript,' + encodeURIComponent(FAKE_CONFIG), shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
});

const mw = await import(pathToFileURL(path.join(WT, 'functions/_middleware.js')).href);
const lib = await import(pathToFileURL(path.join(WT, 'functions/_lib.js')).href);
const { LOGIN_PAGE_HTML } = await import(pathToFileURL(path.join(WT, 'functions/_login-page.js')).href);

const ENV = { DOCS_COOKIE_SECRET: TEST_SECRET };
const ORIGIN = 'https://toolbox.example.com';
const NEXT_BODY = 'FROM-NEXT';

async function validCookie(env = ENV) {
  const { value } = await lib.signCookie(env, await lib.sha16('user-1'));
  return value;
}

async function run(pathname, { cookie, method = 'GET', headers = {}, env = ENV } = {}) {
  const h = new Headers(headers);
  if (cookie) h.set('Cookie', `other=1; ${lib.COOKIE_NAME}=${cookie}; tbx_docs_hint=1`);
  const request = new Request(ORIGIN + pathname, { method, headers: h });
  let nextCalled = 0;
  const next = async () => {
    nextCalled++;
    return new Response(NEXT_BODY, { status: 200, headers: { 'Content-Type': mw.isHtmlPage(pathname.split('?')[0]) ? 'text/html; charset=utf-8' : 'application/octet-stream', 'Cache-Control': 'public, max-age=604800' } });
  };
  const res = await mw.onRequest({ request, env, next });
  const body = method === 'HEAD' ? '' : await res.text();
  return { res, body, nextCalled };
}

function assertLoginPage(r, status = 200) {
  assert.equal(r.nextCalled, 0, 'next() 不應被呼叫');
  assert.equal(r.res.status, status);
  assert.match(r.res.headers.get('Content-Type'), /text\/html/);
  assert.equal(r.res.headers.get('Cache-Control'), 'no-store');
  assert.equal(r.res.headers.get('X-Robots-Tag'), 'noindex');
  assert.match(r.res.headers.get('Vary'), /Cookie/);
  assert.equal(r.body, LOGIN_PAGE_HTML);
}

function assert401(r) {
  assert.equal(r.nextCalled, 0, 'next() 不應被呼叫');
  assert.equal(r.res.status, 401);
  assert.match(r.res.headers.get('Content-Type'), /text\/plain/);
  assert.equal(r.res.headers.get('Cache-Control'), 'no-store');
  assert.equal(r.res.headers.get('X-Robots-Tag'), 'noindex');
  assert.match(r.res.headers.get('Vary'), /Cookie/);
  assert.ok(!r.body.includes(NEXT_BODY));
}

/* ---------- 輕量登入頁內容 ---------- */

test('輕量登入頁：小、獨立、不引用業務 JS／SDK CDN', () => {
  const size = Buffer.byteLength(LOGIN_PAGE_HTML, 'utf8');
  assert.ok(size < 20 * 1024, `登入頁 ${size} bytes 應遠小於 100KB`);
  assert.ok(!/fin-report|admin-points|toolbox-auth\.js|index\.html|cdn\.jsdelivr|supabase-js|tailwind/i.test(LOGIN_PAGE_HTML));
  const srcs = [...LOGIN_PAGE_HTML.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs.sort(), ['/assets/skyfun-logo.png', '/js/skyfun-departments.js', '/js/supabase-config.js']);
  for (const s of srcs) assert.ok(mw.isPublic(s), `${s} 必須在白名單`);
  for (const rpc of ['toolbox_enter', 'toolbox_register', 'toolbox_reset_password']) assert.ok(LOGIN_PAGE_HTML.includes(`'${rpc}'`));
  assert.ok(LOGIN_PAGE_HTML.includes('/rest/v1/rpc/'));
  assert.ok(LOGIN_PAGE_HTML.includes('/api/docs-session'));
  assert.ok(LOGIN_PAGE_HTML.includes('skyfun-toolbox-auth-supabase-v1'));
});

/* ---------- 內部 HTML 頁 ---------- */

test('未登入 /：回輕量登入頁（200、不含 fin-report.js、遠小於 100KB、標頭正確）', async () => {
  const r = await run('/', { headers: { Accept: 'text/html' } });
  assertLoginPage(r, 200);
  assert.ok(!r.body.includes('fin-report.js'));
  assert.ok(Buffer.byteLength(r.body) < 100 * 1024 / 5);
});

test('未登入 /index.html、?page= 深連結也回輕量登入頁', async () => {
  assertLoginPage(await run('/index.html'));
  assertLoginPage(await run('/?page=fin-report'));
  assertLoginPage(await run('/index.html?page=admin-points'));
});

test('未登入內部 HTML 頁回輕量登入頁', async () => {
  for (const p of [
    '/admin.html', '/admin', '/admin/hr-report-dashboard.html', '/admin/hr-report-dashboard', '/admin/supabase-accounts.html',
    '/growth-compass.html', '/growth-compass', '/mgr-report/', '/mgr-report/index.html', '/mgr-report', '/docs/', '/docs/guide/x.html', '/admin/templates/'
  ]) {
    assertLoginPage(await run(p), 200);
  }
});

test('未登入 HEAD 內部頁：登入頁標頭、無內容', async () => {
  const r = await run('/', { method: 'HEAD' });
  assert.equal(r.res.status, 200);
  assert.equal(r.nextCalled, 0);
  assert.equal(r.res.headers.get('Cache-Control'), 'no-store');
  assert.equal(r.res.body, null);
});

test('未登入非 GET/HEAD 內部頁：401，不會送進 next()', async () => {
  assert401(await run('/admin.html', { method: 'POST' }));
});

test('已登入 /、內部頁走 next()，加上 private 快取與 Vary: Cookie', async () => {
  const cookie = await validCookie();
  for (const p of ['/', '/index.html', '/admin/hr-report-dashboard.html', '/growth-compass.html', '/mgr-report/']) {
    const r = await run(p, { cookie });
    assert.equal(r.nextCalled, 1, p);
    assert.equal(r.body, NEXT_BODY);
    assert.equal(r.res.headers.get('Cache-Control'), 'private, no-cache');
    assert.match(r.res.headers.get('Vary'), /Cookie/);
  }
});

/* ---------- JS／圖檔／資料 ---------- */

const PROTECTED_RESOURCES = [
  '/js/fin-report.js', '/js/admin-points.js', '/js/admin-meeting.js', '/js/hr-report.js', '/js/toolbox-auth.js', '/js/docs-session.js',
  '/js/fin-report.js?v=20261201',
  '/assets/meetings/1151214/01.jpg',
  '/assets/biz-system-change/review-reward-policy.jpg',
  '/assets/boss-report/a.png',
  '/assets/training/a.jpg',
  '/assets/collection-case/a.jpg',
  '/assets/rentmgr-report/a.png',
  '/assets/mediation-flow/a.png',
  '/assets/lal/a.png',
  '/assets/photo-guides/a.jpg',
  '/assets/rentmanager-page-avatar.png',
  '/data/mgr-kpi-snapshot.json', '/data/spot-audit-log-demo.json',
  '/docs/forms/a.pdf', '/docs/%E5%85%AC%E5%91%8A/x.pdf',
  '/%E5%8C%85%E7%A7%9F%E8%A7%A3%E7%B4%84%E5%96%AE.pdf', '/a.docx', '/b.xlsx',
  '/css/fin-report.css', '/css/tailwind-built.css',
  '/files/exam/a-deed.jpg', '/extensions/sf591-fill.zip',
  '/mgr-report/app.js', '/mgr-report/lookup-data.json', '/mgr-report/styles.css',
  '/admin/office-register-xlsx.js', '/api-base.json', '/README.md'
];

test('未登入：內部 JS、9 個圖檔目錄、/data、/docs、PDF/Office 等一律 401', async () => {
  for (const p of PROTECTED_RESOURCES) {
    const r = await run(p);
    try { assert401(r); } catch (e) { e.message = `${p}: ${e.message}`; throw e; }
  }
});

test('未登入：大小寫、編碼、.. 變形不能繞過', async () => {
  for (const p of ['/JS/fin-report.js', '/js/%66in-report.js', '/api/..%2Fjs%2Ffin-report.js', '/fonts/..%2Fjs%2Ffin-report.js', '/js/quiz.js%2F..%2Ffin-report.js', '/%E0%A4%A.js', '/assets/illus-..%2Fmeetings%2Fx.svg']) {
    const r = await run(p);
    assert.equal(r.nextCalled, 0, p);
    assert.equal(r.res.status, 401, p);
  }
});

test('未登入直接在分頁開 PDF：401 + 登入頁（登入後自動重新載入原檔）', async () => {
  const r = await run('/docs/forms/a.pdf', { headers: { Accept: 'text/html,application/xhtml+xml,*/*', 'Sec-Fetch-Dest': 'document' } });
  assertLoginPage(r, 401);
  const img = await run('/assets/meetings/1151214/01.jpg', { headers: { Accept: 'image/avif,image/webp,*/*', 'Sec-Fetch-Dest': 'image' } });
  assert401(img);
});

test('已登入：受保護資源走 next()，private 快取與 Vary: Cookie', async () => {
  const cookie = await validCookie();
  for (const p of ['/js/fin-report.js', '/assets/meetings/1151214/01.jpg', '/data/mgr-kpi-snapshot.json', '/docs/forms/a.pdf']) {
    const r = await run(p, { cookie });
    assert.equal(r.nextCalled, 1, p);
    assert.equal(r.body, NEXT_BODY);
    assert.equal(r.res.headers.get('Cache-Control'), 'private, max-age=3600');
    assert.match(r.res.headers.get('Vary'), /Cookie/);
  }
});

/* ---------- 白名單 ---------- */

test('白名單未登入也放行（不改標頭）', async () => {
  for (const p of [
    '/assets/skyfun-logo.png', '/quiz.html', '/quiz', '/quiz.html?t=abc', '/js/quiz.js', '/js/quiz.js?v=20261210-max100', '/css/quiz.css',
    '/js/supabase-config.js', '/js/skyfun-departments.js', '/assets/illus-q-tenant.svg', '/assets/illus-hero.svg',
    '/api/docs-session', '/api/crm-complaints', '/404.html', '/fonts/NotoSansCJKtc-Regular.otf', '/favicon.ico', '/robots.txt'
  ]) {
    const r = await run(p);
    assert.equal(r.nextCalled, 1, p);
    assert.equal(r.res.status, 200, p);
    assert.equal(r.res.headers.get('Cache-Control'), 'public, max-age=604800', p);
  }
  const post = await run('/api/docs-session', { method: 'POST' });
  assert.equal(post.nextCalled, 1);
});

test('quiz.html 實際引用的檔案都在白名單', () => {
  const html = fs.readFileSync(path.join(WT, 'quiz.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="\.?(\/[^"?#]+)/g)].map((m) => m[1]);
  assert.ok(refs.length >= 3);
  for (const r of refs) assert.ok(mw.isPublic(r), `${r} 應公開`);
  const js = fs.readFileSync(path.join(WT, 'js/quiz.js'), 'utf8') + fs.readFileSync(path.join(WT, 'css/quiz.css'), 'utf8');
  for (const m of js.matchAll(/assets\/(illus-[A-Za-z0-9_-]+\.svg)/g)) assert.ok(mw.isPublic('/assets/' + m[1]), m[1]);
});

/* ---------- 既有行為 ---------- */

test('隱藏前綴仍 404（登入與否）', async () => {
  const cookie = await validCookie();
  for (const p of ['/functions/_lib.js', '/functions/_config.js', '/scripts/x.sh', '/workers/a/src/index.js', '/services/x', '/.github/workflows/a.yml', '/supabase/a.sql', '/archive/x', '/FUNCTIONS/_lib.js', '/functions']) {
    for (const c of [undefined, cookie]) {
      const r = await run(p, { cookie: c });
      assert.equal(r.res.status, 404, p);
      assert.equal(r.nextCalled, 0);
    }
  }
});

test('舊版領款收據仍 302 到套印頁（不需登入）', async () => {
  for (const p of ['/%E9%A0%98%E6%AC%BE%E6%94%B6%E6%93%9A.pdf', '/docs/forms/%E9%A0%98%E6%AC%BE%E6%94%B6%E6%93%9A.pdf']) {
    const r = await run(p);
    assert.equal(r.res.status, 302);
    assert.equal(r.res.headers.get('Location'), ORIGIN + '/?page=business-receipt-print');
  }
});

/* ---------- cookie 驗證 ---------- */

test('偽造、竄改、過期、別的密鑰簽的 cookie 都視為未登入', async () => {
  const good = await validCookie();
  const [v, exp, uid, sig] = good.split('.');
  const otherKey = await validCookie({ DOCS_COOKIE_SECRET: 'another-secret' });
  const past = Math.floor(Date.now() / 1000) - 10 - lib.COOKIE_TTL_SEC;
  const { value: expired } = await lib.signCookie(ENV, uid, past);
  const forged = [
    'v1.9999999999.abcdefghij.fakesig',
    `${v}.${Number(exp) + 1000}.${uid}.${sig}`,
    `${v}.${exp}.${uid}x.${sig}`,
    `${v}.${exp}.${uid}.${sig.slice(0, -2)}AA`,
    otherKey,
    expired,
    'garbage',
    good + '.extra'
  ];
  for (const c of forged) {
    assertLoginPage(await run('/', { cookie: c }));
    assert401(await run('/js/fin-report.js', { cookie: c }));
  }
  /* 同名 cookie 但名稱不同（tbx_docs_hint）不算 */
  const hintOnly = await run('/js/fin-report.js', { headers: { Cookie: 'tbx_docs_hint=1' } });
  assert401(hintOnly);
});

/* ---------- js/docs-session.js 登出 ---------- */

function makeBrowser({ authStored = true, logoutDelayMs = 30 } = {}) {
  const ls = new Map();
  const ss = new Map([['tbx-login-auto', '1']]);
  if (authStored) ls.set('skyfun-toolbox-auth-supabase-v1', '{"supabaseToken":"t"}');
  ls.set('skyfun-docs-cookie-exp', '123');
  const storage = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) });
  const listeners = {};
  const calls = [];
  let reloads = 0;
  let reloadResolve;
  const reloaded = new Promise((r) => { reloadResolve = r; });
  const ctx = {
    localStorage: storage(ls),
    sessionStorage: storage(ss),
    document: {
      cookie: 'tbx_docs_hint=1',
      addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
      querySelectorAll: () => []
    },
    location: { reload: () => { reloads++; calls.push(['reload', ls.has('skyfun-toolbox-auth-supabase-v1')]); reloadResolve(); } },
    fetch: (url, opts) => { calls.push([opts && opts.method, url]); return Promise.resolve({ json: async () => ({ ok: true }) }); },
    setTimeout, clearTimeout,
    setInterval: () => 0,
    Promise, Date, Math, Number, String, JSON
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(WT, 'js/docs-session.js'), 'utf8'), ctx);
  /* 模擬 toolbox-auth logout()：伺服器登出完才清 localStorage */
  const simulateAuthLogout = () => setTimeout(() => ls.delete('skyfun-toolbox-auth-supabase-v1'), logoutDelayMs);
  const click = (id) => {
    const target = { closest: (sel) => (sel.split(',').map((s) => s.trim()).includes('#' + id) ? {} : null) };
    (listeners.click || []).forEach((fn) => fn({ target }));
  };
  return { ctx, ls, ss, calls, click, simulateAuthLogout, reloaded, reloads: () => reloads };
}

for (const id of ['toolbox-logout', 'toolbox-identity-logout']) {
  test(`docs-session.js：點 #${id} → 等登入資料清掉 → DELETE cookie → reload`, async () => {
    const b = makeBrowser();
    b.click(id);
    b.simulateAuthLogout();
    await b.reloaded;
    const del = b.calls.findIndex((c) => c[0] === 'DELETE' && c[1] === '/api/docs-session');
    const rel = b.calls.findIndex((c) => c[0] === 'reload');
    assert.ok(del >= 0, '應 DELETE /api/docs-session');
    assert.ok(rel > del, 'DELETE 之後才 reload');
    assert.equal(b.calls[rel][1], false, 'reload 時 localStorage 登入資料已清除（登入頁不會自動登回）');
    assert.equal(b.ls.has('skyfun-docs-cookie-exp'), false);
    assert.equal(b.ss.has('tbx-login-auto'), false);
    assert.equal(b.reloads(), 1);
  });
}

test('docs-session.js：重複點登出只處理一次；其他按鈕不觸發', async () => {
  const b = makeBrowser();
  b.click('something-else');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(b.calls.length, 0);
  b.click('toolbox-logout');
  b.click('toolbox-identity-logout');
  b.simulateAuthLogout();
  await b.reloaded;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(b.calls.filter((c) => c[0] === 'DELETE').length, 1);
  assert.equal(b.reloads(), 1);
});

test('docs-session.js：已登出狀態（無 localStorage）立即清 cookie 並 reload', async () => {
  const b = makeBrowser({ authStored: false });
  assert.equal(typeof b.ctx.skyfunDocsSession.logoutAndReload, 'function');
  b.click('toolbox-logout');
  await b.reloaded;
  assert.ok(b.calls.some((c) => c[0] === 'DELETE'));
});

test('index.html 載入新版 docs-session.js（版本參數已更新），原登入遮罩保留', () => {
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /js\/docs-session\.js\?v=20261219-authwall/);
  assert.ok(html.includes('id="toolbox-auth-gate"'));
});

/* ---------- 登入頁前端流程（jsdom） ---------- */

let JSDOM = null;
try { ({ JSDOM } = createRequire(import.meta.url)('jsdom')); } catch { JSDOM = null; }

function loginDom({ stored, rpcReply, docsOk = true, autoFlag } = {}) {
  const fetchCalls = [];
  let reloads = 0;
  const dom = new JSDOM(LOGIN_PAGE_HTML.replace(/<script src="[^"]+"><\/script>/g, ''), {
    url: ORIGIN + '/?page=fin-report#sec-2',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const w = dom.window;
  w.SKYFUN_SUPABASE = { url: 'https://example.supabase.co/', anonKey: 'anon-test' };
  w.SKYFUN_DEPARTMENTS = ['北一處', '財務部'];
  if (stored) w.localStorage.setItem('skyfun-toolbox-auth-supabase-v1', JSON.stringify(stored));
  if (autoFlag) w.sessionStorage.setItem('tbx-login-auto', String(Date.now()));
  w.fetch = async (url, opts) => {
    fetchCalls.push({ url, opts, body: opts && opts.body ? JSON.parse(opts.body) : null });
    if (url === '/api/docs-session') return { ok: docsOk, json: async () => (docsOk ? { ok: true, exp: 999 } : { ok: false }) };
    const name = url.split('/').pop();
    return { ok: true, status: 200, json: async () => rpcReply(name) };
  };
  /* jsdom 的 location.reload 不可覆寫：攔截導覽改記錄次數 */
  const script = LOGIN_PAGE_HTML.match(/<script>([\s\S]*?)<\/script>/)[1].replace('location.reload()', 'window.__reload()');
  w.__reload = () => { reloads++; };
  w.eval(script);
  const tick = () => new Promise((r) => setTimeout(r, 20));
  return { w, d: w.document, fetchCalls, reloads: () => reloads, tick };
}

test('登入頁：localStorage 有 token → 自動換 cookie 後重新載入（保留網址）', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = loginDom({ stored: { supabaseToken: 'tok-1', user: {} } });
  await t.tick();
  assert.deepEqual(t.fetchCalls.map((c) => c.url), ['/api/docs-session']);
  assert.deepEqual(t.fetchCalls[0].body, { token: 'tok-1' });
  assert.equal(t.reloads(), 1);
  assert.equal(t.w.location.href, ORIGIN + '/?page=fin-report#sec-2');
});

test('登入頁：自動換 cookie 失敗 → 顯示表單，不迴圈', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = loginDom({ stored: { supabaseToken: 'bad' }, docsOk: false });
  await t.tick();
  assert.equal(t.reloads(), 0);
  assert.ok(!t.d.getElementById('f').classList.contains('hidden'));
  assert.match(t.d.getElementById('msg').textContent, /失效/);
  /* 剛 reload 過（旗標還在）：不再自動嘗試 */
  const t2 = loginDom({ stored: { supabaseToken: 'tok' }, autoFlag: true });
  await t2.tick();
  assert.equal(t2.fetchCalls.length, 0);
  assert.equal(t2.reloads(), 0);
  assert.ok(!t2.d.getElementById('f').classList.contains('hidden'));
});

test('登入頁：帳密登入 → toolbox_enter → 存 localStorage（同 persistSession 格式）→ 換 cookie → reload', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const user = { id: 7, username: 'A123456789', name: '王小明', role: 'admin', status: 'active', team: '北一處', job_title: '經理' };
  const t = loginDom({ rpcReply: () => ({ ok: true, token: 'new-tok', user }) });
  await t.tick();
  assert.equal(t.fetchCalls.length, 0);
  t.d.getElementById('u').value = 'A123456789';
  t.d.getElementById('p').value = 'secret';
  t.d.getElementById('f').dispatchEvent(new t.w.Event('submit', { cancelable: true }));
  await t.tick();
  const [rpcCall, docsCall] = t.fetchCalls;
  assert.equal(rpcCall.url, 'https://example.supabase.co/rest/v1/rpc/toolbox_enter');
  assert.deepEqual(rpcCall.body, { p_username: 'A123456789', p_password: 'secret' });
  assert.equal(rpcCall.opts.headers.apikey, 'anon-test');
  assert.equal(rpcCall.opts.headers.Authorization, 'Bearer anon-test');
  assert.equal(docsCall.url, '/api/docs-session');
  assert.deepEqual(docsCall.body, { token: 'new-tok' });
  assert.deepEqual(JSON.parse(t.w.localStorage.getItem('skyfun-toolbox-auth-supabase-v1')), {
    supabaseToken: 'new-tok',
    user: { id: 7, username: 'A123456789', name: '王小明', role: 'admin', status: 'active', team: '北一處', jobTitle: '經理' },
    supabaseUser: user
  });
  assert.equal(t.reloads(), 1);
});

test('登入頁：登入失敗顯示錯誤；註冊成功提示核准並回登入模式；忘記密碼直接登入', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const replies = {
    toolbox_enter: { ok: false, error: '帳號或密碼錯誤' },
    toolbox_register: { ok: true, message: '註冊成功，請等待核准' },
    toolbox_reset_password: { ok: true, token: 'rt', user: { id: 1, username: 'A123456789' }, message: '密碼已重設，已直接登入' }
  };
  const t = loginDom({ rpcReply: (n) => replies[n] });
  await t.tick();
  const $ = (id) => t.d.getElementById(id);
  const submit = async () => { $('f').dispatchEvent(new t.w.Event('submit', { cancelable: true })); await t.tick(); };
  $('u').value = 'A123456789'; $('p').value = 'x';
  await submit();
  assert.equal($('msg').textContent, '帳號或密碼錯誤');
  assert.equal($('msg').className, 'err');

  $('to-reg').click();
  assert.ok(!$('reg').classList.contains('hidden'));
  assert.equal($('team').options.length, 3, '處別清單來自 skyfun-departments.js');
  $('p').value = 'A123456789'; $('p2').value = 'A123456789'; $('dn').value = '王小明';
  await submit();
  assert.match($('msg').textContent, /請選擇處別/);
  $('team').value = '北一處';
  await submit();
  const reg = t.fetchCalls.find((c) => c.url.endsWith('/toolbox_register'));
  assert.deepEqual(reg.body, { p_username: 'A123456789', p_password: 'A123456789', p_name: '王小明', p_team: '北一處' });
  assert.equal($('msg').textContent, '註冊成功，請等待核准');
  assert.ok($('reg').classList.contains('hidden'), '回登入模式');
  assert.equal(t.reloads(), 0);

  $('to-fgt').click();
  $('rn').value = '王小明';
  await submit();
  const fg = t.fetchCalls.find((c) => c.url.endsWith('/toolbox_reset_password'));
  assert.deepEqual(fg.body, { p_username: 'A123456789', p_name: '王小明' });
  assert.equal(JSON.parse(t.w.localStorage.getItem('skyfun-toolbox-auth-supabase-v1')).supabaseToken, 'rt');
  assert.equal(t.reloads(), 1);
});
