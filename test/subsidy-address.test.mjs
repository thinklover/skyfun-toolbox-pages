/* T-203 skyfun-toolbox-api：/api/subsidy-notices 從 D1（SUBSIDY_DB）只讀補 rent_address
 * node --test test/subsidy-address.test.mjs （TNC_WT 可指定工作目錄） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.TNC_WT || path.join(here, '..');
const W = path.join(WT, 'workers/skyfun-toolbox-api');
const api = await import(pathToFileURL(path.join(W, 'src/index.js')).href);
const addr = await import(pathToFileURL(path.join(W, 'src/subsidy-address.js')).href);

const PROD = 'https://toolbox.skyfunsystem.com';
const BASE = 'https://skyfun-toolbox-api.dahwork123.workers.dev';
/* 假設定（非真實金鑰） */
const ENV = {
  ALLOWED_ORIGINS: PROD + ',https://skyfun-toolbox-preview.pages.dev',
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-test',
  SUBSIDY_MAIL_SCAN_URL: 'https://mail-scan.example.com',
  SUBSIDY_MAIL_SCAN_TOKEN: 'scan-test'
};
const ADMIN = { ok: true, user: { id: 'u1', name: '測試行政', team: '行政管理部', jobTitle: '行政專員' } };
const rpcReply = (obj) => async () => new Response(JSON.stringify(obj), { status: 200 });

function req(pathname, opts) {
  const o = opts || {};
  const headers = {};
  if (o.origin) headers.Origin = o.origin;
  if (o.auth) headers.Authorization = o.auth;
  return new Request(BASE + pathname, { method: o.method || 'GET', headers });
}

const it = (case_no, applicant_name, county, extra) => Object.assign({
  case_no, applicant_name, county, type: '退件通知', type_code: 'rejection', status: '退件', fix_failed: true
}, extra || {});

function upstream(items) {
  return async () => new Response(JSON.stringify({ schema_version: 1, generated_at: '2026-12-22T00:00:00.000Z', items }), { status: 200 });
}

/** 假 D1：記錄 SQL 與參數；依表名回 rows */
function fakeDb(tables, opt) {
  const o = opt || {};
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async all() {
              calls.push({ sql, params });
              if (o.fail) throw new Error('D1 down');
              const isCase = /FROM subsidy_reject_cases\b/.test(sql);
              const rows = isCase ? (tables.cases || []) : (tables.cache || []);
              const col = isCase ? 'case_no' : 'cache_key';
              return { results: rows.filter((r) => params.indexOf(r[col]) >= 0) };
            }
          };
        }
      };
    }
  };
}

async function call(items, db, extraDeps, pathname) {
  const deps = Object.assign({ authFetch: rpcReply(ADMIN), upstreamFetch: upstream(items), subsidyDb: db }, extraDeps || {});
  const res = await api.handle(req(pathname || '/api/subsidy-notices', { origin: PROD, auth: 'Bearer tok-abc' }), ENV, deps);
  return res;
}

function assertSqlReadOnly(calls) {
  for (const c of calls) {
    assert.match(c.sql, /^SELECT /);
    assert.doesNotMatch(c.sql, /\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|REPLACE|PRAGMA)\b/i);
    assert.ok(c.params.length <= 90, '每批 ≤ 90');
  }
}

test('case_no 命中：subsidy_reject_cases found 帶出地址，address_source d1，標頭不變', async () => {
  const db = fakeDb({ cases: [{ case_no: 'C1', address_status: 'found', addresses_json: JSON.stringify(['  桃園市桃園區甲路1號 ']) }] });
  const res = await call([it('C1', '王大明', '桃園市')], db);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), PROD);
  assert.match(res.headers.get('Vary') || '', /Origin/);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.mock, false);
  assert.equal(j.address_source, 'd1');
  assert.equal(j.warning, undefined);
  assert.equal(j.items[0].rent_address, '桃園市桃園區甲路1號');
  assert.equal(j.items[0].rent_address_status, 'found');
  assert.equal(db.calls.length, 1, '全部命中就不查快取');
  assertSqlReadOnly(db.calls);
});

test('case 無地址改用快取：姓名空白、臺／台、市尾正規化', async () => {
  const db = fakeDb({
    cases: [
      { case_no: 'C2', address_status: 'none', addresses_json: '[]' },
      { case_no: 'C3', address_status: 'found', addresses_json: '[]' }
    ],
    cache: [
      { cache_key: '王小明|台北', address_status: 'found', addresses_json: JSON.stringify([{ address: '臺北市大安區乙路2號' }]) },
      { cache_key: '陳美麗|台中', address_status: 'multi', addresses_json: JSON.stringify(['臺中市西區丙路3號']) }
    ]
  });
  const res = await call([it('C2', '王 小明', '臺北市'), it('C3', ' 陳美麗 ', '台中市')], db);
  const j = await res.json();
  assert.equal(j.items[0].rent_address, '臺北市大安區乙路2號');
  assert.equal(j.items[0].rent_address_status, 'found');
  assert.equal(j.items[1].rent_address, '臺中市西區丙路3號');
  assert.equal(j.items[1].rent_address_status, 'multi');
  assert.equal(db.calls.length, 2);
  assert.match(db.calls[1].sql, /FROM subsidy_reject_address_cache WHERE cache_key IN/);
  assert.deepEqual(db.calls[1].params.sort(), ['王小明|台北', '陳美麗|台中'].sort());
  assertSqlReadOnly(db.calls);
  assert.equal(addr.cacheKey(' 王 小明 ', ' 臺北市 '), '王小明|台北');
  assert.equal(addr.countyKey('臺東縣'), '台東');
});

