/* skyfun-toolbox-api Worker：CORS、/health、/api/crm-complaints、/api/subsidy-notices
 * node --test test/skyfun-toolbox-api.test.mjs （TNC_WT 可指定工作目錄） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.TNC_WT || path.join(here, '..');
const W = path.join(WT, 'workers/skyfun-toolbox-api');
const api = await import(pathToFileURL(path.join(W, 'src/index.js')).href);
const worker = api.default;

const PROD = 'https://toolbox.skyfunsystem.com';
const PREVIEW = 'https://skyfun-toolbox-preview.pages.dev';
const EVIL = 'https://evil.example.com';
const BASE = 'https://skyfun-toolbox-api.dahwork123.workers.dev';
/* 假設定（非真實金鑰） */
const ENV = {
  ALLOWED_ORIGINS: PROD + ',' + PREVIEW,
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-test'
};

function req(pathname, opts) {
  const o = opts || {};
  const headers = {};
  if (o.origin) headers.Origin = o.origin;
  if (o.auth) headers.Authorization = o.auth;
  if (o.method === 'OPTIONS') {
    headers['Access-Control-Request-Method'] = 'GET';
    headers['Access-Control-Request-Headers'] = 'authorization';
  }
  return new Request(BASE + pathname, { method: o.method || 'GET', headers });
}
function assertCors(res, origin) {
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), origin);
  assert.match(res.headers.get('Vary') || '', /Origin/);
}

/* ---- 顧關表假資料 ---- */
const HDR = '"結案\n(完成請打勾)","日期","客服專員","房東姓名","房客姓名","案件地址","反映事項類別","反映事項內容","案件級別","營業處","處長姓名","處理負責人"';
const row = (closed, date, addr) => [closed, date, '客服甲', '房東乙', '房客丙', addr, '修繕問題', '內容', 'B級', '桃一處', '處長丁', '負責戊']
  .map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',');
const TAB_A = [HDR, row('TRUE', '1/2', '臺北市信義區松仁路1號')].join('\n');
const TAB_C = [HDR,
  row('FALSE', '2/1', '桃園市桃園區大興西路二段55號4樓之3'),
  row('', '3/1', '桃園市中壢區中正路100號'),
  row('✓', '3/2', '桃園市中壢區中正路200號')
].join('\n');
function sheetFetch(override, seen) {
  return async (url, opts) => {
    if (seen) seen.push([url, opts]);
    const tab = decodeURIComponent(url.split('sheet=')[1].replace(/&_=\d+$/, ''));
    const map = Object.assign({ 'A台北': TAB_A, 'C桃園': TAB_C }, override || {});
    return new Response(map[tab] != null ? map[tab] : TAB_A, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8' } });
  };
}
const rpcReply = (obj) => async () => new Response(JSON.stringify(obj), { status: 200 });

/* ---------------- CORS ---------------- */
test('OPTIONS preflight：兩個允許 Origin 回 204＋ACAO＋Vary；未允許 Origin 不帶 ACAO', async () => {
  for (const origin of [PROD, PREVIEW]) {
    for (const p of ['/api/crm-complaints', '/api/subsidy-notices']) {
      const res = await worker.fetch(req(p, { method: 'OPTIONS', origin }), ENV);
      assert.equal(res.status, 204);
      assertCors(res, origin);
      assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'GET, OPTIONS');
      assert.equal(res.headers.get('Access-Control-Allow-Headers'), 'Authorization, Content-Type');
      assert.equal(res.headers.get('Access-Control-Max-Age'), '86400');
    }
  }
  const bad = await worker.fetch(req('/api/crm-complaints', { method: 'OPTIONS', origin: EVIL }), ENV);
  assert.equal(bad.status, 204);
  assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(bad.headers.get('Access-Control-Allow-Methods'), null);
  /* 沒設定 ALLOWED_ORIGINS 時用預設白名單 */
  const def = await worker.fetch(req('/api/crm-complaints', { method: 'OPTIONS', origin: PREVIEW }), {});
  assertCors(def, PREVIEW);
});

test('未登入：兩支 API 都 401，允許 Origin 帶 ACAO；未允許 Origin 不帶', async () => {
  for (const p of ['/api/crm-complaints', '/api/subsidy-notices']) {
    for (const origin of [PROD, PREVIEW]) {
      const res = await worker.fetch(req(p, { origin }), ENV);
      assert.equal(res.status, 401, p);
      assertCors(res, origin);
      assert.equal((await res.json()).ok, false);
    }
    const res = await worker.fetch(req(p, { origin: EVIL }), ENV);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  }
});

