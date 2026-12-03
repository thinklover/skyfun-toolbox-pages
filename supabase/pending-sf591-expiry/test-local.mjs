import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const dir = '/workspace/spotlog-integration/supabase/pending-sf591-expiry/';
const db = new PGlite();
const q = (s, p) => db.query(s, p).then(r => r.rows);
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema cron; create table cron.job(jobid serial primary key, jobname text, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname,schedule,command) values(n,s,c) returning jobid::bigint $$;
create function cron.unschedule(j bigint) returns boolean language sql as $$ delete from cron.job where jobid=j returning true $$;
create schema net; create table net.sent(id serial primary key, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as $$ insert into net.sent(url,body,headers) values(url,body,headers) returning id::bigint $$;
create table public.toolbox_accounts(id uuid primary key default gen_random_uuid(), username text, name text, team text, job_title text, status text default 'active');
create table public.line_settings(key text primary key, value text, updated_at timestamptz default now());
create table public.line_bindings(user_id uuid primary key, line_user_id text);
create function public.toolbox_check_admin(p text) returns boolean language sql as $$ select p='secret' $$;
create function public.admin_qa_user_id(p text) returns uuid language sql as $$ select id from public.toolbox_accounts where username=p limit 1 $$;
create table public.sf591_listing_logs (id bigint generated always as identity primary key, user_id uuid, username text, user_name text, team text, poster_name text, address text, region text, rent numeric, title text, kind text, session_id text, status text, listing_id text, listing_url text, error_msg text, admin_note text, started_at timestamptz, confirmed_at timestamptz, finished_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
create table public.sf591_listing_logs_deleted (like public.sf591_listing_logs including defaults, deleted_at timestamptz);
insert into public.line_settings(key,value) values('channel_access_token','TESTTOKEN');
`);
// original functions (as in rollback.sql)
const rb = fs.readFileSync(dir + 'rollback.sql', 'utf8');
const origFns = rb.slice(rb.indexOf('create or replace function public.sf591_listing_admin_delete'), rb.lastIndexOf('commit;'));
await db.exec(origFns);

// accounts
const acc = async (username, name, team, title, bound) => {
  const [r] = await q(`insert into toolbox_accounts(username,name,team,job_title) values($1,$2,$3,$4) returning id`, [username, name, team, title]);
  if (bound) await q(`insert into line_bindings values($1,$2)`, [r.id, 'U_' + username]);
  return r.id;
};
const jian = await acc('F131150102', '簡為倢', '桃一處', '營業處經理', true);
const wu = await acc('W1', '吳廸勳', '桃一處', '業務主任', false);
const chen = await acc('L124367511', '陳玉原', '北五處', '營業處經理', false);   // 經理未綁
const gu = await acc('G1', '古義聖', '北四處', '', false);                         // 北四處無經理
const huang = await acc('C1', '黃岳澤', '中一處', '營業處經理', true);
const lin = await acc('L1', '林某', '中一處', '業務經理', false);
const wang = await acc('B5', '王五', '北五處', '業務主任', false);
const log = async (uid, uname, team, poster, addr, status, lid, finished) => (await q(
  `insert into sf591_listing_logs(user_id,username,user_name,team,poster_name,address,status,listing_id,listing_url,started_at,finished_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) returning id`,
  [uid, uname, uname, team, poster, addr, status, lid, lid ? 'https://rent.591.com.tw/' + lid : '', finished]))[0].id;
const id1 = await log(jian, '簡為倢', '桃一處', '吳廸勳', '桃園市中壢區新興路230巷1號14樓', 'published', '22437514', '2026-12-01T15:34:23+08:00');
const id2 = await log(jian, '簡為倢', '桃一處', '簡為倢', '桃園市龜山區頂興路37巷6弄1號2樓', 'started', '', '2026-11-29T22:48:16+08:00');
const id3 = await log(lin, '林某', '中一處', '林某', '台中市西屯區A路1號', 'published', '30000001', '2026-12-01T10:00:00+08:00');
const id4 = await log(wang, '王五', '北五處', '王五', '新北市B路2號', 'published', '30000002', '2026-12-01T10:00:00+08:00');
const id5 = await log(gu, '古義聖', '北四處', '古義聖', '新北市C路3號', 'published', '30000003', '2026-12-01T10:00:00+08:00');

// ---- apply ----
await db.exec(fs.readFileSync(dir + 'apply.sql', 'utf8'));
ok((await q(`select count(*)::int n from cron.job where jobname='sf591-expiry-remind' and schedule='20 1 * * *'`))[0].n === 1, 'cron scheduled 20 1 * * * (09:20 Taipei)');
ok((await q(`select count(*)::int n from sf591_expiry_settings`))[0].n === 4, 'settings seeded');

// my list shows new fields, 12/1 row has no expiry (not fabricated)
let my = (await q(`select sf591_listing_my('F131150102') r`))[0].r;
const it1 = my.items.find(x => x.id == id1);
ok('expiresOn' in it1 && it1.expiresOn === null, 'my list: 12/1 row expiresOn null (not fabricated)');

// set_expiry: manual with days only → finished date (12/1 Taipei) + 15 = 12/16
let r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"expiresOn":"","planDays":15,"source":"manual"}'::jsonb) r`, [id1]))[0].r;
ok(r.ok && r.expiresOn === '2026-12-16', 'manual days=15 → 2026-12-16: ' + JSON.stringify(r));
// ext does not overwrite manual
r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"expiresOn":"2026-12-20","source":"ext","listingId":"22437514"}'::jsonb) r`, [id1]))[0].r;
ok(r.ok && r.skipped, 'ext does not overwrite manual');
// wrong listing id
r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"expiresOn":"2026-12-20","source":"manual","listingId":"999"}'::jsonb) r`, [id1]))[0].r;
ok(!r.ok, 'listingId mismatch rejected');
// other user cannot set
r = (await q(`select sf591_listing_set_expiry('W1', $1, '{"expiresOn":"2026-12-20","source":"manual"}'::jsonb) r`, [id1]))[0].r;
ok(!r.ok, 'other user cannot set (not found)');
// not published
r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"expiresOn":"2026-12-20","source":"manual"}'::jsonb) r`, [id2]))[0].r;
ok(!r.ok, 'unpublished row rejected');
// bad date / range
r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"expiresOn":"abc","source":"manual"}'::jsonb) r`, [id1]))[0].r;
ok(!r.ok, 'bad date rejected');
r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"expiresOn":"2030-01-01","source":"manual"}'::jsonb) r`, [id1]))[0].r;
ok(!r.ok, 'far date rejected');
// ext sets others
for (const [id, d, uname] of [[id3, '2026-12-05', 'L1'], [id4, '2026-12-03', 'B5'], [id5, '2026-12-06', 'G1']]) {
  r = (await q(`select sf591_listing_set_expiry($1, $2, $3::jsonb) r`, [uname, id, JSON.stringify({ expiresOn: d, source: 'ext' })]))[0].r;
  ok(r.ok && r.expiresOn === d, 'ext set ' + d);
}

