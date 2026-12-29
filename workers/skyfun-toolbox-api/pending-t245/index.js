var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/util.js
var JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
function reply(status, obj, extraHeaders) {
  return new Response(JSON.stringify(obj), { status, headers: Object.assign({}, JSON_HEADERS, extraHeaders || {}) });
}
__name(reply, "reply");
var CONFIG_ERROR = "\u4F3A\u670D\u5668\u5C1A\u672A\u8A2D\u5B9A SUPABASE_URL\uFF0FSUPABASE_ANON_KEY";
function supabaseConfig(env) {
  const url = String(env && env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const key = String(env && env.SUPABASE_ANON_KEY || "").trim();
  return url && key ? { url, key } : null;
}
__name(supabaseConfig, "supabaseConfig");

// src/crm-complaints.js
var SHEET_ID = "1bWcgE1Fm_W2BKLqbwvhmEmQId5vJ1FWvMwZMb1QrqD4";
var SHEET_NAME = "2026\u696D\u52D9\u9867\u95DC\u8868";
var TABS = ["A\u53F0\u5317", "B\u65B0\u5317", "C\u6843\u5712", "G\u57FA\u9686", "Q\u5B9C\u862D", "D\u53F0\u4E2D", "L\u5F70\u5316", "P\u5357\u6295", "H\u7AF9\u5E02", "J\u7AF9\u7E23", "E\u53F0\u5357", "I\u5609\u7FA9", "F\u9AD8\u96C4"];
var CACHE_MS = 10 * 60 * 1e3;
var FETCH_TIMEOUT_MS = 15e3;
var memo = null;
function tabUrl(tab) {
  return "https://docs.google.com/spreadsheets/d/" + SHEET_ID + "/gviz/tq?tqx=out:csv&sheet=" + encodeURIComponent(tab);
}
__name(tabUrl, "tabUrl");
function parseCsv(text) {
  const s = String(text == null ? "" : text).replace(/^\ufeff/, "");
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
__name(parseCsv, "parseCsv");
function clip(v, max) {
  const t = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "\u2026" : t;
}
__name(clip, "clip");
var CLOSED_VALUES = ["TRUE", "\u2713", "\u2714", "\u2611", "\u2705", "1", "\u662F", "Y", "YES", "\u5DF2\u7D50\u6848"];
function isClosed(v) {
  const t = String(v == null ? "" : v).replace(/[\s\uFE0E\uFE0F]+/g, "").toUpperCase();
  return CLOSED_VALUES.indexOf(t) >= 0;
}
__name(isClosed, "isClosed");
function isForce(params) {
  return ["refresh", "force"].some((k) => {
    const v = String(params.get(k) || "").trim().toLowerCase();
    return v === "1" || v === "true";
  });
}
__name(isForce, "isForce");
function openRowsOf(tab, csvText) {
  const rows = parseCsv(csvText);
  let scanned = 0;
  const open = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const addr = clip(r[5], 120);
    if (!addr) continue;
    scanned++;
    if (isClosed(r[0])) continue;
    open.push({
      tab,
      date: clip(r[1], 20),
      address: addr,
      category: clip(r[6], 40),
      content: clip(r[7], 160),
      level: clip(r[8], 10),
      agent: clip(r[2], 20),
      office: clip(r[9], 20),
      manager: clip(r[10], 20),
      owner: clip(r[11], 20)
    });
  }
  return { scanned, open };
}
__name(openRowsOf, "openRowsOf");
async function fetchText(url, fetchImpl, refresh) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS) : 0;
  const opts = { signal: ctl ? ctl.signal : void 0 };
  if (refresh) {
    url += "&_=" + Date.now();
    opts.cf = { cacheTtl: 0, cacheEverything: false };
    opts.cache = "no-store";
  } else {
    opts.cf = { cacheTtl: 600, cacheEverything: true };
  }
  try {
    let res;
    try {
      res = await fetchImpl(url, opts);
    } catch (e) {
      if (!opts.cache || !/cache/i.test(String(e && e.message))) throw e;
      delete opts.cache;
      res = await fetchImpl(url, opts);
    }
    const ct = String(res.headers && res.headers.get ? res.headers.get("content-type") || "" : "");
    const body = await res.text();
    if (!res.ok) return { ok: false, status: res.status };
    if (ct.indexOf("text/csv") < 0 && /<html/i.test(body.slice(0, 500))) return { ok: false, status: res.status, html: true };
    return { ok: true, body };
  } catch (e) {
    return { ok: false, status: 0 };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
__name(fetchText, "fetchText");
async function loadComplaints(fetchImpl, opts) {
  const f = fetchImpl || fetch;
  const refresh = !!(opts && opts.refresh);
  const texts = await Promise.all(TABS.map((t) => fetchText(tabUrl(t), f, refresh)));
  const first = texts[0] && texts[0].ok ? texts[0].body : null;
  const tabs = [];
  let scanned = 0;
  let open = [];
  TABS.forEach((t, i) => {
    const r = texts[i];
    if (!r || !r.ok) {
      tabs.push({ tab: t, ok: false, error: r && r.html ? "\u6C92\u6709\u8B80\u53D6\u6B0A\u9650" : "\u8B80\u53D6\u5931\u6557" + (r && r.status ? "\uFF08" + r.status + "\uFF09" : "") });
      return;
    }
    if (i > 0 && first != null && r.body === first) {
      tabs.push({ tab: t, ok: false, error: "\u627E\u4E0D\u5230\u5206\u9801" });
      return;
    }
    const o = openRowsOf(t, r.body);
    scanned += o.scanned;
    open = open.concat(o.open);
    tabs.push({ tab: t, ok: true, scanned: o.scanned, open: o.open.length });
  });
  const okTabs = tabs.filter((t) => t.ok).length;
  return {
    ok: okTabs > 0,
    source: SHEET_NAME,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    scanned,
    openCount: open.length,
    partial: okTabs < TABS.length,
    tabs,
    items: open,
    error: okTabs ? "" : "\u8B80\u4E0D\u5230\u9867\u95DC\u8868\uFF08\u53EF\u80FD\u5DF2\u53D6\u6D88\u300C\u77E5\u9053\u9023\u7D50\u8005\u53EF\u6AA2\u8996\u300D\uFF09"
  };
}
__name(loadComplaints, "loadComplaints");
async function hasScope(token, cfg, fetchImpl) {
  const url = cfg.url;
  const key = cfg.key;
  try {
    const res = await (fetchImpl || fetch)(url + "/rest/v1/rpc/escrow_handover_list", {
      method: "POST",
      headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ p_token: token })
    });
    if (!res.ok) return false;
    const j = await res.json();
    return !!(j && j.ok === true);
  } catch (e) {
    return false;
  }
}
__name(hasScope, "hasScope");
function _resetMemo() {
  memo = null;
}
__name(_resetMemo, "_resetMemo");
async function handle(request, env, deps) {
  const d = deps || {};
  if (request.method !== "GET") return reply(405, { ok: false, error: "\u53EA\u63A5\u53D7 GET" });
  const m = String(request.headers.get("Authorization") || "").match(/^Bearer\s+(\S{8,400})$/);
  if (!m) return reply(401, { ok: false, error: "\u8ACB\u5148\u767B\u5165\u5DE5\u5177\u7BB1" });
  const cfg = supabaseConfig(env);
  if (!cfg) return reply(500, { ok: false, error: CONFIG_ERROR });
  if (!await hasScope(m[1], cfg, d.authFetch)) return reply(403, { ok: false, error: "\u7121\u6B0A\u9650\u6AA2\u8996\uFF08\u50C5\u8655\u9577\u4EE3\u7BA1\u6848\u4EF6\u79FB\u8F49\u53EF\u7528\uFF09" });
  const refresh = isForce(new URL(request.url).searchParams);
  const now = Date.now();
  if (!refresh && memo && now - memo.at < CACHE_MS) return reply(200, Object.assign({ cached: true }, memo.data));
  const data = await loadComplaints(d.sheetFetch, { refresh });
  if (data.ok) memo = { at: now, data };
  return reply(data.ok ? 200 : 502, data);
}
__name(handle, "handle");

