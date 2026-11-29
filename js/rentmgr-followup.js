/* 租管師專區：修繕系統綁定率 */
(function (global) {
    'use strict';

    var REGION_ORDER = { '北區': 1, '中區': 2, '南區': 3 };

    var state = {
        category: '',
        owner: '',
        list: 'unbound',
        q: '',
        sortKey: '',
        sortDir: 'asc'
    };

    function data() {
        return global.RentmgrFollowupData || { items: [], counts: {}, note: '', updatedAt: '' };
    }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function roleLabel(role) {
        if (role === '東') return '房東';
        if (role === '客') return '房客';
        return role || '—';
    }

    function itemsFiltered() {
        var all = data().items || [];
        var cat = state.category;
        var owner = state.owner;
        var q = String(state.q || '').trim().toLowerCase();
        return all.filter(function (it) {
            if (cat && it.category !== cat) return false;
            if (owner && it.owner !== owner) return false;
            if (!q) return true;
            var hay = [it.address, it.name, it.owner, it.ownerName, it.renewStatus, it.reviewStatus, it.serviceNote, it.renewNote, it.caseHandler, it.leaseTerm]
                .map(function (x) { return x == null ? '' : String(x); })
                .join(' ')
                .toLowerCase();
            return hay.indexOf(q) !== -1;
        });
    }

    function rateOf(list, field) {
        var total = list.length;
        var yes = 0, no = 0, blank = 0, other = 0;
        list.forEach(function (it) {
            var v = it[field];
            if (v === 'yes') yes += 1;
            else if (v === 'no') no += 1;
            else if (v === 'other') other += 1;
            else blank += 1;
        });
        var pct = total ? Math.round((yes * 1000) / total) / 10 : 0;
        if (pct === Math.floor(pct)) pct = Math.floor(pct);
        return { total: total, yes: yes, no: no, blank: blank, other: other, pct: pct };
    }

    function barClass(pct) {
        if (pct <= 0) return 'is-zero is-low';
        if (pct < 40) return 'is-low';
        if (pct < 70) return 'is-mid';
        return '';
    }

    function uniqueOwners(list) {
        var map = {};
        (list || data().items || []).forEach(function (it) {
            if (!it.owner || map[it.owner]) return;
            map[it.owner] = { owner: it.owner, region: it.region || '', ownerName: it.ownerName || it.owner };
        });
        return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) {
            var ra = REGION_ORDER[a.region] || 9;
            var rb = REGION_ORDER[b.region] || 9;
            if (ra !== rb) return ra - rb;
            return String(a.ownerName).localeCompare(String(b.ownerName), 'zh-Hant');
        });
    }

    function uniqueCategories(list) {
        var set = {};
        (list || []).forEach(function (it) {
            if (it.category) set[it.category] = true;
        });
        return Object.keys(set);
    }

    function bindList(list) {
        if (state.list === 'bound') return list.filter(function (it) { return it.repair === 'yes'; });
        if (state.list === 'all') return list;
        return list.filter(function (it) { return it.repair !== 'yes'; });
    }

    function renderFilters() {
        var cats = uniqueCategories(data().items || []);
        var owners = uniqueOwners(data().items);
        var catOpts = ['<option value="">全部類別</option>'].concat(cats.map(function (c) {
            return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
        })).join('');
        var ownerOpts = ['<option value="">全部負責人</option>'].concat(owners.map(function (o) {
            return '<option value="' + esc(o.owner) + '"' + (state.owner === o.owner ? ' selected' : '') + '>' + esc(o.owner) + '</option>';
        })).join('');
        return (
            '<div class="rmf-filters">' +
                '<select data-rmf="category" aria-label="類別">' + catOpts + '</select>' +
                '<select data-rmf="owner" aria-label="負責人">' + ownerOpts + '</select>' +
                '<input type="search" data-rmf="q" value="' + esc(state.q) + '" placeholder="搜尋地址、姓名、狀態、備註" aria-label="搜尋" />' +
            '</div>'
        );
    }

    function renderOwnerCards(list) {
        var groups = uniqueOwners(list);
        if (!groups.length) return '';
        var html = '<div class="rmf-owners">';
        groups.forEach(function (g) {
            var sub = list.filter(function (it) { return it.owner === g.owner; });
            var r = rateOf(sub, 'repair');
            var active = state.owner === g.owner ? ' is-active' : '';
            html += (
                '<button type="button" class="rmf-owner' + active + '" data-rmf-owner="' + esc(g.owner) + '">' +
                    '<div class="rmf-owner-top">' +
                        '<div class="rmf-owner-name">' +
                            (g.region ? '<span class="rmf-owner-region">' + esc(g.region) + '</span>' : '') +
                            esc(g.ownerName) +
                        '</div>' +
                        '<div class="rmf-owner-rate">' + r.pct + '%</div>' +
                    '</div>' +
                    '<div class="rmf-bar ' + barClass(r.pct) + '"><span style="width:' + r.pct + '%"></span></div>' +
                    '<div class="rmf-owner-meta">已綁定 ' + r.yes + '／共 ' + r.total +
                        (r.blank ? '　未填 ' + r.blank : '') +
                        (r.no ? '　否 ' + r.no : '') +
                    '</div>' +
                '</button>'
            );
        });
        html += '</div>';
        return html;
    }


    function leaseDateKey(term) {
        var s = String(term == null ? '' : term).trim();
        if (!s) return [99999999, 99999999];
        var parts = s.split(/[–—−‒―~～至到\-]/);
        function one(p) {
            var m = String(p || '').trim().match(/(\d{2,4})\s*[./\-年]\s*(\d{1,2})\s*[./\-月]\s*(\d{1,2})/);
            if (!m) return null;
            var y = Number(m[1]);
            if (y < 1911) y += 1911;
            var mo = Number(m[2]);
            var d = Number(m[3]);
            if (!y || !mo || !d) return null;
            return y * 10000 + mo * 100 + d;
        }
        var start = one(parts[0]);
        var end = one(parts[1] || '') || start;
        if (start == null) return [99999999, 99999999];
        return [start, end || start];
    }

    function sortValue(it, key) {
        if (key === 'leaseTerm') return leaseDateKey(it.leaseTerm);
        if (key === 'renew') return [String(it.renewStatus || ''), String(it.reviewStatus || '')];
        if (key === 'note') return [String(it.serviceNote || ''), String(it.renewNote || '')];
        if (key === 'name') return String(it.name || '');
        if (key === 'owner') return String(it.owner || '');
        if (key === 'address') return String(it.address || '');
        if (key === 'category') return String(it.category || '');
        return '';
    }

    function cmpVal(a, b) {
        if (a instanceof Array && b instanceof Array) {
            for (var i = 0; i < Math.max(a.length, b.length); i++) {
                var c = cmpVal(a[i], b[i]);
                if (c) return c;
            }
            return 0;
        }
        if (typeof a === 'number' && typeof b === 'number') return a === b ? 0 : (a < b ? -1 : 1);
        return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b), 'zh-Hant');
    }

    function sortItems(list) {
        if (!state.sortKey) return list.slice();
        var key = state.sortKey;
        var dir = state.sortDir === 'desc' ? -1 : 1;
        return list.slice().sort(function (a, b) {
            var av = sortValue(a, key);
            var bv = sortValue(b, key);
            var c = cmpVal(av, bv);
            if (c) return c * dir;
            return cmpVal(a.address, b.address) || cmpVal(a.name, b.name);
        });
    }

    function sortTh(key, label) {
        var on = state.sortKey === key;
        var aria = on ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
        var mark = on ? (state.sortDir === 'asc' ? '▲' : '▼') : '';
        var cls = 'rmf-th-sort' + (on ? ' is-sorted is-' + state.sortDir : '');
        return '<th class="' + cls + '" data-rmf-sort="' + key + '" role="columnheader" tabindex="0" aria-sort="' + aria + '" title="點擊排序' + label + '">' +
            label + '<span class="rmf-sort-mark" aria-hidden="true">' + mark + '</span></th>';
    }

    function renderRows(list) {
        if (!list.length) {
            return '<div class="rmf-empty">沒有符合篩選的案件。</div>';
        }
        var rows = list.map(function (it) {
            var catClass = it.category === '轉語音' ? 'rmf-pill--cat' : 'rmf-pill--cat2';
            var note = [it.serviceNote, it.renewNote].filter(Boolean).join('\n');
            return (
                '<tr>' +
                    '<td>' + esc(it.owner || '—') + '</td>' +
                    '<td><div class="rmf-addr">' + esc(it.address || '—') + '</div></td>' +
                    '<td>' + esc(it.name || '—') +
                        ' <span class="rmf-pill rmf-pill--role">' + esc(roleLabel(it.role)) + '</span></td>' +
                    '<td><span class="rmf-pill ' + catClass + '">' + esc(it.category || '—') + '</span></td>' +
                    '<td>' + esc(it.renewStatus || '—') +
                        (it.reviewStatus ? '<div class="rmf-note">' + esc(it.reviewStatus) + '</div>' : '') +
                    '</td>' +
                    '<td>' + esc(it.leaseTerm || '—') + '</td>' +
                    '<td class="rmf-note">' + esc(note || '—') +
                        (it.caseHandler ? '<div>接案：' + esc(it.caseHandler) + '</div>' : '') +
                    '</td>' +
                '</tr>'
            );
        }).join('');
        return (
            '<div class="rmf-table-wrap"><table class="rmf-table">' +
                '<thead><tr>' +
                    sortTh('owner', '負責人') +
                    sortTh('address', '租賃地址') +
                    sortTh('name', '姓名') +
                    sortTh('category', '類別') +
                    sortTh('renew', '續約／審核') +
                    sortTh('leaseTerm', '租期') +
                    sortTh('note', '備註') +
                '</tr></thead>' +
                '<tbody>' + rows + '</tbody>' +
            '</table></div>'
        );
    }

    function renderBind(root) {
        var list = itemsFiltered();
        var r = rateOf(list, 'repair');
        var line = rateOf(list, 'officialLine');
        var shown = bindList(list);
        var listBtns = [
            { id: 'unbound', label: '未綁定（' + (r.total - r.yes) + '）' },
            { id: 'bound', label: '已綁定（' + r.yes + '）' },
            { id: 'all', label: '全部（' + r.total + '）' }
        ].map(function (b) {
            var on = state.list === b.id ? ' is-active' : '';
            return '<button type="button" class="rmf-owner' + on + '" style="width:auto;padding:0.35rem 0.7rem" data-rmf-list="' + b.id + '">' + esc(b.label) + '</button>';
        }).join('');

        var emptyHint = '';
        if (r.yes === 0 && r.total > 0 && !state.q && !state.owner && !state.category) {
            emptyHint = '<p class="rmf-legend">目前這份名單 ' + r.total + ' 件都還沒填「是否已加入修繕系統」，所以綁定率先算 0%。之後把 Excel 填好交給我們更新即可。</p>';
        }

        root.innerHTML =
            renderFilters() +
            '<div class="rmf-stats">' +
                '<div class="rmf-stat">' +
                    '<div class="rmf-stat-label">修繕系統綁定率</div>' +
                    '<div class="rmf-stat-value">' + r.pct + '%</div>' +
                    '<div class="rmf-bar ' + barClass(r.pct) + '"><span style="width:' + r.pct + '%"></span></div>' +
                    '<div class="rmf-stat-foot">已綁定 ' + r.yes + '／共 ' + r.total + ' 件' +
                        (r.blank ? '（未填 ' + r.blank + ' 件，計入未綁定）' : '') +
                    '</div>' +
                '</div>' +
                '<div class="rmf-stat rmf-stat--mute">' +
                    '<div class="rmf-stat-label">官方 LINE 加入率</div>' +
                    '<div class="rmf-stat-value">' + line.pct + '%</div>' +
                    '<div class="rmf-stat-foot">已加入 ' + line.yes + '／共 ' + line.total + ' 件' +
                        (line.blank ? '（未填 ' + line.blank + '）' : '') +
                    '</div>' +
                '</div>' +
                '<div class="rmf-stat rmf-stat--warn">' +
                    '<div class="rmf-stat-label">尚未綁定</div>' +
                    '<div class="rmf-stat-value">' + (r.total - r.yes) + '</div>' +
                    '<div class="rmf-stat-foot">未填 ' + r.blank + (r.no ? '、否 ' + r.no : '') + (r.other ? '、其他 ' + r.other : '') + '</div>' +
                '</div>' +
            '</div>' +
            emptyHint +
            renderOwnerCards(list) +
            '<div class="rmf-filters" style="margin-top:0.2rem">' + listBtns + '</div>' +
            '<h3 class="rmf-section-title">' +
                (state.list === 'bound' ? '已綁定名單' : state.list === 'all' ? '全部名單' : '未綁定名單') +
                '（' + shown.length + '）' +
            '</h3>' +
            renderRows(sortItems(shown));
        bindEvents(root);
    }

    function bindEvents(root) {
        var cat = root.querySelector('[data-rmf="category"]');
        var owner = root.querySelector('[data-rmf="owner"]');
        var q = root.querySelector('[data-rmf="q"]');
        if (cat) cat.addEventListener('change', function () { state.category = cat.value; paint(); });
        if (owner) owner.addEventListener('change', function () { state.owner = owner.value; paint(); });
        if (q) q.addEventListener('input', function () {
            state.q = q.value;
            var pos = q.selectionStart;
            paint({ focusSearch: true, searchPos: pos });
        });
        root.querySelectorAll('[data-rmf-owner]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var v = btn.getAttribute('data-rmf-owner') || '';
                state.owner = state.owner === v ? '' : v;
                paint();
            });
        });
        root.querySelectorAll('[data-rmf-list]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.list = btn.getAttribute('data-rmf-list') || 'unbound';
                paint();
            });
        });
        function onSort(key) {
            if (!key) return;
            if (state.sortKey === key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
            else { state.sortKey = key; state.sortDir = 'asc'; }
            paint();
        }
        root.querySelectorAll('[data-rmf-sort]').forEach(function (th) {
            th.addEventListener('click', function () { onSort(th.getAttribute('data-rmf-sort')); });
            th.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    onSort(th.getAttribute('data-rmf-sort'));
                }
            });
        });
    }

    function syncHead() {
        var sub = document.getElementById('rmf-sub');
        var all = data();
        var updated = all.updatedAt ? '資料日期：' + all.updatedAt.replace(/-/g, '/') + '。' : '';
        if (sub) sub.textContent = (all.note || '本表為追蹤名單，不是全部在管物件。空白的「是否已加入修繕系統」視為尚未綁定。') + (updated ? ' ' + updated : '');
    }

    function paint(opts) {
        var root = document.getElementById('rmf-root');
        if (!root) return;
        syncHead();
        renderBind(root);
        if (opts && opts.focusSearch) {
            var box = root.querySelector('[data-rmf="q"]');
            if (box) {
                box.focus();
                var pos = opts.searchPos == null ? box.value.length : opts.searchPos;
                try { box.setSelectionRange(pos, pos); } catch (e) {}
            }
        }
    }

    function onShow() {
        paint();
    }

    global.RentmgrFollowup = { onShow: onShow, paint: paint };
})(window);
