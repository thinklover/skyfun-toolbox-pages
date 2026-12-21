/* 財會專區：同地址自動合併與補新增類別單元測試（2026-12-19）
 * 執行：JSDOM_PATH=... node --test test/fin-addr-auto-merge.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');

const mergeApi = require(path.join(ROOT, 'js/fin-addr-merge.js'));
const MERGE_JS = fs.readFileSync(path.join(ROOT, 'js/fin-addr-merge.js'), 'utf8');
const FIN_JS = fs.readFileSync(path.join(ROOT, 'js/fin-report.js'), 'utf8');
const ADMIN_HTML = fs.readFileSync(path.join(ROOT, 'admin/fin-report-dashboard.html'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('index.html 與 admin/fin-report-dashboard.html 皆載入 fin-addr-merge.js，且不引入 T-160 強制先輸地址再複選', () => {
  assert.ok(INDEX_HTML.includes('js/fin-addr-merge.js?v=20261220-am3'));
  assert.ok(ADMIN_HTML.includes('../js/fin-addr-merge.js?v=20261219-am2'));
  assert.ok(!FIN_JS.includes('fin_report_submit_batch'), '前台維持原單筆填單，不混入 T-160 多筆複選流程');
  assert.ok(!INDEX_HTML.includes('id="fin-addr-search"'), '前台不殘留 T-160 地址搜尋區塊');
  assert.ok(!INDEX_HTML.includes('id="fin-multi-bar"'), '前台不殘留 T-160 複選列');
});

test('地址標準化：去空白、臺→台、全形轉半形、小寫統一', () => {
  const a = mergeApi.finAddrNorm('臺北市　信義區松仁路 １００ 號 3F');
  const b = mergeApi.finAddrNorm('台北市信義區松仁路100號3f');
  assert.equal(a, b);
  assert.equal(a, '台北市信義區松仁路100號3f');
  assert.equal(mergeApi.finAddrNorm('   '), '');
});

test('groupFinanceRows：同地址 3 類未結案（待處理／處理中／已退回）合併成 1 群組；已結案不混併；無地址與商辦部不誤併', () => {
  const rows = [
    { id: 103, status: 'rejected', issueType: '止付通知', payload: { address: '臺北市中正區忠孝西路 １ 號', stopCategory: '退租止付' } },
    { id: 102, status: 'processing', issueType: '社宅租金及款項處理', payload: { address: '台北市中正區忠孝西路1號', payItem: '溢繳租金/重複付款退款申請' } },
    { id: 101, status: 'submitted', issueType: '社宅包租金流相關(進件、解約或資料異動)', payload: { address: '台北市 中正區 忠孝西路1號', pkgItem: '新媒合' } },
    { id: 100, status: 'closed', issueType: '社宅包租金流相關(進件、解約或資料異動)', payload: { address: '台北市中正區忠孝西路1號', pkgItem: '新媒合' } },
    { id: 99, status: 'submitted', issueType: '社宅催收管理相關問題', payload: { address: '' } },
    { id: 98, status: 'submitted', issueType: '金流明細表調閱申請', payload: { address: '   ' } },
    { id: 97, status: 'submitted', issueType: '商辦部', payload: { address: '台北市中正區忠孝西路1號' } },
    { id: 96, status: 'submitted', issueType: '一般宅金流相關(進件、解約)', payload: { address: '桃園市桃園區中正路50號' } },
  ];
  const entries = mergeApi.groupFinanceRows(rows);
  assert.equal(entries.length, 6);
  assert.equal(entries[0].kind, 'group');
  assert.equal(entries[0].rows.map((r) => r.id).join(','), '103,102,101');
  assert.equal(entries[1].kind, 'single');
  assert.equal(entries[1].row.id, 100, '已結案不與未結案合併');
  assert.equal(entries[2].kind, 'single');
  assert.equal(entries[2].row.id, 99, '無地址不誤併');
  assert.equal(entries[3].kind, 'single');
  assert.equal(entries[3].row.id, 98, '無地址不誤併');
  assert.equal(entries[4].kind, 'single');
  assert.equal(entries[4].row.id, 97, '商辦部不混併');
  assert.equal(entries[5].kind, 'single');
  assert.equal(entries[5].row.id, 96, '單筆未結案維持單列');
});

test('findSameTypeOpen：防同地址同類別未結案重複、放行不同類別、已結案後放行同類別', () => {
  const rows = [
    { id: 1, status: 'submitted', issueType: '社宅包租金流相關(進件、解約或資料異動)', payload: { address: '桃園市中正路10號', pkgItem: '新媒合' } },
    { id: 2, status: 'closed', issueType: '止付通知', payload: { address: '桃園市中正路10號', stopCategory: '退租止付' } },
  ];
  assert.ok(mergeApi.findSameTypeOpen(rows, '桃園市 中正路 １０ 號', '社宅包租金流相關(進件、解約或資料異動)', '新媒合'));
  assert.equal(mergeApi.findSameTypeOpen(rows, '桃園市中正路10號', '社宅租金及款項處理', '溢繳租金/重複付款退款申請'), null, '不同類別放行');
  assert.equal(mergeApi.findSameTypeOpen(rows, '桃園市中正路10號', '社宅包租金流相關(進件、解約或資料異動)', '續約'), null, '不同細項放行');
  assert.equal(mergeApi.findSameTypeOpen(rows, '桃園市中正路10號', '止付通知', '退租止付'), null, '已結案後同類別放行');
});

test('財會後台 DOM：A/B/C 合併為單一地址群組卡片，預設折疊；點 A 顯示 A 明細、點 B 切換 B 明細、再點 B 收合；已結案獨立列', async () => {
  const sampleRows = [
    {
      id: 201, createdAt: '2026-12-19T02:00:00Z', status: 'submitted',
      issueType: '社宅包租金流相關(進件、解約或資料異動)', userName: '小美', fullName: '王小美', office: '桃一處',
      payload: { address: '桃園市桃園區新埔三街88號', pkgItem: '新媒合', landlord: '陳房東', tenant: '林房客' },
      files: [], lineRecipients: 2, lineError: ''
    },
    {
      id: 202, createdAt: '2026-12-19T03:00:00Z', status: 'processing',
      issueType: '社宅租金及款項處理', userName: '小美', fullName: '王小美', office: '桃一處',
      payload: { address: '桃園市 桃園區 新埔三街 ８８ 號', payItem: '溢繳租金/重複付款退款申請', amount: '5000', reason: '多匯' },
      files: [], lineRecipients: 2, lineError: ''
    },
    {
      id: 203, createdAt: '2026-12-19T04:00:00Z', status: 'rejected', rejectReason: '缺存摺封面',
      issueType: '止付通知', userName: '小美', fullName: '王小美', office: '桃一處',
      payload: { address: '桃園市桃園區新埔三街88號', stopCategory: '提前解約' },
      files: [], lineRecipients: 1, lineError: ''
    },
    {
      id: 190, createdAt: '2026-12-10T01:00:00Z', status: 'closed',
      issueType: '社宅包租金流相關(進件、解約或資料異動)', userName: '小美', fullName: '王小美', office: '桃一處',
      payload: { address: '桃園市桃園區新埔三街88號', pkgItem: '續約' },
      files: [], lineRecipients: 2, lineError: ''
    },
    {
      id: 191, createdAt: '2026-12-19T01:00:00Z', status: 'submitted',
      issueType: '金流明細表調閱申請', userName: '小美', fullName: '王小美', office: '桃一處',
      payload: { address: '' },
      files: [], lineRecipients: 1, lineError: ''
    }
  ];

  const stripped = ADMIN_HTML
    .replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/g, '')
    .replace(/<link[^>]+>/g, '');
  const scriptMatch = stripped.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'admin inline script exists');
  const htmlNoScript = stripped.replace(/<script>[\s\S]*?<\/script>/, '');

  const dom = new JSDOM(htmlNoScript, { url: 'https://toolbox.test/admin/fin-report-dashboard.html', runScripts: 'outside-only' });
  const w = dom.window;
  w.SKYFUN_SUPABASE = { url: 'https://mock.supabase.co', anonKey: 'anon' };
  w.localStorage.setItem('skyfun-toolbox-auth-supabase-v1', JSON.stringify({ supabaseToken: 'TOK' }));
  w.supabase = {
    createClient: () => ({
      rpc: async (name) => {
        if (name === 'fin_report_bo_gate_view') return { data: { ok: true, name: '財務人員', readOnly: false }, error: null };
        if (name === 'fin_report_bo_list') return { data: { ok: true, rows: sampleRows, readOnly: false }, error: null };
        if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
        return { data: { ok: true }, error: null };
      }
    })
  };
  w.eval(MERGE_JS);
  w.eval(scriptMatch[1]);
  await new Promise((r) => setTimeout(r, 80));

  const doc = w.document;
  const groupRows = doc.querySelectorAll('#rows tr.addr-group-row');
  const singleRows = doc.querySelectorAll('#rows tr[data-fin-single-row]');
  assert.equal(groupRows.length, 1, '3 筆未結案同地址合併為 1 張群組卡');
  assert.equal(singleRows.length, 2, '已結案 #190 與無地址 #191 各自獨立成列');

  const tabs = groupRows[0].querySelectorAll('[data-fin-grp-pick]');
  assert.equal(tabs.length, 3, '顯示 A/B/C 三個類別按鈕');
  assert.equal(groupRows[0].querySelector('.addr-group-detail'), null, '預設不展開明細');

  doc.querySelector('[data-fin-grp-id="201"]').click();
  let detail = doc.querySelector('.addr-group-detail');
  assert.ok(detail, '點 A 後展開明細');
  assert.equal(detail.getAttribute('data-fin-grp-active'), '201');
  assert.match(detail.textContent, /陳房東/);
  assert.ok(detail.querySelector('[data-fin-delete="201"]'), '含該筆操作按鈕');

  doc.querySelector('[data-fin-grp-id="202"]').click();
  detail = doc.querySelector('.addr-group-detail');
  assert.ok(detail);
  assert.equal(detail.getAttribute('data-fin-grp-active'), '202');
  assert.match(detail.textContent, /多匯/);
  assert.doesNotMatch(detail.textContent, /陳房東/);

  doc.querySelector('[data-fin-grp-id="202"]').click();
  assert.equal(doc.querySelector('.addr-group-detail'), null, '再點一次收合明細');
});

test('行政端前台：待處理／已補件／處理中／已退回（含本營業處 viaOffice）可新增案件類別；已結案、無地址不可，已結案也不顯示修改鈕', () => {
  const dom = new JSDOM('<!doctype html><body>' +
    '<div id="page-finance">' +
      '<form id="fin-form">' +
        '<input id="fin-full-name" value="王小美">' +
        '<select id="fin-office"><option value="">請選</option><option value="桃一處">桃一處</option><option value="其他">其他</option></select>' +
        '<div id="fin-office-other-wrap" hidden><input id="fin-office-other" value=""></div>' +
        '<input id="fin-address" value="">' +
        '<input id="fin-landlord" value="">' +
        '<input id="fin-tenant" value="">' +
        '<p id="fin-form-msg"></p>' +
      '</form>' +
      '<div id="fin-detail-list"></div>' +
    '</div>' +
  '</body>', { url: 'https://toolbox.test/', runScripts: 'outside-only' });
  const w = dom.window;
  w.skyfunAuth = {
    getToken: () => 'TOK',
    getUser: () => ({ id: 'U1', name: '王小美', team: '桃一處' }),
    rpc: async () => ({ ok: true, rows: [] })
  };
  w.eval(MERGE_JS);
  w.eval(FIN_JS);
  const T = w.FinReport._addrMergeTest;
  assert.ok(T, '暴露測試介面');

  const base = { issueType: '社宅包租金流相關(進件、解約或資料異動)', userName: '王小美', fullName: '王小美', office: '桃一處',
    address: '桃園市桃園區新埔三街88號', payload: { address: '桃園市桃園區新埔三街88號', landlord: '陳房東', tenant: '林房客' } };
  const rSub = Object.assign({ id: 1, status: 'submitted' }, base);
  const rResub = Object.assign({ id: 2, status: 'resubmitted' }, base);
  const rProc = Object.assign({ id: 3, status: 'processing' }, base);
  const rRej = Object.assign({ id: 4, status: 'rejected', rejectReason: '補檔' }, base);
  const rClosed = Object.assign({ id: 5, status: 'closed' }, base);
  const rReadOnly = Object.assign({ id: 6, status: 'submitted', viaOffice: true }, base);
  const rNoAddr = { id: 7, status: 'submitted', issueType: '金流明細表調閱申請', address: '', payload: { address: '' } };

  assert.equal(T.canAddCategory(rSub), true, '待處理可新增類別');
  assert.equal(T.canAddCategory(rResub), true, '已補件可新增類別');
  assert.equal(T.canAddCategory(rProc), true, '處理中可新增類別');
  assert.equal(T.canAddCategory(rRej), true, '已退回可新增類別');
  assert.equal(T.canAddCategory(rClosed), false, '已結案嚴禁新增類別');
  assert.equal(T.canAddCategory(rReadOnly), true, '12/20 起：本營業處（viaOffice）未結案案件也可新增類別');
  assert.equal(T.canAddCategory(rNoAddr), false, '無地址不出現新增類別');

  const closedHtml = T.renderCaseList([rClosed]);
  assert.doesNotMatch(closedHtml, /data-fin-act="add-category"/);
  assert.doesNotMatch(closedHtml, /data-fin-act="edit-rejected"/);
});

/* ===== 2026-12-20 明細內就地「＋ 新增案件類別」 ===== */

