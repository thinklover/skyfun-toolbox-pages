/**
 * T-241：行政點數頁把 AI Robot 從「非行政」區移入「行政」區排行（為倢：「幫我把AI robot放進去行政嗎 他現在在非行政」）。
 * 只改 js/admin-points.js（promoteAiRobot）；不動人力明細、admin-points-core.js、週會應閱／小考名單。
 * 不連網、不連資料庫：用合成 fixture＋從 js/admin-points.js 抽出 renderMonth 等函式在沙盒執行。
 * 執行：node --test test/t241-ai-robot-admin.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Core from '../js/admin-points-core.js';
import { makeFixture, dayOf, NAMES } from './fixtures/admin-points-monthly-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const SRC = read('js/admin-points.js');
const INDEX = read('index.html');

const DEC = Core.perfMonthRange(2026, 12);
const VARIANTS = ['AI Robot', 'ai robot', ' AI Robot ', 'AI ROBOT'];
const ROBOT_COUNT = 300; // 物審 300 件 → 讓 AI Robot 排在行政區前段，可驗證名次與前三名

/* ---------- 從 js/admin-points.js 抽函式 ---------- */

function fnSrc(src, name) {
  const start = src.indexOf(`\n  function ${name}(`);
  assert.ok(start >= 0, `找不到 function ${name}`);
  const end = src.indexOf('\n  }\n', start);
  return src.slice(start, end + 5);
}
function lineSrc(src, prefix) {
  const start = src.indexOf(`\n  ${prefix}`);
  assert.ok(start >= 0, `找不到 ${prefix}`);
  return src.slice(start, src.indexOf('\n', start + 1) + 1);
}

/** 與 admin-points-week-view.test.mjs 相同的沙盒：tallyCells … pointDetail 區塊（含 promoteAiRobot、GROUPS、renderMonth、monthTable） */
function buildView(state) {
  const block = SRC.slice(SRC.indexOf('\n  function tallyCells(t) {'), SRC.indexOf("\n  const NIL_TEXT = '—';"));
  const code = [
    'const ITEMS = Core.AUTO_ITEMS;',
    `const NIL = '<span class="apt-nil">-</span>';`,
    "const NIL_TEXT = '—';",
    'const OPINION_KEYS = new Set(Core.OPINION_ITEMS.map((i) => i.key));',
    "const noPointsTag = () => '不計點';",
    lineSrc(SRC, 'const MANUAL_KEYS'),
    lineSrc(SRC, 'const opinionRef'),
    lineSrc(SRC, 'const opinionPts'),
    ...['esc', 'stageBadge', 'kindBadge', 'adjustText', 'manualTitle', 'shortDate', 'mdText', 'top3FromPeople'].map((n) => fnSrc(SRC, n)),
    'const canSee = () => true;',
    block,
    'return { renderMonth, promoteAiRobot, isAiRobot, top3FromPeople, GROUPS, esc };'
  ].join('\n');
  // eslint-disable-next-line no-new-func
  return new Function('Core', 'state', code)(Core, state);
}
const TOOLS = buildView({});

/* ---------- 合成資料 ---------- */

const pad = (n) => String(n).padStart(2, '0');
function fixtureWithRobot(robotName) {
  const fx = makeFixture(DEC);
  if (robotName != null) {
    let id = 900000;
    for (let i = 0; i < ROBOT_COUNT; i++) {
      const t = `${dayOf(DEC, i % 28).replace(/-/g, '/')} 11:${pad(i % 60)}:00`;
      fx.audit.rows.push([id++, t, 'object', `obj-robot-${i}`, '', '', '送審中 → 已生效', robotName]);
    }
  }
  return fx;
}
/** 回傳 { raw: computePoints 原始結果（未 promote）, promoted, sb } */
function compute(robotName) {
  const mk = () => {
    const fx = fixtureWithRobot(robotName);
    return { result: Core.computeMonthFromPayloads({ range: DEC, audit: fx.audit, expenses: fx.expenses, term: fx.term, renew: fx.renew, dis: fx.dis, sb: fx.sb }).result, sb: Core.stripExcluded(fx.sb) };
  };
  const a = mk();
  const b = mk();
  return { raw: a.result, promoted: TOOLS.promoteAiRobot(b.result), sb: b.sb };
}
const stateOf = (result, sb) => ({ result, sb, meta: { range: DEC }, tab: 'month', monthView: 'month', monthWeek: '', nonAdminOpen: true, openPoint: '' });
const render = (result, sb) => buildView(stateOf(result, sb)).renderMonth();

