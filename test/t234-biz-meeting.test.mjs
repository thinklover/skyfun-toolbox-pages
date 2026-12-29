/* T-234（正式版）業務週會三份資料上架：新增 1228（6 頁）、1214（8 頁）兩筆簡報與繼承系統表暨押金返還切結同意書
 * node --test test/t234-biz-meeting.test.mjs */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = path.join(here, '..');
const WM = path.join(WT, 'docs/weekly-meeting');
const read = (p) => fs.readFileSync(path.join(WT, p), 'utf8');

const manifest = JSON.parse(read('docs/weekly-meeting/manifest.json'));
const section = (id) => manifest.sections.find((s) => s.id === id);
const byDateDesc = (items) => items.slice().sort((a, b) => String(b.sortDate).localeCompare(String(a.sortDate)));
const PDF = '星鴻_1151227_繼承系統表暨押金返還切結同意書.pdf';

test('manifest 可解析且 updatedAt 為 2026-12-27', () => {
  assert.equal(manifest.updatedAt, '2026-12-27');
  assert.ok(section('weekly-slides'));
  assert.ok(section('forms'));
});

test('weekly-slides：前兩筆為 1228（6 頁）與 1214（8 頁），無重複', () => {
  const raw = section('weekly-slides').items;
  // 新增在 items 最前面
  assert.equal(raw[0].title, '1228業務週會');
  assert.equal(raw[1].title, '1214業務週會');
  assert.equal(raw[2].title, '1130業務週會', '既有 1130 條目應緊接在後');

  const items = byDateDesc(raw);
  const [a, b] = items;
  assert.equal(a.sortDate, '2026-12-28');
  assert.equal(a.dateLabel, '115/12/28');
  assert.equal(a.title, '1228業務週會');
  assert.equal(a.slidesDir, './files/1228業務週會');
  assert.equal(a.slideCount, 6);
  assert.equal(a.slideVer, '20261228-t234');
  assert.deepEqual(a.slidePages, [2, 3, 4, 5, 6]);
  assert.equal(a.subtitle.split('\n').length, 5);
  assert.ok(a.keywords.startsWith('1228 '));
  assert.match(a.keywords, /切結書/);

  assert.equal(b.sortDate, '2026-12-14');
  assert.equal(b.dateLabel, '115/12/14');
  assert.equal(b.title, '1214業務週會');
  assert.equal(b.slidesDir, './files/1214業務週會');
  assert.equal(b.slideCount, 8);
  assert.equal(b.slideVer, '20261214-t234');
  assert.deepEqual(b.slidePages, [2, 3, 4, 5, 6, 7, 8]);
  assert.equal(b.subtitle.split('\n').length, 7);
  assert.ok(b.keywords.startsWith('1214 '));
  assert.ok(!/\b1228\b/.test(b.keywords));

  const is1214 = (i) => /1214|12\/14/.test(`${i.title}|${i.dateLabel}|${i.slidesDir || ''}`) || i.sortDate === '2026-12-14';
  assert.equal(items.filter(is1214).length, 1);
  const is1228 = (i) => /1228|12\/28/.test(`${i.title}|${i.dateLabel}|${i.slidesDir || ''}`) || i.sortDate === '2026-12-28';
  assert.equal(items.filter(is1228).length, 1);
});

