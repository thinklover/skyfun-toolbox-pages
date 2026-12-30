/* T-126（為倢 2026-12-30）「財會專區新增紀錄每次退件跟補件時間」
 * node --test test/t126-fin-history.test.mjs
 *   - DOM 測試需要 jsdom（JSDOM_PATH 或可 require 的 jsdom）；沒有就略過。
 *   - SQL 檔案檢查讀 repo 外的 ../sql/*.sql；不存在就略過（repo 內另有 supabase/pending-t126-fin-history 副本）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(path.join(WT, f), 'utf8');
const HIST_JS = read('js/fin-history.js');
const FIN = read('js/fin-report.js');
const DASH = read('admin/fin-report-dashboard.html');
const INDEX = read('index.html');
const MERGE = read('js/fin-addr-merge.js');
const FH = require(path.join(WT, 'js/fin-history.js'));

let JSDOM = null;
for (const p of [process.env.JSDOM_PATH, 'jsdom', '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom']) {
  if (!p) continue;
  try { ({ JSDOM } = require(p)); break; } catch (_) { JSDOM = null; }
}
const NO_DOM = !JSDOM && '缺少 jsdom';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function makeWin(url) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="keep">原本畫面</div><div id="slot"></div></body></html>',
    { url, runScripts: 'outside-only' });
  dom.window.eval(HIST_JS);
  return dom.window;
}

const ROWS = [
  { kind: 'submit', at: '2026-12-01T01:12:00Z', actor: '甲' },
  { kind: 'reject', seq: 1, at: '2026-12-01T06:30:00Z', actor: '<img src=x onerror="window.__x=1">', reason: '<b>缺</b>租約' },
  { kind: 'resubmit', seq: 1, at: '2026-12-02T02:05:00Z', actor: '甲', note: '已補 <script>window.__y=1</script>' },
  { kind: 'edit', at: '2026-12-02T03:40:00Z', actor: '乙', note: '改電話' },
  { kind: 'reject', seq: 2, at: '2026-12-03T07:15:00Z', actor: '財務', reason: '金額不符', legacy: true },
  { kind: 'resubmit', seq: 2, at: '2026-12-04T01:20:00Z', actor: null },
  { kind: 'processing', at: '2026-12-04T05:00:00Z', actor: null },
  { kind: 'close', at: '2026-12-31T16:30:00Z', actor: '財務', note: '已撥款' },
  { kind: 'evil', at: '2026-12-05T00:00:00Z' },
  'not-an-object'
];

/* ---------- 純函式 ---------- */
test('fmtTaipei：Asia/Taipei 到分鐘、跨日、壞時間', () => {
  assert.equal(FH.fmtTaipei('2026-12-30T06:05:59Z'), '2026/12/30 14:05');
  assert.equal(FH.fmtTaipei('2026-12-31T16:30:00Z'), '2027/01/01 00:30');
  assert.equal(FH.fmtTaipei('2026-12-10T08:33:19.274042+00:00'), '2026/12/10 16:33');
  assert.equal(FH.fmtTaipei('bad'), '時間不明');
  assert.equal(FH.fmtTaipei(null), '時間不明');
});

test('isDemoHost：只限 skyfun-toolbox-preview.pages.dev（含子網域）與 localhost', () => {
  for (const h of ['skyfun-toolbox-preview.pages.dev', 'abc123.skyfun-toolbox-preview.pages.dev', 'localhost', '127.0.0.1', 'SKYFUN-TOOLBOX-PREVIEW.PAGES.DEV']) {
    assert.equal(FH.isDemoHost(h), true, h);
  }
  for (const h of ['toolbox.skyfunsystem.com', 'skyfun-toolbox.pages.dev', 'evilskyfun-toolbox-preview.pages.dev',
    'skyfun-toolbox-preview.pages.dev.evil.com', 'other.pages.dev', '', null]) {
    assert.equal(FH.isDemoHost(h), false, String(h));
  }
});

test('isMissingRpc：PGRST202／404／function does not exist／後台 NOT_READY 訊息', () => {
  assert.ok(FH.isMissingRpc({ code: 'PGRST202' }));
  assert.ok(FH.isMissingRpc({ status: 404 }));
  assert.ok(FH.isMissingRpc(new Error('Could not find the function public.fin_report_history_list(p_id, p_token) in the schema cache')));
  assert.ok(FH.isMissingRpc(new Error('function public.fin_report_bo_history_list(text, bigint) does not exist')));
  assert.ok(!FH.isMissingRpc(new Error('Failed to fetch')));
  assert.ok(!FH.isMissingRpc(null));
});

