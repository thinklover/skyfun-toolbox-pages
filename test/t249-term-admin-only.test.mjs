// T-249：系統欄位更改通報「要修改的欄位」含「期數」只能由管理員修改
// 執行（repo）：
//   JSDOM_PATH=/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom \
//   NODE_PATH=/workspace/t232-trust-rent-acl/testdeps/node_modules node --test 'test/t249-*.test.mjs'
// 對測試版執行：T249_ROOT=/workspace/t249-term-admin-only/preview-deploy（同一指令）
// 不連網、不寫資料庫：window.skyfunAuth.rpc 由測試攔截；SQL 只在本機 PGlite 記憶體資料庫執行。
// 姓名與地址皆為假值（案件 926 等只取欄位內容）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.T249_ROOT || path.resolve(here, '..'));
const require = createRequire(import.meta.url);

const HTML = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const SCRIPT = readFileSync(process.env.T249_BSC_SCRIPT || path.join(ROOT, 'js/biz-system-change.js'), 'utf8');
const IS_PREVIEW = /canHouDirectorPatch/.test(SCRIPT); // 測試版含 T-248
const SQL_DIR = path.join(ROOT, 'supabase/pending-t249-term-admin-only');
const LIVE_DEFS_PATH = process.env.T249_LIVE_DEFS || path.resolve(ROOT, '..', 'live-defs.sql');
const LIVE_CASES_PATH = process.env.T249_LIVE_CASES || path.resolve(ROOT, '..', 'live-cases.json');

function loadJsdom() {
  for (const p of [process.env.JSDOM_PATH, '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom'].filter(Boolean)) {
    try { return require(p); } catch { /* next */ }
  }
  return require('jsdom');
}
const { JSDOM, VirtualConsole } = loadJsdom();

const SELF_EDIT_MSG = '此情況行政、主管（含處長）可自行修改';
const STATUSES = ['預審中', '預審通過', '預審退件', '複審中', '複審退件', '複審通過', '待產編', '已生效'];
const SELF_STATUSES = STATUSES.slice(0, 5);
const TERM_FIELDS = [
  '房客社宅期數', '物件社宅期數', '社宅期數', '物件期數', '契約期數', '轉期數', '期數',
  '契約期數及起租日', '物件期數及起租日', '期數及合約到期日',
  '物件期數：去年成立物件時是4-1期，但後來沒有成案，現在要媒合成案應該是新媒合5期',
  '續約案件剩餘期數不到一年(約11個月)要走完期數續約時會強制轉期數無法選擇走完期數',
];
const NODE_SETS = [['房客相關資料'], ['物件資料'], ['契約書內容'], ['安全檢核表'], [], ['房客', '合約'], ['物件資料', '物件租金'], ['房客相關資料', '物件資料', '契約書內容', '安全檢核表']];
const NOW_ISO = new Date().toISOString();

function sysContent(status, fields, body = '補充說明', item = '') {
  return `【系統問題｜契約狀態：${status}${item ? `｜修改項目：${item}` : ''}${fields ? `｜細項：${fields}` : ''}】\n${body}`;
}

