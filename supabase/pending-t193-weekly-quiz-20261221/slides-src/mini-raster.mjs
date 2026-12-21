// 純 Node（無外部套件）的小型繪圖工具：OTF/CFF 字形解析、反鋸齒填色、基線 JPEG 編碼。
// 用途：在沒有 Chrome／Python 可用的環境，以 repo 內 fonts/NotoSansCJKtc-Regular.otf 產生週會簡報 jpg。
import fs from 'node:fs';

/* ---------------- OTF / CFF ---------------- */

export class Font {
  constructor(file) {
    const buf = fs.readFileSync(file);
    this.b = buf;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.tables = {};
    const n = this.u16(4);
    for (let i = 0; i < n; i++) {
      const p = 12 + i * 16;
      const tag = buf.toString('latin1', p, p + 4);
      this.tables[tag] = { off: this.u32(p + 8), len: this.u32(p + 12) };
    }
    this.upm = this.u16(this.tables.head.off + 18);
    this.numHMetrics = this.u16(this.tables.hhea.off + 34);
    this.parseCmap();
    this.parseCff();
    this.cache = new Map();
  }
  u8(p) { return this.dv.getUint8(p); }
  u16(p) { return this.dv.getUint16(p); }
  i16(p) { return this.dv.getInt16(p); }
  u32(p) { return this.dv.getUint32(p); }

  parseCmap() {
    const base = this.tables.cmap.off;
    const n = this.u16(base + 2);
    let f12 = null, f4 = null;
    for (let i = 0; i < n; i++) {
      const p = base + 4 + i * 8;
      const pid = this.u16(p), eid = this.u16(p + 2), off = base + this.u32(p + 4);
      const fmt = this.u16(off);
      if (fmt === 12 && (pid === 3 || pid === 0)) f12 = off;
      if (fmt === 4 && (pid === 3 || pid === 0) && eid !== 0) f4 = f4 ?? off;
    }
    this.cmap = new Map();
    if (f12 != null) {
      const groups = this.u32(f12 + 12);
      for (let g = 0; g < groups; g++) {
        const p = f12 + 16 + g * 12;
        const s = this.u32(p), e = this.u32(p + 4), gid = this.u32(p + 8);
        for (let c = s; c <= e; c++) this.cmap.set(c, gid + (c - s));
      }
    } else if (f4 != null) {
      const segX2 = this.u16(f4 + 6);
      const ends = f4 + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
      for (let i = 0; i < segX2 / 2; i++) {
        const e = this.u16(ends + i * 2), s = this.u16(starts + i * 2), d = this.i16(deltas + i * 2), ro = this.u16(ranges + i * 2);
        for (let c = s; c <= e && c !== 0xffff; c++) {
          let gid;
          if (ro === 0) gid = (c + d) & 0xffff;
          else {
            const gp = ranges + i * 2 + ro + (c - s) * 2;
            gid = this.u16(gp);
            if (gid) gid = (gid + d) & 0xffff;
          }
          this.cmap.set(c, gid);
        }
      }
    }
  }

  index(p) {
    const count = this.u16(p);
    if (count === 0) return { items: [], end: p + 2 };
    const os = this.u8(p + 2);
    const rd = (q) => { let v = 0; for (let k = 0; k < os; k++) v = v * 256 + this.u8(q + k); return v; };
    const offs = [];
    for (let i = 0; i <= count; i++) offs.push(rd(p + 3 + i * os));
    const data = p + 3 + (count + 1) * os - 1;
    const items = [];
    for (let i = 0; i < count; i++) items.push([data + offs[i], data + offs[i + 1]]);
    return { items, end: data + offs[count] };
  }

