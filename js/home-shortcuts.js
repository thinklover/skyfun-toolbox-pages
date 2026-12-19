/**
 * 首頁「⭐ 我的最愛」與「🕘 最近使用」（2026-12-19）
 * - 純前端，localStorage 依登入帳號 id 隔離（key: skyfun-home-shortcuts-v1:<帳號 id>）
 * - 工具清單沿用首頁搜尋的 window.SITE_SEARCH_INDEX（只收有 page 的站內頁，排除首頁）
 * - 權限：沿用 showPage 的專區判斷（行政、業務主管、財會、人資、客服、法務、租管，以及 AI婷婷、客訴、591 等）；無權限或不存在的頁面不顯示
 * - 釘選：首頁「＋ 管理／新增釘選」搜尋挑選；各工具頁標題列（#app-chrome）的 ☆／⭐ 按鈕；上限 12 個
 * - 最近使用：包裝 window.showPage 自動記錄，最多 8 個，最新在前、去重
 * - 版面順序：搜尋框 → 我的最愛／最近使用 → 我的待辦（若有）→ 常用外部系統
 */
(function () {
    'use strict';

    var ROOT_ID = 'home-shortcuts';
    var LS_PREFIX = 'skyfun-home-shortcuts-v1:';
    var FAV_MAX = 12;
    var RECENT_MAX = 8;
    var EXCLUDE_PAGES = { home: true };

    var ui = { manageOpen: false, query: '', msg: '' };

    /* ---------- 小工具 ---------- */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function auth() { return window.skyfunAuth; }
    function token() { try { return (auth() && auth().getToken && auth().getToken()) || ''; } catch (e) { return ''; } }
    function accountKey() {
        if (!token()) return '';
        try {
            var a = auth();
            var u = (a && a.getUser && a.getUser()) || {};
            if (u && u.id) return String(u.id);
            var s = JSON.parse(localStorage.getItem('skyfun-toolbox-auth-supabase-v1') || 'null');
            var su = s && (s.user || s.supabaseUser);
            if (su && su.id) return String(su.id);
        } catch (e) { /* ignore */ }
        return '';
    }
    function can(fn) {
        try { var a = auth(); return !!(a && typeof a[fn] === 'function' && a[fn]()); } catch (e) { return false; }
    }
    function isPreviewHost() {
        try {
            var h = String(location.hostname || '');
            return h === 'localhost' || h === '127.0.0.1' || /preview/i.test(h) || /\.pages\.dev$/i.test(h);
        } catch (e) { return false; }
    }

    /* ---------- 工具目錄 ---------- */
    function catalog() {
        var idx = Array.isArray(window.SITE_SEARCH_INDEX) ? window.SITE_SEARCH_INDEX : [];
        var seen = {};
        var out = [];
        idx.forEach(function (it) {
            if (!it || !it.page || EXCLUDE_PAGES[it.page]) return;
            var page = String(it.page);
            if (seen[page]) return;
            if (!document.getElementById('page-' + page) && page !== 'biz-admin-org' && page !== 'rentmanager-line-endorse') return;
            seen[page] = true;
            out.push({ page: page, title: String(it.title || page), category: String(it.category || ''), keywords: String(it.keywords || '') });
        });
        return out;
    }
    function findTool(page) {
        var list = catalog();
        for (var i = 0; i < list.length; i++) if (list[i].page === page) return list[i];
        return null;
    }

    /* 與 index.html showPage 的專區權限判斷一致（不跳 alert） */
    var ADMIN_PAGES = ['administration', 'admin-qa', 'admin-points', 'admin-handover', 'admin-object-cancel', 'petition'];
    function pageAllowed(page) {
        var cat = (findTool(page) || {}).category || '';
        if (page === 'ai-tingting') return can('canEnterAdminZone') || can('canEnterBizSupervisor') || can('canEnterRentmanagerZone');
        if (page === 'complaint-desk') return can('canEnterAdminZone') || can('canEnterBizSupervisor') || can('isCustomerServiceDept');
        if (page === 'biz-mgr-case-transfer') return can('canEnterBizSupervisor') || can('isCustomerServiceDept');
        if ((page === 'business-auto-filing' || page === 'business-591-listing') && !isPreviewHost()) return false;
        if (page === 'biz-admin-org' || page === 'bizsup-guide-exam' || /^biz-supervisor/.test(page) || cat.indexOf('業務主管專區') >= 0) {
            if (!can('canEnterBizSupervisor') && !(page === 'biz-mgr-case-transfer' && can('isCustomerServiceDept'))) return false;
        }
        if (ADMIN_PAGES.indexOf(page) >= 0 || cat.indexOf('行政專區') >= 0) {
            if (!can('canEnterAdminZone')) return false;
        }
        if (page === 'finance' || page === 'fin-report' || cat.indexOf('財會專區') >= 0) {
            if (!can('canEnterFinanceZone') && !can('canEnterRentmanagerZone')) return false;
        }
        if (/^hr(-|$)/.test(page) || cat.indexOf('人資專區') >= 0) {
            if (!can('canEnterFinanceHr')) return false;
        }
        if (page === 'customer-service' || cat.indexOf('客服專區') >= 0) {
            if (!can('canEnterCustomerServiceZone')) return false;
        }
        if (page === 'legal' || cat.indexOf('法務專區') >= 0) {
            if (!can('canEnterLegalZone')) return false;
        }
        if (/^rentmanager/.test(page) || cat.indexOf('租管師專區') >= 0) {
            if (!can('canEnterRentmanagerZone')) return false;
        }
        return true;
    }
    function usable(page) { return !!findTool(page) && pageAllowed(page); }

    /* ---------- 儲存 ---------- */
    function load() {
        var k = accountKey();
        if (!k) return { fav: [], recent: [] };
        try {
            var d = JSON.parse(localStorage.getItem(LS_PREFIX + k) || 'null') || {};
            return {
                fav: Array.isArray(d.fav) ? d.fav.filter(function (p) { return typeof p === 'string'; }) : [],
                recent: Array.isArray(d.recent) ? d.recent.filter(function (p) { return typeof p === 'string'; }) : []
            };
        } catch (e) { return { fav: [], recent: [] }; }
    }
    function save(d) {
        var k = accountKey();
        if (!k) return;
        try { localStorage.setItem(LS_PREFIX + k, JSON.stringify({ fav: d.fav, recent: d.recent })); } catch (e) { /* 無痕或容量滿 */ }
    }

    function isFav(page) { return load().fav.indexOf(page) >= 0; }
    /** 回傳 { ok, reason } */
    function addFav(page) {
        if (!accountKey()) return { ok: false, reason: 'login' };
        if (!usable(page)) return { ok: false, reason: 'forbidden' };
        var d = load();
        if (d.fav.indexOf(page) >= 0) return { ok: true, reason: 'exists' };
        if (d.fav.length >= FAV_MAX) return { ok: false, reason: 'limit' };
        d.fav.push(page);
        save(d);
        return { ok: true };
    }
    function removeFav(page) {
        var d = load();
        d.fav = d.fav.filter(function (p) { return p !== page; });
        save(d);
    }
    function toggleFav(page) {
        if (isFav(page)) { removeFav(page); return { ok: true, fav: false }; }
        var r = addFav(page);
        return { ok: r.ok, fav: r.ok, reason: r.reason };
    }
    function recordRecent(page) {
        if (!accountKey() || !page || EXCLUDE_PAGES[page]) return;
        if (!findTool(page)) return;
        var d = load();
        d.recent = [page].concat(d.recent.filter(function (p) { return p !== page; })).slice(0, RECENT_MAX * 2);
        save(d);
    }
    function clearRecent() {
        var d = load();
        d.recent = [];
        save(d);
    }
    function visibleFav() { return load().fav.filter(usable).slice(0, FAV_MAX); }
    function visibleRecent() {
        var fav = {};
        return load().recent.filter(usable).slice(0, RECENT_MAX);
    }

    /* ---------- 畫面 ---------- */
    function root() { return document.getElementById(ROOT_ID); }
    function chip(page, kind) {
        var t = findTool(page) || { title: page, category: '' };
        var star = kind === 'fav'
            ? '<span class="hsc-unpin" data-hsc-unpin="' + esc(page) + '" role="button" tabindex="0" title="取消釘選" aria-label="取消釘選 ' + esc(t.title) + '">✕</span>'
            : '<span class="hsc-pin' + (isFav(page) ? ' is-on' : '') + '" data-hsc-pin="' + esc(page) + '" role="button" tabindex="0" title="' + (isFav(page) ? '取消釘選' : '釘選到我的最愛') + '" aria-label="釘選 ' + esc(t.title) + '">' + (isFav(page) ? '⭐' : '☆') + '</span>';
        return '<span class="hsc-chip hsc-chip--' + kind + '">' +
            '<button type="button" class="hsc-go" data-hsc-go="' + esc(page) + '" title="' + esc(t.category ? t.category + '｜' : '') + esc(t.title) + '">' +
            '<span class="hsc-chip-title">' + esc(t.title) + '</span>' +
            (t.category ? '<small class="hsc-chip-cat">' + esc(t.category) + '</small>' : '') + '</button>' + star + '</span>';
    }
    function manageHtml() {
        if (!ui.manageOpen) return '';
        var q = ui.query.trim().toLowerCase();
        var d = load();
        var list = catalog().filter(function (t) { return pageAllowed(t.page); });
        if (q) list = list.filter(function (t) { return (t.title + ' ' + t.category + ' ' + t.keywords).toLowerCase().indexOf(q) >= 0; });
        var rows = list.slice(0, 40).map(function (t) {
            var on = d.fav.indexOf(t.page) >= 0;
            return '<li><button type="button" class="hsc-pick' + (on ? ' is-on' : '') + '" data-hsc-toggle="' + esc(t.page) + '" aria-pressed="' + on + '">' +
                '<span class="hsc-pick-star" aria-hidden="true">' + (on ? '⭐' : '☆') + '</span>' +
                '<span class="hsc-pick-title">' + esc(t.title) + '</span>' +
                (t.category ? '<small>' + esc(t.category) + '</small>' : '') + '</button></li>';
        }).join('');
        return '<div class="hsc-manage">' +
            '<div class="hsc-manage-head"><input type="search" class="hsc-search" data-hsc-query placeholder="搜尋工具名稱，點一下即可釘選／取消" value="' + esc(ui.query) + '" aria-label="搜尋要釘選的工具">' +
            '<span class="hsc-count">已釘選 ' + d.fav.length + '／' + FAV_MAX + '</span>' +
            '<button type="button" class="hsc-btn" data-hsc-manage>完成</button></div>' +
            (ui.msg ? '<p class="hsc-msg" role="status">' + esc(ui.msg) + '</p>' : '') +
            '<ul class="hsc-pick-list">' + (rows || '<li class="hsc-empty">找不到符合的工具</li>') + '</ul></div>';
    }
    function paint() {
        var el = root();
        if (!el) return;
        if (!accountKey()) { el.hidden = true; el.innerHTML = ''; ui.manageOpen = false; paintChromePin(); return; }
        el.hidden = false;
        var fav = visibleFav();
        var recent = visibleRecent();
        var favHtml = fav.length
            ? '<div class="hsc-chips">' + fav.map(function (p) { return chip(p, 'fav'); }).join('') + '</div>'
            : '<p class="hsc-empty">還沒有釘選。按「＋ 管理／新增釘選」，或在工具頁上方按 ☆ 就能釘選常用工具。</p>';
        var recentHtml = recent.length
            ? '<div class="hsc-chips">' + recent.map(function (p) { return chip(p, 'recent'); }).join('') + '</div>'
            : '<p class="hsc-empty">尚無最近使用紀錄。</p>';
        el.innerHTML = '<div class="hsc-card">' +
            '<div class="hsc-sec"><div class="hsc-head"><span class="hsc-title">⭐ 我的最愛</span>' +
            '<button type="button" class="hsc-btn" data-hsc-manage>' + (ui.manageOpen ? '收起' : '＋ 管理／新增釘選') + '</button></div>' +
            favHtml + manageHtml() + '</div>' +
            '<div class="hsc-sec hsc-sec--recent"><div class="hsc-head"><span class="hsc-title">🕘 最近使用</span>' +
            (recent.length ? '<button type="button" class="hsc-btn hsc-btn--ghost" data-hsc-clear>清除紀錄</button>' : '') + '</div>' +
            recentHtml + '</div></div>';
        paintChromePin();
    }

    /* 各工具頁標題列的釘選鈕 */
    function currentPage() {
        try {
            var p = new URLSearchParams(location.search).get('page');
            if (p) return p;
        } catch (e) { /* ignore */ }
        return '';
    }
    function paintChromePin() {
        var chrome = document.getElementById('app-chrome');
        var actions = chrome && chrome.querySelector('.app-chrome-actions');
        if (!actions) return;
        var btn = document.getElementById('hsc-chrome-pin');
        var page = currentPage();
        var show = !!accountKey() && !!page && document.body.classList.contains('is-subpage') && usable(page);
        if (!show) { if (btn) btn.hidden = true; return; }
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'hsc-chrome-pin';
            btn.className = 'btn btn-sm tone-slate-soft hsc-chrome-pin';
            actions.insertBefore(btn, actions.firstChild);
            btn.addEventListener('click', function () {
                var p = currentPage();
                if (!p) return;
                var r = toggleFav(p);
                if (!r.ok && r.reason === 'limit') {
                    btn.title = '我的最愛最多 ' + FAV_MAX + ' 個，請先取消其他釘選';
                    btn.classList.add('is-limit');
                    setTimeout(function () { btn.classList.remove('is-limit'); }, 1500);
                }
                paint();
            });
        }
        var on = isFav(page);
        btn.hidden = false;
        btn.textContent = on ? '⭐' : '☆';
        btn.title = on ? '已釘選在首頁「我的最愛」，點一下取消' : '釘選到首頁「我的最愛」';
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.setAttribute('aria-label', on ? '取消釘選此頁' : '釘選此頁到我的最愛');
    }

    function go(page) {
        if (!usable(page)) return;
        if (typeof window.showPage === 'function') window.showPage(page);
    }

    /* ---------- 事件 ---------- */
    function onClick(e) {
        var t = e.target.closest && e.target.closest('[data-hsc-go],[data-hsc-unpin],[data-hsc-pin],[data-hsc-toggle],[data-hsc-manage],[data-hsc-clear]');
        if (!t) return;
        if (t.hasAttribute('data-hsc-go')) { go(t.getAttribute('data-hsc-go')); return; }
        if (t.hasAttribute('data-hsc-unpin')) { removeFav(t.getAttribute('data-hsc-unpin')); paint(); return; }
        if (t.hasAttribute('data-hsc-pin')) {
            var r = toggleFav(t.getAttribute('data-hsc-pin'));
            ui.msg = !r.ok && r.reason === 'limit' ? '我的最愛最多 ' + FAV_MAX + ' 個，請先取消其他釘選。' : '';
            paint(); return;
        }
        if (t.hasAttribute('data-hsc-toggle')) {
            var r2 = toggleFav(t.getAttribute('data-hsc-toggle'));
            ui.msg = !r2.ok && r2.reason === 'limit' ? '我的最愛最多 ' + FAV_MAX + ' 個，請先取消其他釘選。' : '';
            var q = ui.query;
            paint();
            var inp = root() && root().querySelector('[data-hsc-query]');
            if (inp) { inp.value = q; }
            return;
        }
        if (t.hasAttribute('data-hsc-manage')) { ui.manageOpen = !ui.manageOpen; ui.msg = ''; paint(); return; }
        if (t.hasAttribute('data-hsc-clear')) { clearRecent(); paint(); }
    }
    function onInput(e) {
        if (!e.target.matches || !e.target.matches('[data-hsc-query]')) return;
        ui.query = e.target.value;
        var pos = e.target.selectionStart;
        paint();
        var inp = root() && root().querySelector('[data-hsc-query]');
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (err) { /* ignore */ } }
    }
    function onKey(e) {
        var t = e.target;
        if ((e.key === 'Enter' || e.key === ' ') && t && t.getAttribute && (t.hasAttribute('data-hsc-unpin') || t.hasAttribute('data-hsc-pin'))) {
            e.preventDefault();
            t.click();
        }
    }

    /* 包裝 showPage 記錄最近使用 */
    function hookShowPage() {
        var orig = window.showPage;
        if (typeof orig !== 'function' || orig.__hscHooked) return !!orig;
        var wrapped = function (pageName, opts) {
            var ret = orig.apply(this, arguments);
            try {
                setTimeout(function () {
                    var now = currentPage();
                    /* 被權限擋下時 showPage 會改回首頁，網址沒有 page，就不記錄 */
                    if (now && document.body.classList.contains('is-subpage')) recordRecent(now);
                    paint();
                }, 0);
            } catch (e) { /* ignore */ }
            return ret;
        };
        wrapped.__hscHooked = true;
        window.showPage = wrapped;
        return true;
    }

    function start() {
        var el = root();
        if (!el) return;
        el.addEventListener('click', onClick);
        el.addEventListener('input', onInput);
        el.addEventListener('keydown', onKey);
        document.addEventListener('skyfun-auth-ready', function () { hookShowPage(); paint(); });
        window.addEventListener('popstate', function () { setTimeout(paint, 0); });
        window.addEventListener('storage', function (e) { if (e.key && e.key.indexOf(LS_PREFIX) === 0) paint(); });
        var tries = 0;
        (function waitHook() { if (!hookShowPage() && tries++ < 40) setTimeout(waitHook, 250); })();
        paint();
    }

    window.HomeShortcuts = {
        refresh: paint,
        _test: { catalog: catalog, pageAllowed: pageAllowed, usable: usable, load: load, addFav: addFav, removeFav: removeFav,
            toggleFav: toggleFav, isFav: isFav, recordRecent: recordRecent, clearRecent: clearRecent, visibleFav: visibleFav,
            visibleRecent: visibleRecent, accountKey: accountKey, paint: paint, go: go, hookShowPage: hookShowPage,
            FAV_MAX: FAV_MAX, RECENT_MAX: RECENT_MAX, LS_PREFIX: LS_PREFIX }
    };
    /* 區塊已在 DOM 就直接啟動（同步載入時 DOMContentLoaded 可能已過或尚未觸發） */
    if (document.readyState === 'loading' && !root()) document.addEventListener('DOMContentLoaded', start);
    else start();
})();
