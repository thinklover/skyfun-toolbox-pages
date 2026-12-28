/* 行政週會：每週會議記錄、閱畢知悉（2026-12-19）
 * node --test test/admin-weekly-meeting.test.mjs   （需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');

const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const JS = read('js/admin-weekly-meeting.js');
const INDEX = read('index.html');
const XSS = '<img src=x onerror="window.__xss=1">壞掉';

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle(n = 8) { for (let i = 0; i < n; i += 1) await tick(); }

function makeDom({ user, rpc }) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e));
  vc.on('error', (e) => errors.push(e));
  const dom = new JSDOM(`<!doctype html><body>
    <details id="admin-meeting-zone" open><summary>行政周會</summary>
      <section id="admin-weekly-meeting-root" class="awm"></section>
      <div id="admin-meeting-root" class="amt"></div>
    </details></body>`, { runScripts: 'outside-only', url: 'https://toolbox.test/', virtualConsole: vc });
  const w = dom.window;
  w.__calls = [];
  w.skyfunAuth = {
    getToken: () => 'TOKEN',
    getUser: () => user,
    rpc: async (name, args) => { w.__calls.push([name, args]); return rpc(name, args); },
  };
  w.alert = () => {};
  w.eval(JS);
  return { dom, w, doc: w.document, errors, root: () => w.document.getElementById('admin-weekly-meeting-root') };
}
const missing = () => { const e = new Error('Could not find the function public.admin_weekly_meeting_list(p_token) in the schema cache'); e.code = 'PGRST202'; throw e; };

/* ---------- 靜態 ---------- */
test('index.html：保留既有行政周會、加入會議記錄區塊與快取版本號', () => {
  assert.ok(INDEX.includes('<div id="admin-meeting-root" class="amt"></div>'));
  assert.ok(INDEX.includes('<section id="admin-weekly-meeting-root" class="awm" aria-label="每週會議記錄"></section>'));
  assert.ok(INDEX.includes('<script src="./js/admin-weekly-meeting.js?v=20261219-awm1-roster1"></script>'));
  assert.ok(INDEX.includes('<link rel="stylesheet" href="./css/admin-weekly-meeting.css?v=20261219-awm1">'));
  assert.ok(INDEX.includes('./js/admin-meeting.js?v=20261228-t238-v2')); // T-238 v2：115/12/28 週會改為 19 頁簡報＋30 題後更新快取版本（原 T-193 為 20261221-t193）
  const zone = INDEX.slice(INDEX.indexOf('id="admin-meeting-zone"'), INDEX.indexOf('id="admin-meeting-root"'));
  assert.ok(zone.includes('admin-weekly-meeting-root'), '會議記錄區塊在行政周會摺疊內');
});

/* ---------- 純函式 ---------- */
test('跳脫與簡單格式：HTML 一律跳脫，只產生 strong 與 http(s) 連結', () => {
  const { w } = makeDom({ user: { name: '簡為倢' }, rpc: missing });
  const { formatContent, esc, isSafeUrl } = w.AdminWeeklyMeeting._test;
  assert.equal(esc(XSS), '&lt;img src=x onerror=&quot;window.__xss=1&quot;&gt;壞掉');
  const h = formatContent('第一行\n' + XSS + '\n**重點** 看 https://a.test/x?a=1&b=2。\njavascript:alert(1)');
  assert.ok(!h.includes('<img'));
  assert.ok(h.includes('<strong>重點</strong>'));
  assert.ok(h.includes('<a href="https://a.test/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://a.test/x?a=1&amp;b=2</a>。'));
  assert.ok(!/href="javascript/i.test(h));
  assert.ok(h.includes('\n'), '換行保留（CSS pre-wrap）');
  const box = w.document.createElement('div');
  box.innerHTML = formatContent('https://a.test/"onmouseover="x');
  assert.equal(box.querySelector('a').getAttribute('onmouseover'), null);
  assert.equal(isSafeUrl('https://ok.test/a.pdf'), true);
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('https://x.test/" onerror="1'), false);
});

test('列表排序：會議日期新到舊，同日 id 大的在前；日期顯示民國與星期', () => {
  const { w } = makeDom({ user: {}, rpc: missing });
  const { sortItems, fmtDate } = w.AdminWeeklyMeeting._test;
  const r = sortItems([{ id: 1, date: '2026-12-14' }, { id: 3, date: '2026-12-28' }, { id: 2, date: '2026-12-21' }, { id: 4, date: '2026-12-21' }]);
  assert.deepEqual(r.map((x) => x.id), [3, 4, 2, 1]);
  assert.equal(fmtDate('2026-12-21'), '115/12/21（一）');
});

