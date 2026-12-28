/* T-193：115/12/21 行政週會小考（30 題）＋業務「實價登錄錯誤樣態測驗」（20 題）
 * node --test test/t193-weekly-quiz.test.mjs
 * 只用 node:vm 模擬瀏覽器全域；有 jsdom（JSDOM_PATH）時另外跑 CourseExam 掛載整合測試，沒有就略過該項。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const PENDING = 'supabase/pending-t193-weekly-quiz-20261221';

const DATA_JS = read('js/admin-weekly-quiz-1221-data.js');
/* 預覽答案檔已排除於正式版 repo（release cb3e13e）：repo 內有就用 repo 的，否則讀 repo 外測試站匯出用的 ../preview-only/（可用 PREVIEW_KEYS_1221 覆寫） */
const KEYS_1221_PATH = [process.env.PREVIEW_KEYS_1221, path.join(WT, 'js/admin-weekly-quiz-1221-preview-keys.js'), path.resolve(WT, '../preview-only/admin-weekly-quiz-1221-preview-keys.js')]
  .filter(Boolean).find((p) => fs.existsSync(p));
const KEYS_JS = fs.readFileSync(KEYS_1221_PATH || path.join(WT, 'js/admin-weekly-quiz-1221-preview-keys.js'), 'utf8');
const PREVIEW_JS = read('js/weekly-quiz-preview.js');
const MEETING_JS = read('js/admin-meeting.js');
const INDEX = read('index.html');
const APPLY = read(`${PENDING}/apply.sql`);
const ROLLBACK = read(`${PENDING}/rollback.sql`);

/** 模擬瀏覽器全域（window === globalThis），可指定主機名稱 */
function sandbox(hostname = 'toolbox.skyfunsystem.com') {
  const added = [];
  const doc = {
    readyState: 'complete',
    head: { appendChild: (el) => { added.push(el); if (el.tagName === 'script') doc.__scripts.push(el.src); } },
    __scripts: [],
    getElementById: () => null,
    createElement: (tag) => ({ tagName: tag, style: {}, set textContent(v) { this._t = v; } }),
    addEventListener() {},
    querySelector: () => null
  };
  const ctx = { location: { hostname }, document: doc, console, setTimeout, clearTimeout, setInterval, clearInterval, Promise };
  ctx.window = ctx;
  vm.createContext(ctx);
  return ctx;
}
function loadData(hostname) {
  const ctx = sandbox(hostname);
  vm.runInContext(DATA_JS, ctx);
  return ctx;
}
function loadKeys(hostname) {
  const ctx = sandbox(hostname);
  vm.runInContext(KEYS_JS, ctx);
  return ctx.QUIZ_PREVIEW_KEYS;
}
/** 解析 apply.sql 的 meetadm1221 答案 (qid → [answer, explanation]) */
function sqlKeys() {
  const out = {};
  const re = /\('meetadm1221', '([ar]\d\d)', '([1-4])', '((?:[^']|'')*)'\)/g;
  for (const m of APPLY.matchAll(re)) out[m[1]] = { answer: m[2], explain: m[3].replace(/''/g, "'") };
  return out;
}

/** vm 內建立的陣列與物件屬於另一個 realm，deepStrictEqual 會因原型不同而失敗，先轉成本 realm 的純資料 */
const plain = (x) => JSON.parse(JSON.stringify(x));