/** 現行（T-249 前）前端規則的獨立實作，用來確認非期數案件結果不變 */
const NODE_ALIASES = { '物件': '物件資料', '物件資料（租金除外）': '物件資料', '物件資料': '物件資料', '房客': '房客相關資料', '合約': '契約書內容' };
const norm = (n) => { const v = String(n || '').trim(); return NODE_ALIASES[v] || v; };
const SYS_RE = /^【系統問題｜契約狀態：([^｜\n】]+)(?:｜修改項目：([^｜】]+))?(?:｜細項：([^】]+))?】\n?/;
const sanitize = (s) => String(s || '').replace(/[｜】\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
function oracleFields(r) {
  const f = sanitize(r.transferExtra?.modifyFields);
  if (f) return f;
  const m = String(r.content || '').match(SYS_RE);
  return m && m[3] ? sanitize(m[3]) : '';
}
function oldRule(r) {
  const text = `${oracleFields(r)}\n${String(r.content || '')}`;
  const nodes = (r.nodes || []).map(norm);
  if (nodes.includes('物件資料') && /押金/.test(text)) return false;
  if (/提\s*前\s*解\s*約/.test(text)) return false;
  if (nodes.includes('房客相關資料') && /存[摺折]/.test(text) && !/房東/.test(text)) return true;
  const x = r.transferExtra || {};
  let on = !!x.systemIssue; let st = String(x.contractStatus || '').trim();
  if (!on) { const m = String(r.content || '').match(SYS_RE); if (m) { on = true; st = m[1].trim(); } }
  if (!on) return false;
  if (nodes.includes('物件租金')) return false;
  if (!SELF_STATUSES.includes(st)) return false;
  const list = nodes.filter((n) => n && n !== '物件租金');
  return !list.length || list.every((n) => ['物件資料', '安全檢核表', '房客相關資料', '契約書內容'].includes(n));
}
const newRule = (r) => (/期數/.test(oracleFields(r)) ? false : oldRule(r));

// ---------- 案件矩陣 ----------
const CASES = [];
let nextId = 1;
function addCase(label, { extra, content, nodes }, expectSelf) {
  const id = 20000 + nextId++;
  CASES.push({ label, expectSelf, row: { id, matchNo: `T249-${id}`, transferExtra: extra, content, nodes } });
}

// 案件 926（原樣欄位）
addCase('926 房客社宅期數／預審中／房客相關資料', {
  extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '房客社宅期數' },
  content: sysContent('預審中', '房客社宅期數', '房客社宅期數應為5期'),
  nodes: ['房客相關資料'],
}, false);
// 各期數欄位 × 所有契約狀態 × 節點
for (const f of TERM_FIELDS) {
  for (const st of STATUSES) {
    const nodes = NODE_SETS[(TERM_FIELDS.indexOf(f) + STATUSES.indexOf(st)) % NODE_SETS.length];
    addCase(`期數 ${f.slice(0, 12)}／${st}／${nodes.join('+') || '無節點'}`, {
      extra: { systemIssue: true, contractStatus: st, modifyFields: f },
      content: sysContent(st, f), nodes,
    }, false);
  }
}
for (const nodes of NODE_SETS) {
  addCase(`房客社宅期數／預審退件／${nodes.join('+') || '無節點'}`, {
    extra: { systemIssue: true, contractStatus: '預審退件', modifyFields: '房客社宅期數' },
    content: sysContent('預審退件', '房客社宅期數'), nodes,
  }, false);
}
// 混合欄位、與存摺同時出現
for (const f of ['房客存摺、房客社宅期數', '房客電話 物件期數', '房客存摺,契約期數', '轉期數＋房客存摺帳號', '房客存折 社宅期數']) {
  addCase(`混合 ${f}`, {
    extra: { systemIssue: true, contractStatus: '預審中', modifyFields: f },
    content: sysContent('預審中', f, '房客存摺帳號寫錯'), nodes: ['房客相關資料'],
  }, false);
}
// 舊資料：沒有 transferExtra.modifyFields，只有內容前綴細項
addCase('舊資料前綴 房客社宅期數（無 transferExtra）', { extra: {}, content: sysContent('預審中', '房客社宅期數'), nodes: ['房客相關資料'] }, false);
addCase('舊資料前綴 物件期數（transferExtra 為 null）', { extra: null, content: sysContent('預審通過', '物件期數'), nodes: ['物件資料'] }, false);
addCase('舊資料前綴 修改項目＋細項 契約期數', { extra: { systemIssue: true, contractStatus: '預審中' }, content: sysContent('預審中', '契約期數', '說明', '舊項目'), nodes: [] }, false);
addCase('舊資料前綴 存摺＋期數', { extra: {}, content: sysContent('預審中', '房客存摺 轉期數'), nodes: ['房客相關資料'] }, false);
addCase('modifyFields 只有空白／分隔符 → 回退前綴細項期數', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: ' ｜ ' }, content: sysContent('預審中', '房客社宅期數'), nodes: ['房客相關資料'] }, false);
// 前綴與 transferExtra 不一致：以 transferExtra 為準（前後端一致）
addCase('extra=期數、前綴=電話 → 需管理員', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '房客社宅期數' }, content: sysContent('預審中', '房客電話'), nodes: ['房客相關資料'] }, false);
addCase('extra=電話、前綴=期數 → 原規則（可自行修改）', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '房客電話' }, content: sysContent('預審中', '房客社宅期數'), nodes: ['房客相關資料'] }, true);

