/* T-279（為倢 2026-12-31 10:43）財會專區「預計出帳日期」：結案必填、前後台顯示
 * 為倢 12/31 12:43：顯示名稱改為「出帳完成日」（DB 欄位 expected_pay_date／RPC 參數不變）
 * 為倢 12/31 11:14：領據照會完成／金流明細表調閱申請（含舊名補件與資料查詢）／止付通知／社宅催收管理相關問題／商辦部 → 選填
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
  assert.equal(P.NOT_READY_MSG, '出帳完成日功能尚未啟用，案件未結案，請稍後再試');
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
  assert.match(mask.textContent, /出帳完成日/);
  assert.equal(await P.ask({ id: 13 }), null, '已有對話框時不再開第二個');
  assert.equal(d.querySelectorAll('.fin-paydate-mask').length, 1);
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick();
  assert.ok(d.querySelector('.fin-paydate-mask'), '沒填日期不關閉');
  assert.match(mask.querySelector('[data-fin-paydate-err]').textContent, /請選擇出帳完成日/);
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

test('FinPayDate.isOptional：豁免類別名單（前後台共用）；其他類別必填', { skip: !JSDOM && '缺少 jsdom' }, () => {
  const P = payWindow().FinPayDate;
  for (const t of ['領據照會完成', '金流明細表調閱申請', '補件與資料查詢', '止付通知', '社宅催收管理相關問題', '商辦部', ' 商辦部 ']) {
    assert.equal(P.isOptional(t), true, t);
  }
  for (const t of ['社宅包租金流相關(進件、解約或資料異動)', '社宅租金及款項處理', '一般宅金流相關(進件、解約)', '', null, undefined, '商辦部開發票', '止付']) {
    assert.equal(P.isOptional(t), false, String(t));
  }
  assert.deepEqual(Array.from(P.OPTIONAL_TYPES), ['領據照會完成', '金流明細表調閱申請', '補件與資料查詢', '止付通知', '社宅催收管理相關問題', '商辦部']);
  /* 後台與前台都用同一個函式判斷，不各自維護名單 */
  assert.match(DASH, /window\.FinPayDate\.isOptional\(row\.issueType\)/);
  assert.match(extractFn(FIN, 'finPayDateOptional'), /api\.isOptional\(row\.issueType\)/);
  assert.ok(!/'補件與資料查詢'/.test(FIN.replace(/\/\*[\s\S]*?\*\//g, '')), 'fin-report.js 不另存名單');
});

test('FinPayDate.ask({ optional:true })：標示「（選填）」、沒有紅色 *、可不填直接結案、填了照樣回傳、無效日期仍擋', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const w = payWindow();
  const d = w.document;
  const P = w.FinPayDate;
  // 不填 → 直接回傳 date ''
  let p = P.ask({ id: 21, note: '備註', optional: true });
  let mask = d.querySelector('.fin-paydate-mask');
  const label = mask.querySelector('label[for="fin-paydate-input"]');
  assert.equal(label.textContent, '出帳完成日（選填）');
  assert.equal(mask.querySelector('.req'), null, '選填沒有紅色 *');
  assert.equal(mask.querySelector('input').required, false);
  mask.querySelector('[data-fin-paydate-ok]').click();
  assert.deepEqual(JSON.parse(JSON.stringify(await p)), { date: '', note: '備註' });
  assert.equal(d.querySelector('.fin-paydate-mask'), null);
  // 填有效日期 → 照樣回傳
  p = P.ask({ id: 21, optional: true });
  mask = d.querySelector('.fin-paydate-mask');
  mask.querySelector('input').value = '2027-01-08';
  mask.querySelector('[data-fin-paydate-ok]').click();
  assert.equal((await p).date, '2027-01-08');
  // 超出範圍 → 擋下、不關閉
  p = P.ask({ id: 21, optional: true });
  mask = d.querySelector('.fin-paydate-mask');
  const input = mask.querySelector('input');
  input.value = '1999-12-31';
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick();
  assert.ok(d.querySelector('.fin-paydate-mask'), '無效日期不關閉');
  assert.match(mask.querySelector('[data-fin-paydate-err]').textContent, /出帳完成日不正確/);
  // 瀏覽器判定輸入不完整（value 為空但 badInput）→ 仍擋，不當成沒填
  input.value = '';
  Object.defineProperty(input, 'validity', { value: { badInput: true }, configurable: true });
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick();
  assert.ok(d.querySelector('.fin-paydate-mask'), '輸入不完整不關閉');
  assert.match(mask.querySelector('[data-fin-paydate-err]').textContent, /出帳完成日不正確/);
  Object.defineProperty(input, 'validity', { value: { badInput: false }, configurable: true });
  input.value = '2027-02-01';
  mask.querySelector('[data-fin-paydate-ok]').click();
  assert.equal((await p).date, '2027-02-01');
  // 預設（沒有 optional）仍是必填
  p = P.ask({ id: 22 });
  mask = d.querySelector('.fin-paydate-mask');
  assert.ok(mask.querySelector('.req'));
  assert.equal(mask.querySelector('input').required, true);
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick();
  assert.ok(d.querySelector('.fin-paydate-mask'), '必填沒填不關閉');
  mask.querySelector('[data-fin-paydate-cancel]').click();
  assert.equal(await p, null);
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
  { id: 303, createdAt: '2026-11-29T02:00:00Z', status: 'closed', handledAt: '2026-11-30T03:00:00Z', handledBy: '財務人員', issueType: '一般宅金流相關(進件、解約)', userName: '小美', fullName: '王小美', office: '桃一處', payload: { address: '桃園市桃園區測試三路3號' }, files: [], lineRecipients: 1, lineError: '' },
  { id: 305, createdAt: '2026-11-28T02:00:00Z', status: 'closed', handledAt: '2026-12-31T03:00:00Z', handledBy: '財務人員', issueType: '止付通知', userName: '小美', fullName: '王小美', office: '桃一處', payload: { address: '桃園市桃園區測試五路5號' }, files: [], lineRecipients: 1, lineError: '' },
  { id: 306, createdAt: '2026-11-27T02:00:00Z', status: 'submitted', issueType: '商辦部', userName: '小美', fullName: '王小美', office: '商辦部', payload: { officeItem: '開立發票', invoiceClient: '測試公司' }, files: [], lineRecipients: 1, lineError: '' }
];
const closeRow = (id, status, extra) => Object.assign(ROWS().find((r) => r.id === id), { status }, extra || {});

test('後台：已結案顯示出帳完成日（YYYY/MM/DD）；舊結案件沒有日期顯示「—」不壞；豁免類別沒日期整行不顯示', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = dashDom(ROWS());
  await tick(80);
  const act305 = t.d.querySelector('[data-fin-delete="305"]').closest('.col-act, td');
  assert.match(act305.textContent, /結案時間/);
  assert.doesNotMatch(act305.textContent, /出帳完成日/, '止付通知（豁免）沒日期不顯示');
  const tr305 = t.d.querySelector('[data-fin-delete="305"]').closest('tr').querySelector('td.body');
  assert.doesNotMatch(tr305.textContent, /出帳完成日/, '明細也不顯示');
  const act302 = t.d.querySelector('[data-fin-delete="302"]').closest('.col-act, td');
  assert.match(act302.textContent, /出帳完成日：2027\/01\/05/);
  const act303 = t.d.querySelector('[data-fin-delete="303"]').closest('.col-act, td');
  assert.match(act303.textContent, /出帳完成日：—/);
  const act301 = t.d.querySelector('[data-fin-delete="301"]').closest('.col-act, td');
  assert.doesNotMatch(act301.textContent, /出帳完成日/, '未結案不顯示');
  assert.deepEqual(t.errors, []);
});

