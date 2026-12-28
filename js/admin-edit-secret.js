/**
 * 後台「修改密碼」攔截（處長 12/08 21:15；Claude Code 起稿，額度用完後由工具箱小幫手補完）
 *
 * 總管密碼只能看；寫入類後台 RPC 需要另一組「修改密碼」。
 * 本檔包裝 window.fetch：遇到 POST /rest/v1/rpc/<寫入函式> 且 body 有 p_secret，
 * 本分頁尚無修改密碼時，先用原密碼送一次（資料庫尚未套用修改密碼時照常可用＝向下相容）；
 * 被擋才跳出輸入框要修改密碼並存入 sessionStorage。
 * 已有修改密碼時直接使用，不再每次先試原密碼（避免累積失敗次數被資料庫依 IP 鎖定 10 分鐘）；
 * 修改密碼被擋才清掉、改試原密碼一次，仍被擋再跳框。
 *
 * 必須在 supabase-js 與任何 createClient 之前載入：supabase-js v2 在 createClient 時
 * 會把當下的全域 fetch 存起來，晚載入就攔不到。各 admin/*.html 放在 <head> 內第一個 script。
 *
 * 寫入清單必須與 supabase/pending-admin-edit-secret-20261208/apply.sql 第 5 段完全一致
 * （以函式名稱比對，多載一起算），但扣除 supabase/pending-fin-edit-secret-20261210/ 改回總管密碼的 3 支，
 * 以及 supabase/pending-feedback-notify-badge-20261218/ 改回後台密碼的 toolbox_feedback_admin_update。
 *
 * 只存 sessionStorage（關分頁即清除），不存 localStorage、不印 console。
 *
 * T-242（為倢 12/28 指示，比照財會專區 12/10 做法）：行政績效中心後台
 * （admin/admin-points-dashboard.html）只有「刪除資料」才需要修改密碼；一般查看、連線載入
 * （含 line_admin_bindings）、一般新增／修改都只用原本後台密碼。只在該頁放寬（見 POINTS_RELAXED_RPCS），
 * 其他頁面行為與 WRITE_RPCS 清單完全不變。資料庫端 SQL 見 supabase/pending-t242-admin-delete-only/。
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || window.SkyfunAdminEdit) return;
  var nativeFetch = window.fetch;
  if (typeof nativeFetch !== 'function') return;
  var origFetch = nativeFetch.bind(window);

  var STORE_KEY = 'skyfun_admin_edit_secret_v1';
  var NEED_MSG = '需要修改密碼';

  var WRITE_RPCS = [
    'admin_calendar_admin_delete',
    'admin_kpi_annual_save',
    'admin_lvr_audit_admin_delete',
    'admin_lvr_audit_admin_update',
    'admin_org_admin_save',
    'admin_points_admin_add_check',
    'admin_points_admin_add_incident',
    'admin_points_admin_add_manual',
    'admin_points_admin_delete_check',
    'admin_points_admin_delete_incident',
    'admin_points_admin_delete_manual',
    'admin_points_admin_delete_staff',
    'admin_points_admin_delete_training',
    'admin_points_admin_plan_delete',
    'admin_points_admin_save_staff',
    'admin_points_admin_set_training',
    'admin_points_guild_monthly_delete',
    'admin_points_guild_monthly_save',
    'admin_points_lease_office_stats_upsert',
    'admin_points_opinion_admin_delete',
    'admin_points_opinion_admin_update',
    'admin_points_opinion_set_category',
    'admin_points_opinion_set_points',
    'admin_qa_admin_delete_question',
    'admin_qa_admin_review_answer',
    'admin_qa_admin_review_question',
    'admin_qa_admin_set_quality',
    'biz_coverage_call_admin_delete',
    'biz_system_change_admin_delete',
    'biz_system_change_admin_update',
    'complaint_desk_admin_add_person',
    'complaint_desk_admin_clear_viewer',
    'complaint_desk_admin_delete',
    'complaint_desk_admin_hide_person',
    'complaint_desk_admin_restore_person',
    'complaint_desk_admin_set_title',
    'complaint_desk_admin_set_viewer',
    'complaint_desk_remind_run',
    'complaint_desk_remind_set_line',
    'course_exam_admin_delete', // 處長 12/14 01:20：行政周會考試成績後台刪除成績（軟刪除），需修改密碼
    // 處長 12/10 10:00：財會專區只有刪除整個案件要修改密碼；退件／改狀態／LINE 通知改回總管密碼
    // （已移除 fin_report_admin_reject、_set_status、_set_line_notify；SQL 見 supabase/pending-fin-edit-secret-20261210/）
    'fin_report_admin_delete',
    'line_admin_set_notify',
    'line_admin_unbind',
    'object_cancel_admin_update',
    'quiz_admin_delete_attempt', // 小考後台刪除作答紀錄，需修改密碼
    'sf591_listing_admin_delete',
    'sf591_listing_admin_note',
    'sim_admin_save_template',
    'sim_obj_admin_save_case',
    'sim_obj_admin_set_case',
    'subsidy_train_end_override_clear',
    'subsidy_train_end_override_set',
    'toolbox_admin_force_line_bind_business',
    // 意見回饋後台：只有刪除需修改密碼。
    // 12/18 起更新狀態／管理員回覆（含 LINE 通知）改回後台密碼，已移除 toolbox_feedback_admin_update
    // （SQL 見 supabase/pending-feedback-notify-badge-20261218/）
    'toolbox_feedback_admin_delete',
    // 處長 12/08 21:33 同意：唯讀但整批回傳含身分證字號的名單，也要修改密碼才能看
    'line_admin_bindings',
    'toolbox_admin_accounts_overview'
  ];
  var WRITE_SET = Object.create(null);
  WRITE_RPCS.forEach(function (n) { WRITE_SET[n] = true; });

  // T-242 為倢 12/28：比照財會專區，行政績效中心後台只有刪除需修改密碼。
  // 下列 RPC 在行政績效中心後台頁面不攔截，直接用頁面原本帶的後台密碼送出。
  // 刪除類（admin_points_admin_delete_*、admin_points_opinion_admin_delete、admin_points_admin_plan_delete、
  // admin_points_guild_monthly_delete、admin_lvr_audit_admin_delete）維持攔截；
  // sim_obj_admin_set_case 只有 p_delete === true（刪除題目）才攔截，見 POINTS_DELETE_FLAG_RPCS。
  var POINTS_RELAXED_RPCS = [
    // 查看／連線載入
    'line_admin_bindings',
    // 一般新增／修改
    'admin_points_admin_add_manual',
    'admin_points_admin_add_check',
    'admin_points_admin_add_incident',
    'admin_points_admin_save_staff',
    'admin_kpi_annual_save',
    'admin_org_admin_save',
    'admin_points_opinion_admin_update',
    'admin_points_opinion_set_points',
    'admin_points_guild_monthly_save',
    'admin_lvr_audit_admin_update',
    'object_cancel_admin_update',
    'sim_admin_save_template',
    'sim_obj_admin_save_case'
  ];
  var POINTS_RELAXED_SET = Object.create(null);
  POINTS_RELAXED_RPCS.forEach(function (n) { POINTS_RELAXED_SET[n] = true; });
  // 以 body 的 p_delete 判斷：只有 p_delete === true 才是刪除（需修改密碼），否則為一般修改
  var POINTS_DELETE_FLAG_RPCS = Object.create(null);
  POINTS_DELETE_FLAG_RPCS.sim_obj_admin_set_case = true;

  function isPointsDashboard() {
    var p;
    try { p = String(window.location.pathname || ''); } catch (_) { return false; }
    return /\/admin\/admin-points-dashboard(\.html)?$/i.test(p);
  }

  /** 行政績效中心後台頁面上，這次呼叫是否不需修改密碼（直接用原後台密碼送出） */
  function isRelaxedCall(name, args) {
    if (!isPointsDashboard()) return false;
    if (POINTS_RELAXED_SET[name]) return true;
    if (POINTS_DELETE_FLAG_RPCS[name]) return !(args && args.p_delete === true);
    return false;
  }

  function getStored() {
    try { return window.sessionStorage.getItem(STORE_KEY) || ''; } catch (_) { return ''; }
  }
  function setStored(v) {
    try { window.sessionStorage.setItem(STORE_KEY, v); } catch (_) { /* 無法保存時每次都會再問 */ }
  }
  function clearStored() {
    try { window.sessionStorage.removeItem(STORE_KEY); } catch (_) { /* ignore */ }
  }

  function rpcNameOf(url) {
    var path;
    try {
      path = new URL(String(url), window.location.href).pathname;
    } catch (_) {
      return '';
    }
    var m = /\/rest\/v1\/rpc\/([^/]+)\/?$/.exec(path);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
  }

  function jsonResponse(obj) {
    return new Response(JSON.stringify(obj), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }

  // ---------- 輸入框（同時有多個寫入請求時共用同一個） ----------
  var pendingAsk = null;

  function askSecret(note) {
    if (pendingAsk) return pendingAsk;
    pendingAsk = new Promise(function (resolve) {
      var doc = window.document;
      var host = doc.body || doc.documentElement;
      var prevFocus = doc.activeElement;

      var overlay = doc.createElement('div');
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'skyfun-edit-secret-title');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.55);' +
        'display:flex;align-items:center;justify-content:center;padding:16px;' +
        'font-family:system-ui,-apple-system,"Segoe UI","Noto Sans TC","Microsoft JhengHei",sans-serif;';

      var box = doc.createElement('form');
      box.setAttribute('autocomplete', 'off');
      box.style.cssText = 'background:#fff;color:#0f172a;border-radius:14px;max-width:360px;width:100%;' +
        'padding:20px 20px 16px;box-shadow:0 20px 50px rgba(0,0,0,.35);';

      var title = doc.createElement('h2');
      title.id = 'skyfun-edit-secret-title';
      title.textContent = NEED_MSG;
      title.style.cssText = 'margin:0 0 8px;font-size:18px;font-weight:700;';

      var desc = doc.createElement('p');
      desc.textContent = '這個動作需要修改密碼；只看資料不需要。';
      desc.style.cssText = 'margin:0 0 12px;font-size:14px;line-height:1.5;color:#334155;';

      var warn = doc.createElement('p');
      warn.textContent = note || '';
      warn.style.cssText = 'margin:0 0 10px;font-size:13px;color:#b91c1c;' + (note ? '' : 'display:none;');

      var input = doc.createElement('input');
      input.type = 'password';
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('aria-label', '修改密碼');
      input.placeholder = '修改密碼';
      input.style.cssText = 'width:100%;box-sizing:border-box;padding:10px 12px;font-size:15px;' +
        'border:1px solid #cbd5e1;border-radius:10px;outline:none;color:#0f172a;background:#fff;';

      var row = doc.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:14px;';

      var cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = '取消';
      cancelBtn.style.cssText = 'padding:8px 14px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;color:#334155;font-size:14px;cursor:pointer;';

      var okBtn = doc.createElement('button');
      okBtn.type = 'submit';
      okBtn.textContent = '確定';
      okBtn.style.cssText = 'padding:8px 14px;border-radius:10px;border:0;background:#0f766e;color:#fff;font-size:14px;font-weight:600;cursor:pointer;';

      row.appendChild(cancelBtn);
      row.appendChild(okBtn);
      box.appendChild(title);
      box.appendChild(desc);
      box.appendChild(warn);
      box.appendChild(input);
      box.appendChild(row);
      overlay.appendChild(box);

      var done = false;
      function finish(value) {
        if (done) return;
        done = true;
        doc.removeEventListener('keydown', onKey, true);
        input.value = '';
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (_) { /* ignore */ }
        resolve(value);
      }
      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        }
      }
      box.addEventListener('submit', function (e) {
        e.preventDefault();
        var v = String(input.value || '').trim();
        if (!v) {
          warn.textContent = '請輸入修改密碼';
          warn.style.display = '';
          input.focus();
          return;
        }
        finish(v);
      });
      cancelBtn.addEventListener('click', function () { finish(null); });
      doc.addEventListener('keydown', onKey, true);

      host.appendChild(overlay);
      setTimeout(function () { try { input.focus(); } catch (_) { /* ignore */ } }, 0);
    });
    var p = pendingAsk;
    p.then(function () { pendingAsk = null; }, function () { pendingAsk = null; });
    return p;
  }

  // ---------- 送出 ----------
  async function isSecretError(res) {
    try {
      if (!res || !res.ok) return false;
      var data = await res.clone().json();
      return !!(data && typeof data === 'object' && data.ok === false &&
        /密碼|^unauthorized$/.test(String(data.error || '')));
    } catch (_) {
      return false;
    }
  }

  async function sendOnce(target, baseInit, args, note) {
    var secret = getStored();
    if (!secret) {
      secret = await askSecret(note);
      if (!secret) return { cancelled: true };
      setStored(secret);
    }
    var body = Object.assign({}, args, { p_secret: secret });
    var init = Object.assign({}, baseInit, { body: JSON.stringify(body) });
    return { res: await origFetch(target, init) };
  }

  // 本分頁模式：'legacy'＝資料庫尚未套用修改密碼（原密碼寫入仍可用）；'edit'＝已需要修改密碼
  var MODE_KEY = 'skyfun_admin_edit_mode_v1';
  function getMode() {
    try { return window.sessionStorage.getItem(MODE_KEY) || ''; } catch (_) { return ''; }
  }
  function setMode(v) {
    try { window.sessionStorage.setItem(MODE_KEY, v); } catch (_) { /* ignore */ }
  }

  function replaceSecret(args, secret) {
    return Object.assign({}, args, { p_secret: secret });
  }

  async function sendWithEdit(target, baseInit, args) {
    // 12/11 修正（為倢回報連續刪除後「修改密碼不正確」）：資料庫 toolbox_check_admin_edit 同 IP
    // 10 分鐘失敗 >= 20 次會鎖 10 分鐘（鎖定中連正確密碼也被擋）。以前每次寫入都先拿原密碼試探，
    // 每次 +1 次失敗，連刪 20 筆就把自己鎖住。現在本分頁已有修改密碼時直接使用，不再先試原密碼。
    var cached = getStored();
    if (cached) {
      var rc = await origFetch(target, Object.assign({}, baseInit, { body: JSON.stringify(replaceSecret(args, cached)) }));
      if (!(await isSecretError(rc))) return rc;
      // 修改密碼被擋（例如剛被更換）：清掉後改送原密碼一次，仍被擋才彈窗
      setStored('');
    }
    // 無修改密碼（或剛清掉）：先用頁面原本帶的密碼送一次。
    // 向下相容：資料庫尚未套用修改密碼、或該 RPC 已改回總管密碼時，照常可用，不跳框。
    var r0 = await origFetch(target, Object.assign({}, baseInit, { body: JSON.stringify(args) }));
    if (!(await isSecretError(r0))) {
      return r0;
    }
    setMode('edit');
    var first = await sendOnce(target, baseInit, args, '');
    if (first.cancelled) return jsonResponse({ ok: false, error: NEED_MSG });
    if (!(await isSecretError(first.res))) return first.res;
    // 修改密碼錯誤／已更換：清掉後再問一次（最多重試一次）
    clearStored();
    var second = await sendOnce(target, baseInit, args, '修改密碼不正確，請重新輸入。');
    if (second.cancelled) return jsonResponse({ ok: false, error: NEED_MSG });
    if (await isSecretError(second.res)) clearStored();
    return second.res;
  }

  async function editFetch(input, init) {
    var isReq = typeof Request !== 'undefined' && input instanceof Request;
    var url = isReq ? input.url : String(input);
    var method = String((init && init.method) || (isReq ? input.method : 'GET')).toUpperCase();
    if (method !== 'POST') return origFetch(input, init);
    var name = rpcNameOf(url);
    if (!name || !WRITE_SET[name]) return origFetch(input, init);

    var bodyText = null;
    if (init && init.body != null) {
      if (typeof init.body !== 'string') return origFetch(input, init);
      bodyText = init.body;
    } else if (isReq) {
      try { bodyText = await input.clone().text(); } catch (_) { return origFetch(input, init); }
    } else {
      return origFetch(input, init);
    }

    var args;
    try { args = JSON.parse(bodyText); } catch (_) { return origFetch(input, init); }
    if (!args || typeof args !== 'object' || Array.isArray(args) ||
        !Object.prototype.hasOwnProperty.call(args, 'p_secret')) {
      return origFetch(input, init);
    }
    // T-242：行政績效中心後台的查看／一般新增修改不攔截，照原本後台密碼送出
    if (isRelaxedCall(name, args)) return origFetch(input, init);

    var baseInit = Object.assign({}, init || {});
    if (isReq) {
      if (!baseInit.method) baseInit.method = input.method;
      if (!baseInit.headers) baseInit.headers = input.headers;
      if (!baseInit.signal) baseInit.signal = input.signal;
    }
    return sendWithEdit(url, baseInit, args);
  }

  window.fetch = function (input, init) {
    return editFetch(input, init);
  };

  window.SkyfunAdminEdit = {
    /** 清掉本分頁記住的修改密碼與模式（下次寫入會重新判斷／詢問） */
    clear: function () { clearStored(); try { window.sessionStorage.removeItem(MODE_KEY); } catch (_) { /* ignore */ } },
    /** 是否為需要修改密碼的 RPC 名稱 */
    isWriteRpc: function (name) { return !!WRITE_SET[String(name || '')]; },
    writeRpcs: WRITE_RPCS.slice(),
    /** T-242：目前頁面是否為行政績效中心後台 */
    isPointsDashboard: isPointsDashboard,
    /** T-242：本頁這次呼叫是否不攔截（name＝RPC 名稱，args＝解析後的 body） */
    isRelaxedCall: function (name, args) {
      var n = String(name || '');
      return !!WRITE_SET[n] && isRelaxedCall(n, args || {});
    },
    pointsRelaxedRpcs: POINTS_RELAXED_RPCS.slice()
  };
})();
