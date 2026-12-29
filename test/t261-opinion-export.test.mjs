/**
 * T-261 行政績效後台／公會意見／匯出 Excel 補「審件狀態」「系統／紙本問題」兩欄（為倢需求）。
 * 只用虛擬資料；不連網、不連資料庫：從 admin-points-dashboard.html 抽出公會意見相關程式，
 * 以假的 $()／XLSX 執行真正的 op-xlsx 點擊事件，檢查產出的 aoa 與欄寬。
 * 執行：node --test test/t261-opinion-export.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import Core from '../js/admin-points-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DASH = fs.readFileSync(path.join(ROOT, 'admin/admin-points-dashboard.html'), 'utf8');

function pick(re, label) {
  const m = DASH.match(re);
  assert.ok(m, `後台找不到 ${label}`);
  return m[0];
}

const SRC = [
  pick(/const OP_ROSTER_ALL = [\s\S]*?\n      function opRefText\(o\) \{[\s\S]*?\n      \}\n/, 'opIsRosterAll／opRefText'),
  pick(/      function opTime\(o\) \{[\s\S]*?\n      \}\n/, 'opTime'),
  pick(/      const OP_KIND = [\s\S]*?(?=      const opGuildOptions)/, 'OP_KIND／OP_GROUP'),
  pick(/      function opLeader\(name\) \{[\s\S]*?\n      \}\n/, 'opLeader'),
  pick(/      const opRef = .*\n/, 'opRef'),
  pick(/      function opFiltered\(ignoreKind\) \{[\s\S]*?\n      \}\n/, 'opFiltered'),
  pick(/      \/\*\* T-261[\s\S]*?\$\('op-xlsx'\)\.addEventListener\('click'[\s\S]*?\n      \}\);\n/, 'op-xlsx 匯出')
].join('\n');

const HEAD = ['公會期數', '類別', '填寫時間', '行政', '組別', '公會期數', '縣市', '媒合編號／清冊期數', '意見時間',
  '審件狀態', '系統／紙本問題', '缺失類別', '公會意見內容', '行政檢討對策', '點數'];
const COLS = [12, 9, 11, 9, 10, 9, 6, 20, 11, 9, 16, 22, 60, 40, 18];

/** 虛擬意見：公會期數各不同，依公會期數（新→舊）排序後順序固定 */
const OPINIONS = [
  { id: 1, kind: 'case', name: '王行政', guildPeriod: '115/12', region: '高雄', caseNo: '星鴻F2M10400502', opinionDate: '2026-12-20',
    auditStatus: '複審', systemPaper: '營建署/中心系統', category: '缺附件', content: '缺切結書', measure: '送件前核對', createdAt: '2026-12-21T02:05:00Z' },
  { id: 2, kind: 'case', name: '李行政', guildPeriod: '115/11', region: '台北', caseNo: '星鴻F2M10400999', opinionDate: '2026-11-03',
    auditStatus: null, systemPaper: undefined, category: '其他', content: '舊紀錄沒選', measure: '補登', noPoints: true, noPointsReason: '重複', createdAt: '2026-11-04T01:00:00Z' },
  { id: 3, kind: 'case', name: '王行政', guildPeriod: '115/10', region: '台中', caseNo: '星鴻F2M10400123', opinionDate: '2026-10-02',
    auditStatus: '', systemPaper: '是否待租約', category: '', content: '只有系統紙本', measure: '', createdAt: '2026-10-02T03:00:00Z' },
  { id: 4, kind: 'roster', name: '王行政', guildPeriod: '115/09', region: '高雄', caseNo: '星鴻F2M10400777', rosterPeriod: '四期',
    rosterItem: '表單04｜出租人 甲房東', opinionDate: '2026-09-01', category: '金額錯誤', content: '清冊單件', measure: '核對', createdAt: '2026-09-01T03:00:00Z' },
  { id: 5, kind: 'roster', name: '李行政', guildPeriod: '115/08', region: '台北', caseNo: '全部清冊', rosterPeriod: '五期',
    rosterItem: '表單04＋表單09｜全部清冊', opinionDate: '2026-08-01', category: '其他：整批', content: '整份錯', measure: '二人核對', createdAt: '2026-08-01T03:00:00Z' }
];

function runExport(opinions, { group = 'guild', kind = 'all' } = {}) {
  const els = {};
  const el = (id) => (els[id] ||= { id, value: '', listeners: {}, addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); } });
  el('op-group').value = group;
  const out = { sheets: [], files: [], said: [] };
  const XLSX = {
    utils: {
      aoa_to_sheet: (aoa) => ({ aoa: structuredClone(aoa) }),
      book_new: () => ({ sheets: [] }),
      // vm 內建立的陣列跨 realm，轉成本 realm 的一般資料再比對
      book_append_sheet: (wb, ws, name) => { wb.sheets.push({ ws, name }); out.sheets.push({ ws: JSON.parse(JSON.stringify(ws)), name }); }
    },
    writeFile: (wb, file) => out.files.push(file)
  };
  const ctx = {
    Core, XLSX, window: { XLSX }, $: el,
    op: { all: structuredClone(opinions), kind },
    data: { staff: [{ name: '王行政', leader: '陳' }, { name: '李行政', leader: '林' }] },
    loadXlsx: async () => XLSX,
    say: (m) => out.said.push(String(m))
  };
  vm.runInNewContext(SRC, ctx);
  return { out, click: async () => { for (const fn of el('op-xlsx').listeners.click || []) await fn({}); } };
}