test('後台案件明細：已結案顯示「出帳完成日：YYYY/MM/DD」（含 payload 空白）；舊結案件「—」；未結案不顯示', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const rows = ROWS().concat([
    { id: 304, createdAt: '2026-12-28T02:00:00Z', status: 'closed', handledAt: '2026-12-30T04:00:00Z', handledBy: '財務人員', expectedPayDate: '2027-02-28', issueType: '社宅租金及款項處理', userName: '小美', fullName: '王小美', office: '桃一處', payload: {}, files: [], lineRecipients: 1, lineError: '' }
  ]);
  const t = dashDom(rows);
  await tick(80);
  const bodyOf = (id) => t.d.querySelector('[data-fin-delete="' + id + '"]').closest('tr').querySelector('td.body');
  assert.match(bodyOf(302).textContent, /出帳完成日：2027\/01\/05/);
  assert.match(bodyOf(303).textContent, /出帳完成日：—/);
  const empty = bodyOf(304);
  assert.match(empty.textContent, /出帳完成日：2027\/02\/28/, 'payload 空白也要顯示');
  assert.ok(empty.querySelector('.body-empty'), 'payload 空白仍顯示「—」佔位');
  assert.doesNotMatch(bodyOf(301).textContent, /出帳完成日/, '未結案不顯示');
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
  assert.match(t.d.getElementById('msg').textContent, /已結案 #301（出帳完成日 2027\/01\/05）/);
  assert.match(t.d.querySelector('[data-fin-delete="301"]').closest('.col-act, td').textContent, /出帳完成日：2027\/01\/05/);
  assert.deepEqual(t.errors, []);
});

