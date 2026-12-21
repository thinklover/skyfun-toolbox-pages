/**
 * T-193｜測試站預覽模式（行政週會小考 meetadm1221、業務「實價登錄錯誤樣態測驗」lvrerr1221 共用）
 *
 * 何時啟用（兩個條件都要成立）：
 *   1. 主機是測試站：location.hostname === 'skyfun-toolbox-preview.pages.dev' 或 'localhost'（正式站一律不啟用）
 *   2. 伺服器回報這個課程還沒有題目（course_exam_progress.total = 0，或 course_exam_start 回「這個課程還沒有考試題目」）
 *      → 也就是 supabase/pending-t193-weekly-quiz-20261221/apply.sql 尚未套用。套用後自動回到正式評分流程。
 *
 * 預覽模式：用同一份題目（COURSE_EXAM[course].questions）作答；交卷時才動態載入答案檔（COURSE_EXAM[course].previewKeysSrc），
 * 顯示分數；業務測驗（reviewAfterPass）未通過不顯示正解與解析，滿分通過後才顯示完整解析並鎖定不可重考。
 * 作答紀錄只存在本機 localStorage，不寫入資料庫。
 * 由 js/course-exam.js 在上述條件下呼叫 QuizPreview.mount(el, course)。
 */
(function () {
  'use strict';

  const PREVIEW_HOSTS = ['skyfun-toolbox-preview.pages.dev', 'localhost'];
  const STORE = 'quizPreview-v1-';
  const PASS_STORE = 'quizPreviewPass-v1-';
  const LETTERS = 'ABCD';
  const afterPassOnly = (course) => !!data(course)?.reviewAfterPass;
  const BANNER = '🧪 測試站預覽模式，成績不列入正式紀錄';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const data = (course) => window.COURSE_EXAM?.[course];

  function isPreviewHost(hostname) {
    const h = String(hostname == null ? (typeof location !== 'undefined' ? location.hostname : '') : hostname).toLowerCase();
    return PREVIEW_HOSTS.includes(h);
  }
  function canPreview(course, hostname) {
    return isPreviewHost(hostname) && !!data(course)?.previewKeysSrc && !!(data(course)?.questions || []).length;
  }

  /* ---------- 答案檔：只有預覽模式交卷時才動態載入 ---------- */
  const keyLoads = {};
  function loadKeys(course) {
    if (!isPreviewHost()) return Promise.reject(new Error('正式站不提供預覽模式'));
    const have = window.QUIZ_PREVIEW_KEYS?.[course];
    if (have) return Promise.resolve(have);
    const src = data(course)?.previewKeysSrc || '';
    if (!/^\.\/js\/[\w.-]+\.js(\?[\w=.-]*)?$/.test(src)) return Promise.reject(new Error('預覽答案檔設定不正確'));
    if (!keyLoads[src]) {
      keyLoads[src] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => { delete keyLoads[src]; reject(new Error('預覽答案檔載入失敗')); };
        document.head.appendChild(s);
      });
    }
    return keyLoads[src].then(() => {
      const k = window.QUIZ_PREVIEW_KEYS?.[course];
      if (!k) throw new Error('預覽答案檔沒有這個課程');
      return k;
    });
  }

  /* ---------- 本機作答紀錄 ---------- */
  function history(course) {
    try {
      const v = JSON.parse(localStorage.getItem(STORE + course) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (_) {
      return [];
    }
  }
  function pushHistory(course, row) {
    try {
      const list = [row, ...history(course)].slice(0, 30);
      localStorage.setItem(STORE + course, JSON.stringify(list));
    } catch (_) {
      /* 無法寫入就只留在記憶體 */
    }
  }
  function passedHistory(course) {
    return history(course).find((h) => h.passed) || null;
  }
  function isLocked(course) {
    return afterPassOnly(course) && !!passedHistory(course);
  }
  function savePassSnap(course, snap) {
    try {
      localStorage.setItem(PASS_STORE + course, JSON.stringify(snap));
    } catch (_) {
      /* ignore */
    }
  }
  function loadPassSnap(course) {
    try {
      return JSON.parse(localStorage.getItem(PASS_STORE + course) || 'null');
    } catch (_) {
      return null;
    }
  }

  function shuffle(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const fmtTime = (ms) => {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear() - 1911}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const fmtDur = (sec) => `${Math.floor(sec / 60)} 分 ${String(sec % 60).padStart(2, '0')} 秒`;
  const fmtClock = (sec) => `${String(Math.floor(Math.max(0, sec) / 60)).padStart(2, '0')}:${String(Math.max(0, sec) % 60).padStart(2, '0')}`;

  /* ---------- 狀態與畫面 ---------- */
  const states = {};
  const st = (course) => (states[course] = states[course] || { phase: 'home' });
  let timer = null;

  function injectCss() {
    if (document.getElementById('qpv-style')) return;
    const css = `
.qpv-banner{margin:0 0 .8rem;padding:.6rem .85rem;border-radius:.7rem;background:#fff7ed;border:2px dashed #fb923c;color:#9a3412;font-weight:900;line-height:1.55}
.qpv-banner small{display:block;font-weight:700;color:#9a3412;opacity:.85}
.qpv .gx-q,.qpv .gx-r,.cx-review .gx-r{text-align:left;padding:.7rem .2rem;border-bottom:1px dashed #e2e8f0}
.qpv .gx-r.is-right,.cx-review .gx-r.is-right{border-left-color:#16a34a}
.qpv .gx-r.is-wrong,.cx-review .gx-r.is-wrong{border-left-color:#dc2626}
.qpv-line,.cx-review .qpv-line{margin:.2rem 0 0 1.9rem;font-size:.86rem;line-height:1.6;color:#334155}
.qpv-line > span{display:inline-block;min-width:4.6em;margin-right:.4rem;font-weight:900;color:#475569}
.qpv-line.is-key > span{color:#15803d}
.qpv-line.is-exp{background:#f8fafc;border-radius:.5rem;padding:.35rem .55rem}
.qpv-mark{margin-left:.4rem;font-size:.8rem;font-weight:900}
.qpv-mark.is-ok{color:#15803d}.qpv-mark.is-bad{color:#dc2626}
#biz-lvr-exam-root .gx-q,#biz-lvr-exam-root .gx-r{text-align:left;padding:.7rem .2rem;border-bottom:1px dashed #e2e8f0}`;
    const el = document.createElement('style');
    el.id = 'qpv-style';
    el.textContent = css;
    document.head.appendChild(el);
  }

  function banner(d) {
    return `<div class="qpv-banner" role="status">${BANNER}<small>這個課程的答案還沒寫入資料庫（待套用 SQL），測試站先用同一份題目在本機批改；作答紀錄只存在這台電腦的瀏覽器，不會出現在公開成績板或後台。正式站不會出現這個模式。</small></div>`;
  }

  function reviewListHtml(course, s, r) {
    const d = data(course);
    const optText = (q, oid) => {
      const k = (s.optOrder[q.id] || []).indexOf(oid);
      const op = q.options.find((x) => x.id === oid);
      return op ? `${LETTERS[k] || '?'}. ${op.text}` : '（未作答）';
    };
    return (s.order || [])
      .map((qid, i) => {
        const q = d.questions.find((x) => x.id === qid);
        const key = r.keys[qid] || {};
        const ok = !!r.results[qid];
        return `<div class="gx-r ${ok ? 'is-right' : 'is-wrong'}">
            <p class="gx-q-title"><span class="gx-no">${i + 1}.</span>${esc(q.text)}<span class="qpv-mark ${ok ? 'is-ok' : 'is-bad'}">${ok ? '✔ 答對' : '✘ 答錯'}</span></p>
            ${ok ? '' : `<p class="qpv-line"><span>你的答案</span>${esc(optText(q, s.answers[qid]))}</p>`}
            <p class="qpv-line is-key"><span>正確答案</span>${esc(optText(q, key.answer))}</p>
            <p class="qpv-line is-exp"><span>解析</span>${esc(key.explain || '')}</p>
          </div>`;
      })
      .join('');
  }

  function wrongNosHtml(course, s, r) {
    const nos = (s.order || []).map((qid, i) => (!r.results[qid] ? i + 1 : 0)).filter(Boolean);
    if (!nos.length) return '';
    return `<p class="gx-warn">答錯題號：第 ${nos.join('、')} 題。通過後才可查看各題解析。</p>`;
  }

  function homeHtml(course) {
    const d = data(course);
    const n = d.questions.length;
    const hist = history(course);
    const locked = isLocked(course);
    const pass = passedHistory(course);
    const snap = locked ? loadPassSnap(course) : null;
    const rows = hist
      .map((h) => `<tr><td>${fmtTime(h.at)}</td><td>${h.correct}／${h.total}</td><td><b>${Math.round((h.correct / h.total) * 100)}</b> 分</td><td class="${h.passed ? 'is-pass' : 'is-fail'}">${h.passed ? '✅ 通過' : '❌ 需重考'}</td><td>${fmtDur(h.durationSec || 0)}</td></tr>`)
      .join('');
    const ruleLine = afterPassOnly(course)
      ? '<li><b>全部答對（100 分）才算通過</b>；滿分通過即完成，通過後可查看各題解析。未通過只顯示分數與答錯題號，不提供正確答案與解析。</li>'
      : '<li><b>全部答對（100 分）才算通過</b>；交卷後顯示分數與逐題解析。</li>';
    const review = locked && snap?.result?.passed
      ? `<details class="gx-review" open><summary>逐題解析</summary>${reviewListHtml(course, snap, snap.result)}</details>`
      : locked
        ? '<p class="gx-muted">已滿分通過。重新整理後若解析未顯示，請再進入本頁一次。</p>'
        : '';
    return `${banner(d)}<div class="gx-card" style="grid-template-columns:1fr">
        <div class="gx-rules">
          <p><b>${esc(d.title)}</b>（預覽，共 ${n} 題）</p>
          <ul>
            <li>共 <b>${n} 題</b>單選題，限時 <b>${d.durationMin || n} 分鐘</b>，時間到自動交卷。</li>
            ${ruleLine}
            <li>預覽成績只存在本機，不列入正式紀錄。</li>
          </ul>
          ${locked ? `<p class="gx-ok">🎉 已滿分通過（預覽，答對 ${pass.correct}／${pass.total} 題）。測驗已完成，不可再重複作答。</p>${review}` : `<button type="button" class="gx-start" data-qpv="start">${hist.length ? '再考一次（預覽）' : '開始考試（預覽）'}</button>`}
        </div>
      </div>
      ${rows ? `<div class="gx-hist"><h6>本機預覽作答紀錄（不列入正式紀錄）</h6><table class="gx-table"><thead><tr><th>交卷時間</th><th>答對</th><th>分數</th><th>結果</th><th>用時</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}`;
  }

  function examHtml(course) {
    const d = data(course);
    const s = st(course);
    const qs = s.order
      .map((qid, i) => {
        const q = d.questions.find((x) => x.id === qid);
        const opts = s.optOrder[qid]
          .map((oid, k) => {
            const op = q.options.find((x) => x.id === oid);
            const on = s.answers[qid] === oid;
            return `<label class="gx-opt${on ? ' is-on' : ''}"><input type="radio" name="qpv-${esc(qid)}" value="${esc(oid)}" data-qpv-q="${esc(qid)}"${on ? ' checked' : ''}><span class="gx-letter">${LETTERS[k]}</span><span>${esc(op.text)}</span></label>`;
          })
          .join('');
        return `<div class="gx-q"><p class="gx-q-title"><span class="gx-no">${i + 1}.</span>${esc(q.text)}</p><div class="gx-opts">${opts}</div></div>`;
      })
      .join('');
    const done = s.order.filter((q) => s.answers[q]).length;
    return `${banner(d)}<div class="gx-bar">
        <span class="gx-bar-title">${esc(d.title)}（預覽）</span>
        <span class="gx-clock" data-qpv-clock>--:--</span>
        <span class="gx-count" data-qpv-count>已答 ${done}／${s.order.length}</span>
        <button type="button" class="gx-submit" data-qpv="submit">交卷</button>
      </div>
      <div class="gx-qs">${qs}</div>
      <button type="button" class="gx-submit is-bottom" data-qpv="submit">交卷</button>`;
  }

  function resultHtml(course) {
    const d = data(course);
    const s = st(course);
    const r = s.result;
    const score = Math.round((r.correct / r.total) * 100);
    const hideReview = afterPassOnly(course) && !r.passed;
    const locked = afterPassOnly(course) && r.passed;
    const list = hideReview ? '' : reviewListHtml(course, s, r);
    return `${banner(d)}<div class="gx-score ${r.passed ? 'is-pass' : 'is-fail'}" style="grid-template-columns:1fr">
        <div class="gx-score-main">
          <p class="gx-score-num">${score}<small> 分（答對 ${r.correct}／${r.total} 題）</small></p>
          <p class="gx-score-tag">${r.passed ? '✅ 全部答對（預覽）' : '❌ 還沒全對（預覽）'}</p>
          <p class="gx-muted">用時 ${fmtDur(r.durationSec)}${r.auto ? ' · 時間到自動交卷' : ''} · 預覽成績只存在本機，不列入正式紀錄</p>
          ${hideReview ? `<p class="gx-warn">尚未通過。請重新作答；滿分通過即完成，通過後可查看各題解析。</p>${wrongNosHtml(course, s, r)}` : ''}
          ${locked ? '<p class="gx-ok">滿分通過即完成，測驗已鎖定，不可再重複作答。</p>' : ''}
          <div class="gx-score-btns">
            ${locked ? '' : '<button type="button" class="gx-start" data-qpv="start">再考一次（預覽）</button>'}
            <button type="button" class="gx-lite" data-qpv="home">回考試首頁</button>
          </div>
        </div>
      </div>
      ${hideReview ? '' : `<details class="gx-review" open><summary>逐題解析</summary>${list}</details>`}`;
  }

  function render(el, course) {
    const s = st(course);
    el.classList.add('qpv');
    el.dataset.qpvCourse = course;
    if (s.phase === 'exam') el.innerHTML = examHtml(course);
    else if (s.phase === 'result') el.innerHTML = resultHtml(course);
    else el.innerHTML = homeHtml(course);
    if (s.phase === 'exam') startTimer(el, course);
    else stopTimer();
  }

  function startTimer(el, course) {
    stopTimer();
    const tick = () => {
      const s = st(course);
      if (s.phase !== 'exam') return stopTimer();
      const left = Math.round((s.deadline - Date.now()) / 1000);
      const clock = el.querySelector('[data-qpv-clock]');
      if (clock) clock.textContent = '剩 ' + fmtClock(left);
      if (left <= 0) submit(el, course, true);
    };
    tick();
    timer = setInterval(tick, 1000);
  }
  function stopTimer() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function start(el, course) {
    if (isLocked(course)) {
      st(course).phase = 'home';
      render(el, course);
      return;
    }
    const d = data(course);
    const s = st(course);
    s.phase = 'exam';
    s.order = shuffle(d.questions.map((q) => q.id));
    s.optOrder = {};
    d.questions.forEach((q) => { s.optOrder[q.id] = shuffle(q.options.map((x) => x.id)); });
    s.answers = {};
    s.startedAt = Date.now();
    s.deadline = s.startedAt + (d.durationMin || d.questions.length) * 60000;
    s.result = null;
    render(el, course);
    el.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }

  let submitting = false;
  function submit(el, course, auto) {
    const s = st(course);
    if (s.phase !== 'exam' || submitting) return;
    const left = s.order.filter((q) => !s.answers[q]).length;
    if (!auto && !window.confirm(left ? `還有 ${left} 題未作答，確定要交卷嗎？` : '確定要交卷嗎？')) return;
    submitting = true;
    stopTimer();
    el.querySelectorAll('[data-qpv="submit"]').forEach((b) => { b.disabled = true; b.textContent = '批改中…'; });
    loadKeys(course)
      .then((keys) => {
        const results = {};
        let correct = 0;
        s.order.forEach((qid) => {
          const ok = !!keys[qid] && s.answers[qid] === keys[qid].answer;
          results[qid] = ok;
          if (ok) correct += 1;
        });
        const total = s.order.length;
        const durationSec = Math.max(0, Math.round((Date.now() - s.startedAt) / 1000));
        s.result = { correct, total, passed: correct === total, results, keys, durationSec, auto: !!auto };
        s.phase = 'result';
        pushHistory(course, { at: Date.now(), correct, total, passed: correct === total, durationSec });
        if (afterPassOnly(course) && correct === total) {
          savePassSnap(course, { order: s.order, optOrder: s.optOrder, answers: s.answers, result: s.result });
        }
        if (afterPassOnly(course) && correct !== total && s.result) {
          s.result = { correct, total, passed: false, results, durationSec, auto: !!auto };
        }
        render(el, course);
        el.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      })
      .catch((e) => {
        el.querySelectorAll('[data-qpv="submit"]').forEach((b) => { b.disabled = false; b.textContent = '交卷'; });
        if (s.phase === 'exam') startTimer(el, course);
        window.alert('預覽批改失敗：' + e.message);
      })
      .finally(() => { submitting = false; });
  }

  function bind(el) {
    if (el.__qpvBound) return;
    el.__qpvBound = true;
    el.addEventListener('click', (e) => {
      const b = e.target.closest?.('[data-qpv]');
      if (!b || !el.contains(b)) return;
      const course = el.dataset.qpvCourse;
      if (!course || !canPreview(course)) return;
      const act = b.dataset.qpv;
      if (act === 'start') start(el, course);
      else if (act === 'submit') submit(el, course, false);
      else if (act === 'home') { st(course).phase = 'home'; render(el, course); }
    });
    el.addEventListener('change', (e) => {
      const t = e.target;
      const qid = t?.dataset?.qpvQ;
      const course = el.dataset.qpvCourse;
      if (!qid || !course) return;
      const s = st(course);
      if (s.phase !== 'exam') return;
      s.answers[qid] = t.value;
      el.querySelectorAll(`input[name="qpv-${String(qid).replace(/[^\w-]/g, '')}"]`).forEach((x) => x.closest('.gx-opt')?.classList.toggle('is-on', x.checked));
      const c = el.querySelector('[data-qpv-count]');
      if (c) c.textContent = `已答 ${s.order.filter((q) => s.answers[q]).length}／${s.order.length}`;
    });
  }

  /** 由 CourseExam 在「測試站主機＋伺服器尚無題目」時呼叫；正式站主機一律不動作 */
  function mount(el, course) {
    if (!el || !canPreview(course)) return false;
    injectCss();
    bind(el);
    if (isLocked(course) && st(course).phase !== 'exam') st(course).phase = 'home';
    render(el, course);
    return true;
  }

  window.QuizPreview = { isPreviewHost, canPreview, mount, loadKeys, BANNER, PREVIEW_HOSTS: PREVIEW_HOSTS.slice() };
  /* 樣式也給正式評分後的「逐題解析」（course-exam.js loadReview）使用，載入時就放入；不含任何答案 */
  if (typeof document !== 'undefined' && document.head) injectCss();
})();
