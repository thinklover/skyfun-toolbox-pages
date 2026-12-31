/* T-268：行政人力明細拆成「租管部秘書」「專案秘書」＋「工讀生及駐府人員」
 * v2（2026-12-31）：職稱可用下拉選單改（行政／秘書）；兩張表改三欄卡片；專案秘書三層（區主管 → 處長 → 秘書）
 * v4（2026-12-31）：專案秘書改一整張寬表（區主管分隔列＋處長子分隔列、表頭一次可固定）；租管部卡片與瀑布流不變
 * JSDOM_PATH=.../jsdom node --test test/t268-staff-split.test.mjs
 * T268_FIXTURE 可指定資料快照（預設 ../data/preview-fixture.json，沒有就跳過快照測試；合成資料測試照跑） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.ORG_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const ORG_JS = fs.readFileSync(path.join(WT, 'js/admin-org.js'), 'utf8');
const CORE_JS = fs.readFileSync(path.join(WT, 'js/admin-points-core.js'), 'utf8');
const DIR_JS = fs.readFileSync(path.join(WT, 'js/office-directory.js'), 'utf8');
const HTML = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
const FIXTURE_PATH = process.env.T268_FIXTURE || path.join(WT, '..', 'data', 'preview-fixture.json');
const FIXTURE = fs.existsSync(FIXTURE_PATH) ? JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8')) : null;
const BIZ_RPC = 'admin_org_biz_save_proxy_office';
const SET_RPC = 'admin_org_staff_title_set';
const LIST_RPC = 'admin_org_staff_title_list';
const H_RENT = ['狀態', '姓名', '職稱', '部別', '到職日', '主管', '代理人', '辦公室地點'];
const H_PROJECT = ['處所｜處長', '狀態', '姓名', '職稱', '部別', '到職日', '代理人', '辦公室地點']; /* v7：第一欄處所｜處長 */
const H_EXTRA = ['狀態', '姓名', '職稱', '部別', '到職日', '營業處', '主管', '代理人', '辦公室地點'];
const H_FALLBACK = ['狀態', '姓名／職稱', '職稱', '部別', '到職日', '營業處', '主管', '代理人', '辦公室地點'];
const clone = (x) => JSON.parse(JSON.stringify(x));
/* v9：行政人力明細畫面上的區主管名稱（只限顯示；北區 郭涵菲 → 王凱靖，共用 AREA_MANAGERS 不改） */
const shownMgr = (area, manager) => (area === '北區' && manager === '郭涵菲' ? '王凱靖' : manager);
/* v10：中區的桃／竹／彰／嘉各處，行政人力明細畫面上另成「桃竹彰嘉區｜賴重丞」（共用 AREA_MANAGERS 不改） */
const SPLIT_AREA = '桃竹彰嘉區';
const SPLIT_MGR = '賴重丞';
const shownArea = (core, office) => (core.area === '中區' && /^[桃竹彰嘉][一二三四五六七八九十]+處/.test(office)
  ? [SPLIT_AREA, SPLIT_MGR] : [core.area, shownMgr(core.area, core.manager)]);

/* 合成資料：人名皆為測試用 */
const synthOrg = () => ({
  title: '行政管理部｜測試', lead: [{ role: '協理', name: '甲' }], note: 'n',
  groups: [
    { name: '北區行政組', lead: '北組長', extraG: 'G', people: [
      { status: '在職', name: '租北一', dept: '新北', joined: '115年01月', office: '租賃管理部', deputy: '租北二', officeLocation: '中華路' },
      { status: '在職', name: '租北二', dept: '新北', joined: '114年01月', office: '租賃管理部', deputy: '租北一' },
      { status: '在職', name: '雙處人', dept: '新北', joined: '115年08月', office: '北三處,北四處', deputy: '專北一', officeLocation: '中華路', extraKeep: 'K' },
      { status: '在職', name: '專北一', dept: '台北', joined: '112年10月', office: '北一處', deputy: '雙處人' },
      { status: '在職', name: '工讀甲', dept: '新北', joined: '114年06月', office: '工讀生', deputy: '' },
      { status: '在職', name: '已離職者', dept: '台北', joined: '113年01月', office: '北一處', deputy: '' },
      { status: '在職', name: '不在明細', dept: '台北', joined: '113年01月', office: '北一處', deputy: '' }
    ] },
    { name: '南區行政組', lead: '南組長', people: [
      { status: '在職', name: '駐府甲', dept: '嘉義', joined: '112年12月', office: '駐府人員', deputy: '' },
      { status: '待補', name: '', dept: '台南', joined: '', office: '南二處', deputy: '', officeLocation: '' },
      { status: '在職', name: '租南一', dept: '台南', joined: '114年02月', office: '租賃管理部', deputy: '' }
    ] }
  ]
});
const synthStaff = () => [
  { name: '租北一', status: '在職', kind: '正職', region: '新北', office: '租賃管理部', project: '清冊＋公會對接', leader: '北明細主管', id: 1, note: 'x', points: 99 },
  { name: '租北二', status: '在職', kind: '正職', region: '新北', office: '租賃管理部', project: '實價登錄', leader: '' },
  { name: '雙處人', status: '在職', kind: '正職', region: '新北', office: '北三處,北四處', project: '', leader: '北組長' },
  { name: '專北一', status: '在職', kind: '正職', region: '台北', office: '北一處', project: '清冊+公會對接、實價登錄', leader: '北組長' },
  { name: '工讀甲', status: '在職', kind: '工讀生', region: '新北', office: '工讀生', project: '', leader: '北組長' },
  { name: '已離職者', status: '離職', kind: '正職', region: '台北', office: '北一處', project: '', leader: '北組長' },
  { name: '駐府甲', status: '在職', kind: '正職', region: '嘉義', office: '駐府人員', project: '', leader: '南組長' },
  { name: '租南一', status: '在職', kind: '正職', region: '台南', office: '租賃管理部', project: '', leader: '南組長' },
  { name: '明細才有', status: '在職', kind: '正職', region: '高雄', office: '高一處', hireDate: '2026-10-12', project: '', leader: '南組長' },
  { name: '南一秘', status: '在職', kind: '正職', region: '台南', office: '南一處', hireDate: '2026-05-01', project: '', leader: '南組長' },
  { name: '無區者', status: '在職', kind: '正職', region: '金門', office: '外島一處', hireDate: '2026-06-01', project: '', leader: '' }
];

/**
 * opts.titleStore：模擬資料庫（Map 姓名 → 職稱），跨 makeDom 共用即可模擬「重新整理」
 * opts.titleSet(args)：自訂寫入回應（可丟錯）；opts.titleList()：自訂讀取回應（可丟錯）
 */
function makeDom(o) {
  const opts = o || {};
  const dom = new JSDOM('<!doctype html><head></head><section class="adz-org" id="admin-org"></section><div id="page-biz-supervisor"><section class="adz-org" id="biz-admin-org" data-org-hide-doc></section></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  let staffCalls = 0;
  const org = opts.org || synthOrg();
  const store = opts.titleStore || new Map();
  const auth = {
    getToken: () => (opts.noLogin ? '' : 'tok-test'),
    rpc: async (name, args) => {
      calls.push([name, clone(args)]);
      if (name === 'admin_org_get') return { ok: true, data: clone(org), updatedAt: 'u0', canEdit: !!opts.canEdit };
      if (name === 'admin_points_view') {
        staffCalls++;
        if (opts.staffFail) throw new Error('boom');
        const staff = typeof opts.staff === 'function' ? opts.staff(staffCalls) : (opts.staff || synthStaff());
        return { ok: true, staff: clone(staff), points: [{ secret: 1 }] };
      }
      if (name === LIST_RPC) {
        if (opts.titleList) return opts.titleList();
        return { ok: true, titles: [...store.entries()].map(([n, t]) => ({ name: n, title: t })) };
      }
      if (name === SET_RPC) {
        if (opts.titleSet) return opts.titleSet(args);
        if (!opts.canEdit) return { ok: false, code: 'forbidden', error: '沒有修改職稱的權限' };
        store.set(args.p_name, args.p_title);
        return { ok: true, name: args.p_name, title: args.p_title };
      }
      if (name === 'admin_org_user_save') return opts.userSave ? opts.userSave(args) : { ok: true, updatedAt: 'u1' };
      if (name === BIZ_RPC) return { ok: true, updatedAt: 'u2' };
      return null;
    }
  };
  if (opts.biz !== undefined) auth.canEnterBizSupervisor = () => opts.biz;
  w.skyfunAuth = auth;
  w.confirm = () => true;
  if (!opts.noCore) w.eval(CORE_JS);
  if (!opts.noDir) w.eval(DIR_JS);
  if (opts.setup) opts.setup(w);
  w.eval(ORG_JS);
  return { w, calls, store, adm: w.document.getElementById('admin-org'), biz: w.document.getElementById('biz-admin-org') };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 30));
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const change = (w, el, v) => { el.value = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); };
const sheet = (root, mod) => root.querySelector(`[data-org-sheet="${mod}"]`);
const cardsIn = (el) => Array.from(el.querySelectorAll('[data-org-card]'));
const headOf = (el) => el.querySelector('.ado2-group-head').textContent.trim();
const headersOf = (table) => Array.from(table.querySelectorAll('thead th')).map((t) => t.textContent);
/** 儲存格顯示文字：有職稱選單時取選中的那一項（不含提示訊息） */
const cellText = (td) => {
  const s = td.querySelector('select');
  return s ? (s.selectedOptions[0] ? s.selectedOptions[0].textContent.trim() : '') : td.textContent.trim();
};
/** 資料列（不含分段標題、編輯表單、空白列）→ { 欄名: 文字 }，另附 tr。
 *  v8：專案秘書 rowspan 後，同組後續列少第一欄，對應到「處所｜處長」填空字串。 */
const rowsIn = (el) => (el.tagName === 'TBODY' ? [el] : Array.from(el.querySelectorAll('table'))).flatMap((t) => {
  const h = headersOf(t.closest('table'));
  return Array.from(t.tagName === 'TBODY' ? t.rows : t.querySelectorAll('tbody > tr')).filter((r) => {
    if (r.classList.contains('ado2-edit') || r.classList.contains('ado2-seg') || r.hasAttribute('data-org-office-empty')) return false;
    if (r.cells.length === h.length) return true;
    return h[0] === '處所｜處長' && r.cells.length === h.length - 1 && !r.querySelector('td.ado2-od') && r.querySelector('td.ado2-name');
  }).map((tr) => {
    const vals = (h[0] === '處所｜處長' && tr.cells.length === h.length - 1)
      ? [''].concat(Array.from(tr.cells).map(cellText))
      : Array.from(tr.cells).map(cellText);
    return Object.assign(Object.fromEntries(h.map((k, i) => [k, vals[i]])), { tr });
  });
});
const nameOf = (r) => (r['姓名'] || r['姓名／職稱'] || '').replace('（唯讀）', '');
const findRows = (el, name) => rowsIn(el).filter((r) => nameOf(r) === name);
/* v7：處長分隔列改為第一欄「處所｜處長」（同處所只在第一列顯示，沒有人的處所也有一列） */
const dirSegs = (cardEl) => Array.from(cardEl.querySelectorAll('td.ado2-od[data-org-od]')).map((t) => t.dataset.orgOd).filter((t) => t !== '區主管直屬');
/** 卡片內依處長分段：[{ seg, names }] */
const segBlocks = (cardEl) => {
  const out = [];
  for (const tr of cardEl.querySelectorAll('tbody > tr')) {
    if (tr.classList.contains('ado2-edit') || tr.classList.contains('ado2-area') || tr.hasAttribute('data-org-direct')) continue;
    const od = tr.querySelector('td.ado2-od[data-org-od]');
    if (od) out.push({ seg: od.dataset.orgOd, rows: [] });
    if (!tr.hasAttribute('data-org-office-empty') && out.length && tr.querySelector('td.ado2-name')) out[out.length - 1].rows.push(tr);
  }
  return out;
};
const nameCell = (tr) => { const td = tr.querySelector('td.ado2-name'); return td ? td.textContent.trim() : ''; };
/** v4 專案秘書寬表：每區一個 tbody（區主管分隔列 → 處長子分隔列 → 秘書列） */
const areasIn = (proj) => Array.from(proj.querySelectorAll('tbody[data-org-area-body]'));
const areaHead = (tb) => tb.querySelector('tr.ado2-area .ado2-area-name').textContent.trim();
const areaStats = (tb) => tb.querySelector('tr.ado2-area [data-org-area-stats]').textContent;
const rentBodies = (rent) => Array.from(rent.querySelectorAll('tbody[data-org-rent-body]'));
const rentHead = (tb) => tb.querySelector('tr.ado2-area .ado2-area-name').textContent.trim();
const odOf = (tr) => { const td = tr.querySelector('td.ado2-od'); return td ? td.textContent.trim() : ''; };

