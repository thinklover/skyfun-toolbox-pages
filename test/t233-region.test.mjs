/**
 * T-233：實價登錄稽核「錯誤排行」把業務支援管理部依物件縣市拆成 KPI 地區；
 * T-233 後續：業務支援管理部（含各地區）不顯示處經理後綴，只顯示地區名稱。
 * 不連網、不連資料庫。直接從 js/admin-points.js 擷取分組函式原始碼執行；T-233 以前的原始鍵以 ORIG 內嵌重現。
 * 個資保護：任何輸出只印地區名稱與件數，不印地址、姓名。
 * 實際資料唯讀（若存在）：/workspace/t233-biz-support-region/lvr-rows.json（不複製）。
 * 執行：node --test test/t233-region.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SRC = read('js/admin-points.js');
const INDEX = read('index.html');
const ROWS_FILE = '/workspace/t233-biz-support-region/lvr-rows.json';
const FORBIDDEN = new RegExp('-' + 'preview\\.');

function extractUntilOfficeKey(src, startMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `找不到 ${startMarker}`);
  const fnAt = src.indexOf('function lvrAuditOfficeKey(r) {', start);
  assert.ok(fnAt >= 0, '找不到 lvrAuditOfficeKey');
  const end = src.indexOf('\n  }\n', fnAt);
  assert.ok(end > fnAt, 'lvrAuditOfficeKey 沒有結尾');
  return src.slice(start, end + 4);
}

function extractFn(src, name) {
  const start = src.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, `找不到 ${name}`);
  const end = src.indexOf('\n  }\n', start);
  assert.ok(end > start, `${name} 沒有結尾`);
  return src.slice(start, end + 4);
}

const NEW = new Function(
  `${extractUntilOfficeKey(SRC, 'const LVR_BIZ_SUPPORT_OFFICE')}\nreturn { lvrBizSupportRegion, lvrAuditOfficeRankName, lvrAuditOfficeKey };`
)();
/** T-233 以前的原始鍵（未拆地區） */
const ORIG = {
  lvrAuditOfficeKey: (r) => `${r.office || '（未填）'}｜處經理 ${r.officeManager || '（未填）'}`
};

const MONTH = new Function(
  `${extractFn(SRC, 'lvrAuditYm')}\n${extractFn(SRC, 'lvrAuditRowMonth')}\nreturn { lvrAuditYm, lvrAuditRowMonth };`
)();
const DEC = MONTH.lvrAuditYm('2026-12-15T04:00:00Z');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const VIEW = new Function(
  'esc',
  `${extractFn(SRC, 'lvrAuditCountMap')}\n${extractFn(SRC, 'lvrAuditRankTable')}\nreturn { lvrAuditCountMap, lvrAuditRankTable };`
)(esc);

const BIZ = '業務支援管理部';
const countBy = (rows, fn) => {
  const m = new Map();
  for (const r of rows) m.set(fn(r), (m.get(fn(r)) || 0) + 1);
  return m;
};
const sum = (m) => [...m.values()].reduce((s, n) => s + n, 0);
const isBiz = (r) => String(r.office || '').trim() === BIZ;
const drillRows = (rows, key) => rows.filter((r) => NEW.lvrAuditOfficeKey(r) === key);
const pct = (n, total) => `${((n / total) * 100).toFixed(1)}%`;

