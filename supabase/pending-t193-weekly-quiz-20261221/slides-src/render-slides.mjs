// 產生 115/12/21 行政週會簡報圖 assets/meetings/1151221/01.jpg～05.jpg（1280×720，樣式比照 1151214「行政管理部公告」）
// 執行：node supabase/pending-t193-weekly-quiz-20261221/slides-src/render-slides.mjs
// 第 1～3 張：行政管理部公告（逐字，01～06）；第 4～5 張：本週會議記錄「一、上週實價登錄錯誤樣態檢討」逐字摘錄。
// 版面若放不下（文字超出區塊）會直接丟錯，不會默默截斷。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Font, Canvas, rasterize, maxMasks, glyphPolys, roundRect, encodeJpeg } from './mini-raster.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const OUT = path.join(ROOT, 'assets/meetings/1151221');
const font = new Font(path.join(ROOT, 'fonts/NotoSansCJKtc-Regular.otf'));

const W = 1280, H = 720;
const NAVY = '#182b4d', TEAL = '#0d5c52', INK = '#1f2937', BNAVY = '#1b2a4b', MARK = '#ffe27a', YEL = '#f6c700';

/* ---------- 文字排版 ---------- */
const NO_START = new Set([...'，。、；：！？）」』》〉％,.;:!?)]']);
const NO_END = new Set([...'「『（《〈([']);

function adv(ch, size) {
  const gid = font.gid(ch.codePointAt(0));
  if (!gid && ch.trim()) throw new Error(`字型缺字：「${ch}」`);
  return (font.advance(gid) * size) / font.upm;
}
function units(runs) {
  const out = [];
  for (const r0 of runs) {
    const r = typeof r0 === 'string' ? { t: r0 } : r0;
    const re = /[A-Za-z0-9][A-Za-z0-9,.\/%]*[A-Za-z0-9%]|[A-Za-z0-9]|\s+|[\s\S]/gu;
    for (const m of r.t.matchAll(re)) out.push({ s: m[0], b: r.b, c: r.c, m: r.m });
  }
  return out;
}
function uWidth(u, size) { return [...u.s].reduce((n, ch) => n + adv(ch, size), 0); }
function layout(runs, maxW, size) {
  const lines = [];
  let cur = [], curW = 0;
  const ws = (u) => /^\s+$/.test(u.s);
  for (const u of units(runs)) {
    if (ws(u) && !cur.length) continue;
    const w = uWidth(u, size);
    if (curW + w > maxW + 0.01 && cur.length) {
      const carry = [];
      if (NO_START.has(u.s[0]) && cur.length > 1) carry.unshift(cur.pop());
      while (cur.length > 1 && NO_END.has([...cur[cur.length - 1].s].pop())) carry.unshift(cur.pop());
      while (cur.length && ws(cur[cur.length - 1])) cur.pop();
      lines.push(cur);
      cur = carry;
      curW = carry.reduce((n, x) => n + uWidth(x, size), 0);
      if (ws(u)) continue;
    }
    cur.push(u);
    curW += w;
  }
  if (cur.length) lines.push(cur);
  for (const ln of lines) {
    const wd = ln.reduce((n, x) => n + uWidth(x, size), 0);
    if (wd > maxW + 0.5) throw new Error(`排版超出寬度：${ln.map((x) => x.s).join('')}`);
  }
  return lines;
}
const lineWidth = (ln, size) => ln.reduce((n, x) => n + uWidth(x, size), 0);

function drawText(cv, str, x, baseline, size, color, { bold = 0, skew = 0 } = {}) {
  let px = x;
  for (const ch of str) {
    const gid = font.gid(ch.codePointAt(0));
    if (ch.trim()) {
      const b = bold * size;
      const offs = bold ? [[0, 0], [b, 0], [b / 2, 0], [0, b * 0.45], [b, b * 0.45], [b / 2, b * 0.45]] : [[0, 0]];
      const mask = maxMasks(offs.map(([dx, dy]) => rasterize(glyphPolys(font, gid, px + dx, baseline - dy, size, skew), W, H)));
      if (mask) cv.blend(mask, color);
    }
    px += adv(ch, size);
  }
  return px - x;
}
const textW = (str, size) => [...str].reduce((n, ch) => n + adv(ch, size), 0);

