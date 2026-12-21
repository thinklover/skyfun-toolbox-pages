/* 2026-12-21 為倢：「一班宅送不出去」→「一般宅不用比對公司系統」
 * ISSUE_GEN（一般宅金流相關）一律略過公司系統比對：不查、不比、不擋；送出帶 buildSkippedCompanyCompare 誠實紀錄。
 * JSDOM_PATH=.../node_modules/jsdom node --test test/fin-gen-no-compare.test.mjs   （FIN_WT 可指定工作目錄） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FIN_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');
const FIN_JS = fs.readFileSync(path.join(WT, 'js/fin-report.js'), 'utf8');
const HTML = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');

const ISSUE_GEN = '一般宅金流相關(進件、解約)';
const ISSUE_PKG = '社宅包租金流相關(進件、解約或資料異動)';
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 30));
const ADDR = '嘉義市東區博東路115號11樓1';

function issueConst(name) {
  const m = FIN_JS.match(new RegExp("const " + name + " = '([^']+)';"));
  assert.ok(m, '找不到 ' + name);
  return m[1];
}

/** 只取 #page-finance 區塊（含草稿等視窗所需的 #fin-form），避免整頁其它腳本 */
function financeSection() {
  const start = HTML.indexOf('<div id="page-finance"');
  assert.ok(start > 0, '找不到 #page-finance');
  const doc = new JSDOM(HTML.slice(start)).window.document;
  const sec = doc.getElementById('page-finance');
  assert.ok(sec);
  return sec.outerHTML;
}
const PAGE = financeSection();

function makeDom(opts) {
  const o = opts || {};
  const vc = new VirtualConsole();
  const dom = new JSDOM('<!doctype html><html><body>' + PAGE + '</body></html>', {
    runScripts: 'outside-only',
    url: 'https://toolbox.test/',
    pretendToBeVisual: true,
    virtualConsole: vc
  });
  const w = dom.window;
  const calls = [];
  const fetches = [];
  w.fetch = async (url) => {
    fetches.push(String(url));
    return { ok: false, status: 599, json: async () => ({ ok: false, error: 'no network in test' }) };
  };
  w.skyfunAuth = {
    getToken: () => (o.token === undefined ? 'tok-test' : o.token),
    getUser: () => ({ name: '測試員', fullName: '測試員', office: '北一處' }),
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'fin_report_mine') return { ok: true, rows: o.rows || [] };
      if (name === 'fin_report_submit') return { ok: true, line: {}, id: 'new-1' };
      throw new Error('not allowed');
    }
  };
  w.confirm = () => true;
  w.alert = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  // jsdom 沒有 window.CSS；補上依 CSSOM 規格的 CSS.escape，供 applyDraftFields 使用
  if (!w.CSS || typeof w.CSS.escape !== 'function') {
    w.CSS = Object.assign(w.CSS || {}, {
      escape(value) {
        const s = String(value);
        let out = '';
        for (let i = 0; i < s.length; i++) {
          const c = s.charCodeAt(i);
          if (c === 0) { out += '�'; continue; }
          if ((c >= 0x1 && c <= 0x1f) || c === 0x7f ||
              (i === 0 && c >= 0x30 && c <= 0x39) ||
              (i === 1 && c >= 0x30 && c <= 0x39 && s.charCodeAt(0) === 0x2d)) {
            out += '\\' + c.toString(16) + ' ';
            continue;
          }
          if (i === 0 && s.length === 1 && c === 0x2d) { out += '\\' + s[i]; continue; }
          if (c >= 0x80 || c === 0x2d || c === 0x5f || (c >= 0x30 && c <= 0x39) ||
              (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) {
            out += s[i];
            continue;
          }
          out += '\\' + s[i];
        }
        return out;
      }
    });
  }
  w.eval(FIN_JS);
  return { w, d: w.document, calls, fetches };
}


const T = (w) => w.FinReport._genTest;
function pickGen(w, d) {
  w.FinReport.onShow();
  w.FinReport.openIssue(ISSUE_GEN);
  const r = d.querySelector('#page-finance input[name="fin-issue"][value="' + ISSUE_GEN + '"]');
  assert.ok(r && r.checked, '已選一般宅');
  const item = d.querySelector('#page-finance input[name="fin-gen-item"][value="新媒合申請"]');
  item.checked = true;
  item.dispatchEvent(new w.Event('change', { bubbles: true }));
}
const companyFetches = (fetches) => fetches.filter((u) => /termination\/candidates/.test(u));
/** 模擬舊暫存殘留的「房客不符」比對結果 */
const staleMismatch = () => ({
  comparedAt: '2026-12-20T00:00:00Z', address: ADDR, allOk: false, fullyMatched: false,
  fields: { tenant: { key: 'tenant', ok: false, user: '王小明', company: '李大華' } }
});