test('閱畢狀態徽章：應閱者已閱／未閱，非應閱者不需簽收', () => {
  const { w } = makeDom({ user: {}, rpc: missing });
  const { ackBadge, canEditLocal } = w.AdminWeeklyMeeting._test;
  assert.match(ackBadge({ acked: true }, true), /✅ 已閱/);
  assert.match(ackBadge({ acked: false }, true), /⚠️ 未閱/);
  assert.match(ackBadge({ acked: false }, false), /不需簽收/);
  assert.equal(canEditLocal({ name: '簡為倢' }), true);
  assert.equal(canEditLocal({ name: '某人', team: '行政管理部', jobTitle: '主管' }), true);
  assert.equal(canEditLocal({ name: '某人', team: '行政管理部', jobTitle: '行政專員組長' }), true);
  assert.equal(canEditLocal({ name: '某人', team: '行政管理部', jobTitle: '行政專員' }), false);
  assert.equal(canEditLocal({ name: '某人', team: '北一處', jobTitle: '主管' }), false);
});

/* ---------- 預覽模式 ---------- */
test('預覽模式：RPC 不存在時不報錯，可列表、上稿、點閱畢、看示意名單', async () => {
  const env = makeDom({ user: { name: '簡為倢', team: '業務部', jobTitle: '處長' }, rpc: missing });
  await settle();
  const root = env.root();
  assert.ok(root.textContent.includes('預覽模式（資料庫尚未更新，資料只存在本機）'));
  assert.ok(!root.querySelector('.awm-msg--warn'), '沒有錯誤訊息');
  assert.equal(root.querySelectorAll('.awm-row').length, 1);
  assert.ok(root.textContent.includes('⚠️ 未閱'));

  // 上稿
  root.querySelector('[data-awm="new"]').click();
  const form = root.querySelector('[data-awm-form]');
  form.querySelector('[name="awm-date"]').value = '2026-12-21';
  form.querySelector('[name="awm-title"]').value = '12/21 行政週會 ' + XSS;
  form.querySelector('[name="awm-content"]').value = '一、事項\n' + XSS;
  form.dispatchEvent(new env.w.Event('submit', { bubbles: true, cancelable: true }));
  await settle(12);
  assert.ok(root.textContent.includes('已新增會議記錄'));
  assert.equal(env.w.__xss, undefined);
  assert.ok(!root.querySelector('.awm-content img'));
  assert.ok(root.querySelector('.awm-content').textContent.includes('<img src=x'));
  assert.ok(root.textContent.includes('示意名單'));
  assert.ok(root.textContent.includes('未綁 LINE'));

  // 閱畢
  root.querySelector('[data-awm="ack"]').click();
  await settle(12);
  assert.ok(root.textContent.includes('已閱讀並知悉'));
  assert.ok(root.querySelector('.awm-ack--ok'));
  assert.ok(root.textContent.includes('簡為倢（你，預覽試用）'));
  const st = env.w.AdminWeeklyMeeting._state.status;
  assert.equal(st.readCount, 1); assert.equal(st.total, 11);

  // 回列表：新的在最上面且已閱
  root.querySelector('[data-awm="close"]').click();
  const rows = [...root.querySelectorAll('.awm-row')];
  assert.equal(rows.length, 2);
  assert.ok(rows[0].textContent.includes('115/12/21'));
  assert.ok(rows[0].textContent.includes('✅ 已閱'));
  assert.ok(!rows[0].querySelector('img'));
  const saved = JSON.parse(env.w.localStorage.getItem(env.w.AdminWeeklyMeeting._test.LS_KEY));
  assert.equal(saved.items.length, 2);
  assert.equal(env.errors.length, 0, env.errors.map(String).join('\n'));
});

test('預覽模式：沒有管理權限的人看不到新增按鈕', async () => {
  const env = makeDom({ user: { name: '張行政', team: '行政管理部', jobTitle: '行政專員' }, rpc: missing });
  await settle();
  assert.ok(env.root().textContent.includes('預覽模式'));
  assert.equal(env.root().querySelector('[data-awm="new"]'), null);
});