  dict(s, e) {
    const out = {};
    let ops = [];
    let p = s;
    while (p < e) {
      const b0 = this.u8(p);
      if (b0 <= 21) {
        let op = b0; p++;
        if (b0 === 12) { op = 1200 + this.u8(p); p++; }
        out[op] = ops; ops = [];
      } else if (b0 === 28) { ops.push(this.i16(p + 1)); p += 3; }
      else if (b0 === 29) { ops.push(this.dv.getInt32(p + 1)); p += 5; }
      else if (b0 === 30) {
        p++;
        let str = '';
        const map = '0123456789.EE?-';
        for (;;) {
          const v = this.u8(p++);
          const hi = v >> 4, lo = v & 15;
          if (hi === 15) break;
          str += hi === 12 ? 'E-' : map[hi];
          if (lo === 15) break;
          str += lo === 12 ? 'E-' : map[lo];
        }
        ops.push(parseFloat(str));
      } else if (b0 >= 32 && b0 <= 246) { ops.push(b0 - 139); p++; }
      else if (b0 >= 247 && b0 <= 250) { ops.push((b0 - 247) * 256 + this.u8(p + 1) + 108); p += 2; }
      else if (b0 >= 251 && b0 <= 254) { ops.push(-(b0 - 251) * 256 - this.u8(p + 1) - 108); p += 2; }
      else p++;
    }
    return out;
  }

  parseCff() {
    const base = this.tables['CFF '].off;
    const hdr = this.u8(base + 2);
    const names = this.index(base + hdr);
    const tops = this.index(names.end);
    const strings = this.index(tops.end);
    const gsubrs = this.index(strings.end);
    this.gsubrs = gsubrs.items;
    const top = this.dict(...tops.items[0]);
    this.charStrings = this.index(base + top[17][0]).items;
    const privOf = (d) => {
      if (!d[18]) return { subrs: [], nominal: 0, dflt: 0 };
      const [size, off] = d[18];
      const ps = base + off;
      const pd = this.dict(ps, ps + size);
      return { subrs: pd[19] ? this.index(ps + pd[19][0]).items : [], nominal: pd[21]?.[0] || 0, dflt: pd[20]?.[0] || 0 };
    };
    if (top[1230]) {
      this.fds = this.index(base + top[1236][0]).items.map(([s, e]) => privOf(this.dict(s, e)));
      const fs0 = base + top[1237][0];
      const fmt = this.u8(fs0);
      const n = this.charStrings.length;
      this.fdSelect = new Uint8Array(n);
      if (fmt === 0) for (let g = 0; g < n; g++) this.fdSelect[g] = this.u8(fs0 + 1 + g);
      else if (fmt === 3) {
        const nr = this.u16(fs0 + 1);
        for (let r = 0; r < nr; r++) {
          const p = fs0 + 3 + r * 3;
          const first = this.u16(p), fd = this.u8(p + 2), next = this.u16(p + 3);
          for (let g = first; g < next; g++) this.fdSelect[g] = fd;
        }
      } else throw new Error('不支援的 FDSelect 格式 ' + fmt);
    } else {
      this.fds = [privOf(top)];
      this.fdSelect = null;
    }
  }

  gid(cp) { return this.cmap.get(cp) || 0; }
  advance(gid) {
    const h = this.tables.hmtx.off;
    const i = Math.min(gid, this.numHMetrics - 1);
    return this.u16(h + i * 4);
  }

