import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../js/tele-compare-core.js');

test('1. 地址國字／數字樓層正規化完整互轉', () => {
  assert.equal(
    Core.normAddr('彰化縣員林市光復街10號15樓之7'),
    Core.normAddr('彰化縣員林市光復街10號十五樓之7')
  );
  assert.equal(
    Core.normAddr('臺北市萬華區貴陽街二段164巷12號四樓之12'),
    Core.normAddr('台北市萬華區貴陽街2段164巷12號4樓之12')
  );
  assert.equal(
    Core.normAddr('桃園市桃園區新埔三街88號21樓'),
    Core.normAddr('桃園市桃園區新埔三街88號二十一樓')
  );
  assert.equal(
    Core.normAddr('新北市板橋區中山路一段100號B1'),
    Core.normAddr('新北市板橋區中山路1段100號地下一樓')
  );
  assert.equal(
    Core.normAddr('台中市北屯區環太東路５６０號14F-2'),
    Core.normAddr('臺中市北屯區環太東路560號十四樓之2')
  );
});

test('2. 電服 3 種案件類型與客服 2 種案件類型對應', () => {
  assert.equal(Core.mapExpectedType('電服', '電服-間媒'), '新媒合-電銷-間');
  assert.equal(Core.mapExpectedType('電服', '電服－直媒'), '新媒合-電銷-直');
  assert.equal(Core.mapExpectedType('電服', '電服-爬蟲'), '新媒合-爬蟲');
  assert.equal(Core.mapExpectedType('電服', '電電-間媒'), '新媒合-電銷-間');
  assert.equal(Core.mapExpectedType('客服', '新媒合-客服-間'), '新媒合-客服-間');
  assert.equal(Core.mapExpectedType('客服', '新媒合-客服-直'), '新媒合-客服-直');
  assert.equal(Core.mapExpectedType('客服', '客滿-直'), '新媒合-客服-直');
});

test('3. LINE 群組電服派案範本與客服／客滿派案範本解析', () => {
  const sample = [
    '2026.12.17 星期四',
    '16:46 莊凰_星鴻社宅 @-涵菲-',
    '派案編號：間電服彰MA1151217-20(官網)',
    '地址： 彰化縣員林市光復街10號15樓之7 ',
    '類型：電服-間媒',
    '線上：莊凰靄',
    '線下：蕭湘芩',
    '備註：同時做收費招租',
    '來源：名單(官網)',
    '2026.12.16 星期三',
    '14:08 星華臺北專員呂小姐',
    '📌客服部派案(轉介紹)',
    '派案編號：間客服北LU1151216-01(0809來電)',
    '派案地址：臺北市萬華區貴陽街二段164巷12號四樓之12',
    '群組：已開群',
    '【系統資訊】',
    '業務：呂佩臻',
    '案件類型：新媒合-客服-間'
  ].join('\n');

  const res = Core.parseLineChat(sample);
  assert.equal(res.rows.length, 2);
  assert.equal(res.teleCount, 1);
  assert.equal(res.csCount, 1);

  assert.equal(res.rows[0].source, '電服');
  assert.equal(res.rows[0].groupSales, '莊凰靄');
  assert.equal(res.rows[0].offlineSales, '蕭湘芩');
  assert.equal(res.rows[0].expectedType, '新媒合-電銷-間');

  assert.equal(res.rows[1].source, '客服');
  assert.equal(res.rows[1].groupSales, '呂佩臻');
  assert.equal(res.rows[1].expectedType, '新媒合-客服-間');
});

