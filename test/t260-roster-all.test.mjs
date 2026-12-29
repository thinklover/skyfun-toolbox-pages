/**
 * T-260 行政意見填寫「全部清冊」（為倢需求：有時是整份清冊都錯、不是單一編號）。
 * 只用虛擬資料；不連網、不連資料庫：skyfunAuth.rpc 與 fetch 全部以假物件替代。
 * 執行：node --test test/t260-roster-all.test.mjs（需 JSDOM_PATH 或 NODE_PATH 找得到 jsdom）
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import Core from '../js/admin-points-core.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { JSDOM, VirtualConsole } = require(process.env.JSDOM_PATH || 'jsdom');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const INDEX = read('index.html');
const DASH = read('admin/admin-points-dashboard.html');
const ME = '王行政';
const MEASURE = '之後送件前先由第二人逐份核對整份清冊的金額與日期，避免整批錯誤再發生並留下紀錄。';

function pageHtml() {
  const start = INDEX.indexOf('<div id="page-admin-points"');
  assert.ok(start > 0, '找不到 #page-admin-points');
  let depth = 0;
  const re = /<div\b|<\/div>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(INDEX))) {
    depth += m[0] === '</div>' ? -1 : 1;
    if (depth === 0) return INDEX.slice(start, m.index + 6);
  }
  throw new Error('page-admin-points 沒有結尾');
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** 虛擬清冊明細：A 縣市 F2M10400502 在表單04 有兩件（要點選），表單09 一件 */
const ROSTER_ITEMS = [
  { key: 'k1', form: '04', no: '星鴻F2M10400502', who: '甲房東', actual: 10000, apply: 9000, addr: '虛擬路1號', phase: '1', status: '正常', company: '星鴻' },
  { key: 'k2', form: '04', no: '星鴻F2M10400502', who: '乙房東', actual: 12000, apply: 9000, addr: '虛擬路2號', phase: '1', status: '正常', company: '星鴻' },
  { key: 'k3', form: '09', no: '星鴻F2M10400777', who: '丙房客', rent: 8000, fees: {}, phase: '2', status: '正常', company: '星鴻' }
];

