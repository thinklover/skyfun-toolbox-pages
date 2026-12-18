/* 意見回饋後台：儲存免修改密碼＋永久 LINE 通知狀態標籤（2026-12-18）
 * node --test test/feedback-no-edit-pw-notify-badge.test.mjs   （FBN_WT 可指定工作目錄；需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FBN_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');

const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const EDIT_JS = read('js/admin-edit-secret.js');
const HTML = read('admin/feedback-dashboard.html');
const SQL_DIR = 'supabase/pending-feedback-notify-badge-20261218/';

const ADMIN_PW = 'ADMIN-PW';
const EDIT_PW = 'EDIT-PW';
const XSS = '<img src=x onerror="window.__xss=1">壞掉';

/* ---------- 靜態檢查 ---------- */
function writeRpcs() {
  const m = /var WRITE_RPCS = \[([\s\S]*?)\];/.exec(EDIT_JS);
  assert.ok(m, '找不到 WRITE_RPCS');
  return [...m[1].replace(/\/\/[^\n]*/g, '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

test('admin-edit-secret.js：WRITE_RPCS 移除 toolbox_feedback_admin_update、保留 toolbox_feedback_admin_delete', () => {
  const list = writeRpcs();
  assert.ok(!list.includes('toolbox_feedback_admin_update'));
  assert.ok(!list.includes('toolbox_feedback_admin_notify_reply'));
  assert.ok(list.includes('toolbox_feedback_admin_delete'));
});

test('feedback-dashboard.html：script 版本與頁尾說明已更新', () => {
  assert.ok(HTML.includes('<script src="../js/admin-edit-secret.js?v=20261218-fb2"></script>'));
  assert.ok(!HTML.includes('20261210-fb1-noprobe1'));
  assert.ok(HTML.includes('<footer class="note">查看、更新狀態與管理員回覆（含 LINE 通知）使用後台密碼即可；刪除需輸入修改密碼。</footer>'));
});

/* ---------- SQL 檔 ---------- */
function fnBlock(sql, name) {
  const re = new RegExp('create or replace function public\\.' + name + '\\([\\s\\S]*?\\n\\$(function)?\\$;', 'i');
  const m = re.exec(sql);
  assert.ok(m, '找不到函式 ' + name);
  return m[0];
}

test('apply.sql：交易包住、新增欄位與 CHECK、3 支函式改後台密碼並回傳通知欄位', () => {
  const sql = read(SQL_DIR + 'apply.sql');
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^commit;$/m);
  assert.match(sql.trim(), /notify pgrst, 'reload schema';$/);
  for (const c of ['reply_notify_status text', 'reply_notify_at timestamptz', 'reply_notify_error text']) {
    assert.ok(sql.includes('add column if not exists ' + c), c);
  }
  assert.ok(sql.includes("toolbox_feedback_reply_notify_status_check"));
  assert.ok(sql.includes("reply_notify_status is null or reply_notify_status in ('sent', 'not_bound', 'failed')"));
  assert.match(sql, /do \$\$[\s\S]*pg_constraint[\s\S]*end\s*\$\$;/);
  assert.ok(!/toolbox_feedback_admin_delete/.test(sql.replace(/^--.*$/gm, '')), '不可動 admin_delete');

  const list = fnBlock(sql, 'toolbox_feedback_admin_list');
  const upd = fnBlock(sql, 'toolbox_feedback_admin_update');
  const nr = fnBlock(sql, 'toolbox_feedback_admin_notify_reply');
  for (const b of [list, upd, nr]) {
    assert.ok(b.includes('public.toolbox_check_admin(p_secret)'));
    assert.ok(!b.includes('toolbox_check_admin_edit'));
    assert.ok(b.includes("'replyNotifyStatus'") && b.includes("'replyNotifyAt'") && b.includes("'replyNotifyError'"));
  }
  assert.ok(upd.includes("'後台密碼錯誤'") && nr.includes("'後台密碼錯誤'"));
  assert.ok(upd.includes('resolved_at = case'));

  // 測試模式分支：直接 return，不得有 update
  const tm = /if v_test then([\s\S]*?)end if;/.exec(nr);
  assert.ok(tm);
  assert.ok(!/\bupdate\b/i.test(tm[1].replace(/--.*$/gm, '')));
  assert.ok(tm[1].includes("'test_mode', true") && tm[1].includes("'bound', v_bound"));
  // 測試模式判斷要在任何 update 之前
  assert.ok(nr.indexOf('if v_test then') < nr.search(/\bupdate public\.toolbox_feedback\b/));
  // 空回覆不改 DB：empty_reply 在任何 update 之前
  assert.ok(nr.indexOf("'empty_reply'") < nr.search(/\bupdate public\.toolbox_feedback\b/));
  for (const st of ['not_bound', 'sent', 'failed']) {
    assert.ok(nr.includes("reply_notify_status = '" + st + "'"), st);
  }
  assert.ok(nr.includes('left(coalesce(v_err'));
  assert.ok(nr.includes('fin_report_push_accounts(array[r.user_id], v_msg)'));
  assert.ok(sql.includes('grant execute on function public.toolbox_feedback_admin_notify_reply(text, bigint, boolean) to anon, authenticated;'));
});

test('rollback.sql：3 支函式與變更前版本逐字相同，並刪除 CHECK 與欄位', () => {
  const rb = read(SQL_DIR + 'rollback.sql');
  const wish = read('supabase/pending-feedback-wish-notify-20261217/apply.sql');
  const base = read('supabase/pending-toolbox-feedback-20261210/apply.sql');
  assert.equal(fnBlock(rb, 'toolbox_feedback_admin_list'), fnBlock(wish, 'toolbox_feedback_admin_list'));
  assert.equal(fnBlock(rb, 'toolbox_feedback_admin_notify_reply'), fnBlock(wish, 'toolbox_feedback_admin_notify_reply'));
  assert.equal(fnBlock(rb, 'toolbox_feedback_admin_update'), fnBlock(base, 'toolbox_feedback_admin_update'));
  assert.match(rb, /^begin;$/m);
  assert.match(rb, /^commit;$/m);
  assert.match(rb.trim(), /notify pgrst, 'reload schema';$/);
  assert.ok(rb.includes('drop constraint if exists toolbox_feedback_reply_notify_status_check'));
  for (const c of ['reply_notify_status', 'reply_notify_at', 'reply_notify_error']) {
    assert.ok(rb.includes('drop column if exists ' + c), c);
  }
  assert.ok(rb.includes('清除'));
  assert.ok(fs.existsSync(path.join(WT, SQL_DIR + 'README.md')));
});

/* ---------- jsdom：載入後台頁 ---------- */
function baseRow(id, extra) {
  return Object.assign({
    id, kind: 'bug', area: 'finance', content: '內容 ' + id, images: [], userId: 'u-' + id,
    reporterName: '同仁' + id, department: '桃一處', pageUrl: 'https://toolbox.skyfunsystem.com/x', userAgent: '',
    status: 'open', adminNote: '', createdAt: '2026-12-17T01:00:00Z', updatedAt: null, resolvedAt: null
  }, extra || {});
}

function setup(opts) {
  const o = Object.assign({ host: 'toolbox.skyfunsystem.com', rows: [], notify: null }, opts || {});
  const db = o.rows.map((r) => JSON.parse(JSON.stringify(r)));
  const calls = [];
  const errors = [];

  async function backend(url, init) {
    const name = /\/rest\/v1\/rpc\/([^/?]+)/.exec(String(url))[1];
    const args = JSON.parse(init.body);
    calls.push({ name, args });
    const json = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (args.p_secret !== ADMIN_PW) return json({ ok: false, error: '後台密碼錯誤' });
    if (name === 'toolbox_feedback_admin_list') return json({ ok: true, rows: JSON.parse(JSON.stringify(db)), stats: { total: db.length } });
    const r = db.find((x) => x.id === args.p_id);
    if (name === 'toolbox_feedback_admin_update') {
      if (args.p_status) r.status = args.p_status;
      if (args.p_admin_note != null) r.adminNote = String(args.p_admin_note).trim();
      r.updatedAt = '2026-12-18T02:00:00Z';
      return json({ ok: true, row: JSON.parse(JSON.stringify(r)) });
    }
    if (name === 'toolbox_feedback_admin_notify_reply') {
      if (args.p_test) return json({ ok: true, sent: false, reason: 'test_mode', test_mode: true, bound: true });
      const res = o.notify ? o.notify(r) : { status: 'sent', at: '2026-12-18T02:15:00Z', error: null };
      r.replyNotifyStatus = res.status; r.replyNotifyAt = res.at; r.replyNotifyError = res.error;
      return json({ ok: true, sent: res.status === 'sent', bound: res.status !== 'not_bound',
        reason: res.status === 'sent' ? undefined : (res.status === 'failed' ? 'push_failed' : 'not_bound'),
        replyNotifyStatus: res.status, replyNotifyAt: res.at, replyNotifyError: res.error });
    }
    return json({ ok: false, error: 'unknown' });
  }

  const fakeSupabase = `window.supabase = { createClient: function (url) { return { rpc: function (name, args) {
      return window.fetch(url + '/rest/v1/rpc/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
        .then(function (res) { return res.json().then(function (d) { return { data: d, error: null, status: res.status }; }); });
    } }; } };`;
  let html = HTML
    .replace(/<script src="\.\.\/js\/admin-edit-secret\.js[^"]*"><\/script>/, () => '<script>' + EDIT_JS + '</script>')
    .replace('<script src="../js/supabase-config.js"></script>', '<script>window.SKYFUN_SUPABASE = { url: "https://fake.supabase.co", anonKey: "anon" };</script>')
    .replace(/<script src="https:\/\/cdn\.jsdelivr\.net[^"]*"><\/script>/, () => '<script>' + fakeSupabase + '</script>')
    .replace(/<link rel="stylesheet"[^>]*>/, '');
  assert.ok(html.includes('SkyfunAdminEdit'), 'admin-edit-secret.js 未內嵌');

  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(e));
  const dom = new JSDOM(html, {
    url: 'https://' + o.host + '/admin/feedback-dashboard.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      w.Response = Response;
      w.fetch = backend;
      w.sessionStorage.setItem('skyfun-pages-admin-secret', ADMIN_PW);
      // 本分頁已記住修改密碼：若儲存仍被攔截，p_secret 會被換成 EDIT_PW → 測試可抓到
      w.sessionStorage.setItem('skyfun_admin_edit_secret_v1', EDIT_PW);
      w.addEventListener('error', (e) => errors.push(e.error || e.message));
    }
  });
  return { dom, w: dom.window, doc: dom.window.document, calls, errors, db };
}

