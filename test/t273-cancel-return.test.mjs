/* T-273 行政專區「星鴻註銷物件申請」：退回補正
 * - 前端：實際在 jsdom 執行 js/admin-cancel-form.js（skyfunAuth.rpc／fetch 由測試攔截，不連網）
 * - SQL：只做靜態檢查（不連線任何資料庫）
 * 執行：NODE_PATH=/workspace/t231-biz-meeting/testdeps/node_modules node --test test/t273-cancel-return.test.mjs */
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
const INDEX = read('index.html');
const ACF = read('js/admin-cancel-form.js');
const DIR = 'supabase/pending-t273-cancel-return/';
const APPLY = read(DIR + 'apply.sql');
const ROLLBACK = read(DIR + 'rollback.sql');
const README = read(DIR + 'README.md');
const OCD = read('admin/object-cancel-dashboard.html');
const APD = read('admin/admin-points-dashboard.html');
const LIVE_PATH = path.join(WT, '..', 'live-functions.sql');
const LIVE = fs.existsSync(LIVE_PATH) ? fs.readFileSync(LIVE_PATH, 'utf8') : '';
// 第二輪增量檔（repo 外：/workspace/t273/round2/）；不存在時相關測試略過
const R2 = path.join(WT, '..', 'round2');
const readR2 = (f) => (fs.existsSync(path.join(R2, f)) ? fs.readFileSync(path.join(R2, f), 'utf8') : '');
const APPLY_R2 = readR2('apply-round2.sql');
const ENABLE_R2 = readR2('enable-line.sql');
const ROLLBACK_R2 = readR2('rollback-round2.sql');
const LIVE_BEFORE = readR2('live-functions-before.sql');
const skipR2 = !(APPLY_R2 && ENABLE_R2 && ROLLBACK_R2 && LIVE_BEFORE) && '找不到 /workspace/t273/round2 的第二輪 SQL';
const REVIEWER_IDS = ['4fcc3bee-a9ec-4781-a5db-d3048e2a4559', 'b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69', '5b1090c3-3404-4d11-8dec-c4c253e94e5c'];

let JSDOM = null;
for (const p of [process.env.JSDOM_PATH, 'jsdom', '/workspace/t231-biz-meeting/testdeps/node_modules/jsdom']) {
  if (!p) continue;
  try { ({ JSDOM } = require(p)); break; } catch (_) { JSDOM = null; }
}

const QIU = { id: '4fcc3bee-a9ec-4781-a5db-d3048e2a4559', name: '邱奕棋', username: 'qiu' };
const HUANG = { id: 'b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69', name: '黃怡婷', username: 'huang' };
const JIAN = { id: '5b1090c3-3404-4d11-8dec-c4c253e94e5c', name: '簡為倢', username: 'jian' };
const APPLICANT = { id: '11111111-1111-4111-8111-111111111111', name: '測試行政', username: 'applicant', team: '北一處' };
const OTHER = { id: '22222222-2222-4222-8222-222222222222', name: '其他同仁', username: 'other', team: '北二處' };

const NOTE = '1. 屋主因自住需求決定到期不續約，業務多次與屋主溝通並嘗試挽留，說明續約的保障與服務內容。\n2. 屋主仍堅持收回自住，已無法挽留，雙方協調後同意依約到期結束代管。\n3. 承接業者已確認接手後續事宜，相關文件已備妥，請協助註銷物件。';

function baseItem(over) {
  return Object.assign({
    id: 7, userName: '測試行政', team: '北一處', dept: '北一處', applicant: '測試行政', agentName: '王小明',
    region: '新北市', objectType: '代管物件', contractStatus: '到期不續約', leaseStart: '2024-01-01', leaseEnd: '2026-12-31',
    address: '新北市板橋區測試路1號', note: NOTE, takerCompany: '某某公司', takerAgent: '李大華', status: 'pending',
    adminNote: '', handledAt: null, doneByName: '', createdAt: new Date().toISOString(), fileCount: 0
  }, over || {});
}

function zoneHtml() {
  const s = INDEX.indexOf('<div id="cancel-obj-zone">');
  const e = INDEX.indexOf('<p class="acf-admin-link">', s);
  assert.ok(s > 0 && e > s, '找得到 cancel-obj-zone');
  return '<!doctype html><html><body>' + INDEX.slice(s, e) + '</div></body></html>';
}

const tick = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

/** 建立 jsdom 並執行 admin-cancel-form.js。db = { items, returns, canReturn, canDecide, infoFails } */
async function setup(user, db) {
  const dom = new JSDOM(zoneHtml(), { runScripts: 'outside-only', url: 'https://toolbox.example/' });
  const win = dom.window;
  const calls = [];
  win.confirm = () => true;
  win.HTMLElement.prototype.scrollIntoView = function () {};
  win.fetch = async () => ({ status: 200, json: async () => ({ ok: true, files: [] }) });
  win.SKYFUN_SUPABASE = { url: 'https://x.supabase.co', anonKey: 'anon' };
  win.skyfunAuth = {
    getToken: () => 'tok-' + user.username,
    getUser: () => user,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'object_cancel_list') {
        return { ok: true, counts: {}, canDecide: !!db.canDecide, items: db.items.map((x) => Object.assign({}, x)) };
      }
      if (name === 'object_cancel_return_info') {
        if (db.infoFails) throw new Error('Could not find the function public.object_cancel_return_info(p_token)');
        return { ok: true, canReturn: !!db.canReturn, lineEnabled: false, items: (db.returns || []).map((x) => Object.assign({}, x)) };
      }
      if (name === 'object_cancel_return') {
        if (!db.canReturn) return { ok: false, error: '只有邱奕棋、黃怡婷、簡為倢可以退回補正' };
        db.returns = (db.returns || []).filter((r) => r.id !== args.p_id);
        db.returns.push({ id: args.p_id, isReturned: true, reason: args.p_reason, returnedByName: user.name,
          returnedAt: new Date().toISOString(), returnCount: 1, resubmittedAt: null, mine: false });
        return Object.assign({ ok: true, lineEnabled: false, lineRecipients: 0, lineError: '' }, db.returnResult || {});
      }
      if (name === 'object_cancel_resubmit') {
        const r = (db.returns || []).find((x) => x.id === args.p_id);
        if (r) { r.isReturned = false; r.resubmittedAt = new Date().toISOString(); }
        const it = db.items.find((x) => x.id === args.p_id);
        Object.assign(it, args.p_data, { status: 'pending' });
        return { ok: true, id: args.p_id, status: 'pending' };
      }
      if (name === 'object_cancel_submit') return { ok: true, id: 999 };
      return { ok: true };
    }
  };
  win.eval(ACF);
  for (let i = 0; i < 50 && typeof win.adminCancelFormOnShow !== 'function'; i++) await tick(1);
  assert.equal(typeof win.adminCancelFormOnShow, 'function', 'bind() 已執行');
  win.adminCancelFormOnShow();
  await tick();
  const doc = win.document;
  const $ = (sel) => doc.querySelector(sel);
  const open = async (id) => { doc.querySelector('[data-open="' + id + '"]').click(); await tick(); };
  return { win, doc, $, calls, open, names: () => calls.map((c) => c.name) };
}