test('後台豁免類別（商辦部）：對話框選填，不填直接結案送 p_expected_pay_date:null；填了照樣送日期', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const t = dashDom(ROWS(), (name, args) => ({ data: { ok: true, row: closeRow(306, args.p_status, { expectedPayDate: args.p_expected_pay_date || null }) }, error: null }));
  await tick(80);
  const btn = t.d.querySelector('[data-fin-status="closed"][data-fin-id="306"]');
  btn.click();
  await tick();
  const mask = t.d.querySelector('.fin-paydate-mask');
  assert.match(mask.textContent, /出帳完成日（選填）/);
  assert.equal(mask.querySelector('.req'), null);
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick(40);
  const sent = t.calls.filter((c) => c[0] === 'fin_report_bo_set_status');
  assert.equal(sent.length, 1, '不填也送出');
  assert.equal(sent[0][1].p_status, 'closed');
  assert.ok('p_expected_pay_date' in sent[0][1]);
  assert.equal(sent[0][1].p_expected_pay_date, null);
  assert.equal(t.d.getElementById('msg').textContent, '已結案 #306');
  const act = t.d.querySelector('[data-fin-delete="306"]').closest('.col-act, td');
  assert.doesNotMatch(act.textContent, /出帳完成日/, '豁免類別沒日期不顯示「出帳完成日：—」');
  assert.deepEqual(t.errors, []);

  // 填了 → 照樣送日期
  const t2 = dashDom(ROWS(), (name, args) => ({ data: { ok: true, row: closeRow(306, args.p_status, { expectedPayDate: args.p_expected_pay_date }) }, error: null }));
  await tick(80);
  t2.d.querySelector('[data-fin-status="closed"][data-fin-id="306"]').click();
  await tick();
  const m2 = t2.d.querySelector('.fin-paydate-mask');
  m2.querySelector('input').value = '2027-01-15';
  m2.querySelector('[data-fin-paydate-ok]').click();
  await tick(40);
  assert.equal(t2.calls.filter((c) => c[0] === 'fin_report_bo_set_status')[0][1].p_expected_pay_date, '2027-01-15');
  assert.match(t2.d.querySelector('[data-fin-delete="306"]').closest('.col-act, td').textContent, /出帳完成日：2027\/01\/15/);
});

test('後台 setStatus：必填類別沒填仍在送出前擋下；豁免類別無效日期也擋', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const fn = extractFn(DASH, 'setStatus');
  const calls = [];
  const w = payWindow();
  const setStatus = new Function('window', 'boRpc', 'isMissingRpc', 'NOT_READY_MSG', fn + '\nreturn setStatus;')(
    w, async (name, args) => { calls.push(args); return { ok: true, row: {} }; }, () => false, 'x');
  await assert.rejects(() => setStatus(1, 'closed', '', null, '', false), /請填寫出帳完成日才能結案/);
  await assert.rejects(() => setStatus(1, 'closed', '', null, undefined), /請填寫出帳完成日才能結案/);
  await assert.rejects(() => setStatus(1, 'closed', '', null, '2027-02-30', true), /出帳完成日不正確/);
  assert.equal(calls.length, 0);
  await setStatus(1, 'closed', '', null, '', true);
  assert.equal(calls[0].p_expected_pay_date, null);
  await setStatus(1, 'closed', '', null, '2027-01-05', true);
  assert.equal(calls[1].p_expected_pay_date, '2027-01-05');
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

test('後台：資料庫還沒有新參數（PGRST202）→ 明確顯示「出帳完成日功能尚未啟用，案件未結案」，不改呼叫舊方式', { skip: !JSDOM && '缺少 jsdom' }, async () => {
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
  assert.equal(t.d.getElementById('msg').textContent, '出帳完成日功能尚未啟用，案件未結案，請稍後再試');
  assert.equal(btn.disabled, false, '失敗後可再按');
  assert.ok(t.d.querySelector('[data-fin-status="closed"][data-fin-id="301"]'), '案件仍未結案');
});

test('後台：伺服器擋下（pay_date_required 等）→ 顯示伺服器訊息、不結案', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  /* 資料庫函式仍回舊名稱訊息（apply.sql pay_date_invalid）→ 畫面轉成「出帳完成日」 */
  const t = dashDom(ROWS(), () => ({ data: { ok: false, code: 'pay_date_invalid', error: '預計出帳日期格式不正確，請用 YYYY-MM-DD（案件未結案）' }, error: null }));
  await tick(80);
  t.d.querySelector('[data-fin-status="closed"][data-fin-id="301"]').click();
  await tick();
  const mask = t.d.querySelector('.fin-paydate-mask');
  mask.querySelector('input').value = '2027-01-05';
  mask.querySelector('[data-fin-paydate-ok]').click();
  await tick(40);
  assert.equal(t.d.getElementById('msg').textContent, '出帳完成日格式不正確，請用 YYYY-MM-DD（案件未結案）');
  assert.doesNotMatch(t.d.getElementById('msg').textContent, /預計出帳/);
  /* 其他伺服器訊息原樣顯示 */
  const t2 = dashDom(ROWS(), () => ({ data: { ok: false, code: 'x', error: '案件已被處理（預計出帳日期 測試原樣）' }, error: null }));
  await tick(80);
  t2.d.querySelector('[data-fin-status="closed"][data-fin-id="301"]').click();
  await tick();
  const mask2 = t2.d.querySelector('.fin-paydate-mask');
  mask2.querySelector('input').value = '2027-01-05';
  mask2.querySelector('[data-fin-paydate-ok]').click();
  await tick(40);
  assert.equal(t2.d.getElementById('msg').textContent, '案件已被處理（預計出帳日期 測試原樣）');
});

