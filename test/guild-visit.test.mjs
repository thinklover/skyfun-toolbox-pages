/* 公會實地訪查專區（工具箱意見回饋 #8，2026-12-19）
 * node --test test/guild-visit.test.mjs   （GV_WT 可指定工作目錄；需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.GV_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');

const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const GV_JS = read('js/guild-visit.js');
const HTML = read('index.html');
const SEARCH_JS = read('js/home-search.js');
const SQL_DIR = 'supabase/pending-guild-visit-20261219/';
const PREVIEW_KEY = 'skyfun_guild_visit_preview_v1';
const BANNER = '目前為測試預覽模式（尚未套用資料庫），所有資料僅暫存於本機、LINE 通知僅紀錄不實發';
const RPA = 'https://rpa.test';

const wait = (ms) => new Promise((r) => setTimeout(r, ms || 15));
async function settle() { for (let i = 0; i < 4; i += 1) await wait(10); }

/* ---------- 測試環境 ---------- */
function makeDom(o) {
  const opts = o || {};
  const vc = new VirtualConsole();
  const dom = new JSDOM('<!doctype html><body><div id="page-guild-visit"><button id="gv-back-btn"></button><div id="gv-root"></div></div></body>', {
    url: 'https://' + (opts.host || 'skyfun-toolbox-preview.pages.dev') + '/',
    runScripts: 'outside-only',
    virtualConsole: vc
  });
  const w = dom.window;
  const calls = [];
  const fetches = [];
  if (opts.preload) w.localStorage.setItem(PREVIEW_KEY, JSON.stringify(opts.preload));
  if (opts.session) w.sessionStorage.setItem('gv-back', opts.session);
  if (opts.rpc !== null) {
    w.skyfunAuth = {
      getToken: () => 'tok-gv',
      getUser: () => ({ id: 'u-me', name: '測試行政' }),
      rpc: async (name, args) => {
        calls.push([name, JSON.parse(JSON.stringify(args || {}))]);
        return opts.rpc(name, args);
      }
    };
  }
  w.SKYFUN_RPA_BASE = RPA;
  w.fetch = async (url, init) => {
    fetches.push({ url: String(url), headers: (init && init.headers) || {} });
    if (!opts.fetch) throw new Error('unexpected fetch');
    return opts.fetch(String(url), init);
  };
  w.confirm = () => true;
  w.showPage = (p) => { w.__shown = p; };
  w.eval(GV_JS);
  const root = w.document.getElementById('gv-root');
  return { w, root, calls, fetches, doc: w.document };
}
const click = (w, el) => { assert.ok(el, '找不到要點的元素'); el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
function setVal(w, form, name, value) {
  const el = form.elements[name];
  assert.ok(el, '找不到欄位 ' + name);
  if (el.type === 'checkbox') el.checked = !!value; else el.value = value;
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
}
const act = (root, a, extra) => root.querySelector('[data-gv-act="' + a + '"]' + (extra || ''));
const flash = (root) => (root.querySelector('#gv-flash') || {}).textContent || '';
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const missing = () => { const e = new Error('Could not find the function public.guild_visit_init(p_token) in the schema cache'); e.code = 'PGRST202'; throw e; };
const ymd = (d) => d.toISOString().slice(0, 10);
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

/* 真實 RPC 模式用的假資料庫 */
function fakeDb(o) {
  const opts = o || {};
  const items = (opts.items || []).map((x) => ({ ...x }));
  let seq = items.length;
  const actor = opts.actor || { uid: 'u-me', name: '測試行政', isAdmin: true, isAssoc: false, isManager: false, isSuper: true };
  const managers = [{ uid: 'm-1', name: '處長甲', team: '北一處', lineBound: true }, { uid: 'm-2', name: '處長乙', team: '桃一處', lineBound: false }];
  const sales = [{ uid: 's-1', name: '業務甲', team: '北一處' }, { uid: 's-2', name: '業務乙', team: '桃一處' }];
  const assocs = [{ uid: 'a-1', name: '林敬國', lineBound: true }, { uid: 'a-2', name: '林昕伶', lineBound: true }];
  const find = (id) => items.find((x) => x.id === id);
  return async (name, args) => {
    if (name === 'guild_visit_init') return { ok: true, actor, assocs, managers, sales, items };
    if (name === 'guild_visit_create') {
      const p = args.p_payload;
      seq += 1;
      const it = { id: seq, status: 'assigned_assoc', ...p, assocName: assocs.find((a) => a.uid === p.assocUid).name, adminName: actor.name, createdAt: new Date().toISOString() };
      items.unshift(it);
      return { ok: true, item: it, notify: { sent: !args.p_test, testMode: !!args.p_test } };
    }
    if (name === 'guild_visit_assign_manager') {
      const it = find(args.p_id);
      const m = managers.find((x) => x.uid === args.p_manager_uid);
      Object.assign(it, { status: 'assigned_manager', managerUid: m.uid, managerName: m.name, managerOffice: m.team, supervisorReply: args.p_reply || it.supervisorReply });
      return { ok: true, item: { ...it }, notify: { sent: !args.p_test, testMode: !!args.p_test } };
    }
    if (name === 'guild_visit_manager_submit') {
      const it = find(args.p_id);
      Object.assign(it, { status: 'manager_replied', ...args.p_payload });
      return { ok: true, item: { ...it }, notify: { sent: !args.p_test, testMode: !!args.p_test } };
    }
    if (name === 'guild_visit_notify_guild') { const it = find(args.p_id); it.status = 'guild_notified'; return { ok: true, item: { ...it } }; }
    if (name === 'guild_visit_close') { const it = find(args.p_id); it.status = 'closed'; return { ok: true, item: { ...it } }; }
    throw new Error('unknown rpc ' + name);
  };
}
const baseItem = (over) => ({
  id: 1, status: 'assigned_assoc', visitDateStart: day(5), visitDateEnd: day(10), confirmedVisitDate: '',
  visitTimeStart: '10:00', visitTimeEnd: '12:00', confirmedVisitTime: '', allowSalesPickAddress: true, address: '', matchNo: '',
  dispatchNote: '', attendSalesUid: null, attendSalesName: '', adminUid: 'u-me', adminName: '測試行政',
  assocUid: 'a-1', assocName: '林敬國', guildName: '台北市租賃住宅服務商業同業公會', city: '臺北市',
  managerUid: null, managerName: '', managerOffice: '', supervisorReply: '', createdAt: new Date().toISOString(), ...over
});

/* ---------- 1. index.html 入口、路由、權限 ---------- */
test('index.html：行政專區與業務主管專區都有入口卡片，記錄返回來源並開 guild-visit', () => {
  const dom = new JSDOM(HTML);
  const d = dom.window.document;
  const adz = d.getElementById('adz-guild-visit-card');
  const bz = d.getElementById('bz-guild-visit-card');
  assert.ok(adz && bz, '兩張入口卡片都要存在');
  assert.ok(d.getElementById('page-administration').contains(adz), '行政卡在 #page-administration 內');
  assert.ok(d.getElementById('page-biz-supervisor').contains(bz), '業務主管卡在 #page-biz-supervisor 內');
  assert.match(adz.textContent, /公會實地訪查專區/);
  assert.match(bz.textContent, /公會實地訪查專區/);
  assert.match(adz.getAttribute('onclick'), /sessionStorage\.setItem\('gv-back',\s*'administration'\);\s*showPage\('guild-visit'\)/);
  assert.match(bz.getAttribute('onclick'), /sessionStorage\.setItem\('gv-back',\s*'biz-supervisor'\);\s*showPage\('guild-visit'\)/);
  const page = d.getElementById('page-guild-visit');
  assert.ok(page, '頁面容器');
  assert.equal(page.className, 'hidden max-w-7xl mx-auto space-y-4');
  assert.ok(page.querySelector('#gv-root'), '掛載點');
  assert.ok(page.querySelector('#gv-back-btn'), '返回按鈕');
});

test('index.html：快取字串 gv2、SEARCH_INDEX、PAGE_MAP、隱藏清單、權限守門與 onShow', () => {
  assert.ok(HTML.includes('./css/guild-visit.css?v=20261219-gv2'));
  assert.ok(HTML.includes('./js/guild-visit.js?v=20261219-gv2'));
  assert.ok(!HTML.includes('guild-visit.css?v=20261219-gv1') && !HTML.includes('guild-visit.js?v=20261219-gv1'), '不再引用 gv1');
  const si = /\{ page: 'guild-visit', title: '公會實地訪查專區',[^\n]*keywords: '([^']*)' \}/.exec(HTML);
  assert.ok(si, 'SEARCH_INDEX 項目');
  for (const kw of ['公會', '實地訪查', '訪查', '派案', '區協理', '處長', '業務', '行政']) assert.ok(si[1].split(' ').includes(kw), '關鍵字 ' + kw);
  assert.match(HTML, /'guild-visit': 'page-guild-visit',/);
  const hidden = HTML.split('\n').find((l) => l.includes("'page-complaint-desk', 'page-guild-visit'"));
  assert.ok(hidden, 'page-guild-visit 在頁面隱藏清單');
  const guard = /if \(pageName === 'guild-visit'\) \{([\s\S]*?)\n            \}\n/.exec(HTML);
  assert.ok(guard, '權限守門區塊');
  assert.match(guard[1], /window\.skyfunAuth\?\.canEnterAdminZone\?\.\(\)/);
  assert.match(guard[1], /window\.skyfunAuth\?\.canEnterBizSupervisor\?\.\(\)/);
  assert.match(guard[1], /window\.alert\('公會實地訪查專區僅限行政專區與業務主管專區權限使用。'\);\s*pageName = 'home';/);
  assert.match(HTML, /if \(pageName === 'guild-visit'\) window\.GuildVisit\?\.onShow\?\.\(\);/);
  // 首頁搜尋：業務主管也搜得到
  assert.match(SEARCH_JS, /page === 'guild-visit'[\s\S]{0,200}canEnterAdminZone[\s\S]{0,120}canEnterBizSupervisor/);
});

