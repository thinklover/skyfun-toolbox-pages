// T-263 管報「單位續約率比較表」補漏算並對齊公司系統續約明細
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { slimRenewal } from '../workers/skyfun-mgr-report/src/renew-fetch.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const APP = read('mgr-report/app.js');
const ENGINE = read('workers/skyfun-mgr-report/src/kpi-engine.generated.js');
const LOADER = read('mgr-report/loader.js');
const WORKER = read('workers/skyfun-mgr-report/src/worker.js');
const HTML = read('mgr-report/index.html');

/** 從原始碼抽出 "  function 名稱(" 起、可單獨編譯的最短片段。 */
function extractFn(src, name, indent = '  ') {
  const head = `\n${indent}function ${name}(`;
  let start = src.indexOf(head);
  let isAsync = false;
  const asyncHead = `\n${indent}async function ${name}(`;
  if (start < 0) { start = src.indexOf(asyncHead); isAsync = true; }
  assert.ok(start >= 0, `找不到 function ${name}`);
  start += 1;
  const close = `\n${indent}}`;
  let at = start;
  for (;;) {
    const end = src.indexOf(close, at);
    assert.ok(end >= 0, `抽不出 function ${name}`);
    const piece = src.slice(start, end + close.length);
    try { new vm.Script(piece); return piece; } catch { at = end + close.length; }
  }
}
function extractLine(src, prefix) {
  const i = src.indexOf(prefix);
  assert.ok(i >= 0, `找不到 ${prefix}`);
  return src.slice(i, src.indexOf('\n', i));
}

const CONSTS = [
  '  const CITIES =',
  '  const SUPPORT_CITY_PFX =',
  '  const isSupportCityId =',
  '  const supportCityName =',
  '  const RN_UNKNOWN_CITY =',
  '  const SUPPORT_UNKNOWN_CITY_ID =',
  '  const normCity ='
];

