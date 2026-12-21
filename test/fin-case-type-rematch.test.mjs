/* 2026-12-21 財會專區「案件類型」新增「解約再媒合」「到期再媒合」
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

test('index.html #fin-cmp-case-type 含解約再媒合、到期再媒合（代管之後）', () => {
  const m = HTML.match(/<select id="fin-cmp-case-type"[\s\S]*?<\/select>/);
  assert.ok(m, '找不到 #fin-cmp-case-type');
  const values = Array.from(m[0].matchAll(/<option value="([^"]*)"/g)).map((x) => x[1]);
  assert.deepEqual(values, ['', '新媒合', '續約', '轉包', '轉租', '包租', '代管', '解約再媒合', '到期再媒合']);
});

test('mapCompanyCaseType：新類型對照正確', () => {
  assert.equal(mapCompanyCaseType('解約再媒合'), '解約再媒合');
  assert.equal(mapCompanyCaseType('到期再媒合'), '到期再媒合');
  assert.equal(mapCompanyCaseType('解約再媒合-客服-間'), '解約再媒合');
  assert.equal(mapCompanyCaseType('代管到期再媒合'), '到期再媒合');
  assert.equal(mapCompanyCaseType(' 解約再媒合 '), '解約再媒合');
  assert.notEqual(mapCompanyCaseType('解約再媒合'), '新媒合');
});

test('mapCompanyCaseType：既有六種結果不變', () => {
  assert.equal(mapCompanyCaseType('新媒合'), '新媒合');
  assert.equal(mapCompanyCaseType('新件'), '新媒合');
  assert.equal(mapCompanyCaseType('新媒合-客服-間'), '新媒合');
  assert.equal(mapCompanyCaseType('續約'), '續約');
  assert.equal(mapCompanyCaseType('代管轉包租'), '轉包');
  assert.equal(mapCompanyCaseType('轉包'), '轉包');
  assert.equal(mapCompanyCaseType('轉租'), '轉租');
  assert.equal(mapCompanyCaseType('包租'), '包租');
  assert.equal(mapCompanyCaseType('代管'), '代管');
  assert.equal(mapCompanyCaseType(''), '');
  assert.equal(mapCompanyCaseType(null, undefined, ''), '');
  // 多個參數時仍以第一個有命中的為準
  assert.equal(mapCompanyCaseType('', '代管', '解約再媒合'), '代管');
  assert.equal(mapCompanyCaseType('解約再媒合', '代管'), '解約再媒合');
});

test('後台 CASE_KIND_ORDER 含解約再媒合、到期再媒合', () => {
  const m = DASH.match(/const CASE_KIND_ORDER = (\[[^\]]*\]);/);
  assert.ok(m, '找不到 CASE_KIND_ORDER');
  // vm 產生的陣列 prototype 屬於另一個 realm，轉回本 realm 再 deepEqual
  const order = Array.from(vm.runInNewContext(m[1]));
  assert.deepEqual(order, ['新媒合', '續約', '轉包', '轉租', '包租', '代管', '解約再媒合', '到期再媒合']);
});

test('公司比對：使用者與公司都是新類型時相符', () => {
  const cmp = loadCompare();
  const run = (userCase, row, opts) => cmp.compareFields(
    { tenant: '王小明', landlord: '李大華', caseType: userCase },
    { tenants: [Object.assign({ name: '王小明' }, row)], landlords: [{ name: '李大華' }] },
    ['caseType'],
    opts
  ).fields.caseType;

  assert.equal(run('解約再媒合', { caseType: '解約再媒合' }).ok, true);
  assert.equal(run('到期再媒合', { caseType: '到期再媒合' }).ok, true);
  // 寫法不同但帶有該詞 → 相符
  assert.equal(run('解約再媒合', { contratTypeName: '解約再媒合-客服-間' }).ok, true);
  assert.equal(run('到期再媒合', { contratFromType: ' 代管到期再媒合 ' }).ok, true);
  // 兩種再媒合不可互通，也不可與新媒合互通
  assert.equal(run('解約再媒合', { caseType: '到期再媒合' }).ok, false);
  assert.equal(run('新媒合', { caseType: '解約再媒合' }).ok, false);
  assert.equal(run('解約再媒合', { caseType: '新媒合' }).ok, false);
  // 既有類型維持原本完全相同比對
  assert.equal(run('代管', { caseType: '代管' }).ok, true);
  assert.equal(run('代管', { caseType: '包租' }).ok, false);
});

test('公司比對：preferBao 仍強制包租（既有規則不變）', () => {
  const cmp = loadCompare();
  const res = cmp.compareFields(
    { tenant: '王小明', landlord: '李大華', caseType: '解約再媒合' },
    { tenants: [{ name: '王小明', caseType: '解約再媒合' }], landlords: [{ name: '李大華', caseType: '解約再媒合' }] },
    ['caseType'],
    { prefer: 'bao' }
  );
  assert.equal(res.companyMap.caseType, '包租');
  assert.equal(res.fields.caseType.ok, false);
});
