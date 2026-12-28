/* T-211：業務專區 › 實價登錄錯誤樣態測驗 › 公開成績板（所有人成績）
 * JSDOM_PATH=/path/to/node_modules/jsdom node --test test/t211-biz-lvr-exam-board.test.mjs
 * index.html 結構檢查不需要 jsdom；其餘為 jsdom 整合測試（沒有 jsdom 就略過）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const INDEX = read('index.html');

let JSDOM = null;
try {
  ({ JSDOM } = createRequire(import.meta.url)(process.env.JSDOM_PATH || 'jsdom'));
} catch (_) {
  JSDOM = null;
}
const skip = !JSDOM && '沒有 jsdom';

const ROOT_HTML = '<div id="biz-lvr-exam-root" data-cx-root></div>';
const BOARD_HTML = '<div id="biz-lvr-exam-board"></div>';

const row = (o) => ({ course: 'lvrerr1221', total: 20, attempts: 1, passed: false, best: null, lastAt: null, team: '', ...o });
const SAMPLE = () => [
  row({ name: '王小明', team: '台北處', passed: true, best: 20, attempts: 2, lastAt: '2026-12-22T09:30:00' }),
  row({ name: '李大華', team: '新北處', best: 15, attempts: 1, lastAt: '2026-12-21T14:05:00' }),
  row({ name: '陳美麗', team: '台北處', best: 18, attempts: 3, lastAt: '2026-12-22T08:00:00' }),
  row({ name: '張無處', team: '', best: 10, attempts: 1, lastAt: '2026-12-20T10:00:00' }),
  row({ name: '簡為倢', team: '總公司', passed: true, best: 20, attempts: 1 }),
  { course: 'meetadm1221', name: '週會限定', team: '台中處', passed: true, best: 30, total: 30, attempts: 1 }
];
const overviewOk = (items) => ({ ok: true, totals: { lvrerr1221: 20, meetadm1221: 30 }, items, videos: [] });

const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

/** 建立頁面、載入 CourseExam 與 biz-lvr-exam.js；rpcImpl(name, args) 回傳 RPC 結果 */
async function setup({ rpcImpl, body = ROOT_HTML + BOARD_HTML, user = { name: '陳美麗' }, mount = true, beforeMount } = {}) {
  const dom = new JSDOM(`<!doctype html><head></head><body>${body}</body>`, {
    runScripts: 'outside-only',
    url: 'https://toolbox.skyfunsystem.com/'
  });
  const w = dom.window;
  w.__calls = [];
  w.skyfunAuth = {
    getToken: () => 'TOKEN',
    getUser: () => user,
    getSession: () => user,
    rpc: async (n, a) => {
      w.__calls.push([n, a]);
      if (n === 'course_exam_progress') return { ok: true, total: 20, passed: false, best: null, items: [] };
      return rpcImpl ? rpcImpl(n, a) : overviewOk(SAMPLE());
    }
  };
  w.confirm = () => true;
  w.alert = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  for (const f of ['js/admin-weekly-quiz-1221-data.js', 'js/course-exam.js', 'js/biz-lvr-exam.js']) w.eval(read(f));
  if (beforeMount) beforeMount(w);
  if (mount) {
    w.BizLvrExam.mount();
    await flush();
  }
  return w;
}
const board = (w) => w.document.getElementById('biz-lvr-exam-board');
const rows = (w) => [...board(w).querySelectorAll('tbody tr.gx-board-row')];
const names = (w) => rows(w).map((tr) => tr.querySelector('.gx-who b').textContent);
const stat = (w, cls) => board(w).querySelector(`.gx-stat.${cls} b`).firstChild.textContent;
const overviewCalls = (w) => w.__calls.filter(([n]) => n === 'course_exam_overview').length;
function choose(w, sel, value) {
  const el = board(w).querySelector(sel);
  el.value = value;
  el.dispatchEvent(new w.Event('change', { bubbles: true }));
}

/* ---------- 1. index.html ---------- */

