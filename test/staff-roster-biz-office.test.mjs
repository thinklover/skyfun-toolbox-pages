/* T-163 行政人力名冊：新版管理辦法 PDF、業務主管專區複製入口、辦公室地點欄位
 * node --test test/staff-roster-biz-office.test.mjs   （ORG_WT 指定目錄；JSDOM_PATH 指定 jsdom） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.ORG_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const HTML = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
const ORG_JS = fs.readFileSync(path.join(WT, 'js/admin-org.js'), 'utf8');
const SEARCH_JS = fs.readFileSync(path.join(WT, 'js/home-search.js'), 'utf8');
const PDF_REL = 'docs/admin/秘書及專案任務管理辦法_1151012版.pdf';
const DOC_HREF = './docs/admin/%E7%A7%98%E6%9B%B8%E5%8F%8A%E5%B0%88%E6%A1%88%E4%BB%BB%E5%8B%99%E7%AE%A1%E7%90%86%E8%BE%A6%E6%B3%95_1151012%E7%89%88.pdf?v=20261217-11p';
const doc = new JSDOM(HTML).window.document;

test('行政專區原件保留：#admin-org 仍在行政專區頁', () => {
  const sec = doc.getElementById('admin-org');
  assert.ok(sec);
  assert.ok(sec.closest('#page-administration'));
  assert.equal(sec.hasAttribute('data-org-hide-doc'), false);
});

test('業務主管專區：預設直接展開（上方管理辦法、下方人力名冊），不再需要點卡片進子頁', () => {
  assert.equal(doc.getElementById('bz-admin-org-card'), null, '卡片已拿掉');
  assert.equal(doc.getElementById('page-biz-admin-org'), null, '子頁已拿掉');
  const hub = doc.getElementById('page-biz-supervisor');
  const d = doc.getElementById('bao-doc');
  const roster = doc.getElementById('biz-admin-org');
  assert.ok(d && roster);
  assert.equal(d.parentElement, hub, '管理辦法直接在業務主管專區頁面內');
  assert.equal(roster.parentElement, hub, '人力名冊直接在業務主管專區頁面內');
  assert.equal(d.closest('details'), null, '不能收合');
  assert.equal(roster.closest('details'), null, '不能收合');
  assert.ok(d.compareDocumentPosition(roster) & 4, '管理辦法要在人力名冊上方');
  assert.ok(roster.hasAttribute('data-org-hide-doc'));
  assert.equal(roster.classList.contains('hidden'), false);
  const last = Array.from(hub.children).filter((e) => e.tagName !== 'SCRIPT').slice(-2);
  assert.deepEqual(last.map((e) => e.id), ['bao-doc', 'biz-admin-org'], '放在專區最下方');
  assert.ok(doc.getElementById('biz-admin-org-anchor').closest('#bao-doc'));
  assert.equal(doc.getElementById('bao-doc-link').getAttribute('href'), DOC_HREF);
  assert.match(doc.getElementById('bao-doc-link').textContent, /秘書及專案任務管理辦法[\s\S]*115\/10\/12 版 · 11 頁/);
});

test('深連結、權限、搜尋索引：舊入口 biz-admin-org 轉導業務主管專區並捲到人力名冊', () => {
  assert.match(HTML, /'biz-admin-org': 'page-biz-supervisor'/);
  assert.doesNotMatch(HTML, /'page-biz-admin-org'/);
  assert.match(HTML, /const BIZ_SUPERVISOR_PAGES = \{[^}]*'biz-admin-org': true/);
  const iGate = HTML.indexOf("if (BIZ_SUPERVISOR_PAGES[pageName] && !window.skyfunAuth?.canEnterBizSupervisor?.()");
  const iRedir = HTML.indexOf("if (pageName === 'biz-admin-org') {");
  assert.ok(iGate > 0 && iRedir > iGate, '權限檢查要在轉導之前');
  assert.match(HTML.slice(iRedir, iRedir + 400), /showPage\('biz-supervisor', opts\)[\s\S]*getElementById\('biz-admin-org-anchor'\)[\s\S]*scrollIntoView[\s\S]*return;/);
  assert.match(HTML, /\{ page: 'biz-admin-org', title: '行政人力名冊', category: '業務主管專區'/);
  assert.match(SEARCH_JS, /\{ page: 'biz-admin-org', title: '行政人力名冊', category: '業務主管專區'/);
  assert.match(SEARCH_JS, /page === 'bizsup-guide-exam' \|\| page === 'biz-admin-org'[\s\S]{0,80}canEnterBizSupervisor/);
  assert.match(HTML, /js\/admin-org\.js\?v=20261218-bizorg1/);
  assert.match(HTML, /css\/admin-zone\.css\?v=20261218-bizlayout1/);
  assert.match(HTML, /js\/home-search\.js\?v=20261219-gv1/); // 12/19 公會實地訪查專區：搜尋權限加 guild-visit
});

test('新版 PDF：檔案存在、11 頁、連結一致', () => {
  const buf = fs.readFileSync(path.join(WT, PDF_REL));
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buf.length > 250000, String(buf.length));
  const src = process.env.ORG_PDF_SRC;
  if (src && fs.existsSync(src)) {
    const h = (b) => crypto.createHash('sha256').update(b).digest('hex');
    assert.equal(h(buf), h(fs.readFileSync(src)));
  }
  assert.ok(ORG_JS.includes("const DOC_HREF = '" + DOC_HREF + "'"));
  assert.equal(decodeURIComponent(DOC_HREF.split('?')[0].slice(2)), PDF_REL);
  assert.match(ORG_JS, /115\/10\/12 版 · 11 頁/);
});

/* ---- 12/18 為倢：業務主管專區排版 ---- */
const ADZ_CSS = fs.readFileSync(path.join(WT, 'css/admin-zone.css'), 'utf8');
const BCT_CSS = fs.readFileSync(path.join(WT, 'css/biz-case-transfer.css'), 'utf8');
const cssRule = (sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = ADZ_CSS.match(new RegExp(esc + '\\s*\\{([^}]*)\\}'));
  return m ? m[1] : '';
};

