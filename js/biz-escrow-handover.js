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
 * 每列最右側先放一顆停用的「轉客服」按鈕（目前尚未開放，沒有串接任何動作）。
 * 2026-12-18 expand4（處長 為倢）：轉客服正式串接——展開區全數完成、尚未轉、有權限才能按（單筆附確認）；
 * 主列最前面加複選框欄（表頭全選），資訊列「批次轉客服 (N)」一次送出、資料庫合併發一則 LINE 給客服部。
 * 呼叫 escrow_handover_transfer_cs；非正式站（toolbox.skyfunsystem.com 以外）自動帶 p_test: true（只記錄、不發 LINE）。
 * 已轉客服的列顯示「已轉客服」徽章（title：台北時間／操作人／LINE 通知結果），複選框停用。
 * 展開區新增「備註」（escrow_handover_set_note；按「儲存備註」或失焦且有變動時存檔），主列有備註時地址旁顯示「註」。
 * 資料庫還沒套用 supabase/pending-transfer-handover-notify-20261218/ 時（找不到函式），轉客服與備註改存本機 localStorage 並明確提示。
 * 2026-12-20 admin1（為倢）：改成兩段式「處長 → 轉管理員（黃怡婷）→ 管理員轉客服 → 客服確認完成」。
 * 狀態：缺 N 項 → 可移交 → 已轉管理員 → 已轉客服 → 客服已確認完成（沿用主列勾選）。
 * 處長：可移交 → 「轉管理員」／「批次轉管理員 (N)」（escrow_handover_transfer_admin，合併發一則 LINE 給黃怡婷）。
 * 管理員（黃怡婷、簡為倢；優先用 list 回傳的 isAdmin，沒有時以姓名判斷）：已轉管理員 → 「轉客服」／「批次轉客服 (N)」
 * （escrow_handover_transfer_cs，合併發一則 LINE 給客服）。非正式站兩段都帶 p_test: true。
 * 2026-12-28 T-246（為倢）：轉客服時資料庫一併 LINE 通知「該地區租管師」（依案件地址縣市分組，每位只列自己地區的案件）；
 * 確認文字與按鈕 title 同步說明；回傳有 rentmgrNotify 時成功訊息補上租管師通知結果，沒有時維持原本顯示。轉管理員完全不變。
 * 資料庫還沒套用 supabase/pending-transfer-admin-then-cs-20261220/（list 沒有 isAdmin／transferredToAdminAt，或函式不存在）時，
 * 兩段轉交與備註都改存本機 localStorage（不發 LINE）並明確提示。
 * 2026-12-23 cardfilter1（為倢）：上方 4 張統計卡與顧關表紅框可點擊篩選（案件數＝全部／可移交／還有未勾＝「只看還有未勾的」／契約已到期；
 * 紅框＝只看地址對到未結案客訴，可與卡片疊加），篩選併入 visibleList()，CSV 與表頭全選只針對篩選後的列。 */
