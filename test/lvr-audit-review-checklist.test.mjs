/**
 * 複審稽核「確認已修改完畢」加附「當初的複審檢核表」（2026-12-19 為倢需求）。
 * 不連網、不連資料庫：skyfunAuth.rpc 與 Supabase Storage 全部以假物件替代。
 * 執行：NODE_PATH=... JSDOM_PATH=... node --test test/lvr-audit-review-checklist.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const INDEX = read('index.html');
const BASE = 'https://xpbownhiedurytlyqszu.supabase.co/storage/v1/object/public/admin-lvr-audit/';
const LOCAL_KEY = 'skyfun-lvr-audit-checklist-v1';

function pageHtml() {
  const start = INDEX.indexOf('<div id="page-admin-points"');
  assert.ok(start > 0, '找不到 #page-admin-points');
  let depth = 0;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(INDEX))) {
    depth += m[0] === '</div>' ? -1 : 1;
    if (depth === 0) return INDEX.slice(start, m.index + 6);
  }
  throw new Error('page-admin-points 沒有結尾');
}

const nowIso = () => new Date().toISOString();
const proofUrl = (id, n) => `${BASE}u1/fixed/${id}/p${n}.png`;
const chkUrl = (id, n, ext = 'png') => `${BASE}u1/fixed/${id}/checklist/c${n}.${ext}`;

/** 一筆案件。applied=true 表示後端已套用（列上有 reviewChecklists 陣列） */
function caseRow(id, opts = {}) {
  const r = {
    id,
    createdAt: nowIso(),
    address: `台南市測試路 ${id} 號`,
    office: '南一處',
    authorName: '王行政',
    salesName: '陳業務',
    officeManager: '林處長',
    auditNode: '複審',
    nodeFaults: [],
    errorReason: '測試原因',
    attachments: [],
    reviewStatus: 'pending',
    fixedConfirmedAt: null,
    fixedConfirmedBy: '',
    fixedProofs: [],
    notify: []
  };
  if (opts.confirmed) {
    r.fixedConfirmedAt = nowIso();
    r.fixedConfirmedBy = '王行政';
    r.fixedProofs = [{ url: proofUrl(id, 1), name: '修改後.png', path: `u1/fixed/${id}/p1.png`, kind: 'image' }];
  }
  if (opts.applied) r.reviewChecklists = opts.checklists || [];
  return r;
}

function missingFnError(name) {
  const err = new Error(`Could not find the function public.${name} in the schema cache`);
  err.code = 'PGRST202';
  return err;
}

/**
 * 啟動行政績效中心並切到「實價登錄稽核」分頁。
 * opts.rows：清單資料；opts.v2：'ok'｜'missing'；opts.preview：是否非正式站
 */