test('公會意見匯出：欄名多「審件狀態」「系統／紙本問題」，放在意見時間後、缺失類別前，欄寬對齊', async () => {
  const { out, click } = runExport(OPINIONS);
  await click();
  assert.deepEqual(out.said, []);
  assert.deepEqual(out.files, ['公會意見_依公會期數.xlsx']);
  assert.equal(out.sheets.length, 1);
  const { ws, name } = out.sheets[0];
  assert.equal(name, '公會意見');
  const [head, ...rows] = ws.aoa;
  assert.deepEqual(head, HEAD);
  assert.equal(head.indexOf('審件狀態'), head.indexOf('意見時間') + 1);
  assert.equal(head.indexOf('系統／紙本問題'), head.indexOf('審件狀態') + 1);
  assert.equal(head.indexOf('缺失類別'), head.indexOf('系統／紙本問題') + 1);
  assert.deepEqual(ws['!cols'].map((c) => c.wch), COLS, '欄寬一欄一個、跟著欄位移');
  assert.equal(ws['!cols'].length, head.length);
  assert.equal(rows.length, OPINIONS.length);
  for (const r of rows) assert.equal(r.length, head.length, '每列欄數與標題一致');
});

test('公會意見匯出：案件內容照列表原值；空值空白；清冊／全部清冊空白；其他欄位不變', async () => {
  const { out, click } = runExport(OPINIONS);
  await click();
  const [head, ...rows] = out.sheets[0].ws.aoa;
  const col = (r, h) => r[head.indexOf(h)];
  const byRef = Object.fromEntries(rows.map((r) => [col(r, '公會意見內容'), r]));

  const full = byRef['缺切結書'];
  assert.deepEqual(full, ['115/12', '案件意見', '2026-12-21 10:05', '王行政', '陳 組', '115/12', '高雄', '星鴻F2M10400502', '2026-12-20',
    '複審', '營建署/中心系統', '缺附件', '缺切結書', '送件前核對', 1]);

  const empty = byRef['舊紀錄沒選'];
  assert.equal(col(empty, '審件狀態'), '');
  assert.equal(col(empty, '系統／紙本問題'), '');
  assert.equal(col(empty, '缺失類別'), '其他');
  assert.equal(col(empty, '點數'), '不給點：重複');

  const half = byRef['只有系統紙本'];
  assert.equal(col(half, '審件狀態'), '');
  assert.equal(col(half, '系統／紙本問題'), '是否待租約');
  assert.equal(col(half, '缺失類別'), '');

  const roster = byRef['清冊單件'];
  assert.equal(col(roster, '類別'), '清冊意見');
  assert.equal(col(roster, '媒合編號／清冊期數'), '四期・星鴻F2M10400777（表單04｜出租人 甲房東）');
  assert.equal(col(roster, '審件狀態'), '');
  assert.equal(col(roster, '系統／紙本問題'), '');
  assert.equal(col(roster, '缺失類別'), '金額錯誤');

  const all = byRef['整份錯'];
  assert.equal(col(all, '媒合編號／清冊期數'), '五期・全部清冊（表單04＋表單09）', '全部清冊顯示照 T-260');
  assert.equal(col(all, '審件狀態'), '');
  assert.equal(col(all, '系統／紙本問題'), '');
  assert.equal(col(all, '缺失類別'), '其他：整批');
  assert.equal(col(all, '行政檢討對策'), '二人核對');

  for (const r of rows) for (const h of ['審件狀態', '系統／紙本問題']) {
    const v = col(r, h);
    assert.equal(typeof v, 'string');
    assert.ok(!['—', '請選擇', 'undefined', 'null'].includes(v), `${h} 不可輸出 ${v}`);
  }
  // 審件狀態、系統紙本的值都在列表選項內
  assert.ok(Core.OPINION_AUDIT_STATUSES.includes('複審'));
  assert.ok(Core.OPINION_SYSTEM_PAPERS.includes('營建署/中心系統') && Core.OPINION_SYSTEM_PAPERS.includes('是否待租約'));
});

test('公會意見匯出：只篩案件意見時，每個審件狀態／系統紙本選項都原樣輸出', async () => {
  const ops = Core.OPINION_AUDIT_STATUSES.map((s, i) => ({
    id: 10 + i, kind: 'case', name: '王行政', guildPeriod: `115/0${i + 1}`, region: '高雄', caseNo: `星鴻F2M1040010${i}`,
    auditStatus: s, systemPaper: Core.OPINION_SYSTEM_PAPERS[i % Core.OPINION_SYSTEM_PAPERS.length], content: `c${i}`, createdAt: '2026-12-01T00:00:00Z'
  }));
  ops.push({ ...OPINIONS[4] });
  const { out, click } = runExport(ops, { kind: 'case', group: 'name' });
  await click();
  const [head, ...rows] = out.sheets[0].ws.aoa;
  assert.equal(head[0], '行政');
  assert.equal(rows.length, ops.length - 1, '篩案件時不含清冊');
  const got = rows.map((r) => [r[head.indexOf('公會意見內容')], r[head.indexOf('審件狀態')], r[head.indexOf('系統／紙本問題')]]).sort();
  assert.deepEqual(got, ops.slice(0, -1).map((o) => [o.content, o.auditStatus, o.systemPaper]).sort());
});

test('公會意見匯出：沒有資料不產檔', async () => {
  const { out, click } = runExport([]);
  await click();
  assert.deepEqual(out.files, []);
  assert.deepEqual(out.said, ['沒有可以匯出的資料']);
});

test('只改公會意見匯出：KPI 錯誤件數明細 Excel 欄位不變', () => {
  assert.ok(DASH.includes("const detail = [['類別', '縣市', '媒合編號／清冊期數', '行政', '填寫日', '公會意見內容', '行政檢討對策']]"));
  assert.equal((DASH.match(/'系統／紙本問題'/g) || []).length, 1);
});