async function boot(opts = {}) {
  const virtualConsole = new VirtualConsole();
  const errors = [];
  virtualConsole.on('jsdomError', (e) => {
    if (!/Not implemented/i.test(String(e?.message || e))) errors.push(e);
  });
  const dom = new JSDOM('<!doctype html><html><body>' + pageHtml() + '</body></html>', {
    runScripts: 'outside-only',
    url: 'https://skyfun-toolbox-preview.pages.dev/',
    virtualConsole
  });
  const w = dom.window;
  w.SKYFUN_PREVIEW = true;
  if (!w.CSS) w.CSS = {};
  if (typeof w.CSS.escape !== 'function') w.CSS.escape = (v) => String(v).replace(/[^\w-]/g, (c) => '\\' + c);
  w.HTMLElement.prototype.scrollIntoView = function () {};
  const alerts = [];
  w.alert = (m) => alerts.push(String(m));
  const confirms = [];
  w.confirm = (m) => {
    confirms.push(String(m));
    return opts.confirm !== undefined ? opts.confirm : true;
  };
  w.addEventListener('error', (e) => errors.push(e.error || e.message));
  w.addEventListener('unhandledrejection', (e) => errors.push(e.reason));
  const calls = [];
  const fetches = [];
  /** roster-items 可改成手動放行，模擬「非同步載入晚到」 */
  const gate = { hold: false, waiters: [] };
  w.fetch = async (url) => {
    const u = String(url);
    fetches.push(u);
    if (u.includes('/admin-points/roster-items')) {
      if (gate.hold) await new Promise((r) => gate.waiters.push(r));
      const region = new URL(u).searchParams.get('region');
      return { ok: true, status: 200, json: async () => ({ ok: true, items: region === '高雄' ? structuredClone(ROSTER_ITEMS) : [] }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, fields: [], rows: [], credits: [], contracts: [], version: 2, empty: true }) };
  };
  if (opts.drafts) for (const [k, v] of Object.entries(opts.drafts)) w.localStorage.setItem(k, JSON.stringify(v));
  let opinions = structuredClone(opts.opinions || []);
  let seq = 900;
  w.skyfunAuth = {
    getToken: () => 'tok',
    getUser: () => ({ name: ME, team: '行政管理部', jobTitle: '行政專員' }),
    rpc: async (name, args) => {
      calls.push({ name, args: structuredClone(args) });
      if (name === 'admin_points_view') return { ok: true, staff: [], manual: [], opinions: structuredClone(opinions), checks: [], incidents: [], excluded: [] };
      if (name === 'admin_points_opinion_open') return { ok: true, opinions: [] };
      if (name === 'admin_points_opinion_save') {
        const d = args.p_data;
        const row = { id: ++seq, kind: args.p_kind, name: ME, date: '2026-12-29', createdAt: new Date().toISOString(), ...d };
        opinions.push(row);
        return { ok: true, id: row.id };
      }
      if (name === 'admin_points_opinion_update') {
        const o = opinions.find((x) => x.id === args.p_id);
        if (args.p_content != null) o.content = args.p_content;
        return { ok: true, opinion: structuredClone(o) };
      }
      return { ok: true, items: [], rows: [] };
    }
  };
  for (const f of ['js/admin-points-core.js', 'js/admin-points-charts.js', 'js/admin-training-content.js', 'js/admin-points.js']) w.eval(read(f));
  w.adminPointsInit();
  for (let i = 0; i < 60; i++) {
    await tick(20);
    if (w.document.querySelector('#apt-body')?.innerHTML.trim()) break;
  }
  const doc = w.document;
  const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const form = () => doc.querySelector('#apt-op-mask form[data-op-kind]');
  const set = (name, value, ev = 'change') => {
    const el = form().elements[name];
    el.value = value;
    el.dispatchEvent(new w.Event(ev, { bubbles: true }));
  };
  const open = async (kind) => {
    click(doc.querySelector(`[data-op-open="${kind}"]`));
    await tick(10);
    assert.ok(form(), `要打開${kind}意見表單`);
    assert.equal(form().dataset.opKind, kind);
  };
  const submit = async () => {
    form().dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 30; i++) await tick(10);
  };
  const msg = () => form()?.querySelector('.apt-op-msg')?.textContent || '';
  const saves = () => calls.filter((c) => c.name === 'admin_points_opinion_save');
  const fillShared = () => {
    set('opinionDate', '2026-12-20');
    set('category', Core.OPINION_CATEGORIES.roster[4]);
    set('content', '整份清冊的金額欄位都錯', 'input');
    set('measure', MEASURE, 'input');
  };
  return { w, doc, calls, fetches, gate, alerts, confirms, errors, click, form, set, open, submit, msg, saves, fillShared };
}

/* ---------- 表單選擇 ---------- */

test('清冊意見表單：意見範圍可選「全部清冊」，選了停用媒合編號、顯示表別、縣市變必填；切回恢復原樣', async () => {
  const env = await boot();
  await env.open('roster');
  const f = env.form();
  const scope = f.elements.rosterScope;
  assert.ok(scope, '要有意見範圍');
  assert.deepEqual([...scope.options].map((o) => [o.value, o.textContent]), [['', '單一媒合編號'], ['all', '全部清冊']]);
  const formSel = f.elements.rosterForm;
  assert.deepEqual([...formSel.options].map((o) => o.value), ['both', '04', '09']);
  // 預設：單一編號
  assert.equal(f.elements.caseNo.disabled, false);
  assert.equal(f.querySelector('.apt-op-roster-form').hidden, true);
  assert.equal(formSel.disabled, true);
  env.set('caseNo', 'F2M10400502', 'input');
  env.set('rosterScope', 'all');
  assert.equal(f.elements.caseNo.disabled, true, '全部清冊停用媒合編號');
  assert.equal(f.elements.caseNo.value, '', '不殘留單案編號');
  assert.equal(f.querySelector('.apt-op-roster-no').hidden, true);
  assert.equal(f.querySelector('.apt-op-roster-form').hidden, false);
  assert.equal(formSel.disabled, false);
  assert.equal(f.querySelector('.apt-op-region-req').hidden, false, '縣市顯示必填');
  assert.ok(f.classList.contains('is-roster-all'));
  env.set('rosterScope', '');
  assert.equal(f.elements.caseNo.disabled, false, '切回單一編號恢復');
  assert.equal(f.querySelector('.apt-op-roster-no').hidden, false);
  assert.equal(f.querySelector('.apt-op-roster-form').hidden, true);
  assert.equal(f.querySelector('.apt-op-region-req').hidden, true);
  assert.deepEqual(env.errors, []);
});