async function boot(opts = {}) {
  const virtualConsole = new VirtualConsole();
  const errors = [];
  virtualConsole.on('jsdomError', (e) => {
    // jsdom 沒有 canvas／alert 等實作，屬預期；其他錯誤記下來讓測試檢查
    if (!/Not implemented/i.test(String(e?.message || e))) errors.push(e);
  });
  const dom = new JSDOM('<!doctype html><html><body>' + pageHtml() + '</body></html>', {
    runScripts: 'outside-only',
    url: opts.preview === false ? 'https://toolbox.example.com/' : 'https://skyfun-toolbox-preview.pages.dev/',
    virtualConsole
  });
  const w = dom.window;
  w.SKYFUN_PREVIEW = opts.preview !== false;
  if (!w.CSS) w.CSS = {};
  if (typeof w.CSS.escape !== 'function') w.CSS.escape = (v) => String(v).replace(/[^\w-]/g, (c) => '\\' + c);
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.URL.createObjectURL = () => 'blob:mock';
  w.URL.revokeObjectURL = () => {};
  const alerts = [];
  w.alert = (m) => alerts.push(String(m));
  w.confirm = () => true;
  w.addEventListener('error', (e) => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  const calls = [];
  const uploads = [];
  let rows = (opts.rows || []).map((r) => structuredClone(r));
  const findRow = (id) => rows.find((r) => Number(r.id) === Number(id));
  w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, fields: [], rows: [], credits: [], contracts: [], version: 2, empty: true }) });
  w.SKYFUN_SUPABASE = { url: 'https://xpbownhiedurytlyqszu.supabase.co', anonKey: 'anon' };
  w.supabase = {
    createClient: () => ({
      storage: { from: (bucket) => ({ upload: async (p, file, o) => { uploads.push({ bucket, path: p, type: o?.contentType, name: file?.name }); return { error: null }; } }) }
    })
  };
  let seq = 0;
  w.skyfunAuth = {
    getToken: () => 'tok',
    getUser: () => ({ name: '王行政', team: '行政管理部', jobTitle: '行政專員' }),
    rpc: async (name, args) => {
      calls.push({ name, args: structuredClone(args) });
      if (name === 'admin_points_view') return { ok: true, staff: [], manual: [], opinions: [], checks: [], incidents: [], excluded: [] };
      if (name === 'admin_lvr_audit_list') return { ok: true, rows: structuredClone(rows) };
      if (name === 'admin_lvr_audit_prepare_fixed_upload') {
        const p = `u1/fixed/${args.p_id}/proof-${++seq}.${args.p_ext}`;
        return { ok: true, path: p, publicUrl: BASE + p };
      }
      if (name === 'admin_lvr_audit_prepare_checklist_upload') {
        if (opts.v2 === 'missing') throw missingFnError(name);
        const p = `u1/fixed/${args.p_id}/checklist/chk-${++seq}.${args.p_ext}`;
        return { ok: true, path: p, publicUrl: BASE + p };
      }
      if (name === 'admin_lvr_audit_confirm_fixed_v2') {
        if (opts.v2 === 'missing') throw missingFnError(name);
        const r = findRow(args.p_id);
        if (args.p_confirmed) {
          if (!args.p_checklists?.length) return { ok: false, error: '請先上傳當初的複審檢核表再送出' };
          Object.assign(r, { fixedConfirmedAt: nowIso(), fixedConfirmedBy: '王行政', fixedProofs: args.p_proofs, reviewChecklists: args.p_checklists });
        } else {
          Object.assign(r, { fixedConfirmedAt: null, fixedConfirmedBy: '', fixedProofs: [], reviewChecklists: [] });
        }
        return { ok: true, row: structuredClone(r) };
      }
      if (name === 'admin_lvr_audit_confirm_fixed') {
        // 線上舊版：不認得 reviewChecklists
        const r = findRow(args.p_id);
        if (args.p_confirmed) Object.assign(r, { fixedConfirmedAt: nowIso(), fixedConfirmedBy: '王行政', fixedProofs: args.p_proofs });
        else Object.assign(r, { fixedConfirmedAt: null, fixedConfirmedBy: '', fixedProofs: [] });
        const out = structuredClone(r);
        if (!opts.v2 || opts.v2 === 'missing') delete out.reviewChecklists;
        return { ok: true, row: out };
      }
      return { ok: true, items: [], rows: [] };
    }
  };
  if (opts.local) w.localStorage.setItem(LOCAL_KEY, JSON.stringify(opts.local));
  for (const f of ['js/admin-points-core.js', 'js/admin-points-charts.js', 'js/admin-training-content.js', 'js/admin-points.js']) w.eval(read(f));
  w.adminPointsInit();
  for (let i = 0; i < 60; i++) {
    await tick(20);
    if (w.document.querySelector('#apt-body')?.innerHTML.trim()) break;
  }
  w.document.querySelector('.apt-tab[data-tab="lvraudit"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  for (let i = 0; i < 60; i++) {
    await tick(20);
    if (w.document.querySelector('#apt-lvr-audit-list, #apt-lvr-rec-root .apt-empty:not(:empty)') && calls.some((c) => c.name === 'admin_lvr_audit_list')) break;
  }
  await tick(30);
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const card = (id) => w.document.querySelector(`[data-lvr-audit-fixed="${id}"]`)?.closest('.apt-lvr-audit-card');
  const dlg = () => w.document.getElementById('apt-lvr-fixed-dlg');
  const msg = () => dlg()?.querySelector('[data-lvr-fixed-msg]')?.textContent || '';
  const file = (name, type, size = 1024) => new w.File([new Uint8Array(size)], name, { type });
  const names = () => calls.map((c) => c.name);
  return { w, calls, uploads, alerts, errors, click, card, dlg, msg, file, names, rows: () => rows };
}

function tick(ms = 0) {
  return new Promise((r) => setTimeout(r, ms));
}

