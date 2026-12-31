/* T-256b（處長 為倢 2026-12-29 15:15–15:16）：行政專區開給客服 9 人（個人名單，整區開放「進入與瀏覽」）
 * 客服部 8 人：呂佩臻、唐郁琳、游舒涵、蔡佳穎、賴言甫、陳怡均、李曉晶、陳思蓓；客滿部：陳品蓁。
 * - 9 人 canEnterAdminZone 為 true；一般業務、未列入的客服／客滿為 false；原本有權限的人不受影響；工讀生維持原規則
 * - 前端（js/toolbox-auth.js）與後端（Worker、Pages Function、SQL 草稿）名單／規則一致
 * - 行政專區內只靠「進得了專區」就能寫入的功能，對新放行者（行政專區瀏覽者）一律擋下；限定名單的功能不擴大
 * - 陳思蓓、陳品蓁 仍不能進財會專區
 * node --test test/t256b-cs-admin-zone.test.mjs   （JSDOM_PATH 指定 jsdom；沒有 jsdom 時 DOM 測試略過） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(path.join(WT, f), 'utf8');
const AUTH = read('js/toolbox-auth.js');
const INDEX = read('index.html');
const CD = read('js/complaint-desk.js');
const PETITION = read('js/petition.js');
const GV = read('js/guild-visit.js');
const FIX = read('js/subsidy-fix-status.js');
const SN = read('js/subsidy-notices.js');
const SEARCH = read('js/home-search.js');
const SHORTCUTS = read('js/home-shortcuts.js');
const PAGES_FN = read('functions/api/subsidy-notices.js');
const WORKER_SRC = read('workers/skyfun-toolbox-api/src/subsidy-notices.js');
const worker = await import(pathToFileURL(path.join(WT, 'workers/skyfun-toolbox-api/src/subsidy-notices.js')).href);
const workerIndex = await import(pathToFileURL(path.join(WT, 'workers/skyfun-toolbox-api/src/index.js')).href);

let JSDOM = null;
for (const p of [process.env.JSDOM_PATH, 'jsdom', '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom']) {
  if (!p) continue;
  try { ({ JSDOM } = require(p)); break; } catch (_) { JSDOM = null; }
}

/* ---------- 實際執行 js/toolbox-auth.js 的權限函式＋RPC 攔截 ---------- */
const SLICE_START = AUTH.indexOf('  /** 全區開通：');
const SLICE_END = AUTH.indexOf('  function applySupabaseSession(');
const GUARD_START = AUTH.indexOf('  /** T-256：財會唯讀使用者只能呼叫唯讀 RPC');
const GUARD_END = AUTH.indexOf('  async function rpc(name, args) {');
assert.ok(SLICE_START > 0 && SLICE_END > SLICE_START, '找得到權限函式區段');
assert.ok(GUARD_START > 0 && GUARD_END > GUARD_START, '找得到 RPC 攔截區段');
const FNS = ['canEnterAdminZone', 'isAdminZoneViewOnly', 'canEditAdminZoneTools', 'canEnterBizSupervisor', 'canEnterFinanceHr',
  'canEnterFinanceZone', 'isFinanceCsReadonly', 'isFinanceZoneDenied', 'canEnterCustomerServiceZone', 'isCustomerServiceToolUser',
  'isCustomerServiceDept', 'canEnterLegalZone', 'canEnterRentmanagerZone', 'canViewAllScores', 'canEditScores',
  'hasFullToolboxAccess', 'hasZonesExceptGmBizSupAccess', 'syncAdminZoneEntry', 'assertFinCsReadonlyRpc', 'assertAdminZoneViewOnlyRpc'];
const factory = new Function('window', 'document',
  'let session = null;\nconst $ = (id) => document.getElementById(id);\n' +
  AUTH.slice(GUARD_START, GUARD_END) + AUTH.slice(SLICE_START, SLICE_END) +
  '\nreturn { setSession(s) { session = s; }, ' + FNS.join(', ') + ' };');
const NODOM = { getElementById() { return null; }, querySelectorAll() { return []; }, documentElement: { classList: { toggle() {} } } };
function authFor(user, win, docu) {
  const f = factory(win || {}, docu || NODOM);
  f.setSession(user ? { user: Object.assign({ id: 'U-' + user.name }, user), supabaseUser: user, supabaseToken: 'tok-' + user.name } : null);
  return f;
}
const asUser = (u) => authFor(u);

/** T-256b 之前的行政專區規則（基準 907b333 js/toolbox-auth.js canEnterAdminZone 原文改寫成純函式），用來確認原本的人不受影響 */
function legacyAdminZone(u) {
  const name = String(u.name || '').trim();
  const team = String(u.team || '').trim();
  const title = String(u.jobTitle || u.job_title || '').trim();
  if (['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳'].includes(name)) return true;
  if (name === '賴言甫') return true;
  if (name === '曹心彤') return true;
  if (title === '工讀生') return false;
  if (team === '行政管理部' || team === '總經理室') return true;
  if (['營業處經理', '處經理', '儲備處經理', '儲備營業處經理'].includes(title)) return true;
  if (['趙韋竣', '陳佩嬋', '陳志誠'].includes(name)) return true;
  if (title === '營業區協理' || title === '區協理') return true;
  return title.indexOf('行政') >= 0;
}

const CS9_NAMES = ['呂佩臻', '唐郁琳', '游舒涵', '蔡佳穎', '賴言甫', '陳怡均', '李曉晶', '陳思蓓', '陳品蓁'];
const CS9 = CS9_NAMES.map((name) => ({ name, team: name === '陳品蓁' ? '客滿部' : '客服部', jobTitle: name === '賴言甫' ? '副理' : '' }));
const NEW8 = CS9.filter((u) => u.name !== '賴言甫');
const LAI = CS9.find((u) => u.name === '賴言甫');