test('題目結構：meetadm1221 共 30 題（行政 a01–a10 ＋ 實登 r01–r20），每題 4 選項、id 唯一', () => {
  const ctx = loadData();
  const meet = plain(ctx.COURSE_EXAM.meetadm1221);
  assert.equal(meet.questions.length, 30);
  assert.equal(meet.durationMin, 30, '題數 × 1 分鐘');
  assert.equal(meet.kind, 'meeting');
  const ids = meet.questions.map((q) => q.id);
  assert.equal(new Set(ids).size, 30, 'id 不可重複');
  assert.deepEqual(ids.slice(0, 10), Array.from({ length: 10 }, (_, i) => `a${String(i + 1).padStart(2, '0')}`));
  assert.deepEqual(ids.slice(10), Array.from({ length: 20 }, (_, i) => `r${String(i + 1).padStart(2, '0')}`));
  for (const q of meet.questions) {
    assert.ok(q.text && q.text.length > 8, `${q.id} 題目`);
    assert.ok(q.at, `${q.id} 出處`);
    assert.equal(q.options.length, 4, `${q.id} 必須 4 選 1`);
    assert.deepEqual(q.options.map((o) => o.id).sort(), ['1', '2', '3', '4']);
    assert.equal(new Set(q.options.map((o) => o.text)).size, 4, `${q.id} 選項文字不可重複`);
    q.options.forEach((o) => assert.ok(o.text.trim(), `${q.id} 選項空白`));
  }
});

test('r01–r20 改為實務情境題：題幹與選項不含特定地址、縣市個案或內部出處字眼，且正解 id 不變', () => {
  const ctx = loadData();
  const keys = loadKeys('skyfun-toolbox-preview.pages.dev').lvrerr1221;
  const forbidden = /青年路|萬華區|台南|台中|會議記錄|公告 04|上週檢討|依會議記錄|會議記錄提醒|本週公告 04|依稽核紀錄|複審時/;
  const expectAnswer = { r01: '3', r02: '2', r03: '4', r04: '1', r05: '3', r06: '4', r07: '1', r08: '3', r09: '2', r10: '4', r11: '1', r12: '2', r13: '3', r14: '4', r15: '1', r16: '3', r17: '2', r18: '4', r19: '1', r20: '3' };
  const lvr = plain(ctx.COURSE_EXAM.lvrerr1221.questions);
  assert.equal(lvr.length, 20);
  for (const q of lvr) {
    const blob = [q.text, q.at, q.topic, ...q.options.map((o) => o.text)].join('\n');
    assert.doesNotMatch(blob, forbidden, `${q.id} 題幹／選項／標籤不可含內部或個案字眼`);
    assert.match(q.at, /^實務檢核｜/, `${q.id} 出處標籤應為實務主題`);
    assert.deepEqual(q.options.map((o) => o.id), ['1', '2', '3', '4'], `${q.id} 選項 id 維持 1–4`);
    assert.equal(keys[q.id].answer, expectAnswer[q.id], `${q.id} 正解 id 不可變`);
    assert.doesNotMatch(keys[q.id].explain, forbidden, `${q.id} 解析不可含內部或個案字眼`);
  }
  assert.equal(lvr[0].text, '簽約案件若採「領款收據（領據）」處理費用時，進件與系統填報應特別注意什麼？');
  assert.equal(lvr[15].id, 'r16');
  assert.equal(lvr[15].topic, '實登申報期限');
  assert.equal(lvr[15].text, '依租賃住宅實價登錄規定，簽訂租賃或轉租契約後，最晚應於契約簽訂日起幾日內完成實價登錄申報？');
  assert.equal(lvr[15].options[2].id, '3');
  assert.equal(lvr[15].options[2].text, '30 日內完成申報，逾期未申報或申報不實恐面臨主管機關裁罰');
  assert.equal(keys.r16.answer, '3');
  assert.doesNotMatch([lvr[15].text, lvr[15].topic, lvr[15].at, ...lvr[15].options.map((o) => o.text), keys.r16.explain].join('\n'), /車位|管理費/, 'r16 不可出車位或管理費相關內容');
  assert.equal(lvr[19].text, '案件若已經辦理實價登錄，後續想更改租期或契約內容時，下列哪一項做法才正確？');
  const assumeSocialParking = /社宅合約有出租車位|社宅.*有出租車位時/;
  for (const q of lvr) {
    if (q.id === 'r15') continue; // 選項 4 是錯誤干擾項
    const correct = q.options.find((o) => o.id === keys[q.id].answer);
    assert.doesNotMatch(`${q.text}\n${correct.text}\n${keys[q.id].explain}`, assumeSocialParking, `${q.id} 不可把社宅有出租車位當成正確前提`);
  }
});

