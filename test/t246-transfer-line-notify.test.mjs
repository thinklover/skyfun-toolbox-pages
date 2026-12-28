/* T-246（2026-12-28 為倢）：管理員按「轉客服」時一併 LINE 通知該地區租管師。
 * SQL 用 PGlite 本機記憶體資料庫實跑（不連遠端、不發 LINE；推播函式換成寫入 _mock_push 的 stub）。
 * 執行：node --test test/t246-transfer-line-notify.test.mjs
 * PGlite 路徑可用 PGLITE_PATH 指定；線上現有定義檔可用 T246_LIVE_DEFS 指定。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const PGLITE = process.env.PGLITE_PATH || '/workspace/t226-b2-complaint-notify/pglocal/node_modules/@electric-sql/pglite';
const LIVE_DEFS = process.env.T246_LIVE_DEFS || path.resolve(WT, '..', 'live-defs.sql');
const SQL_DIR = path.join(WT, 'supabase/pending-t246-transfer-line-notify');
const applySql = fs.readFileSync(path.join(SQL_DIR, 'apply.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(SQL_DIR, 'rollback.sql'), 'utf8');
const JS = fs.readFileSync(path.join(WT, 'js/biz-escrow-handover.js'), 'utf8');
const HTML = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');

const haveDeps = fs.existsSync(PGLITE) && fs.existsSync(LIVE_DEFS);
const skip = haveDeps ? false : '缺 PGlite 或 live-defs.sql';

/* live-defs.sql：pg_get_functiondef 輸出，各段之間沒有分號 → 依「-- ===== 名稱」切開 */
function liveDefs() {
  const txt = fs.readFileSync(LIVE_DEFS, 'utf8');
  const out = {};
  for (const part of txt.split(/^-- ===== /m).slice(1)) {
    const nl = part.indexOf('\n');
    out[part.slice(0, nl).trim()] = part.slice(nl + 1).trim();
  }
  return out;
}

/* 帳號：u(n) */
const u = (n) => '20000000-0000-0000-0000-' + String(n).padStart(12, '0');
const ACC = [
  // n, username, name, team, status, line
  [1, 'huang', '黃怡婷', '管理部', 'active', 'U_HUANG'],
  [2, 'jian', '簡為倢', '桃一處', 'active', 'U_JIAN'],
  [3, 'mgr', '處長丁', '桃一處', 'active', ''],
  [10, 'cs1', '客服甲', '客服部', 'active', 'U_CS1'],
  [11, 'cs2', '客服乙', '客服部', 'active', 'U_CS2'],
  [12, 'cs3', '客服丙停用', '客服部', 'disabled', 'U_CS3'],
  [20, 'rm_lin', '林凌宇', '租賃管理部', 'active', 'U_LIN'],
  [21, 'rm_luo', '羅偉融', '租賃管理部', 'active', 'U_LUO'],
  [22, 'rm_xie', '謝岑宗', '租賃管理部', 'active', 'U_XIE'],
  [23, 'rm_pang', '逄旻絹', '租賃管理部', 'active', 'U_PANG'],
  [24, 'rm_li', '李仲玹', '租賃管理部', 'active', 'U_LIZX'],
  [25, 'rm_lxc', '李效誠', '租賃管理部', 'active', 'U_LXC'],
  [26, 'rm_cai', '蔡佩珊', '租賃管理部', 'active', 'U_CAI'],
  [27, 'rm_zhang', '張佐華', '租賃管理部', 'active', 'U_ZHANG'],
  [28, 'rm_lu', '盧冠云', '租賃管理部', 'active', 'U_LU'],
  [29, 'rm_lj', '林 杰', '租賃管理部', 'active', 'U_LJ'], // 姓名有空白也要對得到
  [30, 'rm_zhuang', '莊雨蓁', '租賃管理部', 'active', ''], // 未綁 LINE
  [31, 'rm_liao', '廖宜嫺', '租賃管理部', 'active', 'U_LIAO'],
  [32, 'rm_wang', '王一芹', '租賃管理部', 'active', ''],
  [40, 'x_xie', '謝岑宗', '業務部', 'active', 'U_XIE_BIZ'], // 非租賃管理部同名帳號
  [41, 'x_luo_old', '羅偉融', '租賃管理部', 'disabled', 'U_LUO_OLD'], // 停用同名帳號
];
const ID = Object.fromEntries(ACC.map((a) => [a[1], u(a[0])]));

