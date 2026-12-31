/* T-279（為倢 2026-12-31 10:43）財會專區「預計出帳日期」：結案必填、前後台顯示
 * 執行：bash /workspace/t279-pay-date/run-js-tests.sh test/t279-fin-pay-date.test.mjs
 * （JSDOM_PATH 指到 jsdom；沒有 jsdom 時 DOM 測試會略過） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FIN_WT || path.join(here, '..');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const PAY_JS = read('js/fin-pay-date.js');
const FIN = read('js/fin-report.js');
const FIN_RO = read('js/fin-cs-readonly.js');
const DASH = read('admin/fin-report-dashboard.html');
const INDEX = read('index.html');
const MERGE_JS = read('js/fin-addr-merge.js');

let JSDOM = null;
try {
  const req = createRequire(import.meta.url);
  JSDOM = req(process.env.JSDOM_PATH || 'jsdom').JSDOM;
} catch (_) { JSDOM = null; }

/** 從原始碼取出 function name(...) { ... }（大括號配對） */
function extractFn(src, name) {
  const re = new RegExp('(?:async\\s+)?function ' + name + '\\(');
  const m = re.exec(src);
  assert.ok(m, name + ' 應存在');
  let i = src.indexOf('{', m.index), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(m.index, i + 1);
}

function payWindow() {
  const dom = new JSDOM('<!doctype html><html><head></head><body><button id="before">x</button></body></html>', { url: 'https://toolbox.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.eval(PAY_JS);
  return dom.window;
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/* ---------- 共用元件 js/fin-pay-date.js ---------- */
test('FinPayDate.format／isValid：字串直接轉 YYYY/MM/DD（不經 Date／時區）；無效日期與舊件不顯示', { skip: !JSDOM && '缺少 jsdom' }, () => {
  const w = payWindow();
  const P = w.FinPayDate;
  assert.equal(P.format('2027-01-05'), '2027/01/05');
  assert.equal(P.format('2026-12-31'), '2026/12/31', '年底不會因 UTC 換算跳到隔年／前一天');
  assert.equal(P.format(null), '');
  assert.equal(P.format(undefined), '');
  assert.equal(P.format(''), '');
  assert.equal(P.format('abc'), '');
  for (const ok of ['2027-01-05', '2028-02-29', '2000-01-01', '2099-12-31']) assert.equal(P.isValid(ok), true, ok);
  for (const bad of ['', null, '2027/01/05', '2027-1-5', '2027-02-29', '2027-02-30', '2027-13-01', '2027-00-10', '1999-12-31', '2100-01-01', '2027-01-05T00:00:00Z']) {
    assert.equal(P.isValid(bad), false, String(bad));
  }
  assert.equal(P.NOT_READY_MSG, '預計出帳日期功能尚未啟用，案件未結案，請稍後再試');
  assert.ok(!/new Date\((?!Date\.UTC)/.test(PAY_JS), 'format 不用 new Date(字串) 解析');
});

test('FinPayDate.ask：必填日期（沒填不送出）、帶入通過備註可修改、取消／Esc 不送出、同時只開一個、手機可用', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const w = payWindow();
  const d = w.document;
  const P = w.FinPayDate;

  // 1. 沒填日期按確認 → 不關、顯示錯誤；填了才回傳
  let p = P.ask({ id: 12, note: '原本的通過備註' });
  let mask = d.querySelector('.fin-paydate-mask');
  assert.ok(mask, '跳出對話框');
  assert.equal(mask.querySelector('input').type, 'date');
  assert.ok(mask.querySelector('input').required);
  assert.equal(mask.querySelector('textarea').value, '原本的通過備註', '帶入原本的通過備註');
  assert.match(mask.textContent, /預計出帳日期/);
  assert.equal(await P.ask({ id: 13 }), null, '已有對話框時不再開第二個');
  assert.equal(d.querySelectorAll('.fin-paydate-mask').length, 1);
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick();
  assert.ok(d.querySelector('.fin-paydate-mask'), '沒填日期不關閉');
  assert.match(mask.querySelector('[data-fin-paydate-err]').textContent, /請選擇預計出帳日期/);
  mask.querySelector('input').value = '2027-01-05';
  mask.querySelector('textarea').value = '  改過的備註  ';
  const okBtn = mask.querySelector('[data-fin-paydate-ok]');
  okBtn.click();
  okBtn.click(); // 連點
  assert.deepEqual(JSON.parse(JSON.stringify(await p)), { date: '2027-01-05', note: '改過的備註' });
  assert.equal(okBtn.disabled, true, '確認後按鈕停用');
  assert.equal(d.querySelector('.fin-paydate-mask'), null, '確認後關閉');

  // 2. 取消
  p = P.ask({ id: 12 });
  d.querySelector('[data-fin-paydate-cancel]').click();
  assert.equal(await p, null);
  // 3. Esc
  p = P.ask({ id: 12 });
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(await p, null);
  // 4. 點背景
  p = P.ask({ id: 12 });
  d.querySelector('.fin-paydate-mask').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(await p, null);

  // 手機：固定全螢幕遮罩、寬度不超過畫面、輸入框 16px（iOS 不自動放大）、按鈕夠大
  const css = d.getElementById('fin-paydate-style').textContent;
  assert.match(css, /\.fin-paydate-mask\{position:fixed;inset:0/);
  assert.match(css, /\.fin-paydate-dlg\{[^}]*width:100%;max-width:420px/);
  assert.match(css, /input\[type=date\][^{]*\{[^}]*font-size:16px/);
  assert.match(css, /\.fin-paydate-acts button\{min-height:42px/);
});

/* ---------- 後台 admin/fin-report-dashboard.html ---------- */
function dashDom(rows, rpcImpl) {
  const stripped = DASH.replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/g, '').replace(/<link[^>]+>/g, '');
  const script = stripped.match(/<script>([\s\S]*?)<\/script>/)[1];
  const dom = new JSDOM(stripped.replace(/<script>[\s\S]*?<\/script>/, ''), { url: 'https://toolbox.test/admin/fin-report-dashboard.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const calls = [];
  const errors = [];
  w.addEventListener('error', (e) => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  w.confirm = () => true;
  w.alert = () => {};
  w.SKYFUN_SUPABASE = { url: 'https://mock.supabase.co', anonKey: 'anon' };
  w.localStorage.setItem('skyfun-toolbox-auth-supabase-v1', JSON.stringify({ supabaseToken: 'TOK' }));
  w.supabase = {
    createClient: () => ({
      rpc: async (name, args) => {
        if (name === 'fin_report_bo_gate_view') return { data: { ok: true, name: '財務人員', readOnly: false }, error: null };
        if (name === 'fin_report_bo_list') return { data: { ok: true, rows, readOnly: false }, error: null };
        if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
        calls.push([name, JSON.parse(JSON.stringify(args))]);
        return rpcImpl ? rpcImpl(name, args) : { data: { ok: true }, error: null };
      }
    })
  };
  w.eval(PAY_JS);
  w.eval(MERGE_JS);
  w.eval(script);
  return { w, d: w.document, calls, errors };
}
const ROWS = () => [
  { id: 301, createdAt: '2026-12-30T02:00:00Z', status: 'submitted', issueType: '社宅租金及款項處理', userName: '小美', fullName: '王小美', office: '桃一處', payload: { address: '桃園市桃園區測試一路1號', payItem: '其他' }, files: [], lineRecipients: 1, lineError: '' },
  { id: 302, createdAt: '2026-12-29T02:00:00Z', status: 'closed', handledAt: '2026-12-30T03:00:00Z', handledBy: '財務人員', reviewNote: '已處理', expectedPayDate: '2027-01-05', issueType: '社宅租金及款項處理', userName: '小美', fullName: '王小美', office: '桃一處', payload: { address: '桃園市桃園區測試二路2號' }, files: [], lineRecipients: 1, lineError: '' },
  { id: 303, createdAt: '2026-11-29T02:00:00Z', status: 'closed', handledAt: '2026-11-30T03:00:00Z', handledBy: '財務人員', issueType: '止付通知', userName: '小美', fullName: '王小美', office: '桃一處', payload: { address: '桃園市桃園區測試三路3號' }, files: [], lineRecipients: 1, lineError: '' }
];
const closeRow = (id, status, extra) => Object.assign(ROWS().find((r) => r.id === id), { status }, extra || {});

test('後台：已結案顯示預計出帳日期（YYYY/MM/DD）；舊結案件沒有日期顯示「—」不壞', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = dashDom(ROWS());
  await tick(80);
  const act302 = t.d.querySelector('[data-fin-delete="302"]').closest('.col-act, td');
  assert.match(act302.textContent, /預計出帳日期：2027\/01\/05/);
  const act303 = t.d.querySelector('[data-fin-delete="303"]').closest('.col-act, td');
  assert.match(act303.textContent, /預計出帳日期：—/);
  const act301 = t.d.querySelector('[data-fin-delete="301"]').closest('.col-act, td');
  assert.doesNotMatch(act301.textContent, /預計出帳日期/, '未結案不顯示');
  assert.deepEqual(t.errors, []);
});

test('後台案件明細：已結案顯示「預計出帳日期：YYYY/MM/DD」（含 payload 空白）；舊結案件「—」；未結案不顯示', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const rows = ROWS().concat([
    { id: 304, createdAt: '2026-12-28T02:00:00Z', status: 'closed', handledAt: '2026-12-30T04:00:00Z', handledBy: '財務人員', expectedPayDate: '2027-02-28', issueType: '社宅租金及款項處理', userName: '小美', fullName: '王小美', office: '桃一處', payload: {}, files: [], lineRecipients: 1, lineError: '' }
  ]);
  const t = dashDom(rows);
  await tick(80);
  const bodyOf = (id) => t.d.querySelector('[data-fin-delete="' + id + '"]').closest('tr').querySelector('td.body');
  assert.match(bodyOf(302).textContent, /預計出帳日期：2027\/01\/05/);
  assert.match(bodyOf(303).textContent, /預計出帳日期：—/);
  const empty = bodyOf(304);
  assert.match(empty.textContent, /預計出帳日期：2027\/02\/28/, 'payload 空白也要顯示');
  assert.ok(empty.querySelector('.body-empty'), 'payload 空白仍顯示「—」佔位');
  assert.doesNotMatch(bodyOf(301).textContent, /預計出帳日期/, '未結案不顯示');
  assert.deepEqual(t.errors, []);
});

test('後台結案：跳出對話框（帶入通過備註）→ 取消不送出；填日期後與結案一起送出；開始處理不帶新參數', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = dashDom(ROWS(), (name, args) => {
    if (name === 'fin_report_bo_set_status') {
      return { data: { ok: true, row: closeRow(301, args.p_status, args.p_status === 'closed' ? { expectedPayDate: args.p_expected_pay_date, reviewNote: args.p_note } : {}) }, error: null };
    }
    return { data: { ok: true }, error: null };
  });
  await tick(80);
  const note = t.d.querySelector('[data-fin-close-note="301"]');
  note.value = '表格內的通過備註';
  note.dispatchEvent(new t.w.Event('input', { bubbles: true }));

  // 取消 → 不送出
  let btn = t.d.querySelector('[data-fin-status="closed"][data-fin-id="301"]');
  btn.click();
  await tick();
  let mask = t.d.querySelector('.fin-paydate-mask');
  assert.ok(mask, '按結案跳出對話框');
  assert.equal(mask.querySelector('textarea').value, '表格內的通過備註');
  assert.equal(btn.disabled, true, '對話框開著時結案鈕停用');
  btn.click(); // 對話框開著再按：不會再開
  await tick();
  assert.equal(t.d.querySelectorAll('.fin-paydate-mask').length, 1);
  mask.querySelector('[data-fin-paydate-cancel]').click();
  await tick(10);
  assert.equal(t.calls.filter((c) => c[0] === 'fin_report_bo_set_status').length, 0, '取消不送出');
  assert.equal(btn.disabled, false, '取消後可再按');

  // 沒填日期 → 不送出
  btn.click();
  await tick();
  mask = t.d.querySelector('.fin-paydate-mask');
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick(10);
  assert.equal(t.calls.length, 0);
  // 填日期、改備註 → 送出一次
  mask.querySelector('input').value = '2027-01-05';
  mask.querySelector('textarea').value = '對話框改過的備註';
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick(40);
  const sent = t.calls.filter((c) => c[0] === 'fin_report_bo_set_status');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0][1], { p_id: 301, p_status: 'closed', p_note: '對話框改過的備註', p_finance_files: null, p_expected_pay_date: '2027-01-05', p_token: 'TOK' });
  assert.match(t.d.getElementById('msg').textContent, /已結案 #301（預計出帳日期 2027\/01\/05）/);
  assert.match(t.d.querySelector('[data-fin-delete="301"]').closest('.col-act, td').textContent, /預計出帳日期：2027\/01\/05/);
  assert.deepEqual(t.errors, []);
});

test('後台開始處理／退回待處理：參數維持原樣（不帶 p_expected_pay_date、不跳對話框）', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = dashDom(ROWS(), (name, args) => ({ data: { ok: true, row: closeRow(args.p_id, args.p_status) }, error: null }));
  await tick(80);
  t.d.querySelector('[data-fin-status="processing"][data-fin-id="301"]').click();
  await tick(30);
  assert.equal(t.d.querySelector('.fin-paydate-mask'), null);
  const sent = t.calls.filter((c) => c[0] === 'fin_report_bo_set_status');
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(sent[0][1]).sort(), ['p_finance_files', 'p_id', 'p_note', 'p_status', 'p_token']);
  assert.ok(!('p_expected_pay_date' in sent[0][1]));
  // 退回待處理（setStatus(id, 'submitted', '', null)）同樣不帶
  assert.match(DASH, /await setStatus\(id, 'submitted', '', null\)/);
});

test('後台：資料庫還沒有新參數（PGRST202）→ 明確顯示「預計出帳日期功能尚未啟用，案件未結案」，不改呼叫舊方式', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = dashDom(ROWS(), (name, args) => {
    if (name === 'fin_report_bo_set_status' && 'p_expected_pay_date' in args) {
      return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.fin_report_bo_set_status(p_expected_pay_date, p_finance_files, p_id, p_note, p_status, p_token) in the schema cache' } };
    }
    return { data: { ok: true, row: closeRow(301, args.p_status) }, error: null };
  });
  await tick(80);
  const btn = t.d.querySelector('[data-fin-status="closed"][data-fin-id="301"]');
  btn.click();
  await tick();
  const mask = t.d.querySelector('.fin-paydate-mask');
  mask.querySelector('input').value = '2027-01-05';
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick(40);
  const sent = t.calls.filter((c) => c[0] === 'fin_report_bo_set_status');
  assert.equal(sent.length, 1, '只呼叫一次，沒有退回不帶日期的舊呼叫');
  assert.equal(t.d.getElementById('msg').textContent, '預計出帳日期功能尚未啟用，案件未結案，請稍後再試');
  assert.equal(btn.disabled, false, '失敗後可再按');
  assert.ok(t.d.querySelector('[data-fin-status="closed"][data-fin-id="301"]'), '案件仍未結案');
});

test('後台：伺服器擋下（pay_date_required 等）→ 顯示伺服器訊息、不結案', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = dashDom(ROWS(), () => ({ data: { ok: false, code: 'pay_date_invalid', error: '預計出帳日期格式不正確，請用 YYYY-MM-DD（案件未結案）' }, error: null }));
  await tick(80);
  t.d.querySelector('[data-fin-status="closed"][data-fin-id="301"]').click();
  await tick();
  const mask = t.d.querySelector('.fin-paydate-mask');
  mask.querySelector('input').value = '2027-01-05';
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick(40);
  assert.match(t.d.getElementById('msg').textContent, /預計出帳日期格式不正確/);
});

