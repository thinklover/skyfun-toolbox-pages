// T-242：行政績效中心後台只有刪除才需要修改密碼（node --test）
// 在 node:vm 內模擬 window（location.pathname、sessionStorage、最小 document），載入 js/admin-edit-secret.js。
// 本檔只用假的測試密碼字串，不連網、不連資料庫。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(path.join(here, '..', 'js', 'admin-edit-secret.js'), 'utf8');

const ADMIN_PW = 'fake-admin-pw-for-test';
const EDIT_PW = 'fake-edit-pw-for-test';
const BASE = 'https://example.test';
const POINTS_PATH = '/admin/admin-points-dashboard.html';

const DELETE_RPCS = [
  'admin_points_admin_delete_manual',
  'admin_points_admin_delete_check',
  'admin_points_admin_delete_incident',
  'admin_points_opinion_admin_delete',
  'admin_points_admin_plan_delete',
  'admin_points_admin_delete_staff',
  'admin_points_guild_monthly_delete',
  'admin_lvr_audit_admin_delete'
];
const VIEW_RPCS = ['line_admin_bindings'];
const NORMAL_RPCS = [
  'admin_points_admin_add_manual', 'admin_points_admin_add_check', 'admin_points_admin_add_incident',
  'admin_points_admin_save_staff', 'admin_kpi_annual_save', 'admin_org_admin_save',
  'admin_points_opinion_admin_update', 'admin_points_opinion_set_points',
  'admin_points_guild_monthly_save', 'admin_lvr_audit_admin_update',
  'object_cancel_admin_update',
  'sim_admin_save_template', 'sim_obj_admin_save_case'
];

// ---------- 最小 DOM ----------
function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    attrs: {},
    children: [],
    parentNode: null,
    style: {},
    listeners: {},
    textContent: '',
    value: '',
    id: '',
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter((f) => f !== fn); },
    dispatch(t, ev = {}) { (this.listeners[t] || []).forEach((f) => f(Object.assign({ preventDefault() {} }, ev))); },
    focus() {}
  };
  return el;
}
function walk(el, fn) { fn(el); el.children.forEach((c) => walk(c, fn)); }

/**
 * 建立一個獨立的 window，載入 admin-edit-secret.js。
 * db(name, args) 回傳資料庫回應物件；onDialog(dialogApi) 決定使用者在輸入框的動作。
 */