test('/health 200、未知路徑 404、POST 405，皆帶 CORS', async () => {
  const h = await worker.fetch(req('/health', { origin: PROD }), ENV);
  assert.equal(h.status, 200);
  assertCors(h, PROD);
  assert.deepEqual(await h.json(), { ok: true, service: 'skyfun-toolbox-api' });
  const nf = await worker.fetch(req('/api/nope', { origin: PREVIEW }), ENV);
  assert.equal(nf.status, 404);
  assertCors(nf, PREVIEW);
  for (const p of ['/api/crm-complaints', '/api/subsidy-notices', '/health']) {
    const r = await worker.fetch(req(p, { method: 'POST', origin: PROD, auth: 'Bearer abcdefghij' }), ENV);
    assert.equal(r.status, 405, p);
    assertCors(r, PROD);
  }
});

test('未設定 SUPABASE_URL／SUPABASE_ANON_KEY：已帶 token 時回 500 明確錯誤，不洩漏設定', async () => {
  for (const p of ['/api/crm-complaints', '/api/subsidy-notices']) {
    const res = await api.handle(req(p, { origin: PROD, auth: 'Bearer abcdefghij' }), { ALLOWED_ORIGINS: PROD }, {
      authFetch: async () => { throw new Error('不應呼叫'); }, sheetFetch: sheetFetch()
    });
    assert.equal(res.status, 500);
    assertCors(res, PROD);
    assert.match((await res.json()).error, /SUPABASE_URL/);
  }
});

test('wrangler.toml：名稱、入口、白名單，且不含任何密鑰', () => {
  const toml = fs.readFileSync(path.join(W, 'wrangler.toml'), 'utf8');
  assert.match(toml, /^name = "skyfun-toolbox-api"$/m);
  assert.match(toml, /^main = "src\/index\.js"$/m);
  assert.match(toml, /^compatibility_date = "2026-12-16"$/m);
  assert.match(toml, /^workers_dev = true$/m);
  assert.match(toml, /^account_id = "04541942b8064eb4cf12b3434d52ae3b"$/m);
  assert.match(toml, /^ALLOWED_ORIGINS = "https:\/\/toolbox\.skyfunsystem\.com,https:\/\/skyfun-toolbox-preview\.pages\.dev"$/m);
  assert.doesNotMatch(toml, /^\s*(SUPABASE_URL|SUPABASE_ANON_KEY|SUBSIDY_MAIL_SCAN_URL|SUBSIDY_MAIL_SCAN_TOKEN)\s*=/m);
  assert.doesNotMatch(toml, /eyJ[A-Za-z0-9_-]{10,}|supabase\.co/);
  const src = fs.readdirSync(path.join(W, 'src')).map((f) => fs.readFileSync(path.join(W, 'src', f), 'utf8')).join('\n');
  assert.doesNotMatch(src, /_config\.js|eyJ[A-Za-z0-9_-]{10,}|supabase\.co/);
});

/* ---------------- /api/crm-complaints ---------------- */
test('crm-complaints：權限經 escrow_handover_list 驗證（403／200），帶 anon key 呼叫 env.SUPABASE_URL', async () => {
  api._resetMemo();
  const authCalls = [];
  const okAuth = async (url, init) => { authCalls.push([url, init]); return new Response(JSON.stringify({ ok: true, items: [] }), { status: 200 }); };
  const deny = await api.handle(req('/api/crm-complaints', { origin: PROD, auth: 'Bearer abcdefghij' }), ENV, { authFetch: rpcReply({ ok: false }), sheetFetch: sheetFetch() });
  assert.equal(deny.status, 403);
  assertCors(deny, PROD);
  const res = await api.handle(req('/api/crm-complaints', { origin: PREVIEW, auth: 'Bearer abcdefghij' }), ENV, { authFetch: okAuth, sheetFetch: sheetFetch() });
  assert.equal(res.status, 200);
  assertCors(res, PREVIEW);
  assert.equal(authCalls[0][0], 'https://example.supabase.co/rest/v1/rpc/escrow_handover_list');
  assert.equal(authCalls[0][1].headers.apikey, 'anon-test');
  assert.deepEqual(JSON.parse(authCalls[0][1].body), { p_token: 'abcdefghij' });
  const j = await res.json();
  assert.equal(j.openCount, 2, '✓ 打勾那列不列入');
  assert.deepEqual(j.items.map((i) => i.date).sort(), ['2/1', '3/1']);
  assert.ok(!JSON.stringify(j).includes('房東乙') && !JSON.stringify(j).includes('房客丙'), '欄位白名單');
  assert.equal(j.tabs.filter((t) => t.error === '找不到分頁').length, 11, 'gviz 重複分頁偵測');
});