const ADDR = '桃園市桃園區新埔三街88號';
const BASE_ROW = {
  issueType: '社宅包租金流相關(進件、解約或資料異動)', userName: '同事阿明', fullName: '林阿明', office: '桃一處',
  address: ADDR, payload: { address: ADDR, landlord: '陳房東', tenant: '林房客', pkgItem: '新媒合' }
};

function cardHtml(type, id) {
  return '<div class="fin-issue-card" data-fin-card="' + type + '">' +
    '<label class="fin-issue-head" for="' + id + '"><input type="radio" name="fin-issue" id="' + id + '" value="' + type + '"> ' + type + '</label>' +
    '<div class="fin-issue-body">' +
      '<div class="hr-field"><span class="hr-label">項目</span>' +
        '<label class="hr-radio"><input type="radio" name="fin-stop-category" value="退租止付"> 退租止付</label>' +
      '</div>' +
    '</div>' +
  '</div>';
}

function bootAddCat(opts) {
  const o = opts || {};
  const rpcCalls = [];
  const dom = new JSDOM('<!doctype html><body>' +
    '<div id="page-finance">' +
      '<section class="fin-block--dash"><div id="fin-gauges"></div>' +
        '<div class="fin-detail" id="fin-detail"><h4 id="fin-detail-title"></h4><div id="fin-detail-list"></div></div>' +
      '</section>' +
      '<form id="fin-form" class="hr-form fin-home-form">' +
        '<div id="fin-shared-hold" hidden><div id="fin-shared-block">' +
          '<input id="fin-full-name" value="">' +
          '<select id="fin-office"><option value="">請選</option><option value="桃一處">桃一處</option><option value="北一處">北一處</option><option value="其他">其他</option></select>' +
          '<div id="fin-office-other-wrap" hidden><input id="fin-office-other" value=""></div>' +
          '<input id="fin-address" value="">' +
          '<input id="fin-landlord" value="">' +
          '<input id="fin-tenant" value="">' +
        '</div></div>' +
        '<div class="fin-issue-stack">' +
          cardHtml('社宅包租金流相關(進件、解約或資料異動)', 'fin-issue-pkg') +
          cardHtml('止付通知', 'fin-issue-stop') +
          cardHtml('社宅租金及款項處理', 'fin-issue-pay') +
          cardHtml('社宅催收管理相關問題', 'fin-issue-collect') +
          cardHtml('金流明細表調閱申請', 'fin-issue-supp') +
          cardHtml('一般宅金流相關(進件、解約)', 'fin-issue-gen') +
        '</div>' +
        '<div id="fin-footer-hold" hidden><div id="fin-footer-block">' +
          '<textarea id="fin-note"></textarea>' +
          '<p id="fin-form-msg" class="hr-msg"></p>' +
          '<div class="hr-actions"><button type="submit" id="fin-submit">送出</button></div>' +
        '</div></div>' +
      '</form>' +
    '</div>' +
  '</body>', { url: 'https://toolbox.test/', runScripts: 'outside-only' });
  const w = dom.window;
  if (!w.CSS) w.CSS = { escape: (s) => String(s).replace(/["\\]/g, '\\$&') };
  const scrolls = [];
  w.Element.prototype.scrollIntoView = function () { scrolls.push(this.id || this.className || this.tagName); };
  w.scrollTo = () => { scrolls.push('window.scrollTo'); };
  w.scrollBy = () => { scrolls.push('window.scrollBy'); };
  const rows = o.rows || [];
  w.skyfunAuth = {
    getToken: () => 'TOK',
    getUser: () => ({ id: 'U1', name: '王小美', team: '北一處' }),
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (name === 'fin_report_submit') return o.submitResult || { ok: true, id: 999, line: { recipients: 2 } };
      if (name === 'fin_report_list_for_finance') return { ok: true, rows: rows.slice() };
      if (name === 'fin_report_mine') return { ok: true, rows: rows.slice() };
      return { ok: true, rows: [] };
    }
  };
  w.eval(MERGE_JS);
  w.eval(FIN_JS);
  const T = w.FinReport._addrMergeTest;
  const st = T.getState();
  st.mine = rows.slice();
  return { w, doc: w.document, T, st, scrolls, rpcCalls };
}

test('12/20 版本號：css/fin-report.css、js/fin-addr-merge.js、js/fin-report.js、js/fin-wizard.js 皆含 20261220-am4（保留 am3）；不再有下方填單橫幅 fin-add-cat-banner', () => {
  assert.match(INDEX_HTML, /css\/fin-report\.css\?v=[^"]*20261220-am3[^"]*20261220-am4[^"]*"/);
  assert.match(INDEX_HTML, /js\/fin-addr-merge\.js\?v=[^"]*20261220-am4[^"]*"/);
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*20261220-am3[^"]*20261220-am4[^"]*"/);
  assert.match(INDEX_HTML, /js\/fin-wizard\.js\?v=20261129-finauto7[^"]*20261220-am4[^"]*"/);
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*-guar1[^"]*"/, '保留既有 -guar1 版本標記');
  assert.ok(!FIN_JS.includes('fin-add-cat-banner'), 'fin-report.js 不再產生下方填單區的 #fin-add-cat-banner');
  assert.ok(!INDEX_HTML.includes('fin-add-cat-banner'));
  const CSS_TEXT = fs.readFileSync(path.join(ROOT, 'css/fin-report.css'), 'utf8');
  assert.ok(CSS_TEXT.includes('.fin-addcat-btn'), '新增區樣式在 css/fin-report.css');
  assert.match(CSS_TEXT, /@media \(max-width: 640px\)[\s\S]*\.fin-addcat-btn \{ width: 100%/, '手機版按鈕滿版好按');
});

test('12/20 am4 按鈕在案件卡片下方：不用展開明細就看得到，明細內不重複；未結案（含 viaOffice／viaArea）可見，已結案／商辦部／無地址不可見', () => {
  const rSub = Object.assign({ id: 11, status: 'submitted' }, BASE_ROW);
  const rResub = Object.assign({ id: 12, status: 'resubmitted' }, BASE_ROW);
  const rProc = Object.assign({ id: 13, status: 'processing' }, BASE_ROW);
  const rRej = Object.assign({ id: 14, status: 'rejected', rejectReason: '補檔' }, BASE_ROW);
  const rClosed = Object.assign({ id: 15, status: 'closed' }, BASE_ROW);
  const rOffice = Object.assign({ id: 16, status: 'submitted', viaOffice: true }, BASE_ROW);
  const rArea = Object.assign({ id: 17, status: 'processing', viaArea: true }, BASE_ROW);
  const rBiz = Object.assign({}, BASE_ROW, { id: 18, status: 'submitted', issueType: '商辦部' });
  const rNoAddr = { id: 19, status: 'submitted', issueType: '止付通知', address: '', payload: { address: '' } };
  const all = [rSub, rResub, rProc, rRej, rClosed, rOffice, rArea, rBiz, rNoAddr];
  const { doc, T, st } = bootAddCat({ rows: all });

  const host = doc.createElement('div');
  const shows = [11, 12, 13, 14, 16, 17];
  st.openDetailId = '';
  host.innerHTML = T.renderCaseList(all);
  assert.equal(host.querySelectorAll('[data-fin-act="add-category"]').length, shows.length, '未展開明細時，未結案卡片下方就有按鈕');

  for (const r of all) {
    for (const open of [false, true]) {
      st.openDetailId = open ? String(r.id) : '';
      host.innerHTML = T.renderCaseList([r]);
      const article = host.querySelector('[data-fin-row="' + r.id + '"]');
      const below = article.querySelector(':scope > .fin-addcat [data-fin-act="add-category"]');
      assert.equal(host.querySelector('.fin-case-detail [data-fin-act="add-category"]'), null, '#' + r.id + ' 明細內不重複出現');
      assert.equal(host.querySelector('.fin-detail-main [data-fin-act="add-category"]'), null, '#' + r.id + ' 不塞在卡片標題列');
      assert.equal(!!host.querySelector('.fin-case-detail'), open);
      const shouldShow = shows.includes(r.id);
      assert.equal(!!below, shouldShow, '#' + r.id + ' 卡片下方按鈕顯示=' + shouldShow + '（明細' + (open ? '展開' : '收合') + '）');
      if (shouldShow) {
        assert.equal(below.textContent, '＋ 新增案件類別');
        assert.match(article.querySelector(':scope > .fin-addcat').textContent, /同地址補送其他類別/);
        assert.equal(article.lastElementChild.classList.contains('fin-addcat'), true, '按鈕在案件卡片最下方');
      }
    }
  }
});

test('12/20 就地新增：點按鈕在明細內出現地址＋類別（標示已送），選類別後 #fin-form 搬進明細、地址鎖定、預填；全程不捲動、不收合', () => {
  const rOffice = Object.assign({ id: 21, status: 'submitted', viaOffice: true }, BASE_ROW);
  const rProc = Object.assign({ id: 22, status: 'processing', issueType: '止付通知' }, BASE_ROW,
    { issueType: '止付通知', payload: { address: ADDR, stopCategory: '退租止付' } });
  const rClosed = Object.assign({ id: 23, status: 'closed', issueType: '社宅催收管理相關問題' }, BASE_ROW,
    { issueType: '社宅催收管理相關問題' });
  const { doc, T, st, scrolls } = bootAddCat({ rows: [rOffice, rProc, rClosed] });
  const form = doc.getElementById('fin-form');
  const page = doc.getElementById('page-finance');

  /* 使用者在下方填單區有尚未送出的草稿 */
  doc.getElementById('fin-address').value = '草稿：台北市大安區草稿路1號';
  doc.getElementById('fin-landlord').value = '草稿房東';
  doc.getElementById('fin-note').value = '草稿備註';
  st.currentDraftId = 'DRAFT-1';

  st.detailKey = 'all';
  st.detailView = 'cases';
  st.openDetailId = '21';
  T.renderDetail();
  const btn = doc.querySelector('#fin-detail-list [data-fin-row="21"] > .fin-addcat [data-fin-act="add-category"]');
  assert.ok(btn, 'renderCaseList 路徑：案件卡片下方有按鈕');

  T.startAddCategory(rOffice);
  assert.ok(page.classList.contains('fin-mode-list'), '就地新增中＝清單模式（下方新案件精靈不出現）');
  assert.ok(!page.classList.contains('fin-mode-new'));
  const panel = doc.querySelector('[data-fin-row="21"] > .fin-addcat .fin-addcat-panel');
  assert.ok(panel, '就地展開新增區');
  assert.equal(st.openDetailId, '21', '明細沒有收合');
  assert.match(panel.textContent, new RegExp(ADDR));
  const picks = panel.querySelectorAll('.fin-add-cat-pick');
  assert.equal(picks.length, 7, 'ISSUE_META 排除商辦部共 7 個類別');
  const pkg = panel.querySelector('[data-fin-add-cat-pick="社宅包租金流相關(進件、解約或資料異動)"]');
  const stop = panel.querySelector('[data-fin-add-cat-pick="止付通知"]');
  const collect = panel.querySelector('[data-fin-add-cat-pick="社宅催收管理相關問題"]');
  assert.match(pkg.textContent, /（已送）/, '同地址未結案的類別標示已送');
  assert.match(stop.textContent, /（已送）/);
  assert.doesNotMatch(collect.textContent, /已送/, '已結案的類別不算已送');
  assert.equal(form.parentNode, page, '第 1 步還沒搬表單');
  assert.equal(doc.getElementById('fin-address').value, '草稿：台北市大安區草稿路1號', '第 1 步不動草稿');

  T.pickAddCategoryType('社宅租金及款項處理');
  const hostEl = doc.querySelector('[data-fin-row="21"] > .fin-addcat [data-fin-addcat-host="21"]');
  assert.ok(hostEl, '第 2 步新增區容器');
  assert.equal(form.parentNode, hostEl, '#fin-form 整個搬進明細內的新增區');
  assert.ok(form.classList.contains('fin-form--addcat'));
  const addr = doc.getElementById('fin-address');
  assert.equal(addr.value, ADDR, '地址自動帶入');
  assert.equal(addr.readOnly, true, '地址鎖定');
  assert.equal(doc.getElementById('fin-landlord').value, '陳房東');
  assert.equal(doc.getElementById('fin-tenant').value, '林房客');
  assert.equal(doc.getElementById('fin-office').value, '桃一處', '預填案件營業處');
  assert.equal(doc.getElementById('fin-full-name').value, '王小美', '送出人是目前登入者，不是案件填寫人');
  assert.equal(doc.getElementById('fin-note').value, '', '就地新增從空白開始');
  assert.equal(doc.getElementById('fin-issue-pay').checked, true, '已選類別');
  assert.equal(doc.getElementById('fin-submit').textContent, '送出新增類別');
  assert.equal(doc.getElementById('fin-submit').getAttribute('data-wiz-label'), '送出新增類別');
  assert.match(doc.querySelector('[data-fin-row="21"] .fin-addcat-chosen').textContent, /社宅租金及款項處理/);

  /* 就地新增中不自動暫存 */
  T.scheduleFinDraftSave();
  assert.ok(!st.draftTimer, '就地新增內容不會被存成草稿');

  /* 重繪清單後仍在明細內（表單沒有被 innerHTML 清掉） */
  T.renderDetail();
  const host2 = doc.querySelector('[data-fin-addcat-host="21"]');
  assert.ok(host2 && host2 !== hostEl, '重繪後是新的容器');
  assert.equal(form.parentNode, host2, '重繪後表單仍在明細內');
  assert.equal(doc.getElementById('fin-address').value, ADDR, '重繪後填寫內容保留');

  /* 改選類別：回第 1 步並還原草稿 */
  T.backToAddCategoryPick();
  assert.equal(form.parentNode, page, '改選類別時表單放回原位');
  assert.equal(doc.getElementById('fin-address').value, '草稿：台北市大安區草稿路1號');
  assert.ok(doc.querySelector('[data-fin-row="21"] .fin-add-cat-picks'), '回到選類別');

  /* 取消：表單放回原位、草稿還原、地址解鎖 */
  T.pickAddCategoryType('止付通知');
  assert.equal(form.parentNode, doc.querySelector('[data-fin-addcat-host="21"]'));
  T.finishAddCategory();
  assert.equal(form.parentNode, page, '取消後放回原位');
  assert.equal(doc.getElementById('fin-address').value, '草稿：台北市大安區草稿路1號', '草稿地址還原');
  assert.equal(doc.getElementById('fin-landlord').value, '草稿房東', '草稿房東還原');
  assert.equal(doc.getElementById('fin-note').value, '草稿備註', '草稿備註還原');
  assert.equal(doc.getElementById('fin-address').readOnly, false, '地址解鎖');
  assert.equal(st.currentDraftId, 'DRAFT-1', '暫存 id 還原');
  assert.equal(doc.getElementById('fin-submit').textContent, '送出');
  assert.ok(!form.classList.contains('fin-form--addcat'));
  assert.ok(doc.querySelector('[data-fin-row="21"] > .fin-addcat [data-fin-act="add-category"]'), '取消後卡片下方回到按鈕');
  assert.equal(st.openDetailId, '21');
  assert.deepEqual(scrolls, [], '全程沒有捲動頁面');
});

test('12/20 am4 展開／收合明細不影響卡片下方按鈕與就地新增區：明細插在按鈕上方，收合後就地新增仍在、表單不歸位', () => {
  const rProc = Object.assign({ id: 31, status: 'processing' }, BASE_ROW);
  const { doc, T, st, scrolls } = bootAddCat({ rows: [rProc] });
  const form = doc.getElementById('fin-form');
  const page = doc.getElementById('page-finance');
  doc.getElementById('fin-address').value = '草稿地址';
  st.detailKey = 'all';
  st.detailView = 'cases';
  st.openDetailId = '';
  T.renderDetail();
  const article = () => doc.querySelector('[data-fin-row="31"]');
  assert.equal(doc.querySelector('[data-fin-case-detail]'), null);
  assert.ok(article().querySelector(':scope > .fin-addcat [data-fin-act="add-category"]'), '未展開明細就有按鈕');
  st.openDetailId = '31';
  T.applyOpenCaseDetailDom();
  const detail = doc.querySelector('[data-fin-case-detail="31"]');
  assert.ok(detail, '動態插入明細');
  assert.equal(detail.querySelector('.fin-addcat'), null, '明細內不重複放按鈕');
  assert.equal(detail.nextElementSibling && detail.nextElementSibling.classList.contains('fin-addcat'), true, '明細插在按鈕上方');
  T.startAddCategory(rProc);
  T.pickAddCategoryType('止付通知');
  assert.equal(form.parentNode, doc.querySelector('[data-fin-row="31"] > .fin-addcat [data-fin-addcat-host="31"]'));
  st.openDetailId = '';
  T.applyOpenCaseDetailDom();
  assert.equal(doc.querySelector('[data-fin-case-detail="31"]'), null, '明細已收合');
  assert.ok(st.addCatContext, '收合明細不結束就地新增');
  assert.equal(form.parentNode, doc.querySelector('[data-fin-row="31"] > .fin-addcat [data-fin-addcat-host="31"]'), '表單仍在卡片下方新增區');
  T.finishAddCategory();
  assert.equal(form.parentNode, page, '取消後表單放回原位');
  assert.equal(doc.getElementById('fin-address').value, '草稿地址', '草稿還原');
  assert.deepEqual(scrolls, [], '不捲動');
});

test('12/20 am4 清單模式：點分類（data-fin-type／卡片狀態格）清單列在上方明細區、不打開分類卡、不捲動；下方新案件精靈藏起，就地新增照常；「← 換類別」回到類別卡片', () => {
  const rProc = Object.assign({ id: 41, status: 'submitted' }, BASE_ROW);
  const rDoing = Object.assign({ id: 42, status: 'processing' }, BASE_ROW);
  const { doc, T, st, scrolls } = bootAddCat({ rows: [rProc, rDoing] });
  const form = doc.getElementById('fin-form');
  const page = doc.getElementById('page-finance');
  T.bindDash();
  const PKG = '社宅包租金流相關(進件、解約或資料異動)';
  st.detailKey = 'wait';
  st.detailView = 'types';
  st.finListMode = true;
  T.renderDetail();
  assert.ok(page.classList.contains('fin-mode-list'), '看狀態清單＝清單模式');
  assert.ok(doc.querySelector('#fin-detail-list [data-fin-list-exit]'), '清單上方有「← 換類別」');
  const chip = doc.querySelector('#fin-detail-list [data-fin-type="' + PKG + '"]');
  assert.ok(chip, '七項分類按鈕');
  chip.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
  assert.equal(st.detailIssue, PKG);
  assert.equal(doc.querySelector('#page-finance input[name="fin-issue"]:checked'), null, '不打開下方分類卡（不出現新案件精靈）');
  assert.equal(doc.querySelector('.fin-card-cases:not([hidden])'), null, '不再畫進分類卡（表單內）');
  assert.ok(doc.querySelector('#fin-detail-list [data-fin-row="41"]'), '清單在上方明細區（表單外）');
  assert.equal(form.contains(doc.querySelector('[data-fin-row="41"]')), false);
  assert.ok(page.classList.contains('fin-mode-list'));
  assert.ok(!page.classList.contains('fin-mode-new'));
  assert.ok(doc.querySelector('#fin-detail-list [data-fin-row="41"] > .fin-addcat [data-fin-act="add-category"]'), '卡片下方有新增類別按鈕');

  /* 就地新增照常：表單搬進卡片下方（.fin-form--addcat 不受清單模式隱藏） */
  doc.querySelector('[data-fin-row="41"] [data-fin-act="add-category"]').dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
  assert.ok(doc.querySelector('[data-fin-row="41"] .fin-addcat-panel'), '點按鈕就地展開');
  T.pickAddCategoryType('止付通知');
  assert.equal(form.parentNode, doc.querySelector('[data-fin-row="41"] > .fin-addcat [data-fin-addcat-host="41"]'), '表單搬進卡片下方新增區');
  assert.ok(form.classList.contains('fin-form--addcat'));
  T.renderDetail();
  assert.equal(form.parentNode, doc.querySelector('[data-fin-addcat-host="41"]'), '重繪後仍在');
  T.finishAddCategory();
  assert.equal(form.parentNode, page, '表單歸位');
  assert.ok(page.classList.contains('fin-mode-list'), '仍在清單模式');

  /* 卡片狀態格（data-fin-card-status）也一樣列在上方、不開卡片 */
  const g = doc.createElement('button');
  g.type = 'button';
  g.setAttribute('data-fin-card-status', 'doing');
  g.setAttribute('data-fin-card-issue', PKG);
  doc.querySelector('[data-fin-card="' + PKG + '"]').appendChild(g);
  g.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
  assert.equal(st.detailKey, 'doing');
  assert.equal(doc.querySelector('#page-finance input[name="fin-issue"]:checked'), null);
  assert.ok(doc.querySelector('#fin-detail-list [data-fin-row="42"] > .fin-addcat [data-fin-act="add-category"]'), '處理中案件卡片下方也有按鈕');
  g.remove();

  /* 「← 換類別」：離開清單模式，回到 7 張類別卡片 */
  doc.querySelector('#fin-detail-list [data-fin-list-exit]').dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
  assert.equal(st.detailIssue, '');
  assert.equal(st.detailKey, '');
  assert.equal(st.finListMode, false);
  assert.ok(!page.classList.contains('fin-mode-list'), '離開清單模式');
  assert.ok(!page.classList.contains('fin-mode-new'), '尚未點卡片，不是新案件模式');
  assert.deepEqual(scrolls, [], '全程不捲動');
});

test('12/20 am4 新案件模式：點類別卡片原地展開（不 scrollIntoView）、上方四格統計藏起；再點／換類別收合後恢復', () => {
  const { doc, T, st, scrolls } = bootAddCat({ rows: [] });
  const page = doc.getElementById('page-finance');
  T.bind();
  const head = doc.querySelector('[data-fin-card="止付通知"] .fin-issue-head');
  head.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(doc.getElementById('fin-issue-stop').checked, true, '卡片展開');
  assert.ok(doc.querySelector('[data-fin-card="止付通知"]').classList.contains('is-open'));
  assert.ok(page.classList.contains('fin-mode-new'), '新案件模式');
  assert.ok(!page.classList.contains('fin-mode-list'));
  head.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(doc.getElementById('fin-issue-stop').checked, false, '再點收合');
  assert.ok(!page.classList.contains('fin-mode-new'), '回到類別選擇，四格統計恢復');
  /* 草稿／外部頁帶入類別（openIssueCard）也不捲動 */
  T.openIssueCard('社宅租金及款項處理');
  assert.ok(page.classList.contains('fin-mode-new'));
  /* 新案件模式中打開狀態清單 → 切成清單模式，新案件精靈藏起 */
  st.detailKey = 'wait'; st.detailView = 'types'; st.finListMode = true;
  T.renderDetail();
  assert.ok(page.classList.contains('fin-mode-list'));
  assert.ok(!page.classList.contains('fin-mode-new'));
  assert.deepEqual(scrolls, [], '點卡片、收合、帶入類別都沒有捲動頁面');
});

test('12/20 am4 原始碼：開卡片／點分類不再 scrollIntoView；精靈 scrollTop 不在開卡片時觸發；CSS 新案件模式藏四格、清單模式藏精靈（就地新增除外）', () => {
  const fnBody = (src, name) => {
    const i = src.indexOf('function ' + name + '(');
    assert.ok(i >= 0, name);
    const j = src.indexOf('\n  }\n', i);
    return src.slice(i, j);
  };
  assert.doesNotMatch(fnBody(FIN_JS, 'openIssueCard'), /\.scrollIntoView\(/, 'openIssueCard 不捲動');
  const headClick = FIN_JS.slice(FIN_JS.indexOf("const head = e.target.closest('.fin-issue-head');"), FIN_JS.indexOf("const radioLab = e.target.closest('.hr-radio');"));
  assert.ok(headClick.length > 50);
  assert.doesNotMatch(headClick, /\.scrollIntoView\(|scrollTo\(/, '點類別卡片不捲動');
  const typeClick = FIN_JS.slice(FIN_JS.indexOf("const typeBtn = e.target.closest('[data-fin-type]');"), FIN_JS.indexOf("const actBtn = e.target.closest('[data-fin-act]');"));
  assert.doesNotMatch(typeClick, /\.scrollIntoView\(|openIssueCard\(/, '點分類不捲動、不開卡片');
  const statusClick = FIN_JS.slice(FIN_JS.indexOf("const g = e.target.closest('[data-fin-card-status]');"), FIN_JS.indexOf("const search = $('fin-dash-search');"));
  assert.doesNotMatch(statusClick, /\.scrollIntoView\(|openIssueCard\(/, '點卡片狀態格不捲動、不開卡片');
  const WIZ_JS = fs.readFileSync(path.join(ROOT, 'js/fin-wizard.js'), 'utf8');
  assert.doesNotMatch(fnBody(WIZ_JS, 'render'), /scrollTop\(\)|\.scrollIntoView\(/, '精靈 render（開卡片）不捲動');
  const CSS_TEXT = fs.readFileSync(path.join(ROOT, 'css/fin-report.css'), 'utf8');
  assert.match(CSS_TEXT, /#page-finance\.fin-mode-new #fin-gauges[\s\S]{0,80}\{\s*display: none !important;/, '新案件模式藏 #fin-gauges');
  assert.match(CSS_TEXT, /#page-finance\.fin-mode-list #fin-form:not\(\.fin-form--addcat\) \{\s*display: none !important;/, '清單模式藏下方填單精靈，就地新增除外');
});

test('12/20 就地送出：沿用 doActualSubmit；成功後表單歸位、草稿不刪且還原、自動刷新列表並在原明細顯示結果；失敗留在新增區顯示錯誤', async () => {
  const rProc = Object.assign({ id: 51, status: 'processing' }, BASE_ROW);
  const fail = bootAddCat({ rows: [rProc], submitResult: { ok: false, error: '後端錯誤 X' } });
  {
    const { doc, T, st } = fail;
    const form = doc.getElementById('fin-form');
    st.detailKey = 'all'; st.detailView = 'cases'; st.openDetailId = '51';
    T.renderDetail();
    T.startAddCategory(rProc);
    T.pickAddCategoryType('止付通知');
    await T.doActualSubmit({ fullName: '王小美', office: '桃一處', issueType: '止付通知', payload: { address: ADDR, stopCategory: '退租止付' } });
    assert.equal(form.parentNode, doc.querySelector('[data-fin-addcat-host="51"]'), '失敗時留在就地新增區');
    assert.match(doc.getElementById('fin-form-msg').textContent, /後端錯誤 X/, '顯示錯誤');
    assert.equal(doc.getElementById('fin-submit').textContent, '送出新增類別');
  }

  const newRow = { id: 52, status: 'submitted', issueType: '止付通知', userName: '王小美', address: ADDR, payload: { address: ADDR, stopCategory: '退租止付' } };
  const ok = bootAddCat({ rows: [rProc] });
  const { doc, T, st, rpcCalls, scrolls, w } = ok;
  const form = doc.getElementById('fin-form');
  const page = doc.getElementById('page-finance');
  doc.getElementById('fin-address').value = '草稿地址';
  doc.getElementById('fin-note').value = '草稿備註';
  st.currentDraftId = 'DRAFT-9';
  st.detailKey = 'all'; st.detailView = 'cases'; st.openDetailId = '51';
  T.renderDetail();
  T.startAddCategory(rProc);
  T.pickAddCategoryType('止付通知');
  /* 送出後列表會多一筆新類別 */
  w.skyfunAuth.rpc = async (name, args) => {
    rpcCalls.push({ name, args });
    if (name === 'fin_report_submit') return { ok: true, id: 52, line: { recipients: 3 } };
    /* 一般行政無權全覽：list_for_finance 失敗後改抓 fin_report_mine，mineAll 維持 false */
    if (name === 'fin_report_list_for_finance') return { ok: false };
    if (name === 'fin_report_mine') return { ok: true, rows: [rProc, newRow] };
    return { ok: true, rows: [] };
  };
  await T.doActualSubmit({ fullName: '王小美', office: '桃一處', issueType: '止付通知', payload: { address: ADDR, stopCategory: '退租止付' } });
  const submit = rpcCalls.find((c) => c.name === 'fin_report_submit');
  assert.ok(submit, '呼叫既有 fin_report_submit');
  assert.equal(submit.args.p_data.payload.address, ADDR);
  assert.equal(form.parentNode, page, '成功後表單放回原位');
  assert.equal(st.addCatContext, null);
  assert.equal(doc.getElementById('fin-address').value, '草稿地址', '下方草稿還原');
  assert.equal(doc.getElementById('fin-note').value, '草稿備註');
  assert.equal(st.currentDraftId, 'DRAFT-9', '草稿沒有被刪掉');
  assert.equal(doc.getElementById('fin-submit').textContent, '送出');
  assert.ok(rpcCalls.some((c) => c.name === 'fin_report_list_for_finance' || c.name === 'fin_report_mine'), '自動刷新列表');
  assert.ok(st.mine.some((r) => String(r.id) === '52'), '列表已有新類別');
  assert.equal(st.openDetailId, '51', '原明細維持展開');
  const flash = doc.querySelector('[data-fin-row="51"] > .fin-addcat .fin-addcat-flash');
  assert.ok(flash, '原明細顯示送出結果');
  assert.match(flash.textContent, /已送出新增類別「止付通知/);
  assert.ok(doc.querySelector('[data-fin-row="52"]'), '原地看到新類別案件');
  assert.deepEqual(scrolls, [], '不捲動到頁面底部');
});

test('12/20 同地址同類別同項目未結案：沿用 findSameTypeOpen 擋下，留在就地新增區', async () => {
  const rProc = Object.assign({ id: 61, status: 'processing', issueType: '止付通知' }, BASE_ROW,
    { issueType: '止付通知', payload: { address: ADDR, stopCategory: '退租止付' } });
  const { doc, T, st, rpcCalls } = bootAddCat({ rows: [rProc] });
  const form = doc.getElementById('fin-form');
  st.detailKey = 'all'; st.detailView = 'cases'; st.openDetailId = '61';
  T.renderDetail();
  T.startAddCategory(rProc);
  T.pickAddCategoryType('止付通知');
  await T.doActualSubmit({ fullName: '王小美', office: '桃一處', issueType: '止付通知', payload: { address: ADDR, stopCategory: '退租止付' } });
  assert.equal(rpcCalls.filter((c) => c.name === 'fin_report_submit').length, 0, '沒有送出');
  assert.match(doc.getElementById('fin-form-msg').textContent, /已有相同類別/);
  assert.equal(form.parentNode, doc.querySelector('[data-fin-addcat-host="61"]'));
});