test('FinPayDate.serverMsg：資料庫函式的已知舊名稱錯誤（pay_date_invalid／pay_date_not_close）轉成「出帳完成日」，其他原樣', { skip: !JSDOM && '缺少 jsdom' }, () => {
  const P = payWindow().FinPayDate;
  assert.equal(P.serverMsg('預計出帳日期格式不正確，請用 YYYY-MM-DD（案件未結案）'), '出帳完成日格式不正確，請用 YYYY-MM-DD（案件未結案）');
  assert.equal(P.serverMsg('預計出帳日期需介於 2000-01-01 與 2099-12-31（案件未結案）'), '出帳完成日需介於 2000-01-01 與 2099-12-31（案件未結案）');
  assert.equal(P.serverMsg('預計出帳日期只能在結案時填寫'), '出帳完成日只能在結案時填寫');
  assert.equal(P.serverMsg(' 預計出帳日期只能在結案時填寫 '), '出帳完成日只能在結案時填寫', '前後空白也認得');
  /* 只整句比對：使用者自己輸入或其他訊息不動 */
  assert.equal(P.serverMsg('備註：預計出帳日期只能在結案時填寫嗎？'), '備註：預計出帳日期只能在結案時填寫嗎？');
  assert.equal(P.serverMsg('更新失敗'), '更新失敗');
  assert.equal(P.serverMsg(''), '');
  assert.equal(P.serverMsg(undefined), undefined);
  assert.equal(P.serverMsg(null), null);
  /* 名單要和 apply.sql 的訊息一致 */
  const SQL = read('supabase/pending-t279-pay-date/apply.sql');
  const sqlMsgs = new Set([...SQL.matchAll(/'code', 'pay_date_(?:invalid|not_close)', 'error', '([^']+)'/g)].map((m) => m[1]));
  assert.equal(sqlMsgs.size, 3);
  for (const m of sqlMsgs) assert.doesNotMatch(P.serverMsg(m), /預計出帳/, m);
});

test('前台：資料庫回已知舊名稱錯誤 → 顯示「出帳完成日」', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const f = finFns(() => ({ ok: false, code: 'pay_date_invalid', error: '預計出帳日期需介於 2000-01-01 與 2099-12-31（案件未結案）' }));
  await assert.rejects(() => f.financeSetStatus(5, 'closed', '', undefined, '2027-01-05'), { message: '出帳完成日需介於 2000-01-01 與 2099-12-31（案件未結案）' });
  const g = finFns(() => ({ ok: false, code: 'pay_date_not_close', error: '預計出帳日期只能在結案時填寫' }));
  await assert.rejects(() => g.financeSetStatus(5, 'processing'), { message: '出帳完成日只能在結案時填寫' });
});

