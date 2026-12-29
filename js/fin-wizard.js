/**
 * 財會專區・金流回報表單：分步精靈（只換畫面呈現；分類卡總覽為精簡矮卡，不改欄位、檢核、送出格式與 RPC）
 * 點分類卡進去後，一次只顯示目前這一步：
 *   1 基本資料 → 2 要辦的項目（卡片點選）→ 3… 依項目出現的欄位／附件（每個區塊一步）→ 最後 備註與確認送出
 * 每步按「下一步」只檢查該步看得到的必填欄位；最終送出仍走 fin-report.js 原本的檢核。
 */
(function () {
  'use strict';

  const ITEM_RADIOS = ['fin-pkg-item', 'fin-pay-item', 'fin-collect-item', 'fin-gen-item', 'fin-biz-item'];
  const BASIC_EXTRA_RADIOS = ['fin-venue']; // 商辦部：館別放在基本資料
  const SKIP_REQ_IDS = { 'fin-lease-pick': true }; // 選租期是輔助帶入，不擋下一步（原本送出也不檢查）

  const st = { issue: '', idx: 0, steps: [], applying: false, bound: false, obs: null, raf: 0 };

  function $(id) { return document.getElementById(id); }
  function page() { return $('page-finance'); }
  function openCard() { return document.querySelector('#page-finance .fin-issue-card.is-open'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function cleanText(t) { return String(t || '').replace(/\s+/g, ' ').replace(/[＊*]/g, '').trim(); }
  function isShown(el) {
    if (!el || el.hidden) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  }
  function hasRadio(el, names) {
    return names.some((n) => el.querySelector('input[name="' + n + '"]'));
  }
  const TITLE_BY_RULE = {
    'pkg-contract': '上傳契約書與檢核表',
    'pkg-intake': '押金、檢附資料與應收',
    'gen-intake': '一般宅項目與附件',
    'pay-tx-date': '交易資料'
  };
  function titleOf(el, fallback) {
    const rule = el.getAttribute && el.getAttribute('data-fin-when');
    if (rule && TITLE_BY_RULE[rule]) return TITLE_BY_RULE[rule];
    const h = el.querySelector('.hr-panel-title, .fin-lease-caption, .hr-label, label');
    const t = h ? cleanText(h.textContent) : '';
    return t ? t.slice(0, 18) : fallback;
  }

  /** 依目前打開的卡片，把內容切成步驟（只看目前顯示中的區塊） */
  function buildSteps(body) {
    const steps = [];
    const shared = $('fin-shared-block');
    const footer = $('fin-footer-block');
    const basic = { key: 'basic', title: '基本資料', els: [] };
    const items = { key: 'items', title: '要辦的項目', els: [] };
    const rest = [];
    if (shared && shared.parentNode === body) basic.els.push(shared);
    Array.from(body.children).forEach((ch) => {
      if (ch === shared || ch === footer || ch.classList.contains('fin-wiz-ui')) return;
      if (ch.matches('h3.hr-panel-title')) return;
      if (!isShown(ch)) return;
      if (hasRadio(ch, BASIC_EXTRA_RADIOS)) { basic.els.push(ch); return; }
      if (hasRadio(ch, ITEM_RADIOS) && ch.classList.contains('hr-field')) { items.els.push(ch); return; }
      rest.push(ch);
    });
    if (basic.els.length) steps.push(basic);
    if (items.els.length) steps.push(items);
    // 其餘：連續的散欄位合成一步，每個 hr-panel 自成一步
    let loose = null;
    rest.forEach((ch) => {
      if (ch.classList.contains('hr-panel')) {
        loose = null;
        steps.push({ key: 'p' + steps.length, title: titleOf(ch, '填寫資料'), els: [ch] });
      } else {
        if (!loose) {
          loose = { key: 'f' + steps.length, title: (ch.getAttribute('data-fin-when') && TITLE_BY_RULE[ch.getAttribute('data-fin-when')]) || '填寫內容', els: [] };
          steps.push(loose);
        }
        loose.els.push(ch);
      }
    });
    if (footer && footer.parentNode === body) steps.push({ key: 'final', title: '備註與送出', els: [footer], final: true });
    return steps;
  }

  function ensureUi(card, body) {
    let top = body.querySelector(':scope > .fin-wiz-top');
    if (!top) {
      top = document.createElement('div');
      top.className = 'fin-wiz-ui fin-wiz-top';
      top.innerHTML =
        '<div class="fin-wiz-toprow"><button type="button" class="fin-wiz-back-cat">← 換類別</button>' +
        '<span class="fin-wiz-count" aria-live="polite"></span></div>' +
        '<p class="fin-wiz-tip">點上方步驟卡可回到已完成的步驟（步驟卡位置固定，下面只顯示目前這一步）</p>' +
        '<ol class="fin-wiz-progress" aria-label="填寫進度"></ol>' +
        '<h3 class="fin-wiz-title"></h3>';
      body.insertBefore(top, body.firstChild);
    } else if (body.firstChild !== top) {
      body.insertBefore(top, body.firstChild);
    }
    let summary = body.querySelector(':scope > .fin-wiz-summary');
    if (!summary) {
      summary = document.createElement('div');
      summary.className = 'fin-wiz-ui fin-wiz-summary';
    }
    let nav = body.querySelector(':scope > .fin-wiz-nav');
    if (!nav) {
      nav = document.createElement('div');
      nav.className = 'fin-wiz-ui fin-wiz-nav';
      nav.innerHTML =
        '<p class="fin-wiz-msg" role="alert" aria-live="assertive"></p>' +
        '<p class="fin-draft-status" aria-live="polite"></p>' +
        '<div class="fin-wiz-btns"><button type="button" class="btn tone-slate-soft fin-wiz-prev">← 上一步</button>' +
        '<button type="button" class="btn tone-slate-mid fin-wiz-draft">暫存</button>' +
        '<button type="button" class="btn tone-teal fin-wiz-next">下一步 →</button>' +
        '<button type="button" class="btn tone-teal fin-wiz-submit" hidden>確認送出</button></div>';
    }
    if (!nav.querySelector('.fin-wiz-draft')) {
      const btns = nav.querySelector('.fin-wiz-btns');
      if (btns) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn tone-slate-mid fin-wiz-draft';
        b.textContent = '暫存';
        const nextBtn = btns.querySelector('.fin-wiz-next');
        btns.insertBefore(b, nextBtn || btns.firstChild);
      }
    }
    if (!nav.querySelector('.fin-draft-status')) {
      const p = document.createElement('p');
      p.className = 'fin-draft-status';
      p.setAttribute('aria-live', 'polite');
      const btns = nav.querySelector('.fin-wiz-btns');
      nav.insertBefore(p, btns || null);
    }
    const footer = $('fin-footer-block');
    // 摘要放在備註區前面；導覽列放最後
    if (footer && footer.parentNode === body) {
      if (summary.nextSibling !== footer) body.insertBefore(summary, footer);
    } else if (summary.parentNode !== body) body.appendChild(summary);
    if (body.lastChild !== nav) body.appendChild(nav);
    return { top, summary, nav };
  }

  function removeUi() {
    document.querySelectorAll('#page-finance .fin-wiz-ui').forEach((el) => el.remove());
    document.querySelectorAll('#page-finance [data-fin-wiz-off]').forEach((el) => el.removeAttribute('data-fin-wiz-off'));
    const stack = document.querySelector('#page-finance .fin-issue-stack');
    if (stack) stack.classList.remove('fin-wiz-active');
  }

  function valueText(el) {
    if (el.tagName === 'SELECT') {
      const o = el.options[el.selectedIndex];
      return o && el.value ? cleanText(o.textContent) : '';
    }
    return String(el.value || '').trim();
  }

  function fieldLabel(ctrl) {
    if (ctrl.id) {
      const lab = document.querySelector('#page-finance label[for="' + CSS.escape(ctrl.id) + '"]');
      if (lab) return cleanText(lab.textContent);
    }
    const f = ctrl.closest('.hr-field');
    const l = f && f.querySelector('.hr-label, label');
    return l ? cleanText(l.textContent) : '';
  }

  /** 檢查某一步看得到的必填欄位；回傳第一個缺的 {msg, el} */
  function checkStep(step) {
    for (const root of step.els) {
      // 1) label.hr-req[for] → 對應的輸入框
      const labs = root.querySelectorAll('label.hr-req[for]');
      for (const lab of labs) {
        if (!isShown(lab) || !lab.offsetParent) continue;
        const id = lab.getAttribute('for');
        if (SKIP_REQ_IDS[id]) continue;
        const ctrl = $(id);
        if (!ctrl || ctrl.disabled) continue;
        const wrap = ctrl.closest('.hr-field') || ctrl.parentNode;
        if (wrap && !wrap.offsetParent) continue;
        if (ctrl.type === 'file') {
          const list = wrap && wrap.querySelector('.hr-file-list');
          const n = list ? list.querySelectorAll('li').length : (ctrl.files ? ctrl.files.length : 0);
          if (!n) return { msg: '請上傳「' + cleanText(lab.textContent) + '」', el: ctrl };
        } else if (ctrl.type === 'radio' || ctrl.type === 'checkbox') {
          // 罕見：label for 指到單一選項，交給下面群組檢查
        } else if (!valueText(ctrl)) {
          return { msg: '請填寫「' + cleanText(lab.textContent) + '」', el: ctrl };
        }
      }
      // 2) span.hr-label.hr-req → 同欄位裡的單選／複選要至少選一個
      const spans = root.querySelectorAll('.hr-label.hr-req');
      for (const sp of spans) {
        const f = sp.closest('.hr-field');
        if (!f || !f.offsetParent) continue;
        const opts = Array.from(f.querySelectorAll('input[type="radio"], input[type="checkbox"]')).filter((x) => x.offsetParent || x.closest('label')?.offsetParent);
        if (!opts.length) continue;
        if (!opts.some((x) => x.checked)) return { msg: '請選擇「' + cleanText(sp.textContent) + '」', el: opts[0] };
      }
    }
    return null;
  }

  function summaryHtml() {
    const card = openCard();
    if (!card) return '';
    const name = cleanText(card.querySelector('.fin-issue-name')?.textContent);
    const rows = [];
    const seenRadio = {};
    st.steps.forEach((step) => {
      if (step.final) return;
      step.els.forEach((root) => {
        root.querySelectorAll('input, select, textarea').forEach((c) => {
          const wrap = c.closest('.hr-field') || c.parentNode;
          if (!wrap || !isShownDeep(wrap, root)) return;
          if (c.type === 'radio') {
            if (seenRadio[c.name] || !c.checked) return;
            seenRadio[c.name] = true;
            const f = c.closest('.hr-field');
            const l = f && f.querySelector('.hr-label');
            rows.push([l ? cleanText(l.textContent) : c.name, cleanText(c.closest('label')?.textContent || c.value)]);
          } else if (c.type === 'checkbox') {
            if (!c.checked) return;
            rows.push([fieldLabel(c) || '勾選', cleanText(c.closest('label')?.textContent || c.value)]);
          } else if (c.type === 'file') {
            const list = wrap.querySelector('.hr-file-list');
            const n = list ? list.querySelectorAll('li').length : 0;
            if (n) rows.push([fieldLabel(c), n + ' 個檔案']);
          } else if (c.type !== 'button' && c.type !== 'hidden') {
            const v = valueText(c);
            if (v) rows.push([fieldLabel(c), v]);
          }
        });
      });
    });
    return '<h4 class="fin-wiz-sum-title">送出前確認（' + esc(name) + '）</h4>' +
      (rows.length
        ? '<dl class="fin-wiz-sum">' + rows.map((r) => '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>').join('') + '</dl>'
        : '<p class="hr-hint">尚未填寫任何欄位。</p>') +
      '<p class="hr-hint">要修改請按「上一步」。按「送出」後仍會跑原本的檢核表與公司資料比對。</p>';
  }
  /** 在不受精靈隱藏影響下判斷是否顯示（祖先到 root 為止） */
  function isShownDeep(el, root) {
    let n = el;
    while (n && n !== root.parentNode) {
      if (n.nodeType === 1) {
        if (n.hidden) return false;
        if (!n.hasAttribute('data-fin-wiz-off') && getComputedStyle(n).display === 'none') return false;
      }
      n = n.parentNode;
    }
    return true;
  }

  /** 步驟卡內容：階段標題、圖示、三個要點、「重點」框 */
  function stepMeta(step) {
    const labels = [];
    let reqN = 0;
    step.els.forEach((root) => {
      root.querySelectorAll('label, .hr-label, .hr-panel-title, .fin-lease-caption').forEach((l) => {
        if (l.closest('.fin-wiz-ui') || !isShownDeep(l, root)) return;
        const t = cleanText(l.textContent);
        if (!t || t.length > 24 || /^選租期/.test(t) || labels.indexOf(t) >= 0) return;
        if (l.closest('.hr-radio, .hr-check, .hr-radios label') && !l.classList.contains('hr-label')) return;
        labels.push(t);
      });
      reqN += Array.from(root.querySelectorAll('label.hr-req, .hr-label.hr-req')).filter((l) => isShownDeep(l, root)).length;
    });
    const cut = (t) => (t.length > 13 ? t.slice(0, 12) + '…' : t);
    const pick = (fallback) => {
      const out = labels.slice(0, 3).map(cut);
      fallback.forEach((f) => { if (out.length < 3 && out.indexOf(f) < 0) out.push(f); });
      return out.slice(0, 3);
    };
    if (step.key === 'basic') {
      return { stage: '先填基本資料', icon: '🏠', points: pick(['地址與公司資料', '房東、房客', '日期與金額']),
        key1: reqN ? '必填 ' + reqN + ' 項' : '這一步沒有必填', key2: '填完才能進下一步' };
    }
    if (step.key === 'items') {
      return { stage: '選擇要辦的項目', icon: '🗂️', points: ['用卡片點選項目', '選了才會出現欄位', '選錯可回來改'],
        key1: '先選好項目', key2: '後面欄位依項目出現' };
    }
    if (step.final) {
      return { stage: '確認並送出', icon: '✅', points: ['核對填寫摘要', '備註（選填）', '按確認送出'],
        key1: '送出才會建立回報', key2: '要改就點前面的卡' };
    }
    const upload = /上傳|附件|檢核表|契約/.test(step.title + labels.join(''));
    return { stage: upload ? '上傳附件' : '填寫項目欄位', icon: upload ? '📎' : '🧾', points: pick(['依項目填寫', '附件備妥再上傳', '填完按下一步']),
      key1: reqN ? '必填 ' + reqN + ' 項' : '此步全部選填', key2: upload ? '附件要先備妥' : '填完按下一步' };
  }

  function cardsHtml() {
    return st.steps.map((s, i) => {
      const m = stepMeta(s);
      const cls = i < st.idx ? 'is-done' : i === st.idx ? 'is-cur' : 'is-todo';
      const foot = i < st.idx ? '✓ 已完成・點擊回到此步' : i === st.idx ? '▶ 目前這一步' : '尚未到';
      return '<li class="' + cls + '"' + (i === st.idx ? ' aria-current="step"' : '') + '>' +
        '<button type="button" class="fin-wiz-card" data-fin-wiz-go="' + i + '"' + (i > st.idx ? ' disabled' : '') + '>' +
        '<span class="fin-wiz-dot">' + (i < st.idx ? '✓' : i + 1) + '</span>' +
        '<span class="fin-wiz-stage">' + esc(m.stage) + '</span>' +
        '<span class="fin-wiz-step-name">' + esc(s.title) + '</span>' +
        '<span class="fin-wiz-icon" aria-hidden="true">' + m.icon + '</span>' +
        '<ul class="fin-wiz-points">' + m.points.map((p) => '<li>' + esc(p) + '</li>').join('') + '</ul>' +
        '<span class="fin-wiz-key"><em>重點</em><b>' + esc(m.key1) + '</b><b>' + esc(m.key2) + '</b></span>' +
        '<span class="fin-wiz-foot">' + foot + '</span></button></li>';
    }).join('');
  }

  function render() {
    const pg = page();
    if (!pg) return;
    const card = openCard();
    const body = card && card.querySelector('.fin-issue-body');
    st.applying = true;
    try {
      if (!card || !body) {
        st.issue = '';
        st.idx = 0;
        removeUi();
        return;
      }
      const issue = card.getAttribute('data-fin-card') || '';
      if (issue !== st.issue) { st.issue = issue; st.idx = 0; setMsg(''); }
      document.querySelectorAll('#page-finance .fin-issue-card:not(.is-open) .fin-wiz-ui').forEach((el) => el.remove());
      const stack = card.closest('.fin-issue-stack');
      if (stack) stack.classList.add('fin-wiz-active');
      // 先全部露出，才能正確判斷哪些區塊目前該出現
      body.querySelectorAll('[data-fin-wiz-off]').forEach((el) => el.removeAttribute('data-fin-wiz-off'));
      const ui = ensureUi(card, body);
      st.steps = buildSteps(body);
      if (st.idx >= st.steps.length) st.idx = Math.max(0, st.steps.length - 1);
      const cur = st.steps[st.idx];
      const keep = new Set(cur ? cur.els : []);
      Array.from(body.children).forEach((ch) => {
        if (ch.classList.contains('fin-wiz-ui')) return;
        if (!keep.has(ch)) ch.setAttribute('data-fin-wiz-off', '');
      });
      // 進度
      ui.top.querySelector('.fin-wiz-count').textContent = '第 ' + (st.idx + 1) + ' / ' + st.steps.length + ' 步';
      const prog = ui.top.querySelector('.fin-wiz-progress');
      const oldLeft = prog.scrollLeft;
      const idxChanged = prog.getAttribute('data-idx') !== String(st.idx) || prog.getAttribute('data-n') !== String(st.steps.length);
      prog.innerHTML = cardsHtml();
      prog.setAttribute('data-idx', String(st.idx));
      prog.setAttribute('data-n', String(st.steps.length));
      prog.scrollLeft = oldLeft;
      if (idxChanged) {
        // 手機：把目前這張卡捲到可視範圍中間（只動橫向，不動頁面）
        const curLi = prog.children[st.idx];
        if (curLi && prog.scrollWidth > prog.clientWidth) prog.scrollLeft = Math.max(0, curLi.offsetLeft - (prog.clientWidth - curLi.offsetWidth) / 2);
      }
      ui.top.querySelector('.fin-wiz-title').textContent = (st.idx + 1) + '. ' + (cur ? cur.title : '');
      const isFinal = !!(cur && cur.final);
      ui.summary.hidden = !isFinal;
      if (isFinal) ui.summary.innerHTML = summaryHtml();
      const prev = ui.nav.querySelector('.fin-wiz-prev');
      const next = ui.nav.querySelector('.fin-wiz-next');
      prev.hidden = st.idx === 0;
      next.hidden = isFinal;
      const sub = ui.nav.querySelector('.fin-wiz-submit');
      const realSub = $('fin-submit');
      if (sub) {
        sub.hidden = !isFinal;
        sub.disabled = !!(realSub && realSub.disabled);
        // 12/20 明細內就地新增類別：fin-report.js 在真正的送出鈕標 data-wiz-label（「送出新增類別」）
        sub.textContent = realSub && /核對|送出中|上傳/.test(realSub.textContent)
          ? cleanText(realSub.textContent)
          : ((realSub && realSub.getAttribute('data-wiz-label')) || '確認送出');
      }
      ui.nav.classList.toggle('is-final', isFinal);
      if (st.steps[st.idx] && st.steps[st.idx].key === 'items') {
        const anyChecked = cur.els.some((el) => el.querySelector('input[type="radio"]:checked'));
        next.textContent = anyChecked ? '下一步 →' : '選好項目後按下一步 →';
      } else next.textContent = '下一步 →';
      if (window.FinReport && typeof window.FinReport.syncReceivable === 'function') {
        window.FinReport.syncReceivable();
      }
    } finally {
      if (st.obs) st.obs.takeRecords();
      st.applying = false;
    }
  }

  function setMsg(t) {
    document.querySelectorAll('#page-finance .fin-wiz-msg').forEach((el) => { el.textContent = t || ''; });
  }

  /**
   * 只在「上一步／下一步／點步驟卡」切換步驟時呼叫；開啟類別卡片、「← 換類別」都不會呼叫（12/20 am4 不動向下展開）。
   * 也只在步驟標題已捲出畫面上方時才拉回，標題還看得到就完全不動頁面。
   */
  function scrollTop() {
    const card = openCard();
    const head = card && card.querySelector('.fin-wiz-top');
    if (!head) return;
    const r = head.getBoundingClientRect();
    if (r.top < 0) {
      try { head.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) { head.scrollIntoView(); }
    }
  }

  function go(i) {
    st.idx = Math.max(0, Math.min(i, st.steps.length - 1));
    setMsg('');
    render();
    scrollTop();
  }

  function next() {
    render();
    const cur = st.steps[st.idx];
    if (!cur) return;
    const miss = checkStep(cur);
    if (miss) {
      setMsg(miss.msg);
      try { miss.el.focus({ preventScroll: false }); } catch (_) {}
      return;
    }
    const FR = window.FinReport;
    const checkEl = $('fin-inline-check');
    const onThisStep = !!(checkEl && cur.els && cur.els.some((el) => el === checkEl || (el && el.contains && el.contains(checkEl))));
    if (onThisStep && FR && FR.isInlineCheckVisible && FR.isInlineCheckVisible()) {
      const msg = (FR.assertInlineCheckNext && FR.assertInlineCheckNext()) || (FR.assertInlineCheck && FR.assertInlineCheck()) || '';
      if (msg) {
        setMsg(msg);
        const box = $('fin-inline-check-msg');
        if (box) { box.textContent = msg; box.classList.remove('is-ok'); }
        try { checkEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) {}
        return;
      }
    }
    go(st.idx + 1);
  }

  /** 原本送出檢核失敗時，跳回出問題的那一步 */
  function afterSubmit() {
    const msgEl = $('fin-form-msg');
    const msg = cleanText(msgEl && msgEl.textContent);
    if (!msg || !/err|error/.test(msgEl.className + ' ' + (msgEl.dataset.kind || '')) && !/^請|不可|不符|失敗/.test(msg)) return;
    render();
    if (/入應收/.test(msg)) {
      for (let i = 0; i < st.steps.length; i++) {
        const s = st.steps[i];
        if (s.final) continue;
        const hit = s.els.some((root) => Array.from(root.querySelectorAll('label, .hr-label, .hr-panel-title'))
          .some((l) => /入應收/.test(cleanText(l.textContent))));
        if (hit) { go(i); setMsg(msg); return; }
      }
    }
    const key = msg.replace(/^請(填寫?|選擇?|上傳|先)?/, '').replace(/（.*?）|\(.*?\)/g, '').trim();
    if (!key) return;
    for (let i = 0; i < st.steps.length; i++) {
      const s = st.steps[i];
      if (s.final) continue;
      const hit = s.els.some((root) => Array.from(root.querySelectorAll('label, .hr-label, .hr-panel-title, .fin-lease-caption'))
        .some((l) => { const t = cleanText(l.textContent); return t && (t.indexOf(key) >= 0 || key.indexOf(t) >= 0); }));
      if (hit) { go(i); setMsg(msg); return; }
    }
    setMsg(msg);
  }

  function schedule() {
    if (st.raf) return;
    st.raf = requestAnimationFrame(() => { st.raf = 0; render(); });
  }

  function enhanceCatKeys() {
    document.querySelectorAll('#page-finance .fin-issue-head').forEach((head) => {
      head.setAttribute('tabindex', '0');
      const input = head.querySelector('input[name="fin-issue"]');
      if (input) input.setAttribute('tabindex', '-1');
    });
  }

  function bind() {
    const pg = page();
    if (!pg || st.bound) return;
    st.bound = true;
    enhanceCatKeys();
    pg.addEventListener('keydown', (e) => {
      const head = e.target && e.target.closest && e.target.closest('.fin-issue-head');
      if (!head || !pg.contains(head)) return;
      if (e.target !== head && e.target.name !== 'fin-issue') return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        head.click();
      }
    });
    pg.addEventListener('click', (e) => {
      const t = e.target;
      if (t.closest('.fin-wiz-draft')) {
        e.preventDefault();
        const FR = window.FinReport;
        if (FR && typeof FR.saveDraft === 'function') void FR.saveDraft();
        return;
      }
      if (t.closest('.fin-wiz-next')) { e.preventDefault(); next(); return; }
      if (t.closest('.fin-wiz-submit')) {
        e.preventDefault();
        const real = $('fin-submit');
        if (real && !real.disabled) real.click();
        setTimeout(schedule, 50);
        return;
      }
      if (t.closest('.fin-wiz-prev')) { e.preventDefault(); go(st.idx - 1); return; }
      const g = t.closest('[data-fin-wiz-go]');
      if (g) { e.preventDefault(); const i = Number(g.getAttribute('data-fin-wiz-go')); if (i <= st.idx) go(i); return; }
      if (t.closest('.fin-wiz-back-cat')) {
        e.preventDefault();
        const head = openCard()?.querySelector('.fin-issue-head');
        if (head) head.click();
        return;
      }
      schedule();
    });
    pg.addEventListener('change', schedule);
    pg.addEventListener('input', (e) => { if (e.target && e.target.type !== 'text' && e.target.tagName !== 'TEXTAREA') schedule(); });
    // Enter 鍵：還沒到最後一步時當作「下一步」，不要直接送出
    $('fin-form')?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'TEXTAREA' || tag === 'BUTTON') return;
      const cur = st.steps[st.idx];
      if (openCard() && cur && !cur.final) { e.preventDefault(); next(); }
    }, true);
    $('fin-form')?.addEventListener('submit', (e) => {
      const cur = st.steps[st.idx];
      if (openCard() && cur && !cur.final) { e.preventDefault(); e.stopImmediatePropagation(); next(); return; }
      setTimeout(afterSubmit, 0);
    }, true);
    const form = $('fin-form');
    if (form && 'MutationObserver' in window) {
      st.obs = new MutationObserver(() => { if (!st.applying) schedule(); });
      st.obs.observe(form, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'disabled'] });
    }
  }

  function init() {
    bind();
    enhanceCatKeys();
    render();
  }

  window.FinWizard = { init, render, go: (i) => go(i), next, _state: st };

  // 跟在 FinReport.onShow 後面掛上（不改 fin-report.js）
  function hook() {
    const fr = window.FinReport;
    if (!fr || fr._wizHooked) return !!fr;
    const orig = fr.onShow;
    fr.onShow = function () {
      const r = orig.apply(this, arguments);
      /* T-256：財會唯讀使用者（客服部／陳品蓁）不初始化填單精靈 */
      try { if (fr.isCsReadonly && fr.isCsReadonly()) return r; } catch (_) { /* ignore */ }
      try { init(); } catch (err) { console.error('[fin-wizard]', err); }
      return r;
    };
    fr._wizHooked = true;
    return true;
  }
  if (!hook()) document.addEventListener('DOMContentLoaded', hook);
})();
