/**
 * 行政績效中心 › 自動化抽查（新頁；與「小組長抽查」頁完全分開，不讀不寫它的資料）
 * 每件抽查留一筆紀錄：抽查時間、案件（案號／地址／類別／審件人／抽查人）、
 * 每個檢查點（編號／內容／通過・不通過・待確認／原因／規則來源）與整體結果；
 * 不通過時產生通知草稿並標示待通知對象（該組小組長＋審件人本人）。
 *
 * 這份紀錄獨立存放（admin_points_spot_log），不碰 admin_points_check，不影響小組長抽查、內部審件良率與點數。
 *
 * 寫入方式（抽查小幫手）：
 *   1. window.SpotAuditLog.ingest(json)  —— 一筆、陣列，或 { records: [...] }
 *   2. 頁面上「匯入 JSON」貼上或選檔
 *   3. 正式版（資料庫建好後）：Supabase RPC admin_points_spot_log_ingest（見 supabase/admin-points-spot-log.sql）
 * 紀錄存在 Supabase admin_points_spot_log；示範資料只在測試站畫面顯示（勾選才出現），不會寫進資料庫。任何情況都不發 LINE，只產草稿。
 */
(function () {
  'use strict';

  const TEST_SITE = !/^toolbox\.skyfunsystem\.com$/i.test(location.hostname);
  const DEMO_URL = './data/spot-audit-log-demo.json?v=20261126-spotlog';
  const CASE_TYPES = ['物審', '房客審核', '合約預審', '複審', '修繕審核', '解約審核', '其他'];
  const RESULT = { pass: '通過', fail: '不通過', pending: '待確認' };
  const RESULT_ALIAS = { pass: 'pass', 通過: 'pass', ok: 'pass', true: 'pass', fail: 'fail', 不通過: 'fail', 未通過: 'fail', false: 'fail', pending: 'pending', 待確認: 'pending', '': 'pending' };
  const NODE_TO_TYPE = { 物審: '物審', 房客: '房客審核', 預審: '合約預審', 複審: '複審', 修繕審核: '修繕審核', 解約審核: '解約審核' };

  const st = { leader: '', showDemo: false, db: null, dbLoading: false, dbError: '', local: null, demo: null, demoLoading: false, open: '', filter: 'all', importOpen: false, msg: '', msgTone: '', rerender: null };

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const pad = (n) => String(n).padStart(2, '0');
  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function normResult(v) {
    const k = String(v == null ? '' : v).trim().toLowerCase();
    return RESULT_ALIAS[k] || RESULT_ALIAS[String(v).trim()] || null;
  }

  function overallOf(items) {
    if (items.some((x) => x.result === 'fail')) return 'fail';
    if (items.some((x) => x.result === 'pending')) return 'pending';
    return 'pass';
  }

  /** 驗證並整理一筆紀錄；錯誤丟出中文訊息 */
  function normalize(raw, staff) {
    if (!raw || typeof raw !== 'object') throw new Error('紀錄格式不對');
    const caseNo = String(raw.caseNo || raw.案號 || '').trim();
    const reviewer = String(raw.reviewer || raw.審件人 || '').trim();
    if (!caseNo) throw new Error('缺少案號 caseNo');
    if (!reviewer) throw new Error(`案號 ${caseNo}：缺少審件人 reviewer`);
    let caseType = String(raw.caseType || raw.案件類別 || '').trim();
    caseType = NODE_TO_TYPE[caseType] || caseType;
    if (!CASE_TYPES.includes(caseType)) throw new Error(`案號 ${caseNo}：案件類別「${caseType || '空白'}」不在清單（${CASE_TYPES.join('、')}）`);
    const itemsRaw = Array.isArray(raw.items || raw.檢查點) ? raw.items || raw.檢查點 : [];
    if (!itemsRaw.length) throw new Error(`案號 ${caseNo}：至少要有一個檢查點 items`);
    const items = itemsRaw.map((it, i) => {
      const result = normResult(it.result ?? it.結果);
      if (!result) throw new Error(`案號 ${caseNo} 第 ${i + 1} 個檢查點：結果要是 通過／不通過／待確認`);
      const reason = String(it.reason || it.原因 || '').trim();
      if (result === 'fail' && !reason) throw new Error(`案號 ${caseNo} 第 ${i + 1} 個檢查點：不通過要寫原因`);
      return {
        no: String(it.no || it.編號 || i + 1).trim(),
        content: String(it.content || it.內容 || '').trim(),
        result,
        reason,
        rule: String(it.rule || it.ruleSource || it.規則來源 || '').trim()
      };
    });
    const overall = overallOf(items);
    const checkedAt = raw.checkedAt || raw.抽查時間 || new Date().toISOString();
    const person = (staff || []).find((s) => s.name === reviewer);
    const leader = String(raw.leader || raw.小組長 || person?.leader || '').trim();
    const rec = {
      id: String(raw.id || `${caseNo}|${caseType}|${checkedAt}`),
      checkedAt,
      caseNo,
      address: String(raw.address || raw.地址 || '').trim(),
      caseType,
      caseDate: String(raw.caseDate || raw.案件日期 || '').trim(),
      reviewer,
      checker: String(raw.checker || raw.抽查人 || '').trim() || '抽查小幫手',
      leader,
      source: String(raw.source || raw.來源 || '抽查小幫手').trim(),
      spotKey: String(raw.spotKey || '').trim(),
      items,
      overall,
      notify: null
    };
    if (overall === 'fail') {
      const prev = raw.notify && typeof raw.notify === 'object' ? raw.notify : {};
      rec.notify = {
        status: prev.status === 'sent' ? 'sent' : 'todo',
        targets: [
          { role: '該組小組長', name: leader || '（人力明細查無組長）' },
          { role: '案件本人（審件人）', name: reviewer }
        ],
        draft: notifyDraft(rec)
      };
    }
    return rec;
  }

  function notifyDraft(r) {
    const bad = r.items.filter((x) => x.result === 'fail');
    const lines = [
      `【自動化抽查未通過】${fmtTime(r.checkedAt)}`,
      `案號：${r.caseNo}${r.address ? `（${r.address}）` : ''}`,
      `類別：${r.caseType}　審件人：${r.reviewer}　抽查人：${r.checker}`,
      `未通過 ${bad.length} 項：`,
      ...bad.map((x, i) => `${i + 1}. 第 ${x.no} 點 ${x.content}：${x.reason}${x.rule ? `（依據：${x.rule}）` : ''}`),
      '請確認後補正，並回覆小組長處理結果。'
    ];
    return lines.join('\n');
  }

  const token = () => window.skyfunAuth?.getToken?.() || '';
  const rpc = (name, args) => window.skyfunAuth.rpc(name, args);

  /** 從資料庫補上通知對象姓名與草稿（小幫手可以不帶草稿） */
  function fromDb(r) {
    const rec = { ...r, items: Array.isArray(r.items) ? r.items : [] };
    if (rec.overall === 'fail') {
      const n = rec.notify || { status: 'todo' };
      rec.notify = {
        status: n.status === 'sent' ? 'sent' : 'todo',
        targets: [
          { role: '該組小組長', name: rec.leader || '（人力明細查無組長）' },
          { role: '案件本人（審件人）', name: rec.reviewer }
        ],
        draft: n.draft || notifyDraft(rec)
      };
    } else rec.notify = null;
    return rec;
  }

  function loadLocal() {
    return st.db || [];
  }

  async function loadDb(force) {
    if (st.dbLoading || (st.db && !force)) return;
    st.dbLoading = true;
    st.dbError = '';
    st.rerender?.();
    try {
      const end = new Date();
      const start = new Date(end.getTime() - 120 * 86400000);
      const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const res = await rpc('admin_points_spot_log_list', { p_token: token(), p_start: iso(start), p_end: iso(end) });
      if (!res?.ok) throw new Error(res?.error || '讀取失敗');
      st.db = (res.records || []).map(fromDb);
    } catch (e) {
      st.dbError = String(e.message || e);
      if (!st.db) st.db = [];
    } finally {
      st.dbLoading = false;
      st.rerender?.();
    }
  }

  const toDbResult = (v) => normResult(v) || 'pending';

  function loadDemo() {
    if (!TEST_SITE || !st.showDemo || st.demo || st.demoLoading) return;
    st.demoLoading = true;
    fetch(DEMO_URL, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { records: [] }))
      .then((j) => {
        st.demo = (j.records || []).map((x) => {
          try {
            return { ...normalize(x, window.__spotAuditStaff), demo: true };
          } catch {
            return null;
          }
        }).filter(Boolean);
      })
      .catch(() => {
        st.demo = [];
      })
      .finally(() => {
        st.demoLoading = false;
        st.rerender?.();
      });
  }

  /** 抽查小幫手／匯入：先在畫面檢查格式，再寫入資料庫（同一 id 覆蓋） */
  async function ingest(input, opts) {
    let data = input;
    if (typeof data === 'string') data = JSON.parse(data);
    const list = Array.isArray(data) ? data : Array.isArray(data?.records) ? data.records : [data];
    const staff = opts?.staff || window.__spotAuditStaff || [];
    const ok = [];
    const errors = [];
    list.forEach((raw, i) => {
      try {
        const r = normalize(raw, staff);
        ok.push({
          id: r.id, checkedAt: r.checkedAt, caseNo: r.caseNo, address: r.address, caseType: r.caseType, caseDate: r.caseDate,
          reviewer: r.reviewer, checker: r.checker, leader: r.leader, source: r.source, spotKey: r.spotKey,
          test: raw.test === true,
          items: r.items.map((x) => ({ ...x, result: toDbResult(x.result) })),
          notify: r.notify ? { draft: r.notify.draft } : undefined
        });
      } catch (e) {
        errors.push(`第 ${i + 1} 筆：${e.message || e}`);
      }
    });
    let saved = 0;
    if (ok.length) {
      const res = await rpc('admin_points_spot_log_ingest', { p_token: token(), p_bot_key: null, p_records: ok });
      if (res?.error && !res.saved) throw new Error(res.error);
      saved = res?.saved || 0;
      (res?.errors || []).forEach((x) => errors.push(`資料庫：${x}`));
      await loadDb(true);
    }
    return { ok: errors.length === 0, saved, errors };
  }

  function allRecords() {
    const list = [...loadLocal(), ...(st.demo || [])];
    return list
      .filter((r) => !st.leader || r.leader === st.leader)
      .sort((a, b) => String(b.checkedAt || b.caseDate).localeCompare(String(a.checkedAt || a.caseDate)));
  }

  const badge = (o) => `<span class="sal-badge sal-badge--${o}">${o === 'pass' ? '✅ 通過' : o === 'fail' ? '❌ 不通過' : '⏳ 待確認'}</span>`;

  function detailHtml(r) {
    const rows = r.items
      .map(
        (x) => `<tr class="sal-item sal-item--${x.result}">
          <td class="sal-no">${esc(x.no)}</td>
          <td class="sal-wrap">${esc(x.content)}</td>
          <td>${badge(x.result)}</td>
          <td class="sal-wrap">${esc(x.reason) || '<span class="sal-dim">—</span>'}</td>
          <td class="sal-wrap">${esc(x.rule) || '<span class="sal-dim">—</span>'}</td>
        </tr>`
      )
      .join('');
    const n = r.notify;
    const notify = n
      ? `<div class="sal-notify">
          <div class="sal-notify-head">📣 不通過通知草稿 <span class="sal-tag ${n.status === 'sent' ? 'is-sent' : 'is-todo'}">${n.status === 'sent' ? '已標示通知' : '待通知'}</span>
            <span class="sal-test">只產草稿，不會發 LINE</span></div>
          <div class="sal-targets">待通知對象：${n.targets.map((t) => `<span class="sal-target"><small>${esc(t.role)}</small>${esc(t.name)}</span>`).join('')}</div>
          <pre class="sal-draft">${esc(n.draft)}</pre>
          <div class="sal-actions">
            <button type="button" class="apt-btn" data-sal-copy="${esc(r.id)}">複製通知草稿</button>
            ${r.demo ? '' : `<button type="button" class="apt-btn-lite" data-sal-sent="${esc(r.id)}">${n.status === 'sent' ? '改回待通知' : '標示為已通知'}</button>`}
          </div>
        </div>`
      : '';
    return `<div class="sal-detail">
        <div class="sal-meta">
          <span><small>抽查時間</small>${esc(fmtTime(r.checkedAt)) || '（舊紀錄未記時間）'}</span>
          <span><small>案號</small>${esc(r.caseNo) || '—'}</span>
          <span><small>地址</small>${esc(r.address) || '—'}</span>
          <span><small>案件類別</small>${esc(r.caseType)}</span>
          <span><small>案件日期</small>${esc(r.caseDate) || '—'}</span>
          <span><small>審件人</small>${esc(r.reviewer)}</span>
          <span><small>抽查人</small>${esc(r.checker) || '—'}</span>
          <span><small>小組長</small>${esc(r.leader) || '—'}</span>
          <span><small>整體</small>${badge(r.overall)}</span>
        </div>
        <div class="apt-table-wrap"><table class="apt-table sal-items">
          <thead><tr><th>編號</th><th>檢查點內容</th><th>結果</th><th>原因</th><th>規則來源</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        ${notify}
      </div>`;
  }

  function importHtml() {
    if (!st.importOpen) return '';
    return `<div class="sal-import">
        <p class="sal-hint">貼上抽查小幫手產生的 JSON（一筆、陣列或 {"records":[…]}），或選擇 .json 檔。格式見 docs/spot-audit-log-api.md。<b>會寫進資料庫（自動化抽查紀錄表，與小組長抽查、良率分開）。測試資料請加 "test": true，之後可整批刪除。</b></p>
        <textarea id="sal-import-text" rows="7" placeholder='{"caseNo":"B115-01234","caseType":"物審","reviewer":"王小明","items":[{"no":"1","content":"權狀與謄本地址一致","result":"通過"}]}'></textarea>
        <div class="sal-actions">
          <button type="button" class="apt-btn" data-sal-import-go>匯入</button>
          <label class="apt-btn-lite sal-file">選擇 JSON 檔<input type="file" accept=".json,application/json" id="sal-import-file" hidden /></label>
          <button type="button" class="apt-btn-lite" data-sal-import-toggle>收起</button>
        </div>
      </div>`;
  }

  /** ctx: { me, staff } —— 自動化抽查整頁 */
  function page(ctx, rerender) {
    st.rerender = rerender;
    window.__spotAuditStaff = ctx.staff || [];
    loadDb();
    loadDemo();
    const pool = [...loadLocal(), ...(st.demo || [])];
    const leaders = [...new Set(pool.map((r) => r.leader).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    if (st.leader && !leaders.includes(st.leader)) st.leader = '';
    const leaderSel = `<label class="sal-leader">小組長 <select data-sal-leader>${['', ...leaders]
      .map((l) => `<option value="${esc(l)}"${l === st.leader ? ' selected' : ''}>${l ? esc(l) : '全部'}</option>`)
      .join('')}</select></label>`;
    const all = allRecords();
    const list = st.filter === 'all' ? all : st.filter === 'todo' ? all.filter((r) => r.notify?.status === 'todo') : all.filter((r) => r.overall === st.filter);
    const cnt = (f) => all.filter(f).length;
    const tabs = [
      ['all', `全部 ${all.length}`],
      ['fail', `不通過 ${cnt((r) => r.overall === 'fail')}`],
      ['pending', `待確認 ${cnt((r) => r.overall === 'pending')}`],
      ['todo', `待通知 ${cnt((r) => r.notify?.status === 'todo')}`]
    ]
      .map(([k, t]) => `<button type="button" class="apt-sub-tab${st.filter === k ? ' is-active' : ''}" data-sal-filter="${k}">${t}</button>`)
      .join('');
    const rows = list
      .map((r) => {
        const passN = r.items.filter((x) => x.result === 'pass').length;
        const open = st.open === r.id;
        return `<tr class="sal-row${open ? ' is-open' : ''}" data-sal-open="${esc(r.id)}" tabindex="0">
            <td>${esc(fmtTime(r.checkedAt)) || `<span class="sal-dim">${esc(r.caseDate)}</span>`}</td>
            <td><b>${esc(r.caseNo) || '—'}</b></td>
            <td class="sal-addr">${esc(r.address) || '<span class="sal-dim">—</span>'}</td>
            <td><span class="apt-spot-node">${esc(r.caseType)}</span></td>
            <td>${esc(r.reviewer)}</td>
            <td>${esc(r.checker) || '—'}</td>
            <td class="num">${passN}／${r.items.length}</td>
            <td>${badge(r.overall)}</td>
            <td>${r.notify ? `<span class="sal-tag ${r.notify.status === 'sent' ? 'is-sent' : 'is-todo'}">${r.notify.status === 'sent' ? '已通知' : '待通知'}</span>` : '<span class="sal-dim">—</span>'}</td>
            <td><span class="sal-src${r.demo || r.test ? ' is-demo' : ''}">${r.demo ? '示範資料' : r.test ? `測試（可刪）· ${esc(r.source)}` : esc(r.source)}</span></td>
          </tr>${open ? `<tr class="sal-detail-row"><td colspan="10">${detailHtml(r)}</td></tr>` : ''}`;
      })
      .join('');
    return `<section class="sal" id="sal-root">
        <h4 class="apt-sec-title">自動化抽查<small>抽查小幫手每抽一件就留一筆：抽查時間、案件、每個檢查點與整體結果；與「小組長抽查」分開，不影響內部審件良率與點數</small></h4>
        ${TEST_SITE ? '<p class="sal-banner">🧪 測試版：紀錄讀寫資料庫的自動化抽查紀錄表（與小組長抽查、內部審件良率分開）；不發 LINE，只產通知草稿。「示範資料」是假資料，只在畫面上顯示、不寫入資料庫。</p>' : ''}
        ${st.dbLoading ? '<p class="apt-sub-note">讀取抽查紀錄中…</p>' : ''}
        ${st.dbError ? `<p class="sal-msg is-err">抽查紀錄讀取失敗：${esc(st.dbError)}</p>` : ''}
        ${st.msg ? `<p class="sal-msg is-${st.msgTone}">${esc(st.msg)}</p>` : ''}
        <div class="sal-bar"><div class="sal-bar-l"><div class="apt-sub-tabs">${tabs}</div>${leaderSel}</div>
          <div class="sal-bar-l">${TEST_SITE ? `<label class="sal-leader"><input type="checkbox" data-sal-demo${st.showDemo ? ' checked' : ''} /> 顯示示範資料</label>` : ''}<button type="button" class="apt-btn-lite" data-sal-reload>重新讀取</button><button type="button" class="apt-btn" data-sal-import-toggle>匯入 JSON（抽查小幫手）</button></div></div>
        ${importHtml()}
        <div class="apt-table-wrap"><table class="apt-table sal-table">
          <thead><tr><th>抽查時間</th><th>案號</th><th>地址</th><th>案件類別</th><th>審件人</th><th>抽查人</th><th class="num">檢查點通過</th><th>整體</th><th>通知</th><th>來源</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="10" class="apt-empty">還沒有抽查紀錄</td></tr>'}</tbody>
        </table></div>
        <p class="apt-sub-note">點任一列看檢查點明細；不通過會列出待通知對象（該組小組長、審件人本人）與通知草稿。</p>
      </section>`;
  }

  function find(id) {
    return [...loadLocal(), ...(st.demo || [])].find((r) => r.id === id) || null;
  }
  function flash(msg, tone) {
    st.msg = msg;
    st.msgTone = tone || 'ok';
    st.rerender?.();
  }

  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t.closest?.('#sal-root')) return;
    const f = t.closest('[data-sal-filter]');
    if (f) return (st.filter = f.dataset.salFilter), st.rerender?.();
    if (t.closest('[data-sal-import-toggle]')) return (st.importOpen = !st.importOpen), st.rerender?.();
    if (t.closest('[data-sal-reload]')) return loadDb(true);
    if (t.closest('[data-sal-import-go]')) {
      const text = document.getElementById('sal-import-text')?.value || '';
      runImport(text);
      return;
    }
    const copy = t.closest('[data-sal-copy]');
    if (copy) {
      const r = find(copy.dataset.salCopy);
      if (r?.notify) navigator.clipboard?.writeText(r.notify.draft).then(() => flash('通知草稿已複製。', 'ok'), () => flash('複製失敗，請手動選取。', 'warn'));
      return;
    }
    const sent = t.closest('[data-sal-sent]');
    if (sent) {
      const r = loadLocal().find((x) => x.id === sent.dataset.salSent);
      if (r?.notify) {
        const want = r.notify.status !== 'sent';
        sent.disabled = true;
        rpc('admin_points_spot_log_mark', { p_token: token(), p_ext_id: r.id, p_sent: want })
          .then((res) => {
            if (!res?.ok) throw new Error(res?.error || '沒有權限或找不到這筆');
            r.notify.status = want ? 'sent' : 'todo';
            flash(want ? '已標示為已通知（系統沒有發出任何訊息）。' : '已改回待通知。', 'ok');
          })
          .catch((e) => flash(`標示失敗：${e.message || e}`, 'err'));
      }
      return;
    }
    const row = t.closest('[data-sal-open]');
    if (row && !t.closest('a,button,input,textarea,label')) {
      st.open = st.open === row.dataset.salOpen ? '' : row.dataset.salOpen;
      st.rerender?.();
    }
  });
  async function runImport(text) {
    try {
      flash('寫入中…', 'ok');
      const res = await ingest(text);
      flash(res.errors.length ? `寫入 ${res.saved} 筆，有 ${res.errors.length} 筆沒寫入：${res.errors.join('；')}` : `已寫入 ${res.saved} 筆抽查紀錄。`, res.errors.length ? 'warn' : 'ok');
      if (!res.errors.length) st.importOpen = false;
      st.rerender?.();
    } catch (err) {
      flash(`沒有寫入：${err.message || err}`, 'err');
    }
  }

  document.addEventListener('change', (e) => {
    if (e.target?.matches?.('[data-sal-demo]')) {
      st.showDemo = e.target.checked;
      if (!st.showDemo) st.demo = null;
      st.rerender?.();
      return;
    }
    if (e.target?.matches?.('[data-sal-leader]')) {
      st.leader = e.target.value;
      st.rerender?.();
      return;
    }
    if (e.target?.id !== 'sal-import-file') return;
    const file = e.target.files?.[0];
    if (!file) return;
    file.text().then(runImport);
  });

  window.SpotAuditLog = { TEST_SITE, CASE_TYPES, page, ingest, normalize, reload: () => loadDb(true), showDemo: (on) => ((st.showDemo = !!on), on || (st.demo = null), st.rerender?.()), open: (id) => ((st.open = id), st.rerender?.()), setFilter: (f) => ((st.filter = f), st.rerender?.()) };
})();