test('合成資料：三區、租管部卡片＋專案秘書寬表、三層（區主管 → 處長 → 秘書）、待補、去重人數', async () => {
  const { w, calls, adm, biz } = makeDom({ canEdit: false });
  await wait();
  const C = w.AdminPointsCore;
  const D = w.OfficeDirectory;
  for (const root of [adm, biz]) {
    assert.ok(root.querySelector('[data-org-split]'), root.id + ' 是新版');
    assert.deepEqual(Array.from(root.querySelectorAll('[data-org-sheet]')).map((s) => s.dataset.orgSheet), ['rent', 'project', 'extra'], '上下排列');
    assert.equal(headOf(sheet(root, 'rent')), '租管部秘書');
    assert.equal(headOf(sheet(root, 'project')), '專案秘書');
    assert.equal(headOf(sheet(root, 'extra')), '駐府人員');
    /* v8：租管部、專案秘書都是一整張寬表（沒有卡片、表頭只一次）；駐府人員維持一張全寬表 */
    assert.equal(sheet(root, 'rent').querySelector('.ado2-cards, [data-org-card]'), null);
    assert.ok(sheet(root, 'rent').querySelector('[data-org-wide-wrap] table.ado2-wide'));
    assert.equal(sheet(root, 'rent').querySelectorAll('table').length, 1);
    assert.equal(sheet(root, 'rent').querySelectorAll('thead').length, 1);
    assert.equal(sheet(root, 'project').querySelector('.ado2-cards, [data-org-card]'), null);
    assert.equal(sheet(root, 'project').querySelectorAll('table').length, 1);
    assert.equal(sheet(root, 'project').querySelectorAll('thead').length, 1);
    assert.equal(sheet(root, 'extra').querySelector('.ado2-cards'), null);
    assert.deepEqual(headersOf(sheet(root, 'rent').querySelector('table')), H_RENT);
    assert.deepEqual(headersOf(sheet(root, 'project').querySelector('table')), H_PROJECT);
    assert.deepEqual(headersOf(sheet(root, 'extra').querySelector('table')), H_EXTRA);
  }
  /* 租管部寬表：深色分隔列＝行政組｜小組長；主管 leader 優先，缺少用組織圖 lead；同組依到職日 */
  const rent = sheet(adm, 'rent');
  const rc = rentBodies(rent);
  assert.deepEqual(rc.map(rentHead), ['北區行政組｜北組長', '南區行政組｜南組長']);
  assert.match(rc[0].querySelector('[data-org-rent-stats]').textContent, /現有人力 2 人.*待補 0 人/s);
  const r1 = findRows(rent, '租北一')[0];
  assert.deepEqual([r1['職稱'], r1['部別'], r1['到職日'], r1['主管']], ['行政', '新北', '115年01月', '北明細主管']);
  assert.deepEqual([findRows(rent, '租北二')[0]['職稱'], findRows(rent, '租北二')[0]['主管']], ['秘書', '北組長']);
  const northNames = rowsIn(rc[0]).map(nameOf);
  assert.ok(northNames.indexOf('租北二') < northNames.indexOf('租北一'));
  assert.deepEqual(rowsIn(rc[1]).map(nameOf), ['租南一']);

  /* 專案秘書：依 AREA_MANAGERS 每一筆（順序沿用設定），分隔列＝區｜區主管；對不到的營業處放最後「未分區｜待補」 */
  const proj = sheet(adm, 'project');
  const pc = areasIn(proj);
  const areaOfOffice = (office) => { const a = C.officeArea(office); return `${a.area}｜${shownMgr(a.area, a.manager)}`; };
  const want = ['北一處', '南一處', '南二處', '高一處'].map(areaOfOffice).concat('未分區｜待補');
  assert.deepEqual(pc.map(areaHead), want);
  for (const tb of pc) {
    const bar = tb.rows[0];
    assert.ok(bar.classList.contains('ado2-area'), '每區第一列是區主管分隔列');
    assert.equal(bar.cells.length, 1);
    assert.equal(bar.cells[0].getAttribute('colspan'), String(H_PROJECT.length));
    assert.equal(bar.hasAttribute('data-org-row'), false, '區主管分隔列不可編輯');
  }
  const idx = (o) => C.AREA_MANAGERS.indexOf(C.officeArea(o));
  assert.ok(idx('北一處') < idx('南一處') && idx('南一處') < idx('南二處') && idx('南二處') < idx('高一處'), '順序沿用設定');
  assert.equal(C.officeArea('南一處').area, C.officeArea('南二處').area, '前提：南區兩位不同區主管');
  assert.notEqual(C.officeArea('南一處').manager, C.officeArea('南二處').manager);
  /* 第二層：處長分段；查不到處長＝待補 */
  const north = pc[0];
  assert.deepEqual(dirSegs(north), [`北一處｜${D.head('北一處')}`, `北二處｜${D.head('北二處')}`, '北四處｜待補', '北五處｜陳玉原'], '北三處顯示併入北二處；v6 北五處在北四處之後');
  assert.equal(D.head('北四處'), '', '前提：北四處查不到處長');
  /* 第三層：秘書列；區主管、處長不再當一般列 */
  for (const root of [adm, biz]) {
    for (const r of rowsIn(sheet(root, 'project'))) {
      assert.ok(['行政', '秘書', '工讀生', '—'].includes(r['職稱']), r['職稱']);
    }
    for (const a of C.AREA_MANAGERS) assert.equal(findRows(sheet(root, 'project'), a.manager).length, 0, '區主管不當列');
    assert.equal(findRows(sheet(root, 'project'), D.head('北一處')).length, 0, '處長不當列');
  }
  const blocks = segBlocks(north);
  assert.deepEqual(blocks.map((b) => b.rows.map(nameCell)), [[], ['雙處人'], ['雙處人'], ['']],
    '兼兩處兩處各列一次；v6 行政（專北一）移到區主管直屬，北一處分段保留；北五處一個待補');
  assert.equal(findRows(north, '專北一')[0]['職稱'], '行政', '「清冊+公會對接」半形加號也算行政');
  assert.match(areaStats(north), /秘書 2 人.*待補 1 人.*規劃 3 人/s, '同區兼兩處只算一次（人數顯示在區主管分隔列）；v6 北五處待補 +1');
  assert.equal(north.querySelectorAll('tr[data-org-director], tr[data-org-direct-head]').length, 0, 'v7 沒有處長分隔列與直屬標題列');
  for (const td of north.querySelectorAll('td.ado2-od[data-org-od]')) assert.equal(td.textContent.trim(), td.dataset.orgOd);
  /* 待補秘書職缺保留在南二處 */
  const nan2 = pc[2];
  assert.deepEqual(dirSegs(nan2), [`南二處｜${D.head('南二處') || '待補'}`]);
  const vac = rowsIn(nan2);
  assert.equal(vac.length, 1);
  assert.deepEqual([vac[0]['狀態'], vac[0]['職稱']], ['待補', '—']);
  assert.match(areaStats(nan2), /秘書 0 人.*待補 1 人.*規劃 1 人/s);
  /* 未分區：不遺失人員 */
  assert.ok(dirSegs(pc[4]).includes(`外島一處｜${D.head('外島一處') || '待補'}`));
  assert.ok(rowsIn(pc[4]).map(nameOf).includes('無區者'));
  assert.ok(rowsIn(pc[4]).map(nameOf).includes('工讀甲'), '營業處空白的工讀生放未分區');
  /* 人力明細有、組織圖沒有 → 組織圖欄位唯讀；到職日用 hireDate */
  const only = findRows(proj, '明細才有')[0];
  assert.equal(only.tr.hasAttribute('data-org-row'), false);
  assert.equal(only['到職日'], '115年10月');
  /* 已離職、不在明細的不顯示 */
  for (const root of [adm, biz]) {
    assert.equal(findRows(root, '已離職者').length, 0);
    assert.equal(findRows(root, '不在明細').length, 0);
    assert.match(root.textContent, /1 人在人力明細查無資料，未列入分表：不在明細/);
  }
  /* v8：工讀生列在專案秘書所屬處（明細／組織圖營業處都是「工讀生」→ 未填營業處）；底部只留駐府 */
  const extra = sheet(adm, 'extra');
  assert.equal(findRows(extra, '工讀甲').length, 0);
  const intern = findRows(proj, '工讀甲')[0];
  assert.equal(intern['職稱'], '工讀生');
  assert.ok(intern.tr.classList.contains('is-intern'));
  assert.deepEqual(dirSegs(pc[4]).includes('未填營業處｜待補') || rowsIn(pc[4]).some((r) => nameOf(r) === '工讀甲'), true);
  assert.deepEqual([findRows(extra, '駐府甲')[0]['職稱'], findRows(extra, '駐府甲')[0]['主管']], ['秘書', '南組長']);
  assert.match(extra.querySelector('.ado2-stats').textContent, /駐府人員 1 人/);
  assert.equal(extra.querySelector('.ado2-stats').textContent.includes('工讀生'), false);
  /* 人數：雙處人只算一次；區主管、處長不計 */
  assert.match(rent.querySelector('.ado2-stats').textContent, /現有人力 3 人.*待補 0 人/s);
  assert.match(proj.querySelector('.ado2-stats').textContent, /現有人力 5 人.*待補 2 人.*規劃 7 人/s, 'v6 北五處待補 +1');
  assert.match(adm.querySelector('.ado2-total').textContent, /現有人力 9 人.*待補 2 人.*規劃 11 人/s);
  assert.match(adm.querySelector('.ado2-total').textContent, /工讀生 1 人（另計）/);
  /* 兩個區塊共用：人力明細、人工職稱各只發一次 */
  assert.equal(calls.filter((c) => c[0] === 'admin_points_view').length, 1);
  assert.equal(calls.filter((c) => c[0] === LIST_RPC).length, 1);
  assert.deepEqual(calls.find((c) => c[0] === LIST_RPC)[1], { p_token: 'tok-test' });
  /* 唯讀者：沒有任何列可點、沒有職稱選單 */
  for (const root of [adm, biz]) {
    assert.equal(root.querySelectorAll('[data-org-row]').length, 0);
    assert.equal(root.querySelectorAll('[data-org-title]').length, 0);
  }
  /* 頂部主管、PDF、閱畢知悉、備註照舊 */
  assert.ok(adm.querySelector('.ado2-leads .ado2-lead'));
  assert.ok(adm.querySelector('.ado2-doc'));
  assert.ok(adm.querySelector('[data-doc-ack]'));
  assert.equal(biz.querySelector('.ado2-doc'), null, '#biz-admin-org 照舊不放 PDF');
  assert.ok(adm.querySelector('.ado2-note'));
  /* 樣式注入：卡片桌機固定三欄（和原本租管部一樣）、平板兩欄、手機單欄，不改 CSS 檔 */
  const css = w.document.getElementById('ado2-t268-style').textContent;
  assert.doesNotMatch(css, /auto-fit|27rem/, '不再用 auto-fit 27rem（1600px 只剩兩欄）');
  assert.match(css, /\.ado2-sheet--rent, \.ado2-sheet--project \{ container-type: inline-size; \}/);
  assert.match(css, /\.ado2-cards \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/, '手機單欄');
  assert.match(css, /@container \(min-width: 38rem\) \{ \.ado2-cards \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \} \}/, '平板兩欄');
  assert.match(css, /@container \(min-width: 60rem\) \{ \.ado2-cards \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \} \}/, '桌機三欄');
  assert.match(css, /@supports not \(container-type: inline-size\)[\s\S]*@media \(min-width: 1200px\) \{ \.ado2-cards \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \} \}/, '舊瀏覽器以視窗寬度三欄');
  /* 三欄仍可讀：長文字換行、卡片內可橫向捲動不裁切、失敗提示不撐破 */
  assert.match(css, /\.ado2-card \.ado2-table-wrap \{ max-width: 100%; overflow-x: auto;/);
  assert.match(css, /\.ado2-card \.ado2-table td\.ado2-loc \{ white-space: normal;[^}]*overflow-wrap: anywhere; \}/);
  assert.match(css, /\.ado2-card \.ado2-tt-note, \.ado2-card \.ado2-tt-msg \{[^}]*max-width: 7rem;[^}]*overflow-wrap: anywhere; \}/);
});

test('buildSplit：沒有區主管設定（AdminPointsCore 缺少）全部放「未分區」，人員不遺失', () => {
  const { w } = makeDom({ noLogin: true, noCore: true });
  const m = w.AdminOrg.buildSplit(synthOrg(), synthStaff());
  assert.deepEqual(clone(m.projectAreas.map((a) => [a.area, a.manager])), [['未分區', '']]);
  const names = new Set(m.projectAreas.flatMap((a) => a.direct.concat(a.offices.flatMap((o) => o.rows))).filter((r) => r.kind === 'person').map((r) => r.name));
  assert.deepEqual([...names].sort(), ['南一秘', '專北一', '明細才有', '無區者', '雙處人', '工讀甲'].sort());
  assert.deepEqual(clone(m.projectAreas[0].direct.map((r) => r.name)), ['專北一'], '未分區的行政也放區主管直屬');
  assert.equal(m.counts.project, 5);
  assert.equal(m.projectAreas[0].open, 2, '南二處待補＋北五處合成待補');
  assert.equal(JSON.stringify(m).includes('"display"'), false, '沒有顯示用列');
});

test('職稱：預設自動判斷；人工指定優先；兼兩處同步；行政／秘書下拉只給組織圖編輯者', async () => {
  const store = new Map([['租北一', '秘書'], ['雙處人', '行政'], ['駐府甲', '行政'], ['工讀甲', '行政']]);
  const { w, adm, biz } = makeDom({ canEdit: true, titleStore: store });
  await wait();
  for (const root of [adm, biz]) {
    const t = (name) => findRows(root, name).map((r) => r['職稱']);
    assert.deepEqual(t('租北一'), ['秘書'], '人工指定優先於「清冊＋公會對接」');
    assert.deepEqual(t('租北二'), ['秘書']);
    assert.deepEqual(t('專北一'), ['行政'], '沒有人工指定 → 自動判斷');
    assert.deepEqual(t('雙處人'), ['行政'], '兼兩處同一筆；v6 同區的行政只在區主管直屬列一次');
    assert.deepEqual(t('駐府甲'), ['行政'], '駐府人員也支援');
    assert.deepEqual(t('工讀甲'), ['行政'], 'v7：工讀生也可人工指定職稱');
    /* 編輯者：在職人員都有選單（含只在人力明細的人；v7 起含工讀生）；待補沒有 */
    const sel = (name) => findRows(root, name).map((r) => r.tr.querySelector('select[data-org-title]'));
    for (const n of ['租北一', '租北二', '專北一', '雙處人', '駐府甲', '明細才有', '無區者', '南一秘']) {
      assert.ok(sel(n).every(Boolean), n + ' 有選單');
    }
    assert.ok(sel('工讀甲')[0], 'v7：工讀生也有選單');
    for (const r of rowsIn(root).filter((x) => x['狀態'] === '待補')) assert.equal(r.tr.querySelector('select'), null, '待補不判定');
    const s1 = sel('租北一')[0];
    assert.deepEqual(Array.from(s1.options).filter((o) => !o.hidden).map((o) => o.value), ['行政', '秘書', '工讀生'], 'v7：選項為行政、秘書、工讀生');
    assert.equal(s1.value, '秘書');
    assert.ok(s1.classList.contains('is-manual'));
    const s2 = sel('專北一')[0];
    assert.equal(s2.selectedOptions[0].textContent, '行政', '自動判斷顯示預設值');
    assert.equal(s2.value, '', '自動判斷選中隱藏的「自動」選項');
    assert.ok(s2.options[0].hidden && s2.options[0].disabled);
  }
  /* buildSplit 直接帶物件也可 */
  const m = w.AdminOrg.buildSplit(synthOrg(), synthStaff(), { 租北二: '行政', 專北一: '亂填' });
  const r = m.rent.flatMap((s) => s.rows);
  assert.equal(r.find((x) => x.name === '租北二').title, '行政');
  assert.equal(r.find((x) => x.name === '租北二').titleManual, true);
  const p = m.project.flatMap((o) => o.rows).find((x) => x.name === '專北一');
  assert.deepEqual([p.title, p.titleManual], ['行政', false], '不合法的值忽略、照自動判斷');
});

test('職稱存檔：選了就存、兩處同步、再選目前的預設值也存成人工指定；點選單不開編輯表單；重新整理後仍在', async () => {
  const store = new Map();
  const { w, calls, adm, biz } = makeDom({ canEdit: true, titleStore: store });
  await wait();
  const dual = findRows(sheet(adm, 'project'), '雙處人');
  const sel = dual[1].tr.querySelector('[data-org-title]');
  click(w, sel);
  assert.equal(adm.querySelector('[data-org-form]'), null, '點選單不觸發該列編輯表單');
  click(w, sel.options[1]);
  assert.equal(adm.querySelector('[data-org-form]'), null);
  change(w, sel, '行政');
  assert.ok(findRows(adm, '雙處人').every((r) => r.tr.querySelector('[data-org-title]').disabled), '儲存中停用');
  await wait(40);
  let sets = calls.filter((c) => c[0] === SET_RPC);
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0][1], { p_token: 'tok-test', p_name: '雙處人', p_title: '行政' });
  for (const root of [adm, biz]) {
    assert.deepEqual(findRows(root, '雙處人').map((r) => r.tr.querySelector('[data-org-title]').value), ['行政'], root.id + ' 改成行政後移到區主管直屬，只列一次');
    assert.ok(findRows(root, '雙處人')[0].tr.hasAttribute('data-org-direct'));
  }
  assert.equal(adm.querySelector('[data-org-form]'), null);
  /* 自動判斷為「行政」的人，再選「行政」→ 仍會存成人工指定 */
  const s2 = findRows(adm, '專北一')[0].tr.querySelector('[data-org-title]');
  assert.equal(s2.value, '');
  change(w, s2, '行政');
  await wait(40);
  sets = calls.filter((c) => c[0] === SET_RPC);
  assert.deepEqual(sets[1][1], { p_token: 'tok-test', p_name: '專北一', p_title: '行政' });
  assert.equal(findRows(adm, '專北一')[0].tr.querySelector('[data-org-title]').value, '行政');
  /* 只在人力明細的人也可改 */
  change(w, findRows(adm, '明細才有')[0].tr.querySelector('[data-org-title]'), '行政');
  await wait(40);
  assert.deepEqual([...store.entries()].sort(), [['專北一', '行政'], ['明細才有', '行政'], ['雙處人', '行政']].sort());
  /* 職稱存檔不寫組織圖 */
  assert.equal(calls.filter((c) => c[0] === 'admin_org_user_save' || c[0] === BIZ_RPC).length, 0);
  /* 開著編輯表單時改職稱：表單保留、輸入中的內容不遺失 */
  click(w, findRows(sheet(adm, 'rent'), '租北二')[0].tr);
  adm.querySelector('[data-org-form] [data-f="officeLocation"]').value = '輸入中';
  change(w, findRows(adm, '租北二')[0].tr.querySelector('[data-org-title]'), '行政');
  await wait(40);
  assert.equal(adm.querySelector('[data-org-form] [data-f="officeLocation"]').value, '輸入中');
  /* 重新整理（新頁面、同一個資料庫） */
  const again = makeDom({ canEdit: false, titleStore: store });
  await wait();
  for (const root of [again.adm, again.biz]) {
    assert.deepEqual(findRows(root, '雙處人').map((r) => r['職稱']), ['行政']);
    assert.deepEqual(findRows(root, '明細才有').map((r) => r['職稱']), ['行政']);
    assert.deepEqual(findRows(root, '租北二').map((r) => r['職稱']), ['行政']);
    assert.equal(root.querySelectorAll('[data-org-title]').length, 0, '非編輯者只看文字');
  }
});