test('normalizeRows：丟掉未知種類與非物件；第幾次退件／補件', () => {
  const items = FH.normalizeRows(ROWS);
  assert.equal(items.length, 8);
  assert.deepEqual(items.map((x) => FH.itemTitle(x)), ['送出案件', '第 1 次退件', '第 1 次補件', '修改案件（不計補件）', '第 2 次退件', '第 2 次補件', '開始處理', '結案']);
  assert.equal(FH.summaryText(items), '退件 2 次・補件 2 次');
  const noSeq = FH.normalizeRows([{ kind: 'reject', at: 'x' }, { kind: 'reject', at: 'y' }, { kind: 'resubmit' }]);
  assert.deepEqual(noSeq.map((x) => x.seq), [1, 2, 1]);
  assert.deepEqual(FH.normalizeRows(null), []);
});

test('lastKnownRows：只用目前列已知的最後一次，標為 lastKnown', () => {
  const items = FH.lastKnownRows({
    createdAt: '2026-12-01T01:00:00Z', userName: '甲', rejectedAt: '2026-12-02T01:00:00Z', rejectedBy: '財務', rejectReason: '缺件',
    payload: { resubmittedAt: '2026-12-03T01:00:00Z', editHistory: [{ by: '乙', note: '補了', at: '2026-12-03T01:00:00Z' }, { kind: 'pending-edit', by: '丙' }] }
  });
  assert.deepEqual(items.map((x) => FH.itemTitle(x)), ['送出案件', '最後一次退件', '最後一次補件']);
  assert.equal(items[2].actor, '乙');
  assert.ok(items.every((x) => x.lastKnown));
  assert.deepEqual(FH.lastKnownRows(null), []);
  assert.deepEqual(FH.lastKnownRows({ payload: '"bad"' }), []);
});

/* ---------- DOM：顯示與跳脫 ---------- */
test('mount：顯示完整歷程、時間到分鐘、未記錄操作人、舊資料標記；所有內容都以文字輸出（跳脫）', { skip: NO_DOM }, async () => {
  const w = makeWin('https://toolbox.skyfunsystem.com/');
  const slot = w.document.getElementById('slot');
  await w.FinHistory.mount(slot, { id: 1, status: 'closed', scope: 't1', load: async () => ({ ok: true, rows: ROWS }) });
  const items = slot.querySelectorAll('.fhist-item');
  assert.equal(items.length, 8);
  assert.equal(slot.querySelector('.fhist-sum').textContent, '退件 2 次・補件 2 次');
  assert.equal(items[1].querySelector('.fhist-title').textContent, '第 1 次退件');
  assert.equal(items[1].querySelector('.fhist-when').textContent, '2026/12/01 14:30');
  assert.equal(items[1].querySelector('.fhist-meta').textContent, '操作人：<img src=x onerror="window.__x=1">');
  assert.equal(items[1].querySelector('.fhist-reason').textContent, '退件原因：<b>缺</b>租約');
  assert.equal(items[2].querySelector('.fhist-note').textContent, '補件說明：已補 <script>window.__y=1</script>');
  assert.equal(slot.querySelectorAll('img, b, script').length, 0, '沒有任何注入的元素');
  assert.equal(w.__x, undefined);
  assert.equal(w.__y, undefined);
  assert.equal(items[4].querySelector('.fhist-tag').textContent, '舊資料');
  assert.equal(items[5].querySelector('.fhist-meta').textContent, '操作人：未記錄');
  assert.equal(items[6].querySelector('.fhist-meta').textContent, '操作人：未記錄');
  assert.equal(items[7].querySelector('.fhist-when').textContent, '2027/01/01 00:30');
  assert.equal(items[3].querySelector('.fhist-title').textContent, '修改案件（不計補件）');
  assert.ok(w.document.getElementById('fin-history-style'), '樣式注入一次');
  assert.equal(w.document.getElementById('keep').textContent, '原本畫面');
});

