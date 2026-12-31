/* T-235 三百億補件通知：行政補件狀態（正式版，存共用 Worker skyfun-toolbox-api）
 * 涵蓋：正式 API 呼叫（GET／PUT /api/subsidy-fix-status）、Bearer token、expected_updated_at、409 樂觀鎖衝突、
 * 無圖片欄位、僅已補件打勾、無需補件原因必填（含全形空白）、五段篩選＋搜尋、讀取失敗不崩潰。
 * 不連網：fetch 全部由測試內的假伺服器處理。
 * 執行：node --test test/t235-subsidy-status.test.mjs（jsdom 由 NODE_PATH／JSDOM_PATH 或 /workspace/t232-trust-rent-acl/testdeps 載入） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
function loadJsdom() {
  if (process.env.JSDOM_PATH) return require(process.env.JSDOM_PATH);
  const paths = [...String(process.env.NODE_PATH || '').split(path.delimiter), '/workspace/t232-trust-rent-acl/testdeps/node_modules'].filter(Boolean);
  for (const p of paths) {
    try { return require(require.resolve('jsdom', { paths: [p] })); } catch { /* next */ }
  }
  return require('jsdom');
}
const { JSDOM } = loadJsdom();

const FIX_JS = fs.readFileSync(path.join(WT, 'js/subsidy-fix-status.js'), 'utf8');
const SN_JS = fs.readFileSync(path.join(WT, 'js/subsidy-notices.js'), 'utf8');
const CSS = fs.readFileSync(path.join(WT, 'css/subsidy-notices.css'), 'utf8');
const INDEX = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
const PROD_URL = 'https://toolbox.skyfunsystem.com/';
const PREVIEW_URL = 'https://skyfun-toolbox-preview.pages.dev/';
const API_ORIGIN = 'https://skyfun-toolbox-api.dahwork123.workers.dev';
const FIX_API = API_ORIGIN + '/api/subsidy-fix-status';
const NOTICES_API = API_ORIGIN + '/api/subsidy-notices';
const TOKEN = 'tok-secret-123';
const FORBIDDEN = new RegExp('-' + 'preview\\.dahwork123|skyfun-[a-z-]+-' + 'preview\\.dahwork');
const PUT_KEYS = ['applicant_name', 'case_key', 'case_no', 'county', 'expected_updated_at', 'note', 'notice_type', 'ns', 'received_at', 'status'].sort();

const ITEMS = [
  { case_no: 'FIX-A', applicant_name: '王小明', county: '桃園市', type: '補件通知', type_code: 'fix', status: '待補件', fix_failed: true, reason: '尚缺租約影本', contact: '03-0000-0000', received_at: '2026-12-16T02:15:00.000Z', link: 'https://example.com/a', rent_address: '桃園市桃園區範例路 1 號' },
  { case_no: 'FIX-B', applicant_name: '李小華', county: '臺北市', type: '補件通知', type_code: 'fix', status: '審核中', fix_failed: false, has_pending_fix: true, reason: '', contact: '', received_at: '2026-12-09T05:30:00.000Z', link: 'https://example.com/b', rent_address: '臺北市中正區甲路 2 號' },
  /* 同案件編號、不同次補件通知（收信時間不同）→ 分開 */
  { case_no: 'FIX-A', applicant_name: '王小明', county: '桃園市', type: '補件通知', type_code: 'fix', status: '待補件', fix_failed: true, reason: '戶籍謄本不清楚', contact: '', received_at: '2026-12-18T01:00:00.000Z', link: '', rent_address: '桃園市桃園區範例路 1 號' },
  { case_no: 'FIX-C', applicant_name: '陳大同', county: '台南市', type: '補件通知', type_code: 'fix', status: '待補件', fix_failed: true, reason: '存摺封面缺漏', contact: '', received_at: '2026-12-12T03:00:00.000Z', link: '' },
  { case_no: 'REJ-A', applicant_name: '林退件', county: '臺南市', type: '退件通知', type_code: 'rejection', status: '退件', fix_failed: true, reason: '資格不符', contact: '', received_at: '2026-12-14T03:05:00.000Z', link: '' },
  { case_no: 'FIX-UNK', applicant_name: '未知', county: '臺中市', type: '補件通知', type_code: 'fix', status: '審核中', fix_failed: null, reason: '', contact: '', received_at: '2026-12-15T09:40:00.000Z', link: '' }
];

const HTML = `<!DOCTYPE html><html><body>
  <p id="sn-mock-banner" hidden></p>
  <p id="sn-synced"></p>
  <input type="checkbox" id="sn-sample-toggle">
  <button id="sn-refresh" type="button"></button>
  <div id="sn-type-chips"></div>
  <div id="sn-county-chips"></div>
  <p id="sn-msg" hidden></p>
  <div id="sn-list"></div>
</body></html>`;

/** 與後端（api-work/index.js fixCaseKey）同規則 */
const caseKey = (it) => JSON.stringify([String(it.county || '').trim().replace(/台/g, '臺'), String(it.type || '').trim(), String(it.case_no || '').trim(), String(it.applicant_name || '').trim(), String(it.received_at || '').trim()]);