test('案件意見表單：媒合編號旁有「全部清冊」入口，切到清冊意見並預選全部清冊，共用欄位帶過去', async () => {
  const env = await boot();
  await env.open('case');
  const btn = env.form().querySelector('[data-op-to-roster-all]');
  assert.ok(btn, '案件意見要找得到全部清冊入口');
  assert.match(btn.textContent, /全部清冊/);
  assert.equal(btn.closest('label'), null, '按鈕不放在 label 裡，免得點標籤誤觸');
  const gp = env.form().elements.guildPeriod.options[1].value;
  env.set('guildPeriod', gp);
  env.set('region', '台中');
  env.set('opinionDate', '2026-12-18');
  env.set('category', Core.OPINION_CATEGORIES.case[0]);
  env.set('content', '公會說整份清冊都缺件', 'input');
  env.set('measure', MEASURE, 'input');
  env.click(btn);
  await tick(20);
  const f = env.form();
  assert.equal(f.dataset.opKind, 'roster', '整份清冊一律存成清冊意見');
  assert.equal(f.elements.rosterScope.value, 'all');
  assert.equal(f.elements.caseNo.disabled, true);
  assert.equal(f.elements.guildPeriod.value, gp);
  assert.equal(f.elements.region.value, '台中');
  assert.equal(f.elements.opinionDate.value, '2026-12-18');
  assert.equal(f.elements.content.value, '公會說整份清冊都缺件');
  assert.equal(f.elements.measure.value, MEASURE);
  assert.equal(f.elements.category.value, Core.OPINION_CATEGORIES.case[0], '兩邊都有的類別照帶');
  assert.equal(env.w.localStorage.getItem(`apt-op-draft:v1:${ME}:case`), null, '案件意見暫存清掉，避免重複填');
  assert.match(env.msg(), /全部清冊/);
  assert.equal(env.doc.querySelectorAll('#apt-op-mask').length, 1);
  assert.deepEqual(env.errors, []);
});

test('案件意見帶過去時，清冊沒有的缺失類別不帶', async () => {
  const env = await boot();
  await env.open('case');
  const caseOnly = Core.OPINION_CATEGORIES.case.find((c) => !Core.OPINION_CATEGORIES.roster.includes(c));
  env.set('category', caseOnly);
  env.click(env.form().querySelector('[data-op-to-roster-all]'));
  await tick(20);
  assert.equal(env.form().elements.category.value, '');
});

/* ---------- 切換時保留清冊意見草稿 ---------- */

const ROSTER_KEY = `apt-op-draft:v1:${ME}:roster`;
const CASE_KEY = `apt-op-draft:v1:${ME}:case`;
const rosterDraft = (extra = {}) => ({
  region: '高雄', rosterPeriod: '四期', rosterScope: '', caseNo: '星鴻F2M10400502', rosterPick: 'k1',
  category: Core.OPINION_CATEGORIES.roster[1], content: '清冊暫存內容', measure: '', savedAt: 1, ...extra
});

test('沒有清冊暫存：直接切換，不跳確認', async () => {
  const env = await boot();
  await env.open('case');
  env.set('content', '整份都錯', 'input');
  env.click(env.form().querySelector('[data-op-to-roster-all]'));
  await tick(20);
  assert.equal(env.confirms.length, 0);
  assert.equal(env.form().dataset.opKind, 'roster');
});

test('有清冊暫存＋按取消：留在案件意見、欄位不變、清冊暫存原封不動', async () => {
  const draft = rosterDraft();
  const env = await boot({ confirm: false, drafts: { [ROSTER_KEY]: draft } });
  await env.open('case');
  env.set('caseNo', 'F2M10400999', 'input');
  env.set('content', '案件這邊的內容', 'input');
  env.click(env.form().querySelector('[data-op-to-roster-all]'));
  await tick(20);
  assert.equal(env.confirms.length, 1);
  assert.match(env.confirms[0], /未送出的暫存/);
  assert.match(env.confirms[0], /縣市/);
  const f = env.form();
  assert.equal(f.dataset.opKind, 'case', '取消就不切換');
  assert.equal(f.elements.caseNo.value, 'F2M10400999');
  assert.equal(f.elements.content.value, '案件這邊的內容');
  assert.match(env.msg(), /已取消切換/);
  assert.deepEqual(JSON.parse(env.w.localStorage.getItem(ROSTER_KEY)), draft, '清冊暫存沒被覆寫');
  assert.deepEqual(env.errors, []);
});