test('都沒有 → rent_address null、status none；快取狀態非 found／multi 不採用', async () => {
  const db = fakeDb({ cases: [], cache: [{ cache_key: '李四|高雄', address_status: 'not_found', addresses_json: JSON.stringify(['不應採用']) }] });
  const j = await (await call([it('C4', '李四', '高雄市'), it('', '', '')], db)).json();
  assert.equal(j.items[0].rent_address, null);
  assert.equal(j.items[0].rent_address_status, 'none');
  assert.equal(j.items[1].rent_address, null);
  assert.equal(j.items[1].rent_address_status, 'none');
  assert.equal(j.warning, undefined);
});

test('multi：多筆地址以「／」串接、去空白、去重', async () => {
  const db = fakeDb({ cases: [{ case_no: 'C5', address_status: 'found', addresses_json: JSON.stringify([' 甲路1號 ', '乙路2號', '甲路1號', '', { address: ' 丙路3號' }]) }] });
  const j = await (await call([it('C5', '趙五', '新北市')], db)).json();
  assert.equal(j.items[0].rent_address, '甲路1號／乙路2號／丙路3號');
  assert.equal(j.items[0].rent_address_status, 'multi');
  assert.deepEqual(addr.parseAddresses('not json'), []);
  assert.equal(addr.pickAddress({ address_status: 'multi', addresses_json: '[]' }), null);
});

test('只執行 SELECT 且每批 ≤ 90（200 筆 case_no → 3 批）', async () => {
  const items = Array.from({ length: 200 }, (_, i) => it('N' + i, '人' + i, '桃園市'));
  const db = fakeDb({});
  const j = await (await call(items, db)).json();
  assert.equal(j.items.length, 200);
  assert.ok(j.items.every((x) => x.rent_address === null && x.rent_address_status === 'none'));
  const caseCalls = db.calls.filter((c) => /subsidy_reject_cases/.test(c.sql));
  const cacheCalls = db.calls.filter((c) => /subsidy_reject_address_cache/.test(c.sql));
  assert.deepEqual(caseCalls.map((c) => c.params.length), [90, 90, 20]);
  assert.deepEqual(cacheCalls.map((c) => c.params.length), [90, 90, 20]);
  assertSqlReadOnly(db.calls);
  assert.equal(addr.D1_BATCH, 90);
});

test('D1 查詢失敗：仍回 200，items 照原樣補 null／error，帶 warning', async () => {
  const db = fakeDb({}, { fail: true });
  const res = await call([it('C6', '錢六', '臺南市'), it('C7', '孫七', '臺南市')], db);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), PROD);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.warning, '租屋地址暫時無法取得');
  assert.deepEqual(j.items.map((x) => x.case_no), ['C6', 'C7']);
  assert.ok(j.items.every((x) => x.rent_address === null && x.rent_address_status === 'error'));
});

test('未綁定 D1（env 沒有 SUBSIDY_DB）：仍回 200 並帶 warning', async () => {
  const deps = { authFetch: rpcReply(ADMIN), upstreamFetch: upstream([it('C8', '周八', '臺北市')]) };
  const res = await api.handle(req('/api/subsidy-notices', { origin: PROD, auth: 'Bearer tok-abc' }), ENV, deps);
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.warning, '租屋地址暫時無法取得');
  assert.equal(j.items[0].rent_address, null);
  assert.equal(j.items[0].rent_address_status, 'error');
});

test('正式執行時用 env.SUBSIDY_DB', async () => {
  const db = fakeDb({ cases: [{ case_no: 'C9', address_status: 'found', addresses_json: '["嘉義市東區丁路9號"]' }] });
  const env = Object.assign({}, ENV, { SUBSIDY_DB: db });
  const res = await api.handle(req('/api/subsidy-notices', { auth: 'Bearer tok-abc' }), env, { authFetch: rpcReply(ADMIN), upstreamFetch: upstream([it('C9', '吳九', '嘉義市')]) });
  const j = await res.json();
  assert.equal(j.items[0].rent_address, '嘉義市東區丁路9號');
  assert.equal(db.calls.length, 1);
});

