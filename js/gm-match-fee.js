/* 總經理室｜媒合費可領金額表
 * 原始金額：政府費用表第 23 頁（新臺幣，全額媒合費）
 * 領取規則：KB-457、TB-076（行政黃婷婷 12/13 確認）
 * 所有金額由程式從原始數字計算（不手寫結果、不四捨五入；有小數照實顯示）。
 * 純前端靜態表格，不呼叫任何 API。
 */
(function () {
  'use strict';

  /** 之後要改比例／基數，只改這裡 */
  const GM_MATCH_FEE_CONFIG = {
    source: '政府費用表第 23 頁；KB-457、TB-076（行政黃婷婷 12/13 確認）',
    /* 身分（欄位 key 對應 regions[].fees） */
    identities: [
      { key: 'weak', label: '弱勢戶' },
      { key: 'general', label: '一般戶' },
      { key: 'swap', label: '換居戶', note: '私換私模式' }
    ],
    /* 地區原始金額（全額）。highlight：桃一處所在地區，排第一列並標示 */
    regions: [
      { name: '桃園市、臺中市、新竹市、新竹縣', highlight: '桃一處', fees: { weak: 13000, general: 9400, swap: 13000 } },
      { name: '臺北市', fees: { weak: 16000, general: 12000, swap: 16000 } },
      { name: '新北市', fees: { weak: 14000, general: 10000, swap: 14000 } },
      { name: '臺南市、高雄市', fees: { weak: 11000, general: 8400, swap: 11000 } },
      { name: '其他縣（市）', fees: { weak: 9000, general: 7000, swap: 9000 } }
    ],
    /* 公司可領情況：fraction＝公司可領占全額比例 [分子, 分母]；agentPct＝發給業務的百分比 */
    scenarios: [
      { key: 'new', label: '新媒合（全額）', fraction: [1, 1], agentPct: 50 },
      { key: 'existing', label: '原本在租首次加入（1/2）', fraction: [1, 2], agentPct: 50 },
      { key: 'rematch', label: '再媒合／續約／換業者重簽（1/4）', fraction: [1, 4], agentPct: 30 }
    ],
    /* 電銷：baseScenario＝用哪個情況的公司可領金額當基數；basePending＝基數尚待處長確認 */
    telesales: [
      { key: 'tm-mgmt', label: '電銷-間-代管', agentPct: 30, baseScenario: 'new', basePending: true },
      { key: 'tm-lease', label: '電銷-間-包租', agentPct: 40, baseScenario: 'new', basePending: true }
    ]
  };

  /* ---------- 精確計算（分數運算，避免浮點誤差，不四捨五入） ---------- */
  function gcd(a, b) {
    a = Math.abs(a); b = Math.abs(b);
    while (b) { const t = a % b; a = b; b = t; }
    return a || 1;
  }
  function frac(n, d) {
    if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) throw new Error('媒合費設定數字不正確');
    if (d < 0) { n = -n; d = -d; }
    const g = gcd(n, d);
    return [n / g, d / g];
  }
  /** 有限小數（如 50、33.5）轉成分數 */
  function toFrac(x) {
    const s = String(x);
    if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error('媒合費設定數字格式不正確：' + s);
    const dot = s.indexOf('.');
    if (dot < 0) return [Number(s), 1];
    const decimals = s.length - dot - 1;
    return frac(Number(s.replace('.', '')), Math.pow(10, decimals));
  }
  function mul(a, b) { return frac(a[0] * b[0], a[1] * b[1]); }

  /** 分數轉十進位字串（長除法，照實展開；無限循環時最多 10 位並加 …） */
  function fracToDecimalString(f) {
    let [n, d] = f;
    const neg = n < 0;
    n = Math.abs(n);
    const intPart = Math.floor(n / d);
    let r = n % d;
    let dec = '';
    while (r && dec.length < 10) {
      r *= 10;
      dec += String(Math.floor(r / d));
      r %= d;
    }
    return { neg, intPart, dec, repeating: r !== 0 };
  }
  function fmtFrac(f) {
    const p = fracToDecimalString(f);
    const intStr = String(p.intPart).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (p.neg ? '-' : '') + intStr + (p.dec ? '.' + p.dec + (p.repeating ? '…' : '') : '');
  }
  function fracToNumber(f) { return f[0] / f[1]; }

  function scenarioByKey(cfg, key) {
    return cfg.scenarios.find((s) => s.key === key) || cfg.scenarios[0];
  }

  /** 計算單一格：回傳 { company, agent }（皆為分數） */
  function calcCell(cfg, fullAmount, scenarioKey) {
    const sc = scenarioByKey(cfg, scenarioKey);
    const company = mul(toFrac(fullAmount), frac(sc.fraction[0], sc.fraction[1]));
    const agent = mul(company, frac(toFrac(sc.agentPct)[0], toFrac(sc.agentPct)[1] * 100));
    return { company, agent, pct: sc.agentPct };
  }
  function calcTelesales(cfg, fullAmount, ts) {
    const base = calcCell(cfg, fullAmount, ts.baseScenario).company;
    const p = toFrac(ts.agentPct);
    const agent = mul(base, frac(p[0], p[1] * 100));
    return { base, agent, pct: ts.agentPct };
  }

  /** 整張表的資料（給畫面與 node 驗證用） */
  function computeTable(cfg) {
    cfg = cfg || GM_MATCH_FEE_CONFIG;
    const rows = [];
    cfg.regions.forEach((region) => {
      cfg.identities.forEach((idn) => {
        const full = region.fees[idn.key];
        const row = { region: region.name, highlight: region.highlight || '', identity: idn.label, full, cells: {}, telesales: {} };
        cfg.scenarios.forEach((sc) => {
          const c = calcCell(cfg, full, sc.key);
          row.cells[sc.key] = { company: fracToNumber(c.company), agent: fracToNumber(c.agent), companyText: fmtFrac(c.company), agentText: fmtFrac(c.agent), pct: c.pct };
        });
        cfg.telesales.forEach((ts) => {
          const t = calcTelesales(cfg, full, ts);
          row.telesales[ts.key] = { base: fracToNumber(t.base), agent: fracToNumber(t.agent), baseText: fmtFrac(t.base), agentText: fmtFrac(t.agent), pct: t.pct };
        });
        rows.push(row);
      });
    });
    return rows;
  }

  /* ---------- 畫面 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function render(root, cfg) {
    cfg = cfg || GM_MATCH_FEE_CONFIG;
    if (!root) return;
    const rows = computeTable(cfg);
    const anyPending = cfg.telesales.some((t) => t.basePending);

    const headScenarios = cfg.scenarios.map((sc) =>
      `<th class="gmf-th">${esc(sc.label)}<span class="gmf-th-sub">業務 ${esc(sc.agentPct)}%</span></th>`).join('');
    const headTs = cfg.telesales.map((ts) => {
      const baseLabel = scenarioByKey(cfg, ts.baseScenario).label;
      return `<th class="gmf-th gmf-th--ts">${esc(ts.label)}<span class="gmf-th-sub">業務 ${esc(ts.agentPct)}%</span>` +
        (ts.basePending ? `<span class="gmf-pending">基數待處長確認</span><span class="gmf-th-sub">暫用${esc(baseLabel)}</span>` : '') +
        '</th>';
    }).join('');

    const body = [];
    let lastRegion = null;
    rows.forEach((r) => {
      const first = r.region !== lastRegion;
      lastRegion = r.region;
      const span = cfg.identities.length;
      const cls = ['gmf-row'];
      if (r.highlight) cls.push('gmf-row--hl');
      if (first) cls.push('gmf-row--first');
      const regionCell = first
        ? `<th scope="rowgroup" rowspan="${span}" class="gmf-region">${esc(r.region)}${r.highlight ? `<span class="gmf-tag">${esc(r.highlight)}</span>` : ''}</th>`
        : '';
      const cells = cfg.scenarios.map((sc) => {
        const c = r.cells[sc.key];
        return `<td class="gmf-cell"><span class="gmf-co">公司 ${c.companyText}</span><span class="gmf-ag">業務 ${c.agentText}</span></td>`;
      }).join('');
      const tsCells = cfg.telesales.map((ts) => {
        const t = r.telesales[ts.key];
        return `<td class="gmf-cell gmf-cell--ts"><span class="gmf-co">基數 ${t.baseText}${ts.basePending ? '<sup class="gmf-star">*</sup>' : ''}</span><span class="gmf-ag">業務 ${t.agentText}</span></td>`;
      }).join('');
      body.push(`<tr class="${cls.join(' ')}">${regionCell}<td class="gmf-idn">${esc(r.identity)}</td>${cells}${tsCells}</tr>`);
    });

    const swapNote = cfg.identities.find((i) => i.note);
    root.innerHTML =
      `<div class="msb-head-row">
        <h2 class="msb-page-title">媒合費可領金額表</h2>
        <span class="gmf-unit">新臺幣・元</span>
      </div>
      ${anyPending ? '<p class="gmf-alert">⚠️ 電銷兩欄（' + cfg.telesales.filter((t) => t.basePending).map((t) => esc(t.label)).join('、') + '）的<b>基數待處長確認</b>，目前暫以同地區、同身分的「新媒合全額」當基數計算。</p>' : ''}
      <p class="gmf-legend"><span class="gmf-co">公司 ＝ 公司可領媒合費</span><span class="gmf-ag">業務 ＝ 業務可領金額</span></p>
      <div class="msb-table-wrap gmf-wrap">
        <table class="msb-table gmf-table">
          <thead><tr><th class="gmf-th">地區</th><th class="gmf-th">身分</th>${headScenarios}${headTs}</tr></thead>
          <tbody>${body.join('')}</tbody>
        </table>
      </div>
      <div class="gmf-rules">
        <h3>領取規則</h3>
        <ul>
          <li>媒合費只有物件「<b>第一次加入社宅</b>」時能領全額或半額：計畫外的租賃住宅首次媒合領<b>全額</b>；原本就在租的案件首次加入領 <b>1/2</b>。</li>
          <li>之後的再媒合、續約、換業者重簽都領 <b>1/4</b>。</li>
          <li><b>4 期以後計畫內媒合費合計最多 3 次（第一次之後最多再領 2 次）</b>。</li>
          <li>業務比例：新媒合 ${esc(scenarioByKey(cfg, 'new').agentPct)}%、原本在租首次加入 ${esc(scenarioByKey(cfg, 'existing').agentPct)}%（公司的 1/2 金額 × ${esc(scenarioByKey(cfg, 'existing').agentPct)}%）、再媒合／續約／換業者重簽 ${esc(scenarioByKey(cfg, 'rematch').agentPct)}%；${cfg.telesales.map((t) => esc(t.label) + ' ' + esc(t.agentPct) + '%').join('、')}。</li>
          ${swapNote ? `<li>${esc(swapNote.label)}為${esc(swapNote.note)}。</li>` : ''}
          ${anyPending ? '<li><sup class="gmf-star">*</sup> 電銷欄「基數」待處長確認，暫用新媒合全額。</li>' : ''}
          <li>金額依原始數字以 ×1、×1/2、×1/4 及業務比例計算，不四捨五入。</li>
        </ul>
        <p class="gmf-src">來源：${esc(cfg.source)}</p>
      </div>`;
  }

  function mount() {
    const root = document.getElementById('gm-mfee-root');
    if (root) render(root);
  }

  const api = { config: GM_MATCH_FEE_CONFIG, computeTable, render, mount, fmtFrac };
  if (typeof window !== 'undefined') {
    window.GM_MATCH_FEE_CONFIG = GM_MATCH_FEE_CONFIG;
    window.GmMatchFee = api;
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
      else mount();
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
