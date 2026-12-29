// T-264：管報「擷取」截圖要包含全部已呈現內容
// 執行：node --test test/t264-mgr-screenshot.test.mjs
// 不連網、不需瀏覽器：從 mgr-report/app.js 抽出截圖輔助函式，用假 DOM 驗證邏輯。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.T264_ROOT || path.resolve(here, '..'));
const APP = readFileSync(path.join(ROOT, 'mgr-report/app.js'), 'utf8');
const LOADER = readFileSync(path.join(ROOT, 'mgr-report/loader.js'), 'utf8');
const HTML = readFileSync(path.join(ROOT, 'mgr-report/index.html'), 'utf8');

/** 依函式名稱抽出整段原始碼（大括號配對，略過字串與正規式內容不含大括號的情況） */
function extractFn(src, name) {
  const start = src.search(new RegExp(`(async\\s+)?function\\s+${name}\\s*\\(`));
  assert.ok(start >= 0, `找不到 ${name}`);
  let i = src.indexOf('{', src.indexOf(')', start));
  let depth = 0;
  let q = null;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '\\') { i++; continue; }
      if (ch === q) q = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('未閉合 ' + name);
}
const NAMES = ['snapCanvasLimits', 'snapPickScale', 'snapIsScroller', 'snapScrollAxes', 'snapClipsContent', 'snapWrapPlan', 'snapNoteTables', 'snapIsNoteRow', 'snapContentWidth', 'snapNoteAvail', 'snapNoteTablePlan', 'snapEstimateSize', 'snapFitNoteTables', 'snapExpandClone'];
const lib = new Function(NAMES.map(n => extractFn(APP, n)).join('\n') + `\nreturn { ${NAMES.join(', ')} };`)();

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1';

test('canvas 上限：桌機 Chrome 寬鬆、Safari / iOS 保守', () => {
  assert.deepEqual(lib.snapCanvasLimits(CHROME, 0), { maxSide: 32000, maxArea: 64000000 });
  assert.equal(lib.snapCanvasLimits(SAFARI, 0).maxArea, 16000000);
  assert.equal(lib.snapCanvasLimits(SAFARI, 5).maxArea, 16000000); // iPadOS 偽裝 Mac
  assert.equal(lib.snapCanvasLimits(IPHONE, 5).maxArea, 16000000);
});

test('scale：小圖維持 2，過大才降，且不超過上限', () => {
  const chrome = lib.snapCanvasLimits(CHROME, 0);
  const safari = lib.snapCanvasLimits(SAFARI, 0);
  assert.equal(lib.snapPickScale(1338, 900, chrome, 2), 2);
  assert.equal(lib.snapPickScale(1338, 900, safari, 2), 2);
  // 組織成員明細約 1470x7888：Chrome 仍可 scale 2
  assert.equal(lib.snapPickScale(1470, 7888, chrome, 2), 2);
  const cases = [[1470, 7888], [1166, 8126], [1338, 3539], [800, 40000], [5000, 5000]];
  for (const lim of [chrome, safari]) {
    for (const [w, h] of cases) {
      const s = lib.snapPickScale(w, h, lim, 2);
      assert.ok(s > 0 && s <= 2, `${w}x${h} scale=${s}`);
      const cw = Math.floor(w * s), ch = Math.floor(h * s);
      assert.ok(cw <= lim.maxSide && ch <= lim.maxSide, `邊長超限 ${cw}x${ch}`);
      assert.ok(cw * ch <= lim.maxArea, `面積超限 ${cw}x${ch}`);
    }
  }
  // Safari 下 1470x7888 必須降 scale（scale 2 = 46M px > 16.7M）
  assert.ok(lib.snapPickScale(1470, 7888, safari, 2) < 2);
  // 800x40000 單邊超過 32767 時一定降
  assert.ok(lib.snapPickScale(800, 40000, chrome, 2) < 1);
});

