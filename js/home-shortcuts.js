/**
 * 首頁「🕘 最近使用」（2026-12-19；最愛與釘選星號已依指示移除，只保留最近使用）
 * - 純前端，localStorage 依登入帳號 id 隔離（key: skyfun-home-shortcuts-v1:<帳號 id>）
 * - 工具清單沿用首頁搜尋的 window.SITE_SEARCH_INDEX（只收有 page 的站內頁，排除首頁）
 * - 權限：沿用 showPage 的專區判斷（行政、業務主管、財會、人資、客服、法務、租管，以及 AI婷婷、客訴、591 等）；無權限或不存在的頁面不顯示
 * - 最近使用：包裝 window.showPage 自動記錄，最多 8 個，最新在前、去重
 * - 版面順序：搜尋框 → 最近使用 → 常用外部系統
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
        /* T-256：客服專區內工具比照客服部的人（客服部或個人放行 陳品蓁）；舊版沒有 isCustomerServiceToolUser 時看部門 */
        var csTool = can('isCustomerServiceToolUser') || can('isCustomerServiceDept');
        if (page === 'complaint-desk') return can('canEnterAdminZone') || can('canEnterBizSupervisor') || csTool;
        if (page === 'biz-mgr-case-transfer') return can('canEnterBizSupervisor') || csTool;
        if ((page === 'business-auto-filing' || page === 'business-591-listing') && !isPreviewHost()) return false;
        if (page === 'biz-admin-org' || page === 'bizsup-guide-exam' || /^biz-supervisor/.test(page) || cat.indexOf('業務主管專區') >= 0) {
            if (!can('canEnterBizSupervisor') && !(page === 'biz-mgr-case-transfer' && csTool)) return false;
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
    function chip(page) {
        var t = findTool(page) || { title: page, category: '' };
        return '<span class="hsc-chip hsc-chip--recent">' +
            '<button type="button" class="hsc-go" data-hsc-go="' + esc(page) + '" title="' + esc(t.category ? t.category + '｜' : '') + esc(t.title) + '">' +
            '<span class="hsc-chip-title">' + esc(t.title) + '</span>' +
            (t.category ? '<small class="hsc-chip-cat">' + esc(t.category) + '</small>' : '') + '</button></span>';
    }
    function paint() {
        var el = root();
        if (!el) return;
        if (!accountKey()) { el.hidden = true; el.innerHTML = ''; return; }
        el.hidden = false;
        var recent = visibleRecent();
        var recentHtml = recent.length
            ? '<div class="hsc-chips">' + recent.map(function (p) { return chip(p); }).join('') + '</div>'
            : '<p class="hsc-empty">尚無最近使用紀錄。</p>';
        el.innerHTML = '<div class="hsc-card">' +
            '<div class="hsc-sec hsc-sec--recent"><div class="hsc-head"><span class="hsc-title">🕘 最近使用</span>' +
            (recent.length ? '<button type="button" class="hsc-btn hsc-btn--ghost" data-hsc-clear>清除紀錄</button>' : '') + '</div>' +
            recentHtml + '</div></div>';
    }

    function currentPage() {
        try {
            var p = new URLSearchParams(location.search).get('page');
            if (p) return p;
        } catch (e) { /* ignore */ }
        return '';
    }

    function go(page) {
        if (!usable(page)) return;
        if (typeof window.showPage === 'function') window.showPage(page);
    }

    /* ---------- 事件 ---------- */
    function onClick(e) {
        var t = e.target.closest && e.target.closest('[data-hsc-go],[data-hsc-clear]');
        if (!t) return;
        if (t.hasAttribute('data-hsc-go')) { go(t.getAttribute('data-hsc-go')); return; }
        if (t.hasAttribute('data-hsc-clear')) { clearRecent(); paint(); }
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