function setup({ pathname, db, onDialog }) {
  const body = makeEl('body');
  const docListeners = {};
  const dialogs = [];
  const document = {
    body,
    documentElement: body,
    activeElement: null,
    createElement: makeEl,
    addEventListener(t, fn) { (docListeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) { docListeners[t] = (docListeners[t] || []).filter((f) => f !== fn); }
  };
  const origAppend = body.appendChild.bind(body);
  body.appendChild = (c) => {
    origAppend(c);
    if (c.getAttribute && c.getAttribute('role') === 'dialog') {
      let title = '', input = null, form = null, cancel = null;
      walk(c, (e) => {
        if (e.tagName === 'H2') title = e.textContent;
        if (e.tagName === 'INPUT') input = e;
        if (e.tagName === 'FORM') form = e;
        if (e.tagName === 'BUTTON' && e.textContent === '取消') cancel = e;
      });
      const api = {
        title,
        cancel() { cancel.dispatch('click'); },
        submit(v) { input.value = v; form.dispatch('submit'); }
      };
      dialogs.push(api);
      setTimeout(() => (onDialog ? onDialog(api) : api.cancel()), 0);
    }
    return c;
  };

  const store = new Map();
  const calls = [];
  const fetchImpl = async (url, init) => {
    const name = /\/rest\/v1\/rpc\/([^/?]+)/.exec(String(url))?.[1] || '';
    const args = JSON.parse(init.body);
    calls.push({ name, args });
    return new Response(JSON.stringify(db(name, args)), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    });
  };

  const sandbox = {
    console, setTimeout, clearTimeout, URL, Response, Request, JSON, Promise, Object,
    document,
    fetch: fetchImpl,
    sessionStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    location: { pathname, href: BASE + pathname }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'admin-edit-secret.js' });

  const call = async (name, extra = {}) => {
    const res = await sandbox.fetch(`${BASE}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ p_secret: ADMIN_PW }, extra))
    });
    return res.json();
  };
  const dialogInDom = () => {
    let found = false;
    walk(body, (e) => {
      if (e.getAttribute && e.getAttribute('role') === 'dialog') found = true;
      if (e.tagName === 'H2' && e.textContent === '需要修改密碼') found = true;
    });
    return found;
  };
  return { win: sandbox, call, calls, dialogs, dialogInDom, store };
}

// ---------- 模擬資料庫 ----------
const BAD = { ok: false, error: '後台密碼錯誤' };
function isDeleteCall(name, args) {
  return DELETE_RPCS.includes(name) || (name === 'sim_obj_admin_set_case' && args.p_delete === true);
}
/** 目前線上：上列所有 RPC 都用 toolbox_check_admin_edit（只接受修改密碼） */
function dbLive(name, args) {
  if (args.p_secret !== EDIT_PW) return BAD;
  return { ok: true, rpc: name };
}
/** SQL 已套用：刪除仍需修改密碼；查看／一般修改後台密碼或修改密碼皆可 */
function dbApplied(name, args) {
  const okSecrets = isDeleteCall(name, args) ? [EDIT_PW] : [ADMIN_PW, EDIT_PW];
  if (!okSecrets.includes(args.p_secret)) return BAD;
  return { ok: true, rpc: name };
}

// ================= 行政績效中心後台 =================
for (const [label, db] of [['線上現況', dbLive], ['SQL 已套用', dbApplied]]) {
  for (const name of [...VIEW_RPCS, ...NORMAL_RPCS]) {
    test(`[行政績效中心後台／${label}] ${name} 不攔截：只送一次、用原後台密碼、不跳框`, async () => {
      const t = setup({ pathname: POINTS_PATH, db });
      const out = await t.call(name, { p_x: 1 });
      assert.equal(t.calls.length, 1);
      assert.equal(t.calls[0].name, name);
      assert.equal(t.calls[0].args.p_secret, ADMIN_PW);
      assert.equal(t.calls[0].args.p_x, 1);
      assert.equal(t.dialogs.length, 0);
      assert.equal(t.dialogInDom(), false);
      if (db === dbApplied) assert.equal(out.ok, true);
      else assert.deepEqual(out, BAD); // 線上尚未套用 SQL：資料庫回錯誤，但前端不跳框
    });
  }
}

test('[行政績效中心後台] sim_obj_admin_set_case p_delete:false 不攔截', async () => {
  for (const db of [dbLive, dbApplied]) {
    const t = setup({ pathname: POINTS_PATH, db });
    const out = await t.call('sim_obj_admin_set_case', { p_case_id: 1, p_enabled: false, p_delete: false });
    assert.equal(t.calls.length, 1);
    assert.equal(t.calls[0].args.p_secret, ADMIN_PW);
    assert.equal(t.dialogs.length, 0);
    assert.equal(t.dialogInDom(), false);
    if (db === dbApplied) assert.equal(out.ok, true);
  }
});

test('[行政績效中心後台] sim_obj_admin_set_case 未帶 p_delete／p_delete 非 true 也不攔截', async () => {
  for (const extra of [{ p_enabled: true }, { p_delete: 'true' }, { p_delete: 1 }, { p_delete: null }]) {
    const t = setup({ pathname: POINTS_PATH, db: dbApplied });
    const out = await t.call('sim_obj_admin_set_case', Object.assign({ p_case_id: 1 }, extra));
    assert.equal(t.calls.length, 1);
    assert.equal(t.dialogs.length, 0);
    assert.equal(out.ok, true);
  }
});

test('[行政績效中心後台] sim_obj_admin_set_case p_delete:true 會攔截（取消→需要修改密碼，不再送出）', async () => {
  for (const db of [dbLive, dbApplied]) {
    const t = setup({ pathname: POINTS_PATH, db });
    const out = await t.call('sim_obj_admin_set_case', { p_case_id: 1, p_enabled: false, p_delete: true });
    assert.equal(t.dialogs.length, 1);
    assert.equal(t.dialogs[0].title, '需要修改密碼');
    assert.deepEqual(out, { ok: false, error: '需要修改密碼' });
    assert.equal(t.calls.length, 1); // 只有先用原密碼試送的那一次
    assert.equal(t.calls[0].args.p_secret, ADMIN_PW);
    assert.equal(t.dialogInDom(), false); // 取消後框已移除
  }
});

test('[行政績效中心後台] sim_obj_admin_set_case p_delete:true 輸入修改密碼後成功', async () => {
  const t = setup({ pathname: POINTS_PATH, db: dbApplied, onDialog: (d) => d.submit(EDIT_PW) });
  const out = await t.call('sim_obj_admin_set_case', { p_case_id: 1, p_enabled: false, p_delete: true });
  assert.equal(out.ok, true);
  assert.equal(t.calls.length, 2);
  assert.equal(t.calls[1].args.p_secret, EDIT_PW);
  assert.equal(t.calls[1].args.p_delete, true);
});

for (const name of DELETE_RPCS) {
  test(`[行政績效中心後台] 刪除 ${name}：資料庫拒絕原密碼時跳修改密碼框，取消不再送出`, async () => {
    for (const db of [dbLive, dbApplied]) {
      const t = setup({ pathname: POINTS_PATH, db });
      const out = await t.call(name, { p_id: 9 });
      assert.equal(t.dialogs.length, 1);
      assert.equal(t.dialogs[0].title, '需要修改密碼');
      assert.deepEqual(out, { ok: false, error: '需要修改密碼' });
      assert.equal(t.calls.length, 1);
      assert.equal(t.calls[0].args.p_secret, ADMIN_PW);
    }
  });
}

test('[行政績效中心後台] 刪除輸入修改密碼後成功，且 12/11 快取邏輯不變（第二次直接用修改密碼、不先試原密碼）', async () => {
  const t = setup({ pathname: POINTS_PATH, db: dbApplied, onDialog: (d) => d.submit(EDIT_PW) });
  const a = await t.call('admin_points_admin_delete_manual', { p_id: 1 });
  assert.equal(a.ok, true);
  assert.deepEqual(t.calls.map((c) => c.args.p_secret), [ADMIN_PW, EDIT_PW]);
  const b = await t.call('admin_points_admin_delete_check', { p_id: 2 });
  assert.equal(b.ok, true);
  assert.deepEqual(t.calls.map((c) => c.args.p_secret), [ADMIN_PW, EDIT_PW, EDIT_PW]);
  assert.equal(t.dialogs.length, 1);
  // 已存修改密碼時，一般修改仍用頁面原本的後台密碼（不攔截、不改 p_secret）
  const c = await t.call('admin_points_admin_add_manual', { p_id: 3 });
  assert.equal(c.ok, true);
  assert.equal(t.calls.at(-1).args.p_secret, ADMIN_PW);
});

test('[行政績效中心後台] 路徑判斷：大小寫、無副檔名都算；相似路徑不算', () => {
  const yes = ['/admin/admin-points-dashboard.html', '/ADMIN/Admin-Points-Dashboard.HTML',
    '/admin/admin-points-dashboard', '/preview/admin/admin-points-dashboard.html'];
  const no = ['/admin/object-cancel-dashboard.html', '/admin/accounts-overview.html',
    '/admin/admin-points-dashboard.html.bak', '/admin/xadmin-points-dashboard.html', '/admin-points-dashboard.html', '/'];
  for (const p of yes) assert.equal(setup({ pathname: p, db: dbLive }).win.SkyfunAdminEdit.isPointsDashboard(), true, p);
  for (const p of no) assert.equal(setup({ pathname: p, db: dbLive }).win.SkyfunAdminEdit.isPointsDashboard(), false, p);
});

test('無副檔名路徑 /admin/admin-points-dashboard 也不攔截 line_admin_bindings', async () => {
  const t = setup({ pathname: '/admin/admin-points-dashboard', db: dbLive });
  await t.call('line_admin_bindings');
  assert.equal(t.calls.length, 1);
  assert.equal(t.dialogs.length, 0);
});

test('既有匯出 clear / isWriteRpc / writeRpcs 不變，WRITE_RPCS 內容不變', () => {
  const t = setup({ pathname: POINTS_PATH, db: dbLive });
  const api = t.win.SkyfunAdminEdit;
  assert.equal(typeof api.clear, 'function');
  assert.equal(api.writeRpcs.length, 56);
  for (const n of [...DELETE_RPCS, ...VIEW_RPCS, ...NORMAL_RPCS, 'sim_obj_admin_set_case',
    'fin_report_admin_delete', 'toolbox_admin_accounts_overview']) {
    assert.equal(api.isWriteRpc(n), true, n);
    assert.ok(api.writeRpcs.includes(n), n);
  }
  assert.equal(api.isWriteRpc('fin_report_admin_reject'), false);
  assert.equal(api.isWriteRpc('toolbox_feedback_admin_update'), false);
  t.store.set('skyfun_admin_edit_secret_v1', 'x');
  api.clear();
  assert.equal(t.store.has('skyfun_admin_edit_secret_v1'), false);
});

test('isRelaxedCall 匯出：刪除 false、一般 true、set_case 依 p_delete', () => {
  const api = setup({ pathname: POINTS_PATH, db: dbLive }).win.SkyfunAdminEdit;
  for (const n of DELETE_RPCS) assert.equal(api.isRelaxedCall(n, {}), false, n);
  for (const n of [...VIEW_RPCS, ...NORMAL_RPCS]) assert.equal(api.isRelaxedCall(n, {}), true, n);
  assert.equal(api.isRelaxedCall('sim_obj_admin_set_case', { p_delete: false }), true);
  assert.equal(api.isRelaxedCall('sim_obj_admin_set_case', { p_delete: true }), false);
  assert.equal(api.isRelaxedCall('fin_report_admin_delete', {}), false);
  assert.equal(api.isRelaxedCall('toolbox_admin_accounts_overview', {}), false);
  const other = setup({ pathname: '/admin/object-cancel-dashboard.html', db: dbLive }).win.SkyfunAdminEdit;
  assert.equal(other.isRelaxedCall('line_admin_bindings', {}), false);
});

test('[行政績效中心後台] 其他後台的 RPC（fin_report_admin_delete、toolbox_admin_accounts_overview）仍攔截', async () => {
  for (const name of ['fin_report_admin_delete', 'toolbox_admin_accounts_overview']) {
    const t = setup({ pathname: POINTS_PATH, db: dbLive });
    const out = await t.call(name, { p_id: 1 });
    assert.equal(t.dialogs.length, 1, name);
    assert.deepEqual(out, { ok: false, error: '需要修改密碼' });
  }
});

// ================= 其他頁面：行為不變 =================
for (const pathname of ['/admin/object-cancel-dashboard.html', '/admin/accounts-overview.html']) {
  for (const name of ['line_admin_bindings', 'object_cancel_admin_update', 'toolbox_admin_accounts_overview',
    'sim_obj_admin_set_case', 'admin_points_admin_add_manual']) {
    test(`[其他頁面 ${pathname}] ${name} 照舊攔截（資料庫拒絕原密碼時跳框）`, async () => {
      const t = setup({ pathname, db: dbLive });
      const out = await t.call(name, { p_delete: false });
      assert.equal(t.dialogs.length, 1);
      assert.equal(t.dialogs[0].title, '需要修改密碼');
      assert.deepEqual(out, { ok: false, error: '需要修改密碼' });
      assert.equal(t.calls.length, 1);
    });
  }
  test(`[其他頁面 ${pathname}] 先用原密碼試送成功就不跳框（SQL 套用後的跨頁效果）`, async () => {
    const t = setup({ pathname, db: dbApplied });
    const out = await t.call('line_admin_bindings');
    assert.equal(out.ok, true);
    assert.equal(t.calls.length, 1);
    assert.equal(t.dialogs.length, 0);
  });
  test(`[其他頁面 ${pathname}] 輸入修改密碼後重送`, async () => {
    const t = setup({ pathname, db: dbLive, onDialog: (d) => d.submit(EDIT_PW) });
    const out = await t.call('object_cancel_admin_update', { p_id: 1 });
    assert.equal(out.ok, true);
    assert.deepEqual(t.calls.map((c) => c.args.p_secret), [ADMIN_PW, EDIT_PW]);
  });
}

test('非 POST、無 p_secret、非清單 RPC 一律直接送出', async () => {
  const t = setup({ pathname: '/admin/accounts-overview.html', db: dbLive });
  await t.win.fetch(`${BASE}/rest/v1/rpc/line_admin_bindings`, { method: 'POST', body: JSON.stringify({ a: 1 }) });
  await t.win.fetch(`${BASE}/rest/v1/rpc/some_other_rpc`, { method: 'POST', body: JSON.stringify({ p_secret: ADMIN_PW }) });
  assert.equal(t.calls.length, 2);
  assert.equal(t.dialogs.length, 0);
});
