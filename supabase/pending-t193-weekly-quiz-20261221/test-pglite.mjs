// PGlite 測試：T-193 行政週會小考 meetadm1221／業務實登測驗 lvrerr1221 的 apply.sql、rollback.sql
// 執行：node supabase/pending-t193-weekly-quiz-20261221/test-pglite.mjs
// 不連任何 Supabase；只在記憶體資料庫跑 supabase/course-exam.sql（基礎表與函式）＋本資料夾 SQL。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.PGLITE_PATH || '/workspace/fin-huang-cards-20261215/tmp-bizorg-pg/pg/node_modules/@electric-sql/pglite');

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');
const applySql = fs.readFileSync(path.join(dir, 'apply.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(dir, 'rollback.sql'), 'utf8');
const baseSql = fs.readFileSync(path.join(root, 'supabase/course-exam.sql'), 'utf8');

// 測試站預覽答案檔（以測試站主機名稱載入）
const sandbox = { window: {}, location: { hostname: 'skyfun-toolbox-preview.pages.dev' } };
sandbox.window.location = sandbox.location;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'js/admin-weekly-quiz-1221-preview-keys.js'), 'utf8'), sandbox);
const KEYS = sandbox.window.QUIZ_PREVIEW_KEYS.meetadm1221;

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
  insert into public.toolbox_accounts values ('00000000-0000-0000-0000-000000000001', 'biz', '業務甲', 'active'),
                                            ('00000000-0000-0000-0000-000000000002', 'adm', '行政乙', 'active');
  insert into public.toolbox_sessions values ('tok-biz', '00000000-0000-0000-0000-000000000001', now() + interval '1 day'),
                                             ('tok-adm', '00000000-0000-0000-0000-000000000002', now() + interval '1 day');
