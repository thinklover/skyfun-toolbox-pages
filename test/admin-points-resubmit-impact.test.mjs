/**
 * Regression（唯讀、不連網）：真實 2026-11 業績月資料，比對原始舊版 core（origin/preview/integration）、
 * 上一輪（548ec61）與新版 core。
 * 只允許物件／房客件數變少，其他項目欄位完全相同；新版總點不得多於舊版／上一輪。
 * 另輸出 /workspace/disable-resub-20261213/impact-2026-11.json／.md、impact-2026-11-vs-prev.json。
 * 真實資料或 git 物件不存在時略過。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import NewCore from '../js/admin-points-core.js';

const REAL = '/workspace/admin-points-monthly/real/';
const OUT_DIR = '/workspace/disable-resub-20261213/';
/** 原始舊規則（548ec61 的父版本：obj_re／tenant_re 不去重、停用後重送照計） */
const OLD_REF = 'origin/preview/integration:js/admin-points-core.js';
/** 上一輪（548ec61：停用後重送不計點，但首次放行與人工審核放行仍各算 1 點） */
const PREV_REF = '548ec61:js/admin-points-core.js';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadOldCore(ref = OLD_REF) {
  try {
    const src = execFileSync('git', ['-C', repo, 'show', ref], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-oldcore-'));
    const file = path.join(dir, 'admin-points-core.cjs');
    fs.writeFileSync(file, src);
    return createRequire(import.meta.url)(file);
  } catch (_) {
    return null;
  }
}

function loadInputs(Core, range) {
  const s = range.start;
  const e = range.end;
  const month = `${range.year}-${String(range.month).padStart(2, '0')}`;
  const keys = {
    audit: `admin-points:audit3:${s}:${e}`,
    expenses: `admin-points:expenses2:${s}:${e}`,
    term: `admin-points:terminations1:${s}:${e}`,
    renew: `admin-points:renewals1:${s}:${e}`,
    dis: `admin-points:disable-credits5:${s}:${e}`,
    lvrV2: `lvr-credits-v2:${month}`,
    lvrLegacy: `lvr-backfill:${month}`
  };
  const J = (key) => JSON.parse(fs.readFileSync(REAL + key.replace(/:/g, '_') + '.json', 'utf8'));
  const lg = J(keys.lvrLegacy);
  return {
    range,
    audit: J(keys.audit),
    expenses: J(keys.expenses),
    term: J(keys.term),
    renew: J(keys.renew),
    dis: J(keys.dis),
    sb: JSON.parse(fs.readFileSync(REAL + 'payload-2026-11.json', 'utf8')),
    lvr: { ...J(keys.lvrV2), ok: true, version: 2, legacy: { ok: true, credits: lg.credits } }
  };
}

const auditFile = REAL + 'admin-points_audit3_2026-10-29_2026-11-28.json';
const OldCore = fs.existsSync(auditFile) ? loadOldCore() : null;
const PrevCore = fs.existsSync(auditFile) ? loadOldCore(PREV_REF) : null;
const caseOf = (r) => `${r.type}|${r.targetId}`;
const objTenantRecs = (res) =>
  res.people.flatMap((p) => p.records.filter((r) => r.item === 'obj' || r.item === 'tenant').map((r) => ({ ...r, who: p.name })));
const multiCases = (recs) => {
  const m = new Map();
  for (const r of recs) m.set(caseOf(r), (m.get(caseOf(r)) || 0) + 1);
  return [...m].filter(([, n]) => n > 1).map(([k]) => k);
};
/** 相對上一輪的統計（先跑，再由下一個測試寫進 .md） */
let vsPrev = null;

test('真實 2026-11：物件／房客同一案件同業績月最多計 1 點；相對 548ec61 只會變少', { skip: !(OldCore && PrevCore) && '缺真實資料或舊版 core' }, () => {
  const range = NewCore.perfMonthRange(2026, 11);
  const inputs = loadInputs(NewCore, range);
  const prevRes = PrevCore.computeMonthFromPayloads(structuredClone(inputs)).result;
  const newRes = NewCore.computeMonthFromPayloads(structuredClone(inputs)).result;
  const prevRecs = objTenantRecs(prevRes);
  const newRecs = objTenantRecs(newRes);
  assert.deepEqual(multiCases(newRecs), [], '新版同案件不得重複計點');
  const prevIds = new Set(prevRecs.map((r) => r.id));
  const newIds = new Set(newRecs.map((r) => r.id));
  assert.deepEqual(newRecs.filter((r) => !prevIds.has(r.id)), [], '新版不得多出計點紀錄');
  const dropped = prevRecs.filter((r) => !newIds.has(r.id));
  const prevMulti = multiCases(prevRecs);
  const prevBy = new Map(prevRes.people.map((p) => [p.name, p.month]));
  const perPerson = [];
  for (const p of newRes.people) {
    const pm = prevBy.get(p.name);
    assert.ok(pm, `${p.name} 上一輪也要有`);
    assert.ok(p.month.total <= pm.total, `${p.name} 不可比上一輪多`);
    for (const k of Object.keys(pm.counts)) {
      if (k !== 'obj' && k !== 'tenant') assert.equal(p.month.counts[k], pm.counts[k], `${p.name} ${k} 必須相同`);
    }
    if (p.month.total !== pm.total) perPerson.push({ name: p.name, prevTotal: pm.total, newTotal: p.month.total, delta: p.month.total - pm.total });
  }
  perPerson.sort((a, b) => a.delta - b.delta || a.name.localeCompare(b.name, 'zh-Hant'));
  vsPrev = {
    prevRef: PREV_REF,
    prevMultiCases: prevMulti.length,
    prevMultiObject: prevMulti.filter((k) => k.startsWith('object|')).length,
    prevMultiTenant: prevMulti.filter((k) => k.startsWith('tenant|')).length,
    newMultiCases: multiCases(newRecs).length,
    droppedRecords: dropped.length,
    droppedPoints: dropped.reduce((s, r) => s + (r.points || 0), 0),
    droppedObject: dropped.filter((r) => r.item === 'obj').length,
    droppedTenant: dropped.filter((r) => r.item === 'tenant').length,
    perPerson,
    dropped: dropped.map((r) => ({ who: r.who, type: r.type, targetId: r.targetId, status: r.status, time: r.time, points: r.points }))
  };
  fs.writeFileSync(OUT_DIR + 'impact-2026-11-vs-prev.json', JSON.stringify(vsPrev, null, 2) + '\n');
});

test('真實 2026-11：新版不會比舊版多算，只有 obj／tenant 變少，其他項目完全相同', { skip: !OldCore && '缺真實資料或舊版 core' }, () => {
  const range = NewCore.perfMonthRange(2026, 11);
  assert.deepEqual(OldCore.perfMonthRange(2026, 11), range);
  const inputs = loadInputs(NewCore, range);
  // 各自 deep clone，避免共用物件
  const oldRes = OldCore.computeMonthFromPayloads(structuredClone(inputs)).result;
  const newRes = NewCore.computeMonthFromPayloads(structuredClone(inputs)).result;

  const oldBy = new Map(oldRes.people.map((p) => [p.name, p]));
  const newBy = new Map(newRes.people.map((p) => [p.name, p]));
  assert.deepEqual([...newBy.keys()].sort(), [...oldBy.keys()].sort(), '人員名單相同');
  assert.ok(oldRes.people.length > 0);

  const impact = [];
  for (const [name, o] of oldBy) {
    const n = newBy.get(name);
    const om = o.month;
    const nm = n.month;
    for (const k of Object.keys(om.counts)) {
      if (k === 'obj' || k === 'tenant') {
        assert.ok(nm.counts[k] <= om.counts[k], `${name} ${k} 不可變多`);
      } else {
        assert.equal(nm.counts[k], om.counts[k], `${name} ${k} 必須相同`);
      }
    }
    assert.deepEqual(Object.keys(nm.counts).sort(), Object.keys(om.counts).sort());
    // T-252：行政QA 已移除，新版 qa 一律 0、manualPoints／manualCounts 不再有「行政QA」鍵；其餘人工計點必須相同
    assert.equal(nm.qa, 0, `${name} qa 必須為 0（T-252）`);
    for (const f of ['manual', 'adjust']) assert.deepEqual(nm[f], om[f], `${name} ${f} 必須相同`);
    const noQa = (obj) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => k !== '行政QA'));
    assert.ok(!('行政QA' in nm.manualPoints) && !('行政QA' in nm.manualCounts), `${name} 不可有行政QA 人工計點`);
    assert.deepEqual(nm.manualPoints, noQa(om.manualPoints));
    assert.deepEqual(nm.manualCounts, noQa(om.manualCounts));
    assert.ok(nm.total <= om.total, `${name} 總點不可變多`);
    // 非物件／房客的計點紀錄逐筆相同
    const other = (p) => p.records.filter((r) => r.item !== 'obj' && r.item !== 'tenant');
    assert.deepStrictEqual(other(n), other(o), `${name} 其他紀錄相同`);
    impact.push({
      name,
      oldTotal: om.total,
      newTotal: nm.total,
      delta: nm.total - om.total,
      obj: { old: om.counts.obj, new: nm.counts.obj },
      tenant: { old: om.counts.tenant, new: nm.counts.tenant }
    });
  }
  impact.sort((a, b) => a.delta - b.delta || a.name.localeCompare(b.name, 'zh-Hant'));

  fs.writeFileSync(OUT_DIR + 'impact-2026-11.json', JSON.stringify(impact, null, 2) + '\n');
  const changed = impact.filter((r) => r.delta !== 0 || r.obj.old !== r.obj.new || r.tenant.old !== r.tenant.new);
  const sum = (f) => changed.reduce((s, r) => s + f(r), 0);
  const md = [
    `# 2026-11 業績月（${range.start}～${range.end}）物件／房客停用後重送不計點＋同案件首次／人工審核放行合計只算 1 點：影響（相對原始舊規則 origin/preview/integration）`,
    '',
    `有差異 ${changed.length} 人／共 ${impact.length} 人；總點差 ${sum((r) => r.delta)}（物件 ${sum((r) => r.obj.new - r.obj.old)} 件、房客 ${sum((r) => r.tenant.new - r.tenant.old)} 件）`,
    '',
    '| 姓名 | 舊總點 | 新總點 | 差 | 物件 舊→新 | 房客 舊→新 |',
    '|---|---:|---:|---:|---|---|',
    ...changed.map((r) => `| ${r.name} | ${r.oldTotal} | ${r.newTotal} | ${r.delta} | ${r.obj.old}→${r.obj.new} | ${r.tenant.old}→${r.tenant.new} |`),
    ''
  ];
  if (vsPrev) {
    const v = vsPrev;
    md.push(
      `## 相對上一輪（548ec61：首次放行與人工審核放行各算 1 點）`,
      '',
      `上一輪同案件重複計點 ${v.prevMultiCases} 件（物件 ${v.prevMultiObject}、房客 ${v.prevMultiTenant}）→ 本輪 ${v.newMultiCases} 件；又少 ${v.droppedRecords} 筆、${v.droppedPoints} 點（物件 ${v.droppedObject}、房客 ${v.droppedTenant}），影響 ${v.perPerson.length} 人（明細見 impact-2026-11-vs-prev.json）`,
      '',
      '| 姓名 | 上一輪總點 | 本輪總點 | 差 |',
      '|---|---:|---:|---:|',
      ...v.perPerson.map((r) => `| ${r.name} | ${r.prevTotal} | ${r.newTotal} | ${r.delta} |`),
      ''
    );
  }
  fs.writeFileSync(OUT_DIR + 'impact-2026-11.md', md.join('\n'));
});