test('業務 lvrerr1221 的 20 題與行政週會 r01–r20 是同一份（同一批物件，不是複製）', () => {
  const ctx = loadData();
  const meet = ctx.COURSE_EXAM.meetadm1221;
  const biz = ctx.COURSE_EXAM.lvrerr1221;
  assert.equal(biz.questions.length, 20);
  assert.equal(biz.questions, ctx.WEEKLY_QUIZ_1221.LVR);
  biz.questions.forEach((q, i) => assert.equal(q, meet.questions[10 + i], `${q.id} 必須是同一個物件`));
  assert.equal(biz.review, true, '業務測驗通過後可看逐題解析');
  assert.equal(biz.reviewAfterPass, true, '業務測驗須滿分通過後才看解析');
  assert.ok(!meet.review, '行政週會小考維持只回傳對錯');
  assert.ok(!meet.reviewAfterPass, '行政週會小考不套用業務測驗的通過後解析規則');
  // 業務頁面只引用同一個資料來源，沒有自己的題目
  const biz_js = read('js/biz-lvr-exam.js');
  assert.match(biz_js, /lvrerr1221/);
  assert.doesNotMatch(biz_js, /options\s*:/);
});

test('前端共用題庫檔不含答案與解析', () => {
  const ctx = loadData();
  for (const course of ['meetadm1221', 'lvrerr1221']) {
    const d = plain(ctx.COURSE_EXAM[course]);
    assert.ok(!('localAnswers' in d) && !d.examLocal, `${course} 不可走前端批改`);
    for (const q of d.questions) {
      assert.deepEqual(Object.keys(q).sort(), ['at', 'id', 'options', 'text', 'topic'], `${q.id} 只能有題目欄位`);
      q.options.forEach((o) => assert.deepEqual(Object.keys(o).sort(), ['id', 'text']));
    }
  }
  assert.doesNotMatch(DATA_JS, /answer\s*:|explain\s*:|localAnswers/);
  // 預覽答案檔不得以 <script> 直接載入 index.html（只有預覽模式動態載入）
  assert.doesNotMatch(INDEX, /<script[^>]+admin-weekly-quiz-1221-preview-keys/);
  assert.doesNotMatch(read('js/course-exam.js'), /preview-keys/);
});

test('預覽答案檔：正式站主機不會設定任何答案；測試站有 30 題答案與解析', () => {
  for (const h of ['toolbox.skyfunsystem.com', 'skyfun-toolbox.pages.dev', 'evil-skyfun-toolbox-preview.pages.dev.example.com', 'abc.skyfun-toolbox-preview.pages.dev', '']) {
    assert.equal(loadKeys(h), undefined, `主機 ${h || '(空)'} 不可載入答案`);
  }
  for (const h of ['skyfun-toolbox-preview.pages.dev', 'localhost']) {
    const keys = loadKeys(h);
    assert.equal(Object.keys(keys.meetadm1221).length, 30);
    assert.equal(keys.lvrerr1221, keys.meetadm1221);
    Object.entries(keys.meetadm1221).forEach(([qid, k]) => {
      assert.match(k.answer, /^[1-4]$/, qid);
      if (qid.startsWith('a')) assert.match(k.explain, /出處|出自/, `${qid} 解析要寫出處`);
      else assert.ok(k.explain && k.explain.length > 12, `${qid} 解析要說明實務規定`);
    });
  }
});