/* ---------- 假 DOM ---------- */
class FakeStyle {
  constructor() { this.map = {}; }
  setProperty(k, v, p) { this.map[k] = { v, p }; }
  removeProperty(k) { delete this.map[k]; }
  get(k) { return this.map[k] && this.map[k].v; }
}
class FakeEl {
  constructor(tag, opts = {}) {
    Object.assign(this, { tagName: tag, className: opts.className || '', text: opts.text || '', children: [], parentElement: null, scrollTop: opts.scrollTop || 0, scrollLeft: opts.scrollLeft || 0, colSpan: opts.colSpan || 1, cw: opts.cw });
    this.style = new FakeStyle();
    this.css = Object.assign({ overflowX: 'visible', overflowY: 'visible', position: 'static', display: 'block', flexDirection: 'row', borderLeftWidth: '0px', borderRightWidth: '0px', borderBottomWidth: '0px', paddingRight: '0px', paddingBottom: '0px' }, opts.css || {});
    this.box = Object.assign({ left: 0, top: 0, width: 100, height: 100, sw: null, sh: null }, opts.box || {});
  }
  add(c) { c.parentElement = this; this.children.push(c); return c; }
  _match(sel) {
    // 支援 *、tag、.cls、tag.cls1.cls2
    return sel.split(',').map(s => s.trim()).some(s => {
      if (s === '*') return true;
      const [tag, ...cls] = s.split('.');
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      return cls.every(c => (' ' + this.className + ' ').includes(' ' + c + ' '));
    });
  }
  contains(n) { for (let a = n; a; a = a.parentElement) if (a === this) return true; return false; }
  querySelectorAll(sel) {
    const out = [];
    const walk = n => n.children.forEach(c => { if (c._match(sel)) out.push(c); walk(c); });
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  get textContent() { return (this.text || '') + this.children.map(c => c.textContent).join(''); }
  _w() {
    const w = this.style.get('width');
    let v = this.box.width;
    if (typeof this.box.width === 'function') v = this.box.width(this);
    if (w && /px$/.test(w)) v = parseFloat(w);
    if (this.style.get('max-width') === '100%' && this.parentElement) v = Math.min(v, this.parentElement._w());
    return v;
  }
  _h() {
    if (this.style.get('height') === 'auto' || this.style.get('max-height') === 'none') return Math.max(this.box.height, this.box.sh || 0);
    return this.box.height;
  }
  get clientWidth() { return this._w(); }
  get clientHeight() { return this._h(); }
  get scrollWidth() {
    if (this.box.sw != null) return Math.max(this.box.sw, this._w());
    return Math.max(this._w(), ...this.children.map(c => c.box.left + c._w() - this.box.left));
  }
  get scrollHeight() {
    if (this.box.sh != null) return Math.max(this.box.sh, this._h());
    return Math.max(this._h(), ...this.children.map(c => c.box.top + c._h() - this.box.top));
  }
  getBoundingClientRect() {
    const w = this._w(), h = this._h();
    return { left: this.box.left, top: this.box.top, width: w, height: h, right: this.box.left + w, bottom: this.box.top + h };
  }
}
// computed style = class 樣式 + clone 內寫入的 inline !important（overflow 簡寫展開成 X/Y）
const fakeWin = {
  getComputedStyle: n => {
    const out = Object.assign({}, n.css);
    for (const [k, { v }] of Object.entries(n.style.map)) {
      if (k === 'overflow') { out.overflowX = v; out.overflowY = v; continue; }
      out[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
    }
    return out;
  },
  // Range 量內容寬度：cw（內容單行寬）優先，否則用元素寬
  document: {
    createRange: () => {
      let node = null;
      return {
        selectNodeContents: n => { node = n; },
        getBoundingClientRect: () => ({ width: node.cw != null ? node.cw : node._w() })
      };
    }
  }
};

function buildCard() {
  // 卡片 1166 寬；表格捲動容器內容 1338 寬、2000 高（容器 512 高）；sticky 表頭/欄位；省略號與進度條
  const root = new FakeEl('ARTICLE', { css: { overflowX: 'hidden', overflowY: 'hidden', paddingRight: '16px' }, box: { left: 0, width: 1166, height: 700 } });
  const wrap = root.add(new FakeEl('DIV', { css: { overflowX: 'auto', overflowY: 'auto' }, box: { left: 16, width: 1134, height: 512, sw: 1338, sh: 2000 }, scrollTop: 300, scrollLeft: 120 }));
  const table = wrap.add(new FakeEl('TABLE', { box: { left: 16, width: 1338, height: 2000 } }));
  const th = table.add(new FakeEl('TH', { css: { position: 'sticky' }, box: { width: 80, height: 30 } }));
  const td = table.add(new FakeEl('TD', { css: { position: '-webkit-sticky' }, box: { width: 80, height: 30 } }));
  const ellipsis = root.add(new FakeEl('SPAN', { css: { overflowX: 'hidden', overflowY: 'hidden' }, box: { width: 100, height: 20, sw: 300 } }));
  const bar = root.add(new FakeEl('DIV', { css: { overflowX: 'hidden', overflowY: 'hidden' }, box: { width: 200, height: 8, sw: 260 } }));
  const noOverflow = root.add(new FakeEl('DIV', { css: { overflowX: 'auto', overflowY: 'auto' }, box: { width: 500, height: 200, sw: 500, sh: 200 } }));
  const textarea = root.add(new FakeEl('TEXTAREA', { css: { overflowX: 'auto', overflowY: 'auto' }, box: { width: 300, height: 60, sw: 300, sh: 400 } }));
  return { root, wrap, table, th, td, ellipsis, bar, noOverflow, textarea };
}

test('clone 展開：捲動容器全展開、根元素加寬、sticky 取消', () => {
  const t = buildCard();
  const info = lib.snapExpandClone(t.root, fakeWin);
  assert.equal(info.expanded, 1);
  assert.equal(info.sticky, 2);
  assert.equal(t.wrap.style.get('overflow'), 'visible');
  assert.equal(t.wrap.style.get('max-height'), 'none');
  assert.equal(t.wrap.style.get('height'), 'auto');
  assert.equal(t.wrap.style.get('width'), '1338px');
  assert.equal(t.wrap.scrollTop, 0);
  assert.equal(t.wrap.scrollLeft, 0);
  // 根元素加寬到可容納最右欄 + 右 padding
  assert.ok(info.widened);
  const rr = t.root.getBoundingClientRect();
  assert.ok(rr.right - 16 >= t.wrap.getBoundingClientRect().right, `root ${rr.right} < 表格右緣`);
  assert.equal(t.root.style.map.width.p, 'important');
  // sticky 改 relative 且 inset 清除（!important 才能蓋過 sticky !important）
  for (const n of [t.th, t.td]) {
    assert.deepEqual(n.style.map.position, { v: 'relative', p: 'important' });
    assert.equal(n.style.get('left'), 'auto');
    assert.equal(n.style.get('top'), 'auto');
  }
});

test('clone 展開：不動省略號、進度條、無溢出容器、textarea', () => {
  const t = buildCard();
  lib.snapExpandClone(t.root, fakeWin);
  for (const n of [t.ellipsis, t.bar, t.noOverflow, t.textarea, t.table]) {
    assert.deepEqual(n.style.map, {}, n.tagName + ' 不應被修改');
  }
});

test('clone 展開：沒有溢出的卡片完全不改', () => {
  const root = new FakeEl('ARTICLE', { box: { width: 600, height: 300 } });
  root.add(new FakeEl('CANVAS', { box: { width: 560, height: 260 } }));
  root.add(new FakeEl('DIV', { css: { overflowX: 'auto', overflowY: 'hidden' }, box: { width: 560, height: 30, sw: 560 } }));
  const info = lib.snapExpandClone(root, fakeWin);
  assert.equal(info.expanded, 0);
  assert.equal(info.widened, false);
  assert.deepEqual(root.style.map, {});
  root.children.forEach(c => assert.deepEqual(c.style.map, {}));
});

test('clone 展開：只能水平捲動（overflow-y hidden）時只加寬、不改 overflow', () => {
  const root = new FakeEl('DIV', { box: { width: 400, height: 200 } });
  const s = root.add(new FakeEl('DIV', { css: { overflowX: 'auto', overflowY: 'hidden' }, box: { width: 400, height: 100, sw: 700 } }));
  lib.snapExpandClone(root, fakeWin);
  assert.equal(s.style.get('overflow'), undefined);
  assert.equal(s.style.get('width'), '701px');
  assert.equal(s.style.get('height'), undefined);
  assert.ok(root.getBoundingClientRect().right >= 701);
});

test('估計尺寸：含捲動容器的隱藏寬高', () => {
  const t = buildCard();
  const est = lib.snapEstimateSize(t.root, fakeWin);
  assert.equal(est.w, 1166 + (1338 - 1134));
  assert.ok(est.h >= 700 + (2000 - 512));
});

test('overflow hidden 裁到表格（.month-wrap）：展開並加寬根元素，進度條不動', () => {
  // 1366px 下 .month-card 寬 836、table.month-cmp 右緣 892
  const root = new FakeEl('ARTICLE', { css: { paddingRight: '14px' }, box: { left: 0, width: 836, height: 400 } });
  const wrap = root.add(new FakeEl('DIV', { className: 'month-wrap', css: { overflowX: 'hidden', overflowY: 'hidden' }, box: { left: 15, width: 806, height: 300 } }));
  const table = wrap.add(new FakeEl('TABLE', { box: { left: 15, width: 877, height: 300 } }));
  table.add(new FakeEl('TD', { text: '12,345', box: { left: 850, width: 42, height: 30 } }));
  const bar = root.add(new FakeEl('DIV', { className: 'rank-bar', css: { overflowX: 'hidden', overflowY: 'hidden' }, box: { left: 15, width: 200, height: 8 } }));
  const fill = bar.add(new FakeEl('I', { box: { left: 15, width: 260, height: 8 } }));
  assert.equal(lib.snapClipsContent(wrap, fakeWin.getComputedStyle(wrap)), true);
  assert.equal(lib.snapClipsContent(bar, fakeWin.getComputedStyle(bar)), false, '進度條是裝飾，不算資料');
  const est = lib.snapEstimateSize(root, fakeWin);
  assert.ok(est.w >= 900 && est.w < 920, 'estimate ' + est.w);
  const info = lib.snapExpandClone(root, fakeWin);
  assert.equal(info.expanded, 1);
  assert.equal(wrap.style.get('overflow'), 'visible');
  assert.equal(wrap.style.get('width'), '877px');
  assert.ok(info.widened);
  assert.equal(root.style.get('width'), '906px', '只加寬到表格右緣 + padding');
  assert.deepEqual(bar.style.map, {});
  assert.deepEqual(fill.style.map, {});
  assert.deepEqual(table.style.map, {});
});

test('工具列按鈕超出卡片（#sumWeekCard）：改為換行，不必加寬', () => {
  const root = new FakeEl('ARTICLE', { css: { paddingRight: '14px' }, box: { left: 0, width: 1166, height: 600 } });
  const tools = root.add(new FakeEl('DIV', { className: 'sum-week-tools', css: { display: 'flex', flexWrap: 'wrap' }, box: { left: 14, width: 1138, height: 30 } }));
  const seg = tools.add(new FakeEl('DIV', { className: 'seg', css: { display: 'flex', flexWrap: 'nowrap', flexShrink: '0' }, box: { left: 14, width: 1259, height: 26 } }));
  for (let i = 0; i < 20; i++) seg.add(new FakeEl('BUTTON', { text: '單位' + i, box: { left: 14 + i * 63, width: 60, height: 22 } }));
  const info = lib.snapExpandClone(root, fakeWin);
  assert.ok(info.bars >= 1);
  assert.deepEqual(tools.style.map, {}, '已可換行的工具列本身不改');
  assert.equal(seg.style.get('flex-shrink'), '1');
  assert.equal(seg.style.get('max-width'), '100%');
  assert.equal(seg.style.get('flex-wrap'), 'wrap');
  assert.ok(seg.getBoundingClientRect().right <= 1166 - 14);
  assert.equal(info.widened, false);
  assert.equal(root.style.get('width'), undefined);
});

test('沒有控制項的 flex 內容溢出：不換行，改為加寬根元素', () => {
  const root = new FakeEl('ARTICLE', { css: { paddingRight: '10px' }, box: { left: 0, width: 600, height: 300 } });
  const row = root.add(new FakeEl('DIV', { css: { display: 'flex' }, box: { left: 10, width: 580, height: 200 } }));
  for (let i = 0; i < 10; i++) row.add(new FakeEl('DIV', { text: String(i), box: { left: 10 + i * 90, width: 90, height: 200 } }));
  const info = lib.snapExpandClone(root, fakeWin);
  assert.equal(info.bars, 0);
  assert.deepEqual(row.style.map, {});
  assert.ok(info.widened);
  assert.equal(root.style.get('width'), '920px');
});

function buildRankCard() {
  // 應收帳款欠款大戶：.ar-debt-rank-scroll > .off-rank-3（25 欄 × 240px，總寬 6000）
  const root = new FakeEl('ARTICLE', { css: { paddingRight: '14px', paddingBottom: '0px' }, box: { left: 0, top: 0, width: 1166, height: 500 } });
  const mid = root.add(new FakeEl('DIV', { css: { overflowX: 'hidden', overflowY: 'hidden' }, box: { left: 14, top: 0, width: 1138, height: 220 } }));
  const scroll = mid.add(new FakeEl('DIV', { className: 'ar-debt-rank-scroll', css: { overflowX: 'auto', overflowY: 'auto' }, box: { left: 14, top: 0, width: 1138, height: 200, sh: 1308 } }));
  const grid = scroll.add(new FakeEl('DIV', { className: 'off-rank-3 ar-debt-rank-wide', css: { display: 'grid', columnGap: '18px', rowGap: '4px' }, box: { left: 14, top: 0, width: 6000, height: 180 } }));
  const cols = [];
  for (let i = 0; i < 25; i++) {
    const c = grid.add(new FakeEl('DIV', { className: 'rank-list', box: { left: 14 + i * 240, top: 0, width: 240, height: 180 } }));
    c.add(new FakeEl('DIV', { className: 'rank-row', text: '第' + (i * 8 + 1) + '名', box: { left: 14 + i * 240, width: 240, height: 20 } }));
    cols.push(c);
  }
  return { root, mid, scroll, grid, cols };
}

test('橫向排行榜：截圖時換行成多列，不把卡片拉到數千 px', () => {
  const t = buildRankCard();
  const plan = lib.snapWrapPlan(t.scroll, fakeWin);
  assert.equal(plan.k, 4); // floor((1138 + 18) / (240 + 18))
  assert.equal(plan.extraH, 7 * 180 + 6 * 8 - 180);
  const est = lib.snapEstimateSize(t.root, fakeWin);
  assert.equal(est.w, 1166, '換行後寬度不增加');
  assert.equal(est.h, 500 + plan.extraH);
  assert.equal(lib.snapPickScale(est.w, est.h, lib.snapCanvasLimits(SAFARI, 0), 2), 2, '不必降解析度');
  const order = t.grid.children.slice();
  const info = lib.snapExpandClone(t.root, fakeWin);
  assert.equal(info.wrapped, 1);
  assert.equal(t.grid.style.get('grid-template-columns'), 'repeat(4, minmax(0, 1fr))');
  assert.equal(t.grid.style.get('grid-auto-flow'), 'row');
  assert.equal(t.grid.style.get('max-width'), '100%');
  assert.equal(t.scroll.style.get('overflow'), 'visible');
  assert.equal(t.scroll.style.get('height'), 'auto');
  assert.deepEqual(t.grid.children, order, '保留全部項目與順序');
  assert.equal(info.widened, false);
  assert.equal(info.w, 1166);
  // 父層固定高度要放開，根元素也長高以容納全部列
  assert.equal(t.mid.style.get('overflow'), 'visible');
  assert.equal(t.mid.style.get('height'), 'auto');
  assert.equal(t.root.style.get('height'), 'auto');
  // 排行榜欄位本身不動
  t.cols.forEach(c => assert.deepEqual(c.style.map, {}));
});

test('橫向排行榜：未溢出（≤3 欄）或內含表格時不換行', () => {
  const t = buildRankCard();
  t.grid.box.width = 1138;
  assert.equal(lib.snapWrapPlan(t.scroll, fakeWin), null);
  const u = buildRankCard();
  u.cols[0].add(new FakeEl('TABLE', { box: { width: 10, height: 10 } }));
  assert.equal(lib.snapWrapPlan(u.scroll, fakeWin), null);
});

test('根元素固定高度（.rank-card 絕對定位 + overflow hidden）也完整顯示', () => {
  const root = new FakeEl('ARTICLE', { className: 'rank-card', css: { position: 'absolute', overflowX: 'hidden', overflowY: 'hidden', display: 'flex', flexDirection: 'column' }, box: { width: 300, height: 400 } });
  const list = root.add(new FakeEl('DIV', { className: 'rank-list', css: { overflowX: 'auto', overflowY: 'auto' }, box: { top: 40, width: 300, height: 320, sh: 900 } }));
  const est = lib.snapEstimateSize(root, fakeWin);
  assert.ok(est.h >= 400 + 580);
  const info = lib.snapExpandClone(root, fakeWin);
  assert.equal(list.style.get('height'), 'auto');
  assert.equal(list.style.get('flex-shrink'), '0');
  assert.ok(info.grewH);
  assert.equal(root.style.get('height'), 'auto');
  assert.equal(root.style.get('bottom'), 'auto');
  assert.equal(root.style.get('overflow'), 'visible');
});

test('沒有捲動容器的溢出也加寬；內容跟著變寬時不會無限擴大', () => {
  const root = new FakeEl('ARTICLE', { css: { paddingRight: '10px' }, box: { left: 0, width: 600, height: 300 } });
  const wide = root.add(new FakeEl('DIV', { css: { display: 'grid' }, box: { left: 10, width: 900, height: 100 } }));
  const info = lib.snapExpandClone(root, fakeWin);
  assert.equal(info.expanded, 0);
  assert.ok(info.widened);
  assert.equal(root.style.get('width'), '920px');
  assert.deepEqual(wide.style.map, {});
  // 內容寬度 = 根元素寬 + 50（例如 calc(100% + 50px)）
  const r2 = new FakeEl('ARTICLE', { box: { left: 0, width: 600, height: 300 } });
  r2.add(new FakeEl('DIV', { box: { left: 0, width: self => self.parentElement._w() + 50, height: 100 } }));
  let sets = 0;
  const orig = r2.style.setProperty.bind(r2.style);
  r2.style.setProperty = (k, v, p) => { if (k === 'width') sets++; orig(k, v, p); };
  lib.snapExpandClone(r2, fakeWin);
  assert.equal(sets, 1, '缺口沒縮小就停止');
  assert.equal(r2.style.get('width'), '650px');
});

test('高度永遠不足時不空轉：最多量測少數幾輪', () => {
  const root = new FakeEl('ARTICLE', { box: { width: 400, height: 300 } });
  root.add(new FakeEl('DIV', { box: { width: 400, height: 800 } }));
  let calls = 0;
  const orig = root.getBoundingClientRect.bind(root);
  root.getBoundingClientRect = () => { calls++; return orig(); };
  const info = lib.snapExpandClone(root, fakeWin);
  assert.ok(info.grewH);
  assert.ok(calls <= 4, '量測次數 ' + calls);
});

/* ---------- 應收帳款明細表：長備註撐寬 max-content 表格 ---------- */
const CELL = { paddingLeft: '8px', paddingRight: '8px' };
const COLS = [60, 56, 48, 56, 64, 28, 56, 70, 56, 56, 140, 498]; // 主要資料欄內容寬，加 padding 共 1380（比容器 1138 寬）
const MAIN_W = COLS.reduce((a, b) => a + b + 16, 0);
const cellCw = (w, mainW) => (w + 16) * mainW / MAIN_W - 16; // 依 mainW 等比縮放（含 padding）
function buildArStaffBox({ mainW = MAIN_W, memoW = 10300, rows = 6, noteEvery = 2 } = {}) {
  // #arDebtStaffBox > .staff-case-scroll > table.staff-case-tbl.ar-case-tbl
  const root = new FakeEl('DIV', { css: { paddingRight: '14px' }, box: { left: 0, width: 1166, height: 700 } });
  root.id = 'arDebtStaffBox';
  const scroll = root.add(new FakeEl('DIV', { className: 'staff-case-scroll', css: { overflowX: 'auto', overflowY: 'auto' }, box: { left: 14, width: 1138, height: 640 } }));
  const notes = [];
  // max-content：有顯示的備註列時被撐到 9900，隱藏備註列則為主要欄寬（min-width:100%）
  const tblW = self => (notes.some(tr => tr.style.get('display') !== 'none') ? 9900 : Math.max(mainW, self.parentElement.clientWidth));
  const table = scroll.add(new FakeEl('TABLE', { className: 'staff-case-tbl ar-case-tbl', box: { left: 14, width: tblW, height: 1200 } }));
  const rowW = () => table._w(); // thead / tbody / tr 跟著表格實際寬度
  const thead = table.add(new FakeEl('THEAD', { box: { left: 14, width: rowW, height: 32 } }));
  const htr = thead.add(new FakeEl('TR', { box: { left: 14, width: rowW, height: 32 } }));
  COLS.forEach(w => htr.add(new FakeEl('TH', { text: '欄', css: Object.assign({ position: 'sticky' }, CELL), cw: cellCw(w, mainW) - 1, box: { width: 80, height: 32 } })));
  const tbody = table.add(new FakeEl('TBODY', { box: { left: 14, width: rowW, height: 1168 } }));
  const texts = [];
  for (let i = 0; i < rows; i++) {
    const tr = tbody.add(new FakeEl('TR', { className: 'ar-case-main' + (i % 2 ? ' alt' : ''), box: { left: 14, width: rowW, height: 30} }));
    COLS.forEach((w, c) => tr.add(new FakeEl('TD', { text: `r${i}c${c}`, css: CELL, cw: cellCw(w, mainW), box: { width: 80, height: 30 } })));
    if (i % noteEvery === 0) {
      const note = tbody.add(new FakeEl('TR', { className: 'ar-case-note' + (i % 2 ? ' alt' : ''), box: { left: 14, width: rowW, height: 40} }));
      note.add(new FakeEl('TD', { css: CELL, cw: 0, box: { width: 80, height: 40 } }));
      // 備註欄寬跟著表格寬（表格寬 - 首欄）
      const noteW = () => table._w() - 100;
      const td = note.add(new FakeEl('TD', { colSpan: 11, css: Object.assign({ lineHeight: '18.6px', whiteSpace: 'normal' }, CELL), box: { width: noteW, height: 40 } }));
      td.add(new FakeEl('DIV', { text: '案件備註' + '長'.repeat(858), cw: memoW, box: { width: noteW, height: 19 } }));
      td.add(new FakeEl('DIV', { text: '當月催收記錄 已電話聯繫', cw: 300, box: { width: noteW, height: 19 } }));
      notes.push(note);
    }
  }
  [...table.querySelectorAll('*')].forEach(n => texts.push(n.textContent));
  return { root, scroll, table, notes, texts, rowCount: table.querySelectorAll('tr').length, cellCount: table.querySelectorAll('td, th').length };
}

test('明細表長備註：估計寬度以主要資料欄為準，Chrome / Safari 不再因 9900px 降解析度', () => {
  const t = buildArStaffBox();
  const plan = lib.snapNoteTablePlan(t.table, fakeWin);
  assert.ok(plan, '應判定需處理');
  assert.ok(MAIN_W > 1138, '此情境主要欄比容器寬');
  assert.equal(plan.w, MAIN_W);
  assert.ok(plan.extraH > 0, '備註換行會增加高度');
  // 858 字約 10300px，換行到 (w - 首欄 - padding) 寬
  const cellW = plan.w - (COLS[0] + 16) - 16;
  assert.equal(plan.extraH, Math.ceil(3 * (Math.ceil(10300 / cellW) - 1) * 18.6));
  const est = lib.snapEstimateSize(t.root, fakeWin);
  assert.equal(est.w, 1166 + (plan.w - 1138));
  assert.ok(est.w < 1600, 'estimate w=' + est.w);
  assert.equal(lib.snapPickScale(est.w, est.h, lib.snapCanvasLimits(CHROME, 0), 2), 2);
  // 舊估計（9900 寬）在 Safari 會被大幅降低
  assert.ok(lib.snapPickScale(est.w, est.h, lib.snapCanvasLimits(SAFARI, 0), 2) >= 1.5);
});

test('明細表長備註：clone 內備註換行、表格收窄，全部列／欄／文字保留', () => {
  const t = buildArStaffBox();
  const info = lib.snapExpandClone(t.root, fakeWin);
  assert.equal(info.noteTables, 1);
  const w = Math.max(MAIN_W, 1138);
  assert.equal(t.table.style.get('width'), w + 'px');
  assert.equal(t.table.style.get('max-width'), w + 'px');
  assert.equal(t.table.getBoundingClientRect().width, w);
  // 備註列沒有被隱藏，且改為可換行
  t.notes.forEach(tr => {
    assert.equal(tr.style.get('display'), undefined);
    tr.children.forEach(td => {
      assert.equal(td.style.get('white-space'), 'normal');
      assert.equal(td.style.get('overflow-wrap'), 'anywhere');
    });
  });
  assert.equal(t.table.querySelectorAll('tr').length, t.rowCount);
  assert.equal(t.table.querySelectorAll('td, th').length, t.cellCount);
  assert.deepEqual([...t.table.querySelectorAll('*')].map(n => n.textContent), t.texts);
  assert.ok(t.table.textContent.includes('長'.repeat(858)));
  // 捲動容器只展開到新寬度，根元素只加寬到表格右緣 + padding
  assert.equal(t.scroll.style.get('width'), w + 'px');
  assert.equal(info.w, 14 + w + 14);
  assert.ok(info.w < 1600);
});

test('明細表長備註：主要欄比原容器窄時維持原容器寬度', () => {
  const t = buildArStaffBox({ mainW: 900 });
  assert.equal(lib.snapNoteTablePlan(t.table, fakeWin).w, 1138);
  const info = lib.snapExpandClone(t.root, fakeWin);
  assert.equal(t.table.style.get('width'), '1138px');
  assert.equal(info.widened, false);
  assert.equal(info.w, 1166);
  assert.equal(lib.snapEstimateSize(buildArStaffBox({ mainW: 900 }).root, fakeWin).w, 1166);
});

test('明細表長備註：不影響一般寬表格與沒有備註列的表格', () => {
  // 一般 staff-case-tbl（非 ar-case-tbl）主要欄真的很寬：照舊展開
  const root = new FakeEl('DIV', { css: { paddingRight: '14px' }, box: { left: 0, width: 1166, height: 600 } });
  const scroll = root.add(new FakeEl('DIV', { className: 'staff-case-scroll', css: { overflowX: 'auto', overflowY: 'auto' }, box: { left: 14, width: 1138, height: 500 } }));
  const wide = scroll.add(new FakeEl('TABLE', { className: 'staff-case-tbl', box: { left: 14, width: 3000, height: 400 } }));
  wide.add(new FakeEl('TR', { className: 'ar-case-note', box: { left: 14, width: 3000, height: 30 } }));
  assert.deepEqual(lib.snapNoteTables(root), []);
  assert.equal(lib.snapEstimateSize(root, fakeWin).w, 1166 + 3000 - 1138);
  const info = lib.snapExpandClone(root, fakeWin);
  assert.equal(info.noteTables, 0);
  assert.deepEqual(wide.style.map, {});
  assert.equal(scroll.style.get('width'), '3000px');
  // ar-case-tbl 但沒有備註列：不處理
  const r2 = new FakeEl('DIV', { box: { width: 600, height: 300 } });
  r2.add(new FakeEl('TABLE', { className: 'staff-case-tbl ar-case-tbl', box: { width: 2000, height: 100 } }));
  assert.deepEqual(lib.snapNoteTables(r2), []);
  // 有備註列但主要欄本身就比備註寬（沒被撐寬）：不改
  const t = buildArStaffBox({ mainW: 2400, memoW: 10 });
  t.table.box.width = 2400; // 固定 2400，隱藏備註也一樣寬
  assert.equal(lib.snapNoteTablePlan(t.table, fakeWin), null);
  assert.equal(lib.snapFitNoteTables(t.root, fakeWin), 0);
  assert.deepEqual(t.table.style.map, {});
});

/* ---------- 單軸 auto/scroll、另一軸 hidden ---------- */
test('overflow-x:auto + overflow-y:hidden 且內容比容器高：hidden 軸也展開，不裁切', () => {
  const root = new FakeEl('DIV', { box: { width: 400, height: 200 } });
  const s = root.add(new FakeEl('DIV', { css: { overflowX: 'auto', overflowY: 'hidden' }, box: { width: 400, height: 100, sw: 700, sh: 300 } }));
  s.add(new FakeEl('DIV', { text: '第 10 列資料', box: { top: 280, width: 700, height: 20 } }));
  assert.deepEqual(lib.snapScrollAxes(s, fakeWin.getComputedStyle(s)), { x: true, y: true });
  const est = lib.snapEstimateSize(root, fakeWin);
  assert.ok(est.h >= 200 + 200, 'estimate h=' + est.h);
  const info = lib.snapExpandClone(root, fakeWin);
  assert.equal(s.style.get('overflow'), 'visible');
  assert.equal(s.style.get('height'), 'auto');
  assert.equal(s.style.get('max-height'), 'none');
  assert.equal(s.style.get('width'), '700px');
  assert.equal(s.getBoundingClientRect().height, 300);
  assert.ok(info.grewH, '根元素放開高度');
  assert.equal(root.style.get('height'), 'auto');
});

test('overflow-y:auto + overflow-x:hidden 且裁到表格：x 軸也展開', () => {
  const root = new FakeEl('DIV', { box: { left: 0, width: 500, height: 300 } });
  const s = root.add(new FakeEl('DIV', { css: { overflowX: 'hidden', overflowY: 'auto' }, box: { left: 0, width: 500, height: 200, sh: 600 } }));
  s.add(new FakeEl('TABLE', { box: { left: 0, width: 820, height: 600 } }));
  assert.deepEqual(lib.snapScrollAxes(s, fakeWin.getComputedStyle(s)), { x: true, y: true });
  assert.ok(lib.snapEstimateSize(root, fakeWin).w >= 820);
  lib.snapExpandClone(root, fakeWin);
  assert.equal(s.style.get('overflow'), 'visible');
  assert.equal(s.style.get('width'), '820px');
  assert.equal(s.style.get('height'), 'auto');
  assert.ok(root.getBoundingClientRect().right >= 820);
});

test('單軸捲動：hidden 軸只溢出裝飾（無文字進度條）時維持原樣', () => {
  const root = new FakeEl('DIV', { box: { width: 400, height: 200 } });
  const s = root.add(new FakeEl('DIV', { css: { overflowX: 'auto', overflowY: 'hidden' }, box: { width: 400, height: 100, sw: 700, sh: 160 } }));
  s.add(new FakeEl('I', { box: { top: 0, width: 700, height: 160 } }));
  assert.deepEqual(lib.snapScrollAxes(s, fakeWin.getComputedStyle(s)), { x: true, y: false });
  assert.equal(lib.snapEstimateSize(root, fakeWin).h, 200);
  lib.snapExpandClone(root, fakeWin);
  assert.equal(s.style.get('overflow'), undefined);
  assert.equal(s.style.get('height'), undefined);
  assert.equal(s.style.get('width'), '701px');
});

test('snapBlock：通用偵測取代固定清單、clone 內處理、保留既有行為', () => {
  const src = extractFn(APP, 'snapBlock');
  assert.ok(!/\.nat-staff-scroll|\.ar-debtor-scroll|\.org-mem-scroll/.test(src), '不應再用固定容器清單');
  assert.ok(!/setAttribute\('style'|removeAttribute\('style'\)|setAttribute\('data-snap-label'/.test(src), '原頁面不應被寫入 style / 屬性');
  assert.match(src, /snapExpandClone\(root/);
  assert.match(src, /snapPickScale\(/);
  assert.match(src, /snapBusy/);
  assert.match(src, /ClipboardItem/);
  assert.match(src, /a\.download = snapFileName\(el\)/);
  assert.match(src, /snap-select/);
  assert.match(src, /SNAP_BTN_SEL/);
  const btnSel = (APP.match(/const SNAP_BTN_SEL = '([^']*)'/) || [])[1] || '';
  for (const k of ['.snap-btn', '[data-ar-snap]', '[data-ar-watch-snap]', '[data-ar-ag-snap]', '[data-ar-debt-snap]', '[data-rnprog-snap]', '[data-rnconv-snap]', '[data-rnwatch-snap]', '[data-week-kpi-snap]']) {
    assert.ok(btnSel.includes(k), '截圖時要隱藏 ' + k);
  }
  // 所有擷取入口都走 snapBlock
  const calls = APP.match(/snapBlock\(/g) || [];
  assert.ok(calls.length >= 9, '擷取入口數 ' + calls.length);
  assert.ok(!/html2canvas\(/.test(APP.replace(src, '')), 'html2canvas 只應在 snapBlock 內呼叫');
});

test('快取版本更新為 t264', () => {
  assert.match(LOADER, /s\.src = 'app\.js\?v=\d{12}-t264'/);
  assert.match(HTML, /loader\.js\?v=\d{12}-t264"/);
  assert.ok(!/app\.js\?v=\d+-t263/.test(LOADER));
  assert.ok(!/loader\.js\?v=\d+-t263/.test(HTML));
});
