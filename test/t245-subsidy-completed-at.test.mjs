/* T-245 三百億補件通知：行政完成時間（completed_at／completed_by）前端顯示
 * 不連網：fetch 全部由測試內的假伺服器處理（模擬 T-245 後端寫入規則）。
 * 執行：JSDOM_PATH=... node --test test/t245-subsidy-completed-at.test.mjs */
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
const TOKEN = 'tok-t245';

const ITEMS = [
  { case_no: 'FIX-A', applicant_name: '王小明', county: '桃園市', type: '補件通知', fix_failed: true, reason: '尚缺租約影本', contact: '', received_at: '2026-12-16T02:15:00.000Z' },
  { case_no: 'FIX-B', applicant_name: '李小華', county: '臺北市', type: '補件通知', fix_failed: false, reason: '', contact: '', received_at: '2026-12-09T05:30:00.000Z' },
  { case_no: 'FIX-C', applicant_name: '陳大同', county: '台南市', type: '補件通知', fix_failed: true, reason: '存摺封面缺漏', contact: '', received_at: '2026-12-12T03:00:00.000Z' },
  { case_no: 'FIX-D', applicant_name: '張三', county: '新竹市', type: '補件通知', fix_failed: true, reason: '缺件', contact: '', received_at: '2026-12-13T03:00:00.000Z' },
  { case_no: 'REJ-A', applicant_name: '林退件', county: '臺南市', type: '退件通知', fix_failed: true, reason: '資格不符', contact: '', received_at: '2026-12-14T03:05:00.000Z' }
];

const HTML = `<!DOCTYPE html><html><body>
  <p id="sn-mock-banner" hidden></p><p id="sn-synced"></p>
  <input type="checkbox" id="sn-sample-toggle"><button id="sn-refresh" type="button"></button>
  <div id="sn-type-chips"></div><div id="sn-county-chips"></div><p id="sn-msg" hidden></p><div id="sn-list"></div>
</body></html>`;

const caseKey = (it) => JSON.stringify([String(it.county || '').trim().replace(/台/g, '臺'), String(it.type || '').trim(), String(it.case_no || '').trim(), String(it.applicant_name || '').trim(), String(it.received_at || '').trim()]);
const pub = (r) => r ? { status: r.status, note: r.note, operator: r.operator_name, updated_at: r.updated_at, completed_at: r.completed_at, completed_by: r.completed_by } : null;

/** 假伺服器：依 T-245 規則維護 completed_at／completed_by */
function makeServer() {
  const db = { live: {}, sample: {} };
  let clock = Date.parse('2026-12-28T02:00:00.000Z');
  const srv = {
    db, calls: [],
    seed(ns, it, rec) {
      const k = caseKey(it);
      db[ns][k] = Object.assign({ case_key: k, note: '', operator_name: '其他同仁', completed_at: null, completed_by: null }, rec);
      return db[ns][k];
    },
    async fetch(url, init = {}) {
      const u = new URL(String(url));
      const method = (init.method || 'GET').toUpperCase();
      const body = init.body ? JSON.parse(init.body) : null;
      srv.calls.push({ path: u.pathname, method, body });
      const json = (status, b) => ({ ok: status >= 200 && status < 300, status, json: async () => b });
      if ((init.headers || {}).Authorization !== 'Bearer ' + TOKEN) return json(401, { ok: false });
      if (u.pathname === '/api/subsidy-notices') return json(200, { ok: true, mock: false, last_synced_at: '2026-12-20T01:30:00.000Z', items: ITEMS });
      const ns = u.searchParams.get('ns') || (body && body.ns) || 'live';
      if (method === 'GET') {
        const items = {};
        for (const k of Object.keys(db[ns])) items[k] = pub(db[ns][k]);
        return json(200, { ok: true, ns, items });
      }
      const cur = db[body.ns][body.case_key] || null;
      const exp = body.expected_updated_at;
      if ((exp === '' && cur) || (exp && (!cur || cur.updated_at !== exp))) return json(409, { ok: false, conflict: true, error: '已被其他同仁更新', current: pub(cur) });
      const now = new Date(clock += 60000).toISOString();
      const keep = body.status === 'done' && cur && cur.status === 'done';
      const row = {
        case_key: body.case_key, status: body.status, note: body.note, operator_name: '測試行政', updated_at: now,
        completed_at: keep ? cur.completed_at : body.status === 'done' ? now : null,
        completed_by: keep ? cur.completed_by : body.status === 'done' ? '測試行政' : null
      };
      db[body.ns][body.case_key] = row;
      return json(200, { ok: true, item: pub(row), record: pub(row) });
    }
  };
  return srv;
}