  /** Type 2 charstring → 輪廓（font units，y 朝上）：[[x,y,...]] 每段為 ['M'|'L'|'C', ...] */
  glyph(gid) {
    if (this.cache.has(gid)) return this.cache.get(gid);
    const fd = this.fds[this.fdSelect ? this.fdSelect[gid] : 0];
    const bias = (n) => (n < 1240 ? 107 : n < 33900 ? 1131 : 32768);
    const lsubrs = fd.subrs, gsubrs = this.gsubrs;
    const cmds = [];
    let st = [], nStems = 0, x = 0, y = 0, haveWidth = false, open = false;
    const move = (dx, dy) => { if (open) cmds.push(['Z']); x += dx; y += dy; cmds.push(['M', x, y]); open = true; };
    const line = (dx, dy) => { x += dx; y += dy; cmds.push(['L', x, y]); };
    const curve = (a, b, c, d, e, f) => {
      const x1 = x + a, y1 = y + b, x2 = x1 + c, y2 = y1 + d; x = x2 + e; y = y2 + f;
      cmds.push(['C', x1, y1, x2, y2, x, y]);
    };
    const stems = () => { if (st.length % 2 && !haveWidth) st.shift(); haveWidth = true; nStems += st.length >> 1; st = []; };
    const run = (s, e, depth) => {
      let p = s;
      while (p < e) {
        const b0 = this.u8(p++);
        if (b0 >= 32 || b0 === 28) {
          if (b0 === 28) { st.push(this.i16(p)); p += 2; }
          else if (b0 <= 246) st.push(b0 - 139);
          else if (b0 <= 250) { st.push((b0 - 247) * 256 + this.u8(p++) + 108); }
          else if (b0 <= 254) { st.push(-(b0 - 251) * 256 - this.u8(p++) - 108); }
          else { st.push(this.dv.getInt32(p) / 65536); p += 4; }
          continue;
        }
        switch (b0) {
          case 1: case 3: case 18: case 23: stems(); break;
          case 19: case 20: stems(); p += (nStems + 7) >> 3; break;
          case 21: if (st.length > 2 && !haveWidth) st.shift(); haveWidth = true; move(st[0], st[1]); st = []; break;
          case 22: if (st.length > 1 && !haveWidth) st.shift(); haveWidth = true; move(st[0], 0); st = []; break;
          case 4: if (st.length > 1 && !haveWidth) st.shift(); haveWidth = true; move(0, st[0]); st = []; break;
          case 5: for (let i = 0; i + 1 < st.length; i += 2) line(st[i], st[i + 1]); st = []; break;
          case 6: case 7: {
            let h = b0 === 6;
            for (let i = 0; i < st.length; i++) { if (h) line(st[i], 0); else line(0, st[i]); h = !h; }
            st = []; break;
          }
          case 8: for (let i = 0; i + 5 < st.length; i += 6) curve(...st.slice(i, i + 6)); st = []; break;
          case 24: {
            let i = 0;
            for (; i + 6 < st.length - 1; i += 6) curve(...st.slice(i, i + 6));
            line(st[i], st[i + 1]); st = []; break;
          }
          case 25: {
            let i = 0;
            for (; i + 1 < st.length - 6; i += 2) line(st[i], st[i + 1]);
            curve(...st.slice(i, i + 6)); st = []; break;
          }
          case 26: {
            let i = 0, dx1 = 0;
            if (st.length % 2) dx1 = st[i++];
            for (; i + 3 < st.length; i += 4) { curve(dx1, st[i], st[i + 1], st[i + 2], 0, st[i + 3]); dx1 = 0; }
            st = []; break;
          }
          case 27: {
            let i = 0, dy1 = 0;
            if (st.length % 2) dy1 = st[i++];
            for (; i + 3 < st.length; i += 4) { curve(st[i], dy1, st[i + 1], st[i + 2], st[i + 3], 0); dy1 = 0; }
            st = []; break;
          }
          case 30: case 31: {
            let h = b0 === 31;
            let i = 0;
            while (i + 3 < st.length) {
              const last = st.length - i === 5;
              if (h) curve(st[i], 0, st[i + 1], st[i + 2], last ? st[i + 4] : 0, st[i + 3]);
              else curve(0, st[i], st[i + 1], st[i + 2], st[i + 3], last ? st[i + 4] : 0);
              i += last ? 5 : 4;
              h = !h;
            }
            st = []; break;
          }
          case 10: { const i = st.pop() + bias(lsubrs.length); if (run(...lsubrs[i], depth + 1) === 'end') return 'end'; break; }
          case 29: { const i = st.pop() + bias(gsubrs.length); if (run(...gsubrs[i], depth + 1) === 'end') return 'end'; break; }
          case 11: return;
          case 14: if (st.length > 0 && !haveWidth) st.shift(); haveWidth = true; if (open) cmds.push(['Z']); open = false; st = []; return 'end';
          case 12: {
            const b1 = this.u8(p++);
            const s = st;
            if (b1 === 35) { curve(s[0], s[1], s[2], s[3], s[4], s[5]); curve(s[6], s[7], s[8], s[9], s[10], s[11]); }
            else if (b1 === 34) { curve(s[0], 0, s[1], s[2], s[3], 0); curve(s[4], 0, s[5], -s[2], s[6], 0); }
            else if (b1 === 36) { curve(s[0], s[1], s[2], s[3], s[4], 0); curve(s[5], 0, s[6], s[7], s[8], -(s[1] + s[3] + s[7])); }
            else if (b1 === 37) {
              const dx = s[0] + s[2] + s[4] + s[6] + s[8], dy = s[1] + s[3] + s[5] + s[7] + s[9];
              curve(s[0], s[1], s[2], s[3], s[4], s[5]);
              if (Math.abs(dx) > Math.abs(dy)) curve(s[6], s[7], s[8], s[9], s[10], -dy);
              else curve(s[6], s[7], s[8], s[9], -dx, s[10]);
            }
            st = []; break;
          }
          default: st = []; break;
        }
      }
    };
    const [s, e] = this.charStrings[gid];
    run(s, e, 0);
    if (open) cmds.push(['Z']);
    this.cache.set(gid, cmds);
    return cmds;
  }
}