/* ---------- 正式模式 ---------- */
function liveRpc(over = {}) {
  const status = {
    ok: true, id: 7, isAudience: false, total: 3, readCount: 1, unreadCount: 2, percent: 33,
    read: [{ id: 'a', name: '王主管', title: '主管', at: '2026-12-21T07:00:00Z', lineBound: true }],
    unread: [{ id: 'b', name: '林怡軒', title: '行政專員', lineBound: false }, { id: 'c', name: '李組長', title: '行政專員組長', lineBound: true }],
  };
  return async (name, args) => {
    if (over[name]) return over[name](args);
    if (name === 'admin_weekly_meeting_list') {
      return { ok: true, canEdit: false, isAudience: false, audienceTotal: 3, items: [
        { id: 5, date: '2026-12-14', title: '舊的', published: true, acked: false, readCount: 3 },
        { id: 7, date: '2026-12-21', title: '新的 ' + XSS, published: true, acked: false, readCount: 1 },
      ] };
    }
    if (name === 'admin_weekly_meeting_get') {
      return { ok: true, canEdit: false, isAudience: false, item: { id: 7, date: '2026-12-21', title: '新的', content: 'A\nB', published: true, acked: false } };
    }
    if (name === 'admin_weekly_meeting_ack_status') return status;
    throw new Error('unexpected ' + name);
  };
}

test('正式模式：業務主管可瀏覽、不需簽收、看得到名單與未綁 LINE 標註', async () => {
  const env = makeDom({ user: { name: '北一處長', team: '北一處', jobTitle: '營業處經理' }, rpc: liveRpc() });
  await settle();
  const root = env.root();
  assert.ok(!root.textContent.includes('預覽模式'));
  const rows = [...root.querySelectorAll('.awm-row')];
  assert.ok(rows[0].textContent.includes('115/12/21'), '新到舊');
  assert.ok(rows[0].textContent.includes('不需簽收'));
  assert.ok(rows[0].textContent.includes('已閱 1／3'));
  assert.ok(!root.querySelector('.awm-row img'));
  assert.equal(root.querySelector('[data-awm="new"]'), null);
  rows[0].click();
  await settle();
  assert.equal(root.querySelector('[data-awm="ack"]'), null);
  assert.ok(root.textContent.includes('不需簽收'));
  assert.ok(root.textContent.includes('應閱 3 人'));
  assert.ok(root.textContent.includes('33%'));
  assert.equal(root.querySelector('.awm-bar').getAttribute('aria-valuenow'), '33');
  const noLine = [...root.querySelectorAll('.awm-person')].filter((li) => li.textContent.includes('未綁 LINE'));
  assert.equal(noLine.length, 1);
  assert.ok(noLine[0].textContent.includes('林怡軒'));
  assert.ok(env.w.__calls.every(([, a]) => a.p_token === 'TOKEN'));
});

test('正式模式：應閱者按「已閱讀並知悉」呼叫 ack RPC，狀態變已閱', async () => {
  let acked = false;
  const env = makeDom({
    user: { name: '李組長', team: '行政管理部', jobTitle: '行政專員組長' },
    rpc: liveRpc({
      admin_weekly_meeting_list: () => ({ ok: true, canEdit: true, isAudience: true, audienceTotal: 3, items: [{ id: 7, date: '2026-12-21', title: '新的', published: true, acked }] }),
      admin_weekly_meeting_get: () => ({ ok: true, canEdit: true, isAudience: true, item: { id: 7, date: '2026-12-21', title: '新的', content: 'A', published: true, acked } }),
      admin_weekly_meeting_ack: (a) => { assert.equal(a.p_id, 7); const already = acked; acked = true; return { ok: true, id: 7, at: '2026-12-21T08:00:00Z', already }; },
    }),
  });
  await settle();
  const root = env.root();
  assert.ok(root.querySelector('[data-awm="new"]'), '管理者看得到新增');
  assert.ok(root.textContent.includes('⚠️ 未閱'));
  root.querySelector('.awm-row').click();
  await settle();
  root.querySelector('[data-awm="ack"]').click();
  await settle();
  assert.ok(root.querySelector('.awm-ack--ok').textContent.includes('2026/12/21 16:00'));
  root.querySelector('[data-awm="close"]').click();
  assert.ok(root.textContent.includes('✅ 已閱'));
});

test('正式模式：無權限顯示說明、非 RPC 缺失的錯誤不進預覽模式', async () => {
  const env = makeDom({ user: { name: '一般業務' }, rpc: async () => ({ ok: false, forbidden: true, error: '無權限' }) });
  await settle();
  assert.ok(env.root().textContent.includes('僅開放行政專區與業務主管瀏覽'));
  const env2 = makeDom({ user: { name: 'x' }, rpc: async () => { throw new Error('Supabase 連線逾時'); } });
  await settle();
  assert.ok(!env2.root().textContent.includes('預覽模式'));
  assert.ok(env2.root().textContent.includes('讀取會議記錄失敗'));
});