/**
 * 假伺服器：/api/subsidy-notices 與 /api/subsidy-fix-status（GET／PUT；樂觀鎖同後端）
 * o.fixGetStatus：GET 補件狀態回的 HTTP 狀態或 'network'；o.putStatus：PUT 強制回的狀態；
 * o.mapItems：GET 回以 case_key 為鍵的物件（後端實作格式），否則回陣列（規格格式）
 */
function makeServer(o = {}) {
  const db = { live: {}, sample: {} };
  let clock = Date.parse('2026-12-28T02:00:00.000Z');
  const srv = {
    db,
    calls: [],
    seed(ns, it, status, note, operator = '其他同仁', updated_at) {
      const k = caseKey(it);
      db[ns][k] = { case_key: k, county: String(it.county).replace(/台/g, '臺'), notice_type: it.type, case_no: it.case_no, applicant_name: it.applicant_name, received_at: it.received_at, status, note: note || '', operator_id: 'u-other', operator_name: operator, updated_at: updated_at || new Date(clock += 60000).toISOString() };
      return db[ns][k];
    },
    async fetch(url, init = {}) {
      const u = new URL(String(url));
      const method = (init.method || 'GET').toUpperCase();
      const headers = init.headers || {};
      const call = { url: String(url), path: u.pathname, method, auth: headers.Authorization || headers.authorization || '', contentType: headers['Content-Type'] || '', body: init.body ? JSON.parse(init.body) : null };
      srv.calls.push(call);
      const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
      if (call.auth !== 'Bearer ' + TOKEN) return json(401, { ok: false, error: '請先登入工具箱' });
      if (u.pathname === '/api/subsidy-notices') {
        if (o.noticesStatus) return json(o.noticesStatus, { ok: false, error: o.noticesStatus === 403 ? '無權限檢視（僅行政專區人員）' : '請先登入工具箱' });
        const sample = u.searchParams.get('sample') === '1';
        return json(200, { ok: true, mock: sample, sample, last_synced_at: '2026-12-20T01:30:00.000Z', items: o.items || ITEMS });
      }
      if (u.pathname !== '/api/subsidy-fix-status') return json(404, { ok: false, error: 'not found' });
      if (method === 'GET') {
        const st = typeof o.fixGetStatus === 'function' ? o.fixGetStatus(srv) : o.fixGetStatus;
        if (st === 'network') throw new TypeError('Failed to fetch');
        if (st && st !== 200) return json(st, { ok: false, error: st === 403 ? '無權限檢視（僅行政專區人員）' : st === 401 ? '請先登入工具箱' : '伺服器錯誤' });
        const ns = u.searchParams.get('ns') || 'live';
        const rows = Object.values(db[ns]);
        const items = o.mapItems
          ? Object.fromEntries(rows.map((r) => [r.case_key, { status: r.status, note: r.note, operator: r.operator_name, updated_at: r.updated_at }]))
          : rows.map((r) => ({ ...r }));
        return json(200, { ok: true, ns, items });
      }
      if (method === 'PUT') {
        if (o.putStatus) return json(o.putStatus, { ok: false, error: '儲存失敗，請稍後再試' });
        const b = call.body;
        const cur = db[b.ns][b.case_key] || null;
        const exp = b.expected_updated_at;
        if ((exp === '' && cur) || (exp && (!cur || cur.updated_at !== exp))) {
          const current = cur ? { status: cur.status, note: cur.note, operator: cur.operator_name, updated_at: cur.updated_at } : null;
          return json(409, o.conflictNoCurrent ? { ok: false, conflict: true, error: '此筆補件狀態已被其他同仁更新，請重新整理後再試' } : { ok: false, conflict: true, error: '此筆補件狀態已被其他同仁更新，請重新整理後再試', current });
        }
        if (b.status === 'not_needed' && /^[\s　]*$/.test(String(b.note || ''))) return json(400, { ok: false, error: '選擇「無需補件」時，請填寫原因' });
        const row = { case_key: b.case_key, county: b.county, notice_type: b.notice_type, case_no: b.case_no, applicant_name: b.applicant_name, received_at: b.received_at, status: b.status, note: b.note, operator_id: 'admin01', operator_name: '測試行政', updated_at: new Date(clock += 60000).toISOString() };
        db[b.ns][b.case_key] = row;
        const item = { status: row.status, note: row.note, operator: row.operator_name, updated_at: row.updated_at };
        return json(200, { ok: true, item, record: item });
      }
      return json(405, { ok: false, error: '不支援此方法' });
    }
  };
  return srv;
}