/* ---------------- 畫布與反鋸齒填色 ---------------- */

export function hex(c) {
  const h = c.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export class Canvas {
  constructor(w, h, bg = '#ffffff') {
    this.w = w; this.h = h;
    this.px = new Uint8ClampedArray(w * h * 3);
    this.fillRect(0, 0, w, h, bg);
  }
  fillRect(x, y, w, h, color, alpha = 1) {
    this.fillPolys([[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], color, alpha);
  }
  /** 多邊形（可多個環）以非零環繞規則填滿；每像素 4 條子掃描線＋水平精確覆蓋率 */
  fillPolys(polys, color, alpha = 1) {
    const mask = rasterize(polys, this.w, this.h);
    if (mask) this.blend(mask, color, alpha);
  }
  blend(mask, color, alpha = 1) {
    const [r, g, b] = typeof color === 'string' ? hex(color) : color;
    const { x0, y0, w, h, cov } = mask;
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        let a = cov[yy * w + xx];
        if (a <= 0) continue;
        if (a > 1) a = 1;
        a *= alpha;
        const i = ((y0 + yy) * this.w + (x0 + xx)) * 3;
        this.px[i] += (r - this.px[i]) * a;
        this.px[i + 1] += (g - this.px[i + 1]) * a;
        this.px[i + 2] += (b - this.px[i + 2]) * a;
      }
    }
  }
}

export function rasterize(polys, W, H) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const edges = [];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i];
      const [bx, by] = poly[(i + 1) % poly.length];
      minX = Math.min(minX, ax); maxX = Math.max(maxX, ax); minY = Math.min(minY, ay); maxY = Math.max(maxY, ay);
      if (ay === by) continue;
      edges.push(ay < by ? [ax, ay, bx, by, 1] : [bx, by, ax, ay, -1]);
    }
  }
  const x0 = Math.max(0, Math.floor(minX)), y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(W, Math.ceil(maxX) + 1), y1 = Math.min(H, Math.ceil(maxY) + 1);
  const w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  const cov = new Float32Array(w * h);
  const SUB = 4;
  const xs = [];
  for (let r = 0; r < h; r++) {
    for (let k = 0; k < SUB; k++) {
      const sy = y0 + r + (k + 0.5) / SUB;
      xs.length = 0;
      for (const e of edges) {
        if (sy < e[1] || sy >= e[3]) continue;
        xs.push([e[0] + ((sy - e[1]) * (e[2] - e[0])) / (e[3] - e[1]), e[4]]);
      }
      if (!xs.length) continue;
      xs.sort((a, b) => a[0] - b[0]);
      let wind = 0, start = 0;
      for (const [x, d] of xs) {
        const prev = wind;
        wind += d;
        if (prev === 0 && wind !== 0) start = x;
        else if (prev !== 0 && wind === 0) span(cov, r * w, start - x0, x - x0, w, 1 / SUB);
      }
    }
  }
  return { x0, y0, w, h, cov };
}

function span(cov, row, a, b, w, f) {
  if (b <= 0 || a >= w) return;
  a = Math.max(0, a); b = Math.min(w, b);
  const ia = Math.floor(a), ib = Math.floor(b);
  if (ia === ib) { cov[row + ia] += (b - a) * f; return; }
  cov[row + ia] += (ia + 1 - a) * f;
  for (let i = ia + 1; i < ib; i++) cov[row + i] += f;
  if (ib < w) cov[row + ib] += (b - ib) * f;
}