test('1. 業務支援管理部＋各縣市地址 → 業務支援管理部（地區）；臺／台都可辨識；不帶處經理', () => {
  const cases = [
    ['臺中市西屯區某路 1 號', '台中'], ['台中市北區某路 2 號', '台中'], ['臺北市大安區某路 3 號', '台北'],
    ['台北市信義區', '台北'], ['高雄市苓雅區', '高雄'], ['臺南市東區', '台南'], ['新北市板橋區', '新北'],
    ['基隆市', '基隆'], ['宜蘭縣羅東鎮', '宜蘭'], ['桃園市中壢區', '桃園'], ['新竹市東區', '新竹'],
    ['新竹縣竹北市', '新竹'], ['苗栗縣頭份市', '苗栗'], ['彰化縣員林市', '彰化'], ['南投縣草屯鎮', '南投'],
    ['雲林縣斗六市', '雲林'], ['嘉義市西區', '嘉義'], ['嘉義縣民雄鄉', '嘉義'], ['屏東縣屏東市', '屏東'],
    ['臺東縣臺東市', '台東'], ['花蓮縣花蓮市', '花蓮'], ['澎湖縣馬公市', '澎湖'], ['金門縣金城鎮', '金門'],
    ['連江縣南竿鄉', '連江'],
    ['台中市某路（原高雄市分案）', '台中'],
    ['  郵遞區號 407 臺中市西屯區', '台中']
  ];
  for (const [address, region] of cases) {
    assert.equal(NEW.lvrBizSupportRegion(address), region, `地區應為 ${region}`);
    for (const officeManager of ['', null, undefined, '王小明']) {
      const key = NEW.lvrAuditOfficeKey({ office: BIZ, officeManager, address });
      assert.equal(key, `${BIZ}（${region}）`);
      assert.ok(!key.includes('處經理') && !key.includes('（未填）') && !key.includes('｜'));
    }
  }
  assert.equal(NEW.lvrAuditOfficeKey({ office: ` ${BIZ} `, officeManager: 'X', address: '臺北市' }), `${BIZ}（台北）`);
});

test('2. 業務支援管理部＋無縣市／空地址 → 業務支援管理部（未分類），不帶處經理', () => {
  for (const address of ['', null, undefined, '某路 5 號', '中山路一段', '台中路 3 號']) {
    assert.equal(NEW.lvrBizSupportRegion(address), '');
    for (const officeManager of ['', '王小明']) {
      const key = NEW.lvrAuditOfficeKey({ office: BIZ, officeManager, address });
      assert.equal(key, `${BIZ}（未分類）`);
      assert.ok(!key.includes('處經理') && !key.includes('（未填）'));
    }
  }
});

test('3. 其他營業處的鍵與 T-233 以前逐字相同（有處經理／缺處經理維持原邏輯）', () => {
  const rows = [
    { office: '中一處', officeManager: '黃岳澤', address: '臺中市' },
    { office: '高一處', officeManager: '乙', address: '高雄市' },
    { office: '北四處', officeManager: '', address: '台北市' },
    { office: '', officeManager: '丙', address: '台南市' },
    { office: '', officeManager: '', address: '' },
    { office: null, officeManager: null, address: null },
    {}
  ];
  for (const r of rows) assert.equal(NEW.lvrAuditOfficeKey(r), ORIG.lvrAuditOfficeKey(r));
  assert.equal(NEW.lvrAuditOfficeKey({ office: '中一處', officeManager: '黃岳澤' }), '中一處｜處經理 黃岳澤');
  assert.equal(NEW.lvrAuditOfficeKey({ office: '北四處', officeManager: '' }), '北四處｜處經理 （未填）');
  assert.equal(NEW.lvrAuditOfficeKey({ office: '', officeManager: '' }), '（未填）｜處經理 （未填）');
  assert.equal(NEW.lvrAuditOfficeRankName({ office: '中一處' }), '中一處');
  assert.equal(NEW.lvrAuditOfficeKey({ office: '業務支援管理部二', officeManager: '甲' }), '業務支援管理部二｜處經理 甲');
});

const realRows = fs.existsSync(ROWS_FILE)
  ? (() => {
      const d = JSON.parse(fs.readFileSync(ROWS_FILE, 'utf8'));
      return Array.isArray(d) ? d : d.rows || [];
    })()
  : null;