/** 畫已排好的行：top 為第一行行框頂端；回傳總高度 */
function drawLines(cv, lines, x, top, size, lh, { color = INK, bold = 0, boldB = 0.03, markColor = MARK } = {}) {
  lines.forEach((ln, i) => {
    const lt = top + i * lh;
    const base = lt + (lh - size) / 2 + size * 0.88;
    let px = x;
    // 先畫螢光底
    let ms = null;
    const flush = (endX) => { if (ms != null) { cv.fillPolys([roundRect(ms - 3, lt + (lh - size) / 2 - 3, endX - ms + 6, size + 8, 5)], markColor); ms = null; } };
    for (const u of ln) {
      const w = uWidth(u, size);
      if (u.m && ms == null) ms = px;
      if (!u.m) flush(px);
      px += w;
    }
    flush(px);
    px = x;
    for (const u of ln) {
      px += drawText(cv, u.s, px, base, size, u.c || color, { bold: u.b ? boldB : bold });
    }
  });
  return lines.length * lh;
}

/* ---------- 共用元件 ---------- */
function background(cv) {
  for (let y = 0; y < H; y++) {
    const t = y / H;
    const c = [247 + (238 - 247) * t, 250 + (243 - 250) * t, 251 + (245 - 251) * t];
    cv.fillRect(0, y, W, 1, c);
  }
}
function logo(cv) {
  // 星鴻租管 logo（比照 1151214 右上角樣式）
  const ix = 946, iy = 40, s = 50;
  cv.fillPolys([[[ix, iy], [ix + s, iy], [ix + s, iy + s], [ix, iy + s]], [[ix + 4, iy + 4], [ix + 4, iy + s - 4], [ix + s - 4, iy + s - 4], [ix + s - 4, iy + 4]]], YEL);
  [[10, 22], [20, 12], [30, 18], [38, 26]].forEach(([dx, top]) => cv.fillRect(ix + dx, iy + top, 5, s - 4 - top, YEL));
  drawText(cv, '星鴻租管', 1006, 86, 50, '#ffffff', { bold: 0.05 });
  drawText(cv, 'SKY FUN', 946, 117, 21, '#ffffff', { bold: 0.06, skew: 0.2 });
  cv.fillPolys([roundRect(1056, 97, 184, 24, 4)], YEL);
  const t = '堅持誠信・用心服務';
  drawText(cv, t, 1056 + (184 - textW(t, 15)) / 2 - 1, 114, 15, NAVY, { bold: 0.06 });
}
function header(cv, kicker, title) {
  background(cv);
  cv.fillRect(0, 0, W, 148, NAVY);
  cv.fillPolys([roundRect(48, 23, 5, 26, 2)], '#3cc8b4');
  drawText(cv, kicker, 66, 46, 25, '#ffffff', { bold: 0.03 });
  const tw = textW(title, 46);
  if (66 + tw > 920) throw new Error('標題太長：' + title);
  drawText(cv, title, 48, 120, 46, '#ffffff', { bold: 0.05 });
  logo(cv);
}
const TONES = {
  teal: { border: '#b9dcdc', bg: '#eaf6f5', no: TEAL, head: TEAL },
  yellow: { border: '#eedf9a', bg: '#fdf7dc', no: BNAVY, head: BNAVY },
  navy: { border: '#c9d3e3', bg: '#eef2f8', no: BNAVY, head: BNAVY }
};
/** 編號區塊：左側斜切編號、右側內容（content(x, top, width, measureOnly) 回傳內容高度） */
function block(cv, { x, y, w, h, no, tone, noW = 158, noSize = 64 }, content) {
  const t = TONES[tone];
  cv.fillPolys([roundRect(x, y, w, h, 10)], t.border);
  cv.fillPolys([roundRect(x + 2, y + 2, w - 4, h - 4, 8)], t.bg);
  const px = x + 2, py = y + 2, ph = h - 4, r = 8;
  const panel = roundRect(px, py, noW, ph, [r, 0, 0, r]);
  // 右下斜切：把右下角往左移
  const cut = panel.map(([a, b]) => (a > px + noW - 1 && b > py + ph / 2 ? [px + noW * 0.84, b] : [a, b]));
  cv.fillPolys([cut], t.no);
  drawText(cv, no, px + (noW * 0.92 - textW(no, noSize)) / 2, py + ph / 2 + noSize * 0.36, noSize, '#ffffff', { bold: 0.06 });
  const cx = x + noW + 22, cw = w - noW - 22 - 26;
  const ch = content(cx, 0, cw, true);
  if (ch > h - 20) throw new Error(`區塊 ${no} 內容高度 ${ch} 超過 ${h - 20}`);
  content(cx, y + (h - ch) / 2, cw, false);
}
function headPara(head, runs, { hs = 34, ps = 25, gap = 8, tone = 'teal' } = {}) {
  return (cv, x, top, w, measure) => {
    const hl = layout([head], w, hs);
    const pl = layout(runs, w, ps);
    const hH = hl.length * hs * 1.3, pH = pl.length * ps * 1.55;
    if (!measure) {
      drawLines(cv, hl, x, top, hs, hs * 1.3, { color: TONES[tone].head, bold: 0.045 });
      drawLines(cv, pl, x, top + hH + gap, ps, ps * 1.55, { boldB: 0.03 });
    }
    return hH + gap + pH;
  };
}
const M = (t) => ({ t, m: true });

