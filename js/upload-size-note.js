/* 上傳檔案大小備註（處長 12/08「限制上傳的檔案大小 每個檔案上限是多少你幫我備註在檔案上傳的位置」）
   在每個檔案上傳欄位旁顯示「每個檔案上限 ○MB」。數字＝該處實際會擋的上限：
   - 財會金流 fin-report、人事 hr-report：Storage bucket 10MB → 前端原本沒檢查，這裡在選檔時就擋掉超過 10MB 的檔案。
   - 其餘上傳處原本就有前端檢查或已有備註，只補備註、不改原本行為。
   - 會先在瀏覽器壓縮的照片（自動建檔、服務之星、591、財補打卡、簽呈／註銷簽呈的圖片）：備註寫「PDF」或說明會自動壓縮。
   只動前端顯示與選檔檢查，未動資料庫／Worker。 */
(function () {
  'use strict';
  const MB = 1024 * 1024;

  // enforceMB：本檔在選檔時（change，capture 階段）移除超過上限的檔案並顯示錯誤。null＝不另外攔截（原本程式已處理）。
  const RULES = [
    { test: (i) => /^fin-files-/.test(i.id) || i.hasAttribute('data-fin-doc-input'), note: '每個檔案上限 10MB', enforceMB: 10 },
    { test: (i) => /^hr-files-/.test(i.id), note: '每個檔案上限 10MB', enforceMB: 10 },
    { test: (i) => i.hasAttribute('data-slot') || i.hasAttribute('data-bulk'), note: '每個檔案上限 4MB（照片會自動壓縮）' },
    { test: (i) => i.id === 'cd-replyFiles', note: '每個檔案上限 10MB' },
    { test: (i) => i.id === 'ss-files', note: '儲存上限 5MB（照片會自動縮小）', parent: '.ss-drop' },
    { test: (i) => i.id === 'aqa-ask-images' || i.id === 'aqa-answer-images', note: '每張圖片上限 5MB', afterLabel: true },
    { test: (i) => i.id === 'aqa-ask-files' || i.id === 'aqa-answer-files', note: '每個檔案上限 10MB', afterLabel: true },
    { test: (i) => i.hasAttribute('data-sign-upload'), note: '每個檔案上限 10MB', afterLabel: true, skipIfNearby: false },
    { test: (i) => i.hasAttribute('data-pick') || (i.name === 'file' && !!i.closest('#page-petition')), note: '每個檔案上限 10MB（PDF）', afterLabel: true },
    { test: (i) => i.hasAttribute('data-upload'), note: '每個檔案上限 10MB（PDF）' },
    { test: (i) => i.id === 'nb-pt-file', note: '每個檔案上限 10MB（PDF）；圖片會自動壓縮' },
    { test: (i) => i.id === 'nb-ck-file', note: '照片會自動壓縮（壓縮後上限 5MB）' },
    { test: (i) => i.id === 'bsc-files' || i.id === 'bsc-edit-files', note: '每個檔案上限 10MB' },
    { test: (i) => i.id === 'bsc-xfer-photos', note: '每張照片上限 10MB' },
    { test: (i) => i.hasAttribute('data-lvr-fixed-pick'), note: '每張圖片上限 12MB', only: 'drop' },
    { test: (i) => i.id === 'apt-lvr-audit-files', note: '每個檔案上限 12MB' }
  ];

  const NEARBY_LIMIT_RE = /\d+(\.\d+)?\s*MB/i;

  function ruleFor(input) {
    for (const r of RULES) { try { if (r.test(input)) return r; } catch (e) { /* ignore */ } }
    return null;
  }

  function isHiddenInput(input) {
    const cs = getComputedStyle(input);
    return input.hidden || cs.display === 'none' || (input.offsetWidth <= 2 && input.offsetHeight <= 2 && cs.position === 'absolute');
  }

  function anchorFor(input, rule) {
    if (rule.parent) { const p = input.closest(rule.parent); if (p) return { el: p, inside: true }; }
    if (rule.afterLabel) { const l = input.closest('label'); if (l) return { el: l, inside: false }; }
    const l = input.closest('label');
    if (l && isHiddenInput(input)) return { el: l, inside: false };
    return { el: input, inside: false };
  }

  // 檢查「上傳位置附近」是否已經寫了 MB：錨點本身＋前後各一個兄弟節點
  function nearbyBox(input, a) {
    const el = a.el;
    const wrap = document.createElement('div');
    const lab = input.closest('label');
    const nodes = [el.previousElementSibling, el, el.nextElementSibling];
    if (lab) nodes.push(lab);
    const field = input.closest('.hr-field, .hr-file-row, .apt-lvr-field, .apt-lvr-audit-atts, .aqa-upload-row, .bsc-field, .bsc-drop, .acf-upload, .cd-field, .af-slot, .ss-field');
    if (field) nodes.push(field);
    nodes.forEach((n) => { if (n && !(n.classList && n.classList.contains('upload-size-note'))) wrap.appendChild(n.cloneNode(true)); });
    return wrap;
  }

  function scan() {
    document.querySelectorAll('input[type="file"]').forEach((input) => {
      if (input.dataset.usnDone === '1') return;
      const rule = ruleFor(input);
      if (!rule) return;
      if (rule.only === 'drop' && !input.closest('.apt-lvr-fixed-drop')) { input.dataset.usnDone = '1'; return; }
      input.dataset.usnDone = '1';
      const a0 = anchorFor(input, rule);
      const box = nearbyBox(input, a0);
      if (rule.skipIfNearby !== false && box && NEARBY_LIMIT_RE.test(box.textContent || '')) return; // 旁邊已有上限說明
      const a = anchorFor(input, rule);
      const note = document.createElement('small');
      note.className = 'upload-size-note';
      note.textContent = rule.note;
      if (a.inside) a.el.appendChild(note);
      else a.el.insertAdjacentElement('afterend', note);
    });
  }

  function showErr(input, text) {
    const a = anchorFor(input, ruleFor(input) || {});
    const host = a.inside ? a.el : a.el.parentElement;
    let err = host && host.querySelector(':scope > .upload-size-err');
    if (!text) { if (err) err.remove(); return; }
    if (!err) {
      err = document.createElement('small');
      err.className = 'upload-size-err';
      err.setAttribute('role', 'alert');
      const note = host && host.querySelector(':scope > .upload-size-note');
      if (note) note.insertAdjacentElement('afterend', err);
      else if (a.inside) a.el.appendChild(err);
      else a.el.insertAdjacentElement('afterend', err);
    }
    err.textContent = text;
  }

  function fmtMB(bytes) { return (bytes / MB).toFixed(1).replace(/\.0$/, '') + 'MB'; }

  document.addEventListener('change', (e) => {
    const input = e.target;
    if (!input || input.tagName !== 'INPUT' || input.type !== 'file') return;
    const rule = ruleFor(input);
    if (!rule || !rule.enforceMB) return;
    const files = Array.from(input.files || []);
    if (!files.length) return;
    const limit = rule.enforceMB * MB;
    const big = files.filter((f) => f.size > limit);
    if (!big.length) { showErr(input, ''); return; }
    const keep = files.filter((f) => f.size <= limit);
    let replaced = false;
    try {
      const dt = new DataTransfer();
      keep.forEach((f) => dt.items.add(f));
      input.files = dt.files;
      replaced = true;
    } catch (err) { replaced = false; }
    if (!replaced) {
      input.value = '';
      e.stopImmediatePropagation();
    }
    const names = big.map((f) => '「' + (f.name || '檔案') + '」' + fmtMB(f.size)).join('、');
    showErr(input, names + ' 超過每個檔案上限 ' + rule.enforceMB + 'MB，已略過，請壓縮或換較小的檔案。');
  }, true);

  let timer = 0;
  function schedule() { clearTimeout(timer); timer = setTimeout(scan, 60); }
  function start() {
    scan();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
