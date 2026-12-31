/* 2026-12-18 處長 為倢：業務主管專區（#biz-admin-org）進得來的人都可以改「代理人」與「辦公室地點」
 * NODE_PATH=... JSDOM_PATH=.../jsdom node --test test/biz-org-edit-proxy-office.test.mjs   （ORG_WT 可指定工作目錄） */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WT = process.env.ORG_WT || path.join(here, '..');
const require = createRequire(import.meta.url);
const { JSDOM } = require(process.env.JSDOM_PATH || 'jsdom');
const ORG_JS = fs.readFileSync(path.join(WT, 'js/admin-org.js'), 'utf8');
const HTML = fs.readFileSync(path.join(WT, 'index.html'), 'utf8');
const BIZ_RPC = 'admin_org_biz_save_proxy_office';

const baseData = () => ({
  title: '行政管理部｜測試',
  lead: [{ role: '協理', name: '甲' }],
  groups: [{ name: '北區', lead: '乙', extraG: 'G', people: [
    { status: '在職', name: '王小明', dept: '桃園', joined: '115年10月01日', office: '桃一處', deputy: '李', officeLocation: '桃園辦公室' },
    { status: '在職', name: '陳大華', dept: '新北', joined: '114年05月', office: '新一處', deputy: '', extraKeep: 'K' },
    { status: '待補', name: '', dept: '台北', joined: '', office: '北一處', deputy: '', officeLocation: '' },
    { status: '在職', name: '工讀甲', dept: '新北', joined: '114年06月', office: '工讀生', deputy: '' }
  ] }],
  note: 'n'
});

