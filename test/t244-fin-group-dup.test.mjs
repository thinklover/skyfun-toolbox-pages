// T-244：財會後台「同一個案件合在一起顯示」＋「重複送件開放組長刪除」（node --test）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const require = createRequire(import.meta.url);
const M = require(path.join(root, 'js', 'fin-addr-merge.js'));
const SNAPSHOT = process.env.T244_SNAPSHOT || path.resolve(root, '..', 'bo-rows-snapshot.json');
const ORIGINAL_MERGE = process.env.T244_ORIGINAL_MERGE || path.resolve(root, '..', 'repo', 'js', 'fin-addr-merge.js');

const PKG = '社宅包租金流相關(進件、解約或資料異動)';
const STOP = '止付通知';
let nextId = 1000;
function row(o) {
  const payload = Object.assign({ address: o.addr == null ? '' : o.addr }, o.payload || {});
  if (o.sub != null) payload[o.subKey || 'pkgItem'] = o.sub;
  return {
    id: o.id != null ? o.id : nextId--,
    createdAt: o.createdAt || '2026-12-01T00:00:00Z',
    userName: o.userName || '甲',
    fullName: o.fullName || o.userName || '甲',
    office: o.office || '中一處',
    issueType: o.type || PKG,
    status: o.status || 'submitted',
    payload,
    viaMember: !!o.viaMember,
    viaProxy: !!o.viaProxy,
    viaArea: !!o.viaArea,
    viaOffice: !!o.viaOffice
  };
}
const ids = (rows) => rows.map((r) => r.id);
const shape = (entries) => entries.map((e) => (e.kind === 'group' ? 'G:' + ids(e.rows).join(',') : 'S:' + e.row.id));

/* ===== 後台分組 groupFinanceRowsAll ===== */
test('同地址含 closed＋open 合併為同一群組（不論狀態）', () => {
  const a = row({ id: 3, addr: '台中市西屯區A路1號', status: 'closed' });
  const b = row({ id: 2, addr: '臺中市西屯區Ａ路１號 ', status: 'submitted', type: STOP });
  const c = row({ id: 1, addr: '台中市 西屯區A路1號', status: 'rejected' });
  const out = M.groupFinanceRowsAll([a, b, c]);
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, 'group');
  assert.deepEqual(ids(out[0].rows), [2, 1, 3], '未結案在前（維持原順序）、已結案在後');
  assert.equal(out[0].openCount, 2);
  assert.equal(out[0].closedCount, 1);
  assert.equal(out[0].address, '台中市西屯區A路1號', '群組地址取清單最先出現（最新）那筆');
});

test('同地址多筆 closed 也合併', () => {
  const out = M.groupFinanceRowsAll([
    row({ id: 9, addr: '高雄市X路9號', status: 'closed' }),
    row({ id: 8, addr: '台北市Y路', status: 'submitted' }),
    row({ id: 7, addr: '高雄市X路9號', status: 'closed' })
  ]);
  assert.deepEqual(shape(out), ['G:9,7', 'S:8']);
  assert.equal(out[0].openCount, 0);
  assert.equal(out[0].closedCount, 2);
});

test('群組位置放在該地址最新一筆的位置；單筆維持 single', () => {
  const out = M.groupFinanceRowsAll([
    row({ id: 10, addr: 'A地址', status: 'closed' }),
    row({ id: 9, addr: 'B地址' }),
    row({ id: 8, addr: 'A地址' }),
    row({ id: 7, addr: 'C地址', status: 'closed' })
  ]);
  assert.deepEqual(shape(out), ['G:8,10', 'S:9', 'S:7']);
  assert.ok(out[1].row && !out[1].rows, 'single 不包群組卡');
});