test('mount：同一案同一狀態只讀一次（快取）；狀態變了才重讀；ok:false 顯示錯誤且下次可重試', { skip: NO_DOM }, async () => {
  const w = makeWin('https://toolbox.skyfunsystem.com/');
  let n = 0;
  const load = async () => { n += 1; return { ok: true, rows: [] }; };
  const mk = () => { const d = w.document.createElement('div'); w.document.body.appendChild(d); return d; };
  await w.FinHistory.mount(mk(), { id: 7, status: 'rejected', scope: 'c', load });
  await w.FinHistory.mount(mk(), { id: 7, status: 'rejected', scope: 'c', load });
  assert.equal(n, 1);
  const s3 = mk();
  await w.FinHistory.mount(s3, { id: 7, status: 'resubmitted', scope: 'c', load });
  assert.equal(n, 2);
  assert.match(s3.textContent, /尚無歷程紀錄/);
  let m = 0;
  const deny = async () => { m += 1; return { ok: false, code: 'not_found', error: '找不到此案件，或你沒有查看權限' }; };
  const s4 = mk();
  await w.FinHistory.mount(s4, { id: 8, status: 'x', scope: 'c', load: deny });
  assert.match(s4.textContent, /找不到此案件，或你沒有查看權限/);
  await w.FinHistory.mount(mk(), { id: 8, status: 'x', scope: 'c', load: deny });
  assert.equal(m, 2);
  const again = mk();
  assert.equal(w.FinHistory.mount(again, { id: 9, load }) !== null, true);
  assert.equal(w.FinHistory.mount(again, { id: 9, load }), null, '同一個容器不重複掛');
});

/* ---------- DOM：資料庫尚未變更／其他錯誤 ---------- */
test('RPC 不存在：顯示簡短說明＋最後一次已知資料（標明非完整歷程），不破壞原畫面', { skip: NO_DOM }, async () => {
  const w = makeWin('https://toolbox.skyfunsystem.com/');
  const slot = w.document.getElementById('slot');
  const row = { id: 3, status: 'rejected', createdAt: '2026-12-01T01:00:00Z', userName: '甲', rejectedAt: '2026-12-02T01:00:00Z', rejectedBy: '財務<i>', rejectReason: '缺件' };
  await w.FinHistory.mount(slot, { id: 3, status: 'rejected', row, scope: 'm', load: async () => { const e = new Error('Could not find the function'); e.code = 'PGRST202'; throw e; } });
  const warn = slot.querySelector('.fhist-warn').textContent;
  assert.match(warn, /尚未啟用（資料庫待更新）/);
  assert.match(warn, /不是完整歷程/);
  const titles = Array.from(slot.querySelectorAll('.fhist-title')).map((x) => x.textContent);
  assert.deepEqual(titles, ['送出案件', '最後一次退件']);
  assert.ok(!/第 \d+ 次/.test(slot.textContent), '降級時不顯示第幾次');
  assert.equal(slot.querySelectorAll('i').length, 0);
  assert.equal(w.document.getElementById('keep').textContent, '原本畫面');
});

test('其他錯誤（網路等）：顯示暫時無法載入，不丟例外', { skip: NO_DOM }, async () => {
  const w = makeWin('https://toolbox.skyfunsystem.com/');
  const slot = w.document.getElementById('slot');
  await w.FinHistory.mount(slot, { id: 4, scope: 'e', load: async () => { throw new Error('Failed to fetch'); } });
  assert.match(slot.querySelector('.fhist-warn').textContent, /暫時無法載入/);
  const slot2 = w.document.createElement('div');
  w.document.body.appendChild(slot2);
  await w.FinHistory.mount(slot2, { id: 5, scope: 'e', load: () => { throw new Error('sync boom'); } });
  assert.match(slot2.textContent, /暫時無法載入/);
});

/* ---------- 示意資料限制 ---------- */
test('正式站：沒有「查看示意歷程」入口、畫面不出現示意資料', { skip: NO_DOM }, async () => {
  for (const url of ['https://toolbox.skyfunsystem.com/', 'https://skyfun-toolbox.pages.dev/', 'https://evil-skyfun-toolbox-preview.pages.dev.example.com/']) {
    const w = makeWin(url);
    const slot = w.document.getElementById('slot');
    await w.FinHistory.mount(slot, { id: 1, scope: 'p', load: async () => ({ ok: true, rows: ROWS.slice(0, 2) }) });
    assert.equal(slot.querySelector('[data-fhist-demo-btn]'), null, url);
    assert.ok(!/示意/.test(w.document.body.textContent), url);
  }
});