let db;
let live;
let liveSnap;
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const rpc = async (sql, params = []) => (await q('select ' + sql + ' as res', params))[0].res;
const toCs = (tok, cases, t = false) => rpc('public.escrow_handover_transfer_cs($1, $2::jsonb, $3)', [tok, JSON.stringify(cases), t]);
const toAdmin = (tok, cases, t = false) => rpc('public.escrow_handover_transfer_admin($1, $2::jsonb, $3)', [tok, JSON.stringify(cases), t]);
const pushes = async () => q('select * from public._mock_push order by id');
const clearPush = () => db.exec('delete from public._mock_push');
const uidsOf = (p) => p.target.split(',').filter(Boolean).sort();
let seq = 0;
/* 建立「已轉管理員、5 項全勾」的案件，回傳 caseKey */
async function ready(addr, key) {
  const k = key || 'case-' + (++seq);
  await db.query(`insert into public.escrow_handover_checks (case_key, manager, c_group, c_apply, c_arrears, c_subsidy300, c_no_complaint,
      transferred_to_admin_at, transferred_to_admin_by_name) values ($1, '處長丁', true, true, true, true, true, now(), '處長丁')`, [k]);
  return { caseKey: k, address: addr };
}
async function snapshot(names) {
  return JSON.stringify(await q(`select p.proname, pg_get_functiondef(p.oid) as def,
      coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), '') as acl
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = any ($1) order by 1`, [names]));
}
const CS_MSG = (n, me, lines) => '【星鴻工具箱｜代管案件移轉通知】\n有 ' + n + ' 件代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。\n移轉人：' + me + '\n案件：' + lines.map((l, i) => '\n' + (i + 1) + '. ' + l).join('');
const RM_MSG = (n, region, me, lines, more) => '【星鴻工具箱｜代管案件移轉通知】\n有 ' + n + ' 件（' + region + '）代管案件已移轉給客服，請至工具箱「處長代管案件移轉」確認。\n移轉人：' + me + '\n案件：' + lines.map((l, i) => '\n' + (i + 1) + '. ' + l).join('') + (more ? '\n…等共 ' + n + ' 件' : '');