/** 合併多個遮罩（取最大值）：用來做仿粗體（同一字形多個微小位移） */
export function maxMasks(masks) {
  const ms = masks.filter(Boolean);
  if (!ms.length) return null;
  const x0 = Math.min(...ms.map((m) => m.x0)), y0 = Math.min(...ms.map((m) => m.y0));
  const x1 = Math.max(...ms.map((m) => m.x0 + m.w)), y1 = Math.max(...ms.map((m) => m.y0 + m.h));
  const w = x1 - x0, h = y1 - y0;
  const cov = new Float32Array(w * h);
  for (const m of ms) {
    for (let yy = 0; yy < m.h; yy++) {
      for (let xx = 0; xx < m.w; xx++) {
        const v = Math.min(1, m.cov[yy * m.w + xx]);
        const j = (m.y0 + yy - y0) * w + (m.x0 + xx - x0);
        if (v > cov[j]) cov[j] = v;
      }
    }
  }
  return { x0, y0, w, h, cov };
}

/** 字形輪廓 → 像素多邊形（含三次貝茲曲線攤平）；skew 為仿斜體 */
export function glyphPolys(font, gid, px, baseline, size, skew = 0) {
  const s = size / font.upm;
  const out = [];
  let cur = null, cx = 0, cy = 0;
  const P = (x, y) => [px + x * s + skew * y * s, baseline - y * s];
  for (const c of font.glyph(gid)) {
    if (c[0] === 'M') { cur = [P(c[1], c[2])]; out.push(cur); cx = c[1]; cy = c[2]; }
    else if (c[0] === 'L') { cur.push(P(c[1], c[2])); cx = c[1]; cy = c[2]; }
    else if (c[0] === 'C') {
      const [, x1, y1, x2, y2, x3, y3] = c;
      const len = (Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2)) * s;
      const n = Math.max(2, Math.min(24, Math.ceil(len / 2.5)));
      for (let i = 1; i <= n; i++) {
        const t = i / n, u = 1 - t;
        const x = u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
        const y = u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
        cur.push(P(x, y));
      }
      cx = x3; cy = y3;
    }
  }
  return out.filter((p) => p.length > 2);
}

/** 圓角矩形（各角半徑可不同：[左上, 右上, 右下, 左下]） */
export function roundRect(x, y, w, h, r) {
  const [tl, tr, br, bl] = Array.isArray(r) ? r : [r, r, r, r];
  const pts = [];
  const arc = (cx, cy, rad, a0, a1) => {
    if (rad <= 0) { pts.push([cx, cy]); return; }
    const n = Math.max(4, Math.ceil(rad / 1.5));
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
    }
  };
  arc(x + tl, y + tl, tl, Math.PI, Math.PI * 1.5);
  arc(x + w - tr, y + tr, tr, Math.PI * 1.5, Math.PI * 2);
  arc(x + w - br, y + h - br, br, 0, Math.PI * 0.5);
  arc(x + bl, y + h - bl, bl, Math.PI * 0.5, Math.PI);
  return pts;
}

/* ---------------- 基線 JPEG 編碼（4:4:4、Annex K 標準 Huffman 長度） ---------------- */

const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const QL = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  ...new Array(32).fill(99)];

/** AC 符號：EOB、ZRL 與 run/size（size 1–10）共 162 個；依 run、size 由小到大排，配上標準長度分布即為合法前綴碼 */
function acSymbols() {
  const s = [0x00, 0xf0];
  for (let size = 1; size <= 10; size++) for (let run = 0; run <= 15; run++) s.push((run << 4) | size);
  // 依常見程度粗排：小 run、小 size 優先（給較短的碼）
  return s.sort((a, b) => ((a >> 4) + (a & 15)) - ((b >> 4) + (b & 15)) || a - b);
}
const DC_BITS_L = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_BITS_C = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const AC_BITS_L = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_BITS_C = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const DC_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

function huff(bits, vals) {
  const tbl = new Map();
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]; i++) tbl.set(vals[k++], [code++, len]);
    code <<= 1;
  }
  if (k !== vals.length) throw new Error('Huffman 表長度不符');
  return tbl;
}