const OUTSIDERS = [
  { name: '某客服', team: '客服部', jobTitle: '客服專員' },
  { name: '某客服主任', team: '客服部', jobTitle: '主任' },
  { name: '某客滿', team: '客滿部', jobTitle: '專員' },
  { name: '陳品臻', team: '客滿部', jobTitle: '專員' }, // 錯字不算
  { name: '某業務', team: '北一處', jobTitle: '業務' },
  { name: '某高專', team: '中二處', jobTitle: '高專' },
  { name: '某財會', team: '財務部', jobTitle: '會計' },
  { name: '某租管', team: '租賃管理部', jobTitle: '租管師' }
];
const ORIGINAL = [
  { name: '曹心彤', team: '北一處', jobTitle: '業務' },
  LAI,
  { name: '簡為倢', team: '總經理室', jobTitle: '處長' },
  { name: '邱奕棋', team: '行政管理部', jobTitle: '協理' },
  { name: '黃怡婷', team: '行政管理部', jobTitle: '經理' },
  { name: '陳柏勳', team: '總經理室', jobTitle: '' },
  { name: '某行政', team: '行政管理部', jobTitle: '行政專員' },
  { name: '某行政組長', team: '行政管理部', jobTitle: '行政專員組長' },
  { name: '某內勤行政', team: '北二處', jobTitle: '行政助理' },
  { name: '某總經理室', team: '總經理室', jobTitle: '特助' },
  { name: '某處長', team: '北一處', jobTitle: '營業處經理' },
  { name: '某處經理', team: '中一處', jobTitle: '處經理' },
  { name: '某儲備', team: '南一處', jobTitle: '儲備處經理' },
  { name: '某儲備營', team: '高一處', jobTitle: '儲備營業處經理' },
  { name: '某區協理', team: '北一處', jobTitle: '區協理' },
  { name: '某營業區協理', team: '中一處', jobTitle: '營業區協理' },
  { name: '趙韋竣', team: '高一處', jobTitle: '' },
  { name: '陳佩嬋', team: '南一處', jobTitle: '儲備處經理' }
];
const PART_TIMERS = [
  { name: '某行政工讀', team: '行政管理部', jobTitle: '工讀生' },
  { name: '某總經理室工讀', team: '總經理室', jobTitle: '工讀生' },
  { name: '趙韋竣', team: '高一處', jobTitle: '工讀生' },
  { name: '某客服工讀', team: '客服部', jobTitle: '工讀生' }
];
const MATRIX = [...CS9, ...OUTSIDERS, ...ORIGINAL, ...PART_TIMERS,
  { name: '唐郁琳', team: '客服部', jobTitle: '客服專員' }, { name: ' 陳思蓓 ', team: '客服部', jobTitle: '' }];

/* ---------- 1) 進入權限 ---------- */
test('客服 9 人：canEnterAdminZone 為 true（名單內 8 位客服部＋客滿部 陳品蓁）', () => {
  for (const u of CS9) assert.equal(asUser(u).canEnterAdminZone(), true, u.name);
  assert.equal(asUser({ name: '唐郁琳', team: '客服部', jobTitle: '客服專員' }).canEnterAdminZone(), true, '職稱不影響');
  assert.equal(asUser({ name: ' 陳思蓓 ', team: '客服部' }).canEnterAdminZone(), true, '前後空白');
  /* 是個人名單：換部門也照姓名放行（不是看客服部） */
  assert.equal(asUser({ name: '陳品蓁', team: '客滿部', jobTitle: '專員' }).canEnterAdminZone(), true);
});

test('一般業務、未列入名單的客服部／客滿部、錯字「陳品臻」：canEnterAdminZone 為 false（沒有開整個部門）', () => {
  for (const u of OUTSIDERS) {
    const f = asUser(u);
    assert.equal(f.canEnterAdminZone(), false, u.name);
    assert.equal(f.isAdminZoneViewOnly(), false, u.name);
  }
  assert.equal(asUser(null).canEnterAdminZone(), false, '未登入');
  assert.equal(asUser(null).isAdminZoneViewOnly(), false, '未登入');
});

test('原本有權限的人（曹心彤、賴言甫、全權限、行政管理部、行政職稱、總經理室、處經理、區協理、比照名單）不受影響、不是瀏覽者', () => {
  for (const u of ORIGINAL) {
    const f = asUser(u);
    assert.equal(legacyAdminZone(u), true, u.name + ' 原本就可進');
    assert.equal(f.canEnterAdminZone(), true, u.name);
    assert.equal(f.canEditAdminZoneTools(), true, u.name + ' 寫入照舊');
    assert.equal(f.isAdminZoneViewOnly(), false, u.name + ' 不是瀏覽者');
  }
});

test('工讀生維持原規則（行政管理部／總經理室／比照名單的工讀生仍不可進；客服部工讀生不在名單也不可進）', () => {
  for (const u of PART_TIMERS) {
    assert.equal(asUser(u).canEnterAdminZone(), false, u.name + '（' + u.team + '）');
    assert.equal(legacyAdminZone(u), false);
  }
});

