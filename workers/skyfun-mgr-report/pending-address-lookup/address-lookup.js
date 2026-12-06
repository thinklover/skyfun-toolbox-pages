/**
 * 待核准：管報 Worker 新增唯讀端點 GET /api/mgr-report/address-lookup?q=地址
 * 給客訴回報用「地址」帶出媒合編號、代管業務、縣市、期數、處所。
 * 任何已登入的工具箱使用者（含行政）都能查；只回傳這五個欄位＋合約類型／狀態／起迄日，不含房東房客姓名。
 * 資料來源：KV 裡既有的合約清單（mgr-report:contracts:*），不另外打公司系統。
 *
 * 使用方式（需處長核准後才部署 Worker）：
 *   1. 把本檔複製成 workers/skyfun-mgr-report/src/address-lookup.js
 *   2. worker.js 頂端加：import { handleAddressLookup } from './address-lookup.js';
 *   3. worker.js 的 handle() 裡，緊接在 `if (!path.startsWith('/api/mgr-report')) return ...` 之後、`var auth = await authorize(...)` 之前加：
 *        if (request.method === 'GET' && path === '/api/mgr-report/address-lookup') {
 *          return handleAddressLookup(request, env, { sessionUser: sessionUser, kvGet: kvGet, readParts: readParts, partKey: partKey, KEY: KEY, json: json });
 *        }
 */
import ComplaintAddressMatch from '../../../js/complaint-address-match.js';

var cache = { version: '', rows: null };

export async function handleAddressLookup(request, env, deps) {
  var user = await deps.sessionUser(request, env);
  if (!user) return deps.json({ ok: false, error: '請先登入工具箱' }, request, env, 401);
  var q = new URL(request.url).searchParams.get('q') || '';
  if (!q.trim()) return deps.json({ ok: false, error: '請輸入地址' }, request, env, 400);
  var meta = await deps.kvGet(env, deps.KEY.meta);
  if (!meta) return deps.json({ ok: true, items: [], message: '合約資料尚未建立' }, request, env);
  if (!cache.rows || cache.version !== meta.version) {
    cache = { version: meta.version, rows: await deps.readParts(env, meta.version, meta.parts || 0, deps.partKey) };
  }
  var res = ComplaintAddressMatch.search(cache.rows, q, { limit: 30 });
  return deps.json({ ok: res.ok, items: res.items, exactFloor: !!res.exactFloor, error: res.error || undefined, fetchedAt: meta.fetchedAt }, request, env);
}
