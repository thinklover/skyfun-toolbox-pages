/* T-237（正式版）主管獎金專區：「營業處主管獎金制度」只保留 115/11/26（1151126版），移除 115/06/01、115/04/27、115/01/02 三筆舊公告
 * node --test test/t237-mgr-bonus.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const html = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');

const PDF = '營業處主管獎金制度1151126版.pdf';
const NEW_LABEL = '115/11/26｜營業處主管獎金制度（1151126版）';

function loadGroups() {
  const anchor = html.indexOf('id="page-manager-bonus"');
  assert.ok(anchor > 0, '找不到 page-manager-bonus');
  const start = html.indexOf('const GROUPS = [', anchor);
  assert.ok(start > 0, '找不到主管獎金專區 GROUPS');
  const end = html.indexOf('];', start);
  const src = html.slice(start + 'const GROUPS = '.length, end + 1);
  return JSON.parse(JSON.stringify(vm.runInNewContext('(' + src + ')')));
}

const groups = loadGroups();
const group = (title) => groups.find((g) => g.title === title);
const decode = (href) => decodeURIComponent(href);

test('「營業處主管獎金制度」群組只有 1 筆，且為 1151126 版並指向根目錄 PDF', () => {
  const g = group('營業處主管獎金制度');
  assert.ok(g, '群組不存在');
  assert.equal(g.items.length, 1);
  const [label, href] = g.items[0];
  assert.equal(label, NEW_LABEL);
  assert.equal(decode(href), './' + PDF);
});

test('三筆舊主管獎金制度公告已不在該群組', () => {
  const g = group('營業處主管獎金制度');
  const labels = g.items.map(([l]) => l);
  const hrefs = g.items.map(([, h]) => decode(h));
  for (const d of ['115/06/01', '115/04/27', '115/01/02']) {
    assert.ok(!labels.some((l) => l.startsWith(d)), `仍有 ${d} 項目`);
  }
  for (const f of ['公告_調整營業處主管獎金制度.pdf', '1150427 公告 營業處主管獎金制度.pdf', '1150102 公告 營業處主管獎金制度.pdf']) {
    assert.ok(!hrefs.some((h) => h.endsWith(f)), `仍連到 ${f}`);
  }
  // 整份 index.html 也不應再出現這三筆舊公告標籤
  assert.ok(!html.includes('115/06/01｜公告：調整營業處主管獎金制度'));
  assert.ok(!html.includes('115/04/27｜公告：營業處主管獎金制度'));
  assert.ok(!html.includes('115/01/02｜公告：營業處主管獎金制度'));
});

test('根目錄 1151126 版 PDF 存在且以 %PDF 開頭', () => {
  const p = path.join(WT, PDF);
  assert.ok(fs.existsSync(p), `${PDF} 不存在`);
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(4);
  fs.readSync(fd, buf, 0, 4, 0);
  fs.closeSync(fd);
  assert.equal(buf.toString('latin1'), '%PDF');
});

test('其他群組完好無損', () => {
  assert.deepEqual(groups.map((g) => g.title), ['營業處主管獎金制度', '特定地區獎金', '主管津貼、考核與管理辦法']);
  assert.deepEqual(group('特定地區獎金').items, [
    ['115/04/20｜公告：特定地區高專業務獎金辦法', './1150420%20公告%20特定地區高專業務獎金辦法.pdf']
  ]);
  const mgr = group('主管津貼、考核與管理辦法').items;
  assert.equal(mgr.length, 5);
  assert.ok(mgr.some(([l, h]) => l === '115/01/02｜公告：修訂儲備處經理考核' && h === './1150102%20公告%20修訂儲備處經理考核.pdf'));
  assert.deepEqual(mgr.map(([l]) => l), [
    '115/05/25｜公告：公司部門請款流程及範圍',
    '115/03/10｜公告：營業處經理審件補貼修訂',
    '115/01/02｜公告：修訂儲備處經理考核',
    '114/12/31｜公告：業務區協理管理津貼',
    '114/10/13｜公告：儲備處經理代管費獎勵方案'
  ]);
});

test('連結仍帶 data-policy-skip、密碼閘門腳本仍載入', () => {
  const anchor = html.indexOf('id="page-manager-bonus"');
  const block = html.slice(anchor, html.indexOf('</script>', html.indexOf('const GROUPS = [', anchor)));
  assert.ok(block.includes('data-policy-skip'));
  assert.ok(block.includes('./js/policy-doc-gate.js'));
});