test('needsCompanyCompare／canCompanyCompare：ISSUE_GEN 皆為 false', () => {
  const { w } = makeDom();
  assert.equal(issueConst('ISSUE_GEN'), ISSUE_GEN);
  assert.equal(T(w).needsCompanyCompare(ISSUE_GEN), false);
  assert.equal(T(w).canCompanyCompare(ISSUE_GEN), false);
});

/* 註：程式內無 ISSUE_DOC／ISSUE_STMT 常數；社宅類型為包租、催收、金流明細表調閱（ISSUE_SUPP）、止付 */
test('社宅類型（包租／催收／金流明細表調閱／止付）仍強制比對公司系統', () => {
  const { w } = makeDom();
  for (const name of ['ISSUE_PKG', 'ISSUE_COLLECT', 'ISSUE_SUPP', 'ISSUE_STOP']) {
    const issue = issueConst(name);
    assert.equal(T(w).needsCompanyCompare(issue), true, name + ' 應維持比對');
    assert.equal(T(w).canCompanyCompare(issue), true, name);
  }
  assert.equal(T(w).needsCompanyCompare(issueConst('ISSUE_OFFICE')), false, '商辦部不變');
  assert.equal(T(w).needsCompanyCompare(issueConst('ISSUE_PAY')), false, 'ISSUE_PAY 不變（可選）');
  assert.equal(T(w).canCompanyCompare(issueConst('ISSUE_PAY')), true);
});

test('ISSUE_GEN 送出帶 buildSkippedCompanyCompare（略過紀錄），不打公司系統、即使殘留舊不符比對也不擋', async () => {
  const { w, d, calls, fetches } = makeDom();
  pickGen(w, d);
  T(w).getState().companyCompare = staleMismatch();
  const payload = { address: ADDR, genItem: '新媒合申請', companyCompare: staleMismatch(), systemDataPendingFix: true };
  await T(w).doActualSubmit({ fullName: '測試員', office: '北一處', issueType: ISSUE_GEN, payload });
  const sub = calls.find((c) => c[0] === 'fin_report_submit');
  assert.ok(sub, '有呼叫 fin_report_submit');
  const cc = sub[1].p_data.payload.companyCompare;
  assert.equal(cc.skipped, true);
  assert.match(cc.skippedReason, /一般宅/);
  assert.equal(cc.skippedReason, '一般宅免查公司系統，手填');
  assert.ok(cc.comparedAt && !Number.isNaN(Date.parse(cc.comparedAt)), 'comparedAt 非空');
  assert.equal(cc.allOk, true);
  assert.equal(cc.fullyMatched, true);
  assert.equal(typeof cc.fields, 'object');
  assert.equal(Object.keys(cc.fields).length, 0, 'fields 為空物件');
  assert.equal(cc.address, ADDR);
  assert.equal(sub[1].p_data.payload.systemDataPendingFix, false);
  assert.deepEqual(companyFetches(fetches), [], '未打公司系統');
});

