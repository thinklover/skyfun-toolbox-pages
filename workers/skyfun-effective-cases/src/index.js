/**
 * 各地區有效件數。
 * 只讀 skyfun-mgr-report 已經寫進 KV 的合約快照，不登入公司系統，
 * 避免和每天 08:00 起更新的管報排程搶同一組登入。
 * 本 Worker 每天台北 08:00（UTC 00:00）把各縣市件數彙總到自己的 key。
 */

import { summarize } from './count.js';

var META_KEY = 'mgr-report:contracts:meta';
var OUT_KEY = 'effective-cases:latest';

function partKey(version, index) {
  return 'mgr-report:contracts:v:' + version + ':' + index;
}

function allowedOrigins(env) {
  var list = String(env.ALLOWED_ORIGINS || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  return list.length ? list : [
    'https://toolbox.skyfunsystem.com',
    'https://skyfun-toolbox-preview.pages.dev',
    'http://127.0.0.1:8080',
    'http://localhost:8080'
  ];
}

function json(data, request, env, status) {
  var origin = request.headers.get('Origin') || '';
  var headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  if (allowedOrigins(env).indexOf(origin) >= 0) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  headers.set('Cache-Control', 'public, max-age=300');
  return new Response(JSON.stringify(data), { status: status || 200, headers: headers });
}

async function kvGet(env, key) {
  if (!env.MGR_REPORT_KV) return null;
  var raw = await env.MGR_REPORT_KV.get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function rowsHaveEscrow(rows) {
  var list = Array.isArray(rows) ? rows : [];
  if (!list.length) return false;
  var step = Math.max(1, Math.floor(list.length / 30));
  for (var i = 0; i < list.length; i += step) {
    if (list[i] && Object.prototype.hasOwnProperty.call(list[i], 'mg')) return true;
  }
  var last = list[list.length - 1];
  return !!(last && Object.prototype.hasOwnProperty.call(last, 'mg'));
}

async function readContractRows(env, meta) {
  var rows = [];
  var parts = Number(meta && meta.parts) || 0;
  var version = meta && meta.version;
  if (!version || parts < 1) return rows;
  for (var i = 0; i < parts; i++) {
    var part = await kvGet(env, partKey(version, i));
    if (Array.isArray(part)) rows = rows.concat(part);
  }
  return rows;
}

async function buildSummary(env) {
  var meta = await kvGet(env, META_KEY);
  if (!meta || !meta.version) {
    return { ok: false, error: '無資料', total: 0, regions: [], other: [] };
  }
  var rows = await readContractRows(env, meta);
  if (!rowsHaveEscrow(rows)) {
    return { ok: false, error: '無資料', total: 0, regions: [], other: [] };
  }
  var summary = summarize(rows, meta);
  summary.computedAt = new Date().toISOString();
  return summary;
}

async function refresh(env) {
  var summary = await buildSummary(env);
  if (env.MGR_REPORT_KV && summary && summary.ok) {
    await env.MGR_REPORT_KV.put(OUT_KEY, JSON.stringify(summary));
  }
  return summary;
}

async function latest(env) {
  var cached = await kvGet(env, OUT_KEY);
  if (cached && cached.ok && cached.ruleVersion === 3) return cached;
  return refresh(env);
}

export default {
  async fetch(request, env) {
    var url = new URL(request.url);
    var path = url.pathname.replace(/\/$/, '') || '/';
    if (request.method === 'OPTIONS') return json({ ok: true }, request, env);
    if (request.method === 'GET' && path === '/') {
      return json({ ok: true, service: 'skyfun-effective-cases' }, request, env);
    }
    if (request.method === 'GET' && path === '/api/effective-cases') {
      try {
        var data = await latest(env);
        return json(data, request, env, data && data.ok ? 200 : 404);
      } catch (err) {
        console.log(JSON.stringify({ tag: 'effective-cases', phase: 'read', error: String(err && err.message || err) }));
        return json({ ok: false, error: '無資料' }, request, env, 500);
      }
    }
    return json({ ok: false, error: '找不到' }, request, env, 404);
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil((async function () {
      try {
        var summary = await refresh(env);
        console.log(JSON.stringify({
          tag: 'effective-cases',
          phase: 'cron',
          ok: !!(summary && summary.ok),
          total: summary && summary.total || 0,
          computedAt: summary && summary.computedAt || null
        }));
      } catch (err) {
        console.log(JSON.stringify({ tag: 'effective-cases', phase: 'cron', ok: false, error: String(err && err.message || err) }));
      }
    })());
  }
};