test('index.html：#page-business-lvr-exam 加上公開成績板、既有文案不破、?v= 更新', () => {
  const start = INDEX.indexOf('<div id="page-business-lvr-exam"');
  assert.ok(start > 0);
  const end = INDEX.indexOf('<!-- 業務專區：星鴻服務之星 -->', start);
  const sec = INDEX.slice(start, end);
  assert.match(sec, /id="biz-lvr-exam-root" data-cx-root/);
  assert.match(sec, /滿分通過即完成，通過後可查看各題解析/);
  assert.match(sec, /下方保留你的作答紀錄。下方公開成績板顯示所有已考同仁的姓名、處所與最高分。<\/p>/);
  assert.match(sec, /<h3 class="text-lg font-bold text-slate-800 mb-2">公開成績板（所有人成績）<\/h3>\s*<div id="biz-lvr-exam-board"><\/div>/);
  assert.ok(sec.indexOf('biz-lvr-exam-root') < sec.indexOf('biz-lvr-exam-board'), '成績板在作答區下方');
  assert.equal((INDEX.match(/id="biz-lvr-exam-board"/g) || []).length, 1);
  assert.match(INDEX, /<script src="\.\/js\/biz-lvr-exam\.js\?v=[\w.-]+"><\/script>/); // T-222 起已改版（20261223-t222），只確認有載入
  assert.doesNotMatch(INDEX, /admin-weekly-quiz-1221-preview-keys\.js/);
});

/* ---------- 2. 全員成績 ---------- */

test('jsdom：只列 lvrerr1221、隱藏簡為倢、排序正確、標記本人、統計與欄位正確', { skip }, async () => {
  const w = await setup();
  assert.equal(overviewCalls(w), 1, 'mount 時載入全員成績');
  assert.ok(board(w).querySelector('.gx-board .gx-board-head'));
  assert.ok(board(w).querySelector('.gx-board-wrap > table.gx-table.gx-board-table'));
  assert.deepEqual(names(w), ['王小明', '陳美麗', '李大華', '張無處']);
  assert.ok(!board(w).textContent.includes('週會限定'), '不混入 meetadm1221');
  assert.ok(!board(w).textContent.includes('簡為倢'), '隱藏簡為倢');

  assert.equal(stat(w, 'is-main'), '4');
  assert.equal(stat(w, 'is-done'), '1');
  assert.equal(stat(w, 'is-retake'), '3');

  const heads = [...board(w).querySelectorAll('thead th')].map((th) => th.textContent);
  assert.deepEqual(heads, ['#', '姓名', '處所', '最高成績', '最高答對', '考試次數', '最近交卷', '狀態']);

  const [top, me, , noTeam] = rows(w);
  const cells = (tr) => [...tr.children].map((td) => td.textContent.trim());
  // 姓名欄 = 頭像字「王」＋ <b>王小明</b>
  assert.deepEqual(cells(top), ['1', '王王小明', '台北處', '100分', '20／20', '2', '115/12/22 09:30', '✅ 滿分通過']);
  assert.ok(top.querySelector('.gx-score.is-full'));
  assert.ok(top.querySelector('.gx-board-state.is-done'));
  assert.match(top.querySelector('.gx-avatar').getAttribute('style'), /^--h:\d+$/);

  assert.ok(me.classList.contains('is-me'), '本人加 is-me');
  assert.equal(rows(w).filter((tr) => tr.classList.contains('is-me')).length, 1);
  assert.equal(me.querySelector('.gx-score').textContent, '90');
  assert.ok(me.querySelector('.gx-score.is-good'));
  assert.ok(me.querySelector('.gx-board-state.is-retake'));
  assert.equal(me.querySelector('.gx-board-state').textContent, '待補考');

  assert.ok(noTeam.querySelector('.gx-office .gx-dim'), '無處所顯示 —');
  assert.equal(noTeam.querySelector('.gx-office').textContent, '—');
  assert.ok(noTeam.querySelector('.gx-score.is-low'));

  assert.match(board(w).textContent, /所有登入同仁都看得到姓名、處所與最高成績；不顯示作答內容與正解。/);
  assert.ok(board(w).querySelector('button.gx-lite[data-blvr-refresh]'));
  assert.equal(board(w).querySelectorAll('.gx-board-filter').length, 2);
});

test('jsdom：未交卷列顯示「尚未交卷」、0 分為 is-zero', { skip }, async () => {
  const w = await setup({
    rpcImpl: () => overviewOk([row({ name: '甲', best: 0, attempts: 1 }), row({ name: '乙', best: null, attempts: 1 })])
  });
  const states = rows(w).map((tr) => tr.querySelector('.gx-board-state').className);
  assert.ok(states.includes('gx-board-state is-none'));
  assert.ok(board(w).querySelector('.gx-score.is-zero'));
  assert.ok(board(w).textContent.includes('尚未交卷'));
});

/* ---------- 3. 錯誤 ---------- */