const windows = [];
function loadPage(o = {}) {
  const dom = new JSDOM(o.html || HTML, { url: o.url || PROD_URL, runScripts: 'dangerously', pretendToBeVisual: true });
  windows.push(dom.window);
  const w = dom.window;
  const srv = o.server || makeServer(o);
  w.skyfunAuth = { getToken: () => (o.noToken ? '' : TOKEN), getUser: () => ({ name: '測試行政', username: 'admin01' }) };
  w.fetch = (url, init) => srv.fetch(url, init);
  /* 正式儲存不得使用 localStorage：存取即記錄 */
  const lsTouched = [];
  try {
    const ls = w.localStorage;
    for (const m of ['getItem', 'setItem', 'removeItem']) {
      const orig = ls[m].bind(ls);
      Object.defineProperty(ls, m, { value: (...a) => { lsTouched.push([m, a[0]]); return orig(...a); } });
    }
  } catch { /* ignore */ }
  w.eval(FIX_JS);
  w.eval(SN_JS);
  return { w, doc: w.document, SN: w.SubsidyNotices, FS: w.SubsidyFixStatus, srv, lsTouched };
}
test.after(() => { for (const w of windows) w.close(); });

const tick = () => new Promise((r) => setTimeout(r, 0));
const rows = (doc) => [...doc.querySelectorAll('#sn-list tbody tr.sn-item')];
/* T-239：補件通知不再有常駐 tr.sn-fix-row，改為可點選的案件列 tr.sn-item.sn-fix-item（帶 data-key／data-fix-status） */
const fixRows = (doc) => [...doc.querySelectorAll('#sn-list tbody tr.sn-item.sn-fix-item')];
const fixRowFor = (doc, caseNo, receivedIso) => fixRows(doc).find((r) => r.getAttribute('data-case') === caseNo && (!receivedIso || r.getAttribute('data-key').includes(receivedIso)));
const chipCount = (doc, code) => Number(doc.querySelector('#sn-fix-filter .sn-fix-chip[data-fix-status="' + code + '"] .sn-chip-badge').textContent);
const modal = (doc) => doc.getElementById('sn-fix-modal');
const fixGets = (srv) => srv.calls.filter((c) => c.path === '/api/subsidy-fix-status' && c.method === 'GET');
const puts = (srv) => srv.calls.filter((c) => c.method === 'PUT');

function pick(doc, code) {
  const r = modal(doc).querySelector('input.sn-fix-radio[value="' + code + '"]');
  r.checked = true;
  r.dispatchEvent(new r.ownerDocument.defaultView.Event('change', { bubbles: true }));
}
function typeNote(doc, text) {
  const ta = doc.getElementById('sn-fix-note');
  ta.value = text;
  ta.dispatchEvent(new ta.ownerDocument.defaultView.Event('input', { bubbles: true }));
}
async function save(SN) { await SN.saveFixModal(); await tick(); }
/* T-239：點案件列開啟視窗（原本點列上的勾選框） */
const openRow = (doc, caseNo, receivedIso) => fixRowFor(doc, caseNo, receivedIso).click();
/* T-239：最後操作人／原因改在視窗內顯示；列上徽章 title 也帶最後操作 */
const badgeOf = (row) => row.querySelector('.sn-fix-badge');
function modalInfo(p, caseNo, receivedIso) {
  openRow(p.doc, caseNo, receivedIso);
  const m = modal(p.doc);
  const meta = m.querySelector('.sn-fix-modal-meta');
  const note = m.querySelector('.sn-fix-note');
  const out = { meta: meta ? meta.textContent : '', note: note ? note.textContent : '', check: m.querySelector('input.sn-fix-check') };
  out.checked = out.check.checked;
  p.SN.closeFixModal();
  return out;
}
async function setStatus(p, caseNo, code, note, receivedIso) {
  openRow(p.doc, caseNo, receivedIso);
  assert.ok(modal(p.doc), '應開啟操作視窗');
  pick(p.doc, code);
  if (note != null) typeNote(p.doc, note);
  await save(p.SN);
}

/* ---------- 原始碼與 index.html ---------- */

