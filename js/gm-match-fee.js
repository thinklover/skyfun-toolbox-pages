/* 總經理室｜媒合費可領金額表
 * 原始金額：政府費用表第 23 頁（新臺幣）；包租用「開發費」、代管用「媒合費」（處長 12/14 修改）
 * 領取規則：KB-457、TB-076（行政黃婷婷 12/13 確認）；開發費比照媒合費規則（處長 12/14）
 * 所有金額由程式從原始數字計算（不手寫結果、不四捨五入；有小數照實顯示）。
 * 包管費（包租）、代管費（代管）：每月金額，業務可領 20%（處長 12/14），不適用換居戶。
 * 純前端靜態表格，不呼叫任何 API。
 */
(function () {
  'use strict';

  /** 之後要改比例／金額，只改這裡 */
  const GM_MATCH_FEE_CONFIG = {
    source: '政府費用表第 23 頁；KB-457、TB-076（行政黃婷婷 12/13 確認）；開發費比照媒合費規則（處長 12/14）',
    /* 身分：只列弱勢戶、一般戶（處長 12/14 拿掉換居戶） */
    identities: [
      { key: 'weak', label: '弱勢戶' },
      { key: 'general', label: '一般戶' }
    ],
    /* 公司可領情況：fraction＝公司可領占全額比例 [分子, 分母]；agentPct＝發給業務的百分比 */
    scenarios: [
      { key: 'new', label: '新媒合（全額）', fraction: [1, 1], agentPct: 50 },
      { key: 'existing', label: '既存租約（1/2）', fraction: [1, 2], agentPct: 50 },
      { key: 'rematch', label: '再媒合／續約／換業者重簽（1/4）', fraction: [1, 4], agentPct: 30 }
    ],
    /* 兩組：包租＝開發費；代管＝媒合費。電銷欄的基數＝同地區同身分的全額 */
    groups: [
      {
        key: 'lease', title: '包租（開發費）', feeName: '開發費',
        regions: [
          { name: '桃園市、臺中市、新竹市、新竹縣', highlight: '桃一處', fees: { weak: 18000, general: 16000 } },
          { name: '臺北市', fees: { weak: 24000, general: 21000 } },
          { name: '新北市', fees: { weak: 22000, general: 19000 } },
          { name: '臺南市、高雄市', fees: { weak: 16000, general: 14000 } },
          { name: '其他縣（市）', fees: { weak: 13000, general: 12000 } }
        ],
        telesales: { key: 'tm-lease', label: '電銷-間-包租', agentPct: 40 },
        /* 包管費（每月，處長 12/14）：fees 依地區名稱對應上面 regions；pending＝待處長確認的身分 */
        monthly: {
          key: 'lease-monthly', title: '包管費（每月）', feeName: '包管費', agentPct: 20,
          fees: {
            '臺北市': { weak: 4000, general: 3000 },
            '新北市': { weak: 3600, general: 2600 },
            '桃園市、臺中市、新竹市、新竹縣': { weak: 3000, general: 2400 },
            '臺南市、高雄市': { weak: 2600, general: 2000 },
            '其他縣（市）': { weak: 2100, general: 1800 }
          },
          pending: {}
        }
      },
      {
        key: 'mgmt', title: '代管（媒合費）', feeName: '媒合費',
        regions: [
          { name: '桃園市、臺中市、新竹市、新竹縣', highlight: '桃一處', fees: { weak: 13000, general: 9400 } },
          { name: '臺北市', fees: { weak: 16000, general: 12000 } },
          { name: '新北市', fees: { weak: 14000, general: 10000 } },
          { name: '臺南市、高雄市', fees: { weak: 11000, general: 8400 } },
          { name: '其他縣（市）', fees: { weak: 9000, general: 7000 } }
        ],
        telesales: { key: 'tm-mgmt', label: '電銷-間-代管', agentPct: 30 },
        /* 代管費（每月，處長 12/14）：一般戶的臺南高雄、其他縣（市）由截斷的掃描判讀，標「待確認」 */
        monthly: {
          key: 'mgmt-monthly', title: '代管費（每月）', feeName: '代管費', agentPct: 20,
          fees: {
            '臺北市': { weak: 2400, general: 1700 },
            '新北市': { weak: 2200, general: 1500 },
            '桃園市、臺中市、新竹市、新竹縣': { weak: 1800, general: 1300 },
            '臺南市、高雄市': { weak: 1500, general: 1100 },
            '其他縣（市）': { weak: 1300, general: 1100 }
          },
          pending: {
            '臺南市、高雄市': ['general'],
            '其他縣（市）': ['general']
          }
        }
      }
    ],
    /* 「待確認」註記開關：處長確認金額後改成 false 即可隱藏 */
    pendingConfirm: true,
    pendingLabel: '待確認'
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
  function toFrac(x) {
    const s = String(x);
    if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error('媒合費設定數字格式不正確：' + s);
    const dot = s.indexOf('.');
    if (dot < 0) return [Number(s), 1];
    const decimals = s.length - dot - 1;
    return frac(Number(s.replace('.', '')), Math.pow(10, decimals));
  }
  function mul(a, b) { return frac(a[0] * b[0], a[1] * b[1]); }
  function pctFrac(p) { const f = toFrac(p); return frac(f[0], f[1] * 100); }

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

  function calcCell(fullAmount, sc) {
    const company = mul(toFrac(fullAmount), frac(sc.fraction[0], sc.fraction[1]));
    const agent = mul(company, pctFrac(sc.agentPct));
    return { company, agent };
  }
  function calcTelesales(fullAmount, ts) {
    const base = toFrac(fullAmount);
    return { base, agent: mul(base, pctFrac(ts.agentPct)) };
  }

  /** 每月包管費／代管費：規定金額 × 業務比例（分數運算，不四捨五入） */
  function calcMonthly(amount, m) {
    const base = toFrac(amount);
    return { base, agent: mul(base, pctFrac(m.agentPct)) };
  }

  /** 包管費／代管費資料（給畫面與 node 驗證用）：回傳 { groupKey: rows[] }；地區順序沿用 group.regions */
  function computeMonthly(cfg) {
    cfg = cfg || GM_MATCH_FEE_CONFIG;
    const out = {};
    cfg.groups.forEach((g) => {
      const m = g.monthly;
      if (!m) return;
      const rows = [];
      g.regions.forEach((region) => {
        const fees = m.fees[region.name];
        if (!fees) throw new Error(m.feeName + '缺少地區金額：' + region.name);
        const pendingKeys = (m.pending && m.pending[region.name]) || [];
        cfg.identities.forEach((idn) => {
          const c = calcMonthly(fees[idn.key], m);
          rows.push({
            group: g.key, region: region.name, highlight: region.highlight || '', identity: idn.label,
            base: fracToNumber(c.base), agent: fracToNumber(c.agent),
            baseText: fmtFrac(c.base), agentText: fmtFrac(c.agent),
            pending: pendingKeys.indexOf(idn.key) >= 0
          });
        });
      });
      out[g.key] = rows;
    });
    return out;
  }

  function groupByKey(cfg, key) {
    return cfg.groups.find((g) => g.key === key) || cfg.groups[0];
  }

  /** 整張表的資料（給畫面與 node 驗證用）：回傳 { groupKey: rows[] } */
  function computeTable(cfg) {
    cfg = cfg || GM_MATCH_FEE_CONFIG;
    const out = {};
    cfg.groups.forEach((g) => {
      const rows = [];
      g.regions.forEach((region) => {
        cfg.identities.forEach((idn) => {
          const full = region.fees[idn.key];
          const row = { group: g.key, region: region.name, highlight: region.highlight || '', identity: idn.label, full, cells: {}, telesales: null };
          cfg.scenarios.forEach((sc) => {
            const c = calcCell(full, sc);
            row.cells[sc.key] = { company: fracToNumber(c.company), agent: fracToNumber(c.agent), companyText: fmtFrac(c.company), agentText: fmtFrac(c.agent) };
          });
          const t = calcTelesales(full, g.telesales);
          row.telesales = { base: fracToNumber(t.base), agent: fracToNumber(t.agent), baseText: fmtFrac(t.base), agentText: fmtFrac(t.agent) };
          rows.push(row);
        });
      });
      out[g.key] = rows;
    });
    return out;
  }

  /* ---------- 畫面 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function renderGroup(cfg, g, rows) {
    const headScenarios = cfg.scenarios.map((sc) =>
      '<th class="gmf-th">' + esc(sc.label) + '<span class="gmf-th-sub">業務 ' + esc(sc.agentPct) + '%</span></th>').join('');
    const headTs = '<th class="gmf-th gmf-th--ts">' + esc(g.telesales.label) + '<span class="gmf-th-sub">業務 ' + esc(g.telesales.agentPct) + '%</span>' +
      '<span class="gmf-th-sub gmf-th-base">＝' + esc(g.feeName) + '全額 × ' + esc(g.telesales.agentPct) + '%</span></th>';
    const body = [];
    let lastRegion = null;
    rows.forEach((r) => {
      const first = r.region !== lastRegion;
      lastRegion = r.region;
      const cls = ['gmf-row'];
      if (r.highlight) cls.push('gmf-row--hl');
      if (first) cls.push('gmf-row--first');
      const regionCell = first
        ? '<th scope="rowgroup" rowspan="' + cfg.identities.length + '" class="gmf-region"><span class="gmf-region-name">' + esc(r.region) + '</span>' +
          (r.highlight ? '<span class="gmf-tag">' + esc(r.highlight) + '</span>' : '') + '</th>'
        : '';
      const cells = cfg.scenarios.map((sc) => {
        const c = r.cells[sc.key];
        return '<td class="gmf-cell"><span class="gmf-co">公司 ' + c.companyText + '</span><span class="gmf-ag">業務 ' + c.agentText + '</span></td>';
      }).join('');
      const tsCell = '<td class="gmf-cell gmf-cell--ts"><span class="gmf-co">' + esc(g.feeName) + '全額 ' + r.telesales.baseText + '</span><span class="gmf-ag">業務 ' + r.telesales.agentText + '</span></td>';
      body.push('<tr class="' + cls.join(' ') + '">' + regionCell + '<td class="gmf-idn">' + esc(r.identity) + '</td>' + cells + tsCell + '</tr>');
    });
    return '<section class="gmf-group" data-gmf-group="' + esc(g.key) + '">' +
      '<h3 class="gmf-group-title">' + esc(g.title) + '</h3>' +
      '<div class="msb-table-wrap gmf-wrap"><table class="msb-table gmf-table">' +
      '<thead><tr><th class="gmf-th">地區</th><th class="gmf-th">身分</th>' + headScenarios + headTs + '</tr></thead>' +
      '<tbody>' + body.join('') + '</tbody></table></div></section>';
  }

  function renderMonthly(cfg, g, rows) {
    const m = g.monthly;
    if (!m || !rows || !rows.length) return '';
    const pendTag = cfg.pendingConfirm ? '<span class="gmf-pending">' + esc(cfg.pendingLabel || '待確認') + '</span>' : '';
    const body = [];
    let lastRegion = null;
    rows.forEach((r) => {
      const first = r.region !== lastRegion;
      lastRegion = r.region;
      const cls = ['gmf-row'];
      if (r.highlight) cls.push('gmf-row--hl');
      if (first) cls.push('gmf-row--first');
      const regionCell = first
        ? '<th scope="rowgroup" rowspan="' + cfg.identities.length + '" class="gmf-region"><span class="gmf-region-name">' + esc(r.region) + '</span>' +
          (r.highlight ? '<span class="gmf-tag">' + esc(r.highlight) + '</span>' : '') + '</th>'
        : '';
      const pend = r.pending ? pendTag : '';
      body.push('<tr class="' + cls.join(' ') + '">' + regionCell + '<td class="gmf-idn">' + esc(r.identity) + '</td>' +
        '<td class="gmf-cell"><span class="gmf-co">規定 ' + r.baseText + '</span>' + pend + '</td>' +
        '<td class="gmf-cell"><span class="gmf-ag">業務 ' + r.agentText + '</span>' + pend + '</td></tr>');
    });
    return '<div class="gmf-monthly" data-gmf-monthly="' + esc(m.key) + '">' +
      '<h4 class="gmf-monthly-title">' + esc(m.title) + '<span class="gmf-monthly-sub">業務可領 ' + esc(m.agentPct) + '%・不適用換居戶</span></h4>' +
      '<div class="msb-table-wrap gmf-wrap"><table class="msb-table gmf-table gmf-table--monthly">' +
      '<colgroup><col class="gmf-mcol-region"><col class="gmf-mcol-idn"><col class="gmf-mcol-base"><col class="gmf-mcol-agent"></colgroup>' +
      '<thead><tr><th class="gmf-th">地區</th><th class="gmf-th">身分</th>' +
      '<th class="gmf-th">規定金額（每月）</th>' +
      '<th class="gmf-th">業務可領 ' + esc(m.agentPct) + '%<span class="gmf-th-sub">＝' + esc(m.feeName) + ' × ' + esc(m.agentPct) + '%</span></th></tr></thead>' +
      '<tbody>' + body.join('') + '</tbody></table></div></div>';
  }

  function render(root, cfg) {
    cfg = cfg || GM_MATCH_FEE_CONFIG;
    if (!root) return;
    const data = computeTable(cfg);
    const monthly = computeMonthly(cfg);
    const pct = (k) => esc((cfg.scenarios.find((s) => s.key === k) || {}).agentPct);
    const tabs = cfg.groups.map((g, i) =>
      '<button type="button" class="gmf-tab' + (i === 0 ? ' is-on' : '') + '" data-gmf-tab="' + esc(g.key) + '" aria-pressed="' + (i === 0 ? 'true' : 'false') + '">' + esc(g.title) + '</button>').join('');
    const groups = cfg.groups.map((g, i) => {
      const html = renderGroup(cfg, g, data[g.key]).replace(/<\/section>$/, renderMonthly(cfg, g, monthly[g.key]) + '</section>');
      return i === 0 ? html : html.replace('class="gmf-group"', 'class="gmf-group" hidden');
    }).join('');
    const monthlyText = cfg.groups.filter((g) => g.monthly)
      .map((g) => esc(g.monthly.feeName) + '（' + esc(g.title.replace(/（.*$/, '')) + '）業務可領 ' + esc(g.monthly.agentPct) + '%').join('、');
    const tsText = cfg.groups.map((g) => esc(g.telesales.label) + '＝' + esc(g.feeName) + '全額 × ' + esc(g.telesales.agentPct) + '%').join('；');
    root.innerHTML =
      '<div class="msb-head-row">' +
        '<h2 class="msb-page-title">媒合費可領金額表</h2>' +
        '<span class="gmf-unit">新臺幣・元</span>' +
      '</div>' +
      '<div class="gmf-tabs" role="group" aria-label="包租／代管切換">' + tabs + '</div>' +
      '<p class="gmf-legend"><span class="gmf-co">公司 ＝ 公司可領金額（包租為開發費、代管為媒合費）</span><span class="gmf-ag">業務 ＝ 業務可領金額</span></p>' +
      groups +
      '<div class="gmf-rules">' +
        '<h3>領取規則</h3>' +
        '<ul>' +
          '<li>媒合費只有物件「<b>第一次加入社宅</b>」時能領全額或半額：計畫外的租賃住宅首次媒合領<b>全額</b>；原本就在租的案件首次加入領 <b>1/2</b>。</li>' +
          '<li>之後的再媒合、續約、換業者重簽都領 <b>1/4</b>。</li>' +
          '<li><b>4 期以後計畫內媒合費合計最多 3 次（第一次之後最多再領 2 次）</b>。</li>' +
          '<li><b>開發費比照媒合費規則（處長 12/14）</b>：包租的開發費同樣只有第一次加入可領全額或 1/2，之後每次 1/4，合計最多 3 次。</li>' +
          '<li>業務比例：新媒合 ' + pct('new') + '%、既存租約 ' + pct('existing') + '%、再媒合／續約／換業者重簽 ' + pct('rematch') + '%；' + tsText + '。</li>' +
          (monthlyText ? '<li><b>包管費（包租）、代管費（代管）為每月金額</b>：' + monthlyText + '；包管費、代管費不適用換居戶。</li>' : '') +
          '<li>金額依原始數字以 ×1、×1/2、×1/4 及業務比例計算，不四捨五入。</li>' +
        '</ul>' +
        '<p class="gmf-src">來源：' + esc(cfg.source) + '</p>' +
      '</div>';
    root.querySelectorAll('[data-gmf-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-gmf-tab');
        root.querySelectorAll('[data-gmf-tab]').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('is-on', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        root.querySelectorAll('[data-gmf-group]').forEach((sec) => { sec.hidden = sec.getAttribute('data-gmf-group') !== key; });
      });
    });
  }

  function mount() {
    const root = document.getElementById('gm-mfee-root');
    if (root) render(root);
  }

  const api = { config: GM_MATCH_FEE_CONFIG, computeTable, computeMonthly, render, mount, fmtFrac, groupByKey };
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
