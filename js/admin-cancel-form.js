(function () {
    'use strict';

    const IMAGE_MAX = 2400;
    const PDF_MAX_BYTES = 10 * 1024 * 1024;
    const STATUS = {
        pending: ['pending', '未審核'],
        done: ['done', '同意解編'],
        rejected: ['rejected', '不同意解編'],
        // T-273：退回補正中＝ status 仍是 pending，另由 object_cancel_return_info 標示 isReturned（不改 status 值）
        returned: ['returned', '已退回補正']
    };
    const FILTERS = [['', '全部', 'all'], ['pending', '未審核', 'pending'], ['returned', '已退回補正', 'returned'], ['done', '同意解編', 'done'], ['rejected', '不同意解編', 'rejected']];

    const $ = (id) => document.getElementById(id);
    const auth = () => window.skyfunAuth;
    const token = () => auth()?.getToken?.() || '';

    /* R2（測試站）：object-cancel 私有桶簽名網址改經 Worker 讀取；未載入 r2-files.js 或正式站原樣回傳 */
    const r2Signed = (u) => (window.ToolboxR2 ? window.ToolboxR2.signedUrl(u) : u);

    // 同意解編／不同意解編／撤銷決定：只有 邱奕棋、黃怡婷、簡為倢（處長 12/08 14:55）。
    // 以帳號 id 判斷（簡為倢取在職的 F131150102；停用的 jeff 不含）。後端 object_cancel_decide 同步檢查。
    const DECIDE_ACCOUNT_IDS = new Set([
        '4fcc3bee-a9ec-4781-a5db-d3048e2a4559', // 邱奕棋 Q123993548
        'b4b00e86-6ebd-4aa4-8e7f-e7ddc3638e69', // 黃怡婷 R223145009
        '5b1090c3-3404-4d11-8dec-c4c253e94e5c'  // 簡為倢 F131150102
    ]);
    const DECIDE_DENIED_MSG = '只有邱奕棋、黃怡婷、簡為倢可以審核解編';
    function canDecide() {
        if (typeof state.serverCanDecide === 'boolean') return state.serverCanDecide;
        const u = auth()?.getUser?.();
        return !!(u && DECIDE_ACCOUNT_IDS.has(String(u.id || '')));
    }

    /* T-273 退回補正：現有三位審核人 邱奕棋、黃怡婷、簡為倢（在職帳號；為倢 12/30 09:56）。
       以伺服器 object_cancel_return_info 回傳的 canReturn 為準（後端 object_cancel_can_return：三人 id＋active＋object_cancel_can_decide），
       前端再加一道：登入帳號 id 必須在上方 DECIDE_ACCOUNT_IDS（雙重限制）。函式不存在或失敗時不顯示退回功能，列表照常。 */
    const RETURN_DENIED_MSG = '只有邱奕棋、黃怡婷、簡為倢可以退回補正';
    function isReviewerAccount() {
        const u = auth()?.getUser?.();
        return !!(u && DECIDE_ACCOUNT_IDS.has(String(u.id || '')));
    }

    const state = {
        items: [],
        returns: {},
        returnInfoOk: false,
        canReturn: false,
        resubmitId: null,
        allItems: [],
        counts: {},
        filter: '',
        query: '',
        listMonth: '',
        openId: null,
        rejecting: null,
        serverCanDecide: null,
        files: {},
        busy: false,
        loaded: false,
        // 申請列表的月份篩選：'all'＝全部；月份以送出時間（createdAt）的台北時間年月判斷
        listMonth: 'all',
        dash: { loading: false, loaded: false, rows: [], error: '', month: '' }
    };

    function retOf(it) { return (it && state.returns[it.id]) || null; }
    /** 目前處於退回補正中：status 仍為 pending 且 isReturned */
    function isReturned(it) {
        const r = retOf(it);
        return !!(r && r.isReturned && (it.status || 'pending') === 'pending');
    }
    /** 畫面用的狀態鍵：pending／returned／done／rejected */
    function statusKey(it) { return isReturned(it) ? 'returned' : (it?.status || 'pending'); }
    function canReturn() { return !!(state.returnInfoOk && state.canReturn && isReviewerAccount()); }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function fmtTime(iso) {
        try { return new Date(iso).toLocaleString('zh-TW', { hour12: false }); } catch { return iso; }
    }
    function roc(ymd) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd || '');
        return m ? (Number(m[1]) - 1911) + '/' + m[2] + '/' + m[3] : (ymd || '—');
    }

    async function rpc(name, args) {
        if (!auth()?.rpc) throw new Error('尚未登入');
        const res = await auth().rpc(name, args);
        if (!res?.ok) throw new Error(res?.error || '連線失敗');
        return res;
    }

    async function fn(body) {
        const c = window.SKYFUN_SUPABASE || {};
        const url = String(c.url || '').trim().replace(/\/$/, '');
        const key = String(c.anonKey || c.anon_key || '').trim();
        const isForm = body instanceof FormData;
        const res = await fetch(url + '/functions/v1/object-cancel', {
            method: 'POST',
            headers: Object.assign({ Authorization: 'Bearer ' + key, apikey: key }, isForm ? {} : { 'Content-Type': 'application/json' }),
            body: isForm ? body : JSON.stringify(body)
        });
        let data = null;
        try { data = await res.json(); } catch { /* non-JSON */ }
        if (!data?.ok) throw new Error(data?.error || data?.message || ('連線失敗（' + res.status + '）'));
        return data;
    }

    function loadImage(file) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('無法讀取「' + file.name + '」，請改用 JPG、PNG 或 PDF')); };
            img.src = url;
        });
    }

    async function prepare(file) {
        if (file.type === 'application/pdf') {
            if (file.size > PDF_MAX_BYTES) throw new Error('「' + file.name + '」超過 10MB');
            return { blob: file, name: file.name };
        }
        if (!/^image\//.test(file.type)) throw new Error('「' + file.name + '」不是圖片或 PDF');
        const img = await loadImage(file);
        const scale = Math.min(1, IMAGE_MAX / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
        if (!blob) throw new Error('「' + file.name + '」處理失敗');
        return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
    }

    /* ---------- 新增申請表單 ---------- */

    function setMsg(text, kind) {
        const el = $('acf-msg');
        if (!el) return;
        el.textContent = text;
        el.className = 'acf-msg' + (kind ? ' is-' + kind : '');
    }

    function officeBei2(v) {
        const OD = window.OfficeDirectory;
        const s = String(v || '').trim();
        if (OD && typeof OD.canonical === 'function') return OD.canonical(s);
        return (s === '新北二處' || s === '北三處') ? '北二處' : s;
    }

    function prefill() {
        const user = auth()?.getUser ? auth().getUser() : null;
        if (!user) return;
        const applicant = $('acf-applicant');
        if (applicant && !applicant.value) applicant.value = user.name || user.username || '';
        const dept = $('acf-dept');
        // 新北二處／北三處 統一成 北二處（處長 12/08）
        const team = officeBei2(user.team);
        if (dept && !dept.value && team && [...dept.options].some((o) => o.value === team)) {
            dept.value = team;
        }
    }

    const LEAD_NEW = '所有欄位皆必填。送出後會出現在下方列表，大家都看得到。';
    const LEAD_RESUBMIT = '↩️ 修改退回補正的申請：已帶入原本內容，請依退回原因修改後按「重新送出」，送出後回到「未審核」。如需補簽呈，請在下方這筆申請明細的「📄 簽呈」上傳。';

    /** 切換表單模式：id＝重新送出該筆（退回補正）；null＝新增申請 */
    function setFormMode(id) {
        state.resubmitId = id || null;
        const lead = document.querySelector('#acf-form .acf-lead');
        if (lead) lead.textContent = state.resubmitId ? LEAD_RESUBMIT : LEAD_NEW;
        const btn = $('acf-submit');
        if (btn && !state.busy) btn.textContent = state.resubmitId ? '重新送出' : '送出申請';
    }

    const FORM_FIELDS = ['dept', 'applicant', 'agentName', 'region', 'objectType', 'contractStatus',
        'leaseStart', 'leaseEnd', 'address', 'note', 'takerCompany', 'takerAgent'];

    /** 退回補正：打開表單並帶入原本內容（含業務備註等所有欄位） */
    function openResubmit(id) {
        const form = $('acf-form');
        const item = (state.allItems || []).find((it) => it.id === id);
        if (!form || !item) return;
        const r = retOf(item);
        if (!r || !r.mine || !isReturned(item)) { detailMsg('只有原送件人可以修改退回補正的申請', 'err'); return; }
        form.reset();
        aiReset();
        form.querySelectorAll('.acf-field.is-invalid').forEach((el) => el.classList.remove('is-invalid'));
        FORM_FIELDS.forEach((name) => {
            const el = form.elements[name];
            if (!el) return;
            let v = item[name] == null ? '' : String(item[name]);
            if (el.type === 'date') v = v.slice(0, 10);
            el.value = v;
        });
        setFormMode(id);
        showForm(true);
        if (typeof form.scrollIntoView === 'function') form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function showForm(show) {
        const form = $('acf-form');
        if (!form) return;
        form.hidden = !show;
        $('acf-new').hidden = show;
        if (!show) setFormMode(null);
        if (show) {
            setMsg('');
            prefill();
            applyLeaseInputBounds(form);
            updateNoteCount(form);
            form.querySelector('select, input')?.focus();
        }
    }

    /** 業務備註最少字數：空白、換行不算字 */
    const NOTE_MIN = 100;
    const LEASE_MIN = '2010-01-01';
    const LEASE_MAX_YEAR_AHEAD = 5;
    const LEASE_MAX_YEARS = 20;
    const CARE_RE = /關懷|挽留|慰留|協調|溝通|勸說|無法挽留|未挽留|沒挽留|沒有挽留|有挽留|未能挽留|無法協調/;
    const BULLET_RE = /^\s*1\s*[.．、)]\s*\S/m;
    const noteLength = (v) => Array.from(String(v || '').replace(/\s+/g, '')).length;
    const leaseMaxYmd = () => {
        const d = new Date();
        d.setFullYear(d.getFullYear() + LEASE_MAX_YEAR_AHEAD);
        return d.toISOString().slice(0, 10);
    };

    function updateNoteCount(form) {
        const el = $('acf-note-count');
        const note = form?.elements?.note;
        if (!el || !note) return;
        const n = noteLength(note.value);
        const careOk = CARE_RE.test(note.value);
        let msg = n >= NOTE_MIN
            ? '已寫 ' + n + ' 字 ✓'
            : '已寫 ' + n + ' 字，還差 ' + (NOTE_MIN - n) + ' 字才能送出';
        if (n >= NOTE_MIN && !careOk) msg += '　⚠️ 尚未寫到關懷／挽留';
        el.textContent = msg;
        el.classList.toggle('is-ok', n >= NOTE_MIN && careOk);
    }

    function applyLeaseInputBounds(form) {
        const max = leaseMaxYmd();
        ['leaseStart', 'leaseEnd'].forEach((name) => {
            const el = form?.elements?.[name];
            if (!el) return;
            el.min = LEASE_MIN;
            el.max = max;
        });
    }

    function validateLease(startEl, endEl) {
        const start = startEl?.value || '';
        const end = endEl?.value || '';
        const max = leaseMaxYmd();
        if (!start || !end) return '請填寫租約起迄日期';
        if (start < LEASE_MIN || end < LEASE_MIN) {
            return '租約日期不合理（不可早於 2010/01/01）。請改填實際租約起迄日，勿使用系統空值／亂碼日期';
        }
        if (start > max || end > max) {
            return '租約日期不合理（不可晚於 ' + max.replace(/-/g, '/') + '）';
        }
        if (end < start) return '租約到期日不能早於租約開始日期';
        const a = new Date(start + 'T00:00:00');
        const b = new Date(end + 'T00:00:00');
        if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return '日期格式不正確';
        const years = (b - a) / (365.25 * 24 * 3600 * 1000);
        if (years > LEASE_MAX_YEARS) {
            return '租期超過 ' + LEASE_MAX_YEARS + ' 年，請再確認起迄日是否填錯';
        }
        return '';
    }

    const aiNoteUrl = () => String(window.SKYFUN_PETITION_AI_URL || 'https://skyfun-petition-ai.onrender.com').replace(/\/$/, '') + '/api/cancel-note/polish';
    const ai = { original: null, busy: false };

    function aiMsg(text, kind) {
        const el = $('acf-ai-msg');
        if (!el) return;
        el.textContent = text;
        el.className = 'acf-ai-msg' + (kind ? ' is-' + kind : '');
    }

    function aiReset() {
        ai.original = null;
        const undo = $('acf-ai-undo');
        if (undo) undo.hidden = true;
        aiMsg('');
    }

    /** @returns {{ ok: boolean, todo?: string[], error?: string }} */
    async function aiBullets(form, opts) {
        const silent = !!(opts && opts.silent);
        const note = form.elements.note;
        const text = note.value.trim();
        if (ai.busy) return { ok: false, error: 'AI 正在整理中' };
        if (!token()) {
            if (!silent) aiMsg('請先登入工具箱', 'err');
            return { ok: false, error: '請先登入工具箱' };
        }
        if (noteLength(text) < 5) {
            if (!silent) aiMsg('先用口語寫幾句原因，再按 AI 整理', 'err');
            note.focus();
            return { ok: false, error: '備註太短' };
        }
        ai.busy = true;
        const btn = $('acf-ai');
        if (btn) { btn.disabled = true; btn.textContent = '✨ AI 整理中…'; }
        if (!silent) aiMsg('大約 5～20 秒；如果 AI 服務在休息，第一次要等 30～60 秒，請稍候…');
        try {
            const res = await fetch(aiNoteUrl(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: token(), text }),
                signal: AbortSignal.timeout(150000)
            });
            let data = null;
            try { data = await res.json(); } catch { /* non-JSON */ }
            if (!data?.ok) throw new Error(data?.error || ('AI 暫時無法使用（' + res.status + '）'));
            if (ai.original == null) ai.original = note.value;
            note.value = data.text;
            note.dispatchEvent(new Event('input', { bubbles: true }));
            const undo = $('acf-ai-undo');
            if (undo) undo.hidden = false;
            if (data.todo?.length) {
                aiMsg('⚠️ 還沒寫到：' + data.todo.join('、') + '，請補充後再送出', 'warn');
                return { ok: true, todo: data.todo };
            }
            aiMsg('✅ 已整理並潤飾成 1. 2. 3. 條列，請確認內容正確再送出', 'ok');
            return { ok: true, todo: [] };
        } catch (e) {
            const msg = e.name === 'TimeoutError' ? 'AI 整理逾時，請再按一次' : e.message === 'Failed to fetch' ? '連不上 AI 服務，請稍後再試' : e.message;
            aiMsg(msg, 'err');
            return { ok: false, error: msg };
        } finally {
            ai.busy = false;
            if (btn) { btn.disabled = false; btn.textContent = '✨ AI 條列＋潤飾'; }
        }
    }

    function aiUndo(form) {
        if (ai.original == null) return;
        form.elements.note.value = ai.original;
        form.elements.note.dispatchEvent(new Event('input', { bubbles: true }));
        aiReset();
        aiMsg('已復原成原本的內容');
    }

    function validate(form) {
        let first = null;
        form.querySelectorAll('[required]').forEach((el) => {
            if (el.type !== 'date') el.value = el.value.trim();
            const bad = !el.value;
            el.closest('.acf-field')?.classList.toggle('is-invalid', bad);
            if (bad && !first) first = el;
        });
        if (first) {
            setMsg('還有欄位沒填，請補齊紅框欄位', 'err');
            first.focus();
            return false;
        }
        const start = form.elements.leaseStart;
        const end = form.elements.leaseEnd;
        const leaseErr = validateLease(start, end);
        if (leaseErr) {
            const badEl = (start.value < LEASE_MIN || start.value > leaseMaxYmd()) ? start : end;
            badEl.closest('.acf-field')?.classList.add('is-invalid');
            setMsg(leaseErr, 'err');
            badEl.focus();
            return false;
        }
        const note = form.elements.note;
        const noteLen = noteLength(note.value);
        if (noteLen < NOTE_MIN) {
            note.closest('.acf-field')?.classList.add('is-invalid');
            setMsg('業務備註至少要 ' + NOTE_MIN + ' 字（目前 ' + noteLen + ' 字），請把前因後果、是否有關懷／挽留寫清楚', 'err');
            note.focus();
            return false;
        }
        if (!CARE_RE.test(note.value)) {
            note.closest('.acf-field')?.classList.add('is-invalid');
            setMsg('業務備註必須寫到「有無關懷或挽留」（例如：有挽留／無法挽留／已協調）。請補充後再送出', 'err');
            note.focus();
            return false;
        }
        return true;
    }

    async function submit(form) {
        if (state.busy) return;
        setMsg('');
        if (!token()) { setMsg('請先登入工具箱再送出', 'err'); return; }
        if (!validate(form)) return;

        const note = form.elements.note;
        if (!BULLET_RE.test(note.value)) {
            setMsg('送出前先請 AI 整理成 1. 2. 3. 條列…', '');
            const polished = await aiBullets(form, { silent: true });
            if (!polished.ok) {
                setMsg((polished.error || 'AI 整理失敗') + '。也可先按「AI 條列＋潤飾」後再送出', 'err');
                return;
            }
            if (!validate(form)) return;
            if (polished.todo?.length) {
                setMsg('AI 整理後仍缺：' + polished.todo.join('、') + '。請補充後再送出', 'err');
                note.focus();
                return;
            }
        }

        const resubmitId = state.resubmitId;
        if (!window.confirm(resubmitId
            ? '確定重新送出這筆退回補正的申請？送出後回到「未審核」。'
            : '確定送出「星鴻註銷物件申請」？送出後大家都看得到，無法自行修改。')) return;

        const data = {};
        [...form.elements].forEach((el) => { if (el.name) data[el.name] = el.value; });

        state.busy = true;
        const btn = $('acf-submit');
        if (btn) { btn.disabled = true; btn.textContent = '送出中…'; }
        if (resubmitId) {
            // T-273 退回補正重送：呼叫 object_cancel_resubmit（不是 object_cancel_submit）；不另發 LINE
            try {
                await rpc('object_cancel_resubmit', { p_token: token(), p_id: resubmitId, p_data: data });
                form.reset();
                aiReset();
                state.busy = false;
                showForm(false);
                flash('✅ 已重新送出，回到「未審核」。如需補簽呈，可在這筆申請的「📄 簽呈」上傳。', 8000);
                state.filter = '';
                state.openId = resubmitId;
                await loadList();
                state.dash.loaded = false;
                loadDash(true);
            } catch (e) {
                setMsg(e.message, 'err');
            } finally {
                state.busy = false;
                if (btn) { btn.disabled = false; btn.textContent = state.resubmitId ? '重新送出' : '送出申請'; }
            }
            return;
        }
        try {
            const res = await rpc('object_cancel_submit', { p_token: token(), p_data: data });
            form.reset();
            aiReset();
            showForm(false);
            flash('✅ 已送出，已加到下方列表。正在通知主管…');
            notifySupervisors(res.id);
            state.filter = '';
            state.query = '';
            if ($('acf-q')) $('acf-q').value = '';
            state.openId = res.id || null;
            await loadList();
            state.dash.loaded = false;
            loadDash(true);
        } catch (e) {
            setMsg(e.message, 'err');
        } finally {
            state.busy = false;
            if (btn) { btn.disabled = false; btn.textContent = '送出申請'; }
        }
    }

    function flash(text, ms) {
        const el = $('acf-flash');
        if (!el) return;
        el.textContent = text;
        clearTimeout(flash.t);
        flash.t = setTimeout(() => { el.textContent = ''; }, ms || 5000);
    }

    async function notifySupervisors(id) {
        if (!id) return;
        try {
            const res = await fn({ action: 'notify', token: token(), requestId: id });
            if (res.sent) flash('✅ 已送出，並已用 LINE 通知 ' + res.sent + ' 位主管。');
            else flash('✅ 已送出（LINE 未通知：' + (res.error || '未知原因') + '）', 10000);
        } catch (e) {
            flash('✅ 已送出（LINE 未通知：' + e.message + '）', 10000);
        }
    }

    /* ---------- 主管綁定 LINE ---------- */

    const LINE_ADD_URL = 'https://line.me/R/ti/p/@522ubeym';
    const line = { code: null, expiresAt: null, error: '' };

    function lineBody() { return $('acf-line-body'); }

    function renderLine(info) {
        const box = lineBody();
        if (!box) return;
        if (!token()) { box.innerHTML = '<p>請先登入工具箱。</p>'; return; }
        if (!info) { box.innerHTML = '<p>讀取中…</p>'; return; }
        const err = line.error ? '<p class="acf-line-err">' + esc(line.error) + '</p>' : '';
        if (info.bound) {
            box.innerHTML =
                '<p>✅ 已綁定 LINE：<strong>' + esc(info.lineName || '—') + '</strong>（' + esc(fmtTime(info.boundAt)) + '）</p>' +
                '<p class="acf-line-note">' + (info.notifyObjectCancel
                    ? '🔔 目前<strong>會</strong>收到註銷申請通知。'
                    : '目前<strong>不會</strong>收到註銷通知，請管理員在後台把你勾選為通知對象。') + '</p>' +
                '<div class="acf-line-btns"><button type="button" class="acf-line-btn acf-line-btn--muted" data-line="unbind">解除綁定</button></div>' + err;
            return;
        }
        const codeHtml = line.code
            ? '<div>你的驗證碼：<span class="acf-line-code">' + esc(line.code) + '</span></div>' +
              '<p class="acf-line-note">10 分鐘內有效（到 ' + esc(fmtTime(line.expiresAt)) + '）。在 LINE 傳出後，按下方「我傳好了」。</p>'
            : '';
        box.innerHTML =
            '<p>綁定後，你送出的註銷申請審核完（同意／不同意解編），LINE 會通知你結果；主管另可收到新申請通知（需管理員勾選為通知對象）。</p>' +
            '<ol>' +
            '<li>加官方帳號「星鴻萬能小幫手」好友：<a href="' + LINE_ADD_URL + '" target="_blank" rel="noopener">點我加好友 ↗</a></li>' +
            '<li>按下「取得驗證碼」</li>' +
            '<li>在小幫手的聊天室傳送那 6 位數驗證碼</li>' +
            '</ol>' + codeHtml +
            '<div class="acf-line-btns">' +
            '<button type="button" class="acf-line-btn" data-line="code">' + (line.code ? '重新取得驗證碼' : '取得驗證碼') + '</button>' +
            (line.code ? '<button type="button" class="acf-line-btn" data-line="refresh">我傳好了</button>' : '') +
            '</div>' + err;
    }

    async function loadLine() {
        line.error = '';
        renderLine(null);
        if (!token()) return renderLine(null);
        try {
            const info = await rpc('line_my_binding', { p_token: token() });
            if (info.bound) line.code = null;
            renderLine(info);
            return info;
        } catch (e) {
            line.error = e.message;
            renderLine({ bound: false });
        }
    }

    async function lineAction(kind, btn) {
        if (btn) btn.disabled = true;
        line.error = '';
        try {
            if (kind === 'code') {
                const res = await rpc('line_bind_code', { p_token: token() });
                line.code = res.code;
                line.expiresAt = res.expiresAt;
                renderLine({ bound: false });
            } else if (kind === 'refresh') {
                const info = await loadLine();
                if (info && !info.bound) {
                    line.error = '還沒收到綁定，請確認已加好友並傳送驗證碼後再試一次。';
                    renderLine(info);
                }
            } else if (kind === 'unbind') {
                if (!window.confirm('確定解除 LINE 綁定？解除後不會再收到註銷通知。')) { if (btn) btn.disabled = false; return; }
                await rpc('line_unbind', { p_token: token() });
                line.code = null;
                await loadLine();
            }
        } catch (e) {
            line.error = e.message;
            if (btn) btn.disabled = false;
            const p = document.createElement('p');
            p.className = 'acf-line-err';
            p.textContent = e.message;
            lineBody()?.appendChild(p);
        }
    }

    /* ---------- 列表 ---------- */

    function listMonths() {
        return [...new Set((state.items || []).map((it) => dashYm(it.createdAt)).filter(Boolean))].sort().reverse();
    }

    function listMonthRows() {
        const all = state.items || [];
        const m = state.listMonth || 'all';
        return m === 'all' ? all : all.filter((it) => dashYm(it.createdAt) === m);
    }

    function renderListMonthSelect() {
        const sel = $('acf-list-month');
        if (!sel) return;
        const all = state.items || [];
        const months = listMonths();
        if (state.listMonth !== 'all' && !months.includes(state.listMonth)) state.listMonth = 'all';
        const cur = state.listMonth;
        sel.innerHTML = '<option value="all"' + (cur === 'all' ? ' selected' : '') + '>全部（' + all.length + '）</option>' +
            months.map((m) => '<option value="' + esc(m) + '"' + (m === cur ? ' selected' : '') + '>' +
                esc(dashMonthLabel(m)) + '（' + all.filter((it) => dashYm(it.createdAt) === m).length + '）</option>').join('');
        sel.value = cur;
    }

    function renderFilters() {
        renderListMonthSelect();
        const box = $('acf-filters');
        if (!box) return;
        const rows = listMonthRows();
        const n = (st) => rows.filter((it) => statusKey(it) === st).length;
        const counts = { all: rows.length, pending: n('pending'), returned: n('returned'), done: n('done'), rejected: n('rejected') };
        // 「已退回補正」頁籤：退回資訊讀得到（object_cancel_return_info 已套用）才顯示
        box.innerHTML = FILTERS.filter(([value]) => value !== 'returned' || state.returnInfoOk || state.filter === 'returned').map(([value, label, key]) =>
            '<button type="button" class="acf-chip' + (state.filter === value ? ' is-active' : '') + '" data-filter="' + value + '">' +
            label + ' ' + (counts[key] ?? 0) + '</button>').join('');
    }

    function fillListMonthSelect(pool) {
        const sel = $('acf-list-month');
        if (!sel) return;
        const nowYm = dashYm();
        const dataMonths = [...new Set((pool || []).map((r) => dashYm(r.createdAt)).filter(Boolean))];
        const months = [...new Set([nowYm, ...dataMonths])].sort().reverse();
        let cur = state.listMonth;
        if (!cur || (cur !== 'all' && !months.includes(cur))) {
            cur = dataMonths.includes(nowYm) || !dataMonths.length ? nowYm : dataMonths.sort().reverse()[0];
            state.listMonth = cur;
        }
        sel.innerHTML = months.map((m) =>
            '<option value="' + esc(m) + '"' + (m === cur ? ' selected' : '') + '>' +
            esc(dashMonthLabel(m)) + '（' + (pool || []).filter((r) => dashYm(r.createdAt) === m).length + '）</option>'
        ).join('') +
            '<option value="all"' + (cur === 'all' ? ' selected' : '') + '>全部月份（' + (pool || []).length + '）</option>';
    }

    /** 依月份篩選後重算狀態筆數，再依狀態篩出列表（同月內依申請時間新→舊） */
    function applyListView() {
        const pool = state.allItems || [];
        fillListMonthSelect(pool);
        const month = state.listMonth || 'all';
        const inMonth = month === 'all' ? pool.slice() : pool.filter((r) => dashYm(r.createdAt) === month);
        state.counts = {
            all: inMonth.length,
            pending: inMonth.filter((r) => statusKey(r) === 'pending').length,
            returned: inMonth.filter((r) => statusKey(r) === 'returned').length,
            done: inMonth.filter((r) => r.status === 'done').length,
            rejected: inMonth.filter((r) => r.status === 'rejected').length
        };
        const filtered = state.filter
            ? inMonth.filter((r) => statusKey(r) === state.filter)
            : inMonth;
        filtered.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
        state.items = filtered;
    }

    function filesHtml(item) {
        const files = state.files[item.id];
        if (!files) return '<p class="acf-empty">載入簽呈中…</p>';
        const list = files.length
            ? '<ul class="acf-files">' + files.map((f) =>
                '<li>' + (f.url ? '<a href="' + esc(r2Signed(f.url)) + '" target="_blank" rel="noopener">' + (f.mime === 'application/pdf' ? '📕 ' : '🖼️ ') + esc(f.fileName) + '</a>' : esc(f.fileName)) +
                '<small>' + esc(f.userName || '—') + '・' + esc(fmtTime(f.createdAt)) + '</small>' +
                (f.canDelete ? '<button type="button" class="acf-file-del" data-del-file="' + f.id + '">刪除</button>' : '') +
                '</li>').join('') + '</ul>'
            : '<p class="acf-empty">還沒有上傳簽呈。</p>';
        return list +
            '<div class="acf-upload"><input type="file" accept="image/*,application/pdf" multiple data-upload="' + item.id + '" aria-label="選擇簽呈檔案">' +
            '<span class="acf-hint">可一次選多個圖片或 PDF（單檔 10MB 內）</span></div>';
    }

    function detailHtml(item) {
        const kv = (k, v, wide) => '<div' + (wide ? ' class="wide"' : '') + '><dt>' + k + '</dt><dd>' + esc(v || '—') + '</dd></div>';
        const done = item.status === 'done';
        const rejected = item.status === 'rejected';
        let handle;
        if (done || rejected) {
            const line = item.decisionLineAt
                ? '📨 已 LINE 通知送件人 ' + esc(item.userName || '') + '（' + esc(fmtTime(item.decisionLineAt)) + '）'
                : '⚠️ LINE 沒有通知到送件人' + (item.decisionLineError ? '：' + esc(item.decisionLineError) : '');
            handle = '<div class="acf-box ' + (done ? 'acf-box--approved' : 'acf-box--rejected') + '">' +
                '<p class="acf-box-title">' + (done ? '✅ 同意解編' : '❌ 不同意解編') + '</p>' +
                (item.adminNote ? '<p class="acf-reject-reason">' + (done ? '備註：' : '原因：') + esc(item.adminNote) + '</p>' : '') +
                '<p class="acf-done-by acf-done-by--flat">由 ' + esc(item.doneByName || '—') + ' 於 ' + esc(fmtTime(item.handledAt)) + ' 審核</p>' +
                '<p class="acf-done-by acf-done-by--flat' + (item.decisionLineAt ? '' : ' acf-line-miss') + '">' + line + '</p>' +
                (canDecide() ? '<div class="acf-reject-btns"><button type="button" class="acf-reject-btn acf-reject-btn--muted" data-decide="reset" data-id="' + item.id + '">撤銷決定</button></div>' : '') +
                '</div>';
        } else if (isReturned(item)) {
            // T-273 退回補正中：大家都看得到原因／退回人／時間；審核人不顯示同意／不同意；申請人本人可修改重送
            const r = retOf(item);
            handle = '<div class="acf-box acf-box--returned">' +
                '<p class="acf-box-title">↩️ 已退回補正，待申請人修改重送</p>' +
                '<p class="acf-reject-reason">退回原因：' + esc(r.reason || '—') + '</p>' +
                '<p class="acf-done-by acf-done-by--flat">由 ' + esc(r.returnedByName || '—') + ' 於 ' + esc(fmtTime(r.returnedAt)) + ' 退回' +
                (Number(r.returnCount) > 1 ? '（第 ' + esc(r.returnCount) + ' 次）' : '') + '</p>' +
                (r.mine
                    ? '<div class="acf-reject-btns"><button type="button" class="acf-decide-btn acf-decide-btn--return" data-resubmit-open="' + item.id + '">✏️ 修改並重新送出</button></div>'
                    : '<p class="acf-done-by acf-done-by--flat">申請人修改重新送出後，會回到「未審核」再審核。</p>') +
                '</div>';
        } else {
            const kind = state.rejecting?.id === item.id ? state.rejecting.kind : '';
            const kindHint = {
                reject: '請寫不同意的原因（必填），會一起 LINE 給送件人',
                approve: '備註（選填），會一起 LINE 給送件人',
                return: '請寫退回原因（必填），申請人會看到，修改後重新送出'
            };
            const form = kind
                ? '<div class="acf-reject-form">' +
                    '<textarea id="acf-reject-reason" rows="3" maxlength="1000" placeholder="' + esc(kindHint[kind] || '') + '"></textarea>' +
                    '<div class="acf-reject-btns">' +
                    (kind === 'return'
                        ? '<button type="button" class="acf-decide-btn acf-decide-btn--return" data-return="' + item.id + '">確認退回補正</button>'
                        : '<button type="button" class="acf-decide-btn acf-decide-btn--' + kind + '" data-decide="' + kind + '" data-id="' + item.id + '">確認' + (kind === 'reject' ? '不同意解編' : '同意解編') + '</button>') +
                    '<button type="button" class="acf-reject-btn acf-reject-btn--muted" data-decide-cancel>取消</button>' +
                    '</div></div>'
                : '';
            const returnBtn = canReturn()
                ? '<button type="button" class="acf-decide-btn acf-decide-btn--return" data-return-open="' + item.id + '">↩️ 退回補正</button>'
                : '';
            handle = !canDecide()
                ? '<div class="acf-box">' +
                    '<p class="acf-box-title">🗳️ 審核</p>' +
                    '<p class="acf-done-by acf-done-by--flat">尚未審核。同意解編、不同意解編由邱奕棋、黃怡婷、簡為倢處理。</p>' +
                    (returnBtn ? (kind ? form : '<div class="acf-reject-btns">' + returnBtn + '</div>') : '') +
                    '</div>'
                : '<div class="acf-box">' +
                '<p class="acf-box-title">🗳️ 審核（決定後會 LINE 通知送件人' + (item.userName ? ' ' + esc(item.userName) : '') + '）</p>' +
                (kind ? '' :
                    '<div class="acf-reject-btns">' +
                    '<button type="button" class="acf-decide-btn acf-decide-btn--approve" data-decide-open="approve" data-id="' + item.id + '">✅ 同意解編</button>' +
                    '<button type="button" class="acf-decide-btn acf-decide-btn--reject" data-decide-open="reject" data-id="' + item.id + '">❌ 不同意解編</button>' +
                    returnBtn +
                    '</div>') +
                form +
                '</div>';
        }
        // 曾經退回、已重新送出：保留上次退回原因供參考
        const past = retOf(item);
        if (past && !isReturned(item) && past.returnedAt) {
            handle = '<div class="acf-box acf-box--return-history">' +
                '<p class="acf-box-title">↩️ 曾退回補正' + (Number(past.returnCount) > 1 ? ' ' + esc(past.returnCount) + ' 次' : '') + '</p>' +
                '<p class="acf-reject-reason">上次退回原因：' + esc(past.reason || '—') + '</p>' +
                '<p class="acf-done-by acf-done-by--flat">由 ' + esc(past.returnedByName || '—') + ' 於 ' + esc(fmtTime(past.returnedAt)) + ' 退回' +
                (past.resubmittedAt ? '；申請人於 ' + esc(fmtTime(past.resubmittedAt)) + ' 重新送出' : '') + '</p>' +
                '</div>' + handle;
        }
        return '<div class="acf-detail">' +
            '<dl class="acf-kv">' +
            kv('申請處所', item.dept) + kv('申請人', item.applicant) +
            kv('星鴻業務姓名', item.agentName) + kv('物件所在區域', item.region) +
            kv('物件型態', item.objectType) + kv('合約狀況', item.contractStatus) +
            kv('租約開始日期', roc(item.leaseStart)) + kv('租約到期日', roc(item.leaseEnd)) +
            kv('註銷物件地址', item.address, true) +
            kv('業務備註', item.note, true) +
            kv('承接業者', item.takerCompany) + kv('承接業者業務姓名', item.takerAgent) +
            '</dl>' +
            '<div class="acf-box"><p class="acf-box-title">📄 簽呈</p>' + filesHtml(item) + '</div>' +
            handle +
            '<p class="acf-detail-msg" id="acf-detail-msg" role="status" aria-live="polite"></p>' +
            '</div>';
    }

    function renderList(message) {
        renderFilters();
        const box = $('acf-list');
        if (!box) return;
        if (message) { box.innerHTML = '<p class="acf-empty">' + esc(message) + '</p>'; return; }
        // applyListView 已依月份／狀態寫入 state.items；空訊息帶月份提示
        const shown = state.items || [];
        if (!shown.length) {
            const monthHint = state.listMonth && state.listMonth !== 'all' ? dashMonthLabel(state.listMonth) + ' ' : '';
            box.innerHTML = '<p class="acf-empty">' +
                (state.query || state.filter || (state.listMonth && state.listMonth !== 'all')
                    ? monthHint + '沒有符合的申請。'
                    : '目前沒有註銷申請。') + '</p>';
            return;
        }
        box.innerHTML = shown.map((it) => {
            const [cls, label] = STATUS[statusKey(it)] || STATUS.pending;
            const open = state.openId === it.id;
            return '<div class="acf-item' + (it.status === 'done' ? ' is-done' : '') + (it.status === 'rejected' ? ' is-rejected' : '') + (isReturned(it) ? ' is-returned' : '') + (open ? ' is-open' : '') + '">' +
                '<button type="button" class="acf-row" data-open="' + it.id + '" aria-expanded="' + open + '">' +
                '<span class="acf-row-addr">' + esc(it.address) + '</span>' +
                '<span class="acf-row-side"><span class="acf-badge acf-badge--' + cls + '">' + label + '</span>' +
                '<span class="acf-row-files">📄 簽呈 ' + (it.fileCount || 0) + '</span></span>' +
                '<span class="acf-row-meta">' + esc(it.dept) + '・' + esc(it.applicant) + '・' + esc(it.objectType) + '・' + esc(fmtTime(it.createdAt)) + '</span>' +
                '</button>' +
                (open ? detailHtml(it) : '') +
                '</div>';
        }).join('');
    }

    function detailMsg(text, kind) {
        const el = $('acf-detail-msg');
        if (!el) return;
        el.textContent = text;
        el.className = 'acf-detail-msg' + (kind ? ' is-' + kind : '');
    }

    function dashReasonOf(it) {
        const s = String(it?.contractStatus || '');
        if (/不續約|到期/.test(s)) return '到期不續約';
        if (/解約|終止/.test(s)) return '提前解約';
        return '其他';
    }

    function dashYm(iso) {
        const d = iso ? new Date(iso) : new Date();
        if (Number.isNaN(d.getTime())) return '';
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit' }).formatToParts(d);
        const y = Number(parts.find((p) => p.type === 'year')?.value || 0);
        const m = parts.find((p) => p.type === 'month')?.value || '01';
        return y ? (y - 1911) + '/' + m : '';
    }

    function dashCountMap(rows, keyFn) {
        const map = new Map();
        for (const r of rows || []) {
            const k = String(keyFn(r) || '').trim() || '（未填）';
            map.set(k, (map.get(k) || 0) + 1);
        }
        return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-Hant'));
    }

    function dashMonthLabel(m) {
        if (m === 'all') return '全部月份';
        const [y, mm] = String(m).split('/');
        return y + ' 年 ' + Number(mm) + ' 月';
    }

    const DASH_COLORS = ['#4f46e5', '#0ea5e9', '#14b8a6', '#f59e0b', '#f43f5e', '#a855f7', '#22c55e', '#f97316', '#ec4899', '#64748b'];

    function dashDeptPie(pairs, total) {
        const CH = window.AdminPointsCharts;
        if (!CH?.pie || !total || !pairs.length) return '<p class="apt-gpie-none">尚無申請處所資料</p>';
        const parts = pairs.map(([label, value], i) => ({
            label,
            value,
            color: DASH_COLORS[i % DASH_COLORS.length]
        }));
        const top = parts[0];
        const pct = (n) => ((n / total) * 100).toFixed(1) + '%';
        return '<div class="apt-gpie apt-gpie--lvr">' +
            '<div class="apt-gpie-chart">' + CH.pie({ parts, center: total, sub: '件申請' }) + '</div>' +
            '<div class="apt-gpie-side"><div class="apt-gpie-hl">' +
            '<p><span>申請最多的處所</span><b style="color:' + top.color + '">' + esc(top.label) + '</b><em>' + top.value + ' 件・占 ' + pct(top.value) + '</em></p>' +
            '<p><span>處所數</span><b>' + parts.length + '</b><em>有出現在本月註銷申請</em></p>' +
            '</div></div>' +
            '<div class="apt-gpie-body"><ul class="apt-gpie-list" style="--rows:' + Math.ceil(parts.length / 2) + '">' +
            parts.map((p, i) => {
                const inner = '<i style="background:' + p.color + '"></i><span title="' + esc(p.label) + '">' + esc(p.label) + '</span>' +
                    '<b>' + p.value + '</b><em>' + pct(p.value) + '</em>' +
                    '<s><u style="width:' + ((p.value / Math.max(top.value, 1)) * 100) + '%;background:' + p.color + '"></u></s>';
                return '<li' + (i < 3 ? ' class="is-top"' : '') + '><div class="apt-lvr-office-hit">' + inner + '</div></li>';
            }).join('') +
            '</ul></div></div>';
    }

    function dashPolicyList(pairs, emptyText) {
        const medals = ['🥇', '🥈', '🥉'];
        if (!pairs.length) return '<p class="apt-lvr-rk-empty">' + esc(emptyText) + '</p>';
        return '<div class="apt-lvr-rk-list">' + pairs.slice(0, 8).map(([name, n], i) =>
            '<div class="apt-lvr-rk-item apt-lvr-rk-item--' + (i + 1) + '">' +
            '<span class="apt-lvr-rk-medal">' + (medals[i] || (i + 1)) + '</span>' +
            '<div class="apt-lvr-rk-main"><div class="apt-lvr-rk-who">' + esc(name) + '</div>' +
            '<div class="apt-lvr-rk-sub">占本月申請</div></div>' +
            '<div class="apt-lvr-rk-total"><strong>' + n + '</strong><span>件</span></div></div>'
        ).join('') + '</div>';
    }

    function dashRankTable(title, note, pairs, total) {
        if (!pairs.length) {
            return '<section class="apt-lvr-ana-card"><h4 class="apt-sec-title">' + esc(title) + '</h4><p class="apt-empty">尚無資料</p></section>';
        }
        const top = pairs[0][1] || 1;
        const pct = (n) => (total ? ((n / total) * 100).toFixed(1) + '%' : '—');
        return '<section class="apt-lvr-ana-card"><h4 class="apt-sec-title">' + esc(title) +
            (note ? '<small>' + esc(note) + '</small>' : '') + '</h4>' +
            '<div class="apt-table-wrap"><table class="apt-table apt-lvr-ana-table">' +
            '<thead><tr><th class="num">#</th><th>名稱</th><th class="num">件數</th><th class="num">占比</th><th>分布</th></tr></thead><tbody>' +
            pairs.map(([name, n], i) =>
                '<tr class="' + (i < 3 ? 'is-top' : '') + '"><td class="num">' + (i + 1) + '</td><td>' + esc(name) +
                '</td><td class="num"><b>' + n + '</b></td><td class="num">' + pct(n) +
                '</td><td class="apt-lvr-ana-bar"><span style="width:' + ((n / top) * 100) + '%"></span></td></tr>'
            ).join('') +
            '</tbody></table></div></section>';
    }

    function renderDash() {
        const chips = $('acf-dash-chips');
        const insight = $('acf-dash-insight');
        const ranks = $('acf-dash-ranks');
        const monthSel = $('acf-dash-month');
        if (!chips || !insight || !ranks) return;
        const tab = state.dash;
        const all = tab.rows || [];
        const nowYm = dashYm();
        const dataMonths = [...new Set(all.map((r) => dashYm(r.createdAt)).filter(Boolean))];
        const months = [...new Set([nowYm, ...dataMonths])].sort().reverse();
        let sel = tab.month;
        if (!sel || (sel !== 'all' && !months.includes(sel))) {
            sel = dataMonths.includes(nowYm) || !dataMonths.length ? nowYm : dataMonths.sort().reverse()[0];
            tab.month = sel;
        }
        if (monthSel) {
            monthSel.innerHTML = months.map((m) =>
                '<option value="' + esc(m) + '"' + (m === sel ? ' selected' : '') + '>' +
                esc(dashMonthLabel(m)) + '（' + all.filter((r) => dashYm(r.createdAt) === m).length + '）</option>'
            ).join('') +
                '<option value="all"' + (sel === 'all' ? ' selected' : '') + '>全部月份（' + all.length + '）</option>';
        }
        if (tab.loading && !tab.loaded) {
            chips.innerHTML = '';
            insight.innerHTML = '';
            ranks.innerHTML = '<p class="acf-dash-empty">讀取解編統計中…</p>';
            return;
        }
        if (tab.error) {
            chips.innerHTML = '';
            insight.innerHTML = '';
            ranks.innerHTML = '<p class="acf-dash-empty">' + esc(tab.error) + '</p>';
            return;
        }
        if (!all.length) {
            chips.innerHTML = '';
            insight.innerHTML = '';
            ranks.innerHTML = '<p class="acf-dash-empty">尚無註銷／解編申請。</p>';
            return;
        }
        const rows = sel === 'all' ? all : all.filter((r) => dashYm(r.createdAt) === sel);
        const total = rows.length;
        if (!total) {
            chips.innerHTML = '';
            insight.innerHTML = '';
            ranks.innerHTML = '<p class="acf-dash-empty">' + esc(dashMonthLabel(sel)) + '尚無申請。</p>';
            return;
        }
        const n = (st) => rows.filter((r) => (r.status || 'pending') === st).length;
        const pending = n('pending');
        const done = n('done');
        const rejected = n('rejected');
        // T-273：退回補正中仍是 status=pending，計入「未審核」，另外標出其中幾件已退回補正
        const returned = rows.filter((r) => isReturned(r)).length;
        const rate = Math.round((done / total) * 100) + '%';
        const byDept = dashCountMap(rows, (r) => r.dept);
        const byRegion = dashCountMap(rows, (r) => r.region);
        const byType = dashCountMap(rows, (r) => r.objectType);
        const byReason = dashCountMap(rows, dashReasonOf);
        const byTaker = dashCountMap(rows, (r) => String(r.takerCompany || '').trim());
        const byAgent = dashCountMap(rows, (r) => r.agentName);
        const agentNoName = rows.filter((r) => !String(r.agentName || '').trim()).length;
        const topAgent = byAgent.find(([name]) => name !== '（未填）');
        const topDept = byDept[0];
        const topTaker = byTaker[0];
        chips.innerHTML =
            '<span class="apt-chip"><strong>' + total + '</strong>申請</span>' +
            '<span class="apt-chip apt-chip--warn"><strong>' + pending + '</strong>未審核</span>' +
            (returned ? '<span class="apt-chip apt-chip--warn"><strong>' + returned + '</strong>其中已退回補正</span>' : '') +
            '<span class="apt-chip apt-chip--ok"><strong>' + done + '</strong>同意解編</span>' +
            '<span class="apt-chip"><strong>' + rejected + '</strong>不同意</span>' +
            '<span class="apt-chip"><strong>' + rate + '</strong>同意率</span>' +
            (topDept ? '<span class="apt-chip apt-chip--warn"><strong>' + esc(topDept[0]) + '</strong>申請最多處所（' + topDept[1] + '）</span>' : '') +
            (topTaker ? '<span class="apt-chip"><strong>' + esc(topTaker[0]) + '</strong>最常承接（' + topTaker[1] + '）</span>' : '') +
            (topAgent ? '<span class="apt-chip apt-chip--warn"><strong>' + esc(topAgent[0]) + '</strong>申請最多業務（' + topAgent[1] + '）</span>' : '');
        insight.innerHTML = '';
        ranks.innerHTML =
            '<section class="apt-block apt-block--charts">' +
            '<h4 class="apt-sec-title">解編排行<small>同意／不同意解編後才算結案</small></h4>' +
            dashDeptPie(byDept, total) +
            '<p class="apt-sub-note">' + esc(dashMonthLabel(sel)) + '共 ' + total + ' 件；下方為原因與承接業者排行。</p>' +
            '<div class="apt-lvr-policy-pair">' +
            '<div class="apt-lvr-policy apt-lvr-policy--reason">' +
            '<div class="apt-lvr-rk-head"><h5 class="apt-lvr-rk-title">📋 註銷原因排行</h5>' +
            '<div class="apt-lvr-rk-pills"><span class="apt-lvr-rk-pill">依合約狀態歸類</span></div></div>' +
            dashPolicyList(byReason, '尚無原因資料') +
            '</div>' +
            '<div class="apt-lvr-policy apt-lvr-policy--taker">' +
            '<div class="apt-lvr-rk-head"><h5 class="apt-lvr-rk-title">🏢 承接業者排行</h5>' +
            '<div class="apt-lvr-rk-pills"><span class="apt-lvr-rk-pill apt-lvr-rk-pill--gold">本月承接</span></div></div>' +
            dashPolicyList(byTaker, '尚無承接業者') +
            '</div></div>' +
            '<details class="apt-lvr-rank-fold">' +
            '<summary>排行明細<small>業務／物件區域／物件型態／申請處所表</small></summary>' +
            '<div class="apt-lvr-ana-grid">' +
            dashRankTable('業務', '星鴻業務姓名' + (agentNoName ? '；未填 ' + agentNoName + ' 件' : ''), byAgent, total) +
            dashRankTable('物件區域', '縣市分布', byRegion, total) +
            dashRankTable('物件型態', '代管／包租', byType, total) +
            dashRankTable('申請處所', '送件處所明細', byDept, total) +
            dashRankTable('承接業者', '承接公司明細', byTaker, total) +
            '</div></details></section>';
    }

    async function loadDash(force) {
        const tab = state.dash;
        if (tab.loading && !force) return;
        if (tab.loaded && !force) { renderDash(); return; }
        if (!token()) {
            tab.loaded = true;
            tab.error = '請先登入工具箱';
            tab.rows = [];
            renderDash();
            return;
        }
        const seq = (tab._seq = (tab._seq || 0) + 1);
        tab.loading = true;
        tab.error = '';
        $('acf-dash-refresh')?.setAttribute('disabled', '');
        renderDash();
        try {
            const res = await rpc('object_cancel_list', { p_token: token(), p_query: '', p_status: '', p_limit: 2000 });
            if (seq !== tab._seq) return;
            tab.rows = res.items || [];
            tab.loaded = true;
        } catch (e) {
            if (seq !== tab._seq) return;
            tab.error = e.message || String(e);
            tab.rows = [];
            tab.loaded = true;
        } finally {
            if (seq === tab._seq) {
                tab.loading = false;
                $('acf-dash-refresh')?.removeAttribute('disabled');
                renderDash();
            }
        }
    }

    async function loadList() {
        if (!token()) { renderList('登入工具箱後可查看註銷申請列表。'); return; }
        try {
            // 狀態／月份在前端篩（applyListView），才能依月份重算各狀態筆數並排列
            const res = await rpc('object_cancel_list', { p_token: token(), p_query: state.query, p_status: '', p_limit: 2000 });
            state.allItems = res.items || [];
            if (typeof res.canDecide === 'boolean') state.serverCanDecide = res.canDecide;
            state.loaded = true;
            applyListView();
            if (state.openId && !state.items.some((it) => it.id === state.openId)) state.openId = null;
            renderList();
            if (state.openId) loadFiles(state.openId);
        } catch (e) {
            renderList(e.message);
            return;
        }
        await loadReturns();
    }

    /** T-273：退回補正資訊（另外呼叫；函式不存在或失敗時保持原列表，不顯示退回功能） */
    async function loadReturns() {
        try {
            const res = await rpc('object_cancel_return_info', { p_token: token() });
            const map = {};
            (Array.isArray(res.items) ? res.items : []).forEach((r) => { if (r && r.id != null) map[Number(r.id)] = r; });
            state.returns = map;
            state.canReturn = res.canReturn === true;
            state.returnInfoOk = true;
        } catch (e) {
            state.returns = {};
            state.canReturn = false;
            state.returnInfoOk = false;
            if (state.filter === 'returned') state.filter = '';
        }
        applyListView();
        if (state.openId && !state.items.some((it) => it.id === state.openId)) state.openId = null;
        renderList();
        if (state.dash.loaded) renderDash();
    }

    async function returnRequest(id, btn) {
        if (!canReturn()) { detailMsg(RETURN_DENIED_MSG, 'err'); return; }
        const box = $('acf-reject-reason');
        const reason = (box?.value || '').trim();
        if (!reason) { detailMsg('請填寫退回原因', 'err'); box?.focus(); return; }
        if (!window.confirm('確定退回補正？申請人會看到退回原因，修改後重新送出。')) return;
        if (btn) btn.disabled = true;
        try {
            const res = await rpc('object_cancel_return', { p_token: token(), p_id: id, p_reason: reason });
            state.rejecting = null;
            await loadList();
            state.dash.loaded = false;
            loadDash(true);
            if (!res.lineEnabled) flash('↩️ 已退回補正，申請人可在列表看到原因並修改重送');
            else if (res.lineRecipients) flash('↩️ 已退回補正，並已 LINE 通知送件人');
            else flash('↩️ 已退回補正（LINE 沒有通知到：' + (res.lineError || '未知原因') + '）', 10000);
        } catch (e) {
            if (btn) btn.disabled = false;
            detailMsg(e.message, 'err');
        }
    }

    async function loadFiles(id) {
        try {
            const res = await fn({ action: 'files', token: token(), requestId: id });
            state.files[id] = res.files || [];
            const item = state.items.find((it) => it.id === id);
            if (item) item.fileCount = state.files[id].length;
        } catch (e) {
            state.files[id] = [];
            renderList();
            detailMsg(e.message, 'err');
            return;
        }
        if (state.openId === id) renderList();
    }

    async function upload(id, input) {
        const picked = [...(input.files || [])];
        if (!picked.length) return;
        input.disabled = true;
        let ok = 0;
        const errors = [];
        /* R2：記下上傳前已有的檔案，上傳後只把新檔的簽名網址 mirror 到 R2 */
        const r2Before = new Set((state.files[id] || []).map((f) => f && f.id));
        for (let i = 0; i < picked.length; i++) {
            detailMsg('上傳中… ' + (i + 1) + ' / ' + picked.length);
            try {
                const prepared = await prepare(picked[i]);
                const fd = new FormData();
                fd.append('action', 'upload');
                fd.append('token', token());
                fd.append('requestId', String(id));
                fd.append('fileName', prepared.name);
                fd.append('file', prepared.blob, prepared.name);
                await fn(fd);
                ok++;
            } catch (e) {
                errors.push(e.message);
            }
        }
        await loadFiles(id);
        /* R2：edge function 已寫入 Supabase，成功後把新檔同步一份到 R2（不 await、失敗只 warn） */
        if (ok && window.ToolboxR2) {
            const fresh = (state.files[id] || []).filter((f) => f && f.url && !r2Before.has(f.id)).map((f) => f.url);
            if (fresh.length) window.ToolboxR2.mirrorSigned(fresh).catch((mErr) => console.warn('[R2] mirror object-cancel', mErr));
        }
        if (errors.length) detailMsg((ok ? '已上傳 ' + ok + ' 個；' : '') + errors.join('；'), 'err');
        else detailMsg('✅ 已上傳 ' + ok + ' 個簽呈', 'ok');
    }

    async function deleteFile(fileId) {
        if (!window.confirm('確定刪除這個簽呈檔案？')) return;
        const id = state.openId;
        try {
            await fn({ action: 'delete_file', token: token(), id: fileId });
            await loadFiles(id);
            detailMsg('已刪除', 'ok');
        } catch (e) {
            detailMsg(e.message, 'err');
        }
    }

    async function decide(id, kind, btn) {
        if (!canDecide()) { detailMsg(DECIDE_DENIED_MSG, 'err'); return; }
        let note = '';
        if (kind === 'reset') {
            if (!window.confirm('確定撤銷這筆的審核決定？會回到「未審核」，原因／備註會清掉（不會另外通知送件人）。')) return;
        } else {
            const box = $('acf-reject-reason');
            note = (box?.value || '').trim();
            if (kind === 'reject' && !note) { detailMsg('請先寫不同意的原因', 'err'); box?.focus(); return; }
            if (!window.confirm('確定' + (kind === 'reject' ? '不同意解編' : '同意解編') + '？送出後會 LINE 通知送件人。')) return;
        }
        if (btn) btn.disabled = true;
        try {
            const res = await rpc('object_cancel_decide', { p_token: token(), p_id: id, p_decision: kind, p_note: note });
            state.rejecting = null;
            await loadList();
            state.dash.loaded = false;
            loadDash(true);
            if (kind === 'reset') flash('已撤銷審核決定，回到未審核');
            else if (res.lineRecipients) flash('✅ 已' + (kind === 'reject' ? '不同意解編' : '同意解編') + '，並已 LINE 通知送件人');
            else flash('已' + (kind === 'reject' ? '不同意解編' : '同意解編') + '（LINE 沒有通知到：' + (res.lineError || '未知原因') + '）', 10000);
        } catch (e) {
            if (btn) btn.disabled = false;
            detailMsg(e.message, 'err');
        }
    }

    function bind() {
        const zone = $('cancel-obj-zone');
        const form = $('acf-form');
        if (!zone || !form) return;

        const clear = (e) => e.target.closest('.acf-field')?.classList.remove('is-invalid');
        form.addEventListener('input', clear);
        form.addEventListener('input', (e) => { if (e.target.name === 'note') updateNoteCount(form); });
        form.addEventListener('change', clear);
        form.addEventListener('submit', (e) => { e.preventDefault(); submit(form); });
        $('acf-new')?.addEventListener('click', () => { setFormMode(null); showForm(true); });
        $('acf-cancel')?.addEventListener('click', () => { form.reset(); aiReset(); showForm(false); });
        $('acf-ai')?.addEventListener('click', () => { aiBullets(form); });
        $('acf-ai-undo')?.addEventListener('click', () => aiUndo(form));
        applyLeaseInputBounds(form);

        $('acf-filters')?.addEventListener('click', (e) => {
            const chip = e.target.closest('[data-filter]');
            if (!chip) return;
            state.filter = chip.dataset.filter;
            applyListView();
            if (state.openId && !state.items.some((it) => it.id === state.openId)) state.openId = null;
            renderList();
        });
        $('acf-list-month')?.addEventListener('change', (e) => {
            state.listMonth = e.target.value || 'all';
            applyListView();
            if (state.openId && !state.items.some((it) => it.id === state.openId)) state.openId = null;
            renderList();
        });
        let qTimer = null;
        $('acf-q')?.addEventListener('input', (e) => {
            clearTimeout(qTimer);
            qTimer = setTimeout(() => { state.query = e.target.value.trim(); loadList(); }, 350);
        });

        const list = $('acf-list');
        list?.addEventListener('click', (e) => {
            const row = e.target.closest('[data-open]');
            if (row) {
                const id = Number(row.dataset.open);
                state.openId = state.openId === id ? null : id;
                state.rejecting = null;
                renderList();
                if (state.openId) loadFiles(state.openId);
                return;
            }
            const del = e.target.closest('[data-del-file]');
            if (del) { deleteFile(Number(del.dataset.delFile)); return; }
            const open = e.target.closest('[data-decide-open]');
            if (open) {
                if (!canDecide()) { detailMsg(DECIDE_DENIED_MSG, 'err'); return; }
                state.rejecting = { id: Number(open.dataset.id), kind: open.dataset.decideOpen };
                renderList();
                $('acf-reject-reason')?.focus();
                return;
            }
            const retOpen = e.target.closest('[data-return-open]');
            if (retOpen) {
                if (!canReturn()) { detailMsg(RETURN_DENIED_MSG, 'err'); return; }
                state.rejecting = { id: Number(retOpen.dataset.returnOpen), kind: 'return' };
                renderList();
                $('acf-reject-reason')?.focus();
                return;
            }
            const retGo = e.target.closest('[data-return]');
            if (retGo) { returnRequest(Number(retGo.dataset.return), retGo); return; }
            const resub = e.target.closest('[data-resubmit-open]');
            if (resub) { openResubmit(Number(resub.dataset.resubmitOpen)); return; }
            if (e.target.closest('[data-decide-cancel]')) { state.rejecting = null; renderList(); return; }
            const act = e.target.closest('[data-decide]');
            if (act) decide(Number(act.dataset.id), act.dataset.decide, act);
        });
        list?.addEventListener('change', (e) => {
            const up = e.target.closest('[data-upload]');
            if (up) upload(Number(up.dataset.upload), up);
        });

        $('acf-line-toggle')?.addEventListener('click', (e) => {
            const body = lineBody();
            if (!body) return;
            body.hidden = !body.hidden;
            e.currentTarget.setAttribute('aria-expanded', String(!body.hidden));
            if (!body.hidden) loadLine();
        });
        lineBody()?.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-line]');
            if (btn) lineAction(btn.dataset.line, btn);
        });

        $('acf-dash-refresh')?.addEventListener('click', () => loadDash(true));
        $('acf-dash-month')?.addEventListener('change', (e) => {
            state.dash.month = e.target.value || 'all';
            renderDash();
        });

        window.adminCancelFormOnShow = function () {
            loadList();
            loadDash(false);
        };
        const page = document.getElementById('page-admin-object-cancel');
        if (page && !page.classList.contains('hidden')) window.adminCancelFormOnShow();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bind);
    } else {
        bind();
    }
})();