test('整份矩陣：canEnterAdminZone ＝ 原規則 ∪ 9 人名單；canEditAdminZoneTools ＝ 原規則；瀏覽者 ＝ 只因名單才進得來', () => {
  for (const u of MATRIX) {
    const f = asUser(u);
    const inList = CS9_NAMES.includes(String(u.name).trim());
    assert.equal(f.canEnterAdminZone(), legacyAdminZone(u) || inList, u.name);
    assert.equal(f.canEditAdminZoneTools(), legacyAdminZone(u), u.name);
    assert.equal(f.isAdminZoneViewOnly(), !legacyAdminZone(u) && inList, u.name);
  }
  for (const u of NEW8) assert.equal(asUser(u).isAdminZoneViewOnly(), true, u.name + ' 是瀏覽者');
  assert.equal(asUser(LAI).isAdminZoneViewOnly(), false, '賴言甫原本就可進，不是瀏覽者');
});

test('其他專區不因此放寬：9 人的業務主管、人資、法務、租管師、會議計分權限與 T-256b 之前相同', () => {
  for (const u of NEW8) {
    const f = asUser(u);
    assert.equal(f.canEnterBizSupervisor(), false, u.name + ' 業務主管');
    assert.equal(f.canEnterFinanceHr(), false, u.name + ' 人資');
    assert.equal(f.canEnterLegalZone(), false, u.name + ' 法務');
    assert.equal(f.canEnterRentmanagerZone(), false, u.name + ' 租管師');
    assert.equal(f.canViewAllScores(), false, u.name + ' 會議計分看全部');
    assert.equal(f.canEditScores(), false, u.name + ' 會議計分輸入');
    assert.equal(f.hasFullToolboxAccess(), false);
    assert.equal(f.hasZonesExceptGmBizSupAccess(), false);
    assert.equal(f.canEnterCustomerServiceZone(), true, u.name + ' 客服專區照舊');
    assert.equal(f.isCustomerServiceToolUser(), true, u.name + ' 客服工具照舊');
  }
  const lai = asUser(LAI);
  assert.equal(lai.canEnterBizSupervisor(), false, '賴言甫業務主管專區照舊不可進');
  assert.equal(lai.canEnterFinanceHr(), true, '賴言甫人資照舊');
});

test('陳思蓓、陳品蓁 仍不能進財會專區（任何 fin_report_* 不送出）；其他 6 位客服部仍為財會唯讀', () => {
  for (const name of ['陳思蓓', '陳品蓁']) {
    const f = asUser(CS9.find((u) => u.name === name));
    assert.equal(f.canEnterFinanceZone(), false, name);
    assert.equal(f.isFinanceCsReadonly(), false, name);
    assert.equal(f.isFinanceZoneDenied(), true, name);
    assert.throws(() => f.assertFinCsReadonlyRpc('fin_report_cs_readonly'), (e) => e.code === 'FIN_ZONE_DENIED');
  }
  for (const u of NEW8.filter((x) => x.name !== '陳思蓓' && x.name !== '陳品蓁')) {
    const f = asUser(u);
    assert.equal(f.canEnterFinanceZone(), true, u.name);
    assert.equal(f.isFinanceCsReadonly(), true, u.name + ' 財會唯讀照舊');
  }
  assert.match(AUTH, /const FINANCE_ZONE_DENY_NAMES = new Set\(\['陳思蓓', '陳品蓁'\]\);/);
  assert.match(AUTH, /const CS_ZONE_EXTRA_NAMES = new Set\(\['陳品蓁'\]\);/);
});

test('陳品蓁 規則註解改為「行政專區由 T-256b 開放」，不再寫「不放行政專區」', () => {
  const block = AUTH.slice(AUTH.indexOf('T-256（處長 為倢 2026-12-29）：客服專區個人放行名單'), AUTH.indexOf('const CS_ZONE_EXTRA_NAMES'));
  assert.ok(!/不放行政專區/.test(block), '舊註解已改');
  assert.match(block, /T-256b/);
  assert.match(block, /財會專區（FINANCE_ZONE_DENY_NAMES）/);
});

/* ---------- 2) 前後端一致 ---------- */
const listOf = (src, re) => {
  const m = src.match(re);
  assert.ok(m, '找得到名單 ' + re);
  return m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean).sort();
};
test('名單一致：toolbox-auth.js、Worker、Pages Function、SQL 草稿的客服 9 人完全相同', () => {
  const want = CS9_NAMES.slice().sort();
  assert.deepEqual(listOf(AUTH, /const ADMIN_ZONE_CS_VIEW_NAMES = new Set\(\[([^\]]+)\]\)/), want, 'toolbox-auth.js');
  assert.deepEqual(listOf(WORKER_SRC, /const ADMIN_ZONE_CS_VIEW_NAMES = \[([^\]]+)\]/), want, 'Worker');
  assert.deepEqual(listOf(PAGES_FN, /const ADMIN_ZONE_CS_VIEW_NAMES = \[([^\]]+)\]/), want, 'Pages Function');
  const sqlPath = path.join(WT, '..', 'sql', 't256b-admin-weekly-meeting-viewer-cs9-apply.sql');
  if (fs.existsSync(sqlPath)) {
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.deepEqual(listOf(sql, /a\.username\)\) in \(('呂佩臻'[^)]+)\)/), want, 'SQL 草稿');
  }
  /* 原個人白名單不動 */
  assert.match(AUTH, /const ADMIN_ZONE_EXTRA_NAMES = \['曹心彤'\];/);
  for (const s of [WORKER_SRC, PAGES_FN]) assert.match(s, /const ADMIN_ZONE_EXTRA_NAMES = \['曹心彤'\];/);
});