function appContext({ contracts = {}, extras = {} } = {}) {
  const fns = ['cityOfLease', 'rowLeaseCity', 'officeSetHasRow', 'crabNormSo', 'rnHasSysOffice', 'rnSysCity',
    'rnRenewalCity', 'rnScopeTag', 'rnMgmtOffice', 'aliasUnitId', 'findUnitNode', 'rnCmpAddUnknownCity'];
  const code = [
    ...CONSTS.map(p => extractLine(APP, p)),
    ...fns.map(n => extractFn(APP, n)),
    `globalThis.api = { ${[...fns, 'CITIES', 'RN_UNKNOWN_CITY', 'SUPPORT_UNKNOWN_CITY_ID'].join(', ')} };`
  ].join('\n');
  const ctx = {
    rnContract: r => contracts[r.cid] || null,
    matchExtraOf: r => (r && extras[r.id]) || null
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx.api;
}
const supportSet = city => { const s = new Set(['業務支援管理部']); if (city) s.supportCity = city; return s; };

test('slimRenewal 保存公司系統代管營業處／租賃縣市／租賃地址', () => {
  const row = slimRenewal({ id: 7, contractId: 9, renewalStatus: '已續約', escrowOffice: '業務支援管理部', objectCity: '新北市', rentAddress: '新北市板橋區文化路1號', salesOffice: '北二處' });
  assert.equal(row.eo, '業務支援管理部');
  assert.equal(row.oc, '新北市');
  assert.equal(row.ra, '新北市板橋區文化路1號');
  assert.equal(row.of, '北二處');
  const empty = slimRenewal({ id: 8 });
  assert.equal(empty.eo, '');
  assert.equal(empty.oc, '');
  assert.equal(empty.ra, '');
});

test('legacy 全量抓法與減量抓法共用 slimRenewal', () => {
  assert.match(WORKER, /import \{[^}]*slimRenewal[^}]*\} from '\.\/renew-fetch\.js'/);
  assert.match(WORKER, /state\.rows\.push\(slimRenewal\(raw\)\)/);
  assert.doesNotMatch(WORKER, /of: raw\.salesOffice \|\| raw\.branchOfficeName/);
  assert.match(read('workers/skyfun-mgr-report/src/kpi-job.js'), /erows\.push\(slimRenewal\(/);
});

test('前端 rnMgmtOffice：有 eo 用 eo，不用業績歸屬處；沒有 eo 維持舊算法', () => {
  const api = appContext({
    contracts: { 1: { id: 1, eo: '北三處', of: '北三處' } },
    extras: { 1: { eo: '北二處' } }
  });
  assert.equal(api.rnMgmtOffice({ id: 'a', cid: 1, of: '北二處', eo: '業務支援管理部', oc: '新北市', ra: '' }), '業務支援管理部');
  assert.equal(api.rnMgmtOffice({ id: 'b', cid: 1, of: '北二處', eo: '電銷部', oc: '', ra: '' }), '電服部');
  // 舊快取（沒有 eo/oc 欄位）→ 舊算法 r.of 優先
  assert.equal(api.rnMgmtOffice({ id: 'c', cid: 1, of: '北二處' }), '北二處');
  // 舊算法：沒有 r.of → 補充資料業績歸屬處
  assert.equal(api.rnMgmtOffice({ id: 'd', cid: 1 }), '北二處');
  // eo 空白 → 舊算法
  assert.equal(api.rnMgmtOffice({ id: 'e', cid: 1, of: '北二處', eo: '  ', oc: '新北市', ra: '' }), '北二處');
  // 合約的 eo（業績歸屬處）經展開後不可被當成公司系統欄位（沒有 oc）
  assert.equal(api.rnMgmtOffice({ id: 'f', cid: 1, of: '北一處', eo: '北三處' }), '北一處');
});

test('續約縣市：oc 優先，其次 ra 地址，其次合約；舊快取與原算法一致', () => {
  const api = appContext({ contracts: { 1: { id: 1, city: '臺北市' }, 2: { id: 2, city: '台中市' } } });
  assert.equal(api.rnRenewalCity({ id: 1, cid: 1, oc: '新北市', ra: '桃園市中壢區' }), '新北市');
  assert.equal(api.rnRenewalCity({ id: 2, cid: 1, oc: '台南市', ra: '' }), '臺南市');
  assert.equal(api.rnRenewalCity({ id: 3, cid: 1, oc: '火星', ra: '台中市西屯區市政路1號' }), '臺中市');
  assert.equal(api.rnRenewalCity({ id: 4, cid: 1, oc: '', ra: '' }), '臺北市');
  assert.equal(api.rnRenewalCity({ id: 5, cid: 2 }), '臺中市');
  assert.equal(api.rnRenewalCity({ id: 6, cid: 999 }), '');
  assert.equal(api.rnRenewalCity({ id: 7, cid: 999, oc: '', ra: '' }), '');
  const tag = api.rnScopeTag({ id: 8, cid: 1, oc: '新北市', ra: '', addr: '臺北市大安區' });
  assert.equal(tag.city, '新北市');
  assert.equal(tag.addr, '');
  assert.equal(tag.a, '');
});

test('業務支援管理部＋縣市：舊合約（合約快取沒有）但 oc=新北市 → 算進新北市', () => {
  const api = appContext({ contracts: {} });
  const r = { id: 11, cid: 'old-112', of: '北二處', eo: '業務支援管理部', oc: '新北市', ra: '' };
  const so = api.rnMgmtOffice(r);
  assert.equal(so, '業務支援管理部');
  assert.equal(api.officeSetHasRow(supportSet('新北市'), api.rnScopeTag(r), so), true);
  assert.equal(api.officeSetHasRow(supportSet('臺北市'), api.rnScopeTag(r), so), false);
  assert.equal(api.officeSetHasRow(supportSet(api.RN_UNKNOWN_CITY), api.rnScopeTag(r), so), false);
  assert.equal(api.officeSetHasRow(new Set(['北二處']), api.rnScopeTag(r), so), false);
});

test('未判定縣市：只挑業務支援管理部且續約縣市無法判定的列', () => {
  const api = appContext({ contracts: { 1: { id: 1, city: '臺北市' } } });
  const unk = supportSet(api.RN_UNKNOWN_CITY);
  const noCity = { id: 21, cid: 'x', eo: '業務支援管理部', oc: '', ra: '' };
  const hasCity = { id: 22, cid: 1, eo: '業務支援管理部', oc: '', ra: '' };
  const otherOffice = { id: 23, cid: 'x', eo: '北一處', oc: '', ra: '' };
  assert.equal(api.officeSetHasRow(unk, api.rnScopeTag(noCity), api.rnMgmtOffice(noCity)), true);
  assert.equal(api.officeSetHasRow(unk, api.rnScopeTag(hasCity), api.rnMgmtOffice(hasCity)), false);
  assert.equal(api.officeSetHasRow(unk, api.rnScopeTag(otherOffice), api.rnMgmtOffice(otherOffice)), false);
  // 一般縣市列不受影響
  assert.equal(api.officeSetHasRow(supportSet('臺北市'), api.rnScopeTag(hasCity), '業務支援管理部'), true);
  assert.equal(api.officeSetHasRow(supportSet('臺北市'), api.rnScopeTag(noCity), '業務支援管理部'), false);
  // 每一列只落在一個縣市列或未判定縣市列 → 總計＝各縣市＋未判定
  const rows = [noCity, hasCity, { id: 24, cid: 'x', eo: '業務支援管理部', oc: '新北市', ra: '' }, { id: 25, cid: 'x', eo: '業務支援管理部', oc: '', ra: '花蓮縣花蓮市' }];
  const ids = [...api.CITIES, api.RN_UNKNOWN_CITY];
  rows.forEach(r => {
    const hits = ids.filter(c => api.officeSetHasRow(supportSet(c), api.rnScopeTag(r), api.rnMgmtOffice(r)));
    assert.equal(hits.length, 1, `row ${r.id} hits ${hits}`);
  });
});

test('renderRnCmp：有資料才在業務支援管理部最後加「未判定縣市」列', () => {
  const api = appContext();
  const mk = () => ({ id: '全公司', name: '全公司', kids: [{ id: '業務支援管理部', name: '業務支援管理部', kids: [{ id: '支援:新北市', name: '新北市', kids: [] }] }] });
  const seen = [];
  const root1 = mk();
  assert.equal(api.rnCmpAddUnknownCity(root1, id => { seen.push(id); return { due: 0, keep: 0 }; }), null);
  assert.equal(root1.kids[0].kids.length, 1);
  assert.deepEqual(seen, [api.SUPPORT_UNKNOWN_CITY_ID]);
  const root2 = mk();
  const kid = api.rnCmpAddUnknownCity(root2, () => ({ due: 0, keep: 2 }));
  assert.equal(kid.name, '未判定縣市');
  assert.equal(root2.kids[0].kids.at(-1).id, api.SUPPORT_UNKNOWN_CITY_ID);
  // 沒有業務支援管理部節點（例如只選某營業處）→ 不加
  assert.equal(api.rnCmpAddUnknownCity({ id: '北一處', name: '北一處', kids: [] }, () => ({ due: 5 })), null);
  assert.match(extractFn(APP, 'renderRnCmp'), /rnCmpAddUnknownCity\(root, metrics\)/);
});

test('續約路徑都改用續約專用縣市', () => {
  for (const [label, src] of [['app', APP], ['engine', ENGINE]]) {
    assert.doesNotMatch(src, /officeSetHasRow\(set, r\.city \? r : Object\.assign/, label);
    assert.doesNotMatch(src, /officeSetHasRow\(offices, r, rnMgmtOffice\(r\)\)/, label);
    assert.doesNotMatch(src, /officeSetHasRow\(set, r, rnMgmtOffice\(r\) \|\| r\.of/, label);
    assert.match(extractFn(src, 'rnPackFromMap'), /officeSetHasRow\(set, rnScopeTag\(r\), so\)/, label);
  }
  assert.match(extractFn(APP, 'rnRowScope'), /const tagged = rnScopeTag\(r\)/);
  assert.match(extractFn(ENGINE, 'rnRowScopeBase'), /const tagged = rnScopeTag\(r\)/);
  assert.match(extractFn(APP, 'rnCityPeriodOk'), /rnSysCity\(r\) \|\|/);
  assert.match(extractFn(ENGINE, 'rnRowCity'), /rnSysCity\(r\) \|\|/);
  // 全域 rowLeaseCity 不變
  assert.match(extractFn(APP, 'rowLeaseCity'), /return cityOfLease\(r\) \|\| normCity\(r && r\.city\) \|\| '';/);
});

test('KPI 引擎 rnMgmtOffice 與前端同規則', () => {
  for (const n of ['rnHasSysOffice', 'rnSysCity', 'rnRenewalCity', 'rnScopeTag']) {
    assert.equal(extractFn(ENGINE, n), extractFn(APP, n), `${n} 前端與引擎不同`);
  }
  const code = [
    ...['  const CITIES =', '  const normCity ='].map(p => extractLine(ENGINE, p)),
    ...['crabNormSo', 'cityOfLease', 'rowLeaseCity', 'rnHasSysOffice', 'rnMgmtOffice'].map(n => extractFn(ENGINE, n)),
    'globalThis.api = { rnMgmtOffice };'
  ].join('\n');
  const ctx = {
    rnContract: () => ({ so: '北三處' }),
    matchExtraOf: () => null,
    isCompanyEu: () => true
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  // 有 eo：不套 isCompanyEu、不改回業務營業處
  assert.equal(ctx.api.rnMgmtOffice({ id: 1, of: '北二處', eo: '業務支援管理部', oc: '', ra: '' }), '業務支援管理部');
  assert.equal(ctx.api.rnMgmtOffice({ id: 2, of: '北二處', eo: '北五處', oc: '', ra: '' }), '北五處');
  assert.equal(ctx.api.rnMgmtOffice({ id: 3, eo: '電銷部', oc: '', ra: '' }), '電服部');
  // 沒有 eo：舊算法（isCompanyEu → 業務支援管理部）
  assert.equal(ctx.api.rnMgmtOffice({ id: 4, of: '北二處' }), '業務支援管理部');
  ctx.isCompanyEu = () => false;
  assert.equal(ctx.api.rnMgmtOffice({ id: 5, of: '業務支援管理部' }), '北三處');
});

test('loader：只在測試版讀補充檔，讀不到安靜略過', async () => {
  const fns = ['isTestSite', 'loadRenewalAttr', 'applyRenewalAttr'].map(n => extractFn(LOADER, n, '  '));
  const calls = [];
  let reply = { ok: true, json: async () => ({ v: 1, rows: { 101: ['業務支援管理部', '新北市', ''], 102: ['北二處', '台北市', '台北市中山區'] } }) };
  const ctx = { fetch: async url => { calls.push(url); if (reply instanceof Error) throw reply; return reply; } };
  vm.createContext(ctx);
  vm.runInContext(`var RENEWAL_ATTR_URL = './renewal-attr-t263.json';\n${fns.join('\n')}\nglobalThis.api = { isTestSite, loadRenewalAttr, applyRenewalAttr };`, ctx);
  const { isTestSite, loadRenewalAttr, applyRenewalAttr } = ctx.api;
  assert.equal(isTestSite({ hostname: 'toolbox.skyfunsystem.com' }), false);
  assert.equal(isTestSite({ hostname: 'abc.skyfun-toolbox.pages.dev' }), true);
  assert.equal(isTestSite({ hostname: 'localhost' }), true);
  assert.equal(isTestSite({ hostname: '127.0.0.1' }), true);
  assert.equal(isTestSite({ hostname: 'evilpages.dev.example.com' }), false);

  assert.equal(await loadRenewalAttr({ hostname: 'toolbox.skyfunsystem.com' }), null);
  assert.equal(calls.length, 0, '正式站不可讀補充檔');

  const attr = await loadRenewalAttr({ hostname: 'x.pages.dev' });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /renewal-attr-t263\.json/);
  const rows = [{ id: 101, of: '北二處' }, { id: 102 }, { id: 103, of: '北一處' }];
  assert.equal(applyRenewalAttr(rows, attr), 2);
  assert.deepEqual([rows[0].eo, rows[0].oc, rows[0].ra], ['業務支援管理部', '新北市', '']);
  assert.equal(rows[1].oc, '台北市');
  assert.equal('eo' in rows[2], false, '補充檔沒有的 id 不補');

  reply = { ok: false, status: 404, json: async () => { throw new Error('no'); } };
  assert.equal(await loadRenewalAttr({ hostname: 'localhost' }), null);
  reply = new Error('network');
  assert.equal(await loadRenewalAttr({ hostname: 'localhost' }), null);
  assert.equal(applyRenewalAttr(rows, null), 0);

  // main：補充檔在 applyData（設定 window.RENEWALS）之前套用
  const main = extractFn(LOADER, 'main');
  const iApply = main.indexOf('applyRenewalAttr(');
  assert.ok(iApply > 0 && iApply < main.indexOf('applyData(pack'), '需在 applyData 前套用');
});

test('表頭說明與版本號', () => {
  assert.match(HTML, /id="rnCmpNote">[^<]*營業處依公司系統續約明細/);
  assert.match(HTML, /loader\.js\?v=[^"]*t263/);
  assert.match(LOADER, /app\.js\?v=[^']*t263/);
});