test('後台：金流明細表要附檔時，先問日期再上傳（取消就不上傳）；CSV 摘要含預計出帳日期', () => {
  const h = DASH.slice(DASH.indexOf("const statusBtn = e.target.closest('[data-fin-status]');"));
  const ask = h.indexOf('window.FinPayDate.ask(');
  const up = h.indexOf('await uploadAdminFinanceFiles(');
  assert.ok(ask > 0 && up > ask, '對話框在上傳之前');
  assert.match(h, /if \(!ans\) \{\n\s+closingIds\.delete\(String\(id\)\);\n\s+statusBtn\.disabled = false;\n\s+return;/);
  assert.match(DASH, /rows\.push\(\['預計出帳日期', payDateText\(r\) \|\| '—'\]\)/);
  assert.ok(DASH.includes('<script src="../js/fin-pay-date.js?v=20261231-t279pd1"></script>'));
  /* 舊的密碼版 fin_report_admin_set_status 仍不呼叫 */
  assert.ok(!/rpc\('fin_report_admin_set_status'/.test(DASH));
});

/* ---------- 前台 js/fin-report.js ---------- */
function finFns(rpcImpl) {
  const calls = [];
  const patched = [];
  const src = [
    extractFn(FIN, 'isMissingRpcParamError'),
    extractFn(FIN, 'financeCloseWithPayDate'),
    extractFn(FIN, 'financeSetStatus'),
    extractFn(FIN, 'payDateDisplay')
  ].join('\n');
  const w = JSDOM ? payWindow() : { FinPayDate: null };
  const fns = new Function('window', 'rpc', 'token', 'patchMineRow', 'renderDash', 'assertNotCsReadonly', 'financeSetStatusWithFiles',
    src + '\nreturn { financeSetStatus, financeCloseWithPayDate, payDateDisplay };')(
    w,
    async (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args))]); return rpcImpl(name, args); },
    () => 'TOK',
    (row) => patched.push(row),
    () => {},
    () => {},
    async () => { throw new Error('不應走到 financeSetStatusWithFiles'); }
  );
  return Object.assign(fns, { calls, patched });
}