test('商辦部／領據照會完成／無地址永遠 single', () => {
  const out = M.groupFinanceRowsAll([
    row({ id: 6, addr: 'D地址', type: '商辦部' }),
    row({ id: 5, addr: 'D地址', type: '商辦部' }),
    row({ id: 4, addr: 'D地址', type: '領據照會完成' }),
    row({ id: 3, addr: '' }),
    row({ id: 2, addr: '   ' }),
    row({ id: 1, addr: 'D地址' })
  ]);
  assert.deepEqual(shape(out), ['S:6', 'S:5', 'S:4', 'S:3', 'S:2', 'S:1']);
});

test('空輸入／非陣列不出錯', () => {
  assert.deepEqual(M.groupFinanceRowsAll(null), []);
  assert.deepEqual(M.groupFinanceRowsAll([]), []);
});

test('不改動輸入陣列', () => {
  const list = [row({ id: 2, addr: 'E', status: 'closed' }), row({ id: 1, addr: 'E' })];
  const copy = JSON.stringify(list);
  M.groupFinanceRowsAll(list);
  assert.equal(JSON.stringify(list), copy);
});

/* ===== 既有 groupFinanceRows 行為不變 ===== */
test('既有 groupFinanceRows：已結案仍獨立、未結案同地址合併', () => {
  const out = M.groupFinanceRows([
    row({ id: 5, addr: 'F地址', status: 'closed' }),
    row({ id: 4, addr: 'F地址', status: 'submitted' }),
    row({ id: 3, addr: 'F地址', status: 'rejected' }),
    row({ id: 2, addr: 'G地址', status: 'closed' }),
    row({ id: 1, addr: 'G地址', status: 'closed' })
  ]);
  assert.deepEqual(shape(out), ['S:5', 'G:4,3', 'S:2', 'S:1']);
});

test('既有 groupFinanceRows 與修改前原始檔輸出完全相同（線上快照）', { skip: !(existsSync(ORIGINAL_MERGE) && existsSync(SNAPSHOT)) }, () => {
  const src = readFileSync(ORIGINAL_MERGE, 'utf8');
  const sandbox = { module: { exports: {} } };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox);
  const Old = sandbox.module.exports;
  const rows = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  assert.equal(JSON.stringify(shape(M.groupFinanceRows(rows))), JSON.stringify(shape(Old.groupFinanceRows(rows))));
  assert.equal(M.groupFinanceRows(rows).length, 288);
  for (const k of ['finAddrNorm', 'rowSubItem', 'findSameTypeOpen', 'openRowsAtAddress']) {
    assert.equal(typeof M[k], 'function', k + ' 仍匯出');
  }
});

/* ===== 線上快照驗證 ===== */
test('線上快照：新分組後同地址多筆都在同一群組', { skip: !existsSync(SNAPSHOT) }, () => {
  const rows = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  assert.equal(rows.length, 300);
  const out = M.groupFinanceRowsAll(rows);
  const byNorm = new Map();
  rows.forEach((r) => {
    if (!M.isGroupableRow(r)) return;
    const n = M.finAddrNorm(M.rowAddress(r));
    byNorm.set(n, (byNorm.get(n) || 0) + 1);
  });
  const multi = [...byNorm.entries()].filter(([, n]) => n > 1);
  const groups = out.filter((e) => e.kind === 'group');
  assert.equal(groups.length, multi.length, '每個同地址多筆都恰好一個群組');
  assert.equal(groups.length, 28);
  for (const [norm, n] of multi) {
    const g = groups.filter((e) => e.key === norm);
    assert.equal(g.length, 1, norm + ' 只有一個群組');
    assert.equal(g[0].rows.length, n, norm + ' 群組內含該地址全部 ' + n + ' 筆');
    const firstClosed = g[0].rows.findIndex((r) => !M.isOpenStatus(M.rowStatus(r)));
    if (firstClosed >= 0) assert.ok(g[0].rows.slice(firstClosed).every((r) => !M.isOpenStatus(M.rowStatus(r))), '未結案在前');
  }
  const withClosed = groups.filter((g) => g.closedCount > 0 && g.rows.length > 1);
  assert.equal(withClosed.length, 17, '原本因含已結案被拆開的 17 組現在都合併');
  const total = out.reduce((s, e) => s + (e.kind === 'group' ? e.rows.length : 1), 0);
  assert.equal(total, 300, '不漏筆不重複');
  assert.equal(out.length, 300 - multi.reduce((s, [, n]) => s + n - 1, 0));
  /* 每個 group 的位置＝該地址在清單中第一次出現的位置 */
  const firstIdx = new Map();
  rows.forEach((r, i) => { if (M.isGroupableRow(r)) { const n = M.finAddrNorm(M.rowAddress(r)); if (!firstIdx.has(n)) firstIdx.set(n, i); } });
  let lastPos = -1;
  out.forEach((e) => {
    const pos = e.kind === 'group' ? firstIdx.get(e.key) : rows.indexOf(e.row);
    assert.ok(pos > lastPos, '順序與原清單一致');
    lastPos = pos;
  });
});