test('測試版／localhost：獨立入口開啟示意歷程，醒目標示「示意資料」「非此案件的真實紀錄」，真實清單不混入', { skip: NO_DOM }, async () => {
  for (const url of ['https://skyfun-toolbox-preview.pages.dev/', 'https://f00d.skyfun-toolbox-preview.pages.dev/', 'http://localhost:8080/']) {
    const w = makeWin(url);
    const slot = w.document.getElementById('slot');
    await w.FinHistory.mount(slot, { id: 1, scope: 'd', load: async () => ({ ok: true, rows: ROWS.slice(0, 2) }) });
    const realList = slot.querySelector('.fhist-body .fhist-list');
    assert.equal(realList.querySelectorAll('.fhist-item').length, 2);
    assert.ok(!/示意/.test(slot.querySelector('.fhist-body').textContent), '真實清單沒有示意資料');
    assert.equal(slot.querySelector('[data-fhist-demo]'), null, '沒按之前不顯示');
    const btn = slot.querySelector('[data-fhist-demo-btn]');
    assert.equal(btn.textContent, '查看示意歷程');
    btn.click();
    const demo = slot.querySelector('[data-fhist-demo]');
    assert.ok(demo);
    const banner = demo.querySelector('.fhist-demo-banner').textContent;
    assert.match(banner, /示意資料/);
    assert.match(banner, /非此案件的真實紀錄/);
    assert.equal(demo.querySelectorAll('.fhist-item').length, 8);
    assert.ok(!demo.contains(realList) && !realList.contains(demo), '示意區與真實清單分開');
    assert.equal(realList.querySelectorAll('.fhist-item').length, 2, '真實清單筆數不變');
    btn.click();
    assert.equal(slot.querySelector('[data-fhist-demo]'), null, '再按一次關閉');
  }
});

/* ---------- 前台 js/fin-report.js 整合 ---------- */
test('mount：clearCache 後同一案同一狀態重讀（狀態繞回原狀態／待處理修改也看得到最新歷程）', { skip: NO_DOM }, async () => {
  const w = makeWin('https://toolbox.skyfunsystem.com/');
  let n = 0;
  const load = async () => { n += 1; return { ok: true, rows: [{ kind: 'reject', seq: n, at: '2026-12-01T06:30:00Z', actor: '財務', reason: 'r' + n }] }; };
  const mk = () => { const d = w.document.createElement('div'); w.document.body.appendChild(d); return d; };
  await w.FinHistory.mount(mk(), { id: 7, status: 'rejected', scope: 'c', load });
  await w.FinHistory.mount(mk(), { id: 7, status: 'rejected', scope: 'c', load });
  assert.equal(n, 1, '同一份清單重繪重用快取');
  w.FinHistory.clearCache();
  const s = mk();
  await w.FinHistory.mount(s, { id: 7, status: 'rejected', scope: 'c', load });
  assert.equal(n, 2, '清除後重讀');
  assert.match(s.textContent, /r2/);
});

test('mount：讀取途中 clearCache → 舊結果不顯示，仍在畫面上的容器自動重讀最新', { skip: NO_DOM }, async () => {
  const w = makeWin('https://toolbox.skyfunsystem.com/');
  const pending = [];
  const load = () => new Promise((r) => pending.push(r));
  const s = w.document.createElement('div');
  w.document.body.appendChild(s);
  const gone = w.document.createElement('div');
  w.document.body.appendChild(gone);
  const p1 = w.FinHistory.mount(s, { id: 1, status: 'rejected', scope: 'c', load });
  const p2 = w.FinHistory.mount(gone, { id: 2, status: 'rejected', scope: 'c', load });
  await tick(0);
  assert.equal(pending.length, 2);
  w.FinHistory.clearCache();
  gone.remove();
  pending[0]({ ok: true, rows: [{ kind: 'reject', seq: 1, at: '2026-12-01T06:30:00Z', actor: '前一位', reason: '舊' }] });
  pending[1]({ ok: true, rows: [] });
  await p1; await p2; await tick(0);
  assert.ok(!/舊/.test(s.textContent), '清除前的結果不顯示');
  assert.equal(pending.length, 3, '只有仍在畫面上的容器重讀');
  pending[2]({ ok: true, rows: [{ kind: 'reject', seq: 1, at: '2026-12-01T06:30:00Z', actor: '財務', reason: '新' }] });
  await tick(5);
  assert.match(s.textContent, /退件原因：新/);
});

