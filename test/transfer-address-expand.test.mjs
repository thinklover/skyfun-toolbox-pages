/* 2026-12-18 處長代管案件移轉表：收合主列、點地址展開勾選項目、CSV／重新讀取移到表頭
 * node --test test/transfer-address-expand.test.mjs   （TAE_WT 可指定工作目錄；需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.TAE_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const JS = fs.readFileSync(path.join(WT, 'js/biz-escrow-handover.js'), 'utf8');

const CASES = [
  { caseKey: 'k1', manager: '處長丁', office: '桃一處', kind: '包租', address: '桃園市桃園區大興西路二段55號4樓之3', landlordName: '房東甲', tenantName: '房客乙', leaseStart: '2026-01-01', leaseEnd: '2027-01-01' },
  { caseKey: 'k2', manager: '處長丁', office: '桃一處', kind: '轉租', address: '桃園市桃園區大興西路二段55號5樓', landlordName: '房東丙', tenantName: '房客丁', leaseStart: '2026-02-01', leaseEnd: '2027-02-01' }
];
const CRM = {
  ok: true, source: '2026業務顧關表', scanned: 10, openCount: 1, fetchedAt: '2026-12-18T01:00:00Z', partial: false, tabs: [],
  items: [{ tab: 'C桃園', date: '2/1', address: '桃園市桃園區大興西路2段55號4樓之3', category: '繳租問題', content: 'x', level: 'B級', agent: '客服甲', owner: '負責戊' }]
};
const INNER = ['group', 'apply', 'arrears', 'subsidy300', 'noComplaint'];

function makeDom(opts) {
  const o = opts || {};
  const dom = new JSDOM('<!doctype html><div id="page-biz-mgr-case-transfer"><div id="bze-root"></div></div>', { runScripts: 'outside-only', url: o.url || 'https://skyfun-toolbox-preview.pages.dev/' });
  const w = dom.window;
  const calls = [];
  const items = o.items || [{ caseKey: 'x', manager: '處長丁', noComplaint: false, subsidy300: false }];
  w.skyfunAuth = {
    getToken: () => 'tok-test-123',
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'escrow_handover_list') return Object.assign({ ok: true, items }, o.listExtra || {});
      if (name === 'escrow_handover_set') {
        if (o.setReply) return o.setReply(args);
        return { ok: true, item: Object.assign({ caseKey: args.p_case_key, manager: args.p_manager, noComplaint: false, subsidy300: false }, { [args.p_field]: args.p_value }) };
      }
      if (name === 'escrow_handover_transfer_admin') {
        if (o.adminReply) return o.adminReply(args);
        /* 模擬已套用的資料庫（12/20）：回傳每筆完整 item */
        const keys = args.p_cases.map((x) => x.caseKey);
        return { ok: true, count: keys.length, notifyStatus: args.p_test ? 'test_mode' : 'sent', recipients: args.p_test ? 0 : 1, notifyError: '', testMode: !!args.p_test,
          items: keys.map((k) => Object.assign({}, items.find((i) => i.caseKey === k) || {}, { caseKey: k, transferredToAdminAt: '2026-12-20T02:05:00Z', transferredToAdminByName: '處長丁', adminNotifyStatus: args.p_test ? 'test_mode' : 'sent', adminNotifyError: '' })) };
      }
      if (name === 'escrow_handover_transfer_cs') {
        if (o.transferReply) return o.transferReply(args);
        /* 模擬已套用的資料庫：回傳每筆完整 item */
        const keys = args.p_cases.map((x) => x.caseKey);
        return { ok: true, count: keys.length, notifyStatus: args.p_test ? 'test_mode' : 'sent', recipients: args.p_test ? 0 : 3, notifyError: '', testMode: !!args.p_test,
          items: keys.map((k) => Object.assign({}, items.find((i) => i.caseKey === k) || {}, { caseKey: k, transferredToCsAt: '2026-12-18T02:05:00Z', transferredToCsByName: '黃怡婷', csNotifyStatus: args.p_test ? 'test_mode' : 'sent', csNotifyError: '' })) };
      }
      if (name === 'escrow_handover_set_note') {
        if (o.noteReply) return o.noteReply(args);
        return { ok: true, item: Object.assign({}, items.find((i) => i.caseKey === args.p_case_key) || {}, { caseKey: args.p_case_key, manager: args.p_manager, note: String(args.p_note).trim(), transferredToCsAt: null }) };
      }
      return null;
    }
  };
  if (o.seedLocal) for (const [k, v] of Object.entries(o.seedLocal)) w.localStorage.setItem(k, JSON.stringify(v));
  w.fetch = async (url, init) => {
    calls.push(['fetch', String(url), init || {}]);
    if (String(url).indexOf('escrow-cases') >= 0) {
      return { ok: true, status: 200, json: async () => Object.assign({ ok: true, me: '處長丁', isManager: true, all: false, managers: [], cases: o.cases || [], fetchedAt: '2026-12-18T01:00:00Z' }, o.casesExtra || {}) };
    }
    if (String(url).indexOf('crm-complaints') >= 0) return { ok: true, status: 200, json: async () => o.crm || CRM };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  w.confirm = o.confirm || (() => true);
  w.URL.createObjectURL = () => 'blob:test';
  w.URL.revokeObjectURL = () => {};
  w.eval(JS);
  return { w, calls };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 30));
async function boot(opts) {
  const ctx = makeDom(opts);
  ctx.w.BizEscrowHandover.onShow();
  await wait(60);
  ctx.root = ctx.w.document.getElementById('bze-root');
  return ctx;
}
const toggleBtn = (root, key) => Array.from(root.querySelectorAll('[data-bze-toggle]')).find((b) => b.getAttribute('data-bze-toggle') === key);
const mainRow = (root, key) => toggleBtn(root, key).closest('tr');
const detailRow = (root, key) => Array.from(root.querySelectorAll('tr.bze-detail')).find((r) => r.getAttribute('data-bze-detail') === key) || null;

test('收合主列：只顯示指定欄位＋「未勾選」＋「客服已確認完成」勾選框，沒有狀態欄與其他勾選', async () => {
  const { root } = await boot({ cases: CASES });
  const ths = Array.from(root.querySelectorAll('thead th')).map((t) => t.textContent.trim());
  assert.deepEqual(ths.slice(0, 9), ['', '#', '租賃地址', '類型', '房東', '房客', '契約期間', '未勾選', '客服已確認完成']);
  assert.equal(ths.length, 10, '第一欄是複選框、最後一欄是按鈕欄');
  assert.ok(!ths.includes('狀態'));
  assert.equal(root.querySelectorAll('tr.bze-detail').length, 0);
  const r1 = mainRow(root, 'k1');
  assert.equal(r1.children.length, 10);
  assert.ok(r1.firstElementChild.querySelector('input[data-bze-sel="k1"]'), '第一欄是複選框');
  const inputs = Array.from(r1.querySelectorAll('input[type=checkbox][data-bze-field]'));
  assert.deepEqual(inputs.map((i) => i.getAttribute('data-bze-field')), ['confirm']);
  assert.equal(inputs[0].getAttribute('data-bze-case'), 'k1');
  assert.equal(inputs[0].getAttribute('data-bze-mgr'), '處長丁');
  for (const f of INNER) assert.equal(root.querySelector('input[data-bze-field="' + f + '"]'), null, f);
  assert.doesNotMatch(r1.textContent, /可移交/);
  /* 未勾選欄在「客服已確認完成」左邊 */
  assert.equal(r1.querySelector('.bze-leftcell').nextElementSibling, r1.querySelector('.bze-chkcell'));
  assert.equal(r1.querySelector('.bze-leftcell').textContent, '缺 5 項', '不含客服已確認完成');
  /* 地址按鈕 */
  const b = toggleBtn(root, 'k1');
  assert.equal(b.tagName, 'BUTTON');
  assert.equal(b.getAttribute('type'), 'button');
  assert.equal(b.getAttribute('aria-expanded'), 'false');
  assert.equal(b.getAttribute('title'), '點一下展開／收合勾選項目');
  assert.match(b.textContent, /^▸桃園市桃園區大興西路二段55號4樓之3$/);
  /* 顧關表警示仍在主列地址下（按鈕外） */
  const badge = r1.querySelector('.bze-addr .bze-crm-badge');
  assert.ok(badge);
  assert.equal(b.contains(badge), false);
});

test('看全部處長時主列多處別／處長兩欄，展開列 colspan 涵蓋整列', async () => {
  const { root } = await boot({ cases: CASES, casesExtra: { all: true, isManager: false, managers: [{ name: '處長丁', office: '桃一處' }] } });
  const ths = Array.from(root.querySelectorAll('thead th')).map((t) => t.textContent.trim());
  assert.deepEqual(ths.slice(0, 11), ['', '#', '處別', '處長', '租賃地址', '類型', '房東', '房客', '契約期間', '未勾選', '客服已確認完成']);
  toggleBtn(root, 'k2').click();
  assert.equal(detailRow(root, 'k2').querySelector('td').getAttribute('colspan'), String(ths.length));
});

test('點地址：在該列正下方插入展開列，列出其餘 5 個勾選與狀態；再點收合', async () => {
  const { root } = await boot({ cases: CASES });
  toggleBtn(root, 'k1').click();
  const r1 = mainRow(root, 'k1');
  const d = detailRow(root, 'k1');
  assert.ok(d);
  assert.equal(r1.nextElementSibling, d, '展開列要在該列正下方');
  assert.equal(d.nextElementSibling, mainRow(root, 'k2'), '下一筆被往下推');
  assert.equal(root.querySelector('.bze-detail [data-bze-field="confirm"]'), null);
  const fields = Array.from(d.querySelectorAll('input[type=checkbox]')).map((i) => i.getAttribute('data-bze-field'));
  assert.deepEqual(fields, INNER);
  for (const t of ['客服已在小群', '修繕／保險／公證費已申請完畢', '房客無呆帳', '房客有領取300億', '此案件無客訴']) assert.match(d.textContent, new RegExp(t));
  assert.match(d.querySelector('.bze-detail-status').textContent, /狀態：缺 5 項/);
  assert.equal(toggleBtn(root, 'k1').getAttribute('aria-expanded'), 'true');
  assert.match(toggleBtn(root, 'k1').textContent, /^▾/);
  /* 標籤包住勾選框（點文字也能勾） */
  assert.ok(d.querySelector('label input[data-bze-field="group"]'));
  /* 多列可同時展開 */
  toggleBtn(root, 'k2').click();
  assert.ok(detailRow(root, 'k1'));
  assert.ok(detailRow(root, 'k2'));
  /* 再點收合 */
  toggleBtn(root, 'k1').click();
  assert.equal(detailRow(root, 'k1'), null);
  assert.ok(detailRow(root, 'k2'));
  assert.equal(toggleBtn(root, 'k1').getAttribute('aria-expanded'), 'false');
  assert.match(toggleBtn(root, 'k1').textContent, /^▸/);
});