test('crm-complaints：?refresh=1／?force=1 繞過記憶體與 edge 快取，成功後更新 memo', async () => {
  const okAuth = rpcReply({ ok: true });
  for (const q of ['?refresh=1', '?force=1', '?force=true']) {
    api._resetMemo();
    const seen0 = [];
    await api.handle(req('/api/crm-complaints', { auth: 'Bearer abcdefghij' }), ENV, { authFetch: okAuth, sheetFetch: sheetFetch(null, seen0) });
    assert.equal(seen0.length, 13);
    assert.ok(seen0.every(([u, o]) => !/&_=/.test(u) && o.cf.cacheTtl === 600 && o.cache === undefined));
    /* 一般讀取走記憶體快取 */
    const cached = await (await api.handle(req('/api/crm-complaints', { auth: 'Bearer abcdefghij' }), ENV, { authFetch: okAuth, sheetFetch: async () => { throw new Error('should cache'); } })).json();
    assert.equal(cached.cached, true);
    assert.equal(cached.openCount, 2);
    /* 強制重整：大興西路那筆改成打勾 */
    const seen = [];
    const res = await api.handle(req('/api/crm-complaints' + q, { origin: PROD, auth: 'Bearer abcdefghij' }), ENV,
      { authFetch: okAuth, sheetFetch: sheetFetch({ 'C桃園': TAB_C.replace('"FALSE","2/1"', '"TRUE","2/1"') }, seen) });
    assertCors(res, PROD);
    const j = await res.json();
    assert.equal(seen.length, 13, q);
    assert.ok(seen.every(([u, o]) => /&_=\d+$/.test(u) && o.cf.cacheTtl === 0 && o.cf.cacheEverything === false && o.cache === 'no-store'), q);
    assert.notEqual(j.cached, true);
    assert.equal(j.openCount, 1);
    const after = await (await api.handle(req('/api/crm-complaints', { auth: 'Bearer abcdefghij' }), ENV, { authFetch: okAuth, sheetFetch: async () => { throw new Error('should cache'); } })).json();
    assert.equal(after.cached, true);
    assert.equal(after.openCount, 1);
  }
  assert.equal(api.isForce(new URLSearchParams('refresh=0')), false);
});

test('crm-complaints：isClosed() 打勾判定與 openRowsOf', () => {
  for (const v of ['TRUE', 'true', ' True ', '✓', '✔', '✔️', '☑', '✅', '1', '是', 'Y', 'yes', '已結案']) assert.equal(api.isClosed(v), true, JSON.stringify(v));
  for (const v of ['FALSE', '', null, undefined, '0', '否', '☐', 'N', '處理中']) assert.equal(api.isClosed(v), false, JSON.stringify(v));
  const o = api.openRowsOf('C桃園', TAB_C);
  assert.equal(o.scanned, 3);
  assert.equal(o.open.length, 2);
});

