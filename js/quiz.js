/**
 * 線上小考（手機頁）。
 * 流程：填姓名＋營業處 → 一題一題作答（可上一題／下一題、可改答案，作答中不顯示任何對錯）
 *       → 交卷（確認）→ 整份送伺服器批改（rpc quiz_submit）→ 一次顯示總分、每題對錯、正解與解析。
 * 正解與解析只存在資料庫，交卷前前端拿不到；作答中也沒有任何逐題查詢對錯的呼叫。
 */
(function () {
  'use strict';

  var DEFAULT_QUIZ = 'weekly-20261209';
  var OFFICES = [
    '北一處', '北二處', '北三處', '北四處', '北五處', '基一處', '宜一處',
    '桃一處', '竹一處', '中一處', '中二處', '中三處', '中四處', '中五處', '中六處',
    '彰一處', '投一處', '嘉一處', '南一處', '南二處', '高一處', '高二處'
  ];
  var OTHER = '__other__';
  var cfg = window.SKYFUN_SUPABASE || {};
  var app = document.getElementById('app');
  var params = new URLSearchParams(location.search);
  var QUIZ_ID = String(params.get('q') || params.get('quiz') || DEFAULT_QUIZ).toLowerCase().trim();
  var K_DRAFT = 'skyfun-quiz-draft:' + QUIZ_ID;
  var K_PROFILE = 'skyfun-quiz-profile';
  var K_RESULT = 'skyfun-quiz-result:' + QUIZ_ID;

  var S = { quiz: null, questions: [], name: '', office: '', answers: {}, idx: 0, startedAt: 0, result: null, busy: false, filter: 'all', error: '' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function lsGet(store, k) { try { return JSON.parse(store.getItem(k) || 'null'); } catch (e) { return null; } }
  function lsSet(store, k, v) { try { store.setItem(k, JSON.stringify(v)); } catch (e) { /* 無痕模式等：略過 */ } }
  function lsDel(store, k) { try { store.removeItem(k); } catch (e) { /* ignore */ } }

  function rpc(name, args) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 25000) : null;
    return fetch(String(cfg.url || '').trim() + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: String(cfg.anonKey || '').trim(), Authorization: 'Bearer ' + String(cfg.anonKey || '').trim() },
      body: JSON.stringify(args),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) throw new Error((d && (d.message || d.error)) || ('連線錯誤 ' + r.status));
        return d;
      });
    }).then(function (d) { clearTimeout(timer); return d; }, function (e) {
      clearTimeout(timer);
      throw new Error(e && e.name === 'AbortError' ? '連線逾時，請檢查網路後再試' : (e && e.message) || '連線失敗');
    });
  }

  function answeredCount() { return S.questions.filter(function (q) { return S.answers[q.q]; }).length; }
  function missingList() { return S.questions.filter(function (q) { return !S.answers[q.q]; }).map(function (q) { return q.q; }); }
  function saveDraft() {
    lsSet(localStorage, K_DRAFT, { name: S.name, office: S.office, answers: S.answers, idx: S.idx, startedAt: S.startedAt });
  }
  function optLabel(q, k) { return k ? k + '. ' + (q.options && q.options[k] != null ? q.options[k] : '') : '（未作答）'; }

  /* ---------- 開始頁 ---------- */
  function viewIntro() {
    var prof = lsGet(localStorage, K_PROFILE) || {};
    var draft = lsGet(localStorage, K_DRAFT);
    var q = S.quiz;
    var inList = OFFICES.indexOf(prof.office) >= 0;
    var officeOpts = '<option value="">請選擇營業處</option>' + OFFICES.map(function (o) {
      return '<option value="' + esc(o) + '"' + (inList && prof.office === o ? ' selected' : '') + '>' + esc(o) + '</option>';
    }).join('') + '<option value="' + OTHER + '"' + (prof.office && !inList ? ' selected' : '') + '>其他單位（自行填寫）</option>';
    app.innerHTML =
      '<section class="qz-card">' +
      '<h1 class="qz-title">' + esc(q.title) + '</h1>' +
      '<p class="qz-sub">' + esc(q.subtitle || ('共 ' + q.total + ' 題')) + '</p>' +
      '<label class="qz-field"><span>姓名</span><input id="f-name" type="text" maxlength="20" autocomplete="name" placeholder="請輸入姓名" value="' + esc(prof.name || '') + '"></label>' +
      '<label class="qz-field"><span>營業處</span><select id="f-office">' + officeOpts + '</select></label>' +
      '<label class="qz-field" id="f-other-wrap"' + (prof.office && !inList ? '' : ' hidden') + '><span>單位名稱</span><input id="f-other" type="text" maxlength="20" placeholder="例如：租賃管理部" value="' + esc(prof.office && !inList ? prof.office : '') + '"></label>' +
      '<ul class="qz-rules"><li>一題一題作答，可以按「上一題／下一題」修改答案。</li><li>作答中不會顯示對錯；全部作答後按「交卷」，才會一次顯示總分、每題對錯、正解與解析。</li><li>每題 ' + q.pointsPerQuestion + ' 分，滿分 ' + q.maxScore + ' 分。</li><li>可重複作答，每次都會留下紀錄；成績總表以第一次的分數為準。</li></ul>' +
      '<p id="intro-err" class="qz-err" hidden></p>' +
      (draft && draft.answers && Object.keys(draft.answers).length ? '<p class="qz-note">偵測到上次尚未交卷的作答（已答 ' + Object.keys(draft.answers).length + ' 題），用相同姓名與營業處開始會自動接續。</p>' : '') +
      '<button class="qz-btn block" id="btn-start" type="button">開始作答</button>' +
      '</section>';
    var sel = document.getElementById('f-office');
    sel.addEventListener('change', function () { document.getElementById('f-other-wrap').hidden = sel.value !== OTHER; });
    document.getElementById('btn-start').addEventListener('click', onStart);
  }

  function onStart() {
    var name = document.getElementById('f-name').value.replace(/\s+/g, ' ').trim();
    var sel = document.getElementById('f-office').value;
    var office = sel === OTHER ? document.getElementById('f-other').value.replace(/\s+/g, ' ').trim() : sel;
    var err = document.getElementById('intro-err');
    var msg = !name ? '請填寫姓名' : !office ? '請選擇營業處（或填寫單位名稱）' : '';
    if (msg) { err.textContent = msg; err.hidden = false; return; }
    S.name = name; S.office = office;
    lsSet(localStorage, K_PROFILE, { name: name, office: office });
    var draft = lsGet(localStorage, K_DRAFT);
    if (draft && draft.name === name && draft.office === office && draft.answers) {
      S.answers = draft.answers; S.startedAt = draft.startedAt || Date.now();
      var miss = missingList();
      S.idx = miss.length ? Math.max(0, miss[0] - 1) : 0;
      // 題號以題目順序為準
      S.idx = Math.min(S.idx, S.questions.length - 1);
    } else {
      S.answers = {}; S.idx = 0; S.startedAt = Date.now();
    }
    S.error = '';
    saveDraft();
    viewQuiz();
  }

  /* ---------- 作答頁（不顯示任何對錯）---------- */
  function viewQuiz() {
    var qs = S.questions, q = qs[S.idx], last = S.idx === qs.length - 1;
    var pct = Math.round(answeredCount() / qs.length * 100);
    var opts = Object.keys(q.options).sort().map(function (k) {
      var on = S.answers[q.q] === k;
      return '<li><button type="button" class="qz-opt' + (on ? ' on' : '') + '" data-k="' + esc(k) + '" aria-pressed="' + on + '"><span class="k">' + esc(k) + '</span><span>' + esc(q.options[k]) + '</span></button></li>';
    }).join('');
    app.innerHTML =
      '<div class="qz-top"><div class="qz-top-row"><span><b>第 ' + (S.idx + 1) + ' / ' + qs.length + ' 題</b>　已答 ' + answeredCount() + ' 題</span><button class="qz-link" id="btn-grid" type="button">題號</button></div>' +
      '<div class="qz-bar"><i style="width:' + pct + '%"></i></div></div>' +
      '<section class="qz-card">' +
      (q.section ? '<span class="qz-sec">' + esc(q.section) + '</span>' : '') +
      '<p class="qz-stem">' + esc(q.q + '. ' + q.stem) + '</p>' +
      '<ul class="qz-opts">' + opts + '</ul>' +
      '</section>' +
      '<nav class="qz-nav"><div class="qz-nav-in">' +
      '<button class="qz-btn soft" id="btn-prev" type="button"' + (S.idx === 0 ? ' disabled' : '') + '>上一題</button>' +
      (last ? '<button class="qz-btn warn" id="btn-submit" type="button">交卷</button>' : '<button class="qz-btn" id="btn-next" type="button">下一題</button>') +
      '</div></nav>';
    Array.prototype.forEach.call(app.querySelectorAll('.qz-opt'), function (b) {
      b.addEventListener('click', function () {
        S.answers[q.q] = b.getAttribute('data-k');
        saveDraft();
        viewQuiz();
      });
    });
    document.getElementById('btn-prev').addEventListener('click', function () { go(S.idx - 1); });
    var nx = document.getElementById('btn-next'); if (nx) nx.addEventListener('click', function () { go(S.idx + 1); });
    var sb = document.getElementById('btn-submit'); if (sb) sb.addEventListener('click', askSubmit);
    document.getElementById('btn-grid').addEventListener('click', function () { openGrid(''); });
    window.scrollTo(0, 0);
  }
  function go(i) { S.idx = Math.max(0, Math.min(S.questions.length - 1, i)); saveDraft(); viewQuiz(); }

  function sheet(html, center) {
    closeSheet();
    var el = document.createElement('div');
    el.className = 'qz-sheet' + (center ? ' center' : ''); el.id = 'sheet';
    el.innerHTML = '<div class="qz-sheet-in" role="dialog" aria-modal="true">' + html + '</div>';
    el.addEventListener('click', function (e) { if (e.target === el) closeSheet(); });
    document.body.appendChild(el);
    return el;
  }
  function closeSheet() { var el = document.getElementById('sheet'); if (el) el.parentNode.removeChild(el); }

  function openGrid(note) {
    var miss = missingList();
    var cells = S.questions.map(function (q, i) {
      var cls = (S.answers[q.q] ? 'done' : '') + (i === S.idx ? ' cur' : '') + (note && !S.answers[q.q] ? ' miss' : '');
      return '<button type="button" class="' + cls + '" data-i="' + i + '">' + q.q + '</button>';
    }).join('');
    var el = sheet('<h2>題號</h2><p class="qz-muted" style="margin:0">已答 ' + answeredCount() + ' / ' + S.questions.length + ' 題；藍色＝已作答。</p>' +
      (note ? '<p class="qz-err">' + esc(note) + '</p>' : '') + '<div class="qz-grid">' + cells + '</div>' +
      '<div class="qz-row"><button class="qz-btn soft" id="sh-close" type="button">關閉</button>' +
      (miss.length ? '' : '<button class="qz-btn warn" id="sh-submit" type="button">交卷</button>') + '</div>');
    Array.prototype.forEach.call(el.querySelectorAll('.qz-grid button'), function (b) {
      b.addEventListener('click', function () { closeSheet(); go(Number(b.getAttribute('data-i'))); });
    });
    el.querySelector('#sh-close').addEventListener('click', closeSheet);
    var ss = el.querySelector('#sh-submit'); if (ss) ss.addEventListener('click', function () { closeSheet(); askSubmit(); });
  }

  function askSubmit() {
    var miss = missingList();
    if (miss.length) { openGrid('還有 ' + miss.length + ' 題沒作答：第 ' + miss.join('、') + ' 題。請先全部作答再交卷。'); return; }
    var el = sheet('<h2>確定要交卷嗎？</h2><p>' + S.questions.length + ' 題都已作答。交卷後會立即批改並顯示成績，成績會記錄在總表。</p>' +
      '<p id="sub-err" class="qz-err" hidden></p>' +
      '<div class="qz-row"><button class="qz-btn soft" id="sh-back" type="button">再檢查一下</button><button class="qz-btn warn" id="sh-ok" type="button">確定交卷</button></div>', true);
    el.querySelector('#sh-back').addEventListener('click', closeSheet);
    el.querySelector('#sh-ok').addEventListener('click', doSubmit);
  }

  function doSubmit() {
    if (S.busy) return;
    S.busy = true;
    var ok = document.getElementById('sh-ok'), back = document.getElementById('sh-back'), err = document.getElementById('sub-err');
    ok.disabled = true; back.disabled = true; ok.textContent = '批改中…'; err.hidden = true;
    var dur = Math.max(0, Math.round((Date.now() - (S.startedAt || Date.now())) / 1000));
    rpc('quiz_submit', { p_quiz_id: QUIZ_ID, p_name: S.name, p_office: S.office, p_answers: S.answers, p_duration_sec: dur }).then(function (r) {
      S.busy = false;
      if (!r || !r.ok) { throw new Error((r && r.error) || '交卷失敗，請再試一次'); }
      S.result = r;
      lsDel(localStorage, K_DRAFT);
      lsSet(sessionStorage, K_RESULT, { name: S.name, office: S.office, res: r });
      closeSheet();
      viewResult();
    }).catch(function (e) {
      S.busy = false;
      ok.disabled = false; back.disabled = false; ok.textContent = '重新送出';
      err.textContent = (e && e.message) || '交卷失敗，請再試一次'; err.hidden = false;
    });
  }

  /* ---------- 結果頁（交卷後才有）---------- */
  function viewResult() {
    var r = S.result, qs = S.questions;
    var byQ = {}; r.results.forEach(function (x) { byQ[x.q] = x; });
    var wrong = r.results.filter(function (x) { return !x.isCorrect; }).length;
    var note = r.isFirst
      ? '這是你的第 1 次作答，成績總表以這次的分數為準。'
      : '這是你的第 ' + r.attemptNo + ' 次作答。成績總表以第 1 次的分數（' + r.firstScore + ' 分）為準，這次也已留下紀錄。';
    var list = qs.filter(function (q) { return S.filter === 'all' || !byQ[q.q].isCorrect; }).map(function (q) {
      var x = byQ[q.q];
      return '<article class="qz-res ' + (x.isCorrect ? 'ok' : 'bad') + '">' +
        '<div class="qz-res-h"><span>第 ' + q.q + ' 題</span><span class="qz-flag">' + (x.isCorrect ? '✔ 答對' : '✘ 答錯') + '</span></div>' +
        '<p class="qz-stem-s">' + esc(q.stem) + '</p>' +
        '<p class="qz-line you' + (x.isCorrect ? '' : ' bad') + '"><b>你的答案</b>' + esc(optLabel(q, x.picked)) + '</p>' +
        (x.isCorrect ? '' : '<p class="qz-line key"><b>正確答案</b>' + esc(optLabel(q, x.correct)) + '</p>') +
        (x.explanation ? '<div class="qz-exp"><b>解析</b>　' + esc(x.explanation) + (x.source ? '<span class="src">出處：' + esc(x.source) + '</span>' : '') + '</div>' : '') +
        '</article>';
    }).join('') || '<p class="qz-card qz-muted">全部答對，沒有錯題 🎉</p>';
    app.innerHTML =
      '<section class="qz-score"><div class="big">' + r.score + ' <small>/ ' + r.maxScore + ' 分</small></div>' +
      '<p>答對 ' + r.correctCount + ' 題、答錯 ' + wrong + ' 題（共 ' + r.total + ' 題）</p><p>' + esc(S.name) + '｜' + esc(S.office) + '</p></section>' +
      '<p class="qz-note">' + esc(note) + '</p>' +
      '<div class="qz-tabs"><button type="button" data-f="all" class="' + (S.filter === 'all' ? 'on' : '') + '">全部 ' + r.total + ' 題</button>' +
      '<button type="button" data-f="wrong" class="' + (S.filter === 'wrong' ? 'on' : '') + '">只看錯題 ' + wrong + ' 題</button></div>' +
      list +
      '<button class="qz-btn soft block" id="btn-again" type="button">再作答一次</button>';
    Array.prototype.forEach.call(app.querySelectorAll('.qz-tabs button'), function (b) {
      b.addEventListener('click', function () { S.filter = b.getAttribute('data-f'); viewResult(); window.scrollTo(0, 0); });
    });
    document.getElementById('btn-again').addEventListener('click', function () {
      lsDel(sessionStorage, K_RESULT);
      S.result = null; S.answers = {}; S.idx = 0; S.filter = 'all';
      viewIntro(); window.scrollTo(0, 0);
    });
    window.scrollTo(0, 0);
  }

  /* ---------- 啟動 ---------- */
  function fail(msg, retry) {
    app.innerHTML = '<section class="qz-card"><h1 class="qz-title">線上小考</h1><p class="qz-err">' + esc(msg) + '</p>' +
      (retry ? '<button class="qz-btn block" id="btn-retry" type="button">重新載入</button>' : '') + '</section>';
    var b = document.getElementById('btn-retry'); if (b) b.addEventListener('click', boot);
  }

  function boot() {
    app.innerHTML = '<p class="qz-loading">載入中…</p>';
    rpc('quiz_get', { p_quiz_id: QUIZ_ID }).then(function (r) {
      if (!r || !r.ok) { fail((r && r.error) || '無法載入測驗', false); return; }
      S.quiz = r.quiz; S.questions = r.questions || [];
      document.title = r.quiz.title + '｜星鴻工具箱';
      var saved = lsGet(sessionStorage, K_RESULT);
      if (saved && saved.res && saved.res.ok) {
        S.name = saved.name; S.office = saved.office; S.result = saved.res; viewResult(); return;
      }
      if (!S.questions.length) { fail('這場測驗還沒有題目', false); return; }
      viewIntro();
    }).catch(function (e) { fail((e && e.message) || '連線失敗', true); });
  }
  boot();
})();
