/* 租管師專區：修繕系統綁定率（名單可在網頁修改） */
(function (global) {
    'use strict';

    var REGION_ORDER = { '北區': 1, '中區': 2, '南區': 3 };
    var FLAG_RANK = { blank: 0, no: 1, yes: 2 };

    var state = {
        category: '',
        owner: '',
        list: 'unbound',
        q: '',
        sortKey: '',
        sortDir: 'asc',
        edits: {},
        drafts: {},
        canEdit: false,
        pendingColsReady: false,
        loadError: '',
        loaded: false,
        saving: {}
    };

    function data() {
        return global.RentmgrFollowupData || { items: [], counts: {}, note: '', updatedAt: '' };
    }

    function auth() { return global.skyfunAuth; }
    function token() {
        try { return (auth() && auth().getToken && auth().getToken()) || ''; }
        catch (e) { return ''; }
    }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function norm(s) {
        return String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
    }

    function rowKey(it) {
        return [norm(it.address), norm(it.name), norm(it.category)].join('|');
    }

    function roleLabel(role) {
        if (role === '東') return '房東';
        if (role === '客') return '房客';
        return role || '—';
    }

    function flagVal(v) {
        return v === 'yes' || v === 'no' ? v : 'blank';
    }

    function toDatetimeLocal(value) {
        if (value == null || value === '') return '';
        var s = String(value).trim();
        if (!s) return '';
        var m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
        if (m) return m[1] + 'T' + m[2];
        var d = new Date(s);
        if (!isNaN(d.getTime())) {
            try {
                return new Intl.DateTimeFormat('sv-SE', {
                    timeZone: 'Asia/Taipei',
                    year: 'numeric', month: '2-digit', day: '2-digit',
                    hour: '2-digit', minute: '2-digit', hour12: false
                }).format(d).replace(' ', 'T');
            } catch (e) {}
        }
        var m2 = s.match(/(\d{2,4})\s*[./\-年]\s*(\d{1,2})\s*[./\-月]\s*(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
        if (!m2) return '';
        var y = Number(m2[1]);
        if (y < 1911) y += 1911;
        function pad(n) { return String(n).padStart(2, '0'); }
        return y + '-' + pad(Number(m2[2])) + '-' + pad(Number(m2[3])) + 'T' +
            pad(m2[4] == null ? 0 : Number(m2[4])) + ':' + (m2[5] == null ? '00' : m2[5]);
    }

    function visitAtForSave(local) {
        var s = String(local == null ? '' : local).trim();
        if (!s) return '';
        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s.slice(0, 16) + ':00+08:00';
        return s;
    }

    function visitSortKey(it) {
        var s = toDatetimeLocal(it.visitAt || it.visitSort || it.visitLabel || '');
        if (!s) return 999999999999;
        var n = Number(s.replace(/\D/g, '').slice(0, 12));
        return n || 999999999999;
    }

    function mergedItem(raw) {
        var it = Object.assign({}, raw);
        var key = rowKey(it);
        var e = state.edits[key];
        it.visitAt = toDatetimeLocal(it.visitAt || it.visitSort || it.visitLabel || '');
        if (e) {
            it.repair = flagVal(e.repair);
            it.officialLine = flagVal(e.officialLine);
            it.renewStatus = e.renewStatus == null ? '' : e.renewStatus;
            it.reviewStatus = e.reviewStatus == null ? '' : e.reviewStatus;
            it.serviceNote = e.serviceNote == null ? '' : e.serviceNote;
            it.renewNote = e.renewNote == null ? '' : e.renewNote;
            if ('visitAt' in e) it.visitAt = toDatetimeLocal(e.visitAt);
            if ('caseHandler' in e) it.caseHandler = e.caseHandler == null ? '' : e.caseHandler;
            it.updatedByName = e.updatedByName || '';
            it.updatedAt = e.updatedAt || '';
            it.hasEdit = true;
        }
        var d = state.drafts[key];
        if (d) {
            if (d.repair != null) it.repair = flagVal(d.repair);
            if (d.officialLine != null) it.officialLine = flagVal(d.officialLine);
            if (d.renewStatus != null) it.renewStatus = d.renewStatus;
            if (d.reviewStatus != null) it.reviewStatus = d.reviewStatus;
            if (d.serviceNote != null) it.serviceNote = d.serviceNote;
            if (d.renewNote != null) it.renewNote = d.renewNote;
            if (d.visitAt != null) it.visitAt = d.visitAt;
            if (d.caseHandler != null) it.caseHandler = d.caseHandler;
            it.dirty = true;
        }
        it._key = key;
        return it;
    }

    function allItems() {
        return (data().items || []).map(mergedItem);
    }

    function itemsFiltered() {
        var cat = state.category;
        var owner = state.owner;
        var q = String(state.q || '').trim().toLowerCase();
        return allItems().filter(function (it) {
            if (cat && it.category !== cat) return false;
            if (owner && it.owner !== owner) return false;
            if (!q) return true;
            var hay = [it.address, it.name, it.owner, it.ownerName, it.renewStatus, it.reviewStatus, it.serviceNote, it.renewNote, it.caseHandler, it.leaseTerm, it.visitAt, it.visitLabel]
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
        (list || allItems()).forEach(function (it) {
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

    function uniqueField(list, field) {
        var set = {};
        (list || []).forEach(function (it) {
            var v = String(it[field] || '').trim();
            if (v) set[v] = true;
        });
        return Object.keys(set).sort(function (a, b) { return a.localeCompare(b, 'zh-Hant'); });
    }

    function bindList(list) {
        if (state.list === 'bound') return list.filter(function (it) { return it.repair === 'yes'; });
        if (state.list === 'all') return list;
        return list.filter(function (it) { return it.repair !== 'yes'; });
    }

    function renderFilters() {
        var base = allItems();
        var cats = uniqueCategories(base);
        var owners = uniqueOwners(base);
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
        if (key === 'officialLine') return FLAG_RANK[flagVal(it.officialLine)] || 0;
        if (key === 'repair') return FLAG_RANK[flagVal(it.repair)] || 0;
        if (key === 'visitAt') return visitSortKey(it);
        if (key === 'caseHandler') return String(it.caseHandler || '');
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
            var c = cmpVal(sortValue(a, key), sortValue(b, key));
            if (c) return c * dir;
            return cmpVal(a.address, b.address) || cmpVal(a.name, b.name);
        });
    }

    function sortTh(key, label, colClass) {
        var on = state.sortKey === key;
        var aria = on ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
        var mark = on ? (state.sortDir === 'asc' ? '▲' : '▼') : '';
        var cls = 'rmf-th-sort' + (colClass ? ' ' + colClass : '') + (on ? ' is-sorted is-' + state.sortDir : '');
        return '<th class="' + cls + '" data-rmf-sort="' + key + '" role="columnheader" tabindex="0" aria-sort="' + aria + '" title="點擊排序' + label + '">' +
            label + '<span class="rmf-sort-mark" aria-hidden="true">' + mark + '</span></th>';
    }

    function flagSelect(field, value, label) {
        var v = flagVal(value);
        var opts = [['blank', '未填'], ['yes', '是'], ['no', '否']];
        var dis = state.canEdit ? '' : ' disabled';
        return '<select class="rmf-flag" data-f="' + field + '" aria-label="' + esc(label) + '"' + dis + '>' +
            opts.map(function (o) {
                return '<option value="' + o[0] + '"' + (v === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') +
            '</select>';
    }

    function formatWhen(iso) {
        if (!iso) return '';
        var d = new Date(iso);
        if (isNaN(d.getTime())) return '';
        try {
            return new Intl.DateTimeFormat('sv-SE', {
                timeZone: 'Asia/Taipei',
                year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', hour12: false
            }).format(d).replace('T', ' ');
        } catch (e) {
            return '';
        }
    }

    function statusOptions(field) {
        return uniqueField(allItems(), field).map(function (v) {
            return '<option value="' + esc(v) + '">';
        }).join('');
    }

    function renderRows(list) {
        if (!list.length) {
            return '<div class="rmf-empty">沒有符合篩選的案件。</div>';
        }
        var renewList = statusOptions('renewStatus');
        var reviewList = statusOptions('reviewStatus');
        var handlerList = statusOptions('caseHandler');
        var rows = list.map(function (it) {
            var catClass = it.category === '轉語音' ? 'rmf-pill--cat' : 'rmf-pill--cat2';
            var key = it._key;
            var saving = !!state.saving[key];
            var meta = it.updatedByName
                ? ('最後修改：' + it.updatedByName + (it.updatedAt ? '　' + formatWhen(it.updatedAt) : ''))
                : '';
            var dis = state.canEdit ? '' : ' disabled';
            var pendingDis = (state.canEdit && state.pendingColsReady) ? '' : ' disabled';
            var pendingTitle = state.pendingColsReady ? '' : ' title="待資料庫加欄位核准後才能修改並存檔"';
            var visitVal = toDatetimeLocal(it.visitAt || '');
            return (
                '<tr class="' + (it.dirty ? 'is-dirty' : '') + '" data-key="' + esc(key) +
                    '" data-address="' + esc(it.address || '') +
                    '" data-name="' + esc(it.name || '') +
                    '" data-category="' + esc(it.category || '') + '">' +
                    '<td class="rmf-col-tight">' + esc(it.owner || '—') + '</td>' +
                    '<td class="rmf-col-addr"><div class="rmf-addr">' + esc(it.address || '—') + '</div></td>' +
                    '<td class="rmf-col-tight">' + esc(it.name || '—') +
                        ' <span class="rmf-pill rmf-pill--role">' + esc(roleLabel(it.role)) + '</span></td>' +
                    '<td class="rmf-col-tight"><span class="rmf-pill ' + catClass + '">' + esc(it.category || '—') + '</span></td>' +
                    '<td class="rmf-col-flag">' + flagSelect('officialLine', it.officialLine, '是否已加入官方帳號') + '</td>' +
                    '<td class="rmf-col-flag">' + flagSelect('repair', it.repair, '是否已綁定修繕系統') + '</td>' +
                    '<td class="rmf-col-renew">' +
                        '<input class="rmf-text" data-f="renewStatus" list="rmf-renew-list" value="' + esc(it.renewStatus || '') + '" placeholder="續約狀態"' + dis + ' aria-label="最新續約狀態" />' +
                        '<input class="rmf-text" data-f="reviewStatus" list="rmf-review-list" value="' + esc(it.reviewStatus || '') + '" placeholder="審核狀態"' + dis + ' aria-label="最新審核狀態" />' +
                    '</td>' +
                    '<td class="rmf-col-tight rmf-col-term"><span class="rmf-term">' + esc(it.leaseTerm || '—') + '</span></td>' +
                    '<td class="rmf-col-visit">' +
                        '<input class="rmf-visit" type="datetime-local" data-f="visitAt" value="' + esc(visitVal) + '"' + pendingDis + pendingTitle + ' aria-label="家訪時間" />' +
                    '</td>' +
                    '<td class="rmf-col-handler">' +
                        '<input class="rmf-handler" data-f="caseHandler" list="rmf-handler-list" value="' + esc(it.caseHandler || '') + '" placeholder="接案人員"' + pendingDis + pendingTitle + ' aria-label="接案" />' +
                    '</td>' +
                    '<td class="rmf-col-note">' +
                        '<textarea class="rmf-area" data-f="serviceNote" rows="2" placeholder="客服備註"' + dis + ' aria-label="客服備註">' + esc(it.serviceNote || '') + '</textarea>' +
                        '<textarea class="rmf-area" data-f="renewNote" rows="2" placeholder="續約管理的備註"' + dis + ' aria-label="續約管理的備註">' + esc(it.renewNote || '') + '</textarea>' +
                    '</td>' +
                    '<td class="rmf-actions">' +
                        (state.canEdit
                            ? '<button type="button" class="rmf-save" data-rmf-save' + (saving ? ' disabled' : '') + '>' + (saving ? '儲存中…' : '儲存') + '</button>'
                            : '<span class="rmf-note">僅供查看</span>') +
                        '<div class="rmf-meta" data-rmf-meta>' + esc(meta) + '</div>' +
                        '<div class="rmf-msg" data-rmf-msg></div>' +
                    '</td>' +
                '</tr>'
            );
        }).join('');
        return (
            '<datalist id="rmf-renew-list">' + renewList + '</datalist>' +
            '<datalist id="rmf-review-list">' + reviewList + '</datalist>' +
            '<datalist id="rmf-handler-list">' + handlerList + '</datalist>' +
            '<div class="rmf-table-wrap"><table class="rmf-table rmf-table--edit">' +
                '<thead><tr>' +
                    sortTh('owner', '負責人', 'rmf-col-tight') +
                    sortTh('address', '租賃地址', 'rmf-col-addr') +
                    sortTh('name', '姓名', 'rmf-col-tight') +
                    sortTh('category', '類別', 'rmf-col-tight') +
                    sortTh('officialLine', '是否已加入官方帳號', 'rmf-col-flag') +
                    sortTh('repair', '是否已綁定修繕系統', 'rmf-col-flag') +
                    sortTh('renew', '續約／審核', 'rmf-col-renew') +
                    sortTh('leaseTerm', '租期', 'rmf-col-tight rmf-col-term') +
                    sortTh('visitAt', '家訪時間', 'rmf-col-visit') +
                    sortTh('caseHandler', '接案', 'rmf-col-handler') +
                    sortTh('note', '備註', 'rmf-col-note') +
                    '<th class="rmf-actions">儲存</th>' +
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

        var hint = '';
        if (state.loadError) {
            hint = '<p class="rmf-legend rmf-legend--warn">' + esc(state.loadError) + '。目前先顯示名單底稿，改動可能無法存檔。</p>';
        } else if (state.canEdit && !state.pendingColsReady) {
            hint = '<p class="rmf-legend">可直接改「是否已加入官方帳號」「是否已綁定修繕系統」（是／否／未填），以及續約／審核與備註，按該列「儲存」。家訪時間與接案已加回本表，待資料庫加欄位核准後才能一起存檔。未填的修繕綁定計入尚未綁定。改完會記錄是誰、什麼時候改的。</p>';
        } else if (state.canEdit) {
            hint = '<p class="rmf-legend">可直接改「是否已加入官方帳號」「是否已綁定修繕系統」（是／否／未填），以及續約／審核、家訪時間、接案與備註，按該列「儲存」。未填的修繕綁定計入尚未綁定。改完會記錄是誰、什麼時候改的。</p>';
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
                    '<div class="rmf-stat-label">官方帳號加入率</div>' +
                    '<div class="rmf-stat-value">' + line.pct + '%</div>' +
                    '<div class="rmf-stat-foot">已加入 ' + line.yes + '／共 ' + line.total + ' 件' +
                        (line.blank ? '（未填 ' + line.blank + '）' : '') +
                    '</div>' +
                '</div>' +
                '<div class="rmf-stat rmf-stat--warn">' +
                    '<div class="rmf-stat-label">尚未綁定修繕系統</div>' +
                    '<div class="rmf-stat-value">' + (r.total - r.yes) + '</div>' +
                    '<div class="rmf-stat-foot">未填 ' + r.blank + (r.no ? '、否 ' + r.no : '') + (r.other ? '、其他 ' + r.other : '') + '</div>' +
                '</div>' +
            '</div>' +
            hint +
            renderOwnerCards(list) +
            '<div class="rmf-filters" style="margin-top:0.2rem">' + listBtns + '</div>' +
            '<h3 class="rmf-section-title">' +
                (state.list === 'bound' ? '已綁定名單' : state.list === 'all' ? '全部名單' : '未綁定名單') +
                '（' + shown.length + '）' +
            '</h3>' +
            renderRows(sortItems(shown));
        bindEvents(root);
    }

    function readRowFields(tr) {
        function val(f) {
            var el = tr.querySelector('[data-f="' + f + '"]');
            return el ? el.value : '';
        }
        return {
            officialLine: flagVal(val('officialLine')),
            repair: flagVal(val('repair')),
            renewStatus: val('renewStatus'),
            reviewStatus: val('reviewStatus'),
            serviceNote: val('serviceNote'),
            renewNote: val('renewNote'),
            visitAt: val('visitAt'),
            caseHandler: val('caseHandler')
        };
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
        root.querySelectorAll('tbody tr[data-key]').forEach(function (tr) {
            function stash() {
                var key = tr.getAttribute('data-key');
                if (!key) return;
                state.drafts[key] = readRowFields(tr);
                tr.classList.add('is-dirty');
            }
            tr.querySelectorAll('[data-f]').forEach(function (el) {
                el.addEventListener('input', stash);
                el.addEventListener('change', stash);
            });
            var btn = tr.querySelector('[data-rmf-save]');
            if (btn) btn.addEventListener('click', function () { saveRow(tr); });
        });
    }

    function saveRow(tr) {
        var key = tr.getAttribute('data-key');
        if (!key || !state.canEdit || state.saving[key]) return;
        var fields = readRowFields(tr);
        var msg = tr.querySelector('[data-rmf-msg]');
        var meta = tr.querySelector('[data-rmf-meta]');
        var btn = tr.querySelector('[data-rmf-save]');
        state.saving[key] = true;
        if (btn) { btn.disabled = true; btn.textContent = '儲存中…'; }
        if (msg) { msg.textContent = ''; msg.className = 'rmf-msg'; }
        var a = auth();
        if (!a || typeof a.rpc !== 'function') {
            state.saving[key] = false;
            if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
            if (msg) { msg.textContent = '登入狀態異常，請重新整理後再試'; msg.className = 'rmf-msg is-err'; }
            return;
        }
        var payload = Object.assign({}, fields, { visitAt: visitAtForSave(fields.visitAt) });
        Promise.resolve(a.rpc('rentmgr_repair_edit_save', {
            p_token: token(),
            p_address: tr.getAttribute('data-address') || '',
            p_name: tr.getAttribute('data-name') || '',
            p_category: tr.getAttribute('data-category') || '',
            p_data: payload
        })).then(function (res) {
            state.saving[key] = false;
            if (!res || !res.ok) {
                if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
                if (msg) { msg.textContent = (res && res.error) || '儲存失敗'; msg.className = 'rmf-msg is-err'; }
                return;
            }
            if (res.visitCol) state.pendingColsReady = true;
            state.edits[key] = res.item || payload;
            delete state.drafts[key];
            if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
            if (msg) { msg.textContent = '已儲存'; msg.className = 'rmf-msg is-ok'; }
            if (meta && res.item) {
                meta.textContent = '最後修改：' + (res.item.updatedByName || '') +
                    (res.item.updatedAt ? '　' + formatWhen(res.item.updatedAt) : '');
            }
            tr.classList.remove('is-dirty');
            paint();
        }).catch(function (err) {
            state.saving[key] = false;
            if (btn) { btn.disabled = false; btn.textContent = '儲存'; }
            if (msg) { msg.textContent = (err && err.message) || '儲存失敗'; msg.className = 'rmf-msg is-err'; }
        });
    }

    function syncHead() {
        var sub = document.getElementById('rmf-sub');
        var all = data();
        var updated = all.updatedAt ? '資料日期：' + all.updatedAt.replace(/-/g, '/') + '。' : '';
        var note = all.note || '本表為追蹤名單，不是全部在管物件。空白的「是否已綁定修繕系統」視為尚未綁定。';
        if (sub) sub.textContent = note + (updated ? ' ' + updated : '');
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

    function loadEdits() {
        var a = auth();
        if (!a || typeof a.rpc !== 'function' || !token()) {
            state.canEdit = false;
            state.loadError = '請先登入後再修改名單';
            state.loaded = true;
            paint();
            return Promise.resolve();
        }
        return Promise.resolve(a.rpc('rentmgr_repair_edit_list', { p_token: token() })).then(function (res) {
            if (res && res.ok) {
                state.canEdit = true;
                state.pendingColsReady = !!res.visitCol;
                state.loadError = '';
                state.edits = {};
                (res.items || []).forEach(function (e) {
                    if (e && e.rowKey) state.edits[e.rowKey] = e;
                });
            } else {
                state.canEdit = false;
                state.loadError = (res && res.error) || '無法載入已存的修改';
            }
            state.loaded = true;
            paint();
        }).catch(function (err) {
            state.canEdit = false;
            state.loadError = (err && err.message) || '無法載入已存的修改';
            state.loaded = true;
            paint();
        });
    }

    function onShow() {
        paint();
        loadEdits();
    }

    global.RentmgrFollowup = { onShow: onShow, paint: paint };
})(window);
