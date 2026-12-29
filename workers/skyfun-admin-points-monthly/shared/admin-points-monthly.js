/**
 * 行政績效：每月 29 日台北 08:30 自動算出「剛結束業績月」每人點數，寫入 Supabase admin_perf_month_result。
 * 之後台北 09:00 的 DB 排程 admin-miss-target-monthly（admin_miss_target_cron）判斷 < 250 點並通知。
 *
 * 安全界線（硬規定）：
 *   - 不呼叫 skyfunsystem.com，也不 import skyfun-core.js 任何會抓公司系統的函式。
 *   - 只讀 env.ARREARS_KV 既有快取（KV.get；不寫快取）；只呼叫 env.SUPABASE_URL 底下的 REST，其他主機一律拒絕。
 *   - KV 只寫一個狀態 key：admin-points-monthly:status（TTL 90 天）。
 *   - T-259（2026-12 業績月起）：另讀 M+1、M+2 續約（admin-points:renewals1）與判斷需要的較早審核快照
 *     （admin-points:renewal-audit1，由每日排程 renewal-early-prep.js 準備；沒有再讀 audit3），缺少記 renewEarly 缺口（partial）。
 *   - 不印、不記錄任何金鑰；錯誤訊息會先遮蔽金鑰再記錄。
 *
 * 計算與前端行政績效中心同一份核心（shared/admin-points-core.js 由 /workspace/admin-points-monthly/sync-core.sh
 * 從工具箱 js/admin-points-core.js 原樣複製），呼叫 Core.computeMonthFromPayloads。
 */
import Core from "./admin-points-core.js";

export const STATUS_KEY = "admin-points-monthly:status";
export const STATUS_TTL_SECONDS = 90 * 86400;
export const WRITE_SOURCE = "worker-cron";
export const WRITE_BY = "admin-points-monthly";
const TPE_OFFSET_MS = 8 * 3600 * 1000;
/** 主要時段：台北 08:30（UTC 00:30，既有 cron `*\/10 0 * * *` 的其中一個 tick） */
const RUN_HOUR_TPE = 8;
const RUN_MINUTE = 30;
const RETRY_MINUTES = [40, 50];

const pad2 = (n) => String(n).padStart(2, "0");

/* ───────────── 時間 ───────────── */