test('職稱存檔失敗：資料庫未套用／權限／一般錯誤／空回應都提示並恢復原值；不用 localStorage', async () => {
  const missing = Object.assign(new Error('Could not find the function public.admin_org_staff_title_set(p_name, p_title, p_token) in the schema cache'), { code: 'PGRST202' });
  const cases = [
    [() => { throw missing; }, /資料庫尚未啟用職稱儲存功能，職稱未儲存/],
    [() => null, /資料庫尚未啟用職稱儲存功能，職稱未儲存/],
    [() => ({ ok: false, code: 'forbidden', error: '沒有修改職稱的權限' }), /沒有修改職稱的權限，職稱未儲存/],
    [() => ({ ok: false, code: 'not_found', error: '人力明細找不到這位在職人員' }), /人力明細找不到這位在職人員，職稱未儲存/],
    [() => { throw new Error('Supabase 連線逾時，請稍後再試'); }, /職稱未儲存：Supabase 連線逾時/]
  ];
  for (const [reply, re] of cases) {
    const { w, adm, biz } = makeDom({ canEdit: true, titleSet: reply });
    let ls = 0;
    const orig = w.Storage.prototype.setItem;
    w.Storage.prototype.setItem = function (...a) { ls++; return orig.apply(this, a); };
    await wait();
    change(w, findRows(sheet(adm, 'rent'), '租北一')[0].tr.querySelector('[data-org-title]'), '秘書');
    await wait(40);
    for (const root of [adm, biz]) {
      const s = findRows(root, '租北一')[0].tr.querySelector('[data-org-title]');
      assert.equal(s.value, '', '恢復原值（自動判斷）');
      assert.equal(s.selectedOptions[0].textContent, '行政');
      assert.equal(s.disabled, false);
      assert.match(findRows(root, '租北一')[0].tr.querySelector('[data-org-title-msg]').textContent, re);
    }
    assert.equal(ls, 0, '不用 localStorage');
    assert.equal(adm.querySelector('[data-org-form]'), null);
    /* 其他資料不受影響 */
    assert.equal(findRows(adm, '專北一')[0]['職稱'], '行政');
    assert.ok(adm.querySelector('[data-org-split]'));
  }
});

test('人工職稱讀取失敗（資料庫未套用）：照預設顯示、其他資料正常、之後不再重複請求', async () => {
  const missing = Object.assign(new Error('Could not find the function public.admin_org_staff_title_list(p_token) in the schema cache'), { code: 'PGRST202' });
  for (const [titleList, retry] of [[() => { throw missing; }, false], [() => null, false], [() => ({ ok: false, error: 'x' }), true]]) {
    const { w, calls, adm, biz } = makeDom({ canEdit: true, titleList });
    await wait();
    for (const root of [adm, biz]) {
      assert.ok(root.querySelector('[data-org-split]'));
      assert.equal(root.querySelector('[data-org-staff-msg]'), null, '不顯示人力明細讀取失敗');
      assert.equal(findRows(root, '租北一')[0]['職稱'], '行政');
      assert.equal(findRows(root, '租北二')[0]['職稱'], '秘書');
      assert.equal(findRows(root, '租北一')[0]['代理人'], '租北二');
      assert.ok(findRows(root, '租北一')[0].tr.querySelector('[data-org-title]'), '選單仍顯示預設職稱');
    }
    await w.AdminOrg.reload();
    const n = calls.filter((c) => c[0] === LIST_RPC).length;
    if (retry) assert.equal(n, 2, '一般錯誤：下次照常重試');
    else assert.equal(n, 1, '函式不存在：本頁不再重複請求');
  }
});

test('權限：業務主管專區有限編輯、一般使用者都只看文字；非編輯者硬送 change 也不呼叫寫入', async () => {
  const store = new Map([['租北二', '行政']]);
  const { w, calls, adm, biz } = makeDom({ canEdit: false, biz: true, titleStore: store });
  await wait();
  for (const root of [adm, biz]) {
    assert.equal(root.querySelectorAll('[data-org-title]').length, 0, root.id);
    assert.equal(findRows(root, '租北二')[0]['職稱'], '行政', '看得到人工職稱');
  }
  /* 有限編輯表單照舊、表單內沒有職稱 */
  click(w, findRows(sheet(biz, 'rent'), '租北二')[0].tr);
  const form = biz.querySelector('[data-org-form]');
  assert.deepEqual(Array.from(form.querySelectorAll('input,select')).map((e) => e.dataset.f), ['deputy', 'officeLocation']);
  assert.equal(calls.filter((c) => c[0] === SET_RPC).length, 0);
  /* 前端守門：非編輯者即使硬送 change 也不呼叫 */
  const fake = w.document.createElement('select');
  fake.setAttribute('data-org-title', '');
  fake.dataset.name = '租北二';
  fake.innerHTML = '<option>秘書</option>';
  biz.appendChild(fake);
  change(w, fake, '秘書');
  await wait(30);
  assert.equal(calls.filter((c) => c[0] === SET_RPC).length, 0);
});

test('編輯者：兼兩處只出一個表單、colspan 符合所在表格、保留完整營業處；存檔不寫顯示欄位、存後重讀人力明細', async () => {
  const { w, calls, adm, biz } = makeDom({ canEdit: true });
  await wait();
  const proj = sheet(adm, 'project');
  const dual = findRows(proj, '雙處人');
  assert.deepEqual(dual.map((r) => [r.tr.dataset.g, r.tr.dataset.i]), [['0', '2'], ['0', '2']], '用原始 gi、i');
  for (const tr of proj.querySelectorAll('tr[data-org-director]')) assert.equal(tr.hasAttribute('data-org-row'), false, '處長分段不可編輯');
  click(w, dual[1].tr);
  assert.equal(adm.querySelectorAll('[data-org-form]').length, 1, '只出現一個表單');
  assert.equal(biz.querySelectorAll('[data-org-form]').length, 0);
  assert.equal(adm.querySelector('.ado2-edit td').getAttribute('colspan'), String(H_PROJECT.length - 1), 'rowspan 佔第一欄，表單跨其餘 7 欄');
  const form = adm.querySelector('[data-org-form]');
  assert.equal(form.querySelector('[data-f="office"]').value, '北三處,北四處', '表單保留原始完整營業處');
  form.querySelector('[data-f="officeLocation"]').value = '板橋';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  const saves = calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(saves.length, 1);
  const want = synthOrg();
  want.groups[0].people[2] = { status: '在職', name: '雙處人', dept: '新北', joined: '115年08月', office: '北三處,北四處', deputy: '專北一', officeLocation: '板橋' };
  assert.deepEqual(saves[0][1].p_data, want, '只改該列；不含職稱、主管、區主管、處長');
  const json = JSON.stringify(saves[0][1].p_data.groups);
  for (const t of ['區主管', '處長', '"title"', '"leader"', w.OfficeDirectory.head('北一處')]) assert.equal(json.includes(t), false, t);
  assert.equal(calls.filter((c) => c[0] === 'admin_points_view').length, 2, '儲存成功後重讀人力明細');
  for (const root of [adm, biz]) {
    assert.equal(findRows(sheet(root, 'project'), '雙處人').every((r) => r['辦公室地點'] === '板橋'), true);
  }
  /* 租管部卡片 colspan＝8、工讀生及駐府＝9 */
  click(w, findRows(sheet(adm, 'rent'), '租北二')[0].tr);
  assert.equal(adm.querySelector('.ado2-edit td').getAttribute('colspan'), String(H_RENT.length));
  click(w, findRows(sheet(adm, 'extra'), '駐府甲')[0].tr);
  assert.equal(adm.querySelector('.ado2-edit td').getAttribute('colspan'), String(H_EXTRA.length));
});

test('編輯者：新增待補、刪除待補、離職都用原始 groups 位置', async () => {
  const { w, calls, adm } = makeDom({ canEdit: true });
  await wait();
  const adds = Array.from(adm.querySelectorAll('[data-org-act="add"]'));
  assert.deepEqual(adds.map((b) => b.dataset.g), ['0', '1']);
  click(w, adds[1]);
  adm.querySelector('[data-f="office"]').value = '高二處';
  assert.equal(adm.querySelector('.ado2-edit td').getAttribute('colspan'), '9');
  click(w, adm.querySelector('[data-org-act="save"]'));
  await wait(60);
  let s = calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(s[0][1].p_data.groups[1].people.slice(-1)[0].office, '高二處');
  /* 刪除南二處待補（原始 g=1, i=1） */
  const vac = rowsIn(sheet(adm, 'project')).find((r) => r['狀態'] === '待補' && r.tr.hasAttribute('data-org-row'));
  assert.deepEqual([vac.tr.dataset.g, vac.tr.dataset.i], ['1', '1']);
  click(w, vac.tr);
  assert.equal(adm.querySelector('.ado2-edit td').getAttribute('colspan'), String(H_PROJECT.length - 1));
  click(w, adm.querySelector('[data-org-act="delete"]'));
  await wait(60);
  s = calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(s.length, 2);
  assert.equal(s[1][1].p_data.groups[1].people.some((p) => p.office === '南二處'), false);
  /* 離職：租南一 */
  click(w, findRows(sheet(adm, 'rent'), '租南一')[0].tr);
  const sel = adm.querySelector('[data-f="status"]');
  change(w, sel, '離職');
  adm.querySelector('[data-f="leaveDate"]').value = '2026-12-29';
  click(w, adm.querySelector('[data-org-act="save"]'));
  await wait(60);
  s = calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(s.length, 3);
  assert.equal(s[2][1].p_leave.name, '租南一');
  assert.equal(s[2][1].p_leave.group, '南區行政組');
});

test('業務主管專區有限編輯：兼兩處只出一個表單，只改代理人／辦公室地點，營業處保留完整', async () => {
  const { w, calls, adm, biz } = makeDom({ canEdit: false, biz: true });
  await wait();
  assert.equal(adm.querySelectorAll('[data-org-row]').length, 0, '行政專區仍唯讀');
  const dual = findRows(sheet(biz, 'project'), '雙處人');
  click(w, dual[0].tr);
  assert.equal(biz.querySelectorAll('[data-org-form]').length, 1);
  assert.equal(biz.querySelector('.ado2-edit td').getAttribute('colspan'), String(H_PROJECT.length - 1));
  const form = biz.querySelector('[data-org-form]');
  assert.deepEqual(Array.from(form.querySelectorAll('input,select')).map((e) => e.dataset.f), ['deputy', 'officeLocation']);
  assert.match(form.textContent, /北三處,北四處/);
  form.querySelector('[data-f="deputy"]').value = '租北一';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  const s = calls.filter((c) => c[0] === BIZ_RPC);
  assert.equal(s.length, 1);
  const want = synthOrg();
  want.groups[0].people[2].deputy = '租北一';
  assert.deepEqual(s[0][1].p_data, want);
  assert.equal(calls.filter((c) => c[0] === 'admin_points_view').length, 2);
});

test('人力明細讀取失敗：清楚提示、顯示組織圖原始分組、不分類、不拋錯', async () => {
  for (const variant of [{ staffFail: true }, { staff: () => null }]) {
    const ctx = makeDom({ canEdit: true, ...variant });
    if (variant.staff) {
      const orig = ctx.w.skyfunAuth.rpc;
      ctx.w.skyfunAuth.rpc = async (n, a) => (n === 'admin_points_view' ? { ok: false, error: 'x' } : orig(n, a));
    }
    await wait();
    for (const root of [ctx.adm, ctx.biz]) {
      assert.match(root.querySelector('[data-org-staff-msg]').textContent, /人力明細讀取失敗/);
      assert.equal(root.querySelector('[data-org-split]'), null);
      assert.ok(root.querySelector('.ado2-groups'));
      assert.match(root.textContent, /不在明細/, '保留組織資料');
      assert.deepEqual(headersOf(root.querySelector('.ado2-group table')), H_FALLBACK);
      assert.equal(root.querySelector('[data-org-sheet]'), null, '沒有分表');
      assert.equal(root.querySelector('[data-org-title]'), null, '沒有職稱選單');
      const titles = rowsIn(root.querySelector('.ado2-groups')).map((r) => r['職稱']);
      assert.ok(titles.length && titles.every((t) => t === '—'), '不判定職稱');
    }
    click(ctx.w, ctx.adm.querySelector('[data-org-row]'));
    assert.equal(ctx.adm.querySelector('.ado2-edit td').getAttribute('colspan'), '9');
  }
});

test('未登入：不發請求、不顯示錯誤；AdminPointsCore／OfficeDirectory 缺少不崩潰', async () => {
  const a = makeDom({ noLogin: true });
  await wait();
  assert.equal(a.calls.length, 0);
  assert.equal(a.w.document.querySelector('[data-org-staff-msg]'), null);
  assert.ok(a.adm.querySelector('.ado2-groups'), '初始畫面沿用預設內容');

  const b = makeDom({ noCore: true, noDir: true });
  await wait();
  const proj = sheet(b.adm, 'project');
  assert.deepEqual(areasIn(proj).map(areaHead), ['未分區｜待補']);
  assert.ok(dirSegs(areasIn(proj)[0]).every((t) => /｜待補$/.test(t) || t === '北五處｜陳玉原'), '查不到處長填待補（北五處用畫面設定的處長）');
  assert.equal(rowsIn(proj).filter((r) => r['狀態'] === '在職').length, 7, '雙處人兩列＋其他 4 人＋工讀甲');
  assert.ok(sheet(b.adm, 'rent'));
});

/** v3 瀑布流：jsdom 沒有版面，假造尺寸（卡片高度＝60＋每列 30＋表單 200；隱藏區塊寬 0）與 ResizeObserver */
function fakeLayout(o) {
  const opt = o || {};
  const st = { ros: [], styleWrites: 0 };
  return {
    st,
    setup(w) {
      const hiddenUp = (el) => { for (let n = el; n; n = n.parentElement) if (n.classList && n.classList.contains('hidden')) return true; return false; };
      w.HTMLElement.prototype.getBoundingClientRect = function () {
        if (hiddenUp(this)) return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
        let h = 20;
        if (this.classList.contains('ado2-card')) h = 60.4 + this.querySelectorAll('tr').length * 30 + (this.querySelector('[data-org-form]') ? 200 : 0);
        return { width: 900, height: h, top: 0, left: 0, right: 900, bottom: h };
      };
      if (opt.noRO) { delete w.ResizeObserver; return; }
      w.ResizeObserver = class {
        constructor(cb) { this.cb = cb; this.els = new Set(); st.ros.push(this); }
        observe(el) { this.els.add(el); }
        unobserve(el) { this.els.delete(el); }
        disconnect() { this.els.clear(); }
        fire() { this.cb([...this.els].map((target) => ({ target })), this); }
      };
    }
  };
}
const spanOf = (el) => el.style.gridRowEnd;
const wantSpan = (el) => `span ${Math.ceil(el.getBoundingClientRect().height)}`;

test('v8 租管部改寬表：不再使用卡片瀑布流；專案秘書寬表也不受瀑布流影響', async () => {
  const L = fakeLayout();
  const { w, adm, biz } = makeDom({ setup: L.setup });
  await wait();
  for (const root of [adm, biz]) {
    for (const mod of ['rent', 'project']) {
      const sh = sheet(root, mod);
      assert.equal(sh.querySelector('.ado2-cards, .is-masonry, [data-org-card]'), null, `${root.id} ${mod} 沒有卡片／瀑布流`);
      assert.ok(sh.querySelector('table.ado2-wide'), `${root.id} ${mod} 是寬表`);
      assert.equal(sh.querySelector('[style*="grid-row"]'), null, '寬表沒被寫入 grid-row');
    }
    assert.equal(sheet(root, 'extra').querySelector('.is-masonry'), null, '駐府表照舊');
  }
  assert.deepEqual(rentBodies(sheet(adm, 'rent')).map(rentHead), rentBodies(sheet(biz, 'rent')).map(rentHead));
  assert.deepEqual(areasIn(sheet(adm, 'project')).map(areaHead), areasIn(sheet(biz, 'project')).map(areaHead));
});