async function openDialog(env, id) {
  env.click(env.w.document.querySelector(`[data-lvr-audit-fixed="${id}"]`));
  await tick(10);
  assert.ok(env.dlg(), '要跳出上傳修改證明對話框');
}

async function submitAndWait(env) {
  env.click(env.dlg().querySelector('[data-lvr-fixed-submit]'));
  for (let i = 0; i < 50 && env.dlg(); i++) await tick(10);
  await tick(20);
}

test('對話框：修改證明下方有「當初的複審檢核表」上傳區（必填、可選圖片或 PDF、可拍照）', async () => {
  const env = await boot({ rows: [caseRow(11, { applied: true })] });
  await openDialog(env, 11);
  const d = env.dlg();
  const zones = [...d.querySelectorAll('[data-lvr-zone]')].map((z) => z.getAttribute('data-lvr-zone'));
  assert.deepEqual(zones, ['proof', 'chk'], '修改證明在上、複審檢核表在下');
  const chk = d.querySelector('[data-lvr-chk-zone]');
  assert.match(chk.textContent, /當初的複審檢核表/);
  assert.match(chk.textContent, /必填/);
  const picks = [...chk.querySelectorAll('input[type="file"][data-lvr-chk-pick]')];
  assert.ok(picks.length >= 3, '點選區、選取檔案、拍照');
  assert.ok(picks.some((i) => /application\/pdf/.test(i.accept)), '可選 PDF');
  assert.ok(picks.some((i) => i.getAttribute('capture') === 'environment'), '手機可拍照');
  assert.ok(chk.querySelector('[data-lvr-chk-drop]'), '可拖曳');
  // 修改證明區仍只收圖片
  assert.ok([...d.querySelectorAll('[data-lvr-fixed-pick]')].every((i) => i.accept === 'image/*'));
  assert.deepEqual(env.errors, []);
});

test('缺複審檢核表：清楚提示且不送出（不上傳、不呼叫任何確認 RPC）', async () => {
  const env = await boot({ rows: [caseRow(12, { applied: true })] });
  await openDialog(env, 12);
  env.dlg()._addFiles([env.file('after.png', 'image/png')], 'proof');
  const submit = env.dlg().querySelector('[data-lvr-fixed-submit]');
  assert.equal(submit.disabled, false, '有修改證明就能按，按了才看得到提示');
  env.click(submit);
  await tick(30);
  assert.equal(env.msg(), '請先上傳當初的複審檢核表再送出');
  assert.ok(env.dlg().querySelector('[data-lvr-chk-zone]').classList.contains('is-missing'));
  assert.ok(env.dlg(), '對話框不關閉');
  assert.ok(!env.names().some((n) => /confirm_fixed|prepare_/.test(n)), '沒有送出');
  assert.equal(env.uploads.length, 0);
  // 非圖片／PDF 的檔案不收
  env.dlg()._addFiles([env.file('note.txt', 'text/plain')], 'chk');
  assert.match(env.msg(), /不是圖片或 PDF/);
  // 超過 12MB 不收
  env.dlg()._addFiles([env.file('big.pdf', 'application/pdf', 12 * 1024 * 1024 + 1)], 'chk');
  assert.match(env.msg(), /超過 12MB/);
  assert.equal(env.dlg().querySelector('[data-lvr-chk-preview]').children.length, 0);
});

test('貼上：預設貼到修改證明；點過複審檢核表區後才貼到檢核表，同一張不會兩邊都加', async () => {
  const env = await boot({ rows: [caseRow(13, { applied: true })] });
  await openDialog(env, 13);
  const { w } = env;
  const paste = (f) => {
    const ev = new w.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: { items: [{ type: f.type, kind: 'file', getAsFile: () => f }] } });
    w.document.dispatchEvent(ev);
  };
  const counts = () => [env.dlg().querySelector('[data-lvr-fixed-preview]').children.length, env.dlg().querySelector('[data-lvr-chk-preview]').children.length];
  paste(env.file('a.png', 'image/png'));
  assert.deepEqual(counts(), [1, 0]);
  env.click(env.dlg().querySelector('[data-lvr-chk-zone] .apt-lvr-fixed-zone-title'));
  paste(env.file('b.png', 'image/png'));
  assert.deepEqual(counts(), [1, 1]);
  paste(env.file('c.pdf', 'application/pdf'));
  assert.deepEqual(counts(), [1, 2], '檢核表區可貼 PDF');
  env.click(env.dlg().querySelector('[data-lvr-zone="proof"] .apt-lvr-fixed-zone-title'));
  paste(env.file('d.pdf', 'application/pdf'));
  assert.deepEqual(counts(), [1, 2], '修改證明區不收 PDF');
  paste(env.file('e.png', 'image/png'));
  assert.deepEqual(counts(), [2, 2]);
});

