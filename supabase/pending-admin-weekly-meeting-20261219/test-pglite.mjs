// PGlite 測試：行政週會會議記錄、閱畢知悉、週三未讀提醒（2026-12-19）
// 執行：node supabase/pending-admin-weekly-meeting-20261219/test-pglite.mjs
// 不連任何 Supabase；cron 與 net.http_post 都是本機 mock（只記錄呼叫，不連網）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.PGLITE_PATH || '/workspace/fin-huang-cards-20261215/tmp-bizorg-pg/pg/node_modules/@electric-sql/pglite');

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

const db = new PGlite();

// ---- 最小 schema ＋ mock ----
await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role;
  create table public.toolbox_accounts (
    id uuid primary key,
    username text not null,
    name text not null default '',
    team text not null default '',
    job_title text not null default '',
    status text not null default 'active',
    created_at timestamptz not null default now()
  );
  create table public.toolbox_sessions (
    token text primary key,
    user_id uuid not null references public.toolbox_accounts(id),
    expires_at timestamptz not null
  );
  create table public.line_bindings (
    user_id uuid primary key references public.toolbox_accounts(id),
    line_user_id text not null default ''
  );
  create table public.line_settings (key text primary key, value text);
  insert into public.line_settings values ('channel_access_token', 'tok');

  -- 線上 admin_qa_user_id（同 live-fns-snapshot）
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

  -- mock pg_cron
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
  create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language plpgsql as $$
  declare v bigint;
  begin
    insert into cron.job (jobname, schedule, command) values (p_name, p_schedule, p_command)
    on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
    returning jobid into v;
    return v;
  end; $$;
  create function cron.unschedule(p_jobid bigint) returns boolean language plpgsql as $$
  begin delete from cron.job where jobid = p_jobid; return found; end; $$;
  select cron.schedule('other-job', '30 1 * * *', 'select 1');

  -- mock pg_net
  create schema net;
  create table net._calls (id bigserial primary key, url text, body jsonb, headers jsonb);
  create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
                                headers jsonb default '{}'::jsonb, timeout_milliseconds int default 5000)
  returns bigint language plpgsql as $$
  declare v bigint;
  begin insert into net._calls (url, body, headers) values (url, body, headers) returning id into v; return v; end; $$;
