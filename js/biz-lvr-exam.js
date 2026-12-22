/**
 * T-193｜業務專區 › 實價登錄錯誤樣態測驗（course: lvrerr1221）
 * 題目直接引用 js/admin-weekly-quiz-1221-data.js 的同一份實登 20 題（行政週會小考 meetadm1221 的 r01–r20），不另外複製。
 * 作答、計時、伺服器評分、作答紀錄沿用 CourseExam（course_exam_*）。
 * 規則（為倢 2026-12-21 拍板）：滿分（20/20）通過即完成並鎖定；通過後才由 course_exam_review 回傳逐題解析（只開放 lvrerr1221）。未通過只顯示分數與答錯題號，不給正解與解析。
 * SQL 未套用前：測試站主機自動改用「測試站預覽模式」（js/weekly-quiz-preview.js）；正式站不啟用預覽，開始考試時會顯示伺服器訊息「這個課程還沒有考試題目」。
 * 權限：與業務專區相同（不另外限縮）；course_exam_* 只要求有效登入。
 *
 * T-211｜公開成績板（所有人成績）：#biz-lvr-exam-board
 * 資料來自 CourseExam.boardOf('lvrerr1221')（course_exam_overview；只列本課程、已隱藏特定姓名），
 * 只顯示姓名、處所、最高成績、次數與交卷時間，不顯示作答內容與正解。可依處所、狀態篩選，可手動重新整理。
 */