test('slide 資料夾：1228 只有 01～06.jpg；1214 有 01～08.jpg', () => {
  const list = (d) => fs.readdirSync(path.join(WM, 'files', d)).sort();
  const seq = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(2, '0')}.jpg`);
  assert.deepEqual(list('1228業務週會'), seq(6));
  assert.deepEqual(list('1214業務週會'), seq(8));
});

test('forms：第一筆為繼承系統表暨押金返還切結同意書，檔案存在', () => {
  const [first] = byDateDesc(section('forms').items);
  assert.equal(first.title, '繼承系統表暨押金返還切結同意書');
  assert.equal(first.sortDate, '2026-12-27');
  assert.equal(first.dateLabel, '115/12/27');
  assert.equal(first.file, `./files/${PDF}`);
  assert.ok(fs.statSync(path.join(WM, first.file)).size > 0);
  assert.equal(section('forms').items[0].title, first.title);
  assert.equal(section('forms').items[1].title, '人員登錄及配置異動同意書（合併版）');
});

test('搜尋索引：node 載入後 window.SITE_FILE_SEARCH_INDEX 可用並含三筆，位置正確', () => {
  const ctx = { window: {} };
  vm.runInNewContext(read('js/site-file-search-index.js'), ctx);
  const idx = ctx.window.SITE_FILE_SEARCH_INDEX;
  assert.ok(Array.isArray(idx) && idx.length > 10);

  const i1228 = idx.findIndex((x) => x.file === './docs/weekly-meeting/?v=20261228-t234&open=1228業務週會');
  const i1214 = idx.findIndex((x) => x.file === './docs/weekly-meeting/?v=20261228-t234&open=1214業務週會');
  const i1130 = idx.findIndex((x) => x.file === './docs/weekly-meeting/?v=20261208-cv2&open=1130業務週會');
  const iPdf = idx.findIndex((x) => x.file === `./docs/weekly-meeting/files/${PDF}`);
  const iMerge = idx.findIndex((x) => x.title === '人員登錄及配置異動同意書（合併版）');
  assert.ok(i1228 >= 0 && i1214 === i1228 + 1, '1228 應在 1214 前一筆');
  assert.equal(i1130, i1214 + 1, '兩筆新簡報應在 1130 那筆之前');
  assert.ok(iPdf >= 0 && iMerge === iPdf + 1, '切結書應在合併版同意書之前');

  assert.equal(idx[i1228].title, '115/12/28 1228業務週會（僅預覽）');
  assert.equal(idx[i1228].category, '檔案 · 預覽 · 業務周會');
  assert.match(idx[i1228].keywords, /春節大禮包/);
  assert.equal(idx[i1214].title, '115/12/14 1214業務週會（僅預覽）');
  assert.equal(idx[i1214].category, '檔案 · 預覽 · 業務周會');
  assert.match(idx[i1214].keywords, / 1214 /);
  assert.ok(!/1228/.test(idx[i1214].keywords));
  assert.equal(idx[iPdf].title, '繼承系統表暨押金返還切結同意書（1151227）');
  assert.equal(idx[iPdf].category, '檔案 · PDF · 業務周會');
  assert.ok(!idx.some((x) => /t23[1-3]/.test(x.file)), '不應含測試版 t231～t233 連結');
  assert.ok(fs.existsSync(path.join(WT, idx[iPdf].file)));
});

test('index.html 版本號含 -t234（正式版無 t231）', () => {
  const html = read('index.html');
  // T-272 新增業務獎金辦法搜尋項目後，版本號在 -t234 後再加 -t272
  assert.ok(html.includes('./js/site-file-search-index.js?v=20261214-mrg1-t234-t272"'));
  assert.ok(html.includes('./docs/weekly-meeting/?v=20261209-star6-t234"'));
  assert.ok(!html.includes('./js/site-file-search-index.js?v=20261214-mrg1"'));
  assert.ok(!html.includes('./docs/weekly-meeting/?v=20261209-star6"'));
  assert.ok(!/-t23[123]\b/.test(html), '不應帶入測試版 t231／t232／t233 版本號');
});

test('不帶入測試版專屬內容', () => {
  assert.ok(!fs.existsSync(path.join(WT, 'js/admin-weekly-quiz-1221-preview-keys.js')));
  const blob = [read('index.html'), read('js/site-file-search-index.js'), read('docs/weekly-meeting/manifest.json')].join('\n');
  assert.ok(!/-t23[123]\b/.test(blob));
  assert.ok(!/admin-weekly-quiz-1221-preview-keys/.test(blob));
});