test('後端已套用：上傳到 checklist 路徑、呼叫 v2，卡片同時顯示修改證明與複審檢核表（圖可放大、PDF 為連結）', async () => {
  const env = await boot({ rows: [caseRow(21, { applied: true })] });
  await openDialog(env, 21);
  env.dlg()._addFiles([env.file('after.png', 'image/png')], 'proof');
  env.dlg()._addFiles([env.file('檢核表.jpg', 'image/jpeg'), env.file('檢核表.pdf', 'application/pdf')], 'chk');
  assert.match(env.dlg().querySelector('[data-lvr-chk-preview]').textContent, /PDF/, 'PDF 顯示檔名而非縮圖');
  await submitAndWait(env);
  assert.equal(env.dlg(), null, '送出成功後關閉');
  assert.ok(!env.names().includes('admin_lvr_audit_confirm_fixed'), '不走舊 RPC');
  const v2 = env.calls.find((c) => c.name === 'admin_lvr_audit_confirm_fixed_v2');
  assert.ok(v2);
  assert.equal(v2.args.p_confirmed, true);
  assert.equal(v2.args.p_proofs.length, 1);
  assert.deepEqual(v2.args.p_checklists.map((c) => c.kind), ['image', 'pdf']);
  const prepChk = env.calls.filter((c) => c.name === 'admin_lvr_audit_prepare_checklist_upload').map((c) => c.args.p_ext);
  assert.deepEqual(prepChk, ['jpg', 'pdf']);
  assert.ok(env.uploads.every((u) => u.bucket === 'admin-lvr-audit'));
  assert.ok(env.uploads.some((u) => /\/checklist\/.*\.pdf$/.test(u.path) && u.type === 'application/pdf'));
  assert.equal(env.alerts.length, 0);

  const card = env.card(21);
  assert.ok(card.classList.contains('is-fixed'));
  assert.match(card.textContent, /修改證明/);
  assert.match(card.textContent, /當初的複審檢核表/);
  assert.doesNotMatch(card.textContent, /僅此瀏覽器/);
  const pdf = card.querySelector('a.apt-lvr-fixed-pdf');
  assert.ok(pdf && /\.pdf$/.test(pdf.href) && pdf.target === '_blank', 'PDF 開新分頁');
  env.click(card.querySelector('[data-lvr-fixed-chk]'));
  await tick(5);
  const lb = env.w.document.getElementById('apt-lvr-fixed-lightbox');
  assert.ok(lb, '檢核表圖片可放大');
  assert.equal(lb.querySelector('img').alt, '複審檢核表');
  assert.match(lb.querySelector('figcaption').textContent, /1／1/, '燈箱只放圖片，不含 PDF');
  assert.deepEqual(env.errors, []);
});

test('舊案件：已確認但沒有複審檢核表，照常顯示原修改證明、不報錯、不要求補件', async () => {
  const rows = [
    caseRow(31, { confirmed: true, applied: true, checklists: [] }), // 套用後的舊案件
    caseRow(32, { confirmed: true }), // 套用前清單（沒有 reviewChecklists 欄位）
    caseRow(33, { confirmed: true, applied: true, checklists: [{ url: chkUrl(33, 1), name: 'c.png', kind: 'image' }, { url: chkUrl(33, 2, 'pdf'), name: '檢核表.pdf' }] })
  ];
  const env = await boot({ rows });
  for (const id of [31, 33]) {
    const c = env.card(id);
    assert.ok(c.classList.contains('is-fixed'));
    assert.equal(c.querySelectorAll('[data-lvr-fixed-proof]').length, 1, '原修改證明照常顯示');
    assert.match(c.querySelector('[data-lvr-audit-fixed]').textContent, /已確認修改完畢/);
  }
  assert.doesNotMatch(env.card(31).textContent, /當初的複審檢核表/, '沒有檢核表就不顯示該區');
  assert.match(env.card(33).textContent, /當初的複審檢核表/);
  assert.equal(env.card(33).querySelectorAll('[data-lvr-fixed-chk]').length, 1);
  assert.equal(env.card(33).querySelectorAll('a.apt-lvr-fixed-pdf').length, 1, '沒有 kind 的 .pdf 也認得是 PDF');
  // 點舊案件的修改證明照常可放大
  env.click(env.card(31).querySelector('[data-lvr-fixed-proof]'));
  await tick(5);
  assert.ok(env.w.document.getElementById('apt-lvr-fixed-lightbox'));
  assert.deepEqual(env.errors, []);
});