test('返回按鈕依 gv-back 回到行政專區／業務主管專區，預設回首頁', async () => {
  for (const [from, target, label] of [['administration', 'administration', '返回行政專區'], ['biz-supervisor', 'biz-supervisor', '返回業務主管專區'], ['', 'home', '返回首頁']]) {
    const { w, doc } = makeDom({ rpc: missing, session: from || undefined });
    await w.GuildVisit.onShow();
    const btn = doc.getElementById('gv-back-btn');
    assert.match(btn.textContent, new RegExp(label));
    click(w, btn);
    assert.equal(w.__shown, target);
  }
});

/* ---------- 2. 降級預覽模式：完整 5 階段 ---------- */
test('預覽模式：找不到 RPC 自動降級，顯示橫幅、內建名單與範例案件', async () => {
  const { w, root, calls } = makeDom({ rpc: missing });
  await w.GuildVisit.onShow();
  assert.equal(w.GuildVisit._state.mode, 'preview');
  assert.ok(root.querySelector('#gv-preview-banner').textContent.includes(BANNER));
  assert.deepEqual(calls.map((c) => c[0]), ['guild_visit_init']);
  assert.equal(root.querySelectorAll('[data-gv-row]').length, 1, '1 筆範例案件');
  assert.ok(w.localStorage.getItem(PREVIEW_KEY), '寫入 localStorage');
  click(w, act(root, 'toggle-create'));
  const opts = Array.from(root.querySelector('[data-gv-form="create"] select[name="assocUid"]').options).map((o) => o.textContent);
  for (const n of ['林敬國', '林昕伶', '郭涵菲', '葉芮恩']) assert.ok(opts.some((t) => t.includes(n)), '區協理 ' + n);
  assert.equal(opts.filter((t) => !t.includes('請選擇')).length, 4, '區協理下拉只有 4 位');
  assert.ok(!opts.some((t) => t.includes('蘇崇瑋')), '區協理下拉不含蘇崇瑋');
  assert.deepEqual(Array.from(w.GuildVisit._state.assocs, (a) => a.name), ['林敬國', '林昕伶', '郭涵菲', '葉芮恩'], '預覽區協理名單 4 位');
  const cityOpts = root.querySelectorAll('[data-gv-form="create"] select[name="city"] option');
  assert.equal(cityOpts.length, 23, '22 縣市＋請選擇');
  // 模擬 LINE 紀錄
  assert.match(root.querySelector('#gv-log').textContent, /模擬 LINE 通知紀錄/);
});