test('業務主管專區：其他工具 4 張彩色卡改對稱 2×2（手機 1 欄），不再 3+1 落單', () => {
  const hub = doc.getElementById('page-biz-supervisor');
  const grid = doc.getElementById('bz-complaint-desk-card').parentElement;
  assert.equal(grid.parentElement, hub);
  assert.ok(grid.classList.contains('adz-quick--biz4'));
  assert.equal(grid.classList.contains('adz-quick--3'), false, '不能再套 1100px 以上 3 欄');
  const cards = Array.from(grid.children);
  assert.equal(cards.length, 4);
  assert.deepEqual(cards.map((c) => c.querySelector('strong').textContent), ['客訴處理專區', '處長代管案件移轉', '主管獎金專區', '會議計分中心']);
  for (const c of cards) {
    assert.ok(c.classList.contains('adz-hero--mid'));
    assert.match(c.querySelector('.apt-entry-arrow').textContent, /進入 →/);
  }
  assert.match(cssRule('#page-biz-supervisor .adz-quick.adz-quick--biz4'), /grid-template-columns:\s*1fr;/, '手機 1 欄');
  assert.match(ADZ_CSS, /@media \(min-width: 640px\) \{\s*#page-biz-supervisor \.adz-quick\.adz-quick--biz4 \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/, '平板起 2×2');
  assert.doesNotMatch(ADZ_CSS, /adz-quick--biz4[^{]*\{[^}]*repeat\(3/, '不能 3 欄');
  assert.match(cssRule('#page-biz-supervisor.adz-hub .adz-quick--biz4 > .adz-hero'), /height: 100%/, '同列等高');
  assert.match(cssRule('#page-biz-supervisor.adz-hub .adz-quick--biz4 > .adz-hero .apt-entry-arrow'), /white-space: nowrap/, '進入 → 不折行');
  assert.match(cssRule('#page-biz-supervisor.adz-hub .adz-quick--biz4 > .adz-hero .apt-entry-text strong'), /white-space: nowrap/, '標題不折行');
});

test('業務主管專區：下方 4 張白底卡改 adz-folds--biz4，避開 biz-case-transfer.css 的 3 欄規則', () => {
  const hub = doc.getElementById('page-biz-supervisor');
  const grid = doc.getElementById('bz-receipt-endorse-card').parentElement;
  assert.equal(grid.parentElement, hub);
  assert.ok(grid.classList.contains('adz-folds') && grid.classList.contains('adz-folds--biz4'));
  assert.equal(grid.classList.contains('adz-folds--two'), false);
  assert.equal(hub.querySelector('.adz-folds--two'), null, '專區內不再有 --two，biz-case-transfer.css 的 3 欄規則不會命中');
  assert.match(BCT_CSS, /#page-biz-supervisor \.adz-folds\.adz-folds--two \{ grid-template-columns: repeat\(3/, 'biz-case-transfer.css 原規則不動');
  assert.deepEqual(Array.from(grid.children).map((c) => c.id), ['bz-receipt-endorse-card', 'bz-coverage-card', 'bz-guide-exam-card', 'bz-toolbox-card']);
  for (const c of grid.children) assert.ok(c.querySelector('.af-chevron.adz-go'), '前往 → 按鈕');
  const sec = grid.previousElementSibling;
  assert.ok(sec.classList.contains('adz-sec') && sec.classList.contains('adz-sec--biz4'), '與彩色卡之間有小標分隔');
  assert.equal(sec.previousElementSibling, doc.getElementById('bz-complaint-desk-card').parentElement);
  assert.match(cssRule('#page-biz-supervisor .adz-folds.adz-folds--biz4'), /grid-template-columns:\s*1fr;/, '手機 1 欄');
  assert.match(ADZ_CSS, /@media \(min-width: 640px\) \{\s*#page-biz-supervisor \.adz-folds\.adz-folds--biz4 \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/, '平板起 2×2');
  assert.doesNotMatch(ADZ_CSS, /adz-folds--biz4[^{]*\{[^}]*repeat\(3/, '不能 3 欄');
  assert.match(cssRule('#page-biz-supervisor.adz-hub .adz-folds.adz-folds--biz4 > .adz-go-card'), /height: 100%/, '同列等高');
  assert.match(cssRule('#page-biz-supervisor.adz-hub .adz-folds.adz-folds--biz4 > .af-fold .af-summary-hint'), /grid-column: 1 \/ -1/);
  assert.match(cssRule('#page-biz-supervisor .adz-sec.adz-sec--biz4'), /margin-top: 1\.75rem/);
});

test('業務主管專區：#bao-doc 左標題說明＋右 PDF 卡、閱畢知悉滿版在下，接人力名冊；既有 id／class／data-* 全保留', () => {
  const d = doc.getElementById('bao-doc');
  assert.ok(d.classList.contains('bao-doc'));
  const head = d.querySelector(':scope > .bao-doc-head');
  assert.ok(head, '上方左右兩欄');
  const intro = head.querySelector(':scope > .bao-doc-intro');
  const link = head.querySelector(':scope > #bao-doc-link');
  assert.ok(intro && link);
  assert.equal(head.children.length, 2);
  assert.equal(head.firstElementChild, intro, '左：標題＋說明');
  assert.equal(head.lastElementChild, link, '右：PDF 卡');
  const anchor = intro.querySelector('#biz-admin-org-anchor');
  assert.ok(anchor && anchor.classList.contains('bao-title'));
  assert.equal(anchor.getAttribute('data-anchor'), 'biz-admin-org');
  assert.match(anchor.textContent, /👥 行政人力名冊/);
  assert.ok(intro.querySelector('.bao-lead'));
  assert.ok(link.classList.contains('ado2-doc') && link.classList.contains('bao-doc-link'));
  const ack = d.querySelector(':scope > .bao-ack[data-doc-ack="secretary-policy-1151012"]');
  assert.ok(ack, '閱畢知悉在卡片下方滿版');
  assert.equal(d.lastElementChild, ack);
  const roster = doc.getElementById('biz-admin-org');
  assert.equal(d.nextElementSibling, roster, '緊接人力名冊');
  assert.ok(roster.hasAttribute('data-org-hide-doc'));
  assert.match(ADZ_CSS, /@media \(min-width: 760px\) \{\s*#page-biz-supervisor \.bao-doc \.bao-doc-head \{ grid-template-columns: minmax\(0, 1fr\) minmax\(17rem, 22rem\);/);
  assert.match(cssRule('#page-biz-supervisor .bao-doc .bao-doc-head'), /grid-template-columns: 1fr;/, '手機 1 欄');
  const linkCss = cssRule('#page-biz-supervisor .bao-doc .bao-doc-link');
  assert.match(linkCss, /grid-column: auto/, '不吃 .ado2-doc 的 grid-column: 3（避免多出空欄）');
  assert.match(linkCss, /justify-self: stretch/);
  assert.match(cssRule('#page-biz-supervisor .bao-doc .bao-ack:empty'), /display: none/, '未載入時不留空白分隔線');
  assert.doesNotMatch(ADZ_CSS, /#page-biz-supervisor \.bao-doc \{ margin-top: 0\.5rem; \}/, '舊的過窄間距已移除');
});

/* ---- 行為 ---- */
function makeDom(opts) {
  const o = opts || {};
  const dom = new JSDOM('<!doctype html><section class="adz-org" id="admin-org"></section><div id="page-biz-supervisor"><section class="adz-org" id="biz-admin-org" data-org-hide-doc></section></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  const data = o.data || {
    title: '行政管理部｜測試',
    lead: [{ role: '協理', name: '甲' }],
    groups: [{ name: '北區', lead: '乙', people: [
      { status: '在職', name: '王小明', dept: '桃園', joined: '115年10月01日', office: '桃一處', deputy: '李', officeLocation: '桃園辦公室' },
      { status: '在職', name: '<img src=x onerror=alert(1)>', dept: '台北', joined: '115年01月', office: '北一處', deputy: '', officeLocation: '<script>alert(2)<\/script>' },
      { status: '在職', name: '陳大華', dept: '新北', joined: '114年05月', office: '新一處', deputy: '', extraKeep: 'K' }
    ] }],
    note: 'n'
  };
  w.skyfunAuth = {
    getToken: () => 'tok-test',
    rpc: async (name, args) => {
      calls.push([name, JSON.parse(JSON.stringify(args))]);
      if (name === 'admin_org_get') return { ok: true, data: JSON.parse(JSON.stringify(data)), updatedAt: '2026-12-17T00:00:00Z', canEdit: o.canEdit !== false };
      if (name === 'admin_org_user_save') return o.saveReply || { ok: true, updatedAt: '2026-12-17T01:00:00Z' };
      return null;
    }
  };
  w.confirm = () => true;
  w.eval(ORG_JS);
  return { w, calls };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 20));
const rowsOf = (root) => Array.from(root.querySelectorAll('tr[data-org-row]'));

test('兩邊都顯示「辦公室地點」欄與值；業務主管專區不重複附件；XSS 不執行', async () => {
  const { w } = makeDom();
  await wait(30);
  for (const id of ['admin-org', 'biz-admin-org']) {
    const root = w.document.getElementById(id);
    const ths = Array.from(root.querySelectorAll('th')).map((t) => t.textContent);
    assert.equal(ths[ths.length - 1], '辦公室地點', id);
    assert.match(root.textContent, /桃園辦公室/);
    assert.match(root.textContent, /未填/);
    assert.equal(root.querySelector('img'), null);
    assert.equal(root.querySelector('script'), null);
    assert.match(root.textContent, /<script>alert\(2\)<\/script>/);
  }
  assert.equal(w.document.querySelector('#admin-org .ado2-doc').getAttribute('href'), DOC_HREF);
  assert.equal(w.document.querySelector('#biz-admin-org .ado2-doc'), null);
});

test('業務主管專區點選人員 → 只在該邊出現表單，改辦公室地點並儲存，兩邊同步、其他欄位保留', async () => {
  const { w, calls } = makeDom();
  await wait(30);
  const biz = w.document.getElementById('biz-admin-org');
  const adm = w.document.getElementById('admin-org');
  const target = rowsOf(biz).find((r) => r.textContent.includes('陳大華'));
  target.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.ok(biz.querySelector('[data-org-form]'));
  assert.equal(adm.querySelector('[data-org-form]'), null);
  const inp = biz.querySelector('[data-org-form] [data-f="officeLocation"]');
  assert.ok(inp);
  inp.value = '  新北板橋辦公室 ';
  biz.querySelector('[data-org-act="save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await wait(30);
  const save = calls.find((c) => c[0] === 'admin_org_user_save');
  assert.ok(save);
  const people = save[1].p_data.groups[0].people;
  const p = people.find((x) => x.name === '陳大華');
  assert.equal(p.officeLocation, '新北板橋辦公室');
  assert.equal(p.office, '新一處');
  assert.equal(p.joined, '114年05月');
  assert.equal(people.find((x) => x.name === '王小明').officeLocation, '桃園辦公室');
  assert.equal(people.find((x) => x.name === '王小明').joined, '115年10月01日');
  assert.equal(save[1].p_updated_at, '2026-12-17T00:00:00Z');
  assert.equal(save[1].p_leave, null);
  assert.match(adm.textContent, /新北板橋辦公室/);
  assert.match(biz.textContent, /新北板橋辦公室/);
  assert.equal(biz.querySelector('[data-org-form]'), null);
});

test('行政專區編輯也能改；超過 40 字擋下；儲存失敗顯示原因', async () => {
  const ctx = makeDom({ saveReply: { ok: false, error: '組織圖剛被其他人改過，請重新整理後再改' } });
  await wait(30);
  const adm = ctx.w.document.getElementById('admin-org');
  rowsOf(adm)[0].dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true }));
  const inp = adm.querySelector('[data-f="officeLocation"]');
  assert.ok(inp);
  inp.value = '很'.repeat(41);
  adm.querySelector('[data-org-act="save"]').dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true }));
  await wait(20);
  assert.match(adm.textContent, /辦公室地點最多 40 字/);
  assert.equal(ctx.calls.filter((c) => c[0] === 'admin_org_user_save').length, 0);
  adm.querySelector('[data-f="officeLocation"]').value = '桃園二館';
  adm.querySelector('[data-org-act="save"]').dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true }));
  await wait(30);
  assert.match(adm.textContent, /組織圖剛被其他人改過/);
});

test('新增待補可填辦公室地點；沒有編輯權限時不能點選', async () => {
  const ctx = makeDom();
  await wait(30);
  const biz = ctx.w.document.getElementById('biz-admin-org');
  biz.querySelector('[data-org-act="add"]').dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true }));
  biz.querySelector('[data-f="office"]').value = '桃二處';
  biz.querySelector('[data-f="officeLocation"]').value = '桃園辦公室';
  biz.querySelector('[data-org-act="save"]').dispatchEvent(new ctx.w.MouseEvent('click', { bubbles: true }));
  await wait(30);
  const save = ctx.calls.find((c) => c[0] === 'admin_org_user_save');
  const added = save[1].p_data.groups[0].people.slice(-1)[0];
  assert.deepEqual([added.status, added.office, added.officeLocation], ['待補', '桃二處', '桃園辦公室']);

  const ro = makeDom({ canEdit: false });
  await wait(30);
  assert.equal(rowsOf(ro.w.document.getElementById('biz-admin-org')).length, 0);
  assert.match(ro.w.document.getElementById('biz-admin-org').textContent, /桃園辦公室/);
});

