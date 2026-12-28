/* T-238：2026/12/28 行政週會會議記錄（15:01 修正版）— 測試站純前端靜態顯示＋待核准 SQL
 * node --test test/t238-weekly-minutes-1228.test.mjs   （需要 jsdom：JSDOM_PATH）
 * 原文 fixture：test/fixtures/minutes-20261228-corrected.md；若 MINUTES_1228（預設 /workspace/t238-weekly-deploy/v3-minutes/minutes-20261228-corrected.md）存在，也比對一致。
 * 同一支測試可在正式版 repo 與測試版部署目錄執行。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');

const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const PENDING = 'supabase/pending-t238-weekly-minutes-20261228';
const IS_REPO = fs.existsSync(path.join(WT, '.git'));
const ORIGINAL = process.env.MINUTES_1228 || '/workspace/t238-weekly-deploy/v3-minutes/minutes-20261228-corrected.md';
const MD = read('test/fixtures/minutes-20261228-corrected.md');
const DATA_JS = read('js/admin-weekly-meeting-1228-data.js');
const JS = read('js/admin-weekly-meeting.js');
const INDEX = read('index.html');
const APPLY = read(`${PENDING}/apply.sql`);
const ROLLBACK = read(`${PENDING}/rollback.sql`);
const README = read(`${PENDING}/README.md`);
const FIXES = ['系統**之後會調整**兩項功能', '行政可直接在獎金表**移動**認列月份', 'tag **月月**與**巧萱**分派實價登錄人員處理', '各區域行政同仁、月月、巧萱'];
const WRITE_RPCS = ['admin_weekly_meeting_ack', 'admin_weekly_meeting_upsert', 'admin_weekly_meeting_upsert_service'];
const PREVIEW = 'https://skyfun-toolbox-preview.pages.dev/';
const PROD = 'https://toolbox.skyfunsystem.com/';

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle(n = 10) { for (let i = 0; i < n; i += 1) await tick(); }

function loadData(hostname = 'toolbox.skyfunsystem.com') {
  const ctx = { location: { hostname } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(DATA_JS, ctx);
  return ctx.ADMIN_WEEKLY_MEETING_STATIC;
}

/** 把原文去掉 Markdown 記號後的純文字（逐字，不含換行） */
function plainText(md) {
  return md.split('\n').map((line) => {
    const t = line.trim();
    if (!t || /^-{3,}$/.test(t)) return '';
    if (/^\|/.test(t)) {
      if (/^\|?\s*:?-{3,}/.test(t)) return '';
      return t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()).join('');
    }
    return t.replace(/^#{1,3}\s+/, '').replace(/^-\s+/, '');
  }).join('').replace(/\*\*/g, '');
}

function makeDom({ url = PREVIEW, user, rpc, withData = true, ls = {} }) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e));
  const dom = new JSDOM(`<!doctype html><body>
    <details id="admin-meeting-zone" open><summary>行政周會</summary>
      <section id="admin-weekly-meeting-root" class="awm"></section>
    </details></body>`, { runScripts: 'outside-only', url, virtualConsole: vc });
  const w = dom.window;
  Object.entries(ls).forEach(([k, v]) => w.localStorage.setItem(k, v));
  w.__calls = [];
  w.skyfunAuth = {
    getToken: () => 'TOKEN',
    getUser: () => user,
    rpc: async (name, args) => { w.__calls.push([name, args]); return rpc(name, args); },
  };
  if (withData) w.eval(DATA_JS);
  w.eval(JS);
  return { w, errors, root: () => w.document.getElementById('admin-weekly-meeting-root'), names: () => w.__calls.map((c) => c[0]) };
}

const ROSTER = {
  read: [{ id: 'u-a', name: '王主管', title: '主管', at: '2026-12-22T07:00:00Z', lineBound: true }],
  unread: [{ id: 'u-b', name: '林專員', title: '行政專員', lineBound: false }, { id: 'u-me', name: '李組長', title: '行政專員組長', lineBound: true }],
};
function liveRpc({ items, over = {} } = {}) {
  return async (name, args) => {
    if (over[name]) return over[name](args);
    if (name === 'admin_weekly_meeting_list') {
      return { ok: true, canEdit: true, isAudience: true, audienceTotal: 3, items: items || [
        { id: 7, date: '2026-12-21', title: '12/21 會議記錄', published: true, acked: false, readCount: 1 },
        { id: 5, date: '2026-12-14', title: '12/14 會議記錄', published: true, acked: true, readCount: 3 },
      ] };
    }
    if (name === 'admin_weekly_meeting_get') return { ok: true, canEdit: true, isAudience: true, item: { id: Number(args.p_id), date: '2026-12-21', title: '12/21', content: 'A', published: true, acked: false } };
    if (name === 'admin_weekly_meeting_ack_status') return { ok: true, id: args.p_id, isAudience: true, total: 3, readCount: 1, unreadCount: 2, percent: 33, ...ROSTER };
    throw new Error('unexpected ' + name);
  };
}
const ME = { id: 'u-me', name: '李組長', team: '行政管理部', jobTitle: '行政專員組長' };

