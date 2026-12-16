import test from 'node:test';
import assert from 'node:assert/strict';
import { canonCity, isEffective, summarize } from '../workers/skyfun-effective-cases/src/count.js';

test('縣市名稱臺與台視為同一縣市', function () {
  assert.equal(canonCity('臺北市'), '台北市');
  assert.equal(canonCity('新竹縣'), '新竹縣');
  assert.equal(canonCity('新竹'), '');
});

test('只算代管欄為公司，包租與轉租同地址算一件', function () {
  var summary = summarize([
    { st: '已生效', sl: '祁承文', mg: '公司', ct: '包租', city: '臺中市', addr: '台中市西屯區 朝馬路 1 號', n: 'A' },
    { st: '已生效(更換房東客)', sl: '許雅昀', mg: '公司', ct: '轉租', city: '台中市', addr: '台中市西屯區朝馬路1號', n: 'B' },
    { st: '已生效', sl: '公司', mg: '公司', ct: '代管', city: '臺中市', addr: '台中市西屯區朝馬路1號', n: 'B2' },
    { st: '已生效', sl: '王小明', mg: '王小明', ct: '代管', city: '台北市', addr: '台北市中山區一號', n: 'C' },
    { st: '待產編', sl: '公司', mg: '公司', ct: '代管', city: '台北市', addr: '台北市大安區二號', n: 'D' },
    { st: '已生效', sl: '吳國揚', mg: '公司', ct: '代管', city: '基隆市', addr: '基隆市安樂區三號', n: 'E' },
    { st: '已生效', sl: '公司', mg: '張孟超', ct: '代管', city: '高雄市', addr: '高雄市前鎮區四號', n: 'F' }
  ], { fetchedAt: '2026-12-16T00:00:00.000Z', n: 7, leaseRange: { start: '113/01/01', end: '116/12/31' } });
  assert.equal(summary.ok, true);
  assert.equal(summary.total, 3);
  var central = summary.regions.find(function (r) { return r.id === 'central'; });
  var south = summary.regions.find(function (r) { return r.id === 'south'; });
  assert.equal(central.cities.find(function (c) { return c.city === '台中市'; }).n, 2);
  assert.equal(summary.regions.find(function (r) { return r.id === 'north'; }).cities.find(function (c) { return c.city === '基隆市'; }).n, 1);
  assert.equal(south.cities.find(function (c) { return c.city === '高雄市'; }).n, 0);
  assert.equal(isEffective('已停用'), false);
});