test('有清冊暫存＋按確定：案件有填的覆蓋，空白／預設值欄位保留清冊暫存（下拉不被清空）', async () => {
  const env0 = await boot();
  await env0.open('roster');
  const gpDraft = env0.form().elements.guildPeriod.options[2].value;
  const env = await boot({ confirm: true, drafts: { [ROSTER_KEY]: rosterDraft({ guildPeriod: gpDraft, opinionDate: '2026-12-01' }) } });
  await env.open('case');
  // 案件意見只填內容；縣市、缺失類別、公會期數（預設值）都沒動
  env.set('content', '案件這邊的內容', 'input');
  env.set('opinionDate', '2026-12-22');
  env.click(env.form().querySelector('[data-op-to-roster-all]'));
  await tick(20);
  assert.equal(env.confirms.length, 1);
  const f = env.form();
  assert.equal(f.dataset.opKind, 'roster');
  assert.equal(f.elements.rosterScope.value, 'all');
  assert.equal(f.elements.region.value, '高雄', '縣市保留暫存');
  assert.equal(f.elements.rosterPeriod.value, '四期', '清冊期數保留暫存');
  assert.equal(f.elements.category.value, Core.OPINION_CATEGORIES.roster[1], '缺失類別保留暫存');
  assert.equal(f.elements.guildPeriod.value, gpDraft, '沒動過的公會期數不覆蓋暫存');
  assert.equal(f.elements.content.value, '案件這邊的內容', '案件有填的覆蓋');
  assert.equal(f.elements.opinionDate.value, '2026-12-22');
  assert.match(env.msg(), /保留原本的清冊暫存/);
  const saved = JSON.parse(env.w.localStorage.getItem(ROSTER_KEY));
  assert.equal(saved.region, '高雄');
  assert.equal(saved.rosterScope, 'all');
  assert.deepEqual(env.errors, []);
});

test('有清冊暫存＋按確定：案件意見有選的縣市、公會期數照帶', async () => {
  const env = await boot({ confirm: true, drafts: { [ROSTER_KEY]: rosterDraft() } });
  await env.open('case');
  const gp = env.form().elements.guildPeriod.options[1].value;
  env.set('guildPeriod', gp);
  env.set('region', '台中');
  env.click(env.form().querySelector('[data-op-to-roster-all]'));
  await tick(20);
  const f = env.form();
  assert.equal(f.elements.region.value, '台中');
  assert.equal(f.elements.guildPeriod.value, gp);
  assert.equal(f.elements.content.value, '清冊暫存內容', '案件沒填內容就保留暫存內容');
});

test('切換後案件意見專屬欄位（編號、審件狀態、系統/紙本）留在案件暫存，共用欄位不留', async () => {
  const env = await boot();
  await env.open('case');
  env.set('caseNo', 'F2M10400999', 'input');
  env.set('auditStatus', Core.OPINION_AUDIT_STATUSES[1]);
  env.set('systemPaper', Core.OPINION_SYSTEM_PAPERS[1]);
  env.set('content', '共用內容', 'input');
  env.click(env.form().querySelector('[data-op-to-roster-all]'));
  await tick(20);
  const c = JSON.parse(env.w.localStorage.getItem(CASE_KEY));
  assert.equal(c.caseNo, 'F2M10400999');
  assert.equal(c.auditStatus, Core.OPINION_AUDIT_STATUSES[1]);
  assert.equal(c.systemPaper, Core.OPINION_SYSTEM_PAPERS[1]);
  assert.ok(!('content' in c), '共用內容已帶到清冊，不留在案件暫存');
  // 回到案件意見還找得到
  env.click(env.form().closest('#apt-op-mask').querySelector('[data-op-close]'));
  await env.open('case');
  assert.equal(env.form().elements.caseNo.value, 'F2M10400999');
  assert.equal(env.form().elements.content.value, '');
});

test('表別提示是給使用者看的文字', async () => {
  const env = await boot();
  await env.open('roster');
  const hint = env.form().querySelector('.apt-op-roster-form small').textContent;
  assert.equal(hint, '每筆算 1 件清冊錯誤、1 點');
  assert.doesNotMatch(hint, /存成/);
});

/* ---------- 必填 ---------- */