for (const [label, pick] of [
  ['全期間', (rows) => rows],
  ['12 月', (rows) => rows.filter((r) => MONTH.lvrAuditRowMonth(r) === DEC)]
]) {
  test(`4. 實際資料（${label}）：總件數不變、業務支援管理部拆地區且不帶處經理、其他營業處不變`, { skip: !realRows && '無 lvr-rows.json' }, () => {
    const ranked = pick(realRows).filter((r) => (r.reviewStatus || 'pending') !== 'rejected');
    const orig = countBy(ranked, ORIG.lvrAuditOfficeKey);
    const after = countBy(ranked, NEW.lvrAuditOfficeKey);
    assert.equal(sum(orig), ranked.length);
    assert.equal(sum(after), ranked.length);
    const bizTotal = ranked.filter(isBiz).length;
    const bizAfter = [...after.entries()].filter(([k]) => k.startsWith(`${BIZ}（`));
    for (const [k] of bizAfter) {
      assert.match(k, new RegExp(`^${BIZ}（[^）]+）$`));
      assert.ok(!k.includes('處經理') && !k.includes('（未填）') && !k.includes('｜'));
    }
    assert.equal(bizAfter.reduce((s, [, n]) => s + n, 0), bizTotal);
    assert.ok(![...after.keys()].some((k) => k.startsWith(`${BIZ}｜`)));
    for (const [k, n] of orig) {
      if (k.startsWith(`${BIZ}｜`)) continue;
      assert.equal(after.get(k), n, '其他營業處件數應不變');
    }
    const pairs = VIEW.lvrAuditCountMap(ranked, NEW.lvrAuditOfficeKey);
    const html = VIEW.lvrAuditRankTable('營業處／處經理', '什麼處｜處經理是誰', pairs, ranked.length);
    for (const [k, n] of pairs) {
      assert.ok(html.includes(`<td>${esc(k)}</td>`));
      assert.ok(html.includes(`<td class="num">${pct(n, ranked.length)}</td>`));
    }
    console.log(`[t233] ${label} 排行 ${ranked.length} 件；業務支援管理部 ${bizTotal} 件：${bizAfter.sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join('、')}`);
  });
}

test('5. 展開明細：以新鍵過濾（合成資料），處經理有填／未填同地區合併，互不混入', () => {
  assert.match(SRC, /function lvrOfficeDrillHtml\(ranked, key\) \{\s*const rows = \(ranked \|\| \[\]\)\.filter\(\(r\) => lvrAuditOfficeKey\(r\) === key\);/);
  assert.match(SRC, /data-lvr-office="\$\{esc\(p\.label\)\}"/);
  const syn = [
    { office: BIZ, officeManager: '', address: '臺中市A' },
    { office: BIZ, officeManager: '王小明', address: '台中市B' },
    { office: BIZ, officeManager: '', address: '高雄市C' },
    { office: BIZ, officeManager: '', address: '某路' },
    { office: '中一處', officeManager: '黃岳澤', address: '臺中市D' },
    { office: '北四處', officeManager: '', address: '台北市E' }
  ];
  assert.equal(drillRows(syn, `${BIZ}（台中）`).length, 2);
  assert.equal(drillRows(syn, `${BIZ}（高雄）`).length, 1);
  assert.equal(drillRows(syn, `${BIZ}（未分類）`).length, 1);
  assert.equal(drillRows(syn, '中一處｜處經理 黃岳澤').length, 1);
  assert.equal(drillRows(syn, '北四處｜處經理 （未填）').length, 1);
});

test('6. 正式版：admin-points.js 所有 Worker 端點維持正式（無 -preview），index.html 版本號已更新', () => {
  assert.ok(!FORBIDDEN.test(SRC), 'admin-points.js 不可出現 -preview Worker');
  assert.ok(!SRC.includes('AUDIT_LOG_PREVIEW_BASE'));
  assert.ok(SRC.includes("'https://skyfun-arrears-rpa.dahwork123.workers.dev'"));
  assert.match(SRC, /res = await fetch\(`\$\{RPA_BASE\}\$\{path\}\?\$\{q\}`/);
  for (const m of SRC.matchAll(/https:\/\/[a-z0-9.-]+\.workers\.dev/g)) assert.ok(!FORBIDDEN.test(m[0] + '.'), m[0]);
  assert.match(INDEX, /<script src="\.\/js\/admin-points\.js\?v=20261228-prod1(?:-t241)?(?:-t243)?(?:-t252)?(?:-t260)?(?:-t258)?(?:-t259)?"><\/script>/);
});

test('不改動：卡片顯示原始 office｜處經理、停權仍以原始 office 統計', () => {
  assert.match(SRC, /\$\{esc\(r\.office \|\| ''\)\}｜處經理 \$\{esc\(r\.officeManager \|\| ''\)\}/);
  const suspendBlocks = SRC.match(/for \(const r of approved\.filter\(lvrCountsForSuspend\)\) \{[\s\S]*?const office = r\.office \|\| '（未填）';/g) || [];
  assert.ok(suspendBlocks.length >= 1);
  // lvrAuditOfficeKey：定義 1 處＋使用 3 處（drill 過濾、分析頁、簡報）
  assert.equal((SRC.match(/lvrAuditOfficeKey/g) || []).length, 4);
});