const windows = [];
function loadPage(srv) {
  const dom = new JSDOM(HTML, { url: 'https://toolbox.skyfunsystem.com/', runScripts: 'dangerously', pretendToBeVisual: true });
  windows.push(dom.window);
  const w = dom.window;
  w.skyfunAuth = { getToken: () => TOKEN };
  w.fetch = (url, init) => srv.fetch(url, init);
  w.eval(FIX_JS);
  w.eval(SN_JS);
  return { w, doc: w.document, SN: w.SubsidyNotices, F: w.SubsidyFixStatus, srv };
}
test.after(() => { for (const w of windows) w.close(); });

const rowOf = (doc, cn) => doc.querySelector('#sn-list tbody tr.sn-item[data-case="' + cn + '"]');
const doneCell = (doc, cn) => rowOf(doc, cn).querySelector('td.sn-done-at');
const modal = (doc) => doc.getElementById('sn-fix-modal');
function pick(doc, code) {
  const r = modal(doc).querySelector('input.sn-fix-radio[value="' + code + '"]');
  r.checked = true;
  r.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
}
function typeNote(doc, text) {
  const ta = doc.getElementById('sn-fix-note');
  ta.value = text;
  ta.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
}

/** 標準情境：A done 有完成時間；B done 無完成時間（歷史）；C unable；D 無紀錄 */
function seeded() {
  const srv = makeServer();
  srv.seed('live', ITEMS[0], { status: 'done', note: '已收件', operator_name: '同仁乙', updated_at: '2026-12-27T06:00:00.000Z', completed_at: '2026-12-27T01:05:00.000Z', completed_by: '同仁甲' });
  srv.seed('live', ITEMS[1], { status: 'done', operator_name: '同仁丙', updated_at: '2026-12-26T02:30:00.000Z' });
  srv.seed('live', ITEMS[2], { status: 'unable', operator_name: '同仁丁', updated_at: '2026-12-25T02:30:00.000Z' });
  return srv;
}

test('normRecord 保留 completed_at／completed_by（字串，沒有則 ""），其餘欄位不變', () => {
  const { F } = loadPage(makeServer());
  const a = F.normRecord({ status: 'done', note: 'n', operator: 'op', updated_at: 'u', completed_at: '2026-12-27T01:05:00.000Z', completed_by: '甲' }, 'k');
  assert.deepEqual({ ...a }, { key: 'k', status: 'done', note: 'n', operator: 'op', updated_at: 'u', completed_at: '2026-12-27T01:05:00.000Z', completed_by: '甲' });
  const b = F.normRecord({ status: 'none', updated_at: 'u', completed_at: null, completed_by: null }, 'k');
  assert.equal(b.completed_at, '');
  assert.equal(b.completed_by, '');
  const c = F.normRecord({ status: 'done', operator_name: 'x', updated_at: 'u' }, 'k');
  assert.equal(c.completed_at, '');
  assert.equal(c.operator, 'x');
  assert.equal(F.normRecord({ status: 'bad' }, 'k'), null);
  const recs = F.recordsFromItems({ k1: { status: 'done', updated_at: 'u', completed_at: 'c', completed_by: '乙' } });
  assert.equal(recs.k1.completed_by, '乙');
});

test('fmtDbTime：ISO UTC 與無時區 SQLite 格式（視為 UTC）皆轉台北時間；無效回「未知」', () => {
  const { SN } = loadPage(makeServer());
  assert.equal(SN.fmtDbTime('2026-12-27T16:05:00.000Z'), '2026/12/28 00:05');
  assert.equal(SN.fmtDbTime('2026-12-27 16:05:00'), '2026/12/28 00:05');
  assert.equal(SN.fmtDbTime('2026-12-27T16:05'), '2026/12/28 00:05');
  assert.equal(SN.fmtDbTime('2026-12-27T16:05:00+08:00'), '2026/12/27 16:05');
  assert.equal(SN.fmtDbTime('nope'), '未知');
  assert.equal(SN.completedText({ status: 'done', completed_at: '2026-12-27 16:05:00', completed_by: '甲', updated_at: 'x' }), '2026/12/28 00:05・甲');
  assert.equal(SN.completedText({ status: 'done', completed_at: '', updated_at: '2026-12-27T16:05:00Z' }), '2026/12/28 00:05（依最後更新）');
  assert.equal(SN.completedText({ status: 'not_needed', completed_at: '2026-12-27T16:05:00Z' }), '—');
  assert.equal(SN.completedText(null), '—');
});