// manual set with date on 12/1 row (replace the earlier +15d one) so it is within window on 12/5
r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"expiresOn":"2026-12-05","source":"manual"}'::jsonb) r`, [id1]))[0].r;
ok(r.ok && r.expiresOn === '2026-12-05', 'manual date overrides');
// ---- dry run on 2026-12-03 ----
let d = (await q(`select sf591_expiry_remind(true, '2026-12-03') r`))[0].r;
console.log(JSON.stringify(d, null, 1));
ok(d.mode === 'test' && d.cases === 4, 'dry: cases found = ' + d.cases);
ok((await q(`select count(*)::int n from net.sent`))[0].n === 0, 'dry: nothing sent');
ok((await q(`select count(*)::int n from sf591_expiry_notice_log`))[0].n === 0, 'dry: nothing logged');

// ---- real run (test mode) ----
d = (await q(`select sf591_expiry_remind(false, '2026-12-03') r`))[0].r;
let sent = await q(`select body from net.sent order by id`);
console.log(sent.map(s => JSON.stringify(s.body.to) + '\n' + s.body.messages[0].text).join('\n=======\n'));
ok(sent.every(s => s.body.to.length === 1 && s.body.to[0] === 'U_F131150102'), 'test mode: every message goes only to 簡為倢');
ok(sent.some(s => s.body.messages[0].text.includes('原本應通知：簡為倢（桃一處）')), 'test msg names 原本應通知：簡為倢');
ok(sent.some(s => s.body.messages[0].text.includes('原本應通知：黃岳澤（中一處）')), 'test msg names 黃岳澤');
ok(sent.some(s => s.body.messages[0].text.includes('無法通知處經理') && s.body.messages[0].text.includes('陳玉原 未綁定 LINE') && s.body.messages[0].text.includes('找不到「北四處」')), 'gap digest lists 北五處(未綁) and 北四處(無經理)');
ok(d.logged === 4, 'logged ' + d.logged);
// re-run same day: no dup
const before = (await q(`select count(*)::int n from net.sent`))[0].n;
d = (await q(`select sf591_expiry_remind(false, '2026-12-03') r`))[0].r;
ok((await q(`select count(*)::int n from net.sent`))[0].n === before, 're-run same day: no duplicate');
// next day: due ones for 12/5 not yet (left 1 -> pre already sent) ; 12/3 case id4 expired yesterday -> nothing
d = (await q(`select sf591_expiry_remind(false, '2026-12-05') r`))[0].r;
console.log('12/5 run:', JSON.stringify(d.messages?.map(m => m.message)), 'gap', d.gap?.count);
ok((await q(`select count(*)::int n from sf591_expiry_notice_log where listing_log_id=$1 and kind='due'`, [id3]))[0].n === 1, '12/5: 中一處 case gets due notice');
// live mode: managers bound get their own message; unbound go to gap digest
await q(`update sf591_expiry_settings set value='off' where key='test_mode'`);
await q(`delete from net.sent`);
await q(`update sf591_listing_logs set expires_on='2026-12-07', expiry_source='' where id=$1`, [id1]);
d = (await q(`select sf591_expiry_remind(false, '2026-12-05') r`))[0].r;
sent = await q(`select body from net.sent order by id`);
console.log('LIVE:', sent.map(s => JSON.stringify(s.body.to) + ' ' + s.body.messages[0].text.slice(0, 40).replace(/\n/g, ' ')).join('\n'));
ok(sent.some(s => s.body.to[0] === 'U_F131150102' && s.body.messages[0].text.includes('處經理 簡為倢')), 'live: 簡為倢 notified as manager of own case (self-notify)');
// disabled
await q(`update sf591_expiry_settings set value='off' where key='enabled'`);
console.log('(live-mode sent messages count:', sent.length, ')');
d = (await q(`select sf591_expiry_remind(false, '2026-12-06') r`))[0].r;
ok(d.skipped === 'disabled', 'enabled=off → skipped');
// admin_delete after columns added keeps working
r = (await q(`select sf591_listing_admin_delete('secret', array[$1::bigint]) r`, [id5]))[0].r;
ok(r.ok && r.deleted === 1, 'admin_delete works with new columns: ' + JSON.stringify(r));
ok((await q(`select expires_on::text from sf591_listing_logs_deleted where id=$1`, [id5]))[0].expires_on === '2026-12-06', 'deleted backup keeps expiry');
// clear
r = (await q(`select sf591_listing_set_expiry('F131150102', $1, '{"clear":true,"source":"manual"}'::jsonb) r`, [id1]))[0].r;
ok(r.ok && r.cleared, 'manual clear');
// preview
r = (await q(`select sf591_expiry_preview('secret','2026-12-03') r`))[0].r;
ok(r.dry === true, 'preview is dry');
r = (await q(`select sf591_expiry_preview('bad','2026-12-03') r`))[0].r;
ok(!r.ok, 'preview needs admin secret');

// ---- rollback ----
await db.exec(fs.readFileSync(dir + 'rollback.sql', 'utf8'));
ok((await q(`select count(*)::int n from cron.job where jobname='sf591-expiry-remind'`))[0].n === 0, 'rollback: cron removed');
ok((await q(`select count(*)::int n from information_schema.columns where table_name like 'sf591_listing_logs%' and column_name='expires_on'`))[0].n === 0, 'rollback: columns gone');
ok((await q(`select to_regclass('public.sf591_expiry_settings') is null as z`))[0].z, 'rollback: tables gone');
r = (await q(`select sf591_listing_admin_delete('secret', array[$1::bigint]) r`, [id3]))[0].r;
ok(r.ok && r.deleted === 1, 'rollback: original admin_delete works again');
// re-apply idempotent
await db.exec(fs.readFileSync(dir + 'apply.sql', 'utf8'));
await db.exec(fs.readFileSync(dir + 'apply.sql', 'utf8'));
ok((await q(`select count(*)::int n from cron.job where jobname='sf591-expiry-remind'`))[0].n === 1, 'apply twice: still one cron job');