test('v8 租管部寬表：開啟編輯表單、輸入中不失焦不掉字、取消後關閉', async () => {
  const { w, adm } = makeDom({ canEdit: true });
  await wait();
  const row = findRows(sheet(adm, 'rent'), '租北二')[0];
  click(w, row.tr);
  const form = adm.querySelector('[data-org-form]');
  assert.ok(form.closest('table.ado2-wide'));
  const input = form.querySelector('[data-f="officeLocation"]');
  input.focus();
  input.value = '輸入中';
  const name = form.querySelector('[data-f="name"]');
  if (name) {
    name.value = '';
    click(w, form.querySelector('[data-org-act="save"]'));
    const f2 = adm.querySelector('[data-org-form]');
    assert.ok(f2, '失敗仍留在表單');
    assert.equal(f2.querySelector('[data-f="officeLocation"]').value, '輸入中', '輸入內容保留');
  }
  click(w, adm.querySelector('[data-org-act="cancel"]'));
  assert.equal(adm.querySelector('[data-org-form]'), null);
  assert.ok(adm.querySelectorAll('[data-org-title]').length > 0);
});

test('v8 寬表：量測丟錯不影響資料顯示', async () => {
  const b = makeDom({ setup: (win) => { win.HTMLElement.prototype.getBoundingClientRect = () => { throw new Error('x'); }; } });
  await wait();
  assert.ok(rentBodies(sheet(b.adm, 'rent')).length >= 2);
  assert.ok(rowsIn(sheet(b.adm, 'project')).length > 0);
});

test('reload 同時重抓組織圖、人力明細、人工職稱；index.html 快取參數改為 -t268-v10', async () => {
  const { w, calls } = makeDom({});
  await wait();
  await w.AdminOrg.reload();
  assert.equal(calls.filter((c) => c[0] === 'admin_org_get').length, 2);
  assert.equal(calls.filter((c) => c[0] === 'admin_points_view').length, 2);
  assert.equal(calls.filter((c) => c[0] === LIST_RPC).length, 2);
  assert.match(HTML, /js\/admin-org\.js\?v=20261218-bizorg1-20261224-t230-t268-v10"/);
  assert.equal((HTML.match(/js\/admin-org\.js\?v=/g) || []).length, 1, '只載入一次');
});

test('v4 專案秘書寬表：滿版單一表格、表頭一次、字回正常、sticky 表頭與手機框內捲動 CSS；租管部 CSS 維持原樣', async () => {
  const { w, adm, biz } = makeDom({ canEdit: true });
  await wait();
  for (const root of [adm, biz]) {
    const proj = sheet(root, 'project');
    assert.ok(proj.hasAttribute('data-org-wide'));
    const wrap = proj.querySelector('[data-org-wide-wrap]');
    assert.ok(wrap && wrap.classList.contains('ado2-table-wrap'));
    const table = wrap.querySelector('table.ado2-wide');
    assert.ok(table);
    assert.equal(table.tHead.rows.length, 1);
    assert.equal(table.querySelectorAll('tbody thead, tbody tr th[scope="col"]').length, 0, '各區不再重複表頭');
    /* 每一列（含分隔列、待補、編輯表單）都對齊 8 欄；rowspan 佔用的第一欄算進去 */
    for (const tb of table.tBodies) {
      let carry = 0;
      for (const tr of tb.rows) {
        let span = Array.from(tr.cells).reduce((n, c) => n + Number(c.getAttribute('colspan') || 1), 0);
        if (carry > 0) { span += 1; carry -= 1; }
        const od = tr.querySelector(':scope > td.ado2-od[rowspan]');
        if (od) carry = Number(od.getAttribute('rowspan') || 1) - 1;
        assert.equal(span, H_PROJECT.length, tr.textContent.trim().slice(0, 20));
      }
      assert.equal(carry, 0, 'rowspan 在 tbody 結束時用完');
    }
    assert.equal(wrap.classList.contains('is-boxed'), false, 'v4b 不再改成框內上下捲動');
    /* 區分隔列：人數統計緊接在區主管名稱後面（同一個左側 bar 內，名稱在前） */
    for (const bar of table.querySelectorAll('tr.ado2-area .ado2-area-bar')) {
      assert.deepEqual(Array.from(bar.children).map((c) => c.className), ['ado2-area-name', 'ado2-area-stats']);
    }
  }
  assert.equal(w.document.querySelectorAll('[data-org-float-head]').length, 0, 'jsdom 量不到尺寸 → 不出浮動表頭');
  /* 編輯表單在寬表內 colspan＝7（rowspan 佔第一欄） */
  click(w, findRows(sheet(adm, 'project'), '專北一')[0].tr);
  const form = sheet(adm, 'project').querySelector('.ado2-edit td');
  assert.equal(form.getAttribute('colspan'), '7');
  assert.ok(form.closest('table.ado2-wide'));
  const css = w.document.getElementById('ado2-t268-style').textContent;
  assert.match(css, /\.ado2-wide \{ min-width: 52rem; font-size: 15px; \}/, '正常字體（px，不受較小的根字級影響）、手機最小寬度可左右捲動');
  assert.match(css, /\.ado2-wide td \{ padding: 0\.4rem 0\.5rem; font-size: 15px; vertical-align: middle; \}/);
  assert.match(css, /\.ado2-wide thead th \{ font-size: 14px;/);
  assert.match(css, /\.ado2-wide-wrap \{ max-width: 100%; overflow-x: auto; overflow-y: hidden; max-height: none;/, '只左右捲動、不限高度、不在框內上下捲動');
  assert.doesNotMatch(css, /max-height: (?!none)[^;]*;[^}]*\}|78vh|is-boxed|--ado2-sticky-top/, '不再有高度限制與框內捲動');
  assert.doesNotMatch(css, /position: sticky; top:/, '原表頭不再 sticky（被 .app-shell 擋住），改用浮動副本');
  assert.match(css, /\.ado2-area-bar \{[^}]*justify-content: flex-start;[^}]*position: sticky; left: 1rem;/, '區分隔列名稱＋人數放左側，左右捲動也看得到');
  assert.match(css, /\.ado2-float-head \{ position: fixed;[^}]*pointer-events: none;/, '浮動表頭不擋點擊');
  assert.match(css, /@supports \(overflow: clip\) \{ \.adz-org\.ado2 \{ overflow: clip; \} \}/, '頁面本身不橫向捲動');
  assert.match(css, /\.ado2-wide tr\.ado2-area th \{ background: var\(--og-ink\);/, '區主管深色分隔列');
  assert.doesNotMatch(css, /\.ado2-card[^{]*\.ado2-wide|\.ado2-wide[^{]*\.ado2-card/, '寬表與卡片樣式互不影響');
  /* 租管部卡片樣式原封不動（版面、字體、瀑布流） */
  for (const re of [
    /\.ado2-sheet--rent, \.ado2-sheet--project \{ container-type: inline-size; \}/,
    /\.ado2-card \.ado2-table \{ font-size: 0\.72rem; \}/,
    /\.ado2-cards\.is-masonry \{ grid-auto-rows: 1px; grid-auto-flow: row dense; \}/,
    /@container \(min-width: 60rem\) \{ \.ado2-cards \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \} \}/
  ]) assert.match(css, re);
  const rent = sheet(adm, 'rent');
  assert.ok(rent.querySelector('[data-org-wide-wrap] table.ado2-wide'), 'v8 租管部也是寬表');
  assert.deepEqual(rentBodies(rent).map(rentHead), ['北區行政組｜北組長', '南區行政組｜南組長']);
  assert.equal(sheet(adm, 'extra').querySelector('.ado2-wide'), null, '駐府人員維持原表');
});

test('v4b 浮動表頭：原表頭捲出導覽列上方才顯示副本（body 上、fixed、不可點），跟著左右捲動；不重畫原表格；重畫後清掉舊副本', async () => {
  const { w, adm, biz } = makeDom({
    canEdit: true,
    setup(win) {
      const nav = win.document.createElement('nav');
      nav.id = 'app-chrome';
      nav.style.position = 'sticky';
      nav.style.top = '0px';
      win.document.body.prepend(nav);
      win.__headTop = 300; /* 原表頭在畫面中 */
      const R = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
      const orig = win.HTMLElement.prototype.getBoundingClientRect;
      win.HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.id === 'app-chrome') return R(0, 0, 1440, 52.3);
        if (!this.closest('#admin-org')) return orig.call(this); /* #biz-admin-org 當作隱藏中的頁面（寬度 0） */
        if (this.matches('[data-org-wide-wrap]')) return R(24, win.__headTop, 1100, 2268);
        if (this.matches('table.ado2-wide')) return R(24, win.__headTop, 1100, 2268);
        if (this.matches('table.ado2-wide > thead')) return R(24, win.__headTop, 1100, 40);
        if (this.matches('table.ado2-wide > thead th')) return R(24, win.__headTop, 1100 / 7, 40);
        return orig.call(this);
      };
    }
  });
  await wait();
  const floats = () => Array.from(w.document.querySelectorAll('[data-org-float-head]'));
  assert.equal(floats().filter((f) => !f.hidden).length, 0, '表頭還在畫面內 → 不顯示副本');
  const before = sheet(adm, 'project');
  const wrap = before.querySelector('[data-org-wide-wrap]');
  /* 往下捲：原表頭跑到導覽列上方 */
  w.__headTop = -800;
  wrap.scrollLeft = 0;
  w.dispatchEvent(new w.Event('scroll'));
  await wait(40);
  assert.equal(floats().length, 2, 'v8：#admin-org 的租管部與專案秘書寬表各一份副本');
  const f = floats().find((el) => Array.from(el.querySelectorAll('thead th')).map((th) => th.textContent).join() === H_PROJECT.join());
  assert.ok(f, '專案秘書浮動表頭');
  assert.equal(f.parentElement, w.document.body, '放在 body（避開 .app-shell 的 backdrop-filter）');
  assert.equal(f.hidden, false);
  assert.equal(f.getAttribute('aria-hidden'), 'true');
  assert.equal(f.style.top, '53px', 'top＝導覽列高度');
  assert.equal(f.style.left, '24px');
  assert.equal(f.style.width, '1100px');
  assert.deepEqual(Array.from(f.querySelectorAll('thead th')).map((th) => th.textContent), H_PROJECT);
  assert.equal(f.querySelectorAll('col').length, H_PROJECT.length, '欄寬照原表頭');
  assert.equal(f.querySelectorAll('select, input, button, [data-org-act]').length, 0, '副本沒有可操作的元素');
  assert.equal(sheet(adm, 'project'), before, '捲動不重畫原表格');
  assert.equal(before.querySelectorAll('table.ado2-wide thead').length, 1, '原表格 DOM 不變');
  /* 框內左右捲動 → 副本跟著位移 */
  wrap.scrollLeft = 120;
  wrap.dispatchEvent(new w.Event('scroll'));
  await wait(40);
  assert.equal(f.firstElementChild.style.transform, 'translateX(-120px)');
  /* 捲過整張表 → 隱藏 */
  w.__headTop = -2300;
  w.dispatchEvent(new w.Event('scroll'));
  await wait(40);
  assert.equal(f.hidden, true, '表格已捲出畫面');
  /* 捲回去、點列打開編輯（重畫）→ 舊副本移除，編輯照常 */
  w.__headTop = -800;
  w.dispatchEvent(new w.Event('scroll'));
  await wait(40);
  assert.equal(f.hidden, false);
  click(w, findRows(sheet(adm, 'project'), '專北一')[0].tr);
  await wait(40);
  assert.ok(sheet(adm, 'project').querySelector('.ado2-edit td[colspan="7"]'), '編輯表單照常打開');
  assert.equal(f.isConnected, false, '舊副本已移除');
  assert.equal(floats().length, 2, '新表格重新產生副本');
  assert.equal(sheet(biz, 'project').querySelector('[data-org-wide-wrap]') !== null, true);
});

test('v4c 浮動表頭 top 依導覽列實際可見位置：可見→下緣、捲走或隱藏→0、.gc-top 也算、其他元素不算', async () => {
  const { w, adm } = makeDom({
    canEdit: true,
    setup(win) {
      const nav = win.document.createElement('nav');
      nav.id = 'app-chrome';
      nav.className = 'app-chrome';
      nav.style.position = 'sticky';
      nav.style.top = '0px';
      win.document.body.prepend(nav);
      const other = win.document.createElement('div'); /* 不是導覽列的 sticky 元素不列入 */
      other.id = 'other-sticky';
      other.style.position = 'sticky';
      win.document.body.prepend(other);
      win.__navRect = [0, 62];
      win.__headTop = -800;
      const R = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
      const orig = win.HTMLElement.prototype.getBoundingClientRect;
      win.HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.id === 'app-chrome') return R(0, win.__navRect[0], 1440, win.__navRect[1]);
        if (this.id === 'other-sticky') return R(0, 0, 1440, 200);
        if (this.classList.contains('gc-top')) return R(0, 0, 1440, 70.2);
        if (!this.closest('#admin-org')) return orig.call(this);
        if (this.matches('[data-org-wide-wrap], table.ado2-wide')) return R(24, win.__headTop, 1100, 2268);
        if (this.matches('table.ado2-wide > thead')) return R(24, win.__headTop, 1100, 40);
        if (this.matches('table.ado2-wide > thead th')) return R(24, win.__headTop, 1100 / 7, 40);
        return orig.call(this);
      };
    }
  });
  await wait();
  const shown = () => Array.from(w.document.querySelectorAll('[data-org-float-head]')).filter((f) => !f.hidden);
  const scroll = async () => { w.dispatchEvent(new w.Event('scroll')); await wait(40); };
  await scroll();
  assert.equal(shown().length, 2, 'v8 兩張寬表都有副本');
  assert.equal(shown()[0].style.top, '62px', '導覽列可見 → 放在下緣');
  /* 實測：導覽列跟著頁面捲走（bottom 為負） → 放到畫面最上方 */
  w.__navRect = [-500, 62];
  await scroll();
  assert.ok(shown().every((f) => f.style.top === '0px'), '導覽列已捲出畫面 → top=0');
  /* 捲走一半 → 放在可見下緣 */
  w.__navRect = [-40, 62];
  await scroll();
  assert.ok(shown().every((f) => f.style.top === '22px'));
  /* 導覽列隱藏 → 0 */
  w.__navRect = [0, 62];
  w.document.getElementById('app-chrome').classList.add('hidden');
  await scroll();
  assert.ok(shown().every((f) => f.style.top === '0px'), '導覽列隱藏 → top=0');
  /* .gc-top 也列入 */
  const gc = w.document.createElement('header');
  gc.className = 'gc-top';
  gc.style.position = 'sticky';
  w.document.body.prepend(gc);
  await scroll();
  assert.ok(shown().every((f) => f.style.top === '71px'), '.gc-top 可見 → 放在其下緣');
  assert.ok(adm);
});

test('admin-org.js：新加的程式不寫死人名、不用 localStorage、不改 CSS 檔', () => {
  /* v9：區主管顯示覆寫常數是唯一允許出現人名的地方 */
  const t268 = ORG_JS.slice(ORG_JS.indexOf('/* ===== T-268')).replace(/const AREA_MANAGER_DISPLAY = \[[^\]]*\];/, '');
  for (const n of ['侯思廷', '童翊桓', '李芷琳', '郭涵菲', '林敬國', '葉建志', '葉芮恩', '林昕伶', '涂雅雯', '吳震', '曾胥焱']) {
    assert.equal(t268.includes(n), false, n);
  }
  assert.equal(/localStorage|sessionStorage/.test(ORG_JS), false);
  assert.match(ORG_JS, /AdminPointsCore/);
  assert.match(ORG_JS, /OfficeDirectory/);
});