test('原始碼：正式 API base、無 -preview Worker、不使用 localStorage、無圖片欄位', () => {
  for (const [name, src] of [['subsidy-fix-status.js', FIX_JS], ['subsidy-notices.js', SN_JS], ['subsidy-notices.css', CSS]]) {
    assert.ok(!FORBIDDEN.test(src), name + ' 不可出現 -preview Worker URL');
    assert.ok(!/localStorage/.test(src.replace(/不再使用 localStorage/g, '')), name + ' 不可以 localStorage 儲存');
    assert.ok(!/<img|type=["']?file|FileReader|createObjectURL|image_url|photo/i.test(src), name + ' 不可有圖片功能');
  }
  assert.match(FIX_JS, /window\.SKYFUN_TOOLBOX_API_BASE \|\| 'https:\/\/skyfun-toolbox-api\.dahwork123\.workers\.dev'/);
  assert.match(SN_JS, /window\.SKYFUN_TOOLBOX_API_BASE \|\| 'https:\/\/skyfun-toolbox-api\.dahwork123\.workers\.dev'/);
  assert.match(FIX_JS, /'\/api\/subsidy-fix-status'/);
  assert.match(FIX_JS, /window\.skyfunAuth/);
  assert.ok(!SN_JS.includes('isEnabledHost(host)'), '不再依主機限制啟用');
});

test('index.html：五個版本號更新為 20261228-prod1（subsidy-notices.css／js 為 20261228-t247，subsidy-fix-status.js 為 20261228-prod1-t245），subsidy-fix-status.js 在 subsidy-notices.js 之前；不帶入測試版檔案', () => {
  assert.match(INDEX, /<link rel="stylesheet" href="\.\/css\/subsidy-notices\.css\?v=20261228-t247">/);
  assert.match(INDEX, /<script src="\.\/js\/subsidy-fix-status\.js\?v=20261228-prod1-t245(?:-t256b)?"><\/script>\s*<script src="\.\/js\/subsidy-notices\.js\?v=20261228-t247(?:-t256b)?"><\/script>/);
  assert.match(INDEX, /<script src="\.\/js\/trust-rent\.js\?v=20261231-t282-v2"><\/script>/);
  assert.match(INDEX, /<script src="\.\/js\/admin-points\.js\?v=20261228-prod1(?:-t241)?(?:-t243)?(?:-t252)?(?:-t260)?(?:-t258)?(?:-t259)?"><\/script>/);
  assert.equal((INDEX.match(/subsidy-fix-status\.js/g) || []).length, 1);
  assert.ok(INDEX.indexOf('<script src="./js/subsidy-fix-status.js') < INDEX.indexOf('<script src="./js/subsidy-notices.js'));
  assert.ok(!INDEX.includes('admin-weekly-quiz-1221-preview-keys.js'));
  assert.ok(!FORBIDDEN.test(INDEX));
  for (const id of ['sn-type-chips', 'sn-county-chips', 'sn-synced', 'sn-sample-toggle', 'sn-refresh', 'sn-list', 'sn-msg']) {
    assert.match(INDEX, new RegExp('id="' + id + '"'));
  }
});

/* ---------- 純函式 ---------- */

test('caseKey 與後端同規則；同案件不同次通知分開；台／臺同一', () => {
  const { FS, SN } = loadPage();
  assert.deepEqual(JSON.parse(FS.caseKey(ITEMS[0])), ['桃園市', '補件通知', 'FIX-A', '王小明', '2026-12-16T02:15:00.000Z']);
  assert.notEqual(FS.caseKey(ITEMS[0]), FS.caseKey(ITEMS[2]));
  assert.equal(FS.caseKey(ITEMS[3]), caseKey(ITEMS[3]));
  assert.equal(FS.caseKey({ county: '台北市', type: '補件通知', case_no: 'X' }), FS.caseKey({ county: '臺北市', type: '補件通知', case_no: ' X ' }));
  assert.equal(SN.caseKeyOf(ITEMS[1]), FS.caseKey(ITEMS[1]));
});

test('validateRecord：無需補件原因去除半形空白、Tab、換行、全形空白（U+3000）後不可空', () => {
  const { FS } = loadPage();
  for (const s of ['none', 'done', 'unable']) assert.equal(FS.validateRecord({ status: s, note: '' }), null);
  for (const blank of ['', ' ', '\t', '\n', '\r\n', '　', ' \t\n　 　']) {
    assert.match(FS.validateRecord({ status: 'not_needed', note: blank }), /原因/, JSON.stringify(blank));
    assert.equal(FS.isBlankNote(blank), true);
  }
  assert.equal(FS.validateRecord({ status: 'not_needed', note: '　承辦已確認免補　' }), null);
  assert.match(FS.validateRecord({ status: 'bogus', note: '' }), /不正確/);
  assert.match(FS.validateRecord({ status: 'done', note: 'x'.repeat(501) }), /500/);
  assert.equal(FS.isEnabledHost('toolbox.skyfunsystem.com'), true);
});

/* ---------- 正式站啟用與 API 呼叫 ---------- */

test('正式站 toolbox.skyfunsystem.com 啟用：GET 正式 API（ns=live、Bearer token），顯示操作列、五段篩選＋搜尋', async () => {
  const p = loadPage();
  await p.SN.mount();
  assert.equal(p.SN._state.fixEnabled, true);
  const g = fixGets(p.srv);
  assert.equal(g.length, 1);
  assert.equal(g[0].url, FIX_API + '?ns=live');
  assert.equal(g[0].auth, 'Bearer ' + TOKEN);
  for (const c of p.srv.calls) {
    assert.ok(c.url.startsWith(API_ORIGIN + '/'), c.url);
    assert.ok(!FORBIDDEN.test(c.url));
    assert.equal(c.auth, 'Bearer ' + TOKEN);
  }
  assert.ok(p.srv.calls.some((c) => c.url.startsWith(NOTICES_API)));
  assert.equal(p.lsTouched.length, 0, '不使用 localStorage');
  /* UI 自動建立在 #sn-msg 前 */
  const note = p.doc.getElementById('sn-fix-local-note');
  const search = p.doc.getElementById('sn-search');
  const filter = p.doc.getElementById('sn-fix-filter');
  assert.ok(note && !note.hidden && search && filter && !filter.hidden);
  assert.match(note.textContent, /工具箱伺服器/);
  assert.ok(!/本機|瀏覽器/.test(note.textContent));
  const labels = [...filter.querySelectorAll('.sn-fix-chip .sn-chip-label')].map((n) => n.textContent);
  assert.deepEqual(labels, ['全部', '未處理', '已補件', '無法補件', '無需補件']);
  /* 5 筆有效（FIX-UNK 排除）：補件通知 4、退件 1 */
  assert.equal(rows(p.doc).length, 5);
  assert.equal(fixRows(p.doc).length, 4);
  assert.equal(chipCount(p.doc, ''), 5);
  assert.equal(chipCount(p.doc, 'none'), 4);
  assert.ok(!p.doc.querySelector('tr.sn-fix-row'), 'T-239：沒有常駐補件操作列');
  assert.ok(!p.doc.querySelector('tr.sn-fix-item[data-case="REJ-A"]'), '退件通知沒有補件操作（不可點開）');
});

test('預覽站也啟用且同樣打正式 API（不帶 -preview）', async () => {
  const p = loadPage({ url: PREVIEW_URL });
  await p.SN.mount();
  assert.equal(p.SN._state.fixEnabled, true);
  assert.equal(fixGets(p.srv)[0].url, FIX_API + '?ns=live');
  assert.equal(fixRows(p.doc).length, 4);
});

test('讀回伺服器既有狀態：陣列格式（規格）與物件格式（後端實作）都能解析', async () => {
  for (const mapItems of [false, true]) {
    const srv = makeServer({ mapItems });
    srv.seed('live', ITEMS[1], 'unable', '申請人失聯', '同仁甲');
    srv.seed('live', ITEMS[2], 'done', '已收到', '同仁乙');
    const p = loadPage({ server: srv });
    await p.SN.mount();
    assert.equal(fixRowFor(p.doc, 'FIX-B').getAttribute('data-fix-status'), 'unable');
    assert.equal(fixRowFor(p.doc, 'FIX-A', '2026-12-18').getAttribute('data-fix-status'), 'done');
    assert.equal(fixRowFor(p.doc, 'FIX-A', '2026-12-16').getAttribute('data-fix-status'), 'none');
    assert.match(badgeOf(fixRowFor(p.doc, 'FIX-B')).title, /同仁甲/);
    const info = modalInfo(p, 'FIX-B');
    assert.match(info.meta, /同仁甲/);
    assert.match(info.note, /申請人失聯/);
  }
});

test('PUT：正式 API、Bearer、JSON、body 欄位完整（含 expected_updated_at）；新紀錄傳 ""，再次修改傳伺服器回的 updated_at', async () => {
  const p = loadPage();
  await p.SN.mount();
  await setStatus(p, 'FIX-C', 'done', '已補上存摺');
  let put = puts(p.srv);
  assert.equal(put.length, 1);
  assert.equal(put[0].url, FIX_API);
  assert.equal(put[0].auth, 'Bearer ' + TOKEN);
  assert.equal(put[0].contentType, 'application/json');
  assert.deepEqual(Object.keys(put[0].body).sort(), PUT_KEYS);
  assert.deepEqual(put[0].body, {
    ns: 'live', case_key: caseKey(ITEMS[3]), county: '臺南市', notice_type: '補件通知', case_no: 'FIX-C', applicant_name: '陳大同',
    received_at: '2026-12-12T03:00:00.000Z', status: 'done', note: '已補上存摺', expected_updated_at: ''
  });
  assert.equal(modal(p.doc), null, '成功後關閉視窗');
  const row = fixRowFor(p.doc, 'FIX-C');
  assert.equal(row.getAttribute('data-fix-status'), 'done');
  assert.match(badgeOf(row).title, /測試行政/);
  assert.match(modalInfo(p, 'FIX-C').meta, /測試行政/);
  const saved = p.srv.db.live[caseKey(ITEMS[3])];
  assert.equal(saved.status, 'done');
  /* 再次修改：expected_updated_at = 伺服器回傳的 updated_at */
  openRow(p.doc, 'FIX-C');
  pick(p.doc, 'unable');
  await save(p.SN);
  put = puts(p.srv);
  assert.equal(put.length, 2);
  assert.equal(put[1].body.expected_updated_at, saved.updated_at);
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'unable');
  assert.equal(p.lsTouched.length, 0);
});

test('409 樂觀鎖衝突（帶 current）：以 current 更新該筆畫面、視窗不關並顯示中文衝突訊息、不靜默覆蓋；確認後再存成功', async () => {
  const srv = makeServer();
  const p = loadPage({ server: srv });
  await p.SN.mount();
  /* 本頁讀取後，其他同仁把 FIX-B 改成無法補件 */
  const other = srv.seed('live', ITEMS[1], 'unable', '申請人失聯', '同仁丙');
  openRow(p.doc, 'FIX-B');
  pick(p.doc, 'done');
  await save(p.SN);
  const put = puts(srv);
  assert.equal(put.length, 1);
  assert.equal(put[0].body.expected_updated_at, '');
  /* 伺服器資料未被覆蓋 */
  assert.equal(srv.db.live[caseKey(ITEMS[1])].status, 'unable');
  assert.equal(srv.db.live[caseKey(ITEMS[1])].updated_at, other.updated_at);
  /* 畫面以 current 更新 */
  const row = fixRowFor(p.doc, 'FIX-B');
  assert.equal(row.getAttribute('data-fix-status'), 'unable');
  /* T-239：列上已無勾選框，改驗列上徽章為最新狀態（非已補件）且 title 帶最後操作人 */
  assert.ok(badgeOf(row).classList.contains('sn-fix-badge--unable'));
  assert.ok(!badgeOf(row).classList.contains('sn-fix-badge--done'));
  assert.match(badgeOf(row).title, /同仁丙/);
  assert.equal(chipCount(p.doc, 'unable'), 1);
  /* 視窗保留、顯示衝突訊息 */
  const m = modal(p.doc);
  assert.ok(m, '衝突時視窗不關');
  const err = m.querySelector('.sn-fix-error');
  assert.equal(err.hidden, false);
  assert.ok(err.classList.contains('sn-fix-error--conflict'));
  assert.match(err.textContent, /已被其他同仁更新/);
  assert.match(err.textContent, /您的修改尚未寫入/);
  assert.match(err.textContent, /無法補件/);
  assert.match(err.textContent, /同仁丙/);
  assert.match(m.querySelector('.sn-fix-modal-meta').textContent, /同仁丙/);
  assert.equal(p.SN._state.modal.expected, other.updated_at);
  /* 使用者確認後再按儲存 → 帶最新 updated_at，成功 */
  await save(p.SN);
  assert.equal(puts(srv).length, 2);
  assert.equal(puts(srv)[1].body.expected_updated_at, other.updated_at);
  assert.equal(modal(p.doc), null);
  assert.equal(srv.db.live[caseKey(ITEMS[1])].status, 'done');
  assert.equal(fixRowFor(p.doc, 'FIX-B').getAttribute('data-fix-status'), 'done');
});

test('409 衝突（沒有 current）：重新 GET 取得最新狀態並更新畫面，顯示衝突訊息', async () => {
  const srv = makeServer({ conflictNoCurrent: true });
  const p = loadPage({ server: srv });
  await p.SN.mount();
  srv.seed('live', ITEMS[3], 'not_needed', '承辦確認免補', '同仁丁');
  const before = fixGets(srv).length;
  await setStatus(p, 'FIX-C', 'done', '');
  assert.equal(fixGets(srv).length, before + 1, '重新 GET');
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'not_needed');
  assert.ok(modal(p.doc));
  assert.match(modal(p.doc).querySelector('.sn-fix-error').textContent, /已被其他同仁更新[\s\S]*無需補件/);
  assert.equal(srv.db.live[caseKey(ITEMS[3])].status, 'not_needed');
});