test('線上快照：已知重複件（永福街 206／208、美南街 210／214）被判為重複', { skip: !existsSync(SNAPSHOT) }, () => {
  const rows = JSON.parse(readFileSync(SNAPSHOT, 'utf8'));
  const info = M.duplicateInfo(rows);
  const byAddr = (kw) => rows.filter((r) => M.rowAddress(r).includes(kw));
  for (const kw of ['永福街', '美南街']) {
    const hit = byAddr(kw).filter((r) => info.isDuplicate(r.id));
    if (byAddr(kw).length >= 2) assert.ok(hit.length >= 2, kw + ' 至少 2 筆重複');
  }
  /* 每個重複件都互相符合 ADDR_DUP_TYPE 規則 */
  for (const id of info.ids) {
    const a = rows.find((r) => String(r.id) === String(id));
    for (const oid of info.duplicatesOf(id)) {
      const b = rows.find((r) => String(r.id) === String(oid));
      assert.ok(M.isDuplicatePair(a, b));
      assert.ok(M.isOpenStatus(M.rowStatus(a)) && M.isOpenStatus(M.rowStatus(b)));
    }
  }
});

/* ===== 重複件判定 duplicateInfo（對齊 ADDR_DUP_TYPE） ===== */
test('同地址同類別同細項 → 重複，回傳對方 id', () => {
  const a = row({ id: 1, addr: '永福街206號', sub: '解約', status: 'rejected' });
  const b = row({ id: 2, addr: '永福街 206 號', sub: '解約', status: 'rejected' });
  const info = M.duplicateInfo([a, b]);
  assert.deepEqual(info.ids, [1, 2]);
  assert.deepEqual(info.duplicatesOf(1), [2]);
  assert.deepEqual(info.duplicatesOf(2), [1]);
});

test('細項一方為空 → 視為相同', () => {
  const info = M.duplicateInfo([row({ id: 1, addr: 'H', sub: '進件' }), row({ id: 2, addr: 'H', status: 'processing' })]);
  assert.ok(info.isDuplicate(1) && info.isDuplicate(2));
});

test('stopCategory 也算細項', () => {
  const a = row({ id: 1, addr: 'S', type: STOP, sub: '欠租', subKey: 'stopCategory' });
  const b = row({ id: 2, addr: 'S', type: STOP, sub: '欠租', subKey: 'stopCategory', status: 'resubmitted' });
  const c = row({ id: 3, addr: 'S', type: STOP, sub: '其他', subKey: 'stopCategory' });
  const info = M.duplicateInfo([a, b, c]);
  assert.deepEqual(info.ids, [1, 2]);
});

test('不同細項不算、closed 不算、不同地址不算、不同類別不算、唯一件不算', () => {
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: 'I', sub: '進件' }), row({ id: 2, addr: 'I', sub: '解約' })]).ids, []);
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: 'I', sub: '進件' }), row({ id: 2, addr: 'I', sub: '進件', status: 'closed' })]).ids, []);
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: 'I', sub: '進件' }), row({ id: 2, addr: 'J', sub: '進件' })]).ids, []);
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: 'I', sub: '進件' }), row({ id: 2, addr: 'I', sub: '進件', type: STOP })]).ids, []);
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: 'I', sub: '進件' })]).ids, []);
  assert.deepEqual(M.duplicateInfo([]).ids, []);
  assert.deepEqual(M.duplicateInfo(null).ids, []);
});

