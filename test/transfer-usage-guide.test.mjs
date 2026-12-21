/* 2026-12-19 處長代管案件移轉：操作說明圖卡（bze-guide）
 * node --test test/transfer-usage-guide.test.mjs   （需要 jsdom：JSDOM_PATH） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.TNC_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');

const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(WT, 'js/biz-escrow-handover.js'), 'utf8');
const css = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
const doc = new JSDOM(html).window.document;
const page = doc.getElementById('page-biz-mgr-case-transfer');
const guide = page && page.querySelector('.bze-guide');

test('說明區塊位於 .bze-head 之後、#bze-root 之前（不在 #bze-root 內）', () => {
  assert.ok(page, '找不到 #page-biz-mgr-case-transfer');
  assert.ok(guide, '找不到 .bze-guide');
  const head = page.querySelector('.bze-wrap > .bze-head');
  const root = page.querySelector('#bze-root');
  assert.equal(guide.parentElement, head.parentElement);
  assert.equal(guide.previousElementSibling, head);
  assert.equal(guide.nextElementSibling, root);
  assert.ok(!root.contains(guide));
});

test('原生 <details> 預設展開，summary 有收合／展開文字', () => {
  assert.equal(guide.tagName, 'DETAILS');
  assert.ok(guide.hasAttribute('open'));
  const summary = guide.querySelector(':scope > summary');
  assert.ok(summary);
  assert.match(summary.querySelector('.bze-guide-when-open').textContent, /收合操作說明/);
  assert.match(summary.querySelector('.bze-guide-when-closed').textContent, /展開操作說明/);
  assert.match(css, /\.bze-guide:not\(\[open\]\) \.bze-guide-when-open \{ display: none; \}/);
  assert.match(css, /\.bze-guide:not\(\[open\]\) \.bze-guide-when-closed \{ display: inline; \}/);
});

test('admin1：標題表達「先轉交管理員，再交給客服」；5 張步驟卡：編號 1–5、標題順序正確、各有 inline SVG', () => {
  const title = guide.querySelector('.bze-guide-title').textContent;
  assert.match(title, /5 步/);
  assert.match(title, /先轉交管理員，再交給客服/);
  const cards = [...guide.querySelectorAll('.bze-guide-cards > .bze-guide-card')];
  assert.equal(cards.length, 5);
  assert.deepEqual(cards.map((c) => c.querySelector('.bze-guide-top i').textContent.trim()), ['1', '2', '3', '4', '5']);
  const titles = cards.map((c) => c.querySelector('strong').textContent.trim());
  assert.match(titles[0], /查看與篩選案件/);
  assert.match(titles[1], /租賃地址.*展開勾選/);
  assert.match(titles[2], /轉交管理員/);
  assert.match(titles[3], /管理員轉給客服/);
  assert.match(titles[4], /等待客服確認完成/);
  const body = cards.map((c) => c.querySelector('p').textContent);
  assert.match(body[1], /五項[\s\S]*「可移交」/);
  assert.match(body[2], /處長[\s\S]*「轉管理員」[\s\S]*「批次轉管理員 \(N\)」[\s\S]*「已轉管理員」[\s\S]*合併發一則 LINE 通知管理員（黃怡婷）/);
  assert.match(body[3], /管理員（黃怡婷及工具箱系統管理員）確認無誤[\s\S]*「轉客服」[\s\S]*「批次轉客服 \(N\)」[\s\S]*「已轉客服」[\s\S]*合併發一則 LINE 通知客服/);
  assert.match(body[4], /客服處理好會勾主列的「客服已確認完成」/);
  assert.doesNotMatch(body[2], /轉客服/, '第 3 步只轉管理員');
  for (const c of cards) {
    const svg = c.querySelector('svg');
    assert.ok(svg, '每張卡要有 inline SVG');
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
  }
});

test('admin1：上方簡介不再暗示直接轉客服；重點提醒寫明每個階段不能重複轉交', () => {
  const intro = page.querySelector('.bze-head p').textContent;
  assert.match(intro, /先轉交管理員（黃怡婷），由管理員確認無誤再轉給客服/);
  const note = guide.querySelector('.bze-guide-note').textContent;
  assert.match(note, /每個階段都只能轉一次/);
  assert.match(note, /已轉管理員不能重複轉管理員，已轉客服不能重複轉客服/);
  assert.match(note, /只有管理員能按「轉客服」/);
});

test('不用外部圖片：區塊內沒有 <img>／<use href>／url(...)，SVG 沒有外部參照', () => {
  assert.equal(guide.querySelectorAll('img, image, use, object, iframe').length, 0);
  assert.doesNotMatch(guide.innerHTML, /url\(|xlink:href|https?:\/\/(?!www\.w3\.org)/);
  const guideCss = css.slice(css.indexOf('guide1'));
  assert.doesNotMatch(guideCss.split('\n').filter((l) => l.includes('.bze-guide')).join('\n'), /url\(/);
});

test('說明提到的按鈕／勾選名稱都真的存在於 js/biz-escrow-handover.js', () => {
  const text = guide.textContent;
  const names = ['轉管理員', '批次轉管理員', '已轉管理員', '轉客服', '批次轉客服', '下載 CSV', '重新讀取', '只看還有未勾的', '隱藏已到期', '客服已確認完成',
    '租賃地址', '可移交', '已轉客服', '儲存備註', '此案件有代理人', '顧關表有未結案客訴', '黃怡婷',
    '客服已在小群', '修繕／保險／公證費已申請完畢', '房客無呆帳', '房客有領取300億', '此案件無客訴'];
  for (const n of names) {
    assert.ok(text.includes(n), '說明缺少「' + n + '」');
    assert.ok(js.includes(n), 'JS 沒有「' + n + '」，說明不可寫不存在的功能');
  }
  assert.ok(js.includes("'批次轉客服 ('"), '批次按鈕文字為「批次轉客服 (N)」');
  assert.ok(js.includes("'批次轉管理員 ('"), '批次按鈕文字為「批次轉管理員 (N)」');
  assert.ok(text.includes('批次轉客服 (N)'));
  assert.ok(text.includes('批次轉管理員 (N)'));
  assert.ok(js.includes('合併發送一則 LINE 通知給客服'));
  assert.ok(js.includes('合併發送一則 LINE 通知給管理員'));
  assert.ok(js.includes('轉出後不能重複轉'));
  assert.ok(js.includes('placeholder="地址、房東、房客、處長"'));
  assert.ok(js.includes("'我的案件（'"));
});

test('重點提醒條（風格同 .bct-except）在圖卡下方', () => {
  const note = guide.querySelector('.bze-guide-note');
  assert.ok(note);
  assert.equal(note.previousElementSibling, guide.querySelector('.bze-guide-cards'));
  assert.match(note.querySelector('b').textContent, /重點提醒/);
  assert.match(css, /\.bze-guide-note \{[^}]*background: #fffbeb/);
});

// guide2：說明區塊要和下方統計卡明顯區隔
const rule = (sel) => {
  const m = css.match(new RegExp('#page-biz-mgr-case-transfer ' + sel.replace(/\./g, '\\.') + ' \\{([^}]*)\\}'));
  assert.ok(m, '找不到 ' + sel + ' 規則');
  return m[1];
};
const isWhite = (c) => /^#(fff|ffffff)$/i.test(c) || /^white$/i.test(c);

test('guide2：外框淡藍灰底（非白色）、明確邊框、左側強調條、陰影、下方間距', () => {
  const r = rule('.bze-guide');
  const bg = (r.match(/background(?:-color)?:\s*([^;]+);/) || [])[1];
  assert.ok(bg, '外框要有底色');
  assert.ok(!isWhite(bg.trim()) && !/transparent/.test(bg), '外框底色不可是白色：' + bg);
  assert.match(r, /border: 1\.5px solid #bfd3ee/);
  assert.match(r, /border-left: 4px solid #1d4ed8/);
  assert.match(r, /box-shadow:/);
  const mb = Number((r.match(/margin: 0 0 ([\d.]+)rem/) || [])[1]);
  assert.ok(mb >= 1.25 && mb <= 1.5, '下方間距 1.25～1.5rem：' + mb);
});

test('guide2：步驟卡純白底＋清晰邊框＋微陰影，編號方塊深藍底白字', () => {
  const r = rule('.bze-guide-card');
  assert.match(r, /background: #ffffff/);
  assert.match(r, /border: 1px solid #cbd9ec/);
  assert.match(r, /box-shadow:/);
  const num = rule('.bze-guide-top i');
  assert.match(num, /background: #1d4ed8; color: #ffffff;/);
});

test('guide2：重點提醒暖黃底＋琥珀邊框與左側強調條', () => {
  const r = rule('.bze-guide-note');
  assert.match(r, /background: #fffbeb/);
  assert.match(r, /border: 1px solid #f5d08a/);
  assert.match(r, /border-left: 4px solid #d97706/);
});

test('guide2：保留 focus-visible 外框樣式', () => {
  assert.match(css, /\.bze-guide-head:focus-visible \{ outline: 2px solid/);
});

test('CSS：bze-guide 樣式限定在 #page-biz-mgr-case-transfer；響應式 1／2／5 欄（2 欄時第 5 張橫跨整列）', () => {
  const lines = css.split('\n').filter((l) => /\.bze-guide/.test(l) && /\{/.test(l));
  assert.ok(lines.length > 5);
  for (const l of lines) assert.match(l, /#page-biz-mgr-case-transfer \.bze-guide/, l);
  assert.match(css, /\.bze-guide-cards \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /@media \(min-width: 640px\) \{ #page-biz-mgr-case-transfer \.bze-guide-cards \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \} \}/);
  assert.match(css, /@media \(min-width: 1100px\) \{ #page-biz-mgr-case-transfer \.bze-guide-cards \{ grid-template-columns: repeat\(5, minmax\(0, 1fr\)\); \} \}/);
  assert.doesNotMatch(css, /\.bze-guide-cards \{ grid-template-columns: repeat\(4/);
  assert.match(css, /@media \(min-width: 640px\) and \(max-width: 1099\.98px\) \{ #page-biz-mgr-case-transfer \.bze-guide-card:last-child:nth-child\(odd\) \{ grid-column: 1 \/ -1; \} \}/);
});

test('admin1 快取字串：JS 與 CSS 都加 -admin1', () => {
  assert.match(html, /css\/biz-case-transfer\.css\?v=20261218-expand4-guide2-admin1"/);
  assert.match(html, /js\/biz-escrow-handover\.js\?v=20261218-expand4-admin1"/);
  assert.doesNotMatch(html, /css\/biz-case-transfer\.css\?v=20261218-expand4-guide2"/);
  assert.doesNotMatch(html, /js\/biz-escrow-handover\.js\?v=20261218-expand4"/);
});
