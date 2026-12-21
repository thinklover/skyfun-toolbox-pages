// PGlite 測試：客服計分表 csb_*（2026-12-21）
// 執行：node supabase/pending-cs-scoreboard-20261221/test-pglite.mjs
// 不連任何 Supabase／共用資料庫。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const candidates = [
  process.env.PGLITE_PATH,
  '@electric-sql/pglite',
  '/tmp/csb-test-deps/node_modules/@electric-sql/pglite',
  '/workspace/fin-huang-cards-20261215/tmp-bizorg-pg/pg/node_modules/@electric-sql/pglite'
].filter(Boolean);
let PGlite;
for (const c of candidates) {
  try { ({ PGlite } = require(c)); break; } catch (_) { /* next */ }
}
if (!PGlite) throw new Error('找不到 @electric-sql/pglite');

const dir = path.dirname(fileURLToPath(import.meta.url));
const applySql = fs.readFileSync(path.join(dir, 'apply.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(dir, 'rollback.sql'), 'utf8');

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

function asObj(v) {
  if (v == null) return v;
  if (typeof v === 'string') return JSON.parse(v);
  return v;
}

const db = new PGlite();

await db.exec(`
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  end $$;
  create table public.toolbox_accounts (
    id uuid primary key,
    username text not null,
    name text not null default '',
    team text not null default '',
    job_title text not null default '',
    status text not null default 'active'
  );
  create table public.toolbox_sessions (
    token text primary key,
    user_id uuid not null references public.toolbox_accounts(id),
    expires_at timestamptz not null
  );
  create or replace function public.admin_qa_user_id(p_token text)
  returns uuid language plpgsql security definer set search_path to 'public' as $function$
  declare v_uid uuid;
  begin
    select s.user_id into v_uid
    from public.toolbox_sessions s
    join public.toolbox_accounts a on a.id = s.user_id
    where s.token = trim(coalesce(p_token, ''))
      and s.expires_at >= now()
      and a.status = 'active';
    return v_uid;
  end;
  $function$;
  create or replace function public.msb_require_user(p_token text)
  returns uuid language plpgsql stable security definer set search_path = public as $function$
  declare v_uid uuid := public.admin_qa_user_id(p_token);
  begin
    if v_uid is null then
      raise exception '請先登入工具箱';
    end if;
    if not exists (
      select 1 from public.toolbox_accounts a
      where a.id = v_uid and a.status = 'active'
    ) then
      raise exception '帳號未啟用';
    end if;
    return v_uid;
  end;
  $function$;
`);

const U = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const acc = {
  jian: [1, '簡為倢', '業務部', '處長', 'active'],
  qiu: [2, '邱奕棋', '行政管理部', '主管', 'active'],
  huang: [3, '黃怡婷', '行政管理部', '行政專員', 'active'],
  su: [4, '蘇崇瑋', '總經理室', '特助', 'active'],
  lai: [5, '賴言甫', '客服部', '', 'active'],
  chen: [6, '陳思蓓', '客服部', '', 'active'],
  csStaff: [7, '客服小美', '客服部', '客服專員', 'active'],
  csIntern: [8, '客服工讀', '客服部', '工讀生', 'active'],
  csIntern2: [9, '工讀阿華', '客服部', '客服工讀生', 'active'],
  csMgr: [10, '客服主管', '客服部', '客服部經理', 'active'],
  gm: [11, '總經理室人', '總經理室', '特助', 'active'],
  gmIntern: [12, '總經理室工讀', '總經理室', '工讀生', 'active'],
  adminStaff: [13, '行政小華', '行政管理部', '行政專員', 'active'],
  sales: [14, '一般業務', '北一處', '業務專員', 'active'],
  editor: [15, '被授權編輯', '財務部', '會計', 'active'],
  gone: [16, '離職客服', '客服部', '客服專員', 'disabled']
};
const id = Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, U(v[0])]));
const tok = (k) => 'tok-' + k;
for (const [k, [n, name, team, job, status]] of Object.entries(acc)) {
  await db.query(
    'insert into toolbox_accounts (id, username, name, team, job_title, status) values ($1,$2,$3,$4,$5,$6)',
    [U(n), k, name, team, job, status]
  );
  await db.query("insert into toolbox_sessions values ($1, $2, now() + interval '1 day')", [tok(k), U(n)]);
}

await db.exec(applySql);

const rpc = async (sql, params = []) => asObj((await db.query(sql, params)).rows[0].res);
const list = (who, month) => rpc('select public.csb_list($1, $2) as res', [tok(who), month || '2026-12']);

