/**
 * T-259 續約提前認列：每日排程（skyfun-admin-points refreshAdminPointsDaily）準備月結需要的資料。
 * 正式 bundle（/workspace/t259-renewal-early/worker/index.mjs）內有同一份 prepareRenewalEarlyDaily（「T259-RENEWAL-PREP」區塊，原樣複製）。
 *
 * 做什麼：
 *   1) 把本次排程已抓到的審核紀錄（本月、上月）存成精簡快照 admin-points:renewal-audit1:起日:迄日（TTL 120 天；
 *      只含「合約進入已生效」紀錄：type、targetId、no、地址、狀態、時間；不含審核人等其他欄位）。不另發請求。
 *   2) 月結需要的較早月份（目前業績月 C 的 C-3～C-1，且不早於起始月前一個月）若沒有完整快照：
 *      先用 KV 既有 audit3 快取（不發請求）；仍沒有才用 fetchAudit（快取優先）補一次。歷史已結束月份有完整快照就不再抓。
 *   3) 未來兩個月（C+1、C+2）續約快取：完整更新時 refresh；其他時段只在快取沒有時才抓（fetchRenewals 自己快取優先）。
 * 流量規則：全部序列；本次前面步驟已有 403／429／5xx／額度錯誤 → 不發任何新請求；
 *   新請求遇到任何錯誤（含 403／429／5xx）→ 立即停止後續新請求，不重試。
 * 月結計算本身（admin-points-monthly.js）只讀 KV，不呼叫公司系統。
 */

export const RENEWAL_AUDIT_PREFIX = "admin-points:renewal-audit1:";
export const RENEWAL_AUDIT_TTL = 120 * 86400;
export const RENEWAL_PREP_STOP_RE = /HTTP (?:403|429|5\d\d)|http_(?:403|429|5\d\d)|額度|quota|too many subrequests/i;

/* ==== T259-RENEWAL-PREP BEGIN（此區塊原樣複製到 Worker bundle） ==== */
/**
 * @param deps.RE            RenewalEarly（js/admin-points-core.js 的 Core.RenewalEarly）
 * @param deps.kv            env.ARREARS_KV
 * @param deps.now           排程時間（ms）
 * @param deps.fullRefresh   台北 08:00 完整更新
 * @param deps.auditPayloads [{ range:{start,end}, payload }]：本次已抓到的審核紀錄
 * @param deps.priorErrors   本次前面步驟的錯誤 [{label, error}]
 * @param deps.fetchAudit    (range) => 審核紀錄 payload（快取優先，refresh:false）
 * @param deps.fetchRenewals (range, refresh) => 續約 payload
 * @returns { steps, errors, stopped }
 */
async function prepareRenewalEarlyDaily(deps) {
  const RE = deps.RE;
  const kv = deps.kv;
  const now = Number(deps.now) || Date.now();
  const PREFIX = "admin-points:renewal-audit1:";
  const TTL = 120 * 86400;
  const STOP = /HTTP (?:403|429|5\d\d)|http_(?:403|429|5\d\d)|額度|quota|too many subrequests/i;
  const steps = [];
  const errors = [];
  const prior = (deps.priorErrors || []).find((e) => STOP.test(String((e && (e.error || e.message)) || e || "")));
  let stopped = prior ? `前面步驟已停止（${prior.label || ""}）` : "";
  if (!RE || !kv) return { steps, errors, stopped: stopped || "缺少 RenewalEarly 或 KV" };
  const todayTpe = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const C = RE.perfIdxOfDate(todayTpe);
  const START_IDX = RE.idxOf(RE.START.year, RE.START.month);
  const at = new Date(now).toISOString();
  const keyOf = (m) => `${PREFIX}${m.start}:${m.end}`;
  const complete = (p, m) => {
    const t = Date.parse(String((p && p.fetchedAt) || ""));
    return Number.isFinite(t) && t >= Date.parse(`${m.end}T16:00:00.000Z`);
  };
  const readJson = async (k) => {
    try {
      const raw = await kv.get(k);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };
  const written = new Set();
  const writeSnap = async (m, payload, source) => {
    const snap = RE.snapshotOf(payload, { start: m.start, end: m.end, at });
    snap.source = source;
    await kv.put(keyOf(m), JSON.stringify(snap), { expirationTtl: TTL });
    written.add(keyOf(m));
    steps.push({ snapshot: m.key, rows: snap.rows.length, complete: complete(snap, m), source });
  };
  const fail = (label, err) => {
    const msg = String((err && err.message) || err || "失敗");
    errors.push({ label, error: msg });
    if (!stopped) stopped = `${label}：${msg}`;
  };
  if (C == null || C < START_IDX - 1) return { steps, errors, stopped };

  /* 1) 本次已抓到的審核紀錄 → 快照（不發請求） */
  for (const a of deps.auditPayloads || []) {
    if (!a || !a.range || !RE.payloadOk(a.payload)) continue;
    const m = RE.monthOfIdx(RE.perfIdxOfDate(a.range.end));
    if (m.start !== a.range.start || m.end !== a.range.end) continue;
    try {
      await writeSnap(m, a.payload, "daily");
    } catch (err) {
      errors.push({ label: `續約生效快照 ${m.key}`, error: String((err && err.message) || err) });
    }
  }

  /* 2) 月結需要的較早月份：有完整快照就跳過；否則 KV audit3 → fetchAudit（快取優先） */
  for (let i = Math.max(C - 3, START_IDX - 1); i <= C - 1; i++) {
    const m = RE.monthOfIdx(i);
    if (written.has(keyOf(m))) continue;
    const snap = await readJson(keyOf(m));
    if (snap && RE.payloadOk(snap) && complete(snap, m)) continue;
    const cached = await readJson(`admin-points:audit3:${m.start}:${m.end}`);
    if (cached && RE.payloadOk(cached) && complete(cached, m)) {
      try {
        await writeSnap(m, cached, "audit3-cache");
      } catch (err) {
        errors.push({ label: `續約生效快照 ${m.key}`, error: String((err && err.message) || err) });
      }
      continue;
    }
    if (stopped) {
      steps.push({ snapshot: m.key, skipped: stopped });
      continue;
    }
    try {
      const p = await deps.fetchAudit(m);
      if (!RE.payloadOk(p)) throw new Error((p && p.error) || "審核紀錄回傳格式錯誤");
      await writeSnap(m, p, "fetch");
    } catch (err) {
      fail(`續約提前認列：審核紀錄 ${m.key}`, err);
    }
  }

  /* 3) 未來兩個月續約 */
  for (let k = 1; k <= RE.SPAN; k++) {
    const m = RE.monthOfIdx(C + k);
    if (stopped) {
      steps.push({ renewals: m.key, skipped: stopped });
      continue;
    }
    try {
      const p = await deps.fetchRenewals(m, !!deps.fullRefresh);
      if (!RE.payloadOk(p)) throw new Error((p && p.error) || "續約回傳格式錯誤");
      steps.push({ renewals: m.key, rows: p.rows.length, cached: !!p.cached });
    } catch (err) {
      fail(`續約提前認列：續約 ${m.key}`, err);
    }
  }
  return { steps, errors, stopped };
}
/* ==== T259-RENEWAL-PREP END ==== */

export { prepareRenewalEarlyDaily };