test('預覽模式：建檔 → 派處長 → 處長回覆 → 通知公會 → 結案（11 欄位、業務自行挑選地址、模擬 LINE）', async () => {
  const { w, root, calls } = makeDom({ rpc: missing });
  await w.GuildVisit.onShow();
  const S = w.GuildVisit._state;

  // Step 1 行政建檔
  click(w, act(root, 'toggle-create'));
  let form = root.querySelector('[data-gv-form="create"]');
  setVal(w, form, 'visitDateStart', day(3));
  setVal(w, form, 'visitDateEnd', day(9));
  setVal(w, form, 'visitTimeStart', '09:30');
  setVal(w, form, 'visitTimeEnd', '17:00');
  setVal(w, form, 'allowSalesPickAddress', true);
  setVal(w, form, 'city', '新北市');
  setVal(w, form, 'guildSel', '其他');
  assert.equal(form.elements.guildCustom.disabled, false, '選其他可自訂');
  setVal(w, form, 'guildCustom', '新竹縣租賃住宅服務商業同業公會');
  setVal(w, form, 'dispatchNote', '請攜帶租約影本');
  // 少接案區協理 → 擋下
  click(w, act(root, 'create-submit'));
  await settle();
  assert.match(flash(root), /請選擇接案區協理/);
  assert.equal(S.items.length, 1);
  setVal(w, form, 'assocUid', 'pv-assoc-2');
  click(w, act(root, 'create-submit'));
  await settle();
  assert.equal(S.items.length, 2, '新增一筆');
  let it = S.items[0];
  assert.equal(it.status, 'assigned_assoc');
  assert.equal(it.visitDateStart, day(3));
  assert.equal(it.visitDateEnd, day(9));
  assert.equal(it.visitTimeStart, '09:30');
  assert.equal(it.visitTimeEnd, '17:00');
  assert.equal(it.allowSalesPickAddress, true);
  assert.equal(it.address, '');
  assert.equal(it.dispatchNote, '請攜帶租約影本');
  assert.equal(it.assocName, '林昕伶');
  assert.equal(it.adminName, '測試行政');
  assert.equal(it.guildName, '新竹縣租賃住宅服務商業同業公會');
  assert.equal(it.city, '新北市');
  assert.match(flash(root), /預覽模式：已記錄模擬 LINE 通知/);
  assert.equal(S.log[0].event, '行政建檔 → 通知區協理');
  assert.deepEqual([...S.log[0].to], ['林昕伶']);
  assert.match(S.log[0].text, /【星鴻工具箱｜公會實地訪查派案】/);
  assert.equal(root.querySelector('[data-gv-form="create"]'), null, '送出後收合表單');

  // 詳情 11 欄位
  click(w, root.querySelector('[data-gv-row="' + it.id + '"]'));
  const labels = Array.from(root.querySelectorAll('#gv-detail dt')).map((x) => x.textContent);
  for (const l of ['① 訪查日期區間', '② 訪查時間區間', '③ 訪查地址', '④ 派案注意事項', '⑤ 到場業務', '⑥ 派案行政', '⑦ 接案區協理', '⑧ 所屬公會', '⑨ 縣市', '⑩ 處長', '⑪ 主管回覆']) {
    assert.ok(labels.includes(l), '詳情欄位 ' + l);
  }
  assert.match(root.querySelector('#gv-detail').textContent, /業務自行挑選/);

  // Step 2 區協理派處長
  form = root.querySelector('[data-gv-form="assign"]');
  const mgrOpts = Array.from(form.elements.managerUid.options).map((o) => o.textContent);
  assert.ok(mgrOpts.includes('桃一處｜示範處長乙'), '處長顯示「營業處｜姓名」');
  setVal(w, form, 'managerUid', 'pv-mgr-2');
  setVal(w, form, 'supervisorReply', '請桃一處安排');
  click(w, act(root, 'assign-submit'));
  await settle();
  it = S.items.find((x) => x.id === it.id);
  assert.equal(it.status, 'assigned_manager');
  assert.equal(it.managerName, '示範處長乙');
  assert.equal(it.managerOffice, '桃一處');
  assert.equal(it.supervisorReply, '請桃一處安排');
  assert.ok(it.assignedManagerAt);
  assert.equal(S.log[0].event, '區協理派案 → 通知處長');
  assert.deepEqual([...S.log[0].to], ['桃一處｜示範處長乙']);

  // Step 3 處長回覆：日期超出區間要擋
  form = root.querySelector('[data-gv-form="mgr"]');
  assert.equal(form.elements.confirmedVisitDate.min, day(3));
  assert.equal(form.elements.confirmedVisitDate.max, day(9));
  assert.equal(form.elements.confirmedVisitDate.value, day(3), '預設區間第一天');
  setVal(w, form, 'confirmedVisitDate', day(12));
  setVal(w, form, 'confirmedVisitTime', '14:00');
  setVal(w, form, 'address', '新北市板橋區文化路一段1號');
  setVal(w, form, 'attendSalesName', '示範業務陳小華');
  click(w, act(root, 'manager-submit'));
  await settle();
  assert.match(flash(root), /實際配合日期需在訪查日期區間內/);
  assert.equal(S.items.find((x) => x.id === it.id).status, 'assigned_manager');
  setVal(w, form, 'confirmedVisitDate', day(5));
  setVal(w, form, 'supervisorReply', '已安排業務到場');
  click(w, act(root, 'manager-submit'));
  await settle();
  it = S.items.find((x) => x.id === it.id);
  assert.equal(it.status, 'manager_replied');
  assert.equal(it.confirmedVisitDate, day(5));
  assert.equal(it.confirmedVisitTime, '14:00');
  assert.equal(it.address, '新北市板橋區文化路一段1號');
  assert.equal(it.attendSalesName, '示範業務陳小華');
  assert.equal(it.attendSalesUid, 'pv-sales-2', '比對名單帶 uid');
  assert.equal(it.supervisorReply, '已安排業務到場');
  assert.equal(S.log[0].event, '處長回覆 → 通知建檔行政');
  assert.deepEqual([...S.log[0].to], ['測試行政']);

  // Step 4 通知公會
  click(w, act(root, 'notify-guild'));
  await settle();
  it = S.items.find((x) => x.id === it.id);
  assert.equal(it.status, 'guild_notified');
  assert.ok(it.guildNotifiedAt);
  assert.equal(it.guildNotifiedByName, '測試行政');

  // Step 5 結案
  click(w, act(root, 'close'));
  await settle();
  it = S.items.find((x) => x.id === it.id);
  assert.equal(it.status, 'closed');
  assert.ok(it.closedAt);
  assert.equal(it.closedByName, '測試行政');
  assert.equal(act(root, 'close'), null, '結案後沒有操作按鈕');

  // 全程只呼叫 init（不碰任何會發 LINE 的 RPC），資料寫在 localStorage
  assert.deepEqual(calls.map((c) => c[0]), ['guild_visit_init']);
  const saved = JSON.parse(w.localStorage.getItem(PREVIEW_KEY));
  assert.equal(saved.items.find((x) => x.id === it.id).status, 'closed');
  assert.ok(saved.log.length >= 4);
  assert.match(root.querySelector('#gv-log').textContent, /處長回覆 → 通知建檔行政/);
});