await t('apply.sql 建立五張 csb_* 表且 RLS 開啟', async () => {
  const tables = (await db.query(`
    select c.relname, c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in
      ('csb_people','csb_projects','csb_entries','csb_month_scores','csb_editors')
    order by 1
  `)).rows;
  assert.equal(tables.length, 5);
  tables.forEach((r) => assert.equal(r.relrowsecurity, true, r.relname + ' 應開 RLS'));
});

await t('csb_sync_roster 納入 team=客服部 且 job_title 空白的賴言甫與陳思蓓', async () => {
  const rows = (await db.query(`
    select name, job_title, active, account_id
    from public.csb_people
    where name in ('賴言甫', '陳思蓓')
    order by name
  `)).rows;
  assert.equal(rows.length, 2);
  const lai = rows.find((r) => r.name === '賴言甫');
  const chen = rows.find((r) => r.name === '陳思蓓');
  assert.ok(lai && lai.active);
  assert.equal(lai.job_title, '');
  assert.equal(String(lai.account_id), id.lai);
  assert.ok(chen && chen.active);
  assert.equal(chen.job_title, '');
  assert.equal(String(chen.account_id), id.chen);
});

await t('職稱含工讀生、非客服部、停用帳號不會進入受評名單', async () => {
  const names = (await db.query(`select name from public.csb_people where active order by name`)).rows.map((r) => r.name);
  assert.ok(names.includes('賴言甫'));
  assert.ok(names.includes('陳思蓓'));
  assert.ok(names.includes('客服小美'));
  assert.ok(names.includes('客服主管'));
  assert.equal(names.includes('客服工讀'), false);
  assert.equal(names.includes('工讀阿華'), false);
  assert.equal(names.includes('行政小華'), false);
  assert.equal(names.includes('離職客服'), false);
});

await t('一般客服受評人賴言甫只能看自己、不可編輯', async () => {
  const res = await list('lai');
  assert.equal(res.ok, true);
  assert.equal(res.canViewAll, false);
  assert.equal(res.canEdit, false);
  assert.equal(res.canManage, false);
  assert.equal(res.people.length, 1);
  assert.equal(res.people[0].name, '賴言甫');
  const save = await rpc(
    `select public.csb_entry_save($1, $2::jsonb) as res`,
    [tok('lai'), JSON.stringify({ personId: res.people[0].id, scoreDate: '2026-12-10', score: 3, item: '測試' })]
  );
  assert.equal(save.ok, false);
  const add = await rpc(`select public.csb_person_add($1, $2, $3) as res`, [tok('lai'), '手動人員', '']);
  assert.equal(add.ok, false);
});

await t('四位管理員可看全部、可編輯、可管理 csb_editors', async () => {
  for (const who of ['jian', 'qiu', 'huang', 'su']) {
    const res = await list(who);
    assert.equal(res.ok, true, who);
    assert.equal(res.canViewAll, true, who);
    assert.equal(res.canEdit, true, who);
    assert.equal(res.canManage, true, who);
    assert.ok(res.people.some((p) => p.name === '賴言甫'), who + ' 應看到賴言甫');
    assert.ok(res.people.some((p) => p.name === '陳思蓓'), who + ' 應看到陳思蓓');
    const editors = await rpc('select public.csb_editors_list($1) as res', [tok(who)]);
    assert.equal(editors.ok, true, who);
  }
});

await t('非管理員不能設定 csb_editors；管理員可授權後該員可讀寫', async () => {
  const denied = await rpc('select public.csb_editors_set($1, $2::uuid, true) as res', [tok('lai'), id.editor]);
  assert.equal(denied.ok, false);
  const set = await rpc('select public.csb_editors_set($1, $2::uuid, true) as res', [tok('jian'), id.editor]);
  assert.equal(set.ok, true);
  const res = await list('editor');
  assert.equal(res.canViewAll, true);
  assert.equal(res.canEdit, true);
  assert.equal(res.canManage, false);
  const lai = res.people.find((p) => p.name === '賴言甫');
  const saved = await rpc(
    `select public.csb_entry_save($1, $2::jsonb) as res`,
    [tok('editor'), JSON.stringify({ personId: lai.id, scoreDate: '2026-12-08', score: 2, item: '授權加減分' })]
  );
  assert.equal(saved.ok, true);
});

