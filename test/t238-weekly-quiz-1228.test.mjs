/* T-238：115/12/28 行政週會合併簡報 19 頁（行政管理部 7 頁＋地政司解約 SOP 12 頁）＋30 題行政週會小考（meetadm1228）
 * node --test test/t238-weekly-quiz-1228.test.mjs
 * 同一支測試可在兩處執行：
 *  - 正式版 repo（有 .git）：預覽答案檔不可在 repo 內，預設讀 repo 外 ../preview-only/admin-weekly-quiz-1228-preview-keys.js（可用 PREVIEW_KEYS_1228 覆寫）。
 *  - 測試版部署目錄（無 .git）：預覽答案檔讀本目錄 js/，並比對與 PREVIEW_ONLY_1228（預設 /workspace/t238-weekly-deploy/preview-only/…）一致；
 *    1221 題庫等不可更動的檔案改與正式版 repo（REPO_1228，預設 /workspace/t238-weekly-deploy/repo）的 git HEAD 比對。
 * 題庫原稿預設讀 /workspace/t238-quiz-20/quiz-20.json（q01–q20，可用 QUIZ_JSON 覆寫）＋
 * /workspace/t238-weekly-deploy/v2-19slides/quiz-sop-10.json（q21–q30，可用 QUIZ_SOP_JSON 覆寫）。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');
const PENDING = 'supabase/pending-t238-weekly-quiz-20261228';
const IS_REPO = fs.existsSync(path.join(WT, '.git'));
const PREVIEW_ONLY = process.env.PREVIEW_ONLY_1228 || '/workspace/t238-weekly-deploy/preview-only/admin-weekly-quiz-1228-preview-keys.js';
const REPO = process.env.REPO_1228 || '/workspace/t238-weekly-deploy/repo';
const KEYS_PATH = process.env.PREVIEW_KEYS_1228 || (IS_REPO
  ? path.resolve(WT, '../preview-only/admin-weekly-quiz-1228-preview-keys.js')
  : path.join(WT, 'js/admin-weekly-quiz-1228-preview-keys.js'));
const QUIZ_JSON = process.env.QUIZ_JSON || '/workspace/t238-quiz-20/quiz-20.json';
const QUIZ_SOP_JSON = process.env.QUIZ_SOP_JSON || '/workspace/t238-weekly-deploy/v2-19slides/quiz-sop-10.json';

const DATA_JS = read('js/admin-weekly-quiz-1228-data.js');
const DATA_1221 = read('js/admin-weekly-quiz-1221-data.js');
const KEYS_JS = fs.readFileSync(KEYS_PATH, 'utf8');
const PREVIEW_JS = read('js/weekly-quiz-preview.js');
const MEETING_JS = read('js/admin-meeting.js');
const INDEX = read('index.html');
const DASH = read('admin/admin-meeting-exam-dashboard.html');
const APPLY = read(`${PENDING}/apply.sql`);
const ROLLBACK = read(`${PENDING}/rollback.sql`);
const SRC20 = JSON.parse(fs.readFileSync(QUIZ_JSON, 'utf8')).questions;
const SRC10 = JSON.parse(fs.readFileSync(QUIZ_SOP_JSON, 'utf8')).questions;
const SRC = [...SRC20, ...SRC10];
const N = 30;
const QIDS = Array.from({ length: N }, (_, i) => `q${String(i + 1).padStart(2, '0')}`);
const SLIDES = [
  '115/12/28 行政管理部公告（封面）',
  '公告 1、2｜300億補件信箱改用 Gmail・未投保第一產物與誠實險簽核',
  '公告 3、4、5｜強制排氣熱水器室內外判定・業績統計表歸檔・普專業務職稱',
  '公告 6、7、8｜工具箱租金調整・300億補件通知核對流程・全面使用複審檢核表',
  '領款收據主管照會紀錄｜工具箱操作步驟與財務退件提醒',
  '複審與實價登錄查錯獎懲辦法（含 115/11/27 財務查錯增補）',
  '承租人死亡｜押金返還作業流程、特殊案件補充文件與重要提醒',
  '地政司解約 SOP（封面）',
  '代管解約｜登錄系統、按代管業資訊提供、輸入編號並查詢',
  '星鴻系統｜合約明細或實價登錄查詢可查到資訊登錄編號',
  '代管解約｜按提前終止委管契約並按確定',
  '代管解約｜輸入解約日與解約原因、儲存並按確定',
  '代管解約｜完成後顯示終止契約的時間',
  '包租沒有解約，轉租解約｜按包租業資訊提供、輸入編號、按轉租',
  '包租沒有解約，轉租解約｜按提前終止轉租並按確定',
  '包租沒有解約，轉租解約｜輸入解約日與解約原因並儲存',
  '轉租解約，包租也解約｜轉租約先解約，回首頁重新叫出案件後按提前終止包租契約',
  '轉租解約，包租也解約｜按確定',
  '轉租解約，包租也解約｜輸入包租契約解約日與原因並儲存'
];
const JPGS = Array.from({ length: 19 }, (_, i) => `${String(i + 1).padStart(2, '0')}.jpg`);

function sandbox(hostname = 'toolbox.skyfunsystem.com') {
  const doc = {
    readyState: 'complete',
    head: { appendChild: (el) => { if (el.tagName === 'script') doc.__scripts.push(el.src); } },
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
const plain = (x) => JSON.parse(JSON.stringify(x));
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
function sqlKeys() {
  const out = {};
  const re = /\('meetadm1228', '(q\d\d)', '([1-4])', '((?:[^']|'')*)'\)/g;
  for (const m of APPLY.matchAll(re)) out[m[1]] = { answer: m[2], explain: m[3].replace(/''/g, "'") };
  return out;
}

test('週會：MEETINGS[0] 是 1151228（meetadm1228），19 張 01.jpg–19.jpg 存在且為合法 JPEG、沒有其他檔案；1151221 保留在後方', () => {
  const ctx = sandbox();
  vm.runInContext(MEETING_JS, ctx);
  const list = ctx.AdminMeeting.MEETINGS;
  const m = list[0];
  assert.equal(m.id, '1151228');
  assert.equal(m.course, 'meetadm1228');
  assert.equal(m.date, '115/12/28');
  assert.equal(m.title, '行政周會');
  assert.equal(m.slideVer, '20261228-t238-v2');
  assert.equal(m.slides.length, 19);
  assert.deepEqual(plain(m.slides), SLIDES);
  const dir = path.join(WT, 'assets/meetings/1151228');
  assert.deepEqual(fs.readdirSync(dir).sort(), JPGS, '目錄內只能有 01.jpg–19.jpg');
  for (const f of JPGS) {
    const b = fs.readFileSync(path.join(dir, f));
    assert.ok(b.length > 10000 && b.length < 400000, `${f} 大小 ${b.length}`);
    assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8, `${f} JPEG 開頭`);
    assert.equal(b[b.length - 2], 0xff); assert.equal(b[b.length - 1], 0xd9, `${f} JPEG 結尾`);
    // SOF0／SOF2 尺寸 1467×825
    let i = 2, wh = null;
    while (i < b.length - 9) {
      if (b[i] !== 0xff) { i++; continue; }
      const mk = b[i + 1];
      if (mk >= 0xc0 && mk <= 0xc3) { wh = [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; break; }
      i += 2 + b.readUInt16BE(i + 2);
    }
    assert.deepEqual(wh, [1467, 825], `${f} 尺寸`);
  }
  assert.equal(list[1].id, '1151221');
  assert.equal(list[1].course, 'meetadm1221');
  assert.equal(list[1].slides.length, 5);
  assert.equal(list[2].id, '1151214');
  assert.equal(new Set(list.map((x) => x.id)).size, list.length, '週會 id 不重複');
});

// 合併 19 頁簡報：原第 3 頁後插入「公告 6、7、8」（第 4 頁），原第 4、5、6 頁改為第 5、6、7 頁；
// q21–q30 指向地政司解約 SOP（第 8–19 頁）。原稿 JSON 仍是舊頁碼，此處為唯一允許的 at 修正。
const AT_PAGE_SHIFT = { '第 4 頁': '第 5 頁', '第 5 頁': '第 6 頁', '第 6 頁': '第 7 頁' };
const shiftAt = (at) => at.replace(/^第 \d+ 頁/, (m) => AT_PAGE_SHIFT[m] || m);
const AT_SOP = {
  q21: '第 9 頁｜地政司解約 SOP・代管解約',
  q22: '第 10 頁｜地政司解約 SOP・星鴻系統合約明細或實價登錄查詢',
  q23: '第 11 頁｜地政司解約 SOP・提前終止委管契約',
  q24: '第 12 頁｜地政司解約 SOP・代管解約日與解約原因',
  q25: '第 13 頁｜地政司解約 SOP・完成後顯示終止契約的時間',
  q26: '第 14 頁｜地政司解約 SOP・包租沒有解約，轉租解約',
  q27: '第 15 頁｜地政司解約 SOP・提前終止轉租',
  q28: '第 16 頁｜地政司解約 SOP・轉租解約日與解約原因',
  q29: '第 17 頁｜地政司解約 SOP・轉租解約，包租也解約',
  q30: '第 17～19 頁｜地政司解約 SOP・提前終止包租契約'
};
const expectedAt = (s, i) => (i < 20 ? shiftAt(s.at) : AT_SOP[s.id]);

test('題庫：meetadm1228 共 30 題 q01–q30，每題 4 選項、id 唯一；q01–q20 與 quiz-20.json、q21–q30 與 quiz-sop-10.json 一致', () => {
  const d = plain(loadData().COURSE_EXAM.meetadm1228);
  assert.equal(d.title, '115/12/28 行政週會小考（行政管理部公告・查錯獎懲・押金返還・實價登錄解約說明）');
  assert.equal(d.video, '115/12/28 行政週會簡報');
  assert.equal(d.kind, 'meeting');
  assert.equal(d.durationMin, 30);
  assert.equal(d.durationMin, d.questions.length, '題數 × 1 分鐘');
  assert.equal(d.previewKeysSrc, './js/admin-weekly-quiz-1228-preview-keys.js?v=20261228-t238-v2');
  assert.ok(!d.review && !d.reviewAfterPass && !d.examLocal && !('localAnswers' in d));
  assert.deepEqual(d.questions.map((q) => q.id), QIDS);
  assert.equal(SRC20.length, 20);
  assert.equal(SRC10.length, 10);
  d.questions.forEach((q, i) => {
    const s = SRC[i];
    const fields = ['at', 'id', 'options', 'text', 'topic'].sort();
    assert.deepEqual(Object.keys(q).sort(), fields, `${q.id} 只能有題目欄位`);
    if (i < 20) assert.ok('at' in s, `${s.id} 原題有 at`);
    assert.equal(q.id, s.id);
    assert.equal(q.topic, s.topic);
    assert.equal(q.at, expectedAt(s, i), `${q.id} at 頁碼（合併 19 頁後）`);
    assert.equal(q.text, s.text);
    assert.deepEqual(q.options, s.options.map((o) => ({ id: o.id, text: o.text })));
    assert.deepEqual(q.options.map((o) => o.id), ['1', '2', '3', '4']);
    assert.equal(new Set(q.options.map((o) => o.text)).size, 4, `${q.id} 選項文字不可重複`);
    q.options.forEach((o) => assert.deepEqual(Object.keys(o).sort(), ['id', 'text']));
  });
  // q01–q20 與 T-238 第一版（正式版 repo 已提交）題幹、選項、topic 相同；at 只允許第 4/5/6 頁 → 第 5/6/7 頁
  const ctx0 = sandbox();
  vm.runInContext(execFileSync('git', ['show', 'HEAD:js/admin-weekly-quiz-1228-data.js'], { cwd: IS_REPO ? WT : REPO, encoding: 'utf8' }), ctx0);
  const old = plain(ctx0.COURSE_EXAM.meetadm1228.questions);
  assert.equal(old.length, 20);
  assert.deepEqual(d.questions.slice(0, 20), old.map((q) => ({ ...q, at: shiftAt(q.at) })), 'q01–q20 除 at 頁碼外不可更動');
  const PAGES = { q01: 2, q05: 3, q10: 5, q12: 5, q13: 6, q17: 6, q18: 7, q20: 7 };
  for (const [id, n] of Object.entries(PAGES)) assert.ok(d.questions.find((q) => q.id === id).at.startsWith(`第 ${n} 頁｜`), `${id} 在第 ${n} 頁`);
});

test('前端題庫檔不含任何正解欄位；正式版 repo 沒有預覽答案檔與 591 測試版檔；index.html 不直接載入答案檔', () => {
  assert.doesNotMatch(DATA_JS, /answer|explain|localAnswers|QUIZ_PREVIEW_KEYS/);
  // 解析文字也不可出現在前端題庫
  SRC.forEach((s) => assert.ok(!DATA_JS.includes(s.explain), `${s.id} 解析不可出現在前端`));
  assert.doesNotMatch(INDEX, /<script[^>]+preview-keys/);
  if (IS_REPO) {
    for (const f of ['js/admin-weekly-quiz-1228-preview-keys.js', 'js/admin-weekly-quiz-1221-preview-keys.js', 'functions/api/591-community-lookup.js']) {
      assert.ok(!fs.existsSync(path.join(WT, f)), `正式版 repo 不可有 ${f}`);
    }
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: WT, encoding: 'utf8' });
    assert.doesNotMatch(files, /preview-keys/, 'git 不可追蹤（或待加入）任何 preview-keys 檔');
    assert.doesNotMatch(files, /591-community-lookup/);
  } else {
    // 測試版部署目錄：預覽答案檔與 repo 外 preview-only 版本一致
    assert.equal(KEYS_JS, fs.readFileSync(PREVIEW_ONLY, 'utf8'), '測試站 js/ 預覽答案檔須與 preview-only 一致');
  }
});

test('index.html：1228 題庫在 1221 下方、course-exam.js 之前；admin-meeting.js 版本更新；不帶 -preview Worker URL', () => {
  const a = '<script src="./js/admin-weekly-quiz-1221-data.js?v=20261221-t193-r4"></script>';
  const b = '<script src="./js/admin-weekly-quiz-1228-data.js?v=20261228-t238-v2"></script>';
  assert.ok(INDEX.includes(a) && INDEX.includes(b));
  assert.ok(INDEX.indexOf(a) < INDEX.indexOf(b));
  assert.ok(INDEX.indexOf(b) < INDEX.indexOf('js/course-exam.js?v='));
  assert.match(INDEX, /<script src="\.\/js\/admin-meeting\.js\?v=20261228-t238-v2(?:-t256b)?"><\/script>/); // T-256b：行政專區瀏覽者不作答
  assert.equal(INDEX.split('js/admin-weekly-quiz-1228-data.js?v=').length, 2, '1228 題庫只載入一次');
  assert.equal(INDEX.split('js/admin-meeting.js?v=').length, 2, 'admin-meeting.js 只載入一次');
  assert.doesNotMatch(INDEX, /workers\.dev[^"'\s]*-preview|-preview\.[\w-]+\.workers\.dev/);
});

test('測試站預覽答案檔：正式站主機不設定任何答案；測試站有 q01–q30 的 answer 與 explain', () => {
  for (const h of ['toolbox.skyfunsystem.com', 'skyfun-toolbox.pages.dev', 'abc.skyfun-toolbox-preview.pages.dev', 'skyfun-toolbox-preview.pages.dev.evil.com', '']) {
    const ctx = sandbox(h);
    vm.runInContext(KEYS_JS, ctx);
    assert.equal(ctx.QUIZ_PREVIEW_KEYS, undefined, `主機 ${h || '(空)'} 不可載入答案`);
    assert.equal(ctx.__WEEKLY_QUIZ_PREVIEW_KEYS, undefined);
  }
  for (const h of ['skyfun-toolbox-preview.pages.dev', 'localhost']) {
    const ctx = sandbox(h);
    vm.runInContext(KEYS_JS, ctx);
    const k = plain(ctx.QUIZ_PREVIEW_KEYS.meetadm1228);
    assert.deepEqual(Object.keys(k), QIDS);
    assert.equal(ctx.__WEEKLY_QUIZ_PREVIEW_KEYS.meetadm1228, ctx.QUIZ_PREVIEW_KEYS.meetadm1228);
    assert.equal(ctx.QUIZ_PREVIEW_KEYS.meetadm1221, undefined, '不可覆寫 1221 答案');
    Object.values(k).forEach((x) => { assert.match(x.answer, /^[1-4]$/); assert.ok(x.explain.length > 10); });
  }
});

test('apply.sql 的 30 筆答案 = quiz-20.json＋quiz-sop-10.json = 預覽答案檔（100% 一致）；rollback.sql 只動 meetadm1228', () => {
  const keys = plain(loadKeys('skyfun-toolbox-preview.pages.dev').meetadm1228);
  const sql = sqlKeys();
  assert.deepEqual(Object.keys(sql), QIDS);
  for (const s of SRC) {
    assert.equal(sql[s.id].answer, s.answer, `${s.id} SQL vs JSON 答案`);
    assert.equal(sql[s.id].explain, s.explain, `${s.id} SQL vs JSON 解析`);
    assert.equal(keys[s.id].answer, s.answer, `${s.id} 預覽 vs JSON 答案`);
    assert.equal(keys[s.id].explain, s.explain, `${s.id} 預覽 vs JSON 解析`);
  }
  assert.match(APPLY, /^begin;$/m);
  assert.match(APPLY, /^alter table public\.course_exam_keys add column if not exists explanation text;$/m);
  assert.match(APPLY, /^delete from public\.course_exam_keys where course = 'meetadm1228';$/m);
  assert.match(APPLY, /^insert into public\.course_exam_keys \(course, qid, answer, explanation\) values$/m);
  assert.match(APPLY, /^commit;$/m);
  assert.equal((APPLY.match(/\('meetadm1228', /g) || []).length, N);
  assert.match(APPLY, /30 題/);
  assert.match(APPLY, /限時 30 分鐘/);
  assert.doesNotMatch(APPLY, /20 題|限時 20/);
  assert.doesNotMatch(APPLY.replace(/^--.*$/gm, ''), /meetadm1221|lvrerr1221|create (or replace )?function|drop |truncate|update /i);
  const dels = [...ROLLBACK.matchAll(/^delete from (\S+) where (.+);$/gm)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(dels, ["public.course_exam_keys course = 'meetadm1228'"]);
  assert.match(ROLLBACK, /^-- delete from public\.course_exam_attempts where course = 'meetadm1228';$/m, '作答紀錄刪除僅為註解');
  assert.doesNotMatch(ROLLBACK.replace(/^--.*$/gm, ''), /meetadm1221|lvrerr1221|drop |alter /i);
  const md = read(`${PENDING}/answer-key.md`);
  for (const s of SRC) assert.match(md, new RegExp(`\\| ${s.id} \\|[^\\n]*\\| \\*\\*${s.answer}\\*\\* \\|`), `answer-key.md ${s.id}`);
  const readme = read(`${PENDING}/README.md`);
  assert.match(readme, /待為倢核准，尚未套用/);
  assert.match(readme, /30 題/);
  assert.match(readme, /共 30 筆/);
  assert.doesNotMatch(readme, /20 題|共 20 筆|06\.jpg/);
  assert.match(md, /30 題/);
});

test('預覽模式：正式站絕不啟用；測試站可啟用並以 30 題滿分評分（全對 100）', async () => {
  const run = (hostname) => {
    const ctx = loadData(hostname);
    vm.runInContext(PREVIEW_JS, ctx);
    return ctx;
  };
  const prod = run('toolbox.skyfunsystem.com');
  assert.equal(prod.QuizPreview.isPreviewHost(), false);
  assert.equal(prod.QuizPreview.canPreview('meetadm1228'), false);
  assert.equal(prod.QuizPreview.mount({ classList: { add() {} }, dataset: {} }, 'meetadm1228'), false);
  await assert.rejects(prod.QuizPreview.loadKeys('meetadm1228'), /正式站/);
  assert.equal(prod.document.__scripts.length, 0, '正式站不可動態載入答案檔');

  for (const h of ['skyfun-toolbox-preview.pages.dev', 'localhost']) {
    const ctx = run(h);
    assert.equal(ctx.QuizPreview.canPreview('meetadm1228'), true, h);
    // 模擬動態載入完成：在同一個頁面執行預覽答案檔
    vm.runInContext(KEYS_JS, ctx);
    const keys = await ctx.QuizPreview.loadKeys('meetadm1228');
    const qs = ctx.COURSE_EXAM.meetadm1228.questions;
    const grade = (answers) => qs.filter((q) => answers[q.id] === keys[q.id].answer).length;
    const full = Object.fromEntries(qs.map((q) => [q.id, keys[q.id].answer]));
    assert.equal(qs.length, N);
    assert.equal(grade(full), N, `${h} 全對 30／30`);
    assert.equal(Math.round((grade(full) / qs.length) * 100), 100);
    const oneWrong = { ...full, q10: full.q10 === '1' ? '2' : '1' };
    assert.equal(grade(oneWrong), N - 1);
    assert.ok(Math.round((grade(oneWrong) / qs.length) * 100) < 100, '錯 1 題不是滿分');
    // 每個正解都是該題存在的選項
    qs.forEach((q) => assert.ok(q.options.some((o) => o.id === keys[q.id].answer), q.id));
  }
});

test('lvrerr1221 與 meetadm1221 完好未動；成績後台 COURSES 最前面是 meetadm1228', () => {
  const ctx = sandbox();
  vm.runInContext(DATA_1221, ctx);
  vm.runInContext(DATA_JS, ctx);
  assert.equal(ctx.COURSE_EXAM.meetadm1221.questions.length, 30);
  assert.equal(ctx.COURSE_EXAM.lvrerr1221.questions.length, 20);
  assert.equal(ctx.COURSE_EXAM.lvrerr1221.previewKeysSrc, './js/admin-weekly-quiz-1221-preview-keys.js?v=20261221-t193-r4');
  assert.equal(ctx.COURSE_EXAM.lvrerr1221.questions, ctx.WEEKLY_QUIZ_1221.LVR);
  const PROTECTED = ['js/admin-weekly-quiz-1221-data.js', 'js/biz-lvr-exam.js', 'js/admin-weekly-meeting.js', 'js/weekly-quiz-preview.js', 'js/course-exam.js'];
  if (IS_REPO) {
    const diff = execFileSync('git', ['diff', 'HEAD', '--name-only', '--', ...PROTECTED,
      'supabase/pending-t193-weekly-quiz-20261221'], { cwd: WT, encoding: 'utf8' });
    assert.equal(diff.trim(), '', '1221 題庫、業務測驗、應閱名單、預覽／考試模組皆不可更動');
  } else {
    // 測試版部署目錄：這些檔須與正式版 repo 已提交的版本相同
    for (const f of PROTECTED) {
      const committed = execFileSync('git', ['show', `HEAD:${f}`], { cwd: REPO, encoding: 'utf8' });
      assert.equal(read(f), committed, `${f} 不可更動`);
    }
  }
  // 1221 週會簡報設定未變
  const meet = sandbox();
  vm.runInContext(MEETING_JS, meet);
  const m1221 = plain(meet.AdminMeeting.MEETINGS.find((x) => x.id === '1151221'));
  assert.equal(m1221.slideVer, '20261221-t193');
  assert.equal(m1221.slides.length, 5);
  const m = DASH.match(/const COURSES = \[\s*\{ key: '([^']+)', label: '([^']+)' \},\s*\{ key: '([^']+)'/);
  assert.ok(m);
  assert.equal(m[1], 'meetadm1228');
  assert.equal(m[2], '115/12/28 行政周會小考：行政管理部公告・查錯獎懲・押金返還・實價登錄解約說明（30 題）');
  assert.match(DASH, /\{ key: 'meetadm1221', label: '[^']+' \}/);
  assert.match(DASH, /lvrerr1221|meetadm1221/);
  assert.equal(m[3], 'meetadm1221');
  // 成績後台只改 meetadm1228 那一行 label
  const dashOld = execFileSync('git', ['show', 'HEAD:admin/admin-meeting-exam-dashboard.html'], { cwd: IS_REPO ? WT : REPO, encoding: 'utf8' }).split('\n');
  const dashNew = DASH.split('\n');
  if (IS_REPO) {
    assert.equal(dashNew.length, dashOld.length);
    const changed = dashNew.map((l, i) => (l === dashOld[i] ? null : i)).filter((i) => i !== null);
    assert.equal(changed.length, 1, '只改一行');
    assert.match(dashNew[changed[0]], /key: 'meetadm1228'/);
  }
  for (const k of ['meetadm1221', 'lvrerr1221']) {
    const o = dashOld.filter((l) => l.includes(`'${k}'`));
    assert.deepEqual(dashNew.filter((l) => l.includes(`'${k}'`)), o, `${k} 相關設定不可更動`);
  }
});
