/**
 * 公會審件良率：全區納入寄居蟹轉銜案（不再預設排除、不再靠保留名單）。
 * 執行：node --test test/guild-audit-hermit.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import Core from '../js/admin-points-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POINTS_JS = readFileSync(path.join(ROOT, 'js/admin-points.js'), 'utf8');
const CORE_JS = readFileSync(path.join(ROOT, 'js/admin-points-core.js'), 'utf8');

const NORTH = [
  {
    id: 'n-hermit-flag',
    no: '星鴻新北B2M10500901',
    city: '新北市',
    region: '新北',
    address: '新北市板橋區文化路1號',
    hermit: 1
  },
  {
    id: 'n-hermit-no',
    no: '星鴻台北A2M10500902(寄居)',
    city: '臺北市',
    region: '台北',
    address: '台北市中正區忠孝西路2號'
  },
  {
    id: 'n-hermit-type',
    no: '星鴻桃園C2M10500903',
    city: '桃園市',
    region: '桃園',
    address: '桃園市桃園區中正路3號',
    caseType: '新媒合-寄居蟹轉銜案'
  }
];

const SOUTH = [
  {
    id: 's-hermit-flag',
    no: '星鴻台中D2M10500911',
    city: '台中市',
    region: '台中',
    address: '台中市西屯區台灣大道11號',
    hermit: 1
  },
  {
    id: 's-hermit-no',
    no: '星鴻台南E2M10500912(寄居)',
    city: '台南市',
    region: '台南',
    address: '台南市東區東門路12號'
  },
  {
    id: 's-hermit-type',
    no: '星鴻高雄F2M10500913',
    city: '高雄市',
    region: '高雄',
    address: '高雄市苓雅區四維路13號',
    caseType: '寄居蟹轉銜'
  }
];

const PLAIN = {
  id: 'plain-1',
  no: '星鴻新北B2M10500999',
  city: '新北市',
  region: '新北',
  address: '新北市新莊區中正路99號'
};

function leaseCodes(rows, period) {
  return Core.leaseCodesForGuildAudit(rows, period);
}

test('辨識寄居蟹：hermit:1、媒合編號含寄居、caseType 含寄居蟹', () => {
  assert.equal(Core.isHermitLeaseRow(NORTH[0]), true);
  assert.equal(Core.isHermitCaseNo(NORTH[1].no), true);
  assert.equal(Core.isHermitLeaseRow(NORTH[1]), true);
  assert.equal(Core.isHermitLeaseRow(NORTH[2]), true);
  assert.equal(Core.isHermitLeaseRow(PLAIN), false);
  assert.equal(Core.GUILD_HERMIT_KEEP, undefined);
  assert.equal(Core.hermitKeep, undefined);
});

test('leaseInGuildAudit：北區與中南區寄居蟹轉銜案都計入，各公會期數相同', () => {
  for (const period of ['115/08', '115/09', '115/12', '116/01']) {
    for (const row of [...NORTH, ...SOUTH, PLAIN]) {
      assert.equal(Core.leaseInGuildAudit(row, period), true, `${period} ${row.no}`);
    }
  }
});

test('分母：北區與中南區寄居蟹都計入；同地址包租／轉租仍只算 1 件', () => {
  const rows = [
    ...NORTH,
    ...SOUTH,
    PLAIN,
    {
      id: 'n-bao',
      no: '星鴻新北B2M10500921',
      city: '新北市',
      region: '新北',
      address: '新北市板橋區文化路1號',
      hermit: 1
    },
    {
      id: 's-zhuan',
      no: '星鴻台中D2M10500922(寄居)',
      city: '台中市',
      region: '台中',
      address: '台中市西屯區台灣大道11號',
      caseType: '寄居蟹'
    }
  ];
  const audit = Core.auditTotalsFromLeaseRows(rows, '115/12');
  assert.equal(audit['全區'].total, 7);
  assert.equal(audit['新北'].total, 2);
  assert.equal(audit['台北'].total, 1);
  assert.equal(audit['桃園'].total, 1);
  assert.equal(audit['台中'].total, 1);
  assert.equal(audit['台南'].total, 1);
  assert.equal(audit['高雄'].total, 1);
});

test('leaseCodesForGuildAudit：寄居蟹媒合代碼進入本期起租清單（含尾綴寄居）', () => {
  const codes = leaseCodes([...NORTH, ...SOUTH], '115/10');
  assert.equal(codes.has('B2M10500901'), true);
  assert.equal(codes.has('A2M10500902'), true);
  assert.equal(codes.has('C2M10500903'), true);
  assert.equal(codes.has('D2M10500911'), true);
  assert.equal(codes.has('E2M10500912'), true);
  assert.equal(codes.has('F2M10500913'), true);
});

test('分子：對得到當月起租寄居蟹案的意見計入退件（含尾綴 (寄居)）；對不到的不計', () => {
  const rows = [...NORTH, ...SOUTH, PLAIN];
  const codes = leaseCodes(rows, '115/12');
  const opinions = [
    { kind: 'case', caseNo: '星鴻新北B2M10500901', category: '資料缺漏' },
    { kind: 'case', caseNo: '星鴻台北A2M10500902(寄居)', category: '未蓋章' },
    { kind: 'case', caseNo: '星鴻台中D2M10500911(寄居)', category: '日期未填' },
    { kind: 'case', caseNo: '星鴻高雄F2M10500913', category: '金額誤繕' },
    { kind: 'case', caseNo: '星鴻新北B2M10500888(寄居)', category: '對不到本期' },
    { kind: 'case', caseNo: '星鴻新北B2M10500901', category: '重複意見應去重' },
    { kind: 'roster', caseNo: '星鴻新北B2M10500901', category: '清冊意見不走審件篩選' }
  ];
  const kept = Core.opinionsForGuildQuality(opinions, { period: '115/12', leaseCodes: codes });
  const caseNos = kept.filter((o) => o.kind === 'case').map((o) => o.caseNo);
  assert.deepEqual(caseNos, [
    '星鴻新北B2M10500901',
    '星鴻台北A2M10500902(寄居)',
    '星鴻台中D2M10500911(寄居)',
    '星鴻高雄F2M10500913'
  ]);
  assert.equal(kept.some((o) => o.kind === 'roster'), true);
});

test('kpiQualityFromSnapshot：寄居蟹計入分母與分子，對不到起租案的意見不加退件', () => {
  const rows = [...NORTH, ...SOUTH];
  const codes = leaseCodes(rows, '115/09');
  const q = Core.kpiQualityFromSnapshot(
    { ok: true, totals: { all: { total: 0 }, region: {} }, cases: null },
    [
      { kind: 'case', caseNo: '星鴻新北B2M10500901(寄居)', category: '資料缺漏', region: '新北' },
      { kind: 'case', caseNo: '星鴻台南E2M10500912(寄居)', category: '未蓋章', region: '台南' },
      { kind: 'case', caseNo: '星鴻台中D2M10500001(寄居)', category: '非本期', region: '台中' }
    ],
    null,
    { period: '115/09', leaseRows: rows, leaseCodes: codes }
  );
  assert.equal(q.audit['全區'].total, 6);
  assert.equal(q.audit['新北'].total, 1);
  assert.equal(q.audit['台中'].total, 1);
  assert.equal(q.audit['台南'].total, 1);
  assert.equal(q.audit['高雄'].total, 1);
  assert.equal(q.audit['全區'].err, 2);
  assert.equal(q.audit['新北'].err, 1);
  assert.equal(q.audit['台南'].err, 1);
  assert.equal(q.audit['台中'].err, 0);
});

test('kpiQuality：有 leaseRows 時同樣納入寄居蟹', () => {
  const rows = [NORTH[0], SOUTH[0], PLAIN];
  const codes = leaseCodes(rows, '115/08');
  const q = Core.kpiQuality(null, null, { rows: [] }, [{ kind: 'case', caseNo: NORTH[0].no, region: '新北' }], {
    period: '115/08',
    leaseRows: rows,
    leaseCodes: codes
  });
  assert.equal(q.audit['全區'].total, 3);
  assert.equal(q.audit['全區'].err, 1);
  assert.equal(q.audit['新北'].total, 2);
  assert.equal(q.audit['台中'].total, 1);
});

test('畫面說明與註解改為寄居蟹轉銜案計入審件良率', () => {
  assert.equal(POINTS_JS.includes('寄居蟹轉銜案預設不計入審件良率'), false);
  assert.equal(POINTS_JS.includes('寄居蟹預設排除'), false);
  assert.equal(POINTS_JS.includes('寄居蟹保留名單'), false);
  assert.match(POINTS_JS, /寄居蟹轉銜案計入審件良率/);
  assert.equal(CORE_JS.includes('GUILD_HERMIT_KEEP'), false);
  assert.equal(CORE_JS.includes('預設不計入'), false);
});