async function until(fn, ms = 3000) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('等待逾時');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const card = (doc, id) => doc.querySelector('article.fb[data-id="' + id + '"]');
const badge = (doc, id) => card(doc, id) && card(doc, id).querySelector('.fb-head .tag[data-notify]');
const editDialog = (doc) => doc.querySelector('[aria-labelledby="skyfun-edit-secret-title"]');

async function saveWith(env, id, note) {
  const c = card(env.doc, id);
  const ta = c.querySelector('.fb-note');
  ta.value = note;
  ta.dispatchEvent(new env.w.Event('input', { bubbles: true }));
  c.querySelector('.fb-save').click();
  await until(() => {
    const m = card(env.doc, id) && card(env.doc, id).querySelector('.fb-save-msg');
    return m && /^已儲存/.test(m.textContent) && !/中…$/.test(m.textContent) && m.textContent;
  });
}

test('jsdom：既有永久標籤 sent／not_bound／failed 顯示正確，null／undefined／空字串不顯示且不報錯', async () => {
  const env = setup({ rows: [
    baseRow(1, { replyNotifyStatus: 'sent', replyNotifyAt: '2026-12-18T02:15:00Z', replyNotifyError: null }),
    baseRow(2, { replyNotifyStatus: 'not_bound', replyNotifyAt: '2026-12-18T03:00:00Z' }),
    baseRow(3, { replyNotifyStatus: 'failed', replyNotifyAt: '2026-12-18T04:05:00Z', replyNotifyError: XSS }),
    baseRow(4, { replyNotifyStatus: null, replyNotifyAt: null, replyNotifyError: null }),
    baseRow(5),
    baseRow(6, { replyNotifyStatus: '' }),
    baseRow(7, { replyNotifyStatus: 'sent' })
  ] });
  try {
    await until(() => card(env.doc, 7));
    const b1 = badge(env.doc, 1);
    assert.equal(b1.textContent, '✅ 已 LINE 通知 12/18 10:15');
    assert.ok(b1.classList.contains('tag') && b1.classList.contains('n-sent'));
    // 位置：area tag 之後、.fb-time 之前
    assert.ok(b1.previousElementSibling.classList.contains('area'));
    assert.ok(b1.nextElementSibling.classList.contains('fb-time'));

    const b2 = badge(env.doc, 2);
    assert.equal(b2.textContent, '未綁定 LINE');
    assert.ok(b2.classList.contains('n-not_bound'));
    assert.ok(b2.title.includes('2026/12/18 11:00'));

    const b3 = badge(env.doc, 3);
    assert.equal(b3.textContent, '❌ LINE 通知失敗');
    assert.ok(b3.classList.contains('n-failed'));
    assert.ok(b3.title.includes(XSS), 'title 要含原始錯誤文字');
    assert.ok(b3.title.includes('2026/12/18 12:05'));
    assert.equal(card(env.doc, 3).querySelector('img'), null, '錯誤訊息不可被當成 HTML');
    assert.equal(env.w.__xss, undefined);

    for (const id of [4, 5, 6]) assert.equal(badge(env.doc, id), null, '#' + id + ' 不該有標籤');
    assert.equal(badge(env.doc, 7).textContent, '✅ 已 LINE 通知');
    assert.deepEqual(env.errors, []);
  } finally { env.w.close(); }
});