test('預覽模式只在測試站主機啟用', async () => {
  const run = (hostname) => {
    const ctx = loadData(hostname);
    vm.runInContext(PREVIEW_JS, ctx);
    return ctx;
  };
  const prod = run('toolbox.skyfunsystem.com');
  assert.equal(prod.QuizPreview.isPreviewHost(), false);
  assert.equal(prod.QuizPreview.canPreview('meetadm1221'), false);
  assert.equal(prod.QuizPreview.canPreview('lvrerr1221'), false);
  assert.equal(prod.QuizPreview.mount({ classList: { add() {} }, dataset: {} }, 'meetadm1221'), false);
  await assert.rejects(prod.QuizPreview.loadKeys('meetadm1221'), /正式站/);
  assert.equal(prod.document.__scripts.length, 0, '正式站不可動態載入答案檔');

  for (const h of ['abc.skyfun-toolbox-preview.pages.dev', 'skyfun-toolbox-preview.pages.dev.evil.com', '127.0.0.1.nip.io']) {
    assert.equal(run(h).QuizPreview.canPreview('meetadm1221'), false, h);
  }
  for (const h of ['skyfun-toolbox-preview.pages.dev', 'localhost']) {
    const ctx = run(h);
    assert.equal(ctx.QuizPreview.canPreview('meetadm1221'), true, h);
    assert.equal(ctx.QuizPreview.canPreview('lvrerr1221'), true, h);
    assert.equal(ctx.QuizPreview.canPreview('meetadm1208'), false, '沒有 previewKeysSrc 的課程不啟用');
  }
  assert.match(PREVIEW_JS, /測試站預覽模式，成績不列入正式紀錄/);
  // course-exam.js 只在伺服器回報沒有題目時才交給預覽模式
  const CE = read('js/course-exam.js');
  assert.match(CE, /Number\(pr\.total\) === 0 && window\.QuizPreview\?\.canPreview/);
  assert.match(CE, /還沒有考試題目\/\.test\(e\.message\) && window\.QuizPreview\?\.canPreview/);
});

test('apply.sql 答案／解析與預覽答案檔一致；lvrerr1221 由 meetadm1221 的 r01–r20 複製；rollback 只動這兩個課程', () => {
  const keys = loadKeys('skyfun-toolbox-preview.pages.dev').meetadm1221;
  const sql = sqlKeys();
  assert.equal(Object.keys(sql).length, 30);
  for (const [qid, k] of Object.entries(keys)) {
    assert.ok(sql[qid], qid);
    assert.equal(sql[qid].answer, k.answer, `${qid} 答案不一致`);
    assert.equal(sql[qid].explain, k.explain, `${qid} 解析不一致`);
  }
  assert.match(APPLY, /select 'lvrerr1221', qid, answer, explanation\s+from public\.course_exam_keys\s+where course = 'meetadm1221' and qid like 'r%'/);
  assert.match(APPLY, /array\['lvrerr1221'\]/, 'course_exam_review 只開放業務測驗');
  assert.match(APPLY, /if not v_row\.passed then/, '未通過不可回傳解析');
  assert.match(APPLY, /通過後才能看逐題解析/);
  assert.doesNotMatch(APPLY, /create or replace function public\.course_exam_(start|submit|progress|overview)/);
  const deletes = [...ROLLBACK.matchAll(/^delete from public\.course_exam_keys where (.+);$/gm)].map((m) => m[1]);
  assert.deepEqual(deletes, ["course in ('meetadm1221', 'lvrerr1221')"]);
  // 審查用答案對照檔也涵蓋 30 題
  const md = read(`${PENDING}/answer-key.md`);
  for (const [qid, k] of Object.entries(keys)) assert.match(md, new RegExp(`\\| ${qid} \\|[^\\n]*\\| \\*\\*${k.answer}\\*\\* \\|`), `answer-key.md ${qid}`);
});

test('週會檔案：MEETINGS 含 1151221（meetadm1221），簡報 5 張 jpg 存在', () => {
  const ctx = sandbox();
  vm.runInContext(MEETING_JS, ctx);
  const idx = ctx.AdminMeeting.MEETINGS.findIndex((x) => x.id === '1151221'); // T-238 起 1151228 排在最前面
  assert.ok(idx >= 0, 'MEETINGS 必須保留 1151221');
  const m = ctx.AdminMeeting.MEETINGS[idx];
  assert.equal(m.id, '1151221');
  assert.equal(m.date, '115/12/21');
  assert.equal(m.course, 'meetadm1221');
  assert.equal(m.slides.length, 5);
  assert.match(m.slides[0], /行政管理部公告｜客訴、訪查與契約作業暨派案提醒/);
  assert.match(m.slides[3], /上週實價登錄錯誤樣態檢討/);
  m.slides.forEach((_, i) => {
    const f = path.join(WT, `assets/meetings/1151221/${String(i + 1).padStart(2, '0')}.jpg`);
    assert.ok(fs.existsSync(f), `缺少 ${f}`);
    const b = fs.readFileSync(f);
    assert.ok(b.length > 20000, '簡報圖太小');
    assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8, 'JPEG 開頭');
    assert.equal(b[b.length - 2], 0xff); assert.equal(b[b.length - 1], 0xd9, 'JPEG 結尾');
  });
  // 前一週仍保留
  assert.equal(ctx.AdminMeeting.MEETINGS[idx + 1].id, '1151214');
});

