/**
 * 客訴回覆期限提醒：掛在既有 cron（每 2 分鐘，UTC 0-15 時），不新增排程。
 * 實際發送與開關都在資料庫函式 complaint_desk_remind_run；這裡只負責呼叫。
 * 開關預設關閉，沒有 OPS_ALERT_SECRET 時直接略過，都不會發 LINE。
 */

export async function runComplaintRemind(env, opts) {
  var secret = String((env && env.OPS_ALERT_SECRET) || (env && env.COMPLAINT_REMIND_SECRET) || '').trim();
  if (!secret) {
    return { ok: true, skipped: true, reason: 'missing-secret' };
  }
  var url = String((opts && opts.supabaseUrl) || (env && env.SUPABASE_URL) || '').replace(/\/$/, '');
  var anon = String((opts && opts.supabaseAnon) || (env && env.SUPABASE_ANON_KEY) || '').trim();
  if (!url || !anon) {
    return { ok: false, skipped: true, reason: 'no-supabase' };
  }
  var dry = !!(opts && opts.dry);
  var res = await fetch(url + '/rest/v1/rpc/complaint_desk_remind_run', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anon,
      Authorization: 'Bearer ' + anon
    },
    body: JSON.stringify({ p_secret: secret, p_dry: dry })
  });
  var text = await res.text();
  var data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!res.ok) {
    var msg = data && (data.message || data.error) ? String(data.message || data.error) : ('HTTP ' + res.status);
    if (res.status === 404 || /could not find|PGRST202|schema cache/i.test(msg)) {
      return { ok: false, skipped: true, reason: 'function-missing', error: msg };
    }
    return { ok: false, error: msg };
  }
  if (!data || data.ok === false) {
    return { ok: false, error: (data && data.error) || 'remind failed' };
  }
  return {
    ok: true,
    dry: !!data.dry,
    lineEnabled: !!data.lineEnabled,
    at: data.at || '',
    count: data.count || 0,
    skipped: !!data.skipped,
    reason: data.reason || ''
  };
}
