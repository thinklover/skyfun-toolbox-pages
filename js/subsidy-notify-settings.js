/**
 * T-159 三百億退件通知－LINE 通知對象設定（後台 admin/subsidy-notify-settings.html）
 * - 沿用工具箱登入 token（同 admin/fin-report-dashboard.html resolveToken：本頁 localStorage → opener → skyfunAuth），不用共用密碼
 * - 透過 window.skyfunAuth.rpc 呼叫 subsidy_notify_* RPC；本頁未載入 toolbox-auth.js 時，下方補一個只含 getToken／rpc 的精簡版
 * - 伺服器回 error 'login'／'forbidden' → 顯示「請先登入」／「無權限」並導回工具箱
 * - 全部用 createElement／textContent 建 DOM
 */
(function () {
  'use strict';

  const AUTH_KEY = 'skyfun-toolbox-auth-supabase-v1';
  const GATE_HOME = '../index.html';
  const GATE_REDIRECT_MS = 3000;
  const LINE_RE = /^U[0-9a-f]{32}$/;
  const COUNTIES = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '基隆市', '新竹市', '嘉義市', '新竹縣', '苗栗縣',
    '彰化縣', '南投縣', '雲林縣', '嘉義縣', '屏東縣', '宜蘭縣', '花蓮縣', '臺東縣', '澎湖縣', '金門縣', '連江縣'];
  const ERROR_TEXT = {
    login: '請先登入工具箱',
    forbidden: '無權限：此後台僅管理員（簡為倢、邱奕棋、黃怡婷，及行政管理部主管／行政專員組長）可使用',
    invalid_county: '縣市格式不正確（2–10 個中文字）',
    invalid_admin_name: '行政姓名需 1–40 字',
    invalid_line_user_id: 'LINE userId 格式不正確（U 開頭加 32 位小寫十六進位）',
    invalid_active: '啟用狀態不正確',
    not_found: '找不到這個縣市的設定，請重新整理'
  };

  /* ---------- 純函式 ---------- */
  function normCounty(v) { return String(v == null ? '' : v).trim().replace(/台/g, '臺'); }
  function validCounty(v) { const s = normCounty(v); return s.length >= 2 && s.length <= 10 && /^[一-鿿]+$/.test(s); }
  function validLine(v) { return LINE_RE.test(String(v == null ? '' : v)); }
  /** U1234…abcd；不合格式的值也只露頭尾避免外洩 */
  function maskLine(v) {
    const s = String(v == null ? '' : v);
    if (!s) return '未設定';
    if (s.length <= 9) return s.slice(0, 1) + '…';
    return s.slice(0, 5) + '…' + s.slice(-4);
  }
  function fmtTaipei(iso) {
    if (!iso) return '—';
    const t = Date.parse(String(iso));
    if (!Number.isFinite(t)) return '—';
    const d = new Date(t + 8 * 3600 * 1000);
    const p = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + '/' + p(d.getUTCMonth() + 1) + '/' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }

  /* ---------- 登入 token 與 RPC ---------- */
  function resolveToken() {
    try {
      const s = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
      const t = (s && (s.supabaseToken || s.token)) || '';
      if (t) return String(t);
    } catch (e) { /* ignore */ }
    try {
      if (window.opener && window.opener.skyfunAuth && window.opener.skyfunAuth.getToken) {
        const t = window.opener.skyfunAuth.getToken();
        if (t) return String(t);
      }
    } catch (e) { /* ignore */ }
    return '';
  }

  /* 本頁沒有完整的 toolbox-auth.js（它會改首頁登入畫面），只補 getToken／rpc 兩個方法 */
  if (!window.skyfunAuth || typeof window.skyfunAuth.rpc !== 'function') {
    let client = null;
    window.skyfunAuth = Object.assign({}, window.skyfunAuth || {}, {
      getToken: resolveToken,
      rpc: async function (name, args) {
        if (!client) {
          const c = window.SKYFUN_SUPABASE || {};
          if (!window.supabase || !window.supabase.createClient) throw new Error('Supabase SDK 未載入');
          /* T-207：全站共用單一 client；舊版 supabase-config.js 沒有 getSkyfunSupabase 時 fallback */
          client = (typeof window.getSkyfunSupabase === 'function' ? window.getSkyfunSupabase() : null) ||
            window.supabase.createClient(String(c.url || '').trim(), String(c.anonKey || c.anon_key || '').trim()); /* T-207 fallback */
        }
        const r = await client.rpc(name, args);
        if (r.error) {
          const err = new Error(r.error.message || 'Supabase 錯誤');
          err.code = r.error.code || '';
          throw err;
        }
        return r.data;
      }
    });
  }

  function token() {
    try {
      const a = window.skyfunAuth;
      const t = a && typeof a.getToken === 'function' ? a.getToken() : '';
      return t ? String(t) : resolveToken();
    } catch (e) {
      return resolveToken();
    }
  }

  function isMissingRpc(err) {
    const s = String((err && (err.code || '')) + ' ' + (err && (err.message || '')));
    return /PGRST202|Could not find the function|does not exist/i.test(s);
  }

  /* ---------- 畫面 ---------- */
  const state = { items: [], staff: [], revealed: {}, editing: '', mode: 'staff', busy: false };
  let gateTimer = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function setMsg(id, text, isError) {
    const m = $(id);
    if (!m) return;
    m.textContent = text || '';
    m.hidden = !text;
    m.classList.toggle('is-error', !!isError);
  }

  function showGate(kind, text) {
    const panel = $('gate-panel');
    const main = $('main-panel');
    if (main) main.hidden = true;
    if (!panel) return;
    panel.hidden = false;
    panel.setAttribute('data-gate', kind);
    const title = $('gate-title');
    const msg = $('gate-msg');
    const home = $('gate-home');
    if (kind === 'login' || kind === 'forbidden') {
      title.textContent = kind === 'login' ? '請先登入工具箱' : ERROR_TEXT.forbidden;
      msg.textContent = '約 3 秒後自動回到工具箱…';
      if (home) home.hidden = false;
      if (!gateTimer && !window.SNS_NO_REDIRECT) {
        gateTimer = setTimeout(function () { try { window.location.replace(GATE_HOME); } catch (e) { /* ignore */ } }, GATE_REDIRECT_MS);
      }
      return;
    }
    title.textContent = kind === 'not-ready' ? '此功能尚未啟用（資料庫待更新）' : '後台載入失敗';
    msg.textContent = text || '請稍後再試';
    if (home) home.hidden = false;
  }
  function showMain() {
    const panel = $('gate-panel');
    if (panel) panel.hidden = true;
    const main = $('main-panel');
    if (main) main.hidden = false;
  }

  /** 呼叫 RPC：每次重新取 token；login／forbidden 顯示閘門並丟出帶 code 的錯誤 */
  async function api(name, args) {
    const t = token();
    if (!t) {
      showGate('login');
      const e0 = new Error(ERROR_TEXT.login); e0.code = 'login'; throw e0;
    }
    let data;
    try {
      data = await window.skyfunAuth.rpc(name, Object.assign({ p_token: t }, args || {}));
    } catch (err) {
      if (isMissingRpc(err)) { const e1 = new Error('此功能尚未啟用（資料庫待更新）'); e1.code = 'not-ready'; throw e1; }
      throw err;
    }
    const code = data && data.ok === false ? String(data.code || data.error || '') : '';
    if (code === 'login' || code === 'forbidden') {
      showGate(code);
      const e2 = new Error(ERROR_TEXT[code]); e2.code = code; throw e2;
    }
    if (!data || data.ok !== true) {
      const e3 = new Error(ERROR_TEXT[code] || (data && data.error) || '操作失敗'); e3.code = code || 'error'; throw e3;
    }
    return data;
  }

  function renderList() {
    const body = $('sns-tbody');
    if (!body) return;
    body.textContent = '';
    const empty = $('sns-empty');
    if (empty) empty.hidden = state.items.length > 0;
    state.items.forEach(function (it) {
      const county = String(it.county || '');
      const tr = el('tr', it.active ? '' : 'is-off');
      tr.setAttribute('data-county', county);
      tr.appendChild(el('td', 'sns-county', county));
      tr.appendChild(el('td', 'sns-name', it.admin_name || ''));

      const tdLine = el('td', 'sns-line');
      const shown = !!state.revealed[county];
      const code = el('code', 'sns-line-v', it.line_user_id ? (shown ? it.line_user_id : maskLine(it.line_user_id)) : '未設定');
      tdLine.appendChild(code);
      if (it.line_user_id) {
        const b = el('button', 'btn btn-ghost btn-xs sns-reveal', shown ? '隱藏' : '顯示');
        b.type = 'button';
        b.addEventListener('click', function () { state.revealed[county] = !state.revealed[county]; renderList(); });
        tdLine.appendChild(b);
      }
      tr.appendChild(tdLine);

      const tdAct = el('td', 'sns-active');
      const tg = el('button', 'btn btn-xs sns-toggle ' + (it.active ? 'is-on' : 'is-off'), it.active ? '啟用中' : '已停用');
      tg.type = 'button';
      tg.setAttribute('aria-pressed', it.active ? 'true' : 'false');
      tg.title = it.active ? '點一下停用' : '點一下啟用';
      tg.addEventListener('click', function () { toggleActive(county, !it.active); });
      tdAct.appendChild(tg);
      tr.appendChild(tdAct);

      const tdUp = el('td', 'sns-updated');
      tdUp.appendChild(el('div', '', fmtTaipei(it.updated_at)));
      tdUp.appendChild(el('div', 'muted', it.updated_by || '—'));
      tr.appendChild(tdUp);

      const tdOps = el('td', 'sns-ops');
      const eb = el('button', 'btn btn-ghost btn-xs sns-edit', '編輯');
      eb.type = 'button';
      eb.addEventListener('click', function () { startEdit(it); });
      const db = el('button', 'btn btn-danger btn-xs sns-delete', '刪除');
      db.type = 'button';
      db.addEventListener('click', function () { removeRow(county); });
      tdOps.appendChild(eb);
      tdOps.appendChild(db);
      tr.appendChild(tdOps);
      body.appendChild(tr);
    });
  }

  function renderStaff() {
    const sel = $('sns-staff');
    if (!sel) return;
    sel.textContent = '';
    const o0 = el('option', '', state.staff.length ? '請選擇行政人員' : '（沒有可選的行政人員，請改用手動輸入）');
    o0.value = '';
    sel.appendChild(o0);
    state.staff.forEach(function (s, i) {
      const label = (s.name || '') + (s.job_title ? '（' + s.job_title + '）' : '') + (s.line_user_id ? '' : '・未綁 LINE');
      const o = el('option', '', label);
      o.value = String(i);
      sel.appendChild(o);
    });
  }

  function renderDatalist() {
    const dl = $('sns-county-list');
    if (!dl || dl.children.length) return;
    COUNTIES.forEach(function (c) { const o = document.createElement('option'); o.value = c; dl.appendChild(o); });
  }

  function setMode(mode) {
    state.mode = mode === 'manual' ? 'manual' : 'staff';
    const staffRow = $('sns-staff-row');
    if (staffRow) staffRow.hidden = state.mode !== 'staff';
    const name = $('sns-name');
    const line = $('sns-line');
    /* 選單模式下姓名／LINE 由選單帶入（唯讀）；手動模式可輸入 */
    if (name) name.readOnly = state.mode === 'staff';
    if (line) line.readOnly = state.mode === 'staff';
    const m = $('sns-mode-manual');
    if (m) m.checked = state.mode === 'manual';
    const s = $('sns-mode-staff');
    if (s) s.checked = state.mode === 'staff';
  }

  function pickStaff(idx) {
    const s = state.staff[Number(idx)];
    $('sns-name').value = s ? String(s.name || '') : '';
    $('sns-line').value = s ? String(s.line_user_id || '') : '';
  }

  function resetForm() {
    state.editing = '';
    $('sns-county').value = '';
    $('sns-county').readOnly = false;
    $('sns-name').value = '';
    $('sns-line').value = '';
    $('sns-active-cb').checked = true;
    const sel = $('sns-staff');
    if (sel) sel.value = '';
    $('sns-form-title').textContent = '新增通知對象';
    setMode('staff');
    setMsg('sns-form-msg', '', false);
  }

  function startEdit(it) {
    state.editing = String(it.county || '');
    $('sns-county').value = state.editing;
    $('sns-county').readOnly = true;
    $('sns-name').value = String(it.admin_name || '');
    $('sns-line').value = String(it.line_user_id || '');
    $('sns-active-cb').checked = !!it.active;
    $('sns-form-title').textContent = '編輯：' + state.editing;
    /* 若姓名與 LINE 都和選單中某人相同就用選單模式，否則切手動 */
    const idx = state.staff.findIndex(function (s) { return s.name === it.admin_name && (s.line_user_id || '') === (it.line_user_id || ''); });
    setMode(idx >= 0 ? 'staff' : 'manual');
    const sel = $('sns-staff');
    if (sel) sel.value = idx >= 0 ? String(idx) : '';
    setMsg('sns-form-msg', '', false);
    const f = $('sns-form');
    if (f && f.scrollIntoView) { try { f.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ } }
  }

  /** 讀表單並驗證 → { ok, payload } 或 { ok:false, error } */
  function readForm() {
    const county = normCounty($('sns-county').value);
    const name = String($('sns-name').value || '').trim();
    const line = String($('sns-line').value || '').trim();
    if (!validCounty(county)) return { ok: false, error: ERROR_TEXT.invalid_county };
    if (!name || name.length > 40) return { ok: false, error: state.mode === 'staff' && !name ? '請選擇行政人員，或改用手動輸入' : ERROR_TEXT.invalid_admin_name };
    if (line && !validLine(line)) return { ok: false, error: ERROR_TEXT.invalid_line_user_id };
    return {
      ok: true,
      payload: { p_county: county, p_admin_name: name, p_line_user_id: line || null, p_active: !!$('sns-active-cb').checked }
    };
  }

  async function save(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (state.busy) return null;
    const r = readForm();
    if (!r.ok) { setMsg('sns-form-msg', r.error, true); return null; }
    state.busy = true;
    setMsg('sns-form-msg', '儲存中…', false);
    try {
      await api('subsidy_notify_targets_upsert', r.payload);
      resetForm();
      setMsg('sns-form-msg', '已儲存：' + r.payload.p_county, false);
      await loadList();
      return r.payload;
    } catch (e) {
      if (e && (e.code === 'login' || e.code === 'forbidden')) return null;
      setMsg('sns-form-msg', e && e.message ? e.message : String(e), true);
      return null;
    } finally {
      state.busy = false;
    }
  }

  async function toggleActive(county, active) {
    try {
      await api('subsidy_notify_targets_set_active', { p_county: county, p_active: !!active });
      await loadList();
    } catch (e) {
      if (e && (e.code === 'login' || e.code === 'forbidden')) return;
      setMsg('sns-list-msg', e && e.message ? e.message : String(e), true);
    }
  }

  async function removeRow(county) {
    if (!window.confirm('確定刪除「' + county + '」的 LINE 通知對象？此動作無法復原。')) return false;
    try {
      await api('subsidy_notify_targets_delete', { p_county: county });
      if (state.editing === county) resetForm();
      await loadList();
      return true;
    } catch (e) {
      if (e && (e.code === 'login' || e.code === 'forbidden')) return false;
      setMsg('sns-list-msg', e && e.message ? e.message : String(e), true);
      return false;
    }
  }

  async function loadList() {
    const data = await api('subsidy_notify_targets_list', {});
    state.items = Array.isArray(data.items) ? data.items : [];
    setMsg('sns-list-msg', '', false);
    renderList();
  }

  async function loadStaff() {
    try {
      const data = await api('subsidy_notify_admin_staff', {});
      state.staff = Array.isArray(data.items) ? data.items : [];
    } catch (e) {
      if (e && (e.code === 'login' || e.code === 'forbidden')) throw e;
      state.staff = [];
      setMsg('sns-form-msg', '行政人員名單載入失敗，可改用手動輸入：' + (e && e.message ? e.message : String(e)), true);
    }
    renderStaff();
  }

  let bound = false;
  function bind() {
    if (bound) return;
    bound = true;
    $('sns-form').addEventListener('submit', save);
    $('sns-cancel').addEventListener('click', function () { resetForm(); });
    $('sns-refresh').addEventListener('click', function () { loadList().catch(function (e) { if (!e || (e.code !== 'login' && e.code !== 'forbidden')) setMsg('sns-list-msg', e.message || String(e), true); }); });
    $('sns-staff').addEventListener('change', function (e) { pickStaff(e.target.value); });
    $('sns-mode-staff').addEventListener('change', function () { setMode('staff'); pickStaff($('sns-staff').value); });
    $('sns-mode-manual').addEventListener('change', function () { setMode('manual'); });
  }

  async function boot() {
    renderDatalist();
    bind();
    resetForm();
    if (!token()) { showGate('login'); return false; }
    try {
      await loadList();
      showMain();
      await loadStaff();
      return true;
    } catch (e) {
      if (e && (e.code === 'login' || e.code === 'forbidden')) return false;
      showGate(e && e.code === 'not-ready' ? 'not-ready' : 'error', e && e.message ? e.message : String(e));
      return false;
    }
  }

  window.SubsidyNotifySettings = {
    boot: boot,
    save: save,
    toggleActive: toggleActive,
    removeRow: removeRow,
    startEdit: startEdit,
    pickStaff: pickStaff,
    setMode: setMode,
    readForm: readForm,
    maskLine: maskLine,
    validLine: validLine,
    validCounty: validCounty,
    normCounty: normCounty,
    fmtTaipei: fmtTaipei,
    COUNTIES: COUNTIES,
    _state: state
  };

  if (!window.SNS_NO_AUTOBOOT) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { boot(); });
    else boot();
  }
})();