test('點顧關表警示不影響按鈕切換；點地址後焦點回到同一按鈕', async () => {
  const { root, w } = await boot({ cases: CASES });
  root.querySelector('.bze-crm-badge').click();
  assert.equal(detailRow(root, 'k1'), null, '點警示不會誤觸展開');
  toggleBtn(root, 'k1').click();
  assert.ok(detailRow(root, 'k1'));
  assert.equal(w.document.activeElement, toggleBtn(root, 'k1'));
});

test('在展開區勾選：呼叫 escrow_handover_set，勾選後仍保持展開；搜尋重畫後也保持', async () => {
  const ctx = await boot({ cases: CASES });
  const { root, w } = ctx;
  toggleBtn(root, 'k2').click();
  const cb = detailRow(root, 'k2').querySelector('input[data-bze-field="arrears"]');
  cb.checked = true;
  cb.dispatchEvent(new w.Event('change', { bubbles: true }));
  await wait(40);
  const sets = ctx.calls.filter((c) => c[0] === 'escrow_handover_set');
  assert.equal(sets.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sets[0][1])), { /* jsdom 視窗內建立的物件原型不同 → 轉成一般物件再比 */ p_token: 'tok-test-123', p_case_key: 'k2', p_manager: '處長丁', p_field: 'arrears', p_value: true });
  const d = detailRow(root, 'k2');
  assert.ok(d, '勾選後仍展開');
  assert.equal(d.querySelector('input[data-bze-field="arrears"]').checked, true);
  assert.match(d.querySelector('.bze-detail-status').textContent, /缺 4 項/);
  /* 主列 confirm 勾選同樣會存 */
  const cf = mainRow(root, 'k2').querySelector('input[data-bze-field="confirm"]');
  cf.checked = true;
  cf.dispatchEvent(new w.Event('change', { bubbles: true }));
  await wait(40);
  assert.equal(ctx.calls.filter((c) => c[0] === 'escrow_handover_set').length, 2);
  assert.equal(ctx.calls.filter((c) => c[0] === 'escrow_handover_set')[1][1].p_field, 'confirm');
  assert.ok(detailRow(root, 'k2'));
  /* 搜尋重畫：符合的那筆仍展開 */
  const q = root.querySelector('[data-bze-q]');
  q.value = '5樓';
  q.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.ok(detailRow(root, 'k2'));
  assert.equal(root.querySelectorAll('tr.bze-row').length, 1);
});

test('儲存失敗：展開區勾選還原並提示，仍保持展開', async () => {
  const ctx = await boot({ cases: CASES, setReply: () => ({ ok: false, error: '沒有權限' }) });
  const { root, w } = ctx;
  toggleBtn(root, 'k2').click();
  const cb = detailRow(root, 'k2').querySelector('input[data-bze-field="group"]');
  cb.checked = true;
  cb.dispatchEvent(new w.Event('change', { bubbles: true }));
  await wait(40);
  assert.match(root.querySelector('.bze-flash').textContent, /沒有存成功：沒有權限/);
  assert.equal(detailRow(root, 'k2').querySelector('input[data-bze-field="group"]').checked, false);
});

test('無客訴欄有客訴：展開區顯示「有客訴」與 title，勾選前 confirm；取消不存、確定才存', async () => {
  let answer = false;
  let asked = 0;
  const ctx = await boot({ cases: CASES, confirm: () => { asked++; return answer; } });
  const { root, w } = ctx;
  toggleBtn(root, 'k1').click();
  const cell = detailRow(root, 'k1').querySelector('.bze-chkcell--alert');
  assert.ok(cell);
  assert.equal(cell.getAttribute('title'), '顧關表有 1 筆未結案客訴');
  assert.equal(cell.querySelector('.bze-chk-alert').textContent, '有客訴');
  let cb = cell.querySelector('input[data-bze-field="noComplaint"]');
  assert.equal(cb.getAttribute('data-bze-hits'), '1');
  cb.checked = true;
  cb.dispatchEvent(new w.Event('change', { bubbles: true }));
  await wait(30);
  assert.equal(asked, 1);
  assert.equal(cb.checked, false);
  assert.equal(ctx.calls.filter((c) => c[0] === 'escrow_handover_set').length, 0);
  answer = true;
  cb = detailRow(root, 'k1').querySelector('input[data-bze-field="noComplaint"]');
  cb.checked = true;
  cb.dispatchEvent(new w.Event('change', { bubbles: true }));
  await wait(40);
  assert.equal(asked, 2);
  assert.equal(ctx.calls.filter((c) => c[0] === 'escrow_handover_set').length, 1);
  assert.ok(detailRow(root, 'k1'));
  assert.equal(detailRow(root, 'k2'), null);
});

test('CSV 與重新讀取按鈕在表頭最後一欄，不在工具列；兩者都可用', async () => {
  const ctx = await boot({ cases: CASES });
  const { root, w } = ctx;
  assert.equal(root.querySelector('.bze-bar [data-bze="csv"]'), null);
  assert.equal(root.querySelector('.bze-bar [data-bze="reload"]'), null);
  const lastTh = Array.from(root.querySelectorAll('thead th')).pop();
  assert.ok(lastTh.classList.contains('bze-th-tools'));
  const csv = lastTh.querySelector('button.bze-btn[data-bze="csv"]');
  const reload = lastTh.querySelector('button.bze-btn[data-bze="reload"]');
  assert.ok(csv && reload);
  assert.equal(csv.textContent, '下載 CSV');
  /* CSV：會建立下載連結 */
  let clicked = 0;
  const orig = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function () { if (this.download) clicked++; };
  csv.click();
  w.HTMLAnchorElement.prototype.click = orig;
  assert.equal(clicked, 1);
  /* 重新讀取：讀取中 disabled／改字／aria-busy，防連點 */
  const before = ctx.calls.filter((c) => c[0] === 'fetch' && c[1].includes('escrow-cases')).length;
  reload.click();
  const r2 = root.querySelector('thead [data-bze="reload"]');
  assert.equal(r2.disabled, true);
  assert.equal(r2.textContent, '讀取中…');
  assert.equal(r2.getAttribute('aria-busy'), 'true');
  r2.click();
  await wait(60);
  assert.equal(ctx.calls.filter((c) => c[0] === 'fetch' && c[1].includes('escrow-cases')).length, before + 1);
  const r3 = root.querySelector('thead [data-bze="reload"]');
  assert.equal(r3.disabled, false);
  assert.equal(r3.textContent, '重新讀取');
  assert.equal(r3.hasAttribute('aria-busy'), false);
});

test('無資料時沒有表格：兩個按鈕顯示在空清單訊息旁且可用', async () => {
  const ctx = await boot({ cases: [] });
  const { root } = ctx;
  assert.equal(root.querySelector('table'), null);
  const box = root.querySelector('.bze-empty');
  assert.ok(box);
  assert.match(box.querySelector('.bze-note').textContent, /這個範圍沒有案件（無資料）/);
  assert.ok(box.querySelector('[data-bze="csv"]'));
  const reload = box.querySelector('[data-bze="reload"]');
  assert.ok(reload);
  const before = ctx.calls.filter((c) => c[0] === 'fetch' && c[1].includes('escrow-cases')).length;
  reload.click();
  assert.equal(root.querySelector('[data-bze="reload"]').disabled, true);
  await wait(60);
  assert.equal(ctx.calls.filter((c) => c[0] === 'fetch' && c[1].includes('escrow-cases')).length, before + 1);
  assert.equal(root.querySelector('.bze-empty [data-bze="reload"]').disabled, false);
  assert.match(root.textContent, /已重新讀取/);
});

test('權限：自己的案件主列與展開區都可勾；判斷式仍套用到兩處（can → disabled）', async () => {
  const { root } = await boot({ cases: CASES });
  toggleBtn(root, 'k1').click();
  toggleBtn(root, 'k2').click();
  const all = Array.from(root.querySelectorAll('input[data-bze-case]'));
  assert.equal(all.length, 12);
  assert.ok(all.every((i) => !i.disabled));
  /* 主列 confirm 與展開區共用同一個產生函式，can 為 false 時一律加 disabled */
  assert.match(JS, /function chkInput\(c, f, k, can, hits\)[\s\S]*?\(can \? '' : ' disabled'\)/);
  assert.match(JS, /chkInput\(c, CONFIRM, k, can, 0\)/);
  assert.match(JS, /chkInput\(c, f, k, can, hits\)/);
});