test('全部清冊必填：縣市、清冊期數；不用填媒合編號', async () => {
  const env = await boot();
  await env.open('roster');
  env.set('rosterScope', 'all');
  env.fillShared();
  env.set('region', '');
  env.set('rosterPeriod', '四期');
  await env.submit();
  assert.match(env.msg(), /全部清冊」請選縣市/);
  assert.equal(env.saves().length, 0);
  env.set('region', '高雄');
  env.set('rosterPeriod', '');
  await env.submit();
  assert.match(env.msg(), /請選清冊期數/);
  assert.equal(env.saves().length, 0);
  // 既有必填仍要：行政檢討對策至少 30 字
  env.set('rosterPeriod', '四期');
  env.set('measure', '太短', 'input');
  await env.submit();
  assert.match(env.msg(), /至少寫 30 個字/);
  env.set('content', '', 'input');
  env.set('measure', MEASURE, 'input');
  await env.submit();
  assert.match(env.msg(), /請填公會意見內容/);
  assert.equal(env.saves().length, 0);
  assert.doesNotMatch(env.msg(), /媒合編號/);
});

/* ---------- 送出內容 ---------- */

test('全部清冊送出：kind=roster、case_no＝全部清冊、roster_item 帶表別；送出後重設回單一編號', async () => {
  const env = await boot();
  await env.open('roster');
  const gp = env.form().elements.guildPeriod.value;
  env.set('rosterScope', 'all');
  env.set('region', '高雄');
  env.set('rosterPeriod', '五期');
  env.set('rosterForm', '04');
  env.fillShared();
  await env.submit();
  const s = env.saves();
  assert.equal(s.length, 1, env.msg());
  assert.equal(s[0].args.p_kind, 'roster');
  const d = s[0].args.p_data;
  assert.equal(d.caseNo, '全部清冊');
  assert.equal(d.rosterItem, '表單04｜全部清冊');
  assert.equal(d.region, '高雄');
  assert.equal(d.rosterPeriod, '五期');
  assert.equal(d.guildPeriod, gp);
  assert.equal(d.category, Core.OPINION_CATEGORIES.roster[4]);
  assert.ok(!('rosterScope' in d) && !('rosterForm' in d) && !('auditStatus' in d), '只送 RPC 認得的欄位');
  assert.match(env.msg(), /已送出「表單04｜全部清冊」/);
  const f = env.form();
  assert.equal(f.elements.rosterScope.value, '', '送出後改回單一編號');
  assert.equal(f.elements.rosterForm.value, 'both');
  assert.equal(f.elements.caseNo.disabled, false);
  assert.equal(f.elements.content.value, '');
  assert.equal(env.w.localStorage.getItem(`apt-op-draft:v1:${ME}:roster`), null, '暫存清掉');
  // 列表明顯標示全部清冊、不能改編號
  const tag = env.doc.querySelector('#apt-op-mask .apt-op-list .apt-op-all-tag');
  assert.ok(tag, '列表要看得出全部清冊');
  assert.equal(tag.textContent, '全部清冊');
  assert.equal(env.doc.querySelectorAll('#apt-op-mask .apt-op-list [data-op-field="caseNo"]').length, 0);
  assert.ok(env.doc.querySelector('#apt-op-mask .apt-op-list [data-op-field="content"]'), '內容等其他欄位仍可編輯');
  assert.deepEqual(env.errors, []);
});

test('表別：兩表全部／表單09 的 roster_item', async () => {
  const env = await boot();
  await env.open('roster');
  for (const [form, item] of [['both', '表單04＋表單09｜全部清冊'], ['09', '表單09｜全部清冊']]) {
    env.set('rosterScope', 'all');
    env.set('region', '台北');
    env.set('rosterPeriod', '四期');
    env.set('rosterForm', form);
    env.fillShared();
    await env.submit();
    assert.equal(env.saves().at(-1).args.p_data.rosterItem, item);
    assert.equal(env.saves().at(-1).args.p_data.caseNo, '全部清冊');
  }
  assert.equal(env.saves().length, 2);
});