/** 台北時間的年月日時分（不依賴執行環境時區） */
export function taipeiParts(ms) {
  const d = new Date(Number(ms) + TPE_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}

/** 與 DB admin_miss_target_cron 相同規則：台北日 >= 29 → 本月 YYYY-MM；否則上個月 */
export function closingMonthOf(ms) {
  const t = taipeiParts(ms);
  if (t.d >= 29) return `${t.y}-${pad2(t.m)}`;
  const y = t.m === 1 ? t.y - 1 : t.y;
  const m = t.m === 1 ? 12 : t.m - 1;
  return `${y}-${pad2(m)}`;
}

function monthlyDisabled(env) {
  return String(env?.MONTHLY_POINTS_ENABLED ?? "").trim() === "0";
}

/**
 * 是否該跑：台北日 == 29、台北 08 點，且（分鐘 == 30，或 分鐘 ∈ {40,50} 且狀態不是當月 done）。
 * 環境變數 MONTHLY_POINTS_ENABLED=0 可關閉（第三個參數傳 env）。
 * @returns { run, month, reason }
 */
export function shouldRunMonthly(scheduledTimeMs, status, env) {
  const t = taipeiParts(scheduledTimeMs);
  const month = `${t.y}-${pad2(t.m)}`;
  if (monthlyDisabled(env)) return { run: false, month, reason: "disabled" };
  if (t.d !== 29) return { run: false, month, reason: "not-29th" };
  if (t.hh !== RUN_HOUR_TPE) return { run: false, month, reason: "not-run-hour" };
  if (t.mm === RUN_MINUTE) return { run: true, month, reason: "primary" };
  if (RETRY_MINUTES.includes(t.mm)) {
    const done = !!status && status.month === month && status.state === "done";
    return { run: !done, month, reason: done ? "already-done" : "retry" };
  }
  return { run: false, month, reason: "not-run-minute" };
}

/* ───────────── 安全：金鑰遮蔽、只准打 Supabase ───────────── */

const SECRET_ENV_KEYS = ["SUPABASE_SERVICE_ROLE", "OPS_ALERT_SECRET", "RPA_TRIGGER_SECRET", "SUPABASE_ANON_KEY"];

/** 把訊息裡的金鑰（env 內的值、JWT 樣式字串）換成 ***，並截斷長度 */
export function redact(env, msg) {
  let s = String(msg ?? "");
  for (const k of SECRET_ENV_KEYS) {
    const v = env && typeof env[k] === "string" ? env[k] : "";
    if (v && v.length >= 6) s = s.split(v).join("***");
  }
  s = s.replace(/eyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,}/g, "***");
  s = s.replace(/\b(sb_secret|sb_publishable)_[\w-]+/g, "***");
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

function supabaseBase(env) {
  const base = String(env?.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  let u;
  try {
    u = new URL(base);
  } catch {
    throw new Error("SUPABASE_URL 未設定或格式不對");
  }
  if (u.protocol !== "https:" || u.pathname.replace(/\/+$/, "") !== "" || u.search || u.hash) {
    throw new Error("SUPABASE_URL 必須是 https://<host>（不可含路徑）");
  }
  if (/(^|\.)skyfunsystem\.com$/i.test(u.hostname)) throw new Error("SUPABASE_URL 不可指向公司系統");
  return { base, host: u.host };
}

/** 只准呼叫 SUPABASE_URL 底下的網址；其他主機一律拒絕 */
export function assertSupabaseUrl(env, url) {
  const { base, host } = supabaseBase(env);
  const s = String(url || "");
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error("拒絕：網址格式不對");
  }
  if (!s.startsWith(`${base}/`) || u.host !== host || u.protocol !== "https:") {
    throw new Error(`拒絕：只允許呼叫 SUPABASE_URL（${u.host || "?"} 不允許）`);
  }
  return s;
}

function serviceKey(env) {
  const key = String(env?.SUPABASE_SERVICE_ROLE || "").trim();
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE 未設定");
  return key;
}

async function supabaseRpc(env, fn, body) {
  const { base } = supabaseBase(env);
  const url = assertSupabaseUrl(env, `${base}/rest/v1/rpc/${fn}`);
  const key = serviceKey(env);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(body),
    redirect: "error"
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const detail = data && typeof data === "object" ? data.message || data.error || data.hint || "" : "";
    throw new Error(redact(env, `${fn} HTTP ${res.status}${detail ? `：${detail}` : ""}`));
  }
  if (data === null) throw new Error(`${fn} 回應不是 JSON（HTTP ${res.status}）`);
  return data;
}

/* ───────────── 讀快取（只讀 KV） ───────────── */

/** 線上快取 key（與 shared/skyfun-core.js fetchAdminPoints* 完全相同） */
export function cacheKeys(range) {
  const s = range.start;
  const e = range.end;
  const month = `${range.year}-${pad2(range.month)}`;
  return {
    audit: `admin-points:audit3:${s}:${e}`,
    expenses: `admin-points:expenses2:${s}:${e}`,
    term: `admin-points:terminations1:${s}:${e}`,
    renew: `admin-points:renewals1:${s}:${e}`,
    dis: `admin-points:disable-credits5:${s}:${e}`,
    lvrV2: `lvr-credits-v2:${month}`,
    lvrLegacy: `lvr-backfill:${month}`
  };
}

function kvOf(env) {
  const kv = env?.ARREARS_KV;
  if (!kv || typeof kv.get !== "function") throw new Error("ARREARS_KV 未綁定");
  return kv;
}

async function kvRaw(kv, key) {
  const raw = await kv.get(key);
  return raw == null || raw === "" ? null : String(raw);
}

