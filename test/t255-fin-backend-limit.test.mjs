// T-255：財會後台 fin_report_bo_list 載入上限由 300 改為 500（資料庫上限），達上限時提示（node --test）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const require = createRequire(import.meta.url);
const dash = readFileSync(path.join(root, 'admin', 'fin-report-dashboard.html'), 'utf8');
const indexHtml = readFileSync(path.join(root, 'index.html'), 'utf8');
const HINT = '（已達載入上限 500 筆，更舊的案件可能未顯示）';

/* ===== 靜態檢查 ===== */
test('後台 fin_report_bo_list 使用 p_limit: 500，不再是 300', () => {
  const calls = dash.match(/boRpc\('fin_report_bo_list',\s*\{[^}]*\}\)/g) || [];
  assert.ok(calls.length >= 1, '有 fin_report_bo_list 呼叫');
  for (const c of calls) {
    assert.match(c, /p_limit:\s*500\b/, c);
    assert.ok(!/p_limit:\s*300\b/.test(c), c);
  }
  assert.ok(!/fin_report_bo_list',\s*\{\s*p_limit:\s*300/.test(dash));
});

test('後台達上限提示文字存在', () => {
  assert.match(dash, /已達載入上限 ' \+ FIN_BO_LIST_LIMIT \+ ' 筆，更舊的案件可能未顯示/);
  assert.match(dash, /const FIN_BO_LIST_LIMIT = 500;/);
});

test('index.html 兩處後台連結帶 -t255，舊版號已移除', () => {
  /* T-126：後台加案件歷程，版號再加 -t126h1 */
  const hits = indexHtml.match(/\.\/admin\/fin-report-dashboard\.html\?v=20261222-fin4-r2all1-t255(-t126h1)?"/g) || [];
  assert.equal(hits.length, 2);
  assert.ok(!indexHtml.includes('fin-report-dashboard.html?v=20261222-fin4-r2all1"'));
});

/* ===== 後台 DOM（有 jsdom 才跑；JSDOM_PATH 可指定） ===== */
const JSDOM_PATH = process.env.JSDOM_PATH || '/workspace/t232-trust-rent-acl/testdeps/node_modules/jsdom';
let JSDOM = null;
try { JSDOM = require(JSDOM_PATH).JSDOM; } catch (_) { try { JSDOM = require('jsdom').JSDOM; } catch (__) { JSDOM = null; } }

const STATUSES = ['submitted', 'resubmitted', 'processing', 'rejected', 'closed'];
const TYPE = '一般宅金流相關(進件、解約)';
function mkRows(n) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const id = 1000 + n - i; /* 避開下方手動指定的 #65 */
    rows.push({
      id, createdAt: new Date(Date.UTC(2026, 11, 28) - i * 60000).toISOString(),
      status: STATUSES[i % STATUSES.length], rejectReason: '', issueType: TYPE,
      userName: '員' + id, fullName: '員工' + id, office: '中一處',
      payload: { address: '台中市北區測試路' + id + '號' }, files: [], lineRecipients: 1, lineError: ''
    });
  }
  return rows;
}

async function boot(sampleRows) {
  const stripped = dash.replace(/<script[^>]+src="[^"]+"[^>]*><\/script>/g, '').replace(/<link[^>]+>/g, '');
  const scriptMatch = stripped.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'admin inline script exists');
  const dom = new JSDOM(stripped.replace(/<script>[\s\S]*?<\/script>/, ''), { url: 'https://toolbox.test/admin/fin-report-dashboard.html', runScripts: 'outside-only' });
  const w = dom.window;
  const calls = [];
  w.SKYFUN_SUPABASE = { url: 'https://mock.supabase.co', anonKey: 'anon' };
  w.localStorage.setItem('skyfun-toolbox-auth-supabase-v1', JSON.stringify({ supabaseToken: 'TOK' }));
  w.supabase = { createClient: () => ({ rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === 'fin_report_bo_gate_view') return { data: { ok: true, name: '財務人員', readOnly: false }, error: null };
    if (name === 'fin_report_bo_list') {
      const lim = Math.max(1, Math.min(args && args.p_limit != null ? args.p_limit : 200, 500));
      return { data: { ok: true, rows: sampleRows.slice(0, lim), readOnly: false }, error: null };
    }
    if (name === 'fin_report_bo_line_list') return { data: { ok: true, rows: [] }, error: null };
    return { data: { ok: true }, error: null };
  } }) };
  w.eval(readFileSync(path.join(root, 'js', 'fin-addr-merge.js'), 'utf8'));
  w.eval(scriptMatch[1]);
  await new Promise((r) => setTimeout(r, 200));
  return { w, doc: w.document, calls };
}
const shownIds = (doc) => new Set([...doc.querySelectorAll('#rows [data-fin-single-row]')].map((x) => x.getAttribute('data-fin-single-row')));

test('後台 DOM：355 筆全部載入，各狀態都在清單內（含第 301 筆以後的 resubmitted），未達上限不提示', { skip: !JSDOM }, async () => {
  const rows = mkRows(355);
  rows[310] = Object.assign({}, rows[310], { id: 65, status: 'resubmitted', payload: { address: '新北市八里區文昌六街32號八樓' } });
  const { doc, calls } = await boot(rows);
  const listCall = calls.find((c) => c.name === 'fin_report_bo_list');
  assert.ok(listCall, '有呼叫 fin_report_bo_list');
  assert.equal(listCall.args.p_limit, 500);
  const ids = shownIds(doc);
  assert.equal(ids.size, 355, '355 筆都顯示');
  assert.ok(ids.has('65'), '#65 文昌六街（resubmitted，第 311 筆）有顯示');
  const statusOf = new Map(rows.map((r) => [String(r.id), r.status]));
  for (const st of STATUSES) {
    assert.ok([...ids].some((id) => statusOf.get(id) === st), st + ' 案件有顯示');
  }
  const msg = doc.getElementById('msg').textContent;
  assert.match(msg, /共 355 筆/);
  assert.ok(!msg.includes('已達載入上限'), '未達上限不提示');
});

test('後台 DOM：回傳達 500 筆時清單訊息後加上限提示', { skip: !JSDOM }, async () => {
  const { doc } = await boot(mkRows(520));
  assert.equal(shownIds(doc).size, 500);
  const msg = doc.getElementById('msg').textContent;
  assert.match(msg, /共 500 筆/);
  assert.ok(msg.endsWith(HINT), msg);
});
