import test from 'node:test';
import assert from 'node:assert/strict';
import { canonCity, isEffective, summarize } from '../workers/skyfun-effective-cases/src/count.js';

test('縣市名稱臺與台視為同一縣市', function () {
  assert.equal(canonCity('臺北市'), '台北市');
  assert.equal(canonCity('新竹縣'), '新竹縣');
  assert.equal(canonCity('新竹'), '');
});

test('只算代管人員為公司，包租與轉租同地址算一件', function () {
  var summary = summarize([
    { st: '已生效', sl: '公司', ct: '包租', city: '臺中市', addr: '台中市西屯區 朝馬路 1 號', n: 'A' },
    { st: '已生效(更換房東客)', sl: '公司', ct: '轉租', city: '台中市', addr: '台中市西屯區朝馬路1號', n: 'B' },
    { st: '已生效', sl: '王小明', ct: '代管', city: '台北市', addr: '台北市中山區一號', n: 'C' },
    { st: '待產編', sl: '公司', ct: '代管', city: '台北市', addr: '台北市大安區二號', n: 'D' },
    { st: '已生效', sl: '公司', ct: '代管', city: '高雄市', addr: '高雄市前鎮區三號', n: 'E' }
  ], { fetchedAt: '2026-12-16T00:00:00.000Z', n: 5, leaseRange: { start: '113/01/01', end: '116/12/31' } });
  assert.equal(summary.ok, true);
  assert.equal(summary.total, 2);
  var central = summary.regions.find(function (r) { return r.id === 'central'; });
  var south = summary.regions.find(function (r) { return r.id === 'south'; });
  assert.equal(central.cities.find(function (c) { return c.city === '台中市'; }).n, 1);
  assert.equal(south.cities.find(function (c) { return c.city === '高雄市'; }).n, 1);
  assert.equal(isEffective('已停用'), false);
});
