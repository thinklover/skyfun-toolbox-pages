/**
 * 行政點數表：審核時間紀錄 → 點數（純計算，瀏覽器與 node 共用）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AdminPointsCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const AUTO_ITEMS = [
    { key: 'obj', label: '物審', points: 1 },
    { key: 'tenant', label: '房客', points: 1 },
    { key: 'pre', label: '預審', points: 1 },
    { key: 'rev', label: '複審', points: 1, pointsText: '2點' },
    { key: 'p4', label: '四期產編', points: 1 },
    { key: 'p5', label: '五期產編', points: 2 },
    { key: 'repair', label: '修繕', points: 1 },
    { key: 'mterm', label: '代管解約', points: 1 },
    { key: 'term', label: '包租解約', points: 3 },
    { key: 'mrenew', label: '代管續約', points: 1 },
    { key: 'renew', label: '包租續約', points: 3 },
    { key: 'lvr', label: '實價登錄', points: 1 }
  ];
  /** 組長補登的人工計點項目（T-252：行政QA 已移除，不再計點） */
  const MANUAL_ITEMS = [
    { key: '案件意見修正', points: 1 },
    { key: '清冊意見修正', points: 1 },
    { key: '其他', points: 1, noteRequired: true }
  ];
  /** 行政自己填的公會意見，每筆 1 點；跟組長補登的同名項目合在同一欄 */
  const OPINION_ITEMS = [
    { kind: 'case', key: '案件意見修正', label: '案件意見修正' },
    { kind: 'roster', key: '清冊意見修正', label: '清冊意見修正' }
  ];
  /** 解約改由媒合管理自動抓取，舊的手填解約不再計點 */
  const RETIRED_MANUAL_ITEMS = new Set(['代管解約', '包租解約']);
  /** T-252：行政QA 從行政點數移除；舊的行政QA 紀錄保留在資料庫，但完全不計點（不併入人工計點） */
  const REMOVED_MANUAL_ITEMS = new Set(['行政QA']);
  /** 個人技能 8 節點；修繕只計點不列技能 */
  const SKILL_NODES = [
    { key: 'obj', label: '物審' },
    { key: 'tenant', label: '房客' },
    { key: 'pre', label: '預審' },
    { key: 'rev', label: '複審' },
    { key: 'p4', label: '四期產編' },
    { key: 'p5', label: '五期產編' },
    { key: 'term', label: '解約' },
    { key: 'lvr', label: '實價登錄' }
  ];
  /** 行政教育訓練五週課表；不是技能節點的項目（general）只有訓練、沒有實務件數 */
  const TRAINING_EXTRA = { guide: '執行要點', contract: '製作合約', weekly: '週報', repair: '補助審核', bonus: '媒合費獎金管理', hr: '人員到職與離職資料輸入', guild: '送公會資料準備', roster: '清冊' };
  const TRAINING_WEEKS = [
    ['guide', 'obj', 'tenant'],
    ['pre', 'rev', 'contract'],
    ['p4', 'p5', 'weekly'],
    ['term', 'repair'],
    ['bonus', 'hr', 'guild']
  ];
  /** 專案課程排在五週之後，每科各自 100 分，不併入訓練總分 */
  const TRAINING_PROJECTS = ['lvr', 'roster'];
  const trainingNode = (key, extra) => {
    const sk = SKILL_NODES.find((n) => n.key === key);
    const label = TRAINING_EXTRA[key] || sk?.label;
    return sk ? { ...sk, label: label || sk.label, ...extra } : { key, label, general: true, ...extra };
  };
  const TRAINING_NODES = [
    ...TRAINING_WEEKS.flatMap((keys, i) => keys.map((key) => trainingNode(key, { week: i + 1 }))),
    ...TRAINING_PROJECTS.map((key) => trainingNode(key, { project: true }))
  ];
  /** 有教學影片的課程（含僅影片、考題尚未上架者） */
  const VIDEO_COURSES = ['obj', 'tenant', 'pre', 'rev', 'p4', 'p5', 'lvr', 'weekly', 'repair', 'guild', 'hr', 'contract', 'term', 'bonus'];
  /** 已開放線上考試的課程；未列入者看完影片即可，考試步驟顯示準備中 */
  const EXAM_COURSES = ['obj', 'tenant', 'pre', 'rev', 'p4', 'p5', 'lvr', 'weekly', 'repair', 'guild', 'hr', 'contract', 'term', 'bonus'];
  /**
   * 已開放模擬系統實作的課程；空陣列＝教育訓練暫不計實作（畫面也不顯示模擬實作）。
   * 要恢復時改回 ['obj', 'tenant', 'pre']，並把 sim-practice.js 的 ENABLED 設回 true。
   */
  const PRACTICE_COURSES = [];
  /** 測試教學影片、題庫與實作用的帳號：人員名單固定列在非行政，不進人力明細與組織圖 */
  const TRAINING_TESTERS = ['簡為倢', '邱奕棋'];
  const isOnDuty = (s) => s.status === '在職' && !TRAINING_TESTERS.includes(s.name);

  /**
   * 教育訓練通過判定
   * 影片課程：看完影片＋考試滿分（實作有開放才加計）；執行要點：考試全部滿分；其他項目課程準備中
   * @param st { videoDone, videoPct, examPassed, examBest, practiceDone, guideRate }
   */
  function trainingState(key, st) {
    const s = st || {};
    if (key === 'guide') {
      const rate = s.guideRate == null ? null : Math.min(1, s.guideRate);
      const ok = rate != null && rate >= 1;
      return { ready: true, done: ok, progress: rate || 0, steps: [{ key: 'exam', label: '考試全部滿分', ok }] };
    }
    if (!VIDEO_COURSES.includes(key)) return { ready: false, done: false, progress: 0, steps: [] };
    const practiceReady = PRACTICE_COURSES.includes(key);
    const examReady = EXAM_COURSES.includes(key);
    const steps = [
      { key: 'video', label: '看完影片', ok: !!s.videoDone },
      { key: 'exam', label: '考試滿分', ok: !!s.examPassed, pending: !examReady },
      { key: 'practice', label: '實作', ok: practiceReady && !!s.practiceDone, pending: !practiceReady }
    ];
    // 考試／實作尚未開放（pending）不列入通過條件
    const scored = steps.filter((x) => !x.pending);
    const n = scored.filter((x) => x.ok).length;
    return { ready: true, done: scored.length > 0 && n === scored.length, progress: scored.length ? n / scored.length : 0, steps };
  }

  /**
   * 各項分數＝通過條件完成比例 ×100（執行要點依考試進度）；總分＝所有項目平均
   * @param stateOf (key) => trainingState(...)
   */
  function courseScores(stateOf) {
    const labelOf = new Map(TRAINING_NODES.map((n) => [n.key, n.label]));
    const nodeScore = (key) => Math.round((stateOf(key)?.progress || 0) * 100);
    const avg = (list) => (list.length ? list.reduce((s, c) => s + c.score, 0) / list.length : 0);
    const weeks = TRAINING_WEEKS.map((keys, i) => {
      const items = keys.map((key) => ({ key, label: labelOf.get(key), score: nodeScore(key) }));
      return { week: i + 1, items, score: avg(items) };
    });
    const all = weeks.flatMap((w) => w.items);
    const projects = TRAINING_PROJECTS.map((key) => ({ key, label: labelOf.get(key), score: nodeScore(key) }));
    return { weeks, general: all, generalScore: avg(all), projects };
  }
  const STAGE_1 = 250;
  const STAGE_2 = 350;
  const ITEM_POINTS = Object.fromEntries(AUTO_ITEMS.map((i) => [i.key, i.points]));
  /** 點數改制：自 from 日（審核日期）起改用新點數 */
  const POINT_CHANGES = { rev: [{ from: '2026-10-12', points: 2 }] };
  function itemPoints(item, date) {
    const hit = (POINT_CHANGES[item] || []).filter((c) => date >= c.from).pop();
    return hit ? hit.points : ITEM_POINTS[item];
  }
  /** 解約依合約類型分欄：包租、轉租→包租解約（3 點）；代管→代管解約（1 點） */
  const TERM_ITEM_OF = { 包租: 'term', 轉租: 'term', 代管: 'mterm' };
  /** 續約依委託形式分欄：包租、轉租→包租續約（3 點）；代管→代管續約（1 點） */
  const RENEW_ITEM_OF = { 包租: 'renew', 轉租: 'renew', 代管: 'mrenew' };
  /**
   * 月累計以表單為準的業績月（key：start|end）：各項件數仍是系統爬取，
   * 跟表單的差額記在 month.adjust（表單校正），只調月合計，不分配到每天。
   */
  const SHEET_TOTALS = {
    '2026-08-29|2026-09-28': {
      source: '09月行政每月行政進度',
      totals: {
        温巧萱: 517, 劉邦禹: 407, 簡旻鈺: 384, 鄭宇峻: 359, 林宥淇: 359, 方靖雯: 277, 何虹邑: 265, 詹佳芸: 258, 林盈家: 258,
        魏汕洝: 256, 郭沛琳: 255, 彭琪婷: 250, 高慈惠: 237, 吳羽涵: 227, 温馨: 209, 吳俐儀: 205, 陳怡伶: 174, 韋宓妤: 165,
        温思琳: 157, 吳若寧: 152, 賴曉嫻: 139, 劉婷昱: 121, 蔡宜秀: 111, 林怡軒: 104, 張庭筠: 87, 王思涵: 73, 韋安俞: 16,
        楊舒喬: 12, 呂佳融: 2, 劉芮蓁: 0,
        梁凌佳: 241, 池禹杉: 88, 彭心緣: 51, 賴加琳: 51, 邱郁庭: 0
      }
    }
  };

  function sheetTotals(start, end) {
    return SHEET_TOTALS[`${start}|${end}`] || null;
  }
  /** 房客首次放行（不含停用後再審的「人工審核 → 已生效」） */
  const TENANT_TO_EFFECTIVE = /^(財調中|未財調|已退件) → 已生效$/;
  /** 停用 → 已生效：合約另給產編點（prod_re）；物件／房客停用後重新送審不再計點 */
  const DISABLED_TO_EFFECTIVE = /^(系統停用|已停用|停用) → 已生效$/;
  const PERIOD_4 = new Set(['04', '41']);
  const PERIOD_5 = new Set(['05']);
  /** 審核時間紀錄變成系統停用／已停用／停用 → 合約之後重新審件可再認列（物件／房客不清鍵） */
  const TO_DISABLED = /→\s*(系統停用|已停用|停用)\s*$/;
  /** 合約駁回後重送／再放行：審核軌常只有「→ 已駁回」（物件／房客不清鍵） */
  const TO_REJECTED = /→\s*已駁回\s*$/;
  const GROUPS_BY_TYPE = {
    object: ['obj', 'obj_re'],
    tenant: ['tenant', 'tenant_re'],
    contract: ['pre', 'rev', 'lvr', 'prod', 'prod_re']
  };

  /** 合約編號：區碼英文＋數字＋英文後三碼，首碼 1 代管／3 包租，後兩碼期別（04 四期、41 增辦四期、05 五期） */
  function contractPeriod(no) {
    const m = String(no || '').match(/[A-Z]\d[A-Z](\d)(\d{2})/);
    if (!m) return null;
    return { kind: m[1], period: m[2] };
  }

  /** 回傳 { item, group } 或 { item: null }；group 用來去重（四期／五期產編同屬產編） */
  function classify(row) {
    const status = String(row.status || '').replace(/\s+/g, ' ').trim();
    if (row.type === 'object') {
      // 一般物審
      if (status === '送審中 → 已生效') return { item: 'obj', group: 'obj' };
      // 人工審核 → 已生效：一般人工審核放行，計點；與首次放行（obj）共用去重鍵，同案件同業績月合計只認列一次
      if (status === '人工審核 → 已生效') return { item: 'obj', group: 'obj_re' };
      // 停用後重新送審（停用 → 已生效）不再計點
      return { item: null };
    }
    if (row.type === 'tenant') {
      // 一般房客審
      if (TENANT_TO_EFFECTIVE.test(status)) return { item: 'tenant', group: 'tenant' };
      // 人工審核 → 已生效：一般人工審核放行，計點；與首次放行（tenant）共用去重鍵，同案件同業績月合計只認列一次
      if (status === '人工審核 → 已生效') return { item: 'tenant', group: 'tenant_re' };
      // 停用後重新送審（停用 → 已生效）不再計點
      return { item: null };
    }
    if (row.type !== 'contract') return { item: null };
    if (status === '預審中 → 預審通過') return { item: 'pre', group: 'pre' };
    if (status === '複審中 → 複審通過') return { item: 'rev', group: 'rev' };
    /* 2026-11：實登點只認合約實價登錄人員（lvrCreditsFromContracts／實登補點 v2），審核時間紀錄「已生效→已生效」不再給實登點 */
    if (status === '已生效 → 已生效') return { item: null };
    if (status === '待產編 → 已生效') {
      const code = contractPeriod(row.no);
      if (code && PERIOD_4.has(code.period)) return { item: 'p4', group: 'prod' };
      if (code && PERIOD_5.has(code.period)) return { item: 'p5', group: 'prod' };
      return { item: null, group: 'prod', unknownCode: true };
    }
    // 合約停用後再變已生效（若審核紀錄有此狀態）
    if (DISABLED_TO_EFFECTIVE.test(status)) {
      const code = contractPeriod(row.no);
      if (code && PERIOD_4.has(code.period)) return { item: 'p4', group: 'prod_re' };
      if (code && PERIOD_5.has(code.period)) return { item: 'p5', group: 'prod_re' };
      return { item: null, group: 'prod_re', unknownCode: true };
    }
    return { item: null };
  }

  /**
   * 同案件判斷鍵：系統 id；合約另加「編號＋地址」與完整編號。
   * 退件重送時系統會開新 id；產編前編號只有前綴（如 L2M105），需搭配地址才能分辨。
   * 合約停用／駁回後重新審件：停用當下會清掉這些鍵，之後再審可再認列（物件／房客不清鍵）。
   * 物件 obj／obj_re 共用同一組鍵、房客 tenant／tenant_re 共用同一組鍵：
   * 同案件不論首次放行或人工審核放行，同業績月合計只認列第一次。
   */
  const CASE_KEY_GROUP = { obj_re: 'obj', tenant_re: 'tenant' };
  function caseKeys(row, group) {
    group = CASE_KEY_GROUP[group] || group;
    const keys = [`${row.type}|id:${row.targetId}|${group}`];
    if (row.type === 'contract') {
      const no = String(row.no || '').replace(/\s+/g, '');
      const addr = String(row.name || '').replace(/\s+/g, '');
      if (no && addr) keys.push(`contract|no:${no}|addr:${addr}|${group}`);
      if (/[A-Z]\d[A-Z]\d{8,}/.test(no)) keys.push(`contract|no:${no}|${group}`);
    }
    return keys;
  }

  /**
   * 合約該筆若為「變成停用」或「已駁回」，回傳要從去重集合清掉的鍵（讓後續重新審件可再計點）。
   * 物件／房客：停用後重新送審不再另計點，停用或駁回一律不清鍵（回傳 []）。
   */
  function disableResetKeys(row) {
    if (row.type === 'object' || row.type === 'tenant') return [];
    const status = String(row.status || '').replace(/\s+/g, ' ').trim();
    if (!TO_DISABLED.test(status) && !TO_REJECTED.test(status)) return [];
    const groups = GROUPS_BY_TYPE[row.type] || [];
    const keys = [];
    for (const g of groups) keys.push(...caseKeys(row, g));
    return keys;
  }

  function rowsFromPayload(payload) {
    const fields = payload?.fields || [];
    return (payload?.rows || []).map((arr) => {
      const r = {};
      fields.forEach((f, i) => {
        r[f] = arr[i];
      });
      if (!r.date) r.date = String(r.time || '').slice(0, 10).replace(/\//g, '-');
      return r;
    });
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  function isoDate(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** 業績月：上月 29 日～本月 28 日（month 為 1～12） */
  function perfMonthRange(year, month) {
    const start = new Date(year, month - 2, 29);
    const end = new Date(year, month - 1, 28);
    return { year, month, start: isoDate(start), end: isoDate(end) };
  }

  /** 點數制度自 115 年 9 月業績月起算，之前的月份不顯示也不計入全年 */
  const FIRST_PERF_MONTH = { year: 2026, month: 9 };

  function beforeFirstPerf(year, month) {
    return year * 12 + month < FIRST_PERF_MONTH.year * 12 + FIRST_PERF_MONTH.month;
  }

  function perfMonthOf(date) {
    const d = date instanceof Date ? date : new Date(date);
    let y = d.getFullYear();
    let m = d.getMonth() + 1;
    if (d.getDate() >= 29) {
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return { year: y, month: m };
  }

  function stageOf(total) {
    if (total >= STAGE_2) return 2;
    if (total >= STAGE_1) return 1;
    return 0;
  }

  function emptyTally() {
    const t = { auto: 0, qa: 0, manual: 0, adjust: 0, total: 0, counts: {}, manualCounts: {}, manualPoints: {} };
    for (const i of AUTO_ITEMS) t.counts[i.key] = 0;
    for (const i of MANUAL_ITEMS) {
      t.manualCounts[i.key] = 0;
      t.manualPoints[i.key] = 0;
    }
    return t;
  }

  /** t.manual 含意見修正；「人工計點」欄只算其餘的手動點數 */
  function opinionPoints(t) {
    return OPINION_ITEMS.reduce((s, i) => s + (t.manualPoints?.[i.key] || 0), 0);
  }

  function otherManual(t) {
    return (t.manual || 0) - opinionPoints(t);
  }

  function opinionManual(list) {
    const item = Object.fromEntries(OPINION_ITEMS.map((i) => [i.kind, i.key]));
    return (list || [])
      .filter((o) => item[o.kind] && o.name && o.date && !o.noPoints)
      .map((o) => ({ date: o.date, name: o.name, item: item[o.kind], qty: 1, points: 1 }));
  }

  function finish(t) {
    t.total = t.auto + t.manual;
    return t;
  }

  /** 不列入任何統計的人：人力明細營業處為「駐府人員」（人力明細本身保留，後台仍可維護） */
  const EXCLUDED_OFFICES = ['駐府人員'];

  function isExcludedStaff(s) {
    return EXCLUDED_OFFICES.includes(String(s?.office || '').trim());
  }

  function excludedNames(staff, extra) {
    return new Set([...(extra || []), ...(staff || []).filter(isExcludedStaff).map((s) => s.name)]);
  }

  /** admin_points_view 回傳值拿掉不列入統計的人；excluded 留著給審核紀錄過濾 */
  function stripExcluded(sb) {
    if (!sb) return sb;
    const names = excludedNames(sb.staff, sb.excluded);
    const out = { ...sb, excluded: [...names] };
    if (!names.size) return out;
    out.staff = (sb.staff || []).filter((s) => !names.has(s.name));
    for (const k of ['incidents', 'checks', 'manual', 'opinions', 'training']) {
      if (Array.isArray(sb[k])) out[k] = sb[k].filter((x) => !names.has(x.name));
    }
    return out;
  }

  /** 審核紀錄、補助審核、解約：拿掉不列入統計的人（依 auditor） */
  function dropExcludedRows(rows, excluded) {
    const names = excluded instanceof Set ? excluded : new Set(excluded || []);
    return names.size ? (rows || []).filter((r) => !names.has(r.auditor)) : rows || [];
  }

  /**
   * 把 GET /admin-points/disable-credits 回應轉成 computePoints 用的認點參數。
   * @param payload Worker 回傳（fields／rows／suppressIds）
   * @param excluded 不列入統計的姓名（Set 或陣列）
   */
  function disableCreditOpts(payload, excluded) {
    return {
      disableCredits: dropExcludedRows(rowsFromPayload(payload), excluded),
      disableSuppressIds: Array.isArray(payload?.suppressIds) ? payload.suppressIds : []
    };
  }

  /**
   * 標準月點數計算（含同租期停用後重新審核 +1）。
   * disableCredits／disableSuppressIds 請用 disableCreditOpts() 從 /admin-points/disable-credits 帶入；
   * 沒帶就當 0 件，月報／前台會差一截。
   * @param auditRows  rowsFromPayload 結果
   * @param opts 同 compute，另含 disableCredits、disableSuppressIds
   */
  function computePoints(auditRows, opts) {
    const o = opts || {};
    return compute(auditRows, {
      start: o.start,
      end: o.end,
      staff: o.staff || [],
      exclude: o.exclude,
      manual: o.manual || [],
      opinions: o.opinions || [],
      expenses: o.expenses || [],
      terminations: o.terminations || [],
      renewals: o.renewals || [],
      disableCredits: o.disableCredits || [],
      disableSuppressIds: Array.isArray(o.disableSuppressIds) ? o.disableSuppressIds : [],
      lvrBackfill: o.lvrBackfill || []
    });
  }

  /**
   * 把 GET /admin-points/lvr-backfill 的 credits 轉成 compute 用列。
   * 每筆：合約 id、登錄人、登錄時間（月份依登錄日）。
   */
  function lvrBackfillRows(payload) {
    const credits = Array.isArray(payload?.credits) ? payload.credits : Array.isArray(payload) ? payload : [];
    return credits
      .map((c) => {
        const id = String(c.id ?? c.targetId ?? '').trim();
        const auditor = String(c.editor || c.auditor || '').trim();
        const time = String(c.editTime || c.time || '').trim();
        const date = String(time).slice(0, 10).replace(/\//g, '-');
        const west = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const roc = String(time).match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/);
        let iso = west ? date : '';
        if (!iso && roc) {
          iso = `${Number(roc[1]) + 1911}-${String(roc[2]).padStart(2, '0')}-${String(roc[3]).padStart(2, '0')}`;
        }
        if (!id || !auditor || !iso) return null;
        return {
          id,
          targetId: id,
          no: String(c.matchNo || c.no || ''),
          name: String(c.address || c.name || ''),
          auditor,
          time,
          date: iso,
          type: 'contract',
          status: '實登補點（合約頁儲存）',
          action: '實登',
          /** 存實登把待產編變成已生效時，Worker 會標 true，一併補產編點 */
          prodFromLvr: !!(c.prodFromLvr || c.alsoProd)
        };
      })
      .filter(Boolean);
  }

  /**
   * 實價登錄認點（新邏輯，2026-11）：資料來源為媒合管理 SearchContracts
   * （minApplyStatus:5、realPriceRegistered:"Y"、起租日業績月前後 3 個月、依實登日新到舊）。
   * 條件全部符合才認點，每件固定 1 點、同一合約 id 只算一次、記在實登人員名下：
   * 1) 實登人員有值 2) 實登日有值 3) realPriceRegistered 為真（已實價登錄）
   * 4) 剩餘天數「已完成」（系統前端：realPriceRegistered 為真即已完成）
   * 5) 實登日落在業績月 start～end
   * 6) 2026-11-28 起「實登完就算」：不再要求合約已生效，複審中／複審通過／待產編／已生效／解約中等都認點；
   *    只排除無效合約（LVR_VOID_STATUS：已停用、作廢、取消、已刪除）。合約 id 不變，狀態再變（待產編→已生效）不會重複算；
   *    之後若變成已停用，下次重算該點會自動消失。產編點仍照審核紀錄「待產編→已生效」另算，與實登點互不影響。
   * 7) 同地址的包租＋轉租兩張合約只算 1 點，給轉租那張的實登人（2026-11-25）
   * 回傳格式與 lvrBackfillRows 相同，可直接丟進 compute 的 lvrBackfill。
   */
  /** 無效合約不認實登點（其餘狀態一律認；媒合管理查詢已限 minApplyStatus 5） */
  const LVR_VOID_STATUS = /已停用|作廢|取消|已刪除/;
  function lvrCreditsFromContracts(contracts, range, opts) {
    const list = Array.isArray(contracts?.data) ? contracts.data : Array.isArray(contracts) ? contracts : [];
    const start = String(range?.start || '');
    const end = String(range?.end || '');
    const toIso = (v) => {
      const t = String(v || '').trim();
      const west = t.slice(0, 10).replace(/\//g, '-').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
      if (west) return `${west[1]}-${west[2].padStart(2, '0')}-${west[3].padStart(2, '0')}`;
      const roc = t.match(/^(\d{2,3})\/(\d{1,2})\/(\d{1,2})/);
      if (roc) return `${Number(roc[1]) + 1911}-${roc[2].padStart(2, '0')}-${roc[3].padStart(2, '0')}`;
      return '';
    };
    const seen = new Set();
    const out = [];
    for (const c of list) {
      if (!c || typeof c !== 'object') continue;
      const id = String(c.id ?? '').trim();
      const auditor = String(c.realPriceRegistrationUserName || c.RealPriceRegistrationUserName || '').trim();
      const time = String(c.realPriceRegistrationDate || c.RealPriceRegistrationDate || '').trim();
      const iso = toIso(time);
      const registered = c.realPriceRegistered === true || c.realPriceRegistered === 'Y' || c.realPriceRegistered === 'true';
      const status = String(c.applyStatus || c.displayStatus || c.applyStatusText || '').trim();
      if (!id || seen.has(id)) continue;
      if (!auditor || !iso || !registered) continue;
      if (LVR_VOID_STATUS.test(status)) continue;
      if ((start && iso < start) || (end && iso > end)) continue;
      seen.add(id);
      out.push({
        id,
        targetId: id,
        no: String(c.matchNo || ''),
        name: String(c.rentAddress || c.address || ''),
        auditor,
        time,
        date: iso,
        type: 'contract',
        status: '實登認點（媒合管理已實價登錄）',
        action: '實登',
        prodFromLvr: false,
        contratType: String(c.contratType || c.contractType || '').trim()
      });
    }
    /* 2026-11-25：同地址的包租＋轉租兩張合約算 1 點，點數給轉租那張的實登人（包租那張不認點）；與 Worker lvrV2Credits 同規則 */
    const addrKey = (a) => String(a || '').normalize('NFKC').replace(/\s+/g, '').replace(/臺/g, '台');
    const zhuanzu = new Map();
    for (const r of out) {
      if (r.contratType !== '轉租') continue;
      const k = addrKey(r.name);
      if (k && !zhuanzu.has(k)) zhuanzu.set(k, r);
    }
    for (let i = out.length - 1; i >= 0; i--) {
      const r = out[i];
      if (r.contratType !== '包租') continue;
      const pair = zhuanzu.get(addrKey(r.name));
      if (!pair) continue;
      pair.pairedBaozu = { id: r.id, no: r.no, auditor: r.auditor };
      pair.status = `實登認點（包租＋轉租同地址算 1 點；包租 ${r.no || r.id}${r.auditor && r.auditor !== pair.auditor ? `／${r.auditor} 實登` : ''}）`;
      out.splice(i, 1);
    }
    return out;
  }

  /** 舊實登補點結果裡「存實登順便產編」的合約 → 只補產編點的列（不給實登點） */
  function lvrProdOnlyRows(legacyPayload) {
    return lvrBackfillRows(legacyPayload)
      .filter((r) => r.prodFromLvr)
      .map((r) => ({ ...r, prodOnly: true, status: '待產編 → 已生效（存實登）' }));
  }

  /**
   * v2 該月是否已有實登人員結果（原樣搬自 js/admin-points.js 的 lvrFromRegistrarOf）。
   * @param payload /admin-points/lvr-credits-v2 回應（或 Worker 讀 KV `lvr-credits-v2:YYYY-MM` 的同形狀物件）
   */
  function lvrFromRegistrarOf(payload) {
    return !!(payload && Number(payload.version) === 2 && !payload.empty && Array.isArray(payload.contracts));
  }

  /**
   * 實登點只用 v2（合約實登人員＋實登完就算，僅排除已停用等無效合約）；v2 尚未跑的月份實登點為 0。
   * 舊補點（payload.legacy）只保留「存實登順便產編」的產編點（prodOnly，不給實登點）。
   * 原樣搬自 js/admin-points.js 的 lvrRowsOf。
   * @param payload { ...lvr-credits-v2 回應, legacy: 舊補點回應或 null }
   */
  function lvrRowsFromPayload(payload) {
    const range = payload?.start && payload?.end ? { start: payload.start, end: payload.end } : null;
    const v2 = lvrFromRegistrarOf(payload) ? lvrCreditsFromContracts(payload.contracts || [], range) : [];
    const prodOnly = payload?.legacy ? lvrProdOnlyRows(payload.legacy) : [];
    return v2.concat(prodOnly);
  }

  /* ==== T259-RENEWAL-EARLY BEGIN（此區塊原樣複製到 Worker bundle；只用區塊內的函式，不依賴區塊外任何名稱） ==== */
  /**
   * T-259 續約提前認列（代管／包租續約）：新合約在審核紀錄變成「已生效」的時間＝認列日。
   * 規則：續約原租約迄日 leaseEnd 的業績月 L；在 L-2、L-1、L 三個業績月的審核紀錄（type=contract、
   * 地址正規化後相同、targetId≠續約 id、狀態變更後為「已生效」）找最早生效時間 → 認列在該業績月 E。
   * 只有 E ≥ START（2026-12 業績月）才搬；更早生效、找不到生效時間 → 維持原 leaseEnd。
   * 一致性（同一件只算一次，與查看哪個月無關）：
   *   - 每筆續約只看自己的視窗 [L-2, L]，選最早；之後才出現的紀錄只會更晚，不會改變「是否落在某月」。
   *   - 「已生效 → 已生效」（已生效後再編輯）只在該合約沒有其他進入已生效紀錄時才當生效時間，且只接受落在 L 當月：
   *     L 以前的「已生效→已生效」之後可能才出現真正的「待產編→已生效」而改判，提早認列會造成重複，因此不據以提前。
   *   - 需要的審核月份讀不到（unknown）→ 該筆本次不計並回報，絕不退回依 leaseEnd 計（避免與前月重複）。
   */
  const RenewalEarly = (function () {
    const START = { year: 2026, month: 12 };
    const SPAN = 2;
    const EFFECTIVE = '已生效';
    const p2 = (n) => String(n).padStart(2, '0');
    const idxOf = (year, month) => Number(year) * 12 + (Number(month) - 1);
    const START_IDX = idxOf(START.year, START.month);
    function monthOfIdx(idx) {
      const year = Math.floor(idx / 12);
      const month = (idx % 12) + 1;
      const s = new Date(Date.UTC(year, month - 2, 29));
      const e = new Date(Date.UTC(year, month - 1, 28));
      const iso = (d) => `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
      return { year, month, start: iso(s), end: iso(e), key: `${year}-${p2(month)}` };
    }
    /** 'YYYY-MM-DD'／'YYYY/MM/DD ...' → 'YYYY-MM-DD'；不認得 → '' */
    function isoOf(v) {
      const m = String(v || '').trim().match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
      return m ? `${m[1]}-${p2(m[2])}-${p2(m[3])}` : '';
    }
    /** 比較用時間鍵 'YYYY-MM-DD HH:mm:ss' */
    function timeKey(v) {
      const s = String(v || '').trim();
      const d = isoOf(s);
      if (!d) return '';
      const t = s.match(/[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
      return `${d} ${t ? `${p2(t[1])}:${p2(t[2])}:${p2(t[3] || 0)}` : '00:00:00'}`;
    }
    /** 日期所屬業績月（29 日起算下個月） */
    function perfIdxOfDate(v) {
      const d = isoOf(v);
      if (!d) return null;
      const [y, m, day] = d.split('-').map(Number);
      return idxOf(y, m) + (day >= 29 ? 1 : 0);
    }
    function addrKey(a) {
      return String(a || '').normalize('NFKC').replace(/\s+/g, '').replace(/臺/g, '台');
    }
    function stateParts(status) {
      const s = String(status || '').replace(/\s+/g, ' ').trim();
      const i = s.lastIndexOf('→');
      if (i < 0) return { before: '', after: s };
      return { before: s.slice(0, i).trim(), after: s.slice(i + 1).trim() };
    }
    /** 狀態變更後為已生效：'x → 已生效' 或單純 '已生效'；weak＝'已生效 → 已生效' */
    function effectiveKind(status) {
      const p = stateParts(status);
      if (p.after !== EFFECTIVE) return null;
      return p.before === EFFECTIVE ? 'weak' : 'real';
    }
    function payloadOk(p) {
      return !!(p && typeof p === 'object' && !p.missing && !p.error && p.ok !== false && Array.isArray(p.rows));
    }
    function payloadRows(p) {
      const fields = (p && p.fields) || [];
      return ((p && p.rows) || []).map((arr) => {
        if (!Array.isArray(arr)) return { ...arr };
        const r = {};
        fields.forEach((f, i) => {
          r[f] = arr[i];
        });
        return r;
      });
    }
    function applies(year, month) {
      return idxOf(year, month) >= START_IDX;
    }
    /** 查看業績月 M 需要的額外資料：續約 M+1、M+2；審核紀錄 M-2、M-1（M 本身由原流程讀） */
    function plan(year, month) {
      const M = idxOf(year, month);
      const ok = M >= START_IDX;
      const renewMonths = [];
      const auditMonths = [];
      if (ok) {
        for (let k = 1; k <= SPAN; k++) renewMonths.push(monthOfIdx(M + k));
        for (let k = SPAN; k >= 1; k--) auditMonths.push(monthOfIdx(M - k));
      }
      return { applies: ok, month: monthOfIdx(M), renewMonths, auditMonths };
    }
    /** 續約列（去重、限 leaseEnd 業績月 ∈ [M, M+2]） */
    function collectRenewals(M, renew, renewExtra) {
      const list = [{ idx: M, payload: renew }].concat(
        (renewExtra || []).map((x) => ({ idx: idxOf(x.year, x.month), payload: x.payload }))
      );
      const missing = [];
      const rows = [];
      for (const x of list) {
        if (!payloadOk(x.payload)) {
          if (x.idx !== M) missing.push(monthOfIdx(x.idx).key);
          continue;
        }
        for (const r of payloadRows(x.payload)) {
          const L = perfIdxOfDate(r.date || r.leaseEnd);
          if (L == null || L < M || L > M + SPAN) continue;
          rows.push({ r, L });
        }
      }
      rows.sort((a, b) => {
        const da = isoOf(a.r.date || a.r.leaseEnd);
        const db = isoOf(b.r.date || b.r.leaseEnd);
        if (da !== db) return da < db ? -1 : 1;
        return String(a.r.id ?? '').localeCompare(String(b.r.id ?? ''));
      });
      const seen = new Set();
      const out = [];
      for (const x of rows) {
        const id = String(x.r.id ?? '').trim();
        if (id) {
          if (seen.has(id)) continue;
          seen.add(id);
        }
        out.push(x);
      }
      return { rows: out, missing: [...new Set(missing)] };
    }
    /**
     * 判斷所需（M 以前）的審核業績月：每筆續約 [L-2, min(L, M)]，不含 M。
     * 早於 START 的月份只在「可能提前到 START 以後、L 以前」時才影響結果（L-1 ≥ START），否則不用讀。
     */
    function neededAuditMonths(input) {
      const o = input || {};
      const M = idxOf(o.range.year, o.range.month);
      if (M < START_IDX) return [];
      const { rows } = collectRenewals(M, o.renew, o.renewExtra);
      const need = new Set();
      for (const { L } of rows) {
        for (let i = L - SPAN; i <= Math.min(L, M); i++) {
          if (i < M && (i >= START_IDX || L - 1 >= START_IDX)) need.add(i);
        }
      }
      return [...need].sort((a, b) => a - b).map(monthOfIdx);
    }
    /** 審核紀錄中「合約進入已生效」的精簡列（也用來產生 Worker 快照 admin-points:renewal-audit1） */
    function effectiveRows(payload) {
      const out = [];
      for (const r of payloadRows(payload)) {
        if (r.type != null && String(r.type) !== 'contract') continue;
        const kind = effectiveKind(r.status);
        if (!kind) continue;
        const tk = timeKey(r.time);
        const targetId = String(r.targetId ?? '').trim();
        if (!tk || !targetId) continue;
        out.push({ type: 'contract', targetId, no: String(r.no || ''), name: String(r.name || ''), status: String(r.status || '').replace(/\s+/g, ' ').trim(), time: String(r.time || '') });
      }
      return out;
    }
    const SNAP_FIELDS = ['type', 'targetId', 'no', 'name', 'status', 'time'];
    /** 審核紀錄 payload → 精簡快照（只含合約生效紀錄；不含審核人等其他欄位） */
    function snapshotOf(payload, meta) {
      const rows = effectiveRows(payload).map((r) => SNAP_FIELDS.map((f) => r[f]));
      return {
        ok: true,
        v: 1,
        kind: 'renewal-audit',
        start: (payload && payload.start) || (meta && meta.start) || '',
        end: (payload && payload.end) || (meta && meta.end) || '',
        fetchedAt: (payload && payload.fetchedAt) || '',
        snapshotAt: (meta && meta.at) || '',
        fields: SNAP_FIELDS,
        rows
      };
    }
    /** 依地址建索引；只收 idx ≤ M 的紀錄 */
    function buildIndex(M, audit, auditExtra) {
      const list = [{ idx: M, payload: audit }].concat(
        (auditExtra || []).map((x) => ({ idx: idxOf(x.year, x.month), payload: x.payload }))
      );
      const available = new Set();
      const byAddr = new Map();
      const seen = new Set();
      for (const x of list) {
        if (!payloadOk(x.payload)) continue;
        available.add(x.idx);
        for (const r of effectiveRows(x.payload)) {
          const tk = timeKey(r.time);
          const idx = perfIdxOfDate(tk);
          if (idx == null || idx > M) continue;
          const key = addrKey(r.name);
          if (!key) continue;
          const dk = `${r.targetId}|${tk}|${r.status}`;
          if (seen.has(dk)) continue;
          seen.add(dk);
          if (!byAddr.has(key)) byAddr.set(key, []);
          byAddr.get(key).push({ targetId: r.targetId, no: r.no, status: r.status, time: r.time, tk, idx, weak: effectiveKind(r.status) === 'weak' });
        }
      }
      return { available, byAddr };
    }
    /** 單筆續約：回傳 { found, unknown, missing } */
    function resolveOne(r, L, M, index) {
      const lo = L - SPAN;
      const hi = Math.min(L, M);
      const own = String(r.id ?? '').trim();
      const recs = (index.byAddr.get(addrKey(r.name)) || []).filter((x) => x.idx >= lo && x.idx <= hi && x.targetId !== own);
      const byContract = new Map();
      for (const x of recs) {
        if (!byContract.has(x.targetId)) byContract.set(x.targetId, { real: null, weak: null });
        const c = byContract.get(x.targetId);
        const slot = x.weak ? 'weak' : 'real';
        if (!c[slot] || x.tk < c[slot].tk) c[slot] = x;
      }
      let found = null;
      for (const [, c] of byContract) {
        const pick = c.real || (c.weak && c.weak.idx === L ? c.weak : null);
        if (!pick) continue;
        if (!found || pick.tk < found.tk || (pick.tk === found.tk && pick.targetId.localeCompare(found.targetId) < 0)) found = pick;
      }
      /* 讀不到的月份若可能藏有更早的生效紀錄，且會改變「認列在哪個業績月」→ unknown（本次不計） */
      const outcome = found && found.idx >= START_IDX ? found.idx : L;
      const missing = [];
      for (let i = lo; i <= hi; i++) if (!index.available.has(i)) missing.push(i);
      const unknown = missing.some((i) => (!found || i < found.idx) && (i >= START_IDX ? i : L) !== outcome);
      return { found: unknown ? null : found, unknown, missing };
    }
    /**
     * 查看業績月 range 的續約認列列（給 compute 的 renewals）。
     * @param input.range  { year, month, start, end }
     * @param input.renew  本月（M）續約 payload（fields／rows）
     * @param input.audit  本月（M）審核紀錄 payload（原始、未依排除人員過濾）
     * @param input.renewExtra [{ year, month, payload }]：M+1、M+2 續約
     * @param input.auditExtra [{ year, month, payload }]：M-2、M-1 審核紀錄（可只給 neededAuditMonths 需要的）
     * @returns { applies, rows, early, movedOut, unknown:[...], missingRenew:[YYYY-MM], missingAudit:[YYYY-MM] }
     *   rows 只含認列日落在本業績月者；date／time＝認列日（保留 originalDate／originalTime／leaseEnd／effectiveTime）。
     */
    function rowsForMonth(input) {
      const o = input || {};
      const range = o.range || {};
      const M = idxOf(range.year, range.month);
      if (!(M >= START_IDX)) {
        return { applies: false, rows: payloadOk(o.renew) ? payloadRows(o.renew) : [], early: 0, movedOut: 0, unknown: [], missingRenew: [], missingAudit: [] };
      }
      const cur = monthOfIdx(M);
      const { rows, missing: missingRenew } = collectRenewals(M, o.renew, o.renewExtra);
      const index = buildIndex(M, o.audit, o.auditExtra);
      const out = [];
      const unknown = [];
      const missAudit = new Set();
      let early = 0;
      let movedOut = 0;
      for (const { r, L } of rows) {
        const res = resolveOne(r, L, M, index);
        if (res.unknown) {
          res.missing.forEach((i) => missAudit.add(i));
          unknown.push({ id: r.id, no: r.no || '', leaseEnd: r.leaseEnd || r.date, contractType: r.contractType || '', auditor: r.auditor || '', months: res.missing.map((i) => monthOfIdx(i).key) });
          continue;
        }
        const f = res.found;
        let row = r;
        if (f && f.idx >= START_IDX) {
          row = {
            ...r,
            leaseEnd: r.leaseEnd || r.date,
            originalDate: r.date,
            originalTime: r.time,
            date: f.tk.slice(0, 10),
            time: f.time,
            effectiveTime: f.time,
            effectiveContractId: f.targetId,
            effectiveNo: f.no || '',
            renewEarly: f.idx < L
          };
        }
        const at = isoOf(row.date);
        if (at >= cur.start && at <= cur.end) {
          out.push(row);
          if (L > M) early += 1;
        } else if (L === M) movedOut += 1;
      }
      return {
        applies: true,
        rows: out,
        early,
        movedOut,
        unknown,
        missingRenew,
        missingAudit: [...missAudit].sort((a, b) => a - b).map((i) => monthOfIdx(i).key)
      };
    }
    /** rows → fields／rows payload（給只吃 payload 的 computeMonthFromPayloads；欄位取聯集） */
    function toPayload(rows, base) {
      const fields = [];
      for (const r of rows || []) for (const k of Object.keys(r)) if (!fields.includes(k)) fields.push(k);
      return { ...(base && typeof base === 'object' ? base : {}), ok: true, fields, rows: (rows || []).map((r) => fields.map((f) => r[f])) };
    }
    function note(res) {
      if (!res || !res.applies) return '';
      const parts = [];
      if (res.missingRenew.length) parts.push(`${res.missingRenew.join('、')} 業績月續約讀不到，已在本月簽回（已生效）的後續續約暫未計入`);
      if (res.unknown.length) parts.push(`${res.unknown.length} 件續約因 ${res.missingAudit.join('、')} 審核紀錄讀不到，無法確認是否已在前月認列，暫不計（避免重複計點）`);
      return parts.length ? `續約提前認列：${parts.join('；')}` : '';
    }
    return {
      START,
      SPAN,
      applies,
      plan,
      neededAuditMonths,
      effectiveRows,
      snapshotOf,
      rowsForMonth,
      toPayload,
      note,
      addrKey,
      perfIdxOfDate,
      monthOfIdx,
      idxOf,
      payloadOk
    };
  })();
  /* ==== T259-RENEWAL-EARLY END ==== */

  /**
   * 一個業績月的點數（純函式；前端 loadPrev 與 Worker 每月 29 日自動月結共用）。
   * 流程與 js/admin-points.js 的 load()／loadPrev() 相同：
   *   stripExcluded(sb) → 不列入統計的人（駐府人員）集合 → 各來源 rowsFromPayload＋dropExcludedRows
   *   → 實登列（lvrRowsFromPayload）→ computePoints（含 disableCreditOpts）。
   * @param input.range    { start, end }（業績月 YYYY-MM-DD）
   * @param input.audit    審核時間紀錄（fields／rows）
   * @param input.expenses 補助審核（fields／rows）
   * @param input.term     解約（fields／rows）
   * @param input.renew    續約（fields／rows）
   * @param input.dis      同租期停用（fields／rows／suppressIds）
   * @param input.sb       admin_points_view／admin_points_payload 原始 JSON（尚未 stripExcluded）
   * @param input.lvr      { ...lvr-credits-v2, legacy }（同前端 fetchLvrBackfill 回傳）
   * @param input.extraExcluded 選用：另外要排除的姓名（前端用來帶入先前各月累積的駐府人員，與原本行為一致）
   * @param input.renewEarly 選用（T-259）：{ renewals:[{year,month,payload}]（M+1、M+2 續約）, audits:[{year,month,payload}]（M-2、M-1 審核紀錄） }；
   *   有給且業績月 ≥ RenewalEarly.START 時，續約改用 RenewalEarly.rowsForMonth（新約已生效時間認列）。沒給＝舊行為（依 leaseEnd）。
   * @returns { result: computePoints 結果, excluded: Set<姓名>, suppressIds: 同租期停用不給點的合約 id, renewEarly: rowsForMonth 結果或 null }
   */
  function computeMonthFromPayloads(input) {
    const o = input || {};
    const range = o.range || {};
    const sb = stripExcluded(o.sb || {});
    const excluded = new Set([...(o.extraExcluded || []), ...(sb.excluded || [])]);
    const rowsOf = (payload) => dropExcludedRows(rowsFromPayload(payload), excluded);
    const disOpts = disableCreditOpts(o.dis, sb.excluded);
    const renewEarly =
      o.renewEarly && RenewalEarly.applies(range.year, range.month)
        ? RenewalEarly.rowsForMonth({ range, renew: o.renew, audit: o.audit, renewExtra: o.renewEarly.renewals, auditExtra: o.renewEarly.audits })
        : null;
    const result = computePoints(rowsOf(o.audit), {
      start: range.start,
      end: range.end,
      staff: sb.staff || [],
      exclude: sb.excluded,
      manual: sb.manual || [],
      opinions: sb.opinions || [],
      expenses: rowsOf(o.expenses),
      terminations: rowsOf(o.term),
      renewals: renewEarly ? dropExcludedRows(renewEarly.rows, excluded) : rowsOf(o.renew),
      lvrBackfill: dropExcludedRows(lvrRowsFromPayload(o.lvr), excluded),
      ...disOpts
    });
    return { result, excluded, suppressIds: disOpts.disableSuppressIds, renewEarly };
  }

  var LVR_V2_BASE = 'https://skyfun-arrears-rpa.dahwork123.workers.dev';
  var LVR_V2_PATH = '/admin-points/lvr-credits-v2';
  var LVR_LEGACY_PATH = '/admin-points/lvr-backfill';
  var LVR_LEGACY_BASE = 'https://skyfun-arrears-rpa.dahwork123.workers.dev';
  /**
   * 其他頁（後台 dashboard、成長羅盤）共用：讀實登點 v2（只讀 KV）＋舊補點產編旗標，回傳 compute 用的 lvrBackfill 列。
   * 讀不到就回空陣列（實登點 0），不打星鴻。
   */
  async function fetchLvrRows(range, opts) {
    const o = opts || {};
    const tk = String(o.token || '');
    const month = `${range.year}-${String(range.month).padStart(2, '0')}`;
    const get = async (base, path) => {
      try {
        const res = await fetch(`${base}${path}?month=${encodeURIComponent(month)}`, { headers: { 'X-Skyfun-Session': tk } });
        const data = await res.json().catch(() => null);
        return res.ok && data?.ok ? data : null;
      } catch (_) {
        return null;
      }
    };
    const [v2, legacy] = await Promise.all([get(o.lvrBase || LVR_V2_BASE, LVR_V2_PATH), get(o.rpaBase || LVR_LEGACY_BASE, LVR_LEGACY_PATH)]);
    const hasV2 = !!(v2 && Number(v2.version) === 2 && !v2.empty && Array.isArray(v2.contracts));
    const rows = hasV2 ? lvrCreditsFromContracts(v2.contracts, { start: v2.start || range.start, end: v2.end || range.end }) : [];
    return { rows: rows.concat(legacy ? lvrProdOnlyRows(legacy) : []), updated: hasV2 };
  }

  /**
   * @param auditRows  rowsFromPayload 結果
   * @param opts { start, end, staff:[{name,status,kind}], manual:[{date,name,item,qty,points}],
   *               expenses: 補助審核 rowsFromPayload 結果（已生效五類費用，date 為審核日期）,
   *               terminations: 解約 rowsFromPayload 結果,
   *               renewals: 續約 rowsFromPayload 結果（續約狀態已生效、派案人員認列、date＝租約迄日）,
   *               disableCredits: /admin-points/disable-credits 的 rowsFromPayload 結果,
   *               exclude: 不列入統計的姓名（staff 裡的駐府人員也會自動排除） }
   */
  function compute(auditRows, opts) {
    const start = opts.start;
    const end = opts.end;
    const excluded = excludedNames(opts.staff, opts.exclude);
    const staffList = (opts.staff || []).filter((s) => !excluded.has(s.name));
    auditRows = dropExcludedRows(auditRows, excluded);
    const active = new Map(staffList.filter(isOnDuty).map((s) => [s.name, s]));
    const inactive = new Set(staffList.filter((s) => s.status !== '在職').map((s) => s.name));
    const rosterReady = active.size > 0;

    const sorted = auditRows
      .filter((r) => r.date >= start && r.date <= end)
      .slice()
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.id - b.id));

    const seen = new Set();
    const scored = [];
    const duplicates = [];
    const unknownCodes = [];
    const resigned = new Map();
    const skipResigned = (name) => {
      if (!inactive.has(name) || active.has(name)) return false;
      resigned.set(name, (resigned.get(name) || 0) + 1);
      return true;
    };

    for (const r of sorted) {
      // 合約審核紀錄若有「→ 停用／→ 已駁回」，清掉去重鍵（讓後續重新送審可再認；物件／房客不清）
      const reset = disableResetKeys(r);
      if (reset.length) {
        reset.forEach((k) => seen.delete(k));
        continue;
      }
      const c = classify(r);
      if (!c.group) continue;
      const keys = caseKeys(r, c.group);
      // 合約停用後再生效（prod_re）不跨筆去重，每次都計點（維持原行為）；
      // 物件 obj／obj_re、房客 tenant／tenant_re 共用去重鍵：同案件不論首次或人工審核放行，同業績月只認列一次。
      const isReRelease = c.group === 'prod_re';
      const dup = !isReRelease && keys.some((k) => seen.has(k));
      if (!isReRelease) keys.forEach((k) => seen.add(k));
      if (dup) {
        duplicates.push({ ...r, item: c.item });
        continue;
      }
      if (c.unknownCode) {
        unknownCodes.push(r);
        continue;
      }
      if (skipResigned(r.auditor)) continue;
      scored.push({ ...r, item: c.item, points: itemPoints(c.item, r.date) });
    }

    const expenses = dropExcludedRows(opts.expenses, excluded)
      .filter((r) => r.date >= start && r.date <= end)
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
    const seenExpense = new Set();
    for (const r of expenses) {
      if (seenExpense.has(r.id)) continue;
      seenExpense.add(r.id);
      if (skipResigned(r.auditor)) continue;
      scored.push({ ...r, item: 'repair', points: ITEM_POINTS.repair, status: `${r.type}（已生效）`, time: '' });
    }

    const terminations = dropExcludedRows(opts.terminations, excluded)
      .filter((r) => r.date >= start && r.date <= end && r.auditor)
      .slice()
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.id - b.id));
    const seenTerm = new Set();
    for (const r of terminations) {
      if (seenTerm.has(r.id)) continue;
      seenTerm.add(r.id);
      const termItem = TERM_ITEM_OF[String(r.contractType || '').trim()];
      if (!termItem || skipResigned(r.auditor)) continue;
      scored.push({
        ...r,
        item: termItem,
        points: itemPoints(termItem, r.date),
        type: 'contract',
        status: `${r.contractType || ''}解約 → 已解約生效`
      });
    }

    const renewals = dropExcludedRows(opts.renewals, excluded)
      .filter((r) => r.date >= start && r.date <= end && r.auditor)
      .slice()
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.id - b.id));
    const seenRenew = new Set();
    for (const r of renewals) {
      const rid = String(r.id ?? '').trim();
      if (!rid || seenRenew.has(rid)) continue;
      seenRenew.add(rid);
      const renewItem = RENEW_ITEM_OF[String(r.contractType || '').trim()];
      if (!renewItem || skipResigned(r.auditor)) continue;
      scored.push({
        ...r,
        item: renewItem,
        points: itemPoints(renewItem, r.date),
        type: 'renewal',
        status: r.renewEarly
          ? `${r.contractType || ''}續約 → 已生效（新約 ${r.date} 生效提前認列；原租約迄日 ${r.originalDate || r.leaseEnd || ''}）`
          : `${r.contractType || ''}續約 → 已生效`
      });
    }

    /** 同租期最終已生效時：每個已停用另給「重新審核通過」者 1 點（認點日＝審核日，不是起租日；不是點停用的人） */
    const disableCredits = dropExcludedRows(opts.disableCredits, excluded)
      .filter((r) => r.date >= start && r.date <= end && r.auditor && String(r.kind || 'disable') !== 'effective')
      .slice()
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : String(a.id).localeCompare(String(b.id))));
    const seenDisable = new Set();
    for (const r of disableCredits) {
      const dedupe = `disable:${r.id}`;
      if (seenDisable.has(dedupe)) continue;
      seenDisable.add(dedupe);
      if (skipResigned(r.auditor)) continue;
      const item = r.item === 'p5' ? 'p5' : 'p4';
      scored.push({
        ...r,
        item,
        points: 1,
        type: 'contract',
        targetId: r.id,
        status: '同租期停用後重新審核'
      });
    }

    /**
     * 實登補點：合約頁登實登不會進 QueryAuditTimeLog。
     * 每份合約只算 1 點給登錄人；若 audit 已有「已生效→已生效」認列過同合約 id 則不重複。
     */
    const lvrCreditedIds = new Set(
      scored.filter((r) => r.item === 'lvr').map((r) => String(r.targetId ?? r.id ?? '').trim()).filter(Boolean)
    );
    const prodCreditedIds = new Set(
      scored
        .filter((r) => r.item === 'p4' || r.item === 'p5')
        .map((r) => String(r.targetId ?? r.id ?? '').trim())
        .filter(Boolean)
    );
    const lvrBackfill = dropExcludedRows(opts.lvrBackfill, excluded)
      .filter((r) => r.date >= start && r.date <= end && r.auditor)
      .slice()
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : String(a.id).localeCompare(String(b.id))));
    const seenLvrBf = new Set();
    for (const r of lvrBackfill) {
      const id = String(r.targetId ?? r.id ?? '').trim();
      /* prodOnly：舊補點「存實登順便產編」只補產編點，不給實登點 */
      if (!r.prodOnly) {
        if (!id || lvrCreditedIds.has(id) || seenLvrBf.has(id)) continue;
        seenLvrBf.add(id);
      } else if (!id) continue;
      if (skipResigned(r.auditor)) continue;
      if (!r.prodOnly) lvrCreditedIds.add(id);
      if (!r.prodOnly) scored.push({
        ...r,
        item: 'lvr',
        points: itemPoints('lvr', r.date),
        type: 'contract',
        targetId: id,
        status: r.status || '實登補點（合約頁儲存）'
      });
      /* 存實登把待產編變成已生效：補產編點（審核時間紀錄常沒有「待產編→已生效」） */
      if (r.prodFromLvr && !prodCreditedIds.has(id)) {
        const code = contractPeriod(r.no);
        let prodItem = null;
        if (code && PERIOD_4.has(code.period)) prodItem = 'p4';
        else if (code && PERIOD_5.has(code.period)) prodItem = 'p5';
        if (prodItem) {
          prodCreditedIds.add(id);
          scored.push({
            ...r,
            item: prodItem,
            points: itemPoints(prodItem, r.date),
            type: 'contract',
            targetId: id,
            status: '待產編 → 已生效（存實登）'
          });
        }
      }
    }

    /** 行政＝人力明細在職；非行政＝有審核紀錄但不在人力明細 */
    const people = new Map();
    const person = (name) => {
      if (!people.has(name)) {
        people.set(name, {
          name,
          kind: active.get(name)?.kind || '',
          group: !rosterReady || active.has(name) ? '行政' : '非行政',
          month: emptyTally(),
          days: new Map(),
          records: []
        });
      }
      return people.get(name);
    };
    const day = (p, date) => {
      if (!p.days.has(date)) p.days.set(date, emptyTally());
      return p.days.get(date);
    };

    for (const r of scored) {
      const p = person(r.auditor);
      const d = day(p, r.date);
      for (const t of [p.month, d]) {
        t.counts[r.item] += 1;
        t.auto += r.points;
      }
      p.records.push(r);
    }

    for (const m of [...(opts.manual || []), ...opinionManual(opts.opinions)]) {
      if (excluded.has(m.name) || m.date < start || m.date > end || RETIRED_MANUAL_ITEMS.has(m.item) || REMOVED_MANUAL_ITEMS.has(m.item) || skipResigned(m.name)) continue;
      const p = person(m.name);
      const pts = Number(m.points) || 0;
      const qty = Number(m.qty) || 1;
      for (const t of [p.month, day(p, m.date)]) {
        t.manual += pts;
        t.manualCounts[m.item] = (t.manualCounts[m.item] || 0) + qty;
        t.manualPoints[m.item] = (t.manualPoints[m.item] || 0) + pts;
      }
    }

    if (rosterReady) {
      for (const [name, s] of active) {
        if (!people.has(name)) person(name);
        people.get(name).kind = s.kind;
      }
    }
    for (const name of TRAINING_TESTERS) person(name);

    const sheet = sheetTotals(start, end);
    if (sheet) for (const name of Object.keys(sheet.totals)) if (!skipResigned(name)) person(name);

    const list = [...people.values()].filter((p) => !excluded.has(p.name));
    for (const p of list) {
      finish(p.month);
      for (const t of p.days.values()) finish(t);
      const target = sheet?.totals[p.name];
      if (target != null && target !== p.month.total) {
        p.month.adjust = target - p.month.total;
        p.month.total = target;
      }
      p.stage = stageOf(p.month.total);
    }
    list.sort((a, b) => b.month.total - a.month.total || a.name.localeCompare(b.name, 'zh-Hant'));

    return {
      start,
      end,
      rosterReady,
      sheet: sheet ? sheet.source : '',
      people: list,
      scoredCount: scored.length,
      duplicates,
      unknownCodes,
      resigned: [...resigned.entries()].sort((a, b) => b[1] - a[1])
    };
  }

  function stageLabel(stage) {
    if (stage === 2) return '第二階段';
    if (stage === 1) return '第一階段';
    return '未達第一階段';
  }

  /** 2026-08-11 → 115年08月 */
  function rocYearMonth(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})/);
    return m ? `${Number(m[1]) - 1911}年${m[2]}月` : '';
  }

  /**
   * 行政人員每月進度：只列人力明細在職者；正職依月累計排名（同分同名次），工讀生另表。
   * @param result compute() 結果
   * @param opts { staff, checks:[{name,checked,correct,date}], asOf?: 只算到這天（週報用；不套表單校正） }
   */
  function monthlyReport(result, opts) {
    const byName = new Map(result.people.map((p) => [p.name, p]));
    const asOf = opts.asOf && opts.asOf < result.end ? opts.asOf : '';
    const pointsOf = (p) => {
      if (!p) return 0;
      if (!asOf) return p.month.total;
      let s = 0;
      for (const [d, t] of p.days) if (d <= asOf) s += t.total;
      return s;
    };
    const checks = new Map();
    for (const c of opts.checks || []) {
      if (asOf && c.date > asOf) continue;
      const t = checks.get(c.name) || { checked: 0, correct: 0 };
      t.checked += Number(c.checked) || 0;
      t.correct += Number(c.correct) || 0;
      checks.set(c.name, t);
    }
    const rows = (opts.staff || [])
      .filter(isOnDuty)
      .map((s) => {
        const points = pointsOf(byName.get(s.name));
        const ck = checks.get(s.name) || { checked: 0, correct: 0 };
        const stage = stageOf(points);
        return {
          name: s.name,
          kind: s.kind,
          region: s.region || '',
          office: s.office || '',
          hire: rocYearMonth(s.hireDate),
          project: s.project || '',
          points,
          stage,
          stageLabel: stageLabel(stage),
          checked: ck.checked,
          correct: ck.correct,
          rate: ck.checked ? ck.correct / ck.checked : null
        };
      });
    const byPoints = (a, b) => b.points - a.points || a.name.localeCompare(b.name, 'zh-Hant');
    const full = rows.filter((r) => r.kind !== '工讀生').sort(byPoints);
    full.forEach((r, i) => {
      r.rank = i > 0 && full[i - 1].points === r.points ? full[i - 1].rank : i + 1;
    });
    const part = rows.filter((r) => r.kind === '工讀生').sort(byPoints);
    return {
      full,
      part,
      counts: {
        full: full.length,
        stage2: full.filter((r) => r.stage === 2).length,
        stage1: full.filter((r) => r.stage === 1).length,
        none: full.filter((r) => r.stage === 0).length
      }
    };
  }

  const REGION_ORDER = ['大台北', '台北', '新北', '基隆', '宜蘭', '桃園', '新竹', '台中', '彰化', '嘉義', '台南', '高雄'];
  function regionRank(r) {
    const i = REGION_ORDER.indexOf(r);
    return i < 0 ? 99 : i;
  }
  const BONUS_STAGE_1 = 2000;
  const BONUS_STAGE_2 = 5000;
  const BONUS_PROJECT_LIST = 3000;
  const BONUS_PROJECT_LVR = 2000;
  /** 實價登錄專案獎金：當月實登點數須達此門檻才加發 */
  const BONUS_LVR_MIN_POINTS = 50;
  /** 人力明細／點數表「專案任務」選項（獎金另見 estimateBonus；可複選，存「、」分隔） */
  const PROJECT_TASKS = ['清冊＋公會對接', '實價登錄', '續約管理', '包租催收管理'];
  const PROJECT_SEP = '、';

  function parseProjects(project) {
    const raw = String(project || '')
      .replace(/[，,|／/]/g, PROJECT_SEP)
      .split(PROJECT_SEP)
      .map((s) => s.trim())
      .filter(Boolean);
    const known = PROJECT_TASKS.filter((p) => raw.includes(p));
    const extra = raw.filter((p) => !PROJECT_TASKS.includes(p));
    return [...known, ...extra];
  }

  function formatProjects(list) {
    const seen = new Set();
    const out = [];
    for (const p of [...(list || [])].map((s) => String(s || '').trim()).filter(Boolean)) {
      if (seen.has(p)) continue;
      seen.add(p);
      out.push(p);
    }
    const ordered = PROJECT_TASKS.filter((p) => seen.has(p));
    const extra = out.filter((p) => !PROJECT_TASKS.includes(p));
    return [...ordered, ...extra].join(PROJECT_SEP);
  }

  function projectTone(project) {
    const s = String(project || '');
    if (/清冊/.test(s)) return 'list';
    if (/實價登錄/.test(s)) return 'lvr';
    if (/續約/.test(s)) return 'renew';
    if (/催收/.test(s)) return 'collect';
    return '';
  }

  /** 專案任務標籤（複選時每個任務一顆） */
  function projectChipsHtml(project, escFn) {
    const esc = typeof escFn === 'function' ? escFn : (t) => String(t ?? '');
    const list = parseProjects(project);
    if (!list.length) return '';
    return list.map((p) => {
      const tone = projectTone(p);
      return `<span class="apt-proj${tone ? ` apt-proj--${tone}` : ''}">${esc(p)}</span>`;
    }).join(' ');
  }

  /** 只有黃怡婷、邱奕棋、簡為倢可改專案任務（複選） */
  function canEditProject(viewer) {
    const me = String(viewer || '').trim();
    return !!me && VIEW_ALL.has(me);
  }

  function addDays(iso, n) {
    const d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return isoDate(d);
  }

  function addMonths(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const last = new Date(y, m - 1 + n + 1, 0).getDate();
    return isoDate(new Date(y, m - 1 + n, Math.min(d, last)));
  }

  /** 週一起算；回傳業績月內每一週 { start, end } */
  function weeksOf(range) {
    const first = new Date(range.start + 'T00:00:00');
    first.setDate(first.getDate() - ((first.getDay() + 6) % 7));
    const out = [];
    for (let s = isoDate(first); s <= range.end; s = addDays(s, 7)) out.push({ start: s, end: addDays(s, 6) });
    return out;
  }

  /**
   * 點數表「週」檢視用的週別：weeksOf（週一～週日），頭尾截在業績月內；有給 today 時只列已開始的週
   * （業績月還沒開始時至少回傳第一週）。current＝today 落在這週。
   */
  function perfWeeks(range, today) {
    const all = weeksOf(range).map((w) => {
      const start = w.start < range.start ? range.start : w.start;
      const end = w.end > range.end ? range.end : w.end;
      return { start, end, current: !!today && today >= start && today <= end };
    });
    if (!today) return all;
    const started = all.filter((w) => w.start <= today);
    return started.length ? started : all.slice(0, 1);
  }

  /** 把 days（Map 或 [日期, tally] 陣列）在 from～to 內的每日 tally 加總成一個 tally（不含表單校正） */
  function sumTally(days, from, to) {
    const t = emptyTally();
    for (const [d, x] of days || []) {
      if (d < from || d > to || !x) continue;
      t.auto += x.auto || 0;
      t.manual += x.manual || 0;
      for (const [k, v] of Object.entries(x.counts || {})) t.counts[k] = (t.counts[k] || 0) + (v || 0);
      for (const [k, v] of Object.entries(x.manualCounts || {})) t.manualCounts[k] = (t.manualCounts[k] || 0) + (v || 0);
      for (const [k, v] of Object.entries(x.manualPoints || {})) t.manualPoints[k] = (t.manualPoints[k] || 0) + (v || 0);
    }
    return finish(t);
  }

  /** 週排名：[{ person, week }]，依週合計由大到小（同分依姓名），不改動 people 本身 */
  function weekRanking(people, from, to) {
    return (people || [])
      .map((p) => ({ person: p, week: sumTally(p.days, from, to) }))
      .sort((a, b) => b.week.total - a.week.total || a.person.name.localeCompare(b.person.name, 'zh-Hant'));
  }

  /** 新人到職滿一個月（以週結束日判斷）才列入考核 */
  function eligibleAt(hireDate, asOf) {
    if (!hireDate) return true;
    return asOf >= addMonths(hireDate, 1);
  }

  /** 當月實登點數（自動計點＋補點；實登目前每件 1 點） */
  function lvrMonthPoints(person) {
    if (!person) return 0;
    const fromRecords = (person.records || [])
      .filter((r) => r.item === 'lvr')
      .reduce((s, r) => s + (Number(r.points) || 0), 0);
    if (fromRecords > 0) return fromRecords;
    return Number(person.month?.counts?.lvr) || 0;
  }

  /**
   * 預估個人獎金明細（顯示用）。金額算法與原本 estimateBonus 完全相同，不改公式與數字。
   * 回傳 { items:[{name,basis,amount}], total, discount }
   */
  function estimateBonusBreakdown({ points, project, eligible, hireDate, prevPoints, perf, lvrPoints }) {
    const items = [];
    if (!eligible) {
      items.push({
        name: '新人首月排除',
        basis: '到職未滿一個月（以週結束日判斷），不發獎金',
        amount: 0
      });
      return { items, total: 0, discount: false };
    }
    const base = points >= STAGE_2 ? BONUS_STAGE_2 : points >= STAGE_1 ? BONUS_STAGE_1 : 0;
    const stageBasis =
      points >= STAGE_2
        ? `月累積 ${points} 點，達第二階段（${STAGE_2} 點）`
        : points >= STAGE_1
          ? `月累積 ${points} 點，達第一階段（${STAGE_1} 點）`
          : `月累積 ${points} 點，未達第一階段（${STAGE_1} 點）`;
    items.push({ name: '基本獎金', basis: stageBasis, amount: base });
    let py = perf.year;
    let pm = perf.month - 1;
    if (pm < 1) {
      pm = 12;
      py -= 1;
    }
    const prevStart = perfMonthRange(py, pm).start;
    // 上個業績月月初已過新人首月才套用八折；新人首月未達標，次月不打折
    const discount =
      perf.year * 12 + perf.month > 2026 * 12 + 9 &&
      points >= STAGE_1 &&
      hireDate &&
      eligibleAt(hireDate, prevStart) &&
      (prevPoints || 0) < STAGE_1;
    let bonus = base;
    if (points >= STAGE_1) {
      if (/清冊[＋+]公會對接/.test(project || '')) {
        bonus += BONUS_PROJECT_LIST;
        items.push({
          name: '專案任務：清冊＋公會對接',
          basis: `月累積已達 ${STAGE_1} 點加發`,
          amount: BONUS_PROJECT_LIST
        });
      }
      if (/實價登錄/.test(project || '')) {
        const lvr = Number(lvrPoints) || 0;
        const ok = lvr >= BONUS_LVR_MIN_POINTS;
        if (ok) bonus += BONUS_PROJECT_LVR;
        items.push({
          name: '專案任務：實價登錄',
          basis: ok
            ? `當月實登 ${lvr} 點，已達門檻 ${BONUS_LVR_MIN_POINTS} 點`
            : `當月實登 ${lvr} 點，未達門檻 ${BONUS_LVR_MIN_POINTS} 點`,
          amount: ok ? BONUS_PROJECT_LVR : 0
        });
      }
    }
    if (discount) {
      const reduced = bonus * 0.8;
      items.push({
        name: '上月未達標八折',
        basis: `上個業績月 ${prevPoints || 0} 點，未達 ${STAGE_1} 點；基本＋專案全部打八折`,
        amount: reduced - bonus
      });
      bonus = reduced;
    }
    return { items, total: bonus, discount: !!discount };
  }

  /**
   * 預估個人獎金：達 250 點 2,000、350 點 5,000；達 250 點另加專案任務（清冊＋公會對接 3,000、實價登錄 2,000）。
   * 實價登錄專案獎金另須當月實登點數 ≥ 50 才加發。
   * 上個業績月未達 250 點時，基本＋專案全部打八折（115年9月制度首月不適用；
   * 新人首月未達標，次月不打折——上個業績月月初仍屬新人首月排除者不適用八折）。
   */
  function estimateBonus(opts) {
    return estimateBonusBreakdown(opts).total;
  }

  /**
   * 組長週報（同試算表欄位）：本週點數／抽查／客訴依週加總，月累積與懲處依業績月。
   * @param opts { staff, checks, incidents, week:{start,end}, perf:{year,month,start,end}, prevTotals: Map|null, leader, names?: Set 只算這些人 }
   */
  function weeklyReport(result, opts) {
    const { week, perf } = opts;
    const byName = new Map(result.people.map((p) => [p.name, p]));
    const inWeek = (d) => d >= week.start && d <= week.end;
    const sumBy = (list, name, f) => list.filter((x) => x.name === name).reduce((s, x) => s + (Number(x[f]) || 0), 0);
    const weekChecks = (opts.checks || []).filter((c) => inWeek(c.date));
    const weekIncidents = (opts.incidents || []).filter((c) => inWeek(c.date));
    const monthIncidents = opts.incidents || [];
    const rows = (opts.staff || [])
      .filter((s) => isOnDuty(s) && s.kind !== '工讀生' && (!opts.leader || s.leader === opts.leader) && (!opts.names || opts.names.has(s.name)))
      .map((s) => {
        const p = byName.get(s.name);
        let weekPoints = 0;
        if (p) for (const [d, t] of p.days) if (inWeek(d)) weekPoints += t.total;
        const points = p?.month.total || 0;
        const stage = stageOf(points);
        const checked = sumBy(weekChecks, s.name, 'checked');
        const correct = sumBy(weekChecks, s.name, 'correct');
        const pens = monthIncidents.filter((x) => x.name === s.name).map((x) => x.penalty);
        const eligible = eligibleAt(s.hireDate, week.end);
        const bonusBreakdown = estimateBonusBreakdown({
          points,
          project: s.project,
          eligible,
          hireDate: s.hireDate,
          prevPoints: opts.prevTotals?.get(s.name),
          perf,
          lvrPoints: lvrMonthPoints(p)
        });
        return {
          name: s.name,
          leader: s.leader || '',
          region: s.region || '',
          office: s.office || '',
          hire: rocYearMonth(s.hireDate),
          project: s.project || '',
          weekPoints,
          points,
          stage,
          stageLabel: stageLabel(stage),
          toNext: points < STAGE_1 ? STAGE_1 - points : points < STAGE_2 ? STAGE_2 - points : 0,
          bonusBreakdown,
          bonus: bonusBreakdown.total,
          bonusPending: points >= STAGE_1 && !opts.prevTotals,
          lvrPoints: lvrMonthPoints(p),
          checked,
          correct,
          rate: checked ? correct / checked : null,
          complaints: sumBy(weekIncidents, s.name, 'complaints'),
          penalty: pens.includes('大過') ? '大過' : pens.includes('小過') ? '小過' : '無',
          eligible,
          eligibleLabel: eligible ? '列入' : '新人首月排除'
        };
      });
    rows.sort((a, b) => regionRank(a.region) - regionRank(b.region) || b.points - a.points || a.name.localeCompare(b.name, 'zh-Hant'));
    const checkedSum = rows.reduce((s, r) => s + r.checked, 0);
    const correctSum = rows.reduce((s, r) => s + r.correct, 0);
    return {
      rows,
      summary: {
        weekPoints: rows.reduce((s, r) => s + r.weekPoints, 0),
        active: rows.length,
        rate: checkedSum ? correctSum / checkedSum : null,
        complaints: rows.reduce((s, r) => s + r.complaints, 0)
      }
    };
  }

  const DURATION_NODES = [
    { key: 'obj', label: '物審' },
    { key: 'tenant', label: '房客' },
    { key: 'pre', label: '預審' },
    { key: 'rev', label: '複審' },
    { key: 'p4', label: '四期產編' },
    { key: 'p5', label: '五期產編' },
    { key: 'px', label: '產編（期別不明）' },
    { key: 'lvr', label: '實價登錄' }
  ];

  /** 耗時依「審核前狀態」分節點；核准、退回、儲存都算一次審核 */
  function durationNode(row) {
    if (row.type === 'object') return 'obj';
    if (row.type === 'tenant') return 'tenant';
    if (row.type !== 'contract') return null;
    const from = String(row.status || '').split('→')[0].replace(/\s+/g, '');
    if (from === '預審中') return 'pre';
    if (from === '複審中') return 'rev';
    if (from === '待產編') {
      const code = contractPeriod(row.no);
      if (code && PERIOD_4.has(code.period)) return 'p4';
      if (code && PERIOD_5.has(code.period)) return 'p5';
      return 'px';
    }
    if (from === '已生效') return 'lvr';
    return null;
  }

  /** 物件／合約地址取縣市（臺統一寫成台）；房客審核沒有地址 */
  function cityOf(addr) {
    const s = String(addr || '')
      .replace(/\s+/g, '')
      .replace(/^\d+/, '')
      .replace(/臺/g, '台');
    const m = s.match(/^(.{2}[縣市])/);
    return m ? m[1] : '';
  }

  /** KPI 報表的 12 個地區（新竹含竹市竹縣、嘉義含嘉市嘉縣） */
  const KPI_REGIONS = ['台北', '新北', '基隆', '宜蘭', '桃園', '新竹', '台中', '彰化', '南投', '嘉義', '台南', '高雄'];
  const KPI_CASE_LETTER = {
    A: '台北', B: '新北', C: '桃園', D: '台中', E: '台南', F: '高雄', G: '基隆', H: '新竹',
    I: '嘉義', J: '新竹', L: '彰化', N: '嘉義', P: '南投', Q: '宜蘭'
  };
  const KPI_CASE_PREFIX = [
    ['星華嘉義', '嘉義'], ['星鴻嘉市', '嘉義'], ['星鴻嘉縣', '嘉義'], ['星鴻竹市', '新竹'], ['星鴻竹縣', '新竹'],
    ['星鴻臺北', '台北'], ['星鴻台北', '台北'], ['星鴻新北', '新北'], ['星鴻基隆', '基隆'], ['星鴻宜蘭', '宜蘭'],
    ['星鴻桃園', '桃園'], ['星鴻臺中', '台中'], ['星鴻台中', '台中'], ['星鴻彰化', '彰化'], ['星鴻南投', '南投'],
    ['星鴻臺南', '台南'], ['星鴻台南', '台南'], ['星鴻高雄', '高雄'], ['星華', '台北']
  ];

  /** 媒合編號（如 星鴻D2M…）→ KPI 地區；認不出回傳空字串 */
  function kpiRegionOfCaseNo(no) {
    const s = String(no || '').replace(/\s+/g, '').toUpperCase();
    const m = s.match(/^[^A-Z0-9]*([A-Z])\d[A-Z]/);
    if (m && KPI_CASE_LETTER[m[1]]) return KPI_CASE_LETTER[m[1]];
    const hit = KPI_CASE_PREFIX.find(([p]) => s.startsWith(p));
    return hit ? hit[1] : '';
  }

  /** 媒合編號後段代碼（如 F2M10500502、A2M10400196-2）；取不到回傳空字串。尾巴有「(寄居)」之類註記先拿掉再取 */
  function opinionCaseCode(no) {
    const s = String(no || '')
      .replace(/\s+/g, '')
      .replace(/臺/g, '台')
      .replace(/鸿/g, '鴻')
      .replace(/华/g, '華')
      .toUpperCase()
      .replace(/[（(][^（）()]*[）)]$/, '');
    const m = s.match(/([A-Z]\d[A-Z]\d+(?:-\d+)?)$/);
    return m ? m[1] : '';
  }

  /**
   * 四期／增辦四期：星鴻／星華＋後段代碼（例：星鴻F2M10400502），不帶縣市。
   * 五期（期別 05）：一定帶縣市（例：星鴻台北A2M10500206）。貼上沒有縣市的編號會依區碼或所選縣市補上。
   * @returns {{value, code, region, letterRegion, company} | null}
   */
  function canonicalOpinionCaseNo(raw, region, company) {
    const code = opinionCaseCode(raw);
    if (!code) return null;
    const rawN = String(raw || '').replace(/\s+/g, '').replace(/臺/g, '台').replace(/鸿/g, '鴻').replace(/华/g, '華');
    const letterRegion = KPI_CASE_LETTER[code[0]] || '';
    const want = String(region || '').replace(/臺/g, '台').trim();
    const reg = letterRegion || (KPI_REGIONS.includes(want) ? want : '');
    const picked = String(company || '').trim();
    /* 貼上的完整編號本身有星鴻／星華時以它為準；只打後段代碼時才用公司欄的選擇 */
    const comp = rawN.includes('星華') ? '星華' : rawN.includes('星鴻') ? '星鴻' : picked === '星華' || picked === '星鴻' ? picked : '星鴻';
    const period5 = isPeriod5CaseNo(code);
    if (period5 && !reg) return null;
    return { value: period5 ? comp + reg + code : comp + code, code, region: reg, letterRegion, company: comp };
  }

  /** 縣市（台北市、新竹縣…）→ KPI 地區；不在 12 區回傳空字串 */
  function kpiRegionOfCity(city) {
    const s = String(city || '').replace(/臺/g, '台').slice(0, 2);
    return KPI_REGIONS.includes(s) ? s : '';
  }

  /** 北／中／南區 → 區內的 KPI 地區（例：中區＝台中、彰化、南投） */
  function kpiRegionsOfAreas(areas) {
    const want = new Set(areas || []);
    const cities = TAKEUP_AREAS.filter((a) => want.has(a.name)).flatMap((a) => a.regions.flatMap(([, list]) => list));
    const hit = new Set(cities.map(kpiRegionOfCity).filter(Boolean));
    return KPI_REGIONS.filter((g) => hit.has(g));
  }

  /** 公會意見的缺失類別（同公會月報；資料庫 admin_points_opinion_cats 要一致） */
  const OPINION_CATEGORIES = {
    case: [
      '資料缺漏、重複(未檢附)', '未附原租約、不完整', '房東/客資料誤繕、過期、缺漏', '編號誤繕、未填(物編客編媒編)',
      '金額/費用誤繕', '日期未填、誤繕', '未蓋章/未簽章(含章糊)', '表單勾選有誤(未勾、勾錯)', '擺放順序有誤',
      '消防三寶(熱水器滅火器偵煙器)', '產編與紙本不一致', '掃描檔缺失',
      '營建署/中心系統未送出', '是否待租約', '其他'
    ],
    roster: [
      '資料缺漏、重複(未檢附)', '有檢附資料未KEY經控表', '房東/客資料誤繕', '編號誤繕、未填(物編客編媒編)',
      '金額/費用誤繕', '日期未填、誤繕', '未蓋章/未簽章(含章糊)', '表單勾選有誤(未勾、勾錯)', '擺放順序有誤', '其他'
    ]
  };

  /** 案件意見的審件狀態（填寫時必選；資料庫 admin_points_opinion_audit_statuses 要一致） */
  const OPINION_AUDIT_STATUSES = ['產編', '預審', '複審', '客審', '物審'];

  /** 案件意見：填寫前必選的系統／紙本問題（資料庫 admin_points_opinion_system_papers 要一致） */
  const OPINION_SYSTEM_PAPERS = ['星鴻系統', '紙本', '營建署/中心系統', '是否待租約'];

  /** 選「其他」時可填說明，存成「其他：說明」；圖表仍歸「其他」 */
  const isOpinionOtherCat = (c) => {
    const s = String(c || '');
    return s === '其他' || s.startsWith('其他：');
  };
  const opinionOtherNote = (c) => {
    const s = String(c || '');
    return s.startsWith('其他：') ? s.slice(3).trim() : '';
  };
  const formatOpinionOtherCat = (note) => {
    const n = String(note || '').trim().slice(0, 60);
    return n ? `其他：${n}` : '其他';
  };
  const opinionCatBucket = (c) => {
    const s = String(c || '') || '未分類';
    return isOpinionOtherCat(s) ? '其他' : s;
  };

  /** 清冊／審件作業良率：（總件數 − 錯誤件數）÷ 總件數 */
  const kpiErrRate = (x) => (x && x.total ? Math.max(0, (x.total - x.err) / x.total) : null);

  /**
   * 清冊／審件作業良率的件數（各地區KPI指標、組長週報共用）：清冊＝表單04＋09，審件＝起租已生效案件，
   * 錯誤＝該公會期數的清冊／案件意見（沒填縣市的案件意見依媒合編號推地區）。
   * @returns { roster, audit：{ 全區|地區: { total, err } }, errors：意見加上 area }
   */
  /** 錯誤件數認媒合編號：同 kind、同後段代碼只算第一筆（同點數「只認列第一筆」）；抓不到代碼的逐筆照算 */
  function dedupeOpinionsByCase(opinions) {
    const seen = new Set();
    const out = [];
    for (const o of opinions || []) {
      const code = opinionCaseCode(o.caseNo);
      const key = code ? `${o.kind}|${code}` : '';
      if (key) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      out.push(o);
    }
    return out;
  }

  /** 媒合編號是否五期（期別碼 05）；產編等用途，良率不再只濾五期 */
  function isPeriod5CaseNo(no) {
    const code = contractPeriod(no);
    return !!(code && PERIOD_5.has(code.period));
  }

  function isHermitCaseNo(no) {
    return /寄居/.test(String(no || ''));
  }

  function isHermitLeaseRow(r) {
    if (!r) return false;
    if (Number(r.hermit) === 1) return true;
    if (isHermitCaseNo(r.no)) return true;
    return /寄居蟹|寄居/.test(String(r.caseType || ''));
  }

  /** 起租案是否計入該公會期數審件良率（全區含寄居蟹轉銜案） */
  function leaseInGuildAudit() {
    return true;
  }

  /** 當月起租案媒合代碼（含寄居蟹轉銜案）→ 審件意見只認這些 */
  function leaseCodesForGuildAudit(leaseRows, period) {
    const codes = new Set();
    for (const r of leaseRows || []) {
      if (!leaseInGuildAudit(r, period)) continue;
      const code = opinionCaseCode(r.no);
      if (code) codes.add(code);
    }
    return codes;
  }

  /** 由逐筆起租案重算審件分母（同地址包租／轉租只算一件；含寄居蟹轉銜案） */
  function auditTotalsFromLeaseRows(leaseRows, period) {
    const regions = ['全區', ...KPI_REGIONS];
    const audit = Object.fromEntries(regions.map((g) => [g, { total: 0, err: 0 }]));
    const addrs = new Set();
    for (const r of leaseRows || []) {
      if (!leaseInGuildAudit(r, period)) continue;
      const city = String(r.city || '').trim();
      const addr = String(r.address || '')
        .normalize('NFKC')
        .replace(/\s+/g, '')
        .replace(/臺/g, '台');
      const key = addr ? `${city.replace(/臺/g, '台')}|${addr}` : `#${r.id || opinionCaseCode(r.no)}`;
      if (addrs.has(key)) continue;
      addrs.add(key);
      const region = String(r.region || '').trim() || kpiRegionOfCity(city);
      audit['全區'].total += 1;
      if (region && audit[region]) audit[region].total += 1;
    }
    return audit;
  }

  /**
   * 公會良率分子：意見去重；審件意見還須對到當月起租案（leaseCodes）。
   * 寄居蟹轉銜案的意見一併計入。
   */
  function opinionsForGuildQuality(opinions, opts) {
    let list = dedupeOpinionsByCase(opinions || []);
    const leaseCodes = opts?.leaseCodes;
    list = list.filter((o) => {
      if (o.kind !== 'case') return true;
      if (leaseCodes) {
        const code = opinionCaseCode(o.caseNo);
        if (!code || !leaseCodes.has(code)) return false;
      }
      return true;
    });
    return list;
  }

  function applyAuditErrors(audit, roster, opinions, opts) {
    const errors = opinionsForGuildQuality(opinions, opts).map((o) => ({
      ...o,
      area: o.region || (o.kind === 'case' ? kpiRegionOfCaseNo(o.caseNo) : '')
    }));
    for (const o of errors) {
      const bucket = o.kind === 'roster' ? roster : audit;
      bucket['全區'].err += 1;
      if (o.area && bucket[o.area]) bucket[o.area].err += 1;
    }
    return errors;
  }

  function kpiQuality(r04, r09, cases, opinions, opts) {
    const regions = ['全區', ...KPI_REGIONS];
    const blank = () => Object.fromEntries(regions.map((g) => [g, { total: 0, err: 0 }]));
    const roster = blank();
    let audit = blank();
    for (const d of [r04, r09]) {
      for (const [region, , , n] of d?.rows || []) {
        if (roster[region]) roster[region].total += n;
        roster['全區'].total += n;
      }
    }
    if (opts?.leaseRows?.length) {
      audit = auditTotalsFromLeaseRows(opts.leaseRows, opts.period);
    } else {
      for (const [region, , n] of cases?.rows || []) {
        audit['全區'].total += n;
        if (audit[region]) audit[region].total += n;
      }
    }
    const errors = applyAuditErrors(audit, roster, opinions, opts);
    return { roster, audit, errors };
  }

  /**
   * 清冊快照＋即時公會意見 → 與 kpiQuality 相同形狀。
   * 審件總數優先用起租逐筆（opts.leaseRows）；否則快照 cases／liveCases。
   */
  function kpiQualityFromSnapshot(snap, opinions, liveCases, opts) {
    const regions = ['全區', ...KPI_REGIONS];
    const blank = () => Object.fromEntries(regions.map((g) => [g, { total: 0, err: 0 }]));
    const roster = blank();
    let audit = blank();
    const regTotals = snap?.totals?.region || {};
    let allRoster = Number(snap?.totals?.all?.total) || 0;
    if (!allRoster && Array.isArray(snap?.rows)) allRoster = snap.rows.length;
    roster['全區'].total = allRoster;
    for (const g of KPI_REGIONS) {
      const n = Number(regTotals[g]?.total) || 0;
      if (roster[g]) roster[g].total = n;
    }
    if (opts?.leaseRows?.length) {
      audit = auditTotalsFromLeaseRows(opts.leaseRows, opts.period);
    } else {
      const cases = snap?.cases?.rows ? snap.cases : liveCases;
      for (const [region, , n] of cases?.rows || []) {
        audit['全區'].total += n;
        if (audit[region]) audit[region].total += n;
      }
      if (!audit['全區'].total && snap?.cases?.total) audit['全區'].total = Number(snap.cases.total) || 0;
    }
    const errors = applyAuditErrors(audit, roster, opinions, opts);
    return {
      roster,
      audit,
      errors,
      snapMeta: {
        builtAt: snap?.builtAt || '',
        partial: !!snap?.partial,
        unresolved: snap?.unresolved || null,
        source: snap?.source || null
      }
    };
  }

  /** 人力明細的地區 → KPI 地區（舊資料寫「大台北」的算在台北） */
  function kpiRegionOfStaff(region) {
    const s = String(region || '').trim();
    if (s === '大台北') return '台北';
    return KPI_REGIONS.includes(s) ? s : '';
  }

  /**
   * 第一階段以上達成率：在職正職行政中點數 ≥ 第一階段的人數。
   * col 'all' 用月累計（含表單校正）；col 為週序號時用業績月第一天累計到該週最後一天。
   * @returns get(region | '全區', col) → { hit, total, names:[{name, points}] } 或 null
   */
  function kpiStageReport(result, opts) {
    const byName = new Map(result.people.map((p) => [p.name, p]));
    const weeks = opts.weeks || [];
    const cells = new Map();
    const add = (g, col, name, points) => {
      const k = `${g}|${col}`;
      if (!cells.has(k)) cells.set(k, { hit: 0, total: 0, names: [] });
      const c = cells.get(k);
      c.total += 1;
      if (points >= STAGE_1) c.hit += 1;
      c.names.push({ name, points });
    };
    for (const s of opts.staff || []) {
      if (s.status !== '在職' || s.kind === '工讀生') continue;
      const p = byName.get(s.name);
      const region = kpiRegionOfStaff(s.region);
      const cols = [['all', p ? p.month.total : 0]];
      weeks.forEach((w, i) => {
        let pts = 0;
        if (p) for (const [date, t] of p.days) if (date <= w.end) pts += t.total;
        cols.push([i, pts]);
      });
      for (const [col, pts] of cols) {
        add('全區', col, s.name, pts);
        if (region) add(region, col, s.name, pts);
      }
    }
    return { get: (g, col) => cells.get(`${g}|${col}`) || null };
  }

  /** 縣市由北到南（東部與離島接在最後） */
  const CITY_ORDER = [
    '基隆市', '台北市', '新北市', '宜蘭縣', '桃園市', '新竹市', '新竹縣', '苗栗縣', '台中市', '彰化縣', '南投縣',
    '雲林縣', '嘉義市', '嘉義縣', '台南市', '高雄市', '屏東縣', '花蓮縣', '台東縣', '澎湖縣', '金門縣', '連江縣'
  ];

  function cityRank(city) {
    const i = CITY_ORDER.indexOf(city);
    return i < 0 ? CITY_ORDER.length : i;
  }

  function emptyDuration() {
    const t = { count: 0, sec: 0, avg: null, nodes: {} };
    for (const n of DURATION_NODES) t.nodes[n.key] = { count: 0, sec: 0, avg: null };
    return t;
  }

  function finishDuration(t) {
    t.avg = t.count ? t.sec / t.count : null;
    for (const n of Object.values(t.nodes)) n.avg = n.count ? n.sec / n.count : null;
    return t;
  }

  /**
   * 每人平均耗時（整體與各節點，單位秒）
   * @param opts { start, end, staff }
   */
  function durationReport(auditRows, opts) {
    const staffList = opts.staff || [];
    const active = new Set(staffList.filter(isOnDuty).map((s) => s.name));
    const inactive = new Set(staffList.filter((s) => s.status !== '在職').map((s) => s.name));
    const rosterReady = active.size > 0;
    const people = new Map();
    const cities = new Map();
    const all = emptyDuration();
    let missing = 0;
    for (const r of auditRows) {
      if (r.date < opts.start || r.date > opts.end) continue;
      const node = durationNode(r);
      if (!node) continue;
      const name = String(r.auditor || '').trim();
      if (!name || (inactive.has(name) && !active.has(name))) continue;
      const sec = r.duration == null ? NaN : Number(r.duration);
      if (!Number.isFinite(sec) || sec < 0) {
        missing += 1;
        continue;
      }
      if (!people.has(name)) {
        people.set(name, { name, group: !rosterReady || active.has(name) ? '行政' : '非行政', records: [], ...emptyDuration() });
      }
      const city = r.type === 'tenant' ? '' : cityOf(r.name) || '地址不明';
      people.get(name).records.push({ ...r, node, sec, city });
      const targets = [people.get(name), all];
      if (city) {
        if (!cities.has(city)) cities.set(city, { name: city, ...emptyDuration() });
        targets.push(cities.get(city));
      }
      for (const t of targets) {
        t.count += 1;
        t.sec += sec;
        t.nodes[node].count += 1;
        t.nodes[node].sec += sec;
      }
    }
    return {
      people: [...people.values()].map(finishDuration),
      cities: [...cities.values()].map(finishDuration),
      all: finishDuration(all),
      missing
    };
  }

  const LONG_SEC = 3600;
  /** 速度分只看通識節點（實價登錄是專案，件數多又只有少數人做，不列入） */
  const SPEED_SCORE_NODES = new Set(['obj', 'tenant', 'pre', 'rev', 'p4', 'p5', 'px']);
  /** 整體固定：點數 80%、審件 10%（速度 80%＋品質 20%）、客訴紀律 10% */
  const SCORE_DIMS = [
    { key: 'points', label: '點數產出', weight: 80 },
    { key: 'speed', label: '審核速度', weight: 8 },
    { key: 'quality', label: '審件品質', weight: 2 },
    { key: 'conduct', label: '客訴紀律', weight: 10 }
  ];
  const REVIEW_WEIGHT = 10;

  /** 審件那 10% 在速度、品質之間分：沒抽查全給速度、沒審核全給品質、兩者都沒有就 0 分；整體比例不變 */
  function scoreWeights(scores) {
    const hasSpeed = scores.speed != null;
    const hasQuality = scores.quality != null;
    const w = Object.fromEntries(SCORE_DIMS.map((d) => [d.key, d.weight]));
    if (!hasSpeed || !hasQuality) {
      w.speed = hasSpeed ? REVIEW_WEIGHT : 0;
      w.quality = hasQuality ? REVIEW_WEIGHT : 0;
    }
    return w;
  }

  function overallScore(scores) {
    if (scores.points == null) return null;
    const w = scoreWeights(scores);
    return SCORE_DIMS.reduce((s, d) => s + (scores[d.key] ?? 0) * w[d.key], 0) / 100;
  }

  function reviewScoreOf(scores) {
    const w = scoreWeights(scores);
    const sum = w.speed + w.quality;
    return sum ? ((scores.speed ?? 0) * w.speed + (scores.quality ?? 0) * w.quality) / sum : null;
  }
  /** 樣本太少時不判斷落後或亮點 */
  const MIN_SAMPLE = 3;

  /** 排名換算分數：比較對象中排在自己後面的比例（0–100，同值算一半）；沒有比較對象時給 50 */
  function percentile(mine, others, higherBetter) {
    if (!others.length) return 50;
    let beat = 0;
    for (const v of others) {
      if (v === mine) beat += 0.5;
      else if (higherBetter ? mine > v : mine < v) beat += 1;
    }
    return (beat / others.length) * 100;
  }

  /** values 需含自己（比較群組一定包含本人） */
  function rankAmong(mine, values, higherBetter) {
    return 1 + values.filter((v) => (higherBetter ? v > mine : v < mine)).length;
  }

  function gradeOf(score) {
    if (score == null) return { grade: '-', label: '資料不足' };
    if (score >= 85) return { grade: 'A', label: '優秀' };
    if (score >= 70) return { grade: 'B', label: '良好' };
    if (score >= 50) return { grade: 'C', label: '普通' };
    return { grade: 'D', label: '待加強' };
  }

  function mean(arr) {
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  }

  function median(arr) {
    if (!arr.length) return null;
    const s = arr.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /** 名次落點：前 1/3 前段、後 1/3 後段 */
  function rankBand(rank, n) {
    if (!rank || !n) return '';
    const r = (rank - 1) / Math.max(1, n - 1);
    return r <= 1 / 3 ? '前段' : r >= 2 / 3 ? '後段' : '中段';
  }

  function pctText(d) {
    return `${Math.round(Math.abs(d) * 100)}%`;
  }

  /**
   * 個人綜合評等：點數、各節點耗時、抽查良率、客訴懲處，跟行政同仁比較。
   * 比較對象＝人力明細在職正職（不含工讀生）；耗時的「全體平均」與耗時分頁相同。
   * @param opts { name, staff, checks, incidents, weeks:[{start,end}] }
   */
  function personProfile(result, dur, opts) {
    const name = opts.name;
    const staffList = opts.staff || [];
    const active = staffList.filter(isOnDuty);
    const peerNames = active.length
      ? active.filter((s) => s.kind !== '工讀生').map((s) => s.name)
      : result.people.filter((p) => p.group === '行政').map((p) => p.name);
    const group = peerNames.includes(name) ? peerNames : [...peerNames, name];
    const others = group.filter((n) => n !== name);
    const byName = new Map(result.people.map((p) => [p.name, p]));
    const durByName = new Map(dur.people.map((p) => [p.name, p]));
    const me = byName.get(name);
    const meDur = durByName.get(name);
    const info = staffList.find((s) => s.name === name) || {};
    const month = (n) => byName.get(n)?.month || emptyTally();
    const activeDays = (n) => [...(byName.get(n)?.days.values() || [])].filter((t) => t.total > 0).length;

    const myPoints = month(name).total;
    const groupPoints = group.map((n) => month(n).total);
    const myDays = activeDays(name);
    const groupDays = group.map(activeDays);
    const perDay = (n) => {
      const d = activeDays(n);
      return d ? month(n).total / d : null;
    };
    const groupPerDay = group.map(perDay).filter((v) => v != null);
    const points = {
      total: myPoints,
      auto: month(name).auto,
      manual: otherManual(month(name)),
      opinion: opinionPoints(month(name)),
      adjust: month(name).adjust || 0,
      stage: stageOf(myPoints),
      toNext: myPoints < STAGE_1 ? STAGE_1 - myPoints : myPoints < STAGE_2 ? STAGE_2 - myPoints : 0,
      nextLabel: myPoints < STAGE_1 ? '第一階段' : myPoints < STAGE_2 ? '第二階段' : '',
      avg: mean(groupPoints),
      max: groupPoints.length ? Math.max(...groupPoints) : 0,
      rank: rankAmong(myPoints, groupPoints, true),
      n: group.length,
      days: myDays,
      avgDays: mean(groupDays),
      perDay: perDay(name),
      avgPerDay: mean(groupPerDay)
    };

    const itemRow = (key, label, get) => {
      const mine = get(name);
      const all = group.map(get);
      const doers = all.filter((v) => v > 0);
      return {
        key,
        label,
        mine,
        avg: mean(all),
        doersAvg: mean(doers),
        doers: doers.length,
        rank: mine > 0 ? rankAmong(mine, doers, true) : null
      };
    };
    const items = [
      ...AUTO_ITEMS.map((i) => itemRow(i.key, i.label, (n) => month(n).counts[i.key] || 0)),
      ...OPINION_ITEMS.map((i) => itemRow(`op-${i.kind}`, i.label, (n) => month(n).manualCounts[i.key] || 0)),
      itemRow('manual', '人工計點（點）', (n) => otherManual(month(n)))
    ];

    const durPeers = group.map((n) => durByName.get(n)).filter(Boolean);
    const myRecords = meDur?.records || [];
    const longOf = (recs) => recs.filter((r) => r.sec >= LONG_SEC).length;
    const nodes = DURATION_NODES.map((n) => {
      const mine = meDur?.nodes[n.key] || { count: 0, avg: null };
      const base = dur.all.nodes[n.key];
      const recs = myRecords.filter((r) => r.node === n.key);
      const peerAvgs = durPeers.filter((p) => p.nodes[n.key].count).map((p) => p.nodes[n.key].avg);
      const otherAvgs = durPeers.filter((p) => p.name !== name && p.nodes[n.key].count).map((p) => p.nodes[n.key].avg);
      return {
        key: n.key,
        label: n.label,
        scored: SPEED_SCORE_NODES.has(n.key),
        count: mine.count,
        avg: mine.avg,
        base: base.avg,
        mid: median(peerAvgs),
        baseCount: base.count,
        diff: mine.avg != null && base.avg ? (mine.avg - base.avg) / base.avg : null,
        score: mine.count ? percentile(mine.avg, otherAvgs, false) : null,
        rank: mine.count ? rankAmong(mine.avg, peerAvgs, false) : null,
        n: peerAvgs.length,
        max: recs.length ? Math.max(...recs.map((r) => r.sec)) : null,
        min: recs.length ? Math.min(...recs.map((r) => r.sec)) : null,
        long: longOf(recs)
      };
    }).filter((n) => n.count || n.baseCount);
    const overallPeers = durPeers.filter((p) => p.count).map((p) => p.avg);
    const allRecords = dur.people.flatMap((p) => p.records);
    const actionCount = (recs) => {
      const m = {};
      for (const r of recs) m[r.action || '其他'] = (m[r.action || '其他'] || 0) + 1;
      return m;
    };
    const speed = {
      count: meDur?.count || 0,
      avg: meDur?.avg ?? null,
      base: dur.all.avg,
      diff: meDur?.avg != null && dur.all.avg ? (meDur.avg - dur.all.avg) / dur.all.avg : null,
      rank: meDur?.count ? rankAmong(meDur.avg, overallPeers, false) : null,
      n: overallPeers.length,
      long: longOf(myRecords),
      longRate: myRecords.length ? longOf(myRecords) / myRecords.length : null,
      baseLongRate: allRecords.length ? longOf(allRecords) / allRecords.length : null,
      actions: actionCount(myRecords),
      baseActions: actionCount(allRecords),
      slowest: myRecords.slice().sort((a, b) => b.sec - a.sec).slice(0, 5)
    };

    const sumFor = (list, n, f) => list.filter((x) => x.name === n).reduce((s, x) => s + (Number(x[f]) || 0), 0);
    const checks = opts.checks || [];
    const incidents = opts.incidents || [];
    const rateOf = (n) => {
      const c = sumFor(checks, n, 'checked');
      return c ? sumFor(checks, n, 'correct') / c : null;
    };
    const groupChecked = group.reduce((s, n) => s + sumFor(checks, n, 'checked'), 0);
    const groupCorrect = group.reduce((s, n) => s + sumFor(checks, n, 'correct'), 0);
    const rates = group.map(rateOf).filter((v) => v != null);
    const myRate = rateOf(name);
    const pens = incidents.filter((x) => x.name === name).map((x) => x.penalty);
    const quality = {
      checked: sumFor(checks, name, 'checked'),
      correct: sumFor(checks, name, 'correct'),
      rate: myRate,
      baseRate: groupChecked ? groupCorrect / groupChecked : null,
      rank: myRate != null ? rankAmong(myRate, rates, true) : null,
      n: rates.length,
      complaints: sumFor(incidents, name, 'complaints'),
      avgComplaints: mean(group.map((n) => sumFor(incidents, n, 'complaints'))),
      penalty: pens.includes('大過') ? '大過' : pens.includes('小過') ? '小過' : '無',
      incidents: incidents.filter((x) => x.name === name)
    };

    const weeks = (opts.weeks || []).map((w) => {
      const sumWeek = (n) => {
        let s = 0;
        for (const [d, t] of byName.get(n)?.days || []) if (d >= w.start && d <= w.end) s += t.total;
        return s;
      };
      return { ...w, mine: sumWeek(name), avg: mean(group.map(sumWeek)) };
    });

    const speedNodes = nodes.filter((n) => n.count);
    const scoredNodes = speedNodes.filter((n) => n.scored);
    const speedScore = scoredNodes.length ? mean(scoredNodes.map((n) => n.score)) : null;
    const scores = {
      points: percentile(myPoints, others.map((n) => month(n).total), true),
      speed: speedScore,
      quality: myRate == null ? null : Math.max(0, Math.min(100, ((myRate - 0.8) / 0.2) * 100)),
      conduct: Math.max(0, 100 - quality.complaints * 15 - (quality.penalty === '大過' ? 80 : quality.penalty === '小過' ? 40 : 0))
    };
    const score = overallScore(scores);

    const weak = [];
    const strong = [];
    const fmt = formatDuration;
    for (const n of scoredNodes) {
      if (n.count < MIN_SAMPLE || n.n < 3) continue;
      const s = Math.round(n.score);
      const place = `同節點第 ${n.rank}／${n.n} 名（${rankBand(n.rank, n.n)}）`;
      const vsMid = n.mid == null ? '' : n.avg > n.mid ? `，比同仁中位數 ${fmt(n.mid)} 慢 ${fmt(n.avg - n.mid)}` : n.avg < n.mid ? `，比同仁中位數 ${fmt(n.mid)} 快 ${fmt(n.mid - n.avg)}` : '，跟同仁中位數差不多';
      const where = `（${n.count} 件）`;
      if (n.score < 35) weak.push({ level: 'bad', area: '審核速度', gap: (50 - n.score) / 50, text: `${n.label}平均 ${fmt(n.avg)}${vsMid}，${place}，速度分 ${s}${where}` });
      else if (n.score < 50) weak.push({ level: 'warn', area: '審核速度', gap: (50 - n.score) / 50, text: `${n.label}平均 ${fmt(n.avg)}${vsMid}，${place}，比多數人慢一點${where}` });
      else if (n.score >= 75) strong.push({ area: '審核速度', gap: (n.score - 50) / 50, text: `${n.label}平均 ${fmt(n.avg)}${vsMid}，${place}，速度分 ${s}${where}` });
    }
    if (points.avg) {
      const d = (myPoints - points.avg) / points.avg;
      const where = `（第 ${points.rank}／${points.n} 名）`;
      if (d <= -0.15) weak.push({ level: 'bad', area: '點數產出', gap: -d, text: `月累積 ${myPoints} 點，比行政平均 ${points.avg.toFixed(1)} 點少 ${pctText(d)}${where}` });
      else if (d < 0) weak.push({ level: 'warn', area: '點數產出', gap: -d, text: `月累積 ${myPoints} 點，略低於行政平均 ${points.avg.toFixed(1)} 點${where}` });
      else if (d >= 0.15) strong.push({ area: '點數產出', gap: d, text: `月累積 ${myPoints} 點，比行政平均多 ${pctText(d)}${where}` });
    }
    if (points.avgDays && myDays < points.avgDays * 0.85) {
      weak.push({ level: 'warn', area: '點數產出', gap: 1 - myDays / points.avgDays, text: `有點數的天數 ${myDays} 天，行政平均 ${points.avgDays.toFixed(1)} 天` });
    }
    if (points.perDay != null && points.avgPerDay && points.perDay < points.avgPerDay * 0.85) {
      weak.push({ level: 'warn', area: '點數產出', gap: 1 - points.perDay / points.avgPerDay, text: `有上班的日子平均每天 ${points.perDay.toFixed(1)} 點，行政平均 ${points.avgPerDay.toFixed(1)} 點` });
    }
    for (const it of items) {
      if (it.mine < MIN_SAMPLE || !it.doersAvg || it.doers < 2) continue;
      const d = (it.mine - it.doersAvg) / it.doersAvg;
      if (d <= -0.15) weak.push({ level: 'warn', area: '點數產出', gap: -d, text: `${it.label} ${it.mine}，有做這項的 ${it.doers} 人平均 ${it.doersAvg.toFixed(1)}（第 ${it.rank}／${it.doers} 名）` });
      else if (d >= 0.15) strong.push({ area: '點數產出', gap: d, text: `${it.label} ${it.mine}，有做這項的人平均 ${it.doersAvg.toFixed(1)}（第 ${it.rank}／${it.doers} 名）` });
    }
    if (myRate != null) {
      if (myRate < 0.9) weak.push({ level: 'bad', area: '審件品質', gap: 0.9 - myRate + 1, text: `審件良率 ${(myRate * 100).toFixed(1)}%，低於 90%（抽查 ${quality.checked} 件、正確 ${quality.correct} 件）` });
      else if (quality.baseRate != null && myRate < quality.baseRate) weak.push({ level: 'warn', area: '審件品質', gap: quality.baseRate - myRate, text: `審件良率 ${(myRate * 100).toFixed(1)}%，低於行政整體 ${(quality.baseRate * 100).toFixed(1)}%` });
      else if (myRate === 1 && quality.checked >= MIN_SAMPLE) strong.push({ area: '審件品質', gap: 1, text: `抽查 ${quality.checked} 件全部正確` });
    }
    if (quality.complaints) weak.push({ level: 'bad', area: '客訴紀律', gap: 2, text: `本業績月客訴 ${quality.complaints} 件` });
    if (quality.penalty !== '無') weak.push({ level: 'bad', area: '客訴紀律', gap: 3, text: `本業績月有${quality.penalty}` });
    if (speed.long >= 2 && speed.baseLongRate != null && speed.longRate > speed.baseLongRate * 1.5) {
      weak.push({ level: 'warn', area: '審核速度', gap: speed.longRate, text: `超過 1 小時的審核 ${speed.long} 筆（占 ${(speed.longRate * 100).toFixed(1)}%，全體 ${(speed.baseLongRate * 100).toFixed(1)}%），多半是開著案件沒有馬上送出` });
    }
    const levelOrder = { bad: 0, warn: 1 };
    weak.sort((a, b) => levelOrder[a.level] - levelOrder[b.level] || b.gap - a.gap);
    strong.sort((a, b) => b.gap - a.gap);

    const skills = SKILL_NODES.map((sk) => {
      const it = items.find((x) => x.key === sk.key);
      const nd = nodes.find((x) => x.key === sk.key);
      return {
        key: sk.key,
        label: sk.label,
        count: it.mine,
        reviews: nd?.count || 0,
        avg: nd?.avg ?? null,
        diff: nd?.diff ?? null,
        speedScore: nd?.score ?? null,
        speedRank: nd?.rank ?? null,
        speedN: nd?.n ?? 0,
        rank: it.rank,
        doers: it.doers
      };
    });
    const training = TRAINING_NODES.map((tn) =>
      tn.general
        ? { key: tn.key, label: tn.label, general: true, week: tn.week, project: tn.project }
        : { ...skills.find((s) => s.key === tn.key), week: tn.week, project: tn.project }
    );

    return {
      name,
      info,
      inGroup: peerNames.includes(name),
      group,
      groupSize: group.length,
      skills,
      training,
      score,
      ...gradeOf(score),
      scores,
      dims: SCORE_DIMS,
      weights: scoreWeights(scores),
      points,
      items,
      nodes,
      speed,
      quality,
      weeks,
      weak,
      strong
    };
  }

  /** 地區承接率：案件依地址縣市分區；房客審核沒有地址，改用房客管理查到的縣市 */
  const TAKEUP_ITEMS = [
    { key: 'obj', label: '物審' },
    { key: 'tenant', label: '房審' },
    { key: 'pre', label: '預審' },
    { key: 'rev', label: '複審' },
    { key: 'p4', label: '四期產編' },
    { key: 'p5', label: '五期產編' },
    { key: 'repair', label: '修繕' },
    { key: 'lvr', label: '實價登錄' }
  ];
  const TAKEUP_AREAS = [
    { name: '北區', regions: [['大台北', ['台北市', '新北市', '基隆市']], ['桃園', ['桃園市']], ['宜蘭', ['宜蘭縣']], ['新竹', ['新竹市', '新竹縣']], ['苗栗', ['苗栗縣']]] },
    { name: '中區', regions: [['台中', ['台中市']], ['彰化', ['彰化縣']], ['南投', ['南投縣']], ['雲林', ['雲林縣']]] },
    { name: '南區', regions: [['嘉義', ['嘉義市', '嘉義縣']], ['台南', ['台南市']], ['高雄', ['高雄市']], ['屏東', ['屏東縣']]] },
    { name: '東部及離島', regions: [['花蓮', ['花蓮縣']], ['台東', ['台東縣']], ['澎湖', ['澎湖縣']], ['金門', ['金門縣']], ['連江', ['連江縣']]] }
  ];
  const TAKEUP_REGION_OF_CITY = new Map(TAKEUP_AREAS.flatMap((a) => a.regions.flatMap(([r, cities]) => cities.map((c) => [c, r]))));
  /** 人力明細部別分成台北／新北／基隆時，歸到承接率的「大台北」 */
  const STAFF_REGION_GROUP = { 台北: '大台北', 新北: '大台北', 基隆: '大台北' };
  const takeupRegionOfStaff = (region) => STAFF_REGION_GROUP[region] || region;

  /** 個人明細誰能看誰：預設只看自己；以下名單可看全部或整區（依人力明細的部別） */
  const VIEW_ALL = new Set(['簡為倢', '邱奕棋', '黃怡婷']);
  const VIEW_AREA = new Map([
    ['侯思廷', '北區'],
    ['童翊桓', '中區'],
    ['李芷琳', '南區']
  ]);
  /** 唯讀看全部點數明細（T-212 處長：「總經理室劉毅威幫我開可以看點數表明細」）：
   *  只開「看」所有人的點數明細與個人績效，不含任何修改權（不進 VIEW_ALL，isSupervisor／canEditProject／canSpotCheck 都不受影響） */
  const VIEW_DETAIL_ALL = new Set(['劉毅威']);

  function areaOfRegion(region) {
    const r0 = takeupRegionOfStaff(region);
    return TAKEUP_AREAS.find((a) => a.regions.some(([r]) => r === r0))?.name || '';
  }

  function isSupervisor(name) {
    return VIEW_ALL.has(String(name || '').trim());
  }

  function canViewPerson(viewer, target, staff) {
    const me = String(viewer || '').trim();
    const who = String(target || '').trim();
    if (!me || !who) return false;
    if (me === who || VIEW_ALL.has(me)) return true;
    if (VIEW_DETAIL_ALL.has(me)) return true; // 唯讀：只能看，不含修改權
    const area = VIEW_AREA.get(me);
    if (!area) return false;
    const s = (staff || []).find((x) => x.name === who);
    return !!s && areaOfRegion(s.region) === area;
  }

  /** 小組長抽查：VIEW_ALL 可抽每一組；VIEW_AREA 的人只能抽自己那組（與 Supabase admin_points_spot_draw_save 一致） */
  function spotLeadersFor(viewer, leaders) {
    const me = String(viewer || '').trim();
    if (VIEW_ALL.has(me)) return leaders.slice();
    return VIEW_AREA.has(me) ? leaders.filter((l) => l === me) : [];
  }

  function canSpotCheck(viewer) {
    const me = String(viewer || '').trim();
    return VIEW_ALL.has(me) || VIEW_AREA.has(me);
  }

  /** 各組長管的區（北中南）：依組員（在職、非工讀生）的部別推算；部別與縣市再補上該區 KPI 地區（例：中區沒有南投組員也算南投） */
  function leaderScopes(staff) {
    const areaOf = new Map(TAKEUP_AREAS.flatMap((a) => a.regions.map(([r, cities]) => [r, { area: a.name, cities }])));
    const areaRank = (a) => {
      const i = TAKEUP_AREAS.findIndex((x) => x.name === a);
      return i < 0 ? 99 : i;
    };
    const map = new Map();
    for (const s of staff || []) {
      if (!s.leader || s.status !== '在職' || s.kind === '工讀生') continue;
      if (!map.has(s.leader)) map.set(s.leader, { leader: s.leader, members: 0, regions: new Set() });
      const g = map.get(s.leader);
      g.members += 1;
      if (s.region) g.regions.add(s.region);
    }
    return [...map.values()]
      .map((g) => {
        const staffRegions = [...g.regions];
        const known = staffRegions.map((r) => areaOf.get(takeupRegionOfStaff(r))).filter(Boolean);
        const areas = [...new Set(known.map((k) => k.area))].sort((a, b) => areaRank(a) - areaRank(b));
        const kpiRegions = kpiRegionsOfAreas(areas);
        const regions = [...new Set([...staffRegions, ...kpiRegions])].sort((a, b) => regionRank(a) - regionRank(b));
        const staffCities = new Set(known.flatMap((k) => k.cities));
        const cities = TAKEUP_AREAS.filter((a) => areas.includes(a.name))
          .flatMap((a) => a.regions.flatMap(([, list]) => list))
          .filter((c) => staffCities.has(c) || kpiRegions.includes(kpiRegionOfCity(c)))
          .map((c, i) => [c, KPI_REGIONS.indexOf(kpiRegionOfCity(c)), i])
          .sort((a, b) => (a[1] < 0 ? 99 : a[1]) - (b[1] < 0 ? 99 : b[1]) || a[2] - b[2])
          .map(([c]) => c);
        return { leader: g.leader, members: g.members, regions, areas, cities };
      })
      .sort((a, b) => areaRank(a.areas[0]) - areaRank(b.areas[0]) || a.leader.localeCompare(b.leader, 'zh-Hant'));
  }

  /**
   * 區主管：人力明細的營業處（北一處、中二處、南投一處…）依「處」前面的地名歸區；高雄獨立一區。
   * heads＝營業處地名（例：竹一處＝竹、南投一處＝南投），只管特定處就寫到處號（例：南一）；
   * regions／cities＝該區的 KPI 地區與縣市（應繳件數、KPI 表用）。同一區可以有多位區主管。
   */
  const AREA_MANAGERS = [
    { manager: '郭涵菲', area: '北區', heads: ['北', '基', '宜'], regions: ['台北', '新北', '基隆', '宜蘭'], cities: ['台北市', '新北市', '基隆市', '宜蘭縣'] },
    {
      manager: '林敬國',
      area: '中區',
      heads: ['桃', '竹', '中', '彰', '投', '南投', '嘉'],
      regions: ['桃園', '新竹', '台中', '彰化', '南投', '嘉義'],
      cities: ['桃園市', '新竹市', '新竹縣', '台中市', '彰化縣', '南投縣', '嘉義市', '嘉義縣']
    },
    { manager: '葉芮恩', area: '南區', heads: ['南一'], regions: ['台南'], cities: ['台南市'] },
    { manager: '葉建志', area: '南區', heads: ['南二'], regions: ['台南'], cities: ['台南市'] },
    { manager: '林昕伶', area: '高雄', heads: ['高', '屏'], regions: ['高雄'], cities: ['高雄市'] }
  ];
  const OFFICE_NUM = '一二三四五六七八九十';

  /** 「北三處 北四處」這種一人兼兩處的寫法統一成「北三處・北四處」；星鴻的處別代碼不顯示（「高一處 (K1)」→「高一處」） */
  function officeName(office) {
    return String(office || '')
      .replace(/[（(［\[【][^）)］\]】]*[）)］\]】]/g, ' ')
      .replace(/[A-Za-z0-9]+/g, ' ')
      .trim()
      .split(/[\s、,，/／・\-－]+/)
      .filter(Boolean)
      .join('・');
  }

  /** 營業處地名與處號：南投一處 → { head: '南投', num: 0 }；不是「○○處」回傳 null */
  function officeParts(office) {
    const m = officeName(office).match(/^(.{1,2}?)([一二三四五六七八九十]+)處/);
    return m ? { head: m[1], unit: m[1] + m[2], num: OFFICE_NUM.indexOf(m[2][0]) } : null;
  }

  /** 區主管設定裡對到這個處的位置（先比處號，例：南一；再比地名，例：南） */
  function headIndex(m, p) {
    const i = m.heads.indexOf(p.unit);
    return i >= 0 ? i : m.heads.indexOf(p.head);
  }

  /** 營業處 → 區主管設定；租賃管理部、工讀生、駐府人員等不是「○○處」的回傳 null */
  function officeArea(office) {
    const p = officeParts(office);
    return p ? AREA_MANAGERS.find((m) => headIndex(m, p) >= 0) || null : null;
  }

  function officeRank(office) {
    const p = officeParts(office);
    const m = officeArea(office);
    if (!p || !m) return 999999;
    return AREA_MANAGERS.indexOf(m) * 10000 + headIndex(m, p) * 100 + p.num;
  }

  /** 各區主管轄下：在職、非工讀生、營業處對得到的行政（names）與各營業處 */
  function areaScopes(staff) {
    return AREA_MANAGERS.map((m) => {
      const list = (staff || []).filter((s) => isOnDuty(s) && s.kind !== '工讀生' && officeArea(s.office) === m);
      const offices = [...new Set(list.map((s) => officeName(s.office)))].sort((a, b) => officeRank(a) - officeRank(b));
      return { ...m, names: list.map((s) => s.name), members: list.length, offices };
    });
  }

  /** 區主管週月報：weeklyReport 的列依營業處加總（營業處對不到區主管的不列） */
  function officeReport(rows) {
    const map = new Map();
    for (const r of rows) {
      const m = officeArea(r.office);
      if (!m) continue;
      const key = officeName(r.office);
      if (!map.has(key)) {
        map.set(key, {
          office: key, area: m.area, manager: m.manager, members: 0, names: [], weekPoints: 0, points: 0,
          stage1: 0, stage2: 0, bonus: 0, bonusPending: false, checked: 0, correct: 0, complaints: 0, penalized: 0
        });
      }
      const o = map.get(key);
      o.members += 1;
      o.names.push(r.name);
      o.weekPoints += r.weekPoints;
      o.points += r.points;
      if (r.stage >= 1) o.stage1 += 1;
      if (r.stage >= 2) o.stage2 += 1;
      o.bonus += r.bonusPending ? 0 : r.bonus;
      if (r.bonusPending) o.bonusPending = true;
      o.checked += r.checked;
      o.correct += r.correct;
      o.complaints += r.complaints;
      if (r.penalty !== '無') o.penalized += 1;
    }
    return [...map.values()]
      .map((o) => ({ ...o, avg: o.members ? o.points / o.members : 0, stageRate: o.members ? o.stage1 / o.members : null, rate: o.checked ? o.correct / o.checked : null }))
      .sort((a, b) => officeRank(a.office) - officeRank(b.office));
  }

  /** T-258 AI承接率的審核人判斷：與前台 admin-points.js 的 AI 判斷相同（姓名去前後空白、忽略大小寫後比對） */
  function isAiReviewer(name) {
    return String(name ?? '').trim().toLowerCase() === 'ai robot';
  }

  /** 承接率週別：業績月第一天起算，每週到星期五為止（週六～週五） */
  function takeupWeeks(range) {
    const out = [];
    for (let s = range.start; s <= range.end; ) {
      const d = new Date(s + 'T00:00:00');
      const e = addDays(s, (5 - d.getDay() + 7) % 7);
      const end = e < range.end ? e : range.end;
      out.push({ start: s, end });
      s = addDays(end, 1);
    }
    return out;
  }

  /**
   * 各地區行政承接率：行＝人力明細上的人（含已離職、工讀生）審核，非＝其他人審核。
   * 案件判定、去重與點數表相同；解約不列入。
   * 每筆另計入「全區」（含分不到地區的案件）。
   * AI承接率（T-258）：同一批案件中審核人為 AI（isAiReviewer：姓名去空白、忽略大小寫）的件數 ÷ 同一個總件數；
   * 只看審核人姓名，不看人力明細，行／非的判定完全不變（ai 是另外累加的計數）。
   * @param opts { start, end, staff, expenses, tenantCities: Map(房客 targetId → 縣市), regionOf?: 縣市 → 地區 }
   */
  function takeupReport(auditRows, opts) {
    const tenantCities = opts.tenantCities || new Map();
    const regionOf = opts.regionOf || ((city) => TAKEUP_REGION_OF_CITY.get(city));
    const staff = (opts.staff || []).map((s) => ({ ...s, status: '在職' }));
    const res = compute(auditRows, { start: opts.start, end: opts.end, staff, manual: [], expenses: opts.expenses || [], terminations: [] });
    const weeks = takeupWeeks(opts);
    const items = new Set(TAKEUP_ITEMS.map((i) => i.key));
    const cells = new Map();
    const outsiders = new Map();
    const unplaced = { tenant: 0, noAddress: 0 };
    const cell = (k) => {
      if (!cells.has(k)) cells.set(k, { local: 0, other: 0, ai: 0 });
      return cells.get(k);
    };
    for (const p of res.people) {
      const local = p.group === '行政';
      const ai = isAiReviewer(p.name);
      for (const r of p.records) {
        if (!items.has(r.item)) continue;
        const city = r.item === 'tenant' ? tenantCities.get(String(r.targetId)) || '' : cityOf(r.name);
        const region = regionOf(city);
        const w = weeks.findIndex((x) => r.date >= x.start && r.date <= x.end);
        const add = (g) => {
          for (const col of [w, 'all']) {
            for (const item of [r.item, 'total']) {
              const c = cell(`${g}|${item}|${col}`);
              c[local ? 'local' : 'other'] += 1;
              if (ai) c.ai += 1;
            }
          }
        };
        add('全區');
        if (!region) {
          unplaced[r.item === 'tenant' ? 'tenant' : 'noAddress'] += 1;
          continue;
        }
        add(region);
        if (!local) {
          if (!outsiders.has(region)) outsiders.set(region, new Map());
          const m = outsiders.get(region);
          m.set(p.name, (m.get(p.name) || 0) + 1);
        }
      }
    }
    const get = (region, item, col) => {
      const c = cells.get(`${region}|${item}|${col}`);
      if (!c) return null;
      const total = c.local + c.other;
      return { local: c.local, other: c.other, ai: c.ai, total, rate: total ? c.local / total : null, aiRate: total ? c.ai / total : null };
    };
    const areas = TAKEUP_AREAS.map((a) => ({
      name: a.name,
      regions: a.regions.map(([r]) => r).filter((r) => cells.has(`${r}|total|all`))
    })).filter((a) => a.regions.length);
    return {
      weeks,
      areas,
      items: TAKEUP_ITEMS,
      get,
      unplaced,
      outsiders: new Map([...outsiders].map(([r, m]) => [r, [...m.entries()].sort((a, b) => b[1] - a[1])]))
    };
  }

  /**
   * 房客審核者地區：房審沒有地址，依房客管理查到的縣市分區；列出每位審核人的房審落在哪些地區。
   * @param opts { start, end, staff, tenantCities: Map(房客 targetId → 縣市) }
   */
  function tenantReviewerReport(auditRows, opts) {
    const tenantCities = opts.tenantCities || new Map();
    const staffNames = new Set((opts.staff || []).map((s) => s.name));
    const staff = (opts.staff || []).map((s) => ({ ...s, status: '在職' }));
    const res = compute(auditRows, { start: opts.start, end: opts.end, staff, manual: [], expenses: [], terminations: [] });
    const rows = [];
    for (const p of res.people) {
      const recs = p.records.filter((r) => r.item === 'tenant');
      if (!recs.length) continue;
      const regions = new Map();
      let unknown = 0;
      for (const r of recs) {
        const region = TAKEUP_REGION_OF_CITY.get(tenantCities.get(String(r.targetId)) || '');
        if (!region) unknown += 1;
        else regions.set(region, (regions.get(region) || 0) + 1);
      }
      const list = [...regions.entries()].sort((a, b) => b[1] - a[1] || regionRank(a[0]) - regionRank(b[0]));
      rows.push({ name: p.name, isStaff: staffNames.has(p.name), total: recs.length, regions: list, main: list[0]?.[0] || '', unknown });
    }
    rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh-Hant'));
    return { rows, total: rows.reduce((s, r) => s + r.total, 0), unknown: rows.reduce((s, r) => s + r.unknown, 0) };
  }

  /** 行政每週進度：北中南三區，正職在職行政每週的累積點數（業績月第一天起）與當週抽查良率 */
  const PROGRESS_AREAS = ['北區', '中區', '南區'];
  function weeklyProgress(result, opts) {
    const byName = new Map(result.people.map((p) => [p.name, p]));
    const weeks = opts.weeks || [];
    const asOf = opts.asOf || result.end;
    const rows = (opts.staff || [])
      .filter((s) => isOnDuty(s) && s.kind !== '工讀生')
      .map((s) => {
        const p = byName.get(s.name);
        const cells = weeks.map((w) => {
          if (w.start > asOf) return null;
          const end = w.end < asOf ? w.end : asOf;
          let points = 0;
          if (p) for (const [d, t] of p.days) if (d <= end) points += t.total;
          let checked = 0;
          let correct = 0;
          for (const c of opts.checks || []) {
            if (c.name !== s.name || c.date < w.start || c.date > end) continue;
            checked += Number(c.checked) || 0;
            correct += Number(c.correct) || 0;
          }
          return { points, checked, correct, rate: checked ? correct / checked : null };
        });
        const last = cells.filter(Boolean).pop();
        const points = last ? last.points : 0;
        return {
          name: s.name,
          area: areaOfRegion(s.region) || '其他',
          region: s.region || '',
          hire: rocYearMonth(s.hireDate),
          project: s.project || '',
          points,
          stageLabel: stageLabel(stageOf(points)),
          weeks: cells
        };
      });
    const byPoints = (a, b) => b.points - a.points || a.name.localeCompare(b.name, 'zh-Hant');
    const names = [...PROGRESS_AREAS, ...new Set(rows.map((r) => r.area).filter((a) => !PROGRESS_AREAS.includes(a)))];
    const areas = names
      .map((name) => ({ name, rows: rows.filter((r) => r.area === name).sort((a, b) => regionRank(a.region) - regionRank(b.region) || byPoints(a, b)) }))
      .filter((a) => a.rows.length);
    return { weeks, asOf, areas, total: rows.length };
  }

  /** 系統作業效率：七個作業節點的完成次數、行政占比、耗時中位數與時間分布（耗時排除 0 秒） */
  const EFFICIENCY_NODES = DURATION_NODES.filter((n) => n.key !== 'px');
  function efficiencyReport(auditRows, opts) {
    const admin = new Set((opts.staff || []).flatMap((s) => [s.name, s.leader]).filter(Boolean));
    const seen = new Set();
    const nodes = new Map(EFFICIENCY_NODES.map((n) => [n.key, { key: n.key, label: n.label, count: 0, secs: [] }]));
    const out = { start: opts.start, end: opts.end, total: 0, local: 0, other: 0, zero: 0, under10: 0, timed: 0, lastTime: '' };
    for (const r of auditRows) {
      if (r.date < opts.start || r.date > opts.end) continue;
      if (r.id != null) {
        const k = `${r.type}|${r.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
      }
      const n = nodes.get(durationNode(r));
      if (!n) continue;
      out.total += 1;
      n.count += 1;
      if (admin.has(String(r.auditor || '').trim())) out.local += 1;
      else out.other += 1;
      if (r.time && r.time > out.lastTime) out.lastTime = r.time;
      const sec = r.duration == null || r.duration === '' ? NaN : Number(r.duration);
      if (!Number.isFinite(sec) || sec < 0) continue;
      if (sec === 0) {
        out.zero += 1;
        continue;
      }
      if (sec < 10) out.under10 += 1;
      n.secs.push(sec);
    }
    out.nodes = [...nodes.values()].map((n) => {
      const t = n.secs.length;
      const share = (f) => (t ? n.secs.filter(f).length / t : null);
      return {
        key: n.key,
        label: n.label,
        count: n.count,
        timed: t,
        median: median(n.secs),
        under5: share((s) => s < 300),
        mid: share((s) => s >= 300 && s < 1800),
        over30: share((s) => s >= 1800)
      };
    });
    out.timed = out.nodes.reduce((s, n) => s + n.timed, 0);
    out.localRate = out.total ? out.local / out.total : null;
    return out;
  }

  function formatDuration(sec) {
    if (sec == null || !Number.isFinite(sec)) return '';
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h) return `${h} 時 ${m} 分`;
    if (m) return `${m} 分 ${r} 秒`;
    return `${r} 秒`;
  }

  return {
    AUTO_ITEMS,
    SKILL_NODES,
    TRAINING_NODES,
    TRAINING_WEEKS,
    TRAINING_PROJECTS,
    VIDEO_COURSES,
    EXAM_COURSES,
    PRACTICE_COURSES,
    TRAINING_TESTERS,
    isOnDuty,
    trainingState,
    courseScores,
    DURATION_NODES,
    durationNode,
    durationReport,
    personProfile,
    scoreWeights,
    overallScore,
    reviewScoreOf,
    formatDuration,
    rankBand,
    cityOf,
    KPI_REGIONS,
    KPI_CASE_LETTER,
    opinionCaseCode,
    canonicalOpinionCaseNo,
    kpiRegionOfCaseNo,
    kpiRegionOfCity,
    kpiErrRate,
    kpiQuality,
    kpiQualityFromSnapshot,
    isPeriod5CaseNo,
    opinionsForGuildQuality,
    isHermitCaseNo,
    isHermitLeaseRow,
    leaseInGuildAudit,
    leaseCodesForGuildAudit,
    auditTotalsFromLeaseRows,
    contractPeriod,
    OPINION_CATEGORIES,
    OPINION_AUDIT_STATUSES,
    OPINION_SYSTEM_PAPERS,
    isOpinionOtherCat,
    opinionOtherNote,
    formatOpinionOtherCat,
    opinionCatBucket,
    kpiRegionOfStaff,
    kpiRegionsOfAreas,
    kpiStageReport,
    cityRank,
    regionRank,
    leaderScopes,
    AREA_MANAGERS,
    officeName,
    officeArea,
    officeRank,
    areaScopes,
    officeReport,
    canViewPerson,
    isSupervisor,
    canSpotCheck,
    spotLeadersFor,
    weeksOf,
    perfWeeks,
    sumTally,
    weekRanking,
    takeupWeeks,
    takeupReport,
    isAiReviewer,
    tenantReviewerReport,
    PROGRESS_AREAS,
    weeklyProgress,
    EFFICIENCY_NODES,
    efficiencyReport,
    areaOfRegion,
    weeklyReport,
    estimateBonus,
    estimateBonusBreakdown,
    lvrMonthPoints,
    BONUS_LVR_MIN_POINTS,
    BONUS_PROJECT_LVR,
    eligibleAt,
    stageLabel,
    rocYearMonth,
    monthlyReport,
    MANUAL_ITEMS,
    REMOVED_MANUAL_ITEMS,
    OPINION_ITEMS,
    otherManual,
    opinionPoints,
    PROJECT_TASKS,
    PROJECT_SEP,
    parseProjects,
    formatProjects,
    projectTone,
    projectChipsHtml,
    canEditProject,
    STAGE_1,
    STAGE_2,
    classify,
    rowsFromPayload,
    perfMonthRange,
    perfMonthOf,
    FIRST_PERF_MONTH,
    beforeFirstPerf,
    stageOf,
    sheetTotals,
    isExcludedStaff,
    stripExcluded,
    dropExcludedRows,
    disableCreditOpts,
    lvrBackfillRows,
    lvrCreditsFromContracts,
    lvrProdOnlyRows,
    lvrFromRegistrarOf,
    lvrRowsFromPayload,
    computeMonthFromPayloads,
    RenewalEarly,
    RENEWAL_EARLY_FROM: RenewalEarly.START,
    fetchLvrRows,
    computePoints,
    compute,
    isoDate
  };
});