test('後台：金流明細表要附檔時，先問日期再上傳（取消就不上傳）；CSV 摘要含出帳完成日', () => {
  const h = DASH.slice(DASH.indexOf("const statusBtn = e.target.closest('[data-fin-status]');"));
  const ask = h.indexOf('window.FinPayDate.ask(');
  const up = h.indexOf('await uploadAdminFinanceFiles(');
  assert.ok(ask > 0 && up > ask, '對話框在上傳之前');
  assert.match(h, /if \(!ans\) \{\n\s+closingIds\.delete\(String\(id\)\);\n\s+statusBtn\.disabled = false;\n\s+return;/);
  assert.match(DASH, /if \(String\(r\.status \|\| ''\) === 'closed' && !payDateHidden\(r\)\) rows\.push\(\['出帳完成日', payDateText\(r\) \|\| '—'\]\)/);
  assert.ok(DASH.includes('<script src="../js/fin-pay-date.js?v=20261231-t279pd2-payrename"></script>'));
  /* 舊的密碼版 fin_report_admin_set_status 仍不呼叫 */
  assert.ok(!/rpc\('fin_report_admin_set_status'/.test(DASH));
});

/* ---------- 前台 js/fin-report.js ---------- */
function finFns(rpcImpl, mine) {
  const calls = [];
  const patched = [];
  const src = [
    extractFn(FIN, 'isMissingRpcParamError'),
    extractFn(FIN, 'finPayDateOptional'),
    extractFn(FIN, 'finPayDateServerMsg'),
    extractFn(FIN, 'financeCloseWithPayDate'),
    extractFn(FIN, 'financeSetStatus'),
    extractFn(FIN, 'payDateDisplay')
  ].join('\n');
  const w = JSDOM ? payWindow() : { FinPayDate: null };
  const state = { mine: mine || [] };
  const fns = new Function('window', 'state', 'rpc', 'token', 'patchMineRow', 'renderDash', 'assertNotCsReadonly', 'financeSetStatusWithFiles',
    src + '\nreturn { financeSetStatus, financeCloseWithPayDate, payDateDisplay, finPayDateOptional };')(
    w,
    state,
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
  await assert.rejects(() => f.financeSetStatus(5, 'closed', '', undefined, ''), /請填寫出帳完成日才能結案/);
  await assert.rejects(() => f.financeSetStatus(5, 'closed', '', undefined, '2027-02-30'), /出帳完成日不正確/);
  assert.equal(f.calls.length, 2, '沒有日期不會送出');
});

test('前台豁免類別（金流明細表／商辦部等）：不填直接通過送 p_expected_pay_date:null；填了照樣送；無效日期擋；必填類別不填仍擋', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const mine = [
    { id: 9, issueType: '商辦部' },
    { id: 10, issueType: '補件與資料查詢' },
    { id: 11, issueType: '社宅包租金流相關(進件、解約或資料異動)' }
  ];
  const f = finFns((name, args) => ({ ok: true, row: { id: args.p_id, status: 'closed', expectedPayDate: args.p_expected_pay_date } }), mine);
  assert.equal(f.finPayDateOptional(9), true);
  assert.equal(f.finPayDateOptional(10), true, '舊名「補件與資料查詢」也豁免');
  assert.equal(f.finPayDateOptional(11), false);
  assert.equal(f.finPayDateOptional(999), false, '找不到案件 → 當必填');
  await f.financeSetStatus(9, 'closed', '', undefined, '');
  assert.deepEqual(f.calls[0][1], { p_token: 'TOK', p_id: 9, p_status: 'closed', p_note: '', p_expected_pay_date: null });
  const files = [{ path: 'a', url: 'https://x/a', name: 'a.pdf', kind: 'file' }];
  await f.financeSetStatus(10, 'closed', '', files, undefined);
  assert.deepEqual(f.calls[1][1], { p_token: 'TOK', p_id: 10, p_status: 'closed', p_note: '', p_expected_pay_date: null, p_finance_files: files });
  await f.financeSetStatus(9, 'closed', '', undefined, '2027-01-09');
  assert.equal(f.calls[2][1].p_expected_pay_date, '2027-01-09');
  await assert.rejects(() => f.financeSetStatus(9, 'closed', '', undefined, '2027-13-01'), /出帳完成日不正確/);
  await assert.rejects(() => f.financeSetStatus(11, 'closed', '', undefined, ''), /請填寫出帳完成日才能結案/);
  assert.equal(f.calls.length, 3);
  // 對話框依類別帶 optional
  assert.match(extractFn(FIN, 'askFinPayDate'), /optional: finPayDateOptional\(id\)/);
});

test('前台處理中：參數維持原樣（只有 p_token、p_id、p_status）', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const f = finFns(() => ({ ok: true, row: { id: 5, status: 'processing' } }));
  await f.financeSetStatus(5, 'processing', 'ignored');
  assert.deepEqual(f.calls, [['fin_report_finance_set_status', { p_token: 'TOK', p_id: 5, p_status: 'processing' }]]);
});

