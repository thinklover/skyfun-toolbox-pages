import fs from 'node:fs';
import Core from '/workspace/admin-points-monthly/worker/shared/admin-points-core.js';
import { runMonthlyPoints, cacheKeys } from '/workspace/admin-points-monthly/worker/shared/admin-points-monthly.js';
const D = '/workspace/admin-points-monthly/real/';
const range = Core.perfMonthRange(2026, 11);
const k = cacheKeys(range);
const file = (key) => D + key.replace(/:/g, '_') + '.json';
const seed = new Map(Object.entries(k).map(([n, key]) => [key, fs.readFileSync(file(key), 'utf8')]));
const payload = JSON.parse(fs.readFileSync(D + 'payload-2026-11.json', 'utf8'));
const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push(String(url));
  if (!String(url).startsWith('https://x.supabase.co/')) throw new Error('blocked ' + url);
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
};
const kv = { async get(key) { return seed.has(key) ? seed.get(key) : null; }, async put() { throw new Error('KV put in dry'); } };
const env = { ARREARS_KV: kv, SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE: 'fake' };
const out = await runMonthlyPoints(env, { scheduledTime: Date.UTC(2026, 11, 9, 1, 0), month: '2026-11', dry: true });
console.log('state', out.state, 'gaps', JSON.stringify(out.gaps), 'notes', out.notes.length, 'people', out.peopleCount, 'rows', out.rows.length, 'skipped', out.skipped.length);

// 前端 load() 原流程逐步（照 js/admin-points.js load()）
const J = (key) => ({ ...JSON.parse(seed.get(key)), cached: true });
const audit = J(k.audit), expenses = J(k.expenses), term = J(k.term), renew = J(k.renew), dis = J(k.dis);
const v2 = { ...JSON.parse(seed.get(k.lvrV2)), ok: true, version: 2 };
const lg = JSON.parse(seed.get(k.lvrLegacy));
const legacy = { ok: true, month: '2026-11', start: range.start, end: range.end, credits: lg.credits, checkedIds: lg.checkedIds || Object.keys(lg.checked || {}), skyfunCalls: 0, finishedAt: lg.finishedAt, done: true, empty: false };
const lvrBf = { ...v2, legacy };
const excludedStaff = new Set();
const sb = Core.stripExcluded(payload); sb.excluded.forEach((n) => excludedStaff.add(n));
const rowsOf = (p) => Core.dropExcludedRows(Core.rowsFromPayload(p), excludedStaff);
const lvrRowsOf = (payloadX) => { const r = payloadX?.start && payloadX?.end ? { start: payloadX.start, end: payloadX.end } : null; const a = (payloadX && Number(payloadX.version) === 2 && !payloadX.empty && Array.isArray(payloadX.contracts)) ? Core.lvrCreditsFromContracts(payloadX.contracts || [], r) : []; const b = payloadX?.legacy ? Core.lvrProdOnlyRows(payloadX.legacy) : []; return a.concat(b); };
const res = Core.computePoints(rowsOf(audit), { start: range.start, end: range.end, staff: sb.staff || [], exclude: sb.excluded, manual: sb.manual || [], opinions: sb.opinions || [], expenses: rowsOf(expenses), terminations: rowsOf(term), renewals: rowsOf(renew), lvrBackfill: Core.dropExcludedRows(lvrRowsOf(lvrBf), excludedStaff), ...Core.disableCreditOpts(dis, sb.excluded) });
const ref = new Map(res.people.filter((p) => p.group === '行政' && p.kind !== '工讀生').map((p) => [p.name, p.month.total]));
const got = new Map(out.rows.map((r) => [r.name, r.points]));
let diff = 0;
for (const [n, v] of ref) if (got.get(n) !== v) { diff++; console.log('DIFF', n, v, got.get(n)); }
for (const n of got.keys()) if (!ref.has(n)) { diff++; console.log('EXTRA', n); }
console.log('compared', ref.size, 'people; diffs', diff, '; fetch calls', calls.length, 'all supabase:', calls.every((u) => u.startsWith('https://x.supabase.co/')));
const people = res.people.filter((p) => p.group === '行政' && p.kind !== '工讀生');
const stat = (p) => { const s = (payload.staff || []).find((x) => x.name === p.name) || {}; return `${p.name}|${s.region || ''}|${s.office || ''}|${p.month.total}|auto${p.month.auto} qa${p.month.qa} manual${p.month.manual}`; };
const rows = people.filter((p) => { const s = (payload.staff || []).find((x) => x.name === p.name) || {}; return /台中|彰化/.test(s.region || ''); }).map(stat);
console.log(rows.join('\n'));