test('商辦部／領據照會完成／無地址不列入重複', () => {
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: 'K', type: '商辦部' }), row({ id: 2, addr: 'K', type: '商辦部' })]).ids, []);
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: 'K', type: '領據照會完成' }), row({ id: 2, addr: 'K', type: '領據照會完成' })]).ids, []);
  assert.deepEqual(M.duplicateInfo([row({ id: 1, addr: '' }), row({ id: 2, addr: '' })]).ids, []);
});

test('同一筆（同 id）不會跟自己重複', () => {
  const a = row({ id: 1, addr: 'L' });
  assert.deepEqual(M.duplicateInfo([a, Object.assign({}, a)]).ids, []);
});

/* ===== 後台群組「疑似重複送件」徽章 groupDuplicateInfo ===== */
test('群組重複徽章：未結案＋已結案同類別同細項 → 疑似重複；不同細項不算', () => {
  const g = [
    row({ id: 3, addr: 'M', sub: '解約', status: 'submitted' }),
    row({ id: 2, addr: 'M', sub: '解約', status: 'closed' }),
    row({ id: 1, addr: 'M', sub: '進件', status: 'closed' })
  ];
  const info = M.groupDuplicateInfo(g);
  assert.deepEqual(info.ids, [3, 2]);
  assert.equal(M.duplicateInfo(g).ids.length, 0, '嚴格規則（兩筆都未結案）下不算');
});

test('群組重複徽章：兩筆都未結案（嚴格 ADDR_DUP_TYPE）→ 疑似重複', () => {
  const g = [row({ id: 2, addr: 'N', sub: '進件', status: 'rejected' }), row({ id: 1, addr: 'N', status: 'resubmitted' })];
  assert.deepEqual(M.groupDuplicateInfo(g).ids, [2, 1]);
});

test('群組重複徽章：同地址同類別同細項出現 2 筆以上（皆已結案）→ 疑似重複；細項一方空且皆結案不算', () => {
  assert.deepEqual(M.groupDuplicateInfo([
    row({ id: 2, addr: 'O', sub: '進件', status: 'closed' }), row({ id: 1, addr: 'O', sub: '進件', status: 'closed' })
  ]).ids, [2, 1]);
  assert.deepEqual(M.groupDuplicateInfo([
    row({ id: 2, addr: 'O', sub: '進件', status: 'closed' }), row({ id: 1, addr: 'O', status: 'closed' })
  ]).ids, []);
});

test('群組重複徽章：不同類別不算', () => {
  assert.deepEqual(M.groupDuplicateInfo([
    row({ id: 2, addr: 'P', sub: '進件' }), row({ id: 1, addr: 'P', sub: '進件', type: STOP, subKey: 'stopCategory' })
  ]).ids, []);
});

/* ===== 組長刪除重複件權限邊界 FinDupDelete.canLeaderDeleteDuplicate ===== */
const D = M.FinDupDelete;
const LEADER = { leaderHandle: true, isSelf: (n) => n === '組長' };
function pair(a, bOver) {
  const x = row(Object.assign({ id: 1, addr: 'Q地址', sub: '進件' }, a));
  const y = row(Object.assign({ id: 2, addr: 'Q地址', sub: '進件', userName: '別人' }, bOver || {}));
  return [x, [x, y]];
}

test('FinDupDelete 匯出（window／globalThis 與 module.exports）', () => {
  assert.equal(typeof D.canLeaderDeleteDuplicate, 'function');
  assert.equal(typeof D.duplicateInfo, 'function');
  assert.equal(globalThis.FinDupDelete, D);
});

test('組長＋組員＋重複＋rejected → 可', () => {
  const [r, all] = pair({ viaMember: true, userName: '組員', status: 'rejected' });
  assert.equal(D.canLeaderDeleteDuplicate(r, all, LEADER), true);
});

