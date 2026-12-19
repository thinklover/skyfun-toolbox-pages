/* 2026-12-18 處長 為倢：財會專區營業處長看自己營業處的案件；趙韋竣、陳佩嬋、陳志誠 權限比照營業處經理
 * node --test test/fin-manager-scope.test.mjs   （JSDOM_PATH 指定 jsdom；FIN_WT 指定目錄） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FIN_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const read = (f) => fs.readFileSync(path.join(WT, f), 'utf8');
const AUTH = read('js/toolbox-auth.js');
const FIN = read('js/fin-report.js');
const ACK_JS = read('js/doc-ack.js');
const HTML = read('index.html');
const SQL = read('supabase/pending-fin-manager-scope-20261218/apply.sql');
const ROLLBACK = read('supabase/pending-fin-manager-scope-20261218/rollback.sql');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 1) js/toolbox-auth.js：取出「全區開通名單」到「租管師專區」整段，以假 session 執行 ---------- */
function authFns() {
  const start = AUTH.indexOf('  /** 全區開通：');
  const end = AUTH.indexOf('  /** 客服專區內的既有工具入口');
  assert.ok(start > 0 && end > start, '找得到權限函式區段');
  const body = AUTH.slice(start, end);
  const make = new Function('session', body + '\nreturn { isBranchManagerOrEquiv, canEnterAdminZone, canEnterBizSupervisor, canViewAllScores, canEditScores, canEnterFinanceHr, canEnterFinanceZone, canEnterRentmanagerZone, canEnterLegalZone, canEnterCustomerServiceZone };');
  return (user) => make({ user, supabaseUser: user });
}
const as = authFns();

const MANAGERS = [
  { label: '營業處經理', user: { name: '某處長', team: '北一處', jobTitle: '營業處經理' } },
  { label: '儲備處經理', user: { name: '某儲備', team: '北二處', jobTitle: '儲備處經理' } },
  { label: '趙韋竣（職稱空白）', user: { name: '趙韋竣', team: '高一處', jobTitle: '' } },
  { label: '陳佩嬋（儲備處經理）', user: { name: '陳佩嬋', team: '南一處', jobTitle: '儲備處經理' } },
  { label: '陳志誠（儲備處經理）', user: { name: '陳志誠', team: '南一處', job_title: '儲備處經理' } }
];

test('營業處經理、儲備處經理、趙韋竣、陳佩嬋、陳志誠：可進財會／業務主管／行政／租管師專區與會議計分', () => {
  for (const { label, user } of MANAGERS) {
    const f = as(user);
    assert.equal(f.isBranchManagerOrEquiv(), true, label + ' isBranchManagerOrEquiv');
    assert.equal(f.isBranchManagerOrEquiv(user), true, label + ' isBranchManagerOrEquiv(me)');
    assert.equal(f.canEnterFinanceZone(), true, label + ' 財會專區');
    assert.equal(f.canEnterBizSupervisor(), true, label + ' 業務主管專區');
    assert.equal(f.canEnterAdminZone(), true, label + ' 行政專區');
    assert.equal(f.canEnterRentmanagerZone(), true, label + ' 租管師專區');
    assert.equal(f.canViewAllScores(), true, label + ' 會議計分看全部');
    assert.equal(f.canViewAllScores(user), true, label + ' 會議計分看全部(me)');
    assert.equal(f.canEditScores(user), true, label + ' 會議計分輸入');
  }
});

test('以上 5 種身分都不可進人資專區（canEnterFinanceHr 不變），也不因此打開法務／客服專區', () => {
  for (const { label, user } of MANAGERS) {
    const f = as(user);
    assert.equal(f.canEnterFinanceHr(), false, label + ' 人資專區');
    assert.equal(f.canEnterLegalZone(), false, label + ' 法務專區');
    assert.equal(f.canEnterCustomerServiceZone(), false, label + ' 客服專區');
  }
  const hr = AUTH.match(/function canEnterFinanceHr\(\) \{[\s\S]*?\n  \}/)[0];
  assert.doesNotMatch(hr, /isBranchManagerOrEquiv|MANAGER_EQUIV_NAMES|營業處經理/, 'canEnterFinanceHr 沒有被改');
});

