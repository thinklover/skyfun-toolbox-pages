/**
 * Supabase 前端設定（GitHub Pages / Render 共用帳號）
 */
window.SKYFUN_SUPABASE = {
  url: 'https://xpbownhiedurytlyqszu.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhwYm93bmhpZWR1cnl0bHlxc3p1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYyNzM1NTYsImV4cCI6MjEwMTg0OTU1Nn0.UsrQ042IYFNwPn31LfkpYGAZP6Gg4blf2O0JSMUvk5Q'
};

/** 行政 QA 手動同步試算表（Apps Script Web App URL；需重新部署後更新。平常用試算表選單／每日 08:00 觸發器） */
window.SKYFUN_QA_SHEETS_SYNC_URL = '';

/**
 * T-207：全站單一 Supabase client。
 * 第一次呼叫才用 window.supabase.createClient 建立並快取在 window.__skyfunSupabaseClient，之後都回同一個實例
 * （避免各模組各自 createClient，多個 GoTrue client 搶同一個 storage key、各自起 refresh timer）。
 * 本站登入走自建 RPC（toolbox_enter／toolbox_me），不使用 sb.auth.*，所以關閉 session 持久化與自動 refresh。
 * SDK 未載入或設定缺少時回傳 null（呼叫端維持原本的錯誤處理）。
 */
window.getSkyfunSupabase = function getSkyfunSupabase() {
  if (window.__skyfunSupabaseClient) return window.__skyfunSupabaseClient;
  var cfg = window.SKYFUN_SUPABASE || {};
  var url = String(cfg.url || '').trim().replace(/\/$/, '');
  var anonKey = String(cfg.anonKey || cfg.anon_key || '').trim();
  if (!url || !anonKey || /xxxx\.supabase/.test(url)) return null;
  if (!window.supabase || typeof window.supabase.createClient !== 'function') return null;
  window.__skyfunSupabaseClient = window.supabase.createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });
  return window.__skyfunSupabaseClient;
};
