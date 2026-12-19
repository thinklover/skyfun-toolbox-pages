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
  assert.ok(INDEX_HTML.includes('js/fin-addr-merge.js?v=20261219-am2'));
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

test('行政端前台：待處理／已補件／處理中／已退回顯示「＋ 新增類別」且正確預填；已結案隱藏「＋ 新增類別」與修改鈕', () => {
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
  assert.equal(T.canAddCategory(rReadOnly), false, 'viaOffice 唯讀不可新增類別');
  assert.equal(T.canAddCategory(rNoAddr), false, '無地址不出現新增類別');

  const closedHtml = T.renderCaseList([rClosed]);
  assert.doesNotMatch(closedHtml, /data-fin-act="add-category"/);
  assert.doesNotMatch(closedHtml, /data-fin-act="edit-rejected"/);

  const procHtml = T.renderCaseList([rProc]);
  assert.match(procHtml, /data-fin-act="add-category"/);
  assert.match(procHtml, /＋ 新增類別/);

  T.getState().mine = [rSub, rProc, rClosed];
  T.startAddCategory(rProc);
  assert.equal(w.document.getElementById('fin-address').value, '桃園市桃園區新埔三街88號');
  assert.equal(w.document.getElementById('fin-office').value, '桃一處');
  assert.equal(w.document.getElementById('fin-landlord').value, '陳房東');
  assert.equal(w.document.getElementById('fin-tenant').value, '林房客');
  const banner = w.document.getElementById('fin-add-cat-banner');
  assert.ok(banner, '顯示同地址補新增橫幅');
  assert.match(banner.textContent, /為同地址補新增案件類型/);
  assert.match(banner.textContent, /待處理/);
  assert.match(banner.textContent, /處理中/);
  assert.doesNotMatch(banner.textContent, /已結案/, '已結案不列在未結案合併清單');

  T.clearAddCategoryContext();
  assert.equal(w.document.getElementById('fin-add-cat-banner'), null, '取消後移除橫幅');
});
