/* 業務主管專區：處長代管案件移轉（交接清單）
 * 案件清單：公司系統「媒合管理」（代管姓名＝處長、已生效；同地址的包租＋轉租算一件），由 Worker /api/biz/escrow-cases 唯讀取得。
 * 預設顯示「自己的案件」；簡為倢／邱奕棋／黃怡婷可切換看全部處長（權限由 Worker 與資料庫判斷，前端只負責顯示）。
 * 交接勾選（客服已在小群／修繕保險公證費已申請完畢／房客無呆帳／房客有領取300億／客服已確認完成）：存資料庫函式 escrow_handover_*（supabase/pending-escrow-handover/）；
 * 「房客有領取300億」（2026-12-14 新增）需資料庫新欄位 c_subsidy300（supabase/pending-escrow-handover-300yi-20261214/）；
 * 尚未套用時 list 不回 subsidy300（視為未勾）、set 回「欄位不正確」→ 還原勾選並提示，其他四欄照常可存。
 * 「此案件無客訴」（2026-12-17 T-162 新增）需資料庫新欄位 c_no_complaint（supabase/pending-escrow-no-complaint-20261217/）；
 * 尚未套用時這一欄不計入「可移交」、勾了會還原並提示。同時以 Worker skyfun-toolbox-api 的 /api/crm-complaints 讀「2026業務顧關表」未結案客訴，
 * 用地址（臺／台、全半形、空白、國字數字、樓層）比對；有未結案客訴就在地址下方標紅色警示，且「此案件無客訴」勾選前會再確認。
 * 函式還沒套用時，勾選只暫存在這台電腦並明確標示。抓不到案件就顯示「無資料」，不補數字。
 * 2026-12-18 版面：主列只留基本欄位＋「客服已確認完成」勾選框；點「租賃地址」在該列下方展開其餘勾選項目與狀態；
 * 「下載 CSV」「重新讀取」移到表頭最後一欄（清單為空時放在訊息旁）。
 * 2026-12-18 追加：主列加「未勾選」欄（0 項顯示「全數完成」）。
 * 2026-12-18 expand3（處長 為倢）：「客服已確認完成」不計入缺幾項——未勾選欄、展開區狀態、完成底色、「只看還有未勾的」、
 * 上方統計、CSV 狀態一律只算展開區的檢核項（innerFields／innerDoneCount；缺 c_no_complaint 時 4 項）。
 * 每列最右側先放一顆停用的「轉客服」按鈕（目前尚未開放，沒有串接任何動作）。 */