test.before(async () => {
  if (!haveDeps) return;
  const { PGlite } = require(PGLITE);
  db = new PGlite();
  live = liveDefs();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.toolbox_accounts (id uuid primary key, username text not null, name text not null default '',
      team text not null default '', job_title text not null default '', status text not null default 'active');
    create table public.line_bindings (user_id uuid primary key references public.toolbox_accounts(id), line_user_id text not null default '');
    create table public._mock_push (id serial primary key, kind text, target text, msg text);
    create table public._mock_cfg (k text primary key, v text);
    create table public.rentmgr_org_chart (id int primary key default 1 check (id = 1), data jsonb not null,
      updated_at timestamptz not null default now(), updated_by text not null default '');
    create table public.escrow_handover_checks (
      case_key text primary key, manager text not null,
      c_group boolean not null default false, c_apply boolean not null default false, c_arrears boolean not null default false,
      c_confirm boolean not null default false, c_subsidy300 boolean not null default false, c_no_complaint boolean not null default false,
      note text not null default '',
      transferred_to_admin_at timestamptz, transferred_to_admin_by uuid, transferred_to_admin_by_name text not null default '',
      admin_notify_status text not null default '', admin_notify_error text not null default '',
      transferred_to_cs_at timestamptz, transferred_to_cs_by uuid, transferred_to_cs_by_name text not null default '',
      cs_notify_status text not null default '', cs_notify_error text not null default '',
      updated_by text not null default '', updated_at timestamptz not null default now());
    create function public.admin_qa_user_id(p_token text) returns uuid language sql as $$
      select a.id from public.toolbox_accounts a where 'tok_' || a.username = p_token $$;
    create function public.escrow_handover_scope(p_token text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
    declare v_me text; begin
      select trim(coalesce(nullif(a.name, ''), a.username)) into v_me from public.toolbox_accounts a where a.id = public.admin_qa_user_id(p_token);
      if v_me is null then return null; end if;
      return jsonb_build_object('me', v_me, 'all', v_me in ('黃怡婷', '簡為倢'));
    end $$;
    create function public.escrow_handover_item(c public.escrow_handover_checks) returns json language sql as $$
      select json_build_object('caseKey', c.case_key, 'transferredToCsAt', c.transferred_to_cs_at, 'csNotifyStatus', c.cs_notify_status) $$;
    -- 推播 stub：只記錄，不發 LINE
    create function public.admin_points_line_push(p_name text, p_msg text) returns json language plpgsql as $$
    begin
      insert into public._mock_push (kind, target, msg) values ('admin', p_name, p_msg);
      return json_build_object('recipients', 1, 'error', '');
    end $$;
    create function public.fin_report_push_accounts(p_uids uuid[], p_msg text) returns json language plpgsql as $$
    declare v_n int;
    begin
      if exists (select 1 from public._mock_cfg where k = 'rm_boom') and p_msg like '%件（%' then
        raise exception 'rm boom';
      end if;
      insert into public._mock_push (kind, target, msg) values ('accounts', array_to_string(p_uids, ','), p_msg);
      select count(distinct b.line_user_id) into v_n from public.line_bindings b join public.toolbox_accounts a on a.id = b.user_id
       where b.user_id = any (p_uids) and b.line_user_id <> '' and a.status = 'active';
      return json_build_object('recipients', v_n, 'error', case when v_n = 0 then '尚未綁定 LINE' else '' end);
    end $$;
  `);
  for (const [n, un, name, team, status, line] of ACC) {
    await db.query('insert into public.toolbox_accounts (id, username, name, team, status) values ($1, $2, $3, $4, $5)', [u(n), un, name, team, status]);
    if (line) await db.query('insert into public.line_bindings values ($1, $2)', [u(n), line]);
  }
  /* 線上現有定義（逐字）＋權限 */
  for (const k of ['escrow_handover_is_admin', 'escrow_handover_transfer_admin', 'escrow_handover_transfer_cs']) await db.exec(live[k] + ';');
  await db.exec(`grant execute on function public.escrow_handover_transfer_cs(text, jsonb, boolean) to anon, authenticated, service_role;
    grant execute on function public.escrow_handover_transfer_admin(text, jsonb, boolean) to anon, authenticated, service_role;`);
  liveSnap = await snapshot(['escrow_handover_transfer_cs', 'escrow_handover_transfer_admin', 'escrow_handover_is_admin']);
  await db.exec(applySql);
  await db.exec(applySql); // 可重複執行
});
test.after(async () => { if (db) await db.close(); });

test('SQL 檔：apply／rollback／README 存在；輔助函式 SECURITY DEFINER＋search_path＋revoke；不動 transfer_admin、不改資料表；無金鑰', () => {
  for (const f of ['apply.sql', 'rollback.sql', 'README.md']) assert.ok(fs.existsSync(path.join(SQL_DIR, f)), f);
  assert.doesNotMatch(applySql, /function\s+public\.escrow_handover_transfer_admin|on function public\.escrow_handover_transfer_admin/i);
  assert.doesNotMatch(applySql, /alter\s+table|create\s+table/i);
  for (const fn of ['escrow_handover_rentmgr_city(text)', 'escrow_handover_rentmgr_region(text)', 'escrow_handover_rentmgr_roster()']) {
    assert.ok(applySql.includes('revoke all on function public.' + fn + ' from public, anon, authenticated;'), fn);
    assert.ok(applySql.includes('grant execute on function public.' + fn + ' to service_role;'), fn);
  }
  assert.equal((applySql.match(/security definer\s+set search_path = public/g) || []).length, 3);
  for (const s of [applySql, rollbackSql]) assert.doesNotMatch(s, /Bearer\s+[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{10,}|sb_secret_|channel_access_token/);
  assert.ok(rollbackSql.includes('drop function if exists public.escrow_handover_rentmgr_roster();'));
  const readme = fs.readFileSync(path.join(SQL_DIR, 'README.md'), 'utf8');
  assert.match(readme, /尚未套用/);
  assert.match(readme, /為倢核准/);
  assert.match(readme, /桃園市[\s\S]*無對應/);
});

test('1. 地區對應：台北／新北→雙北、臺中→台中、臺南→台南、高雄、嘉義市／縣→嘉義、桃園→無對應、空地址→null', { skip }, async () => {
  const cases = {
    '台北市中山區南京東路1號': '雙北', '新北市板橋區文化路一段1號': '雙北', ' 臺北市 大安區 1號': '雙北',
    '臺中市西屯區台灣大道三段1號': '台中', '台中市北區1號': '台中',
    '臺南市東區1號': '台南', '高雄市苓雅區1號': '高雄', '807高雄市三民區1號': '高雄',
    '嘉義市西區1號': '嘉義', '嘉義縣民雄鄉1號': '嘉義',
    '桃園市桃園區大興西路二段55號': '桃園市', '基隆市仁愛區1號': '基隆市', '屏東縣屏東市1號': '屏東縣',
    '': null, '   ': null, '處長丁|dai|A123': null, '中山路100號': null,
  };
  for (const [addr, want] of Object.entries(cases)) {
    assert.equal(await rpc('public.escrow_handover_rentmgr_region($1)', [addr]), want, addr);
  }
  assert.equal(await rpc('public.escrow_handover_rentmgr_city($1)', ['臺北縣板橋市1號']), '新北市');
  /* 一般角色不能直接呼叫輔助函式 */
  for (const fn of ['escrow_handover_rentmgr_city', 'escrow_handover_rentmgr_region', 'escrow_handover_rentmgr_roster']) {
    const r = (await q(`select has_function_privilege('anon', p.oid, 'execute') as a, has_function_privilege('authenticated', p.oid, 'execute') as b,
        has_function_privilege('service_role', p.oid, 'execute') as s from pg_proc p where p.proname = $1`, [fn]))[0];
    assert.deepEqual(r, { a: false, b: false, s: true }, fn);
  }
  /* 種子名單（rentmgr_org_chart 為 0 筆） */
  const roster = await q('select name, region from public.escrow_handover_rentmgr_roster() order by region, name');
  assert.equal(roster.length, 13);
  assert.ok(roster.some((r) => r.name === '張佐華' && r.region === '高雄'));
  assert.equal(roster.some((r) => r.name === '王一芹'), false);

  /* 端到端：桃園、dai、空地址 → 不通知租管師、列入無對應；pair caseKey 由第三段判斷 */
  await clearPush();
  const a = await ready('桃園市中壢區中正路100號');
  const b = await ready('', '處長丁|dai|D-001');
  const c = await ready('', '處長丁|pair|臺中市南屯區公益路二段1號');
  const r = await toCs('tok_huang', [a, b, c]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.rentmgrUnmatchedRegions, ['桃園市', '無法判斷縣市']);
  assert.deepEqual(r.rentmgrNotify.map((x) => x.name).sort(), ['謝岑宗', '逄旻絹'].sort());
  for (const x of r.rentmgrNotify) {
    assert.equal(x.region, '台中');
    assert.equal(x.count, 1);
    assert.equal(x.status, 'sent');
    assert.equal(x.messagePreview, RM_MSG(1, '台中', '黃怡婷', ['處長丁|pair|臺中市南屯區公益路二段1號']));
  }
  const p = await pushes();
  assert.equal(p.length, 3, '客服 1 則＋台中 2 位');
  assert.equal(p.filter((x) => /桃園/.test(x.msg) && /件（/.test(x.msg)).length, 0, '桃園不發租管師');
});

test('2＋6. 多區批次：雙北／台中／高雄各自只收自己地區地址；客服仍收原本那一則（內容不變）', { skip }, async () => {
  await clearPush();
  const list = [
    await ready('台北市中山區南京東路1號'),
    await ready('臺中市西屯區台灣大道三段1號'),
    await ready('高雄市苓雅區四維三路2號'),
    await ready('新北市板橋區文化路一段3號'),
    await ready('嘉義縣民雄鄉4號'),
  ];
  const r = await toCs('tok_huang', list);
  assert.equal(r.ok, true);
  assert.equal(r.count, 5);
  assert.equal(r.notifyStatus, 'sent');
  assert.equal(r.recipients, 2, '客服甲、客服乙（停用的客服丙不算）');
  const csMsg = CS_MSG(5, '黃怡婷', list.map((x) => x.address));
  assert.equal(r.messagePreview, csMsg);
  const p = await pushes();
  const cs = p.filter((x) => x.msg === csMsg);
  assert.equal(cs.length, 1, '客服 1 則');
  assert.deepEqual(uidsOf(cs[0]), [ID.cs1, ID.cs2].sort(), '客服對象沿用現行查詢（客服部啟用帳號＝客服甲、客服乙）');
  const rm = p.filter((x) => x.msg !== csMsg);
  /* 每位租管師一則、只有自己的 uid */
  const byUid = Object.fromEntries(rm.map((x) => [x.target, x.msg]));
  assert.equal(rm.length, Object.keys(byUid).length, '每位只一則');
  const N = ['台北市中山區南京東路1號', '新北市板橋區文化路一段3號'];
  assert.equal(byUid[ID.rm_lin], RM_MSG(2, '雙北', '黃怡婷', N));
  assert.equal(byUid[ID.rm_luo], RM_MSG(2, '雙北', '黃怡婷', N));
  assert.equal(byUid[ID.rm_xie], RM_MSG(1, '台中', '黃怡婷', ['臺中市西屯區台灣大道三段1號']));
  assert.equal(byUid[ID.rm_pang], RM_MSG(1, '台中', '黃怡婷', ['臺中市西屯區台灣大道三段1號']));
  for (const k of ['rm_li', 'rm_lxc', 'rm_cai', 'rm_zhang']) assert.equal(byUid[ID[k]], RM_MSG(1, '高雄', '黃怡婷', ['高雄市苓雅區四維三路2號']), k);
  assert.equal(byUid[ID.rm_liao], RM_MSG(1, '嘉義', '黃怡婷', ['嘉義縣民雄鄉4號']), '廖宜嫻＝廖宜嫺');
  assert.equal(rm.length, 9);
  for (const k of ['rm_lu', 'rm_lj', 'rm_zhuang', 'rm_wang']) assert.equal(byUid[ID[k]], undefined, '台南／王一芹沒有案件不發：' + k);
  assert.equal(r.rentmgrNotify.length, 9);
  assert.ok(r.rentmgrNotify.every((x) => x.status === 'sent' && x.error === ''));
  assert.deepEqual(r.rentmgrUnmatchedRegions, []);
  assert.equal(r.rentmgrError, '');
  /* 既有回傳欄位都還在 */
  for (const k of ['ok', 'count', 'items', 'notifyStatus', 'recipients', 'notifyError', 'testMode', 'messagePreview']) assert.ok(k in r, k);
  assert.ok(r.items.every((x) => x.transferredToCsAt && x.csNotifyStatus === 'sent'));
});

test('3. 同一租管師多筆合併一則；超過 5 筆只列前 5 筆並加「…等共 N 件」', { skip }, async () => {
  await clearPush();
  const list = [];
  for (let i = 1; i <= 7; i++) list.push(await ready('臺南市東區長榮路' + i + '號'));
  list.splice(3, 0, await ready('高雄市三民區建工路9號'));
  const r = await toCs('tok_jian', list);
  assert.equal(r.ok, true);
  const tn = list.filter((x) => x.address.startsWith('臺南')).map((x) => x.address);
  const want = RM_MSG(7, '台南', '簡為倢', tn.slice(0, 5), true);
  const p = await pushes();
  const lu = p.filter((x) => x.target === ID.rm_lu);
  assert.equal(lu.length, 1, '盧冠云只收 1 則');
  assert.equal(lu[0].msg, want);
  assert.match(lu[0].msg, /\n5\. 臺南市東區長榮路5號\n…等共 7 件$/);
  assert.doesNotMatch(lu[0].msg, /高雄|長榮路6號/);
  assert.equal(p.find((x) => x.target === ID.rm_lj).msg, want, '「林 杰」去空白後對到林杰');
  const tnNotify = r.rentmgrNotify.filter((x) => x.region === '台南');
  assert.deepEqual(tnNotify.map((x) => x.count), [7, 7]);
});

test('4＋5. 未綁 LINE（莊雨蓁）、停用帳號、非租賃管理部同名帳號、無帳號（呂佶霖）都不會收到；與客服重複（同一 LINE）不重複發', { skip }, async () => {
  /* 林凌宇另有客服部帳號、綁同一個 LINE → 視為已在客服收件人中 */
  await db.exec(`insert into public.toolbox_accounts (id, username, name, team) values ('${u(50)}', 'cs_lin', '林凌宇客服', '客服部');
    insert into public.line_bindings values ('${u(50)}', 'U_LIN');`);
  await clearPush();
  const list = [await ready('臺南市中西區民族路1號'), await ready('台中市北區2號'), await ready('台北市信義區3號')];
  const r = await toCs('tok_huang', list);
  assert.equal(r.ok, true);
  const p = await pushes();
  const targets = p.flatMap(uidsOf);
  assert.equal(targets.includes(ID.rm_zhuang), false, '莊雨蓁未綁 LINE');
  assert.equal(targets.includes(ID.x_xie), false, '業務部同名謝岑宗不收');
  assert.equal(targets.includes(ID.x_luo_old), false, '停用的同名羅偉融不收');
  assert.equal(targets.includes(ID.rm_wang), false, '王一芹無地區');
  assert.equal(p.filter((x) => x.target === ID.rm_xie).length, 1, '租賃管理部的謝岑宗收 1 則');
  assert.equal(p.filter((x) => x.target === ID.rm_luo).length, 1, '啟用的羅偉融收 1 則');
  /* 與客服重複：林凌宇只收客服那一則 */
  const cs = p.find((x) => x.msg === CS_MSG(3, '黃怡婷', list.map((x) => x.address)));
  assert.ok(uidsOf(cs).includes(u(50)));
  assert.equal(targets.filter((t) => t === ID.rm_lin).length, 0, '林凌宇不再另收租管師通知');
  const skipped = Object.fromEntries(r.rentmgrSkipped.map((x) => [x.name, x.reason]));
  assert.equal(skipped['莊雨蓁'], '尚未綁定 LINE');
  assert.equal(skipped['呂佶霖'], '查無租賃管理部啟用帳號');
  assert.equal(skipped['林凌宇'], '已在客服收件人中');
  assert.equal(r.rentmgrNotify.some((x) => ['莊雨蓁', '呂佶霖', '林凌宇', '王一芹'].includes(x.name)), false);
  /* 每個帳號只收一則 */
  const counts = {};
  for (const t of p.filter((x) => x !== cs).flatMap(uidsOf)) counts[t] = (counts[t] || 0) + 1;
  assert.ok(Object.values(counts).every((n) => n === 1));
  await db.exec(`delete from public.line_bindings where user_id = '${u(50)}'; delete from public.toolbox_accounts where id = '${u(50)}';`);
});

test('7. p_test=true：客服與租管師都完全不推播（_mock_push 沒有新增），但回傳預計名單與訊息預覽', { skip }, async () => {
  await clearPush();
  const list = [await ready('台北市中山區1號'), await ready('高雄市前鎮區2號'), await ready('桃園市中壢區3號')];
  const r = await toCs('tok_huang', list, true);
  assert.equal(r.ok, true);
  assert.equal(r.testMode, true);
  assert.equal(r.notifyStatus, 'test_mode');
  assert.equal((await pushes()).length, 0, '_mock_push 完全沒有新增');
  assert.ok(r.rentmgrNotify.length >= 6);
  assert.ok(r.rentmgrNotify.every((x) => x.status === 'test_mode'));
  assert.equal(r.rentmgrNotify.find((x) => x.name === '林凌宇').messagePreview, RM_MSG(1, '雙北', '黃怡婷', ['台北市中山區1號']));
  assert.deepEqual(r.rentmgrUnmatchedRegions, ['桃園市']);
  const row = (await q('select cs_notify_status from public.escrow_handover_checks where case_key = $1', [list[0].caseKey]))[0];
  assert.equal(row.cs_notify_status, 'test_mode');
});

test('租管師推播失敗不影響轉客服成功與客服通知結果', { skip }, async () => {
  await db.exec(`insert into public._mock_cfg values ('rm_boom', '1')`);
  await clearPush();
  const list = [await ready('台北市大同區1號')];
  const r = await toCs('tok_huang', list);
  assert.equal(r.ok, true);
  assert.equal(r.notifyStatus, 'sent');
  assert.equal(r.recipients, 2);
  assert.ok(r.rentmgrNotify.length === 2 && r.rentmgrNotify.every((x) => x.status === 'failed' && /rm boom/.test(x.error)));
  const row = (await q('select transferred_to_cs_at, cs_notify_status from public.escrow_handover_checks where case_key = $1', [list[0].caseKey]))[0];
  assert.ok(row.transferred_to_cs_at);
  assert.equal(row.cs_notify_status, 'sent');
  assert.equal((await pushes()).length, 1, '只有客服那則');
  await db.exec(`delete from public._mock_cfg where k = 'rm_boom'`);
  /* 名單計算本身出錯（rentmgr_org_chart 被拿掉）→ rentmgrError，轉客服照常 */
  await db.exec('alter table public.rentmgr_org_chart rename to rentmgr_org_chart_x');
  const r2 = await toCs('tok_huang', [await ready('台北市大同區2號')]);
  assert.equal(r2.ok, true);
  assert.equal(r2.notifyStatus, 'sent');
  assert.deepEqual(r2.rentmgrNotify, []);
  assert.match(r2.rentmgrError, /rentmgr_org_chart/);
  await db.exec('alter table public.rentmgr_org_chart_x rename to rentmgr_org_chart');
  /* 原本的拒絕行為不變 */
  const rej = await toCs('tok_huang', [{ caseKey: 'ghost', address: '台北市1號' }]);
  assert.deepEqual(rej.rejected, [{ caseKey: 'ghost', reason: '尚未轉管理員' }]);
  assert.equal((await toCs('tok_mgr', [list[0]])).error, '只有管理員可以轉客服');
});

test('8. 處長轉管理員仍只通知黃怡婷；transfer_admin 定義與權限未變；transfer_cs 權限與原本相同', { skip }, async () => {
  await clearPush();
  await db.query(`insert into public.escrow_handover_checks (case_key, manager, c_group, c_apply, c_arrears, c_subsidy300, c_no_complaint)
     values ('adm-1', '處長丁', true, true, true, true, true)`);
  const r = await toAdmin('tok_huang', [{ caseKey: 'adm-1', address: '台北市中山區1號' }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const p = await pushes();
  assert.equal(p.length, 1);
  assert.equal(p[0].kind, 'admin');
  assert.equal(p[0].target, '黃怡婷');
  const before = JSON.parse(liveSnap);
  const now = JSON.parse(await snapshot(['escrow_handover_transfer_admin', 'escrow_handover_is_admin']));
  assert.deepEqual(now, before.filter((x) => x.proname !== 'escrow_handover_transfer_cs'));
  const csAcl = JSON.parse(await snapshot(['escrow_handover_transfer_cs']))[0].acl;
  assert.equal(csAcl, before.find((x) => x.proname === 'escrow_handover_transfer_cs').acl);
});

test('9. rentmgr_org_chart 有資料時以資料庫為準（張佐華不在資料庫就不通知；離職／待補／從缺排除；city 台北算雙北）', { skip }, async () => {
  await db.query(`insert into public.rentmgr_org_chart (id, data) values (1, $1::jsonb)`, [JSON.stringify({
    groups: [
      { id: 'north', name: '北區', people: [
        { name: '林凌宇', city: '雙北', status: '在職' },
        { name: '羅偉融', city: '台北', status: '離職' },
        { name: '待補', city: '台中', status: '在職' },
        { name: '', city: '台中', status: '待補' },
        { name: '謝岑宗', city: '臺中', status: '在職' },
      ] },
      { id: 'south', name: '南區', people: [
        { name: '李仲弦', city: '高雄', status: '在職' },
        { name: '王一芹', city: '桃園', status: '在職' },
      ] },
    ],
  })]);
  const roster = await q('select name, region from public.escrow_handover_rentmgr_roster() order by name');
  assert.deepEqual(roster.map((x) => x.name + ':' + x.region).sort(), ['李仲弦:高雄', '林凌宇:雙北', '謝岑宗:台中', '王一芹:桃園市'].sort());
  await clearPush();
  const list = [await ready('高雄市鳳山區1號'), await ready('台北市文山區2號'), await ready('臺中市大里區3號')];
  const r = await toCs('tok_huang', list, true);
  assert.deepEqual(r.rentmgrNotify.map((x) => x.name).sort(), ['李仲玹', '林凌宇', '謝岑宗'].sort(), '張佐華／李效誠／蔡佩珊／羅偉融／逄旻絹都不在資料庫 → 不通知');
  assert.equal((await pushes()).length, 0);
  /* groups 空陣列 → 視為沒資料，改用種子 */
  await db.exec(`update public.rentmgr_org_chart set data = '{"groups":[]}'::jsonb`);
  assert.equal((await q('select * from public.escrow_handover_rentmgr_roster()')).length, 13);
  await db.exec('delete from public.rentmgr_org_chart');
});

test('10. rollback 後 transfer_cs 定義、權限與線上現有定義一致，新增輔助函式已刪除；可重跑、可再套用', { skip }, async () => {
  await db.exec(rollbackSql);
  await db.exec(rollbackSql);
  assert.equal(await snapshot(['escrow_handover_transfer_cs', 'escrow_handover_transfer_admin', 'escrow_handover_is_admin']), liveSnap);
  const def = (await q(`select pg_get_functiondef('public.escrow_handover_transfer_cs(text,jsonb,boolean)'::regprocedure) as d`))[0].d;
  assert.equal(def.trim(), live.escrow_handover_transfer_cs, '與 live-defs.sql 逐字一致');
  assert.ok(rollbackSql.includes(live.escrow_handover_transfer_cs), 'rollback.sql 內含逐字的線上定義');
  const left = await q(`select proname from pg_proc where proname like 'escrow_handover_rentmgr%'`);
  assert.deepEqual(left, []);
  await clearPush();
  const r = await toCs('tok_huang', [await ready('台北市中正區1號')]);
  assert.equal(r.ok, true);
  assert.equal('rentmgrNotify' in r, false);
  assert.equal((await pushes()).length, 1, '還原後只通知客服');
  await db.exec(applySql);
  await db.exec(rollbackSql);
  assert.equal(await snapshot(['escrow_handover_transfer_cs', 'escrow_handover_transfer_admin', 'escrow_handover_is_admin']), liveSnap);
});

/* ---------- 11. 前端 ---------- */
function stagesSource() {
  const i = JS.indexOf('var STAGES = {');
  return JS.slice(i, JS.indexOf('\n    };', i) + 7);
}
test('11a. 轉客服確認文字（單筆／批次）提到客服與該地區租管師；測試站提示；按鈕 title 同步', () => {
  const ctx = { canTransferAdmin() {}, canTransferCs() {}, ADMIN_NOTIFY_NAME: '黃怡婷' };
  vm.runInNewContext(stagesSource().replace('var STAGES', 'this.STAGES'), ctx);
  const S = ctx.STAGES;
  assert.equal(S.cs.ask1({ address: '台北市1號' }), '確定要將「台北市1號」轉給客服嗎？\n會發送 LINE 通知客服與該地區租管師。');
  assert.match(S.cs.askN(3), /^確定要將勾選的 3 件案件轉給客服嗎？\n會合併發送一則 LINE 通知給客服，並發送 LINE 通知該地區租管師/);
  assert.equal(S.cs.test, '\n（測試站：只記錄狀態，不會發送 LINE 給客服與租管師）');
  /* 轉管理員文字完全不變 */
  assert.equal(S.admin.ask1({ address: 'A' }), '確定要將「A」轉交管理員（黃怡婷）嗎？\n會發送一則 LINE 通知管理員。');
  assert.equal(S.admin.askN(2), '確定要將勾選的 2 件案件轉交管理員（黃怡婷）嗎？\n會合併發送一則 LINE 通知給管理員。');
  assert.equal(S.admin.test, '\n（測試站：只記錄狀態，不會發送 LINE 給管理員）');
  assert.ok(JS.includes("件一次轉交管理員（合併發一則 LINE 通知' + ADMIN_NOTIFY_NAME + '）'"));
  assert.ok(JS.includes("title=\"展開區檢核已全數完成：點一下轉交管理員（' + ADMIN_NOTIFY_NAME + '）並 LINE 通知\""));
  assert.ok(JS.includes('件一次轉給客服（合併發一則 LINE 通知客服，並通知該地區租管師）'));
  assert.ok(JS.includes('title="處長已轉交管理員：確認無誤後點一下轉給客服，並 LINE 通知客服與該地區租管師"'));
});

test('11b. 非正式站 p_test 仍為 true；送出的 cases 含 address', () => {
  assert.ok(JS.includes("var PROD_HOST = 'toolbox.skyfunsystem.com';"));
  assert.ok(JS.includes('var test = !isProdHost();'));
  assert.ok(JS.includes('p_cases: cases, p_test: test'));
  assert.ok(JS.includes("return { caseKey: c.caseKey, address: c.address || '' };"));
  const m = JS.match(/function isProdHost\(\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(m, 'isProdHost 存在');
  for (const [host, want] of [['toolbox.skyfunsystem.com', true], ['preview.pages.dev', false], ['localhost', false]]) {
    const ctx = { PROD_HOST: 'toolbox.skyfunsystem.com', global: { location: { hostname: host } }, location: { hostname: host }, window: { location: { hostname: host } } };
    vm.runInNewContext(m[0] + '; this.r = isProdHost();', ctx);
    assert.equal(ctx.r, want, host);
  }
});

test('11c. 成功訊息：有 rentmgrNotify 才補租管師結果；沒有該欄位維持原本顯示', () => {
  const pick = (name) => {
    const i = JS.indexOf('function ' + name + '(');
    let depth = 0;
    for (let j = JS.indexOf('{', i); j < JS.length; j++) {
      if (JS[j] === '{') depth++;
      else if (JS[j] === '}' && --depth === 0) return JS.slice(i, j + 1);
    }
    throw new Error(name);
  };
  const ctx = {};
  vm.runInNewContext(pick('notifyLabel') + '\n' + pick('rentmgrNotifyText') + '; this.f = rentmgrNotifyText; this.n = notifyLabel;', ctx);
  assert.equal(ctx.f({ ok: true, notifyStatus: 'sent' }), '', '資料庫未套用：不加字');
  assert.equal(ctx.f({ rentmgrNotify: [{ name: '林凌宇', region: '雙北', status: 'sent' }, { name: '謝岑宗', region: '台中', status: 'test_mode' }], rentmgrUnmatchedRegions: ['桃園市'] }),
    '；租管師：林凌宇［雙北］ LINE 已通知、謝岑宗［台中］ 測試模式未發送；無對應租管師地區：桃園市');
  assert.equal(ctx.f({ rentmgrNotify: [], rentmgrUnmatchedRegions: [] }), '；租管師：無需通知');
  assert.equal(ctx.n('not_bound', '', 'admin'), '管理員尚未綁定 LINE');
  assert.equal(ctx.n('not_bound', '', 'cs'), '客服尚未綁定 LINE');
  assert.ok(JS.includes("notifyLabel(r.notifyStatus, r.notifyError, stage) + rentmgrNotifyText(r) + '）'"));
});

test('11d. index.html：biz-escrow-handover.js 快取版本號 20261228-t246；操作說明第 4 張卡同步提到租管師', () => {
  assert.ok(HTML.includes('js/biz-escrow-handover.js?v=20261228-t246"'));
  assert.equal(HTML.includes('biz-escrow-handover.js?v=20261223-rel1223b-t218'), false);
  assert.match(HTML, /狀態變「已轉客服」，合併發一則 LINE 通知客服，並依案件地址 LINE 通知該地區租管師/);
  assert.match(HTML, /確認後狀態變「已轉管理員」，合併發一則 LINE 通知管理員（黃怡婷）。<\/p>/, '轉管理員說明不變');
});
