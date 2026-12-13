/**
 * Regression（唯讀、不連網）：真實 2026-11 業績月資料，比對舊版 core（origin/preview/integration）與新版 core。
 * 只允許物件／房客件數變少，其他項目欄位完全相同；新版總點不得多於舊版。
 * 另輸出 /workspace/disable-resub-20261213/impact-2026-11.json／.md。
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
const OLD_REF = 'origin/preview/integration:js/admin-points-core.js';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadOldCore() {
  try {
    const src = execFileSync('git', ['-C', repo, 'show', OLD_REF], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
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
    for (const f of ['qa', 'manual', 'adjust']) assert.deepEqual(nm[f], om[f], `${name} ${f} 必須相同`);
    assert.deepEqual(nm.manualPoints, om.manualPoints);
    assert.deepEqual(nm.manualCounts, om.manualCounts);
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
    `# 2026-11 業績月（${range.start}～${range.end}）物件／房客停用後重新送審不再計點：影響`,
    '',
    `有差異 ${changed.length} 人／共 ${impact.length} 人；總點差 ${sum((r) => r.delta)}（物件 ${sum((r) => r.obj.new - r.obj.old)} 件、房客 ${sum((r) => r.tenant.new - r.tenant.old)} 件）`,
    '',
    '| 姓名 | 舊總點 | 新總點 | 差 | 物件 舊→新 | 房客 舊→新 |',
    '|---|---:|---:|---:|---|---|',
    ...changed.map((r) => `| ${r.name} | ${r.oldTotal} | ${r.newTotal} | ${r.delta} | ${r.obj.old}→${r.obj.new} | ${r.tenant.old}→${r.tenant.new} |`),
    ''
  ].join('\n');
  fs.writeFileSync(OUT_DIR + 'impact-2026-11.md', md);
});
