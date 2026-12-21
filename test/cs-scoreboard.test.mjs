/* 客服計分表（客服專區，2026-12-21）
 * node --test test/cs-scoreboard.test.mjs
 * 需要 jsdom 時可用 JSDOM_PATH 指定。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');

const INDEX = read('index.html');
const CS_JS = read('js/cs-scoreboard.js');
const CS_CSS = read('css/cs-scoreboard.css');
const AUTH = read('js/toolbox-auth.js');
const ADMIN_JS = read('js/admin-scoreboard.js');
const APPLY = read('supabase/pending-cs-scoreboard-20261221/apply.sql');

function loadLogic() {
  const sandbox = { window: {}, document: { getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {} } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CS_JS, sandbox);
  assert.ok(sandbox.CsScoreboard && sandbox.CsScoreboard.logic, 'CsScoreboard.logic 應匯出');
  return sandbox.CsScoreboard.logic;
}

test('客服專區第三張入口卡開啟 cs-scoreboard', () => {
  const hub = INDEX.slice(INDEX.indexOf('id="page-customer-service"'), INDEX.indexOf('id="page-legal"'));
  assert.match(hub, /id="cs-complaint-desk-card"/);
  assert.match(hub, /id="cs-case-transfer-card"/);
  assert.match(hub, /id="cs-scoreboard-card"/);
  const cards = [...hub.matchAll(/id="cs-[^"]+-card"/g)].map((m) => m[0]);
  assert.deepEqual(cards, ['id="cs-complaint-desk-card"', 'id="cs-case-transfer-card"', 'id="cs-scoreboard-card"']);
  assert.match(hub, /showPage\('cs-scoreboard'\)/);
  assert.match(hub, /客服計分表/);
  assert.match(INDEX, /id="page-cs-scoreboard"/);
  assert.match(INDEX, /'cs-scoreboard': 'page-cs-scoreboard'/);
});

test('CUSTOMER_SERVICE_PAGES 含 cs-scoreboard，且 syncCustomerServiceEntries 會顯示入口', () => {
  const block = INDEX.slice(INDEX.indexOf('const CUSTOMER_SERVICE_PAGES'), INDEX.indexOf('const LEGAL_PAGES'));
  assert.match(block, /'customer-service': true/);
  assert.match(block, /'cs-scoreboard': true/);
  assert.match(AUTH, /cs-scoreboard-card/);
  assert.match(AUTH, /canEnterCustomerServiceZone\(\)/);
  assert.match(INDEX, /window\.CsScoreboard\.onShow/);
});

test('載入獨立 JS／CSS，版本參數為 20261221-csb1', () => {
  assert.match(INDEX, /css\/cs-scoreboard\.css\?v=20261221-csb1/);
  assert.match(INDEX, /js\/cs-scoreboard\.js\?v=20261221-csb1/);
  assert.match(INDEX, /js\/admin-scoreboard\.js\?v=20261214-asb2/);
});

test('DOM ID 使用 csb-，不與行政計分表 asb- 衝突', () => {
  const csPage = INDEX.slice(INDEX.indexOf('id="page-cs-scoreboard"'), INDEX.indexOf('id="page-biz-supervisor"'));
  const adminPage = INDEX.slice(INDEX.indexOf('id="page-admin-scoreboard"'), INDEX.indexOf('id="page-cs-scoreboard"'));
  const csIds = [...csPage.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const adminIds = new Set([...adminPage.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(csIds.length > 20);
  csIds.forEach((id) => {
    assert.equal(adminIds.has(id), false, 'ID 衝突：' + id);
    if (id !== 'page-cs-scoreboard') assert.match(id, /^csb-/);
  });
  assert.equal(csPage.includes('id="csb-region"'), false);
  assert.equal(csPage.includes('地區篩選'), false);
  assert.match(csPage, /客服排名儀表板|csb-rank-dash/);
  assert.match(csPage, /data-csb-view="dash"/);
  assert.match(csPage, /data-csb-view="records"/);
  assert.match(csPage, /data-csb-view="settings"/);
  assert.equal(CS_JS.includes('asb-'), false);
  assert.equal(CS_JS.includes('#page-admin-scoreboard'), false);
  assert.match(CS_CSS, /#page-cs-scoreboard/);
  assert.equal(CS_CSS.includes('#page-admin-scoreboard'), false);
  assert.match(ADMIN_JS, /#page-admin-scoreboard/);
});

test('總表沒有地區篩選，行政計分表仍保留 asb-region', () => {
  assert.match(INDEX, /id="asb-region"/);
  const csPage = INDEX.slice(INDEX.indexOf('id="page-cs-scoreboard"'), INDEX.indexOf('id="page-biz-supervisor"'));
  assert.equal(/id="csb-region"/.test(csPage), false);
});

test('權限判斷：四位管理員、看全部規則、賴言甫只能看自己', () => {
  const logic = loadLogic();
  ['簡為倢', '邱奕棋', '黃怡婷', '蘇崇瑋'].forEach((n) => assert.equal(logic.isAdminName(n), true, n));
  assert.equal(logic.isAdminName('賴言甫'), false);
  assert.equal(logic.canViewAllByProfile('客服部', ''), false);
  assert.equal(logic.canViewAllByProfile('客服部', '客服專員'), false);
  assert.equal(logic.canViewAllByProfile('客服部', '客服部經理'), true);
  assert.equal(logic.canViewAllByProfile('總經理室', '特助'), true);
  assert.equal(logic.canViewAllByProfile('總經理室', '工讀生'), false);
  assert.equal(logic.canViewAllByProfile('北一處', '營業處經理'), true);
  assert.equal(logic.canViewAllByProfile('行政管理部', '主管'), true);
  assert.equal(logic.canViewAllByProfile('財務部', '副理'), true);
  assert.equal(logic.rosterEligible({ team: '客服部', job_title: '', status: 'active' }), true);
  assert.equal(logic.rosterEligible({ team: '客服部', jobTitle: '客服專員', status: 'active' }), true);
  assert.equal(logic.rosterEligible({ team: '客服部', job_title: '工讀生', status: 'active' }), false);
  assert.equal(logic.rosterEligible({ team: '客服部', job_title: '客服工讀生', status: 'active' }), false);
  assert.equal(logic.rosterEligible({ team: '行政管理部', job_title: '', status: 'active' }), false);
  assert.match(APPLY, /賴言甫|空白職稱/);
  assert.match(APPLY, /team, ''\)\) = '客服部'|team, ''\)\) = '客服部'/);
  assert.match(APPLY, /!~ '工讀生'/);
});

test('計算邏輯：加減分合計、獎金、排名前五', () => {
  const logic = loadLogic();
  assert.equal(logic.displayScoreFrom({ score: 9 }, [{ score: 5 }, { score: -1.5 }]), 3.5);
  assert.equal(logic.displayScoreFrom({ score: 9 }, []), 9);
  assert.equal(logic.displayScoreFrom({ score: null }, []), null);
  assert.equal(logic.bonusAmount(0), null);
  assert.equal(logic.bonusAmount(1200), 1200);
  assert.equal(logic.scoreText(3.5), '3.5');
  const people = [
    { id: 1, name: '甲', title: '客服專員', score: 3, bonus: 100 },
    { id: 2, name: '乙', title: '主管', score: 9, bonus: 0 },
    { id: 3, name: '丙', title: '', score: 7, bonus: 500 },
    { id: 4, name: '丁', title: '', score: -2, bonus: 50 },
    { id: 5, name: '戊', title: '', score: 1, bonus: 20 },
    { id: 6, name: '己', title: '', score: 8, bonus: 10 },
    { id: 7, name: '庚', title: '', score: 4, bonus: 800 }
  ];
  const scoreTop = logic.rankList(people, 5);
  assert.deepEqual(scoreTop.map((x) => x.p.name), ['乙', '己', '丙', '庚', '甲']);
  const bonusTop = logic.rankList(people, 5, (p) => logic.bonusAmount(p.bonus));
  assert.deepEqual(bonusTop.map((x) => x.p.name), ['庚', '丙', '甲', '丁', '戊']);
  const sorted = logic.sortPeople(people);
  assert.equal(sorted[0].name, '乙');
});

test('SQL 為獨立 csb_*，且不改 asb_*', () => {
  assert.match(APPLY, /create table if not exists public\.csb_people/);
  assert.match(APPLY, /create table if not exists public\.csb_projects/);
  assert.match(APPLY, /create table if not exists public\.csb_entries/);
  assert.match(APPLY, /create table if not exists public\.csb_month_scores/);
  assert.match(APPLY, /create table if not exists public\.csb_editors/);
  assert.match(APPLY, /csb_sync_roster/);
  assert.match(APPLY, /'簡為倢', '邱奕棋', '黃怡婷', '蘇崇瑋'/);
  assert.equal(/public\.asb_/.test(APPLY), false);
  assert.equal(/create table if not exists public\.asb_/.test(APPLY), false);
  const adminApply = read('supabase/pending-admin-scoreboard-20261214/apply.sql');
  assert.match(adminApply, /asb_people/);
  assert.equal(/public\.csb_/.test(adminApply), false);
});