test('預覽模式：未勾業務自行挑選時地址必填；重設預覽資料', async () => {
  const { w, root } = makeDom({ rpc: missing });
  await w.GuildVisit.onShow();
  click(w, act(root, 'toggle-create'));
  const form = root.querySelector('[data-gv-form="create"]');
  setVal(w, form, 'visitDateStart', day(1));
  setVal(w, form, 'visitDateEnd', day(2));
  setVal(w, form, 'visitTimeStart', '10:00');
  setVal(w, form, 'visitTimeEnd', '11:00');
  setVal(w, form, 'assocUid', 'pv-assoc-1');
  setVal(w, form, 'guildSel', '台北市租賃住宅服務商業同業公會');
  setVal(w, form, 'city', '臺北市');
  click(w, act(root, 'create-submit'));
  await settle();
  assert.match(flash(root), /請填寫訪查地址/);
  setVal(w, form, 'address', '台中市西屯區台灣大道三段99號');
  click(w, act(root, 'create-submit'));
  await settle();
  assert.equal(w.GuildVisit._state.items.length, 2);
  click(w, act(root, 'reset-preview'));
  assert.equal(w.GuildVisit._state.items.length, 1, '重設回範例案件');
});

/* ---------- 3. 真實 RPC 模式 ---------- */
async function runDbFlow(host) {
  const env = makeDom({ host, rpc: fakeDb() });
  const { w, root, calls } = env;
  await w.GuildVisit.onShow();
  assert.equal(w.GuildVisit._state.mode, 'db');
  assert.equal(root.querySelector('#gv-preview-banner'), null, '真實模式沒有預覽橫幅');
  click(w, act(root, 'toggle-create'));
  let form = root.querySelector('[data-gv-form="create"]');
  setVal(w, form, 'visitDateStart', day(2));
  setVal(w, form, 'visitDateEnd', day(6));
  setVal(w, form, 'visitTimeStart', '10:00');
  setVal(w, form, 'visitTimeEnd', '15:00');
  setVal(w, form, 'address', '臺北市大安區復興南路一段1號');
  setVal(w, form, 'city', '臺北市');
  setVal(w, form, 'guildSel', '台北市租賃住宅服務商業同業公會');
  setVal(w, form, 'assocUid', 'a-1');
  setVal(w, form, 'attendSalesName', '業務甲');
  click(w, act(root, 'create-submit'));
  await settle();
  const create = calls.find((c) => c[0] === 'guild_visit_create');
  assert.ok(create, '呼叫 guild_visit_create');
  assert.equal(create[1].p_token, 'tok-gv');
  assert.equal(create[1].p_payload.assocUid, 'a-1');
  assert.equal(create[1].p_payload.attendSalesUid, 's-1', '名單比對帶 uid');
  assert.equal(create[1].p_payload.allowSalesPickAddress, false);
  const id = w.GuildVisit._state.items[0].id;
  click(w, root.querySelector('[data-gv-row="' + id + '"]'));
  form = root.querySelector('[data-gv-form="assign"]');
  setVal(w, form, 'managerUid', 'm-1');
  click(w, act(root, 'assign-submit'));
  await settle();
  const assign = calls.find((c) => c[0] === 'guild_visit_assign_manager');
  assert.equal(assign[1].p_manager_uid, 'm-1');
  assert.equal(assign[1].p_id, id);
  form = root.querySelector('[data-gv-form="mgr"]');
  assert.ok(form, '全權可代處長送出');
  assert.equal(form.elements.address, undefined, '已有地址且未勾業務挑選：不再顯示地址欄');
  setVal(w, form, 'confirmedVisitDate', day(3));
  setVal(w, form, 'confirmedVisitTime', '11:00');
  click(w, act(root, 'manager-submit'));
  await settle();
  const submit = calls.find((c) => c[0] === 'guild_visit_manager_submit');
  assert.equal(submit[1].p_payload.confirmedVisitDate, day(3));
  assert.equal(submit[1].p_payload.attendSalesName, '業務甲');
  click(w, act(root, 'notify-guild'));
  await settle();
  click(w, act(root, 'close'));
  await settle();
  assert.equal(w.GuildVisit._state.items[0].status, 'closed');
  const notify = calls.find((c) => c[0] === 'guild_visit_notify_guild');
  const close = calls.find((c) => c[0] === 'guild_visit_close');
  assert.deepEqual(Object.keys(notify[1]).sort(), ['p_id', 'p_token']);
  assert.deepEqual(Object.keys(close[1]).sort(), ['p_id', 'p_token']);
  return { create, assign, submit, env };
}