test('列表「行政完成時間」欄：表頭、done 有 completed_at（含完成人）、done 無 completed_at fallback 加註、非 done／無紀錄／退件為 —；手機卡片 data-label', async () => {
  const p = loadPage(seeded());
  await p.SN.mount();
  const heads = [...p.doc.querySelectorAll('#sn-list thead th')].map((th) => th.textContent);
  assert.deepEqual(heads, ['通知類型', '縣市', '案件編號', '申請人', '租屋地址', '補件結果', '不合格原因', '聯絡資訊', '行政完成時間', '收信時間']);
  for (const tr of p.doc.querySelectorAll('#sn-list tbody tr.sn-item')) {
    assert.equal(tr.children.length, heads.length, '每列欄數與表頭一致');
    const td = tr.querySelector('td.sn-done-at');
    assert.equal(td.getAttribute('data-label'), '行政完成時間');
    assert.equal(td.nextElementSibling.className, 'sn-time');
  }
  const a = doneCell(p.doc, 'FIX-A');
  assert.equal(a.querySelector('.sn-done-time').textContent, '2026/12/27 09:05');
  assert.equal(a.querySelector('.sn-done-by').textContent, '同仁甲');
  assert.equal(a.querySelector('.sn-done-fallback'), null);
  assert.ok(!/2026\/12\/27 14:00/.test(a.textContent), '不顯示 updated_at');
  const b = doneCell(p.doc, 'FIX-B');
  assert.equal(b.querySelector('.sn-done-time').textContent, '2026/12/26 10:30');
  assert.equal(b.querySelector('.sn-done-fallback').textContent, '（依最後更新）');
  assert.ok(b.classList.contains('sn-done-at--fallback'));
  assert.equal(doneCell(p.doc, 'FIX-C').textContent, '—');
  assert.equal(doneCell(p.doc, 'FIX-D').textContent, '—');
  assert.equal(doneCell(p.doc, 'REJ-A').textContent, '—');
  /* 卡片樣式：td 內容包一層 span */
  assert.ok(a.querySelector('span.sn-done-wrap'));
  assert.match(CSS, /\.sn-done-at\b/);
});

test('#sn-fix-modal：分開顯示「行政完成時間」（含完成人／fallback 加註／—）與「最後更新」', async () => {
  const p = loadPage(seeded());
  await p.SN.mount();
  rowOf(p.doc, 'FIX-A').click();
  let m = modal(p.doc);
  assert.equal(m.querySelector('.sn-fix-modal-done').textContent, '行政完成時間：2026/12/27 09:05（台北時間）・完成人：同仁甲');
  assert.equal(m.querySelector('.sn-fix-modal-meta').textContent, '最後更新：同仁乙・2026/12/27 14:00（台北時間）');
  assert.notEqual(m.querySelector('.sn-fix-modal-done'), m.querySelector('.sn-fix-modal-meta'));
  p.doc.getElementById('sn-fix-cancel').click();
  rowOf(p.doc, 'FIX-B').click();
  m = modal(p.doc);
  assert.equal(m.querySelector('.sn-fix-modal-done').textContent, '行政完成時間：2026/12/26 10:30（台北時間）（依最後更新）');
  assert.match(m.querySelector('.sn-fix-modal-meta').textContent, /^最後更新：同仁丙・2026\/12\/26 10:30/);
  p.doc.getElementById('sn-fix-cancel').click();
  rowOf(p.doc, 'FIX-C').click();
  assert.equal(modal(p.doc).querySelector('.sn-fix-modal-done').textContent, '行政完成時間：—');
  p.doc.getElementById('sn-fix-cancel').click();
  rowOf(p.doc, 'FIX-D').click();
  m = modal(p.doc);
  assert.equal(m.querySelector('.sn-fix-modal-done').textContent, '行政完成時間：—');
  assert.equal(m.querySelector('.sn-fix-modal-meta'), null, '無紀錄不顯示最後更新');
});

