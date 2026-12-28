/**
 * 行政專區 › 行政周會 › 📝 每週會議記錄（2026-12-19）
 * - 列表（會議日期新到舊）、單篇內容（純文字保留換行，HTML 一律跳脫；支援 **粗體** 與 http(s) 網址自動連結）
 * - 上稿（新增／編輯）：全區開通名單（簡為倢、邱奕棋、黃怡婷、陳柏勳）＋行政管理部職稱「主管」「行政專員組長」
 * - 閱畢知悉：應閱＝全部在職行政管理部（以帳號為單位）；其他可瀏覽者（行政專區 ∪ 業務主管）可看名單、不需簽收
 * - 資料庫 RPC：supabase/pending-admin-weekly-meeting-20261219/（admin_weekly_meeting_list／get／upsert／ack／ack_status）
 * - 預覽模式：RPC 尚不存在（PGRST202／404／42883）時，改用 localStorage 範例資料，標示「預覽模式」，不顯示紅色錯誤
 * 既有週會簡報／小考／成績（js/admin-meeting.js）完全不動；本區塊畫在 #admin-weekly-meeting-root。
 * - 測試站靜態會議記錄（2026-12-28 起）：window.ADMIN_WEEKLY_MEETING_STATIC（js/admin-weekly-meeting-1228-data.js）
 *   只在測試站主機啟用（skyfun-toolbox-preview.pages.dev、*.skyfun-toolbox-preview.pages.dev、localhost、127.0.0.1）；
 *   資料庫已有同一會議日期就不併入；不呼叫 get／ack／upsert，閱畢只記本機 localStorage（skyfun-awm-static-ack-v1）；
 *   閱畢名單借用最新一篇既有記錄的唯讀 ack_status 取得應閱名單（全部視為未閱，本機已簽收的登入者除外）。
 */
