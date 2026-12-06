/* 租管師專區：AI催收系統（只留「營運總覽」「案件明細」，只看業務支援管理部）
 * 資料來源：星鴻呆帳資料 API（skyfun-arrears-rpa 的 /data/latest.json），用工具箱登入 token 讀取；
 * 取回全部明細後，只留「代管營業處＝業務支援管理部」的資料。抓不到就顯示「無資料」，不補數字。
 * 版面與判斷邏輯對照 https://dahwork123-hash.github.io/skyfun-arrears-dashboard/ ；不含 AI 撥打、家訪單、存證信函、匯入 Excel。
 * 不顯示承租人電話。 */
(function (global) {
    'use strict';

    var RPA_BASE = String(global.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');
    var SCOPE_OFFICE = '業務支援管理部';
    var RELOAD_MS = 5 * 60 * 1000;

    var ALERTS = [
        { key: '1', label: '1～6天', short: '初期', min: 1, max: 6, cls: 'a1' },
        { key: '7', label: '7～13天', short: '7天警示', min: 7, max: 13, cls: 'a7' },
        { key: '14', label: '14～29天', short: '14天警示', min: 14, max: 29, cls: 'a14' },
        { key: '30', label: '30天以上', short: '30天警示', min: 30, max: Infinity, cls: 'a30' }
    ];
    var STAGE = {
        1: { label: '一｜LINE催繳', cls: 's1', range: '逾期 1～3 天' },
        2: { label: '二｜AI電話', cls: 's2', range: '逾期 4～7 天' },
        3: { label: '三｜家訪貼單', cls: 's3', range: '逾期 8～14 天' },
        4: { label: '四｜存證信函', cls: 's4', range: '逾期 15 天以上' }
    };
    var FILTER_DEFS = [
        ['risk', '風險程度'],
        ['stage', '催收階段'],
        ['alert', '遲繳級距'],
        ['status', '催收狀態'],
        ['city', '物件縣市']
    ];

    var state = {
        mounted: false,
        loading: false,
        loadedAt: 0,
        error: '',
        cases: [],
        lineTotal: 0,
        meta: {},
        view: 'overview',
        filters: emptyFilters(),
        sort: { key: 'maxDays', dir: 'desc' },
        page: 1,
        pageSize: 40,
        currentId: ''
    };

    function emptyFilters() {
        return { q: '', risk: [], stage: [], alert: [], status: [], city: [] };
    }

    function $(id) { return document.getElementById(id); }
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function fmt(n) { return Number(n || 0).toLocaleString('zh-TW'); }
    function money(n) { return '$' + fmt(Math.round(Number(n || 0))); }
    function num(v) {
        var n = Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, ''));
        return isFinite(n) ? n : 0;
    }
    function sum(rows, key) {
        return rows.reduce(function (s, r) { return s + Number(r[key || 'amount'] || 0); }, 0);
    }
    function uniq(arr) {
        var seen = {};
        return arr.filter(function (x) { if (!x || seen[x]) return false; seen[x] = 1; return true; })
            .sort(function (a, b) { return String(a).localeCompare(String(b), 'zh-Hant', { numeric: true }); });
    }
    function auth() { return global.skyfunAuth; }
    function token() {
        try { return (auth() && auth().getToken && auth().getToken()) || ''; }
        catch (e) { return ''; }
    }

    /* 民國或西元日期字串 → Date；失敗回 null */
    function parseRoc(v) {
        if (v instanceof Date && !isNaN(v)) return v;
        var s = String(v == null ? '' : v).trim().replace(/[.\-]/g, '/');
        var m = s.match(/^(\d{2,4})\/(\d{1,2})\/(\d{1,2})/);
        if (!m) return null;
        var y = +m[1];
        if (y < 1911) y += 1911;
        var d = new Date(y, +m[2] - 1, +m[3]);
        return isNaN(d) ? null : d;
    }
    function fmtDate(v) {
        if (!v) return '—';
        var d = parseRoc(v);
        if (!d) return esc(String(v));
        return d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');
    }

    function alertOf(days) {
        for (var i = 0; i < ALERTS.length; i++) {
            if (days >= ALERTS[i].min && days <= ALERTS[i].max) return ALERTS[i];
        }
        return ALERTS[0];
    }
    function stageOf(days) {
        var d = Number(days) || 0;
        if (d <= 3) return 1;
        if (d <= 7) return 2;
        if (d <= 14) return 3;
        return 4;
    }
    function inferRisk(c) {
        var blob = (c.note || '') + (c.status || '');
        if (c.maxDays >= 15 || /法務|拒繳|消極|未接|失聯/.test(blob)) return '高';
        if (c.maxDays >= 8) return '中';
        if (c.maxDays >= 4) return '低';
        return '';
    }
    function pickCaseNote(lines) {
        var notes = lines.map(function (l) { return String(l.note || '').trim(); }).filter(Boolean);
        if (!notes.length) return '';
        var primary = notes.filter(function (n) { return !/^同上/.test(n); });
        var pool = primary.length ? primary : notes;
        return pool.slice().sort(function (a, b) { return b.length - a.length; })[0];
    }

    /* 同一個媒合編號的多筆應收明細合成一個案件 */
    function buildCases(lines) {
        var map = {};
        var order = [];
        lines.forEach(function (l) {
            var c = map[l.caseId];
            if (!c) {
                c = map[l.caseId] = {
                    caseId: l.caseId, office: l.office, staff: l.staff, city: l.city, type: l.type,
                    address: l.address, tenant: l.tenant, leaseStart: '', leaseEnd: '',
                    lines: [], amount: 0, maxDays: 0, statuses: [], notes: []
                };
                order.push(l.caseId);
            }
            c.lines.push(l);
            c.amount += l.arrears;
            c.maxDays = Math.max(c.maxDays, l.days);
            if (l.status && c.statuses.indexOf(l.status) < 0) c.statuses.push(l.status);
            if (l.note && c.notes.indexOf(l.note) < 0) c.notes.push(l.note);
            if (l.leaseStart && !c.leaseStart) c.leaseStart = l.leaseStart;
            if (l.leaseEnd && !c.leaseEnd) c.leaseEnd = l.leaseEnd;
        });
        return order.map(function (id) {
            var c = map[id];
            var note = pickCaseNote(c.lines) || c.notes.join('｜');
            var lastLine = note ? (note.split('\n').filter(Boolean).pop() || note.slice(0, 80)) : '';
            c.status = c.statuses.join('、');
            c.note = note;
            c.memo = lastLine;
            c.lineCount = c.lines.length;
            c.alert = alertOf(c.maxDays);
            c.stage = stageOf(c.maxDays);
            c.risk = inferRisk(c);
            c.search = [c.caseId, c.office, c.staff, c.city, c.type, c.address, c.tenant, c.leaseStart, c.leaseEnd,
                c.statuses.join(' '), c.notes.join(' '), c.risk, STAGE[c.stage].label].join(' ').toLowerCase();
            return c;
        });
    }

    function inferAsOf(lines) {
        var counts = {};
        lines.forEach(function (l) {
            if (!l.dueDate) return;
            var d = new Date(l.dueDate);
            d.setDate(d.getDate() + l.days);
            var k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            counts[k] = (counts[k] || 0) + 1;
        });
        var best = '';
        Object.keys(counts).forEach(function (k) { if (!best || counts[k] > counts[best]) best = k; });
        return best;
    }

    function applyPayload(payload) {
        var all = Array.isArray(payload.lines) ? payload.lines : [];
        var lines = all
            .filter(function (l) { return String(l.office || '').trim() === SCOPE_OFFICE; })
            .map(function (l) {
                var days = Math.max(1, num(l.days));
                return {
                    caseId: String(l.caseId || '').trim(),
                    status: String(l.status || '').trim(),
                    type: String(l.type || '').trim(),
                    city: String(l.city || '').trim(),
                    address: String(l.address || '').trim(),
                    days: days,
                    dueRaw: String(l.dueRaw || l.dueDate || '').trim(),
                    dueDate: parseRoc(l.dueDate || l.dueRaw),
                    rent: num(l.rent),
                    receivable: num(l.receivable),
                    paidDate: String(l.paidDate || '').trim(),
                    paid: num(l.paid),
                    arrears: num(l.arrears),
                    tenant: String(l.tenant || '').trim(),
                    office: SCOPE_OFFICE,
                    staff: String(l.staff || '').trim() || '未填代管人員',
                    note: String(l.note || '').trim(),
                    leaseStart: String(l.leaseStart || '').trim(),
                    leaseEnd: String(l.leaseEnd || '').trim()
                };
            })
            .filter(function (l) { return l.caseId; });
        state.cases = buildCases(lines);
        state.lineTotal = lines.length;
        state.meta = {
            file: payload.sourceFile || '星鴻系統 RPA',
            asOf: payload.asOf || inferAsOf(lines),
            syncedAt: payload.syncedAt ? new Date(payload.syncedAt).toLocaleString('zh-TW') : '',
            allLines: all.length
        };
    }

    async function load(force) {
        if (state.loading) return;
        var t = token();
        if (!t) {
            state.error = '請先登入工具箱後再使用。';
            render();
            return;
        }
        state.loading = true;
        state.error = '';
        setRefreshing(true);
        try {
            var res = await fetch(RPA_BASE + '/data/latest.json?t=' + Date.now(), { headers: { 'X-Skyfun-Session': t } });
            if (res.status === 401 || res.status === 403) throw new Error('登入已失效，請重新登入工具箱');
            if (!res.ok) throw new Error('資料服務回應 HTTP ' + res.status);
            var payload = await res.json();
            if (payload && payload.ok === false) throw new Error(payload.error || '資料服務回傳失敗');
            applyPayload(payload || {});
            state.loadedAt = Date.now();
            state.page = 1;
        } catch (e) {
            state.error = (e && e.message) ? e.message : String(e);
            if (!state.cases.length) state.loadedAt = 0;
        } finally {
            state.loading = false;
            setRefreshing(false);
            buildFilters();
            render();
        }
    }

    function setRefreshing(on) {
        var btn = $('rma-btn-refresh');
        if (!btn) return;
        btn.disabled = !!on;
        btn.textContent = on ? '載入中…' : '↻ 重新載入';
    }

    /* ---------- 篩選 ---------- */
    function filtered() {
        var f = state.filters;
        var q = f.q.toLowerCase();
        return state.cases.filter(function (c) {
            if (q && c.search.indexOf(q) < 0) return false;
            if (f.risk.length && !(f.risk.indexOf(c.risk) >= 0 || (f.risk.indexOf('') >= 0 && !c.risk))) return false;
            if (f.stage.length && f.stage.indexOf(String(c.stage)) < 0) return false;
            if (f.alert.length && f.alert.indexOf(c.alert.key) < 0) return false;
            if (f.status.length && !c.statuses.some(function (s) { return f.status.indexOf(s) >= 0; })) return false;
            if (f.city.length && f.city.indexOf(c.city) < 0) return false;
            return true;
        });
    }
    function optionsFor(key) {
        if (key === 'alert') return ALERTS.map(function (a) { return a.key; });
        if (key === 'stage') return ['1', '2', '3', '4'];
        if (key === 'risk') return ['高', '中', '低', ''];
        if (key === 'status') return uniq([].concat.apply([], state.cases.map(function (c) { return c.statuses; })));
        return uniq(state.cases.map(function (c) { return c.city; }));
    }
    function labelOption(key, v) {
        if (key === 'alert') { var a = ALERTS.filter(function (x) { return x.key === v; })[0]; return a ? a.label : v; }
        if (key === 'stage') return STAGE[v] ? STAGE[v].label : v;
        if (key === 'risk') return v || '未標';
        return v;
    }
    function buildFilters() {
        var host = $('rma-filter-groups');
        if (!host) return;
        host.innerHTML = FILTER_DEFS.map(function (d) {
            var key = d[0];
            var opts = optionsFor(key);
            if (!opts.length) return '';
            return '<div class="rma-fgroup"><div class="rma-flabel"><span>' + d[1] + '</span><span>' +
                (state.filters[key].length || '全部') + '</span></div><div class="rma-pills">' +
                opts.map(function (v) {
                    var on = state.filters[key].indexOf(v) >= 0;
                    return '<button type="button" class="rma-pill' + (on ? ' is-active' : '') + '" data-rma-filter="' + key +
                        '" data-rma-value="' + esc(v) + '">' + esc(labelOption(key, v)) + '</button>';
                }).join('') + '</div></div>';
        }).join('');
    }
    function toggleFilter(key, value) {
        var a = state.filters[key];
        var i = a.indexOf(value);
        if (i >= 0) a.splice(i, 1); else a.push(value);
        state.page = 1;
        buildFilters();
        render();
    }
    function clearFilters() {
        state.filters = emptyFilters();
        var q = $('rma-query');
        if (q) q.value = '';
        state.page = 1;
        buildFilters();
        render();
    }
    function scopeText() {
        var tags = [];
        FILTER_DEFS.forEach(function (d) {
            var vals = state.filters[d[0]];
            if (vals.length) tags.push(d[1] + '：' + vals.map(function (v) { return labelOption(d[0], v); }).join('、'));
        });
        if (state.filters.q) tags.push('關鍵字：' + state.filters.q);
        return tags.length ? tags.join('｜') : '目前範圍：業務支援管理部所有有效呆帳';
    }

    /* ---------- 畫面 ---------- */
    function riskBadge(c) {
        if (!c.risk) return '<span class="rma-muted">—</span>';
        return '<span class="rma-risk rma-risk--' + (c.risk === '高' ? 'high' : c.risk === '中' ? 'mid' : 'low') + '">' + esc(c.risk) + '</span>';
    }
    function stageBadge(c) {
        var st = STAGE[c.stage] || STAGE[1];
        return '<span class="rma-badge rma-badge--' + st.cls + '" title="' + esc(st.range) + '">' + esc(st.label) + '</span>';
    }
    function alertBadge(c) {
        return '<span class="rma-alert-tag rma-alert-tag--' + c.alert.cls + '">' + esc(c.alert.short) + '</span>';
    }

    function renderOverview(rows) {
        var a7 = rows.filter(function (c) { return c.maxDays >= 7; });
        var a14 = rows.filter(function (c) { return c.maxDays >= 14; });
        var a30 = rows.filter(function (c) { return c.maxDays >= 30; });
        var priority = rows.slice().sort(function (a, b) { return b.maxDays - a.maxDays || b.amount - a.amount; }).slice(0, 10);
        var kpis = [
            ['有效呆帳案件', fmt(rows.length), fmt(sum(rows, 'lineCount')) + ' 筆應收明細', '', ''],
            ['欠款總金額', money(sum(rows)), '依公司檔「欠款金額」', '', ''],
            ['7天以上案件', fmt(a7.length), money(sum(a7)), '7', 'amber'],
            ['14天以上案件', fmt(a14.length), money(sum(a14)), '14', 'orange'],
            ['30天以上案件', fmt(a30.length), money(sum(a30)), '30', 'red']
        ];
        var kpiHtml = kpis.map(function (k, i) {
            return '<button type="button" class="rma-kpi rma-kpi--' + (['blue', 'teal', 'amber', 'orange', 'red'][i]) + '" data-rma-drill="' + (k[3] || 'all') + '">' +
                '<span class="rma-kpi-label">' + k[0] + '</span><span class="rma-kpi-value">' + k[1] + '</span><span class="rma-kpi-sub">' + k[2] + '</span></button>';
        }).join('');
        var alertHtml = ALERTS.map(function (a) {
            var x = rows.filter(function (c) { return c.alert.key === a.key; });
            return '<button type="button" class="rma-alert-card rma-alert-card--' + a.cls + '" data-rma-exact="' + a.key + '"><small>' + a.label +
                '</small><b>' + fmt(x.length) + ' 案</b><span>' + money(sum(x)) + '</span></button>';
        }).join('');
        var stageHtml = [1, 2, 3, 4].map(function (k) {
            var x = rows.filter(function (c) { return c.stage === k; });
            return '<div class="rma-stage-row"><div><b>' + esc(STAGE[k].label) + '</b><small>' + esc(STAGE[k].range) + '｜' + fmt(x.length) + ' 案</small></div><strong>' + money(sum(x)) + '</strong></div>';
        }).join('');
        var prioRows = priority.map(function (c) {
            return '<tr class="rma-click" data-rma-case="' + esc(c.caseId) + '"><td class="rma-left">' + alertBadge(c) + '</td><td>' + fmt(c.maxDays) + ' 天</td>' +
                '<td class="rma-left">' + esc(c.tenant || '—') + '</td><td class="rma-amount">' + money(c.amount) + '</td>' +
                '<td class="rma-left">' + esc(c.address) + '</td><td>' + fmt(c.lineCount) + '</td></tr>';
        }).join('') || '<tr><td colspan="6" class="rma-empty">沒有符合條件的案件</td></tr>';
        return '<div class="rma-kpis">' + kpiHtml + '</div>' +
            '<div class="rma-grid2"><section class="rma-panel"><div class="rma-panel-hd"><h3>遲繳警示帶</h3><p>點擊級距查看案件，案件以最長欠租天數分類</p></div><div class="rma-panel-body"><div class="rma-alert-grid">' + alertHtml + '</div></div></section>' +
            '<section class="rma-panel"><div class="rma-panel-hd"><h3>催收階段分布</h3><p>依最長欠租天數對應階段</p></div><div class="rma-panel-body">' + stageHtml + '</div></section></div>' +
            '<section class="rma-panel"><div class="rma-panel-hd"><h3>優先追蹤</h3><p>依最長欠租天數、欠款金額排序前 10 案；點案件查看完整應收明細</p></div>' +
            '<div class="rma-table-wrap"><table class="rma-table"><thead><tr><th class="rma-left">警示</th><th>欠租天數</th><th class="rma-left">承租人</th><th>欠款金額</th><th class="rma-left">租賃地址</th><th>應收筆數</th></tr></thead><tbody>' + prioRows + '</tbody></table></div></section>';
    }

    var COLS = [
        { key: 'risk', label: '風險', sort: 'risk', cell: function (c) { return riskBadge(c); } },
        { key: 'stage', label: '階段', sort: 'stage', cell: function (c) { return stageBadge(c); } },
        { key: 'days', label: '欠租天數', sort: 'maxDays', num: true, cell: function (c) { return fmt(c.maxDays) + ' 天'; } },
        { key: 'amount', label: '欠款', sort: 'amount', num: true, cls: 'rma-amount', cell: function (c) { return money(c.amount); } },
        { key: 'leaseStart', label: '合約起租', sort: 'leaseStart', cell: function (c) { return fmtDate(c.leaseStart); } },
        { key: 'leaseEnd', label: '迄日', sort: 'leaseEnd', cell: function (c) { return fmtDate(c.leaseEnd); } },
        { key: 'tenant', label: '承租人', sort: 'tenant', cell: function (c) { return esc(c.tenant || '—'); } },
        { key: 'address', label: '租賃地址', cell: function (c) { return '<span class="rma-ellipsis" title="' + esc(c.address) + '">' + esc(c.address) + '</span>'; } },
        { key: 'status', label: '催收狀態', sort: 'status', cell: function (c) { return esc(c.status || '—'); } },
        { key: 'memo', label: '備註', cell: function (c) { return c.memo ? '<span class="rma-ellipsis" title="' + esc(c.memo) + '">' + esc(c.memo) + '</span>' : '<span class="rma-muted">—</span>'; } }
    ];

    function sortedRows(rows) {
        var s = state.sort;
        var mul = s.dir === 'asc' ? 1 : -1;
        return rows.slice().sort(function (a, b) {
            var av = a[s.key];
            var bv = b[s.key];
            var c;
            if (typeof av === 'string' || typeof bv === 'string') c = String(av || '').localeCompare(String(bv || ''), 'zh-Hant', { numeric: true });
            else c = (Number(av) || 0) - (Number(bv) || 0);
            if (s.key === 'risk') c = riskRank(a.risk) - riskRank(b.risk);
            return c * mul || String(a.caseId).localeCompare(String(b.caseId), 'zh-Hant');
        });
    }
    function riskRank(r) { return r === '高' ? 3 : r === '中' ? 2 : r === '低' ? 1 : 0; }

    function pagerHtml(pages) {
        var start = Math.max(1, Math.min(pages - 8, state.page - 4));
        var out = '';
        for (var i = 0; i < Math.min(pages, 9); i++) {
            var p = start + i;
            out += '<button type="button" class="' + (p === state.page ? 'is-active' : '') + '" data-rma-page="' + p + '">' + p + '</button>';
        }
        return out;
    }

    function renderCases(rows) {
        var sorted = sortedRows(rows);
        var pages = Math.max(1, Math.ceil(sorted.length / state.pageSize));
        state.page = Math.min(state.page, pages);
        var slice = sorted.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
        var head = COLS.map(function (col) {
            if (!col.sort) return '<th class="rma-left">' + col.label + '</th>';
            var mark = state.sort.key === col.sort ? (state.sort.dir === 'asc' ? '▲' : '▼') : '';
            return '<th class="rma-sortable' + (col.num ? '' : ' rma-left') + '" data-rma-sort="' + col.sort + '">' + col.label + ' <span class="rma-sort">' + mark + '</span></th>';
        }).join('');
        var body = slice.map(function (c) {
            return '<tr class="rma-click" data-rma-case="' + esc(c.caseId) + '">' + COLS.map(function (col) {
                return '<td class="' + (col.num ? 'rma-num ' : 'rma-left ') + (col.cls || '') + '">' + col.cell(c) + '</td>';
            }).join('') + '</tr>';
        }).join('') || '<tr><td colspan="' + COLS.length + '" class="rma-empty">沒有符合條件的案件</td></tr>';
        return '<div class="rma-view-head"><div><h3>呆帳案件明細</h3><p>點案件查看完整應收明細</p></div>' +
            '<div class="rma-strip"><span>' + fmt(rows.length) + ' 案</span><span>' + money(sum(rows)) + '</span><span>第 ' + state.page + '/' + pages + ' 頁</span></div></div>' +
            '<div class="rma-table-wrap rma-cases-wrap"><table class="rma-table rma-cases-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
            '<div class="rma-pager">' + pagerHtml(pages) + '</div>';
    }

    function render() {
        var root = $('rma-root');
        if (!root) return;
        var meta = $('rma-meta');
        var viewBox = $('rma-view');
        var scope = $('rma-scope');
        if (!viewBox) return;

        if (state.error && !state.cases.length) {
            if (meta) meta.textContent = '無資料';
            if (scope) scope.innerHTML = '';
            viewBox.innerHTML = '<div class="rma-note rma-note--err">' + esc(state.error) + '</div>';
            return;
        }
        if (!state.loadedAt && state.loading) {
            if (meta) meta.textContent = '正在載入資料…';
            viewBox.innerHTML = '<div class="rma-note">正在向星鴻載入呆帳資料…</div>';
            return;
        }
        if (!state.loadedAt) {
            viewBox.innerHTML = '';
            return;
        }
        if (meta) {
            meta.textContent = '資料基準 ' + (state.meta.asOf || '—') + '｜' + state.meta.file + (state.meta.syncedAt ? '｜同步 ' + state.meta.syncedAt : '') +
                (state.error ? '｜本次重新載入失敗，顯示上次資料：' + state.error : '');
        }
        if (!state.cases.length) {
            if (scope) scope.innerHTML = '';
            viewBox.innerHTML = '<div class="rma-note">目前沒有業務支援管理部的呆帳案件（無資料）。</div>';
            return;
        }
        var rows = filtered();
        if (scope) {
            scope.innerHTML = '<b>◎</b><span>' + esc(scopeText()) + '｜' + fmt(rows.length) + ' 案／' + fmt(sum(rows, 'lineCount')) + ' 筆明細／' + money(sum(rows)) + '</span>';
        }
        viewBox.innerHTML = state.view === 'cases' ? renderCases(rows) : renderOverview(rows);
    }

    function switchView(view) {
        state.view = view === 'cases' ? 'cases' : 'overview';
        Array.prototype.forEach.call(document.querySelectorAll('#page-rentmanager-arrears [data-rma-view]'), function (b) {
            var on = b.getAttribute('data-rma-view') === state.view;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        render();
    }
    function openCases() { switchView('cases'); }

    /* ---------- 案件明細視窗 ---------- */
    function showDetail(id) {
        var c = state.cases.filter(function (x) { return x.caseId === id; })[0];
        var box = $('rma-modal');
        if (!c || !box) return;
        state.currentId = id;
        $('rma-modal-title').textContent = c.caseId;
        var facts = [
            ['風險程度', riskBadge(c)], ['催收階段', stageBadge(c)], ['欠租天數', fmt(c.maxDays) + ' 天'], ['遲繳級距', alertBadge(c)],
            ['合約起租', fmtDate(c.leaseStart)], ['迄日', fmtDate(c.leaseEnd)], ['營業處', esc(c.office)], ['代管人員', esc(c.staff)],
            ['承租人', esc(c.tenant || '—')], ['委託類型', esc(c.type || '—')], ['欠款金額', '<b class="rma-amount">' + money(c.amount) + '</b>'], ['催收狀態', esc(c.status || '—')],
            ['物件縣市', esc(c.city || '—')], ['應收筆數', fmt(c.lineCount)]
        ];
        var grid = facts.map(function (f) { return '<div><small>' + f[0] + '</small><b>' + f[1] + '</b></div>'; }).join('');
        var lineRows = c.lines.slice().sort(function (a, b) { return b.days - a.days; }).map(function (l) {
            return '<tr><td>' + fmt(l.days) + '</td><td>' + esc(l.dueRaw) + '</td><td>' + money(l.rent) + '</td><td>' + money(l.receivable) + '</td><td>' +
                esc(l.paidDate || '—') + '</td><td>' + money(l.paid) + '</td><td class="rma-amount">' + money(l.arrears) + '</td>' +
                '<td class="rma-left">' + esc(l.status) + '</td><td class="rma-left">' + esc(l.note || '—') + '</td></tr>';
        }).join('');
        $('rma-modal-body').innerHTML = '<div class="rma-detail-grid">' + grid +
            '<div class="rma-span2"><small>租賃地址</small><b>' + esc(c.address) + '</b></div>' +
            '<div class="rma-span2"><small>備註（星鴻最新一筆）</small><b>' + esc(c.memo || '—') + '</b></div></div>' +
            '<section class="rma-panel"><div class="rma-panel-hd"><h3>應收明細｜' + c.lineCount + ' 筆</h3></div><div class="rma-table-wrap"><table class="rma-table"><thead><tr>' +
            '<th>欠租天數</th><th>應收款日</th><th>租金</th><th>應收金額</th><th>實收款日</th><th>實收金額</th><th>欠款金額</th><th class="rma-left">催收狀態</th><th class="rma-left">催收備註</th>' +
            '</tr></thead><tbody>' + lineRows + '</tbody></table></div></section>';
        box.classList.remove('hidden');
        document.body.classList.add('rma-modal-open');
    }
    function closeDetail() {
        var box = $('rma-modal');
        if (box) box.classList.add('hidden');
        document.body.classList.remove('rma-modal-open');
        state.currentId = '';
    }
    function copyDetail() {
        var c = state.cases.filter(function (x) { return x.caseId === state.currentId; })[0];
        if (!c) return;
        var text = ['【呆帳案件追蹤】', '• 媒合編號：' + c.caseId, '• 營業處：' + c.office, '• 租客：' + (c.tenant || '未填'),
            '• 欠租天數：' + fmt(c.maxDays) + ' 天', '• 欠款金額：' + money(c.amount)].join('\n');
        var done = function () { flash('已複製'); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, done);
        else {
            var ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch (e) { /* 略 */ }
            ta.remove();
            done();
        }
    }
    function flash(msg) {
        var el = $('rma-flash');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('is-show');
        setTimeout(function () { el.classList.remove('is-show'); }, 1800);
    }

    /* ---------- 事件與進入頁面 ---------- */
    function mount() {
        if (state.mounted) return;
        var page = $('page-rentmanager-arrears');
        if (!page) return;
        state.mounted = true;

        page.addEventListener('click', function (e) {
            var t = e.target;
            var v = t.closest && t.closest('[data-rma-view]');
            if (v) { switchView(v.getAttribute('data-rma-view')); return; }
            var f = t.closest && t.closest('[data-rma-filter]');
            if (f) { toggleFilter(f.getAttribute('data-rma-filter'), f.getAttribute('data-rma-value')); return; }
            if (t.closest && t.closest('#rma-btn-clear')) { clearFilters(); return; }
            if (t.closest && t.closest('#rma-btn-refresh')) { load(true); return; }
            var d = t.closest && t.closest('[data-rma-drill]');
            if (d) {
                var k = d.getAttribute('data-rma-drill');
                state.filters.alert = k === 'all' ? [] : ALERTS.filter(function (a) { return a.min >= +k; }).map(function (a) { return a.key; });
                state.page = 1;
                buildFilters();
                openCases();
                return;
            }
            var ex = t.closest && t.closest('[data-rma-exact]');
            if (ex) { state.filters.alert = [ex.getAttribute('data-rma-exact')]; state.page = 1; buildFilters(); openCases(); return; }
            var s = t.closest && t.closest('[data-rma-sort]');
            if (s) {
                var key = s.getAttribute('data-rma-sort');
                state.sort = state.sort.key === key
                    ? { key: key, dir: state.sort.dir === 'asc' ? 'desc' : 'asc' }
                    : { key: key, dir: ['tenant', 'status', 'leaseStart', 'leaseEnd'].indexOf(key) >= 0 ? 'asc' : 'desc' };
                render();
                return;
            }
            var p = t.closest && t.closest('[data-rma-page]');
            if (p) { state.page = +p.getAttribute('data-rma-page') || 1; render(); return; }
            var cs = t.closest && t.closest('[data-rma-case]');
            if (cs) { showDetail(cs.getAttribute('data-rma-case')); return; }
            if (t.closest && t.closest('#rma-modal-close')) { closeDetail(); return; }
            if (t.closest && t.closest('#rma-modal-copy')) { copyDetail(); return; }
            if (t.id === 'rma-modal') closeDetail();
        });
        var q = $('rma-query');
        if (q) {
            q.addEventListener('input', function () {
                state.filters.q = q.value.trim();
                state.page = 1;
                render();
            });
        }
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && state.currentId) closeDetail();
        });
        buildFilters();
        switchView('overview');
    }

    function onShow() {
        mount();
        if (!state.loadedAt || Date.now() - state.loadedAt > RELOAD_MS) load(false);
        else render();
    }

    global.RentmgrArrears = { onShow: onShow };
})(window);