test('儲存：切為已補件後列表與重開視窗顯示新完成時間；改備註不變；改無法補件變 —', async () => {
  const p = loadPage(seeded());
  await p.SN.mount();
  rowOf(p.doc, 'FIX-D').click();
  pick(p.doc, 'done');
  await p.SN.saveFixModal();
  assert.equal(modal(p.doc), null, '成功後關閉');
  const first = doneCell(p.doc, 'FIX-D').querySelector('.sn-done-time').textContent;
  assert.equal(first, '2026/12/28 10:01');
  assert.equal(doneCell(p.doc, 'FIX-D').querySelector('.sn-done-by').textContent, '測試行政');
  rowOf(p.doc, 'FIX-D').click();
  assert.equal(modal(p.doc).querySelector('.sn-fix-modal-done').textContent, '行政完成時間：2026/12/28 10:01（台北時間）・完成人：測試行政');
  typeNote(p.doc, '改備註');
  await p.SN.saveFixModal();
  assert.equal(doneCell(p.doc, 'FIX-D').querySelector('.sn-done-time').textContent, first, '改備註不覆蓋完成時間');
  rowOf(p.doc, 'FIX-D').click();
  assert.match(modal(p.doc).querySelector('.sn-fix-modal-meta').textContent, /2026\/12\/28 10:02/);
  assert.match(modal(p.doc).querySelector('.sn-fix-modal-done').textContent, /10:01/);
  pick(p.doc, 'unable');
  await p.SN.saveFixModal();
  assert.equal(doneCell(p.doc, 'FIX-D').textContent, '—');
});

test('409 衝突：視窗內行政完成時間與最後更新改為 current 的值', async () => {
  const srv = seeded();
  const p = loadPage(srv);
  await p.SN.mount();
  rowOf(p.doc, 'FIX-C').click();
  /* 其他同仁先改為已補件 */
  srv.seed('live', ITEMS[2], { status: 'done', operator_name: '同仁戊', updated_at: '2026-12-28T03:00:00.000Z', completed_at: '2026-12-28T03:00:00.000Z', completed_by: '同仁戊' });
  pick(p.doc, 'not_needed');
  typeNote(p.doc, '重複');
  await p.SN.saveFixModal();
  const m = modal(p.doc);
  assert.ok(m, '衝突不關閉');
  assert.equal(m.querySelector('.sn-fix-modal-done').textContent, '行政完成時間：2026/12/28 11:00（台北時間）・完成人：同仁戊');
  assert.equal(m.querySelector('.sn-fix-modal-meta').textContent, '最後更新：同仁戊・2026/12/28 11:00（台北時間）');
  assert.match(m.querySelector('#sn-fix-error').textContent, /行政完成時間：2026\/12\/28 11:00/);
  assert.equal(doneCell(p.doc, 'FIX-C').querySelector('.sn-done-by').textContent, '同仁戊', '列表也更新');
});

test('T-239 行為維持：點補件列才開視窗、退件列不可點、無「原文」欄', async () => {
  const p = loadPage(seeded());
  await p.SN.mount();
  assert.equal(modal(p.doc), null);
  const rej = rowOf(p.doc, 'REJ-A');
  assert.ok(!rej.classList.contains('sn-fix-item'));
  assert.equal(rej.getAttribute('tabindex'), null);
  rej.click();
  assert.equal(modal(p.doc), null, '退件列不可點');
  rowOf(p.doc, 'FIX-A').click();
  assert.ok(modal(p.doc), '點補件列開啟');
  assert.equal(p.doc.querySelectorAll('td[data-label="原文"], #sn-list a').length, 0);
  assert.ok(![...p.doc.querySelectorAll('#sn-list thead th')].some((th) => th.textContent === '原文'));
  assert.equal(p.doc.querySelectorAll('#sn-list input, #sn-list button').length, 0, '列上沒有勾選框或按鈕');
});

test('index.html：subsidy-notices.css／js 版本號含 t247，subsidy-fix-status.js 版本號含 t245', () => {
  assert.match(INDEX, /<link rel="stylesheet" href="\.\/css\/subsidy-notices\.css\?v=[^"]*t247[^"]*">/);
  assert.match(INDEX, /<script src="\.\/js\/subsidy-fix-status\.js\?v=[^"]*t245[^"]*"><\/script>/);
  assert.match(INDEX, /<script src="\.\/js\/subsidy-notices\.js\?v=[^"]*t247[^"]*"><\/script>/);
});