test('前台結案（通過）：一律帶 p_expected_pay_date＋p_note（含金流明細表財務檔案），沒有日期在送出前擋下', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const f = finFns((name, args) => ({ ok: true, row: { id: args.p_id, status: 'closed', expectedPayDate: args.p_expected_pay_date, reviewNote: args.p_note } }));
  await f.financeSetStatus(5, 'closed', ' 前台備註 ', undefined, '2027-03-01');
  assert.deepEqual(f.calls[0], ['fin_report_finance_set_status', { p_token: 'TOK', p_id: 5, p_status: 'closed', p_note: '前台備註', p_expected_pay_date: '2027-03-01' }]);
  assert.equal(f.patched[0].expectedPayDate, '2027-03-01');
  const files = [{ path: 'a', url: 'https://x/a', name: 'a.pdf', kind: 'file' }];
  await f.financeSetStatus(7, 'closed', '', files, '2027-03-02');
  assert.deepEqual(f.calls[1][1], { p_token: 'TOK', p_id: 7, p_status: 'closed', p_note: '', p_expected_pay_date: '2027-03-02', p_finance_files: files });
  await assert.rejects(() => f.financeSetStatus(5, 'closed', '', undefined, ''), /請填寫預計出帳日期才能結案/);
  await assert.rejects(() => f.financeSetStatus(5, 'closed', '', undefined, '2027-02-30'), /請填寫預計出帳日期才能結案/);
  assert.equal(f.calls.length, 2, '沒有日期不會送出');
});