async function setStatusAndSave(w, root, rowText, status, leaveDate) {
  const tr = rowsOf(root).find((r) => r.textContent.includes(rowText));
  assert.ok(tr, rowText);
  tr.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const sel = root.querySelector('[data-org-form] [data-f="status"]');
  sel.value = status;
  sel.dispatchEvent(new w.Event('change', { bubbles: true }));
  if (leaveDate) root.querySelector('[data-org-form] [data-f="leaveDate"]').value = leaveDate;
  root.querySelector('[data-org-act="save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await wait(30);
}

test('連動：業務主管專區改離職 → 行政專區同步變離職（轉待補），反向亦同；兩邊立即重畫', async () => {
  const ctx = makeDom();
  await wait(30);
  const biz = ctx.w.document.getElementById('biz-admin-org');
  const adm = ctx.w.document.getElementById('admin-org');
  await setStatusAndSave(ctx.w, biz, '陳大華', '離職', '2026-12-17');
  const s1 = ctx.calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(s1.length, 1);
  assert.equal(s1[0][1].p_leave.name, '陳大華');
  assert.equal(s1[0][1].p_leave.date, '2026-12-17');
  for (const root of [biz, adm]) {
    assert.doesNotMatch(root.textContent, /陳大華/, root.id + ' 不能還看到舊資料');
    assert.match(root.querySelector('.ado2-stats').textContent, /待補 1 人/, root.id);
  }
  /* 反向：行政專區改離職 → 業務主管專區同步；第二次存檔要帶上次回傳的 updatedAt */
  await setStatusAndSave(ctx.w, adm, '王小明', '離職', '2026-12-18');
  const s2 = ctx.calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(s2.length, 2);
  assert.equal(s2[1][1].p_leave.name, '王小明');
  assert.equal(s2[1][1].p_updated_at, '2026-12-17T01:00:00Z');
  assert.equal(s2[1][1].p_data.groups[0].people.some((p) => p.name === '陳大華'), false, '第二次存檔不能把第一次的離職蓋回去');
  for (const root of [biz, adm]) {
    assert.doesNotMatch(root.textContent, /王小明|陳大華/, root.id);
    assert.match(root.querySelector('.ado2-stats').textContent, /待補 2 人/, root.id);
  }
});

test('連動：新增待補、刪除待補、改到職日在任一邊存檔後兩邊同步', async () => {
  const ctx = makeDom();
  await wait(30);
  const w = ctx.w;
  const biz = w.document.getElementById('biz-admin-org');
  const adm = w.document.getElementById('admin-org');
  /* 行政專區新增待補 */
  adm.querySelector('[data-org-act="add"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  adm.querySelector('[data-f="office"]').value = '竹一處';
  adm.querySelector('[data-org-act="save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await wait(30);
  for (const root of [biz, adm]) assert.match(root.textContent, /竹一處/, root.id);
  /* 業務主管專區刪除這個待補 */
  const tr = rowsOf(biz).find((r) => r.textContent.includes('竹一處'));
  tr.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  biz.querySelector('[data-org-act="delete"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await wait(30);
  for (const root of [biz, adm]) assert.doesNotMatch(root.textContent, /竹一處/, root.id);
  /* 業務主管專區改到職日 → 行政專區同步 */
  const tr2 = rowsOf(biz).find((r) => r.textContent.includes('王小明'));
  tr2.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  biz.querySelector('[data-f="joinedDate"]').value = '2026-11-02';
  biz.querySelector('[data-org-act="save"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await wait(30);
  for (const root of [biz, adm]) assert.match(root.textContent, /115年11月/, root.id);
  assert.equal(ctx.calls.filter((c) => c[0] === 'admin_org_user_save').length, 3);
});

test('切換專區重抓最新資料（reload）：別人改過的內容會出現；編輯中不打斷', async () => {
  const ctx = makeDom();
  await wait(30);
  const w = ctx.w;
  const before = ctx.calls.filter((c) => c[0] === 'admin_org_get').length;
  await w.AdminOrg.reload();
  assert.equal(ctx.calls.filter((c) => c[0] === 'admin_org_get').length, before + 1);
  const biz = w.document.getElementById('biz-admin-org');
  rowsOf(biz)[0].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await w.AdminOrg.reload();
  assert.equal(ctx.calls.filter((c) => c[0] === 'admin_org_get').length, before + 1, '編輯中不重抓');
  assert.ok(biz.querySelector('[data-org-form]'));
  assert.match(HTML, /pageName === 'administration' \|\| pageName === 'biz-supervisor'\) && window\.AdminOrg && typeof window\.AdminOrg\.reload === 'function'/);
});

/* ---- 閱畢知悉（js/doc-ack.js） ---- */
const ACK_JS = fs.readFileSync(path.join(WT, 'js/doc-ack.js'), 'utf8');
const SQL_DIR = process.env.ORG_SQL || path.join(WT, 'supabase/pending-doc-ack-20261217');
function makeAckDom(opts) {
  const o = opts || {};
  const dom = new JSDOM('<!doctype html><div id="page-administration"><section class="adz-org" id="admin-org"></section></div>' +
    '<div id="page-biz-supervisor"><section id="bao-doc"><a id="bao-doc-link"></a><div class="bao-ack" data-doc-ack="secretary-policy-1151012"></div></section>' +
    '<section class="adz-org" id="biz-admin-org" data-org-hide-doc></section></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  const users = o.users || [
    { id: 'u-me', name: '簡為倢', team: '桃一處', title: '營業處經理' },
    { id: 'u-b', name: '<img src=x onerror=alert(1)>', team: '北二處', title: '區協理' },
    { id: 'u-c', name: '王小明', team: '北一處', title: '營業區協理' },
    /* v1（已套用）名單還會帶行政與為倢指定排除的人；前端要自己篩掉 */
    { id: 'u-adm', name: '行政甲', team: '行政管理部', title: '行政專員' },
    { id: 'u-ex', name: '林呈錡', team: '北二處', title: '營業處經理' },
    { id: 'u-ex2', name: '許子緯', team: '', title: '儲備處經理' },
    { id: 'u-rsv', name: '儲備乙', team: '南一處', title: '儲備處經理' }
  ];
  let acks = (o.acks || [{ userId: 'u-b', name: 'B', team: '行政管理部', at: '2026-12-17T10:00:00Z' }, { userId: 'u-gone', name: '已離職', team: '', at: '2026-12-16T10:00:00Z' }]).slice();
  let mine = [];
  w.skyfunAuth = {
    getToken: () => (o.noLogin ? '' : 'tok-test'),
    getUser: () => ({ name: o.myName || '簡為倢', jobTitle: o.title == null ? '營業處經理' : o.title }),
    rpc: async (name, args) => {
      calls.push([name, JSON.parse(JSON.stringify(args))]);
      if (name === 'admin_org_get') return { ok: true, data: { title: 't', lead: [], groups: [{ name: 'g', lead: '', people: [{ status: '在職', name: '甲', dept: '桃園', joined: '', office: '桃一處', deputy: '' }] }] }, updatedAt: 'x', canEdit: true };
      if (name === 'toolbox_notice_ack_mine') return { ok: true, acks: mine.slice() };
      if (name === 'toolbox_notice_ack_set') {
        if (!mine.length) { mine.push({ id: args.p_notice_id, at: '2026-12-17T15:30:00Z' }); acks.push({ userId: 'u-me', name: '簡為倢', team: '桃一處', at: '2026-12-17T15:30:00Z' }); }
        return { ok: true, id: args.p_notice_id, at: mine[0].at };
      }
      if (name === 'toolbox_doc_ack_status') {
        if (o.statusMissing) { const e = new Error('Could not find the function public.toolbox_doc_ack_status(p_doc_id, p_token) in the schema cache'); e.code = 'PGRST202'; throw e; }
        const st = { ok: true, id: args.p_doc_id, me: o.me || 'u-me', users, acks: acks.slice() };
        if (typeof o.mustAck === 'boolean') st.mustAck = o.mustAck;
        return st;
      }
      return null;
    }
  };
  w.confirm = () => true;
  w.eval(ORG_JS);
  w.eval(ACK_JS);
  return { w, calls };
}
const ackBoxes = (w) => [w.document.querySelector('#admin-org [data-doc-ack]'), w.document.querySelector('#bao-doc [data-doc-ack]')];
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
function loadPage(w, i) {
  const img = w.document.querySelector('#dack-modal .dack-page[data-page="' + i + '"] img');
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 1100 });
  img.dispatchEvent(new w.Event('load'));
}
function scrollTo(w, top, opts) {
  const o = opts || {};
  const sc = w.document.querySelector('#dack-modal .dack-m-body');
  Object.defineProperty(sc, 'scrollHeight', { configurable: true, value: o.sh == null ? 16000 : o.sh });
  Object.defineProperty(sc, 'clientHeight', { configurable: true, value: o.ch == null ? 800 : o.ch });
  Object.defineProperty(sc, 'scrollTop', { configurable: true, value: top });
  sc.dispatchEvent(new w.Event('scroll'));
}
/* 打開閱讀視窗 → 11 頁載入 → 捲到底 → 勾選 → 送出 */
async function readAndAck(w, box) {
  click(w, box.querySelector('[data-dack-act="open"]'));
  await wait(10);
  for (let i = 1; i <= 11; i++) loadPage(w, i);
  scrollTo(w, 15200);
  const chk = w.document.querySelector('#dack-modal [data-dack-chk]');
  assert.equal(chk.disabled, false, '捲到底後要解鎖');
  chk.checked = true;
  chk.dispatchEvent(new w.Event('change', { bubbles: true }));
  click(w, w.document.querySelector('#dack-modal [data-dack-act="submit"]'));
  await wait(40);
}

test('閱畢知悉：兩處都顯示待確認、進度與未閱名單（只算應閱名單、排除離職者紀錄）、XSS', async () => {
  const { w } = makeAckDom();
  await wait(40);
  const boxes = ackBoxes(w);
  assert.ok(boxes[0] && boxes[1], '行政專區（管理辦法卡片下）與業務主管專區都有閱畢區');
  assert.equal(w.document.querySelector('#biz-admin-org [data-doc-ack]'), null, '業務主管專區名冊內不重複');
  for (const b of boxes) {
    assert.ok(b.querySelector('[data-dack-act="open"]'));
    assert.equal(b.querySelector('[data-dack-act="ack"]'), null, '不能直接按閱畢知悉');
    assert.equal(b.querySelector('input[type="checkbox"]'), null, '卡片上沒有可直接勾的框');
    assert.match(b.textContent, /需完整看完 11 頁才可勾選閱畢知悉/);
    assert.match(b.querySelector('.dack-progress').textContent, /已閱 1 \/ 4 人 · 尚有 3 人未閱畢知悉/);
    const unread = b.querySelector('.dack-list--unread').textContent;
    assert.match(unread, /尚未閱畢知悉（3 人）/);
    assert.match(unread, /簡為倢/);
    assert.match(unread, /王小明/);
    assert.equal(b.querySelector('.dack-list--unread').closest('details'), null, '未閱名單預設就看得到');
    assert.ok(b.querySelector('details.dack-list--read'));
    assert.doesNotMatch(b.textContent, /已離職/);
    assert.equal(b.querySelector('img'), null);
  }
});

test('閱畢知悉：在業務主管專區按下 → 只寫自己一次、兩處同步顯示已閱與人數；行政專區人力名冊重畫後仍在', async () => {
  const { w, calls } = makeAckDom();
  await wait(40);
  await readAndAck(w, ackBoxes(w)[1]);
  const sets = calls.filter((c) => c[0] === 'toolbox_notice_ack_set');
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0][1], { p_token: 'tok-test', p_notice_id: 'secretary-policy-1151012' });
  for (const b of ackBoxes(w)) {
    assert.match(b.textContent, /已於 2026\/12\/17 23:30 閱畢知悉/);
    assert.equal(b.querySelector('[data-dack-act="ack"]'), null, '不能重複按');
    assert.ok(b.querySelector('[data-dack-act="open"]'), '已閱者可再看一次');
    assert.match(b.querySelector('.dack-progress').textContent, /已閱 2 \/ 4 人 · 尚有 2 人未閱畢知悉/);
    assert.doesNotMatch(b.querySelector('.dack-list--unread').textContent, /簡為倢/);
  }
  /* 行政專區人力名冊重畫（例如存檔）後，閱畢區要補畫回來 */
  w.AdminOrg.render();
  assert.match(ackBoxes(w)[0].textContent, /已於 2026\/12\/17 23:30 閱畢知悉/);
  /* 行政專區那邊再按也不會重寫 */
  assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 1);
});