test('4. 比對引擎：完全相符、業務不符、類型不符、雙重不符、查無地址', () => {
  const dispatches = [
    { source: '電服', dispatchNo: 'D1', address: '彰化縣員林市光復街10號15樓之7', groupSales: '莊凰靄', rawType: '電服-間媒', expectedType: '新媒合-電銷-間' },
    { source: '電服', dispatchNo: 'D2', address: '臺南市東區自由路二段175巷13號五樓', groupSales: '莊凰靄', rawType: '電服-間媒', expectedType: '新媒合-電銷-間' },
    { source: '客服', dispatchNo: 'D3', address: '台南市北區小東路423巷5號九樓之2', groupSales: '李曉晶', rawType: '新媒合-客服-間', expectedType: '新媒合-客服-間' },
    { source: '電服', dispatchNo: 'D4', address: '桃園市桃園區新埔三街88號21樓', groupSales: '王慈君', rawType: '電服-爬蟲', expectedType: '新媒合-爬蟲' },
    { source: '電服', dispatchNo: 'D5', address: '高雄市前金區中正四路999號3樓', groupSales: '王慈君', rawType: '電服-直媒', expectedType: '新媒合-電銷-直' }
  ];
  const contracts = [
    { id: 1, n: 'M1', st: '已生效', ft: '新媒合-電銷-間', sl: '莊凰靄', addr: '彰化縣員林市光復街10號十五樓之7' },
    { id: 2, n: 'M2', st: '已生效', ft: '新媒合-電銷-間', sl: '王宥勝', addr: '臺南市東區自由路2段175巷13號5樓' },
    { id: 3, n: 'M3', st: '待產編', ft: '新媒合-電銷-間', sl: '李曉晶', addr: '臺南市北區小東路423巷5號9樓之2' },
    { id: 4, n: 'M4', st: '預審中', ft: '新媒合', sl: '陳小華', addr: '桃園市桃園區新埔三街88號二十一樓' }
  ];

  const out = Core.compareDispatches(dispatches, contracts);
  assert.equal(out[0].matchStatus, 'ok');
  assert.equal(out[1].matchStatus, 'sales_mismatch');
  assert.equal(out[2].matchStatus, 'type_mismatch');
  assert.equal(out[3].matchStatus, 'both_mismatch');
  assert.equal(out[4].matchStatus, 'not_found');

  const sum = Core.summarizeRows(out);
  assert.equal(sum.total, 5);
  assert.equal(sum.ok, 1);
  assert.equal(sum.pendingAnomaly, 4);
});

test('5. 追蹤狀態（待處理／已修正／不算電服件）、篩選與 CSV 匯出', () => {
  const rows = [
    { id: 1, source: '電服', dispatchNo: 'D1', address: '桃園市新埔三街1號', groupSales: '王慈君', sysSales: '陳小華', rawType: '電服-間媒', expectedType: '新媒合-電銷-間', sysType: '新媒合-電銷-間', matchStatus: 'sales_mismatch', trackStatus: 'pending', trackNote: '' },
    { id: 2, source: '客服', dispatchNo: 'D2', address: '臺北市貴陽街2號', groupSales: '呂佩臻', sysSales: '呂佩臻', rawType: '新媒合-客服-間', expectedType: '新媒合-客服-間', sysType: '新媒合-電銷-間', matchStatus: 'type_mismatch', trackStatus: 'fixed', trackNote: '已於 12/19 修正' },
    { id: 3, source: '電服', dispatchNo: 'D3', address: '高雄市三多路3號', groupSales: '莊凰靄', sysSales: '他員', rawType: '電服-直媒', expectedType: '新媒合-電銷-直', sysType: '新媒合', matchStatus: 'both_mismatch', trackStatus: 'not_tele', trackNote: '不算電服件：自行開發' }
  ];

  assert.equal(Core.filterRows(rows, { tab: 'anomaly' }).length, 1);
  assert.equal(Core.filterRows(rows, { tab: 'fixed' }).length, 1);
  assert.equal(Core.filterRows(rows, { tab: 'not_tele' }).length, 1);
  assert.equal(Core.filterRows(rows, { query: '自行開發' }).length, 1);

  const csv = Core.toCsv(rows);
  assert.ok(csv.includes('已修正'));
  assert.ok(csv.includes('不算電服件：自行開發'));
});

