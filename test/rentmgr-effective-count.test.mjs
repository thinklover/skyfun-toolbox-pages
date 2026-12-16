import test from 'node:test';
import assert from 'node:assert/strict';
import { canonCity, isEffective, summarize } from '../workers/skyfun-effective-cases/src/count.js';

test('縣市名稱臺與台視為同一縣市', function () {
  assert.equal(canonCity('臺北市'), '台北市');
  assert.equal(canonCity('新竹縣'), '新竹縣');
  assert.equal(canonCity('新竹'), '');
});

test('已生效開頭才計入，同一地址只算一件', function () {
  var summary = summarize([
    { st: '已生效', city: '臺中市', addr: '台中市西屯區 朝馬路 1 號', n: 'A' },
    { st: '已生效(更換房東客)', city: '台中市', addr: '台中市西屯區朝馬路1號', n: 'B' },
    { st: '待產編', city: '台北市', addr: '台北市中山區一號', n: 'C' },
    { st: '已生效', city: '高雄市', addr: '', n: 'D1' },
    { st: '已生效', city: '高雄市', addr: '', n: 'D1' }
  ], { fetchedAt: '2026-12-16T00:00:00.000Z', n: 5, leaseRange: { start: '113/01/01', end: '116/12/31' } });
  assert.equal(summary.ok, true);
  assert.equal(summary.total, 2);
  var central = summary.regions.find(function (r) { return r.id === 'central'; });
  var south = summary.regions.find(function (r) { return r.id === 'south'; });
  assert.equal(central.cities.find(function (c) { return c.city === '台中市'; }).n, 1);
  assert.equal(south.cities.find(function (c) { return c.city === '高雄市'; }).n, 1);
  assert.equal(isEffective('已停用'), false);
});
