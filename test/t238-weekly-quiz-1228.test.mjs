/* T-238：115/12/28 行政週會 6 頁簡報＋20 題行政週會小考（meetadm1228）
 * node --test test/t238-weekly-quiz-1228.test.mjs
 * 預覽答案檔不在正式版 repo：預設讀 repo 外 ../preview-only/admin-weekly-quiz-1228-preview-keys.js（可用 PREVIEW_KEYS_1228 覆寫）；
 * 題庫原稿預設讀 /workspace/t238-quiz-20/quiz-20.json（可用 QUIZ_JSON 覆寫）。 */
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
const KEYS_PATH = process.env.PREVIEW_KEYS_1228 || path.resolve(WT, '../preview-only/admin-weekly-quiz-1228-preview-keys.js');
const QUIZ_JSON = process.env.QUIZ_JSON || '/workspace/t238-quiz-20/quiz-20.json';

const DATA_JS = read('js/admin-weekly-quiz-1228-data.js');
const DATA_1221 = read('js/admin-weekly-quiz-1221-data.js');
const KEYS_JS = fs.readFileSync(KEYS_PATH, 'utf8');
const PREVIEW_JS = read('js/weekly-quiz-preview.js');
const MEETING_JS = read('js/admin-meeting.js');
const INDEX = read('index.html');
const DASH = read('admin/admin-meeting-exam-dashboard.html');
const APPLY = read(`${PENDING}/apply.sql`);
const ROLLBACK = read(`${PENDING}/rollback.sql`);
const SRC = JSON.parse(fs.readFileSync(QUIZ_JSON, 'utf8')).questions;
const QIDS = Array.from({ length: 20 }, (_, i) => `q${String(i + 1).padStart(2, '0')}`);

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

test('週會：MEETINGS[0] 是 1151228（meetadm1228），6 張 01.jpg–06.jpg 存在且為合法 JPEG；1151221 保留在後方', () => {
  const ctx = sandbox();
  vm.runInContext(MEETING_JS, ctx);
  const list = ctx.AdminMeeting.MEETINGS;
  const m = list[0];
  assert.equal(m.id, '1151228');
  assert.equal(m.course, 'meetadm1228');
  assert.equal(m.date, '115/12/28');
  assert.equal(m.title, '行政周會');
  assert.equal(m.slideVer, '20261228-t238');
  assert.deepEqual(plain(m.slides), [
    '115/12/28 行政管理部公告（封面）',
    '公告 1、2｜300億補件信箱改用 Gmail・未投保第一產物與誠實險簽核',
    '公告 3、4、5｜強制排氣熱水器室內外判定・業績統計表歸檔・普專業務職稱',
    '領款收據主管照會紀錄｜工具箱操作步驟與財務退件提醒',
    '複審與實價登錄查錯獎懲辦法（含 115/11/27 財務查錯增補）',
    '承租人死亡｜押金返還作業流程、特殊案件補充文件與重要提醒'
  ]);
  for (let i = 1; i <= 6; i++) {
    const f = path.join(WT, `assets/meetings/1151228/0${i}.jpg`);
    assert.ok(fs.existsSync(f), `缺少 ${f}`);
    const b = fs.readFileSync(f);
    assert.ok(b.length > 50000 && b.length < 400000, `0${i}.jpg 大小 ${b.length}`);
    assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8, 'JPEG 開頭');
    assert.equal(b[b.length - 2], 0xff); assert.equal(b[b.length - 1], 0xd9, 'JPEG 結尾');
  }
  assert.ok(!fs.existsSync(path.join(WT, 'assets/meetings/1151228/07.jpg')));
  assert.equal(list[1].id, '1151221');
  assert.equal(list[1].course, 'meetadm1221');
  assert.equal(list[1].slides.length, 5);
  assert.equal(list[2].id, '1151214');
  assert.equal(new Set(list.map((x) => x.id)).size, list.length, '週會 id 不重複');
});

test('題庫：meetadm1228 共 20 題 q01–q20，每題 4 選項、id 唯一，題目與 quiz-20.json 一致', () => {
  const d = plain(loadData().COURSE_EXAM.meetadm1228);
  assert.equal(d.title, '115/12/28 行政週會小考（行政管理部公告・查錯獎懲・押金返還）');
  assert.equal(d.video, '115/12/28 行政週會簡報');
  assert.equal(d.kind, 'meeting');
  assert.equal(d.durationMin, 20);
  assert.equal(d.previewKeysSrc, './js/admin-weekly-quiz-1228-preview-keys.js?v=20261228-t238');
  assert.ok(!d.review && !d.reviewAfterPass && !d.examLocal && !('localAnswers' in d));
  assert.deepEqual(d.questions.map((q) => q.id), QIDS);
  d.questions.forEach((q, i) => {
    const s = SRC[i];
    assert.deepEqual(Object.keys(q).sort(), ['at', 'id', 'options', 'text', 'topic'], `${q.id} 只能有題目欄位`);
    assert.equal(q.id, s.id);
    assert.equal(q.topic, s.topic);
    assert.equal(q.at, s.at);
    assert.equal(q.text, s.text);
    assert.deepEqual(q.options, s.options.map((o) => ({ id: o.id, text: o.text })));
    assert.deepEqual(q.options.map((o) => o.id), ['1', '2', '3', '4']);
    assert.equal(new Set(q.options.map((o) => o.text)).size, 4, `${q.id} 選項文字不可重複`);
    q.options.forEach((o) => assert.deepEqual(Object.keys(o).sort(), ['id', 'text']));
  });
});