/* ---------- 畫面規則 ---------- */

test('確認沒有任何補件圖片欄位：列表、操作視窗、CSS 都沒有圖片上傳／預覽', async () => {
  const p = loadPage();
  await p.SN.mount();
  openRow(p.doc, 'FIX-A', '2026-12-16');
  const all = p.doc.body;
  assert.equal(all.querySelectorAll('img, input[type="file"], canvas, video').length, 0);
  assert.ok(!/圖片|照片|上傳/.test(modal(p.doc).textContent));
  assert.ok(!/\.sn-fix[^{]*(img|photo|image|thumb|upload)/i.test(CSS));
  p.SN.closeFixModal();
});

test('只有「已補件（done）」顯示打勾；無法補件／無需補件／未處理不勾；點勾選框開視窗（未處理時預選已補件）', async () => {
  /* T-239：勾選框移到視窗內（點案件列開啟）；點視窗內勾選框把草稿設為已補件、不直接送出 */
  const srv = makeServer();
  srv.seed('live', ITEMS[0], 'done', '');
  srv.seed('live', ITEMS[1], 'unable', '失聯');
  srv.seed('live', ITEMS[2], 'not_needed', '重複通知');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  const checked = (cn, iso) => modalInfo(p, cn, iso).checked;
  assert.equal(checked('FIX-A', '2026-12-16'), true);
  assert.equal(checked('FIX-B'), false);
  assert.equal(checked('FIX-A', '2026-12-18'), false);
  assert.equal(checked('FIX-C'), false);
  assert.equal(p.doc.querySelectorAll('#sn-list input.sn-fix-check').length, 0, '列表上不再有勾選框');
  assert.equal(p.doc.querySelectorAll('#sn-list .sn-fix-badge--done').length, 1, '列表只有一筆已補件徽章');
  /* 點案件列只開視窗，不直接改狀態 */
  openRow(p.doc, 'FIX-B');
  assert.equal(modal(p.doc).querySelector('input.sn-fix-radio:checked').value, 'unable', '帶入原狀態');
  assert.equal(modal(p.doc).querySelector('input.sn-fix-check').checked, false);
  p.SN.closeFixModal();
  assert.equal(fixRowFor(p.doc, 'FIX-B').getAttribute('data-fix-status'), 'unable');
  openRow(p.doc, 'FIX-C');
  modal(p.doc).querySelector('input.sn-fix-check').click();
  assert.equal(modal(p.doc).querySelector('input.sn-fix-radio:checked').value, 'done', '點勾選框（未處理）預選已補件');
  assert.equal(modal(p.doc).querySelector('input.sn-fix-check').checked, true);
  p.SN.closeFixModal();
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'none', '取消不保存草稿');
  assert.equal(puts(srv).length, 0, '取消不送出');
});