`);
await db.exec(baseSql);
// 線上已套用 pending-meeting-exam-delete-20261214（軟刪除欄位）
await db.exec(`alter table public.course_exam_attempts add column if not exists deleted_at timestamptz, add column if not exists deleted_by text, add column if not exists delete_note text;`);
await db.exec(`insert into public.course_exam_keys values ('othercourse', 'q01', '1');`);

const rpc = async (sql, params) => (await db.query(sql, params)).rows[0];
const json = async (sql, params) => Object.values(await rpc(sql, params))[0];

console.log('T-193 apply／rollback');

await t('套用前：course_exam_start 回「這個課程還沒有考試題目」（前端據此啟用測試站預覽模式）', async () => {
  const r = await json(`select public.course_exam_start('tok-biz', 'lvrerr1221')`);
  assert.equal(r.ok, false);
  assert.match(r.error, /還沒有考試題目/);
});

await t('apply.sql 可執行兩次（冪等）', async () => {
  await db.exec(applySql);
  await db.exec(applySql);
});

await t('meetadm1221 30 題、lvrerr1221 20 題，其他課程不受影響', async () => {
  const rows = (await db.query(`select course, count(*)::int n from public.course_exam_keys group by course order by course`)).rows;
  assert.deepEqual(rows, [{ course: 'lvrerr1221', n: 20 }, { course: 'meetadm1221', n: 30 }, { course: 'othercourse', n: 1 }]);
});

await t('SQL 答案與解析和測試站預覽答案檔完全一致；lvrerr1221 與 meetadm1221 的 r01–r20 相同', async () => {
  const rows = (await db.query(`select course, qid, answer, explanation from public.course_exam_keys where course in ('meetadm1221','lvrerr1221')`)).rows;
  for (const r of rows) {
    assert.ok(KEYS[r.qid], r.qid);
    assert.equal(r.answer, KEYS[r.qid].answer, `${r.course} ${r.qid} 答案`);
    assert.equal(r.explanation, KEYS[r.qid].explain, `${r.course} ${r.qid} 解析`);
  }
  assert.equal(Object.keys(KEYS).length, 30);
});

let attemptId;
await t('業務：開始 lvrerr1221 → 20 題；錯 1 題交卷 → 19／20 未通過（100 分才通過）', async () => {
  const s = await json(`select public.course_exam_start('tok-biz', 'lvrerr1221')`);
  assert.equal(s.ok, true);
  assert.equal(s.qids.length, 20);
  attemptId = s.attemptId;
  const answers = Object.fromEntries(s.qids.map((q) => [q, KEYS[q].answer]));
  answers.r03 = '1'; // 故意答錯 1 題
  const r = await json(`select public.course_exam_submit('tok-biz', $1, $2::jsonb, false)`, [attemptId, JSON.stringify(answers)]);
  assert.equal(r.correct, 19);
  assert.equal(r.passed, false);
});

await t('course_exam_review：未通過（19／20）不回傳正解與解析', async () => {
  const r = await json(`select public.course_exam_review('tok-biz', $1)`, [attemptId]);
  assert.equal(r.ok, false);
  assert.match(r.error, /通過後才能看/);
  assert.equal(r.passed, false);
  assert.equal(r.correct, 19);
  assert.equal(r.items, undefined);
  assert.equal(r.answer, undefined);
  const dumped = JSON.stringify(r);
  assert.doesNotMatch(dumped, /"answer"/);
  assert.doesNotMatch(dumped, /"explain"/);
  Object.values(KEYS).forEach((k) => assert.ok(!dumped.includes(k.explain), '未通過 RPC 不可洩漏解析'));
});

await t('course_exam_review：別人的考卷、未登入都拿不到', async () => {
  assert.equal((await json(`select public.course_exam_review('tok-adm', $1)`, [attemptId])).ok, false);
  assert.equal((await json(`select public.course_exam_review('bad', $1)`, [attemptId])).ok, false);
});

await t('course_exam_review：行政週會小考 meetadm1221 不提供正解（維持只回傳對錯）', async () => {
  const s = await json(`select public.course_exam_start('tok-adm', 'meetadm1221')`);
  assert.equal(s.qids.length, 30);
  const answers = Object.fromEntries(s.qids.map((q) => [q, KEYS[q].answer]));
  const sub = await json(`select public.course_exam_submit('tok-adm', $1, $2::jsonb, false)`, [s.attemptId, JSON.stringify(answers)]);
  assert.equal(sub.correct, 30);
  assert.equal(sub.passed, true);
  const r = await json(`select public.course_exam_review('tok-adm', $1)`, [s.attemptId]);
  assert.equal(r.ok, false);
  assert.match(r.error, /不提供/);
});

await t('course_exam_review：作答中（未交卷）不給解析', async () => {
  const s = await json(`select public.course_exam_start('tok-biz', 'lvrerr1221')`);
  assert.equal(s.ok, true);
  const r = await json(`select public.course_exam_review('tok-biz', $1)`, [s.attemptId]);
  assert.equal(r.ok, false);
  assert.match(r.error, /交卷後/);
  const answers = Object.fromEntries(s.qids.map((q) => [q, KEYS[q].answer]));
  const sub = await json(`select public.course_exam_submit('tok-biz', $1, $2::jsonb, false)`, [s.attemptId, JSON.stringify(answers)]);
  assert.equal(sub.correct, 20);
  assert.equal(sub.passed, true);
  const review = await json(`select public.course_exam_review('tok-biz', $1)`, [s.attemptId]);
  assert.equal(review.ok, true);
  assert.equal(review.items.length, 20);
  assert.ok(review.items.every((x) => x.explain && x.answer));
  const locked = await json(`select public.course_exam_start('tok-biz', 'lvrerr1221')`);
  assert.equal(locked.ok, false);
  assert.equal(locked.done, true);
  assert.match(locked.error, /已經滿分通過/);
  const failedAgain = await json(`select public.course_exam_review('tok-biz', $1)`, [attemptId]);
  assert.equal(failedAgain.ok, false, '即使後來通過，未通過那次仍不回傳解析');
  assert.equal(failedAgain.items, undefined);
});

await t('rollback.sql：移除兩課程答案與函式、移除 explanation 欄位；其他課程保留', async () => {
  await db.exec(rollbackSql);
  const rows = (await db.query(`select course, count(*)::int n from public.course_exam_keys group by course`)).rows;
  assert.deepEqual(rows, [{ course: 'othercourse', n: 1 }]);
  const fn = (await db.query(`select count(*)::int n from pg_proc where proname = 'course_exam_review'`)).rows[0].n;
  assert.equal(fn, 0);
  const col = (await db.query(`select count(*)::int n from information_schema.columns where table_name = 'course_exam_keys' and column_name = 'explanation'`)).rows[0].n;
  assert.equal(col, 0);
  await db.exec(rollbackSql); // 再跑一次也不會錯
});

console.log(`\n${passed} 項通過`);