test('6. index.html 已正確掛載行政專區「電服案件比對」入口、權限與腳本', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  assert.ok(html.includes('id="adz-tele-compare-card"'));
  assert.ok(html.includes('id="page-admin-tele-compare"'));
  assert.ok(html.includes("'admin-tele-compare': true"));
  assert.ok(html.includes('./js/tele-compare-core.js?v=20261219-tc6'));
  assert.ok(html.includes('./js/admin-tele-compare.js?v=20261219-tc6'));
  assert.ok(html.includes('./css/admin-tele-compare.css?v=20261219-tc6'));
});

test('7. 預設只顯示比對有錯誤且待處理的案件，並保留其他篩選', () => {
  const ui = fs.readFileSync(path.join(process.cwd(), 'js/admin-tele-compare.js'), 'utf8');
  assert.ok(ui.includes("tab: 'mismatch'"));
  assert.ok(ui.includes("label: '全部錯誤'"));
  assert.ok(ui.includes('全部異常（含已修正／不算電服件）'));
  assert.ok(ui.includes("id: 'not_found'"));
  const rows = [
    { matchStatus: 'sales_mismatch', trackStatus: 'pending', source: '電服', address: 'a' },
    { matchStatus: 'type_mismatch', trackStatus: 'pending', source: '電服', address: 'b' },
    { matchStatus: 'both_mismatch', trackStatus: 'fixed', source: '客服', address: 'c' },
    { matchStatus: 'both_mismatch', trackStatus: 'not_tele', source: '客服', address: 'd' },
    { matchStatus: 'ok', trackStatus: 'pending', source: '電服', address: 'e' },
    { matchStatus: 'not_found', trackStatus: 'pending', source: '電服', address: 'f' }
  ];
  const def = Core.filterRows(rows, { tab: 'mismatch' });
  assert.equal(def.length, 2);
  assert.ok(def.every((r) => r.trackStatus === 'pending' && r.matchStatus !== 'ok' && r.matchStatus !== 'not_found'));
  assert.equal(Core.filterRows(rows, { tab: 'errors_all' }).length, 4);
  assert.equal(Core.filterRows(rows, { tab: 'not_found' }).length, 1);
  assert.equal(Core.filterRows(rows, { tab: 'ok' }).length, 1);
  assert.equal(Core.filterRows(rows, { tab: 'all' }).length, 6);
});

test('8. 錯誤類型篩選：案件類型不符／業務不符包含兩者皆不符，兩者皆不符只看 both_mismatch', () => {
  const rows = [
    { matchStatus: 'sales_mismatch', trackStatus: 'pending', source: '電服', address: 'a' },
    { matchStatus: 'type_mismatch', trackStatus: 'pending', source: '客服', address: 'b' },
    { matchStatus: 'type_mismatch', trackStatus: 'pending', source: '電服', address: 'c' },
    { matchStatus: 'both_mismatch', trackStatus: 'pending', source: '客服', address: 'd' },
    { matchStatus: 'both_mismatch', trackStatus: 'fixed', source: '電服', address: 'e' },
    { matchStatus: 'ok', trackStatus: 'pending', source: '電服', address: 'f' },
    { matchStatus: 'not_found', trackStatus: 'pending', source: '電服', address: 'g' }
  ];
  const st = (list) => list.map((r) => r.matchStatus).sort().join(',');
  const all = Core.filterRows(rows, { tab: 'mismatch', kind: 'all' });
  assert.equal(all.length, 4);
  const type = Core.filterRows(rows, { tab: 'mismatch', kind: 'type' });
  assert.equal(st(type), 'both_mismatch,type_mismatch,type_mismatch');
  assert.equal(type.some((r) => r.matchStatus === 'sales_mismatch'), false);
  const sales = Core.filterRows(rows, { tab: 'mismatch', kind: 'sales' });
  assert.equal(st(sales), 'both_mismatch,sales_mismatch');
  assert.equal(sales.some((r) => r.matchStatus === 'type_mismatch'), false);
  const both = Core.filterRows(rows, { tab: 'mismatch', kind: 'both' });
  assert.equal(st(both), 'both_mismatch');
  // 已修正的 both_mismatch 不在待處理錯誤篩選內
  assert.equal(both.every((r) => r.trackStatus === 'pending'), true);
  // 與狀態篩選搭配：已修正分頁下的案件類型不符
  assert.equal(Core.filterRows(rows, { tab: 'fixed', kind: 'type' }).length, 1);

  const ui = fs.readFileSync(path.join(process.cwd(), 'js/admin-tele-compare.js'), 'utf8');
  const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  assert.ok(html.includes('id="tc-kinds"'));
  assert.ok(ui.includes("kind: 'all'"));
  assert.ok(ui.includes("label: '案件類型不符"));
  assert.ok(ui.includes("label: '業務不符"));
  assert.ok(ui.includes("label: '兩者皆不符"));
  assert.ok(html.includes('admin-tele-compare.js?v=20261219-tc6'));
});

