/**
 * 客訴處理專區：主管送出回覆前的 AI 檢查。
 * 對外只有一個函式：ComplaintAiReview.run({ complaint, reply, context, token, mount }) → Promise
 *   resolve({ send:false })                                   主管選擇回去修改（可能已改寫 reply，見 applied）
 *   resolve({ send:true, text, review })                      可以送出；text 是最後要送的文字，review 是要記錄的 AI 判定
 * AI 失敗或逾時：提示後允許照原文送出，不卡住。後端：/api/complaint-review（Pages Function，金鑰只在伺服器）。
 */
(function (global) {
  'use strict';

  /* 後端：正式網域走 Render skyfun-petition-ai 的 /api/complaint-review；測試站走同網域 Pages Function。
     可用 window.SKYFUN_COMPLAINT_AI_URL 指定完整網址；設成 'off' 則跳過 AI 檢查、回覆直接送出（緊急關閉開關）。 */
  var RENDER_API = 'https://skyfun-petition-ai.onrender.com/api/complaint-review';
  function isProdHost() {
    try { return /(?:^|\.)toolbox\.skyfunsystem\.com$/i.test(String((global.location && global.location.hostname) || '')); } catch (e) { return false; }
  }
  var API = global.SKYFUN_COMPLAINT_AI_URL || (isProdHost() ? RENDER_API : '/api/complaint-review');
  var TIMEOUT_MS = 65000;
  var styleDone = false;

  function aiDisabled() { return global.SKYFUN_COMPLAINT_AI_URL === 'off'; }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function injectStyle() {
    if (styleDone) return;
    styleDone = true;
    var st = document.createElement('style');
    st.textContent =
      '.cd-ai-dlg{border:0;border-radius:16px;padding:0;width:min(640px,94vw);max-height:90vh;box-shadow:0 20px 60px rgba(15,23,42,.35)}' +
      '.cd-ai-dlg::backdrop{background:rgba(15,23,42,.5)}' +
      '.cd-ai-box{padding:20px 22px;display:flex;flex-direction:column;gap:12px;max-height:90vh;overflow:auto;font-size:15px;color:#171c33}' +
      '.cd-ai-box h3{margin:0;font-size:19px;font-weight:800}' +
      '.cd-ai-box p{margin:0;line-height:1.6}' +
      '.cd-ai-warn{background:#fff7e6;border:1px solid #f5d28a;border-radius:10px;padding:10px 12px}' +
      '.cd-ai-ok{background:#ecfdf3;border:1px solid #a7e3bf;border-radius:10px;padding:10px 12px}' +
      '.cd-ai-err{background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:10px 12px;color:#991b1b}' +
      '.cd-ai-box ul{margin:6px 0 0;padding-left:20px;line-height:1.7}' +
      '.cd-ai-box label{font-weight:700;font-size:14px;display:block;margin-bottom:4px}' +
      '.cd-ai-box textarea{width:100%;min-height:150px;border:1px solid #cfd4e4;border-radius:10px;padding:10px;font:inherit;line-height:1.6;resize:vertical}' +
      '.cd-ai-row{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}' +
      '.cd-ai-spin{display:inline-block;width:16px;height:16px;border:3px solid #c9c2ff;border-top-color:#4438cb;border-radius:50%;animation:cdaispin .8s linear infinite;vertical-align:-3px;margin-right:6px}' +
      '@keyframes cdaispin{to{transform:rotate(360deg)}}' +
      '.cd-ai-link{background:none;border:0;color:#6b7280;text-decoration:underline;cursor:pointer;font-size:13px;padding:4px}';
    document.head.appendChild(st);
  }

  function btn(label, cls, id) {
    return '<button type="button" class="cd-btn ' + (cls || '') + '" data-ai="' + id + '">' + label + '</button>';
  }

  /** 呼叫後端；回傳 { ok, ... } 或 { ok:false, error, code } */
  function callApi(body, signal) {
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!data) return { ok: false, error: 'AI 檢查暫時無法使用（' + res.status + '）', code: 'http_' + res.status };
        return data;
      });
    });
  }

  function run(opts) {
    var original = String(opts.reply || '').trim();
    if (aiDisabled()) {
      return Promise.resolve({
        send: true,
        text: original,
        review: { at: new Date().toISOString(), model: '', answered: null, choice: 'skipped', error: 'disabled' }
      });
    }
    injectStyle();
    var host = opts.mount || document.body;
    return new Promise(function (resolve) {
      var dlg = document.createElement('dialog');
      dlg.className = 'cd-ai-dlg';
      host.appendChild(dlg);
      var done = false;
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = null;

      function finish(result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (ctrl) { try { ctrl.abort(); } catch (e) { /* ignore */ } }
        try { dlg.close(); } catch (e) { /* ignore */ }
        if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
        resolve(result);
      }
      function review(extra, review0) {
        return Object.assign({ at: new Date().toISOString(), model: (review0 && review0.model) || '' }, extra);
      }
      function setBody(html) { dlg.innerHTML = '<div class="cd-ai-box">' + html + '</div>'; }
      function bind(map) {
        Array.prototype.forEach.call(dlg.querySelectorAll('[data-ai]'), function (b) {
          b.addEventListener('click', function () { var fn = map[b.getAttribute('data-ai')]; if (fn) fn(b); });
        });
      }

      function showLoading() {
        setBody(
          '<h3>AI 正在檢查回覆內容</h3>' +
          '<p><span class="cd-ai-spin"></span>正在對照客訴內容與你的回覆，大約 5～30 秒…</p>' +
          '<div class="cd-ai-row">' + btn('取消，回去修改', '', 'cancel') + '<button type="button" class="cd-ai-link" data-ai="skip">不等了，照原文送出</button></div>'
        );
        bind({
          cancel: function () { finish({ send: false }); },
          skip: function () { finish({ send: true, text: original, review: review({ answered: null, choice: 'skipped' }) }); }
        });
      }

      function showError(msg, code) {
        setBody(
          '<h3>AI 檢查暫時無法使用</h3>' +
          '<div class="cd-ai-err">' + esc(msg || '連不上 AI 服務') + '</div>' +
          '<p>不影響送出：你可以照原文送出，或回去再看一次。</p>' +
          '<div class="cd-ai-row">' + btn('回去修改', '', 'cancel') + btn('重試檢查', '', 'retry') + btn('照原文送出', 'cd-primary', 'send') + '</div>'
        );
        bind({
          cancel: function () { finish({ send: false }); },
          retry: function () { start(); },
          send: function () { finish({ send: true, text: original, review: review({ answered: null, choice: 'original', error: String(code || msg || 'error').slice(0, 80) }) }); }
        });
      }

      function showNotAnswered(r) {
        var missing = (r.missing || []).map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('');
        setBody(
          '<h3>⚠ 回覆好像還沒回答到客訴重點</h3>' +
          '<div class="cd-ai-warn"><p>' + esc(r.summary || '請補上下列重點後再送出。') + '</p>' +
          (missing ? '<ul>' + missing + '</ul>' : '') + '</div>' +
          '<div><label>AI 建議版本（括號「請補充」的地方要換成實際內容）</label><textarea readonly>' + esc(r.suggestion) + '</textarea></div>' +
          '<div class="cd-ai-row">' + btn('回去修改', 'cd-primary', 'back') + btn('套用建議版本到回覆欄', '', 'apply') + '</div>' +
          '<label style="font-weight:400;font-size:13px"><input type="checkbox" data-ai-force> 我確認已回答到客訴重點，仍要照原文送出</label>' +
          '<div class="cd-ai-row"><button type="button" class="cd-ai-link" data-ai="force" disabled>仍照原文送出</button></div>'
        );
        var chk = dlg.querySelector('[data-ai-force]');
        var forceBtn = dlg.querySelector('[data-ai="force"]');
        chk.addEventListener('change', function () { forceBtn.disabled = !chk.checked; });
        bind({
          back: function () { finish({ send: false }); },
          apply: function () { finish({ send: false, applied: r.suggestion }); },
          force: function () {
            if (!chk.checked) return;
            finish({ send: true, text: original, review: review({ answered: false, choice: 'override', missing: r.missing, summary: r.summary }, r) });
          }
        });
      }

      function showAnswered(r) {
        setBody(
          '<h3>✅ 回覆有回答到客訴重點</h3>' +
          '<div class="cd-ai-ok"><p>' + esc(r.summary || 'AI 判斷已回應客訴的核心問題。') + '</p></div>' +
          '<div><label>AI 潤飾版（可直接修改後再送出）</label><textarea data-ai-text>' + esc(r.suggestion) + '</textarea></div>' +
          '<div class="cd-ai-row">' + btn('回去修改', '', 'back') + btn('用原文送出', '', 'orig') + btn('用潤飾版送出', 'cd-primary', 'polish') + '</div>'
        );
        var ta = dlg.querySelector('[data-ai-text]');
        bind({
          back: function () { finish({ send: false }); },
          orig: function () { finish({ send: true, text: original, review: review({ answered: true, choice: 'original', summary: r.summary }, r) }); },
          polish: function () {
            var text = String(ta.value || '').trim();
            if (!text) { ta.focus(); return; }
            finish({ send: true, text: text, review: review({ answered: true, choice: text === String(r.suggestion || '').trim() ? 'polished' : 'polished-edited', summary: r.summary }, r) });
          }
        });
      }

      function start() {
        showLoading();
        var localCtrl = ctrl; // 逾時改用自己的計時器，不影響使用者取消
        var seq = {};
        clearTimeout(timer);
        timer = setTimeout(function () { if (!done && !seq.got) { seq.got = true; showError('AI 檢查逾時（超過 ' + Math.round(TIMEOUT_MS / 1000) + ' 秒）', 'timeout'); } }, TIMEOUT_MS);
        callApi({ token: opts.token, complaint: opts.complaint, reply: original, context: opts.context || '' }, localCtrl ? localCtrl.signal : undefined)
          .then(function (r) {
            if (done || seq.got) return;
            seq.got = true;
            clearTimeout(timer);
            if (!r || !r.ok) return showError((r && r.error) || 'AI 檢查失敗', r && r.code);
            if (r.answered) showAnswered(r); else showNotAnswered(r);
          })
          .catch(function (e) {
            if (done || seq.got) return;
            seq.got = true;
            clearTimeout(timer);
            showError(e && e.message === 'Failed to fetch' ? '連不上 AI 服務' : (e && e.message) || 'AI 檢查失敗', 'network');
          });
      }

      dlg.addEventListener('cancel', function (e) { e.preventDefault(); finish({ send: false }); });
      dlg.showModal();
      start();
    });
  }

  global.ComplaintAiReview = { run: run };
})(window);