/* v5：北三處在專案秘書寬表併入北二處（只改顯示分組，不改資料） */
const mergeOrg = () => ({
  title: '行政管理部｜測試', lead: [], note: '',
  groups: [{ name: '北區行政組', lead: '北組長', people: [
    { status: '在職', name: '只北二', dept: '新北', joined: '115年01月', office: '北二處', deputy: '' },
    { status: '在職', name: '只北三', dept: '新北', joined: '115年02月', office: '北三處', deputy: '' },
    { status: '在職', name: '北三北四', dept: '新北', joined: '115年03月', office: '北三處 北四處', deputy: '', officeLocation: '中華路' },
    { status: '在職', name: '北二北三', dept: '新北', joined: '115年04月', office: '北二處,北三處', deputy: '' },
    { status: '待補', name: '', dept: '新北', joined: '', office: '北二處,北三處', deputy: '' },
    { status: '待補', name: '', dept: '新北', joined: '', office: '北三處', deputy: '' },
    { status: '待補', name: '', dept: '新北', joined: '', office: '北四處', deputy: '' }
  ] }]
});
const mergeStaff = () => ['只北二', '只北三', '北三北四', '北二北三'].map((name, i) => ({
  name, status: '在職', kind: '正職', region: '新北', office: mergeOrg().groups[0].people[i].office, project: '', leader: '北組長'
}));

test('v5 北三處併入北二處：同一處、處長沿用 OfficeDirectory.head、同處去重、北四處保留、人數只算一次、原資料不變', async () => {
  const org = mergeOrg();
  const staff = mergeStaff();
  const { w, calls, adm, biz } = makeDom({ org, staff, canEdit: true });
  await wait();
  const D = w.OfficeDirectory;
  assert.ok(D.head('北二處'), '前提：北二處有處長');
  assert.equal(D.head('北四處'), '', '前提：北四處查不到處長');
  /* buildSplit 直接驗證：不改傳入的 data／staff */
  const data0 = mergeOrg();
  const staff0 = mergeStaff();
  const m = w.AdminOrg.buildSplit(data0, staff0);
  assert.deepEqual(data0, mergeOrg(), '原始 data 不變');
  assert.deepEqual(staff0, mergeStaff(), '原始 staff 不變');
  const offs = m.project.map((o) => o.office);
  assert.equal(offs.includes('北三處'), false, '沒有北三處分組');
  assert.deepEqual(offs.filter((o) => o === '北二處').length, 1, '只有一個北二處分組');
  const n2 = m.project.find((o) => o.office === '北二處');
  const n4 = m.project.find((o) => o.office === '北四處');
  assert.equal(n2.director, D.head('北二處'));
  const names = (o) => clone(o.rows.filter((r) => r.kind === 'person').map((r) => r.name));
  assert.deepEqual(names(n2).sort(), ['只北二', '只北三', '北三北四', '北二北三'].sort(), '北二處每人一次');
  assert.equal(n2.rows.filter((r) => r.kind === 'vacancy').length, 2, '北二處待補：兼北二北三的職缺只一列＋北三處職缺');
  assert.equal(new Set(n2.rows.map((r) => r.key)).size, n2.rows.length, '北二處內沒有重複列');
  assert.deepEqual(names(n4), ['北三北四'], '北四處維持原樣');
  assert.equal(n4.rows.filter((r) => r.kind === 'vacancy').length, 1);
  assert.equal(n4.director, '');
  assert.ok(n2.rows.every((r) => r.office === '北二處' && (r.kind !== 'person' || r.leader === D.head('北二處'))));
  assert.deepEqual([m.counts.project, m.counts.projectOpen, m.counts.now, m.counts.open], [4, 4, 4, 4], '人數只算一次（v6 含北五處合成待補 1）');
  const areaNow = m.projectAreas.reduce((n, a) => n + a.now, 0);
  assert.ok(areaNow >= 4 && areaNow <= 5, '區人數：同區去重（北二處、北四處分屬不同區時兼兩處的人各區算一次）');

  for (const root of [adm, biz]) {
    const proj = sheet(root, 'project');
    const segs = areasIn(proj).flatMap(dirSegs);
    assert.deepEqual(segs.filter((t) => /^北[二三]處/.test(t)), [`北二處｜${D.head('北二處')}`], root.id);
    assert.ok(segs.includes('北四處｜待補'));
    assert.equal(findRows(proj, '北二北三').length, 1, '同處只列一次');
    assert.equal(findRows(proj, '只北三').length, 1);
    assert.equal(findRows(proj, '北三北四').length, 2, '北二處＋北四處');
    assert.equal(rowsIn(proj).filter((r) => r['狀態'] === '待補').length, 4, '待補列保留且不重複（＋北五處合成待補）');
    assert.match(root.querySelector('.ado2-total').textContent, /現有人力 4 人.*待補 4 人.*規劃 8 人/s);
  }
  /* 編輯：表單保留原始完整營業處，存檔只改該列 */
  const proj = sheet(adm, 'project');
  click(w, findRows(proj, '北三北四')[0].tr);
  const form = adm.querySelector('[data-org-form]');
  assert.equal(adm.querySelectorAll('[data-org-form]').length, 1);
  assert.equal(form.querySelector('[data-f="office"]').value, '北三處 北四處', '表單保留原始營業處');
  form.querySelector('[data-f="officeLocation"]').value = '板橋';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  const saves = calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(saves.length, 1);
  const want = mergeOrg();
  want.groups[0].people[2].officeLocation = '板橋';
  assert.deepEqual(saves[0][1].p_data, want, '儲存保留北三處、北四處原始資料');
  assert.deepEqual(org, mergeOrg(), '測試用原始 org 不變');
  /* 職稱下拉：合併後仍可改，北二北三只有一個選單 */
  const sel = findRows(sheet(adm, 'project'), '北二北三').map((r) => r.tr.querySelector('[data-org-title]'));
  assert.equal(sel.length, 1);
  assert.ok(sel[0]);
});

test('admin-org.js v5：合併只在專案秘書分組，不寫死人名、不改 OfficeDirectory／DEFAULT', () => {
  const t268 = ORG_JS.slice(ORG_JS.indexOf('/* ===== T-268'));
  assert.match(t268, /PROJECT_OFFICE_MERGE = \{ '北三處': '北二處' \}/);
  assert.equal(t268.includes('涂雅雯'), false);
  assert.match(ORG_JS, /'劉婷昱', '新北', '115年08月', '北三處 北四處'/, 'DEFAULT 資料維持原樣');
});

test('資料快照：人數、職稱、三層結構、北四處處長待補、人員不遺失', { skip: !FIXTURE && '沒有資料快照' }, async () => {
  const { w, adm, biz } = makeDom({ org: FIXTURE.org.data, staff: FIXTURE.staff, canEdit: true });
  await wait();
  const m = w.AdminOrg.buildSplit(FIXTURE.org.data, FIXTURE.staff);
  assert.deepEqual([m.counts.rent, m.counts.project, m.counts.intern, m.counts.resident, m.counts.open], [11, 21, 4, 1, 3], 'v6：待補 2＋北五處 1');
  assert.equal(m.missing.length, 0);
  const titled = new Map();
  m.rent.flatMap((s) => s.rows).concat(m.project.flatMap((o) => o.rows)).filter((r) => r.kind === 'person').forEach((r) => titled.set(r.name, r.title));
  assert.equal([...titled.values()].filter((t) => t === '行政').length, 10);
  assert.equal([...titled.values()].filter((t) => t === '秘書').length, 22);
  /* 三層：每位專案秘書都在 projectAreas，數量與分處版相同 */
  const areaPeopleRows = m.projectAreas.flatMap((a) => a.direct.concat(a.offices.flatMap((o) => o.rows))).filter((r) => r.kind === 'person');
  const areaPeople = new Set(areaPeopleRows.filter((r) => !r.intern).map((r) => r.name));
  assert.equal(new Set(areaPeopleRows.filter((r) => r.intern).map((r) => r.name)).size, 4, 'v8：4 位工讀生列在各區營業處，另計');
  assert.equal(areaPeople.size, 21);
  assert.equal(m.projectAreas.reduce((n, a) => n + a.offices.length, 0), m.project.length);
  const C = w.AdminPointsCore;
  const D = w.OfficeDirectory;
  /* v10：桃竹彰嘉區（畫面拆區）排在中區後面 */
  const order = m.projectAreas.filter((a) => a.area !== '未分區').map((a) => (a.area === SPLIT_AREA
    ? C.AREA_MANAGERS.findIndex((x) => x.area === '中區') + 0.5
    : C.AREA_MANAGERS.findIndex((x) => x.area === a.area && shownMgr(x.area, x.manager) === a.manager)));
  assert.ok(order.every((x) => x >= 0), JSON.stringify(order));
  assert.deepEqual(clone(order), clone(order).sort((a, b) => a - b), '依 AREA_MANAGERS 順序');
  for (const a of m.projectAreas) for (const o of a.offices) {
    const want = C.officeArea(o.office);
    if (a.area === '未分區') assert.equal(want, null, o.office);
    else assert.deepEqual(shownArea(want, o.office), [a.area, a.manager], o.office);
  }
  for (const root of [adm, biz]) {
    const proj = sheet(root, 'project');
    const areas = areasIn(proj);
    assert.ok(areas.length >= 4);
    assert.equal(proj.querySelectorAll('thead').length, 1, '表頭只出現一次');
    /* 區順序照資料（AREA_MANAGERS）；分隔列人數＝該區秘書（去重）／待補 */
    assert.deepEqual(areas.map(areaHead), clone(m.projectAreas.map((a) => `${a.area}｜${a.manager || '待補'}`)));
    m.projectAreas.forEach((a, i) => assert.match(areaStats(areas[i]), new RegExp(`秘書 ${a.now} 人.*待補 ${a.open} 人.*規劃 ${a.now + a.open} 人`, 's')));
    const segs = areas.flatMap(dirSegs);
    assert.ok(segs.includes('北四處｜待補'));
    for (const t of segs) {
      const [o, d] = t.split('｜');
      assert.equal(d, o === '北五處' ? '陳玉原' : (D.head(o) || '待補'), t);
    }
    const lin = findRows(proj, '劉婷昱');
    assert.equal(lin.length, 2, '兼兩處兩處各列一次');
    /* v5：北三處併入北二處；劉婷昱在北二處、北四處各一列 */
    assert.equal(segs.some((t) => t.startsWith('北三處')), false, '沒有北三處分段');
    assert.equal(segs.filter((t) => t.startsWith('北二處')).length, 1);
    assert.ok(segs.includes(`北二處｜${D.head('北二處')}`));
    const n2 = m.project.find((o) => o.office === '北二處');
    const n4 = m.project.find((o) => o.office === '北四處');
    for (const n of ['高慈惠', '劉婷昱']) assert.equal(n2.rows.filter((r) => r.name === n).length, 1, n);
    assert.equal(n4.rows.filter((r) => r.name === '劉婷昱').length, 1);
    assert.equal(rowsIn(proj).filter((r) => r['狀態'] === '在職' && r['職稱'] !== '工讀生').length, 23, '21 人＋兩位兼兩處');
    assert.equal(rowsIn(proj).filter((r) => r['狀態'] === '在職' && r['職稱'] === '工讀生').length, 4, 'v8：4 位工讀生列在所屬營業處');
    const rent = sheet(root, 'rent');
    const rentRows = rowsIn(rent);
    assert.equal(rentRows.length, 11);
    const leads = new Set(FIXTURE.org.data.groups.map((g) => g.lead));
    assert.ok(rentRows.every((r) => leads.has(r['主管'])), '租管部主管＝各區小組長');
    assert.deepEqual(rentBodies(rent).map(rentHead), FIXTURE.org.data.groups.filter((g) => rentRows.length).map((g) => `${g.name}｜${g.lead}`));
    const extra = rowsIn(sheet(root, 'extra'));
    assert.equal(extra.length, 1, 'v8 底部只留駐府');
    assert.equal(extra.filter((r) => r['職稱'] === '工讀生').length, 0);
    assert.equal(rowsIn(proj).filter((r) => r['職稱'] === '工讀生').length, 4);
    assert.equal(findRows(root, '王思涵').length, 0);
    assert.match(root.querySelector('.ado2-total').textContent, /現有人力 33 人.*待補 3 人.*規劃 36 人/s, 'v6：北五處待補 +1');
    /* v6：北五處在北四處之後、宜一處之前，一個合成待補；行政（實際顯示職稱）列在區主管分隔列正下方 */
    const nSegs = dirSegs(areas[0]);
    assert.equal(nSegs.indexOf('北五處｜陳玉原'), nSegs.indexOf('北四處｜待補') + 1);
    assert.equal(nSegs.indexOf(`宜一處｜${D.head('宜一處')}`), nSegs.indexOf('北五處｜陳玉原') + 1);
    assert.equal(proj.querySelectorAll('tr[data-org-synthetic]').length, 1);
    /* v10：新竹、嘉義的行政改列桃竹彰嘉區（第 3 區）直屬；台中留在中區 */
    assert.equal(areaHead(areas[2]), `${SPLIT_AREA}｜${SPLIT_MGR}`);
    const want = new Map([['吳羽涵', 0], ['張庭筠', 2], ['郭沛琳', 1], ['温馨', 2]]);
    for (const [n, ai] of want) {
      const rs = findRows(proj, n);
      assert.equal(rs.length, 1, n);
      assert.ok(rs[0].tr.hasAttribute('data-org-direct'), n + ' 區主管直屬');
      assert.equal(rs[0].tr.closest('tbody'), areas[ai], n + ' 所在區');
    }
    m.projectAreas.forEach((a, i) => assert.match(areaStats(areas[i]), new RegExp(`秘書 ${a.now} 人`)));
  }
});

/* ===== v6：北五處（畫面設定）＋ 行政列在區主管直屬 ===== */
const v6Org = () => ({
  title: '行政管理部｜測試', lead: [], note: '',
  groups: [
    { name: '北區行政組', lead: '北組長', people: [
      { status: '在職', name: '行北一', dept: '台北', joined: '113年01月', office: '北一處', deputy: '' },
      { status: '在職', name: '雙行', dept: '新北', joined: '114年01月', office: '北二處 宜一處', deputy: '', officeLocation: '板橋' },
      { status: '在職', name: '跨區行', dept: '宜蘭', joined: '115年01月', office: '宜一處 竹一處', deputy: '' },
      { status: '在職', name: '宜秘', dept: '宜蘭', joined: '115年02月', office: '宜一處', deputy: '' },
      { status: '在職', name: '租北', dept: '新北', joined: '115年02月', office: '租賃管理部', deputy: '' }
    ] },
    { name: '中區行政組', lead: '中組長', people: [
      { status: '在職', name: '竹秘', dept: '新竹', joined: '115年03月', office: '竹一處', deputy: '' },
      { status: '待補', name: '', dept: '新竹', joined: '', office: '竹一處', deputy: '' },
      { status: '在職', name: '工讀乙', dept: '新竹', joined: '115年03月', office: '工讀生', deputy: '' }
    ] }
  ]
});
const ADMIN_PROJECT = '清冊＋公會對接';
const v6Staff = (org) => (org || v6Org()).groups.flatMap((g) => g.people).filter((p) => p.status === '在職').map((p) => ({
  name: p.name, status: '在職', kind: p.office === '工讀生' ? '工讀生' : '正職', region: p.dept, office: p.office,
  project: /行/.test(p.name) ? ADMIN_PROJECT : '', leader: ''
}));
/** 一區 tbody 的列序：area／head:小標示／direct:姓名／dir:處｜處長／row:姓名／vac／synthetic */
const layoutOf = (tb) => Array.from(tb.rows).filter((tr) => !tr.classList.contains('ado2-edit')).map((tr) => {
  if (tr.classList.contains('ado2-area')) return 'area';
  const n = nameCell(tr).replace('（唯讀）', '');
  const od = tr.querySelector('td.ado2-od');
  const tag = od && od.textContent.trim() ? `[${od.textContent.trim()}]` : '';
  if (tr.hasAttribute('data-org-office-empty')) return `${tag}empty`;
  if (tr.hasAttribute('data-org-synthetic')) return `${tag}synthetic`;
  if (tr.classList.contains('is-open')) return `${tag}vac`;
  return `${tag}${tr.hasAttribute('data-org-direct') ? 'direct' : 'row'}:${n}`;
});