test('CSS：展開區可換行、表格可橫向捲動、列印隱藏按鈕；快取字串', () => {
  const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
  assert.match(css, /\.bze-detail-grid \{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.bze-scroll \{[^}]*overflow-x: auto/);
  assert.match(css, /\.bze-addr-btn \{[^}]*cursor: pointer/);
  assert.match(css, /@media print \{[^@]*\.bze-tools \{ display: none; \}/);
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /js\/biz-escrow-handover\.js\?v=20261218-expand4-admin1"/);
  assert.match(html, /css\/biz-case-transfer\.css\?v=20261218-expand4-guide2-admin1"/);
  assert.doesNotMatch(html, /20261218-expand[123]/);
});

/* ---------- 2026-12-18 追加：未勾選欄、收緊版面、點地址檢查 ---------- */
const leftOf = (root, key) => mainRow(root, key).querySelector('.bze-leftcell').textContent;
async function check(ctx, input, value) {
  input.checked = value;
  input.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
  await wait(40);
}

test('未勾選欄：表頭 title 說明只算展開區 5 項（不含客服已確認完成）；confirm 已勾但展開區缺項仍計入', async () => {
  const items = [{ caseKey: 'k1', manager: '處長丁', group: true, apply: true, arrears: false, subsidy300: false, noComplaint: false, confirm: true }];
  const { root } = await boot({ cases: CASES, items });
  const th = Array.from(root.querySelectorAll('thead th')).find((t) => t.textContent.trim() === '未勾選');
  assert.ok(th.classList.contains('bze-th-left'));
  assert.equal(th.getAttribute('title'), '展開區 5 項檢核中尚未勾選的數量（不含客服已確認完成）');
  assert.equal(leftOf(root, 'k1'), '缺 3 項', '展開區勾了 group／apply，confirm 不算');
  assert.ok(!mainRow(root, 'k1').classList.contains('bze-done'), 'confirm 已勾但展開區缺項 → 不是完成底色');
  toggleBtn(root, 'k1').click();
  assert.match(detailRow(root, 'k1').querySelector('.bze-detail-status').textContent, /狀態：缺 3 項/);
  assert.equal(leftOf(root, 'k2'), '缺 5 項');
  assert.ok(mainRow(root, 'k2').querySelector('.bze-leftcell .bze-tag:not(.bze-tag--ok)'));
});

test('未勾選欄：主列與展開區勾選／取消後即時更新，0 項顯示綠色「全數完成」', async () => {
  /* 模擬資料庫：累積每筆的勾選狀態，回傳完整一列（同正式函式） */
  const db = {};
  const setReply = (a) => {
    db[a.p_case_key] = Object.assign({ caseKey: a.p_case_key, manager: a.p_manager, group: false, apply: false, arrears: false, subsidy300: false, noComplaint: false, confirm: false }, db[a.p_case_key] || {}, { [a.p_field]: a.p_value });
    return { ok: true, item: Object.assign({}, db[a.p_case_key]) };
  };
  const ctx = await boot({ cases: CASES, setReply });
  const { root } = ctx;
  assert.equal(leftOf(root, 'k2'), '缺 5 項');
  /* 主列 confirm：不計入缺幾項，數字不變 */
  await check(ctx, mainRow(root, 'k2').querySelector('input[data-bze-field="confirm"]'), true);
  assert.equal(leftOf(root, 'k2'), '缺 5 項');
  /* 展開區其餘 5 項 */
  toggleBtn(root, 'k2').click();
  for (const f of INNER) await check(ctx, detailRow(root, 'k2').querySelector('input[data-bze-field="' + f + '"]'), true);
  const tag = mainRow(root, 'k2').querySelector('.bze-leftcell .bze-tag');
  assert.equal(tag.textContent, '全數完成');
  assert.ok(tag.classList.contains('bze-tag--ok'));
  assert.match(detailRow(root, 'k2').querySelector('.bze-detail-status').textContent, /可移交/, '展開區狀態保留');
  /* 取消一項 → 回到缺 1 項 */
  await check(ctx, detailRow(root, 'k2').querySelector('input[data-bze-field="arrears"]'), false);
  assert.equal(leftOf(root, 'k2'), '缺 1 項');
  assert.match(detailRow(root, 'k2').querySelector('.bze-detail-status').textContent, /缺 1 項/, '與展開區狀態一致');
  assert.equal(leftOf(root, 'k1'), '缺 5 項', '其他列不受影響');
});

test('未勾選欄：資料庫缺 c_no_complaint 時只算 4 項（不含客服已確認完成）', async () => {
  const items = [
    { caseKey: 'k1', manager: '處長丁', group: true, apply: true, arrears: true, subsidy300: true, confirm: false },
    { caseKey: 'k2', manager: '處長丁', group: true, confirm: true }
  ];
  const { root } = await boot({ cases: CASES, items });
  assert.equal(mainRow(root, 'k1').querySelector('.bze-leftcell .bze-tag--ok').textContent, '全數完成', '4 項全勾、confirm 未勾 → 全數完成');
  assert.ok(mainRow(root, 'k1').classList.contains('bze-done'));
  assert.equal(leftOf(root, 'k2'), '缺 3 項', 'confirm 已勾不抵缺項');
  const th = root.querySelector('thead th.bze-th-left');
  assert.equal(th.getAttribute('title'), '展開區 4 項檢核中尚未勾選的數量（不含客服已確認完成）');
  assert.match(root.querySelector('.bze-stats').textContent, /四項都勾完，可移交/);
  toggleBtn(root, 'k1').click();
  assert.match(detailRow(root, 'k1').querySelector('.bze-detail-status').textContent, /可移交/);
});

test('點地址（模擬 pointerdown／mousedown／focus／mouseup／click）：第 5 列插入展開列、再點收合、點箭頭也可，無錯誤', async () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ caseKey: 'm' + i, manager: '處長丁', office: '桃一處', kind: '包租', address: '桃園市桃園區某路' + (i + 1) + '號', landlordName: 'A', tenantName: 'B', leaseStart: '2026-01-01', leaseEnd: '2027-01-01' }));
  const ctx = await boot({ cases: many });
  const { root, w } = ctx;
  const errors = [];
  w.addEventListener('error', (e) => errors.push(e.message));
  const realClick = (el, target) => {
    const t = target || el;
    for (const type of ['pointerdown', 'mousedown']) t.dispatchEvent(new w.MouseEvent(type, { bubbles: true }));
    el.focus();
    for (const type of ['pointerup', 'mouseup', 'click']) t.dispatchEvent(new w.MouseEvent(type, { bubbles: true }));
  };
  const btn = () => toggleBtn(root, 'm4');
  assert.equal(mainRow(root, 'm4'), root.querySelectorAll('tr.bze-row')[4], '第 5 列');
  realClick(btn());
  assert.ok(detailRow(root, 'm4'), '點一下就插入展開列');
  assert.equal(mainRow(root, 'm4').nextElementSibling, detailRow(root, 'm4'));
  assert.equal(detailRow(root, 'm4').hasAttribute('hidden'), false);
  assert.equal(detailRow(root, 'm4').querySelector('td').getAttribute('colspan'), String(root.querySelectorAll('thead th').length));
  assert.equal(w.document.activeElement, btn(), '焦點留在地址按鈕（截圖的外框即此）');
  realClick(btn(), btn().querySelector('.bze-caret'));
  assert.equal(detailRow(root, 'm4'), null, '再點（點在箭頭上）收合');
  assert.equal(w.document.activeElement, btn(), '收合後焦點仍在按鈕 → 有外框但沒有展開列＝點了兩次');
  realClick(btn());
  assert.ok(detailRow(root, 'm4'));
  assert.deepEqual(errors, []);
  /* CSS 沒有任何隱藏展開列的規則 */
  const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
  assert.doesNotMatch(css, /\.bze-detail[^{]*\{[^}]*(display:\s*none|visibility:\s*hidden)/);
  assert.doesNotMatch(css, /\[hidden\]/);
});

