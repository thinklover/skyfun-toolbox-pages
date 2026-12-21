/* 2026-12-21 補齊合約明細防禦：殘缺合約編號／姓名不符 → mismatch；mismatch 時不殘留別份合約的管理費與入公司應收
 * node --test test/fin-enrich-detail-guard.test.mjs   （FIN_WT 可指定工作目錄；不需要 jsdom） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FIN_WT || path.join(here, '..');
const FIN_JS = fs.readFileSync(path.join(WT, 'js/fin-report.js'), 'utf8');

/** 從原始碼抽出 function name(){...}（以大括號配對；async function 也適用） */
function extractFunction(src, name) {
  let start = src.indexOf('async function ' + name + '(');
  if (start < 0) start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, '找不到 ' + name);
  const open = src.indexOf('{', src.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('大括號不成對：' + name);
}

const PURE = ['normMatchNo', 'sameMatchNo', 'isTruncatedMatchNo', 'enrichNameConflict', 'enrichDetailCheck'];
// T-194 起 enrichLeaseFromCompany 會讀取代管人員，沙盒需一併載入相關輔助函式與常數
const EXTRA = ['clipEscrowStaff', 'pickEscrowStaffFromLookup'];

/** 建立沙盒：純函式來自原始碼，其餘相依以 stub 取代 */
function loadSandbox(record) {
  const ctx = {
    RPA_BASE: 'https://rpa.example',
    ISSUE_PKG: '__pkg__',
    state: { companySnapshot: null },
    val: () => '臺中市某路1號',
    checked: () => '',
    rpaHeaders: () => ({}),
    isStopHttp: () => false,
    rowAddressKnown: () => false,
    finSameAddress: () => true,
    isPkgFlowDepositFromBao: () => false,
    baoDepositFromRecord: () => ({ ok: false, reason: '' }),
    mapCompanyCaseType: () => '',
    caseTypeFromCodes: () => '',
    attachEnrichmentToSnap: () => {},
    URLSearchParams,
    fetch: async () => ({ status: 200, ok: true, json: async () => ({ ok: true, record }) })
  };
  const src = (FIN_JS.match(/const ESCROW_STAFF_MAX\s*=[^;]+;/) || [''])[0] + '\n' + PURE.concat(EXTRA, ['enrichLeaseFromCompany']).map((n) => extractFunction(FIN_JS, n)).join('\n');
  vm.runInNewContext(src + '\nthis.__api = { ' + PURE.join(', ') + ', enrichLeaseFromCompany };', ctx);
  return ctx.__api;
}

const api = loadSandbox(null);
const LOOKUP = '/termination/lookup';
const BAO = '/termination/bao-lookup';

test('isTruncatedMatchNo：殘缺前綴判定與 Worker 一致', () => {
  assert.equal(api.isTruncatedMatchNo('星鴻臺中D2M305'), true);
  assert.equal(api.isTruncatedMatchNo('星鴻新北B2M305'), true);
  assert.equal(api.isTruncatedMatchNo('星鴻臺中D2M305-1'), true);
  assert.equal(api.isTruncatedMatchNo('星華臺中'), true);
  assert.equal(api.isTruncatedMatchNo('星鴻臺中D2M305123456'), false);
  assert.equal(api.isTruncatedMatchNo('星鴻臺中D2M305123456-2'), false);
  assert.equal(api.isTruncatedMatchNo(''), false);
});

test('enrichDetailCheck：sysMatchNo 殘缺 → mismatch（即使所選編號空白）', () => {
  const rec = { sysMatchNo: '星鴻臺中D2M305', rentSystem: 14000 };
  const r1 = api.enrichDetailCheck(rec, { matchNo: '', rent: 14000, name: '王小明' }, LOOKUP);
  assert.equal(r1.mismatch, true);
  assert.match(r1.reason, /殘缺/);
  const r2 = api.enrichDetailCheck(rec, { matchNo: '星鴻臺中D2M305', rent: 14000 }, LOOKUP);
  assert.equal(r2.mismatch, true);
});

test('enrichDetailCheck：bao-lookup 的 rec.matchNo 殘缺 → mismatch', () => {
  const r = api.enrichDetailCheck({ matchNo: '星鴻新北B2M305' }, { matchNo: '' }, BAO);
  assert.equal(r.mismatch, true);
  assert.match(r.reason, /殘缺/);
});