(function () {
    'use strict';

    var ROOT_ID = 'admin-weekly-meeting-root';
    var FOLD_ID = 'admin-meeting-zone';
    var LS_KEY = 'skyfun-awm-preview-v1';
    var FULL_NAMES = ['簡為倢', '邱奕棋', '黃怡婷', '陳柏勳'];
    var EDITOR_TITLES = ['主管', '行政專員組長'];
    var AUDIENCE_TEAM = '行政管理部';
    var WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
    var STATIC_ACK_KEY = 'skyfun-awm-static-ack-v1';
    var STATIC_HOST = 'skyfun-toolbox-preview.pages.dev';

    var state = {
        mode: 'idle', // idle | loading | live | preview | denied | error | login
        list: [],
        canEdit: false,
        isAudience: false,
        audienceTotal: 0,
        openId: null,
        detail: null,
        status: null,
        editing: null,
        busy: false,
        msg: '',
        msgTone: ''
    };

    /* ---------- 小工具 ---------- */
    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function isSafeUrl(u) {
        return /^https?:\/\/[^\s<>"']+$/i.test(String(u == null ? '' : u).trim());
    }
    /** 內容：先整段跳脫，再把 **粗體** 與 http(s) 網址轉成安全標籤；換行交給 CSS white-space: pre-wrap */
    function formatContent(text) {
        var h = esc(text);
        h = h.replace(/\*\*([^*\n]{1,200})\*\*/g, '<strong>$1</strong>');
        h = h.replace(/https?:\/\/[^\s<>"']+/gi, function (u) {
            var trail = '';
            var m = /[),.，。；！？!?]+$/.exec(u);
            if (m) { trail = m[0]; u = u.slice(0, -trail.length); }
            return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>' + trail;
        });
        return h;
    }
    function sortItems(items) {
        return (Array.isArray(items) ? items.slice() : []).sort(function (a, b) {
            var d = String(b.date || '').localeCompare(String(a.date || ''));
            return d || (Number(b.id) || 0) - (Number(a.id) || 0);
        });
    }
    /** 2026-12-21 → 115/12/21（一） */
    function fmtDate(iso) {
        var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
        if (!m) return esc(iso || '');
        var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
        return (+m[1] - 1911) + '/' + m[2] + '/' + m[3] + '（' + WEEKDAYS[d.getUTCDay()] + '）';
    }
    /** 時間戳 → 台北 YYYY/MM/DD HH:mm */
    function fmtWhen(iso) {
        var d = new Date(iso);
        if (!iso || isNaN(d.getTime())) return '';
        var t = new Date(d.getTime() + 8 * 3600 * 1000);
        var p = function (n) { return String(n).padStart(2, '0'); };
        return t.getUTCFullYear() + '/' + p(t.getUTCMonth() + 1) + '/' + p(t.getUTCDate()) + ' ' + p(t.getUTCHours()) + ':' + p(t.getUTCMinutes());
    }
    function taipeiToday() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); }
    /** 預設會議日期：台北今天往前最近的週一 */
    function lastMonday() {
        var d = new Date(taipeiToday() + 'T00:00:00Z');
        var back = (d.getUTCDay() + 6) % 7;
        d.setUTCDate(d.getUTCDate() - back);
        return d.toISOString().slice(0, 10);
    }
    function ackBadge(item, isAudience) {
        if (!isAudience) return '<span class="awm-badge awm-badge--na">不需簽收</span>';
        return item && item.acked
            ? '<span class="awm-badge awm-badge--ok">✅ 已閱</span>'
            : '<span class="awm-badge awm-badge--warn">⚠️ 未閱</span>';
    }

    function auth() { return window.skyfunAuth; }
    function token() { try { return (auth() && auth().getToken && auth().getToken()) || ''; } catch (e) { return ''; } }
    function me() {
        try { return (auth() && auth().getUser && auth().getUser()) || {}; } catch (e) { return {}; }
    }
    function meName() { var u = me(); return String(u.name || u.username || '').trim(); }
    function canEditLocal(u) {
        u = u || me();
        var name = String(u.name || '').trim();
        if (FULL_NAMES.indexOf(name) >= 0) return true;
        return String(u.team || '').trim() === AUDIENCE_TEAM && EDITOR_TITLES.indexOf(String(u.jobTitle || u.job_title || '').trim()) >= 0;
    }
    function isMissingFn(e) {
        var code = String((e && e.code) || '');
        var msg = String((e && e.message) || '');
        return code === 'PGRST202' || code === '42883' || code === '404' || /could not find the function|does not exist|404/i.test(msg);
    }

    /* ---------- 預覽模式（localStorage） ---------- */
    var SAMPLE_ROSTER = [
        ['示意-王主管', '主管', true], ['示意-李組長', '行政專員組長', true], ['示意-張專員', '行政專員', true],
        ['示意-陳專員', '行政專員', true], ['示意-林專員', '行政專員', false], ['示意-黃專員', '行政專員', true],
        ['示意-吳專員', '行政專員', false], ['示意-周專員', '行政專員', true], ['示意-鄭專員', '行政專員', true],
        ['示意-許專員', '行政專員', true]
    ];
    function previewSeed() {
        var roster = SAMPLE_ROSTER.map(function (r, i) {
            return { id: 'demo-' + (i + 1), name: r[0], title: r[1], lineBound: r[2] };
        });
        var acks = {};
        acks['1'] = { 'demo-1': '2026-12-14T08:10:00Z', 'demo-2': '2026-12-14T09:00:00Z', 'demo-3': '2026-12-15T01:30:00Z', 'demo-6': '2026-12-16T02:00:00Z' };
        return {
            seq: 2,
            items: [{
                id: 1, date: '2026-12-14', title: '行政週會會議記錄（範例）', published: true,
                content: '（這是預覽用的範例內容）\n一、上週事項追蹤\n  1. 客訴登錄回報：請於當日完成。\n  2. **到期點交** 請提早一週通知。\n二、本週重點\n  ・參考資料：https://toolbox.skyfunsystem.com/\n\n三、臨時動議：無',
                attachmentUrl: '', attachmentName: '', createdByName: '範例', updatedByName: '範例',
                createdAt: '2026-12-14T07:00:00Z', updatedAt: '2026-12-14T07:00:00Z'
            }],
            acks: acks,
            roster: roster
        };
    }
    function pvLoad() {
        try {
            var d = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
            if (d && Array.isArray(d.items) && Array.isArray(d.roster) && d.acks) return d;
        } catch (e) { /* 壞資料就重建 */ }
        var s = previewSeed();
        pvSave(s);
        return s;
    }
    function pvSave(d) { try { localStorage.setItem(LS_KEY, JSON.stringify(d)); } catch (e) { /* 無痕模式等：只存在記憶體 */ } }
    /** 預覽：登入者以「你（預覽試用）」加入示意名單，讓非行政管理部的人也能試點閱畢 */
    var PV_ME = 'demo-me';
    function pvRoster(d) {
        var name = meName() || '預覽使用者';
        return d.roster.concat([{ id: PV_ME, name: name + '（你，預覽試用）', title: String(me().jobTitle || me().job_title || ''), lineBound: true }]);
    }
    var preview = {
        list: function () {
            var d = pvLoad();
            var roster = pvRoster(d);
            return {
                ok: true, canEdit: canEditLocal(), isAudience: true, audienceTotal: roster.length,
                items: d.items.map(function (m) {
                    var a = d.acks[String(m.id)] || {};
                    return { id: m.id, date: m.date, title: m.title, published: m.published, hasAttachment: !!m.attachmentUrl,
                        acked: !!a[PV_ME], ackedAt: a[PV_ME] || null,
                        readCount: roster.filter(function (u) { return a[u.id]; }).length };
                })
            };
        },
        get: function (id) {
            var d = pvLoad();
            var m = d.items.filter(function (x) { return String(x.id) === String(id); })[0];
            if (!m) return { ok: false, error: '找不到這篇會議記錄' };
            var a = d.acks[String(m.id)] || {};
            var item = Object.assign({}, m, { acked: !!a[PV_ME], ackedAt: a[PV_ME] || null });
            return { ok: true, canEdit: canEditLocal(), isAudience: true, item: item };
        },
        upsert: function (p) {
            if (!canEditLocal()) return { ok: false, forbidden: true, error: '只有管理者可以上稿會議記錄' };
            var d = pvLoad();
            var now = new Date().toISOString();
            if (!p.date) return { ok: false, error: '請填會議日期' };
            if (!String(p.title || '').trim()) return { ok: false, error: '請填標題' };
            if (p.attachmentUrl && !isSafeUrl(p.attachmentUrl)) return { ok: false, error: '附件連結需為 http:// 或 https:// 開頭的網址' };
            var rec = { date: p.date, title: String(p.title).trim(), content: p.content || '', attachmentUrl: String(p.attachmentUrl || '').trim(),
                attachmentName: String(p.attachmentName || '').trim(), published: p.published !== false, updatedByName: meName() || '預覽使用者', updatedAt: now };
            if (p.id != null) {
                var cur = d.items.filter(function (x) { return String(x.id) === String(p.id); })[0];
                if (!cur) return { ok: false, error: '找不到這篇會議記錄' };
                Object.assign(cur, rec);
                pvSave(d);
                return { ok: true, id: cur.id, created: false };
            }
            d.seq = (d.seq || 1) + 1;
            var id = d.seq;
            d.items.push(Object.assign({ id: id, createdByName: rec.updatedByName, createdAt: now }, rec));
            pvSave(d);
            return { ok: true, id: id, created: true };
        },
        ack: function (id) {
            var d = pvLoad();
            var a = d.acks[String(id)] = d.acks[String(id)] || {};
            var already = !!a[PV_ME];
            if (!already) a[PV_ME] = new Date().toISOString();
            pvSave(d);
            return { ok: true, id: id, at: a[PV_ME], already: already };
        },
        status: function (id) {
            var d = pvLoad();
            var a = d.acks[String(id)] || {};
            var roster = pvRoster(d);
            var read = roster.filter(function (u) { return a[u.id]; }).map(function (u) { return Object.assign({ at: a[u.id] }, u); })
                .sort(function (x, y) { return String(x.at).localeCompare(String(y.at)); });
            var unread = roster.filter(function (u) { return !a[u.id]; });
            var total = roster.length;
            return { ok: true, id: id, isAudience: true, total: total, readCount: read.length, unreadCount: unread.length,
                percent: total ? Math.round(read.length * 100 / total) : 0, read: read, unread: unread, sample: true };
        }
    };

    /* ---------- 測試站靜態會議記錄（不寫資料庫） ---------- */
    function isStaticHost(h) {
        if (h == null) { try { h = window.location.hostname; } catch (e) { h = ''; } }
        h = String(h || '').toLowerCase();
        return h === STATIC_HOST || (h.length > STATIC_HOST.length + 1 && h.slice(-(STATIC_HOST.length + 1)) === '.' + STATIC_HOST) ||
            h === 'localhost' || h === '127.0.0.1';
    }
    function staticAll() {
        if (!isStaticHost()) return [];
        var arr = window.ADMIN_WEEKLY_MEETING_STATIC;
        return (Array.isArray(arr) ? arr : []).filter(function (s) {
            return s && /^static-/.test(String(s.id || '')) && /^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) && s.published !== false;
        });
    }
    function staticFind(id) { return staticAll().filter(function (s) { return String(s.id) === String(id); })[0] || null; }
    function isStaticId(id) { return /^static-/.test(String(id == null ? '' : id)) && !!staticFind(id); }
    /** 本機簽收的使用者鍵：預覽模式＝示意名單中的「你」；正式模式＝帳號 id（沒有就用姓名） */
    function staticUserKey() {
        if (state.mode === 'preview') return PV_ME;
        var u = me();
        return String(u.id || u.userId || u.username || meName() || 'me');
    }
    function stAckLoad() {
        try { var d = JSON.parse(localStorage.getItem(STATIC_ACK_KEY) || 'null'); if (d && typeof d === 'object') return d; } catch (e) { /* 壞資料就重建 */ }
        return {};
    }
    function stAckAt(id) { var a = stAckLoad()[String(id)] || {}; return a[staticUserKey()] || null; }
    function stAckSave(id) {
        var d = stAckLoad();
        var a = d[String(id)] = d[String(id)] || {};
        var k = staticUserKey();
        var already = !!a[k];
        if (!already) a[k] = new Date().toISOString();
        try { localStorage.setItem(STATIC_ACK_KEY, JSON.stringify(d)); } catch (e) { /* 無痕模式等：只存在記憶體 */ }
        return { at: a[k], already: already };
    }
    function staticListItem(s) {
        var at = state.isAudience ? stAckAt(s.id) : null;
        return { id: s.id, date: s.date, title: s.title, published: true, hasAttachment: false, isStatic: true,
            acked: !!at, ackedAt: at, readCount: at ? 1 : 0 };
    }
    /** 資料庫列表＋靜態篇（資料庫已有同一會議日期就不加） */
    function mergeStatic(items) {
        var list = Array.isArray(items) ? items.slice() : [];
        staticAll().forEach(function (s) {
            var dup = list.some(function (m) { return !m.isStatic && String(m.date || '').slice(0, 10) === s.date; });
            if (!dup && !list.some(function (m) { return String(m.id) === String(s.id); })) list.push(staticListItem(s));
        });
        return list;
    }
    function staticDetail(s) {
        var at = state.isAudience ? stAckAt(s.id) : null;
        return { id: s.id, date: s.date, title: s.title, content: String(s.content || ''), published: true, isStatic: true,
            attachmentUrl: '', attachmentName: '', createdByName: s.createdByName || '', acked: !!at, ackedAt: at };
    }
    /** 靜態篇閱畢名單：借最新一篇既有記錄的唯讀 ack_status 取應閱名單；全部視為未閱（本機已簽收的登入者除外） */
    async function staticStatus(s) {
        var at = state.isAudience ? stAckAt(s.id) : null;
        var base = state.list.filter(function (m) { return !m.isStatic && m.id != null; })[0];
        var src = null;
        if (base) {
            try { src = await call(API.status, base.id); } catch (e) { src = null; }
        }
        if (src && src.ok && Array.isArray(src.read) && Array.isArray(src.unread)) {
            var myId = staticUserKey();
            var myName = meName();
            var people = src.read.concat(src.unread).map(function (u) {
                return { id: u.id, name: u.name, title: u.title, lineBound: u.lineBound };
            });
            var mine = null;
            if (at) {
                mine = people.filter(function (u) { return String(u.id) === myId; })[0] ||
                    people.filter(function (u) { return myName && String(u.name || '').trim() === myName; })[0] || null;
            }
            var read = mine ? [Object.assign({ at: at }, mine)] : [];
            var unread = people.filter(function (u) { return u !== mine; }).sort(function (x, y) { return String(x.name || '').localeCompare(String(y.name || '')); });
            var total = people.length;
            return { ok: true, id: s.id, isAudience: src.isAudience, total: total, readCount: read.length, unreadCount: unread.length,
                percent: total ? Math.round(read.length * 100 / total) : 0, read: read, unread: unread,
                sample: !!src.sample, staticPreview: true };
        }
        var t = Number(state.audienceTotal) || 0;
        var rc = at && t ? 1 : 0;
        return { ok: true, id: s.id, total: t, readCount: rc, unreadCount: Math.max(0, t - rc), percent: t ? Math.round(rc * 100 / t) : 0,
            read: [], unread: [], staticPreview: true, rosterUnavailable: true };
    }
    /** 靜態篇輕量 Markdown：每行先跳脫（formatContent），只轉 #／##／###、---、- 清單、1. 清單（保留數字）、| 表格 */
    function formatMarkdownLite(text) {
        var lines = String(text == null ? '' : text).split('\n');
        var out = [];
        var i = 0;
        var cells = function (row) {
            return row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); });
        };
        var isSep = function (row) { return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/.test(row.trim()); };
        while (i < lines.length) {
            var line = lines[i];
            var t = line.trim();
            var m;
            if (!t) { i += 1; continue; }
            if ((m = /^(#{1,3})\s+(.*)$/.exec(t))) {
                var lv = m[1].length;
                out.push('<div class="awm-md-h awm-md-h' + lv + '" role="heading" aria-level="' + (lv + 3) + '">' + formatContent(m[2]) + '</div>');
                i += 1; continue;
            }
            if (/^-{3,}$/.test(t)) { out.push('<hr class="awm-md-hr">'); i += 1; continue; }
            if (/^\|/.test(t)) {
                var rows = [];
                while (i < lines.length && /^\|/.test(lines[i].trim())) { rows.push(lines[i]); i += 1; }
                var head = cells(rows[0]);
                var body = rows.slice(isSep(rows[1] || '') ? 2 : 1).filter(function (r) { return !isSep(r); });
                out.push('<div class="awm-md-table-wrap"><table class="awm-md-table"><thead><tr>' +
                    head.map(function (c) { return '<th scope="col">' + formatContent(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
                    body.map(function (r) {
                        return '<tr>' + cells(r).map(function (c, k) {
                            return '<td data-label="' + esc(head[k] || '') + '">' + formatContent(c) + '</td>';
                        }).join('') + '</tr>';
                    }).join('') + '</tbody></table></div>');
                continue;
            }
            if (/^\s*(-\s+|\d+\.\s+)/.test(line)) {
                var html = '<ul class="awm-md-list">';
                var open2 = false;
                while (i < lines.length && /^\s*(-\s+|\d+\.\s+)/.test(lines[i])) {
                    var L = lines[i];
                    var indent = /^\s*/.exec(L)[0].length;
                    var bullet = /^\s*-\s+/.test(L);
                    var body2 = bullet ? L.replace(/^\s*-\s+/, '') : L.replace(/^\s+/, '');
                    var cls = bullet ? 'awm-md-li' : 'awm-md-li awm-md-li--num';
                    if (indent >= 2) {
                        if (!open2) { html = html.replace(/<\/li>$/, ''); html += '<ul class="awm-md-list awm-md-list--sub">'; open2 = true; }
                    } else if (open2) { html += '</ul></li>'; open2 = false; }
                    html += '<li class="' + cls + '">' + formatContent(body2) + '</li>';
                    i += 1;
                }
                if (open2) html += '</ul></li>';
                out.push(html + '</ul>');
                continue;
            }
            out.push('<p class="awm-md-p">' + formatContent(t) + '</p>');
            i += 1;
        }
        return out.join('');
    }

    /* ---------- 資料存取 ---------- */
    async function call(fn, args) {
        if (state.mode === 'preview') return preview[fn.local](args);
        var a = auth();
        try {
            return await a.rpc(fn.rpc, Object.assign({ p_token: token() }, fn.args(args)));
        } catch (e) {
            if (isMissingFn(e)) {
                state.mode = 'preview';
                return preview[fn.local](args);
            }
            throw e;
        }
    }
    var API = {
        list: { rpc: 'admin_weekly_meeting_list', local: 'list', args: function () { return {}; } },
        get: { rpc: 'admin_weekly_meeting_get', local: 'get', args: function (id) { return { p_id: Number(id) }; } },
        status: { rpc: 'admin_weekly_meeting_ack_status', local: 'status', args: function (id) { return { p_id: Number(id) }; } },
        ack: { rpc: 'admin_weekly_meeting_ack', local: 'ack', args: function (id) { return { p_id: Number(id) }; } },
        upsert: {
            rpc: 'admin_weekly_meeting_upsert', local: 'upsert', args: function (p) {
                return { p_id: p.id == null ? null : Number(p.id), p_date: p.date, p_title: p.title, p_content: p.content,
                    p_attachment_url: p.attachmentUrl || '', p_attachment_name: p.attachmentName || '', p_published: p.published !== false };
            }
        }
    };

    function setMsg(text, tone) { state.msg = text || ''; state.msgTone = tone || ''; }

    async function loadList() {
        var a = auth();
        if (!a || typeof a.rpc !== 'function' || !token()) {
            if (state.mode !== 'preview') { state.mode = 'login'; paint(); return; }
        }
        if (state.mode !== 'preview') state.mode = 'loading';
        paint();
        try {
            var r = await call(API.list);
            if (r && r.ok) {
                if (state.mode !== 'preview') state.mode = 'live';
                state.canEdit = !!r.canEdit;
                state.isAudience = !!r.isAudience;
                state.audienceTotal = r.audienceTotal || 0;
                state.list = sortItems(mergeStatic(r.items));
            } else if (r && r.forbidden) {
                state.mode = 'denied';
            } else {
                state.mode = 'error';
                setMsg((r && r.error) || '讀取會議記錄失敗', 'warn');
            }
        } catch (e) {
            state.mode = 'error';
            setMsg('讀取會議記錄失敗：' + ((e && e.message) || '請稍後再試'), 'warn');
        }
        paint();
        if (state.openId != null && (state.mode === 'live' || state.mode === 'preview')) await openDetail(state.openId, true);
    }

    async function openDetail(id, quiet) {
        state.openId = id;
        state.editing = null;
        if (!quiet) { state.detail = null; state.status = null; setMsg(''); }
        paint();
        if (isStaticId(id)) {
            // 測試站靜態篇：不呼叫 admin_weekly_meeting_get，內容直接用靜態資料
            var sd = staticFind(id);
            state.detail = staticDetail(sd);
            paint();
            try { state.status = await staticStatus(sd); } catch (e) { state.status = null; }
            if (state.status) state.list.forEach(function (x) { if (String(x.id) === String(id)) x.readCount = state.status.readCount; });
            paint();
            return;
        }
        try {
            var g = await call(API.get, id);
            if (!g || !g.ok) { setMsg((g && g.error) || '讀取失敗', 'warn'); state.openId = null; paint(); return; }
            state.detail = g.item;
            if (typeof g.isAudience === 'boolean') state.isAudience = g.isAudience;
            if (typeof g.canEdit === 'boolean') state.canEdit = g.canEdit;
            var s = await call(API.status, id);
            state.status = s && s.ok ? s : null;
        } catch (e) {
            setMsg('讀取失敗：' + ((e && e.message) || '請稍後再試'), 'warn');
        }
        paint();
    }

    async function doAck() {
        if (state.busy || !state.detail) return;
        if (state.detail.isStatic || isStaticId(state.detail.id)) return doStaticAck();
        state.busy = true; paint();
        try {
            var r = await call(API.ack, state.detail.id);
            if (r && r.ok) {
                setMsg(r.already ? '你先前已簽收過，不會重複記錄。' : '已記錄：你已閱讀並知悉這篇會議記錄。', 'ok');
                state.detail.acked = true;
                state.detail.ackedAt = r.at;
                state.list.forEach(function (x) { if (String(x.id) === String(state.detail.id)) { x.acked = true; x.ackedAt = r.at; } });
                var s = await call(API.status, state.detail.id);
                if (s && s.ok) {
                    state.status = s;
                    state.list.forEach(function (x) { if (String(x.id) === String(state.detail.id)) x.readCount = s.readCount; });
                }
            } else setMsg((r && r.error) || '簽收失敗', 'warn');
        } catch (e) {
            setMsg('簽收失敗：' + ((e && e.message) || '請稍後再試'), 'warn');
        } finally {
            state.busy = false;
            paint();
        }
    }

    /** 靜態篇簽收：只寫本機 localStorage（STATIC_ACK_KEY），絕不呼叫 admin_weekly_meeting_ack 或任何寫入 RPC */
    async function doStaticAck() {
        var d = state.detail;
        var s = staticFind(d.id);
        if (!s || !state.isAudience) return;
        state.busy = true; paint();
        try {
            var r = stAckSave(s.id);
            setMsg(r.already ? '你先前已在本機簽收過，不會重複記錄。' : '已記錄在本機：你已閱讀並知悉這篇會議記錄（測試站預覽，未寫入資料庫）。', 'ok');
            d.acked = true;
            d.ackedAt = r.at;
            state.list.forEach(function (x) { if (String(x.id) === String(d.id)) { x.acked = true; x.ackedAt = r.at; } });
            var st = await staticStatus(s);
            if (st && st.ok) {
                state.status = st;
                state.list.forEach(function (x) { if (String(x.id) === String(d.id)) x.readCount = st.readCount; });
            }
        } catch (e) {
            setMsg('簽收失敗：' + ((e && e.message) || '請稍後再試'), 'warn');
        } finally {
            state.busy = false;
            paint();
        }
    }

    async function doSave(form) {
        if (state.busy) return;
        var p = {
            id: state.editing && state.editing.id != null ? state.editing.id : null,
            date: form.querySelector('[name="awm-date"]').value,
            title: form.querySelector('[name="awm-title"]').value,
            content: form.querySelector('[name="awm-content"]').value,
            attachmentUrl: form.querySelector('[name="awm-url"]').value.trim(),
            attachmentName: form.querySelector('[name="awm-url-name"]').value.trim(),
            published: form.querySelector('[name="awm-published"]').checked
        };
        state.editing = Object.assign({}, state.editing, p);
        if (!p.date) { setMsg('請填會議日期', 'warn'); paint(); return; }
        if (!p.title.trim()) { setMsg('請填標題', 'warn'); paint(); return; }
        if (p.attachmentUrl && !isSafeUrl(p.attachmentUrl)) { setMsg('附件連結需為 http:// 或 https:// 開頭的網址', 'warn'); paint(); return; }
        state.busy = true; paint();
        try {
            var r = await call(API.upsert, p);
            if (r && r.ok) {
                state.editing = null;
                state.busy = false;
                setMsg(r.created ? '已新增會議記錄。' : '已更新會議記錄。', 'ok');
                var keep = state.msg;
                state.openId = r.id;
                await loadList();
                if (state.openId == null) await openDetail(r.id, true);
                setMsg(keep, 'ok');
                paint();
                return;
            }
            setMsg((r && r.error) || '儲存失敗', 'warn');
        } catch (e) {
            setMsg('儲存失敗：' + ((e && e.message) || '請稍後再試'), 'warn');
        }
        state.busy = false;
        paint();
    }

    /* ---------- 畫面 ---------- */
    function headHtml() {
        var badge = state.mode === 'preview'
            ? '<span class="awm-preview-badge" title="資料庫尚未套用 supabase/pending-admin-weekly-meeting-20261219">預覽模式（資料庫尚未更新，資料只存在本機）</span>'
            : '';
        var add = (state.mode === 'live' || state.mode === 'preview') && state.canEdit && !state.editing
            ? '<button type="button" class="awm-btn awm-btn--primary" data-awm="new">＋ 新增會議記錄</button>' : '';
        return '<div class="awm-head"><h3 class="awm-title">📝 每週會議記錄</h3>' + badge +
            '<div class="awm-head-actions">' + add + '<button type="button" class="awm-btn" data-awm="reload">重新整理</button></div></div>' +
            '<p class="awm-sub">每週一行政週會的會議記錄。行政人力明細表在職同仁請閱讀後按「已閱讀並知悉」；每週三 14:00 會以 LINE 提醒尚未簽收的同仁。</p>';
    }
    function msgHtml() {
        if (!state.msg) return '';
        return '<div class="awm-msg awm-msg--' + (state.msgTone || 'info') + '" role="status">' + esc(state.msg) + '</div>';
    }
    function listHtml() {
        if (!state.list.length) return '<p class="awm-empty">目前還沒有會議記錄。</p>';
        var rows = state.list.map(function (m) {
            var on = String(state.openId) === String(m.id);
            var total = state.audienceTotal;
            var count = typeof m.readCount === 'number' && total ? '<span class="awm-count">已閱 ' + m.readCount + '／' + total + '</span>' : '';
            return '<li><button type="button" class="awm-row' + (on ? ' is-on' : '') + '" data-awm="open" data-id="' + esc(m.id) + '">' +
                '<span class="awm-row-date">' + fmtDate(m.date) + '</span>' +
                '<span class="awm-row-title">' + esc(m.title) + (m.published === false ? ' <span class="awm-badge awm-badge--draft">未發布</span>' : '') +
                (m.isStatic ? ' <span class="awm-badge awm-badge--static" title="測試站預覽：尚未上架資料庫">測試站預覽</span>' : '') +
                (m.hasAttachment ? ' <span aria-label="有附件">📎</span>' : '') + '</span>' +
                count + ackBadge(m, state.isAudience) + '</button></li>';
        }).join('');
        return '<ul class="awm-list">' + rows + '</ul>';
    }
    function personHtml(u, withTime) {
        return '<li class="awm-person"><span class="awm-person-name">' + esc(u.name) + '</span>' +
            (u.title ? '<span class="awm-person-title">' + esc(u.title) + '</span>' : '') +
            (withTime && u.at ? '<span class="awm-person-at">' + esc(fmtWhen(u.at)) + '</span>' : '') +
            (u.lineBound === false ? '<span class="awm-badge awm-badge--noline" title="週三自動提醒無法送達">未綁 LINE</span>' : '') + '</li>';
    }
    function statusHtml() {
        var s = state.status;
        if (!s) return '<div class="awm-status"><p class="awm-empty">閱畢名單讀取中…</p></div>';
        var pct = Math.max(0, Math.min(100, Number(s.percent) || 0));
        var noLine = (s.unread || []).filter(function (u) { return u.lineBound === false; }).length;
        return '<div class="awm-status">' +
            '<h4>閱畢知悉狀況' + (s.sample || state.mode === 'preview' ? ' <span class="awm-badge awm-badge--sample">示意名單</span>' : '') + '</h4>' +
            '<div class="awm-stats"><span>應閱 <b>' + (s.total || 0) + '</b> 人</span><span>已閱 <b>' + (s.readCount || 0) + '</b></span>' +
            '<span>未閱 <b>' + (s.unreadCount || 0) + '</b></span><span><b>' + pct + '%</b></span></div>' +
            '<div class="awm-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><i style="width:' + pct + '%"></i></div>' +
            '<p class="awm-note">應閱名單＝行政人力明細表在職同仁。' + (noLine ? '標示「未綁 LINE」的 ' + noLine + ' 位未閱同仁收不到週三自動提醒，請另行通知。' : '') + '</p>' +
            (s.staticPreview ? '<p class="awm-note awm-static-note">測試站預覽：這篇尚未上架資料庫，閱畢狀況只反映本機簽收，其他同仁一律顯示未閱。</p>' : '') +
            (s.rosterUnavailable ? '<p class="awm-note awm-static-note">暫時取不到應閱名單，只顯示應閱人數。</p></div>' :
            '<div class="awm-cols"><div><h5>⚠️ 未閱（' + (s.unread || []).length + '）</h5><ul class="awm-people">' + (s.unread || []).map(function (u) { return personHtml(u, false); }).join('') + '</ul></div>' +
            '<div><h5>✅ 已閱（' + (s.read || []).length + '）</h5><ul class="awm-people">' + (s.read || []).map(function (u) { return personHtml(u, true); }).join('') + '</ul></div></div></div>');
    }
    function ackHtml(d) {
        if (!state.isAudience) return '<div class="awm-ack awm-ack--na">你不在應閱名單（行政人力明細表在職同仁），不需簽收；可查看下方閱畢名單。</div>';
        if (d.isStatic) {
            var stNote = '<span class="awm-note awm-static-note">（測試站預覽：只記在本機，不會寫入資料庫）</span>';
            if (d.acked) return '<div class="awm-ack awm-ack--ok">✅ 你已於 ' + esc(fmtWhen(d.ackedAt)) + ' 閱讀並知悉。' + stNote + '</div>';
            return '<div class="awm-ack"><button type="button" class="awm-btn awm-btn--primary" data-awm="ack"' + (state.busy ? ' disabled' : '') + '>已閱讀並知悉</button>' + stNote + '</div>';
        }
        if (d.acked) return '<div class="awm-ack awm-ack--ok">✅ 你已於 ' + esc(fmtWhen(d.ackedAt)) + ' 閱讀並知悉。</div>';
        if (d.published === false) return '<div class="awm-ack awm-ack--na">這篇尚未發布，發布後才能簽收。</div>';
        return '<div class="awm-ack"><button type="button" class="awm-btn awm-btn--primary" data-awm="ack"' + (state.busy ? ' disabled' : '') + '>已閱讀並知悉</button>' +
            (state.mode === 'preview' ? '<span class="awm-note">（預覽：只記在本機）</span>' : '') + '</div>';
    }
    function detailHtml() {
        if (state.openId == null) return '';
        var d = state.detail;
        if (!d) return '<div class="awm-detail"><p class="awm-empty">讀取中…</p></div>';
        var attach = d.attachmentUrl && isSafeUrl(d.attachmentUrl)
            ? '<p class="awm-attach">📎 <a href="' + esc(d.attachmentUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(d.attachmentName || '附件連結') + '</a></p>' : '';
        var meta = [d.createdByName ? '上稿：' + d.createdByName : '', d.updatedAt ? '最後更新：' + fmtWhen(d.updatedAt) + (d.updatedByName ? '（' + d.updatedByName + '）' : '') : '']
            .filter(Boolean).join('　');
        return '<div class="awm-detail">' +
            '<div class="awm-detail-head"><button type="button" class="awm-btn" data-awm="close">← 回列表</button>' +
            (state.canEdit && !d.isStatic ? '<button type="button" class="awm-btn" data-awm="edit">✏️ 編輯</button>' : '') + '</div>' +
            '<h4 class="awm-detail-title">' + fmtDate(d.date) + '｜' + esc(d.title) + (d.published === false ? ' <span class="awm-badge awm-badge--draft">未發布</span>' : '') + '</h4>' +
            (meta ? '<p class="awm-meta">' + esc(meta) + '</p>' : '') +
            (d.isStatic ? '<div class="awm-content awm-md">' + formatMarkdownLite(d.content) + '</div>'
                : '<div class="awm-content">' + formatContent(d.content) + '</div>') + attach + ackHtml(d) + statusHtml() + '</div>';
    }
    function editorHtml() {
        var e = state.editing;
        return '<form class="awm-form" data-awm-form>' +
            '<h4>' + (e.id != null ? '編輯會議記錄' : '新增會議記錄') + '</h4>' +
            '<label>會議日期<input type="date" name="awm-date" required value="' + esc(e.date || '') + '"></label>' +
            '<label>標題<input type="text" name="awm-title" maxlength="200" required value="' + esc(e.title || '') + '" placeholder="例：115/12/21 行政週會會議記錄"></label>' +
            '<label>內容（純文字；換行會保留，**文字** 顯示粗體，網址自動變連結）<textarea name="awm-content" rows="12" maxlength="50000">' + esc(e.content || '') + '</textarea></label>' +
            '<label>附件連結（選填，http/https）<input type="url" name="awm-url" maxlength="1000" value="' + esc(e.attachmentUrl || '') + '" placeholder="https://"></label>' +
            '<label>附件名稱（選填）<input type="text" name="awm-url-name" maxlength="200" value="' + esc(e.attachmentName || '') + '" placeholder="例：週會簡報"></label>' +
            '<label class="awm-check"><input type="checkbox" name="awm-published"' + (e.published === false ? '' : ' checked') + '> 發布（取消勾選＝草稿，只有管理者看得到）</label>' +
            '<div class="awm-form-actions"><button type="submit" class="awm-btn awm-btn--primary"' + (state.busy ? ' disabled' : '') + '>' + (state.busy ? '儲存中…' : '儲存') + '</button>' +
            '<button type="button" class="awm-btn" data-awm="cancel">取消</button></div></form>';
    }
    function bodyHtml() {
        switch (state.mode) {
            case 'idle':
            case 'loading': return '<p class="awm-empty">讀取中…</p>';
            case 'login': return '<p class="awm-empty">請先登入工具箱後查看會議記錄。</p>';
            case 'denied': return '<p class="awm-empty">每週會議記錄僅開放行政專區與業務主管瀏覽。</p>';
            case 'error': return '';
        }
        if (state.editing) return editorHtml();
        if (state.openId != null) return detailHtml();
        return listHtml();
    }
    function paint() {
        var root = document.getElementById(ROOT_ID);
        if (!root) return;
        root.innerHTML = headHtml() + msgHtml() + bodyHtml();
    }

    /* ---------- 事件 ---------- */
    function onClick(e) {
        var b = e.target.closest('[data-awm]');
        if (!b) return;
        var act = b.getAttribute('data-awm');
        if (act === 'reload') { setMsg(''); loadList(); }
        else if (act === 'open') openDetail(b.getAttribute('data-id'));
        else if (act === 'close') { state.openId = null; state.detail = null; state.status = null; setMsg(''); paint(); }
        else if (act === 'ack') doAck();
        else if (act === 'new') { setMsg(''); state.editing = { id: null, date: lastMonday(), title: '', content: '', attachmentUrl: '', attachmentName: '', published: true }; paint(); }
        else if (act === 'edit' && state.detail && !state.detail.isStatic) { setMsg(''); state.editing = Object.assign({}, state.detail); paint(); }
        else if (act === 'cancel') { state.editing = null; setMsg(''); paint(); }
    }
    function onSubmit(e) {
        if (!e.target.matches('[data-awm-form]')) return;
        e.preventDefault();
        doSave(e.target);
    }

    var started = false;
    function start() {
        var root = document.getElementById(ROOT_ID);
        if (!root || started) return;
        started = true;
        root.addEventListener('click', onClick);
        root.addEventListener('submit', onSubmit);
        var fold = document.getElementById(FOLD_ID);
        var maybeLoad = function () {
            if (fold && !fold.open) return;
            if (state.mode === 'idle' || state.mode === 'login' || state.mode === 'error') loadList();
        };
        if (fold) fold.addEventListener('toggle', maybeLoad);
        document.addEventListener('skyfun-auth-ready', function () {
            if (state.mode === 'login') state.mode = 'idle';
            maybeLoad();
        });
        paint();
        maybeLoad();
    }

    window.AdminWeeklyMeeting = {
        reload: loadList,
        open: openDetail,
        _state: state,
        _test: { esc: esc, formatContent: formatContent, sortItems: sortItems, fmtDate: fmtDate, ackBadge: ackBadge,
            isSafeUrl: isSafeUrl, canEditLocal: canEditLocal, isMissingFn: isMissingFn, lastMonday: lastMonday, LS_KEY: LS_KEY,
            isStaticHost: isStaticHost, mergeStatic: mergeStatic, formatMarkdownLite: formatMarkdownLite, STATIC_ACK_KEY: STATIC_ACK_KEY }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