test('閱畢知悉：資料庫函式未套用時安全降級（按鈕照常、名單顯示待更新、不報錯）；未登入只提示', async () => {
  const { w, calls } = makeAckDom({ statusMissing: true });
  await wait(40);
  for (const b of ackBoxes(w)) {
    assert.match(b.textContent, /閱畢名單待資料庫更新（尚未套用）/);
    assert.equal(b.querySelector('.dack-progress'), null);
    assert.ok(b.querySelector('[data-dack-act="open"]'));
  }
  await readAndAck(w, ackBoxes(w)[0]);
  assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 1);
  for (const b of ackBoxes(w)) assert.match(b.textContent, /已於 2026\/12\/17 23:30 閱畢知悉/);

  const n = makeAckDom({ noLogin: true });
  await wait(30);
  for (const b of ackBoxes(n.w)) assert.match(b.textContent, /登入工具箱後即可閱讀並按「閱畢知悉」/);
  assert.equal(n.calls.filter((c) => c[0].startsWith('toolbox_')).length, 0);
});

test('閱畢知悉：summarize 只算應閱名單、同一人多筆只算一次；時間格式', () => {
  const { w } = makeAckDom();
  const s = w.DocAck.summarize({ users: [{ id: 'a', name: 'A', title: '營業處經理' }, { id: 'b', name: 'B', title: '區協理' }, { id: 'c', name: 'C', title: '業務經理' }, { id: 'f', name: '蘇崇瑋', title: '營業區協理' }, { id: 'd', name: 'D', title: '行政專員' }, { id: 'e', name: 'E', title: '總經理' }], acks: [{ userId: 'a', at: '2026-01-01T00:00:00Z' }, { userId: 'z', at: '2026-01-01T00:00:00Z' }, { userId: 'a', at: '2026-02-01T00:00:00Z' }] });
  assert.equal(s.total, 2);
  assert.equal(s.read.map((x) => x.name).join(','), 'A');
  assert.equal(s.unread.map((x) => x.name).join(','), 'B');
  assert.equal(w.DocAck._when('2026-12-17T16:05:00Z'), '2026/12/18 00:05');
  assert.equal(w.DocAck.DOC_ID, 'secretary-policy-1151012');
  assert.match(HTML, /<script src="\.\/js\/doc-ack\.js\?v=20261218-finmgr1"><\/script>/);
  assert.match(HTML, /pageName === 'administration' \|\| pageName === 'biz-supervisor'\) && window\.DocAck && typeof window\.DocAck\.reload === 'function'/);
  assert.ok(doc.querySelector('#bao-doc [data-doc-ack="secretary-policy-1151012"]'));
});

