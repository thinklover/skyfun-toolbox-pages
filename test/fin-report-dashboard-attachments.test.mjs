/* 2026-12-21 財務回報後台附件欄：由擠成圓球的實心綠膠囊 → 小圓角檔案清單（分類小標＋檔名省略號＋title）
 * node --test test/fin-report-dashboard-attachments.test.mjs   （FIN_WT 可指定工作目錄） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.FIN_WT || path.join(here, '..');
const HTML = fs.readFileSync(path.join(WT, 'admin/fin-report-dashboard.html'), 'utf8');

function cssRule(selector) {
  const re = new RegExp('(?:^|[}\\s])' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'm');
  const m = HTML.match(re);
  return m ? m[1] : null;
}
function extractFn(name) {
  const start = HTML.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name + ' 應存在');
  let i = HTML.indexOf('{', start), depth = 0;
  for (; i < HTML.length; i++) {
    if (HTML[i] === '{') depth++;
    else if (HTML[i] === '}' && --depth === 0) break;
  }
  return HTML.slice(start, i + 1);
}
const filesHtml = new Function(extractFn('esc') + '\n' + extractFn('filesHtml') + '\nreturn filesHtml;')();

test('.atts a 不再是 999px 膠囊，改小圓角＋細邊框', () => {
  const rule = cssRule('.atts a');
  assert.ok(rule, '.atts a 規則應存在');
  assert.doesNotMatch(rule, /border-radius:\s*999px/);
  assert.match(rule, /border-radius:\s*[6-8]px/);
  assert.match(rule, /border:\s*1px solid/);
  assert.doesNotMatch(rule, /color:\s*#fff\b/, '不應再是白字實心底');
});

test('.atts 垂直堆疊、附件欄有最小/最大寬度、檔名省略號', () => {
  const atts = cssRule('.atts');
  assert.match(atts, /flex-direction:\s*column/);
  const col = cssRule('.case-table .col-files');
  assert.match(col, /min-width:\s*11rem/);
  assert.match(col, /max-width:\s*16rem/);
  const name = cssRule('.atts .att-name');
  assert.match(name, /overflow:\s*hidden/);
  assert.match(name, /text-overflow:\s*ellipsis/);
  assert.match(name, /white-space:\s*nowrap/);
  assert.ok(/\.atts a:hover[^{]*\{[^}]*background/.test(HTML), 'hover 應有底色回饋');
});

test('filesHtml：分類小標＋檔名、title 完整檔名、保留 href/target/download', () => {
  const out = filesHtml([{ name: '身分證｜王小明正面.jpg', url: 'https://x/a?b=1&c=2' }]);
  assert.match(out, /^<div class="atts">/);
  assert.match(out, /href="https:\/\/x\/a\?b=1&amp;c=2"/);
  assert.match(out, /target="_blank"/);
  assert.match(out, /rel="noopener"/);
  assert.match(out, /download="身分證｜王小明正面\.jpg"/);
  assert.match(out, /title="身分證｜王小明正面\.jpg"/);
  assert.match(out, /<span class="att-cat">身分證<\/span>/);
  assert.match(out, /<span class="att-name">王小明正面\.jpg<\/span>/);
});

test('filesHtml：無分隔符整串當檔名；跳脫；空清單', () => {
  const out = filesHtml([{ name: 'a"<b>.pdf', url: '/f' }, {}]);
  assert.doesNotMatch(out, /att-cat/);
  assert.match(out, /<span class="att-name">a&quot;&lt;b&gt;\.pdf<\/span>/);
  assert.match(out, /title="a&quot;&lt;b&gt;\.pdf"/);
  assert.match(out, /download="附件"/);
  assert.match(out, /<span class="att-name">下載<\/span>/);
  assert.equal(filesHtml([]), '—');
  assert.equal(filesHtml(null), '—');
});

test('filesHtml 同時用於表格列與明細展開區', () => {
  assert.ok((HTML.match(/filesHtml\(/g) || []).length >= 3);
  assert.match(HTML, /<td class="col-files">' \+ filesHtml\(/);
  assert.match(HTML, /<div class="col-files">' \+ filesHtml\(activeRow\.files\)/);
});