(function (global) {
    'use strict';

    var RPA_BASE = String(global.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');
    /* 顧關表比對 API：獨立 Worker skyfun-toolbox-api（測試站與正式站統一走 Worker） */
    var TOOLBOX_API_BASE = String(global.SKYFUN_TOOLBOX_API_BASE || 'https://skyfun-toolbox-api.dahwork123.workers.dev').replace(/\/$/, '');
    var LOCAL_KEY = 'bze-local-checks-v1';
    var FIELDS = [
        { key: 'group', label: '客服已在小群', thHtml: '客服已在<br>小群' },
        { key: 'apply', label: '修繕／保險／公證費已申請完畢', thHtml: '修繕／保險／<br>公證費已申請完畢' },
        { key: 'arrears', label: '房客無呆帳', thHtml: '房客無<br>呆帳' },
        { key: 'subsidy300', label: '房客有領取300億', thHtml: '房客有領取<br>300億' },
        { key: 'noComplaint', label: '此案件無客訴', thHtml: '此案件<br>無客訴' },
        { key: 'confirm', label: '客服已確認完成', thHtml: '客服已<br>確認完成' }
    ];
    /* 資料庫還沒加 c_no_complaint 時，「此案件無客訴」不計入可移交 */
    function activeFields() {
        return FIELDS.filter(function (f) { return !(f.key === 'noComplaint' && state.dbOn && state.noComplaintMissing); });
    }
    /* 展開區的檢核項（排除「客服已確認完成」）：缺幾項／可移交／完成底色／篩選／統計／CSV 狀態都用這一組 */
    function innerFields() {
        return activeFields().filter(function (f) { return f.key !== 'confirm'; });
    }
    function innerTotal() { return innerFields().length; }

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
        noComplaintMissing: false,
        crm: null,
        crmLoading: false,
        crmError: '',
        reloadMsg: '',
        reloadFail: false,
        who: '',
        q: '',
        onlyOpen: false,
        hideExpired: false,
        expanded: {}, /* 點地址展開的列（caseKey → true），重畫後仍保持展開 */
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
    /* 展開區檢核項已勾數（不含客服已確認完成） */
    function innerDoneCount(c) {
        var k = checkOf(c);
        return innerFields().reduce(function (n, f) { return n + (k[f.key] ? 1 : 0); }, 0);
    }
    function innerLeft(c) { return innerTotal() - innerDoneCount(c); }

    /* ---------- 地址比對（顧關表） ---------- */
    function cnToNum(t) {
        var d = { '〇': 0, '零': 0, '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
        if (/^[〇零一二兩三四五六七八九]+$/.test(t) && t.length > 1 && !/十|百/.test(t)) {
            return String(Number(t.split('').map(function (c) { return d[c]; }).join('')));
        }
        var n = 0, cur = 0;
        for (var i = 0; i < t.length; i++) {
            var c = t[i];
            if (c === '百') { n += (cur || 1) * 100; cur = 0; }
            else if (c === '十') { n += (cur || 1) * 10; cur = 0; }
            else if (Object.prototype.hasOwnProperty.call(d, c)) cur = d[c];
            else return t;
        }
        return String(n + cur);
    }
    /* 正規化：全形→半形、臺→台、去空白與標點、國字數字→阿拉伯數字（段／巷／弄／號／樓／之）、F→樓、- → 之 */
    function addrNorm(v) {
        var s = String(v == null ? '' : v).replace(/[\uff01-\uff5e]/g, function (c) {
            return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
        }).toLowerCase().replace(/臺/g, '台')
            .replace(/[\t\n\v\f\r \u00a0\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff]+/g, '')
            .replace(/[,，、.。()（）「」『』:：;；'"]/g, '')
            .replace(/^台灣/, '').replace(/^\d{3,6}(?=\D)/, '');
        s = s.replace(/[〇零一二兩三四五六七八九十百]+(?=[段巷弄衖號樓鄰])/g, cnToNum)
            .replace(/之([〇零一二兩三四五六七八九十]+)/g, function (m, a) { return '之' + cnToNum(a); })
            .replace(/(\d+)f(?![a-z])/g, '$1樓')
            .replace(/(\d)[-－‐‑–—~～](?=\d)/g, '$1之')
            .replace(/樓[-－‐‑–—](?=\d)/g, '樓之')
            .replace(/衖/g, '弄');
        return s;
    }
    /* 拆成縣市／鄉鎮區／門牌（到「號」）／樓層（號之後） */
    function addrParts(v) {
        var s = addrNorm(v);
        var city = '', dist = '', m;
        if ((m = s.match(/^(.{2}[市縣])(?=.)/)) && !/[路街道段巷弄號]/.test(m[1])) { city = m[1]; s = s.slice(m[1].length); }
        if ((m = s.match(/^([^路街道段巷弄號\d]{1,3}?[區鄉鎮市])(?=.)/))) { dist = m[1]; s = s.slice(m[1].length); }
        if ((m = s.match(/^[^路街道段巷弄號\d]{1,4}?里(?=.*號)/))) s = s.slice(m[0].length);
        if ((m = s.match(/^\d+鄰/))) s = s.slice(m[0].length);
        var i = s.indexOf('號');
        return { city: city, dist: dist, base: i >= 0 ? s.slice(0, i + 1) : s, floor: i >= 0 ? s.slice(i + 1) : '', hasNo: i >= 0 };
    }
    /* 'exact'＝同門牌同樓層；'nofloor'＝同門牌但其中一邊沒寫樓層（疑似同棟）；''＝不同 */
    function addrMatch(a, b) {
        var x = typeof a === 'string' ? addrParts(a) : a;
        var y = typeof b === 'string' ? addrParts(b) : b;
        if (!x.hasNo || !y.hasNo || !x.base || x.base !== y.base) return '';
        if (x.city && y.city && x.city !== y.city) return '';
        if (x.dist && y.dist && x.dist !== y.dist) return '';
        if (!x.city && !x.dist && !y.city && !y.dist) { /* 都沒有縣市區：門牌相同仍算 */ }
        if (x.floor && y.floor) return x.floor === y.floor ? 'exact' : '';
        if (!x.floor && !y.floor) return 'exact';
        return 'nofloor';
    }
    var crmIndex = null; /* base → [{ item, parts }] */
    function buildCrmIndex() {
        crmIndex = {};
        var items = state.crm && Array.isArray(state.crm.items) ? state.crm.items : [];
        items.forEach(function (it) {
            var p = addrParts(it && it.address);
            if (!p.hasNo) return;
            (crmIndex[p.base] = crmIndex[p.base] || []).push({ item: it, parts: p });
        });
    }
    function crmHitsOf(c) {
        if (!state.crm || !crmIndex) return [];
        var p = addrParts(c.address);
        var list = crmIndex[p.base] || [];
        var out = [];
        list.forEach(function (e) {
            var k = addrMatch(p, e.parts);
            if (k) out.push({ kind: k, item: e.item });
        });
        return out;
    }
    async function loadCrm(force) {
        var t = token();
        state.crmError = '';
        if (!t) { state.crm = null; state.crmError = '尚未登入'; return; }
        state.crmLoading = true;
        try {
            /* 重新讀取：後端略過所有快取重抓試算表；瀏覽器端也加破壞參數＋no-store */
            var res = await fetch(TOOLBOX_API_BASE + '/api/crm-complaints' + (force ? '?refresh=1&_=' + Date.now() : ''),
                { headers: { Authorization: 'Bearer ' + t }, cache: 'no-store' });
            var data = null;
            try { data = await res.json(); } catch (e) { data = null; }
            if (res.status === 404) { state.crm = null; state.crmError = '顧關表比對功能尚未啟用'; }
            else if (!res.ok || !data || data.ok === false) { state.crm = null; state.crmError = (data && data.error) || ('讀取失敗（' + res.status + '）'); }
            else { state.crm = data; }
        } catch (e) {
            state.crm = null;
            state.crmError = '連不上顧關表';
        } finally {
            state.crmLoading = false;
            buildCrmIndex();
            /* 顧關表通常 1～2 秒就回來，不必等公司系統案件撈完才更新畫面 */
            if (state.loading) render();
        }
    }

    /* ---------- 載入 ---------- */
    async function loadCases(force) {
        var t = token();
        if (!t) { state.error = '尚未登入，無法讀取案件'; return; }
        var res;
        try {
            res = await fetch(RPA_BASE + '/api/biz/escrow-cases' + (force ? '?refresh=1' : ''),
                force ? { headers: { 'X-Skyfun-Session': t }, cache: 'no-store' } : { headers: { 'X-Skyfun-Session': t } });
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
        state.noComplaintMissing = false;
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
                    /* 資料庫還沒加 c_no_complaint：每筆都不會有 noComplaint 屬性（沒有任何紀錄時也先當作未啟用） */
                    state.noComplaintMissing = r.items.every(function (it) {
                        return !it || !Object.prototype.hasOwnProperty.call(it, 'noComplaint');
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

    /* 「重新讀取」按鈕：讀取中改字＋disabled 防連點（錯誤頁、表頭、空清單旁的按鈕都套用） */
    function reloadBtnHtml() {
        return '<button type="button" class="bze-btn" data-bze="reload"' + (state.loading ? ' disabled aria-busy="true">讀取中…' : '>重新讀取') + '</button>';
    }
    /* 表頭最後一欄（或空清單訊息旁）的「下載 CSV」＋「重新讀取」小按鈕 */
    function toolsHtml() {
        return '<div class="bze-tools"><button type="button" class="bze-btn" data-bze="csv">下載 CSV</button>' + reloadBtnHtml() + '</div>';
    }
    function syncReloadButtons() {
        var root = $('bze-root');
        if (!root) return;
        Array.prototype.forEach.call(root.querySelectorAll('[data-bze="reload"]'), function (b) {
            b.disabled = !!state.loading;
            b.textContent = state.loading ? '讀取中…' : '重新讀取';
            if (state.loading) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
        });
    }

    async function load(force) {
        if (state.loading) return;
        state.loading = true;
        if (force) { state.reloadMsg = ''; state.reloadFail = false; }
        if (token()) state.crmLoading = true; /* 先標記，第一次重畫就能看到「（重新讀取中…）」 */
        syncReloadButtons();
        render();
        try {
            await Promise.all([loadCases(force), loadChecks(), loadCrm(force)]);
            if (!state.who) state.who = defaultWho();
            else if (!whoValid(state.who)) state.who = defaultWho();
        } catch (e) {
            state.error = state.error || ('讀取失敗：' + ((e && e.message) || '未知錯誤'));
        } finally {
            state.loading = false;
            if (force) {
                var errs = [];
                if (state.error) errs.push('公司系統：' + state.error);
                if (state.crmError) errs.push('顧關表：' + state.crmError);
                var at = taipeiTime(new Date().toISOString());
                state.reloadFail = errs.length > 0;
                state.reloadMsg = errs.length ? '重新讀取失敗（' + at + '）— ' + errs.join('；') : '已重新讀取（' + at + '）';
            }
            render();
            syncReloadButtons();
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
            if (state.onlyOpen && innerLeft(c) <= 0) return false;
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
        if (state.loading && !state.loadedAt && !state.error) {
            root.innerHTML = '<p class="bze-note">讀取公司系統案件中，第一次可能要等 1 分鐘左右…</p>';
            return;
        }
        var html = '';
        if (state.error && !state.cases.length) {
            html += '<p class="bze-warn">' + esc(state.error) + '</p>' +
                '<div class="bze-bar">' + reloadBtnHtml() + '</div>' + reloadMsgHtml();
            root.innerHTML = html;
            return;
        }
        if (!state.all && !state.isManager) {
            root.innerHTML = '<p class="bze-note">公司系統上，你名下沒有處長代管案件（無資料）。</p>';
            return;
        }

        var base = baseList();
        var list = visibleList();
        var TOTAL = innerTotal(); /* 只算展開區檢核項（不含客服已確認完成） */
        var full = base.filter(function (c) { return innerLeft(c) <= 0; }).length;
        var hitMap = {};
        var hitCases = 0;
        base.forEach(function (c) { var h = crmHitsOf(c); hitMap[c.caseKey] = h; if (h.length) hitCases++; });
        var expired = base.filter(function (c) { return c.expired; }).length;

        html += '<div class="bze-stats">' +
            stat('案件數', base.length, '') +
            stat((TOTAL === 5 ? '五' : TOTAL === 4 ? '四' : String(TOTAL)) + '項都勾完，可移交', full, 'ok') +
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
        if (state.dbOn && state.noComplaintMissing) {
            html += '<p class="bze-warn">「此案件無客訴」欄位尚未啟用（資料庫待更新），這一欄暫時存不了，也先不計入可移交</p>';
        }
        if (state.crm) {
            html += '<p class="bze-crm-sum' + (hitCases ? ' bze-crm-sum--hit' : '') + '">顧關表（' + esc(state.crm.source || '2026業務顧關表') + '）：共比對 ' +
                Number(state.crm.scanned || 0) + ' 筆，掃到 ' + Number(state.crm.openCount || 0) + ' 筆未結案客訴' +
                (hitCases ? '；這個範圍有 <b>' + hitCases + '</b> 件案件地址對到未結案客訴' : '；這個範圍沒有案件對到未結案客訴') +
                (state.crm.partial ? '（部分分頁沒讀到：' + esc((state.crm.tabs || []).filter(function (t) { return !t.ok; }).map(function (t) { return t.tab; }).join('、')) + '）' : '') +
                (state.crm.fetchedAt ? '　顧關表更新：' + esc(taipeiTime(state.crm.fetchedAt)) : '') +
                (state.crmLoading ? '（重新讀取中…）' : '') + '</p>';
        } else if (state.crmLoading) {
            html += '<p class="bze-crm-sum">顧關表比對讀取中…</p>';
        } else if (state.crmError) {
            html += '<p class="bze-warn">顧關表讀取失敗，這次沒有比對客訴（' + esc(state.crmError) + '）；「此案件無客訴」請自行確認後再勾</p>';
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
            '</div>' + reloadMsgHtml(); /* 「下載 CSV」「重新讀取」已移到表頭最後一欄 */

        html += '<p class="bze-sub">公司系統資料更新：' + esc(taipeiTime(state.fetchedAt) || '無資料') +
            '　共 ' + list.length + ' 件' + (state.loading ? '　讀取中…' : '') + '</p>';

        if (!list.length) {
            /* 沒有表格時，兩個按鈕放在空清單訊息旁 */
            html += '<div class="bze-empty"><p class="bze-note">' + (base.length ? '沒有符合條件的案件。' : '這個範圍沒有案件（無資料）。') + '</p>' +
                toolsHtml() + '</div>';
            root.innerHTML = html;
            return;
        }

        var showMgr = state.who === 'all';
        var CONFIRM = FIELDS.filter(function (f) { return f.key === 'confirm'; })[0];
        var INNER = FIELDS.filter(function (f) { return f.key !== 'confirm'; }); /* 展開區裡的勾選項目 */
        var colCount = 1 + (showMgr ? 2 : 0) + 5 + 1 + 1 + 1; /* 基本欄＋未勾選＋客服已確認完成＋按鈕欄 */
        /* 一個勾選框（主列 confirm 與展開區共用）：屬性與原本相同，change 事件／客訴確認／儲存照舊 */
        function chkInput(c, f, k, can, hits) {
            return '<input type="checkbox" data-bze-case="' + esc(c.caseKey) + '" data-bze-mgr="' + esc(c.manager) +
                '" data-bze-field="' + f.key + '"' + (hits ? ' data-bze-hits="' + hits + '"' : '') + ' aria-label="' + esc(f.label) + '"' +
                (k[f.key] ? ' checked' : '') + (can ? '' : ' disabled') + '>';
        }
        html += '<div class="bze-scroll"><table class="bze-table"><thead><tr><th>#</th>' +
            (showMgr ? '<th>處別</th><th>處長</th>' : '') +
            '<th>租賃地址</th><th>類型</th><th>房東</th><th>房客</th><th>契約期間</th>' +
            '<th class="bze-th-left" title="展開區 ' + TOTAL + ' 項檢核中尚未勾選的數量（不含客服已確認完成）">未勾選</th>' +
            '<th class="bze-th-chk">' + (CONFIRM.thHtml || esc(CONFIRM.label)) + '</th>' +
            '<th class="bze-th-tools">' + toolsHtml() + '</th></tr></thead><tbody>';
        list.forEach(function (c, idx) {
            var k = checkOf(c);
            var left = innerLeft(c); /* 不含客服已確認完成 */
            var can = state.all || c.manager === state.me;
            var open = !!state.expanded[c.caseKey];
            var hitN = (hitMap[c.caseKey] || []).length;
            html += '<tr class="bze-row' + (left <= 0 ? ' bze-done' : '') + (open ? ' bze-row--open' : '') + '">' +
                '<td class="bze-nowrap">' + (idx + 1) + '</td>' +
                (showMgr ? '<td class="bze-nowrap">' + esc(canon(c.office)) + '</td><td class="bze-nowrap">' + esc(c.manager) + '</td>' : '') +
                '<td class="bze-addr"><button type="button" class="bze-addr-btn" data-bze-toggle="' + esc(c.caseKey) + '" aria-expanded="' + open + '"' +
                ' title="點一下展開／收合勾選項目"><span class="bze-caret" aria-hidden="true">' + (open ? '▾' : '▸') + '</span>' + esc(c.address) + '</button>' +
                crmBadgeHtml(hitMap[c.caseKey] || []) + '</td>' +
                '<td class="bze-nowrap bze-text">' + esc(c.kind) + '</td>' +
                '<td class="bze-name">' + (esc(c.landlordName) || '<span class="bze-dim">無資料</span>') + '</td>' +
                '<td class="bze-name">' + (esc(c.tenantName) || '<span class="bze-dim">無資料</span>') + '</td>' +
                /* 契約期間：可在「～」處換行，日期本身不斷開 */
                '<td class="bze-lease bze-text"><span class="bze-nowrap">' + esc(roc(c.leaseStart) || '—') + ' ～</span><wbr> <span class="bze-nowrap">' + esc(roc(c.leaseEnd) || '—') + '</span>' +
                (c.expired ? ' <span class="bze-tag bze-tag--warn">已到期</span>' : '') + '</td>' +
                /* 未勾選：與展開區「狀態」同一套計算（innerFields，不含客服已確認完成） */
                '<td class="bze-leftcell">' + leftBadgeHtml(left) + '</td>' +
                '<td class="bze-chkcell">' + chkInput(c, CONFIRM, k, can, 0) + '</td>' +
                '<td class="bze-tools-cell">' + csBtnHtml() + '</td>' +
                '</tr>';
            if (!open) return;
            /* 展開列：插在該列正下方，橫跨整列；列出其餘勾選項目與狀態 */
            html += '<tr class="bze-detail' + (left <= 0 ? ' bze-done' : '') + '" data-bze-detail="' + esc(c.caseKey) + '"><td colspan="' + colCount + '">' +
                '<div class="bze-detail-grid">' +
                INNER.map(function (f) {
                    var hits = f.key === 'noComplaint' ? hitN : 0;
                    return '<label class="bze-dchk' + (hits ? ' bze-chkcell--alert' : '') + '"' +
                        (hits ? ' title="顧關表有 ' + hits + ' 筆未結案客訴"' : '') + '>' + chkInput(c, f, k, can, hits) +
                        '<span class="bze-dchk-label">' + esc(f.label) + '</span>' +
                        (hits ? '<span class="bze-chk-alert">有客訴</span>' : '') + '</label>';
                }).join('') +
                '<span class="bze-detail-status">狀態：' + (left <= 0 ? '<span class="bze-tag bze-tag--ok">可移交</span>' : '<span class="bze-tag">缺 ' + left + ' 項</span>') + '</span>' +
                '</div></td></tr>';
        });
        html += '</tbody></table></div>';
        if (state.flash) html += '<p class="bze-flash">' + esc(state.flash) + '</p>';
        root.innerHTML = html;
    }

    /* 每列最右側的「轉客服」：先顯示但停用（目前尚未開放，沒有串接任何動作） */
    function csBtnHtml() {
        return '<button type="button" class="bze-btn bze-cs-btn" disabled title="目前尚未開放" aria-disabled="true">轉客服</button>';
    }

    /* 主列「未勾選」徽章：0 項＝全數完成（綠），否則「缺 N 項」 */
    function leftBadgeHtml(left) {
        return left <= 0 ? '<span class="bze-tag bze-tag--ok">全數完成</span>' : '<span class="bze-tag bze-tag--left">缺 ' + left + ' 項</span>';
    }

    function reloadMsgHtml() {
        if (!state.reloadMsg || state.loading) return '';
        return '<p class="' + (state.reloadFail ? 'bze-warn' : 'bze-note') + ' bze-reload-msg" role="status">' + esc(state.reloadMsg) + '</p>';
    }

    function crmBadgeHtml(hits) {
        if (!hits || !hits.length) return '';
        var html = '<div class="bze-crm" role="note"><div class="bze-crm-badge">⚠️ 顧關表有未結案客訴（' + hits.length + ' 筆）</div><ul class="bze-crm-list">';
        hits.slice(0, 10).forEach(function (h) {
            var it = h.item || {};
            var who = [it.agent ? '客服：' + it.agent : '', it.owner ? '負責：' + it.owner : ''].filter(Boolean).join('／');
            html += '<li>' + (h.kind === 'nofloor' ? '<span class="bze-crm-maybe">疑似同棟（樓層不同或未寫）</span>' : '') +
                '<b>' + esc(it.date || '—') + '</b>｜' + esc(it.category || '未分類') + (it.level ? '｜' + esc(it.level) : '') +
                (it.content ? '｜' + esc(String(it.content).slice(0, 60)) + (String(it.content).length > 60 ? '…' : '') : '') +
                (who ? '<span class="bze-crm-who">' + esc(who) + '</span>' : '') +
                (h.kind === 'nofloor' && it.address ? '<span class="bze-crm-who">顧關表地址：' + esc(it.address) + '</span>' : '') + '</li>';
        });
        if (hits.length > 10) html += '<li>…還有 ' + (hits.length - 10) + ' 筆</li>';
        html += '</ul></div>';
        return html;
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
                if (Object.prototype.hasOwnProperty.call(r.item, 'noComplaint')) state.noComplaintMissing = false;
                render();
            } else if (field === 'noComplaint' && r && !r.ok && String(r.error || '').indexOf('欄位不正確') >= 0) {
                /* 資料庫還沒加 c_no_complaint：舊版 escrow_handover_set 不認得這個欄位 */
                state.checks[caseKey] = prev;
                state.noComplaintMissing = true;
                flash('「此案件無客訴」還沒啟用（資料庫待更新），這次沒有存');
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
            .concat(FIELDS.map(function (f) { return f.label; })).concat(['狀態', '顧關表未結案客訴'])];
        list.forEach(function (c) {
            var k = checkOf(c);
            var hits = crmHitsOf(c);
            rows.push([canon(c.office), c.manager, c.kind, c.address, c.landlordName, c.tenantName,
                roc(c.leaseStart), roc(c.leaseEnd), (c.matchNos || []).join(' ')]
                .concat(FIELDS.map(function (f) { return k[f.key] ? '是' : '否'; }))
                .concat([innerLeft(c) <= 0 ? '可移交' : '缺 ' + innerLeft(c) + ' 項', /* 不含客服已確認完成 */
                    state.crm ? (hits.length ? hits.length + ' 筆：' + hits.map(function (h) {
                        var it = h.item || {};
                        return (h.kind === 'nofloor' ? '[疑似同棟]' : '') + [it.date, it.category, it.level].filter(Boolean).join(' ');
                    }).join('；') : '無') : '未比對']));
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
                var hits = Number(t.getAttribute('data-bze-hits') || 0);
                if (t.checked && hits && t.getAttribute('data-bze-field') === 'noComplaint' &&
                    typeof global.confirm === 'function' &&
                    !global.confirm('「2026業務顧關表」這個地址還有 ' + hits + ' 筆未結案客訴，確定要勾「此案件無客訴」嗎？')) {
                    t.checked = false;
                    return;
                }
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
            /* 點租賃地址：展開／收合該列的勾選項目（button 本身支援 Enter／Space） */
            var tg = e.target.closest('[data-bze-toggle]');
            if (tg) {
                var key = tg.getAttribute('data-bze-toggle');
                if (state.expanded[key]) delete state.expanded[key]; else state.expanded[key] = true;
                render();
                /* 重畫後把焦點還給同一個地址按鈕，鍵盤操作不會跳掉 */
                var again = Array.prototype.filter.call(root.querySelectorAll('[data-bze-toggle]'), function (x) {
                    return x.getAttribute('data-bze-toggle') === key;
                })[0];
                if (again) { try { again.focus(); } catch (err) { /* ignore */ } }
                return;
            }
            var b = e.target.closest('[data-bze]');
            if (!b) return;
            var act = b.getAttribute('data-bze');
            if (act === 'reload') {
                if (state.loading || b.disabled) return; /* 讀取中不重複發請求 */
                load(true);
            }
            else if (act === 'csv') downloadCsv();
        });
    }

    function onShow() {
        bind();
        /* 剛載入過（10 分鐘內）就不重打；要最新按「重新讀取」 */
        if (state.loadedAt && Date.now() - state.loadedAt < 10 * 60 * 1000) { render(); return; }
        load(false);
    }

    global.BizEscrowHandover = { onShow: onShow, _addrNorm: addrNorm, _addrParts: addrParts, _addrMatch: addrMatch };
})(window);