test('規則一致：Worker canEnterAdminZone／canEditAdminZoneTools 與前端逐筆相同；Pages Function 程式碼與 Worker 相同', () => {
  for (const u of MATRIX) {
    const f = asUser(u);
    assert.equal(worker.canEnterAdminZone(u), f.canEnterAdminZone(), 'Worker 進入 ' + u.name);
    assert.equal(worker.canEditAdminZoneTools(u), f.canEditAdminZoneTools(), 'Worker 寫入 ' + u.name);
  }
  assert.equal(workerIndex.canEnterAdminZone, worker.canEnterAdminZone, 'index.js 匯出同一支');
  const fnOf = (s, n) => s.match(new RegExp('export function ' + n + '\\(user\\) \\{[\\s\\S]*?\\n\\}'))[0];
  for (const n of ['canEnterAdminZone', 'canEditAdminZoneTools']) assert.equal(fnOf(PAGES_FN, n), fnOf(WORKER_SRC, n), n);
});

test('Worker GET /api/subsidy-notices：9 人可讀（200），名單外客服 403；仍只接受 GET', async () => {
  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon-test' };
  const call = (user) => worker.handle(new Request('https://x/api/subsidy-notices?sample=1', { headers: { Authorization: 'Bearer tok' } }), env, {
    authFetch: async () => new Response(JSON.stringify({ ok: true, user: Object.assign({ id: 'u1' }, user) }), { status: 200 })
  });
  for (const u of CS9) assert.equal((await call(u)).status, 200, u.name);
  assert.equal((await call({ name: '某客服', team: '客服部' })).status, 403);
  assert.equal((await call({ name: '某業務', team: '北一處', jobTitle: '業務' })).status, 403);
  const put = await worker.handle(new Request('https://x/api/subsidy-notices', { method: 'PUT', headers: { Authorization: 'Bearer tok' } }), env, {});
  assert.equal(put.status, 405);
});

/* ---------- 3) 寫入不擴大 ---------- */
const WRITE_RPCS = ['admin_points_opinion_save', 'admin_points_opinion_update', 'admin_points_opinion_delete', 'admin_points_opinion_fix',
  'admin_points_lease_check', 'admin_points_lease_due_set', 'admin_points_roster_progress_set', 'admin_points_staff_set_project',
  'admin_points_spot_draw_save', 'admin_points_spot_check', 'admin_points_spot_log_ingest', 'admin_points_spot_log_mark',
  'admin_lvr_audit_save', 'admin_lvr_audit_delete', 'admin_lvr_audit_notify_resend', 'admin_lvr_audit_prepare_upload',
  'admin_lvr_audit_prepare_fixed_upload', 'admin_lvr_audit_prepare_checklist_upload', 'admin_lvr_audit_confirm_fixed', 'admin_lvr_audit_confirm_fixed_v2',
  'admin_calendar_save', 'admin_calendar_delete', 'admin_calendar_override_save', 'admin_calendar_override_reset',
  'object_cancel_submit', 'object_cancel_decide', 'tele_compare_upsert_batch', 'tele_compare_update_track',
  'admin_qa_ask', 'admin_qa_answer', 'admin_qa_edit_question', 'admin_qa_edit_answer'];
const READ_RPCS = ['admin_points_view', 'admin_points_kpi_opinions_view', 'admin_points_lease_checks', 'admin_points_opinion_open',
  'admin_calendar_list', 'object_cancel_list', 'tele_compare_list', 'admin_qa_list', 'admin_qa_get', 'admin_org_get',
  'admin_weekly_meeting_list', 'asb_list', 'guild_visit_init', 'toolbox_handover_case_list'];
/* 客服原本就有的功能（客訴處理、客服計分表、首頁抽查通知已讀、LINE 綁定）不能被擋 */
const CS_OWN_RPCS = ['complaint_desk_save', 'complaint_desk_list', 'complaint_desk_prepare_upload', 'csb_list',
  'admin_points_spot_notice_read', 'admin_points_spot_notices', 'line_bind_code', 'line_my_binding', 'toolbox_notice_ack_set'];

test('RPC 攔截：8 位新放行者（瀏覽者）呼叫行政專區寫入 RPC 一律 ADMIN_ZONE_VIEW_ONLY；讀取與客服原本功能不受影響', () => {
  for (const u of NEW8) {
    const f = asUser(u);
    for (const n of WRITE_RPCS) assert.throws(() => f.assertAdminZoneViewOnlyRpc(n), (e) => e.code === 'ADMIN_ZONE_VIEW_ONLY', u.name + ' ' + n);
    for (const n of [...READ_RPCS, ...CS_OWN_RPCS]) assert.doesNotThrow(() => f.assertAdminZoneViewOnlyRpc(n), u.name + ' ' + n);
  }
});

test('RPC 攔截：原本有行政專區權限的人（含賴言甫、曹心彤）與其他人不受影響', () => {
  for (const u of [...ORIGINAL, ...OUTSIDERS, ...PART_TIMERS]) {
    const f = asUser(u);
    for (const n of WRITE_RPCS) assert.doesNotThrow(() => f.assertAdminZoneViewOnlyRpc(n), u.name + ' ' + n);
  }
  assert.doesNotThrow(() => asUser(null).assertAdminZoneViewOnlyRpc('admin_calendar_save'), '未登入不在這裡擋（伺服器回請先登入）');
});