test('強制看完：未開視窗不能勾；視窗內未載入完或未捲到第 11 頁底端前勾選與送出都鎖住；捲到底才解鎖', async () => {
  const { w, calls } = makeAckDom();
  await wait(40);
  const box = ackBoxes(w)[1];
  /* 未開視窗：直接呼叫寫入也不會送 */
  await w.DocAck._ack();
  assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 0);
  click(w, box.querySelector('[data-dack-act="open"]'));
  await wait(10);
  const m = w.document.getElementById('dack-modal');
  assert.ok(m, '站內閱讀視窗');
  assert.equal(m.querySelector('iframe'), null, '不用 PDF iframe');
  const imgs = m.querySelectorAll('.dack-page img');
  assert.equal(imgs.length, 11);
  assert.match(imgs[0].getAttribute('src'), /^\.\/docs\/admin\/secretary-policy-1151012-pages\/page-01\.webp\?v=/);
  assert.match(imgs[10].getAttribute('src'), /page-11\.webp/);
  assert.match(m.querySelector('.dack-page').getAttribute('style'), /aspect-ratio:1100 \/ 1424/);
  assert.match(m.querySelector('.dack-m-pdf').getAttribute('href'), /\.pdf\?v=20261217-11p$/);
  const chk = () => m.querySelector('[data-dack-chk]');
  const sub = () => m.querySelector('[data-dack-act="submit"]');
  assert.equal(chk().disabled, true);
  assert.equal(sub().disabled, true);
  assert.match(m.textContent, /目前看到第 1 \/ 11 頁/);
  /* 圖片都還沒載入：高度為 0 或已在底端都不能解鎖 */
  scrollTo(w, 0, { sh: 0, ch: 0 });
  assert.equal(chk().disabled, true, '高度 0 不能誤判到底');
  scrollTo(w, 15200);
  assert.equal(chk().disabled, true, '圖片沒載入不能解鎖');
  assert.match(m.textContent, /載入完成並捲動至第 11 頁最底端後解鎖/);
  /* 載入 1～10 頁 + 在底端：仍鎖 */
  for (let i = 1; i <= 10; i++) loadPage(w, i);
  scrollTo(w, 15200);
  assert.equal(chk().disabled, true, '第 11 頁沒載入不能解鎖');
  /* 第 11 頁載入但只捲到中間 */
  scrollTo(w, 7000);
  loadPage(w, 11);
  assert.equal(chk().disabled, true, '沒捲到底不能解鎖');
  assert.match(m.textContent, /請捲動至第 11 頁最底端後解鎖/);
  assert.match(m.querySelector('[data-dack-progress]').textContent, /目前看到第 6 \/ 11 頁/);
  /* 內容比視窗矮（例如圖片高度還不對）不能算到底 */
  scrollTo(w, 0, { sh: 700, ch: 800 });
  assert.equal(chk().disabled, true);
  /* 捲到第 11 頁底端 → 解鎖勾選，但未勾送出仍鎖 */
  scrollTo(w, 15200);
  assert.equal(chk().disabled, false);
  assert.equal(sub().disabled, true, '未勾選不能送出');
  assert.match(m.querySelector('[data-dack-progress]').textContent, /第 11 \/ 11 頁 · 已看完/);
  await w.DocAck._ack();
  assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 0, '沒勾不能寫入');
  /* 往回捲也維持解鎖 */
  scrollTo(w, 100);
  assert.equal(chk().disabled, false);
  chk().checked = true;
  chk().dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(sub().disabled, false);
  click(w, sub());
  await wait(40);
  assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 1);
  assert.match(m.querySelector('[data-dack-foot]').textContent, /已於 2026\/12\/17 23:30 閱畢知悉/);
  for (const b of ackBoxes(w)) assert.match(b.textContent, /已於 2026\/12\/17 23:30 閱畢知悉/);
  click(w, m.querySelector('[data-dack-act="close"]'));
  assert.equal(w.document.getElementById('dack-modal'), null);
  assert.equal(w.document.documentElement.classList.contains('dack-lock'), false);
});