test('v6 版面：行政在區主管分隔列正下方（處長分段之前）、同區一次、兼兩區兩區各一次；北五處｜陳玉原 在北四處後宜一處前、一個待補', async () => {
  const { w, adm, biz } = makeDom({ org: v6Org(), staff: v6Staff(), canEdit: false });
  await wait();
  const D = w.OfficeDirectory;
  for (const root of [adm, biz]) {
    const areas = areasIn(sheet(root, 'project'));
    assert.deepEqual(layoutOf(areas[0]), [
      'area', '[區主管直屬]direct:行北一', 'direct:雙行', 'direct:跨區行',
      `[北一處｜${D.head('北一處')}]empty`, `[北二處｜${D.head('北二處')}]empty`, '[北五處｜陳玉原]synthetic', `[宜一處｜${D.head('宜一處')}]row:宜秘`
    ], root.id + ' v7 北區：直屬在區主管分隔列正下方；處長底下的人都移走仍保留一列處所｜處長');
    assert.deepEqual(layoutOf(areas[1]), ['area', '[區主管直屬]direct:跨區行', `[竹一處｜${D.head('竹一處')}]row:竹秘`, 'vac'], root.id + ' 中區');
    assert.equal(areaHead(areas[1]), '桃竹彰嘉區｜賴重丞', 'v10：竹一處改列桃竹彰嘉區；資料沒有其他中區處所時，部別宜蘭的行政照所屬營業處放這一區');
    /* v7：沒有直屬標題列、沒有處長分隔列；空處所列一格顯示處所｜處長、其餘合併、不可編輯 */
    assert.equal(areas[0].querySelector('tr[data-org-direct-head], tr[data-org-director]'), null);
    const empty = areas[0].querySelectorAll('tr[data-org-office-empty]');
    assert.equal(empty.length, 2);
    for (const tr of empty) {
      assert.equal(tr.cells.length, 2);
      assert.equal(tr.cells[1].getAttribute('colspan'), String(H_PROJECT.length - 1));
      assert.equal(tr.hasAttribute('data-org-row'), false);
    }
    /* 人數：區內去重、總數只算一次；北五處待補 +1 */
    assert.match(areaStats(areas[0]), /秘書 4 人.*待補 1 人.*規劃 5 人/s);
    assert.match(areaStats(areas[1]), /秘書 2 人.*待補 1 人.*規劃 3 人/s);
    assert.match(sheet(root, 'project').querySelector('.ado2-stats').textContent, /現有人力 5 人.*待補 2 人.*規劃 7 人/s);
    assert.match(root.querySelector('.ado2-total').textContent, /現有人力 6 人.*待補 2 人.*規劃 8 人/s);
    /* 租管部不變；v8 工讀乙改列專案秘書未填營業處 */
    assert.deepEqual(rowsIn(sheet(root, 'rent')).map(nameOf), ['租北']);
    assert.equal(rowsIn(sheet(root, 'extra')).length, 0);
    assert.equal(findRows(sheet(root, 'project'), '工讀乙')[0]['職稱'], '工讀生');
    assert.equal(sheet(root, 'rent').querySelector('[data-org-direct], [data-org-synthetic]'), null);
  }
  /* 和「全部當秘書」比：人數完全相同（只換位置） */
  const m = w.AdminOrg.buildSplit(v6Org(), v6Staff());
  const all = Object.fromEntries(['行北一', '雙行', '跨區行'].map((n) => [n, '秘書']));
  const m0 = w.AdminOrg.buildSplit(v6Org(), v6Staff(), all);
  assert.deepEqual(clone(m.counts), clone(m0.counts));
  assert.deepEqual(clone(m.projectAreas.map((a) => [a.now, a.open])), clone(m0.projectAreas.map((a) => [a.now, a.open])));
  assert.equal(m0.projectAreas.every((a) => a.direct.length === 0), true);
  assert.deepEqual(clone(m.projectAreas[0].direct.map((r) => r.name)), ['行北一', '雙行', '跨區行']);
});

test('v6 北五處：只畫面設定不改 data；資料已有北五處待補或人員時不重複；合成待補不可點、不存回', async () => {
  const org = v6Org();
  const { w, calls, adm, biz } = makeDom({ org, staff: v6Staff(), canEdit: true });
  await wait();
  const data0 = v6Org();
  const m = w.AdminOrg.buildSplit(data0, v6Staff());
  assert.deepEqual(data0, v6Org(), '不改傳入的 data');
  const n5 = m.project.find((o) => o.office === '北五處');
  assert.equal(n5.director, '陳玉原');
  assert.equal(n5.rows.length, 1);
  assert.deepEqual([n5.rows[0].kind, n5.rows[0].synthetic, n5.rows[0].gi, n5.rows[0].i], ['vacancy', true, null, null]);
  for (const root of [adm, biz]) {
    const syn = root.querySelectorAll('tr[data-org-synthetic]');
    assert.equal(syn.length, 1, root.id);
    assert.equal(syn[0].hasAttribute('data-org-row'), false, '合成待補不可編輯');
    assert.equal(syn[0].querySelector('select'), null);
    assert.equal(syn[0].querySelector('td.ado2-st').textContent.trim(), '待補');
    click(w, syn[0]);
    assert.equal(root.querySelector('[data-org-form]'), null, '點合成待補不開表單');
  }
  /* 編輯其他列存檔：p_data 只改該列、不含北五處 */
  click(w, findRows(sheet(adm, 'project'), '宜秘')[0].tr);
  const form = adm.querySelector('[data-org-form]');
  assert.equal(form.querySelector('[data-f="office"]').value, '宜一處');
  form.querySelector('[data-f="officeLocation"]').value = '宜蘭';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  const saves = calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(saves.length, 1);
  const want = v6Org();
  want.groups[0].people[3].officeLocation = '宜蘭';
  assert.deepEqual(saves[0][1].p_data, want);
  assert.equal(JSON.stringify(saves[0][1].p_data).includes('北五處'), false);
  assert.deepEqual(org, v6Org());

  /* 資料已有北五處待補 → 不再合成，待補只算一次 */
  const withVac = v6Org();
  withVac.groups[0].people.push({ status: '待補', name: '', dept: '新北', joined: '', office: '北五處', deputy: '' });
  const a = w.AdminOrg.buildSplit(withVac, v6Staff());
  const a5 = a.project.find((o) => o.office === '北五處');
  assert.equal(a5.rows.length, 1);
  assert.equal(a5.rows[0].synthetic, undefined, '用資料原有的待補');
  assert.equal(a.counts.open, m.counts.open, '待補總數不變');
  assert.equal(a.project.filter((o) => o.office === '北五處').length, 1);
  /* 資料已有北五處人員 → 不補待補，處長仍為設定值 */
  const withMan = v6Org();
  withMan.groups[0].people.push({ status: '在職', name: '五處秘', dept: '新北', joined: '115年09月', office: '北五處', deputy: '' });
  const b = w.AdminOrg.buildSplit(withMan, v6Staff(withMan));
  const b5 = b.project.find((o) => o.office === '北五處');
  assert.deepEqual(clone(b5.rows.map((r) => [r.kind, r.name, r.leader])), [['person', '五處秘', '陳玉原']]);
  assert.equal(b.counts.open, m.counts.open - 1);
  /* 資料已有北五處待補時，畫面上也只有一列、可編輯（原始位置） */
  const c = makeDom({ org: withVac, staff: v6Staff(), canEdit: true });
  await wait();
  const proj = sheet(c.adm, 'project');
  assert.equal(proj.querySelectorAll('tr[data-org-synthetic]').length, 0);
  assert.equal(areasIn(proj).flatMap(dirSegs).filter((t) => t.startsWith('北五處')).length, 1);
  const vacRows = Array.from(proj.querySelectorAll('tr.is-open'));
  assert.ok(vacRows.some((tr) => tr.dataset.g === '0' && tr.dataset.i === '5'), '北五處原始待補可編輯');
});

test('v6 職稱改選：成功→重畫並換位置（行政↔秘書）；失敗維持原位置；直屬列可照常編輯；兩邊同步', async () => {
  const store = new Map();
  let failNext = false;
  const opts = { org: v6Org(), staff: v6Staff(), canEdit: true, titleStore: store };
  opts.titleSet = (args) => {
    if (failNext) { failNext = false; return { ok: false, error: '測試失敗' }; }
    store.set(args.p_name, args.p_title);
    return { ok: true, name: args.p_name, title: args.p_title };
  };
  const { w, calls, adm, biz } = makeDom(opts);
  await wait();
  const D = w.OfficeDirectory;
  const north = () => layoutOf(areasIn(sheet(adm, 'project'))[0]);
  /* 秘書 → 行政：移到區主管直屬 */
  change(w, findRows(adm, '宜秘')[0].tr.querySelector('[data-org-title]'), '行政');
  await wait(40);
  for (const root of [adm, biz]) {
    const l = layoutOf(areasIn(sheet(root, 'project'))[0]);
    assert.ok(l.some((x) => x.endsWith('direct:宜秘')) && !l.includes(`[宜一處｜${D.head('宜一處')}]row:宜秘`), root.id);
    assert.ok(l.findIndex((x) => x.endsWith('direct:宜秘')) < l.indexOf(`[北一處｜${D.head('北一處')}]empty`));
    assert.match(areaStats(areasIn(sheet(root, 'project'))[0]), /秘書 4 人.*待補 1 人/s, '人數不變');
  }
  /* 行政 → 秘書：回到處長底下 */
  change(w, findRows(adm, '行北一')[0].tr.querySelector('[data-org-title]'), '秘書');
  await wait(40);
  const l = north();
  assert.ok(l.includes(`[北一處｜${D.head('北一處')}]row:行北一`), '行政→秘書：回到北一處，第一欄顯示北一處｜處長');
  assert.equal(l.some((x) => x.endsWith('direct:行北一')), false);
  /* 兼兩區的行政改成秘書：兩區都回到各處底下 */
  change(w, findRows(adm, '跨區行')[0].tr.querySelector('[data-org-title]'), '秘書');
  await wait(40);
  assert.deepEqual(findRows(sheet(adm, 'project'), '跨區行').map((r) => r.tr.hasAttribute('data-org-direct')), [false, false]);
  assert.match(areaStats(areasIn(sheet(adm, 'project'))[1]), /秘書 2 人/);
  /* 存檔失敗：維持原位置並提示 */
  const before = north();
  failNext = true;
  change(w, findRows(adm, '雙行')[0].tr.querySelector('[data-org-title]'), '秘書');
  await wait(40);
  assert.deepEqual(north(), before, '失敗維持原位置');
  const dual = findRows(adm, '雙行');
  assert.equal(dual.length, 1);
  assert.ok(dual[0].tr.hasAttribute('data-org-direct'));
  assert.match(dual[0].tr.textContent, /測試失敗，職稱未儲存/);
  assert.equal(dual[0].tr.querySelector('[data-org-title]').selectedOptions[0].textContent, '行政', '選單恢復原值');
  /* 直屬列可照常編輯：表單一個、保留完整營業處、存檔只改該列 */
  click(w, dual[0].tr);
  assert.equal(adm.querySelectorAll('[data-org-form]').length, 1);
  const form = adm.querySelector('[data-org-form]');
  assert.equal(form.querySelector('[data-f="office"]').value, '北二處 宜一處');
  form.querySelector('[data-f="officeLocation"]').value = '三重';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  const want = v6Org();
  want.groups[0].people[1].officeLocation = '三重';
  assert.deepEqual(calls.filter((c) => c[0] === 'admin_org_user_save').map((c) => c[1].p_data), [want]);
  assert.deepEqual([...store.entries()].sort(), [['宜秘', '行政'], ['行北一', '秘書'], ['跨區行', '秘書']].sort());
});

test('v6 業務主管專區有限編輯：直屬列可改代理人／辦公室地點，合成待補不可點；寬表表頭仍只一份', async () => {
  const { w, calls, biz } = makeDom({ org: v6Org(), staff: v6Staff(), canEdit: false, biz: true });
  await wait();
  const proj = sheet(biz, 'project');
  assert.equal(proj.querySelectorAll('thead').length, 1);
  assert.equal(proj.querySelector('tr[data-org-synthetic]').hasAttribute('data-org-row'), false);
  const r = findRows(proj, '跨區行');
  assert.equal(r.length, 2, '北區、中區直屬各一列');
  click(w, r[1].tr);
  assert.equal(biz.querySelectorAll('[data-org-form]').length, 1, '兼兩區只出一個表單');
  const form = biz.querySelector('[data-org-form]');
  assert.ok(form.hasAttribute('data-org-limited'));
  form.querySelector('[data-f="officeLocation"]').value = '羅東';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  const saves = calls.filter((c) => c[0] === BIZ_RPC);
  assert.equal(saves.length, 1);
  const want = v6Org();
  want.groups[0].people[2].officeLocation = '羅東';
  assert.deepEqual(saves[0][1].p_data, want);
});

