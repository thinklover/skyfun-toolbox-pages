#!/usr/bin/env node
/**
 * 把「各地區 KPI 快照」的算法從 build.js 與 mgr-report/app.js 自動產生成 Worker 可直接 import 的模組，
 * 讓 Worker 每天早上算出來的數字與 build.js 手動重建完全同一套（build.js 是唯一的算法來源）。
 *
 *   node scripts/mgr-kpi-snapshot/gen-worker.js          產生 workers/skyfun-mgr-report/src/kpi-*.generated.js
 *   node scripts/mgr-kpi-snapshot/gen-worker.js --check  只檢查產生檔是否與 build.js／app.js 同步（不同步會 exit 1）
 *
 * 做法（Worker 不能 eval／jsdom，所以在產生時就把程式文字擺好）：
 *   1) kpi-core.generated.js：build.js 從「const g = w.__gt」到「fs.writeFileSync」之間的整段計算，包成 computeSnapshot()。
 *   2) kpi-engine.generated.js：build.js 內對 app.js 的三段修補（續存包租、已續約、__gt 匯出清單）套到 mgr-report/app.js，
 *      包成 createEngine()；在畫面渲染（renderNav）之前就回傳 __gt，所以不會跑任何畫面程式。
 * build.js 改算法（例如再媒合）之後，重跑這支即可；錨點找不到會直接報錯，不會默默產生錯的檔。
 */
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const BUILD = fs.readFileSync(path.join(__dirname, 'build.js'), 'utf8');
const APP = fs.readFileSync(path.join(ROOT, 'mgr-report', 'app.js'), 'utf8');
const OUT_DIR = path.join(ROOT, 'workers', 'skyfun-mgr-report', 'src');
const die = m => { console.error('gen-worker: ' + m); process.exit(1); };
const between = (text, a, b, label) => {
  const i = text.indexOf(a); if (i < 0) die('找不到錨點 ' + label + '：' + a);
  const j = b ? text.indexOf(b, i) : text.length; if (j < 0) die('找不到錨點 ' + label + '（結尾）：' + b);
  return { start: i, end: j, text: text.slice(i, j) };
};

/* 1) 計算核心 */
const core = between(BUILD, 'const g = w.__gt;', 'fs.writeFileSync(OUT', 'core');
if (/\brd\(|\bfs\.|\bDUMP\b|\barr\b/.test(core.text)) die('核心段用到檔案或 arrears（rd／fs／DUMP／arr），需要先在 Worker 補上輸入再重新產生');
const LOOP_OLD = 'for (let m = 1; m <= 12; m++) {';
if (core.text.split(LOOP_OLD).length !== 2) die('找不到月份迴圈錨點：' + LOOP_OLD + '（Worker 版只算 fromMonth 之後的月份，省 CPU 與記憶體）');
core.text = core.text.replace(LOOP_OLD, 'for (let m = input.fromMonth || 1; m <= 12; m++) {');
const SNAP_OLD = 'generatedAt: new Date().toISOString(),';
if (core.text.split(SNAP_OLD).length !== 2) die('找不到快照輸出錨點：' + SNAP_OLD);
core.text = core.text.replace(SNAP_OLD, SNAP_OLD + ' fromMonth: input.fromMonth || 1,');
const coreModule = `/* 自動產生，請勿手改。來源：scripts/mgr-kpi-snapshot/build.js（算法）。重新產生：node scripts/mgr-kpi-snapshot/gen-worker.js */
export function computeSnapshot(input) {
  const w = { __gt: input.g };
  const YEAR = input.YEAR, OFFICIAL = input.OFFICIAL, ABNORMAL_YES = input.ABNORMAL_YES;
  const ex = input.ex, meta = input.meta, ren = input.ren;
  const process = { stderr: { write: function (s) { if (input.log) input.log(String(s)); } }, exit: function (c) { throw new Error('build core exit ' + c); } };
${core.text.replace(/^/gm, '  ')}
  return snap;
}
`;

/* 2) 管報引擎（套 build.js 的修補） */
const patch = between(BUILD, 'const KEEP_OLD =', 'src = src.replace(DONE_OLD, DONE_NEW);', 'patch').text + 'src = src.replace(DONE_OLD, DONE_NEW);';
const gt = BUILD.match(/window\.__gt=\{[^}]*\};/); if (!gt) die('找不到 window.__gt 匯出清單');
const stubProcess = { exit: function (c) { throw new Error('patch failed exit ' + c); } };
let src = new Function('src', 'process', 'console', patch + '\nreturn src;')(APP, stubProcess, console);
const head = '(() => {\n';
if (!src.startsWith(head)) die('app.js 開頭不是 (() => {');
const tail = src.lastIndexOf('})();'); if (tail < 0) die('app.js 結尾找不到 })();');
const cut = src.indexOf('\n  renderNav();\n'); if (cut < 0) die('app.js 找不到 renderNav() 錨點（畫面渲染起點）');
let body = src.slice(head.length, tail);
const cutIn = body.indexOf('\n  renderNav();\n');
body = body.slice(0, cutIn) + '\n  ' + gt[0] + '\n  return window.__gt;\n' + body.slice(cutIn);
const engineModule = `/* 自動產生，請勿手改。來源：mgr-report/app.js + scripts/mgr-kpi-snapshot/build.js 的修補。重新產生：node scripts/mgr-kpi-snapshot/gen-worker.js */
/* eslint-disable */
export function createEngine(window, document, localStorage, location, Chart, ClipboardItem, requestAnimationFrame) {
${body}
}
`;

const files = { 'kpi-core.generated.js': coreModule, 'kpi-engine.generated.js': engineModule };
if (process.argv.includes('--check')) {
  let bad = 0;
  for (const [f, t] of Object.entries(files)) {
    let cur = ''; try { cur = fs.readFileSync(path.join(OUT_DIR, f), 'utf8'); } catch (e) {}
    if (cur !== t) { console.error('不同步：' + f); bad += 1; }
  }
  if (bad) { console.error('請執行 node scripts/mgr-kpi-snapshot/gen-worker.js'); process.exit(1); }
  console.log('kpi-*.generated.js 與 build.js／app.js 同步'); process.exit(0);
}
for (const [f, t] of Object.entries(files)) { fs.writeFileSync(path.join(OUT_DIR, f), t); console.log('wrote ' + f + ' (' + t.length + ' bytes)'); }