test('強制看完：關掉重開要重新看到底；已閱者可直接重看、不需再勾', async () => {
  const { w, calls } = makeAckDom();
  await wait(40);
  const box = ackBoxes(w)[0];
  click(w, box.querySelector('[data-dack-act="open"]'));
  await wait(10);
  for (let i = 1; i <= 11; i++) loadPage(w, i);
  scrollTo(w, 15200);
  assert.equal(w.document.querySelector('#dack-modal [data-dack-chk]').disabled, false);
  w.DocAck.close();
  click(w, box.querySelector('[data-dack-act="open"]'));
  await wait(10);
  assert.equal(w.document.querySelector('#dack-modal [data-dack-chk]').disabled, true, '重開要重新看');
  w.DocAck.close();
  await readAndAck(w, box);
  w.DocAck.close();
  click(w, ackBoxes(w)[1].querySelector('[data-dack-act="open"]'));
  await wait(10);
  const m = w.document.getElementById('dack-modal');
  assert.ok(m.querySelectorAll('.dack-page img').length === 11);
  assert.equal(m.querySelector('[data-dack-chk]'), null, '已閱者不需再勾');
  assert.match(m.querySelector('[data-dack-foot]').textContent, /已於 2026\/12\/17 23:30 閱畢知悉/);
  assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 1);
});

