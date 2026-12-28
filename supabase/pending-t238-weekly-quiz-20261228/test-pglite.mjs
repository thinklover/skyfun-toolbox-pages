// PGlite 測試：T-238 行政週會小考 meetadm1228 的 apply.sql、rollback.sql
// 執行：node supabase/pending-t238-weekly-quiz-20261228/test-pglite.mjs
// 不連任何 Supabase；只在記憶體資料庫跑 supabase/course-exam.sql（基礎表與函式）＋已套用的 pending-meeting-exam-delete-20261214（線上現行函式）＋ T-193 apply（既有課程）＋本資料夾 SQL。
// 環境變數：PGLITE_PATH（@electric-sql/pglite 位置）、QUIZ_JSON（為倢審閱稿 quiz-20.json，q01–q20）、QUIZ_SOP_JSON（quiz-sop-10.json，q21–q30）、
//           PREVIEW_KEYS_1228（repo 外的測試站預覽答案檔）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const PGLITE_CANDIDATES = [
  process.env.PGLITE_PATH,
  '/workspace/fin-huang-cards-20261215/tmp-bizorg-pg/pg/node_modules/@electric-sql/pglite',
  '/workspace/t226-b2-complaint-notify/pglocal/node_modules/@electric-sql/pglite',
  '/workspace/t225-guild-daily-escalate/pglocal/node_modules/@electric-sql/pglite'
].filter(Boolean);
const pglitePath = PGLITE_CANDIDATES.find((p) => fs.existsSync(p));
if (!pglitePath) {
  console.log('略過：找不到 @electric-sql/pglite（請設定 PGLITE_PATH）');
  process.exit(0);
}
const { PGlite } = require(pglitePath);

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');
const applySql = fs.readFileSync(path.join(dir, 'apply.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(dir, 'rollback.sql'), 'utf8');
const baseSql = fs.readFileSync(path.join(root, 'supabase/course-exam.sql'), 'utf8');
const t193Apply = fs.readFileSync(path.join(root, 'supabase/pending-t193-weekly-quiz-20261221/apply.sql'), 'utf8');

const QUIZ_JSON = process.env.QUIZ_JSON || '/workspace/t238-quiz-20/quiz-20.json';
const QUIZ_SOP_JSON = process.env.QUIZ_SOP_JSON || '/workspace/t238-weekly-deploy/v2-19slides/quiz-sop-10.json';
const PREVIEW_KEYS = process.env.PREVIEW_KEYS_1228 || path.resolve(root, '../preview-only/admin-weekly-quiz-1228-preview-keys.js');
const N = 30;
const QIDS = Array.from({ length: N }, (_, i) => `q${String(i + 1).padStart(2, '0')}`);

// 測試站預覽答案檔（以測試站主機名稱載入）
const sandbox = { window: {}, location: { hostname: 'skyfun-toolbox-preview.pages.dev' } };
sandbox.window.location = sandbox.location;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(PREVIEW_KEYS, 'utf8'), sandbox);
const KEYS = sandbox.window.QUIZ_PREVIEW_KEYS.meetadm1228;
const SRC = Object.fromEntries([
  ...JSON.parse(fs.readFileSync(QUIZ_JSON, 'utf8')).questions,
  ...JSON.parse(fs.readFileSync(QUIZ_SOP_JSON, 'utf8')).questions
].map((q) => [q.id, q]));
assert.deepEqual(Object.keys(SRC), QIDS, '題庫原稿 q01–q30');

let passed = 0;
async function t(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ✔ ' + name);
  } catch (e) {
    console.error('  ✘ ' + name);
    throw e;
  }
}

const db = new PGlite();
await db.exec(`
  create role anon;
  create role authenticated;
  create table public.toolbox_accounts (id uuid primary key, username text not null, name text not null default '', status text not null default 'active');
  create table public.toolbox_sessions (token text primary key, user_id uuid not null references public.toolbox_accounts(id), expires_at timestamptz not null);
  create or replace function public.admin_qa_user_id(p_token text)
  returns uuid language plpgsql security definer set search_path to 'public' as $function$
  declare v_uid uuid;
  begin
    select s.user_id into v_uid from public.toolbox_sessions s join public.toolbox_accounts a on a.id = s.user_id
    where s.token = trim(coalesce(p_token, '')) and s.expires_at >= now() and a.status = 'active';
    return v_uid;
  end; $function$;
  insert into public.toolbox_accounts values ('00000000-0000-0000-0000-000000000002', 'adm', '行政乙', 'active');
  insert into public.toolbox_sessions values ('tok-adm', '00000000-0000-0000-0000-000000000002', now() + interval '1 day');
`);
await db.exec(baseSql);
// 線上已套用 pending-meeting-exam-delete-20261214（2026-12-14）：軟刪除欄位，且 course_exam_start 限時＝題數 × 1 分鐘（基礎 course-exam.sql 仍是固定 20 分鐘）
await db.exec(fs.readFileSync(path.join(root, 'supabase/pending-meeting-exam-delete-20261214/apply.sql'), 'utf8'));
await db.exec(`insert into public.course_exam_keys (course, qid, answer) values ('othercourse', 'q01', '1');`);
// 線上已有 T-193 的 meetadm1221／lvrerr1221，必須完好保留
await db.exec(t193Apply);

const rpc = async (sql, params) => (await db.query(sql, params)).rows[0];
const json = async (sql, params) => Object.values(await rpc(sql, params))[0];
const counts = async () => (await db.query(`select course, count(*)::int n from public.course_exam_keys group by course order by course`)).rows;
const snapshotOthers = async () => (await db.query(`select course, qid, answer, explanation from public.course_exam_keys where course <> 'meetadm1228' order by course, qid`)).rows;

