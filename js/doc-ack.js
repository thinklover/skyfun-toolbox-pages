/**
 * T-163 管理辦法「閱畢知悉」（行政專區人力名冊上方的 PDF 卡片下、業務主管專區管理辦法卡片下，兩邊共用同一份狀態）
 * - 寫入沿用既有 toolbox_notice_ack_set（只記登入者本人、不重複），自己的狀態用 toolbox_notice_ack_mine
 * - 誰已閱／誰還沒閱：toolbox_doc_ack_status（supabase/pending-doc-ack-20261217，尚未套用時顯示「名單待資料庫更新」）
 * - 畫在所有 [data-doc-ack="<文件代碼>"] 容器；任一邊按下後兩邊一起重畫
 * - 2026-12-17 T-163（為倢：閱畢知悉要強制看完才可以勾選）：不能直接按；要在站內閱讀視窗看 11 頁圖檔
 *   （docs/admin/secretary-policy-1151012-pages/page-01.webp～page-11.webp，受登入保護），
 *   11 頁圖片都載入完成、且捲到第 11 頁最底端後，才解鎖「我已完整閱讀並知悉」勾選，勾選後才能送出。
 *   不用 PDF iframe（無法偵測捲動），也不依賴外部 CDN。
 * - 2026-12-18 T-163（為倢：閱畢知悉只要處經理跟區協理）：應閱名單只算 AUDIENCE_TITLES（營業處經理、處經理、營業區協理、區協理）。
 *   應閱者維持強制看完才可勾選、未閱顯示「⚠️ 待確認」；其他看得到這區塊的人（行政、總經理室等）可閱讀與看名單，但不需勾選、不顯示待確認。
 *   資料庫 v2（supabase/pending-doc-ack-20261217）套用前，前端先依名單裡的職稱自行篩選，所以分母一樣只算處經理與區協理。
 * - 2026-12-18 01:1x（為倢：「陳美睿 蘇崇瑋 許子瑋 張孟提 邱奕澤 林呈錡都拿掉」）：儲備處經理納入應閱；
 *   排除 EXCLUDE_NAMES 6 人（資料庫寫法：許子緯、張孟緹），與 SQL 的排除名單完全一致。被排除者比照非應閱者（可讀、可看名單、不需勾選）。
 */