test('ISSUE_GEN 送出原始碼路徑：#fin-form submit 只在 needsCompanyCompare 時呼叫 runCompanyCompare', () => {
  const i = FIN_JS.indexOf("$('fin-form')?.addEventListener('submit'");
  assert.ok(i > 0);
  const seg = FIN_JS.slice(i, FIN_JS.indexOf('bindDash();', i));
  const run = seg.indexOf('await runCompanyCompare()');
  const gate = seg.indexOf('if (needsCompanyCompare(issueType))');
  assert.ok(gate > 0 && run > gate, 'runCompanyCompare 在 needsCompanyCompare 分支內');
  assert.match(FIN_JS, /else if \(issueType === ISSUE_GEN\) \{\s*\/\*[^*]*\*\/\s*payload\.companyCompare = buildSkippedCompanyCompare\(payload\.address \|\| val\('fin-address'\), GEN_SKIP_REASON\);/);
});

test('ISSUE_GEN 表單送出（含殘留不符比對）通過檢核直達 doActualSubmit：不出現「與公司系統不符」、不打公司系統', async () => {
  const { w, d, fetches } = makeDom();
  pickGen(w, d);
  const radio = (name, v) => {
    const el = d.querySelector('#page-finance input[name="' + name + '"][value="' + v + '"]') ||
      d.querySelector('#page-finance input[name="' + name + '"]');
    assert.ok(el, name);
    el.checked = true;
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  radio('fin-gen-item', '解約申請');
  const setv = (id, v) => { const el = d.getElementById(id); assert.ok(el, id); el.value = v; };
  setv('fin-full-name', '測試員');
  const off = d.getElementById('fin-office');
  if (off && off.options) { off.value = Array.from(off.options).map((o) => o.value).find(Boolean) || ''; }
  setv('fin-address', ADDR);
  setv('fin-tenant', '王小明');
  setv('fin-landlord', '陳房東');
  setv('fin-gen-lease-start', '2026-01-01');
  setv('fin-gen-lease-end', '2027-12-31');
  setv('fin-gen-cancel-date', '2026-12-21');
  radio('fin-gen-settle', '');
  T(w).getState().files.genCancel = [new w.File(['x'], 'cancel.pdf', { type: 'application/pdf' })];
  T(w).getState().inlineAck.mgmtInAr = true;
  T(w).getState().companyCompare = staleMismatch();
  d.getElementById('fin-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await wait(120);
  const msg = (d.getElementById('fin-form-msg') || {}).textContent || '';
  assert.doesNotMatch(msg, /與公司系統不符|請先查公司資料|地址已變更|請先在本頁最下方檢核表/);
  /* 測試環境沒有 Supabase：能走到上傳這一步＝已通過所有比對／檢核關卡進入 doActualSubmit */
  assert.match(msg, /尚未設定 Supabase 連線/);
  assert.deepEqual(companyFetches(fetches), []);
});

test('ISSUE_GEN 檢核表只要求「管理費是否入公司應收帳款」，不要求三項「與系統相符」', () => {
  const { w, d } = makeDom();
  pickGen(w, d);
  w.FinReport.syncInlineCheck();
  assert.equal(w.FinReport.isInlineCheckVisible(), true, '檢核表仍顯示');
  const root = d.getElementById('fin-inline-check');
  assert.match(root.textContent, /一般宅不需比對公司系統，直接手填即可；請確認下列項目後才能按下一步。/);
  assert.doesNotMatch(root.textContent, /是否與系統相符/);
  assert.equal(root.querySelectorAll('[data-fin-ack="lease"],[data-fin-ack="deposit"],[data-fin-ack="managementFee"]').length, 0);
  assert.ok(root.querySelector('[data-fin-ack="mgmtInAr"]'));
  assert.match(w.FinReport.assertInlineCheck(), /管理費是否入公司應收帳款/);
  assert.match(w.FinReport.assertInlineCheckNext(), /確認後才能按下一步。$/);
  assert.doesNotMatch(w.FinReport.assertInlineCheckNext(), /四項/);
  T(w).getState().inlineAck.mgmtInAr = true;
  assert.equal(w.FinReport.assertInlineCheck(), '', '只確認應收帳款即可');
});

test('社宅包租檢核表仍要求三項「與系統相符」', () => {
  const { w, d } = makeDom();
  w.FinReport.onShow();
  w.FinReport.openIssue(ISSUE_PKG);
  d.getElementById('fin-landlord').value = '房東甲';
  w.FinReport.syncInlineCheck();
  assert.match(w.FinReport.assertInlineCheck(), /紙本租期是否與系統相符/);
});

test('ISSUE_GEN：#fin-address Enter 與 lookupCompanyByAddress 不觸發公司查詢', async () => {
  const { w, d, fetches } = makeDom();
  pickGen(w, d);
  const addr = d.getElementById('fin-address');
  addr.value = ADDR;
  addr.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  await T(w).lookupCompanyByAddress();
  await wait(60);
  assert.deepEqual(companyFetches(fetches), []);
  assert.doesNotMatch((d.getElementById('fin-addr-lookup-status') || {}).textContent || '', /查公司|載入公司/);
});

test('ISSUE_GEN：resetCompanyCompare 不顯示比對失效紅字；社宅照常顯示', () => {
  const { w, d } = makeDom();
  pickGen(w, d);
  const st = () => d.getElementById('fin-cmp-status');
  T(w).resetCompanyCompare('欄位已變更，送出時會再核對公司系統');
  assert.equal(st().textContent, '');
  T(w).resetCompanyCompare('地址已變更，請重新查公司資料');
  assert.equal(st().textContent, '');
  const addr = d.getElementById('fin-address');
  addr.value = ADDR;
  addr.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(st().textContent, '', '改地址不出紅字');

  w.FinReport.openIssue(ISSUE_PKG);
  T(w).resetCompanyCompare('地址已變更，請重新查公司資料');
  assert.equal(st().textContent, '地址已變更，請重新查公司資料', '社宅維持提示');
});

test('ISSUE_GEN：切換到一般宅（暫存還原／新增類別）時清掉殘留比對結果與紅字', () => {
  const { w, d } = makeDom();
  w.FinReport.onShow();
  w.FinReport.openIssue(ISSUE_PKG);
  T(w).getState().companyCompare = staleMismatch();
  const st = d.getElementById('fin-cmp-status');
  st.textContent = '「房客」與公司系統不符，請修正後再送出';
  w.FinReport.openIssue(ISSUE_GEN);
  assert.equal(T(w).getState().companyCompare, null);
  assert.equal(st.textContent, '');
});

test('index.html 的 fin-report.js 快取字串加上 -20261221-gen1-fin3', () => {
  assert.match(HTML, /js\/fin-report\.js\?v=[^"]*-20261221-gen1-fin3"/);
});