/** 對應線上 fetchAdminPoints* 的快取命中：{ ...JSON.parse(cached), cached: true }；沒有或壞掉 → missing:true（不 fallback 抓公司系統） */
async function readAdminPointsCache(kv, key) {
  const raw = await kvRaw(kv, key);
  if (raw == null) return { missing: true, reason: "沒有快取", key };
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return { missing: true, reason: "快取內容不是物件", key };
    return { ...v, cached: true };
  } catch {
    return { missing: true, reason: "快取 JSON 壞掉", key };
  }
}

/**
 * 只讀 KV 快取。回傳：
 *   audit／expenses／term／renew／dis：同線上快取命中形狀，缺 → { missing:true, reason, key }
 *   lvrV2：同 getLvrCreditsV2（沒有 → empty:true 且 missing:true）
 *   legacy：同 getLvrBackfill 有資料時的形狀；沒有或壞掉 → null（前端也是 null 就略過）
 *   lvr：前端 fetchLvrBackfill 的形狀 { ...lvrV2, legacy }，直接給 Core.computeMonthFromPayloads
 */
export async function readCachesOnly(env, range) {
  const kv = kvOf(env);
  const keys = cacheKeys(range);
  const month = `${range.year}-${pad2(range.month)}`;
  const [audit, expenses, term, renew, dis, v2Raw, legacyRaw] = await Promise.all([
    readAdminPointsCache(kv, keys.audit),
    readAdminPointsCache(kv, keys.expenses),
    readAdminPointsCache(kv, keys.term),
    readAdminPointsCache(kv, keys.renew),
    readAdminPointsCache(kv, keys.dis),
    kvRaw(kv, keys.lvrV2),
    kvRaw(kv, keys.lvrLegacy)
  ]);

  let lvrV2;
  if (v2Raw == null) {
    lvrV2 = { ok: true, month, start: range.start, end: range.end, credits: [], contracts: [], empty: true, version: 2, missing: true, reason: "沒有快取" };
  } else {
    try {
      const v = JSON.parse(v2Raw);
      if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not object");
      lvrV2 = { ...v, ok: true, version: 2 };
    } catch {
      lvrV2 = { ok: true, month, credits: [], contracts: [], empty: true, version: 2, missing: true, reason: "快取 JSON 壞掉" };
    }
  }

  let legacy = null;
  let legacyNote = "";
  if (legacyRaw == null) {
    legacyNote = "沒有快取";
  } else {
    try {
      const data = JSON.parse(legacyRaw);
      if (!data || typeof data !== "object") throw new Error("not object");
      legacy = {
        ok: true,
        month,
        start: range.start,
        end: range.end,
        credits: Array.isArray(data.credits) ? data.credits : [],
        checkedIds: Array.isArray(data.checkedIds) ? data.checkedIds : Object.keys(data.checked || {}),
        skyfunCalls: Number(data.skyfunCalls) || 0,
        finishedAt: data.finishedAt || "",
        done: true,
        empty: false
      };
    } catch {
      legacyNote = "快取 JSON 壞掉";
    }
  }

  return { audit, expenses, term, renew, dis, lvrV2, legacy, legacyNote, lvr: { ...lvrV2, legacy }, keys };
}

/* ───────────── T-259 續約提前認列（只讀 KV） ───────────── */

/** 每日排程寫的精簡「合約已生效」審核快照（renewal-early-prep.js） */
export function renewalAuditKey(range) {
  return `admin-points:renewal-audit1:${range.start}:${range.end}`;
}

function fetchedAfterEnd(p, range) {
  const endMs = monthEndMs(range);
  if (endMs == null) return true;
  const t = Date.parse(String((p && p.fetchedAt) || ""));
  return Number.isFinite(t) && t >= endMs;
}