console.log('T-238 apply／rollback');
const before = await snapshotOthers();

await t('套用前：course_exam_start 回「這個課程還沒有考試題目」（前端據此啟用測試站預覽模式）', async () => {
  const r = await json(`select public.course_exam_start('tok-adm', 'meetadm1228')`);
  assert.equal(r.ok, false);
  assert.match(r.error, /還沒有考試題目/);
});

await t('模擬線上已有舊版 20 筆 → apply.sql 後為 30 筆；再執行一次仍 30 筆（冪等）', async () => {
  for (let i = 1; i <= 20; i++) await db.query(`insert into public.course_exam_keys (course, qid, answer) values ('meetadm1228', $1, '1')`, [QIDS[i - 1]]);
  await db.exec(applySql);
  assert.equal((await rpc(`select count(*)::int n from public.course_exam_keys where course = 'meetadm1228'`)).n, N);
  await db.exec(applySql);
  assert.equal((await rpc(`select count(*)::int n from public.course_exam_keys where course = 'meetadm1228'`)).n, N);
});

await t('meetadm1228 30 題；meetadm1221／lvrerr1221／其他課程完全不變', async () => {
  assert.deepEqual(await counts(), [
    { course: 'lvrerr1221', n: 20 }, { course: 'meetadm1221', n: 30 }, { course: 'meetadm1228', n: N }, { course: 'othercourse', n: 1 }
  ]);
  assert.deepEqual(await snapshotOthers(), before);
});

await t('SQL 答案與解析 = quiz-20.json＋quiz-sop-10.json = 測試站預覽答案檔（30 題 100% 一致）', async () => {
  const rows = (await db.query(`select qid, answer, explanation from public.course_exam_keys where course = 'meetadm1228' order by qid`)).rows;
  assert.deepEqual(rows.map((r) => r.qid), QIDS);
  assert.deepEqual(Object.keys(KEYS), QIDS);
  for (const r of rows) {
    assert.equal(r.answer, SRC[r.qid].answer, `${r.qid} 答案 vs JSON`);
    assert.equal(r.explanation, SRC[r.qid].explain, `${r.qid} 解析 vs JSON`);
    assert.equal(r.answer, KEYS[r.qid].answer, `${r.qid} 答案 vs 預覽檔`);
    assert.equal(r.explanation, KEYS[r.qid].explain, `${r.qid} 解析 vs 預覽檔`);
  }
});

await t('開始 meetadm1228 → 30 題、限時 30 分鐘；錯 1 題 29／30 未通過；全對 30／30 通過（100 分）', async () => {
  const s = await json(`select public.course_exam_start('tok-adm', 'meetadm1228')`);
  assert.equal(s.ok, true);
  assert.equal(s.qids.length, N);
  assert.deepEqual([...s.qids].sort(), QIDS);
  const mins = (new Date(s.deadlineAt) - new Date(s.serverNow)) / 60000;
  assert.ok(Math.abs(mins - 30) < 0.1, `限時 ${mins} 分`);
  const answers = Object.fromEntries(s.qids.map((q) => [q, KEYS[q].answer]));
  answers.q25 = answers.q25 === '1' ? '2' : '1';
  const r = await json(`select public.course_exam_submit('tok-adm', $1, $2::jsonb, false)`, [s.attemptId, JSON.stringify(answers)]);
  assert.equal(r.correct, N - 1);
  assert.equal(r.total, N);
  assert.equal(r.passed, false);
  assert.doesNotMatch(JSON.stringify(r), /"explain|explanation"/, '交卷回傳不含解析');
  const s2 = await json(`select public.course_exam_start('tok-adm', 'meetadm1228')`);
  assert.equal(s2.ok, true, '未通過可重考');
  const all = Object.fromEntries(s2.qids.map((q) => [q, KEYS[q].answer]));
  const r2 = await json(`select public.course_exam_submit('tok-adm', $1, $2::jsonb, false)`, [s2.attemptId, JSON.stringify(all)]);
  assert.equal(r2.correct, N);
  assert.equal(r2.total, N);
  assert.equal(r2.passed, true);
});

await t('course_exam_review 不對 meetadm1228 開放（維持只回傳對錯）', async () => {
  const id = (await rpc(`select id from public.course_exam_attempts where course = 'meetadm1228' and passed order by id desc limit 1`)).id;
  const r = await json(`select public.course_exam_review('tok-adm', $1)`, [id]);
  assert.equal(r.ok, false);
  assert.equal(r.items, undefined);
});

await t('rollback.sql：只移除 meetadm1228 答案，其他課程與 explanation 欄位保留；作答紀錄保留；可重跑', async () => {
  await db.exec(rollbackSql);
  await db.exec(rollbackSql);
  assert.deepEqual(await counts(), [{ course: 'lvrerr1221', n: 20 }, { course: 'meetadm1221', n: 30 }, { course: 'othercourse', n: 1 }]);
  assert.deepEqual(await snapshotOthers(), before);
  const col = await rpc(`select count(*)::int n from information_schema.columns where table_name = 'course_exam_keys' and column_name = 'explanation'`);
  assert.equal(col.n, 1);
  const att = await rpc(`select count(*)::int n from public.course_exam_attempts where course = 'meetadm1228'`);
  assert.equal(att.n, 2);
  // 再套用一次仍可恢復
  await db.exec(applySql);
  assert.equal((await rpc(`select count(*)::int n from public.course_exam_keys where course = 'meetadm1228'`)).n, N);
});

console.log(`\n${passed} 項通過`);
