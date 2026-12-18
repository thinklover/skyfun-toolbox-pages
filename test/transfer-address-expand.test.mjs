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
  const dom = new JSDOM('<!doctype html><div id="page-biz-mgr-case-transfer"><div id="bze-root"></div></div>', { runScripts: 'outside-only', url: 'https://skyfun-toolbox-preview.pages.dev/' });
  const w = dom.window;
  const calls = [];
  w.skyfunAuth = {
    getToken: () => 'tok-test-123',
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'escrow_handover_list') return { ok: true, items: o.items || [{ caseKey: 'x', manager: '處長丁', noComplaint: false, subsidy300: false }] };
      if (name === 'escrow_handover_set') {
        if (o.setReply) return o.setReply(args);
        return { ok: true, item: Object.assign({ caseKey: args.p_case_key, manager: args.p_manager, noComplaint: false, subsidy300: false }, { [args.p_field]: args.p_value }) };
      }
      return null;
    }
  };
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
  assert.deepEqual(ths.slice(0, 8), ['#', '租賃地址', '類型', '房東', '房客', '契約期間', '未勾選', '客服已確認完成']);
  assert.equal(ths.length, 9, '最後一欄是按鈕欄');
  assert.ok(!ths.includes('狀態'));
  assert.equal(root.querySelectorAll('tr.bze-detail').length, 0);
  const r1 = mainRow(root, 'k1');
  assert.equal(r1.children.length, 9);
  const inputs = Array.from(r1.querySelectorAll('input[type=checkbox]'));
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
  assert.deepEqual(ths.slice(0, 10), ['#', '處別', '處長', '租賃地址', '類型', '房東', '房客', '契約期間', '未勾選', '客服已確認完成']);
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
  assert.match(html, /js\/biz-escrow-handover\.js\?v=20261218-expand3/);
  assert.match(html, /css\/biz-case-transfer\.css\?v=20261218-expand3/);
  assert.doesNotMatch(html, /20261218-expand[12]/);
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

test('expand3：每列最右側有停用的「轉客服」按鈕，沒有串接動作', async () => {
  const ctx = await boot({ cases: CASES });
  const { root } = ctx;
  const rows = Array.from(root.querySelectorAll('tr.bze-row'));
  assert.equal(rows.length, 2);
  for (const r of rows) {
    const cell = r.lastElementChild;
    assert.ok(cell.classList.contains('bze-tools-cell'));
    const b = cell.querySelector('button');
    assert.ok(b);
    assert.equal(b.textContent, '轉客服');
    assert.equal(b.getAttribute('type'), 'button');
    assert.ok(b.classList.contains('bze-btn') && b.classList.contains('bze-cs-btn'));
    assert.equal(b.disabled, true);
    assert.equal(b.getAttribute('aria-disabled'), 'true');
    assert.equal(b.getAttribute('title'), '目前尚未開放');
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

test('expand3 CSS：「轉客服」停用灰階不可點且小；篩選列可換行、搜尋框縮小、勾選標籤不換行；快取字串 expand3', () => {
  const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
  const block = css.slice(css.indexOf('expand3'));
  assert.ok(css.indexOf('expand3') > 0);
  assert.match(block, /\.bze-cs-btn \{[^}]*font-size: \.7rem;[^}]*white-space: nowrap/);
  assert.match(block, /\.bze-cs-btn:disabled,[^{]*\{[^}]*color: #94a3b8;[^}]*cursor: not-allowed;[^}]*pointer-events: none;[^}]*grayscale/);
  assert.match(block, /td\.bze-tools-cell \{[^}]*white-space: nowrap/);
  assert.match(block, /\.bze-bar \{[^}]*flex-wrap: wrap/);
  assert.match(block, /\.bze-bar \.bze-grow \{[^}]*flex: 1 1 9rem;[^}]*min-width: 0/);
  assert.match(block, /\.bze-bar \.bze-grow input\[type=search\] \{[^}]*min-width: 8rem/);
  assert.match(block, /\.bze-bar \.bze-chk \{[^}]*white-space: nowrap/);
  assert.match(css, /@media print \{[^@]*\.bze-cs-btn \{ display: none; \}/);
  const mins = Array.from(css.matchAll(/\.bze-table \{[^}]*min-width: ([\d.]+)rem/g)).map((m) => Number(m[1]));
  assert.equal(mins[mins.length - 1], 40, '表格最小寬度沒有變大');
  const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
  assert.match(html, /js\/biz-escrow-handover\.js\?v=20261218-expand3/);
  assert.match(html, /css\/biz-case-transfer\.css\?v=20261218-expand3/);
  assert.doesNotMatch(html, /20261218-expand2/);
});

test('expand3：口徑一致——都走 innerFields／innerDoneCount，不改勾選儲存', () => {
  assert.match(JS, /function innerFields\(\)[\s\S]*?f\.key !== 'confirm'/);
  assert.match(JS, /function innerDoneCount\(c\)/);
  assert.match(JS, /state\.onlyOpen && innerLeft\(c\) <= 0/);
  assert.match(JS, /innerLeft\(c\) <= 0 \? '可移交'/);
  assert.doesNotMatch(JS, /doneCount\(c\) === /);
  assert.match(JS, /FIELDS\.forEach\(function \(f\) \{ local\[caseKey\]\[f\.key\] = !!next\[f\.key\]; \}\);/, 'toggle 仍存全部 6 欄');
});