/**
 * 讀業績月 M 提前認列需要的額外快取：續約 M+1、M+2（admin-points:renewals1）；
 * 判斷需要的較早審核紀錄（先讀快照 renewal-audit1，沒有或不完整再讀 audit3）。
 * 缺少／過期 → gaps（source "renewEarly"）；讀不到的審核月份由 rowsForMonth 標 unknown（該筆不計）再另記缺口。
 * @returns { applies, renewals:[{year,month,payload}], audits:[{year,month,payload}], gaps, notes }
 */
export async function readRenewalEarly(env, range, baseRenew) {
  const RE = Core.RenewalEarly;
  const out = { applies: false, renewals: [], audits: [], gaps: [], notes: [] };
  if (!RE || !RE.applies(range.year, range.month)) return out;
  out.applies = true;
  const kv = kvOf(env);
  const plan = RE.plan(range.year, range.month);
  for (const m of plan.renewMonths) {
    const p = await readAdminPointsCache(kv, cacheKeys(m).renew);
    let reason = "";
    if (!p || p.missing) reason = (p && p.reason) || "沒有快取";
    else if (p.error) reason = `讀取錯誤：${String(p.error).slice(0, 120)}`;
    else if (Number(p.pending) > 0) reason = `還有 ${Number(p.pending)} 件補抓中（pending）`;
    else if (!Array.isArray(p.rows)) reason = "快取沒有 rows";
    else if (!fetchedAfterEnd(p, range)) reason = `快取抓取時間 ${p.fetchedAt || "（無）"} 早於業績月結束`;
    if (reason) out.gaps.push({ source: "renewEarly", reason: `${m.key} 續約（提前認列用）${reason}` });
    out.renewals.push({ year: m.year, month: m.month, payload: RE.payloadOk(p) ? p : { missing: true, reason } });
  }
  const need = RE.neededAuditMonths({ range, renew: baseRenew, renewExtra: out.renewals });
  for (const m of need) {
    const snap = await readAdminPointsCache(kv, renewalAuditKey(m));
    if (RE.payloadOk(snap) && fetchedAfterEnd(snap, m)) {
      out.audits.push({ year: m.year, month: m.month, payload: snap });
      continue;
    }
    const audit = await readAdminPointsCache(kv, cacheKeys(m).audit);
    if (RE.payloadOk(audit) && fetchedAfterEnd(audit, m)) {
      out.audits.push({ year: m.year, month: m.month, payload: audit });
      continue;
    }
    out.notes.push(`${m.key} 審核紀錄（續約提前認列判斷用）沒有完整快照`);
    out.audits.push({ year: m.year, month: m.month, payload: { missing: true } });
  }
  return out;
}

/**
 * 依提前認列規則產生給 Core.computeMonthFromPayloads 的續約 payload（bundle 內同一段程式）。
 * @returns { renew: payload, summary, gaps }
 */
export function renewForMonthly(range, caches, early) {
  const RE = Core.RenewalEarly;
  if (!early || !early.applies) return { renew: caches.renew, summary: null, gaps: [] };
  const res = RE.rowsForMonth({ range, renew: caches.renew, audit: caches.audit, renewExtra: early.renewals, auditExtra: early.audits });
  const gaps = [];
  if (res.unknown.length) {
    gaps.push({
      source: "renewEarly",
      reason: `${res.unknown.length} 件續約缺 ${res.missingAudit.join("、")} 審核紀錄，無法確認是否已在前月認列，暫不計（避免重複計點）`
    });
  }
  const summary = { early: res.early, movedOut: res.movedOut, unknown: res.unknown.length, missingRenew: res.missingRenew, missingAudit: res.missingAudit, counted: res.rows.length };
  return { renew: RE.toPayload(res.rows, RE.payloadOk(caches.renew) ? caches.renew : null), summary, gaps };
}

/* ───────────── Supabase ───────────── */

