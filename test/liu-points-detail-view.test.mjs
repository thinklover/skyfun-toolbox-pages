/**
 * T-212 處長：「總經理室劉毅威幫我開可以看點數表明細」。
 * 劉毅威只開「看」所有人的點數明細與個人績效（canViewPerson），不含任何修改權。
 * 執行：node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Core from '../js/admin-points-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIU = '劉毅威';

const STAFF = [
  { name: '北一', region: '台北' },
  { name: '北二', region: '桃園' },
  { name: '中一', region: '台中' },
  { name: '中二', region: '南投' },
  { name: '南一', region: '高雄' },
  { name: '南二', region: '台南' },
  { name: '東一', region: '花蓮' }
];
const NORTH = ['北一', '北二'];
const CENTRAL = ['中一', '中二'];
const SOUTH = ['南一', '南二'];
const ALL = STAFF.map((s) => s.name);

test('劉毅威可看每一區每一位行政的點數明細', () => {
  for (const who of ALL) assert.equal(Core.canViewPerson(LIU, who, STAFF), true, who);
  assert.equal(Core.canViewPerson(LIU, LIU, STAFF), true);
  assert.equal(Core.canViewPerson(` ${LIU} `, '南一', STAFF), true, '前後空白也認得');
});

test('劉毅威沒有任何修改權', () => {
  assert.equal(Core.isSupervisor(LIU), false);
  assert.equal(Core.canEditProject(LIU), false);
  assert.equal(Core.canSpotCheck(LIU), false);
  assert.deepEqual(Core.spotLeadersFor(LIU, ['侯思廷', '童翊桓', '李芷琳']), []);
});

test('一般行政行為不變：只看自己', () => {
  assert.equal(Core.canViewPerson('北一', '北一', STAFF), true);
  assert.equal(Core.canViewPerson('北一', '北二', STAFF), false);
  assert.equal(Core.canViewPerson('北一', '南一', STAFF), false);
  assert.equal(Core.canViewPerson('中一', LIU, STAFF), false);
  assert.equal(Core.isSupervisor('北一'), false);
  assert.equal(Core.canEditProject('北一'), false);
  assert.equal(Core.canSpotCheck('北一'), false);
});

test('VIEW_ALL 三人行為不變', () => {
  for (const me of ['簡為倢', '邱奕棋', '黃怡婷']) {
    for (const who of ALL) assert.equal(Core.canViewPerson(me, who, STAFF), true, `${me}→${who}`);
    assert.equal(Core.isSupervisor(me), true);
    assert.equal(Core.canEditProject(me), true);
    assert.equal(Core.canSpotCheck(me), true);
    assert.deepEqual(Core.spotLeadersFor(me, ['侯思廷', '童翊桓', '李芷琳']), ['侯思廷', '童翊桓', '李芷琳']);
  }
});

test('VIEW_AREA 組長行為不變：只看自己那區', () => {
  const cases = [['侯思廷', NORTH], ['童翊桓', CENTRAL], ['李芷琳', SOUTH]];
  for (const [me, mine] of cases) {
    for (const who of ALL) {
      assert.equal(Core.canViewPerson(me, who, STAFF), mine.includes(who), `${me}→${who}`);
    }
    assert.equal(Core.isSupervisor(me), false);
    assert.equal(Core.canEditProject(me), false);
    assert.equal(Core.canSpotCheck(me), true);
    assert.deepEqual(Core.spotLeadersFor(me, ['侯思廷', '童翊桓', '李芷琳']), [me]);
  }
});

test('未登入（空字串）仍不能看', () => {
  for (const who of ALL) assert.equal(Core.canViewPerson('', who, STAFF), false);
  assert.equal(Core.canViewPerson('', '', STAFF), false);
  assert.equal(Core.canViewPerson(LIU, '', STAFF), false);
  assert.equal(Core.isSupervisor(''), false);
  assert.equal(Core.canEditProject(''), false);
  assert.equal(Core.canSpotCheck(''), false);
});

test('版本號：index.html、admin-points-dashboard.html、growth-compass.html 的 admin-points-core.js 加上 -liuview1', () => {
  const index = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const dash = readFileSync(path.join(ROOT, 'admin/admin-points-dashboard.html'), 'utf8');
  const compass = readFileSync(path.join(ROOT, 'growth-compass.html'), 'utf8');
  // T-252 在 index.html、admin-points-dashboard.html、growth-compass.html 的尾端再加上 -t252；T-258 再加 -t258
  assert.match(index, /js\/admin-points-core\.js\?v=[^"]*-liuview1(?:-t252)?(?:-t258)?(?:-t259)?"/);
  assert.match(dash, /js\/admin-points-core\.js\?v=[^"]*-liuview1(?:-t252)?(?:-t258)?(?:-t259)?"/);
  assert.match(compass, /js\/admin-points-core\.js\?v=[^"]*-liuview1(?:-t252)?(?:-t258)?(?:-t259)?"/);
});