await t('客服部經理可看全部但不可編輯；總經理室工讀生不可看全部', async () => {
  const mgr = await list('csMgr');
  assert.equal(mgr.canViewAll, true);
  assert.equal(mgr.canEdit, false);
  const intern = await list('gmIntern');
  assert.equal(intern.canViewAll, false);
  assert.equal(intern.canEdit, false);
});

await t('手動新增無帳號人員', async () => {
  const add = await rpc(`select public.csb_person_add($1, $2, $3) as res`, [tok('qiu'), '外包客服', '客服專員']);
  assert.equal(add.ok, true);
  const res = await list('qiu');
  const hit = res.people.find((p) => p.name === '外包客服');
  assert.ok(hit);
  assert.equal(hit.manual, true);
});

await t('月總表：加減分合計與獎金；年總表加總正確', async () => {
  const dash = await list('huang', '2026-12');
  const lai = dash.people.find((p) => p.name === '賴言甫');
  const chen = dash.people.find((p) => p.name === '陳思蓓');
  const proj = dash.projects[0].id;
  const e1 = await rpc(`select public.csb_entry_save($1, $2::jsonb) as res`, [tok('huang'), JSON.stringify({
    personId: lai.id, projectId: proj, scoreDate: '2026-12-03', score: 5, item: '加分'
  })]);
  assert.equal(e1.ok, true);
  const e2 = await rpc(`select public.csb_entry_save($1, $2::jsonb) as res`, [tok('huang'), JSON.stringify({
    personId: lai.id, projectId: proj, scoreDate: '2026-12-18', score: -1, item: '減分'
  })]);
  assert.equal(e2.ok, true);
  const e3 = await rpc(`select public.csb_entry_save($1, $2::jsonb) as res`, [tok('huang'), JSON.stringify({
    personId: chen.id, projectId: proj, scoreDate: '2026-11-20', score: 4, item: '上月'
  })]);
  assert.equal(e3.ok, true);
  const bonus = await rpc(`select public.csb_month_score_upsert($1, $2::jsonb) as res`, [tok('huang'), JSON.stringify({
    personId: lai.id, periodMonth: '2026-12', keepScore: true, bonus: 1500, bonusStatus: '待發放', note: ''
  })]);
  assert.equal(bonus.ok, true);
  const bonus2 = await rpc(`select public.csb_month_score_upsert($1, $2::jsonb) as res`, [tok('huang'), JSON.stringify({
    personId: chen.id, periodMonth: '2026-11', keepScore: true, bonus: 800, bonusStatus: '已發放', note: ''
  })]);
  assert.equal(bonus2.ok, true);

  const month = await list('huang', '2026-12');
  const laiM = month.people.find((p) => p.name === '賴言甫');
  const chenM = month.people.find((p) => p.name === '陳思蓓');
  assert.equal(Number(laiM.score), 6); // 2（授權）+5-1；前面 editor 已幫賴言甫 +2
  assert.equal(Number(laiM.bonus), 1500);
  assert.equal(laiM.bonusStatus, '待發放');
  assert.equal(chenM.score, null);
  assert.equal(chenM.bonus, null);

  const year = await rpc('select public.csb_year_scores($1, $2) as res', [tok('huang'), '2026']);
  assert.equal(year.ok, true);
  const laiY = year.people.find((p) => String(p.id) === String(lai.id));
  const chenY = year.people.find((p) => String(p.id) === String(chen.id));
  assert.equal(Number(laiY.score), 6);
  assert.equal(Number(laiY.bonus), 1500);
  assert.equal(Number(chenY.score), 4);
  assert.equal(Number(chenY.bonus), 800);

  const self = await list('lai', '2026-12');
  assert.equal(self.people.length, 1);
  assert.equal(Number(self.people[0].score), 6);
  const selfYear = await rpc('select public.csb_year_scores($1, $2) as res', [tok('lai'), '2026']);
  assert.equal(selfYear.people.length, 1);
  assert.equal(Number(selfYear.people[0].score), 6);
});

await t('未登入 token 被拒絕', async () => {
  let threw = false;
  try {
    await db.query(`select public.csb_list('BAD', '2026-12') as res`);
  } catch (_) {
    threw = true;
  }
  assert.equal(threw, true);
});

await t('rollback.sql 只移除 csb_*，不影響 toolbox_accounts', async () => {
  await db.exec(rollbackSql);
  const left = (await db.query(`
    select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and relname like 'csb_%'
  `)).rows;
  assert.equal(left.length, 0);
  const n = (await db.query(`select count(*)::int as n from public.toolbox_accounts`)).rows[0].n;
  assert.ok(n >= 10);
});

console.log('\n' + passed + ' passed');