test('前台：資料庫未更新（PGRST202，丟出或回傳）→ 明確報錯，絕不退回舊呼叫結案', { skip: !JSDOM && '缺少 jsdom' }, async () => {
  const thrown = finFns(() => { const e = new Error('Could not find the function public.fin_report_finance_set_status(p_expected_pay_date, p_id, p_note, p_status, p_token) in the schema cache'); e.code = 'PGRST202'; throw e; });
  await assert.rejects(() => thrown.financeSetStatus(5, 'closed', '備註', undefined, '2027-01-05'), { message: '出帳完成日功能尚未啟用，案件未結案，請稍後再試' });
  assert.equal(thrown.calls.length, 1);
  const returned = finFns(() => ({ ok: false, error: 'Could not find the function public.fin_report_finance_set_status in the schema cache' }));
  await assert.rejects(() => returned.financeSetStatus(5, 'closed', '', undefined, '2027-01-05'), { message: '出帳完成日功能尚未啟用，案件未結案，請稍後再試' });
  assert.equal(returned.calls.length, 1);
  const blocked = finFns(() => ({ ok: false, code: 'pay_date_required', error: '請填寫出帳完成日才能結案（案件未結案）' }));
  await assert.rejects(() => blocked.financeSetStatus(5, 'closed', '', undefined, '2027-01-05'), /案件未結案/);
  assert.equal(blocked.calls.length, 1);
  /* 舊版「p_note 不被接受就改成不帶 p_note 再送」的退回邏輯已移除（結案路徑只呼叫一次） */
  const body = extractFn(FIN, 'financeCloseWithPayDate');
  assert.equal((body.match(/rpc\('fin_report_finance_set_status'/g) || []).length, 1);
  assert.ok(!/res = null/.test(extractFn(FIN, 'financeSetStatus')));
});

test('前台顯示：已結案卡片與案件明細顯示「出帳完成日：YYYY/MM/DD」；舊件／未結案不顯示', { skip: !JSDOM && '缺少 jsdom' }, () => {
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
  assert.match(extractFn(FIN, 'renderCaseList'), /出帳完成日：' \+ esc\(payDate\)/);
  assert.match(extractFn(FIN, 'renderCasePayloadHtml'), /label: '出帳完成日', value: payDate/);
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
test('客服唯讀明細：已結案有日期才顯示「出帳完成日」', () => {
  assert.match(FIN_RO, /expectedPayDate: typeof r\.expectedPayDate === 'string' \? r\.expectedPayDate\.trim\(\) : ''/);
  assert.match(FIN_RO, /var payM = r\.status === 'closed' \? \/\^\(\\d\{4\}\)-\(\\d\{2\}\)-\(\\d\{2\}\)\/\.exec\(r\.expectedPayDate \|\| ''\) : null;/);
  assert.match(FIN_RO, /if \(payM\) proc\.push\(\{ label: '出帳完成日', value: payM\[1\] \+ '\/' \+ payM\[2\] \+ '\/' \+ payM\[3\] \}\);/);
  assert.ok(!/fin_report_(mine|list_for_finance|bo_|submit|address)/.test(FIN_RO.replace(/\/\*[\s\S]*?\*\//g, '')), '唯讀模組仍不呼叫其他財會 RPC');
});

/* ---------- 版本號 ---------- */
test('index.html：載入 fin-pay-date.js（在 fin-report.js 之前），fin-report.js 快取版本加 -t279pd2、fin-cs-readonly.js 加 -t279pd1', () => {
  /* 為倢 12/31 12:43 改名「出帳完成日」：三支 JS 再加 -payrename */
  assert.ok(INDEX.includes('<script src="./js/fin-pay-date.js?v=20261231-t279pd2-payrename"></script>'));
  assert.ok(INDEX.indexOf('./js/fin-pay-date.js') < INDEX.indexOf('./js/fin-report.js?'));
  assert.match(INDEX, /js\/fin-report\.js\?v=[^"]*-t126h1-t279pd2-payrename(?:-t281)?"/);
  assert.match(INDEX, /js\/fin-cs-readonly\.js\?v=[^"]*-t279pd1-payrename(?:-t281)?"/);
});