test('index.html：新 script、業務專區入口卡片與頁面路由', () => {
  assert.match(INDEX, /<script src="\.\/js\/admin-weekly-quiz-1221-data\.js\?v=20261221-t193-r4"><\/script>/);
  for (const f of ['weekly-quiz-preview.js', 'biz-lvr-exam.js']) {
    // T-222 起 biz-lvr-exam.js 已改版，只確認有載入（不綁死版本號）
    assert.match(INDEX, new RegExp(`<script src="\\./js/${f.replace('.', '\\.')}\\?v=[\\w.-]+"></script>`), f);
  }
  assert.match(read('js/admin-weekly-quiz-1221-data.js'), /admin-weekly-quiz-1221-preview-keys\.js\?v=20261221-t193-r4/);
  assert.match(INDEX, /<script src="\.\/js\/course-exam\.js\?v=[\w.-]+"><\/script>/); // T-229 起已改版
  assert.match(INDEX, /<script src="\.\/js\/admin-meeting\.js\?v=[\w.-]+"><\/script>/); // T-229／T-230／T-238 起已改版
  assert.match(INDEX, /滿分通過即完成，通過後可查看各題解析/);
  assert.match(INDEX, /20 題、滿分通過即完成，通過後可看解析/);
  // 資料檔要在 course-exam.js 之前載入
  assert.ok(INDEX.indexOf('admin-weekly-quiz-1221-data.js') < INDEX.indexOf('js/course-exam.js?v='));
  // 入口卡片緊接在業務專區「執行要點考試」之後
  const guide = INDEX.indexOf(`onclick="showPage('business-guide-exam')"`);
  const card = INDEX.indexOf(`onclick="showPage('business-lvr-exam')"`);
  assert.ok(guide > 0 && card > guide && card - guide < 800, '卡片要靠近執行要點考試');
  assert.match(INDEX, /id="page-business-lvr-exam"/);
  assert.match(INDEX, /<div id="biz-lvr-exam-root" data-cx-root><\/div>/);
  assert.match(INDEX, /'business-lvr-exam': 'page-business-lvr-exam'/);
  assert.match(INDEX, /pageName === 'business-lvr-exam' && window\.BizLvrExam/);
  // 權限：不另外縮小（不在任何受限專區清單）
  for (const list of ['ADMIN_ZONE_PAGES', 'BIZ_SUPERVISOR_PAGES', 'FINANCE_PAGES', 'RENTMANAGER_ZONE_PAGES']) {
    const m = INDEX.match(new RegExp(`const ${list} = \\{([\\s\\S]*?)\\};`));
    assert.ok(m, list);
    assert.doesNotMatch(m[1], /business-lvr-exam/, `${list} 不可包含業務測驗`);
  }
});

/* ---------- jsdom 整合（可選） ---------- */
let JSDOM = null;
try {
  ({ JSDOM } = createRequire(import.meta.url)(process.env.JSDOM_PATH || 'jsdom'));
} catch (_) {
  JSDOM = null;
}

