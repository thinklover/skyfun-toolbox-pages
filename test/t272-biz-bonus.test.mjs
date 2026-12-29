/* T-272 業務獎金辦法新增「同仁投資暨一般宅獎金辦法」
 * node --test test/t272-biz-bonus.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const read = (f) => fs.readFileSync(path.join(WT, f), 'utf8');

const NEW_ID = 'bb-invest-general-1151231';
const PDF = '同仁投資暨一般宅獎金辦法.pdf';
const OLD_IDS = [
  'bb-service-star-1151120',
  'bb-gaozhuan-1151031',
  'bb-subsidy-1151001',
  'bb-gaodian-1141222',
  'bb-jili-911-1150824',
  'bb-family-1151031'
];

function loadBizBonus() {
  const ctx = { window: {} };
  vm.runInNewContext(read('js/biz-bonus-data.js'), ctx);
  return ctx.window.SKYFUN_BIZ_BONUS;
}

function loadGate() {
  const ctx = {
    window: {},
    URL,
    location: { href: 'https://toolbox.example/' },
    document: { readyState: 'complete', addEventListener() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }
  };
  vm.runInNewContext(read('js/policy-doc-gate.js'), ctx);
  return ctx.window.SkyfunPolicyDocGate;
}

const data = loadBizBonus();
const docs = data.docs;
const doc = docs[0];

test('新文件排在 docs 最前面，欄位完整', () => {
  assert.equal(doc.id, NEW_ID);
  assert.equal(doc.title, '同仁投資暨一般宅獎金辦法');
  assert.equal(doc.file, './' + PDF);
  assert.equal(doc.version, '9/16 核准｜總經理室｜有效至 115/12/31');
  assert.ok(doc.moneyHint && doc.moneyHint.length > 0);
  assert.equal(typeof doc.summaryHtml, 'string');
  // 不猜簽核年份：version 只寫 9/16，不加 115/09/16 之類
  assert.ok(!/\d{3}\/0?9\/16/.test(doc.version));
});

test('既有 6 份文件 id 與順序完全不變，id 不重複且符合資料庫格式', () => {
  assert.deepEqual([...docs.slice(1).map((d) => d.id)], OLD_IDS);
  assert.equal(docs.length, 7);
  const ids = docs.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length);
  // supabase/biz-bonus-ack.sql：toolbox_biz_bonus_ack_set 檢查 ^[a-z0-9-]{3,60}$
  const sql = read('supabase/biz-bonus-ack.sql');
  assert.ok(sql.includes("'^[a-z0-9-]{3,60}$'"));
  assert.match(NEW_ID, /^[a-z0-9-]{3,60}$/);
});

test('PDF 存在於 repo 根目錄且為 PDF', () => {
  const p = path.join(WT, PDF);
  assert.ok(fs.existsSync(p), `${PDF} 不存在`);
  const buf = fs.readFileSync(p);
  assert.ok(buf.length > 1000);
  assert.equal(buf.subarray(0, 4).toString('latin1'), '%PDF');
});

test('summaryHtml 使用既有樣式、涵蓋 A～E 與各角色、附註與待確認', () => {
  const h = doc.summaryHtml;
  for (const cls of ['bb-sum-lead', 'bb-table-wrap', 'bb-table', 'bb-sum-list']) {
    assert.ok(h.includes(`class="${cls}"`), `缺 ${cls}`);
  }
  for (const k of ['A.大型包租', 'B.小型包租', 'C.同仁投資專案', 'D.一般宅代租', 'E.公司戶代租']) {
    assert.ok(h.includes(k), `缺 ${k}`);
  }
  for (const k of ['開發者', '談判者', '代管者', '代租媒合費', '單位主管', '直屬主管', '電銷人員', '高專業務']) {
    assert.ok(h.includes(k), `缺 ${k}`);
  }
  for (const k of ['樂觀A獎金', '正常B獎金', '悲觀C獎金', '5 萬元', '2.5 萬元', '5,000 元／件', '3,000 元／件', '2%～5%', '1 萬元', '60%', '10%', '物件代管收入之 <b>50%</b>', '三日內', '115/12/31']) {
    assert.ok(h.includes(k), `缺 ${k}`);
  }
  assert.ok(h.includes('&gt; 80%'), '原文「> 80%」應保留並轉為 &gt;');
  assert.ok(!h.includes('&lt;80%') && !h.includes('&lt; 80%'), '不可自行改成 <80%');
  assert.ok(h.includes('待確認'));
  assert.ok(h.includes('完整內容以預覽原文為準'));
  assert.ok(h.includes('附註 1') && h.includes('附註 2'));
  // 去掉標籤後的文字不應殘留未跳脫的 < 或 >
  const text = h.replace(/<[^>]*>/g, '');
  assert.ok(!/[<>]/.test(text), '文字內容有未跳脫的 < 或 >');
});

test('summaryHtml 標籤成對（table／tr／td／ul／li／p）', () => {
  const h = doc.summaryHtml;
  for (const tag of ['table', 'thead', 'tbody', 'tr', 'td', 'th', 'ul', 'li', 'p', 'div', 'b']) {
    const open = (h.match(new RegExp(`<${tag}[\\s>]`, 'g')) || []).length;
    const close = (h.match(new RegExp(`</${tag}>`, 'g')) || []).length;
    assert.equal(open, close, `<${tag}> 開 ${open} 關 ${close}`);
  }
});

test('搜尋索引：可載入、含新 PDF，檔案存在且只列一次', () => {
  const ctx = { window: {} };
  vm.runInNewContext(read('js/site-file-search-index.js'), ctx);
  const idx = ctx.window.SITE_FILE_SEARCH_INDEX;
  const hits = idx.filter((x) => x.file === './' + PDF);
  assert.equal(hits.length, 1);
  const it = hits[0];
  assert.match(it.title, /同仁投資暨一般宅獎金辦法/);
  assert.equal(it.category, '檔案 · PDF · 簽呈公告');
  for (const k of ['同仁投資', '一般宅', '獎金辦法', '代管費', '代租媒合費']) assert.ok(it.keywords.includes(k), `關鍵字缺 ${k}`);
  assert.ok(fs.existsSync(path.join(WT, it.file)));
  // 與既有業務獎金文件（服務之星簽呈）同分類、相鄰
  const iNew = idx.indexOf(it);
  assert.equal(idx[iNew + 1].file, './簽呈-總經理室20261120_星鴻服務之星獎勵辦法乙案.pdf');
  assert.equal(idx[iNew + 1].category, it.category);
});

test('站內頁面搜尋：業務獎金辦法頁可用新關鍵字找到', () => {
  const html = read('index.html');
  const line = html.split('\n').find((l) => l.includes("page: 'business-bonus', title: '業務獎金辦法'"));
  assert.ok(line);
  for (const k of ['同仁投資', '一般宅', '1151231']) assert.ok(line.includes(k), `缺 ${k}`);
});

test('浮水印閘門：新文件與既有業務獎金文件一樣走免密碼浮水印預覽', () => {
  const Gate = loadGate();
  const raw = './' + PDF;
  const enc = './' + encodeURIComponent(PDF);
  for (const href of [raw, enc, 'https://toolbox.example/' + encodeURIComponent(PDF)]) {
    assert.equal(Gate.isPolicyDoc(href), true, href);
    assert.equal(Gate.isFreeWatermark(href), true, href);
  }
  // 既有業務獎金文件全部仍為免密碼浮水印（服務之星檔名為「獎勵辦法」，原本就不在 INCLUDE，不在此檢查 isPolicyDoc）
  for (const d of docs) {
    assert.equal(Gate.isFreeWatermark(d.file), true, d.file);
  }
  for (const d of docs.filter((x) => !/服務之星/.test(x.file))) {
    assert.equal(Gate.isPolicyDoc(d.file), true, d.file);
  }
  // 主管獎金類仍需密碼（未誤放到免密碼清單）
  assert.equal(Gate.isFreeWatermark('./營業處主管獎金制度1151126版.pdf'), false);
  assert.equal(Gate.isFreeWatermark('./1150420%20公告%20特定地區高專業務獎金辦法.pdf'), false);
  assert.equal(typeof Gate.renderProtectedPdf, 'function');
  assert.equal(typeof Gate.openFreeWatermark, 'function');
});

test('預覽／知悉流程：biz-bonus.js 以 doc.file 浮水印預覽、以 doc.id 打勾知悉', () => {
  const js = read('js/biz-bonus.js');
  assert.ok(js.includes('data-file="${esc(doc.file)}"'));
  assert.ok(js.includes('SkyfunPolicyDocGate.renderProtectedPdf(host, file)'));
  assert.ok(js.includes('data-bb-ack="${esc(doc.id)}"'));
  assert.ok(js.includes("rpc('toolbox_biz_bonus_ack_set'"));
  assert.ok(js.includes('window.SKYFUN_BIZ_BONUS'));
});

test('不重複加入其他公告清單（公司公告知悉、主管獎金專區）', () => {
  const ctx = { window: {} };
  vm.runInNewContext(read('js/notice-ack-data.js'), ctx);
  const items = ctx.window.SKYFUN_NOTICE_ACK.items;
  assert.ok(!items.some((x) => decodeURIComponent(x.file).includes('同仁投資')));
  const html = read('index.html');
  const anchor = html.indexOf('id="page-manager-bonus"');
  const start = html.indexOf('const GROUPS = [', anchor);
  const end = html.indexOf('];', start);
  assert.ok(!html.slice(start, end).includes('同仁投資'));
  assert.equal(read('js/biz-bonus-data.js').split(NEW_ID).length, 2, 'id 只出現一次');
});

test('index.html 更新修改過腳本的快取版本', () => {
  const html = read('index.html');
  assert.ok(html.includes('./js/biz-bonus-data.js?v=20261124-star2bb-t272"'));
  assert.ok(html.includes('./js/policy-doc-gate.js?v=20261126-pdfauth-t272"'));
  assert.ok(html.includes('./js/site-file-search-index.js?v=20261214-mrg1-t234-t272"'));
  assert.ok(!html.includes('./js/biz-bonus-data.js?v=20261124-star2bb"'));
  assert.ok(!html.includes('./js/policy-doc-gate.js?v=20261126-pdfauth"'));
  assert.ok(!html.includes('./js/site-file-search-index.js?v=20261214-mrg1-t234"'));
});