test('jsdom：未登入／invalid token → 顯示成績板讀取失敗', { skip }, async () => {
  const w = await setup({ rpcImpl: () => ({ ok: false, error: '請先登入' }) });
  const warn = board(w).querySelector('p.gx-warn');
  assert.ok(warn);
  assert.equal(warn.textContent, '成績板讀取失敗：請先登入');
  assert.equal(board(w).querySelector('table'), null);
});

test('jsdom：資料未載入前顯示讀取中', { skip }, async () => {
  const w = await setup({ mount: false });
  w.BizLvrExam.renderBoard();
  assert.equal(board(w).innerHTML, '<p class="gx-muted">讀取全員成績中…</p>');
});

/* ---------- 4. 空資料 ---------- */

test('jsdom：沒有人考試 → 顯示空資料訊息、統計為 0', { skip }, async () => {
  const w = await setup({ rpcImpl: () => overviewOk([]) });
  assert.equal(rows(w).length, 0);
  assert.match(board(w).textContent, /還沒有人考試，考完會顯示在這裡給大家看。/);
  assert.equal(stat(w, 'is-main'), '0');
  assert.equal(stat(w, 'is-done'), '0');
  assert.equal(stat(w, 'is-retake'), '0');
});

/* ---------- 5. 篩選 ---------- */

test('jsdom：處所篩選（含未填處所）、狀態篩選、無符合結果訊息', { skip }, async () => {
  const w = await setup();
  const teamOpts = [...board(w).querySelectorAll('select[data-blvr-team] option')].map((o) => [o.value, o.textContent]);
  assert.deepEqual(teamOpts, [
    ['', '全部'],
    ...['台北處', '新北處'].sort((a, b) => a.localeCompare(b, 'zh-Hant')).map((t) => [t, t]),
    ['__empty__', '未填處所']
  ]);
  const stateOpts = [...board(w).querySelectorAll('select[data-blvr-state] option')].map((o) => [o.value, o.textContent]);
  assert.deepEqual(stateOpts, [['', '全部'], ['passed', '滿分通過'], ['retake', '待補考']]);

  choose(w, 'select[data-blvr-team]', '台北處');
  assert.deepEqual(names(w), ['王小明', '陳美麗']);
  assert.equal(stat(w, 'is-main'), '2');
  assert.equal(stat(w, 'is-done'), '1');
  assert.equal(stat(w, 'is-retake'), '1');
  assert.equal(board(w).querySelector('select[data-blvr-team]').value, '台北處', '重繪後保留選擇');

  choose(w, 'select[data-blvr-state]', 'retake');
  assert.deepEqual(names(w), ['陳美麗']);
  assert.equal(board(w).querySelector('select[data-blvr-state]').value, 'retake');

  choose(w, 'select[data-blvr-team]', '__empty__');
  assert.deepEqual(names(w), ['張無處']);

  choose(w, 'select[data-blvr-state]', 'passed');
  assert.equal(rows(w).length, 0);
  assert.match(board(w).textContent, /目前篩選條件沒有符合的成績紀錄。/);
  assert.doesNotMatch(board(w).textContent, /還沒有人考試/);
  assert.equal(stat(w, 'is-main'), '0');

  choose(w, 'select[data-blvr-team]', '');
  assert.deepEqual(names(w), ['王小明']);
  choose(w, 'select[data-blvr-state]', '');
  assert.equal(rows(w).length, 4);
});

test('jsdom：全部都沒填處所時不顯示「未填處所」選項', { skip }, async () => {
  const w = await setup({ rpcImpl: () => overviewOk([row({ name: '甲', best: 10 }), row({ name: '乙', best: 12 })]) });
  const vals = [...board(w).querySelectorAll('select[data-blvr-team] option')].map((o) => o.value);
  assert.deepEqual(vals, ['']);
});

/* ---------- 6. 重新整理 ---------- */

test('jsdom：重新整理重抓 course_exam_overview 並更新畫面；已不存在的處所篩選自動重設', { skip }, async () => {
  let data = SAMPLE();
  const w = await setup({ rpcImpl: () => overviewOk(data) });
  choose(w, 'select[data-blvr-team]', '新北處');
  assert.deepEqual(names(w), ['李大華']);
  const before = overviewCalls(w);

  data = [
    row({ name: '王小明', team: '台北處', passed: true, best: 20, attempts: 2 }),
    row({ name: '新同仁', team: '桃園處', passed: true, best: 20, attempts: 1 })
  ];
  board(w).querySelector('[data-blvr-refresh]').click();
  await flush();
  assert.equal(overviewCalls(w), before + 1);
  assert.equal(board(w).querySelector('select[data-blvr-team]').value, '', '新北處已不在資料中 → 重設為全部');
  assert.deepEqual(names(w).sort(), ['新同仁', '王小明'].sort());
  assert.equal(stat(w, 'is-done'), '2');
});