test('無需補件：空白／Tab／換行／全形空白原因顯示錯誤且不送 PUT；填原因後送出並顯示原因', async () => {
  const p = loadPage();
  await p.SN.mount();
  openRow(p.doc, 'FIX-C');
  pick(p.doc, 'not_needed');
  assert.equal(p.doc.querySelector('.sn-fix-note-req').hidden, false);
  assert.equal(p.doc.getElementById('sn-fix-note').required, true);
  for (const blank of ['', '   ', '\t\t', '\n\n', '　　', ' \t\n　']) {
    typeNote(p.doc, blank);
    await save(p.SN);
    const err = p.doc.getElementById('sn-fix-error');
    assert.equal(err.hidden, false);
    assert.match(err.textContent, /請填寫原因/);
    assert.ok(modal(p.doc));
  }
  assert.equal(puts(p.srv).length, 0, '原因空白不送出');
  typeNote(p.doc, '　承辦確認重複通知，無需補件　');
  await save(p.SN);
  assert.equal(puts(p.srv).length, 1);
  assert.equal(puts(p.srv)[0].body.status, 'not_needed');
  assert.equal(puts(p.srv)[0].body.note, '承辦確認重複通知，無需補件');
  const row = fixRowFor(p.doc, 'FIX-C');
  assert.equal(row.getAttribute('data-fix-status'), 'not_needed');
  assert.match(modalInfo(p, 'FIX-C').note, /^原因：承辦確認重複通知/);
});