test('真實 RPC：非正式站所有會發 LINE 的 RPC 自動帶 p_test: true', async () => {
  const { create, assign, submit, env } = await runDbFlow('skyfun-toolbox-preview.pages.dev');
  assert.equal(create[1].p_test, true);
  assert.equal(assign[1].p_test, true);
  assert.equal(submit[1].p_test, true);
  assert.equal(env.w.GuildVisit.isProdHost(), false);
});

test('真實 RPC：正式站 toolbox.skyfunsystem.com 帶 p_test: false', async () => {
  const { create, assign, submit, env } = await runDbFlow('toolbox.skyfunsystem.com');
  assert.equal(create[1].p_test, false);
  assert.equal(assign[1].p_test, false);
  assert.equal(submit[1].p_test, false);
  assert.equal(env.w.GuildVisit.isProdHost(), true);
});

test('真實 RPC：其他錯誤不降級預覽；區協理只看到派給自己的操作', async () => {
  const boom = makeDom({ rpc: async () => { throw new Error('網路逾時'); } });
  await boom.w.GuildVisit.onShow();
  assert.equal(boom.w.GuildVisit._state.mode, 'error');
  assert.equal(boom.root.querySelector('#gv-preview-banner'), null);
  assert.match(boom.root.textContent, /載入失敗/);

  const assocActor = { uid: 'a-2', name: '林昕伶', isAdmin: false, isAssoc: true, isManager: false, isSuper: false };
  const { w, root } = makeDom({ rpc: fakeDb({ actor: assocActor, items: [baseItem({ id: 1, assocUid: 'a-1' }), baseItem({ id: 2, assocUid: 'a-2', assocName: '林昕伶' })] }) });
  await w.GuildVisit.onShow();
  assert.equal(act(root, 'toggle-create'), null, '區協理不能建檔');
  click(w, root.querySelector('[data-gv-row="1"]'));
  assert.equal(root.querySelector('[data-gv-form="assign"]'), null, '不是派給自己的不能派');
  click(w, root.querySelector('[data-gv-row="2"]'));
  assert.ok(root.querySelector('[data-gv-form="assign"]'), '派給自己的可以派處長');
  assert.equal(act(root, 'notify-guild'), null);
});