// src/subsidy-notices.js
var NOTICE_TYPES = ["\u9000\u4EF6\u901A\u77E5", "\u88DC\u4EF6\u901A\u77E5"];
var DONE_STATUS = "\u5DF2\u5B8C\u6210\u7533\u8ACB";
var SCHEMA_VERSION = 1;
var FORBIDDEN_ERROR = "\u7121\u6B0A\u9650\u6AA2\u8996\uFF08\u50C5\u884C\u653F\u5C08\u5340\u4EBA\u54E1\uFF09";
var UPSTREAM_TIMEOUT_MS = 1e4;
var MOCK_SYNCED_AT = "2026-12-17T01:30:00.000Z";
var TYPE_ALIASES = {
  fix: { code: "fix", label: "\u88DC\u4EF6\u901A\u77E5" },
  "\u88DC\u4EF6\u901A\u77E5": { code: "fix", label: "\u88DC\u4EF6\u901A\u77E5" },
  rejection: { code: "rejection", label: "\u9000\u4EF6\u901A\u77E5" },
  "\u9000\u4EF6\u901A\u77E5": { code: "rejection", label: "\u9000\u4EF6\u901A\u77E5" }
};
function normCounty(v) {
  return String(v == null ? "" : v).trim().replace(/台/g, "\u81FA");
}
__name(normCounty, "normCounty");
function sanitizeCounty(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s || s.length > 10 || !/^[一-鿿]+$/.test(s)) return "";
  return normCounty(s);
}
__name(sanitizeCounty, "sanitizeCounty");
function sanitizeType(v) {
  const s = String(v == null ? "" : v).trim();
  return Object.prototype.hasOwnProperty.call(TYPE_ALIASES, s) ? TYPE_ALIASES[s] : null;
}
__name(sanitizeType, "sanitizeType");
function pendingOf(item) {
  if (item && typeof item.has_pending_fix === "boolean") return item.has_pending_fix;
  return !!(item && item.fix_failed === true);
}
__name(pendingOf, "pendingOf");
function isUnknownFixNotice(item) {
  if (!item || typeof item !== "object") return false;
  if (String(item.type || "").trim() !== "\u88DC\u4EF6\u901A\u77E5") return false;
  return item.fix_failed !== true && item.fix_failed !== false;
}
__name(isUnknownFixNotice, "isUnknownFixNotice");
function filterNotices(items, county, typeLabel) {
  const want = county ? normCounty(county) : "";
  const wantType = typeLabel ? String(typeLabel).trim() : "";
  return (Array.isArray(items) ? items : []).filter((it) => {
    if (!it || typeof it !== "object") return false;
    const t = String(it.type || "").trim();
    if (NOTICE_TYPES.indexOf(t) < 0) return false;
    if (wantType && t !== wantType) return false;
    if (isUnknownFixNotice(it)) return false;
    if (String(it.status || "").trim() === DONE_STATUS && !pendingOf(it)) return false;
    if (want && normCounty(it.county) !== want) return false;
    return true;
  });
}
__name(filterNotices, "filterNotices");
function cleanReason(s) {
  if (s === null || s === void 0) return null;
  let r = String(s).replace(/[\s，,。.；;、]*如有疑問[\s\S]*$/, "").replace(/[\s，,。.；;、]*如有問題[\s\S]*$/, "").replace(/\s*[\r\n]+\s*/g, " ").trim().replace(/[，,。；;、\s]+$/, "");
  if (!r) return null;
  if (r.length > 800) r = r.slice(0, 800);
  return r;
}
__name(cleanReason, "cleanReason");
function str(v, max) {
  if (v == null) return "";
  return String(v).slice(0, max || 500);
}
__name(str, "str");
function normalizeItem(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const typeCode = str(r.type_code, 20).trim();
  let type = str(r.type, 20).trim();
  if (!type && TYPE_ALIASES[typeCode] && TYPE_ALIASES[typeCode].code === typeCode) type = TYPE_ALIASES[typeCode].label;
  const out = {
    case_no: str(r.case_no, 40),
    applicant_name: str(r.applicant_name, 60),
    county: normCounty(str(r.county, 20)),
    county_source: str(r.county_source, 40),
    type,
    type_code: typeCode,
    status: str(r.status, 40).trim(),
    fix_failed: r.fix_failed === true ? true : r.fix_failed === false ? false : null,
    /* T-206：先清理再截長度（維持字串型別：空 → ''） */
    reason: cleanReason(r.reason) || "",
    contact: str(r.contact, 500),
    received_at: r.received_at ? str(r.received_at, 40) : null,
    link: str(r.link, 2e3)
  };
  if (typeof r.has_pending_fix === "boolean") out.has_pending_fix = r.has_pending_fix;
  return out;
}
__name(normalizeItem, "normalizeItem");
function normalizeUpstream(data) {
  const obj = data && typeof data === "object" && !Array.isArray(data) ? data : null;
  const arr = Array.isArray(data) ? data : obj && Array.isArray(obj.items) ? obj.items : [];
  const generated = obj && obj.generated_at ? str(obj.generated_at, 40) : null;
  const synced = obj && obj.last_synced_at ? str(obj.last_synced_at, 40) : generated;
  const sv = obj && Number.isFinite(obj.schema_version) ? obj.schema_version : SCHEMA_VERSION;
  return { items: arr.map(normalizeItem), last_synced_at: synced, generated_at: generated, schema_version: sv };
}
__name(normalizeUpstream, "normalizeUpstream");
var MOCK_ITEMS = [
  {
    case_no: "115I049713",
    applicant_name: "\u6E2C\u8A66\u7532",
    county: "\u6843\u5712\u5E02",
    county_source: "subject",
    type: "\u88DC\u4EF6\u901A\u77E5",
    type_code: "fix",
    status: "\u5F85\u88DC\u4EF6",
    fix_failed: true,
    has_pending_fix: true,
    reason: "\u5C1A\u7F3A\uFF1A\u65B0\u79DF\u7D04\uFF0C\u9700\u65BC\u79DF\u7D04\u5230\u671F3\u500B\u6708\u5167\u88DC\u4EF6",
    contact: "03-0000-0000\uFF08\u7BC4\u4F8B\uFF09",
    received_at: "2026-12-16T02:15:00.000Z",
    link: "https://example.com/mail/115I049713"
  },
  {
    /* 補件結果未知 → 必須被過濾掉（補件結果未知不列入）；「台」南市仍用來測台／臺正規化時應被排除 */
    case_no: "115I000102",
    applicant_name: "\u738B\u5C0F\u660E\uFF08\u7BC4\u4F8B\uFF09",
    county: "\u53F0\u5357\u5E02",
    county_source: "body",
    type: "\u88DC\u4EF6\u901A\u77E5",
    type_code: "fix",
    status: "\u5BE9\u6838\u4E2D",
    fix_failed: null,
    has_pending_fix: true,
    contact: "",
    received_at: "2026-12-15T09:40:00.000Z",
    link: "https://example.com/mail/115I000102"
  },
  {
    case_no: "115I000103",
    applicant_name: "\u6E2C\u8A66\u4E59",
    county: "\u81FA\u5357\u5E02",
    county_source: "subject",
    type: "\u9000\u4EF6\u901A\u77E5",
    type_code: "rejection",
    status: "\u9000\u4EF6",
    fix_failed: true,
    has_pending_fix: true,
    reason: "\u8CC7\u683C\u4E0D\u7B26\uFF1A\u5BB6\u5EAD\u5E74\u6240\u5F97\u8D85\u904E\u6A19\u6E96\uFF08\u7BC4\u4F8B\uFF09",
    contact: "06-000-0000\uFF08\u7BC4\u4F8B\uFF09",
    received_at: "2026-12-14T03:05:00.000Z",
    link: "https://example.com/mail/115I000103"
  },
  {
    /* 真正的退件通知即使補件結果未知也要保留，不可被「補件結果未知」規則誤殺 */
    case_no: "115I000110",
    applicant_name: "\u6E2C\u8A66\u58EC",
    county: "\u81FA\u5357\u5E02",
    county_source: "subject",
    type: "\u9000\u4EF6\u901A\u77E5",
    type_code: "rejection",
    status: "\u9000\u4EF6",
    fix_failed: null,
    reason: "\u6587\u4EF6\u903E\u671F\u672A\u88DC\uFF08\u7BC4\u4F8B\uFF09",
    contact: "",
    received_at: "2026-12-14T04:10:00.000Z",
    link: "https://example.com/mail/115I000110"
  },
  {
    /* 缺 has_pending_fix：以 fix_failed 判斷；連結為 javascript:，前端必須擋掉 */
    case_no: "115I000104",
    applicant_name: "\u6E2C\u8A66\u4E19",
    county: "\u9AD8\u96C4\u5E02",
    county_source: "subject",
    type: "\u9000\u4EF6\u901A\u77E5",
    type_code: "rejection",
    status: "\u9000\u4EF6",
    fix_failed: true,
    reason: "\u79DF\u7D04\u671F\u9593\u4E0D\u7B26\uFF08\u7BC4\u4F8B\uFF09",
    contact: "sample@example.com",
    received_at: "2026-12-13T07:20:00.000Z",
    link: "javascript:alert(1)"
  },
  {
    /* 已完成申請但仍有待處理（缺 has_pending_fix、fix_failed true）→ 保留 */
    case_no: "115I000105",
    applicant_name: "\u6E2C\u8A66\u4E01",
    county: "\u65B0\u5317\u5E02",
    county_source: "body",
    type: "\u88DC\u4EF6\u901A\u77E5",
    type_code: "fix",
    status: "\u5DF2\u5B8C\u6210\u7533\u8ACB",
    fix_failed: true,
    reason: "\u5C1A\u7F3A\uFF1A\u5B58\u647A\u5C01\u9762\u5F71\u672C\uFF08\u7BC4\u4F8B\uFF09",
    contact: "02-0000-0000 \u5206\u6A5F 000\uFF08\u7BC4\u4F8B\uFF09",
    received_at: "2026-12-12T01:00:00.000Z",
    link: "https://example.com/mail/115I000105"
  },
  {
    /* 已完成申請且無待處理 → 必須被過濾掉 */
    case_no: "115I000106",
    applicant_name: "\u6E2C\u8A66\u620A",
    county: "\u65B0\u5317\u5E02",
    county_source: "body",
    type: "\u88DC\u4EF6\u901A\u77E5",
    type_code: "fix",
    status: "\u5DF2\u5B8C\u6210\u7533\u8ACB",
    fix_failed: false,
    has_pending_fix: false,
    reason: "",
    contact: "",
    received_at: "2026-12-11T01:00:00.000Z",
    link: "https://example.com/mail/115I000106"
  },
  {
    /* 其他類型 → 必須被過濾掉 */
    case_no: "115I000107",
    applicant_name: "\u6E2C\u8A66\u5DF1",
    county: "\u81FA\u5317\u5E02",
    county_source: "subject",
    type: "\u6838\u5B9A\u901A\u77E5",
    type_code: "approval",
    status: "\u6838\u5B9A",
    fix_failed: null,
    reason: "",
    contact: "",
    received_at: "2026-12-10T01:00:00.000Z",
    link: "https://example.com/mail/115I000107"
  },
  {
    case_no: "115I000108",
    applicant_name: "\u6E2C\u8A66\u5E9A",
    county: "\u81FA\u5317\u5E02",
    county_source: "subject",
    type: "\u88DC\u4EF6\u901A\u77E5",
    type_code: "fix",
    status: "\u5BE9\u6838\u4E2D",
    fix_failed: false,
    has_pending_fix: true,
    reason: "",
    contact: "02-0000-0001\uFF08\u7BC4\u4F8B\uFF09",
    received_at: "2026-12-09T05:30:00.000Z",
    link: "https://example.com/mail/115I000108"
  },
  {
    /* 缺收信時間 → 顯示「未知」 */
    case_no: "115I000109",
    applicant_name: "\u6E2C\u8A66\u8F9B",
    county: "\u81FA\u4E2D\u5E02",
    county_source: "unknown",
    type: "\u88DC\u4EF6\u901A\u77E5",
    type_code: "fix",
    status: "\u5BE9\u6838\u4E2D",
    fix_failed: false,
    reason: "",
    contact: "",
    received_at: null,
    link: "https://example.com/mail/115I000109"
  }
];
var FULL_ACCESS_NAMES = ["\u7C21\u70BA\u5022", "\u90B1\u5955\u68CB", "\u9EC3\u6021\u5A77", "\u9673\u67CF\u52F3"];
var ZONES_EXCEPT_GM_BIZSUP_NAMES = ["\u8CF4\u8A00\u752B"];
var ADMIN_ZONE_EXTRA_NAMES = ["\u66F9\u5FC3\u5F64"];
var MANAGER_EQUIV_NAMES = ["\u8D99\u97CB\u7AE3", "\u9673\u4F69\u5B0B", "\u9673\u5FD7\u8AA0"];
/* T-256b：客服 9 人行政專區「瀏覽」名單（只給 GET）；PUT 補件狀態用 canEditAdminZoneTools（T-256b 之前的規則） */
var ADMIN_ZONE_CS_VIEW_NAMES = ["呂佩臻", "唐郁琳", "游舒涵", "蔡佳穎", "賴言甫", "陳怡均", "李曉晶", "陳思蓓", "陳品蓁"];
function canEnterAdminZone(user) {
  if (canEditAdminZoneTools(user)) return true;
  const u = user && typeof user === "object" ? user : {};
  return ADMIN_ZONE_CS_VIEW_NAMES.includes(String(u.name || "").trim());
}
__name(canEnterAdminZone, "canEnterAdminZone");
function canEditAdminZoneTools(user) {
  const u = user && typeof user === "object" ? user : {};
  const name = String(u.name || "").trim();
  if (FULL_ACCESS_NAMES.includes(name)) return true;
  if (ZONES_EXCEPT_GM_BIZSUP_NAMES.includes(name)) return true;
  if (ADMIN_ZONE_EXTRA_NAMES.includes(name)) return true;
  const team = String(u.team || "").trim();
  const title = String(u.jobTitle || u.job_title || "").trim();
  if (title === "\u5DE5\u8B80\u751F") return false;
  if (team === "\u884C\u653F\u7BA1\u7406\u90E8" || team === "\u7E3D\u7D93\u7406\u5BA4") return true;
  if (title === "\u71DF\u696D\u8655\u7D93\u7406" || title === "\u8655\u7D93\u7406" || title === "\u5132\u5099\u8655\u7D93\u7406" || title === "\u5132\u5099\u71DF\u696D\u8655\u7D93\u7406") return true;
  if (MANAGER_EQUIV_NAMES.includes(name)) return true;
  if (title === "\u71DF\u696D\u5340\u5354\u7406" || title === "\u5340\u5354\u7406") return true;
  if (title.indexOf("\u884C\u653F") >= 0) return true;
  return false;
}
__name(canEditAdminZoneTools, "canEditAdminZoneTools");
async function fetchToolboxUser(token, cfg, fetchImpl) {
  const res = await (fetchImpl || fetch)(`${cfg.url}/rest/v1/rpc/toolbox_me`, {
    method: "POST",
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ p_token: token })
  });
  if (!res.ok) return { ok: false, status: res.status };
  const data = await res.json().catch(() => null);
  if (data && data.ok && data.user && typeof data.user === "object" && (data.user.id || data.user.username)) {
    return { ok: true, user: data.user };
  }
  return { ok: false, status: 401 };
}
__name(fetchToolboxUser, "fetchToolboxUser");
function bearer(request) {
  const h = request.headers.get("Authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1].trim() : "";
}
__name(bearer, "bearer");
function mockReply(county, type, sample) {
  const items = filterNotices(MOCK_ITEMS.map(normalizeItem), county, type ? type.label : "");
  return reply(200, {
    ok: true,
    mock: true,
    sample: !!sample,
    schema_version: SCHEMA_VERSION,
    generated_at: MOCK_SYNCED_AT,
    last_synced_at: MOCK_SYNCED_AT,
    items
  });
}
__name(mockReply, "mockReply");
async function handle2(request, env, deps) {
  const d = deps || {};
  if (request.method !== "GET") return reply(405, { ok: false, error: "\u4E0D\u652F\u63F4\u6B64\u65B9\u6CD5" }, { Allow: "GET" });
  const token = bearer(request);
  if (!token || token.length > 4096) return reply(401, { ok: false, error: "\u8ACB\u5148\u767B\u5165\u5DE5\u5177\u7BB1" });
  const cfg = supabaseConfig(env);
  if (!cfg) return reply(500, { ok: false, error: CONFIG_ERROR });
  let auth;
  try {
    auth = await fetchToolboxUser(token, cfg, d.authFetch);
  } catch {
    auth = { ok: false, status: 502 };
  }
  if (!auth || !auth.ok) {
    const bad = auth && (auth.status === 401 || auth.status === 400);
    return bad ? reply(401, { ok: false, error: "\u8ACB\u5148\u767B\u5165\u5DE5\u5177\u7BB1" }) : reply(502, { ok: false, error: "\u767B\u5165\u6AA2\u67E5\u66AB\u6642\u5931\u6557\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66" });
  }
  if (!canEnterAdminZone(auth.user)) return reply(403, { ok: false, error: FORBIDDEN_ERROR });
  const url = new URL(request.url);
  const county = sanitizeCounty(url.searchParams.get("county"));
  const type = sanitizeType(url.searchParams.get("type"));
  const sample = url.searchParams.get("sample") === "1";
  const binding = env && env.SUBSIDY_MAIL_SCAN && typeof env.SUBSIDY_MAIL_SCAN.fetch === "function" ? env.SUBSIDY_MAIL_SCAN : null;
  let base = String(env && env.SUBSIDY_MAIL_SCAN_URL || "").trim().replace(/\/+$/, "");
  if (!base && env && env.SUBSIDY_MAIL_SCAN) base = "https://subsidy-mail-scan.internal";
  if (sample || !base) return mockReply(county, type, sample);
  const target = new URL(base + "/api/subsidy-notices");
  if (type) target.searchParams.set("type", type.code);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  let res;
  try {
    const opts = {
      method: "GET",
      headers: { Authorization: "Bearer " + String(env && env.SUBSIDY_MAIL_SCAN_TOKEN || ""), Accept: "application/json" },
      signal: ctrl.signal
    };
    if (d.upstreamFetch) res = await d.upstreamFetch(target.toString(), opts);
    else if (binding) res = await binding.fetch(target.toString(), opts);
    else res = await fetch(target.toString(), opts);
  } catch (e) {
    clearTimeout(timer);
    const timeout = e && e.name === "AbortError";
    return reply(502, { ok: false, error: timeout ? "\u90F5\u4EF6\u6383\u63CF\u670D\u52D9\u903E\u6642\uFF0C\u8ACB\u7A0D\u5F8C\u518D\u8A66" : "\u90F5\u4EF6\u6383\u63CF\u670D\u52D9\u66AB\u6642\u7121\u6CD5\u4F7F\u7528\uFF08\u9023\u7DDA\u5931\u6557\uFF09" });
  }
  if (!res.ok) {
    clearTimeout(timer);
    return reply(502, { ok: false, error: "\u90F5\u4EF6\u6383\u63CF\u670D\u52D9\u66AB\u6642\u7121\u6CD5\u4F7F\u7528\uFF08HTTP " + res.status + "\uFF09" });
  }
  let data;
  try {
    data = await res.json();
  } catch {
    return reply(502, { ok: false, error: "\u90F5\u4EF6\u6383\u63CF\u670D\u52D9\u56DE\u61C9\u683C\u5F0F\u932F\u8AA4" });
  } finally {
    clearTimeout(timer);
  }
  const norm = normalizeUpstream(data);
  return reply(200, {
    ok: true,
    mock: false,
    sample: false,
    schema_version: norm.schema_version,
    generated_at: norm.generated_at,
    last_synced_at: norm.last_synced_at,
    items: filterNotices(norm.items, county, type ? type.label : "")
  });
}
__name(handle2, "handle");

// src/subsidy-address.js
var D1_BATCH = 90;
var ADDRESS_WARNING = "\u79DF\u5C4B\u5730\u5740\u66AB\u6642\u7121\u6CD5\u53D6\u5F97";
var ADDR_SEP = "\uFF0F";
var GOOD = ["found", "multi"];
function nfkc(v) {
  return String(v == null ? "" : v).normalize("NFKC");
}
__name(nfkc, "nfkc");
function normName(v) {
  return nfkc(v).replace(/\s+/g, "");
}
__name(normName, "normName");
function countyKey(v) {
  let s = nfkc(v).replace(/\s+/g, "").replace(/臺/g, "\u53F0");
  if (s.length > 2) s = s.replace(/[市縣]$/, "");
  return s;
}
__name(countyKey, "countyKey");
function cacheKey(name, county) {
  return normName(name) + "|" + countyKey(county);
}
__name(cacheKey, "cacheKey");
function parseAddresses(raw) {
  if (raw == null || raw === "") return [];
  let arr;
  try {
    arr = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (e) {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const a of arr) {
    const s = String(a && typeof a === "object" ? a.address == null ? "" : a.address : a == null ? "" : a).trim();
    if (s && out.indexOf(s) < 0) out.push(s);
  }
  return out;
}
__name(parseAddresses, "parseAddresses");
function pickAddress(row) {
  if (!row) return null;
  const status = String(row.address_status || "").trim();
  if (GOOD.indexOf(status) < 0) return null;
  const list = parseAddresses(row.addresses_json);
  if (!list.length) return null;
  return { address: list.join(ADDR_SEP), status: list.length > 1 ? "multi" : status };
}
__name(pickAddress, "pickAddress");
function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
__name(chunk, "chunk");
async function selectIn(db, sql, keys) {
  const rows = [];
  for (const part of chunk(keys, D1_BATCH)) {
    const q = sql.replace("{IN}", part.map(() => "?").join(","));
    const r = await db.prepare(q).bind(...part).all();
    for (const row of r && r.results || []) rows.push(row);
  }
  return rows;
}
__name(selectIn, "selectIn");
async function enrichFromD1(items, db) {
  const list = Array.isArray(items) ? items : [];
  const caseNos = [...new Set(list.map((it) => String(it && it.case_no || "").trim()).filter(Boolean))];
  const caseMap = /* @__PURE__ */ new Map();
  if (caseNos.length) {
    const rows = await selectIn(db, "SELECT case_no, address_status, addresses_json FROM subsidy_reject_cases WHERE case_no IN ({IN})", caseNos);
    for (const r of rows) caseMap.set(String(r.case_no), r);
  }
  const resolved = /* @__PURE__ */ new Map();
  const needCache = /* @__PURE__ */ new Set();
  for (const it of list) {
    if (!it || typeof it !== "object") continue;
    const cn = String(it.case_no || "").trim();
    const hit = cn ? pickAddress(caseMap.get(cn)) : null;
    if (hit) {
      resolved.set(it, hit);
      continue;
    }
    if (normName(it.applicant_name) && countyKey(it.county)) needCache.add(cacheKey(it.applicant_name, it.county));
  }
  const cacheMap = /* @__PURE__ */ new Map();
  if (needCache.size) {
    const rows = await selectIn(db, "SELECT cache_key, address_status, addresses_json FROM subsidy_reject_address_cache WHERE cache_key IN ({IN})", [...needCache]);
    for (const r of rows) cacheMap.set(String(r.cache_key), r);
  }
  return list.map((it) => {
    if (!it || typeof it !== "object") return it;
    let hit = resolved.get(it);
    if (!hit && normName(it.applicant_name) && countyKey(it.county)) hit = pickAddress(cacheMap.get(cacheKey(it.applicant_name, it.county)));
    return Object.assign({}, it, hit ? { rent_address: hit.address, rent_address_status: hit.status } : { rent_address: null, rent_address_status: "none" });
  });
}
__name(enrichFromD1, "enrichFromD1");
function enrichSample(items) {
  return (Array.isArray(items) ? items : []).map((it, i) => {
    if (!it || typeof it !== "object") return it;
    const county = String(it.county || "").trim() || "\u6843\u5712\u5E02";
    const n = i + 1;
    if (i % 3 === 2) return Object.assign({}, it, { rent_address: null, rent_address_status: "none" });
    if (i % 3 === 1) {
      return Object.assign({}, it, {
        rent_address: county + "\u7BC4\u4F8B\u5340\u7BC4\u4F8B\u8DEF " + n + " \u865F" + ADDR_SEP + county + "\u7BC4\u4F8B\u5340\u793A\u7BC4\u8857 " + n + " \u865F 2 \u6A13",
        rent_address_status: "multi"
      });
    }
    return Object.assign({}, it, { rent_address: county + "\u7BC4\u4F8B\u5340\u7BC4\u4F8B\u8DEF " + n + " \u865F", rent_address_status: "found" });
  });
}
__name(enrichSample, "enrichSample");
function dbOf(env, deps) {
  if (deps && Object.prototype.hasOwnProperty.call(deps, "subsidyDb")) return deps.subsidyDb;
  return env ? env.SUBSIDY_DB : void 0;
}
__name(dbOf, "dbOf");
async function withRentAddress(response, env, deps) {
  if (!response || response.status !== 200) return response;
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (e) {
    data = null;
  }
  const rebuild = /* @__PURE__ */ __name((body) => {
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  }, "rebuild");
  if (!data || typeof data !== "object" || Array.isArray(data) || data.ok !== true) return rebuild(text);
  const items = Array.isArray(data.items) ? data.items : [];
  let out;
  if (data.mock === true) {
    out = Object.assign({}, data, { items: enrichSample(items), address_source: "sample" });
  } else {
    try {
      const db = dbOf(env, deps);
      if (!db || typeof db.prepare !== "function") throw new Error("no db");
      out = Object.assign({}, data, { items: await enrichFromD1(items, db), address_source: "d1" });
    } catch (e) {
      out = Object.assign({}, data, {
        items: items.map((it) => it && typeof it === "object" ? Object.assign({}, it, { rent_address: null, rent_address_status: "error" }) : it),
        address_source: "d1",
        warning: ADDRESS_WARNING
      });
    }
  }
  return rebuild(JSON.stringify(out));
}
__name(withRentAddress, "withRentAddress");

// src/subsidy-fix-status.js（T-235：行政補件狀態；單檔內聯，不使用 R2／圖片，只用 env.SUBSIDY_DB）
var FIX_ROUTE = "/api/subsidy-fix-status";
var FIX_HISTORY_ROUTE = FIX_ROUTE + "/history";
var FIX_STATUS_CODES = ["none", "done", "unable", "not_needed"];
var FIX_NAMESPACES = ["live", "sample"];
var FIX_MAX_NOTE = 500;
var FIX_MAX_CASE_KEY = 400;
var FIX_MAX_BODY_BYTES = 8 * 1024;
var FIX_NOTICE_TYPE = "補件通知";
var FIX_BLANK_RE = /^[\s　]*$/;
var FIX_CONFLICT_ERROR = "此筆補件狀態已被其他同仁更新，請重新整理後再試";
var FIX_BAD_NS = "儲存區不正確";
var FIX_BAD_KEY = "案件鍵不正確";
var FIX_IGNORED_FIELDS = ["operator", "operator_id", "operator_name", "updated_at"];
var FIX_REJECTED_FIELDS = ["image", "images", "image_url", "image_urls", "photo", "photos", "attachments"];
function fixCaseKey(item) {
  const it = item && typeof item === "object" ? item : {};
  const s = /* @__PURE__ */ __name((v) => String(v == null ? "" : v).trim(), "s");
  return JSON.stringify([s(it.county).replace(/台/g, "臺"), s(it.type), s(it.case_no), s(it.applicant_name), s(it.received_at)]);
}
__name(fixCaseKey, "fixCaseKey");
function parseFixCaseKey(key) {
  if (typeof key !== "string" || key.length < 2 || key.length > FIX_MAX_CASE_KEY) return { ok: false, error: FIX_BAD_KEY };
  let arr;
  try {
    arr = JSON.parse(key);
  } catch {
    return { ok: false, error: FIX_BAD_KEY };
  }
  if (!Array.isArray(arr) || arr.length !== 5 || !arr.every((x) => typeof x === "string")) return { ok: false, error: FIX_BAD_KEY };
  if (arr[1] !== FIX_NOTICE_TYPE) return { ok: false, error: "只有補件通知可設定補件狀態" };
  if (!arr[2]) return { ok: false, error: "案件鍵缺少案件編號" };
  const canonical = fixCaseKey({ county: arr[0], type: arr[1], case_no: arr[2], applicant_name: arr[3], received_at: arr[4] });
  if (canonical !== key) return { ok: false, error: "案件鍵格式不正確" };
  return { ok: true, parts: { county: arr[0], notice_type: arr[1], case_no: arr[2], applicant_name: arr[3], received_at: arr[4] } };
}
__name(parseFixCaseKey, "parseFixCaseKey");
function validateFixInput(body) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : null;
  if (!b) return { ok: false, error: "資料格式不正確" };
  for (const k of FIX_REJECTED_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(b, k)) return { ok: false, error: "不接受欄位：" + k };
  }
  const ns = b.ns == null ? "live" : b.ns;
  if (!FIX_NAMESPACES.includes(ns)) return { ok: false, error: FIX_BAD_NS };
  const ck = parseFixCaseKey(b.case_key);
  if (!ck.ok) return ck;
  if (!FIX_STATUS_CODES.includes(b.status)) return { ok: false, error: "補件狀態不正確" };
  if (b.note != null && typeof b.note !== "string") return { ok: false, error: "備註格式不正確" };
  const note = String(b.note || "").trim();
  if (b.status === "not_needed" && FIX_BLANK_RE.test(note)) return { ok: false, error: "選擇「無需補件」時，請填寫原因" };
  if (note.length > FIX_MAX_NOTE) return { ok: false, error: "備註最多 " + FIX_MAX_NOTE + " 字" };
  const exp = b.expected_updated_at;
  if (exp !== void 0 && exp !== null && (typeof exp !== "string" || exp.length > 40)) return { ok: false, error: "expected_updated_at 不正確" };
  return {
    ok: true,
    value: {
      ns,
      case_key: b.case_key,
      parts: ck.parts,
      status: b.status,
      note,
      /* undefined：未啟用樂觀鎖；null／""：預期尚無紀錄；其他字串：預期目前的 updated_at */
      expected: exp === void 0 ? void 0 : exp === null ? "" : exp
    }
  };
}
__name(validateFixInput, "validateFixInput");
function fixOperatorOf(user) {
  const u = user || {};
  return {
    id: String(u.id || u.username || "").slice(0, 80),
    name: String(u.name || u.username || "").trim().slice(0, 60)
  };
}
__name(fixOperatorOf, "fixOperatorOf");
function fixRecord(row, withCompleted) {
  if (!row) return null;
  const rec = { status: row.status, note: row.note || "", operator: row.operator_name || "", updated_at: row.updated_at };
  /* T-245：行政完成時間／完成人（尚未套用 migration 時 withCompleted=false，維持舊回應格式） */
  if (withCompleted) {
    rec.completed_at = row.completed_at == null || row.completed_at === "" ? null : String(row.completed_at);
    rec.completed_by = row.completed_by == null || row.completed_by === "" ? null : String(row.completed_by);
  }
  return rec;
}
__name(fixRecord, "fixRecord");
/* T-245 相容保護：D1 尚未套用 migration-t245（缺 completed_at／completed_by）時自動退回舊 SQL。
 * 偵測結果記在模組層；退回舊模式後每 FIX_LEGACY_RETRY_MS 重新嘗試新欄位（migration 套用後不必重新部署即可生效）。 */