test('五段篩選（附筆數）＋關鍵字搜尋：取交集、儲存後立即更新、不重抓通知', async () => {
  const srv = makeServer();
  srv.seed('live', ITEMS[1], 'unable', '失聯');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  const counts = () => Object.fromEntries(['', 'none', 'done', 'unable', 'not_needed'].map((c) => [c || 'all', chipCount(p.doc, c)]));
  assert.deepEqual(counts(), { all: 5, none: 3, done: 0, unable: 1, not_needed: 0 });
  const noticeCalls = () => srv.calls.filter((c) => c.path === '/api/subsidy-notices').length;
  const n0 = noticeCalls();
  await setStatus(p, 'FIX-C', 'done', '');
  assert.deepEqual(counts(), { all: 5, none: 2, done: 1, unable: 1, not_needed: 0 });
  assert.equal(noticeCalls(), n0, '儲存後不重抓通知');

  p.SN.selectFixStatus('done');
  assert.deepEqual(rows(p.doc).map((r) => r.getAttribute('data-case')), ['FIX-C']);
  assert.equal(p.doc.querySelector('#sn-fix-filter .sn-fix-chip[data-fix-status="done"]').getAttribute('aria-pressed'), 'true');
  p.SN.selectFixStatus('none');
  assert.equal(rows(p.doc).length, 2);
  assert.ok(rows(p.doc).every((r) => r.getAttribute('data-case') === 'FIX-A'));
  p.SN.selectFixStatus('');
  assert.equal(rows(p.doc).length, 5);

  /* 搜尋：申請人、案件編號、租屋地址、不合格原因、縣市（台／臺） */
  const input = p.doc.getElementById('sn-search');
  const searchFor = (q) => { input.value = q; input.dispatchEvent(new p.w.Event('input', { bubbles: true })); return rows(p.doc).map((r) => r.getAttribute('data-case')); };
  assert.deepEqual(searchFor('李小華'), ['FIX-B']);
  assert.deepEqual(searchFor('fix-c'), ['FIX-C']);
  assert.deepEqual(searchFor('中正區'), ['FIX-B']);
  assert.deepEqual(searchFor('戶籍謄本'), ['FIX-A']);
  assert.deepEqual(searchFor('台南').sort(), ['FIX-C', 'REJ-A']);
  assert.equal(chipCount(p.doc, ''), 2, '筆數套用搜尋');
  assert.equal(chipCount(p.doc, 'done'), 1);
  assert.equal(chipCount(p.doc, 'none'), 0);
  /* 搜尋＋篩選交集 */
  p.SN.selectFixStatus('done');
  assert.deepEqual(rows(p.doc).map((r) => r.getAttribute('data-case')), ['FIX-C']);
  p.SN.selectFixStatus('unable');
  assert.equal(rows(p.doc).length, 0);
  assert.match(p.doc.querySelector('#sn-list .sn-empty-title').textContent, /沒有符合篩選條件/);
  p.SN.selectFixStatus('');
  assert.deepEqual(searchFor('沒有這個人'), []);
  searchFor('');
  assert.equal(rows(p.doc).length, 5);
  assert.equal(noticeCalls(), n0, '搜尋／篩選只在前端計算');
});

test('範例資料使用 ns=sample，與即時資料分開', async () => {
  const srv = makeServer();
  srv.seed('live', ITEMS[3], 'done', '');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'done');
  await p.SN.setSample(true);
  assert.equal(fixGets(srv).at(-1).url, FIX_API + '?ns=sample');
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'none');
  await setStatus(p, 'FIX-B', 'unable', '');
  assert.equal(puts(srv)[0].body.ns, 'sample');
  assert.ok(srv.db.sample[caseKey(ITEMS[1])]);
  assert.equal(srv.db.live[caseKey(ITEMS[1])], undefined);
  assert.match(p.doc.getElementById('sn-fix-local-note').textContent, /範例資料/);
});