// 非期數：維持原規則
addCase('774 型：已生效、欄位非期數、內容提到期數', {
  extra: { systemIssue: true, contractStatus: '已生效', modifyFields: '包租/轉租月迄日' },
  content: sysContent('已生效', '包租/轉租月迄日', '同期數三年後到期日為118/1/16'), nodes: ['契約書內容'],
}, false);
addCase('774 變體：預審中、欄位非期數、內容提到期數 → 仍可自行修改', {
  extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '包租/轉租月迄日' },
  content: sysContent('預審中', '包租/轉租月迄日', '同期數三年後到期日為118/1/16'), nodes: ['契約書內容'],
}, true);
addCase('內容寫「轉期數」但沒有細項（舊單、非系統問題）', { extra: {}, content: '此案件不需要轉期數，系統自動帶入要轉期數', nodes: ['合約'] }, false);
addCase('內容寫期數但沒有細項（系統問題、預審中）', { extra: { systemIssue: true, contractStatus: '預審中' }, content: sysContent('預審中', '', '期數要改'), nodes: ['契約書內容'] }, true);
for (const st of STATUSES) {
  addCase(`房客電話／${st}`, { extra: { systemIssue: true, contractStatus: st, modifyFields: '房客電話' }, content: sysContent(st, '房客電話'), nodes: ['房客相關資料'] }, SELF_STATUSES.includes(st));
  addCase(`房客存摺／${st}`, { extra: { systemIssue: true, contractStatus: st, modifyFields: '房客存摺' }, content: sysContent(st, '房客存摺'), nodes: ['房客相關資料'] }, true);
}
addCase('房東存摺／預審中', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '房東存摺' }, content: sysContent('預審中', '房東存摺'), nodes: ['房客相關資料'] }, true);
addCase('物件押金／預審中', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '押金金額' }, content: sysContent('預審中', '押金金額'), nodes: ['物件資料'] }, false);
addCase('提前解約／預審中', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '得提前解約' }, content: sysContent('預審中', '得提前解約'), nodes: ['契約書內容'] }, false);
addCase('物件租金節點／預審中', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '租金' }, content: sysContent('預審中', '租金'), nodes: ['物件資料', '物件租金'] }, false);
addCase('非系統問題舊單', { extra: {}, content: '一般說明', nodes: ['物件資料'] }, false);
addCase('無節點、預審中、起租日', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '起租日' }, content: sysContent('預審中', '起租日'), nodes: [] }, true);
addCase('期間（不是期數）／預審中', { extra: { systemIssue: true, contractStatus: '預審中', modifyFields: '租賃期間' }, content: sysContent('預審中', '租賃期間'), nodes: ['契約書內容'] }, true);

// 實際案件（live-cases.json，唯讀快照）
const LIVE_CASES = existsSync(LIVE_CASES_PATH) ? JSON.parse(readFileSync(LIVE_CASES_PATH, 'utf8')) : [];
for (const c of LIVE_CASES) {
  const extra = c.system_issue === 'true'
    ? { systemIssue: true, contractStatus: c.contract_status, modifyFields: c.modify_fields || '' }
    : {};
  const row = { extra, content: c.content_start, nodes: c.nodes };
  const r = { transferExtra: extra, content: c.content_start, nodes: c.nodes };
  const isTerm = /期數/.test(String(c.modify_fields || ''));
  // 期數欄位 → 一律需管理員；其他維持快照中的現行結果
  addCase(`live#${c.id} ${c.modify_fields || '(無欄位)'}`.slice(0, 40), row, isTerm ? false : !!c.self_editable);
  if (!isTerm) assert.equal(oldRule(r), !!c.self_editable, `oracle 應與快照一致 #${c.id}`);
}

