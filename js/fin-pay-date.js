/**
 * T-279（為倢 2026-12-31 10:43）「財務按結案要跳出預計出帳日期才可以結案送出 然後前台的案件也要有出現預計出帳時間」
 *
 * 為倢 2026-12-31 12:43：「預計出帳日期」改名為「出帳完成日」（只改顯示文字；DB 欄位 expected_pay_date／RPC 參數不變）。
 *
 * 財會專區共用：
 * 為倢 2026-12-31 11:14：以下類別結案「不用填」出帳完成日（必填檢查只在前端，資料庫只負責儲存）：
 *   領據照會完成／金流明細表調閱申請（含舊名「補件與資料查詢」）／止付通知／社宅催收管理相關問題／商辦部
 *
 *   FinPayDate.ask({ id, note, title, optional }) → Promise<{ date: 'YYYY-MM-DD' | '', note } | null>
 *     結案前跳出對話框：出帳完成日（input type=date）＋通過備註（帶入原本內容，可修改）。
 *     optional=false（預設）：必填（紅色 *）；optional=true：標示「（選填）」，可留空（date 回 ''），填了無效日期仍擋。
 *     取消／Esc／點背景 → null（不送出）。同一時間只會有一個對話框；確認後按鈕立即停用（防重複送出）。
 *   FinPayDate.format(v) → 'YYYY/MM/DD'（字串直接切，不經 Date／時區，不會差一天）；沒有或格式不對 → ''
 *   FinPayDate.isValid(v) → 是否為 2000-01-01～2099-12-31 的有效日期（同伺服器規則）
 *   FinPayDate.isOptional(issueType) → 此類別結案時日期是否選填（前後台共用同一份名單 OPTIONAL_TYPES）
 *   FinPayDate.serverMsg(msg) → 資料庫函式仍回傳舊名稱的已知錯誤（pay_date_invalid／pay_date_not_close）轉成「出帳完成日」；
 *     只做整句完全比對，其他訊息原樣回傳。
 *   FinPayDate.NOT_READY_MSG：資料庫還沒有新參數時的錯誤文字（絕不可改呼叫舊方式結案）
 */