test('一般業務（業務專員／業務副理）不可進財會、業務主管、行政專區', () => {
  for (const title of ['業務專員', '業務副理']) {
    const f = as({ name: '某業務', team: '南一處', jobTitle: title });
    assert.equal(f.isBranchManagerOrEquiv(), false, title);
    assert.equal(f.canEnterFinanceZone(), false, title + ' 財會專區');
    assert.equal(f.canEnterBizSupervisor(), false, title + ' 業務主管專區');
    assert.equal(f.canEnterAdminZone(), false, title + ' 行政專區');
    assert.equal(f.canViewAllScores(), false, title + ' 會議計分');
  }
  /* 相似姓名不放行（系統正確姓名為趙韋竣） */
  assert.equal(as({ name: '趙偉俊', team: '高一處', jobTitle: '' }).canEnterFinanceZone(), false);
});

test('工讀生一律被擋下（含比照名單同名者）', () => {
  for (const user of [
    { name: '某工讀', team: '南一處', jobTitle: '工讀生' },
    { name: '趙韋竣', team: '高一處', jobTitle: '工讀生' },
    { name: '陳佩嬋', team: '南一處', jobTitle: '工讀生' }
  ]) {
    const f = as(user);
    assert.equal(f.isBranchManagerOrEquiv(), false, user.name);
    assert.equal(f.canEnterFinanceZone(), false, user.name + ' 財會');
    assert.equal(f.canEnterBizSupervisor(), false, user.name + ' 業務主管');
    assert.equal(f.canEnterAdminZone(), false, user.name + ' 行政');
    assert.equal(f.canEnterRentmanagerZone(), false, user.name + ' 租管師');
    assert.equal(f.canViewAllScores(), false, user.name + ' 會議計分');
  }
});

test('既有放行不受影響：財務部、商辦部可進財會專區；window.skyfunAuth 匯出 isBranchManagerOrEquiv', () => {
  assert.equal(as({ name: '某會計', team: '財務部', jobTitle: '會計' }).canEnterFinanceZone(), true);
  assert.equal(as({ name: '某商辦', team: '商辦部', jobTitle: '專員' }).canEnterFinanceZone(), true);
  assert.equal(as({ name: '某商辦', team: '商辦部', jobTitle: '專員' }).canEnterFinanceHr(), false);
  assert.match(AUTH, /const MANAGER_EQUIV_NAMES = new Set\(\['趙韋竣', '陳佩嬋', '陳志誠'\]\);/);
  const exp = AUTH.slice(AUTH.indexOf('window.skyfunAuth = {'));
  assert.match(exp, /\n    isBranchManagerOrEquiv,\n/);
});

