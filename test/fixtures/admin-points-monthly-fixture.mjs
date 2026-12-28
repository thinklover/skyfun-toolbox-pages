/**
 * 行政點數「單一業績月」合成假資料（形狀與線上 Worker 快取／Supabase admin_points_payload 相同）。
 * 前端 test/admin-points-monthly-core.test.mjs 與 Worker test/monthly.test.mjs 共用同一份內容
 * （Worker 那邊是複本：/workspace/admin-points-monthly/worker/test/fixture.mjs）。
 *
 * 人員：
 *   王大明（正職，中一處）：大量物審 → ≥ 250 點
 *   林小美（正職，中二處）：各種來源都有一點 → < 250 點
 *   陳小華（工讀生）：少量
 *   駐府甲（營業處＝駐府人員）：任何來源都要被排除
 *   離職乙（離職）：審核紀錄不計（resigned）
 *   簡為倢（訓練測試帳號）
 *   路人丙：不在人力明細的審核人（非行政）
 */

const pad = (n) => String(n).padStart(2, '0');

/** range.start 起第 n 天（UTC 計算，與時區無關） */
export function dayOf(range, n) {
  const [y, m, d] = range.start.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
const slash = (iso) => iso.replace(/-/g, '/');

export const NAMES = {
  big: '王大明',
  small: '林小美',
  part: '陳小華',
  resident: '駐府甲',
  resigned: '離職乙',
  tester: '簡為倢',
  outsider: '路人丙',
  sheet: '彭琪婷'
};

/**
 * @param range { start, end }
 * @param opts { bigCount: 王大明物審件數（預設 260） }
 * @returns { audit, expenses, term, renew, dis, sb, lvrV2, lvrLegacy }
 *   audit 等為 Worker 快取 JSON（fields／rows），sb 為 admin_points_payload 原始 JSON。
 */
export function makeFixture(range, opts = {}) {
  const N = NAMES;
  const bigCount = opts.bigCount ?? 260;
  const D = (n) => dayOf(range, n);
  const T = (n, hh = 10, mm = 0) => `${slash(D(n))} ${pad(hh)}:${pad(mm)}:00`;
  const before = (() => {
    const [y, m, d] = range.start.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d - 3));
    return `${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())} 09:00:00`;
  })();

  /* ---------- 審核時間紀錄（admin-points:audit3） ---------- */
  const auditFields = ['id', 'time', 'type', 'targetId', 'no', 'name', 'status', 'auditor'];
  const auditRows = [];
  let id = 1;
  const A = (time, type, targetId, no, name, status, auditor) => auditRows.push([id++, time, type, targetId, no, name, status, auditor]);
  for (let i = 0; i < bigCount; i++) A(T(i % 28, 9, i % 60), 'object', `obj-big-${i}`, '', '', '送審中 → 已生效', N.big);
  // 林小美：物審、房客、預審、複審（10/12 後 2 點）、四期／五期產編、重複、停用後重審
  A(T(1), 'object', 'obj-s-1', '', '', '送審中 → 已生效', N.small);
  A(T(1, 11), 'object', 'obj-s-1', '', '', '送審中 → 已生效', N.small); // 重複，不計
  A(T(2), 'tenant', 'ten-s-1', '', '', '未財調 → 已生效', N.small);
  A(T(2, 12), 'tenant', 'ten-s-2', '', '', '人工審核 → 已生效', N.small); // tenant_re
  A(T(3), 'contract', 'c-s-1', 'L2M104', '台中市西區民生路1號', '預審中 → 預審通過', N.small);
  A(T(4), 'contract', 'c-s-1', 'L2M104', '台中市西區民生路1號', '複審中 → 複審通過', N.small);
  A(T(5), 'contract', 'c-s-2', 'L2M10400012345', '台中市西區民生路2號', '待產編 → 已生效', N.small); // p4
  A(T(6), 'contract', 'c-s-3', 'L2M30500012345', '台中市西區民生路3號', '待產編 → 已生效', N.small); // p5
  A(T(7), 'contract', 'c-s-4', 'L2M30900012345', '台中市西區民生路4號', '待產編 → 已生效', N.small); // 未知期別
  A(T(8), 'object', 'obj-s-9', '', '', '送審中 → 已生效', N.small);
  A(T(9), 'object', 'obj-s-9', '', '', '已生效 → 系統停用', N.small); // 物件停用不清鍵
  A(T(10), 'object', 'obj-s-9', '', '', '送審中 → 已生效', N.small); // 停用後重新送審不再計點
  A(T(3), 'contract', 'c-s-5', '', '', '已生效 → 已生效', N.small); // 不再給實登點
  A(before, 'object', 'obj-s-old', '', '', '送審中 → 已生效', N.small); // 業績月外
  // 陳小華（工讀生）
  A(T(3), 'object', 'obj-p-1', '', '', '送審中 → 已生效', N.part);
  A(T(4), 'tenant', 'ten-p-1', '', '', '財調中 → 已生效', N.part);
  // 駐府甲：要被排除
  for (let i = 0; i < 5; i++) A(T(i), 'object', `obj-r-${i}`, '', '', '送審中 → 已生效', N.resident);
  // 離職乙：resigned
  A(T(2), 'object', 'obj-x-1', '', '', '送審中 → 已生效', N.resigned);
  // 路人丙：非行政
  A(T(2), 'object', 'obj-o-1', '', '', '送審中 → 已生效', N.outsider);
  const audit = { ok: true, start: range.start, end: range.end, fields: auditFields, rows: auditRows, total: auditRows.length, fetchedAt: '2026-12-29T00:01:00.000Z' };

  /* ---------- 補助審核（admin-points:expenses2）：date＝審核日期 ---------- */
  const expFields = ['id', 'date', 'type', 'auditor', 'no'];
  const expenses = {
    ok: true,
    fields: expFields,
    rows: [
      [9001, D(3), '修繕費', N.small, 'E1'],
      [9001, D(3), '修繕費', N.small, 'E1'], // 同 id 只算一次
      [9002, D(4), '保險費', N.small, 'E2'],
      [9003, D(5), '修繕費', N.resident, 'E3'], // 駐府排除
      [9004, D(5), '修繕費', N.part, 'E4']
    ],
    fetchedAt: '2026-12-29T00:02:00.000Z'
  };

  /* ---------- 解約（admin-points:terminations1） ---------- */
  const termFields = ['id', 'time', 'date', 'contractType', 'auditor', 'no'];
  const term = {
    ok: true,
    fields: termFields,
    rows: [
      ['t1', T(6), D(6), '包租', N.small, 'L2M301'], // 3 點
      ['t2', T(7), D(7), '代管', N.small, 'L2M101'], // 1 點
      ['t3', T(7), D(7), '轉租', N.resident, 'L2M302'], // 駐府排除
      ['t4', T(8), D(8), '其他', N.small, 'L2M303'] // 不認列
    ],
    pending: 0,
    fetchedAt: '2026-12-29T00:03:00.000Z'
  };

  /* ---------- 續約（admin-points:renewals1） ---------- */
  const renew = {
    ok: true,
    fields: termFields,
    rows: [
      ['r1', T(9), D(9), '轉租', N.small, 'L2M311'], // 3 點
      ['r2', T(9), D(9), '代管', N.part, 'L2M111'] // 1 點
    ],
    pending: 0,
    fetchedAt: '2026-12-29T00:04:00.000Z'
  };

  /* ---------- 同租期停用（admin-points:disable-credits5） ---------- */
  const disFields = ['id', 'time', 'date', 'auditor', 'kind', 'item', 'no'];
  const dis = {
    ok: true,
    fields: disFields,
    rows: [
      ['d1', T(11), D(11), N.small, 'disable', 'p4', 'L2M104'],
      ['d1', T(11), D(11), N.small, 'disable', 'p4', 'L2M104'], // 同 id 只算一次
      ['d2', T(12), D(12), N.small, 'disable', 'p5', 'L2M305'],
      ['d3', T(12), D(12), N.small, 'effective', 'p4', 'L2M106'], // effective 不給點
      ['d4', T(13), D(13), N.resident, 'disable', 'p4', 'L2M107'] // 駐府排除
    ],
    suppressIds: ['c-sup-1', 'c-sup-2'],
    pending: 0,
    fetchedAt: '2026-12-29T00:05:00.000Z'
  };

  /* ---------- 實登 v2（lvr-credits-v2:YYYY-MM 原始 JSON） ---------- */
  const contract = (cid, user, day, extra = {}) => ({
    id: cid,
    matchNo: `M${cid}`,
    address: `台中市北區${cid}號`,
    applyStatus: '已生效',
    displayStatus: '已生效',
    contratType: '代管',
    leaseStart: D(0),
    signingDate: D(0),
    realPriceRegistrationDate: slash(D(day)),
    realPriceRegistrationUserName: user,
    realPriceRegistered: true,
    ...extra
  });
  const lvrV2 = {
    month: opts.monthKey || '',
    start: range.start,
    end: range.end,
    contracts: [
      contract('L1', N.small, 5),
      contract('L1', N.small, 5), // 同 id 只算一次
      contract('L2', N.small, 6, { applyStatus: '複審中', displayStatus: '複審中' }), // 實登完就算
      contract('L3', N.small, 6, { applyStatus: '已停用', displayStatus: '已停用' }), // 無效
      contract('L4', N.part, 7, { contratType: '包租', address: '台中市南區同址1號' }), // 同址包租 → 不認
      contract('L5', N.small, 7, { contratType: '轉租', address: '台中市南區同址1號' }), // 同址轉租 → 給轉租
      contract('L6', N.resident, 7), // 駐府排除
      contract('L7', N.small, 40) // 業績月外
    ],
    credits: [],
    finishedAt: '2026-12-28T22:00:00.000Z'
  };

  /* ---------- 舊實登補點（lvr-backfill:YYYY-MM 原始 JSON）：只用 prodFromLvr 補產編 ---------- */
  const lvrLegacy = {
    credits: [
      { id: 'P1', editor: N.small, editTime: slash(D(8)), matchNo: 'L2M10400099999', address: '台中市東區1號', prodFromLvr: true }, // p4 產編
      { id: 'P2', editor: N.small, editTime: slash(D(8)), matchNo: 'L2M10400088888', address: '台中市東區2號', prodFromLvr: false }, // 不給點
      { id: 'c-s-2', editor: N.small, editTime: slash(D(8)), matchNo: 'L2M10400012345', address: '台中市西區民生路2號', prodFromLvr: true } // 已有產編，不重複
    ],
    checked: { P1: 1, P2: 1 },
    skyfunCalls: 3,
    finishedAt: '2026-12-01T00:00:00.000Z'
  };

  /* ---------- Supabase admin_points_payload（原始，尚未 stripExcluded） ---------- */
  const staff = [
    { id: 1, name: N.big, status: '在職', kind: '正職', region: '台中', office: '中一處' },
    { id: 2, name: N.small, status: '在職', kind: '正職', region: '台中', office: '中二處' },
    { id: 3, name: N.part, status: '在職', kind: '工讀生', region: '台中', office: '工讀生' },
    { id: 4, name: N.resident, status: '在職', kind: '正職', region: '台中', office: '駐府人員' },
    { id: 5, name: N.resigned, status: '離職', kind: '正職', region: '台中', office: '中一處' },
    // 表單校正月份（2026-08-29～2026-09-28）SHEET_TOTALS 裡有她：月合計會被校正成 250
    { id: 6, name: N.sheet, status: '在職', kind: '正職', region: '台中', office: '中三處' }
  ];
  const sb = {
    ok: true,
    staff,
    incidents: [{ id: 1, date: D(3), name: N.resident, complaints: 1 }],
    checks: [{ id: 1, date: D(3), name: N.small, checked: 3, correct: 3 }],
    manual: [
      { id: 1, date: D(2), name: N.small, item: '行政QA', qty: 1, points: 3 }, // T-252：行政QA 已移除，舊紀錄不計點
      { id: 2, date: D(3), name: N.small, item: '其他', qty: 2, points: 2, note: '支援' },
      { id: 3, date: D(4), name: N.small, item: '包租解約', qty: 1, points: 3 }, // 已停用的手填項目
      { id: 4, date: D(4), name: N.resident, item: '其他', qty: 1, points: 5 }, // 駐府排除
      { id: 5, date: D(45), name: N.small, item: '其他', qty: 1, points: 9 } // 業績月外
    ],
    opinions: [
      { id: 1, kind: 'case', name: N.small, date: D(5) },
      { id: 2, kind: 'roster', name: N.small, date: D(6) },
      { id: 3, kind: 'case', name: N.small, date: D(6), noPoints: true },
      { id: 4, kind: 'case', name: N.resident, date: D(6) }
    ],
    training: []
  };

  return { audit, expenses, term, renew, dis, sb, lvrV2, lvrLegacy };
}