(function (global) {
  'use strict';

  var NOT_READY_MSG = '出帳完成日功能尚未啟用，案件未結案，請稍後再試';
  var STYLE_ID = 'fin-paydate-style';
  var current = null;
  /* 結案時出帳完成日「選填」的 issue_type（為倢 12/31 11:14）；其他類別一律必填 */
  var OPTIONAL_TYPES = [
    '領據照會完成',
    '金流明細表調閱申請',
    '補件與資料查詢', /* 金流明細表調閱申請的舊名稱（後台篩選歸在同一類） */
    '止付通知',
    '社宅催收管理相關問題',
    '商辦部' /* 含商辦部開發票等所有商辦部案件（issue_type 都是「商辦部」） */
  ];

  /* 資料庫函式（supabase/pending-t279-pay-date/apply.sql）仍回傳舊名稱的錯誤訊息；顯示前整句對照轉換 */
  var SERVER_MSG_MAP = {
    '預計出帳日期格式不正確，請用 YYYY-MM-DD（案件未結案）': '出帳完成日格式不正確，請用 YYYY-MM-DD（案件未結案）',
    '預計出帳日期需介於 2000-01-01 與 2099-12-31（案件未結案）': '出帳完成日需介於 2000-01-01 與 2099-12-31（案件未結案）',
    '預計出帳日期只能在結案時填寫': '出帳完成日只能在結案時填寫'
  };

  function serverMsg(msg) {
    if (typeof msg !== 'string') return msg;
    var k = msg.trim();
    return Object.prototype.hasOwnProperty.call(SERVER_MSG_MAP, k) ? SERVER_MSG_MAP[k] : msg;
  }

  function isOptional(issueType) {
    var t = String(issueType == null ? '' : issueType).trim();
    return t !== '' && OPTIONAL_TYPES.indexOf(t) >= 0;
  }

  function isValid(v) {
    var s = String(v == null ? '' : v).trim();
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return false;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 2000 || y > 2099 || mo < 1 || mo > 12 || d < 1) return false;
    /* 只用 UTC 計算當月天數（不做時區轉換） */
    var days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return d <= days;
  }

  function format(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v == null ? '' : v).trim());
    return m ? (m[1] + '/' + m[2] + '/' + m[3]) : '';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ensureStyle(doc) {
    if (doc.getElementById(STYLE_ID)) return;
    var st = doc.createElement('style');
    st.id = STYLE_ID;
    st.textContent =
      '.fin-paydate-mask{position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box}' +
      '.fin-paydate-dlg{background:#fff;color:#0f172a;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.25);width:100%;max-width:420px;max-height:calc(100vh - 24px);overflow:auto;padding:16px 16px 14px;box-sizing:border-box;font-size:15px;line-height:1.5}' +
      '.fin-paydate-dlg h3{margin:0 0 10px;font-size:17px}' +
      '.fin-paydate-dlg label{display:block;font-weight:700;margin:10px 0 4px}' +
      '.fin-paydate-dlg label .req{color:#dc2626;margin-left:2px}' +
      '.fin-paydate-dlg input[type=date],.fin-paydate-dlg textarea{width:100%;box-sizing:border-box;font-size:16px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-family:inherit}' +
      '.fin-paydate-dlg textarea{min-height:72px;resize:vertical}' +
      '.fin-paydate-err{color:#b91c1c;font-size:14px;margin:6px 0 0;min-height:1em}' +
      '.fin-paydate-acts{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}' +
      '.fin-paydate-acts button{min-height:42px;min-width:96px;padding:8px 14px;border-radius:9px;font-size:15px;font-weight:700;cursor:pointer;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a}' +
      '.fin-paydate-acts .is-ok{background:#16a34a;border-color:#16a34a;color:#fff}' +
      '.fin-paydate-acts button:disabled{opacity:.6;cursor:not-allowed}';
    (doc.head || doc.documentElement).appendChild(st);
  }

  /**
   * opts: { id, note, title, confirmText, optional }
   * 回傳 Promise；確認 → { date, note }（optional 且未填時 date 為 ''），取消 → null
   */
  function ask(opts) {
    opts = opts || {};
    var doc = global.document;
    if (current) return Promise.resolve(null); /* 已有對話框開著：不重複開、不送出 */
    ensureStyle(doc);
    var optional = opts.optional === true;
    return new Promise(function (resolve) {
      var mask = doc.createElement('div');
      mask.className = 'fin-paydate-mask';
      mask.setAttribute('data-fin-paydate', String(opts.id == null ? '' : opts.id));
      var title = opts.title || ('結案' + (opts.id != null ? ' #' + opts.id : ''));
      mask.innerHTML =
        '<div class="fin-paydate-dlg" role="dialog" aria-modal="true" aria-labelledby="fin-paydate-title">' +
          '<h3 id="fin-paydate-title">' + esc(title) + '</h3>' +
          (optional
            ? '<label for="fin-paydate-input">出帳完成日（選填）</label>' +
              '<input type="date" id="fin-paydate-input" data-fin-paydate-input data-fin-paydate-optional min="2000-01-01" max="2099-12-31">'
            : '<label for="fin-paydate-input">出帳完成日<span class="req">*</span></label>' +
              '<input type="date" id="fin-paydate-input" data-fin-paydate-input required min="2000-01-01" max="2099-12-31">') +
          '<p class="fin-paydate-err" data-fin-paydate-err aria-live="polite"></p>' +
          '<label for="fin-paydate-note">通過備註（選填）</label>' +
          '<textarea id="fin-paydate-note" data-fin-paydate-note maxlength="1000" placeholder="可空白"></textarea>' +
          '<div class="fin-paydate-acts">' +
            '<button type="button" data-fin-paydate-cancel>取消</button>' +
            '<button type="button" class="is-ok" data-fin-paydate-ok>' + esc(opts.confirmText || '確認結案') + '</button>' +
          '</div>' +
        '</div>';
      var input = mask.querySelector('[data-fin-paydate-input]');
      var noteEl = mask.querySelector('[data-fin-paydate-note]');
      var errEl = mask.querySelector('[data-fin-paydate-err]');
      var okBtn = mask.querySelector('[data-fin-paydate-ok]');
      noteEl.value = String(opts.note || '');
      var done = false;
      var prevFocus = doc.activeElement;

      function finish(val) {
        if (done) return;
        done = true;
        okBtn.disabled = true;
        doc.removeEventListener('keydown', onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        current = null;
        try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (_) { /* ignore */ }
        resolve(val);
      }
      function submit() {
        if (done || okBtn.disabled) return;
        var v = String(input.value || '').trim();
        /* 選填：瀏覽器判定輸入不完整（validity.badInput）時 value 會是空字串 → 仍視為無效，不可當成沒填 */
        var bad = !!(input.validity && input.validity.badInput);
        if (!v && optional && !bad) {
          finish({ date: '', note: String(noteEl.value || '').trim().slice(0, 1000) });
          return;
        }
        if (!v && optional) {
          errEl.textContent = '出帳完成日不正確，請重新選擇或清空';
          try { input.focus(); } catch (_) { /* ignore */ }
          return;
        }
        if (!v) {
          errEl.textContent = '請選擇出帳完成日，才能結案';
          try { input.focus(); } catch (_) { /* ignore */ }
          return;
        }
        if (!isValid(v)) {
          errEl.textContent = '出帳完成日不正確，請重新選擇';
          try { input.focus(); } catch (_) { /* ignore */ }
          return;
        }
        finish({ date: v, note: String(noteEl.value || '').trim().slice(0, 1000) });
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); finish(null); }
        else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); submit(); }
      }
      okBtn.addEventListener('click', submit);
      mask.querySelector('[data-fin-paydate-cancel]').addEventListener('click', function () { finish(null); });
      mask.addEventListener('click', function (e) { if (e.target === mask) finish(null); });
      input.addEventListener('input', function () { errEl.textContent = ''; });
      doc.addEventListener('keydown', onKey, true);
      current = { mask: mask, cancel: function () { finish(null); } };
      doc.body.appendChild(mask);
      try { input.focus(); } catch (_) { /* ignore */ }
    });
  }

  global.FinPayDate = {
    ask: ask,
    format: format,
    isValid: isValid,
    isOptional: isOptional,
    serverMsg: serverMsg,
    OPTIONAL_TYPES: OPTIONAL_TYPES.slice(),
    NOT_READY_MSG: NOT_READY_MSG,
    /** 測試／換頁用：關掉開著的對話框（視同取消） */
    cancelOpen: function () { if (current) current.cancel(); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
