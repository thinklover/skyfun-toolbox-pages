/* 首頁「我的待辦」（2026-12-19）
 * node --test test/home-todos.test.mjs   （需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const JS = read('js/home-todos.js');
const INDEX = read('index.html');

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle(n = 12) { for (let i = 0; i < n; i += 1) await tick(); }

function makeDom({ user, data = {}, fail = [], token = 'TOKEN', caps = {} }) {
  const dom = new JSDOM('<!doctype html><body><section id="home-my-todos" hidden></section></body>', { runScripts: 'outside-only', url: 'https://toolbox.test/' });
  const w = dom.window;
  w.__calls = [];
  w.__pages = [];
  w.showPage = (p) => w.__pages.push(p);
  w.SKYFUN_NOTICE_ACK = { items: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }] };
  w.skyfunAuth = Object.assign({
    getToken: () => token,
    getUser: () => user,
    rpc: async (name) => {
      w.__calls.push(name);
      if (fail.includes(name)) throw new Error('boom ' + name);
      const d = data[name];
      return typeof d === 'function' ? d() : (d === undefined ? { ok: true, rows: [] } : d);
    },
  }, caps);
  w.eval(JS);
  return { w, doc: w.document, root: () => w.document.getElementById('home-my-todos') };
}
const sales = { name: '王業務', team: '桃一處', jobTitle: '業務專員' };

test('index.html：搜尋框之後、外部系統之前放置我的待辦，並載入 JS／CSS', () => {
  const s = INDEX.indexOf('id="home-search-wrap"');
  const t = INDEX.indexOf('id="home-my-todos"');
  const n = INDEX.indexOf('id="layout-header-links"');
  assert.ok(s > 0 && t > s && n > t);
  assert.match(INDEX, /js\/home-todos\.js\?v=20261219-hmt1/);
  assert.match(INDEX, /css\/home-todos\.css\?v=20261219-hmt1/);
});

test('角色對應的執行要點考試', () => {
  const { w } = makeDom({ user: sales });
  const T = w.HomeTodos._test;
  assert.equal(T.examFor({ name: '簡為倢', team: '桃一處', jobTitle: '營業處經理' }).page, 'bizsup-guide-exam');
  assert.equal(T.examFor({ name: '區協理甲', team: '北區', jobTitle: '營業區協理' }).page, 'bizsup-guide-exam');
  assert.equal(T.examFor({ name: '租管乙', team: '租賃管理部', jobTitle: '租管師' }).page, 'rentmanager-guide-exam');
  assert.equal(T.examFor({ name: '行政丙', team: '行政管理部', jobTitle: '行政專員' }).rpc, 'guide_exam_progress');
  assert.equal(T.examFor(sales).page, 'business-guide-exam');
  assert.equal(T.examFor({ name: '工讀丁', team: '桃一處', jobTitle: '工讀生' }), null);
});

test('5 類待辦彙總：公告、考試、服務之星、照會、財會與系統通報', async () => {
  const { w, root } = makeDom({ user: sales, data: {
    toolbox_notice_ack_mine: { ok: true, isSales: true, acks: [{ id: 'n1' }, { id: 'n2' }] },
    biz_guide_exam_progress: { ok: true, done: false, pendingRetake: true, items: [{ id: 1 }] },
    service_star_my: { ok: true, rows: [{ status: 'rejected' }, { status: 'reviewing' }, { status: 'qualified' }] },
    fin_report_receipt_endorse_mine: { ok: true, rows: [{ status: 'rejected' }, { status: 'submitted' }] },
    fin_report_mine: { ok: true, rows: [{ status: 'rejected' }, { status: 'submitted' }, { status: 'closed' }, { status: 'rejected', viaOffice: true }] },
    biz_system_change_mine: { ok: true, rows: [{ status: 'pending', handlerLevel: 'author' }, { status: 'pending', handlerLevel: 'manager' }, { status: 'done' }] },
  } });
  const r = await w.HomeTodos._test.collect(sales);
  const keys = r.items.map((i) => i.key);
  for (const k of ['notice-bonus', 'exam', 'star-rejected', 'star-review', 'endorse-rejected', 'endorse-open', 'fin-rejected', 'fin-open', 'bsc-returned', 'bsc-open']) assert.ok(keys.includes(k), k);
  assert.equal(r.items.find((i) => i.key === 'notice-bonus').count, 2);
  assert.equal(r.items.find((i) => i.key === 'fin-rejected').count, 1, '處長視角的 viaOffice 列不算自己的');
  assert.equal(r.items[0].tone, 'alert');
  await w.HomeTodos.reload();
  await settle();
  const txt = root().textContent;
  assert.match(txt, /你有 2 則公告未讀/);
  assert.match(txt, /財會專區通報 1 筆被退回/);
  assert.doesNotMatch(root().innerHTML, /錯誤|失敗/);
});

test('公告：非業務不列獎金公告；管理辦法只有應閱者未簽才列', async () => {
  const mgr = { name: '處長甲', team: '北一處', jobTitle: '營業處經理' };
  const a = makeDom({ user: mgr, data: { toolbox_notice_ack_mine: { ok: true, isSales: false, acks: [] } } });
  let r = await a.w.HomeTodos._test.loadNotices(mgr);
  assert.equal(r.map((i) => i.key).join(','), 'notice-doc');
  const b = makeDom({ user: mgr, data: { toolbox_notice_ack_mine: { ok: true, isSales: false, acks: [{ id: 'secretary-policy-1151012' }] } } });
  r = await b.w.HomeTodos._test.loadNotices(mgr);
  assert.equal(r.length, 0);
  const ex = { name: '林呈錡', team: '北二處', jobTitle: '營業處經理' };
  const c = makeDom({ user: ex, data: { toolbox_notice_ack_mine: { ok: true, isSales: false, acks: [] } } });
  assert.equal((await c.w.HomeTodos._test.loadNotices(ex)).length, 0);
  const d = makeDom({ user: mgr, data: { toolbox_notice_ack_mine: { ok: true, isSales: false, acks: [] }, toolbox_doc_ack_status: { ok: true, mustAck: false } } });
  assert.equal((await d.w.HomeTodos._test.loadNotices(mgr)).length, 0, '資料庫 mustAck=false 為準');
});

test('考試：已通過或免考不列；尚未作答列出', async () => {
  const a = makeDom({ user: sales, data: { biz_guide_exam_progress: { ok: true, done: true, items: [{}] } } });
  assert.equal((await a.w.HomeTodos._test.loadExam(sales)).length, 0);
  const b = makeDom({ user: sales, data: { biz_guide_exam_progress: { ok: true, done: false, pendingRetake: false, items: [] } } });
  assert.match((await b.w.HomeTodos._test.loadExam(sales))[0].text, /尚未作答/);
  const adm = { name: '行政丙', team: '行政管理部', jobTitle: '行政專員' };
  const c = makeDom({ user: adm, data: { guide_exam_progress: { ok: true, passed: 196, total: 196, items: [] } } });
  assert.equal((await c.w.HomeTodos._test.loadExam(adm)).length, 0);
  const d = makeDom({ user: adm, data: { guide_exam_progress: { ok: true, passed: 40, total: 196, items: [{}] } } });
  assert.equal((await d.w.HomeTodos._test.loadExam(adm))[0].page, 'admin-points');
});

test('權限過濾：不能進財會／租管專區時不查 fin_report_mine', async () => {
  const a = makeDom({ user: sales, caps: { canEnterFinanceZone: () => false, canEnterRentmanagerZone: () => false } });
  assert.equal((await a.w.HomeTodos._test.loadFin(sales)).length, 0);
  assert.ok(!a.w.__calls.includes('fin_report_mine'));
  const b = makeDom({ user: sales, caps: { canEnterFinanceZone: () => true } });
  await b.w.HomeTodos._test.loadFin(sales);
  assert.ok(b.w.__calls.includes('fin_report_mine'));
});

test('單一來源失敗容錯：其他待辦照常顯示，不出現錯誤字樣', async () => {
  const { w, root } = makeDom({ user: sales, fail: ['service_star_my', 'fin_report_mine'], data: {
    toolbox_notice_ack_mine: { ok: true, isSales: true, acks: [] },
    biz_guide_exam_progress: { ok: true, done: true },
  } });
  await w.HomeTodos.reload();
  await settle();
  assert.equal(Array.from(w.HomeTodos._state.failed).sort().join(','), 'fin,star');
  assert.match(root().textContent, /4 則公告未讀/);
  assert.doesNotMatch(root().innerHTML, /boom|失敗|錯誤/);
});

test('空待辦：顯示「目前沒有待處理事項」；只有處理中進度時可折疊', async () => {
  const a = makeDom({ user: sales, data: {
    toolbox_notice_ack_mine: { ok: true, isSales: true, acks: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }] },
    biz_guide_exam_progress: { ok: true, done: true },
  } });
  await a.w.HomeTodos.reload();
  await settle();
  assert.match(a.root().textContent, /目前沒有待處理事項/);
  const b = makeDom({ user: sales, data: {
    toolbox_notice_ack_mine: { ok: true, isSales: true, acks: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }] },
    biz_guide_exam_progress: { ok: true, done: true },
    fin_report_mine: { ok: true, rows: [{ status: 'processing' }] },
  } });
  await b.w.HomeTodos.reload();
  await settle();
  assert.ok(b.root().querySelector('details.hmt-fold'));
  assert.match(b.root().textContent, /1 項進度可查看/);
});

test('點擊直達對應頁面', async () => {
  const { w, root } = makeDom({ user: sales, data: {
    toolbox_notice_ack_mine: { ok: true, isSales: true, acks: [] },
    biz_guide_exam_progress: { ok: true, done: false, items: [] },
    fin_report_mine: { ok: true, rows: [{ status: 'rejected' }] },
    biz_system_change_mine: { ok: true, rows: [{ status: 'rejected' }] },
    fin_report_receipt_endorse_mine: { ok: true, rows: [{ status: 'rejected' }] },
    service_star_my: { ok: true, rows: [{ status: 'rejected' }] },
  } });
  await w.HomeTodos.reload();
  await settle();
  const btns = Array.from(root().querySelectorAll('[data-hmt-page]'));
  btns.forEach((b) => b.click());
  const pages = Array.from(w.__pages).sort();
  assert.equal(pages.join(','), ['biz-receipt-endorse', 'business-bonus', 'business-guide-exam', 'business-service-star', 'business-system-change', 'finance'].sort().join(','));
});

test('未登入：不顯示、不查詢', async () => {
  const { w, root } = makeDom({ user: {}, token: '' });
  await w.HomeTodos.reload();
  await settle();
  assert.equal(root().hidden, true);
  assert.equal(w.__calls.length, 0);
});