test('公司系統地址查詢：帶入地址／縣市／媒合編號／到場業務，並帶 X-Skyfun-Session', async () => {
  const { w, root, fetches } = makeDom({
    rpc: fakeDb(),
    fetch: (url) => {
      if (url.includes('/termination/address-search')) return jsonRes(200, { ok: true, addresses: ['台北市中山區南京東路二段100號5樓', '台北市中山區南京東路二段100號6樓'] });
      if (url.includes('/termination/lookup')) return jsonRes(200, { ok: true, record: { address: '台北市中山區南京東路二段100號5樓', matchNo: 'M-115-0001', salesName: '業務甲' } });
      return jsonRes(404, {});
    }
  });
  await w.GuildVisit.onShow();
  click(w, act(root, 'toggle-create'));
  const form = root.querySelector('[data-gv-form="create"]');
  setVal(w, form, 'address', '南京東路二段100號');
  click(w, act(root, 'lookup', '[data-scope="create"]'));
  await settle();
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, RPA + '/termination/address-search?q=' + encodeURIComponent('南京東路二段100號'));
  assert.equal(fetches[0].headers['X-Skyfun-Session'], 'tok-gv');
  const picks = root.querySelectorAll('[data-gv-act="pick-addr"]');
  assert.equal(picks.length, 2);
  click(w, picks[0]);
  await settle();
  assert.equal(fetches.length, 2);
  assert.equal(fetches[1].url, RPA + '/termination/lookup?address=' + encodeURIComponent('台北市中山區南京東路二段100號5樓'));
  assert.equal(fetches[1].headers['X-Skyfun-Session'], 'tok-gv');
  assert.equal(form.elements.address.value, '台北市中山區南京東路二段100號5樓');
  assert.equal(form.elements.city.value, '臺北市', '縣市自動推斷');
  assert.equal(form.elements.matchNo.value, 'M-115-0001');
  assert.equal(form.elements.attendSalesName.value, '業務甲');
  assert.equal(form.elements.attendSalesUid.value, 's-1', '比對帳號名單');
  assert.match(root.querySelector('[data-gv-matchno]').textContent, /M-115-0001/);

  // 系統業務不在名單：保留姓名、uid 清空
  const env2 = makeDom({
    rpc: fakeDb(),
    fetch: (url) => url.includes('address-search')
      ? jsonRes(200, { ok: true, addresses: [{ address: '高雄市前鎮區中山二路1號' }] })
      : jsonRes(200, { ok: true, record: { matchNo: '', agentName: '不在名單的人' } })
  });
  await env2.w.GuildVisit.onShow();
  click(env2.w, act(env2.root, 'toggle-create'));
  const f2 = env2.root.querySelector('[data-gv-form="create"]');
  setVal(env2.w, f2, 'address', '中山二路1號');
  click(env2.w, act(env2.root, 'lookup', '[data-scope="create"]'));
  await settle();
  click(env2.w, env2.root.querySelector('[data-gv-act="pick-addr"]'));
  await settle();
  assert.equal(f2.elements.city.value, '高雄市');
  assert.equal(f2.elements.attendSalesName.value, '不在名單的人');
  assert.equal(f2.elements.attendSalesUid.value, '');
  assert.match(env2.root.querySelector('[data-gv-lookup-status="create"]').textContent, /不在帳號名單/);
});

for (const code of [403, 429, 500]) {
  test('公司系統地址查詢：HTTP ' + code + ' 立刻中止、不重試、提示改手動填寫', async () => {
    const { w, root, fetches } = makeDom({ rpc: fakeDb(), fetch: () => jsonRes(code, { ok: false, error: 'x' }) });
    await w.GuildVisit.onShow();
    click(w, act(root, 'toggle-create'));
    const form = root.querySelector('[data-gv-form="create"]');
    setVal(w, form, 'address', '南京東路二段100號');
    click(w, act(root, 'lookup', '[data-scope="create"]'));
    await settle();
    await wait(50);
    assert.equal(fetches.length, 1, '只打一次，不重試');
    const st = root.querySelector('[data-gv-lookup-status="create"]').textContent;
    assert.match(st, new RegExp('HTTP ' + code));
    assert.match(st, /已停止，未重試/);
    assert.match(st, /手動填寫/);
    assert.equal(root.querySelectorAll('[data-gv-act="pick-addr"]').length, 0);
  });
}

test('公司系統明細查詢（/termination/lookup）遇 429 也立刻中止，只保留已選地址', async () => {
  const { w, root, fetches } = makeDom({
    rpc: fakeDb(),
    fetch: (url) => url.includes('address-search') ? jsonRes(200, { ok: true, addresses: ['新北市板橋區文化路一段1號'] }) : jsonRes(429, {})
  });
  await w.GuildVisit.onShow();
  click(w, act(root, 'toggle-create'));
  const form = root.querySelector('[data-gv-form="create"]');
  setVal(w, form, 'address', '文化路一段1號');
  click(w, act(root, 'lookup', '[data-scope="create"]'));
  await settle();
  click(w, root.querySelector('[data-gv-act="pick-addr"]'));
  await settle();
  await wait(50);
  assert.equal(fetches.length, 2);
  assert.equal(form.elements.address.value, '新北市板橋區文化路一段1號');
  assert.equal(form.elements.city.value, '新北市');
  assert.match(root.querySelector('[data-gv-lookup-status="create"]').textContent, /HTTP 429[\s\S]*已停止，未重試/);
});