(function () {
    'use strict';

    var DOC_ID = 'secretary-policy-1151012';
    var PAGES = 11;
    var PAGE_W = 1100, PAGE_H = 1424;
    var PAGE_BASE = './docs/admin/secretary-policy-1151012-pages/page-';
    var PAGE_VER = '?v=20261217-11p';
    var PDF_HREF = './docs/admin/%E7%A7%98%E6%9B%B8%E5%8F%8A%E5%B0%88%E6%A1%88%E4%BB%BB%E5%8B%99%E7%AE%A1%E7%90%86%E8%BE%A6%E6%B3%95_1151012%E7%89%88.pdf?v=20261217-11p';
    var AUDIENCE_TITLES = ['營業處經理', '處經理', '儲備處經理', '營業區協理', '區協理'];
    /* 為倢指定不列入應閱（與 supabase/pending-doc-ack-20261217/apply.sql 相同） */
    var EXCLUDE_NAMES = ['陳美睿', '蘇崇瑋', '許子緯', '張孟緹', '邱奕澤', '林呈錡'];
    /* 2026-12-18 為倢：趙韋竣（職稱空白）、陳佩嬋、陳志誠 比照營業處經理，列入應閱 */
    var MANAGER_EQUIV_NAMES = ['趙韋竣', '陳佩嬋', '陳志誠'];
    var END_SLACK = 6; /* px：捲到底的容許誤差 */
    var modal = { open: false, el: null, loaded: [], failed: [], retried: false, page: 1, unlocked: false, checked: false, msg: '' };
    var state = { loading: false, loaded: false, mineAt: '', status: null, statusMissing: false, statusError: '', error: '', busy: false };

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function auth() { return window.skyfunAuth; }
    function token() { try { return (auth() && auth().getToken && auth().getToken()) || ''; } catch (e) { return ''; } }
    /* YYYY/MM/DD HH:mm（台北時間） */
    function when(iso) {
        var d = new Date(iso);
        if (!iso || isNaN(d.getTime())) return '';
        var t = new Date(d.getTime() + 8 * 3600 * 1000);
        var p = function (n) { return String(n).padStart(2, '0'); };
        return t.getUTCFullYear() + '/' + p(t.getUTCMonth() + 1) + '/' + p(t.getUTCDate()) + ' ' + p(t.getUTCHours()) + ':' + p(t.getUTCMinutes());
    }
    function isAudienceTitle(t) { return AUDIENCE_TITLES.indexOf(String(t == null ? '' : t).trim()) >= 0; }
    function isExcludedName(n) { return EXCLUDE_NAMES.indexOf(String(n == null ? '' : n).trim()) >= 0; }
    /* 2026-12-18 為倢：比照營業處經理的個人名單（與 js/toolbox-auth.js MANAGER_EQUIV_NAMES、
     * supabase/pending-fin-manager-scope-20261218 相同）；工讀生不算 */
    function isEquivName(n) { return MANAGER_EQUIV_NAMES.indexOf(String(n == null ? '' : n).trim()) >= 0; }
    function isAudience(name, title) {
        if (isExcludedName(name)) return false;
        if (String(title == null ? '' : title).trim() === '工讀生') return false;
        return isAudienceTitle(title) || isEquivName(name);
    }
    function sessionUser() {
        try { return (auth() && auth().getUser && auth().getUser()) || {}; } catch (e) { return {}; }
    }
    function sessionTitle() { var u = sessionUser(); return String(u.jobTitle || u.job_title || '').trim(); }
    /** 名單裡的應閱者（處經理、區協理、比照名單）；名單沒帶職稱的資料（理論上不會）照舊算入 */
    function audienceUsers(status) {
        var users = (status && Array.isArray(status.users)) ? status.users : [];
        return users.filter(function (u) { return u && !isExcludedName(u.name) && (u.title == null || isAudience(u.name, u.title)); });
    }
    /** 登入者是否需要閱畢知悉：資料庫 v2 回 mustAck 為準；否則看自己在不在篩選後的名單；名單讀不到時用登入資料的職稱。
     *  比照名單（趙韋竣等）在舊版 SQL 名單裡可能不存在（職稱空白），所以用登入資料再補判一次。 */
    function mustAck() {
        var st = state.status;
        if (st && typeof st.mustAck === 'boolean') return st.mustAck;
        var su = sessionUser();
        var selfEquiv = isEquivName(su.name) && isAudience(su.name, sessionTitle());
        if (st && st.me) return selfEquiv || audienceUsers(st).some(function (u) { return u.id === st.me; });
        return isAudience(su.name, sessionTitle());
    }
    function isMissingFn(e, r) {
        var code = (e && e.code) || '';
        var msg = String((e && e.message) || (r && r.error) || '');
        return code === 'PGRST202' || code === '42883' || /could not find the function|does not exist/i.test(msg);
    }

    /** 應閱名單 × 閱畢紀錄 → { total, read:[{name,team,at}], unread:[{name,team}] }；只算應閱名單內的人 */
    function summarize(status) {
        var users = audienceUsers(status);
        var acks = (status && Array.isArray(status.acks)) ? status.acks : [];
        var at = {};
        acks.forEach(function (k) { if (k && k.userId && !at[k.userId]) at[k.userId] = k.at; });
        var read = [], unread = [];
        users.forEach(function (u) {
            if (!u || !u.id) return;
            if (at[u.id]) read.push({ name: u.name, team: u.team, at: at[u.id] });
            else unread.push({ name: u.name, team: u.team });
        });
        read.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
        return { total: users.length, read: read, unread: unread };
    }

    async function loadStatus() {
        var a = auth();
        try {
            var r = await a.rpc('toolbox_doc_ack_status', { p_token: token(), p_doc_id: DOC_ID });
            if (r && r.ok) { state.status = r; state.statusMissing = false; state.statusError = ''; }
            else { state.status = null; state.statusError = (r && r.error) || '讀取失敗'; }
        } catch (e) {
            state.status = null;
            if (isMissingFn(e)) { state.statusMissing = true; state.statusError = ''; }
            else state.statusError = (e && e.message) || '讀取失敗';
        }
    }

    async function load() {
        var a = auth();
        if (state.loading || !a || typeof a.rpc !== 'function' || !token()) { paint(); return; }
        state.loading = true;
        paint();
        try {
            var mine = null;
            try { mine = await a.rpc('toolbox_notice_ack_mine', { p_token: token() }); } catch (e) { mine = null; }
            if (mine && mine.ok) {
                var hit = (mine.acks || []).filter(function (k) { return k && k.id === DOC_ID; })[0];
                state.mineAt = hit ? hit.at : '';
                state.error = '';
            } else state.error = (mine && mine.error) || '讀取閱畢紀錄失敗';
            await loadStatus();
            state.loaded = true;
        } finally {
            state.loading = false;
            paint();
        }
    }

    async function ack() {
        var a = auth();
        /* 只有閱讀視窗內已捲到底解鎖、且勾選「我已完整閱讀並知悉」才能寫入 */
        if (!modal.open || !modal.unlocked || !modal.checked) return;
        if (!mustAck()) return; /* 不在應閱名單（非處經理／區協理）不需要也不寫入 */
        if (state.busy || state.mineAt || !a || !token()) return;
        state.busy = true;
        state.error = '';
        paint();
        try {
            var r = await a.rpc('toolbox_notice_ack_set', { p_token: token(), p_notice_id: DOC_ID });
            if (r && r.ok) {
                state.mineAt = r.at || new Date().toISOString();
                if (state.status) await loadStatus();
            } else state.error = '沒有記錄成功：' + ((r && r.error) || '未知錯誤');
        } catch (e) {
            state.error = '沒有記錄成功：' + ((e && e.message) || e);
        } finally {
            state.busy = false;
            paint();
            paintModal();
        }
    }

    /* ---------- 閱讀視窗 ---------- */
    function pad2(n) { return String(n).padStart(2, '0'); }
    function pageSrc(i) { return PAGE_BASE + pad2(i) + '.webp' + PAGE_VER; }
    function allLoaded() {
        for (var i = 1; i <= PAGES; i++) if (!modal.loaded[i]) return false;
        return true;
    }
    function scroller() { return modal.el && modal.el.querySelector('.dack-m-body'); }

    /** 判斷是否已捲到第 11 頁最底端：11 頁都載入（避免圖片還沒出來、高度不對就誤判），且內容確實比視窗高並已捲到底 */
    function evaluate() {
        var sc = scroller();
        if (!sc) return;
        var sh = sc.scrollHeight || 0, ch = sc.clientHeight || 0, st = sc.scrollTop || 0;
        if (sh > 0 && ch > 0) {
            var per = sh / PAGES;
            modal.page = Math.max(1, Math.min(PAGES, Math.ceil((st + ch * 0.5) / per)));
        }
        var atEnd = sh > 0 && ch > 0 && sh > ch && (st + ch >= sh - END_SLACK);
        if (!modal.unlocked && allLoaded() && atEnd) {
            var last = modal.el.querySelector('.dack-page[data-page="' + PAGES + '"] img');
            if (last && (last.naturalWidth || 0) > 0) {
                modal.unlocked = true;
                modal.page = PAGES;
            }
        }
        paintModal();
    }

    function modalHtml() {
        var figs = '';
        for (var i = 1; i <= PAGES; i++) {
            figs += '<figure class="dack-page" data-page="' + i + '" style="aspect-ratio:' + PAGE_W + ' / ' + PAGE_H + '">' +
                '<img alt="秘書及專案任務管理辦法 第 ' + i + ' 頁" data-page="' + i + '" width="' + PAGE_W + '" height="' + PAGE_H + '" decoding="async">' +
                '<figcaption>第 ' + i + ' / ' + PAGES + ' 頁</figcaption></figure>';
        }
        return '<div class="dack-m-box" role="dialog" aria-modal="true" aria-label="秘書及專案任務管理辦法">' +
            '<div class="dack-m-head"><div class="dack-m-title"><b>秘書及專案任務管理辦法</b><small>115/10/12 版 · 11 頁</small></div>' +
            '<span class="dack-m-progress" data-dack-progress></span>' +
            '<a class="dack-m-pdf" href="' + PDF_HREF + '" target="_blank" rel="noopener">另開完整 PDF</a>' +
            '<button type="button" class="dack-m-close" data-dack-act="close" aria-label="關閉">✕</button></div>' +
            '<div class="dack-m-body" tabindex="0">' + figs + '<div class="dack-m-end" data-dack-end>— 第 11 頁結束 —</div></div>' +
            '<div class="dack-m-foot" data-dack-foot></div></div>';
    }

    function footHtml() {
        if (state.mineAt) {
            return '<span class="dack-done">✅ 已於 ' + esc(when(state.mineAt)) + ' 閱畢知悉</span>' +
                '<button type="button" class="dack-btn dack-btn--ghost" data-dack-act="close">關閉</button>';
        }
        if (!mustAck()) {
            return '<span class="dack-m-hint">你不在本次應閱名單，可自由閱讀，不需勾選閱畢知悉</span>' +
                '<button type="button" class="dack-btn dack-btn--ghost" data-dack-act="close">關閉</button>';
        }
        var lock = !modal.unlocked;
        return '<label class="dack-m-chk' + (lock ? ' is-locked' : '') + '"><input type="checkbox" data-dack-chk' + (lock ? ' disabled' : '') +
            (modal.checked && !lock ? ' checked' : '') + '> 我已完整閱讀並知悉本管理辦法</label>' +
            '<button type="button" class="dack-btn" data-dack-act="submit"' + (lock || !modal.checked || state.busy ? ' disabled' : '') + '>' +
            (state.busy ? '送出中…' : '確認送出') + '</button>' +
            '<span class="dack-m-hint">' + esc(lock
                ? (allLoaded() ? '請捲動至第 11 頁最底端後解鎖' : '頁面載入中…載入完成並捲動至第 11 頁最底端後解鎖')
                : (modal.checked ? '可以送出了' : '已看完，請勾選後送出')) + '</span>' +
            (state.error ? '<span class="dack-err">' + esc(state.error) + '</span>' : '') +
            (modal.failed.some(Boolean) ? '<span class="dack-err">有頁面載入失敗，請關閉後重新開啟或重新登入</span>' : '');
    }

    function paintModal() {
        if (!modal.open || !modal.el) return;
        var pg = modal.el.querySelector('[data-dack-progress]');
        if (pg) pg.textContent = '目前看到第 ' + modal.page + ' / ' + PAGES + ' 頁' + (modal.unlocked ? ' · 已看完' : '');
        var foot = modal.el.querySelector('[data-dack-foot]');
        var fh = footHtml();
        if (foot && foot.__html !== fh) { foot.innerHTML = fh; foot.__html = fh; }
    }

    function onImgLoad(e) {
        var img = e.target;
        var i = Number(img.getAttribute('data-page'));
        if ((img.naturalWidth || 0) > 0) { modal.loaded[i] = true; modal.failed[i] = false; }
        evaluate();
    }
    function onImgError(e) {
        var img = e.target;
        var i = Number(img.getAttribute('data-page'));
        modal.loaded[i] = false;
        /* cookie 可能剛過期：換一次 /docs cookie 後重抓一次 */
        if (!modal.retried && window.skyfunDocsSession && typeof window.skyfunDocsSession.ensure === 'function') {
            modal.retried = true;
            window.skyfunDocsSession.ensure(true).then(function () {
                if (!modal.el) return;
                modal.el.querySelectorAll('.dack-page img').forEach(function (im) {
                    var k = Number(im.getAttribute('data-page'));
                    if (!modal.loaded[k]) { im.removeAttribute('src'); im.setAttribute('src', pageSrc(k)); }
                });
            });
        } else modal.failed[i] = true;
        paintModal();
    }

    async function openReader() {
        if (modal.open) return;
        modal.open = true;
        modal.loaded = []; modal.failed = []; modal.retried = false; modal.page = 1; modal.checked = false;
        modal.unlocked = false;
        var el = document.createElement('div');
        el.className = 'dack-modal';
        el.id = 'dack-modal';
        el.innerHTML = modalHtml();
        document.body.appendChild(el);
        modal.el = el;
        document.documentElement.classList.add('dack-lock');
        el.addEventListener('click', function (e) {
            var t = e.target;
            if (t === el) { closeReader(); return; }
            var b = t.closest && t.closest('[data-dack-act]');
            if (!b) return;
            var act = b.getAttribute('data-dack-act');
            if (act === 'close') closeReader();
            else if (act === 'submit') ack();
        });
        el.addEventListener('change', function (e) {
            if (e.target.matches && e.target.matches('[data-dack-chk]')) {
                modal.checked = !!(modal.unlocked && e.target.checked);
                paintModal();
            }
        });
        var sc = scroller();
        sc.addEventListener('scroll', evaluate, { passive: true });
        paintModal();
        try {
            if (window.skyfunDocsSession && typeof window.skyfunDocsSession.ensure === 'function') await window.skyfunDocsSession.ensure(false);
        } catch (e) { /* 圖片失敗時會再換一次 */ }
        if (!modal.el) return;
        modal.el.querySelectorAll('.dack-page img').forEach(function (img) {
            img.addEventListener('load', onImgLoad);
            img.addEventListener('error', onImgError);
            img.setAttribute('src', pageSrc(Number(img.getAttribute('data-page'))));
        });
        try { sc.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }

    function closeReader() {
        if (!modal.open) return;
        modal.open = false;
        if (modal.el && modal.el.parentNode) modal.el.parentNode.removeChild(modal.el);
        modal.el = null;
        modal.unlocked = false;
        modal.checked = false;
        document.documentElement.classList.remove('dack-lock');
    }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modal.open) closeReader(); });

    function chips(list, withTime) {
        if (!list.length) return '<span class="dack-none">（無）</span>';
        return list.map(function (u) {
            return '<span class="dack-chip">' + esc(u.name) + (u.team ? '<small>' + esc(u.team) + '</small>' : '') +
                (withTime && u.at ? '<small>' + esc(when(u.at)) + '</small>' : '') + '</span>';
        }).join('');
    }

    function html() {
        var h = '<div class="dack-me">';
        if (!token()) {
            h += '<span class="dack-pending">登入工具箱後即可閱讀並按「閱畢知悉」</span>';
        } else if (state.mineAt) {
            h += '<span class="dack-done">✅ 已於 ' + esc(when(state.mineAt)) + ' 閱畢知悉</span>' +
                '<button type="button" class="dack-btn dack-btn--ghost" data-dack-act="open">📖 再看一次</button>';
        } else if (!state.loaded) {
            h += '<button type="button" class="dack-btn" data-dack-act="open" disabled>📖 點擊閱讀管理辦法</button>' +
                '<span class="dack-note">讀取中…</span>';
        } else if (mustAck()) {
            h += '<button type="button" class="dack-btn" data-dack-act="open">📖 點擊閱讀管理辦法</button>' +
                '<span class="dack-pending">⚠️ 待確認：需完整看完 11 頁才可勾選閱畢知悉</span>';
        } else {
            h += '<button type="button" class="dack-btn dack-btn--ghost" data-dack-act="open">📖 閱讀管理辦法</button>' +
                '<span class="dack-note">你不在本次應閱名單，不需勾選；可隨時閱讀並查看下方名單</span>';
        }
        if (state.error) h += '<span class="dack-err">' + esc(state.error) + '</span>';
        h += '</div>';
        if (state.status) {
            var s = summarize(state.status);
            h += '<div class="dack-scope">應閱：處經理、儲備處經理、區協理（在職，已排除指定名單）</div>';
            h += '<div class="dack-progress' + (s.unread.length ? '' : ' is-done') + '">已閱 <b>' + s.read.length + '</b> / ' + s.total + ' 人 · ' +
                (s.unread.length ? '尚有 <b>' + s.unread.length + '</b> 人未閱畢知悉' : '全部都已閱畢知悉') + '</div>' +
                '<div class="dack-list dack-list--unread"><div class="dack-list-title">尚未閱畢知悉（' + s.unread.length + ' 人）</div><div class="dack-chips">' + chips(s.unread, false) + '</div></div>' +
                '<details class="dack-list dack-list--read"><summary>已閱畢知悉（' + s.read.length + ' 人）</summary><div class="dack-chips">' + chips(s.read, true) + '</div></details>';
        } else if (state.statusMissing) {
            h += '<p class="dack-note">閱畢名單待資料庫更新（尚未套用）；目前先記錄你自己的閱畢知悉。</p>';
        } else if (state.statusError) {
            h += '<p class="dack-note">閱畢名單：' + esc(state.statusError) + '</p>';
        } else if (state.loading) {
            h += '<p class="dack-note">讀取閱畢名單中…</p>';
        }
        return h;
    }

    function paint() {
        var nodes = document.querySelectorAll('[data-doc-ack="' + DOC_ID + '"]');
        var out = html();
        Array.prototype.forEach.call(nodes, function (el) {
            el.classList.add('dack');
            el.innerHTML = out;
            if (!el.__dackBound) {
                el.__dackBound = true;
                el.addEventListener('click', function (e) {
                    var b = e.target.closest && e.target.closest('[data-dack-act="open"]');
                    if (b && token()) openReader();
                });
            }
        });
    }

    function reload() { if (!state.busy) load(); }

    window.DocAck = { DOC_ID: DOC_ID, PAGES: PAGES, AUDIENCE_TITLES: AUDIENCE_TITLES, EXCLUDE_NAMES: EXCLUDE_NAMES, MANAGER_EQUIV_NAMES: MANAGER_EQUIV_NAMES, mustAck: mustAck, paint: paint, reload: reload, summarize: summarize, open: openReader, close: closeReader, _when: when, _state: state, _modal: modal, _evaluate: evaluate, _ack: ack };
    /* T-230：[data-doc-ack] 容器所在頁（行政專區、業務主管專區）都沒顯示時不在首頁載入；
     * 進入時 showPage 本來就會 DocAck.reload()，另以 MutationObserver 監看，顯示時才載入一次。
     * 頁面上沒有任何容器（其他頁面）時照舊直接載入。 */
    function shown(el) {
        for (var n = el; n; n = n.parentElement) {
            if (n.classList && n.classList.contains('hidden')) return false;
        }
        return true;
    }
    function containers() {
        return Array.prototype.slice.call(document.querySelectorAll('[data-doc-ack="' + DOC_ID + '"]'));
    }
    /* 容器可能被 admin-org.js 重畫（#admin-org 內），所以監看固定存在的頁面容器與其祖先 */
    var WATCH_IDS = ['page-administration', 'page-biz-supervisor'];
    var deferred = false;
    var observer = null;
    function anyShown() {
        var list = containers();
        WATCH_IDS.forEach(function (id) {
            var pg = document.getElementById(id);
            if (pg && pg.querySelector('[data-doc-ack="' + DOC_ID + '"], #admin-org')) list.push(pg);
        });
        return list.some(shown);
    }
    function loadWhenShown() {
        var hasAny = containers().length > 0 || WATCH_IDS.some(function (id) { return !!document.getElementById(id); });
        if (!hasAny || anyShown()) { deferred = false; load(); return; }
        deferred = true;
        if (observer || typeof MutationObserver === 'undefined') return;
        observer = new MutationObserver(function () {
            if (deferred && anyShown()) { deferred = false; load(); }
        });
        WATCH_IDS.forEach(function (id) {
            for (var n = document.getElementById(id); n && n !== document.documentElement; n = n.parentElement) {
                observer.observe(n, { attributes: true, attributeFilter: ['class'] });
            }
        });
    }
    var origReload = reload;
    reload = function () { deferred = false; origReload(); };
    window.DocAck.reload = reload;
    var start = function () { paint(); loadWhenShown(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
    document.addEventListener('skyfun-auth-ready', function () { loadWhenShown(); });
})();
