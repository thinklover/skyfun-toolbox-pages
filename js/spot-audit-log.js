/**
 * 行政績效中心 › 自動化抽查（新頁；與「小組長抽查」頁完全分開，不讀不寫它的資料）
 * 每件抽查留一筆紀錄：抽查時間、案件（案號／地址／類別／審件人／抽查人）、
 * 每個檢查點（編號／內容／通過・不通過・待確認／原因／規則來源）與整體結果；
 * 不通過時產生通知草稿並標示待通知對象（該組小組長＋審件人本人）。
 *
 * 這份紀錄獨立存放（admin_points_spot_log），不碰 admin_points_check，不影響小組長抽查、內部審件良率與點數。
 *
 * 寫入方式（抽查小幫手）：
 *   1. window.SpotAuditLog.ingest(json)  —— 一筆、陣列，或 { records: [...] }
 *   2. 頁面上「匯入 JSON」貼上或選檔
 *   3. 正式版（資料庫建好後）：Supabase RPC admin_points_spot_log_ingest（見 supabase/admin-points-spot-log.sql）
 * 紀錄存在 Supabase admin_points_spot_log；示範資料只在測試站畫面顯示（勾選才出現），不會寫進資料庫。
 *
 * 處理流程（20261222-spotwf1，SQL 見 supabase/admin-points-spot-log-workflow.sql）：
 *   抽查寫入 → 即時 LINE 通知小組長 → 隔天 12:00 提醒、再隔天起 09:30／13:30／18:30 催辦
 *   → 小組長填意見後「標示已處理」（結案停催）或「轉管理員」（通知簡為倢、邱奕棋、黃怡婷）
 *   → 管理員「確認無誤／結案」或「確認有錯・通知處長與小組長」。
 * 畫面不顯示案號與 PRE-18 等內部代碼（stripCode），以地址辨識案件。
 */