test('後端未套用（測試站）：清單沒有 reviewChecklists → 照樣必填，走舊 RPC，檢核表存本機並註明「僅此瀏覽器」', async () => {
  const env = await boot({ rows: [caseRow(41), caseRow(42, { confirmed: true })] });
  assert.doesNotMatch(env.card(42).textContent, /當初的複審檢核表/, '舊案件不顯示、不報錯');
  await openDialog(env, 41);
  assert.ok(env.dlg().querySelector('[data-lvr-chk-zone]'), '仍看得到新欄位');
  env.dlg()._addFiles([env.file('after.png', 'image/png')], 'proof');
  env.click(env.dlg().querySelector('[data-lvr-fixed-submit]'));
  await tick(20);
  assert.equal(env.msg(), '請先上傳當初的複審檢核表再送出', '未套用也要必填');
  env.dlg()._addFiles([env.file('檢核表.png', 'image/png', 2048), env.file('檢核表.pdf', 'application/pdf', 4096)], 'chk');
  await submitAndWait(env);
  assert.equal(env.dlg(), null);
  assert.ok(env.names().includes('admin_lvr_audit_confirm_fixed'), '照舊呼叫舊 RPC');
  assert.ok(!env.names().includes('admin_lvr_audit_confirm_fixed_v2'), '已知未套用就不打 v2');
  assert.ok(!env.uploads.some((u) => /\/checklist\//.test(u.path)), '檢核表沒有上傳 Storage');
  const store = JSON.parse(env.w.localStorage.getItem(LOCAL_KEY));
  assert.equal(store['41'].items.length, 2);
  assert.ok(store['41'].items.every((x) => /^data:/.test(x.url)), '小檔存成 dataURL');
  const card = env.card(41);
  assert.ok(card.classList.contains('is-fixed'));
  assert.match(card.textContent, /當初的複審檢核表/);
  assert.match(card.textContent, /僅此瀏覽器（資料庫尚未套用）/);
  assert.ok(card.querySelector('a.apt-lvr-fixed-pdf[download]'), '本機 PDF 用下載連結');
  assert.equal(env.alerts.length, 0);
  assert.deepEqual(env.errors, []);

  // 撤回：舊 RPC 撤回，本機檢核表一併清掉
  env.click(card.querySelector('[data-lvr-audit-fixed]'));
  for (let i = 0; i < 30 && env.card(41).classList.contains('is-fixed'); i++) await tick(10);
  assert.ok(!env.card(41).classList.contains('is-fixed'));
  assert.equal(JSON.parse(env.w.localStorage.getItem(LOCAL_KEY))['41'], undefined);
  assert.doesNotMatch(env.card(41).textContent, /當初的複審檢核表/);
});

test('後端未套用但清單看不出來：v2／prepare 回「函式不存在」(PGRST202) 時降級到舊 RPC，不報錯', async () => {
  const env = await boot({ rows: [caseRow(51, { applied: true })], v2: 'missing' });
  await openDialog(env, 51);
  env.dlg()._addFiles([env.file('after.png', 'image/png')], 'proof');
  env.dlg()._addFiles([env.file('檢核表.png', 'image/png')], 'chk');
  await submitAndWait(env);
  assert.equal(env.dlg(), null, '沒有卡在錯誤畫面');
  assert.ok(env.names().includes('admin_lvr_audit_prepare_checklist_upload'));
  assert.ok(env.names().includes('admin_lvr_audit_confirm_fixed'));
  assert.ok(env.card(51).classList.contains('is-fixed'));
  assert.deepEqual(env.errors, []);
});

test('正式站後端未套用：不寫本機暫存，照舊完成確認並提示檢核表尚未存進資料庫', async () => {
  const env = await boot({ rows: [caseRow(61)], preview: false });
  await openDialog(env, 61);
  env.dlg()._addFiles([env.file('after.png', 'image/png')], 'proof');
  env.dlg()._addFiles([env.file('檢核表.pdf', 'application/pdf')], 'chk');
  await submitAndWait(env);
  assert.equal(env.dlg(), null);
  assert.ok(env.names().includes('admin_lvr_audit_confirm_fixed'));
  assert.equal(env.w.localStorage.getItem(LOCAL_KEY), null);
  assert.equal(env.alerts.length, 1);
  assert.match(env.alerts[0], /已確認修改完畢/);
  assert.match(env.alerts[0], /尚未開通/);
  const card = env.card(61);
  assert.ok(card.classList.contains('is-fixed'));
  assert.equal(card.querySelectorAll('[data-lvr-fixed-proof]').length, 1);
  assert.doesNotMatch(card.textContent, /僅此瀏覽器/);
  assert.deepEqual(env.errors, []);
});

test('後端已套用後以資料庫為準：本機殘留的暫存不顯示；撤回走 v2 並清掉複審檢核表', async () => {
  const local = { 71: { items: [{ url: 'data:image/png;base64,AAAA', name: '舊暫存.png', kind: 'image' }], at: nowIso() } };
  const env = await boot({
    rows: [caseRow(71, { confirmed: true, applied: true, checklists: [{ url: chkUrl(71, 1), name: 'db.png', kind: 'image' }] })],
    local
  });
  const card = env.card(71);
  assert.match(card.querySelector('[data-lvr-fixed-chk] img').src, /checklist\/c1\.png$/);
  assert.doesNotMatch(card.textContent, /僅此瀏覽器/);
  env.click(card.querySelector('[data-lvr-audit-fixed]'));
  for (let i = 0; i < 30 && env.card(71).classList.contains('is-fixed'); i++) await tick(10);
  const v2 = env.calls.find((c) => c.name === 'admin_lvr_audit_confirm_fixed_v2');
  assert.ok(v2 && v2.args.p_confirmed === false);
  assert.deepEqual(v2.args.p_checklists, []);
  assert.ok(!env.names().includes('admin_lvr_audit_confirm_fixed'));
  assert.doesNotMatch(env.card(71).textContent, /當初的複審檢核表|修改證明/);
  assert.deepEqual(env.errors, []);
});

test('快取版本與 pending SQL', () => {
  // 2026-12-21 點數月累計月／週切換後版本字串改為 20261221-weekview1（含複審檢核表改版內容）
  // 公會審件良率納入寄居蟹轉銜案後尾端加上 -hermit1
  assert.match(INDEX, /js\/admin-points\.js\?v=20261221-weekview1-hermit1"/);
  assert.match(INDEX, /css\/admin-points\.css\?v=20261221-weekview1"/);
  const dir = 'supabase/pending-audit-review-checklist-20261219/';
  const apply = read(dir + 'apply.sql');
  const rollback = read(dir + 'rollback.sql');
  assert.match(apply, /add column if not exists review_checklists jsonb not null default '\[\]'::jsonb/);
  assert.match(apply, /'reviewChecklists', coalesce\(a\.review_checklists, '\[\]'::jsonb\)/);
  assert.match(apply, /'notify', coalesce\(/, '保留 notify');
  assert.match(apply, /admin_lvr_audit_prepare_checklist_upload\(p_token text, p_id bigint, p_ext text\)/);
  assert.match(apply, /'\/checklist\/'/);
  assert.match(apply, /admin_lvr_audit_confirm_fixed_v2\(p_token text, p_id bigint, p_confirmed boolean, p_proofs jsonb DEFAULT '\[\]'::jsonb, p_checklists jsonb DEFAULT '\[\]'::jsonb\)/);
  assert.doesNotMatch(apply, /FUNCTION public\.admin_lvr_audit_confirm_fixed\(/, '不改舊 RPC');
  assert.doesNotMatch(apply, /drop function[^;]*admin_lvr_audit_confirm_fixed\(/i);
  assert.match(rollback, /drop column if exists review_checklists/);
  assert.doesNotMatch(rollback.replace(/^--.*$/gm, ''), /reviewChecklists/, 'rollback 的程式碼（不含註解）不可回傳 reviewChecklists');
  assert.ok(rollback.indexOf('admin_lvr_audit_row_json') < rollback.indexOf('drop column'), '先還原 row_json 再刪欄位');
});