`);

// ---- 帳號 ----
const U = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
// key: [n, name, team, job_title, status, lineBound]
const acc = {
  jian: [1, '簡為倢', '業務部', '處長', 'active', true],        // 全區開通、可上稿、非應閱
  admBoss: [2, '王主管', '行政管理部', '主管', 'active', true],  // 可上稿、應閱
  admLead: [3, '李組長', '行政管理部', '行政專員組長', 'active', true],
  adm1: [4, '張行政', '行政管理部', '行政專員', 'active', true],
  adm2: [5, '陳行政', ' 行政管理部 ', '行政專員', 'active', true], // team 前後空白
  admNoLine: [6, '林怡軒', '行政管理部', '行政專員', 'active', false],
  admNoLine2: [7, '林怡軒', '行政管理部', '行政專員', 'active', true], // 同名另一帳號有綁
  admPt: [8, '工讀行政', '行政管理部', '工讀生', 'active', true],  // 行政管理部工讀生仍應閱
  admGone: [9, '離職行政', '行政管理部', '行政專員', 'disabled', true],
  mgr: [10, '北一處長', '北一處', '營業處經理', 'active', true],  // 業務主管：可看、非應閱
  rsv: [11, '儲備處長', '北二處', '儲備處經理', 'active', true],
  same3: [12, '趙韋竣', '中一處', '業務經理', 'active', true],     // 比照三人
  gm: [13, '總經理室人', '總經理室', '特助', 'active', true],
  sales: [14, '一般業務', '北一處', '業務專員', 'active', true],   // 不可看
  salesPt: [15, '業務工讀', '總經理室', '工讀生', 'active', true],  // 工讀生不算
  otherAdmin: [16, '租管行政', '租賃管理部', '行政專員', 'active', true], // 職稱含行政：可看、非應閱
  lai: [17, '賴言甫', '財務部', '工讀生', 'active', true],          // 個人名單
};
const id = Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, U(v[0])]));
const tok = (k) => 'tok-' + k;
for (const [k, [n, name, team, job, status, bound]] of Object.entries(acc)) {
  await db.query('insert into toolbox_accounts (id, username, name, team, job_title, status) values ($1,$2,$3,$4,$5,$6)',
    [U(n), k, name, team, job, status]);
  await db.query("insert into toolbox_sessions values ($1, $2, now() + interval '1 day')", [tok(k), U(n)]);
  if (bound) await db.query('insert into line_bindings values ($1,$2)', [U(n), 'L_' + k]);
}

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const rpc = async (fn, args) => {
  const keys = Object.keys(args);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  return (await one(sql, keys.map((k) => args[k]))).r;
};
const upsert = (k, a) => rpc('admin_weekly_meeting_upsert', { p_token: tok(k), ...a });
const list = (k) => rpc('admin_weekly_meeting_list', { p_token: tok(k) });
const get = (k, p_id) => rpc('admin_weekly_meeting_get', { p_token: tok(k), p_id });
const ack = (k, p_id) => rpc('admin_weekly_meeting_ack', { p_token: tok(k), p_id });
const status = (k, p_id) => rpc('admin_weekly_meeting_ack_status', { p_token: tok(k), p_id });
const remind = async (test, today) => (await one('select public.admin_weekly_meeting_remind($1, $2::date) as r', [test, today])).r;
const calls = async () => (await one('select count(*)::int c from net._calls')).c;
const logs = async () => (await one('select count(*)::int c from admin_weekly_meeting_remind_log')).c;

// ---- 套用 ----
console.log('apply.sql');
await db.exec(applySql);

const AUD = ['王主管', '李組長', '張行政', '陳行政', '林怡軒', '林怡軒', '工讀行政'].sort();

await t('上稿：全區開通名單與行政管理部主管／組長可以；行政專員、業務、處經理不行', async () => {
  const a = await upsert('jian', { p_date: '2026-12-21', p_title: '行政週會 12/21', p_content: '第一行\n第二行 <b>粗</b>' });
  assert.equal(a.ok, true); assert.equal(a.created, true);
  const b = await upsert('admBoss', { p_date: '2026-12-14', p_title: '行政週會 12/14', p_content: '舊的' });
  assert.equal(b.ok, true);
  const c = await upsert('admLead', { p_date: '2026-12-28', p_title: '草稿 12/28', p_content: '未發布', p_published: false });
  assert.equal(c.ok, true);
  for (const k of ['adm1', 'mgr', 'sales', 'gm', 'otherAdmin', 'lai']) {
    const r = await upsert(k, { p_date: '2026-12-21', p_title: 'x', p_content: 'y' });
    assert.equal(r.ok, false, k); assert.equal(r.forbidden, true, k);
  }
  const bad = await rpc('admin_weekly_meeting_upsert', { p_token: 'nope', p_date: '2026-12-21', p_title: 'x' });
  assert.equal(bad.ok, false);
  assert.equal((await one('select count(*)::int c from admin_weekly_meetings')).c, 3);
});

await t('上稿驗證：日期、標題必填，附件需 http(s)，編輯會更新 updated_by', async () => {
  assert.equal((await upsert('jian', { p_title: 'x' })).ok, false);
  assert.equal((await upsert('jian', { p_date: '2026-12-21', p_title: '  ' })).ok, false);
  assert.equal((await upsert('jian', { p_date: '2026-12-21', p_title: 'x', p_attachment_url: 'javascript:alert(1)' })).ok, false);
  const m = await one("select id from admin_weekly_meetings where title = '行政週會 12/21'");
  const r = await upsert('admLead', { p_id: m.id, p_date: '2026-12-21', p_title: '行政週會 12/21', p_content: '第一行\n第二行 <b>粗</b>',
    p_attachment_url: 'https://example.com/a.pdf', p_attachment_name: '簡報' });
  assert.equal(r.ok, true); assert.equal(r.created, false); assert.equal(Number(r.id), Number(m.id));
  const row = await one('select created_by_name, updated_by_name, attachment_url from admin_weekly_meetings where id = $1', [m.id]);
  assert.deepEqual(row, { created_by_name: '簡為倢', updated_by_name: '李組長', attachment_url: 'https://example.com/a.pdf' });
  assert.equal((await upsert('jian', { p_id: 99999, p_date: '2026-12-21', p_title: 'x' })).ok, false);
});

const ids = {};
for (const r of (await db.query('select id, title from admin_weekly_meetings')).rows) ids[r.title] = Number(r.id);
const M21 = ids['行政週會 12/21'];
const M14 = ids['行政週會 12/14'];
const DRAFT = ids['草稿 12/28'];

await t('列表：依會議日期新到舊；未發布只給可上稿者看；權限旗標', async () => {
  const e = await list('jian');
  assert.equal(e.ok, true); assert.equal(e.canEdit, true); assert.equal(e.isAudience, false);
  assert.deepEqual(e.items.map((x) => x.title), ['草稿 12/28', '行政週會 12/21', '行政週會 12/14']);
  assert.equal(e.audienceTotal, 7);
  const a = await list('adm1');
  assert.equal(a.canEdit, false); assert.equal(a.isAudience, true);
  assert.deepEqual(a.items.map((x) => x.title), ['行政週會 12/21', '行政週會 12/14']);
  assert.equal(a.items[0].acked, false);
});

await t('單筆：完整內容；未發布對一般瀏覽者回找不到', async () => {
  const g = await get('mgr', M21);
  assert.equal(g.ok, true);
  assert.equal(g.item.content, '第一行\n第二行 <b>粗</b>');
  assert.equal(g.item.attachmentUrl, 'https://example.com/a.pdf');
  assert.equal(g.isAudience, false);
  assert.equal((await get('mgr', DRAFT)).ok, false);
  assert.equal((await get('admLead', DRAFT)).ok, true);
});

await t('瀏覽權限：行政專區、業務主管、比照三人、個人名單可看；一般業務、工讀生不可', async () => {
  for (const k of ['jian', 'admBoss', 'adm1', 'admPt', 'mgr', 'rsv', 'same3', 'gm', 'otherAdmin', 'lai']) {
    const r = await list(k);
    assert.equal(r.ok, true, k);
    assert.equal((await status(k, M21)).ok, true, k);
  }
  for (const k of ['sales', 'salesPt']) {
    const r = await list(k);
    assert.equal(r.ok, false, k); assert.equal(r.forbidden, true, k);
    assert.equal((await get(k, M21)).ok, false, k);
    assert.equal((await status(k, M21)).ok, false, k);
  }
  assert.equal((await rpc('admin_weekly_meeting_list', { p_token: 'nope' })).ok, false);
  assert.equal((await list('admGone')).ok, false); // 離職：session 也失效
});

await t('應閱名單只算在職行政管理部；未綁 LINE 標註', async () => {
  const s = await status('jian', M21);
  assert.equal(s.total, 7); assert.equal(s.readCount, 0); assert.equal(s.unreadCount, 7); assert.equal(s.percent, 0);
  assert.deepEqual(s.unread.map((x) => x.name).sort(), AUD);
  assert.ok(!s.unread.some((x) => ['簡為倢', '北一處長', '租管行政', '離職行政'].includes(x.name)));
  const noLine = s.unread.filter((x) => !x.lineBound);
  assert.equal(noLine.length, 1);
  assert.equal(noLine[0].id, id.admNoLine);
});

await t('點閱畢：應閱者成功、重複點不重複記錄；非應閱者被拒', async () => {
  const a1 = await ack('adm1', M21);
  assert.equal(a1.ok, true); assert.equal(a1.already, false);
  const a2 = await ack('adm1', M21);
  assert.equal(a2.ok, true); assert.equal(a2.already, true); assert.equal(a2.at, a1.at);
  assert.equal((await one('select count(*)::int c from admin_weekly_meeting_acks where meeting_id = $1', [M21])).c, 1);
  for (const k of ['jian', 'mgr', 'otherAdmin', 'sales']) {
    const r = await ack(k, M21);
    assert.equal(r.ok, false, k);
  }
  assert.equal((await ack('adm2', DRAFT)).ok, false); // 未發布不可簽
  assert.equal((await ack('adm2', 99999)).ok, false);
  assert.equal((await ack('admNoLine', M21)).ok, true);
  const s = await status('mgr', M21);
  assert.equal(s.readCount, 2); assert.equal(s.unreadCount, 5); assert.equal(s.percent, 29);
  assert.deepEqual(s.read.map((x) => x.name).sort(), ['張行政', '林怡軒']);
  assert.equal(s.read.find((x) => x.name === '林怡軒').lineBound, false);
  const l = await list('adm1');
  assert.equal(l.items.find((x) => x.id === M21).acked, true);
  assert.equal(l.items.find((x) => x.id === M21).readCount, 2);
  assert.equal(l.items.find((x) => x.id === M14).acked, false);
});

await t('週三提醒：12/21 前沒有符合的記錄時不發送', async () => {
  const r = await remind(false, '2026-12-16');
  assert.equal(r.ok, true); assert.equal(r.sent, 0); assert.equal(r.meetingId, null);
  assert.equal(await calls(), 0); assert.equal(await logs(), 0);
  // 12/14 那篇雖已發布，但早於起始日 12/21，不提醒
  const r2 = await remind(true, '2026-12-17');
  assert.equal(r2.meetingId, null);
});

await t('p_test 乾跑：只回傳名單，不發送、不寫 log', async () => {
  const r = await remind(true, '2026-12-23');
  assert.equal(r.ok, true); assert.equal(r.test, true); assert.equal(r.meetingId, M21);
  // 未閱且已綁 LINE：王主管、李組長、陳行政、林怡軒(有綁那個)、工讀行政
  assert.deepEqual([...r.names].sort(), ['工讀行政', '李組長', '林怡軒', '王主管', '陳行政'].sort());
  assert.equal(r.sent, 0);
  assert.equal(await calls(), 0); assert.equal(await logs(), 0);
});

await t('週三提醒：未閱、在職行政管理部、已綁 LINE 各發一則並寫 log；再跑不重複', async () => {
  const r = await remind(false, '2026-12-23');
  assert.equal(r.sent, 5);
  assert.equal(await calls(), 5); assert.equal(await logs(), 5);
  const c = (await db.query('select body, headers, url from net._calls order by id')).rows;
  assert.ok(c.every((x) => x.url === 'https://api.line.me/v2/bot/message/multicast'));
  assert.ok(c.every((x) => x.headers.Authorization === 'Bearer tok'));
  const to = c.flatMap((x) => x.body.to).sort();
  assert.deepEqual(to, ['L_admBoss', 'L_admLead', 'L_admNoLine2', 'L_admPt', 'L_adm2'].sort());
  assert.ok(c[0].body.messages[0].text.includes('行政週會 12/21'));
  assert.ok(!to.includes('L_adm1') && !to.includes('L_jian') && !to.includes('L_mgr') && !to.includes('L_admGone'));
  const r2 = await remind(false, '2026-12-23');
  assert.equal(r2.sent, 0); assert.equal(await calls(), 5); assert.equal(await logs(), 5);
  const l = await one("select ok, result from admin_weekly_meeting_remind_log where user_id = $1", [id.admBoss]);
  assert.equal(l.ok, true); assert.match(l.result, /^queued req \d+/);
});

await t('週三提醒：超過 7 天的舊記錄不再提醒；LINE 未設定時不發送', async () => {
  const r = await remind(true, '2026-12-30');
  assert.equal(r.meetingId, null);
  await db.exec("update line_settings set value = '' where key = 'channel_access_token'");
  await upsert('jian', { p_date: '2027-01-04', p_title: '行政週會 1/4', p_content: 'x' });
  const r2 = await remind(false, '2027-01-06');
  assert.equal(r2.ok, false); assert.equal(await calls(), 5);
  await db.exec("update line_settings set value = 'tok' where key = 'channel_access_token'");
  const r3 = await remind(false, '2027-01-06');
  assert.equal(r3.sent, 6); // 新的一篇：adm1 也未閱
  assert.equal(await calls(), 11);
});

await t('自動化上稿：service_role 專用，同日期更新不重複新增', async () => {
  const a = (await one("select public.admin_weekly_meeting_upsert_service('2027-01-11', '行政週會 1/11', '自動內容') as r")).r;
  assert.equal(a.ok, true); assert.equal(a.created, true);
  const b = (await one("select public.admin_weekly_meeting_upsert_service('2027-01-11', '行政週會 1/11（修）', '自動內容2') as r")).r;
  assert.equal(b.ok, true); assert.equal(b.created, false); assert.equal(b.id, a.id);
  const row = await one('select title, created_by_name from admin_weekly_meetings where id = $1', [a.id]);
  assert.deepEqual(row, { title: '行政週會 1/11（修）', created_by_name: '自動上稿' });
});

const priv = async (role, sig) => (await one(`select has_function_privilege('${role}', '${sig}', 'execute') as p`)).p;
const SIG = {
  list: 'public.admin_weekly_meeting_list(text)',
  get: 'public.admin_weekly_meeting_get(text, bigint)',
  upsert: 'public.admin_weekly_meeting_upsert(text, bigint, date, text, text, text, text, boolean)',
  ack: 'public.admin_weekly_meeting_ack(text, bigint)',
  status: 'public.admin_weekly_meeting_ack_status(text, bigint)',
};
const INTERNAL = [
  'public.admin_weekly_meeting_audience()',
  'public.admin_weekly_meeting_viewer(uuid)',
  'public.admin_weekly_meeting_editor(uuid)',
  'public.admin_weekly_meeting_line_push(uuid, text)',
  'public.admin_weekly_meeting_save(uuid, text, bigint, date, text, text, text, text, boolean)',
  'public.admin_weekly_meeting_remind(boolean, date)',
  'public.admin_weekly_meeting_upsert_service(date, text, text, text, text, boolean, text)',
];

await t('權限鎖定：前端 RPC 開給 anon/authenticated；內部 helper、remind、service 上稿不開', async () => {
  for (const s of Object.values(SIG)) {
    assert.equal(await priv('anon', s), true, s);
    assert.equal(await priv('authenticated', s), true, s);
  }
  for (const s of INTERNAL) {
    assert.equal(await priv('anon', s), false, s);
    assert.equal(await priv('authenticated', s), false, s);
  }
  assert.equal(await priv('service_role', 'public.admin_weekly_meeting_upsert_service(date, text, text, text, text, boolean, text)'), true);
  for (const tb of ['admin_weekly_meetings', 'admin_weekly_meeting_acks', 'admin_weekly_meeting_remind_log']) {
    const r = await one(`select relrowsecurity rls,
        has_table_privilege('anon', 'public.${tb}', 'select') a_sel,
        has_table_privilege('authenticated', 'public.${tb}', 'insert') u_ins
      from pg_class where relname = '${tb}'`);
    assert.deepEqual(r, { rls: true, a_sel: false, u_ins: false }, tb);
  }
  const defs = (await db.query(`select proname, prosecdef, proconfig from pg_proc where proname like 'admin_weekly_meeting%'`)).rows;
  assert.equal(defs.length, 12);
  for (const d of defs) {
    assert.equal(d.prosecdef, true, d.proname);
    assert.deepEqual(d.proconfig, ['search_path=public'], d.proname);
  }
});

await t('cron：admin-weekly-meeting-remind 於 0 6 * * 3 執行 remind(false)', async () => {
  const j = (await db.query("select jobname, schedule, command from cron.job where jobname = 'admin-weekly-meeting-remind'")).rows;
  assert.deepEqual(j, [{ jobname: 'admin-weekly-meeting-remind', schedule: '0 6 * * 3', command: 'select public.admin_weekly_meeting_remind(false)' }]);
});

await t('apply 可重複執行：資料保留、排程仍只有一筆', async () => {
  const before = await one('select (select count(*) from admin_weekly_meetings)::int m, (select count(*) from admin_weekly_meeting_acks)::int a, (select count(*) from admin_weekly_meeting_remind_log)::int l');
  await db.exec(applySql);
  const after = await one('select (select count(*) from admin_weekly_meetings)::int m, (select count(*) from admin_weekly_meeting_acks)::int a, (select count(*) from admin_weekly_meeting_remind_log)::int l');
  assert.deepEqual(after, before);
  assert.equal((await one("select count(*)::int c from cron.job where jobname = 'admin-weekly-meeting-remind'")).c, 1);
  assert.equal((await one("select count(*)::int c from cron.job")).c, 2);
  const s = await status('jian', M21);
  assert.equal(s.readCount, 2);
});

await t('rollback：移除本次表、函式、排程；其他物件保留；可重複執行', async () => {
  await db.exec(rollbackSql);
  await db.exec(rollbackSql);
  assert.equal((await one("select count(*)::int c from pg_proc where proname like 'admin_weekly_meeting%'")).c, 0);
  assert.equal((await one("select count(*)::int c from pg_class where relname like 'admin_weekly_meeting%'")).c, 0);
  assert.equal((await one("select count(*)::int c from cron.job where jobname = 'admin-weekly-meeting-remind'")).c, 0);
  assert.equal((await one("select count(*)::int c from cron.job where jobname = 'other-job'")).c, 1);
  assert.equal((await one("select count(*)::int c from pg_proc where proname = 'admin_qa_user_id'")).c, 1);
  assert.equal((await one('select count(*)::int c from toolbox_accounts')).c, Object.keys(acc).length);
  // 回滾後可再套用
  await db.exec(applySql);
  assert.equal((await list('jian')).items.length, 0);
});

console.log(`\n全部通過：${passed} 項`);
await db.close();