test('admin-org.js v6：北五處是畫面設定常數；行政判斷用實際顯示職稱、不寫死行政人名；快取 -t268-v10', () => {
  assert.match(ORG_JS, /PROJECT_OFFICE_EXTRA = \[\{ office: '北五處', director: '陳玉原', plan: 1 \}\]/);
  const t268 = ORG_JS.slice(ORG_JS.indexOf('/* ===== T-268'));
  for (const n of ['吳羽涵', '張庭筠', '郭沛琳', '温馨']) assert.equal(t268.includes(n), false, n);
  assert.match(ORG_JS, /r\.title === '行政'/);
  assert.match(HTML, /js\/admin-org\.js\?v=20261218-bizorg1-20261224-t230-t268-v10"/);
  assert.doesNotMatch(HTML, /admin-org\.js\?v=[^"]*t268-v5"/);
  assert.doesNotMatch(HTML, /admin-org\.js\?v=[^"]*t268-v8"/);
  assert.doesNotMatch(HTML, /admin-org\.js\?v=[^"]*t268-v9"/);
});

/* ===== v7（2026-12-31）：職稱下拉加「工讀生」；專案秘書寬表拿掉處長分隔列，改第一欄「處所｜處長」 ===== */
const optsOf = (sel) => Array.from(sel.options).filter((o) => !o.hidden).map((o) => o.value);

test('v7 版面：專案秘書寬表沒有處長分隔列與直屬標題列；第一欄「處所｜處長」同處所只在第一列顯示；區主管直屬在區主管分隔列正下方；租管部不變', async () => {
  const { w, adm, biz } = makeDom({ org: FIXTURE ? FIXTURE.org.data : synthOrg(), staff: FIXTURE ? FIXTURE.staff : synthStaff(), canEdit: true });
  await wait();
  for (const root of [adm, biz]) {
    const proj = sheet(root, 'project');
    assert.equal(proj.querySelectorAll('tr[data-org-director], tr.ado2-dir, tr[data-org-direct-head], tr.ado2-direct').length, 0, root.id + ' 無處長分隔列、無直屬標題列');
    assert.equal(proj.textContent.includes('區主管直屬（行政）'), false, '拿掉「區主管直屬（行政）」標題列');
    assert.equal(headersOf(proj.querySelector('table'))[0], '處所｜處長');
    for (const tb of areasIn(proj)) {
      const rows = Array.from(tb.rows);
      assert.ok(rows[0].classList.contains('ado2-area'), '每區第一列仍是區主管深色分隔列');
      assert.match(areaStats(tb), /秘書 \d+ 人/);
      let prev = null;
      let seenOffice = false;
      for (const tr of rows.slice(1)) {
        assert.ok(tr.cells.length === H_PROJECT.length || tr.cells.length === H_PROJECT.length - 1 || tr.cells.length === 2, '資料列 8 欄、rowspan 後續 7 欄、或空處所列');
        const od = odOf(tr);
        if (tr.hasAttribute('data-org-direct')) {
          assert.equal(seenOffice, false, '區主管直屬排在各處之前');
          assert.ok(od === '區主管直屬' || od === '', od);
        } else {
          seenOffice = true;
          if (od) assert.match(od, /^.+｜.+$/, od);
        }
        if (od) assert.notEqual(od, prev, '同處所不重複顯示');
        if (od) prev = od;
        else assert.ok(prev, '第一列一定顯示處所｜處長');
      }
      /* 區主管直屬若有，第一列緊接區主管分隔列且顯示「區主管直屬」 */
      const direct = rows.filter((tr) => tr.hasAttribute('data-org-direct'));
      if (direct.length) {
        assert.equal(rows[1], direct[0]);
        assert.equal(odOf(direct[0]), '區主管直屬');
        for (const tr of direct.slice(1)) assert.equal(odOf(tr), '');
      }
    }
    /* 待補列屬於某個 rowspan 組合併儲存格 */
    for (const tr of proj.querySelectorAll('tr.is-open')) {
      const od = tr.querySelector('td.ado2-od') || tr.closest('tbody').querySelector('td.ado2-od[data-org-od]');
      assert.ok(od, '待補列所在組有處所合併格');
    }
    /* 租管部寬表：沒有處所｜處長欄 */
    assert.deepEqual(headersOf(sheet(root, 'rent').querySelector('table')), H_RENT);
    assert.equal(sheet(root, 'rent').querySelector('td.ado2-od'), null);
  }
});

test('v7 北五處處長顯示「陳玉原」', async () => {
  const { w, adm } = makeDom({ canEdit: false });
  await wait();
  const ods = Array.from(sheet(adm, 'project').querySelectorAll('td.ado2-od[data-org-od]')).map((t) => t.dataset.orgOd);
  assert.ok(ods.includes('北五處｜陳玉原'), ods.join(','));
  assert.equal(adm.textContent.includes('陳玉圓'), false);
  assert.doesNotMatch(ORG_JS, /陳玉圓/);
});

test('v8 工讀生：留在專案秘書所屬處、排在秘書之後、不算秘書人數；改回秘書仍在原處', async () => {
  const store = new Map();
  const { w, calls, adm, biz } = makeDom({ canEdit: true, titleStore: store });
  await wait();
  const internSel = findRows(sheet(adm, 'project'), '工讀甲')[0].tr.querySelector('select[data-org-title]');
  assert.ok(internSel, '工讀生列有下拉');
  assert.deepEqual(optsOf(internSel), ['行政', '秘書', '工讀生']);
  assert.equal(internSel.selectedOptions[0].textContent, '工讀生');
  assert.match(adm.querySelector('.ado2-total').textContent, /工讀生 1 人（另計）/);
  change(w, findRows(sheet(adm, 'project'), '雙處人')[0].tr.querySelector('[data-org-title]'), '工讀生');
  await wait(40);
  assert.deepEqual(calls.filter((c) => c[0] === SET_RPC).map((c) => c[1]), [{ p_token: 'tok-test', p_name: '雙處人', p_title: '工讀生' }]);
  for (const root of [adm, biz]) {
    const dual = findRows(sheet(root, 'project'), '雙處人');
    assert.equal(dual.length, 2, root.id + ' 仍列在原本兩處');
    assert.ok(dual.every((r) => r['職稱'] === '工讀生' && r.tr.classList.contains('is-intern')));
    assert.equal(findRows(sheet(root, 'extra'), '雙處人').length, 0);
    assert.match(root.querySelector('.ado2-total').textContent, /工讀生 2 人（另計）/);
  }
  const m = w.AdminOrg.buildSplit(synthOrg(), synthStaff(), Object.fromEntries(store));
  const m0 = w.AdminOrg.buildSplit(synthOrg(), synthStaff());
  assert.equal(m.counts.intern, m0.counts.intern + 1);
  assert.equal(m.counts.project, m0.counts.project - 1, '工讀生不算入專案秘書人數');
  assert.equal(m.counts.now, m0.counts.now - 1, '工讀生另計，不算現有人力');
  const n2 = m.project.find((o) => o.office === '北二處');
  const names = n2.rows.map((r) => r.name || r.kind);
  assert.ok(names.indexOf('雙處人') > names.findIndex((n) => n && n !== '雙處人' && n !== 'vacancy') || n2.rows.filter((r) => r.intern).every((r, i, a) => n2.rows.indexOf(r) >= n2.rows.filter((x) => x.kind === 'person' && !x.intern).length), '工讀生排在秘書之後');
  change(w, findRows(sheet(adm, 'project'), '工讀甲')[0].tr.querySelector('[data-org-title]'), '秘書');
  await wait(40);
  assert.equal(findRows(sheet(adm, 'project'), '工讀甲')[0]['職稱'], '秘書');
  assert.match(adm.querySelector('.ado2-total').textContent, /工讀生 1 人（另計）/, '雙處人仍是工讀生');
  change(w, findRows(sheet(adm, 'project'), '雙處人')[0].tr.querySelector('[data-org-title]'), '秘書');
  await wait(40);
  assert.equal(findRows(sheet(adm, 'project'), '雙處人').length, 2);
  assert.equal(findRows(sheet(adm, 'project'), '雙處人')[0]['職稱'], '秘書');
  assert.match(adm.querySelector('.ado2-total').textContent, /工讀生 0 人（另計）/);
});

test('v8 工讀生：非編輯者不顯示下拉；存檔失敗維持原職稱；資料庫回傳 display_title=工讀生 可讀取', async () => {
  const ro = makeDom({ canEdit: false, titleStore: new Map([['雙處人', '工讀生']]) });
  await wait();
  const dual = findRows(sheet(ro.adm, 'project'), '雙處人');
  assert.equal(dual.length, 2);
  assert.equal(dual[0]['職稱'], '工讀生');
  assert.equal(findRows(sheet(ro.adm, 'extra'), '雙處人').length, 0);
  assert.equal(ro.adm.querySelectorAll('[data-org-title]').length, 0);
  const bad = makeDom({ canEdit: true, titleSet: () => ({ ok: false, code: 'invalid_title', error: '職稱只能選「行政」或「秘書」' }) });
  await wait();
  change(bad.w, findRows(sheet(bad.adm, 'project'), '雙處人')[0].tr.querySelector('[data-org-title]'), '工讀生');
  await wait(40);
  assert.equal(findRows(sheet(bad.adm, 'project'), '雙處人').length, 2, '失敗維持原位置');
  assert.equal(findRows(sheet(bad.adm, 'project'), '雙處人')[0]['職稱'], '秘書');
  assert.match(findRows(sheet(bad.adm, 'project'), '雙處人')[0].tr.textContent, /職稱未儲存/);
});

test('v8 專案秘書分組：白／淺米交替、組首分隔 class、rowspan 合併處所格、區主管直屬淺藍；空處所也是一塊', async () => {
  const { w, adm } = makeDom({ canEdit: true });
  await wait();
  const css = w.document.getElementById('ado2-t268-style').textContent;
  assert.match(css, /#faf6ee/);
  assert.match(css, /2px solid #d9c9a3/);
  assert.match(css, /text-align: center; vertical-align: middle/);
  const proj = sheet(adm, 'project');
  for (const tb of areasIn(proj)) {
    const groups = [];
    let cur = null;
    for (const tr of Array.from(tb.rows).slice(1)) {
      if (tr.classList.contains('is-group-start') || tr.hasAttribute('data-org-office-empty')) {
        cur = { start: tr, rows: [tr] };
        groups.push(cur);
      } else if (cur && !tr.classList.contains('ado2-edit')) cur.rows.push(tr);
    }
    groups.forEach((g, i) => {
      assert.ok(g.start.classList.contains('ado2-grp') && g.start.classList.contains('is-group-start'));
      assert.equal(g.start.classList.contains('is-alt'), i % 2 === 1, '區內交替，從白開始');
      const od = g.start.querySelector('td.ado2-od[data-org-od]');
      assert.ok(od, '組首有合併處所格');
      const span = Number(od.getAttribute('rowspan') || 1);
      assert.equal(span, g.rows.length, od.dataset.orgOd + ' rowspan＝組內列數');
      for (const tr of g.rows.slice(1)) assert.equal(tr.querySelector('td.ado2-od'), null, '後續列不再重複處所格');
      if (g.start.hasAttribute('data-org-direct') || od.classList.contains('is-direct')) assert.ok(od.classList.contains('is-direct'));
    });
  }
  /* 打開編輯表單後 rowspan 加 1 */
  const dual = findRows(proj, '雙處人')[0];
  const od = dual.tr.querySelector('td.ado2-od') || (() => {
    let p = dual.tr.previousElementSibling;
    while (p && !p.querySelector('td.ado2-od[rowspan]')) p = p.previousElementSibling;
    return p && p.querySelector('td.ado2-od[rowspan]');
  })();
  const before = Number(od.getAttribute('rowspan') || 1);
  click(w, dual.tr);
  const od2 = sheet(adm, 'project').querySelector(`td.ado2-od[data-org-od="${od.dataset.orgOd}"]`);
  assert.equal(Number(od2.getAttribute('rowspan') || 1), before + 1, '編輯表單列計入 rowspan');
});

/* ===== v9（2026-12-31）：北區區主管只在行政人力明細顯示為「王凱靖」，共用 AREA_MANAGERS 不改 ===== */
test('v9 北區區主管顯示「王凱靖」：只改行政人力明細畫面；共用常數仍是郭涵菲；資料改成別的名字不覆寫', async () => {
  const { w, adm, biz } = makeDom({ canEdit: false });
  await wait();
  const C = w.AdminPointsCore;
  for (const root of [adm, biz]) {
    const heads = areasIn(sheet(root, 'project')).map(areaHead);
    assert.ok(heads.includes('北區｜王凱靖'), root.id + ' ' + heads.join(','));
    assert.equal(heads.includes('北區｜郭涵菲'), false, root.id);
  }
  /* 共用常數未改：行政點數、區主管範圍篩選仍讀到原本設定 */
  assert.equal(C.AREA_MANAGERS.find((m) => m.area === '北區').manager, '郭涵菲');
  assert.equal(C.officeArea('北一處').manager, '郭涵菲');
  assert.match(CORE_JS, /\{ manager: '郭涵菲', area: '北區'/);
  assert.doesNotMatch(CORE_JS, /王凱靖/);
  /* buildSplit 的分區結果才是顯示名；其他區照共用設定 */
  const m = w.AdminOrg.buildSplit(synthOrg(), synthStaff());
  assert.equal(m.projectAreas.find((a) => a.area === '北區').manager, '王凱靖');
  for (const a of m.projectAreas.filter((x) => x.area !== '北區' && x.area !== '未分區')) {
    assert.ok(C.AREA_MANAGERS.some((x) => x.area === a.area && x.manager === a.manager), a.area + a.manager);
  }
  /* 共用資料之後改成別人：照新名字顯示，不被覆寫 */
  const renamed = makeDom({ canEdit: false, setup: (win) => { win.AdminPointsCore.AREA_MANAGERS.find((x) => x.area === '北區').manager = '新主管'; } });
  await wait();
  const heads2 = areasIn(sheet(renamed.adm, 'project')).map(areaHead);
  assert.ok(heads2.includes('北區｜新主管'), heads2.join(','));
  assert.equal(heads2.some((h) => h.includes('王凱靖')), false);
});

/* ===== v10（2026-12-31）：(1) 中區拆出「桃竹彰嘉區｜賴重丞」（只限畫面）；(2) 組織圖編輯者可直接刪除待補（含北五處合成待補） ===== */
const v10Org = () => ({
  title: '行政管理部｜測試', lead: [], note: '', keepTop: { a: 1 },
  groups: [{ name: '中區行政組', lead: '中組長', people: [
    { status: '在職', name: '桃行', dept: '桃園市', joined: '113年01月', office: '桃一處', deputy: '' },
    { status: '在職', name: '竹行', dept: '新竹', joined: '113年02月', office: '竹一處 中一處', deputy: '' },
    { status: '在職', name: '中行', dept: '臺中', joined: '113年03月', office: '中一處 彰一處', deputy: '' },
    { status: '在職', name: '嘉行', dept: '', joined: '113年04月', office: '嘉一處', deputy: '' },
    { status: '在職', name: '嘉縣行', dept: '嘉義縣', joined: '113年05月', office: '中二處', deputy: '' },
    { status: '在職', name: '中秘', dept: '台中', joined: '114年01月', office: '中二處', deputy: '' },
    { status: '在職', name: '桃秘', dept: '桃園', joined: '114年02月', office: '桃一處', deputy: '' },
    { status: '在職', name: '彰工讀', dept: '彰化', joined: '114年03月', office: '彰一處', deputy: '' },
    { status: '待補', name: '', dept: '新竹', joined: '', office: '竹一處', deputy: '' },
    { status: '待補', name: '', dept: '台中', joined: '', office: '中一處', deputy: '' }
  ] }]
});
const v10Staff = (org) => (org || v10Org()).groups.flatMap((g) => g.people).filter((p) => p.status === '在職').map((p) => ({
  name: p.name, status: '在職', kind: /工讀/.test(p.name) ? '工讀生' : '正職', region: p.dept, office: p.office,
  project: /行/.test(p.name) ? ADMIN_PROJECT : '', leader: ''
}));

test('v10 桃竹彰嘉區：桃／竹／彰／嘉各處拆出、排在中區後；中二處留中區；直屬行政依部別分區、同一人一次、leader 同步；人數重算、總數不變', async () => {
  const { w, adm, biz } = makeDom({ org: v10Org(), staff: v10Staff(), canEdit: false });
  await wait();
  const C = w.AdminPointsCore;
  const D = w.OfficeDirectory;
  const mid = C.officeArea('中一處').manager;
  const m = w.AdminOrg.buildSplit(v10Org(), v10Staff());
  const heads = m.projectAreas.map((a) => `${a.area}｜${a.manager}`);
  assert.deepEqual(clone(heads), ['北區｜王凱靖', `中區｜${mid}`, '桃竹彰嘉區｜賴重丞'], '北區只因北五處合成待補出現');
  const [, zh, tz] = m.projectAreas;
  assert.deepEqual(clone(zh.offices.map((o) => o.office)), ['中一處', '中二處']);
  assert.deepEqual(clone(tz.offices.map((o) => o.office)), ['桃一處', '竹一處', '彰一處', '嘉一處']);
  assert.deepEqual(clone(zh.direct.map((r) => r.name)), ['中行'], '部別臺中 → 中區（兼彰一處也只在中區一次）');
  assert.deepEqual(clone(tz.direct.map((r) => r.name)), ['桃行', '竹行', '嘉行', '嘉縣行'],
    '桃園市／新竹（兼中一處）／部別空白依嘉一處／嘉義縣（營業處在中二處）→ 桃竹彰嘉區');
  assert.ok(zh.direct.every((r) => r.leader === mid));
  assert.ok(tz.direct.every((r) => r.leader === '賴重丞'), 'leader 同步為新區主管');
  const allDirect = m.projectAreas.flatMap((a) => a.direct.map((r) => r.name));
  assert.equal(allDirect.length, new Set(allDirect).size, '同一人只出現一次');
  assert.deepEqual([zh.now, zh.open, zh.intern], [2, 1, 0], '中區：中秘＋中行；中一處待補');
  assert.deepEqual([tz.now, tz.open, tz.intern], [5, 1, 1], '桃竹彰嘉區：桃秘＋4 位直屬；竹一處待補；彰工讀');
  assert.equal(m.counts.project, 7);
  assert.equal(m.projectAreas.reduce((n, a) => n + a.now, 0), m.counts.project, '總數不變（沒有跨區重複）');
  assert.deepEqual([m.counts.open, m.counts.intern], [3, 1]);
  /* office.area 與所在區一致 */
  for (const a of m.projectAreas) for (const o of a.offices) {
    const p = m.project.find((x) => x.office === o.office);
    assert.equal(p.area ? p.area.area : '未分區', a.area, o.office);
  }
  for (const root of [adm, biz]) {
    const areas = areasIn(sheet(root, 'project'));
    assert.deepEqual(areas.map(areaHead), ['北區｜王凱靖', `中區｜${mid}`, '桃竹彰嘉區｜賴重丞'], root.id);
    assert.deepEqual(layoutOf(areas[1]), ['area', '[區主管直屬]direct:中行', `[中一處｜${D.head('中一處') || '待補'}]vac`, `[中二處｜${D.head('中二處') || '待補'}]row:中秘`], root.id);
    assert.deepEqual(layoutOf(areas[2]), ['area', '[區主管直屬]direct:桃行', 'direct:竹行', 'direct:嘉行', 'direct:嘉縣行',
      `[桃一處｜${D.head('桃一處') || '待補'}]row:桃秘`, `[竹一處｜${D.head('竹一處') || '待補'}]vac`, `[彰一處｜${D.head('彰一處') || '待補'}]row:彰工讀`,
      `[嘉一處｜${D.head('嘉一處') || '待補'}]empty`], root.id);
    assert.match(areaStats(areas[1]), /秘書 2 人.*待補 1 人.*規劃 3 人.*工讀生 0 人/s);
    assert.match(areaStats(areas[2]), /秘書 5 人.*待補 1 人.*規劃 6 人.*工讀生 1 人/s);
    assert.match(root.querySelector('.ado2-total').textContent, /現有人力 7 人.*待補 3 人.*規劃 10 人/s);
    assert.match(areas[2].getAttribute('style'), /--ado2-area-accent:#6b4f8f/, '新區獨立色條');
    assert.notEqual(areas[1].getAttribute('style'), areas[2].getAttribute('style'));
    /* rowspan 正確 */
    const direct = areas[2].querySelector('td.ado2-od.is-direct');
    assert.equal(direct.getAttribute('rowspan'), '4');
  }
  /* 共用設定不變：行政點數、區主管範圍、權限照舊用中區 */
  assert.equal(C.officeArea('桃一處').area, '中區');
  assert.equal(C.AREA_MANAGERS.some((x) => x.area === '桃竹彰嘉區' || x.manager === '賴重丞'), false);
  assert.doesNotMatch(CORE_JS, /賴重丞|桃竹彰嘉/);
  const trust = fs.readFileSync(path.join(WT, 'js/trust-rent.js'), 'utf8');
  assert.doesNotMatch(trust, /賴重丞|桃竹彰嘉/);
});

test('v10 桃竹彰嘉區：AdminPointsCore 缺少時照舊「未分區」；中區若有部別台中的行政只在新區處所，仍留中區', async () => {
  const { w } = makeDom({ noLogin: true, noCore: true });
  const m0 = w.AdminOrg.buildSplit(v10Org(), v10Staff());
  assert.deepEqual(clone(m0.projectAreas.map((a) => a.area)), ['未分區']);
  const { w: w2 } = makeDom({ noLogin: true });
  const org = v10Org();
  org.groups[0].people.push({ status: '在職', name: '台中行', dept: '台中', joined: '112年01月', office: '竹一處', deputy: '' });
  const m = w2.AdminOrg.buildSplit(org, v10Staff(org));
  const zh = m.projectAreas.find((a) => a.area === '中區');
  const tz = m.projectAreas.find((a) => a.area === '桃竹彰嘉區');
  assert.ok(zh.direct.some((r) => r.name === '台中行'), '部別台中 → 中區直屬');
  assert.equal(tz.direct.some((r) => r.name === '台中行'), false);
  assert.equal(zh.now, 3, '人數跟著顯示位置');
  assert.equal(m.projectAreas.reduce((n, a) => n + a.now, 0), m.counts.project);
});

const delBtns = (root) => Array.from(root.querySelectorAll('[data-org-act="del-vac"]'));
const callsOf = (calls, n) => calls.filter((c) => c[0] === n);

test('v10 刪除合成待補（北五處｜陳玉原）：只有組織圖編輯者看得到；確認後用 admin_org_user_save 保存 hiddenSyntheticVacancies、不帶 p_leave；保留空處所列；重新整理仍不出現', async () => {
  /* 一般使用者、業務主管專區有限編輯：看不到刪除 */
  for (const o of [{ canEdit: false }, { canEdit: false, biz: true }]) {
    const d = makeDom({ org: v6Org(), staff: v6Staff(), ...o });
    await wait();
    assert.equal(delBtns(d.adm).length + delBtns(d.biz).length, 0, JSON.stringify(o));
    /* 硬塞按鈕點下去也不會呼叫寫入 */
    const tr = d.biz.querySelector('tr[data-org-synthetic]');
    tr.insertAdjacentHTML('beforeend', '<td><button data-org-act="del-vac" data-key="x:北五處:0">刪除</button></td>');
    click(d.w, tr.querySelector('button'));
    await wait(40);
    assert.equal(callsOf(d.calls, 'admin_org_user_save').length, 0);
  }
  const org = v6Org();
  const { w, calls, adm, biz } = makeDom({ org, staff: v6Staff(), canEdit: true });
  await wait();
  const D = w.OfficeDirectory;
  for (const root of [adm, biz]) {
    const syn = root.querySelector('tr[data-org-synthetic]');
    assert.ok(syn.querySelector('[data-org-act="del-vac"]'), root.id + ' 合成待補有刪除');
    /* 每個待補列都有、在職人員列沒有 */
    assert.ok(delBtns(root).every((b) => b.closest('tr').classList.contains('is-open')));
    assert.equal(delBtns(root).length, root.querySelectorAll('[data-org-sheet] tr.is-open').length);
  }
  assert.match(areaStats(areasIn(sheet(adm, 'project'))[0]), /待補 1 人/);
  /* 取消確認 → 不送出 */
  w.confirm = () => false;
  click(w, adm.querySelector('tr[data-org-synthetic] [data-org-act="del-vac"]'));
  await wait(40);
  assert.equal(callsOf(calls, 'admin_org_user_save').length, 0);
  assert.ok(adm.querySelector('tr[data-org-synthetic]'));
  /* 確認 → 保存 */
  let asked = '';
  w.confirm = (t) => { asked = t; return true; };
  click(w, biz.querySelector('tr[data-org-synthetic] [data-org-act="del-vac"]'));
  await wait(60);
  assert.match(asked, /北五處/);
  const saves = callsOf(calls, 'admin_org_user_save');
  assert.equal(saves.length, 1);
  assert.deepEqual(Object.keys(saves[0][1]).sort(), ['p_data', 'p_token', 'p_updated_at'], '不帶 p_leave（不是離職）');
  assert.equal(saves[0][1].p_updated_at, 'u0', '樂觀鎖');
  const want = v6Org();
  want.hiddenSyntheticVacancies = ['x:北五處:0'];
  assert.deepEqual(saves[0][1].p_data, want, '只多頂層 hiddenSyntheticVacancies，groups 不變');
  for (const root of [adm, biz]) {
    const proj = sheet(root, 'project');
    assert.equal(proj.querySelectorAll('tr[data-org-synthetic]').length, 0, root.id);
    const north = areasIn(proj)[0];
    assert.ok(layoutOf(north).includes('[北五處｜陳玉原]empty'), '刪光仍保留處所｜處長空列');
    assert.match(areaStats(north), /秘書 4 人.*待補 0 人.*規劃 4 人/s, '人數重算');
    assert.match(root.querySelector('.ado2-total').textContent, /待補 1 人/);
  }
  /* 之後的一般存檔保留頂層欄位 */
  click(w, findRows(sheet(adm, 'project'), '宜秘')[0].tr);
  const form = adm.querySelector('[data-org-form]');
  form.querySelector('[data-f="officeLocation"]').value = '宜蘭';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  assert.deepEqual(callsOf(calls, 'admin_org_user_save')[1][1].p_data.hiddenSyntheticVacancies, ['x:北五處:0']);
  /* 重新整理（讀回保存的 data）：編輯者與一般使用者都不再出現 */
  for (const canEdit of [true, false]) {
    const d = makeDom({ org: saves[0][1].p_data, staff: v6Staff(), canEdit });
    await wait();
    for (const root of [d.adm, d.biz]) {
      assert.equal(root.querySelectorAll('tr[data-org-synthetic]').length, 0);
      assert.ok(layoutOf(areasIn(sheet(root, 'project'))[0]).includes('[北五處｜陳玉原]empty'));
    }
  }
  assert.ok(D);
});

test('v10 刪除待補失敗：顯示錯誤、保留原列、資料不變；丟錯也一樣', async () => {
  let mode = 'fail';
  const { w, calls, adm } = makeDom({
    org: v6Org(), staff: v6Staff(), canEdit: true,
    userSave: () => { if (mode === 'throw') throw new Error('網路斷線'); return { ok: false, error: '組織圖剛被其他人改過，請重新整理後再改' }; }
  });
  await wait();
  click(w, adm.querySelector('tr[data-org-synthetic] [data-org-act="del-vac"]'));
  await wait(60);
  let syn = adm.querySelector('tr[data-org-synthetic]');
  assert.ok(syn, '保留原列');
  assert.match(syn.querySelector('[data-org-vac-msg]').textContent, /剛被其他人改過.*待補未刪除/);
  assert.match(areaStats(areasIn(sheet(adm, 'project'))[0]), /待補 1 人/);
  mode = 'throw';
  click(w, findRows(sheet(adm, 'project'), '竹秘')[0].tr.closest('tbody').querySelector('tr.is-open:not([data-org-synthetic]) [data-org-act="del-vac"]'));
  await wait(60);
  assert.equal(adm.querySelectorAll('tr.is-open').length, 2, '一般待補也保留');
  assert.match(adm.textContent, /待補未刪除：網路斷線/);
  assert.equal(callsOf(calls, 'admin_org_user_save').length, 2);
  /* 資料沒被改：之後的一般存檔不含隱藏設定、待補仍在 */
  mode = 'ok';
  w.AdminOrg.render();
  syn = adm.querySelector('tr[data-org-synthetic]');
  click(w, findRows(sheet(adm, 'project'), '宜秘')[0].tr);
  click(w, adm.querySelector('[data-org-form] [data-org-act="save"]'));
  await wait(60);
  const last = callsOf(calls, 'admin_org_user_save').pop()[1].p_data;
  assert.equal('hiddenSyntheticVacancies' in last, false);
  const wantG = v6Org().groups;
  wantG[0].people[3].officeLocation = ''; /* 一般存檔會補空的辦公室地點 */
  assert.deepEqual(last.groups, wantG, '待補都還在');
  assert.ok(syn);
});

test('v10 刪除一般待補：確認原始位置是待補才移除該列；刪光的處所保留空列（keptEmptyOffices）；不刪在職人員；不帶 p_leave', async () => {
  const org = synthOrg();
  const { w, calls, adm, biz } = makeDom({ org, canEdit: true });
  await wait();
  const D = w.OfficeDirectory;
  const nan2 = () => areasIn(sheet(adm, 'project')).find((tb) => dirSegs(tb).some((t) => t.startsWith('南二處')));
  assert.deepEqual(layoutOf(nan2()).slice(1), [`[南二處｜${D.head('南二處') || '待補'}]vac`]);
  click(w, nan2().querySelector('[data-org-act="del-vac"]'));
  await wait(60);
  const saves = callsOf(calls, 'admin_org_user_save');
  assert.equal(saves.length, 1);
  assert.equal('p_leave' in saves[0][1], false);
  const want = synthOrg();
  want.groups[1].people.splice(1, 1);
  want.keptEmptyOffices = ['南二處'];
  assert.deepEqual(saves[0][1].p_data, want, '只移除那一列待補（在職人員、其他欄位不動）');
  for (const root of [adm, biz]) {
    const tb = areasIn(sheet(root, 'project')).find((x) => dirSegs(x).some((t) => t.startsWith('南二處')));
    assert.deepEqual(layoutOf(tb).slice(1), [`[南二處｜${D.head('南二處') || '待補'}]empty`], root.id + ' 保留空處所列');
    assert.match(areaStats(tb), /秘書 0 人.*待補 0 人.*規劃 0 人/s);
    assert.match(sheet(root, 'project').querySelector('.ado2-stats').textContent, /待補 1 人/, '只剩北五處合成待補');
  }
  /* 重新整理後仍是空列 */
  const d = makeDom({ org: saves[0][1].p_data, canEdit: false });
  await wait();
  assert.ok(areasIn(sheet(d.adm, 'project')).flatMap(dirSegs).includes(`南二處｜${D.head('南二處') || '待補'}`));
  assert.equal(d.adm.querySelectorAll('[data-org-sheet="project"] tr.is-open').length, 1);
  /* 位置已變（被別人改過）：該位置不是待補 → 不刪、提示 */
  const stale = makeDom({ org: synthOrg(), canEdit: true });
  await wait();
  const btn = Array.from(stale.adm.querySelectorAll('[data-org-act="del-vac"]')).find((b) => b.dataset.key === '1:1');
  btn.dataset.key = '0:0'; /* 在職人員的位置 */
  click(stale.w, btn);
  await wait(40);
  assert.equal(callsOf(stale.calls, 'admin_org_user_save').length, 0, '絕不刪在職人員');
});

test('v10 刪除北五處原有待補：合成待補不會自動補回（一併記錄隱藏）；編輯表單「刪除這個待補」也一樣', async () => {
  const withVac = v6Org();
  withVac.groups[0].people.push({ status: '待補', name: '', dept: '新北', joined: '', office: '北五處', deputy: '' });
  for (const via of ['button', 'form']) {
    const { w, calls, adm } = makeDom({ org: clone(withVac), staff: v6Staff(), canEdit: true });
    await wait();
    const tr = Array.from(adm.querySelectorAll('tr.is-open')).find((x) => x.dataset.g === '0' && x.dataset.i === '5');
    if (via === 'button') click(w, tr.querySelector('[data-org-act="del-vac"]'));
    else {
      click(w, tr);
      click(w, adm.querySelector('[data-org-form] [data-org-act="delete"]'));
    }
    await wait(60);
    const saves = callsOf(calls, 'admin_org_user_save');
    assert.equal(saves.length, 1, via);
    const p = saves[0][1].p_data;
    assert.equal(p.groups[0].people.length, 5, via);
    assert.deepEqual(p.hiddenSyntheticVacancies, ['x:北五處:0'], via);
    assert.equal(adm.querySelectorAll('tr[data-org-synthetic]').length, 0, via + ' 刪了不會又出現');
    assert.ok(layoutOf(areasIn(sheet(adm, 'project'))[0]).includes('[北五處｜陳玉原]empty'), via);
  }
});

test('v10 頂層欄位不會被其他存檔丟掉：有限編輯（業務主管專區）、後台組織圖編輯器', async () => {
  const org = v6Org();
  org.hiddenSyntheticVacancies = ['x:北五處:0'];
  const { w, calls, biz } = makeDom({ org, staff: v6Staff(), canEdit: false, biz: true });
  await wait();
  assert.equal(biz.querySelectorAll('tr[data-org-synthetic]').length, 0);
  click(w, findRows(sheet(biz, 'project'), '宜秘')[0].tr);
  const form = biz.querySelector('[data-org-form]');
  form.querySelector('[data-f="officeLocation"]').value = '羅東';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait(60);
  assert.deepEqual(callsOf(calls, BIZ_RPC)[0][1].p_data.hiddenSyntheticVacancies, ['x:北五處:0']);
  const dash = fs.readFileSync(path.join(WT, 'admin/admin-points-dashboard.html'), 'utf8');
  assert.match(dash, /org\.data = \{\s*(?:\/\*[^*]*\*\/\s*)?\.\.\.d,/, '後台組織圖讀取時保留其他頂層欄位');
  assert.match(ORG_JS, /hiddenSyntheticVacancies/);
  assert.equal(/localStorage|sessionStorage/.test(ORG_JS), false);
});