const skip = !JSDOM && '缺少 jsdom（請設定 NODE_PATH）';

/* ---------- 前端：邱奕棋退回 ---------- */
test('邱奕棋：未審核且非退回中的申請多一顆「↩️ 退回補正」；原因必填；確認後呼叫 object_cancel_return 並顯示已退回補正', { skip }, async () => {
  const db = { items: [baseItem()], returns: [], canReturn: true, canDecide: true };
  const t = await setup(QIU, db);
  assert.ok(t.names().includes('object_cancel_return_info'), '列表後另外呼叫 object_cancel_return_info');
  await t.open(7);
  const btn = t.$('[data-return-open="7"]');
  assert.ok(btn, '有退回補正按鈕');
  assert.match(btn.textContent, /↩️ 退回補正/);
  assert.ok(t.$('[data-decide-open="approve"]') && t.$('[data-decide-open="reject"]'), '同意／不同意仍在');
  btn.click(); await tick();
  const box = t.$('#acf-reject-reason');
  assert.ok(box, '出現原因輸入框');
  assert.ok(t.$('[data-return="7"]'), '確認按鈕');
  assert.ok(t.$('[data-decide-cancel]'), '取消按鈕');
  // 空白原因 → 不呼叫
  box.value = '   ';
  t.$('[data-return="7"]').click(); await tick();
  assert.ok(!t.names().includes('object_cancel_return'), '空白原因不送出');
  assert.equal(t.$('#acf-detail-msg').textContent, '請填寫退回原因');
  // 取消
  t.$('[data-decide-cancel]').click(); await tick();
  assert.ok(!t.$('#acf-reject-reason'), '取消後收起');
  // 填原因送出
  t.$('[data-return-open="7"]').click(); await tick();
  t.$('#acf-reject-reason').value = '簽呈缺承接業者用印，請補上';
  t.$('[data-return="7"]').click(); await tick(20);
  const call = t.calls.find((c) => c.name === 'object_cancel_return');
  assert.deepEqual(JSON.parse(JSON.stringify(call.args)), { p_token: 'tok-qiu', p_id: 7, p_reason: '簽呈缺承接業者用印，請補上' });
  assert.equal(t.$('.acf-badge').textContent, '已退回補正');
  assert.ok(t.$('.acf-item.is-returned'));
  const detail = t.$('.acf-detail').textContent;
  assert.match(detail, /已退回補正，待申請人修改重送/);
  assert.match(detail, /退回原因：簽呈缺承接業者用印，請補上/);
  assert.match(detail, /由 邱奕棋 於 .+ 退回/);
  assert.ok(!t.$('[data-decide-open]'), '退回中不顯示同意／不同意');
  assert.ok(!t.$('[data-return-open]'), '退回中不再顯示退回按鈕');
  assert.ok(!t.$('[data-resubmit-open]'), '邱奕棋不是送件人，看不到修改重送');
});

for (const who of [HUANG, JIAN]) {
  test(who.name + '（第二輪開放，伺服器 canReturn=true）：可以退回補正，送出 object_cancel_return；同意／不同意仍在', { skip }, async () => {
    const db = { items: [baseItem()], returns: [], canReturn: true, canDecide: true };
    const t = await setup(who, db);
    await t.open(7);
    assert.ok(t.$('[data-decide-open="approve"]') && t.$('[data-decide-open="reject"]'), '同意／不同意仍在');
    t.$('[data-return-open="7"]').click(); await tick();
    t.$('#acf-reject-reason').value = '請補上承接業者用印';
    t.$('[data-return="7"]').click(); await tick(20);
    const call = t.calls.find((c) => c.name === 'object_cancel_return');
    assert.ok(call, '呼叫 object_cancel_return');
    assert.equal(call.args.p_token, 'tok-' + who.username);
    assert.equal(t.$('.acf-badge').textContent, '已退回補正');
    assert.match(t.$('.acf-detail').textContent, new RegExp('由 ' + who.name + ' 於 .+ 退回'));
  });
}

test('審核人但伺服器 canReturn=false（例如第二輪 SQL 尚未套用）：看不到退回按鈕，同意／不同意照舊', { skip }, async () => {
  const t = await setup(HUANG, { items: [baseItem()], returns: [], canReturn: false, canDecide: true });
  await t.open(7);
  assert.ok(!t.$('[data-return-open]'));
  assert.ok(t.$('[data-decide-open="approve"]') && t.$('[data-decide-open="reject"]'));
});

test('非審核人：即使伺服器回 canReturn=true（異常），前端雙重限制仍不顯示退回按鈕，也不會呼叫 object_cancel_return', { skip }, async () => {
  for (const who of [OTHER, APPLICANT, { id: '', name: '無 id', username: 'noid' }]) {
    const t = await setup(who, { items: [baseItem()], returns: [], canReturn: true, canDecide: false });
    await t.open(7);
    assert.ok(!t.$('[data-return-open]'), who.name);
    assert.ok(!t.$('[data-decide-open]'), who.name);
    assert.ok(!t.names().includes('object_cancel_return'), who.name);
  }
});

test('非審核人：無 canDecide 時審核框文字列出三位審核人', { skip }, async () => {
  const t = await setup(OTHER, { items: [baseItem()], returns: [], canReturn: false, canDecide: false });
  await t.open(7);
  assert.match(t.$('.acf-detail').textContent, /同意解編、不同意解編由邱奕棋、黃怡婷、簡為倢處理/);
});

test('退回後 LINE 結果提示：開關開且送達／開但沒送到', { skip }, async () => {
  for (const [result, expect] of [
    [{ lineEnabled: true, lineRecipients: 1, lineError: '' }, /已退回補正，並已 LINE 通知送件人/],
    [{ lineEnabled: true, lineRecipients: 0, lineError: '送件人尚未綁定 LINE' }, /LINE 沒有通知到：送件人尚未綁定 LINE/],
    [{ lineEnabled: false, lineRecipients: 0, lineError: '' }, /申請人可在列表看到原因並修改重送/]
  ]) {
    const t = await setup(JIAN, { items: [baseItem()], returns: [], canReturn: true, canDecide: true, returnResult: result });
    await t.open(7);
    t.$('[data-return-open="7"]').click(); await tick();
    t.$('#acf-reject-reason').value = '缺簽呈';
    t.$('[data-return="7"]').click(); await tick(20);
    assert.match(t.$('#acf-flash').textContent, expect);
  }
});