/** 把 renderMonth 輸出切成行政區／非行政區 */
function split(html) {
  const at = html.indexOf('data-fold="nonAdmin"');
  return at < 0 ? { admin: html, other: '' } : { admin: html.slice(0, at), other: html.slice(at) };
}
function titleOf(part, key) {
  const m = new RegExp(`<h3 class="apt-group-title">${key}<small>[^<]*? · (\\d+) 人 · (-?\\d+) 點</small></h3>`).exec(part);
  assert.ok(m, `找不到 ${key} 標題`);
  return { count: Number(m[1]), sum: Number(m[2]) };
}
const namesIn = (part) => [...part.matchAll(/<button type="button" class="apt-name" data-point-person="([^"]*)"/g)].map((m) => m[1]);
const robotOf = (result) => result.people.filter((p) => TOOLS.isAiRobot(p.name));
const sumOf = (list) => list.reduce((s, p) => s + p.month.total, 0);

/* ---------- 測試 ---------- */

test('isAiRobot：忽略前後空白與大小寫；其他名字不算', () => {
  for (const n of VARIANTS) assert.equal(TOOLS.isAiRobot(n), true, JSON.stringify(n));
  for (const n of ['AI', 'Robot', 'AIRobot', 'AI  Robot', 'AI Robot2', '', null, undefined, NAMES.outsider]) assert.equal(TOOLS.isAiRobot(n), false, JSON.stringify(n));
});

for (const variant of VARIANTS) {
  test(`renderMonth（${JSON.stringify(variant)}）：AI Robot 在「行政」區（非行政 details 之前），不在非行政區；人數／點數同步移轉`, () => {
    const { raw, promoted, sb } = compute(variant);
    const rawRobot = robotOf(raw);
    assert.equal(rawRobot.length, 1, '合成資料只有一位 AI Robot');
    assert.equal(rawRobot[0].group, '非行政', '前提：computePoints 原本把 AI Robot 放非行政');
    const robot = robotOf(promoted);
    assert.equal(robot.length, 1);
    assert.equal(robot[0].group, '行政');
    const name = robot[0].name;
    const pts = robot[0].month.total;
    assert.ok(pts > 0);

    const before = split(render(raw, sb));
    const after = split(render(promoted, sb));
    const esc = TOOLS.esc(name);
    assert.ok(namesIn(before.other).includes(esc), '修改前在非行政區');
    assert.ok(!namesIn(before.admin).includes(esc));

    // 行政區：出現一次，且在非行政 details 之前
    assert.equal(namesIn(after.admin).filter((n) => n === esc).length, 1, 'AI Robot 在行政區恰好一次');
    assert.ok(!namesIn(after.other).includes(esc), '非行政區不再出現 AI Robot');
    const all = namesIn(after.admin + after.other);
    assert.equal(all.filter((n) => n === esc).length, 1, '整頁只出現一次');
    assert.equal(all.length, namesIn(before.admin + before.other).length, '總人數不變（沒有重複或新增）');

    // 人數與點數加總
    const ba = titleOf(before.admin, '行政');
    const bo = titleOf(before.other, '非行政');
    const aa = titleOf(after.admin, '行政');
    const ao = titleOf(after.other, '非行政');
    assert.equal(aa.count, ba.count + 1);
    assert.equal(aa.sum, ba.sum + pts);
    assert.equal(ao.count, bo.count - 1);
    assert.equal(ao.sum, bo.sum - pts);
    assert.equal(aa.sum + ao.sum, ba.sum + bo.sum, '全頁點數總和不變（無重複計分）');
    assert.equal(aa.sum, sumOf(promoted.people.filter((p) => p.group === '行政')));

    // 名次：行政區依月累積遞減，AI Robot 落在對應名次
    const adminPeople = promoted.people.filter((p) => p.group === '行政');
    assert.deepEqual(namesIn(after.admin), adminPeople.map((p) => TOOLS.esc(p.name)));
    for (let i = 1; i < adminPeople.length; i++) assert.ok(adminPeople[i - 1].month.total >= adminPeople[i].month.total);
    const rank = adminPeople.findIndex((p) => p.name === name) + 1;
    assert.equal(rank, adminPeople.filter((p) => p.month.total > pts).length + 1 + adminPeople.filter((p) => p.month.total === pts && p.name.localeCompare(name, 'zh-Hant') < 0).length);
  });
}

test('其他人員分區不變：路人丙等非行政仍在非行政區；行政區其他人不變', () => {
  const { raw, promoted, sb } = compute('AI Robot');
  for (const p of promoted.people) {
    if (TOOLS.isAiRobot(p.name)) continue;
    const q = raw.people.find((x) => x.name === p.name);
    assert.equal(p.group, q.group, p.name);
    assert.equal(p.month.total, q.month.total, p.name);
  }
  const { admin, other } = split(render(promoted, sb));
  assert.ok(namesIn(other).includes(NAMES.outsider), '路人丙仍在非行政區');
  assert.ok(!namesIn(admin).includes(NAMES.outsider));
  assert.ok(namesIn(admin).includes(NAMES.big));
});

