/**
 * GitHub Pages 靜態版：Supabase 帳密登入（與 Render 相同 UI／共用帳號，不橋接 Express API）
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'skyfun-toolbox-auth-supabase-v1';
  const ID_PLACEHOLDER = '請與公司系統相同（身分證字號）';
  const ID_LETTER_CODES = [10, 11, 12, 13, 14, 15, 16, 17, 34, 18, 19, 20, 21, 22, 35, 23, 24, 25, 26, 27, 28, 29, 32, 30, 31, 33];

  function normId(v) {
    return String(v || '').replace(/\s/g, '').toUpperCase();
  }

  /** 身分證字號／新式居留證號（第二碼 1、2、8、9）含檢查碼 */
  function twIdOk(v) {
    const s = normId(v);
    if (!/^[A-Z][1289]\d{8}$/.test(s)) return false;
    const n = ID_LETTER_CODES[s.charCodeAt(0) - 65];
    let sum = Math.floor(n / 10) + (n % 10) * 9;
    for (let i = 1; i < 9; i++) sum += Number(s[i]) * (9 - i);
    return (sum + Number(s[9])) % 10 === 0;
  }

  /** 中文本名 2–4 字；原住民等姓名可用「·」分段（與資料庫 toolbox_real_name_ok 相同） */
  function realNameOk(v) {
    const s = String(v || '').replace(/\s/g, '');
    return /^[\u4e00-\u9fff]{2,4}$/.test(s) || /^[\u4e00-\u9fff]{1,10}([·‧・．][\u4e00-\u9fff]{1,10})+$/.test(s);
  }

  function maskId(v) {
    const s = String(v || '');
    return twIdOk(s) ? `${s.slice(0, 3)}****${s.slice(-3)}` : s;
  }

  let client = null;
  let session = null;
  let ready = false;
  let mode = 'login';

  function $(id) {
    return document.getElementById(id);
  }

  function loadStored() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    } catch {
      return null;
    }
  }

  function saveStored(data) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  function clearStored() {
    localStorage.removeItem(STORAGE_KEY);
  }

  function setGateMessage(msg, isError) {
    const el = $('toolbox-auth-msg');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
    el.classList.toggle('hidden', !msg);
  }

  function submitLabel() {
    if (mode === 'register') return '送出註冊申請';
    if (mode === 'forgot') return '重設密碼並登入';
    return '進入工具箱';
  }

  /** T-207：送出中按鈕文字（登入／申請／忘記密碼） */
  function submitLoadingLabel() {
    if (mode === 'register') return '申請中…';
    if (mode === 'forgot') return '處理中…';
    return '登入中…';
  }

  function setGateLoading(on, label) {
    const btn = $('toolbox-auth-submit');
    if (btn) {
      btn.disabled = on;
      btn.textContent = on ? (label || '連線中…') : submitLabel();
    }
  }

  function getConfig() {
    const c = window.SKYFUN_SUPABASE || {};
    return {
      url: String(c.url || '').trim().replace(/\/$/, ''),
      anonKey: String(c.anonKey || c.anon_key || '').trim()
    };
  }

  function ensureClient() {
    if (client) return client;
    const { url, anonKey } = getConfig();
    if (!url || !anonKey || /xxxx\.supabase/.test(url)) {
      throw new Error('請先設定 js/supabase-config.js');
    }
    if (!window.supabase?.createClient) throw new Error('Supabase SDK 未載入');
    /* T-207：全站共用單一 Supabase client（js/supabase-config.js）；舊版設定檔沒有 getSkyfunSupabase 時 fallback */
    const shared = typeof window.getSkyfunSupabase === 'function'
      ? window.getSkyfunSupabase()
      : window.supabase.createClient(url, anonKey); /* T-207 fallback */
    if (!shared) throw new Error('Supabase SDK 未載入');
    client = shared;
    return client;
  }

  function withTimeout(promise, ms, label) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label || '連線'}逾時，請稍後再試`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  /*
   * T-230：唯讀 RPC 共用＋背景讀取排程
   * - SHARE_RPCS：同一個 RPC 名稱＋相同參數，若相同請求的「底層」仍在進行（含 12 秒逾時後底層還在跑），
   *   直接共用同一個底層請求，不再送；底層結束就移除（不做跨時間快取）。每個呼叫端各自有 12 秒逾時、
   *   各自拿到一份資料複本（避免某模組改到另一模組的物件），錯誤訊息與原本 rpc() 相同。
   * - 非唯讀 RPC（寫入類）結束時清掉所有進行中的共用紀錄，之後的讀取一律重新送，不會拿到寫入前的結果。
   * - 底層請求登記在 rawInflight；背景排程（bg）用它判斷底層真正結束才釋放名額。
   */
  const SHARE_RPCS = new Set(['toolbox_notice_ack_mine', 'admin_org_get', 'admin_points_spot_notices']);
  /* 明確唯讀（結束時不清共用紀錄）：只是「不清」，判斷錯也只會讓共用變少，不影響寫入正確性 */
  const READ_ONLY_RPC_RE = /^(toolbox_me|line_my_binding)$|_(mine|list|get|status|stats|leaderboard|counts|dash|my|for_me|managers|admins|my_attempts|my_train_end|notices|overview)$/;
  const sharedInflight = new Map();
  let shareEpoch = 0;
  let bgCurrentJob = null;

  function stableKey(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(stableKey).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableKey(v[k])).join(',') + '}';
  }

  function cloneData(d) {
    if (d === null || typeof d !== 'object') return d;
    try {
      return typeof structuredClone === 'function' ? structuredClone(d) : JSON.parse(JSON.stringify(d));
    } catch {
      return JSON.parse(JSON.stringify(d));
    }
  }

  function clearShared() {
    shareEpoch += 1;
    sharedInflight.clear();
  }

  /** 送出底層請求（只會送一次）；登記給目前的背景工作，讓排程器能觀察底層何時真正結束 */
  let rawInflight = 0;
  const rawWaiters = [];
  function rawRpc(sb, name, args) {
    const raw = Promise.resolve(sb.rpc(name, args));
    if (bgCurrentJob) bgCurrentJob.raws.push(raw);
    rawInflight += 1;
    const done = () => {
      rawInflight -= 1;
      rawWaiters.splice(0).forEach((fn) => fn());
    };
    raw.then(done, done);
    return raw;
  }

  function settleRpc(res) {
    const { data, error } = res || {};
    if (error) {
      const err = new Error(error.message || 'Supabase 錯誤');
      err.code = error.code;
      throw err;
    }
    return data;
  }

  /** T-256：財會唯讀使用者只能呼叫唯讀 RPC；其他 fin_report_*（含讀取、送件、補件、上傳、刪除）前端一律擋下，不送出請求 */
  const FIN_CS_READONLY_RPC = 'fin_report_cs_readonly';
  /* T-256b（為倢 2026-12-29 16:21「財會專區，客服要可以看到案件明細」）：唯讀明細 RPC，只精確放行這一個名稱；
   * 伺服器每次仍驗證登入、唯讀身分、排除名單與案件是否在負責區域（sql/t256b-fin-cs-detail-apply.sql） */
  const FIN_CS_READONLY_DETAIL_RPC = 'fin_report_cs_readonly_detail';
  /* T-281：輕量查詢「客服送件是否已啟用」；SQL 尚未套用時函式不存在，前端維持原唯讀畫面 */
  const FIN_CS_SUBMIT_STATUS_RPC = 'fin_report_cs_submit_status';
  /* T-281：啟用後只放行送件／本人案件／本人修改補件／本人歷程；不放行 mine、後台、刪除、止付、退件、改狀態 */
  const FIN_CS_SUBMIT_RPCS = new Set([
    'fin_report_cs_submit_status',
    'fin_report_cs_mine',
    'fin_report_submit',
    'fin_report_prepare_upload',
    'fin_report_get_for_edit',
    'fin_report_resubmit_edit',
    'fin_report_history_list'
  ]);
  const FIN_CS_READONLY_MSG = '唯讀模式：此帳號在財會專區只能查看負責區域的案件，不能送件、補件、編輯、刪除或上傳附件。';
  const FIN_ZONE_DENIED_MSG = '此帳號沒有財會專區權限。';
  function assertFinCsReadonlyRpc(name) {
    const n = String(name || '');
    if (n.indexOf('fin_report_') !== 0) return;
    /* T-281：名單內可先查是否已啟用；陳思蓓、陳品蓁不在名單，仍完全排除 */
    let candidate = false;
    try { candidate = isFinanceCsSubmitCandidate(); } catch (e) { candidate = false; }
    if (n === FIN_CS_SUBMIT_STATUS_RPC && candidate) return;
    /* 2026-12-29 12:23 為倢：財會專區排除名單（陳思蓓、陳品蓁）任何 fin_report_*（含唯讀 RPC）都不送出
     * T-281 2026-12-31 14:08：陳思蓓維持排除，不開送件權限；陳品蓁不變 */
    let denied = false;
    try { denied = isFinanceZoneDenied(); } catch (e) { denied = false; }
    if (denied) {
      const err = new Error(FIN_ZONE_DENIED_MSG);
      err.code = 'FIN_ZONE_DENIED';
      throw err;
    }
    let submitOn = false;
    try { submitOn = isFinanceCsSubmitEnabled(); } catch (e) { submitOn = false; }
    if (n === FIN_CS_READONLY_RPC || n === FIN_CS_READONLY_DETAIL_RPC) {
      /* T-281：送件帳號若沒有負責區域畫面，不走區域唯讀查詢 */
      if (submitOn) {
        let zv = true;
        try { zv = finCsZoneView(); } catch (e) { zv = false; }
        if (!zv) {
          const err = new Error(FIN_CS_READONLY_MSG);
          err.code = 'FIN_CS_READONLY';
          throw err;
        }
      }
      return;
    }
    if (submitOn && FIN_CS_SUBMIT_RPCS.has(n)) return;
    let ro = false;
    try { ro = isFinanceCsReadonly(); } catch (e) { ro = false; }
    if (!ro) return;
    const err = new Error(FIN_CS_READONLY_MSG);
    err.code = 'FIN_CS_READONLY';
    throw err;
  }

  /**
   * T-256b：行政專區瀏覽者（客服 9 人中原本沒有行政專區權限的人）不能呼叫行政專區工具的寫入 RPC。
   * 只列「伺服器只檢查有沒有登入」、原本靠進不了行政專區來限制的寫入；
   * 有伺服器名單／角色的功能（組織圖修改、簽呈審核、行政週會上稿、行政計分表、公會訪查、離職交接、客訴處理）照伺服器原規則，不列在這裡。
   * 讀取 RPC（*_list、*_view、*_get…）不受影響；這些 RPC 只在行政專區工具內使用，不影響原本其他專區的權限。
   */
  const ADMIN_ZONE_VIEW_ONLY_MSG = '行政專區瀏覽權限：此帳號在行政專區只能查看，不能新增、修改、刪除、勾選或送出。';
  const ADMIN_ZONE_WRITE_RPCS = new Set([
    /* 行政點數（意見、租約到期、清冊進度、抽查、專案任務） */
    'admin_points_opinion_save', 'admin_points_opinion_update', 'admin_points_opinion_delete', 'admin_points_opinion_fix',
    'admin_points_lease_check', 'admin_points_lease_due_set', 'admin_points_roster_progress_set', 'admin_points_staff_set_project',
    'admin_points_spot_draw_save', 'admin_points_spot_check', 'admin_points_spot_log_ingest', 'admin_points_spot_log_mark',
    /* 行政點數 → 實價登錄查錯 */
    'admin_lvr_audit_save', 'admin_lvr_audit_delete', 'admin_lvr_audit_notify_resend', 'admin_lvr_audit_prepare_upload',
    'admin_lvr_audit_prepare_fixed_upload', 'admin_lvr_audit_prepare_checklist_upload', 'admin_lvr_audit_confirm_fixed', 'admin_lvr_audit_confirm_fixed_v2',
    /* 行政行事曆 */
    'admin_calendar_save', 'admin_calendar_delete', 'admin_calendar_override_save', 'admin_calendar_override_reset',
    /* 星鴻註銷物件申請 */
    'object_cancel_submit', 'object_cancel_decide',
    /* 電服案件比對 */
    'tele_compare_upsert_batch', 'tele_compare_update_track',
    /* 行政 QA（提問／回答／修改） */
    'admin_qa_ask', 'admin_qa_answer', 'admin_qa_edit_question', 'admin_qa_edit_answer'
  ]);
  function assertAdminZoneViewOnlyRpc(name) {
    if (!ADMIN_ZONE_WRITE_RPCS.has(String(name || ''))) return;
    let vo = false;
    try { vo = isAdminZoneViewOnly(); } catch (e) { vo = false; }
    if (!vo) return;
    const err = new Error(ADMIN_ZONE_VIEW_ONLY_MSG);
    err.code = 'ADMIN_ZONE_VIEW_ONLY';
    throw err;
  }

  async function rpc(name, args) {
    assertFinCsReadonlyRpc(name);
    assertAdminZoneViewOnlyRpc(name);
    const sb = ensureClient();
    if (SHARE_RPCS.has(name)) {
      const key = name + '|' + stableKey(args);
      let entry = sharedInflight.get(key);
      if (entry && entry.epoch === shareEpoch) {
        if (bgCurrentJob) bgCurrentJob.raws.push(entry.raw);
      } else {
        const raw = rawRpc(sb, name, args);
        entry = { raw, epoch: shareEpoch };
        sharedInflight.set(key, entry);
        const drop = () => { if (sharedInflight.get(key) === entry) sharedInflight.delete(key); };
        raw.then(drop, drop);
      }
      const res = await withTimeout(entry.raw, 12000, 'Supabase 連線');
      return cloneData(settleRpc(res));
    }
    const raw = rawRpc(sb, name, args);
    if (!READ_ONLY_RPC_RE.test(name)) {
      /* 寫入類（或不確定）：底層結束時清掉進行中的共用紀錄 */
      raw.then(clearShared, clearShared);
    }
    const res = await withTimeout(raw, 12000, 'Supabase 連線');
    return settleRpc(res);
  }

  /*
   * T-230 背景讀取排程：window.skyfunAuth.bg(fn, { priority })
   * - 同時最多 BG_MAX 個；每個開始前隨機延遲 0～300 ms；priority 大的先跑，同優先依排入順序。
   * - 名額釋放：fn 回傳的 Promise 結束「且」fn 執行期間經 rpc() 送出的底層請求都結束（底層可觀察）。
   *   若 fn 的 Promise 以逾時結束、又沒有可觀察的底層請求，保守保留名額到開始後 BG_HOLD_MS。
   * - 失敗不重試，原樣把結果／錯誤交回呼叫端。使用者主動操作與寫入類請求不要經過這裡。
   */
  const BG_MAX = 3;
  const BG_JITTER_MS = 300;
  const BG_HOLD_MS = 30000;
  /* 前景請求（登入驗證、LINE 閘道、使用者操作…）很多時先讓它們跑：全站經 rpc() 的底層請求 ≥ BG_BUSY 時，
   * 背景工作等任一請求結束再檢查；最多等 BG_BUSY_WAIT_MS 就照常開始（避免一直等不到） */
  const BG_BUSY = 4;
  const BG_BUSY_WAIT_MS = 3000;
  const bgQueue = [];
  let bgActive = 0;
  let bgSeq = 0;

  function bgPump() {
    while (bgActive < BG_MAX && bgQueue.length) {
      const job = bgQueue.shift();
      bgActive += 1;
      setTimeout(() => bgWhenQuiet(job, Date.now()), Math.floor(Math.random() * (BG_JITTER_MS + 1)));
    }
  }

  function bgWhenQuiet(job, since) {
    if (rawInflight < BG_BUSY || Date.now() - since >= BG_BUSY_WAIT_MS) {
      bgRun(job);
      return;
    }
    let fired = false;
    const go = () => {
      if (fired) return;
      fired = true;
      clearTimeout(timer);
      bgWhenQuiet(job, since);
    };
    const timer = setTimeout(go, Math.max(0, since + BG_BUSY_WAIT_MS - Date.now()));
    rawWaiters.push(go);
  }

  function bgRun(job) {
    const startedAt = Date.now();
    job.raws = [];
    let p;
    const prev = bgCurrentJob;
    bgCurrentJob = job;
    try {
      p = Promise.resolve(job.fn());
    } catch (e) {
      p = Promise.reject(e);
    } finally {
      bgCurrentJob = prev;
    }
    p.then(job.resolve, job.reject);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      bgActive -= 1;
      bgPump();
    };
    const afterFn = (timedOut) => {
      const raws = job.raws.slice();
      if (raws.length) {
        Promise.allSettled(raws).then(release);
      } else if (timedOut) {
        setTimeout(release, Math.max(0, startedAt + BG_HOLD_MS - Date.now()));
      } else {
        release();
      }
    };
    p.then(() => afterFn(false), (e) => afterFn(/逾時/.test(String(e?.message || ''))));
  }

  function bg(fn, opts) {
    return new Promise((resolve, reject) => {
      if (typeof fn !== 'function') {
        reject(new Error('bg(fn)：fn 必須是函式'));
        return;
      }
      bgQueue.push({ fn, resolve, reject, priority: Number(opts?.priority) || 0, seq: ++bgSeq });
      bgQueue.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
      bgPump();
    });
  }

  function persistSession() {
    if (!session) return;
    saveStored({
      supabaseToken: session.supabaseToken,
      user: session.user,
      supabaseUser: session.supabaseUser
    });
  }

  const DAILY_QUOTES = [
    '業績是走出來的，不是等出來的',
    '拒絕，是成交的開始',
    '成功的秘訣，在於把平凡的開發做到不平凡的次數',
    '我們不是在賣產品，是在幫客戶解決難題',
    '你的收入，取決於你解決問題的大小與取代性',
    '只要還有明天，今天永遠是起跑點',
    '強者在汗水中成長，弱者在淚水中退縮',
    '沒人能擊敗你，除非你自己先放棄成交的念頭',
    '今天多流汗，明天看存款'
  ];

  function pickDailyQuote() {
    if (!DAILY_QUOTES.length) return '';
    return DAILY_QUOTES[Math.floor(Math.random() * DAILY_QUOTES.length)];
  }

  function escHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function populateDepartmentSelect(el, selected) {
    if (!el) return;
    if (typeof window.buildSkyfunDepartmentSelectHtml === 'function') {
      el.innerHTML = window.buildSkyfunDepartmentSelectHtml(selected);
      return;
    }
    const fallback = ['北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '桃一處', '竹一處', '宜一處', '中一處', '中二處', '中三處', '中四處', '中五處', '中六處', '彰一處', '嘉一處', '南一處', '南二處', '高一處', '高二處', '行政管理部', '總經理室', '租賃管理部', '電銷部', '客服部', '客滿部', '財務部'];
    const sel = String(selected || '').trim();
    el.innerHTML = '<option value="">請選擇處別</option>' +
      fallback.map((o) => `<option value="${escHtml(o)}"${o === sel ? ' selected' : ''}>${escHtml(o)}</option>`).join('');
  }

  function rebuildGateForm() {
    const card = document.querySelector('#toolbox-auth-gate .toolbox-auth-card');
    if (!card) return;
    card.classList.add('toolbox-auth-card--lite');
    const quoteEl = $('quote-text-gate');
    const quote = quoteEl?.textContent?.trim() && quoteEl.textContent !== '讀取中…'
      ? quoteEl.textContent.trim()
      : pickDailyQuote();
    card.innerHTML = `
      <div class="lite-auth-brand">
        <span class="lite-auth-mark" aria-hidden="true">星</span>
        <div>
          <h2 id="toolbox-auth-title">星鴻工具箱</h2>
          <p class="lite-auth-tag">帳號登入</p>
        </div>
      </div>
      <blockquote class="lite-auth-quote" id="auth-gate-quote">
        <span class="lite-auth-quote-label">今日金句</span>
        <p id="quote-text-gate">${quote}</p>
      </blockquote>
      <p id="toolbox-auth-mode-hint" class="lite-auth-hint">輸入帳號與密碼即可進入。第一次登入請先註冊。</p>
      <label for="toolbox-auth-username">帳號</label>
      <input id="toolbox-auth-username" type="text" maxlength="40" autocomplete="username" placeholder="${ID_PLACEHOLDER}" />
      <label for="toolbox-auth-password">密碼</label>
      <input id="toolbox-auth-password" type="password" maxlength="72" autocomplete="current-password" placeholder="${ID_PLACEHOLDER}" />
      <div id="toolbox-auth-register-extra" class="hidden">
        <label for="toolbox-auth-password2">確認密碼</label>
        <input id="toolbox-auth-password2" type="password" maxlength="72" autocomplete="new-password" placeholder="再輸入一次身分證字號" />
        <label for="toolbox-auth-displayname">姓名</label>
        <input id="toolbox-auth-displayname" type="text" maxlength="30" autocomplete="name" placeholder="請輸入本名（與身分證相同）" required />
        <label for="toolbox-auth-team">處別</label>
        <select id="toolbox-auth-team" required>${typeof window.buildSkyfunDepartmentSelectHtml === 'function' ? window.buildSkyfunDepartmentSelectHtml() : '<option value="">請選擇處別</option>'}</select>
      </div>
      <div id="toolbox-auth-forgot-extra" class="hidden">
        <label for="toolbox-auth-realname">姓名</label>
        <input id="toolbox-auth-realname" type="text" maxlength="30" autocomplete="name" placeholder="請輸入本名（與註冊相同）" />
      </div>
      <button type="button" id="toolbox-auth-submit">進入工具箱</button>
      <p id="toolbox-auth-msg" class="hidden"></p>
      <p class="lite-auth-switch">
        <button type="button" id="toolbox-auth-switch" class="lite-auth-linkbtn"></button>
        <button type="button" id="toolbox-auth-forgot" class="lite-auth-linkbtn">忘記密碼？</button>
      </p>
      <a id="toolbox-auth-admin-link" href="./admin.html">管理員核准帳號</a>
    `;

    populateDepartmentSelect($('toolbox-auth-team'));

    if (!document.getElementById('toolbox-auth-lite-style')) {
      const st = document.createElement('style');
      st.id = 'toolbox-auth-lite-style';
      st.textContent = [
        '#toolbox-auth-gate{background:radial-gradient(120% 80% at 50% -10%,#134e4a 0%,#0f172a 42%,#020617 100%)!important}',
        '.toolbox-auth-card--lite{max-width:21.5rem;padding:1.65rem 1.4rem 1.25rem;border:1px solid rgba(153,246,228,.22);background:linear-gradient(180deg,#ffffff 0%,#f8fafc 100%);box-shadow:0 28px 70px rgba(2,6,23,.5)}',
        '.lite-auth-brand{display:flex;align-items:center;gap:12px;margin-bottom:14px}',
        '.lite-auth-mark{flex:0 0 auto;width:44px;height:44px;border-radius:14px;display:grid;place-items:center;font-weight:900;font-size:1.15rem;color:#ecfdf5;background:linear-gradient(145deg,#0f766e,#115e59);box-shadow:0 8px 18px rgba(15,118,110,.35)}',
        '.toolbox-auth-card--lite h2{margin:0;text-align:left;font-size:1.28rem;letter-spacing:.02em;color:#0f172a}',
        '.lite-auth-tag{margin:.15rem 0 0;text-align:left;font-size:.72rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#0f766e}',
        '.lite-auth-hint{margin:0 0 12px!important;text-align:left!important;color:#64748b!important;font-weight:500!important}',
        '.lite-auth-quote{margin:0 0 12px;padding:.85rem .9rem;border-radius:.9rem;border:1px solid #ccfbf1;background:linear-gradient(180deg,#f0fdfa 0%,#ecfeff 100%)}',
        '.lite-auth-quote-label{display:inline-block;font-size:.68rem;font-weight:800;letter-spacing:.08em;color:#0f766e;margin-bottom:.35rem}',
        '.lite-auth-quote p,#quote-text-gate{margin:0!important;text-align:left!important;font-size:.92rem!important;font-weight:800!important;line-height:1.45!important;color:#0f172a!important}',
        '.toolbox-auth-card--lite label{margin-top:.7rem;color:#334155}',
        '.toolbox-auth-card--lite input{border:1.5px solid #cbd5e1;border-radius:.8rem;padding:.62rem .75rem;background:#fff;transition:border-color .15s,box-shadow .15s}',
        '.toolbox-auth-card--lite select{border:1.5px solid #cbd5e1;border-radius:.8rem;padding:.62rem .75rem;background:#fff;width:100%;color:#0f172a}',
        '.toolbox-auth-card--lite input:focus{outline:none;border-color:#0f766e;box-shadow:0 0 0 3px rgba(15,118,110,.15)}',
        '.toolbox-auth-card--lite select:focus{outline:none;border-color:#0f766e;box-shadow:0 0 0 3px rgba(15,118,110,.15)}',
        '#toolbox-auth-register-extra.hidden{display:none}',
        '#toolbox-auth-gate input[type="password"]{width:100%}',
        '.toolbox-auth-card--lite #toolbox-auth-submit{margin-top:1.1rem;border-radius:.9rem;padding:.72rem;font-weight:800;letter-spacing:.02em;background:linear-gradient(135deg,#0f766e,#0d9488);box-shadow:0 10px 22px rgba(15,118,110,.28)}',
        '.toolbox-auth-card--lite #toolbox-auth-submit:hover{filter:brightness(1.05)}',
        '.lite-auth-switch{margin:.85rem 0 .15rem!important;text-align:center!important}',
        '.lite-auth-linkbtn{border:0;background:transparent;color:#0f766e;font-size:.82rem;font-weight:700;cursor:pointer;padding:0;text-decoration:underline;text-underline-offset:3px}',
        '.lite-auth-linkbtn:hover{color:#115e59}',
        '#toolbox-auth-admin-link{display:block;margin-top:10px;text-align:center;font-size:11px;color:#94a3b8;text-decoration:none}',
        '#toolbox-auth-admin-link:hover{color:#64748b}'
      ].join('');
      document.head.appendChild(st);
    }
  }

  function toggleRegisterMode() {
    setMode(mode === 'login' ? 'register' : 'login');
  }

  function wireRegisterSwitch() {
    const gate = $('toolbox-auth-gate');
    if (gate && gate.dataset.registerSwitchBound !== '1') {
      gate.dataset.registerSwitchBound = '1';
      gate.addEventListener('click', (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (target?.closest('#toolbox-auth-switch')) toggleRegisterMode();
        if (target?.closest('#toolbox-auth-forgot')) setMode('forgot');
      });
    }
    const switchBtn = $('toolbox-auth-switch');
    if (!switchBtn || switchBtn.dataset.bound === '1') return;
    switchBtn.dataset.bound = '1';
    switchBtn.addEventListener('click', toggleRegisterMode);
  }

  function setMode(next) {
    mode = next === 'register' || next === 'forgot' ? next : 'login';
    const extra = $('toolbox-auth-register-extra');
    if (extra) extra.classList.toggle('hidden', mode !== 'register');
    const fextra = $('toolbox-auth-forgot-extra');
    if (fextra) fextra.classList.toggle('hidden', mode !== 'forgot');
    const pwd = $('toolbox-auth-password');
    if (pwd) {
      pwd.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
      const pwdLabel = document.querySelector('label[for="toolbox-auth-password"]');
      if (pwdLabel) pwdLabel.style.display = mode === 'forgot' ? 'none' : '';
      pwd.style.display = mode === 'forgot' ? 'none' : '';
    }
    const forgotBtn = $('toolbox-auth-forgot');
    if (forgotBtn) forgotBtn.style.display = mode === 'login' ? '' : 'none';
    const hint = $('toolbox-auth-mode-hint');
    if (hint) {
      hint.textContent =
        mode === 'register'
          ? '帳號、密碼都輸入身分證字號（與公司系統相同），姓名請填本名。送出後需管理員核准。'
          : mode === 'forgot'
            ? '輸入帳號（身分證字號）與姓名，驗證後密碼會重設為身分證字號，並直接登入。'
            : '輸入帳號與密碼即可進入。第一次登入請先註冊。';
    }
    const tag = document.querySelector('.lite-auth-tag');
    if (tag) tag.textContent = mode === 'register' ? '申請帳號' : mode === 'forgot' ? '忘記密碼' : '帳號登入';
    const switchBtn = $('toolbox-auth-switch');
    if (switchBtn) {
      switchBtn.textContent =
        mode === 'register' ? '已有帳號？返回進入' : mode === 'forgot' ? '返回登入' : '還沒有帳號？申請註冊';
    }
    const btn = $('toolbox-auth-submit');
    if (btn && !btn.disabled) btn.textContent = submitLabel();
    setGateMessage('');
  }

  function needsTeam(user) {
    const u = user || session?.supabaseUser || session?.user;
    return !String(u?.team || '').trim();
  }

  function ensureTeamGate() {
    let gate = $('toolbox-team-gate');
    if (gate) return gate;
    gate = document.createElement('div');
    gate.id = 'toolbox-team-gate';
    gate.className = 'hidden';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.innerHTML =
      '<div class="toolbox-team-card toolbox-auth-card toolbox-auth-card--lite">' +
      '<h2 id="toolbox-team-title">請補填處別</h2>' +
      '<p class="lite-auth-hint">您的帳號尚未設定處別，請選擇後才能繼續使用工具箱。</p>' +
      '<label for="toolbox-team-select">處別</label>' +
      '<select id="toolbox-team-select" required></select>' +
      '<button type="button" id="toolbox-team-submit">確認並進入</button>' +
      '<p id="toolbox-team-msg" class="hidden"></p>' +
      '</div>';
    document.body.appendChild(gate);
    populateDepartmentSelect($('toolbox-team-select'));
    $('toolbox-team-submit')?.addEventListener('click', () => {
      void submitTeamGate();
    });
    $('toolbox-team-select')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void submitTeamGate();
    });
    if (!document.getElementById('toolbox-team-gate-style')) {
      const st = document.createElement('style');
      st.id = 'toolbox-team-gate-style';
      st.textContent = [
        '#toolbox-team-gate{position:fixed;inset:0;z-index:100001;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(2,6,23,.72);backdrop-filter:blur(4px)}',
        '#toolbox-team-gate.hidden{display:none!important}',
        '#toolbox-team-gate .toolbox-team-card{max-width:21.5rem;width:100%}',
        '#toolbox-team-gate h2{margin:0 0 .35rem;font-size:1.2rem;color:#0f172a}',
        '#toolbox-team-submit{margin-top:1rem;width:100%;border:0;border-radius:.9rem;padding:.72rem;font-weight:800;color:#fff;background:linear-gradient(135deg,#0f766e,#0d9488);cursor:pointer}',
        '#toolbox-team-msg{margin-top:.65rem;font-size:.82rem;color:#0f766e}',
        '#toolbox-team-msg.is-error{color:#b91c1c}'
      ].join('');
      document.head.appendChild(st);
    }
    return gate;
  }

  function setTeamGateMessage(msg, isError) {
    const el = $('toolbox-team-msg');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
    el.classList.toggle('hidden', !msg);
  }

  function showTeamGate() {
    document.body.classList.add('toolbox-auth-pending');
    $('toolbox-auth-gate')?.classList.add('hidden');
    ensureTeamGate().classList.remove('hidden');
    populateDepartmentSelect($('toolbox-team-select'));
    ready = false;
    setTeamGateMessage('');
    $('toolbox-team-select')?.focus();
  }

  function hideTeamGate() {
    $('toolbox-team-gate')?.classList.add('hidden');
  }

  async function submitTeamGate() {
    const team = $('toolbox-team-select')?.value?.trim() || '';
    if (!team) {
      setTeamGateMessage('請選擇處別', true);
      return;
    }
    const btn = $('toolbox-team-submit');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '儲存中…';
    }
    setTeamGateMessage('');
    try {
      const data = await rpc('toolbox_set_my_team', {
        p_token: session?.supabaseToken || '',
        p_team: team
      });
      if (!data?.ok || !data.user) throw new Error(data?.error || '儲存失敗');
      applySupabaseSession(session.supabaseToken, data.user);
      hideTeamGate();
      unlockApp();
    } catch (e) {
      setTeamGateMessage(e.message || '儲存失敗', true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '確認並進入';
      }
    }
  }

  /* ---------- 帳號實名：帳號、密碼要是身分證字號，姓名要是本名，不符合就不能使用 ---------- */

  function identityIssues(user) {
    const u = user || session?.supabaseUser;
    return u?.needsIdentity ? (Array.isArray(u.identityIssues) ? u.identityIssues : []) : [];
  }

  function needsIdentity(user) {
    return identityIssues(user).length > 0;
  }

  function ensureIdentityGate() {
    let gate = $('toolbox-identity-gate');
    if (gate) return gate;
    gate = document.createElement('div');
    gate.id = 'toolbox-identity-gate';
    gate.className = 'hidden';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.innerHTML =
      '<div class="toolbox-auth-card toolbox-auth-card--lite">' +
      '<h2>請更新帳號資料</h2>' +
      '<ul id="toolbox-identity-why" class="tig-why"></ul>' +
      '<div id="toolbox-identity-id">' +
      '<label for="toolbox-identity-no">帳號（身分證字號）</label>' +
      `<input id="toolbox-identity-no" type="text" maxlength="12" autocomplete="username" placeholder="${ID_PLACEHOLDER}" />` +
      '<label for="toolbox-identity-no2">密碼（身分證字號）</label>' +
      `<input id="toolbox-identity-no2" type="password" maxlength="12" autocomplete="new-password" placeholder="${ID_PLACEHOLDER}" />` +
      '</div>' +
      '<label for="toolbox-identity-name">姓名（本名）</label>' +
      '<input id="toolbox-identity-name" type="text" maxlength="30" autocomplete="name" placeholder="請輸入本名（與身分證相同）" />' +
      '<button type="button" id="toolbox-identity-submit">更新並進入</button>' +
      '<p id="toolbox-identity-msg" class="hidden"></p>' +
      '<button type="button" id="toolbox-identity-logout" class="tig-logout">登出</button>' +
      '</div>';
    document.body.appendChild(gate);
    $('toolbox-identity-submit')?.addEventListener('click', () => {
      void submitIdentityGate();
    });
    ['toolbox-identity-no', 'toolbox-identity-no2', 'toolbox-identity-name'].forEach((id) => {
      $(id)?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void submitIdentityGate();
      });
    });
    $('toolbox-identity-logout')?.addEventListener('click', () => {
      logout().catch(() => {});
    });
    if (!document.getElementById('toolbox-identity-gate-style')) {
      const st = document.createElement('style');
      st.id = 'toolbox-identity-gate-style';
      st.textContent = [
        '#toolbox-identity-gate{position:fixed;inset:0;z-index:100003;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(2,6,23,.72);backdrop-filter:blur(4px)}',
        '#toolbox-identity-gate.hidden,#toolbox-identity-gate .hidden{display:none!important}',
        '#toolbox-identity-gate .toolbox-auth-card{max-width:23rem;width:100%;max-height:calc(100vh - 2rem);overflow:auto}',
        '#toolbox-identity-gate h2{margin:0 0 .6rem;font-size:1.2rem;color:#0f172a}',
        '#toolbox-identity-gate .tig-why{margin:0 0 .4rem;padding:.65rem .8rem .65rem 1.9rem;border-radius:.8rem;border:1px solid #fde68a;background:#fffbeb;color:#92400e;font-size:.85rem;line-height:1.55;text-align:left}',
        '#toolbox-identity-gate .tig-why li{list-style:disc}',
        '#toolbox-identity-gate .tig-why li + li{margin-top:.3rem}',
        '#toolbox-identity-gate input{width:100%}',
        '#toolbox-identity-submit{margin-top:1rem;width:100%;border:0;border-radius:.9rem;padding:.72rem;font-weight:800;color:#fff;background:linear-gradient(135deg,#0f766e,#0d9488);cursor:pointer}',
        '#toolbox-identity-submit:disabled{opacity:.6;cursor:wait}',
        '#toolbox-identity-msg{margin-top:.65rem;font-size:.82rem;color:#0f766e}',
        '#toolbox-identity-msg.is-error{color:#b91c1c}',
        '#toolbox-identity-gate .tig-logout{display:block;margin:.8rem auto 0;border:0;background:transparent;color:#94a3b8;font-size:.78rem;text-decoration:underline;cursor:pointer}'
      ].join('');
      document.head.appendChild(st);
    }
    return gate;
  }

  function setIdentityGateMessage(msg, isError) {
    const el = $('toolbox-identity-msg');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
    el.classList.toggle('hidden', !msg);
  }

  function showIdentityGate() {
    document.documentElement.classList.remove('toolbox-auth-cached');
    document.body.classList.add('toolbox-auth-pending');
    $('toolbox-auth-gate')?.classList.add('hidden');
    hideTeamGate();
    ready = false;
    const gate = ensureIdentityGate();
    const issues = identityIssues();
    const needId = issues.includes('id');
    const u = session?.supabaseUser || session?.user || {};
    const why = [];
    if (needId) why.push('工具箱的帳號、密碼要和公司系統相同，請改成你的身分證字號。之後登入帳號、密碼都輸入身分證字號。');
    if (issues.includes('name')) why.push('姓名請填本名（與身分證相同），不能用英文名、暱稱或加處別。');
    $('toolbox-identity-why').innerHTML = why.map((t) => `<li>${escHtml(t)}</li>`).join('');
    $('toolbox-identity-id').classList.toggle('hidden', !needId);
    const noInput = $('toolbox-identity-no');
    if (noInput) noInput.value = twIdOk(u.username) ? normId(u.username) : '';
    if ($('toolbox-identity-no2')) $('toolbox-identity-no2').value = '';
    if ($('toolbox-identity-name')) $('toolbox-identity-name').value = realNameOk(u.name) ? u.name : '';
    setIdentityGateMessage('');
    gate.classList.remove('hidden');
    (needId && !noInput?.value ? noInput : needId ? $('toolbox-identity-no2') : $('toolbox-identity-name'))?.focus();
  }

  function hideIdentityGate() {
    $('toolbox-identity-gate')?.classList.add('hidden');
  }

  async function submitIdentityGate() {
    const needId = identityIssues().includes('id');
    const idNo = normId($('toolbox-identity-no')?.value);
    const idNo2 = normId($('toolbox-identity-no2')?.value);
    const name = String($('toolbox-identity-name')?.value || '').replace(/\s/g, '');
    if (needId) {
      if (!twIdOk(idNo)) {
        setIdentityGateMessage('身分證字號格式不正確，請再確認', true);
        return;
      }
      if (idNo !== idNo2) {
        setIdentityGateMessage('密碼也請輸入同一組身分證字號', true);
        return;
      }
    }
    if (!realNameOk(name)) {
      setIdentityGateMessage('姓名請填本名（與身分證相同）', true);
      return;
    }
    const btn = $('toolbox-identity-submit');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '更新中…';
    }
    setIdentityGateMessage('');
    try {
      const data = await rpc('toolbox_update_identity', {
        p_token: session?.supabaseToken || '',
        p_id_no: needId ? idNo : '',
        p_name: name
      });
      if (!data?.ok || !data.user) throw new Error(data?.error || '更新失敗');
      applySupabaseSession(session.supabaseToken, data.user);
      if ($('toolbox-auth-username')) $('toolbox-auth-username').value = data.user.username || '';
      hideIdentityGate();
      await finishAuthEntry();
    } catch (e) {
      setIdentityGateMessage(e.message || '更新失敗', true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '更新並進入';
      }
    }
  }

  /* ---------- 修改密碼（密碼維持身分證字號） ---------- */

  function ensureChangePwGate() {
    let gate = $('toolbox-chpw-gate');
    if (gate) return gate;
    gate = document.createElement('div');
    gate.id = 'toolbox-chpw-gate';
    gate.className = 'hidden';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    gate.innerHTML =
      '<div class="toolbox-auth-card toolbox-auth-card--lite">' +
      '<h2>修改密碼</h2>' +
      '<p class="lite-auth-hint">密碼與公司系統相同，請設定為你的身分證字號。</p>' +
      '<label for="toolbox-chpw-current">目前密碼</label>' +
      '<input id="toolbox-chpw-current" type="password" maxlength="72" autocomplete="current-password" placeholder="請輸入目前密碼" />' +
      `<label for="toolbox-chpw-new">新密碼（身分證字號）</label>` +
      `<input id="toolbox-chpw-new" type="password" maxlength="12" autocomplete="new-password" placeholder="${ID_PLACEHOLDER}" />` +
      '<label for="toolbox-chpw-new2">確認新密碼</label>' +
      `<input id="toolbox-chpw-new2" type="password" maxlength="12" autocomplete="new-password" placeholder="再輸入一次身分證字號" />` +
      '<button type="button" id="toolbox-chpw-submit">更新密碼</button>' +
      '<p id="toolbox-chpw-msg" class="hidden"></p>' +
      '<button type="button" id="toolbox-chpw-cancel" class="tig-logout">取消</button>' +
      '</div>';
    document.body.appendChild(gate);
    $('toolbox-chpw-submit')?.addEventListener('click', () => {
      void submitChangePw();
    });
    $('toolbox-chpw-cancel')?.addEventListener('click', () => {
      gate.classList.add('hidden');
    });
    ['toolbox-chpw-current', 'toolbox-chpw-new', 'toolbox-chpw-new2'].forEach((id) => {
      $(id)?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void submitChangePw();
      });
    });
    if (!document.getElementById('toolbox-chpw-gate-style')) {
      const st = document.createElement('style');
      st.id = 'toolbox-chpw-gate-style';
      st.textContent = [
        '#toolbox-chpw-gate{position:fixed;inset:0;z-index:100004;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(2,6,23,.72);backdrop-filter:blur(4px)}',
        '#toolbox-chpw-gate.hidden{display:none!important}',
        '#toolbox-chpw-gate .toolbox-auth-card{max-width:21.5rem;width:100%}',
        '#toolbox-chpw-gate h2{margin:0 0 .35rem;font-size:1.2rem;color:#0f172a}',
        '#toolbox-chpw-gate input{width:100%}',
        '#toolbox-chpw-submit{margin-top:1rem;width:100%;border:0;border-radius:.9rem;padding:.72rem;font-weight:800;color:#fff;background:linear-gradient(135deg,#0f766e,#0d9488);cursor:pointer}',
        '#toolbox-chpw-submit:disabled{opacity:.6;cursor:wait}',
        '#toolbox-chpw-msg{margin-top:.65rem;font-size:.82rem;color:#0f766e}',
        '#toolbox-chpw-msg.is-error{color:#b91c1c}',
        '#toolbox-chpw-gate .tig-logout{display:block;margin:.8rem auto 0;border:0;background:transparent;color:#94a3b8;font-size:.78rem;text-decoration:underline;cursor:pointer}'
      ].join('');
      document.head.appendChild(st);
    }
    return gate;
  }

  function setChangePwMessage(msg, isError) {
    const el = $('toolbox-chpw-msg');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
    el.classList.toggle('hidden', !msg);
  }

  function showChangePwGate() {
    if (!session?.supabaseToken) return;
    const gate = ensureChangePwGate();
    ['toolbox-chpw-current', 'toolbox-chpw-new', 'toolbox-chpw-new2'].forEach((id) => {
      if ($(id)) $(id).value = '';
    });
    setChangePwMessage('');
    gate.classList.remove('hidden');
    $('toolbox-chpw-current')?.focus();
  }

  async function submitChangePw() {
    const current = $('toolbox-chpw-current')?.value || '';
    const next = normId($('toolbox-chpw-new')?.value);
    const next2 = normId($('toolbox-chpw-new2')?.value);
    if (!current) {
      setChangePwMessage('請輸入目前密碼', true);
      return;
    }
    if (!twIdOk(next)) {
      setChangePwMessage('新密碼請輸入身分證字號（與公司系統相同）', true);
      return;
    }
    if (next !== next2) {
      setChangePwMessage('兩次新密碼不一致', true);
      return;
    }
    const btn = $('toolbox-chpw-submit');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '更新中…';
    }
    setChangePwMessage('');
    try {
      const data = await rpc('toolbox_change_password', {
        p_token: session?.supabaseToken || '',
        p_current: current,
        p_new: next
      });
      if (!data?.ok) throw new Error(data?.error || '更新失敗');
      setChangePwMessage(data.message || '密碼已更新', false);
      setTimeout(() => $('toolbox-chpw-gate')?.classList.add('hidden'), 900);
    } catch (e) {
      setChangePwMessage(e.message || '更新失敗', true);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '更新密碼';
      }
    }
  }

  /* ---------- 行政管理部：進入工具箱時要求加官方帳號並綁定 LINE ---------- */

  const LINE_ADD_URL = 'https://line.me/R/ti/p/@522ubeym';
  const LINE_GATE_TEAMS = new Set(['行政管理部']);
  const lineGate = { checked: false, code: '', expiresAt: '', error: '', busy: false, forced: false };

  function lineGateSkipKey() {
    return `skyfun-line-gate-skip-${session?.user?.id || ''}`;
  }

  function lineGateEsc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function lineGateTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  async function maybeLineGate() {
    if (lineGate.checked || !session?.supabaseToken) return;
    const team = String(session.supabaseUser?.team || session.user?.team || '').trim();
    let info;
    try {
      info = await rpc('line_my_binding', { p_token: session.supabaseToken });
    } catch {
      return;
    }
    if (!info?.ok) return;
    const forced = !!info.forceBind;
    lineGate.forced = forced;
    // 行政管理部未綁定，或後台強制綁定：都要進閘道
    if (info.bound && !forced) {
      lineGate.checked = true;
      return;
    }
    if (!forced && !LINE_GATE_TEAMS.has(team)) {
      lineGate.checked = true;
      return;
    }
    if (info.bound && forced) {
      // 理論上綁定後 trigger 會清掉 force；若仍有標記就當已完成
      lineGate.checked = true;
      return;
    }
    lineGate.checked = true;
    if (!forced) {
      try {
        if (sessionStorage.getItem(lineGateSkipKey())) return;
      } catch {
        /* ignore */
      }
    } else {
      try {
        sessionStorage.removeItem(lineGateSkipKey());
      } catch {
        /* ignore */
      }
    }
    renderLineGate();
  }

  function ensureLineGate() {
    let gate = $('toolbox-line-gate');
    if (gate) return gate;
    gate = document.createElement('div');
    gate.id = 'toolbox-line-gate';
    gate.setAttribute('role', 'dialog');
    gate.setAttribute('aria-modal', 'true');
    document.body.appendChild(gate);
    gate.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-lg]');
      if (btn) void lineGateAction(btn.dataset.lg);
    });
    if (!document.getElementById('toolbox-line-gate-style')) {
      const st = document.createElement('style');
      st.id = 'toolbox-line-gate-style';
      st.textContent = [
        '#toolbox-line-gate{position:fixed;inset:0;z-index:100002;display:flex;align-items:center;justify-content:center;padding:1rem;background:rgba(2,6,23,.72);backdrop-filter:blur(4px)}',
        '#toolbox-line-gate.hidden{display:none!important}',
        '#toolbox-line-gate .lg-card{width:100%;max-width:25rem;max-height:calc(100vh - 2rem);overflow:auto;border-radius:1.25rem;background:linear-gradient(180deg,#fff 0%,#f8fafc 100%);box-shadow:0 28px 70px rgba(2,6,23,.5);padding:1.5rem 1.35rem 1.2rem;color:#0f172a}',
        '#toolbox-line-gate .lg-head{display:flex;align-items:center;gap:.75rem;margin-bottom:.8rem}',
        '#toolbox-line-gate .lg-mark{flex:0 0 auto;width:46px;height:46px;border-radius:14px;display:grid;place-items:center;font-weight:900;font-size:.95rem;color:#fff;background:linear-gradient(145deg,#06c755,#04a344);box-shadow:0 8px 18px rgba(6,199,85,.35)}',
        '#toolbox-line-gate h2{margin:0;font-size:1.15rem;font-weight:900}',
        '#toolbox-line-gate .lg-sub{margin:.15rem 0 0;font-size:.8rem;color:#64748b}',
        '#toolbox-line-gate .lg-why{margin:0 0 .9rem;padding:.7rem .8rem;border-radius:.8rem;background:#f0fdf4;border:1px solid #bbf7d0;font-size:.85rem;line-height:1.55;color:#14532d}',
        '#toolbox-line-gate .lg-why ul{margin:.35rem 0 0;padding-left:1.1rem}',
        '#toolbox-line-gate .lg-why li{display:list-item;margin:.2rem 0;font-size:.85rem;line-height:1.55}',
        '#toolbox-line-gate ol{margin:0;padding:0;list-style:none;display:grid;gap:.55rem}',
        '#toolbox-line-gate ol>li{display:flex;gap:.6rem;align-items:flex-start;font-size:.9rem;line-height:1.5}',
        '#toolbox-line-gate ol>li>b{flex:0 0 auto;width:1.55rem;height:1.55rem;border-radius:999px;display:grid;place-items:center;font-size:.8rem;color:#fff;background:#0f766e}',
        '#toolbox-line-gate ol>li.is-done>b{background:#06c755}',
        '#toolbox-line-gate .lg-add{display:inline-block;margin-top:.3rem;padding:.4rem .85rem;border-radius:.7rem;background:#06c755;color:#fff;font-weight:800;text-decoration:none}',
        '#toolbox-line-gate .lg-id{font-size:.78rem;color:#64748b}',
        '#toolbox-line-gate .lg-code{display:inline-block;margin-top:.3rem;padding:.3rem .8rem;border-radius:.7rem;background:#0f172a;color:#fff;font:900 1.5rem/1.2 ui-monospace,Consolas,monospace;letter-spacing:.25em}',
        '#toolbox-line-gate .lg-note{font-size:.78rem;color:#64748b}',
        '#toolbox-line-gate .lg-btns{display:flex;gap:.5rem;margin-top:1rem}',
        '#toolbox-line-gate .lg-btn{flex:1;border:0;border-radius:.9rem;padding:.7rem;font-weight:800;color:#fff;background:linear-gradient(135deg,#0f766e,#0d9488);cursor:pointer}',
        '#toolbox-line-gate .lg-btn:disabled{opacity:.6;cursor:wait}',
        '#toolbox-line-gate .lg-btn.is-ghost{color:#0f766e;background:#ecfdf5;border:1px solid #99f6e4}',
        '#toolbox-line-gate .lg-err{margin:.7rem 0 0;font-size:.82rem;color:#b91c1c}',
        '#toolbox-line-gate .lg-ok{text-align:center;padding:.6rem 0}',
        '#toolbox-line-gate .lg-ok div{font-size:2.4rem}',
        '#toolbox-line-gate .lg-skip{display:block;margin:.8rem auto 0;border:0;background:transparent;color:#94a3b8;font-size:.78rem;text-decoration:underline;cursor:pointer}'
      ].join('');
      document.head.appendChild(st);
    }
    return gate;
  }

  function renderLineGate(done) {
    const gate = ensureLineGate();
    gate.classList.remove('hidden');
    if (done) {
      gate.innerHTML = `<div class="lg-card"><div class="lg-ok"><div>✅</div><h2>LINE 綁定完成</h2>
        <p class="lg-sub">${lineGateEsc(done)}，之後的通知會傳到這個 LINE。</p></div>
        <div class="lg-btns"><button type="button" class="lg-btn" data-lg="close">開始使用工具箱</button></div></div>`;
      return;
    }
    const busy = lineGate.busy ? ' disabled' : '';
    const codeStep = lineGate.code
      ? `<span>在小幫手的聊天室傳送這 6 位數驗證碼：</span><br><span class="lg-code">${lineGateEsc(lineGate.code)}</span><br><span class="lg-note">10 分鐘內有效（到 ${lineGateEsc(lineGateTime(lineGate.expiresAt))}），傳出後按「我傳好了」。</span>`
      : '<span>按下方「取得驗證碼」，再到小幫手的聊天室傳送那 6 位數驗證碼。</span>';
    const sub = lineGate.forced
      ? '管理員要求你必須完成綁定後才能繼續使用'
      : '行政管理部同仁都要完成，約 1 分鐘';
    const why = lineGate.forced
      ? '為什麼要綁定？綁定後才能繼續使用工具箱，並用 LINE 即時收到：<ul><li>公會／案件<strong>退件通知</strong></li><li>案件相關提醒與重要公告</li></ul>請加入官方帳號「星鴻萬能小幫手」並完成綁定。'
      : '之後抽查結果、考試、績效與公告等通知會用 LINE 傳給你，請先加入官方帳號並完成綁定。';
    const skipBtn = lineGate.forced
      ? ''
      : '<button type="button" class="lg-skip" data-lg="skip">稍後再綁（下次進入工具箱會再提醒）</button>';
    gate.innerHTML = `<div class="lg-card">
      <div class="lg-head"><div class="lg-mark">LINE</div><div><h2>請綁定 LINE 官方帳號</h2><p class="lg-sub">${sub}</p></div></div>
      <p class="lg-why">${why}</p>
      <ol>
        <li><b>1</b><div>加入官方帳號「星鴻萬能小幫手」好友<br><a class="lg-add" href="${LINE_ADD_URL}" target="_blank" rel="noopener">＋ 加好友</a> <span class="lg-id">（電腦版可在 LINE 搜尋 ID：@522ubeym）</span></div></li>
        <li class="${lineGate.code ? 'is-done' : ''}"><b>2</b><div>${codeStep}</div></li>
      </ol>
      <div class="lg-btns">
        <button type="button" class="lg-btn${lineGate.code ? ' is-ghost' : ''}" data-lg="code"${busy}>${lineGate.code ? '重新取得驗證碼' : '取得驗證碼'}</button>
        ${lineGate.code ? `<button type="button" class="lg-btn" data-lg="check"${busy}>${lineGate.busy ? '確認中…' : '我傳好了'}</button>` : ''}
      </div>
      ${lineGate.error ? `<p class="lg-err">${lineGateEsc(lineGate.error)}</p>` : ''}
      ${skipBtn}
    </div>`;
  }

  async function lineGateAction(kind) {
    if (kind === 'close') {
      $('toolbox-line-gate')?.classList.add('hidden');
      return;
    }
    if (kind === 'skip') {
      if (lineGate.forced) return;
      try {
        sessionStorage.setItem(lineGateSkipKey(), '1');
      } catch {
        /* ignore */
      }
      $('toolbox-line-gate')?.classList.add('hidden');
      return;
    }
    if (lineGate.busy) return;
    lineGate.busy = true;
    lineGate.error = '';
    renderLineGate();
    try {
      if (kind === 'code') {
        const res = await rpc('line_bind_code', { p_token: session?.supabaseToken || '' });
        if (!res?.ok) throw new Error(res?.error || '取得驗證碼失敗');
        lineGate.code = res.code;
        lineGate.expiresAt = res.expiresAt;
      } else if (kind === 'check') {
        const info = await rpc('line_my_binding', { p_token: session?.supabaseToken || '' });
        if (info?.bound) {
          lineGate.busy = false;
          renderLineGate(`已綁定 ${info.lineName || 'LINE'}`);
          return;
        }
        lineGate.error = '還沒收到綁定，請確認已加好友，並在小幫手聊天室傳送上面的驗證碼後再按一次。';
      }
    } catch (e) {
      lineGate.error = e.message || '連線失敗，請再試一次';
    }
    lineGate.busy = false;
    renderLineGate();
  }

  async function finishAuthEntry() {
    if (needsIdentity()) {
      showIdentityGate();
      return;
    }
    if (needsTeam()) {
      showTeamGate();
      return;
    }
    unlockApp();
  }

  function updateUserBar() {
    const bar = $('toolbox-user-bar');
    const label = $('toolbox-user-label');
    if (!bar || !label) return;
    if (!session?.user) {
      bar.classList.add('hidden');
      return;
    }
    const u = session.user;
    const uname = session.supabaseUser?.username || u.username || '';
    const team = session.supabaseUser?.team || u.team || '';
    const parts = [u.name || uname || '使用者'];
    if (team) parts.push(team);
    if (uname) parts.push(maskId(uname));
    label.textContent = parts.join(' · ');
    bar.classList.remove('hidden');
  }

  function unlockApp() {
    document.body.classList.remove('toolbox-auth-pending');
    $('toolbox-auth-gate')?.classList.add('hidden');
    ready = true;
    updateUserBar();
    document.dispatchEvent(new CustomEvent('skyfun-auth-ready', { detail: { user: session.user } }));
    syncAdminZoneEntry();
    patchShowPage();
    logPage('home');
    void maybeLineGate();
  }

  function lockApp() {
    document.documentElement.classList.remove('toolbox-auth-cached');
    document.body.classList.add('toolbox-auth-pending');
    $('toolbox-auth-gate')?.classList.remove('hidden');
    ready = false;
    updateUserBar();
    syncAdminZoneEntry();
  }

  /** 全區開通：不看處別／職稱，首頁各專區都能進（處長 12/16 23:38 T-150 加陳柏勳） */
  const FULL_ACCESS_NAMES = new Set(['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳']);

  /**
   * 處長 12/16 23:38 T-150：除了總經理室專區、業務主管專區以外，其他專區都可進的個人名單。
   * 放行：行政專區、財會專區、人資專區、客服專區、法務專區、租管師專區（及其內工具）。
   * 不放行：業務主管專區（canEnterBizSupervisor 不看這份名單）、總經理室專區的主管權限（會議計分看全部／輸入不看這份名單）。
   */
  const ZONES_EXCEPT_GM_BIZSUP_NAMES = new Set(['賴言甫']);

  /** 行政專區個人白名單（處長 2026-12-14 要求開給曹心彤） */
  const ADMIN_ZONE_EXTRA_NAMES = ['曹心彤'];

  /**
   * T-256b（處長 為倢 2026-12-29 15:15–15:16）：行政專區開給客服 9 人（個人名單，不開整個客服部／客滿部）。
   * 客服部 8 人＋客滿部 陳品蓁（正確字是「蓁」）。只開「進入行政專區、看得到裡面的工具」：
   * 原本不在行政專區規則內的人（賴言甫原本就可進，不受影響）為「行政專區瀏覽者」，
   * 行政專區工具裡只靠「進得了專區」就能寫入的功能（新增／修改／刪除／勾選／送出／發送）前端一律擋下（見 assertAdminZoneViewOnlyRpc）。
   * 不加入行政人力名單；組織圖修改、簽呈審核、送出正式回覆等限定名單的功能照原本伺服器名單。
   * 名單改動時，workers/skyfun-toolbox-api/src/subsidy-notices.js、functions/api/subsidy-notices.js 要一起改。
   */
  const ADMIN_ZONE_CS_VIEW_NAMES = new Set(['呂佩臻', '唐郁琳', '游舒涵', '蔡佳穎', '賴言甫', '陳怡均', '李曉晶', '陳思蓓', '陳品蓁']);

  /**
   * 處長 為倢 2026-12-18：趙韋竣、陳佩嬋、陳志誠 權限比照營業處經理。
   * （趙韋竣在系統內職稱空白，陳佩嬋、陳志誠為儲備處經理；系統正確姓名為「趙韋竣」，非「趙偉俊」）
   */
  const MANAGER_EQUIV_NAMES = new Set(['趙韋竣', '陳佩嬋', '陳志誠']);

  /** 營業處經理（含處經理、儲備處經理、儲備營業處經理）或比照營業處經理的個人名單；工讀生一律不算 */
  function isBranchManagerOrEquiv(me) {
    const u = me || session?.supabaseUser || session?.user || {};
    const title = String(u.jobTitle || u.job_title || '').trim();
    if (title === '工讀生') return false;
    if (title === '營業處經理' || title === '處經理' || title === '儲備處經理' || title === '儲備營業處經理') return true;
    return MANAGER_EQUIV_NAMES.has(String(u.name || '').trim());
  }

  function hasFullToolboxAccess() {
    const u = session?.supabaseUser || session?.user || {};
    return FULL_ACCESS_NAMES.has(String(u.name || '').trim());
  }

  /** T-150：總經理室、業務主管以外各專區的個人放行名單（賴言甫） */
  function hasZonesExceptGmBizSupAccess() {
    const u = session?.supabaseUser || session?.user || {};
    return ZONES_EXCEPT_GM_BIZSUP_NAMES.has(String(u.name || '').trim());
  }

  /**
   * 行政專區原本的規則（T-256b 之前）：行政、營業處經理、儲備處經理、總經理室、區協理＋個人名單。
   * 行政專區內「只靠進得了專區就能寫入」的工具，寫入權限仍以這條為準（canEditAdminZoneTools）。
   */
  function canEnterAdminZoneBase() {
    if (hasFullToolboxAccess()) return true;
    if (hasZonesExceptGmBizSupAccess()) return true;
    const u = session?.supabaseUser || session?.user || {};
    if (ADMIN_ZONE_EXTRA_NAMES.includes(String(u.name || '').trim())) return true;
    const team = String(u.team || '').trim();
    const title = String(u.jobTitle || u.job_title || '').trim();
    if (title === '工讀生') return false;
    if (team === '行政管理部' || team === '總經理室') return true;
    if (isBranchManagerOrEquiv(u)) return true;
    if (title === '營業區協理' || title === '區協理') return true;
    if (title.indexOf('行政') >= 0) return true;
    return false;
  }

  /** T-256b：是否在客服 9 人個人名單（未登入一律 false） */
  function isAdminZoneCsViewName() {
    if (!session?.user) return false;
    const u = session?.supabaseUser || session?.user || {};
    return ADMIN_ZONE_CS_VIEW_NAMES.has(String(u.name || '').trim());
  }

  /** 行政專區：原本規則，再加上 T-256b 客服 9 人個人名單（只開進入與瀏覽） */
  function canEnterAdminZone() {
    if (canEnterAdminZoneBase()) return true;
    return isAdminZoneCsViewName();
  }

  /** T-256b：行政專區瀏覽者＝只因客服 9 人名單才進得了行政專區的人（原本就有行政專區權限的人，如賴言甫，不算） */
  function isAdminZoneViewOnly() {
    if (canEnterAdminZoneBase()) return false;
    return isAdminZoneCsViewName();
  }

  /** 行政專區工具的寫入（新增／修改／刪除／勾選／送出）：維持 T-256b 之前的行政專區規則 */
  function canEditAdminZoneTools() {
    return canEnterAdminZoneBase();
  }

  /** 業務主管專區：儲備處經理以上（含營業處經理、區協理、總經理室） */
  function canEnterBizSupervisor() {
    if (hasFullToolboxAccess()) return true;
    const u = session?.supabaseUser || session?.user || {};
    const team = String(u.team || '').trim();
    const title = String(u.jobTitle || u.job_title || '').trim();
    if (title === '工讀生') return false;
    if (team === '總經理室') return true;
    if (isBranchManagerOrEquiv(u)) return true;
    if (title === '營業區協理' || title === '區協理') return true;
    return false;
  }

  /** 內勤經理級以上。比對用完整職稱，不用「包含經理」這種模糊判斷。 */
  const BACK_OFFICE_MANAGER_TITLES = [
    '經理', '部長', '協理',
    '處經理', '營業處經理', '副理',
    '區協理', '營業區協理',
    '儲備處經理', '儲備營業處經理'
  ];

  function scoreUser(me) {
    return me || session?.supabaseUser || session?.user || {};
  }

  /** 會議計分：看全部。與 SQL msb_can_view_all 同一套條件；另含比照營業處經理的個人名單（MANAGER_EQUIV_NAMES）。 */
  function canViewAllScores(me) {
    const u = scoreUser(me);
    const team = String(u.team || '').trim();
    const title = String(u.jobTitle || u.job_title || '').trim();
    if (title === '工讀生') return false;
    if (team === '總經理室') return true;
    if (title === '營業區協理' || title === '區協理') return true;
    if (isBranchManagerOrEquiv(u)) return true;
    if ((team === '行政管理部' || team === '財務部') && BACK_OFFICE_MANAGER_TITLES.indexOf(title) >= 0) return true;
    return false;
  }

  /** 會議計分：誰可以輸入。第一版與可看全部相同。 */
  function canEditScores(me) {
    return canViewAllScores(me);
  }

  /** 人資專區（及財會專區的既有名單）：行政管理部、財務部、職稱含「行政」、簡為倢／邱奕棋／黃怡婷 */
  function canEnterFinanceHr() {
    if (hasFullToolboxAccess()) return true;
    if (hasZonesExceptGmBizSupAccess()) return true;
    const u = session?.supabaseUser || session?.user || {};
    const team = String(u.team || '').trim();
    const title = String(u.jobTitle || u.job_title || '').trim();
    if (team === '行政管理部' || team === '財務部') return true;
    if (title.indexOf('行政') >= 0) return true;
    return false;
  }

  /**
   * T-256（處長 為倢 2026-12-29）：客服專區個人放行名單（客滿部 陳品蓁；正確字是「蓁」）。
   * 只放她一人，不放整個客滿部；不放業務主管專區、財會專區（FINANCE_ZONE_DENY_NAMES）或其他專區。
   * T-256b（為倢 2026-12-29 15:15–15:16）：行政專區改為開放（ADMIN_ZONE_CS_VIEW_NAMES，只開進入與瀏覽），不是由這份名單放行。
   */
  const CS_ZONE_EXTRA_NAMES = new Set(['陳品蓁']);
  function isCsZoneExtraPerson() {
    if (!session?.user) return false;
    const u = session?.supabaseUser || session?.user || {};
    return CS_ZONE_EXTRA_NAMES.has(String(u.name || '').trim());
  }

  /** 客服專區：人資專區名單，再加上客服部與 T-256 個人放行名單（之後要調整權限只改這裡） */
  function canEnterCustomerServiceZone() {
    if (canEnterFinanceHr()) return true;
    if (isCsZoneExtraPerson()) return true;
    const u = session?.supabaseUser || session?.user || {};
    const team = String(u.team || '').trim();
    return team === '客服部';
  }

  /** 部門是否為客服部（只用來放行客服專區內的個別工具，不放寬整個行政／業務主管專區） */
  function isCustomerServiceDept() {
    const u = session?.supabaseUser || session?.user || {};
    return String(u.team || '').trim() === '客服部';
  }

  /**
   * T-256：客服專區內工具（客訴處理、處長代管案件移轉）比照客服部的人：客服部，或客服專區個人放行名單（陳品蓁）。
   * 不改 isCustomerServiceDept() 本身，避免影響其他用到「部門＝客服部」的地方。
   */
  function isCustomerServiceToolUser() {
    return isCustomerServiceDept() || isCsZoneExtraPerson();
  }

  /** 法務專區：目前比照人資專區名單（之後要調整權限只改這裡） */
  function canEnterLegalZone() {
    return canEnterFinanceHr();
  }

  /**
   * 財會專區：既有財會／人資名單，再加上商辦部（只為填商辦表單，不開人資專區），
   * 以及營業處經理／儲備處經理與比照名單（處長 2026-12-18：看自己營業處的案件；不開人資專區）
   */
  function hasLegacyFinanceZoneAccess() {
    if (canEnterFinanceHr()) return true;
    const u = session?.supabaseUser || session?.user || {};
    if (isBranchManagerOrEquiv(u)) return true;
    const team = String(u.team || '').trim();
    return team === '商辦部';
  }

  /**
   * T-256（處長 為倢 2026-12-29 12:23「陳思蓓拿掉，陳品蓁不用看到」）：財會專區排除名單。
   * 名單內的人不能進財會專區、不是唯讀、看不到任何財會入口（即使部門＝客服部）。
   * 陳品蓁的客服專區放行（CS_ZONE_EXTRA_NAMES）照舊，不受影響。
   */
  const FINANCE_ZONE_DENY_NAMES = new Set(['陳思蓓', '陳品蓁']);
  function isFinanceZoneDenied() {
    if (!session?.user) return false;
    const u = session?.supabaseUser || session?.user || {};
    return FINANCE_ZONE_DENY_NAMES.has(String(u.name || '').replace(/\s/g, ''));
  }

  /**
   * T-256（處長 為倢 2026-12-29）：部門＝客服部的人也可進財會專區，但一律唯讀（只看負責區域）。
   * 排除名單（陳思蓓、陳品蓁）不算。
   * 原本就有財會權限的人（含賴言甫、租管師專區可進財會頁的人）維持原權限，不算唯讀。
   */
  function isFinanceCsViewerCandidate() {
    if (!session?.user) return false;
    if (isFinanceZoneDenied()) return false;
    return isCustomerServiceDept();
  }

  /** T-256：財會專區唯讀使用者（只能走獨立唯讀畫面與 fin_report_cs_readonly，不能送件／補件／編輯／刪除／上傳） */
  function isFinanceCsReadonly() {
    if (!isFinanceCsViewerCandidate()) return false;
    if (hasLegacyFinanceZoneAccess()) return false;
    if (canEnterRentmanagerZone()) return false;
    return true;
  }

  /**
   * T-281（為倢 2026-12-31 13:28；14:08 更正）：客服部個人名單可新增、送出，並查看／修改自己的案件。
   * 賴言甫原本就是一般填單畫面，不在這份名單。陳思蓓、陳品蓁維持排除。不自動開放給之後加入客服部的人。
   * 名單改動時 sql 的 fin_report_cs_submitter 要一起改。
   */
  const FIN_CS_SUBMIT_NAMES = new Set(['呂佩臻', '唐郁琳', '游舒涵', '蔡佳穎', '陳怡均', '李曉晶']);
  let finCsSubmitRt = { key: '', checked: false, enabled: false, submitter: false, zoneView: false, missing: false, tab: 'zone' };

  function finCsNormName(u) {
    return String((u && u.name) || '').replace(/\s/g, '');
  }
  function finCsSessionKey() {
    if (!session?.user) return '';
    return String(session.user.id || session.user.username || '') + '|' + String(session.supabaseToken || '');
  }
  function resetFinCsSubmitRt() {
    finCsSubmitRt = { key: '', checked: false, enabled: false, submitter: false, zoneView: false, missing: false, tab: 'zone' };
  }
  function syncFinCsSubmitKey() {
    const key = finCsSessionKey();
    if (finCsSubmitRt.key !== key) {
      resetFinCsSubmitRt();
      finCsSubmitRt.key = key;
    }
  }
  function isFinanceCsSubmitCandidate() {
    if (!session?.user) return false;
    const u = session.supabaseUser || session.user || {};
    if (String(u.team || '').trim() !== '客服部') return false;
    return FIN_CS_SUBMIT_NAMES.has(finCsNormName(u));
  }
  function isFinanceCsSubmitEnabled() {
    syncFinCsSubmitKey();
    return isFinanceCsSubmitCandidate() && finCsSubmitRt.checked && finCsSubmitRt.enabled && finCsSubmitRt.submitter;
  }
  function finCsZoneView() {
    if (!isFinanceCsSubmitEnabled()) return isFinanceCsReadonly();
    return !!finCsSubmitRt.zoneView;
  }
  function finCsSubmitTab() {
    syncFinCsSubmitKey();
    if (!isFinanceCsSubmitEnabled()) return 'zone';
    if (!finCsZoneView()) return 'mine';
    return finCsSubmitRt.tab === 'mine' ? 'mine' : 'zone';
  }
  function setFinCsSubmitTab(tab) {
    syncFinCsSubmitKey();
    if (!isFinanceCsSubmitEnabled()) return;
    if (!finCsZoneView()) {
      finCsSubmitRt.tab = 'mine';
      return;
    }
    finCsSubmitRt.tab = tab === 'mine' ? 'mine' : 'zone';
  }
  function isFinCsSubmitMissing() {
    syncFinCsSubmitKey();
    return isFinanceCsSubmitCandidate() && finCsSubmitRt.checked && (finCsSubmitRt.missing || !finCsSubmitRt.enabled || !finCsSubmitRt.submitter);
  }
  function applyFinCsSubmitStatus(res, err) {
    syncFinCsSubmitKey();
    finCsSubmitRt.checked = true;
    finCsSubmitRt.missing = false;
    finCsSubmitRt.enabled = false;
    finCsSubmitRt.submitter = false;
    finCsSubmitRt.zoneView = false;
    if (err) {
      const code = String(err.code || '');
      const msg = String(err.message || err || '');
      if (code === 'PGRST202' || code === '42883' || /could not find the function/i.test(msg) ||
          ((msg.indexOf('fin_report_cs_submit_status') >= 0) && /schema cache|does not exist/i.test(msg))) {
        finCsSubmitRt.missing = true;
      } else {
        finCsSubmitRt.missing = true;
      }
      return { checked: true, enabled: false, submitter: false, zoneView: false, missing: true };
    }
    if (res && res.ok === true && res.enabled === true) {
      finCsSubmitRt.enabled = true;
      finCsSubmitRt.submitter = res.submitter === true;
      finCsSubmitRt.zoneView = res.zoneView === true;
      if (!finCsSubmitRt.zoneView) finCsSubmitRt.tab = 'mine';
    }
    return {
      checked: true,
      enabled: !!finCsSubmitRt.enabled,
      submitter: !!finCsSubmitRt.submitter,
      zoneView: !!finCsSubmitRt.zoneView,
      missing: !!finCsSubmitRt.missing
    };
  }

  function canEnterFinanceZone() {
    if (isFinanceZoneDenied()) return false;
    if (hasLegacyFinanceZoneAccess()) return true;
    return isFinanceCsViewerCandidate();
  }

  /** 租管師專區：租賃管理部、行政、儲備處經理以上（含營業處經理、區協理、總經理室） */
  function canEnterRentmanagerZone() {
    if (hasFullToolboxAccess()) return true;
    if (hasZonesExceptGmBizSupAccess()) return true;
    const u = session?.supabaseUser || session?.user || {};
    const team = String(u.team || '').trim();
    const title = String(u.jobTitle || u.job_title || '').trim();
    if (title === '工讀生') return false;
    if (team === '租賃管理部') return true;
    if (team === '行政管理部' || team === '總經理室') return true;
    if (title.indexOf('行政') >= 0) return true;
    if (isBranchManagerOrEquiv(u)) return true;
    if (title === '營業區協理' || title === '區協理') return true;
    return false;
  }

  /** 客服專區內的既有工具入口：各自沿用原工具權限（不因客服專區權限放寬）；都看不到時保留「陸續建置中」 */
  const CS_SUB_EMPTY = '相關工具陸續建置中。';
  const CS_SUB_WITH_TOOLS = '客服常用工具入口；其他工具陸續建置中。';
  function syncCustomerServiceEntries(loggedIn) {
    const cdOk = loggedIn && (canEnterAdminZone() || canEnterBizSupervisor() || isCustomerServiceToolUser());
    const bctOk = loggedIn && (canEnterBizSupervisor() || isCustomerServiceToolUser());
    const csbOk = loggedIn && canEnterCustomerServiceZone();
    [['cs-complaint-desk-card', cdOk], ['cs-case-transfer-card', bctOk], ['cs-scoreboard-card', csbOk]].forEach(([id, ok]) => {
      const el = $(id);
      if (!el) return;
      el.classList.toggle('hidden', !ok);
      el.toggleAttribute('aria-hidden', !ok);
    });
    const any = cdOk || bctOk || csbOk;
    $('cs-tools')?.classList.toggle('hidden', !any);
    const sub = $('cs-zone-sub');
    if (sub) sub.textContent = any ? CS_SUB_WITH_TOOLS : CS_SUB_EMPTY;
  }

  function syncAdminZoneEntry() {
    const loggedIn = !!session?.user;
    const adminOk = loggedIn && canEnterAdminZone();
    document.querySelectorAll('.home-card-administration').forEach((el) => {
      el.classList.toggle('hidden', !adminOk);
      el.toggleAttribute('aria-hidden', !adminOk);
    });
    /* T-256b：行政專區瀏覽者 → 標記 html.admin-zone-view-only 並顯示「只能查看」提示；登出／換人時一併還原 */
    const adminVo = loggedIn && isAdminZoneViewOnly();
    document.documentElement.classList.toggle('admin-zone-view-only', adminVo);
    const voNote = $('adz-view-only-note');
    if (voNote) voNote.classList.toggle('hidden', !adminVo);
    const bizSupOk = loggedIn && canEnterBizSupervisor();
    document.querySelectorAll('.home-card-biz-sup').forEach((el) => {
      el.classList.toggle('hidden', !bizSupOk);
      el.toggleAttribute('aria-hidden', !bizSupOk);
    });
    const finOk = loggedIn && canEnterFinanceZone();
    document.querySelectorAll('.home-card-finance').forEach((el) => {
      el.classList.toggle('hidden', !finOk);
      el.toggleAttribute('aria-hidden', !finOk);
    });
    /* T-256：財會唯讀使用者 → 標記並切換財會專區為獨立唯讀畫面；登出／換人時一併還原（不殘留權限或資料） */
    syncFinCsSubmitKey();
    if (!loggedIn) resetFinCsSubmitRt();
    const finRo = loggedIn && isFinanceCsReadonly();
    document.documentElement.classList.toggle('fin-cs-readonly', finRo);
    const finSubmit = loggedIn && isFinanceCsSubmitEnabled();
    document.documentElement.classList.toggle('fin-cs-submit', finSubmit);
    const finTab = finSubmit ? finCsSubmitTab() : '';
    document.documentElement.classList.toggle('fin-cs-tab-mine', finTab === 'mine');
    document.documentElement.classList.toggle('fin-cs-tab-zone', finTab === 'zone');
    try { window.FinCsReadonly?.sync?.(); } catch (e) { /* ignore */ }
    try { window.FinCsSubmit?.sync?.(); } catch (e) { /* ignore */ }
    const hrOk = loggedIn && canEnterFinanceHr();
    document.querySelectorAll('.home-card-hr').forEach((el) => {
      el.classList.toggle('hidden', !hrOk);
      el.toggleAttribute('aria-hidden', !hrOk);
    });
    const csOk = loggedIn && canEnterCustomerServiceZone();
    document.querySelectorAll('.home-card-cs').forEach((el) => {
      el.classList.toggle('hidden', !csOk);
      el.toggleAttribute('aria-hidden', !csOk);
    });
    syncCustomerServiceEntries(loggedIn);
    const legalOk = loggedIn && canEnterLegalZone();
    document.querySelectorAll('.home-card-legal').forEach((el) => {
      el.classList.toggle('hidden', !legalOk);
      el.toggleAttribute('aria-hidden', !legalOk);
    });
    const rentmgrOk = loggedIn && canEnterRentmanagerZone();
    document.querySelectorAll('.home-card-rentmgr').forEach((el) => {
      el.classList.toggle('hidden', !rentmgrOk);
      el.toggleAttribute('aria-hidden', !rentmgrOk);
    });
  }

  function applySupabaseSession(token, user) {
    /* T-230：換人／換 token 時不沿用前一人進行中的共用請求 */
    if (!session || session.supabaseToken !== token || String(session.user?.id ?? '') !== String(user?.id ?? '')) {
      clearShared();
    }
    session = {
      supabaseToken: token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name || user.username,
        role: user.role || 'business',
        status: user.status,
        team: user.team || '',
        jobTitle: user.jobTitle || user.job_title || ''
      },
      supabaseUser: user
    };
    persistSession();
  }

  async function validateSession(stored) {
    const token = stored?.supabaseToken || stored?.token;
    if (!token) return false;
    const data = await rpc('toolbox_me', { p_token: token });
    if (!data?.ok || !data.user) return false;
    applySupabaseSession(token, data.user);
    return true;
  }

  async function enter(username, password) {
    const data = await rpc('toolbox_enter', {
      p_username: username,
      p_password: password
    });
    if (!data?.ok || !data.token) throw new Error(data?.error || '無法登入');
    applySupabaseSession(data.token, data.user);
    await finishAuthEntryWhenReady();
  }

  /**
   * T-207：登入表單提早綁定後，使用者可能在頁面還沒解析完（DOMContentLoaded 前）就登入成功。
   * 此時後面的業務模組尚未載入、還沒監聽 skyfun-auth-ready，所以先記下、等 DOMContentLoaded 再進站。
   */
  async function finishAuthEntryWhenReady() {
    if (!domReady) {
      pendingFinish = true;
      setGateMessage('登入成功，正在載入工具箱…', false);
      return;
    }
    await finishAuthEntry();
  }

  async function register(username, password, name, team) {
    const data = await rpc('toolbox_register', {
      p_username: username,
      p_password: password,
      p_name: name || '',
      p_team: team || ''
    });
    if (!data?.ok) throw new Error(data?.error || '註冊失敗');
    return data;
  }

  async function logout() {
    try {
      if (session?.supabaseToken) {
        await rpc('toolbox_logout', { p_token: session.supabaseToken });
      }
    } catch (err) {
      // 本機一樣登出；伺服器端的登入狀態沒清掉時留個紀錄方便查（不印 token）
      console.warn('[toolbox-auth] 伺服器登出失敗，本機已登出：', err?.message || err);
    }
    clearStored();
    session = null;
    clearShared();
    ready = false;
    hideTeamGate();
    hideIdentityGate();
    Object.assign(lineGate, { checked: false, code: '', expiresAt: '', error: '' });
    $('toolbox-line-gate')?.classList.add('hidden');
    lockApp();
    setMode('login');
    setGateMessage('已登出', false);
    $('toolbox-auth-username')?.focus();
  }

  let lastUsagePage = '';
  let usageTimer = null;

  function logPage(pageName) {
    if (!ready || !session?.supabaseToken || !pageName) return;
    if (pageName === lastUsagePage) return;
    lastUsagePage = pageName;
    clearTimeout(usageTimer);
    usageTimer = setTimeout(() => {
      rpc('toolbox_usage', { p_token: session.supabaseToken, p_page: pageName }).catch(() => {});
    }, 400);
  }

  function patchShowPage() {
    if (!window.showPage || window.showPage._skyfunAuthPatched) return;
    const orig = window.showPage;
    window.showPage = function (pageName, opts) {
      logPage(pageName);
      return orig(pageName, opts);
    };
    window.showPage._skyfunAuthPatched = true;
  }

  /** 使用者列的登出／修改密碼按鈕在登入框後面的 DOM；提早 init 時還不存在，DOMContentLoaded 再補綁（只綁一次） */
  function bindUserBarButtons() {
    const logoutBtn = $('toolbox-logout');
    if (logoutBtn && logoutBtn.dataset.authBound !== '1') {
      logoutBtn.dataset.authBound = '1';
      logoutBtn.addEventListener('click', () => {
        logout().catch(() => {});
      });
    }
    const chpwBtn = $('toolbox-change-pw');
    if (chpwBtn && chpwBtn.dataset.authBound !== '1') {
      chpwBtn.dataset.authBound = '1';
      chpwBtn.addEventListener('click', () => {
        showChangePwGate();
      });
    }
  }

  function bindGate() {
    if (!document.getElementById('toolbox-auth-username')) {
      rebuildGateForm();
    } else {
      populateDepartmentSelect($('toolbox-auth-team'));
    }
    wireRegisterSwitch();
    setMode('login');

    $('toolbox-auth-submit')?.addEventListener('click', async () => {
      const username = $('toolbox-auth-username')?.value?.trim() || '';
      const password = $('toolbox-auth-password')?.value || '';
      const password2 = $('toolbox-auth-password2')?.value || '';
      const displayName = $('toolbox-auth-displayname')?.value?.trim() || '';
      const team = $('toolbox-auth-team')?.value?.trim() || '';

      if (!username) {
        setGateMessage('請輸入帳號', true);
        return;
      }
      if (mode === 'forgot') {
        const realname = $('toolbox-auth-realname')?.value?.trim() || '';
        if (!twIdOk(username)) {
          setGateMessage('帳號請輸入身分證字號（與公司系統相同）', true);
          return;
        }
        if (!realname) {
          setGateMessage('請輸入姓名', true);
          return;
        }
        setGateMessage('');
        setGateLoading(true, submitLoadingLabel());
        loginInFlight = true;
        try {
          const data = await rpc('toolbox_reset_password', { p_username: username, p_name: realname });
          if (!data?.ok || !data.token) throw new Error(data?.error || '重設失敗');
          applySupabaseSession(data.token, data.user);
          setGateMessage(data.message || '密碼已重設，已直接登入', false);
          await finishAuthEntryWhenReady();
        } catch (e) {
          setGateMessage(e.message || '重設失敗', true);
        } finally {
          loginInFlight = false;
          setGateLoading(false);
        }
        return;
      }
      if (!password) {
        setGateMessage('請輸入密碼', true);
        return;
      }
      if (mode === 'register') {
        if (!twIdOk(username)) {
          setGateMessage('帳號請輸入身分證字號（與公司系統相同）', true);
          return;
        }
        if (normId(password) !== normId(username)) {
          setGateMessage('密碼請輸入身分證字號（與公司系統相同）', true);
          return;
        }
        if (normId(password) !== normId(password2)) {
          setGateMessage('兩次密碼不一致', true);
          return;
        }
        if (!realNameOk(displayName)) {
          setGateMessage('姓名請填本名（與身分證相同）', true);
          return;
        }
        if (!team) {
          setGateMessage('請選擇處別', true);
          return;
        }
      }

      setGateMessage('');
      setGateLoading(true, submitLoadingLabel());
      loginInFlight = true;
      try {
        if (mode === 'register') {
          const data = await register(username, password, displayName, team);
          setMode('login');
          $('toolbox-auth-password').value = '';
          setGateMessage(data.message || '註冊成功，請等待核准', false);
        } else {
          await enter(username, password);
        }
      } catch (e) {
        const msg = String(e.message || '');
        if (/failed to fetch|NetworkError|Load failed/i.test(msg)) {
          setGateMessage('無法連線 Supabase，請檢查設定與網路', true);
        } else {
          setGateMessage(msg || '操作失敗', true);
        }
      } finally {
        loginInFlight = false;
        setGateLoading(false);
      }
    });

    bindUserBarButtons();

    ['toolbox-auth-username', 'toolbox-auth-password', 'toolbox-auth-password2', 'toolbox-auth-realname'].forEach((id) => {
      $(id)?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') $('toolbox-auth-submit')?.click();
      });
    });
  }

  /** T-230：權限相關欄位快照（正規化後的 session.user ＋ 原始 supabaseUser 會影響權限／閘道的欄位） */
  const AUTH_RAW_KEYS = ['id', 'username', 'name', 'role', 'status', 'team', 'jobTitle', 'job_title', 'department', 'dept',
    'title', 'office', 'area', 'region', 'zone', 'permissions', 'perms', 'flags', 'needsIdentity', 'identityIssues'];
  function authSnapshot() {
    if (!session) return '';
    const u = session.user || {};
    const raw = session.supabaseUser || {};
    return stableKey({
      token: session.supabaseToken || '',
      user: { id: u.id, username: u.username, name: u.name, role: u.role, status: u.status, team: u.team, jobTitle: u.jobTitle },
      raw: AUTH_RAW_KEYS.map((k) => [k, raw[k] === undefined ? null : raw[k]])
    });
  }

  async function restoreOptimistic(stored) {
    const token = stored.supabaseToken || stored.token;
    applySupabaseSession(token, stored.supabaseUser || stored.user);
    await finishAuthEntry();
    let data;
    try {
      ensureClient();
      data = await rpc('toolbox_me', { p_token: token });
    } catch {
      return;
    }
    if (data?.ok && data.user) {
      const before = authSnapshot();
      applySupabaseSession(token, data.user);
      updateUserBar();
      /* T-230：伺服器回來的使用者與樂觀還原的快取在權限相關欄位完全相同 → 不再發第二次 skyfun-auth-ready；
       * 任何不同（或還沒解鎖、沒發過第一次）就照舊再發 */
      if (!ready || before !== authSnapshot()) {
        document.dispatchEvent(new CustomEvent('skyfun-auth-ready', { detail: { user: session.user } }));
      }
      if (needsIdentity()) showIdentityGate();
      else if (needsTeam()) showTeamGate();
      else if (!ready) {
        hideTeamGate();
        unlockApp();
      }
      return;
    }
    clearStored();
    session = null;
    hideTeamGate();
    hideIdentityGate();
    lockApp();
    setMode('login');
    setGateMessage(data?.error || '登入已失效，請重新登入', true);
  }

  async function restoreSession() {
    const cached = loadStored();
    const cachedUser = cached?.supabaseUser || cached?.user;
    if ((cached?.supabaseToken || cached?.token) && cachedUser?.id) {
      await restoreOptimistic(cached);
      return;
    }
    setGateLoading(true);
    setGateMessage('正在連線…', false);
    try {
      ensureClient();
      const stored = loadStored();
      if (stored?.supabaseToken || stored?.token) {
        try {
          if (await validateSession(stored)) {
            await finishAuthEntry();
            return;
          }
          clearStored();
        } catch (e) {
          clearStored();
          if (e?.message) setGateMessage(e.message, true);
          return;
        }
      }
      lockApp();
    } catch (e) {
      setGateMessage(e.message || '連線失敗', true);
      lockApp();
    } finally {
      setGateLoading(false);
      const btn = $('toolbox-auth-submit');
      if (btn) btn.disabled = false;
      const msgEl = $('toolbox-auth-msg');
      if (msgEl && !msgEl.classList.contains('is-error') && msgEl.textContent === '正在連線…') {
        setGateMessage('');
      }
    }
  }

  /*
   * T-207：init 分兩段
   *   init()        ：登入框（#toolbox-auth-gate）一出現就執行（script 緊接在 gate 之後），立刻綁定送出鈕，
   *                   使用者不用等整頁上萬行 HTML／上百支 JS 載完才能按「進入工具箱」。只執行一次。
   *   onDomReady()  ：DOMContentLoaded 後才做需要後段 DOM 或會通知其他模組的事（還原登入、解鎖、
   *                   skyfun-auth-ready 事件、使用者列按鈕、處別下拉重填），時機與修改前相同。
   */
  let initDone = false;
  let domReady = false;
  let domReadyDone = false;
  let loginInFlight = false;
  let pendingFinish = false;

  function init() {
    if (initDone) return;
    initDone = true;
    try {
      sessionStorage.setItem('motivation-shown', '1');
    } catch {
      /* ignore */
    }
    document.getElementById('motivation-modal')?.classList.add('hidden');
    bindGate();

    const stored = loadStored();
    const prefill = stored?.supabaseUser?.username || stored?.user?.username || '';
    if (prefill && $('toolbox-auth-username') && !$('toolbox-auth-username').value) {
      $('toolbox-auth-username').value = prefill;
    }
  }

  function onDomReady() {
    if (domReadyDone) return;
    domReadyDone = true;
    domReady = true;
    document.body.classList.add('toolbox-auth-pending', 'toolbox-pages-lite');
    document.getElementById('motivation-modal')?.classList.add('hidden');
    /* 提早 init 時 js/skyfun-departments.js 尚未載入（用 fallback 清單）；載入後重填一次，保留使用者已選值 */
    const teamSel = $('toolbox-auth-team');
    if (teamSel && typeof window.buildSkyfunDepartmentSelectHtml === 'function') {
      populateDepartmentSelect(teamSel, teamSel.value);
    }
    bindUserBarButtons();
    if (pendingFinish && session) {
      /* DOMContentLoaded 前已登入成功：現在才進站（各模組此時已載入並監聽 skyfun-auth-ready） */
      pendingFinish = false;
      void finishAuthEntry();
      return;
    }
    if (loginInFlight) {
      /* 登入請求仍在進行：不要再跑 restoreSession（避免按鈕狀態被改、重複連線），結果出來後由送出流程處理 */
      lockApp();
      return;
    }
    void restoreSession();
  }

  /*
   * DOMContentLoaded 的執行順序要與修改前相同：修改前本檔在頁尾（js/skyfun-departments.js 之後）才註冊
   * DOMContentLoaded，所以排在它前面的模組的 DOMContentLoaded handler 先跑、之後才還原登入／發 skyfun-auth-ready。
   * index.html 在原位置留一行 inline「window.skyfunAuth.armDomReady()」→ 在原位置註冊 onDomReady，順序完全不變。
   * 保險：頁面沒有這行時，等所有 DOMContentLoaded handler 跑完（setTimeout 0）再執行。onDomReady 只會執行一次。
   */
  function armDomReady() {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
    } else {
      onDomReady();
    }
  }

  function boot() {
    init();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => { setTimeout(onDomReady, 0); }, { once: true });
    } else {
      onDomReady();
    }
  }

  window.skyfunAuth = {
    isReady: () => ready,
    getToken: () => {
      if (session?.supabaseToken) return session.supabaseToken;
      try {
        const s = loadStored();
        return (s && (s.supabaseToken || s.token)) || '';
      } catch {
        return '';
      }
    },
    getUser: () => session?.user || null,
    canEnterAdminZone,
    isAdminZoneViewOnly,
    canEditAdminZoneTools,
    canEnterBizSupervisor,
    canEnterFinanceHr,
    canEnterCustomerServiceZone,
    isCustomerServiceDept,
    isCustomerServiceToolUser,
    isFinanceCsReadonly,
    isFinanceZoneDenied,
    isFinanceCsSubmitCandidate,
    isFinanceCsSubmitEnabled,
    finCsZoneView,
    finCsSubmitTab,
    setFinCsSubmitTab,
    isFinCsSubmitMissing,
    applyFinCsSubmitStatus,
    resetFinCsSubmitRt,
    syncAdminZoneEntry,
    canEnterLegalZone,
    canEnterFinanceZone,
    canEnterRentmanagerZone,
    canViewAllScores,
    canEditScores,
    isBranchManagerOrEquiv,
    hasFullToolboxAccess,
    hasZonesExceptGmBizSupAccess,
    getProfile: () => null,
    rpc,
    bg,
    authHeaders: () => ({ 'Content-Type': 'application/json' }),
    authFetch: async () => {
      throw new Error('GitHub Pages 靜態版不提供 API，請改用 Render 完整版');
    },
    logPage,
    patchShowPage,
    logout,
    toggleRegisterMode,
    armDomReady,
    mode: 'supabase-password-static'
  };

  /* T-207：登入框已存在（index.html 把本檔放在 #toolbox-auth-gate 之後）就立刻綁定；否則等 DOMContentLoaded */
  if (document.getElementById('toolbox-auth-gate') || document.readyState !== 'loading') {
    boot();
  } else {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  }
})();