test('組長＋組員＋重複＋submitted／resubmitted → 可', () => {
  for (const st of ['submitted', 'resubmitted']) {
    const [r, all] = pair({ viaMember: true, userName: '組員', status: st });
    assert.equal(D.canLeaderDeleteDuplicate(r, all, LEADER), true, st);
  }
});

test('組長＋本人（無 via 標記、姓名是本人）→ 可；無 via 但不是本人 → 不可', () => {
  const [r, all] = pair({ userName: '組長' });
  assert.equal(D.canLeaderDeleteDuplicate(r, all, LEADER), true);
  const [r2, all2] = pair({ userName: '其他人' });
  assert.equal(D.canLeaderDeleteDuplicate(r2, all2, LEADER), false);
  assert.equal(D.canLeaderDeleteDuplicate(r, all, { leaderHandle: true }), false, '沒有 isSelf 就不認本人');
});

test('非組長 → 不可', () => {
  const [r, all] = pair({ viaMember: true, userName: '組員' });
  assert.equal(D.canLeaderDeleteDuplicate(r, all, { leaderHandle: false, isSelf: () => true }), false);
  assert.equal(D.canLeaderDeleteDuplicate(r, all, { isSelf: () => true }), false);
  assert.equal(D.canLeaderDeleteDuplicate(r, all, { leaderHandle: 'true', isSelf: () => true }), false, '必須 === true');
  assert.equal(D.canLeaderDeleteDuplicate(r, all, null), false);
});

test('viaArea／viaOffice／viaProxy → 不可（即使同時標 viaMember）', () => {
  for (const k of ['viaArea', 'viaOffice', 'viaProxy']) {
    const [r, all] = pair({ [k]: true, userName: '組長' });
    assert.equal(D.canLeaderDeleteDuplicate(r, all, LEADER), false, k);
    const [r2, all2] = pair({ [k]: true, viaMember: true, userName: '組員' });
    assert.equal(D.canLeaderDeleteDuplicate(r2, all2, LEADER), false, k + '+viaMember');
  }
});

test('processing／closed → 不可', () => {
  for (const st of ['processing', 'closed']) {
    const [r, all] = pair({ viaMember: true, status: st });
    assert.equal(D.canLeaderDeleteDuplicate(r, all, LEADER), false, st);
  }
});

test('唯一件 → 不可；重複對象只有 closed → 不可；不同細項 → 不可', () => {
  const r = row({ id: 1, addr: 'R', sub: '進件', viaMember: true });
  assert.equal(D.canLeaderDeleteDuplicate(r, [r], LEADER), false);
  assert.equal(D.canLeaderDeleteDuplicate(r, [], LEADER), false);
  const [r2, all2] = pair({ viaMember: true }, { status: 'closed' });
  assert.equal(D.canLeaderDeleteDuplicate(r2, all2, LEADER), false);
  const [r3, all3] = pair({ viaMember: true }, { sub: '解約' });
  assert.equal(D.canLeaderDeleteDuplicate(r3, all3, LEADER), false);
});

test('重複判斷用完整資料：檢視範圍篩掉對方時仍判為重複', () => {
  const x = row({ id: 1, addr: 'T', sub: '進件', viaMember: true });
  const y = row({ id: 2, addr: 'T', sub: '進件', viaArea: true }); /* 對方在「管轄地區」範圍，組員篩選時看不到 */
  const mine = [x];
  const mineFull = [x, y];
  assert.equal(D.canLeaderDeleteDuplicate(x, mine, LEADER), false, '只看篩選後清單會漏判');
  assert.equal(D.canLeaderDeleteDuplicate(x, mineFull, LEADER), true, '用 mineFull 判斷');
});

test('商辦部重複 → 不可', () => {
  const [r, all] = pair({ viaMember: true, type: '商辦部' }, { type: '商辦部' });
  assert.equal(D.canLeaderDeleteDuplicate(r, all, LEADER), false);
});