/** POST {SUPABASE_URL}/rest/v1/rpc/admin_points_payload（service_role 專用，回傳同 admin_points_view） */
export async function fetchSupabasePayload(env, range) {
  const data = await supabaseRpc(env, "admin_points_payload", { p_start: range.start, p_end: range.end });
  if (!data || typeof data !== "object" || data.ok !== true) {
    throw new Error(redact(env, `admin_points_payload 回傳失敗：${(data && data.error) || "ok 不是 true"}`));
  }
  if (!Array.isArray(data.staff) || !data.staff.length) throw new Error("admin_points_payload 沒有人力明細（staff 是空的）");
  return data;
}

/* ───────────── 缺口判定 ───────────── */

const SOURCE_LABEL = {
  audit: "審核時間紀錄",
  expenses: "補助審核",
  term: "解約",
  renew: "續約",
  dis: "同租期停用",
  lvr: "實登 v2",
  supabase: "人力明細／手填（Supabase）"
};

/** 業績月結束的瞬間（台北 end+1 日 00:00 = UTC end 16:00） */
function monthEndMs(range) {
  if (!range?.end) return null;
  const t = Date.parse(`${range.end}T16:00:00.000Z`);
  return Number.isFinite(t) ? t : null;
}

/**
 * 缺口判定。
 *   - audit 缺（missing 或沒有 rows）→ fatal
 *   - expenses／term／renew／dis 缺、pending>0、error → 一般缺口
 *   - 實登 v2 缺（empty）或 error → 一般缺口
 *   - 傳入 range 時：快取抓取時間（fetchedAt／finishedAt）早於業績月結束 → 一般缺口（可能少了最後一天）
 *   - 舊補點 lvr-backfill 缺不算缺口，只記 notes
 * @returns { fatal, partial, gaps:[{source,reason}], notes:[] }
 */
export function analyzeGaps({ audit, expenses, term, renew, dis, lvr, legacyNote, range } = {}) {
  const gaps = [];
  const notes = [];
  let fatal = false;
  const endMs = monthEndMs(range);
  const stale = (iso) => {
    if (endMs == null) return false;
    const t = Date.parse(String(iso || ""));
    return !Number.isFinite(t) || t < endMs;
  };

  if (!audit || audit.missing || !Array.isArray(audit.rows)) {
    fatal = true;
    gaps.push({ source: "audit", reason: (audit && audit.reason) || "快取沒有 rows", fatal: true });
  } else if (audit.error) {
    gaps.push({ source: "audit", reason: `讀取錯誤：${String(audit.error).slice(0, 120)}` });
  } else if (stale(audit.fetchedAt)) {
    gaps.push({ source: "audit", reason: `快取抓取時間 ${audit.fetchedAt || "（無）"} 早於業績月結束` });
  }

  for (const [source, p] of [["expenses", expenses], ["term", term], ["renew", renew], ["dis", dis]]) {
    if (!p || p.missing) gaps.push({ source, reason: (p && p.reason) || "沒有快取" });
    else if (p.error) gaps.push({ source, reason: `讀取錯誤：${String(p.error).slice(0, 120)}` });
    else if (Number(p.pending) > 0) gaps.push({ source, reason: `還有 ${Number(p.pending)} 件補抓中（pending）` });
    else if (!Array.isArray(p.rows)) gaps.push({ source, reason: "快取沒有 rows" });
    else if (stale(p.fetchedAt)) gaps.push({ source, reason: `快取抓取時間 ${p.fetchedAt || "（無）"} 早於業績月結束` });
  }

  if (!lvr || lvr.missing || lvr.empty || !Core.lvrFromRegistrarOf(lvr)) {
    gaps.push({ source: "lvr", reason: (lvr && lvr.reason) || "該月實登 v2 尚未產生（empty）" });
  } else if (lvr.error) {
    gaps.push({ source: "lvr", reason: `讀取錯誤：${String(lvr.error).slice(0, 120)}` });
  } else if (stale(lvr.finishedAt)) {
    gaps.push({ source: "lvr", reason: `實登 v2 完成時間 ${lvr.finishedAt || "（無）"} 早於業績月結束` });
  }

  if (!lvr || !lvr.legacy) {
    notes.push(`舊實登補點 lvr-backfill ${legacyNote || "沒有快取"}：「存實登順便產編」的產編點不計（前端同樣略過），不算缺口`);
  }

  return { fatal, partial: !fatal && gaps.length > 0, gaps, notes };
}

