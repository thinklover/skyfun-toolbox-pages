/**
 * T-163 管理辦法「閱畢知悉」（行政專區人力名冊上方的 PDF 卡片下、業務主管專區管理辦法卡片下，兩邊共用同一份狀態）
 * - 寫入沿用既有 toolbox_notice_ack_set（只記登入者本人、不重複），自己的狀態用 toolbox_notice_ack_mine
 * - 誰已閱／誰還沒閱：toolbox_doc_ack_status（supabase/pending-doc-ack-20261217，尚未套用時顯示「名單待資料庫更新」）
 * - 畫在所有 [data-doc-ack="<文件代碼>"] 容器；任一邊按下後兩邊一起重畫
 */
(function () {
    'use strict';

    var DOC_ID = 'secretary-policy-1151012';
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
    function isMissingFn(e, r) {
        var code = (e && e.code) || '';
        var msg = String((e && e.message) || (r && r.error) || '');
        return code === 'PGRST202' || code === '42883' || /could not find the function|does not exist/i.test(msg);
    }

    /** 應閱名單 × 閱畢紀錄 → { total, read:[{name,team,at}], unread:[{name,team}] }；只算應閱名單內的人 */
    function summarize(status) {
        var users = (status && Array.isArray(status.users)) ? status.users : [];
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
        }
    }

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
            h += '<span class="dack-pending">登入工具箱後即可按「閱畢知悉」</span>';
        } else if (state.mineAt) {
            h += '<span class="dack-done">✅ 已於 ' + esc(when(state.mineAt)) + ' 閱畢知悉</span>';
        } else {
            h += '<button type="button" class="dack-btn" data-dack-act="ack"' + (state.busy || !state.loaded ? ' disabled' : '') + '>' +
                (state.busy ? '記錄中…' : '✓ 閱畢知悉') + '</button>' +
                '<span class="dack-pending">⚠️ 待確認：請先開啟 PDF 閱讀後按「閱畢知悉」</span>';
        }
        if (state.error) h += '<span class="dack-err">' + esc(state.error) + '</span>';
        h += '</div>';
        if (state.status) {
            var s = summarize(state.status);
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
                    var b = e.target.closest && e.target.closest('[data-dack-act="ack"]');
                    if (b) ack();
                });
            }
        });
    }

    function reload() { if (!state.busy) load(); }

    window.DocAck = { DOC_ID: DOC_ID, paint: paint, reload: reload, summarize: summarize, _when: when, _state: state };
    var start = function () { paint(); load(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
    document.addEventListener('skyfun-auth-ready', function () { load(); });
})();