test('前端退回權限：以伺服器 canReturn 為準，另要求帳號 id 在三位審核人清單；文字不再寫「只有邱奕棋」', () => {
  assert.match(ACF, /state\.canReturn = res\.canReturn === true;/);
  assert.ok(!/name\s*===\s*'邱奕棋'/.test(ACF));
  assert.match(ACF, /function canReturn\(\) \{ return !!\(state\.returnInfoOk && state\.canReturn && isReviewerAccount\(\)\); \}/);
  assert.match(ACF, /function isReviewerAccount\(\) \{\n\s+const u = auth\(\)\?\.getUser\?\.\(\);\n\s+return !!\(u && DECIDE_ACCOUNT_IDS\.has\(String\(u\.id \|\| ''\)\)\);/);
  assert.match(ACF, /const RETURN_DENIED_MSG = '只有邱奕棋、黃怡婷、簡為倢可以退回補正';/);
  assert.ok(!ACF.includes('只有邱奕棋可以'), '不再有「只有邱奕棋可以…」');
  assert.ok(!/退回補正：只有邱奕棋/.test(ACF));
  // DECIDE 清單＝三位審核人（與 SQL 一致）
  const ids = [...ACF.slice(ACF.indexOf('const DECIDE_ACCOUNT_IDS'), ACF.indexOf(']);', ACF.indexOf('const DECIDE_ACCOUNT_IDS'))).matchAll(/'([0-9a-f-]{36})'/g)].map((m) => m[1]);
  assert.deepEqual(ids, REVIEWER_IDS);
});

test('object_cancel_return_info 不存在／失敗：列表照常顯示，不出現退回功能與「已退回補正」頁籤', { skip }, async () => {
  const t = await setup(QIU, { items: [baseItem(), baseItem({ id: 8, address: '台北市測試路2號', status: 'done', doneByName: '邱奕棋', handledAt: new Date().toISOString() })], infoFails: true, canDecide: true });
  assert.equal(t.doc.querySelectorAll('.acf-item').length, 2, '列表照常');
  const chips = [...t.doc.querySelectorAll('#acf-filters .acf-chip')].map((c) => c.textContent);
  assert.ok(!chips.some((c) => c.includes('已退回補正')), chips.join(','));
  assert.ok(chips.some((c) => c.startsWith('未審核 1')));
  await t.open(7);
  assert.ok(!t.$('[data-return-open]'));
  assert.ok(t.$('[data-decide-open="approve"]'), '原本審核按鈕在');
});

/* ---------- 前端：申請人修改重送 ---------- */
test('申請人本人（mine=true）：看到原因、退回人、「修改並重新送出」；表單帶入所有欄位；送出呼叫 object_cancel_resubmit（不是 submit）', { skip }, async () => {
  const db = {
    items: [baseItem()],
    returns: [{ id: 7, isReturned: true, reason: '地址少樓層', returnedByName: '邱奕棋', returnedAt: '2026-12-30T02:00:00Z', returnCount: 1, resubmittedAt: null, mine: true }],
    canReturn: false, canDecide: false
  };
  const t = await setup(APPLICANT, db);
  assert.equal(t.$('.acf-badge').textContent, '已退回補正');
  await t.open(7);
  const detail = t.$('.acf-detail').textContent;
  assert.match(detail, /退回原因：地址少樓層/);
  assert.match(detail, /由 邱奕棋 於/);
  assert.ok(!/尚未審核。同意解編/.test(detail), '退回中顯示退回提示而非一般未審核提示');
  const btn = t.$('[data-resubmit-open="7"]');
  assert.ok(btn);
  assert.match(btn.textContent, /修改並重新送出/);
  btn.click(); await tick();
  const form = t.$('#acf-form');
  assert.equal(form.hidden, false);
  const el = form.elements;
  assert.equal(el.dept.value, '北一處');
  assert.equal(el.applicant.value, '測試行政');
  assert.equal(el.agentName.value, '王小明');
  assert.equal(el.region.value, '新北市');
  assert.equal(el.objectType.value, '代管物件');
  assert.equal(el.contractStatus.value, '到期不續約');
  assert.equal(el.leaseStart.value, '2024-01-01');
  assert.equal(el.leaseEnd.value, '2026-12-31');
  assert.equal(el.address.value, '新北市板橋區測試路1號');
  assert.equal(el.note.value, NOTE);
  assert.equal(el.takerCompany.value, '某某公司');
  assert.equal(el.takerAgent.value, '李大華');
  assert.equal(t.$('#acf-submit').textContent, '重新送出');
  assert.match(t.$('#acf-form .acf-lead').textContent, /修改退回補正的申請/);
  el.address.value = '新北市板橋區測試路1號3樓';
  form.dispatchEvent(new t.win.Event('submit', { cancelable: true })); await tick(20);
  const call = t.calls.find((c) => c.name === 'object_cancel_resubmit');
  assert.ok(call, '呼叫 object_cancel_resubmit');
  assert.ok(!t.names().includes('object_cancel_submit'), '不呼叫 object_cancel_submit');
  assert.equal(call.args.p_id, 7);
  assert.equal(call.args.p_token, 'tok-applicant');
  assert.equal(call.args.p_data.address, '新北市板橋區測試路1號3樓');
  assert.equal(call.args.p_data.note, NOTE);
  assert.equal(Object.keys(call.args.p_data).sort().join(','), 'address,agentName,applicant,contractStatus,dept,leaseEnd,leaseStart,note,objectType,region,takerAgent,takerCompany');
  assert.equal(form.hidden, true, '送出後收起表單');
  assert.equal(t.$('.acf-badge').textContent, '未審核', '回到未審核');
  const d2 = t.$('.acf-detail').textContent;
  assert.match(d2, /曾退回補正/);
  assert.match(d2, /上次退回原因：地址少樓層/, '保留上次退回原因');
  assert.ok(t.$('[data-upload="7"]'), '可補上傳簽呈（沿用現有上傳）');
  // 之後按「新增」回到一般新增模式
  t.$('#acf-new').click(); await tick();
  assert.equal(t.$('#acf-submit').textContent, '送出申請');
  assert.match(t.$('#acf-form .acf-lead').textContent, /所有欄位皆必填/);
});

test('取消重送：表單收起並回到新增模式；之後新增申請照舊呼叫 object_cancel_submit', { skip }, async () => {
  const db = {
    items: [baseItem()],
    returns: [{ id: 7, isReturned: true, reason: 'x', returnedByName: '邱奕棋', returnedAt: '2026-12-30T02:00:00Z', returnCount: 1, mine: true }]
  };
  const t = await setup(APPLICANT, db);
  await t.open(7);
  t.$('[data-resubmit-open="7"]').click(); await tick();
  t.$('#acf-cancel').click(); await tick();
  assert.equal(t.$('#acf-form').hidden, true);
  t.$('#acf-new').click(); await tick();
  const form = t.$('#acf-form');
  for (const [k, v] of Object.entries({ dept: '北一處', applicant: 'a', agentName: 'b', region: '新北市', objectType: '代管物件',
    contractStatus: '到期不續約', leaseStart: '2024-01-01', leaseEnd: '2026-01-01', address: '某地址', note: NOTE, takerCompany: 'c', takerAgent: 'd' })) {
    form.elements[k].value = v;
  }
  form.dispatchEvent(new t.win.Event('submit', { cancelable: true })); await tick(20);
  assert.ok(t.names().includes('object_cancel_submit'));
  assert.ok(!t.names().includes('object_cancel_resubmit'));
});

test('其他人（非送件人、非審核人）：看得到退回原因與退回人，但沒有修改重送按鈕', { skip }, async () => {
  const db = { items: [baseItem()], returns: [{ id: 7, isReturned: true, reason: '請補簽呈', returnedByName: '邱奕棋', returnedAt: '2026-12-30T02:00:00Z', returnCount: 2, mine: false }] };
  const t = await setup(OTHER, db);
  await t.open(7);
  const d = t.$('.acf-detail').textContent;
  assert.match(d, /退回原因：請補簽呈/);
  assert.match(d, /（第 2 次）/);
  assert.ok(!t.$('[data-resubmit-open]'));
  assert.ok(!t.$('[data-decide-open]'));
});

test('審核人打開退回中的申請：不顯示同意／不同意，顯示待申請人修改重送提示', { skip }, async () => {
  const db = { items: [baseItem()], returns: [{ id: 7, isReturned: true, reason: 'x', returnedByName: '邱奕棋', returnedAt: '2026-12-30T02:00:00Z', returnCount: 1, mine: false }], canDecide: true, canReturn: false };
  const t = await setup(HUANG, db);
  await t.open(7);
  assert.ok(!t.$('[data-decide-open]'));
  assert.match(t.$('.acf-detail').textContent, /已退回補正，待申請人修改重送/);
});

test('篩選頁籤「已退回補正」與統計：退回中不算在「未審核」頁籤、儀表板未審核含退回並另標示', { skip }, async () => {
  const now = new Date().toISOString();
  const db = {
    items: [baseItem(), baseItem({ id: 8, address: 'B' }), baseItem({ id: 9, address: 'C', status: 'done', handledAt: now, doneByName: '邱奕棋' })],
    returns: [
      { id: 7, isReturned: true, reason: 'x', returnedByName: '邱奕棋', returnedAt: now, returnCount: 1, mine: false },
      // 已被審核成 done 的舊退回紀錄：不算退回中
      { id: 9, isReturned: true, reason: 'y', returnedByName: '邱奕棋', returnedAt: now, returnCount: 1, mine: false }
    ]
  };
  const t = await setup(OTHER, db);
  const chips = [...t.doc.querySelectorAll('#acf-filters .acf-chip')].map((c) => c.textContent);
  assert.deepEqual(chips, ['全部 3', '未審核 1', '已退回補正 1', '同意解編 1', '不同意解編 0']);
  t.doc.querySelector('[data-filter="returned"]').click(); await tick();
  const rows = [...t.doc.querySelectorAll('.acf-item .acf-row-addr')].map((x) => x.textContent);
  assert.deepEqual(rows, ['新北市板橋區測試路1號']);
  t.doc.querySelector('[data-filter="pending"]').click(); await tick();
  assert.deepEqual([...t.doc.querySelectorAll('.acf-item .acf-row-addr')].map((x) => x.textContent), ['B']);
  const dash = t.$('#acf-dash-chips').textContent;
  assert.match(dash, /2未審核/);
  assert.match(dash, /1其中已退回補正/);
});

test('XSS：退回原因、退回人一律 esc() 跳脫', { skip }, async () => {
  const db = { items: [baseItem()], returns: [{ id: 7, isReturned: true, reason: '<img src=x onerror=alert(1)>', returnedByName: '<b>壞</b>', returnedAt: '2026-12-30T02:00:00Z', returnCount: 1, mine: true }] };
  const t = await setup(APPLICANT, db);
  await t.open(7);
  assert.ok(!t.$('.acf-detail img'));
  assert.ok(!t.$('.acf-detail b'));
  assert.match(t.$('.acf-detail').innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('index.html：admin-cancel-form.js 快取版本號＝正式版現有版本號加 -t273、有「已退回補正」樣式', () => {
  assert.match(INDEX, /<script src="\.\/js\/admin-cancel-form\.js\?v=20261214-mrg1-r2all1-t273"><\/script>/);
  assert.equal((INDEX.match(/admin-cancel-form\.js\?v=/g) || []).length, 1, '只引用一次');
  assert.ok(!INDEX.includes('admin-cancel-form.js?v=20261214-mrg1-r2all1"'), '舊版本號已換掉');
  assert.ok(!INDEX.includes('t273return1'), '不用第一輪測試用版本號');
  assert.match(INDEX, /\.acf-badge--returned \{/);
});

/* ---------- 後台頁面 ---------- */
test('後台兩頁：呼叫 object_cancel_return_info 失敗就照舊；退回中標示「已退回補正」；儲存備註不碰退回紀錄', () => {
  assert.match(OCD, /async function loadReturns\(\) \{\n\s+returns = \{\};\n\s+if \(!toolboxToken\(\)\) return;\n\s+try \{/);
  assert.match(OCD, /\} catch \{ returns = \{\}; \}/);
  assert.match(OCD, /isReturnedHere\(it\) \? '<span class="badge b-returned">已退回補正<\/span>'/);
  assert.match(APD, /sb\(\)\.rpc\('object_cancel_return_info', \{ p_token: toolboxToken\(\) \}\)/, '不經過會加 p_secret 的 rpc()');
  assert.match(APD, /\} catch \{ cancelA\.returns = \{\}; \}/);
  assert.match(APD, />已退回補正<\/b>/);
  for (const src of [OCD, APD]) {
    assert.ok(!/object_cancel_return\(|'object_cancel_return'|object_cancel_resubmit/.test(src), '後台不寫退回紀錄');
  }
  // 儲存備註仍只呼叫 object_cancel_admin_update（只寫 object_cancel_requests.admin_note）
  assert.match(OCD, /kind === 'note'[\s\S]{0,200}object_cancel_admin_update/);
});

test('後台兩頁與 admin-cancel-form.js：內嵌 script 語法正確', () => {
  for (const [name, html] of [['object-cancel-dashboard', OCD], ['admin-points-dashboard', APD]]) {
    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length > 0, name);
    for (const s of scripts) assert.doesNotThrow(() => new Function(s), name);
  }
  assert.doesNotThrow(() => new Function(ACF));
});

test('後台 object-cancel-dashboard：退回判斷函式實際運作（status 已非 pending 則不算）', () => {
  const s = OCD.indexOf('      let returns = {};');
  const e = OCD.indexOf('      async function loadReturns()');
  const f = new Function('badge', OCD.slice(s, e) + '\nreturn { set: (r) => { returns = r; }, itemBadge, isReturnedHere };')((st) => '[' + st + ']');
  f.set({ 1: { isReturned: true }, 2: { isReturned: true }, 3: { isReturned: false } });
  assert.equal(f.itemBadge({ id: 1, status: 'pending' }), '<span class="badge b-returned">已退回補正</span>');
  assert.equal(f.itemBadge({ id: 2, status: 'done' }), '[done]');
  assert.equal(f.itemBadge({ id: 3, status: 'pending' }), '[pending]');
  assert.equal(f.itemBadge({ id: 4, status: 'pending' }), '[pending]');
});

/* ---------- SQL 靜態檢查（不連線資料庫） ---------- */
const EXISTING_FNS = ['object_cancel_admin_list', 'object_cancel_admin_update', 'object_cancel_can_decide', 'object_cancel_decide',
  'object_cancel_items_json', 'object_cancel_list', 'object_cancel_notify_decision', 'object_cancel_set_done', 'object_cancel_submit',
  'admin_qa_user_id', 'object_cancel_counts_json', 'object_cancel_daily_remind', 'object_cancel_my', 'object_cancel_files_json'];

test('SQL：只新增，不取代既有函式、不改既有表／欄位／約束；不碰 lockdown-legacy-secret', () => {
  const sql = APPLY.replace(/--.*$/gm, '');
  const created = [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)/gi)].map((m) => m[1]).sort();
  assert.deepEqual(created, ['object_cancel_can_return', 'object_cancel_resubmit', 'object_cancel_return', 'object_cancel_return_info']);
  for (const n of EXISTING_FNS) assert.ok(!new RegExp('function\\s+public\\.' + n + '\\s*\\(', 'i').test(sql), '不重建 ' + n);
  if (LIVE) {
    const live = [...LIVE.matchAll(/FUNCTION public\.(\w+)\(/g)].map((m) => m[1]);
    for (const n of live) assert.ok(!created.includes(n), n + ' 是線上既有函式');
  }
  assert.ok(!/alter\s+table\s+public\.object_cancel_requests/i.test(sql), '不改 object_cancel_requests');
  assert.ok(!/drop\s+(constraint|function|table|column)/i.test(sql), 'apply 不刪任何東西');
  assert.ok(!/alter\s+function/i.test(sql));
  const tables = [...sql.matchAll(/create\s+table\s+if\s+not\s+exists\s+public\.(\w+)/gi)].map((m) => m[1]).sort();
  assert.deepEqual(tables, ['object_cancel_return_log', 'object_cancel_return_settings', 'object_cancel_returns']);
  for (const t of tables) {
    assert.match(sql, new RegExp('alter table public\\.' + t + ' enable row level security;'));
    assert.match(sql, new RegExp('revoke all on public\\.' + t + ' from anon, authenticated;'));
  }
  for (const s of [APPLY, ROLLBACK]) assert.ok(!/lockdown/i.test(s));
  assert.ok(!fs.existsSync(path.join(WT, DIR, 'lockdown-legacy-secret.sql')));
  // 防呆：線上已有同名函式就停止
  assert.match(APPLY, /raise exception 'T-273：函式 public\.% 已存在，停止套用（不可取代既有函式）'/);
  // object_cancel_requests 只在 resubmit 更新，且不動 user_id/created_at/status
  const upd = sql.match(/update public\.object_cancel_requests set([\s\S]*?)where id = p_id/gi) || [];
  assert.equal(upd.length, 1);
  assert.ok(!/\b(user_id|created_at|status|username|user_name|handled_at|done_by|admin_note)\s*=/.test(upd[0]), upd[0]);
});

test('SQL：object_cancel_returns 欄位與 request_id 參照；設定預設 false（on conflict do nothing）', () => {
  assert.match(APPLY, /request_id bigint primary key references public\.object_cancel_requests\(id\) on delete cascade/);
  for (const c of ['is_returned boolean not null default false', 'reason text', 'returned_by uuid', 'returned_by_name text',
    'returned_at timestamptz', 'return_count int', 'resubmitted_at timestamptz', 'updated_at timestamptz']) {
    assert.ok(APPLY.includes(c), c);
  }
  assert.match(APPLY, /create table if not exists public\.object_cancel_return_settings \(\n  key text primary key,\n  value text not null,\n  updated_at timestamptz default now\(\)\n\);/);
  assert.match(APPLY, /insert into public\.object_cancel_return_settings \(key, value\) values \('return_line_enabled', 'false'\)\non conflict \(key\) do nothing;/);
  assert.match(README, /update public\.object_cancel_return_settings set value = 'true'/);
});

function canReturnSrc(sql) {
  const s = sql.indexOf('function public.object_cancel_can_return');
  assert.ok(s > 0);
  return sql.slice(s, sql.indexOf('$$;', s));
}

/** 依 SQL 原始碼模擬 object_cancel_can_return：id 清單 ∧ active ∧ object_cancel_can_decide */
function simulateCanReturn(src, acc, canDecide) {
  const ids = [...src.replace(/--.*$/gm, '').matchAll(/'([0-9a-f-]{36})'::uuid/g)].map((m) => m[1]);
  const needActive = /a\.status = 'active'/.test(src);
  const needDecide = /\) and coalesce\(public\.object_cancel_can_decide\(p_uid\), false\);/.test(src);
  if (!acc) return false;
  return ids.includes(acc.id) && (!needActive || acc.status === 'active') && (!needDecide || !!canDecide);
}

test('SQL：退回權限＝三位審核人帳號 id ＋ active ＋ object_cancel_can_decide（雙重限制）', () => {
  const fnSrc = canReturnSrc(APPLY);
  const ids = [...fnSrc.replace(/--.*$/gm, '').matchAll(/'([0-9a-f-]{36})'::uuid/g)].map((m) => m[1]);
  assert.deepEqual(ids, REVIEWER_IDS);
  assert.match(fnSrc, /a\.status = 'active'/);
  assert.match(fnSrc, /a\.id = p_uid/);
  assert.match(fnSrc, /\) and coalesce\(public\.object_cancel_can_decide\(p_uid\), false\);/);
  // 與線上 object_cancel_can_decide 的清單一致
  if (LIVE_BEFORE) {
    const d = LIVE_BEFORE.slice(LIVE_BEFORE.indexOf('FUNCTION public.object_cancel_can_decide('), LIVE_BEFORE.indexOf('$function$\n;', LIVE_BEFORE.indexOf('FUNCTION public.object_cancel_can_decide(')));
    assert.deepEqual([...d.matchAll(/'([0-9a-f-]{36})'::uuid/g)].map((m) => m[1]).sort(), [...REVIEWER_IDS].sort());
  }
  // 模擬：三位審核人（active 且 can_decide）可退回；其他人、停用帳號、can_decide=false 都不行
  for (const id of REVIEWER_IDS) {
    assert.equal(simulateCanReturn(fnSrc, { id, status: 'active' }, true), true, id);
    assert.equal(simulateCanReturn(fnSrc, { id, status: 'disabled' }, true), false, id + ' 停用');
    assert.equal(simulateCanReturn(fnSrc, { id, status: 'active' }, false), false, id + ' can_decide=false');
  }
  for (const id of [APPLICANT.id, OTHER.id, '00000000-0000-0000-0000-000000000000']) {
    assert.equal(simulateCanReturn(fnSrc, { id, status: 'active' }, true), false, id);
  }
  assert.equal(simulateCanReturn(fnSrc, null, true), false, '帳號不存在');
  // 錯誤訊息
  assert.match(fnBody('object_cancel_return'), /'只有邱奕棋、黃怡婷、簡為倢可以退回補正'/);
  assert.ok(!APPLY.includes('只有邱奕棋可以退回補正'));
});

/** 把 SQL format(E'...%s...', a, b, …) 的樣板依序代入，產生實際 LINE 訊息 */
function renderLineMsg(body, values) {
  const m = body.match(/v_msg := format\(E'((?:[^']|'')*)',/);
  assert.ok(m, '找得到訊息樣板');
  const tpl = m[1].replace(/''/g, "'").replace(/\\n/g, '\n');
  let i = 0;
  const out = tpl.replace(/%s/g, () => values[i++]);
  assert.equal(i, values.length, '%s 個數＝參數個數');
  const args = body.slice(m.index + m[0].length, body.indexOf(');\n', m.index)).split('\n').map((s) => s.trim()).filter(Boolean).join(' ');
  return { out, args };
}

test('SQL：LINE 訊息內容含退回原因、退回人，並提醒申請人修改後重新送出', () => {
  const b = fnBody('object_cancel_return');
  const { out, args } = renderLineMsg(b, ['王小明', '12/30', '新北市板橋區測試路1號', '北一處', '測試行政', '簽呈缺承接業者用印', '黃怡婷', '12/30 10:15']);
  assert.equal(out, [
    '↩️ 星鴻註銷物件申請：已退回補正',
    '王小明 您好：',
    '您 12/30 送出的註銷申請已被退回，請依退回原因修改後重新送出。',
    '',
    '📍 新北市板橋區測試路1號',
    '申請：北一處・測試行政',
    '退回原因：簽呈缺承接業者用印',
    '退回人：黃怡婷（12/30 10:15）',
    '',
    '請到工具箱「行政專區 → 星鴻註銷物件申請」打開這筆申請，按「✏️ 修改並重新送出」；重新送出後會回到「未審核」再審核。'
  ].join('\n'));
  // 參數順序：送件人、送出日、地址、處所、申請人、原因、退回人、退回時間
  const order = ['v_row.user_name', 'v_row.created_at', 'v_row.address', 'v_row.dept', 'v_row.applicant', 'v_reason', 'v_name', 'v_ret.returned_at'];
  let at = -1;
  for (const k of order) { const i = args.indexOf(k, at + 1); assert.ok(i > at, '參數順序：' + k); at = i; }
  assert.match(b, /left\(v_msg, 4900\)/);
});

test('SQL：LINE 機制與 object_cancel_notify_decision（不同意解編通知送件人）相同；開關預設關；發送失敗不影響退回', () => {
  const b = fnBody('object_cancel_return').replace(/--.*$/gm, '');
  for (const s of [
    "select value into v_token from public.line_settings where key = 'channel_access_token';",
    "from public.line_bindings b where b.user_id = v_row.user_id and coalesce(b.line_user_id, '') <> '';",
    "if coalesce(v_token, '') = '' then v_err := 'LINE 尚未設定';",
    "elsif v_to is null then v_err := '送件人尚未綁定 LINE';",
    "url := 'https://api.line.me/v2/bot/message/multicast',",
    "body := jsonb_build_object('to', to_jsonb(v_to), 'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(v_msg, 4900)))),",
    "headers := jsonb_build_object('Authorization', 'Bearer ' || v_token, 'Content-Type', 'application/json'));"
  ]) {
    assert.ok(b.includes(s), s);
    if (LIVE_BEFORE) {
      const n = LIVE_BEFORE.slice(LIVE_BEFORE.indexOf('FUNCTION public.object_cancel_notify_decision('), LIVE_BEFORE.indexOf('$function$\n;', LIVE_BEFORE.indexOf('FUNCTION public.object_cancel_notify_decision(')));
      assert.ok(n.replace(/\br\./g, 'v_row.').includes(s), 'notify_decision 也是：' + s);
    }
  }
  // 開關：只有 return_line_enabled = 'true' 才發
  const guard = b.indexOf('if coalesce(v_enabled, false) then');
  assert.ok(guard > 0 && b.indexOf("select value into v_token") > guard && b.indexOf('net.http_post') > guard);
  assert.match(b, /select coalesce\(value, ''\) = 'true' into v_enabled from public\.object_cancel_return_settings where key = 'return_line_enabled';/);
  assert.match(APPLY, /values \('return_line_enabled', 'false'\)\non conflict \(key\) do nothing;/);
  // http_post 包在 begin … exception 內；錯誤訊息不含 sqlerrm（避免帶出任何連線內容）
  assert.match(b, /begin\n\s+perform net\.http_post\([\s\S]*?v_sent := coalesce\(array_length\(v_to, 1\), 0\);\n\s+exception when others then\n\s+v_err := 'LINE 發送失敗';\n\s+end;/);
  assert.ok(!/sqlerrm/i.test(b));
  assert.match(b, /set line_at = case when v_err = '' then now\(\) else null end, line_error = v_err/);
  // 回傳給前端的 LINE 結果
  assert.match(b, /'lineEnabled', coalesce\(v_enabled, false\), 'lineRecipients', v_sent, 'lineError', v_err/);
});

/* ---------- 第二輪增量檔（/workspace/t273/round2） ---------- */
const stripComments = (s) => s.replace(/--.*$/gm, '');
function fnFrom(sql, name) {
  const s = sql.indexOf('create or replace function public.' + name + '(');
  assert.ok(s >= 0, name);
  const endTok = name === 'object_cancel_can_return' ? '\n$$;' : 'end; $$;';
  return sql.slice(s, sql.indexOf(endTok, s) + endTok.length);
}

test('apply-round2.sql：只 create or replace object_cancel_can_return／object_cancel_return，內容與完整 apply.sql 逐字相同', { skip: skipR2 }, () => {
  const sql = stripComments(APPLY_R2);
  const created = [...sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)/gi)].map((m) => m[1]).sort();
  assert.deepEqual(created, ['object_cancel_can_return', 'object_cancel_return']);
  for (const n of ['object_cancel_can_return', 'object_cancel_return']) assert.equal(fnFrom(APPLY_R2, n), fnFrom(APPLY, n), n);
  // 不建表、不改表、不刪東西、不動其他函式／觸發器、不改 LINE 開關
  assert.ok(!/create\s+table|alter\s+table|drop\s+|create\s+trigger|alter\s+function|insert\s+into\s+public\.object_cancel_return_settings|update\s+public\.object_cancel_return_settings/i.test(sql));
  assert.ok(!/return_line_enabled'\s*,\s*'true'|value\s*=\s*'true'/.test(sql), '不開 LINE');
  for (const n of EXISTING_FNS) assert.ok(!new RegExp('function\\s+public\\.' + n + '\\s*\\(', 'i').test(sql), '不重建 ' + n);
  for (const n of ['object_cancel_resubmit', 'object_cancel_return_info']) assert.ok(!new RegExp('function\\s+public\\.' + n + '\\(').test(sql), '不動 ' + n);
  // 寫入的物件只限 T-273（update/insert 只對 object_cancel_returns／object_cancel_return_log）
  for (const m of sql.matchAll(/(?:update|insert\s+into)\s+public\.(\w+)/gi)) assert.match(m[1], /^object_cancel_return(s|_log)$/, m[0]);
  // 防呆與 ACL
  assert.match(APPLY_R2, /to_regclass\('public\.object_cancel_returns'\) is null/);
  assert.match(APPLY_R2, /to_regprocedure\('public\.object_cancel_can_decide\(uuid\)'\) is null/);
  for (const id of REVIEWER_IDS) assert.ok(APPLY_R2.includes("'" + id + "'"), id);
  for (const s of ['object_cancel_can_return(uuid)', 'object_cancel_return(text, bigint, text)']) {
    assert.ok(APPLY_R2.includes('revoke all on function public.' + s + ' from public;'), s);
    assert.ok(APPLY_R2.includes('grant execute on function public.' + s + ' to anon, authenticated, service_role;'), s);
  }
  assert.match(APPLY_R2, /^begin;$/m);
  assert.match(APPLY_R2, /^commit;$/m);
  assert.match(APPLY_R2, /notify pgrst, 'reload schema';/);
  assert.ok(!/lockdown/i.test(APPLY_R2));
});

test('enable-line.sql：獨立步驟，只把 return_line_enabled 設為 true（先確認第二輪已套用）', { skip: skipR2 }, () => {
  const sql = stripComments(ENABLE_R2);
  const writes = [...sql.matchAll(/(?:update|insert\s+into|delete\s+from)\s+public\.(\w+)/gi)].map((m) => m[1]);
  assert.deepEqual(writes, ['object_cancel_return_settings']);
  assert.match(sql, /values \('return_line_enabled', 'true', now\(\)\)\non conflict \(key\) do update set value = 'true', updated_at = now\(\);/);
  assert.ok(!/create\s+|alter\s+|drop\s+|grant\s+|revoke\s+|net\.http_post|line_settings/i.test(sql));
  assert.match(sql, /position\('object_cancel_can_decide' in pg_get_functiondef\('public\.object_cancel_can_return\(uuid\)'::regprocedure\)\) = 0/);
});

test('rollback-round2.sql：關閉 LINE，並把兩個函式還原為線上第一輪定義（只有邱奕棋）', { skip: skipR2 }, () => {
  const sql = stripComments(ROLLBACK_R2);
  assert.match(sql, /update public\.object_cancel_return_settings set value = 'false', updated_at = now\(\) where key = 'return_line_enabled';/);
  const created = [...sql.matchAll(/create\s+or\s+replace\s+function\s+public\.(\w+)/gi)].map((m) => m[1]).sort();
  assert.deepEqual(created, ['object_cancel_can_return', 'object_cancel_return']);
  assert.ok(!/drop\s+|delete\s+from|truncate|alter\s+table|create\s+table/i.test(sql), '不刪資料、不改表');
  // 函式主體（$$ … $$ 之間）與線上第一輪（live-functions-before.sql）逐字相同
  const bodyR = (name) => { const f = fnFrom(ROLLBACK_R2, name); return f.slice(f.indexOf('as $$') + 5, f.lastIndexOf('$$')).trim(); };
  const bodyL = (name) => {
    const s = LIVE_BEFORE.indexOf('FUNCTION public.' + name + '(');
    const a = LIVE_BEFORE.indexOf('AS $function$', s) + 'AS $function$'.length;
    return LIVE_BEFORE.slice(a, LIVE_BEFORE.indexOf('$function$', a)).replace(/end; $/, 'end;').trim();
  };
  assert.equal(bodyR('object_cancel_can_return'), bodyL('object_cancel_can_return'));
  assert.equal(bodyR('object_cancel_return').replace(/end;$/, 'end;'), bodyL('object_cancel_return'));
  assert.ok(ROLLBACK_R2.includes("'只有邱奕棋可以退回補正'"));
  for (const s of ['object_cancel_can_return(uuid)', 'object_cancel_return(text, bigint, text)']) {
    assert.ok(ROLLBACK_R2.includes('grant execute on function public.' + s + ' to anon, authenticated, service_role;'), s);
  }
});

test('第一輪已套用 SQL（/workspace/t273/apply.sql）與線上第一輪函式都是「只有邱奕棋」（rollback-round2 的還原目標）', { skip: skipR2 }, () => {
  const first = fs.readFileSync(path.join(WT, '..', 'apply.sql'), 'utf8');
  assert.ok(first.includes("a.id = '4fcc3bee-a9ec-4781-a5db-d3048e2a4559'::uuid"));
  assert.ok(LIVE_BEFORE.includes("a.id = '4fcc3bee-a9ec-4781-a5db-d3048e2a4559'::uuid"));
});

function fnBody(name) {
  const s = APPLY.indexOf('function public.' + name + '(');
  assert.ok(s > 0, name);
  return APPLY.slice(s, APPLY.indexOf('end; $$;', s));
}

test('SQL：object_cancel_return 檢查順序：登入 → 三位審核人 → 原因必填／1000 字 → 鎖列 pending 且非退回中 → 寫紀錄；LINE 預設不發', () => {
  const b = fnBody('object_cancel_return').replace(/--.*$/gm, '');
  const order = ['admin_qa_user_id(p_token)', "'請先登入'", 'object_cancel_can_return(v_uid)', "'請填寫退回原因'", '> 1000',
    'for update', "v_row.status <> 'pending'", 'v_ret.is_returned', 'insert into public.object_cancel_returns', 'insert into public.object_cancel_return_log',
    "key = 'return_line_enabled'", 'if coalesce(v_enabled, false) then', 'net.http_post'];
  let at = -1;
  for (const k of order) { const i = b.indexOf(k, at + 1); assert.ok(i > at, '順序：' + k); at = i; }
  assert.match(b, /v_reason := trim\(coalesce\(p_reason, ''\)\);/);
  assert.equal((b.match(/net\.http_post/g) || []).length, 1);
  const guard = b.indexOf('if coalesce(v_enabled, false) then');
  assert.ok(b.indexOf('net.http_post') > guard && b.indexOf('net.http_post') < b.indexOf('end if;\n\n  return json_build_object'), 'http_post 在開關判斷裡');
  assert.match(b, /請依退回原因修改後重新送出/);
  assert.match(b, /退回原因：%s\\n退回人：%s/);
});

test('SQL：object_cancel_resubmit 只限原送件人＋退回中；欄位驗證與線上 object_cancel_submit 逐字相同；不發 LINE', () => {
  const b = fnBody('object_cancel_resubmit');
  assert.match(b, /if v_row\.user_id is distinct from v_uid then return json_build_object\('ok', false, 'error', '只有原送件人可以修改重送'\)/);
  assert.match(b, /if not found or not v_ret\.is_returned or v_row\.status <> 'pending' then/);
  assert.ok(!/net\.http_post|notify/.test(b), '不發 LINE');
  assert.match(b, /update public\.object_cancel_returns set is_returned = false, resubmitted_at = now\(\)/);
  assert.ok(!/reason\s*=/.test(b.slice(b.indexOf('update public.object_cancel_returns'))), '保留上次退回原因');
  const mine = b.slice(b.indexOf('  foreach k in array'), b.indexOf('  -- ↑↑ 驗證結束 ↑↑'));
  if (LIVE) {
    const ls = LIVE.indexOf('FUNCTION public.object_cancel_submit(');
    const live = LIVE.slice(LIVE.indexOf('  foreach k in array', ls), LIVE.indexOf('  insert into public.object_cancel_requests', ls));
    assert.ok(live.length > 500);
    assert.equal(mine.trim(), live.trim(), '驗證規則與線上 object_cancel_submit 相同');
  }
  assert.match(mine, /if v_note_len < 100 then/);
  assert.match(mine, /關懷\|挽留\|慰留\|協調\|溝通\|勸說\|無法挽留/);
  // 寫入欄位截斷與 submit 相同
  for (const s of ["left(trim(d ->> 'applicant'), 50)", "left(trim(d ->> 'agentName'), 50)", "left(trim(d ->> 'contractStatus'), 200)",
    "left(trim(d ->> 'address'), 200)", 'left(v_note, 2000)', "left(trim(d ->> 'takerCompany'), 100)", "left(trim(d ->> 'takerAgent'), 50)"]) {
    assert.ok(b.includes(s), s);
  }
});

test('SQL：object_cancel_return_info 回傳欄位；只回有退回紀錄的申請；mine 依 user_id', () => {
  const b = fnBody('object_cancel_return_info');
  for (const k of ["'canReturn'", "'lineEnabled'", "'items'", "'id'", "'isReturned'", "'reason'", "'returnedByName'", "'returnedAt'",
    "'returnCount'", "'resubmittedAt'", "'mine', r.user_id = v_uid"]) assert.ok(b.includes(k), k);
  assert.match(b, /from public\.object_cancel_returns t\n\s+join public\.object_cancel_requests r on r\.id = t\.request_id/);
  assert.match(b, /'isReturned', t\.is_returned and r\.status = 'pending'/);
});

test('SQL：ACL 比照 object_cancel_decide（revoke public；grant anon, authenticated, service_role）；全部 security definer＋search_path', () => {
  const sigs = ['object_cancel_can_return(uuid)', 'object_cancel_return(text, bigint, text)', 'object_cancel_resubmit(text, bigint, jsonb)', 'object_cancel_return_info(text)'];
  for (const s of sigs) {
    assert.ok(APPLY.includes('revoke all on function public.' + s + ' from public;'), s);
    assert.ok(APPLY.includes('grant execute on function public.' + s + ' to anon, authenticated, service_role;'), s);
  }
  const heads = [...APPLY.matchAll(/create or replace function public\.\w+\([^)]*\)\nreturns \w+ language \w+ (?:stable )?security definer set search_path = public as \$\$/g)];
  assert.equal(heads.length, 4);
});

test('rollback.sql：只刪除本次新增的 4 個函式與 3 張表', () => {
  const sql = ROLLBACK.replace(/--.*$/gm, '');
  const drops = [...sql.matchAll(/drop\s+(function|table)\s+if\s+exists\s+public\.(\w+)/gi)].map((m) => m[2]).sort();
  assert.deepEqual(drops, ['object_cancel_can_return', 'object_cancel_resubmit', 'object_cancel_return', 'object_cancel_return_info',
    'object_cancel_return_log', 'object_cancel_return_settings', 'object_cancel_returns']);
  assert.ok(!/create|alter|update|insert|delete\s+from|grant|revoke/i.test(sql));
});