/* ---------- 7. 重複 mount ---------- */

test('jsdom：重複呼叫 mount() 不會重複綁定 onChange 與 document 委派事件', { skip }, async () => {
  const added = { change: 0, click: 0 };
  let onChangeN = 0;
  const w = await setup({
    mount: false,
    beforeMount: (win) => {
      const orig = win.document.addEventListener.bind(win.document);
      win.document.addEventListener = (type, fn, opt) => {
        // 只計 biz-lvr-exam.js 的委派（CourseExam 自己的 onClick／onChange 不算）
        if (type in added && /^onBoard/.test(fn?.name || '')) added[type]++;
        return orig(type, fn, opt);
      };
      const origOn = win.CourseExam.onChange;
      win.CourseExam.onChange = (fn) => {
        onChangeN++;
        return origOn(fn);
      };
    }
  });
  for (let i = 0; i < 3; i++) {
    w.BizLvrExam.mount();
    await flush();
  }
  assert.equal(added.change, 1);
  assert.equal(added.click, 1);
  assert.equal(onChangeN, 1);

  let refreshN = 0;
  w.CourseExam.loadOverview = () => {
    refreshN++;
  };
  board(w).querySelector('[data-blvr-refresh]').click();
  assert.equal(refreshN, 1, '一次點擊只觸發一次重新整理');

  let renders = 0;
  const obs = new w.MutationObserver((recs) => (renders += recs.length));
  obs.observe(board(w), { childList: true });
  choose(w, 'select[data-blvr-state]', 'passed');
  await flush(1);
  obs.disconnect();
  assert.equal(renders, 1, '一次篩選只重繪一次');
});

/* ---------- 8. 缺少成績板元素 ---------- */

test('jsdom：DOM 沒有 #biz-lvr-exam-board 時不拋錯，作答區仍正常掛載', { skip }, async () => {
  const w = await setup({ body: ROOT_HTML, mount: false });
  assert.doesNotThrow(() => w.BizLvrExam.renderBoard());
  assert.doesNotThrow(() => w.BizLvrExam.mount());
  await flush();
  assert.doesNotThrow(() => w.BizLvrExam.renderBoard());
  assert.ok(w.document.getElementById('biz-lvr-exam-root').innerHTML.trim().length > 0);
  assert.equal(w.BizLvrExam.COURSE, 'lvrerr1221');
});

/* ---------- 9. XSS ---------- */

test('jsdom：姓名與處所含 HTML 標籤時一律跳脫，不會被解析成元素', { skip }, async () => {
  const evilName = '<img src=x onerror="window.__pwn=1">';
  const evilTeam = '<script>window.__pwn=2</script><b class="x">處</b>';
  const w = await setup({
    user: { name: evilName },
    rpcImpl: () => overviewOk([row({ name: evilName, team: evilTeam, best: 5 }), row({ name: '正常', team: '台北處', best: 8 })])
  });
  const b = board(w);
  assert.equal(b.querySelector('img'), null);
  assert.equal(b.querySelector('script'), null);
  assert.equal(b.querySelector('b.x'), null);
  assert.equal(w.__pwn, undefined);
  assert.ok(names(w).includes(evilName), '以純文字呈現姓名');
  assert.ok([...b.querySelectorAll('td.gx-office')].some((td) => td.textContent === evilTeam));
  const opt = [...b.querySelectorAll('select[data-blvr-team] option')].find((o) => o.textContent === evilTeam);
  assert.ok(opt, '處所選項也跳脫');
  assert.equal(opt.value, evilTeam);
  choose(w, 'select[data-blvr-team]', evilTeam);
  assert.deepEqual(names(w), [evilName]);
  assert.ok(rows(w)[0].classList.contains('is-me'));
});

test('jsdom：錯誤訊息含 HTML 也會跳脫', { skip }, async () => {
  const w = await setup({ rpcImpl: () => ({ ok: false, error: '<img src=x>壞了' }) });
  assert.equal(board(w).querySelector('img'), null);
  assert.equal(board(w).querySelector('.gx-warn').textContent, '成績板讀取失敗：<img src=x>壞了');
});