test('crm-complaints：讀不到試算表（HTML）回 502 且帶 CORS', async () => {
  api._resetMemo();
  const res = await api.handle(req('/api/crm-complaints?refresh=1', { origin: PROD, auth: 'Bearer abcdefghij' }), ENV, {
    authFetch: rpcReply({ ok: true }),
    sheetFetch: async () => new Response('<html>Sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  });
  assert.equal(res.status, 502);
  assertCors(res, PROD);
  assert.equal((await res.json()).items.length, 0);
});

/* ---------------- /api/subsidy-notices ---------------- */
const ADMIN = { ok: true, user: { id: 'u1', name: '測試行政', team: '行政管理部', jobTitle: '行政專員' } };
const SALES = { ok: true, user: { id: 'u2', name: '測試業務', team: '桃一處', jobTitle: '業務' } };
const UPSTREAM = {
  schema_version: 1, generated_at: '2026-12-18T00:00:00.000Z',
  items: [
    { case_no: 'A1', county: '台北市', type: '補件通知', type_code: 'fix', status: '待補件', fix_failed: true, token: 'secret-should-drop' },
    { case_no: 'A2', county: '臺中市', type: '退件通知', type_code: 'rejection', status: '退件', fix_failed: true },
    { case_no: 'A3', county: '臺北市', type: '核定通知', type_code: 'approval', status: '核定' }
  ]
};

test('subsidy-notices：有權限轉發上游回 200（帶 token、本地縣市篩選）；無權限 403', async () => {
  const env = Object.assign({}, ENV, { SUBSIDY_MAIL_SCAN_URL: 'https://mail-scan.example.com/', SUBSIDY_MAIL_SCAN_TOKEN: 'scan-test' });
  const authCalls = [];
  const up = [];
  const deps = {
    authFetch: async (url, init) => { authCalls.push([url, init]); return new Response(JSON.stringify(ADMIN), { status: 200 }); },
    upstreamFetch: async (url, init) => { up.push([url, init]); return new Response(JSON.stringify(UPSTREAM), { status: 200 }); }
  };
  const res = await api.handle(req('/api/subsidy-notices?county=臺北市&type=fix', { origin: PREVIEW, auth: 'Bearer tok-abc' }), env, deps);
  assert.equal(res.status, 200);
  assertCors(res, PREVIEW);
  assert.equal(authCalls[0][0], 'https://example.supabase.co/rest/v1/rpc/toolbox_me');
  assert.equal(authCalls[0][1].headers.apikey, 'anon-test');
  assert.equal(up.length, 1);
  assert.equal(up[0][0], 'https://mail-scan.example.com/api/subsidy-notices?type=fix', '上游不帶 county、type 用代碼');
  assert.equal(up[0][1].headers.Authorization, 'Bearer scan-test');
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.mock, false);
  assert.equal(j.last_synced_at, '2026-12-18T00:00:00.000Z');
  assert.deepEqual(j.items.map((i) => i.case_no), ['A1']);
  assert.equal(j.items[0].county, '臺北市');
  assert.ok(!JSON.stringify(j).includes('secret-should-drop'));

  const deny = await api.handle(req('/api/subsidy-notices', { origin: PROD, auth: 'Bearer tok-abc' }), env, {
    authFetch: rpcReply(SALES), upstreamFetch: async () => { throw new Error('不應呼叫上游'); }
  });
  assert.equal(deny.status, 403);
  assertCors(deny, PROD);
  assert.equal((await deny.json()).error, '無權限檢視（僅行政專區人員）');

  /* token 無效 → 401；上游錯誤 → 502 */
  const bad = await api.handle(req('/api/subsidy-notices', { origin: PROD, auth: 'Bearer tok-abc' }), env, { authFetch: async () => new Response('{}', { status: 401 }) });
  assert.equal(bad.status, 401);
  const e502 = await api.handle(req('/api/subsidy-notices', { origin: PROD, auth: 'Bearer tok-abc' }), env, {
    authFetch: rpcReply(ADMIN), upstreamFetch: async () => new Response('x', { status: 500 })
  });
  assert.equal(e502.status, 502);
  assertCors(e502, PROD);
});

test('subsidy-notices：有 Service Binding（env.SUBSIDY_MAIL_SCAN）時優先用 binding.fetch，帶 Bearer token 回 200', async () => {
  const calls = [];
  const binding = { fetch: async (url, init) => { calls.push([url, init]); return new Response(JSON.stringify(UPSTREAM), { status: 200 }); } };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('有 binding 時不應呼叫全域 fetch'); };
  try {
    /* 有 URL：照常用 base + /api/subsidy-notices */
    const env = Object.assign({}, ENV, {
      SUBSIDY_MAIL_SCAN_URL: 'https://subsidy-mail-scan.dahwork123.workers.dev', SUBSIDY_MAIL_SCAN_TOKEN: 'scan-test', SUBSIDY_MAIL_SCAN: binding
    });
    const res = await api.handle(req('/api/subsidy-notices?type=rejection', { origin: PROD, auth: 'Bearer tok-abc' }), env, { authFetch: rpcReply(ADMIN) });
    assert.equal(res.status, 200);
    assertCors(res, PROD);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'https://subsidy-mail-scan.dahwork123.workers.dev/api/subsidy-notices?type=rejection');
    assert.equal(calls[0][1].headers.Authorization, 'Bearer scan-test');
    const j = await res.json();
    assert.equal(j.mock, false);
    assert.deepEqual(j.items.map((i) => i.case_no), ['A2']);

    /* 未設定 URL 但有 binding：預設內部網域 */
    const env2 = Object.assign({}, ENV, { SUBSIDY_MAIL_SCAN_TOKEN: 'scan-test', SUBSIDY_MAIL_SCAN: binding });
    const res2 = await api.handle(req('/api/subsidy-notices', { origin: PROD, auth: 'Bearer tok-abc' }), env2, { authFetch: rpcReply(ADMIN) });
    assert.equal(res2.status, 200);
    assert.equal(calls[1][0], 'https://subsidy-mail-scan.internal/api/subsidy-notices');
    assert.equal(calls[1][1].headers.Authorization, 'Bearer scan-test');
    assert.equal((await res2.json()).mock, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('subsidy-notices：?sample=1（或未設定上游）回範例資料，不呼叫上游', async () => {
  const env = Object.assign({}, ENV, { SUBSIDY_MAIL_SCAN_URL: 'https://mail-scan.example.com', SUBSIDY_MAIL_SCAN_TOKEN: 'scan-test' });
  const deps = { authFetch: rpcReply(ADMIN), upstreamFetch: async () => { throw new Error('不應呼叫上游'); } };
  const res = await api.handle(req('/api/subsidy-notices?sample=1', { origin: PROD, auth: 'Bearer tok-abc' }), env, deps);
  assert.equal(res.status, 200);
  assertCors(res, PROD);
  const j = await res.json();
  assert.equal(j.mock, true);
  assert.equal(j.sample, true);
  assert.ok(j.items.length > 0);
  assert.ok(j.items.every((i) => i.type === '退件通知' || i.type === '補件通知'));
  assert.ok(!j.items.some((i) => i.case_no === '115I000102' || i.case_no === '115I000106' || i.case_no === '115I000107'));
  assert.ok(j.items.every((i) => i.type !== '補件通知' || i.fix_failed === true || i.fix_failed === false));
  const tn = await (await api.handle(req('/api/subsidy-notices?sample=1&county=台南市', { auth: 'Bearer tok-abc' }), env, deps)).json();
  assert.deepEqual(tn.items.map((i) => i.case_no).sort(), ['115I000103', '115I000110']);
  const noUp = await (await api.handle(req('/api/subsidy-notices', { auth: 'Bearer tok-abc' }), ENV, deps)).json();
  assert.equal(noUp.mock, true);
  assert.equal(noUp.sample, false);
});

/* ---------------- 前端指向 ---------------- */
test('前端：subsidy-notices.js 指向 Worker、index.html 快取版本號', () => {
  const js = fs.readFileSync(path.join(WT, 'js/subsidy-notices.js'), 'utf8');
  assert.ok(js.includes("const API = String(window.SKYFUN_TOOLBOX_API_BASE || 'https://skyfun-toolbox-api.dahwork123.workers.dev').replace(/\\/$/, '') + '/api/subsidy-notices';"));
  const bze = fs.readFileSync(path.join(WT, 'js/biz-escrow-handover.js'), 'utf8');
  assert.ok(bze.includes("fetch(TOOLBOX_API_BASE + '/api/crm-complaints'"));
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /js\/biz-escrow-handover\.js\?v=20261218-expand4-admin1"/); /* 12/20 admin1（兩段式轉管理員→轉客服）沿用 Worker 網址，只更新快取字串 */
  assert.doesNotMatch(html, /biz-escrow-handover\.js\?v=20261218-expand3/);
  /* 轉管理員／轉客服／備註走 Supabase RPC（skyfunAuth.rpc），不經 Worker */
  assert.ok(bze.includes("rpc: 'escrow_handover_transfer_admin'"));
  assert.ok(bze.includes("rpc: 'escrow_handover_transfer_cs'"));
  assert.ok(bze.includes('auth().rpc(S.rpc, { p_token: token(), p_cases: cases, p_test: test })'));
  assert.ok(bze.includes("rpc('escrow_handover_set_note'"));
  assert.match(html, /js\/subsidy-notices\.js\?v=20261222-addr2/); /* T-206 不合格原因清理 */
  assert.match(html, /css\/subsidy-notices\.css\?v=20261222-addr1/);
});
