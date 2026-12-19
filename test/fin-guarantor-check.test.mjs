/* 2026-12-19 意見回饋 #7（行政管理部 高佳苓）：金流填單「包租必檢附資料」補「保證人」勾選（與六個月繳租證明擇一）
 * NODE_PATH=... JSDOM_PATH=.../jsdom node --test test/fin-guarantor-check.test.mjs   （FIN_WT 可指定工作目錄） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FIN_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');
const FIN_JS = fs.readFileSync(path.join(WT, 'js/fin-report.js'), 'utf8');
const HTML = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');

const ISSUE_PKG = '社宅包租金流相關(進件、解約或資料異動)';
const PKG_NEW = '新媒合申請';
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 30));

/** 只取 #page-finance 區塊（含草稿等視窗所需的 #fin-form），避免整頁其它腳本 */
function financeSection() {
  const start = HTML.indexOf('<div id="page-finance"');
  assert.ok(start > 0, '找不到 #page-finance');
  const doc = new JSDOM(HTML.slice(start)).window.document;
  const sec = doc.getElementById('page-finance');
  assert.ok(sec);
  return sec.outerHTML;
}
const PAGE = financeSection();

function makeDom(opts) {
  const o = opts || {};
  const vc = new VirtualConsole();
  const dom = new JSDOM('<!doctype html><html><body>' + PAGE + '</body></html>', {
    runScripts: 'outside-only',
    url: 'https://toolbox.test/',
    pretendToBeVisual: true,
    virtualConsole: vc
  });
  const w = dom.window;
  const calls = [];
  w.skyfunAuth = {
    getToken: () => (o.token === undefined ? 'tok-test' : o.token),
    getUser: () => ({ name: '測試員', fullName: '測試員', office: '北一處' }),
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (name === 'fin_report_mine') return { ok: true, rows: o.rows || [] };
      throw new Error('not allowed');
    }
  };
  w.confirm = () => true;
  w.alert = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  // jsdom 沒有 window.CSS；補上依 CSSOM 規格的 CSS.escape，供 applyDraftFields 使用
  if (!w.CSS || typeof w.CSS.escape !== 'function') {
    w.CSS = Object.assign(w.CSS || {}, {
      escape(value) {
        const s = String(value);
        let out = '';
        for (let i = 0; i < s.length; i++) {
          const c = s.charCodeAt(i);
          if (c === 0) { out += '�'; continue; }
          if ((c >= 0x1 && c <= 0x1f) || c === 0x7f ||
              (i === 0 && c >= 0x30 && c <= 0x39) ||
              (i === 1 && c >= 0x30 && c <= 0x39 && s.charCodeAt(0) === 0x2d)) {
            out += '\\' + c.toString(16) + ' ';
            continue;
          }
          if (i === 0 && s.length === 1 && c === 0x2d) { out += '\\' + s[i]; continue; }
          if (c >= 0x80 || c === 0x2d || c === 0x5f || (c >= 0x30 && c <= 0x39) ||
              (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) {
            out += s[i];
            continue;
          }
          out += '\\' + s[i];
        }
        return out;
      }
    });
  }
  w.eval(FIN_JS);
  return { w, d: w.document, calls };
}

const docsBoxes = (d) => Array.from(d.querySelectorAll('#page-finance input[name="fin-pkg-docs-path"]'));
const box = (d, v) => d.querySelector('#page-finance input[name="fin-pkg-docs-path"][value="' + v + '"]');
function toggle(w, el, on) {
  el.checked = on;
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
}
function pickPkgNew(w, d) {
  w.FinReport.openIssue(ISSUE_PKG);
  const item = d.querySelector('#page-finance input[name="fin-pkg-item"][value="' + PKG_NEW + '"]');
  assert.ok(item, '找不到新媒合申請');
  item.checked = true;
  item.dispatchEvent(new w.Event('change', { bubbles: true }));
}

/** 直接取 fin-report.js 內的 resolvePkgDocs 系列函式（送出 payload.pkgDocs 就是用它），在同一份 DOM 執行 */
function resolvePkgDocsIn(w) {
  const grab = (name) => {
    const m = FIN_JS.match(new RegExp('\\n  function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}'));
    assert.ok(m, '找不到 ' + name);
    return m[0];
  };
  const src = [
    "const DOCS_PATH_SIGN = '簽呈';",
    "function checked(name) { const el = document.querySelector('#page-finance input[name=\"' + name + '\"]:checked'); return el ? el.value : ''; }",
    grab('pkgDocsPaths'), grab('resolvePkgDocsList'), grab('resolvePkgDocs'),
    'resolvePkgDocs();'
  ].join('\n');
  return w.eval('(function(){' + src.replace(/resolvePkgDocs\(\);$/, 'return resolvePkgDocs();') + '})()');
}

test('新勾選「保證人」存在，位於「六個月繳租證明」之後、沿用 hr-check', () => {
  const { d } = makeDom();
  const vals = docsBoxes(d).map((x) => x.value);
  assert.deepEqual(vals, ['信任租', '六個月繳租證明', '保證人', '簽呈']);
  const g = box(d, '保證人');
  assert.equal(g.type, 'checkbox');
  assert.ok(g.closest('label').classList.contains('hr-check'));
  assert.equal(g.closest('label').textContent.trim(), '保證人');
  assert.ok(g.closest('[data-fin-when="pkg-docs"]'));
});