async function mountExam(url, rpcImpl) {
  const dom = new JSDOM('<!doctype html><head></head><body><div id="biz-lvr-exam-root" data-cx-root></div></body>', { runScripts: 'outside-only', url });
  const w = dom.window;
  w.__calls = [];
  w.skyfunAuth = { getToken: () => 'TOKEN', rpc: async (n, a) => { w.__calls.push([n, a]); return rpcImpl(n, a); } };
  w.confirm = () => true;
  w.alert = () => {};
  w.HTMLElement.prototype.scrollIntoView = function () {};
  for (const f of ['js/admin-weekly-quiz-1221-data.js', 'js/weekly-quiz-preview.js', 'js/course-exam.js', 'js/biz-lvr-exam.js']) w.eval(read(f));
  w.BizLvrExam.mount();
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  return w;
}
const noKeysRpc = (n) => (n === 'course_exam_progress' ? { ok: true, total: 0, passed: false, best: null, items: [] } : { ok: false, error: '這個課程還沒有考試題目' });

async function answerPreview(w, root, keys, mutate) {
  w.eval(KEYS_JS);
  root.querySelectorAll('.gx-q').forEach((q) => {
    const qid = q.querySelector('input').dataset.qpvQ;
    const want = mutate ? mutate(qid, keys[qid].answer) : keys[qid].answer;
    const input = q.querySelector(`input[value="${want}"]`);
    input.checked = true;
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
  });
}

test('jsdom：測試站預覽未通過 → 只顯示分數與答錯題號，不顯示正解與解析，可重考', { skip: !JSDOM && '沒有 jsdom' }, async () => {
  const w = await mountExam('https://skyfun-toolbox-preview.pages.dev/?page=business-lvr-exam', noKeysRpc);
  const root = w.document.getElementById('biz-lvr-exam-root');
  assert.match(root.textContent, /滿分通過即完成，通過後可查看各題解析/);
  root.querySelector('[data-qpv="start"]').click();
  w.eval(KEYS_JS);
  const keys = w.QUIZ_PREVIEW_KEYS.lvrerr1221;
  await answerPreview(w, root, keys, (qid, ans) => (qid === 'r03' ? (ans === '1' ? '2' : '1') : ans));
  root.querySelector('[data-qpv="submit"]').click();
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  assert.match(root.textContent, /答對 19／20 題/);
  assert.match(root.textContent, /尚未通過/);
  assert.match(root.textContent, /答錯題號/);
  assert.doesNotMatch(root.textContent, /正確答案/);
  assert.doesNotMatch(root.textContent, /逐題解析/);
  assert.equal(root.querySelectorAll('.qpv-line.is-exp').length, 0);
  assert.equal(root.querySelectorAll('.qpv-line.is-key').length, 0);
  assert.ok(root.querySelector('[data-qpv="start"]'), '未通過應可重考');
  const hist = JSON.parse(w.localStorage.getItem('quizPreview-v1-lvrerr1221'));
  assert.equal(hist[0].correct, 19);
  assert.equal(hist[0].passed, false);
  assert.equal(w.localStorage.getItem('quizPreviewPass-v1-lvrerr1221'), null);
  const leaked = JSON.stringify(hist);
  assert.doesNotMatch(leaked, /explain|正確答案/);
  Object.values(keys).forEach((k) => assert.ok(!root.textContent.includes(k.explain), '未通過不可顯示解析'));
});

