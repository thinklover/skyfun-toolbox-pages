/**
 * T-193｜業務專區 › 實價登錄錯誤樣態測驗（course: lvrerr1221）
 * 題目直接引用 js/admin-weekly-quiz-1221-data.js 的同一份實登 20 題（行政週會小考 meetadm1221 的 r01–r20），不另外複製。
 * 作答、計時、伺服器評分、作答紀錄沿用 CourseExam（course_exam_*）。
 * 規則（為倢 2026-12-21 拍板）：滿分（20/20）通過即完成並鎖定；通過後才由 course_exam_review 回傳逐題解析（只開放 lvrerr1221）。未通過只顯示分數與答錯題號，不給正解與解析。
 * SQL 未套用前：測試站主機自動改用「測試站預覽模式」（js/weekly-quiz-preview.js）；正式站不啟用預覽，開始考試時會顯示伺服器訊息「這個課程還沒有考試題目」。
 * 權限：與業務專區相同（不另外限縮）；course_exam_* 只要求有效登入。
 */
(function () {
  'use strict';
  const COURSE = 'lvrerr1221';

  function mount() {
    const el = document.getElementById('biz-lvr-exam-root');
    if (!el) return;
    if (!window.CourseExam?.has?.(COURSE)) {
      el.innerHTML = '<p class="gx-muted">測驗題目準備中。</p>';
      return;
    }
    window.CourseExam.mount({ course: COURSE, self: true, root: el });
  }

  window.BizLvrExam = { mount, COURSE };
})();
