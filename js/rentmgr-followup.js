/* 租管師專區：修繕系統綁定率／家訪時間 */
(function (global) {
    'use strict';

    var REGION_ORDER = { '北區': 1, '中區': 2, '南區': 3 };

    var state = {
        tab: 'bind',
        category: '',
        owner: '',
        list: 'unbound',
        q: '',
        visitView: 'scheduled'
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

    function dateLabel(isoOrYmd) {
        if (!isoOrYmd) return '';
        var s = String(isoOrYmd);
        var ymd = s.slice(0, 10);
        var p = ymd.split('-');
        if (p.length !== 3) return s;
        var y = Number(p[0]);
        var roc = y >= 1911 ? (y - 1911) : y;
        return roc + '/' + p[1] + '/' + p[2];
    }

    function weekday(iso) {
        if (!iso) return '';
        var dt = new Date(String(iso).slice(0, 10) + 'T00:00:00');
        if (isNaN(dt.getTime())) return '';
        return '日一二三四五六'.charAt(dt.getDay());
    }

    function bindList(list) {
        if (state.list === 'bound') return list.filter(function (it) { return it.repair === 'yes'; });
        if (state.list === 'all') return list;
        return list.filter(function (it) { return it.repair !== 'yes'; });
    }

    function renderFilters(scopeOwners, scopeItems) {
        var cats = uniqueCategories(data().items || []);
        var owners = uniqueOwners(scopeOwners);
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

    function renderRows(list) {
        if (!list.length) {
            return '<div class="rmf-empty">沒有符合篩選的案件。</div>';
        }
        var rows = list.map(function (it) {
            var catClass = it.category === '轉語音' ? 'rmf-pill--cat' : 'rmf-pill--cat2';
            var note = [it.serviceNote, it.renewNote].filter(Boolean).join('\n');
            var visit = it.visitLabel
                ? (it.visitSort ? dateLabel(it.visitSort) + (it.visitLabel.length > 10 && it.visitLabel.indexOf(' ') >= 0 ? it.visitLabel.slice(10) : '') : it.visitLabel)
                : '尚未排定';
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
                    '<td>' + esc(it.visitLabel ? visit : '尚未排定') + '</td>' +
                    '<td class="rmf-note">' + esc(note || '—') +
                        (it.caseHandler ? '<div>接案：' + esc(it.caseHandler) + '</div>' : '') +
                    '</td>' +
                '</tr>'
            );
        }).join('');
        return (
            '<div class="rmf-table-wrap"><table class="rmf-table">' +
                '<thead><tr>' +
                    '<th>負責人</th><th>租賃地址</th><th>姓名</th><th>類別</th>' +
                    '<th>續約／審核</th><th>租期</th><th>家訪時間</th><th>備註</th>' +
                '</tr></thead>' +
                '<tbody>' + rows + '</tbody>' +
            '</table></div>'
        );
    }

    function renderBind(root) {
        var all = data();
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
            renderFilters(data().items, list) +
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
            renderRows(shown);
        bindEvents(root);
    }

    function visitGroups(list) {
        var scheduled = list.filter(function (it) { return !!it.visitLabel; });
        scheduled.sort(function (a, b) {
            var as = a.visitSort || '9999';
            var bs = b.visitSort || '9999';
            if (as !== bs) return as < bs ? -1 : 1;
            return String(a.address || '').localeCompare(String(b.address || ''), 'zh-Hant');
        });
        var groups = [];
        var map = {};
        scheduled.forEach(function (it) {
            var key = it.visitSort ? String(it.visitSort).slice(0, 10) : '未指定日期';
            if (!map[key]) {
                map[key] = { key: key, items: [] };
                groups.push(map[key]);
            }
            map[key].items.push(it);
        });
        return { scheduled: scheduled, groups: groups, unscheduled: list.filter(function (it) { return !it.visitLabel; }) };
    }

    function renderVisit(root) {
        var list = itemsFiltered();
        var pack = visitGroups(list);
        var shown = state.visitView === 'unscheduled' ? pack.unscheduled : pack.scheduled;
        var emptyAll = pack.scheduled.length === 0 && !state.q && !state.owner && !state.category;

        var listBtns = [
            { id: 'scheduled', label: '已排定（' + pack.scheduled.length + '）' },
            { id: 'unscheduled', label: '尚未排定（' + pack.unscheduled.length + '）' }
        ].map(function (b) {
            var on = state.visitView === b.id ? ' is-active' : '';
            return '<button type="button" class="rmf-owner' + on + '" style="width:auto;padding:0.35rem 0.7rem" data-rmf-visit="' + b.id + '">' + esc(b.label) + '</button>';
        }).join('');

        var mid = '';
        if (state.visitView === 'scheduled' && pack.groups.length) {
            mid = '<div class="rmf-visit-groups">' + pack.groups.map(function (g) {
                var title = g.key === '未指定日期'
                    ? '日期未標明'
                    : (dateLabel(g.key) + (weekday(g.key) ? '（' + weekday(g.key) + '）' : ''));
                var items = g.items.map(function (it) {
                    var timeBit = '';
                    if (it.visitSort && it.visitSort.slice(11, 16) && it.visitSort.slice(11, 16) !== '00:00') {
                        timeBit = it.visitSort.slice(11, 16);
                    } else if (it.visitLabel && it.visitLabel.length > 10) {
                        timeBit = it.visitLabel.slice(11);
                    }
                    return (
                        '<div class="rmf-visit-item">' +
                            (timeBit ? '<div class="rmf-visit-when">' + esc(timeBit) + '</div>' : '') +
                            '<div class="rmf-addr">' + esc(it.address || '—') + '</div>' +
                            '<div class="rmf-note">' + esc(it.owner || '') + ' ／ ' + esc(it.name || '—') +
                                '（' + esc(roleLabel(it.role)) + '）' +
                                (it.category ? '　' + esc(it.category) : '') +
                            '</div>' +
                        '</div>'
                    );
                }).join('');
                return '<section class="rmf-visit-day"><h4>' + esc(title) + '　' + g.items.length + ' 件</h4>' + items + '</section>';
            }).join('') + '</div>';
        } else if (state.visitView === 'scheduled' && !pack.scheduled.length) {
            mid = emptyAll
                ? '<div class="rmf-empty">這份名單 <strong>' + list.length + ' 件都還沒填預計家訪時間</strong>。<br>把 Excel「預計家訪時間」欄填好後交給我們更新，這裡就會依日期列出行程。可點「尚未排定」查看案件。</div>'
                : '<div class="rmf-empty">目前沒有已排定的家訪。</div>';
        } else {
            mid = renderRows(shown);
        }

        root.innerHTML =
            renderFilters(data().items, list) +
            '<div class="rmf-stats">' +
                '<div class="rmf-stat rmf-stat--warn">' +
                    '<div class="rmf-stat-label">已排定家訪</div>' +
                    '<div class="rmf-stat-value">' + pack.scheduled.length + '</div>' +
                    '<div class="rmf-stat-foot">依「預計家訪時間」有填的案件計算</div>' +
                '</div>' +
                '<div class="rmf-stat rmf-stat--mute">' +
                    '<div class="rmf-stat-label">尚未排定</div>' +
                    '<div class="rmf-stat-value">' + pack.unscheduled.length + '</div>' +
                    '<div class="rmf-stat-foot">共 ' + list.length + ' 件追蹤名單</div>' +
                '</div>' +
                '<div class="rmf-stat">' +
                    '<div class="rmf-stat-label">排定率</div>' +
                    '<div class="rmf-stat-value">' + (list.length ? Math.round(pack.scheduled.length * 100 / list.length) : 0) + '%</div>' +
                    '<div class="rmf-stat-foot">已排定／目前篩選件數</div>' +
                '</div>' +
            '</div>' +
            '<div class="rmf-filters">' + listBtns + '</div>' +
            mid;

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
        root.querySelectorAll('[data-rmf-visit]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                state.visitView = btn.getAttribute('data-rmf-visit') || 'scheduled';
                paint();
            });
        });
    }

    function syncTabs() {
        var head = document.querySelector('#page-rentmanager-followup .rmf-head');
        if (head) head.setAttribute('data-tab', state.tab);
        var title = document.getElementById('rmf-title');
        var sub = document.getElementById('rmf-sub');
        var all = data();
        var updated = all.updatedAt ? '資料日期：' + all.updatedAt.replace(/-/g, '/') + '。' : '';
        if (title) title.textContent = state.tab === 'visit' ? '家訪時間' : '修繕系統綁定率';
        if (sub) sub.textContent = (all.note || '') + (updated ? ' ' + updated : '');
        document.querySelectorAll('#page-rentmanager-followup [data-rmf-tab]').forEach(function (btn) {
            var on = btn.getAttribute('data-rmf-tab') === state.tab;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
    }

    function paint(opts) {
        var root = document.getElementById('rmf-root');
        if (!root) return;
        syncTabs();
        if (state.tab === 'visit') renderVisit(root);
        else renderBind(root);
        if (opts && opts.focusSearch) {
            var box = root.querySelector('[data-rmf="q"]');
            if (box) {
                box.focus();
                var pos = opts.searchPos == null ? box.value.length : opts.searchPos;
                try { box.setSelectionRange(pos, pos); } catch (e) {}
            }
        }
    }

    function onShow(pageName) {
        if (pageName === 'rentmanager-home-visit') {
            state.tab = 'visit';
            if (!state.visitView) state.visitView = 'scheduled';
        } else {
            state.tab = 'bind';
        }
        paint();
    }

    function onReady() {
        document.querySelectorAll('#page-rentmanager-followup [data-rmf-tab]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var tab = btn.getAttribute('data-rmf-tab');
                var page = tab === 'visit' ? 'rentmanager-home-visit' : 'rentmanager-repair-bind';
                if (typeof global.showPage === 'function') global.showPage(page);
                else onShow(page);
            });
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady);
    else onReady();

    global.RentmgrFollowup = { onShow: onShow, paint: paint };
})(window);
