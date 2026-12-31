// T-283 前端測試（jsdom）：「新增信任租調閱申請」表單的選填物件地址欄、送出、清空與卡片標示
// 執行：NODE_PATH=/workspace/t232-trust-rent-acl/testdeps/node_modules node --test test/t283-trust-address.test.mjs
// 不連網：fetch 全部由測試攔截；資料皆為明顯假值。

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
function loadJsdom() {
  const paths = [process.env.NODE_PATH, '/workspace/t232-trust-rent-acl/testdeps/node_modules'].filter(Boolean);
  for (const p of paths) {
    try { return require(require.resolve('jsdom', { paths: [p] })); } catch { /* next */ }
  }
  return require('jsdom');
}
const { JSDOM } = loadJsdom();

const SCRIPT = readFileSync(path.join(here, '../js/trust-rent.js'), 'utf8');
const INDEX = readFileSync(path.join(here, '../index.html'), 'utf8');

const doms = [];
/** items：GET 回傳的清單；post：POST 回應（status, body） */
function makeDom({ items = [], post = { status: 200, body: { ok: true, id: 'r-new' } } } = {}) {
  const dom = new JSDOM(
    '<!DOCTYPE html><html><head></head><body><div id="page-trust-rent"><button id="tr-back-btn"></button><div id="tr-app"></div></div></body></html>',
    { url: 'https://toolbox.skyfunsystem.com/', runScripts: 'outside-only', pretendToBeVisual: true },
  );
  doms.push(dom);
  const w = dom.window;
  const calls = [];
  const env = { items, post };
  if (!w.URL.createObjectURL) w.URL.createObjectURL = () => 'blob:fake';
  if (!w.URL.revokeObjectURL) w.URL.revokeObjectURL = () => {};
  w.ToolboxAuth = { getToken: () => 'fake-token-t283' };
  w.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    calls.push({ url: String(url), method, body: init.body });
    if (!u.pathname.endsWith('/api/requests')) throw new Error('unexpected fetch ' + u.pathname);
    if (method === 'POST') {
      if (env.post === 'network') throw new TypeError('network down');
      return new Response(JSON.stringify(env.post.body), { status: env.post.status, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, requests: env.items, view_scope: 'self', is_supervisor: false, months: ['2026-12'] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  w.eval(SCRIPT);
  return { dom, w, d: w.document, calls, env };
}

test.after(() => { for (const d of doms) d.window.close(); });

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 15; i++) await tick(0); }

async function open(opts) {
  const e = makeDom(opts);
  e.w.TrustRent.onShow();
  await settle();
  return e;
}
function addFile(e, name = '同意書.jpg', type = 'image/jpeg') {
  const file = new e.w.File(['fake-bytes'], name, { type });
  const ev = new e.w.Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
  e.d.getElementById('tr-drop').dispatchEvent(ev);
}
function typeAddr(e, v) {
  const inp = e.d.getElementById('tr-address');
  inp.value = v;
  inp.dispatchEvent(new e.w.Event('input', { bubbles: true }));
  return inp;
}
async function submit(e) {
  e.d.getElementById('tr-form').dispatchEvent(new e.w.Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}
const posts = (e) => e.calls.filter((c) => c.method === 'POST');
const formMsg = (e) => e.d.getElementById('tr-form-msg');

test('0. index.html 只把 trust-rent.js 快取字串更新為 20261231-t283', () => {
  assert.ok(INDEX.includes('<script src="./js/trust-rent.js?v=20261231-t283"></script>'));
  assert.ok(!INDEX.includes('trust-rent.js?v=20261228-prod1'));
});

test('1. 表單有選填物件地址欄：label、placeholder、maxlength=200，位於上傳區之後、按鈕之前', async () => {
  const e = await open();
  const inp = e.d.getElementById('tr-address');
  assert.ok(inp && inp.tagName === 'INPUT');
  assert.equal(inp.type, 'text');
  assert.equal(inp.maxLength, 200);
  assert.equal(inp.getAttribute('maxlength'), '200');
  assert.equal(inp.required, false);
  assert.ok(inp.placeholder.includes('桃園市○○區○○路○號○樓'));
  const lab = e.d.querySelector('label[for="tr-address"]');
  assert.ok(lab && lab.textContent.includes('物件地址') && lab.textContent.includes('選填'));
  const form = e.d.getElementById('tr-form');
  const kids = [...form.children];
  const iUp = kids.findIndex((k) => k.classList.contains('tr-upload'));
  const iAddr = kids.findIndex((k) => k.contains(inp));
  const iAct = kids.findIndex((k) => k.classList.contains('tr-actions'));
  assert.ok(iUp >= 0 && iUp < iAddr && iAddr < iAct, '地址欄在上傳區附近（之後）、按鈕之前');
  assert.ok(e.d.getElementById('tr-address-hint').textContent.includes('留空時由系統'));
  assert.ok(e.d.querySelector('.tr-sub').textContent.includes('物件地址可選填'));
  // 樣式：寬度 100%、16px 避免 iOS 自動放大
  const css = e.d.getElementById('tr-app') && [...e.d.querySelectorAll('style')].map((s) => s.textContent).join('');
  assert.match(css, /\.tr-input\{[^}]*width:100%/);
  assert.match(css, /\.tr-input\{[^}]*font-size:16px/);
});

test('2. 有填地址：去除前後空白後以 property_address 送出 multipart；成功後地址清空', async () => {
  const e = await open();
  addFile(e);
  typeAddr(e, '   桃園市假區測試路 1 號 2 樓  ');
  await submit(e);
  const p = posts(e);
  assert.equal(p.length, 1);
  const fd = p[0].body;
  assert.ok(fd instanceof e.w.FormData);
  assert.equal(fd.get('property_address'), '桃園市假區測試路 1 號 2 樓');
  assert.equal(fd.getAll('files').length, 1);
  assert.ok(fd.get('source_zone'));
  assert.equal(e.d.getElementById('tr-address').value, '', '成功送出後地址清空');
  assert.equal(e.d.getElementById('tr-address').disabled, false);
  assert.ok(formMsg(e).textContent.includes('已送出'));
});

test('3. 留空（或只有空白）：不送 property_address，維持由系統辨識', async () => {
  for (const v of ['', '    ']) {
    const e = await open();
    addFile(e);
    typeAddr(e, v);
    await submit(e);
    const fd = posts(e)[0].body;
    assert.equal(fd.has('property_address'), false, `值「${v}」不送地址`);
    assert.equal(fd.getAll('files').length, 1);
  }
});

test('4. 200 字上限：剛好 200 可送；超過 200（繞過 maxlength）送出前擋下並保留輸入', async () => {
  const ok = await open();
  addFile(ok);
  const a200 = '測'.repeat(200);
  typeAddr(ok, a200);
  await submit(ok);
  assert.equal(posts(ok)[0].body.get('property_address'), a200);

  const e = await open();
  addFile(e);
  const a201 = '址'.repeat(201);
  const inp = typeAddr(e, a201); // 程式設定 value 不受 maxlength 截斷，模擬繞過
  await submit(e);
  assert.equal(posts(e).length, 0, '超過 200 字不送出');
  assert.equal(formMsg(e).textContent, '物件地址不可超過 200 字');
  assert.ok(inp.classList.contains('is-error'));
  assert.equal(inp.value, a201, '保留使用者輸入');
  typeAddr(e, '短地址');
  assert.ok(!inp.classList.contains('is-error'), '重新輸入後清除錯誤樣式');
});

test('5. 送出失敗（後端錯誤／網路失敗）保留地址；送出中地址欄停用', async () => {
  const e = await open({ post: { status: 500, body: { ok: false, error: '假錯誤' } } });
  addFile(e);
  typeAddr(e, '桃園市假區失敗路 9 號');
  e.d.getElementById('tr-form').dispatchEvent(new e.w.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(e.d.getElementById('tr-address').disabled, true, '送出中停用');
  await settle();
  assert.equal(formMsg(e).textContent, '假錯誤');
  assert.equal(e.d.getElementById('tr-address').value, '桃園市假區失敗路 9 號');
  assert.equal(e.d.getElementById('tr-address').disabled, false);

  e.env.post = 'network';
  await submit(e);
  assert.ok(formMsg(e).textContent.includes('網路連線失敗'));
  assert.equal(e.d.getElementById('tr-address').value, '桃園市假區失敗路 9 號');
});

test('6. 按「清空」一併清空地址與檔案', async () => {
  const e = await open();
  addFile(e);
  typeAddr(e, '桃園市假區清空路 3 號');
  assert.equal(e.d.querySelectorAll('#tr-file-list .tr-file-item').length, 1);
  e.d.getElementById('tr-reset').click();
  await settle();
  assert.equal(e.d.getElementById('tr-address').value, '');
  assert.equal(e.d.querySelectorAll('#tr-file-list .tr-file-item').length, 0);
});

const card = (e, id) => [...e.d.querySelectorAll('#tr-list .tr-item')].find((c) => c.textContent.includes(id) || c.dataset.id === id) || null;
const metaAddr = (c) => {
  const row = [...c.querySelectorAll(':scope > .tr-meta .tr-meta-row')].find((r) => r.querySelector('dt').textContent === '物件地址：');
  return row ? row.querySelector('dd').textContent : null;
};

test('7. 卡片：申請人有填地址 → 顯示自填地址、「由申請人填寫」，補上提示只列姓名／證號', async () => {
  const XSS = '桃園市假區<img src=x onerror=alert(1)>路 5 號';
  const items = [
    { // 有填地址，系統補了姓名、身分證（後端 filled_fields 也誤含地址也不可標成辨識）
      id: 'r-user-a', status: 'done', created_at: '2026-12-20T02:00:00Z', source_zone: 'business', requester_name: '假同事甲',
      tenant_name: '測○甲', tenant_id_no: 'A12****89', property_address: XSS,
      submitted: { tenant_name: '', tenant_id_no: '', property_address: XSS },
      recognition: { tenant_name: '測○甲', tenant_id_no: 'A12****89', property_address: '桃園市假區辨識路 8 號', files: [], missing: [] },
      recognized_filled: ['tenant_name', 'tenant_id_no', 'property_address'],
      mismatches: [{ field: 'property_address', submitted: XSS, recognized: '桃園市假區辨識路 8 號' }],
    },
    { // 有填地址，沒有任何欄位由系統補上 → 隱藏補上提示
      id: 'r-user-b', status: 'pending', created_at: '2026-12-19T02:00:00Z', source_zone: 'business', requester_name: '假同事乙',
      tenant_name: '', tenant_id_no: '', property_address: '桃園市假區自填路 6 號',
      submitted: { tenant_name: '', tenant_id_no: '', property_address: '桃園市假區自填路 6 號' },
      recognition: null, recognized_filled: ['property_address'], mismatches: [],
    },
  ];
  const e = await open({ items });
  const cards = [...e.d.querySelectorAll('#tr-list .tr-item')];
  assert.equal(cards.length, 2);
  const [a, b] = cards;

  assert.equal(metaAddr(a), XSS, '顯示使用者填的地址（純文字）');
  assert.equal(a.querySelector('img'), null, '使用者輸入不可被當 HTML 解析');
  assert.equal(a.querySelector('.tr-addr-src').textContent, '✍️ 物件地址由申請人填寫');
  const filledA = a.querySelector('.tr-filled');
  assert.equal(filledA.textContent, '🤖 姓名、身分證字號由系統辨識補上');
  assert.ok(!filledA.textContent.includes('物件地址'));
  assert.ok(a.querySelector('.tr-warn').textContent.includes('您填寫的物件地址'), '地址不一致提醒照常');
  assert.ok(!a.textContent.includes('A123456789'), '證號維持隱碼');
  assert.ok(a.textContent.includes('A12****89'));

  assert.equal(metaAddr(b), '桃園市假區自填路 6 號');
  assert.equal(b.querySelector('.tr-filled'), null, '沒有系統補上的欄位 → 隱藏提示');
  assert.ok(b.querySelector('.tr-addr-src'));
  assert.equal(e.d.getElementById('tr-perm').textContent, '👤 僅顯示您本人送出的調閱紀錄', '權限顯示不變');
});

test('8. 卡片：沒填地址（含舊資料無 submitted）→ 維持「…物件地址由系統辨識補上」', async () => {
  const items = [
    {
      id: 'r-sys', status: 'done', created_at: '2026-12-18T02:00:00Z', source_zone: 'rentmgr', requester_name: '假同事丙',
      tenant_name: '測○丙', tenant_id_no: 'B28****21', property_address: '桃園市假區系統路 7 號',
      submitted: { tenant_name: '', tenant_id_no: '', property_address: '' },
      recognition: { tenant_name: '測○丙', tenant_id_no: 'B28****21', property_address: '桃園市假區系統路 7 號', files: [], missing: [] },
      recognized_filled: ['tenant_name', 'tenant_id_no', 'property_address'], mismatches: [],
    },
    { // 舊資料：沒有 submitted
      id: 'r-old', status: 'done', created_at: '2026-12-17T02:00:00Z', source_zone: 'business', requester_name: '假同事丁',
      tenant_name: '測○丁', tenant_id_no: 'C123456789', property_address: '桃園市假區舊資料路 2 號',
      recognition: { tenant_name: '測○丁', tenant_id_no: 'C12****89', property_address: '桃園市假區舊資料路 2 號', files: [], missing: [] },
      recognized_filled: ['property_address'], mismatches: [],
    },
  ];
  const e = await open({ items });
  const [s, o] = [...e.d.querySelectorAll('#tr-list .tr-item')];
  assert.equal(s.querySelector('.tr-filled').textContent, '🤖 姓名、身分證字號、物件地址由系統辨識補上');
  assert.equal(s.querySelector('.tr-addr-src'), null);
  assert.equal(metaAddr(s), '桃園市假區系統路 7 號');
  assert.equal(o.querySelector('.tr-filled').textContent, '🤖 物件地址由系統辨識補上');
  assert.equal(o.querySelector('.tr-addr-src'), null);
  assert.ok(!o.textContent.includes('C123456789'), '舊資料完整證號仍被前端隱碼');
});
