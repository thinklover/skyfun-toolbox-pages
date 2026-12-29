/**
 * 首頁「我的待辦」（2026-12-19）
 * 集中顯示登入者自己的待辦，點一下直達對應頁面。純前端，複用既有只讀 RPC，不需新增 SQL。
 *  1. 未打勾知悉的公告：toolbox_notice_ack_mine（業務獎金辦法 4 則，僅業務同仁 isSales 需打勾；
 *     秘書及專案任務管理辦法 secretary-policy-1151012，僅處經理／區協理等應閱者，沿用 DocAck 的判定）
 *  2. 執行要點考試：依角色擇一 —— 業務主管 bizsup_guide_exam_progress → bizsup-guide-exam；
 *     租賃管理部 rentmgr_guide_exam_progress → rentmanager-guide-exam；
 *     行政管理部／行政 guide_exam_progress → admin-points（行政績效中心 › 教育訓練 › 執行要點）；
 *     其他業務 biz_guide_exam_progress → business-guide-exam
 *  3. 服務之星證明：service_star_my（不合格＝待補、已上傳／審核中）
 *  4. 我送出的照會：fin_report_receipt_endorse_mine（已退件、待處理／處理中／已補件）→ biz-receipt-endorse
 *  5. 通報進度：財會 fin_report_mine（已退回、待處理）→ finance；系統欄位更改 biz_system_change_mine（已退回待修改、處理中）→ business-system-change
 * 非同步載入、各來源獨立容錯：單一來源失敗就略過該項，不顯示錯誤。
 */