test('案件矩陣：預期值與規則實作一致（非期數＝原規則，期數＝需管理員）', () => {
  assert.ok(CASES.length > 120, `案件數 ${CASES.length}`);
  for (const c of CASES) {
    const r = { transferExtra: c.row.transferExtra, content: c.row.content, nodes: c.row.nodes };
    assert.equal(newRule(r), c.expectSelf, c.label);
    if (!/期數/.test(oracleFields(r))) assert.equal(oldRule(r), c.expectSelf, `非期數維持原規則：${c.label}`);
  }
  if (LIVE_CASES.length) {
    assert.ok(LIVE_CASES.some((c) => c.id === 926 && c.self_editable === true), '快照中 926 現行為可自行修改（誤判）');
  }
});

// ---------- jsdom 掛載 ----------
const doms = [];
test.after(() => { for (const d of doms) d.window.close(); });
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle(n = 30) { for (let i = 0; i < n; i++) await tick(); }

const READ_RPCS = new Set(['biz_system_change_for_me', 'biz_system_change_mine', 'biz_system_change_managers', 'biz_system_change_rentmgr_admins', 'biz_system_change_admins']);

function fullRow(base, over = {}) {
  return {
    status: 'pending', handlerLevel: 'manager', modifierName: '假處長乙', modifierTeam: '桃一處', handlerAdminName: '',
    authorName: '假業務甲', userId: 'fake-author-uid', team: '桃一處', address: '假地址', attachments: [], adminNote: '',
    createdAt: NOW_ISO, ...base, ...over,
  };
}