test('jsdom：按儲存直接用後台密碼呼叫 update 與 notify_reply，不跳修改密碼視窗；sent 後立即顯示標籤，重新整理仍在', async () => {
  const env = setup({ rows: [baseRow(10)] });
  try {
    await until(() => card(env.doc, 10));
    assert.equal(badge(env.doc, 10), null);
    await saveWith(env, 10, '已修正，謝謝回報');
    assert.equal(editDialog(env.doc), null, '不可跳出修改密碼視窗');
    const upd = env.calls.filter((c) => c.name === 'toolbox_feedback_admin_update');
    const nr = env.calls.filter((c) => c.name === 'toolbox_feedback_admin_notify_reply');
    assert.equal(upd.length, 1);
    assert.equal(nr.length, 1);
    assert.equal(upd[0].args.p_secret, ADMIN_PW);
    assert.equal(nr[0].args.p_secret, ADMIN_PW);
    assert.equal(nr[0].args.p_test, false);
    assert.ok(!env.calls.some((c) => c.args.p_secret === EDIT_PW), '不可改用修改密碼');

    const b = badge(env.doc, 10);
    assert.ok(b, '儲存後要立即出現標籤');
    assert.equal(b.textContent, '✅ 已 LINE 通知 12/18 10:15');
    assert.ok(card(env.doc, 10).querySelector('.fb-save-msg').textContent.includes('已 LINE 通知填寫人'));

    // 重新整理（等同 30 秒自動更新）：由 list 回傳的欄位重繪，標籤仍在
    const n0 = env.calls.length;
    env.doc.getElementById('btn-refresh').click();
    await until(() => env.calls.length > n0 && !env.doc.getElementById('btn-refresh').disabled);
    assert.equal(badge(env.doc, 10).textContent, '✅ 已 LINE 通知 12/18 10:15');
    // 篩選觸發的重繪也保留
    env.doc.getElementById('f-q').value = '#10';
    env.doc.getElementById('f-q').dispatchEvent(new env.w.Event('input'));
    assert.equal(badge(env.doc, 10).textContent, '✅ 已 LINE 通知 12/18 10:15');
    // 刪除仍屬修改密碼保護
    assert.equal(env.w.SkyfunAdminEdit.isWriteRpc('toolbox_feedback_admin_delete'), true);
    assert.equal(env.w.SkyfunAdminEdit.isWriteRpc('toolbox_feedback_admin_update'), false);
    assert.deepEqual(env.errors, []);
  } finally { env.w.close(); }
});