/* ---------- 原文逐字 ---------- */
test('資料檔內容與原文逐字一致；4 處修正存在；沒有「系統商調整」「巧軒」', () => {
  if (fs.existsSync(ORIGINAL)) assert.equal(MD, fs.readFileSync(ORIGINAL, 'utf8'), 'fixture 與原文一致');
  const s = loadData('skyfun-toolbox-preview.pages.dev');
  assert.equal(s.length, 1);
  const m = s[0];
  assert.equal(m.id, 'static-20261228');
  assert.equal(m.date, '2026-12-28');
  assert.equal(m.title, '2026/12/28 行政週會會議記錄');
  assert.equal(m.published, true);
  assert.equal(m.previewOnly, true);
  assert.equal(m.content, MD, '逐字（含換行、Markdown 符號）');
  for (const f of FIXES) assert.ok(m.content.includes(f), f);
  assert.ok(m.content.includes('悅悅'), '與會名單暱稱保留');
  for (const src of [DATA_JS, MD, APPLY]) {
    assert.ok(!src.includes('系統商調整'));
    assert.ok(!src.includes('巧軒'));
  }
});

test('index.html：資料檔在 admin-weekly-meeting.js 之前，兩者版本 20261228-minutes1，各載入一次；不帶 preview-keys／-preview Worker', () => {
  const a = '<script src="./js/admin-weekly-meeting-1228-data.js?v=20261228-minutes1"></script>';
  const b = '<script src="./js/admin-weekly-meeting.js?v=20261228-minutes1"></script>';
  assert.ok(INDEX.includes(a) && INDEX.includes(b));
  assert.ok(INDEX.indexOf(a) < INDEX.indexOf(b));
  assert.equal(INDEX.split('js/admin-weekly-meeting.js?v=').length, 2);
  assert.equal(INDEX.split('js/admin-weekly-meeting-1228-data.js?v=').length, 2);
  assert.doesNotMatch(INDEX, /<script[^>]+preview-keys/);
  assert.doesNotMatch(INDEX, /workers\.dev[^"'\s]*-preview|-preview\.[\w-]+\.workers\.dev/);
  assert.doesNotMatch(DATA_JS + JS, /preview-keys|workers\.dev/);
  if (IS_REPO) assert.ok(!fs.existsSync(path.join(WT, 'js/admin-weekly-quiz-1228-preview-keys.js')));
});

/* ---------- 主機判斷 ---------- */
test('靜態資料只在測試站主機啟用；正式站與仿冒網域不啟用', () => {
  const { w } = makeDom({ url: PROD, user: ME, rpc: liveRpc() });
  const { isStaticHost } = w.AdminWeeklyMeeting._test;
  for (const h of ['skyfun-toolbox-preview.pages.dev', 'abc123.skyfun-toolbox-preview.pages.dev', 'feat-x.skyfun-toolbox-preview.pages.dev', 'localhost', '127.0.0.1']) {
    assert.equal(isStaticHost(h), true, h);
  }
  for (const h of ['toolbox.skyfunsystem.com', 'skyfun-toolbox.pages.dev', 'skyfun-toolbox-preview.pages.dev.evil.com', 'evilskyfun-toolbox-preview.pages.dev', '.skyfun-toolbox-preview.pages.dev', '']) {
    assert.equal(isStaticHost(h), false, h || '(空)');
  }
});

test('正式站：載入資料檔也完全不顯示靜態篇，行為與原本相同', async () => {
  const env = makeDom({ url: PROD, user: ME, rpc: liveRpc() });
  await settle();
  const rows = [...env.root().querySelectorAll('.awm-row')];
  assert.equal(rows.length, 2);
  assert.ok(!env.root().textContent.includes('2026/12/28 行政週會會議記錄'));
  assert.ok(!env.root().textContent.includes('測試站預覽'));
  assert.deepEqual(env.names(), ['admin_weekly_meeting_list']);
});

/* ---------- 測試站 live 模式 ---------- */
test('測試站 live：資料庫沒有 2026-12-28 → 併入列表最上面；開啟不呼叫 get；不顯示編輯；Markdown 好讀且文字逐字', async () => {
  const env = makeDom({ user: ME, rpc: liveRpc() });
  await settle();
  const root = env.root();
  const rows = [...root.querySelectorAll('.awm-row')];
  assert.equal(rows.length, 3);
  assert.ok(rows[0].textContent.includes('115/12/28（一）'));
  assert.ok(rows[0].textContent.includes('2026/12/28 行政週會會議記錄'));
  assert.ok(rows[0].textContent.includes('測試站預覽'));
  assert.ok(rows[0].textContent.includes('⚠️ 未閱'));
  assert.ok(rows[1].textContent.includes('115/12/21'));
  rows[0].click();
  await settle();
  assert.ok(!env.names().includes('admin_weekly_meeting_get'), '靜態篇不呼叫 get');
  assert.equal(root.querySelector('[data-awm="edit"]'), null, '靜態篇沒有編輯按鈕（即使 canEdit）');
  const box = root.querySelector('.awm-content.awm-md');
  assert.ok(box);
  assert.equal(box.querySelectorAll('.awm-md-h1').length, 1);
  assert.equal(box.querySelectorAll('.awm-md-h2').length, 2);
  assert.equal(box.querySelectorAll('.awm-md-h3').length, 9);
  const table = box.querySelector('table.awm-md-table');
  assert.deepEqual([...table.querySelectorAll('th')].map((x) => x.textContent), ['待辦事項', '負責人', '期限']);
  assert.equal(table.querySelectorAll('tbody tr').length, 10);
  assert.ok(box.querySelector('ul.awm-md-list--sub'), '巢狀清單');
  assert.ok(!box.innerHTML.includes('|') && !/(^|>)#/.test(box.innerHTML) && !box.textContent.includes('**'), '不殘留 Markdown 記號');
  assert.equal(box.textContent, plainText(MD), '畫面文字＝原文去掉 Markdown 記號後逐字一致');
  for (const f of ['系統之後會調整兩項功能', '行政可直接在獎金表移動認列月份', 'tag 月月與巧萱分派實價登錄人員處理', '悅悅']) assert.ok(box.textContent.includes(f), f);
  // 閱畢名單：借最新既有記錄（id 7）的唯讀 ack_status，全部視為未閱
  const st = env.w.AdminWeeklyMeeting._state.status;
  assert.equal(st.total, 3); assert.equal(st.readCount, 0); assert.equal(st.unreadCount, 3);
  assert.deepEqual(env.w.__calls.filter((c) => c[0] === 'admin_weekly_meeting_ack_status').map((c) => c[1].p_id), [7]);
  assert.ok(root.textContent.includes('應閱 3 人'));
  assert.ok(root.textContent.includes('只記在本機'));
});

test('測試站 live：靜態篇簽收只記本機 localStorage，絕不呼叫 ack 或任何寫入 RPC；重新整理後仍為已閱', async () => {
  const env = makeDom({ user: ME, rpc: liveRpc() });
  await settle();
  const root = env.root();
  root.querySelector('.awm-row').click();
  await settle();
  root.querySelector('[data-awm="ack"]').click();
  await settle();
  assert.ok(root.querySelector('.awm-ack--ok'));
  assert.ok(root.textContent.includes('未寫入資料庫'));
  for (const n of WRITE_RPCS) assert.ok(!env.names().includes(n), `不可呼叫 ${n}`);
  assert.ok(env.names().every((n) => n === 'admin_weekly_meeting_list' || n === 'admin_weekly_meeting_ack_status'), env.names().join(','));
  const saved = JSON.parse(env.w.localStorage.getItem('skyfun-awm-static-ack-v1'));
  assert.ok(saved['static-20261228']['u-me']);
  assert.equal(env.w.localStorage.getItem(env.w.AdminWeeklyMeeting._test.LS_KEY), null, '不動預覽模式資料');
  const st = env.w.AdminWeeklyMeeting._state.status;
  assert.equal(st.readCount, 1); assert.equal(st.unreadCount, 2);
  assert.deepEqual(Array.from(st.read, (u) => u.name), ['李組長']);
  assert.ok(!st.unread.some((u) => u.name === '李組長'));
  root.querySelector('[data-awm="close"]').click();
  assert.ok(root.querySelector('.awm-row').textContent.includes('✅ 已閱'));
  assert.ok(root.querySelector('.awm-row').textContent.includes('已閱 1／3'));
  // 重新載入頁面：本機簽收保留
  const env2 = makeDom({ user: ME, rpc: liveRpc(), ls: { 'skyfun-awm-static-ack-v1': JSON.stringify(saved) } });
  await settle();
  assert.ok(env2.root().querySelector('.awm-row').textContent.includes('✅ 已閱'));
});

test('測試站 live：資料庫已有 2026-12-28 → 不重複加入，開啟走既有 get／ack 流程', async () => {
  const items = [{ id: 9, date: '2026-12-28', title: '資料庫 12/28', published: true, acked: false, readCount: 0 },
    { id: 7, date: '2026-12-21', title: '12/21', published: true, acked: false, readCount: 1 }];
  const env = makeDom({ user: ME, rpc: liveRpc({ items }) });
  await settle();
  const rows = [...env.root().querySelectorAll('.awm-row')];
  assert.equal(rows.length, 2);
  assert.ok(rows[0].textContent.includes('資料庫 12/28'));
  assert.ok(!env.root().textContent.includes('測試站預覽'));
  const { mergeStatic } = env.w.AdminWeeklyMeeting._test;
  assert.equal(mergeStatic([{ id: 3, date: '2026-12-28T00:00:00' }]).length, 1, '日期含時間也視為同一天');
  assert.equal(mergeStatic([]).length, 1);
  rows[0].click();
  await settle();
  assert.ok(env.names().includes('admin_weekly_meeting_get'));
  assert.ok(env.root().querySelector('[data-awm="edit"]'), '既有記錄編輯按鈕不變');
});

test('測試站 live：取不到應閱名單時退回列表的 audienceTotal，不寫死人數或人名', async () => {
  const env = makeDom({ user: ME, rpc: liveRpc({ over: { admin_weekly_meeting_ack_status: () => ({ ok: false, error: 'x' }) } }) });
  await settle();
  env.root().querySelector('.awm-row').click();
  await settle();
  const st = env.w.AdminWeeklyMeeting._state.status;
  assert.equal(st.total, 3);
  assert.equal(st.rosterUnavailable, true);
  assert.ok(env.root().textContent.includes('應閱 3 人'));
  assert.ok(env.root().textContent.includes('只顯示應閱人數'));
  assert.doesNotMatch(JS + DATA_JS, /\b42\b/);
  // 沒有任何既有記錄：不呼叫 ack_status
  const env2 = makeDom({ user: ME, rpc: liveRpc({ items: [] }) });
  await settle();
  env2.root().querySelector('.awm-row').click();
  await settle();
  assert.ok(!env2.names().includes('admin_weekly_meeting_ack_status'));
  assert.ok(env2.root().textContent.includes('應閱 3 人'));
});

test('測試站：權限不變（denied 訊息、非應閱者不需簽收）', async () => {
  const env = makeDom({ user: { name: '一般業務' }, rpc: async () => ({ ok: false, forbidden: true, error: '無權限' }) });
  await settle();
  assert.ok(env.root().textContent.includes('僅開放行政專區與業務主管瀏覽'));
  assert.equal(env.root().querySelectorAll('.awm-row').length, 0, 'denied 不顯示靜態篇');
  const boss = makeDom({ user: { name: '北一處長' }, rpc: liveRpc({ over: { admin_weekly_meeting_list: () => ({ ok: true, canEdit: false, isAudience: false, audienceTotal: 3, items: [] }) } }) });
  await settle();
  const row = boss.root().querySelector('.awm-row');
  assert.ok(row.textContent.includes('不需簽收'));
  row.click();
  await settle();
  assert.equal(boss.root().querySelector('[data-awm="ack"]'), null);
});

/* ---------- 預覽模式（RPC 不存在） ---------- */
test('localStorage 預覽模式（localhost）：靜態篇併入、簽收只在本機、不寫入預覽資料', async () => {
  const missing = () => { const e = new Error('Could not find the function'); e.code = 'PGRST202'; throw e; };
  const env = makeDom({ url: 'http://localhost:8788/', user: { name: '簡為倢' }, rpc: missing });
  await settle();
  const root = env.root();
  assert.ok(root.textContent.includes('預覽模式'));
  const rows = [...root.querySelectorAll('.awm-row')];
  assert.equal(rows.length, 2);
  assert.ok(rows[0].textContent.includes('2026/12/28 行政週會會議記錄'));
  rows[0].click();
  await settle();
  assert.ok(root.querySelector('.awm-md'));
  root.querySelector('[data-awm="ack"]').click();
  await settle();
  const st = env.w.AdminWeeklyMeeting._state.status;
  assert.equal(st.total, 11); assert.equal(st.readCount, 1);
  assert.ok(st.read[0].name.includes('簡為倢（你，預覽試用）'));
  const pv = JSON.parse(env.w.localStorage.getItem(env.w.AdminWeeklyMeeting._test.LS_KEY));
  assert.equal(pv.items.length, 1, '靜態篇不寫進預覽資料');
  assert.ok(!JSON.stringify(pv.acks).includes('static-'));
  assert.ok(JSON.parse(env.w.localStorage.getItem('skyfun-awm-static-ack-v1'))['static-20261228']['demo-me']);
  assert.equal(env.errors.length, 0, env.errors.map(String).join('\n'));
});

test('輕量 Markdown：先跳脫 HTML，不產生危險標籤', () => {
  const { w } = makeDom({ url: PROD, user: ME, rpc: liveRpc() });
  const { formatMarkdownLite } = w.AdminWeeklyMeeting._test;
  const h = formatMarkdownLite('# <img src=x onerror=1>\n- **a**<script>\n| <b>x</b> | y |\n| --- | --- |\n| "q" | javascript:alert(1) |');
  assert.ok(!/<img|<script|<b>/.test(h));
  assert.ok(h.includes('&lt;img src=x onerror=1&gt;'));
  assert.ok(h.includes('<strong>a</strong>&lt;script&gt;'));
  assert.ok(!/href="javascript/i.test(h));
});

/* ---------- SQL ---------- */
test('apply.sql：待核准註解、原文逐字、冪等、只動 2026-12-28、不動 ack；rollback 只刪 12/28；README', () => {
  assert.match(APPLY.split('\n').slice(0, 3).join('\n'), /待為倢核准，尚未套用；共用資料庫/);
  const tag = '$awm20261228$';
  const i = APPLY.indexOf(tag);
  const j = APPLY.indexOf(tag, i + tag.length);
  assert.ok(i > 0 && j > i);
  assert.equal(APPLY.slice(i + tag.length, j), MD, 'SQL 內容與原文逐字一致');
  for (const f of FIXES) assert.ok(APPLY.includes(f), f);
  const code = APPLY.replace(/^--.*$/gm, '').replace(APPLY.slice(i, j + tag.length), "'<content>'");
  assert.match(code, /^begin;$/m);
  assert.match(code, /^commit;$/m);
  assert.match(code, /v_title constant text := '2026\/12\/28 行政週會會議記錄'/);
  assert.match(code, /select min\(m\.id\) into v_id from public\.admin_weekly_meetings m where m\.meeting_date = v_date;/);
  assert.match(code, /if v_id is null then\s+insert into public\.admin_weekly_meetings/);
  assert.match(code, /published = true/);
  assert.match(code, /where id = v_id\s+and meeting_date = v_date;/);
  assert.deepEqual([...code.matchAll(/date '(\d{4}-\d{2}-\d{2})'/g)].map((m) => m[1]), ['2026-12-28']);
  assert.doesNotMatch(code, /admin_weekly_meeting_acks|remind_log|delete |truncate|drop |alter |create (or replace )?function|cron\./i);
  const dels = [...ROLLBACK.replace(/^--.*$/gm, '').matchAll(/^delete from (\S+) where (.+);$/gm)].map((m) => m[1]);
  assert.deepEqual(dels, ['public.admin_weekly_meeting_acks', 'public.admin_weekly_meetings']);
  const rb = ROLLBACK.replace(/^--.*$/gm, '');
  assert.deepEqual([...rb.matchAll(/date '(\d{4}-\d{2}-\d{2})'/g)].map((m) => m[1]), ['2026-12-28', '2026-12-28']);
  assert.doesNotMatch(rb, /truncate|drop |alter |update /i);
  assert.match(README, /待為倢核准，尚未套用/);
  assert.match(README, />= 2026-12-21/);
  assert.match(README, /不需改排程/);
});