test('處長回覆（業務自行挑選地址）：可在 Step 3 查公司系統帶入地址與到場業務', async () => {
  const mgrActor = { uid: 'm-1', name: '處長甲', isAdmin: false, isAssoc: false, isManager: true, isSuper: false };
  const { w, root, calls } = makeDom({
    host: 'toolbox.skyfunsystem.com',
    rpc: fakeDb({ actor: mgrActor, items: [baseItem({ id: 7, status: 'assigned_manager', managerUid: 'm-1', managerName: '處長甲', managerOffice: '北一處' })] }),
    fetch: (url) => url.includes('address-search')
      ? jsonRes(200, { ok: true, addresses: ['臺北市信義區松仁路1號'] })
      : jsonRes(200, { ok: true, record: { address: '臺北市信義區松仁路1號', matchNo: 'M-9', handlerName: '業務乙' } })
  });
  await w.GuildVisit.onShow();
  click(w, root.querySelector('[data-gv-row="7"]'));
  assert.equal(root.querySelector('[data-gv-form="assign"]'), null, '處長不能派處長');
  const form = root.querySelector('[data-gv-form="mgr"]');
  setVal(w, form, 'address', '松仁路1號');
  click(w, act(root, 'lookup', '[data-scope="mgr"]'));
  await settle();
  click(w, root.querySelector('[data-gv-act="pick-addr"][data-scope="mgr"]'));
  await settle();
  setVal(w, form, 'confirmedVisitTime', '15:30');
  click(w, act(root, 'manager-submit'));
  await settle();
  const submit = calls.find((c) => c[0] === 'guild_visit_manager_submit');
  assert.deepEqual(submit[1].p_payload, {
    confirmedVisitDate: day(5), confirmedVisitTime: '15:30', attendSalesName: '業務乙', attendSalesUid: 's-2',
    supervisorReply: '', address: '臺北市信義區松仁路1號', matchNo: 'M-9', city: '臺北市'
  });
  assert.equal(submit[1].p_test, false);
  assert.match(flash(root), /已送出處長回覆，已 LINE 通知建檔行政/);
});

/* ---------- 4. 篩選、搜尋、CSV ---------- */
function seededPreview() {
  const mk = (id, status, over) => ({ ...baseItem({ id, status }), ...over });
  return {
    v: 1, seq: 5, log: [],
    items: [
      mk(1, 'assigned_assoc', { address: '臺北市中山區A路1號', guildName: '台北市租賃住宅服務商業同業公會' }),
      mk(2, 'assigned_manager', { address: '新北市板橋區B路2號', city: '新北市', guildName: '新北市租賃住宅服務商業同業公會', managerName: '示範處長甲', managerOffice: '北一處' }),
      mk(3, 'manager_replied', { address: '桃園市中壢區C路3號', city: '桃園市', attendSalesName: '示範業務王小明', dispatchNote: '=HYPERLINK("x")' }),
      mk(4, 'guild_notified', { address: '高雄市前鎮區D路4號', city: '高雄市', supervisorReply: '已到場, 含"引號"' }),
      mk(5, 'closed', { address: '臺中市西屯區E路5號', city: '臺中市' })
    ]
  };
}

test('篩選：統計卡與下拉都能依狀態篩選', async () => {
  const { w, root } = makeDom({ rpc: missing, preload: seededPreview() });
  await w.GuildVisit.onShow();
  const statN = (k) => root.querySelector('.gv-stat--' + k + ' .gv-stat-n').textContent;
  assert.equal(statN('all'), '5');
  for (const k of ['assigned_assoc', 'assigned_manager', 'manager_replied', 'guild_notified', 'closed']) assert.equal(statN(k), '1');
  const labels = Array.from(root.querySelectorAll('.gv-stat-l')).map((x) => x.textContent);
  assert.deepEqual(labels, ['全部', '待區協理派案', '待處長回覆', '待通知公會', '待結案', '已結案']);
  assert.equal(root.querySelectorAll('[data-gv-row]').length, 5);
  click(w, root.querySelector('[data-gv-act="filter"][data-v="manager_replied"]'));
  assert.deepEqual(Array.from(root.querySelectorAll('[data-gv-row]')).map((r) => r.getAttribute('data-gv-row')), ['3']);
  const sel = root.querySelector('#gv-filter');
  assert.equal(sel.value, 'manager_replied');
  sel.value = 'closed';
  sel.dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.deepEqual(Array.from(root.querySelectorAll('[data-gv-row]')).map((r) => r.getAttribute('data-gv-row')), ['5']);
  click(w, root.querySelector('[data-gv-act="filter"][data-v="all"]'));
  assert.equal(root.querySelectorAll('[data-gv-row]').length, 5);
});

test('搜尋：地址、縣市、處長、業務、案號關鍵字', async () => {
  const { w, root } = makeDom({ rpc: missing, preload: seededPreview() });
  await w.GuildVisit.onShow();
  const search = root.querySelector('#gv-search');
  const ids = () => Array.from(root.querySelectorAll('[data-gv-row]')).map((r) => r.getAttribute('data-gv-row'));
  const type = (v) => { search.value = v; search.dispatchEvent(new w.Event('input', { bubbles: true })); };
  type('板橋'); assert.deepEqual(ids(), ['2']);
  type('高雄市'); assert.deepEqual(ids(), ['4']);
  type('示範處長甲'); assert.deepEqual(ids(), ['2']);
  type('王小明'); assert.deepEqual(ids(), ['3']);
  type('#5'); assert.deepEqual(ids(), ['5']);
  type('不存在的字'); assert.deepEqual(ids(), []);
  assert.match(root.querySelector('#gv-list').textContent, /沒有符合條件的案件/);
  type('');
  assert.equal(ids().length, 5);
});