(function () {
  'use strict';

  const BUILD = '20261222-spotwf1';
  const TEST_SITE = !/^toolbox\.skyfunsystem\.com$/i.test(location.hostname);
  const ADMINS = ['簡為倢', '邱奕棋', '黃怡婷'];
  const WF = { open: '待處理', escalated: '待管理員覆核', resolved: '已處理結案', confirmed_error: '確認有錯・已通知處長與小組長' };
  const WF_SHORT = { open: '待處理', escalated: '待管理員覆核', resolved: '已處理', confirmed_error: '確認有錯已通報' };
  const PREVIEW_MSG = '目前為測試站畫面預覽（共享資料庫尚未套用新版 SQL，未寫入資料庫、未發送 LINE）';
  const TOOLBOX_URL = 'https://toolbox.skyfunsystem.com/?page=admin-points';
  const DEMO_URL = './data/spot-audit-log-demo.json?v=20261126-spotday';
  const CASE_TYPES = ['物審', '房客審核', '合約預審', '複審', '修繕審核', '解約審核', '其他'];
  const RESULT = { pass: '通過', fail: '不通過', pending: '待確認' };
  const RESULT_ALIAS = { pass: 'pass', 通過: 'pass', ok: 'pass', true: 'pass', fail: 'fail', 不通過: 'fail', 未通過: 'fail', false: 'fail', pending: 'pending', 待確認: 'pending', '': 'pending' };
  const NODE_TO_TYPE = { 物審: '物審', 房客: '房客審核', 預審: '合約預審', 複審: '複審', 修繕審核: '修繕審核', 解約審核: '解約審核' };
  const TZ = 'Asia/Taipei';
  const WDAY = '日一二三四五六';
  const DAY_SPAN = 14;
  const RANGE_DAYS = 120;

  const st = { leader: '', showDemo: false, db: null, dbLoading: false, dbError: '', local: null, demo: null, demoLoading: false, open: '', filter: 'all', importOpen: false, msg: '', msgTone: '', rerender: null, dateMode: 'day', day: '', rangeStart: '', rangeEnd: '', me: '', dbMe: '', drafts: {}, busy: '' };

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pad = (n) => String(n).padStart(2, '0');

  /** 移除 PRE-18、OBJ-01、TEN-02、REV-03 等內部代碼（含「第 PRE-18 點」「[PRE-18]」「PRE-18：」），與 SQL admin_points_spot_strip_code 同規則 */
  function stripCode(str) {
    return String(str == null ? '' : str)
      .replace(/第\s*[A-Z]{1,10}-\d+\s*點?\s*[:：、.．|｜\-－—]?\s*/g, '')
      .replace(/[[［【(（]?\s*(?<![A-Za-z0-9])[A-Z]{1,10}-\d+(?![0-9])\s*[\]］】)）]?\s*[:：、.．|｜\-－—]?\s*/g, '')
      .replace(/^[\s:：、，,.．|｜\-－—]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  const isAdminName = (n) => ADMINS.includes(String(n == null ? '' : n).trim());
  const normWf = (v) => (Object.prototype.hasOwnProperty.call(WF, v) ? v : 'open');

  /** 舊格式（SQL 未套用）或示範資料：補齊工作流欄位安全預設值 */
  function wfDefaults(rec) {
    rec.workflowStatus = normWf(rec.workflowStatus);
    rec.opinion = rec.opinion == null ? '' : String(rec.opinion);
    ['opinionBy', 'opinionAt', 'escalatedAt', 'escalatedBy', 'adminActionBy', 'adminActionAt', 'resolvedAt', 'resolvedBy', 'initialLineNotifiedAt', 'lastRemindSlot', 'lastRemindedAt'].forEach((k) => {
      if (rec[k] === undefined || rec[k] === '') rec[k] = null;
    });
    rec.adminNotifiedTargets = Array.isArray(rec.adminNotifiedTargets) ? rec.adminNotifiedTargets : [];
    const n = Number(rec.remindCount);
    rec.remindCount = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    return rec;
  }

  function zonedParts(iso) {
    const d = iso instanceof Date ? iso : new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const parts = {};
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(d).forEach((p) => {
      if (p.type !== 'literal') parts[p.type] = p.value;
    });
    return parts;
  }
  function ymdOf(iso) {
    const p = zonedParts(iso);
    return p ? `${p.year}-${p.month}-${p.day}` : '';
  }
  function todayYmd() {
    return ymdOf(new Date());
  }
  function recYmd(r) {
    return ymdOf(r.checkedAt) || String(r.caseDate || '').slice(0, 10);
  }
  function addDays(ymd, n) {
    const [y, m, d] = String(ymd).split('-').map(Number);
    if (!y || !m || !d) return ymd;
    return ymdOf(new Date(Date.UTC(y, m - 1, d + n, 4, 0, 0)));
  }
  function wdayOf(ymd) {
    const [y, m, d] = String(ymd).split('-').map(Number);
    if (!y) return '';
    return WDAY[new Date(Date.UTC(y, m - 1, d, 4, 0, 0)).getUTCDay()];
  }
  function labelYmd(ymd) {
    if (!ymd) return '';
    const [y, mo, d] = ymd.split('-');
    return `${y}/${mo}/${d}（${wdayOf(ymd)}）`;
  }
  function fmtTime(iso) {
    if (!iso) return '';
    const p = zonedParts(iso);
    if (!p) return String(iso);
    return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`;
  }
  function currentDay() {
    return st.day || todayYmd();
  }
  function minYmd() {
    return addDays(todayYmd(), -RANGE_DAYS);
  }

  function normResult(v) {
    const k = String(v == null ? '' : v).trim().toLowerCase();
    return RESULT_ALIAS[k] || RESULT_ALIAS[String(v).trim()] || null;
  }

  function overallOf(items) {
    if (items.some((x) => x.result === 'fail')) return 'fail';
    if (items.some((x) => x.result === 'pending')) return 'pending';
    return 'pass';
  }

  /** 驗證並整理一筆紀錄；錯誤丟出中文訊息 */
  function normalize(raw, staff) {
    if (!raw || typeof raw !== 'object') throw new Error('紀錄格式不對');
    const caseNo = String(raw.caseNo || raw.案號 || '').trim();
    const reviewer = String(raw.reviewer || raw.審件人 || '').trim();
    if (!caseNo) throw new Error('缺少案號 caseNo');
    if (!reviewer) throw new Error(`案號 ${caseNo}：缺少審件人 reviewer`);
    let caseType = String(raw.caseType || raw.案件類別 || '').trim();
    caseType = NODE_TO_TYPE[caseType] || caseType;
    if (!CASE_TYPES.includes(caseType)) throw new Error(`案號 ${caseNo}：案件類別「${caseType || '空白'}」不在清單（${CASE_TYPES.join('、')}）`);
    const itemsRaw = Array.isArray(raw.items || raw.檢查點) ? raw.items || raw.檢查點 : [];
    if (!itemsRaw.length) throw new Error(`案號 ${caseNo}：至少要有一個檢查點 items`);
    const items = itemsRaw.map((it, i) => {
      const result = normResult(it.result ?? it.結果);
      if (!result) throw new Error(`案號 ${caseNo} 第 ${i + 1} 個檢查點：結果要是 通過／不通過／待確認`);
      const reason = String(it.reason || it.原因 || '').trim();
      if (result === 'fail' && !reason) throw new Error(`案號 ${caseNo} 第 ${i + 1} 個檢查點：不通過要寫原因`);
      return {
        no: String(it.no || it.編號 || i + 1).trim(),
        content: String(it.content || it.內容 || '').trim(),
        result,
        reason,
        rule: String(it.rule || it.ruleSource || it.規則來源 || '').trim()
      };
    });
    const overall = overallOf(items);
    const checkedAt = raw.checkedAt || raw.抽查時間 || new Date().toISOString();
    const person = (staff || []).find((s) => s.name === reviewer);
    const leader = String(raw.leader || raw.小組長 || person?.leader || '').trim();
    const rec = {
      id: String(raw.id || `${caseNo}|${caseType}|${checkedAt}`),
      checkedAt,
      caseNo,
      address: String(raw.address || raw.地址 || '').trim(),
      caseType,
      caseDate: String(raw.caseDate || raw.案件日期 || '').trim(),
      reviewer,
      checker: String(raw.checker || raw.抽查人 || '').trim() || '抽查小幫手',
      leader,
      source: String(raw.source || raw.來源 || '抽查小幫手').trim(),
      spotKey: String(raw.spotKey || '').trim(),
      passed: raw.passed ?? raw.passCount ?? raw.passN ?? raw.pass_count ?? raw.passedCount ?? raw['通過數'] ?? raw.stats?.passed,
      total: raw.total ?? raw.totalItems ?? raw.itemCount ?? raw.totalN ?? raw.total_items ?? raw['總數'] ?? raw['檢查點總數'] ?? raw.stats?.total,
      items,
      overall,
      notify: null,
      workflowStatus: raw.workflowStatus,
      opinion: raw.opinion,
      opinionBy: raw.opinionBy,
      opinionAt: raw.opinionAt,
      remindCount: raw.remindCount,
      initialLineNotifiedAt: raw.initialLineNotifiedAt
    };
    wfDefaults(rec);
    if (overall === 'fail') {
      const prev = raw.notify && typeof raw.notify === 'object' ? raw.notify : {};
      rec.notify = {
        status: prev.status === 'sent' ? 'sent' : 'todo',
        targets: [
          { role: '該組小組長', name: leader || '（人力明細查無組長）' },
          { role: '案件本人（審件人）', name: reviewer }
        ],
        draft: notifyDraft(rec)
      };
    }
    return rec;
  }

  function notifyDraft(r) {
    const bad = (Array.isArray(r.items) ? r.items : []).filter((x) => x.result === 'fail');
    const lines = [
      `【自動化抽查未通過】${fmtTime(r.checkedAt)}`,
      `物件地址：${String(r.address || '').trim() || '（未填地址）'}`,
      `環節：${r.caseType}　審件人：${r.reviewer}　抽查人：${r.checker}`,
      `未通過 ${bad.length} 項：`,
      ...bad.map((x, i) => {
        const rule = stripCode(x.rule);
        return `${i + 1}. ${stripCode(x.content) || '（未填項目）'}：${stripCode(x.reason)}${rule ? `（依據：${rule}）` : ''}`;
      }),
      '請確認後補正，並回覆小組長處理結果。'
    ];
    return lines.join('\n');
  }

  const token = () => window.skyfunAuth?.getToken?.() || '';
  const rpc = (name, args) => window.skyfunAuth.rpc(name, args);

  /** 從資料庫補上通知對象姓名與草稿；舊格式（沒有 workflowStatus 等欄位）自動補預設值。
   *  通知草稿一律依紀錄重新產生（資料庫內的舊草稿可能含案號與內部代碼，不直接顯示）。 */
  function fromDb(r) {
    const rec = wfDefaults({ ...(r || {}), items: Array.isArray(r?.items) ? r.items : [] });
    if (rec.overall === 'fail') {
      const n = rec.notify || { status: 'todo' };
      rec.notify = {
        status: n.status === 'sent' ? 'sent' : 'todo',
        targets: [
          { role: '該組小組長', name: rec.leader || '（人力明細查無組長）' },
          { role: '案件本人（審件人）', name: rec.reviewer }
        ],
        draft: notifyDraft(rec)
      };
    } else rec.notify = null;
    return rec;
  }

  /** 後端 RPC 不存在（新版 SQL 尚未套用） */
  function rpcMissing(err) {
    const code = String(err?.code || err?.status || '');
    const msg = String(err?.message || err || '');
    return code === 'PGRST202' || code === '404' || code === '42883' || /could not find the function|schema cache|PGRST202|\b404\b|does not exist/i.test(msg);
  }

  function loadLocal() {
    return st.db || [];
  }

  async function loadDb(force) {
    if (st.dbLoading || (st.db && !force)) return;
    st.dbLoading = true;
    st.dbError = '';
    st.rerender?.();
    try {
      const end = todayYmd();
      const start = addDays(end, -RANGE_DAYS);
      const res = await rpc('admin_points_spot_log_list', { p_token: token(), p_start: start, p_end: end });
      if (!res?.ok) throw new Error(res?.error || '讀取失敗');
      if (res.me) st.dbMe = String(res.me);
      st.db = (res.records || []).map(fromDb);
    } catch (e) {
      st.dbError = String(e.message || e);
      if (!st.db) st.db = [];
    } finally {
      st.dbLoading = false;
      st.rerender?.();
    }
  }

  const toDbResult = (v) => normResult(v) || 'pending';

  function loadDemo() {
    if (!TEST_SITE || !st.showDemo || st.demo || st.demoLoading) return;
    st.demoLoading = true;
    fetch(DEMO_URL, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { records: [] }))
      .then((j) => {
        st.demo = (j.records || []).map((x) => {
          try {
            return { ...normalize(x, window.__spotAuditStaff), demo: true };
          } catch {
            return null;
          }
        }).filter(Boolean);
      })
      .catch(() => {
        st.demo = [];
      })
      .finally(() => {
        st.demoLoading = false;
        st.rerender?.();
      });
  }

  /** 抽查小幫手／匯入：先在畫面檢查格式，再寫入資料庫（同一 id 覆蓋） */
  async function ingest(input, opts) {
    let data = input;
    if (typeof data === 'string') data = JSON.parse(data);
    const list = Array.isArray(data) ? data : Array.isArray(data?.records) ? data.records : [data];
    const staff = opts?.staff || window.__spotAuditStaff || [];
    const ok = [];
    const errors = [];
    list.forEach((raw, i) => {
      try {
        const r = normalize(raw, staff);
        ok.push({
          id: r.id, checkedAt: r.checkedAt, caseNo: r.caseNo, address: r.address, caseType: r.caseType, caseDate: r.caseDate,
          reviewer: r.reviewer, checker: r.checker, leader: r.leader, source: r.source, spotKey: r.spotKey,
          test: raw.test === true,
          items: r.items.map((x) => ({ ...x, result: toDbResult(x.result) })),
          notify: r.notify ? { draft: r.notify.draft } : undefined
        });
      } catch (e) {
        errors.push(`第 ${i + 1} 筆：${e.message || e}`);
      }
    });
    let saved = 0;
    if (ok.length) {
      const res = await rpc('admin_points_spot_log_ingest', { p_token: token(), p_bot_key: null, p_records: ok });
      if (res?.error && !res.saved) throw new Error(res.error);
      saved = res?.saved || 0;
      (res?.errors || []).forEach((x) => errors.push(`資料庫：${x}`));
      await loadDb(true);
    }
    return { ok: errors.length === 0, saved, errors };
  }

  function poolRecords() {
    return [...loadLocal(), ...(st.demo || [])].sort((a, b) =>
      String(b.checkedAt || b.caseDate).localeCompare(String(a.checkedAt || a.caseDate))
    );
  }

  const stageIdx = (t) => {
    const i = CASE_TYPES.indexOf(t);
    return i < 0 ? 99 : i;
  };
  /** 檢查點所屬環節：優先用檢查點自己標的「環節」（合約預審紀錄裡會夾物審、房客的檢查點），沒有就用該筆紀錄的案件類別 */
  function itemStage(it, r) {
    const raw = String(it['環節'] || it.stage || '').trim();
    const t = NODE_TO_TYPE[raw] || raw;
    return CASE_TYPES.includes(t) ? t : r.caseType;
  }
  const itemReviewer = (it, r) => String(it['該環節審件人'] || it.reviewer || r.reviewer || '').trim();
  const uniq = (a) => [...new Set(a.filter(Boolean))];


  function asNum(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  }
  /** 單筆通過／總數：items 裡有 pass 就直接數（舊格式）；沒有 pass 就改看紀錄上的 passed／total 等欄位（新格式只寫不通過與待確認時）。 */
  function recCounts(r) {
    const items = Array.isArray(r.items) ? r.items : [];
    let pass = 0;
    let fail = 0;
    let pending = 0;
    items.forEach((it) => {
      const k = it.result === 'pass' || it.result === 'fail' || it.result === 'pending' ? it.result : normResult(it.result ?? it['結果']) || 'pending';
      if (k === 'pass') pass++;
      else if (k === 'fail') fail++;
      else pending++;
    });
    const stats = r.stats && typeof r.stats === 'object' ? r.stats : {};
    const declaredPass = asNum(
      r.passed ?? r.passCount ?? r.passN ?? r.pass_count ?? r.passedCount ?? r.passed_count ?? r['通過數'] ?? r['通過項'] ?? stats.passed ?? stats.passCount ?? stats.pass
    );
    const declaredTotal = asNum(
      r.total ?? r.totalItems ?? r.itemCount ?? r.totalN ?? r.total_items ?? r.item_total ?? r.itemTotal ?? r['總數'] ?? r['檢查點總數'] ?? r['檢查點數'] ?? stats.total ?? stats.totalItems ?? stats.count
    );
    if (pass === 0 && (declaredPass != null || declaredTotal != null)) {
      if (declaredPass != null && declaredTotal != null) {
        return { pass: declaredPass, fail, pending, total: Math.max(declaredTotal, declaredPass + fail + pending), from: 'fields' };
      }
      if (declaredTotal != null) {
        return { pass: Math.max(0, declaredTotal - fail - pending), fail, pending, total: declaredTotal, from: 'fields' };
      }
      return { pass: declaredPass, fail, pending, total: declaredPass + fail + pending, from: 'fields' };
    }
    return { pass, fail, pending, total: items.length, from: 'items' };
  }
  function visibleItems(r) {
    return (Array.isArray(r.items) ? r.items : []).filter((it) => {
      const k = it.result === 'pass' || it.result === 'fail' || it.result === 'pending' ? it.result : normResult(it.result ?? it['結果']) || 'pending';
      return k !== 'pass';
    });
  }

  /**
   * 同一個案號合成一列（只改顯示，每一筆原始紀錄與 ext_id 都不變）。
   * 同一環節若有多筆，只取最新一筆算整體／通過數／錯處；較舊的仍在展開明細裡。
   */
  function buildGroups(recs) {
    const by = new Map();
    recs.forEach((r) => {
      const k = r.caseNo || r.address || r.id;
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(r);
    });
    const out = [];
    by.forEach((list, caseNo) => {
      const sorted = list.slice().sort((a, b) => stageIdx(a.caseType) - stageIdx(b.caseType) || String(b.checkedAt || b.caseDate).localeCompare(String(a.checkedAt || a.caseDate)));
      const latestBy = new Map();
      sorted.forEach((r) => {
        if (!latestBy.has(r.caseType)) latestBy.set(r.caseType, r);
      });
      const stages = [...latestBy.values()];
      const times = list.map((r) => r.checkedAt || '').filter(Boolean).sort();
      const latestRec = list.slice().sort((a, b) => String(b.checkedAt || b.caseDate).localeCompare(String(a.checkedAt || a.caseDate)))[0];
      const fails = [];
      let pendingN = 0;
      let passN = 0;
      let totalN = 0;
      const rev = new Map();
      const addRev = (name, stage) => {
        if (!name) return;
        if (!rev.has(name)) rev.set(name, []);
        if (!rev.get(name).includes(stage)) rev.get(name).push(stage);
      };
      stages.forEach((r) => {
        addRev(r.reviewer, r.caseType);
        const c = recCounts(r);
        passN += c.pass;
        totalN += c.total;
        pendingN += c.pending;
        r.items.forEach((it) => {
          const k = it.result === 'pass' || it.result === 'fail' || it.result === 'pending' ? it.result : normResult(it.result ?? it['結果']) || 'pending';
          if (k === 'fail') {
            const stage = itemStage(it, r);
            const who = itemReviewer(it, r);
            fails.push({ stage, no: String(it.no || ''), content: String(it.content || ''), reason: String(it.reason || ''), reviewer: who });
          }
          if (it['該環節審件人']) addRev(String(it['該環節審件人']).trim(), r.caseType);
        });
      });
      out.push({
        key: groupKeyOf(caseNo),
        caseNo,
        records: sorted,
        stages,
        checkedAt: times.length ? times[times.length - 1] : '',
        caseDate: latestRec?.caseDate || '',
        address: (list.find((r) => r.address) || {}).address || '',
        types: stages.map((r) => r.caseType),
        overall: overallOf(stages.map((r) => ({ result: r.overall }))),
        fails,
        failStages: [...new Set(fails.map((f) => f.stage))].sort((a, b) => stageIdx(a) - stageIdx(b)),
        pendingN,
        passN,
        totalN,
        reviewers: [...rev.entries()].map(([name, st2]) => ({ name, stages: st2.slice().sort((a, b) => stageIdx(a) - stageIdx(b)) })),
        leaders: uniq(list.map((r) => r.leader)),
        checkers: uniq(list.map((r) => r.checker)),
        todo: list.filter((r) => r.notify?.status === 'todo').length,
        sent: list.filter((r) => r.notify?.status === 'sent').length,
        demo: list.every((r) => r.demo),
        test: list.some((r) => r.test),
        sources: uniq(list.map((r) => r.source)),
        wf: groupWf(stages),
        wfCounts: ['open', 'escalated', 'resolved', 'confirmed_error'].reduce((o, k) => ((o[k] = stages.filter((r) => r.overall !== 'pass' && normWf(r.workflowStatus) === k).length), o), {})
      });
    });
    return out.sort((a, b) => String(b.checkedAt || b.caseDate).localeCompare(String(a.checkedAt || a.caseDate)));
  }
  /** 列的識別鍵：用案號雜湊（DOM 屬性不出現案號原文） */
  function groupKeyOf(s) {
    let h = 5381;
    const str = String(s == null ? '' : s);
    for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return `g${h.toString(36)}${str.length.toString(36)}`;
  }
  /** 一案的處理狀態：只看各環節最新一筆中「不通過／待確認」的；有待處理→待處理，其次待管理員覆核、確認有錯、已處理；全通過＝null */
  function groupWf(stages) {
    const ks = stages.filter((r) => r.overall !== 'pass').map((r) => normWf(r.workflowStatus));
    if (!ks.length) return null;
    return ['open', 'escalated', 'confirmed_error', 'resolved'].find((k) => ks.includes(k)) || 'open';
  }
  const leaderOk = (g) => !st.leader || g.records.some((r) => r.leader === st.leader);

  function inDate(r) {
    const d = recYmd(r);
    if (st.dateMode === 'all') return true;
    if (st.dateMode === 'range') {
      const a = st.rangeStart || st.rangeEnd;
      const b = st.rangeEnd || st.rangeStart;
      if (!a) return true;
      const start = a <= b ? a : b;
      const end = a <= b ? b : a;
      return !!d && d >= start && d <= end;
    }
    return d === currentDay();
  }

  function allGroups() {
    return buildGroups(poolRecords().filter(inDate)).filter(leaderOk);
  }

  function dateCaption(n, m) {
    const cnt = `共 ${n} 案（${m} 筆環節紀錄）`;
    if (st.dateMode === 'all') return `目前顯示：近 ${RANGE_DAYS} 天全部　${cnt}`;
    if (st.dateMode === 'range') {
      const a = st.rangeStart || st.rangeEnd;
      const b = st.rangeEnd || st.rangeStart;
      if (!a) return `目前顯示：請選擇區間　${cnt}`;
      const start = a <= b ? a : b;
      const end = a <= b ? b : a;
      return `目前顯示：${labelYmd(start)} ～ ${labelYmd(end)}　${cnt}`;
    }
    return `目前顯示：${labelYmd(currentDay())}　${cnt}`;
  }

  function dailyRows() {
    const today = todayYmd();
    const days = [];
    for (let i = DAY_SPAN - 1; i >= 0; i--) days.push(addDays(today, -i));
    const by = {};
    days.forEach((d) => {
      by[d] = { day: d, total: 0, pass: 0, fail: 0, pending: 0, todo: 0 };
    });
    const perDay = {};
    poolRecords().forEach((r) => {
      const d = recYmd(r);
      if (!by[d]) return;
      (perDay[d] = perDay[d] || []).push(r);
    });
    Object.keys(perDay).forEach((d) => {
      const o = by[d];
      buildGroups(perDay[d])
        .filter(leaderOk)
        .forEach((g) => {
          o.total++;
          if (g.overall === 'pass') o.pass++;
          else if (g.overall === 'fail') o.fail++;
          else o.pending++;
          if (g.todo > 0) o.todo++;
        });
    });
    return days.map((d) => by[d]);
  }

  const badge = (o) => `<span class="sal-badge sal-badge--${o}">${o === 'pass' ? '✅ 通過' : o === 'fail' ? '❌ 不通過' : '⏳ 待確認'}</span>`;

  function dateBarHtml() {
    const today = todayYmd();
    const day = currentDay();
    const min = minYmd();
    const mode = st.dateMode;
    const btn = (key, label, extra) =>
      `<button type="button" class="apt-btn-lite${mode === key || extra ? ' is-sal-on' : ''}" data-sal-date-${key}>${label}</button>`;
    return `<div class="sal-date" lang="zh-Hant">
        <div class="sal-date-row">
          <span class="sal-date-label">日期（台北時間）</span>
          <button type="button" class="apt-btn-lite${mode === 'day' && day === today ? ' is-sal-on' : ''}" data-sal-date-today>今天</button>
          <button type="button" class="apt-btn-lite" data-sal-date-prev>前一天</button>
          <input type="date" class="sal-date-input" data-sal-date-day value="${esc(day)}" min="${min}" max="${today}" aria-label="選擇單日" />
          <button type="button" class="apt-btn-lite" data-sal-date-next${day >= today ? ' disabled' : ''}>後一天</button>
          ${btn('all', `全部（近${RANGE_DAYS}天）`)}
          <span class="sal-date-range">
            <span class="sal-date-label">區間</span>
            <input type="date" class="sal-date-input" data-sal-date-from value="${esc(st.rangeStart)}" min="${min}" max="${today}" aria-label="區間開始" />
            <span>～</span>
            <input type="date" class="sal-date-input" data-sal-date-to value="${esc(st.rangeEnd)}" min="${min}" max="${today}" aria-label="區間結束" />
          </span>
        </div>
      </div>`;
  }

  function dailyHtml() {
    const rows = dailyRows().slice().reverse();
    const today = todayYmd();
    const max = Math.max(1, ...rows.map((x) => x.total));
    const body = rows
      .map((o) => {
        const rate = o.total ? `${Math.round((o.pass / o.total) * 100)}%` : '—';
        const active = st.dateMode === 'day' && currentDay() === o.day;
        const start = st.rangeStart <= st.rangeEnd ? st.rangeStart : st.rangeEnd;
        const end = st.rangeStart <= st.rangeEnd ? st.rangeEnd : st.rangeStart;
        const inRange = st.dateMode === 'range' && st.rangeStart && st.rangeEnd && o.day >= start && o.day <= end;
        const wPass = o.total ? (o.pass / max) * 100 : 0;
        const wFail = o.total ? (o.fail / max) * 100 : 0;
        const wPend = o.total ? (o.pending / max) * 100 : 0;
        const mark = o.day === today ? '今天' : '';
        return `<tr class="sal-day-row${active ? ' is-active' : ''}${o.day === today ? ' is-today' : ''}${o.total ? '' : ' is-empty'}${inRange ? ' is-inrange' : ''}" data-sal-pick-day="${o.day}" tabindex="0">
            <td>${o.day.slice(5).replace('-', '/')}（${wdayOf(o.day)}）${mark ? `<span class="sal-day-today">${mark}</span>` : ''}</td>
            <td class="num">${o.total}</td>
            <td class="num">${o.pass}</td>
            <td class="num">${o.fail}</td>
            <td class="num">${o.pending}</td>
            <td class="num">${o.todo}</td>
            <td class="num">${rate}</td>
            <td class="sal-day-bar-td"><span class="sal-day-bar" aria-hidden="true"><i class="is-pass" style="width:${wPass}%"></i><i class="is-fail" style="width:${wFail}%"></i><i class="is-pending" style="width:${wPend}%"></i></span></td>
          </tr>`;
      })
      .join('');
    return `<div class="sal-daily">
        <div class="sal-daily-head">每日進度（近 ${DAY_SPAN} 天・台北時間）<small>點某一天可看當天列表；一個案號算一件，數字已套用小組長篩選</small></div>
        <div class="apt-table-wrap"><table class="apt-table sal-daily-table">
          <thead><tr><th>日期</th><th class="num">件數</th><th class="num">通過</th><th class="num">不通過</th><th class="num">待確認</th><th class="num">待通知</th><th class="num">通過率</th><th>進度</th></tr></thead>
          <tbody>${body}</tbody>
        </table></div>
      </div>`;
  }

  function itemKind(it) {
    return it.result === 'pass' || it.result === 'fail' || it.result === 'pending' ? it.result : normResult(it.result ?? it['結果']) || 'pending';
  }
  function recordDetailHtml(r) {
    const shown = visibleItems(r);
    const rows = shown.length
      ? `<ul class="sal-findings">${shown
          .map((x) => {
            const k = itemKind(x);
            const label = k === 'fail' ? '不通過' : '待確認';
            const mark = k === 'fail' ? '✕' : '!';
            const reason = stripCode(x.reason);
            const content = stripCode(x.content) || '（未填項目）';
            return `<li class="sal-finding sal-finding--${k}">
          <span class="sal-finding-mark" aria-label="${label}" title="${label}">${mark}</span>
          <span class="sal-finding-body"><span class="sal-finding-content">${esc(content)}</span>${reason ? `<span class="sal-finding-reason">${esc(reason)}</span>` : ''}</span>
        </li>`;
          })
          .join('')}</ul>`
      : `<p class="sal-dim sal-findings-empty">沒有不通過或待確認的檢查點</p>`;
    const n = r.notify;
    const notify = n
      ? `<div class="sal-notify" data-sal-draft="${esc(r.id)}">
          <div class="sal-notify-bar">
            <span class="sal-tag ${n.status === 'sent' ? 'is-sent' : 'is-todo'}">${n.status === 'sent' ? '已標示通知' : '待通知'}</span>
            <span class="sal-targets">待通知對象：${n.targets.map((t) => `<span class="sal-target">${esc(t.name)}<small>${esc(t.role)}</small></span>`).join('')}</span>
            <span class="sal-actions">
              <button type="button" class="apt-btn-lite" data-sal-copy="${esc(r.id)}">複製草稿</button>
              <button type="button" class="apt-btn-lite" data-sal-draft-toggle>展開</button>
              ${r.demo ? '' : `<button type="button" class="apt-btn-lite" data-sal-sent="${esc(r.id)}">${n.status === 'sent' ? '改回待通知' : '標示為已通知'}</button>`}
            </span>
          </div>
          <div class="sal-draft-wrap" hidden>
            <pre class="sal-draft">${esc(n.draft)}</pre>
          </div>
        </div>`
      : '';
    return `<div class="sal-detail">${rows}${notify}${wfHtml(r)}</div>`;
  }

  function currentMe() {
    return String(st.me || st.dbMe || '').trim();
  }
  const wfBadge = (k) => `<span class="sal-wf-badge is-${k}">${esc(WF[k] || WF.open)}</span>`;
  const byAt = (who, at) => [who ? esc(who) : '', at ? esc(fmtTime(at)) : ''].filter(Boolean).join(' · ');

  /** 展開明細每個環節的「處理狀態與意見」卡片 */
  function wfHtml(r) {
    const k = normWf(r.workflowStatus);
    const id = esc(r.id);
    const actionable = r.overall !== 'pass';
    let info = '';
    if (k === 'escalated') info = `轉交人：${byAt(r.escalatedBy, r.escalatedAt) || '—'}`;
    else if (k === 'resolved') info = `結案：${byAt(r.adminActionBy || r.resolvedBy, r.adminActionAt || r.resolvedAt) || '—'}${r.adminActionBy ? '（管理員覆核）' : ''}`;
    else if (k === 'confirmed_error') info = `覆核管理員：${byAt(r.adminActionBy, r.adminActionAt) || '—'}`;
    const targets = k === 'confirmed_error' && r.adminNotifiedTargets.length
      ? `<div class="sal-wf-targets">已通報：${r.adminNotifiedTargets
          .map((t) => `<span class="sal-target">${esc(t.name)}<small>${esc([t.role, t.office].filter(Boolean).join('・'))}${t.error ? `・${esc(t.error)}` : ''}</small></span>`)
          .join('')}</div>`
      : '';
    const line = [];
    if (r.initialLineNotifiedAt) line.push(`已即時 LINE 通知小組長（${esc(fmtTime(r.initialLineNotifiedAt))}）`);
    if (r.remindCount > 0) line.push(`已催辦 ${r.remindCount} 次${r.lastRemindedAt ? `（最近 ${esc(fmtTime(r.lastRemindedAt))}）` : ''}`);
    const draft = Object.prototype.hasOwnProperty.call(st.drafts, r.id) ? st.drafts[r.id] : r.opinion;
    const busy = st.busy === r.id ? ' disabled' : '';
    const btns = [`<button type="button" class="apt-btn-lite" data-sal-op="save" data-sal-id="${id}"${busy}>儲存意見</button>`];
    if (actionable && k === 'open') {
      btns.push(`<button type="button" class="apt-btn sal-op-resolve" data-sal-op="resolve" data-sal-id="${id}"${busy}>標示已處理</button>`);
      btns.push(`<button type="button" class="apt-btn-lite sal-op-escalate" data-sal-op="escalate" data-sal-id="${id}"${busy}>轉管理員</button>`);
    }
    const adminBtns = isAdminName(currentMe()) && actionable && (k === 'escalated' || k === 'open')
      ? `<div class="sal-wf-admin" data-sal-admin-ops="${id}"><span class="sal-wf-admin-label">管理員覆核</span>
          <button type="button" class="apt-btn sal-op-admin-ok" data-sal-op="admin_ok" data-sal-id="${id}"${busy}>確認無誤／結案</button>
          <button type="button" class="apt-btn sal-op-admin-err" data-sal-op="admin_err" data-sal-id="${id}"${busy}>確認有錯・通知處長與小組長</button>
        </div>`
      : '';
    return `<div class="sal-wf is-${k}" data-sal-wf="${id}">
        <div class="sal-wf-head"><b>處理狀態與意見</b>${actionable ? wfBadge(k) : '<span class="sal-wf-badge is-pass">通過・不需處理</span>'}${info ? `<small class="sal-wf-info">${info}</small>` : ''}</div>
        ${line.length ? `<div class="sal-wf-line">📣 ${line.join('；')}</div>` : ''}
        ${targets}
        <label class="sal-wf-label">意見（備註）
          <textarea class="sal-opinion-input" data-sal-opinion-input="${id}" rows="2" placeholder="例如：已請審件人補正權狀、已與房東確認…">${esc(draft)}</textarea>
        </label>
        ${r.opinionBy || r.opinionAt ? `<div class="sal-wf-by">最後填寫：${byAt(r.opinionBy, r.opinionAt)}</div>` : ''}
        <div class="sal-actions sal-wf-actions">${btns.join('')}</div>
        ${adminBtns}
      </div>`;
  }

  /** 處理流程說明（可收合） */
  function flowHtml() {
    const steps = [
      ['1', '抽查寫入', '抽查小幫手每抽一件寫入一筆紀錄'],
      ['2', '即時 LINE 通知小組長', '不通過當下，同批同組長合併一則'],
      ['3', '自動催辦', '隔天 12:00 提醒 → 再隔天起每天 09:30／13:30／18:30 催辦'],
      ['4', '小組長處理', '填寫意見 →「標示已處理」（結案停催）或「轉管理員」（通知簡為倢、邱奕棋、黃怡婷並停小組長催辦）'],
      ['5', '管理員覆核', '「確認無誤／結案」或「確認有錯・通知處長與小組長（LINE）」']
    ];
    const body = steps
      .map(([n, t, d], i) => `${i ? '<span class="sal-flow-arrow" aria-hidden="true">➜</span>' : ''}<div class="sal-flow-step" data-sal-flow-step="${n}"><span class="sal-flow-no">${n}</span><b>${esc(t)}</b><small>${esc(d)}</small></div>`)
      .join('');
    return `<details class="sal-flow" open><summary>處理流程說明</summary><div class="sal-flow-steps">${body}</div></details>`;
  }

  const clip = (t, n) => {
    const x = String(t || '').replace(/\s+/g, ' ').trim();
    return x.length > n ? `${x.slice(0, n)}…` : x;
  };
  const typesHtml = (g) => g.types.map((t) => `<span class="apt-spot-node sal-stage">${esc(t)}</span>`).join(' ');
  function errorsHtml(g) {
    const parts = g.fails.map((f) => {
      const content = stripCode(f.content) || '（未填項目）';
      return `<div class="sal-err" title="${esc(`${f.stage}｜${content}｜${f.reviewer}\n原因：${stripCode(f.reason)}`)}"><span class="sal-err-stage">${esc(f.stage)}</span>｜${esc(clip(content, 28))}｜${esc(f.reviewer) || '—'}</div>`;
    });
    if (g.pendingN) parts.push(`<div class="sal-pend">⏳ 待確認 ${g.pendingN} 項</div>`);
    return parts.length ? parts.join('') : '<span class="sal-dim">—</span>';
  }

  /** 一個案號展開：各環節明細（＝原本每一筆的內容），通知與標示已通知仍按各筆 ext_id */
  function groupDetailHtml(g) {
    const latestIds = new Set(g.stages.map((r) => r.id));
    const blocks = g.records
      .map((r) => {
        const c = recCounts(r);
        const revs = uniq([r.reviewer, ...r.items.map((x) => String(x['該環節審件人'] || '').trim())]);
        const meta = [
          r.address ? `地址 ${r.address}` : '',
          r.caseDate ? `案件日期 ${r.caseDate}` : '',
          r.leader ? `小組長 ${r.leader}` : '小組長 —',
          fmtTime(r.checkedAt) || '時間未記'
        ].filter(Boolean).join(' · ');
        return `<div class="sal-stage-block">
          <div class="sal-stage-head">
            <span class="apt-spot-node">${esc(r.caseType)}</span> ${badge(r.overall)}
            <span class="sal-stage-rev">審件人：<b>${esc(revs.join('、')) || '—'}</b></span>
            <span class="sal-stage-count">通過 ${c.pass} 項</span>
            <span class="sal-stage-meta">${esc(meta)}${latestIds.has(r.id) ? '' : ' · 較舊一筆，不計入整體'}</span>
          </div>
          ${recordDetailHtml(r)}
        </div>`;
      })
      .join('');
    return `<div class="sal-group-detail">${blocks}</div>`;
  }

  function importHtml() {
    if (!st.importOpen) return '';
    return `<div class="sal-import">
        <p class="sal-hint">貼上抽查小幫手產生的 JSON（一筆、陣列或 {"records":[…]}），或選擇 .json 檔。格式見 docs/spot-audit-log-api.md。<b>會寫進資料庫（自動化抽查紀錄表，與小組長抽查、良率分開）。測試資料請加 "test": true，之後可整批刪除。</b></p>
        <textarea id="sal-import-text" rows="7" placeholder='{"caseNo":"B115-01234","caseType":"物審","reviewer":"王小明","items":[{"no":"1","content":"權狀與謄本地址一致","result":"通過"}]}'></textarea>
        <div class="sal-actions">
          <button type="button" class="apt-btn" data-sal-import-go>匯入</button>
          <label class="apt-btn-lite sal-file">選擇 JSON 檔<input type="file" accept=".json,application/json" id="sal-import-file" hidden /></label>
          <button type="button" class="apt-btn-lite" data-sal-import-toggle>收起</button>
        </div>
      </div>`;
  }

  /** ctx: { me, staff } —— 自動化抽查整頁 */
  function page(ctx, rerender) {
    st.rerender = wrapRerender(rerender);
    ctx = ctx || {};
    st.me = String(ctx.me || '').trim();
    window.__spotAuditStaff = ctx.staff || [];
    loadDb();
    loadDemo();
    const pool = [...loadLocal(), ...(st.demo || [])];
    const leaders = [...new Set(pool.map((r) => r.leader).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    if (st.leader && !leaders.includes(st.leader)) st.leader = '';
    const leaderSel = `<label class="sal-leader">小組長 <select data-sal-leader>${['', ...leaders]
      .map((l) => `<option value="${esc(l)}"${l === st.leader ? ' selected' : ''}>${l ? esc(l) : '全部'}</option>`)
      .join('')}</select></label>`;
    const all = allGroups();
    const FILTERS = {
      all: () => true,
      fail: (g) => g.overall === 'fail',
      pending: (g) => g.overall === 'pending',
      todo: (g) => g.todo > 0,
      wf_open: (g) => g.wfCounts.open > 0,
      wf_escalated: (g) => g.wfCounts.escalated > 0
    };
    const list = all.filter(FILTERS[st.filter] || FILTERS.all);
    const cnt = (f) => all.filter(f).length;
    const tabs = [
      ['all', `全部 ${all.length}`],
      ['fail', `不通過 ${cnt(FILTERS.fail)}`],
      ['pending', `待確認 ${cnt(FILTERS.pending)}`],
      ['wf_open', `待處理 ${cnt(FILTERS.wf_open)}`],
      ['wf_escalated', `待管理員覆核 ${cnt(FILTERS.wf_escalated)}`],
      ['todo', `待通知 ${cnt(FILTERS.todo)}`]
    ]
      .map(([k, t]) => `<button type="button" class="apt-sub-tab${st.filter === k ? ' is-active' : ''}" data-sal-filter="${k}">${t}</button>`)
      .join('');
    const rows = list
      .map((g) => {
        const open = st.open === g.key;
        const srcText = g.demo ? '示範資料' : g.test ? `測試（可刪）· ${g.sources.join('、')}` : g.sources.join('、');
        const statusCell = g.wf
          ? ['open', 'escalated', 'confirmed_error', 'resolved']
              .filter((k) => g.wfCounts[k] > 0)
              .map((k) => `<span class="sal-wf-badge is-${k}">${esc(WF_SHORT[k])}${g.wfCounts[k] > 1 ? ` ${g.wfCounts[k]}` : ''}</span>`)
              .join(' ')
          : '<span class="sal-dim">—</span>';
        return `<tr class="sal-row${open ? ' is-open' : ''}" data-sal-open="${esc(g.key)}" tabindex="0">
            <td>${esc(fmtTime(g.checkedAt)) || `<span class="sal-dim">${esc(g.caseDate)}</span>`}</td>
            <td class="sal-addr"><b>${esc(g.address) || '<span class="sal-dim">（未填地址）</span>'}</b></td>
            <td class="sal-types">${g.failStages.length ? g.failStages.map((t) => `<span class="apt-spot-node sal-stage is-fail">${esc(t)}</span>`).join(' ') : '<span class="sal-dim">—</span>'}</td>
            <td>${esc(g.checkers.join('、')) || '—'}</td>
            <td class="num">${g.passN}／${g.totalN}</td>
            <td>${badge(g.overall)}</td>
            <td class="sal-errs">${errorsHtml(g)}</td>
            <td class="sal-wf-cell">${statusCell}</td>
            <td><span class="sal-src${g.demo || g.test ? ' is-demo' : ''}">${esc(srcText)}</span></td>
          </tr>${open ? `<tr class="sal-detail-row"><td colspan="9">${groupDetailHtml(g)}</td></tr>` : ''}`;
      })
      .join('');
    const empty =
      st.dateMode === 'day'
        ? `這一天（${labelYmd(currentDay())}）還沒有抽查紀錄`
        : st.dateMode === 'range'
          ? '這個區間還沒有抽查紀錄'
          : '還沒有抽查紀錄';
    return `<section class="sal" id="sal-root" data-sal-build="${BUILD}">
        <h4 class="apt-sec-title">自動化抽查<small>抽查小幫手每抽一件就留一筆：抽查時間、案件、每個檢查點與整體結果；與「小組長抽查」分開，不影響內部審件良率與點數</small></h4>
        ${TEST_SITE ? '<p class="sal-banner">🧪 測試版：紀錄讀寫資料庫的自動化抽查紀錄表（與小組長抽查、內部審件良率分開）。共享資料庫尚未套用新版 SQL 前，意見、標示已處理、轉管理員與管理員覆核只在畫面預覽，不寫入資料庫、不發 LINE。「示範資料」是假資料，只在畫面上顯示、不寫入資料庫。</p>' : ''}
        ${st.dbLoading ? '<p class="apt-sub-note">讀取抽查紀錄中…</p>' : ''}
        ${st.dbError ? `<p class="sal-msg is-err">抽查紀錄讀取失敗：${esc(st.dbError)}</p>` : ''}
        ${st.msg ? `<p class="sal-msg is-${st.msgTone}">${esc(st.msg)}</p>` : ''}
        ${flowHtml()}
        ${dateBarHtml()}
        ${dailyHtml()}
        <p class="sal-date-caption">${esc(dateCaption(all.length, all.reduce((n, g) => n + g.records.length, 0)))}</p>
        <div class="sal-bar"><div class="sal-bar-l"><div class="apt-sub-tabs">${tabs}</div>${leaderSel}</div>
          <div class="sal-bar-l">${TEST_SITE ? `<label class="sal-leader"><input type="checkbox" data-sal-demo${st.showDemo ? ' checked' : ''} /> 顯示示範資料</label>` : ''}<button type="button" class="apt-btn-lite" data-sal-reload>重新讀取</button><button type="button" class="apt-btn" data-sal-import-toggle>匯入 JSON（抽查小幫手）</button></div></div>
        ${importHtml()}
        <div class="apt-table-wrap"><table class="apt-table sal-table">
          <thead><tr><th>最新抽查時間</th><th>地址</th><th>錯誤節點</th><th>抽查人</th><th class="num">檢查點通過</th><th>整體</th><th>錯處（環節｜檢查點｜審件人）</th><th>處理狀態</th><th>來源</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="9" class="apt-empty">${empty}</td></tr>`}</tbody>
        </table></div>
        <p class="apt-sub-note">一件案子一列（以地址辨識），整體取各環節最嚴重的結果（任一環節不通過＝不通過；沒有不通過但有待確認＝待確認）；點任一列展開各環節檢查點明細、處理狀態與意見。小組長填寫意見後可「標示已處理」或「轉管理員」；管理員可「確認無誤／結案」或「確認有錯・通知處長與小組長」。列表與上方數字依所選日期、小組長一起篩選。</p>
      </section>`;
  }

  function find(id) {
    return [...loadLocal(), ...(st.demo || [])].find((r) => r.id === id) || null;
  }
  function flash(msg, tone) {
    st.msg = msg;
    st.msgTone = tone || 'ok';
    st.rerender?.();
  }


  function findGroup(key) {
    return allGroups().find((g) => g.key === key) || null;
  }
  function nearestScroller(el) {
    let p = el && el.parentElement;
    while (p && p !== document.body && p !== document.documentElement) {
      const s = getComputedStyle(p);
      if ((s.overflowY === 'auto' || s.overflowY === 'scroll' || s.overflow === 'auto' || s.overflow === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
      p = p.parentElement;
    }
    return null;
  }
  function keepRowInPlace(row, top) {
    if (!row || top == null) return;
    const delta = row.getBoundingClientRect().top - top;
    if (Math.abs(delta) <= 0.5) return;
    const sp = nearestScroller(row);
    if (sp) sp.scrollTop += delta;
    else window.scrollBy(0, delta);
  }
  function lockRowPosition(row, top, ms) {
    if (!row || top == null) return;
    const apply = () => keepRowInPlace(row, top);
    apply();
    const t0 = performance.now();
    const tick = () => {
      apply();
      if (performance.now() - t0 < (ms || 500)) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function withAnchorOff(fn) {
    const html = document.documentElement;
    const body = document.body;
    const prevH = html.style.overflowAnchor;
    const prevB = body ? body.style.overflowAnchor : '';
    html.style.overflowAnchor = 'none';
    if (body) body.style.overflowAnchor = 'none';
    try { return fn(); } finally {
      requestAnimationFrame(() => {
        html.style.overflowAnchor = prevH;
        if (body) body.style.overflowAnchor = prevB;
      });
    }
  }
  /** 在被點列後方插入／移除明細，不重繪整個列表，並在數百毫秒內持續補償捲動，避免 scroll anchoring 把列往上推 */
  function setOpenRow(row, key) {
    const top = row ? row.getBoundingClientRect().top : null;
    const root = document.getElementById('sal-root');
    if (row) {
      try { row.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    }
    withAnchorOff(() => {
      if (root) {
        root.querySelectorAll('.sal-row.is-open').forEach((r) => r.classList.remove('is-open'));
        root.querySelectorAll('tr.sal-detail-row').forEach((r) => r.remove());
      }
      st.open = key || '';
      if (st.open && row) {
        const g = findGroup(st.open);
        if (g) {
          const tr = document.createElement('tr');
          tr.className = 'sal-detail-row';
          const td = document.createElement('td');
          td.colSpan = 9;
          td.innerHTML = groupDetailHtml(g);
          tr.appendChild(td);
          row.classList.add('is-open');
          row.after(tr);
        }
      }
    });
    lockRowPosition(row, top, 600);
  }
  function wrapRerender(fn) {
    if (typeof fn !== 'function') return fn;
    return () => {
      const key = st.open;
      const row = key ? [...document.querySelectorAll('#sal-root [data-sal-open]')].find((r) => r.dataset.salOpen === key) : null;
      const top = row ? row.getBoundingClientRect().top : null;
      withAnchorOff(() => fn());
      const row2 = key ? [...document.querySelectorAll('#sal-root [data-sal-open]')].find((r) => r.dataset.salOpen === key) : null;
      lockRowPosition(row2, top, 600);
    };
  }

  document.addEventListener('mousedown', (e) => {
    const row = e.target?.closest?.('#sal-root [data-sal-open]');
    if (row && !e.target.closest('a,button,input,textarea,label')) {
      try { row.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    }
  }, true);

  document.addEventListener('click', (e) => {

    const t = e.target;
    if (!t.closest?.('#sal-root')) return;
    const f = t.closest('[data-sal-filter]');
    if (f) return (st.filter = f.dataset.salFilter), st.rerender?.();
    if (t.closest('[data-sal-import-toggle]')) return (st.importOpen = !st.importOpen), st.rerender?.();
    if (t.closest('[data-sal-reload]')) return loadDb(true);
    if (t.closest('[data-sal-date-today]')) return (st.dateMode = 'day'), (st.day = todayYmd()), st.rerender?.();
    if (t.closest('[data-sal-date-prev]')) return (st.dateMode = 'day'), (st.day = addDays(currentDay(), -1)), st.rerender?.();
    if (t.closest('[data-sal-date-next]')) {
      const next = addDays(currentDay(), 1);
      if (next > todayYmd()) return;
      st.dateMode = 'day';
      st.day = next;
      return st.rerender?.();
    }
    if (t.closest('[data-sal-date-all]')) return (st.dateMode = 'all'), st.rerender?.();
    const pick = t.closest('[data-sal-pick-day]');
    if (pick) return (st.dateMode = 'day'), (st.day = pick.dataset.salPickDay), st.rerender?.();
    if (t.closest('[data-sal-import-go]')) {
      const text = document.getElementById('sal-import-text')?.value || '';
      runImport(text);
      return;
    }
    const draftToggle = t.closest('[data-sal-draft-toggle]');
    if (draftToggle) {
      const box = draftToggle.closest('[data-sal-draft]');
      const wrap = box?.querySelector('.sal-draft-wrap');
      if (wrap) {
        const open = wrap.hasAttribute('hidden');
        if (open) wrap.removeAttribute('hidden');
        else wrap.setAttribute('hidden', '');
        draftToggle.textContent = open ? '收起' : '展開';
      }
      return;
    }
    const copy = t.closest('[data-sal-copy]');
    if (copy) {
      const r = find(copy.dataset.salCopy);
      if (r?.notify) navigator.clipboard?.writeText(r.notify.draft).then(() => flash('草稿已複製。', 'ok'), () => flash('複製失敗，請手動選取。', 'warn'));
      return;
    }
    const sent = t.closest('[data-sal-sent]');
    if (sent) {
      const r = loadLocal().find((x) => x.id === sent.dataset.salSent);
      if (r?.notify) {
        const want = r.notify.status !== 'sent';
        sent.disabled = true;
        rpc('admin_points_spot_log_mark', { p_token: token(), p_ext_id: r.id, p_sent: want })
          .then((res) => {
            if (!res?.ok) throw new Error(res?.error || '沒有權限或找不到這筆');
            r.notify.status = want ? 'sent' : 'todo';
            flash(want ? '已標示為已通知（系統沒有發出任何訊息）。' : '已改回待通知。', 'ok');
          })
          .catch((e) => flash(`標示失敗：${e.message || e}`, 'err'));
      }
      return;
    }
    const op = t.closest('[data-sal-op]');
    if (op) {
      if (op.disabled) return;
      runOp(op.dataset.salOp, op.dataset.salId);
      return;
    }
    const row = t.closest('[data-sal-open]');
    if (row && !t.closest('a,button,input,textarea,label')) {
      const key = row.dataset.salOpen;
      setOpenRow(row, st.open === key ? '' : key);
    }
  });
  document.addEventListener('input', (e) => {
    const ta = e.target?.closest?.('#sal-root [data-sal-opinion-input]');
    if (ta) st.drafts[ta.dataset.salOpinionInput] = ta.value;
  });

  const OPS = {
    save: { rpc: 'admin_points_spot_log_save_opinion', ok: '意見已儲存。' },
    resolve: { rpc: 'admin_points_spot_log_resolve', ok: '已標示已處理（結案），停止催辦。' },
    escalate: { rpc: 'admin_points_spot_log_escalate', ok: '已轉管理員覆核，已 LINE 通知簡為倢、邱奕棋、黃怡婷，小組長催辦已停止。', confirm: '確定轉管理員？會 LINE 通知簡為倢、邱奕棋、黃怡婷，並停止小組長催辦。' },
    admin_ok: { rpc: 'admin_points_spot_log_admin_decide', decision: 'ok', ok: '已確認無誤並結案。' },
    admin_err: { rpc: 'admin_points_spot_log_admin_decide', decision: 'error_notify', ok: '已確認有錯，已 LINE 通知處長與小組長。', confirm: '確定「確認有錯」？會 LINE 通知該營業處處長與小組長。' }
  };

  function opinionOf(id) {
    const ta = [...document.querySelectorAll('#sal-root [data-sal-opinion-input]')].find((x) => x.dataset.salOpinionInput === id);
    if (ta) return ta.value;
    if (Object.prototype.hasOwnProperty.call(st.drafts, id)) return st.drafts[id];
    return null;
  }

  /** 測試站預覽：照後端規則在記憶體更新，不寫資料庫、不發 LINE */
  function localApply(kind, r, opinion) {
    const me = currentMe() || '（測試預覽）';
    const now = new Date().toISOString();
    const setOp = (force) => {
      if (force || (opinion != null && String(opinion).trim() !== '')) {
        r.opinion = opinion == null ? '' : String(opinion);
        r.opinionBy = me;
        r.opinionAt = now;
      }
    };
    if (kind === 'save') return setOp(true);
    setOp(false);
    if (kind === 'resolve') Object.assign(r, { workflowStatus: 'resolved', resolvedBy: me, resolvedAt: now });
    else if (kind === 'escalate') Object.assign(r, { workflowStatus: 'escalated', escalatedBy: me, escalatedAt: now });
    else if (kind === 'admin_ok') Object.assign(r, { workflowStatus: 'resolved', adminActionBy: me, adminActionAt: now, resolvedBy: me, resolvedAt: now });
    else if (kind === 'admin_err')
      Object.assign(r, {
        workflowStatus: 'confirmed_error', adminActionBy: me, adminActionAt: now, resolvedBy: me, resolvedAt: now,
        adminNotifiedTargets: [
          { role: '處長', office: '', name: '（依行政人力明細表的營業處處長）', recipients: 0, error: '預覽未發送' },
          { role: '小組長', office: '', name: r.leader || '（人力明細查無組長）', recipients: 0, error: '預覽未發送' }
        ]
      });
    if ((kind === 'resolve' || kind === 'admin_err') && r.notify) r.notify.status = 'sent';
  }

  function applyServer(kind, r, res) {
    const pick = (k) => (res[k] !== undefined ? res[k] : r[k]);
    ['opinion', 'opinionBy', 'opinionAt', 'workflowStatus', 'resolvedBy', 'resolvedAt', 'escalatedBy', 'escalatedAt', 'adminActionBy', 'adminActionAt'].forEach((k) => (r[k] = pick(k)));
    if (Array.isArray(res.notifiedTargets)) r.adminNotifiedTargets = res.notifiedTargets;
    if ((kind === 'resolve' || kind === 'admin_err') && r.notify && r.overall === 'fail') r.notify.status = 'sent';
    wfDefaults(r);
  }

  /** 處理狀態操作：save／resolve／escalate／admin_ok／admin_err */
  async function runOp(kind, id, opts) {
    const def = OPS[kind];
    const r = find(id);
    if (!def || !r) return { ok: false, error: '找不到這筆' };
    if (def.decision && !isAdminName(currentMe())) {
      flash('只有管理員（簡為倢、邱奕棋、黃怡婷）可以執行覆核操作', 'err');
      return { ok: false, error: 'not admin' };
    }
    if (def.confirm && !opts?.skipConfirm && typeof window.confirm === 'function') {
      let yes = true;
      try { yes = window.confirm(def.confirm); } catch (_) { yes = true; }
      if (!yes) return { ok: false, error: 'cancelled' };
    }
    const typed = opts && 'opinion' in opts ? opts.opinion : opinionOf(id);
    const opinion = typed == null ? r.opinion : typed;
    const preview = () => {
      localApply(kind, r, opinion);
      delete st.drafts[id];
      flash(`${def.ok.replace(/，?已 LINE 通知[^，。]*/, '')} ${PREVIEW_MSG}`, 'warn');
      return { ok: true, preview: true };
    };
    if (r.demo) return preview();
    const args = { p_token: token(), p_ext_id: r.id };
    if (def.decision) args.p_decision = def.decision;
    args.p_opinion = kind === 'save' ? String(opinion ?? '') : opinion == null || String(opinion).trim() === '' ? null : String(opinion);
    if (typed != null) st.drafts[id] = String(typed);
    st.busy = id;
    st.rerender?.();
    try {
      const res = await rpc(def.rpc, args);
      if (!res?.ok) throw Object.assign(new Error(res?.error || '沒有權限或找不到這筆'), { fromServer: true });
      applyServer(kind, r, res);
      delete st.drafts[id];
      st.busy = '';
      flash(def.ok, 'ok');
      return { ok: true, res };
    } catch (e) {
      st.busy = '';
      if (TEST_SITE && !e.fromServer && rpcMissing(e)) return preview();
      flash(`操作失敗：${e.message || e}`, 'err');
      return { ok: false, error: String(e.message || e) };
    }
  }

  async function runImport(text) {
    try {
      flash('寫入中…', 'ok');
      const res = await ingest(text);
      flash(res.errors.length ? `寫入 ${res.saved} 筆，有 ${res.errors.length} 筆沒寫入：${res.errors.join('；')}` : `已寫入 ${res.saved} 筆抽查紀錄。`, res.errors.length ? 'warn' : 'ok');
      if (!res.errors.length) st.importOpen = false;
      st.rerender?.();
    } catch (err) {
      flash(`沒有寫入：${err.message || err}`, 'err');
    }
  }

  document.addEventListener('change', (e) => {
    if (e.target?.matches?.('[data-sal-demo]')) {
      st.showDemo = e.target.checked;
      if (!st.showDemo) st.demo = null;
      st.rerender?.();
      return;
    }
    if (e.target?.matches?.('[data-sal-leader]')) {
      st.leader = e.target.value;
      st.rerender?.();
      return;
    }
    if (e.target?.matches?.('[data-sal-date-day]')) {
      st.dateMode = 'day';
      st.day = e.target.value || todayYmd();
      st.rerender?.();
      return;
    }
    if (e.target?.matches?.('[data-sal-date-from]')) {
      st.rangeStart = e.target.value;
      if (!st.rangeEnd) st.rangeEnd = todayYmd();
      if (st.rangeStart) st.dateMode = 'range';
      st.rerender?.();
      return;
    }
    if (e.target?.matches?.('[data-sal-date-to]')) {
      st.rangeEnd = e.target.value;
      if (!st.rangeStart) st.rangeStart = st.rangeEnd || todayYmd();
      if (st.rangeEnd) st.dateMode = 'range';
      st.rerender?.();
      return;
    }
    if (e.target?.id !== 'sal-import-file') return;
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then(runImport);
  });

  window.SpotAuditLog = {
    BUILD,
    TEST_SITE,
    CASE_TYPES,
    ADMINS,
    WF,
    PREVIEW_MSG,
    TOOLBOX_URL,
    page,
    ingest,
    normalize,
    stripCode,
    isAdminName,
    fromDb,
    wfDefaults,
    notifyDraft,
    buildGroups,
    groupWf,
    groupKeyOf,
    rpcMissing,
    runOp,
    records: () => poolRecords(),
    reload: () => loadDb(true),
    showDemo: (on) => ((st.showDemo = !!on), on || (st.demo = null), st.rerender?.()),
    open: (id) => {
      // 可傳列鍵，或案號／地址（內部轉成列鍵）
      const g = id ? allGroups().find((x) => x.key === id || x.caseNo === id || x.address === id) : null;
      const key = g ? g.key : id || '';
      const match = key
        ? [...document.querySelectorAll('#sal-root [data-sal-open]')].find((r) => r.dataset.salOpen === key)
        : document.querySelector('#sal-root .sal-row.is-open');
      if (match) setOpenRow(match, key);
      else ((st.open = key), st.rerender?.());
    },
    setFilter: (f) => ((st.filter = f), st.rerender?.()),
    setDay: (ymd) => ((st.dateMode = 'day'), (st.day = ymd || todayYmd()), st.rerender?.()),
    setDateMode: (mode) => ((st.dateMode = mode === 'range' || mode === 'all' ? mode : 'day'), st.rerender?.()),
    setRange: (a, b) => ((st.dateMode = 'range'), (st.rangeStart = a), (st.rangeEnd = b), st.rerender?.())
  };
})();