test('報到年月／營業處／部別：AI Robot 不在人力明細，顯示 NIL（-），不顯示「未填」', () => {
  const { promoted, sb } = compute(' ai robot ');
  const html = render(promoted, sb);
  const name = robotOf(promoted)[0].name;
  const btn = html.indexOf(`data-point-person="${TOOLS.esc(name)}"`);
  const row = html.slice(html.lastIndexOf('<tr', btn), html.indexOf('</tr>', btn));
  assert.match(row, /<td class="apt-mt-hire"><span class="apt-nil">-<\/span><\/td>/);
  assert.match(row, /<td class="apt-mt-org"><span class="apt-nil">-<\/span><\/td>/);
  assert.match(row, /<td class="apt-mt-dept"><span class="apt-nil">-<\/span><\/td>/);
  assert.ok(!row.includes('未填'));
  assert.ok(!html.includes('未填'));
  assert.ok(!sb.staff.some((s) => TOOLS.isAiRobot(s.name)), '不新增人力明細');
});

test('沒有 AI Robot 紀錄：不憑空新增一列，畫面與 promote 前逐字相同', () => {
  const { raw, promoted, sb } = compute(null);
  assert.equal(robotOf(promoted).length, 0);
  assert.equal(promoted.people.length, raw.people.length);
  assert.equal(render(promoted, sb), render(raw, sb));
  assert.equal(TOOLS.promoteAiRobot(null), null);
  assert.deepEqual(TOOLS.promoteAiRobot({ people: [] }), { people: [] });
});

test('promoteAiRobot 可重複呼叫、回傳同一物件；durationReport 形狀（people[].group）同樣適用', () => {
  const rep = { people: [{ name: ' ai robot ', group: '非行政' }, { name: '路人丙', group: '非行政' }, { name: '王大明', group: '行政' }], all: {} };
  assert.equal(TOOLS.promoteAiRobot(rep), rep);
  TOOLS.promoteAiRobot(rep);
  assert.deepEqual(rep.people.map((p) => p.group), ['行政', '非行政', '行政']);
  assert.equal(rep.people.length, 3);
});

test('行政專區卡片前三名（top3FromPeople）：promote 後 AI Robot 依點數列入行政前三名', () => {
  const { raw, promoted } = compute('AI Robot');
  assert.ok(!TOOLS.top3FromPeople(raw.people).some((x) => TOOLS.isAiRobot(x.name)));
  const top = TOOLS.top3FromPeople(promoted.people);
  const expected = promoted.people.filter((p) => p.group === '行政' && p.month.total > 0).slice(0, 3).map((p) => p.name);
  assert.deepEqual(top.map((x) => x.name), expected);
  assert.ok(top.some((x) => TOOLS.isAiRobot(x.name)), `AI Robot ${ROBOT_COUNT} 件物審應在前三名`);
});

test('js/admin-points.js：所有 computePoints／durationReport 結果都經過 promoteAiRobot', () => {
  const cp = [...SRC.matchAll(/Core\.computePoints\(/g)];
  const dr = [...SRC.matchAll(/Core\.durationReport\(/g)];
  assert.equal(cp.length, 3);
  assert.equal(dr.length, 5);
  for (const m of [...cp, ...dr]) assert.equal(SRC.slice(m.index - 'promoteAiRobot('.length, m.index), 'promoteAiRobot(', SRC.slice(m.index - 40, m.index + 30));
  // 正式版整合批次已合併 T-243，admin-points.js 另有其他改動，不再與舊基底 2ad5c82 逐字比對；只確認 T-241 定義恰好一份
  assert.equal([...SRC.matchAll(/\n  function isAiRobot\(/g)].length, 1, 'isAiRobot 定義恰好一份');
  assert.equal([...SRC.matchAll(/\n  function promoteAiRobot\(/g)].length, 1, 'promoteAiRobot 定義恰好一份');
});

test('不動週會應閱／小考名單與核心：相關檔案不含 AI Robot 特例', () => {
  // 主線已合併 T-238（115/12/28 行政週會），週會檔不再與 2ad5c82 逐字比對；只確認名單與核心沒有 AI Robot 特例
  for (const f of ['js/admin-points-core.js', 'js/admin-weekly-meeting.js', 'js/admin-meeting.js', 'js/growth-compass.js']) {
    let text = read(f);
    // T-258：核心只允許 takeupReport 用的 isAiReviewer（AI承接率另外累加，不改點數／行政判定）
    if (f === 'js/admin-points-core.js') text = text.replace(/\n  function isAiReviewer\(name\) \{\n[^\n]*\n  \}\n/, '\n');
    assert.ok(!/ai\s*robot/i.test(text), `${f} 不可有 AI Robot 特例`);
  }
});

test('index.html：admin-points.js 版本號為 20261228-prod1-t241（合併 T-243 後為 20261228-prod1-t241-t243），且只引用一次', () => {
  // 本批次合併多個功能，不再限制 index.html 只改一處
  // T-252 在尾端加上 -t252
  assert.match(INDEX, /<script src="\.\/js\/admin-points\.js\?v=20261228-prod1-t241(?:-t243)?(?:-t252)?(?:-t260)?(?:-t258)?(?:-t259)?"><\/script>/);
  assert.equal((INDEX.match(/js\/admin-points\.js\?v=/g) || []).length, 1, 'admin-points.js 只引用一次');
});