test('CSV 匯出：BOM、中文欄名、跳脫逗號引號、防公式注入，且只匯出目前篩選結果', async () => {
  const { w, root } = makeDom({ rpc: missing, preload: seededPreview() });
  await w.GuildVisit.onShow();
  const csvAll = w.GuildVisit.buildCsv(w.GuildVisit._state.items);
  assert.ok(csvAll.startsWith('﻿'));
  const lines = csvAll.slice(1).split('\r\n');
  assert.equal(lines.length, 6);
  for (const h of ['案號', '狀態', '訪查日期起', '實際配合日期', '訪查地址', '媒合編號', '派案注意事項', '到場業務', '派案行政', '接案區協理', '所屬公會', '縣市', '處長', '主管回覆', '通知公會時間', '結案時間']) {
    assert.ok(lines[0].split(',').includes(h), 'CSV 欄位 ' + h);
  }
  assert.ok(csvAll.includes('"已到場, 含""引號"""'), '逗號與引號跳脫');
  assert.ok(csvAll.includes('"\'=HYPERLINK(""x"")"'), '公式前綴單引號');
  click(w, root.querySelector('[data-gv-act="filter"][data-v="closed"]'));
  click(w, act(root, 'export'));
  const exported = w.GuildVisit._state.lastCsv;
  assert.equal(exported.slice(1).split('\r\n').length, 2, '只匯出篩選後 1 筆');
  assert.match(exported, /已結案/);
  assert.match(flash(root), /已匯出 1 筆 CSV/);
});

/* ---------- 5. SQL 靜態檢查 ---------- */
test('待套用 SQL：表、RPC、權限、提醒與 pg_cron 防呆', () => {
  const apply = read(SQL_DIR + 'apply.sql');
  const rollback = read(SQL_DIR + 'rollback.sql');
  assert.ok(fs.existsSync(path.join(WT, SQL_DIR, 'README.md')));
  assert.match(apply, /create table if not exists public\.guild_visits/);
  assert.match(apply, /check \(status in \('assigned_assoc', 'assigned_manager', 'manager_replied', 'guild_notified', 'closed'\)\)/);
  assert.match(apply, /alter table public\.guild_visits enable row level security;/);
  assert.match(apply, /revoke all on table public\.guild_visits from anon, authenticated;/);
  for (const fn of ['guild_visit_init(text)', 'guild_visit_create(text, jsonb, boolean)', 'guild_visit_assign_manager(text, bigint, uuid, text, boolean)',
    'guild_visit_manager_submit(text, bigint, jsonb, boolean)', 'guild_visit_notify_guild(text, bigint)', 'guild_visit_close(text, bigint)']) {
    assert.ok(apply.includes('grant execute on function public.' + fn + ' to anon, authenticated;'), 'grant ' + fn);
    assert.ok(rollback.includes('drop function if exists public.' + fn + ';'), 'rollback ' + fn);
  }
  assert.ok(apply.includes('revoke all on function public.guild_visit_actor(text) from public, anon, authenticated;'));
  assert.ok(apply.includes('revoke all on function public.guild_visit_daily_remind(boolean, date) from public, anon, authenticated;'));
  assert.match(apply, /if coalesce\(p_test, false\) then[\s\S]{0,200}'test_mode'/);
  assert.match(apply, /【星鴻工具箱｜公會實地訪查 3 天後提醒】/);
  assert.match(apply, /【星鴻工具箱｜公會實地訪查明日提醒】/);
  assert.match(apply, /if to_regclass\('cron\.job'\) is not null then[\s\S]*'guild-visit-daily-remind', '10 1 \* \* \*', 'select public\.guild_visit_daily_remind\(false\)'/);
  assert.match(rollback, /drop table if exists public\.guild_visits;/);
  assert.match(rollback, /to_regclass\('cron\.job'\) is not null/);
  // 每個 security definer 都要 set search_path
  const defs = apply.split(/create or replace function/).slice(1);
  for (const d of defs) if (/security definer/.test(d)) assert.match(d, /set search_path = public/);
});

test('區協理名單排除蘇崇瑋：預覽名單、角色判斷、下拉名單、建檔驗證；總經理室全權不變', () => {
  assert.match(GV_JS, /var PREVIEW_ASSOCS = \['林敬國', '林昕伶', '郭涵菲', '葉芮恩'\]\.map/);
  assert.ok(!GV_JS.includes('蘇崇瑋'), '前端不含蘇崇瑋');
  const apply = read(SQL_DIR + 'apply.sql');
  const NAME = "btrim\\(coalesce\\(nullif\\(a\\.name, ''\\), a\\.username, ''\\)\\) <> '蘇崇瑋'";
  // 角色判斷
  assert.ok(apply.includes("v_assoc := v_title in ('區協理', '營業區協理') and v_name <> '蘇崇瑋';"));
  // 總經理室全權規則不變
  assert.ok(apply.includes("v_super := v_full or v_team = '總經理室';"));
  // guild_visit_init 下拉名單
  assert.match(apply, new RegExp("into v_assocs\\s+from public\\.toolbox_accounts a\\s+where a\\.status = 'active' and btrim\\(coalesce\\(a\\.job_title, ''\\)\\) in \\('區協理', '營業區協理'\\)\\s+and " + NAME + ';'));
  // guild_visit_create 建檔驗證
  assert.match(apply, new RegExp("into v_assoc_uid, v_assoc_name[\\s\\S]{0,250}in \\('區協理', '營業區協理'\\)\\s+and " + NAME + ";[\\s\\S]{0,120}接案區協理不在區協理名單"));
  // 所有區協理職稱判斷都有排除
  const assocTitleChecks = apply.split('\n').filter((l) => l.includes("in ('區協理', '營業區協理')"));
  assert.equal(assocTitleChecks.length, 3, '共 3 處區協理判斷');
  assert.equal((apply.match(/<> '蘇崇瑋'/g) || []).length, 3, '3 處都排除蘇崇瑋');
  assert.match(read(SQL_DIR + 'README.md'), /區協理名單排除蘇崇瑋/);
});