/* ===== 接線檢查（靜態） ===== */
const finReport = readFileSync(path.join(root, 'js', 'fin-report.js'), 'utf8');
const dash = readFileSync(path.join(root, 'admin', 'fin-report-dashboard.html'), 'utf8');
const indexHtml = readFileSync(path.join(root, 'index.html'), 'utf8');

test('fin-report.js：按鈕／確認視窗／RPC／未啟用提示', () => {
  assert.match(finReport, /canLeaderDeleteDuplicate\(r, dupDeletePool\(\)/);
  assert.match(finReport, /Array\.isArray\(state\.mineFull\) \? state\.mineFull : \(state\.mine \|\| \[\]\)/);
  assert.match(finReport, /leaderHandle: state\.leaderHandle === true/);
  assert.match(finReport, /class="fin-act-btn is-dupdel" data-fin-act="leader-del-dup" data-fin-id="' \+ esc\(r\.id\) \+ '">刪除重複件<\/button>/);
  assert.match(finReport, /rpc\('fin_report_leader_delete_duplicate', \{ p_token: token\(\), p_id: Number\(ctx\.id\) \}\)/);
  assert.match(finReport, />刪除重複送件</);
  assert.match(finReport, /僅刪除此筆重複件，同地址其他案件會保留。刪除後無法復原。/);
  assert.match(finReport, />取消<\/button>/);
  assert.match(finReport, />確認刪除<\/button>/);
  assert.match(finReport, /已刪除重複件 #/);
  assert.match(finReport, /刪除重複件功能尚未啟用（資料庫更新待確認）/);
  assert.match(finReport, /PGRST202\|Could not find the function/);
  assert.match(finReport, /stopPauseCtaHtml\(r\) \+ dupDeleteCtaHtml\(r\) \+/);
  for (const k of ['案件地址', '類別', '送件時間', '案件編號', '填寫人']) assert.ok(finReport.includes("kv('" + k + "'"), k);
  const dupBlock = finReport.slice(finReport.indexOf('T-244（2026-12-28）組長「刪除重複件」'), finReport.indexOf('/* ===== 財務提供檔案'));
  assert.ok(!/window\.confirm|\bconfirm\(/.test(dupBlock), '不用 window.confirm');
  /* 既有按鈕仍在 */
  for (const act of ['edit-rejected', 'edit-pending', 'add-category', 'pause-stop']) assert.ok(finReport.includes("act === '" + act + "'"), act);
});

test('後台：改用 groupFinanceRowsAll、訊息文字、徽章', () => {
  assert.match(dash, /mergeApi\.groupFinanceRowsAll\(list\)/);
  assert.match(dash, /同案件合併為 ' \+ entries\.length \+ ' 列/);
  assert.match(dash, /同案件・共 ' \+ g\.rows\.length \+ ' 筆/);
  assert.match(dash, /未結案 ' \+ openN \+ '／已結案 ' \+ closedN/);
  assert.match(dash, /⚠ 疑似重複送件 ' \+ dup\.ids\.length \+ ' 筆/);
  assert.match(dash, /addr-group-dup-tag">重複</);
  assert.match(dash, /actionHtml\(activeRow\)/, '子項保留原本操作');
  assert.match(dash, /data-fin-sel="' \+ esc\(r\.id\) \+ '"/, '群組內子項仍可勾選匯出');
  assert.match(dash, /fin-addr-merge\.js\?v=20261219-am2-t244/);
});

/* ===== 後台 DOM（有 jsdom 才跑；JSDOM_PATH 可指定） ===== */
const JSDOM_PATH = process.env.JSDOM_PATH || '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom';
let JSDOM = null;
try { JSDOM = require(JSDOM_PATH).JSDOM; } catch (_) { try { JSDOM = require('jsdom').JSDOM; } catch (__) { JSDOM = null; } }

test('後台 DOM：同地址 closed＋open 合併成一張卡、徽章／狀態摘要／重複標記、子項操作與勾選匯出', { skip: !JSDOM }, async () => {
  const P = { landlord: '陳房東', tenant: '林房客' };
  const sampleRows = [
    { id: 305, createdAt: '2026-12-20T05:00:00Z', status: 'submitted', issueType: PKG, userName: '小美', fullName: '王小美', office: '桃一處',
      payload: Object.assign({ address: '桃園市桃園區新埔三街88號', pkgItem: '新媒合' }, P), files: [], lineRecipients: 1, lineError: '' },
    { id: 304, createdAt: '2026-12-20T04:00:00Z', status: 'submitted', issueType: '一般宅金流相關(進件、解約)', userName: '阿明', fullName: '李阿明', office: '中一處',
      payload: { address: '台中市北區單筆路1號' }, files: [], lineRecipients: 1, lineError: '' },
    { id: 303, createdAt: '2026-12-19T04:00:00Z', status: 'closed', issueType: PKG, userName: '小美', fullName: '王小美', office: '桃一處',
      payload: Object.assign({ address: '桃園市 桃園區 新埔三街 ８８ 號', pkgItem: '續約' }, P), files: [], lineRecipients: 1, lineError: '' },
    { id: 302, createdAt: '2026-12-19T03:00:00Z', status: 'rejected', rejectReason: '缺件', issueType: PKG, userName: '小華', fullName: '張小華', office: '桃二處',
      payload: Object.assign({ address: '桃園市桃園區新埔三街８８號 ', pkgItem: '新媒合' }, P), files: [], lineRecipients: 1, lineError: '' },
    { id: 301, createdAt: '2026-12-10T01:00:00Z', status: 'closed', issueType: '商辦部', userName: '小美', fullName: '王小美', office: '商辦部',
      payload: { address: '桃園市桃園區新埔三街88號', officeItem: '退押' }, files: [], lineRecipients: 1, lineError: '' }
  ];
  const stripped = dash.replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/g, '').replace(/<link[^>]+>/g, '');
  const scriptMatch = stripped.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'admin inline script exists');
  const dom = new JSDOM(stripped.replace(/<script>[\s\S]*?<\/script>/, ''), { url: 'https://toolbox.test/admin/fin-report-dashboard.html', runScripts: 'outside-only' });
  const w = dom.window;
  w.SKYFUN_SUPABASE = { url: 'https://mock.supabase.co', anonKey: 'anon' };
  w.localStorage.setItem('skyfun-toolbox-auth-supabase-v1', JSON.stringify({ supabaseToken: 'TOK' }));
  w.supabase = { createClient: () => ({ rpc: async (name) => {
    if (name === 'fin_report_bo_gate_view') return { data: { ok: true, name: '財務人員', readOnly: false }, error: null };
    if (name === 'fin_report_bo_list') return { data: { ok: true, rows: sampleRows, readOnly: false }, error: null };
    if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
    return { data: { ok: true }, error: null };
  } }) };
  w.eval(readFileSync(path.join(root, 'js', 'fin-addr-merge.js'), 'utf8'));
  w.eval(scriptMatch[1]);
  await new Promise((r) => setTimeout(r, 120));
  const doc = w.document;
  const groups = doc.querySelectorAll('#rows tr.addr-group-row');
  const singles = [...doc.querySelectorAll('#rows tr[data-fin-single-row]')].map((x) => x.getAttribute('data-fin-single-row'));
  assert.equal(groups.length, 1, '同地址 305／303(closed)／302 合併成一張卡');
  assert.deepEqual(singles, ['304', '301'], '單筆與商辦部維持單列');
  assert.match(doc.getElementById('msg').textContent, /共 5 筆（同案件合併為 3 列）/);
  const card = groups[0];
  const txt = card.textContent;
  assert.match(txt, /同案件・共 3 筆/);
  assert.match(txt, /未結案 2／已結案 1/);
  assert.match(txt, /⚠ 疑似重複送件 2 筆/);
  assert.match(txt, /待處理 1・已退回 1・已結案 1/);
  assert.match(txt, /王小美、張小華/, '填寫人去重');
  assert.match(txt, /桃一處、桃二處/);
  const tabIds = [...card.querySelectorAll('[data-fin-grp-pick]')].map((b) => b.getAttribute('data-fin-grp-id'));
  assert.deepEqual(tabIds, ['305', '302', '303'], '未結案在前、已結案在後');
  const dupTabs = [...card.querySelectorAll('.addr-group-tabwrap.is-dup [data-fin-grp-pick]')].map((b) => b.getAttribute('data-fin-grp-id'));
  assert.deepEqual(dupTabs, ['305', '302'], '重複的子案件頁籤標「重複」');
  assert.equal(card.querySelectorAll('.addr-group-dup-tag').length, 2);
  doc.querySelector('[data-fin-grp-id="303"]').click();
  const detail = doc.querySelector('.addr-group-detail');
  assert.ok(detail && detail.getAttribute('data-fin-grp-active') === '303', '已結案子項可展開');
  assert.ok(detail.querySelector('[data-fin-delete="303"]'), '已結案子項保留刪除案件操作');
  assert.match(detail.textContent, /陳房東/);
  doc.querySelector('[data-fin-grp-id="302"]').click();
  assert.ok(doc.querySelector('.addr-group-detail [data-fin-reject], .addr-group-detail [data-fin-delete="302"]'), 'rejected 子項保留操作');
});

test('前台 DOM：fin-report.js 搭配新版 fin-addr-merge.js 可正常載入（window.FinDupDelete 可用）', { skip: !JSDOM }, () => {
  const dom = new JSDOM('<!doctype html><body><div id="page-finance"><p id="fin-form-msg"></p></div></body>', { url: 'https://toolbox.test/', runScripts: 'outside-only' });
  const w = dom.window;
  w.skyfunAuth = { getToken: () => '', getUser: () => ({ id: 'U1', name: '組長', team: '行政管理部' }), rpc: async () => ({ ok: true, rows: [] }) };
  w.eval(readFileSync(path.join(root, 'js', 'fin-addr-merge.js'), 'utf8'));
  w.eval(finReport);
  assert.ok(w.FinReport, 'FinReport 已掛上');
  assert.equal(typeof w.FinDupDelete.canLeaderDeleteDuplicate, 'function');
});

test('index.html 版本號加 -t244', () => {
  assert.match(indexHtml, /fin-addr-merge\.js\?v=[^"]*-t244"/);
  assert.match(indexHtml, /fin-report\.js\?v=[^"]*-t244(-t256)?(-t256bfin1)?(-t126h1)?(-t279pd[12])?(-payrename)?(-t281)?"/); /* T-256 之後尾端多 -t256；T-256b 財會明細再加 -t256bfin1；T-126 歷程再加 -t126h1；T-279 預計出帳日期再加 -t279pd1；改名「出帳完成日」再加 -payrename；T-281 再加 -t281 */
  assert.match(indexHtml, /fin-report\.css\?v=[^"]*-t244"/);
});

test('SQL 檔：新函式、稽核表、授權、notify，無 lockdown', () => {
  const dir = path.join(root, 'supabase', 'pending-t244-fin-group-dup');
  const apply = readFileSync(path.join(dir, 'apply.sql'), 'utf8');
  const rb = readFileSync(path.join(dir, 'rollback.sql'), 'utf8');
  assert.match(apply, /create or replace function public\.fin_report_leader_delete_duplicate\(p_token text, p_id bigint\)/);
  assert.match(apply, /security definer/);
  assert.match(apply, /create table if not exists public\.fin_report_dup_delete_log/);
  assert.match(apply, /enable row level security/);
  assert.match(apply, /grant execute on function public\.fin_report_leader_delete_duplicate\(text, bigint\) to anon, authenticated, service_role;/);
  assert.match(apply, /notify pgrst, 'reload schema';\s*$/);
  assert.ok(!/lockdown/i.test(apply) && !/lockdown/i.test(rb));
  assert.match(rb, /drop function if exists public\.fin_report_leader_delete_duplicate\(text, bigint\);/);
});