/* ---------- 失敗處理 ---------- */

for (const [label, st, re] of [['401', 401, /請先登入工具箱/], ['403', 403, /無權限/], ['網路錯誤', 'network', /連線失敗/], ['500', 500, /伺服器錯誤/]]) {
  test(`讀取補件狀態失敗（${label}）：通知清單照常顯示、不崩潰、提示區顯示錯誤`, async () => {
    const p = loadPage({ fixGetStatus: st });
    const items = await p.SN.mount();
    assert.ok(Array.isArray(items));
    assert.equal(rows(p.doc).length, 5, '清單照常顯示');
    assert.equal(fixRows(p.doc).length, 4);
    assert.ok(fixRows(p.doc).every((r) => r.getAttribute('data-fix-status') === 'none'));
    const note = p.doc.getElementById('sn-fix-local-note');
    assert.ok(note.classList.contains('sn-fix-local-note--error'));
    assert.match(note.textContent, /補件狀態暫時無法讀取/);
    assert.match(note.textContent, re);
    assert.equal(p.doc.getElementById('sn-msg').hidden, true, '通知本身載入成功，不顯示錯誤訊息');
    assert.equal(chipCount(p.doc, ''), 5);
  });
}

test('讀取失敗後恢復：重新整理即讀回狀態、錯誤提示消失', async () => {
  let fail = true;
  const srv = makeServer({ fixGetStatus: () => (fail ? 500 : 200) });
  srv.seed('live', ITEMS[3], 'done', '');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'none');
  fail = false;
  await p.SN.load();
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'done');
  assert.ok(!p.doc.getElementById('sn-fix-local-note').classList.contains('sn-fix-local-note--error'));
});

test('PUT 失敗（500）：視窗保留、顯示錯誤、原狀態不變、頁面不崩潰', async () => {
  const p = loadPage({ putStatus: 500 });
  await p.SN.mount();
  await setStatus(p, 'FIX-C', 'done', '');
  const m = modal(p.doc);
  assert.ok(m);
  assert.match(m.querySelector('.sn-fix-error').textContent, /儲存失敗，原資料未變更/);
  assert.equal(m.querySelector('.sn-fix-save').disabled, false);
  assert.equal(fixRowFor(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'none');
  p.SN.closeFixModal();
});

test('通知 API 401／403：清空列表與補件資料、不呼叫補件狀態 API', async () => {
  for (const st of [401, 403]) {
    const p = loadPage({ noticesStatus: st });
    const r = await p.SN.mount();
    assert.equal(r, null);
    assert.equal(rows(p.doc).length, 0);
    assert.equal(p.doc.getElementById('sn-msg').hidden, false);
    assert.equal(fixGets(p.srv).length, 0);
    assert.equal(p.doc.getElementById('sn-fix-filter').textContent, '');
  }
});

test('createApiStore：沒有 token 時不送請求並回登入提示；409 錯誤帶 conflict/current', async () => {
  const p = loadPage({ noToken: true });
  const store = p.FS.createApiStore();
  await assert.rejects(store.loadAll('live'), /請先登入工具箱/);
  assert.equal(p.srv.calls.length, 0);
  await assert.rejects(store.loadAll('bogus'), /儲存區不正確/);
  const srv = makeServer();
  const cur = srv.seed('live', ITEMS[0], 'unable', 'x');
  const s2 = p.FS.createApiStore({ fetch: (u, i) => srv.fetch(u, i), getToken: () => TOKEN });
  const e = await s2.save('live', caseKey(ITEMS[0]), { status: 'done', note: '' }, ITEMS[0], '').catch((x) => x);
  assert.equal(e.conflict, true);
  assert.equal(e.status, 409);
  assert.equal(e.current.status, 'unable');
  assert.equal(e.current.updated_at, cur.updated_at);
  const ok = await s2.save('live', caseKey(ITEMS[0]), { status: 'done', note: '' }, ITEMS[0], cur.updated_at);
  assert.equal(ok.status, 'done');
  await assert.rejects(s2.save('live', caseKey(ITEMS[0]), { status: 'not_needed', note: '　' }, ITEMS[0], ''), /原因/);
});

test('既有匯出函式保留', () => {
  const { SN } = loadPage();
  for (const k of ['mount', 'load', 'selectCounty', 'selectType', 'setSample', 'filterItems', 'countByCounty', 'countByType', 'cleanReason', 'buildUrl', 'rentAddressOf',
    'selectFixStatus', 'setSearch', 'openFixModal', 'closeFixModal', 'saveFixModal', 'countByFixStatus', 'applyLocalFilters', 'matchesSearch', 'fixStatusOf']) {
    assert.equal(typeof SN[k], 'function', k);
  }
  assert.match(SN.buildUrl('', '', false), /^https:\/\/skyfun-toolbox-api\.dahwork123\.workers\.dev\/api\/subsidy-notices$/);
});