test('jsdom：測試站＋伺服器無題目 → 預覽滿分通過後顯示解析並鎖定不可重考', { skip: !JSDOM && '沒有 jsdom' }, async () => {
  const w = await mountExam('https://skyfun-toolbox-preview.pages.dev/?page=business-lvr-exam', noKeysRpc);
  const root = w.document.getElementById('biz-lvr-exam-root');
  assert.match(root.textContent, /測試站預覽模式，成績不列入正式紀錄/);
  root.querySelector('[data-qpv="start"]').click();
  assert.equal(root.querySelectorAll('.gx-q').length, 20);
  // 答案檔由預覽模式動態載入；jsdom 不抓外部檔，直接在頁面上執行同一份檔案模擬載入完成
  w.eval(KEYS_JS);
  const keys = w.QUIZ_PREVIEW_KEYS.lvrerr1221;
  await answerPreview(w, root, keys);
  root.querySelector('[data-qpv="submit"]').click();
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  assert.match(root.textContent, /100 分（答對 20／20 題）/);
  assert.match(root.textContent, /逐題解析/);
  assert.equal(root.querySelectorAll('.qpv-line.is-exp').length, 20);
  assert.equal(root.querySelector('[data-qpv="start"]'), null, '滿分通過後不可再考');
  const hist = JSON.parse(w.localStorage.getItem('quizPreview-v1-lvrerr1221'));
  assert.equal(hist[0].correct, 20);
  assert.ok(!w.__calls.some(([n]) => n === 'course_exam_submit'), '預覽模式不可寫資料庫');
  root.querySelector('[data-qpv="home"]').click();
  assert.match(root.textContent, /已滿分通過/);
  assert.match(root.textContent, /不可再重複作答/);
  assert.match(root.textContent, /逐題解析/);
  assert.equal(root.querySelector('[data-qpv="start"]'), null);
  w.BizLvrExam.mount();
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  const again = w.document.getElementById('biz-lvr-exam-root');
  assert.match(again.textContent, /已滿分通過/);
  assert.equal(again.querySelector('[data-qpv="start"]'), null);
});

function liveRpcFactory(keys) {
  const attempts = [];
  let passed = false;
  return (n, a) => {
    if (n === 'course_exam_progress') {
      return {
        ok: true, total: 20, passed, best: attempts.filter((x) => x.status === 'submitted').reduce((m, x) => Math.max(m, x.correct || 0), 0) || null,
        items: attempts.filter((x) => x.status === 'submitted').map((x) => ({
          id: x.id, retake: x.retake, status: x.status, correct: x.correct, total: 20, passed: x.passed,
          startedAt: x.startedAt, durationSec: 30, autoSubmitted: false
        }))
      };
    }
    if (n === 'course_exam_start') {
      if (passed) return { ok: false, done: true, error: '這個課程的考試已經滿分通過' };
      const id = attempts.length + 1;
      const qids = Object.keys(keys);
      const row = { id, retake: attempts.length, status: 'in_progress', qids, startedAt: new Date().toISOString() };
      attempts.push(row);
      return { ok: true, resumed: false, attemptId: id, qids, retake: row.retake, deadlineAt: new Date(Date.now() + 20 * 60000).toISOString(), serverNow: new Date().toISOString() };
    }
    if (n === 'course_exam_submit') {
      const row = attempts.find((x) => x.id === Number(a.p_attempt_id));
      const results = {};
      let correct = 0;
      row.qids.forEach((qid) => {
        const ok = a.p_answers[qid] === keys[qid].answer;
        results[qid] = ok;
        if (ok) correct += 1;
      });
      row.status = 'submitted';
      row.correct = correct;
      row.passed = correct === 20;
      row.answers = a.p_answers;
      row.results = results;
      if (row.passed) passed = true;
      return { ok: true, attemptId: row.id, course: 'lvrerr1221', retake: row.retake, correct, total: 20, passed: row.passed, results, durationSec: 30, overtime: false, autoSubmitted: false };
    }
    if (n === 'course_exam_review') {
      const row = attempts.find((x) => x.id === Number(a.p_attempt_id));
      if (!row || row.status !== 'submitted') return { ok: false, error: '交卷後才能看逐題解析' };
      if (!row.passed) return { ok: false, error: '通過後才能看逐題解析', correct: row.correct, total: 20, passed: false };
      return {
        ok: true, attemptId: row.id, course: 'lvrerr1221', retake: row.retake, correct: row.correct, total: 20, passed: true,
        items: row.qids.map((qid) => ({ qid, answer: keys[qid].answer, explain: keys[qid].explain, yours: row.answers[qid], ok: !!row.results[qid] }))
      };
    }
    return { ok: false, error: 'unexpected ' + n };
  };
}

async function answerCourse(w, root, keys, mutate) {
  root.querySelectorAll('.gx-q').forEach((q) => {
    const qid = q.querySelector('input').dataset.cxQ;
    const want = mutate ? mutate(qid, keys[qid].answer) : keys[qid].answer;
    const input = q.querySelector(`input[value="${want}"]`);
    input.checked = true;
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
  });
}