(function (global) {
    'use strict';

    var RPA_BASE = String(global.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');
    /* 顧關表比對 API：獨立 Worker skyfun-toolbox-api（測試站與正式站統一走 Worker） */
    var TOOLBOX_API_BASE = String(global.SKYFUN_TOOLBOX_API_BASE || 'https://skyfun-toolbox-api.dahwork123.workers.dev').replace(/\/$/, '');
    var LOCAL_KEY = 'bze-local-checks-v1';
    /* 轉客服／備註的本機暫存（資料庫尚未套用 2026-12-18 SQL 時才用） */
    var CS_LOCAL_KEY = 'bze-local-cs-v1';
    var PROD_HOST = 'toolbox.skyfunsystem.com';
    var CS_LOCAL_MSG = '資料庫尚未套用轉管理員／轉客服／備註更新，目前僅暫存於本機（未發送 LINE 通知）';
    /* 管理員：黃怡婷（收轉交通知）、簡為倢（工具箱系統管理員）；資料庫 escrow_handover_is_admin 同一份名單 */
    var ADMIN_NAMES = ['黃怡婷', '簡為倢'];
    var ADMIN_NOTIFY_NAME = '黃怡婷';
    var NOTE_MAX = 500;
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
        cardFilter: '', /* 統計卡篩選：''＝無、'full'＝可移交、'expired'＝契約已到期（「還有未勾」直接用 onlyOpen） */
        crmOnly: false, /* 顧關表紅框篩選：只看地址對到未結案客訴的案件（可與卡片疊加） */
        expanded: {}, /* 點地址展開的列（caseKey → true），重畫後仍保持展開 */
        flash: '',
        flashOk: false,
        csFieldsMissing: false, /* list 沒回 isAdmin／transferredToAdminAt（資料庫尚未套用 12/20 SQL） */
        csRpcMissing: false,    /* 呼叫 transfer_admin／transfer_cs／set_note 時回報找不到函式 */
        csBusy: false,
        listIsAdmin: null, /* list 回傳的 isAdmin（沒有時為 null，改用姓名判斷） */
        selected: {},  /* 複選要批次轉交的列（caseKey → true；轉管理員與轉客服共用，送出時各自篩選） */
        noteDraft: {}, /* 備註輸入中的內容（重畫後保留） */
        noteMsg: {},   /* 備註儲存結果（caseKey → { text, err }） */
        noteBusy: {}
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
    function readCsLocal() {
        try { return JSON.parse(global.localStorage.getItem(CS_LOCAL_KEY) || '{}') || {}; } catch (e) { return {}; }
    }
    function writeCsLocal(map) {
        try { global.localStorage.setItem(CS_LOCAL_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
    }
    /* 轉客服／備註是否走本機暫存：勾選本身就是本機、list 沒有新欄位、或函式回報不存在 */
    function csLocalMode() { return !state.dbOn || state.csFieldsMissing || state.csRpcMissing; }
    /* 把本機暫存的備註／轉客服狀態疊到該筆勾選資料上（只在本機模式） */
    function withCsLocal(caseKey, item) {
        if (!csLocalMode()) return item;
        var ex = readCsLocal()[caseKey];
        if (!ex) return item;
        return Object.assign({}, item || blankCheck(), { caseKey: caseKey }, ex);
    }
    function setCsLocal(caseKey, patch) {
        var m = readCsLocal();
        m[caseKey] = Object.assign({}, m[caseKey] || {}, patch);
        writeCsLocal(m);
        state.checks[caseKey] = Object.assign({}, state.checks[caseKey] || blankCheck(), { caseKey: caseKey }, patch);
    }
    /* RPC 尚未套用：PostgREST 找不到函式（PGRST202）、42883、404、does not exist */
    function isMissingRpc(x) {
        if (!x) return false;
        var code = String(x.code || '');
        if (code === 'PGRST202' || code === '42883' || code === '404' || x.status === 404) return true;
        var msg = String(x.error || x.message || x) + ' ' + String(x.details || '') + ' ' + String(x.hint || '');
        return /PGRST202|Could not find the function|does not exist|找不到函式|schema cache|\b404\b/i.test(msg);
    }
    function isProdHost() {
        try { return String(global.location && global.location.hostname || '').toLowerCase() === PROD_HOST; } catch (e) { return false; }
    }
    function noteOf(k) { return String((k && k.note) || '').trim(); }
    /* 目前登入者是否為管理員：優先用 list 回傳的 isAdmin，沒有時以姓名判斷 */
    function isAdmin() {
        if (state.listIsAdmin === true || state.listIsAdmin === false) return state.listIsAdmin;
        return ADMIN_NAMES.indexOf(String(state.me || '').trim()) >= 0;
    }
    /* LINE 通知結果文字（who：'admin'＝通知管理員、其他＝通知客服） */
    function notifyLabel(status, err, who) {
        if (status === 'sent') return 'LINE 已通知';
        if (status === 'test_mode') return '測試模式未發送';
        if (status === 'not_bound') return (who === 'admin' ? '管理員' : who === 'rentmgr' ? '' : '客服') + '尚未綁定 LINE';
        if (status === 'failed') return '推播失敗' + (err ? '：' + err : '');
        if (status === 'local') return '僅本機暫存，未發送 LINE 通知';
        return 'LINE 通知結果不明';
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
        state.csFieldsMissing = false;
        state.listIsAdmin = null;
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
                    /* 資料庫還沒套用 12/20 兩段式（含 12/18 轉客服／備註）：list 沒有 isAdmin，每筆也沒有 transferredToAdminAt */
                    var hasIsAdmin = Object.prototype.hasOwnProperty.call(r, 'isAdmin');
                    if (hasIsAdmin) state.listIsAdmin = !!r.isAdmin;
                    state.csFieldsMissing = !hasIsAdmin && r.items.every(function (it) {
                        return !it || !Object.prototype.hasOwnProperty.call(it, 'transferredToAdminAt');
                    });
                    applyCsLocalAll();
                    return;
                }
                state.dbError = (r && r.error) || '資料庫沒有回應';
            } catch (e) {
                state.dbError = (e && e.message) || '資料庫尚未啟用';
            }
        }
        state.dbOn = false;
        Object.keys(local).forEach(function (k) { state.checks[k] = local[k]; });
        applyCsLocalAll();
    }
    function applyCsLocalAll() {
        if (!csLocalMode()) return;
        var m = readCsLocal();
        Object.keys(m).forEach(function (k) { state.checks[k] = withCsLocal(k, state.checks[k]); });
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
    /* 回到全部：清掉卡片篩選、「只看還有未勾的」與紅框篩選（不動搜尋／看誰的案件／隱藏已到期） */
    function clearCardFilter() {
        state.cardFilter = '';
        state.onlyOpen = false;
        state.crmOnly = false;
    }
    function anyCardFilter() { return !!(state.cardFilter || state.onlyOpen || state.crmOnly); }
    /* 點統計卡：all＝全部；full／open／expired 三選一，再點一次已選中的卡片＝回到全部 */
    function clickCard(card) {
        var cur = state.onlyOpen ? 'open' : state.cardFilter;
        if (card === 'all' || card === cur) { clearCardFilter(); return; }
        if (card === 'open') { state.cardFilter = ''; state.onlyOpen = true; return; }
        state.onlyOpen = false; /* 可移交＋只看還有未勾的會變空白 */
        state.cardFilter = card;
        if (card === 'expired') state.hideExpired = false; /* 確保看得到已到期案件 */
    }
    function crmFilterOn() { return !!(state.crmOnly && state.crm); }
    function visibleList() {
        var q = state.q.trim().toLowerCase();
        var crmOn = crmFilterOn();
        return baseList().filter(function (c) {
            if (state.onlyOpen && innerLeft(c) <= 0) return false;
            if (state.cardFilter === 'full' && innerLeft(c) > 0) return false;
            if (state.cardFilter === 'expired' && !c.expired) return false;
            if (state.hideExpired && c.expired) return false;
            if (crmOn && !crmHitsOf(c).length) return false;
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

    /* 重畫前記住焦點所在的備註框／按鈕，重畫後還原（鍵盤操作與輸入不會跳掉） */
    var FOCUS_ATTRS = ['data-bze-note', 'data-bze-note-save', 'data-bze-sel', 'data-bze-cs', 'data-bze-admin', 'data-bze-card', 'data-bze-crm-filter'];
    function render() {
        var root = $('bze-root');
        if (!root) return;
        var oldScroll = root.querySelector('.bze-scroll');
        var keepLeft = oldScroll ? oldScroll.scrollLeft : 0;
        var ae = document.activeElement, focusAttr = '', focusVal = '', selS = null, selE = null;
        if (ae && root.contains(ae)) {
            FOCUS_ATTRS.some(function (a) {
                if (ae.hasAttribute && ae.hasAttribute(a)) { focusAttr = a; focusVal = ae.getAttribute(a); return true; }
                return false;
            });
            if (focusAttr === 'data-bze-note') { try { selS = ae.selectionStart; selE = ae.selectionEnd; } catch (e) { /* ignore */ } }
        }
        renderInto(root);
        var newScroll = root.querySelector('.bze-scroll');
        if (newScroll && keepLeft) newScroll.scrollLeft = keepLeft;
        if (focusAttr) {
            var el = Array.prototype.filter.call(root.querySelectorAll('[' + focusAttr + ']'), function (x) {
                return x.getAttribute(focusAttr) === focusVal;
            })[0];
            if (el && !el.disabled) {
                try { el.focus(); if (selS != null) el.setSelectionRange(selS, selE); } catch (e) { /* ignore */ }
            }
        }
    }
    function caseByKey(key) { return state.cases.filter(function (c) { return c.caseKey === key; })[0] || null; }
    function canEdit(c) { return state.all || c.manager === state.me; }
    /* 案件階段：open 缺項 → ready 可移交 → admin 已轉管理員 → cs 已轉客服 → done 客服已確認完成 */
    function stageOf(c) {
        var k = checkOf(c);
        if (k.transferredToCsAt) return k.confirm ? 'done' : 'cs';
        if (k.transferredToAdminAt) return 'admin';
        return innerLeft(c) <= 0 ? 'ready' : 'open';
    }
    /* 處長可轉管理員：展開區全數完成、尚未轉管理員／客服、有權限（自己名下或全區） */
    function canTransferAdmin(c) {
        if (!c) return false;
        var k = checkOf(c);
        return innerLeft(c) <= 0 && !k.transferredToAdminAt && !k.transferredToCsAt && canEdit(c);
    }
    /* 管理員可轉客服：已轉管理員、尚未轉客服、展開區仍全數完成 */
    function canTransferCs(c) {
        if (!c || !isAdmin()) return false;
        var k = checkOf(c);
        return !!k.transferredToAdminAt && !k.transferredToCsAt && innerLeft(c) <= 0;
    }
    /* 複選框可勾：目前這個人能對該列做下一步轉交 */
    function canTransfer(c) { return canTransferAdmin(c) || canTransferCs(c); }
    /* 已勾選且仍可轉的案件（只算目前「看誰的案件」範圍）；stage：'admin'／'cs'／不指定＝兩者 */
    function selectedCases(stage) {
        var fn = stage === 'admin' ? canTransferAdmin : stage === 'cs' ? canTransferCs : canTransfer;
        return baseList().filter(function (c) { return state.selected[c.caseKey] && fn(c); });
    }
    function pruneSelected() {
        var keep = {};
        selectedCases().forEach(function (c) { keep[c.caseKey] = true; });
        state.selected = keep;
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
        var TOTAL = innerTotal(); /* 只算展開區檢核項（不含客服已確認完成） */
        var full = base.filter(function (c) { return innerLeft(c) <= 0; }).length;
        var hitMap = {};
        var hitCases = 0;
        base.forEach(function (c) { var h = crmHitsOf(c); hitMap[c.caseKey] = h; if (h.length) hitCases++; });
        var expired = base.filter(function (c) { return c.expired; }).length;
        /* 這個範圍沒有對到客訴（紅框消失）時，紅框篩選自動解除，避免清單莫名空白 */
        if (state.crmOnly && (!state.crm || !hitCases)) state.crmOnly = false;
        var list = visibleList();
        var cardOn = state.onlyOpen ? 'open' : state.cardFilter;

        html += '<div class="bze-stats" role="group" aria-label="點統計卡篩選下方清單">' +
            stat('案件數', base.length, '', 'all', !cardOn, '顯示全部案件（清除卡片篩選）') +
            stat((TOTAL === 5 ? '五' : TOTAL === 4 ? '四' : String(TOTAL)) + '項都勾完，可移交', full, 'ok', 'full', cardOn === 'full', '只看可移交的案件') +
            stat('還有未勾', base.length - full, base.length - full ? 'warn' : '', 'open', cardOn === 'open', '只看還有未勾的案件') +
            stat('契約已到期', expired, expired ? 'warn' : '', 'expired', cardOn === 'expired', '只看契約已到期的案件') +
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
        if (state.csRpcMissing || (csLocalMode() && Object.keys(readCsLocal()).length)) {
            html += '<p class="bze-warn bze-cs-local" role="status">' + esc(CS_LOCAL_MSG) + '</p>';
        }
        if (state.crm) {
            var crmOn = hitCases && state.crmOnly;
            html += '<p class="bze-crm-sum' + (hitCases ? ' bze-crm-sum--hit bze-crm-sum--click' + (crmOn ? ' bze-crm-sum--on' : '') : '') + '"' +
                (hitCases ? ' role="button" tabindex="0" data-bze-crm-filter="1" aria-pressed="' + (crmOn ? 'true' : 'false') + '" title="' +
                    (crmOn ? '篩選中：只看地址對到未結案客訴的案件，再點一下取消' : '點一下只看地址對到未結案客訴的案件') + '"' : '') + '>顧關表（' + esc(state.crm.source || '2026業務顧關表') + '）：共比對 ' +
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

        pruneSelected();
        var selAdminN = selectedCases('admin').length;
        var selCsN = selectedCases('cs').length;
        /* 管理員：一律顯示「批次轉客服」；「批次轉管理員」只在範圍內有可轉管理員的案件時顯示。其他人只顯示「批次轉管理員」 */
        var showCsBatch = isAdmin();
        var showAdminBatch = !showCsBatch || selAdminN > 0 || base.some(canTransferAdmin);
        var pendingCsOutside = showCsBatch ? state.cases.filter(function (c) { return canTransferCs(c) && base.indexOf(c) < 0; }).length : 0;
        html += '<div class="bze-sub bze-subbar"><span>公司系統資料更新：' + esc(taipeiTime(state.fetchedAt) || '無資料') +
            '　共 ' + list.length + ' 件' + (state.loading ? '　讀取中…' : '') + '</span>' +
            (list.length ? '<span class="bze-batch-group">' +
                (showAdminBatch ? '<button type="button" class="bze-btn bze-batch-btn" data-bze="batch-admin"' +
                    (selAdminN && !state.csBusy ? '' : ' disabled') +
                    ' title="' + (selAdminN ? '把勾選的 ' + selAdminN + ' 件一次轉交管理員（合併發一則 LINE 通知' + ADMIN_NOTIFY_NAME + '）' : '先在左側勾選「可移交」的案件') + '">' +
                    (state.csBusy ? '處理中…' : '批次轉管理員 (' + selAdminN + ')') + '</button>' : '') +
                (showCsBatch ? '<button type="button" class="bze-btn bze-batch-btn bze-batch-btn--cs" data-bze="batch-cs"' +
                    (selCsN && !state.csBusy ? '' : ' disabled') +
                    ' title="' + (selCsN ? '把勾選的 ' + selCsN + ' 件一次轉給客服（合併發一則 LINE 通知客服，並通知該地區租管師）' : '先在左側勾選「已轉管理員」的案件') + '">' +
                    (state.csBusy ? '處理中…' : '批次轉客服 (' + selCsN + ')') + '</button>' : '') +
                '</span>' : '') +
            '</div>';
        if (pendingCsOutside) {
            html += '<p class="bze-note bze-admin-hint" role="status">另有 ' + pendingCsOutside + ' 件已轉管理員、等待轉客服的案件不在目前範圍，請在「看誰的案件」切換「全部處長」查看。</p>';
        }

        if (!list.length) {
            /* 沒有表格時，兩個按鈕放在空清單訊息旁 */
            html += '<div class="bze-empty"><p class="bze-note">' + (base.length ? '沒有符合條件的案件。' : '這個範圍沒有案件（無資料）。') +
                (base.length && anyCardFilter() ? ' <button type="button" class="bze-btn bze-clear-filter" data-bze="clear-filter">顯示全部</button>' : '') + '</p>' +
                toolsHtml() + '</div>';
            root.innerHTML = html;
            return;
        }

        var showMgr = state.who === 'all';
        var CONFIRM = FIELDS.filter(function (f) { return f.key === 'confirm'; })[0];
        var INNER = FIELDS.filter(function (f) { return f.key !== 'confirm'; }); /* 展開區裡的勾選項目 */
        var colCount = 1 + 1 + (showMgr ? 2 : 0) + 5 + 1 + 1 + 1; /* 複選框＋基本欄＋未勾選＋客服已確認完成＋按鈕欄 */
        var eligibleVisible = list.filter(canTransfer); /* 目前可操作（可轉管理員或可轉客服）的案件 */
        var allSel = eligibleVisible.length > 0 && eligibleVisible.every(function (c) { return state.selected[c.caseKey]; });
        /* 一個勾選框（主列 confirm 與展開區共用）：屬性與原本相同，change 事件／客訴確認／儲存照舊 */
        function chkInput(c, f, k, can, hits) {
            return '<input type="checkbox" data-bze-case="' + esc(c.caseKey) + '" data-bze-mgr="' + esc(c.manager) +
                '" data-bze-field="' + f.key + '"' + (hits ? ' data-bze-hits="' + hits + '"' : '') + ' aria-label="' + esc(f.label) + '"' +
                (k[f.key] ? ' checked' : '') + (can ? '' : ' disabled') + '>';
        }
        html += '<div class="bze-scroll"><table class="bze-table"><thead><tr>' +
            '<th class="bze-th-sel"><input type="checkbox" data-bze-sel-all aria-label="全選目前可操作的案件" title="' +
            (eligibleVisible.length ? '全選目前可操作的案件（' + eligibleVisible.length + ' 件）' : '目前沒有可轉交的案件') + '"' +
            (allSel ? ' checked' : '') + (eligibleVisible.length && !state.csBusy ? '' : ' disabled') + '></th>' +
            '<th>#</th>' +
            (showMgr ? '<th>處別</th><th>處長</th>' : '') +
            '<th>租賃地址</th><th>類型</th><th>房東</th><th>房客</th><th>契約期間</th>' +
            '<th class="bze-th-left" title="展開區 ' + TOTAL + ' 項檢核中尚未勾選的數量（不含客服已確認完成）">未勾選</th>' +
            '<th class="bze-th-chk">' + (CONFIRM.thHtml || esc(CONFIRM.label)) + '</th>' +
            '<th class="bze-th-tools">' + toolsHtml() + '</th></tr></thead><tbody>';
        list.forEach(function (c, idx) {
            var k = checkOf(c);
            var left = innerLeft(c); /* 不含客服已確認完成 */
            var can = canEdit(c);
            var open = !!state.expanded[c.caseKey];
            var hitN = (hitMap[c.caseKey] || []).length;
            var eligible = canTransfer(c);
            var note = noteOf(k);
            var stage = stageOf(c);
            html += '<tr class="bze-row' + (left <= 0 ? ' bze-done' : '') + (open ? ' bze-row--open' : '') +
                (k.transferredToCsAt ? ' bze-row--cs' : k.transferredToAdminAt ? ' bze-row--admin' : '') + '">' +
                /* 複選框：處長「可移交、尚未轉管理員」或管理員「已轉管理員、尚未轉客服」才可勾 */
                '<td class="bze-selcell"><input type="checkbox" data-bze-sel="' + esc(c.caseKey) + '" aria-label="選取此案件批次轉交"' +
                (eligible && state.selected[c.caseKey] ? ' checked' : '') + (eligible && !state.csBusy ? '' : ' disabled') +
                ' title="' + esc(eligible ? (canTransferCs(c) ? '勾選後可批次轉客服' : '勾選後可批次轉管理員') : selBlockReason(c, k, left, can)) + '"></td>' +
                '<td class="bze-nowrap">' + (idx + 1) + '</td>' +
                (showMgr ? '<td class="bze-nowrap">' + esc(canon(c.office)) + '</td><td class="bze-nowrap">' + esc(c.manager) + '</td>' : '') +
                '<td class="bze-addr"><button type="button" class="bze-addr-btn" data-bze-toggle="' + esc(c.caseKey) + '" aria-expanded="' + open + '"' +
                ' title="點一下展開／收合勾選項目"><span class="bze-caret" aria-hidden="true">' + (open ? '▾' : '▸') + '</span>' + esc(c.address) + '</button>' +
                (note ? '<span class="bze-tag bze-tag--note" title="' + esc('備註：' + note) + '">註</span>' : '') +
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
                '<td class="bze-tools-cell">' + csBtnHtml(c, k, left, can) + '</td>' +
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
                '<span class="bze-detail-status">狀態：' + stageTagHtml(stage, left, k) + '</span>' +
                '</div>' + noteRowHtml(c, k, can) + '</td></tr>';
        });
        html += '</tbody></table></div>';
        if (state.flash) html += '<p class="bze-flash' + (state.flashOk ? ' bze-flash--ok' : '') + '" role="status">' + esc(state.flash) + '</p>';
        root.innerHTML = html;
    }

    function selBlockReason(c, k, left, can) {
        if (k.transferredToCsAt) return k.confirm ? '客服已確認完成' : '已轉客服';
        if (k.transferredToAdminAt) return isAdmin() && left > 0 ? '尚有 ' + left + ' 項未勾選，全數完成後才能轉客服' : '已轉管理員，等待管理員轉客服';
        if (left > 0) return '尚有 ' + left + ' 項未勾選，全數完成後才能轉管理員';
        if (!can) return '只能轉自己名下的案件';
        return '目前不能轉交';
    }
    /* 「已轉管理員」說明：轉出時間（台北）、操作人、LINE 通知結果 */
    function adminDoneTitle(k) {
        return '已轉管理員' +
            '\n時間：' + (taipeiTime(k.transferredToAdminAt) || '—') +
            '\n操作人：' + (k.transferredToAdminByName || '—') +
            '\n通知：' + notifyLabel(k.adminNotifyStatus, k.adminNotifyError, 'admin');
    }
    /* 「已轉客服」徽章的說明：轉出時間（台北）、操作人、LINE 通知結果（有轉管理員紀錄時一併列出） */
    function csDoneTitle(k) {
        return '已轉客服' +
            '\n時間：' + (taipeiTime(k.transferredToCsAt) || '—') +
            '\n操作人：' + (k.transferredToCsByName || '—') +
            '\n通知：' + notifyLabel(k.csNotifyStatus, k.csNotifyError) +
            (k.transferredToAdminAt ? '\n\n' + adminDoneTitle(k) : '');
    }
    /* 狀態徽章（展開區「狀態：」） */
    function stageTagHtml(stage, left, k) {
        if (stage === 'done') return '<span class="bze-tag bze-tag--ok" title="' + esc(csDoneTitle(k)) + '">客服已確認完成</span>';
        if (stage === 'cs') return '<span class="bze-tag bze-tag--cs" title="' + esc(csDoneTitle(k)) + '">已轉客服</span>';
        if (stage === 'admin') return '<span class="bze-tag bze-tag--admin" title="' + esc(adminDoneTitle(k)) + '">已轉管理員</span>';
        if (stage === 'ready') return '<span class="bze-tag bze-tag--ok">可移交</span>';
        return '<span class="bze-tag">缺 ' + left + ' 項</span>';
    }
    /* 每列最右側：
     *   已轉客服 → 「已轉客服」徽章（客服勾了確認完成 → 「客服已確認完成」）
     *   已轉管理員 → 管理員：「轉客服」按鈕；其他人：「已轉管理員」徽章
     *   尚未轉 → 未全數完成／無權限：停用的「轉管理員」（title 說明）；可移交：可按的「轉管理員」 */
    function csBtnHtml(c, k, left, can) {
        if (k.transferredToCsAt) {
            return '<span class="bze-tag bze-tag--cs' + (k.confirm ? ' bze-tag--csdone' : '') + '" data-bze-cs-done="' + esc(c.caseKey) + '" title="' + esc(csDoneTitle(k)) + '">' +
                (k.confirm ? '客服已確認完成' : '已轉客服') + '</span>';
        }
        if (k.transferredToAdminAt) {
            var tag = '<span class="bze-tag bze-tag--admin" data-bze-admin-done="' + esc(c.caseKey) + '" title="' + esc(adminDoneTitle(k)) + '">已轉管理員</span>';
            if (!isAdmin()) return tag;
            if (left > 0) {
                return '<span class="bze-stage-cell">' + tag + '<button type="button" class="bze-btn bze-cs-btn" disabled aria-disabled="true" title="' +
                    esc('尚有 ' + left + ' 項未勾選，全數完成後才能轉客服') + '">轉客服</button></span>';
            }
            return '<span class="bze-stage-cell">' + tag + '<button type="button" class="bze-btn bze-cs-btn bze-cs-btn--on" data-bze="cs" data-bze-cs="' + esc(c.caseKey) + '"' +
                (state.csBusy ? ' disabled aria-disabled="true"' : '') +
                ' title="處長已轉交管理員：確認無誤後點一下轉給客服，並 LINE 通知客服與該地區租管師">' + (state.csBusy ? '處理中…' : '轉客服') + '</button></span>';
        }
        if (left > 0 || !can) {
            return '<button type="button" class="bze-btn bze-cs-btn" disabled aria-disabled="true" title="' +
                esc(left > 0 ? '尚有 ' + left + ' 項未勾選，全數完成後才能轉管理員' : '只能轉自己名下的案件') + '">轉管理員</button>';
        }
        return '<button type="button" class="bze-btn bze-cs-btn bze-cs-btn--on" data-bze="admin" data-bze-admin="' + esc(c.caseKey) + '"' +
            (state.csBusy ? ' disabled aria-disabled="true"' : '') +
            ' title="展開區檢核已全數完成：點一下轉交管理員（' + ADMIN_NOTIFY_NAME + '）並 LINE 通知">' + (state.csBusy ? '處理中…' : '轉管理員') + '</button>';
    }
    /* 展開區「備註」列 */
    function noteRowHtml(c, k, can) {
        var key = c.caseKey;
        var val = Object.prototype.hasOwnProperty.call(state.noteDraft, key) ? state.noteDraft[key] : String(k.note || '');
        var msg = state.noteMsg[key];
        var busy = !!state.noteBusy[key];
        return '<div class="bze-note-row"><span class="bze-note-label">備註</span>' +
            '<input type="text" class="bze-note-input" data-bze-note="' + esc(key) + '" data-bze-mgr="' + esc(c.manager) + '"' +
            ' placeholder="此案件有代理人" maxlength="' + NOTE_MAX + '" aria-label="備註" value="' + esc(val) + '"' +
            (can ? '' : ' disabled title="只能填寫自己名下案件的備註"') + '>' +
            '<button type="button" class="bze-btn bze-note-save" data-bze-note-save="' + esc(key) + '"' + (can && !busy ? '' : ' disabled') + '>' +
            (busy ? '儲存中…' : '儲存備註') + '</button>' +
            (msg ? '<span class="bze-note-msg' + (msg.err ? ' bze-note-msg--err' : '') + '" role="status">' + esc(msg.text) + '</span>' : '') +
            '</div>';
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

    /* 統計卡（可點擊篩選）：button 原生支援 Enter／Space；選中時 aria-pressed＝true，CSS 顯示「篩選中」 */
    function stat(label, n, cls, card, on, tip) {
        return '<button type="button" class="bze-stat' + (cls ? ' bze-stat--' + cls : '') + (on ? ' bze-stat--on' : '') + '"' +
            ' data-bze-card="' + card + '" aria-pressed="' + (on ? 'true' : 'false') + '"' +
            ' title="' + esc(on && card !== 'all' ? '篩選中：' + tip + '，再點一下回到全部' : tip) + '">' +
            '<b>' + n + '</b><span>' + esc(label) + '</span></button>';
    }

    function flash(msg, ok, ms) {
        state.flash = msg;
        state.flashOk = !!ok;
        render();
        setTimeout(function () { if (state.flash === msg) { state.flash = ''; state.flashOk = false; render(); } }, ms || 4000);
    }

    /* ---------- 轉管理員／轉客服（單筆／批次） ---------- */
    function applyServerItem(it) {
        if (!it || !it.caseKey) return;
        state.checks[it.caseKey] = it;
    }
    /* 兩段設定：stage 'admin'＝處長轉管理員、'cs'＝管理員轉客服 */
    var STAGES = {
        admin: {
            rpc: 'escrow_handover_transfer_admin', can: canTransferAdmin, done: '已轉管理員',
            none: '沒有可轉管理員的案件（需展開區全數完成、尚未轉交，且為自己名下）',
            ask1: function (c) { return '確定要將「' + c.address + '」轉交管理員（' + ADMIN_NOTIFY_NAME + '）嗎？\n會發送一則 LINE 通知管理員。'; },
            askN: function (n) { return '確定要將勾選的 ' + n + ' 件案件轉交管理員（' + ADMIN_NOTIFY_NAME + '）嗎？\n會合併發送一則 LINE 通知給管理員。'; },
            test: '\n（測試站：只記錄狀態，不會發送 LINE 給管理員）'
        },
        cs: {
            rpc: 'escrow_handover_transfer_cs', can: canTransferCs, done: '已轉客服',
            none: '沒有可轉客服的案件（需已轉管理員、尚未轉客服，且只有管理員可以轉客服）',
            ask1: function (c) { return '確定要將「' + c.address + '」轉給客服嗎？\n會發送 LINE 通知客服與該地區租管師。'; },
            askN: function (n) { return '確定要將勾選的 ' + n + ' 件案件轉給客服嗎？\n會合併發送一則 LINE 通知給客服，並發送 LINE 通知該地區租管師（每位租管師只列自己地區的案件）。'; },
            test: '\n（測試站：只記錄狀態，不會發送 LINE 給客服與租管師）'
        }
    };
    async function transferStage(stage, keys, batch) {
        if (state.csBusy) return;
        var S = STAGES[stage];
        var list = keys.map(caseByKey).filter(S.can);
        if (!list.length) { flash(S.none); return; }
        var test = !isProdHost();
        var msg = (list.length === 1 && !batch ? S.ask1(list[0]) : S.askN(list.length)) +
            '\n轉出後不能重複轉。' + (test ? S.test : '');
        if (typeof global.confirm === 'function' && !global.confirm(msg)) return;
        var cases = list.map(function (c) { return { caseKey: c.caseKey, address: c.address || '' }; });
        /* 本機模式：勾選本身在本機、函式已確認不存在，或要轉客服的案件是本機標記的「已轉管理員」 */
        if (!state.dbOn || state.csRpcMissing ||
            (stage === 'cs' && list.some(function (c) { return checkOf(c).adminNotifyStatus === 'local'; }))) {
            transferLocal(stage, list);
            return;
        }
        state.csBusy = true;
        render();
        try {
            var r = await auth().rpc(S.rpc, { p_token: token(), p_cases: cases, p_test: test });
            state.csBusy = false;
            if (r && r.ok) {
                (r.items || []).forEach(applyServerItem);
                state.csFieldsMissing = false;
                list.forEach(function (c) { delete state.selected[c.caseKey]; });
                var n = r.count || list.length;
                flash(S.done + ' ' + n + ' 件（' + notifyLabel(r.notifyStatus, r.notifyError, stage) + rentmgrNotifyText(r) + '）', r.notifyStatus !== 'failed', 6000);
            } else if (isMissingRpc(r)) {
                transferLocal(stage, list);
            } else {
                var rej = (r && Array.isArray(r.rejected)) ? r.rejected : [];
                flash('沒有轉成功：' + ((r && r.error) || '未知錯誤') + (rej.length ? '（' + rej.slice(0, 5).map(function (x) {
                    var c = caseByKey(x.caseKey);
                    return (c ? c.address : x.caseKey) + '：' + x.reason;
                }).join('；') + '）' : ''), false, 8000);
            }
        } catch (e) {
            state.csBusy = false;
            if (isMissingRpc(e)) transferLocal(stage, list);
            else flash('沒有轉成功：' + ((e && e.message) || e), false, 8000);
        }
    }
    /* T-246：轉客服回傳有 rentmgrNotify（資料庫已套用）時，在客服通知結果後補上租管師通知結果；沒有該欄位時回傳空字串（維持原本顯示） */
    function rentmgrNotifyText(r) {
        if (!r || !Array.isArray(r.rentmgrNotify)) return '';
        var parts = r.rentmgrNotify.map(function (x) {
            return String((x && x.name) || '') + (x && x.region ? '［' + x.region + '］' : '') + ' ' + notifyLabel(x && x.status, x && x.error, 'rentmgr');
        });
        var t = '；租管師：' + (parts.length ? parts.join('、') : '無需通知');
        var um = Array.isArray(r.rentmgrUnmatchedRegions) ? r.rentmgrUnmatchedRegions.filter(Boolean) : [];
        if (um.length) t += '；無對應租管師地區：' + um.join('、');
        if (r.rentmgrError) t += '；租管師通知失敗：' + r.rentmgrError;
        return t;
    }
    function transferAdmin(keys, batch) { return transferStage('admin', keys, batch); }
    function transferCs(keys, batch) { return transferStage('cs', keys, batch); }
    /* 資料庫尚未套用：本機暫存轉管理員／轉客服狀態（不發 LINE） */
    function transferLocal(stage, list) {
        state.csRpcMissing = true;
        applyCsLocalAll();
        var now = new Date().toISOString();
        list.forEach(function (c) {
            setCsLocal(c.caseKey, stage === 'admin'
                ? { transferredToAdminAt: now, transferredToAdminBy: null, transferredToAdminByName: state.me || '', adminNotifyStatus: 'local', adminNotifyError: '' }
                : { transferredToCsAt: now, transferredToCsBy: null, transferredToCsByName: state.me || '', csNotifyStatus: 'local', csNotifyError: '' });
            delete state.selected[c.caseKey];
        });
        state.csBusy = false;
        flash(CS_LOCAL_MSG + '：已標記 ' + list.length + ' 件' + STAGES[stage].done, true, 6000);
    }

    /* ---------- 備註 ---------- */
    async function saveNote(key, manager, raw, fromBlur) {
        var c = caseByKey(key);
        if (!c || !canEdit(c) || state.noteBusy[key]) return;
        var note = String(raw == null ? '' : raw).trim();
        if (note.length > NOTE_MAX) { state.noteMsg[key] = { text: '備註最多 ' + NOTE_MAX + ' 字', err: true }; render(); return; }
        var cur = noteOf(checkOf(c));
        if (note === cur) {
            delete state.noteDraft[key];
            if (!fromBlur) { state.noteMsg[key] = { text: '已儲存', err: false }; render(); }
            return;
        }
        if (csLocalMode() && (!state.dbOn || state.csRpcMissing)) { noteLocal(key, note); return; }
        state.noteBusy[key] = true;
        state.noteMsg[key] = { text: '儲存中…', err: false };
        render();
        try {
            var r = await auth().rpc('escrow_handover_set_note', { p_token: token(), p_case_key: key, p_manager: manager || c.manager, p_note: note });
            state.noteBusy[key] = false;
            if (r && r.ok && r.item) {
                applyServerItem(r.item);
                state.csFieldsMissing = false;
                delete state.noteDraft[key];
                state.noteMsg[key] = { text: '已儲存', err: false };
                render();
            } else if (isMissingRpc(r)) {
                noteLocal(key, note);
            } else {
                state.noteMsg[key] = { text: '沒有存成功：' + ((r && r.error) || '未知錯誤'), err: true };
                render();
            }
        } catch (e) {
            state.noteBusy[key] = false;
            if (isMissingRpc(e)) noteLocal(key, note);
            else { state.noteMsg[key] = { text: '沒有存成功：' + ((e && e.message) || e), err: true }; render(); }
        }
    }
    function noteLocal(key, note) {
        state.csRpcMissing = true;
        applyCsLocalAll();
        state.noteBusy[key] = false;
        setCsLocal(key, { note: note });
        delete state.noteDraft[key];
        state.noteMsg[key] = { text: '已暫存於本機（資料庫尚未套用）', err: false };
        render();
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
                state.checks[caseKey] = withCsLocal(caseKey, r.item); /* 本機模式：保留暫存的備註／轉客服 */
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
            .concat(FIELDS.map(function (f) { return f.label; })).concat(['狀態', '顧關表未結案客訴', '備註', '轉管理員狀態', '轉管理員時間', '轉管理員操作人', '轉客服狀態', '轉客服時間', '轉客服操作人'])];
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
                    }).join('；') : '無') : '未比對',
                    noteOf(k),
                    k.transferredToAdminAt ? '已轉管理員（' + notifyLabel(k.adminNotifyStatus, k.adminNotifyError, 'admin') + '）' : '未轉管理員',
                    k.transferredToAdminAt ? taipeiTime(k.transferredToAdminAt) : '',
                    k.transferredToAdminAt ? (k.transferredToAdminByName || '') : '',
                    k.transferredToCsAt ? '已轉客服（' + notifyLabel(k.csNotifyStatus, k.csNotifyError) + '）' : '未轉客服',
                    k.transferredToCsAt ? taipeiTime(k.transferredToCsAt) : '',
                    k.transferredToCsAt ? (k.transferredToCsByName || '') : '']));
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
            /* 「只看還有未勾的」＝第 3 張卡（共用 onlyOpen）：勾上＝選中、取消＝回到全部 */
            if (t.matches('[data-bze-open]')) { if (t.checked) clickCard('open'); else clearCardFilter(); render(); return; }
            if (t.matches('[data-bze-expired]')) {
                state.hideExpired = t.checked;
                if (t.checked && state.cardFilter === 'expired') clearCardFilter(); /* 隱藏已到期＋只看已到期會空白 */
                render();
                return;
            }
            if (t.matches('[data-bze-sel-all]')) {
                visibleList().filter(canTransfer).forEach(function (c) {
                    if (t.checked) state.selected[c.caseKey] = true; else delete state.selected[c.caseKey];
                });
                render();
                return;
            }
            if (t.matches('[data-bze-sel]')) {
                var sk = t.getAttribute('data-bze-sel');
                if (t.checked && canTransfer(caseByKey(sk))) state.selected[sk] = true; else delete state.selected[sk];
                render();
                return;
            }
            if (t.matches('[data-bze-note]')) return; /* 備註框的 change 交給 focusout 處理 */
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
        /* 備註框失焦：內容有變動才存（點「儲存備註」按鈕也會先觸發這裡，saveNote 內防重複） */
        root.addEventListener('focusout', function (e) {
            var t = e.target;
            if (!t || !t.matches || !t.matches('[data-bze-note]') || t.disabled) return;
            var key = t.getAttribute('data-bze-note');
            var c = caseByKey(key);
            if (!c) return;
            if (String(t.value).trim() === noteOf(checkOf(c))) { delete state.noteDraft[key]; return; }
            saveNote(key, t.getAttribute('data-bze-mgr'), t.value, true);
        });
        root.addEventListener('keydown', function (e) {
            var t = e.target;
            /* 顧關表紅框（role="button"）：Enter／Space 切換篩選 */
            if ((e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') && t && t.matches && t.matches('[data-bze-crm-filter]')) {
                e.preventDefault();
                state.crmOnly = !state.crmOnly;
                render();
                return;
            }
            if (e.key === 'Enter' && t && t.matches && t.matches('[data-bze-note]') && !t.disabled) {
                e.preventDefault();
                saveNote(t.getAttribute('data-bze-note'), t.getAttribute('data-bze-mgr'), t.value, false);
            }
        });
        root.addEventListener('input', function (e) {
            if (e.target.matches('[data-bze-note]')) {
                var nk = e.target.getAttribute('data-bze-note');
                state.noteDraft[nk] = e.target.value;
                if (state.noteMsg[nk]) { delete state.noteMsg[nk]; var m = e.target.parentNode.querySelector('.bze-note-msg'); if (m) m.remove(); }
                return;
            }
            if (e.target.matches('[data-bze-q]')) {
                state.q = e.target.value;
                var pos = e.target.selectionStart;
                render();
                var el = root.querySelector('[data-bze-q]');
                if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (err) { /* ignore */ } }
            }
        });
        root.addEventListener('click', function (e) {
            /* 統計卡／顧關表紅框：點擊篩選 */
            var card = e.target.closest('[data-bze-card]');
            if (card) { clickCard(card.getAttribute('data-bze-card')); render(); return; }
            var cf = e.target.closest('[data-bze-crm-filter]');
            if (cf) { state.crmOnly = !state.crmOnly; render(); return; }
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
            var ns = e.target.closest('[data-bze-note-save]');
            if (ns) {
                if (ns.disabled) return;
                var nkey = ns.getAttribute('data-bze-note-save');
                var inp = Array.prototype.filter.call(root.querySelectorAll('[data-bze-note]'), function (x) {
                    return x.getAttribute('data-bze-note') === nkey;
                })[0];
                var val = inp ? inp.value : (Object.prototype.hasOwnProperty.call(state.noteDraft, nkey) ? state.noteDraft[nkey] : '');
                saveNote(nkey, inp ? inp.getAttribute('data-bze-mgr') : '', val, false);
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
            else if (act === 'clear-filter') { clearCardFilter(); render(); }
            else if (act === 'admin') { if (!b.disabled) transferAdmin([b.getAttribute('data-bze-admin')], false); }
            else if (act === 'cs') { if (!b.disabled) transferCs([b.getAttribute('data-bze-cs')], false); }
            else if (act === 'batch-admin') { if (!b.disabled) transferAdmin(selectedCases('admin').map(function (c) { return c.caseKey; }), true); }
            else if (act === 'batch-cs') { if (!b.disabled) transferCs(selectedCases('cs').map(function (c) { return c.caseKey; }), true); }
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