test('前端題庫檔不含任何正解欄位；正式版 repo 沒有 1228 預覽答案檔；index.html 不直接載入答案檔', () => {
  assert.doesNotMatch(DATA_JS, /answer|explain|localAnswers|QUIZ_PREVIEW_KEYS/);
  // 解析文字也不可出現在前端題庫
  SRC.forEach((s) => assert.ok(!DATA_JS.includes(s.explain), `${s.id} 解析不可出現在前端`));
  assert.ok(!fs.existsSync(path.join(WT, 'js/admin-weekly-quiz-1228-preview-keys.js')), '正式版 repo 不可放預覽答案檔');
  const tracked = execFileSync('git', ['ls-files'], { cwd: WT, encoding: 'utf8' });
  assert.doesNotMatch(tracked, /preview-keys/, 'git 不可追蹤任何 preview-keys 檔');
  assert.doesNotMatch(INDEX, /<script[^>]+preview-keys/);
});

test('index.html：1228 題庫在 1221 下方、course-exam.js 之前；admin-meeting.js 版本更新；不帶 -preview Worker URL', () => {
  const a = '<script src="./js/admin-weekly-quiz-1221-data.js?v=20261221-t193-r4"></script>';
  const b = '<script src="./js/admin-weekly-quiz-1228-data.js?v=20261228-t238"></script>';
  assert.ok(INDEX.includes(a) && INDEX.includes(b));
  assert.ok(INDEX.indexOf(a) < INDEX.indexOf(b));
  assert.ok(INDEX.indexOf(b) < INDEX.indexOf('js/course-exam.js?v='));
  assert.match(INDEX, /<script src="\.\/js\/admin-meeting\.js\?v=20261228-t238"><\/script>/);
  assert.doesNotMatch(INDEX, /workers\.dev[^"'\s]*-preview|-preview\.[\w-]+\.workers\.dev/);
});

test('測試站預覽答案檔：正式站主機不設定任何答案；測試站有 q01–q20 的 answer 與 explain', () => {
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

test('apply.sql 的 20 筆答案 = quiz-20.json = 預覽答案檔（100% 一致）；rollback.sql 只動 meetadm1228', () => {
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
  assert.equal((APPLY.match(/\('meetadm1228', /g) || []).length, 20);
  assert.doesNotMatch(APPLY.replace(/^--.*$/gm, ''), /meetadm1221|lvrerr1221|create (or replace )?function|drop |truncate|update /i);
  const dels = [...ROLLBACK.matchAll(/^delete from (\S+) where (.+);$/gm)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(dels, ["public.course_exam_keys course = 'meetadm1228'"]);
  assert.match(ROLLBACK, /^-- delete from public\.course_exam_attempts where course = 'meetadm1228';$/m, '作答紀錄刪除僅為註解');
  assert.doesNotMatch(ROLLBACK.replace(/^--.*$/gm, ''), /meetadm1221|lvrerr1221|drop |alter /i);
  const md = read(`${PENDING}/answer-key.md`);
  for (const s of SRC) assert.match(md, new RegExp(`\\| ${s.id} \\|[^\\n]*\\| \\*\\*${s.answer}\\*\\* \\|`), `answer-key.md ${s.id}`);
  assert.match(read(`${PENDING}/README.md`), /待為倢核准，尚未套用/);
});

test('預覽模式：正式站絕不啟用；測試站可啟用並以 20 題滿分評分', async () => {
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
    assert.equal(grade(full), 20, `${h} 全對 20／20`);
    assert.equal(Math.round((grade(full) / qs.length) * 100), 100);
    const oneWrong = { ...full, q10: full.q10 === '1' ? '2' : '1' };
    assert.equal(grade(oneWrong), 19);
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
  const diff = execFileSync('git', ['diff', 'HEAD', '--name-only', '--',
    'js/admin-weekly-quiz-1221-data.js', 'js/biz-lvr-exam.js', 'js/admin-weekly-meeting.js', 'js/weekly-quiz-preview.js', 'js/course-exam.js',
    'supabase/pending-t193-weekly-quiz-20261221'], { cwd: WT, encoding: 'utf8' });
  assert.equal(diff.trim(), '', '1221 題庫、業務測驗、應閱名單、預覽／考試模組皆不可更動');
  const m = DASH.match(/const COURSES = \[\s*\{ key: '([^']+)', label: '([^']+)' \},\s*\{ key: '([^']+)'/);
  assert.ok(m);
  assert.equal(m[1], 'meetadm1228');
  assert.equal(m[2], '115/12/28 行政周會小考：行政管理部公告・查錯獎懲・押金返還（20 題）');
  assert.equal(m[3], 'meetadm1221');
});