test('jsdom：正式評分未通過 → 不呼叫或不顯示解析與正解，可重考', { skip: !JSDOM && '沒有 jsdom' }, async () => {
  const all = plain(loadKeys('skyfun-toolbox-preview.pages.dev').lvrerr1221);
  const keys = Object.fromEntries(Object.keys(all).filter((k) => k.startsWith('r')).map((k) => [k, all[k]]));
  const w = await mountExam('https://toolbox.skyfunsystem.com/?page=business-lvr-exam', liveRpcFactory(keys));
  const root = w.document.getElementById('biz-lvr-exam-root');
  assert.match(root.textContent, /滿分通過即完成，通過後可查看各題解析/);
  root.querySelector('[data-cx="start"]').click();
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(root.querySelectorAll('.gx-q').length, 20);
  await answerCourse(w, root, keys, (qid, ans) => (qid === 'r03' ? (ans === '1' ? '2' : '1') : ans));
  root.querySelector('[data-cx="submit"]').click();
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
  assert.match(root.textContent, /答對 19／20 題/);
  assert.match(root.textContent, /還沒全對/);
  assert.match(root.textContent, /通過後才可查看各題解析/);
  assert.doesNotMatch(root.textContent, /正確答案/);
  assert.equal(root.querySelectorAll('.qpv-line.is-exp').length, 0);
  assert.ok(!w.__calls.some(([n]) => n === 'course_exam_review'), '未通過不可呼叫解析 RPC');
  Object.values(plain(keys)).forEach((k) => assert.ok(!root.textContent.includes(k.explain), '未通過畫面不可出現解析文字'));
  assert.ok(root.querySelector('[data-cx="start"]'), '未通過應可重考');
});

test('jsdom：正式評分滿分通過 → 顯示解析、鎖定完成、重進頁仍顯示解析且不可重考', { skip: !JSDOM && '沒有 jsdom' }, async () => {
  const all = plain(loadKeys('skyfun-toolbox-preview.pages.dev').lvrerr1221);
  const keys = Object.fromEntries(Object.keys(all).filter((k) => k.startsWith('r')).map((k) => [k, all[k]]));
  const rpc = liveRpcFactory(keys);
  const w = await mountExam('https://toolbox.skyfunsystem.com/?page=business-lvr-exam', rpc);
  const root = w.document.getElementById('biz-lvr-exam-root');
  root.querySelector('[data-cx="start"]').click();
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
  await answerCourse(w, root, keys);
  root.querySelector('[data-cx="submit"]').click();
  for (let i = 0; i < 16; i++) await new Promise((r) => setTimeout(r, 0));
  assert.match(root.textContent, /100 分（答對 20／20 題）/);
  assert.match(root.textContent, /逐題解析/);
  assert.equal(root.querySelectorAll('.qpv-line.is-exp').length, 20);
  assert.equal(root.querySelector('[data-cx="start"]'), null);
  assert.ok(w.__calls.some(([n]) => n === 'course_exam_review'), '通過後應讀取解析');
  root.querySelector('[data-cx="home"]').click();
  for (let i = 0; i < 16; i++) await new Promise((r) => setTimeout(r, 0));
  assert.match(root.textContent, /已滿分通過/);
  assert.equal(root.querySelector('[data-cx="start"]'), null, '通過後首頁不可再考');
  assert.match(root.textContent, /逐題解析/);
});

test('jsdom：正式站主機即使伺服器無題目也不啟用預覽模式', { skip: !JSDOM && '沒有 jsdom' }, async () => {
  const w = await mountExam('https://toolbox.skyfunsystem.com/?page=business-lvr-exam', noKeysRpc);
  const root = w.document.getElementById('biz-lvr-exam-root');
  assert.doesNotMatch(root.textContent, /預覽模式/);
  assert.ok(!root.querySelector('[data-qpv]'));
  assert.equal(w.QUIZ_PREVIEW_KEYS, undefined);
  assert.ok(![...w.document.scripts].some((s) => /preview-keys/.test(s.src)));
});