test('jsdom：非測試模式 failed 結果立即顯示失敗標籤（錯誤原因純文字）', async () => {
  const env = setup({ rows: [baseRow(20)], notify: () => ({ status: 'failed', at: '2026-12-18T05:00:00Z', error: XSS }) });
  try {
    await until(() => card(env.doc, 20));
    await saveWith(env, 20, '回覆內容');
    const b = badge(env.doc, 20);
    assert.equal(b.textContent, '❌ LINE 通知失敗');
    assert.ok(b.title.includes(XSS));
    assert.equal(card(env.doc, 20).querySelector('.fb-head img'), null);
    assert.equal(env.w.__xss, undefined);
  } finally { env.w.close(); }
});

test('jsdom：測試模式（p_test=true / test_mode）不覆蓋卡片原本的永久通知狀態', async () => {
  const env = setup({ host: 'staging.example.com', rows: [
    baseRow(30, { replyNotifyStatus: 'failed', replyNotifyAt: '2026-12-17T08:00:00Z', replyNotifyError: 'LINE 429' }),
    baseRow(31)
  ] });
  try {
    await until(() => card(env.doc, 31));
    await saveWith(env, 30, '測試站回覆');
    const nr = env.calls.filter((c) => c.name === 'toolbox_feedback_admin_notify_reply');
    assert.equal(nr.length, 1);
    assert.equal(nr[0].args.p_test, true);
    assert.equal(nr[0].args.p_secret, ADMIN_PW);
    assert.equal(editDialog(env.doc), null);
    const b = badge(env.doc, 30);
    assert.equal(b.textContent, '❌ LINE 通知失敗');
    assert.ok(b.title.includes('LINE 429'));
    assert.ok(card(env.doc, 30).querySelector('.fb-save-msg').textContent.includes('測試模式'));

    // 原本沒狀態的卡片，測試模式後也不會冒出標籤
    await saveWith(env, 31, '測試站回覆 2');
    assert.equal(badge(env.doc, 31), null);

    // 重新整理後仍是原本的永久狀態
    const n0 = env.calls.length;
    env.doc.getElementById('btn-refresh').click();
    await until(() => env.calls.length > n0 && !env.doc.getElementById('btn-refresh').disabled);
    assert.equal(badge(env.doc, 30).textContent, '❌ LINE 通知失敗');
    assert.equal(badge(env.doc, 31), null);
    assert.deepEqual(env.errors, []);
  } finally { env.w.close(); }
});
