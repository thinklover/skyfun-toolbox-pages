/**
 * 系統欄位更改通報（業務／租管師／行政共用）
 */
(function () {
  'use strict';

  const BACK_KEY = 'bsc-back';
  const BACK_LABEL = {
    business: '業務專區',
    administration: '行政專區',
    rentmanager: '租管師專區'
  };
  function syncBackBtn() {
    const btn = $('bsc-back-btn');
    if (!btn) return;
    let key = '';
    try { key = sessionStorage.getItem(BACK_KEY) || ''; } catch (_) { key = ''; }
    if (!BACK_LABEL[key]) key = 'business';
    btn.textContent = '← 返回' + BACK_LABEL[key];
  }
  function goBack() {
    let key = '';
    try { key = sessionStorage.getItem(BACK_KEY) || ''; } catch (_) { key = ''; }
    if (!BACK_LABEL[key]) key = 'business';
    if (typeof showPage === 'function') showPage(key);
  }
  window.bscGoBack = goBack;

  function entryZone() {
    let key = '';
    try { key = sessionStorage.getItem(BACK_KEY) || ''; } catch (_) { key = ''; }
    return BACK_LABEL[key] ? key : 'business';
  }
  function isRentmgrEntry() {
    return entryZone() === 'rentmanager';
  }
  function isRentmgrCase(r) {
    const extra = (r && r.transferExtra) || {};
    return String(extra.route || '') === 'rentmgr' || isRentmgrEntry();
  }
  /** 行政管理部侯思廷不是營業處經理，只有北四處、北五處的填寫人可選她（後端 RPC 也會擋） */
  const EXTRA_MODIFIER = '侯思廷';
  const EXTRA_MODIFIER_TEAMS = ['北四處', '北五處'];
  function canPickExtraModifier() {
    return EXTRA_MODIFIER_TEAMS.includes(String(meUser()?.team || '').trim());
  }
  /** 營業處經理名單；侯思廷只給北四、北五。keepName＝退回重送時案件原本的修改人，不論如何都保留 */
  function visibleManagers(list, keepName) {
    const keep = String(keepName || '').trim();
    const ok = canPickExtraModifier();
    return (list || []).filter((m) => {
      const n = String(m?.name || '').trim();
      return n !== EXTRA_MODIFIER || ok || n === keep;
    });
  }
  function modifierList() {
    return isRentmgrEntry() ? (state.rentmgrAdmins || []) : visibleManagers(state.managers);
  }
  function modifierPlaceholder() {
    return isRentmgrEntry() ? '請選擇租賃管理部行政' : '請選擇營業處經理';
  }
  function modifierLabelText() {
    return isRentmgrEntry()
      ? '修改人（租賃管理部行政）'
      : '修改人（營業處經理）';
  }

  const MAX_FILES = 10;
  const MAX_SIZE = 10 * 1024 * 1024;
  const RING_LEN = 2 * Math.PI * 42;
  const NODE_OPTIONS = ['物件資料', '安全檢核表', '房客相關資料', '契約書內容'];
  const RENT_NODE = '物件租金';
  const SELF_EDIT_NODES = NODE_OPTIONS.slice();
  const NODE_ALIASES = {
    '物件': '物件資料',
    '物件資料（租金除外）': '物件資料',
    '物件資料': '物件資料',
    '房客': '房客相關資料',
    '合約': '契約書內容'
  };
  const CONTRACT_STATUSES = ['預審中', '預審通過', '預審退件', '複審中', '複審退件', '複審通過', '待產編', '已生效'];
  const SELF_EDIT_STATUSES = ['預審中', '預審通過', '預審退件', '複審中', '複審退件'];
  const SELF_EDIT_MSG = '此情況行政、主管（含處長）可自行修改';
  const SYS_PREFIX_RE = /^【系統問題｜契約狀態：([^｜\n】]+)(?:｜修改項目：([^｜】]+))?(?:｜細項：([^】]+))?】\n?/;
  const BUG_PREFIX_RE = /^【系統修改BUG】\n?/;
  const ADMIN_LEAD_TITLE = '行政專員組長';
  const ADMIN_LEAD_NAMES = ['侯思廷', '童翊桓', '李芷琳'];

  function normalizeNode(n) {
    const v = String(n || '').trim();
    return NODE_ALIASES[v] || v;
  }

  function displayNode(n) {
    return normalizeNode(n) || String(n || '');
  }

  function isAllowedNode(n) {
    const v = normalizeNode(n);
    return NODE_OPTIONS.includes(v) || v === RENT_NODE;
  }

  function readNodes(selector) {
    const seen = [];
    Array.from(document.querySelectorAll(selector))
      .map((el) => normalizeNode(el.value))
      .filter((v) => isAllowedNode(v))
      .forEach((v) => { if (!seen.includes(v)) seen.push(v); });
    return seen;
  }

  function setNodeChecks(scopeSel, nodes) {
    const canon = (nodes || []).map(normalizeNode);
    document.querySelectorAll(scopeSel).forEach((el) => {
      el.checked = canon.includes(el.value);
    });
    const root = document.querySelector(scopeSel);
    const form = root && root.closest('form, #bsc-edit-modal, #bsc-form');
    if (form) {
      const rent = form.querySelector('input[value="物件租金"]');
      const obj = form.querySelector('input[value="物件資料"]');
      if (rent && rent.checked && obj) obj.checked = true;
    }
  }

  function sanitizeModifyFields(s) {
    return String(s || '').replace(/[｜】\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
  }

  function readModifyFields(prefix) {
    const el = document.getElementById(prefix ? 'bsc-edit-modify-fields' : 'bsc-modify-fields');
    return sanitizeModifyFields(el && el.value);
  }

  function setModifyFields(prefix, text) {
    const el = document.getElementById(prefix ? 'bsc-edit-modify-fields' : 'bsc-modify-fields');
    if (el) el.value = sanitizeModifyFields(text);
  }

  function parseModifyFields(r) {
    const x = (r && r.transferExtra) || {};
    const fromExtra = sanitizeModifyFields(x.modifyFields);
    if (fromExtra) return fromExtra;
    const m = String(r && r.content || '').match(SYS_PREFIX_RE);
    return m && m[3] ? sanitizeModifyFields(m[3]) : '';
  }

  function bindNodeRentSync(root) {
    if (!root) return;
    const obj = root.querySelector('input[value="物件資料"]');
    const rent = root.querySelector('input[value="物件租金"]');
    if (!obj || !rent || rent.dataset.rentBound) return;
    rent.dataset.rentBound = '1';
    rent.addEventListener('change', () => {
      if (rent.checked) obj.checked = true;
    });
    obj.addEventListener('change', () => {
      if (!obj.checked) rent.checked = false;
    });
  }

  const STATUS_LABEL = { pending: '處理中', done: '已完成', rejected: '已退回' };
  const LEVEL_LABEL = {
    manager: '待營業處經理',
    admin: '待行政協辦',
    super: '待管理員',
    author: '已退回・待你修改重送'
  };
  const LEVEL_LABEL_RENTMGR = {
    manager: '待租管行政',
    admin: '待租管行政',
    super: '待管理員',
    author: '已退回・待你修改重送'
  };
  const TEAM_ORDER = [
    '北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '桃一處', '竹一處', '宜一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處',
    '彰一處', '嘉一處', '南一處', '南二處', '高一處', '高二處'
  ];
  /** 依填寫人處別預設修改人（營業處經理）。名單裡找不到該人就不預選。 */
  const DEFAULT_MODIFIER_BY_TEAM = {
    '北四處': '侯思廷',
    '北五處': '侯思廷'
  };
  /** 這些處長可不經行政，直接把承辦中的案件轉給管理員黃怡婷 */
  const DIRECT_SUPER_MANAGERS = ['葉建志'];

  const state = {
    busy: false,
    files: [],
    rows: [],
    inbox: [],
    transferred: [],
    completed: [],
    managers: [],
    rentmgrAdmins: [],
    admins: [],
    msg: '',
    msgType: '',
    pendingPayload: null,
    xferId: null,
    xferFiles: [],
    xferMates: [],
    formMates: [],
    rejectId: null,
    doneId: null,
    editId: null,
    editRow: null,
    editMode: 'resubmit', // resubmit | patch
    editKept: [],
    editNewFiles: [],
    detailKey: '', // sales: sent | returned | done｜handler: sent | pending | done | transferred
    search: '',
    month: currentTaipeiMonthKey(), // ''＝全部；YYYY-MM（台北時區、依送出時間）；開頁預設台北當月，使用者手動選擇後保留
    role: { name: '', team: '', title: '', role: 'guest' }
  };

  const DETAIL_TITLE = {
    sent: '已送出案件明細',
    returned: '已退回案件明細（請修改後重新送出）',
    pending: '待處理案件明細（依層級指派給你）',
    done: '已完成案件明細',
    transferred: '已轉出案件明細（追蹤後續處理）'
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }


  function createdMonthKey(r) {
    const d = new Date(r && r.createdAt ? r.createdAt : 0);
    if (Number.isNaN(d.getTime()) || !r || !r.createdAt) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(d);
    const y = parts.find((x) => x.type === 'year')?.value;
    const m = parts.find((x) => x.type === 'month')?.value;
    return y && m ? `${y}-${m}` : '';
  }

  /** 台北時區「現在」的 YYYY-MM（即時計算，跨月／跨年以台北時間為準） */
  function currentTaipeiMonthKey(now) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(now || new Date());
    const y = parts.find((x) => x.type === 'year')?.value;
    const m = parts.find((x) => x.type === 'month')?.value;
    return y && m ? `${y}-${m}` : '';
  }

  function monthLabel(key) {
    const m = String(key || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return '全部月份';
    return `${Number(m[1]) - 1911}年${Number(m[2])}月`;
  }

  function matchMonth(r) {
    if (!state.month) return true;
    return createdMonthKey(r) === state.month;
  }

  function applyMonth(rows) {
    return (rows || []).filter(matchMonth);
  }

  function stripSysPrefix(text) {
    return String(text || '').replace(SYS_PREFIX_RE, '').replace(BUG_PREFIX_RE, '').replace(/【系統修改BUG】\n?/g, '').trim();
  }

  function withSysPrefix(content, issue, bug, modifyFields) {
    const body = stripSysPrefix(content);
    const parts = [];
    if (issue && issue.systemIssue) {
      const status = String(issue.contractStatus || '').trim();
      const fieldsTxt = sanitizeModifyFields(modifyFields);
      if (status) parts.push(`【系統問題｜契約狀態：${status}${fieldsTxt ? `｜細項：${fieldsTxt}` : ''}】`);
    }
    if (bug) parts.push('【系統修改BUG】');
    return parts.length ? parts.join('\n') + '\n' + body : body;
  }

  function isAdminLead(a) {
    const title = String(a?.title || '').trim();
    const name = String(a?.name || '').trim();
    return title === ADMIN_LEAD_TITLE || ADMIN_LEAD_NAMES.includes(name);
  }

  function parseSystemBug(r) {
    const x = (r && r.transferExtra) || {};
    if (x.systemBug) return true;
    return /【系統修改BUG】/.test(String(r && r.content || ''));
  }

  function isSystemBugCase(r) {
    return !!(r && parseSystemBug(r));
  }

  function readSystemBug(prefix) {
    return !!(document.getElementById(prefix ? 'bsc-edit-sysbug' : 'bsc-sysbug')?.checked);
  }

  function setIssueMoreOpen(prefix, open) {
    const toggle = document.getElementById(prefix ? 'bsc-edit-issue-more-toggle' : 'bsc-issue-more-toggle');
    const box = document.getElementById(prefix ? 'bsc-edit-issue-more-box' : 'bsc-issue-more-box');
    const checked = readSystemBug(prefix);
    const show = !!(open || checked);
    if (box) box.hidden = !show;
    if (toggle) {
      toggle.setAttribute('aria-expanded', show ? 'true' : 'false');
      toggle.textContent = show
        ? (checked ? '收合選項（已選系統修改BUG）' : '收合選項')
        : '更多選項';
    }
  }

  function toggleIssueMore(prefix) {
    const box = document.getElementById(prefix ? 'bsc-edit-issue-more-box' : 'bsc-issue-more-box');
    const nowOpen = !!(box && !box.hidden);
    setIssueMoreOpen(prefix, !nowOpen);
  }

  function parseSystemIssue(r) {
    const x = (r && r.transferExtra) || {};
    if (x.systemIssue) {
      return {
        systemIssue: true,
        contractStatus: String(x.contractStatus || '').trim()
      };
    }
    const m = String(r && r.content || '').match(SYS_PREFIX_RE);
    if (!m) return { systemIssue: false, contractStatus: '' };
    return {
      systemIssue: true,
      contractStatus: String(m[1] || '').trim()
    };
  }

  function isSystemIssueCase(r) {
    return !!(r && parseSystemIssue(r).systemIssue);
  }

  /**
   * 處長 2026-12-08 13:18：物件押金要管理員才能改；房客存摺行政、主管（含處長）可自行修改。
   * - 物件押金：需修改節點含「物件資料」，且「要修改的欄位」或內容有「押金」→ 不可自行修改（轉管理員可點）。
   *   押金判斷放在契約狀態之前，所以預審中～複審退件、複審通過、待產編、已生效都一樣。
   * - 房客存摺：需修改節點含「房客相關資料」，且文字有「存摺」（含舊寫法「存折」）、沒寫「房東」
   *   → 可自行修改。舊單（沒有系統問題前綴）與複審通過以後的狀態也算。
   * - 同一張單兩者都符合時，押金優先（需管理員）。
   * 處長 2026-12-14：「得提前解約」改成「不得」只有管理員可以改。
   * - 提前解約：「要修改的欄位」或內容有「提前解約」（字間可有空白）→ 不可自行修改（處長與行政可按轉交管理員）。
   *   不看節點、不論契約狀態與新舊單。順序：押金 → 提前解約 → 房客存摺（提前解約優先於存摺）。
   * 後端 biz_system_change_transfer 轉管理員時也會用同一個判斷擋下，見 supabase/pending-bsc-deposit-passbook/
   * 與 supabase/pending-early-termination-super-20261214/。
   */
  const DEPOSIT_RE = /押金/;
  const PASSBOOK_RE = /存[摺折]/;
  const LANDLORD_RE = /房東/;
  const EARLY_TERMINATION_RE = /提\s*前\s*解\s*約/;

  function caseFieldText(r) {
    return `${parseModifyFields(r)}\n${String(r && r.content || '')}`;
  }

  /**
   * 表單即時提示（2026-12-14）：新送出表單／修改對話框的「要修改的欄位」或內容提到提前解約時，
   * 顯示「只有管理員可以修改」提示。用同一個 EARLY_TERMINATION_RE，只影響畫面，不改送出流程。
   */
  function syncEarlyTermNotice(prefix) {
    const fields = $(prefix ? 'bsc-edit-modify-fields' : 'bsc-modify-fields');
    const content = $(prefix ? 'bsc-edit-content' : 'bsc-content');
    const notice = $(prefix ? 'bsc-edit-earlyterm-notice' : 'bsc-earlyterm-notice');
    if (!notice) return;
    const text = `${String(fields && fields.value || '')}\n${String(content && content.value || '')}`;
    notice.hidden = !EARLY_TERMINATION_RE.test(text);
  }

  function hasNormalizedNode(nodes, target) {
    return (nodes || []).map(normalizeNode).includes(target);
  }

  function isPropertyDepositCase(r) {
    return hasNormalizedNode(r && r.nodes, '物件資料') && DEPOSIT_RE.test(caseFieldText(r));
  }

  function isTenantPassbookCase(r) {
    const text = caseFieldText(r);
    return hasNormalizedNode(r && r.nodes, '房客相關資料')
      && PASSBOOK_RE.test(text)
      && !LANDLORD_RE.test(text);
  }

  /**
   * T-249（為倢 2026-12-28）：「期數」只能由管理員修改。
   * - 「要修改的欄位」（parseModifyFields：transferExtra.modifyFields，舊資料回退內容前綴「細項」）
   *   含「期數」子字串 → 不可自行修改，轉交管理員可點。涵蓋房客社宅期數、物件社宅期數、社宅期數、
   *   物件期數、契約期數、轉期數等所有自由輸入寫法；不論契約狀態、不論節點、含多欄位混合。
   * - 放在最前面，優先於物件押金／提前解約／房客存摺。
   * - 只看「要修改的欄位」，不看內容補充說明（內容提到期數但欄位不是期數者維持原規則，例如 id 774）。
   * 後端 biz_system_change_is_self_editable 同步判斷，見 supabase/pending-t249-term-admin-only/。
   */
  const TERM_FIELD_RE = /期數/;

  function isTermFieldCase(r) {
    return TERM_FIELD_RE.test(parseModifyFields(r));
  }

  function isSelfEditableCase(r) {
    if (isTermFieldCase(r)) return false;
    if (isPropertyDepositCase(r)) return false;
    if (EARLY_TERMINATION_RE.test(caseFieldText(r))) return false;
    if (isTenantPassbookCase(r)) return true;
    return isSelfEditableIssue(parseSystemIssue(r), r && r.nodes);
  }

  function hasRentNode(nodes) {
    return (nodes || []).map(normalizeNode).includes(RENT_NODE);
  }

  function isSelfEditableIssue(issue, nodes) {
    if (!issue || !issue.systemIssue) return false;
    if (hasRentNode(nodes)) return false;
    if (!SELF_EDIT_STATUSES.includes(issue.contractStatus)) return false;
    const list = (nodes || []).map(normalizeNode).filter((n) => n && n !== RENT_NODE);
    if (!list.length) return true;
    return list.every((n) => SELF_EDIT_NODES.includes(n));
  }

  /**
   * 處長 2026-12-14 10:58：填寫人「修改並重新送出」時可直接轉給管理員（黃怡婷）。
   * 只在 resubmit 模式判斷（補件 patch 模式一律 false）。
   * 以「重送後的案件」判斷：用對話框目前的內容組一個暫時案件
   *   { content: withSysPrefix(...), nodes, transferExtra: { ...原 transferExtra, systemIssue, contractStatus, modifyFields } }
   * needsSuper ＝ !isSelfEditableCase(暫時案件) 且下列任一：
   *   - 原案件是系統問題（isSystemIssueCase(原案件)），且已選契約狀態；
   *   - 「要修改的欄位」含「期數」（T-249，舊單也算）；
   *   - 含「物件租金」節點；
   *   - 「要修改的欄位」或內容提到提前解約；
   *   - 物件押金（物件資料節點＋押金）。
   * 為何系統問題看「原案件」：重送對話框一律以系統問題送出（systemIssue: true），暫時案件永遠是系統問題；
   * 舊單（原本非系統問題）原本就不可自行修改，若全部算需管理員會擴大範圍，所以舊單只在
   * 期數欄位／提前解約／物件租金／物件押金時才算需管理員。未選契約狀態時也不以系統問題判斷（避免剛開對話框就誤顯示）。
   * 後端 biz_system_change_resubmit（supabase/pending-author-resubmit-super-20261214/）只擋「可自行修改」的情況。
   */
  function editNeedsSuper() {
    const row = state.editRow;
    if (!row || state.editMode !== 'resubmit') return false;
    const content = String($('bsc-edit-content')?.value || '').trim();
    const modifyFields = readModifyFields('edit');
    const sys = readSystemIssueFrom('edit');
    const bug = readSystemBug('edit');
    const nodes = readNodes('#bsc-edit-modal input[name="bsc-edit-nodes"]:checked');
    const temp = {
      content: withSysPrefix(content, sys, bug, modifyFields),
      nodes,
      transferExtra: {
        ...((row && row.transferExtra) || {}),
        systemIssue: !!sys.systemIssue,
        contractStatus: sys.contractStatus,
        modifyFields
      }
    };
    if (isSelfEditableCase(temp)) return false;
    return (isSystemIssueCase(row) && !!sys.contractStatus)
      || isTermFieldCase(temp)
      || hasRentNode(nodes)
      || EARLY_TERMINATION_RE.test(caseFieldText(temp))
      || isPropertyDepositCase(temp);
  }

  /** 依對話框目前內容顯示／隱藏「直接轉給管理員」區塊（只在 resubmit 模式） */
  function syncEditSuperBox() {
    const box = $('bsc-edit-super-box');
    const chk = $('bsc-edit-forward-super');
    const direct = $('bsc-edit-earlyterm-direct');
    const resubmit = state.editMode === 'resubmit';
    if (direct) direct.hidden = !resubmit;
    const need = editNeedsSuper();
    if (box) box.hidden = !need;
    if (chk && !need) chk.checked = false;
    syncEditForwardUi();
  }

  function editForwardSuper() {
    return state.editMode === 'resubmit' && !!$('bsc-edit-forward-super')?.checked && editNeedsSuper();
  }

  /** 勾選直接轉管理員時，修改人可不選（停用下拉、拿掉必填星號） */
  function syncEditForwardUi() {
    const on = editForwardSuper();
    const sel = $('bsc-edit-modifier');
    if (sel) sel.disabled = on;
    const req = $('bsc-edit-modifier-label')?.querySelector('.bsc-req');
    if (req) req.hidden = on;
  }

  function readSystemIssueFrom(prefix) {
    const statusName = prefix ? 'bsc-edit-contract-status' : 'bsc-contract-status';
    const status = String(document.querySelector(`input[name="${statusName}"]:checked`)?.value || '').trim();
    return { systemIssue: true, contractStatus: status };
  }

  function fillSystemIssueFields(prefix, issue) {
    const box = document.getElementById(prefix ? 'bsc-edit-sysissue-box' : 'bsc-sysissue-box');
    if (box) box.hidden = false;
    const statusName = prefix ? 'bsc-edit-contract-status' : 'bsc-contract-status';
    const status = String(issue && issue.contractStatus || '').trim();
    document.querySelectorAll(`input[name="${statusName}"]`).forEach((el) => {
      el.checked = el.value === status;
    });
    const bugId = prefix ? 'bsc-edit-sysbug' : 'bsc-sysbug';
    const bugChk = document.getElementById(bugId);
    if (bugChk) bugChk.checked = !!(issue && issue.systemBug);
    setIssueMoreOpen(prefix, !!(issue && issue.systemBug));
    return false;
  }

  function syncSystemIssueUi(prefix) {
    const issue = readSystemIssueFrom(prefix);
    const box = document.getElementById(prefix ? 'bsc-edit-sysissue-box' : 'bsc-sysissue-box');
    if (box) box.hidden = false;
    return issue;
  }

  function token() {
    return window.skyfunAuth?.getToken?.() || '';
  }

  function meUser() {
    return window.skyfunAuth?.getUser?.() || null;
  }

  function authorLabel() {
    const u = meUser();
    if (!u) return '';
    const name = String(u.name || u.username || '').trim();
    const team = String(u.team || '').trim();
    if (!name) return '';
    return team ? `${name}（${team}）` : name;
  }

  function sbClient() {
    const c = window.SKYFUN_SUPABASE || {};
    if (!window.supabase || !c.url || !c.anonKey) throw new Error('Supabase 未設定');
    /* T-207：全站共用單一 client；舊版 supabase-config.js 沒有 getSkyfunSupabase 時 fallback */
    return (typeof window.getSkyfunSupabase === 'function' ? window.getSkyfunSupabase() : null) || window.supabase.createClient(c.url, c.anonKey); /* T-207 fallback */
  }

  function when(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).format(d);
  }

  function setMsg(text, type) {
    state.msg = text || '';
    state.msgType = type || '';
    const el = $('bsc-msg');
    if (!el) return;
    el.textContent = state.msg;
    el.className = 'bsc-msg' + (type === 'err' ? ' is-err' : type === 'ok' ? ' is-ok' : '');
  }

  function lineNote(line, okText, failText) {
    const n = Number(line?.recipients || 0);
    if (n > 0) return okText;
    const err = String(line?.error || '').trim();
    if (err) return failText + '（' + err + '）';
    return failText;
  }

  function fileExt(name, type) {
    const m = String(name || '').match(/\.([a-z0-9]+)$/i);
    if (m) return m[1].toLowerCase();
    if (/jpeg/.test(type || '')) return 'jpg';
    if (/png/.test(type || '')) return 'png';
    if (/gif/.test(type || '')) return 'gif';
    if (/webp/.test(type || '')) return 'webp';
    if (/pdf/.test(type || '')) return 'pdf';
    return '';
  }

  function isImageExt(ext) {
    return ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(String(ext || '').toLowerCase());
  }

  function fillAuthor() {
    const el = $('bsc-author');
    if (!el) return;
    el.value = authorLabel() || (token() ? '帳號姓名讀取中…' : '請先登入工具箱');
  }

  function modValue(m) {
    return `${m.name || ''}|${m.team || ''}`;
  }

  function parseMod(val) {
    const s = String(val || '');
    const i = s.indexOf('|');
    if (i < 0) return { name: s.trim(), team: '' };
    return { name: s.slice(0, i).trim(), team: s.slice(i + 1).trim() };
  }

  function teamRank(team) {
    const t = String(team || '').trim();
    const i = TEAM_ORDER.indexOf(t);
    return i >= 0 ? i : 900 + t.charCodeAt(0);
  }

  function sortManagers(list) {
    return (list || []).slice().sort((a, b) => {
      const d = teamRank(a.team) - teamRank(b.team);
      if (d) return d;
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hant');
    });
  }

  function preferredModifierValue() {
    if (isRentmgrEntry()) return '';
    const team = String(meUser()?.team || '').trim();
    const want = DEFAULT_MODIFIER_BY_TEAM[team];
    if (!want) return '';
    const hit = visibleManagers(state.managers).find((m) => String(m?.name || '').trim() === want);
    return hit ? modValue(hit) : '';
  }

  function syncRouteUi() {
    const rent = isRentmgrEntry();
    const steps = document.querySelector('#page-business-system-change .bsc-steps');
    if (steps) steps.classList.toggle('bsc-steps--rentmgr', !!rent);
    const flowTitle = $('bsc-flow-title-small');
    if (flowTitle) flowTitle.textContent = rent ? '兩個步驟，清楚知道案件現在到哪裡' : '三個步驟，清楚知道案件現在到哪裡';
    const s1 = $('bsc-step1-desc');
    if (s1) s1.textContent = rent
      ? '租管師填寫後，送交該地區租賃管理部行政'
      : '業務／租管師填寫後，送交營業處經理';
    const step2 = $('bsc-step2');
    if (step2) {
      step2.hidden = !!rent;
      step2.setAttribute('aria-hidden', rent ? 'true' : 'false');
    }
    const s2t = $('bsc-step2-title');
    if (s2t) s2t.textContent = '行政協辦';
    const s2 = $('bsc-step2-desc');
    if (s2) s2.textContent = '處長處理不了時，再指定行政協助';
    const step3 = document.querySelector('#page-business-system-change .bsc-steps .bsc-step:last-child .bsc-step-num');
    if (step3) step3.textContent = rent ? '2' : '3';
    const s3 = $('bsc-step3-desc');
    if (s3) s3.textContent = rent
      ? '租管行政仍無法處理時，再轉交管理員'
      : '行政仍無法處理時，再轉交管理員';
    const formSmall = $('bsc-form-title-small');
    if (formSmall) formSmall.textContent = rent
      ? '填寫後送交該地區租賃管理部行政'
      : '填寫後送交營業處經理';
    const modLab = $('bsc-modifier-label');
    if (modLab) {
      modLab.innerHTML = `${esc(modifierLabelText())} <span class="bsc-req">*</span>`;
    }
    const search = $('bsc-search');
    if (search) {
      search.placeholder = rent
        ? '快速搜尋：地址／媒合編號／內容／租管行政…'
        : '快速搜尋：地址／媒合編號／內容／處長…';
    }
  }

  function myRoleKey() {
    return String(state.role?.role || 'guest');
  }

  function canDirectSuper() {
    const me = myDisplayName();
    if (myRoleKey() === 'manager' && DIRECT_SUPER_MANAGERS.includes(me)) return true;
    // 侯思廷（行政管理部）被選為修改人時，可直接轉給管理員
    return myRoleKey() === 'admin' && me === EXTRA_MODIFIER;
  }

  /** 非處長／行政／管理員：三儀表板＝已送出／已退回／已完成 */
  function isSalesDash() {
    const role = myRoleKey();
    return role !== 'manager' && role !== 'admin' && role !== 'super';
  }

  function mySentInProgress() {
    return state.rows.filter((r) => r.status === 'pending' && levelOf(r) !== 'author');
  }

  function myReturnedRows() {
    return state.rows.filter((r) => r.status === 'pending' && levelOf(r) === 'author');
  }

  function myCompletedRows() {
    return state.rows.filter((r) => r.status === 'done');
  }

  function myDisplayName() {
    const u = meUser();
    return String(state.role?.name || u?.name || u?.username || '').trim();
  }

  function iHandled(r) {
    const n = myDisplayName();
    return !!(n && String(r.handledBy || '').trim() === n);
  }

  /** 處長／行政／管理員自己送出、尚未完成的案件（待處理／已轉出不重複列在已送出） */
  function handlerOpenRows() {
    const hide = new Set();
    (state.inbox || []).forEach((r) => { if (r && r.id != null) hide.add(String(r.id)); });
    (state.transferred || []).forEach((r) => { if (r && r.id != null) hide.add(String(r.id)); });
    return state.rows.filter((r) => r.status !== 'done' && !hide.has(String(r.id)));
  }

  /** 已轉出且下游已完成：離開已轉出，改列入已完成 */
  function openTransferredRows() {
    return (state.transferred || []).filter((r) => String(r && r.status) !== 'done' && !inInboxResigned(r));
  }

  /** 離職行政的案件已在我的待處理（接手）時，不在已轉出／已完成重複列出（無新鍵時永遠 false） */
  function inInboxResigned(r) {
    if (!authorResigned(r) || !r || r.id == null) return false;
    return (state.inbox || []).some((x) => x && String(x.id) === String(r.id));
  }

  /** 前台已完成：自己經手、自己送出且已完成，以及自己轉出後已完成；全員一覽僅後台 */
  function handlerDoneRows() {
    const me = myDisplayName();
    const map = new Map();
    const take = (r) => {
      if (!r || r.id == null) return;
      if (inInboxResigned(r)) return;
      const mineDone = String(r.status) === 'done' && String(r.authorName || '').trim() === me;
      const iDid = iHandled(r);
      if (mineDone || iDid) map.set(String(r.id), r);
    };
    (state.completed || []).forEach(take);
    myCompletedRows().forEach(take);
    (state.transferred || []).forEach((r) => {
      if (r && r.id != null && String(r.status) === 'done') map.set(String(r.id), r);
    });
    return Array.from(map.values()).sort((a, b) => {
      const ta = new Date(a.handledAt || a.createdAt || 0).getTime();
      const tb = new Date(b.handledAt || b.createdAt || 0).getTime();
      return tb - ta;
    });
  }

  function renderManagers(keepValue) {
    const sel = $('bsc-modifier');
    if (!sel) return;
    const prev = keepValue != null ? keepValue : sel.value;
    const list = modifierList();
    const opts = [`<option value="">${esc(modifierPlaceholder())}</option>`].concat(
      list.map((m) => {
        const label = m.team || m.dept ? `${m.team || m.dept}｜${m.name}` : m.name;
        return `<option value="${esc(modValue(m))}">${esc(label)}</option>`;
      })
    );
    sel.innerHTML = opts.join('');
    const pick = (prev && Array.from(sel.options).some((o) => o.value === prev))
      ? prev
      : preferredModifierValue();
    if (pick && Array.from(sel.options).some((o) => o.value === pick)) {
      sel.value = pick;
    }
  }

  function fillEditModifier(name, team, rentmgr) {
    const sel = $('bsc-edit-modifier');
    if (!sel) return;
    const list = rentmgr ? (state.rentmgrAdmins || []) : visibleManagers(state.managers, name);
    const ph = rentmgr ? '請選擇租賃管理部行政' : '請選擇營業處經理';
    const opts = [`<option value="">${esc(ph)}</option>`].concat(
      list.map((m) => {
        const label = m.team || m.dept ? `${m.team || m.dept}｜${m.name}` : m.name;
        return `<option value="${esc(modValue(m))}">${esc(label)}</option>`;
      })
    );
    sel.innerHTML = opts.join('');
    const want = modValue({ name: name || '', team: team || '' });
    if (want && Array.from(sel.options).some((o) => o.value === want)) {
      sel.value = want;
      return;
    }
    const byName = list.find((m) => String(m.name || '').trim() === String(name || '').trim());
    if (byName) sel.value = modValue(byName);
  }

  async function loadManagers() {
    if (!token() || !window.skyfunAuth?.rpc) {
      state.managers = [];
      if (!isRentmgrEntry()) renderManagers('');
      return;
    }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_managers', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '處長名單讀取失敗');
      state.managers = sortManagers(Array.isArray(res.managers) ? res.managers : []);
    } catch (e) {
      state.managers = [];
      if (!isRentmgrEntry()) setMsg('營業處經理名單讀取失敗：' + (e.message || e), 'err');
    }
    if (!isRentmgrEntry()) renderManagers();
  }

  async function loadRentmgrAdmins() {
    if (!token() || !window.skyfunAuth?.rpc) {
      state.rentmgrAdmins = [];
      if (isRentmgrEntry()) renderManagers('');
      return;
    }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_rentmgr_admins', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '租管行政名單讀取失敗');
      state.rentmgrAdmins = sortManagers(Array.isArray(res.admins) ? res.admins : []);
    } catch (e) {
      state.rentmgrAdmins = [];
      if (isRentmgrEntry()) setMsg('租管行政名單讀取失敗：' + (e.message || e), 'err');
    }
    if (isRentmgrEntry()) renderManagers();
  }

  function xferAdminCandidates() {
    const list = state.admins || [];
    if (isSystemBugCase(findCase(state.xferId))) return list.filter(isAdminLead);
    return list;
  }

  function renderAdminSelect(keepValue) {
    const sel = $('bsc-xfer-admin');
    if (!sel) return;
    const bug = isSystemBugCase(findCase(state.xferId));
    const title = $('bsc-xfer-title');
    const lead = document.querySelector('#bsc-xfer-modal .bsc-xfer-lead');
    const lab = document.querySelector('label[for="bsc-xfer-admin"]');
    if (title) title.textContent = bug ? '轉交行政小組長' : '轉交行政協辦';
    if (lead) lead.textContent = bug
      ? '此為系統修改BUG，營業處經理只能轉給行政小組長（北區侯思廷、中區童翊桓、南區李芷琳）。'
      : '請選擇要協助處理的行政同仁，確認後會通知對方。';
    if (lab) lab.innerHTML = (bug ? '行政小組長' : '行政承辦人') + ' <span class="bsc-req">*</span>';
    const prev = keepValue != null ? keepValue : sel.value;
    const list = xferAdminCandidates();
    const placeholder = bug ? '請選擇行政小組長' : '請選擇行政';
    const opts = [`<option value="">${esc(placeholder)}</option>`].concat(
      list.map((a) => {
        const label = a.title ? `${a.name}（${a.title}）` : a.name;
        return `<option value="${esc(a.name)}">${esc(label)}</option>`;
      })
    );
    sel.innerHTML = opts.join('');
    if (prev && Array.from(sel.options).some((o) => o.value === prev)) sel.value = prev;
    const hint = $('bsc-xfer-hint');
    if (bug && !list.length && hint && !hint.classList.contains('is-err')) {
      hint.textContent = '找不到行政小組長名單（職稱「行政專員組長」或侯思廷／童翊桓／李芷琳），請聯絡管理員';
    }
    syncXferConfirm();
  }

  async function loadAdmins() {
    if (!token() || !window.skyfunAuth?.rpc) {
      state.admins = [];
      renderAdminSelect('');
      return;
    }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_admins', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '行政名單讀取失敗');
      const raw = Array.isArray(res.admins) ? res.admins : [];
      // 邱奕棋不列入「轉交行政」可選名單
      state.admins = raw.filter((a) => String(a?.name || '').trim() !== '邱奕棋');
    } catch (e) {
      state.admins = [];
      const hint = $('bsc-xfer-hint');
      if (hint) {
        hint.textContent = '行政名單讀取失敗：' + (e.message || e);
        hint.classList.add('is-err');
      }
    }
    renderAdminSelect();
  }

  function renderFiles() {
    const box = $('bsc-file-list');
    if (!box) return;
    if (!state.files.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = state.files.map((f, i) =>
      `<span class="bsc-file">${esc(f.name)}<button type="button" data-bsc-rm="${i}" aria-label="移除">×</button></span>`
    ).join('');
  }

  /** R2（測試站）：biz-system-change 公開網址轉 Worker 網址；未載入 r2-files.js 或正式站原樣回傳 */
  function r2Read(url) {
    return window.ToolboxR2 ? window.ToolboxR2.readUrl(url, 'biz-system-change') : url;
  }

  function attsHtml(atts) {
    const list = Array.isArray(atts) ? atts : [];
    if (!list.length) return '';
    return `<div class="bsc-atts">${list.map((a) => {
      const url = esc(r2Read(a.url || ''));
      const name = esc(a.name || '附件');
      if (a.kind === 'image' || /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(a.url || '')) {
        return `<a href="${url}" target="_blank" rel="noopener noreferrer"><img src="${url}" alt="${name}"></a>`;
      }
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">📎 ${name}</a>`;
    }).join('')}</div>`;
  }

  function gaugeHtml(key, label, count, total, tone, metaText) {
    const pct = total ? Math.max(0, Math.min(100, Math.round((count / total) * 100))) : (count > 0 ? 100 : 0);
    const dash = ((pct / 100) * RING_LEN).toFixed(1);
    const cls = [
      tone || (count > 0 ? (tone || 'is-doing') : ''),
      state.detailKey === key ? 'is-active' : ''
    ].filter(Boolean).join(' ');
    let meta = metaText || '請先登入';
    if (!metaText && token()) {
      if (key === 'pending') meta = count ? '點擊查看並可標記完成' : '目前沒有待處理案件';
      else if (key === 'transferred') meta = count ? '點擊查看後續進度' : '尚無轉出案件';
      else if (key === 'returned') meta = count ? '點擊查看並修改後重送' : '尚無退回案件';
      else if (key === 'done') {
        meta = count ? '點擊查看已完成案件' : '尚無已完成案件';
      } else meta = count ? '點擊查看明細' : '尚無送出紀錄';
    }
    return `<button type="button" class="bsc-gauge ${cls}" data-bsc-detail="${esc(key)}" title="${esc(label)}">
      <span class="bsc-gauge-ring" aria-hidden="true">
        <svg viewBox="0 0 100 100">
          <circle class="bsc-gauge-track" cx="50" cy="50" r="42"></circle>
          <circle class="bsc-gauge-bar" cx="50" cy="50" r="42" stroke-dasharray="${dash} ${RING_LEN.toFixed(1)}"></circle>
        </svg>
        <b><span class="bsc-gauge-n">${count}</span><small>件</small></b>
      </span>
      <span class="bsc-gauge-text">
        <span class="bsc-gauge-label">${esc(label)}</span>
        <span class="bsc-gauge-meta">${esc(meta)}</span>
      </span>
    </button>`;
  }

  function levelOf(r) {
    return String(r.handlerLevel || 'manager');
  }

  /** 送單行政已離職（後端 row_json 的 authorResigned；後端尚未套用時沒有此鍵＝false，行為與原本相同） */
  function authorResigned(r) {
    return !!(r && r.authorResigned === true);
  }

  function normName(s) {
    return String(s || '').replace(/[\s\u3000]/g, '');
  }

  /** 離職行政的案件由我接手：我是系統指定的小組長（接手人），或我是管理員（備援窗口） */
  function isMyTakeover(r) {
    if (!authorResigned(r)) return false;
    if (myRoleKey() === 'super') return true;
    const me = normName(myDisplayName());
    return !!(me && normName(r.authorSuccessor) === me);
  }

  /** 醒目提示條：原送單行政已離職，系統自動轉由小組長接手（查無小組長＝紅橘色） */
  function resignedNoticeHtml(r) {
    if (!authorResigned(r)) return '';
    const fb = r.authorSuccessorFallback === true;
    const who = String(r.authorSuccessor || '').trim();
    const author = String(r.authorName || '').trim();
    const text = String(r.authorNotice || '').trim() || (fb
      ? `原送單行政 ${author} 已離職，查無在職小組長，轉由行政管理部窗口 ${who || '黃怡婷'} 接手`
      : `原送單行政 ${author} 已離職，系統自動轉由小組長 ${who} 接手`);
    const tone = fb
      ? 'background:#ffedd5;border:1px solid #f97316;color:#9a3412;'
      : 'background:#fef9c3;border:1px solid #eab308;color:#854d0e;';
    return `<div class="bsc-resigned-notice${fb ? ' is-fallback' : ''}" role="note" style="margin:6px 0;padding:6px 10px;border-radius:8px;font-size:13px;font-weight:600;line-height:1.5;${tone}">⚠️ ${esc(text)}</div>`;
  }

  /** LINE 通知對象文字：離職行政的案件改通知接手人 */
  function notifyTargetText(r) {
    if (authorResigned(r) && String(r.authorSuccessor || '').trim()) {
      return `接手人 ${String(r.authorSuccessor).trim()}（原送單行政已離職）`;
    }
    return '填寫人';
  }

  /**
   * T-248：北四處／北五處案件指派侯思廷為修改人時，案件停在處長層（manager）。
   * 侯思廷本人可在處長層「編輯／補件」（後端 biz_system_change_handler_patch 同步放行）。
   * 不另限處別：侯思廷本來就只有北四／北五可選。
   */
  function canHouDirectorPatch(r) {
    if (!r || r.status !== 'pending') return false;
    if (levelOf(r) !== 'manager') return false;
    if (String(r.modifierName || '').trim() !== EXTRA_MODIFIER) return false;
    return myDisplayName() === EXTRA_MODIFIER;
  }

  function isMyReturned(r) {
    if (levelOf(r) !== 'author' || r.status !== 'pending') return false;
    if (isMyTakeover(r)) return true;
    const u = meUser();
    const myId = String(u?.id || u?.userId || '');
    if (myId && String(r.userId || '') === myId) return true;
    const myName = String(u?.name || u?.username || '').trim();
    return !!(myName && String(r.authorName || '').trim() === myName);
  }

  function actionButtons(r) {
    if (r.status !== 'pending') return '';
    const level = levelOf(r);
    const role = myRoleKey();
    const btns = [];
    if (isMyReturned(r)) {
      btns.push(`<button type="button" class="bsc-done-btn" data-bsc-edit="${esc(r.id)}">修改並重新送出</button>`);
      return `<div class="bsc-item-actions">${btns.join('')}</div>`;
    }
    const me = myDisplayName();
    const assignedAdmin = String(r.handlerAdminName || '').trim();
    const isAssignedAdmin = !assignedAdmin || assignedAdmin === me;
    const isAssignedModifier = level === 'manager' && String(r.modifierName || '').trim() === me;
    const canFinish =
      isAssignedModifier ||
      (role === 'admin' && level === 'admin' && isAssignedAdmin) ||
      (role === 'super' && level === 'admin') ||
      (role === 'super' && level === 'super');
    if (canFinish) {
      btns.push(`<button type="button" class="bsc-done-btn" data-bsc-done="${esc(r.id)}">已修改完畢</button>`);
      btns.push(`<button type="button" class="bsc-reject-btn" data-bsc-reject="${esc(r.id)}">退回修改</button>`);
    }
    const selfEdit = isSelfEditableCase(r);
    const superBtn = selfEdit
      ? `<button type="button" class="bsc-xfer-btn is-disabled" disabled title="${esc(SELF_EDIT_MSG)}">轉交管理員</button>`
      : `<button type="button" class="bsc-xfer-btn" data-bsc-xfer="super" data-id="${esc(r.id)}">轉交管理員</button>`;
    let showSuper = false;
    if (isAssignedModifier) {
      // 轉交行政只有營業處經理能用（後端也限處長）；可自行修改時仍可轉行政
      if (role === 'manager') {
        btns.push(`<button type="button" class="bsc-xfer-btn" data-bsc-xfer="admin" data-id="${esc(r.id)}">轉交行政</button>`);
      }
      // 處長與被指為修改人的侯思廷都有轉管理員；可自行修改時停用
      if (role === 'manager' || canDirectSuper()) {
        btns.push(superBtn);
        showSuper = true;
      }
    }
    if ((role === 'admin' && level === 'admin' && isAssignedAdmin) || (role === 'super' && level === 'admin')) {
      if (!showSuper) {
        btns.push(superBtn);
        showSuper = true;
      }
    }
    const canPatch =
      (role === 'admin' && level === 'admin' && isAssignedAdmin) ||
      (role === 'super' && (level === 'admin' || level === 'super')) ||
      canHouDirectorPatch(r);
    if (canPatch) {
      btns.push(`<button type="button" class="bsc-done-btn" data-bsc-patch="${esc(r.id)}">編輯／補件</button>`);
    }
    if (!btns.length) return '';
    const tip = (showSuper && selfEdit) ? `<p class="bsc-self-edit-tip">${esc(SELF_EDIT_MSG)}</p>` : '';
    return `<div class="bsc-item-actions">${btns.join('')}${tip}</div>`;
  }

  function parseAdminNotes(note) {
    const raw = String(note || '').trim();
    if (!raw) return { reasons: [], rest: [] };
    const reasons = [];
    const rest = [];
    raw.split(/\n+/).forEach((line) => {
      const t = line.trim();
      if (!t) return;
      const m = t.match(/^退回填寫人｜([^｜]+)｜([^｜]+)｜原因：([\s\S]+)$/);
      if (m) {
        reasons.push({ by: m[1], at: m[2], reason: m[3].trim() });
        return;
      }
      const done = t.match(/^完成留言｜([^｜]+)｜([^｜]+)｜內容：([\s\S]+)$/);
      if (done) {
        rest.push({ kind: 'done', by: done[1], at: done[2], note: done[3].trim() });
        return;
      }
      // 轉單人改在卡片 meta「轉單人」顯示，這裡不重複列歷程
      if (/^(處長轉行政｜|處長轉管理員｜|行政轉管理員｜|行政轉處長｜|行政補件｜|管理員補件｜)/.test(t) || t === '修改人已標記完成' || t === '已標記完成') return;
      rest.push(t);
    });
    return { reasons, rest };
  }

  /** 從 admin_note 取出符合 pattern 的最後一位姓名 */
  function lastNoteName(note, re) {
    let m;
    let last = '';
    const src = String(note || '');
    while ((m = re.exec(src))) last = String(m[1] || '').trim();
    return last;
  }
  /** 從 admin_note 取出「轉到目前層級」的最後一位轉單人 */
  function lastTransferBy(r) {
    const note = String((r && r.adminNote) || '');
    const level = levelOf(r);
    if (level === 'super') return lastNoteName(note, /(?:行政|處長)轉管理員｜([^｜]+?) →/g);
    if (level === 'admin') return lastNoteName(note, /處長轉行政｜([^｜]+?) →/g);
    return '';
  }
  /** 完整轉單鏈：處長 → 轉行政 → 轉管理員（租管案：行政 → 轉管理員） */
  function transferChainParts(r) {
    const note = String((r && r.adminNote) || '');
    const parts = [];
    const rent = String((r && r.transferExtra && r.transferExtra.route) || '') === 'rentmgr';
    if (rent) {
      const admin = String((r && (r.handlerAdminName || r.modifierName)) || '').trim();
      if (admin) parts.push('租管行政 ' + admin);
      const toSuper = lastNoteName(note, /行政轉管理員｜([^｜]+?) →/g);
      if (toSuper) parts.push('轉管理員 ' + toSuper);
      return parts;
    }
    const mgr = String((r && r.modifierName) || '').trim();
    if (mgr) parts.push((mgr === EXTRA_MODIFIER ? '行政 ' : '處長 ') + mgr);
    const toAdmin = lastNoteName(note, /處長轉行政｜([^｜]+?) →/g);
    if (toAdmin) parts.push('轉行政 ' + toAdmin);
    const toSuper = lastNoteName(note, /(?:行政|處長)轉管理員｜([^｜]+?) →/g);
    if (toSuper) parts.push('轉管理員 ' + toSuper);
    return parts;
  }
  function transferChainHtml(r, opts) {
    const showPending = !!(opts && opts.showDone);
    const showTransferred = !!(opts && opts.showTransferred);
    if (!showPending && !showTransferred) return '';
    const parts = transferChainParts(r);
    if (!parts.length) return '';
    const level = levelOf(r);
    const highlight = level === 'super'
      ? lastTransferBy(r)
      : '';
    const text = parts.map((p) => {
      if (highlight && p.indexOf('轉管理員 ' + highlight) === 0) {
        return `<strong class="bsc-xfer-now">${esc(p)}</strong>`;
      }
      return esc(p);
    }).join(' → ');
    return `<div class="bsc-item-meta bsc-xfer-chain"><span class="bsc-xfer-chain-lab">轉單</span> ${text}</div>`;
  }

  function notesHtml(note) {
    const { reasons, rest } = parseAdminNotes(note);
    const parts = [];
    reasons.forEach((x) => {
      parts.push(`<div class="bsc-reject-box">
        <div class="bsc-reject-label">退件原因</div>
        <div class="bsc-reject-reason">${esc(x.reason)}</div>
        <div class="bsc-reject-meta">${esc(x.by)}｜${esc(x.at)}</div>
      </div>`);
    });
    const plain = [];
    rest.forEach((x) => {
      if (x && typeof x === 'object' && x.kind === 'done') {
        parts.push(`<div class="bsc-reject-box bsc-done-note-box">
          <div class="bsc-reject-label">完成留言</div>
          <div class="bsc-reject-reason">${esc(x.note)}</div>
          <div class="bsc-reject-meta">${esc(x.by)}｜${esc(x.at)}</div>
        </div>`);
        return;
      }
      plain.push(String(x || ''));
    });
    if (plain.length) {
      parts.push(`<div class="bsc-item-meta">備註：${esc(plain.join('／'))}</div>`);
    }
    return parts.join('');
  }

  function itemHtml(r, opts) {
    const st = STATUS_LABEL[r.status] || r.status;
    const level = levelOf(r);
    const mod = r.modifierName
      ? (r.modifierTeam ? `${r.modifierTeam}｜${r.modifierName}` : r.modifierName)
      : '';
    const showPending = !!(opts && opts.showDone);
    const showTransferred = !!(opts && opts.showTransferred);
    const showCompleted = !!(opts && opts.showCompleted);
    const tagText = showPending ? '待處理' : (showTransferred && r.status === 'pending' ? '已轉出' : st);
    const tagClass = showPending ? 'pending' : (showTransferred && r.status === 'pending' ? 'pending' : r.status);
    const doneAt = r.handledAt ? `｜${when(r.handledAt)}` : '';
    const rentCase = String((r.transferExtra && r.transferExtra.route) || '') === 'rentmgr';
    const levelMap = rentCase ? LEVEL_LABEL_RENTMGR : LEVEL_LABEL;
    const levelText = (r.status === 'done' || (showCompleted && level === 'author'))
      ? (level === 'author'
        ? `已退回填寫人${doneAt}`
        : (iHandled(r)
          ? `已由我修改完畢${doneAt}`
          : `已由${String(r.handledBy || r.modifierName || (rentCase ? '租管行政' : '處長')).trim()}完成${doneAt}`))
      : `${(level === 'manager' && !rentCase && String(r.modifierName || '').trim() === EXTRA_MODIFIER) ? '待行政 ' + EXTRA_MODIFIER : (levelMap[level] || level)}${level === 'admin' && r.handlerAdminName ? `｜${r.handlerAdminName}` : ''}`;
    const pendingTag = showPending
      ? (level === 'author' ? ((authorResigned(r) && !isMyReturned(r)) ? '待接手人修改' : '待你修改') : '待處理')
      : tagText;
    const pendingClass = showPending
      ? (level === 'author' ? 'rejected' : 'pending')
      : tagClass;
    return `<article class="bsc-item">
      <div class="bsc-item-top">
        <div class="bsc-item-addr">${esc(r.address)}</div>
        <span class="bsc-tag bsc-tag--${esc(pendingClass)}">${esc(pendingTag)}</span>
      </div>
      <div class="bsc-item-meta">媒合編號 ${esc(r.matchNo)} · ${esc(when(r.createdAt))}${
        (showPending || showTransferred || showCompleted)
          ? ` · 填寫人 ${esc(r.authorName)}${authorResigned(r) ? '（已離職）' : ''}${r.team ? `（${esc(r.team)}）` : ''}`
          : (mod ? ` · ${rentCase ? '租管行政' : '處長'} ${esc(mod)}` : '')
      }</div>
      ${resignedNoticeHtml(r)}${transferChainHtml(r, opts)}
      <div><span class="bsc-level bsc-level--${esc(showCompleted ? 'manager' : level)}">${esc(levelText)}</span></div>
      ${Array.isArray(r.nodes) && r.nodes.length ? `<div class="bsc-node-tags">${r.nodes.map((n) => `<span class="bsc-node-tag">${esc(displayNode(n))}</span>`).join('')}</div>` : ''}
      <div class="bsc-item-body">${esc(stripSysPrefix(r.content))}</div>
      ${attsHtml(r.attachments)}
      ${transferExtraHtml(r)}
      ${r.adminNote ? notesHtml(r.adminNote) : ''}
      ${showPending ? actionButtons(r) : ''}
    </article>`;
  }

  function detailRows(key) {
    if (isSalesDash()) {
      if (key === 'returned') return myReturnedRows();
      if (key === 'done') return myCompletedRows();
      if (key === 'sent') return mySentInProgress();
      return [];
    }
    if (key === 'pending') return state.inbox.slice();
    if (key === 'transferred') return openTransferredRows();
    if (key === 'done') {
      if (canSeeHandlerDone()) return handlerDoneRows();
      return myCompletedRows();
    }
    return handlerOpenRows();
  }

  function searchableRows() {
    if (isSalesDash()) return state.rows.slice();
    const map = new Map();
    [state.rows, state.inbox, state.transferred, state.completed].forEach((list) => {
      (list || []).forEach((r) => {
        if (r && r.id != null) map.set(String(r.id), r);
      });
    });
    return Array.from(map.values()).sort((a, b) => {
      const ta = new Date(a.createdAt || 0).getTime();
      const tb = new Date(b.createdAt || 0).getTime();
      return tb - ta;
    });
  }

  function matchSearch(r, qRaw) {
    const q = String(qRaw || '').trim().toLowerCase();
    if (!q) return true;
    const tokens = q.split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;
    const sys = parseSystemIssue(r);
    const hay = [
      r.address, r.matchNo, r.content, r.authorName, r.team,
      r.modifierName, r.modifierTeam, r.handlerAdminName, r.adminNote, r.handledBy,
      ...(Array.isArray(r.nodes) ? r.nodes : []),
      sys.systemIssue ? '系統問題' : '',
      sys.contractStatus,
      ...((r.nodes || []).map(displayNode)),
      parseSystemBug(r) ? '系統修改BUG' : '',
      parseModifyFields(r)
    ].map((x) => String(x || '')).join(' ').toLowerCase();
    return tokens.every((t) => hay.includes(t));
  }

  function applySearch(rows) {
    return (rows || []).filter((r) => matchSearch(r, state.search));
  }

  function applyFilters(rows) {
    return applySearch(applyMonth(rows));
  }

  function monthSourceRows() {
    if (isSalesDash()) return state.rows.slice();
    return searchableRows();
  }

  const MONTH_KEY_RE = /^\d{4}-\d{2}$/;

  /** 月份選項：資料列的月份＋台北當月（0 件也列）＋使用者目前選的月份；新到舊 */
  function availableMonths() {
    const set = new Set();
    const cur = currentTaipeiMonthKey();
    if (cur) set.add(cur);
    if (MONTH_KEY_RE.test(String(state.month || ''))) set.add(state.month);
    monthSourceRows().forEach((r) => {
      const k = createdMonthKey(r);
      if (k) set.add(k);
    });
    return Array.from(set).sort().reverse();
  }

  function renderMonthFilter() {
    const sel = $('bsc-month');
    if (!sel) return;
    const months = availableMonths();
    const prev = state.month || '';
    if (prev && !months.includes(prev)) months.unshift(prev);
    const opts = ['<option value="">全部月份</option>'].concat(
      months.map((k) => `<option value="${esc(k)}">${esc(monthLabel(k))}</option>`)
    );
    sel.innerHTML = opts.join('');
    sel.value = prev;
  }

  function syncSearchClear() {
    const clear = $('bsc-search-clear');
    if (clear) clear.hidden = !String(state.search || '').trim();
  }

  /* ---------- 較早月份未處理案件提醒 ---------- */
  const CLOSED_STATUSES = new Set(['done', 'closed', 'withdrawn', 'cancelled', 'canceled']);

  function isOpenCase(r) {
    const s = String((r && r.status) || '').trim();
    return !!s && !CLOSED_STATUSES.has(s);
  }

  /** 依角色儀表板的未處理來源桶（順序＝點提醒時打開明細的優先順序） */
  function earlierOpenBuckets() {
    if (isSalesDash()) {
      return [
        ['returned', myReturnedRows().filter(isOpenCase)],
        ['sent', mySentInProgress().filter(isOpenCase)]
      ];
    }
    return [
      ['pending', (state.inbox || []).filter(isOpenCase)],
      ['sent', handlerOpenRows().filter(isOpenCase)],
      ['transferred', openTransferredRows().filter(isOpenCase)]
    ];
  }

  /** 目前選定特定月份時，較早月份且未處理（並符合目前搜尋）的案件數；以 String(r.id) 去重 */
  function earlierOpenInfo() {
    const cur = String(state.month || '');
    const info = { count: 0, keys: [] };
    if (!MONTH_KEY_RE.test(cur)) return info;
    const seen = new Set();
    earlierOpenBuckets().forEach(([key, rows]) => {
      let hit = false;
      rows.forEach((r) => {
        if (!r) return;
        const k = createdMonthKey(r);
        if (!k || !(k < cur)) return;
        if (!matchSearch(r, state.search)) return;
        hit = true;
        seen.add(String(r.id));
      });
      if (hit) info.keys.push(key);
    });
    info.count = seen.size;
    return info;
  }

  function renderEarlierAlert() {
    const btn = $('bsc-earlier-alert');
    if (!btn) return;
    const { count } = earlierOpenInfo();
    if (count > 0) {
      btn.textContent = `另有 ${count} 件較早月份的案件還沒處理`;
      btn.hidden = false;
    } else {
      btn.textContent = '';
      btn.hidden = true;
    }
  }

  function onEarlierAlertClick() {
    const { count, keys } = earlierOpenInfo();
    if (!count) {
      renderEarlierAlert();
      return;
    }
    state.month = '';
    state.detailKey = keys[0] || (isSalesDash() ? 'sent' : 'pending');
    renderLists();
  }

  function renderDetail() {
    const wrap = $('bsc-detail');
    const title = $('bsc-detail-title');
    const list = $('bsc-detail-list');
    if (!wrap || !list) return;
    const q = String(state.search || '').trim();
    syncSearchClear();
    renderEarlierAlert();
    if (!state.detailKey && !q) {
      wrap.hidden = true;
      wrap.classList.add('hidden');
      return;
    }
    wrap.hidden = false;
    wrap.classList.remove('hidden');
    let detailTitle = DETAIL_TITLE[state.detailKey] || '明細';
    if (state.detailKey === 'done' && canSeeHandlerDone() && !isSalesDash()) {
      detailTitle = '已完成案件明細（完成／退件）';
    }
    if (state.detailKey === 'pending' && !isSalesDash()) {
      detailTitle = '待處理案件明細';
    }
    const monthTxt = state.month ? monthLabel(state.month) : '';
    if (q && !state.detailKey) detailTitle = `搜尋結果「${q}」`;
    else if (q && state.detailKey) detailTitle = `${detailTitle}｜搜尋「${q}」`;
    if (monthTxt) detailTitle = state.detailKey || q ? `${detailTitle}｜${monthTxt}` : `${monthTxt}案件`;
    if (title) title.textContent = detailTitle;
    if (!token()) {
      list.innerHTML = '<p class="bsc-hint">請先登入工具箱。</p>';
      return;
    }
    const base = state.detailKey ? detailRows(state.detailKey) : searchableRows();
    const rows = applyFilters(base);
    if (!rows.length) {
      list.innerHTML = `<p class="bsc-hint">${
        q ? `找不到符合「${esc(q)}」的案件。`
          : (state.month && !state.detailKey) ? `這個月份（${esc(monthLabel(state.month))}）尚無案件。`
          : state.detailKey === 'pending' ? '目前沒有待處理案件。'
          : state.detailKey === 'transferred' ? '尚無已轉出的案件。'
          : state.detailKey === 'returned' ? '尚無已退回的案件。'
          : state.detailKey === 'done'
            ? (isSalesDash()
              ? '尚無已完成案件。'
              : (canSeeHandlerDone() ? '尚無你處理過的案件（完成／退件）。' : '尚無已完成案件。'))
          : '尚無處理中的送出案件。'
      }</p>`;
      return;
    }
    list.innerHTML = rows.map((r) => itemHtml(r, {
      showDone: state.detailKey === 'pending' || state.detailKey === 'returned' || (!state.detailKey && isMyReturned(r)),
      showTransferred: state.detailKey === 'transferred',
      showCompleted: state.detailKey === 'done' && canSeeHandlerDone() && !isSalesDash()
    })).join('');
  }

  function canSeeTransferred() {
    const role = myRoleKey();
    return role === 'manager' || role === 'admin' || role === 'super';
  }

  function canSeeHandlerDone() {
    return canSeeTransferred();
  }

  function renderGauges() {
    const box = $('bsc-gauges');
    if (!box) return;
    box.classList.toggle('bsc-gauges--xfer', false);
    box.classList.toggle('bsc-gauges--sales', false);

    if (isSalesDash()) {
      const sent = applyMonth(mySentInProgress()).length;
      const returned = applyMonth(myReturnedRows()).length;
      const done = applyMonth(myCompletedRows()).length;
      box.classList.add('bsc-gauges--sales');
      box.innerHTML = [
        gaugeHtml('sent', '已送出案件', sent, sent || 1, sent ? 'is-doing' : '',
          token() ? (sent ? '點擊查看明細' : '尚無送出紀錄') : '請先登入'),
        gaugeHtml('returned', '已退回案件', returned, returned || 1, returned ? 'is-doing' : '',
          token() ? (returned ? '點擊查看並修改後重送' : '尚無退回案件') : '請先登入'),
        gaugeHtml('done', '已完成案件', done, done || 1, done ? 'is-done' : '',
          token() ? (done ? '點擊查看明細' : '尚無已完成案件') : '請先登入')
      ].join('');
      return;
    }

    const sent = applyMonth(handlerOpenRows()).length;
    const pending = applyMonth(state.inbox).length;
    const transferred = applyMonth(openTransferredRows()).length;
    const done = applyMonth(handlerDoneRows()).length;
    box.classList.add('bsc-gauges--xfer');
    box.innerHTML = [
      gaugeHtml('sent', '已送出案件', sent, sent || 1, sent ? 'is-done' : '',
        token() ? (sent ? '點擊查看明細' : '尚無送出紀錄') : '請先登入'),
      gaugeHtml('pending', '待處理案件', pending, pending || 1, pending ? 'is-doing' : '',
        token() ? (pending ? '點擊查看並可標記完成' : '目前沒有待處理案件') : '請先登入'),
      gaugeHtml('transferred', '已轉出案件', transferred, transferred || 1, transferred ? 'is-doing' : '',
        token() ? (transferred ? '點擊查看後續進度' : '尚無轉出案件') : '請先登入'),
      gaugeHtml('done', '已完成案件', done, done || 1, done ? 'is-done' : '',
        token() ? (done ? '點擊查看已完成／退件案件' : '尚無已完成案件') : '請先登入')
    ].join('');
  }

  function renderLists() {
    renderMonthFilter();
    renderGauges();
    renderDetail();
  }

  async function loadMine() {
    if (!token() || !window.skyfunAuth?.rpc) {
      state.rows = [];
      renderLists();
      return;
    }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_mine', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '讀取失敗');
      state.rows = res.rows || [];
    } catch (e) {
      state.rows = [];
      setMsg('自己的通報讀取失敗：' + (e.message || e), 'err');
    }
    renderLists();
  }

  async function loadInbox() {
    if (!token() || !window.skyfunAuth?.rpc) {
      state.inbox = [];
      state.transferred = [];
      state.completed = [];
      state.role = { name: '', team: '', title: '', role: 'guest' };
      renderLists();
      return;
    }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_for_me', { p_token: token() });
      if (!res?.ok) throw new Error(res?.error || '讀取失敗');
      state.inbox = res.rows || [];
      state.transferred = res.transferred || [];
      state.completed = res.completed || [];
      state.role = res.role || { name: '', team: '', title: '', role: 'guest' };
      if (isSalesDash()) {
        if (state.detailKey === 'pending') state.detailKey = 'returned';
        if (state.detailKey === 'transferred') state.detailKey = '';
      } else if (state.detailKey === 'transferred' && !canSeeTransferred()) {
        state.detailKey = '';
      } else if (state.detailKey === 'returned') {
        state.detailKey = 'pending';
      }
    } catch (e) {
      state.inbox = [];
      state.transferred = [];
      state.completed = [];
      state.role = { name: '', team: '', title: '', role: 'guest' };
      setMsg('待修改案件讀取失敗：' + (e.message || e), 'err');
    }
    renderLists();
  }

  function openDoneModal(id) {
    state.doneId = id;
    const modal = $('bsc-done-modal');
    const note = $('bsc-done-note');
    const hint = $('bsc-done-hint');
    if (note) note.value = '';
    if (hint) {
      hint.textContent = myRoleKey() === 'super'
        ? '留言會寫入案件紀錄，並 LINE 通知填寫人、承辦行政與處經理（可不填）'
        : '留言會寫入案件紀錄並 LINE 通知填寫人（可不填）';
      hint.classList.remove('is-err');
    }
    const confirmBtn = $('bsc-done-confirm');
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = '確認完成';
    }
    if (modal) {
      modal.hidden = false;
      modal.classList.remove('hidden');
    }
    note?.focus();
  }

  function closeDoneModal() {
    state.doneId = null;
    const modal = $('bsc-done-modal');
    if (modal) {
      modal.hidden = true;
      modal.classList.add('hidden');
    }
  }

  async function confirmDone() {
    const id = state.doneId;
    if (state.busy || !id) return;
    const note = String($('bsc-done-note')?.value || '').trim();
    const hint = $('bsc-done-hint');
    const confirmBtn = $('bsc-done-confirm');
    state.busy = true;
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.textContent = '送出中…';
    }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_mark_done', {
        p_token: token(),
        p_id: Number(id),
        p_note: note
      });
      if (!res?.ok) throw new Error(res?.error || '標記失敗');
      const doneWho = notifyTargetText(state.inbox.find((x) => String(x.id) === String(id)));
      closeDoneModal();
      setMsg(lineNote(
        res.line,
        myRoleKey() === 'super'
          ? (note ? `已標記完成並送出留言，已 LINE 通知${doneWho}、承辦行政與處經理` : `已標記完成，並已 LINE 通知${doneWho}、承辦行政與處經理`)
          : (note ? `已標記完成並送出留言，已 LINE 通知${doneWho}` : `已標記完成，並已 LINE 通知${doneWho}`),
        '已標記完成，但 LINE 未送出'
      ), 'ok');
      await Promise.all([loadInbox(), loadMine()]);
    } catch (e) {
      if (hint) {
        hint.textContent = e.message || String(e);
        hint.classList.add('is-err');
      }
      setMsg(e.message || String(e), 'err');
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = '確認完成';
      }
    } finally {
      state.busy = false;
    }
  }

  function syncRejectConfirm() {
    const confirm = $('bsc-reject-confirm');
    const reason = String($('bsc-reject-reason')?.value || '').trim();
    if (confirm) confirm.disabled = !reason || state.busy;
  }

  function openRejectModal(id) {
    state.rejectId = id;
    const modal = $('bsc-reject-modal');
    const reason = $('bsc-reject-reason');
    const hint = $('bsc-reject-hint');
    if (reason) reason.value = '';
    if (hint) {
      hint.textContent = myRoleKey() === 'super'
        ? '退件原因會寫入案件紀錄，並 LINE 通知填寫人、承辦行政與處經理'
        : '退件原因會寫入案件紀錄並通知填寫人';
      hint.classList.remove('is-err');
    }
    syncRejectConfirm();
    if (modal) {
      modal.hidden = false;
      modal.classList.remove('hidden');
    }
    reason?.focus();
  }

  function closeRejectModal() {
    state.rejectId = null;
    const modal = $('bsc-reject-modal');
    if (modal) {
      modal.hidden = true;
      modal.classList.add('hidden');
    }
  }

  function renderEditFiles() {
    const box = $('bsc-edit-file-list');
    if (!box) return;
    const kept = state.editKept.map((a, i) => {
      const name = esc(a.name || '附件');
      const url = esc(r2Read(a.url || ''));
      const thumb =(a.kind === 'image' || /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(a.url || ''))
        ? `<img src="${url}" alt="${name}">`
        : `<span class="bsc-edit-file-name">📎 ${name}</span>`;
      return `<span class="bsc-edit-file is-kept">${thumb}<button type="button" data-bsc-edit-rm-kept="${i}" aria-label="移除">×</button></span>`;
    });
    const added = state.editNewFiles.map((f, i) =>
      `<span class="bsc-edit-file is-new"><span class="bsc-edit-file-name">${esc(f.name)}</span><button type="button" data-bsc-edit-rm-new="${i}" aria-label="移除">×</button></span>`
    );
    box.innerHTML = kept.concat(added).join('') || '<p class="bsc-hint">尚未選擇圖片／檔案</p>';
  }

  function openEditModal(id, mode) {
    const patchMode = mode === 'patch';
    const row = state.inbox.find((r) => String(r.id) === String(id))
      || state.rows.find((r) => String(r.id) === String(id));
    if (!row) {
      setMsg(patchMode ? '找不到可補件的案件' : '找不到可修改的退回案件', 'err');
      return;
    }
    if (!patchMode && !isMyReturned(row)) {
      setMsg('找不到可修改的退回案件', 'err');
      return;
    }
    if (patchMode) {
      const role = myRoleKey();
      const level = levelOf(row);
      const me = myDisplayName();
      const assigned = String(row.handlerAdminName || '').trim();
      const ok =
        (role === 'admin' && level === 'admin' && (!assigned || assigned === me)) ||
        (role === 'super' && (level === 'admin' || level === 'super')) ||
        canHouDirectorPatch(row);
      if (!ok || row.status !== 'pending') {
        setMsg('此案件目前無法編輯／補件', 'err');
        return;
      }
    }
    state.editId = id;
    state.editRow = row;
    state.editMode = patchMode ? 'patch' : 'resubmit';
    state.editKept = Array.isArray(row.attachments) ? row.attachments.slice() : [];
    state.editNewFiles = [];
    const modal = $('bsc-edit-modal');
    const title = $('bsc-edit-title');
    const addr = $('bsc-edit-address');
    const match = $('bsc-edit-match');
    const content = $('bsc-edit-content');
    const hint = $('bsc-edit-hint');
    const fileInput = $('bsc-edit-files');
    const modWrap = $('bsc-edit-modifier-wrap');
    const confirmBtn = $('bsc-edit-confirm');
    if (title) title.textContent = patchMode ? '編輯內容／補上傳' : '修改並重新送出';
    if (confirmBtn) confirmBtn.textContent = patchMode ? '儲存補件' : '確認重新送出';
    if (modWrap) modWrap.hidden = patchMode;
    const sys = parseSystemIssue(row);
    sys.systemBug = parseSystemBug(row);
    if (addr) addr.value = row.address || '';
    if (match) match.value = row.matchNo || '';
    if (content) content.value = stripSysPrefix(row.content || '');
    fillSystemIssueFields('edit', sys);
    syncEditIssue();
    if (fileInput) fileInput.value = '';
    const nodes = Array.isArray(row.nodes) ? row.nodes : [];
    setNodeChecks('#bsc-edit-modal input[name="bsc-edit-nodes"]', nodes);
    setModifyFields('edit', parseModifyFields(row));
    syncEarlyTermNotice('edit');
    if (hint) {
      hint.textContent = patchMode
        ? ('可修改內容與節點，並補上傳照片（最多 ' + MAX_FILES + ' 個）')
        : ((isMyTakeover(row) ? ('原送單行政 ' + String(row.authorName || '').trim() + ' 已離職，由你代為修改重送。') : '')
          + (row.adminNote ? ('退回紀錄：' + row.adminNote) : '請依退回原因修改後重新送出'));
      hint.classList.remove('is-err');
    }
    if (!patchMode) {
      const rent = String((row.transferExtra && row.transferExtra.route) || '') === 'rentmgr';
      const editLab = $('bsc-edit-modifier-label');
      if (editLab) {
        editLab.innerHTML = rent
          ? '修改人（租賃管理部行政） <span class="bsc-req">*</span>'
          : '修改人（營業處經理） <span class="bsc-req">*</span>';
      }
      const showModifier = () => fillEditModifier(row.modifierName, row.modifierTeam, rent);
      if (rent) {
        if (state.rentmgrAdmins.length) showModifier();
        else loadRentmgrAdmins().then(showModifier);
      } else if (state.managers.length) {
        showModifier();
      } else {
        loadManagers().then(showModifier);
      }
    }
    const fwd = $('bsc-edit-forward-super');
    if (fwd) fwd.checked = false;
    syncEditSuperBox();
    renderEditFiles();
    if (modal) {
      modal.hidden = false;
      modal.classList.remove('hidden');
    }
  }

  function closeEditModal() {
    state.editId = null;
    state.editRow = null;
    state.editMode = 'resubmit';
    state.editKept = [];
    state.editNewFiles = [];
    const modal = $('bsc-edit-modal');
    const fileInput = $('bsc-edit-files');
    const modWrap = $('bsc-edit-modifier-wrap');
    if (fileInput) fileInput.value = '';
    if (modWrap) modWrap.hidden = false;
    const fwd = $('bsc-edit-forward-super');
    if (fwd) fwd.checked = false;
    syncEditSuperBox();
    if (modal) {
      modal.hidden = true;
      modal.classList.add('hidden');
    }
  }

  function onEditPickFiles(input) {
    const picked = Array.from(input.files || []);
    input.value = '';
    const hint = $('bsc-edit-hint');
    const next = state.editNewFiles.slice();
    const totalNow = () => state.editKept.length + next.length;
    for (const f of picked) {
      if (totalNow() >= MAX_FILES) {
        if (hint) {
          hint.textContent = `最多上傳 ${MAX_FILES} 個檔案`;
          hint.classList.add('is-err');
        }
        break;
      }
      if (f.size > MAX_SIZE) {
        if (hint) {
          hint.textContent = `「${f.name}」超過 10MB`;
          hint.classList.add('is-err');
        }
        continue;
      }
      const ext = fileExt(f.name, f.type);
      if (!ext || !['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf'].includes(ext)) {
        if (hint) {
          hint.textContent = `不支援「${f.name}」，請上傳圖片或 PDF`;
          hint.classList.add('is-err');
        }
        continue;
      }
      next.push(f);
    }
    state.editNewFiles = next;
    renderEditFiles();
  }

  async function confirmResubmit() {
    const id = state.editId;
    const row = state.editRow;
    const patchMode = state.editMode === 'patch';
    if (!id || !row || state.busy) return;
    const address = String($('bsc-edit-address')?.value || '').trim();
    const matchNo = String($('bsc-edit-match')?.value || '').trim();
    const content = String($('bsc-edit-content')?.value || '').trim();
    const mod = patchMode ? { name: '', team: '' } : parseMod($('bsc-edit-modifier')?.value);
    const nodes = readNodes('#bsc-edit-modal input[name="bsc-edit-nodes"]:checked');
    const hint = $('bsc-edit-hint');
    // 填寫人直接轉管理員（只在 resubmit 模式、且目前內容需管理員時）：修改人可不選
    const forwardSuper = !patchMode && editForwardSuper();
    if (!patchMode && !forwardSuper && !mod.name) {
      if (hint) {
        const rent = String((row.transferExtra && row.transferExtra.route) || '') === 'rentmgr';
        hint.textContent = rent ? '請選擇租賃管理部行政' : '請選擇營業處經理';
        hint.classList.add('is-err');
      }
      $('bsc-edit-modifier')?.focus();
      return;
    }
    if (!address || !matchNo || !content || !nodes.length) {
      if (hint) {
        hint.textContent = '請填完整地址、媒合編號、節點與修改內容';
        hint.classList.add('is-err');
      }
      return;
    }
    const modifyFields = readModifyFields('edit');
    if (nodes.length && !modifyFields) {
      if (hint) {
        hint.textContent = '請填寫要修改的欄位';
        hint.classList.add('is-err');
      }
      $('bsc-edit-modify-fields')?.focus();
      return;
    }
    const sys = readSystemIssueFrom('edit');
    const bug = readSystemBug('edit');
    const issueBlock = editIssueBlock();
    if (issueBlock) {
      if (hint) {
        hint.textContent = issueBlock;
        hint.classList.add('is-err');
      }
      return;
    }
    const contentOut = withSysPrefix(content, sys, bug, modifyFields);
    if (state.editKept.length + state.editNewFiles.length > MAX_FILES) {
      if (hint) {
        hint.textContent = `最多上傳 ${MAX_FILES} 個檔案`;
        hint.classList.add('is-err');
      }
      return;
    }
    state.busy = true;
    const btn = $('bsc-edit-confirm');
    if (btn) { btn.disabled = true; btn.textContent = patchMode ? '儲存中…' : '送出中…'; }
    try {
      const uploaded = await uploadSelected(state.editNewFiles);
      const attachments = state.editKept.concat(uploaded).slice(0, MAX_FILES);
      if (patchMode) {
        const res = await window.skyfunAuth.rpc('biz_system_change_handler_patch', {
          p_token: token(),
          p_id: Number(id),
          p_data: { address, matchNo, content: contentOut, nodes, attachments, systemIssue: true, contractStatus: sys.contractStatus, systemBug: !!bug, modifyFields }
        });
        if (!res?.ok) throw new Error(res?.error || '補件儲存失敗');
        closeEditModal();
        setMsg('已儲存編輯／補件', 'ok');
      } else {
        const rent = String((row.transferExtra && row.transferExtra.route) || '') === 'rentmgr';
        const res = await window.skyfunAuth.rpc('biz_system_change_resubmit', {
          p_token: token(),
          p_id: Number(id),
          p_data: {
            address,
            matchNo,
            content: contentOut,
            nodes,
            attachments,
            modifierName: forwardSuper ? '' : mod.name,
            modifierTeam: forwardSuper ? '' : mod.team,
            systemIssue: true,
            contractStatus: sys.contractStatus,
            systemBug: !!bug,
            modifyFields,
            ...(rent ? { route: 'rentmgr' } : {}),
            ...(forwardSuper ? { forwardToSuper: true } : {})
          }
        });
        if (!res?.ok) throw new Error(res?.error || '重新送出失敗');
        closeEditModal();
        if (forwardSuper && String(res.returnLevel || '') === 'super') {
          setMsg(
            lineNote(res.line, '已重新送出並轉交管理員（黃怡婷），並已 LINE 通知', '已重新送出並轉交管理員（黃怡婷），但 LINE 未送出'),
            'ok'
          );
        } else {
          // 未勾選，或後端尚未支援 forwardToSuper（旗標被忽略、回到原退件層級）時，沿用原訊息
          const who = String(res.notifyName || '').trim() || '退件處理人';
          setMsg(
            lineNote(res.line, `已重新送出，並已通知 ${who} 重新審核`, `已重新送出給 ${who}，但 LINE 未送出`),
            'ok'
          );
        }
      }
      await Promise.all([loadInbox(), loadMine()]);
    } catch (e) {
      if (hint) {
        hint.textContent = e.message || String(e);
        hint.classList.add('is-err');
      }
      setMsg(e.message || String(e), 'err');
    } finally {
      state.busy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = patchMode ? '儲存補件' : '確認重新送出';
      }
    }
  }

  async function confirmReject() {
    const id = state.rejectId;
    const reason = String($('bsc-reject-reason')?.value || '').trim();
    const hint = $('bsc-reject-hint');
    if (!id) return;
    if (!reason) {
      if (hint) {
        hint.textContent = '請填寫退件原因';
        hint.classList.add('is-err');
      }
      return;
    }
    if (state.busy) return;
    state.busy = true;
    const confirmBtn = $('bsc-reject-confirm');
    if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = '退件中…'; }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_reject', {
        p_token: token(),
        p_id: Number(id),
        p_reason: reason
      });
      if (!res?.ok) throw new Error(res?.error || '退件失敗');
      const rejWho = notifyTargetText(res.row || state.inbox.find((x) => String(x.id) === String(id)));
      closeRejectModal();
        setMsg(lineNote(
          res.line,
          myRoleKey() === 'super'
            ? `已退回填寫人，並已 LINE 通知${rejWho}、承辦行政與處經理`
            : (rejWho === '填寫人' ? '已退回填寫人，並已 LINE 通知' : `已退回填寫人，並已 LINE 通知${rejWho}`),
          '已退回填寫人並記錄原因，但 LINE 未送出'
        ), 'ok');
      await Promise.all([loadInbox(), loadMine()]);
    } catch (e) {
      if (hint) {
        hint.textContent = e.message || String(e);
        hint.classList.add('is-err');
      }
      setMsg(e.message || String(e), 'err');
    } finally {
      state.busy = false;
      if (confirmBtn) confirmBtn.textContent = '確認退回';
      syncRejectConfirm();
    }
  }

  function transferExtraHtml(r) {
    const x = r && r.transferExtra ? r.transferExtra : {};
    const sys = parseSystemIssue(r);
    const bug = parseSystemBug(r);
    const fieldsTxt = parseModifyFields(r);
    const nfLines = fieldsTxt ? `<div class="bsc-extra-line">要修改的欄位：${esc(fieldsTxt)}</div>` : '';
    if (!x.depositIssue && !x.robotIssue && !sys.systemIssue && !bug && !nfLines) return '';
    const tags = [];
    if (x.depositIssue) tags.push('<span class="bsc-node-tag">租押金問題</span>');
    if (x.robotIssue) tags.push('<span class="bsc-node-tag">機器人問題</span>');
    if (sys.systemIssue) tags.push('<span class="bsc-node-tag">系統問題</span>');
    if (bug) tags.push('<span class="bsc-node-tag">系統修改BUG</span>');
    if (sys.contractStatus) tags.push(`<span class="bsc-node-tag">契約狀態：${esc(sys.contractStatus)}</span>`);
    let body = '';
    if (x.robotIssue) {
      const mates = Array.isArray(x.roommates) ? x.roommates : [];
      body = `<div class="bsc-extra-line">物件地址：${esc(x.address || '')}</div>
        <div class="bsc-extra-line">房客：${esc(x.tenantName || '')}　身分證字號：${esc(x.tenantId || '')}</div>` +
        mates.map((m) => `<div class="bsc-extra-line">共住人：${esc(m.name || '')}　身分證字號：${esc(m.idNo || '')}</div>`).join('');
    }
    return `<div class="bsc-extra">${tags.join('')}${nfLines}${body}</div>`;
  }

  function findCase(id) {
    return searchableRows().find((r) => String(r.id) === String(id)) || null;
  }

  function readMates() {
    return Array.from(document.querySelectorAll('#bsc-xfer-mates .bsc-xfer-mate')).map((row) => ({
      name: String(row.querySelector('[data-mate-name]')?.value || '').trim(),
      idNo: String(row.querySelector('[data-mate-id]')?.value || '').trim()
    }));
  }

  function renderXferPhotos() {
    const box = $('bsc-xfer-photo-list');
    if (!box) return;
    box.innerHTML = state.xferFiles.map((f, i) =>
      `<span class="bsc-file">${esc(f.name)}<button type="button" data-bsc-xfer-rm="${i}" aria-label="移除">×</button></span>`
    ).join('');
  }

  function renderXferMates() {
    const box = $('bsc-xfer-mates');
    if (!box) return;
    box.innerHTML = state.xferMates.map((m, i) =>
      `<div class="bsc-xfer-mate">
        <input data-mate-name data-i="${i}" type="text" maxlength="40" placeholder="共住人姓名" value="${esc(m.name)}" autocomplete="off">
        <input data-mate-id data-i="${i}" type="text" maxlength="20" placeholder="身分證字號" value="${esc(m.idNo)}" autocomplete="off" spellcheck="false">
        <button type="button" class="btn btn-sm tone-slate-soft" data-bsc-mate-rm="${i}">移除</button>
      </div>`
    ).join('');
  }

  function syncRobotBox() {
    const on = !!$('bsc-xfer-robot')?.checked;
    const box = $('bsc-xfer-robot-box');
    if (box) box.hidden = !on;
  }

  function xferBlockReason() {
    if (!$('bsc-xfer-admin')?.value) {
      return isSystemBugCase(findCase(state.xferId)) ? '請先選擇行政小組長' : '請先選擇行政承辦人';
    }
    return '';
  }

  function readFormMates() {
    return Array.from(document.querySelectorAll('#bsc-mates .bsc-xfer-mate')).map((row) => ({
      name: String(row.querySelector('[data-mate-name]')?.value || '').trim(),
      idNo: String(row.querySelector('[data-mate-id]')?.value || '').trim()
    }));
  }

  function renderFormMates() {
    const box = $('bsc-mates');
    if (!box) return;
    box.innerHTML = state.formMates.map((m) =>
      `<div class="bsc-xfer-mate">
        <input data-mate-name type="text" maxlength="40" placeholder="共住人姓名" value="${esc(m.name)}" autocomplete="off">
        <input data-mate-id type="text" maxlength="20" placeholder="身分證字號" value="${esc(m.idNo)}" autocomplete="off" spellcheck="false">
        <button type="button" class="btn btn-sm tone-slate-soft" data-bsc-form-mate-rm>移除</button>
      </div>`
    ).join('');
  }

  function formIssueBlock() {
    const sys = readSystemIssueFrom('');
    if (!sys.contractStatus) return '請選擇契約狀態';
    return '';
  }

  function editIssueBlock() {
    const sys = readSystemIssueFrom('edit');
    if (!sys.contractStatus) return '請選擇契約狀態';
    return '';
  }

  function syncFormIssue() {
    syncSystemIssueUi('');
    setIssueMoreOpen('', readSystemBug(''));
    syncEarlyTermNotice('');
    const hint = $('bsc-file-hint');
    if (hint) hint.textContent = '最多 ' + MAX_FILES + ' 個檔案，每個上限 10MB（圖片或 PDF）';
    const btn = $('bsc-submit');
    if (btn && !state.busy) btn.disabled = false;
  }

  function syncEditIssue() {
    syncSystemIssueUi('edit');
    setIssueMoreOpen('edit', readSystemBug('edit'));
    syncEarlyTermNotice('edit');
    syncEditSuperBox();
    const btn = $('bsc-edit-confirm');
    if (btn && !state.busy) btn.disabled = false;
  }

  function syncXferConfirm() {
    const confirm = $('bsc-xfer-confirm');
    const hint = $('bsc-xfer-hint');
    const reason = xferBlockReason();
    if (confirm) confirm.disabled = !!reason || state.busy;
    if (hint && !hint.classList.contains('is-err')) {
      hint.textContent = reason || '選定後會 LINE 通知該行政';
    }
  }

  function resetXferExtra() {
    state.xferFiles = [];
    state.xferMates = [];
    const deposit = $('bsc-xfer-deposit');
    const robot = $('bsc-xfer-robot');
    const addr = $('bsc-xfer-address');
    const tenant = $('bsc-xfer-tenant');
    const tenantId = $('bsc-xfer-tenant-id');
    const photos = $('bsc-xfer-photos');
    if (deposit) deposit.checked = false;
    if (robot) robot.checked = false;
    if (photos) photos.value = '';
    const row = findCase(state.xferId);
    if (addr) addr.value = row?.address || '';
    if (tenant) tenant.value = '';
    if (tenantId) tenantId.value = '';
    renderXferPhotos();
    renderXferMates();
    syncRobotBox();
  }

  function openXferModal(id) {
    state.xferId = id;
    const modal = $('bsc-xfer-modal');
    const hint = $('bsc-xfer-hint');
    const sel = $('bsc-xfer-admin');
    if (hint) {
      hint.textContent = state.admins.length ? '選定後會 LINE 通知該行政' : '行政名單載入中…';
      hint.classList.remove('is-err');
    }
    if (sel) sel.value = '';
    resetXferExtra();
    syncXferConfirm();
    if (modal) {
      // 掛到 body，避免被專區捲動容器影響，固定出現在螢幕正中央
      if (modal.parentElement !== document.body) document.body.appendChild(modal);
      modal.hidden = false;
      modal.classList.remove('hidden');
      document.body.classList.add('bsc-modal-open');
    }
    if (!state.admins.length) loadAdmins();
    else renderAdminSelect('');
  }

  function closeXferModal() {
    state.xferId = null;
    const modal = $('bsc-xfer-modal');
    if (modal) {
      modal.hidden = true;
      modal.classList.add('hidden');
    }
    if (!$('bsc-reject-modal') || $('bsc-reject-modal').hidden) {
      if (!$('bsc-edit-modal') || $('bsc-edit-modal').hidden) {
        document.body.classList.remove('bsc-modal-open');
      }
    }
  }

  function closeBugSuperModal() {
    const modal = $('bsc-bug-super-modal');
    if (modal) {
      modal.hidden = true;
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
    if (!$('bsc-xfer-modal') || $('bsc-xfer-modal').hidden) {
      if (!$('bsc-edit-modal') || $('bsc-edit-modal').hidden) {
        if (!$('bsc-done-modal') || $('bsc-done-modal').hidden) {
          document.body.classList.remove('bsc-modal-open');
        }
      }
    }
    const waiter = state.bugSuperWait;
    state.bugSuperWait = null;
    if (waiter) waiter(false);
  }

  function confirmBugSuperXfer() {
    return new Promise((resolve) => {
      const modal = $('bsc-bug-super-modal');
      if (!modal) {
        resolve(window.confirm('轉交管理員前，請記得填寫系統回報表單'));
        return;
      }
      closeBugSuperModal();
      state.bugSuperWait = resolve;
      modal.hidden = false;
      modal.classList.remove('hidden');
      modal.style.display = 'block';
      document.body.classList.add('bsc-modal-open');
      $('bsc-bug-super-confirm')?.focus();
    });
  }

  async function transferCase(id, to) {
    if (state.busy || !id || !to) return;
    if (to === 'admin') {
      openXferModal(id);
      return;
    }
    const row = findCase(id);
    if (isSelfEditableCase(row)) {
      setMsg(SELF_EDIT_MSG, 'err');
      return;
    }
    const asLead = myRoleKey() === 'admin' && isAdminLead({
      name: myDisplayName(),
      title: state.role?.title || state.role?.jobTitle || state.role?.position || ''
    });
    if (isSystemBugCase(row) && asLead) {
      const ok = await confirmBugSuperXfer();
      if (!ok) return;
    } else {
      const direct = canDirectSuper() || myRoleKey() === 'manager';
      if (!confirm(direct
        ? '確定直接轉交管理員黃怡婷？'
        : '確定轉交管理員（黃怡婷、簡為倢）？適用於預設租金、押金月份、押金金額等需進階權限的項目。')) return;
    }
    const direct = canDirectSuper() || myRoleKey() === 'manager';
    state.busy = true;
    const btn = document.querySelector(`[data-bsc-xfer="${to}"][data-id="${id}"]`);
    if (btn) { btn.disabled = true; btn.textContent = '轉交中…'; }
    try {
      const res = await window.skyfunAuth.rpc('biz_system_change_transfer', {
        p_token: token(),
        p_id: Number(id),
        p_to: to,
        p_admin_name: null
      });
      if (!res?.ok) throw new Error(res?.error || '轉單失敗');
      setMsg(lineNote(
        res.line,
        direct ? '已轉交管理員黃怡婷，並已 LINE 通知' : '已轉交管理員（黃怡婷、簡為倢），並已 LINE 通知',
        direct ? '已轉交管理員黃怡婷，但 LINE 未送出' : '已轉交管理員（黃怡婷、簡為倢），但 LINE 未送出'
      ), 'ok');
      await Promise.all([loadInbox(), loadMine()]);
    } catch (e) {
      setMsg(e.message || String(e), 'err');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '轉交管理員';
      }
    } finally {
      state.busy = false;
    }
  }

  async function confirmXferAdmin() {
    const id = state.xferId;
    const adminName = String($('bsc-xfer-admin')?.value || '').trim();
    const hint = $('bsc-xfer-hint');
    if (!id) return;
    if (isSystemBugCase(findCase(id)) && !xferAdminCandidates().some((a) => String(a?.name || '').trim() === adminName)) {
      if (hint) {
        hint.textContent = '系統修改BUG只能轉交行政小組長';
        hint.classList.add('is-err');
      }
      syncXferConfirm();
      return;
    }
    const block = xferBlockReason();
    if (block) {
      if (hint) {
        hint.textContent = block;
        hint.classList.add('is-err');
      }
      syncXferConfirm();
      return;
    }
    if (state.busy) return;
    state.busy = true;
    const confirmBtn = $('bsc-xfer-confirm');
    if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = '轉交中…'; }
    try {
      const photos = await uploadSelected(state.xferFiles);
      const extra = {
        photos: photos.map((f) => ({ url: f.url, name: '轉交照片｜' + f.name, kind: 'image' }))
      };
      const res = await window.skyfunAuth.rpc('biz_system_change_transfer', {
        p_token: token(),
        p_id: Number(id),
        p_to: 'admin',
        p_admin_name: adminName,
        p_extra: extra
      });
      if (!res?.ok) throw new Error(res?.error || '轉單失敗');
      closeXferModal();
      setMsg(lineNote(res.line, `已轉交 ${adminName}，並已 LINE 通知`, `已轉交 ${adminName}，但 LINE 未送出`), 'ok');
      await Promise.all([loadInbox(), loadMine()]);
    } catch (e) {
      if (hint) {
        hint.textContent = e.message || String(e);
        hint.classList.add('is-err');
      }
      setMsg(e.message || String(e), 'err');
    } finally {
      state.busy = false;
      if (confirmBtn) confirmBtn.textContent = '確認轉交';
      syncXferConfirm();
    }
  }

  async function refreshPage() {
    fillAuthor();
    syncBackBtn();
    syncRouteUi();
    await Promise.all([
      loadManagers(),
      loadRentmgrAdmins(),
      loadAdmins(),
      loadMine(),
      loadInbox()
    ]);
  }

  async function uploadSelected(fileList) {
    const files = Array.isArray(fileList) ? fileList : state.files;
    if (!files.length) return [];
    const sb = sbClient();
    const out = [];
    for (const file of files) {
      const ext = fileExt(file.name, file.type);
      if (!ext) throw new Error(`不支援的檔案：${file.name || ''}`);
      const prep = await window.skyfunAuth.rpc('biz_system_change_prepare_upload', {
        p_token: token(),
        p_ext: ext
      });
      if (!prep?.ok) throw new Error(prep?.error || '無法準備上傳');
      /* R2 雙寫（測試站）：先寫 R2（失敗只 warn），Supabase 上傳仍為必要步驟 */
      if (window.ToolboxR2) {
        try {
          const r2 = await window.ToolboxR2.upload('biz-system-change', prep.path, file, file.type || 'application/octet-stream', token());
          if (r2 && !r2.ok && r2.error !== 'disabled') console.warn('[R2] biz-system-change upload', r2.status, r2.error);
        } catch (r2Err) {
          console.warn('[R2] biz-system-change upload', r2Err);
        }
      }
      const { error } = await sb.storage.from('biz-system-change').upload(prep.path, file, {
        contentType: file.type || 'application/octet-stream',
        upsert: false
      });
      if (error) throw new Error(error.message || '上傳失敗');
      out.push({
        url: prep.publicUrl,
        name: String(file.name || prep.path).slice(0, 120),
        kind: isImageExt(ext) ? 'image' : 'file'
      });
    }
    return out;
  }

  function openPolicyModal(payload) {
    state.pendingPayload = payload;
    const modal = $('bsc-policy-modal');
    const ack = $('bsc-policy-ack');
    const confirm = $('bsc-policy-confirm');
    if (ack) ack.checked = false;
    if (confirm) confirm.disabled = true;
    if (modal) {
      modal.hidden = false;
      modal.classList.remove('hidden');
    }
  }

  function closePolicyModal() {
    state.pendingPayload = null;
    const modal = $('bsc-policy-modal');
    const ack = $('bsc-policy-ack');
    if (ack) ack.checked = false;
    if (modal) {
      modal.hidden = true;
      modal.classList.add('hidden');
    }
  }

  function syncPolicyConfirm() {
    const ack = $('bsc-policy-ack');
    const confirm = $('bsc-policy-confirm');
    if (confirm) confirm.disabled = !(ack && ack.checked) || state.busy;
  }

  async function doSubmit(payload) {
    if (state.busy || !payload) return;
    state.busy = true;
    const btn = $('bsc-submit');
    const confirm = $('bsc-policy-confirm');
    if (btn) { btn.disabled = true; btn.textContent = '送出中…'; }
    if (confirm) { confirm.disabled = true; confirm.textContent = '送出中…'; }
    try {
      const attachments = await uploadSelected();
      const res = await window.skyfunAuth.rpc('biz_system_change_submit', {
        p_token: token(),
        p_data: Object.assign({}, payload, { attachments })
      });
      if (!res?.ok) throw new Error(res?.error || '送出失敗');
      const form = $('bsc-form');
      if (form) form.reset();
      state.files = [];
      renderFiles();
      fillAuthor();
      renderManagers('');
      state.formMates = [];
      renderFormMates();
      syncFormIssue();
      closePolicyModal();
      setMsg(lineNote(res.line, '已送出通報，並已 LINE 通知修改人', '已送出通報，但修改人 LINE 未送出'), 'ok');
      await Promise.all([loadMine(), loadInbox()]);
    } catch (err) {
      setMsg(err.message || String(err), 'err');
      syncPolicyConfirm();
    } finally {
      state.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '提交'; }
      if (confirm) confirm.textContent = '確認送出';
      syncPolicyConfirm();
    }
  }

  function submit(e) {
    e.preventDefault();
    if (state.busy) return;
    setMsg('');
    if (!token()) {
      setMsg('請先登入工具箱再送出', 'err');
      return;
    }
    const form = $('bsc-form');
    const address = form.elements.address.value.trim();
    const matchNo = form.elements.matchNo.value.trim();
    const content = form.elements.content.value.trim();
    const mod = parseMod(form.elements.modifier.value);
    const nodes = readNodes('#bsc-form input[name="nodes"]:checked');
    if (!form.elements.modifier.value) {
      setMsg(modifierPlaceholder(), 'err');
      form.elements.modifier.focus();
      return;
    }
    if (!mod.name) { setMsg(modifierPlaceholder(), 'err'); form.elements.modifier.focus(); return; }
    if (!address) { setMsg('請填物件地址', 'err'); form.elements.address.focus(); return; }
    if (!matchNo) { setMsg('請填媒合編號', 'err'); form.elements.matchNo.focus(); return; }
    if (!nodes.length) { setMsg('請至少勾選一個需修改節點', 'err'); return; }
    const modifyFields = readModifyFields('');
    if (!modifyFields) { setMsg('請填寫要修改的欄位', 'err'); $('bsc-modify-fields')?.focus(); return; }
    if (!content) { setMsg('請輸入需修改內容', 'err'); form.elements.content.focus(); return; }
    const issueBlock = formIssueBlock();
    if (issueBlock) { setMsg(issueBlock, 'err'); return; }
    const sys = readSystemIssueFrom('');
    const bug = readSystemBug('');
    const issue = {
      systemIssue: true,
      contractStatus: sys.contractStatus,
      systemBug: !!bug
    };

    openPolicyModal({
      address,
      matchNo,
      nodes,
      content: withSysPrefix(content, sys, bug, modifyFields),
      modifierName: mod.name,
      modifierTeam: mod.team,
      modifyFields,
      ...(isRentmgrEntry() ? { route: 'rentmgr' } : {}),
      ...issue
    });
  }

  function clearForm() {
    const form = $('bsc-form');
    if (form) form.reset();
    state.files = [];
    state.formMates = [];
    renderFiles();
    renderFormMates();
    fillAuthor();
    renderManagers('');
    syncFormIssue();
    setMsg('');
  }

  function onPickFiles(input) {
    const picked = Array.from(input.files || []);
    input.value = '';
    const next = state.files.slice();
    for (const f of picked) {
      if (next.length >= MAX_FILES) {
        setMsg(`最多上傳 ${MAX_FILES} 個檔案`, 'err');
        break;
      }
      if (f.size > MAX_SIZE) {
        setMsg(`「${f.name}」超過 10MB`, 'err');
        continue;
      }
      const ext = fileExt(f.name, f.type);
      if (!ext || !['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf'].includes(ext)) {
        setMsg(`不支援「${f.name}」，請上傳圖片或 PDF`, 'err');
        continue;
      }
      next.push(f);
    }
    state.files = next;
    renderFiles();
    syncFormIssue();
  }

  function bind() {
    const root = $('bsc-root');
    if (!root || root.dataset.bound === '1') return;
    root.dataset.bound = '1';

    $('bsc-form')?.addEventListener('submit', submit);
    $('bsc-clear')?.addEventListener('click', clearForm);
    $('bsc-files')?.addEventListener('change', (e) => onPickFiles(e.target));
    $('bsc-file-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bsc-rm]');
      if (!btn) return;
      const i = Number(btn.getAttribute('data-bsc-rm'));
      if (!Number.isFinite(i)) return;
      state.files.splice(i, 1);
      renderFiles();
      syncFormIssue();
    });
    $('bsc-gauges')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bsc-detail]');
      if (!btn) return;
      const key = btn.getAttribute('data-bsc-detail') || '';
      state.detailKey = state.detailKey === key ? '' : key;
      renderLists();
    });
    $('bsc-search')?.addEventListener('input', (e) => {
      state.search = String(e.target.value || '');
      renderDetail();
    });
    $('bsc-search-clear')?.addEventListener('click', () => {
      state.search = '';
      const input = $('bsc-search');
      if (input) input.value = '';
      renderDetail();
      input?.focus();
    });
    $('bsc-earlier-alert')?.addEventListener('click', onEarlierAlertClick);
    $('bsc-month')?.addEventListener('change', (e) => {
      state.month = String(e.target.value || '');
      renderLists();
    });
    $('bsc-detail-close')?.addEventListener('click', () => {
      state.detailKey = '';
      if (!String(state.search || '').trim()) renderLists();
      else renderDetail();
    });
    $('bsc-detail-list')?.addEventListener('click', (e) => {
      const xfer = e.target.closest('[data-bsc-xfer]');
      if (xfer) {
        transferCase(xfer.getAttribute('data-id'), xfer.getAttribute('data-bsc-xfer'));
        return;
      }
      const edit = e.target.closest('[data-bsc-edit]');
      if (edit) {
        openEditModal(edit.getAttribute('data-bsc-edit'), 'resubmit');
        return;
      }
      const patch = e.target.closest('[data-bsc-patch]');
      if (patch) {
        openEditModal(patch.getAttribute('data-bsc-patch'), 'patch');
        return;
      }
      const rej = e.target.closest('[data-bsc-reject]');
      if (rej) {
        openRejectModal(rej.getAttribute('data-bsc-reject'));
        return;
      }
      const btn = e.target.closest('[data-bsc-done]');
      if (!btn) return;
      openDoneModal(btn.getAttribute('data-bsc-done'));
    });
    $('bsc-policy-ack')?.addEventListener('change', syncPolicyConfirm);
    $('bsc-policy-confirm')?.addEventListener('click', () => {
      if (!$('bsc-policy-ack')?.checked) return;
      doSubmit(state.pendingPayload);
    });
    $('bsc-policy-modal')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-bsc-policy-close]')) closePolicyModal();
    });
    $('bsc-xfer-admin')?.addEventListener('change', () => {
      $('bsc-xfer-hint')?.classList.remove('is-err');
      syncXferConfirm();
    });
    bindNodeRentSync($('bsc-form'));
    bindNodeRentSync($('bsc-edit-modal'));
    document.querySelectorAll('input[name="bsc-contract-status"]').forEach((el) => {
      el.addEventListener('change', () => {
        setMsg('');
        syncFormIssue();
      });
    });
    $('bsc-edit-sysissue')?.addEventListener('change', () => syncEditIssue());
    document.querySelectorAll('input[name="bsc-edit-contract-status"]').forEach((el) => {
      el.addEventListener('change', () => syncEditIssue());
    });
    $('bsc-issue-more-toggle')?.addEventListener('click', () => toggleIssueMore(''));
    $('bsc-edit-issue-more-toggle')?.addEventListener('click', () => toggleIssueMore('edit'));
    $('bsc-sysbug')?.addEventListener('change', () => {
      setMsg('');
      setIssueMoreOpen('', true);
    });
    $('bsc-edit-sysbug')?.addEventListener('change', () => {
      setIssueMoreOpen('edit', true);
    });
    ['bsc-modify-fields', 'bsc-content'].forEach((id) => {
      $(id)?.addEventListener('input', () => syncEarlyTermNotice(''));
    });
    ['bsc-edit-modify-fields', 'bsc-edit-content'].forEach((id) => {
      $(id)?.addEventListener('input', () => {
        syncEarlyTermNotice('edit');
        syncEditSuperBox();
      });
    });
    // 節點勾選（含物件租金／物件資料連動）變動時即時更新「需管理員」區塊；
    // 用 setTimeout 讓 bindNodeRentSync 的連動先完成
    document.querySelectorAll('#bsc-edit-modal input[name="bsc-edit-nodes"]').forEach((el) => {
      el.addEventListener('change', () => setTimeout(syncEditSuperBox, 0));
    });
    $('bsc-edit-forward-super')?.addEventListener('change', () => {
      $('bsc-edit-hint')?.classList.remove('is-err');
      syncEditForwardUi();
    });
    $('bsc-form')?.addEventListener('reset', () => {
      setTimeout(() => syncEarlyTermNotice(''), 0);
    });
    ['bsc-tenant', 'bsc-tenant-id'].forEach((id) => {
      $(id)?.addEventListener('input', () => {
        setMsg('');
        syncFormIssue();
      });
    });
    $('bsc-add-mate')?.addEventListener('click', () => {
      state.formMates = readFormMates();
      if (state.formMates.length >= 8) return;
      state.formMates.push({ name: '', idNo: '' });
      renderFormMates();
      syncFormIssue();
    });
    $('bsc-mates')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bsc-form-mate-rm]');
      if (!btn) return;
      const row = btn.closest('.bsc-xfer-mate');
      const rows = Array.from(document.querySelectorAll('#bsc-mates .bsc-xfer-mate'));
      const i = rows.indexOf(row);
      state.formMates = readFormMates();
      if (i >= 0) state.formMates.splice(i, 1);
      renderFormMates();
      syncFormIssue();
    });
    $('bsc-mates')?.addEventListener('input', () => {
      state.formMates = readFormMates();
      syncFormIssue();
    });
    $('bsc-xfer-photos')?.addEventListener('change', (e) => {
      const picked = Array.from(e.target.files || []);
      e.target.value = '';
      $('bsc-xfer-hint')?.classList.remove('is-err');
      const next = state.xferFiles.slice();
      for (const f of picked) {
        if (next.length >= MAX_FILES) {
          const hint = $('bsc-xfer-hint');
          if (hint) { hint.textContent = `最多上傳 ${MAX_FILES} 張照片`; hint.classList.add('is-err'); }
          break;
        }
        if (f.size > MAX_SIZE) {
          const hint = $('bsc-xfer-hint');
          if (hint) { hint.textContent = `「${f.name}」超過 10MB`; hint.classList.add('is-err'); }
          continue;
        }
        const ext = fileExt(f.name, f.type);
        if (!isImageExt(ext)) {
          const hint = $('bsc-xfer-hint');
          if (hint) { hint.textContent = `「${f.name}」不是照片`; hint.classList.add('is-err'); }
          continue;
        }
        next.push(f);
      }
      state.xferFiles = next;
      renderXferPhotos();
      syncXferConfirm();
    });
    $('bsc-xfer-photo-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bsc-xfer-rm]');
      if (!btn) return;
      const i = Number(btn.getAttribute('data-bsc-xfer-rm'));
      if (!Number.isFinite(i)) return;
      state.xferFiles.splice(i, 1);
      $('bsc-xfer-hint')?.classList.remove('is-err');
      renderXferPhotos();
      syncXferConfirm();
    });
    $('bsc-bug-super-confirm')?.addEventListener('click', () => {
      const waiter = state.bugSuperWait;
      state.bugSuperWait = null;
      const modal = $('bsc-bug-super-modal');
      if (modal) {
        modal.hidden = true;
        modal.classList.add('hidden');
        modal.style.display = 'none';
      }
      if (!$('bsc-xfer-modal') || $('bsc-xfer-modal').hidden) {
        if (!$('bsc-edit-modal') || $('bsc-edit-modal').hidden) {
          document.body.classList.remove('bsc-modal-open');
        }
      }
      if (waiter) waiter(true);
    });
    $('bsc-bug-super-modal')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-bsc-bug-super-cancel]')) closeBugSuperModal();
    });
    $('bsc-xfer-confirm')?.addEventListener('click', confirmXferAdmin);
    $('bsc-xfer-modal')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-bsc-xfer-close]')) closeXferModal();
    });
    $('bsc-reject-reason')?.addEventListener('input', syncRejectConfirm);
    $('bsc-reject-confirm')?.addEventListener('click', confirmReject);
    $('bsc-reject-modal')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-bsc-reject-close]')) closeRejectModal();
    });
    $('bsc-done-confirm')?.addEventListener('click', confirmDone);
    $('bsc-done-modal')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-bsc-done-close]')) closeDoneModal();
    });
    $('bsc-edit-confirm')?.addEventListener('click', confirmResubmit);
    $('bsc-edit-files')?.addEventListener('change', (e) => onEditPickFiles(e.target));
    $('bsc-edit-modal')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-bsc-edit-close]')) {
        closeEditModal();
        return;
      }
      const rmKept = e.target.closest('[data-bsc-edit-rm-kept]');
      if (rmKept) {
        const i = Number(rmKept.getAttribute('data-bsc-edit-rm-kept'));
        if (Number.isFinite(i)) {
          state.editKept.splice(i, 1);
          renderEditFiles();
        }
        return;
      }
      const rmNew = e.target.closest('[data-bsc-edit-rm-new]');
      if (rmNew) {
        const i = Number(rmNew.getAttribute('data-bsc-edit-rm-new'));
        if (Number.isFinite(i)) {
          state.editNewFiles.splice(i, 1);
          renderEditFiles();
        }
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (state.editId) closeEditModal();
      else if (state.doneId) closeDoneModal();
      else if (state.rejectId) closeRejectModal();
      else if (state.xferId) closeXferModal();
      else if (state.pendingPayload) closePolicyModal();
    });

    const page = $('page-business-system-change');
    /* T-230：系統欄位更改頁沒顯示時不在首頁抓名單／通報（只更新不需連線的畫面）；進入該頁由下方 MutationObserver 載入 */
    const pageShown = () => {
      if (!page) return true;
      for (let n = page; n; n = n.parentElement) {
        if (n.classList && n.classList.contains('hidden')) return false;
      }
      return true;
    };
    const refreshIfShown = () => {
      if (pageShown()) return refreshPage();
      fillAuthor();
      syncBackBtn();
      syncRouteUi();
      return undefined;
    };
    document.addEventListener('skyfun-auth-ready', refreshIfShown);
    if (page) {
      new MutationObserver(() => {
        if (!page.classList.contains('hidden')) {
          syncBackBtn();
          refreshPage();
        }
      }).observe(page, { attributes: true, attributeFilter: ['class'] });
    }
    syncBackBtn();
    fillAuthor();
    renderLists();
    if (token()) refreshIfShown();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