(function () {
    'use strict';

    var ROOT_ID = 'home-my-todos';
    var DOC_ID = 'secretary-policy-1151012';
    var FULL_NAMES = ['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳'];
    var DOC_TITLES = ['營業處經理', '處經理', '儲備處經理', '營業區協理', '區協理'];
    var DOC_EXCLUDE = ['陳美睿', '蘇崇瑋', '許子緯', '張孟緹', '邱奕澤', '林呈錡'];
    var MANAGER_EQUIV = ['趙韋竣', '陳佩嬋', '陳志誠'];
    var LOAD_DELAY_MS = 600;

    var state = { loading: false, loadedFor: '', items: [], failed: [], seq: 0 };

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function auth() { return window.skyfunAuth; }
    function token() { try { return (auth() && auth().getToken && auth().getToken()) || ''; } catch (e) { return ''; } }
    function user() {
        try {
            var a = auth();
            var u = (a && a.getUser && a.getUser()) || {};
            if (!u || (!u.name && !u.team)) {
                var s = JSON.parse(localStorage.getItem('skyfun-toolbox-auth-supabase-v1') || 'null');
                u = (s && (s.user || s.supabaseUser)) || {};
            }
            return u || {};
        } catch (e) { return {}; }
    }
    function nm(u) { return String((u && u.name) || '').trim(); }
    function team(u) { return String((u && u.team) || '').trim(); }
    function title(u) { return String((u && (u.jobTitle || u.job_title)) || '').trim(); }
    function callAuth(fn) { try { var a = auth(); return !!(a && typeof a[fn] === 'function' && a[fn]()); } catch (e) { return false; } }

    /* ---------- 角色判定 ---------- */
    function isManagerOrEquiv(u) {
        if (title(u) === '工讀生') return false;
        return ['營業處經理', '處經理', '儲備處經理', '儲備營業處經理'].indexOf(title(u)) >= 0 || MANAGER_EQUIV.indexOf(nm(u)) >= 0;
    }
    function isBizSupervisor(u) {
        if (callAuth('canEnterBizSupervisor')) return true;
        if (FULL_NAMES.indexOf(nm(u)) >= 0) return true;
        if (title(u) === '工讀生') return false;
        return team(u) === '總經理室' || isManagerOrEquiv(u) || title(u) === '營業區協理' || title(u) === '區協理';
    }
    function isAdminStaff(u) { return team(u) === '行政管理部' || title(u).indexOf('行政') >= 0; }
    function isRentmgr(u) { return team(u) === '租賃管理部'; }
    /** 執行要點考試：回傳 { rpc, page, label } 或 null（免考） */
    function examFor(u) {
        if (title(u) === '工讀生' && FULL_NAMES.indexOf(nm(u)) < 0) return null;
        if (isBizSupervisor(u)) return { rpc: 'bizsup_guide_exam_progress', page: 'bizsup-guide-exam', label: '業務主管專區' };
        if (isRentmgr(u)) return { rpc: 'rentmgr_guide_exam_progress', page: 'rentmanager-guide-exam', label: '租管師專區' };
        if (isAdminStaff(u)) return { rpc: 'guide_exam_progress', page: 'admin-points', label: '行政績效中心 › 教育訓練' };
        if (/處$/.test(team(u)) || team(u) === '') return { rpc: 'biz_guide_exam_progress', page: 'business-guide-exam', label: '業務專區' };
        return null;
    }
    function docMustAckLocal(u) {
        if (DOC_EXCLUDE.indexOf(nm(u)) >= 0) return false;
        if (title(u) === '工讀生') return false;
        return DOC_TITLES.indexOf(title(u)) >= 0 || MANAGER_EQUIV.indexOf(nm(u)) >= 0;
    }
    function canSeeFinance(u) {
        var a = auth();
        /* T-256：財會唯讀使用者（客服部／陳品蓁）不呼叫 fin_report_mine；唯讀畫面只走 fin_report_cs_readonly */
        try { if (a && typeof a.isFinanceCsReadonly === 'function' && a.isFinanceCsReadonly()) return false; } catch (e) { /* ignore */ }
        if (a && typeof a.canEnterFinanceZone === 'function') {
            try { return !!(a.canEnterFinanceZone() || (a.canEnterRentmanagerZone && a.canEnterRentmanagerZone())); } catch (e) { /* fallthrough */ }
        }
        return true;
    }

    /* ---------- 各來源：回傳 items 陣列 ---------- */
    async function rpc(name, args) {
        var a = auth();
        if (!a || typeof a.rpc !== 'function') throw new Error('尚未登入');
        return a.rpc(name, Object.assign({ p_token: token() }, args || {}));
    }
    function item(o) { return Object.assign({ tone: 'todo', count: 1 }, o); }

    async function loadNotices(u) {
        var out = [];
        var mine = await rpc('toolbox_notice_ack_mine');
        if (!mine || !mine.ok) throw new Error('notice ack');
        var acked = {};
        (mine.acks || []).forEach(function (k) { if (k && k.id) acked[k.id] = true; });
        if (mine.isSales) {
            var list = (window.SKYFUN_NOTICE_ACK && window.SKYFUN_NOTICE_ACK.items) || [];
            var unread = list.filter(function (n) { return n && n.id && !acked[n.id]; });
            if (unread.length) {
                out.push(item({ key: 'notice-bonus', icon: '📢', group: '公告', count: unread.length,
                    text: '業務獎金辦法公告 ' + unread.length + ' 則尚未打勾知悉', page: 'business-bonus' }));
            }
        }
        var must = docMustAckLocal(u);
        try {
            var st = await rpc('toolbox_doc_ack_status', { p_doc_id: DOC_ID });
            if (st && st.ok && typeof st.mustAck === 'boolean') must = st.mustAck;
        } catch (e) { /* 舊版或無權限：用本機職稱判定 */ }
        if (must && !acked[DOC_ID]) {
            out.push(item({ key: 'notice-doc', icon: '📄', group: '公告',
                text: '「秘書及專案任務管理辦法」尚未閱畢知悉', page: 'biz-supervisor' }));
        }
        return out;
    }

    async function loadExam(u) {
        var ex = examFor(u);
        if (!ex) return [];
        var p = await rpc(ex.rpc);
        if (!p || p.ok === false || p.error) throw new Error('exam');
        var done, started, retake;
        if (ex.rpc === 'guide_exam_progress') {
            var total = Number(p.total) || 0;
            done = total > 0 && (Number(p.passed) || 0) >= total;
            started = Array.isArray(p.items) && p.items.length > 0;
            retake = !!p.pending;
        } else {
            done = !!p.done;
            started = Array.isArray(p.items) && p.items.length > 0;
            retake = !!p.pendingRetake;
        }
        if (done) return [];
        var text = retake ? '執行要點考試尚未通過，需補考到滿分' : started ? '執行要點考試尚未完成' : '執行要點考試尚未作答';
        return [item({ key: 'exam', icon: '📝', group: '考試', text: text + '（' + ex.label + '）', page: ex.page,
            tone: retake ? 'alert' : 'todo' })];
    }

    async function loadStar() {
        var r = await rpc('service_star_my');
        if (!r || !r.ok) throw new Error('star');
        var rows = r.rows || [];
        var rej = rows.filter(function (x) { return x && x.status === 'rejected'; }).length;
        var wait = rows.filter(function (x) { return x && (x.status === 'submitted' || x.status === 'reviewing'); }).length;
        var out = [];
        if (rej) out.push(item({ key: 'star-rejected', icon: '⭐', group: '服務之星', count: rej, tone: 'alert',
            text: '服務之星證明 ' + rej + ' 筆不合格，請確認原因並重新上傳', page: 'business-service-star' }));
        if (wait) out.push(item({ key: 'star-review', icon: '⭐', group: '服務之星', count: wait, tone: 'info',
            text: '服務之星證明 ' + wait + ' 筆審核中', page: 'business-service-star' }));
        return out;
    }

    async function loadEndorse() {
        var r = await rpc('fin_report_receipt_endorse_mine');
        if (!r || r.ok === false) throw new Error('endorse');
        var rows = r.rows || [];
        var rej = rows.filter(function (x) { return x && x.status === 'rejected'; }).length;
        var open = rows.filter(function (x) { return x && ['submitted', 'processing', 'resubmitted', ''].indexOf(String(x.status || '')) >= 0; }).length;
        var out = [];
        if (rej) out.push(item({ key: 'endorse-rejected', icon: '🧾', group: '照會', count: rej, tone: 'alert',
            text: '我送出的照會 ' + rej + ' 筆已退件', page: 'biz-receipt-endorse' }));
        if (open) out.push(item({ key: 'endorse-open', icon: '🧾', group: '照會', count: open, tone: 'info',
            text: '我送出的照會 ' + open + ' 筆處理中', page: 'biz-receipt-endorse' }));
        return out;
    }

    async function loadFin(u) {
        if (!canSeeFinance(u)) return [];
        var r = await rpc('fin_report_mine');
        if (!r || r.ok === false) throw new Error('fin');
        var rows = (r.rows || []).filter(function (x) { return x && !x.viaOffice && !x.viaArea && !x.viaMember && !x.viaProxy; });
        var rej = rows.filter(function (x) { return x.status === 'rejected'; }).length;
        var open = rows.filter(function (x) { return ['submitted', 'processing', 'resubmitted'].indexOf(String(x.status || 'submitted')) >= 0; }).length;
        var out = [];
        if (rej) out.push(item({ key: 'fin-rejected', icon: '💰', group: '通報', count: rej, tone: 'alert',
            text: '財會專區通報 ' + rej + ' 筆被退回，請修改／補件', page: 'finance' }));
        if (open) out.push(item({ key: 'fin-open', icon: '💰', group: '通報', count: open, tone: 'info',
            text: '財會專區通報 ' + open + ' 筆處理中', page: 'finance' }));
        return out;
    }

    async function loadSysChange() {
        var r = await rpc('biz_system_change_mine');
        if (!r || !r.ok) throw new Error('bsc');
        var rows = r.rows || [];
        var back = rows.filter(function (x) { return x && (x.status === 'rejected' || (x.status === 'pending' && String(x.handlerLevel || 'manager') === 'author')); }).length;
        var open = rows.filter(function (x) { return x && x.status === 'pending' && String(x.handlerLevel || 'manager') !== 'author'; }).length;
        var out = [];
        if (back) out.push(item({ key: 'bsc-returned', icon: '🛠️', group: '通報', count: back, tone: 'alert',
            text: '系統欄位更改通報 ' + back + ' 筆被退回，請修改後重新送出', page: 'business-system-change' }));
        if (open) out.push(item({ key: 'bsc-open', icon: '🛠️', group: '通報', count: open, tone: 'info',
            text: '系統欄位更改通報 ' + open + ' 筆處理中', page: 'business-system-change' }));
        return out;
    }

    /* ---------- 彙總 ---------- */
    var ORDER = { alert: 0, todo: 1, info: 2 };
    function sortItems(items) {
        return items.slice().sort(function (a, b) { return (ORDER[a.tone] || 0) - (ORDER[b.tone] || 0); });
    }
    function summaryText(items) {
        var parts = [];
        var unread = items.filter(function (i) { return i.group === '公告'; }).reduce(function (s, i) { return s + (i.count || 1); }, 0);
        if (unread) parts.push(unread + ' 則公告未讀');
        items.forEach(function (i) {
            if (i.group === '公告' || i.tone === 'info') return;
            if (i.key === 'exam') parts.push('執行要點考試未完成');
            else parts.push(i.text.replace(/，.*$/, ''));
        });
        if (!parts.length) {
            var info = items.filter(function (i) { return i.tone === 'info'; }).length;
            return info ? '沒有需要你處理的事項，有 ' + info + ' 項進度可查看' : '目前沒有待處理事項';
        }
        return '你有 ' + parts.join('、');
    }
    function needsAction(items) { return items.some(function (i) { return i.tone !== 'info'; }); }

    async function collect(u) {
        var sources = [
            ['notices', function () { return loadNotices(u); }],
            ['exam', function () { return loadExam(u); }],
            ['star', function () { return loadStar(); }],
            ['endorse', function () { return loadEndorse(); }],
            ['fin', function () { return loadFin(u); }],
            ['syschange', function () { return loadSysChange(); }]
        ];
        var res = await Promise.all(sources.map(function (s) {
            return Promise.resolve().then(s[1]).then(
                function (items) { return { key: s[0], items: items || [] }; },
                function () { return { key: s[0], failed: true, items: [] }; }
            );
        }));
        var items = [];
        var failed = [];
        res.forEach(function (r) { if (r.failed) failed.push(r.key); items = items.concat(r.items); });
        return { items: sortItems(items), failed: failed };
    }

    /* ---------- 畫面 ---------- */
    function root() { return document.getElementById(ROOT_ID); }
    function paint() {
        var el = root();
        if (!el) return;
        if (!token()) { el.hidden = true; el.innerHTML = ''; return; }
        el.hidden = false;
        if (state.loading && !state.items.length) {
            el.innerHTML = '<div class="hmt-card"><div class="hmt-head"><span class="hmt-title">📌 我的待辦</span></div><p class="hmt-loading">整理你的待辦中…</p></div>';
            return;
        }
        var items = state.items;
        var summary = summaryText(items);
        var action = needsAction(items);
        var list = items.map(function (i) {
            return '<li><button type="button" class="hmt-item hmt-item--' + esc(i.tone) + '" data-hmt-page="' + esc(i.page) + '">' +
                '<span class="hmt-ico" aria-hidden="true">' + i.icon + '</span>' +
                '<span class="hmt-text">' + esc(i.text) + '</span>' +
                '<span class="hmt-go" aria-hidden="true">前往 →</span></button></li>';
        }).join('');
        var body;
        if (!items.length) {
            body = '<p class="hmt-empty">✅ 目前沒有待處理事項</p>';
        } else if (!action) {
            body = '<details class="hmt-fold"><summary>' + esc(summary) + '</summary><ul class="hmt-list">' + list + '</ul></details>';
        } else {
            body = '<p class="hmt-summary">' + esc(summary) + '</p><ul class="hmt-list">' + list + '</ul>';
        }
        el.innerHTML = '<div class="hmt-card' + (action ? ' hmt-card--action' : '') + '">' +
            '<div class="hmt-head"><span class="hmt-title">📌 我的待辦</span>' +
            '<button type="button" class="hmt-refresh" data-hmt-refresh title="重新整理">↻</button></div>' + body + '</div>';
    }

    function go(page) {
        if (!page) return;
        try {
            if (page === 'finance') { try { sessionStorage.setItem('fin-back', 'home'); } catch (e) {} }
            if (page === 'business-system-change') { try { sessionStorage.setItem('bsc-back', 'home'); } catch (e) {} }
            if (typeof window.showPage === 'function') window.showPage(page);
            else location.href = './?page=' + encodeURIComponent(page);
        } catch (e) { /* 忽略 */ }
    }

    async function load(force) {
        var t = token();
        if (!t) { state.items = []; paint(); return; }
        if (state.loading) return;
        if (!force && state.loadedFor === t) { paint(); return; }
        var my = ++state.seq;
        state.loading = true;
        paint();
        var u = user();
        var r;
        try { r = await collect(u); } catch (e) { r = { items: [], failed: ['all'] }; }
        if (my !== state.seq) return;
        state.items = r.items;
        state.failed = r.failed;
        state.loadedFor = t;
        state.loading = false;
        paint();
    }

    function schedule(force) {
        setTimeout(function () { load(force); }, force ? 0 : LOAD_DELAY_MS);
    }

    function start() {
        var el = root();
        if (!el) return;
        el.addEventListener('click', function (e) {
            var b = e.target.closest && e.target.closest('[data-hmt-page]');
            if (b) { go(b.getAttribute('data-hmt-page')); return; }
            if (e.target.closest && e.target.closest('[data-hmt-refresh]')) { state.loadedFor = ''; load(true); }
        });
        document.addEventListener('skyfun-auth-ready', function () { schedule(false); });
        /* 回到首頁時更新（例如剛簽收公告或補件後） */
        var lastHome = !document.body.classList.contains('is-subpage');
        if (window.MutationObserver) {
            new MutationObserver(function () {
                var home = !document.body.classList.contains('is-subpage');
                if (home && !lastHome && token()) { state.loadedFor = ''; schedule(true); }
                lastHome = home;
            }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
        }
        schedule(false);
    }

    window.HomeTodos = {
        reload: function () { state.loadedFor = ''; return load(true); },
        _state: state,
        _test: { examFor: examFor, docMustAckLocal: docMustAckLocal, summaryText: summaryText, sortItems: sortItems,
            loadNotices: loadNotices, loadExam: loadExam, loadStar: loadStar, loadEndorse: loadEndorse, loadFin: loadFin,
            loadSysChange: loadSysChange, collect: collect, go: go, paint: paint }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
