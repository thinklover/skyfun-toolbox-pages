/* T-194：財會退件同時通知填寫人與案件代管人員的主管（前端與測試）
 * 執行：JSDOM_PATH=/tmp/jsdom-t194/node_modules/jsdom node --test test/fin-reject-escrow-mgr.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');

const FIN_JS = fs.readFileSync(path.join(ROOT, 'js/fin-report.js'), 'utf8');
const ADMIN_HTML = fs.readFileSync(path.join(ROOT, 'admin/fin-report-dashboard.html'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const MERGE_JS = fs.readFileSync(path.join(ROOT, 'js/fin-addr-merge.js'), 'utf8');
const CMP_JS = fs.readFileSync(path.join(ROOT, 'js/fin-company-compare.js'), 'utf8');

const HINT = '選填，查公司資料會自動帶入；退件時系統將依此同步通知所屬處長';
const REJECT_ESCROW_LABEL = '代管人員（預設帶案件代管人員，未帶入可補填以通知主管）';
const ADDR = '台北市中正區忠孝西路1號';
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 40));

function financeSection() {
  const start = INDEX_HTML.indexOf('<div id="page-finance"');
  assert.ok(start > 0, '找不到 #page-finance');
  const doc = new JSDOM(INDEX_HTML.slice(start)).window.document;
  const sec = doc.getElementById('page-finance');
  assert.ok(sec);
  return sec.outerHTML;
}

test('js/fin-report.js 含 escrowStaff 標籤、讀取查詢回傳、表單欄位與 payload.escrowStaff 寫入／回填', () => {
  assert.match(FIN_JS, /escrowStaff:\s*'案件代管人員'/);
  assert.match(FIN_JS, /\/termination\/candidates/);
  assert.match(FIN_JS, /\/termination\/lookup/);
  assert.match(FIN_JS, /\/termination\/bao-lookup/);
  assert.match(FIN_JS, /pickEscrowStaffFromLookup/);
  assert.match(FIN_JS, /state\.companySnapshot\.escrowStaff/);
  assert.match(FIN_JS, /companyValues\.escrowStaff/);
  assert.match(FIN_JS, /payload\.escrowStaff\s*=/);
  assert.match(FIN_JS, /fin-escrow-staff/);
  assert.match(FIN_JS, /案件代管人員/);
  assert.ok(FIN_JS.includes(HINT), '表單提示文字');
  assert.match(FIN_JS, /restoreEscrowStaffField/);
  assert.match(FIN_JS, /p\.escrow_staff/);
  assert.match(FIN_JS, /fin_report_finance_reject/);
  assert.doesNotMatch(FIN_JS, /fin_report_finance_reject[\s\S]{0,180}p_escrow_staff/);
});

test('index.html 表單有選填「案件代管人員」，且 fin-report.js 快取版本尾端為 -t194', () => {
  // 「案件代管人員」欄位由 js/fin-report.js 動態插入（ensureEscrowStaffField）
  assert.ok(/id="fin-escrow-staff"/.test(INDEX_HTML) || /fin-escrow-staff/.test(FIN_JS));
  assert.ok(/案件代管人員/.test(INDEX_HTML) || /案件代管人員/.test(FIN_JS));
  assert.ok(INDEX_HTML.includes(HINT) || FIN_JS.includes(HINT));
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*-t19[45]/);
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*-guar1[^"]*-t19[45][^"]*"/);
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*-gen1[^"]*-t19[45][^"]*"/);
});

test('admin/fin-report-dashboard.html 含案件明細顯示、退件框代管人員輸入欄、p_escrow_staff 與 3 參數 fallback、主管通知文案', () => {
  assert.match(ADMIN_HTML, /escrowStaff:\s*'案件代管人員'/);
  assert.match(ADMIN_HTML, /payload\.escrowStaff|escrowStaffOf|p\.escrow_staff/);
  assert.match(ADMIN_HTML, /escrow_staff/);
  assert.ok(ADMIN_HTML.includes(REJECT_ESCROW_LABEL));
  assert.match(ADMIN_HTML, /data-fin-reject-escrow/);
  assert.match(ADMIN_HTML, /p_escrow_staff/);
  assert.match(ADMIN_HTML, /boRejectWithEscrow/);
  assert.match(ADMIN_HTML, /PGRST202/);
  assert.match(ADMIN_HTML, /404/);
  assert.match(ADMIN_HTML, /managerNames/);
  assert.match(ADMIN_HTML, /managerNotified/);
  assert.match(ADMIN_HTML, /managerNote/);
  assert.match(ADMIN_HTML, /含主管：/);
  assert.match(ADMIN_HTML, /未通知主管：/);
  assert.match(ADMIN_HTML, /已 LINE 通知 /);
});

function makeFinanceDom(fetchImpl) {
  const PAGE = financeSection();
  const dom = new JSDOM('<!doctype html><html><body>' + PAGE + '</body></html>', {
    runScripts: 'outside-only',
    url: 'https://toolbox.test/',
    pretendToBeVisual: true
  });
  const w = dom.window;
  w.fetch = fetchImpl || (async () => ({ ok: false, status: 599, json: async () => ({ ok: false }) }));
  w.skyfunAuth = {
    getToken: () => 'tok-test',
    getUser: () => ({ name: '測試員', fullName: '測試員', office: '北一處' }),
    rpc: async () => ({ ok: true, rows: [] })
  };
  w.confirm = () => true;
  w.alert = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.eval(CMP_JS);
  w.eval(MERGE_JS);
  w.eval(FIN_JS);
  w.FinReport.onShow();
  return { w, d: w.document };
}

test('前台：查公司資料會把 escrowStaff 帶入表單，草稿／補件可回填', async () => {
  const fetches = [];
  const { w, d } = makeFinanceDom(async (url) => {
    const u = String(url);
    fetches.push(u);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (u.includes('/termination/address-search')) {
      return json({ ok: true, addresses: [{ address: ADDR }] });
    }
    if (u.includes('/termination/candidates')) {
      return json({
        ok: true,
        escrowStaff: '代管甲',
        landlords: [{ name: '陳房東', address: ADDR, matchNo: 'B-1', leaseStart: '115/01/01', leaseEnd: '116/01/01', rent: 10000 }],
        tenants: [{ name: '林房客', address: ADDR, matchNo: 'T-1', leaseStart: '115/01/01', leaseEnd: '116/01/01', rent: 12000 }]
      });
    }
    if (u.includes('/termination/lookup') || u.includes('/termination/bao-lookup')) {
      return json({
        ok: true,
        record: { address: ADDR, escrowStaff: '代管甲', rentSystem: 12000, mgmtFeeAmount: 0, depositAmountSystem: 24000, sysMatchNo: 'T-1' }
      });
    }
    return json({ ok: true });
  });

  const field = d.getElementById('fin-escrow-staff');
  assert.ok(field, '表單有案件代管人員欄');
  assert.equal(field.getAttribute('maxlength'), '40');

  w.FinReport.openIssue('社宅包租金流相關(進件、解約或資料異動)');
  const mode = d.querySelector('#page-finance input[name="fin-lookup-mode"][value="new"]');
  if (mode) {
    mode.checked = true;
    mode.dispatchEvent(new w.Event('change', { bubbles: true }));
  }
  d.getElementById('fin-address').value = ADDR;
  await w.FinReport._addrMergeTest.lookupCompanyByAddress();
  await wait(80);
  assert.equal(d.getElementById('fin-escrow-staff').value, '代管甲');
  assert.equal(w.FinReport._addrMergeTest.getState().companySnapshot.escrowStaff, '代管甲');
  assert.ok(fetches.some((u) => u.includes('/termination/candidates')));
  assert.match(FIN_JS, /restoreEscrowStaffField/);
  assert.match(FIN_JS, /payload\.escrowStaff \|\| payload\.escrow_staff/);
});

async function bootAdmin(opts) {
  const o = opts || {};
  const sampleRows = o.rows;
  const stripped = ADMIN_HTML
    .replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/g, '')
    .replace(/<link[^>]+>/g, '');
  const scriptMatch = stripped.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'admin inline script exists');
  const htmlNoScript = stripped.replace(/<script>[\s\S]*?<\/script>/, '');
  const rpcCalls = [];
  const dom = new JSDOM(htmlNoScript, { url: 'https://toolbox.test/admin/fin-report-dashboard.html', runScripts: 'outside-only' });
  const w = dom.window;
  w.SKYFUN_SUPABASE = { url: 'https://mock.supabase.co', anonKey: 'anon' };
  w.localStorage.setItem('skyfun-toolbox-auth-supabase-v1', JSON.stringify({ supabaseToken: 'TOK' }));
  w.supabase = {
    createClient: () => ({
      rpc: async (name, args) => {
        rpcCalls.push([name, args]);
        if (name === 'fin_report_bo_gate_view') return { data: { ok: true, name: '財務人員', readOnly: false }, error: null };
        if (name === 'fin_report_bo_list') return { data: { ok: true, rows: sampleRows, readOnly: false }, error: null };
        if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
        if (name === 'fin_report_bo_reject') {
          if (typeof o.onReject === 'function') return o.onReject(args, rpcCalls);
          return {
            data: {
              ok: true,
              row: Object.assign({}, sampleRows[0], { status: 'rejected', rejectReason: args.p_reason }),
              line: o.line || { recipients: 1 }
            },
            error: null
          };
        }
        return { data: { ok: true }, error: null };
      }
    })
  };
  w.eval(MERGE_JS);
  w.eval(scriptMatch[1]);
  await wait(90);
  return { w, doc: w.document, rpcCalls };
}

const BASE_ROW = {
  id: 321,
  createdAt: '2026-12-21T02:00:00Z',
  status: 'submitted',
  issueType: '社宅包租金流相關(進件、解約或資料異動)',
  userName: '小美',
  fullName: '王小美',
  office: '桃一處',
  payload: { address: ADDR, landlord: '陳房東', tenant: '林房客', escrowStaff: '代管甲' },
  files: [],
  lineRecipients: 1,
  lineError: ''
};

test('後台明細顯示案件代管人員，退件框預設帶入，確認退件送 p_escrow_staff', async () => {
  const { doc, rpcCalls } = await bootAdmin({
    rows: [BASE_ROW],
    line: { recipients: 2, managerNames: ['主管甲'], managerNotified: true }
  });
  assert.match(doc.body.textContent, /案件代管人員/);
  assert.match(doc.body.textContent, /代管甲/);
  const escrowInput = doc.querySelector('[data-fin-reject-escrow="321"]');
  assert.ok(escrowInput, '退件框有代管人員輸入欄');
  assert.equal(escrowInput.value, '代管甲');
  const reason = doc.querySelector('[data-fin-reject-reason="321"]');
  reason.value = '資料不齊';
  doc.querySelector('[data-fin-reject="321"]').click();
  await wait(80);
  const rejectCalls = rpcCalls.filter((c) => c[0] === 'fin_report_bo_reject');
  assert.equal(rejectCalls.length, 1);
  assert.equal(rejectCalls[0][1].p_escrow_staff, '代管甲');
  assert.equal(rejectCalls[0][1].p_reason, '資料不齊');
  assert.equal(doc.getElementById('msg').textContent, '已退件 #321，已 LINE 通知 2 人（含主管：主管甲）');
});

test('後台相容 payload.escrow_staff，且 4 參數 RPC 不存在時 fallback 回 3 參數', async () => {
  const row = Object.assign({}, BASE_ROW, {
    id: 322,
    payload: { address: ADDR, landlord: '陳房東', tenant: '林房客', escrow_staff: '代管乙' }
  });
  const { doc, rpcCalls } = await bootAdmin({
    rows: [row],
    onReject: (args) => {
      if (args.p_escrow_staff) {
        return { data: null, error: { message: 'Could not find the function public.fin_report_bo_reject', code: 'PGRST202', status: 404 } };
      }
      return {
        data: {
          ok: true,
          row: Object.assign({}, row, { status: 'rejected', rejectReason: args.p_reason }),
          line: { recipients: 1, managerNotified: false, managerNote: '查無代管人員主管' }
        },
        error: null
      };
    }
  });
  assert.match(doc.body.textContent, /案件代管人員/);
  assert.match(doc.body.textContent, /代管乙/);
  const escrowInput = doc.querySelector('[data-fin-reject-escrow="322"]');
  assert.equal(escrowInput.value, '代管乙');
  escrowInput.value = '  代管乙補填  ';
  doc.querySelector('[data-fin-reject-reason="322"]').value = '請補正';
  doc.querySelector('[data-fin-reject="322"]').click();
  await wait(90);
  const rejectCalls = rpcCalls.filter((c) => c[0] === 'fin_report_bo_reject');
  assert.equal(rejectCalls.length, 2, '先試 4 參數，找不到再 fallback 3 參數');
  assert.equal(rejectCalls[0][1].p_escrow_staff, '代管乙補填');
  assert.equal(Object.prototype.hasOwnProperty.call(rejectCalls[1][1], 'p_escrow_staff'), false);
  assert.equal(doc.getElementById('msg').textContent, '已退件 #322，已 LINE 通知 1 人（未通知主管：查無代管人員主管）');
});

test('後台舊版只回傳 recipients 時維持原本文案', async () => {
  const { doc } = await bootAdmin({
    rows: [Object.assign({}, BASE_ROW, { id: 323, payload: { address: ADDR, landlord: '陳房東', tenant: '林房客' } })],
    line: { recipients: 1 }
  });
  const escrowInput = doc.querySelector('[data-fin-reject-escrow="323"]');
  assert.equal(escrowInput.value, '');
  doc.querySelector('[data-fin-reject-reason="323"]').value = '缺件';
  doc.querySelector('[data-fin-reject="323"]').click();
  await wait(80);
  assert.equal(doc.getElementById('msg').textContent, '已退件 #323，已 LINE 通知 1 人');
});