test('9. 統計卡與篩選按鈕都可直接點擊切換類型，且兩邊選中狀態同步', () => {
  const ui = fs.readFileSync(path.join(process.cwd(), 'js/admin-tele-compare.js'), 'utf8');
  const css = fs.readFileSync(path.join(process.cwd(), 'css/admin-tele-compare.css'), 'utf8');
  for (const id of ['err_all', 'type', 'sales', 'both', 'ok', 'not_found', 'fixed', 'not_tele', 'all']) {
    assert.ok(ui.includes("'" + id + "'"), '缺少篩選項目 ' + id);
  }
  assert.ok(ui.includes('data-tc-view'));
  assert.ok(ui.includes("kpisEl.addEventListener('click'"));
  assert.ok(ui.includes('function applyView'));
  assert.ok(ui.includes('function isViewActive'));
  assert.match(css, /\.tc-kpi--btn \{ cursor: pointer/);
  assert.match(css, /\.tc-kpi--btn\.is-active/);
});

test('10. 起租日解析相容民國與西元格式，並嚴格分成 115年／116年以後／114年以前／無起租日', () => {
  for (const v of ['115/01/01', '115-01-01', '2026-01-01', '2026/01/01', '2026/1/1', '115.06.01']) {
    assert.equal(Core.leaseYearBucket({ sysLeaseStart: v }), 'y115', v);
  }
  for (const v of ['114/12/31', '114-12-31', '2025-12-31', '2025/12/31', '113/12/05']) {
    assert.equal(Core.leaseYearBucket({ sysLeaseStart: v }), 'before', v);
  }
  assert.equal(Core.leaseYearBucket({ sysLeaseStart: '116/01/01' }), 'y116');
  assert.equal(Core.leaseYearBucket({ sysLeaseStart: '2027-01-01' }), 'y116');
  assert.equal(Core.leaseYearBucket({ sysLeaseStart: '115/12/31' }), 'y115');
  assert.equal(Core.leaseYearBucket({ sysLeaseStart: '' }), 'none');
  assert.equal(Core.leaseYearBucket({}), 'none');
  assert.equal(Core.formatLeaseStartLabel('115/06/01'), '起租：115/06/01（115年）');
  assert.equal(Core.formatLeaseStartLabel('2026-02-01'), '起租：115/02/01（115年）');
  assert.equal(Core.formatLeaseStartLabel(''), '起租：—（無起租日）');
});

test('11. 起租年份篩選嚴格區分 115 年與 116 年，排序可由舊到新或由新到舊，無起租日一律排最後', () => {
  const rows = [
    { id: 1, matchStatus: 'type_mismatch', trackStatus: 'pending', source: '電服', address: 'a', sysLeaseStart: '115/06/01' },
    { id: 2, matchStatus: 'sales_mismatch', trackStatus: 'pending', source: '電服', address: 'b', sysLeaseStart: '2026-12-01' },
    { id: 3, matchStatus: 'both_mismatch', trackStatus: 'pending', source: '客服', address: 'c', sysLeaseStart: '116/01/01' },
    { id: 4, matchStatus: 'both_mismatch', trackStatus: 'pending', source: '客服', address: 'd', sysLeaseStart: '114/11/01' },
    { id: 5, matchStatus: 'ok', trackStatus: 'pending', source: '電服', address: 'e', sysLeaseStart: '115/09/01' },
    { id: 6, matchStatus: 'not_found', trackStatus: 'pending', source: '電服', address: 'f', sysLeaseStart: '' }
  ];
  assert.equal(Core.filterRows(rows, { tab: 'mismatch', year: 'y115' }).length, 2);
  assert.equal(Core.filterRows(rows, { tab: 'mismatch', year: 'y116' }).length, 1);
  assert.equal(Core.filterRows(rows, { tab: 'mismatch', year: 'before' }).length, 1);
  assert.equal(Core.filterRows(rows, { tab: 'mismatch', year: 'all' }).length, 4);
  assert.equal(Core.filterRows(rows, { tab: 'all', year: 'y115' }).length, 3);
  assert.ok(Core.filterRows(rows, { tab: 'all', year: 'y115' }).every((r) => Core.leaseYearBucket(r) === 'y115'));
  assert.deepEqual(Core.filterRows(rows, { tab: 'all', year: 'y116' }).map((r) => r.id), [3]);
  assert.equal(Core.filterRows(rows, { tab: 'all', year: 'all' }).length, 6);
  assert.equal(Core.filterRows(rows, { tab: 'not_found', year: 'y115' }).length, 0);
  assert.equal(Core.filterRows(rows, { tab: 'mismatch', kind: 'both', year: 'y115' }).length, 0);
  assert.equal(Core.filterRows(rows, { tab: 'mismatch', kind: 'both', year: 'y116' }).length, 1);
  const all = Core.filterRows(rows, { tab: 'all', year: 'all' });
  assert.deepEqual(Core.sortByLeaseStart(all, 'asc').map((r) => r.id), [4, 1, 5, 2, 3, 6]);
  assert.deepEqual(Core.sortByLeaseStart(all, 'desc').map((r) => r.id), [3, 2, 5, 1, 4, 6]);
  assert.equal(Core.sortByLeaseStart(Core.filterRows(rows, { tab: 'all', year: 'y115' }), 'asc')[0].sysLeaseStart, '115/06/01');
});

test('12. 頁面有起租年份篩選，預設純 115 年，統計與篩選筆數隨年份聯動，卡片顯示起租日', () => {
  const ui = fs.readFileSync(path.join(process.cwd(), 'js/admin-tele-compare.js'), 'utf8');
  const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  assert.ok(html.includes('id="tc-years"'));
  assert.ok(ui.includes("year: 'y115'"));
  assert.ok(ui.includes("'115年（2026）'"));
  assert.ok(ui.includes("'116年以後（2027~）'"));
  assert.ok(ui.includes("'全部年份'"));
  assert.ok(ui.includes("'114年以前（~2025）'"));
  assert.ok(ui.includes('data-tc-year'));
  assert.ok(ui.includes('year: state.year'));
  assert.ok(ui.includes('formatLeaseStartLabel'));
  assert.ok(ui.includes('sortByLeaseStart'));
  assert.ok(ui.includes("leaseSort: 'asc'"));
  assert.ok(ui.includes('data-tc-sort'));
  assert.ok(html.includes('admin-tele-compare.js?v=20261219-tc6'));
});

test('13. 四個起租年份選項獨立，預設由舊到新，排序切換按鈕存在且匯出同步', () => {
  const ui = fs.readFileSync(path.join(process.cwd(), 'js/admin-tele-compare.js'), 'utf8');
  const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  assert.ok(!ui.includes('115年起租（2026~）'));
  assert.ok(ui.includes("'由舊到新 ↑'"));
  assert.ok(ui.includes("'由新到舊 ↓'"));
  assert.ok(ui.includes('[data-tc-year], [data-tc-sort]'));
  assert.ok(html.includes('./css/admin-tele-compare.css?v=20261219-tc6'));
});
