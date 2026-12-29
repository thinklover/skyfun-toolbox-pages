/**
 * 行政點數表：星鴻審核時間紀錄、補助審核（Worker）＋人力明細／組長手填點數（Supabase）
 */
(function () {
  const Core = window.AdminPointsCore;
  const RPA_BASE = String(window.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');
  /** 實登認點 v2：正式 Worker 的 /admin-points/lvr-credits-v2（舊 /admin-points/lvr-backfill 保留，只用來讀「存實登順便產編」產編點） */
  const LVR_BASE = String(window.SKYFUN_LVR_BASE || RPA_BASE).replace(/\/$/, '');
  const LVR_V2_PATH = '/admin-points/lvr-credits-v2';
  /** 清冊總件數快照：true＝優先讀快照；false＝完全走舊即時路徑 */
  const USE_ROSTER_SNAPSHOT = true;
  const ITEMS = Core.AUTO_ITEMS;
  const MANUAL_KEYS = Core.MANUAL_ITEMS.map((i) => i.key);
  const $ = (id) => document.getElementById(id);
  /** 個人明細先只在預覽站與本機開放，正式站隱藏 */
  const PERSON_OPEN = true;
  if (!PERSON_OPEN) document.querySelector('.apt-tab[data-tab="person"]')?.setAttribute('hidden', '');

  const state = {
    inited: false,
    loading: false,
    monthKey: '',
    result: null,
    meta: null,
    tab: 'month',
    person: '',
    personView: 'home',
    trainNode: 'guide',
    trainWeeksOpen: {},
    nonAdminOpen: false,
    personErrOpen: false,
    year: null,
    yearCache: new Map(),
    week: '',
    /** 點數月累計：'month'（預設）｜'week'；週檢視所選週（截在業績月內的週起日），與組長週月報的 state.week 分開 */
    monthView: 'month',
    monthWeek: '',
    leader: '',
    area: '',
    areaOffice: '',
    spot: null,
    lvrAuditTab: { loading: false, loaded: false, rows: [], error: '' },
    lvrOfficeOpen: '',
    lvrPicked: {},
    lvrDeck: null,
    durBy: 'all',
    durView: 'rank',
    durPerson: '',
    durCity: '',
    durSorts: {
      rank: { key: 'avg', dir: 1 },
      quality: { key: 'rate', dir: -1 },
      qualityCmp: { key: 'diff', dir: -1 },
      region: { key: 'name', dir: 1 },
      detail: { key: 'time', dir: -1 },
      weekly: { key: 'weekPoints', dir: -1 },
      areaOffice: { key: 'office', dir: 1 },
      areaStaff: { key: 'weekPoints', dir: -1 },
      trainscores: { key: 'total', dir: -1 }
    },
    /** 教育訓練成績：all＝五週平均；1–5＝展開該週節點 */
    trainWeekView: 'all',
    auditRows: [],
    sb: null,
    prev: null,
    pick: null,
    openPoint: '',
    lkpi: null,
    guildOpen: null,
    spotQualityOpen: false,
    leaseFolded: false,
    courseOpen: {},
    trainShut: true,
    guildYear: null,
    guildSys: new Map(),
    guildOff: new Map(),
    rosterOff: new Map(),
    rosterSnap: new Map(),
    guildOffOpen: ''
  };

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function fmtSnapTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
    } catch {
      return String(iso);
    }
  }

  function token() {
    return window.skyfunAuth?.getToken?.() || '';
  }

  /** R2（測試站）：admin-lvr-audit 公開網址轉 Worker 網址；未載入 r2-files.js、正式站或 data: 網址原樣回傳 */
  function r2LvrRead(url) {
    return window.ToolboxR2 ? window.ToolboxR2.readUrl(url, 'admin-lvr-audit') : url;
  }

  /** R2 雙寫：Supabase 上傳前先寫 R2；失敗只 warn，不擋使用者（Supabase 仍為必要步驟） */
  async function r2LvrDualWrite(path, file, contentType) {
    if (!window.ToolboxR2) return;
    try {
      const r = await window.ToolboxR2.upload('admin-lvr-audit', path, file, contentType, token());
      if (r && !r.ok && r.error !== 'disabled') console.warn('[R2] admin-lvr-audit upload', r.status, r.error);
    } catch (err) {
      console.warn('[R2] admin-lvr-audit upload', err);
    }
  }

  function monthOptions() {
    const now = Core.perfMonthOf(new Date());
    const list = [];
    let { year, month } = now;
    for (let i = 0; i < 6; i++) {
      if (list.length && Core.beforeFirstPerf(year, month)) break;
      list.push(Core.perfMonthRange(year, month));
      month -= 1;
      if (month < 1) {
        month = 12;
        year -= 1;
      }
    }
    return list;
  }

  function setMsg(text, kind) {
    const el = $('apt-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'apt-msg' + (kind ? ' is-' + kind : '');
  }

  /**
   * 重新抓取＋實登補點（2026-11-25 測試版）：「重新抓取」與「實登補點」兩路同時跑。
   * 任一路失敗（含星鴻 403／429／5xx，Worker 回 5xx）→ 兩路一起停（AbortController），不重試，畫面標出哪一路。
   */
  let refreshRun = null;
  function refreshStop(branch, msg) {
    const run = refreshRun;
    if (!run || run.stopped) return;
    run.stopped = { branch, msg: String(msg || '失敗') };
    try {
      run.ctrl.abort();
    } catch (_) {}
  }
  function refreshAborted() {
    return new Error(`已停止（${refreshRun?.stopped?.branch || '另一路'}失敗，兩路一起停下，未重試）`);
  }
  /** 計時一個資料集；結果 ok:false（解約／續約／停用失敗時會回 ok:false）也算失敗並讓兩路停下 */
  function refreshTimed(key, label, p) {
    const run = refreshRun;
    if (!run) return p;
    run.times[key] = { label, t0: Date.now(), sec: null, ok: null };
    const done = (ok, err) => {
      const t = run.times[key];
      t.sec = (Date.now() - t.t0) / 1000;
      t.ok = ok;
      if (!ok && !run.stopped) refreshStop(`重新抓取・${label}`, err);
      renderRefreshPanel();
    };
    return Promise.resolve(p).then(
      (v) => {
        if (v && v.ok === false) done(false, v.error || `${label}讀取失敗`);
        else done(true);
        return v;
      },
      (err) => {
        done(false, String(err?.message || err));
        throw err;
      }
    );
  }
  function refreshPanelHtml(title) {
    const run = refreshRun;
    if (!run) return '';
    const now = Date.now();
    const secOf = (t0, sec) => (sec != null ? sec : (now - t0) / 1000).toFixed(1);
    const items = Object.values(run.times).map((t) => {
      const mark = t.ok == null ? '…' : t.ok ? '✓' : '✕';
      return `<span class="apt-lvr-time">${esc(t.label)} ${mark} ${secOf(t.t0, t.sec)} 秒</span>`;
    });
    const l = run.lvr;
    const lvrMark = l.ok == null ? '…' : l.ok ? '✓' : '✕';
    const stop = run.stopped ? `<div class="apt-bad">已停止：${esc(run.stopped.branch)} 失敗（${esc(run.stopped.msg)}）；兩路都已停下，未重試。</div>` : '';
    return `<b>${esc(title)}</b>（已 ${secOf(run.t0, run.sec)} 秒）${stop}
      <div class="apt-lvr-progress">① 重新抓取（同時）：${items.join('　') || '準備中…'}</div>
      <div class="apt-lvr-progress">② 實登補點（同時）${lvrMark} ${secOf(l.t0, l.sec)} 秒：${esc(l.msg || '準備中…')}</div>`;
  }
  function renderRefreshPanel(title) {
    const run = refreshRun;
    if (!run || run.finished) return;
    if (title) run.title = title;
    renderLvrPanel(refreshPanelHtml(run.title || '重新抓取＋實登補點進行中…'), true);
  }

  async function fetchWorker(path, label, range, refresh) {
    const q = new URLSearchParams({ start: range.start, end: range.end });
    if (refresh) q.set('refresh', '1');
    if (path === '/admin-points/audit-log') q.set('unmask', '1');
    const run = refreshRun;
    if (run?.stopped) throw refreshAborted();
    let res;
    try {
      res = await fetch(`${RPA_BASE}${path}?${q}`, {
        headers: { 'X-Skyfun-Session': token() },
        ...(run ? { signal: run.ctrl.signal } : {})
      });
    } catch {
      if (run?.stopped) throw refreshAborted();
      throw new Error('連不到星鴻資料服務（Worker），可能尚未部署行政點數表端點或網路中斷');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const msg = data?.error || `${label}讀取失敗（HTTP ${res.status}）`;
      if (run) refreshStop(`重新抓取・${label}`, msg);
      throw new Error(msg);
    }
    return data;
  }

  /** 解約讀取失敗不影響其他點數，只在畫面提示 */
  async function fetchTerminations(range, refresh) {
    try {
      return await fetchWorker('/admin-points/terminations', '解約', range, refresh);
    } catch (err) {
      return { ok: false, fields: [], rows: [], pending: 0, error: String(err.message || err) };
    }
  }

  /** 續約讀取失敗不影響其他點數，只在畫面提示 */
  async function fetchRenewals(range, refresh) {
    try {
      return await fetchWorker('/admin-points/renewals', '續約', range, refresh);
    } catch (err) {
      return { ok: false, fields: [], rows: [], pending: 0, error: String(err.message || err) };
    }
  }

  /** 同租期停用＋最終已生效：失敗不擋其他點數 */
  async function fetchDisableCredits(range, refresh) {
    try {
      return await fetchWorker('/admin-points/disable-credits', '同租期停用認點', range, refresh);
    } catch (err) {
      return { ok: false, fields: [], rows: [], pending: 0, suppressIds: [], error: String(err.message || err) };
    }
  }

  /* ===== T-259 續約提前認列：額外讀取（M+1、M+2 續約；判斷需要的 M-2、M-1 審核紀錄） =====
   * 只讀既有 API（/admin-points/renewals、/admin-points/audit-log），永不帶 refresh=1。
   * 記憶體快取 5 分鐘（失敗 1 分鐘）＋同 key 合併；最多 2 個並行；遇 403／429／5xx → 10 分鐘內停止所有額外請求、不重試；
   * 「重新抓取」已停止（refreshRun.stopped）時也不再發額外請求。早於 Core.RENEWAL_EARLY_FROM 的業績月完全不讀。 */
  const RE_CACHE_MS = 5 * 60 * 1000;
  const RE_FAIL_CACHE_MS = 60 * 1000;
  const RE_HALT_MS = 10 * 60 * 1000;
  const RE_MAX_PARALLEL = 2;
  const reCache = new Map();
  const reQueue = [];
  let reActive = 0;
  let reHalt = null;

  function reKey(path, range) {
    return `${path}|${range.start}|${range.end}`;
  }
  /** 原流程已讀到的本月續約／審核紀錄放進快取，給相鄰月份重用（不另發請求） */
  function reSeed(path, range, payload) {
    if (!Core.RenewalEarly.payloadOk(payload)) return;
    reCache.set(reKey(path, range), { at: Date.now(), ok: true, p: Promise.resolve(payload) });
  }
  function reDrain() {
    while (reActive < RE_MAX_PARALLEL && reQueue.length) {
      const { task, resolve } = reQueue.shift();
      reActive += 1;
      Promise.resolve()
        .then(task)
        .then(resolve, (err) => resolve({ ok: false, rows: [], error: String(err?.message || err) }))
        .finally(() => {
          reActive -= 1;
          reDrain();
        });
    }
  }
  function reEnqueue(task) {
    return new Promise((resolve) => {
      reQueue.push({ task, resolve });
      reDrain();
    });
  }
  async function reFetchOnce(path, label, range) {
    if (refreshRun?.stopped) return { ok: false, rows: [], error: '重新抓取已停止，未讀取', skipped: true };
    if (reHalt && reHalt.until > Date.now()) return { ok: false, rows: [], error: reHalt.msg, skipped: true };
    const q = new URLSearchParams({ start: range.start, end: range.end });
    let res;
    try {
      res = await fetch(`${RPA_BASE}${path}?${q}`, { headers: { 'X-Skyfun-Session': token() } });
    } catch {
      return { ok: false, rows: [], error: `${label}連不到星鴻資料服務` };
    }
    const data = await res.json().catch(() => null);
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      const msg = `${label}讀取失敗（HTTP ${res.status}），已停止其他額外讀取、不重試`;
      reHalt = { until: Date.now() + RE_HALT_MS, msg };
      return { ok: false, rows: [], error: msg };
    }
    if (!res.ok || !data?.ok) return { ok: false, rows: [], error: data?.error || `${label}讀取失敗（HTTP ${res.status}）` };
    return data;
  }
  function reFetch(path, label, range) {
    const key = reKey(path, range);
    const hit = reCache.get(key);
    if (hit && Date.now() - hit.at < (hit.ok === false ? RE_FAIL_CACHE_MS : RE_CACHE_MS)) return hit.p;
    const entry = { at: Date.now(), ok: null, p: null };
    entry.p = reEnqueue(() => reFetchOnce(path, label, range)).then((data) => {
      entry.ok = Core.RenewalEarly.payloadOk(data);
      if (!entry.ok && data?.skipped) reCache.delete(key);
      return data;
    });
    reCache.set(key, entry);
    return entry.p;
  }
  /** 只讀未來兩個月續約（不依賴其他資料，可與原流程同時開始） */
  function fetchRenewEarlyRenewals(range) {
    const plan = Core.RenewalEarly.plan(range.year, range.month);
    if (!plan.applies) return Promise.resolve(null);
    return Promise.all(
      plan.renewMonths.map((m) => reFetch('/admin-points/renewals', `${m.month} 月續約`, m).then((payload) => ({ year: m.year, month: m.month, payload })))
    );
  }
  /**
   * 查看業績月 range 的提前認列額外資料：{ renewals, audits }；早於起始月 → null（維持舊行為）。
   * @param renew 本月續約 payload；audit 本月審核紀錄 payload（原始）；renewalsP 可傳入已開始的 fetchRenewEarlyRenewals
   */
  async function fetchRenewEarly(range, renew, audit, renewalsP) {
    if (!Core.RenewalEarly.applies(range.year, range.month)) return null;
    reSeed('/admin-points/renewals', range, renew);
    reSeed('/admin-points/audit-log', range, audit);
    const renewals = (await (renewalsP || fetchRenewEarlyRenewals(range))) || [];
    const need = Core.RenewalEarly.neededAuditMonths({ range, renew, renewExtra: renewals });
    const audits = await Promise.all(
      need.map((m) => reFetch('/admin-points/audit-log', `${m.month} 月審核時間紀錄`, m).then((payload) => ({ year: m.year, month: m.month, payload })))
    );
    return { renewals, audits };
  }
  /**
   * 給 Core.computePoints 的續約列：起始月以後用新約已生效時間認列，否則原樣（依 leaseEnd）。
   * @returns { rows, re: RenewalEarly.rowsForMonth 結果或 null }
   */
  function renewRowsWithEarly(range, renew, audit, extra) {
    if (!extra) return { rows: auditRowsOf(renew), re: null };
    const re = Core.RenewalEarly.rowsForMonth({ range, renew, audit, renewExtra: extra.renewals, auditExtra: extra.audits });
    return { rows: Core.dropExcludedRows(re.rows, excludedStaff), re };
  }

  function termNote(term) {
    if (!term) return '';
    if (term.error) return `解約資料暫時讀不到（${term.error}），解約點數先不計`;
    if (term.pending) return `解約還有 ${term.pending} 件審核記錄在補抓中，稍後重新整理會再增加`;
    return '';
  }

  function renewNote(renew) {
    if (!renew) return '';
    if (renew.error) return `續約資料暫時讀不到（${renew.error}），續約點數先不計`;
    return '';
  }

  function disableNote(dis) {
    if (!dis) return '';
    if (dis.error) return `同租期停用認點暫時讀不到（${dis.error}），停用加點先不計`;
    if (dis.pending) return `同租期停用還有 ${dis.pending} 件明細在補抓中，稍後重新整理會再增加`;
    return '';
  }

  function mergeNotes(...notes) {
    return notes.filter(Boolean).join('；');
  }

  /** admin_points_view 原始回傳（尚未 stripExcluded；loadPrev 交給 Core.computeMonthFromPayloads 處理） */
  async function fetchSupabaseRaw(range) {
    const data = await window.skyfunAuth.rpc('admin_points_view', {
      p_token: token(),
      p_start: range.start,
      p_end: range.end
    });
    if (!data?.ok) throw new Error(data?.error || '人力明細讀取失敗');
    return data;
  }

  async function fetchSupabase(range) {
    const data = await fetchSupabaseRaw(range);
    const sb = Core.stripExcluded(data);
    sb.excluded.forEach((n) => excludedStaff.add(n));
    return sb;
  }

  /** 不列入任何統計的人（駐府人員），由 fetchSupabase 收集 */
  const excludedStaff = new Set();

  function auditRowsOf(payload) {
    return Core.dropExcludedRows(Core.rowsFromPayload(payload), excludedStaff);
  }

  function ymKey(range) {
    return `${range.year}-${String(range.month).padStart(2, '0')}`;
  }

  /** 實登點 v2（正式 Worker lvr-credits-v2，只讀 KV）＋舊補點（正式 Worker，只讀 KV，只用來保留「存實登順便產編」的產編點） */
  async function fetchLvrBackfill(range) {
    const month = encodeURIComponent(ymKey(range));
    let data;
    try {
      const res = await fetch(`${LVR_BASE}${LVR_V2_PATH}?month=${month}`, { headers: { 'X-Skyfun-Session': token() } });
      data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    } catch (err) {
      data = { ok: true, version: 2, empty: true, contracts: [], credits: [], error: String(err.message || err) };
    }
    let legacy = null;
    try {
      const old = await fetch(`${RPA_BASE}/admin-points/lvr-backfill?month=${month}`, { headers: { 'X-Skyfun-Session': token() } });
      const oj = await old.json().catch(() => null);
      if (old.ok && oj?.ok) legacy = oj;
    } catch (_) {
      legacy = null;
    }
    return { ...data, legacy };
  }

  /** v2 該月是否已有實登人員結果（實作搬到 Core，與 Worker 每月自動月結共用） */
  function lvrFromRegistrarOf(payload) {
    return Core.lvrFromRegistrarOf(payload);
  }

  /**
   * 實登點只用 v2（合約實登人員＋實登完就算，僅排除已停用等無效合約）；v2 尚未跑的月份實登點為 0，畫面提示要按重新抓取。
   * 舊補點只保留「存實登順便產編」的產編點（prodOnly，不給實登點）。實作搬到 Core.lvrRowsFromPayload。
   */
  function lvrRowsOf(payload) {
    return Core.lvrRowsFromPayload(payload);
  }

  function lvrNote(payload) {
    if (lvrFromRegistrarOf(payload)) return '';
    if (payload?.error) return `實登點暫時讀不到（${payload.error}），實登點先不計`;
    return '本月實登點尚未更新，請按「重新抓取＋實登補點」';
  }

  /** 重新抓取＋實登補點（合併按鈕）：僅簡為倢、邱奕棋、黃怡婷可見可點 */
  function syncOpsAdminBtns() {
    const show = Core.isSupervisor(myName());
    const refresh = $('apt-refresh');
    const lvr = $('apt-lvr-backfill');
    if (refresh) refresh.hidden = !show;
    if (lvr) lvr.hidden = !show;
  }
  function syncLvrAdminBtn() {
    syncOpsAdminBtns();
  }

  function renderLvrPanel(html, show) {
    const panel = $('apt-lvr-panel');
    if (!panel) return;
    if (!show) {
      panel.hidden = true;
      panel.innerHTML = '';
      return;
    }
    panel.hidden = false;
    panel.innerHTML = html;
  }

  /** 回傳 true＝讀取／重算成功；false＝失敗或略過（合併按鈕用來判斷停在哪一步） */
  async function load(refresh) {
    if (state.loading) return false;
    if (!token()) {
      setMsg('請先登入工具箱', 'err');
      return false;
    }
    let ok = false;
    const range = monthOptions().find((m) => `${m.year}-${m.month}` === state.monthKey) || monthOptions()[0];
    state.loading = true;
    $('apt-refresh')?.setAttribute('disabled', '');
    $('apt-lvr-backfill')?.setAttribute('disabled', '');
    setMsg(`讀取 ${range.month} 月業績（${range.start}～${range.end}）…第一次約需 5～10 秒`);
    try {
      const T = refresh && refreshRun ? refreshTimed : (_k, _l, p) => p;
      /* T-259：一般讀取時未來兩個月續約可同時開始；重新抓取時等原流程成功後才讀（停止就不讀） */
      const earlyRenewalsP = refresh ? null : fetchRenewEarlyRenewals(range);
      const [audit, expenses, term, renew, dis, sb, lvrBf] = await Promise.all([
        T('audit', '審核紀錄', fetchWorker('/admin-points/audit-log', '審核時間紀錄', range, refresh)),
        T('expenses', '補助審核', fetchWorker('/admin-points/expenses', '補助審核', range, refresh)),
        T('term', '解約', fetchTerminations(range, refresh)),
        T('renew', '續約', fetchRenewals(range, refresh)),
        T('dis', '同租期停用', fetchDisableCredits(range, refresh)),
        T('sb', '人力明細', fetchSupabase(range)),
        fetchLvrBackfill(range).catch(() => ({ ok: true, credits: [], empty: true }))
      ]);
      if (refresh && refreshRun?.stopped) throw refreshAborted();
      const renewExtra = await fetchRenewEarly(range, renew, audit, earlyRenewalsP);
      const renewEarly = renewRowsWithEarly(range, renew, audit, renewExtra);
      state.auditRows = auditRowsOf(audit);
      state.expenseRows = auditRowsOf(expenses);
      state.termRows = auditRowsOf(term);
      state.renewRows = renewEarly.rows;
      state.renewEarly = renewEarly.re;
      state.disableRows = auditRowsOf(dis);
      state.disableSuppressIds = Array.isArray(dis.suppressIds) ? dis.suppressIds : [];
      state.lvrBackfillRows = Core.dropExcludedRows(lvrRowsOf(lvrBf), excludedStaff);
      state.lvrBackfillMeta = lvrBf;
      state.lkpi = null;
      state.lease = null;
      state.result = promoteAiRobot(Core.computePoints(state.auditRows, {
        start: range.start,
        end: range.end,
        staff: sb.staff || [],
        exclude: sb.excluded,
        manual: sb.manual || [],
        opinions: sb.opinions || [],
        expenses: state.expenseRows,
        terminations: state.termRows,
        renewals: state.renewRows,
        lvrBackfill: state.lvrBackfillRows,
        ...Core.disableCreditOpts(dis, sb.excluded)
      }));
      state.termNote = mergeNotes(lvrNote(lvrBf), termNote(term), renewNote(renew), Core.RenewalEarly.note(renewEarly.re), disableNote(dis));
      state.meta = { range, fetchedAt: audit.fetchedAt, total: audit.total, staffCount: (sb.staff || []).length };
      state.sb = sb;
      const today = Core.isoDate(new Date());
      const weeks = Core.weeksOf(range);
      if (!weeks.some((w) => w.start === state.week)) {
        const cur = weeks.filter((w) => w.start <= today);
        state.week = (cur[cur.length - 1] || weeks[0]).start;
      }
      /* 點數表週檢視：換業績月（或所選週不在這個業績月）時重設成最新已開始的週 */
      const viewWeeks = Core.perfWeeks(range, today);
      if (!viewWeeks.some((w) => w.start === state.monthWeek)) state.monthWeek = viewWeeks[viewWeeks.length - 1].start;
      if (state.person && (!state.result.people.some((p) => p.name === state.person) || !canSee(state.person))) state.person = '';
      if (!state.person && state.result.people.some((p) => p.name === myName())) state.person = myName();
      /* T-164：教育訓練名單的人第一次進來直接打開「個人績效 → 行政教育訓練」 */
      if (!state.trainOnlyLanded && isTrainingOnlyViewer(state.result)) {
        state.trainOnlyLanded = true;
        state.tab = 'person';
        state.person = myName();
      }
      setMsg(state.termNote, state.termNote ? 'warn' : '');
      syncLvrAdminBtn();
      // 進績效中心後用同一套結果覆寫卡片前三名快取，避免行政專區卡與內頁數字不一致
      if (state.meta.range?.start === monthOptions()[0]?.start) {
        rememberTop3(range, top3FromPeople(state.result.people));
        if ($('apt-card-top')) window.adminPointsCardTop?.();
      }
      render();
      loadOpenOpinions();
      ok = true;
    } catch (err) {
      state.loadError = String(err.message || err);
      setMsg(state.loadError, 'err');
    } finally {
      state.loading = false;
      if (!state.lvrRunning) {
        $('apt-refresh')?.removeAttribute('disabled');
        $('apt-lvr-backfill')?.removeAttribute('disabled');
      }
    }
    return ok;
  }

  /** 實登補點：處長密碼（與辦法完整檔／主管獎金同一組） */
  function askLvrPassword() {
    const Gate = window.SkyfunPolicyDocGate;
    if (Gate?.isUnlocked?.()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const old = document.getElementById('apt-lvr-lock');
      old?.remove();
      const root = document.createElement('div');
      root.id = 'apt-lvr-lock';
      root.className = 'apt-lvr-lock';
      root.innerHTML = `
        <div class="apt-lvr-lock-backdrop" data-lvr-lock-close></div>
        <div class="apt-lvr-lock-panel" role="dialog" aria-modal="true" aria-labelledby="apt-lvr-lock-title">
          <h3 id="apt-lvr-lock-title">實登補點｜處長密碼</h3>
          <p>月結補點會改寫當月點數認列，請輸入處長密碼後繼續（與辦法完整檔同一組）。</p>
          <form id="apt-lvr-lock-form" autocomplete="off">
            <label for="apt-lvr-lock-pwd">密碼</label>
            <input id="apt-lvr-lock-pwd" type="password" inputmode="numeric" required placeholder="請輸入密碼" />
            <p class="apt-lvr-lock-msg" id="apt-lvr-lock-msg" role="status" aria-live="polite"></p>
            <div class="apt-lvr-lock-actions">
              <button type="button" class="apt-btn" data-lvr-lock-close>取消</button>
              <button type="submit" class="apt-btn apt-btn--lvr">解鎖並繼續</button>
            </div>
          </form>
        </div>`;
      document.body.appendChild(root);
      const finish = (ok) => {
        root.remove();
        resolve(ok);
      };
      root.querySelectorAll('[data-lvr-lock-close]').forEach((el) => el.addEventListener('click', () => finish(false)));
      const input = root.querySelector('#apt-lvr-lock-pwd');
      const msg = root.querySelector('#apt-lvr-lock-msg');
      root.querySelector('#apt-lvr-lock-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        msg.textContent = '核對中…';
        try {
          if (!Gate?.checkPassword) throw new Error('密碼模組未載入');
          const ok = await Gate.checkPassword(input.value);
          if (!ok) {
            msg.textContent = '密碼錯誤';
            input.select();
            return;
          }
          Gate.setUnlocked?.(true);
          finish(true);
        } catch (err) {
          msg.textContent = String(err.message || err);
        }
      });
      setTimeout(() => input?.focus(), 0);
    });
  }

  /** 實登補點 reset=1 重掃整個業績月（正式 Worker lvr-credits-v2）；Worker 遇 403／429／5xx 會 halt，這裡不重試 */
  async function runLvrBackfillLoop(ym) {
    let last = null;
    let reset = true;
    const run = refreshRun;
    for (let i = 0; i < 500; i++) {
      if (run?.stopped) throw refreshAborted();
      let res;
      try {
        res = await fetch(`${LVR_BASE}${LVR_V2_PATH}?month=${encodeURIComponent(ym)}${reset ? '&reset=1' : ''}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Skyfun-Session': token()
          },
          body: '{}',
          ...(run ? { signal: run.ctrl.signal } : {})
        });
      } catch (err) {
        if (run?.stopped) throw refreshAborted();
        throw err;
      }
      reset = false;
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const msg = data?.error || `實登補點失敗（HTTP ${res.status}）`;
        if (run) refreshStop('實登補點', msg);
        throw new Error(msg);
      }
      last = data;
      const p = data.progress || {};
      const pct = p.phase === 'search' ? `搜尋第 ${p.searchPage || 0} 頁（已 ${p.contractsFound || 0} 筆）` : p.message || p.phase || '';
      if (run) {
        run.lvr.msg = `${p.message || pct} · 星鴻呼叫 ${Number(data.skyfunCalls) || 0} 次`;
        renderRefreshPanel();
      } else {
        renderLvrPanel(
          `<b>步驟 2/3：實登補點重掃整個業績月</b><div class="apt-lvr-progress">${esc(p.message || pct)} · 星鴻呼叫 ${Number(data.skyfunCalls) || 0} 次</div>`,
          true
        );
      }
      if (data.done) break;
    }
    if (!last?.done) throw new Error('實登補點逾時，請稍後再按一次');
    return last;
  }

  /**
   * 合併按鈕「重新抓取＋實登補點」（2026-11-25 測試版）：確認 →
   * ①重新抓取（審核紀錄、補助審核、解約、續約、同租期停用，五種照舊全部 refresh=1）與 ②實登補點 reset=1 同時跑 →
   * 兩路都成功才 ③重算。任一路失敗兩路一起停，不重試。實登補點的 5 秒間隔由 Worker 控制，沒有改。
   * 每天 8:00 自動更新只走 Worker 排程重抓，不會觸發這裡的實登重掃。
   */
  const REFRESH_ALL_COOLDOWN_MS = 10 * 60 * 1000;
  const REFRESH_ALL_LAST_LS = 'apt-refresh-all-last';
  async function runRefreshAll() {
    if (state.lvrRunning || state.loading) return;
    if (!Core.isSupervisor(myName())) {
      window.alert('僅管理員可重新抓取星鴻資料與實登補點');
      return;
    }
    if (!token()) {
      setMsg('請先登入工具箱', 'err');
      return;
    }
    /* 2026-11-25 處長：實登補點不再要求處長密碼（askLvrPassword 保留未呼叫） */
    let lastOk = 0;
    try {
      lastOk = Number(localStorage.getItem(REFRESH_ALL_LAST_LS)) || 0;
    } catch (_) {}
    const waitMs = lastOk + REFRESH_ALL_COOLDOWN_MS - Date.now();
    if (waitMs > 0) {
      window.alert(`上次重新抓取＋實登補點剛完成，請 ${Math.ceil(waitMs / 60000)} 分鐘後再按（避免短時間重複抓星鴻）`);
      return;
    }
    const range = monthOptions().find((m) => `${m.year}-${m.month}` === state.monthKey) || monthOptions()[0];
    const ym = ymKey(range);
    const label = `${range.year - 1911} 年 ${range.month} 月業績（${range.start}～${range.end}）`;
    if (
      !window.confirm(
        `確定對「${label}」重新抓取並實登補點？\n\n會同時進行：\n① 重新抓取星鴻資料（審核紀錄、補助審核、解約、續約、同租期停用）\n② 實登補點：重掃整個業績月，點數記在合約上的實價登錄人員\n兩路都完成後 ③ 重算點數並顯示結果\n\n任一路失敗會兩路一起停下並顯示是哪一路；不會自動重試。`
      )
    ) {
      return;
    }
    state.lvrRunning = true;
    $('apt-refresh')?.setAttribute('disabled', '');
    $('apt-lvr-backfill')?.setAttribute('disabled', '');
    const run = {
      ctrl: new AbortController(),
      t0: Date.now(),
      sec: null,
      times: {},
      lvr: { t0: Date.now(), sec: null, ok: null, msg: '' },
      stopped: null,
      finished: false,
      title: ''
    };
    refreshRun = run;
    const tick = setInterval(() => renderRefreshPanel(), 1000);
    const finishPanel = (html) => {
      run.sec = (Date.now() - run.t0) / 1000;
      run.finished = true;
      renderLvrPanel(html, true);
    };
    try {
      renderRefreshPanel('重新抓取＋實登補點進行中（兩路同時）…');
      state.loadError = '';
      const step1 = load(true).then((ok) => {
        if (!ok && !run.stopped) refreshStop('重新抓取', state.loadError || '重新抓取失敗');
        return ok;
      });
      const step2 = runLvrBackfillLoop(ym).then(
        (v) => {
          run.lvr.sec = (Date.now() - run.lvr.t0) / 1000;
          run.lvr.ok = true;
          return v;
        },
        (err) => {
          run.lvr.sec = (Date.now() - run.lvr.t0) / 1000;
          run.lvr.ok = false;
          if (!run.stopped) refreshStop('實登補點', String(err?.message || err));
          throw err;
        }
      );
      const [r1, r2] = await Promise.allSettled([step1, step2]);
      const fetched = r1.status === 'fulfilled' && r1.value;
      if (run.stopped || !fetched || r2.status !== 'fulfilled') {
        if (!run.stopped) refreshStop(!fetched ? '重新抓取' : '實登補點', !fetched ? state.loadError : String(r2.reason?.message || r2.reason));
        run.sec = (Date.now() - run.t0) / 1000;
        finishPanel(`${refreshPanelHtml('停下來了：重新抓取＋實登補點未完成')}<div>點數維持原本結果（已抓完的資料集會留在快取）；請確認原因後再按，不會自動重試。</div>`);
        setMsg(`已停止：${run.stopped?.branch || ''} ${run.stopped?.msg || ''}`, 'err');
        return;
      }
      const last = r2.value;
      run.title = '③ 重算點數中…';
      renderRefreshPanel();
      state.loadError = '';
      const recomputed = await load(false);
      run.sec = (Date.now() - run.t0) / 1000;
      if (!recomputed) {
        finishPanel(`${refreshPanelHtml('停在 ③ 重算點數')}<div>${esc(state.loadError || '請重新整理頁面')}</div>`);
        return;
      }
      try {
        localStorage.setItem(REFRESH_ALL_LAST_LS, String(Date.now()));
      } catch (_) {}
      const credits = Array.isArray(last.credits) ? last.credits : [];
      const by = Array.isArray(last.byEditor) ? last.byEditor : [];
      const peopleLine = by.length ? by.map((x) => `${esc(x.editor)} ${x.count}`).join('、') : '（本月沒有符合的實登）';
      const list = credits.length
        ? `<ul>${credits
            .slice(0, 40)
            .map((c) => `<li>${esc(c.address || c.matchNo || c.id)} → ${esc(c.editor)}（${esc(String(c.editTime || '').slice(0, 16))}）</li>`)
            .join('')}${credits.length > 40 ? `<li>…另 ${credits.length - 40} 筆</li>` : ''}</ul>`
        : '';
      const detail = credits.length
        ? `<details class="apt-lvr-fold"><summary>實登認點：${peopleLine}（點開看 ${credits.length} 筆明細）</summary>${list}</details>`
        : `<div>實登認點：${peopleLine}</div>`;
      finishPanel(
        `${refreshPanelHtml(`重新抓取＋實登補點完成：實登認點 ${credits.length} 筆，星鴻呼叫 ${Number(last.skyfunCalls) || 0} 次`)}<div class="apt-lvr-progress">③ 重算點數 ✓</div>${detail}`
      );
    } catch (err) {
      finishPanel(`${refreshPanelHtml('重新抓取＋實登補點失敗')}<div>${esc(String(err.message || err))}</div>`);
      setMsg(String(err.message || err), 'err');
    } finally {
      clearInterval(tick);
      if (refreshRun === run) refreshRun = null;
      state.lvrRunning = false;
      $('apt-refresh')?.removeAttribute('disabled');
      $('apt-lvr-backfill')?.removeAttribute('disabled');
    }
  }


  function dayList() {
    const r = state.result;
    if (!r) return [];
    const today = Core.isoDate(new Date());
    const last = r.end < today ? r.end : today;
    const out = [];
    const d = new Date(r.start + 'T00:00:00');
    while (Core.isoDate(d) <= last) {
      out.push(Core.isoDate(d));
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  function stageBadge(stage) {
    if (stage === 2) return '<span class="apt-stage apt-stage--2">第二階段</span>';
    if (stage === 1) return '<span class="apt-stage apt-stage--1">第一階段</span>';
    return '';
  }

  function kindBadge(kind) {
    return kind === '工讀生' ? '<span class="apt-kind">工讀</span>' : '';
  }

  function adjustText(n) {
    return `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
  }

  const OPINION_KEYS = new Set(Core.OPINION_ITEMS.map((i) => i.key));

  function manualTitle(t) {
    return MANUAL_KEYS.filter((k) => t.manualCounts[k] && !OPINION_KEYS.has(k)).map((k) => `${k} ${t.manualCounts[k]} 件`).join('、');
  }

  function tallyCells(t) {
    const cells = ITEMS.map((i) => `<td class="num">${t.counts[i.key] || NIL}</td>`).join('');
    const other = Core.otherManual(t);
    return (
      cells +
      Core.OPINION_ITEMS.map((i) => `<td class="num">${t.manualCounts?.[i.key] || NIL}</td>`).join('') +
      `<td class="num" title="${esc(manualTitle(t))}">${other || NIL}</td>`
    );
  }

  /** 自動項目 + 意見修正 + 人工計點（T-252：行政QA 欄已移除） */
  const TALLY_COLS = ITEMS.length + 1 + Core.OPINION_ITEMS.length;

  /** 四個字以上的表頭固定兩行：四期｜產編；六個字上二下四：案件｜意見修正 */
  function headLabel(label) {
    const s = String(label);
    const cut = s.length >= 6 ? 2 : s.length >= 4 ? s.length - 2 : 0;
    return cut > 0 ? `${esc(s.slice(0, cut))}<br>${esc(s.slice(cut))}` : esc(s);
  }

  function headCells() {
    return (
      ITEMS.map((i) => `<th class="num">${headLabel(i.label)}<small>${esc(i.pointsText || `${i.points}點`)}</small></th>`).join('') +
      Core.OPINION_ITEMS.map((i) => `<th class="num">${headLabel(i.label)}<small>1點</small></th>`).join('') +
      `<th class="num">${headLabel('人工計點')}</th>`
    );
  }

  function progress(total) {
    const pct = Math.min(100, (total / Core.STAGE_2) * 100);
    const mark = (Core.STAGE_1 / Core.STAGE_2) * 100;
    return `<span class="apt-bar" title="第一階段 ${Core.STAGE_1}、第二階段 ${Core.STAGE_2}"><span style="width:${pct}%"></span><i style="left:${mark}%"></i></span>`;
  }

  /**
   * T-241（為倢：「幫我把AI robot放進去行政」）：AI Robot 不在行政人力明細，computePoints／durationReport 會把它放在「非行政」。
   * 只在行政點數頁把它改歸「行政」區排行；不動人力明細、isOnDuty、週會應閱／小考名單。姓名比對忽略前後空白與大小寫。
   */
  function isAiRobot(name) {
    return String(name ?? '').trim().toLowerCase() === 'ai robot';
  }

  /** 把結果裡 AI Robot 的 group 改成「行政」（原地修改、可重複呼叫）；沒有這個人就不新增，回傳同一個結果物件 */
  function promoteAiRobot(result) {
    for (const p of result?.people || []) if (isAiRobot(p.name)) p.group = '行政';
    return result;
  }

  const GROUPS = [
    { key: '行政', note: '人力明細在職人員' },
    { key: '非行政', note: '有審核紀錄或教育訓練測試帳號、但不在人力明細' }
  ];

  function groupTitle(g, count, sum) {
    return `<h3 class="apt-group-title">${g.key}<small>${g.note} · ${count} 人 · ${sum} 點</small></h3>`;
  }

  /** 月累計名次底色：1–10 淡綠、11–20 白、21–30 淡黃、31 以後淡紅 */
  function rankBand(rank) {
    if (rank <= 10) return 'apt-band--green';
    if (rank <= 20) return 'apt-band--white';
    if (rank <= 30) return 'apt-band--yellow';
    return 'apt-band--red';
  }

  function weekRangeText(w) {
    return w.start === w.end ? mdText(w.start) : `${mdText(w.start)}～${mdText(w.end)}`;
  }

  /** 點數表週檢視所選的週（只在點數月累計頁籤、切到「週」時回傳；否則 null＝月檢視） */
  function monthWeekPick() {
    if (state.monthView !== 'week' || state.tab !== 'month' || !state.meta?.range) return null;
    const weeks = Core.perfWeeks(state.meta.range, Core.isoDate(new Date()));
    const w = weeks.find((x) => x.start === state.monthWeek) || weeks[weeks.length - 1];
    return w ? { ...w, weeks, label: weekRangeText(w) } : null;
  }

  /** 點數表上方「月｜週」切換（週檢視時旁邊多一個週別選單） */
  function monthViewBar(wk) {
    const seg = (key, label) =>
      `<button type="button" class="apt-seg-item${(wk ? 'week' : 'month') === key ? ' is-active' : ''}" data-month-view="${key}" role="tab" aria-selected="${(wk ? 'week' : 'month') === key}">${label}</button>`;
    const pick = wk
      ? `<label class="apt-mv-week"><span>週別</span><select data-month-week aria-label="選擇週別">${wk.weeks
          .map((w) => `<option value="${esc(w.start)}"${w.start === wk.start ? ' selected' : ''}>${esc(weekRangeText(w))}${w.current ? '（本週）' : ''}</option>`)
          .join('')}</select></label>`
      : '';
    return `<div class="apt-mv-bar"><div class="apt-seg apt-mv-seg" role="tablist" aria-label="點數表顯示方式">${seg('month', '月')}${seg('week', '週')}</div>${pick}</div>`;
  }

  function renderMonth() {
    const wk = monthWeekPick();
    const legend = `<p class="apt-tone-legend">名次底色：
      <span class="apt-tone-chip apt-band--green">前 10 名</span>
      <span class="apt-tone-chip apt-band--white">11–20 名</span>
      <span class="apt-tone-chip apt-band--yellow">21–30 名</span>
      <span class="apt-tone-chip apt-band--red">31 名以後</span></p>`;
    const sheetNote = wk
      ? state.result.sheet
        ? `<p class="apt-sub-note apt-sheet-note">📋 週點數為系統爬取，月累積以表單「${esc(state.result.sheet)}」為準，兩者加總可能不同</p>`
        : ''
      : state.result.sheet
      ? `<p class="apt-sub-note apt-sheet-note">📋 本業績月的月累積以表單「${esc(state.result.sheet)}」為準；各項件數仍是系統爬取，跟表單的差額列為「表單校正」（月累積旁的 ± 數字）</p>`
      : '';
    return (
      monthViewBar(wk) +
      legend +
      sheetNote +
      GROUPS.map((g) => {
        const people = state.result.people.filter((p) => p.group === g.key);
        if (g.key === '非行政' && !people.length) return '';
        /* 週檢視：每人該週每日 tally 加總後依週合計重新排名 */
        const list = wk ? Core.weekRanking(people, wk.start, wk.end) : people;
        const sum = wk ? list.reduce((s, x) => s + x.week.total, 0) : people.reduce((s, p) => s + p.month.total, 0);
        if (g.key === '非行政') {
          return `<details class="apt-group-fold" data-fold="nonAdmin"${state.nonAdminOpen ? ' open' : ''}>
            <summary>${groupTitle(g, people.length, sum)}</summary>${monthTable(list, wk)}</details>`;
        }
        return groupTitle(g, people.length, sum) + monthTable(list, wk);
      }).join('')
    );
  }

  /** wk＝null：月檢視（list 為 people）；wk：週檢視（list 為 Core.weekRanking 結果） */
  function monthTable(list, wk) {
    const staff = new Map((state.sb?.staff || []).map((s) => [s.name, s]));
    const cols = TALLY_COLS + (wk ? 6 : 7);
    const rows = list
      .map((x, idx) => {
        const p = wk ? x.person : x;
        const s = staff.get(p.name) || {};
        const open = state.openPoint === p.name;
        return `<tr class="${rankBand(idx + 1)}${open ? ' apt-pd-on' : ''}">
          <td class="apt-rank">${idx < 3 ? `<i class="apt-rank-badge apt-rank-badge--${idx + 1}">${idx + 1}</i>` : `<span class="apt-rank-num">${idx + 1}</span>`}</td>
          <td><button type="button" class="apt-name" data-point-person="${esc(p.name)}" aria-expanded="${open}" title="看點數明細">${esc(p.name)} <span class="apt-pd-caret">${open ? '▴' : '▾'}</span></button>${kindBadge(p.kind)}</td>
          <td class="apt-mt-hire">${s.hireDate ? esc(hireShort(s.hireDate)) : NIL}</td>
          <td class="apt-mt-org">${esc(s.office || '') || NIL}</td>
          <td class="apt-mt-dept">${s.region ? `<span>${esc(s.region)}</span>` : NIL}</td>
          ${wk ? tallyCells(x.week) : tallyCells(p.month)}
          ${wk ? `<td class="num apt-total"><b class="apt-total-n">${x.week.total}</b></td>` : `<td class="num apt-total"${p.month.adjust ? ` title="系統爬取 ${p.month.total - p.month.adjust} 點，表單校正 ${adjustText(p.month.adjust)} 點"` : ''}><b class="apt-total-n">${p.month.total}</b>${p.month.adjust ? `<small class="apt-adjust">${adjustText(p.month.adjust)}</small>` : ''}</td>
          <td>${progress(p.month.total)} ${stageBadge(p.stage)}</td>`}
        </tr>${open ? `<tr class="apt-pd-row"><td colspan="${cols}">${wk ? pointDetail(p, { ...wk, tally: x.week }) : pointDetail(p)}</td></tr>` : ''}`;
      })
      .join('');
    const stageHead = wk ? '' : `<th>階段<small>${Core.STAGE_1}／${Core.STAGE_2}</small></th>`;
    return `<div class="apt-table-wrap"><table class="apt-table apt-month-table${wk ? ' apt-month-table--week' : ''}">
      <thead><tr><th>#</th><th>姓名</th><th>報到<small>年月</small></th><th>營業處</th><th>部別</th>${headCells()}<th class="num">${wk ? '週累積' : '月累積'}</th>${stageHead}</tr></thead>
      <tbody>${rows || `<tr><td colspan="${cols}" class="apt-empty">${wk ? '這週尚無點數' : '本業績月尚無點數'}</td></tr>`}</tbody>
    </table></div>`;
  }

  function hireShort(d) {
    const m = /^(\d{4})-(\d{2})/.exec(String(d || ''));
    return m ? `${Number(m[1]) - 1911}/${m[2]}` : '';
  }

  /**
   * 月累計點人名：各項件數 × 點數；有權限（本人、組長、處長）才列出每一件。
   * wk（週檢視）：{ start, end, label, tally }，只列該週的件數、案件、組長登錄與公會意見
   */
  function pointDetail(p, wk) {
    const t = wk ? wk.tally : p.month;
    const range = state.meta?.range || {};
    const from = wk ? wk.start : range.start;
    const to = wk ? wk.end : range.end;
    const inRange = (d) => d >= from && d <= to;
    const recs = wk ? (p.records || []).filter((r) => inRange(r.date)) : p.records || [];
    const parts = ITEMS.filter((i) => t.counts[i.key]).map((i) => {
      const list = recs.filter((r) => r.item === i.key).sort((a, b) => (String(a.time || a.date) < String(b.time || b.date) ? -1 : 1));
      return { key: i.key, label: i.label, n: t.counts[i.key], pts: list.reduce((s, r) => s + (r.points || 0), 0), list };
    });
    // T-252：行政QA 已移除，舊紀錄不列在組長登錄明細、也不計入筆數
    const manual = (state.sb?.manual || []).filter((m) => m.name === p.name && inRange(m.date) && !Core.REMOVED_MANUAL_ITEMS?.has(m.item));
    const opinions = (state.sb?.opinions || []).filter((o) => o.name === p.name && inRange(o.date));
    Core.OPINION_ITEMS.forEach((i) => {
      if (t.manualCounts?.[i.key]) parts.push({ key: `op-${i.kind}`, label: i.label, n: t.manualCounts[i.key], pts: t.manualPoints?.[i.key] || 0 });
    });
    const other = Core.otherManual(t);
    if (other) parts.push({ key: 'other', label: '人工計點', n: manual.filter((m) => !OPINION_KEYS.has(m.item)).length, unit: '筆', pts: other });
    const chips = parts
      .map((x) => `<span class="apt-pd-chip"><b>${esc(x.label)}</b>${x.n} ${x.unit || '件'}<i>${x.pts} 點</i></span>`)
      .join('');
    const adjust = t.adjust ? `<span class="apt-pd-chip apt-pd-chip--adj"><b>表單校正</b><i>${adjustText(t.adjust)} 點</i></span>` : '';
    const head = `<div class="apt-pd-head"><b>${esc(p.name)} 的點數明細</b><span>${esc(range.month ? `${range.month} 月業績` : '')}${wk ? ` · 週 ${esc(wk.label)}` : ''} · 合計 <strong>${t.total}</strong> 點</span>
      <button type="button" class="apt-pd-close" data-point-person="${esc(p.name)}">收合 ▴</button></div>
      <div class="apt-pd-chips">${chips || `<span class="apt-pd-empty">${wk ? '這週還沒有點數' : '這個業績月還沒有點數'}</span>`}${adjust}</div>`;
    if (!canSee(p.name)) {
      return `${head}<p class="apt-pd-note">每一件的案件明細只有本人、所屬組長和處長看得到。</p>`;
    }
    const caseRows = (list) =>
      list
        .map(
          (r) => `<tr><td>${esc(shortDate(r.date))}${r.time && String(r.time).length > 11 ? ` <small>${esc(String(r.time).slice(11, 16))}</small>` : ''}</td>
            <td>${esc(r.no || NIL_TEXT)}</td><td class="apt-pd-left">${esc(r.name || '')}</td><td class="apt-pd-left">${esc(r.status || '')}</td><td class="num">${r.points}</td></tr>`
        )
        .join('');
    const groups = parts
      .filter((x) => x.list?.length)
      .map(
        (x) => `<details class="apt-pd-group"><summary><b>${esc(x.label)}</b>${x.n} 件 · ${x.pts} 點</summary>
          <div class="apt-table-wrap"><table class="apt-table apt-pd-table"><thead><tr><th>日期</th><th>編號</th><th>案名／姓名</th><th>狀態</th><th class="num">點數</th></tr></thead>
          <tbody>${caseRows(x.list)}</tbody></table></div></details>`
      )
      .join('');
    const manualBox = manual.length
      ? `<details class="apt-pd-group"><summary><b>組長登錄</b>${manual.length} 筆</summary>
          <div class="apt-table-wrap"><table class="apt-table apt-pd-table"><thead><tr><th>日期</th><th>項目</th><th class="num">件數</th><th class="num">點數</th><th>組長</th><th>備註</th></tr></thead>
          <tbody>${manual.map((m) => `<tr><td>${esc(shortDate(m.date))}</td><td>${esc(m.item)}</td><td class="num">${m.qty}</td><td class="num">${m.points}</td><td>${esc(m.leader || m.createdBy || '')}</td><td class="apt-pd-left">${esc(m.note || '')}</td></tr>`).join('')}</tbody></table></div></details>`
      : '';
    const opinionBox = opinions.length
      ? `<details class="apt-pd-group"><summary><b>自己填的公會意見</b>${opinions.length} 筆 · ${opinionPts(opinions)} 點</summary>
          <div class="apt-table-wrap"><table class="apt-table apt-pd-table"><thead><tr><th>填寫日</th><th>類別</th><th>公會期數</th><th>媒合編號／清冊期數</th><th>公會意見內容</th><th>行政檢討對策</th><th class="num">點數</th></tr></thead>
          <tbody>${opinions.map((o) => `<tr${o.noPoints ? ' class="apt-op-nopts"' : ''}><td>${esc(shortDate(o.date))}</td><td>${o.kind === 'case' ? '案件意見' : '清冊意見'}</td><td>${esc(o.guildPeriod)}</td><td>${esc(opinionRef(o))}</td><td class="apt-pd-left">${esc(o.content)}</td><td class="apt-pd-left">${esc(o.measure || '')}</td><td class="num">${o.noPoints ? noPointsTag(o) : 1}</td></tr>`).join('')}</tbody></table></div></details>`
      : '';
    return `${head}<div class="apt-pd-groups">${groups}${manualBox}${opinionBox}</div>
      <p class="apt-pd-foot">點上面的項目可以展開每一件。<button type="button" class="apt-pd-more" data-person="${esc(p.name)}">看完整個人績效（每日、耗時、評等）→</button></p>`;
  }

  const NIL_TEXT = '—';

  function recordList(records) {
    const label = Object.fromEntries(ITEMS.map((i) => [i.key, i.label]));
    return `<div class="apt-records">${records
      .map(
        (x) => `<div class="apt-record"><b>${esc(label[x.item])}</b><span>${esc(x.no || x.name)}</span><small>${esc(x.status)}${x.time ? ` · ${esc(String(x.time).slice(11, 16))}` : ''}</small></div>`
      )
      .join('')}</div>`;
  }

  function myName() {
    return String(window.skyfunAuth?.getUser?.()?.name || '').trim();
  }

  function canSee(name) {
    return Core.canViewPerson(myName(), name, state.sb?.staff || []);
  }

  /**
   * T-164（處長 12/17 23:5x「葉芮恩 幫我給他可以看到行政教育訓練」）：不在行政人力明細、但要看行政教育訓練教材的個人名單。
   * 只放行「自己的」教育訓練檢視（五週課程、教材、影片、線上考試），不開別人的個人明細、點數案件、抽查或後台。
   */
  const TRAINING_VIEW_NAMES = new Set(['葉芮恩']);

  /** 名單內、且這個業績月不在點數名單（行政／非行政）裡的人，個人績效分頁只給教育訓練檢視 */
  function isTrainingOnlyViewer(r) {
    const me = myName();
    if (!me || !TRAINING_VIEW_NAMES.has(me)) return false;
    const res = r || state.result;
    return !(res?.people || []).some((p) => p.name === me);
  }

  function renderTrainingOnly(r) {
    const me = myName();
    const range = state.meta.range;
    const dur = promoteAiRobot(Core.durationReport(state.auditRows || [], { start: range.start, end: range.end, staff: state.sb?.staff || [] }));
    const today = Core.isoDate(new Date());
    const pf = Core.personProfile(r, dur, {
      name: me,
      staff: state.sb?.staff || [],
      checks: state.sb?.checks || [],
      incidents: state.sb?.incidents || [],
      weeks: Core.weeksOf(range).filter((w) => w.start <= today)
    });
    const ctx = { p: null, pf, dur, range, days: dayList(), year: null };
    return `<div class="apt-profile apt-profile--train-only" data-train-only="${esc(me)}">
        <p class="apt-sub-note apt-train-only-head">📘 <b>行政教育訓練</b>　${esc(me)} · 可看五週課程、教材、影片與線上考試（不在行政人力明細，不列入行政點數與評等）</p>
        ${profileTraining(ctx)}
      </div>`;
  }

  function toneBetter(v, avg) {
    if (v == null || !avg) return '';
    const d = (v - avg) / avg;
    if (d >= 0.15) return 'apt-tone--green';
    if (d >= 0) return 'apt-tone--white';
    if (d > -0.15) return 'apt-tone--yellow';
    return 'apt-tone--red';
  }

  function diffText(d, slowerWord, fasterWord) {
    if (d == null) return NIL;
    if (Math.abs(d) < 0.005) return '持平';
    return `${d > 0 ? slowerWord : fasterWord} ${Math.round(Math.abs(d) * 100)}%`;
  }

  function num1(v) {
    return v == null ? NIL : Number.isInteger(v) ? String(v) : v.toFixed(1);
  }

  function compareBar(mine, base, max) {
    if (mine == null || !max) return '';
    const w = (v) => `${Math.min(100, (v / max) * 100)}%`;
    return `<span class="apt-cmp"><span class="apt-cmp-me" style="width:${w(mine)}"></span>${base ? `<i style="left:${w(base)}" title="平均"></i>` : ''}</span>`;
  }

  const C_ME = '#6366f1';
  const C_AVG = '#f59e0b';
  const C_ALL = '#94a3b8';
  const C_STAGE1 = '#2563eb';
  const C_STAGE2 = '#db2777';
  const REVIEW_AREAS = ['審核速度', '審件品質'];

  function scoreColor(v) {
    if (v == null) return C_ALL;
    return v >= 70 ? '#16a34a' : v >= 50 ? '#f59e0b' : '#dc2626';
  }

  /** 耗時差距：慢 15% 以上紅、慢 0–14% 黃、快 0–14% 白、快 15% 以上綠 */
  function diffTone(d) {
    if (d == null) return '';
    if (d >= 0.15) return 'apt-tone--red';
    if (d >= 0) return 'apt-tone--yellow';
    if (d > -0.15) return 'apt-tone--white';
    return 'apt-tone--green';
  }

  /** 速度分依同節點名次換算：70 以上綠、50–69 黃、50 以下紅 */
  function speedTone(v) {
    if (v == null) return '';
    return v >= 70 ? 'apt-tone--green' : v >= 50 ? 'apt-tone--yellow' : 'apt-tone--red';
  }

  function nodeScoreTag(n) {
    if (!n || n.score == null) return null;
    const s = Math.round(n.score);
    if (!n.scored) return { text: '不計分', tone: 'even' };
    return { text: `${s} 分`, tone: s >= 70 ? 'good' : s >= 50 ? 'even' : 'bad' };
  }

  const C_SLOW = '#ef4444';
  const C_FAST = '#16a34a';
  const SPEED_NOTE = '上條我、下條同仁中位數（排中間那位同仁的平均）；紅條＝比中位數慢 15% 以上、綠條＝比中位數快；右側為速度分與同節點名次（快到慢）';

  /** 各節點平均耗時：每列各自縮放，跟同仁中位數比，名次與速度分一致 */
  function speedBars(nodes, fmt, pick) {
    return window.AdminPointsCharts.hbars({
      rows: nodes.map((n) => ({ label: n.label, note: `${n.count} 件`, values: [n.avg, n.mid ?? n.base], node: n })),
      series: [
        { name: '我', color: C_ME },
        { name: '同仁中位數', color: C_ALL }
      ],
      rowScale: true,
      colorOf: (v, r, si) => {
        const m = r.node.mid;
        if (si !== 0 || v == null || !m) return null;
        return v > m * 1.15 ? C_SLOW : v < m ? C_FAST : null;
      },
      fmt,
      tagOf: (r) => nodeScoreTag(r.node),
      subTagOf: (r) => (r.node.rank ? { text: `${r.node.rank}/${r.node.n} 名`, tone: 'rank' } : null),
      pick
    });
  }

  function pct1(v) {
    return v == null ? NIL : `${(v * 100).toFixed(1)}%`;
  }

  function reviewScore(pf) {
    return Core.reviewScoreOf(pf.scores);
  }

  function profileHeader(pf) {
    const info = pf.info || {};
    const hm = String(info.hireDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    const line = (parts) => parts.filter(Boolean).map(esc).join(' · ');
    const first = line([info.region, info.office, hm ? `${Number(hm[1]) - 1911}年${hm[2]}月${hm[3]}日報到` : '']);
    const second = info.name ? line([`組長 ${info.leader || '未設定'}`, `專案 ${info.project || '無'}`]) : '';
    const meta = first || second ? `${first}${first && second ? '<br>' : ''}${second}` : '';
    const range = state.meta?.range || {};
    const weak = [...new Set(pf.weak.map((w) => w.area))].slice(0, 3);
    state.planPf = pf;
    const plan = window.ImprovePlan
      ? `<div class="apt-plan-slot" id="apt-plan-root" data-name="${esc(pf.name)}" data-grade="${esc(pf.grade)}" data-score="${pf.score == null ? '' : pf.score.toFixed(1)}" data-year="${range.year || ''}" data-month="${range.month || ''}" data-weak="${esc(weak.join('、'))}"></div>`
      : '';
    return `<div class="apt-profile-head apt-profile-head--slim${plan ? ' apt-profile-head--plan' : ''}">
        <div class="apt-grade apt-grade--${pf.grade}"><b>${pf.grade}</b><span>${pf.label}</span></div>
        <div class="apt-profile-id">
          <h3>${esc(pf.name)}<small>綜合評等 ${pf.score == null ? '-' : Math.round(pf.score) + ' 分'}</small></h3>
          <p>${meta || '人力明細沒有這個人的資料'}</p>
          <p class="apt-sub-note">跟${pf.inGroup ? '' : '（不在比較名單內，僅供參考）'}行政正職 ${pf.groupSize} 人比較</p>
        </div>
        ${plan}
      </div>
      ${plan ? '<div id="apt-plan-panel"></div>' : ''}`;
  }

  /** 四大指標：首頁用卡片、點進去後變成上方分段列＋單一大卡 */
  function dimTiles(pf) {
    const CH = window.AdminPointsCharts;
    const fmt = Core.formatDuration;
    const pt = pf.points;
    const rs = reviewScore(pf);
    const q = pf.quality;
    const stageColor = pt.stage === 2 ? C_STAGE2 : pt.stage === 1 ? C_STAGE1 : C_ME;
    const ring = (value, color, text, sub) => CH.donut({ value, color, text: text ?? '', sub, marks: [] });
    return [
      {
        key: 'overall',
        label: '整體評分',
        share: '100%',
        value: pf.grade,
        unit: pf.score == null ? '資料不足' : `${Math.round(pf.score)} 分`,
        tone: scoreColor(pf.score),
        ring: (t, s) => ring(pf.score, scoreColor(pf.score), t, s),
        status: pf.label,
        meta: [`落後 ${pf.weak.length} 項 · 亮點 ${pf.strong.length} 項`, pf.weak[0] ? `最需改善：${esc(pf.weak[0].area)}` : '目前沒有明顯落後'],
        more: ['點數 80%＋審件 10%＋客訴紀律 10%', 'A 85↑ · B 70↑ · C 50↑ · D 50↓']
      },
      {
        key: 'points',
        label: '點數',
        share: '80%',
        value: num1(pt.total),
        unit: `／${Core.STAGE_2} 點`,
        tone: stageColor,
        ring: (t, s) => CH.donut({ value: (pt.total / Core.STAGE_2) * 100, color: stageColor, text: t ?? '', sub: s, marks: [(Core.STAGE_1 / Core.STAGE_2) * 100] }),
        status: Core.stageLabel(pt.stage),
        meta: [`第 ${pt.rank}／${pt.n} 名 · 行政平均 ${num1(pt.avg)} 點`, pt.nextLabel ? `距${pt.nextLabel}還差 <b>${num1(pt.toNext)}</b> 點` : '已達第二階段'],
        more: [`點數分數 ${Math.round(pf.scores.points)}／100`, `第一階段 ${Core.STAGE_1} 點、第二階段 ${Core.STAGE_2} 點`]
      },
      {
        key: 'review',
        label: '審件',
        share: '10%',
        value: rs == null ? '-' : String(Math.round(rs)),
        unit: '分',
        tone: scoreColor(rs),
        ring: (t, s) => ring(rs, scoreColor(rs), t, s),
        status: `平均耗時 ${fmt(pf.speed.avg) || '-'}`,
        meta: [
          pf.scores.speed == null ? '速度：本月沒有通識節點審核' : `速度 <i class="apt-tag ${speedTone(pf.scores.speed)}">${Math.round(pf.scores.speed)} 分</i> · 依各節點名次換算`,
          `審件良率 ${pct1(q.rate)}${q.checked ? `（抽查 ${q.checked} 件）` : ''}`
        ],
        more: [`審核 ${pf.speed.count} 筆`, '審件分數＝速度 80%＋品質 20%']
      },
      {
        key: 'conduct',
        label: '客訴紀律',
        share: '10%',
        value: String(Math.round(pf.scores.conduct)),
        unit: '分',
        tone: scoreColor(pf.scores.conduct),
        ring: (t, s) => ring(pf.scores.conduct, scoreColor(pf.scores.conduct), t, s),
        status: `客訴 ${q.complaints} 件 · 懲處 ${q.penalty}`,
        statusBad: !!(q.complaints || q.penalty !== '無'),
        meta: [`行政平均客訴 ${num1(q.avgComplaints)} 件`, '每件客訴扣 15、小過扣 40、大過扣 80'],
        more: []
      }
    ];
  }

  /** 個人主頁：整體評分放最右、稍寬，其餘三張同大小 */
  function dashCards(pf) {
    const tiles = dimTiles(pf);
    return `<div class="apt-tiles">${[...tiles.filter((t) => t.key !== 'overall'), ...tiles.filter((t) => t.key === 'overall')]
      .map(
        (t) => `<button type="button" class="apt-tile${t.key === 'overall' ? ' apt-tile--lead' : ''}" data-pview="${t.key}" style="--tile-tone:${t.tone}">
          <span class="apt-tile-head"><span class="apt-tile-label">${t.label}</span><span class="apt-tile-share">占整體 ${t.share}</span></span>
          <span class="apt-tile-main">
            <span class="apt-tile-ring">${t.ring()}</span>
            <span class="apt-tile-num"><b style="color:${t.tone}">${t.value}</b><small>${t.unit}</small></span>
          </span>
          <span class="apt-tile-status${t.statusBad ? ' is-bad' : ''}">${t.status}</span>
          ${t.meta.map((m) => `<span class="apt-tile-meta">${m}</span>`).join('')}
          <span class="apt-tile-more">${t.key === 'overall' ? '🧭 看評分與成長羅盤 ›' : '查看明細 ›'}</span>
        </button>`
      )
      .join('')}</div>`;
  }

  /** 明細頁上方：分段列（其他指標收成「名稱＋數字」），選中的指標展開成大卡 */
  function focusNav(pf, view) {
    const tiles = dimTiles(pf);
    const seg = (key, label, val, tone) => `<button type="button" class="apt-seg-item${key === view ? ' is-active' : ''}" data-pview="${key}">
        <span>${label}</span>${val == null ? '' : `<b style="color:${tone}">${val}</b>`}
      </button>`;
    const nav = `<div class="apt-seg" role="tablist">
        ${seg('home', '‹ 主頁')}
        ${[...tiles.filter((t) => t.key !== 'overall'), ...tiles.filter((t) => t.key === 'overall')]
          .map((t) => seg(t.key, t.key === 'overall' ? '🧭 整體評分・羅盤' : t.label, t.value, t.tone))
          .join('')}
        ${seg('training', '教育訓練')}
      </div>`;
    const t = tiles.find((x) => x.key === view);
    if (!t || view === 'overall') return nav;
    return `${nav}
      <div class="apt-focus">
        <div class="apt-focus-ring">${t.ring(t.value, t.unit)}</div>
        <div class="apt-focus-text">
          <div class="apt-focus-head"><h3>${t.label}</h3><span class="apt-tile-share">占整體 ${t.share}</span></div>
          <p class="apt-focus-status${t.statusBad ? ' is-bad' : ''}">${t.status}</p>
          <ul class="apt-focus-lines">${[...t.meta, ...t.more].map((m) => `<li>${m}</li>`).join('')}</ul>
        </div>
      </div>`;
  }

  function skillGrid(pf, yearCounts) {
    const fmt = Core.formatDuration;
    const known = pf.skills.filter((s) => s.count || s.reviews || yearCounts?.get(s.key)).length;
    const cards = pf.skills
      .map((s) => {
        const yc = yearCounts?.get(s.key) || 0;
        const on = s.count || s.reviews || yc;
        return `<div class="apt-skill${on ? ' is-on' : ''}">
          <b>${esc(s.label)}</b>
          <span class="apt-skill-state">${on ? '✔ 已會' : '未接觸'}</span>
          <small>本月 ${s.count} 件${s.rank ? `（第 ${s.rank}／${s.doers} 名）` : ''}${yearCounts ? ` · ${sinceText()} ${yc} 件` : ''}</small>
          ${s.reviews ? `<small>平均 ${fmt(s.avg)}${s.speedRank ? ` <i class="apt-tag ${speedTone(s.speedScore)}">第 ${s.speedRank}／${s.speedN} 名</i>` : ''}</small>` : ''}
        </div>`;
      })
      .join('');
    return `<h4 class="apt-sec-title">會哪些技能<small>${known}／${pf.skills.length} 個節點${yearCounts ? `（含${sinceText()}做過的）` : `（本業績月；打開點數或整體評分會載入${sinceText()}資料）`}</small></h4>
      <div class="apt-skills">${cards}</div>`;
  }

  function guideExamText(name) {
    const p = window.GuideExam?.progressOf(name);
    if (!p?.loaded) return '考試進度讀取中…';
    return `考試進度 ${p.total ? Math.round((p.passed / p.total) * 100) : 0}%（${p.passed}／${p.total} 題）`;
  }

  function courseExamText(course, name) {
    const p = window.CourseExam?.statusOf(course, name);
    if (!p?.loaded) return '影片與考試讀取中…';
    const video = p.video.done ? '影片 ✅ 看完' : `影片 ${p.video.pct}%`;
    if (p.passed) return `${video} · 考試 ✅ 100 分`;
    return `${video} · ${p.attempts ? `考試最高 ${p.best} 分` : '考試還沒考'}`;
  }

  function guideExamRate(name) {
    const p = window.GuideExam?.progressOf(name);
    return p?.loaded && p.total ? p.passed / p.total : null;
  }

  /** 某人某訓練項目是否通過：影片、考試進度由 CourseExam／GuideExam 讀取 */
  function trainState(key, name) {
    const c = window.CourseExam?.has(key) ? window.CourseExam.statusOf(key, name) : null;
    return Core.trainingState(key, {
      videoDone: c?.video?.done,
      examPassed: c?.passed,
      practiceDone: window.SimPractice?.statusOf(key, name)?.done,
      guideRate: key === 'guide' ? guideExamRate(name) : null
    });
  }

  function trainStateText(t) {
    if (t.done) return '✔ 已通過';
    if (!t.ready) return '課程準備中';
    return t.steps.length > 1 ? `尚未通過（${t.steps.filter((x) => x.ok).length}／${t.steps.length}）` : '尚未通過';
  }

  /** 考試、影片進度載入後重畫課程分數 */
  const courseCache = new Map();

  function courseCard(pf, s, c, active, weightText) {
    const t = trainState(s.key, pf.name);
    return `<button type="button" class="apt-skill apt-train${t.done ? ' is-trained' : ''}${active === s.key ? ' is-active' : ''}" data-train-node="${s.key}">
        <span class="apt-course-top"><b>${esc(s.label)}</b><i class="apt-course-w">${weightText}</i></span>
        <span class="apt-course-score"><strong style="color:${scoreColor(c.score)}">${c.score}</strong> 分</span>
        <span class="apt-skill-state">${trainStateText(t)}</span>
        ${s.key === 'guide' && window.GuideExam ? `<em class="apt-gx-prog" data-gx-prog="${esc(pf.name)}">${esc(guideExamText(pf.name))}</em>` : ''}
        ${window.CourseExam?.has(s.key) ? `<em class="apt-gx-prog" data-cx-prog="${s.key}|${esc(pf.name)}">${esc(courseExamText(s.key, pf.name))}</em>` : ''}
        <small>看${esc(s.label)}教育訓練 →</small>
      </button>`;
  }

  const WEEK_CN = ['一', '二', '三', '四', '五', '六'];

  /** detail：點開的課程教育訓練，排在該課程所在週（或專案課程）的卡片正下方 */
  function courseBlocks(pf, active, detail = '') {
    courseCache.set(pf.name, { pf, active });
    const cs = Core.courseScores((key) => trainState(key, pf.name));
    const byKey = new Map(pf.training.map((s) => [s.key, s]));
    const g = Math.round(cs.generalScore);
    const inProject = cs.projects.some((c) => c.key === active);
    const inWeek = (w) => w.items.some((c) => c.key === active);
    const slot = (here) => (here && active ? `<div class="apt-train-slot" data-train-slot>${detail}</div>` : '');
    const weeks = cs.weeks
      .map((w) => {
        const label = `第${WEEK_CN[w.week - 1]}週`;
        const done = w.items.filter((c) => trainState(c.key, pf.name).done).length;
        const open = state.trainWeeksOpen[w.week] ?? inWeek(w);
        return `<div class="apt-train-week${open ? ' is-open' : ''}${done === w.items.length ? ' is-done' : ''}">
          <button type="button" class="apt-train-week-head" data-train-week="${w.week}" aria-expanded="${open}"><b>${label}</b><small>${w.items.map((c) => esc(c.label)).join('、')}</small><span>${done}／${w.items.length} 項通過</span><i class="apt-train-week-caret" aria-hidden="true">▾</i></button>
          <div class="apt-skills apt-trains apt-trains--week">${w.items.map((c) => courseCard(pf, byKey.get(c.key), c, active, label)).join('')}</div>
          ${slot(inWeek(w))}
        </div>`;
      })
      .join('');
    const orphan = !inProject && !cs.weeks.some(inWeek);
    const generalItems = cs.weeks.flatMap((w) => w.items);
    const generalDone = generalItems.filter((c) => trainState(c.key, pf.name).done).length;
    const genOpen = state.courseOpen.general ?? !!(active && !inProject);
    const projOpen = state.courseOpen.project ?? !!(active && inProject);
    const caret = '<i class="apt-course-caret" aria-hidden="true"><span class="is-shut">展開 ▾</span><span class="is-open">收起 ▴</span></i>';
    const desc = (open, shut) => `<small class="apt-course-desc">${open}</small><small class="apt-course-sum">${shut}</small>`;
    return `<div class="apt-course-wrap" data-course-of="${esc(pf.name)}">
        <div class="apt-course apt-course--general${genOpen ? ' is-open' : ''}">
          <button type="button" class="apt-course-head" data-course-toggle="general" aria-expanded="${genOpen}">
            <span class="apt-course-name"><b>📘 行政教育訓練（五週課程）</b>${desc('每週 2～3 項，照週次完成；每一項比重相同。有影片的課程要看完影片、考試滿分才算通過（各占 1／2 分數；模擬實作暫關閉），執行要點依考試進度計分', `五週共 ${generalItems.length} 項，已通過 ${generalDone} 項 · 點一下展開各週課程`)}</span>
            <span class="apt-course-total"><span>訓練總分</span><strong style="color:${scoreColor(g)}">${g}</strong><small>／100</small></span>
            ${caret}
            <span class="apt-course-bar"><i style="width:${g}%;background:${scoreColor(g)}"></i></span>
          </button>
          ${weeks}
          ${slot(orphan)}
        </div>
        <div class="apt-course apt-course--project${projOpen ? ' is-open' : ''}">
          <button type="button" class="apt-course-head" data-course-toggle="project" aria-expanded="${projOpen}">
            <span class="apt-course-name"><b>🗂️ 專案課程</b>${desc('單獨科目，每一科各自 100 分，不併入訓練總分', `${cs.projects.map((c) => `${esc(c.label)} ${c.score} 分`).join('・')} · 點一下展開`)}</span>
            ${caret}
          </button>
          <div class="apt-skills apt-trains apt-trains--project">${cs.projects.map((c) => courseCard(pf, byKey.get(c.key), c, active, '獨立 100 分')).join('')}</div>
          ${slot(inProject)}
        </div>
      </div>`;
  }

  function trainCountText(pf) {
    const done = pf.training.filter((s) => trainState(s.key, pf.name).done).length;
    return `${done}／${pf.training.length} 項通過；點項目看各自的教育訓練`;
  }

  function trainingGrid(pf, active, detail) {
    return `<h4 class="apt-sec-title">教育訓練<small data-train-count="${esc(pf.name)}">${trainCountText(pf)}</small></h4>
      ${courseBlocks(pf, active, detail)}`;
  }

  function chartCard(title, note, body, view) {
    return `<div class="apt-chart${view ? ' is-link' : ''}"${view ? ` data-pview="${view}" title="點開看明細"` : ''}>
      <h5>${title}${note ? `<small>${note}</small>` : ''}</h5>${body}</div>`;
  }

  function weakStrong(pf, areas) {
    const pick = (list) => (areas ? list.filter((x) => areas.includes(x.area)) : list);
    const weakList = pick(pf.weak);
    const strongList = pick(pf.strong);
    const weak = weakList.length
      ? weakList.map((w) => `<li class="is-${w.level}"><em>${esc(w.area)}</em>${esc(w.text)}</li>`).join('')
      : '<li class="is-none">目前沒有明顯落後的環節</li>';
    const strong = strongList.length
      ? strongList.map((s) => `<li><em>${esc(s.area)}</em>${esc(s.text)}</li>`).join('')
      : '<li class="is-none">還沒有明顯領先的項目</li>';
    return `<div class="apt-profile-lists">
        <div class="apt-list apt-list--weak"><h4>落後大家的環節<small>紅：差距 15% 以上或違規；黃：略低</small></h4><ul>${weak}</ul></div>
        <div class="apt-list apt-list--strong"><h4>表現亮點</h4><ul>${strong}</ul></div>
      </div>`;
  }

  function dailySeries(pf, days) {
    const byName = new Map(state.result.people.map((x) => [x.name, x]));
    const dayTotal = (n, d) => byName.get(n)?.days.get(d)?.total || 0;
    const mine = days.map((d) => dayTotal(pf.name, d));
    const avg = days.map((d) => {
      const vals = pf.group.map((n) => dayTotal(n, d));
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    });
    return { mine, avg };
  }

  /** 圖表點選：同一個人、同一個分頁、同一個業績月才沿用，換人或換頁就收起 */
  function pickKey() {
    const r = state.meta?.range;
    return `${state.person}|${state.personView}|${r?.year}-${r?.month}`;
  }

  function picked(id) {
    const p = state.pick;
    return p && p.key === pickKey() && p.id === id ? p.i : null;
  }

  function pickOf(id) {
    return { id, active: picked(id) };
  }

  /**
   * 可點的圖表卡。cfgs:{ id, list, title(x), body(x) }（可多個）。
   * 選中某一筆時，明細接在這張卡後面、占滿整列，把下面的卡往下推（.apt-charts 用 dense 補位，旁邊的卡不會空出來）
   */
  function pickCard(cfgs, title, note, body) {
    let panel = '';
    for (const c of [].concat(cfgs)) {
      const i = picked(c.id);
      const x = i == null ? null : c.list[i];
      if (!x) continue;
      panel = `<section class="apt-pick-panel" id="apt-pick-panel">
          <header><h4>📌 ${c.title(x)}</h4><button type="button" class="apt-pick-close" data-pick-close>▲ 點一下收起</button></header>
          ${c.body(x)}
          <button type="button" class="apt-pick-foot" data-pick-close>▲ 看完了，點一下收起（再點一次同一根長條也會收起）</button>
        </section>`;
      break;
    }
    return `<div class="apt-chart apt-chart--pick${panel ? ' is-picked' : ''}">
      <h5>${title}${note ? `<small>${note}</small>` : ''}</h5>${body}
      <p class="apt-card-hint">${panel ? '👇 明細在下方，點一下「收起」關閉' : '👆 點圖表看這一筆的明細'}</p></div>${panel}`;
  }

  function pickStats(cells) {
    return `<div class="apt-pick-stats">${cells
      .filter(Boolean)
      .map(([k, v, cls]) => `<div${cls ? ` class="${cls}"` : ''}><span>${k}</span><b>${v}</b></div>`)
      .join('')}</div>`;
  }

  function shortDate(d) {
    return d.slice(5).replace('-', '/');
  }

  /** 某段日期內每天的點數（有全年資料時可跨業績月） */
  function personDays(name, from, to) {
    const results = state.year?.months ? state.year.months.map((m) => m.result) : [state.result];
    const days = [];
    for (const res of results) {
      const p = res.people.find((x) => x.name === name);
      if (!p) continue;
      for (const [d, t] of p.days) {
        if (d >= from && d <= to && t.total) days.push({ d, t, recs: p.records.filter((x) => x.date === d) });
      }
    }
    return days.sort((a, b) => (a.d < b.d ? -1 : 1));
  }

  function dayRows(days, open) {
    const cols = TALLY_COLS + 2;
    const rows = days
      .map(
        ({ d, t, recs }) => `<tr>
          <td>${recs.length ? `<button type="button" class="apt-day-toggle" data-day="${d}">${shortDate(d)} ▾</button>` : shortDate(d)}</td>
          ${tallyCells(t)}
          <td class="num apt-total">${t.total}</td>
        </tr>${recs.length ? `<tr class="apt-day-detail" data-day-detail="${d}"${open ? '' : ' hidden'}><td colspan="${cols}">${recordList(recs)}</td></tr>` : ''}`
      )
      .join('');
    return `<div class="apt-table-wrap"><table class="apt-table">
        <thead><tr><th>日期</th>${headCells()}<th class="num">點數</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="${cols}" class="apt-empty">這段期間沒有點數</td></tr>`}</tbody>
      </table></div>`;
  }

  function dayDetail(p, d, avg) {
    const days = personDays(p.name, d, d);
    const total = days[0]?.t.total || 0;
    let run = 0;
    for (const [k, t] of p.days) if (k <= d) run += t.total;
    return pickStats([
      ['當天點數', total, toneBetter(total, avg)],
      ['行政平均', num1(avg)],
      ['月累積到這天', run]
    ]) + dayRows(days, true);
  }

  function mdText(iso) {
    return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}`;
  }

  function avgOf(vals) {
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }

  function sumDays(p, from, to) {
    let s = 0;
    for (const [d, t] of p?.days || []) if (d >= from && d <= to) s += t.total;
    return s;
  }

  /** 業績月內每週（週一～週日，頭尾截在業績月內） */
  function monthWeeks(m, name, group) {
    const by = new Map(m.result.people.map((p) => [p.name, p]));
    const today = Core.isoDate(new Date());
    return Core.weeksOf(m.range)
      .map((w) => {
        const start = w.start < m.range.start ? m.range.start : w.start;
        const end = w.end > m.range.end ? m.range.end : w.end;
        if (start > today) return null;
        return {
          start,
          end,
          label: start === end ? mdText(start) : `${mdText(start)}–${mdText(end)}`,
          current: today >= start && today <= end,
          mine: sumDays(by.get(name), start, end),
          avg: avgOf(group.map((n) => sumDays(by.get(n), start, end)))
        };
      })
      .filter(Boolean);
  }

  function itemTable(items) {
    const itemMax = Math.max(1, ...items.map((i) => Math.max(i.mine, i.doersAvg || 0)));
    const rows = items
      .filter((i) => i.mine || i.doers)
      .map(
        (i) => `<tr>
          <td>${esc(i.label)}</td>
          <td class="num ${i.mine ? toneBetter(i.mine, i.doersAvg) : ''}"><b>${i.mine || NIL}</b></td>
          <td class="num">${num1(i.doersAvg)}<small>${i.doers} 人有做</small></td>
          <td class="num">${num1(i.avg)}</td>
          <td class="num">${i.rank ? `${i.rank}／${i.doers}` : NIL}</td>
          <td>${compareBar(i.mine, i.doersAvg, itemMax)}</td>
        </tr>`
      )
      .join('');
    return `<div class="apt-table-wrap"><table class="apt-table apt-dur-table">
        <thead><tr><th>項目</th><th class="num">我的</th><th class="num">有做的人平均</th><th class="num">行政平均<small>含沒做的人</small></th><th class="num">名次</th><th>比較<small>藍條我、黑線平均</small></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" class="apt-empty">尚無點數</td></tr>'}</tbody>
      </table></div>`;
  }

  function pointMonthStats(r) {
    const pt = r.pf.points;
    return (
      pickStats([
        ['我的點數', pt.total, toneBetter(pt.total, pt.avg)],
        ['行政平均', num1(pt.avg)],
        ['名次', `${pt.rank}／${pt.n}`],
        ['階段', Core.stageLabel(pt.stage)],
        ['有點數天數', `${pt.days} 天`],
        ['綜合評等', `${r.pf.grade}${r.pf.score == null ? '' : `<small>${Math.round(r.pf.score)} 分</small>`}`]
      ]) +
      `<p class="apt-sub-note">自動 ${pt.auto}、意見修正 ${pt.opinion}、人工計點 ${pt.manual} 點${pt.adjust ? `、表單校正 ${adjustText(pt.adjust)} 點（月合計依「${esc(Core.sheetTotals(r.range.start, r.range.end)?.source || '表單')}」，下方每週、每日是系統爬取）` : ''}</p>`
    );
  }

  function reviewRecords(recs, empty) {
    const fmt = Core.formatDuration;
    const nodeLabel = new Map(Core.DURATION_NODES.map((n) => [n.key, n.label]));
    const rows = recs
      .map(
        (r) => `<tr>
          <td>${esc(String(r.time).slice(5, 16))}</td>
          <td>${esc(nodeLabel.get(r.node) || r.node)}</td>
          <td>${esc(r.action)}</td>
          <td>${r.no ? esc(r.no) : NIL}</td>
          <td>${esc(r.name)}</td>
          <td class="num${r.sec >= 3600 ? ' apt-bad' : ''}"><b>${fmt(r.sec)}</b></td>
        </tr>`
      )
      .join('');
    return `<div class="apt-table-wrap"><table class="apt-table">
        <thead><tr><th>完成時間</th><th>節點</th><th>動作</th><th>編號</th><th>名稱</th><th class="num">耗時</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="6" class="apt-empty">${empty}</td></tr>`}</tbody>
      </table></div>`;
  }

  function reviewWeekDetail(w) {
    const fmt = Core.formatDuration;
    const recs = (w.recs || []).slice().sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
    return (
      pickStats([
        ['我審核筆數', w.count ?? NIL],
        ['行政每人平均', num1(w.perPerson)],
        ['我平均耗時', fmt(w.avg) || NIL, diffTone(w.diff)],
        ['行政平均耗時', fmt(w.base) || NIL],
        ['比較', diffText(w.diff, '慢', '快'), diffTone(w.diff)]
      ]) +
      `<p class="apt-sub-note">這週我審核的每一筆，新到舊；超過 1 小時紅字</p>` +
      reviewRecords(recs, '這週沒有審核紀錄')
    );
  }

  function nodeDetail(ctx, n) {
    const fmt = Core.formatDuration;
    const recs = (ctx.dur.people.find((x) => x.name === ctx.pf.name)?.records || []).filter((r) => r.node === n.key).sort((a, b) => b.sec - a.sec);
    return (
      pickStats([
        ['我的件數', n.count || NIL],
        ['我的平均', fmt(n.avg) || NIL],
        ['速度分', n.score == null ? NIL : n.scored ? `${Math.round(n.score)} 分` : '專案不計分', n.scored ? speedTone(n.score) : ''],
        ['名次（快到慢）', n.rank ? `${n.rank}／${n.n}（${Core.rankBand(n.rank, n.n)}）` : NIL, speedTone(n.score)],
        ['同仁中位數', fmt(n.mid) || NIL],
        ['全體平均（參考）', fmt(n.base) || NIL],
        ['最快', fmt(n.min) || NIL],
        ['最慢', fmt(n.max) || NIL],
        ['超過 1 小時', n.count ? `${n.long} 件` : NIL, n.long ? 'apt-tone--red' : '']
      ]) +
      '<h5 class="apt-pick-sub">這個節點最耗時的 5 筆</h5>' +
      reviewRecords(recs.slice(0, 5), '本月沒有這個節點的紀錄') +
      (n.count ? `<button type="button" class="apt-btn-lite apt-pick-more" data-goto-node="${n.key}">看這個節點的完整耗時明細 ›</button>` : '')
    );
  }

  function actionDetail(pf) {
    const sp = pf.speed;
    const keys = [...new Set([...Object.keys(sp.actions), ...Object.keys(sp.baseActions)])];
    const baseTotal = Object.values(sp.baseActions).reduce((a, b) => a + b, 0);
    const rows = keys
      .map((k) => {
        const mine = sp.actions[k] || 0;
        const share = sp.count ? mine / sp.count : null;
        const base = baseTotal ? (sp.baseActions[k] || 0) / baseTotal : null;
        return `<tr><td>${esc(k)}</td><td class="num"><b>${mine}</b></td><td class="num">${pct1(share)}</td><td class="num">${(sp.baseActions[k] || 0).toLocaleString('en-US')}</td><td class="num">${pct1(base)}</td></tr>`;
      })
      .join('');
    return `<p class="apt-sub-note">核准／退回／儲存都算一次審核</p>
      <div class="apt-table-wrap"><table class="apt-table">
        <thead><tr><th>動作</th><th class="num">我的筆數</th><th class="num">我的占比</th><th class="num">全體筆數</th><th class="num">全體占比</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="apt-empty">沒有紀錄</td></tr>'}</tbody>
      </table></div>`;
  }

  function incidentTable(incidents) {
    const rows = incidents
      .map(
        (x) => `<tr>
          <td>${esc(shortDate(String(x.date)))}</td>
          <td class="num${x.complaints ? ' apt-bad' : ''}">${x.complaints || NIL}</td>
          <td>${x.penalty ? `<b class="apt-bad">${esc(x.penalty)}</b>` : NIL}</td>
          <td class="num">${x.compensation ? Number(x.compensation).toLocaleString('en-US') : NIL}</td>
          <td>${esc(x.note || '')}</td>
        </tr>`
      )
      .join('');
    return `<div class="apt-table-wrap"><table class="apt-table">
        <thead><tr><th>日期</th><th class="num">客訴</th><th>懲處</th><th class="num">賠償金額</th><th>備註</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5" class="apt-empty">這個業績月沒有客訴或懲處</td></tr>'}</tbody>
      </table></div>`;
  }

  function conductMonthDetail(r) {
    const q = r.pf.quality;
    return (
      pickStats([
        ['客訴', `${q.complaints} 件`, q.complaints ? 'apt-tone--red' : ''],
        ['行政平均', num1(q.avgComplaints)],
        ['懲處', q.penalty, q.penalty === '無' ? '' : 'apt-tone--red'],
        ['紀律分數', Math.round(r.pf.scores.conduct)]
      ]) +
      '<p class="apt-sub-note">組長在後台登錄的客訴與懲處紀錄</p>' +
      incidentTable(q.incidents)
    );
  }

  function gradeMonthDetail(r) {
    const pf = r.pf;
    return (
      pickStats([
        ['綜合評等', `${pf.grade}${pf.score == null ? '' : `<small>${Math.round(pf.score)} 分</small>`}`],
        ...pf.dims.map((d) => [d.label, pf.scores[d.key] == null ? NIL : Math.round(pf.scores[d.key]), pf.scores[d.key] == null ? '' : pf.scores[d.key] >= 70 ? 'apt-tone--green' : pf.scores[d.key] >= 50 ? 'apt-tone--yellow' : 'apt-tone--red'])
      ]) + weakStrong(pf, null)
    );
  }

  /** 點數制度起算那一年只看起算月以後，標籤改成「9 月起」 */
  function sinceText() {
    const y = state.meta?.range?.year;
    const f = Core.FIRST_PERF_MONTH;
    return y === f.year ? `${f.month} 月起` : '今年';
  }

  function totalText() {
    return sinceText() === '今年' ? '全年合計' : `${sinceText()}合計`;
  }

  /** 全年各業績月：每月重算點數、耗時與綜合評等（Worker 有快取，第一次較慢） */
  async function loadYear() {
    const range = state.meta.range;
    const key = `${range.year}-${range.month}`;
    if (state.year?.key === key) return;
    const months = [];
    for (let m = 1; m <= range.month; m++) {
      if (m !== range.month && Core.beforeFirstPerf(range.year, m)) continue;
      months.push(Core.perfMonthRange(range.year, m));
    }
    state.year = { key, loading: true, done: 0, total: months.length };
    state.yearCache = new Map();
    const out = new Array(months.length);
    let next = 0;
    const pull = async () => {
      while (next < months.length) {
        const idx = next++;
        const mr = months[idx];
        let auditRows;
        let sb;
        let result;
        if (mr.month === range.month) {
          auditRows = state.auditRows;
          sb = state.sb;
          result = state.result;
        } else {
          const [audit, expenses, term, renew, dis, sbData, lvrBf] = await Promise.all([
            fetchWorker('/admin-points/audit-log', `${mr.month} 月審核時間紀錄`, mr, false),
            fetchWorker('/admin-points/expenses', `${mr.month} 月補助審核`, mr, false),
            fetchTerminations(mr, false),
            fetchRenewals(mr, false),
            fetchDisableCredits(mr, false),
            fetchSupabase(mr),
            fetchLvrBackfill(mr)
          ]);
          auditRows = auditRowsOf(audit);
          sb = sbData;
          /* T-259：與 load() 同一套續約提前認列（起始月以前維持 leaseEnd） */
          const renewEarly = renewRowsWithEarly(mr, renew, audit, await fetchRenewEarly(mr, renew, audit));
          result = promoteAiRobot(Core.computePoints(auditRows, {
            start: mr.start,
            end: mr.end,
            staff: sb.staff || [],
            exclude: sb.excluded,
            manual: sb.manual || [],
            opinions: sb.opinions || [],
            expenses: auditRowsOf(expenses),
            terminations: auditRowsOf(term),
            renewals: renewEarly.rows,
            lvrBackfill: Core.dropExcludedRows(lvrRowsOf(lvrBf), excludedStaff),
            ...Core.disableCreditOpts(dis, sb.excluded)
          }));
        }
        const dur = promoteAiRobot(Core.durationReport(auditRows, { start: mr.start, end: mr.end, staff: sb.staff || [] }));
        out[idx] = { range: mr, sb, result, dur };
        if (state.year?.key !== key) return;
        state.year.done += 1;
        const el = $('apt-year-progress');
        if (el) el.textContent = `載入${sinceText()}資料 ${state.year.done}／${state.year.total} 個月…`;
      }
    };
    try {
      await Promise.all([pull(), pull(), pull()]);
      if (state.year?.key !== key) return;
      state.year = { key, months: out };
    } catch (err) {
      if (state.year?.key !== key) return;
      state.year = { key, error: String(err.message || err) };
    }
    // 教育訓練詳情開啟時不要整頁重畫，避免影片被拆掉又重掛
    if (state.tab === 'person' && !state.trainNode) render();
  }

  function yearRows(name) {
    if (!state.year?.months) return null;
    if (state.yearCache.has(name)) return state.yearCache.get(name);
    const active = state.year.months.filter((m) => m.dur.all.count || m.result.people.some((x) => x.month.total));
    const hire = (state.sb?.staff || []).find((s) => s.name === name)?.hireDate || '';
    const rows = active.map((m) => {
      if (hire && m.range.end < hire) return { range: m.range, before: true, pf: null };
      const pf = Core.personProfile(m.result, m.dur, {
        name,
        staff: m.sb.staff || [],
        checks: m.sb.checks || [],
        incidents: m.sb.incidents || [],
        weeks: []
      });
      return { range: m.range, pf };
    });
    state.yearCache.set(name, rows);
    return rows;
  }

  function yearCounts(rows) {
    if (!rows) return null;
    const m = new Map();
    for (const r of rows) {
      if (r.before) continue;
      for (const s of r.pf.skills) m.set(s.key, (m.get(s.key) || 0) + s.count);
    }
    return m;
  }

  function yearStatus() {
    if (!state.year) return '';
    if (state.year.error) return `<p class="apt-sub-note apt-bad">歷月資料讀取失敗：${esc(state.year.error)}</p>`;
    if (state.year.loading) return `<p class="apt-sub-note apt-loading" id="apt-year-progress">載入${sinceText()}資料 ${state.year.done}／${state.year.total} 個月…（第一次約需 30 秒）</p>`;
    return '';
  }

  function profileHome(ctx) {
    const CH = window.AdminPointsCharts;
    const { pf, days } = ctx;
    const fmt = Core.formatDuration;
    const ds = dailySeries(pf, days);
    const nodes = pf.nodes.filter((n) => n.count);
    const dayItems = days.map((d, i) => ({ d, avg: ds.avg[i] }));
    const zone = (kind, html) => `<section class="apt-block apt-block--${kind}">${html}</section>`;
    return `${zone('dims', `<h4 class="apt-sec-title">本月四大指標<small>點卡片看各項明細</small></h4>${dashCards(pf)}`)}
      ${zone('quality', personGauges(ctx.range, pf.name))}
      ${zone('train', trainingGrid(pf, ''))}
      ${zone('skill', skillGrid(pf, yearCounts(ctx.year)))}
      <section class="apt-block apt-block--charts">
      <h4 class="apt-sec-title">指標圖表<small>點長條看明細；點雷達圖進入整體評分</small></h4>
      <div class="apt-charts">
        ${pickCard(
          { id: 'hd', list: dayItems, title: (x) => `${shortDate(x.d)} 當天點數明細`, body: (x) => dayDetail(ctx.p, x.d, x.avg) },
          '點數｜本月每日點數',
          '藍柱我、橘線行政平均',
          CH.columns({
            labels: days.map((d) => d.slice(8)),
            bars: [{ name: '我', values: ds.mine, color: C_ME }],
            lines: [{ name: '行政平均', values: ds.avg, color: C_AVG, dash: true }],
            pick: pickOf('hd')
          })
        )}
        ${pickCard(
          { id: 'hn', list: nodes, title: (n) => `${esc(n.label)}｜本月審核耗時明細`, body: (n) => nodeDetail(ctx, n) },
          '審件｜各節點平均耗時',
          SPEED_NOTE,
          speedBars(nodes, fmt, pickOf('hn'))
        )}
        ${chartCard(
          '整體評分｜四大分項',
          '0–100 分',
          CH.radar({ axes: pf.dims.map((d) => ({ label: d.label, value: pf.scores[d.key] })) }),
          'overall'
        )}
      </div>
      </section>`;
  }

  function pointScoreBox(pf) {
    const CH = window.AdminPointsCharts;
    const pt = pf.points;
    const color = pt.stage === 2 ? C_STAGE2 : pt.stage === 1 ? C_STAGE1 : C_ME;
    return `<div class="apt-quality-box">
        ${CH.donut({ value: (pt.total / Core.STAGE_2) * 100, text: num1(pt.total), sub: `／${Core.STAGE_2} 點`, color, marks: [(Core.STAGE_1 / Core.STAGE_2) * 100] })}
        <ul>
          <li><b>${Core.stageLabel(pt.stage)}</b>${pt.nextLabel ? `，距${pt.nextLabel}還差 <b>${num1(pt.toNext)}</b> 點` : ''}</li>
          <li>第 <b>${pt.rank}／${pt.n}</b> 名 · 行政平均 ${num1(pt.avg)} 點</li>
          <li>點數分數 <b>${Math.round(pf.scores.points)}</b> 分：依點數在行政同仁中的名次換算（越前面越高），占整體 80%</li>
          <li>自動 ${pt.auto}、意見修正 ${pt.opinion}、人工計點 ${pt.manual} 點${pt.adjust ? `、表單校正 ${adjustText(pt.adjust)} 點` : ''}</li>
        </ul>
      </div>`;
  }

  function itemDetail(p, it) {
    const recs = (p?.records || []).filter((r) => r.item === it.key).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const rows = recs
      .map((r) => `<tr><td>${shortDate(r.date)}</td><td>${r.no ? esc(r.no) : NIL}</td><td>${esc(r.name || '')}</td><td>${esc(r.status || '')}</td></tr>`)
      .join('');
    const empty = it.key === 'manual' ? '這項是點數合計，沒有逐件紀錄' : '本月沒有這項的案件';
    return (
      pickStats([
        ['我的', it.mine || NIL, it.mine ? toneBetter(it.mine, it.doersAvg) : ''],
        ['有做的人平均', num1(it.doersAvg)],
        ['有做的人數', `${it.doers} 人`],
        ['行政平均', num1(it.avg)],
        ['名次', it.rank ? `${it.rank}／${it.doers}` : NIL]
      ]) +
      `<div class="apt-table-wrap"><table class="apt-table">
        <thead><tr><th>日期</th><th>編號</th><th>名稱</th><th>狀態</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="4" class="apt-empty">${empty}</td></tr>`}</tbody>
      </table></div>`
    );
  }

  function profilePoints(ctx) {
    const CH = window.AdminPointsCharts;
    const { pf, range } = ctx;
    const yr = ctx.year;
    const pt = pf.points;
    const weeks = monthWeeks({ result: state.result, range }, pf.name, pf.group);
    const items = pf.items.filter((i) => i.mine || i.doers);
    const crawled = pt.adjust ? '；月合計依表單校正，每週是系統爬取' : '';
    const itemTag = (r) => {
      if (!r.values[0] || !r.values[1]) return null;
      const d = (r.values[0] - r.values[1]) / r.values[1];
      return { text: diffText(d, '多', '少'), tone: d >= 0.15 ? 'good' : d <= -0.15 ? 'bad' : 'even' };
    };
    const monthChart = yr
      ? pickCard(
          { id: 'pm', list: yr, title: (r) => `${r.range.month} 月點數明細<small>${shortDate(r.range.start)}～${shortDate(r.range.end)}</small>`, body: (r) => (r.before ? '<p class="apt-sub-note">報到前，沒有點數</p>' : `${pointMonthStats(r)}${itemTable(r.pf.items)}`) },
          `${sinceText()}｜每月點數`,
          `藍柱我、橘線行政平均、虛線 ${Core.STAGE_1}／${Core.STAGE_2}`,
          CH.columns({
            labels: yr.map((r) => `${r.range.month}月`),
            bars: [{ name: '我', values: yr.map((r) => (r.before ? null : r.pf.points.total)), color: C_ME }],
            lines: [{ name: '行政平均', values: yr.map((r) => (r.before ? null : r.pf.points.avg)), color: C_AVG, dash: true }],
            refs: [
              { value: Core.STAGE_1, label: `${Core.STAGE_1}`, color: C_STAGE1 },
              { value: Core.STAGE_2, label: `${Core.STAGE_2}`, color: C_STAGE2 }
            ],
            pick: pickOf('pm')
          })
        )
      : chartCard(`${sinceText()}｜每月點數`, '', yearStatus() || `<p class="apt-sub-note">準備載入${sinceText()}資料…</p>`);
    return `<div class="apt-charts">
        ${chartCard('點數｜怎麼算', `本月 ${shortDate(range.start)}～${shortDate(range.end)}，占整體 80%`, pointScoreBox(pf))}
        ${monthChart}
        ${pickCard(
          {
            id: 'pw',
            list: weeks,
            title: (w) => `${w.label} 週點數明細${w.current ? ' <i class="apt-tag">本週</i>' : ''}`,
            body: (w) =>
              pickStats([
                ['我的點數', w.mine, toneBetter(w.mine, w.avg)],
                ['行政平均', num1(w.avg)],
                ['跟平均比', w.avg ? diffText((w.mine - w.avg) / w.avg, '多', '少') : NIL]
              ]) + dayRows(personDays(pf.name, w.start, w.end), false)
          },
          `本月｜每週點數`,
          `週一～週日，藍柱我、橘線行政平均${crawled}`,
          CH.columns({
            labels: weeks.map((w) => w.label),
            bars: [{ name: '我', values: weeks.map((w) => w.mine), color: C_ME }],
            lines: [{ name: '行政平均', values: weeks.map((w) => w.avg), color: C_AVG, dash: true }],
            pick: pickOf('pw')
          })
        )}
        ${pickCard(
          { id: 'pi', list: items, title: (it) => `${esc(it.label)}｜本月明細`, body: (it) => itemDetail(ctx.p, it) },
          '各項目｜我 vs 有做的人平均',
          '上條我、下條有做這項的人平均；右側多 15% 以上綠、少 15% 以上紅',
          CH.hbars({
            rows: items.map((i) => ({ label: i.label, note: `${i.doers} 人有做`, values: [i.mine, i.doersAvg] })),
            series: [
              { name: '我', color: C_ME },
              { name: '有做的人平均', color: C_ALL }
            ],
            fmt: (v) => num1(Math.round(v * 10) / 10),
            tagOf: itemTag,
            pick: pickOf('pi')
          })
        )}
      </div>
      <h4 class="apt-sec-title">點數的落後與亮點</h4>
      ${weakStrong(pf, ['點數產出'])}`;
  }

  const RECENT_WEEKS = 8;

  function shiftDay(iso, n) {
    const d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return Core.isoDate(d);
  }

  function mondayOf(iso) {
    return shiftDay(iso, -((new Date(iso + 'T00:00:00').getDay() + 6) % 7));
  }

  /** 近 N 週（週一起算）的週區間；有全年資料時可往前跨月 */
  function recentWeeks(range, hire) {
    const today = Core.isoDate(new Date());
    const anchor = mondayOf(range.end < today ? range.end : today);
    const thisWeek = mondayOf(today);
    const dataStart = state.year?.months ? state.year.months[0].range.start : range.start;
    const out = [];
    for (let i = RECENT_WEEKS - 1; i >= 0; i--) {
      const start = shiftDay(anchor, -7 * i);
      const end = shiftDay(start, 6);
      if (end < dataStart) continue;
      out.push({ start, end, label: `${Number(start.slice(5, 7))}/${Number(start.slice(8))}`, current: start === thisWeek, before: !!hire && end < hire });
    }
    return out;
  }

  /** 近 N 週的審核筆數與平均耗時；有全年資料時可跨月 */
  function reviewWeeks(pf, dur, range) {
    const durs = state.year?.months ? state.year.months.map((m) => m.dur) : [dur];
    const weeks = new Map(recentWeeks(range, pf.info?.hireDate).map((w) => [w.start, { ...w, n: 0, sec: 0, allN: 0, allSec: 0, people: new Set(), recs: [] }]));
    const group = new Set(pf.group);
    for (const d of durs) {
      for (const p of d.people) {
        const me = p.name === pf.name;
        if (!me && !group.has(p.name)) continue;
        for (const r of p.records) {
          const w = weeks.get(mondayOf(r.date));
          if (!w) continue;
          if (me) {
            w.n += 1;
            w.sec += r.sec;
            w.recs.push(r);
          }
          if (group.has(p.name)) {
            w.allN += 1;
            w.allSec += r.sec;
            w.people.add(p.name);
          }
        }
      }
    }
    return [...weeks.values()].map((w) => {
      if (w.before) {
        return { label: w.label, start: w.start, end: w.end, current: w.current, before: true, count: null, perPerson: null, avg: null, base: null, diff: null };
      }
      const avg = w.n ? w.sec / w.n : null;
      const base = w.allN ? w.allSec / w.allN : null;
      return {
        label: w.label,
        start: w.start,
        end: w.end,
        current: w.current,
        recs: w.recs,
        count: w.n,
        perPerson: w.people.size ? w.allN / w.people.size : 0,
        avg,
        base,
        diff: avg != null && base ? avg / base - 1 : null
      };
    });
  }

  function reviewScoreBox(pf) {
    const CH = window.AdminPointsCharts;
    const rs = reviewScore(pf);
    const sp = pf.scores.speed;
    const qs = pf.scores.quality;
    const pts = (v) => (v == null ? '<b>-</b>' : `<b>${Math.round(v)}</b> 分`);
    return `<div class="apt-quality-box">
        ${CH.donut({ value: rs, text: rs == null ? '-' : Math.round(rs), sub: '審件分數', color: scoreColor(rs) })}
        <ul>
          <li><b>審件分數 ＝ 審核速度 80% ＋ 審件品質 20%</b>${qs == null ? '（本月沒抽查，只看速度）' : ''}</li>
          <li>速度 ${pts(sp)}：各節點依同仁名次換算（越快越高），再平均（實價登錄不算）</li>
          <li>品質 ${pts(qs)}：抽查良率 100%＝100 分，80% 以下＝0 分</li>
        </ul>
      </div>`;
  }

  function profileReview(ctx) {
    const CH = window.AdminPointsCharts;
    const { pf, dur, range } = ctx;
    const fmt = Core.formatDuration;
    const q = pf.quality;
    const sp = pf.speed;
    const weeks = reviewWeeks(pf, dur, range);
    const nodes = pf.nodes.filter((n) => n.count);
    const actionColors = { 核准: '#16a34a', 退回: '#ef4444', 儲存: '#f59e0b' };
    const actionParts = (m) => Object.keys({ ...sp.baseActions, ...sp.actions }).map((k) => ({ label: k, value: m[k] || 0, color: actionColors[k] || C_ALL }));
    const actionRows = [
      { label: '我', parts: actionParts(sp.actions) },
      { label: '全體', parts: actionParts(sp.baseActions) }
    ];
    const qualityBody = `<div class="apt-quality-box">
        ${CH.donut({ value: q.rate == null ? null : q.rate * 100, text: q.rate == null ? '-' : `${(q.rate * 100).toFixed(1)}%`, sub: '審件良率', color: q.rate == null ? C_ALL : q.rate < 0.9 ? '#dc2626' : '#16a34a', marks: [90] })}
        <ul>
          <li>抽查 <b>${q.checked}</b> 件，正確 <b>${q.correct}</b> 件</li>
          <li>行政整體良率 <b>${q.baseRate == null ? '-' : (q.baseRate * 100).toFixed(1) + '%'}</b>${q.rank ? `，我第 ${q.rank}／${q.n} 名` : ''}</li>
          <li>低於 90% 列為落後</li>
        </ul>
      </div>`;
    return `<div class="apt-charts">
        ${chartCard('審件分數｜怎麼算', '速度 80%＋品質 20%，占整體 10%', reviewScoreBox(pf))}
        ${pickCard(
          {
            id: 'rw',
            list: weeks,
            title: (w) => `${shortDate(w.start)}～${shortDate(w.end)} 週審件明細${w.current ? ' <i class="apt-tag">本週</i>' : ''}`,
            body: reviewWeekDetail
          },
          `近 ${weeks.length} 週｜審核筆數`,
          '藍柱我、橘線行政每人平均',
          CH.columns({
            labels: weeks.map((w) => w.label),
            bars: [{ name: '我', values: weeks.map((w) => w.count), color: C_ME }],
            lines: [{ name: '行政每人平均', values: weeks.map((w) => w.perPerson), color: C_AVG, dash: true }],
            pick: pickOf('rw')
          })
        )}
        ${pickCard(
          { id: 'rn', list: nodes, title: (n) => `${esc(n.label)}｜本月審核耗時明細`, body: (n) => nodeDetail(ctx, n) },
          '速度｜各節點平均耗時',
          `${SPEED_NOTE}；實價登錄是專案不計分`,
          speedBars(nodes, fmt, pickOf('rn'))
        )}
        ${chartCard('品質｜審件良率', '黑線＝90% 門檻', qualityBody)}
        ${pickCard(
          { id: 'ra', list: actionRows, title: () => '審核動作明細', body: () => actionDetail(pf) },
          '審核動作｜占比',
          '核准綠、退回紅、儲存黃',
          CH.stack({ rows: actionRows, pick: pickOf('ra') })
        )}
      </div>
      <h4 class="apt-sec-title">審件的落後與亮點</h4>
      ${weakStrong(pf, REVIEW_AREAS)}`;
  }

  function profileOverall(ctx) {
    const CH = window.AdminPointsCharts;
    const { pf } = ctx;
    const yr = ctx.year;
    const weights = pf.weights || Core.scoreWeights(pf.scores);
    const used = pf.dims.filter((d) => pf.scores[d.key] != null && weights[d.key]);
    const dimColors = { points: C_ME, speed: '#0ea5e9', quality: '#16a34a', conduct: '#f59e0b' };
    const contrib = (d) => ((pf.scores[d.key] ?? 0) * weights[d.key]) / 100;
    const basis = {
      points: `月累積 ${pf.points.total} 點，第 ${pf.points.rank}／${pf.points.n} 名（行政平均 ${num1(pf.points.avg)}）`,
      speed: pf.speed.count
        ? pf.nodes
            .filter((n) => n.count && n.scored)
            .map((n) => `${n.label} ${Math.round(n.score)}`)
            .join('、') || '本月沒有通識節點審核'
        : '本月沒有審核紀錄',
      quality: pf.quality.rate == null ? '本月還沒有抽查' : `良率 ${(pf.quality.rate * 100).toFixed(1)}%（抽查 ${pf.quality.checked} 件）`,
      conduct: `客訴 ${pf.quality.complaints} 件、懲處 ${pf.quality.penalty}`
    };
    const rule = {
      points: '依點數在行政同仁中的名次換算',
      speed: '通識節點各自依同仁名次換算，做過的節點等權平均（實價登錄不計）',
      quality: '良率 100% 得 100、90% 得 50、80% 以下 0',
      conduct: '滿分 100，每件客訴扣 15、小過扣 40、大過扣 80'
    };
    const scoreTone = (v) => (v == null ? '' : v >= 70 ? 'apt-tone--green' : v >= 50 ? 'apt-tone--yellow' : 'apt-tone--red');
    const dimDetail = (d) =>
      pickStats([
        ['分數', pf.scores[d.key] == null ? NIL : Math.round(pf.scores[d.key]), scoreTone(pf.scores[d.key])],
        ['權重', `${weights[d.key]}%`],
        ['貢獻總分', weights[d.key] ? contrib(d).toFixed(1) : '0']
      ]) +
      `<ul class="apt-pick-list"><li><em>計分方式</em>${rule[d.key]}</li><li><em>本月依據</em>${esc(basis[d.key])}</li></ul>`;
    const trend = yr
      ? CH.columns({
          labels: yr.map((r) => `${r.range.month}月`),
          bars: [{ name: '綜合評等', values: yr.map((r) => (r.before || r.pf.score == null ? null : Math.round(r.pf.score))), color: (v) => scoreColor(v) }],
          refs: [
            { value: 85, label: 'A', color: '#16a34a' },
            { value: 70, label: 'B', color: '#2563eb' },
            { value: 50, label: 'C', color: '#d97706' }
          ],
          max: 100,
          pick: pickOf('om')
        })
      : yearStatus() || `<p class="apt-sub-note">準備載入${sinceText()}資料…</p>`;
    return `${window.GrowthCompass ? profileCompass(ctx) : ''}
      <h4 class="apt-sec-title">📊 評分圖表<small>綜合評等怎麼算出來、各分項分數與每月變化；點圖表看明細</small></h4>
      <div class="apt-charts">
        ${chartCard('四大分項雷達圖', '0–100 分，越外圈越好', CH.radar({ axes: pf.dims.map((d) => ({ label: d.label, value: pf.scores[d.key] })) }))}
        ${pickCard(
          { id: 'od', list: pf.dims, title: (d) => `${d.label}｜本月評分明細`, body: dimDetail },
          '總分組成',
          `總分 ${pf.score == null ? '-' : Math.round(pf.score)}／100，各分項依權重貢獻；點分項看怎麼算`,
          CH.stack({
            rows: [
              {
                label: '總分',
                parts: [...used.map((d) => ({ label: d.label, value: Math.round(contrib(d) * 10) / 10, color: dimColors[d.key] })), { label: '未得分', value: Math.round((100 - (pf.score || 0)) * 10) / 10, color: '#e2e8f0' }]
              }
            ]
          }) +
            CH.hbars({
              rows: pf.dims.map((d) => ({ label: d.label, note: `占 ${weights[d.key]}%`, values: [pf.scores[d.key]] })),
              series: [{ name: '分數', color: C_ME }],
              fmt: (v) => String(Math.round(v)),
              colorOf: (v) => scoreColor(v),
              pick: pickOf('od')
            })
        )}
        ${(yr ? pickCard : (c, ...a) => chartCard(...a))(
          { id: 'om', list: yr || [], title: (r) => `${r.range.month} 月評等明細<small>${shortDate(r.range.start)}～${shortDate(r.range.end)}</small>`, body: gradeMonthDetail },
          `${sinceText()}｜每月綜合評等`,
          '虛線 A 85、B 70、C 50',
          trend
        )}
      </div>
      <p class="apt-sub-note">綜合評等 ${pf.score == null ? '-' : Math.round(pf.score)} 分（${pf.grade} ${pf.label}）：A 85 分以上、B 70 分以上、C 50 分以上、D 50 分以下；點數 80%、審件 10%（速度 8%＋品質 2%）、客訴紀律 10% 固定不變；本月沒抽查時審件 10% 全看速度，沒有審核紀錄時審件 10% 以 0 分計</p>
      <h4 class="apt-sec-title">所有落後與亮點</h4>
      ${weakStrong(pf, null)}
      <p class="apt-sub-note">件數少於 3 件的節點或項目不列入落後／亮點判斷。比較對象為人力明細在職正職（不含工讀生）。</p>`;
  }

  function profileConduct(ctx) {
    const CH = window.AdminPointsCharts;
    const { pf } = ctx;
    const yr = ctx.year;
    const q = pf.quality;
    const box = `<div class="apt-quality-box">
        ${CH.donut({ value: pf.scores.conduct, text: Math.round(pf.scores.conduct), sub: '紀律分數', color: scoreColor(pf.scores.conduct) })}
        <ul>
          <li class="${q.complaints ? 'apt-bad' : ''}">本月客訴 <b>${q.complaints}</b> 件（行政平均 ${num1(q.avgComplaints)}）</li>
          <li class="${q.penalty === '無' ? '' : 'apt-bad'}">本月懲處 <b>${q.penalty}</b></li>
          <li>滿分 100，每件客訴扣 15、小過扣 40、大過扣 80</li>
        </ul>
      </div>`;
    const trend = yr
      ? CH.columns({
          labels: yr.map((r) => `${r.range.month}月`),
          bars: [{ name: '我的客訴', values: yr.map((r) => (r.before ? null : r.pf.quality.complaints)), color: '#ef4444' }],
          lines: [{ name: '行政平均', values: yr.map((r) => (r.before ? null : r.pf.quality.avgComplaints)), color: C_AVG, dash: true }],
          pick: pickOf('cm')
        })
      : yearStatus() || `<p class="apt-sub-note">準備載入${sinceText()}資料…</p>`;
    const act = (yr || []).filter((r) => !r.before);
    const yearNote = yr ? ` · ${totalText()} ${act.reduce((s, r) => s + r.pf.quality.complaints, 0)} 件、${act.filter((r) => r.pf.quality.penalty !== '無').length} 個月有懲處` : '';
    return `<div class="apt-charts">
        ${chartCard('本月｜客訴紀律', '紀律分數 0–100', box)}
        ${(yr ? pickCard : (c, ...a) => chartCard(...a))(
          { id: 'cm', list: yr || [], title: (r) => `${r.range.month} 月客訴紀律明細<small>${shortDate(r.range.start)}～${shortDate(r.range.end)}</small>`, body: conductMonthDetail },
          `${sinceText()}｜每月客訴件數`,
          `紅柱我、橘線行政平均${yearNote}`,
          trend
        )}
      </div>
      <h4 class="apt-sec-title">客訴紀律的落後與亮點</h4>
      ${weakStrong(pf, ['客訴紀律'])}`;
  }

  /** Google 雲端硬碟分享連結 → 內嵌播放網址 */
  function driveEmbed(url) {
    const id = String(url || '').match(/\/file\/d\/([\w-]+)/)?.[1] || String(url || '').match(/[?&]id=([\w-]+)/)?.[1];
    return id ? `https://drive.google.com/file/d/${id}/preview` : '';
  }

  function trainingVideo(v) {
    const src = driveEmbed(v.url);
    return `<section class="apt-train-sec apt-train-video">
        <h5>🎬 ${esc(v.title)}${v.length ? `<small>${esc(v.length)}</small>` : ''}</h5>
        ${
          v.course && window.CourseExam
            ? `<div id="course-video-root" data-course="${esc(v.course)}"><p class="apt-train-empty">影片載入中…</p></div>`
            : src
            ? `<div class="apt-video-frame"><iframe src="${esc(src)}" allow="autoplay; fullscreen" allowfullscreen loading="lazy" title="${esc(v.title)}"></iframe></div>
          <a class="apt-video-open" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">在新分頁開啟影片 ↗</a>`
            : '<p class="apt-train-empty">影片上架中，連結設定好後會直接在這裡播放。</p>'
        }
      </section>`;
  }

  function trainingMaterial(key) {
    const m = window.AdminTrainingContent?.[key];
    const sections = m?.sections || [];
    const links = m?.links || [];
    const tables = m?.tables || [];
    const videos = m?.videos || [];
    if (!m?.summary && !sections.length && !links.length && !tables.length && !videos.length && !m?.flow) {
      return '<p class="apt-train-empty">教材準備中，內容上架後會顯示在這裡。</p>';
    }
    return `${m.summary ? `<p class="apt-train-summary">${esc(m.summary)}</p>` : ''}
      ${videos.map(trainingVideo).join('')}
      ${(m.alerts || []).map(trainingAlert).join('')}
      ${m.flow ? trainingFlow(key, m.flow) : ''}
      ${m.checklist ? trainingChecklist(key, m.checklist) : ''}
      ${tables
        .map(
          (t) => `<section class="apt-train-sec">${t.title ? `<h5>${esc(t.title)}</h5>` : ''}<div class="apt-table-wrap"><table class="apt-table apt-train-table">
            <thead><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
            <tbody>${t.rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</tbody>
          </table></div></section>`
        )
        .join('')}
      ${sections
        .map(
          (s) => `<section class="apt-train-sec"><h5>${esc(s.title)}</h5>${
            s.items?.length ? `<ol>${s.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''
          }</section>`
        )
        .join('')}
      ${links.length ? `<div class="apt-train-links">${links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`).join('')}</div>` : ''}`;
  }

  /** 教材文字：==重點== 標成螢光 */
  const hl = (s) => esc(s).replace(/==(.+?)==/g, '<mark class="apt-hl">$1</mark>');

  function trainingAlert(a) {
    return `<section class="apt-flow-alert">
        <h5>⚠️ ${esc(a.title)}</h5>
        <ul>${a.items.map((x) => `<li>${hl(x)}</li>`).join('')}</ul>
      </section>`;
  }

  function trainingFlow(key, flow) {
    return `<section class="apt-flow" data-flow="${esc(key)}">
        <div class="apt-flow-head">
          <h5>${esc(flow.title || '操作流程')}</h5>
          <button type="button" class="apt-flow-all" data-flow-all>全部展開</button>
        </div>
        <ol class="apt-flow-line">${flow.steps
          .map(
            (s, i) => `<li class="apt-flow-node">
            <button type="button" class="apt-flow-toggle" data-flow-toggle aria-expanded="false">
              <b class="apt-flow-no">${i + 1}</b>
              <span class="apt-flow-name">${esc(s.title)}</span>
              <i class="apt-flow-caret" aria-hidden="true">▾</i>
            </button>
            <div class="apt-flow-panel"><div class="apt-flow-body">
              <ul>${s.items.map((x) => `<li>${hl(x)}</li>`).join('')}</ul>
              ${s.warn ? `<p class="apt-flow-warn">⚠️ ${hl(s.warn)}</p>` : ''}
              ${s.tip ? `<p class="apt-flow-tip">💡 ${hl(s.tip)}</p>` : ''}
            </div></div>
          </li>`
          )
          .join('')}</ol>
      </section>`;
  }

  function setFlowNode(node, open) {
    node.classList.toggle('is-open', open);
    node.querySelector('[data-flow-toggle]').setAttribute('aria-expanded', String(open));
  }

  const checkStore = (key) => `apt-checklist-${key}`;
  function checkedOf(key) {
    try {
      return new Set(JSON.parse(localStorage.getItem(checkStore(key)) || '[]'));
    } catch {
      return new Set();
    }
  }
  const checkProgress = (done, total) => (done === total ? `✅ ${total} 項全部核對完成` : `已核對 ${done}／${total} 項`);

  function trainingChecklist(key, c) {
    const done = checkedOf(key);
    const n = c.items.filter((_, i) => done.has(i)).length;
    return `<section class="apt-check" data-checklist="${esc(key)}">
        <div class="apt-flow-head">
          <h5>☑️ ${esc(c.title)}</h5>
          <span class="apt-check-progress${n === c.items.length ? ' is-done' : ''}">${checkProgress(n, c.items.length)}</span>
        </div>
        ${c.intro ? `<p class="apt-check-intro">${hl(c.intro)}</p>` : ''}
        <ul class="apt-check-list">${c.items
          .map(
            (it, i) => `<li><label${done.has(i) ? ' class="is-checked"' : ''}><input type="checkbox" data-check="${i}"${done.has(i) ? ' checked' : ''}>
              <span><b>${esc(it.title)}</b>${hl(it.desc)}</span></label></li>`
          )
          .join('')}</ul>
        ${(c.notes || []).length ? `<ul class="apt-check-notes">${c.notes.map((x) => `<li>${hl(x)}</li>`).join('')}</ul>` : ''}
        <button type="button" class="apt-check-reset" data-check-reset>清除勾選，核對下一件</button>
      </section>`;
  }

  document.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-flow-toggle]');
    if (toggle) {
      const node = toggle.closest('.apt-flow-node');
      const open = !node.classList.contains('is-open');
      setFlowNode(node, open);
      if (open) window.Reveal?.(node, { height: toggle.offsetHeight + node.querySelector('.apt-flow-body').scrollHeight });
      const flow = node.closest('.apt-flow');
      const nodes = [...flow.querySelectorAll('.apt-flow-node')];
      flow.querySelector('[data-flow-all]').textContent = nodes.every((n) => n.classList.contains('is-open')) ? '全部收合' : '全部展開';
      return;
    }
    const all = e.target.closest('[data-flow-all]');
    if (all) {
      const nodes = [...all.closest('.apt-flow').querySelectorAll('.apt-flow-node')];
      const open = nodes.some((n) => !n.classList.contains('is-open'));
      nodes.forEach((n) => setFlowNode(n, open));
      all.textContent = open ? '全部收合' : '全部展開';
      return;
    }
    const reset = e.target.closest('[data-check-reset]');
    if (reset) {
      const box = reset.closest('[data-checklist]');
      localStorage.removeItem(checkStore(box.dataset.checklist));
      box.querySelectorAll('input[data-check]').forEach((x) => (x.checked = false));
      syncChecklist(box);
    }
  });
  document.addEventListener('change', (e) => {
    const input = e.target.closest('input[data-check]');
    const box = input?.closest('[data-checklist]');
    if (box) syncChecklist(box);
  });
  function syncChecklist(box) {
    const inputs = [...box.querySelectorAll('input[data-check]')];
    const done = inputs.filter((x) => x.checked).map((x) => Number(x.dataset.check));
    try {
      localStorage.setItem(checkStore(box.dataset.checklist), JSON.stringify(done));
    } catch {
      /* 無痕模式存不了就只保留畫面勾選 */
    }
    inputs.forEach((x) => x.closest('label').classList.toggle('is-checked', x.checked));
    const progress = box.querySelector('.apt-check-progress');
    progress.textContent = checkProgress(done.length, inputs.length);
    progress.classList.toggle('is-done', done.length === inputs.length);
  }

  function trainStepText(key, name, step) {
    if (step.pending) {
      if (step.key === 'exam') return '考試：考題準備中';
      if (step.key === 'practice') return '實作：模擬系統準備中';
      return `${step.label}：準備中`;
    }
    if (step.key === 'practice') {
      const p = window.SimPractice?.statusOf(key, name);
      return `${step.label} ${step.ok ? '✅' : p?.loaded ? `${p.passes}／${p.target} 題` : '⬜'}`;
    }
    if (step.key === 'video') {
      const v = window.CourseExam?.statusOf(key, name)?.video;
      return `${step.label} ${step.ok ? '✅' : v?.loaded ? `${v.pct}%` : '⬜'}`;
    }
    if (key === 'guide') {
      const p = window.GuideExam?.progressOf(name);
      return `${step.label} ${step.ok ? '✅' : p?.loaded ? `${p.passed}／${p.total} 題` : '⬜'}`;
    }
    return `${step.label} ${step.ok ? '✅' : '⬜'}`;
  }

  function trainBoxHtml(key, name) {
    const t = trainState(key, name);
    const note = !t.ready ? '這一項的教學影片與考試還在準備' : t.steps.map((x) => trainStepText(key, name, x)).join(' · ');
    return `<div class="${t.done ? 'is-ok' : 'is-no'}" data-train-box="${key}|${esc(name)}">
            <span>教育訓練</span>
            <b>${trainStateText(t)}</b>
            <small>${esc(note)}</small>
          </div>`;
  }

  const RING_LEN = 2 * Math.PI * 42;

  function dashGauge(id, icon, label, g) {
    const pct = Math.max(0, Math.min(100, Math.round(g.pct || 0)));
    const tone = g.done ? 'is-done' : pct > 0 ? 'is-doing' : 'is-todo';
    const open = state.dashOpen === id;
    return `<button type="button" class="apt-tg ${tone}${open ? ' is-open' : ''}" data-dash-open="${id}" aria-expanded="${open}">
        <span class="apt-tg-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle class="apt-tg-track" cx="50" cy="50" r="42"></circle>
            <circle class="apt-tg-bar" cx="50" cy="50" r="42" stroke-dasharray="${((pct / 100) * RING_LEN).toFixed(1)} ${RING_LEN.toFixed(1)}"></circle>
          </svg>
          <b>${esc(g.value)}</b>
        </span>
        <span class="apt-tg-name">${icon} ${label}</span>
        <small>${esc(g.note)}</small>
        <i class="apt-tg-more">${open ? '收合 ▴' : '展開 ▾'}</i>
      </button>`;
  }

  /** 教材影片／線上考試／模擬實作 三個進度儀表；資料載入後由 refreshTraining 重畫 */
  function trainDashHtml(key, name) {
    const c = window.CourseExam?.statusOf(key, name);
    const sp = window.SimPractice?.statusOf(key, name);
    const wait = { pct: 0, value: '…', note: '讀取中' };
    const video = !c?.loaded
      ? wait
      : c.video.done
        ? { pct: 100, done: true, value: '✓', note: '已看完' }
        : { pct: c.video.pct, value: `${c.video.pct}%`, note: '看過 95% 以上算看完' };
    const exam = !c?.loaded
      ? wait
      : c.passed
        ? { pct: 100, done: true, value: '100', note: '滿分通過' }
        : c.attempts
          ? { pct: c.best || 0, value: `${c.best ?? 0}`, note: `最高 ${c.best ?? 0} 分 · 考 ${c.attempts} 次，要 100 分` }
          : { pct: 0, value: '—', note: '還沒考，要 100 分才通過' };
    const practice = !sp?.ready
      ? { pct: 0, value: '—', note: '模擬系統準備中' }
      : !sp.loaded
        ? wait
        : { pct: (sp.passes / (sp.target || 1)) * 100, done: sp.done, value: `${Math.min(sp.passes, sp.target)}/${sp.target}`, note: sp.done ? '實作完成' : `通過 ${sp.passes}／${sp.target} 題` };
    return `<div class="apt-dash-gauges" data-train-dash="${key}|${esc(name)}">
        ${dashGauge('video', '🎬', '教材影片', video)}
        ${dashGauge('exam', '📝', '線上考試', exam)}
        ${window.SimPractice ? dashGauge('practice', '🧪', '模擬實作', practice) : ''}
      </div>`;
  }

  function setDashOpen(dash, id) {
    state.dashOpen = id;
    dash.querySelectorAll('[data-dash-open]').forEach((b) => {
      const on = b.dataset.dashOpen === id;
      b.classList.toggle('is-open', on);
      b.setAttribute('aria-expanded', String(on));
      b.querySelector('.apt-tg-more').textContent = on ? '收合 ▴' : '展開 ▾';
    });
    dash.querySelectorAll('[data-dash-panel]').forEach((p) => {
      const on = p.dataset.dashPanel === id;
      p.classList.toggle('is-open', on);
      if (!on) p.querySelectorAll('video').forEach((v) => v.pause());
    });
    const panel = id && dash.querySelector(`[data-dash-panel="${id}"]`);
    if (panel) window.Reveal?.(panel, { height: panel.querySelector('.apt-dash-body').scrollHeight });
  }

  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-dash-open]');
    if (!g) return;
    const id = g.dataset.dashOpen;
    setDashOpen(g.closest('.apt-dash'), state.dashOpen === id ? null : id);
  });

  function profileTraining(ctx) {
    const { pf } = ctx;
    const fmt = Core.formatDuration;
    const yc = yearCounts(ctx.year);
    if (state.trainShut) return trainingGrid(pf, '', '');
    const s = pf.training.find((x) => x.key === state.trainNode) || pf.training[0];
    const year = yc?.get(s.key);
    const knows = s.count || s.reviews || year;
    const trainBox = trainBoxHtml(s.key, pf.name);
    /* 有線上考試／教學影片的課（含週報等 general）走儀表板，才會掛載 CourseExam 播片 */
    if (window.CourseExam?.has(s.key)) {
      const openDash = state.dashOpen || 'video';
      const status = s.general
        ? `<div class="apt-train-status is-single">${trainBox}</div>`
        : `<div class="apt-train-status">
          ${trainBox}
          <div class="${knows ? 'is-ok' : 'is-no'}">
            <span>實務</span>
            <b>${knows ? '✔ 已會' : '還沒做過'}</b>
            <small>本月 ${s.count} 件${s.rank ? `（第 ${s.rank}／${s.doers} 名）` : ''}${yc ? ` · ${sinceText()} ${year || 0} 件` : ''}</small>
          </div>
          <div>
            <span>審核速度</span>
            <b>${s.reviews ? fmt(s.avg) : NIL}</b>
            <small>${s.reviews ? (s.speedRank ? `同節點第 <i class="apt-tag ${speedTone(s.speedScore)}">${s.speedRank}／${s.speedN}</i> 名（${Core.rankBand(s.speedRank, s.speedN)}）` : '') : '本月沒有審核紀錄'}</small>
          </div>
        </div>`;
      const panel = (id, body) => `<section class="apt-dash-panel${openDash === id ? ' is-open' : ''}" data-dash-panel="${id}">
            <div class="apt-dash-inner"><div class="apt-dash-body">${body}</div></div>
          </section>`;
      if (!state.dashOpen) state.dashOpen = 'video';
      return trainingGrid(pf, s.key, `
      <div class="apt-train-page">
        <h4 class="apt-train-title">${esc(s.label)}　教育訓練<button type="button" class="apt-fold-btn apt-train-close" data-train-close title="收起這門課">收起 ▴</button></h4>
        ${status}
        <div class="apt-dash">
          ${trainDashHtml(s.key, pf.name)}
          ${panel('video', trainingMaterial(s.key))}
          ${panel('exam', `<div id="course-exam-root" data-course="${s.key}" data-name="${esc(pf.name)}"></div>`)}
          ${window.SimPractice ? panel('practice', `<div id="sim-practice-root" data-course="${s.key}" data-name="${esc(pf.name)}"></div>`) : ''}
        </div>
      </div>`);
    }
    if (s.general) {
      return trainingGrid(pf, s.key, `
      <div class="apt-train-page">
        <h4 class="apt-train-title">${esc(s.label)}　教育訓練<button type="button" class="apt-fold-btn apt-train-close" data-train-close title="收起這門課">收起 ▴</button></h4>
        <div class="apt-train-split">
          <div class="apt-train-col">
            <div class="apt-train-status is-single">${trainBox}</div>
            ${s.key === 'guide' && window.GuideExam ? `<h5 class="apt-sec-title">線上考試</h5><div id="guide-exam-root" data-name="${esc(pf.name)}"></div>` : ''}
          </div>
          <div class="apt-train-col apt-train-col--material">
            <h5 class="apt-sec-title">教材</h5>
            ${trainingMaterial(s.key)}
          </div>
        </div>
        ${s.key === 'guide' && window.GuideExam ? guideBoardSection('所有在職行政') : ''}
      </div>`);
    }
    const status = `<div class="apt-train-status">
          ${trainBox}
          <div class="${knows ? 'is-ok' : 'is-no'}">
            <span>實務</span>
            <b>${knows ? '✔ 已會' : '還沒做過'}</b>
            <small>本月 ${s.count} 件${s.rank ? `（第 ${s.rank}／${s.doers} 名）` : ''}${yc ? ` · ${sinceText()} ${year || 0} 件` : ''}</small>
          </div>
          <div>
            <span>審核速度</span>
            <b>${s.reviews ? fmt(s.avg) : NIL}</b>
            <small>${s.reviews ? (s.speedRank ? `同節點第 <i class="apt-tag ${speedTone(s.speedScore)}">${s.speedRank}／${s.speedN}</i> 名（${Core.rankBand(s.speedRank, s.speedN)}）` : '') : '本月沒有審核紀錄'}</small>
          </div>
        </div>`;
    return trainingGrid(pf, s.key, `
      <div class="apt-train-page">
        <h4 class="apt-train-title">${esc(s.label)}　教育訓練<button type="button" class="apt-fold-btn apt-train-close" data-train-close title="收起這門課">收起 ▴</button></h4>
        ${status}
        <h5 class="apt-sec-title">教材</h5>
        ${trainingMaterial(s.key)}
      </div>`);
  }

  function profileCompass(ctx) {
    if (!window.GrowthCompass) return '<p class="apt-empty">成長羅盤載入失敗，請重新整理頁面</p>';
    return `<div id="apt-compass-root" data-name="${esc(ctx.pf.name)}" data-year="${ctx.range.year}" data-month="${ctx.range.month}"></div>`;
  }

  function renderPerson() {
    const r = state.result;
    const trainOnly = isTrainingOnlyViewer(r);
    if (state.person && !canSee(state.person)) state.person = '';
    if (!state.person && (trainOnly || r.people.some((p) => p.name === myName()))) state.person = myName();
    const trainOpt = trainOnly
      ? `<optgroup label="教育訓練"><option value="${esc(myName())}"${state.person === myName() ? ' selected' : ''}>${esc(myName())}（行政教育訓練）</option></optgroup>`
      : '';
    const opts = trainOpt + GROUPS.map((g) => {
      const list = r.people.filter((p) => p.group === g.key && canSee(p.name));
      if (!list.length) return '';
      return `<optgroup label="${g.key}">${list
        .map((p) => `<option value="${esc(p.name)}"${p.name === state.person ? ' selected' : ''}>${esc(p.name)}（${p.month.total}）</option>`)
        .join('')}</optgroup>`;
    }).join('');
    const p = r.people.find((x) => x.name === state.person);
    const me = myName();
    const meBtn = me && me !== state.person && r.people.some((x) => x.name === me) ? `<button type="button" class="apt-btn-lite" data-person="${esc(me)}">看我自己</button>` : '';
    let body = '<p class="apt-empty">請選擇人員</p>';
    if (!p && trainOnly && state.person === me) body = renderTrainingOnly(r);
    else if (p) {
      const range = state.meta.range;
      const dur = promoteAiRobot(Core.durationReport(state.auditRows, { start: range.start, end: range.end, staff: state.sb?.staff || [] }));
      const today = Core.isoDate(new Date());
      const pf = Core.personProfile(r, dur, {
        name: p.name,
        staff: state.sb?.staff || [],
        checks: state.sb?.checks || [],
        incidents: state.sb?.incidents || [],
        weeks: Core.weeksOf(range).filter((w) => w.start <= today)
      });
      if (state.personView === 'compass') state.personView = 'overall';
      const view = state.personView;
      if (['points', 'review', 'conduct', 'overall'].includes(view) && state.year?.key !== `${range.year}-${range.month}`) loadYear();
      const ctx = { p, pf, dur, range, days: dayList(), year: yearRows(p.name) };
      const views = { points: profilePoints, review: profileReview, conduct: profileConduct, overall: profileOverall, training: profileTraining };
      const inner = (views[view] || profileHome)(ctx);
      body = `<div class="apt-profile">
          ${profileHeader(pf)}
          ${view === 'home' ? '' : focusNav(pf, view)}
          ${view !== 'home' && state.year?.loading ? yearStatus() : ''}
          ${inner}
        </div>`;
    }
    return `<div class="apt-sub-bar"><label>人員 <select id="apt-person"><option value="">請選擇</option>${opts}</select></label>${meBtn}</div>${body}`;
  }

  function prevRange(range) {
    let { year, month } = range;
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    return Core.perfMonthRange(year, month);
  }

  /** 預估獎金要看上個業績月是否達 250 點；只有本月有人達 250 點時才去抓上個月 */
  async function loadPrev(range) {
    const key = `${range.year}-${range.month}`;
    if (state.prev?.key === key) return;
    state.prev = { key, loading: true };
    const pr = prevRange(range);
    try {
      const [audit, expenses, term, renew, dis, sb, lvrBf] = await Promise.all([
        fetchWorker('/admin-points/audit-log', '上月審核時間紀錄', pr, false),
        fetchWorker('/admin-points/expenses', '上月補助審核', pr, false),
        fetchTerminations(pr, false),
        fetchRenewals(pr, false),
        fetchDisableCredits(pr, false),
        fetchSupabaseRaw(pr),
        fetchLvrBackfill(pr)
      ]);
      // 與 Worker 每月 29 日自動月結同一個純函式；extraExcluded 帶入先前各月累積的駐府人員（與原本 auditRowsOf 用的集合相同）
      // T-259：renewEarly（M+1、M+2 續約＋判斷需要的審核紀錄）；起始月以前 fetchRenewEarly 回 null＝舊行為
      const renewEarly = await fetchRenewEarly(pr, renew, audit);
      const { result: res, excluded } = Core.computeMonthFromPayloads({
        range: pr,
        audit,
        expenses,
        term,
        renew,
        dis,
        sb,
        lvr: lvrBf,
        extraExcluded: excludedStaff,
        ...(renewEarly ? { renewEarly } : {})
      });
      excluded.forEach((n) => excludedStaff.add(n));
      state.prev = { key, totals: new Map(res.people.map((p) => [p.name, p.month.total])) };
    } catch (err) {
      state.prev = { key, error: String(err.message || err) };
    }
    if (isWeeklyTab()) render();
  }

  /** 組長週月報、區主管週月報共用同一批資料（上月點數、KPI、應繳件數） */
  function isWeeklyTab() {
    return state.tab === 'weekly' || state.tab === 'area';
  }

  function money(n) {
    return n ? n.toLocaleString('en-US') : '0';
  }

  /** 週報共用：所選週、本週報表列（filter 傳給 weeklyReport 的 leader／names），需要時去抓上月點數 */
  function weeklyData(filter) {
    const range = state.meta.range;
    const sb = state.sb || {};
    const weeks = Core.weeksOf(range);
    const week = weeks.find((w) => w.start === state.week) || weeks[0];
    const prevKey = `${range.year}-${range.month}`;
    const pr = prevRange(range);
    const prevTotals = Core.beforeFirstPerf(pr.year, pr.month)
      ? new Map()
      : state.prev?.key === prevKey
        ? state.prev.totals || null
        : null;
    const rep = Core.weeklyReport(state.result, {
      staff: sb.staff || [],
      checks: sb.checks || [],
      incidents: sb.incidents || [],
      week,
      perf: range,
      prevTotals,
      ...filter
    });
    if (rep.rows.some((r) => r.bonusPending) && state.prev?.key !== prevKey) loadPrev(range);
    const prevErr = state.prev?.key === prevKey && state.prev.error;
    return { range, sb, week, rep, prevErr };
  }

  function bonusCellOf(prevErr) {
    return (r) => {
      if (r.bonusPending) return prevErr ? '<span title="上月點數讀取失敗，未套用八折判斷">?</span>' : '計算中…';
      return `<button type="button" class="apt-bonus-btn" data-bonus-person="${esc(r.name)}" title="看獎金明細">${money(r.bonus)}</button>`;
    };
  }

  function closeBonusDetail() {
    const mask = document.getElementById('apt-bonus-mask');
    const back = mask && mask.__aptBonusBack;
    mask?.remove();
    document.removeEventListener('keydown', onBonusDetailKey);
    if (back && document.contains(back)) back.focus();
  }

  function onBonusDetailKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeBonusDetail();
    }
  }

  function weeklyRowsForBonus() {
    if (state.tab === 'area') return weeklyData({ names: areaStaffNames() }).rep.rows;
    return weeklyData({ leader: state.leader }).rep.rows;
  }

  function openBonusDetail(name, fromEl) {
    const row = weeklyRowsForBonus().find((r) => r.name === name);
    if (!row || row.bonusPending) return;
    const info = row.bonusBreakdown;
    if (!info) return;
    const sum = (info.items || []).reduce((s, it) => s + (Number(it.amount) || 0), 0);
    const mismatch = sum !== row.bonus || info.total !== row.bonus;
    const range = state.meta?.range;
    const monthLabel = range?.month ? `${range.month} 月業績` : '';
    const meta = [
      monthLabel,
      `月累積 ${row.points} 點`,
      row.stageLabel || '',
      row.project ? `專案任務：${row.project}` : '沒有專案任務'
    ].filter(Boolean).join(' · ');
    closeBonusDetail();
    const mask = document.createElement('div');
    mask.id = 'apt-bonus-mask';
    mask.className = 'apt-op-mask';
    mask.__aptBonusBack = fromEl || null;
    mask.innerHTML = `<div class="apt-op-modal apt-bonus-modal" role="dialog" aria-modal="true" aria-labelledby="apt-bonus-title">
        <header class="apt-op-head"><b id="apt-bonus-title">${esc(row.name)} 的預估個人獎金明細</b><button type="button" class="apt-op-x" data-bonus-close aria-label="關閉">✕</button></header>
        <p class="apt-op-tip">${esc(meta)}</p>
        <div class="apt-table-wrap"><table class="apt-table apt-bonus-table">
          <thead><tr><th>項目</th><th>計算依據</th><th class="num">金額</th></tr></thead>
          <tbody>${(info.items || []).map((it) => `<tr${it.amount < 0 ? ' class="apt-bonus-cut"' : it.amount === 0 ? ' class="apt-bonus-zero"' : ''}>
              <td>${esc(it.name)}</td>
              <td>${esc(it.basis)}</td>
              <td class="num">${money(it.amount)}</td>
            </tr>`).join('')}</tbody>
          <tfoot><tr>
            <th colspan="2">合計（與表上預估個人獎金相同）</th>
            <th class="num">${money(info.total)}</th>
          </tr></tfoot>
        </table></div>
        ${mismatch ? '<p class="apt-op-tip"><b>明細加總與表上金額不一致，請回報。</b></p>' : ''}
      </div>`;
    document.body.appendChild(mask);
    document.addEventListener('keydown', onBonusDetailKey);
    mask.addEventListener('click', (e) => {
      if (e.target === mask || e.target.closest('[data-bonus-close]')) closeBonusDetail();
    });
    mask.querySelector('[data-bonus-close]')?.focus();
  }

  const blockZone = (kind, html) => `<section class="apt-block apt-block--${kind}">${html}</section>`;

  const WEEKLY_NOTE = () =>
    `點欄位標題就用那一欄排序，再點一次反過來；# 是目前排序的名次（同值同名次）。本週點數、審件抽查／正確／良率、客訴件數依所選週（週一～週日）加總；月累積點數、月度級距、預估個人獎金、本月懲處依業績月。不含工讀生。到職未滿一個月（以週結束日判斷）為「新人首月排除」，不發獎金。預估獎金：達 ${Core.STAGE_1} 點 2,000、達 ${Core.STAGE_2} 點 5,000；達 ${Core.STAGE_1} 點另加專案任務（清冊＋公會對接 3,000、實價登錄 2,000且當月實登點數達 ${Core.BONUS_LVR_MIN_POINTS || 50} 點）；上個業績月未達 ${Core.STAGE_1} 點時，基本＋專案全部打八折（新人首月未達標，次月不打折）。點「預估個人獎金」可看各項明細。審件良率顏色：90% 以上綠、60%～未滿 90% 黃、未滿 60% 紅（同主管簡報）。`;

  /** 組員點數表欄位（組長週月報、區主管週月報共用） */
  function staffCols(prevErr) {
    const bonusCell = bonusCellOf(prevErr);
    const penaltyLevel = { 無: 0, 小過: 1, 大過: 2 };
    return [
      { key: 'name', label: '姓名', dir: 1, value: (r) => r.name, cell: (r) => `<td><button type="button" class="apt-name" data-person="${esc(r.name)}">${esc(r.name)}</button></td>` },
      { key: 'region', label: '部別', dir: 1, value: (r) => (r.region ? Core.regionRank(r.region) : null), cell: (r) => `<td>${esc(r.region)}</td>` },
      { key: 'office', label: '營業處', dir: 1, value: (r) => r.office || null, cell: (r) => `<td>${esc(r.office)}</td>` },
      { key: 'hire', label: '報到年月', dir: 1, value: (r) => r.hire || null, cell: (r) => `<td>${esc(r.hire)}</td>` },
      {
        key: 'project',
        label: '專案任務',
        dir: 1,
        value: (r) => r.project || null,
        cell: (r) => {
          const cur = r.project || '';
          const selected = Core.parseProjects(cur);
          const chips = Core.projectChipsHtml(cur, esc);
          if (!Core.canEditProject(myName())) {
            return `<td class="apt-proj-cell">${chips || ''}</td>`;
          }
          const opts = [...new Set([...Core.PROJECT_TASKS, ...selected])];
          return `<td class="apt-proj-cell"><details class="apt-proj-multi" data-staff-project="${esc(r.name)}">
              <summary class="apt-proj-multi-sum" title="可複選；勾選後即儲存（僅黃怡婷、邱奕棋、簡為倢可改）">${chips || '<span class="apt-proj-empty">選任務</span>'}</summary>
              <div class="apt-proj-multi-panel" role="group" aria-label="${esc(r.name)} 專案任務（可複選）">
                ${opts.map((p) => {
                  const tone = Core.projectTone(p);
                  return `<label class="apt-proj-opt"><input type="checkbox" value="${esc(p)}"${selected.includes(p) ? ' checked' : ''}> <span class="apt-proj${tone ? ` apt-proj--${tone}` : ''}">${esc(p)}</span></label>`;
                }).join('')}
                <button type="button" class="apt-btn-lite apt-proj-clear" data-proj-clear>清除全部</button>
              </div>
            </details></td>`;
        }
      },
      { key: 'weekPoints', label: '本週點數', num: true, dir: -1, value: (r) => r.weekPoints, cell: (r) => `<td class="num">${r.weekPoints}</td>` },
      { key: 'points', label: '月累積點數', num: true, dir: -1, value: (r) => r.points, cell: (r) => `<td class="num apt-total">${r.points}</td>` },
      { key: 'stage', label: '月度級距', dir: -1, value: (r) => r.stage, cell: (r) => `<td><span class="apt-level apt-level--${r.stage}">${r.stageLabel}</span></td>` },
      { key: 'toNext', label: '距下一級', num: true, dir: 1, value: (r) => r.toNext, cell: (r) => `<td class="num">${r.toNext}</td>` },
      { key: 'bonus', label: '預估個人獎金', num: true, dir: -1, value: (r) => (r.bonusPending ? null : r.bonus), cell: (r) => `<td class="num">${bonusCell(r)}</td>` },
      { key: 'checked', label: '審件抽查', num: true, dir: -1, value: (r) => r.checked, cell: (r) => `<td class="num">${r.checked}</td>` },
      { key: 'correct', label: '審件正確', num: true, dir: -1, value: (r) => r.correct, cell: (r) => `<td class="num">${r.correct}</td>` },
      {
        key: 'rate',
        label: '審件良率',
        num: true,
        dir: -1,
        value: (r) => (r.rate == null ? null : r.rate * 1000),
        cell: (r) => `<td class="num">${rateChip(r.rate) || NIL}</td>`
      },
      { key: 'complaints', label: '客訴件數', num: true, dir: 1, value: (r) => r.complaints, cell: (r) => `<td class="num">${r.complaints}</td>` },
      {
        key: 'penalty',
        label: '本月懲處',
        dir: 1,
        value: (r) => penaltyLevel[r.penalty] ?? 0,
        cell: (r) => `<td>${r.penalty === '無' ? '無' : `<b class="apt-bad">${r.penalty}</b>`}</td>`
      },
      { key: 'eligible', label: '考核資格', dir: 1, value: (r) => r.eligibleLabel, cell: (r) => `<td>${r.eligibleLabel}</td>` }
    ];
  }

  function staffTable(table, cols, list) {
    const { sorted, ranks } = sortedRows(table, cols, list);
    const rows = sorted
      .map(
        (r, i) => `<tr class="${r.eligible ? '' : 'apt-row-muted'}">
          <td class="apt-rank">${ranks[i]}</td>
          ${cols.map((c) => c.cell(r)).join('')}
        </tr>`
      )
      .join('');
    return `<div class="apt-table-wrap"><table class="apt-table">
        <thead><tr><th>#</th>${sortHead(table, cols)}</tr></thead>
        <tbody>${rows || `<tr><td colspan="${cols.length + 1}" class="apt-empty">沒有符合的人員</td></tr>`}</tbody>
      </table></div>`;
  }

  function renderWeekly() {
    const { range, sb, week, rep, prevErr } = weeklyData({ leader: state.leader });
    const leaders = leaderOrder(sb.staff);
    const scopes = new Map(Core.leaderScopes(sb.staff || []).map((x) => [x.leader, x]));
    const areaText = (l) => scopes.get(l)?.areas.join('・') || '';
    const leaderOpts = ['', ...leaders]
      .map((l) => `<option value="${esc(l)}"${l === state.leader ? ' selected' : ''}>${l ? `${esc(l)}${areaText(l) ? `（${esc(areaText(l))}）` : ''}` : '全部組長'}</option>`)
      .join('');
    const s = rep.summary;
    const zone = blockZone;
    const leaseScope = state.leader ? scopes.get(state.leader) || { leader: state.leader, areas: [] } : null;
    const cols = staffCols(prevErr);
    return `<div class="apt-sub-bar">
        <label class="${state.leader ? 'apt-leader-picked' : ''}">組長 <select id="apt-leader">${leaderOpts}</select></label>
        <span class="apt-sub-note">本週總點數 <b>${s.weekPoints}</b> · 本週登錄人數 <b>${s.active}</b> · 本週審件良率 ${rateChip(s.rate) || '<b>-</b>'} · 本週客訴件數 <b>${s.complaints}</b></span>
      </div>
      ${zone('leader', `<h4 class="apt-sec-title">${state.leader ? '組長與負責區域' : '各組長負責區域'}<small>${state.leader ? '按「看全部組長」回到全區' : '點一下只看該組'}</small></h4>
        ${leaderBanner(state.leader ? scopes.get(state.leader) || { leader: state.leader, members: rep.rows.length, regions: [], areas: [], cities: [] } : null, [...scopes.values()])}`)}
      ${zone('quality', leaderGauges(range, state.leader ? scopes.get(state.leader) || { leader: state.leader, areas: [] } : null))}
      ${state.leaseFolded
        ? leaseFoldedStrip(range, leaseScope)
        : leaseScope
          ? leasePair(range, leaseScope)
          : `<div class="apt-block-pair apt-block-pair--due-wide">${zone('lease', leaseSection(range, null))}${zone('due', leaseDueSection(range, null))}</div>`}
      ${zone('charts', leaderKpiSection(range, week, state.leader ? scopes.get(state.leader) || { leader: state.leader, cities: [] } : null))}
      <section class="apt-block apt-block--points">
      <h4 class="apt-sec-title">組員點數<small>本週點數、月累積與預估獎金</small></h4>
      ${staffTable('weekly', cols, rep.rows)}
      <p class="apt-sub-note">${WEEKLY_NOTE()}${prevErr ? `<br><span class="apt-bad">上月點數讀取失敗：${esc(prevErr)}</span>` : ''}</p>
      </section>
      ${guideBoardSection(state.leader ? `${state.leader} 組` : '全部組別')}`;
  }

  function scrollerOf(el) {
    for (let p = el?.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    }
    return document.scrollingElement || document.documentElement;
  }

  /** 點地區／營業處卡片：被點的卡片留在原位，明細從卡片下方展開、把後面的卡片往下推；收起時反過來 */
  function toggleLeaseRegion(key) {
    const closing = state.leaseRegion === key;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tileOf = () =>
      [...$('apt-body').querySelectorAll('.apt-lease-rg [data-lease-region]')].find((b) => b.dataset.leaseRegion === key)?.closest('.apt-lease-rg');
    const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
    const swap = () => {
      const before = tileOf()?.getBoundingClientRect().top;
      state.leaseRegion = closing ? '' : key;
      render();
      const tile = tileOf();
      if (!tile || before == null) return;
      const scroller = scrollerOf(tile);
      const want = before < 0 ? 88 : before;
      scroller.scrollTop += tile.getBoundingClientRect().top - want;
      const panel = closing ? null : $('apt-body').querySelector('.apt-lease-inline');
      if (!panel) return;
      if (!reduce) {
        panel.style.overflow = 'hidden';
        const anim = panel.animate([{ height: '0px', opacity: 0 }, { height: `${panel.offsetHeight}px`, opacity: 1 }], { duration: 300, easing: ease });
        const done = () => {
          if (anim.playState !== 'finished') anim.cancel();
          panel.style.overflow = '';
        };
        anim.finished.then(done, done);
        setTimeout(done, 450);
      }
      if (tile.getBoundingClientRect().bottom > window.innerHeight - 160) {
        scroller.scrollBy({ top: tile.getBoundingClientRect().top - 88, behavior: reduce ? 'auto' : 'smooth' });
      }
    };
    const old = $('apt-body').querySelector('.apt-lease-inline');
    const tileTop = tileOf()?.getBoundingClientRect().top ?? -1;
    if (closing && old && !reduce && tileTop >= 0) {
      old.style.overflow = 'hidden';
      let swapped = false;
      const once = () => {
        if (!swapped) (swapped = true), swap();
      };
      old.animate([{ height: `${old.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }).finished.then(once, once);
      setTimeout(once, 320);
    } else swap();
  }

  /** 應繳件數左＋清冊進度右；點開地區／營業處明細時改上下排，明細才有整排寬 */
  function leasePair(range, scope) {
    const stack = state.leaseRegion ? ' apt-block-pair--stack' : '';
    return `<div class="apt-block-pair${stack}">${blockZone('lease', leaseSection(range, scope))}${blockZone('due', rosterProgressSection(range, scope))}</div>`;
  }

  /* ---------- 區主管週月報：同組長週月報，範圍改成區主管轄下的營業處（依人力明細行政的營業處） ---------- */

  /** 給共用區塊（品質良率、應繳件數、KPI）用的範圍：KPI 地區直接指定，人員用名單 */
  function areaScope(a) {
    return { leader: a.manager, label: `${a.area}（${a.manager}）`, short: a.area, areas: [], kpiRegions: a.regions, names: a.names, cities: a.cities, members: a.members, offices: areaOffices(a) };
  }

  /** 區主管轄下的營業處：同應繳件數，這個月有應繳案件的代管營業處；應繳案件還沒讀到先用媒合管理的處別清單，再沒有用人力明細（一人兼兩處的拆開） */
  function areaOffices(a, range) {
    const lz = state.lease;
    if (range && lz && !lz.loading && !lz.error && lz.key === `${range.year}-${range.month}` && lz.rows.some((r) => r.office)) {
      const m = leaseMonth(range);
      const rows = lz.rows.filter((r) => r.leaseStart >= m.start && r.leaseStart <= m.end && a.regions.includes(r.region));
      return [...new Set(areaOwnRows(rows, a.manager).map((r) => leaseOfficeKey(r, a.manager)))].sort((x, y) => leaseOfficeRank(x) - leaseOfficeRank(y));
    }
    const opts = lz?.offices || [];
    const list = opts.length ? opts.map(Core.officeName) : a.offices.flatMap((o) => o.split('・'));
    return [...new Set(list)].filter((o) => o && Core.officeArea(o)?.manager === a.manager).sort((x, y) => Core.officeRank(x) - Core.officeRank(y));
  }

  function scopeRegions(scope) {
    return scope.kpiRegions || Core.kpiRegionsOfAreas(scope.areas);
  }

  function scopeLabel(scope) {
    return scope.label || (scope.areas || []).join('・') || `${scope.leader} 組`;
  }

  function currentArea(all) {
    const cur = all.find((a) => a.manager === state.area) || null;
    if (!cur) state.area = '';
    return cur;
  }

  /** 目前區主管範圍內的行政（全部區主管＝四區合計，營業處對不到區的不算） */
  function areaStaffNames() {
    const all = Core.areaScopes(state.sb?.staff || []);
    const cur = currentArea(all);
    return new Set(cur ? cur.names : all.flatMap((a) => a.names));
  }

  /** 營業處依區主管分組（應繳件數右邊的繳交日用） */
  function areaDueGroups() {
    const byArea = new Map();
    for (const m of Core.AREA_MANAGERS) byArea.set(m.area, [...new Set([...(byArea.get(m.area) || []), ...m.regions])]);
    return [...byArea].map(([area, list]) => ({ area, list }));
  }

  /** 區主管卡片：點卡片選該區（選中的放大、其他縮小），再點一次回到全部 */
  function areaBanner(cur, all, range) {
    const officeChips = (list) =>
      list.length ? `<span class="apt-area-offices">${list.map((o) => `<i>${esc(o)}</i>`).join('')}</span>` : '<span class="apt-area-offices"><em class="apt-area-none">這個月沒有應繳的營業處</em></span>';
    const cols = all.map((a) => (!cur ? 'minmax(0, 1fr)' : a === cur ? 'minmax(0, 3fr)' : 'minmax(0, 0.9fr)')).join(' ');
    return `<div class="apt-leader-list apt-area-cards${cur ? ' has-pick' : ''}" style="grid-template-columns:${cols}">
        ${all
          .map((a) => {
            const on = a === cur;
            const dim = cur && !on;
            const offices = areaOffices(a, range);
            return `<button type="button" class="apt-leader-chip apt-area-card apt-leader-chip--${AREA_TONE[a.area] || 'none'}${on ? ' is-picked' : dim ? ' is-dim' : ''}" data-pick-area="${on ? '' : esc(a.manager)}" aria-pressed="${on}" aria-label="${on ? '回到全部區主管' : `只看${esc(a.manager)}（${esc(a.area)}）`}">
              <span class="apt-area-top">
                <span class="apt-area-avatar" aria-hidden="true">${esc(a.manager.slice(0, 1))}</span>
                <span class="apt-area-id"><b>${esc(a.manager)}</b>${areaPills([a.area])}</span>
                <span class="apt-area-stat"><strong>${offices.length}</strong><small>代管營業處</small></span>
              </span>
              ${dim ? '' : officeChips(offices)}
              ${dim
                ? ''
                : `<span class="apt-area-foot">
                    <span class="apt-area-regions" title="KPI 地區：${a.regions.map(esc).join('・')}">📍 ${a.regions.map(esc).join('・') || '—'}</span>
                    ${on ? '<span class="apt-area-back">✕ 看全部</span>' : ''}
                  </span>`}
            </button>`;
          })
          .join('')}
      </div>`;
  }

  function renderArea() {
    const sb = state.sb || {};
    const all = Core.areaScopes(sb.staff || []);
    const cur = currentArea(all);
    const { range, week, rep, prevErr } = weeklyData({ names: areaStaffNames() });
    const offices = Core.officeReport(rep.rows);
    if (state.areaOffice && !offices.some((o) => o.office === state.areaOffice)) state.areaOffice = '';
    const scope = cur ? areaScope(cur) : null;
    const zone = blockZone;
    const s = rep.summary;
    const staffRows = state.areaOffice ? rep.rows.filter((r) => Core.officeName(r.office) === state.areaOffice) : rep.rows;
    const staffTitle = state.areaOffice || (cur ? `${cur.area}（${cur.manager}）` : '全部營業處');
    return `<div class="apt-sub-bar">
        <span class="apt-sub-note">${cur ? `<b>${esc(cur.manager)}（${esc(cur.area)}）</b> · ` : ''}本週總點數 <b>${s.weekPoints}</b> · 本週登錄人數 <b>${s.active}</b> · 營業處 <b>${offices.length}</b> 處 · 本週審件良率 ${rateChip(s.rate) || '<b>-</b>'} · 本週客訴件數 <b>${s.complaints}</b></span>
      </div>
      ${zone('leader', `<h4 class="apt-sec-title">各區主管負責營業處<small>${cur ? '再點一次選中的卡片回到全部區主管' : '點卡片只看該區'}</small></h4>
        ${areaBanner(cur, all, range)}`)}
      ${zone('quality', leaderGauges(range, scope))}
      ${state.leaseFolded
        ? leaseFoldedStrip(range, scope)
        : scope
          ? leasePair(range, scope)
          : `<div class="apt-block-pair apt-block-pair--due-wide">${zone('lease', leaseSection(range, null))}${zone('due', leaseDueSection(range, null, areaDueGroups()))}</div>`}
      ${zone('charts', leaderKpiSection(range, week, scope))}
      <section class="apt-block apt-block--points">
      <h4 class="apt-sec-title">${esc(staffTitle)}｜行政點數<small>本週點數、月累積與預估獎金</small></h4>
      ${offices.length > 1 ? `<div class="apt-office-filter" role="group" aria-label="只看某一處的行政">
        <button type="button" class="apt-office-pill${state.areaOffice ? '' : ' is-on'}" data-pick-office="" aria-pressed="${!state.areaOffice}">全部營業處</button>
        ${offices.map((o) => `<button type="button" class="apt-office-pill${o.office === state.areaOffice ? ' is-on' : ''}" data-pick-office="${esc(o.office)}" aria-pressed="${o.office === state.areaOffice}">${esc(o.office)}<small>${o.members} 人</small></button>`).join('')}
      </div>` : ''}
      ${staffTable('areaStaff', staffCols(prevErr), staffRows)}
      <p class="apt-sub-note">${WEEKLY_NOTE()}${prevErr ? `<br><span class="apt-bad">上月點數讀取失敗：${esc(prevErr)}</span>` : ''}</p>
      </section>
      ${guideBoardSection(cur ? `${cur.area}（${cur.manager}）` : '全部營業處')}`;
  }

  /** 審件良率色塊：門檻同主管簡報（90% 以上綠、60% 以上黃、其餘紅） */
  function rateChip(rate) {
    if (rate == null) return '';
    const tone = rate >= 0.9 ? 'g' : rate >= 0.6 ? 'y' : 'r';
    return `<span class="apt-rate apt-rate--${tone}">${(rate * 100).toFixed(1)}%</span>`;
  }

  /* ---------- 組長週報：負責地區的承接率與清冊／審件作業良率（同「各地區KPI指標」） ---------- */

  /** 清冊／審件良率依公會期數，採上個月（同主管簡報月報） */
  function prevGuild(range) {
    const year = range.month === 1 ? range.year - 1 : range.year;
    const month = range.month === 1 ? 12 : range.month - 1;
    return { year: year - 1911, month, guild: `${year - 1911}/${String(month).padStart(2, '0')}` };
  }

  async function fetchKpiPart(m, part, refresh) {
    let res;
    try {
      const q = `year=${m.year}&month=${m.month}&part=${part}${refresh ? '&refresh=1' : ''}`;
      res = await fetch(`${RPA_BASE}/admin-points/kpi?${q}`, {
        headers: { 'X-Skyfun-Session': token() }
      });
    } catch {
      throw new Error('連不到星鴻資料服務（Worker）');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `表單04／09、媒合管理讀取失敗（HTTP ${res.status}）`);
    return data;
  }

  /* v3-all3：良率改回四＋四一＋五期加總，作廢五期-only 本機快取 */
  const ROSTER_SNAP_LS = 'apt-roster-snap-v3-all3';
  const ROSTER_SNAP_LITE_LS = 'apt-roster-snap-lite-v3-all3';

  /* 本機暫存：先顯示、同時背景重抓（每次開頁都會向伺服器確認），最多留 1 小時；沒有存入時間的舊暫存一律作廢 */
  const ROSTER_SNAP_MAX_AGE_MS = 3600 * 1000;

  /** 清冊快照還沒抓齊（補齊中／暫停／某地區有審件卻 0 件清冊）就不寫進本機暫存 */
  function rosterSnapIncomplete(snap) {
    if (!snap?.ok || snap.missing || snap.building || snap.partial || snap.enriching) return true;
    if (snap.status === 'paused' || snap.status === 'running') return true;
    const reg = snap.totals?.region || {};
    for (const r of snap.cases?.rows || []) {
      const region = Array.isArray(r) ? r[0] : '';
      if (region && Number(r[2]) > 0 && !(Number(reg[region]?.total) > 0)) return true;
    }
    return false;
  }

  function rosterLocalFresh(raw) {
    const age = Date.now() - Number(raw?.savedAt || 0);
    return Number(raw?.savedAt) > 0 && age >= -60000 && age <= ROSTER_SNAP_MAX_AGE_MS;
  }

  function dropRosterLocal(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }

  /** 判斷伺服器資料和畫面上的是否不同（不同才重畫） */
  function rosterSnapSig(snap) {
    if (!snap) return '';
    return JSON.stringify([snap.builtAt || '', snap.updatedAt || '', snap.casesUpdatedAt || '', !!snap.partial, !!snap.enriching, snap.totals || null]);
  }

  function readRosterSnapLocal(period) {
    const key = `${ROSTER_SNAP_LS}:${period}`;
    try {
      const raw = JSON.parse(localStorage.getItem(key) || 'null');
      if (!raw) return null;
      if (!raw.builtAt || !raw.ok || !rosterLocalFresh(raw) || rosterSnapIncomplete(raw)) {
        dropRosterLocal(key);
        return null;
      }
      return raw;
    } catch {
      return null;
    }
  }

  function writeRosterSnapLocal(period, snap) {
    const key = `${ROSTER_SNAP_LS}:${period}`;
    if (rosterSnapIncomplete(snap)) return dropRosterLocal(key);
    try {
      localStorage.setItem(key, JSON.stringify({ ...snap, cached: undefined, fromLocal: undefined, savedAt: Date.now() }));
    } catch {
      /* quota */
    }
  }

  function readRosterSnapLiteLocal(period) {
    const key = `${ROSTER_SNAP_LITE_LS}:${period}`;
    try {
      const raw = JSON.parse(localStorage.getItem(key) || 'null');
      if (!raw) return null;
      if (!raw.builtAt || !raw.ok || !raw.totals || !rosterLocalFresh(raw) || rosterSnapIncomplete(raw)) {
        dropRosterLocal(key);
        return null;
      }
      return raw;
    } catch {
      return null;
    }
  }

  function writeRosterSnapLiteLocal(period, snap) {
    const key = `${ROSTER_SNAP_LITE_LS}:${period}`;
    if (rosterSnapIncomplete(snap)) return dropRosterLocal(key);
    try {
      const lite = {
        savedAt: Date.now(),
        updatedAt: snap.updatedAt || '',
        status: snap.status || '',
        enriching: snap.enriching || undefined,
        ok: true,
        period: snap.period || period,
        year: snap.year,
        month: snap.month,
        builtAt: snap.builtAt,
        casesUpdatedAt: snap.casesUpdatedAt || '',
        partial: snap.partial || undefined,
        source: snap.source || null,
        totals: snap.totals || null,
        unresolved: snap.unresolved || null,
        cases: snap.cases
          ? {
              total: snap.cases.total || 0,
              contracts: snap.cases.contracts || 0,
              sameAddress: snap.cases.sameAddress || 0,
              rows: snap.cases.rows || [],
              fetchedAt: snap.cases.fetchedAt || ''
            }
          : null,
        lite: true
      };
      localStorage.setItem(key, JSON.stringify(lite));
    } catch {
      /* quota */
    }
  }

  async function fetchRosterSnapshot(g, { lite } = {}) {
    const period = g.guild || `${g.year}/${String(g.month).padStart(2, '0')}`;
    if (!lite && state.rosterSnap.has(period)) {
      const hit = state.rosterSnap.get(period);
      if (hit?.ok && hit.rows) return hit;
    }
    if (lite) {
      const liteLocal = readRosterSnapLiteLocal(period);
      if (liteLocal) {
        revalidateRosterSnapshot(g, period, true, liteLocal);
        return { ...liteLocal, cached: true, fromLocal: true };
      }
      const fullLocal = readRosterSnapLocal(period);
      if (fullLocal?.ok && fullLocal.totals) {
        writeRosterSnapLiteLocal(period, fullLocal);
        revalidateRosterSnapshot(g, period, true, fullLocal);
        return { ...fullLocal, rows: undefined, lite: true, cached: true, fromLocal: true };
      }
    } else {
      const local = readRosterSnapLocal(period);
      /* 補齊中的快照不要死抓本機舊檔，否則畫面會停在第一次寫入 */
      if (local?.ok && Array.isArray(local.rows) && !local.enriching && !local.partial) {
        state.rosterSnap.set(period, local);
        revalidateRosterSnapshot(g, period, false, local);
        return { ...local, cached: true, fromLocal: true };
      }
    }
    return fetchRosterSnapshotRemote(g, period, lite);
  }

  /** 向 Worker 抓清冊快照；抓齊的才寫本機暫存 */
  async function fetchRosterSnapshotRemote(g, period, lite) {
    let res;
    try {
      const q = `year=${g.year}&month=${g.month}${lite ? '&lite=1' : ''}`;
      res = await fetch(`${RPA_BASE}/admin-points/roster-snapshot?${q}`, {
        headers: { 'X-Skyfun-Session': token() },
        signal: AbortSignal.timeout(20000)
      });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new Error('清冊月結逾時，請稍後按重新抓取');
      throw new Error('連不到星鴻資料服務（Worker）');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `清冊快照讀取失敗（HTTP ${res.status}）`);
    if (data.ok && (data.rows || data.totals) && !data.missing && !data.building) {
      if (Array.isArray(data.rows)) {
        state.rosterSnap.set(period, data);
        writeRosterSnapLocal(period, data);
      }
      if (data.totals) writeRosterSnapLiteLocal(period, data);
    }
    return data;
  }

  /** 畫面先用本機暫存，背景向伺服器重抓一次（每次開頁每期一次）；有變就覆寫暫存並重畫 */
  function revalidateRosterSnapshot(g, period, lite, shown) {
    const key = `${period}|${lite ? 'lite' : 'full'}`;
    if (!state.rosterReval) state.rosterReval = new Set();
    if (state.rosterReval.has(key)) return;
    state.rosterReval.add(key);
    fetchRosterSnapshotRemote(g, period, lite)
      .then((data) => {
        if (!data?.ok || data.missing || data.building) return;
        if (rosterSnapSig(data) === rosterSnapSig(shown)) return;
        refreshRosterPeriodUi(period, lite ? null : data);
      })
      .catch((e) => console.warn('清冊背景更新', e));
  }

  /** 背景拿到新清冊後：只重算這一期的良率／營業處，舊畫面留著直到新資料算好 */
  function refreshRosterPeriodUi(period, fullSnap) {
    if (fullSnap) state.rosterSnap.set(period, fullSnap);
    else state.rosterSnap.delete(period);
    if (state.rosterOff.has(period)) {
      state.rosterOff.delete(period);
      loadRosterOffices(period, false);
    }
    if (state.guildSys.has(period)) {
      state.guildSys.delete(period);
      guildSysPeriod(period).then(guildRerender);
    }
    const lk = state.lkpi;
    if (lk?.guild === period) {
      const range = state.meta?.range;
      if (range && lk.key === `${range.year}-${range.month}`) {
        loadLeaderKpi(range).catch(() => {});
      } else {
        state.lkpi = null;
        if (isWeeklyTab() || state.tab === 'person') render();
      }
    }
  }

  async function rebuildRosterSnapshot(g) {
    let res;
    try {
      res = await fetch(`${RPA_BASE}/admin-points/roster-snapshot/rebuild`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Skyfun-Session': token() },
        body: JSON.stringify({ year: g.year, month: g.month })
      });
    } catch {
      throw new Error('連不到星鴻資料服務（Worker）');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `清冊快照重建失敗（HTTP ${res.status}）`);
    return data;
  }

  /** 把快照逐件資料套進已在畫面上的清冊營業處資料，不要刪掉重載（刪掉重載會整頁閃爍） */
  function applyRosterSnapshot(entry, snap) {
    entry.rows = (snap.rows || []).map(([form, region, company, per, no, reviewer, revTime, flag]) => ({
      form,
      region,
      company,
      period: per,
      no: String(no || '').trim()
    }));
    entry.rev = new Map();
    for (const [form, region, company, per, no, reviewer, revTime, flag] of snap.rows || []) {
      const key = String(no || '').trim();
      if (!key) continue;
      entry.rev.set(key, {
        auditor: reviewer || '',
        time: String(revTime || '').replace(/-/g, '/'),
        flag: flag || ''
      });
    }
    entry.detailBusy = false;
    entry.detailTodo = entry.rev.size;
    entry.snapBuiltAt = snap.updatedAt || snap.builtAt || '';
    const n = snap.unresolved?.noRev || 0;
    const p = snap.progress ? `${snap.progress.done || 0}/${snap.progress.total || '?'}` : '';
    if (snap.enriching || snap.partial) {
      entry.snapStatus = n
        ? `複審人加速補齊中${p ? ` ${p}` : ''}，尚有 ${n} 件未對到（開著此頁會加快）`
        : '清冊已載入；營業處歸戶補齊中';
      entry.snapPending = true;
    } else {
      entry.snapStatus = '';
      entry.snapPending = false;
    }
    entry.fromSnapshot = true;
  }

  /** 背景重抓清冊快照後就地更新，不拆掉每月趨勢區塊 */
  function softRefreshRoster(period) {
    const [year, month] = period.split('/').map(Number);
    const g = { year, month, guild: period };
    fetchRosterSnapshotRemote(g, period, false)
      .then((data) => {
        if (!data?.ok || !Array.isArray(data.rows) || data.missing || data.building) return;
        const prev = state.rosterSnap.get(period);
        if (prev && rosterSnapSig(data) === rosterSnapSig(prev)) return;
        state.rosterSnap.set(period, data);
        writeRosterSnapLocal(period, data);
        const entry = state.rosterOff.get(period);
        if (entry && !entry.busy) applyRosterSnapshot(entry, data);
        guildRerender();
      })
      .catch((e) => console.warn('清冊背景更新', e));
  }

  /** 開著報表時連打 step，把複審人補齊速度拉快（不必等 cron） */
  async function burstRosterSnapshotEnrich(g) {
    const period = g.guild || `${g.year}/${String(g.month).padStart(2, '0')}`;
    if (!state.rosterBurst) state.rosterBurst = new Set();
    if (!state.rosterBurstAt) state.rosterBurstAt = new Map();
    if (state.rosterBurst.has(period)) return;
    /* 同一期剛跑完又因 enriching 被重喚時先冷卻，避免整頁一直重畫 */
    const lastAt = state.rosterBurstAt.get(period) || 0;
    if (lastAt && Date.now() - lastAt < 60000) return;
    state.rosterBurst.add(period);
    try {
      for (let i = 0; i < 150; i++) {
        let res;
        try {
          res = await fetch(`${RPA_BASE}/admin-points/roster-snapshot/step`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Skyfun-Session': token() },
            body: JSON.stringify({ year: g.year, month: g.month, continue: true })
          });
        } catch {
          break;
        }
        const r = await res.json().catch(() => null);
        if (!res.ok || !r?.ok) break;
        if (r.done || r.skipped) break;
        if (r.phase && r.phase !== 'reviewers' && r.phase !== 'finalize') break;
        if (i % 4 === 3) softRefreshRoster(period);
        await new Promise((ok) => setTimeout(ok, 900));
      }
    } finally {
      state.rosterBurst.delete(period);
      state.rosterBurstAt.set(period, Date.now());
      softRefreshRoster(period);
    }
  }

  /** 公會期數對應西元起租月，抓起租案（審件良率認當月起租的已生效合約，含寄居蟹轉銜案） */
  async function fetchGuildLeaseRows(period, refresh) {
    const m = guildPeriodMonth(period);
    const lease = await fetchWorker('/admin-points/lease-starts', '起租案件', m, refresh);
    return Core.rowsFromPayload(lease);
  }

  function guildAuditOpts(period, leaseRows) {
    const rows = leaseRows || [];
    return { period, leaseRows: rows, leaseCodes: Core.leaseCodesForGuildAudit(rows, period) };
  }

  async function loadQualityViaSnapshot(g) {
    const [snap, op, leaseRows] = await Promise.all([
      fetchRosterSnapshot(g, { lite: true }),
      window.skyfunAuth.rpc('admin_points_kpi_opinions_view', { p_token: token(), p_guild_period: g.guild }),
      fetchGuildLeaseRows(g.guild).catch(() => [])
    ]);
    if (!op?.ok) throw new Error(op?.error || '公會意見讀取失敗');
    const auditOpts = guildAuditOpts(g.guild, leaseRows);
    /* 不走即時清冊：有合計就能算良率；複審人可背景補 */
    if (snap?.missing || (snap?.building && !snap?.totals)) {
      const status = snap.building
        ? `清冊月結建立中（${snap.phase || ''} ${snap.progress?.done || 0}/${snap.progress?.total || '?'}）`
        : '清冊月結尚未建立（背景每 5 分鐘推進）';
      const q = Core.kpiQualityFromSnapshot({ ok: true, totals: { all: { total: 0 }, region: {} }, cases: null }, op.opinions, null, auditOpts);
      q.snapStatus = status;
      q.snapPending = true;
      return q;
    }
    if (!snap?.totals && !snap?.rows) throw new Error('清冊快照格式錯誤');
    const q = Core.kpiQualityFromSnapshot(snap, op.opinions, null, auditOpts);
    if (snap.enriching || (snap.partial && snap.unresolved?.noRev)) {
      const n = snap.unresolved?.noRev || 0;
      const p = snap.progress ? `${snap.progress.done || 0}/${snap.progress.total || '?'}` : '';
      q.snapStatus = n
        ? `總件數已就緒；複審人加速補齊中${p ? `（${p}）` : ''}，剩 ${n} 件（開著此頁會加快）`
        : '總件數已就緒（營業處歸戶補齊中）';
      burstRosterSnapshotEnrich(g);
    } else if (snap.partial) {
      q.snapStatus = '快照部分完成';
    } else {
      q.snapStatus = snap.fromLocal ? '本機快取（月結）' : '';
    }
    return q;
  }

  async function loadLeaderKpi(range) {
    const key = `${range.year}-${range.month}`;
    const g = prevGuild(range);
    const lk = { key, busy: true, guild: g.guild, takeup: null, tenant: null, quality: null };
    state.lkpi = lk;
    const paint = () => {
      if (state.lkpi !== lk) return;
      if (state.tab === 'person' && state.trainNode) return;
      if (isWeeklyTab() || state.tab === 'person') render();
    };
    /* 良率不要等房客縣市；房客縣市要重抓整月審核紀錄，會把兩張公會圓環一直停在讀取中 */
    const qualityPromise = (
      USE_ROSTER_SNAPSHOT
        ? loadQualityViaSnapshot(g)
        : Promise.all([
            fetchKpiPart(g, 'roster04'),
            fetchKpiPart(g, 'roster09'),
            fetchKpiPart(g, 'cases'),
            window.skyfunAuth.rpc('admin_points_kpi_opinions_view', { p_token: token(), p_guild_period: g.guild }),
            fetchGuildLeaseRows(g.guild).catch(() => [])
          ]).then(([r04, r09, cases, op, leaseRows]) => {
            if (!op?.ok) throw new Error(op?.error || '公會意見讀取失敗');
            return Core.kpiQuality(r04, r09, cases, op.opinions, guildAuditOpts(g.guild, leaseRows));
          })
    ).catch((e) => ({ error: String(e.message || e) }));
    const tcPromise = fetchWorker('/admin-points/tenant-cities', '房客地區', range).catch((e) => ({ rows: [], pending: 0, error: e.message }));
    const quality = await qualityPromise;
    if (state.lkpi !== lk) return;
    lk.quality = quality;
    lk.busy = false;
    paint();
    const tc = await tcPromise;
    if (state.lkpi !== lk) return;
    lk.tenant = { pending: Number(tc.pending) || 0, error: tc.error || '' };
    lk.takeup = Core.takeupReport(state.auditRows, {
      start: range.start,
      end: range.end,
      staff: state.sb?.staff || [],
      expenses: state.expenseRows || [],
      tenantCities: new Map((tc.rows || []).map(([id, city]) => [String(id), city])),
      regionOf: Core.kpiRegionOfCity
    });
    paint();
  }

  /** scope：選了組長＝該組管理縣市對到的 KPI 地區（加小計）；全部組長＝全區＋12 區 */
  function leaderKpiSection(range, week, scope) {
    const key = `${range.year}-${range.month}`;
    if (state.lkpi?.key !== key) loadLeaderKpi(range).catch((e) => console.warn('組長週報 KPI', e));
    const lk = state.lkpi;
    const regions = scope ? scopeRegions(scope) : ['全區', ...Core.KPI_REGIONS];
    const title = `<h4 class="apt-sec-title">${scope ? esc(scopeLabel(scope)) : '各地區'}｜第一階段達成率・行政承接率・AI承接率・清冊／審件作業良率</h4>`;
    if (!regions.length) return `${title}<p class="apt-empty">這位組長的組員在人力明細沒有部別，對不到地區</p>`;
    const cols = scope && regions.length > 1 ? [...regions, '小計'] : regions;
    const partsOf = (g) => (g === '小計' ? regions : [g]);
    const short = (d) => d.slice(5).replace('-', '/');

    const stageEnd = week.end < range.end ? week.end : range.end;
    const areaNames = state.tab === 'area' ? areaStaffNames() : null;
    const stageStaff = (state.sb?.staff || []).filter((s) => !areaNames || areaNames.has(s.name));
    const stage = state.result ? Core.kpiStageReport(state.result, { staff: stageStaff, weeks: [{ start: range.start, end: stageEnd }] }) : null;
    const stageX = (g) => {
      if (!stage) return null;
      let hit = 0;
      let total = 0;
      for (const r of partsOf(g)) {
        const x = stage.get(r, 0);
        if (x) {
          hit += x.hit;
          total += x.total;
        }
      }
      return { rate: total ? hit / total : null, text: `達標${hit}／${total}人` };
    };

    const takeupX = (g, col) => {
      if (!lk?.takeup || col < 0) return null;
      let local = 0;
      let total = 0;
      for (const r of partsOf(g)) {
        const x = lk.takeup.get(r, 'total', col);
        if (x) {
          local += x.local;
          total += x.total;
        }
      }
      return { rate: total ? local / total : null, text: `行${local}／總${total}` };
    };
    /** T-258 AI承接率：同一批案件、同一個總件數，分子＝審核人為 AI Robot 的件數 */
    const aiTakeupX = (g, col) => {
      if (!lk?.takeup || col < 0) return null;
      let ai = 0;
      let total = 0;
      for (const r of partsOf(g)) {
        const x = lk.takeup.get(r, 'total', col);
        if (x) {
          ai += x.ai || 0;
          total += x.total;
        }
      }
      return { rate: total ? ai / total : null, text: `AI${ai}／總${total}` };
    };
    const qualityX = (kind, g) => {
      const q = lk?.quality;
      if (!q || q.error) return null;
      const x = partsOf(g).reduce((s, r) => ({ total: s.total + (q[kind][r]?.total || 0), err: s.err + (q[kind][r]?.err || 0) }), { total: 0, err: 0 });
      return { rate: Core.kpiErrRate(x), text: `錯${x.err}／總${x.total}` };
    };
    const rows = [
      { label: '第一階段以上達成率', sub: `業績月累計到 ${short(stageEnd)}`, target: 0.8, get: stageX, empty: '無正職行政' },
      { label: '行政承接率', sub: '本業績月累計', target: 0.8, get: (g) => takeupX(g, 'all'), loading: !lk?.takeup },
      { label: 'AI承接率', sub: '本業績月累計', target: null, get: (g) => aiTakeupX(g, 'all'), loading: !lk?.takeup },
      { label: '清冊作業良率', sub: `公會期數 ${lk?.guild || prevGuild(range).guild}`, target: 0.9, get: (g) => qualityX('roster', g), loading: !lk?.quality },
      { label: '審件作業良率', sub: `公會期數 ${lk?.guild || prevGuild(range).guild}`, target: 0.9, get: (g) => qualityX('audit', g), loading: !lk?.quality }
    ];
    const cell = (row, g) => {
      if (row.loading) return '<td class="apt-kpi-cell apt-kpi--none">讀取中…</td>';
      const x = row.get(g);
      if (!x || x.rate == null) return `<td class="apt-kpi-cell apt-kpi--none">—<small>${row.label.includes('良率') && lk?.quality?.error ? '讀取失敗' : row.empty || '無件數'}</small></td>`;
      const tone = row.target == null ? 'n' : x.rate >= row.target ? 'g' : x.rate >= row.target - 0.1 ? 'y' : 'r';
      return `<td class="apt-kpi-cell apt-kpi--${tone}${g === '小計' ? ' apt-kpi-sum' : ''}"><b>${(x.rate * 100).toFixed(1)}%</b><small>${x.text}</small></td>`;
    };
    const notes = [];
    if (lk?.quality?.error) notes.push(`清冊／審件良率讀取失敗：${lk.quality.error}`);
    if (lk?.quality?.snapPending) notes.push(lk.quality.snapStatus || '清冊月結建立中');
    else if (lk?.quality?.snapStatus) notes.push(lk.quality.snapStatus);
    if (lk?.tenant?.error) notes.push(`房客地區暫時查不到（${lk.tenant.error}），房審只算在全區`);
    else if (lk?.tenant?.pending) notes.push(`還有 ${lk.tenant.pending} 位房客的地區在查詢中，稍後按「重新整理」會補上`);
    return `${title}
      <div class="apt-table-wrap"><table class="apt-table apt-kpi-table">
        <thead><tr><th>指標</th><th class="num">目標</th>${cols.map((g) => `<th class="apt-kpi-head">${esc(g)}</th>`).join('')}</tr></thead>
        <tbody>${rows
          .map((row) => `<tr><th class="apt-kpi-label">${row.label}<small>${esc(row.sub)}</small></th><td class="num">${row.target == null ? '—' : `${Math.round(row.target * 100)}%`}</td>${cols.map((g) => cell(row, g)).join('')}</tr>`)
          .join('')}</tbody>
      </table></div>
      <p class="apt-sub-note">和後台「各地區KPI指標」同一套算法，${areaNames ? '地區依區主管負責的北區／中區／南區／高雄列出' : '地區依組長負責的北／中／南區列出'}。第一階段以上達成率＝在職正職行政中，業績月第一天累計到本週日（或業績月最後一天）點數達 ${Core.STAGE_1} 點的人數 ÷ 人數（依人力明細部別分區${areaNames ? '，只算營業處的行政，不含租賃管理部' : ''}）。承接率＝行政審核件數 ÷ 總件數（案件依物件／合約縣市、房審依房客縣市分區）。AI承接率＝同一批案件中審核人為 AI Robot 的件數 ÷ 同一個總件數（與行政承接率同分母，依審核人姓名判斷，不看人力明細；未設目標，不標顏色）。清冊／審件作業良率＝（總件數 − 公會意見錯誤件數）÷ 總件數，依公會期數按月計算，採上個月（同主管簡報月報）；清冊／案件為四期＋增辦四期＋五期加總。顏色：達目標綠、差 10% 以內黃、其餘紅（AI承接率無目標，以灰色中性顯示）。${notes.length ? `<br><span class="apt-bad">${esc(notes.join('；'))}</span>` : ''}</p>`;
  }

  /* ---------- 品質儀表板：內部審件良率（本業績月抽查）、公會審件／清冊良率（公會意見，採上個月公會期數） ---------- */

  function internalQuality(names) {
    const only = names ? new Set(names) : null;
    let checked = 0;
    let correct = 0;
    for (const c of state.sb?.checks || []) {
      if (only && !only.has(c.name)) continue;
      checked += Number(c.checked) || 0;
      correct += Number(c.correct) || 0;
    }
    return { rate: checked ? correct / checked : null, checked, correct };
  }

  /** 本業績月抽查案件（不含跨月；與上方業績月選擇器同一區間） */
  function monthSpotChecks(names) {
    const only = names ? new Set(names) : null;
    return (state.sb?.checks || [])
      .filter((c) => c && c.spotKey && (!only || only.has(c.name)))
      .slice()
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant')));
  }

  function internalSpotDetail(names) {
    if (!state.spotQualityOpen) return '';
    const list = monthSpotChecks(names);
    const fail = list.filter((c) => !(c.correct > 0)).length;
    const range = state.meta?.range;
    const period = range
      ? `${range.year - 1911}/${String(range.month).padStart(2, '0')}（${String(range.start || '').slice(5)}～${String(range.end || '').slice(5)}）`
      : state.monthKey || '';
    const rows = list
      .map((c) => {
        const pass = c.correct > 0;
        const note = String(c.note || '').replace(/^小組長抽查｜/, '');
        return `<tr class="${pass ? '' : 'is-err'}">
          <td>${esc(c.date)}</td>
          <td>${esc(c.name)}</td>
          <td>${esc(c.spotNode || '')}</td>
          <td>${esc(note)}</td>
          <td>${pass ? '✅ 通過' : '❌ 未通過'}</td>
          <td>${esc(c.createdBy || '')}</td>
        </tr>`;
      })
      .join('');
    return `<div class="apt-spot-qdetail" data-internal-spot-detail>
      <div class="apt-spot-qdetail-head">
        <strong>本業績月抽查案件</strong>
        <span>共 ${list.length} 件 · 未通過 ${fail} 件 · ${esc(period)}</span>
        <button type="button" class="apt-btn-lite" data-internal-spot-close>收起</button>
      </div>
      <div class="apt-table-wrap"><table class="apt-table apt-spot-table">
        <thead><tr><th>案件日期</th><th>姓名</th><th>節點</th><th>內容</th><th>結果</th><th>登錄人</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" class="apt-empty">本業績月還沒有抽查紀錄</td></tr>'}</tbody>
      </table></div>
    </div>`;
  }

  function guildQuality(lk, kind, regions) {
    const q = lk?.quality;
    if (!q || q.error) return null;
    const x = regions.reduce((s, r) => ({ total: s.total + (q[kind][r]?.total || 0), err: s.err + (q[kind][r]?.err || 0) }), { total: 0, err: 0 });
    return { rate: Core.kpiErrRate(x), ...x };
  }

  /** 90% 以上綠、80% 以上黃、其餘紅 */
  const gaugeColor = (rate) => (rate == null ? C_ALL : rate >= 0.9 ? '#16a34a' : rate >= 0.8 ? '#f59e0b' : '#dc2626');

  /** o：{ names：內部良率的人員（null＝全部）, regions：公會良率的 KPI 地區, regionText, noCityBoard：每月趨勢不列各縣市／各營業處良率 } */
  function qualityGauges(range, o) {
    const CH = window.AdminPointsCharts;
    if (state.lkpi?.key !== `${range.year}-${range.month}`) loadLeaderKpi(range).catch((e) => console.warn('品質儀表板', e));
    const lk = state.lkpi;
    const guild = lk?.guild || prevGuild(range).guild;
    const pct = (rate) => (rate >= 1 ? '100%' : `${(rate * 100).toFixed(1)}%`);
    const card = (label, rate, meta, note, kind, spotOpen) => {
      const on = kind ? state.guildOpen?.kind === kind : !!spotOpen;
      const attrs = kind
        ? ` data-guild-kind="${kind}" role="button" tabindex="0" aria-expanded="${on ? 'true' : 'false'}" title="點一下看每月良率（本期 vs 同期）與缺失類別"`
        : spotOpen != null
          ? ` data-internal-spot="1" role="button" tabindex="0" aria-expanded="${on ? 'true' : 'false'}" title="點一下看本業績月抽查案件與明細"`
          : '';
      const pick = kind || spotOpen != null;
      return `<div class="apt-gauge${pick ? ' apt-gauge--pick' : ''}${on ? ' is-on' : ''}"${attrs}>
        <span class="apt-gauge-ring">${CH.donut({ value: rate == null ? null : rate * 100, text: rate == null ? '-' : pct(rate), sub: '目標 90%', color: gaugeColor(rate), marks: [90] })}</span>
        <span class="apt-gauge-text">
          <span class="apt-gauge-label">${label}</span>
          <span class="apt-gauge-meta">${meta}</span>
          <small>${note}</small>
          ${kind ? `<em class="apt-gauge-more">${on ? '▲ 收起每月趨勢' : '📈 點看每月趨勢・缺失類別'}</em>` : ''}
          ${spotOpen != null ? `<em class="apt-gauge-more">${on ? '▲ 收起抽查案件' : '📋 點看本業績月抽查案件・明細'}</em>` : ''}
        </span>
      </div>`;
    };
    const inQ = internalQuality(o.names);
    const guildCard = (label, kind) => {
      const note = `公會期數 ${esc(guild)}${o.regionText ? ` · ${esc(o.regionText)}` : ''}`;
      if (!o.regions.length) return card(label, null, '人力明細沒有部別，對不到地區', note, kind);
      if (!lk?.quality) return card(label, null, '讀取中…', note, kind);
      if (lk.quality.error) return card(label, null, `<span class="apt-bad">讀取失敗：${esc(lk.quality.error)}</span>`, note, kind);
      if (lk.quality.snapPending) return card(label, null, esc(lk.quality.snapStatus || '清冊月結建立中'), note, kind);
      const x = guildQuality(lk, kind, o.regions);
      const noRoster = kind === 'roster' && !x.total && x.err ? `清冊未進來（已有公會意見 ${x.err} 件）` : '';
      return card(label, x.rate, x.total ? `錯 <b>${x.err}</b> 件／總 <b>${x.total}</b> 件` : noRoster || '這期沒有件數', note, kind);
    };
    return `<div class="apt-gauges">
        ${card('內部審件良率', inQ.rate, inQ.checked ? `抽查 <b>${inQ.checked}</b> 件・正確 <b>${inQ.correct}</b> 件` : '本業績月還沒有抽查', '本業績月・組長抽查', null, state.spotQualityOpen)}
        ${guildCard('公會審件良率', 'audit')}
        ${guildCard('公會清冊良率', 'roster')}
      </div>
      ${internalSpotDetail(o.names)}
      ${guildDetail(range, o)}`;
  }

  /* ---------- 公會審件／清冊良率：年度每月（本期 vs 同期）＋缺失類別 ---------- */

  /** 公會意見從這一期開始有逐筆資料；更早的月份只能用後台匯入的公會月報 */
  const GUILD_SYS_START = '115/09';
  const GUILD_KIND = {
    audit: { label: '公會審件良率', op: 'case', short: '審件', errText: '退件', goal: 0.9 },
    roster: { label: '公會清冊良率', op: 'roster', short: '清冊', errText: '下意見', goal: 0.95 }
  };
  const guildPeriodOf = (year, month) => `${year}/${String(month).padStart(2, '0')}`;

  /** 系統算某公會期數的件數與意見（同組長週報），快取在 state.guildSys */
  function guildSysPeriod(period) {
    const hit = state.guildSys.get(period);
    if (hit) return hit.promise;
    const [year, month] = period.split('/').map(Number);
    const g = { year, month, guild: period };
    const entry = { data: null, promise: null };
    entry.promise = (USE_ROSTER_SNAPSHOT
      ? loadQualityViaSnapshot(g)
      : Promise.all([
          fetchKpiPart(g, 'roster04'),
          fetchKpiPart(g, 'roster09'),
          fetchKpiPart(g, 'cases'),
          window.skyfunAuth.rpc('admin_points_kpi_opinions_view', { p_token: token(), p_guild_period: period }),
          fetchGuildLeaseRows(period).catch(() => [])
        ]).then(([r04, r09, cases, op, leaseRows]) => {
          if (!op?.ok) throw new Error(op?.error || '公會意見讀取失敗');
          return Core.kpiQuality(r04, r09, cases, op.opinions, guildAuditOpts(period, leaseRows));
        })
    )
      .catch((e) => ({ error: String(e.message || e) }))
      .then((d) => {
        entry.data = d;
        if (d.error) state.guildSys.delete(period);
        return d;
      });
    state.guildSys.set(period, entry);
    return entry.promise;
  }

  async function loadGuildYear(range) {
    const cur = prevGuild(range);
    const gy = { key: cur.guild, cur, busy: true, rows: [], error: '', sysErr: '' };
    state.guildYear = gy;
    const lk = state.lkpi;
    if (lk?.guild === cur.guild && lk.quality && !lk.quality.error && !state.guildSys.has(cur.guild)) {
      state.guildSys.set(cur.guild, { data: lk.quality, promise: Promise.resolve(lk.quality) });
    }
    const periods = [];
    for (const y of [cur.year - 1, cur.year]) {
      for (let m = 1; m <= 12; m++) {
        const p = guildPeriodOf(y, m);
        if (p >= GUILD_SYS_START && p <= cur.guild) periods.push(p);
      }
    }
    const [res, ...sys] = await Promise.all([
      window.skyfunAuth
        .rpc('admin_points_guild_monthly_view', { p_token: token(), p_from: guildPeriodOf(cur.year - 1, 1), p_to: guildPeriodOf(cur.year, 12) })
        .catch((e) => ({ ok: false, error: String(e.message || e) })),
      ...periods.map(guildSysPeriod)
    ]);
    if (state.guildYear !== gy) return;
    gy.busy = false;
    if (res?.ok) gy.rows = res.rows || [];
    else gy.error = res?.error || '公會月報讀取失敗';
    gy.sysErr = sys.find((d) => d?.error)?.error || '';
    if (state.tab === 'person' && state.trainNode) return;
    if (state.guildOpen && (isWeeklyTab() || state.tab === 'person')) render();
  }

  /** 某月件數：後台匯入的月報（範圍內每個地區都有填）為準，否則用系統算的 */
  function guildMonthValue(gy, kind, period, regions) {
    const tKey = kind === 'audit' ? 'auditTotal' : 'rosterTotal';
    const eKey = kind === 'audit' ? 'auditErr' : 'rosterErr';
    const rows = regions.map((r) => gy.rows.find((x) => x.period === period && x.region === r && x[tKey] != null && x[eKey] != null));
    if (rows.length && rows.every(Boolean)) {
      const x = rows.reduce((s, r) => ({ total: s.total + r[tKey], err: s.err + r[eKey] }), { total: 0, err: 0 });
      return x.total ? { ...x, rate: Core.kpiErrRate(x), src: 'import' } : null;
    }
    const q = state.guildSys.get(period)?.data;
    if (!q || q.error) return null;
    const x = regions.reduce((s, r) => ({ total: s.total + (q[kind][r]?.total || 0), err: s.err + (q[kind][r]?.err || 0) }), { total: 0, err: 0 });
    return x.total ? { ...x, rate: Core.kpiErrRate(x), src: 'system' } : null;
  }

  /** 系統算的清冊 0 件、卻已有公會清冊意見 → 回傳意見件數（代表清冊還沒同步進來，不是真的沒件） */
  function guildRosterMissing(period, regions) {
    const q = state.guildSys.get(period)?.data;
    if (!q || q.error || !q.roster) return 0;
    const x = regions.reduce((s, r) => ({ total: s.total + (q.roster[r]?.total || 0), err: s.err + (q.roster[r]?.err || 0) }), { total: 0, err: 0 });
    return !x.total && x.err ? x.err : 0;
  }

  /** 缺失類別件數（只有系統逐筆意見才有類別） */
  function guildCats(kind, periods, regions) {
    const opKind = GUILD_KIND[kind].op;
    const everywhere = regions.includes('全區');
    const want = new Set(regions);
    const counts = new Map(Core.OPINION_CATEGORIES[opKind].map((c) => [c, 0]));
    let total = 0;
    let months = 0;
    for (const p of periods) {
      const q = state.guildSys.get(p)?.data;
      if (!q || q.error) continue;
      months += 1;
      for (const o of q.errors || []) {
        if (o.kind !== opKind || (!everywhere && !want.has(o.area))) continue;
        const c = Core.opinionCatBucket(o.category || '未分類');
        counts.set(c, (counts.get(c) || 0) + 1);
        total += 1;
      }
    }
    return { counts, total, months };
  }

  /** 缺失類別配色：依件數多寡排序後套用，最多的用最深的顏色 */
  const GCAT_COLORS = ['#4f46e5', '#0ea5e9', '#14b8a6', '#f59e0b', '#f43f5e', '#a855f7', '#22c55e', '#f97316', '#ec4899', '#64748b', '#94a3b8', '#cbd5e1'];

  /** opt.compact：並排的窄欄版（清單單欄、預設只列前幾項）；opt.all：展開全部 */
  function guildCatsHtml(kind, cats, opt = {}) {
    if (!cats.total) return '<p class="apt-gpie-none">這段期間沒有缺失 🎉</p>';
    const CH = window.AdminPointsCharts;
    const parts = [...cats.counts.entries()]
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([label, value], i) => ({ label, value, color: GCAT_COLORS[i % GCAT_COLORS.length] }));
    const zero = [...cats.counts.entries()].filter(([c, n]) => !n && c !== '未分類').map(([c]) => c);
    const pct = (n) => `${((n / cats.total) * 100).toFixed(1)}%`;
    const top = parts[0];
    const top3 = parts.slice(0, 3).reduce((s, p) => s + p.value, 0);
    const LIMIT = 5;
    const shown = opt.compact && !opt.all ? parts.slice(0, LIMIT) : parts;
    const hidden = parts.length - shown.length;
    const more = opt.compact && (hidden > 0 || (opt.all && parts.length > LIMIT) || (zero.length && !opt.all))
      ? `<button type="button" class="apt-gpie-more" data-guild-cats-all aria-expanded="${!!opt.all}">${opt.all ? '收合 ▴' : hidden > 0 ? `展開其餘 ${hidden} 項${zero.length ? `＋沒出現的 ${zero.length} 項` : ''} ▾` : `看沒出現的 ${zero.length} 項 ▾`}</button>`
      : '';
    return `<div class="apt-gpie apt-gpie--${kind}${opt.compact ? ' apt-gpie--compact' : ''}">
        <div class="apt-gpie-chart">${CH.pie({ parts, center: cats.total, sub: '件缺失' })}</div>
        <div class="apt-gpie-side">
          <div class="apt-gpie-hl">
            <p><span>最多的缺失</span><b style="color:${top.color}">${esc(top.label)}</b><em>${top.value} 件・占 ${pct(top.value)}</em></p>
            ${parts.length > 3 ? `<p><span>前 3 大合計</span><b>${pct(top3)}</b><em>先改善這三項最有感</em></p>` : ''}
          </div>
        </div>
        <div class="apt-gpie-body">
          <ul class="apt-gpie-list" style="--rows:${Math.ceil(shown.length / 2)}">${shown
            .map(
              (p, i) => `<li${i < 3 ? ' class="is-top"' : ''}>
                <i style="background:${p.color}"></i><span title="${esc(p.label)}">${esc(p.label)}</span>
                <b>${p.value}</b><em>${pct(p.value)}</em>
                <s><u style="width:${(p.value / top.value) * 100}%;background:${p.color}"></u></s>
              </li>`
            )
            .join('')}</ul>
          ${zero.length && (!opt.compact || opt.all) ? `<p class="apt-gpie-zero">✓ 沒出現：${zero.map(esc).join('、')}</p>` : ''}
          ${more}
        </div>
      </div>`;
  }

  /** 趨勢圖與下方數字表共用的版面（viewBox 寬 1000），月份欄上下對齊 */
  const GUILD_GEO = { width: 1000, padL: 112, padR: 196 };
  /** 折線圖與缺失類別並排時的窄版（累計摘要改放卡片上方） */
  const GUILD_GEO_DUO = { width: 680, padL: 84, padR: 14 };

  /** 各縣市良率排行（選取的月份或今年累計）：組合計置頂，其餘依良率高到低；點一列切換下方趨勢圖 */
  function guildCityBoard(gy, kind, k, cur, sel, regions, groupName, city, sum, manager) {
    const isYear = sel === 'year';
    const upTo = Array.from({ length: cur.month }, (_, i) => i + 1);
    const selYear = isYear ? cur.year : Number(sel.slice(0, 3));
    const selMonth = isYear ? 0 : Number(sel.slice(4));
    const valOf = (list, year) =>
      isYear ? sum(upTo.map((m) => guildMonthValue(gy, kind, guildPeriodOf(year, m), list))) : guildMonthValue(gy, kind, guildPeriodOf(year, selMonth), list);
    const LO = 50;
    const pos = (rate) => Math.max(0, Math.min(100, ((rate * 100 - LO) / (100 - LO)) * 100));
    const rowOf = (key, label, list) => {
      const v = valOf(list, selYear);
      const p = valOf(list, selYear - 1);
      const miss = !v && kind === 'roster' && !isYear ? guildRosterMissing(guildPeriodOf(selYear, selMonth), list) : 0;
      return { key, label, v, p, d: v && p ? (v.rate - p.rate) * 100 : null, miss };
    };
    const total = rowOf('', groupName, regions);
    const cities = regions.map((r) => rowOf(r, r, [r])).sort((a, b) => (b.v ? b.v.rate : -9) - (a.v ? a.v.rate : -9));
    const hit = cities.filter((r) => r.v && r.v.rate >= k.goal).length;
    const row = (r, rank) => {
      const on = r.key === city;
      const tone = !r.v ? 'na' : r.v.rate >= k.goal ? 'g' : r.v.rate >= k.goal - 0.1 ? 'y' : 'r';
      const diff = r.d == null ? '' : Math.abs(r.d) < 0.05 ? '<span class="apt-gcity-diff">持平</span>' : `<span class="apt-gcity-diff ${r.d > 0 ? 'is-up' : 'is-down'}">${r.d > 0 ? '▲' : '▼'}${Math.abs(r.d).toFixed(1)}</span>`;
      return `<button type="button" class="apt-gcity${r.key ? '' : ' is-total'}${on ? ' is-on' : ''}" data-guild-city="${esc(r.key)}" aria-pressed="${on}" title="${r.key ? `看${esc(r.label)}的每月趨勢` : `看${esc(groupName)}的每月趨勢`}">
          <span class="apt-gcity-rank">${r.key ? rank : '合'}</span>
          <span class="apt-gcity-name">${esc(r.label)}<small>${r.v ? `${k.errText} ${r.v.err}／${r.v.total} 件` : r.miss ? `清冊未進來（已有意見 ${r.miss} 件）` : '沒有件數'}</small></span>
          <span class="apt-gcity-track">
            ${r.v ? `<i class="apt-gcity-fill apt-gcity-fill--${tone}" style="width:${Math.max(2, pos(r.v.rate)).toFixed(1)}%"></i>` : ''}
            <em class="apt-gcity-goal" style="left:${pos(k.goal).toFixed(1)}%"></em>
            ${r.p ? `<b class="apt-gcity-prev" style="left:${pos(r.p.rate).toFixed(1)}%" title="同期 ${(r.p.rate * 100).toFixed(1)}%"></b>` : ''}
          </span>
          <span class="apt-gcity-rate">${r.v ? `<span class="apt-gchip apt-gchip--${tone}">${(r.v.rate * 100).toFixed(1)}%</span>` : '<span class="apt-gt-na">-</span>'}</span>
          <span class="apt-gcity-vs">${r.p ? `<small>同期 ${(r.p.rate * 100).toFixed(1)}%</small>${diff}` : '<small>同期 -</small>'}</span>
        </button>`;
    };
    return `<div class="apt-gcities">
        <div class="apt-guild-cats-head">
          <h5>🏙️ 各縣市${k.short}良率<small>${isYear ? `1～${cur.month} 月累計` : `${selMonth} 月（公會期數 ${esc(sel)}）`} · 達標 ${hit}／${cities.length} 個縣市 · 點縣市看它的每月趨勢</small></h5>
          <span class="apt-guild-cats-tabs">
            <button type="button" class="${isYear ? '' : 'is-on'}" data-guild-month="${isYear ? cur.guild : esc(sel)}">單月</button>
            <button type="button" class="${isYear ? 'is-on' : ''}" data-guild-month="year">今年累計</button>
          </span>
        </div>
        <div class="apt-gcity-scale"><span></span><span class="apt-gcity-ticks">${[50, 60, 70, 80, 90, 100].map((t) => `<i style="left:${pos(t / 100)}%">${t}%</i>`).join('')}</span><span class="apt-gcity-keys"><em></em>目標 ${Math.round(k.goal * 100)}%　<b></b>同期</span><span></span></div>
        ${regions.length > 1 ? row(total, 0) : ''}
        ${cities.map((r, i) => row(r, i + 1)).join('')}
        ${kind === 'audit' ? guildOfficePanel(sel, city ? [city] : regions, city || groupName.replace(/合計$/, ''), manager) : ''}
      </div>`;
  }

  /* ---------- 公會審件良率：各營業處（案件依代管營業處；公司→各地區租管部；退件依媒合編號對回案件） ---------- */
  /* 媒合編號儲存不帶縣市（星鴻F2M…）；縣市看 region 欄，比對用後段代碼 */

  const REV_STATUS = '複審中 → 複審通過';
  /** 審核紀錄查詢區間：起租月最後一天往前、往後各約 4 個月（往後不超過今天；複審可能在起租後才做），Worker 每次最多 62 天 */
  const REV_LOOKBACK = [[0, 61], [62, 123]];
  const REV_LOOKAHEAD = [[1, 62], [63, 124]];
  const STEP_LABEL = { '預審中 → 預審通過': '預審', '待產編 → 已生效': '產編', '已生效 → 已生效': '實價登錄' };
  const OFF_NO_REV = '查不到複審紀錄';
  const OFF_NOT_STAFF = '非行政或已離職行政';
  const OFF_LEADER = '小組長';
  /** 小組長複審的件數另外拉一列，不歸各營業處、也不算進非行政 */
  const ROSTER_LEADERS = new Set(['侯思廷', '童翊桓', '李芷琳']);
  const OFF_NO_CASE = '退件對不到起租案件';
  /** 不在人力明細的複審人（主管等）所屬營業處，只用在審件良率分處，不影響點數與獎金 */
  const REVIEWER_OFFICE = {
    黃岳澤: '中一處',
    蕭湘芩: '彰一處',
    吳震: '中三處',
    童翊桓: '中五處',
    吳清蓮: '中四處',
    賴重丞: '中二處',
    蘇睿雅: '中六處',
    陳智凱: '中四處'
  };

  /** 媒合編號比對一律用後段代碼（星鴻F2M…、星鴻高雄F2M… 與只打 F2M… 都算同一件） */
  const caseNoKey = (s) => Core.opinionCaseCode(s) || String(s || '').normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  /** 地址比對：全形轉半形、去空白、臺→台，去掉郵遞區號與縣市（審核紀錄與媒合管理的寫法可能差在縣市） */
  const addrKey = (s) =>
    String(s || '')
      .normalize('NFKC')
      .replace(/\s+/g, '')
      .replace(/臺/g, '台')
      .replace(/^\d+/, '')
      .replace(/^.{2}[市縣]/, '');

  function guildPeriodMonth(period) {
    const [ry, m] = period.split('/').map(Number);
    const y = ry + 1911;
    return { start: Core.isoDate(new Date(y, m - 1, 1)), end: Core.isoDate(new Date(y, m, 0)) };
  }

  /** 複審紀錄索引：合約 id、地址 → 最後一次複審通過的紀錄；查不到複審時，other 存最後一筆其他審核（預審、產編…）當參考 */
  function revIndex(rows) {
    const byId = new Map();
    const byAddr = new Map();
    const otherById = new Map();
    const otherByAddr = new Map();
    let first = '';
    const put = (map, k, r) => {
      if (!k) return;
      const cur = map.get(k);
      if (!cur || String(cur.time) < String(r.time)) map.set(k, r);
    };
    for (const r of rows) {
      if (r.time && (!first || String(r.time) < first)) first = String(r.time);
      if (r.type !== 'contract') continue;
      const rev = String(r.status || '').replace(/\s+/g, ' ').trim() === REV_STATUS;
      put(rev ? byId : otherById, String(r.targetId), r);
      put(rev ? byAddr : otherByAddr, addrKey(r.name), r);
    }
    return { byId, byAddr, otherById, otherByAddr, first: first.slice(0, 10) };
  }

  /** 該公會期數（起租月）的已生效合約＋往前約 4 個月的審核紀錄，快取在 state.guildOff */
  function loadGuildOffices(period) {
    if (state.guildOff.has(period)) return;
    const entry = { busy: true };
    state.guildOff.set(period, entry);
    const m = guildPeriodMonth(period);
    const back = (n) => Core.isoDate(new Date(new Date(`${m.end}T00:00:00`).getTime() - n * 86400000));
    const today = Core.isoDate(new Date());
    const windows = [
      ...REV_LOOKBACK.map(([a, b]) => ({ start: back(b), end: back(a) })),
      ...REV_LOOKAHEAD.map(([a, b]) => ({ start: back(-a), end: back(-b) < today ? back(-b) : today })).filter((w) => w.start <= w.end)
    ];
    Promise.all([fetchWorker('/admin-points/lease-starts', '起租案件', m), ...windows.map((w) => fetchWorker('/admin-points/audit-log', '審核時間紀錄', w))])
      .then(([lease, ...logs]) => {
        entry.cases = Core.rowsFromPayload(lease);
        entry.period = period;
        entry.rev = revIndex(logs.flatMap((l) => Core.rowsFromPayload(l)));
        entry.from = windows[REV_LOOKBACK.length - 1].start;
        entry.to = windows[windows.length - 1].end;
        entry.detail = new Map();
      })
      .catch((e) => {
        entry.error = String(e.message || e);
      })
      .then(() => {
        entry.busy = false;
        if (!entry.error) loadGuildDetailReviewers(entry);
        guildRerender();
      });
  }

  /** 營業處／個人的公會良率資料分批讀到時，只在看得到的頁面重畫（合併短時間內的多次更新，避免每月趨勢一直閃） */
  let guildRerenderTimer = 0;
  function guildRerender() {
    // 看教育訓練影片時整頁重畫會拆掉 <video>，造成黑屏與卡頓；訓練詳情開啟時略過
    if (state.tab === 'person' && state.trainNode) return;
    if (!(state.guildOpen || state.tab === 'person' || (state.tab === 'duration' && String(state.durView).startsWith('quality')))) return;
    if (guildRerenderTimer) clearTimeout(guildRerenderTimer);
    guildRerenderTimer = setTimeout(() => {
      guildRerenderTimer = 0;
      render();
    }, 250);
  }

  const OFF_NO_ESCROW = '未填代管營業處';

  /** 代管營業處顯示名：○○處照原名；公司／租管部等非「○○處」→ 依物件縣市 KPI 地區顯示「台中租管部」 */
  function escrowOfficeLabel(r) {
    const name = Core.officeName(r?.office);
    if (!name) return '';
    if (/處$/.test(name)) return name;
    const region = String(r?.region || '').trim();
    return region ? `${region}租管部` : '';
  }

  /** 顯示名 → 區主管設定（處用 officeArea；○○租管部用地區對 AREA_MANAGERS） */
  function escrowOfficeArea(office) {
    const label = String(office || '');
    if (/租管部$/.test(label)) {
      const region = label.replace(/租管部$/, '');
      return Core.AREA_MANAGERS.find((m) => m.regions.includes(region)) || null;
    }
    return Core.officeArea(label);
  }

  /**
   * 營業處是否屬這位區主管（同縣市拆兩位主管時用，例：台南→葉芮恩南一、葉建志南二）。
   * ○○處依 heads；○○租管部同區多位主管都會看到；未指定 manager 則不過濾。
   */
  function officeOfManager(office, manager) {
    if (!manager) return true;
    const label = String(office || '');
    if (/租管部$/.test(label)) {
      const mgr = Core.AREA_MANAGERS.find((m) => m.manager === manager);
      return !!(mgr && mgr.regions.includes(label.replace(/租管部$/, '')));
    }
    if ([OFF_NO_ESCROW, OFF_NO_REV, OFF_NO_CASE].includes(label)) return false;
    return Core.officeArea(label)?.manager === manager;
  }

  /** 案件在區主管範圍內的營業處：這一區的處照原名；代管是公司等非處 → 各地區租管部；別區的處、沒填的回空字串 */
  function leaseOfficeKey(r, manager) {
    const label = escrowOfficeLabel(r);
    if (!label) return '';
    if (/租管部$/.test(label)) {
      const mgr = Core.AREA_MANAGERS.find((m) => m.manager === manager);
      return mgr && mgr.regions.includes(String(r.region || '').trim()) ? label : '';
    }
    return Core.officeArea(label)?.manager === manager ? label : '';
  }

  function leaseOfficeRank(o) {
    if (/租管部$/.test(o)) {
      const region = String(o).replace(/租管部$/, '');
      const i = (Core.KPI_REGIONS || []).indexOf(region);
      return 1e9 + (i >= 0 ? i : 999);
    }
    return Core.officeRank(o);
  }

  /** 區主管：只算這一區的處與該區各地區租管部的案件 */
  function areaOwnRows(rows, manager) {
    return rows.filter((r) => leaseOfficeKey(r, manager));
  }

  /** 應繳案件依合約的「代管營業處」（媒合管理）分組；只列這一區、有應繳的營業處／租管部 */
  function leaseOfficeGroups(rows, manager) {
    if (rows.length && !rows.some((r) => r.office)) return { error: '應繳案件還沒有代管營業處資料，請按「重新抓取＋實登補點」' };
    const own = areaOwnRows(rows, manager);
    const by = new Map();
    for (const row of own) {
      const key = leaseOfficeKey(row, manager);
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(row);
    }
    const groups = [...by].map(([key, list]) => ({ key, rows: list })).sort((a, b) => leaseOfficeRank(a.key) - leaseOfficeRank(b.key));
    return { groups, rows: own };
  }

  /** 同地址（包租／轉租）的合約歸成一件 */
  function caseGroups(cases) {
    const groups = new Map();
    for (const c of cases) {
      const a = String(c.address || '').normalize('NFKC').replace(/\s+/g, '').replace(/臺/g, '台');
      const k = a ? `${String(c.city || '').replace(/臺/g, '台')}|${a}` : `#${c.id}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    }
    return [...groups.values()];
  }

  function revOfCase(entry, c) {
    const r = entry.rev.byId.get(String(c.id)) || entry.rev.byAddr.get(addrKey(c.address));
    if (r) return r;
    const d = entry.detail?.get(String(c.id));
    return d?.auditor ? d : null;
  }

  const CONTRACT_REV_CHUNK = 200;

  /** 審核時間紀錄查不到複審的案件，改到媒合管理合約明細補抓（分批；Worker 先回快取再查缺的） */
  async function loadGuildDetailReviewers(entry) {
    let ids = caseGroups(entry.cases)
      .filter((list) => !list.some((c) => revOfCase(entry, c)))
      .flatMap((list) => list.map((c) => String(c.id)));
    entry.detailTodo = ids.length;
    entry.detailBusy = ids.length > 0;
    entry.detailError = '';
    while (ids.length) {
      const chunk = ids.slice(0, CONTRACT_REV_CHUNK);
      let data;
      try {
        const res = await fetch(`${RPA_BASE}/admin-points/contract-reviewers?ids=${chunk.join(',')}`, {
          headers: { 'X-Skyfun-Session': token() }
        });
        data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) throw new Error(data?.error || `合約明細審核紀錄讀取失敗（HTTP ${res.status}）`);
      } catch (e) {
        entry.detailError = String(e.message || e);
        break;
      }
      const before = entry.detail.size;
      for (const [id, auditor, time] of data.rows || []) {
        entry.detail.set(String(id), { auditor, time: String(time || '').replace(/-/g, '/'), fromDetail: true });
      }
      const pending = new Set((data.pending || []).map(String));
      const rest = [...ids.slice(CONTRACT_REV_CHUNK), ...chunk.filter((id) => pending.has(id) && !entry.detail.has(id))];
      if (!rest.length) break;
      if (rest.length >= ids.length && entry.detail.size === before) break;
      ids = rest;
      guildRerender();
    }
    entry.detailBusy = false;
    guildRerender();
  }

  /**
   * 各營業處審件件數與退件：案件（同地址的包租／轉租只算一件）依「代管營業處」歸處
   * （公司等非○○處 → 各地區租管部）；公會案件意見依媒合編號找回案件。
   * 只算當月起租案（含寄居蟹轉銜案）；對不到起租的意見不列、不算。
   * 複審人仍顯示在明細，但不再用來分營業處。
   */
  function guildOfficeRows(entry, regions, errors, manager, period) {
    const want = new Set(regions);
    const everywhere = want.has('全區');
    const guild = period || entry.period || '';
    const revOf = (c) => revOfCase(entry, c);
    const buckets = new Map();
    const bucket = (office) => {
      if (!buckets.has(office)) buckets.set(office, { office, area: escrowOfficeArea(office), total: 0, err: 0, cases: [] });
      return buckets.get(office);
    };
    const byNo = new Map();
    for (const list of caseGroups(entry.cases || [])) {
      const pick = list.find(revOf) || list[0];
      if (!Core.leaseInGuildAudit(pick, guild)) continue;
      const r = revOf(pick);
      const office = escrowOfficeLabel(pick) || OFF_NO_ESCROW;
      const other = r
        ? null
        : list
            .flatMap((c) => [entry.rev.otherById.get(String(c.id)), entry.rev.otherByAddr.get(addrKey(c.address))])
            .filter(Boolean)
            .sort((x, y) => String(y.time).localeCompare(String(x.time)))[0];
      const hint = other ? `${STEP_LABEL[String(other.status || '').replace(/\s+/g, ' ').trim()] || '其他審核'}：${other.auditor || '—'}（${String(other.time).slice(5, 10)}）` : '';
      const item = { no: pick.no || '', others: list.filter((c) => c !== pick).map((c) => c.no).filter(Boolean), city: pick.city || '', region: pick.region || '', auditor: r?.auditor || '', fromDetail: !!r?.fromDetail, hint, revAt: r ? String(r.time).slice(0, 10) : '', office, errs: [] };
      for (const c of list) if (c.no) byNo.set(caseNoKey(c.no), item);
      if (!everywhere && !want.has(item.region)) continue;
      if (!officeOfManager(office, manager)) continue;
      item.inScope = true;
      const b = bucket(office);
      b.total += 1;
      b.cases.push(item);
    }
    const leaseCodes = new Set(byNo.keys());
    for (const o of Core.opinionsForGuildQuality(errors || [], { period: guild, leaseCodes }).filter((x) => x.kind === 'case')) {
      if (!everywhere && !want.has(o.area)) continue;
      const item = byNo.get(caseNoKey(o.caseNo));
      if (!item?.inScope) continue;
      item.errs.push(o.category || '未分類');
      buckets.get(item.office).err += 1;
    }
    const special = [OFF_NO_ESCROW, OFF_NO_REV, OFF_NO_CASE];
    const rank = (o) => (special.includes(o) ? 2e6 + special.indexOf(o) : leaseOfficeRank(o));
    return [...buckets.values()]
      .filter((b) => officeOfManager(b.office, manager))
      .map((b) => ({ ...b, rate: b.total ? Core.kpiErrRate(b) : null }))
      .sort((a, b) => rank(a.office) - rank(b.office) || a.office.localeCompare(b.office, 'zh-Hant'));
  }

  function guildOfficePanel(sel, regions, label, manager) {
    const head = `<h5 class="apt-goff-title">🏢 ${esc(label)}｜各營業處審件良率<small>案件依媒合管理「代管營業處」（公司→各地區租管部）；點營業處看逐件媒合編號與複審人</small></h5>`;
    if (sel === 'year') return `<div class="apt-goff">${head}<p class="apt-sub-note">各營業處明細要看單月，請按右上角「單月」。</p></div>`;
    if (sel < GUILD_SYS_START) return `<div class="apt-goff">${head}<p class="apt-sub-note">${esc(sel)} 是管報匯入的月報，只有總數，沒有逐件案件可以分營業處（${GUILD_SYS_START} 起才有）。</p></div>`;
    loadGuildOffices(sel);
    const entry = state.guildOff.get(sel);
    if (!entry || entry.busy) return `<div class="apt-goff">${head}<p class="apt-sub-note apt-loading">讀取 ${esc(sel)} 起租案件與複審紀錄中…（第一次約需 10～20 秒）</p></div>`;
    if (entry.error) {
      return `<div class="apt-goff">${head}<p class="apt-bad">讀取失敗：${esc(entry.error)} <button type="button" class="apt-btn-lite" data-guild-off-retry="${esc(sel)}">重試</button></p></div>`;
    }
    const errors = state.guildSys.get(sel)?.data?.errors || [];
    const rows = guildOfficeRows(entry, regions, errors, manager, sel);
    const open = state.guildOffOpen;
    const tone = (rate) => (rate == null ? 'na' : rate >= 0.9 ? 'g' : rate >= 0.8 ? 'y' : 'r');
    const caseTable = (b) => `<tr class="apt-goff-cases"><td colspan="5">
        <table class="apt-table apt-goff-case-table">
          <thead><tr><th>媒合編號</th><th>縣市</th><th>複審人</th><th>複審日期</th><th>公會意見</th></tr></thead>
          <tbody>${b.cases
            .slice()
            .sort((x, y) => y.errs.length - x.errs.length || x.no.localeCompare(y.no))
            .map(
              (c) => `<tr class="${c.errs.length ? 'is-err' : ''}">
                <td>${esc(c.no) || NIL}${c.others.length ? `<small class="apt-lease-same" title="同地址的其他合約（包租／轉租），只算一件">＋${esc(c.others.join('、'))}</small>` : ''}</td>
                <td>${esc(c.city) || NIL}</td>
                <td>${c.auditor ? `${esc(c.auditor)}${c.fromDetail ? '<small title="審核時間紀錄沒有，這是從媒合管理合約明細的審核紀錄抓的複審通過審核者">（合約明細）</small>' : ''}` : (c.hint ? `<small class="apt-goff-hint" title="查不到複審紀錄，這是同一件最後一筆其他審核的審核人，僅供參考">無複審紀錄・${esc(c.hint)}</small>` : c.office === OFF_NO_REV ? '<small class="apt-goff-hint">審核紀錄裡沒有這件</small>' : NIL)}</td>
                <td>${esc(c.revAt.replace(/\//g, '-')) || NIL}</td>
                <td>${c.errs.length ? `<b class="apt-bad">退件 ${c.errs.length}</b> <small>${esc(c.errs.join('、'))}</small>` : '通過'}</td>
              </tr>`
            )
            .join('')}</tbody>
        </table>
      </td></tr>`;
    const body = rows
      .map((b) => {
        const on = open === b.office;
        const area = b.area ? `<i class="apt-area apt-area--${AREA_TONE[b.area.area] || 'east'}">${esc(b.area.area)}</i> ${esc(b.area.manager)}` : '';
        return `<tr class="${on ? 'is-picked' : ''}">
            <td><button type="button" class="apt-name" data-guild-office="${esc(b.office)}" aria-expanded="${on}">${on ? '▾' : '▸'} ${esc(b.office)}</button></td>
            <td>${area}</td>
            <td class="num">${b.total}</td>
            <td class="num">${b.err ? `<b class="apt-bad">${b.err}</b>` : 0}</td>
            <td class="num">${b.rate == null ? NIL : `<span class="apt-gchip apt-gchip--${tone(b.rate)}">${(b.rate * 100).toFixed(1)}%</span>`}</td>
          </tr>${on ? caseTable(b) : ''}`;
      })
      .join('');
    const total = rows.reduce((s, b) => ({ total: s.total + b.total, err: s.err + b.err }), { total: 0, err: 0 });
    const detailNote = entry.detailBusy
      ? `<p class="apt-sub-note apt-loading">審核時間紀錄缺複審的 ${entry.detailTodo} 張，正在補抓（已帶入 ${entry.detail.size}／${entry.detailTodo}；已查過的在 Worker 有快取，會一次帶回）…</p>`
        : entry.detailError
        ? `<p class="apt-bad">合約明細補抓複審人失敗：${esc(entry.detailError)} <button type="button" class="apt-btn-lite" data-guild-off-retry="${esc(sel)}">重試</button></p>`
        : '';
    return `<div class="apt-goff">${head}${detailNote}
        <div class="apt-table-wrap"><table class="apt-table apt-goff-table">
          <thead><tr><th>營業處</th><th>區主管</th><th class="num">案件數</th><th class="num">退件</th><th class="num">審件良率</th></tr></thead>
          <tbody>${body || '<tr><td colspan="5" class="apt-empty">這個月沒有起租案件</td></tr>'}
            <tr class="apt-sum-row"><th>合計</th><td></td><td class="num">${total.total}</td><td class="num">${total.err}</td><td class="num">${total.total ? `${(Core.kpiErrRate(total) * 100).toFixed(1)}%` : NIL}</td></tr>
          </tbody>
        </table></div>
        <p class="apt-sub-note">案件＝公會期數 ${esc(sel)}（起租日在該月）的已生效合約（四期＋增辦四期＋五期）；包租案件的包租、轉租兩張合約同地址只算一件。<b>營業處＝媒合管理「代管營業處」</b>（與應繳件數同一口徑）；代管是公司／租賃管理部等非「○○處」時，依物件縣市顯示「台中租管部」等地區租管部；沒填代管營業處的列在「${OFF_NO_ESCROW}」。明細的複審人僅供對照，取審核時間紀錄「複審中 → 複審通過」最後一次（查 ${esc(entry.from)}～${esc(entry.to)}），對不到再補合約明細。退件＝公會案件意見，只算媒合編號對得到本期起租案的；對不到的不列、不算良率。寄居蟹轉銜案計入審件良率。合計會和上方系統計算的件數相同；上方若採管報匯入的月報，數字可能略有差異。</p>
      </div>`;
  }

  /* ---------- 公會清冊良率：各營業處（清冊每一列依媒合編號找合約「複審通過」的審核者歸處；清冊意見依媒合編號） ---------- */

  const OFF_REV_WAIT = '複審人查詢中';
  const OFF_NO_ROW = '意見對不到清冊';
  /** T-260：整份清冊的意見（case_no＝全部清冊）沒有單一媒合編號可找複審人，另列一處；每筆各算 1 件錯誤 */
  const OFF_ROSTER_ALL = '全部清冊（整份清冊意見）';

  /** 該公會期數的表單04／09（每列媒合編號），複審人分批向 Worker 查，快取在 state.rosterOff */
  function loadRosterOffices(period, refresh) {
    if (!refresh && state.rosterOff.has(period)) return;
    const [year, month] = period.split('/').map(Number);
    const g = { year, month, guild: period };
    const entry = { busy: true, rev: new Map(), focus: [], snapBuiltAt: '', snapStatus: '' };
    state.rosterOff.set(period, entry);

    const applySnapshot = (snap) => applyRosterSnapshot(entry, snap);

    const runLive = () =>
      Promise.all([fetchKpiPart(g, 'roster04', refresh), fetchKpiPart(g, 'roster09', refresh), guildSysPeriod(period)])
        .then(([a, b]) => {
          if (![a, b].every((d) => (d.rows || []).every((r) => Array.isArray(r[4])))) {
            throw new Error('清冊資料沒有媒合編號，請按重試或重新整理（Ctrl＋F5）後再試');
          }
          entry.rows = [];
          for (const [form, d] of [
            ['04', a],
            ['09', b]
          ]) {
            for (const [region, company, per, , nos] of d.rows || []) {
              for (const no of nos) entry.rows.push({ form, region, company, period: per, no: String(no || '').trim() });
            }
          }
          entry.ids = { ...(a.ids || {}), ...(b.ids || {}) };
          entry.fromSnapshot = false;
        });

    const boot = USE_ROSTER_SNAPSHOT
      ? fetchRosterSnapshot(g, { lite: false })
          .then((snap) => {
            /* 有逐件 rows 就立刻顯示（複審人可邊補邊更新） */
            if (Array.isArray(snap?.rows) && snap.rows.length) {
              applySnapshot(snap);
              if (snap.enriching || snap.partial) {
                const n = snap.unresolved?.noRev || 0;
                const p = snap.progress ? `${snap.progress.done || 0}/${snap.progress.total || '?'}` : '';
                entry.snapStatus = n
                  ? `複審人加速補齊中${p ? ` ${p}` : ''}，尚有 ${n} 件未對到（開著此頁會加快）`
                  : '清冊已載入；營業處歸戶補齊中';
                entry.snapPending = true;
                burstRosterSnapshotEnrich(g);
              }
              return guildSysPeriod(period);
            }
            if (snap?.missing || snap?.building) {
              entry.snapStatus = snap.building
                ? `清冊月結建立中（${snap.phase || ''} ${snap.progress?.done || 0}/${snap.progress?.total || '?'}）…`
                : '清冊月結尚未建立。背景會自動建置，或按「強制更新」。';
              entry.rows = [];
              entry.fromSnapshot = false;
              entry.snapPending = true;
              setTimeout(() => {
                const cur = state.rosterOff.get(period);
                if (cur === entry && entry.snapPending) {
                  state.rosterOff.delete(period);
                  loadRosterOffices(period, false);
                }
              }, 20000);
              return guildSysPeriod(period);
            }
            throw new Error('清冊快照沒有逐件資料');
          })
          .catch((e) => {
            entry.snapStatus = `清冊月結讀取失敗：${e.message || e}（可按強制更新）`;
            console.warn('roster snapshot', e);
            entry.rows = [];
            entry.fromSnapshot = false;
            return guildSysPeriod(period);
          })
      : runLive();

    boot
      .catch((e) => {
        entry.error = String(e.message || e);
      })
      .then(() => {
        entry.busy = false;
        /* 快照模式：複審人已在月結內；僅關閉快照時才即時查複審人 */
        if (!entry.error && !entry.fromSnapshot && !USE_ROSTER_SNAPSHOT) loadRosterReviewers(entry, period);
        guildRerender();
      });
  }

  const ROSTER_REV_LS = 'apt-roster-rev-v2';
  const ROSTER_REV_CHUNK = 250;
  const ROSTER_REV_TTL_MS = 12 * 3600 * 1000;

  function readRosterRevLocal(period) {
    try {
      const raw = JSON.parse(localStorage.getItem(`${ROSTER_REV_LS}:${period}`) || 'null');
      if (!raw?.at || Date.now() - raw.at > ROSTER_REV_TTL_MS || !Array.isArray(raw.rows)) return null;
      return new Map(
        raw.rows.map(([no, auditor, time, flag]) => [
          String(no),
          { auditor: auditor || '', time: String(time || '').replace(/-/g, '/'), flag: flag || '' }
        ])
      );
    } catch {
      return null;
    }
  }

  function writeRosterRevLocal(period, map) {
    try {
      const rows = [...map.entries()].map(([no, v]) => [no, v.auditor || '', v.time || '', v.flag || '']);
      localStorage.setItem(`${ROSTER_REV_LS}:${period}`, JSON.stringify({ at: Date.now(), rows }));
    } catch {
      /* quota */
    }
  }

  /** Worker 每次只查一部分；瀏覽器會記住進度，重開頁面先帶入本機快取再補缺 */
  async function loadRosterReviewers(entry, period) {
    /* 全部清冊沒有媒合編號，不必向 Worker 查複審人 */
    const errNos = (state.guildSys.get(period)?.data?.errors || []).filter((o) => o.kind === 'roster' && !isRosterAllOpinion(o)).map((o) => String(o.caseNo || '').trim());
    const all = [...new Set([...entry.rows.map((r) => r.no), ...errNos].filter(Boolean))];
    const regionOf = new Map(entry.rows.map((r) => [r.no, r.region]));
    entry.detailTodo = all.length;
    entry.detailBusy = true;
    entry.detailError = '';
    const local = readRosterRevLocal(period);
    if (local?.size) {
      for (const [no, v] of local) if (all.includes(no) && !entry.rev.has(no)) entry.rev.set(no, v);
      guildRerender();
    }
    for (let round = 0; round < 800; round++) {
      const want = all.filter((no) => !entry.rev.has(no));
      if (!want.length) break;
      const focus = new Set(entry.focus || []);
      if (!focus.has('全區')) want.sort((x, y) => Number(focus.has(regionOf.get(y))) - Number(focus.has(regionOf.get(x))));
      const chunk = want.slice(0, ROSTER_REV_CHUNK);
      const ids = {};
      for (const no of chunk) if (entry.ids?.[no]) ids[no] = entry.ids[no];
      let data;
      try {
        const res = await fetch(`${RPA_BASE}/admin-points/roster-reviewers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Skyfun-Session': token() },
          body: JSON.stringify({ nos: chunk, ids })
        });
        data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) throw new Error(data?.error || `清冊複審人讀取失敗（HTTP ${res.status}）`);
      } catch (e) {
        entry.detailError = String(e.message || e);
        break;
      }
      const before = entry.rev.size;
      for (const [no, auditor, time, flag] of data.rows || []) {
        entry.rev.set(String(no), { auditor: auditor || '', time: String(time || '').replace(/-/g, '/'), flag: flag || '' });
      }
      if (entry.rev.size > before) writeRosterRevLocal(period, entry.rev);
      if (entry.rev.size === before) break;
      guildRerender();
    }
    if (!entry.detailError) writeRosterRevLocal(period, entry.rev);
    entry.detailBusy = false;
    guildRerender();
  }

  /**
   * 各營業處清冊件數與意見：清冊每一列（表單04、09 各算一件，同 KPI）依媒合編號的複審人歸處，
   * 公會清冊意見依媒合編號找回清冊那一件。
   */
  function rosterOfficeRows(entry, regions, errors, opts = {}) {
    const want = new Set(regions);
    const everywhere = want.has('全區');
    const staffBy = new Map((state.sb?.staff || []).map((s) => [s.name, s]));
    const buckets = new Map();
    const bucket = (office, staffOffice) => {
      if (!buckets.has(office)) buckets.set(office, { office, area: Core.officeArea(staffOffice || office), total: 0, err: 0, cases: [] });
      return buckets.get(office);
    };
    const whoOf = (no) => {
      const r = no ? entry.rev.get(no) : null;
      if (!r) return { office: no && (entry.detailBusy || entry.snapPending) ? OFF_REV_WAIT : OFF_NO_REV, r: null, s: null };
      if (!r.auditor) {
        if (r.flag === 'nc') return { office: OFF_NO_REV, r, s: null };
        return { office: entry.snapPending || entry.detailBusy ? OFF_REV_WAIT : OFF_NO_REV, r, s: null };
      }
      if (ROSTER_LEADERS.has(r.auditor)) return { office: OFF_LEADER, r, s: staffBy.get(r.auditor) || null };
      const s = staffBy.get(r.auditor) || (REVIEWER_OFFICE[r.auditor] ? { office: REVIEWER_OFFICE[r.auditor] } : null);
      return { office: !s ? OFF_NOT_STAFF : Core.officeName(s.office) || '人力明細沒有營業處', r, s };
    };
    const itemOf = (no, w, extra) => ({
      no,
      forms: [],
      region: '',
      company: '',
      auditor: w.r?.auditor || '',
      revAt: w.r ? String(w.r.time).slice(0, 10) : '',
      noContract: w.r?.flag === 'nc',
      office: w.office,
      errs: [],
      n: 0,
      ...extra
    });
    const items = new Map();
    for (const row of entry.rows) {
      if (opts.form04Only && row.form !== '04') continue;
      if (!everywhere && !want.has(row.region)) continue;
      const k = row.no ? caseNoKey(row.no) : `#${items.size}`;
      let it = items.get(k);
      if (!it) {
        const w = whoOf(row.no);
        it = itemOf(row.no, w, { region: row.region, company: row.company });
        items.set(k, it);
        bucket(w.office, w.s?.office).cases.push(it);
      }
      it.n += 1;
      it.forms.push(row.form);
      buckets.get(it.office).total += 1;
    }
    for (const o of Core.opinionsForGuildQuality(errors || []).filter((x) => x.kind === 'roster')) {
      if (!everywhere && !want.has(o.area)) continue;
      const no = String(o.caseNo || '').trim();
      const what = o.category || '未分類';
      if (isRosterAllOpinion(o)) {
        /* 全部清冊：不對清冊單列、不合併（不同區域／期數／表別各自 1 件）；個人（只算表單04 裡我複審的）不列 */
        if (opts.form04Only) continue;
        const b = bucket(OFF_ROSTER_ALL);
        b.err += 1;
        b.cases.push({
          ...itemOf(ROSTER_ALL_NO, { office: OFF_ROSTER_ALL, r: null }, { region: o.area || o.region || '' }),
          rosterAll: true,
          rosterItem: o.rosterItem || '',
          rosterPeriod: o.rosterPeriod || '',
          errs: [what]
        });
        continue;
      }
      const it = items.get(caseNoKey(no));
      if (it) {
        it.errs.push(what);
        buckets.get(it.office).err += 1;
      } else if (opts.form04Only) {
        continue;
      } else {
        const b = bucket(OFF_NO_ROW);
        b.err += 1;
        b.cases.push({ ...itemOf(no, whoOf(no), { region: o.area || o.region || '' }), office: OFF_NO_ROW, errs: [what] });
      }
    }
    const special = [OFF_LEADER, OFF_NOT_STAFF, OFF_NO_REV, OFF_REV_WAIT, OFF_NO_ROW, OFF_ROSTER_ALL];
    const rank = (o) => (special.includes(o) ? 2e6 + special.indexOf(o) : Core.officeRank(o));
    return [...buckets.values()]
      .map((b) => ({ ...b, rate: b.total ? Core.kpiErrRate(b) : null }))
      .sort((a, b) => rank(a.office) - rank(b.office) || a.office.localeCompare(b.office, 'zh-Hant'));
  }

  const formsText = (forms) =>
    ['04', '09']
      .map((f) => [f, forms.filter((x) => x === f).length])
      .filter(([, n]) => n)
      .map(([f, n]) => `表${f}${n > 1 ? `×${n}` : ''}`)
      .join('、');

  function rosterOfficePanel(sel, regions, label) {
    const forceBtn = USE_ROSTER_SNAPSHOT
      ? ` <button type="button" class="apt-btn-lite" data-roster-snap-rebuild="${esc(sel)}">強制更新</button>`
      : '';
    const head = `<h5 class="apt-goff-title">🏢 ${esc(label)}｜各營業處清冊良率<small>清冊每一列依媒合編號找合約「複審通過」的審核者，算到他在人力明細的營業處；點營業處看逐件</small>${forceBtn}</h5>`;
    if (sel === 'year') return `<div class="apt-goff">${head}<p class="apt-sub-note">各營業處明細要看單月，請按右上角「單月」。</p></div>`;
    if (sel < GUILD_SYS_START) return `<div class="apt-goff">${head}<p class="apt-sub-note">${esc(sel)} 是管報匯入的月報，只有總數，沒有逐件清冊可以分營業處（${GUILD_SYS_START} 起才有）。</p></div>`;
    loadRosterOffices(sel);
    const entry = state.rosterOff.get(sel);
    entry.focus = regions;
    if (entry.busy) return `<div class="apt-goff">${head}<p class="apt-sub-note apt-loading">讀取 ${esc(sel)} 清冊中…${entry.snapStatus ? `（${esc(entry.snapStatus)}）` : ''}</p></div>`;
    if (entry.error) {
      return `<div class="apt-goff">${head}<p class="apt-bad">讀取失敗：${esc(entry.error)} <button type="button" class="apt-btn-lite" data-roster-off-retry="${esc(sel)}">重試</button></p></div>`;
    }
    const errors = state.guildSys.get(sel)?.data?.errors || [];
    const rows = rosterOfficeRows(entry, regions, errors);
    const open = state.guildOffOpen;
    const tone = (rate) => (rate == null ? 'na' : rate >= 0.95 ? 'g' : rate >= 0.85 ? 'y' : 'r');
    const whoCell = (c) =>
      c.rosterAll
        ? '<small class="apt-goff-hint">整份清冊，沒有單一複審人</small>'
        : c.auditor
          ? esc(c.auditor)
          : c.noContract
            ? '<small class="apt-goff-hint">媒合管理查不到這個媒合編號</small>'
            : entry.rev.has(c.no)
              ? '<small class="apt-goff-hint">合約明細沒有複審通過紀錄</small>'
              : entry.detailBusy && c.no
                ? '<small class="apt-goff-hint">查詢中…</small>'
                : NIL;
    const caseTable = (b) => `<tr class="apt-goff-cases"><td colspan="5">
        <table class="apt-table apt-goff-case-table">
          <thead><tr><th>媒合編號</th><th>清冊</th><th>地區</th><th>複審人</th><th>複審日期</th><th>公會意見</th></tr></thead>
          <tbody>${b.cases
            .slice()
            .sort((x, y) => y.errs.length - x.errs.length || x.no.localeCompare(y.no))
            .slice(0, 400)
            .map(
              (c) => `<tr class="${c.errs.length ? 'is-err' : ''}">
                <td>${c.rosterAll ? `<span class="apt-op-all-tag">${ROSTER_ALL_NO}</span>` : esc(c.no) || NIL}</td>
                <td>${c.rosterAll ? `<small class="apt-goff-hint">${esc([c.rosterPeriod, c.rosterItem || '整份清冊'].filter(Boolean).join('・'))}</small>` : c.forms.length ? esc(formsText(c.forms)) : '<small class="apt-goff-hint">不在本期清冊</small>'}</td>
                <td>${esc(c.region) || NIL}${c.company ? `<small class="apt-lease-same">${esc(c.company)}</small>` : ''}</td>
                <td>${whoCell(c)}</td>
                <td>${esc(c.revAt.replace(/\//g, '-')) || NIL}</td>
                <td>${c.errs.length ? `<b class="apt-bad">意見 ${c.errs.length}</b> <small>${esc(c.errs.join('、'))}</small>` : '無'}</td>
              </tr>`
            )
            .join('')}${b.cases.length > 400 ? `<tr><td colspan="6" class="apt-empty">共 ${b.cases.length} 件，只列有意見的與前 400 件</td></tr>` : ''}</tbody>
        </table>
      </td></tr>`;
    const body = rows
      .map((b) => {
        const on = open === b.office;
        const area = b.area ? `<i class="apt-area apt-area--${AREA_TONE[b.area.area] || 'east'}">${esc(b.area.area)}</i> ${esc(b.area.manager)}` : '';
        return `<tr class="${on ? 'is-picked' : ''}">
            <td><button type="button" class="apt-name" data-guild-office="${esc(b.office)}" aria-expanded="${on}">${on ? '▾' : '▸'} ${esc(b.office)}</button></td>
            <td>${area}</td>
            <td class="num">${b.total}</td>
            <td class="num">${b.err ? `<b class="apt-bad">${b.err}</b>` : 0}</td>
            <td class="num">${b.rate == null ? NIL : `<span class="apt-gchip apt-gchip--${tone(b.rate)}">${(b.rate * 100).toFixed(1)}%</span>`}</td>
          </tr>${on ? caseTable(b) : ''}`;
      })
      .join('');
    const total = rows.reduce((s, b) => ({ total: s.total + b.total, err: s.err + b.err }), { total: 0, err: 0 });
    const snapNote = entry.fromSnapshot
      ? `<p class="apt-sub-note">清冊快照：${entry.snapBuiltAt ? esc(fmtSnapTime(entry.snapBuiltAt)) : '已載入'}　公會意見：即時${entry.snapStatus ? `　（${esc(entry.snapStatus)}）` : ''}</p>`
      : entry.snapStatus
        ? `<p class="apt-sub-note">${esc(entry.snapStatus)}</p>`
        : '';
    const detailNote = entry.fromSnapshot
      ? ''
      : entry.detailBusy
        ? `<p class="apt-sub-note apt-loading">正在補齊清冊複審人（已有 ${entry.rev.size}／${entry.detailTodo}）。本機有進度快取，重開會先帶入；缺的才跟 Worker 補…</p>`
        : entry.detailError
          ? `<p class="apt-bad">清冊複審人查詢失敗：${esc(entry.detailError)} <button type="button" class="apt-btn-lite" data-roster-off-retry="${esc(sel)}">重試</button></p>`
          : entry.rev.size
            ? `<p class="apt-sub-note">清冊複審人已齊（${entry.rev.size} 筆），本機與雲端皆有快取。</p>`
            : '';
    return `<div class="apt-goff">${head}${snapNote}${detailNote}
        <div class="apt-table-wrap"><table class="apt-table apt-goff-table">
          <thead><tr><th>營業處</th><th>區主管</th><th class="num">清冊件數</th><th class="num">公會意見</th><th class="num">清冊良率</th></tr></thead>
          <tbody>${body || '<tr><td colspan="5" class="apt-empty">這個月沒有清冊</td></tr>'}
            <tr class="apt-sum-row"><th>合計</th><td></td><td class="num">${total.total}</td><td class="num">${total.err}</td><td class="num">${total.total ? `${(Core.kpiErrRate(total) * 100).toFixed(1)}%` : NIL}</td></tr>
          </tbody>
        </table></div>
        <p class="apt-sub-note">清冊件數＝公會期數 ${esc(sel)} 表單04＋表單09（四期＋增辦四期＋五期；表04、表09 各算一件）；每件依媒合編號找到合約，取合約明細審核紀錄最後一次「複審通過」的審核者，算到他在人力明細的營業處（不在人力明細的主管依對照表）。公會意見＝清冊意見，依媒合編號找回清冊那一件；對不到本期清冊的列在「${OFF_NO_ROW}」；整份清冊的意見（${ROSTER_ALL_NO}）列在「${OFF_ROSTER_ALL}」，每筆各算 1 件。顏色：95% 以上綠、85% 以上黃、其餘紅。</p>
      </div>`;
  }

  /** 個人的公會審件／清冊：審件＝我複審的起租案件，清冊＝只算表單04 裡我複審的合約；意見依媒合編號算到我 */
  function personGuildStats(name, period) {
    if (!state.guildSys.has(period)) guildSysPeriod(period).then(guildRerender);
    loadGuildOffices(period);
    loadRosterOffices(period);
    const errors = state.guildSys.get(period)?.data?.errors;
    const pick = (entry, rowsOf) => {
      if (!entry || entry.busy || !errors) return { loading: true };
      if (entry.error) return { error: entry.error };
      const mine = rowsOf(entry, ['全區'], errors)
        .flatMap((b) => b.cases)
        .filter((c) => c.auditor === name);
      return { mine, busy: !!entry.detailBusy };
    };
    const audit = pick(state.guildOff.get(period), guildOfficeRows);
    if (audit.mine) {
      audit.total = audit.mine.filter((c) => c.office !== OFF_NO_CASE).length;
      audit.err = audit.mine.reduce((s, c) => s + c.errs.length, 0);
    }
    const roster = pick(state.rosterOff.get(period), (e, r, errs) => rosterOfficeRows(e, r, errs, { form04Only: true }));
    if (roster.mine) {
      roster.total = roster.mine.reduce((s, c) => s + c.n, 0);
      roster.err = roster.mine.reduce((s, c) => s + c.errs.length, 0);
    }
    for (const x of [audit, roster]) if (x.mine) x.rate = x.total ? Core.kpiErrRate(x) : null;
    return { audit, roster };
  }

  /** 個人績效的品質良率：內部審件（自己的抽查）＋公會審件／清冊（依複審人算到自己），下方列出被退件／下意見的案件 */
  function personQuality(range, name, region) {
    const CH = window.AdminPointsCharts;
    if (state.lkpi?.key !== `${range.year}-${range.month}`) loadLeaderKpi(range).catch((e) => console.warn('品質儀表板', e));
    const period = prevGuild(range).guild;
    const card = (label, rate, goal, meta, note, spotPick) => {
      const on = !!spotPick && state.spotQualityOpen;
      const attrs = spotPick
        ? ` data-internal-spot="1" role="button" tabindex="0" aria-expanded="${on ? 'true' : 'false'}" title="點一下看本業績月抽查案件與明細"`
        : '';
      return `<div class="apt-gauge${spotPick ? ' apt-gauge--pick' : ''}${on ? ' is-on' : ''}"${attrs}>
        <span class="apt-gauge-ring">${CH.donut({ value: rate == null ? null : rate * 100, text: rate == null ? '-' : rate >= 1 ? '100%' : `${(rate * 100).toFixed(1)}%`, sub: `目標 ${Math.round(goal * 100)}%`, color: rate == null ? C_ALL : rate >= goal ? '#16a34a' : rate >= goal - 0.1 ? '#f59e0b' : '#dc2626', marks: [goal * 100] })}</span>
        <span class="apt-gauge-text">
          <span class="apt-gauge-label">${label}</span>
          <span class="apt-gauge-meta">${meta}</span>
          <small>${note}</small>
          ${spotPick ? `<em class="apt-gauge-more">${on ? '▲ 收起抽查案件' : '📋 點看本業績月抽查案件・明細'}</em>` : ''}
        </span>
      </div>`;
    };
    const inQ = internalQuality([name]);
    const internal = card('內部審件良率', inQ.rate, 0.9, inQ.checked ? `抽查 <b>${inQ.checked}</b> 件・正確 <b>${inQ.correct}</b> 件` : '本業績月還沒有抽查', '本業績月・組長抽查', true);
    if (period < GUILD_SYS_START) {
      const na = (label) => card(label, null, 0.9, `公會期數 ${GUILD_SYS_START} 起才有逐筆案件`, `公會期數 ${esc(period)}`);
      return `<div class="apt-gauges">${internal}${na('我的公會審件良率')}${na('我的公會清冊良率')}</div>${internalSpotDetail([name])}`;
    }
    const st = personGuildStats(name, period);
    const areaRate = (kind) => {
      const x = region ? guildQuality(state.lkpi, kind, [region]) : null;
      return x?.total ? ` · ${esc(region)}地區整體 ${(x.rate * 100).toFixed(1)}%` : '';
    };
    const guildCard = (label, kind, x) => {
      const k = GUILD_KIND[kind];
      const meta = x.loading
        ? '讀取中…'
        : x.error
          ? `<span class="apt-bad">讀取失敗：${esc(x.error)}</span>`
          : x.total || x.err
            ? `${k.errText} <b>${x.err}</b> 件／${kind === 'audit' ? '複審' : '清冊'} <b>${x.total}</b> 件${kind === 'roster' ? '（個人只算表單04）' : ''}`
            : '這期沒有我複審的件數';
      const note = `公會期數 ${esc(period)}${areaRate(kind)}${x.busy ? ' · 複審人還在查詢中，數字會再增加' : ''}`;
      return card(label, x.rate ?? null, k.goal, meta, note);
    };
    const errRows = [
      ...(st.audit.mine || []).filter((c) => c.errs.length).map((c) => ({ kind: '審件', c })),
      ...(st.roster.mine || []).filter((c) => c.errs.length).map((c) => ({ kind: '清冊', c }))
    ];
    const auditErrs = errRows.filter((x) => x.kind === '審件').length;
    const list = errRows.length
      ? `<details class="apt-pd-group apt-person-errs" data-fold="personErr"${state.personErrOpen ? ' open' : ''}>
        <summary><b>公會退件／意見明細</b>審件退件 ${auditErrs} 件 · 清冊意見 ${errRows.length - auditErrs} 件</summary>
        <div class="apt-table-wrap"><table class="apt-table apt-goff-case-table">
          <thead><tr><th>種類</th><th>媒合編號</th><th>地區</th><th>複審日期</th><th>公會意見</th></tr></thead>
          <tbody>${errRows
            .map(
              ({ kind, c }) => `<tr class="is-err">
                <td>${kind}</td>
                <td>${esc(c.no) || NIL}</td>
                <td>${esc(c.city || c.region) || NIL}</td>
                <td>${esc(String(c.revAt || '').replace(/\//g, '-')) || NIL}</td>
                <td><b class="apt-bad">${kind === '審件' ? '退件' : '意見'} ${c.errs.length}</b> <small>${esc(c.errs.join('、'))}</small></td>
              </tr>`
            )
            .join('')}</tbody>
        </table></div></details>`
      : '';
    return `<div class="apt-gauges">${internal}${guildCard('我的公會審件良率', 'audit', st.audit)}${guildCard('我的公會清冊良率', 'roster', st.roster)}</div>${internalSpotDetail([name])}${list}`;
  }

  function guildDetail(range, o) {
    const open = state.guildOpen;
    const k = open && GUILD_KIND[open.kind];
    if (!k) return '';
    const CH = window.AdminPointsCharts;
    const cur = prevGuild(range);
    if (state.guildYear?.key !== cur.guild) loadGuildYear(range).catch((e) => console.warn('公會良率年度', e));
    const gy = state.guildYear;
    const multi = o.regions.length > 1;
    const city = multi && !o.noCityBoard && o.regions.includes(open.city) ? open.city : '';
    const regions = city ? [city] : o.regions;
    const groupName = `${o.scopeName || '本組'}合計`;
    const scopeText = city ? `${city}（${groupName.replace('合計', '')}）` : o.regionText || '全區';
    const wrap = (body) => `<section class="apt-guild apt-guild--${open.kind}" aria-label="${k.label}每月趨勢">
        <header class="apt-guild-head">
          <h4>📈 ${k.label}｜每月趨勢<small>本期 ${cur.year} 年 vs 同期 ${cur.year - 1} 年 · ${esc(scopeText)}</small></h4>
          <button type="button" class="apt-btn-lite" data-guild-close>收起</button>
        </header>${body}</section>`;
    if (!o.regions.length) return wrap('<p class="apt-empty">人力明細沒有部別，對不到地區</p>');
    if (!gy || gy.busy) return wrap('<p class="apt-empty">讀取每月資料中…（公會期數 115/09 起要向星鴻系統逐月查詢，約需數秒）</p>');
    const months = Array.from({ length: 12 }, (_, i) => i + 1);
    const curVals = months.map((m) => (m <= cur.month ? guildMonthValue(gy, open.kind, guildPeriodOf(cur.year, m), regions) : null));
    const prevVals = months.map((m) => guildMonthValue(gy, open.kind, guildPeriodOf(cur.year - 1, m), regions));
    const pctOf = (v) => (v ? v.rate * 100 : null);
    const sel = open.period === 'year' ? 'year' : open.period && open.period <= cur.guild ? open.period : cur.guild;
    const selIdx = sel !== 'year' && sel.startsWith(`${cur.year}/`) ? Number(sel.slice(4)) - 1 : -1;
    const sum = (vals) => {
      const x = vals.filter(Boolean).reduce((s, v) => ({ total: s.total + v.total, err: s.err + v.err }), { total: 0, err: 0 });
      return x.total ? { ...x, rate: Core.kpiErrRate(x) } : null;
    };
    const single = !multi && o.scopeName && o.regions.length === 1 && o.regions[0] !== '全區';
    const cityBoard = (multi || single) && !o.noCityBoard ? guildCityBoard(gy, open.kind, k, cur, sel, o.regions, groupName, single ? o.regions[0] : city, sum, o.manager || '') : '';
    const curSum = sum(curVals);
    const prevSum = sum(prevVals.slice(0, cur.month));
    const prevYear = sum(prevVals);
    const C_CUR = '#3b5bdb';
    const C_PREV = '#5c940d';
    const diffPt = (a, b) => (a && b ? (a.rate - b.rate) * 100 : null);
    const diffText = (d) => (d == null ? '' : Math.abs(d) < 0.05 ? '持平' : `${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)} pt`);
    const sumDiff = diffPt(curSum, prevSum);
    const hasData = [...curVals, ...prevVals].some(Boolean);
    const wide = state.guildWide === 'trend' || state.guildWide === 'cats' ? state.guildWide : '';
    const geo = GUILD_GEO;
    const gwPct = ((geo.width - geo.padL - geo.padR) / 12 / geo.width) * 100;
    const chart = hasData
      ? CH.trend({
          id: `guild-${open.kind}`,
          labels: months.map((m) => `${m}月`),
          lines: [
            { name: `本期 ${cur.year}`, values: curVals.map(pctOf), color: C_CUR, area: true },
            { name: `同期 ${cur.year - 1}`, values: prevVals.map(pctOf), color: C_PREV }
          ],
          target: { value: k.goal * 100, name: '目標' },
          fmt: (v) => `${Math.round(v)}%`,
          height: wide ? 300 : 320,
          ...(wide ? geo : GUILD_GEO_DUO),
          side: wide && {
            title: `1～${cur.month} 月累計`,
            items: [
              { label: `本期 ${cur.year}`, value: pctOf(curSum), color: C_CUR },
              { label: `同期 ${cur.year - 1}`, value: pctOf(prevSum), color: C_PREV }
            ],
            tag: sumDiff == null ? null : { text: `較同期 ${diffText(sumDiff)}`, color: sumDiff >= 0 ? '#15803d' : '#dc2626', bg: sumDiff >= 0 ? '#dcfce7' : '#fee2e2' }
          },
          pick: { id: 'guild-month', active: selIdx }
        })
      : '';
    const toneOf = (v) => (v.rate >= k.goal ? 'g' : v.rate >= k.goal - 0.1 ? 'y' : 'r');
    const onCls = (i) => (i === selIdx ? ' is-on' : '');
    const rateCell = (v, period, i) => {
      if (!v) return `<td class="apt-gt-na${onCls(i)}">${NIL}</td>`;
      const pickable = period && period >= `${cur.year}/01`;
      return `<td class="apt-gt-rate${onCls(i)}"${pickable ? ` data-guild-month="${period}" role="button" tabindex="0"` : ''} title="${v.src === 'import' ? '管報匯入的公會月報' : v.src === 'system' ? '系統計算（表單04/09、案件、公會意見）' : ''}"><span class="apt-gchip apt-gchip--${toneOf(v)}">${(v.rate * 100).toFixed(1)}%</span></td>`;
    };
    const cntCell = (v, i) => (v ? `<td class="apt-gt-cnt${onCls(i)}"><b>${v.err}</b><small>／${v.total}</small></td>` : `<td class="apt-gt-na${onCls(i)}"></td>`);
    const diffCell = (a, b, i) => {
      const d = diffPt(a, b);
      return d == null
        ? `<td class="apt-gt-na${onCls(i)}"></td>`
        : `<td class="apt-gt-diff ${d > 0.05 ? 'is-up' : d < -0.05 ? 'is-down' : ''}${onCls(i)}">${diffText(d).replace(' pt', '').replace(' ', '')}</td>`;
    };
    const table = `<table class="apt-gt">
        <colgroup><col style="width:${((geo.padL / geo.width) * 100).toFixed(2)}%">${months.map(() => `<col style="width:${gwPct.toFixed(3)}%">`).join('')}<col style="width:${((geo.padR / 2 / geo.width) * 100).toFixed(2)}%"><col style="width:${((geo.padR / 2 / geo.width) * 100).toFixed(2)}%"></colgroup>
        <thead><tr><th></th>${months
          .map((m, i) => {
            const p = guildPeriodOf(cur.year, m);
            const can = m <= cur.month;
            return `<th class="apt-gt-m${onCls(i)}"${can ? ` data-guild-month="${p}" role="button" tabindex="0"` : ''}>${m}月</th>`;
          })
          .join('')}<th class="apt-gt-sum">1～${cur.month} 月<br>累計</th><th class="apt-gt-sum">全年</th></tr></thead>
        <tbody>
          <tr class="apt-gt-cur"><th><i style="background:${C_CUR}"></i>本期 ${cur.year}<small>${k.short}良率</small></th>${months.map((m, i) => rateCell(curVals[i], guildPeriodOf(cur.year, m), i)).join('')}${rateCell(curSum)}${rateCell(curSum)}</tr>
          <tr class="apt-gt-cur apt-gt-sub"><th><small>${k.errText}／總件數</small></th>${months.map((m, i) => cntCell(curVals[i], i)).join('')}${cntCell(curSum)}${cntCell(curSum)}</tr>
          <tr class="apt-gt-prev"><th><i style="background:${C_PREV}"></i>同期 ${cur.year - 1}<small>${k.short}良率</small></th>${months.map((m, i) => rateCell(prevVals[i], guildPeriodOf(cur.year - 1, m), i)).join('')}${rateCell(prevSum)}${rateCell(prevYear)}</tr>
          <tr class="apt-gt-prev apt-gt-sub"><th><small>${k.errText}／總件數</small></th>${months.map((m, i) => cntCell(prevVals[i], i)).join('')}${cntCell(prevSum)}${cntCell(prevYear)}</tr>
          <tr class="apt-gt-vs"><th>較同期<small>百分點</small></th>${months.map((m, i) => diffCell(curVals[i], prevVals[i], i)).join('')}${diffCell(curSum, prevSum)}<td class="apt-gt-na"></td></tr>
        </tbody>
      </table>`;
    const zoomBtn = (which) =>
      `<button type="button" class="apt-guild-zoom${wide ? ' is-on' : ''}" data-guild-wide="${wide ? '' : which}" title="${wide ? '折線圖與缺失類別左右並排' : '放大成整列寬（另一張排到下面）'}">${wide ? '⇆ 改回並排' : '⤢ 放大'}</button>`;
    const sumChips = `<span class="apt-guild-sum"><small>1～${cur.month} 月累計</small>
        <b style="color:${C_CUR}">本期 ${curSum ? `${(curSum.rate * 100).toFixed(1)}%` : '-'}</b>
        <b style="color:${C_PREV}">同期 ${prevSum ? `${(prevSum.rate * 100).toFixed(1)}%` : '-'}</b>
        ${sumDiff == null ? '' : `<em class="${sumDiff >= 0 ? 'is-up' : 'is-down'}">${diffText(sumDiff)}</em>`}</span>`;
    const plot = hasData
      ? `<div class="apt-guild-card">
          <div class="apt-guild-bar">
            <span class="apt-guild-pill">${k.short}良率</span>
            ${multi ? `<span class="apt-guild-scope${city ? ' is-city' : ''}">${esc(city || groupName)}${city ? `<button type="button" data-guild-city="${esc(city)}" title="回到${esc(groupName)}">✕ 回到${esc(groupName)}</button>` : ''}</span>` : ''}
            <span class="apt-guild-keys">
              <span><i class="is-goal"></i>目標 ${Math.round(k.goal * 100)}%</span>
              <span><i class="is-line" style="background:${C_CUR}"></i>本期 ${cur.year}</span>
              <span><i class="is-line is-thin" style="background:${C_PREV}"></i>同期 ${cur.year - 1}</span>
            </span>
            ${wide ? '<small>點月份看該月缺失類別</small>' : sumChips}
            ${zoomBtn('trend')}
          </div>
          <div class="apt-guild-plot${wide ? '' : ' is-duo'}"><div class="apt-guild-plot-in">${chart}${wide ? table : ''}</div></div>
          ${wide ? '' : '<p class="apt-guild-hint">點圖上的月份，右邊的缺失類別會換成那個月</p>'}
        </div>`
      : '<p class="apt-empty">今年和去年都還沒有資料，請到後台「公會意見」頁匯入公會月報</p>';
    const tableOpen = !!state.guildTableOpen;
    const tableBox = hasData && !wide
      ? `<div class="apt-guild-tbl${tableOpen ? ' is-open' : ''}">
          <button type="button" class="apt-guild-tbl-btn" data-guild-table aria-expanded="${tableOpen}">
            <span>📊 每月數字表</span><small>每月良率、${k.errText}／總件數、較同期</small><b>${tableOpen ? '收合 ▴' : '展開 ▾'}</b>
          </button>
          ${tableOpen ? `<div class="apt-guild-plot"><div class="apt-guild-plot-in">${table}</div></div>` : ''}
        </div>`
      : '';
    const yearPeriods = months.map((m) => guildPeriodOf(cur.year, m)).filter((p) => p >= GUILD_SYS_START && p <= cur.guild);
    const catPeriods = sel === 'year' ? yearPeriods : [sel];
    const cats = guildCats(open.kind, catPeriods, regions);
    const selText = sel === 'year' ? `${cur.year} 年累計（${GUILD_SYS_START} 起）` : `公會期數 ${sel}`;
    const catBody = cats.months
      ? guildCatsHtml(open.kind, cats, { compact: !wide, all: !!state.guildCatsAll })
      : `<p class="apt-gpie-none">${sel !== 'year' && sel < GUILD_SYS_START ? `${esc(sel)} 是管報匯入的月報，只有總數，沒有逐筆意見可以分類（缺失類別從 ${GUILD_SYS_START} 起才有）` : '這段期間還沒有公會意見資料'}</p>`;
    const catCard = `<div class="apt-guild-cats">
        <div class="apt-guild-cats-head">
          <h5>🧩 ${k.short}缺失類別<small>${esc(selText)}</small></h5>
          <span class="apt-guild-cats-tools">
            <span class="apt-guild-cats-tabs">
              <button type="button" class="${sel !== 'year' ? 'is-on' : ''}" data-guild-month="${sel !== 'year' ? sel : cur.guild}">單月</button>
              <button type="button" class="${sel === 'year' ? 'is-on' : ''}" data-guild-month="year">今年累計</button>
            </span>
            ${hasData ? zoomBtn('cats') : ''}
          </span>
        </div>
        ${catBody}
      </div>`;
    const notes = [];
    if (gy.error) notes.push(`公會月報讀取失敗：${gy.error}`);
    if (gy.sysErr) notes.push(`部分月份系統資料讀取失敗：${gy.sysErr}`);
    const duo = hasData
      ? `<div class="apt-guild-duo${wide ? ' is-wide' : ''}">${wide === 'cats' ? `${catCard}${plot}` : `${plot}${catCard}`}</div>${tableBox}`
      : `${plot}${catCard}`;
    return wrap(`${cityBoard}${duo}
      <p class="apt-sub-note">良率＝（總件數 − ${k.errText}件數）÷ 總件數，目標 ${Math.round(k.goal * 100)}%；${k.op === 'case' ? '審件總件數＝起租已生效案件（四期＋增辦四期＋五期），包租案件的包租、轉租兩張合約同地址只算一件；' : '清冊總件數＝表單04＋09（四期＋增辦四期＋五期）；'}退件／意見依媒合編號去重。${GUILD_SYS_START} 起由系統計算（同上方卡片），更早的月份與同期取自管報「各都良率總表」（全台與各縣市，後台「公會意見」頁匯入；新竹、嘉義含市與縣），兩者都有時以匯入的為準。滑鼠停在良率上可看資料來源。${notes.length ? `<br><span class="apt-bad">${esc(notes.join('；'))}</span>` : ''}</p>`);
  }

  /** 組長週報：全部組長＝全區；選了組長＝該組組員與負責地區 */
  function leaderGauges(range, scope) {
    const inScope = (s) => (scope.names ? scope.names.includes(s.name) : s.leader === scope.leader);
    const staff = (state.sb?.staff || []).filter((s) => Core.isOnDuty(s) && s.kind !== '工讀生' && (!scope || inScope(s)));
    const regions = scope ? scopeRegions(scope) : ['全區'];
    const who = !scope ? '全區' : scope.label ? esc(scope.label) : `${esc(scope.leader)} 組${scope.areas?.length ? `（${esc(scope.areas.join('・'))}）` : ''}`;
    const boss = state.tab === 'area' ? '區主管' : '組長';
    return `<h4 class="apt-sec-title">本月品質良率<small>${who} · ${scope ? `點上方「看全部${boss}」回到全區` : `點上方${boss}看該區`}</small></h4>
      ${qualityGauges(range, { names: scope ? staff.map((s) => s.name) : null, regions, regionText: scope ? regions.join('・') : '', scopeName: scope ? scope.short || scopeLabel(scope) : '', noCityBoard: state.tab === 'weekly', manager: state.tab === 'area' && scope?.leader ? scope.leader : '' })}`;
  }

  /* ---------- 案件繳交稽核：應繳＝起租日在該週（週五～週四）的已生效合約；行政逐件打勾＝已繳 ---------- */

  /** 繳交以日曆月計（不是業績月） */
  function leaseMonth(range) {
    const last = new Date(range.year, range.month, 0).getDate();
    const ym = `${range.year}-${String(range.month).padStart(2, '0')}`;
    return { start: `${ym}-01`, end: `${ym}-${last}` };
  }

  function leaseMonthKey(range) {
    return `${range.year}-${String(range.month).padStart(2, '0')}`;
  }

  function setLeaseDues(lz, list) {
    lz.dues = new Map(
      (list || []).map((d) => [d.region, { due: String(d.due || '').slice(0, 10), caseDue: String(d.caseDue || '').slice(0, 10), by: d.by || '', at: d.at || '' }])
    );
  }

  /** due＝清冊繳交日、caseDue＝案件繳交日 */
  const LEASE_DUE_KINDS = [
    { key: 'due', label: '清冊', icon: '📋' },
    { key: 'caseDue', label: '案件', icon: '📁' }
  ];

  async function saveLeaseDue(range, cellKey, value) {
    const lz = state.lease;
    if (!lz || lz.dueSaving) return;
    const [g, k] = cellKey.split('|');
    const cur = lz.dues.get(g) || {};
    if ((cur[k] || '') === (value || '')) {
      state.leaseDueCell = null;
      render();
      return;
    }
    const kind = LEASE_DUE_KINDS.find((x) => x.key === k);
    const dues = [{ region: g, due: k === 'due' ? value : cur.due || '', caseDue: k === 'caseDue' ? value : cur.caseDue || '' }];
    lz.dueSaving = cellKey;
    render();
    try {
      const res = await window.skyfunAuth.rpc('admin_points_lease_due_set', { p_token: token(), p_month: leaseMonthKey(range), p_dues: dues });
      if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      setLeaseDues(lz, res.dues);
      lz.dueError = '';
      state.leaseDueCell = null;
      setMsg(`${g} ${range.month} 月${kind?.label || ''}繳交日${value ? '已儲存' : '已清除'}。`, 'ok');
    } catch (e) {
      setMsg(`繳交日沒有存到：${e.message || e}`, 'err');
    }
    lz.dueSaving = false;
    render();
  }

  /** 清冊進度：每月各地區要完成的表單（key 與資料庫 admin_points_roster_progress.item 相同） */
  const ROSTER_ITEMS = [
    { key: 'f4', label: '表4' },
    { key: 'f7', label: '表7' },
    { key: 'f9', label: '表9' },
    { key: 'f8', label: '表8' },
    { key: 'f10', label: '表10' },
    { key: 'f11', label: '表11' },
    { key: 'f12', label: '表12' },
    { key: 'f13', label: '表13' },
    { key: 'escrow', label: '租押金專戶' },
    { key: 'att6', label: '附表單6 教育訓練' }
  ];

  const CHECKLIST_PERIODS = [
    { key: '4', label: '4期' },
    { key: '4-1', label: '4-1期' },
    { key: '5', label: '5期' }
  ];

  /** progress 的 key：地區|期別|表單 */
  function setRosterProgress(lz, list) {
    lz.progress = new Map((list || []).map((p) => [`${p.region}|${p.period}|${p.item}`, { by: p.by || '', at: p.at || '' }]));
    lz.progError = '';
  }

  const rosterDone = (lz, g, period) => ROSTER_ITEMS.filter((it) => lz.progress.has(`${g}|${period}|${it.key}`)).length;

  async function saveRosterProgress(range, cellKey, done) {
    const lz = state.lease;
    if (!lz || lz.progSaving) return;
    const [region, period, item] = cellKey.split('|');
    lz.progSaving = cellKey;
    render();
    try {
      const res = await window.skyfunAuth.rpc('admin_points_roster_progress_set', { p_token: token(), p_month: leaseMonthKey(range), p_region: region, p_period: period, p_item: item, p_done: done });
      if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      setRosterProgress(lz, res.items);
      setMsg('');
    } catch (e) {
      setMsg(`清冊進度沒有存到：${e.message || e}`, 'err');
    }
    lz.progSaving = '';
    render();
  }

  /** 繳交日格子（點了改成日期輸入框）：清冊／案件繳交日共用 */
  function leaseDueCellHtml(lz, g, k, label) {
    const key = `${g}|${k}`;
    const value = lz.dues.get(g)?.[k] || '';
    const name = `${g}${label}繳交日`;
    if (lz.dueSaving === key) return '<span class="apt-lease-due-none">儲存中…</span>';
    if (state.leaseDueCell === key) {
      return `<span class="apt-lease-due-editing">
          <input type="date" data-lease-due-input="${esc(key)}" value="${esc(value)}" aria-label="${esc(name)}" />
          ${value ? `<button type="button" class="apt-lease-due-clear" data-lease-due-clear="${esc(key)}" title="清除" aria-label="清除${esc(name)}">✕</button>` : ''}
        </span>`;
    }
    let shown = '<span class="apt-lease-due-none">未填</span>';
    if (value) {
      const wd = '日一二三四五六'[new Date(`${value}T00:00:00`).getDay()];
      shown = `<b class="${value < Core.isoDate(new Date()) ? 'is-past' : ''}">${value.slice(5).replace('-', '/')}（${wd}）</b>`;
    }
    return `<button type="button" class="apt-lease-due-cell" data-lease-due-cell="${esc(key)}" title="點擊修改${esc(name)}"${lz.dueSaving ? ' disabled' : ''}>${shown}<i aria-hidden="true">✏️</i></button>`;
  }

  function openLeaseDueCell(cellKey) {
    state.leaseDueCell = cellKey;
    render();
    const input = document.querySelector(`[data-lease-due-input="${CSS.escape(cellKey)}"]`);
    if (!input) return;
    input.focus();
    try { input.showPicker?.(); } catch { /* 部分瀏覽器需使用者手勢才可開啟 */ }
  }

  /** 包租案件有包租、轉租兩張合約：同縣市同租賃地址只算一件（已打勾的那張優先），其他張的媒合編號記在 sameAddr */
  function dedupeLeaseRows(rows, checks) {
    const keyOf = (r) => {
      const a = String(r.address || '').normalize('NFKC').replace(/\s+/g, '').replace(/臺/g, '台');
      return a ? `${String(r.city || '').replace(/臺/g, '台')}|${a}` : `#${r.id}`;
    };
    const out = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      const cur = out.get(k);
      if (!cur) out.set(k, { ...r, sameAddr: [] });
      else if (checks.has(String(r.id)) && !checks.has(String(cur.id))) out.set(k, { ...r, sameAddr: [...cur.sameAddr, cur.no || ''] });
      else cur.sameAddr.push(r.no || '');
    }
    return [...out.values()];
  }

  async function loadLease(range) {
    const lz = { key: `${range.year}-${range.month}`, loading: true, rows: [], checks: new Map(), saving: '', dues: new Map(), dueSaving: false, progress: new Map(), progSaving: '' };
    state.lease = lz;
    const { start, end } = leaseMonth(range);
    try {
      const [data, ck, dues, prog] = await Promise.all([
        fetchWorker('/admin-points/lease-starts', '應繳案件', { start, end }),
        window.skyfunAuth.rpc('admin_points_lease_checks', { p_token: token(), p_start: start, p_end: end }),
        window.skyfunAuth.rpc('admin_points_lease_dues', { p_token: token(), p_month: leaseMonthKey(range) }).catch((e) => ({ ok: false, error: String(e.message || e) })),
        window.skyfunAuth.rpc('admin_points_roster_progress', { p_token: token(), p_month: leaseMonthKey(range) }).catch((e) => ({ ok: false, error: String(e.message || e) }))
      ]);
      if (!ck?.ok) throw new Error(ck?.error || '繳交打勾紀錄讀取失敗');
      if (dues?.ok) setLeaseDues(lz, dues.dues);
      else lz.dueError = dues?.error || '繳交日讀取失敗';
      if (prog?.ok) setRosterProgress(lz, prog.items);
      else lz.progError = prog?.error || '清冊進度讀取失敗';
      lz.checks = new Map((ck.checks || []).map((c) => [String(c.id), c]));
      lz.offices = data.offices || [];
      lz.rows = dedupeLeaseRows(Core.rowsFromPayload(data), lz.checks).sort((a, b) => (a.leaseStart < b.leaseStart ? -1 : a.leaseStart > b.leaseStart ? 1 : 0));
    } catch (e) {
      lz.error = String(e.message || e);
    }
    lz.loading = false;
    if (state.lease === lz && isWeeklyTab()) render();
  }

  async function putLeaseCheck(lz, row, checked) {
    const id = String(row.id);
    const res = await window.skyfunAuth.rpc('admin_points_lease_check', {
      p_token: token(),
      p_id: id,
      p_no: row.no || '',
      p_region: row.region || '',
      p_lease_start: row.leaseStart || null,
      p_checked: checked
    });
    if (!res?.ok) throw new Error(res?.error || '儲存失敗');
    if (checked) lz.checks.set(id, { id, by: res.by, at: res.at });
    else lz.checks.delete(id);
  }

  async function saveLeaseCheck(id, checked) {
    const lz = state.lease;
    const row = lz?.rows.find((r) => String(r.id) === id);
    if (!row || lz.saving) return;
    lz.saving = id;
    render();
    try {
      await putLeaseCheck(lz, row, checked);
      setMsg('');
    } catch (e) {
      setMsg(`繳交打勾沒有存到：${e.message || e}`, 'err');
    }
    lz.saving = '';
    render();
  }

  async function saveStaffProject(name, project, el) {
    const staff = (state.sb?.staff || []).find((s) => s.name === name);
    if (!staff || !token()) return;
    if (!Core.canEditProject(myName())) {
      window.alert('只有黃怡婷、邱奕棋、簡為倢可以變更專案任務');
      return;
    }
    const prev = staff.project || '';
    const next = Core.formatProjects(Core.parseProjects(project));
    if (next === Core.formatProjects(Core.parseProjects(prev))) return;
    const boxes = el ? [...el.querySelectorAll('input[type="checkbox"]')] : [];
    boxes.forEach((b) => { b.disabled = true; });
    try {
      const res = await window.skyfunAuth.rpc('admin_points_staff_set_project', {
        p_token: token(),
        p_name: name,
        p_project: next
      });
      if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      staff.project = next;
      setMsg(`已更新 ${name} 的專案任務`, 'ok');
      render();
    } catch (e) {
      if (el) {
        const prevSet = new Set(Core.parseProjects(prev));
        boxes.forEach((b) => { b.checked = prevSet.has(b.value); });
      }
      setMsg(`專案任務沒有存到：${e.message || e}`, 'err');
      window.alert(`專案任務儲存失敗：${e.message || e}`);
    } finally {
      boxes.forEach((b) => { b.disabled = false; });
    }
  }

  /** 一鍵打勾／一鍵取消：逐件存（同單件打勾），中途失敗就停，已存的保留 */
  async function saveLeaseCheckAll(ids, checked = true) {
    const lz = state.lease;
    if (!lz || lz.saving) return;
    const rows = ids.map((id) => lz.rows.find((r) => String(r.id) === id)).filter((r) => r && lz.checks.has(String(r.id)) !== checked);
    if (!rows.length) return;
    const verb = checked ? '打勾' : '取消打勾';
    if (!window.confirm(checked ? `把這 ${rows.length} 件全部打勾為「已繳」？會記錄你是打勾人員。` : `把這 ${rows.length} 件全部取消打勾、改回「未繳」？原本的打勾人員與時間會清掉。`)) return;
    let done = 0;
    let err = '';
    lz.bulkMode = checked ? 'check' : 'clear';
    for (const row of rows) {
      lz.saving = String(row.id);
      lz.bulk = `${done}／${rows.length}`;
      render();
      try {
        await putLeaseCheck(lz, row, checked);
        done++;
      } catch (e) {
        err = String(e.message || e);
        break;
      }
    }
    lz.saving = '';
    lz.bulk = '';
    lz.bulkMode = '';
    if (err) setMsg(`一鍵${verb}只存到 ${done}／${rows.length} 件：${err}`, 'err');
    else setMsg(checked ? `已把 ${done} 件打勾為已繳。` : `已把 ${done} 件取消打勾，改回未繳。`, 'ok');
    render();
  }

  /** 全部組長＝本業績月全區；選了組長＝可選週次，各地區一個圓環，點地區打勾（明細插在該列卡片下方） */
  function leaseSection(range, scope) {
    const CH = window.AdminPointsCharts;
    const regions = scope ? scopeRegions(scope) : ['全區'];
    if (state.lease?.key !== `${range.year}-${range.month}`) loadLease(range).catch((e) => console.warn('應繳件數', e));
    const lz = state.lease;
    const short = (d) => d.slice(5).replace('-', '/');
    const period = leaseMonth(range);
    const periodText = `${range.month} 月 ${short(period.start)}～${short(period.end)}`;
    const inPeriod = (r) => period && r.leaseStart >= period.start && r.leaseStart <= period.end;
    const rowsOf = (list) => (lz?.rows || []).filter((r) => inPeriod(r) && (!list || list.includes(r.region)));
    const stat = (rows) => {
      const paid = rows.filter((r) => lz.checks.has(String(r.id))).length;
      return { due: rows.length, paid, rate: rows.length ? paid / rows.length : null };
    };
    const tone = (rate) => (rate == null ? C_ALL : rate >= 1 ? '#16a34a' : rate >= 0.9 ? '#f59e0b' : '#dc2626');
    const ring = (x) =>
      CH.donut({ value: x.rate == null ? null : x.rate * 100, text: x.rate == null ? '-' : x.rate >= 1 ? '100%' : `${(x.rate * 100).toFixed(1)}%`, sub: '目標 100%', color: tone(x.rate) });
    const metaOf = (x) => (x.due ? `已繳 <b>${x.paid}</b>／應繳 <b>${x.due}</b> 件${x.due > x.paid ? `・未繳 <b class="apt-bad">${x.due - x.paid}</b>` : ''}` : '這段期間沒有應繳案件');
    const card = (label, x, note, attrs, active) => `<${attrs ? 'button type="button"' : 'div'} class="apt-gauge${attrs ? ' apt-gauge--pick' : ' apt-gauge--wide'}${active ? ' is-active' : ''}"${attrs || ''}>
        <span class="apt-gauge-ring">${ring(x)}</span>
        <span class="apt-gauge-text">
          <span class="apt-gauge-label">${label}</span>
          <span class="apt-gauge-meta">${metaOf(x)}</span>
          <small>${note}</small>
        </span>
      </${attrs ? 'button' : 'div'}>`;
    const areaName = scope ? scopeLabel(scope) : '';
    const byOffice = !!(scope && state.tab === 'area' && scope.offices);
    const unit = byOffice ? '營業處' : '地區';
    const title = `<h4 class="apt-sec-title">應繳件數・繳交率<small>${scope ? `${esc(areaName)} · ${range.month} 月整月，點${unit}看明細並打勾` : `全區 · 點上方${state.tab === 'area' ? '區主管' : '組長'}可看各${state.tab === 'area' ? '營業處' : '地區'}明細並打勾`}</small>${LEASE_FOLD_BTN}</h4>`;
    const notes = `<p class="apt-sub-note">應繳＝起租日落在當月的已生效合約，依物件縣市分區；包租案件的包租、轉租兩張合約同地址，只算一件。${byOffice ? `營業處＝該案在媒合管理的「代管營業處」（與公會審件良率同一口徑）；只算這一區的營業處；代管是公司／租賃管理部等非「○○處」時，依物件縣市顯示「台中租管部」等地區租管部；沒有應繳的營業處不列。` : ''}繳交率＝已打勾件數 ÷ 應繳件數。以日曆月計（1 號～月底，不是業績月）。</p>`;
    if (!lz || lz.loading) return `${title}<p class="apt-sub-note apt-loading">讀取應繳案件中…</p>`;
    if (lz.error) return `${title}<p class="apt-bad">應繳案件讀取失敗：${esc(lz.error)}</p>`;
    if (!scope) return `${title}<div class="apt-gauges">${card(`全區 ${range.month} 月應繳件數`, stat(rowsOf(null)), periodText)}</div>${notes}`;

    const dueOf = (g, k) => lz.dues.get(g)?.[k] || '';
    const dueCell = (g) =>
      LEASE_DUE_KINDS.filter((k) => k.key === 'caseDue')
        .map((k) => `<span class="apt-lease-rg-due apt-lease-rg-due--${k.key}"><small>${k.icon} ${k.label}繳交日</small>${leaseDueCellHtml(lz, g, k.key, k.label)}</span>`)
        .join('');
    const og = byOffice ? leaseOfficeGroups(rowsOf(regions), scope.leader) : null;
    const groups = og?.groups || regions.map((g) => ({ key: g, rows: rowsOf([g]) }));
    if (state.leaseRegion && !groups.some((g) => g.key === state.leaseRegion)) state.leaseRegion = '';
    const open = state.leaseRegion;
    const openGroup = groups.find((g) => g.key === open);
    const cols = Math.max(1, groups.length <= 4 ? groups.length : Math.ceil(groups.length / 2));
    const tileList = groups.map(
        (g) => `<div class="apt-lease-rg${open === g.key ? ' is-active' : ''}">
          <button type="button" class="apt-lease-rg-pick" data-lease-region="${esc(g.key)}" aria-expanded="${open === g.key}">
            <span class="apt-lease-rg-ring">${ring(stat(g.rows))}</span><b>${esc(g.key)}</b>
            ${byOffice ? `<small class="apt-lease-rg-count">應繳 ${g.rows.length} 件</small>` : ''}
            <i class="apt-lease-rg-chev" aria-hidden="true"></i>
          </button>
          ${byOffice ? '' : `<span class="apt-lease-rg-dues">${dueCell(g.key)}</span>`}
        </div>`
      );
    const officeNote = og?.error ? `<p class="apt-bad">讀不到代管營業處，先依縣市顯示：${esc(og.error)}</p>` : '';
    const dueStrip = byOffice
      ? `<div class="apt-lease-duestrip">${regions.map((g) => `<div class="apt-lease-duestrip-item"><b>${esc(g)}</b>${dueCell(g)}</div>`).join('')}</div>`
      : '';
    const total = stat(og?.rows || rowsOf(regions));
    const detailMeta = (g) =>
      `${metaOf(stat(g.rows))}${byOffice ? '' : LEASE_DUE_KINDS.map((k) => `・${k.label}繳交日 ${dueOf(g.key, k.key) ? `<b>${short(dueOf(g.key, k.key))}</b>` : '未填'}`).join('')}`;
    if (openGroup) {
      const i = groups.indexOf(openGroup);
      const rowEnd = Math.min(groups.length, (Math.floor(i / cols) + 1) * cols);
      const caret = (((i % cols) + 0.5) / cols) * 100;
      tileList.splice(
        rowEnd,
        0,
        `<div class="apt-lease-inline" style="--caret:${caret.toFixed(2)}%">${leaseDetail(openGroup.key, openGroup.rows, periodText, detailMeta(openGroup))}</div>`
      );
    }
    const regionTiles = tileList.join('') || `<p class="apt-empty">${byOffice ? '這個月沒有應繳案件' : '沒有營業處'}</p>`;
    const html = `${title}
      <div class="apt-lease-total">
        <div class="apt-lease-total-row">
        <div class="apt-gauge apt-lease-total-head">
          <span class="apt-gauge-ring">${ring(total)}</span>
          <span class="apt-gauge-text">
            <span class="apt-gauge-label">${esc(areaName || `${scope.leader} 組`)}合計</span>
            <span class="apt-gauge-meta">${metaOf(total)}</span>
            <small>${periodText} · 含 ${esc(regions.join('・'))}</small>
          </span>
        </div>
        <div class="apt-lease-regions${byOffice ? ' apt-lease-regions--office' : ''}" data-lease-grid style="grid-template-columns:repeat(${cols}, minmax(0, 1fr))">${regionTiles}</div>
        </div>
        ${officeNote}${dueStrip}
      </div>
      ${notes}`;
    return html;
  }

  const LEASE_FOLD_BTN = '<button type="button" class="apt-fold-btn" data-lease-fold aria-expanded="true" title="收起應繳件數與繳交日">收起 ▴</button>';

  /** 應繳件數＋繳交日收起時：一行摘要（整月） */
  function leaseFoldedStrip(range, scope) {
    if (state.lease?.key !== `${range.year}-${range.month}`) loadLease(range).catch((e) => console.warn('應繳件數', e));
    const lz = state.lease;
    let chips = '<span class="apt-fold-chip">讀取中…</span>';
    if (lz && !lz.loading && !lz.error) {
      const regions = scope ? scopeRegions(scope) : null;
      const m = leaseMonth(range);
      let rows = (lz.rows || []).filter((r) => r.leaseStart >= m.start && r.leaseStart <= m.end && (!regions || regions.includes(r.region)));
      if (scope && state.tab === 'area' && scope.offices && rows.some((r) => r.office)) rows = areaOwnRows(rows, scope.leader);
      const paid = rows.filter((r) => lz.checks.has(String(r.id))).length;
      const rate = rows.length ? paid / rows.length : null;
      const dueRegions = regions || Core.kpiRegionsOfAreas(['北區', '中區', '南區']);
      chips = `<span class="apt-fold-chip">📮 繳交率 <b class="${rate == null ? '' : rate >= 1 ? 'is-good' : 'is-bad'}">${rate == null ? '-' : `${(rate * 100).toFixed(1)}%`}</b>（已繳 ${paid}／應繳 ${rows.length}）</span>
        ${LEASE_DUE_KINDS.map((k) => {
          const filled = dueRegions.filter((g) => lz.dues.get(g)?.[k.key]).length;
          return `<span class="apt-fold-chip">${k.icon} ${k.label}繳交日 已填 <b class="${filled === dueRegions.length ? 'is-good' : 'is-bad'}">${filled}／${dueRegions.length}</b></span>`;
        }).join('')}`;
      if (regions) {
        const all = regions.length * ROSTER_ITEMS.length * CHECKLIST_PERIODS.length;
        const done = regions.reduce((s, g) => s + CHECKLIST_PERIODS.reduce((t, p) => t + rosterDone(lz, g, p.key), 0), 0);
        chips += `<span class="apt-fold-chip">✅ 清冊進度 <b class="${done === all ? 'is-good' : 'is-bad'}">${done}／${all}</b></span>`;
      }
    }
    return `<section class="apt-block apt-block--lease apt-block--folded">
        <h4 class="apt-sec-title">應繳件數・繳交日<small>${scope ? esc(scopeLabel(scope)) : '全區'} · ${range.month} 月</small>
          <span class="apt-fold-chips">${chips}</span>
          <button type="button" class="apt-fold-btn" data-lease-fold aria-expanded="false">展開 ▾</button></h4>
      </section>`;
  }

  /** 應繳件數右邊：各地區本月的清冊／案件繳交日（行政手填）；scope＝null 為全區，依北中南分組（areaGroups 可改分組） */
  function leaseDueSection(range, scope, areaGroups) {
    const groups = (scope
      ? [{ area: '', list: scopeRegions(scope) }]
      : areaGroups || ['北區', '中區', '南區'].map((a) => ({ area: a, list: Core.kpiRegionsOfAreas([a]) }))
    ).filter((x) => x.list.length);
    const regions = groups.flatMap((x) => x.list);
    const lz = state.lease;
    const title = `<h4 class="apt-sec-title">清冊／案件繳交日<small>${scope ? '' : '全區 · '}${range.month} 月 · 各地區行政手填</small>${LEASE_FOLD_BTN}</h4>`;
    if (!lz || lz.loading) return `${title}<p class="apt-sub-note apt-loading">讀取中…</p>`;
    if (!regions.length) return `${title}<p class="apt-empty">這組對不到地區</p>`;
    lz.dueRegions = regions;
    const dueOf = (g, k) => lz.dues.get(g)?.[k] || '';
    const cell = (g, k, label) => leaseDueCellHtml(lz, g, k, label);
    const kind = LEASE_DUE_KINDS.find((k) => k.key === state.leaseDueKind) || LEASE_DUE_KINDS[0];
    const kinds = `<div class="apt-lease-due-kinds" role="tablist" aria-label="繳交日種類">${LEASE_DUE_KINDS.map((k) => {
      const on = k.key === kind.key;
      const filled = regions.filter((g) => dueOf(g, k.key)).length;
      return `<button type="button" role="tab" class="apt-lease-due-kind apt-lease-due-kind--${k.key}${on ? ' is-on' : ''}" data-lease-due-kind="${k.key}" aria-selected="${on}">${k.icon} ${k.label}繳交日<small>已填 ${filled}／${regions.length}</small></button>`;
    }).join('')}</div>`;
    const item = (g) => `<li${state.leaseRegion === g ? ' class="is-active"' : ''}><b>${esc(g)}</b>${cell(g, kind.key, kind.label)}</li>`;
    /** 各區排成同樣列數（地區多的區分成多欄），三區高度一致、不留白 */
    const rowsPer = scope ? Math.ceil(regions.length / (regions.length > 4 ? 2 : 1)) : Math.max(1, Math.ceil(Math.max(...groups.map((x) => x.list.length)) / 2));
    const colsOf = (n) => Math.max(1, Math.ceil(n / rowsPer));
    const listOf = (list, rows = rowsPer) =>
      `<ul class="apt-lease-due-list" style="--cols:${colsOf(list.length)};--rows:${rows}">${list.map(item).join('')}</ul>`;
    /** 只有一兩個地區的區（南區、高雄）疊在同一欄，其他區的欄位才夠寬 */
    const stacks = [];
    for (const x of groups) {
      const last = stacks[stacks.length - 1];
      const single = (y) => colsOf(y.list.length) === 1;
      if (last && single(x) && last.every(single) && last.reduce((s, y) => s + y.list.length, 0) + x.list.length <= rowsPer) last.push(x);
      else stacks.push([x]);
    }
    const areaCard = (x, rows) =>
      `<div class="apt-lease-due-area apt-lease-due-group--${AREA_TONE[x.area] || 'none'}"><h5>${esc(x.area)}<small>${x.list.length} 區</small></h5>${listOf(x.list, rows)}</div>`;
    const tables = scope
      ? listOf(regions)
      : `<div class="apt-lease-due-areas" style="grid-template-columns:${stacks.map((st) => `minmax(0, ${Math.max(...st.map((x) => colsOf(x.list.length)))}fr)`).join(' ')}">${stacks
          .map((st) => (st.length === 1 ? areaCard(st[0], rowsPer) : `<div class="apt-lease-due-stack">${st.map((x) => areaCard(x, x.list.length)).join('')}</div>`))
          .join('')}</div>`;
    const lastSet = [...lz.dues.values()].filter((d) => d.by).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    return `${title}
      ${kinds}
      <div class="apt-lease-due-box apt-lease-due-box--${kind.key}${state.leaseDueCell ? ' is-editing' : ''}">
        <div class="apt-lease-due-body" role="tabpanel">${tables}</div>
        <div class="apt-lease-due-foot">
          <small>點日期即可修改，選好自動儲存（Esc 取消）。${lastSet ? `最後由 ${esc(lastSet.by)} 更新` : '還沒有人填寫'}</small>
        </div>
        ${lz.dueError ? `<p class="apt-bad">繳交日讀取失敗：${esc(lz.dueError)}</p>` : ''}
      </div>`;
  }

  /**
   * 選了組長／區主管時，應繳件數右邊改成清冊進度：先看各地區圓環（三期合計）＋清冊繳交日，
   * 點地區再看該地區各期的圓環與表單打勾（表單 × 期別）
   */
  function rosterProgressSection(range, scope) {
    const CH = window.AdminPointsCharts;
    const regions = scopeRegions(scope);
    const lz = state.lease;
    const title = `<h4 class="apt-sec-title">清冊進度<small>${range.month} 月 · ${state.rosterRegion ? '完成請在後面打勾' : '點地區看各期並打勾'}</small>${LEASE_FOLD_BTN}</h4>`;
    if (!lz || lz.loading) return `${title}<p class="apt-sub-note apt-loading">讀取中…</p>`;
    if (!regions.length) return `${title}<p class="apt-empty">這組對不到地區</p>`;
    if (state.rosterRegion && !regions.includes(state.rosterRegion)) state.rosterRegion = '';
    const when = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      return `${Core.isoDate(d).slice(5).replace('-', '/')} ${d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
    };
    const per = ROSTER_ITEMS.length;
    const allOf = CHECKLIST_PERIODS.length * per;
    const doneAll = (g) => CHECKLIST_PERIODS.reduce((s, p) => s + rosterDone(lz, g, p.key), 0);
    const tone = (rate) => (rate >= 1 ? '#16a34a' : rate >= 0.5 ? '#0d9488' : rate > 0 ? '#f59e0b' : C_ALL);
    const ring = (done, all, sub) => CH.donut({ value: (done / all) * 100, text: `${done}／${all}`, sub, color: tone(done / all) });
    const dueCell = (g) => `<span class="apt-lease-rg-due apt-lease-rg-due--due"><small>📋 清冊繳交日</small>${leaseDueCellHtml(lz, g, 'due', '清冊')}</span>`;
    const lastOf = (list) => [...lz.progress.entries()].filter(([k]) => list.includes(k.split('|')[0])).map(([, v]) => v).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    const err = lz.progError ? `<p class="apt-bad">清冊進度讀取失敗：${esc(lz.progError)}</p>` : '';
    const g = state.rosterRegion;

    if (!g) {
      const tiles = regions
        .map((r) => {
          const n = doneAll(r);
          return `<div class="apt-lease-rg apt-roster-rg">
            <button type="button" class="apt-lease-rg-pick" data-roster-region="${esc(r)}" title="看${esc(r)}各期清冊進度並打勾">
              <span class="apt-lease-rg-ring">${ring(n, allOf, '完成')}</span><b>${esc(r)}</b>
              <span class="apt-roster-rg-pers">${CHECKLIST_PERIODS.map((p) => {
                const d = rosterDone(lz, r, p.key);
                return `<i class="${d === per ? 'is-good' : ''}">${p.label} ${d}／${per}</i>`;
              }).join('')}</span>
            </button>
            <span class="apt-lease-rg-dues">${dueCell(r)}</span>
          </div>`;
        })
        .join('');
      const done = regions.reduce((s, r) => s + doneAll(r), 0);
      const last = lastOf(regions);
      return `${title}
        <div class="apt-lease-due-box apt-roster-box">
          <div class="apt-lease-regions apt-roster-regions" style="grid-template-columns:repeat(${regions.length <= 4 ? regions.length : Math.ceil(regions.length / 2)}, minmax(0, 1fr))">${tiles}</div>
          <div class="apt-lease-due-foot">
            <small>圓環＝4期、4-1期、5期合計完成項數；共完成 <b>${done}／${regions.length * allOf}</b>。點地區看各期並打勾，清冊繳交日點日期即可修改。${last ? `最後由 ${esc(last.by)} 更新` : '還沒有人打勾'}</small>
          </div>
          ${err}
        </div>`;
    }

    const head = CHECKLIST_PERIODS.map((p) => {
      const d = rosterDone(lz, g, p.key);
      return `<div class="apt-roster-per${d === per ? ' is-good' : ''}"><span class="apt-roster-per-ring">${ring(d, per, '完成')}</span><b>${esc(p.label)}</b></div>`;
    }).join('');
    const body = ROSTER_ITEMS.map((it) => {
      const cells = CHECKLIST_PERIODS.map((p) => {
        const key = `${g}|${p.key}|${it.key}`;
        const x = lz.progress.get(key);
        const busy = lz.progSaving === key;
        const tip = x ? `${x.by || ''} ${when(x.at)} 打勾` : `${g} ${p.label} ${it.label} 未完成`;
        return `<td class="${x ? 'is-done' : ''}"><label class="apt-roster-tick" title="${esc(tip)}"><input type="checkbox" data-roster-check="${esc(key)}"${x ? ' checked' : ''}${lz.progSaving ? ' disabled' : ''} aria-label="${esc(`${g} ${p.label} ${it.label}`)}" />${busy ? '<small>儲存中…</small>' : ''}</label></td>`;
      }).join('');
      return `<tr><th>${esc(it.label)}</th>${cells}</tr>`;
    }).join('');
    const last = lastOf([g]);
    return `${title}
      <div class="apt-lease-due-box apt-roster-box">
        <div class="apt-roster-detail-head">
          <button type="button" class="apt-btn-lite" data-roster-region="">← 全部地區</button>
          <b>${esc(g)}</b><small>三期合計 ${doneAll(g)}／${allOf}</small>
          ${dueCell(g)}
        </div>
        <div class="apt-roster-pers">${head}</div>
        <div class="apt-table-wrap"><table class="apt-roster-table">
          <thead><tr><th>表單</th>${CHECKLIST_PERIODS.map((p) => `<th><b>${esc(p.label)}</b><small class="${rosterDone(lz, g, p.key) === per ? 'is-good' : ''}">${rosterDone(lz, g, p.key)}／${per}</small></th>`).join('')}</tr></thead>
          <tbody>${body}</tbody>
        </table></div>
        <div class="apt-lease-due-foot">
          <small>勾選即自動儲存，會記錄打勾人與時間（游標移到勾選框可看）。${last ? `最後由 ${esc(last.by)} 更新` : '還沒有人打勾'}</small>
        </div>
        ${err}
      </div>`;
  }

  function leaseDetail(region, rows, periodText, meta) {
    const lz = state.lease;
    const when = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      return `${Core.isoDate(d).replace(/-/g, '/')} ${d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
    };
    const body = rows
      .map((r) => {
        const id = String(r.id);
        const c = lz.checks.get(id);
        const busy = lz.saving === id;
        return `<tr class="${c ? 'is-paid' : ''}">
          <td><label class="apt-lease-tick"><input type="checkbox" data-lease-check="${esc(id)}"${c ? ' checked' : ''}${lz.saving ? ' disabled' : ''} />${busy ? '儲存中…' : c ? '已繳' : '未繳'}</label></td>
          <td>${esc(r.no || '')}${r.sameAddr?.length ? `<small class="apt-lease-same" title="同地址的其他合約（包租／轉租），只算一件">＋${esc(r.sameAddr.filter(Boolean).join('、') || `${r.sameAddr.length} 張`)}</small>` : ''}</td>
          <td class="apt-lease-addr">${esc(r.address || '')}</td>
          <td>${esc((r.leaseStart || '').replace(/-/g, '/'))}</td>
          <td>${c ? esc(c.by || '') : ''}</td>
          <td>${c ? esc(when(c.at)) : ''}</td>
        </tr>`;
      })
      .join('');
    const unpaid = rows.map((r) => String(r.id)).filter((id) => !lz.checks.has(id));
    const paid = rows.map((r) => String(r.id)).filter((id) => lz.checks.has(id));
    const tickBtn = unpaid.length
      ? `<button type="button" class="apt-lease-all" data-lease-all="${esc(unpaid.join(','))}"${lz.saving ? ' disabled' : ''}>${lz.bulk && lz.bulkMode === 'check' ? `打勾中 ${lz.bulk}…` : `✓ 一鍵全部打勾（${unpaid.length} 件未繳）`}</button>`
      : rows.length
        ? '<span class="apt-lease-alldone">✓ 全部已繳</span>'
        : '';
    const clearBtn = rows.length
      ? `<button type="button" class="apt-lease-clear" data-lease-clear="${esc(paid.join(','))}"${lz.saving || !paid.length ? ' disabled' : ''}${paid.length ? '' : ' title="還沒有打勾的案件"'}>${lz.bulk && lz.bulkMode === 'clear' ? `取消中 ${lz.bulk}…` : `✕ 一鍵全部取消（${paid.length} 件已繳）`}</button>`
      : '';
    const allBtn = tickBtn + clearBtn;
    const closeBtn = (cls) =>
      `<button type="button" class="${cls}" data-lease-region="${esc(region)}" aria-label="收起${esc(region)}明細">收起<i class="apt-lease-rg-chev is-up" aria-hidden="true"></i></button>`;
    return `<div class="apt-lease-detail">
        <div class="apt-lease-dhead">
          <div class="apt-lease-dtitle">
            <b>${esc(region)}</b>
            <span class="apt-lease-detail-meta">${meta || ''}</span>
            <small>${periodText} · 打勾＝已繳交，會記錄打勾人員與時間</small>
          </div>
          <div class="apt-lease-dactions">${allBtn}${closeBtn('apt-lease-close')}</div>
        </div>
        <div class="apt-table-wrap"><table class="apt-table apt-lease-table">
          <thead><tr><th>繳交</th><th>媒合編號</th><th>地址</th><th>起租日</th><th>打勾人員</th><th>打勾日期</th></tr></thead>
          <tbody>${body || '<tr><td colspan="6" class="apt-empty">這段期間沒有應繳案件</td></tr>'}</tbody>
        </table></div>
        ${rows.length > 8 ? `<div class="apt-lease-dfoot">${closeBtn('apt-lease-close apt-lease-close--foot')}</div>` : ''}
      </div>`;
  }

  /** 個人績效：內部良率看自己的抽查；公會審件／清冊依合約「複審通過」的審核者算到個人 */
  function personGauges(range, name) {
    const st = (state.sb?.staff || []).find((s) => s.name === name);
    const region = Core.kpiRegionOfStaff(st?.region);
    return `<h4 class="apt-sec-title">本月品質良率<small>內部審件良率是自己的抽查結果；公會審件／清冊良率依合約「複審通過」的審核者算到個人（審件＝我複審的起租案件，清冊＝表單04／09 裡我複審過的合約；四期＋增辦四期＋五期加總）</small></h4>
      ${personQuality(range, name, region)}`;
  }

  const AREA_TONE = { 北區: 'north', 中區: 'mid', 南區: 'south', 高雄: 'kh', 東部及離島: 'east' };

  function areaPills(areas) {
    return areas.map((a) => `<i class="apt-area apt-area--${AREA_TONE[a] || 'east'}">${esc(a)}</i>`).join('');
  }

  /** 週報上方：選了組長→大卡顯示區域與管理縣市；全部組長→各組長一覽，點一下切換 */
  function leaderBanner(scope, all) {
    if (scope) {
      return `<div class="apt-leader-card apt-leader-card--${AREA_TONE[scope.areas?.[0]] || 'none'}">
          <div class="apt-leader-who">
            <span class="apt-leader-kicker">目前檢視組長</span>
            <b>${esc(scope.leader)}</b>
            <small>組員 ${scope.members} 人（在職、不含工讀生）</small>
          </div>
          <div class="apt-leader-scope">
            <div class="apt-leader-line"><span>負責區域</span>${scope.areas.length ? areaPills(scope.areas) : '<em>人力明細沒有部別</em>'}${scope.regions.length ? `<small>部別：${scope.regions.map(esc).join('、')}</small>` : ''}</div>
            <div class="apt-leader-line"><span>管理縣市</span><span class="apt-leader-cities">${scope.cities.length ? scope.cities.map((c) => `<i>${esc(c)}</i>`).join('') : '<em>-</em>'}</span></div>
          </div>
          <button type="button" class="apt-btn-lite" data-pick-leader="">看全部組長</button>
        </div>`;
    }
    if (!all.length) return '';
    return `<div class="apt-leader-list" style="--n:${all.length}">
        ${all
          .map(
            (x) => `<button type="button" class="apt-leader-chip apt-leader-chip--${AREA_TONE[x.areas[0]] || 'none'}" data-pick-leader="${esc(x.leader)}">
              <b>${esc(x.leader)}</b>${areaPills(x.areas)}<small>${x.cities.length ? x.cities.map(esc).join('、') : '未設定部別'}</small>
            </button>`
          )
          .join('')}
      </div>`;
  }

  const SPOT_NODES = [
    { key: 'obj', label: '物審' },
    { key: 'tenant', label: '房客' },
    { key: 'pre', label: '預審' }
  ];
  const SPOT_NODE = new Map(SPOT_NODES.map((n) => [n.key, n.label]));
  const SPOT_REPAIR = '修繕審核';
  const SPOT_TERM = '解約審核';
  const EXPENSE_TYPE = { 0: '修繕', 1: '保險費', 3: '房東公證費', 4: '房客公證費', 5: '業者公證費' };

  /** 星鴻審核單件網址（抽查用）：必須用案件 targetId（物件／房客／合約），不能用審核時間紀錄 id */
  function spotCaseUrl(row) {
    if (row?.repair) {
      const id = row.id;
      if (id == null || id === '') return '';
      return `https://skyfunsystem.com/Expenses/ExpensesApplication?id=${encodeURIComponent(id)}&mode=view`;
    }
    const id = row?.targetId;
    if (id == null || id === '') return '';
    const q = encodeURIComponent(id);
    if (row.type === 'object') return `https://skyfunsystem.com/Audit/Audit_Object?id=${q}`;
    if (row.type === 'tenant') return `https://skyfunsystem.com/Audit/Audit_Tenant?id=${q}`;
    if (row.type === 'contract') return `https://skyfunsystem.com/Audit/Audit_Contrat?id=${q}`;
    return '';
  }

  function spotUrlByTarget(node, type, targetId) {
    const tid = String(targetId == null ? '' : targetId).trim();
    if (!tid) return '';
    const q = encodeURIComponent(tid);
    const n = String(node || '');
    const t = String(type || '');
    if (n === SPOT_REPAIR || t === 'expense' || t === 'repair') {
      return `https://skyfunsystem.com/Expenses/ExpensesApplication?id=${q}&mode=view`;
    }
    if (n === '物審' || t === 'object') return `https://skyfunsystem.com/Audit/Audit_Object?id=${q}`;
    if (n === '房客' || t === 'tenant') return `https://skyfunsystem.com/Audit/Audit_Tenant?id=${q}`;
    if (n === '預審' || n === SPOT_TERM || n.includes('解約') || t === 'contract') {
      return `https://skyfunsystem.com/Audit/Audit_Contrat?id=${q}`;
    }
    return '';
  }

  /**
   * 已存名單也可能是舊網址。
   * 注意：key 的 a:xxx 是「審核時間紀錄 id」，不能拿去開 Audit_*；
   * 正確案件編號在 item.targetId，或抽查當下存好的 item.url。
   */
  function spotItemUrl(item) {
    if (!item) return '';
    const rebuilt = spotUrlByTarget(item.node, item.type, item.targetId);
    if (rebuilt) return rebuilt;

    let u = String(item.url || '').trim();
    if (u) {
      u = u.replace('/Object/ObjectData?id=', '/Audit/Audit_Object?id=');
      u = u.replace('/Tenant/TenantData?id=', '/Audit/Audit_Tenant?id=');
      if (/\/Audit\/Audit_(Object|Tenant|Contrat)\?id=/.test(u) || /\/Expenses\/ExpensesApplication\?id=/.test(u)) {
        return u;
      }
    }

    const key = String(item.key || '');
    const m = key.match(/^([eat]):(.+)$/);
    if (!m) return u || '';
    const kind = m[1];
    const id = m[2];
    /* e／t 的 key 本身就是補助／解約案件 id；a 是審核紀錄 id，不能組審核頁 */
    if (kind === 'e') return `https://skyfunsystem.com/Expenses/ExpensesApplication?id=${encodeURIComponent(id)}&mode=view`;
    if (kind === 't') return `https://skyfunsystem.com/Audit/Audit_Contrat?id=${encodeURIComponent(id)}`;
    return u || '';
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    }
  }

  function randIndex(n) {
    if (window.crypto?.getRandomValues) {
      const a = new Uint32Array(1);
      window.crypto.getRandomValues(a);
      return a[0] % n;
    }
    return Math.floor(Math.random() * n);
  }

  function spotStaff() {
    return (state.sb?.staff || [])
      .filter((s) => Core.isOnDuty(s) && s.kind !== '工讀生' && s.leader === state.leader)
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }

  function spotLeaders() {
    return Core.spotLeadersFor(myName(), leaderOrder(state.sb?.staff));
  }

  /** 組長下拉順序：北→中→南（同 leaderScopes），沒有在職組員的組長排最後 */
  function leaderOrder(staff) {
    const byArea = Core.leaderScopes(staff || []).map((x) => x.leader);
    const rest = [...new Set((staff || []).map((s) => s.leader).filter(Boolean))]
      .filter((l) => !byArea.includes(l))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    return [...byArea, ...rest];
  }

  /** 今天已存的抽查名單（每天每組每個業績月一份，存在 Supabase） */
  async function loadSpotDraws() {
    const day = Core.isoDate(new Date());
    if (state.spotDraws?.day === day) return;
    state.spotDraws = { day, loading: true, list: [] };
    try {
      const res = await window.skyfunAuth.rpc('admin_points_spot_draws', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '讀取失敗');
      state.spotDraws = { day, list: res.draws || [] };
    } catch (e) {
      state.spotDraws = { day, list: [], error: String(e.message || e) };
    }
    if (state.tab === 'spot') render();
  }

  /** 抽查日（每週固定兩天，後台可改）與每位組長本週進度 */
  async function loadSpotWeek() {
    const day = Core.isoDate(new Date());
    if (state.spotWeek?.day === day) return;
    state.spotWeek = { day, loading: true };
    try {
      const res = await window.skyfunAuth.rpc('admin_points_spot_week', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '讀取失敗');
      state.spotWeek = { day, days: res.days || [], leaders: res.leaders || [] };
    } catch (e) {
      state.spotWeek = { day, error: String(e.message || e) };
    }
    if (state.tab === 'spot') render();
  }

  function spotWeekNote() {
    const w = state.spotWeek;
    if (!w || w.loading || w.error || !w.days?.length) return '';
    const names = ['一', '二', '三', '四', '五', '六', '日'];
    const dow = ((new Date().getDay() + 6) % 7) + 1;
    const dayText = w.days.map((d) => `週${names[d - 1]}`).join('、');
    const me = (w.leaders || []).find((x) => x.leader === state.leader);
    if (!me) return `<p class="apt-spot-week">每週抽查 ${w.days.length} 次：${esc(dayText)}。沒做完的組長每天 09:30 會收到 LINE 提醒。</p>`;
    const today = w.days.includes(dow) && !me.drawnToday;
    const behind = me.done < me.due;
    const tone = today || behind || me.unjudged ? 'is-todo' : 'is-done';
    const bits = [
      `本週已抽 <b>${me.done}</b> 次／到今天應抽 <b>${me.due}</b> 次`,
      today ? '<b>今天是抽查日</b>' : '',
      me.unjudged ? `還有 <b>${me.unjudged}</b> 件沒判定` : ''
    ].filter(Boolean);
    return `<p class="apt-spot-week ${tone}">每週抽查 ${w.days.length} 次（${esc(dayText)}）· ${bits.join(' · ')}${tone === 'is-done' ? ' · 本週進度 ✓' : ''}<small>沒做完每天 09:30 會用 LINE 提醒組長</small></p>`;
  }

  function currentSpot() {
    if (state.spot && state.spot.leader === state.leader) return state.spot;
    const d = (state.spotDraws?.list || []).find((x) => x.leader === state.leader && x.month === state.monthKey);
    return d ? { leader: d.leader, items: d.items || [], missing: d.missing || [], createdBy: d.createdBy, createdAt: d.createdAt, saved: true } : null;
  }

  /**
   * 所選組長底下每位在職行政，各從「前一天」的物審／房客／預審／修繕審核／解約審核抽一件。
   * 前一天＝今天以前、這組最近一個有審核紀錄的日子（週一沒有週日紀錄時就是上週五）。
   */
  async function drawSpot() {
    if (!state.leader) {
      setMsg('請先選組長。', 'warn');
      return;
    }
    if (currentSpot()?.saved && !window.confirm('今天這組已經抽過了，重新抽會換掉今天的名單（已判定的結果仍會留在抽查紀錄）。確定要重抽？')) return;
    const range = state.meta?.range;
    const today = Core.isoDate(new Date());
    const inRange = (r) => range && r.date >= range.start && r.date <= range.end && r.date < today;
    const team = spotStaff();
    const pools = team.map((person) => {
      const mine = (r) => String(r.auditor || '').trim() === person.name;
      const audits = (state.auditRows || []).filter((r) => inRange(r) && mine(r) && SPOT_NODE.has(Core.durationNode(r)));
      const repairs = (state.expenseRows || []).filter((r) => inRange(r) && mine(r)).map((r) => ({ ...r, repair: true }));
      const terms = (state.termRows || []).filter((r) => inRange(r) && mine(r)).map((r) => ({ ...r, type: 'contract', targetId: r.id, term: true }));
      return { person, pool: [...audits, ...repairs, ...terms] };
    });
    const day = pools.flatMap((p) => p.pool.map((r) => r.date)).sort().pop();
    if (!day) {
      setMsg('這組在這個業績月、今天以前沒有物審、房客、預審、修繕審核或解約審核紀錄，沒有可以抽的案件（業績月第一天請切到上個業績月抽）。', 'warn');
      return;
    }
    const items = [];
    const missing = [];
    pools.forEach(({ person, pool: all }) => {
      const pool = all.filter((r) => r.date === day);
      if (!pool.length) {
        missing.push(person.name);
        return;
      }
      const row = pool[randIndex(pool.length)];
      const kind = row.repair ? EXPENSE_TYPE[row.type] : row.term ? `${String(row.contractType || '').trim()}解約` : '';
      const targetId = row.repair || row.term ? row.id : row.targetId;
      const caseType = row.repair ? 'expense' : row.term ? 'contract' : String(row.type || '');
      items.push({
        key: `${row.repair ? 'e' : row.term ? 't' : 'a'}:${row.id}`,
        targetId: targetId == null ? '' : String(targetId),
        type: caseType,
        date: row.date,
        name: person.name,
        node: row.repair ? SPOT_REPAIR : row.term ? SPOT_TERM : SPOT_NODE.get(Core.durationNode(row)),
        caseName: [kind && kind !== '修繕' ? kind : '', String(row.name || '').trim()].filter(Boolean).join(' · '),
        no: String(row.no || '').trim(),
        time: row.repair ? row.date.replace(/-/g, '/') : String(row.time || '').replace('T', ' ').slice(0, 16),
        url: spotCaseUrl(row),
        search: false
      });
    });
    const leader = state.leader;
    const month = state.monthKey;
    state.spot = { leader, items, missing, saving: true };
    state.spotEdit = {};
    render();
    try {
      const res = await window.skyfunAuth.rpc('admin_points_spot_draw_save', {
        p_token: token(),
        p_month: month,
        p_leader: leader,
        p_items: items,
        p_missing: missing
      });
      if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      const list = (state.spotDraws?.list || []).filter((x) => !(x.leader === leader && x.month === month));
      list.push({ month, leader, items, missing, createdBy: res.createdBy, createdAt: res.createdAt });
      state.spotDraws = { ...(state.spotDraws || {}), day: Core.isoDate(new Date()), list };
      if (state.spot?.leader === leader) state.spot = null;
      state.spotWeek = null;
      setMsg('');
    } catch (e) {
      if (state.spot?.leader === leader) state.spot = { leader, items, missing, unsaved: true };
      setMsg(`抽查名單沒有存到，關掉頁面後會不見：${e.message || e}`, 'err');
    }
    render();
  }

  function canJudgeSpot() {
    const me = myName();
    return !!me && (Core.isSupervisor(me) || me === state.leader);
  }

  /** 抽查紀錄依「案件日期」歸業績月；抽到上月案件時要一併帶上月抽查，否則判定後下面像沒寫入 */
  async function ensureSpotExtraChecks() {
    const opts = monthOptions();
    const idx = opts.findIndex((m) => `${m.year}-${m.month}` === state.monthKey);
    const prev = idx >= 0 ? opts[idx + 1] : null;
    if (!prev) {
      state.spotChecksExtra = { key: '', checks: [] };
      return;
    }
    const prevKey = `${prev.year}-${prev.month}`;
    if (state.spotChecksExtra?.key === prevKey && Array.isArray(state.spotChecksExtra.checks)) return;
    state.spotChecksExtra = { key: prevKey, loading: true, checks: [] };
    try {
      const data = await fetchSupabase(prev);
      state.spotChecksExtra = {
        key: prevKey,
        checks: (data.checks || []).filter((c) => c.spotKey)
      };
    } catch (e) {
      state.spotChecksExtra = { key: prevKey, checks: [], error: String(e.message || e) };
    }
    if (state.tab === 'spot') render();
  }

  function allSpotChecks() {
    const map = new Map();
    for (const c of state.sb?.checks || []) {
      if (!c) continue;
      map.set(c.spotKey ? `k:${c.spotKey}` : `id:${c.id}`, c);
    }
    for (const c of state.spotChecksExtra?.checks || []) {
      if (!c) continue;
      const key = c.spotKey ? `k:${c.spotKey}` : `id:${c.id}`;
      if (!map.has(key)) map.set(key, c);
    }
    return [...map.values()];
  }

  function spotResult(key) {
    return allSpotChecks().find((c) => c.spotKey === key) || null;
  }

  function spotReason(note) {
    const m = String(note || '').match(/未通過：(.*)$/);
    return m ? m[1] : '';
  }

  function spotVerdict(s, i) {
    const saved = spotResult(s.key);
    const mode = state.spotEdit?.[i];
    if (saved && !mode) {
      const pass = saved.correct > 0;
      return `<span class="apt-spot-res ${pass ? 'is-pass' : 'is-fail'}">${pass ? '✅ 通過' : `❌ 未通過：${esc(spotReason(saved.note))}`}</span>${
        canJudgeSpot() ? ` <button type="button" class="apt-btn-lite" data-spot-redo="${i}">改判</button>` : ''
      }`;
    }
    if (!canJudgeSpot()) return '<span class="apt-sub-note">只有組長可以判定</span>';
    if (mode === 'fail') {
      return `<span class="apt-spot-fail">
          <input type="text" id="apt-spot-reason-${i}" maxlength="150" placeholder="未通過原因（必填）" />
          <button type="button" class="apt-btn" data-spot-send="${i}">送出</button>
          <button type="button" class="apt-btn-lite" data-spot-cancel="${i}">取消</button>
        </span>`;
    }
    return `<button type="button" class="apt-spot-pass" data-spot-pass="${i}">通過</button>
      <button type="button" class="apt-spot-nopass" data-spot-fail="${i}">未通過</button>`;
  }

  async function saveSpot(i, passed, reason) {
    const s = currentSpot()?.items?.[i];
    if (!s) return;
    try {
      const res = await window.skyfunAuth.rpc('admin_points_spot_check', {
        p_token: token(),
        p_name: s.name,
        p_date: s.date,
        p_key: s.key,
        p_node: s.node,
        p_case: [s.no, s.caseName].filter(Boolean).join(' '),
        p_passed: passed,
        p_reason: reason || ''
      });
      if (!res?.ok) throw new Error(res?.error || '儲存失敗');
      const row = { id: res.id, date: s.date, name: s.name, checked: 1, correct: passed ? 1 : 0, note: res.note, spotKey: s.key, spotNode: s.node, createdBy: myName() };
      const inMonth = state.meta?.range && s.date >= state.meta.range.start && s.date <= state.meta.range.end;
      if (inMonth || !state.meta?.range) {
        const checks = (state.sb.checks || []).filter((c) => c.spotKey !== s.key);
        checks.push(row);
        state.sb.checks = checks;
      } else {
        const extra = (state.spotChecksExtra?.checks || []).filter((c) => c.spotKey !== s.key);
        extra.push(row);
        state.spotChecksExtra = { ...(state.spotChecksExtra || {}), checks: extra };
      }
      state.spotWeek = null;
      delete state.spotEdit[i];
      const n = res.notice;
      if (n?.kind === 'fail') {
        if (n.recipients > 0) setMsg(`已用 LINE 通知 ${s.name}，他的工具箱首頁也會顯示這件未通過。`, 'ok');
        else setMsg(`${s.name}${n.error === 'LINE 尚未設定' ? '：LINE 尚未設定' : ' 還沒綁定 LINE'}，這次沒有推 LINE；未通過通知只會顯示在他的工具箱首頁。`, 'warn');
      } else if (n?.kind === 'cleared') {
        setMsg(`已改判通過，${s.name} 首頁的未通過通知已收起${n.recipients > 0 ? '，也用 LINE 補通知了' : ''}。`, 'ok');
      } else setMsg('');
    } catch (e) {
      setMsg(`抽查結果沒有存到：${e.message || e}`, 'err');
    }
    render();
  }

  function spotLog() {
    const names = spotStaff().map((s) => s.name);
    const list = monthSpotChecks(names);
    const range = state.meta?.range;
    const period = range
      ? `${range.year - 1911}/${String(range.month).padStart(2, '0')}（${String(range.start || '').slice(5)}～${String(range.end || '').slice(5)}）`
      : state.monthKey || '';
    if (!list.length) {
      return `<p class="apt-sub-note">本業績月（${esc(period)}）這組還沒有抽查紀錄。每件按「通過／未通過」當下就會寫入；若抽到其他業績月的案件，請切換上方業績月查看該月紀錄。</p>`;
    }
    const fail = list.filter((c) => !(c.correct > 0)).length;
    return `<h4 class="apt-sec-title">抽查紀錄<small>本業績月 ${esc(period)} · 共 ${list.length} 件 · 未通過 ${fail} 件 · 已計入審件良率</small></h4>
      <p class="apt-sub-note">跟上方業績月同一區間（每月 29 日至次月 28 日）。每件判定當下即寫入；抽到其他業績月的案件，請切換業績月查看。</p>
      <div class="apt-table-wrap"><table class="apt-table apt-spot-table">
        <thead><tr><th>案件日期</th><th>姓名</th><th>結果</th><th>登錄人</th></tr></thead>
        <tbody>${list
          .map(
            (c) => `<tr><td>${esc(c.date)}</td><td>${esc(c.name)}</td><td>${esc(String(c.note || '').replace(/^小組長抽查｜/, ''))}</td><td>${esc(c.createdBy)}</td></tr>`
          )
          .join('')}</tbody>
      </table></div>`;
  }

  function renderSpot() {
    if (!Core.canSpotCheck(myName())) return '<p class="apt-empty">小組長抽查只開放給處長與組長使用。</p>';
    const sb = state.sb || {};
    const leaders = spotLeaders();
    if (leaders.length === 1 && state.leader !== leaders[0]) state.leader = leaders[0];
    else if (state.leader && !leaders.includes(state.leader)) state.leader = '';
    if (state.spotDraws?.day !== Core.isoDate(new Date())) loadSpotDraws();
    if (state.spotWeek?.day !== Core.isoDate(new Date())) loadSpotWeek();
    ensureSpotExtraChecks();
    const scopes = new Map(Core.leaderScopes(sb.staff || []).map((x) => [x.leader, x]));
    const leaderOpts = (leaders.length === 1 ? leaders : ['', ...leaders])
      .map((l) => {
        const area = scopes.get(l)?.areas.join('・') || '';
        return `<option value="${esc(l)}"${l === state.leader ? ' selected' : ''}>${l ? `${esc(l)}${area ? `（${esc(area)}）` : ''}` : '請選組長'}</option>`;
      })
      .join('');
    const drawn = currentSpot();
    const rows = !drawn
      ? ''
      : (drawn.items || [])
            .map((s, i) => {
              const url = spotItemUrl(s);
              return `<tr>
          <td><b>${esc(s.name)}</b></td>
          <td><span class="apt-spot-node">${esc(s.node)}</span></td>
          <td>${esc([s.no, s.caseName].filter(Boolean).join(' · ') || '沒有案件名稱')}</td>
          <td>${esc(String(s.time || '').replace(/-/g, '/'))}</td>
          <td>${url ? `<a class="apt-spot-go" href="${esc(url)}" data-spot-copy="${esc(url)}" draggable="true" title="點一下複製網址；也可以把按鈕拖到已登入的星鴻分頁">複製網址</a>` : '沒有案件編號'}</td>
          <td class="apt-spot-verdict">${spotVerdict(s, i)}</td>
        </tr>`;
            })
            .join('') || `<tr><td colspan="6" class="apt-empty">這組沒有在職行政</td></tr>`;
    const days = [...new Set((drawn?.items || []).map((s) => s.date))];
    const spotDay = days.length === 1 ? days[0].replace(/-/g, '/') : '';
    const missing = drawn?.missing?.length
      ? `<p class="apt-sub-note">${spotDay ? `${esc(spotDay)} 沒有` : '沒有'}物審、房客、預審、修繕審核或解約審核紀錄：${drawn.missing.map(esc).join('、')}</p>`
      : '';
    const sd = state.spotDraws;
    const when = (iso) => (iso ? new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
    const status = !state.leader
      ? ''
      : drawn?.saving
        ? '<span class="apt-sub-note">儲存抽查名單中…</span>'
        : drawn?.unsaved
          ? '<span class="apt-bad">⚠ 這份名單沒有存到，關掉頁面會不見</span>'
          : drawn?.saved
            ? `<span class="apt-spot-saved">✓ 今天 ${esc(when(drawn.createdAt))} 由 ${esc(drawn.createdBy || '')} 抽出，已儲存，今天內打開都是這份</span>`
            : sd?.loading
              ? '<span class="apt-sub-note">讀取今天的抽查名單中…</span>'
              : sd?.error
                ? `<span class="apt-bad">今天的抽查名單讀取失敗：${esc(sd.error)}</span>`
                : '';
    const busy = sd?.loading || drawn?.saving;
    return `<div class="apt-sub-bar">
        <label class="${state.leader ? 'apt-leader-picked' : ''}">組長 <select id="apt-leader">${leaderOpts}</select></label>
        <button type="button" class="apt-btn" id="apt-spot"${busy ? ' disabled' : ''}>${drawn?.saved ? '重新抽查' : '抽查全部組員'}</button>
        ${spotDay ? `<span class="apt-spot-day">抽查日 ${esc(spotDay)}</span>` : ''}
        ${status}
      </div>
      ${state.leader ? spotWeekNote() : ''}
      <p class="apt-sub-note">抽前一天的案件：每位在職行政各從前一天審過的物審、房客、預審、修繕審核、解約審核抽一件（前一天＝今天以前最近一個有審核紀錄的日子，週一會抽上週五）。按「複製網址」再貼到已登入的星鴻分頁；也可以把按鈕直接拖到那個分頁上。物審→物件審核、房客→房客審核、修繕→該筆補助申請。看完按「通過」或「未通過」（要寫原因），每件當下就寫入抽查紀錄與審件良率，不必等全部審完；同一件改判會覆蓋原本結果。判「未通過」會立刻用 LINE 通知該行政（他要先綁定 LINE），並顯示在他的工具箱首頁；改判通過會收起通知。</p>
      ${drawn ? `<div class="apt-table-wrap"><table class="apt-table apt-spot-table">
        <thead><tr><th>姓名</th><th>節點</th><th>案件</th><th>審核時間</th><th></th><th>抽查結果</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>${missing}` : ''}
      ${state.leader ? spotLog() : ''}`;
  }

  function guideBoardSection(note) {
    if (!window.GuideExam) return '';
    return `<details class="apt-board-fold" data-apt-board-fold${state.examBoardOpen ? ' open' : ''}>
        <summary class="apt-sec-title">執行要點考試成績<small>${esc(note)}；處長、組長可在這裡追蹤每個人的進度</small></summary>
        <div id="guide-exam-board"></div>
      </details>`;
  }

  function activeStaff() {
    return (state.sb?.staff || []).filter((s) => Core.isOnDuty(s));
  }

  const NIL = '<span class="apt-nil">-</span>';
  const DURATION_DETAIL_LIMIT = 1000;
  const DURATION_LONG_SEC = 3600;

  function durationViewBar(view) {
    return `<div class="apt-sub-tabs apt-dur-tabs">
      <button type="button" class="apt-sub-tab${view === 'rank' ? ' is-active' : ''}" data-dur-view="rank">🏆 排名</button>
      <button type="button" class="apt-sub-tab${view === 'region' ? ' is-active' : ''}" data-dur-view="region">🗺️ 地區</button>
      <button type="button" class="apt-sub-tab${view === 'detail' ? ' is-active' : ''}" data-dur-view="detail">📋 耗時明細</button>
      <button type="button" class="apt-sub-tab${view === 'compare' ? ' is-active' : ''}" data-dur-view="compare">📈 與上月比較</button>
    </div>`;
  }

  function hms(t) {
    return String(t || '').slice(11, 19);
  }

  /** 欄位定義：value 回傳排序用的值（null 一律排最後）；dir 為第一次點擊的方向（1 由小到大），排序狀態 dir 為 0 時採用 */
  function sortedRows(table, cols, rows) {
    const s = state.durSorts[table];
    const col = cols.find((c) => c.key === s.key) || cols[0];
    if (s.key === col.key && !s.dir) s.dir = col.dir;
    const dir = s.key === col.key ? s.dir : col.dir;
    const val = (r) => col.value(r);
    const sorted = rows.slice().sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (typeof x === 'string') return x.localeCompare(y, 'zh-Hant') * dir;
      return (x - y) * dir;
    });
    let rank = 0;
    let prev;
    const ranks = sorted.map((r, i) => {
      const v = val(r);
      if (v == null) return '-';
      const key = typeof v === 'number' ? Math.round(v * 10) : v;
      if (key !== prev) rank = i + 1;
      prev = key;
      return rank;
    });
    return { sorted, ranks, col, dir };
  }

  function sortHead(table, cols, extraClass) {
    const s = state.durSorts[table];
    return cols
      .map((c) => {
        const active = s.key === c.key;
        const marks = c.marks || ['▲', '▼'];
        const arrow = active ? ` ${s.dir === 1 ? marks[0] : marks[1]}` : '';
        const cls = [c.num ? 'num' : '', 'apt-sortable', active ? 'is-sorted' : '', extraClass?.(c) || ''].filter(Boolean).join(' ');
        return `<th class="${cls}" data-dur-sort="${table}:${c.key}" title="點擊排序">${c.label}${arrow}${c.sub ? `<small>${c.sub}</small>` : ''}</th>`;
      })
      .join('');
  }

  /** tone：跟平均比，高 15% 以上紅、高 0–14% 黃、低 0–14% 白、低 15% 以上綠 */
  function statCols(nodes, fmt) {
    return [
      { key: 'avg', label: '平均耗時', sub: '全部節點', num: true, dir: 1, tone: true, cls: 'apt-total', value: (r) => r.avg, html: (r) => fmt(r.avg) || NIL },
      { key: 'count', label: '審核件數', num: true, dir: -1, value: (r) => r.count || null, html: (r) => String(r.count) },
      ...nodes.map((n) => ({
        key: n.key,
        label: n.label,
        sub: '平均／件數',
        num: true,
        dir: 1,
        tone: true,
        value: (r) => r.nodes[n.key].avg,
        html: (r) => {
          const x = r.nodes[n.key];
          return x.count ? `${fmt(x.avg)}<small>${x.count} 件</small>` : NIL;
        }
      }))
    ];
  }

  function toneClass(v, avg) {
    if (v == null || !avg) return '';
    const d = (v - avg) / avg;
    if (d >= 0.15) return 'apt-tone--red';
    if (d >= 0) return 'apt-tone--yellow';
    if (d > -0.15) return 'apt-tone--white';
    return 'apt-tone--green';
  }

  function statCell(col, r, base, focusKey) {
    const cls = ['num', col.cls, col.key === focusKey ? 'apt-col-focus' : '', base && col.tone ? toneClass(col.value(r), col.value(base)) : ''];
    return `<td class="${cls.filter(Boolean).join(' ')}"><span class="apt-cell">${col.html(r)}</span></td>`;
  }

  function rankBadge(rank) {
    if (typeof rank !== 'number') return rank;
    return rank <= 3 ? `<i class="apt-rank-badge apt-rank-badge--${rank}">${rank}</i>` : `<span class="apt-rank-num">${rank}</span>`;
  }

  /** 耗時數字粗體、單位縮小：「11 分 25 秒」 */
  function durFmt(sec) {
    const t = Core.formatDuration(sec);
    return t ? `<span class="apt-dur-v">${t.replace(/(\d+) (時|分|秒)/g, '<em>$1</em><u>$2</u>')}</span>` : '';
  }

  function toneRow(v, avg) {
    const t = toneClass(v, avg);
    return t ? ` class="apt-dur-row ${t.replace('apt-tone--', 'apt-dur-row--')}"` : ' class="apt-dur-row"';
  }

  function toneLegend(baseLabel) {
    return `<div class="apt-tone-legend">顏色跟「${baseLabel}」比：
      <span class="apt-tone-chip apt-tone--red">高 15% 以上</span>
      <span class="apt-tone-chip apt-tone--yellow">高 0–14%</span>
      <span class="apt-tone-chip apt-tone--white">低 0–14%</span>
      <span class="apt-tone-chip apt-tone--green">低 15% 以上</span>
    </div>`;
  }

  function renderDurationRank(rep, nodes) {
    const fmt = durFmt;
    const staff = new Map((state.sb?.staff || []).map((s) => [s.name, s]));
    const cols = [
      { key: 'name', label: '姓名', dir: 1, value: (r) => r.name },
      { key: 'region', label: '部別', dir: 1, value: (r) => staff.get(r.name)?.region || null },
      ...statCols(nodes, fmt)
    ];
    const focus = state.durSorts.rank.key;
    const fc = (key) => (key === focus ? ' class="apt-col-focus"' : '');
    const sections = GROUPS.map((g) => {
      const list = rep.people.filter((p) => p.group === g.key);
      if (g.key === '非行政' && !list.length) return '';
      const { sorted, ranks } = sortedRows('rank', cols, list);
      const rows = sorted
        .map(
          (p, i) => `<tr${toneRow(p.avg, rep.all.avg)}>
          <td class="apt-rank">${rankBadge(ranks[i])}</td>
          <td${fc('name')}><button type="button" class="apt-name" data-dur-person="${esc(p.name)}" title="看耗時明細">${esc(p.name)}</button></td>
          <td${fc('region')}>${staff.get(p.name)?.region ? `<span class="apt-dur-org">${esc(staff.get(p.name).region)}</span>` : ''}</td>
          ${cols.slice(2).map((c) => statCell(c, p, rep.all, focus)).join('')}
        </tr>`
        )
        .join('');
      return `<div class="apt-group-title">${g.key}<small>${list.length} 人</small></div>
      <div class="apt-table-wrap"><table class="apt-table apt-dur-table">
        <thead><tr><th>#</th>${sortHead('rank', cols)}</tr></thead>
        <tbody>
          <tr class="apt-dur-all"><td></td><td${fc('name')}>全體平均<small>比較基準</small></td><td${fc('region')}></td>${cols.slice(2).map((c) => statCell(c, rep.all, null, focus)).join('')}</tr>
          ${rows || `<tr><td colspan="${cols.length + 1}" class="apt-empty">本業績月沒有審核紀錄</td></tr>`}
        </tbody>
      </table></div>`;
    }).join('');
    const missing = rep.missing ? ` · ${rep.missing} 筆系統沒有耗時，未計入` : '';
    return `${durationViewBar('rank')}
      <div class="apt-sub-bar"><span class="apt-sub-note">點欄位標題就用那一欄排序，再點一次反過來；# 是目前排序的名次（同值同名次）；點姓名看耗時明細${missing}</span></div>
      ${toneLegend('全體平均')}
      ${sections}
      <p class="apt-sub-note">耗時取星鴻「審核時間紀錄」的耗時（開始審核到按下核准／退回／儲存）。節點依審核前狀態分：物審＝物件送審中；房客＝房客審核；預審＝預審中；複審＝複審中；產編＝待產編，依合約編號期別分四期（04、41）與五期（05）；實價登錄＝已生效 → 已生效。退回、儲存也各算一次審核。</p>`;
  }

  function renderDurationRegion(rep, nodes) {
    const fmt = durFmt;
    const cols = [
      {
        key: 'name',
        label: '地區',
        dir: 1,
        marks: ['北→南', '南→北'],
        value: (r) => (r.name === '地址不明' ? null : Core.cityRank(r.name))
      },
      ...statCols(nodes.filter((n) => n.key !== 'tenant'), fmt)
    ];
    const { sorted, ranks } = sortedRows('region', cols, rep.cities);
    const focus = state.durSorts.region.key;
    const fc = (key) => (key === focus ? ' class="apt-col-focus"' : '');
    const total = { count: 0, sec: 0, avg: null, nodes: {} };
    for (const n of nodes) total.nodes[n.key] = { count: 0, sec: 0, avg: null };
    for (const c of rep.cities) {
      total.count += c.count;
      total.sec += c.sec;
      for (const n of nodes) {
        total.nodes[n.key].count += c.nodes[n.key].count;
        total.nodes[n.key].sec += c.nodes[n.key].sec;
      }
    }
    total.avg = total.count ? total.sec / total.count : null;
    for (const n of Object.values(total.nodes)) n.avg = n.count ? n.sec / n.count : null;
    const rows = sorted
      .map(
        (c, i) => `<tr${toneRow(c.avg, total.avg)}>
          <td class="apt-rank">${rankBadge(ranks[i])}</td>
          <td${fc('name')}><button type="button" class="apt-name" data-dur-city="${esc(c.name)}" title="看這個地區的耗時明細">${esc(c.name)}</button></td>
          ${cols.slice(1).map((col) => statCell(col, c, total, focus)).join('')}
        </tr>`
      )
      .join('');
    return `${durationViewBar('region')}
      <div class="apt-sub-bar"><span class="apt-sub-note">依物件／合約地址的縣市，計算所有審核人審這個地區案件的平均耗時；點欄位標題排序，再點一次反過來；點地區看明細</span></div>
      ${toneLegend('全部地區')}
      <div class="apt-table-wrap"><table class="apt-table apt-dur-table">
        <thead><tr><th>#</th>${sortHead('region', cols)}</tr></thead>
        <tbody>
          <tr class="apt-dur-all"><td></td><td${fc('name')}>全部地區<small>比較基準</small></td>${cols.slice(1).map((col) => statCell(col, total, null, focus)).join('')}</tr>
          ${rows || `<tr><td colspan="${cols.length + 1}" class="apt-empty">本業績月沒有審核紀錄</td></tr>`}
        </tbody>
      </table></div>
      <p class="apt-sub-note">點「地區」可切換北→南、南→北（東部與離島排在最後）。房客審核只有房客姓名、沒有物件地址，不列入地區統計。地址抓不到縣市的歸在「地址不明」。</p>`;
  }

  function renderDurationDetail(rep, nodes) {
    const fmt = Core.formatDuration;
    const label = new Map(nodes.map((n) => [n.key, n.label]));
    const by = state.durBy;
    const who = state.durPerson;
    const city = state.durCity;
    const people = rep.people.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
    const personOpts = [`<option value=""${who ? '' : ' selected'}>全部人員</option>`]
      .concat(
        GROUPS.map((g) => {
          const list = people.filter((p) => p.group === g.key);
          if (!list.length) return '';
          return `<optgroup label="${g.key}">${list
            .map((p) => `<option value="${esc(p.name)}"${p.name === who ? ' selected' : ''}>${esc(p.name)}（${p.records.length}）</option>`)
            .join('')}</optgroup>`;
        })
      )
      .join('');
    const nodeOpts = [{ key: 'all', label: '全部節點' }, ...nodes]
      .map((n) => `<option value="${n.key}"${n.key === by ? ' selected' : ''}>${n.label}</option>`)
      .join('');
    const cityOpts = [`<option value=""${city ? '' : ' selected'}>全部地區</option>`]
      .concat(
        rep.cities
          .slice()
          .sort((a, b) => Core.cityRank(a.name) - Core.cityRank(b.name))
          .map((c) => `<option value="${esc(c.name)}"${c.name === city ? ' selected' : ''}>${esc(c.name)}（${c.count}）</option>`)
      )
      .join('');
    const records = people
      .filter((p) => !who || p.name === who)
      .flatMap((p) => p.records)
      .filter((r) => (by === 'all' || r.node === by) && (!city || r.city === city));
    const cols = [
      { key: 'time', label: '日期', dir: -1, value: (r) => String(r.time) },
      ...(who ? [] : [{ key: 'auditor', label: '審核人', dir: 1, value: (r) => r.auditor }]),
      { key: 'node', label: '節點', dir: 1, value: (r) => label.get(r.node) || r.node },
      { key: 'action', label: '動作', dir: 1, value: (r) => r.action },
      { key: 'status', label: '狀態', dir: 1, value: (r) => r.status },
      { key: 'no', label: '編號', dir: 1, value: (r) => r.no || null },
      { key: 'addr', label: '名稱', dir: 1, value: (r) => r.name || null },
      { key: 'start', label: '開始', num: true, dir: 1, value: (r) => r.start || null },
      { key: 'end', label: '完成', num: true, dir: 1, value: (r) => String(r.time) },
      { key: 'dur', label: '耗時', num: true, dir: -1, value: (r) => r.sec }
    ];
    const { sorted } = sortedRows('detail', cols, records);
    const secs = records.map((r) => r.sec);
    const stats = records.length
      ? `${records.length} 筆 · 平均 ${fmt(secs.reduce((a, b) => a + b, 0) / records.length)} · 最長 ${fmt(Math.max(...secs))} · 最短 ${fmt(Math.min(...secs))}`
      : '沒有紀錄';
    const shown = sorted.slice(0, DURATION_DETAIL_LIMIT);
    const rows = shown
      .map((r) => {
        const sameDay = String(r.start).slice(0, 10) === String(r.time).slice(0, 10);
        return `<tr>
          <td>${esc(String(r.time).slice(5, 10))}</td>
          ${who ? '' : `<td>${esc(r.auditor)}</td>`}
          <td>${esc(label.get(r.node) || r.node)}</td>
          <td>${esc(r.action)}</td>
          <td>${esc(r.status)}</td>
          <td>${r.no ? esc(r.no) : NIL}</td>
          <td>${esc(r.name)}</td>
          <td class="num">${r.start ? esc(sameDay ? hms(r.start) : String(r.start).slice(5, 16)) : NIL}</td>
          <td class="num">${esc(hms(r.time))}</td>
          <td class="num${r.sec >= DURATION_LONG_SEC ? ' apt-bad' : ''}">${durFmt(r.sec)}</td>
        </tr>`;
      })
      .join('');
    const more = sorted.length > shown.length ? `<p class="apt-sub-note">只顯示前 ${DURATION_DETAIL_LIMIT} 筆，請選人員、節點或地區縮小範圍。</p>` : '';
    return `${durationViewBar('detail')}
      <div class="apt-sub-bar">
        <label>人員 <select id="apt-dur-person">${personOpts}</select></label>
        <label>節點 <select id="apt-dur-by">${nodeOpts}</select></label>
        <label>地區 <select id="apt-dur-city">${cityOpts}</select></label>
        <span class="apt-sub-note">${stats}</span>
      </div>
      <div class="apt-table-wrap"><table class="apt-table apt-dur-table apt-dur-detail">
        <thead><tr>${sortHead('detail', cols)}</tr></thead>
        <tbody>${rows || `<tr><td colspan="${cols.length}" class="apt-empty">沒有符合的紀錄</td></tr>`}</tbody>
      </table></div>${more}
      <p class="apt-sub-note">點欄位標題排序，再點一次反過來。耗時超過 1 小時以紅字標示，多半是開著案件沒有馬上送出。開始時間若不在同一天會顯示日期。</p>`;
  }

  const prevPeriodOf = (period) => {
    const [y, m] = String(period).split('/').map(Number);
    return guildPeriodOf(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1);
  };

  /** 良率排名共用列：每人的案件良率（個人績效同算法）＋本業績月耗時 */
  function qualityRows(rep, period) {
    const staff = new Map((state.sb?.staff || []).map((s) => [s.name, s]));
    return rep.people.map((p) => {
      const q = personGuildStats(p.name, period).audit;
      return {
        name: p.name,
        group: p.group,
        region: staff.get(p.name)?.region || '',
        avg: p.avg,
        count: p.count || 0,
        rate: q?.rate ?? null,
        total: q?.total ?? null,
        err: q?.err ?? null,
        loading: !!q?.loading,
        error: q?.error || '',
        busy: !!q?.busy
      };
    });
  }

  const qualityChip = (rate) => (rate == null ? NIL : `<span class="apt-gchip apt-gchip--${rate >= 0.9 ? 'g' : rate >= 0.8 ? 'y' : 'r'}">${(rate * 100).toFixed(1)}%</span>`);

  /** 審件品質排名：個人績效的公會審件良率（案件良率）＋本業績月耗時，一張表同時看 */
  function renderDurationQuality(rep) {
    const range = state.meta.range;
    const period = prevGuild(range).guild;
    const bar = durationViewBar('quality');
    if (period < GUILD_SYS_START) {
      return `${bar}<p class="apt-sub-note">公會期數 ${GUILD_SYS_START} 起才有逐筆案件可以算個人案件良率（目前看的公會期數 ${esc(period)}）。</p>`;
    }
    const rows = qualityRows(rep, period);
    if (rows.some((r) => r.loading)) {
      return `${bar}<p class="apt-sub-note apt-loading">讀取公會期數 ${esc(period)} 的個人案件良率中…（要先對完複審人，約需數秒）</p>`;
    }
    const errRow = rows.find((r) => r.error);
    if (errRow) return `${bar}<p class="apt-bad">案件良率讀取失敗：${esc(errRow.error)}</p>`;
    const cols = [
      { key: 'name', label: '姓名', dir: 1, value: (r) => r.name },
      { key: 'region', label: '部別', dir: 1, value: (r) => r.region || null },
      { key: 'rate', label: '案件良率', sub: `公會期數 ${period}`, num: true, dir: -1, value: (r) => r.rate, html: (r) => (r.rate == null ? NIL : `<span class="apt-gchip apt-gchip--${r.rate >= 0.9 ? 'g' : r.rate >= 0.8 ? 'y' : 'r'}">${(r.rate * 100).toFixed(1)}%</span>`) },
      { key: 'total', label: '複審件數', num: true, dir: -1, value: (r) => r.total, html: (r) => (r.total == null ? NIL : String(r.total)) },
      { key: 'err', label: '被退件', num: true, dir: 1, value: (r) => r.err, html: (r) => (r.err == null ? NIL : r.err ? `<b class="apt-bad">${r.err}</b>` : '0') },
      { key: 'avg', label: '平均耗時', sub: '本業績月', num: true, dir: 1, value: (r) => r.avg, html: (r) => durFmt(r.avg) || NIL },
      { key: 'count', label: '審核件數', sub: '本業績月', num: true, dir: -1, value: (r) => r.count || null, html: (r) => String(r.count) }
    ];
    const focus = state.durSorts.quality.key;
    const fc = (key) => (key === focus ? ' class="apt-col-focus"' : '');
    const sections = GROUPS.map((g) => {
      const list = rows.filter((p) => p.group === g.key);
      if (g.key === '非行政' && !list.length) return '';
      const { sorted, ranks } = sortedRows('quality', cols, list);
      const body = sorted
        .map(
          (p, i) => `<tr>
          <td class="apt-rank">${rankBadge(ranks[i])}</td>
          <td${fc('name')}><button type="button" class="apt-name" data-dur-person="${esc(p.name)}" title="看耗時明細">${esc(p.name)}</button></td>
          <td${fc('region')}>${p.region ? `<span class="apt-dur-org">${esc(p.region)}</span>` : ''}</td>
          ${cols.slice(2).map((c) => `<td class="num${c.key === focus ? ' apt-col-focus' : ''}"><span class="apt-cell">${c.html(p)}</span></td>`).join('')}
        </tr>`
        )
        .join('');
      return `<div class="apt-group-title">${g.key}<small>${list.length} 人</small></div>
      <div class="apt-table-wrap"><table class="apt-table apt-dur-table">
        <thead><tr><th>#</th>${sortHead('quality', cols)}</tr></thead>
        <tbody>${body || `<tr><td colspan="${cols.length + 1}" class="apt-empty">本業績月沒有審核紀錄</td></tr>`}</tbody>
      </table></div>`;
    }).join('');
    const busy = rows.some((r) => r.busy) ? '複審人還在查詢中，數字會再增加；' : '';
    return `${bar}
      <div class="apt-sub-bar"><span class="apt-sub-note">案件良率＝個人績效「我的公會審件良率」同一套算法；點欄位標題排序，再點一次反過來；點姓名看耗時明細</span></div>
      ${sections}
      <p class="apt-sub-note">案件良率：公會期數 ${esc(period)}（上個月），我複審的起租案件中沒被公會退件的比例，退件依媒合編號去重只算第一筆，目標 90%。平均耗時與審核件數是本業績月的審核時間紀錄，跟良率的月份不同。${busy}</p>`;
  }

  /** 案件良率・地區：各地區（部別）的良率、件數與平均耗時 */
  function renderDurationQualityRegion(rep) {
    const range = state.meta.range;
    const period = prevGuild(range).guild;
    const bar = durationViewBar('quality-region');
    if (period < GUILD_SYS_START) return `${bar}<p class="apt-sub-note">公會期數 ${GUILD_SYS_START} 起才有逐筆案件（目前 ${esc(period)}）。</p>`;
    const sys = state.guildSys.get(period)?.data;
    if (!sys) {
      guildSysPeriod(period).then(() => guildRerender());
      return `${bar}<p class="apt-sub-note apt-loading">讀取公會期數 ${esc(period)} 的地區良率中…</p>`;
    }
    if (sys.error) return `${bar}<p class="apt-bad">讀取失敗：${esc(sys.error)}</p>`;
    const rows = qualityRows(rep, period);
    const regions = Object.keys(sys.audit || {}).filter((g) => g !== '全區');
    const avgDur = (region) => {
      const list = rows.filter((r) => (region === '全區' ? true : r.region === region) && r.count);
      const sec = list.reduce((s, r) => s + (r.avg || 0) * r.count, 0);
      const n = list.reduce((s, r) => s + r.count, 0);
      return n ? sec / n : null;
    };
    const people = (region) => rows.filter((r) => region === '全區' || r.region === region).length;
    const tr = (g) => {
      const x = sys.audit[g];
      const rate = x?.total ? Core.kpiErrRate(x) : null;
      return `<tr${g === '全區' ? ' class="apt-dur-all"' : ''}>
        <td><b>${esc(g)}</b></td>
        <td class="num">${qualityChip(rate)}</td>
        <td class="num">${x?.total ?? 0}</td>
        <td class="num">${x?.err ? `<b class="apt-bad">${x.err}</b>` : 0}</td>
        <td class="num">${durFmt(avgDur(g)) || NIL}</td>
        <td class="num">${people(g)} 人</td>
      </tr>`;
    };
    return `${bar}
      <div class="apt-sub-bar"><span class="apt-sub-note">各地區案件良率（公會期數 ${esc(period)}），平均耗時為本業績月同地區人員的加權平均</span></div>
      <div class="apt-table-wrap"><table class="apt-table apt-dur-table">
        <thead><tr><th>地區</th><th class="num">案件良率</th><th class="num">複審件數</th><th class="num">被退件</th><th class="num">平均耗時</th><th class="num">人數</th></tr></thead>
        <tbody>${tr('全區')}${regions.map(tr).join('')}</tbody>
      </table></div>
      <p class="apt-sub-note">地區依案件縣市分（同各地區 KPI）；退件依媒合編號去重只算第一筆，目標 90%。</p>`;
  }

  /** 案件良率・與上月比較：本期（上月公會期數）vs 上期（上上月）逐人比較 */
  function renderDurationQualityCompare(rep) {
    const range = state.meta.range;
    const period = prevGuild(range).guild;
    const prev = prevPeriodOf(period);
    const bar = durationViewBar('quality-compare');
    if (period < GUILD_SYS_START) return `${bar}<p class="apt-sub-note">公會期數 ${GUILD_SYS_START} 起才有逐筆案件（目前 ${esc(period)}）。</p>`;
    const cur = qualityRows(rep, period);
    if (cur.some((r) => r.loading)) return `${bar}<p class="apt-sub-note apt-loading">讀取公會期數 ${esc(period)} 的個人案件良率中…</p>`;
    const prevRows = prev >= GUILD_SYS_START ? qualityRows(rep, prev) : [];
    if (prevRows.some((r) => r.loading)) return `${bar}<p class="apt-sub-note apt-loading">讀取公會期數 ${esc(prev)} 的個人案件良率中…</p>`;
    const prevBy = new Map(prevRows.map((r) => [r.name, r]));
    const rows = cur.map((r) => {
      const p = prevBy.get(r.name);
      return { ...r, prevRate: p?.rate ?? null, prevTotal: p?.total ?? null, prevErr: p?.err ?? null, diff: r.rate != null && p?.rate != null ? (r.rate - p.rate) * 100 : null };
    });
    const cols = [
      { key: 'name', label: '姓名', dir: 1, value: (r) => r.name },
      { key: 'region', label: '部別', dir: 1, value: (r) => r.region || null },
      { key: 'rate', label: '本期良率', sub: period, num: true, dir: -1, value: (r) => r.rate, html: (r) => qualityChip(r.rate) },
      { key: 'prevRate', label: '上期良率', sub: prev, num: true, dir: -1, value: (r) => r.prevRate, html: (r) => qualityChip(r.prevRate) },
      { key: 'diff', label: '變化', sub: '百分點', num: true, dir: -1, value: (r) => r.diff, html: (r) => (r.diff == null ? NIL : Math.abs(r.diff) < 0.05 ? '<span class="apt-gcity-diff">持平</span>' : `<span class="apt-gcity-diff ${r.diff > 0 ? 'is-up' : 'is-down'}">${r.diff > 0 ? '▲' : '▼'} ${Math.abs(r.diff).toFixed(1)}</span>`) },
      { key: 'total', label: '本期複審', num: true, dir: -1, value: (r) => r.total, html: (r) => (r.total == null ? NIL : String(r.total)) },
      { key: 'prevTotal', label: '上期複審', num: true, dir: -1, value: (r) => r.prevTotal, html: (r) => (r.prevTotal == null ? NIL : String(r.prevTotal)) },
      { key: 'avg', label: '平均耗時', sub: '本業績月', num: true, dir: 1, value: (r) => r.avg, html: (r) => durFmt(r.avg) || NIL }
    ];
    const focus = state.durSorts.qualityCmp.key;
    const fc = (key) => (key === focus ? ' class="apt-col-focus"' : '');
    const sections = GROUPS.map((g) => {
      const list = rows.filter((p) => p.group === g.key);
      if (g.key === '非行政' && !list.length) return '';
      const { sorted, ranks } = sortedRows('qualityCmp', cols, list);
      const body = sorted
        .map(
          (p, i) => `<tr>
          <td class="apt-rank">${rankBadge(ranks[i])}</td>
          <td${fc('name')}><button type="button" class="apt-name" data-dur-person="${esc(p.name)}" title="看耗時明細">${esc(p.name)}</button></td>
          <td${fc('region')}>${p.region ? `<span class="apt-dur-org">${esc(p.region)}</span>` : ''}</td>
          ${cols.slice(2).map((c) => `<td class="num${c.key === focus ? ' apt-col-focus' : ''}"><span class="apt-cell">${c.html(p)}</span></td>`).join('')}
        </tr>`
        )
        .join('');
      return `<div class="apt-group-title">${g.key}<small>${list.length} 人</small></div>
      <div class="apt-table-wrap"><table class="apt-table apt-dur-table">
        <thead><tr><th>#</th>${sortHead('qualityCmp', cols)}</tr></thead>
        <tbody>${body || `<tr><td colspan="${cols.length + 1}" class="apt-empty">沒有資料</td></tr>`}</tbody>
      </table></div>`;
    }).join('');
    return `${bar}
      <div class="apt-sub-bar"><span class="apt-sub-note">本期＝公會期數 ${esc(period)}、上期＝${esc(prev)}；預設照進步幅度排，點欄位標題可改排序；綠色＝比上期好（進步），紅色＝退步</span></div>
      ${sections}
      <p class="apt-sub-note">變化是良率百分點（本期 − 上期）。只有兩期都有複審件數的人才算得出變化；上期在 ${GUILD_SYS_START} 之前的只顯示本期。</p>`;
  }

  function renderDuration() {
    const range = state.meta.range;
    const rep = promoteAiRobot(Core.durationReport(state.auditRows, {
      start: range.start,
      end: range.end,
      staff: state.sb?.staff || []
    }));
    const nodes = Core.DURATION_NODES.filter((n) => n.key !== 'px' || rep.all.nodes.px.count);
    if (state.durBy !== 'all' && !nodes.some((n) => n.key === state.durBy)) state.durBy = 'all';
    const views = { detail: renderDurationDetail, region: renderDurationRegion, compare: renderDurationCompare };
    const view = views[state.durView] || renderDurationRank;
    return `${durationHero(rep, nodes)}${view(rep, nodes)}`;
  }

  /* ---------- 耗時：與上月比較 ---------- */

  /** 速度比較只看通識節點；實價登錄是專案，件數多又只有少數人做 */
  const CMP_NODES = Core.DURATION_NODES.filter((n) => n.key !== 'lvr');
  const CMP_MIN = 5;

  async function loadDurPrev(range) {
    const key = `${range.year}-${range.month}`;
    if (state.durPrev?.key === key) return;
    const pr = prevRange(range);
    state.durPrev = { key, loading: true, range: pr };
    try {
      const audit = await fetchWorker('/admin-points/audit-log', `${pr.month} 月審核時間紀錄`, pr, false);
      if (state.durPrev?.key !== key) return;
      const rep = promoteAiRobot(Core.durationReport(auditRowsOf(audit), { start: pr.start, end: pr.end, staff: state.sb?.staff || [] }));
      state.durPrev = { key, range: pr, rep };
    } catch (err) {
      if (state.durPrev?.key !== key) return;
      state.durPrev = { key, range: pr, error: String(err.message || err) };
    }
    if (state.tab === 'duration' && state.durView === 'compare') render();
  }

  function cmpAgg(records) {
    const recs = records.filter((r) => CMP_NODES.some((n) => n.key === r.node));
    const out = { count: recs.length, sec: 0, long: 0, avg: null, median: null, nodes: {} };
    for (const n of CMP_NODES) out.nodes[n.key] = { count: 0, sec: 0, avg: null };
    for (const r of recs) {
      out.sec += r.sec;
      if (r.sec >= DURATION_LONG_SEC) out.long += 1;
      out.nodes[r.node].count += 1;
      out.nodes[r.node].sec += r.sec;
    }
    out.avg = out.count ? out.sec / out.count : null;
    if (out.count) {
      const s = recs.map((r) => r.sec).sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      out.median = s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }
    for (const n of Object.values(out.nodes)) n.avg = n.count ? n.sec / n.count : null;
    return out;
  }

  function cmpRecords(rep, names) {
    return rep.people.filter((p) => p.group === '行政' && (!names || names.has(p.name))).flatMap((p) => p.records);
  }

  /** 變化率：負數＝變快 */
  function cmpChange(cur, prev) {
    return cur != null && prev ? (cur - prev) / prev : null;
  }

  function cmpTag(ch, words = ['快', '慢']) {
    if (ch == null) return '<em class="apt-cmp-tag">—</em>';
    const p = Math.round(Math.abs(ch) * 100);
    if (p < 1) return '<em class="apt-cmp-tag is-even">持平</em>';
    return ch < 0 ? `<em class="apt-cmp-tag is-good">▼ ${words[0]} ${p}%</em>` : `<em class="apt-cmp-tag is-bad">▲ ${words[1]} ${p}%</em>`;
  }

  /**
   * 同一人兩個月做的節點組合可能不同（例如本月多做預審），直接比平均會失真。
   * 用本月各節點件數當權重：上月若以同樣件數組合審核，預估要花多少時間，再跟本月實際比。
   */
  function cmpPerson(cur, prev) {
    let actual = 0;
    let expected = 0;
    let n = 0;
    for (const node of CMP_NODES) {
      const c = cur.nodes[node.key];
      const p = prev.nodes[node.key];
      if (!c.count || !p.count) continue;
      actual += c.sec;
      expected += c.count * p.avg;
      n += c.count;
    }
    return n >= CMP_MIN && expected ? { change: (actual - expected) / expected, n } : null;
  }

  /** words：[變好的字, 變差的字]；null 表示只是參考數字，不分好壞 */
  function cmpKpi(label, cur, prev, fmt, words, note = '') {
    const ch = cmpChange(cur, prev);
    const p = ch == null ? 0 : Math.round(Math.abs(ch) * 100);
    const tag = words || ch == null
      ? cmpTag(ch, words || undefined)
      : `<em class="apt-cmp-tag">${p < 1 ? '持平' : `${ch > 0 ? '▲ 多' : '▼ 少'} ${p}%`}</em>`;
    return `<div class="apt-cmp-kpi">
        <span>${label}</span>
        <b>${cur == null ? '-' : fmt(cur)}</b>
        <small>上月 ${prev == null ? '-' : fmt(prev)}</small>
        ${tag}
        ${note ? `<small class="apt-cmp-note">${note}</small>` : ''}
      </div>`;
  }

  /** 每個節點兩條長條：上月灰、本月（變快綠／變慢紅）；長條越短越快，右上直接寫快了或慢了多久 */
  function cmpNodeBars(cur, prev, prevLabel, curLabel) {
    const fmt = Core.formatDuration;
    const rows = CMP_NODES.filter((n) => cur.nodes[n.key].count || prev.nodes[n.key].count);
    if (!rows.length) return '<p class="apt-empty">兩個月都沒有審核紀錄</p>';
    const max = Math.max(...rows.flatMap((n) => [cur.nodes[n.key].avg || 0, prev.nodes[n.key].avg || 0])) || 1;
    const w = (v) => `${Math.max(1.5, (v / max) * 100)}%`;
    let faster = 0;
    let slower = 0;
    const body = rows
      .map((n) => {
        const c = cur.nodes[n.key];
        const p = prev.nodes[n.key];
        const ch = cmpChange(c.avg, p.avg);
        const pct = ch == null ? 0 : Math.round(Math.abs(ch) * 100);
        const tone = ch == null || pct < 1 ? 'is-even' : ch < 0 ? 'is-good' : 'is-bad';
        if (tone === 'is-good') faster += 1;
        if (tone === 'is-bad') slower += 1;
        const verdict =
          ch == null
            ? '<em class="apt-nb-verdict">只有一個月有資料</em>'
            : pct < 1
              ? '<em class="apt-nb-verdict is-even">持平</em>'
              : `<em class="apt-nb-verdict ${tone}">${ch < 0 ? '👍 快了' : '⚠ 慢了'} ${esc(fmt(Math.abs(c.avg - p.avg)))}（${pct}%）</em>`;
        const bar = (label, a, cls) => `<div class="apt-nb-line">
            <span class="apt-nb-month">${esc(label)}</span>
            <span class="apt-nb-track">${a.avg != null ? `<i class="${cls}" style="width:${w(a.avg)}"></i>` : ''}</span>
            <span class="apt-nb-val">${a.avg != null ? `<b>${esc(fmt(a.avg))}</b>` : '-'}<small>${a.count} 件</small></span>
          </div>`;
        return `<div class="apt-nb-row">
          <div class="apt-nb-head"><b>${esc(n.label)}</b>${verdict}</div>
          ${bar(prevLabel, p, 'is-prev')}
          ${bar(curLabel, c, tone)}
        </div>`;
      })
      .join('');
    return `<p class="apt-nb-sum">${rows.length} 個節點：<b class="is-good">${faster} 個變快</b>、<b class="is-bad">${slower} 個變慢</b>${rows.length - faster - slower ? `、${rows.length - faster - slower} 個持平或無法比較` : ''}</p>
      <div class="apt-nb">${body}</div>`;
  }

  function cmpPeople(curRep, prevRep, names) {
    const prevBy = new Map(prevRep.people.map((p) => [p.name, cmpAgg(p.records)]));
    const list = curRep.people
      .filter((p) => p.group === '行政' && (!names || names.has(p.name)))
      .map((p) => {
        const prev = prevBy.get(p.name);
        const r = prev ? cmpPerson(cmpAgg(p.records), prev) : null;
        return { name: p.name, ...(r || {}) };
      });
    const rated = list.filter((x) => x.change != null).sort((a, b) => a.change - b.change);
    const skipped = list.filter((x) => x.change == null).map((x) => x.name);
    if (!rated.length) return `<p class="apt-empty">兩個月都有足夠審核紀錄（同節點至少 ${CMP_MIN} 件）的人還不夠，暫時無法比較。</p>`;
    const span = Math.min(1, Math.max(0.1, ...rated.map((x) => Math.abs(x.change))));
    const body = rated
      .map((x) => {
        const w = `${(Math.min(Math.abs(x.change), span) / span) * 50}%`;
        const good = x.change < 0;
        const p = Math.round(Math.abs(x.change) * 100);
        return `<div class="apt-dv-row">
          <button type="button" class="apt-name apt-dv-name" data-dur-person="${esc(x.name)}" title="看耗時明細">${esc(x.name)}</button>
          <span class="apt-dv-track"><i class="apt-dv-mid"></i><i class="apt-dv-bar ${good ? 'is-good' : 'is-bad'}" style="${good ? `right:50%` : `left:50%`};width:${w}"></i></span>
          <span class="apt-dv-val ${p < 1 ? '' : good ? 'is-good' : 'is-bad'}">${p < 1 ? '持平' : `${good ? '快' : '慢'} ${p}%`}</span>
        </div>`;
      })
      .join('');
    const improved = rated.filter((x) => x.change < -0.005).length;
    return `<p class="apt-cmp-sum">可比較 ${rated.length} 人：<b class="is-good">${improved} 人變快</b>、<b class="is-bad">${rated.length - improved} 人持平或變慢</b></p>
      <div class="apt-dv"><div class="apt-dv-axis"><span>◀ 變快（改善）</span><span>變慢 ▶</span></div>${body}</div>
      ${skipped.length ? `<p class="apt-sub-note">審核件數不足、無法比較：${skipped.map(esc).join('、')}</p>` : ''}`;
  }

  function cmpWeekly(curRecs, prevRecs, range, pr) {
    const weeks = (r, recs) =>
      Core.weeksOf(r).map((w) => {
        const a = cmpAgg(recs.filter((x) => x.date >= w.start && x.date <= w.end));
        const s = w.start < r.start ? r.start : w.start;
        return { label: `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`, avg: a.count ? a.avg / 60 : null };
      });
    const pw = weeks(pr, prevRecs);
    const cw = weeks(range, curRecs);
    const labels = [...pw, ...cw].map((w) => w.label);
    const prevAvg = cmpAgg(prevRecs).avg;
    return window.AdminPointsCharts.columns({
      labels,
      lines: [
        { name: `${pr.month} 月每週平均`, values: [...pw.map((w) => w.avg), ...cw.map(() => null)], color: '#94a3b8' },
        { name: `${range.month} 月每週平均`, values: [...pw.map(() => null), ...cw.map((w) => w.avg)], color: '#4f46e5' }
      ],
      refs: prevAvg ? [{ value: prevAvg / 60, label: '上月平均', color: '#f59e0b' }] : [],
      fmt: (v) => `${Math.round(v * 10) / 10}分`,
      height: 240
    });
  }

  function renderDurationCompare(rep) {
    const range = state.meta.range;
    const dp = state.durPrev;
    if (dp?.key !== `${range.year}-${range.month}`) loadDurPrev(range);
    const sb = state.sb || {};
    const leaders = leaderOrder(sb.staff);
    const leaderOpts = ['', ...leaders].map((l) => `<option value="${esc(l)}"${l === state.leader ? ' selected' : ''}>${l ? esc(l) : '全部行政'}</option>`).join('');
    const bar = `${durationViewBar('compare')}
      <div class="apt-sub-bar">
        <label class="${state.leader ? 'apt-leader-picked' : ''}">範圍 <select id="apt-leader">${leaderOpts}</select></label>
        <span class="apt-sub-note">耗時越短越好：綠色＝比上月快（改善），紅色＝比上月慢。實價登錄不列入。</span>
      </div>`;
    if (!dp?.rep) {
      return `${bar}<p class="apt-empty">${dp?.error ? `上月資料讀取失敗：${esc(dp.error)}` : '讀取上個業績月的審核紀錄中…第一次約需 5～10 秒'}</p>`;
    }
    const pr = dp.range;
    const names = state.leader
      ? new Set((sb.staff || []).filter((s) => s.leader === state.leader && Core.isOnDuty(s) && s.kind !== '工讀生').map((s) => s.name))
      : null;
    const curRecs = cmpRecords(rep, names);
    const prevRecs = cmpRecords(dp.rep, names);
    const cur = cmpAgg(curRecs);
    const prev = cmpAgg(prevRecs);
    const fmt = Core.formatDuration;
    const prevLabel = `${pr.month} 月`;
    const curLabel = `${range.month} 月`;
    const pct = (v) => `${Math.round(v * 1000) / 10}%`;
    const longRate = (a) => (a.count ? a.long / a.count : null);
    return `${bar}
      <div class="apt-cmp-kpis">
        ${cmpKpi('平均耗時', cur.avg, prev.avg, fmt, ['快', '慢'])}
        ${cmpKpi('中位數耗時', cur.median, prev.median, fmt, ['快', '慢'], '一半的案件在這個時間內完成，不受少數超長案件影響')}
        ${cmpKpi('超過 1 小時的比例', longRate(cur), longRate(prev), pct, ['少', '多'], `本月 ${cur.long} 件、上月 ${prev.long} 件；多半是開著案件沒送出`)}
        ${cmpKpi('審核件數', cur.count, prev.count, String, null, '本月還沒結束時件數會比較少，只供參考')}
      </div>
      <div class="apt-charts apt-cmp-charts">
        ${chartCard(`各節點平均審一件要多久｜${prevLabel} vs ${curLabel}`, '灰色是上月、彩色是本月；長條越短代表審得越快，綠色＝比上月快、紅色＝比上月慢', cmpNodeBars(cur, prev, prevLabel, curLabel))}
        ${chartCard('每週平均耗時趨勢', `灰線 ${prevLabel}、藍線 ${curLabel}、橘色虛線是上月平均；藍線落在橘線下方就是比上月快`, cmpWeekly(curRecs, prevRecs, range, pr))}
      </div>
      <h4 class="apt-sec-title">每人改善幅度<small>以本月做的節點與件數，跟同一人上月同節點的平均耗時比；排越上面進步越多。點姓名看明細</small></h4>
      ${cmpPeople(rep, dp.rep, names)}
      <p class="apt-sub-note">${prevLabel}：${esc(pr.start)}～${esc(pr.end)}；${curLabel}：${esc(range.start)}～${esc(range.end)}${range.end > Core.isoDate(new Date()) ? '（本月還沒結束，數字會隨審核更新）' : ''}。每人比較時，如果本月多做了比較費時的節點，不會因此被算成變慢。</p>`;
  }

  const DUR_NODE_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#64748b', '#14b8a6'];

  function durationHero(rep, nodes) {
    const shown = nodes.filter((n) => rep.all.nodes[n.key].count);
    const max = Math.max(1, ...shown.map((n) => rep.all.nodes[n.key].avg || 0));
    const cards = shown
      .map((n, i) => {
        const x = rep.all.nodes[n.key];
        const w = Math.max(4, Math.round(((x.avg || 0) / max) * 100));
        return `<div class="apt-dur-node" style="--c:${DUR_NODE_COLORS[i % DUR_NODE_COLORS.length]}">
          <span>${esc(n.label)}</span><b>${durFmt(x.avg)}</b>
          <i class="apt-dur-node-bar"><s style="width:${w}%"></s></i>
          <small>${x.count.toLocaleString('en-US')} 筆</small></div>`;
      })
      .join('');
    return `<div class="apt-dur-hero">
        <div class="apt-dur-hero-main">
          <span class="apt-dur-hero-k">⏱️ 本業績月全體平均耗時</span>
          <b>${durFmt(rep.all.avg) || '-'}</b>
          <div class="apt-dur-hero-meta"><span><em>${rep.all.count.toLocaleString('en-US')}</em> 筆審核</span><span><em>${rep.people.length}</em> 位審核人</span></div>
        </div>
        <div class="apt-dur-nodes">${cards}</div>
      </div>`;
  }

  function renderWarnings() {
    const r = state.result;
    const out = [];
    if (!r.rosterReady) {
      out.push('<li class="is-warn">人力明細尚未建立，暫時把所有審核人列為行政。請組長到後台建立「在職」名單後，才會分出行政／非行政。</li>');
    }
    if (r.resigned.length) {
      out.push(`<li>離職人員不計點：${r.resigned.map(([n, c]) => `${esc(n)}（${c}）`).join('、')}</li>`);
    }
    if (r.unknownCodes.length) {
      out.push(
        `<li class="is-warn">產編無法從合約編號判斷四期／五期，未計點：${r.unknownCodes.map((x) => esc(x.no || x.name)).join('、')}</li>`
      );
    }
    if (r.duplicates.length) {
      out.push(`<li>同案件同工作項目重複紀錄已排除 ${r.duplicates.length} 筆（只認列第一次；物件／房客同一案件不論首次或人工審核放行，同業績月只認列一次；物件／房客停用後重新送審不再另計點；預審／複審若中間有→停用會清去重後再通過可再計；合約同租期已停用另給「重新審核通過」者一點）。</li>`);
    }
    return `<ul class="apt-warn">${out.join('')}</ul>`;
  }

  /** 同步元素屬性；保留 id，避免把 apt-body 的識別蓋掉 */
  function syncDomAttrs(from, to) {
    const keep = new Set(['id']);
    for (const att of [...to.attributes]) {
      if (keep.has(att.name)) continue;
      if (from.getAttribute(att.name) !== att.value) from.setAttribute(att.name, att.value);
      keep.add(att.name);
    }
    for (const att of [...from.attributes]) {
      if (!keep.has(att.name)) from.removeAttribute(att.name);
    }
  }

  /** 已展開每月趨勢時，只替換有變的子樹，避免整頁 innerHTML 重灌讓區塊閃爍 */
  function patchDomTree(from, to, isRoot) {
    if (!isRoot) syncDomAttrs(from, to);
    const fromKids = [...from.children];
    const toKids = [...to.children];
    if (!fromKids.length && !toKids.length) {
      if (from.innerHTML !== to.innerHTML) from.innerHTML = to.innerHTML;
      return;
    }
    if (fromKids.length !== toKids.length) {
      from.innerHTML = to.innerHTML;
      return;
    }
    for (let i = 0; i < fromKids.length; i++) {
      const a = fromKids[i];
      const b = toKids[i];
      if (a.tagName !== b.tagName || (a.getAttribute('class') || '') !== (b.getAttribute('class') || '')) {
        a.replaceWith(b);
        continue;
      }
      if (a.outerHTML === b.outerHTML) continue;
      patchDomTree(a, b, false);
    }
  }

  /* ───────────────────────────────────────────────────────────────────────────
   * T-243（為倢：「多做一張表可以看到物件跟房客的點數變化 要看出AI審跟人工的差別」「還有變化」）
   * 點數月累計下方：物審／房客 AI 審 vs 人工審點數與變化。
   * - AI 審＝審核人為 AI Robot（isAiRobot）；人工審＝同一期點數名單中其餘所有人（行政＋非行政，已排除名單）。
   * - 點數：月＝p.month.counts、週＝Core.sumTally(p.days, 週起, 週迄).counts，× Core.AUTO_ITEMS 點數（物審／房客皆 1 點），
   *   與排行榜「物審」「房客」欄同一來源。
   * - 歷月：當月用 state.result；state.year.months 有就重用；否則依序逐月讀 audit-log（唯讀、不帶 refresh）＋人力明細，
   *   記憶體快取；遇 HTTP 403／429／500 立即停止後續月份，不重試。
   * 只在 render() 的點數月累計頁籤、renderMonth() 之後附加，不改 renderMonth() 輸出。
   * ─────────────────────────────────────────────────────────────────────────── */
  const AIH_ITEMS = [
    { key: 'obj', label: '物審' },
    { key: 'tenant', label: '房客' },
    { key: 'total', label: '合計' }
  ];
  const AIH_POINTS = Object.fromEntries(Core.AUTO_ITEMS.map((i) => [i.key, Number(i.points) || 0]));
  const AIH_STOP_STATUS = new Set([403, 429, 500]);
  const AIH_DASH = '—';
  const AIH_COLOR = { ai: '#6366f1', human: '#14b8a6', share: '#e11d48' };
  /** 頁面期間的記憶體狀態：cache＝業績月起日 → { status:'ok', people } | { status:'fail'|'stopped', error } */
  const aih = { item: 'total', cache: new Map(), running: false, halted: '', done: 0, total: 0 };

  /** 一群人在某期的物審／房客 AI vs 人工點數；from/to 省略＝月（p.month.counts），有給＝週（sumTally） */
  function aihSplit(people, from, to) {
    const out = { obj: { ai: 0, human: 0 }, tenant: { ai: 0, human: 0 }, total: { ai: 0, human: 0 } };
    for (const p of people || []) {
      const c = (from ? Core.sumTally(p.days, from, to).counts : p.month?.counts) || {};
      const side = isAiRobot(p.name) ? 'ai' : 'human';
      const obj = (Number(c.obj) || 0) * AIH_POINTS.obj;
      const tenant = (Number(c.tenant) || 0) * AIH_POINTS.tenant;
      out.obj[side] += obj;
      out.tenant[side] += tenant;
      out.total[side] += obj + tenant;
    }
    return out;
  }

  /** AI 占比（0～1）；分母 0 回傳 null */
  function aihShare(ai, human) {
    const d = (Number(ai) || 0) + (Number(human) || 0);
    return d > 0 ? (Number(ai) || 0) / d : null;
  }

  function aihFmtShare(s) {
    return s == null || !Number.isFinite(s) ? AIH_DASH : `${(s * 100).toFixed(1)}%`;
  }

  /** 點數差：+N／−N／0；null＝無上期 */
  function aihFmtDelta(n) {
    if (n == null || !Number.isFinite(n)) return AIH_DASH;
    if (n > 0) return `+${n}`;
    if (n < 0) return `−${Math.abs(n)}`;
    return '0';
  }

  /** 百分點：+x.x pp／−x.x pp／0.0 pp；null＝無法計算 */
  function aihFmtPp(pp) {
    if (pp == null || !Number.isFinite(pp)) return AIH_DASH;
    const r = Math.round(pp * 10) / 10;
    if (r > 0) return `+${r.toFixed(1)} pp`;
    if (r < 0) return `−${Math.abs(r).toFixed(1)} pp`;
    return '0.0 pp';
  }

  function aihTone(n) {
    return n == null || !Number.isFinite(n) || Math.abs(n) < 0.05 ? '' : n > 0 ? ' apt-aih-up' : ' apt-aih-down';
  }

  /** 9 月業績月（制度起算）～所選業績月（含）；所選月早於起算月時回傳空陣列 */
  function aihMonthRanges(range) {
    const f = Core.FIRST_PERF_MONTH;
    const out = [];
    if (!range) return out;
    let y = f.year;
    let m = f.month;
    while (y * 12 + m <= range.year * 12 + range.month) {
      out.push(Core.perfMonthRange(y, m));
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return out;
  }

  /**
   * 期別序列（舊→新）：view＝'month' 逐業績月；'week' 逐週（Core.perfWeeks，截在業績月內），
   * 所選業績月只列到所選週（含），所選週之後的週不列。最後一期為當期（current）。
   */
  function aihPeriods(view, range, weekStart, today) {
    const months = aihMonthRanges(range);
    if (view !== 'week') {
      return months.map((r) => ({ key: `m:${r.start}`, kind: 'month', month: r, from: null, to: null, label: `${r.month} 月業績月`, short: `${r.month}月`, current: r.start === range.start }));
    }
    const out = [];
    for (const r of months) {
      const sel = r.start === range.start;
      let weeks = Core.perfWeeks(r, today);
      if (sel) {
        const idx = weeks.findIndex((w) => w.start === weekStart);
        weeks = weeks.slice(0, idx >= 0 ? idx + 1 : weeks.length);
      }
      weeks.forEach((w, i) => {
        out.push({
          key: `w:${w.start}`,
          kind: 'week',
          month: r,
          from: w.start,
          to: w.end,
          label: weekRangeText(w),
          short: mdText(w.start),
          current: sel && i === weeks.length - 1
        });
      });
    }
    return out;
  }

  /** 逐期數值與較上期變化；sourceOf(period) → { status:'ok', people } | { status:'pending'|'fail'|'stopped', error } */
  function aihRows(periods, sourceOf) {
    let prev = null;
    return periods.map((period) => {
      const src = sourceOf(period) || { status: 'pending' };
      const row = { period, status: src.status, error: src.error || '', values: null, share: null, delta: null };
      if (src.status === 'ok') {
        const v = aihSplit(src.people, period.from, period.to);
        row.values = v;
        row.share = Object.fromEntries(AIH_ITEMS.map((i) => [i.key, aihShare(v[i.key].ai, v[i.key].human)]));
        const pv = prev?.values;
        row.delta = Object.fromEntries(
          AIH_ITEMS.map((i) => {
            if (!pv) return [i.key, { ai: null, human: null, pp: null }];
            const ps = prev.share[i.key];
            const cs = row.share[i.key];
            return [i.key, { ai: v[i.key].ai - pv[i.key].ai, human: v[i.key].human - pv[i.key].human, pp: cs != null && ps != null ? (cs - ps) * 100 : null }];
          })
        );
      }
      prev = row;
      return row;
    });
  }

  function aihErrStatus(err) {
    const n = Number(err?.status ?? err?.httpStatus);
    if (Number.isFinite(n) && n > 0) return n;
    const m = /HTTP\s*(\d{3})/.exec(String(err?.message || err || ''));
    return m ? Number(m[1]) : 0;
  }

  /** 依序（不平行）逐月讀取；遇 403／429／500 之後的月份標 stopped、不再呼叫 fetchMonth；失敗不重試 */
  async function aihFetchSequential(ranges, fetchMonth, onStep) {
    const results = new Map();
    let halted = '';
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (halted) {
        results.set(r.start, { status: 'stopped', error: `前面月份遇到 ${halted}，已停止讀取` });
      } else {
        try {
          const people = await fetchMonth(r);
          results.set(r.start, { status: 'ok', people: people || [] });
        } catch (err) {
          const st = aihErrStatus(err);
          results.set(r.start, { status: 'fail', error: String(err?.message || err), httpStatus: st });
          if (AIH_STOP_STATUS.has(st)) halted = `HTTP ${st}`;
        }
      }
      if (onStep) onStep(i + 1, ranges.length, r, results.get(r.start));
    }
    return { results, halted };
  }

  /** 歷月只讀審核時間紀錄（唯讀、不帶 refresh）；失敗時 Error.status 帶 HTTP 狀態碼 */
  async function aihFetchAudit(range) {
    const q = new URLSearchParams({ start: range.start, end: range.end, unmask: '1' });
    let res;
    try {
      res = await fetch(`${RPA_BASE}/admin-points/audit-log?${q}`, { headers: { 'X-Skyfun-Session': token() } });
    } catch {
      throw new Error('連不到星鴻資料服務（Worker）');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const e = new Error(data?.error ? `${data.error}（HTTP ${res.status}）` : `審核時間紀錄讀取失敗（HTTP ${res.status}）`);
      e.status = res.status;
      throw e;
    }
    return data;
  }

  /**
   * 一個歷月的點數名單：audit-log＋人力明細（行政／非行政、排除名單、離職判斷）就能得到與頁面相同的物審／房客 counts
   * （其他來源只產生修繕／解約／續約／產編／實登點，不影響物審／房客）。用 Core 共用的月計算（同 Worker 月結），
   * 排除名單與 load() 一樣帶入先前累積的駐府人員。
   */
  async function aihFetchMonth(range) {
    const audit = await aihFetchAudit(range);
    const sbRaw = await fetchSupabaseRaw(range);
    const { result, excluded } = Core.computeMonthFromPayloads({ range, audit, sb: sbRaw, extraExcluded: [...excludedStaff] });
    excluded.forEach((n) => excludedStaff.add(n));
    return promoteAiRobot(result).people;
  }

  function aihSourceOf(monthRange) {
    const cur = state.meta?.range;
    if (cur && monthRange.start === cur.start && state.result) return { status: 'ok', people: state.result.people };
    const y = state.year?.months?.find((m) => m?.range?.start === monthRange.start && m.result);
    if (y) return { status: 'ok', people: y.result.people };
    return aih.cache.get(monthRange.start) || { status: 'pending' };
  }

  function aihModel() {
    const range = state.meta?.range;
    const wk = monthWeekPick();
    const today = Core.isoDate(new Date());
    const periods = aihPeriods(wk ? 'week' : 'month', range, wk ? wk.start : '', today);
    const rows = aihRows(periods, (p) => aihSourceOf(p.month));
    return { view: wk ? 'week' : 'month', periods, rows, item: aih.item, loading: aih.running ? { done: aih.done, total: aih.total } : null, halted: aih.halted };
  }

  function aihCell(text, cls) {
    return `<td class="num${cls || ''}">${esc(text)}</td>`;
  }

  /**
   * x 軸要顯示標籤的期別索引：期數多時間隔顯示，從當期（最後一期）往回每 stride 期一個，
   * 第一期與當期一定顯示；離第一期太近（不到 stride 期）的那個省略以免重疊。
   */
  function aihLabelIdx(n, slotW, minGap) {
    const stride = Math.max(1, Math.ceil(minGap / slotW));
    const out = new Set();
    for (let i = n - 1; i >= 0; i -= stride) out.add(i);
    const low = Math.min(...out);
    if (low !== 0) {
      if (low < stride && low !== n - 1) out.delete(low);
      out.add(0);
    }
    return out;
  }

  /**
   * 趨勢圖（自繪 SVG）：左軸點數（長條）、右軸 0～100% AI 占比（折線），兩軸獨立。
   * 固定座標系 viewBox（W×H），CSS width:100%／height:auto 依容器縮放，不撐出橫向捲動；
   * 第一期到當期一定全部在畫面內。
   */
  function aihChartSvg(rows, itemKey) {
    const n = rows.length;
    if (!n) return '';
    const padL = 48;
    const padR = 52;
    const padT = 32; // 縱軸標題「點」「AI 占比」獨立一行，在最高刻度之上
    const padB = 46;
    const W = 760;
    const H = 294;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const vals = rows.filter((r) => r.values).flatMap((r) => [r.values[itemKey].ai, r.values[itemKey].human]);
    const rawMax = Math.max(1, ...vals);
    const mag = Math.pow(10, Math.floor(Math.log10(rawMax)));
    const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => rawMax / s <= 5) || mag * 10;
    const max = Math.ceil(rawMax / step) * step;
    const y = (v) => padT + plotH - (v / max) * plotH;
    const yp = (s) => padT + plotH - s * plotH;
    const slotW = plotW / n;
    const barW = Math.max(6, Math.min(22, slotW * 0.3));
    const parts = [];
    for (let v = 0; v <= max + 1e-9; v += step) {
      parts.push(`<line class="apt-aih-grid" x1="${padL}" x2="${W - padR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>`);
      parts.push(`<text class="apt-aih-axis" x="${padL - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${Math.round(v * 100) / 100}</text>`);
    }
    for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      parts.push(`<text class="apt-aih-axis apt-aih-axis--pct" x="${W - padR + 6}" y="${(yp(s) + 4).toFixed(1)}" text-anchor="start">${s * 100}%</text>`);
    }
    /* 標題放在最高刻度文字（基線 padT+4、字高約 12）之上另一行，不再重疊 */
    parts.push(`<text class="apt-aih-axis-title" x="4" y="14" text-anchor="start">點</text>`);
    parts.push(`<text class="apt-aih-axis-title apt-aih-axis--pct" x="${W - 4}" y="14" text-anchor="end">AI 占比</text>`);
    const labelIdx = aihLabelIdx(n, slotW, 56);
    const narrow = slotW < 48;
    const pts = [];
    rows.forEach((r, i) => {
      const cx = padL + slotW * (i + 0.5);
      /* 當期底色（畫在長條之前，不遮住長條） */
      if (r.period.current) parts.push(`<rect class="apt-aih-cur-band" x="${(cx - slotW / 2).toFixed(1)}" y="${padT}" width="${slotW.toFixed(1)}" height="${plotH}"/>`);
      if (r.values) {
        const v = r.values[itemKey];
        const bar = (val, x, cls, name) =>
          `<rect class="${cls}" x="${x.toFixed(1)}" y="${y(val).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, padT + plotH - y(val)).toFixed(1)}" rx="2"><title>${esc(`${r.period.label} ${name} ${val} 點`)}</title></rect>`;
        parts.push(bar(v.ai, cx - barW - 1, 'apt-aih-bar-ai', 'AI 審'));
        parts.push(bar(v.human, cx + 1, 'apt-aih-bar-human', '人工審'));
        const s = r.share[itemKey];
        pts.push(s == null ? null : { x: cx, y: yp(s), s, label: r.period.label });
      } else {
        pts.push(null);
        const missText = r.status === 'pending' ? '載入中' : '讀取失敗';
        parts.push(`<text class="apt-aih-axis apt-aih-miss" x="${cx.toFixed(1)}" y="${(padT + plotH - 6).toFixed(1)}" text-anchor="middle">${narrow ? (r.status === 'pending' ? '…' : '×') : missText}<title>${esc(`${r.period.label} ${missText}`)}</title></text>`);
      }
      if (labelIdx.has(i) || r.period.current) {
        parts.push(`<text class="apt-aih-axis apt-aih-xlabel${r.period.current ? ' apt-aih-axis--cur' : ''}" x="${cx.toFixed(1)}" y="${H - padB + 18}" text-anchor="middle">${esc(r.period.short)}</text>`);
      }
      if (r.period.current) parts.push(`<text class="apt-aih-axis apt-aih-axis--cur" x="${cx.toFixed(1)}" y="${H - padB + 34}" text-anchor="middle">當期</text>`);
    });
    /* 折線：遇到無法計算的期別就斷開 */
    let seg = [];
    const segs = [];
    for (const p of pts) {
      if (p) seg.push(p);
      else if (seg.length) {
        segs.push(seg);
        seg = [];
      }
    }
    if (seg.length) segs.push(seg);
    for (const s of segs) {
      if (s.length > 1) parts.push(`<polyline class="apt-aih-line" points="${s.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"/>`);
    }
    for (const p of pts.filter(Boolean)) {
      parts.push(`<circle class="apt-aih-dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5"><title>${esc(`${p.label} AI 占比 ${aihFmtShare(p.s)}`)}</title></circle>`);
    }
    parts.push(`<line class="apt-aih-base" x1="${padL}" x2="${W - padR}" y1="${padT + plotH}" y2="${padT + plotH}"/>`);
    return `<svg class="apt-aih-svg" viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="AI 審與人工審點數趨勢">${parts.join('')}</svg>`;
  }

  /** 整個區塊 HTML（純函式，model 由 aihModel() 產生） */
  function aihSectionHtml(model) {
    const { rows, view } = model;
    const item = AIH_ITEMS.some((i) => i.key === model.item) ? model.item : 'total';
    const viewText = view === 'week' ? '週視角' : '月視角';
    const head = `<h3 class="apt-group-title apt-aih-title">物審／房客：AI 審 vs 人工審點數與變化<small>${viewText} · 9 月業績月（制度起算）～當期</small></h3>`;
    if (!rows.length) return `<section class="apt-aih" id="apt-aih">${head}<p class="apt-sub-note">所選業績月早於點數制度起算月，沒有可比較的期別。</p></section>`;
    const cur = rows[rows.length - 1];
    const status = model.loading
      ? `<p class="apt-sub-note apt-loading" id="apt-aih-progress">載入歷月資料 ${model.loading.done}／${model.loading.total}…</p>`
      : '';
    const halted = model.halted ? `<p class="apt-sub-note apt-bad">歷月讀取遇到 ${esc(model.halted)}，已停止讀取後續月份（不重試）；排行榜不受影響。</p>` : '';
    const curLabel = cur.period.kind === 'week' ? `${cur.period.label}（${cur.period.month.month} 月業績月）` : cur.period.label;
    const cards = AIH_ITEMS.map((i) => {
      if (!cur.values) return `<div class="apt-aih-card"><div class="apt-aih-card-head"><b>${i.label}</b><span>${esc(curLabel)}</span></div><p class="apt-sub-note">${cur.status === 'pending' ? '載入中…' : '讀取失敗'}</p></div>`;
      const v = cur.values[i.key];
      const d = cur.delta[i.key];
      const line = (name, cls, val, delta) =>
        `<div class="apt-aih-kv ${cls}"><span>${name}</span><b>${val} 點</b><em class="apt-aih-delta${aihTone(delta)}">較上期 ${esc(aihFmtDelta(delta))}</em></div>`;
      return `<div class="apt-aih-card">
        <div class="apt-aih-card-head"><b>${i.label}</b><span>${esc(curLabel)}</span></div>
        ${line('AI 審', 'apt-aih-kv--ai', v.ai, d.ai)}
        ${line('人工審', 'apt-aih-kv--human', v.human, d.human)}
        <div class="apt-aih-kv apt-aih-kv--share"><span>AI 占比</span><b>${esc(aihFmtShare(cur.share[i.key]))}</b><em class="apt-aih-delta${aihTone(d.pp)}">較上期 ${esc(aihFmtPp(d.pp))}</em></div>
      </div>`;
    }).join('');
    const seg = `<div class="apt-seg apt-aih-seg" role="tablist" aria-label="趨勢圖項目">${AIH_ITEMS.map(
      (i) => `<button type="button" class="apt-seg-item${i.key === item ? ' is-active' : ''}" data-aih-item="${i.key}" role="tab" aria-selected="${i.key === item}">${i.label}</button>`
    ).join('')}</div>`;
    const legend = `<div class="apt-aih-legend"><span><i class="apt-aih-sw apt-aih-sw--ai"></i>AI 審點數（左軸）</span><span><i class="apt-aih-sw apt-aih-sw--human"></i>人工審點數（左軸）</span><span><i class="apt-aih-sw apt-aih-sw--share"></i>AI 占比（右軸 0～100%）</span></div>`;
    const chart = `<div class="apt-aih-chart-box"><div class="apt-aih-chart-bar">${seg}${legend}</div><div class="apt-aih-chart">${aihChartSvg(rows, item)}</div></div>`;
    const groupHead = AIH_ITEMS.map((i) => `<th colspan="${i.key === 'total' ? 4 : 5}" class="apt-aih-gh">${i.label}</th>`).join('');
    const subHead = AIH_ITEMS.map((i) =>
      i.key === 'total'
        ? '<th class="num">AI</th><th class="num">人工</th><th class="num">AI 占比</th><th class="num">AI 占比<small>較上期</small></th>'
        : '<th class="num">AI</th><th class="num">人工</th><th class="num">AI 占比</th><th class="num">AI<small>較上期</small></th><th class="num">人工<small>較上期</small></th>'
    ).join('');
    const body = rows
      .slice()
      .reverse()
      .map((r) => {
        const p = r.period;
        const name = `<th scope="row" class="apt-aih-period">${esc(p.label)}${p.kind === 'week' ? `<small>${p.month.month} 月業績月</small>` : ''}${p.current ? '<span class="apt-aih-cur-tag">當期</span>' : ''}</th>`;
        if (!r.values) {
          const msg = r.status === 'pending' ? '載入中…' : `讀取失敗${r.error ? `（${r.error}）` : ''}`;
          return `<tr class="${p.current ? 'apt-aih-cur' : ''}">${name}<td colspan="14" class="apt-aih-miss${r.status === 'pending' ? '' : ' apt-bad'}">${esc(msg)}</td></tr>`;
        }
        const cells = AIH_ITEMS.map((i) => {
          const v = r.values[i.key];
          const d = r.delta[i.key];
          const base = aihCell(String(v.ai), ' apt-aih-c-ai') + aihCell(String(v.human)) + aihCell(aihFmtShare(r.share[i.key]), ' apt-aih-c-share');
          return i.key === 'total' ? base + aihCell(aihFmtPp(d.pp), aihTone(d.pp)) : base + aihCell(aihFmtDelta(d.ai), aihTone(d.ai)) + aihCell(aihFmtDelta(d.human), aihTone(d.human));
        }).join('');
        return `<tr class="${p.current ? 'apt-aih-cur' : ''}">${name}${cells}</tr>`;
      })
      .join('');
    const table = `<p class="apt-sub-note apt-aih-order">逐期對照表 · 排序：新 → 舊（最上面為當期）</p>
      <div class="apt-table-wrap apt-aih-table-wrap"><table class="apt-table apt-aih-table">
        <thead><tr><th rowspan="2" class="apt-aih-period">期別</th>${groupHead}</tr><tr>${subHead}</tr></thead>
        <tbody>${body}</tbody></table></div>`;
    const notes = `<ul class="apt-aih-notes">
      <li>AI 審＝審核人姓名為 AI Robot（忽略前後空白與大小寫）。</li>
      <li>人工審＝同一期點數名單中 AI Robot 以外的所有人（含行政與非行政；不列入統計的人員已排除，與排行榜同一份名單）。</li>
      <li>點數與排行榜「物審」「房客」欄一致（物審、房客每件 1 點）；合計＝物審＋房客。9 月業績月的表單校正只調月累積，不影響這裡的件數。</li>
      <li>AI 占比＝AI ÷（AI＋人工），分母為 0 顯示「—」；較上期＝本期−上期，占比變化以百分點（pp）表示；第一期或上期無法計算時顯示「—」。</li>
      <li>週別依業績月內週一～週日並截在業績月邊界；跨業績月時上一期為上一個業績月的最後一週。所選期之後的期別不列。</li>
    </ul>`;
    return `<section class="apt-aih" id="apt-aih">${head}${status}${halted}<div class="apt-aih-cards">${cards}</div>${chart}${table}${notes}</section>`;
  }

  /** 需要另外讀的業績月（非當月、非 state.year 已有、快取沒有） */
  function aihPendingRanges() {
    const range = state.meta?.range;
    if (!range) return [];
    const wanted = aihMonthRanges(range);
    return wanted.filter((r) => aihSourceOf(r).status === 'pending');
  }

  async function aihEnsure() {
    if (aih.running || aih.halted || state.tab !== 'month') return;
    const todo = aihPendingRanges();
    if (!todo.length || !token()) return;
    aih.running = true;
    aih.done = 0;
    aih.total = todo.length;
    let halted = '';
    try {
      const out = await aihFetchSequential(todo, aihFetchMonth, (done, total, r, res) => {
        aih.cache.set(r.start, res);
        aih.done = done;
        const el = $('apt-aih-progress');
        if (el) el.textContent = `載入歷月資料 ${done}／${total}…`;
      });
      halted = out.halted;
    } catch (err) {
      console.warn('[T-243] 歷月讀取', err);
    } finally {
      aih.running = false;
      if (halted) aih.halted = halted;
    }
    aihRefreshSection();
    if (!aih.halted && aihPendingRanges().length) aihEnsure();
  }

  /** 只重畫本區塊（不動排行榜） */
  function aihRefreshSection() {
    if (state.tab !== 'month' || !state.result) return;
    const el = $('apt-aih');
    if (!el) return;
    try {
      el.outerHTML = aihSectionHtml(aihModel());
    } catch (err) {
      console.warn('[T-243] 重畫失敗', err);
    }
  }

  function aihAppend(box) {
    try {
      box.insertAdjacentHTML('beforeend', aihSectionHtml(aihModel()));
      aihEnsure();
    } catch (err) {
      console.warn('[T-243] AI vs 人工報表', err);
    }
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-aih-item]');
    if (!b || !b.closest('#apt-aih')) return;
    const k = b.dataset.aihItem;
    if (!AIH_ITEMS.some((i) => i.key === k) || aih.item === k) return;
    aih.item = k;
    aihRefreshSection();
  });

  /** 測試用（純函式） */
  window.AdminPointsAiHuman = {
    isAiRobot,
    split: aihSplit,
    share: aihShare,
    fmtShare: aihFmtShare,
    fmtDelta: aihFmtDelta,
    fmtPp: aihFmtPp,
    monthRanges: aihMonthRanges,
    periods: aihPeriods,
    rows: aihRows,
    fetchSequential: aihFetchSequential,
    errStatus: aihErrStatus,
    chartSvg: aihChartSvg,
    labelIdx: aihLabelIdx,
    sectionHtml: aihSectionHtml,
    esc
  };

  function setAptBodyHtml(box, html) {
    if (state.guildOpen && box.querySelector('.apt-guild')) {
      const next = document.createElement('div');
      next.innerHTML = html;
      if (next.querySelector('.apt-guild')) {
        patchDomTree(box, next, true);
        return;
      }
    }
    box.innerHTML = html;
  }

  function render() {
    const r = state.result;
    const box = $('apt-body');
    if (!box || !r) return;
    const admin = r.people.filter((p) => p.group === '行政');
    const total = admin.reduce((s, p) => s + p.month.total, 0);
    const otherTotal = r.people.filter((p) => p.group === '非行政').reduce((s, p) => s + p.month.total, 0);
    const s1 = admin.filter((p) => p.stage === 1).length;
    const s2 = admin.filter((p) => p.stage === 2).length;
    const fetched = state.meta?.fetchedAt ? new Date(state.meta.fetchedAt).toLocaleString('zh-TW', { hour12: false }) : '';
    const wk = monthWeekPick();
    if (wk) {
      /* 週檢視：膠囊改為該週數據；第一／第二階段是月門檻，週檢視不顯示 */
      const weekTotal = (p) => Core.sumTally(p.days, wk.start, wk.end).total;
      const adminWeek = admin.map(weekTotal);
      const otherWeek = r.people.filter((p) => p.group === '非行政').reduce((s, p) => s + weekTotal(p), 0);
      $('apt-summary').innerHTML = `
      <span class="apt-chip"><strong>${adminWeek.reduce((a, b) => a + b, 0)}</strong>行政總點數</span>
      <span class="apt-chip"><strong>${adminWeek.filter((n) => n > 0).length}</strong>行政有點數人數</span>
      <span class="apt-chip"><strong>${otherWeek}</strong>非行政總點數</span>
      <span class="apt-chip apt-chip--muted">週 ${esc(wk.start)}～${esc(wk.end)}${wk.current ? '（本週）' : ''} · 系統資料時間 ${esc(fetched)}</span>`;
    } else $('apt-summary').innerHTML = `
      <span class="apt-chip"><strong>${total}</strong>行政總點數</span>
      <span class="apt-chip"><strong>${admin.filter((p) => p.month.total > 0).length}</strong>行政有點數人數</span>
      <span class="apt-chip"><strong>${otherTotal}</strong>非行政總點數</span>
      <span class="apt-chip"><strong>${s1}</strong>第一階段</span>
      <span class="apt-chip"><strong>${s2}</strong>第二階段</span>
      <span class="apt-chip apt-chip--muted">${esc(state.meta.range.start)}～${esc(state.meta.range.end)} · 系統資料時間 ${esc(fetched)}</span>`;
    const personTab = document.querySelector('.apt-tab[data-tab="person"]');
    if (personTab) personTab.hidden = !PERSON_OPEN;
    if (state.tab === 'person' && !PERSON_OPEN) state.tab = 'month';
    const spotOk = Core.canSpotCheck(myName());
    const spotTab = document.querySelector('.apt-tab[data-tab="spot"]');
    if (spotTab) spotTab.hidden = !spotOk;
    if (state.tab === 'spot' && !spotOk) state.tab = 'month';
    /* 自動化抽查（新頁，與小組長抽查分開）：權限同小組長抽查 */
    const autoTab = document.querySelector('.apt-tab[data-tab="autospot"]');
    if (autoTab) autoTab.hidden = !spotOk || !window.SpotAuditLog;
    if (state.tab === 'autospot' && (!spotOk || !window.SpotAuditLog)) state.tab = 'month';
    document.querySelectorAll('.apt-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.tab === state.tab));
    // 行政績效中心所有頁籤一律加寬
    $('page-admin-points')?.classList.add('apt-wide');
    if (state.tab === 'person') setAptBodyHtml(box, renderPerson());
    else if (state.tab === 'weekly') setAptBodyHtml(box, renderWeekly());
    else if (state.tab === 'area') setAptBodyHtml(box, renderArea());
    else if (state.tab === 'duration') setAptBodyHtml(box, renderDuration());
    else if (state.tab === 'spot') setAptBodyHtml(box, renderSpot());
    else if (state.tab === 'autospot') setAptBodyHtml(box, window.SpotAuditLog.page({ me: myName(), staff: state.sb?.staff || [] }, () => state.tab === 'autospot' && render()));
    else if (state.tab === 'lvraudit') setAptBodyHtml(box, renderLvrAuditTab());
    else if (state.tab === 'trainscores') setAptBodyHtml(box, renderTrainScoresTab());
    else {
      setAptBodyHtml(box, renderMonth());
      /* T-243：點數月累計下方附加 AI 審 vs 人工審（renderMonth() 輸出不變） */
      if (state.tab === 'month') aihAppend(box);
    }
    $('apt-warnings').innerHTML = renderWarnings();
    if (state.tab === 'lvraudit') {
      mountLvrAuditInlineForm();
      ensureLvrAuditTabLoaded();
    }
    if (state.tab === 'trainscores') {
      window.GuideExam?.loadOverview?.();
      window.CourseExam?.loadOverview?.();
    }
    if (state.tab === 'person' && window.GuideExam) {
      window.GuideExam.loadOverview();
      const gx = $('guide-exam-root');
      if (gx) window.GuideExam.mount({ self: gx.dataset.name === myName(), name: gx.dataset.name });
    }
    if (state.tab === 'person' && window.CourseExam) {
      window.CourseExam.loadOverview();
      const cx = $('course-exam-root');
      const vr = $('course-video-root');
      const courseEl = cx || vr;
      if (courseEl) {
        window.CourseExam.mount({
          course: courseEl.dataset.course,
          self: (courseEl.dataset.name || state.person) === myName(),
          name: courseEl.dataset.name || state.person || ''
        });
      }
    }
    if (state.tab === 'person' && window.SimPractice) {
      window.SimPractice.loadOverview();
      const sp = $('sim-practice-root');
      if (sp) window.SimPractice.mount({ course: sp.dataset.course, self: sp.dataset.name === myName(), name: sp.dataset.name });
    }
    if ($('guide-exam-board') && window.GuideExam) {
      const areaNames = state.tab === 'area' ? areaStaffNames() : null;
      window.GuideExam.mountBoard({
        staff: areaNames ? activeStaff().filter((s) => areaNames.has(s.name)) : activeStaff(),
        leader: state.tab === 'weekly' ? state.leader || '' : areaNames ? '' : null,
        scoped: !!areaNames,
        highlight: state.tab === 'person' ? state.person : ''
      });
    }
    const gc = $('apt-compass-root');
    if (gc && window.GrowthCompass) {
      window.GrowthCompass.mount(gc, { person: gc.dataset.name, year: Number(gc.dataset.year), month: Number(gc.dataset.month) });
    }
    if ($('apt-plan-root') && window.ImprovePlan) {
      window.ImprovePlan.mount({ self: $('apt-plan-root').dataset.name === myName(), pf: state.planPf, end: state.meta?.range?.end || '' });
    }
  }

  /* ---------- 行政自己填寫公會意見：案件意見／清冊意見，每筆 1 點 ---------- */
  const OPINION_FORMS = {
    case: { title: '案件意見', item: '案件意見修正' },
    roster: { title: '清冊意見', item: '清冊意見修正' }
  };
  const OPINION_DRAFT_FIELDS = [
    'guildPeriod',
    'region',
    'company',
    'rosterPeriod',
    'rosterScope',
    'rosterForm',
    'caseNo',
    'opinionDate',
    'auditStatus',
    'systemPaper',
    'category',
    'categoryOther',
    'content',
    'measure'
  ];
  function opinionDraftKey(kind) {
    return `apt-op-draft:v1:${myName() || ''}:${kind}`;
  }
  function clearOpinionDraft(kind) {
    try {
      localStorage.removeItem(opinionDraftKey(kind));
    } catch {
      /* ignore */
    }
  }
  function readOpinionDraft(kind) {
    try {
      const raw = localStorage.getItem(opinionDraftKey(kind));
      if (!raw) return null;
      const d = JSON.parse(raw);
      return d && typeof d === 'object' ? d : null;
    } catch {
      return null;
    }
  }
  function writeOpinionDraft(kind, form) {
    if (!form || !OPINION_FORMS[kind] || !myName()) return;
    const data = {};
    let any = false;
    for (const k of OPINION_DRAFT_FIELDS) {
      const el = form.elements[k];
      if (!el) continue;
      const v = String(el.value || '');
      data[k] = v;
      if (v.trim()) any = true;
    }
    const pick = String(form._roster?.pick || '').trim();
    if (pick) {
      data.rosterPick = pick;
      any = true;
    }
    if (!any) {
      clearOpinionDraft(kind);
      return;
    }
    data.savedAt = Date.now();
    try {
      localStorage.setItem(opinionDraftKey(kind), JSON.stringify(data));
    } catch {
      /* ignore quota */
    }
  }
  function applyOpinionDraft(kind, form) {
    const d = readOpinionDraft(kind);
    if (!d || !form) return null;
    for (const k of OPINION_DRAFT_FIELDS) {
      const el = form.elements[k];
      if (!el || d[k] == null) continue;
      const val = String(d[k]);
      if (el.tagName === 'SELECT') {
        const ok = [...el.options].some((o) => o.value === val || o.textContent === val);
        if (ok || val === '') el.value = val;
      } else {
        el.value = val;
      }
    }
    return d;
  }
  function bindOpinionDraft(kind, form) {
    let timer = 0;
    const save = () => {
      clearTimeout(timer);
      timer = setTimeout(() => writeOpinionDraft(kind, form), 250);
    };
    form.addEventListener('input', save);
    form.addEventListener('change', save);
    form.querySelector('.apt-op-items')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-op-item]')) save();
    });
    form._flushOpinionDraft = () => {
      clearTimeout(timer);
      writeOpinionDraft(kind, form);
    };
    /* 送出成功後取消還沒寫入的暫存，免得把剛重設的表單又存回去 */
    form._cancelOpinionDraft = () => clearTimeout(timer);
  }
  /** 清冊期數 → 星鴻「社會住宅期數」代碼（增辦四期＝4-1期） */
  const ROSTER_PERIODS = [['三期', 30], ['3-1期', 31], ['四期', 40], ['增辦四期', 41], ['五期', 50]];
  const ROSTER_FORMS = { '04': '表單04 出租人補助', '09': '表單09 業者服務補助' };
  /**
   * T-260「全部清冊」：整份清冊（某縣市＋公會期數＋清冊期數＋表別）都錯時，不指定單一媒合編號。
   * 一律存成 kind='roster'、case_no＝「全部清冊」、roster_item＝「表單04｜全部清冊」等；
   * 抓不到媒合代碼，所以良率（dedupeOpinionsByCase）與點數（recalc_code）都逐筆各算 1 件／1 點，不會被合併。
   */
  const ROSTER_ALL_NO = '全部清冊';
  const ROSTER_ALL_FORMS = [
    ['both', '兩表全部（表單04＋表單09）', '表單04＋表單09'],
    ['04', '表單04 出租人補助', '表單04'],
    ['09', '表單09 業者服務補助', '表單09']
  ];
  const isRosterAllNo = (no) => String(no || '').replace(/\s+/g, '') === ROSTER_ALL_NO;
  const isRosterAllOpinion = (o) => !!o && o.kind === 'roster' && isRosterAllNo(o.caseNo);
  const rosterAllItem = (form) => `${(ROSTER_ALL_FORMS.find(([k]) => k === form) || ROSTER_ALL_FORMS[0])[2]}｜${ROSTER_ALL_NO}`;
  const rosterItemCache = new Map();
  /* 單行、不依賴其他常數（測試會整行取出）；全部清冊另附縣市：四期・全部清冊（高雄） */
  const opinionRef = (o) => (o.kind === 'case' ? o.caseNo : [o.rosterPeriod, String(o.caseNo || '').replace(/\s+/g, '') === '全部清冊' && o.region ? `${o.caseNo}（${o.region}）` : o.caseNo].filter(Boolean).join('・')) || '';
  const opinionPts = (list) => list.filter((o) => !o.noPoints).length;
  const noPointsTag = (o) =>
    `<span class="apt-op-nopts-tag"${o.noPointsReason ? ` title="${esc(o.noPointsReason)}"` : ''}>不給點</span>${o.noPointsReason ? `<small class="apt-op-nopts-why">${esc(o.noPointsReason)}</small>` : ''}`;
  const normNo = (v) => String(v || '').replace(/\s+/g, '').replace(/臺/g, '台').toUpperCase();
  /** 表單04／09 一筆的摘要（存進意見、也用在選案件卡片） */
  function rosterItemText(it) {
    const parts = [`表單${it.form}`];
    if (it.form === '04') {
      if (it.who) parts.push(`出租人 ${it.who}`);
      parts.push(`實際 ${money(it.actual)}・申請 ${money(it.apply)}`);
      if (it.addr) parts.push(it.addr);
    } else {
      if (it.who) parts.push(`承租人 ${it.who}`);
      if (it.rent) parts.push(`租金 ${money(it.rent)}`);
      const fees = Object.entries(it.fees || {}).filter(([, v]) => v).map(([k, v]) => `${k} ${money(v)}`);
      if (fees.length) parts.push(fees.join('、'));
      if (it.start) parts.push(`${it.start}～${it.end || ''}`);
    }
    parts.push([it.phase === '1' ? '期別一' : it.phase === '2' ? '期別二' : '', it.status].filter(Boolean).join('・'));
    return parts.filter(Boolean).join('｜');
  }

  function rosterItemCard(it, on) {
    const fees = it.form === '09' ? Object.entries(it.fees || {}).filter(([, v]) => v) : [];
    const lines = it.form === '04'
      ? [it.who && `出租人 <b>${esc(it.who)}</b>`, `實際 <b>${money(it.actual)}</b>・申請 <b>${money(it.apply)}</b> 元`, it.addr && esc(it.addr)]
      : [
          it.who && `承租人 <b>${esc(it.who)}</b>`,
          it.rent && `租金 <b>${money(it.rent)}</b> 元`,
          fees.length && fees.map(([k, v]) => `${esc(k)} <b>${money(v)}</b>`).join('、'),
          it.oneTime && '一次性費用',
          it.start && `租期 ${esc(it.start)}～${esc(it.end || '')}`
        ];
    return `<button type="button" class="apt-op-item${on ? ' is-on' : ''}" data-op-item="${esc(it.key)}" aria-pressed="${on}">
        <span class="apt-op-item-form apt-op-item-form--${it.form}">${esc(ROSTER_FORMS[it.form] || `表單${it.form}`)}</span>
        ${lines.filter(Boolean).map((l) => `<span>${l}</span>`).join('')}
        <small>${esc([it.company, it.phase === '1' ? '期別一' : it.phase === '2' ? '期別二' : '', it.status].filter(Boolean).join('・'))}${it.remark ? `｜備註：${esc(it.remark)}` : ''}</small>
        <i aria-hidden="true">${on ? '✓ 錯的是這件' : '點選'}</i>
      </button>`;
  }

  async function fetchRosterItems(region, code, guildPeriod) {
    const [y, m] = String(guildPeriod).split('/').map(Number);
    const key = `${region}|${code}|${y}|${m}`;
    if (!rosterItemCache.has(key)) {
      const q = new URLSearchParams({ region, period: String(code), year: String(y), month: String(m) });
      const job = fetch(`${RPA_BASE}/admin-points/roster-items?${q}`, { headers: { 'X-Skyfun-Session': token() } })
        .catch(() => {
          throw new Error('連不到星鴻資料服務');
        })
        .then(async (res) => {
          const data = await res.json().catch(() => null);
          if (!res.ok || !data?.ok) throw new Error(data?.error || `清冊明細讀取失敗（HTTP ${res.status}）`);
          return data.items || [];
        });
      rosterItemCache.set(key, job);
      job.catch(() => rosterItemCache.delete(key));
    }
    return rosterItemCache.get(key);
  }

  /** 清冊意見：選縣市＋清冊期數後列出表單04／09 的媒合編號；同一編號多件時點選是哪一件。
   *  T-260：範圍選「全部清冊」時不指定媒合編號（編號欄停用、不列清冊卡片），改選表別。 */
  function bindRosterPicker(form) {
    const el = form.elements;
    const hint = form.querySelector('.apt-op-roster-hint');
    const list = form.querySelector('#apt-op-roster-nos');
    const box = form.querySelector('.apt-op-items');
    const rp = { key: '', items: [], loaded: false, pick: '' };
    form._roster = rp;
    rp.isAll = () => el.rosterScope?.value === 'all';
    const matches = () => {
      if (rp.isAll()) return [];
      const code = Core.opinionCaseCode(el.caseNo.value);
      if (!code) return [];
      return rp.items.filter((it) => Core.opinionCaseCode(it.no) === code);
    };
    const renderPick = () => {
      if (rp.isAll()) {
        rp.pick = '';
        box.hidden = true;
        box.innerHTML = '';
        return;
      }
      const hits = matches();
      if (hits.length && el.company) el.company.value = String(hits[0].no || '').includes('星華') ? '星華' : '星鴻';
      if (hits.length === 1) rp.pick = hits[0].key;
      else if (!hits.some((it) => it.key === rp.pick)) rp.pick = '';
      if (!el.caseNo.value.trim() || !rp.loaded) {
        box.hidden = true;
        box.innerHTML = '';
        return;
      }
      box.hidden = false;
      if (!hits.length) {
        box.innerHTML = '<p class="apt-op-items-note is-warn">這期清冊找不到這個媒合編號；確認沒打錯的話可以直接送出。</p>';
        return;
      }
      box.innerHTML = `<p class="apt-op-items-note">${hits.length > 1 ? `這個媒合編號在清冊有 <b>${hits.length} 件</b>，請點選是哪一件有錯 <em>*</em>` : '清冊裡的這一件：'}</p>
        <div class="apt-op-item-grid">${hits.map((it) => rosterItemCard(it, it.key === rp.pick)).join('')}</div>`;
    };
    /** 範圍切換：全部清冊＝停用並清空媒合編號、顯示表別、縣市必填；單一編號＝恢復原本畫面 */
    const syncScope = () => {
      const all = rp.isAll();
      form.classList.toggle('is-roster-all', all);
      const noWrap = form.querySelector('.apt-op-roster-no');
      const formWrap = form.querySelector('.apt-op-roster-form');
      if (noWrap) noWrap.hidden = all;
      if (formWrap) formWrap.hidden = !all;
      if (el.rosterForm) el.rosterForm.disabled = !all;
      el.caseNo.disabled = all;
      if (all) {
        el.caseNo.value = '';
        rp.pick = '';
      }
      const regionHint = form.querySelector('.apt-op-region-hint');
      if (regionHint) regionHint.textContent = all ? '全部清冊必選' : '五期會寫進媒合編號';
      const regionReq = form.querySelector('.apt-op-region-req');
      if (regionReq) regionReq.hidden = !all;
      if (hint) hint.hidden = all || !hint.textContent;
      renderPick();
    };
    rp.syncScope = syncScope;
    const load = async () => {
      const region = el.region.value;
      const code = (ROSTER_PERIODS.find(([p]) => p === el.rosterPeriod.value) || [])[1];
      const gp = el.guildPeriod.value;
      if (!region || !code || !gp) {
        rp.key = '';
        rp.items = [];
        rp.loaded = false;
        rp.pick = '';
        list.innerHTML = '';
        if (hint) hint.textContent = '';
        renderPick();
        return;
      }
      const key = `${region}|${code}|${gp}`;
      if (key === rp.key) return;
      /* 換了縣市／期數：前一份清冊的明細與點選都不能留著 */
      rp.key = key;
      rp.items = [];
      rp.loaded = false;
      rp.pick = '';
      list.innerHTML = '';
      renderPick();
      if (hint) hint.textContent = '';
      try {
        const items = await fetchRosterItems(region, code, gp);
        if (rp.key !== key || !form.isConnected) return;
        rp.items = items;
        rp.loaded = true;
        const byNo = new Map();
        for (const it of items) {
          if (!byNo.has(it.no)) byNo.set(it.no, []);
          byNo.get(it.no).push(it);
        }
        list.innerHTML = [...byNo].map(([no, arr]) => {
          const forms = ['04', '09'].map((f) => [f, arr.filter((x) => x.form === f).length]).filter(([, n]) => n).map(([f, n]) => `表單${f}${n > 1 ? `×${n}` : ''}`);
          const who = arr.find((x) => x.who)?.who || '';
          /* 四期拿掉縣市；五期保留或補上縣市（星鴻台北A2M…） */
          const clean = Core.canonicalOpinionCaseNo(no, region, '')?.value || no;
          return `<option value="${esc(clean)}" label="${esc([forms.join('、'), who].filter(Boolean).join('｜'))}">`;
        }).join('');
        if (hint) hint.textContent = '';
        renderPick();
      } catch (err) {
        if (rp.key !== key) return;
        rp.key = '';
        if (hint) {
          hint.hidden = rp.isAll();
          hint.textContent = `清冊明細讀取失敗（${err.message}），請直接輸入媒合編號`;
        }
      }
    };
    ['guildPeriod', 'region', 'rosterPeriod'].forEach((n) => el[n].addEventListener('change', load));
    el.rosterScope?.addEventListener('change', syncScope);
    el.caseNo.addEventListener('input', renderPick);
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-op-item]');
      if (!b) return;
      rp.pick = b.dataset.opItem;
      renderPick();
      const msg = form.querySelector('.apt-op-msg');
      if (msg?.classList.contains('is-err')) {
        msg.textContent = '';
        msg.className = 'apt-op-msg';
      }
    });
    rp.reset = () => {
      rp.pick = '';
      renderPick();
    };
    rp.check = () => {
      if (rp.isAll()) return '';
      const hits = matches();
      if (hits.length > 1 && !rp.pick) return `這個媒合編號在清冊有 ${hits.length} 件，請點選是哪一件有錯`;
      return '';
    };
    rp.matchNo = () => matches()[0]?.no || '';
    rp.itemText = () => {
      if (rp.isAll()) return rosterAllItem(el.rosterForm?.value);
      const it = matches().find((x) => x.key === rp.pick);
      return it ? rosterItemText(it) : '';
    };
    syncScope();
    load();
  }

  function guildPeriods() {
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      return `${d.getFullYear() - 1911}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    });
  }

  function myOpinions(kind) {
    const me = myName();
    return (state.sb?.opinions || []).filter((o) => o.kind === kind && o.name === me).slice().reverse();
  }

  /** 這天之後填的案件意見，填寫滿一天沒勾「已修正」會發 LINE 提醒（同 admin_points_opinion_remind_from） */
  const OP_REMIND_FROM = Date.parse('2026-10-15T00:00:00+08:00');
  const OP_FIX_MS = 864e5;

  function opDeadline(o) {
    const t = Date.parse(o.createdAt);
    return t >= OP_REMIND_FROM ? t + OP_FIX_MS : null;
  }

  function opLate(o) {
    const due = opDeadline(o);
    return !o.fixedAt && due != null && Date.now() > due;
  }

  function mdHm(ms) {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function opFixCell(o) {
    const due = opDeadline(o);
    const late = opLate(o);
    const note = o.fixedAt
      ? `${mdHm(Date.parse(o.fixedAt))} 勾選`
      : late
        ? `超過一天未修正${o.remindCount ? `・已提醒 ${o.remindCount} 次` : ''}`
        : due
          ? `${mdHm(due)} 前要勾`
          : '';
    return `<td class="apt-op-fix"><label class="apt-op-fixbox${o.fixedAt ? ' is-done' : late ? ' is-late' : ''}">
        <input type="checkbox" data-op-fixed="${o.id}"${o.fixedAt ? ' checked' : ''}><span>已修正</span></label>${note ? `<small>${note}</small>` : ''}</td>`;
  }

  /** 自己還沒勾「已修正」的案件意見（含其他業績月） */
  async function loadOpenOpinions() {
    if (!token()) return;
    try {
      const res = await window.skyfunAuth.rpc('admin_points_opinion_open', { p_token: token() });
      if (res?.ok) state.opOpen = res.opinions || [];
    } catch {
      /* 讀不到時只列本業績月 */
    }
    opBadge();
  }

  function opBadge() {
    for (const btn of document.querySelectorAll('[data-op-open]')) {
      const kind = btn.dataset.opOpen;
      const late = (state.opOpen || []).filter((o) => o.kind === kind && opLate(o)).length;
      let b = btn.querySelector('.apt-op-badge');
      if (!late) {
        b?.remove();
        continue;
      }
      if (!b) {
        b = document.createElement('span');
        b.className = 'apt-op-badge';
        btn.append(b);
      }
      b.textContent = `${late} 筆未修正`;
    }
  }

  async function setOpinionFixed(kind, box) {
    const id = Number(box.dataset.opFixed);
    const fixed = box.checked;
    box.disabled = true;
    try {
      const res = await window.skyfunAuth.rpc('admin_points_opinion_fix', { p_token: token(), p_id: id, p_fixed: fixed });
      if (!res?.ok) throw new Error(res?.error || '更新失敗');
      for (const o of [...(state.sb?.opinions || []), ...(state.opOpen || [])]) if (o.id === id) Object.assign(o, res.opinion);
      opBadge();
      const list = document.querySelector('#apt-op-mask .apt-op-list');
      if (list) list.innerHTML = opinionRows(kind);
    } catch (err) {
      box.checked = !fixed;
      box.disabled = false;
      window.alert(String(err.message || err));
    }
  }

  function opinionRows(kind) {
    const list = myOpinions(kind);
    const isCase = kind === 'case';
    const ids = new Set(list.map((o) => o.id));
    const others = (state.opOpen || []).filter((o) => o.kind === kind && !ids.has(o.id) && o.name === myName()).slice().reverse();
    const canEditOp = (o) => !!o?.id && (Core.isSupervisor(myName()) || o.name === myName());
    const guildCell = (o) => {
      if (!canEditOp(o)) return esc(o.guildPeriod);
      const cur = o.guildPeriod || '';
      const opts = [...new Set([...guildPeriods(), cur].filter(Boolean))].sort((a, b) => b.localeCompare(a));
      return `<select class="apt-op-edit-cat" data-op-edit="${o.id}" data-op-field="guildPeriod" aria-label="公會期數">${opts.map((p) => `<option${p === cur ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select>`;
    };
    const dateCell = (o) =>
      canEditOp(o)
        ? `<input type="date" class="apt-op-edit-cat" data-op-edit="${o.id}" data-op-field="opinionDate" value="${esc(o.opinionDate || '')}" aria-label="意見時間">`
        : o.opinionDate
          ? esc(shortDate(o.opinionDate))
          : NIL;
    const catCell = (o) => {
      if (!canEditOp(o)) return o.category ? esc(o.category) : NIL;
      const otherOn = Core.isOpinionOtherCat(o.category);
      const selVal = otherOn ? '其他' : o.category || '';
      const note = Core.opinionOtherNote(o.category);
      const cats = [...(Core.OPINION_CATEGORIES[kind] || [])];
      if (selVal && selVal !== '其他' && !cats.includes(selVal)) cats.push(selVal);
      return `<div class="apt-op-cat-wrap">
          <select class="apt-op-edit-cat" data-op-edit="${o.id}" data-op-field="category" aria-label="缺失類別">
            <option value="">（未分類）</option>
            ${cats.map((c) => `<option${c === selVal ? ' selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
          <input type="text" class="apt-op-other-note" data-op-edit="${o.id}" data-op-field="categoryOther" value="${esc(note)}" maxlength="60" placeholder="請填實際類別" aria-label="其他類別說明"${otherOn ? '' : ' hidden'}>
        </div>`;
    };
    const auditCell = (o) => {
      if (!isCase) return '';
      const cur = o.auditStatus || '';
      if (!canEditOp(o)) return `<td>${cur ? esc(cur) : NIL}</td>`;
      const opts = [...Core.OPINION_AUDIT_STATUSES];
      if (cur && !opts.includes(cur)) opts.unshift(cur);
      return `<td><select class="apt-op-edit-cat" data-op-edit="${o.id}" data-op-field="auditStatus" aria-label="審件狀態">
            <option value="">請選擇</option>
            ${opts.map((s) => `<option${s === cur ? ' selected' : ''}>${esc(s)}</option>`).join('')}
          </select></td>`;
    };
    const systemPaperCell = (o) => {
      if (!isCase) return '';
      const cur = o.systemPaper || '';
      if (!canEditOp(o)) return `<td>${cur ? esc(cur) : NIL}</td>`;
      const opts = [...Core.OPINION_SYSTEM_PAPERS];
      if (cur && !opts.includes(cur)) opts.unshift(cur);
      return `<td><select class="apt-op-edit-cat" data-op-edit="${o.id}" data-op-field="systemPaper" aria-label="系統/紙本問題">
            <option value="">請選擇</option>
            ${opts.map((x) => `<option${x === cur ? ' selected' : ''}>${esc(x)}</option>`).join('')}
          </select></td>`;
    };
    /* 全部清冊不是媒合編號：顯示標籤、不給改（改了會被 RPC 的編號格式檢查擋下）；其他欄位照常可改 */
    const caseNoCell = (o) =>
      isRosterAllOpinion(o)
        ? `<span class="apt-op-all-tag" title="整份清冊的意見，不是單一媒合編號">${ROSTER_ALL_NO}</span>`
        : canEditOp(o)
          ? `<input type="text" class="apt-op-edit-cat apt-op-edit-caseno" data-op-edit="${o.id}" data-op-field="caseNo" value="${esc(o.caseNo || '')}" maxlength="60" aria-label="媒合編號" placeholder="星鴻F2M…" title="改完按 Enter 或點其他地方儲存">`
          : o.caseNo
            ? esc(o.caseNo)
            : NIL;
    const rosterCell = (o) => {
      if (!canEditOp(o)) return esc(o.rosterPeriod) || NIL;
      const cur = o.rosterPeriod || '';
      const opts = [...new Set([...ROSTER_PERIODS.map(([p]) => p), cur].filter(Boolean))];
      return `<select class="apt-op-edit-cat" data-op-edit="${o.id}" data-op-field="rosterPeriod" aria-label="清冊期數">${opts.map((p) => `<option${p === cur ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select>`;
    };
    const textCell = (o, field) =>
      canEditOp(o)
        ? `<textarea class="apt-op-edit-text" data-op-edit="${o.id}" data-op-field="${field}" rows="2">${esc(o[field] || '')}</textarea>`
        : o[field]
          ? esc(o[field])
          : NIL;
    const head = `<th>填寫日</th><th>公會期數</th><th>縣市</th>${isCase ? '<th>媒合編號</th>' : '<th>清冊期數</th><th>媒合編號</th>'}<th>意見時間</th>${isCase ? '<th>審件狀態</th><th>系統/紙本問題</th>' : ''}<th>缺失類別</th><th>公會意見內容</th><th>行政檢討對策</th><th>已修正</th><th>點數</th><th></th>`;
    const rowCls = (o) => [o.noPoints && 'apt-op-nopts', opLate(o) && 'apt-op-late', ids.has(o.id) || 'apt-op-other'].filter((c) => typeof c === 'string');
    const rows = [...others, ...list]
      .map(
        (o) => `<tr${rowCls(o).length ? ` class="${rowCls(o).join(' ')}"` : ''}>
          <td>${esc(shortDate(o.date))}${ids.has(o.id) ? '' : '<small class="apt-op-other-tag">其他業績月</small>'}</td>
          <td>${guildCell(o)}</td>
          <td>${o.region ? esc(o.region) : NIL}</td>
          ${isCase
            ? `<td>${caseNoCell(o)}</td>`
            : `<td>${rosterCell(o)}</td><td>${caseNoCell(o)}${o.rosterItem ? `<small class="apt-op-item-note">${esc(o.rosterItem)}</small>` : ''}</td>`}
          <td>${dateCell(o)}</td>
          ${auditCell(o)}
          ${systemPaperCell(o)}
          <td>${catCell(o)}</td>
          <td class="apt-op-text">${textCell(o, 'content')}</td>
          <td class="apt-op-text apt-op-measure">${textCell(o, 'measure')}</td>
          ${opFixCell(o)}
          <td class="num">${o.noPoints ? noPointsTag(o) : 1}</td>
          <td>${ids.has(o.id) ? `<button type="button" class="apt-op-del" data-op-del="${o.id}">刪除</button>` : ''}</td>
        </tr>`
      )
      .join('');
    const range = state.meta?.range;
    const late = [...others, ...list].filter(opLate).length;
    return `<h4 class="apt-op-list-title">我在 ${range ? `${range.month} 月業績（${esc(range.start.slice(5))}～${esc(range.end.slice(5))}）` : '這個業績月'}填的${OPINION_FORMS[kind].title}<small>${list.length} 筆 · ${opinionPts(list)} 點</small></h4>
      <p class="apt-op-fix-tip${late ? ' is-late' : ''}">${late ? `⚠️ 有 <b>${late}</b> 筆超過一天還沒勾「已修正」，請盡快修正。` : '修正完成後請勾「已修正」。'}填寫滿一天還沒勾，會用 LINE 提醒填寫的人（每天最多一次）。${others.length ? '其他業績月還沒勾的也列在最上面。' : ''}</p>
      <div class="apt-table-wrap"><table class="apt-table apt-op-table">
        <thead><tr>${head}</tr></thead>
        <tbody>${rows || `<tr><td colspan="${isCase ? 13 : 12}" class="apt-empty">還沒有填寫</td></tr>`}</tbody>
      </table></div>`;
  }

  function opinionFormHtml(kind) {
    const f = OPINION_FORMS[kind];
    const isCase = kind === 'case';
    const periods = guildPeriods().map((p) => `<option>${p}</option>`).join('');
    return `<div class="apt-op-modal" role="dialog" aria-modal="true" aria-label="填寫${f.title}">
        <header class="apt-op-head"><b>📝 填寫${f.title}</b><button type="button" class="apt-op-x" data-op-close aria-label="關閉">✕</button></header>
        <p class="apt-op-tip">每填一筆算 <b>1 點</b>，計入填寫當天所在業績月的「${f.item}」，點數算給填寫的人（${esc(myName() || '—')}）。四期編號存成「星鴻／星華＋編號」、不帶縣市。<b>五期編號（期別 05）一定要有縣市</b>（例：星鴻台北A2M10500206）；沒寫會依區碼或所選縣市補上，補不出來就不能送出。同一媒合編號有多筆意見時，<b>只認列第一筆 1 點</b>，後面的筆數照常列入公會意見、但 0 點。若把有給點的那筆刪掉，點數會改算到剩下最早的一筆。</p>
        <form class="apt-op-form" data-op-kind="${kind}" novalidate>
          <label><span>公會期數 <em>*</em></span><select name="guildPeriod">${periods}</select></label>
          <label><span>縣市${isCase ? '' : ' <em class="apt-op-region-req" hidden>*</em>'}<small class="apt-op-auto apt-op-region-hint">五期會寫進媒合編號</small></span><select name="region"><option value="">（不選）</option>${Core.KPI_REGIONS.map((r) => `<option>${r}</option>`).join('')}</select></label>
          <label><span>公司 <em>*</em><small class="apt-op-auto">只打編號時用</small></span><select name="company"><option>星鴻</option><option>星華</option></select></label>
          ${isCase
            ? `<div class="apt-op-caseno-field"><label><span>媒合編號 <em>*</em></span><input name="caseNo" maxlength="60" autocomplete="off"></label><button type="button" class="apt-op-to-all" data-op-to-roster-all title="不是單一編號、是整份清冊都錯時，改填清冊意見並選「全部清冊」（已填的公會期數、縣市、意見時間、內容與對策會帶過去）">整份清冊都錯？改填「${ROSTER_ALL_NO}」→</button></div>`
            : `<label><span>清冊期數 <em>*</em></span><select name="rosterPeriod"><option value="">請選擇</option>${ROSTER_PERIODS.map(([p]) => `<option>${p}</option>`).join('')}</select></label>`}
          <label><span>意見時間 <em>*</em></span><input type="date" name="opinionDate" required></label>
          ${isCase ? '' : `<div class="apt-op-wide apt-op-roster">
            <label class="apt-op-roster-scope"><span>意見範圍 <em>*</em><small class="apt-op-auto">整份清冊都錯、不是單一編號時選「全部清冊」</small></span>
              <select name="rosterScope"><option value="">單一媒合編號</option><option value="all">${ROSTER_ALL_NO}</option></select></label>
            <label class="apt-op-roster-form" hidden><span>清冊表別 <em>*</em><small class="apt-op-auto">每筆算 1 件清冊錯誤、1 點</small></span>
              <select name="rosterForm" disabled>${ROSTER_ALL_FORMS.map(([k, label]) => `<option value="${k}">${esc(label)}</option>`).join('')}</select></label>
            <label class="apt-op-roster-no"><span>媒合編號 <em>*</em></span>
              <input name="caseNo" maxlength="60" list="apt-op-roster-nos" autocomplete="off"><datalist id="apt-op-roster-nos"></datalist>
              <small class="apt-op-auto apt-op-roster-hint" hidden></small></label>
            <div class="apt-op-items" hidden></div>
          </div>`}
          ${isCase
            ? `<label class="apt-op-wide"><span>審件狀態 <em>*</em><small class="apt-op-auto">這筆意見對應的審件節點</small></span><select name="auditStatus" required><option value="">請選擇</option>${Core.OPINION_AUDIT_STATUSES.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label>
          <label class="apt-op-wide"><span>系統/紙本問題 <em>*</em><small class="apt-op-auto">填寫意見前請先選</small></span><select name="systemPaper" required><option value="">請選擇</option>${Core.OPINION_SYSTEM_PAPERS.map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>`
            : ''}
          <label class="apt-op-wide"><span>缺失類別 <em>*</em><small class="apt-op-auto">同公會月報的${isCase ? '審件' : '清冊'}缺失分類，一筆意見選最主要的一項</small></span><select name="category" required><option value="">請選擇</option>${Core.OPINION_CATEGORIES[kind].map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
          <label class="apt-op-wide apt-op-other-cat" hidden><span>其他類別說明 <em>*</em><small class="apt-op-auto">選「其他」時請寫這筆實際屬於哪一類</small></span><input name="categoryOther" maxlength="60" autocomplete="off" placeholder="例如：地址誤繕、附件格式錯誤…"></label>
          <label class="apt-op-wide"><span>公會意見內容 <em>*</em></span><textarea name="content" rows="3" maxlength="2000" placeholder="照公會回傳的意見填寫"></textarea></label>
          <label class="apt-op-wide apt-op-measure-field"><span>行政檢討對策 <em>*</em><small class="apt-op-auto">至少 30 字；可先口語寫完再按 AI 潤飾</small></span>
            <textarea name="measure" rows="3" maxlength="2000" placeholder="這個意見要怎麼改善、之後怎麼避免（至少 30 字）"></textarea>
            <div class="apt-op-measure-bar">
              <span class="apt-op-measure-count" data-op-measure-count>0 / 至少 30 字</span>
              <button type="button" class="apt-op-ai-btn" data-op-ai-measure>✨ AI 潤飾</button>
              <button type="button" class="apt-op-ai-undo" data-op-ai-undo hidden>還原</button>
              <span class="apt-op-ai-msg" data-op-ai-msg role="status" aria-live="polite"></span>
            </div>
          </label>
          <div class="apt-op-actions apt-op-wide"><button type="submit" class="apt-op-save">送出</button><span class="apt-op-msg" role="status" aria-live="polite"></span></div>
        </form>
        <div class="apt-op-list">${opinionRows(kind)}</div>
      </div>`;
  }

  function closeOpinion() {
    const form = $('apt-op-mask')?.querySelector('form[data-op-kind]');
    if (form) {
      const kind = form.dataset.opKind;
      if (typeof form._flushOpinionDraft === 'function') form._flushOpinionDraft();
      else if (kind) writeOpinionDraft(kind, form);
    }
    $('apt-op-mask')?.remove();
    document.removeEventListener('keydown', opinionKey);
  }

  function opinionKey(e) {
    if (e.key === 'Escape') closeOpinion();
  }

  /* ---------- 實價登錄稽核（不算點；全員可見；填寫人＝工具箱帳號） ---------- */
  function lvrAuditCountMap(rows, keyFn) {
    const map = new Map();
    for (const r of rows || []) {
      const k = String(keyFn(r) || '').trim() || '（未填）';
      map.set(k, (map.get(k) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }

  function lvrAuditRankTable(title, note, pairs, total) {
    if (!pairs.length) return `<section class="apt-lvr-ana-card"><h4 class="apt-sec-title">${esc(title)}</h4><p class="apt-empty">尚無資料</p></section>`;
    const top = pairs[0][1] || 1;
    const pct = (n) => (total ? `${((n / total) * 100).toFixed(1)}%` : '—');
    return `<section class="apt-lvr-ana-card">
      <h4 class="apt-sec-title">${esc(title)}${note ? `<small>${esc(note)}</small>` : ''}</h4>
      <div class="apt-table-wrap"><table class="apt-table apt-lvr-ana-table">
        <thead><tr><th class="num">#</th><th>名稱</th><th class="num">件數</th><th class="num">占比</th><th>分布</th></tr></thead>
        <tbody>${pairs
          .map(
            ([name, n], i) => `<tr class="${i < 3 ? 'is-top' : ''}">
              <td class="num">${i + 1}</td>
              <td>${esc(name)}</td>
              <td class="num"><b>${n}</b></td>
              <td class="num">${pct(n)}</td>
              <td class="apt-lvr-ana-bar"><span style="width:${(n / top) * 100}%"></span></td>
            </tr>`
          )
          .join('')}</tbody>
      </table></div>
    </section>`;
  }

  function lvrAuditOfficePie(officePairs, total, clickable) {
    const CH = window.AdminPointsCharts;
    const pairs = Array.isArray(officePairs) ? officePairs : [];
    if (!CH?.pie || !total || !pairs.length) return '<p class="apt-gpie-none">尚無已通過的實登稽核資料</p>';
    const parts = pairs.map(([label, value], i) => ({
      label,
      value,
      color: GCAT_COLORS[i % GCAT_COLORS.length]
    }));
    const top = parts[0];
    if (!top) return '<p class="apt-gpie-none">尚無已通過的實登稽核資料</p>';
    const pct = (n) => `${((n / total) * 100).toFixed(1)}%`;
    return `<div class="apt-gpie apt-gpie--lvr">
      <div class="apt-gpie-chart">${CH.pie({ parts, center: total, sub: '件稽核' })}</div>
      <div class="apt-gpie-side">
        <div class="apt-gpie-hl">
          <p><span>錯誤最多的營業處</span><b style="color:${top.color}">${esc(top.label)}</b><em>${top.value} 件・占 ${pct(top.value)}</em></p>
          <p><span>營業處數</span><b>${parts.length}</b><em>有出現在稽核紀錄</em></p>
        </div>
      </div>
      <div class="apt-gpie-body">
        <ul class="apt-gpie-list" style="--rows:${Math.ceil(parts.length / 2)}">${parts
          .map(
            (p, i) => {
              const inner = `<i style="background:${p.color}"></i><span title="${esc(p.label)}">${esc(p.label)}</span>
                <b>${p.value}</b><em>${pct(p.value)}</em>
                <s><u style="width:${(p.value / Math.max(top.value, 1)) * 100}%;background:${p.color}"></u></s>`;
              const hit = clickable === false
                ? `<div class="apt-lvr-office-hit">${inner}</div>`
                : `<button type="button" class="apt-lvr-office-hit${state.lvrOfficeOpen === p.label ? ' is-on' : ''}" data-lvr-office="${esc(p.label)}">${inner}</button>`;
              return `<li${i < 3 ? ' class="is-top"' : ''}>${hit}</li>`;
            }
          )
          .join('')}</ul>
      </div>
    </div>`;
  }

  function invalidateLvrAuditTab() {
    state.lvrAuditTab = { loading: false, loaded: false, rows: [], error: '' };
  }

  async function ensureLvrAuditTabLoaded(force) {
    const tab = state.lvrAuditTab || (state.lvrAuditTab = { loading: false, loaded: false, rows: [], error: '' });
    if (tab.loading && !force) return;
    if (tab.loaded && !force) return;
    if (!token()) {
      tab.loading = false;
      tab.error = '請先登入工具箱';
      tab.loaded = true;
      if (state.tab === 'lvraudit') refreshLvrAuditAnalysis();
      return;
    }
    const seq = (tab._seq = (tab._seq || 0) + 1);
    tab.loading = true;
    tab.error = '';
    if (state.tab === 'lvraudit') refreshLvrAuditAnalysis();
    try {
      const res = await window.skyfunAuth.rpc('admin_lvr_audit_list', { p_token: token() });
      if (seq !== tab._seq) return;
      if (!res?.ok) throw new Error(res?.error || '讀取失敗');
      tab.rows = Array.isArray(res.rows) ? res.rows : [];
      lvrChkDetectBackend(tab.rows);
      tab.loaded = true;
    } catch (err) {
      if (seq !== tab._seq) return;
      tab.error = String(err.message || err);
      tab.loaded = true;
      tab.rows = [];
    } finally {
      if (seq === tab._seq) tab.loading = false;
      if (state.tab === 'lvraudit') refreshLvrAuditAnalysis();
    }
  }

  function lvrAuditNodeFaults(row) {
    const list = Array.isArray(row?.nodeFaults) ? row.nodeFaults : [];
    const cleaned = list
      .map((x) => ({ node: String(x?.node || '').trim(), person: String(x?.person || '').trim(), mismatch: x?.mismatch === true }))
      .filter((x) => x.node);
    if (cleaned.length) return cleaned;
    const node = String(row?.auditNode || '').trim();
    if (!node) return [];
    return node.split(/[、,，]/).map((n) => n.trim()).filter(Boolean).map((n, i) => ({
      node: n,
      person: i === 0 ? String(row?.reviewerName || '').trim() : ''
    }));
  }

  function lvrAuditStatusLabel(st) {
    if (st === 'approved') return ['is-ok', '已通過'];
    if (st === 'rejected') return ['is-err', '已退回'];
    return ['is-wait', '待稽核'];
  }

  function lvrAuditYm(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(d);
    const y = Number(parts.find((p) => p.type === 'year')?.value || 0);
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    if (!y) return '';
    return `${y - 1911}/${m}`;
  }

  function lvrAuditPersonCountMap(rows) {
    const map = new Map();
    for (const r of rows) {
      for (const f of lvrAuditNodeFaults(r)) {
        const name = f.person || '（未填）';
        map.set(name, (map.get(name) || 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }

  /** T-233：業務支援管理部依物件地址縣市拆成 KPI 地區（只影響錯誤排行分組，不改原始 office） */
  const LVR_BIZ_SUPPORT_OFFICE = '業務支援管理部';
  const LVR_CITY_REGIONS = [
    ['台北市', '台北'], ['新北市', '新北'], ['基隆市', '基隆'], ['宜蘭縣', '宜蘭'], ['桃園市', '桃園'],
    ['新竹市', '新竹'], ['新竹縣', '新竹'], ['苗栗縣', '苗栗'], ['台中市', '台中'], ['彰化縣', '彰化'],
    ['南投縣', '南投'], ['雲林縣', '雲林'], ['嘉義市', '嘉義'], ['嘉義縣', '嘉義'], ['台南市', '台南'],
    ['高雄市', '高雄'], ['屏東縣', '屏東'], ['台東縣', '台東'], ['花蓮縣', '花蓮'], ['澎湖縣', '澎湖'],
    ['金門縣', '金門'], ['連江縣', '連江']
  ];

  function lvrBizSupportRegion(address) {
    const s = String(address || '').replace(/臺/g, '台');
    let best = -1;
    let region = '';
    for (const [city, name] of LVR_CITY_REGIONS) {
      const i = s.indexOf(city);
      if (i >= 0 && (best < 0 || i < best)) {
        best = i;
        region = name;
      }
    }
    return region;
  }

  function lvrAuditOfficeRankName(r) {
    if (String(r.office || '').trim() === LVR_BIZ_SUPPORT_OFFICE) {
      const region = lvrBizSupportRegion(r.address);
      return `${LVR_BIZ_SUPPORT_OFFICE}（${region || '未分類'}）`;
    }
    return r.office;
  }

  function lvrAuditOfficeKey(r) {
    const o = lvrAuditOfficeRankName(r) || '（未填）';
    // T-233 後續：業務支援管理部（含各地區）不需要處經理，只顯示地區名稱（無「｜」後綴）
    if (String(r.office || '').trim() === LVR_BIZ_SUPPORT_OFFICE) return o;
    const m = r.officeManager || '（未填）';
    return `${o}｜處經理 ${m}`;
  }

  function lvrAuditSalesKey(r) {
    const name = String(r.salesName || '').trim() || '（未填）';
    const office = String(r.office || '').trim() || '（未填）';
    return `${name}｜${office}`;
  }

  function lvrAuditPersonOfficeCountMap(rows) {
    const map = new Map();
    for (const r of rows || []) {
      const office = String(r.office || '').trim() || '（未填）';
      for (const f of lvrAuditNodeFaults(r)) {
        const name = f.person || '（未填）';
        map.set(`${name}｜${office}`, (map.get(`${name}｜${office}`) || 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }

  function lvrPickedCount() {
    return Object.keys(state.lvrPicked || {}).length;
  }

  function lvrSimpleBits(r) {
    const when = lvrAuditWhen(r.createdAt);
    const faults = lvrAuditNodeFaults(r);
    const st = lvrAuditStatusLabel(r.reviewStatus || 'pending');
    const faultTags = faults
      .map((f) => `<span class="apt-lvr-node-tag">${esc(f.node)}｜${esc(f.person || '未填')}</span>${f.mismatch ? `<span class="apt-lvr-node-tag apt-lvr-node-tag--warn">${LVR_PAPER_MISMATCH}</span>` : ''}`)
      .join('');
    return { when, st, faultTags };
  }

  function lvrPickLabel(r) {
    const id = String(r.id ?? '');
    const on = !!state.lvrPicked[id];
    return `<label class="apt-lvr-pick"><input type="checkbox" data-lvr-pick="${esc(id)}" ${on ? 'checked' : ''}> 列入簡報</label>`;
  }

  function lvrSimpleCard(r) {
    const bits = lvrSimpleBits(r);
    return `<article class="apt-lvr-audit-card apt-lvr-audit-card--simple">
      ${lvrPickLabel(r)}
      <h4>${esc(r.address || '')}<span class="apt-lvr-status ${bits.st[0]}">${bits.st[1]}</span><span class="apt-lvr-month-tag">${esc(lvrAuditRowMonth(r))}</span>${bits.faultTags}</h4>
      <p class="apt-lvr-audit-meta">填寫人 <b>${esc(r.authorName || '')}</b> · ${esc(bits.when)} · ${esc(lvrSignMeta(r))} · ${esc(r.office || '')}｜處經理 ${esc(r.officeManager || '')} · 業務 ${esc(r.salesName || '')}</p>
      <p class="apt-lvr-audit-reason">${esc(r.errorReason || '')}</p>
    </article>`;
  }

  function lvrOfficeDrillHtml(ranked, key) {
    const rows = (ranked || []).filter((r) => lvrAuditOfficeKey(r) === key);
    if (!rows.length) {
      return `<section class="apt-lvr-office-drill"><p class="apt-empty">這個營業處在目前月份沒有可分析的案件。再點一次營業處可收合。</p></section>`;
    }
    const byNode = lvrAuditNodeCountMap(rows);
    const bySales = lvrAuditCountMap(rows, lvrAuditSalesKey);
    const byAuditor = lvrAuditPersonOfficeCountMap(rows);
    const nodeTotal = byNode.reduce((s, [, n]) => s + n, 0);
    const auditorTotal = byAuditor.reduce((s, [, n]) => s + n, 0);
    const pending = rows.filter((r) => (r.reviewStatus || 'pending') === 'pending').length;
    const approved = rows.filter((r) => r.reviewStatus === 'approved').length;
    return `<section class="apt-lvr-office-drill">
      <header class="apt-lvr-office-drill-head">
        <h4>${esc(key)}</h4>
        <p>再點一次這個營業處可收合</p>
      </header>
      <div class="apt-summary apt-lvr-ana-summary">
        <span class="apt-chip"><strong>${rows.length}</strong>錯誤件數</span>
        <span class="apt-chip"><strong>${pending}</strong>待稽核</span>
        <span class="apt-chip"><strong>${approved}</strong>已通過</span>
      </div>
      <div class="apt-lvr-ana-grid">
        ${lvrAuditRankTable('錯誤節點', '這個營業處', byNode, nodeTotal)}
        ${lvrAuditRankTable('業務人員', '姓名｜營業處', bySales, rows.length)}
        ${lvrAuditRankTable('審核人員', '誰錯｜營業處', byAuditor, auditorTotal)}
      </div>
      <h5 class="apt-lvr-office-drill-sub">簡單明細</h5>
      <div class="apt-lvr-audit-list">${rows.map((r) => lvrSimpleCard(r)).join('')}</div>
    </section>`;
  }

  function lvrAuditNodeCountMap(rows) {
    const map = new Map();
    for (const r of rows) {
      for (const f of lvrAuditNodeFaults(r)) {
        map.set(f.node, (map.get(f.node) || 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
  }

  function lvrRocDate(iso) {
    const m = String(iso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    return `${Number(m[1]) - 1911}/${m[2]}/${m[3]}`;
  }

  /** 115/10/28 以前簽約不計入處長停權；錯誤明細、獎金、排行仍要列。沒有簽約日的先算進停權，避免把查不到的案子直接拿掉 */
  function lvrCountsForSuspend(r) {
    const d = String(r.signingDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return true;
    return d >= LVR_RULE_START;
  }

  function lvrSignMeta(r) {
    const roc = lvrRocDate(r.signingDate);
    if (!roc) return '簽約日 無資料';
    return lvrCountsForSuspend(r) ? `簽約日 ${roc}` : `簽約日 ${roc}（115/10/28 前，不計入處長停權）`;
  }

  function lvrAuditRowMonth(r) {
    return r.auditMonth || lvrAuditYm(r.createdAt);
  }

  function lvrAuditWhen(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(d);
  }

  function lvrAuditAnalysisHtml() {
    const tab = state.lvrAuditTab || { loading: false, loaded: false, rows: [], error: '' };
    const allRows = tab.rows || [];
    const nowYm = lvrAuditYm();
    const dataMonths = [...new Set(allRows.map(lvrAuditRowMonth).filter(Boolean))];
    const months = [...new Set([nowYm, ...dataMonths])].sort().reverse();
    let selMonth = state.lvrAuditMonth;
    if (!selMonth || (selMonth !== 'all' && !months.includes(selMonth))) {
      selMonth = dataMonths.includes(nowYm) || !dataMonths.length ? nowYm : dataMonths.sort().reverse()[0];
    }
    state.lvrAuditMonth = selMonth;
    const monthLabel = (m) => {
      const [y, mm] = String(m).split('/');
      return `${y} 年 ${Number(mm)} 月`;
    };
    const monthPick = months.length
      ? `<label class="apt-lvr-month-pick">月份
          <select data-lvr-month>
            ${months.map((m) => `<option value="${esc(m)}"${m === selMonth ? ' selected' : ''}>${esc(monthLabel(m))}（${allRows.filter((r) => lvrAuditRowMonth(r) === m).length}）</option>`).join('')}
            <option value="all"${selMonth === 'all' ? ' selected' : ''}>全部月份（${allRows.length}）</option>
          </select>
        </label>`
      : '';
    const head = `<div class="apt-lvr-ana-head">
      <div>
        <h3 class="apt-sec-title">實價登錄稽核分析<small>排行看全部送出；獎金／停權只算後台通過</small></h3>
        <p class="apt-sub-note">依「歸屬月份」統計；查錯獎每案 300 元（通過後算給填寫人）；同處當月通過超過 3 件 → 處長系統修改權停權。115/10/28（辦法公布日）以前簽約的仍列入錯誤明細，只不計入處長停權。</p>
      </div>
      <div class="apt-lvr-ana-actions">
        ${monthPick}
        <button type="button" class="apt-btn apt-lvr-deck-btn" data-lvr-deck-open>線上簡報（<span data-lvr-pick-count>${lvrPickedCount()}</span>）</button>
        <button type="button" class="apt-btn" data-lvr-audit-refresh ${tab.loading ? 'disabled' : ''}>${tab.loading ? '讀取中…' : '重新整理'}</button>
      </div>
    </div>`;
    if (tab.loading && !tab.loaded) return `${head}<p class="apt-empty">讀取實登稽核中…</p>`;
    if (tab.error) return `${head}<p class="apt-empty">${esc(tab.error)}</p>`;
    if (!allRows.length) return `${head}<p class="apt-empty">尚無實登稽核紀錄。</p>`;
    const rows = selMonth === 'all' ? allRows : allRows.filter((r) => lvrAuditRowMonth(r) === selMonth);
    const total = rows.length;
    if (!total) {
      return `${head}<p class="apt-empty">${esc(monthLabel(selMonth))}尚無實登稽核紀錄。</p>`;
    }
    const ranked = rows.filter((r) => (r.reviewStatus || 'pending') !== 'rejected');
    const approved = rows.filter((r) => r.reviewStatus === 'approved');
    const pending = rows.filter((r) => (r.reviewStatus || 'pending') === 'pending');
    const byOfficeMgr = lvrAuditCountMap(ranked, lvrAuditOfficeKey);
    const bySales = lvrAuditCountMap(ranked, lvrAuditSalesKey);
    const byAuditor = lvrAuditPersonOfficeCountMap(ranked);
    const byNode = lvrAuditNodeCountMap(ranked);
    const auditorTotal = byAuditor.reduce((s, [, n]) => s + n, 0);
    const nodeTotal = byNode.reduce((s, [, n]) => s + n, 0);
    const rewardByAuthor = lvrAuditCountMap(approved, (r) => r.authorName);
    const rewardTotal = approved.reduce((s, r) => s + (Number(r.rewardAmount) || 300), 0);
    const officeMonth = new Map();
    for (const r of approved.filter(lvrCountsForSuspend)) {
      const ym = lvrAuditRowMonth(r);
      const office = r.office || '（未填）';
      const key = `${ym}\u0000${office}`;
      const cur = officeMonth.get(key) || { ym, office, n: 0, manager: r.officeManager || '' };
      cur.n += 1;
      if (r.officeManager) cur.manager = r.officeManager;
      officeMonth.set(key, cur);
    }
    const suspendList = [...officeMonth.values()]
      .filter((v) => v.n > 3)
      .sort((a, b) => b.ym.localeCompare(a.ym) || b.n - a.n);
    const topOffice = byOfficeMgr[0];
    const topAuditor = byAuditor[0];
    const medals = ['🥇', '🥈', '🥉'];
    const rewardHtml = rewardByAuthor.length
      ? `<div class="apt-lvr-rk-list">${rewardByAuthor
          .map(([name, n], i) => `<div class="apt-lvr-rk-item apt-lvr-rk-item--${i + 1}">
            <span class="apt-lvr-rk-medal">${medals[i] || i + 1}</span>
            <div class="apt-lvr-rk-main"><div class="apt-lvr-rk-who">${esc(name)}</div><div class="apt-lvr-rk-sub">稽核通過 ${n} 件</div></div>
            <div class="apt-lvr-rk-total"><strong>${(n * LVR_REWARD_PER_CASE).toLocaleString('zh-TW')}</strong><span>元</span></div>
          </div>`)
          .join('')}</div>`
      : '<p class="apt-lvr-rk-empty">尚無通過案件，後台稽核通過後就會上榜</p>';
    const suspendHtml = suspendList.length
      ? `<div class="apt-lvr-rk-list">${suspendList
          .map((x) => `<div class="apt-lvr-rk-item apt-lvr-rk-item--bad">
            <span class="apt-lvr-rk-medal">⛔</span>
            <div class="apt-lvr-rk-main"><div class="apt-lvr-rk-who">${esc(x.office)}<span class="apt-lvr-rk-team">處經理 ${esc(x.manager || '—')}</span></div><div class="apt-lvr-rk-sub">${esc(monthLabel(x.ym))} · 停權系統修改權限</div></div>
            <div class="apt-lvr-rk-total"><strong>${x.n}</strong><span>件</span></div>
          </div>`)
          .join('')}</div>`
      : `<p class="apt-lvr-rk-empty">${esc(selMonth === 'all' ? '目前' : monthLabel(selMonth))}尚無須停權處長</p>`;
    return `${head}
      <div class="apt-summary apt-lvr-ana-summary">
        <span class="apt-chip"><strong>${total}</strong>錯誤明細</span>
        <span class="apt-chip"><strong>${pending.length}</strong>待稽核</span>
        <span class="apt-chip"><strong>${approved.length}</strong>已通過</span>
        <span class="apt-chip apt-chip--ok"><strong>${rewardTotal.toLocaleString('zh-TW')}</strong>通過獎金</span>
        <span class="apt-chip apt-chip--warn"><strong>${esc((topOffice?.[0] || '—').split('｜')[0])}</strong>錯誤最多營業處（${topOffice?.[1] || 0}）</span>
        <span class="apt-chip apt-chip--warn"><strong>${esc(topAuditor?.[0] || '—')}</strong>審核人員錯最多（${topAuditor?.[1] || 0}）</span>
      </div>
      <section class="apt-block apt-block--charts">
        <h4 class="apt-sec-title">錯誤排行<small>含待稽核；退回不計</small></h4>
        ${ranked.length ? lvrAuditOfficePie(byOfficeMgr, ranked.length) : '<p class="apt-empty">尚無資料</p>'}
        <p class="apt-sub-note">點營業處看該處錯誤分析與簡單明細，再點一次收合。</p>
        ${state.lvrOfficeOpen ? lvrOfficeDrillHtml(ranked, state.lvrOfficeOpen) : ''}
        <div class="apt-lvr-policy-pair">
          <div class="apt-lvr-policy apt-lvr-policy--reward">
            <div class="apt-lvr-rk-head">
              <h5 class="apt-lvr-rk-title">🏆 查錯獎金排行</h5>
              <div class="apt-lvr-rk-pills">
                <span class="apt-lvr-rk-pill apt-lvr-rk-pill--gold">每案 ${LVR_REWARD_PER_CASE} 元</span>
                <span class="apt-lvr-rk-pill">後台通過後入帳</span>
              </div>
            </div>
            ${rewardHtml}
          </div>
          <div class="apt-lvr-policy apt-lvr-policy--suspend ${suspendList.length ? 'is-alert' : ''}">
            <div class="apt-lvr-rk-head">
              <h5 class="apt-lvr-rk-title">⚠️ 需停權處長</h5>
              <div class="apt-lvr-rk-pills">
                <span class="apt-lvr-rk-pill apt-lvr-rk-pill--red">同處當月通過 &gt; 3 件</span>
                <span class="apt-lvr-rk-pill">115/10/28 前簽約不計</span>
                <span class="apt-lvr-rk-pill">${esc(selMonth === 'all' ? '全部月份' : monthLabel(selMonth))}</span>
              </div>
            </div>
            ${suspendHtml}
          </div>
        </div>
        <details class="apt-lvr-rank-fold" data-lvr-rank-fold ${state.lvrRankOpen ? 'open' : ''}>
          <summary>排行明細<small>營業處／業務／審核人員／錯誤節點</small></summary>
          <div class="apt-lvr-ana-grid">
            ${lvrAuditRankTable('營業處／處經理', '什麼處｜處經理是誰', byOfficeMgr, ranked.length)}
            ${lvrAuditRankTable('業務人員排行', '姓名｜營業處', bySales, ranked.length)}
            ${lvrAuditRankTable('審核人員排行', '誰錯｜營業處', byAuditor, auditorTotal)}
            ${lvrAuditRankTable('錯誤節點排行', '物審／房客審／預審／複審／應入公司帳／領款收據', byNode, nodeTotal)}
          </div>
        </details>
      </section>
`;
  }



  const LVR_FIXED_MAX = 8;
  const LVR_FIXED_MAX_BYTES = 12 * 1024 * 1024;

  function lvrFixedProofList(raw) {
    const list = Array.isArray(raw) ? raw : [];
    return list
      .map((x) => ({
        url: String(x?.url || x?.dataUrl || '').trim(),
        name: String(x?.name || '修改證明').trim() || '修改證明',
        path: String(x?.path || '').trim(),
        kind: 'image'
      }))
      .filter((x) => x.url);
  }

  function lvrFixedInfo(r) {
    if (!r || !r.fixedConfirmedAt) return null;
    const proofs = lvrFixedProofList(r.fixedProofs);
    if (!proofs.length) return null;
    return { at: r.fixedConfirmedAt, by: String(r.fixedConfirmedBy || '').trim(), proofs };
  }

  /* ── 當初的複審檢核表（2026-12-19 為倢需求）──────────────────────────
   * 後端欄位 reviewChecklists：[{url,name,path,kind:'image'|'pdf'}]，由 pending-audit-review-checklist-20261219 新增。
   * 後端未套用前（清單沒有 reviewChecklists 欄位、或 v2 RPC 不存在）：
   *   - 仍顯示上傳區與必填驗證；確認改走舊 RPC admin_lvr_audit_confirm_fixed（只存修改證明）。
   *   - 非正式站：複審檢核表壓縮後暫存在本瀏覽器 localStorage，卡片加註「僅此瀏覽器」。
   *   - 正式站：不暫存，只提示檢核表尚未存進資料庫。
   * 後端套用後一律以資料庫為準（列上有 reviewChecklists 陣列就不看本機暫存）。 */
  const LVR_CHK_LOCAL_KEY = 'skyfun-lvr-audit-checklist-v1';
  const LVR_CHK_LOCAL_BUDGET = 2400000; // localStorage 約 5MB（UTF-16），留一半給其他功能
  const LVR_CHK_LOCAL_PDF_MAX = 600 * 1024; // PDF 原檔超過就只記檔名
  /** 'unknown'：還不知道；'yes'：後端已套用；'no'：後端尚未套用 */
  let lvrChkBackend = 'unknown';

  function lvrChkIsPreview() {
    if (typeof window.SKYFUN_PREVIEW === 'boolean') return window.SKYFUN_PREVIEW;
    return /(^|\.)pages\.dev$|^localhost$|^127\./.test(String(window.location?.hostname || ''));
  }

  /** RPC 不存在（後端 SQL 尚未套用）的錯誤 */
  function lvrRpcMissing(err) {
    const code = String(err?.code || err?.status || '');
    const msg = String(err?.message || err || '');
    return code === 'PGRST202' || code === '404' || code === '42883' ||
      /could not find the function|schema cache|PGRST202|\b404\b/i.test(msg);
  }

  function lvrChkKindOf(x) {
    const kind = String(x?.kind || '').toLowerCase();
    if (kind === 'pdf' || kind === 'image') return kind;
    const s = String(x?.path || x?.name || x?.url || '').toLowerCase();
    return /\.pdf(\?|$)|^data:application\/pdf/.test(s) ? 'pdf' : 'image';
  }

  function lvrChecklistList(raw) {
    const list = Array.isArray(raw) ? raw : [];
    return list
      .filter((x) => x && typeof x === 'object' && (x.url || x.dataUrl || x.name))
      .map((x) => ({
        // 只接受 https 或本機圖片／PDF dataURL，避免 javascript: 之類的連結
        url: (() => {
          const u = String(x.url || x.dataUrl || '').trim();
          return /^https:\/\/|^data:(image\/|application\/pdf)/i.test(u) ? u : '';
        })(),
        name: String(x.name || '複審檢核表').trim() || '複審檢核表',
        path: String(x.path || '').trim(),
        kind: lvrChkKindOf(x)
      }));
  }

  function lvrChkLocalAll() {
    try {
      const obj = JSON.parse(window.localStorage?.getItem(LVR_CHK_LOCAL_KEY) || '{}');
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function lvrChkLocalGet(id) {
    const hit = lvrChkLocalAll()[String(id)];
    return hit && Array.isArray(hit.items) ? hit : null;
  }

  /** 寫入本機暫存；容量不足時先丟掉最舊的案件，再不行就只留檔名。回傳是否成功。 */
  function lvrChkLocalSet(id, items) {
    try {
      const all = lvrChkLocalAll();
      if (items && items.length) all[String(id)] = { items, at: new Date().toISOString() };
      else delete all[String(id)];
      const tryWrite = (obj) => {
        const s = JSON.stringify(obj);
        if (s.length > LVR_CHK_LOCAL_BUDGET) return false;
        try {
          window.localStorage.setItem(LVR_CHK_LOCAL_KEY, s);
          return true;
        } catch (_) {
          return false;
        }
      };
      if (tryWrite(all)) return true;
      const others = Object.keys(all)
        .filter((k) => k !== String(id))
        .sort((a, b) => String(all[a]?.at || '').localeCompare(String(all[b]?.at || '')));
      while (others.length) {
        delete all[others.shift()];
        if (tryWrite(all)) return true;
      }
      if (all[String(id)]) {
        all[String(id)].items = all[String(id)].items.map((x) => ({ ...x, url: '' }));
        return tryWrite(all);
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  /** 卡片要顯示的複審檢核表：資料庫有欄位就以資料庫為準；否則看本機暫存（僅非正式站）。 */
  function lvrChecklistsOf(r) {
    if (!r) return { items: [], local: false };
    if (Array.isArray(r.reviewChecklists)) return { items: lvrChecklistList(r.reviewChecklists), local: false };
    if (!r.fixedConfirmedAt || !lvrChkIsPreview()) return { items: [], local: false };
    const hit = lvrChkLocalGet(r.id);
    return { items: hit ? lvrChecklistList(hit.items) : [], local: true };
  }

  /** 依清單判斷後端是否已套用（有任何一列帶 reviewChecklists 陣列＝已套用） */
  function lvrChkDetectBackend(rows) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return;
    lvrChkBackend = list.some((x) => x && Array.isArray(x.reviewChecklists)) ? 'yes' : 'no';
  }

  function lvrChecklistHtml(r) {
    const { items, local } = lvrChecklistsOf(r);
    if (!items.length) return '';
    const id = esc(String(r.id ?? ''));
    let imgNo = 0;
    const cells = items
      .map((c, i) => {
        const name = c.name || `複審檢核表 ${i + 1}`;
        if (c.kind === 'image' && c.url) {
          const k = imgNo++;
          return `<button type="button" class="apt-lvr-fixed-proof" data-lvr-fixed-chk="${id}" data-lvr-fixed-chk-i="${k}" aria-label="查看複審檢核表 ${i + 1}">
            <img src="${esc(r2LvrRead(c.url))}" alt="${esc(name)}">
          </button>`;
        }
        if (c.url) {
          // PDF：資料庫網址開新分頁；本機 dataURL 瀏覽器多半擋開新分頁，改成下載
          const isData = /^data:/i.test(c.url);
          return `<a class="apt-lvr-fixed-pdf" href="${esc(r2LvrRead(c.url))}" ${isData ? `download="${esc(name)}"` : 'target="_blank" rel="noopener"'} title="${esc(name)}">📄 ${esc(name.slice(0, 24))}</a>`;
        }
        return `<span class="apt-lvr-fixed-pdf is-nofile" title="檔案太大，本機只記下檔名">${c.kind === 'pdf' ? '📄' : '🖼'} ${esc(name.slice(0, 24))}</span>`;
      })
      .join('');
    const note = local ? '<small class="apt-lvr-fixed-local">僅此瀏覽器（資料庫尚未套用）</small>' : '';
    return `<div class="apt-lvr-fixed-proofs apt-lvr-fixed-chks"><span class="apt-lvr-fixed-proof-kicker">當初的複審檢核表${note}</span><div class="apt-lvr-fixed-proof-list">${cells}</div></div>`;
  }

  function lvrFixedProofsHtml(r, info) {
    const proofs = info?.proofs || [];
    if (!proofs.length) return '';
    const id = esc(String(r.id ?? ''));
    const items = proofs
      .map((p, i) => `<button type="button" class="apt-lvr-fixed-proof" data-lvr-fixed-proof="${id}" data-lvr-fixed-proof-i="${i}" aria-label="查看修改證明 ${i + 1}">
        <img src="${esc(r2LvrRead(p.url))}" alt="${esc(p.name || `修改證明 ${i + 1}`)}">
      </button>`)
      .join('');
    // 舊案件沒有複審檢核表時 lvrChecklistHtml 回空字串，只顯示原修改證明
    return `<div class="apt-lvr-fixed-proofs"><span class="apt-lvr-fixed-proof-kicker">修改證明</span><div class="apt-lvr-fixed-proof-list">${items}</div></div>${lvrChecklistHtml(r)}`;
  }

  /** 實登稽核：LINE 通知結果（處長／秘書）。後端 pending-lvr-audit-line-notify 套用前沒有 notify 欄位，不顯示任何東西。 */
  function lvrNotifyInfo(r) {
    return Array.isArray(r?.notify) ? r.notify : null;
  }

  function lvrNotifyHtml(r, withBtn) {
    const list = lvrNotifyInfo(r);
    if (!list) return '';
    const test = list.some((n) => n.mode === 'test');
    const okList = list.filter((n) => n.status === 'sent');
    const bad = list.filter((n) => n.status !== 'sent');
    const label = (n) => `${esc(n.role)}${n.name ? ` ${esc(n.name)}` : ''}`;
    const parts = [];
    if (!list.length) {
      parts.push('<span class="apt-lvr-notify-none">尚未通知（此筆建立時通知功能還沒開通）</span>');
    } else {
      if (okList.length) {
        parts.push(`<span class="apt-lvr-notify-ok">${test ? '測試模式：已 LINE 通知簡為倢（原本應通知 ' : '已 LINE 通知：'}${okList.map(label).join('、')}${test ? '）' : ''}</span>`);
      }
      if (bad.length) {
        parts.push(`<span class="apt-lvr-notify-bad">未通知到：${bad.map((n) => `${label(n)}（${esc(n.reason || '原因不明')}）`).join('；')}</span>`);
      }
    }
    const me = myName();
    const canResend = withBtn && (r.authorName === me || lvrCanResendNotify());
    const btn = canResend
      ? `<button type="button" class="apt-btn-lite apt-lvr-notify-btn" data-lvr-notify-resend="${esc(String(r.id ?? ''))}">重新通知</button>`
      : '';
    return `<div class="apt-lvr-notify-bar">${parts.join('')}${btn}</div>`;
  }

  function lvrCanResendNotify() {
    try {
      const u = window.skyfunAuth?.getUser?.() || {};
      const team = String(u.team || '').trim();
      const title = String(u.job_title || u.jobTitle || '').trim();
      return team === '行政管理部' || team === '總經理室' || /行政/.test(title);
    } catch (_) {
      return false;
    }
  }

  async function onLvrNotifyResend(btn) {
    const id = Number(btn.getAttribute('data-lvr-notify-resend'));
    if (!id) return;
    if (!window.confirm('要再發一次 LINE 通知處長與被抓錯的秘書嗎？')) return;
    btn.disabled = true;
    try {
      const res = await window.skyfunAuth.rpc('admin_lvr_audit_notify_resend', { p_token: token(), p_id: id });
      if (!res?.ok) throw new Error(res?.error || '重新通知失敗');
      const row = res.row;
      const tab = state.lvrAuditTab;
      if (row && tab?.rows) {
        const i = tab.rows.findIndex((x) => Number(x.id) === id);
        if (i >= 0) tab.rows[i] = row;
      }
      if (state.tab === 'lvraudit') refreshLvrAuditAnalysis();
    } catch (err) {
      btn.disabled = false;
      window.alert(String(err.message || err));
    }
  }

  function lvrFixedBarHtml(r) {
    const info = lvrFixedInfo(r);
    const on = !!info;
    const when = on ? lvrAuditWhen(info.at) : '';
    const who = on ? (info.by || '未具名') : '';
    const label = on ? '已確認修改完畢' : '確認已修改完畢';
    const meta = on
      ? `<span class="apt-lvr-fixed-meta">${esc(who)}${when ? ` · ${esc(when)}` : ''}</span>`
      : '';
    return `${lvrFixedProofsHtml(r, info)}<div class="apt-lvr-fixed-bar">
      <button type="button" class="apt-lvr-fixed-btn" data-lvr-audit-fixed="${esc(String(r.id ?? ''))}" aria-pressed="${on ? 'true' : 'false'}">${label}</button>
      ${meta}
    </div>`;
  }

  function closeLvrFixedDialog() {
    document.getElementById('apt-lvr-fixed-dlg')?.remove();
    document.removeEventListener('paste', onLvrFixedPaste, true);
    document.removeEventListener('keydown', onLvrFixedDlgKey, true);
  }

  function closeLvrFixedLightbox() {
    document.getElementById('apt-lvr-fixed-lightbox')?.remove();
  }

  function openLvrFixedLightbox(urls, index, label) {
    const list = (urls || []).filter(Boolean);
    if (!list.length) return;
    closeLvrFixedLightbox();
    let i = Math.max(0, Math.min(list.length - 1, Number(index) || 0));
    const root = document.createElement('div');
    root.id = 'apt-lvr-fixed-lightbox';
    root.className = 'apt-lvr-fixed-lightbox';
    const paint = () => {
      root.querySelector('img').src = list[i];
      root.querySelector('[data-lvr-lb-no]').textContent = String(i + 1);
      root.querySelector('[data-lvr-lb-prev]').disabled = list.length < 2;
      root.querySelector('[data-lvr-lb-next]').disabled = list.length < 2;
    };
    root.innerHTML = `<div class="apt-lvr-fixed-lightbox-backdrop" data-lvr-lb-close></div>
      <button type="button" class="apt-lvr-fixed-lightbox-nav" data-lvr-lb-prev aria-label="上一張">‹</button>
      <figure class="apt-lvr-fixed-lightbox-stage">
        <img src="${esc(list[i])}" alt="${esc(label || '修改證明')}">
        <figcaption><span data-lvr-lb-no>${i + 1}</span>／${list.length}</figcaption>
      </figure>
      <button type="button" class="apt-lvr-fixed-lightbox-nav" data-lvr-lb-next aria-label="下一張">›</button>
      <button type="button" class="apt-lvr-fixed-lightbox-close" data-lvr-lb-close aria-label="關閉">關閉</button>`;
    document.body.appendChild(root);
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-lvr-lb-close]')) {
        closeLvrFixedLightbox();
        return;
      }
      if (e.target.closest('[data-lvr-lb-prev]')) {
        i = (i - 1 + list.length) % list.length;
        paint();
        return;
      }
      if (e.target.closest('[data-lvr-lb-next]')) {
        i = (i + 1) % list.length;
        paint();
      }
    });
  }

  function onLvrFixedDlgKey(e) {
    if (e.key === 'Escape') {
      if (document.getElementById('apt-lvr-fixed-lightbox')) {
        closeLvrFixedLightbox();
        e.preventDefault();
        return;
      }
      if (document.getElementById('apt-lvr-fixed-dlg')) {
        closeLvrFixedDialog();
        e.preventDefault();
      }
    }
  }

  function lvrFixedIsImageFile(file) {
    if (!file) return false;
    if (String(file.type || '').startsWith('image/')) return true;
    return isLvrImageExt(lvrAuditFileExt(file.name, file.type));
  }

  function lvrChkIsPdfFile(file) {
    if (!file) return false;
    if (/pdf/i.test(String(file.type || ''))) return true;
    return lvrAuditFileExt(file.name, file.type) === 'pdf';
  }

  async function uploadLvrFixedProofs(id, files) {
    const sb = lvrAuditSbClient();
    const out = [];
    for (const file of files) {
      const ext = lvrAuditFileExt(file.name, file.type) || 'jpg';
      if (!isLvrImageExt(ext)) throw new Error(`「${file.name || '檔案'}」不是圖片`);
      const prep = await window.skyfunAuth.rpc('admin_lvr_audit_prepare_fixed_upload', {
        p_token: token(),
        p_id: Number(id),
        p_ext: ext
      });
      if (!prep?.ok) throw new Error(prep?.error || '無法準備上傳證明');
      await r2LvrDualWrite(prep.path, file, file.type || 'image/jpeg');
      const { error } = await sb.storage.from('admin-lvr-audit').upload(prep.path, file, {
        contentType: file.type || 'image/jpeg',
        upsert: false
      });
      if (error) throw new Error(error.message || '上傳失敗');
      out.push({
        url: prep.publicUrl,
        name: String(file.name || prep.path).slice(0, 120),
        path: prep.path,
        kind: 'image'
      });
    }
    return out;
  }

  /** 上傳當初的複審檢核表（圖片或 PDF），路徑由後端決定：{uid}/fixed/{id}/checklist/{uuid}.{ext} */
  async function uploadLvrChecklists(id, files) {
    const sb = lvrAuditSbClient();
    const out = [];
    for (const file of files) {
      const pdf = lvrChkIsPdfFile(file);
      const ext = pdf ? 'pdf' : (lvrAuditFileExt(file.name, file.type) || 'jpg');
      if (!pdf && !isLvrImageExt(ext)) throw new Error(`「${file.name || '檔案'}」不是圖片或 PDF`);
      const prep = await window.skyfunAuth.rpc('admin_lvr_audit_prepare_checklist_upload', {
        p_token: token(),
        p_id: Number(id),
        p_ext: ext
      });
      if (!prep?.ok) throw new Error(prep?.error || '無法準備上傳複審檢核表');
      await r2LvrDualWrite(prep.path, file, file.type || (pdf ? 'application/pdf' : 'image/jpeg'));
      const { error } = await sb.storage.from('admin-lvr-audit').upload(prep.path, file, {
        contentType: file.type || (pdf ? 'application/pdf' : 'image/jpeg'),
        upsert: false
      });
      if (error) throw new Error(error.message || '複審檢核表上傳失敗');
      out.push({
        url: prep.publicUrl,
        name: String(file.name || prep.path).slice(0, 120),
        path: prep.path,
        kind: pdf ? 'pdf' : 'image'
      });
    }
    return out;
  }

  function lvrReadDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(fr.error || new Error('讀檔失敗'));
      fr.readAsDataURL(file);
    });
  }

  /** 圖片壓成長邊 900px 的 JPEG dataURL；環境不支援 canvas 時回空字串 */
  async function lvrShrinkImage(file, max = 900, quality = 0.7) {
    const canvas = document.createElement('canvas');
    let ctx = null;
    try {
      ctx = canvas.getContext ? canvas.getContext('2d') : null;
    } catch (_) {
      ctx = null;
    }
    if (!ctx || typeof Image === 'undefined') return '';
    const src = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        const t = setTimeout(() => reject(new Error('timeout')), 5000);
        im.onload = () => { clearTimeout(t); resolve(im); };
        im.onerror = () => { clearTimeout(t); reject(new Error('load')); };
        im.src = src;
      });
      const w0 = img.naturalWidth || img.width || 1;
      const h0 = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, max / Math.max(w0, h0));
      canvas.width = Math.max(1, Math.round(w0 * scale));
      canvas.height = Math.max(1, Math.round(h0 * scale));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', quality);
    } finally {
      URL.revokeObjectURL(src);
    }
  }

  /** 後端未套用時的本機暫存項目：圖片壓縮成小圖、小 PDF 存原檔，太大只記檔名 */
  async function lvrChkLocalItems(files) {
    const out = [];
    for (const file of files) {
      const pdf = lvrChkIsPdfFile(file);
      const name = String(file.name || (pdf ? '複審檢核表.pdf' : '複審檢核表')).slice(0, 120);
      let url = '';
      try {
        if (pdf) {
          url = file.size <= LVR_CHK_LOCAL_PDF_MAX ? await lvrReadDataUrl(file) : '';
        } else {
          url = await lvrShrinkImage(file).catch(() => '');
          if (!url && file.size <= 300 * 1024) url = await lvrReadDataUrl(file);
        }
      } catch (_) {
        url = '';
      }
      out.push({ url, name, path: '', kind: pdf ? 'pdf' : 'image' });
    }
    return out;
  }

  function onLvrFixedPaste(e) {
    const dlg = document.getElementById('apt-lvr-fixed-dlg');
    if (!dlg || dlg._adding) return;
    // 預設貼到修改證明；使用者最後點過複審檢核表區才貼到檢核表（同一張只會進一邊）
    const zone = dlg._pasteZone === 'chk' ? 'chk' : 'proof';
    const items = Array.from(e.clipboardData?.items || []);
    const files = items
      .map((it) => {
        const type = String(it.type || '');
        const ok = type.startsWith('image/') || (zone === 'chk' && /pdf/i.test(type));
        return ok ? it.getAsFile() : null;
      })
      .filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    dlg._addFiles?.(files, zone);
  }

  function openLvrFixedDialog(id) {
    const row = (state.lvrAuditTab?.rows || []).find((x) => String(x.id) === String(id));
    closeLvrFixedDialog();
    closeLvrFixedLightbox();
    const files = [];
    const chkFiles = [];
    const root = document.createElement('div');
    root.id = 'apt-lvr-fixed-dlg';
    root.className = 'apt-lvr-fixed-dlg';
    root._pasteZone = 'proof';
    root.innerHTML = `<div class="apt-lvr-fixed-dlg-backdrop" data-lvr-fixed-dlg-close></div>
      <div class="apt-lvr-fixed-dlg-panel" role="dialog" aria-modal="true" aria-labelledby="apt-lvr-fixed-dlg-title" tabindex="-1">
        <h3 id="apt-lvr-fixed-dlg-title">上傳修改證明</h3>
        <p class="apt-lvr-fixed-dlg-lead">請至少上傳 1 張截圖證明這件已修改完成，並附上<b>當初的複審檢核表</b>。可一次選多張、拖曳進來，或直接貼上（Ctrl+V／Cmd+V，預設貼到修改證明；先點一下複審檢核表區再貼，就會貼到檢核表）。手機可拍照或從相簿選圖。</p>
        ${row?.address ? `<p class="apt-lvr-fixed-dlg-addr">${esc(row.address)}</p>` : ''}
        <section class="apt-lvr-fixed-zone is-paste" data-lvr-zone="proof">
          <h4 class="apt-lvr-fixed-zone-title">修改證明<em>必填</em></h4>
          <label class="apt-lvr-fixed-drop" data-lvr-fixed-drop>
            <input type="file" accept="image/*" multiple data-lvr-fixed-pick>
            <strong>＋ 點此選圖、拖曳到這裡，或直接貼上</strong>
            <small>JPG／PNG，最多 ${LVR_FIXED_MAX} 張，單張 12MB 內</small>
          </label>
          <div class="apt-lvr-fixed-dlg-picks">
            <label class="apt-btn"><input type="file" accept="image/*" multiple data-lvr-fixed-pick hidden>選取圖片</label>
            <label class="apt-btn"><input type="file" accept="image/*" capture="environment" data-lvr-fixed-pick hidden>拍照</label>
          </div>
          <div class="apt-lvr-fixed-dlg-preview" data-lvr-fixed-preview></div>
        </section>
        <section class="apt-lvr-fixed-zone apt-lvr-fixed-zone--chk" data-lvr-zone="chk" data-lvr-chk-zone>
          <h4 class="apt-lvr-fixed-zone-title">當初的複審檢核表<em>必填</em></h4>
          <label class="apt-lvr-fixed-drop" data-lvr-chk-drop>
            <input type="file" accept="image/*,application/pdf,.pdf" multiple data-lvr-chk-pick>
            <strong>＋ 點此選檔、拖曳到這裡，或點這區後貼上</strong>
            <small>圖片（JPG／PNG／GIF／WEBP）或 PDF，最多 ${LVR_FIXED_MAX} 個，單檔 12MB 內</small>
          </label>
          <div class="apt-lvr-fixed-dlg-picks">
            <label class="apt-btn"><input type="file" accept="image/*,application/pdf,.pdf" multiple data-lvr-chk-pick hidden>選取檔案</label>
            <label class="apt-btn"><input type="file" accept="image/*" capture="environment" data-lvr-chk-pick hidden>拍照</label>
          </div>
          <div class="apt-lvr-fixed-dlg-preview" data-lvr-chk-preview></div>
        </section>
        <p class="apt-lvr-fixed-dlg-msg" data-lvr-fixed-msg role="status" aria-live="polite"></p>
        <div class="apt-lvr-fixed-dlg-actions">
          <button type="button" class="apt-btn" data-lvr-fixed-dlg-close>取消</button>
          <button type="button" class="apt-op-save" data-lvr-fixed-submit disabled>確認已修改完畢</button>
        </div>
      </div>`;
    document.body.appendChild(root);
    const zones = {
      proof: {
        files,
        preview: root.querySelector('[data-lvr-fixed-preview]'),
        drop: root.querySelector('[data-lvr-fixed-drop]'),
        picks: root.querySelectorAll('[data-lvr-fixed-pick]'),
        removeAttr: 'data-lvr-fixed-remove',
        label: '修改證明',
        allowPdf: false
      },
      chk: {
        files: chkFiles,
        preview: root.querySelector('[data-lvr-chk-preview]'),
        drop: root.querySelector('[data-lvr-chk-drop]'),
        picks: root.querySelectorAll('[data-lvr-chk-pick]'),
        removeAttr: 'data-lvr-chk-remove',
        label: '複審檢核表',
        allowPdf: true
      }
    };
    const chkSection = root.querySelector('[data-lvr-chk-zone]');
    const msg = root.querySelector('[data-lvr-fixed-msg]');
    const submit = root.querySelector('[data-lvr-fixed-submit]');
    const setMsg = (text, isErr) => {
      msg.textContent = text || '';
      msg.classList.toggle('is-err', !!isErr);
    };
    const setPasteZone = (key) => {
      root._pasteZone = key === 'chk' ? 'chk' : 'proof';
      root.querySelectorAll('[data-lvr-zone]').forEach((el) => {
        el.classList.toggle('is-paste', el.getAttribute('data-lvr-zone') === root._pasteZone);
      });
    };
    const thumbHtml = (z, f, i) => {
      const isPdf = z.allowPdf && lvrChkIsPdfFile(f);
      const body = isPdf
        ? `<span class="apt-lvr-fixed-dlg-pdf" title="${esc(f.name || 'PDF')}">📄<b>PDF</b></span>`
        : `<img src="${esc(f._preview)}" alt="${esc(f.name || z.label)}">`;
      return `<figure class="apt-lvr-fixed-dlg-thumb">
          ${body}
          <button type="button" class="apt-lvr-fixed-dlg-remove" ${z.removeAttr}="${i}" aria-label="移除">×</button>
          <figcaption>${esc((f.name || (isPdf ? '檢核表.pdf' : '截圖')).slice(0, 18))}</figcaption>
        </figure>`;
    };
    const paint = () => {
      for (const z of Object.values(zones)) {
        z.preview.innerHTML = z.files.map((f, i) => thumbHtml(z, f, i)).join('');
      }
      if (chkFiles.length) chkSection.classList.remove('is-missing');
      // 修改證明至少 1 張就能按送出；缺複審檢核表時按下去會提示（不讓按鈕默默灰掉）
      submit.disabled = files.length < 1 || !!root._saving;
      if (files.length || chkFiles.length) {
        setMsg(`修改證明 ${files.length}／${LVR_FIXED_MAX} 張 · 複審檢核表 ${chkFiles.length}／${LVR_FIXED_MAX} 個`, false);
      }
    };
    const addFiles = (list, zoneKey) => {
      const z = zones[zoneKey === 'chk' ? 'chk' : 'proof'];
      setMsg('');
      let err = '';
      for (const file of list || []) {
        if (z.files.length >= LVR_FIXED_MAX) {
          err = `${z.label}最多上傳 ${LVR_FIXED_MAX} ${z.allowPdf ? '個' : '張'}`;
          break;
        }
        const isPdf = z.allowPdf && lvrChkIsPdfFile(file);
        if (!isPdf && !lvrFixedIsImageFile(file)) {
          err = z.allowPdf
            ? `「${file.name || '檔案'}」不是圖片或 PDF`
            : `「${file.name || '檔案'}」不是圖片，請用 JPG 或 PNG`;
          continue;
        }
        if (file.size > LVR_FIXED_MAX_BYTES) {
          err = `「${file.name || '檔案'}」超過 12MB`;
          continue;
        }
        if (!isPdf) {
          try {
            file._preview = URL.createObjectURL(file);
          } catch (_) {
            file._preview = '';
          }
        }
        z.files.push(file);
      }
      paint();
      if (err) setMsg(err, true);
    };
    root._addFiles = addFiles;
    for (const [key, z] of Object.entries(zones)) {
      z.picks.forEach((input) => {
        input.addEventListener('change', () => {
          setPasteZone(key);
          addFiles(Array.from(input.files || []), key);
          input.value = '';
        });
      });
      ['dragenter', 'dragover'].forEach((ev) => {
        z.drop.addEventListener(ev, (e) => {
          e.preventDefault();
          z.drop.classList.add('is-over');
        });
      });
      z.drop.addEventListener('dragleave', () => z.drop.classList.remove('is-over'));
      z.drop.addEventListener('drop', (e) => {
        e.preventDefault();
        z.drop.classList.remove('is-over');
        setPasteZone(key);
        addFiles(Array.from(e.dataTransfer?.files || []), key);
      });
    }
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-lvr-fixed-dlg-close]')) {
        closeLvrFixedDialog();
        return;
      }
      const zoneEl = e.target.closest('[data-lvr-zone]');
      if (zoneEl) setPasteZone(zoneEl.getAttribute('data-lvr-zone'));
      for (const z of Object.values(zones)) {
        const rm = e.target.closest(`[${z.removeAttr}]`);
        if (!rm) continue;
        const i = Number(rm.getAttribute(z.removeAttr));
        const gone = z.files.splice(i, 1)[0];
        if (gone?._preview) URL.revokeObjectURL(gone._preview);
        paint();
        if (!files.length && !chkFiles.length) setMsg('');
        return;
      }
    });
    submit.addEventListener('click', async () => {
      if (root._saving) return;
      if (files.length < 1) {
        setMsg('請至少上傳 1 張修改證明截圖', true);
        return;
      }
      if (chkFiles.length < 1) {
        chkSection.classList.add('is-missing');
        setMsg('請先上傳當初的複審檢核表再送出', true);
        try {
          chkSection.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        } catch (_) {
          /* 舊瀏覽器不支援參數時略過 */
        }
        return;
      }
      root._saving = true;
      submit.disabled = true;
      setMsg('正在確認…', false);
      try {
        const out = await saveLvrFixedConfirm(id, files, chkFiles);
        closeLvrFixedDialog();
        if (out?.notice) window.alert(out.notice);
      } catch (err) {
        root._saving = false;
        submit.disabled = files.length < 1;
        setMsg(String(err.message || err), true);
      }
    });
    document.addEventListener('paste', onLvrFixedPaste, true);
    document.addEventListener('keydown', onLvrFixedDlgKey, true);
    root.querySelector('.apt-lvr-fixed-dlg-panel')?.focus();
  }

  function lvrFixedApplyRow(id, row) {
    if (!row || !Array.isArray(state.lvrAuditTab?.rows)) return;
    const i = state.lvrAuditTab.rows.findIndex((x) => String(x.id) === String(id));
    if (i >= 0) state.lvrAuditTab.rows[i] = { ...state.lvrAuditTab.rows[i], ...row };
  }

  /**
   * 確認已修改完畢：修改證明 ≥1、複審檢核表 ≥1。
   * 後端已套用 → 上傳檢核表並呼叫 admin_lvr_audit_confirm_fixed_v2。
   * 後端未套用（RPC 不存在）→ 改走舊 RPC 只存修改證明，檢核表依站別暫存本機或提示。
   * 回傳 { notice }：需要提示使用者的訊息（空字串表示不用提示）。
   */
  async function saveLvrFixedConfirm(id, files, chkFiles) {
    const chks = Array.from(chkFiles || []);
    if (!chks.length) throw new Error('請先上傳當初的複審檢核表再送出');
    const proofs = await uploadLvrFixedProofs(id, files);
    if (lvrChkBackend !== 'no') {
      try {
        const checklists = await uploadLvrChecklists(id, chks);
        const res = await window.skyfunAuth.rpc('admin_lvr_audit_confirm_fixed_v2', {
          p_token: token(),
          p_id: Number(id),
          p_confirmed: true,
          p_proofs: proofs,
          p_checklists: checklists
        });
        if (!res?.ok) throw new Error(res?.error || '儲存失敗');
        lvrChkBackend = 'yes';
        lvrChkLocalSet(id, []); // 以資料庫為準，清掉這筆的本機暫存
        lvrFixedApplyRow(id, res.row);
        refreshLvrAuditAnalysis();
        return { notice: '' };
      } catch (err) {
        if (!lvrRpcMissing(err)) throw err;
        lvrChkBackend = 'no';
      }
    }
    return saveLvrFixedConfirmLegacy(id, proofs, chks);
  }

  /** 後端尚未套用：舊 RPC 照常確認（只存修改證明），複審檢核表另外處理 */
  async function saveLvrFixedConfirmLegacy(id, proofs, chks) {
    const res = await window.skyfunAuth.rpc('admin_lvr_audit_confirm_fixed', {
      p_token: token(),
      p_id: Number(id),
      p_confirmed: true,
      p_proofs: proofs
    });
    if (!res?.ok) throw new Error(res?.error || '儲存失敗');
    lvrFixedApplyRow(id, res.row);
    let notice = '';
    if (lvrChkIsPreview()) {
      let saved = false;
      try {
        saved = lvrChkLocalSet(id, await lvrChkLocalItems(chks));
      } catch (_) {
        saved = false;
      }
      if (!saved) notice = '已確認修改完畢。資料庫尚未開通複審檢核表欄位，且這個瀏覽器的暫存空間不足，這次的複審檢核表沒有保存，請另行留存。';
    } else {
      notice = '已確認修改完畢（修改證明已儲存）。\n系統資料庫尚未開通「當初的複審檢核表」欄位，這次附的檢核表沒有存進資料庫，請先另行留存。';
    }
    try {
      refreshLvrAuditAnalysis();
    } catch (_) {
      /* 畫面重繪失敗不影響已完成的確認 */
    }
    return { notice };
  }

  async function withdrawLvrFixed(id) {
    if (!window.confirm('確定撤回這筆「已確認修改完畢」？卡片會恢復原色，修改證明與當初的複審檢核表也會從這筆紀錄拿掉；之後若再確認，需要重新上傳。')) return;
    let res = null;
    if (lvrChkBackend !== 'no') {
      try {
        res = await window.skyfunAuth.rpc('admin_lvr_audit_confirm_fixed_v2', {
          p_token: token(),
          p_id: Number(id),
          p_confirmed: false,
          p_proofs: [],
          p_checklists: []
        });
        lvrChkBackend = 'yes';
      } catch (err) {
        if (!lvrRpcMissing(err)) throw err;
        lvrChkBackend = 'no';
        res = null;
      }
    }
    if (!res) {
      res = await window.skyfunAuth.rpc('admin_lvr_audit_confirm_fixed', {
        p_token: token(),
        p_id: Number(id),
        p_confirmed: false,
        p_proofs: []
      });
    }
    if (!res?.ok) throw new Error(res?.error || '撤回失敗');
    lvrChkLocalSet(id, []); // 本機暫存的檢核表一併清掉（Storage 檔案不刪）
    lvrFixedApplyRow(id, res.row);
    refreshLvrAuditAnalysis();
  }

  async function onLvrFixedButtonClick(btn) {
    const id = String(btn.getAttribute('data-lvr-audit-fixed') || '');
    if (!id) return;
    if (!token()) {
      window.alert('請先登入工具箱');
      return;
    }
    const row = (state.lvrAuditTab?.rows || []).find((x) => String(x.id) === id);
    if (lvrFixedInfo(row || { id })) {
      btn.disabled = true;
      try {
        await withdrawLvrFixed(id);
      } catch (err) {
        window.alert(String(err.message || err));
      } finally {
        btn.disabled = false;
      }
      return;
    }
    openLvrFixedDialog(id);
  }

  function lvrAuditRecordsHtml() {
    const tab = state.lvrAuditTab || { loading: false, loaded: false, rows: [], error: '' };
    const allRows = tab.rows || [];
    const nowYm = lvrAuditYm();
    const dataMonths = [...new Set(allRows.map(lvrAuditRowMonth).filter(Boolean))];
    const months = [...new Set([nowYm, ...dataMonths])].sort().reverse();
    let selMonth = state.lvrAuditRecMonth || '';
    if (!selMonth || !months.includes(selMonth)) {
      selMonth = dataMonths.includes(nowYm) || !dataMonths.length ? nowYm : dataMonths.sort().reverse()[0];
      state.lvrAuditRecMonth = selMonth;
    }
    const monthLabel = (m) => {
      const [y, mm] = String(m).split('/');
      return `${y} 年 ${Number(mm)} 月`;
    };
    const rows = allRows.filter((r) => lvrAuditRowMonth(r) === selMonth);
    const total = rows.length;
    const monthPick = months.length
      ? `<label class="apt-lvr-month-pick">月份
          <select data-lvr-rec-month>
            ${months.map((m) => `<option value="${esc(m)}"${m === selMonth ? ' selected' : ''}>${esc(monthLabel(m))}（${allRows.filter((r) => lvrAuditRowMonth(r) === m).length}）</option>`).join('')}
          </select>
        </label>`
      : '';
    const head = `<div class="apt-lvr-rec-head">
      <div class="apt-lvr-rec-title">
        <h3 class="apt-title">最近紀錄</h3>
        <span class="apt-sub-note">${total ? `${Math.min(total, 50)}／${total} 筆 · ${esc(monthLabel(selMonth))} · 勾選要放進簡報的案件` : esc(monthLabel(selMonth))}</span>
      </div>
      ${monthPick}
    </div>`;
    if (tab.loading && !tab.loaded) return `${head}<p class="apt-empty">讀取中…</p>`;
    if (tab.error) return `${head}<p class="apt-empty">${esc(tab.error)}</p>`;
    if (!allRows.length) return `${head}<p class="apt-empty">尚無紀錄，填寫送出後會出現在這裡</p>`;
    if (!total) return `${head}<p class="apt-empty">${esc(monthLabel(selMonth))}尚無紀錄，可切換上方月份查看</p>`;
    const me = myName();
    const canDelAll = Core.isSupervisor(me);
    return `${head}<div class="apt-lvr-audit-list" id="apt-lvr-audit-list">${rows
      .slice(0, 50)
      .map((r) => {
        const canDel = canDelAll || r.authorName === me;
        const when = lvrAuditWhen(r.createdAt);
        const faults = lvrAuditNodeFaults(r);
        const st = lvrAuditStatusLabel(r.reviewStatus || 'pending');
        const faultTags = faults
          .map((f) => `<span class="apt-lvr-node-tag">${esc(f.node)}｜${esc(f.person || '未填')}</span>${f.mismatch ? `<span class="apt-lvr-node-tag apt-lvr-node-tag--warn">${LVR_PAPER_MISMATCH}</span>` : ''}`)
          .join('');
        const fixed = lvrFixedInfo(r);
        return `<article class="apt-lvr-audit-card${fixed ? ' is-fixed' : ''}">
          ${lvrPickLabel(r)}
          <h4>${esc(r.address || '')}<span class="apt-lvr-status ${st[0]}">${st[1]}</span><span class="apt-lvr-month-tag">${esc(lvrAuditRowMonth(r))}</span>${faultTags}</h4>
          <p class="apt-lvr-audit-meta">填寫人 <b>${esc(r.authorName || '')}</b> · ${esc(when)} · ${esc(lvrSignMeta(r))} · ${esc(r.office || '')}｜處經理 ${esc(r.officeManager || '')} · 業務 ${esc(r.salesName || '')}${r.reviewStatus === 'approved' ? ` · 獎金 ${Number(r.rewardAmount) || 300} 元` : ''}</p>
          <p class="apt-lvr-audit-reason">${esc(r.errorReason || '')}</p>
          ${r.adminNote ? `<p class="apt-lvr-admin-note">後台意見：${esc(r.adminNote)}</p>` : ''}
          ${lvrAuditAttachmentHtml(r.attachments)}
          ${lvrNotifyHtml(r, true)}
          ${lvrFixedBarHtml(r)}
          ${canDel ? `<div class="apt-lvr-audit-del"><button type="button" class="apt-btn-lite" data-lvr-audit-del="${r.id}">刪除</button></div>` : ''}
        </article>`;
      })
      .join('')}</div>`;
  }

  function refreshLvrAuditAnalysis() {
    const root = $('apt-lvr-ana-root');
    const rec = $('apt-lvr-rec-root');
    try {
      if (root) root.innerHTML = lvrAuditAnalysisHtml();
      if (rec) rec.innerHTML = lvrAuditRecordsHtml();
    } catch (err) {
      if (root) root.innerHTML = `<p class="apt-empty">分析畫面渲染失敗：${esc(String(err.message || err))}</p>`;
    }
  }

  function lvrDeckCaseHtml(r, index, total) {
    const bits = lvrSimpleBits(r);
    return `<article class="apt-lvr-deck-case">
      <p class="apt-lvr-deck-kicker">勾選案件 ${index}／${total}</p>
      <h2>${esc(r.address || '未填地址')}</h2>
      <p class="apt-lvr-deck-tags"><span class="apt-lvr-status ${bits.st[0]}">${bits.st[1]}</span><span class="apt-lvr-month-tag">${esc(lvrAuditRowMonth(r))}</span>${bits.faultTags}</p>
      <p class="apt-lvr-deck-meta">填寫人 <b>${esc(r.authorName || '')}</b> · ${esc(bits.when)} · ${esc(lvrSignMeta(r))} · ${esc(r.office || '')}｜處經理 ${esc(r.officeManager || '')} · 業務 ${esc(r.salesName || '')}</p>
      <p class="apt-lvr-deck-reason">${esc(r.errorReason || '')}</p>
      ${lvrAuditAttachmentHtml(r.attachments)}
    </article>`;
  }

  function lvrDeckSlides() {
    const allRows = state.lvrAuditTab?.rows || [];
    const selMonth = state.lvrAuditMonth || 'all';
    const monthLabel = (m) => {
      if (m === 'all') return '全部月份';
      const [y, mm] = String(m).split('/');
      return `${y} 年 ${Number(mm)} 月`;
    };
    const rows = selMonth === 'all' ? allRows : allRows.filter((r) => lvrAuditRowMonth(r) === selMonth);
    const ranked = rows.filter((r) => (r.reviewStatus || 'pending') !== 'rejected');
    const approved = rows.filter((r) => r.reviewStatus === 'approved');
    const pending = rows.filter((r) => (r.reviewStatus || 'pending') === 'pending');
    const byOfficeMgr = lvrAuditCountMap(ranked, lvrAuditOfficeKey);
    const bySales = lvrAuditCountMap(ranked, lvrAuditSalesKey);
    const byAuditor = lvrAuditPersonOfficeCountMap(ranked);
    const byNode = lvrAuditNodeCountMap(ranked);
    const auditorTotal = byAuditor.reduce((s, [, n]) => s + n, 0);
    const nodeTotal = byNode.reduce((s, [, n]) => s + n, 0);
    const officeMonth = new Map();
    for (const r of approved.filter(lvrCountsForSuspend)) {
      const ym = lvrAuditRowMonth(r);
      const office = r.office || '（未填）';
      const key = `${ym}\u0000${office}`;
      const cur = officeMonth.get(key) || { ym, office, n: 0, manager: r.officeManager || '' };
      cur.n += 1;
      if (r.officeManager) cur.manager = r.officeManager;
      officeMonth.set(key, cur);
    }
    const suspendList = [...officeMonth.values()]
      .filter((v) => v.n > 3)
      .sort((a, b) => b.ym.localeCompare(a.ym) || b.n - a.n);
    const suspendHtml = suspendList.length
      ? `<div class="apt-lvr-rk-list">${suspendList.map((x) => `<div class="apt-lvr-rk-item apt-lvr-rk-item--bad">
            <span class="apt-lvr-rk-medal">⛔</span>
            <div class="apt-lvr-rk-main"><div class="apt-lvr-rk-who">${esc(x.office)}<span class="apt-lvr-rk-team">處經理 ${esc(x.manager || '—')}</span></div><div class="apt-lvr-rk-sub">${esc(monthLabel(x.ym))} · 停權系統修改權限</div></div>
            <div class="apt-lvr-rk-total"><strong>${x.n}</strong><span>件</span></div>
          </div>`).join('')}</div>`
      : `<p class="apt-lvr-rk-empty">${esc(monthLabel(selMonth))}尚無須停權處長</p>`;
    const picked = allRows.filter((r) => state.lvrPicked[String(r.id)]);
    const fixed = `<div class="apt-lvr-deck-fixed">
        <section class="apt-lvr-deck-block">
          <h2>儀表板<small>${esc(monthLabel(selMonth))}</small></h2>
          <div class="apt-summary apt-lvr-ana-summary">
            <span class="apt-chip"><strong>${rows.length}</strong>總筆數</span>
            <span class="apt-chip"><strong>${pending.length}</strong>待稽核</span>
            <span class="apt-chip"><strong>${approved.length}</strong>已通過</span>
            <span class="apt-chip apt-chip--warn"><strong>${suspendList.length}</strong>需停權處長</span>
          </div>
          ${ranked.length ? lvrAuditOfficePie(byOfficeMgr, ranked.length, false) : '<p class="apt-empty">尚無資料</p>'}
        </section>
        <section class="apt-lvr-deck-block">
          <h2>停權處長<small>同處當月通過超過 3 件，115/10/28 前簽約不計</small></h2>
          ${suspendHtml}
        </section>
        <details class="apt-lvr-deck-block apt-lvr-deck-ranks" open>
          <summary>排行明細<small>營業處／業務／審核人員／錯誤節點</small></summary>
          <div class="apt-lvr-ana-grid">
            ${lvrAuditRankTable('營業處／處經理', '什麼處｜處經理是誰', byOfficeMgr, ranked.length)}
            ${lvrAuditRankTable('業務人員排行', '姓名｜營業處', bySales, ranked.length)}
            ${lvrAuditRankTable('審核人員排行', '誰錯｜營業處', byAuditor, auditorTotal)}
            ${lvrAuditRankTable('錯誤節點排行', '物審／房客審／預審／複審／應入公司帳／領款收據', byNode, nodeTotal)}
          </div>
        </details>
      </div>`;
    return { fixed, cases: picked };
  }

  function paintLvrDeck() {
    const deck = document.getElementById('apt-lvr-deck');
    if (!deck || !state.lvrDeck) return;
    const cases = state.lvrDeck.cases || [];
    const total = 1 + cases.length;
    const i = Math.max(0, Math.min(total - 1, state.lvrDeck.i || 0));
    state.lvrDeck.i = i;
    const stage = deck.querySelector('[data-lvr-deck-stage]');
    if (i === 0) {
      stage.innerHTML = `<div class="apt-lvr-deck-page">${state.lvrDeck.fixed || ''}</div>`;
      deck.querySelector('[data-lvr-deck-title]').textContent = '儀表板';
    } else {
      const row = cases[i - 1];
      stage.innerHTML = `<div class="apt-lvr-deck-page">${lvrDeckCaseHtml(row, i, cases.length)}</div>`;
      deck.querySelector('[data-lvr-deck-title]').textContent = row.address || '案件明細';
    }
    deck.querySelector('[data-lvr-deck-no]').textContent = String(i + 1);
    deck.querySelector('[data-lvr-deck-of]').textContent = String(total);
    deck.querySelector('[data-lvr-deck-prev]').disabled = i <= 0;
    deck.querySelector('[data-lvr-deck-next]').disabled = i >= total - 1;
  }

  function openLvrDeck() {
    const pack = lvrDeckSlides();
    state.lvrDeck = { i: 0, fixed: pack.fixed, cases: pack.cases };
    let deck = document.getElementById('apt-lvr-deck');
    if (!deck) {
      deck = document.createElement('div');
      deck.id = 'apt-lvr-deck';
      deck.className = 'apt-lvr-deck';
      deck.innerHTML = `<header class="apt-lvr-deck-bar">
          <strong>實價登錄稽核簡報</strong>
          <span><b data-lvr-deck-no>1</b>／<span data-lvr-deck-of>1</span> <span data-lvr-deck-title></span></span>
          <button type="button" class="apt-btn" data-lvr-deck-close>關閉</button>
        </header>
        <div class="apt-lvr-deck-stage" data-lvr-deck-stage></div>
        <footer class="apt-lvr-deck-nav">
          <button type="button" class="apt-btn" data-lvr-deck-prev>上一張</button>
          <button type="button" class="apt-btn" data-lvr-deck-next>下一張</button>
        </footer>`;
      document.body.appendChild(deck);
    }
    deck.hidden = false;
    paintLvrDeck();
    deck.requestFullscreen?.().catch(() => {});
  }

  function closeLvrDeck() {
    state.lvrDeck = null;
    const deck = document.getElementById('apt-lvr-deck');
    if (document.fullscreenElement === deck) document.exitFullscreen?.().catch(() => {});
    deck?.remove();
  }

  function stepLvrDeck(delta) {
    if (!state.lvrDeck) return;
    state.lvrDeck.i += delta;
    paintLvrDeck();
  }

  const LVR_AUDIT_NODES = ['物審', '房客審', '預審', '複審', '應入公司帳', '領款收據'];
  const LVR_REWARD_PER_CASE = 300;
  /** 獎懲辦法公布日；這天以前簽約的只不計入處長停權 */
  const LVR_RULE_START = '2026-10-28';
  const LVR_PAPER_MISMATCH = '系統與紙本不符';

  function lvrStaffOptionsHtml(selected) {
    const cur = String(selected || '');
    return `<option value="">請選擇誰錯</option>${adminStaffNames()
      .map((n) => `<option value="${esc(n)}"${n === cur ? ' selected' : ''}>${esc(n)}</option>`)
      .join('')}<option value="__other__"${cur === '__other__' ? ' selected' : ''}>其他（自行輸入）</option>`;
  }

  function lvrAuditFormHtml() {
    if (!token() || !myName()) {
      return `<section class="apt-lvr-form-shell"><p class="apt-empty">請先登入工具箱才能填寫實登稽核</p></section>`;
    }
    const author = myName();
    const nodeOpts = LVR_AUDIT_NODES.map(
      (n) => `<label class="apt-lvr-node">
        <input type="checkbox" name="auditNodes" value="${esc(n)}" data-lvr-node="${esc(n)}">
        <span>${esc(n)}</span>
      </label>`
    ).join('');
    return `<section class="apt-zone apt-lvr-form-shell">
      <header class="apt-lvr-form-head">
        <div class="apt-lvr-form-head-text">
          <h3 class="apt-title">填寫實價登錄稽核</h3>
          <p class="apt-sub-note">不算點數 · 全員可見 · 後台通過後查錯獎 ${LVR_REWARD_PER_CASE} 元／同處當月通過超過 3 件處長停權</p>
        </div>
        <span class="apt-lvr-author-pill">填寫人 <b>${esc(author)}</b> · 歸屬 <b>${esc(lvrAuditYm())}</b></span>
      </header>
      <form class="apt-lvr-inline-form" id="apt-lvr-audit-form" novalidate>
        <input type="hidden" name="authorName" value="${esc(author)}">
        <div class="apt-lvr-step">
          <h4 class="apt-lvr-step-t"><span class="apt-lvr-step-n">1</span>物件與人員</h4>
          <div class="apt-lvr-form-panel">
            <label class="apt-lvr-field apt-lvr-field--full"><span>物件地址 <em>*</em></span>
              <div class="apt-lvr-addr-row">
                <input name="address" maxlength="200" required placeholder="例：高雄市鳳山區建國路三段…">
                <button type="button" class="apt-btn" data-lvr-lookup>帶入</button>
              </div>
            </label>
            <label class="apt-lvr-field apt-lvr-pick-wrap apt-lvr-field--full" hidden><span>選擇合約 <em>*</em><small>找到多筆時請下拉選擇</small></span>
              <select name="contractPick"></select>
            </label>
            <label class="apt-lvr-field"><span>營業處 <em>*</em></span><input name="office" maxlength="40" required readonly placeholder="按帶入自動填"></label>
            <label class="apt-lvr-field"><span>營業處經理</span>
              <select name="officeManagerPick"><option value="">請先帶入（選填）</option></select>
              <input type="hidden" name="officeManager" value="">
            </label>
            <label class="apt-lvr-field apt-lvr-field--full"><span>業務姓名 <em>*</em></span><input name="salesName" maxlength="40" required readonly placeholder="按帶入自動填"></label>
            <label class="apt-lvr-field"><span>簽約日 <em>*</em></span><input name="signingDate" type="date" maxlength="10" required placeholder="按帶入從系統帶入，系統沒有可自己填"></label>
            <p class="apt-lvr-merge-hint apt-lvr-field--full" data-lvr-office-hint>帶入後顯示：什麼處｜處經理是誰｜簽約日</p>
          </div>
        </div>
        <div class="apt-lvr-step">
          <h4 class="apt-lvr-step-t"><span class="apt-lvr-step-n">2</span>錯誤節點與歸責 <em>*</em><small>可複選；每個節點都要指定誰錯</small></h4>
          <div class="apt-lvr-nodes" role="group" aria-label="錯誤節點">${nodeOpts}</div>
          <div class="apt-lvr-fault-rows" id="apt-lvr-fault-rows"></div>
        </div>
        <div class="apt-lvr-step">
          <h4 class="apt-lvr-step-t"><span class="apt-lvr-step-n">3</span>錯誤原因與佐證</h4>
          <div class="apt-lvr-form-panel">
            <label class="apt-lvr-field apt-lvr-field--full"><span>錯誤原因 <em>*</em></span>
              <textarea name="errorReason" rows="3" maxlength="4000" required placeholder="例：紙本家電熱水器有修改數量，公司系統數據沒有同步"></textarea>
            </label>
            <div class="apt-lvr-field apt-lvr-field--full apt-lvr-audit-atts">
              <span>照片／附件 <em>*</em><small>至少 1 張，單檔 12MB 內</small></span>
              <label class="apt-lvr-drop" for="apt-lvr-audit-files">
                <input type="file" id="apt-lvr-audit-files" required multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.7z,.txt,.csv">
                <strong>＋ 點此選擇檔案或拖曳到這裡</strong>
              </label>
              <div class="apt-lvr-audit-preview" id="apt-lvr-audit-preview"></div>
            </div>
          </div>
        </div>
        <div class="apt-lvr-form-foot">
          <span class="apt-lvr-foot-note">送出後狀態為「待稽核」</span>
          <span class="apt-op-msg" role="status" aria-live="polite"></span>
          <button type="submit" class="apt-op-save">送出稽核</button>
        </div>
      </form>
    </section>`;
  }

  function renderLvrAuditTab() {
    return `<div class="apt-lvr-page">
      <div id="apt-lvr-ana-root">${lvrAuditAnalysisHtml()}</div>
      <div class="apt-lvr-split">
        ${lvrAuditFormHtml()}
        <section class="apt-zone apt-lvr-rec" id="apt-lvr-rec-root">${lvrAuditRecordsHtml()}</section>
      </div>
    </div>`;
  }

  /**
   * 本次受訓名單：新進秘書五週教育訓練（行政週會核定）
   * 不以「近三個月」動態推算，避免漏列或誤列。
   */
  const TRAIN_COHORT_NAMES = [
    '吳建勳', '林薇均', '楊欣瑜', '高慈惠', '呂佳融', '王思涵', '楊舒喬', '高佳苓',
    '詹佳芸', '劉婷昱', '簡旻鈺', '賴曉嫻', '林怡軒', '吳若寧'
  ];

  /** 五週各節點短標（表頭用） */
  const TRAIN_NODE_SHORT = {
    guide: '要點',
    obj: '物審',
    tenant: '房客',
    pre: '預審',
    rev: '複審',
    contract: '合約',
    p4: '四期',
    p5: '五期',
    weekly: '週報',
    term: '解約',
    repair: '補助',
    bonus: '獎金',
    hr: '到離職',
    guild: '公會'
  };

  const TRAIN_WEEK_NODES = (Core.TRAINING_WEEKS || []).map((keys, i) => ({
    week: i + 1,
    items: keys.map((key) => ({
      key,
      label: TRAIN_NODE_SHORT[key] || Core.TRAINING_NODES.find((n) => n.key === key)?.label || key
    }))
  }));

  function trainWeekViewKey() {
    const v = state.trainWeekView;
    if (v === 'all' || v == null || v === '') return 'all';
    const n = Number(v);
    return Number.isFinite(n) && n >= 1 && n <= TRAIN_WEEK_NODES.length ? n : 'all';
  }

  /**
   * 教育訓練成績只列「近三個月報到」的新人：人力明細在職、非工讀生、報到月份落在
   * 本月往前三個月內（含 3 個月前那一個月，例：12 月時列 9 月起報到的人）。
   * 新人報到加入人力明細就自動列入；超過三個月自動移出；工讀生不列。
   */
  function isRecentNewHire(s, now) {
    if (!Core.isOnDuty(s) || s.kind === '工讀生') return false;
    const m = /^(\d{4})-(\d{2})/.exec(String(s.hireDate || ''));
    if (!m) return false;
    const hire = Number(m[1]) * 12 + Number(m[2]);
    const d = now || new Date();
    const cur = d.getFullYear() * 12 + (d.getMonth() + 1);
    return hire >= cur - 3 && hire <= cur;
  }

  /**
   * 教育訓練成績名單：原本受訓梯次（TRAIN_COHORT_NAMES）仍在職的人 ＋ 近三個月報到的在職新人（見 isRecentNewHire）。
   * 兩者都要人力明細在職、非工讀生；離職就自動拿掉。原受訓梯次排前面。
   */
  function trainNames() {
    const rank = new Map(TRAIN_COHORT_NAMES.map((n, i) => [n, i]));
    const seen = new Set();
    const list = [];
    (state.sb?.staff || []).forEach((s) => {
      const name = String(s.name || '').trim();
      if (!name || seen.has(name)) return;
      const inCohort = rank.has(name) && Core.isOnDuty(s) && s.kind !== '工讀生';
      if (!inCohort && !isRecentNewHire(s)) return;
      seen.add(name);
      list.push({ name, hire: s.hireDate || '' });
    });
    list.sort((a, b) => {
      const ra = rank.has(a.name) ? rank.get(a.name) : 1e6;
      const rb = rank.has(b.name) ? rank.get(b.name) : 1e6;
      return ra - rb || String(b.hire).localeCompare(String(a.hire)) || a.name.localeCompare(b.name, 'zh-Hant');
    });
    return list.map((x) => x.name);
  }

  /** 教育訓練成績：各節點成績＋週平均＋訓練總分 */
  function trainScoreRows() {
    const byName = new Map((state.sb?.staff || []).map((s) => [s.name, s]));
    return trainNames().map((name) => {
      const s = byName.get(name) || {};
      const cs = Core.courseScores((key) => trainState(key, name));
      const scores = {};
      (cs.general || []).forEach((c) => {
        scores[c.key] = Number(c.score) || 0;
      });
      TRAIN_WEEK_NODES.forEach((w) => w.items.forEach((n) => {
        if (scores[n.key] == null) scores[n.key] = 0;
      }));
      const weekAvg = {};
      TRAIN_WEEK_NODES.forEach((w) => {
        const vals = w.items.map((n) => Number(scores[n.key]) || 0);
        weekAvg[w.week] = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
      });
      const total = Math.round(cs.generalScore || 0);
      const done = (cs.general || []).filter((c) => trainState(c.key, name).done).length;
      return {
        name,
        hireDate: s.hireDate || '',
        office: Core.officeName(s.office) || s.office || '',
        leader: s.leader || '',
        scores,
        weekAvg,
        total,
        done,
        totalNodes: (cs.general || []).length || TRAIN_WEEK_NODES.reduce((n, w) => n + w.items.length, 0),
        inStaff: !!byName.get(name)
      };
    });
  }

  function trainScoreCols() {
    const meta = [
      { key: 'name', label: '姓名', dir: 1, value: (r) => r.name },
      { key: 'hire', label: '報到年月', dir: 1, value: (r) => r.hireDate || null },
      { key: 'leader', label: '小組長姓名', dir: 1, value: (r) => r.leader || null },
      { key: 'office', label: '營業處', dir: 1, value: (r) => r.office || null },
      { key: 'total', label: '訓練總分', num: true, dir: -1, value: (r) => r.total }
    ];
    const view = trainWeekViewKey();
    if (view === 'all') {
      return [
        ...meta,
        ...TRAIN_WEEK_NODES.map((w) => ({
          key: `week:${w.week}`,
          label: `第${WEEK_CN[w.week - 1]}週`,
          week: w.week,
          num: true,
          dir: -1,
          value: (r) => r.weekAvg[w.week]
        }))
      ];
    }
    const week = TRAIN_WEEK_NODES.find((w) => w.week === view) || TRAIN_WEEK_NODES[0];
    return [
      ...meta,
      ...week.items.map((n) => ({
        key: `node:${n.key}`,
        label: n.label,
        nodeKey: n.key,
        num: true,
        dir: -1,
        value: (r) => r.scores[n.key]
      }))
    ];
  }

  function trainScoreSortTh(key, label, opts = {}) {
    const s = state.durSorts.trainscores || { key: 'total', dir: -1 };
    const active = s.key === key;
    const arrow = active ? (s.dir === 1 ? ' ▲' : ' ▼') : '';
    const cls = [
      'apt-sortable',
      active ? 'is-sorted' : '',
      opts.num ? 'num' : '',
      opts.className || ''
    ]
      .filter(Boolean)
      .join(' ');
    return `<th class="${cls}" data-dur-sort="trainscores:${esc(key)}" title="點擊排序">${label}${arrow}${opts.sub || ''}</th>`;
  }

  function trainScoreRankCell(rank) {
    if (rank === '-' || rank == null) return `<td class="apt-rank"><span class="apt-rank-num">—</span></td>`;
    const n = Number(rank);
    return `<td class="apt-rank">${n <= 3 ? `<i class="apt-rank-badge apt-rank-badge--${n}">${n}</i>` : `<span class="apt-rank-num">${n}</span>`}</td>`;
  }

  function trainScoreTone(v) {
    if (v == null) return '';
    if (Number(v) <= 0) return 'apt-tone--mute';
    return speedTone(v);
  }

  function trainScoreScoreCell(score, key, extraClass = '') {
    const v = Number(score) || 0;
    const focus = state.durSorts.trainscores?.key || 'total';
    const fc = key === focus ? ' apt-col-focus' : '';
    const inner = v <= 0 ? '—' : `${v}<small>分</small>`;
    return `<td class="num ${extraClass} ${trainScoreTone(v)}${fc}"><span class="apt-cell">${inner}</span></td>`;
  }

  function renderTrainScoresTab() {
    const view = trainWeekViewKey();
    const cols = trainScoreCols();
    const sortKey = state.durSorts.trainscores?.key || 'total';
    if (!cols.some((c) => c.key === sortKey) && sortKey !== 'name' && sortKey !== 'hire' && sortKey !== 'leader' && sortKey !== 'office' && sortKey !== 'total') {
      state.durSorts.trainscores = { key: 'total', dir: -1 };
    }
    const { sorted, ranks } = sortedRows('trainscores', cols, trainScoreRows());
    const focus = state.durSorts.trainscores?.key || 'total';
    const fc = (key) => (key === focus ? ' apt-col-focus' : '');
    const cxReady = !!(window.CourseExam?.statusOf?.('obj', '')?.loaded);
    const note = cxReady
      ? `預設看總分與五週平均；點週別展開節點。# 為目前排序名次（同分同名次）。`
      : '考試／影片進度讀取中，分數可能尚未更新…';
    const weekTabs = `<div class="apt-train-week-tabs" role="tablist" aria-label="週別檢視">
      <button type="button" class="apt-train-week-tab${view === 'all' ? ' is-active' : ''}" data-train-week-view="all" role="tab" aria-selected="${view === 'all'}">全部週</button>
      ${TRAIN_WEEK_NODES.map((w) => {
        const active = view === w.week;
        return `<button type="button" class="apt-train-week-tab${active ? ' is-active' : ''}" data-train-week-view="${w.week}" role="tab" aria-selected="${active}">第${WEEK_CN[w.week - 1]}週</button>`;
      }).join('')}
    </div>`;
    const scoreHead =
      view === 'all'
        ? TRAIN_WEEK_NODES.map((w) =>
            trainScoreSortTh(`week:${w.week}`, `第${WEEK_CN[w.week - 1]}週`, { num: true, className: 'apt-train-week-avg-h' })
          ).join('')
        : (TRAIN_WEEK_NODES.find((w) => w.week === view) || TRAIN_WEEK_NODES[0]).items
            .map((n) => trainScoreSortTh(`node:${n.key}`, esc(n.label), { num: true, className: 'apt-train-node-h' }))
            .join('');
    const head =
      `<th>#</th>` +
      trainScoreSortTh('name', '姓名') +
      trainScoreSortTh('hire', '報到', { sub: '<small>年月</small>' }) +
      trainScoreSortTh('leader', '小組長') +
      trainScoreSortTh('office', '營業處') +
      trainScoreSortTh('total', '總分', { num: true, className: 'apt-train-total-h' }) +
      scoreHead;
    const body = sorted
      .map((r, i) => {
        const scoreCells =
          view === 'all'
            ? TRAIN_WEEK_NODES.map((w) => trainScoreScoreCell(r.weekAvg[w.week], `week:${w.week}`, 'apt-train-node apt-train-week-avg')).join('')
            : (TRAIN_WEEK_NODES.find((w) => w.week === view) || TRAIN_WEEK_NODES[0]).items
                .map((n) => trainScoreScoreCell(r.scores[n.key], `node:${n.key}`, 'apt-train-node'))
                .join('');
        return `<tr class="apt-dur-row${r.inStaff ? '' : ' apt-row-muted'}">
            ${trainScoreRankCell(ranks[i])}
            <td class="${fc('name').trim()}"><button type="button" class="apt-name" data-person="${esc(r.name)}" title="看個人績效">${esc(r.name)}</button></td>
            <td class="apt-mt-hire${fc('hire')}">${r.hireDate ? esc(hireShort(r.hireDate)) : NIL}</td>
            <td class="${fc('leader').trim()}">${esc(r.leader) || NIL}</td>
            <td class="apt-train-org${fc('office')}">${r.office ? `<span class="apt-dur-org">${esc(r.office)}</span>` : NIL}</td>
            <td class="num apt-total apt-train-total ${trainScoreTone(r.total)}${fc('total')}"><span class="apt-cell" title="通過 ${r.done}／${r.totalNodes}"><b>${r.total}</b><small>${r.done}／${r.totalNodes} 通過</small></span></td>
            ${scoreCells}
          </tr>`;
      })
      .join('');
    const colCount = cols.length + 1;
    const legend = `<div class="apt-tone-legend">成績配色：
      <span class="apt-tone-chip apt-tone--green">70 分以上</span>
      <span class="apt-tone-chip apt-tone--yellow">50–69 分</span>
      <span class="apt-tone-chip apt-tone--red">未滿 50 分</span>
      <span class="apt-tone-chip">未考／0</span>
    </div>`;
    return `<div class="apt-train-scores">
      <div class="apt-zone apt-train-panel">
        <header class="apt-train-head">
          <h3 class="apt-sec-title apt-train-title">教育訓練成績<small>${view === 'all' ? '總分＋五週平均' : `第${WEEK_CN[view - 1]}週節點`} · 本期受訓＋近三個月新人 ${sorted.length} 位</small></h3>
          <p class="apt-sub-note apt-train-note">${esc(note)}</p>
        </header>
        ${weekTabs}
        ${legend}
        <div class="apt-table-wrap apt-train-score-wrap">
          <table class="apt-table apt-dur-table apt-train-score-table apt-train-score-table--${view === 'all' ? 'weeks' : 'nodes'}">
            <thead><tr>${head}</tr></thead>
            <tbody>${body || `<tr><td colspan="${colCount}" class="apt-empty">目前沒有受訓中的新人</td></tr>`}</tbody>
          </table>
        </div>
      </div>
    </div>`;
  }

  let lvrAuditSb = null;
  function lvrAuditSbClient() {
    if (lvrAuditSb) return lvrAuditSb;
    const url = window.SKYFUN_SUPABASE?.url;
    const anonKey = window.SKYFUN_SUPABASE?.anonKey;
    if (!url || !anonKey || !window.supabase?.createClient) throw new Error('Supabase 未載入');
    /* T-207：全站共用單一 client；舊版 supabase-config.js 沒有 getSkyfunSupabase 時 fallback */
    lvrAuditSb = (typeof window.getSkyfunSupabase === 'function' ? window.getSkyfunSupabase() : null) || window.supabase.createClient(url, anonKey); /* T-207 fallback */
    return lvrAuditSb;
  }

  function lvrAuditFileExt(name, type) {
    const fromName = String(name || '').split('.').pop()?.toLowerCase() || '';
    if (/^[a-z0-9]{2,5}$/.test(fromName)) return fromName === 'jpeg' ? 'jpg' : fromName;
    if (/png/i.test(type || '')) return 'png';
    if (/gif/i.test(type || '')) return 'gif';
    if (/webp/i.test(type || '')) return 'webp';
    if (/pdf/i.test(type || '')) return 'pdf';
    if (/jpeg|jpg/i.test(type || '')) return 'jpg';
    return '';
  }

  function isLvrImageExt(ext) {
    return ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(String(ext || '').toLowerCase());
  }

  async function uploadLvrAuditFiles(input) {
    const files = Array.from(input?.files || []).slice(0, 12);
    if (!files.length) return [];
    const sb = lvrAuditSbClient();
    const out = [];
    for (const file of files) {
      if (file.size > 12 * 1024 * 1024) throw new Error(`「${file.name}」超過 12MB`);
      const ext = lvrAuditFileExt(file.name, file.type);
      if (!ext) throw new Error(`不支援的檔案：${file.name || ''}`);
      const prep = await window.skyfunAuth.rpc('admin_lvr_audit_prepare_upload', { p_token: token(), p_ext: ext });
      if (!prep?.ok) throw new Error(prep?.error || '無法準備上傳');
      await r2LvrDualWrite(prep.path, file, file.type || 'application/octet-stream');
      const { error } = await sb.storage.from('admin-lvr-audit').upload(prep.path, file, {
        contentType: file.type || 'application/octet-stream',
        upsert: false
      });
      if (error) throw new Error(error.message || '上傳失敗');
      out.push({
        url: prep.publicUrl,
        name: String(file.name || prep.path).slice(0, 120),
        kind: isLvrImageExt(ext) ? 'image' : 'file'
      });
    }
    return out;
  }

  function lvrAuditAttachmentHtml(atts) {
    const list = Array.isArray(atts) ? atts : [];
    if (!list.length) return '';
    return `<div class="apt-lvr-audit-files">${list
      .map((a) => {
        const url = esc(r2LvrRead(a.url || ''));
        const name = esc(a.name || '附件');
        if (a.kind === 'image' || /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(a.url || '')) {
          return `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${name}"></a>`;
        }
        return `<a href="${url}" target="_blank" rel="noopener">📎 ${name}</a>`;
      })
      .join('')}</div>`;
  }

  function lvrAuditRowsHtml(rows) {
    if (!rows?.length) return '<p class="apt-empty">尚無實登稽核紀錄</p>';
    const me = myName();
    const canDelAll = Core.isSupervisor(me);
    return rows
      .map((r) => {
        const canDel = canDelAll || r.authorName === me;
        const when = lvrAuditWhen(r.createdAt);
        const faults = lvrAuditNodeFaults(r);
        const st = lvrAuditStatusLabel(r.reviewStatus || 'pending');
        const faultTags = faults
          .map((f) => `<span class="apt-lvr-node-tag">${esc(f.node)}｜${esc(f.person || '未填')}</span>${f.mismatch ? `<span class="apt-lvr-node-tag apt-lvr-node-tag--warn">${LVR_PAPER_MISMATCH}</span>` : ''}`)
          .join('');
        return `<article class="apt-lvr-audit-card">
          <h4>${esc(r.address || '')}<span class="apt-lvr-status ${st[0]}">${st[1]}</span>${faultTags}</h4>
          <p class="apt-lvr-audit-meta">填寫人 <b>${esc(r.authorName || '')}</b> · ${esc(when)} · ${esc(lvrSignMeta(r))} · ${esc(r.office || '')}｜處經理 ${esc(r.officeManager || '')} · 業務 ${esc(r.salesName || '')}</p>
          <p class="apt-lvr-audit-reason">${esc(r.errorReason || '')}</p>
          ${lvrNotifyHtml(r, false)}
          ${lvrAuditAttachmentHtml(r.attachments)}
          ${canDel ? `<div class="apt-lvr-audit-del"><button type="button" class="apt-btn-lite" data-lvr-audit-del="${r.id}">刪除</button></div>` : ''}
        </article>`;
      })
      .join('');
  }

  function closeLvrAudit() {
    $('apt-lvr-audit-mask')?.remove();
  }

  function adminStaffNames() {
    const list = (state.sb?.staff || [])
      .filter((s) => s.status === '在職' && s.kind !== '工讀生' && String(s.name || '').trim())
      .map((s) => String(s.name).trim());
    return [...new Set(list)].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  }

  function fillLvrManagerSelect(form, row) {
    const sel = form.elements.officeManagerPick;
    if (!sel) return;
    const managers = [...new Set([...(Array.isArray(row?.officeManagers) ? row.officeManagers : []), row?.officeManager || ''].filter(Boolean))];
    sel.innerHTML = managers.length
      ? managers.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')
      : '<option value="">尚無處經理資料</option>';
    const prefer = String(row?.officeManager || managers[0] || '');
    if (prefer && managers.includes(prefer)) sel.value = prefer;
    else if (managers.length) sel.selectedIndex = 0;
    form.elements.officeManager.value = String(sel.value || '').trim();
  }

  function syncLvrOfficeHint(form) {
    const hint = form?.querySelector('[data-lvr-office-hint]');
    if (!hint) return;
    const office = String(form.elements.office?.value || '').trim();
    const mgr = String(form.elements.officeManager?.value || form.elements.officeManagerPick?.value || '').trim();
    const sign = lvrRocDate(form.elements.signingDate?.value);
    const early = sign && String(form.elements.signingDate?.value || '') < LVR_RULE_START;
    hint.textContent = office
      ? `${office}｜處經理 ${mgr || '（尚未帶入）'}｜簽約日 ${sign || '（系統沒有）'}${early ? '｜115/10/28 前簽約，不計入處長停權' : ''}`
      : '帶入後顯示：什麼處｜處經理是誰｜簽約日';
  }

  function applyLvrLookupRow(form, row) {
    if (!form || !row) return;
    if (row.address) form.elements.address.value = row.address;
    form.elements.office.value = row.office || '';
    form.elements.salesName.value = row.salesName || '';
    if (form.elements.signingDate) form.elements.signingDate.value = String(row.signingDate || '').slice(0, 10);
    fillLvrManagerSelect(form, row);
    syncLvrOfficeHint(form);
  }

  function setLvrContractPick(form, rows, selectedIdx) {
    const wrap = form.querySelector('.apt-lvr-pick-wrap');
    const sel = form.elements.contractPick;
    if (!wrap || !sel) return;
    const list = Array.isArray(rows) ? rows : [];
    if (list.length <= 1) {
      wrap.hidden = true;
      sel.innerHTML = '';
      sel.required = false;
      return;
    }
    wrap.hidden = false;
    sel.required = true;
    sel.innerHTML = list
      .map((r, i) => {
        const label = `${r.matchNo || '無編號'}｜${r.office || '無營業處'}｜${r.salesName || '無業務'}｜簽約 ${lvrRocDate(r.signingDate) || '無'}｜${r.address || ''}`;
        return `<option value="${i}">${esc(label)}</option>`;
      })
      .join('');
    const idx = Math.max(0, Math.min(Number(selectedIdx) || 0, list.length - 1));
    sel.value = String(idx);
  }

  async function lookupLvrAuditByAddress(form, msgEl) {
    const address = String(form.elements.address?.value || '').trim();
    if (address.length < 4) throw new Error('請先填至少 4 字的地址');
    if (msgEl) {
      msgEl.textContent = '正在向星鴻帶入營業處／業務／處經理／簽約日…';
      msgEl.className = 'apt-op-msg';
    }
    const res = await fetch(`${RPA_BASE}/admin-points/lvr-audit-lookup?address=${encodeURIComponent(address)}`, {
      headers: { 'X-Skyfun-Session': token() }
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw new Error(data?.error || `帶入失敗（HTTP ${res.status}）`);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (!rows.length) throw new Error('星鴻找不到這個地址的合約，請確認地址後再試');
    form._lvrLookupRows = rows;
    setLvrContractPick(form, rows, 0);
    applyLvrLookupRow(form, rows[0]);
    return rows[0];
  }

  function mountLvrAuditInlineForm() {
    closeLvrAudit();
    const form = $('apt-lvr-audit-form');
    if (!form || form.dataset.bound === '1') return;
    form.dataset.bound = '1';
    const author = myName();
    const fileInput = $('apt-lvr-audit-files');
    const preview = $('apt-lvr-audit-preview');
    const faultRows = $('apt-lvr-fault-rows');
    form._lvrLookupRows = [];
    form._lvrFaultPick = {};

    const selectedNodes = () =>
      [...form.querySelectorAll('input[name="auditNodes"]:checked')].map((el) => el.value);

    const readFaultPerson = (node) => {
      const row = faultRows?.querySelector(`[data-fault-node="${CSS.escape(node)}"]`);
      if (!row) return '';
      const pick = String(row.querySelector('[data-fault-pick]')?.value || '').trim();
      if (pick === '__other__') return String(row.querySelector('[data-fault-other]')?.value || '').trim();
      return pick;
    };

    const readMismatch = () => {
      const cb = faultRows?.querySelector('[data-fault-mismatch]');
      return cb ? cb.checked : !!form._lvrMismatch;
    };

    const collectNodeFaults = () =>
      selectedNodes()
        .map((node) => {
          const item = { node, person: readFaultPerson(node) };
          if (node === '複審' && readMismatch()) item.mismatch = true;
          return item;
        })
        .filter((x) => x.node);

    const renderFaultRows = () => {
      if (!faultRows) return;
      const nodes = selectedNodes();
      const prev = {};
      for (const n of LVR_AUDIT_NODES) prev[n] = readFaultPerson(n) || form._lvrFaultPick[n] || '';
      form._lvrMismatch = readMismatch();
      if (!nodes.length) {
        faultRows.innerHTML = '<p class="apt-lvr-fault-empty">請先勾選上方錯誤節點</p>';
        return;
      }
      faultRows.innerHTML = nodes
        .map((node) => {
          const saved = prev[node] || '';
          const known = adminStaffNames().includes(saved);
          const pickVal = saved ? (known ? saved : '__other__') : '';
          const otherVal = pickVal === '__other__' ? saved : '';
          return `<div class="apt-lvr-fault-row" data-fault-node="${esc(node)}">
            <span class="apt-lvr-fault-node">${esc(node)}</span>
            <div class="apt-lvr-fault-who">
              <select data-fault-pick>${lvrStaffOptionsHtml(pickVal)}</select>
              <input data-fault-other maxlength="40" placeholder="請輸入姓名" ${pickVal === '__other__' ? '' : 'hidden'} value="${esc(otherVal)}">
              ${node === '複審' ? `<label class="apt-lvr-fault-flag"><input type="checkbox" data-fault-mismatch${form._lvrMismatch ? ' checked' : ''}><span>${LVR_PAPER_MISMATCH}</span></label>` : ''}
            </div>
          </div>`;
        })
        .join('');
    };

    const syncManager = () => {
      form.elements.officeManager.value = String(form.elements.officeManagerPick.value || '').trim();
      syncLvrOfficeHint(form);
    };

    form.addEventListener('change', (e) => {
      if (e.target.matches('input[name="auditNodes"]')) {
        for (const n of LVR_AUDIT_NODES) form._lvrFaultPick[n] = readFaultPerson(n) || form._lvrFaultPick[n] || '';
        renderFaultRows();
      }
      if (e.target.matches('[data-fault-pick]')) {
        const row = e.target.closest('[data-fault-node]');
        const other = row?.querySelector('[data-fault-other]');
        const isOther = e.target.value === '__other__';
        if (other) {
          other.hidden = !isOther;
          if (!isOther) other.value = '';
        }
      }
    });
    form.addEventListener('input', (e) => {
      if (e.target.matches('[data-fault-other]')) {
        const node = e.target.closest('[data-fault-node]')?.dataset.faultNode;
        if (node) form._lvrFaultPick[node] = e.target.value;
      }
    });
    form.elements.officeManagerPick.addEventListener('change', syncManager);
    form.elements.signingDate?.addEventListener('change', () => syncLvrOfficeHint(form));
    form.elements.contractPick.addEventListener('change', () => {
      const rows = form._lvrLookupRows || [];
      const idx = Math.max(0, Number(form.elements.contractPick.value) || 0);
      if (rows[idx]) applyLvrLookupRow(form, rows[idx]);
    });
    fileInput?.addEventListener('change', () => {
      const files = Array.from(fileInput.files || []);
      if (!preview) return;
      preview.innerHTML = files
        .map((f) => {
          if (/^image\//.test(f.type)) {
            const url = URL.createObjectURL(f);
            return `<img src="${url}" alt="${esc(f.name)}">`;
          }
          return `<span class="apt-lvr-chip">📎 ${esc(f.name)}</span>`;
        })
        .join('');
    });
    form.addEventListener('click', async (e) => {
      const lookupBtn = e.target.closest('[data-lvr-lookup]');
      if (!lookupBtn) return;
      const msg = form.querySelector('.apt-op-msg');
      lookupBtn.disabled = true;
      try {
        const row = await lookupLvrAuditByAddress(form, msg);
        const multi = (form._lvrLookupRows || []).length > 1;
        const mgr = row?.officeManager || form.elements.officeManager.value;
        msg.textContent = mgr
          ? multi
            ? `找到多筆，已帶入第 1 筆（可下拉改選）；處經理 ${mgr}`
            : `已帶入營業處／業務／處經理（${mgr}）`
          : multi
            ? '找到多筆，已帶入第 1 筆（可下拉改選）；此營業處尚無處經理資料，請改選或聯絡管理員'
            : '已帶入營業處／業務；此營業處尚無處經理資料，請改選或聯絡管理員';
        msg.className = mgr ? 'apt-op-msg is-ok' : 'apt-op-msg is-err';
        syncLvrOfficeHint(form);
      } catch (err) {
        msg.textContent = String(err.message || err);
        msg.className = 'apt-op-msg is-err';
      } finally {
        lookupBtn.disabled = false;
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = form.querySelector('.apt-op-msg');
      const btn = form.querySelector('.apt-op-save');
      syncManager();
      const fd = new FormData(form);
      const data = Object.fromEntries([...fd.entries()].map(([k, v]) => [k, String(v).trim()]));
      const nodeFaults = collectNodeFaults();
      const fail = (t) => {
        msg.textContent = t;
        msg.className = 'apt-op-msg is-err';
      };
      if (!data.address) return fail('請填地址');
      if (!data.office || !data.salesName) return fail('請先按「帶入」');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(data.signingDate || '')) return fail('請填簽約日：先按「帶入」，系統沒有時請自己選日期');
      if (!nodeFaults.length) return fail('請至少勾選一個錯誤節點');
      const missing = nodeFaults.find((x) => !x.person);
      if (missing) return fail(`請選擇「${missing.node}」誰錯`);
      if (!data.errorReason) return fail('請填錯誤原因');
      if (!fileInput?.files?.length) return fail('請至少上傳 1 張照片或附件');
      btn.disabled = true;
      msg.textContent = '上傳附件／送出中…';
      msg.className = 'apt-op-msg';
      try {
        const attachments = await uploadLvrAuditFiles(fileInput);
        if (!attachments.length) return fail('請至少上傳 1 張照片或附件');
        const res = await window.skyfunAuth.rpc('admin_lvr_audit_save', {
          p_token: token(),
          p_data: {
            address: data.address,
            office: data.office,
            salesName: data.salesName,
            officeManager: form.elements.officeManager.value,
            signingDate: data.signingDate,
            nodeFaults,
            errorReason: data.errorReason,
            attachments
          }
        });
        if (!res?.ok) throw new Error(res?.error || '送出失敗');
        if (res.auditMonth) state.lvrAuditMonth = res.auditMonth;
        form.reset();
        form.elements.authorName.value = author;
        form._lvrLookupRows = [];
        form._lvrFaultPick = {};
        form._lvrMismatch = false;
        setLvrContractPick(form, [], 0);
        form.elements.officeManagerPick.innerHTML = '<option value="">請先帶入（選填）</option>';
        form.elements.officeManager.value = '';
        if (fileInput) fileInput.value = '';
        if (preview) preview.innerHTML = '';
        renderFaultRows();
        syncLvrOfficeHint(form);
        const nt = res.notify;
        const ntItems = Array.isArray(nt?.items) ? nt.items : [];
        const ntBad = ntItems.filter((x) => x.status !== 'sent');
        const ntTail = !nt
          ? ''
          : nt.ok === false
            ? '；LINE 通知沒送出，可在紀錄上按「重新通知」'
            : ntBad.length
              ? `；未通知到：${ntBad.map((x) => `${x.role}${x.name ? ` ${x.name}` : ''}（${x.reason || '原因不明'}）`).join('、')}`
              : ntItems.length
                ? (nt.testMode ? '；已 LINE 通知（測試模式，只發給簡為倢）' : '；已 LINE 通知處長與被抓錯的秘書')
                : '';
        msg.textContent = '已送出，待後台稽核通過後才算獎金' + ntTail;
        msg.className = 'apt-op-msg is-ok';
        invalidateLvrAuditTab();
        ensureLvrAuditTabLoaded(true);
      } catch (err) {
        fail(String(err.message || err));
      } finally {
        btn.disabled = false;
      }
    });
    renderFaultRows();
    syncLvrOfficeHint(form);
    form.elements.address?.focus();
  }

  /** 共用欄位：案件意見切到「全部清冊」時帶過去（缺失類別兩邊清單不同，對得上才帶） */
  const OPINION_SHARED_FIELDS = ['guildPeriod', 'region', 'company', 'opinionDate', 'category', 'categoryOther', 'content', 'measure'];
  /** 只套用有值的欄位：空白值一律不覆蓋（不會把清冊暫存裡有值的下拉清空） */
  function applyOpinionPreset(form, preset) {
    if (!form || !preset) return;
    for (const [k, v] of Object.entries(preset)) {
      const el = form.elements[k];
      if (!el || v == null) continue;
      const val = String(v);
      if (!val.trim()) continue;
      if (el.tagName === 'SELECT') {
        if ([...el.options].some((o) => o.value === val)) el.value = val;
      } else {
        el.value = val;
      }
    }
  }
  /** 欄位的頁面預設值（下拉＝預設選項；輸入框＝空白） */
  function opinionFieldDefault(el) {
    if (el.tagName === 'SELECT') return ([...el.options].find((o) => o.defaultSelected) || el.options[0])?.value ?? '';
    return el.defaultValue || '';
  }
  /** 清冊草稿裡真正有填的欄位（公會期數、公司這類永遠有預設值的不算；表別只在選全部清冊時才算） */
  const ROSTER_DRAFT_LABELS = {
    region: '縣市', rosterPeriod: '清冊期數', rosterScope: '意見範圍', caseNo: '媒合編號', opinionDate: '意見時間',
    category: '缺失類別', categoryOther: '其他類別說明', content: '公會意見內容', measure: '行政檢討對策'
  };
  function rosterDraftFilled(d) {
    if (!d) return [];
    const out = Object.keys(ROSTER_DRAFT_LABELS).filter((k) => String(d[k] ?? '').trim());
    if (String(d.rosterPick || '').trim() && !out.includes('caseNo')) out.push('caseNo');
    return out;
  }
  /** 案件意見專屬欄位：切到全部清冊後留在案件意見暫存，回頭還找得到 */
  const CASE_ONLY_FIELDS = ['caseNo', 'auditStatus', 'systemPaper'];
  /**
   * 案件意見表單 →（關閉）→ 清冊意見表單並預選「全部清冊」；整份清冊一律存成 kind='roster'。
   * 清冊意見已有未送出的暫存時先確認：取消＝什麼都不動、留在案件意見；確定＝合併：
   * 案件意見有填的欄位覆蓋暫存，案件意見空白（或仍是預設值）的欄位保留暫存原值。
   */
  function switchToRosterAll(caseForm) {
    const els = caseForm?.elements;
    const preset = { rosterScope: 'all' };
    const draft = readOpinionDraft('roster');
    const filled = rosterDraftFilled(draft);
    for (const k of OPINION_SHARED_FIELDS) {
      const el = els?.[k];
      if (!el) continue;
      const v = String(el.value || '');
      /* 有清冊暫存時，案件意見仍是預設值（例如沒動過的公會期數）視同沒填，不覆蓋暫存 */
      if (!v.trim() || (draft && draft[k] && v === opinionFieldDefault(el))) continue;
      preset[k] = v;
    }
    if (preset.category && !(Core.OPINION_CATEGORIES.roster || []).includes(preset.category)) {
      delete preset.category;
      delete preset.categoryOther;
    }
    if (preset.category && preset.category !== '其他') delete preset.categoryOther;
    if (filled.length) {
      const over = filled.filter((k) => k in preset || k === 'caseNo' || k === 'rosterScope');
      const ok = window.confirm(
        `「填寫清冊意見」有未送出的暫存（${filled.map((k) => ROSTER_DRAFT_LABELS[k]).join('、')}）。\n\n` +
          `確定：改填「${ROSTER_ALL_NO}」，案件意見有填的欄位會取代暫存${over.length ? `（${over.map((k) => ROSTER_DRAFT_LABELS[k]).join('、')}）` : ''}，案件意見沒填的欄位保留暫存原值。\n` +
          '取消：維持現在的案件意見，清冊暫存也不動。'
      );
      if (!ok) {
        const msg = caseForm?.querySelector('.apt-op-msg');
        if (msg) {
          msg.textContent = '已取消切換，案件意見與清冊意見暫存都沒有變動';
          msg.className = 'apt-op-msg';
        }
        return false;
      }
    }
    const caseOnly = {};
    for (const k of CASE_ONLY_FIELDS) {
      const v = String(els?.[k]?.value || '');
      if (v.trim()) caseOnly[k] = v;
    }
    if (caseForm) caseForm._flushOpinionDraft = () => {};
    closeOpinion();
    /* 共用欄位已帶到清冊意見，從案件意見暫存拿掉免得重複填；案件專屬欄位（編號、審件狀態…）留著 */
    if (Object.keys(caseOnly).length) {
      try {
        localStorage.setItem(opinionDraftKey('case'), JSON.stringify({ ...caseOnly, savedAt: Date.now() }));
      } catch {
        /* ignore quota */
      }
    } else {
      clearOpinionDraft('case');
    }
    openOpinion('roster', { preset, merged: filled.length > 0 });
    return true;
  }

  function openOpinion(kind, opts = {}) {
    if (!OPINION_FORMS[kind]) return;
    closeOpinion();
    if (!token() || !myName()) {
      setMsg('請先登入工具箱才能填寫意見', 'err');
      return;
    }
    const mask = document.createElement('div');
    mask.id = 'apt-op-mask';
    mask.className = 'apt-op-mask';
    mask.innerHTML = opinionFormHtml(kind);
    document.body.appendChild(mask);
    document.addEventListener('keydown', opinionKey);
    mask.addEventListener('click', (e) => {
      if (e.target === mask || e.target.closest('[data-op-close]')) closeOpinion();
      const del = e.target.closest('[data-op-del]');
      if (del) deleteOpinion(kind, Number(del.dataset.opDel), del);
    });
    mask.addEventListener('change', (e) => {
      const box = e.target.closest('[data-op-fixed]');
      if (box) setOpinionFixed(kind, box);
      const catSel = e.target.closest('[data-op-edit][data-op-field="category"]');
      if (catSel) {
        const note = catSel.parentElement?.querySelector('[data-op-field="categoryOther"]');
        if (note) {
          const on = catSel.value === '其他';
          note.hidden = !on;
          if (!on) note.value = '';
          if (on) {
            note.focus();
            return;
          }
        }
        saveOpinionFields(kind, catSel);
        return;
      }
      const edit = e.target.closest(
        '[data-op-edit][data-op-field="guildPeriod"], [data-op-edit][data-op-field="opinionDate"], [data-op-edit][data-op-field="rosterPeriod"], [data-op-edit][data-op-field="auditStatus"], [data-op-edit][data-op-field="systemPaper"]'
      );
      if (edit) saveOpinionFields(kind, edit);
    });
    mask.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const edit = e.target.closest('[data-op-edit][data-op-field="caseNo"], [data-op-edit][data-op-field="categoryOther"]');
      if (!edit) return;
      e.preventDefault();
      edit.blur();
    });
    mask.addEventListener('focusout', (e) => {
      const edit = e.target.closest(
        '[data-op-edit][data-op-field="content"], [data-op-edit][data-op-field="measure"], [data-op-edit][data-op-field="caseNo"], [data-op-edit][data-op-field="categoryOther"]'
      );
      if (edit) saveOpinionFields(kind, edit);
    });
    const form = mask.querySelector('form');
    const syncOther = () => {
      const wrap = form.querySelector('.apt-op-other-cat');
      const inp = form.elements.categoryOther;
      const on = form.elements.category?.value === '其他';
      if (wrap) wrap.hidden = !on;
      if (inp) {
        inp.required = on;
        if (!on) inp.value = '';
      }
    };
    form.elements.category?.addEventListener('change', syncOther);
    const draft = applyOpinionDraft(kind, form);
    const preset = kind === 'roster' ? opts.preset : null;
    if (preset) applyOpinionPreset(form, preset);
    syncOther();
    if (draft?.region && form.elements.region) form.elements.region.dataset.manual = '1';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      saveOpinion(kind, e.currentTarget);
    });
    syncMeasureCount(form);
    form.elements.measure?.addEventListener('input', () => syncMeasureCount(form));
    form.querySelector('[data-op-ai-measure]')?.addEventListener('click', () => polishOpinionMeasure(form));
    form.querySelector('[data-op-ai-undo]')?.addEventListener('click', () => undoOpinionMeasure(form));
    loadOpenOpinions().then(() => {
      const box = mask.isConnected && mask.querySelector('.apt-op-list');
      if (box) box.innerHTML = opinionRows(kind);
    });
    if (kind === 'case') {
      form.querySelector('[data-op-to-roster-all]')?.addEventListener('click', () => switchToRosterAll(form));
      const region = form.elements.region;
      region.addEventListener('change', () => {
        region.dataset.manual = region.value ? '1' : '';
      });
      form.elements.caseNo.addEventListener('input', (e) => {
        const r = Core.kpiRegionOfCaseNo(e.target.value);
        if (r && !region.dataset.manual) region.value = r;
        if (e.target.value.includes('星華')) form.elements.company.value = '星華';
        else if (e.target.value.includes('星鴻') || e.target.value.includes('星鸿')) form.elements.company.value = '星鴻';
      });
      form.elements.caseNo.addEventListener('change', (e) => {
        const canon = Core.canonicalOpinionCaseNo(e.target.value, region.value, form.elements.company.value);
        if (canon) {
          e.target.value = canon.value;
          form.elements.company.value = canon.company;
        }
      });
    } else {
      bindRosterPicker(form);
      if (draft?.rosterPick && form._roster && !form._roster.isAll()) form._roster.pick = String(draft.rosterPick);
      /* 清冊意見同樣防呆：四期拿掉縣市，五期補上縣市 */
      form.elements.caseNo.addEventListener('change', (e) => {
        const canon = Core.canonicalOpinionCaseNo(e.target.value, form.elements.region.value, form.elements.company.value);
        if (canon) {
          e.target.value = canon.value;
          form.elements.company.value = canon.company;
        }
      });
    }
    bindOpinionDraft(kind, form);
    if (preset) {
      const msg = form.querySelector('.apt-op-msg');
      if (msg) {
        msg.textContent = `已改填清冊意見並選「${ROSTER_ALL_NO}」；案件意見已填的共用欄位已帶入${opts.merged ? '，沒填的欄位保留原本的清冊暫存' : ''}，請確認縣市、清冊期數與表別`;
        msg.className = 'apt-op-msg is-ok';
      }
      writeOpinionDraft(kind, form);
    } else if (draft) {
      const msg = form.querySelector('.apt-op-msg');
      if (msg) {
        msg.textContent = '已還原上次暫存，可繼續填寫（送出後會清空暫存）';
        msg.className = 'apt-op-msg is-ok';
      }
    }
    const focusName = kind === 'case' ? 'caseNo' : form._roster?.isAll() && form.elements.region.value ? 'rosterPeriod' : 'region';
    mask.querySelector(`[name="${focusName}"]`).focus();
  }

  async function saveOpinionFields(kind, el) {
    const id = Number(el.dataset.opEdit);
    let field = el.dataset.opField;
    if (!id || !field) return;
    const lists = [...myOpinions(kind), ...(state.opOpen || [])];
    const o = lists.find((x) => Number(x.id) === id);
    if (!o) return;
    let next = String(el.value || '');
    const prevCat = String(o.category || '');
    const prev = field === 'categoryOther' ? prevCat : String(o[field] || '');
    if (field === 'caseNo' && isRosterAllOpinion(o)) {
      window.alert(`這筆是「${ROSTER_ALL_NO}」的清冊意見，不能改成單一媒合編號；要改請刪除後重填`);
      el.value = prev;
      return;
    }
    if (field === 'caseNo') {
      const canon = Core.canonicalOpinionCaseNo(next, o.region || '', next.includes('星華') ? '星華' : '星鴻');
      if (!canon) {
        window.alert('媒合編號格式不正確。五期一定要有縣市，例如星鴻台北A2M10500206');
        el.value = prev;
        return;
      }
      next = canon.value;
      el.value = next;
    }
    if (field === 'category' || field === 'categoryOther') {
      const wrap = el.closest('.apt-op-cat-wrap') || el.parentElement;
      const sel = wrap?.querySelector('[data-op-field="category"]');
      const note = wrap?.querySelector('[data-op-field="categoryOther"]');
      const selVal = sel ? String(sel.value || '') : next;
      if (selVal === '其他') {
        const n = String(note?.value || '').trim();
        if (!n) {
          window.alert('選「其他」時請填寫實際類別說明');
          note?.focus();
          return;
        }
        next = Core.formatOpinionOtherCat(n);
      } else {
        next = selVal;
      }
      field = 'category';
    }
    if (field === 'measure' && Array.from(next).length < 30) {
      window.alert(`行政檢討對策請至少寫 30 個字（目前 ${Array.from(next).length} 字）`);
      el.focus();
      return;
    }
    if (next === prev) return;
    el.disabled = true;
    try {
      const patch = {
        p_token: token(),
        p_id: id,
        p_category: null,
        p_content: null,
        p_measure: null,
        p_guild_period: null,
        p_opinion_date: null,
        p_case_no: null,
        p_roster_period: null,
        p_audit_status: null,
        p_system_paper: null
      };
      if (field === 'category') patch.p_category = next;
      if (field === 'content') patch.p_content = next;
      if (field === 'measure') patch.p_measure = next;
      if (field === 'guildPeriod') patch.p_guild_period = next;
      if (field === 'opinionDate') patch.p_opinion_date = next;
      if (field === 'caseNo') patch.p_case_no = next;
      if (field === 'rosterPeriod') patch.p_roster_period = next;
      if (field === 'auditStatus') patch.p_audit_status = next;
      if (field === 'systemPaper') patch.p_system_paper = next;
      const res = await window.skyfunAuth.rpc('admin_points_opinion_update', patch);
      if (!res?.ok) throw new Error(res?.error || '更新失敗');
      for (const row of [...(state.sb?.opinions || []), ...(state.opOpen || [])]) {
        if (Number(row.id) === id && res.opinion) Object.assign(row, res.opinion);
      }
      if (field === 'caseNo' || field === 'rosterPeriod' || field === 'category') {
        const list = document.querySelector('#apt-op-mask .apt-op-list');
        if (list) list.innerHTML = opinionRows(kind);
      }
    } catch (err) {
      if (field === 'category') {
        const list = document.querySelector('#apt-op-mask .apt-op-list');
        if (list) list.innerHTML = opinionRows(kind);
      } else {
        el.value = prev;
      }
      window.alert(String(err.message || err));
    } finally {
      el.disabled = false;
    }
  }

  async function refreshOpinionList(kind) {
    await load(false);
    const box = document.querySelector('#apt-op-mask .apt-op-list');
    if (box) box.innerHTML = opinionRows(kind);
  }

  const MEASURE_MIN = 30;
  const opinionAiUrl = () =>
    String(window.SKYFUN_PETITION_AI_URL || 'https://skyfun-petition-ai.onrender.com').replace(/\/$/, '') +
    '/api/opinion-measure/polish';

  function measureCharCount(text) {
    return Array.from(String(text || '').trim()).length;
  }

  function syncMeasureCount(form) {
    const ta = form?.elements?.measure;
    const el = form?.querySelector('[data-op-measure-count]');
    if (!ta || !el) return;
    const n = measureCharCount(ta.value);
    el.textContent = `${n} / 至少 ${MEASURE_MIN} 字`;
    el.classList.toggle('is-ok', n >= MEASURE_MIN);
    el.classList.toggle('is-short', n > 0 && n < MEASURE_MIN);
  }

  function setOpinionAiMsg(form, text, tone) {
    const el = form?.querySelector('[data-op-ai-msg]');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'apt-op-ai-msg' + (tone ? ` is-${tone}` : '');
  }

  async function polishOpinionMeasure(form) {
    if (!form || form._opAiBusy) return;
    const ta = form.elements.measure;
    const btn = form.querySelector('[data-op-ai-measure]');
    const undo = form.querySelector('[data-op-ai-undo]');
    const text = String(ta?.value || '').trim();
    if (!token()) return setOpinionAiMsg(form, '請先登入工具箱', 'err');
    if (Array.from(text.replace(/\s+/g, '')).length < 5) {
      ta?.focus();
      return setOpinionAiMsg(form, '請先用自己的話寫幾句對策，再按 AI 潤飾', 'err');
    }
    form._opAiBusy = true;
    form._opAiOriginal = text;
    if (btn) { btn.disabled = true; btn.textContent = '✨ 潤飾中…'; }
    setOpinionAiMsg(form, '⏳ AI 潤飾中，大約 5～30 秒，請稍等…', 'busy');
    try {
      const payload = JSON.stringify({
        token: token(),
        text,
        content: String(form.elements.content?.value || '').trim().slice(0, 800)
      });
      const post = (url, ms) => fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        signal: AbortSignal.timeout(ms)
      });
      /* 先走同網域 Function（有模型備援）；Function 不存在（404）或連不上時才退回舊的 Render 服務 */
      let res = null;
      try { res = await post('/api/opinion-polish', 70000); } catch (e) { if (e.name === 'TimeoutError') throw e; res = null; }
      if (!res || res.status === 404 || res.status === 405) res = await post(opinionAiUrl(), 150000);
      let data = null;
      try { data = await res.json(); } catch { /* ignore */ }
      if (!data?.ok) throw new Error(data?.error || `AI 暫時無法使用（${res.status}）`);
      if (!form.isConnected) return;
      ta.value = data.text || '';
      syncMeasureCount(form);
      undo?.removeAttribute('hidden');
      const n = measureCharCount(ta.value);
      setOpinionAiMsg(
        form,
        n >= MEASURE_MIN
          ? '✅ 已潤飾，請確認內容後再送出'
          : `✅ 已潤飾，但仍不足 ${MEASURE_MIN} 字，請再補充`,
        n >= MEASURE_MIN ? 'ok' : 'warn'
      );
    } catch (e) {
      const msg =
        e.name === 'TimeoutError'
          ? 'AI 潤飾逾時，請再按一次'
          : e.message === 'Failed to fetch'
            ? '連不上 AI 服務，請稍後再試'
            : e.message;
      setOpinionAiMsg(form, '❌ ' + msg, 'err');
    } finally {
      form._opAiBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = '✨ AI 潤飾'; }
    }
  }

  function undoOpinionMeasure(form) {
    const ta = form?.elements?.measure;
    if (!ta || form._opAiOriginal == null) return;
    ta.value = form._opAiOriginal;
    form._opAiOriginal = null;
    form.querySelector('[data-op-ai-undo]')?.setAttribute('hidden', '');
    syncMeasureCount(form);
    setOpinionAiMsg(form, '已還原成你原本寫的內容', '');
  }

  async function saveOpinion(kind, form) {
    const msg = form.querySelector('.apt-op-msg');
    const btn = form.querySelector('.apt-op-save');
    const fd = new FormData(form);
    const data = Object.fromEntries([...fd.entries()].map(([k, v]) => [k, String(v).trim()]));
    const fail = (t) => {
      msg.textContent = t;
      msg.className = 'apt-op-msg is-err';
    };
    const rosterAll = kind === 'roster' && data.rosterScope === 'all';
    const rosterForm = data.rosterForm;
    delete data.rosterScope;
    delete data.rosterForm;
    if (kind === 'case' && !data.caseNo) return fail('請填媒合編號');
    if (rosterAll) {
      /* 全部清冊：不指定單一編號，但縣市、公會期數、清冊期數都要有 */
      if (!data.guildPeriod) {
        form.elements.guildPeriod.focus();
        return fail('請選公會期數');
      }
      if (!data.region || !Core.KPI_REGIONS.includes(data.region)) {
        form.elements.region.focus();
        return fail(`「${ROSTER_ALL_NO}」請選縣市`);
      }
      if (!data.rosterPeriod) {
        form.elements.rosterPeriod.focus();
        return fail('請選清冊期數');
      }
      if (!ROSTER_ALL_FORMS.some(([k]) => k === rosterForm)) {
        form.elements.rosterForm?.focus();
        return fail('請選清冊表別');
      }
      data.caseNo = ROSTER_ALL_NO;
      data.rosterItem = rosterAllItem(rosterForm);
    } else if (kind === 'roster' && !data.rosterPeriod) return fail('請選清冊期數');
    if (kind === 'roster' && !rosterAll) {
      if (!data.caseNo) {
        form.elements.caseNo.focus();
        return fail('請填媒合編號');
      }
      const pickErr = form._roster?.check() || '';
      if (pickErr) return fail(pickErr);
      data.rosterItem = form._roster?.itemText() || '';
      data.caseNo = form._roster?.matchNo() || data.caseNo;
    }
    if (!rosterAll) {
      const canon = Core.canonicalOpinionCaseNo(data.caseNo, data.region, data.company);
      if (!canon) {
        form.elements.caseNo.focus();
        return fail('媒合編號格式不正確。五期請帶縣市（例如星鴻台北A2M10500206），或選縣市後再送出');
      }
      if (Core.isPeriod5CaseNo(canon.code) && !canon.region) {
        form.elements.region.focus();
        return fail('五期媒合編號一定要有縣市');
      }
      if (canon.letterRegion && data.region && data.region.replace(/臺/g, '台') !== canon.letterRegion) {
        form.elements.region.focus();
        return fail(`這個編號是${canon.letterRegion}的案件，與所選縣市「${data.region}」不符`);
      }
      data.caseNo = canon.value;
      form.elements.caseNo.value = canon.value;
      data.region = canon.region || data.region || '';
    }
    if (!data.opinionDate) {
      form.elements.opinionDate.focus();
      return fail('請填意見時間');
    }
    if (kind === 'case') {
      if (!data.auditStatus) {
        form.elements.auditStatus?.focus();
        return fail('請選審件狀態');
      }
      if (!Core.OPINION_AUDIT_STATUSES.includes(data.auditStatus)) {
        form.elements.auditStatus?.focus();
        return fail('審件狀態不正確');
      }
      if (!data.systemPaper) {
        form.elements.systemPaper?.focus();
        return fail('請選系統/紙本問題');
      }
      if (!Core.OPINION_SYSTEM_PAPERS.includes(data.systemPaper)) {
        form.elements.systemPaper?.focus();
        return fail('系統/紙本問題不正確');
      }
    } else {
      delete data.auditStatus;
      delete data.systemPaper;
    }
    if (!data.category) {
      form.elements.category.focus();
      return fail('請選缺失類別');
    }
    if (data.category === '其他') {
      const note = String(data.categoryOther || '').trim();
      if (!note) {
        form.elements.categoryOther?.focus();
        return fail('選「其他」時請填寫實際類別說明');
      }
      data.category = Core.formatOpinionOtherCat(note);
    }
    delete data.categoryOther;
    if (!data.content) return fail('請填公會意見內容');
    if (!data.measure) {
      form.elements.measure?.focus();
      return fail('請填行政檢討對策');
    }
    if (Array.from(data.measure).length < 30) {
      form.elements.measure?.focus();
      return fail(`行政檢討對策請至少寫 30 個字（目前 ${Array.from(data.measure).length} 字）`);
    }
    btn.disabled = true;
    msg.textContent = '送出中…';
    msg.className = 'apt-op-msg';
    try {
      const res = await window.skyfunAuth.rpc('admin_points_opinion_save', { p_token: token(), p_kind: kind, p_data: data });
      if (!res?.ok) throw new Error(res?.error || '送出失敗');
      ['caseNo', 'opinionDate', 'auditStatus', 'systemPaper', 'category', 'categoryOther', 'content', 'measure'].concat(kind === 'case' ? ['rosterPeriod'] : []).forEach((k) => {
        if (form.elements[k]) form.elements[k].value = '';
      });
      if (form.elements.rosterScope) form.elements.rosterScope.value = '';
      if (form.elements.rosterForm) form.elements.rosterForm.value = ROSTER_ALL_FORMS[0][0];
      form._roster?.syncScope?.();
      form._roster?.reset();
      if (kind === 'case') {
        form.elements.region.value = '';
        form.elements.region.dataset.manual = '';
      }
      if (form.elements.company) form.elements.company.value = '星鴻';
      const otherWrap = form.querySelector('.apt-op-other-cat');
      if (otherWrap) otherWrap.hidden = true;
      if (form.elements.categoryOther) form.elements.categoryOther.required = false;
      form._cancelOpinionDraft?.();
      clearOpinionDraft(kind);
      msg.textContent = rosterAll
        ? `✓ 已送出「${data.rosterItem}」，+1 點（算 1 件清冊錯誤）；範圍已改回單一媒合編號`
        : res.duplicate
          ? '✓ 已送出；這個媒合編號已有意見，只認列第一筆 1 點，本筆 0 點'
          : '✓ 已送出，+1 點';
      msg.className = 'apt-op-msg is-ok';
      await refreshOpinionList(kind);
    } catch (err) {
      fail(String(err.message || err));
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteOpinion(kind, id, btn) {
    if (!id) return;
    const o = [...myOpinions(kind), ...(state.opOpen || [])].find((x) => Number(x.id) === id);
    const msg = o?.noPoints
      ? '確定刪除這筆意見？這筆本來就是 0 點。'
      : '確定刪除這筆意見？若同一個媒合編號還有別筆，點數會改算到剩下最早的一筆；沒有的話就少 1 點。';
    if (!window.confirm(msg)) return;
    btn.disabled = true;
    try {
      const res = await window.skyfunAuth.rpc('admin_points_opinion_delete', { p_token: token(), p_id: id });
      if (!res?.ok) throw new Error(res?.error || '刪除失敗');
      await refreshOpinionList(kind);
    } catch (err) {
      btn.disabled = false;
      window.alert(String(err.message || err));
    }
  }

  function bind() {
    const sel = $('apt-month');
    sel.innerHTML = monthOptions()
      .map((m) => `<option value="${m.year}-${m.month}">${m.year - 1911} 年 ${m.month} 月（${m.start.slice(5)}～${m.end.slice(5)}）</option>`)
      .join('');
    state.monthKey = sel.value;
    sel.addEventListener('change', () => {
      state.monthKey = sel.value;
      state.spot = null;
      state.spotChecksExtra = null;
      state.spotQualityOpen = false;
      load(false);
    });
    /* 「重新抓取＋實登補點」合併成一顆：密碼 → 重抓 → 實登補點 → 重算 */
    $('apt-refresh')?.addEventListener('click', () => runRefreshAll());
    document.addEventListener('click', (e) => {
      if (!state.lvrDeck) return;
      if (e.target.closest('[data-lvr-deck-close]')) closeLvrDeck();
      else if (e.target.closest('[data-lvr-deck-prev]')) stepLvrDeck(-1);
      else if (e.target.closest('[data-lvr-deck-next]')) stepLvrDeck(1);
    });
    document.addEventListener('keydown', (e) => {
      if (!state.lvrDeck) return;
      if (e.target.closest?.('input, textarea, select')) return;
      if (e.key === 'Escape') closeLvrDeck();
      else if (e.key === 'ArrowRight' || e.key === 'PageDown') { stepLvrDeck(1); e.preventDefault(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { stepLvrDeck(-1); e.preventDefault(); }
    });
    syncLvrAdminBtn();
    $('apt-tabs').addEventListener('click', (e) => {
      const op = e.target.closest('[data-op-open]');
      if (op) {
        openOpinion(op.dataset.opOpen);
        return;
      }
      const b = e.target.closest('.apt-tab');
      if (!b) return;
      state.tab = b.dataset.tab;
      render();
    });
    $('apt-body').addEventListener('toggle', (e) => {
      if (e.target.matches?.('[data-apt-board-fold]')) state.examBoardOpen = e.target.open;
      if (e.target.matches?.('[data-lvr-rank-fold]')) state.lvrRankOpen = e.target.open;
      const proj = e.target.closest?.('details.apt-proj-multi');
      if (proj && e.target === proj) {
        proj.classList.remove('apt-proj-multi--up');
        if (!proj.open) return;
        $('apt-body').querySelectorAll('details.apt-proj-multi[open]').forEach((d) => {
          if (d !== proj) d.open = false;
        });
        requestAnimationFrame(() => {
          const panel = proj.querySelector('.apt-proj-multi-panel');
          if (!panel || !proj.open) return;
          const rect = panel.getBoundingClientRect();
          if (rect.bottom > window.innerHeight - 8) proj.classList.add('apt-proj-multi--up');
        });
      }
    }, true);
    $('apt-body').addEventListener('click', (e) => {
      if (e.target.closest('[data-lvr-audit-refresh]')) {
        ensureLvrAuditTabLoaded(true);
        return;
      }
      if (e.target.closest('[data-lvr-deck-open]')) {
        openLvrDeck();
        return;
      }
      const officeHit = e.target.closest('[data-lvr-office]');
      if (officeHit) {
        const key = officeHit.getAttribute('data-lvr-office') || '';
        state.lvrOfficeOpen = state.lvrOfficeOpen === key ? '' : key;
        refreshLvrAuditAnalysis();
        const drill = document.querySelector('.apt-lvr-office-drill');
        drill?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        return;
      }
      const proofBtn = e.target.closest('[data-lvr-fixed-proof]');
      if (proofBtn) {
        const pid = String(proofBtn.getAttribute('data-lvr-fixed-proof') || '');
        const row = (state.lvrAuditTab?.rows || []).find((x) => String(x.id) === pid);
        const info = lvrFixedInfo(row || { id: pid });
        const urls = (info?.proofs || []).map((p) => r2LvrRead(p.url)).filter(Boolean);
        openLvrFixedLightbox(urls, Number(proofBtn.getAttribute('data-lvr-fixed-proof-i') || 0));
        return;
      }
      const chkBtn = e.target.closest('[data-lvr-fixed-chk]');
      if (chkBtn) {
        // 複審檢核表：只把圖片放進燈箱（PDF 是連結，直接開新分頁／下載）
        const cid = String(chkBtn.getAttribute('data-lvr-fixed-chk') || '');
        const row = (state.lvrAuditTab?.rows || []).find((x) => String(x.id) === cid);
        const urls = lvrChecklistsOf(row).items.filter((c) => c.kind === 'image' && c.url).map((c) => r2LvrRead(c.url));
        openLvrFixedLightbox(urls, Number(chkBtn.getAttribute('data-lvr-fixed-chk-i') || 0), '複審檢核表');
        return;
      }
      const notifyBtn = e.target.closest('[data-lvr-notify-resend]');
      if (notifyBtn) {
        onLvrNotifyResend(notifyBtn);
        return;
      }
      const fixedBtn = e.target.closest('[data-lvr-audit-fixed]');
      if (fixedBtn) {
        onLvrFixedButtonClick(fixedBtn);
        return;
      }
      const del = e.target.closest('[data-lvr-audit-del]');
      if (del) {
        (async () => {
          if (!window.confirm('確定刪除這筆實登稽核？')) return;
          del.disabled = true;
          try {
            const res = await window.skyfunAuth.rpc('admin_lvr_audit_delete', {
              p_token: token(),
              p_id: Number(del.dataset.lvrAuditDel)
            });
            if (!res?.ok) throw new Error(res?.error || '刪除失敗');
            invalidateLvrAuditTab();
            ensureLvrAuditTabLoaded(true);
          } catch (err) {
            del.disabled = false;
            window.alert(String(err.message || err));
          }
        })();
        return;
      }
      if (state.leaseDueCell && !state.lease?.dueSaving && !e.target.closest('.apt-lease-due-editing, [data-lease-due-cell]')) {
        state.leaseDueCell = null;
        render();
      }
      const projClear = e.target.closest('[data-proj-clear]');
      if (projClear) {
        e.preventDefault();
        const root = projClear.closest('[data-staff-project]');
        if (root) {
          root.querySelectorAll('input[type="checkbox"]').forEach((c) => { c.checked = false; });
          saveStaffProject(root.dataset.staffProject, '', root);
        }
        return;
      }
      const trainWeekViewBtn = e.target.closest('[data-train-week-view]');
      if (trainWeekViewBtn) {
        const raw = trainWeekViewBtn.dataset.trainWeekView;
        state.trainWeekView = raw === 'all' ? 'all' : Number(raw);
        const cols = trainScoreCols();
        const curKey = state.durSorts.trainscores?.key || 'total';
        if (!cols.some((c) => c.key === curKey)) state.durSorts.trainscores = { key: 'total', dir: -1 };
        render();
        return;
      }
      const sortTh = e.target.closest('[data-dur-sort]');
      if (sortTh) {
        const [table, key] = sortTh.dataset.durSort.split(':');
        const cur = state.durSorts[table];
        state.durSorts[table] = cur.key === key ? { key, dir: -cur.dir } : { key, dir: 0 };
        render();
        return;
      }
      const durBtn = e.target.closest('[data-dur-person]');
      const cityBtn = e.target.closest('[data-dur-city]');
      const viewBtn = e.target.closest('[data-dur-view]');
      if (durBtn || cityBtn) {
        state.durPerson = durBtn ? durBtn.dataset.durPerson : '';
        state.durCity = cityBtn ? cityBtn.dataset.durCity : '';
        state.durView = 'detail';
        render();
        return;
      }
      if (viewBtn) {
        state.durView = viewBtn.dataset.durView;
        render();
        return;
      }
      const guildCardEl = e.target.closest('[data-guild-kind]');
      if (guildCardEl) {
        const kind = guildCardEl.dataset.guildKind;
        state.spotQualityOpen = false;
        state.guildOpen = state.guildOpen?.kind === kind ? null : { kind, period: '', city: state.guildOpen?.city || '' };
        render();
        return;
      }
      if (e.target.closest('[data-internal-spot-close]')) {
        state.spotQualityOpen = false;
        render();
        return;
      }
      if (e.target.closest('[data-internal-spot]')) {
        state.guildOpen = null;
        state.spotQualityOpen = !state.spotQualityOpen;
        render();
        return;
      }
      if (e.target.closest('[data-guild-close]')) {
        state.guildOpen = null;
        render();
        return;
      }
      const guildWideEl = e.target.closest('[data-guild-wide]');
      if (guildWideEl) {
        state.guildWide = guildWideEl.dataset.guildWide;
        render();
        return;
      }
      if (e.target.closest('[data-guild-table]')) {
        state.guildTableOpen = !state.guildTableOpen;
        render();
        return;
      }
      if (e.target.closest('[data-guild-cats-all]')) {
        state.guildCatsAll = !state.guildCatsAll;
        render();
        return;
      }
      const guildOffEl = e.target.closest('[data-guild-office]');
      if (guildOffEl) {
        state.guildOffOpen = state.guildOffOpen === guildOffEl.dataset.guildOffice ? '' : guildOffEl.dataset.guildOffice;
        render();
        return;
      }
      const guildOffRetry = e.target.closest('[data-guild-off-retry]');
      if (guildOffRetry) {
        state.guildOff.delete(guildOffRetry.dataset.guildOffRetry);
        render();
        return;
      }
      const snapRebuild = e.target.closest('[data-roster-snap-rebuild]');
      if (snapRebuild) {
        const p = snapRebuild.dataset.rosterSnapRebuild;
        const [year, month] = p.split('/').map(Number);
        const g = { year, month, guild: p };
        snapRebuild.disabled = true;
        snapRebuild.textContent = '建置中…';
        (async () => {
          try {
            let r = await rebuildRosterSnapshot(g);
            for (let i = 0; i < 80 && r && !r.done && !r.skipped; i++) {
              snapRebuild.textContent = `建置 ${r.progress?.done || 0}/${r.progress?.total || '?'}…`;
              await new Promise((ok) => setTimeout(ok, 3500));
              const res = await fetch(`${RPA_BASE}/admin-points/roster-snapshot/step`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Skyfun-Session': token() },
                body: JSON.stringify({ year, month, continue: true })
              });
              r = await res.json().catch(() => null);
              if (!res.ok || !r?.ok) throw new Error(r?.error || '推進失敗');
            }
            state.rosterSnap.delete(p);
            try {
              localStorage.removeItem(`${ROSTER_SNAP_LS}:${p}`);
              localStorage.removeItem(`${ROSTER_SNAP_LITE_LS}:${p}`);
            } catch {
              /* ignore */
            }
            state.rosterOff.delete(p);
            state.guildSys.delete(p);
            loadRosterOffices(p, true);
            guildSysPeriod(p).then(guildRerender);
          } catch (err) {
            alert(String(err.message || err));
          } finally {
            snapRebuild.disabled = false;
            snapRebuild.textContent = '強制更新';
            guildRerender();
          }
        })();
        return;
      }
      const rosterOffRetry = e.target.closest('[data-roster-off-retry]');
      if (rosterOffRetry) {
        const p = rosterOffRetry.dataset.rosterOffRetry;
        try {
          localStorage.removeItem(`${ROSTER_REV_LS}:${p}`);
        } catch {
          /* ignore */
        }
        state.rosterOff.delete(p);
        loadRosterOffices(p, true);
        render();
        return;
      }
      const guildCityEl = e.target.closest('[data-guild-city]');
      if (guildCityEl && state.guildOpen) {
        const city = guildCityEl.dataset.guildCity;
        state.guildOpen.city = state.guildOpen.city === city ? '' : city;
        render();
        return;
      }
      const guildMonthEl = e.target.closest('[data-guild-month], [data-pick="guild-month"]');
      if (guildMonthEl && state.guildOpen) {
        const cur = state.guildYear?.cur;
        const period = guildMonthEl.dataset.guildMonth || (cur ? guildPeriodOf(cur.year, Number(guildMonthEl.dataset.pickI) + 1) : '');
        if (period !== 'year' && cur && period > cur.guild) {
          setMsg(`公會期數 ${period} 還沒有資料，目前最新是 ${cur.guild}。`, 'warn');
          return;
        }
        state.guildOpen.period = period;
        render();
        return;
      }
      const pickEl = e.target.closest('[data-pick]');
      if (pickEl || e.target.closest('[data-pick-close]')) {
        const id = pickEl?.dataset.pick;
        const i = Number(pickEl?.dataset.pickI);
        state.pick = pickEl && picked(id) !== i ? { key: pickKey(), id, i } : null;
        render();
        return;
      }
      const pviewBtn = e.target.closest('[data-pview]');
      if (pviewBtn) {
        state.personView = pviewBtn.dataset.pview;
        render();
        return;
      }
      const weekBtn = e.target.closest('[data-train-week]');
      if (weekBtn) {
        const box = weekBtn.closest('.apt-train-week');
        const open = !box.classList.contains('is-open');
        state.trainWeeksOpen[weekBtn.dataset.trainWeek] = open;
        box.classList.toggle('is-open', open);
        weekBtn.setAttribute('aria-expanded', String(open));
        return;
      }
      const courseToggle = e.target.closest('[data-course-toggle]');
      if (courseToggle) {
        const box = courseToggle.closest('.apt-course');
        const open = !box.classList.contains('is-open');
        state.courseOpen[courseToggle.dataset.courseToggle] = open;
        box.classList.toggle('is-open', open);
        courseToggle.setAttribute('aria-expanded', String(open));
        return;
      }
      if (e.target.closest('[data-train-close]')) {
        state.trainShut = true;
        render();
        return;
      }
      if (e.target.closest('[data-lease-fold]')) {
        state.leaseFolded = !state.leaseFolded;
        render();
        return;
      }
      const trainBtn = e.target.closest('[data-train-node]');
      if (trainBtn) {
        state.personView = 'training';
        const key = trainBtn.dataset.trainNode;
        if (!state.trainShut && state.trainNode === key && trainBtn.classList.contains('is-active')) {
          state.trainShut = true;
          render();
          return;
        }
        state.trainNode = key;
        state.trainShut = false;
        render();
        return;
      }
      const nodeRow = e.target.closest('[data-goto-node]');
      if (nodeRow) {
        state.tab = 'duration';
        state.durView = 'detail';
        state.durPerson = state.person;
        state.durBy = nodeRow.dataset.gotoNode;
        state.durCity = '';
        render();
        return;
      }
      const spotIdx = (attr) => {
        const el = e.target.closest(`[${attr}]`);
        return el ? Number(el.getAttribute(attr)) : null;
      };
      const passIdx = spotIdx('data-spot-pass');
      if (passIdx != null) {
        saveSpot(passIdx, true, '');
        return;
      }
      const failIdx = spotIdx('data-spot-fail');
      const redoIdx = spotIdx('data-spot-redo');
      if (failIdx != null || redoIdx != null) {
        state.spotEdit = state.spotEdit || {};
        state.spotEdit[failIdx ?? redoIdx] = failIdx != null ? 'fail' : 'choose';
        render();
        if (failIdx != null) $(`apt-spot-reason-${failIdx}`)?.focus();
        return;
      }
      const cancelIdx = spotIdx('data-spot-cancel');
      if (cancelIdx != null) {
        delete state.spotEdit[cancelIdx];
        render();
        return;
      }
      const sendIdx = spotIdx('data-spot-send');
      if (sendIdx != null) {
        const reason = String($(`apt-spot-reason-${sendIdx}`)?.value || '').trim();
        if (!reason) {
          setMsg('未通過請填寫原因', 'warn');
          $(`apt-spot-reason-${sendIdx}`)?.focus();
          return;
        }
        saveSpot(sendIdx, false, reason);
        return;
      }
      const spotCopy = e.target.closest('[data-spot-copy]');
      if (spotCopy) {
        e.preventDefault();
        copyText(spotCopy.dataset.spotCopy).then((ok) => {
          spotCopy.textContent = ok ? '已複製 ✓' : '複製失敗';
          spotCopy.classList.toggle('is-done', ok);
        });
        return;
      }
      if (e.target.closest('#apt-spot')) {
        drawSpot();
        return;
      }
      const rosterRegion = e.target.closest('[data-roster-region]');
      if (rosterRegion) {
        state.rosterRegion = rosterRegion.dataset.rosterRegion;
        render();
        return;
      }
      const dueKind = e.target.closest('[data-lease-due-kind]');
      if (dueKind) {
        state.leaseDueKind = dueKind.dataset.leaseDueKind;
        state.leaseDueCell = null;
        render();
        return;
      }
      const dueCell = e.target.closest('[data-lease-due-cell]');
      if (dueCell) {
        openLeaseDueCell(dueCell.dataset.leaseDueCell);
        return;
      }
      const dueClear = e.target.closest('[data-lease-due-clear]');
      if (dueClear) {
        if (state.meta?.range) saveLeaseDue(state.meta.range, dueClear.dataset.leaseDueClear, '');
        return;
      }
      const leaseAll = e.target.closest('[data-lease-all]');
      if (leaseAll) {
        saveLeaseCheckAll(leaseAll.dataset.leaseAll.split(',').filter(Boolean));
        return;
      }
      const leaseClear = e.target.closest('[data-lease-clear]');
      if (leaseClear) {
        saveLeaseCheckAll(leaseClear.dataset.leaseClear.split(',').filter(Boolean), false);
        return;
      }
      const leaseBtn = e.target.closest('[data-lease-region]');
      if (leaseBtn) {
        toggleLeaseRegion(leaseBtn.dataset.leaseRegion);
        return;
      }
      const leaderBtn = e.target.closest('[data-pick-leader]');
      if (leaderBtn) {
        state.leader = leaderBtn.dataset.pickLeader;
        state.spot = null;
        render();
        return;
      }
      const areaBtn = e.target.closest('[data-pick-area]');
      if (areaBtn) {
        state.area = areaBtn.dataset.pickArea;
        state.areaOffice = '';
        render();
        return;
      }
      const officeBtn = e.target.closest('[data-pick-office]');
      if (officeBtn) {
        const o = officeBtn.dataset.pickOffice;
        state.areaOffice = state.areaOffice === o ? '' : o;
        render();
        return;
      }
      const monthViewBtn = e.target.closest('[data-month-view]');
      if (monthViewBtn) {
        const v = monthViewBtn.dataset.monthView === 'week' ? 'week' : 'month';
        if (state.monthView !== v) {
          state.monthView = v;
          render();
        }
        return;
      }
      const pointBtn = e.target.closest('[data-point-person]');
      if (pointBtn) {
        const name = pointBtn.dataset.pointPerson;
        state.openPoint = state.openPoint === name ? '' : name;
        render();
        return;
      }
      const bonusBtn = e.target.closest('[data-bonus-person]');
      if (bonusBtn) {
        e.preventDefault();
        openBonusDetail(bonusBtn.dataset.bonusPerson, bonusBtn);
        return;
      }
      const nameBtn = e.target.closest('[data-person]');
      if (nameBtn) {
        if (!PERSON_OPEN) {
          setMsg('個人績效還沒開放，敬請期待。', 'warn');
          return;
        }
        if (!canSee(nameBtn.dataset.person)) {
          setMsg(`個人績效只能看自己${myName() ? '' : '（請先登入）'}；${nameBtn.dataset.person} 的明細沒有權限查看。`, 'warn');
          return;
        }
        state.person = nameBtn.dataset.person;
        state.tab = 'person';
        render();
        return;
      }
      const dayBtn = e.target.closest('.apt-day-toggle');
      if (dayBtn) {
        const row = $('apt-body').querySelector(`[data-day-detail="${dayBtn.dataset.day}"]`);
        if (row) row.hidden = !row.hidden;
      }
    });
    $('apt-body').addEventListener(
      'toggle',
      (e) => {
        if (e.target.dataset?.fold === 'nonAdmin') state.nonAdminOpen = e.target.open;
        if (e.target.dataset?.fold === 'personErr') state.personErrOpen = e.target.open;
      },
      true
    );
    $('apt-body').addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && e.target.dataset?.leaseDueInput && !state.lease?.dueSaving) {
        state.leaseDueCell = null;
        render();
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-pick], [data-guild-kind], [data-internal-spot], td[data-guild-month]')) {
        e.preventDefault();
        e.target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    });
    $('apt-body').addEventListener('change', (e) => {
      if (e.target.matches?.('[data-month-week]')) {
        state.monthWeek = e.target.value;
        render();
        return;
      }
      if (e.target.matches?.('[data-lvr-pick]')) {
        const id = String(e.target.getAttribute('data-lvr-pick') || '');
        if (e.target.checked) state.lvrPicked[id] = true;
        else delete state.lvrPicked[id];
        document.querySelectorAll(`[data-lvr-pick="${id}"]`).forEach((el) => {
          el.checked = !!state.lvrPicked[id];
        });
        const n = document.querySelector('[data-lvr-pick-count]');
        if (n) n.textContent = String(lvrPickedCount());
        return;
      }
      if (e.target.matches?.('[data-lvr-rec-month]')) {
        state.lvrAuditRecMonth = e.target.value || lvrAuditYm();
        refreshLvrAuditAnalysis();
        return;
      }
      if (e.target.matches?.('[data-lvr-month]')) {
        state.lvrAuditMonth = e.target.value || 'all';
        refreshLvrAuditAnalysis();
        return;
      }
      if (e.target.dataset?.leaseCheck) {
        saveLeaseCheck(e.target.dataset.leaseCheck, e.target.checked);
        return;
      }
      if (e.target.dataset?.rosterCheck) {
        if (state.meta?.range) saveRosterProgress(state.meta.range, e.target.dataset.rosterCheck, e.target.checked);
        return;
      }
      if (e.target.dataset?.leaseDueInput) {
        const v = e.target.value;
        if (state.meta?.range && (!v || Number(v.slice(0, 4)) >= 2000)) saveLeaseDue(state.meta.range, e.target.dataset.leaseDueInput, v);
        return;
      }
      const projRoot = e.target.closest?.('[data-staff-project]');
      if (projRoot && e.target.matches?.('input[type="checkbox"]')) {
        const picked = [...projRoot.querySelectorAll('input[type="checkbox"]:checked')].map((c) => c.value);
        saveStaffProject(projRoot.dataset.staffProject, Core.formatProjects(picked), projRoot);
        return;
      }
      if (e.target.id === 'apt-person') state.person = e.target.value;
      else if (e.target.id === 'apt-leader') {
        state.leader = e.target.value;
        state.spot = null;
      } else if (e.target.id === 'apt-area') {
        state.area = e.target.value;
        state.areaOffice = '';
      }
      else if (e.target.id === 'apt-dur-by') state.durBy = e.target.value;
      else if (e.target.id === 'apt-dur-person') state.durPerson = e.target.value;
      else if (e.target.id === 'apt-dur-city') state.durCity = e.target.value;
      else return;
      render();
    });
  }

  /** 行政專區的「成長羅盤」入口：直接開個人明細的羅盤分頁（預設看自己） */
  window.adminPointsOpenCompass = function () {
    if (!PERSON_OPEN) return;
    state.tab = 'person';
    state.personView = 'overall';
    if (typeof window.showPage === 'function') window.showPage('admin-points');
    if (state.result) render();
  };

  /** 行政專區卡片前三名：與月累計表「行政」區塊同一套算點（含補助／解約／停用認點／實登補點） */
  const TOP_KEY = 'skyfun-apt-top3-v2';
  let topLoading = null;

  function top3FromPeople(people) {
    return (people || [])
      .filter((p) => p.group === '行政' && p.month.total > 0)
      .slice(0, 3)
      .map((p) => ({ name: p.name, points: p.month.total }));
  }

  function rememberTop3(range, top) {
    try {
      sessionStorage.setItem(TOP_KEY, JSON.stringify({ key: `${range.start}:${range.end}`, at: Date.now(), top }));
    } catch { /* 存不了就算了 */ }
  }

  async function currentTop3() {
    const range = monthOptions()[0];
    const key = `${range.start}:${range.end}`;
    if (state.result && state.meta?.range?.start === range.start && state.meta?.range?.end === range.end) {
      const top = top3FromPeople(state.result.people);
      rememberTop3(range, top);
      return top;
    }
    try {
      const saved = JSON.parse(sessionStorage.getItem(TOP_KEY) || 'null');
      if (saved?.key === key && Date.now() - saved.at < 10 * 60 * 1000) return saved.top;
    } catch { /* 沒存過就重算 */ }
    const [audit, expenses, term, renew, dis, sb, lvrBf] = await Promise.all([
      fetchWorker('/admin-points/audit-log', '審核時間紀錄', range, false),
      fetchWorker('/admin-points/expenses', '補助審核', range, false),
      fetchTerminations(range, false),
      fetchRenewals(range, false),
      fetchDisableCredits(range, false),
      fetchSupabase(range),
      fetchLvrBackfill(range).catch(() => ({ ok: true, credits: [], empty: true }))
    ]);
    /* T-259：與 load() 同一套續約提前認列 */
    const renewEarly = renewRowsWithEarly(range, renew, audit, await fetchRenewEarly(range, renew, audit));
    const result = promoteAiRobot(Core.computePoints(auditRowsOf(audit), {
      start: range.start,
      end: range.end,
      staff: sb.staff || [],
      exclude: sb.excluded,
      manual: sb.manual || [],
      opinions: sb.opinions || [],
      expenses: auditRowsOf(expenses),
      terminations: auditRowsOf(term),
      renewals: renewEarly.rows,
      lvrBackfill: Core.dropExcludedRows(lvrRowsOf(lvrBf), excludedStaff),
      ...Core.disableCreditOpts(dis, sb.excluded)
    }));
    const top = top3FromPeople(result.people);
    rememberTop3(range, top);
    return top;
  }

  window.adminPointsCardTop = async function () {
    const el = $('apt-card-top');
    if (!el || !token() || topLoading) return;
    if (!el.innerHTML) el.innerHTML = '<span class="adz-top-empty">前三名讀取中…</span>';
    topLoading = currentTop3();
    try {
      const top = await topLoading;
      const medals = ['🥇', '🥈', '🥉'];
      el.innerHTML = top.length
        ? top.map((p, i) => `<span class="adz-top-item"><i>${medals[i]}</i><span>${esc(p.name)}</span><b>${num1(Math.round(p.points * 10) / 10)}<small>點</small></b></span>`).join('')
        : '<span class="adz-top-empty">本月還沒有點數</span>';
    } catch {
      el.innerHTML = '';
    } finally {
      topLoading = null;
    }
  };

  window.adminPointsInit = function () {
    if (!$('page-admin-points')) return;
    if (!state.inited) {
      state.inited = true;
      bind();
      const refreshTraining = () => {
        document.querySelectorAll('[data-course-of]').forEach((el) => {
          const c = courseCache.get(el.dataset.courseOf);
          if (!c) return;
          const opened = el.querySelector('[data-train-slot]');
          const keep = opened ? [...opened.childNodes] : [];
          const tpl = document.createElement('template');
          tpl.innerHTML = courseBlocks(c.pf, c.active).trim();
          const fresh = tpl.content.firstElementChild;
          el.replaceWith(fresh);
          if (keep.length) fresh.querySelector('[data-train-slot]')?.append(...keep);
        });
        document.querySelectorAll('[data-train-count]').forEach((el) => {
          const c = courseCache.get(el.dataset.trainCount);
          if (c) el.textContent = trainCountText(c.pf);
        });
        document.querySelectorAll('[data-train-box]').forEach((el) => {
          const [key, name] = el.dataset.trainBox.split('|');
          el.outerHTML = trainBoxHtml(key, name);
        });
        document.querySelectorAll('[data-train-dash]').forEach((el) => {
          const [key, name] = el.dataset.trainDash.split('|');
          el.outerHTML = trainDashHtml(key, name);
        });
      };
      window.GuideExam?.onChange(() => {
        refreshTraining();
        document.querySelectorAll('[data-gx-prog]').forEach((el) => {
          el.textContent = guideExamText(el.dataset.gxProg);
        });
        if (state.tab === 'trainscores') render();
      });
      window.CourseExam?.onChange(() => {
        refreshTraining();
        document.querySelectorAll('[data-cx-prog]').forEach((el) => {
          const [course, name] = el.dataset.cxProg.split('|');
          el.textContent = courseExamText(course, name);
        });
        if (state.tab === 'trainscores') render();
      });
      window.SimPractice?.onChange(refreshTraining);
    }
    if (!state.result) load(false);
  };

  document.addEventListener('skyfun-auth-ready', () => {
    const page = $('page-admin-points');
    if (state.inited && !state.result && page && !page.classList.contains('hidden')) load(false);
  });
})();