test('前台處理中：參數維持原樣（只有 p_token、p_id、p_status）', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const f = finFns(() => ({ ok: true, row: { id: 5, status: 'processing' } }));
  await f.financeSetStatus(5, 'processing', 'ignored');
  assert.deepEqual(f.calls, [['fin_report_finance_set_status', { p_token: 'TOK', p_id: 5, p_status: 'processing' }]]);
});

test('前台：資料庫未更新（PGRST202，丟出或回傳）→ 明確報錯，絕不退回舊呼叫結案', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const thrown = finFns(() => { const e = new Error('Could not find the function public.fin_report_finance_set_status(p_expected_pay_date, p_id, p_note, p_status, p_token) in the schema cache'); e.code = 'PGRST202'; throw e; });
  await assert.rejects(() => thrown.financeSetStatus(5, 'closed', '備註', undefined, '2027-01-05'), { message: '預計出帳日期功能尚未啟用，案件未結案，請稍後再試' });
  assert.equal(thrown.calls.length, 1);
  const returned = finFns(() => ({ ok: false, error: 'Could not find the function public.fin_report_finance_set_status in the schema cache' }));
  await assert.rejects(() => returned.financeSetStatus(5, 'closed', '', undefined, '2027-01-05'), { message: '預計出帳日期功能尚未啟用，案件未結案，請稍後再試' });
  assert.equal(returned.calls.length, 1);
  const blocked = finFns(() => ({ ok: false, code: 'pay_date_required', error: '請填寫預計出帳日期才能結案（案件未結案）' }));
  await assert.rejects(() => blocked.financeSetStatus(5, 'closed', '', undefined, '2027-01-05'), /案件未結案/);
  assert.equal(blocked.calls.length, 1);
  /* 舊版「p_note 不被接受就改成不帶 p_note 再送」的退回邏輯已移除（結案路徑只呼叫一次） */
  const body = extractFn(FIN, 'financeCloseWithPayDate');
  assert.equal((body.match(/rpc\('fin_report_finance_set_status'/g) || []).length, 1);
  assert.ok(!/res = null/.test(extractFn(FIN, 'financeSetStatus')));
});