test('CSS 收緊：min-width 降到 40rem、地址／名字／契約期間可換行、表頭按鈕直向堆疊、確認欄縮窄', () => {
  const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
  const block = css.slice(css.indexOf('expand2'));
  assert.ok(css.indexOf('expand2') > 0);
  assert.match(block, /\.bze-table \{ min-width: 40rem;/);
  /* 最後生效的 min-width 是 40rem（後面沒有更大的覆蓋） */
  const mins = Array.from(css.matchAll(/\.bze-table \{[^}]*min-width: ([\d.]+)rem/g)).map((m) => Number(m[1]));
  assert.equal(mins[mins.length - 1], 40);
  assert.match(block, /\.bze-table th \{ padding: \.3rem \.28rem; \}/);
  assert.match(block, /\.bze-addr \{[^}]*max-width: 16rem;[^}]*white-space: normal/);
  assert.match(css, /\.bze-addr-btn \{[^}]*white-space: normal/);
  assert.doesNotMatch(css, /\.bze-addr-btn \{[^}]*nowrap/);
  assert.match(block, /\.bze-lease \{[^}]*white-space: normal/);
  assert.match(block, /\.bze-name \{[^}]*white-space: normal/);
  assert.match(block, /\.bze-th-chk \{ width: 4rem;/);
  assert.match(css, /\.bze-th-tools \.bze-tools \{ flex-direction: column;/);
  assert.match(block, /\.bze-leftcell \{[^}]*white-space: nowrap/);
  /* 契約期間在「～」後可換行 */
  assert.match(JS, /～<\/span><wbr>/);
});

test('契約期間儲存格：起訖日各自不斷行，中間可換行', async () => {
  const { root } = await boot({ cases: CASES });
  const td = mainRow(root, 'k1').querySelector('td.bze-lease');
  assert.ok(td);
  assert.ok(!td.classList.contains('bze-nowrap'));
  assert.equal(td.querySelectorAll('span.bze-nowrap').length, 2);
  assert.ok(td.querySelector('wbr'));
  assert.equal(td.textContent.replace(/\s+/g, ' ').trim(), '115/01/01 ～ 116/01/01');
});

/* ---------- 2026-12-18 expand3：客服已確認完成不計入缺幾項、停用的「轉客服」、篩選列不切邊 ---------- */
const ALL_INNER = { group: true, apply: true, arrears: true, subsidy300: true, noComplaint: true };

test('expand3：confirm 未勾但展開區 5 項全勾 → 主列「全數完成」、完成底色、展開區「可移交」、統計五項、CSV 可移交', async () => {
  const items = [Object.assign({ caseKey: 'k1', manager: '處長丁', confirm: false }, ALL_INNER)];
  const { root, w } = await boot({ cases: CASES, items });
  const tag = mainRow(root, 'k1').querySelector('.bze-leftcell .bze-tag');
  assert.equal(tag.textContent, '全數完成');
  assert.ok(tag.classList.contains('bze-tag--ok'));
  assert.ok(mainRow(root, 'k1').classList.contains('bze-done'));
  assert.equal(mainRow(root, 'k1').querySelector('input[data-bze-field="confirm"]').checked, false);
  toggleBtn(root, 'k1').click();
  assert.match(detailRow(root, 'k1').querySelector('.bze-detail-status').textContent, /狀態：可移交/);
  assert.ok(detailRow(root, 'k1').classList.contains('bze-done'));
  const stats = root.querySelector('.bze-stats').textContent;
  assert.match(stats, /1五項都勾完，可移交/);
  assert.match(stats, /1還有未勾/);
  assert.doesNotMatch(stats, /六項/);
  /* CSV 狀態欄 */
  let blobText = null;
  const OrigBlob = w.Blob;
  w.Blob = function (parts) { blobText = parts.join(''); return new OrigBlob(parts); };
  const orig = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function () {};
  root.querySelector('[data-bze="csv"]').click();
  w.HTMLAnchorElement.prototype.click = orig;
  w.Blob = OrigBlob;
  const lines = blobText.replace(/^﻿/, '').split('\r\n');
  assert.match(lines[1], /"可移交"/, 'k1：confirm 未勾仍可移交');
  assert.match(lines[2], /"缺 5 項"/, 'k2：只算 5 項');
});

test('expand3：「只看還有未勾的」只看展開區檢核項', async () => {
  const items = [
    Object.assign({ caseKey: 'k1', manager: '處長丁', confirm: false }, ALL_INNER),
    { caseKey: 'k2', manager: '處長丁', group: true, apply: true, arrears: true, subsidy300: true, noComplaint: false, confirm: true }
  ];
  const { root, w } = await boot({ cases: CASES, items });
  const open = root.querySelector('[data-bze-open]');
  open.checked = true;
  open.dispatchEvent(new w.Event('change', { bubbles: true }));
  const keys = Array.from(root.querySelectorAll('[data-bze-toggle]')).map((b) => b.getAttribute('data-bze-toggle'));
  assert.deepEqual(keys, ['k2'], 'k1 展開區全勾（confirm 未勾）被濾掉；k2 confirm 已勾但缺無客訴仍顯示');
  assert.equal(leftOf(root, 'k2'), '缺 1 項');
});

test('expand3→admin1：未全數完成時每列最右側「轉管理員」停用，title 說明缺幾項，沒有串接動作', async () => {
  const ctx = await boot({ cases: CASES });
  const { root } = ctx;
  const rows = Array.from(root.querySelectorAll('tr.bze-row'));
  assert.equal(rows.length, 2);
  for (const r of rows) {
    const cell = r.lastElementChild;
    assert.ok(cell.classList.contains('bze-tools-cell'));
    const b = cell.querySelector('button');
    assert.ok(b);
    assert.equal(b.textContent, '轉管理員');
    assert.equal(b.getAttribute('type'), 'button');
    assert.ok(b.classList.contains('bze-btn') && b.classList.contains('bze-cs-btn'));
    assert.equal(b.disabled, true);
    assert.equal(b.getAttribute('aria-disabled'), 'true');
    assert.equal(b.getAttribute('title'), '尚有 5 項未勾選，全數完成後才能轉管理員');
    assert.equal(b.hasAttribute('data-bze'), false, '沒有串接任何動作');
  }
  const lastTh = Array.from(root.querySelectorAll('thead th')).pop();
  assert.ok(lastTh.classList.contains('bze-th-tools'), '表頭按鈕欄就是這一欄');
  const before = ctx.calls.length;
  rows[0].querySelector('.bze-cs-btn').click();
  await wait(20);
  assert.equal(ctx.calls.length, before, '點了也不會發請求');
  toggleBtn(root, 'k1').click();
  assert.equal(detailRow(root, 'k1').querySelector('.bze-cs-btn'), null, '展開列不放按鈕');
});

test('expand3 CSS：「轉客服」停用灰階不可點且小（保留 hover title）；篩選列可換行、搜尋框縮小、勾選標籤不換行；快取字串 expand4', () => {
  const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
  const block = css.slice(css.indexOf('expand3'));
  assert.ok(css.indexOf('expand3') > 0);
  assert.match(block, /\.bze-cs-btn \{[^}]*font-size: \.7rem;[^}]*white-space: nowrap/);
  assert.match(block, /\.bze-cs-btn:disabled,[^{]*\{[^}]*color: #94a3b8;[^}]*cursor: not-allowed;[^}]*grayscale/);
  assert.doesNotMatch(css, /pointer-events:\s*none/, '不可吃掉停用按鈕的 hover title');
  assert.match(block, /td\.bze-tools-cell \{[^}]*white-space: nowrap/);
  assert.match(block, /\.bze-bar \{[^}]*flex-wrap: wrap/);
  assert.match(block, /\.bze-bar \.bze-grow \{[^}]*flex: 1 1 9rem;[^}]*min-width: 0/);
  assert.match(block, /\.bze-bar \.bze-grow input\[type=search\] \{[^}]*min-width: 8rem/);
  assert.match(block, /\.bze-bar \.bze-chk \{[^}]*white-space: nowrap/);
  assert.match(css, /@media print \{[^@]*\.bze-cs-btn \{ display: none; \}/);
  const mins = Array.from(css.matchAll(/\.bze-table \{[^}]*min-width: ([\d.]+)rem/g)).map((m) => Number(m[1]));
  assert.equal(mins[mins.length - 1], 40, '表格最小寬度沒有變大');
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /js\/biz-escrow-handover\.js\?v=20261218-expand4/);
  assert.match(html, /css\/biz-case-transfer\.css\?v=20261218-expand4-guide2/);
  assert.doesNotMatch(html, /20261218-expand[23]/);
});

test('expand3：口徑一致——都走 innerFields／innerDoneCount，不改勾選儲存', () => {
  assert.match(JS, /function innerFields\(\)[\s\S]*?f\.key !== 'confirm'/);
  assert.match(JS, /function innerDoneCount\(c\)/);
  assert.match(JS, /state\.onlyOpen && innerLeft\(c\) <= 0/);
  assert.match(JS, /innerLeft\(c\) <= 0 \? '可移交'/);
  assert.doesNotMatch(JS, /doneCount\(c\) === /);
  assert.match(JS, /FIELDS\.forEach\(function \(f\) \{ local\[caseKey\]\[f\.key\] = !!next\[f\.key\]; \}\);/, 'toggle 仍存全部 6 欄');
});

/* ---------- 2026-12-18 expand4 → 2026-12-20 admin1：兩段式（處長轉管理員 → 管理員轉客服）、複選／全選／批次、測試站 p_test、RPC 未套用降級、備註、CSV ---------- */
const STAGE0 = { note: '', transferredToAdminAt: null, transferredToAdminByName: '', adminNotifyStatus: null, adminNotifyError: '', transferredToCsAt: null, transferredToCsByName: '', csNotifyStatus: null, csNotifyError: '' };
const FULL = (key, extra) => Object.assign({ caseKey: key, manager: '處長丁', confirm: false }, STAGE0, ALL_INNER, extra || {});
const AT_ADMIN = { transferredToAdminAt: '2026-12-20T01:00:00Z', transferredToAdminByName: '處長丁', adminNotifyStatus: 'sent' };
const CASES4 = CASES.concat([
  { caseKey: 'k3', manager: '處長丁', office: '桃一處', kind: '包租', address: '桃園市中壢區中正路100號', landlordName: 'A', tenantName: 'B', leaseStart: '2026-03-01', leaseEnd: '2027-03-01' },
  { caseKey: 'k4', manager: '處長丁', office: '桃一處', kind: '包租', address: '桃園市中壢區中正路200號', landlordName: 'A', tenantName: 'B', leaseStart: '2026-04-01', leaseEnd: '2027-04-01' }
]);
/* 管理員（黃怡婷）登入：Worker 回 all、list 回 isAdmin */
const ADMIN_VIEW = { casesExtra: { me: '黃怡婷', all: true, isManager: false, managers: [{ name: '處長丁', office: '桃一處' }] }, listExtra: { me: '黃怡婷', all: true, isAdmin: true } };
const csBtn = (root, key) => mainRow(root, key).querySelector('.bze-tools-cell .bze-cs-btn');
const selBox = (root, key) => mainRow(root, key).querySelector('input[data-bze-sel]');
const batchBtn = (root) => root.querySelector('[data-bze="batch-cs"]');
const batchAdminBtn = (root) => root.querySelector('[data-bze="batch-admin"]');
const rpcCalls = (ctx, name) => ctx.calls.filter((c) => c[0] === name);
const plain = (o) => JSON.parse(JSON.stringify(o));
const stageTag = (root, key) => mainRow(root, key).querySelector('.bze-tools-cell .bze-tag');

test('admin1：未全數完成 → 轉管理員 disabled（title 說明缺幾項）、複選框 disabled、全選 disabled、批次轉管理員 (0) disabled；處長看不到批次轉客服', async () => {
  const items = [{ caseKey: 'k1', manager: '處長丁', group: true, apply: true, arrears: true, subsidy300: true, noComplaint: false, transferredToAdminAt: null, transferredToCsAt: null }];
  const ctx = await boot({ cases: CASES, items, listExtra: { isAdmin: false } });
  const { root } = ctx;
  const b = csBtn(root, 'k1');
  assert.equal(b.disabled, true);
  assert.equal(b.textContent, '轉管理員');
  assert.equal(b.getAttribute('title'), '尚有 1 項未勾選，全數完成後才能轉管理員');
  assert.equal(b.hasAttribute('data-bze'), false);
  assert.equal(csBtn(root, 'k2').getAttribute('title'), '尚有 5 項未勾選，全數完成後才能轉管理員');
  assert.equal(selBox(root, 'k1').disabled, true);
  assert.match(selBox(root, 'k1').getAttribute('title'), /尚有 1 項未勾選/);
  const all = root.querySelector('thead input[data-bze-sel-all]');
  assert.ok(all.closest('th').classList.contains('bze-th-sel'));
  assert.equal(all.disabled, true);
  assert.equal(batchAdminBtn(root).disabled, true);
  assert.equal(batchAdminBtn(root).textContent, '批次轉管理員 (0)');
  assert.ok(batchAdminBtn(root).closest('.bze-sub'), '批次按鈕在表格上方資訊列');
  assert.equal(batchBtn(root), null, '非管理員沒有批次轉客服');
  b.click();
  await wait(20);
  assert.equal(rpcCalls(ctx, 'escrow_handover_transfer_admin').length, 0);
});

test('admin1：處長在可移交案件看到「轉管理員」——確認提示、非正式站帶 p_test: true、完成後「已轉管理員」（台北時間／操作人／通知結果）、沒有轉客服按鈕', async () => {
  const asked = [];
  let answer = false;
  const ctx = await boot({ cases: CASES, items: [FULL('k1')], listExtra: { isAdmin: false }, confirm: (m) => { asked.push(m); return answer; } });
  const { root } = ctx;
  const b = csBtn(root, 'k1');
  assert.equal(b.disabled, false);
  assert.equal(b.getAttribute('data-bze'), 'admin');
  assert.equal(b.textContent, '轉管理員');
  assert.equal(selBox(root, 'k1').disabled, false);
  assert.equal(selBox(root, 'k1').getAttribute('title'), '勾選後可批次轉管理員');
  /* 取消確認 → 不送出 */
  b.click();
  await wait(20);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /確定要將「桃園市桃園區大興西路二段55號4樓之3」轉交管理員（黃怡婷）嗎？/);
  assert.match(asked[0], /轉出後不能重複轉/);
  assert.match(asked[0], /測試站：只記錄狀態，不會發送 LINE 給管理員/);
  assert.equal(rpcCalls(ctx, 'escrow_handover_transfer_admin').length, 0);
  /* 確定 → 呼叫 transfer_admin */
  answer = true;
  csBtn(root, 'k1').click();
  await wait(40);
  const tc = rpcCalls(ctx, 'escrow_handover_transfer_admin');
  assert.equal(tc.length, 1);
  assert.deepEqual(plain(tc[0][1]), { p_token: 'tok-test-123', p_cases: [{ caseKey: 'k1', address: '桃園市桃園區大興西路二段55號4樓之3' }], p_test: true });
  assert.equal(rpcCalls(ctx, 'escrow_handover_transfer_cs').length, 0);
  const cell = mainRow(root, 'k1').querySelector('.bze-tools-cell');
  assert.equal(cell.querySelector('button'), null, '非管理員：已轉管理員只看到標示，沒有轉客服按鈕');
  const tag = cell.querySelector('.bze-tag--admin');
  assert.equal(tag.textContent, '已轉管理員');
  const title = tag.getAttribute('title');
  assert.match(title, /^已轉管理員/);
  assert.match(title, /時間：2026\/12\/20\s*10:05/);
  assert.match(title, /操作人：處長丁/);
  assert.match(title, /通知：測試模式未發送/);
  assert.equal(selBox(root, 'k1').disabled, true, '已轉管理員的複選框停用（非管理員）');
  assert.equal(selBox(root, 'k1').getAttribute('title'), '已轉管理員，等待管理員轉客服');
  assert.match(root.querySelector('.bze-flash').textContent, /已轉管理員 1 件（測試模式未發送）/);
  toggleBtn(root, 'k1').click();
  assert.match(detailRow(root, 'k1').querySelector('.bze-detail-status').textContent, /狀態：已轉管理員/);
  /* 防重複：點徽章不會再送 */
  tag.click();
  await wait(20);
  assert.equal(rpcCalls(ctx, 'escrow_handover_transfer_admin').length, 1);
});

test('admin1：管理員（黃怡婷）在「已轉管理員」案件看到「轉客服」，確認後呼叫 transfer_cs、狀態變「已轉客服」；未轉管理員的可移交案件仍是「轉管理員」', async () => {
  const asked = [];
  const items = [FULL('k1', AT_ADMIN), FULL('k2')];
  const ctx = await boot(Object.assign({ cases: CASES, items, confirm: (m) => { asked.push(m); return true; } }, ADMIN_VIEW));
  const { root } = ctx;
  const cell = mainRow(root, 'k1').querySelector('.bze-tools-cell');
  assert.equal(cell.querySelector('.bze-tag--admin').textContent, '已轉管理員', '管理員也看得到目前階段');
  const b = csBtn(root, 'k1');
  assert.equal(b.textContent, '轉客服');
  assert.equal(b.getAttribute('data-bze'), 'cs');
  assert.equal(b.disabled, false);
  assert.equal(selBox(root, 'k1').getAttribute('title'), '勾選後可批次轉客服');
  assert.equal(csBtn(root, 'k2').textContent, '轉管理員', '同時是處長與管理員：依案件狀態顯示');
  assert.equal(csBtn(root, 'k2').getAttribute('data-bze'), 'admin');
  b.click();
  await wait(40);
  assert.match(asked[0], /確定要將「桃園市桃園區大興西路二段55號4樓之3」轉給客服嗎？/);
  assert.match(asked[0], /測試站：只記錄狀態，不會發送 LINE 給客服/);
  const tc = rpcCalls(ctx, 'escrow_handover_transfer_cs');
  assert.equal(tc.length, 1);
  assert.deepEqual(plain(tc[0][1]), { p_token: 'tok-test-123', p_cases: [{ caseKey: 'k1', address: '桃園市桃園區大興西路二段55號4樓之3' }], p_test: true });
  const tag = mainRow(root, 'k1').querySelector('.bze-tools-cell .bze-tag--cs');
  assert.equal(tag.textContent, '已轉客服');
  assert.match(tag.getAttribute('title'), /^已轉客服\n時間：2026\/12\/18\s*10:05\n操作人：黃怡婷\n通知：測試模式未發送\n\n已轉管理員\n時間：2026\/12\/20\s*09:00\n操作人：處長丁\n通知：LINE 已通知$/);
  assert.equal(mainRow(root, 'k1').querySelector('.bze-tools-cell button'), null);
  assert.match(root.querySelector('.bze-flash').textContent, /已轉客服 1 件（測試模式未發送）/);
  toggleBtn(root, 'k1').click();
  assert.match(detailRow(root, 'k1').querySelector('.bze-detail-status').textContent, /狀態：已轉客服/);
});

test('admin1：isAdmin 判斷——list 回 isAdmin 優先；沒有時以姓名（黃怡婷／簡為倢）判斷；非管理員（邱奕棋）看不到轉客服', async () => {
  const items = [FULL('k1', AT_ADMIN)];
  /* list 明確 isAdmin: false → 即使姓名是黃怡婷也不顯示 */
  let r = (await boot(Object.assign({ cases: CASES, items }, ADMIN_VIEW, { listExtra: { isAdmin: false } }))).root;
  assert.equal(csBtn(r, 'k1'), null);
  assert.equal(stageTag(r, 'k1').textContent, '已轉管理員');
  assert.equal(batchBtn(r), null);
  /* list 沒有 isAdmin（例如本機模式）→ 以 Worker 的 me 判斷 */
  for (const name of ['黃怡婷', '簡為倢']) {
    r = (await boot({ cases: CASES, items, casesExtra: { me: name, all: true, isManager: false, managers: [{ name: '處長丁', office: '桃一處' }] } })).root;
    assert.equal(csBtn(r, 'k1').textContent, '轉客服', name);
    assert.ok(batchBtn(r), name + '：有批次轉客服');
  }
  r = (await boot({ cases: CASES, items, casesExtra: { me: '邱奕棋', all: true, isManager: false, managers: [{ name: '處長丁', office: '桃一處' }] }, listExtra: { isAdmin: false } })).root;
  assert.equal(csBtn(r, 'k1'), null, '邱奕棋：只看到已轉管理員標示');
  assert.equal(stageTag(r, 'k1').textContent, '已轉管理員');
  assert.equal(batchBtn(r), null);
  assert.ok(batchAdminBtn(r), '邱奕棋：仍可批次轉管理員');
});

test('admin1：list 回來就已轉客服 → 徽章顯示 LINE 已通知／客服尚未綁定／推播失敗；客服勾確認完成 → 「客服已確認完成」', async () => {
  const items = [
    FULL('k1', Object.assign({}, AT_ADMIN, { transferredToCsAt: '2026-12-18T01:00:00Z', transferredToCsByName: '簡為倢', csNotifyStatus: 'sent' })),
    FULL('k2', { transferredToCsAt: '2026-12-18T01:00:00Z', transferredToCsByName: '簡為倢', csNotifyStatus: 'not_bound' }),
    FULL('k3', { transferredToCsAt: '2026-12-18T01:00:00Z', transferredToCsByName: '簡為倢', csNotifyStatus: 'failed', csNotifyError: 'LINE 尚未設定' }),
    FULL('k4', Object.assign({}, AT_ADMIN, { transferredToCsAt: '2026-12-18T01:00:00Z', transferredToCsByName: '黃怡婷', csNotifyStatus: 'sent', confirm: true }))
  ];
  const { root } = await boot({ cases: CASES4, items, listExtra: { isAdmin: false } });
  const t = (k) => mainRow(root, k).querySelector('.bze-tag--cs').getAttribute('title');
  assert.match(t('k1'), /時間：2026\/12\/18\s*09:00[\s\S]*操作人：簡為倢[\s\S]*通知：LINE 已通知/);
  assert.match(t('k2'), /通知：客服尚未綁定 LINE/);
  assert.match(t('k3'), /通知：推播失敗：LINE 尚未設定/);
  for (const k of ['k1', 'k2', 'k3']) { assert.equal(selBox(root, k).disabled, true); assert.equal(stageTag(root, k).textContent, '已轉客服'); }
  assert.equal(stageTag(root, 'k4').textContent, '客服已確認完成');
  assert.ok(stageTag(root, 'k4').classList.contains('bze-tag--csdone'));
  assert.equal(selBox(root, 'k4').getAttribute('title'), '客服已確認完成');
  toggleBtn(root, 'k4').click();
  assert.match(detailRow(root, 'k4').querySelector('.bze-detail-status').textContent, /狀態：客服已確認完成/);
});

test('admin1：已轉管理員的通知結果（管理員尚未綁定 LINE／推播失敗）', async () => {
  const items = [FULL('k1', { transferredToAdminAt: '2026-12-20T01:00:00Z', transferredToAdminByName: '處長丁', adminNotifyStatus: 'not_bound', adminNotifyError: '管理員尚未綁定 LINE' }),
    FULL('k2', { transferredToAdminAt: '2026-12-20T01:00:00Z', transferredToAdminByName: '處長丁', adminNotifyStatus: 'failed', adminNotifyError: 'LINE 尚未設定' })];
  const { root } = await boot({ cases: CASES, items, listExtra: { isAdmin: false } });
  assert.match(stageTag(root, 'k1').getAttribute('title'), /通知：管理員尚未綁定 LINE/);
  assert.match(stageTag(root, 'k2').getAttribute('title'), /通知：推播失敗：LINE 尚未設定/);
});

test('admin1：正式站 toolbox.skyfunsystem.com 兩段都帶 p_test: false，確認文字不提測試站', async () => {
  const asked = [];
  const ctx = await boot({ url: 'https://toolbox.skyfunsystem.com/', cases: CASES, items: [FULL('k1')], listExtra: { isAdmin: false }, confirm: (m) => { asked.push(m); return true; } });
  csBtn(ctx.root, 'k1').click();
  await wait(40);
  const tc = rpcCalls(ctx, 'escrow_handover_transfer_admin');
  assert.equal(tc.length, 1);
  assert.equal(tc[0][1].p_test, false);
  assert.doesNotMatch(asked[0], /測試站/);
  assert.match(stageTag(ctx.root, 'k1').getAttribute('title'), /LINE 已通知/);
  const ctx2 = await boot(Object.assign({ url: 'https://toolbox.skyfunsystem.com/', cases: CASES, items: [FULL('k1', AT_ADMIN)], confirm: (m) => { asked.push(m); return true; } }, ADMIN_VIEW));
  csBtn(ctx2.root, 'k1').click();
  await wait(40);
  assert.equal(rpcCalls(ctx2, 'escrow_handover_transfer_cs')[0][1].p_test, false);
  assert.doesNotMatch(asked[1], /測試站/);
});

test('admin1：處長複選——只有可移交且未轉管理員可勾；全選只勾可操作案件；「批次轉管理員 (N)」一次送出、只確認一次', async () => {
  const asked = [];
  const items = [FULL('k1'), FULL('k2'), { caseKey: 'k3', manager: '處長丁', group: true, noComplaint: false, subsidy300: false },
    FULL('k4', AT_ADMIN)];
  const ctx = await boot({ cases: CASES4, items, listExtra: { isAdmin: false }, confirm: (m) => { asked.push(m); return true; } });
  const { root } = ctx;
  assert.equal(selBox(root, 'k1').disabled, false);
  assert.equal(selBox(root, 'k2').disabled, false);
  assert.equal(selBox(root, 'k3').disabled, true, '未全數完成不可勾');
  assert.equal(selBox(root, 'k4').disabled, true, '已轉管理員不可再勾（非管理員）');
  await check(ctx, selBox(root, 'k1'), true);
  assert.equal(selBox(root, 'k1').checked, true);
  assert.equal(batchAdminBtn(root).textContent, '批次轉管理員 (1)');
  assert.equal(batchAdminBtn(root).disabled, false);
  const all = () => root.querySelector('thead input[data-bze-sel-all]');
  assert.equal(all().disabled, false);
  assert.equal(all().checked, false);
  assert.match(all().getAttribute('title'), /全選目前可操作的案件（2 件）/);
  await check(ctx, all(), true);
  assert.equal(all().checked, true);
  assert.deepEqual(Array.from(root.querySelectorAll('input[data-bze-sel]:checked')).map((i) => i.getAttribute('data-bze-sel')), ['k1', 'k2']);
  assert.equal(batchAdminBtn(root).textContent, '批次轉管理員 (2)');
  await check(ctx, all(), false);
  assert.equal(root.querySelectorAll('input[data-bze-sel]:checked').length, 0);
  assert.equal(batchAdminBtn(root).disabled, true);
  await check(ctx, all(), true);
  batchAdminBtn(root).click();
  await wait(40);
  assert.equal(asked.length, 1, '只確認一次');
  assert.match(asked[0], /確定要將勾選的 2 件案件轉交管理員（黃怡婷）嗎？[\s\S]*合併發送一則 LINE 通知給管理員/);
  const tc = rpcCalls(ctx, 'escrow_handover_transfer_admin');
  assert.equal(tc.length, 1, '一次批次呼叫');
  assert.deepEqual(plain(tc[0][1].p_cases).map((x) => x.caseKey), ['k1', 'k2']);
  assert.equal(tc[0][1].p_test, true);
  for (const k of ['k1', 'k2']) assert.equal(stageTag(root, k).textContent, '已轉管理員', k);
  assert.equal(batchAdminBtn(root).textContent, '批次轉管理員 (0)');
  assert.equal(batchAdminBtn(root).disabled, true);
  assert.equal(all().disabled, true, '沒有可轉案件後全選停用');
  assert.match(root.querySelector('.bze-flash').textContent, /已轉管理員 2 件/);
});

test('admin1：管理員同時有可轉管理員與可轉客服 → 兩顆批次按鈕各自計數；全選只勾可操作案件；各自只送對應階段', async () => {
  const asked = [];
  const items = [FULL('k1', AT_ADMIN), FULL('k2', AT_ADMIN), FULL('k3'), FULL('k4', Object.assign({}, AT_ADMIN, { transferredToCsAt: '2026-12-20T03:00:00Z', transferredToCsByName: '黃怡婷', csNotifyStatus: 'sent' }))];
  const ctx = await boot(Object.assign({ cases: CASES4, items, confirm: (m) => { asked.push(m); return true; } }, ADMIN_VIEW));
  const { root } = ctx;
  assert.equal(batchAdminBtn(root).textContent, '批次轉管理員 (0)');
  assert.equal(batchBtn(root).textContent, '批次轉客服 (0)');
  assert.equal(selBox(root, 'k4').disabled, true, '已轉客服不可勾');
  await check(ctx, root.querySelector('thead input[data-bze-sel-all]'), true);
  assert.deepEqual(Array.from(root.querySelectorAll('input[data-bze-sel]:checked')).map((i) => i.getAttribute('data-bze-sel')), ['k1', 'k2', 'k3']);
  assert.equal(batchAdminBtn(root).textContent, '批次轉管理員 (1)');
  assert.equal(batchBtn(root).textContent, '批次轉客服 (2)');
  batchBtn(root).click();
  await wait(40);
  /* 2026-12-28 T-246：轉客服確認文字改為一併說明會通知該地區租管師 */
  assert.match(asked[0], /確定要將勾選的 2 件案件轉給客服嗎？\n會合併發送一則 LINE 通知給客服，並發送 LINE 通知該地區租管師/);
  const cs = rpcCalls(ctx, 'escrow_handover_transfer_cs');
  assert.equal(cs.length, 1);
  assert.deepEqual(plain(cs[0][1].p_cases).map((x) => x.caseKey), ['k1', 'k2']);
  assert.equal(rpcCalls(ctx, 'escrow_handover_transfer_admin').length, 0);
  for (const k of ['k1', 'k2']) assert.equal(stageTag(root, k).textContent, '已轉客服');
  assert.equal(batchBtn(root).textContent, '批次轉客服 (0)');
  assert.equal(batchAdminBtn(root).textContent, '批次轉管理員 (1)', 'k3 仍勾著');
  batchAdminBtn(root).click();
  await wait(40);
  assert.deepEqual(plain(rpcCalls(ctx, 'escrow_handover_transfer_admin')[0][1].p_cases).map((x) => x.caseKey), ['k3']);
  assert.equal(csBtn(root, 'k3').textContent, '轉客服', '管理員自己轉交管理員後，下一步就是轉客服');
});

test('admin1：管理員沒有可轉管理員案件時只顯示「批次轉客服」；目前範圍外有待轉客服案件會提示切換', async () => {
  const items = [FULL('k1', AT_ADMIN)];
  const { root } = await boot({ cases: CASES, items, casesExtra: { me: '簡為倢', all: true, isManager: true, managers: [{ name: '處長丁', office: '桃一處' }, { name: '簡為倢', office: '桃一處' }] }, listExtra: { isAdmin: true } });
  /* 簡為倢也是處長（isManager）→ 預設看「我的案件」，處長丁的 k1 不在範圍 */
  assert.match(root.querySelector('.bze-admin-hint').textContent, /另有 1 件已轉管理員、等待轉客服的案件不在目前範圍/);
  const sel = root.querySelector('[data-bze-who]');
  sel.value = 'all';
  sel.dispatchEvent(new (sel.ownerDocument.defaultView.Event)('change', { bubbles: true }));
  assert.equal(root.querySelector('.bze-admin-hint'), null);
  assert.equal(batchAdminBtn(root), null, '沒有可轉管理員案件 → 只顯示批次轉客服');
  assert.equal(batchBtn(root).textContent, '批次轉客服 (0)');
  assert.equal(csBtn(root, 'k1').textContent, '轉客服');
});

test('admin1：已轉管理員後被取消勾選（缺項）→ 管理員的轉客服停用並說明', async () => {
  const items = [FULL('k1', Object.assign({}, AT_ADMIN, { arrears: false }))];
  const { root } = await boot(Object.assign({ cases: CASES, items }, ADMIN_VIEW));
  const b = csBtn(root, 'k1');
  assert.equal(b.textContent, '轉客服');
  assert.equal(b.disabled, true);
  assert.equal(b.getAttribute('title'), '尚有 1 項未勾選，全數完成後才能轉客服');
  assert.equal(selBox(root, 'k1').disabled, true);
});

test('admin1：資料庫整批拒絕（rejected）→ 顯示原因、不標已轉', async () => {
  const ctx = await boot({ cases: CASES, items: [FULL('k1')], listExtra: { isAdmin: false },
    adminReply: () => ({ ok: false, error: '有 1 件不能轉管理員（未全數完成、沒有權限或已轉過），整批未送出', rejected: [{ caseKey: 'k1', reason: '已轉管理員' }] }) });
  csBtn(ctx.root, 'k1').click();
  await wait(40);
  assert.match(ctx.root.querySelector('.bze-flash').textContent, /沒有轉成功：有 1 件不能轉管理員.*桃園市桃園區大興西路二段55號4樓之3：已轉管理員/);
  assert.equal(mainRow(ctx.root, 'k1').querySelector('.bze-tag--admin'), null);
  assert.equal(csBtn(ctx.root, 'k1').disabled, false);
  const ctx2 = await boot(Object.assign({ cases: CASES, items: [FULL('k1', AT_ADMIN)],
    transferReply: () => ({ ok: false, error: '只有管理員可以轉客服' }) }, ADMIN_VIEW));
  csBtn(ctx2.root, 'k1').click();
  await wait(40);
  assert.match(ctx2.root.querySelector('.bze-flash').textContent, /沒有轉成功：只有管理員可以轉客服/);
  assert.equal(mainRow(ctx2.root, 'k1').querySelector('.bze-tag--cs'), null);
});

test('admin1：RPC 未套用（PGRST202 例外／404 回應）→ 轉管理員、轉客服與備註都降級本機暫存並清楚提示（未發送 LINE）', async () => {
  const missing = (fn) => () => { const e = new Error('Could not find the function public.' + fn + '(p_cases, p_test, p_token) in the schema cache'); e.code = 'PGRST202'; throw e; };
  const items = [{ caseKey: 'k1', manager: '處長丁', group: true, apply: true, arrears: true, subsidy300: true, noComplaint: true, confirm: false }]; /* 舊版 list：沒有 isAdmin／transferredToAdminAt */
  const ctx = await boot({ cases: CASES, items, adminReply: missing('escrow_handover_transfer_admin'), transferReply: missing('escrow_handover_transfer_cs'), noteReply: () => ({ ok: false, error: '404 Not Found' }) });
  const { root, w } = ctx;
  assert.equal(root.querySelector('.bze-cs-local'), null, '還沒暫存任何東西前不顯示');
  csBtn(root, 'k1').click();
  await wait(40);
  assert.equal(rpcCalls(ctx, 'escrow_handover_transfer_admin').length, 1, '先試 RPC');
  assert.match(root.querySelector('.bze-cs-local').textContent, /資料庫尚未套用轉管理員／轉客服／備註更新，目前僅暫存於本機（未發送 LINE 通知）/);
  const tag = mainRow(root, 'k1').querySelector('.bze-tag--admin');
  assert.ok(tag);
  assert.match(tag.getAttribute('title'), /操作人：處長丁[\s\S]*通知：僅本機暫存，未發送 LINE 通知/);
  let saved = JSON.parse(w.localStorage.getItem('bze-local-cs-v1'));
  assert.equal(saved.k1.adminNotifyStatus, 'local');
  assert.ok(saved.k1.transferredToAdminAt);
  assert.equal(saved.k1.transferredToCsAt, undefined);
  /* 備註：回 404 → 也走本機 */
  toggleBtn(root, 'k2').click();
  const inp = detailRow(root, 'k2').querySelector('[data-bze-note]');
  inp.value = '此案件有代理人（王小明）';
  inp.dispatchEvent(new w.Event('input', { bubbles: true }));
  detailRow(root, 'k2').querySelector('[data-bze-note-save]').click();
  await wait(40);
  assert.equal(JSON.parse(w.localStorage.getItem('bze-local-cs-v1')).k2.note, '此案件有代理人（王小明）');
  assert.match(detailRow(root, 'k2').querySelector('.bze-note-msg').textContent, /已暫存於本機/);
  assert.equal(mainRow(root, 'k2').querySelector('.bze-tag--note').getAttribute('title'), '備註：此案件有代理人（王小明）');
  const nBefore = rpcCalls(ctx, 'escrow_handover_set_note').length;
  const inp2 = detailRow(root, 'k2').querySelector('[data-bze-note]');
  inp2.value = '改了';
  inp2.dispatchEvent(new w.Event('focusout', { bubbles: true }));
  await wait(20);
  assert.equal(rpcCalls(ctx, 'escrow_handover_set_note').length, nBefore, '之後同一個工作階段直接走本機');
  assert.equal(JSON.parse(w.localStorage.getItem('bze-local-cs-v1')).k2.note, '改了');

  /* 管理員在同一台電腦（本機模式、以姓名判斷管理員）→ 本機標記的已轉管理員可再本機轉客服，不打 RPC */
  const ctx2 = await boot({ cases: CASES, items, casesExtra: { me: '黃怡婷', all: true, isManager: false, managers: [{ name: '處長丁', office: '桃一處' }] },
    seedLocal: { 'bze-local-cs-v1': saved }, transferReply: missing('escrow_handover_transfer_cs') });
  const b2 = csBtn(ctx2.root, 'k1');
  assert.equal(b2.textContent, '轉客服');
  b2.click();
  await wait(40);
  assert.equal(rpcCalls(ctx2, 'escrow_handover_transfer_cs').length, 0, '本機標記的已轉管理員 → 直接本機轉客服');
  saved = JSON.parse(ctx2.w.localStorage.getItem('bze-local-cs-v1'));
  assert.equal(saved.k1.csNotifyStatus, 'local');
  assert.equal(saved.k1.transferredToCsByName, '黃怡婷');
  assert.equal(stageTag(ctx2.root, 'k1').textContent, '已轉客服');
  assert.match(stageTag(ctx2.root, 'k1').getAttribute('title'), /通知：僅本機暫存，未發送 LINE 通知/);
  assert.match(ctx2.root.querySelector('.bze-flash').textContent, /已標記 1 件已轉客服/);
});

test('admin1：重新開啟時（資料庫仍未套用）讀回本機暫存的轉管理員／轉客服與備註並提示；資料庫已套用就不疊本機資料', async () => {
  const items = [{ caseKey: 'k1', manager: '處長丁', group: true, apply: true, arrears: true, subsidy300: true, noComplaint: true, confirm: false }];
  const seedLocal = { 'bze-local-cs-v1': {
    k1: { transferredToAdminAt: '2026-12-20T03:00:00Z', transferredToAdminByName: '處長丁', adminNotifyStatus: 'local', adminNotifyError: '' },
    k2: { note: '房東出國', transferredToCsAt: '2026-12-18T03:00:00Z', transferredToCsByName: '處長丁', csNotifyStatus: 'local', csNotifyError: '' } } };
  const { root } = await boot({ cases: CASES, items, seedLocal });
  assert.ok(root.querySelector('.bze-cs-local'));
  assert.match(mainRow(root, 'k1').querySelector('.bze-tag--admin').getAttribute('title'), /2026\/12\/20\s*11:00/);
  assert.match(mainRow(root, 'k2').querySelector('.bze-tag--cs').getAttribute('title'), /2026\/12\/18\s*11:00/);
  assert.equal(mainRow(root, 'k2').querySelector('.bze-tag--note').getAttribute('title'), '備註：房東出國');
  /* 已套用：list 有 isAdmin → 不疊本機（即使所有紀錄都還沒轉） */
  const { root: r2 } = await boot({ cases: CASES, items: [FULL('k1')], seedLocal, listExtra: { isAdmin: false } });
  assert.equal(r2.querySelector('.bze-cs-local'), null);
  assert.equal(mainRow(r2, 'k1').querySelector('.bze-tag--admin'), null);
  assert.equal(csBtn(r2, 'k1').textContent, '轉管理員');
  assert.equal(mainRow(r2, 'k2').querySelector('.bze-tag--note'), null);
  /* 已套用但沒有任何紀錄：list 仍回 isAdmin → 不算本機模式 */
  const { root: r3 } = await boot({ cases: CASES, items: [], seedLocal, listExtra: { isAdmin: false } });
  assert.equal(r3.querySelector('.bze-cs-local'), null);
});

test('expand4：展開區「備註」——placeholder／maxlength、儲存備註按鈕、失焦有變動才存、主列「註」徽章', async () => {
  const ctx = await boot({ cases: CASES, items: [FULL('k1', { note: '  ' }), FULL('k2', { note: '房東要求先電話聯絡' })] });
  const { root, w } = ctx;
  assert.equal(mainRow(root, 'k1').querySelector('.bze-tag--note'), null, '只有空白不算有備註');
  const t2 = mainRow(root, 'k2').querySelector('.bze-addr .bze-tag--note');
  assert.equal(t2.textContent, '註');
  assert.equal(t2.getAttribute('title'), '備註：房東要求先電話聯絡');
  assert.equal(toggleBtn(root, 'k2').contains(t2), false, '徽章在地址按鈕旁（按鈕外）');
  assert.equal(root.querySelector('[data-bze-note]'), null, '收合時不顯示備註欄');
  toggleBtn(root, 'k1').click();
  const d = detailRow(root, 'k1');
  const grid = d.querySelector('.bze-detail-grid');
  const row = d.querySelector('.bze-note-row');
  assert.ok(row && (grid.compareDocumentPosition(row) & w.Node.DOCUMENT_POSITION_FOLLOWING), '在檢核勾選區下方');
  assert.match(row.textContent, /備註/);
  const inp = row.querySelector('input.bze-note-input');
  assert.equal(inp.getAttribute('type'), 'text');
  assert.equal(inp.getAttribute('data-bze-note'), 'k1');
  assert.equal(inp.getAttribute('placeholder'), '此案件有代理人');
  assert.equal(inp.getAttribute('maxlength'), '500');
  assert.equal(inp.disabled, false);
  const save = row.querySelector('button[data-bze-note-save="k1"]');
  assert.equal(save.textContent, '儲存備註');
  /* 按鈕存檔（前後空白去掉） */
  inp.value = '  此案件有代理人  ';
  inp.dispatchEvent(new w.Event('input', { bubbles: true }));
  save.click();
  await wait(40);
  const nc = rpcCalls(ctx, 'escrow_handover_set_note');
  assert.equal(nc.length, 1);
  assert.deepEqual(plain(nc[0][1]), { p_token: 'tok-test-123', p_case_key: 'k1', p_manager: '處長丁', p_note: '此案件有代理人' });
  assert.equal(detailRow(root, 'k1').querySelector('.bze-note-msg').textContent, '已儲存');
  assert.equal(mainRow(root, 'k1').querySelector('.bze-tag--note').getAttribute('title'), '備註：此案件有代理人');
  /* 失焦沒變動 → 不存 */
  detailRow(root, 'k1').querySelector('[data-bze-note]').dispatchEvent(new w.Event('focusout', { bubbles: true }));
  await wait(20);
  assert.equal(rpcCalls(ctx, 'escrow_handover_set_note').length, 1);
  /* 失焦有變動 → 自動存 */
  const inp2 = detailRow(root, 'k1').querySelector('[data-bze-note]');
  inp2.value = '代理人：王小明';
  inp2.dispatchEvent(new w.Event('focusout', { bubbles: true }));
  await wait(40);
  assert.equal(rpcCalls(ctx, 'escrow_handover_set_note').length, 2);
  assert.equal(rpcCalls(ctx, 'escrow_handover_set_note')[1][1].p_note, '代理人：王小明');
  assert.equal(detailRow(root, 'k1').querySelector('.bze-note-msg').textContent, '已儲存');
  /* 清空 → 主列徽章消失 */
  const inp3 = detailRow(root, 'k1').querySelector('[data-bze-note]');
  inp3.value = '';
  inp3.dispatchEvent(new w.Event('focusout', { bubbles: true }));
  await wait(40);
  assert.equal(mainRow(root, 'k1').querySelector('.bze-tag--note'), null);
  /* 無權限時輸入框與按鈕 disabled（與勾選共用 can 判斷） */
  assert.match(JS, /function noteRowHtml\(c, k, can\)[\s\S]*?\(can \? '' : ' disabled title="只能填寫自己名下案件的備註"'\)[\s\S]*?\(can && !busy \? '' : ' disabled'\)/);
});

test('expand4：備註儲存失敗顯示錯誤訊息；輸入中重畫保留草稿', async () => {
  const ctx = await boot({ cases: CASES, items: [FULL('k1')], noteReply: () => ({ ok: false, error: '只能填寫自己名下案件的備註' }) });
  const { root, w } = ctx;
  toggleBtn(root, 'k1').click();
  const inp = detailRow(root, 'k1').querySelector('[data-bze-note]');
  inp.value = '草稿';
  inp.dispatchEvent(new w.Event('input', { bubbles: true }));
  toggleBtn(root, 'k2').click(); /* 觸發重畫 */
  assert.equal(detailRow(root, 'k1').querySelector('[data-bze-note]').value, '草稿');
  detailRow(root, 'k1').querySelector('[data-bze-note-save]').click();
  await wait(40);
  const msg = detailRow(root, 'k1').querySelector('.bze-note-msg');
  assert.ok(msg.classList.contains('bze-note-msg--err'));
  assert.equal(msg.textContent, '沒有存成功：只能填寫自己名下案件的備註');
  assert.equal(mainRow(root, 'k1').querySelector('.bze-tag--note'), null);
});

test('admin1：CSV 有「備註」「轉管理員狀態／時間／操作人」「轉客服狀態／時間／操作人」', async () => {
  const items = [FULL('k1', Object.assign({ note: '有代理人' }, AT_ADMIN, { transferredToCsAt: '2026-12-20T02:05:00Z', transferredToCsByName: '黃怡婷', csNotifyStatus: 'sent' }))];
  const { root, w } = await boot({ cases: CASES4, items: items.concat([FULL('k3', { transferredToAdminAt: '2026-12-20T03:00:00Z', transferredToAdminByName: '處長丁', adminNotifyStatus: 'test_mode' })]), listExtra: { isAdmin: false } });
  let blobText = null;
  const OrigBlob = w.Blob;
  w.Blob = function (parts) { blobText = parts.join(''); return new OrigBlob(parts); };
  const orig = w.HTMLAnchorElement.prototype.click;
  w.HTMLAnchorElement.prototype.click = function () {};
  root.querySelector('[data-bze="csv"]').click();
  w.HTMLAnchorElement.prototype.click = orig;
  w.Blob = OrigBlob;
  const lines = blobText.slice(1).split('\r\n');
  assert.match(lines[0], /"備註","轉管理員狀態","轉管理員時間","轉管理員操作人","轉客服狀態","轉客服時間","轉客服操作人"$/);
  const row = (addr) => lines.find((l) => l.includes(addr));
  assert.match(row('55號4樓之3'), /"有代理人","已轉管理員（LINE 已通知）","2026\/12\/20\s*09:00","處長丁","已轉客服（LINE 已通知）","2026\/12\/20\s*10:05","黃怡婷"$/);
  assert.match(row('中正路100號'), /"","已轉管理員（測試模式未發送）","2026\/12\/20\s*11:00","處長丁","未轉客服","",""$/);
  assert.match(row('55號5樓'), /"","未轉管理員","","","未轉客服","",""$/);
});

test('expand4 CSS：複選框欄窄、批次按鈕與備註列可換行、表格最小寬度不變；快取字串 expand4', () => {
  const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
  const block = css.slice(css.indexOf('expand4'));
  assert.ok(css.indexOf('expand4') > 0);
  assert.match(block, /th\.bze-th-sel,\s*[^{]*td\.bze-selcell \{[^}]*width: 1\.5rem/);
  assert.match(block, /\.bze-subbar \{[^}]*flex-wrap: wrap/);
  assert.match(block, /\.bze-batch-btn \{[^}]*white-space: nowrap/);
  assert.match(block, /\.bze-note-row \{[^}]*flex-wrap: wrap/);
  assert.match(block, /\.bze-note-input \{[^}]*min-width: 0;[^}]*max-width: 32rem/);
  assert.match(block, /\.bze-tag--cs \{/);
  assert.match(block, /\.bze-tag--note \{/);
  assert.doesNotMatch(css, /pointer-events:\s*none/);
  const mins = Array.from(css.matchAll(/\.bze-table \{[^}]*min-width: ([\d.]+)rem/g)).map((m) => Number(m[1]));
  assert.equal(mins[mins.length - 1], 40, '加了複選框欄，表格最小寬度仍是 40rem');
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /css\/biz-case-transfer\.css\?v=20261218-expand4-guide2/);
  assert.match(html, /js\/biz-escrow-handover\.js\?v=20261218-expand4/);
});

test('expand4 SQL：待套用檔齊全，transfer_cs 檢核／防重複／彙整通知／測試模式，rollback 可重複執行', () => {
  const dir = path.join(WT, 'supabase/pending-transfer-handover-notify-20261218');
  const apply = fs.readFileSync(path.join(dir, 'apply.sql'), 'utf8');
  const rb = fs.readFileSync(path.join(dir, 'rollback.sql'), 'utf8');
  assert.ok(fs.existsSync(path.join(dir, 'README.md')));
  for (const col of ["note text not null default ''", 'transferred_to_cs_at timestamptz', 'transferred_to_cs_by uuid references public.toolbox_accounts(id) on delete set null',
    "transferred_to_cs_by_name text not null default ''", 'cs_notify_status text', "cs_notify_error text not null default ''"]) {
    assert.ok(apply.includes('add column if not exists ' + col), col);
  }
  assert.match(apply, /cs_notify_status is null or cs_notify_status in \('sent', 'not_bound', 'failed', 'test_mode'\)/);
  assert.match(apply, /FUNCTION public\.escrow_handover_set_note\(p_token text, p_case_key text, p_manager text, p_note text\)/);
  assert.match(apply, /FUNCTION public\.escrow_handover_transfer_cs\(p_token text, p_cases jsonb, p_test boolean default false\)/);
  assert.match(apply, /c_group and v_row\.c_apply and v_row\.c_arrears and v_row\.c_subsidy300 and v_row\.c_no_complaint/);
  assert.match(apply, /for update/);
  assert.match(apply, /v_row\.transferred_to_cs_at is not null/);
  assert.match(apply, /'rejected', v_rejected/);
  assert.match(apply, /team = '客服部' and a\.status = 'active'/);
  assert.match(apply, /【星鴻工具箱｜代管案件移轉通知】/);
  assert.match(apply, /…等共 ' \|\| v_n \|\| ' 件/);
  assert.match(apply, /if v_test then[\s\S]*?v_status := 'test_mode';[\s\S]*?else[\s\S]*?fin_report_push_accounts\(v_cs_uids, v_msg\)/);
  assert.match(apply, /exception when others/);
  for (const k of ['note', 'transferredToCsAt', 'transferredToCsBy', 'transferredToCsByName', 'csNotifyStatus', 'csNotifyError']) {
    assert.ok((apply.match(new RegExp("'" + k + "'", 'g')) || []).length >= 4, k + '：list／set／set_note／transfer_cs 都要回');
  }
  assert.match(apply, /grant execute on function public\.escrow_handover_transfer_cs\(text, jsonb, boolean\) to anon, authenticated/);
  assert.match(apply, /grant execute on function public\.escrow_handover_set_note\(text, text, text, text\) to anon, authenticated/);
  assert.match(rb, /drop function if exists public\.escrow_handover_transfer_cs\(text, jsonb, boolean\)/);
  assert.match(rb, /drop function if exists public\.escrow_handover_set_note\(text, text, text, text\)/);
  assert.match(rb, /drop constraint if exists escrow_handover_checks_cs_notify_status_check/);
  for (const col of ['note', 'transferred_to_cs_at', 'transferred_to_cs_by', 'transferred_to_cs_by_name', 'cs_notify_status', 'cs_notify_error']) {
    assert.match(rb, new RegExp('drop column if exists ' + col + ';'));
  }
  assert.doesNotMatch(rb, /transferredToCsAt/, 'rollback 的 list／set 是 12/17 版');
});