/* ---------- 第 1～3 張：行政管理部公告 ---------- */
const KICK = '行政管理部公告';
const TITLE = '客訴、訪查與契約作業暨派案提醒';

function twoBlocks(cv, a, b) {
  header(cv, KICK, TITLE);
  const top = 168, bottom = H - 18, gap = 18;
  const h = (bottom - top - gap) / 2;
  block(cv, { x: 22, y: top, w: W - 44, h, no: a.no, tone: a.tone }, (x, t, w, m) => a.fn(cv, x, t, w, m));
  block(cv, { x: 22, y: top + h + gap, w: W - 44, h, no: b.no, tone: b.tone }, (x, t, w, m) => b.fn(cv, x, t, w, m));
}

function slide1() {
  const cv = new Canvas(W, H);
  twoBlocks(cv,
    { no: '01', tone: 'teal', fn: headPara('客訴登錄與回覆', ['公會或中心相關客訴，一律登錄至', M('「行政專區 → 客訴專區」'), '。收到主管回覆後，請立即看過內容並通知公會。如有疑慮，請與主管確認或與總公司討論。']) },
    { no: '02', tone: 'yellow', fn: headPara('公會實地訪查專區', ['工具箱將新增', M('「公會實地訪查專區」'), '，可記錄訪查資料，並通知主管與業務。目前測試中，若測試順利，下週將安排操作教學。'], { tone: 'yellow' }) });
  return cv;
}
function slide2() {
  const cv = new Canvas(W, H);
  twoBlocks(cv,
    { no: '03', tone: 'teal', fn: headPara('轉租契約「是否列入應收」', ['此欄位會影響財務出入帳。如需變更，請', M('通知財務人員修改'), '。']) },
    { no: '04', tone: 'yellow', fn: headPara('契約修改權限', ['契約進入', M('「待產編」前'), '，主管與行政皆可修改。凡', M('已辦理實價登錄'), '的契約，一律不得修改，以確保登錄資料與紙本契約一致。'], { tone: 'yellow' }) });
  return cv;
}
function slide3() {
  const cv = new Canvas(W, H);
  header(cv, KICK, TITLE);
  const x = 22, w = W - 44, noW = 130;
  const rows = [
    ['派案類型', '業務', '代管', '簽約'],
    ['電銷-間／客服-間', '電服或客服', '接案業務', '接案業務'],
    ['電銷-直／客服-直', '電服或客服', '公司', '接案業務'],
    ['多元-間', '多元廠商名稱（多元-XXX）', '接案業務', '接案業務'],
    ['多元-直', '多元廠商名稱（多元-XXX）', '公司', '接案業務']
  ];
  const rowH = 37, ts = 21, hs = 29, ws = 20;
  const warnRuns = [{ t: '常見錯誤：', b: true, c: '#b42318' }, '「新媒合-電銷-間」的業務勿選營業處業務；「新媒合-電銷-直」的代管勿選業務本人。'];
  const content05 = (cx, top, cw, measure) => {
    const warnL = layout(warnRuns, cw - 24, ws);
    const warnH = warnL.length * ws * 1.5 + 12;
    const total = hs * 1.3 + 8 + rows.length * rowH + 10 + warnH;
    if (measure) return total;
    drawLines(cv, layout(['電服、客服與多元派案對照表'], cw, hs), cx, top, hs, hs * 1.3, { color: BNAVY, bold: 0.045 });
    let ty = top + hs * 1.3 + 8;
    const cols = [0.27, 0.4, 0.165, 0.165].map((f) => f * cw);
    cv.fillRect(cx, ty, cw, rows.length * rowH, '#c9d3e3');
    rows.forEach((r, ri) => {
      let cxx = cx;
      r.forEach((cell, ci) => {
        const bg = ri === 0 ? BNAVY : ci === 0 ? '#f3f6fb' : '#ffffff';
        cv.fillRect(cxx + 1.5, ty + 1.5, cols[ci] - 3, rowH - 3, bg);
        const color = ri === 0 ? '#ffffff' : ci === 0 ? BNAVY : cell === '公司' ? TEAL : INK;
        const bold = ri === 0 || ci === 0 || cell === '公司' ? 0.035 : 0;
        const tw = textW(cell, ts);
        if (tw > cols[ci] - 12) throw new Error('表格文字太寬：' + cell);
        drawText(cv, cell, cxx + (cols[ci] - tw) / 2, ty + rowH / 2 + ts * 0.36, ts, color, { bold });
        cxx += cols[ci];
      });
      ty += rowH;
    });
    ty += 10;
    cv.fillPolys([roundRect(cx, ty, cw, warnH, 8)], '#f3c2c2');
    cv.fillPolys([roundRect(cx + 1.5, ty + 1.5, cw - 3, warnH - 3, 7)], '#fff1f1');
    drawLines(cv, warnL, cx + 12, ty + 6, ws, ws * 1.5, { color: '#7a1f1f', boldB: 0.035 });
    return total;
  };
  const top = 164, bottom = H - 16, gap = 12;
  // 先量 05 需要多高
  const cw = w - noW - 22 - 26;
  const h05 = Math.ceil(content05(0, 0, cw, true)) + 22;
  block(cv, { x, y: top, w, h: h05, no: '05', tone: 'navy', noW, noSize: 56 }, content05);
  const h06 = bottom - (top + h05 + gap);
  block(cv, { x, y: top + h05 + gap, w, h: h06, no: '06', tone: 'teal', noW, noSize: 56 },
    (cx, t, cw2, m) => headPara('AI 秘書會議紀錄', ['本週起，由 ', M('AI 秘書負責會議紀錄'), '，同仁無須再排班做紀錄。'], { hs: 29, ps: 23, gap: 4 })(cv, cx, t, cw2, m));
  return cv;
}