/* ---------- 2) js/fin-report.js：viaOffice（本營業處其他同仁的案件）唯讀 ---------- */
function finFns(stateOverride) {
  const pick = (re) => {
    const m = FIN.match(re);
    assert.ok(m, '找得到 ' + re);
    return m[0];
  };
  const src = [
    pick(/const ISSUE_STOP = [^\n]*/),
    pick(/function canEditRejected\(r\) \{[\s\S]*?\n  \}/),
    pick(/function stopPauseInfo\(r\) \{[\s\S]*?\n  \}/),
    pick(/function canPauseStop\(r\) \{[\s\S]*?\n  \}/),
    pick(/function mapFinanceInboxRow\(r\) \{[\s\S]*?\n  \}/),
    pick(/function leaderScopeMatch\(r, key\) \{[\s\S]*?\n  \}/),
    'function whoHtml(r) { ' + pick(/const who = \(state\.mineAll [\s\S]*?: '';/) + ' return who; }'
  ].join('\n');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const st = Object.assign({ mineAll: false, leaderHandle: false }, stateOverride || {});
  return new Function('state', 'esc', 'nameMatches', src + '\nreturn { canEditRejected, canPauseStop, mapFinanceInboxRow, leaderScopeMatch, whoHtml };')(st, esc, () => true);
}

test('fin-report：viaOffice 案件顯示「（本營業處）」，不可代改退回件、不可代按暫停止付', () => {
  const f = finFns();
  const rejected = { id: 1, status: 'rejected', issueType: '止付通知', userName: '王小明', viaOffice: true };
  const stop = { id: 2, status: 'submitted', issueType: '止付通知', userName: '王小明', viaOffice: true };
  assert.equal(f.whoHtml(rejected), '<div class="fin-detail-who">填寫人：王小明（本營業處）</div>');
  assert.equal(f.canEditRejected(rejected), false, '不可代改退回件');
  assert.equal(f.canPauseStop(stop), false, '不可代按暫停止付');
  /* 對照：本人案件照舊可以 */
  assert.equal(f.canEditRejected({ id: 3, status: 'rejected', issueType: '止付通知' }), true);
  assert.equal(f.canPauseStop({ id: 4, status: 'submitted', issueType: '止付通知' }), true);
  assert.equal(f.whoHtml({ id: 3, userName: '自己' }), '', '本人案件不顯示填寫人');
  /* 代理人／組員維持可代改退回件 */
  assert.equal(f.canEditRejected({ status: 'rejected', viaProxy: true }), true);
  assert.equal(f.canEditRejected({ status: 'rejected', viaMember: true }), true);
  /* XSS：填寫人姓名跳脫 */
  assert.match(f.whoHtml({ userName: '<b>x</b>', viaOffice: true }), /&lt;b&gt;x&lt;\/b&gt;（本營業處）/);
});

test('fin-report：標籤優先順序 viaProxy > viaMember > viaArea > viaOffice；mapFinanceInboxRow 保留 viaOffice；「我填的」不含本營業處', () => {
  const f = finFns();
  const base = { userName: '甲', viaOffice: true };
  assert.match(f.whoHtml(Object.assign({}, base, { viaProxy: true, viaMember: true, viaArea: true })), /（你是代理人）/);
  assert.match(f.whoHtml(Object.assign({}, base, { viaMember: true, viaArea: true })), /（你的組員）/);
  assert.match(f.whoHtml(Object.assign({}, base, { viaArea: true })), /（管轄地區）/);
  assert.match(f.whoHtml(base), /（本營業處）/);
  assert.equal(f.mapFinanceInboxRow({ id: 9, viaOffice: true }).viaOffice, true);
  assert.equal(f.mapFinanceInboxRow({ id: 9 }).viaOffice, false);
  assert.equal(f.leaderScopeMatch({ viaOffice: true }, 'own'), false);
  assert.equal(f.leaderScopeMatch({}, 'own'), true);
  assert.match(FIN, /mapped\.viaOffice = mapped\.viaOffice \|\| !!old\.viaOffice;/, 'patchMineRow 合併舊欄位保留 viaOffice');
});

/* ---------- 3) js/doc-ack.js：前端降級判定（資料庫函式未套用／舊名單沒有三人） ---------- */
function makeAckDom(o) {
  const dom = new JSDOM('<!doctype html><div id="page-biz-supervisor"><section id="bao-doc"><div class="bao-ack" data-doc-ack="secretary-policy-1151012"></div></section></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  w.skyfunAuth = {
    getToken: () => 'tok-test',
    getUser: () => ({ name: o.myName, jobTitle: o.title }),
    rpc: async (name, args) => {
      if (name === 'toolbox_notice_ack_mine') return { ok: true, acks: [] };
      if (name === 'toolbox_doc_ack_status') {
        if (o.statusMissing) { const e = new Error('Could not find the function public.toolbox_doc_ack_status in the schema cache'); e.code = 'PGRST202'; throw e; }
        /* 舊版名單（v1／v2 未含比照名單）：趙韋竣職稱空白不在名單內 */
        return { ok: true, id: args.p_doc_id, me: o.me || 'u-me', users: o.users || [{ id: 'u-x', name: '某處長', team: '北一處', title: '營業處經理' }], acks: [] };
      }
      return null;
    }
  };
  w.eval(ACK_JS);
  return w;
}

test('doc-ack：趙韋竣（職稱空白）、陳佩嬋、陳志誠 前端降級判定皆為應閱對象', async () => {
  const people = [['趙韋竣', ''], ['陳佩嬋', '儲備處經理'], ['陳志誠', '儲備處經理']];
  for (const [myName, title] of people) {
    for (const statusMissing of [true, false]) {
      const w = makeAckDom({ myName, title, statusMissing });
      await wait(40);
      assert.equal(w.DocAck.mustAck(), true, myName + (statusMissing ? '（函式未套用）' : '（舊名單）'));
      assert.match(w.document.querySelector('#bao-doc [data-doc-ack]').textContent, /待確認/, myName + ' 顯示待確認');
    }
  }
  /* 名單裡有職稱空白的趙韋竣也計入應閱 */
  const w = makeAckDom({ myName: '某處長', title: '營業處經理', me: 'u-x', users: [{ id: 'u-x', name: '某處長', title: '營業處經理' }, { id: 'u-z', name: '趙韋竣', title: '' }, { id: 'u-n', name: '某業務', title: '業務專員' }] });
  await wait(40);
  const s = w.DocAck.summarize(w.DocAck._state.status);
  assert.equal(s.total, 2, '趙韋竣計入、業務專員不計入');
  assert.deepEqual(Array.from(w.DocAck.MANAGER_EQUIV_NAMES), ['趙韋竣', '陳佩嬋', '陳志誠']);
});

test('doc-ack：一般業務、工讀生同名者、被排除者不受影響', async () => {
  for (const [myName, title] of [['某業務', '業務專員'], ['趙韋竣', '工讀生'], ['林呈錡', '營業處經理']]) {
    const w = makeAckDom({ myName, title, statusMissing: true });
    await wait(40);
    assert.equal(w.DocAck.mustAck(), false, myName + ' ' + title);
  }
});

/* ---------- 4) subsidy-notices：canEnterAdminZone 放行三人 ---------- */
test('subsidy-notices（Worker 與 Pages Functions）：canEnterAdminZone 放行趙韋竣、陳佩嬋、陳志誠；工讀生與一般業務仍擋', async () => {
  const mod = await import(pathToFileURL(path.join(WT, 'workers/skyfun-toolbox-api/src/subsidy-notices.js')).href);
  for (const u of [{ name: '趙韋竣', team: '高一處', jobTitle: '' }, { name: '陳佩嬋', team: '南一處', jobTitle: '儲備處經理' }, { name: '陳志誠', team: '南一處', job_title: '儲備處經理' }]) {
    assert.equal(mod.canEnterAdminZone(u), true, u.name);
  }
  assert.equal(mod.canEnterAdminZone({ name: '趙韋竣', team: '高一處', jobTitle: '工讀生' }), false);
  assert.equal(mod.canEnterAdminZone({ name: '某業務', team: '南一處', jobTitle: '業務專員' }), false);
  assert.equal(mod.canEnterAdminZone({ name: '某處長', team: '北一處', jobTitle: '營業處經理' }), true);
  /* Pages Functions 版同一套規則（依賴 ../_config.js，改以原始碼比對） */
  const pages = read('functions/api/subsidy-notices.js');
  const worker = read('workers/skyfun-toolbox-api/src/subsidy-notices.js');
  const fnOf = (s) => s.match(/export function canEnterAdminZone\(user\) \{[\s\S]*?\n\}/)[0];
  assert.equal(fnOf(pages), fnOf(worker), '兩邊 canEnterAdminZone 一致');
  for (const s of [pages, worker]) assert.match(s, /const MANAGER_EQUIV_NAMES = \['趙韋竣', '陳佩嬋', '陳志誠'\];/);
});

/* ---------- 5) index.html 快取版本號 ---------- */
test('index.html：fin-report.js、toolbox-auth.js、doc-ack.js 快取版本號為 20261218-finmgr1', () => {
  for (const f of ['fin-report', 'toolbox-auth', 'doc-ack']) {
    assert.match(HTML, new RegExp('<script src="\\./js/' + f + '\\.js\\?v=20261218-finmgr1(-[a-z0-9]+)*"></script>'), f);
    assert.equal((HTML.match(new RegExp('js/' + f + '\\.js\\?v=', 'g')) || []).length, 1, f + ' 只載入一次');
  }
});

/* ---------- 附：待套用 SQL 靜態檢查（不連資料庫） ---------- */
test('待套用 SQL：營業處長看本處、唯讀權限函式不動、三人比照營業處經理、可回滾', () => {
  assert.match(SQL, /^begin;$/m);
  assert.match(SQL, /^commit;\s*\n\s*notify pgrst, 'reload schema';\s*$/m);
  assert.match(SQL, /set job_title = '營業處經理'\s+where status = 'active'\s+and trim\(coalesce\(name, ''\)\) = '趙韋竣'\s+and trim\(coalesce\(job_title, ''\)\) = '';/);
  assert.match(SQL, /create or replace function public\.fin_report_manager_office\(p_uid uuid\)\s+returns text\s+language sql\s+stable\s+security definer\s+set search_path = public/);
  assert.match(SQL, /revoke execute on function public\.fin_report_manager_office\(uuid\) from public, anon, authenticated;/);
  assert.match(SQL, /v_mgr_office := coalesce\(public\.fin_report_manager_office\(v_uid\), ''\);/);
  assert.match(SQL, /where public\.fin_report_in_scope\(v_uid, x\)\s+or \(v_mgr_office <> '' and regexp_replace\(coalesce\(x\.office, ''\), '\\s', '', 'g'\) = v_mgr_office\)/);
  assert.match(SQL, /limit 150/);
  assert.match(SQL, /'managerOffice', v_mgr_office/);
  assert.match(SQL, /when r\.is_proxy then jsonb_build_object\('viaProxy', true\)\s+when r\.is_member then jsonb_build_object\('viaMember', true\)\s+when r\.is_area then jsonb_build_object\('viaArea', true\)\s+when v_mgr_office <> ''[\s\S]{0,200}then jsonb_build_object\('viaOffice', true\)/);
  for (const k of ['stopPaused', 'stopPauseReason', 'officeClient']) assert.match(SQL, new RegExp("'" + k + "'"));
  for (const fn of ['fin_report_can_touch', 'fin_report_can_edit_rejected', 'fin_report_delete_own', 'fin_report_pause_stop', 'fin_report_in_scope']) {
    assert.doesNotMatch(SQL, new RegExp('function public\\.' + fn + '\\b', 'i'), fn + ' 不動');
  }
  for (const fn of ['toolbox_doc_ack_audience', 'biz_system_change_role', 'biz_system_change_managers', 'admin_points_office_managers', 'admin_org_biz_supervisor', 'escrow_handover_scope']) {
    const i = SQL.search(new RegExp('function public\\.' + fn + '\\(', 'i'));
    assert.ok(i > 0, fn);
    const next = SQL.slice(i + 10).search(/create or replace function|^commit;/im);
    const body = SQL.slice(i, i + 10 + next);
    assert.match(body, /'趙韋竣', '陳佩嬋', '陳志誠'/, fn + ' 納入三人');
  }
  assert.match(SQL, /elsif v_title = '營業處經理' or v_name in \('趙韋竣', '陳佩嬋', '陳志誠'\) then\s+v_role := 'manager';/);
  assert.doesNotMatch(SQL, /lockdown-legacy-secret\.sql[^\n]*\n[^-]/, '不引用 lockdown 檔');
  /* 回滾 */
  assert.match(ROLLBACK, /^begin;$/m);
  assert.match(ROLLBACK, /notify pgrst, 'reload schema';\s*$/);
  assert.match(ROLLBACK, /drop function if exists public\.fin_report_manager_office\(uuid\);/);
  assert.match(ROLLBACK, /set job_title = ''\s+where status = 'active'\s+and name = '趙韋竣'\s+and job_title = '營業處經理';/);
  assert.doesNotMatch(ROLLBACK, /'趙韋竣', '陳佩嬋', '陳志誠'|viaOffice|managerOffice/);
  assert.match(ROLLBACK, /limit 80/);
});
