/**
 * 工具箱「意見回饋」前台（處長 12/10「你可以幫我設計意見回饋嗎 讓使用者可以提出優化建議或BUG 然後要給我後台」）
 *
 * - 接管頁面右下既有的 #feedback-fab（原本開 Google 表單）：點擊改開站內視窗，外觀不變；
 *   頁面沒有這顆按鈕時自建同外觀的 .tbfb-fab。
 * - 類型（優化建議／BUG）、相關專區（依目前頁面自動預選）、內容、最多 4 張截圖（可 Ctrl+V 貼上）。
 * - 後端：toolbox_feedback_prepare_upload → Storage bucket toolbox-feedback → toolbox_feedback_submit
 *   （SQL 見 supabase/pending-toolbox-feedback-20261210/）。
 * - 使用者輸入一律以 textContent／value 呈現，不用 innerHTML 拼接。
 * - 只暴露 window.SkyfunFeedback = { open, close }。
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || window.SkyfunFeedback) return;

  var BUCKET = 'toolbox-feedback';
  var MAX_IMAGES = 4;
  var MAX_BYTES = 5 * 1024 * 1024;
  var MAX_LEN = 5000;
  var MIME_EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
  var NAME_EXT = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
  var AREAS = [
    ['finance', '財會專區'],
    ['admin', '行政專區'],
    ['business', '業務專區'],
    ['rentmgr', '租管師專區'],
    ['manager', '主管專區'],
    ['quiz', '週會小考'],
    ['hr', '人資專區'],
    ['general', '一般介面'],
    ['other', '其他']
  ];
  var PH_DEFAULT = '請描述您的建議或遇到的問題…';
  var PH_BUG = '請描述操作步驟、看到的錯誤訊息與期待的結果…';
  var PH_SUGGESTION = '想改善哪裡？期待的效果是…';
  var PH_WISH = '想要什麼新功能？告訴我們你的點子（不一定做得到，但我們會看）…';
  var MSG_WISH_NOT_READY = '「許願功能」尚未開放（後端更新後啟用），請先選「優化建議」送出';
  var MSG_NOT_READY = '意見回饋功能尚未啟用（後端更新中），請稍後再試';
  var MSG_UNAVAILABLE = '意見回饋功能暫時無法使用';
  var MSG_TYPE = '只接受 JPG、PNG、WEBP、GIF';
  var MSG_SIZE = '單張圖片上限 5MB';
  var MSG_MAX = '最多 4 張';

  var doc = window.document;
  var ui = null;            // 視窗 DOM 參照
  var kind = '';
  var images = [];          // [{ file, ext, url }]
  var busy = false;
  var isOpen = false;
  var lastFocus = null;
  var sbClient = null;
  var uid = 0;

  // ---------- 小工具 ----------
  function el(tag, cls, text) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function nextId(p) { uid += 1; return 'tbfb-' + p + '-' + uid; }

  function auth() { return window.skyfunAuth || null; }
  function getToken() {
    var a = auth();
    try { return (a && typeof a.getToken === 'function' && a.getToken()) || ''; } catch (_) { return ''; }
  }
  function getUser() {
    var a = auth();
    try { return (a && typeof a.getUser === 'function' && a.getUser()) || null; } catch (_) { return null; }
  }

  function client() {
    if (sbClient) return sbClient;
    var c = window.SKYFUN_SUPABASE || {};
    var url = String(c.url || '').trim();
    var key = String(c.anonKey || c.anon_key || '').trim();
    if (!window.supabase || typeof window.supabase.createClient !== 'function' || !url || !key) return null;
    /* T-207：全站共用單一 client；舊版 supabase-config.js 沒有 getSkyfunSupabase 時 fallback */
    sbClient = (typeof window.getSkyfunSupabase === 'function' ? window.getSkyfunSupabase() : null) || window.supabase.createClient(url, key); /* T-207 fallback */
    return sbClient;
  }

  function rpc(name, args) {
    var a = auth();
    if (a && typeof a.rpc === 'function') return Promise.resolve().then(function () { return a.rpc(name, args); });
    var sb = client();
    if (!sb) return Promise.reject(new Error(MSG_UNAVAILABLE));
    return Promise.resolve(sb.rpc(name, args)).then(function (r) {
      if (r && r.error) {
        var err = new Error(r.error.message || 'Supabase 錯誤');
        err.code = r.error.code;
        err.status = r.status;
        throw err;
      }
      return r ? r.data : null;
    });
  }

  function isMissingRpc(err) {
    if (!err) return false;
    var msg = String(err.message || err);
    return err.code === 'PGRST202' || err.status === 404 || /Could not find the function|schema cache|\b404\b/i.test(msg);
  }

  // ---------- 專區自動偵測 ----------
  function isShown(node) {
    for (var n = node; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || (n.classList && n.classList.contains('hidden'))) return false;
      var cs = window.getComputedStyle ? window.getComputedStyle(n) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    }
    return true;
  }
  function areaOfPageId(id) {
    id = String(id || '').toLowerCase();
    if (!id) return '';
    if (id.indexOf('page-') !== 0) id = 'page-' + id;
    if (id === 'page-fin-report' || id === 'page-finance' || id.indexOf('page-fin-') === 0) return 'finance';
    if (id === 'page-administration' || id.indexOf('page-admin-') === 0) return 'admin';
    if (id.indexOf('page-business') === 0) return 'business';
    if (id.indexOf('page-rentmanager') === 0) return 'rentmgr';
    if (id === 'page-biz-supervisor' || id === 'page-biz-mgr-report' || id.indexOf('page-manager-') === 0) return 'manager';
    if (id.indexOf('page-meeting-') === 0) return 'quiz';
    if (id.indexOf('page-hr') === 0) return 'hr';
    return '';
  }
  function detectArea() {
    var nodes = doc.querySelectorAll('[id^="page-"]');
    for (var i = 0; i < nodes.length; i++) {
      if (!isShown(nodes[i])) continue;
      var a = areaOfPageId(nodes[i].id);
      if (a) return a;
    }
    var href = '';
    try { href = String(window.location.href || ''); } catch (_) { /* ignore */ }
    var hash = '';
    try { hash = decodeURIComponent(String(window.location.hash || '').replace(/^#/, '')); } catch (_) { hash = ''; }
    var h = areaOfPageId(hash.split(/[?&/]/)[0]);
    if (h) return h;
    if (/quiz/i.test(href)) return 'quiz';
    return 'general';
  }

  // ---------- 建立視窗 ----------
  function build() {
    if (ui) return ui;
    var u = {};
    var titleId = nextId('title');
    var descId = nextId('desc');

    u.overlay = el('div', 'tbfb-overlay');
    u.overlay.hidden = true;
    u.dialog = el('div', 'tbfb-dialog');
    u.dialog.setAttribute('role', 'dialog');
    u.dialog.setAttribute('aria-modal', 'true');
    u.dialog.setAttribute('aria-labelledby', titleId);
    u.dialog.setAttribute('aria-describedby', descId);
    u.dialog.tabIndex = -1;

    var head = el('div', 'tbfb-head');
    var htxt = el('div', 'tbfb-head-text');
    var h = el('h2', 'tbfb-title', '意見回饋');
    h.id = titleId;
    var sub = el('p', 'tbfb-sub', '歡迎提出優化建議、回報 BUG 或許願新功能，我們會儘快處理');
    sub.id = descId;
    htxt.appendChild(h);
    htxt.appendChild(sub);
    u.closeX = el('button', 'tbfb-x', '×');
    u.closeX.type = 'button';
    u.closeX.setAttribute('aria-label', '關閉');
    head.appendChild(htxt);
    head.appendChild(u.closeX);

    u.body = el('div', 'tbfb-body');
    u.form = el('form', 'tbfb-form');
    u.form.noValidate = true;
    u.form.setAttribute('autocomplete', 'off');

    // 類型
    var fsKind = el('div', 'tbfb-field');
    var kindLabelId = nextId('kind');
    var kl = el('div', 'tbfb-label');
    kl.id = kindLabelId;
    kl.appendChild(doc.createTextNode('類型'));
    kl.appendChild(el('span', 'tbfb-req', '＊必填'));
    var kinds = el('div', 'tbfb-kinds');
    kinds.setAttribute('role', 'group');
    kinds.setAttribute('aria-labelledby', kindLabelId);
    u.kindBtns = {};
    [['suggestion', '💡', '優化建議'], ['bug', '🐛', 'BUG 回報'], ['wish', '✨', '許願功能（不一定成功）']].forEach(function (k) {
      var b = el('button', 'tbfb-kind tbfb-kind--' + k[0]);
      b.type = 'button';
      b.setAttribute('aria-pressed', 'false');
      b.setAttribute('data-kind', k[0]);
      b.appendChild(el('span', 'tbfb-kind-ico', k[1]));
      b.appendChild(el('span', 'tbfb-kind-txt', k[2]));
      b.setAttribute('aria-label', k[1] + ' ' + k[2]);
      kinds.appendChild(b);
      u.kindBtns[k[0]] = b;
    });
    fsKind.appendChild(kl);
    fsKind.appendChild(kinds);

    // 專區
    var fsArea = el('div', 'tbfb-field');
    u.area = el('select', 'tbfb-select');
    u.area.id = nextId('area');
    var al = el('label', 'tbfb-label', '相關功能／專區');
    al.htmlFor = u.area.id;
    AREAS.forEach(function (a) {
      var o = el('option', null, a[1]);
      o.value = a[0];
      u.area.appendChild(o);
    });
    fsArea.appendChild(al);
    fsArea.appendChild(u.area);

    // 內容
    var fsContent = el('div', 'tbfb-field');
    u.content = el('textarea', 'tbfb-textarea');
    u.content.id = nextId('content');
    u.content.maxLength = MAX_LEN;
    u.content.rows = 6;
    u.content.placeholder = PH_DEFAULT;
    var cl = el('label', 'tbfb-label');
    cl.htmlFor = u.content.id;
    cl.appendChild(doc.createTextNode('內容說明'));
    cl.appendChild(el('span', 'tbfb-req', '＊必填'));
    u.count = el('div', 'tbfb-count', '0／' + MAX_LEN);
    u.count.setAttribute('aria-live', 'polite');
    fsContent.appendChild(cl);
    fsContent.appendChild(u.content);
    fsContent.appendChild(u.count);

    // 附圖
    var fsImg = el('div', 'tbfb-field');
    fsImg.appendChild(el('div', 'tbfb-label', '附圖截圖（選填，最多 4 張、單張 5MB）'));
    var imgRow = el('div', 'tbfb-img-row');
    u.file = el('input', 'tbfb-file');
    u.file.type = 'file';
    u.file.multiple = true;
    u.file.accept = 'image/png,image/jpeg,image/webp,image/gif';
    u.file.id = nextId('file');
    u.file.tabIndex = -1;
    u.file.setAttribute('aria-hidden', 'true');
    u.pick = el('button', 'tbfb-pick', '🖼️ 選擇圖片');
    u.pick.type = 'button';
    imgRow.appendChild(u.pick);
    imgRow.appendChild(el('span', 'tbfb-hint', '也可以直接 Ctrl+V 貼上截圖'));
    imgRow.appendChild(u.file);
    u.imgErr = el('p', 'tbfb-img-err');
    u.imgErr.setAttribute('role', 'alert');
    u.imgErr.hidden = true;
    u.thumbs = el('ul', 'tbfb-thumbs');
    u.thumbs.hidden = true;
    fsImg.appendChild(imgRow);
    fsImg.appendChild(u.imgErr);
    fsImg.appendChild(u.thumbs);

    // 回報人
    u.who = el('div', 'tbfb-field tbfb-who');

    u.msg = el('p', 'tbfb-msg');
    u.msg.setAttribute('role', 'alert');
    u.msg.hidden = true;

    var actions = el('div', 'tbfb-actions');
    u.cancel = el('button', 'tbfb-btn tbfb-btn-ghost', '取消');
    u.cancel.type = 'button';
    u.submit = el('button', 'tbfb-btn tbfb-btn-main', '送出');
    u.submit.type = 'submit';
    // 左下角：意見回饋管理後台入口（低調小字連結，新分頁開）
    u.adminLink = el('a', 'tbfb-admin-link', '管理後台 ↗');
    u.adminLink.setAttribute('href', './admin/feedback-dashboard.html');
    u.adminLink.setAttribute('target', '_blank');
    u.adminLink.setAttribute('rel', 'noopener');
    var actionBtns = el('div', 'tbfb-actions-btns');
    actionBtns.appendChild(u.cancel);
    actionBtns.appendChild(u.submit);
    actions.appendChild(u.adminLink);
    actions.appendChild(actionBtns);

    u.form.appendChild(fsKind);
    u.form.appendChild(fsArea);
    u.form.appendChild(fsContent);
    u.form.appendChild(fsImg);
    u.form.appendChild(u.who);
    u.form.appendChild(u.msg);
    u.form.appendChild(actions);

    // 成功畫面
    u.done = el('div', 'tbfb-done');
    u.done.hidden = true;
    u.doneText = el('p', 'tbfb-done-text');
    u.doneText.setAttribute('role', 'status');
    u.doneClose = el('button', 'tbfb-btn tbfb-btn-main', '關閉');
    u.doneClose.type = 'button';
    u.done.appendChild(u.doneText);
    u.done.appendChild(u.doneClose);

    u.body.appendChild(u.form);
    u.body.appendChild(u.done);
    u.dialog.appendChild(head);
    u.dialog.appendChild(u.body);
    u.overlay.appendChild(u.dialog);
    (doc.body || doc.documentElement).appendChild(u.overlay);

    // 事件
    u.overlay.addEventListener('mousedown', function (e) { u.downOnOverlay = e.target === u.overlay; });
    u.overlay.addEventListener('click', function (e) {
      if (e.target === u.overlay && u.downOnOverlay !== false) close();
      u.downOnOverlay = null;
    });
    u.closeX.addEventListener('click', function () { close(); });
    u.cancel.addEventListener('click', function () { close(); });
    u.doneClose.addEventListener('click', function () { close(); });
    Object.keys(u.kindBtns).forEach(function (k) {
      u.kindBtns[k].addEventListener('click', function () { setKind(k); });
    });
    u.content.addEventListener('input', updateCount);
    u.pick.addEventListener('click', function () { if (!busy) u.file.click(); });
    u.file.addEventListener('change', function () {
      var files = Array.prototype.slice.call(u.file.files || []);
      addFiles(files);
      try { u.file.value = ''; } catch (_) { /* ignore */ }
    });
    u.form.addEventListener('submit', function (e) {
      e.preventDefault();
      doSubmit();
    });

    ui = u;
    return u;
  }

  function setKind(k) {
    kind = k;
    Object.keys(ui.kindBtns).forEach(function (key) {
      var on = key === k;
      ui.kindBtns[key].setAttribute('aria-pressed', on ? 'true' : 'false');
      ui.kindBtns[key].classList.toggle('is-on', on);
    });
    ui.content.placeholder = k === 'bug' ? PH_BUG : k === 'suggestion' ? PH_SUGGESTION : k === 'wish' ? PH_WISH : PH_DEFAULT;
    if (ui.msg.textContent === '請選擇類型') showMsg('');
  }

  function updateCount() {
    var n = String(ui.content.value || '').length;
    ui.count.textContent = n + '／' + MAX_LEN;
    ui.count.classList.toggle('is-max', n >= MAX_LEN);
  }

  function showMsg(text, ok) {
    ui.msg.textContent = text || '';
    ui.msg.hidden = !text;
    ui.msg.classList.toggle('is-ok', !!ok);
  }
  function showImgErr(text) {
    ui.imgErr.textContent = text || '';
    ui.imgErr.hidden = !text;
  }

  function renderWho() {
    var w = ui.who;
    while (w.firstChild) w.removeChild(w.firstChild);
    ui.name = null;
    var u = getUser();
    var nm = u ? String(u.name || u.username || '').trim() : '';
    if (nm) {
      var team = String(u.team || '').trim();
      var p = el('p', 'tbfb-who-text');
      p.appendChild(doc.createTextNode('以 '));
      p.appendChild(el('strong', null, team ? nm + '（' + team + '）' : nm));
      p.appendChild(doc.createTextNode(' 身分回報'));
      w.appendChild(p);
      w.setAttribute('data-mode', 'user');
    } else {
      var inp = el('input', 'tbfb-input');
      inp.type = 'text';
      inp.id = nextId('name');
      inp.maxLength = 40;
      inp.placeholder = '可留空匿名';
      inp.setAttribute('autocomplete', 'name');
      var l = el('label', 'tbfb-label', '您的姓名（可留空匿名）');
      l.htmlFor = inp.id;
      w.appendChild(l);
      w.appendChild(inp);
      w.setAttribute('data-mode', 'anon');
      ui.name = inp;
      if (ui.savedName) inp.value = ui.savedName;
      inp.addEventListener('input', function () { ui.savedName = inp.value; });
    }
  }

  // ---------- 圖片 ----------
  function extOf(file) {
    var t = String((file && file.type) || '').toLowerCase();
    if (t) return MIME_EXT[t] || '';
    var m = /\.([a-z0-9]+)$/i.exec(String((file && file.name) || ''));
    return m ? (NAME_EXT[m[1].toLowerCase()] || '') : '';
  }
  function contentTypeOf(ext) {
    return ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
  }

  function addFiles(files) {
    if (busy || !files || !files.length) return;
    var errs = [];
    files.forEach(function (f) {
      var ext = extOf(f);
      if (!ext) { if (errs.indexOf(MSG_TYPE) < 0) errs.push(MSG_TYPE); return; }
      if (f.size > MAX_BYTES) { if (errs.indexOf(MSG_SIZE) < 0) errs.push(MSG_SIZE); return; }
      if (images.length >= MAX_IMAGES) { if (errs.indexOf(MSG_MAX) < 0) errs.push(MSG_MAX); return; }
      var url = '';
      try { url = window.URL && window.URL.createObjectURL ? window.URL.createObjectURL(f) : ''; } catch (_) { url = ''; }
      images.push({ file: f, ext: ext, url: url });
    });
    showImgErr(errs.length ? errs.map(function (e) {
      return e === MSG_TYPE ? '只接受 JPG、PNG、WEBP、GIF 圖片' : e === MSG_MAX ? '最多 4 張圖片' : e;
    }).join('；') : '');
    renderThumbs();
  }

  function revoke(img) {
    if (img && img.url) {
      try { window.URL.revokeObjectURL(img.url); } catch (_) { /* ignore */ }
      img.url = '';
    }
  }

  function removeImage(i) {
    if (busy) return;
    var img = images.splice(i, 1)[0];
    revoke(img);
    showImgErr('');
    renderThumbs();
    var btns = ui.thumbs.querySelectorAll('.tbfb-thumb-x');
    if (btns.length) btns[Math.min(i, btns.length - 1)].focus();
    else ui.pick.focus();
  }

  function renderThumbs() {
    var t = ui.thumbs;
    while (t.firstChild) t.removeChild(t.firstChild);
    images.forEach(function (img, i) {
      var li = el('li', 'tbfb-thumb');
      var im = el('img');
      im.alt = '附圖 ' + (i + 1);
      if (img.url) im.src = img.url;
      var x = el('button', 'tbfb-thumb-x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', '移除第 ' + (i + 1) + ' 張圖片');
      x.addEventListener('click', function () { removeImage(i); });
      li.appendChild(im);
      li.appendChild(x);
      t.appendChild(li);
    });
    t.hidden = images.length === 0;
    ui.pick.disabled = images.length >= MAX_IMAGES;
  }

  function clearImages() {
    images.forEach(revoke);
    images = [];
    if (ui) { renderThumbs(); showImgErr(''); }
  }

  function onPaste(e) {
    if (!isOpen || busy || !ui || !ui.done.hidden) return;
    var tgt = e.target;
    if (tgt && tgt !== doc.body && tgt !== doc.documentElement && !ui.dialog.contains(tgt)) return;
    var cd = e.clipboardData || window.clipboardData;
    if (!cd) return;
    var files = [];
    var items = cd.items || [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it && it.kind === 'file' && /^image\//i.test(String(it.type || ''))) {
        var f = it.getAsFile && it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (!files.length && cd.files && cd.files.length) {
      for (var j = 0; j < cd.files.length; j++) {
        if (/^image\//i.test(String(cd.files[j].type || ''))) files.push(cd.files[j]);
      }
    }
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  }

  // ---------- 開關 ----------
  function focusables() {
    return Array.prototype.filter.call(
      ui.dialog.querySelectorAll('button, [href], input:not([type="file"]), select, textarea, [tabindex]:not([tabindex="-1"])'),
      function (n) { return !n.disabled && isShown(n); }
    );
  }

  function onKey(e) {
    if (!isOpen) return;
    if (e.key === 'Escape' || e.key === 'Esc') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Tab') {
      var f = focusables();
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      var act = doc.activeElement;
      if (e.shiftKey && (act === first || !ui.dialog.contains(act))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (act === last || !ui.dialog.contains(act))) { e.preventDefault(); first.focus(); }
    }
  }

  function open() {
    build();
    if (isOpen) return;
    isOpen = true;
    lastFocus = doc.activeElement;
    if (ui.done.hidden) {
      ui.area.value = detectArea();
      renderWho();
    }
    ui.overlay.hidden = false;
    doc.documentElement.classList.add('tbfb-lock');
    doc.addEventListener('keydown', onKey, true);
    doc.addEventListener('paste', onPaste, true);
    var target = ui.done.hidden ? (kind ? ui.kindBtns[kind] : ui.kindBtns.suggestion) : ui.doneClose;
    try { target.focus(); } catch (_) { /* ignore */ }
  }

  function resetForm() {
    kind = '';
    setKind('');
    ui.content.value = '';
    updateCount();
    clearImages();
    ui.savedName = '';
    if (ui.name) ui.name.value = '';
    showMsg('');
    ui.form.hidden = false;
    ui.done.hidden = true;
  }

  function close() {
    if (!ui || !isOpen) return;
    isOpen = false;
    ui.overlay.hidden = true;
    doc.documentElement.classList.remove('tbfb-lock');
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('paste', onPaste, true);
    // 送出成功後關閉才清空；未送出就關閉時保留草稿與附圖（縮圖 URL 仍有效），再開可繼續
    if (!ui.done.hidden) resetForm();
    try { if (lastFocus && lastFocus.focus) lastFocus.focus(); } catch (_) { /* ignore */ }
    lastFocus = null;
  }

  // ---------- 送出 ----------
  function setBusy(on) {
    busy = on;
    ui.submit.disabled = on;
    ui.submit.textContent = on ? '送出中…' : '送出';
    ui.cancel.disabled = on;
    ui.pick.disabled = on || images.length >= MAX_IMAGES;
    ui.form.setAttribute('aria-busy', on ? 'true' : 'false');
  }

  function uploadAll(token) {
    var out = [];
    var chain = Promise.resolve();
    images.forEach(function (img) {
      chain = chain.then(function () {
        return rpc('toolbox_feedback_prepare_upload', { p_token: token, p_ext: img.ext });
      }).then(function (prep) {
        if (!prep || !prep.ok) throw new Error((prep && prep.error) || '無法準備上傳圖片');
        var sb = client();
        if (!sb || !sb.storage) throw new Error(MSG_UNAVAILABLE);
        /* R2 雙寫（測試站）：先寫 R2（uploadQuiet 失敗只 warn、不會 reject），Supabase 上傳仍為必要步驟 */
        var r2 = window.ToolboxR2
          ? Promise.resolve(window.ToolboxR2.uploadQuiet(BUCKET, prep.path, img.file, img.file.type || contentTypeOf(img.ext), token)).catch(function () { /* ignore */ })
          : Promise.resolve();
        return r2.then(function () {
          return sb.storage.from(BUCKET).upload(prep.path, img.file, {
            contentType: img.file.type || contentTypeOf(img.ext),
            upsert: false
          });
        }).then(function (r) {
          if (r && r.error) throw new Error('圖片上傳失敗：' + (r.error.message || ''));
          out.push({ path: prep.path, url: prep.publicUrl });
        });
      });
    });
    return chain.then(function () { return out; });
  }

  function doSubmit() {
    if (busy) return;
    if (!kind) {
      showMsg('請選擇類型');
      try { ui.kindBtns.suggestion.focus(); } catch (_) { /* ignore */ }
      return;
    }
    var content = String(ui.content.value || '').trim();
    if (!content) {
      showMsg('請填寫內容說明');
      try { ui.content.focus(); } catch (_) { /* ignore */ }
      return;
    }
    if (content.length > MAX_LEN) {
      showMsg('內容最多 ' + MAX_LEN + ' 字');
      return;
    }
    showMsg('');
    setBusy(true);
    var token = getToken();
    var user = getUser();
    var name = ui.name ? String(ui.name.value || '').trim() : (user ? String(user.name || user.username || '') : '');
    var href = '';
    try { href = String(window.location.href || ''); } catch (_) { /* ignore */ }
    var ua = '';
    try { ua = String(window.navigator.userAgent || ''); } catch (_) { /* ignore */ }

    uploadAll(token).then(function (imgs) {
      return rpc('toolbox_feedback_submit', {
        p_token: token,
        p_kind: kind,
        p_area: ui.area.value || 'other',
        p_content: content,
        p_images: imgs,
        p_reporter_name: name.slice(0, 40),
        p_page_url: href.slice(0, 500),
        p_user_agent: ua.slice(0, 300)
      });
    }).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || '送出失敗，請稍後再試');
      setBusy(false);
      ui.doneText.textContent = '✅ 已收到您的回饋（編號 #' + res.id + '），謝謝！';
      ui.form.hidden = true;
      ui.done.hidden = false;
      clearImages();
      try { ui.doneClose.focus(); } catch (_) { /* ignore */ }
    }).catch(function (err) {
      setBusy(false);
      var raw = String((err && err.message) || '送出失敗，請稍後再試');
      var msg = isMissingRpc(err) ? MSG_NOT_READY : (kind === 'wish' && /請選擇類型|kind_check/.test(raw) ? MSG_WISH_NOT_READY : raw);
      showMsg(msg);
    });
  }

  // ---------- 啟動：接管或建立按鈕 ----------
  function bindFab(fab) {
    if (!fab || fab.getAttribute('data-tbfb') === '1') return;
    fab.setAttribute('data-tbfb', '1');
    fab.setAttribute('title', '提出優化建議、回報 BUG 或許願新功能');
    fab.setAttribute('aria-haspopup', 'dialog');
    fab.addEventListener('click', function (e) {
      e.preventDefault();   // 不再導向舊的 Google 表單
      open();
    });
  }

  function init() {
    var fab = doc.getElementById('feedback-fab');
    if (!fab) {
      fab = el('button', 'tbfb-fab', '💬 意見回饋');
      fab.type = 'button';
      fab.id = 'tbfb-fab';
      (doc.body || doc.documentElement).appendChild(fab);
    }
    bindFab(fab);
  }

  window.SkyfunFeedback = { open: open, close: close };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})();