async function mount({ me, role, inbox = [], mine = [], gauge = 'pending', onWrite }) {
  const dom = new JSDOM(HTML, { url: 'https://toolbox.example.test/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  doms.push(dom);
  const w = dom.window;
  const writes = [];
  w.fetch = async (u) => { throw new Error('network blocked in test: ' + u); };
  w.confirm = () => true;
  w.alert = () => {};
  w.skyfunAuth = {
    getToken: () => 'fake-token-t249',
    getUser: () => ({ id: 'fake-me-uid', name: me, team: '桃一處' }),
    rpc: async (fn, args) => {
      if (!READ_RPCS.has(fn)) {
        writes.push({ fn, args });
        if (onWrite) return onWrite(fn, args);
        throw new Error('write rpc blocked in test: ' + fn);
      }
      if (fn === 'biz_system_change_for_me') return { ok: true, rows: inbox, transferred: [], completed: [], role: { name: me, team: '桃一處', title: '', role } };
      if (fn === 'biz_system_change_mine') return { ok: true, rows: mine };
      return { ok: true, managers: [{ name: '假處長乙', team: '桃一處' }], admins: [] };
    },
  };
  w.document.getElementById('page-business-system-change')?.classList.remove('hidden');
  w.eval(SCRIPT);
  await settle();
  const d = w.document;
  const g = d.querySelector(`#bsc-gauges [data-bsc-detail="${gauge}"]`);
  assert.ok(g, `應有 ${gauge} 儀表`);
  g.click();
  await settle();
  return { w, d, writes };
}

function itemOf(d, matchNo) {
  return Array.from(d.querySelectorAll('#bsc-detail-list article.bsc-item'))
    .find((a) => a.querySelector('.bsc-item-meta')?.textContent.includes(matchNo));
}
function superState(item, id) {
  const enabled = item.querySelector(`[data-bsc-xfer="super"][data-id="${id}"]`);
  const disabled = Array.from(item.querySelectorAll('button.bsc-xfer-btn[disabled]')).find((b) => b.textContent.trim() === '轉交管理員');
  const tip = item.querySelector('.bsc-self-edit-tip');
  return { enabled: !!enabled && !enabled.disabled, disabled: !!disabled, tip: tip ? tip.textContent : '' };
}

/** 以實際渲染判斷每個案件：可自行修改＝按鈕反灰＋黃色提示；需管理員＝按鈕可按、無提示 */
async function renderedVerdicts(view) {
  const ctx = await mount({ ...view.mount, inbox: CASES.map((c) => fullRow(c.row, view.over)) });
  const out = new Map();
  for (const c of CASES) {
    const item = itemOf(ctx.d, c.row.matchNo);
    assert.ok(item, `應渲染 ${c.label}`);
    const s = superState(item, c.row.id);
    assert.ok(s.enabled !== s.disabled, `${view.name}：${c.label} 轉交管理員按鈕應恰好一顆`);
    out.set(c.row.id, s);
  }
  assert.deepEqual(ctx.writes, []);
  return out;
}

const VIEWS = [
  { name: '處長（被指為修改人）', mount: { me: '假處長乙', role: 'manager' }, over: {} },
  { name: '行政（admin 層、指派給自己）', mount: { me: '假行政丙', role: 'admin' }, over: { handlerLevel: 'admin', handlerAdminName: '假行政丙' } },
  { name: '管理員（admin 層）', mount: { me: '假管理員', role: 'super' }, over: { handlerLevel: 'admin', handlerAdminName: '假行政丙' } },
  { name: '侯思廷（被指為修改人）', mount: { me: '侯思廷', role: 'admin' }, over: { modifierName: '侯思廷' } },
];

let FE_VERDICT = null; // id → 前端是否判定可自行修改（給 SQL 比對）
for (const view of VIEWS) {
  test(`渲染：${view.name} — 期數案件可轉交管理員且無黃色提示，非期數維持原規則`, async () => {
    const v = await renderedVerdicts(view);
    for (const c of CASES) {
      const s = v.get(c.row.id);
      if (c.expectSelf) {
        assert.equal(s.disabled, true, `${c.label} 應反灰`);
        assert.equal(s.tip, SELF_EDIT_MSG, `${c.label} 應有黃色提示`);
      } else {
        assert.equal(s.enabled, true, `${c.label} 轉交管理員應可按`);
        assert.equal(s.tip, '', `${c.label} 不應顯示「${SELF_EDIT_MSG}」`);
      }
    }
    if (!FE_VERDICT) FE_VERDICT = new Map(CASES.map((c) => [c.row.id, v.get(c.row.id).disabled]));
  });
}

test('渲染：案件 926 原樣 — 處長看得到可按的「轉交管理員」，沒有黃色提示', async () => {
  const c926 = CASES[0];
  const ctx = await mount({ me: '假處長乙', role: 'manager', inbox: [fullRow(c926.row)] });
  const html = ctx.d.getElementById('bsc-detail-list').innerHTML;
  assert.doesNotMatch(html, /此情況行政、主管（含處長）可自行修改/);
  assert.doesNotMatch(html, /bsc-xfer-btn is-disabled/);
  assert.match(html, new RegExp(`data-bsc-xfer="super" data-id="${c926.row.id}"`));
  assert.match(html, /data-bsc-xfer="admin"/, '處長原本就有轉交行政');
});

test('不擴大角色：非修改人的處長、指派給別人的行政、業務都看不到轉交管理員', async () => {
  const c926 = CASES[0];
  let ctx = await mount({ me: '假處長丁', role: 'manager', inbox: [fullRow(c926.row)] });
  assert.equal(ctx.d.querySelector('#bsc-detail-list [data-bsc-xfer="super"]'), null);
  ctx = await mount({ me: '假行政丙', role: 'admin', inbox: [fullRow(c926.row, { handlerLevel: 'admin', handlerAdminName: '假行政戊' })] });
  assert.equal(ctx.d.querySelector('#bsc-detail-list [data-bsc-xfer="super"]'), null);
  ctx = await mount({ me: '假管理員', role: 'super', inbox: [fullRow(c926.row)] }); // manager 層管理員原本就沒有
  assert.equal(ctx.d.querySelector('#bsc-detail-list [data-bsc-xfer="super"]'), null);
  ctx = await mount({ me: '假業務甲', role: 'guest', mine: [fullRow(c926.row, { userId: 'fake-me-uid' })], gauge: 'sent' });
  assert.equal(ctx.d.querySelector('#bsc-detail-list [data-bsc-xfer]'), null);
});

test('點「轉交管理員」：期數案件送出 transfer（p_to=super），不被前端擋下', async () => {
  const c926 = CASES[0];
  const ctx = await mount({
    me: '假處長乙', role: 'manager', inbox: [fullRow(c926.row)],
    onWrite: () => ({ ok: false, error: '測試攔截：未真的轉交' }),
  });
  ctx.d.querySelector(`[data-bsc-xfer="super"][data-id="${c926.row.id}"]`).click();
  await settle();
  assert.equal(ctx.writes.length, 1);
  assert.equal(ctx.writes[0].fn, 'biz_system_change_transfer');
  assert.equal(ctx.writes[0].args.p_to, 'super');
  assert.equal(ctx.writes[0].args.p_id, c926.row.id);
  assert.ok(!ctx.d.body.textContent.includes(SELF_EDIT_MSG), '不應出現可自行修改訊息');
  assert.ok(ctx.d.body.textContent.includes('測試攔截：未真的轉交'), '錯誤訊息來自攔截的 RPC');
});

// ---------- 重送（editNeedsSuper） ----------
async function openResubmit(row) {
  const ctx = await mount({ me: '假業務甲', role: 'guest', mine: [fullRow(row, { handlerLevel: 'author', userId: 'fake-me-uid', modifierName: '假處長乙' })], gauge: 'returned' });
  const btn = ctx.d.querySelector(`[data-bsc-edit="${row.id}"]`);
  assert.ok(btn, '應有修改並重新送出');
  btn.click();
  await settle();
  const modal = ctx.d.getElementById('bsc-edit-modal');
  assert.ok(modal && !modal.hidden, '重送視窗應開啟');
  return ctx;
}
const superBoxShown = (d) => d.getElementById('bsc-edit-super-box')?.hidden === false;
async function typeFields(ctx, v) {
  const el = ctx.d.getElementById('bsc-edit-modify-fields');
  el.value = v;
  el.dispatchEvent(new ctx.w.Event('input', { bubbles: true }));
  await settle(3);
}

test('重送：期數案件顯示「直接轉給管理員」，改成非期數後依原規則隱藏', async () => {
  const ctx = await openResubmit(CASES[0].row);
  assert.equal(ctx.d.getElementById('bsc-edit-modify-fields').value, '房客社宅期數');
  assert.equal(superBoxShown(ctx.d), true, '926 重送應可直接轉管理員');
  await typeFields(ctx, '房客電話');
  assert.equal(superBoxShown(ctx.d), false, '預審中房客電話維持可自行修改');
  for (const f of ['物件期數', '房客存摺 社宅期數', '轉期數']) {
    await typeFields(ctx, f);
    assert.equal(superBoxShown(ctx.d), true, f);
  }
  await typeFields(ctx, '房客存摺');
  assert.equal(superBoxShown(ctx.d), false, '房客存摺維持可自行修改');
  const chk = ctx.d.getElementById('bsc-edit-forward-super');
  await typeFields(ctx, '契約期數');
  chk.checked = true;
  chk.dispatchEvent(new ctx.w.Event('change', { bubbles: true }));
  await settle(3);
  assert.equal(ctx.d.getElementById('bsc-edit-modifier').disabled, true, '勾選直接轉管理員時修改人停用');
  assert.deepEqual(ctx.writes, []);
});

test('重送：舊單（非系統問題）填入期數欄位也可直接轉管理員；只在內容寫期數不算', async () => {
  const row = { id: 29001, matchNo: 'T249-OLD', transferExtra: {}, content: '舊單說明', nodes: ['合約'] };
  const ctx = await openResubmit(row);
  assert.equal(superBoxShown(ctx.d), false, '舊單原本不需管理員');
  await typeFields(ctx, '房客社宅期數');
  assert.equal(superBoxShown(ctx.d), true);
  await typeFields(ctx, '');
  const content = ctx.d.getElementById('bsc-edit-content');
  content.value = '內容提到轉期數';
  content.dispatchEvent(new ctx.w.Event('input', { bubbles: true }));
  await settle(3);
  assert.equal(superBoxShown(ctx.d), false, '只有內容提到期數維持原規則');
});

// ---------- 說明文字與版本 ----------
test('index.html 說明文字：期數一律管理員，移除「預審退件時可以自行修改」', () => {
  assert.doesNotMatch(HTML, /預審退件時可以自行修改/);
  assert.match(HTML, /<strong>期數（含轉期數）<\/strong>/);
  assert.match(HTML, /凡「要修改的欄位」含「期數」（房客社宅期數、物件社宅期數、社宅期數、物件期數、契約期數、轉期數等），只能由管理員修改/);
  assert.match(HTML, /不論契約狀態（含預審中、預審通過、預審退件），請由處長或行政按「轉交管理員」/);
  assert.match(HTML, /※ 「要修改的欄位」含「期數」.*不論契約狀態都不能自行修改，請轉交管理員。/);
  assert.equal((HTML.match(/只有「物件租金」、「提前解約」與「期數」相關的修改需管理員才能改/g) || []).length, 2, '新表單與重送對話框提示');
  assert.doesNotMatch(HTML, /只有「物件租金」與「提前解約」相關的修改需管理員才能改/);
  assert.match(HTML, /本案修改項目需管理員處理（期數欄位、提前解約、物件租金、物件押金或非可自行修改的系統問題）/);
});

test('index.html 的 biz-system-change.js 版本字串加 -t249', () => {
  const want = IS_PREVIEW
    ? 'biz-system-change.js?v=20261223-rel1223b-t224-20261224-t230-t248-t249"'
    : 'biz-system-change.js?v=20261223-rel1223b-t224-20261224-t230-t249"';
  assert.ok(HTML.includes(want), want);
  assert.equal((HTML.match(/biz-system-change\.js\?v=/g) || []).length, 1);
});

test('repo 不混入 T-248／591（測試版保留）', () => {
  if (IS_PREVIEW) {
    assert.match(SCRIPT, /canHouDirectorPatch/, '測試版保留 T-248');
    assert.ok(existsSync(path.join(ROOT, 'supabase/pending-t248-n4-admin-supp/apply.sql')));
  } else {
    assert.doesNotMatch(SCRIPT, /canHouDirectorPatch|T-248/);
    assert.ok(!existsSync(path.join(ROOT, 'supabase/pending-t248-n4-admin-supp')));
  }
});

// ---------- 後端 SQL（本機 PGlite） ----------
const PGLITE = process.env.PGLITE_PATH || '/workspace/t225-guild-daily-escalate/pglocal/node_modules/@electric-sql/pglite/dist/index.js';
const HAVE_PG = existsSync(PGLITE) && existsSync(LIVE_DEFS_PATH);
const LIVE_MD5 = '157daef931061c8369b126a7b619a666';

function liveBlock(defs, name) {
  const re = new RegExp(`-- ===== ${name} md5=[0-9a-f]+[^\\n]*\\n([\\s\\S]*?\\$function\\$\\n;)`);
  const m = defs.match(re);
  assert.ok(m, `live-defs 應有 ${name}`);
  return m[1];
}

test('SQL 檔案結構：只改 is_self_editable，rollback 逐字等於現行定義', () => {
  const apply = readFileSync(path.join(SQL_DIR, 'apply.sql'), 'utf8');
  const rollback = readFileSync(path.join(SQL_DIR, 'rollback.sql'), 'utf8');
  assert.equal((apply.match(/CREATE OR REPLACE FUNCTION/g) || []).length, 1);
  assert.match(apply, /CREATE OR REPLACE FUNCTION public\.biz_system_change_is_self_editable\(p_extra jsonb, p_content text, p_nodes jsonb\)/);
  assert.match(apply, /IMMUTABLE/);
  const applyCode = apply.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
  assert.doesNotMatch(applyCode, /SECURITY DEFINER|SET search_path|GRANT|REVOKE|DROP|ALTER/i, '不改屬性與權限');
  assert.doesNotMatch(apply + rollback, /eyJ|sb_secret|service_role_key|SUPABASE_ACCESS_TOKEN/i, '不得含金鑰');
  if (existsSync(LIVE_DEFS_PATH)) {
    const live = liveBlock(readFileSync(LIVE_DEFS_PATH, 'utf8'), 'biz_system_change_is_self_editable');
    assert.ok(rollback.includes(live), 'rollback 應逐字包含現行定義');
    const defs = readFileSync(LIVE_DEFS_PATH, 'utf8');
    assert.match(liveBlock(defs, 'biz_system_change_transfer'), /biz_system_change_is_self_editable\(v_row\.transfer_extra, v_row\.content, v_row\.nodes\)/);
    assert.match(liveBlock(defs, 'biz_system_change_resubmit'), /biz_system_change_is_self_editable\(v_new_extra, v_content, v_nodes\)/);
  }
  if (IS_PREVIEW) {
    const t248 = readFileSync(path.join(ROOT, 'supabase/pending-t248-n4-admin-supp/apply.sql'), 'utf8');
    assert.doesNotMatch(t248, /is_self_editable/, 'T-248 不動 is_self_editable（不衝突）');
  }
});

test('SQL（PGlite）：現行 → apply → rollback，與前端渲染結果一致', { skip: !HAVE_PG && 'PGlite 或 live-defs.sql 不存在' }, async () => {
  const defs = readFileSync(LIVE_DEFS_PATH, 'utf8');
  const LIVE = liveBlock(defs, 'biz_system_change_normalize_node') + '\n' + liveBlock(defs, 'biz_system_change_is_self_editable');
  const APPLY = readFileSync(path.join(SQL_DIR, 'apply.sql'), 'utf8');
  const ROLLBACK = readFileSync(path.join(SQL_DIR, 'rollback.sql'), 'utf8');
  const { PGlite } = await import(pathToFileURL(PGLITE).href);
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;\n${LIVE}
      revoke all on function public.biz_system_change_is_self_editable(jsonb, text, jsonb) from public;
      grant execute on function public.biz_system_change_is_self_editable(jsonb, text, jsonb) to anon, authenticated, service_role;`);
    const meta = async () => (await db.query(`select md5(prosrc) md5, prosecdef, provolatile, proconfig, proacl::text acl, proowner::regrole::text owner
      from pg_proc where proname = 'biz_system_change_is_self_editable'`)).rows;
    const evalAll = async () => {
      const out = new Map();
      for (const c of CASES) {
        const r = await db.query('select public.biz_system_change_is_self_editable($1::jsonb, $2, $3::jsonb) as v',
          [c.row.transferExtra == null ? null : JSON.stringify(c.row.transferExtra), c.row.content, JSON.stringify(c.row.nodes)]);
        out.set(c.row.id, r.rows[0].v);
      }
      return out;
    };
    const before = await meta();
    assert.equal(before.length, 1);
    assert.equal(before[0].md5, LIVE_MD5, '快照 md5 與 live-defs 標記一致');
    const liveRes = await evalAll();
    // 現行：926 誤判可自行修改；非期數 = 原規則
    assert.equal(liveRes.get(CASES[0].row.id), true, '現行後端把 926 判為可自行修改');
    for (const c of CASES) {
      const r = { transferExtra: c.row.transferExtra, content: c.row.content, nodes: c.row.nodes };
      assert.equal(liveRes.get(c.row.id), oldRule(r), `現行後端 = 原規則：${c.label}`);
    }

    await db.exec(APPLY);
    const after = await meta();
    assert.notEqual(after[0].md5, LIVE_MD5);
    assert.deepEqual({ ...after[0], md5: '' }, { ...before[0], md5: '' }, '屬性／權限／擁有者不變');
    const newRes = await evalAll();
    for (const c of CASES) {
      assert.equal(newRes.get(c.row.id), c.expectSelf, `apply 後：${c.label}`);
      if (FE_VERDICT) assert.equal(newRes.get(c.row.id), FE_VERDICT.get(c.row.id), `前後端一致：${c.label}`);
    }

    // apply 保護：現行定義已不是快照時中止且不改動
    await db.exec(ROLLBACK);
    await db.exec(`create or replace function public.biz_system_change_is_self_editable(p_extra jsonb, p_content text, p_nodes jsonb)
      returns boolean language sql immutable as $$ select false $$;`);
    await assert.rejects(db.exec(APPLY), /T-249 apply 中止/);
    await db.exec('rollback');
    assert.equal((await db.query("select prosrc from pg_proc where proname = 'biz_system_change_is_self_editable'")).rows[0].prosrc.trim(), 'select false');

    // rollback 完整還原
    await db.exec(LIVE);
    await db.exec(APPLY);
    await db.exec(ROLLBACK);
    assert.deepEqual(await meta(), before, 'rollback 後 md5／屬性／權限與現行相同');
    const rbRes = await evalAll();
    for (const c of CASES) assert.equal(rbRes.get(c.row.id), liveRes.get(c.row.id), `rollback 後 = 現行：${c.label}`);
  } finally {
    await db.close();
  }
});
