/* T-204（2026-12-22）財會專區「案件類型」精簡為媒合四類：新媒合、續約、轉包、再媒合
 * （拿掉包租／轉租／代管；解約再媒合、到期再媒合合併為再媒合）
 * node --test test/fin-case-type-rematch.test.mjs   （FIN_WT 可指定工作目錄；不需要 jsdom） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FIN_WT || path.join(here, '..');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const HTML = read('index.html');
const FIN_JS = read('js/fin-report.js');
const CMP_JS = read('js/fin-company-compare.js');
const DASH = read('admin/fin-report-dashboard.html');

/** 從原始碼抽出 function name(){...}（以大括號配對） */
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, '找不到 ' + name);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('大括號不成對：' + name);
}

const mapCompanyCaseType = vm.runInNewContext('(' + extractFunction(FIN_JS, 'mapCompanyCaseType') + ')');

function loadCompare() {
  const ctx = { window: {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(CMP_JS, ctx);
  const api = ctx.window.FinCompanyCompare;
  assert.ok(api && typeof api.compareFields === 'function', '找不到 FinCompanyCompare.compareFields');
  return api;
}

function loadDashboardCaseKind() {
  const other = DASH.match(/const CASE_KIND_OTHER = [^;]*;/);
  const order = DASH.match(/const CASE_KIND_ORDER = [^;]*;/);
  const legacy = DASH.match(/const CASE_KIND_LEGACY_OTHER = [^;]*;/);
  assert.ok(other && order, '找不到 CASE_KIND_OTHER／CASE_KIND_ORDER');
  const src = [other[0], order[0], legacy ? legacy[0] : '',
    extractFunction(DASH, 'caseKindOf'), extractFunction(DASH, 'caseKindKeys'),
    '({ caseKindOf, caseKindKeys, CASE_KIND_OTHER })'].join('\n');
  return vm.runInNewContext(src);
}

test('index.html #fin-cmp-case-type 只留媒合四類', () => {
  const m = HTML.match(/<select id="fin-cmp-case-type"[\s\S]*?<\/select>/);
  assert.ok(m, '找不到 #fin-cmp-case-type');
  const values = Array.from(m[0].matchAll(/<option value="([^"]*)"/g)).map((x) => x[1]);
  assert.deepEqual(values, ['', '新媒合', '續約', '轉包', '再媒合']);
  assert.match(m[0], /<option value="">按「查公司資料」後自動帶入<\/option>/);
});

test('mapCompanyCaseType：再媒合合併', () => {
  assert.equal(mapCompanyCaseType('解約再媒合'), '再媒合');
  assert.equal(mapCompanyCaseType('到期再媒合'), '再媒合');
  assert.equal(mapCompanyCaseType('解約再媒合-客服-間'), '再媒合');
  assert.equal(mapCompanyCaseType('代管到期再媒合'), '再媒合');
  assert.equal(mapCompanyCaseType(' 解約再媒合 '), '再媒合');
  assert.equal(mapCompanyCaseType('再媒合'), '再媒合');
});

test('mapCompanyCaseType：媒合四類對照、包租／轉租／代管不對應', () => {
  assert.equal(mapCompanyCaseType('新媒合'), '新媒合');
  assert.equal(mapCompanyCaseType('新件'), '新媒合');
  assert.equal(mapCompanyCaseType('新媒合-客服-間'), '新媒合');
  assert.equal(mapCompanyCaseType('續約'), '續約');
  assert.equal(mapCompanyCaseType('代管轉包租'), '轉包');
  assert.equal(mapCompanyCaseType('轉包'), '轉包');
  assert.equal(mapCompanyCaseType('轉租'), '');
  assert.equal(mapCompanyCaseType('包租'), '');
  assert.equal(mapCompanyCaseType('代管'), '');
  assert.equal(mapCompanyCaseType('0', '1', '2'), '');
  assert.equal(mapCompanyCaseType(''), '');
  assert.equal(mapCompanyCaseType(null, undefined, ''), '');
  // 多個參數：前面的「代管」不再搶先
  assert.equal(mapCompanyCaseType('', '代管', '解約再媒合'), '再媒合');
  assert.equal(mapCompanyCaseType('包租', '續約'), '續約');
  assert.equal(mapCompanyCaseType('解約再媒合', '代管'), '再媒合');
  // 回傳值只可能是四類或 ''
  const allowed = new Set(['新媒合', '續約', '轉包', '再媒合', '']);
  ['包租', '轉租', '代管', '代管轉包租', '到期再媒合', '新件', 'xx', '1'].forEach((s) => {
    assert.ok(allowed.has(mapCompanyCaseType(s)), s);
  });
});

test('fin-report.js 不再用合約型態代碼回填案件類型、選包租約不帶入「包租」', () => {
  assert.doesNotMatch(FIN_JS, /\|\|\s*caseTypeFromCodes\(/);
  assert.doesNotMatch(FIN_JS, /setCaseTypeFromCompany\('包租'\)/);
});

test('暫存還原：舊案件類型轉新四類', () => {
  const src = 'const FIN_CASE_TYPES = ' + FIN_JS.match(/const FIN_CASE_TYPES = (\[[^\]]*\]);/)[1] + ';\n'
    + extractFunction(FIN_JS, 'normalizeDraftCaseType') + '\nnormalizeDraftCaseType';
  const norm = vm.runInNewContext(src);
  assert.equal(norm('解約再媒合'), '再媒合');
  assert.equal(norm('到期再媒合'), '再媒合');
  assert.equal(norm('包租'), '');
  assert.equal(norm('轉租'), '');
  assert.equal(norm('代管'), '');
  assert.equal(norm('續約'), '續約');
  assert.equal(norm(''), '');
  assert.match(extractFunction(FIN_JS, 'applyDraftFields'), /fin-cmp-case-type[\s\S]*normalizeDraftCaseType/);
});

test('後台 CASE_KIND_ORDER 只留媒合四類', () => {
  const m = DASH.match(/const CASE_KIND_ORDER = (\[[^\]]*\]);/);
  assert.ok(m, '找不到 CASE_KIND_ORDER');
  // vm 產生的陣列 prototype 屬於另一個 realm，轉回本 realm 再 deepEqual
  const order = Array.from(vm.runInNewContext(m[1]));
  assert.deepEqual(order, ['新媒合', '續約', '轉包', '再媒合']);
});

test('後台 caseKindOf：再媒合合併、舊包租／轉租／代管歸其他、商辦 bizCase 維持', () => {
  const { caseKindOf, caseKindKeys } = loadDashboardCaseKind();
  const kind = (payload) => caseKindOf({ payload });
  assert.equal(kind({ caseType: '解約再媒合' }), '再媒合');
  assert.equal(kind({ caseType: ' 到期再媒合 ' }), '再媒合');
  assert.equal(kind({ caseType: '再媒合' }), '再媒合');
  assert.equal(kind({ caseType: '包租' }), '其他');
  assert.equal(kind({ caseType: '轉租' }), '其他');
  assert.equal(kind({ caseType: '代管' }), '其他');
  assert.equal(kind({ caseType: '新媒合' }), '新媒合');
  assert.equal(kind({ bizCase: '工商登記' }), '工商登記');
  assert.equal(kind({ bizCase: '辦公室出租' }), '辦公室出租');
  assert.equal(kind({}), '其他');
  assert.equal(kind({ caseType: '未知類型' }), '未知類型');

  const counts = {};
  [{ caseType: '包租' }, { caseType: '轉租' }, { caseType: '代管' }, { caseType: '解約再媒合' },
    { caseType: '續約' }, { bizCase: '工商登記' }, { caseType: '未知類型' }].forEach((p) => {
    const k = kind(p); counts[k] = (counts[k] || 0) + 1;
  });
  const keys = Array.from(caseKindKeys(counts));
  assert.deepEqual(keys, ['續約', '再媒合', '工商登記', '未知類型', '其他']);
  ['包租', '轉租', '代管'].forEach((k) => assert.ok(!keys.includes(k), k));
});

test('公司比對：再媒合對解約／到期再媒合相符', () => {
  const cmp = loadCompare();
  const run = (userCase, row, opts) => cmp.compareFields(
    { tenant: '王小明', landlord: '李大華', caseType: userCase },
    { tenants: [Object.assign({ name: '王小明' }, row)], landlords: [{ name: '李大華' }] },
    ['caseType'],
    opts
  ).fields.caseType;

  assert.equal(run('再媒合', { caseType: '解約再媒合' }).ok, true);
  assert.equal(run('再媒合', { caseType: '到期再媒合' }).ok, true);
  assert.equal(run('再媒合', { contratTypeName: '解約再媒合-客服-間' }).ok, true);
  assert.equal(run('再媒合', { contratFromType: ' 代管到期再媒合 ' }).ok, true);
  assert.equal(run('新媒合', { caseType: '解約再媒合' }).ok, false);
  assert.equal(run('再媒合', { caseType: '新媒合' }).ok, false);
  // 其他類型維持原本完全相同比對
  assert.equal(run('續約', { caseType: '續約' }).ok, true);
  assert.equal(run('續約', { caseType: '新媒合' }).ok, false);
});

test('公司比對：preferBao 不再強制包租，案件類型依媒合類型比對', () => {
  const cmp = loadCompare();
  const res = cmp.compareFields(
    { tenant: '王小明', landlord: '李大華', caseType: '再媒合' },
    { tenants: [{ name: '王小明' }], landlords: [{ name: '李大華', caseType: '解約再媒合', rent: 20000 }] },
    ['caseType', 'rent'],
    { prefer: 'bao' }
  );
  assert.notEqual(res.companyMap.caseType, '包租');
  assert.equal(res.companyMap.caseType, '解約再媒合');
  assert.equal(res.fields.caseType.ok, true);
  // 租金仍以包租約（房東）為準
  assert.equal(res.companyMap.rent, 20000);

  const res2 = cmp.compareFields(
    { tenant: '王小明', landlord: '李大華', caseType: '新媒合' },
    { tenants: [{ name: '王小明' }], landlords: [{ name: '李大華', caseType: '續約' }] },
    ['caseType'],
    { prefer: 'bao' }
  );
  assert.equal(res2.companyMap.caseType, '續約');
  assert.equal(res2.fields.caseType.ok, false);
});