test('sample：範例地址不查 D1，address_source sample，至少一筆 null', async () => {
  const db = fakeDb({}, { fail: true });
  const res = await call([], db, { upstreamFetch: async () => { throw new Error('不應呼叫上游'); } }, '/api/subsidy-notices?sample=1');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.mock, true);
  assert.equal(j.address_source, 'sample');
  assert.equal(j.warning, undefined);
  assert.equal(db.calls.length, 0, '不查 D1');
  assert.ok(j.items.length >= 3);
  assert.ok(j.items.some((x) => x.rent_address === null && x.rent_address_status === 'none'));
  assert.ok(j.items.some((x) => typeof x.rent_address === 'string' && /範例/.test(x.rent_address)));
  assert.ok(j.items.some((x) => x.rent_address_status === 'multi' && x.rent_address.includes('／')));
  /* 上游未設定時的 mock 也走範例 */
  const noUp = await api.handle(req('/api/subsidy-notices', { auth: 'Bearer tok-abc' }), { SUPABASE_URL: ENV.SUPABASE_URL, SUPABASE_ANON_KEY: 'anon-test' }, { authFetch: rpcReply(ADMIN), subsidyDb: db });
  const nj = await noUp.json();
  assert.equal(nj.address_source, 'sample');
  assert.equal(db.calls.length, 0);
});

test('非 200（401、403、502）：狀態碼與內容不變、不加地址欄位、不查 D1', async () => {
  const db = fakeDb({});
  const r401 = await api.handle(req('/api/subsidy-notices', { origin: PROD }), ENV, { subsidyDb: db });
  assert.equal(r401.status, 401);
  assert.equal(r401.headers.get('Access-Control-Allow-Origin'), PROD);
  assert.deepEqual(await r401.json(), { ok: false, error: '請先登入工具箱' });
  const r403 = await api.handle(req('/api/subsidy-notices', { auth: 'Bearer tok-abc' }), ENV, {
    subsidyDb: db, authFetch: rpcReply({ ok: true, user: { id: 'u2', name: '測試業務', team: '桃一處', jobTitle: '業務' } })
  });
  assert.equal(r403.status, 403);
  assert.deepEqual(await r403.json(), { ok: false, error: '無權限檢視（僅行政專區人員）' });
  const r502 = await call([], db, { upstreamFetch: async () => new Response('x', { status: 500 }) });
  assert.equal(r502.status, 502);
  const j502 = await r502.json();
  assert.equal(j502.ok, false);
  assert.equal(j502.items, undefined);
  assert.equal(j502.address_source, undefined);
  const r405 = await api.handle(req('/api/subsidy-notices', { method: 'POST', auth: 'Bearer tok-abc' }), ENV, { subsidyDb: db });
  assert.equal(r405.status, 405);
  assert.equal(db.calls.length, 0);
});

test('/health、/api/crm-complaints、404、OPTIONS 不受影響，也不查 D1', async () => {
  const db = fakeDb({});
  const h = await api.handle(req('/health', { origin: PROD }), ENV, { subsidyDb: db });
  assert.deepEqual(await h.json(), { ok: true, service: 'skyfun-toolbox-api' });
  const crm = await api.handle(req('/api/crm-complaints', { origin: PROD }), ENV, { subsidyDb: db });
  assert.equal(crm.status, 401);
  const crmJ = await crm.json();
  assert.equal(crmJ.ok, false);
  assert.equal(crmJ.address_source, undefined);
  const nf = await api.handle(req('/api/nope', { origin: PROD }), ENV, { subsidyDb: db });
  assert.equal(nf.status, 404);
  const op = await api.handle(new Request(BASE + '/api/subsidy-notices', { method: 'OPTIONS', headers: { Origin: PROD } }), ENV, { subsidyDb: db });
  assert.equal(op.status, 204);
  assert.equal(op.headers.get('Access-Control-Allow-Origin'), PROD);
  assert.equal(db.calls.length, 0);
});

test('原始碼：只用 SELECT、不呼叫 skyfunsystem.com、不記錄 token；wrangler.toml 綁 SUBSIDY_DB', () => {
  const src = fs.readFileSync(path.join(W, 'src/subsidy-address.js'), 'utf8');
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE|DROP|CREATE TABLE|ALTER)\b/);
  assert.doesNotMatch(src, /skyfunsystem\.com|fetch\(|console\./);
  const toml = fs.readFileSync(path.join(W, 'wrangler.toml'), 'utf8');
  assert.match(toml, /\[\[d1_databases\]\]\nbinding = "SUBSIDY_DB"\ndatabase_name = "subsidy_mail_db"\ndatabase_id = "f6ceef7f-4a6e-469b-8b73-7d1fca1f3c27"/);
  assert.match(toml, /\[\[services\]\]\nbinding = "SUBSIDY_MAIL_SCAN"\nservice = "subsidy-mail-scan"/);
});