test('既有全部清冊紀錄：改內容只傳 p_content，p_case_no 為 null', async () => {
  const env = await boot({
    opinions: [{ id: 7, kind: 'roster', name: ME, date: new Date().toISOString().slice(0, 10), guildPeriod: '115/11', region: '高雄', caseNo: '全部清冊', rosterPeriod: '四期', rosterItem: '表單04｜全部清冊', content: '舊內容', measure: MEASURE, category: '其他：整批', createdAt: new Date().toISOString() }]
  });
  await env.open('roster');
  const ta = env.doc.querySelector('#apt-op-mask [data-op-edit="7"][data-op-field="content"]');
  assert.ok(ta, '既有全部清冊紀錄的內容可編輯');
  assert.equal(env.doc.querySelector('#apt-op-mask [data-op-edit="7"][data-op-field="caseNo"]'), null);
  ta.value = '新內容';
  ta.dispatchEvent(new env.w.FocusEvent('focusout', { bubbles: true }));
  await tick(30);
  const up = env.calls.find((c) => c.name === 'admin_points_opinion_update');
  assert.ok(up);
  assert.equal(up.args.p_content, '新內容');
  assert.equal(up.args.p_case_no, null);
});

/* ---------- 草稿還原、非同步載入、改縣市／期數 ---------- */

test('草稿還原：上次選全部清冊與表別，重開仍是全部清冊、編號停用', async () => {
  const env = await boot({
    drafts: { [`apt-op-draft:v1:${ME}:roster`]: { region: '高雄', rosterPeriod: '四期', rosterScope: 'all', rosterForm: '09', content: '暫存', rosterPick: 'k1', savedAt: Date.now() } }
  });
  await env.open('roster');
  const f = env.form();
  assert.equal(f.elements.rosterScope.value, 'all');
  assert.equal(f.elements.rosterForm.value, '09');
  assert.equal(f.elements.caseNo.disabled, true);
  assert.equal(f._roster.pick, '', '全部清冊不還原單案點選');
  await tick(30);
  assert.equal(f.querySelector('.apt-op-items').hidden, true, '清冊明細晚到也不畫單案卡片');
});

test('非同步載入晚到：已切到全部清冊時，不覆寫回單案選擇', async () => {
  const env = await boot();
  await env.open('roster');
  env.gate.hold = true;
  env.set('region', '高雄');
  env.set('rosterPeriod', '四期');
  env.set('caseNo', 'F2M10400502', 'input');
  env.set('rosterScope', 'all');
  env.gate.hold = false;
  env.gate.waiters.splice(0).forEach((r) => r());
  await tick(30);
  const f = env.form();
  assert.equal(f.elements.caseNo.value, '');
  assert.equal(f.elements.caseNo.disabled, true);
  assert.equal(f.querySelector('.apt-op-items').hidden, true);
  assert.equal(f._roster.pick, '');
  assert.equal(f._roster.itemText(), '表單04＋表單09｜全部清冊');
});

test('單一編號：改縣市／清冊期數後不殘留前一份清冊的點選', async () => {
  const env = await boot();
  await env.open('roster');
  env.set('region', '高雄');
  env.set('rosterPeriod', '四期');
  await tick(30);
  env.set('caseNo', 'F2M10400502', 'input');
  const cards = env.form().querySelectorAll('[data-op-item]');
  assert.equal(cards.length, 2, '同編號兩件要點選');
  env.click(cards[1]);
  assert.equal(env.form()._roster.pick, 'k2');
  env.set('rosterPeriod', '五期');
  assert.equal(env.form()._roster.pick, '', '換期數就清掉');
  env.set('rosterPeriod', '四期');
  await tick(30);
  assert.equal(env.form()._roster.pick, '');
  assert.match(env.form()._roster.check(), /請點選是哪一件/);
  env.click(env.form().querySelectorAll('[data-op-item]')[0]);
  env.set('region', '台北');
  assert.equal(env.form()._roster.pick, '', '換縣市也清掉');
});

/* ---------- 單一案件舊流程 ---------- */

test('單一編號清冊意見照舊：驗證編號格式、帶清冊那一件', async () => {
  const env = await boot();
  await env.open('roster');
  env.set('region', '高雄');
  env.set('rosterPeriod', '四期');
  await tick(30);
  env.fillShared();
  env.set('caseNo', '全部清冊', 'input');
  await env.submit();
  assert.match(env.msg(), /媒合編號格式不正確/, '單一編號模式手打「全部清冊」照原格式擋下');
  env.set('caseNo', '', 'input');
  await env.submit();
  assert.match(env.msg(), /請填媒合編號/);
  env.set('caseNo', 'F2M10400502', 'input');
  await env.submit();
  assert.match(env.msg(), /請點選是哪一件/);
  env.click(env.form().querySelectorAll('[data-op-item]')[1]);
  await env.submit();
  const d = env.saves().at(-1).args.p_data;
  assert.equal(env.saves().at(-1).args.p_kind, 'roster');
  assert.equal(d.caseNo, '星鴻F2M10400502');
  assert.match(d.rosterItem, /^表單04｜出租人 乙房東/);
  assert.equal(env.saves().length, 1);
});