/* ---------- 第 4～5 張：本週會議記錄「一、上週實價登錄錯誤樣態檢討」 ---------- */
const REC_KICK = '115/12/21 行政週會會議記錄摘錄';
const SRC = '出自：115/12/21 行政週會會議記錄「一、上週實價登錄錯誤樣態檢討」（本週小考實價登錄 20 題的主要出處）';
const R = (t) => ({ t, b: true, c: TEAL });
const RH = (t) => ({ t, b: true, c: '#b42318' });

function recSlide(title, items, { ls = 21 } = {}) {
  const cv = new Canvas(W, H);
  header(cv, REC_KICK, title);
  const x = 22, w = W - 44, top = 162, limit = H - 42, gap = 10;
  const lh = ls * 1.5, hs = 26;
  const tw = w - 36 - 22;
  const plans = items.map((it) => {
    const bl = it.bullets.map((b) => layout(b, tw, ls));
    const h = 10 + 40 + bl.reduce((n, l) => n + l.length * lh, 0) + 10;
    return { it, bl, h };
  });
  const need = plans.reduce((n, p) => n + p.h, 0) + gap * (plans.length - 1);
  if (top + need > limit) throw new Error(`${title} 內容高度 ${need} 超過 ${limit - top}`);
  const extra = (limit - top - need) / plans.length; // 平均分配剩餘空間，讓版面不會擠在上方
  let y = top;
  for (const p of plans) {
    const h = p.h + extra;
    const hot = !!p.it.hot;
    cv.fillPolys([roundRect(x, y, w, h, 10)], hot ? '#f3c2c2' : '#c9d3e3');
    cv.fillPolys([roundRect(x + 2, y + 2, w - 4, h - 4, 8)], hot ? '#fff7f7' : '#ffffff');
    let cy = y + 10 + extra / 2;
    const circ = [];
    for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; circ.push([x + 18 + 19 + 19 * Math.cos(a), cy + 19 + 19 * Math.sin(a)]); }
    cv.fillPolys([circ], hot ? '#b42318' : TEAL);
    drawText(cv, p.it.no, x + 37 - textW(p.it.no, 22) / 2, cy + 19 + 8, 22, '#ffffff', { bold: 0.05 });
    drawText(cv, p.it.head, x + 18 + 50, cy + 29, hs, BNAVY, { bold: 0.05 });
    cy += 40;
    p.bl.forEach((lines) => {
      const dot = [];
      for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; dot.push([x + 18 + 9 + 3.5 * Math.cos(a), cy + lh / 2 + 3.5 * Math.sin(a)]); }
      cv.fillPolys([dot], hot ? '#b42318' : TEAL);
      cy += drawLines(cv, lines, x + 18 + 22, cy, ls, lh, { boldB: 0.035 });
    });
    y += h + gap;
  }
  drawText(cv, SRC, 24, H - 14, 17, '#475569');
  return cv;
}
function slide4() {
  return recSlide('上週實價登錄錯誤樣態檢討（1/2）', [
    { no: '1', head: '領據／管理費漏勾問題', bullets: [
      [R('台北萬華區青年路 96 號三樓'), '：案件有領據，但行政未勾到領據；瑋瑜已協助確認財務通知，後續請務必留意填報與修改申請。'],
      [R('續轉包「領款收據」漏勾管理費'), '：因採領款收據處理續轉包、無匯款紀錄，若業務忘記勾選，行政容易遺漏。'],
      [R('包租金流核對原則'), '：正常包租進帳為「2 押 1 租」（例如月租 10,000 元應匯 30,000 元）；若匯入金額高於 2 押 1 租，多出金額應為 1 個月管理費，請務必與業務二次確認。']
    ] },
    { no: '2', hot: true, head: '審閱期與簽約日同日（嚴重錯誤）', bullets: [
      ['本週再度出現審閱期與簽約日同一天之案例（含台中件）。', RH('審閱期必須在簽約日前至少 4 天（中間須有完整 3 天）'), '，屬基本專業知識，請務必嚴格把關、不可再犯。']
    ] }
  ], { ls: 22 });
}
function slide5() {
  return recSlide('上週實價登錄錯誤樣態檢討（2/2）', [
    { no: '3', head: '紙本塗改／手寫異動，系統未同步更新', bullets: [
      [R('台南案'), '：表單二新增家電與家具，系統未同步修改。'],
      [R('台中向上路案'), '：紙本手動填入金額，系統未輸入金額。'],
      [R('台中另一案'), '：紙本劃掉管理費與停車費，系統未同步刪除。'],
      [R('處理原則'), '：只要紙本有塗改或增刪（不論是否使用複審檢核表），皆須核對系統是否一致；', R('權限內可直接修改者自行修正，權限鎖定無法修改者務必填單請經理修改'), '。']
    ] },
    { no: '4', head: '契約書檢附謄本錯誤', bullets: [
      ['複審時除核對塗改外，須確認契約書後方檢附為', R('第一類謄本'), '，且', R('物件地址正確'), '。']
    ] },
    { no: '5', head: '系統辨識與業務直接編輯 PDF 風險', bullets: [
      ['部分案件屬物審系統辨識誤差，亦有業務直接編輯 PDF 致無塗改痕跡、紙本與系統內容不一致（如透天／屋型資訊落差），審件時仍須保持警覺、仔細比對。']
    ] }
  ], { ls: 20 });
}

fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? Number(process.argv[2]) : 0;
[slide1, slide2, slide3, slide4, slide5].forEach((fn, i) => {
  if (only && only !== i + 1) return;
  const t0 = Date.now();
  const cv = fn();
  const file = path.join(OUT, String(i + 1).padStart(2, '0') + '.jpg');
  fs.writeFileSync(file, encodeJpeg(cv, 92));
  console.log('寫入', path.relative(ROOT, file), `${Date.now() - t0}ms`);
});
