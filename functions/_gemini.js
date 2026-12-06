// Gemini 呼叫（Pages Function 共用）：金鑰只從伺服器端 env.GEMINI_API_KEY 讀取（Pages secret），不進前端、不寫 log。
// 模型過載（503/429）或停用（404）時自動換下一個模型，避免單一模型忙碌就整個 AI 功能沒反應。
const DEFAULT_CHAIN = ['gemini-3.6-flash', 'gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const PER_CALL_MS = 22000;
const TOTAL_MS = 50000;

export function modelChain(env) {
  const first = String((env && env.GEMINI_MODEL) || '').trim();
  return [...new Set([first, ...DEFAULT_CHAIN].filter(Boolean))];
}

/** 回傳 { text, model }；失敗丟出 Error（message 為可給使用者看的中文，err.code 為原因代碼） */
export async function askGemini(env, prompt, opts) {
  const key = String((env && env.GEMINI_API_KEY) || '').trim();
  const fail = (code, msg) => Object.assign(new Error(msg), { code });
  if (!key) throw fail('no_key', 'AI 服務尚未設定金鑰');
  const started = Date.now();
  let last = null;
  for (const model of modelChain(env)) {
    if (Date.now() - started > TOTAL_MS - 4000) break;
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: (opts && opts.maxOutputTokens) || 8192, responseMimeType: 'application/json' }
        }),
        signal: AbortSignal.timeout(Math.min(PER_CALL_MS, TOTAL_MS - (Date.now() - started)))
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const status = res.status;
        last = fail(status === 429 ? 'quota' : status === 400 || status === 403 ? 'key' : 'upstream',
          status === 429 ? 'AI 額度忙碌中，請稍後再試' : status === 400 || status === 403 ? 'AI 金鑰或模型設定有誤，請聯絡管理員' : '暫時連不上 AI，請稍後再試');
        last.status = status;
        if (status === 400 || status === 403) throw last; // 金鑰問題換模型也沒用
        continue; // 503／429／404／5xx：換下一個模型
      }
      const parts = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
      const text = Array.isArray(parts) ? parts.map((p) => String((p && p.text) || '')).join('').trim() : '';
      if (!text) { last = fail('empty', 'AI 沒有產生內容，請再按一次'); continue; }
      return { text, model };
    } catch (e) {
      if (e && (e.code === 'key')) throw e;
      last = e && e.name === 'TimeoutError' ? fail('timeout', 'AI 回應逾時，請再按一次') : (e && e.code ? e : fail('network', '暫時連不上 AI，請稍後再試'));
    }
  }
  throw last || fail('upstream', '暫時連不上 AI，請稍後再試');
}

/** 從 AI 回覆取出第一個 JSON 物件 */
export function parseJsonObject(text) {
  const s = String(text || '');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : s;
  const a = body.indexOf('{');
  const b = body.lastIndexOf('}');
  if (a < 0 || b < a) throw Object.assign(new Error('AI 回覆格式不正確，請再按一次'), { code: 'format' });
  try { return JSON.parse(body.slice(a, b + 1)); } catch { throw Object.assign(new Error('AI 回覆格式不正確，請再按一次'), { code: 'format' }); }
}
