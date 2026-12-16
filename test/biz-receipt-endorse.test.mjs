import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const code = readFileSync(new URL('../js/biz-receipt-endorse.js', import.meta.url), 'utf8');
const sandbox = {
  document: { getElementById() { return null; } }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const normalize = sandbox.BizReceiptEndorse.normalizeReceiptEndorse;

const base = {
  supervisor: '王小明',
  address: '台北市 中山區 一號',
  lessor: '陳房東',
  lessee: '林房客',
  endorseDate: '2026-12-16',
  endorseTime: '14:30',
  note: ''
};

test('合法欄位保留地址中間空白', () => {
  const res = normalize(base);
  assert.equal(res.ok, true);
  assert.equal(res.payload.address, '台北市 中山區 一號');
  assert.equal(res.payload.note, undefined);
});

test('缺照會主管', () => {
  const res = normalize({ ...base, supervisor: '王' });
  assert.equal(res.ok, false);
  assert.match(res.error, /照會主管/);
});

test('缺地址、出租人、承租人', () => {
  assert.match(normalize({ ...base, address: '   ' }).error, /地址/);
  assert.match(normalize({ ...base, lessor: '' }).error, /出租人/);
  assert.match(normalize({ ...base, lessee: '' }).error, /承租人/);
});

test('日期必須是實際存在的日期', () => {
  assert.equal(normalize({ ...base, endorseDate: '' }).ok, false);
  assert.equal(normalize({ ...base, endorseDate: '2026-02-31' }).ok, false);
  assert.equal(normalize({ ...base, endorseDate: '2026-12-16' }).ok, true);
});

test('照會時間必填，秒數會收成時分', () => {
  assert.match(normalize({ ...base, endorseTime: '' }).error, /照會時間/);
  assert.equal(normalize({ ...base, endorseTime: '25:00' }).ok, false);
  assert.equal(normalize({ ...base, endorseTime: '09:05:00' }).payload.endorseTime, '09:05');
});

test('備註有填才放進 payload', () => {
  const res = normalize({ ...base, note: '  已電話確認  ' });
  assert.equal(res.payload.note, '已電話確認');
});