var FIX_LEGACY_RETRY_MS = 5 * 60 * 1e3;
var fixLegacyUntil = 0;
function fixUseCompleted() {
  return !(fixLegacyUntil && Date.now() < fixLegacyUntil);
}
__name(fixUseCompleted, "fixUseCompleted");
function isMissingCompletedColumn(e) {
  const msg = String(e && (e.message || e) || "");
  return /no such column|has no column named/i.test(msg) && /completed_(at|by)/i.test(msg);
}
__name(isMissingCompletedColumn, "isMissingCompletedColumn");
async function withFixSchema(fn) {
  if (fixUseCompleted()) {
    try {
      const out = await fn(true);
      fixLegacyUntil = 0;
      return out;
    } catch (e) {
      if (!isMissingCompletedColumn(e)) throw e;
      fixLegacyUntil = Date.now() + FIX_LEGACY_RETRY_MS;
    }
  }
  return fn(false);
}
__name(withFixSchema, "withFixSchema");
function _resetFixSchemaMemo() {
  fixLegacyUntil = 0;
}
__name(_resetFixSchemaMemo, "_resetFixSchemaMemo");
async function readFixRow(db, ns, key, withCompleted) {
  const cols = withCompleted ? "status, note, operator_name, updated_at, completed_at, completed_by" : "status, note, operator_name, updated_at";
  const row = await db.prepare("SELECT " + cols + " FROM subsidy_fix_status WHERE ns = ?1 AND case_key = ?2").bind(ns, key).first();
  return row || null;
}
__name(readFixRow, "readFixRow");
async function readFixBody(request) {
  const ct = request.headers.get("Content-Type") || "";
  if (!/^application\/json\b/i.test(ct)) return { ok: false, response: reply(415, { ok: false, error: "請用 application/json" }) };
  const text = await request.text();
  if (new TextEncoder().encode(text).length > FIX_MAX_BODY_BYTES) return { ok: false, response: reply(413, { ok: false, error: "資料過大" }) };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, response: reply(400, { ok: false, error: "資料格式不正確" }) };
  }
}
__name(readFixBody, "readFixBody");
function changesOf(result) {
  const m = result && result.meta;
  return m && typeof m.changes === "number" ? m.changes : 0;
}
__name(changesOf, "changesOf");
async function handleFixStatus(request, env, deps, pathname) {
  const d = deps || {};
  const isHistory = pathname === FIX_HISTORY_ROUTE;
  const method = request.method.toUpperCase();
  if (!(method === "GET" || !isHistory && method === "PUT")) {
    return reply(405, { ok: false, error: "不支援此方法" }, { Allow: isHistory ? "GET" : "GET, PUT" });
  }
  /* 權限：與 /api/subsidy-notices（handle2）完全相同的流程 */
  const token = bearer(request);
  if (!token || token.length > 4096) return reply(401, { ok: false, error: "請先登入工具箱" });
  const cfg = supabaseConfig(env);
  if (!cfg) return reply(500, { ok: false, error: CONFIG_ERROR });
  let auth;
  try {
    auth = await fetchToolboxUser(token, cfg, d.authFetch);
  } catch {
    auth = { ok: false, status: 502 };
  }
  if (!auth || !auth.ok) {
    const bad = auth && (auth.status === 401 || auth.status === 400);
    return bad ? reply(401, { ok: false, error: "請先登入工具箱" }) : reply(502, { ok: false, error: "登入檢查暫時失敗，請稍後再試" });
  }
  if (!(method === "GET" ? canEnterAdminZone(auth.user) : canEditAdminZoneTools(auth.user))) return reply(403, { ok: false, error: FORBIDDEN_ERROR });
  const db = env && env.SUBSIDY_DB;
  if (!db || typeof db.prepare !== "function") return reply(500, { ok: false, error: "伺服器設定不完整（SUBSIDY_DB）" });
  const url = new URL(request.url);
  if (method === "GET") {
    const ns = url.searchParams.get("ns") || "live";
    if (!FIX_NAMESPACES.includes(ns)) return reply(400, { ok: false, error: FIX_BAD_NS });
    if (isHistory) {
      const key = url.searchParams.get("case_key");
      const ck = parseFixCaseKey(key);
      if (!ck.ok) return reply(400, { ok: false, error: ck.error });
      const hr = await db.prepare(
        "SELECT from_status, to_status, note, operator_name, created_at FROM subsidy_fix_status_history WHERE ns = ?1 AND case_key = ?2 ORDER BY id DESC LIMIT 50"
      ).bind(ns, key).all();
      return reply(200, { ok: true, items: hr && hr.results || [] });
    }
    return withFixSchema(async (wc) => {
      const cols = wc ? "case_key, status, note, operator_name, updated_at, completed_at, completed_by" : "case_key, status, note, operator_name, updated_at";
      const res = await db.prepare("SELECT " + cols + " FROM subsidy_fix_status WHERE ns = ?1").bind(ns).all();
      const items = {};
      for (const row of res && res.results || []) items[row.case_key] = fixRecord(row, wc);
      return reply(200, { ok: true, ns, items });
    });
  }
  /* PUT */
  const rb = await readFixBody(request);
  if (!rb.ok) return rb.response;
  const v = validateFixInput(rb.body);
  if (!v.ok) return reply(400, { ok: false, error: v.error });
  const val = v.value;
  const p = val.parts;
  /* 操作人一律取自伺服器端驗證結果；前端傳入的 operator／operator_id／operator_name／updated_at 一律忽略 */
  const op = fixOperatorOf(auth.user);
  let now = typeof d.now === "function" ? String(d.now()) : (/* @__PURE__ */ new Date()).toISOString();
  if (val.expected && now === val.expected) now = new Date(Date.parse(now) + 1).toISOString();
  const H_COLS = "INSERT INTO subsidy_fix_status_history (ns, case_key, from_status, to_status, note, operator_id, operator_name, created_at) ";
  /* T-245：行政完成＝done。本次若為 done 才帶入完成時間／完成人；是否保留舊值由 SQL 依「寫入前狀態」原子判斷 */
  const compAt = val.status === "done" ? now : null;
  const compBy = val.status === "done" ? op.name : null;
  const buildStmts = /* @__PURE__ */ __name((wc) => {
    let hist, write;
    if (val.expected === void 0) {
      /* 無樂觀鎖：upsert；from_status 於同一交易內、寫入前由 DB 讀出 */
      hist = db.prepare(
        H_COLS + "SELECT ?1, ?2, (SELECT status FROM subsidy_fix_status WHERE ns = ?1 AND case_key = ?2), ?3, ?4, ?5, ?6, ?7"
      ).bind(val.ns, val.case_key, val.status, val.note, op.id, op.name, now);
      write = wc ? db.prepare(
        "INSERT INTO subsidy_fix_status (ns, case_key, county, notice_type, case_no, applicant_name, received_at, status, note, operator_id, operator_name, updated_at, completed_at, completed_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14) ON CONFLICT (ns, case_key) DO UPDATE SET status = excluded.status, note = excluded.note, operator_id = excluded.operator_id, operator_name = excluded.operator_name, updated_at = excluded.updated_at, completed_at = CASE WHEN excluded.status = 'done' AND subsidy_fix_status.status = 'done' THEN subsidy_fix_status.completed_at ELSE excluded.completed_at END, completed_by = CASE WHEN excluded.status = 'done' AND subsidy_fix_status.status = 'done' THEN subsidy_fix_status.completed_by ELSE excluded.completed_by END"
      ).bind(val.ns, val.case_key, p.county, p.notice_type, p.case_no, p.applicant_name, p.received_at, val.status, val.note, op.id, op.name, now, compAt, compBy) : db.prepare(
        "INSERT INTO subsidy_fix_status (ns, case_key, county, notice_type, case_no, applicant_name, received_at, status, note, operator_id, operator_name, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12) ON CONFLICT (ns, case_key) DO UPDATE SET status = excluded.status, note = excluded.note, operator_id = excluded.operator_id, operator_name = excluded.operator_name, updated_at = excluded.updated_at"
      ).bind(val.ns, val.case_key, p.county, p.notice_type, p.case_no, p.applicant_name, p.received_at, val.status, val.note, op.id, op.name, now);
    } else if (val.expected === "") {
      /* 預期尚無紀錄：條件式新增（ON CONFLICT DO NOTHING；不用 OR IGNORE 以免吞掉 CHECK 錯誤） */
      hist = db.prepare(
        H_COLS + "SELECT ?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7 WHERE NOT EXISTS (SELECT 1 FROM subsidy_fix_status WHERE ns = ?1 AND case_key = ?2)"
      ).bind(val.ns, val.case_key, val.status, val.note, op.id, op.name, now);
      write = wc ? db.prepare(
        "INSERT INTO subsidy_fix_status (ns, case_key, county, notice_type, case_no, applicant_name, received_at, status, note, operator_id, operator_name, updated_at, completed_at, completed_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14) ON CONFLICT (ns, case_key) DO NOTHING"
      ).bind(val.ns, val.case_key, p.county, p.notice_type, p.case_no, p.applicant_name, p.received_at, val.status, val.note, op.id, op.name, now, compAt, compBy) : db.prepare(
        "INSERT INTO subsidy_fix_status (ns, case_key, county, notice_type, case_no, applicant_name, received_at, status, note, operator_id, operator_name, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12) ON CONFLICT (ns, case_key) DO NOTHING"
      ).bind(val.ns, val.case_key, p.county, p.notice_type, p.case_no, p.applicant_name, p.received_at, val.status, val.note, op.id, op.name, now);
    } else {
      /* 預期特定版本：條件式原子 UPDATE ... WHERE ns = ? AND case_key = ? AND updated_at = ?
       * SET 右側的 status／completed_* 皆為寫入前的值（SQLite UPDATE 語意） */
      hist = db.prepare(
        H_COLS + "SELECT ns, case_key, status, ?4, ?5, ?6, ?7, ?8 FROM subsidy_fix_status WHERE ns = ?1 AND case_key = ?2 AND updated_at = ?3"
      ).bind(val.ns, val.case_key, val.expected, val.status, val.note, op.id, op.name, now);
      write = wc ? db.prepare(
        "UPDATE subsidy_fix_status SET status = ?1, note = ?2, operator_id = ?3, operator_name = ?4, updated_at = ?5, completed_at = CASE WHEN ?1 = 'done' AND status = 'done' THEN completed_at ELSE ?9 END, completed_by = CASE WHEN ?1 = 'done' AND status = 'done' THEN completed_by ELSE ?10 END WHERE ns = ?6 AND case_key = ?7 AND updated_at = ?8"
      ).bind(val.status, val.note, op.id, op.name, now, val.ns, val.case_key, val.expected, compAt, compBy) : db.prepare(
        "UPDATE subsidy_fix_status SET status = ?1, note = ?2, operator_id = ?3, operator_name = ?4, updated_at = ?5 WHERE ns = ?6 AND case_key = ?7 AND updated_at = ?8"
      ).bind(val.status, val.note, op.id, op.name, now, val.ns, val.case_key, val.expected);
    }
    return [hist, write];
  }, "buildStmts");
  /* 歷史與狀態在同一個 db.batch（交易）內；兩句條件相同，衝突時兩句都不寫入。
   * 缺 T-245 欄位時整個 batch 會回滾，再以舊 SQL 重跑一次。 */
  let results, wc;
  try {
    const out = await withFixSchema(async (w) => ({ w, r: await db.batch(buildStmts(w)) }));
    results = out.r;
    wc = out.w;
  } catch {
    return reply(500, { ok: false, error: "儲存失敗，請稍後再試" });
  }
  let current = null;
  try {
    current = fixRecord(await readFixRow(db, val.ns, val.case_key, wc), wc);
  } catch {
    current = null;
  }
  if (val.expected !== void 0 && changesOf(results && results[1]) === 0) {
    return reply(409, { ok: false, conflict: true, error: FIX_CONFLICT_ERROR, current });
  }
  const item = current || Object.assign({ status: val.status, note: val.note, operator: op.name, updated_at: now }, wc ? { completed_at: null, completed_by: null } : {});
  return reply(200, { ok: true, item, record: item });
}
__name(handleFixStatus, "handleFixStatus");