/* ───────────── 狀態 ───────────── */

export async function readStatus(env) {
  try {
    const raw = await kvOf(env).get(STATUS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** KV 唯一允許寫入的 key */
async function writeStatus(env, status) {
  try {
    await kvOf(env).put(STATUS_KEY, JSON.stringify(status), { expirationTtl: STATUS_TTL_SECONDS });
  } catch (err) {
    console.log("admin-points-monthly status write failed", JSON.stringify({ error: redact(env, err && err.message ? err.message : err) }));
  }
}

function logSummary(env, status) {
  console.log(
    "admin-points-monthly",
    JSON.stringify({
      month: status.month,
      state: status.state,
      written: status.written,
      skipped: (status.skipped || []).length,
      gaps: (status.gaps || []).map((g) => g.source),
      ...(status.error ? { error: redact(env, status.error) } : {})
    })
  );
}

/* ───────────── 主流程 ───────────── */

/** 寫入對象：與前端原「月結」按鈕相同——人力明細在職行政（group==='行政'），不含工讀生 */
function eligiblePeople(result) {
  return (result?.people || []).filter((p) => p.group === "行政" && p.kind !== "工讀生");
}

/**
 * @param opts.scheduledTime 排程時間（ms）；沒給 month 時用它算「剛結束的業績月」
 * @param opts.month 'YYYY-MM'（選用）
 * @param opts.dry   true：跑到寫入前為止，回傳將寫入的 rows／略過清單；不寫 Supabase、不寫 KV 狀態
 * @param opts.force true：允許業績月尚未結束（台北 <= 該月 28 日）也寫入（預設拒絕）
 */
export async function runMonthlyPoints(env, opts = {}) {
  const { scheduledTime, dry = false, force = false } = opts;
  const now = Number(scheduledTime) || Date.now();
  const status = {
    month: "",
    state: "error",
    at: new Date().toISOString(),
    scheduledAt: new Date(now).toISOString(),
    written: 0,
    skipped: [],
    skippedDetail: [],
    gaps: [],
    notes: [],
    dry: !!dry
  };
  let rows = [];
  try {
    const month = String(opts.month || closingMonthOf(now)).trim();
    const mm = month.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
    if (!mm) throw new Error("month 格式須 YYYY-MM");
    status.month = month;
    const year = Number(mm[1]);
    const mon = Number(mm[2]);
    if (Core.beforeFirstPerf(year, mon)) {
      status.state = "skipped";
      status.notes.push("早於點數制度起算月份，不處理");
      return finishRun(env, status, rows, dry);
    }
    const range = Core.perfMonthRange(year, mon);
    status.range = { start: range.start, end: range.end };
    const endMs = monthEndMs(range);
    if (!force && endMs != null && now < endMs) {
      status.state = "skipped";
      status.notes.push("業績月尚未結束（台北 28 日以前），不寫入；需要時用 force");
      return finishRun(env, status, rows, dry);
    }

    const caches = await readCachesOnly(env, range);
    // T-259：續約提前認列需要的 M+1、M+2 續約與較早審核紀錄（只讀 KV）
    const early = await readRenewalEarly(env, range, caches.renew);
    let sb = null;
    let sbError = "";
    try {
      sb = await fetchSupabasePayload(env, range);
    } catch (err) {
      sbError = redact(env, err && err.message ? err.message : err);
    }

    const gap = analyzeGaps({ ...caches, range });
    status.gaps = gap.gaps;
    status.notes.push(...gap.notes);
    if (sbError) status.gaps.push({ source: "supabase", reason: sbError, fatal: true });

    if (gap.fatal || sbError) {
      status.state = "fatal";
      status.notes.push("致命缺口：不寫入任何列");
      return finishRun(env, status, rows, dry);
    }

    const renewEarly = renewForMonthly(range, caches, early);
    const earlyGaps = [...early.gaps, ...renewEarly.gaps];
    status.gaps.push(...earlyGaps);
    status.notes.push(...early.notes);
    if (renewEarly.summary) status.renewEarly = renewEarly.summary;

    const { result } = Core.computeMonthFromPayloads({
      range,
      audit: caches.audit,
      expenses: caches.expenses,
      term: caches.term,
      renew: renewEarly.renew,
      dis: caches.dis,
      sb,
      lvr: caches.lvr
    });

    const partial = gap.partial || earlyGaps.length > 0;
    const gapSources = [...new Set(status.gaps.map((g) => g.source))];
    let invalid = 0;
    for (const p of eligiblePeople(result)) {
      const pts = p?.month?.total;
      if (typeof pts !== "number" || !Number.isFinite(pts)) {
        invalid += 1;
        status.skipped.push(p.name);
        status.skippedDetail.push({ name: p.name, points: null, reason: "點數不是有限數字（資料不足）" });
        continue;
      }
      if (partial && pts < Core.STAGE_1) {
        status.skipped.push(p.name);
        status.skippedDetail.push({ name: p.name, points: pts, reason: `資料不足（缺口：${gapSources.join("、")}）`, sources: gapSources });
        continue;
      }
      rows.push({ name: p.name, points: pts });
    }
    status.peopleCount = eligiblePeople(result).length;
    status.state = partial || invalid ? "partial" : "done";
    if (invalid) status.gaps.push({ source: "points", reason: `${invalid} 人點數不是數字` });

    if (!rows.length) {
      status.notes.push("沒有可寫入的列（RPC 會拒絕空陣列），未呼叫寫入");
      if (status.state === "done") status.state = "fatal";
      return finishRun(env, status, rows, dry);
    }
    if (dry) return finishRun(env, status, rows, dry);

    const w = await supabaseRpc(env, "admin_perf_month_result_write", {
      p_month: month,
      p_rows: rows,
      p_finalized: true,
      p_source: WRITE_SOURCE,
      p_by: WRITE_BY
    });
    if (!w || w.ok !== true) throw new Error(redact(env, `admin_perf_month_result_write 失敗：${(w && w.error) || "ok 不是 true"}`));
    status.written = Number(w.rows) || rows.length;
    return finishRun(env, status, rows, dry);
  } catch (err) {
    status.state = "error";
    status.error = redact(env, err && err.message ? err.message : err);
    status.written = 0;
    return finishRun(env, status, rows, dry);
  }
}

async function finishRun(env, status, rows, dry) {
  status.at = new Date().toISOString();
  logSummary(env, status);
  if (!dry) await writeStatus(env, status);
  const out = { ok: status.state === "done" || status.state === "partial" || status.state === "skipped", ...status };
  if (dry) out.rows = rows;
  return out;
}

/**
 * 排程入口（src/index.js scheduled 呼叫）：到時才跑；任何例外都吞掉，不讓排程拋出。
 * 非 29 日的 tick 不讀任何 KV、不打任何網路。
 */
export async function runMonthlyIfDue(controller, env) {
  try {
    const t = Number(controller && controller.scheduledTime) || Date.now();
    const pre = shouldRunMonthly(t, null, env);
    if (!pre.run) return { ran: false, ...pre };
    let due = pre;
    if (pre.reason === "retry") due = shouldRunMonthly(t, await readStatus(env), env);
    if (!due.run) {
      console.log("admin-points-monthly skip", JSON.stringify({ month: due.month, reason: due.reason }));
      return { ran: false, ...due };
    }
    const out = await runMonthlyPoints(env, { scheduledTime: t, month: due.month });
    return { ran: true, reason: due.reason, ...out };
  } catch (err) {
    console.log("admin-points-monthly error", JSON.stringify({ error: redact(env, err && err.message ? err.message : err) }));
    return { ran: false, error: "exception" };
  }
}