/** o.canEdit：admin_org_get 回傳的 canEdit；o.biz：canEnterBizSupervisor()；o.bizReply：新 RPC 的回應或要丟的錯誤 */
function makeDom(o) {
  const opts = o || {};
  const dom = new JSDOM('<!doctype html><section class="adz-org" id="admin-org"></section><div id="page-biz-supervisor"><section class="adz-org" id="biz-admin-org" data-org-hide-doc></section></div>', { runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  const auth = {
    getToken: () => 'tok-test',
    rpc: async (name, args) => {
      calls.push([name, JSON.parse(JSON.stringify(args))]);
      if (name === 'admin_org_get') return { ok: true, data: baseData(), updatedAt: '2026-12-18T00:00:00Z', canEdit: !!opts.canEdit };
      if (name === 'admin_org_user_save') return { ok: true, updatedAt: '2026-12-18T01:00:00Z' };
      if (name === BIZ_RPC) {
        if (opts.bizReply instanceof Error) throw opts.bizReply;
        return opts.bizReply || { ok: true, updatedAt: '2026-12-18T02:00:00Z' };
      }
      return null;
    }
  };
  if (opts.biz !== undefined) auth.canEnterBizSupervisor = () => opts.biz;
  w.skyfunAuth = auth;
  w.confirm = () => true;
  w.eval(ORG_JS);
  return { w, calls, adm: w.document.getElementById('admin-org'), biz: w.document.getElementById('biz-admin-org') };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 30));
const rowsOf = (root) => Array.from(root.querySelectorAll('tr[data-org-row]'));
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
/* 以「姓名」欄找列（代理人欄也可能出現同名）；待補列沒有姓名，改用營業處欄 */
const rowBy = (root, text) => Array.from(root.querySelectorAll('tbody > tr')).find((r) => {
  /* T-268：欄位為 狀態、姓名／職稱、職稱、部別、到職日、營業處、主管、代理人、辦公室地點（9 欄） */
  if (r.classList.contains('ado2-edit') || !r.cells || r.cells.length < 9) return false;
  return r.cells[1].textContent.trim() === text || (!r.cells[1].textContent.trim() && r.cells[5].textContent.trim() === text);
});
const inputsOf = (form) => Array.from(form.querySelectorAll('input, select, textarea')).map((el) => el.dataset.f);

test('業務主管專區一般成員：只能改代理人／辦公室地點，走新 RPC，只改該列兩欄，兩邊同步', async () => {
  const { w, calls, adm, biz } = makeDom({ canEdit: false, biz: true });
  await wait();
  assert.equal(rowsOf(biz).length, 4, '每列都可點');
  assert.match(biz.querySelector('.ado2-edit-tip').textContent, /你可以修改代理人與辦公室地點：點人員那一列就能改/);
  assert.doesNotMatch(biz.textContent, /離職會記離職日/);
  assert.equal(biz.querySelector('[data-org-act="add"]'), null, '沒有＋ 新增待補');

  click(w, rowBy(biz, '陳大華'));
  const form = biz.querySelector('[data-org-form]');
  assert.ok(form);
  assert.equal(adm.querySelector('[data-org-form]'), null);
  assert.deepEqual(inputsOf(form), ['deputy', 'officeLocation'], '只有兩欄可輸入');
  assert.equal(form.querySelector('select'), null, '沒有狀態下拉');
  assert.equal(form.querySelector('[data-org-act="delete"]'), null);
  assert.doesNotMatch(form.textContent, /離職/);
  for (const t of ['在職', '陳大華', '新北', '114年05月', '新一處']) assert.match(form.textContent, new RegExp(t), '唯讀顯示 ' + t);

  form.querySelector('[data-f="deputy"]').value = ' 王小明 ';
  form.querySelector('[data-f="officeLocation"]').value = '新北板橋辦公室';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait();
  assert.equal(calls.filter((c) => c[0] === 'admin_org_user_save').length, 0, '不能走舊 RPC');
  const saves = calls.filter((c) => c[0] === BIZ_RPC);
  assert.equal(saves.length, 1);
  const args = saves[0][1];
  assert.deepEqual(Object.keys(args).sort(), ['p_data', 'p_token', 'p_updated_at'], '不帶 p_leave');
  assert.equal(args.p_token, 'tok-test');
  assert.equal(args.p_updated_at, '2026-12-18T00:00:00Z');
  const want = baseData();
  want.groups[0].people[1].deputy = '王小明';
  want.groups[0].people[1].officeLocation = '新北板橋辦公室';
  assert.deepEqual(args.p_data, want, '只有該列 deputy／officeLocation 改變，其餘（含 extraKeep、extraG）完全不動');

  for (const root of [adm, biz]) {
    const tr = rowBy(root, '陳大華');
    assert.match(tr.textContent, /新北板橋辦公室/, root.id);
    assert.match(tr.textContent, /王小明/, root.id);
    assert.equal(root.querySelector('[data-org-form]'), null);
  }

  /* 第二次存檔要帶新版本時間 */
  click(w, rowBy(biz, '王小明'));
  biz.querySelector('[data-f="officeLocation"]').value = '桃園二館';
  click(w, biz.querySelector('[data-org-act="save"]'));
  await wait();
  const s2 = calls.filter((c) => c[0] === BIZ_RPC);
  assert.equal(s2.length, 2);
  assert.equal(s2[1][1].p_updated_at, '2026-12-18T02:00:00Z');
  assert.equal(s2[1][1].p_data.groups[0].people[1].officeLocation, '新北板橋辦公室', '不能把上一次的修改蓋回去');
});

test('業務主管專區一般成員：行政專區 #admin-org 仍唯讀', async () => {
  const { w, adm } = makeDom({ canEdit: false, biz: true });
  await wait();
  assert.equal(rowsOf(adm).length, 0);
  assert.equal(adm.querySelector('.ado2-edit-tip'), null);
  assert.equal(adm.querySelector('[data-org-act="add"]'), null);
  click(w, rowBy(adm, '陳大華'));
  assert.equal(w.document.querySelector('[data-org-form]'), null);
});

test('原編輯者（canEdit=true）：兩邊全欄可改，仍呼叫 admin_org_user_save', async () => {
  const { w, calls, adm, biz } = makeDom({ canEdit: true, biz: true });
  await wait();
  for (const root of [adm, biz]) {
    assert.equal(rowsOf(root).length, 4, root.id);
    assert.ok(root.querySelector('[data-org-act="add"]'), root.id + ' 有新增待補');
    assert.match(root.querySelector('.ado2-edit-tip').textContent, /你可以修改組織圖/);
    click(w, rowBy(root, '陳大華'));
    const form = root.querySelector('[data-org-form]');
    assert.deepEqual(inputsOf(form), ['status', 'name', 'dept', 'joinedDate', 'office', 'deputy', 'officeLocation'], root.id);
    click(w, form.querySelector('[data-org-act="cancel"]'));
  }
  click(w, rowBy(biz, '陳大華'));
  biz.querySelector('[data-f="name"]').value = '陳大華（改）';
  biz.querySelector('[data-f="officeLocation"]').value = '新北辦公室';
  click(w, biz.querySelector('[data-org-act="save"]'));
  await wait();
  assert.equal(calls.filter((c) => c[0] === BIZ_RPC).length, 0);
  const s = calls.filter((c) => c[0] === 'admin_org_user_save');
  assert.equal(s.length, 1);
  assert.equal(s[0][1].p_leave, null);
  assert.equal(s[0][1].p_data.groups[0].people[1].name, '陳大華（改）');
  for (const root of [adm, biz]) assert.match(root.textContent, /陳大華（改）/);
  /* 待補列仍可刪除 */
  click(w, rowBy(adm, '北一處'));
  assert.ok(adm.querySelector('[data-org-act="delete"]'));
});

test('無業務主管專區權限且非編輯者：#biz-admin-org 列不可點；canEnterBizSupervisor 不存在也當作沒有', async () => {
  for (const o of [{ canEdit: false, biz: false }, { canEdit: false }]) {
    const { w, biz, adm, calls } = makeDom(o);
    await wait();
    for (const root of [adm, biz]) {
      assert.equal(rowsOf(root).length, 0, root.id);
      assert.equal(root.querySelector('.ado2-edit-tip'), null);
      assert.equal(root.querySelector('[data-org-act="add"]'), null);
    }
    click(w, rowBy(biz, '陳大華'));
    assert.equal(biz.querySelector('[data-org-form]'), null);
    assert.match(biz.textContent, /桃園辦公室/, '仍可看資料');
    /* T-268：另以唯讀 admin_points_view 讀人力明細；除此之外不呼叫任何寫入 RPC */
    /* T-268 v2：另以唯讀 admin_org_staff_title_list 讀人工職稱 */
    assert.equal(calls.filter((c) => !['admin_org_get', 'admin_points_view', 'admin_org_staff_title_list'].includes(c[0])).length, 0);
    assert.equal(biz.querySelector('[data-org-title]'), null, '職稱只顯示文字');
  }
});

test('新 RPC 尚未套用：顯示「尚未套用」錯誤、不假裝成功、畫面維持原值', async () => {
  const notFound = Object.assign(new Error('Could not find the function public.admin_org_biz_save_proxy_office(p_data, p_token, p_updated_at) in the schema cache'), { code: 'PGRST202' });
  const http404 = Object.assign(new Error('Not Found'), { status: 404 });
  for (const reply of [notFound, http404, null]) {
    const { w, adm, biz, calls } = makeDom({ canEdit: false, biz: true, bizReply: reply === null ? undefined : reply });
    if (reply === null) {
      /* 代理層回空值也不能當成功 */
      const orig = w.skyfunAuth.rpc;
      w.skyfunAuth.rpc = async (n, a) => (n === BIZ_RPC ? (calls.push([n, a]), null) : orig(n, a));
    }
    await wait();
    click(w, rowBy(biz, '陳大華'));
    biz.querySelector('[data-f="officeLocation"]').value = '新北板橋辦公室';
    click(w, biz.querySelector('[data-org-act="save"]'));
    await wait();
    assert.equal(calls.filter((c) => c[0] === BIZ_RPC).length, 1);
    assert.match(biz.querySelector('.ado2-form-msg').textContent, /此功能的資料庫更新尚未套用，暫時無法儲存/);
    assert.ok(biz.querySelector('[data-org-form]'), '表單保留');
    assert.equal(biz.querySelector('[data-f="officeLocation"]').value, '新北板橋辦公室', '輸入值保留');
    assert.doesNotMatch(rowBy(adm, '陳大華').textContent, /新北板橋辦公室/, '行政專區不能顯示未存成功的值');
    assert.equal(calls.filter((c) => c[0] === 'admin_org_user_save').length, 0);
  }
});

test('一般錯誤照原因顯示；超過 40 字前端擋下', async () => {
  const { w, biz, calls } = makeDom({ canEdit: false, biz: true, bizReply: { ok: false, error: '只能修改代理人與辦公室地點' } });
  await wait();
  click(w, rowBy(biz, '王小明'));
  biz.querySelector('[data-f="officeLocation"]').value = '很'.repeat(41);
  click(w, biz.querySelector('[data-org-act="save"]'));
  await wait(10);
  assert.match(biz.textContent, /辦公室地點最多 40 字/);
  biz.querySelector('[data-f="officeLocation"]').value = 'OK';
  biz.querySelector('[data-f="deputy"]').value = '代'.repeat(41);
  click(w, biz.querySelector('[data-org-act="save"]'));
  await wait(10);
  assert.match(biz.textContent, /代理人最多 40 字/);
  assert.equal(calls.filter((c) => c[0] === BIZ_RPC).length, 0);
  biz.querySelector('[data-f="deputy"]').value = '李';
  click(w, biz.querySelector('[data-org-act="save"]'));
  await wait();
  assert.match(biz.querySelector('.ado2-form-msg').textContent, /只能修改代理人與辦公室地點/);
});

test('待補列：有限模式只能改辦公室地點；工讀生列可改代理人', async () => {
  const { w, calls, adm, biz } = makeDom({ canEdit: false, biz: true });
  await wait();
  click(w, rowBy(biz, '北一處'));
  const form = biz.querySelector('[data-org-form]');
  assert.deepEqual(inputsOf(form), ['officeLocation']);
  assert.equal(form.querySelector('[data-org-act="delete"]'), null, '不顯示刪除這個待補');
  assert.match(form.textContent, /待補/);
  form.querySelector('[data-f="officeLocation"]').value = '台北辦公室';
  click(w, form.querySelector('[data-org-act="save"]'));
  await wait();
  const s = calls.filter((c) => c[0] === BIZ_RPC);
  assert.equal(s.length, 1);
  const want = baseData();
  want.groups[0].people[2].officeLocation = '台北辦公室';
  assert.deepEqual(s[0][1].p_data, want);
  for (const root of [adm, biz]) assert.match(rowBy(root, '北一處').textContent, /台北辦公室/);

  click(w, rowBy(biz, '工讀甲'));
  assert.deepEqual(inputsOf(biz.querySelector('[data-org-form]')), ['deputy', 'officeLocation']);
});

test('index.html 版本參數已更新', () => {
  assert.match(HTML, /js\/admin-org\.js\?v=20261218-bizorg1/);
  assert.doesNotMatch(HTML, /js\/admin-org\.js\?v=20261217-org-loc4/);
});
