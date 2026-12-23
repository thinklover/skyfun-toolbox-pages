/**
 * 業務專區 › 星鴻服務之星（115/11/20 總經理室簽呈）
 * 業務上傳五星好評證明、看自己的進度；處經理／區協理／總經理室彙整與標記。
 * 資料走 Supabase RPC（service_star_*），截圖存 Storage bucket「service-star」。
 * SQL：service-star.sql（資料表、bucket、RPC）；回滾：service-star-rollback.sql。
 */
(function (g) {
  'use strict';

  /* ========== 辦法常數與純函式（可在 node 單測） ========== */
  const PERIOD = {
    start: '2026-11-29',      // 115 年第 12 業績月第一天（11/29）
    end: '2027-02-28',        // 116 年第 2 業績月最後一天（2/28）
    // 截止上傳時間（台北時間 116/02/28 晚間 18:00）。唯一設定點：要改截止時間就改這裡，
    // 並同步改 Supabase public.service_star_settings（key = upload_closes_at），見 supabase/pending-service-star-deadline-20261209/README.md
    uploadClosesAt: '2027-02-28T18:00:00+08:00',
    deadline: '2027-02-28',   // 截止日（只供顯示，須與 uploadClosesAt 同一天）
    deadlineLabel: '116/02/28 晚間 18:00',
    label: '115/12 至 116/02 業績月',
    announce: '115/11/20'
  };
  const SERVICE_TYPES = ['新媒合', '續約', '修繕', '其他'];
  const STATUS = {
    submitted: '已上傳',
    reviewing: '審核中',
    qualified: '合格',
    rejected: '不合格',
    paid: '已發獎'
  };
  const STATUS_ORDER = ['submitted', 'reviewing', 'qualified', 'rejected', 'paid'];
  const REJECT_REASONS = ['非五星評論', '評論時間不在活動期間', '非活動期間新增的房東／房客', '同一房東／房客重複', '截圖不清楚或無法辨識', '疑似虛假評論', '其他'];

  function pad(n) { return String(n).padStart(2, '0'); }

  /** 業績月：上月 29 日～本月 28 日。以字串日期計算，不受時區影響。 */
  function perfMonthOf(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr || ''));
    if (!m) return null;
    let y = +m[1];
    let mo = +m[2];
    const d = +m[3];
    if (d >= 29) {
      mo += 1;
      if (mo > 12) { mo = 1; y += 1; }
    }
    return { year: y, month: mo, key: y + '-' + pad(mo), label: (y - 1911) + '/' + pad(mo) };
  }
  function perfMonthRange(year, month) {
    const sy = month === 1 ? year - 1 : year;
    const sm = month === 1 ? 12 : month - 1;
    return { start: sy + '-' + pad(sm) + '-29', end: year + '-' + pad(month) + '-28' };
  }
  const PERF_MONTHS = [[2026, 12], [2027, 1], [2027, 2]].map(function (p) {
    const r = perfMonthRange(p[0], p[1]);
    return { key: p[0] + '-' + pad(p[1]), label: (p[0] - 1911) + '/' + pad(p[1]), start: r.start, end: r.end };
  });
  function rocDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? (+m[1] - 1911) + '/' + m[2] + '/' + m[3] : '';
  }

  /** 評論時間（YYYY-MM-DDTHH:mm，台北時間）是否可上傳。nowLocal 同格式。 */
  function checkReviewTime(val, nowLocal) {
    const s = String(val || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return { ok: false, error: '請填評論時間' };
    const day = s.slice(0, 10);
    if (day < PERIOD.start || day > PERIOD.end) {
      return {
        ok: false,
        error: '評論時間 ' + rocDate(day) + ' 不在活動期間內（' + rocDate(PERIOD.start) + ' 至 ' + rocDate(PERIOD.end) + '，' + PERIOD.label + '），不能上傳'
      };
    }
    if (nowLocal && s > nowLocal) return { ok: false, error: '評論時間不能晚於現在' };
    return { ok: true, perfMonth: perfMonthOf(day) };
  }
  /**
   * 是否還能上傳：現在（絕對時間）早於 PERIOD.uploadClosesAt。
   * now 可省略（用 Date.now()），或給毫秒數、Date、可被 Date.parse 的字串（node 單測用）。
   * 用絕對時間比較，使用者電腦設在哪個時區都一樣。
   */
  const UPLOAD_CLOSES_MS = Date.parse(PERIOD.uploadClosesAt);
  function uploadOpen(now) {
    let t;
    if (now == null || now === '') t = Date.now();
    else if (now instanceof Date) t = now.getTime();
    else if (typeof now === 'number') t = now;
    else t = Date.parse(String(now));
    if (!isFinite(t) || !isFinite(UPLOAD_CLOSES_MS)) return false;
    return t < UPLOAD_CLOSES_MS;
  }

  /** 獎金：滿 2 筆起每筆 100（從第 1 筆算、無上限）；滿 15 筆再加發 500。滿 5 筆為服務之星資格，不另加錢。 */
  function bonusFor(n) {
    n = Math.max(0, n | 0);
    if (n < 2) return 0;
    return n * 100 + (n >= 15 ? 500 : 0);
  }
  function isStar(n) { return (n | 0) >= 5; }
  function nextStep(n) {
    n = Math.max(0, n | 0);
    if (n < 2) return { need: 2 - n, text: '再 ' + (2 - n) + ' 筆合格，就從第 1 筆起每筆領 100 元' };
    if (n < 5) return { need: 5 - n, text: '再 ' + (5 - n) + ' 筆可得服務之星資格' };
    if (n < 15) return { need: 15 - n, text: '再 ' + (15 - n) + ' 筆可加發 500 元（15 筆合計 2,000 元）' };
    return { need: 0, text: '已達最高級距，之後每多 1 筆合格再加 100 元' };
  }
  function normLandlord(s) {
    return String(s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\u3000.,，。、·\-_()（）]/g, '')
      .replace(/(先生|小姐|女士|君)$/, '');
  }
  function countByStatus(list) {
    const c = { total: list.length, submitted: 0, reviewing: 0, qualified: 0, rejected: 0, paid: 0 };
    list.forEach(function (e) { if (c[e.status] != null) c[e.status] += 1; });
    c.qual = c.qualified + c.paid; // 計獎用合格筆數（含已發獎）
    return c;
  }
  /** 這位業務的獎金試算：待領 = 全部合格的獎金 − 已發獎筆數對應的獎金 */
  function prize(list) {
    const c = countByStatus(list);
    const total = bonusFor(c.qual);
    const paid = bonusFor(c.paid);
    return { counts: c, total: total, paid: paid, pending: Math.max(0, total - paid), star: isStar(c.qual), next: nextStep(c.qual) };
  }
  /** 重複標記：同業務同房東、其他業務同房東（只算還沒被判不合格的） */
  function dupInfo(entry, all) {
    const k = entry.landlordKey;
    const live = all.filter(function (o) { return o.id !== entry.id && o.landlordKey === k && o.status !== 'rejected'; });
    return {
      same: live.filter(function (o) { return o.salesKey === entry.salesKey; }),
      other: live.filter(function (o) { return o.salesKey !== entry.salesKey; })
    };
  }
  /** 權限：沿用工具箱既有判斷（toolbox-auth.js 的 canViewAllScores 同一套職稱與處別規則）。 */
  const OFFICE_MGR_TITLES = ['營業處經理', '處經理', '儲備處經理', '儲備營業處經理'];
  const REGION_TITLES = ['營業區協理', '區協理'];
  function roleOf(u) {
    u = u || {};
    const team = String(u.team || '').trim();
    const title = String(u.jobTitle || u.job_title || '').trim();
    if (u.full) return { level: 'all', label: '全公司', scopeTeam: '' };
    if (title === '工讀生') return { level: 'none', label: '', scopeTeam: '' };
    if (team === '總經理室') return { level: 'all', label: '總經理室', scopeTeam: '' };
    if (REGION_TITLES.indexOf(title) >= 0) return { level: 'all', label: '區協理', scopeTeam: '' };
    if (OFFICE_MGR_TITLES.indexOf(title) >= 0) return { level: 'office', label: '處經理（' + (team || '未填處別') + '）', scopeTeam: team };
    /* 行政管理部：同一個後台，只能看與匯出，進入前要先輸入總管密碼（沿用工具箱的 toolbox_check_admin） */
    if (team === '行政管理部' || title.indexOf('行政') >= 0) return { level: 'admin', label: '行政管理部', scopeTeam: '' };
    return { level: 'none', label: '', scopeTeam: '' };
  }
  /** 只有這兩位能標記／撤銷「已發獎」 */
  const PAYERS = ['簡為倢', '邱奕棋'];
  function canMarkPaid(u) { return !!u && PAYERS.indexOf(String(u.name || '').trim()) >= 0; }
  /** 能標合格／不合格：處經理（自己處）、區協理、總經理室、全區開通；行政只能看 */
  function canReview(role) { return !!role && (role.level === 'all' || role.level === 'office'); }
  /** 申請用清冊（xlsx）的內容模型。kind：office 處長彙整、region 區主管呈報、gm 總經理室申請。 */
  const STAGES = {
    office: { name: '處長彙整', sign: ['處長：', '日期：'] },
    region: { name: '區主管呈報', sign: ['處長：', '區主管：', '日期：'] },
    gm: { name: '總經理室申請', sign: ['處長：', '區主管：', '總經理室：', '日期：'] }
  };
  function buildReportModel(o) {
    const st = STAGES[o.kind];
    const gm = o.kind === 'gm';
    const nc = gm ? 9 : 7;
    const last = colLetter(nc - 1);
    const bySalesMap = {};
    o.list.forEach(function (e) { (bySalesMap[e.salesKey] = bySalesMap[e.salesKey] || { team: e.salesTeam, name: e.salesName, list: [] }).list.push(e); });
    const people = Object.keys(bySalesMap).map(function (k) { return bySalesMap[k]; })
      .filter(function (x) { return !o.team || x.team === o.team; })
      .sort(function (a, b) { return a.team.localeCompare(b.team, 'zh-Hant') || a.name.localeCompare(b.name, 'zh-Hant'); });
    const head = ['營業處', '業務', '合格筆數（累計）', '獎金試算（元）', '已發獎（元）', '本次待申請（元）', '服務之星資格'].concat(gm ? ['申請項目', '官網刊登同意（待本人確認）'] : []);
    const rows = [];
    rows.push([{ v: '星鴻服務之星獎勵　' + st.name + '清冊', s: 'title' }]);
    rows.push([{ v: '範圍：' + o.scopeName + '　篩選：' + o.monthLabel + '　活動期間：' + PERIOD.label + '（評論時間 ' + rocDate(PERIOD.start) + ' 至 ' + rocDate(PERIOD.end) + '）', s: 'meta' }]);
    rows.push([{ v: '產出時間：' + String(o.now).replace('T', ' ') + '（台北時間）', s: 'meta' }]);
    rows.push([{ v: '說明：同一房東／房客每位業務限計 1 筆；滿 2 筆起每筆 100 元，滿 5 筆為服務之星資格，滿 15 筆再加發 500 元。獎金為試算，以總經理室核發為準；已發獎的評論請勿重複請領。', s: 'note' }]);
    rows.push(null);
    rows.push(head.map(function (h) { return { v: h, s: 'head' }; }));
    const first = rows.length + 1;
    let shown = 0;
    people.forEach(function (x) {
      const p = prize(x.list);
      if (o.kind === 'region' && p.counts.qual === 0) return;
      if (gm && p.pending === 0 && !(p.star && p.counts.qualified > 0)) return;
      const items = [];
      if (p.pending > 0) items.push('獎勵金 ' + p.pending.toLocaleString('en-US') + ' 元');
      if (p.star) items.push('服務之星資格');
      const row = [{ v: x.team, s: 'text' }, { v: x.name, s: 'text' }, { v: p.counts.qual, s: 'int' }, { v: p.total, s: 'int' }, { v: p.paid, s: 'int' }, { v: p.pending, s: 'int' }, { v: p.star ? '是' : '否', s: 'text' }];
      if (gm) { row.push({ v: items.join('＋'), s: 'text' }); row.push({ v: p.star ? '' : '—', s: 'text' }); }
      rows.push(row);
      shown += 1;
    });
    const lastRow = rows.length;
    const sumCol = function (ci, key) {
      const L = colLetter(ci);
      let v = 0;
      for (let r = first - 1; r < lastRow; r++) v += Number(rows[r][ci].v) || 0;
      return shown ? { v: v, f: 'SUM(' + L + first + ':' + L + lastRow + ')', s: 'totalInt' } : { v: 0, s: 'totalInt' };
    };
    const starCount = rows.slice(first - 1, lastRow).filter(function (r) { return r[6].v === '是'; }).length;
    const tot = [{ v: '合計（' + shown + ' 位）', s: 'totalLabel' }, { v: ' ', s: 'totalLabel' }, sumCol(2), sumCol(3), sumCol(4), sumCol(5),
      shown ? { v: starCount, f: 'COUNTIF(G' + first + ':G' + lastRow + ',"是")', s: 'totalInt' } : { v: 0, s: 'totalInt' }];
    if (gm) { tot.push({ v: ' ', s: 'totalLabel' }); tot.push({ v: ' ', s: 'totalLabel' }); }
    rows.push(tot);
    const totalRowNo = rows.length;
    rows.push(null);
    rows.push([{ v: st.sign.join('　　　　　　　　　　'), s: 'sign' }]);
    const sheet1 = {
      name: '彙整', cols: gm ? [12, 12, 16, 14, 12, 16, 14, 30, 22] : [12, 12, 16, 14, 12, 16, 14],
      rows: rows, merges: ['A1:' + last + '1', 'A2:' + last + '2', 'A3:' + last + '3', 'A4:' + last + '4', 'A' + totalRowNo + ':B' + totalRowNo, 'A' + (rows.length) + ':' + last + (rows.length)],
      freezeRow: 6, rowHeights: { 0: 30, 3: 44, 5: 36 }
    };
    // 明細
    const det = [];
    det.push([{ v: '案件明細　' + st.name + '', s: 'title' }]);
    det.push(null);
    const dh = ['營業處', '業務', '房東／房客', '物件地址或案件', '服務類型', '評論時間', '業績月', '評論者', '截圖張數', '狀態', '發獎註記', '備註'];
    det.push(dh.map(function (h) { return { v: h, s: 'head' }; }));
    const dFirst = det.length + 1;
    o.inScope.filter(function (e) {
      if (o.kind === 'office') return true;
      if (o.kind === 'region') return e.status === 'qualified' || e.status === 'paid';
      return e.status === 'qualified';
    }).sort(function (a, b) { return (a.salesTeam + a.salesName + a.reviewTime).localeCompare(b.salesTeam + b.salesName + b.reviewTime, 'zh-Hant'); }).forEach(function (e) {
      const d = dupInfo(e, o.all);
      det.push([{ v: e.salesTeam, s: 'text' }, { v: e.salesName, s: 'text' }, { v: e.landlordName, s: 'text' }, { v: e.address, s: 'wrap' }, { v: e.serviceType, s: 'text' },
        { v: e.reviewTime.replace('T', ' '), s: 'text' }, { v: perfMonthOf(e.reviewTime.slice(0, 10)).label, s: 'text' }, { v: e.reviewerLabel || '', s: 'wrap' }, { v: e.shots.length, s: 'int' },
        { v: STATUS[e.status], s: 'text' }, { v: e.status === 'paid' ? '已發獎　' + (e.paidNote || '') : '', s: 'wrap' }, { v: d.same.length ? '同人重複上傳' : '', s: 'text' }]);
    });
    const dLast = det.length;
    const n = dLast - dFirst + 1;
    const blank = function () { return { v: ' ', s: 'totalLabel' }; };
    const shotSum = det.slice(dFirst - 1, dLast).reduce(function (a, r) { return a + r[8].v; }, 0);
    const totRow = [{ v: '合計（筆）', s: 'totalLabel' }, n > 0 ? { v: n, f: 'COUNTA(C' + dFirst + ':C' + dLast + ')', s: 'totalInt' } : { v: 0, s: 'totalInt' }];
    for (let k = 0; k < 6; k++) totRow.push(blank());
    totRow.push(n > 0 ? { v: shotSum, f: 'SUM(I' + dFirst + ':I' + dLast + ')', s: 'totalInt' } : { v: 0, s: 'totalInt' });
    for (let k = 0; k < 3; k++) totRow.push(blank());
    det.push(totRow);
    const sheet2 = { name: '案件明細', cols: [10, 10, 12, 38, 10, 18, 9, 20, 10, 9, 22, 14], rows: det, merges: ['A1:L1'], freezeRow: 3, filter: n > 0 ? 'A3:L' + dLast : null, rowHeights: { 0: 30, 2: 30 } };
    return { sheets: [sheet1, sheet2], shown: shown, details: n };
  }
  function colLetter(i) { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

  g.ServiceStarCore = {
    PERIOD: PERIOD, PERF_MONTHS: PERF_MONTHS, STATUS: STATUS, perfMonthOf: perfMonthOf, perfMonthRange: perfMonthRange,
    checkReviewTime: checkReviewTime, uploadOpen: uploadOpen, bonusFor: bonusFor, isStar: isStar, nextStep: nextStep,
    normLandlord: normLandlord, countByStatus: countByStatus, prize: prize, dupInfo: dupInfo, roleOf: roleOf, canMarkPaid: canMarkPaid, buildReportModel: buildReportModel, STAGES: STAGES, canReview: canReview, PAYERS: PAYERS, rocDate: rocDate
  };

  if (typeof document === 'undefined') return;

  /* ========== 以下是畫面（瀏覽器） ========== */
  const ROOT_ID = 'service-star-root';
  const esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  const money = function (n) { return 'NT$ ' + Number(n || 0).toLocaleString('en-US'); };
  const $ = function (s, el) { return (el || document).querySelector(s); };

  function nowTaipeiLocal() {
    return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16);
  }
  const todayIso = function () { return nowTaipeiLocal().slice(0, 10); };
  /** 資料庫的 timestamptz（含時區）轉成台北時間 YYYY-MM-DDTHH:mm */
  function tpe(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return isNaN(d.getTime()) ? '' : new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 16);
  }

  /* --- 資料層：Supabase RPC（沿用工具箱登入的 token） --- */
  const SHOT_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/;
  function shotUrl(path) {
    const c = g.SKYFUN_SUPABASE || {};
    const base = String(c.url || '').replace(/\/$/, '');
    return SHOT_RE.test(String(path)) && base ? base + '/storage/v1/object/public/service-star/' + path : '';
  }
  /** R2（測試站）：顯示截圖時改經 Worker；e.shots 本身仍是 Supabase 網址。未載入 r2-files.js 或正式站原樣回傳 */
  function r2Shot(u) {
    return g.ToolboxR2 ? g.ToolboxR2.readUrl(u, 'service-star') : u;
  }
  function fromRow(r) {
    return {
      id: String(r.id), salesName: r.sales_name, salesTeam: r.sales_team, salesKey: r.sales_team + '|' + r.sales_name,
      landlordName: r.landlord_name, landlordKey: r.landlord_key, address: r.address, serviceType: r.service_type,
      reviewTime: String(r.review_at || '').slice(0, 16), perfMonth: r.perf_month, reviewerLabel: r.reviewer_label || '',
      shots: (Array.isArray(r.shots) ? r.shots : []).map(shotUrl).filter(Boolean),
      status: r.status, rejectReason: r.reject_reason || '', reviewedBy: r.reviewed_by || '', reviewedAt: tpe(r.reviewed_at),
      paidAt: tpe(r.paid_at), paidNote: r.paid_note || '', createdAt: tpe(r.created_at),
      history: Array.isArray(r.history) ? r.history : [], dupOthers: Array.isArray(r.dupOthers) ? r.dupOthers : null
    };
  }
  async function call(name, args) {
    const a = g.skyfunAuth;
    if (!a || typeof a.rpc !== 'function') throw new Error('目前無法連線，請重新整理頁面再試');
    const token = (a.getToken && a.getToken()) || '';
    if (!token) throw new Error('請先登入工具箱');
    let r;
    try { r = await a.rpc(name, Object.assign({ p_token: token }, args || {})); }
    catch (e) { throw new Error('連線失敗，請稍後再試（' + (e && e.message ? e.message : '網路錯誤') + '）'); }
    if (!r || r.ok === false) throw new Error((r && r.error) || '操作失敗，請稍後再試');
    return r;
  }
  const api = {
    mine: async function () { const r = await call('service_star_my'); return (r.rows || []).map(fromRow); },
    adminList: async function (secret) { const r = await call('service_star_admin_list', { p_secret: secret || '' }); return { rows: (r.rows || []).map(fromRow), canPay: !!r.canPay }; },
    mark: function (ids, action, reason, note) { return call('service_star_mark', { p_ids: ids.map(Number), p_action: action, p_reason: reason || '', p_note: note || '' }); },
    withdraw: function (id) { return call('service_star_withdraw', { p_id: Number(id) }); },
    submit: function (data) { return call('service_star_submit', { p_data: data }); },
    /** 截圖（data URL）逐張上傳到 Storage，回傳路徑陣列 */
    uploadShots: async function (dataUrls) {
      const c = g.SKYFUN_SUPABASE || {};
      if (!g.supabase || !g.supabase.createClient || !c.url || !c.anonKey) throw new Error('目前無法上傳圖片，請重新整理頁面再試');
      /* T-207：全站共用單一 client；舊版 supabase-config.js 沒有 getSkyfunSupabase 時 fallback */
      const sb = (typeof g.getSkyfunSupabase === 'function' ? g.getSkyfunSupabase() : null) ||
        g.supabase.createClient(c.url, c.anonKey); /* T-207 fallback */
      const paths = [];
      for (let i = 0; i < dataUrls.length; i++) {
        const prep = await call('service_star_prepare_upload', { p_ext: 'jpg' });
        const blob = await (await fetch(dataUrls[i])).blob();
        /* R2 雙寫（測試站）：先寫 R2（失敗只 warn），Supabase 上傳仍為必要步驟 */
        if (g.ToolboxR2) await g.ToolboxR2.uploadQuiet('service-star', prep.path, blob, 'image/jpeg', (g.skyfunAuth && g.skyfunAuth.getToken && g.skyfunAuth.getToken()) || '');
        const up = await sb.storage.from('service-star').upload(prep.path, blob, { contentType: 'image/jpeg', upsert: false });
        if (up.error) throw new Error('第 ' + (i + 1) + ' 張截圖上傳失敗：' + (up.error.message || '請稍後再試'));
        paths.push(prep.path);
      }
      return paths;
    }
  };
  function currentUser() {
    const a = g.skyfunAuth;
    const u = (a && a.getUser && a.getUser()) || null;
    if (!u) return { name: '', team: '', jobTitle: '', full: false };
    return { name: u.name || u.username || '', team: u.team || '', jobTitle: u.jobTitle || u.job_title || '', full: !!(a.hasFullToolboxAccess && a.hasFullToolboxAccess()) };
  }

  /* --- 狀態 --- */
  const S = {
    mounted: false, tab: 'upload', all: [], mine: [], me: null, role: null, adminSecret: '',
    form: { landlord: '', address: '', type: '新媒合', time: '', by: '', confirm: false, shots: [] },
    flash: '', flashKind: '', busy: false,
    f: { month: '', team: '', status: '', q: '' }, sel: {}
  };
  const salesKeyOf = function (u) { return (u.team || '') + '|' + (u.name || ''); };

  async function load() {
    S.me = currentUser();
    S.role = roleOf(S.me);
    S.mine = await api.mine();
    const lv = S.role.level;
    if (lv === 'all' || lv === 'office' || (lv === 'admin' && S.adminSecret)) {
      try {
        S.all = (await api.adminList(S.adminSecret)).rows;
      } catch (e) {
        S.all = [];
        if (lv === 'admin') S.adminSecret = '';
        throw e;
      }
    } else S.all = [];
  }
  function setFlash(t, kind) { S.flash = t || ''; S.flashKind = kind || 'ok'; const el = $('#ss-flash'); if (el) paintFlash(el); }
  function paintFlash(el) { el.hidden = !S.flash; el.className = 'ss-flash is-' + S.flashKind; el.textContent = S.flash; }

  /* --- 外殼 --- */
  function mount() {
    const root = document.getElementById(ROOT_ID);
    if (!root) return;
    S.mounted = true;
    root.innerHTML = shellHtml();
    bindShell(root);
    paintAll();
    startDeadlineWatch();
  }
  /** 頁面開著跨過截止時間時，自動把上傳表單換成「已截止收件」 */
  function checkDeadline(force) {
    if (!S.mounted) return;
    const open = uploadOpen();
    if (!force && open === S.wasOpen) return;
    S.wasOpen = open;
    paintClosed();
    if (S.tab === 'upload' && !S.busy) paintUpload();
  }
  function startDeadlineWatch() {
    if (S._deadlineTimer || !uploadOpen()) return;
    S._deadlineTimer = setInterval(function () {
      checkDeadline(false);
      if (!uploadOpen()) { clearInterval(S._deadlineTimer); S._deadlineTimer = 0; }
    }, 30000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkDeadline(false); });
  }
  function shellHtml() {
    return (
      '<header class="ss-head">' +
      '<div><h2 class="ss-title">星鴻服務之星</h2>' +
      '<p class="ss-lead">高專業務上傳房東、房客 Google 五星好評當證明，依合格筆數領獎勵。</p></div>' +
      '</header>' +
      '<section class="ss-rules" aria-label="辦法重點">' +
      '<div><h3>活動期間</h3><p class="ss-big">' + esc(PERIOD.label) + '</p><p>共 3 個業績月，評論時間須在 ' + rocDate(PERIOD.start) + ' 至 ' + rocDate(PERIOD.end) + '。每月收件，最晚請於 <b>' + esc(PERIOD.deadlineLabel) + '</b> 前上傳系統（截止收件）。</p></div>' +
      '<div><h3>獎勵（電子禮券，可累計）</h3><ul class="ss-tiers">' +
      '<li><b>滿 2 筆</b><span>每筆 100 元，從第 1 筆算，筆數無上限</span></li>' +
      '<li><b>滿 5 筆</b><span>累計 500 元＋服務之星資格</span></li>' +
      '<li><b>滿 15 筆</b><span>再加發 500 元，合計 2,000 元（限一次）</span></li></ul></div>' +
      '<div><h3>怎樣算數</h3><p>活動期間新增的房東、房客 Google <b>五星</b>好評，<b>同一房東客限計 1 筆</b>。新媒合、續約、修繕等服務都可以。</p><p class="ss-warn">虛假評論或重複請領，公司可取消全部資格並追回已發獎勵。</p></div>' +
      '</section>' +
      '<p class="ss-closed" id="ss-closed" role="status" hidden></p>' +
      '<div id="ss-flash" class="ss-flash" role="status" hidden></div>' +
      '<nav class="ss-tabs" role="tablist" id="ss-tabs"></nav>' +
      '<section data-ss-panel="upload" role="tabpanel"></section>' +
      '<section data-ss-panel="progress" role="tabpanel" hidden></section>' +
      '<section data-ss-panel="admin" role="tabpanel" hidden></section>'
    );
  }
  function paintTabs() {
    const tabs = [['upload', '上傳證明'], ['progress', '我的進度']];
    if (S.role.level !== 'none') tabs.push(['admin', '彙整後台']);
    if (tabs.every(function (t) { return t[0] !== S.tab; })) S.tab = 'upload';
    $('#ss-tabs').innerHTML = tabs.map(function (t) {
      return '<button type="button" role="tab" class="ss-tab' + (S.tab === t[0] ? ' is-on' : '') + '" aria-selected="' + (S.tab === t[0]) + '" data-ss-tab="' + t[0] + '">' + esc(t[1]) + '</button>';
    }).join('');
    document.querySelectorAll('#' + ROOT_ID + ' [data-ss-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-ss-panel') !== S.tab; });
  }
  const CLOSED_TEXT = '已截止收件：' + PERIOD.deadlineLabel + ' 截止收件；仍可查看進度。';
  function paintClosed() {
    const el = $('#ss-closed');
    if (!el) return;
    const open = uploadOpen();
    el.hidden = open;
    el.textContent = open ? '' : CLOSED_TEXT;
  }
  function paintAll() {
    S.wasOpen = uploadOpen();
    paintClosed();
    paintTabs();
    if (S.tab === 'upload') paintUpload();
    if (S.tab === 'progress') paintProgress();
    if (S.tab === 'admin') paintAdmin();
    const f = $('#ss-flash');
    if (f) paintFlash(f);
  }
  function panel(name) { return $('#' + ROOT_ID + ' [data-ss-panel="' + name + '"]'); }

  /* --- 上傳 --- */
  function paintUpload() {
    const el = panel('upload');
    const f = S.form;
    const open = uploadOpen();
    if (!open) {
      // 已截止：不顯示上傳表單，只留說明與看進度的入口
      el.innerHTML =
        // 上方 #ss-closed 已顯示「已截止收件：116/02/28 晚間 18:00 截止收件；仍可查看進度。」
        '<p class="ss-empty">上傳表單已關閉，不能再送出。</p>' +
        '<div class="ss-actions"><button type="button" class="ss-btn" id="ss-submit" disabled>已截止收件</button>' +
        '<button type="button" class="ss-btn ss-btn-sec" data-ss-tab="progress">看我的進度</button></div>';
      return;
    }
    const now = nowTaipeiLocal();
    const maxT = now < PERIOD.end + 'T23:59' ? now : PERIOD.end + 'T23:59';
    el.innerHTML =
      '<form class="ss-form" id="ss-form" novalidate>' +
      '<p class="ss-who">上傳人：<b>' + esc(S.me.name || '（未登入）') + '</b>' + (S.me.team ? '，' + esc(S.me.team) : '') + '</p>' +
      '<div class="ss-grid">' +
      '<label class="ss-field"><span class="ss-lab req">房東／房客姓名</span><input type="text" id="ss-landlord" maxlength="40" autocomplete="off" value="' + esc(f.landlord) + '" placeholder="例：陳建宏"></label>' +
      '<label class="ss-field"><span class="ss-lab req">物件地址或案件</span><input type="text" id="ss-address" maxlength="120" value="' + esc(f.address) + '" placeholder="地址，或媒合編號／案件名稱"></label>' +
      '</div>' +
      '<div id="ss-dup" class="ss-dupmsg" hidden></div>' +
      '<fieldset class="ss-field"><legend class="ss-lab">服務類型</legend><div class="ss-radios">' +
      SERVICE_TYPES.map(function (t) { return '<label class="ss-radio"><input type="radio" name="ss-type" value="' + t + '"' + (f.type === t ? ' checked' : '') + '><span>' + t + '</span></label>'; }).join('') +
      '</div></fieldset>' +
      '<div class="ss-grid">' +
      '<label class="ss-field"><span class="ss-lab req">評論時間</span><input type="datetime-local" id="ss-time" min="' + PERIOD.start + 'T00:00" max="' + maxT + '" value="' + esc(f.time) + '"><small class="ss-help">看 Google 評論上顯示的日期；活動期間 ' + rocDate(PERIOD.start) + ' 至 ' + rocDate(PERIOD.end) + '</small><small class="ss-err" id="ss-time-err" hidden></small></label>' +
      '<label class="ss-field"><span class="ss-lab">Google 評論者名稱或連結</span><input type="text" id="ss-by" maxlength="200" value="' + esc(f.by) + '" placeholder="選填，方便處長對照"></label>' +
      '</div>' +
      '<div class="ss-field"><span class="ss-lab req">Google 評論截圖</span>' +
      '<div class="ss-drop"><input type="file" id="ss-files" accept="image/*" multiple><span>可一次選多張，需看得到五星、評論時間與房東或房客姓名</span></div>' +
      '<ul class="ss-thumbs" id="ss-thumbs"></ul></div>' +
      '<label class="ss-check"><input type="checkbox" id="ss-confirm"' + (f.confirm ? ' checked' : '') + '><span>我確認這是<b>五星</b>、<b>活動期間新增</b>、<b>非虛假</b>的房東或房客評論。</span></label>' +
      '<div class="ss-actions"><button type="submit" class="ss-btn" id="ss-submit">送出給處經理</button>' +
      '<span class="ss-note">送出後處經理會審核，結果看「我的進度」。</span></div>' +
      '</form>';
    paintThumbs();
    updateDup();
  }
  function paintThumbs() {
    const ul = $('#ss-thumbs');
    if (!ul) return;
    ul.innerHTML = S.form.shots.map(function (s, i) {
      return '<li><img src="' + s + '" alt="截圖 ' + (i + 1) + '"><button type="button" class="ss-x" data-ss="rm-shot" data-i="' + i + '" aria-label="移除截圖 ' + (i + 1) + '">移除</button></li>';
    }).join('');
  }
  function liveDup(landlord) {
    const key = normLandlord(landlord);
    if (!key) return { same: [], other: [] };
    const sk = salesKeyOf(S.me);
    const live = S.mine.filter(function (e) { return e.landlordKey === key && e.status !== 'rejected'; });
    return { same: live.filter(function (e) { return e.salesKey === sk; }), other: live.filter(function (e) { return e.salesKey !== sk; }) };
  }
  function updateDup() {
    const box = $('#ss-dup');
    if (!box) return;
    const d = liveDup(S.form.landlord);
    if (d.same.length) {
      const e = d.same[0];
      box.hidden = false;
      box.className = 'ss-dupmsg is-block';
      box.textContent = '你已經在 ' + rocDate(e.createdAt) + ' 上傳過房東／房客「' + e.landlordName + '」（' + STATUS[e.status] + '）。同一房東客限計 1 筆，不能重複送出。';
    } else {
      box.hidden = true;
    }
  }
  function validateTimeUi() {
    const err = $('#ss-time-err');
    if (!err) return true;
    if (!S.form.time) { err.hidden = true; return false; }
    const r = checkReviewTime(S.form.time, nowTaipeiLocal());
    err.hidden = r.ok;
    err.textContent = r.ok ? '' : r.error;
    return r.ok;
  }
  function fileToDataUrl(file) {
    return new Promise(function (ok, no) {
      const r = new FileReader();
      r.onerror = function () { no(new Error('讀不到檔案')); };
      r.onload = function () {
        const img = new Image();
        img.onerror = function () { no(new Error('「' + file.name + '」不是圖片')); };
        img.onload = function () {
          const max = 1280;
          const s = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * s));
          c.height = Math.max(1, Math.round(img.height * s));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/jpeg', 0.8));
        };
        img.src = r.result;
      };
      r.readAsDataURL(file);
    });
  }
  async function submitForm() {
    if (S.busy) return;
    const f = S.form;
    if (!uploadOpen()) { checkDeadline(true); setFlash('已截止收件（' + PERIOD.deadlineLabel + ' 截止收件），不能上傳；仍可查看進度。', 'err'); return; }
    if (!S.me.name) { setFlash('找不到你的登入資料，請重新登入。', 'err'); return; }
    if (!f.landlord.trim()) { setFlash('請填房東／房客姓名。', 'err'); $('#ss-landlord').focus(); return; }
    if (!f.address.trim()) { setFlash('請填物件地址或案件。', 'err'); $('#ss-address').focus(); return; }
    if (!f.time) { setFlash('請填評論時間。', 'err'); $('#ss-time').focus(); return; }
    const t = checkReviewTime(f.time, nowTaipeiLocal());
    if (!t.ok) { validateTimeUi(); setFlash(t.error, 'err'); $('#ss-time').focus(); return; }
    if (!f.shots.length) { setFlash('請至少上傳 1 張 Google 評論截圖。', 'err'); return; }
    if (!f.confirm) { setFlash('請勾選確認：五星、活動期間新增、非虛假。', 'err'); return; }
    try { S.mine = await api.mine(); } catch (e) { setFlash(e.message, 'err'); return; }
    const d = liveDup(f.landlord);
    if (d.same.length) { updateDup(); setFlash('同一位房東／房客你已上傳過，同一房東客限計 1 筆。', 'err'); return; }
    if (!uploadOpen()) { checkDeadline(true); setFlash('已截止收件（' + PERIOD.deadlineLabel + ' 截止收件），不能上傳；仍可查看進度。', 'err'); return; }
    S.busy = true;
    const btn = $('#ss-submit');
    if (btn) { btn.disabled = true; btn.textContent = '送出中…'; }
    try {
      const paths = await api.uploadShots(f.shots);
      await api.submit({ landlord: f.landlord.trim(), address: f.address.trim(), serviceType: f.type, reviewAt: f.time, reviewerLabel: f.by.trim(), shots: paths, confirmed: true });
      S.form = { landlord: '', address: '', type: '新媒合', time: '', by: '', confirm: false, shots: [] };
      await load();
      S.tab = 'progress';
      paintAll();
      setFlash('已送出。處經理審核後，結果會顯示在這裡。', 'ok');
    } catch (e) {
      setFlash(e.message || '送出失敗', 'err');
      if (btn) { btn.disabled = false; btn.textContent = '送出給處經理'; }
    } finally { S.busy = false; }
  }

  /* --- 我的進度 --- */
  function statusBadge(st) { return '<span class="ss-st is-' + st + '">' + STATUS[st] + '</span>'; }
  function paintProgress() {
    const el = panel('progress');
    const sk = salesKeyOf(S.me);
    const mine = S.mine.slice().sort(function (a, b) { return (b.createdAt || '').localeCompare(a.createdAt || ''); });
    const p = prize(mine);
    const c = p.counts;
    const pct = Math.min(100, Math.round(c.qual / 15 * 100));
    const rows = mine.map(function (e) {
      return '<tr><td>' + esc(e.landlordName) + '</td><td class="ss-addr">' + esc(e.address) + '</td><td>' + esc(e.serviceType) + '</td><td class="ss-nw">' + esc(rocDate(e.reviewTime)) + '<small>' + esc(perfMonthOf(e.reviewTime.slice(0, 10)).label) + ' 業績月</small></td>' +
        '<td>' + thumbsHtml(e) + '</td><td class="ss-nw">' + statusBadge(e.status) + (e.status === 'rejected' && e.rejectReason ? '<small class="ss-why">原因：' + esc(e.rejectReason) + '</small>' : '') + '</td>' +
        '<td>' + (e.status === 'submitted' ? '<button type="button" class="ss-link" data-ss="withdraw" data-id="' + esc(e.id) + '">撤回</button>' : '') + '</td></tr>';
    }).join('');
    el.innerHTML =
      '<div class="ss-prog">' +
      '<div class="ss-prog-main"><p class="ss-k">累計合格（含已發獎）</p><p class="ss-num">' + c.qual + '<span> 筆</span></p>' +
      '<p class="ss-next">' + (p.star ? '已有服務之星資格。' : '') + esc(p.next.text) + '</p>' +
      '<div class="ss-meter" role="img" aria-label="合格 ' + c.qual + ' 筆，目標 2、5、15 筆"><i style="width:' + pct + '%"></i><b style="left:' + (2 / 15 * 100) + '%"><em>2</em></b><b style="left:' + (5 / 15 * 100) + '%"><em>5</em></b><b style="left:100%"><em>15</em></b></div></div>' +
      '<dl class="ss-money"><div><dt>獎金試算</dt><dd>' + money(p.total) + '</dd></div><div><dt>已發獎</dt><dd>' + money(p.paid) + '</dd></div><div><dt>待發</dt><dd>' + money(p.pending) + '</dd></div></dl>' +
      '</div>' +
      '<ul class="ss-counts">' + ['submitted', 'reviewing', 'qualified', 'rejected', 'paid'].map(function (k) { return '<li><b>' + c[k] + '</b><span>' + STATUS[k] + '</span></li>'; }).join('') + '</ul>' +
      '<p class="ss-calc">試算：合格 ' + c.qual + ' 筆' + (c.qual >= 2 ? ' × 100 元 = ' + money(c.qual * 100) : '，未滿 2 筆不發') + (c.qual >= 15 ? '，加發 500 元' : '') + '。實際以總經理室核發為準。</p>' +
      (mine.length
        ? '<div class="ss-tablewrap"><table class="ss-table"><thead><tr><th>房東／房客</th><th>物件／案件</th><th>類型</th><th>評論時間</th><th>截圖</th><th>狀態</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<p class="ss-empty">還沒有上傳紀錄。到「上傳證明」送出第一筆。</p>');
  }
  function thumbsHtml(e) {
    return '<span class="ss-mini">' + e.shots.slice(0, 3).map(function (s, i) {
      return '<button type="button" data-ss="view" data-id="' + esc(e.id) + '" data-i="' + i + '" aria-label="看截圖 ' + (i + 1) + '"><img src="' + esc(r2Shot(s)) + '" alt=""></button>';
    }).join('') + (e.shots.length > 3 ? '<em>+' + (e.shots.length - 3) + '</em>' : '') + '</span>';
  }

  /* --- 行政管理部：進後台前要先輸入總管密碼（toolbox_check_admin，與其他後台同一把；密碼只留在這頁的記憶體，不寫入儲存空間、不顯示） --- */
  function paintGate(el) {
    el.innerHTML =
      '<form class="ss-gate" id="ss-gate" novalidate>' +
      '<h3>行政管理部進入彙整後台</h3>' +
      '<p>請輸入總管密碼。進去後可以查看全部案件與匯出清冊，不能標記合格或已發獎。</p>' +
      '<label class="ss-field"><span class="ss-lab req">總管密碼</span><input type="password" id="ss-gate-pw" autocomplete="off" maxlength="200"></label>' +
      '<p class="ss-err" id="ss-gate-err" role="alert" hidden></p>' +
      '<div class="ss-actions"><button type="submit" class="ss-btn" id="ss-gate-go">進入</button></div>' +
      '</form>';
  }
  async function submitGate() {
    const input = $('#ss-gate-pw');
    const err = $('#ss-gate-err');
    const btn = $('#ss-gate-go');
    const pw = (input.value || '').trim();
    const fail = function (m) { err.hidden = false; err.textContent = m; };
    if (!pw) { fail('請輸入總管密碼'); return; }
    btn.disabled = true;
    try {
      const r = await api.adminList(pw);
      S.adminSecret = pw;
      S.all = r.rows;
      input.value = '';
      paintAdmin();
    } catch (e) {
      fail(e.message || '驗證失敗');
      input.value = '';
      input.focus();
    }
    finally { btn.disabled = false; }
  }

  /* --- 彙整後台 --- */
  function scoped() {
    const r = S.role;
    return S.all.filter(function (e) { return r.level === 'all' || r.level === 'admin' || (r.level === 'office' && e.salesTeam === r.scopeTeam); });
  }
  function filtered(list) {
    const f = S.f;
    return list.filter(function (e) {
      if (f.month && e.perfMonth !== f.month) return false;
      if (f.team && e.salesTeam !== f.team) return false;
      if (f.q) {
        const q = f.q.toLowerCase();
        if ((e.salesName + e.landlordName + e.address).toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function bySales(list) {
    const m = {};
    list.forEach(function (e) { (m[e.salesKey] = m[e.salesKey] || { team: e.salesTeam, name: e.salesName, list: [] }).list.push(e); });
    return Object.keys(m).map(function (k) { return m[k]; });
  }
  function summaryRows() {
    const allScoped = scoped();
    const team = S.f.team;
    const sc = allScoped.filter(function (e) { return !team || e.salesTeam === team; });
    const fl = filtered(allScoped);
    return bySales(sc).map(function (s) {
      const inF = fl.filter(function (e) { return e.salesKey === (s.team + '|' + s.name); });
      return { team: s.team, name: s.name, cf: countByStatus(inF), pz: prize(s.list) };
    }).sort(function (a, b) { return a.team.localeCompare(b.team, 'zh-Hant') || b.pz.counts.qual - a.pz.counts.qual; });
  }
  function paintAdmin() {
    const el = panel('admin');
    if (S.role.level === 'none') { el.innerHTML = '<p class="ss-empty">這個頁籤只給處經理、區協理、總經理室與行政管理部。</p>'; return; }
    if (S.role.level === 'admin' && !S.adminSecret) { paintGate(el); return; }
    const canRev = canReview(S.role);
    const canPay = canMarkPaid(S.me);
    const allScoped = scoped();
    const teams = Array.from(new Set(allScoped.map(function (e) { return e.salesTeam; }))).sort(function (a, b) { return a.localeCompare(b, 'zh-Hant'); });
    const sum = summaryRows();
    const tot = sum.reduce(function (a, r) {
      ['submitted', 'reviewing', 'qualified', 'rejected', 'paid'].forEach(function (k) { a[k] += r.cf[k]; });
      a.total += r.cf.total; a.qual += r.pz.counts.qual; a.prize += r.pz.total; a.paidAmt += r.pz.paid; a.pending += r.pz.pending; a.stars += r.pz.star ? 1 : 0;
      return a;
    }, { total: 0, submitted: 0, reviewing: 0, qualified: 0, rejected: 0, paid: 0, qual: 0, prize: 0, paidAmt: 0, pending: 0, stars: 0 });
    const detail = filtered(allScoped).filter(function (e) { return !S.f.status || e.status === S.f.status; }).sort(function (a, b) { return (a.salesTeam + a.salesName).localeCompare(b.salesTeam + b.salesName, 'zh-Hant') || (a.reviewTime < b.reviewTime ? -1 : 1); });
    const f = S.f;
    el.innerHTML =
      '<p class="ss-scope">你的身分：<b>' + esc(S.role.label) + '</b>，範圍：<b>' + esc(S.role.level === 'office' ? S.role.scopeTeam : '全部營業處') + '</b>。' + (canRev ? '' : '這個身分只能查看與匯出。') + (canPay ? '你可以標記已發獎。' : '「已發獎」只有簡為倢、邱奕棋能標記。') + ' 流程：處長彙整，呈報區主管，再統一向總經理室申請。' + (S.role.level === 'admin' ? ' <button type="button" class="ss-link" data-ss="lock">重新鎖定</button>' : '') + '</p>' +
      '<div class="ss-filters">' +
      '<label>業績月<select data-ss-f="month"><option value="">全部</option>' + PERF_MONTHS.map(function (m) { return '<option value="' + m.key + '"' + (f.month === m.key ? ' selected' : '') + '>' + m.label + '（' + m.start.slice(5).replace('-', '/') + ' 至 ' + m.end.slice(5).replace('-', '/') + '）</option>'; }).join('') + '</select></label>' +
      (S.role.level === 'all' || S.role.level === 'admin' ? '<label>營業處<select data-ss-f="team"><option value="">全部</option>' + teams.map(function (t) { return '<option' + (f.team === t ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select></label>' : '') +
      '<label>狀態<select data-ss-f="status"><option value="">全部</option>' + STATUS_ORDER.map(function (k) { return '<option value="' + k + '"' + (f.status === k ? ' selected' : '') + '>' + STATUS[k] + '</option>'; }).join('') + '</select></label>' +
      '<label class="ss-grow">搜尋<input type="search" data-ss-f="q" value="' + esc(f.q) + '" placeholder="業務、房東／房客或地址"></label>' +
      '</div>' +
      '<h3 class="ss-h">依業務彙整</h3>' +
      '<div class="ss-tablewrap"><table class="ss-table ss-sum"><thead>' +
      '<tr><th rowspan="2">營業處</th><th rowspan="2">業務</th><th colspan="6" class="ss-grp">' + (f.month ? esc(PERF_MONTHS.filter(function (m) { return m.key === f.month; })[0].label) + ' 業績月' : '篩選範圍') + '筆數</th><th colspan="5" class="ss-grp">整個活動期間累計</th></tr>' +
      '<tr><th>全部</th><th>已上傳</th><th>審核中</th><th>合格</th><th>不合格</th><th>已發獎</th><th>合格＋已發獎</th><th>獎金試算</th><th>已發</th><th>待發</th><th>服務之星</th></tr></thead><tbody>' +
      (sum.length ? sum.map(function (r) {
        return '<tr><td>' + esc(r.team) + '</td><td>' + esc(r.name) + '</td><td class="n">' + r.cf.total + '</td><td class="n">' + r.cf.submitted + '</td><td class="n">' + r.cf.reviewing + '</td><td class="n">' + r.cf.qualified + '</td><td class="n">' + r.cf.rejected + '</td><td class="n">' + r.cf.paid + '</td>' +
          '<td class="n"><b>' + r.pz.counts.qual + '</b></td><td class="n">' + r.pz.total.toLocaleString('en-US') + '</td><td class="n">' + r.pz.paid.toLocaleString('en-US') + '</td><td class="n">' + r.pz.pending.toLocaleString('en-US') + '</td><td>' + (r.pz.star ? '是' : '<span class="ss-dim">再 ' + Math.max(0, 5 - r.pz.counts.qual) + ' 筆</span>') + '</td></tr>';
      }).join('') + '<tr class="ss-tot"><td colspan="2">合計</td><td class="n">' + tot.total + '</td><td class="n">' + tot.submitted + '</td><td class="n">' + tot.reviewing + '</td><td class="n">' + tot.qualified + '</td><td class="n">' + tot.rejected + '</td><td class="n">' + tot.paid + '</td><td class="n">' + tot.qual + '</td><td class="n">' + tot.prize.toLocaleString('en-US') + '</td><td class="n">' + tot.paidAmt.toLocaleString('en-US') + '</td><td class="n">' + tot.pending.toLocaleString('en-US') + '</td><td>' + tot.stars + ' 人</td></tr>'
        : '<tr><td colspan="13" class="ss-empty">沒有資料</td></tr>') +
      '</tbody></table></div>' +
      '<p class="ss-calc">獎金依整個活動期間累計合格筆數算，不因業績月篩選而變。</p>' +
      '<h3 class="ss-h">匯出申請用清冊</h3>' +
      '<div class="ss-export"><div>' +
      '<button type="button" class="ss-btn ss-btn-sec" data-ss="export" data-kind="office">1 處長彙整清冊</button><span>' + (S.role.level === 'office' ? '你這一處，全部合格與待審，交區主管' : '各處彙整，交區主管') + '</span></div><div>' +
      '<button type="button" class="ss-btn ss-btn-sec" data-ss="export" data-kind="region">2 區主管呈報清冊</button><span>只含合格與已發獎，附各人獎金試算</span></div><div>' +
      '<button type="button" class="ss-btn ss-btn-sec" data-ss="export" data-kind="gm">3 總經理室申請清冊</button><span>只含合格且未發獎，註明獎勵金與服務之星資格，已發獎的不再列入</span></div></div>' +
      '<h3 class="ss-h">案件明細<small>' + detail.length + ' 筆</small></h3>' +
      (canPay ? '<div class="ss-bulk"><button type="button" class="ss-btn ss-btn-sec" data-ss="bulk-paid">勾選的合格案件標記已發獎</button></div>' : '') +
      '<div class="ss-tablewrap"><table class="ss-table ss-detail"><thead><tr><th><span class="ss-sr">選取</span></th><th>業務</th><th>房東／房客與物件</th><th>類型</th><th>評論時間</th><th>截圖</th><th>狀態</th><th>操作</th></tr></thead><tbody>' +
      (detail.length ? detail.map(function (e) { return detailRow(e); }).join('') : '<tr><td colspan="8" class="ss-empty">這個篩選條件沒有案件</td></tr>') +
      '</tbody></table></div>';
  }
  function detailRow(e) {
    const d = dupInfo(e, S.all);
    const own = S.me.name && e.salesName === S.me.name && e.salesTeam === S.me.team;
    const flags = [];
    if (d.same.length) flags.push('<span class="ss-flag is-same" title="同一業務重複上傳同一房東／房客">同人重複</span>');
    const others = Array.isArray(e.dupOthers) ? e.dupOthers : d.other.map(function (o) { return o.salesTeam + ' ' + o.salesName; });
    if (others.length) flags.push('<span class="ss-flag is-note" title="' + esc(others.join('、')) + '">也有 ' + others.length + ' 位業務上傳同一房東／房客，各算各</span>');
    const st = e.status;
    const btn = function (a, label, cls) { return '<button type="button" class="ss-act ' + (cls || '') + '" data-ss="act" data-act="' + a + '" data-id="' + esc(e.id) + '">' + label + '</button>'; };
    const canRev = canReview(S.role);
    const canPay = canMarkPaid(S.me);
    let acts = '';
    if (own) acts = '<span class="ss-dim">自己的案件，請其他主管審</span>';
    else if (!canRev && !canPay) acts = '<span class="ss-dim">只能查看</span>';
    else {
      const rev = canRev && !(S.role.level === 'office' && e.salesTeam !== S.role.scopeTeam);
      if (st === 'submitted') acts = rev ? btn('review', '開始審核') + btn('qualify', '合格', 'ok') + btn('reject', '不合格', 'bad') : '';
      else if (st === 'reviewing') acts = rev ? btn('qualify', '合格', 'ok') + btn('reject', '不合格', 'bad') : '';
      else if (st === 'qualified') acts = (canPay ? btn('pay', '已發獎', 'ok') : '<span class="ss-dim">待發獎</span>') + (rev ? btn('reject', '改不合格', 'bad') + btn('review', '退回審核') : '');
      else if (st === 'rejected') acts = rev ? btn('review', '重新審核') : '';
      else if (st === 'paid') acts = canPay ? btn('unpay', '撤銷發獎') : '<span class="ss-dim">已發獎</span>';
      if (!acts) acts = '<span class="ss-dim">不在你的範圍</span>';
    }
    return '<tr data-row="' + esc(e.id) + '"><td>' + (st === 'qualified' && !own && canPay ? '<input type="checkbox" data-ss-sel="' + esc(e.id) + '"' + (S.sel[e.id] ? ' checked' : '') + ' aria-label="選取 ' + esc(e.landlordName) + '">' : '') + '</td>' +
      '<td class="ss-nw">' + esc(e.salesName) + '<small>' + esc(e.salesTeam) + '</small></td>' +
      '<td><b>' + esc(e.landlordName) + '</b><small class="ss-addr">' + esc(e.address) + '</small>' + (e.reviewerLabel ? '<small>評論者：' + esc(e.reviewerLabel) + '</small>' : '') + (flags.length ? '<span class="ss-flags">' + flags.join('') + '</span>' : '') + '</td>' +
      '<td>' + esc(e.serviceType) + '</td><td class="ss-nw">' + esc(rocDate(e.reviewTime)) + ' ' + esc(e.reviewTime.slice(11)) + '<small>' + esc(perfMonthOf(e.reviewTime.slice(0, 10)).label) + ' 業績月</small></td>' +
      '<td>' + thumbsHtml(e) + '</td><td class="ss-nw">' + statusBadge(st) + (st === 'rejected' && e.rejectReason ? '<small class="ss-why">' + esc(e.rejectReason) + '</small>' : '') + (st === 'paid' && e.paidNote ? '<small>' + esc(e.paidNote) + '</small>' : '') + '</td>' +
      '<td class="ss-acts">' + acts + '</td></tr>';
  }

  /* --- 彈窗 --- */
  function modal(opt) {
    const host = document.createElement('div');
    host.className = 'ss-modal';
    host.innerHTML = '<div class="ss-dialog" role="dialog" aria-modal="true" aria-label="' + esc(opt.title) + '"><h3>' + esc(opt.title) + '</h3><div class="ss-dialog-body">' + opt.body + '</div><p class="ss-err" id="ss-m-err" hidden></p><div class="ss-dialog-actions">' +
      (opt.confirmText ? '<button type="button" class="ss-btn" data-m="ok">' + esc(opt.confirmText) + '</button>' : '') + '<button type="button" class="ss-btn ss-btn-sec" data-m="close">' + (opt.confirmText ? '取消' : '關閉') + '</button></div></div>';
    document.body.appendChild(host);
    const close = function () { host.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = function (ev) { if (ev.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    host.addEventListener('click', function (ev) {
      if (ev.target === host || ev.target.getAttribute('data-m') === 'close') close();
      else if (ev.target.getAttribute('data-m') === 'ok') {
        const res = opt.onOk ? opt.onOk(host) : '';
        if (typeof res === 'string' && res) { const er = $('#ss-m-err', host); er.hidden = false; er.textContent = res; } else close();
      }
    });
    const first = host.querySelector('input,select,textarea,button');
    if (first) first.focus();
    return host;
  }
  function viewShots(e, start) {
    modal({
      title: e.landlordName + ' 的評論截圖',
      body: '<div class="ss-shots">' + e.shots.map(function (s, i) { return '<img src="' + esc(r2Shot(s)) + '" alt="截圖 ' + (i + 1) + '"' + (i === start ? ' id="ss-first-shot"' : '') + '>'; }).join('') + '</div>'
    });
    const first = $('#ss-first-shot');
    if (first && first.scrollIntoView) first.scrollIntoView({ block: 'nearest' });
  }

  /* --- 審核動作 --- */
  async function applyAct(act, id, extra) {
    const e = S.all.filter(function (x) { return x.id === id; })[0];
    if (!e) return;
    if (e.salesName === S.me.name && e.salesTeam === S.me.team) { setFlash('不能審核自己的案件。', 'err'); return; }
    if (act === 'pay' || act === 'unpay') {
      if (!canMarkPaid(S.me)) { setFlash('「已發獎」只有簡為倢、邱奕棋能標記。', 'err'); return; }
    } else if (!canReview(S.role)) { setFlash('沒有審核權限。', 'err'); return; }
    if (S.role.level === 'office' && e.salesTeam !== S.role.scopeTeam) { setFlash('只能審核自己這一處的案件。', 'err'); return; }
    try { await api.mark([id], act, extra && extra.reason, extra && extra.note); await load(); }
    catch (er) { try { await load(); } catch (e2) { /* ignore */ } paintAdmin(); setFlash(er.message || '更新失敗', 'err'); return; }
    paintAdmin();
    const labels = { review: '已改為審核中', qualify: '已標記合格', reject: '已標記不合格', pay: '已標記已發獎', unpay: '已撤銷發獎' };
    setFlash(labels[act] || '已更新', 'ok');
  }
  function actFlow(act, id) {
    const e = S.all.filter(function (x) { return x.id === id; })[0];
    if (!e) return;
    if (act === 'qualify') {
      const d = dupInfo(e, S.all);
      const sameQual = d.same.filter(function (o) { return o.status === 'qualified' || o.status === 'paid'; });
      if (sameQual.length) { setFlash('這位業務對房東／房客「' + e.landlordName + '」已有合格的一筆，同一房東客限計 1 筆，這筆請標不合格。', 'err'); return; }
      applyAct('qualify', id);
    } else if (act === 'reject') {
      modal({
        title: '標記不合格：' + e.landlordName,
        body: '<label class="ss-field"><span class="ss-lab req">原因</span><select id="ss-m-reason">' + REJECT_REASONS.map(function (r) { return '<option>' + r + '</option>'; }).join('') + '</select></label><label class="ss-field"><span class="ss-lab">補充說明</span><input type="text" id="ss-m-note" maxlength="100" placeholder="選填，業務看得到"></label>',
        confirmText: '標記不合格',
        onOk: function (host) {
          const r = $('#ss-m-reason', host).value;
          const n = $('#ss-m-note', host).value.trim();
          if (!r) return '請選擇原因';
          applyAct('reject', id, { reason: n ? r + '：' + n : r });
          return '';
        }
      });
    } else if (act === 'pay') {
      modal({
        title: '標記已發獎：' + e.landlordName,
        body: '<label class="ss-field"><span class="ss-lab">發放備註</span><input type="text" id="ss-m-note" maxlength="60" placeholder="例：116/1 禮券批、申請單號"></label><p class="ss-help">標記後這筆不會再出現在總經理室申請清冊，避免重複請領。</p>',
        confirmText: '標記已發獎',
        onOk: function (host) { applyAct('pay', id, { note: $('#ss-m-note', host).value.trim() }); return ''; }
      });
    } else {
      applyAct(act, id);
    }
  }
  function bulkPaid() {
    if (!canMarkPaid(S.me)) { setFlash('「已發獎」只有簡為倢、邱奕棋能標記。', 'err'); return; }
    const ids = Object.keys(S.sel).filter(function (k) { return S.sel[k]; });
    const eligible = ids.filter(function (id) { const e = S.all.filter(function (x) { return x.id === id; })[0]; return e && e.status === 'qualified' && !(e.salesName === S.me.name && e.salesTeam === S.me.team); });
    if (!eligible.length) { setFlash('請先勾選要標記的合格案件。', 'err'); return; }
    modal({
      title: '批次標記已發獎（' + eligible.length + ' 筆）',
      body: '<label class="ss-field"><span class="ss-lab">發放備註</span><input type="text" id="ss-m-note" maxlength="60" placeholder="例：116/1 禮券批、申請單號"></label>',
      confirmText: '標記已發獎',
      onOk: async function (host) {
        const note = $('#ss-m-note', host).value.trim();
        try {
          await api.mark(eligible, 'pay', '', note);
          S.sel = {};
          await load();
          paintAdmin();
          setFlash('已標記 ' + eligible.length + ' 筆為已發獎。', 'ok');
        } catch (er) {
          try { await load(); } catch (e2) { /* ignore */ }
          paintAdmin();
          setFlash(er.message || '標記失敗', 'err');
        }
        return '';
      }
    });
  }

  /* --- 匯出 --- */
  function download(name, bytes) {
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportXlsx(kind) {
    if (!g.ServiceStarXlsx) { setFlash('匯出元件沒有載入，請重新整理頁面。', 'err'); return; }
    const list = scoped();
    const stage = STAGES[kind];
    const scopeName = S.role.level === 'office' ? S.role.scopeTeam : (S.f.team || '全公司');
    const monthLabel = S.f.month ? PERF_MONTHS.filter(function (m) { return m.key === S.f.month; })[0].label + ' 業績月' : '全部業績月';
    const model = buildReportModel({ kind: kind, list: list, all: S.all, inScope: filtered(list), team: S.f.team, scopeName: scopeName, monthLabel: monthLabel, now: nowTaipeiLocal() });
    download('星鴻服務之星_' + stage.name + '清冊_' + scopeName + '_' + todayIso() + '.xlsx', g.ServiceStarXlsx.build(model));
    setFlash('已匯出「' + stage.name + '清冊」xlsx：彙整 ' + model.shown + ' 位業務，明細 ' + model.details + ' 筆。', 'ok');
  }

  /* --- 事件 --- */
  function bindShell(root) {
    root.addEventListener('click', function (ev) {
      const t = ev.target.closest('[data-ss],[data-ss-tab]');
      if (!t) return;
      const tab = t.getAttribute('data-ss-tab');
      if (tab) { S.tab = tab; paintAll(); return; }
      const a = t.getAttribute('data-ss');
      if (a === 'rm-shot') { S.form.shots.splice(+t.getAttribute('data-i'), 1); paintThumbs(); }
      else if (a === 'view') { const id0 = t.getAttribute('data-id'); const e = S.all.concat(S.mine).filter(function (x) { return x.id === id0; })[0]; if (e) viewShots(e, +t.getAttribute('data-i')); }
      else if (a === 'withdraw') {
        const id = t.getAttribute('data-id');
        modal({ title: '撤回這筆上傳？', body: '<p>撤回後會刪除這筆紀錄，需要的話可以重新上傳。</p>', confirmText: '撤回', onOk: function () { api.withdraw(id).then(load).then(function () { paintProgress(); setFlash('已撤回。', 'ok'); }).catch(function (er) { setFlash(er.message || '撤回失敗', 'err'); }); return ''; } });
      }
      else if (a === 'act') actFlow(t.getAttribute('data-act'), t.getAttribute('data-id'));
      else if (a === 'bulk-paid') bulkPaid();
      else if (a === 'lock') { S.adminSecret = ''; S.all = []; paintAdmin(); }
      else if (a === 'export') exportXlsx(t.getAttribute('data-kind'));
    });
    root.addEventListener('input', function (ev) {
      const id = ev.target.id;
      const fl = ev.target.getAttribute && ev.target.getAttribute('data-ss-f');
      if (id === 'ss-landlord') { S.form.landlord = ev.target.value; updateDup(); }
      else if (id === 'ss-address') S.form.address = ev.target.value;
      else if (id === 'ss-by') S.form.by = ev.target.value;
      else if (id === 'ss-time') { S.form.time = ev.target.value; validateTimeUi(); }
      else if (fl === 'q') { S.f.q = ev.target.value; clearTimeout(S._qt); S._qt = setTimeout(function () { paintAdmin(); const q = $('[data-ss-f="q"]'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 250); }
    });
    root.addEventListener('change', async function (ev) {
      const t = ev.target;
      const fl = t.getAttribute('data-ss-f');
      if (t.name === 'ss-type') S.form.type = t.value;
      else if (t.id === 'ss-confirm') S.form.confirm = t.checked;
      else if (t.id === 'ss-files') {
        const files = Array.from(t.files || []);
        t.value = '';
        for (const f of files) {
          if (S.form.shots.length >= 8) { setFlash('最多 8 張截圖。', 'err'); break; }
          try { S.form.shots.push(await fileToDataUrl(f)); } catch (e) { setFlash(e.message, 'err'); }
        }
        paintThumbs();
      } else if (fl && fl !== 'q') { S.f[fl] = t.value; paintAdmin(); }
      else if (t.getAttribute('data-ss-sel')) S.sel[t.getAttribute('data-ss-sel')] = t.checked;
    });
    root.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (ev.target.id === 'ss-gate') submitGate(); else submitForm();
    });
  }

  /* --- 入口：進頁時載入 --- */
  async function onShow() {
    let err = '';
    try { await load(); } catch (e) { err = e.message || '載入失敗'; try { S.me = S.me || currentUser(); S.role = S.role || roleOf(S.me); } catch (e2) { /* ignore */ } }
    if (!S.role) { S.me = currentUser(); S.role = roleOf(S.me); }
    if (!S.mounted || !document.getElementById(ROOT_ID).firstChild) mount();
    else { paintAll(); }
    if (err) setFlash(err, 'err');
  }
  /* 業務專區橫幅：登入者有上傳過，就顯示自己的合格筆數（只多一次 service_star_my） */
  async function refreshBanner() {
    const el = document.getElementById('ssb-mine');
    if (!el) return;
    el.hidden = true;
    try {
      const a = g.skyfunAuth;
      if (!a || !a.getToken || !a.getToken()) return;
      const rows = await api.mine();
      if (!rows.length) return;
      const c = countByStatus(rows);
      el.textContent = '合格 ' + c.qual + ' 筆';
      el.hidden = false;
    } catch (e) { /* 橫幅的選填資訊，失敗就不顯示 */ }
  }
  function initEntry() {
    const add = function () {
      if (Array.isArray(g.SITE_SEARCH_INDEX) && !g.SITE_SEARCH_INDEX.some(function (x) { return x.page === 'business-service-star'; })) {
        g.SITE_SEARCH_INDEX.push({ page: 'business-service-star', title: '星鴻服務之星（上傳證明）', category: '業務專區', keywords: '服務之星 星鴻服務之星 五星好評 Google 評論 上傳 證明 獎勵 禮券 好評' });
      }
    };
    add();
    window.addEventListener('load', add);
  }
  g.ServiceStar = { onShow: onShow, refreshBanner: refreshBanner, _state: S };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initEntry); else initEntry();
})(typeof window !== 'undefined' ? window : globalThis);