// src/index.js
var SERVICE = "skyfun-toolbox-api";
var DEFAULT_ORIGINS = ["https://toolbox.skyfunsystem.com", "https://skyfun-toolbox-preview.pages.dev"];
var ALLOW_METHODS = "GET, PUT, OPTIONS";
var GET_ONLY_ALLOW = "GET, OPTIONS";
var ALLOW_HEADERS = "Authorization, Content-Type";
function allowedOrigins(env) {
  const list = String(env && env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_ORIGINS.slice();
}
__name(allowedOrigins, "allowedOrigins");
var PREVIEW_ORIGIN_RE = /^https:\/\/([a-z0-9-]+\.)?skyfun-toolbox-preview\.pages\.dev$/;
function corsOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (!origin) return "";
  if (allowedOrigins(env).indexOf(origin) >= 0) return origin;
  return PREVIEW_ORIGIN_RE.test(origin) ? origin : "";
}
__name(corsOrigin, "corsOrigin");
function withCors(response, request, env) {
  const headers = new Headers(response.headers);
  const origin = corsOrigin(request, env);
  if (origin) headers.set("Access-Control-Allow-Origin", origin);
  else headers.delete("Access-Control-Allow-Origin");
  const vary = headers.get("Vary");
  if (!vary) headers.set("Vary", "Origin");
  else if (!/(^|,)\s*origin\s*(,|$)/i.test(vary)) headers.set("Vary", vary + ", Origin");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
__name(withCors, "withCors");
function preflight(request, env) {
  const headers = new Headers({ Vary: "Origin" });
  const origin = corsOrigin(request, env);
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
    headers.set("Access-Control-Allow-Headers", ALLOW_HEADERS);
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(null, { status: 204, headers });
}
__name(preflight, "preflight");
var ROUTES = {
  "/health": /* @__PURE__ */ __name(() => reply(200, { ok: true, service: SERVICE }), "/health"),
  "/api/crm-complaints": /* @__PURE__ */ __name((request, env, deps) => handle(request, env, deps), "/api/crm-complaints"),
  /* T-203：成功回應再由 ./subsidy-address.js 從 D1（env.SUBSIDY_DB）只讀補 rent_address */
  "/api/subsidy-notices": /* @__PURE__ */ __name(async (request, env, deps) => withRentAddress(await handle2(request, env, deps), env, deps), "/api/subsidy-notices")
};
async function route(request, env, deps) {
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
  if (request.method === "OPTIONS") return preflight(request, env);
  /* T-235：行政補件狀態（GET／PUT；history 只 GET），方法檢查與權限由 handleFixStatus 處理 */
  if (pathname === FIX_ROUTE || pathname === FIX_HISTORY_ROUTE) return handleFixStatus(request, env || {}, deps, pathname);
  const fn = Object.prototype.hasOwnProperty.call(ROUTES, pathname) ? ROUTES[pathname] : null;
  if (!fn) return reply(404, { ok: false, error: "\u627E\u4E0D\u5230\u6B64\u8DEF\u5F91" });
  if (request.method !== "GET") return reply(405, { ok: false, error: "\u53EA\u63A5\u53D7 GET" }, { Allow: GET_ONLY_ALLOW });
  return fn(request, env || {}, deps);
}
__name(route, "route");
async function handle3(request, env, deps) {
  let res;
  try {
    res = await route(request, env || {}, deps);
  } catch (e) {
    res = reply(500, { ok: false, error: "\u4F3A\u670D\u5668\u932F\u8AA4" });
  }
  return withCors(res, request, env || {});
}
__name(handle3, "handle");
var isClosed2 = isClosed;
var isForce2 = isForce;
var openRowsOf2 = openRowsOf;
var parseCsv2 = parseCsv;
var loadComplaints2 = loadComplaints;
var _resetMemo2 = _resetMemo;
var handleCrmComplaints = handle;
var handleSubsidyNotices = handle2;
var canEnterAdminZone2 = canEnterAdminZone;
var canEditAdminZoneTools2 = canEditAdminZoneTools;
var filterNotices2 = filterNotices;
var normalizeUpstream2 = normalizeUpstream;
var MOCK_ITEMS2 = MOCK_ITEMS;
var handleSubsidyFixStatus = /* @__PURE__ */ __name((request, env, deps) => handleFixStatus(request, env || {}, deps, new URL(request.url).pathname.replace(/\/+$/, "") || "/"), "handleSubsidyFixStatus");
var index_default = {
  fetch(request, env) {
    return handle3(request, env);
  }
};
export {
  DEFAULT_ORIGINS,
  MOCK_ITEMS2 as MOCK_ITEMS,
  PREVIEW_ORIGIN_RE,
  SERVICE,
  _resetMemo2 as _resetMemo,
  _resetFixSchemaMemo,
  allowedOrigins,
  canEnterAdminZone2 as canEnterAdminZone,
  canEditAdminZoneTools2 as canEditAdminZoneTools,
  ALLOW_METHODS,
  corsOrigin,
  fixCaseKey,
  index_default as default,
  filterNotices2 as filterNotices,
  handle3 as handle,
  handleCrmComplaints,
  handleSubsidyFixStatus,
  handleSubsidyNotices,
  isClosed2 as isClosed,
  isForce2 as isForce,
  loadComplaints2 as loadComplaints,
  normalizeUpstream2 as normalizeUpstream,
  openRowsOf2 as openRowsOf,
  parseCsv2 as parseCsv,
  withCors
};
//# sourceMappingURL=index.js.map