test('案件意見照舊：kind=case、編號正規化、審件狀態必填', async () => {
  const env = await boot();
  await env.open('case');
  env.set('caseNo', 'F2M10400502', 'input');
  env.set('caseNo', 'F2M10400502');
  env.set('opinionDate', '2026-12-20');
  env.set('category', Core.OPINION_CATEGORIES.case[0]);
  env.set('content', '缺附件', 'input');
  env.set('measure', MEASURE, 'input');
  await env.submit();
  assert.match(env.msg(), /請選審件狀態/);
  env.set('auditStatus', Core.OPINION_AUDIT_STATUSES[0]);
  env.set('systemPaper', Core.OPINION_SYSTEM_PAPERS[0]);
  await env.submit();
  const s = env.saves();
  assert.equal(s.length, 1, env.msg());
  assert.equal(s[0].args.p_kind, 'case');
  assert.equal(s[0].args.p_data.caseNo, '星鴻F2M10400502');
  assert.ok(!('rosterScope' in s[0].args.p_data));
  assert.equal(env.form().elements.rosterScope, undefined, '案件意見表單本身沒有範圍選項');
});

/* ---------- 良率與點數 ---------- */

const op = (o) => ({ name: ME, date: '2026-12-20', category: '其他', ...o });

test('良率：每筆全部清冊各算 1 件，不同區域／期數／表別不合併；一般案件同編號只算一次', () => {
  const opinions = [
    op({ kind: 'roster', region: '高雄', caseNo: '全部清冊', rosterPeriod: '四期', rosterItem: '表單04｜全部清冊' }),
    op({ kind: 'roster', region: '台北', caseNo: '全部清冊', rosterPeriod: '四期', rosterItem: '表單04｜全部清冊' }),
    op({ kind: 'roster', region: '高雄', caseNo: '全部清冊', rosterPeriod: '五期', rosterItem: '表單04｜全部清冊' }),
    op({ kind: 'roster', region: '高雄', caseNo: '全部清冊', rosterPeriod: '四期', rosterItem: '表單09｜全部清冊' }),
    op({ kind: 'roster', region: '高雄', caseNo: '星鴻F2M10400502', rosterPeriod: '四期' }),
    op({ kind: 'roster', region: '高雄', caseNo: '星鴻F2M10400502', rosterPeriod: '四期' }),
    op({ kind: 'case', region: '高雄', caseNo: '星鴻F2M10400999' }),
    op({ kind: 'case', region: '高雄', caseNo: 'F2M10400999' })
  ];
  // opinionsForGuildQuality＝dedupeOpinionsByCase（沒給 leaseCodes 時不濾案件）
  const kept = Core.opinionsForGuildQuality(opinions);
  assert.equal(kept.filter((o) => o.caseNo === '全部清冊').length, 4);
  assert.equal(kept.filter((o) => o.kind === 'roster').length, 5);
  assert.equal(kept.filter((o) => o.kind === 'case').length, 1);

  const r04 = { rows: [['高雄', '星鴻', '四期', 50], ['台北', '星鴻', '四期', 20]] };
  const r09 = { rows: [['高雄', '星鴻', '四期', 50]] };
  const cases = { rows: [['高雄', '高雄市', 10]] };
  const q = Core.kpiQuality(r04, r09, cases, opinions);
  assert.equal(q.roster['高雄'].err, 4, '高雄：3 筆全部清冊＋1 個單一編號');
  assert.equal(q.roster['台北'].err, 1);
  assert.equal(q.roster['全區'].err, 5);
  assert.equal(q.roster['高雄'].total, 100);
  assert.equal(Core.kpiErrRate(q.roster['高雄']), 0.96);
  assert.equal(q.audit['全區'].err, 1);
  // 全部清冊依所選縣市歸區
  assert.ok(q.errors.filter((o) => o.caseNo === '全部清冊').every((o) => o.area === o.region));

  // 快照路徑相同
  const snap = { totals: { all: { total: 120 }, region: { 高雄: { total: 100 }, 台北: { total: 20 } } }, cases };
  const qs = Core.kpiQualityFromSnapshot(snap, opinions, null);
  assert.equal(qs.roster['高雄'].err, 4);
  assert.equal(qs.roster['全區'].err, 5);
});

