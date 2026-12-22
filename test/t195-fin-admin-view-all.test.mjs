/* T-195：財會專區案件儀表板開放邱奕棋與黃怡婷看全部案件（前端與測試）
 * 執行：JSDOM_PATH=/tmp/jsdom-t195/node_modules/jsdom node --test test/t195-fin-admin-view-all.test.mjs */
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

const FIN_JS = fs.readFileSync(path.join(ROOT, 'js/fin-report.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const MERGE_JS = fs.readFileSync(path.join(ROOT, 'js/fin-addr-merge.js'), 'utf8');
const CMP_JS = fs.readFileSync(path.join(ROOT, 'js/fin-company-compare.js'), 'utf8');

const ISSUE_PKG = '社宅包租金流相關(進件、解約或資料異動)';
const ISSUE_STOP = '止付通知';
const ADDR_OWN = '桃園市桃園區中正路10號';
const ADDR_OTHER = '台北市中正區忠孝西路1號';
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 80));

function financeSection() {
  const start = INDEX_HTML.indexOf('<div id="page-finance"');
  assert.ok(start > 0, '找不到 #page-finance');
  const doc = new JSDOM(INDEX_HTML.slice(start)).window.document;
  const sec = doc.getElementById('page-finance');
  assert.ok(sec);
  return sec.outerHTML;
}

const PAGE = financeSection();

function row(partial) {
  const address = partial.address || ADDR_OTHER;
  return Object.assign({
    createdAt: '2026-12-21T02:00:00Z',
    issueType: ISSUE_PKG,
    status: 'submitted',
    office: '桃一處',
    payload: { address, pkgItem: '新媒合', landlord: '陳房東', tenant: '林房客' },
    files: [],
    financeFiles: []
  }, partial, {
    address,
    payload: Object.assign({ address, pkgItem: '新媒合', landlord: '陳房東', tenant: '林房客' }, partial.payload || {})
  });
}

function allRowsFor(ownerName) {
  return [
    row({ id: 11, userName: ownerName, fullName: ownerName, address: ADDR_OWN, status: 'submitted' }),
    row({ id: 12, userName: '王小美', fullName: '王小美', address: ADDR_OTHER, status: 'submitted' }),
    row({
      id: 13, userName: ownerName, fullName: ownerName, address: ADDR_OWN, status: 'rejected',
      rejectReason: '缺件', issueType: ISSUE_PKG
    }),
    row({
      id: 14, userName: '王小美', fullName: '王小美', address: ADDR_OTHER, status: 'rejected',
      rejectReason: '缺件', issueType: ISSUE_PKG
    }),
    row({
      id: 15, userName: ownerName, fullName: ownerName, address: ADDR_OWN, status: 'submitted',
      issueType: ISSUE_STOP, payload: { address: ADDR_OWN, stopCategory: '退租止付' }
    }),
    row({
      id: 16, userName: '王小美', fullName: '王小美', address: ADDR_OTHER, status: 'submitted',
      issueType: ISSUE_STOP, payload: { address: ADDR_OTHER, stopCategory: '退租止付' }
    })
  ];
}