test('頁面圖檔：11 張 WebP、大小合理、放在受登入保護的 /docs 底下', () => {
  const dir = path.join(WT, 'docs/admin/secretary-policy-1151012-pages');
  const files = fs.readdirSync(dir).filter((f) => /\.webp$/.test(f)).sort();
  assert.deepEqual(files.join(','), Array.from({ length: 11 }, (_, i) => 'page-' + String(i + 1).padStart(2, '0') + '.webp').join(','));
  let total = 0;
  for (const f of files) {
    const b = fs.readFileSync(path.join(dir, f));
    assert.equal(b.subarray(0, 4).toString(), 'RIFF', f);
    assert.equal(b.subarray(8, 12).toString(), 'WEBP', f);
    assert.ok(b.length > 20000 && b.length < 300000, f + ' ' + b.length);
    total += b.length;
  }
  assert.ok(total < 2 * 1024 * 1024, String(total));
  assert.doesNotMatch(ACK_JS, /<iframe/);
});

test('閱畢知悉 SQL（未套用）：只新增唯讀函式、沿用既有表、應閱名單規則與權限', () => {
  const A = fs.readFileSync(path.join(SQL_DIR, 'apply.sql'), 'utf8');
  const R = fs.readFileSync(path.join(SQL_DIR, 'rollback.sql'), 'utf8');
  assert.ok(fs.existsSync(path.join(SQL_DIR, 'README.md')));
  const code = A.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  assert.doesNotMatch(code, /\b(create|alter|drop|truncate)\s+table\b/i);
  assert.doesNotMatch(code, /\b(insert|update|delete)\b/i);
  assert.match(code, /create or replace function public\.toolbox_doc_ack_audience\(\)/);
  assert.match(code, /create or replace function public\.toolbox_doc_ack_status\(p_token text, p_doc_id text\)/);
  assert.match(code, /a\.status = 'active'/);
  assert.match(code, /toolbox_real_name_ok/);
  assert.match(code, /<> '工讀生'/);
  /* v2：應閱名單只限處經理、區協理（精確職稱）；可看名單沿用 v1 的行政／業務主管專區規則 */
  const aud = code.match(/create or replace function public\.toolbox_doc_ack_audience\(\)[\s\S]*?\$function\$;/)[0];
  assert.match(aud, /in \('營業處經理', '處經理', '儲備處經理', '營業區協理', '區協理'\)/);
  assert.match(aud, /not in \('陳美睿', '蘇崇瑋', '許子緯', '張孟緹', '邱奕澤', '林呈錡'\)/);
  assert.doesNotMatch(aud, /行政管理部|總經理室|like '%行政%'|儲備營業處經理/);
  /* 前端與 SQL 排除名單完全一致 */
  const jsEx = ACK_JS.match(/var EXCLUDE_NAMES = \[([^\]]*)\]/)[1].replace(/\s/g, '');
  const sqlEx = aud.match(/not in \(([^)]*)\)/)[1].replace(/\s/g, '');
  assert.equal(jsEx, sqlEx);
  const jsT = ACK_JS.match(/var AUDIENCE_TITLES = \[([^\]]*)\]/)[1].replace(/\s/g, '');
  assert.equal(jsT, aud.match(/job_title, ''\)\) in \(([^)]*)\)/)[1].replace(/\s/g, ''));
  const viewer = code.match(/create or replace function public\.toolbox_doc_ack_viewer\(p_uid uuid\)[\s\S]*?\$function\$;/)[0];
  assert.match(viewer, /'行政管理部', '總經理室'/);
  assert.match(viewer, /'營業處經理', '處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理'/);
  assert.match(viewer, /<> '工讀生'/);
  assert.match(code, /if not public\.toolbox_doc_ack_viewer\(v_uid\) then/);
  assert.match(code, /'mustAck', exists \(select 1 from public\.toolbox_doc_ack_audience\(\) u where u\.id = v_uid\)/);
  assert.match(code, /revoke all on function public\.toolbox_doc_ack_audience\(\) from public, anon, authenticated/);
  assert.match(code, /revoke all on function public\.toolbox_doc_ack_viewer\(uuid\) from public, anon, authenticated/);
  assert.match(code, /v_id not in \('secretary-policy-1151012'\)/);
  assert.match(code, /from public\.toolbox_notice_ack k\s+where k\.notice_id = v_id/);
  assert.match(code, /admin_qa_user_id\(p_token\)/);
  const rcode = R.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  /* rollback.sql：回到 v1（已套用版本）並 drop v2 的 viewer；rollback-all.sql：三個函式全撤 */
  assert.match(rcode, /'營業處經理', '儲備處經理', '儲備營業處經理', '營業區協理', '區協理'/);
  assert.match(rcode, /drop function if exists public\.toolbox_doc_ack_viewer\(uuid\)/);
  assert.doesNotMatch(rcode, /\b(create|alter|drop|truncate)\s+table\b/i);
  assert.doesNotMatch(rcode, /\b(insert|update|delete)\b/i);
  const RA = fs.readFileSync(path.join(SQL_DIR, 'rollback-all.sql'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
  assert.match(RA, /drop function if exists public\.toolbox_doc_ack_status\(text, text\)/);
  assert.match(RA, /drop function if exists public\.toolbox_doc_ack_viewer\(uuid\)/);
  assert.match(RA, /drop function if exists public\.toolbox_doc_ack_audience\(\)/);
  assert.doesNotMatch(RA, /\btable\b/i);
  assert.doesNotMatch(A + R, /lockdown-legacy-secret/);
});