test('點數：每筆全部清冊（非不給點）各 1 點', () => {
  const range = Core.perfMonthRange(2026, 12);
  const d = range.start;
  const list = [
    op({ kind: 'roster', date: d, caseNo: '全部清冊', region: '高雄', rosterPeriod: '四期' }),
    op({ kind: 'roster', date: d, caseNo: '全部清冊', region: '高雄', rosterPeriod: '四期' }),
    op({ kind: 'roster', date: d, caseNo: '全部清冊', region: '台北', rosterPeriod: '四期', noPoints: true })
  ];
  const res = Core.compute([], { start: range.start, end: range.end, staff: [], manual: [], opinions: list });
  const me = res.people.find((p) => p.name === ME);
  assert.ok(me);
  assert.equal(me.month.manualPoints['清冊意見修正'], 2);
  assert.equal(me.month.manualCounts['清冊意見修正'], 2);
});

/* ---------- 後台顯示、匯出與縣市防呆 ---------- */

function dashHelpers() {
  const src = DASH.match(/const OP_ROSTER_ALL = [\s\S]*?\n      function opRefText\(o\) \{[\s\S]*?\n      \}\n/);
  assert.ok(src, '後台要有 opIsRosterAll／opRefText');
  const ctx = {};
  vm.runInNewContext(`${src[0]}; this.opIsRosterAll = opIsRosterAll; this.opRefText = opRefText;`, ctx);
  return ctx;
}

test('後台：列表／KPI 錯誤明細／匯出都看得出全部清冊與表別', () => {
  const { opIsRosterAll, opRefText } = dashHelpers();
  const all = { kind: 'roster', caseNo: '全部清冊', rosterPeriod: '四期', rosterItem: '表單04｜全部清冊' };
  assert.equal(opIsRosterAll(all), true);
  assert.equal(opRefText(all), '四期・全部清冊（表單04）');
  assert.equal(opRefText({ ...all, rosterItem: '表單04＋表單09｜全部清冊' }), '四期・全部清冊（表單04＋表單09）');
  assert.equal(opRefText({ ...all, rosterItem: '' }), '四期・全部清冊');
  assert.equal(opRefText({ kind: 'roster', caseNo: '星鴻F2M10400502', rosterPeriod: '四期' }), '四期・星鴻F2M10400502');
  assert.equal(opRefText({ kind: 'case', caseNo: '星鴻F2M10400502' }), '星鴻F2M10400502');
  assert.equal(opIsRosterAll({ kind: 'case', caseNo: '全部清冊' }), false);
  // KPI 錯誤明細表、KPI Excel、意見列表、意見 Excel 都走 opRefText／opRef
  assert.ok(/\$\{esc\(opRefText\(o\)\)\}\$\{opIsRosterAll\(o\) \? ' <span class="badge op-k-all">全部清冊<\/span>'/.test(DASH));
  assert.ok(DASH.includes("o.kind === 'roster' ? '清冊' : '審件', o.area || '', opRefText(o)"), 'KPI 錯誤明細 Excel');
  assert.ok(DASH.includes('const opRef = (o) => opRefText(o) || \'\';'), '意見管理列表與 Excel');
});

test('後台：全部清冊不能清空縣市、不能改成單一編號', () => {
  assert.match(DASH, /if \(opIsRosterAll\(o\) && !region\.value\) \{\s*window\.alert\('「全部清冊」的意見一定要有縣市，不能清空'\)/);
  assert.match(DASH, /opIsRosterAll\(o\) && cur \? \[\] : \[''\]/, '縣市選單不提供（不選）');
  assert.match(DASH, /if \(opIsRosterAll\(o\)\) return say\('「全部清冊」的意見不能改成單一媒合編號'\)/);
});

/* ---------- 快取版本 ---------- */

test('快取版本號：admin-points.js、admin-points.css 尾端加 -t260', () => {
  assert.match(INDEX, /<script src="\.\/js\/admin-points\.js\?v=20261228-prod1-t241-t243-t252-t260(?:-t258)?(?:-t259)?"><\/script>/);
  assert.match(INDEX, /<link rel="stylesheet" href="\.\/css\/admin-points\.css\?v=20261221-weekview1-t243-t260(?:-t258)?">/);
  assert.equal((INDEX.match(/js\/admin-points\.js\?v=/g) || []).length, 1);
  assert.equal((INDEX.match(/css\/admin-points\.css\?v=/g) || []).length, 1);
});