async function boot(opts) {
  const o = opts || {};
  const rpcCalls = [];
  const userName = o.name || '測試員';
  const dom = new JSDOM('<!doctype html><html><body>' + PAGE + '</body></html>', {
    runScripts: 'outside-only',
    url: 'https://toolbox.test/',
    pretendToBeVisual: true
  });
  const w = dom.window;
  w.fetch = async () => ({ ok: false, status: 599, json: async () => ({ ok: false }) });
  w.skyfunAuth = {
    getToken: () => 'tok-test',
    getUser: () => ({ name: userName, fullName: userName, team: o.team || '行政管理部', jobTitle: o.jobTitle || '行政' }),
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (name === 'fin_report_list_for_finance') {
        if (o.listFail) throw new Error('not allowed');
        if (typeof o.listImpl === 'function') return o.listImpl(args);
        return { ok: true, rows: (o.allRows || allRowsFor(userName)).slice(), leader: !!o.leader };
      }
      if (name === 'fin_report_mine') return { ok: true, rows: (o.mineRows || []).slice() };
      return { ok: true, rows: [] };
    }
  };
  w.confirm = () => true;
  w.alert = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  if (!w.CSS) w.CSS = { escape: (s) => String(s).replace(/["\\]/g, '\\$&') };
  w.eval(CMP_JS);
  w.eval(MERGE_JS);
  w.eval(FIN_JS);
  w.FinReport.onShow();
  await wait(120);
  return { w, d: w.document, rpcCalls, T: w.FinReport._addrMergeTest };
}

function showCases(T, key) {
  const st = T.getState();
  st.detailKey = key;
  st.detailView = 'cases';
  st.detailIssue = '';
  T.renderDash();
}

function listCalls(rpcCalls, limit) {
  return rpcCalls.filter((c) => c.name === 'fin_report_list_for_finance' && (!limit || c.args.p_limit === limit));
}

test('index.html 的 fin-report.js 快取版本含 -t195（T-204 後尾端為 -t195-20261222-fin4），並保留既有標記', () => {
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*-t195-20261222-fin4"/);
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*-guar1[^"]*-t195[^"]*"/);
  assert.match(INDEX_HTML, /js\/fin-report\.js\?v=[^"]*-gen1-t195[^"]*"/);
  assert.match(FIN_JS, /function canViewAllInAdminDash\(/);
  assert.match(FIN_JS, /p_limit: 300/);
});

for (const name of ['邱奕棋', '黃怡婷']) {
  test(name + ' 在行政介面呼叫 fin_report_list_for_finance（p_limit: 300）、顯示「可看全部案件」、別人未結案不顯示新增類別', async () => {
    const { d, rpcCalls, T } = await boot({ name, mineRows: [] });
    const viewAll = listCalls(rpcCalls, 300);
    assert.equal(viewAll.length, 1, name + ' 應呼叫一次 p_limit 300');
    assert.equal(viewAll[0].args.p_token, 'tok-test');
    assert.equal(rpcCalls.some((c) => c.name === 'fin_report_mine'), false, name + ' 全覽成功時不改抓自己的案件');

    const hint = d.getElementById('fin-dash-view-bar');
    assert.ok(hint && !hint.hidden, name + ' 看得到介面切換列');
    assert.match(hint.textContent, /可看全部案件/);
    assert.doesNotMatch(hint.textContent, /只看自己的案件/);

    const st = T.getState();
    assert.equal(st.mineAll, true);
    assert.equal(st.leaderHandle, false);
    assert.equal(st.mine.length, allRowsFor(name).length, name + ' 儀表板載入全部案件');

    showCases(T, 'wait');
    const otherOpen = d.querySelector('[data-fin-row="12"]');
    const ownOpen = d.querySelector('[data-fin-row="11"]');
    assert.ok(otherOpen, '看得到別人的未結案');
    assert.ok(ownOpen, '看得到自己的未結案');
    assert.equal(otherOpen.querySelector('[data-fin-act="add-category"]'), null, '別人未結案不顯示＋ 新增案件類別');
    assert.ok(ownOpen.querySelector('[data-fin-act="add-category"]'), '自己的未結案仍可新增類別');
    assert.equal(T.canAddCategory(st.mine.find((r) => r.id === 12)), false);
    assert.equal(T.canAddCategory(st.mine.find((r) => r.id === 11)), true);

    const otherStop = d.querySelector('[data-fin-row="16"]');
    const ownStop = d.querySelector('[data-fin-row="15"]');
    assert.ok(otherStop && ownStop);
    assert.equal(otherStop.querySelector('[data-fin-act="pause-stop"]'), null, '別人止付案不顯示暫停止付');
    assert.ok(ownStop.querySelector('[data-fin-act="pause-stop"]'), '自己的止付案仍可暫停止付');

    showCases(T, 'back');
    const otherBack = d.querySelector('[data-fin-row="14"]');
    const ownBack = d.querySelector('[data-fin-row="13"]');
    assert.ok(otherBack && ownBack);
    assert.equal(otherBack.querySelector('[data-fin-act="edit-rejected"]'), null, '別人已退回不顯示修改／補件');
    assert.ok(ownBack.querySelector('[data-fin-act="edit-rejected"]'), '自己的已退回仍可修改／補件');
    assert.equal(otherBack.querySelector('[data-fin-act="add-category"]'), null, '別人已退回也不顯示新增類別');
  });
}

test('簡為倢在行政介面維持只看自己的案件，不呼叫 p_limit 300', async () => {
  const { d, rpcCalls, T } = await boot({ name: '簡為倢', mineRows: [] });
  assert.equal(listCalls(rpcCalls, 300).length, 0, '簡為倢不走 T-195 全覽');
  assert.ok(rpcCalls.some((c) => c.name === 'fin_report_mine'), '簡為倢仍抓自己的案件');
  const hint = d.getElementById('fin-dash-view-bar');
  assert.ok(hint && !hint.hidden);
  assert.match(hint.textContent, /只看自己的案件/);
  assert.doesNotMatch(hint.textContent, /可看全部案件/);
  const st = T.getState();
  assert.equal(st.mineAll, false);
  assert.equal(st.mine.length, 0, '簡為倢自己送出的案件仍是 0 筆');
});

test('一般行政維持既有行為：先試 list_for_finance（p_limit: 200），失敗後改抓自己的案件', async () => {
  const own = [row({ id: 21, userName: '王小美', fullName: '王小美', address: ADDR_OWN, status: 'submitted' })];
  const { d, rpcCalls, T } = await boot({
    name: '王小美',
    team: '桃一處',
    jobTitle: '行政專員',
    listFail: true,
    mineRows: own
  });
  const firstList = listCalls(rpcCalls, 200);
  assert.equal(firstList.length, 1, '一般行政仍先呼叫 p_limit 200');
  assert.equal(listCalls(rpcCalls, 300).length, 0);
  assert.ok(rpcCalls.some((c) => c.name === 'fin_report_mine'), '無權全覽時改抓自己的案件');
  const bar = d.getElementById('fin-dash-view-bar');
  assert.ok(!bar || bar.hidden || !bar.textContent.trim(), '一般行政沒有行政／財會切換列');
  const st = T.getState();
  assert.equal(st.mineAll, false);
  assert.equal(st.mine.length, 1);
  showCases(T, 'wait');
  const ownOpen = d.querySelector('[data-fin-row="21"]');
  assert.ok(ownOpen);
  assert.ok(ownOpen.querySelector('[data-fin-act="add-category"]'), '一般行政自己的未結案仍可新增類別');
});

test('邱奕棋全覽失敗時 fallback 至 fin_report_mine', async () => {
  const own = [row({ id: 31, userName: '邱奕棋', fullName: '邱奕棋', address: ADDR_OWN })];
  const { rpcCalls, T } = await boot({ name: '邱奕棋', listFail: true, mineRows: own });
  assert.ok(listCalls(rpcCalls, 300).length >= 1);
  assert.ok(rpcCalls.some((c) => c.name === 'fin_report_mine'), '全覽失敗後改抓自己的案件');
  const st = T.getState();
  assert.equal(st.mineAll, false);
  assert.equal(st.mine.length, 1);
  assert.equal(st.mine[0].id, 31);
});