(function () {
  'use strict';
  const COURSE = 'lvrerr1221';
  const BOARD_ID = 'biz-lvr-exam-board';
  const EMPTY_TEAM = '__empty__';

  let filterTeam = '';
  let filterState = '';
  let bound = false;
  let listening = false;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function scoreTone(score) {
    if (score >= 100) return 'is-full';
    if (score >= 60) return 'is-good';
    if (score > 0) return 'is-low';
    return 'is-zero';
  }

  function hueOf(name) {
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) % 360;
    return h;
  }

  function myName() {
    try {
      const a = window.skyfunAuth;
      return a?.getUser?.()?.name || a?.getSession?.()?.name || '';
    } catch (_) {
      return '';
    }
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return esc(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear() - 1911}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /** 'done'（滿分通過）／'retake'（有成績未通過）／'none'（尚未交卷） */
  const stateOf = (r) => (r.passed ? 'done' : r.best != null ? 'retake' : 'none');
  const STATE_LABEL = { done: ['is-done', '✅ 滿分通過'], retake: ['is-retake', '待補考'], none: ['is-none', '尚未交卷'] };

  function renderBoard() {
    const el = document.getElementById(BOARD_ID);
    if (!el) return;
    const board = window.CourseExam?.boardOf?.(COURSE);
    if (!board || !board.loaded) {
      el.innerHTML = '<p class="gx-muted">讀取全員成績中…</p>';
      return;
    }
    if (board.error) {
      el.innerHTML = `<p class="gx-warn">成績板讀取失敗：${esc(board.error)}</p>`;
      return;
    }

    const all = Array.isArray(board.items) ? board.items : [];
    const teams = [...new Set(all.map((r) => String(r.team || '').trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'zh-Hant')
    );
    const hasEmpty = all.some((r) => !String(r.team || '').trim());
    const withEmpty = hasEmpty && teams.length > 0;
    if (filterTeam && !(teams.includes(filterTeam) || (filterTeam === EMPTY_TEAM && withEmpty))) filterTeam = '';
    if (!['', 'passed', 'retake'].includes(filterState)) filterState = '';

    const items = all.filter((r) => {
      const team = String(r.team || '').trim();
      if (filterTeam === EMPTY_TEAM ? team : filterTeam && team !== filterTeam) return false;
      if (filterState === 'passed' && !r.passed) return false;
      if (filterState === 'retake' && r.passed) return false;
      return true;
    });

    const me = myName();
    const passedN = items.filter((r) => r.passed).length;
    const sel = (v, cur) => (v === cur ? ' selected' : '');
    const teamOpts =
      `<option value=""${sel('', filterTeam)}>全部</option>` +
      teams.map((t) => `<option value="${esc(t)}"${sel(t, filterTeam)}>${esc(t)}</option>`).join('') +
      (withEmpty ? `<option value="${EMPTY_TEAM}"${sel(EMPTY_TEAM, filterTeam)}>未填處所</option>` : '');
    const stateOpts = [
      ['', '全部'],
      ['passed', '滿分通過'],
      ['retake', '待補考']
    ]
      .map(([v, t]) => `<option value="${v}"${sel(v, filterState)}>${t}</option>`)
      .join('');

    const rows = items
      .map((r, i) => {
        const score = r.best == null ? null : Number(r.best);
        const [cls, label] = STATE_LABEL[stateOf(r)];
        const team = String(r.team || '').trim();
        return `<tr class="gx-board-row${me && r.name === me ? ' is-me' : ''}">
          <td class="num">${i + 1}</td>
          <td><span class="gx-who"><span class="gx-avatar" style="--h:${hueOf(r.name)}">${esc(String(r.name).slice(0, 1))}</span><b>${esc(r.name)}</b></span></td>
          <td class="gx-office">${team ? esc(team) : '<span class="gx-dim">—</span>'}</td>
          <td class="gx-score-cell">${score == null ? '<span class="gx-dim">—</span>' : `<b class="gx-score ${scoreTone(score)}">${score}</b><i>分</i>`}</td>
          <td class="num">${r.correct != null ? `${esc(r.correct)}／${esc(r.total)}` : '—'}</td>
          <td class="num">${esc(r.attempts || 0)}</td>
          <td>${fmtTime(r.lastAt)}</td>
          <td><span class="gx-board-state ${cls}">${label}</span></td>
        </tr>`;
      })
      .join('');
    const emptyMsg = all.length ? '目前篩選條件沒有符合的成績紀錄。' : '還沒有人考試，考完會顯示在這裡給大家看。';

    el.innerHTML = `<div class="gx-board">
      <div class="gx-board-head">
        <div class="gx-stat is-main"><span>已考人數</span><b>${items.length}<i>人</i></b></div>
        <div class="gx-stat is-done"><span>滿分通過</span><b>${passedN}<i>人</i></b></div>
        <div class="gx-stat is-retake"><span>待補考</span><b>${Math.max(0, items.length - passedN)}<i>人</i></b></div>
        <label class="gx-board-filter">處所 <select data-blvr-team>${teamOpts}</select></label>
        <label class="gx-board-filter">狀態 <select data-blvr-state>${stateOpts}</select></label>
        <button type="button" class="gx-lite" data-blvr-refresh>重新整理</button>
      </div>
      <div class="gx-board-wrap"><table class="gx-table gx-board-table">
        <thead><tr><th class="num">#</th><th>姓名</th><th class="gx-office">處所</th><th class="gx-score-cell">最高成績</th><th class="num">最高答對</th><th class="num">考試次數</th><th>最近交卷</th><th>狀態</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="8" class="gx-muted">${emptyMsg}</td></tr>`}</tbody>
      </table></div>
      <p class="gx-muted">所有登入同仁都看得到姓名、處所與最高成績；不顯示作答內容與正解。</p>
    </div>`;
  }

  const inBoard = (t) => !!(t && t.closest && t.closest('#' + BOARD_ID));

  function onBoardChange(e) {
    const t = e.target;
    if (!inBoard(t)) return;
    if (t.matches('[data-blvr-team]')) filterTeam = t.value || '';
    else if (t.matches('[data-blvr-state]')) filterState = t.value || '';
    else return;
    renderBoard();
  }

  function onBoardClick(e) {
    const btn = e.target?.closest?.('[data-blvr-refresh]');
    if (!btn || !inBoard(btn)) return;
    window.CourseExam?.loadOverview?.(true);
  }

  function bindOnce() {
    // CourseExam 晚載入時，下次 mount() 再補註冊 onChange；document 委派只綁一次
    if (!listening && typeof window.CourseExam?.onChange === 'function') {
      window.CourseExam.onChange(renderBoard);
      listening = true;
    }
    if (bound) return;
    bound = true;
    document.addEventListener('change', onBoardChange);
    document.addEventListener('click', onBoardClick);
  }

  function mount() {
    const el = document.getElementById('biz-lvr-exam-root');
    if (el) {
      if (window.CourseExam?.has?.(COURSE)) window.CourseExam.mount({ course: COURSE, self: true, root: el });
      else el.innerHTML = '<p class="gx-muted">測驗題目準備中。</p>';
    }
    bindOnce();
    renderBoard();
    window.CourseExam?.loadOverview?.(true);
  }

  window.BizLvrExam = { mount, renderBoard, COURSE };
})();