test('前台顯示：已結案卡片與案件明細顯示「預計出帳日期：YYYY/MM/DD」；舊件／未結案不顯示', { skip: !JSDOM && '缺少 jsdom' }, () => {
  const f = finFns(() => ({}));
  assert.equal(f.payDateDisplay({ status: 'closed', expectedPayDate: '2027-01-05' }), '2027/01/05');
  assert.equal(f.payDateDisplay({ status: 'closed', expectedPayDate: '' }), '');
  assert.equal(f.payDateDisplay({ status: 'closed' }), '');
  assert.equal(f.payDateDisplay({ status: 'submitted', expectedPayDate: '2027-01-05' }), '', '退回待處理後不顯示舊日期');
  // 沒有 FinPayDate（舊快取）時的備援同樣不經時區
  const noApi = new Function('window', extractFn(FIN, 'payDateDisplay') + '\nreturn payDateDisplay;')({});
  assert.equal(noApi({ status: 'closed', expectedPayDate: '2026-12-31' }), '2026/12/31');
  // mapFinanceInboxRow 帶出欄位；舊 RPC 沒有欄位 → ''
  assert.match(extractFn(FIN, 'mapFinanceInboxRow'), /expectedPayDate: typeof r\.expectedPayDate === 'string' \? r\.expectedPayDate\.trim\(\) : ''/);
  // 卡片（renderCaseList）與明細（renderCasePayloadHtml）
  assert.match(extractFn(FIN, 'renderCaseList'), /預計出帳日期：' \+ esc\(payDate\)/);
  assert.match(extractFn(FIN, 'renderCasePayloadHtml'), /label: '預計出帳日期', value: payDate/);
});

test('前台通過按鈕：先跳對話框（取消不送出），金流明細表先問日期再上傳；防重複送出', () => {
  const h = FIN.slice(FIN.indexOf("if (act === 'closed') {\n        const finRow"));
  assert.match(h, /if \(actBtn\.disabled \|\| \(act === 'closed' && state\.finBusy\[String\(id\)\]\)\) return;/);
  const ask = h.indexOf('await askFinPayDate(id, note)');
  const send = h.indexOf('await financeSetStatus(id, act, note, undefined, payDate)');
  assert.ok(ask > 0 && send > ask);
  assert.match(h, /if \(!ans\) \{\n\s+state\.finBusy\[String\(id\)\] = false;\n\s+actBtn\.disabled = false;\n\s+return;/);
  const a = extractFn(FIN, 'approveFinanceFileCase');
  assert.ok(a.indexOf('await askFinPayDate(key, note)') < a.indexOf('await uploadFinanceFiles('), '先問日期再上傳');
  assert.match(a, /financeSetStatus\(key, 'closed', note, uploaded, ans\.date\)/);
  assert.match(extractFn(FIN, 'askFinPayDate'), /結案元件未載入，請重新整理頁面後再試（案件未結案）/);
});

/* ---------- 客服唯讀明細 js/fin-cs-readonly.js ---------- */
test('客服唯讀明細：已結案有日期才顯示「預計出帳日期」', () => {
  assert.match(FIN_RO, /expectedPayDate: typeof r\.expectedPayDate === 'string' \? r\.expectedPayDate\.trim\(\) : ''/);
  assert.match(FIN_RO, /var payM = r\.status === 'closed' \? \/\^\(\\d\{4\}\)-\(\\d\{2\}\)-\(\\d\{2\}\)\/\.exec\(r\.expectedPayDate \|\| ''\) : null;/);
  assert.match(FIN_RO, /if \(payM\) proc\.push\(\{ label: '預計出帳日期', value: payM\[1\] \+ '\/' \+ payM\[2\] \+ '\/' \+ payM\[3\] \}\);/);
  assert.ok(!/fin_report_(mine|list_for_finance|bo_|submit|address)/.test(FIN_RO.replace(/\/\*[\s\S]*?\*\//g, '')), '唯讀模組仍不呼叫其他財會 RPC');
});

/* ---------- 版本號 ---------- */
test('index.html：載入 fin-pay-date.js（在 fin-report.js 之前），fin-report.js／fin-cs-readonly.js 快取版本加 -t279pd1', () => {
  assert.ok(INDEX.includes('<script src="./js/fin-pay-date.js?v=20261231-t279pd1"></script>'));
  assert.ok(INDEX.indexOf('./js/fin-pay-date.js') < INDEX.indexOf('./js/fin-report.js?'));
  assert.match(INDEX, /js\/fin-report\.js\?v=[^"]*-t126h1-t279pd1"/);
  assert.match(INDEX, /js\/fin-cs-readonly\.js\?v=[^"]*-t279pd1"/);
});