test('登出（#toolbox-logout）／換使用者（skyfun-auth-ready）時清除歷程快取', { skip: NO_DOM }, async () => {
  const w = makeWin('https://toolbox.skyfunsystem.com/');
  let n = 0;
  const load = async () => { n += 1; return { ok: true, rows: [] }; };
  const mk = () => { const d = w.document.createElement('div'); w.document.body.appendChild(d); return d; };
  await w.FinHistory.mount(mk(), { id: 5, status: 'x', scope: 'c', load });
  const btn = w.document.createElement('button');
  btn.id = 'toolbox-logout';
  btn.innerHTML = '<span>登出</span>';
  w.document.body.appendChild(btn);
  btn.firstChild.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await w.FinHistory.mount(mk(), { id: 5, status: 'x', scope: 'c', load });
  assert.equal(n, 2, '登出後重讀');
  w.document.dispatchEvent(new w.CustomEvent('skyfun-auth-ready'));
  await w.FinHistory.mount(mk(), { id: 5, status: 'x', scope: 'c', load });
  assert.equal(n, 3, '換使用者後重讀');
});

test('fin-report.js：重新載入清單（loadMine 各分支）、換使用者、清除財會狀態時清除歷程快取', () => {
  assert.match(FIN, /  async function loadMine\(\) \{\n    clearFinHistCache\(\);/, 'loadMine 第一行就清（涵蓋所有分支）');
  assert.match(FIN, /  function clearFinStateForReadonly\(\) \{\n    clearFinHistCache\(\);\n    finHistRows\.clear\(\);/);
  assert.match(FIN, /document\.addEventListener\('skyfun-auth-ready', function \(\) \{\n    clearFinHistCache\(\);/);
  assert.match(FIN, /function clearFinHistCache\(\) \{\n    try \{ window\.FinHistory\?\.clearCache\?\.\(\); \}/);
});

test('apply-to-preview.mjs：DASH_CSS 只取 T-126 的 .hist-* 規則，不擷取到 </style>', () => {
  const f = path.join(WT, '..', 'apply-to-preview.mjs');
  if (!fs.existsSync(f)) return;
  const src = fs.readFileSync(f, 'utf8');
  assert.ok(!/'  <\/style>'/.test(src), '不用 </style> 當結尾錨點');
  /* 用同樣的規則從現行後台擷取，確認只有註解＋.hist-* 兩行 */
  const i = DASH.indexOf('    /* T-126 案件歷程（內容樣式');
  const lines = DASH.slice(i).split('\n');
  const out = [lines[0]];
  for (let k = 1; k < lines.length && /^    \.hist-[\w-]+ /.test(lines[k]); k++) out.push(lines[k]);
  assert.ok(src.includes(String.raw`/^    \.hist-[\w-]+ /`), '腳本使用相同規則');
  assert.deepEqual(out.map((l) => l.trim().split(' ')[0]), ['/*', '.hist-box', '.hist-sum', '.hist-back', '.hist-dlg', '.hist-dlg-head', '.hist-close']);
  assert.ok(!out.join('\n').includes('office-item'));
});

test('fin-report.js：明細才放歷程佔位、插進 DOM 後才讀該案（fin_report_history_list）', { skip: NO_DOM }, async () => {
  assert.match(FIN, /'<\/div>' \+ caseHistorySlotHtml\(r\);/, 'renderCasePayloadHtml 尾端加歷程佔位');
  assert.equal((FIN.match(/fin_report_history_list/g) || []).length, 1, '只有一個呼叫點');
  const start = FIN.indexOf('  /* T-126（為倢 12/30）案件歷程');
  const end = FIN.indexOf('  function finStatusBucket(');
  assert.ok(start > 0 && end > start);
  const dom = new JSDOM('<!doctype html><body><div id="page-finance"><div id="list"></div></div></body>', { url: 'https://toolbox.skyfunsystem.com/', runScripts: 'outside-only' });
  const w = dom.window;
  w.eval(HIST_JS);
  const calls = [];
  w.__rpc = async (name, args) => { calls.push([name, args]); return { ok: true, rows: [{ kind: 'reject', seq: 1, at: '2026-12-01T06:30:00Z', actor: '財務', reason: '缺件' }] }; };
  const api = w.eval('(function(){ const esc = (s) => String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");' +
    ' const token = () => "TOK"; const rpc = (n, a) => window.__rpc(n, a);\n' + FIN.slice(start, end) +
    '\n return { caseHistorySlotHtml, mountCaseHistories }; })()');
  /* 列表 3 列都沒展開：不呼叫 */
  w.document.getElementById('list').innerHTML = '<article data-fin-row="1"></article><article data-fin-row="2"></article><article data-fin-row="3"></article>';
  await tick(5);
  assert.equal(calls.length, 0, '沒展開不讀');
  /* 展開 #2 */
  w.document.querySelector('[data-fin-row="2"]').innerHTML = '<div class="fin-case-detail">' + api.caseHistorySlotHtml({ id: 2, status: 'rejected' }) + '</div>';
  await tick(5);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['fin_report_history_list', { p_token: 'TOK', p_id: 2 }]]);
  assert.match(w.document.querySelector('[data-fin-hist="2"]').textContent, /第 1 次退件/);
  /* 重繪同一案（同狀態）不重讀 */
  w.document.querySelector('[data-fin-row="2"]').innerHTML = '<div class="fin-case-detail">' + api.caseHistorySlotHtml({ id: 2, status: 'rejected' }) + '</div>';
  await tick(5);
  assert.equal(calls.length, 1);
  /* 佔位的 id 經過跳脫 */
  assert.equal(api.caseHistorySlotHtml({ id: '"><img src=x>', status: '' }).includes('<img'), false);
});

test('fin-report.js：rpc 走既有 rpc()（含客服唯讀攔截）；不改其他 RPC', () => {
  const block = FIN.slice(FIN.indexOf('  /* T-126（為倢 12/30）案件歷程'), FIN.indexOf('  function finStatusBucket('));
  assert.match(block, /load: \(\) => rpc\('fin_report_history_list', \{ p_token: token\(\), p_id: Number\(id\) \}\)/);
  assert.ok(!/innerHTML/.test(block), '歷程區不用 innerHTML');
});

/* ---------- 後台 admin/fin-report-dashboard.html 整合 ---------- */
function bootDash(handler) {
  const stripped = DASH.replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/g, '').replace(/<link[^>]+>/g, '');
  const script = stripped.match(/<script>([\s\S]*?)<\/script>/)[1];
  const dom = new JSDOM(stripped.replace(/<script>[\s\S]*?<\/script>/, ''), { url: 'https://toolbox.skyfunsystem.com/admin/fin-report-dashboard.html', runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  w.SKYFUN_SUPABASE = { url: 'https://mock.supabase.co', anonKey: 'anon' };
  w.localStorage.setItem('skyfun-toolbox-auth-supabase-v1', JSON.stringify({ supabaseToken: 'TOK' }));
  w.supabase = { createClient: () => ({ rpc: async (name, args) => { calls.push([name, args]); return handler(name, args); } }) };
  w.eval(MERGE);
  w.eval(HIST_JS);
  w.eval(script);
  return { w, calls };
}
const DASH_ROWS = [
  { id: 301, createdAt: '2026-12-19T02:00:00Z', status: 'rejected', rejectReason: '缺件', rejectedAt: '2026-12-20T02:00:00Z', rejectedBy: '財務',
    issueType: '商辦部', userName: '甲', fullName: '甲', office: '台北一處', payload: { officeItem: '影印費' }, files: [] },
  { id: 302, createdAt: '2026-12-19T03:00:00Z', status: 'submitted', issueType: '商辦部', userName: '乙', fullName: '乙', office: '台北一處', payload: { officeItem: '影印費' }, files: [] }
];

test('後台：每案有可展開的「案件歷程」，載入列表時不讀任何歷程；展開才讀該案（唯讀後台也可）', { skip: NO_DOM }, async () => {
  const { w, calls } = bootDash((name, args) => {
    if (name === 'fin_report_bo_list') return { data: { ok: true, rows: DASH_ROWS, readOnly: true, actor: '陳柏勳' }, error: null };
    if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
    if (name === 'fin_report_bo_history_list') return { data: { ok: true, id: args.p_id, rows: [{ kind: 'reject', seq: 1, at: '2026-12-20T02:00:00Z', actor: '財務', reason: '缺件' }] }, error: null };
    return { data: { ok: true }, error: null };
  });
  await tick(120);
  const boxes = w.document.querySelectorAll('details[data-fin-hist-bo]');
  assert.equal(boxes.length, 2);
  assert.equal(calls.filter((c) => c[0] === 'fin_report_bo_history_list').length, 0, '列表不對每列發請求');
  assert.equal(w.document.querySelector('[data-fhist-demo-btn]'), null);
  const d = w.document.querySelector('details[data-fin-hist-bo="301"]');
  d.open = true;
  d.dispatchEvent(new w.Event('toggle'));
  await tick(20);
  const hc = calls.filter((c) => c[0] === 'fin_report_bo_history_list');
  assert.equal(hc.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(hc[0][1])), { p_id: 301, p_token: 'TOK' });
  assert.match(d.textContent, /第 1 次退件/);
  assert.match(d.textContent, /退件原因：缺件/);
});

test('後台：歷程以置中對話框顯示（寬 640px、不超出螢幕、可捲動），關閉鈕／背景／Esc 可關，一次只開一個', { skip: NO_DOM }, async () => {
  assert.match(DASH, /\.hist-dlg \{ position: fixed;[^}]*width: min\(640px, calc\(100vw - 1\.5rem\)\); max-height: calc\(100vh - 2rem\); overflow: auto;/);
  const { w } = bootDash((name, args) => {
    if (name === 'fin_report_bo_list') return { data: { ok: true, rows: DASH_ROWS, readOnly: false }, error: null };
    if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
    if (name === 'fin_report_bo_history_list') return { data: { ok: true, id: args.p_id, rows: [] }, error: null };
    return { data: { ok: true }, error: null };
  });
  await tick(120);
  const q = (id) => w.document.querySelector('details[data-fin-hist-bo="' + id + '"]');
  const open = async (id) => { q(id).open = true; q(id).dispatchEvent(new w.Event('toggle')); await tick(20); };
  await open(301);
  assert.ok(q(301).querySelector('.hist-dlg[role="dialog"] .hist-slot'));
  q(301).querySelector('.hist-close').click();
  assert.equal(q(301).open, false, '關閉鈕');
  await open(301);
  q(301).querySelector('.hist-back').click();
  assert.equal(q(301).open, false, '點背景');
  await open(301);
  await open(302);
  assert.equal(q(301).open, false, '一次只開一個');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(q(302).open, false, 'Esc');
});

test('後台：一般重繪重用快取；load() 重新載入時展開中的案件重讀最新歷程（只讀展開的那一案）', { skip: NO_DOM }, async () => {
  let ver = 0;
  const { w, calls } = bootDash((name, args) => {
    if (name === 'fin_report_bo_list') return { data: { ok: true, rows: DASH_ROWS, readOnly: false }, error: null };
    if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
    if (name === 'fin_report_bo_history_list') { ver += 1; return { data: { ok: true, id: args.p_id, rows: [{ kind: 'reject', seq: 1, at: '2026-12-20T02:00:00Z', actor: '財務', reason: '版本' + ver }] }, error: null }; }
    return { data: { ok: true }, error: null };
  });
  await tick(120);
  const hist = () => calls.filter((c) => c[0] === 'fin_report_bo_history_list').length;
  const d = w.document.querySelector('details[data-fin-hist-bo="301"]');
  d.open = true;
  d.dispatchEvent(new w.Event('toggle'));
  await tick(20);
  assert.equal(hist(), 1);
  w.document.getElementById('search').dispatchEvent(new w.Event('input'));
  await tick(20);
  assert.equal(hist(), 1, '一般重繪不重讀');
  assert.match(w.document.querySelector('details[data-fin-hist-bo="301"]').textContent, /版本1/);
  w.document.getElementById('btn-refresh').click();
  await tick(80);
  assert.equal(hist(), 2, '重新載入只重讀展開中的那一案');
  assert.match(w.document.querySelector('details[data-fin-hist-bo="301"]').textContent, /版本2/);
  assert.match(DASH, /allRows\[idx\] = row;\n        window\.FinHistory\?\.clearCache\?\.\(\);/, '單列更新（退回待處理／結案等）後清快取');
  assert.match(DASH, /clearCache\?\.\(\); \/\* T-126：退件後重讀歷程 \*\/\n          if \(idx >= 0 && res\.row\)/, '退件後清快取');
});

test('後台：歷程 RPC 不存在時顯示說明與最後一次退件，列表與登入卡不受影響', { skip: NO_DOM }, async () => {
  const { w } = bootDash((name) => {
    if (name === 'fin_report_bo_list') return { data: { ok: true, rows: DASH_ROWS, readOnly: false }, error: null };
    if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
    if (name === 'fin_report_bo_history_list') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.fin_report_bo_history_list' } };
    return { data: { ok: true }, error: null };
  });
  await tick(120);
  const d = w.document.querySelector('details[data-fin-hist-bo="301"]');
  d.open = true;
  d.dispatchEvent(new w.Event('toggle'));
  await tick(20);
  assert.match(d.textContent, /尚未啟用（資料庫待更新）/);
  assert.match(d.textContent, /最後一次退件/);
  assert.ok(w.document.getElementById('gate-panel').classList.contains('hidden'), '沒有跳出登入／無權限卡');
  assert.equal(w.document.querySelectorAll('#rows tr[data-fin-single-row]').length, 2);
});

test('index.html／後台：載入 fin-history.js，快取版本號加 -t126h1', () => {
  assert.ok(INDEX.includes('<script src="./js/fin-history.js?v=20261230-t126h1"></script>'));
  assert.ok(INDEX.indexOf('./js/fin-history.js') < INDEX.indexOf('./js/fin-report.js?'), '在 fin-report.js 之前');
  assert.match(INDEX, /js\/fin-report\.js\?v=[^"]*-t126h1"/);
  assert.equal((INDEX.match(/admin\/fin-report-dashboard\.html\?v=[^"]*-t126h1"/g) || []).length, 2);
  assert.ok(DASH.includes('<script src="../js/fin-history.js?v=20261230-t126h1"></script>'));
  assert.ok(!/innerHTML/.test(HIST_JS), 'fin-history.js 不用 innerHTML');
});

/* ---------- SQL 草稿檔 ---------- */
const SQL_DIR = path.join(WT, '..', 'sql');
const PENDING = path.join(WT, 'supabase', 'pending-t126-fin-history');
test('SQL 草稿：每檔開頭註明未執行；apply 只新增 4 個函式＋表＋trigger；rollback 只刪本次物件；回填獨立', () => {
  const dir = fs.existsSync(path.join(SQL_DIR, 'apply.sql')) ? SQL_DIR : PENDING;
  const f = (n) => fs.readFileSync(path.join(dir, n), 'utf8');
  for (const n of ['apply.sql', 'rollback.sql', 'backfill.sql', 'backfill-rollback.sql', 'README.md']) {
    assert.match(f(n).split('\n')[0], /草稿，未執行/, n);
  }
  const apply = f('apply.sql');
  const created = (apply.match(/create or replace function public\.([a-z_]+)/gi) || []).map((s) => s.split('.').pop()).sort();
  assert.deepEqual(created, ['fin_report_bo_history_list', 'fin_report_history_capture', 'fin_report_history_list', 'fin_report_history_rows']);
  assert.ok(!/alter table public\.fin_reports/i.test(apply), '不改 fin_reports 結構');
  assert.ok(!/\b(update|delete from) public\.fin_reports\b/i.test(apply), '不改案件資料');
  assert.match(apply, /enable row level security/);
  assert.match(apply, /revoke all on table public\.fin_report_history from public, anon, authenticated/);
  assert.match(apply, /after insert on public\.fin_reports/);
  assert.match(apply, /after update on public\.fin_reports/);
  assert.ok(!/backfill|legacy_key\s*=/.test(apply.replace(/--.*$/gm, '').replace(/'backfill'/g, '')), 'apply 不含回填');
  assert.ok(!/payload\s*jsonb/i.test(apply.slice(apply.indexOf('create table'), apply.indexOf('create index'))), '歷程表不存 payload');
  const rb = f('rollback.sql');
  const dropped = (rb.match(/drop (function|table|trigger) if exists public\.([a-z_]+)|drop trigger if exists ([a-z_]+)/gi) || []);
  assert.equal(dropped.length, 7);
  assert.ok(!/fin_report_(submit|mine|list_for_finance|resubmit_edit|bo_reject|finance_reject|admin_reject)\b/.test(rb));
  assert.match(rb, /備份/);
  if (dir === SQL_DIR && fs.existsSync(PENDING)) {
    for (const n of ['apply.sql', 'rollback.sql', 'backfill.sql', 'backfill-rollback.sql', 'README.md']) {
      assert.equal(fs.readFileSync(path.join(PENDING, n), 'utf8'), f(n), 'repo 副本一致：' + n);
    }
  }
});