test('enrichDetailCheck：完整編號＋月租相符＋姓名相符 → 不 mismatch', () => {
  const no = '星鴻臺中D2M305123456';
  const r = api.enrichDetailCheck(
    { sysMatchNo: no, rentSystem: 14000, tenantName: '王 小明' },
    { matchNo: no, rent: 14000, name: '王小明' }, LOOKUP);
  assert.equal(r.mismatch, false);
  assert.equal(r.reason, '');
  // 姓名互含（例如列表多了稱謂）也不算不符
  const r2 = api.enrichDetailCheck({ tenantName: '王小明' }, { name: '王小明先生', rent: 0 }, LOOKUP);
  assert.equal(r2.mismatch, false);
});

test('enrichDetailCheck：姓名明確不符 → mismatch；只比對對應路徑的姓名欄位', () => {
  assert.equal(api.enrichDetailCheck({ tenantName: '李大華' }, { name: '王小明' }, LOOKUP).mismatch, true);
  assert.equal(api.enrichDetailCheck({ landlordName: '李大華' }, { name: '王小明' }, BAO).mismatch, true);
  // lookup 不看 landlordName、bao-lookup 不看 tenantName（避免誤殺）
  assert.equal(api.enrichDetailCheck({ landlordName: '李大華' }, { name: '王小明' }, LOOKUP).mismatch, false);
  assert.equal(api.enrichDetailCheck({ tenantName: '李大華' }, { name: '王小明' }, BAO).mismatch, false);
  // 全形／空白差異不算不符
  assert.equal(api.enrichDetailCheck({ tenantName: 'ＡＢＣ 公司' }, { name: 'ABC公司' }, LOOKUP).mismatch, false);
});

test('enrichLeaseFromCompany：mismatch 時不帶入別份合約的管理費 1545 與入公司應收 true', async () => {
  const no = '星鴻臺中D2M305123456';
  const wrongRecord = {
    sysMatchNo: no,
    rentSystem: 15000,
    depositAmountSystem: 30000,
    mgmtFeeAmount: 1545,
    mgmtInCompanyRaw: true
  };
  const sb = loadSandbox(wrongRecord);
  const opt = { tenant: { name: '王小明', matchNo: no, rent: 14000, managementFee: '' } };
  await sb.enrichLeaseFromCompany(opt);
  const e = opt.enrichment;
  assert.ok(e, '應產生 enrichment');
  assert.equal(e.detailMismatch, true);
  assert.equal(e.rent, 14000);
  assert.equal(e.deposit, '');
  assert.notEqual(e.managementFee, 1545);
  assert.equal(e.managementFee, 0);
  assert.equal(e.mgmtFeeDefaultedZero, true);
  assert.equal(e.mgmtInCompany, null);
  assert.ok(opt.enrichWarn);
});

test('enrichLeaseFromCompany：殘缺 sysMatchNo 時同樣不採用明細的押金／管理費／入公司應收', async () => {
  const sb = loadSandbox({
    sysMatchNo: '星鴻臺中D2M305', rentSystem: 15000, depositAmountSystem: 30000, mgmtFeeAmount: 1545, mgmtInCompanyRaw: true
  });
  const opt = { tenant: { name: '王小明', matchNo: '', rent: 14000, managementFee: 0 } };
  await sb.enrichLeaseFromCompany(opt);
  const e = opt.enrichment;
  assert.equal(e.detailMismatch, true);
  assert.equal(e.rent, 14000);
  assert.equal(e.deposit, '');
  assert.equal(e.managementFee, 0);
  assert.equal(e.mgmtInCompany, null);
});

test('enrichLeaseFromCompany：明細相符時照常帶入', async () => {
  const no = '星鴻臺中D2M305123456';
  const sb = loadSandbox({
    sysMatchNo: no, tenantName: '王小明', rentSystem: 14000, depositAmountSystem: 28000, mgmtFeeAmount: null, mgmtInCompanyRaw: false
  });
  const opt = { tenant: { name: '王小明', matchNo: no, rent: 14000 } };
  await sb.enrichLeaseFromCompany(opt);
  const e = opt.enrichment;
  assert.equal(e.detailMismatch, false);
  assert.equal(e.rent, 14000);
  assert.equal(e.deposit, 28000);
  assert.equal(e.managementFee, 0);
  assert.equal(e.mgmtInCompany, false);
  assert.equal(opt.enrichWarn, undefined);
});