test('skyfunAuth.rpc 先做財會攔截、再做行政專區瀏覽攔截；skyfunAuth 匯出 isAdminZoneViewOnly／canEditAdminZoneTools', () => {
  const rpcSrc = AUTH.slice(GUARD_END, GUARD_END + 200);
  assert.match(rpcSrc, /async function rpc\(name, args\) \{\n    assertFinCsReadonlyRpc\(name\);\n    assertAdminZoneViewOnlyRpc\(name\);/);
  assert.match(AUTH, /canEnterAdminZone,\n    isAdminZoneViewOnly,\n    canEditAdminZoneTools,/);
  /* 有伺服器名單／角色的功能不放進攔截清單（照伺服器原規則，不額外縮減原本有權限者） */
  const list = AUTH.slice(AUTH.indexOf('const ADMIN_ZONE_WRITE_RPCS'), AUTH.indexOf('function assertAdminZoneViewOnlyRpc'));
  for (const n of ['complaint_desk_', 'admin_org_', 'asb_', 'guild_visit_', 'admin_weekly_meeting_', 'toolbox_handover_', 'fin_report_', 'csb_']) {
    assert.ok(!list.includes("'" + n), n + ' 不在攔截清單');
  }
});

test('客訴處理：9 人的角色（行政／主管）、回覆公會權限與 T-256b 之前相同（不因能進行政專區而改變）', () => {
  const src = CD.slice(CD.indexOf('  function isCsDept() {'), CD.indexOf('  function fileExtOf('))
    + CD.slice(CD.indexOf('  var FULL_ACCESS = ['), CD.indexOf('  /* 接手通知：'));
  const mk = (auth) => new Function('global', 'OD', 'authReady', src + '\nreturn { rolesFor, canGuildReply };')(
    { skyfunAuth: auth }, { head: () => '', teamMatches: () => false }, () => true);
  const item = { supervisor: '某處長', office: '北一處' };
  for (const u of CS9) {
    const now = asUser(u);
    const before = Object.assign({}, now, { canEnterAdminZone: () => legacyAdminZone(u), getUser: () => u });
    const after = Object.assign({}, now, { getUser: () => u });
    assert.deepEqual(mk(after).rolesFor(item), mk(before).rolesFor(item), u.name + ' 角色不變');
    assert.equal(mk(after).canGuildReply(), mk(before).canGuildReply(), u.name + ' 回覆公會不變');
  }
  /* 「送出正式回覆」：負責主管才看得到；9 人不會因能進行政專區被當成主管 */
  for (const u of NEW8) assert.equal(mk(Object.assign({}, asUser(u), { getUser: () => u })).rolesFor(item).supervisor, false, u.name);
});

test('客訴 LINE 通知（送出客訴通知）SQL 仍只限行政／業務主管：草稿與既有 SQL 不含 9 人名單', () => {
  for (const f of ['supabase/pending-complaint-desk-guild-reply/apply.sql', 'supabase/pending-complaint-desk-line/apply.sql',
    'supabase/admin-org-editors.sql', 'supabase/admin-calendar-editors.sql', 'supabase/petitions.sql']) {
    const s = read(f);
    for (const n of CS9_NAMES.filter((x) => x !== '賴言甫')) assert.ok(!s.includes(n), f + ' 不含 ' + n);
  }
});

test('組織圖修改、星鴻註銷物件審核：仍只看伺服器名單／固定帳號（前端不看 canEnterAdminZone）', () => {
  const org = read('js/admin-org.js');
  assert.ok(!/canEnterAdminZone|isAdminZoneViewOnly/.test(org), 'admin-org.js 不依賴行政專區權限');
  assert.match(org, /view\.canEdit = !!res\.canEdit;/, '組織圖編輯權來自伺服器 admin_org_get');
  const acf = read('js/admin-cancel-form.js');
  assert.match(acf, /const DECIDE_DENIED_MSG = '只有邱奕棋、黃怡婷、簡為倢可以審核解編';/);
  assert.ok(!/canEnterAdminZone/.test(acf));
});

test('簽呈：瀏覽者不能寫新簽呈送出（前端不呼叫 Edge Function）；查看、簽核、退回照伺服器指定簽核人', async () => {
  const src = PETITION.slice(PETITION.indexOf('    /* T-256b：行政專區瀏覽者（客服 9 人）可以看簽呈頁'), PETITION.indexOf('    /* ---------- 檔案處理'));
  const run = async (user, body) => {
    const calls = [];
    const win = { skyfunAuth: asUser(user), SKYFUN_SUPABASE: { url: 'https://example.supabase.co', anonKey: 'anon-test' } };
    const fetchStub = async (url, init) => { calls.push(init.body); return { status: 200, json: async () => ({ ok: true }) }; };
    const fn = new Function('window', 'fetch', 'FormData', src + '\nreturn fn;')(win, fetchStub, FormData);
    let err = null;
    try { await fn(body); } catch (e) { err = e; }
    return { calls, err };
  };
  const form = new FormData(); form.append('action', 'submit');
  for (const u of NEW8) {
    const r1 = await run(u, form);
    assert.ok(r1.err && /不能寫新簽呈/.test(r1.err.message), u.name + ' submit 被擋');
    assert.equal(r1.calls.length, 0, '沒有送出請求');
    const r2 = await run(u, { action: 'list', token: 't' });
    assert.equal(r2.err, null); assert.equal(r2.calls.length, 1, u.name + ' 可讀清單');
    const r3 = await run(u, { action: 'approve', token: 't' });
    assert.equal(r3.calls.length, 1, '簽核由伺服器判斷是否為指定簽核人（前端不放寬也不另擋）');
  }
  for (const u of [LAI, { name: '某行政', team: '行政管理部', jobTitle: '行政專員' }]) {
    const r = await run(u, form);
    assert.equal(r.err, null); assert.equal(r.calls.length, 1, u.name + ' 照舊可送');
  }
  assert.match(PETITION, /if \(viewOnly\(\)\) \{ window\.alert\(VIEW_ONLY_MSG\); return; \}/, '「寫新簽呈」按鈕擋下');
});

test('公會實地訪查（預覽模式）：瀏覽者沒有任何操作角色；原本的人照舊全角色', () => {
  const src = GV.slice(GV.indexOf('  /* T-256b：行政專區瀏覽者（客服 9 人）在預覽模式也只能看'), GV.indexOf('  function previewLog('));
  const mk = (user) => new Function('global', 'currentUser', 'str', src + '\nreturn previewActor();')(
    { skyfunAuth: asUser(user) }, () => user, (v) => String(v == null ? '' : v).trim());
  for (const u of NEW8) {
    const a = mk(u);
    assert.deepEqual([a.isAdmin, a.isAssoc, a.isManager, a.isSuper], [false, false, false, false], u.name);
  }
  const a = mk({ name: '某行政', team: '行政管理部', jobTitle: '行政專員' });
  assert.deepEqual([a.isAdmin, a.isAssoc, a.isManager, a.isSuper], [true, true, true, true]);
  assert.equal(mk(LAI).isAdmin, true, '賴言甫照舊');
});

test('三百億補件狀態：瀏覽者前端不送 PUT（儲存鈕停用）；原本的人照舊可存', async () => {
  const run = async (user) => {
    const calls = [];
    const sb = { window: null, console };
    sb.window = sb;
    sb.skyfunAuth = Object.assign(asUser(user), { getToken: () => 'tok' });
    sb.fetch = async (url, init) => { calls.push(init && init.method); return new Response(JSON.stringify({ ok: true, item: {}, record: {} }), { status: 200 }); };
    vm.createContext(sb);
    vm.runInContext(FIX, sb);
    const store = sb.SubsidyFixStatus.createApiStore({ base: 'https://api.example' });
    let err = null;
    try { await store.save('live', 'k1', { status: 'done', note: '' }, { case_no: 'X1' }, ''); } catch (e) { err = e; }
    return { calls, err, api: sb.SubsidyFixStatus };
  };
  for (const u of NEW8) {
    const r = await run(u);
    assert.ok(r.err && /只能查看補件狀態/.test(r.err.message), u.name);
    assert.equal(r.calls.length, 0, u.name + ' 沒有 PUT');
    assert.equal(r.api.isViewOnly(), true);
  }
  for (const u of [LAI, { name: '某行政', team: '行政管理部', jobTitle: '行政專員' }]) {
    const r = await run(u);
    assert.deepEqual(r.calls, ['PUT'], u.name + ' 照舊可存');
  }
  assert.match(SN, /if \(fv && typeof fv\.isViewOnly === 'function' && fv\.isViewOnly\(\)\) \{\n      save\.disabled = true;/);
  assert.match(SN, /if \(f && typeof f\.isViewOnly === 'function' && f\.isViewOnly\(\)\) \{\n      setModalError/);
});

test('不加入行政人力名單：行政週會應閱名單、上稿名單、行政計分表名單都不含 9 人；SQL 草稿只改 viewer', () => {
  const sqlDir = path.join(WT, '..', 'sql');
  const apply = path.join(sqlDir, 't256b-admin-weekly-meeting-viewer-cs9-apply.sql');
  if (fs.existsSync(apply)) {
    const s = fs.readFileSync(apply, 'utf8');
    const code = s.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    assert.equal((code.match(/create or replace function/g) || []).length, 1, '只 create or replace 一支');
    assert.match(code, /create or replace function public\.admin_weekly_meeting_viewer\(p_uid uuid\)/);
    assert.ok(!/function\s+public\.admin_weekly_meeting_(audience|editor|ack)\b/.test(code), '不改應閱／上稿／簽收');
    const rb = fs.readFileSync(path.join(sqlDir, 't256b-admin-weekly-meeting-viewer-cs9-rollback.sql'), 'utf8');
    const rbCode = rb.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
    for (const [n, c] of [['apply', code], ['rollback', rbCode]]) {
      assert.ok(!/\b(insert|update|delete|drop|alter|truncate|grant|revoke)\b/i.test(c), n + '：不動資料表、資料與權限');
      assert.match(c, /raise exception/, n + '：有執行前檢查');
      assert.ok(c.includes("'postgres=X/postgres;service_role=X/postgres'"), n + '：檢查 ACL');
    }
    /* 以目前正式資料庫定義為準（live-db-functions.sql，唯讀取得）：rollback＝正式本體逐字；apply＝正式本體＋9 人一行 */
    const livePath = path.join(WT, '..', 'live-db-functions.sql');
    if (fs.existsSync(livePath)) {
      const live = fs.readFileSync(livePath, 'utf8');
      const liveBody = live.match(/FUNCTION public\.admin_weekly_meeting_viewer\(p_uid uuid\)[\s\S]*?AS \$function\$([\s\S]*?)\$function\$/)[1];
      assert.match(liveBody, /or exists \(select 1 from public\.admin_weekly_meeting_audience\(\) u where u\.id = p_uid\);\n$/);
      const bodyOf = (t) => t.match(/create or replace function public\.admin_weekly_meeting_viewer\(p_uid uuid\)[\s\S]*?as \$function\$([\s\S]*?)\$function\$;/)[1];
      const bodiesIn = (t) => [...t.matchAll(/\$body\$([\s\S]*?)\$body\$;/g)].map((m) => m[1]);
      const cs9Line = "         or trim(coalesce(nullif(a.name, ''), a.username)) in ('呂佩臻', '唐郁琳', '游舒涵', '蔡佳穎', '賴言甫', '陳怡均', '李曉晶', '陳思蓓', '陳品蓁')\n";
      const anchor = "'賴言甫', '曹心彤')\n";
      const appliedBody = liveBody.replace(anchor, anchor + cs9Line);
      assert.notEqual(appliedBody, liveBody);
      assert.equal(bodyOf(rb), liveBody, 'rollback 與目前正式定義逐字相同');
      assert.equal(bodyOf(s), appliedBody, 'apply＝正式定義只新增 9 人一行');
      assert.deepEqual(bodiesIn(s).sort(), [liveBody, appliedBody].sort(), 'apply 執行前檢查的預期本體正確');
      assert.deepEqual(bodiesIn(rb).sort(), [liveBody, appliedBody].sort(), 'rollback 執行前檢查的預期本體正確');
    }
  }
  const awm = read('js/admin-weekly-meeting.js');
  assert.match(awm, /var AUDIENCE_TEAM = '行政管理部';/);
  assert.match(awm, /var EDITOR_TITLES = \['主管', '行政專員組長'\];/);
  for (const f of ['js/admin-org.js', 'js/admin-points-core.js', 'js/admin-scoreboard.js', 'js/admin-weekly-meeting.js']) {
    const s = read(f);
    for (const n of CS9_NAMES.filter((x) => x !== '賴言甫')) assert.ok(!s.includes(n), f + ' 不含 ' + n);
  }
});

/* ---------- 4) 首頁入口、搜尋、捷徑、index.html ---------- */
test('index.html：行政專區頁守門仍用 canEnterAdminZone；有瀏覽提示與隱藏寫入按鈕的 CSS；快取版本號只改有動的檔案', () => {
  assert.match(INDEX, /if \(ADMIN_ZONE_PAGES\[pageName\] && !window\.skyfunAuth\?\.canEnterAdminZone\?\.\(\)\)/);
  assert.match(INDEX, /<p id="adz-view-only-note" class="hidden" role="note"/);
  assert.match(INDEX, /html\.admin-zone-view-only #page-petition \[data-new\],\n\s*html\.admin-zone-view-only #admin-calendar \.adc-add \{ display: none !important; \}/);
  /* 同一測試版另加財會明細（T-256b fin）：toolbox-auth 再加 -fin1 */
  for (const [f, v] of [['toolbox-auth', '20261218-finmgr1-csb1-stab1-20261224-t230-t256-t256b-fin1-t281'], ['petition', '20261018-35-r2all1-t256b'],
    ['guild-visit', '20261219-gv2-t256b'], ['subsidy-fix-status', '20261228-prod1-t245-t256b'], ['subsidy-notices', '20261228-t247-t256b'],
    ['admin-handover', '20261123-sop-fix2-t256b'], ['admin-meeting', '20261228-t238-v2-t256b']]) {
    assert.ok(INDEX.includes('./js/' + f + '.js?v=' + v + '"'), f);
  }
  /* 7 支行政專區有動到的 js；同一測試版另加財會明細：fin-cs-readonly.js（-t256b-fin1）、fin-report.js（-t256bfin1，不在此計數） */
  /* T-279／改名「出帳完成日」／T-281 之後，toolbox-auth 與 fin-cs-readonly 尾端可再加後綴 */
  assert.equal((INDEX.match(/-t256b(-fin1)?(?:-t279pd1)?(?:-payrename)?(?:-t281)?"/g) || []).length, 8, '只改有動到的 js 的版本號（行政專區 7 支＋財會明細 fin-cs-readonly）');
  assert.match(INDEX, /js\/fin-cs-readonly\.js\?v=20261229-t256b-fin1(?:-t279pd1)?(?:-payrename)?(?:-t281)?"/);
  /* 其他頁面載入本次修改的 js 時版本號一致（目前只有 mgr-report 載入 toolbox-auth.js） */
  const MGR = read('mgr-report/index.html');
  assert.ok(MGR.includes('../js/toolbox-auth.js?v=20261218-finmgr1-csb1-stab1-20261224-t230-t256-t256b-fin1-t281"'), 'mgr-report toolbox-auth 版本一致');
  assert.equal((MGR.match(/-t256b(-fin1)?(-t281)?"/g) || []).length, 1, 'mgr-report 只改 toolbox-auth');
  for (const dir of ['admin', 'mgr-report', 'docs']) {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const f of walk(path.join(WT, dir)).filter((x) => x.endsWith('.html'))) {
      const s = fs.readFileSync(f, 'utf8');
      for (const m of s.matchAll(/\/js\/(toolbox-auth|petition|guild-visit|subsidy-fix-status|subsidy-notices|admin-handover|admin-meeting)\.js\?v=([^"']*)/g)) {
        /* toolbox-auth.js 同一測試版另含財會明細（-t256b-fin1） */
        assert.match(m[2], m[1] === 'toolbox-auth' ? /-t256b-fin1(?:-t281)?$/ : /-t256b$/, path.relative(WT, f) + ' ' + m[1]);
      }
    }
  }
});

test('離職交接（行政）：瀏覽者只能看清單／明細／列印，其他按鈕（新增、儲存、送出、確認、退回、結案）不呼叫 RPC', () => {
  const AH = read('js/admin-handover.js');
  const wire = AH.slice(AH.indexOf('  function wire() {'), AH.indexOf("      if (t.hasAttribute('data-ah-create')) {"));
  assert.match(wire, /if \(isViewOnly\(\)\) \{\n\s*setMsg\(VIEW_ONLY_MSG, true\);\n\s*return;\n\s*\}/);
  /* 守門之前只有返回、列印、開啟案件（讀取） */
  const before = wire.slice(0, wire.indexOf('if (isViewOnly())'));
  assert.deepEqual((before.match(/C\(\)\.rpc\('([a-z_]+)'/g) || []), [], '守門前沒有任何寫入 RPC');
  const rest = AH.slice(AH.indexOf("      if (t.hasAttribute('data-ah-create')) {"));
  assert.ok(/toolbox_handover_case_create/.test(rest) && /toolbox_handover_close/.test(rest), '寫入都在守門之後');
  const fn = new Function('global', AH.match(/  function isViewOnly\(\) \{[\s\S]*?\n  \}/)[0] + '\nreturn isViewOnly();');
  for (const u of NEW8) assert.equal(fn({ skyfunAuth: asUser(u) }), true, u.name);
  assert.equal(fn({ skyfunAuth: asUser(LAI) }), false);
  assert.equal(fn({ skyfunAuth: { canEnterAdminZone: () => true } }), false, '舊版快取沒有新函式時不擋');
});

test('行政週會線上小考：瀏覽者不掛作答元件（簡報、成績板照常）', () => {
  const AM = read('js/admin-meeting.js');
  const r = AM.slice(AM.indexOf('    function render() {'), AM.indexOf('    function onClick(e) {'));
  assert.match(r, /viewOnly = !!window\.skyfunAuth\?\.isAdminZoneViewOnly\?\.\(\);/);
  assert.match(r, /if \(viewOnly\) \{[^\n]*\}\n\s*else if \(window\.CourseExam\?\.has\(meeting\(\)\.course\)\) window\.CourseExam\.mount/);
  assert.match(r, /window\.CourseExam\.loadOverview\(true\);/, '成績板仍載入');
});

function searchSandbox(auth) {
  const sb = {
    console, URLSearchParams, location: { hostname: 'toolbox.skyfunsystem.com', search: '' },
    SITE_SEARCH_INDEX: [
      { page: 'administration', title: '行政專區', category: '行政專區', keywords: '行政' },
      { page: 'petition', title: '簽呈簽核', category: '行政專區', keywords: '簽呈' },
      { page: 'admin-points', title: '行政績效中心', category: '行政專區', keywords: '點數' }
    ],
    skyfunAuth: auth
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(SEARCH, sb);
  return (q) => sb.searchSiteFeatures(q).map((x) => x.page || x.file);
}
test('首頁搜尋與捷徑（實際執行 home-search.js／home-shortcuts.js）：9 人找得到行政專區；名單外客服找不到', () => {
  for (const u of CS9) {
    const s = searchSandbox(asUser(u));
    assert.ok(s('行政').includes('administration'), u.name);
    assert.ok(s('簽呈').includes('petition'), u.name);
  }
  assert.ok(!searchSandbox(asUser({ name: '某客服', team: '客服部' }))('行政').includes('administration'));
  const src = SHORTCUTS.slice(SHORTCUTS.indexOf('    function can(fn) {'), SHORTCUTS.indexOf('    function isPreviewHost()'));
  const pa = SHORTCUTS.slice(SHORTCUTS.indexOf('    var ADMIN_PAGES'), SHORTCUTS.indexOf('    function usable(page)'));
  const mk = (auth) => new Function('auth', 'findTool', 'isPreviewHost', src + pa + '\nreturn pageAllowed;')(() => auth, () => null, () => false);
  for (const u of CS9) {
    const p = mk(asUser(u));
    for (const page of ['administration', 'admin-points', 'petition', 'admin-object-cancel']) assert.equal(p(page), true, u.name + ' ' + page);
    assert.equal(p('biz-supervisor'), false, u.name + ' 業務主管捷徑不放寬');
  }
  const o = mk(asUser({ name: '某客服', team: '客服部' }));
  assert.equal(o('administration'), false);
});

test('首頁卡片與瀏覽提示（syncAdminZoneEntry 實際操作 DOM）：9 人顯示行政專區；瀏覽者標記 html.admin-zone-view-only；登出還原', { skip: !JSDOM && '缺少 jsdom' }, () => {
  const html = '<div class="home-card-administration hidden"></div><div class="home-card-biz-sup"></div><div class="home-card-finance"></div>' +
    '<p id="adz-view-only-note" class="hidden"></p>';
  const dom = new JSDOM('<!doctype html><body>' + html + '</body>');
  const d = dom.window.document;
  const f = factory(dom.window, d);
  const login = (u) => { f.setSession(u ? { user: Object.assign({ id: 'U-' + u.name }, u), supabaseUser: u, supabaseToken: 't' } : null); f.syncAdminZoneEntry(); };
  const vis = (sel) => !d.querySelector(sel).classList.contains('hidden');
  for (const u of NEW8) {
    login(u);
    assert.ok(vis('.home-card-administration'), u.name + ' 看得到行政專區');
    assert.ok(!vis('.home-card-biz-sup'), u.name + ' 看不到業務主管專區');
    assert.ok(vis('#adz-view-only-note'), u.name + ' 顯示瀏覽提示');
    assert.equal(d.documentElement.classList.contains('admin-zone-view-only'), true);
  }
  login(LAI);
  assert.ok(vis('.home-card-administration') && !vis('#adz-view-only-note'));
  assert.equal(d.documentElement.classList.contains('admin-zone-view-only'), false, '賴言甫不是瀏覽者');
  login({ name: '某客服', team: '客服部' });
  assert.ok(!vis('.home-card-administration') && !vis('#adz-view-only-note'));
  login(NEW8[0]);
  login(null);
  assert.ok(!vis('.home-card-administration') && !vis('#adz-view-only-note'), '登出後隱藏');
  assert.equal(d.documentElement.classList.contains('admin-zone-view-only'), false, '登出後不殘留');
});