test('保證人與六個月繳租證明擇一；信任租、簽呈仍可複選；上傳標籤同步', () => {
  const { w, d } = makeDom();
  w.FinReport.onShow();
  pickPkgNew(w, d);
  toggle(w, box(d, '信任租'), true);
  toggle(w, box(d, '六個月繳租證明'), true);
  toggle(w, box(d, '保證人'), true);
  assert.equal(box(d, '六個月繳租證明').checked, false, '勾保證人 → 取消六個月');
  assert.equal(box(d, '保證人').checked, true);
  assert.equal(box(d, '信任租').checked, true, '信任租不受影響');
  assert.equal(d.getElementById('fin-files-sign-label').textContent, '信任租或簽呈、保證人上傳');

  toggle(w, box(d, '簽呈'), true);
  assert.equal(box(d, '保證人').checked, true, '簽呈不影響保證人');

  toggle(w, box(d, '六個月繳租證明'), true);
  assert.equal(box(d, '保證人').checked, false, '勾六個月 → 取消保證人');
  assert.equal(box(d, '六個月繳租證明').checked, true);
  assert.equal(box(d, '信任租').checked, true);
  assert.equal(box(d, '簽呈').checked, true);

  toggle(w, box(d, '六個月繳租證明'), false);
  assert.equal(box(d, '保證人').checked, false, '取消勾選不會反向勾回');

  toggle(w, box(d, '簽呈'), false);
  toggle(w, box(d, '信任租'), false);
  toggle(w, box(d, '保證人'), true);
  assert.equal(d.getElementById('fin-files-sign-label').textContent, '保證人上傳');
  const docsFile = d.querySelector('#page-finance [data-fin-when="docs-file"]');
  assert.ok(docsFile && !docsFile.hidden, '勾保證人後出現上傳欄');
});

test('payload.pkgDocs 帶出保證人（以「、」串接），送出／缺檔提示用 DOCS_FILE_LABEL', () => {
  const { w, d } = makeDom();
  w.FinReport.onShow();
  pickPkgNew(w, d);
  toggle(w, box(d, '信任租'), true);
  toggle(w, box(d, '保證人'), true);
  assert.equal(resolvePkgDocsIn(w), '信任租、保證人');
  assert.match(FIN_JS, /payload\.pkgDocs = resolvePkgDocs\(\);/);
  assert.match(FIN_JS, /'保證人': '保證人上傳'/);
});

test('草稿暫存與還原：fields.checks 帶回保證人', async () => {
  const a = makeDom();
  a.w.FinReport.onShow();
  pickPkgNew(a.w, a.d);
  toggle(a.w, box(a.d, '信任租'), true);
  toggle(a.w, box(a.d, '保證人'), true);
  await a.w.FinReport.saveDraft();
  const drafts = await a.w.FinReport.listDrafts();
  assert.ok(Array.isArray(drafts) && drafts.length >= 1, '有草稿');
  const id = drafts[0].id;
  /* 同一頁先清掉勾選再還原 */
  toggle(a.w, box(a.d, '保證人'), false);
  toggle(a.w, box(a.d, '信任租'), false);
  await a.w.FinReport.openDraft(id);
  await wait(80);
  assert.equal(box(a.d, '保證人').checked, true, '保證人還原');
  assert.equal(box(a.d, '信任租').checked, true);
  assert.equal(box(a.d, '六個月繳租證明').checked, false);
  assert.equal(a.d.getElementById('fin-files-sign-label').textContent, '信任租或簽呈、保證人上傳');
});

test('明細卡片「證明文件類型」顯示保證人', async () => {
  const row = {
    id: 'r-guar-1', issueType: ISSUE_PKG, status: 'submitted', office: '北一處', fullName: '測試員', address: '台北市測試路一號',
    createdAt: '2026-12-19T01:00:00Z', files: [],
    payload: { address: '台北市測試路一號', pkgItem: PKG_NEW, pkgDocs: '信任租、保證人' }
  };
  const { w, d } = makeDom({ rows: [row] });
  w.FinReport.onShow();
  await wait(120);
  const search = d.getElementById('fin-dash-search');
  assert.ok(search, '有搜尋框');
  search.value = '測試路';
  search.dispatchEvent(new w.Event('input', { bubbles: true }));
  await wait(60);
  const opener = d.querySelector('#page-finance [data-fin-row="r-guar-1"]');
  assert.ok(opener, '搜尋後列出案件');
  opener.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await wait(60);
  const rows = Array.from(d.querySelectorAll('#page-finance .fin-case-dl-row'));
  const hit = rows.find((r) => r.querySelector('.fin-case-k')?.textContent === '證明文件類型');
  assert.ok(hit, '有「證明文件類型」列');
  assert.equal(hit.querySelector('.fin-case-v').textContent, '信任租、保證人');
});

test('index.html 的 fin-report.js 快取字串加上 -guar1', () => {
  assert.match(HTML, /js\/fin-report\.js\?v=[^"]*-payall1-guar1"/);
});