export function encodeJpeg(canvas, quality = 92) {
  const { w: W, h: H, px } = canvas;
  const sc = quality < 50 ? 5000 / quality : 200 - quality * 2;
  const q = (t) => t.map((v) => Math.min(255, Math.max(1, Math.floor((v * sc + 50) / 100))));
  const ql = q(QL), qc = q(QC);
  const AC = acSymbols();
  const tDCL = huff(DC_BITS_L, DC_VALS), tDCC = huff(DC_BITS_C, DC_VALS);
  const tACL = huff(AC_BITS_L, AC), tACC = huff(AC_BITS_C, AC);
  const out = [];
  const w16 = (v) => out.push((v >> 8) & 255, v & 255);
  out.push(0xff, 0xd8);
  out.push(0xff, 0xe0); w16(16); out.push(0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0); w16(1); w16(1); out.push(0, 0);
  out.push(0xff, 0xdb); w16(132);
  out.push(0); for (let i = 0; i < 64; i++) out.push(ql[ZZ[i]]);
  out.push(1); for (let i = 0; i < 64; i++) out.push(qc[ZZ[i]]);
  out.push(0xff, 0xc0); w16(17); out.push(8); w16(H); w16(W); out.push(3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1);
  const dht = [[0x00, DC_BITS_L, DC_VALS], [0x10, AC_BITS_L, AC], [0x01, DC_BITS_C, DC_VALS], [0x11, AC_BITS_C, AC]];
  out.push(0xff, 0xc4); w16(2 + dht.reduce((n, [, , v]) => n + 17 + v.length, 0));
  for (const [id, bits, vals] of dht) { out.push(id, ...bits, ...vals); }
  out.push(0xff, 0xda); w16(12); out.push(3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0);

  let acc = 0, nb = 0;
  const put = (code, len) => {
    for (let i = len - 1; i >= 0; i--) {
      acc = (acc << 1) | ((code >> i) & 1); nb++;
      if (nb === 8) { out.push(acc); if (acc === 0xff) out.push(0); acc = 0; nb = 0; }
    }
  };
  const C = [];
  for (let x = 0; x < 8; x++) { C.push([]); for (let u = 0; u < 8; u++) C[x].push(Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u === 0 ? Math.SQRT1_2 : 1)); }
  const blk = new Float64Array(64), tmp = new Float64Array(64);
  const coded = (v) => { const a = Math.abs(v); let n = 0; while ((1 << n) <= a) n++; return n; };
  const enc = (ch, qt, tdc, tac, prev) => {
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += blk[y * 8 + x] * C[x][u]; tmp[y * 8 + u] = s / 2; }
    const z = new Int32Array(64);
    for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) {
      let s = 0; for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * C[y][v];
      z[v * 8 + u] = Math.round(s / 2 / qt[v * 8 + u]);
    }
    const dc = z[0] - prev;
    const n = coded(dc);
    put(...tdc.get(n));
    if (n) put(dc < 0 ? dc - 1 + (1 << n) : dc, n);
    let run = 0;
    let last = 63; while (last > 0 && z[ZZ[last]] === 0) last--;
    for (let i = 1; i <= last; i++) {
      const v = z[ZZ[i]];
      if (v === 0) { run++; continue; }
      while (run > 15) { put(...tac.get(0xf0)); run -= 16; }
      const m = coded(v);
      put(...tac.get((run << 4) | m));
      put(v < 0 ? v - 1 + (1 << m) : v, m);
      run = 0;
    }
    if (last < 63) put(...tac.get(0x00));
    return z[0];
  };
  let pY = 0, pB = 0, pR = 0;
  const Y = new Float64Array(64), Cb = new Float64Array(64), Cr = new Float64Array(64);
  for (let by = 0; by < H; by += 8) {
    for (let bx = 0; bx < W; bx += 8) {
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const xx = Math.min(W - 1, bx + i), yy = Math.min(H - 1, by + j);
        const o = (yy * W + xx) * 3;
        const r = px[o], g = px[o + 1], b = px[o + 2];
        Y[j * 8 + i] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
        Cb[j * 8 + i] = -0.168736 * r - 0.331264 * g + 0.5 * b;
        Cr[j * 8 + i] = 0.5 * r - 0.418688 * g - 0.081312 * b;
      }
      blk.set(Y); pY = enc(0, ql, tDCL, tACL, pY);
      blk.set(Cb); pB = enc(1, qc, tDCC, tACC, pB);
      blk.set(Cr); pR = enc(2, qc, tDCC, tACC, pR);
    }
  }
  if (nb) put((1 << (8 - nb)) - 1, 8 - nb);
  out.push(0xff, 0xd9);
  return Buffer.from(out);
}