test('資料來源不變：只呼叫 admin_org_get／admin_org_user_save／admin_org_biz_save_proxy_office，沒有混入顧關表', () => {
  const rpcs = Array.from(ORG_JS.matchAll(/rpc\('([a-z_]+)'/g)).map((m) => m[1]);
  /* T-268：人力明細改讀唯讀 admin_points_view（只取 staff） */
  /* T-268 v2：職稱人工指定（讀 admin_org_staff_title_list、寫 admin_org_staff_title_set） */
  assert.deepEqual([...new Set(rpcs)].sort(), ['admin_org_biz_save_proxy_office', 'admin_org_get', 'admin_org_staff_title_list', 'admin_org_staff_title_set', 'admin_org_user_save', 'admin_points_view']);
  assert.equal(/1bWcgE1Fm_W2BKLqbwvhmEmQId5vJ1FWvMwZMb1QrqD4|顧關表|crm-complaints/.test(ORG_JS), false);
  assert.equal(fs.existsSync(path.join(WT, 'supabase/pending-staff-office-location-20261217')), false, '不需改資料庫 SQL');
});


test('應閱＝處經理、儲備處經理、區協理，排除指定 6 人：行政與被排除者不計入分母與名單', async () => {
  const { w } = makeAckDom();
  await wait(40);
  for (const b of ackBoxes(w)) {
    assert.match(b.querySelector('.dack-progress').textContent, /已閱 1 \/ 4 人 · 尚有 3 人未閱畢知悉/);
    assert.match(b.querySelector('.dack-list--unread').textContent, /儲備乙/, '儲備處經理納入');
    assert.doesNotMatch(b.textContent, /行政甲|林呈錡|許子緯/);
    assert.match(b.textContent, /應閱：處經理、儲備處經理、區協理（在職，已排除指定名單）/);
  }
  assert.equal(w.DocAck.EXCLUDE_NAMES.join(','), '陳美睿,蘇崇瑋,許子緯,張孟緹,邱奕澤,林呈錡');
  assert.equal(w.DocAck.mustAck(), true);
});

test('非應閱者（行政同仁）：不顯示待確認、不強制勾選，但可閱讀、可另開 PDF、可看名單', async () => {
  const { w, calls } = makeAckDom({ me: 'u-adm', myName: '行政甲', title: '行政專員' });
  await wait(40);
  assert.equal(w.DocAck.mustAck(), false);
  for (const b of ackBoxes(w)) {
    assert.doesNotMatch(b.textContent, /待確認/);
    assert.match(b.textContent, /不在本次應閱名單/);
    assert.ok(b.querySelector('[data-dack-act="open"]'), '可以開啟閱讀');
    assert.equal(b.querySelector('[data-dack-act="open"]').disabled, false);
    assert.match(b.querySelector('.dack-progress').textContent, /已閱 1 \/ 4 人/);
    assert.match(b.querySelector('.dack-list--unread').textContent, /王小明/);
  }
  click(w, ackBoxes(w)[0].querySelector('[data-dack-act="open"]'));
  await wait(10);
  const m = w.document.getElementById('dack-modal');
  assert.ok(m, '閱讀視窗打開');
  assert.ok(m.querySelector('.dack-m-pdf'), '可另開完整 PDF');
  assert.equal(m.querySelectorAll('.dack-page').length, 11);
  assert.equal(m.querySelector('[data-dack-chk]'), null, '沒有勾選框');
  assert.equal(m.querySelector('[data-dack-act="submit"]'), null, '沒有送出鈕');
  assert.match(m.querySelector('[data-dack-foot]').textContent, /不需勾選閱畢知悉/);
  for (let i = 1; i <= 11; i++) loadPage(w, i);
  scrollTo(w, 15200);
  assert.equal(m.querySelector('[data-dack-chk]'), null, '看到底也不出現勾選');
  await w.DocAck._ack();
  assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 0, '不寫入閱畢紀錄');
  click(w, m.querySelector('[data-dack-act="close"]'));
  assert.equal(w.document.getElementById('dack-modal'), null);
});

test('資料庫 v2 的 mustAck 為準；名單函式未套用時用登入職稱判斷', async () => {
  let r = makeAckDom({ mustAck: false });
  await wait(40);
  assert.equal(r.w.DocAck.mustAck(), false);
  assert.doesNotMatch(ackBoxes(r.w)[1].textContent, /待確認/);
  r = makeAckDom({ me: 'u-adm', mustAck: true, title: '行政專員' });
  await wait(40);
  assert.equal(r.w.DocAck.mustAck(), true);
  assert.match(ackBoxes(r.w)[1].textContent, /⚠️ 待確認/);
  for (const [title, want] of [['營業處經理', true], ['區協理', true], ['營業區協理', true], ['處經理', true], ['儲備處經理', true], ['行政專員', false], ['總經理', false]]) {
    const x = makeAckDom({ statusMissing: true, title });
    await wait(40);
    assert.equal(x.w.DocAck.mustAck(), want, title);
    assert.equal(/待確認/.test(ackBoxes(x.w)[0].textContent), want, title + ' 待確認顯示');
  }
});


test('被排除者（例：林呈錡 營業處經理、陳美睿）：不出現待確認與勾選框，但可閱讀與看名單', async () => {
  for (const o of [{ me: 'u-ex', myName: '林呈錡', title: '營業處經理' }, { statusMissing: true, myName: '陳美睿', title: '營業處經理' }]) {
    const { w, calls } = makeAckDom(o);
    await wait(40);
    assert.equal(w.DocAck.mustAck(), false, o.myName);
    for (const b of ackBoxes(w)) {
      assert.doesNotMatch(b.textContent, /待確認/);
      assert.ok(b.querySelector('[data-dack-act="open"]'));
    }
    if (!o.statusMissing) assert.ok(ackBoxes(w)[0].querySelector('.dack-list--unread'), '可看名單');
    click(w, ackBoxes(w)[1].querySelector('[data-dack-act="open"]'));
    await wait(10);
    const m = w.document.getElementById('dack-modal');
    assert.ok(m.querySelector('.dack-m-pdf'));
    assert.equal(m.querySelector('[data-dack-chk]'), null);
    await w.DocAck._ack();
    assert.equal(calls.filter((c) => c[0] === 'toolbox_notice_ack_set').length, 0);
  }
});
