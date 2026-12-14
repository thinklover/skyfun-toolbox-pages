/* 業務主管專區：處長代管案件移轉（交接清單）
 * 案件清單：公司系統「媒合管理」（代管姓名＝處長、已生效；同地址的包租＋轉租算一件），由 Worker /api/biz/escrow-cases 唯讀取得。
 * 預設顯示「自己的案件」；簡為倢／邱奕棋／黃怡婷可切換看全部處長（權限由 Worker 與資料庫判斷，前端只負責顯示）。
 * 交接勾選（客服已在小群／修繕保險公證費已申請完畢／房客無呆帳／房客有領取300億／客服已確認完成）：存資料庫函式 escrow_handover_*（supabase/pending-escrow-handover/）；
 * 「房客有領取300億」（2026-12-14 新增）需資料庫新欄位 c_subsidy300（supabase/pending-escrow-handover-300yi-20261214/）；
 * 尚未套用時 list 不回 subsidy300（視為未勾）、set 回「欄位不正確」→ 還原勾選並提示，其他四欄照常可存。
 * 函式還沒套用時，勾選只暫存在這台電腦並明確標示。抓不到案件就顯示「無資料」，不補數字。 */
(function (global) {
    'use strict';

    var RPA_BASE = String(global.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');
    var LOCAL_KEY = 'bze-local-checks-v1';
    var FIELDS = [
        { key: 'group', label: '客服已在小群', thHtml: '客服已在<br>小群' },
        { key: 'apply', label: '修繕／保險／公證費已申請完畢', thHtml: '修繕／保險／<br>公證費已申請完畢' },
        { key: 'arrears', label: '房客無呆帳', thHtml: '房客無<br>呆帳' },
        { key: 'subsidy300', label: '房客有領取300億', thHtml: '房客有領取<br>300億' },
        { key: 'confirm', label: '客服已確認完成', thHtml: '客服已<br>確認完成' }
    ];
    var TOTAL = FIELDS.length;

    var state = {
        loading: false,
        loadedAt: 0,
        error: '',
        me: '',
        all: false,
        isManager: false,
        fetchedAt: '',
        partial: false,
        managers: [],
        cases: [],
        checks: {},
        dbOn: false,
        dbError: '',
        subsidyMissing: false,
        who: '',
        q: '',
        onlyOpen: false,
        hideExpired: false,
        flash: ''
    };

    function $(id) { return document.getElementById(id); }
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function auth() { return global.skyfunAuth; }
    function token() {
        try { return (auth() && auth().getToken && auth().getToken()) || ''; } catch (e) { return ''; }
    }
    function canon(o) {
        return global.OfficeDirectory && global.OfficeDirectory.canonical ? global.OfficeDirectory.canonical(o) : String(o || '');
    }
    function officeRank(o) {
        var list = global.OfficeDirectory && global.OfficeDirectory.list ? global.OfficeDirectory.list() : [];
        var i = list.indexOf(canon(o));
        return i < 0 ? 999 : i;
    }
    /* 2026-12-06 → 115/12/06 */
    function roc(iso) {
        var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!m) return '';
        return (Number(m[1]) - 1911) + '/' + m[2] + '/' + m[3];
    }

    function taipeiTime(iso) {
        var d = new Date(iso);
        if (!iso || isNaN(d)) return '';
        try {
            return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        } catch (e) { return ''; }
    }

    function readLocal() {
        try { return JSON.parse(global.localStorage.getItem(LOCAL_KEY) || '{}') || {}; } catch (e) { return {}; }
    }
    function writeLocal(map) {
        try { global.localStorage.setItem(LOCAL_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
    }

    function blankCheck() {
        var o = {};
        FIELDS.forEach(function (f) { o[f.key] = false; });
        return o;
    }
    function checkOf(c) {
        return state.checks[c.caseKey] || blankCheck();
    }
    function doneCount(c) {
        var k = checkOf(c);
        return FIELDS.reduce(function (n, f) { return n + (k[f.key] ? 1 : 0); }, 0);
    }

    /* ---------- 載入 ---------- */
    async function loadCases(force) {
        var t = token();
        if (!t) { state.error = '尚未登入，無法讀取案件'; return; }
        var res;
        try {
            res = await fetch(RPA_BASE + '/api/biz/escrow-cases' + (force ? '?refresh=1' : ''), { headers: { 'X-Skyfun-Session': t } });
        } catch (e) {
            state.error = '連不上公司系統資料服務，目前無資料';
            return;
        }
        if (res.status === 404) { state.error = '案件清單功能還沒啟用（後端待更新），目前無資料'; return; }
        if (res.status === 401 || res.status === 403) { state.error = '登入已失效，請重新登入後再開啟'; return; }
        var data = null;
        try { data = await res.json(); } catch (e) { data = null; }
        if (!res.ok || !data || data.ok === false) {
            state.error = (data && data.error) || ('讀取失敗（' + res.status + '），目前無資料');
            return;
        }
        state.error = (data.error || '');
        state.me = data.me || '';
        state.all = !!data.all;
        state.isManager = !!data.isManager;
        state.fetchedAt = data.fetchedAt || '';
        state.partial = !!data.partial;
        state.managers = Array.isArray(data.managers) ? data.managers : [];
        state.cases = Array.isArray(data.cases) ? data.cases : [];
        state.loadedAt = Date.now();
    }

    async function loadChecks() {
        var a = auth();
        var local = readLocal();
        state.checks = {};
        state.subsidyMissing = false;
        if (a && typeof a.rpc === 'function' && token()) {
            try {
                var r = await a.rpc('escrow_handover_list', { p_token: token() });
                if (r && r.ok && Array.isArray(r.items)) {
                    state.dbOn = true;
                    state.dbError = '';
                    r.items.forEach(function (it) { state.checks[it.caseKey] = it; });
                    /* 資料庫還沒加 c_subsidy300 時，每筆都不會有 subsidy300 屬性 */
                    state.subsidyMissing = r.items.length > 0 && r.items.every(function (it) {
                        return !it || !Object.prototype.hasOwnProperty.call(it, 'subsidy300');
                    });
                    return;
                }
                state.dbError = (r && r.error) || '資料庫沒有回應';
            } catch (e) {
                state.dbError = (e && e.message) || '資料庫尚未啟用';
            }
        }
        state.dbOn = false;
        Object.keys(local).forEach(function (k) { state.checks[k] = local[k]; });
    }

    async function load(force) {
        if (state.loading) return;
        state.loading = true;
        render();
        try {
            await Promise.all([loadCases(force), loadChecks()]);
            if (!state.who) state.who = defaultWho();
            else if (!whoValid(state.who)) state.who = defaultWho();
        } finally {
            state.loading = false;
            render();
        }
    }

    function defaultWho() {
        if (state.isManager) return 'me';
        return state.all ? 'all' : 'me';
    }
    function whoValid(w) {
        if (w === 'me') return true;
        if (w === 'all') return state.all;
        return state.managers.some(function (m) { return m.name === w; });
    }

    /* ---------- 篩選與排序 ---------- */
    function baseList() {
        var who = state.who;
        return state.cases.filter(function (c) {
            if (who === 'me') return c.manager === state.me;
            if (who === 'all') return true;
            return c.manager === who;
        });
    }
    function visibleList() {
        var q = state.q.trim().toLowerCase();
        return baseList().filter(function (c) {
            if (state.onlyOpen && doneCount(c) === TOTAL) return false;
            if (state.hideExpired && c.expired) return false;
            if (!q) return true;
            return [c.address, c.landlordName, c.tenantName, c.manager, c.office, (c.matchNos || []).join(' ')]
                .join(' ').toLowerCase().indexOf(q) >= 0;
        }).sort(function (a, b) {
            return officeRank(a.office) - officeRank(b.office)
                || String(a.manager).localeCompare(String(b.manager), 'zh-Hant')
                || String(a.leaseEnd || '9999').localeCompare(String(b.leaseEnd || '9999'))
                || String(a.address).localeCompare(String(b.address), 'zh-Hant');
        });
    }

    /* ---------- 畫面 ---------- */
    function whoOptions() {
        var opts = [];
        if (state.isManager || !state.all) opts.push(['me', '我的案件（' + (state.me || '—') + '）']);
        if (state.all) {
            opts.push(['all', '全部處長']);
            var counts = {};
            state.cases.forEach(function (c) { counts[c.manager] = (counts[c.manager] || 0) + 1; });
            state.managers.slice().sort(function (a, b) {
                return officeRank(a.office) - officeRank(b.office) || String(a.name).localeCompare(String(b.name), 'zh-Hant');
            }).forEach(function (m) {
                opts.push([m.name, (canon(m.office) ? canon(m.office) + '　' : '') + m.name + '（' + (counts[m.name] || 0) + ' 件）']);
            });
        }
        return opts;
    }

    function render() {
        var root = $('bze-root');
        if (!root) return;
        var oldScroll = root.querySelector('.bze-scroll');
        var keepLeft = oldScroll ? oldScroll.scrollLeft : 0;
        renderInto(root);
        var newScroll = root.querySelector('.bze-scroll');
        if (newScroll && keepLeft) newScroll.scrollLeft = keepLeft;
    }

    function renderInto(root) {
        if (state.loading && !state.loadedAt) {
            root.innerHTML = '<p class="bze-note">讀取公司系統案件中，第一次可能要等 1 分鐘左右…</p>';
            return;
        }
        var html = '';
        if (state.error && !state.cases.length) {
            html += '<p class="bze-warn">' + esc(state.error) + '</p>' +
                '<div class="bze-bar"><button type="button" class="bze-btn" data-bze="reload">重新讀取</button></div>';
            root.innerHTML = html;
            return;
        }
        if (!state.all && !state.isManager) {
            root.innerHTML = '<p class="bze-note">公司系統上，你名下沒有處長代管案件（無資料）。</p>';
            return;
        }

        var base = baseList();
        var list = visibleList();
        var full = base.filter(function (c) { return doneCount(c) === TOTAL; }).length;
        var expired = base.filter(function (c) { return c.expired; }).length;

        html += '<div class="bze-stats">' +
            stat('案件數', base.length, '') +
            stat('五項都勾完，可移交', full, 'ok') +
            stat('還有未勾', base.length - full, base.length - full ? 'warn' : '') +
            stat('契約已到期', expired, expired ? 'warn' : '') +
            '</div>';

        if (state.error) html += '<p class="bze-warn">' + esc(state.error) + '</p>';
        if (state.partial) html += '<p class="bze-warn">案件太多，這次沒有全部撈完，數字可能偏少。</p>';
        if (!state.dbOn) {
            html += '<p class="bze-warn">勾選存檔功能還沒啟用' + (state.dbError ? '（' + esc(state.dbError) + '）' : '') +
                '：目前勾選只暫存在這台電腦，不會同步給其他人，也看不到別人勾的。</p>';
        }
        if (state.dbOn && state.subsidyMissing) {
            html += '<p class="bze-warn">「房客有領取300億」欄位尚未啟用（資料庫待更新），這一欄暫時存不了</p>';
        }

        var opts = whoOptions();
        html += '<div class="bze-bar">';
        if (opts.length > 1) {
            html += '<label class="bze-field">看誰的案件<select data-bze-who>' + opts.map(function (o) {
                return '<option value="' + esc(o[0]) + '"' + (o[0] === state.who ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
            }).join('') + '</select></label>';
        } else if (opts.length) {
            html += '<span class="bze-who">' + esc(opts[0][1]) + '</span>';
        }
        html += '<label class="bze-field bze-grow">搜尋<input type="search" data-bze-q placeholder="地址、房東、房客、處長" value="' + esc(state.q) + '"></label>' +
            '<label class="bze-chk"><input type="checkbox" data-bze-open' + (state.onlyOpen ? ' checked' : '') + '>只看還有未勾的</label>' +
            '<label class="bze-chk"><input type="checkbox" data-bze-expired' + (state.hideExpired ? ' checked' : '') + '>隱藏已到期</label>' +
            '<button type="button" class="bze-btn" data-bze="csv">下載 CSV</button>' +
            '<button type="button" class="bze-btn" data-bze="reload">重新讀取</button>' +
            '</div>';

        html += '<p class="bze-sub">公司系統資料更新：' + esc(taipeiTime(state.fetchedAt) || '無資料') +
            '　共 ' + list.length + ' 件' + (state.loading ? '　讀取中…' : '') + '</p>';

        if (!list.length) {
            html += '<p class="bze-note">' + (base.length ? '沒有符合條件的案件。' : '這個範圍沒有案件（無資料）。') + '</p>';
            root.innerHTML = html;
            return;
        }

        var showMgr = state.who === 'all';
        html += '<div class="bze-scroll"><table class="bze-table"><thead><tr><th>#</th>' +
            (showMgr ? '<th>處別</th><th>處長</th>' : '') +
            '<th>租賃地址</th><th>類型</th><th>房東</th><th>房客</th><th>契約期間</th>' +
            FIELDS.map(function (f) { return '<th class="bze-th-chk">' + (f.thHtml || esc(f.label)) + '</th>'; }).join('') +
            '<th>狀態</th></tr></thead><tbody>';
        list.forEach(function (c, idx) {
            var k = checkOf(c);
            var n = doneCount(c);
            var can = state.all || c.manager === state.me;
            html += '<tr class="' + (n === TOTAL ? 'bze-done' : '') + '">' +
                '<td class="bze-nowrap">' + (idx + 1) + '</td>' +
                (showMgr ? '<td class="bze-nowrap">' + esc(canon(c.office)) + '</td><td class="bze-nowrap">' + esc(c.manager) + '</td>' : '') +
                '<td class="bze-addr">' + esc(c.address) + '</td>' +
                '<td class="bze-nowrap bze-text">' + esc(c.kind) + '</td>' +
                '<td class="bze-name">' + (esc(c.landlordName) || '<span class="bze-dim">無資料</span>') + '</td>' +
                '<td class="bze-name">' + (esc(c.tenantName) || '<span class="bze-dim">無資料</span>') + '</td>' +
                '<td class="bze-nowrap bze-text">' + esc(roc(c.leaseStart) || '—') + ' ～ ' + esc(roc(c.leaseEnd) || '—') +
                (c.expired ? ' <span class="bze-tag bze-tag--warn">已到期</span>' : '') + '</td>' +
                FIELDS.map(function (f) {
                    return '<td class="bze-chkcell"><input type="checkbox" data-bze-case="' + esc(c.caseKey) + '" data-bze-mgr="' + esc(c.manager) +
                        '" data-bze-field="' + f.key + '" aria-label="' + esc(f.label) + '"' + (k[f.key] ? ' checked' : '') + (can ? '' : ' disabled') + '></td>';
                }).join('') +
                '<td>' + (n === TOTAL ? '<span class="bze-tag bze-tag--ok">可移交</span>' : '<span class="bze-tag">缺 ' + (TOTAL - n) + ' 項</span>') + '</td>' +
                '</tr>';
        });
        html += '</tbody></table></div>';
        if (state.flash) html += '<p class="bze-flash">' + esc(state.flash) + '</p>';
        root.innerHTML = html;
    }

    function stat(label, n, cls) {
        return '<div class="bze-stat' + (cls ? ' bze-stat--' + cls : '') + '"><b>' + n + '</b><span>' + esc(label) + '</span></div>';
    }

    function flash(msg) {
        state.flash = msg;
        render();
        setTimeout(function () { if (state.flash === msg) { state.flash = ''; render(); } }, 4000);
    }

    /* ---------- 勾選 ---------- */
    async function toggle(caseKey, manager, field, value) {
        var prev = Object.assign(blankCheck(), state.checks[caseKey] || {});
        var next = Object.assign({}, prev, { caseKey: caseKey, manager: manager });
        next[field] = value;
        state.checks[caseKey] = next;
        if (!state.dbOn) {
            var local = readLocal();
            local[caseKey] = { caseKey: caseKey, manager: manager };
            FIELDS.forEach(function (f) { local[caseKey][f.key] = !!next[f.key]; });
            writeLocal(local);
            render();
            return;
        }
        render();
        try {
            var r = await auth().rpc('escrow_handover_set', {
                p_token: token(), p_case_key: caseKey, p_manager: manager, p_field: field, p_value: value
            });
            if (r && r.ok && r.item) {
                state.checks[caseKey] = r.item;
                render();
            } else if (field === 'subsidy300' && r && !r.ok && String(r.error || '').indexOf('欄位不正確') >= 0) {
                /* 資料庫還沒加 c_subsidy300：舊版 escrow_handover_set 不認得這個欄位 */
                state.checks[caseKey] = prev;
                flash('「房客有領取300億」還沒啟用（資料庫待更新），這次沒有存');
            } else {
                state.checks[caseKey] = prev;
                flash('沒有存成功：' + ((r && r.error) || '未知錯誤'));
            }
        } catch (e) {
            state.checks[caseKey] = prev;
            flash('沒有存成功：' + ((e && e.message) || e));
        }
    }

    function csvCell(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
    function downloadCsv() {
        var list = visibleList();
        var rows = [['處別', '處長', '類型', '租賃地址', '房東', '房客', '起租日', '迄日', '媒合編號']
            .concat(FIELDS.map(function (f) { return f.label; })).concat(['狀態'])];
        list.forEach(function (c) {
            var k = checkOf(c);
            rows.push([canon(c.office), c.manager, c.kind, c.address, c.landlordName, c.tenantName,
                roc(c.leaseStart), roc(c.leaseEnd), (c.matchNos || []).join(' ')]
                .concat(FIELDS.map(function (f) { return k[f.key] ? '是' : '否'; }))
                .concat([doneCount(c) === TOTAL ? '可移交' : '缺 ' + (TOTAL - doneCount(c)) + ' 項']));
        });
        var blob = new Blob(['\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = '處長代管案件移轉清單.csv';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }

    /* ---------- 事件 ---------- */
    function bind() {
        var root = $('bze-root');
        if (!root || root.__bzeBound) return;
        root.__bzeBound = true;
        root.addEventListener('change', function (e) {
            var t = e.target;
            if (t.matches('[data-bze-who]')) { state.who = t.value; render(); return; }
            if (t.matches('[data-bze-open]')) { state.onlyOpen = t.checked; render(); return; }
            if (t.matches('[data-bze-expired]')) { state.hideExpired = t.checked; render(); return; }
            if (t.matches('[data-bze-case]')) {
                toggle(t.getAttribute('data-bze-case'), t.getAttribute('data-bze-mgr'), t.getAttribute('data-bze-field'), t.checked);
            }
        });
        root.addEventListener('input', function (e) {
            if (e.target.matches('[data-bze-q]')) {
                state.q = e.target.value;
                var pos = e.target.selectionStart;
                render();
                var el = root.querySelector('[data-bze-q]');
                if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (err) { /* ignore */ } }
            }
        });
        root.addEventListener('click', function (e) {
            var b = e.target.closest('[data-bze]');
            if (!b) return;
            var act = b.getAttribute('data-bze');
            if (act === 'reload') load(true);
            else if (act === 'csv') downloadCsv();
        });
    }

    function onShow() {
        bind();
        /* 剛載入過（10 分鐘內）就不重打；要最新按「重新讀取」 */
        if (state.loadedAt && Date.now() - state.loadedAt < 10 * 60 * 1000) { render(); return; }
        load(false);
    }

    global.BizEscrowHandover = { onShow: onShow };
})(window);
