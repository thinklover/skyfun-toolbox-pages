/* T-239 三百億補件／退件通知：點選案件後才跳出補件欄位（#sn-fix-modal），並移除「原文」欄
 * 不連網：fetch 全部由測試內的假伺服器處理。
 * 執行：JSDOM_PATH=... NODE_PATH=... node --test test/t239-subsidy-ui.test.mjs */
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
const TOKEN = 'tok-t239';

const ITEMS = [
  { case_no: 'FIX-A', applicant_name: '王小明', county: '桃園市', type: '補件通知', status: '待補件', fix_failed: true, reason: '尚缺租約影本', contact: '03-0000-0000', received_at: '2026-12-16T02:15:00.000Z', link: 'https://example.com/a', rent_address: '桃園市桃園區範例路 1 號' },
  { case_no: 'FIX-B', applicant_name: '李小華', county: '臺北市', type: '補件通知', status: '審核中', fix_failed: false, has_pending_fix: true, reason: '', contact: '', received_at: '2026-12-09T05:30:00.000Z', link: 'https://example.com/b', rent_address: '臺北市中正區甲路 2 號' },
  { case_no: 'FIX-C', applicant_name: '陳大同', county: '台南市', type: '補件通知', status: '待補件', fix_failed: true, reason: '存摺封面缺漏', contact: '', received_at: '2026-12-12T03:00:00.000Z', link: 'https://example.com/c' },
  { case_no: 'REJ-A', applicant_name: '林退件', county: '臺南市', type: '退件通知', status: '退件', fix_failed: true, reason: '資格不符', contact: '', received_at: '2026-12-14T03:05:00.000Z', link: 'https://example.com/r' }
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

const caseKey = (it) => JSON.stringify([String(it.county || '').trim().replace(/台/g, '臺'), String(it.type || '').trim(), String(it.case_no || '').trim(), String(it.applicant_name || '').trim(), String(it.received_at || '').trim()]);

function makeServer(o = {}) {
  const db = { live: {}, sample: {} };
  let clock = Date.parse('2026-12-28T02:00:00.000Z');
  const srv = {
    db, calls: [],
    seed(ns, it, status, note, operator = '其他同仁') {
      const k = caseKey(it);
      db[ns][k] = { case_key: k, status, note: note || '', operator_name: operator, updated_at: new Date(clock += 60000).toISOString() };
      return db[ns][k];
    },
    async fetch(url, init = {}) {
      const u = new URL(String(url));
      const method = (init.method || 'GET').toUpperCase();
      const call = { path: u.pathname, method, body: init.body ? JSON.parse(init.body) : null };
      srv.calls.push(call);
      const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
      if ((init.headers || {}).Authorization !== 'Bearer ' + TOKEN) return json(401, { ok: false });
      if (u.pathname === '/api/subsidy-notices') {
        const sample = u.searchParams.get('sample') === '1';
        return json(200, { ok: true, mock: sample, sample, last_synced_at: '2026-12-20T01:30:00.000Z', items: ITEMS });
      }
      if (u.pathname !== '/api/subsidy-fix-status') return json(404, { ok: false });
      const ns = u.searchParams.get('ns') || (call.body && call.body.ns) || 'live';
      if (method === 'GET') return json(200, { ok: true, ns, items: Object.values(db[ns]).map((r) => ({ ...r })) });
      const b = call.body;
      const cur = db[b.ns][b.case_key] || null;
      const exp = b.expected_updated_at;
      if ((exp === '' && cur) || (exp && (!cur || cur.updated_at !== exp))) {
        return json(409, { ok: false, conflict: true, error: '已被其他同仁更新', current: cur ? { status: cur.status, note: cur.note, operator: cur.operator_name, updated_at: cur.updated_at } : null });
      }
      const row = { case_key: b.case_key, status: b.status, note: b.note, operator_name: '測試行政', updated_at: new Date(clock += 60000).toISOString() };
      db[b.ns][b.case_key] = row;
      const item = { status: row.status, note: row.note, operator: row.operator_name, updated_at: row.updated_at };
      return json(200, { ok: true, item });
    }
  };
  return srv;
}

const windows = [];
function loadPage(o = {}) {
  const dom = new JSDOM(HTML, { url: 'https://toolbox.skyfunsystem.com/', runScripts: 'dangerously', pretendToBeVisual: true });
  windows.push(dom.window);
  const w = dom.window;
  const srv = o.server || makeServer(o);
  w.skyfunAuth = { getToken: () => TOKEN };
  w.fetch = (url, init) => srv.fetch(url, init);
  w.eval(FIX_JS);
  w.eval(SN_JS);
  return { w, doc: w.document, SN: w.SubsidyNotices, srv };
}
test.after(() => { for (const w of windows) w.close(); });

const tick = () => new Promise((r) => setTimeout(r, 0));
const rows = (doc) => [...doc.querySelectorAll('#sn-list tbody tr.sn-item')];
const rowOf = (doc, cn) => doc.querySelector('#sn-list tbody tr.sn-item[data-case="' + cn + '"]');
const modal = (doc) => doc.getElementById('sn-fix-modal');
const puts = (srv) => srv.calls.filter((c) => c.method === 'PUT');
const key = (w, k) => new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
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

test('index.html：subsidy-notices.css／js 版本號為 20261228-t247（T-247），subsidy-fix-status.js 維持 20261228-prod1-t245，其他版本號不變', () => {
  assert.match(INDEX, /<link rel="stylesheet" href="\.\/css\/subsidy-notices\.css\?v=20261228-t247">/);
  /* T-256b：兩支 js 後面多加 -t256b（行政專區瀏覽者只能看補件狀態） */
  assert.match(INDEX, /<script src="\.\/js\/subsidy-fix-status\.js\?v=20261228-prod1-t245-t256b"><\/script>/);
  assert.match(INDEX, /<script src="\.\/js\/subsidy-notices\.js\?v=20261228-t247-t256b"><\/script>/);
  assert.equal((INDEX.match(/-t245-t256b"/g) || []).length, 1);
  assert.equal((INDEX.match(/-t247"/g) || []).length, 1);
  assert.equal((INDEX.match(/-t247-t256b"/g) || []).length, 1);
  assert.match(INDEX, /<script src="\.\/js\/trust-rent\.js\?v=20261231-t282-v2"><\/script>/);
});

test('列表：沒有 tr.sn-fix-row、沒有常駐「行政補件狀態」列；沒有「原文」欄與開啟原文連結', async () => {
  const p = loadPage();
  await p.SN.mount();
  assert.equal(rows(p.doc).length, 4);
  assert.equal(p.doc.querySelectorAll('tr.sn-fix-row, td.sn-fix-cell, .sn-fix-bar').length, 0);
  assert.ok(!/行政補件狀態/.test(p.doc.getElementById('sn-list').textContent));
  assert.equal(p.doc.querySelectorAll('#sn-list input, #sn-list button').length, 0, '列上沒有勾選框或按鈕');
  const heads = [...p.doc.querySelectorAll('#sn-list thead th')].map((th) => th.textContent);
  assert.deepEqual(heads, ['通知類型', '縣市', '案件編號', '申請人', '租屋地址', '補件結果', '不合格原因', '聯絡資訊', '行政完成時間', '收信時間']); /* T-245：新增「行政完成時間」欄於「收信時間」前 */
  assert.ok(!heads.includes('原文'));
  assert.equal(p.doc.querySelectorAll('.sn-link-a, td.sn-link, td[data-label="原文"], #sn-list a').length, 0);
  assert.ok(!/開啟原文/.test(p.doc.body.textContent));
  for (const tr of rows(p.doc)) assert.equal(tr.children.length, heads.length, '每列欄數與表頭一致');
  assert.ok(!/開啟原文|'原文'/.test(SN_JS), 'JS 不再組原文欄');
  assert.equal(typeof p.SN.safeLink, 'function', 'safeLink 保留');
});

test('補件通知列有狀態徽章與可點提示（tabindex、aria、title）；退件通知列沒有、也不可點開', async () => {
  const srv = makeServer();
  srv.seed('live', ITEMS[1], 'unable', '申請人失聯', '同仁甲');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  for (const cn of ['FIX-A', 'FIX-B', 'FIX-C']) {
    const tr = rowOf(p.doc, cn);
    assert.ok(tr.classList.contains('sn-fix-item'), cn);
    assert.equal(tr.getAttribute('tabindex'), '0');
    assert.equal(tr.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(tr.getAttribute('title'), '點選以設定補件狀態');
    const badge = tr.querySelector('td.sn-col-type .sn-fix-badge');
    assert.ok(badge, cn + ' 有狀態徽章');
    assert.ok(!tr.querySelector('.sn-fix-hint') && !/設定補件狀態/.test(tr.textContent), cn + ' 沒有 .sn-fix-hint 且列文字不含「設定補件狀態」（T-247）');
  }
  const b = rowOf(p.doc, 'FIX-B').querySelector('.sn-fix-badge');
  assert.equal(b.textContent, '無法補件');
  assert.ok(b.classList.contains('sn-fix-badge--unable'));
  assert.match(b.title, /同仁甲/);
  assert.equal(rowOf(p.doc, 'FIX-A').querySelector('.sn-fix-badge').textContent, '未處理');
  const rej = rowOf(p.doc, 'REJ-A');
  assert.equal(rej.querySelector('.sn-fix-badge, .sn-fix-hint'), null);
  assert.ok(!rej.classList.contains('sn-fix-item'));
  assert.equal(rej.hasAttribute('tabindex'), false);
  rej.click();
  rej.dispatchEvent(key(p.w, 'Enter'));
  assert.equal(modal(p.doc), null, '退件通知不可開補件視窗');
  assert.equal(p.SN.openFixModal(ITEMS[3]), null);
  assert.match(CSS, /tr\.sn-fix-item \{ cursor: pointer; \}/);
  assert.match(CSS, /tr\.sn-fix-item:hover/);
  assert.match(CSS, /tr\.sn-fix-item:focus-visible/);
});

test('點補件通知列開啟 #sn-fix-modal：四種狀態、已補件勾選框、原因欄、最後操作與原因；Enter 開啟、Esc 關閉、焦點回列', async () => {
  const srv = makeServer();
  srv.seed('live', ITEMS[1], 'not_needed', '重複通知', '同仁乙');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  rowOf(p.doc, 'FIX-A').click();
  let m = modal(p.doc);
  assert.ok(m, '點列開啟視窗');
  assert.equal(m.querySelector('[role="dialog"]').getAttribute('aria-modal'), 'true');
  assert.deepEqual([...m.querySelectorAll('input.sn-fix-radio')].map((r) => r.value), ['none', 'done', 'unable', 'not_needed']);
  assert.deepEqual([...m.querySelectorAll('.sn-fix-status-opt span')].map((s) => s.textContent), ['未處理', '已補件', '無法補件', '無需補件']);
  const cb = m.querySelector('input.sn-fix-check[type="checkbox"]');
  assert.ok(cb, '視窗內有已補件勾選框');
  assert.equal(cb.checked, false);
  assert.ok(m.querySelector('textarea#sn-fix-note'));
  assert.ok(m.querySelector('#sn-fix-cancel') && m.querySelector('#sn-fix-save'));
  /* Esc 關閉、焦點回到原本那一列 */
  p.doc.dispatchEvent(key(p.w, 'Escape'));
  assert.equal(modal(p.doc), null);
  assert.equal(p.doc.activeElement, rowOf(p.doc, 'FIX-A'));
  /* Enter／空白鍵開啟 */
  const trB = rowOf(p.doc, 'FIX-B');
  trB.focus();
  trB.dispatchEvent(key(p.w, 'Enter'));
  m = modal(p.doc);
  assert.ok(m, 'Enter 開啟');
  assert.equal(m.querySelector('input.sn-fix-radio:checked').value, 'not_needed');
  assert.match(m.querySelector('.sn-fix-modal-meta').textContent, /同仁乙/);
  assert.match(m.querySelector('.sn-fix-modal-note').textContent, /^原因：重複通知/);
  assert.equal(m.querySelector('#sn-fix-note').value, '重複通知');
  /* 點背景關閉 */
  m.dispatchEvent(new p.w.MouseEvent('click', { bubbles: true }));
  assert.equal(modal(p.doc), null);
  const sp = key(p.w, ' ');
  rowOf(p.doc, 'FIX-C').dispatchEvent(sp);
  assert.ok(modal(p.doc), '空白鍵開啟');
  assert.equal(sp.defaultPrevented, true, '空白鍵不捲動頁面');
  p.doc.getElementById('sn-fix-cancel').click();
  assert.equal(modal(p.doc), null);
  assert.equal(p.doc.activeElement, rowOf(p.doc, 'FIX-C'));
  assert.equal(puts(srv).length, 0);
});

test('點列內可互動元素或正在選取文字時不開啟視窗', async () => {
  const p = loadPage();
  await p.SN.mount();
  const tr = rowOf(p.doc, 'FIX-A');
  const a = p.doc.createElement('a');
  a.href = '#x';
  a.textContent = 'x';
  tr.querySelector('td.sn-case').appendChild(a);
  a.addEventListener('click', (e) => e.preventDefault());
  a.click();
  assert.equal(modal(p.doc), null, '點連結不開');
  const btn = p.doc.createElement('button');
  tr.querySelector('td.sn-name').appendChild(btn);
  btn.click();
  assert.equal(modal(p.doc), null, '點按鈕不開');
  /* 選取文字 */
  const sel = p.w.getSelection();
  const range = p.doc.createRange();
  range.selectNodeContents(tr.querySelector('td.sn-reason'));
  sel.removeAllRanges();
  sel.addRange(range);
  tr.querySelector('td.sn-reason').click();
  assert.equal(modal(p.doc), null, '選取文字時不開');
  sel.removeAllRanges();
  tr.querySelector('td.sn-reason').click();
  assert.ok(modal(p.doc), '一般點擊儲存格會開');
  p.SN.closeFixModal();
  /* 子元素收到 Enter 不觸發列開啟 */
  btn.dispatchEvent(key(p.w, 'Enter'));
  assert.equal(modal(p.doc), null);
});

test('視窗內「已補件」勾選框：設草稿為已補件不直接送出；已是已補件時維持打勾並提示；改選其他狀態時取消打勾', async () => {
  const srv = makeServer();
  srv.seed('live', ITEMS[0], 'done', '');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  rowOf(p.doc, 'FIX-C').click();
  let cb = modal(p.doc).querySelector('input.sn-fix-check');
  cb.click();
  assert.equal(cb.checked, true);
  assert.equal(modal(p.doc).querySelector('input.sn-fix-radio:checked').value, 'done');
  assert.equal(puts(srv).length, 0, '勾選不直接送出');
  pick(p.doc, 'unable');
  assert.equal(cb.checked, false, '改選無法補件取消打勾');
  p.SN.closeFixModal();
  assert.equal(rowOf(p.doc, 'FIX-C').getAttribute('data-fix-status'), 'none', '取消不保存');
  /* 已是已補件 */
  rowOf(p.doc, 'FIX-A').click();
  cb = modal(p.doc).querySelector('input.sn-fix-check');
  assert.equal(cb.checked, true);
  cb.click();
  assert.equal(cb.checked, true, '已是已補件時點選維持打勾');
  assert.equal(modal(p.doc).querySelector('input.sn-fix-radio:checked').value, 'done');
  assert.equal(modal(p.doc).querySelector('.sn-fix-check-hint').hidden, false);
  p.SN.closeFixModal();
  assert.equal(puts(srv).length, 0);
});

test('視窗內設定狀態並儲存後列表徽章立即更新；無需補件空白原因被擋；409 後徽章更新為最新', async () => {
  const srv = makeServer();
  const p = loadPage({ server: srv });
  await p.SN.mount();
  rowOf(p.doc, 'FIX-C').click();
  modal(p.doc).querySelector('input.sn-fix-check').click();
  typeNote(p.doc, '已補上存摺');
  await p.SN.saveFixModal(); await tick();
  assert.equal(modal(p.doc), null);
  assert.equal(puts(srv).length, 1);
  assert.equal(puts(srv)[0].body.status, 'done');
  assert.equal(puts(srv)[0].body.note, '已補上存摺');
  assert.equal(puts(srv)[0].body.expected_updated_at, '');
  const badge = rowOf(p.doc, 'FIX-C').querySelector('.sn-fix-badge');
  assert.equal(badge.textContent, '已補件');
  assert.ok(badge.classList.contains('sn-fix-badge--done'));
  assert.equal(p.doc.activeElement, rowOf(p.doc, 'FIX-C'), '儲存後焦點回到該列');
  /* 無需補件空白原因 */
  rowOf(p.doc, 'FIX-A').click();
  pick(p.doc, 'not_needed');
  for (const blank of ['', '  ', '　', '\n\t']) {
    typeNote(p.doc, blank);
    await p.SN.saveFixModal(); await tick();
    assert.match(p.doc.getElementById('sn-fix-error').textContent, /請填寫原因/);
    assert.ok(modal(p.doc));
  }
  assert.equal(puts(srv).length, 1, '空白原因不送出');
  p.SN.closeFixModal();
  assert.equal(rowOf(p.doc, 'FIX-A').querySelector('.sn-fix-badge').textContent, '未處理');
  /* 409：其他同仁先改 FIX-B */
  srv.seed('live', ITEMS[1], 'unable', '失聯', '同仁丙');
  rowOf(p.doc, 'FIX-B').click();
  pick(p.doc, 'done');
  await p.SN.saveFixModal(); await tick();
  assert.ok(modal(p.doc), '衝突時視窗不關');
  assert.match(modal(p.doc).querySelector('.sn-fix-error').textContent, /已被其他同仁更新/);
  assert.match(modal(p.doc).querySelector('.sn-fix-modal-note').textContent, /失聯/);
  const bb = rowOf(p.doc, 'FIX-B').querySelector('.sn-fix-badge');
  assert.equal(bb.textContent, '無法補件');
  assert.match(bb.title, /同仁丙/);
  assert.equal(srv.db.live[caseKey(ITEMS[1])].status, 'unable', '不靜默覆蓋');
  p.SN.closeFixModal();
});

test('五段篩選與關鍵字搜尋仍正常（點列開視窗也正常）', async () => {
  const srv = makeServer();
  srv.seed('live', ITEMS[1], 'unable', '失聯');
  srv.seed('live', ITEMS[2], 'done', '');
  const p = loadPage({ server: srv });
  await p.SN.mount();
  const chip = (c) => Number(p.doc.querySelector('#sn-fix-filter .sn-fix-chip[data-fix-status="' + c + '"] .sn-chip-badge').textContent);
  assert.deepEqual(['', 'none', 'done', 'unable', 'not_needed'].map(chip), [4, 1, 1, 1, 0]);
  const cases = () => rows(p.doc).map((r) => r.getAttribute('data-case'));
  p.SN.selectFixStatus('done');
  assert.deepEqual(cases(), ['FIX-C']);
  p.SN.selectFixStatus('unable');
  assert.deepEqual(cases(), ['FIX-B']);
  p.SN.selectFixStatus('none');
  assert.deepEqual(cases(), ['FIX-A']);
  p.SN.selectFixStatus('not_needed');
  assert.deepEqual(cases(), []);
  p.SN.selectFixStatus('');
  assert.equal(cases().length, 4);
  const input = p.doc.getElementById('sn-search');
  const search = (q) => { input.value = q; input.dispatchEvent(new p.w.Event('input', { bubbles: true })); return cases(); };
  assert.deepEqual(search('李小華'), ['FIX-B']);
  assert.deepEqual(search('台南').sort(), ['FIX-C', 'REJ-A']);
  assert.equal(chip(''), 2);
  rowOf(p.doc, 'FIX-C').click();
  assert.ok(modal(p.doc), '搜尋後點列可開視窗');
  p.SN.closeFixModal();
  assert.deepEqual(search(''), ['FIX-A', 'FIX-B', 'FIX-C', 'REJ-A']);
  /* 範例資料切換 */
  await p.SN.setSample(true);
  assert.equal(rows(p.doc).length, 4);
  assert.equal(rowOf(p.doc, 'FIX-C').querySelector('.sn-fix-badge').textContent, '未處理', 'sample 與 live 分開');
});

test('沒有任何圖片上傳欄位（列表與視窗）', async () => {
  const p = loadPage();
  await p.SN.mount();
  rowOf(p.doc, 'FIX-A').click();
  assert.ok(modal(p.doc));
  assert.equal(p.doc.body.querySelectorAll('img, input[type="file"], canvas, video, [accept]').length, 0);
  assert.ok(!/圖片|照片|上傳/.test(modal(p.doc).textContent));
  assert.ok(!/圖片|照片|上傳/.test(p.doc.getElementById('sn-list').textContent));
  for (const src of [SN_JS, CSS]) assert.ok(!/<img|type=["']?file|FileReader|createObjectURL|image_url|photo/i.test(src));
  p.SN.closeFixModal();
});
