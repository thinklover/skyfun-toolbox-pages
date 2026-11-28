/**
 * 業務專區：自動建檔收件（測試版）
 * - 草稿只存在本機瀏覽器（IndexedDB），不上雲端
 * - 送出時才建立案件、用一次性簽名網址把檔案傳到私有 bucket
 * - 讀檔一律用 10 分鐘簽名網址
 */
(function () {
  'use strict';
  const R = window.AutoFilingRules;
  const FN = 'filing-api-preview';
  const AI_FN = 'https://filing-ai-preview.dahwork123.workers.dev'; // 部署後若網址不同會在下面覆寫
  const AI_URL = (window.SKYFUN_FILING_AI_URL || AI_FN).replace(/\/$/, '');
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayTpe = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

  const st = {
    inited: false, tab: 'new', me: null,
    data: {}, files: {},            // files: { slot: [{ name, type, size, blob, url }] }
    edit: null,                     // 補件：{ id, case_no, counts }
    cases: [], scope: 'mine', filter: '', detail: null, usage: null,
    busy: false, msg: '', msgKind: '', missing: [],
    loose: [],              // 一次上傳後尚未入欄（含未分類）
    aiFlags: {},            // { fieldName: true } AI 帶入、尚未確認
    aiAllConfirmed: false,
    aiBusy: false, aiDone: 0, aiTotal: 0,
    heaterManual: false     // 熱水器類型／位置 AI 看不出來，要人工確認
  };

  function apiBase() {
    const c = window.SKYFUN_SUPABASE || {};
    const url = String(c.url || c.supabaseUrl || '').replace(/\/$/, '');
    return url ? `${url}/functions/v1/${FN}` : '';
  }
  function token() { return window.skyfunAuth?.getToken?.() || ''; }
  async function api(method, path, body) {
    const base = apiBase();
    if (!base) throw new Error('找不到工具箱設定');
    const c = window.SKYFUN_SUPABASE || {};
    const key = c.anonKey || c.key || '';
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Skyfun-Session': token(), ...(key ? { apikey: key, Authorization: `Bearer ${key}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 422) throw new Error(j.error || `連線失敗（HTTP ${res.status}）`);
    return j;
  }

  // ---------- 本機草稿（IndexedDB） ----------
  const DB_NAME = 'skyfun-auto-filing';
  function idb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('drafts');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  }
  const draftKey = () => 'draft:' + (window.skyfunAuth?.getUser?.()?.name || 'anon');
  let saveTimer = null;
  function saveDraftSoon() {
    if (st.edit) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft, 600);
  }
  async function saveDraft() {
    try {
      const db = await idb();
      const files = {};
      for (const [slot, list] of Object.entries(st.files)) files[slot] = list.map((f) => ({ name: f.name, type: f.type, size: f.size, blob: f.blob, sourceFolder: f.sourceFolder || '', byFolder: !!f.byFolder, by: f.by || '', sysCol: f.sysCol || 0, manual: f.manual || null, bothSides: !!f.bothSides, note: f.note || '', fileSig: f.fileSig || R.fileSig(f.blob || f) }));
      await new Promise((ok, no) => { const tx = db.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put({ data: st.data, files, at: Date.now() }, draftKey()); tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
      const el = $('#af-draft-state'); if (el) el.textContent = '草稿已存在這台裝置 ' + new Date().toLocaleTimeString('zh-TW', { hour12: false });
    } catch { /* 無痕模式等情況存不了就算了 */ }
  }
  async function loadDraft() {
    try {
      const db = await idb();
      const d = await new Promise((ok) => { const r = db.transaction('drafts').objectStore('drafts').get(draftKey()); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
      if (!d) return false;
      st.data = d.data || {};
      st.files = {};
      for (const [slot, list] of Object.entries(d.files || {})) st.files[slot] = list.map((f) => ({ ...f, fileSig: f.fileSig || R.fileSig(f.blob || f), url: URL.createObjectURL(f.blob) }));
      return true;
    } catch { return false; }
  }
  async function clearDraft() {
    try { const db = await idb(); db.transaction('drafts', 'readwrite').objectStore('drafts').delete(draftKey()); } catch { /* ignore */ }
  }
  function resetForm() {
    for (const list of Object.values(st.files)) for (const f of list) if (f.url) URL.revokeObjectURL(f.url);
    st.data = { sales_name: myName(), signer_name: myName(), manager_name: myName() };
    st.files = {}; st.edit = null; st.missing = []; st.msg = '';
    for (const x of (st.loose || [])) if (x.url) URL.revokeObjectURL(x.url);
    st.heaterManual = false; st.loose = []; st.aiFlags = {}; st.aiAllConfirmed = false; st.aiBusy = false; st.aiDone = 0; st.aiTotal = 0;
  }
  const myName = () => String(window.skyfunAuth?.getUser?.()?.name || '').trim();

  // ---------- 檢查 ----------
  function fileCounts() {
    const c = { ...(st.edit?.counts || {}) };
    for (const [slot, list] of Object.entries(st.files)) c[slot] = (c[slot] || 0) + list.length;
    return c;
  }
  function currentMissing() { return R.validate(st.data, fileCounts(), todayTpe()); }

  // ---------- 畫面 ----------
  function fieldHtml(f, val, name) {
    if (typeof f.when === 'function' && !f.when(st.data)) return '';
    const req = typeof f.req === 'function' ? f.req(st.data) : f.req;
    const lockEnd = name === 'lease_end' && st.data.entrust_type === '包租';
    const aiOn = !!st.aiFlags[name];
    const manualOn = st.heaterManual && (name === 'heater_type' || name === 'heater_location') && !(val != null && String(val).trim());
    const lab = `<span class="af-lab">${esc(f.label)}${req ? ' <em>*</em>' : ''}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}${aiOn ? '<span class="af-ai-badge">AI 帶入，請確認</span>' : ''}${manualOn ? '<span class="af-manual">請人工確認</span>' : ''}</span>`;
    const cls = `af-field${f.full ? ' af-field--full' : ''}${aiOn ? ' is-ai' : ''}`;
    const v = val == null ? '' : val;
    if (f.type === 'select') {
      return `<label class="${cls}" data-key="${esc(name)}">${lab}<select name="${esc(name)}"><option value="">請選擇</option>${f.options.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
    }
    if (f.type === 'check') return `<label class="af-field af-field--check" data-key="${esc(name)}"><input type="checkbox" name="${esc(name)}"${v ? ' checked' : ''}> ${esc(f.label)}</label>`;
    const type = f.type === 'date' ? 'date' : 'text';
    const mode = f.type === 'phone' ? ' inputmode="tel" maxlength="12" placeholder="09xxxxxxxx"' : (f.type === 'money' || f.type === 'int') ? ' inputmode="numeric"' : f.type === 'idno' ? ' maxlength="10" autocapitalize="characters"' : '';
    return `<label class="${cls}" data-key="${esc(name)}">${lab}<input type="${type}" name="${esc(name)}" value="${esc(v)}"${mode}${lockEnd ? ' readonly' : ''}></label>`;
  }
  const BY_LABEL = { seq: '依拍攝順序歸組', content: '依 PDF 內文判斷', name: '依檔名判斷（地址）' };
  function tagsHtml(x) {
    const out = [];
    if (x.byFolder || x.by === 'folder') out.push('<span class="af-folder-badge">依資料夾分類</span>');
    else if (BY_LABEL[x.by]) out.push(`<span class="af-seq-badge">${BY_LABEL[x.by]}</span>`);
    if (x.sysCol && R.SYS_COLS[x.sysCol]) out.push(`<span class="af-sys-badge">星鴻 ${x.sysCol} ${esc(R.SYS_COLS[x.sysCol])}</span>`);
    if (x.bothSides || (x.note && /正反面在同一張/.test(x.note))) out.push('<span class="af-folder-badge">正反面在同一張，請確認</span>');
    else if (x.note && /請人工確認/.test(x.note)) out.push(`<span class="af-manual">${esc(x.note)}</span>`);
    if (x.manual && x.manual.length && (!st.data.heater_type || !st.data.heater_location) && x.manual.some((k) => k === 'heater_type' || k === 'heater_location')) out.push('<span class="af-manual">熱水器瓦斯／電、室內／室外：請人工確認</span>');
    return out.join('');
  }
  function slotHtml(f) {
    const list = st.files[f.slot] || [];
    const prior = st.edit?.counts?.[f.slot] || 0;
    const thumbs = list.map((x, i) => {
      const img = x.type.startsWith('image/') && x.type !== 'image/heic' ? `<img src="${x.url}" alt="">` : `<b>${esc((x.name.split('.').pop() || '').toUpperCase())}</b>`;
      const src = x.sourceFolder ? `<small class="af-src" title="${esc(x.sourceFolder)}">資料夾：${esc(x.sourceFolder)}</small>` : '';
      const canPrev = !!(x.url && ((x.type.startsWith('image/') && x.type !== 'image/heic') || x.type === 'application/pdf'));
      const prevAttrs = canPrev ? ` data-preview-url="${esc(x.url)}" data-preview-name="${esc(x.name)}" data-preview-type="${esc(x.type)}"` : '';
      return `<span class="af-thumb-wrap"><span class="af-thumb"${prevAttrs} role="${canPrev ? 'button' : 'img'}" tabindex="${canPrev ? '0' : '-1'}" aria-label="${canPrev ? '預覽 ' + esc(x.name) : esc(x.name)}">${img}<button type="button" class="af-x" data-del-slot="${esc(f.slot)}" data-del-i="${i}" aria-label="移除">×</button></span>${src}${tagsHtml(x)}</span>`;
    }).join('');
    const done = list.length + prior > 0;
    const aiSlot = !!st.aiFlags['file:' + f.slot];
    return `<div class="af-slot${done ? ' is-done' : ''}${aiSlot ? ' is-ai' : ''}" data-key="file:${esc(f.slot)}" data-drop-slot="${esc(f.slot)}">
      <div class="af-slot-head"><span>${esc(f.label)}${f.req ? ' <em>*</em>' : ''}${aiSlot ? '<span class="af-ai-badge">AI 帶入，請確認</span>' : ''}</span>${prior ? `<small>已上傳 ${prior} 個</small>` : ''}</div>
      <div class="af-thumbs">${thumbs}<label class="af-add"><input type="file" data-slot="${esc(f.slot)}" accept="image/*,application/pdf"${f.multi ? ' multiple' : ''}>＋${list.length && !f.multi ? '換一張' : '上傳'}</label></div>
    </div>`;
  }
  function sectionHtml(s, missingBySection) {
    const d = st.data;
    let h = `<section class="af-sec" id="af-sec-${s.id}"><h3 class="af-sec-t">${esc(s.title)}${missingBySection[s.id] ? `<span class="af-miss-pill">缺 ${missingBySection[s.id]} 項</span>` : '<span class="af-ok-pill">✓</span>'}</h3>`;
    if (s.note) h += `<p class="af-note">${esc(s.note)}</p>`;
    h += `<div class="af-grid">${s.fields.map((f) => fieldHtml(f, d[f.key], f.key)).join('')}</div>`;
    for (const g of s.groups || []) {
      if (!g.when(d)) continue;
      const rows = Array.isArray(d[g.key]) && d[g.key].length ? d[g.key] : [{}];
      if (!Array.isArray(d[g.key]) || !d[g.key].length) d[g.key] = rows;
      h += `<div class="af-group"><div class="af-group-t">${esc(g.label)}</div>`;
      rows.forEach((r, i) => {
        h += `<div class="af-group-row"><div class="af-group-n">${esc(g.label)} ${i + 1}${rows.length > 1 ? ` <button type="button" class="af-link" data-row-del="${g.key}" data-i="${i}">刪除</button>` : ''}</div>
          <div class="af-grid">${g.fields.map((f) => fieldHtml(f, r[f.key], `${g.key}.${i}.${f.key}`)).join('')}</div>
          <div class="af-slots">${g.files.map((f) => slotHtml({ ...f, slot: `${g.key}.${i}.${f.slot}`, label: f.label })).join('')}</div></div>`;
      });
      if (!g.max || rows.length < g.max) h += `<button type="button" class="af-btn af-btn--ghost" data-row-add="${g.key}">＋再加一位${esc(g.label)}</button>`;
      h += '</div>';
    }
    const files = [...(s.files || []), ...(s.dynamicFiles ? s.dynamicFiles(d) : [])];
    if (files.length) h += `<div class="af-slots">${files.map(slotHtml).join('')}</div>`;
    return h + '</section>';
  }

  function slotOptions() {
    const seen = new Set();
    const out = [{ slot: '', label: '未分類（請改選）' }];
    for (const f of R.fileSlots(st.data)) {
      if (seen.has(f.slot)) continue;
      seen.add(f.slot);
      out.push({ slot: f.slot, label: f.label + (f.req ? ' *' : '') });
    }
    return out;
  }
  function aiPending() {
    return Object.keys(st.aiFlags).length > 0 && !st.aiAllConfirmed;
  }
  function markAi(key, on) {
    if (on) st.aiFlags[key] = true;
    else delete st.aiFlags[key];
    if (!Object.keys(st.aiFlags).length) st.aiAllConfirmed = false;
  }
  function fieldLabel(key) {
    for (const s of R.SECTIONS) {
      for (const f of s.fields) if (f.key === key) return f.label;
    }
    return key;
  }
  function applyAiFields(fields) {
    if (!fields) return;
    const d = st.data;
    const setIfEmpty = (key, val) => {
      if (val == null || String(val).trim() === '') return;
      const cur = d[key];
      if (cur != null && String(cur).trim() !== '') return;
      d[key] = String(val).trim();
      markAi(key, true);
    };
    if (fields.name && !d.landlord_name) {
      /* 姓名／身分證字號沒有獨立必填欄，顯示在照片卡上供核對 */
    }
    const addr = fields.address || [fields.address_city, fields.address_district, fields.address_detail].filter(Boolean).join('');
    setIfEmpty('address', addr);
    if (!d.mail_same) {
      setIfEmpty('mail_city', fields.address_city);
      setIfEmpty('mail_district', fields.address_district);
      setIfEmpty('mail_detail', fields.address_detail || fields.address);
    }
    setIfEmpty('deed_date', fields.deed_date);
    setIfEmpty('heater_type', fields.heater_type);
    setIfEmpty('heater_location', fields.heater_location);
  }
  function pickPreferred(preferred) {
    const available = new Set(R.fileSlots(st.data).map((f) => f.slot));
    for (const slot of preferred || []) {
      if (!available.has(slot)) continue;
      const def = defOf(slot);
      if (canPut(slot, !!def.multi)) return slot;
    }
    return '';
  }
  function slotFromFolder(info) {
    return info && info.byFolder ? pickPreferred(info.preferredSlots) : '';
  }
  function pickSlot(docType, role, features) {
    if (!docType || docType === 'unknown') return '';
    const idp = R.resolveIdPlacement({ role, docType, features });
    if (idp) return pickPreferred(idp.slots);
    if (R.DOC_TO_SLOT[docType]) return pickPreferred([R.DOC_TO_SLOT[docType]]);
    const slots = new Set(R.fileSlots(st.data).map((f) => f.slot));
    if (role && (docType === 'passbook' || /(?:^|_)passbook$/.test(String(docType)))) {
      const found = pickPreferred(R.preferredSlotsFor({ role, doc: 'passbook' }));
      if (found) return found;
    }
    if (slots.has(docType)) return docType;
    if (docType === 'photo_bath') {
      const baths = [...slots].filter((x) => /^photo_bath_\d+$/.test(x)).sort();
      for (const s of baths) {
        const cap = 8;
        if ((st.files[s] || []).length < cap) return s;
      }
      return baths[0] || '';
    }
    return '';
  }
  function canPut(slot, multi) {
    if (!slot) return false;
    const prior = st.edit?.counts?.[slot] || 0;
    const have = (st.files[slot] && st.files[slot].length) || 0;
    if (multi) return prior + have < R.maxFilesForSlot(slot);
    return prior === 0 && have === 0;
  }
  function defOf(slot) {
    return R.fileSlots(st.data).find((f) => f.slot === slot) || {};
  }
  function sigOf(x) {
    if (!x) return '';
    return x.fileSig || R.fileSig(x.blob || x.file || x);
  }
  function alreadyInSlot(slot, sig) {
    if (!slot || !sig) return false;
    return (st.files[slot] || []).some((x) => sigOf(x) === sig);
  }
  function slotsHolding(sig) {
    if (!sig) return [];
    const out = [];
    for (const [slot, list] of Object.entries(st.files || {})) {
      if ((list || []).some((x) => sigOf(x) === sig)) out.push(slot);
    }
    return out;
  }
  function looseHtml() {
    if (!st.loose.length && !st.aiBusy) return '';
    const opts = slotOptions();
    const cards = st.loose.map((x, i) => {
      const fields = x.fields || {};
      const bits = [];
      if (fields.name) bits.push('姓名 ' + esc(fields.name));
      if (fields.id_no) bits.push('身分證 ' + esc(fields.id_no));
      if (fields.address) bits.push('地址 ' + esc(fields.address));
      if (fields.deed_date) bits.push('謄本日期 ' + esc(fields.deed_date));
      if (fields.heater_type) bits.push('熱水器 ' + esc(fields.heater_type) + (fields.heater_location ? '／' + esc(fields.heater_location) : ''));
      const src = x.sourceFolder ? `<div class="af-src" title="${esc(x.sourceFolder)}">資料夾：${esc(x.sourceFolder)}</div>` : '';
      return `<div class="af-ai-card" draggable="true" data-loose-i="${i}">
        ${x.type.startsWith('image/') && x.type !== 'image/heic' && x.url ? `<img src="${x.url}" alt="" class="af-loose-preview" data-preview-url="${esc(x.url)}" data-preview-name="${esc(x.name)}" data-preview-type="${esc(x.type)}" role="button" tabindex="0" aria-label="預覽 ${esc(x.name)}">` : (x.type === 'application/pdf' && x.url ? `<b class="af-loose-preview" data-preview-url="${esc(x.url)}" data-preview-name="${esc(x.name)}" data-preview-type="${esc(x.type)}" role="button" tabindex="0" aria-label="預覽 ${esc(x.name)}">PDF</b>` : '<b>檔案</b>')}
        <div class="af-ai-name">${esc(x.name)}</div>
        ${tagsHtml(x)}
        ${src}
        ${x.note ? `<div class="af-ai-fields">${esc(x.note)}</div>` : ''}
        <select data-loose-assign="${i}">${opts.map((o) => `<option value="${esc(o.slot)}"${o.slot === (x.suggest || '') ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>
        ${bits.length ? `<div class="af-ai-fields">${bits.join('<br>')}</div>` : (x.suggest ? '' : '<div class="af-ai-fields">無法判斷，請改選欄位</div>')}
        <button type="button" class="af-link" data-loose-del="${i}">不使用這張</button>
      </div>`;
    }).join('');
    return `<div class="af-ai-board">${cards}</div>`;
  }
  function canPickFolder() {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    if (/iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return false;
    const el = document.createElement('input');
    el.type = 'file';
    return 'webkitdirectory' in el || 'directory' in el;
  }
  function bulkHtml() {
    const n = st.aiTotal, d = st.aiDone;
    const pct = n ? Math.round(100 * d / n) : 0;
    const status = st.aiBusy
      ? `正在處理 ${d}/${n}…（資料夾名稱會優先分類；AI 辨識時不會把照片送到 Cloudflare 以外）`
      : (n ? `已處理 ${d}/${n} 個檔。分類錯請改選或拖到下方欄位。` : '');
    const folderBtn = canPickFolder()
      ? `<label class="af-bulk-add af-bulk-add--folder"><input type="file" data-bulk="folder" webkitdirectory directory multiple ${st.aiBusy ? 'disabled' : ''}>📁 選取資料夾</label>`
      : `<p class="af-ios-hint">此裝置不支援選取資料夾，請用「選取照片」，或改用電腦上傳整個資料夾。</p>`;
    return `<section class="af-bulk" id="af-bulk">
      <h3>一次上傳所有照片</h3>
      <p class="af-bulk-help">可直接選整個資料夾，資料夾名稱會優先用來分類（例如「房東／身分證」「樓梯間」），並標示「依資料夾分類」。也可一次選多張照片，或把資料夾拖到這裡。身分證、存摺、謄本等文件類，資料夾名稱寫得明確就直接採用；現況照片（安檢照）資料夾名稱只當參考，以照片內容為準，並對應星鴻安檢表 9 欄（門牌及大門、衛浴、出入口及樓梯間、滅火器、偵煙器、熱水器、室內設備）。其他室內照一律放「室內設備」；PDF 檔名是地址或內文有「建物標示部」「建號」的，判成建物謄本。系統會嘗試從證件讀出姓名、身分證字號、地址。標示「AI 帶入，請確認」的項目，送出前必須確認。原本的逐欄上傳仍可使用。無法判斷的會放在下面「未分類」。</p>
      <div class="af-bulk-actions">
        <label class="af-bulk-add"><input type="file" data-bulk="photos" accept="image/*,application/pdf" multiple ${st.aiBusy ? 'disabled' : ''}>＋ 選取照片</label>
        ${folderBtn}
      </div>
      <div class="af-bulk-status">${esc(status)}</div>
      ${st.aiBusy && n ? `<div class="af-bulk-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>` : ''}
      ${looseHtml()}
    </section>`;
  }
  async function shrinkForAi(file) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(bmp.width * scale));
      cv.height = Math.max(1, Math.round(bmp.height * scale));
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.72));
      return blob || file;
    } catch { return file; }
  }
  async function classifyOne(file) {
    const tok = token();
    if (!tok) throw new Error('請先登入工具箱');
    const slim = await shrinkForAi(file);
    const fd = new FormData();
    fd.append('image', slim, (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg');
    fd.append('slots', JSON.stringify(R.fileSlots(st.data).map((f) => f.slot)));
    const res = await fetch(AI_URL + '/classify', {
      method: 'POST',
      headers: { 'X-Skyfun-Session': tok },
      body: fd
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `辨識失敗（HTTP ${res.status}）`);
    return j;
  }
  async function placeFile(file, slot, fields, fromAi, meta) {
    const def = defOf(slot);
    const sig = (meta && meta.fileSig) || sigOf(file);
    const bothSides = !!(meta && meta.bothSides) || !!(file && file.bothSides);
    if (slot && sig && alreadyInSlot(slot, sig)) return true; // 同一欄已有這張，略過
    // 已在其他欄：一般不要再放；正反面同一張可以進不同欄
    if (slot && sig && !bothSides && slotsHolding(sig).length) return true;
    if (slot && canPut(slot, !!def.multi)) {
      const payload = Object.assign(file, {
        sourceFolder: (meta && meta.sourceFolder) || file.sourceFolder || '',
        byFolder: !!(meta && meta.byFolder) || !!file.byFolder,
        by: (meta && meta.by) || file.by || '',
        sysCol: (meta && meta.sysCol) || file.sysCol || 0,
        manual: (meta && meta.manual) || file.manual || null,
        bothSides,
        note: (meta && meta.note) || file.note || '',
        fileSig: sig
      });
      await addFiles(slot, [payload], !!def.multi);
      if (fromAi) markAi('file:' + slot, true);
      applyAiFields(fields);
      return true;
    }
    return false;
  }
  function pushLoose(file, extra) {
    const type = file.type || R.mimeOf(file) || 'application/octet-stream';
    st.loose.push(Object.assign({
      name: file.name, type, size: file.size, blob: file,
      url: URL.createObjectURL(file),
      suggest: '', fields: {}, confidence: 0,
      sourceFolder: '', byFolder: false
    }, extra || {}));
  }
  function normalizeIncoming(fileList) {
    const raw = [];
    for (const item of fileList || []) {
      const file = item && (item.file || item.blob || item);
      if (!file) continue;
      const relativePath = item.relativePath || file.webkitRelativePath || file.name || '';
      if (R.skipUploadPath(relativePath) || R.skipUploadPath(file.name)) continue;
      if (!R.isAllowedUploadFile(file)) continue;
      raw.push({ file, relativePath, fileSig: item.fileSig || R.fileSig(file) });
    }
    return R.dedupeByFileSig(raw);
  }
  function updateBulkStatus(extra) {
    const n = st.aiTotal, d = st.aiDone;
    const m = $('#af-root .af-bulk-status');
    if (m) m.textContent = `正在處理 ${d}/${n}…${extra ? '（' + extra + '）' : '（資料夾名稱會優先分類；AI 辨識時不會把照片送到 Cloudflare 以外）'}`;
    const bar = $('#af-root .af-bulk-bar > i');
    if (bar && n) bar.style.width = (100 * d / n) + '%';
  }
  async function mapPool(items, limit, fn) {
    const ret = new Array(items.length);
    let i = 0;
    const n = Math.min(limit, items.length);
    async function worker() {
      while (i < items.length) {
        const cur = i++;
        ret[cur] = await fn(items[cur], cur);
      }
    }
    await Promise.all(Array.from({ length: n }, worker));
    return ret;
  }
  const AI_CONCURRENCY = 3;
  let placeLock = Promise.resolve();
  function withPlace(fn) {
    const run = placeLock.then(fn, fn);
    placeLock = run.then(() => {}, () => {});
    return run;
  }
  async function pdfDocType(file) {
    try {
      const lib = await loadPdfJs();
      const buf = await file.arrayBuffer();
      const pdf = await lib.getDocument({ data: buf }).promise;
      let text = '';
      for (let i = 1; i <= Math.min(2, pdf.numPages); i++) {
        const pg = await pdf.getPage(i);
        const tc = await pg.getTextContent();
        text += tc.items.map((x) => x.str || '').join('');
        if (text.length > 4000) break;
      }
      return R.pdfTextDocType(text);
    } catch { return ''; }
  }
  function loadPdfJs() {
    const asset = (n) => new URL('./js/vendor/' + n + '?v=3.11.174', document.baseURI).href;
    if (window.pdfjsLib) { window.pdfjsLib.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.js'); return Promise.resolve(window.pdfjsLib); }
    if (loadPdfJs.p) return loadPdfJs.p;
    loadPdfJs.p = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = asset('pdf.min.js');
      s.onload = () => { if (!window.pdfjsLib) { loadPdfJs.p = null; return no(new Error('pdf.js')); } window.pdfjsLib.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.js'); ok(window.pdfjsLib); };
      s.onerror = () => { loadPdfJs.p = null; no(new Error('pdf.js')); };
      document.head.appendChild(s);
    });
    return loadPdfJs.p;
  }
  const PDF_DOC_SLOT = { deed: 'deed', house_tax: 'house_tax', household: 'tenant_household' };
  function metaFor(info, extra) {
    return Object.assign({ sourceFolder: info.sourceFolder || '', byFolder: false, by: '', sysCol: 0, manual: null }, extra || {});
  }
  /** 一次上傳：資料夾（文件類明確寫出才採用）→ 內容判斷（AI／PDF 內文）→ 拍攝順序補遠照 → 放入欄位，剩下留在未分類 */
  async function runBulk(fileList) {
    if (st.aiBusy) return;
    const incomingAll = normalizeIncoming(fileList);
    let skippedDup = 0;
    const incoming = [];
    for (const item of incomingAll) {
      if (item.fileSig && slotsHolding(item.fileSig).length) { skippedDup += 1; continue; }
      incoming.push(item);
    }
    if (!incoming.length) {
      st.msg = skippedDup ? `這些檔已在欄位裡，已略過 ${skippedDup} 張重複照片` : '沒有可上傳的圖片或 PDF（會略過隱藏檔與系統檔）';
      st.msgKind = skippedDup ? 'ok' : 'err';
      render(); return;
    }
    st.aiBusy = true; st.aiAllConfirmed = false;
    st.aiTotal += incoming.length; render();
    let folderHits = 0, seqHits = 0, pdfHits = 0;
    const pend = [];
    const tick = () => {
      st.aiDone += 1;
      const bits = [];
      if (folderHits) bits.push(`${folderHits} 個依資料夾分類`);
      if (pdfHits) bits.push(`${pdfHits} 個 PDF 依內容判成文件`);
      updateBulkStatus(bits.join('，'));
    };
    // ---- 第一階段：資料夾（文件類）與 PDF，其餘排進 AI 佇列 ----
    for (const item of incoming) {
      const relPath = item.relativePath || item.file.name;
      const info = R.classifyFolderPath(relPath);
      const isPdf = R.mimeOf(item.file) === 'application/pdf' || /\.pdf$/i.test(item.file.name || '');
      let time = null;
      if (!isPdf && /jpe?g/i.test(item.file.type || item.file.name || '')) {
        try { time = R.exifTimeFromBuffer(await item.file.slice(0, 131072).arrayBuffer()); } catch { time = null; }
      }
      let file = item.file;
      try { file = await compress(item.file); } catch { file = item.file; }
      if (file && item.fileSig) file.fileSig = item.fileSig;
      if (file.size > R.MAX_FILE_BYTES) {
        st.msg = `「${file.name}」超過 4MB（照片會自動壓縮；PDF 請分頁或降解析度）`; st.msgKind = 'err';
        tick(); continue;
      }
      if (isPdf) {
        // 文件類型以內容為準：內文 > 資料夾明確寫出 > 檔名是地址
        let docType = await pdfDocType(file);
        let how = docType ? 'content' : '';
        let slot = docType ? pickPreferred([PDF_DOC_SLOT[docType]]) : '';
        if (!slot && info.byFolder) { slot = slotFromFolder(info); how = slot ? 'folder' : ''; }
        if (!slot && R.pdfNameLooksLikeDeed(item.file.name)) { slot = pickPreferred(['deed']); how = slot ? 'name' : ''; }
        if (slot) {
          const put = await placeFile(file, slot, null, how !== 'folder', metaFor(info, { by: how, byFolder: how === 'folder' }));
          if (put) { if (how === 'folder') folderHits += 1; else pdfHits += 1; tick(); continue; }
        }
        pushLoose(file, { sourceFolder: info.sourceFolder, byFolder: false, suggest: '' });
        tick(); continue;
      }
      if (info.byFolder) {
        const slot = slotFromFolder(info);
        const wantsFields = R.folderDocNeedsAiFields(info.doc) && !!token();
        if (slot && wantsFields) { pend.push({ file, info, time, name: relPath, mode: 'fields', slot }); continue; }
        if (slot) {
          const put = await placeFile(file, slot, null, false, metaFor(info, { by: 'folder', byFolder: true }));
          if (put) { folderHits += 1; tick(); continue; }
        }
      }
      if (!token()) {
        // 沒登入無法用 AI：有資料夾提示就用提示，否則放未分類
        const hint = pickPreferred(info.hintSlots || []);
        if (hint) {
          const put = await placeFile(file, hint, null, false, metaFor(info, { by: 'folder', byFolder: true, sysCol: R.sysColOfSlot(hint) }));
          if (put) { folderHits += 1; tick(); continue; }
        }
        pushLoose(file, { sourceFolder: info.sourceFolder, byFolder: false });
        tick(); continue;
      }
      pend.push({ file, info, time, name: relPath, mode: 'classify' });
    }
    // ---- 第二階段：AI 判斷內容（並行 3） ----
    await mapPool(pend, AI_CONCURRENCY, async (x) => {
      try { x.result = await classifyOne(x.file); }
      catch (err) { x.result = { ok: false, error: String(err.message || err) }; }
      st.aiDone += 1;
      updateBulkStatus('AI 判斷內容');
    });
    // ---- 第三階段：遠照特徵不明顯時，用拍攝時間／檔名順序跟同一設備的近照放一起 ----
    const cls = pend.filter((x) => x.mode === 'classify');
    const seqItems = cls.map((x) => {
      const r = x.result || {};
      const type = r.ok ? (r.doc_type || 'unknown') : 'unknown';
      const hasIndoorFeat = !!(r.features && r.features.indoor_furniture_or_room);
      return { name: x.name, time: x.time, type, scene: r.scene || '', weak: !!r.ok && (type === 'unknown' || (type === 'photo_indoor' && !hasIndoorFeat)) };
    });
    const moved = R.sequenceAssign(seqItems);
    cls.forEach((x, i) => { x.finalType = moved[i] || seqItems[i].type; x.bySeq = !!moved[i]; });
    // ---- 第四階段：依序放入欄位（同一時間只放一個，避免欄位容量搶用） ----
    for (const x of pend) {
      const r = x.result || {};
      const sourceFolder = x.info.sourceFolder || '';
      if (x.mode === 'fields') {
        const put = await placeFile(x.file, x.slot, r.fields || {}, false, metaFor(x.info, { by: 'folder', byFolder: true }));
        if (put) folderHits += 1;
        else pushLoose(x.file, { sourceFolder, byFolder: true, suggest: x.slot, fields: r.fields || {} });
        continue;
      }
      const type = x.finalType || 'unknown';
      const fields = r.fields || {};
      const idp = R.resolveIdPlacement({
        role: x.info.role,
        docType: type,
        features: r.features,
        folderDoc: x.info.doc || ''
      });
      if (idp) {
        if (idp.needConfirm || !idp.slots.length) {
          pushLoose(x.file, {
            sourceFolder, byFolder: false, by: 'ai',
            fields, confidence: r.confidence || 0,
            manual: ['id_role_or_side'],
            note: (idp.notes || []).join('；') || '請人工確認'
          });
          applyAiFields(fields);
          continue;
        }
        let placed = 0;
        for (const slot of idp.slots) {
          const def = defOf(slot);
          const multi = !!(def && def.multi);
          if (!canPut(slot, multi)) continue;
          const meta = metaFor(x.info, {
            by: 'ai', byFolder: false,
            bothSides: idp.both,
            note: idp.both ? (idp.notes || []).join('；') : '',
            sysCol: R.sysColOfSlot(slot)
          });
          const put = await placeFile(x.file, slot, fields, true, meta);
          if (put) placed += 1;
        }
        if (placed) { applyAiFields(fields); continue; }
        pushLoose(x.file, {
          sourceFolder, byFolder: false, by: 'ai', fields, confidence: r.confidence || 0,
          suggest: idp.slots[0] || '',
          note: '對應證件欄已有檔，請改選或換一張'
        });
        applyAiFields(fields);
        continue;
      }
      let slot = R.DOC_TO_SLOT[type] ? pickPreferred([R.DOC_TO_SLOT[type]]) : pickSlot(type, x.info.role, r.features);
      if (!slot && type === 'photo_bath' && !(parseInt(st.data.layout_baths, 10) > 0)) {
        // 表單還沒填格局－衛：先帶入 1 間，請使用者確認
        st.data.layout_baths = '1'; markAi('layout_baths', true);
        slot = pickSlot(type, x.info.role, r.features);
      }
      let usedHint = false;
      if (!slot && (!r.ok || type === 'unknown')) {
        // 內容判斷不了才退回資料夾提示
        const hint = pickPreferred(x.info.hintSlots || []);
        if (hint) { slot = hint; usedHint = true; }
      }
      const sysCol = R.DOC_TO_SYS[type] || R.sysColOfSlot(slot);
      const manual = slot === 'photo_heater' ? (r.manual_check || (x.bySeq || usedHint ? ['heater_type', 'heater_location'] : null)) : null;
      const by = usedHint ? 'folder' : (x.bySeq ? 'seq' : 'ai');
      const meta = metaFor(x.info, { by, byFolder: usedHint, sysCol, manual });
      if (x.bySeq) seqHits += 1;
      const put = slot && await placeFile(x.file, slot, usedHint ? null : fields, !usedHint, meta);
      if (put) { if (usedHint) folderHits += 1; if (manual) st.heaterManual = true; continue; }
      pushLoose(x.file, {
        sourceFolder, byFolder: false, by, sysCol, manual,
        suggest: R.DOC_TO_SLOT[type] || ((type !== 'unknown' && !/^id_/.test(type) && !/_id_/.test(type)) ? type : ''),
        fields, confidence: r.confidence || 0,
        note: slot === '' && type === 'photo_indoor' ? `室內設備欄已滿 ${R.maxFilesForSlot('photo_other')} 張（系統上限），其餘請改選或不使用` : ''
      });
      applyAiFields(fields);
    }
    st.aiBusy = false;
    const loginHint = !token() && st.loose.length ? '未登入時無法用 AI 判斷，請登入後再傳一次，或手動改選欄位。' : '';
    const parts = [];
    if (folderHits) parts.push(`${folderHits} 個依資料夾分類`);
    if (pdfHits) parts.push(`${pdfHits} 個 PDF 依內容判成文件`);
    if (seqHits) parts.push(`${seqHits} 張依拍攝順序歸到近照同組`);
    if (skippedDup) parts.push(`略過 ${skippedDup} 張重複`);
    st.msg = st.loose.length
      ? `有 ${st.loose.length} 個檔尚未入欄，請改選或拖到正確欄位。${loginHint}`
      : `已放入欄位${parts.length ? '（' + parts.join('、') + '）' : ''}，請確認標示「AI 帶入」的項目`;
    st.msgKind = st.loose.length ? 'err' : 'ok';
    saveDraftSoon();
    render();
  }
  async function assignLoose(i, slot) {
    const item = st.loose[i];
    if (!item) return;
    if (!slot) { item.suggest = ''; render(); return; }
    const def = defOf(slot);
    if (!canPut(slot, !!def.multi)) { st.msg = '這個欄位已經有檔，請先移除或選其他欄位'; st.msgKind = 'err'; render(); return; }
    await addFiles(slot, [{ blob: item.blob, sourceFolder: item.sourceFolder || '', byFolder: !!item.byFolder, by: item.by || 'manual', sysCol: R.sysColOfSlot(slot), manual: slot === 'photo_heater' ? (item.manual || ['heater_type', 'heater_location']) : null }], !!def.multi);
    markAi('file:' + slot, true);
    applyAiFields(item.fields);
    if (item.url) URL.revokeObjectURL(item.url);
    st.loose.splice(i, 1);
    saveDraftSoon();
    render();
  }

  function formHtml() {
    const missing = currentMissing();
    const bySec = {};
    for (const m of missing) bySec[m.section] = (bySec[m.section] || 0) + 1;
    const head = st.edit
      ? `<div class="af-banner af-banner--warn">補件中：${esc(st.edit.case_no)}。改好欄位、補傳檔案後按「補件後送出」。<button type="button" class="af-link" data-act="cancel-edit">取消補件</button></div>`
      : `<div class="af-banner">一次上傳一件案子的全部資料。草稿只存在這台裝置的瀏覽器，換手機不會跟著過去。<span id="af-draft-state"></span> <button type="button" class="af-link" data-act="clear-draft">清除草稿重新填</button></div>`;
    const list = st.missing.length ? st.missing : [];
    return `${head}
      <nav class="af-jump">${R.SECTIONS.map((s) => `<a href="#af-sec-${s.id}" data-jump="${s.id}">${esc(s.title)}${bySec[s.id] ? ` <b>${bySec[s.id]}</b>` : ' ✓'}</a>`).join('')}</nav>
      ${bulkHtml()}
      <form id="af-form" novalidate>${R.SECTIONS.map((s) => sectionHtml(s, bySec)).join('')}
        ${list.length ? `<div class="af-missing" id="af-missing"><b>還缺 ${list.length} 項，請補齊後再送出：</b><ul>${list.slice(0, 40).map((m) => `<li><a href="#" data-goto="${esc(m.key)}">${esc(m.label)}</a>：${esc(m.why)}</li>`).join('')}</ul></div>` : ''}
        ${aiPending() ? `<label class="af-confirm"><input type="checkbox" data-act="ai-confirm-all"${st.aiAllConfirmed ? ' checked' : ''}> 我已逐項核對所有標示「AI 帶入，請確認」的欄位與照片分類（分類錯請改選或拖到正確欄位）</label>` : ''}
        <div class="af-foot"><span class="af-msg ${st.msgKind ? 'is-' + st.msgKind : ''}" role="status">${esc(st.msg)}</span>
          <button type="submit" class="af-btn" ${st.busy ? 'disabled' : ''}>${st.edit ? '補件後送出' : '送出建檔'}</button></div>
      </form>`;
  }
  function casesHtml() {
    const admin = st.me?.see_all;
    const u = st.usage;
    const usage = admin && u ? `<div class="af-usage${u.pct >= u.alert_pct ? ' is-warn' : ''}">雲端空間（整個專案）已用 ${u.pct}%（${Math.round(u.total_bytes / 1048576)} / ${Math.round(u.quota_bytes / 1048576)} MB）${u.pct >= u.alert_pct ? '　⚠ 超過 ' + u.alert_pct + '%，請先確認已建檔的案件刪檔' : ''}<i style="width:${Math.min(100, u.pct)}%"></i></div>` : '';
    const filters = ['', 'received', 'filing', 'need_more', 'filed', 'purged'];
    const rows = st.cases.map((c) => `<tr data-open="${esc(c.id)}" class="af-row">
        <td>${esc(c.case_no)}</td><td><span class="af-st af-st--${esc(c.status)}">${esc(c.status_label)}</span></td>
        <td>${esc(c.address)}</td><td>${esc(c.sales_name)}</td><td>${esc(c.entrust_type)}／${esc(c.contract_kind)}</td>
        <td>${c.status === 'need_more' ? esc((c.need_more_items || []).map((x) => x.label).join('、')) : ''}</td>
        <td>${c.submitted_at ? new Date(c.submitted_at).toLocaleString('zh-TW', { hour12: false }) : ''}</td></tr>`).join('');
    return `${usage}<div class="af-list-bar">
        ${admin ? `<select data-act="scope"><option value="mine"${st.scope === 'mine' ? ' selected' : ''}>我的案件</option><option value="all"${st.scope === 'all' ? ' selected' : ''}>全部案件</option></select>` : '<b>我的案件</b>'}
        <select data-act="filter">${filters.map((f) => `<option value="${f}"${st.filter === f ? ' selected' : ''}>${f ? esc(R.STATUS_LABEL[f]) : '全部狀態'}</option>`).join('')}</select>
        <button type="button" class="af-btn af-btn--ghost" data-act="reload">重新整理</button></div>
      ${st.cases.length ? `<table class="af-table"><thead><tr><th>案號</th><th>狀態</th><th>物件地址</th><th>業務</th><th>委託／契約</th><th>缺件</th><th>送出時間</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="af-empty">目前沒有案件</p>'}
      ${st.detail ? detailHtml() : ''}`;
  }
  function detailHtml() {
    const d = st.detail, c = d.case;
    const files = d.files.map((f) => `<a class="af-thumb" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" title="${esc(f.slot)}">${f.mime.startsWith('image/') && f.mime !== 'image/heic' ? `<img src="${esc(f.url)}" alt="" referrerpolicy="no-referrer">` : '<b>PDF</b>'}</a>`).join('');
    return `<div class="af-detail"><div class="af-detail-head"><b>${esc(c.case_no)}</b> <span class="af-st af-st--${esc(c.status)}">${esc(c.status_label)}</span>
        <button type="button" class="af-link" data-act="close-detail">關閉</button></div>
      ${c.status === 'need_more' ? `<div class="af-banner af-banner--warn">缺件待補：${esc((c.need_more_items || []).map((x) => x.label + (x.why ? '（' + x.why + '）' : '')).join('、'))}${c.need_more_note ? '<br>說明：' + esc(c.need_more_note) : ''}</div>` : ''}
      ${c.status === 'purged' ? '<p class="af-note">已建檔，檔案已刪除，個資已遮罩。</p>' : `<p class="af-note">檔案連結 10 分鐘內有效，過期請按重新整理。</p><div class="af-thumbs">${files}</div>`}
      <ol class="af-events">${(d.events || []).map((e) => `<li>${new Date(e.at).toLocaleString('zh-TW', { hour12: false })}　${esc(e.actor)}　${esc(e.to_status ? (R.STATUS_LABEL[e.to_status] || e.to_status) : e.action)}${e.note ? '：' + esc(e.note) : ''}</li>`).join('')}</ol>
      <div class="af-foot">${d.can_edit ? '<button type="button" class="af-btn" data-act="start-edit">補件</button>' : ''}
        ${d.can_purge ? '<button type="button" class="af-btn af-btn--danger" data-act="purge">確認建檔無誤，刪除檔案</button>' : ''}
        ${c.status === 'filed' && !d.can_purge ? '<span class="af-note">等處長確認後刪檔；滿 7 天會自動刪除。</span>' : ''}</div></div>`;
  }
  function render() {
    const root = $('#af-root');
    if (!root) return;
    if (!token()) { root.innerHTML = '<p class="af-empty">請先登入工具箱</p>'; return; }
    const keepY = window.scrollY;
    root.innerHTML = `<div class="af-tabs" role="tablist">
        <button type="button" class="af-tab${st.tab === 'new' ? ' is-active' : ''}" data-tab="new">${st.edit ? '補件' : '新增案件'}</button>
        <button type="button" class="af-tab${st.tab === 'cases' ? ' is-active' : ''}" data-tab="cases">${st.me?.see_all ? '案件列表' : '我的案件'}</button>
      </div><div class="af-body">${st.tab === 'new' ? formHtml() : casesHtml()}</div>`;
    window.scrollTo(0, keepY);
  }

  // ---------- 互動 ----------
  function setVal(name, value) {
    const parts = name.split('.');
    if (parts.length === 3) {
      const [g, i, k] = parts;
      st.data[g] = Array.isArray(st.data[g]) ? st.data[g] : [];
      st.data[g][+i] = st.data[g][+i] || {};
      st.data[g][+i][k] = value;
    } else st.data[name] = value;
    if (st.aiFlags[name]) markAi(name, false);
    if ((name === 'lease_start' || name === 'entrust_type') && st.data.entrust_type === '包租' && st.data.lease_start) st.data.lease_end = R.addYears(st.data.lease_start, 3);
  }
  const RERENDER_KEYS = new Set(['entrust_type', 'mail_same', 'has_coowner', 'has_agent', 'layout_baths', 'heater_type', 'q_parking', 'has_cohabitant', 'has_guarantor', 'notarize', 'lease_start']);

  async function compress(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.2 * 1024 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.82));
      return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }
  async function addFiles(slot, fileList, multi) {
    const list = multi ? (st.files[slot] || []) : [];
    for (const f0 of fileList) {
      const raw = f0 && (f0.blob || f0.file || f0);
      const sourceFolder = (f0 && f0.sourceFolder) || R.sourceFolderOf((f0 && f0.webkitRelativePath) || (raw && raw.webkitRelativePath) || '') || '';
      const byFolder = !!(f0 && f0.byFolder);
      const f = await compress(raw);
      const type = R.mimeOf(f) || f.type || (/\.heic$/i.test(f.name) ? 'image/heic' : '');
      if (!R.ALLOWED_MIME.includes(type)) { st.msg = `「${f.name}」格式不支援，只收照片或 PDF`; st.msgKind = 'err'; continue; }
      if (f.size > R.MAX_FILE_BYTES) { st.msg = `「${f.name}」超過 4MB（照片會自動壓縮；PDF 請分頁或降解析度）`; st.msgKind = 'err'; continue; }
      const by = (f0 && f0.by) || '';
      const sysCol = (f0 && f0.sysCol) || R.sysColOfSlot(slot) || 0;
      const manual = (f0 && f0.manual) || null;
      const bothSides = !!(f0 && f0.bothSides);
      const note = (f0 && f0.note) || '';
      const fileSig = (f0 && f0.fileSig) || R.fileSig(raw) || R.fileSig(f);
      if (fileSig && list.some((x) => (x.fileSig || R.fileSig(x.blob || x)) === fileSig)) continue;
      list.push({ name: f.name, type, size: f.size, blob: f, url: URL.createObjectURL(f), sourceFolder, byFolder, by, sysCol, manual, bothSides, note, fileSig });
    }
    if (!multi && st.files[slot]) st.files[slot].forEach((x) => URL.revokeObjectURL(x.url));
    st.files[slot] = list.slice(0, R.maxFilesForSlot(slot));
    saveDraftSoon(); render();
  }
  function gotoKey(key) {
    const el = document.querySelector(`#af-root [data-key="${CSS.escape(key)}"]`);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('is-flash'); setTimeout(() => el.classList.remove('is-flash'), 1600); }
  }

  async function uploadAll(uploads, localBySlot) {
    const queue = {};
    for (const [slot, list] of Object.entries(localBySlot)) queue[slot] = [...list];
    let done = 0;
    for (const u of uploads) {
      const f = queue[u.slot].shift();
      const res = await fetch(u.upload_url, { method: 'PUT', headers: { 'Content-Type': f.type, 'x-upsert': 'false' }, body: f.blob });
      if (!res.ok) throw new Error(`上傳失敗（${res.status}），請再按一次送出`);
      done++;
      st.msg = `上傳中 ${done}/${uploads.length}…`; const m = $('#af-root .af-msg'); if (m) m.textContent = st.msg;
    }
  }
  function manifest() {
    const out = [];
    for (const [slot, list] of Object.entries(st.files)) for (const f of list) out.push({ slot, mime: f.type, size: f.size, name: f.name });
    return out;
  }
  async function submit() {
    st.missing = currentMissing();
    if (st.missing.length) { st.msg = `還缺 ${st.missing.length} 項`; st.msgKind = 'err'; render(); $('#af-missing')?.scrollIntoView({ behavior: 'smooth' }); return; }
    if (aiPending()) { st.msg = '請先確認所有「AI 帶入，請確認」的欄位與照片分類（可勾選表單下方的確認）'; st.msgKind = 'err'; render(); return; }
    if (st.loose.length) { st.msg = `還有 ${st.loose.length} 張未分類照片，請改選欄位，或先從未分類移除後再送出`; st.msgKind = 'err'; render(); $('#af-bulk')?.scrollIntoView({ behavior: 'smooth' }); return; }
    st.busy = true; st.msg = '建立案件中…'; st.msgKind = ''; render();
    try {
      let caseId, caseNo;
      const data = R.sanitize(st.data);
      if (st.edit) {
        const r = await api('POST', `/cases/${st.edit.id}/upload-urls`, { data, files: manifest() });
        if (!r.ok) throw new Error(r.error);
        await uploadAll(r.uploads, st.files);
        caseId = st.edit.id; caseNo = st.edit.case_no;
      } else {
        const r = await api('POST', '/cases/start', { data, files: manifest() });
        if (!r.ok) { st.missing = r.missing || []; throw new Error(r.error); }
        caseId = r.case_id; caseNo = r.case_no;
        await uploadAll(r.uploads, st.files);
      }
      const s = await api('POST', `/cases/${caseId}/submit`);
      if (!s.ok) {
        st.missing = s.missing || [];
        st.edit = { id: caseId, case_no: caseNo, counts: {} };
        throw new Error((s.error || '送出失敗') + '（案件已建立，補齊後在「我的案件」按補件）');
      }
      if (!st.edit) await clearDraft();
      resetForm();
      st.msg = `已送出，案號 ${caseNo}，狀態「已收件」`; st.msgKind = 'ok';
      st.tab = 'cases'; await loadCases();
    } catch (e) {
      st.msg = String(e.message || e); st.msgKind = 'err';
    } finally { st.busy = false; render(); }
  }

  async function loadCases() {
    try {
      const q = new URLSearchParams({ scope: st.scope }); if (st.filter) q.set('status', st.filter);
      const r = await api('GET', '/cases?' + q);
      st.cases = r.cases || [];
      if (st.me?.see_all) { const u = await api('GET', '/usage'); st.usage = u.usage; }
    } catch (e) { st.msg = String(e.message || e); st.msgKind = 'err'; }
    render();
  }
  async function openDetail(id) {
    try { st.detail = await api('GET', `/cases/${id}`); } catch (e) { st.msg = String(e.message || e); st.msgKind = 'err'; }
    render();
  }

  function readAllEntries(dirEntry) {
    const reader = dirEntry.createReader();
    return new Promise((resolve, reject) => {
      const all = [];
      const pump = () => {
        reader.readEntries((batch) => {
          if (!batch.length) return resolve(all);
          all.push(...batch);
          pump();
        }, reject);
      };
      pump();
    });
  }
  function readEntryTree(entry, prefix) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isFile) {
      return new Promise((ok, no) => {
        entry.file((file) => ok([{ file, relativePath: rel }]), no);
      });
    }
    if (!entry.isDirectory) return Promise.resolve([]);
    return readAllEntries(entry).then((entries) =>
      Promise.all(entries.map((e) => readEntryTree(e, rel))).then((groups) => groups.flat())
    );
  }
  async function ingestDropped(dt) {
    const items = dt && dt.items ? [...dt.items] : [];
    const entries = [];
    for (const it of items) {
      const entry = it.webkitGetAsEntry ? it.webkitGetAsEntry() : (it.getAsEntry && it.getAsEntry());
      if (entry) entries.push(entry);
    }
    if (!entries.length) {
      return R.dedupeByFileSig((dt && dt.files ? [...dt.files] : []).map((file) => ({ file, relativePath: file.webkitRelativePath || file.name })));
    }
    const dirs = entries.filter((e) => e.isDirectory);
    const files = entries.filter((e) => e.isFile);
    const fromEntries = [];
    // 有資料夾項目時只走資料夾樹，不要再把同一批檔案項目加一次（Chrome 拖資料夾常兩者都有）
    const walk = dirs.length ? dirs : files;
    for (const entry of walk) fromEntries.push(...(await readEntryTree(entry, '')));
    return R.dedupeByFileSig(fromEntries);
  }


  let previewKeyHandler = null;
  function closePreview() {
    const box = document.getElementById('af-lightbox');
    if (box) {
      box.hidden = true;
      const body = box.querySelector('.af-lightbox-body');
      if (body) body.innerHTML = '';
    }
    document.documentElement.style.overflow = '';
    if (previewKeyHandler) {
      document.removeEventListener('keydown', previewKeyHandler);
      previewKeyHandler = null;
    }
  }
  function openPreview(url, name, type) {
    if (!url) return;
    let box = document.getElementById('af-lightbox');
    if (!box) {
      box = document.createElement('div');
      box.id = 'af-lightbox';
      box.className = 'af-lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', '照片預覽');
      box.innerHTML = '<button type="button" class="af-lightbox-close" data-act="preview-close" aria-label="關閉預覽">×</button><div class="af-lightbox-body"></div><div class="af-lightbox-name"></div>';
      box.addEventListener('click', (e) => {
        if (e.target === box || e.target.closest('[data-act="preview-close"]')) closePreview();
      });
      document.body.appendChild(box);
    }
    const body = box.querySelector('.af-lightbox-body');
    const safeName = esc(name || '預覽');
    if (type === 'application/pdf') {
      body.innerHTML = `<iframe src="${url}" title="${safeName}" class="af-lightbox-frame"></iframe>`;
    } else {
      body.innerHTML = `<img src="${url}" alt="${safeName}">`;
    }
    box.querySelector('.af-lightbox-name').textContent = name || '';
    box.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    const closeBtn = box.querySelector('.af-lightbox-close');
    if (closeBtn) closeBtn.focus();
    if (previewKeyHandler) document.removeEventListener('keydown', previewKeyHandler);
    previewKeyHandler = (e) => { if (e.key === 'Escape') { e.preventDefault(); closePreview(); } };
    document.addEventListener('keydown', previewKeyHandler);
  }

  function bind(root) {
    root.addEventListener('input', (e) => {
      const t = e.target;
      if (!t.name || !t.closest('#af-form')) return;
      setVal(t.name, t.type === 'checkbox' ? t.checked : t.value);
      saveDraftSoon();
      if (t.tagName !== 'SELECT' && t.type !== 'checkbox' && !(t.type === 'date' && RERENDER_KEYS.has(t.name))) {
        const n = currentMissing().length; const b = $('#af-root .af-foot .af-btn'); if (b) b.title = n ? `還缺 ${n} 項` : '';
      }
    });
    root.addEventListener('change', async (e) => {
      const t = e.target;
      if (t.matches('input[type=file][data-bulk]')) {
        const files = [...t.files]; t.value = '';
        // 拖到「選取資料夾／選取照片」上時，drop 已處理，忽略接著觸發的 change
        if (st.aiBusy || Date.now() < st.ignoreBulkChangeUntil) return;
        runBulk(files); return;
      }
      if (t.matches('select[data-loose-assign]')) {
        assignLoose(+t.getAttribute('data-loose-assign'), t.value); return;
      }
      if (t.matches('input[data-act="ai-confirm-all"]')) {
        st.aiAllConfirmed = !!t.checked; return;
      }
      if (t.matches('input[type=file][data-slot]')) {
        const slot = t.dataset.slot;
        const all = R.fileSlots(st.data);
        const def = all.find((f) => f.slot === slot) || {};
        await addFiles(slot, [...t.files], !!def.multi);
        return;
      }
      if (t.dataset.act === 'scope') { st.scope = t.value; st.detail = null; return loadCases(); }
      if (t.dataset.act === 'filter') { st.filter = t.value; st.detail = null; return loadCases(); }
      if (t.name && t.closest('#af-form')) {
        setVal(t.name, t.type === 'checkbox' ? t.checked : t.value);
        saveDraftSoon();
        const base = t.name.split('.').pop();
        if (RERENDER_KEYS.has(t.name) || RERENDER_KEYS.has(base) || t.tagName === 'SELECT') render();
      }
    });
    root.addEventListener('click', async (e) => {
      // 刪除 × 優先處理，避免點縮圖預覽時誤觸刪除；點縮圖本身只開預覽
      if (e.target.closest('.af-x, [data-del-slot]')) {
        const t = e.target.closest('[data-del-slot], button, a');
        if (t && t.dataset.delSlot) {
          e.preventDefault();
          e.stopPropagation();
          const slot = t.dataset.delSlot;
          const l = st.files[slot] || [];
          const [x] = l.splice(+t.dataset.delI, 1);
          if (x?.url) URL.revokeObjectURL(x.url);
          if (!l.length) markAi('file:' + slot, false);
          closePreview();
          saveDraftSoon(); render(); return;
        }
      }
      const prev = e.target.closest('[data-preview-url]');
      if (prev && !e.target.closest('.af-x, [data-del-slot]')) {
        e.preventDefault();
        e.stopPropagation();
        openPreview(prev.getAttribute('data-preview-url'), prev.getAttribute('data-preview-name') || '', prev.getAttribute('data-preview-type') || '');
        return;
      }
      const t = e.target.closest('button, a, tr[data-open]');
      if (!t) return;
      if (t.dataset.tab) { st.tab = t.dataset.tab; st.msg = ''; if (st.tab === 'cases') await loadCases(); else render(); return; }
      if (t.dataset.jump) { e.preventDefault(); $('#af-sec-' + t.dataset.jump)?.scrollIntoView({ behavior: 'smooth' }); return; }
      if (t.dataset.goto) { e.preventDefault(); gotoKey(t.dataset.goto); return; }
      if (t.dataset.looseDel != null) {
        const i = +t.dataset.looseDel; const item = st.loose[i];
        if (item?.url) URL.revokeObjectURL(item.url);
        if (item) st.loose.splice(i, 1);
        saveDraftSoon(); render(); return;
      }
      if (t.dataset.rowAdd) { const k = t.dataset.rowAdd; st.data[k] = [...(st.data[k] || [{}]), {}]; saveDraftSoon(); render(); return; }
      if (t.dataset.rowDel) {
        const k = t.dataset.rowDel, i = +t.dataset.i;
        st.data[k].splice(i, 1);
        // 檔案欄位跟著往前移
        const moved = {};
        for (const [slot, list] of Object.entries(st.files)) {
          const m = slot.match(new RegExp(`^${k}\\.(\\d+)\\.(.+)$`));
          if (!m) { moved[slot] = list; continue; }
          const n = +m[1];
          if (n === i) { list.forEach((x) => URL.revokeObjectURL(x.url)); continue; }
          moved[`${k}.${n > i ? n - 1 : n}.${m[2]}`] = list;
        }
        st.files = moved; saveDraftSoon(); render(); return;
      }
      if (t.matches('tr[data-open]')) return openDetail(t.dataset.open);
      const act = t.dataset.act;
      if (act === 'clear-draft') { if (!confirm('清除這台裝置上的草稿（含已選的照片）？')) return; await clearDraft(); resetForm(); render(); return; }
      if (act === 'reload') return loadCases();
      if (act === 'close-detail') { st.detail = null; render(); return; }
      if (act === 'start-edit') {
        const c = st.detail.case;
        st.edit = { id: c.id, case_no: c.case_no, counts: { ...(c.file_counts || {}) } };
        st.data = JSON.parse(JSON.stringify(c.data || {}));
        st.files = {}; st.missing = []; st.msg = ''; st.tab = 'new'; render(); return;
      }
      if (act === 'cancel-edit') { resetForm(); await loadDraft(); render(); return; }
      if (act === 'purge') {
        if (!confirm('確認公司系統已建檔無誤？檔案會永久刪除，個資遮罩，只留案號和紀錄。')) return;
        try { const r = await api('POST', `/cases/${st.detail.case.id}/confirm-purge`); if (!r.ok) throw new Error(r.error); st.msg = `已刪除 ${r.deleted_files} 個檔`; st.msgKind = 'ok'; st.detail = null; await loadCases(); }
        catch (err) { alert(String(err.message || err)); }
      }
    });
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest('.af-x, [data-del-slot]')) return;
      const prev = e.target.closest('[data-preview-url]');
      if (!prev || e.target !== prev) return;
      e.preventDefault();
      openPreview(prev.getAttribute('data-preview-url'), prev.getAttribute('data-preview-name') || '', prev.getAttribute('data-preview-type') || '');
    });
    root.addEventListener('submit', (e) => { e.preventDefault(); if (!st.busy) submit(); });
    root.addEventListener('dragstart', (e) => {
      const card = e.target.closest && e.target.closest('[data-loose-i]');
      if (!card) return;
      e.dataTransfer.setData('text/plain', card.getAttribute('data-loose-i'));
      e.dataTransfer.effectAllowed = 'move';
    });
    root.addEventListener('dragover', (e) => {
      const slot = e.target.closest && e.target.closest('[data-drop-slot]');
      if (slot) {
        e.preventDefault();
        slot.classList.add('is-drop');
        return;
      }
      const bulk = e.target.closest && e.target.closest('#af-bulk');
      if (bulk && e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        bulk.classList.add('is-drop');
      }
    });
    root.addEventListener('dragleave', (e) => {
      const slot = e.target.closest && e.target.closest('[data-drop-slot]');
      if (slot) slot.classList.remove('is-drop');
      const bulk = e.target.closest && e.target.closest('#af-bulk');
      if (bulk) bulk.classList.remove('is-drop');
    });
    root.addEventListener('drop', (e) => {
      const slotEl = e.target.closest && e.target.closest('[data-drop-slot]');
      if (slotEl) {
        e.preventDefault();
        slotEl.classList.remove('is-drop');
        const i = e.dataTransfer.getData('text/plain');
        if (i === '') return;
        assignLoose(+i, slotEl.getAttribute('data-drop-slot'));
        return;
      }
      const bulk = e.target.closest && e.target.closest('#af-bulk');
      if (!bulk) return;
      e.preventDefault();
      e.stopPropagation();
      bulk.classList.remove('is-drop');
      // 先擋住 input change，因 ingestDropped 是非同步，此時 aiBusy 還沒收
      st.ignoreBulkChangeUntil = Date.now() + 2500;
      if (st.aiBusy) return;
      ingestDropped(e.dataTransfer).then((items) => { if (items.length) runBulk(items); });
    });
  }

  window.autoFilingInit = async function () {
    const root = $('#af-root');
    if (!root) return;
    if (!st.inited) {
      st.inited = true;
      bind(root);
      resetForm();
      await loadDraft();
      if (!st.data.sales_name) st.data.sales_name = myName();
    }
    render();
    if (token() && !st.me) {
      try { const r = await api('GET', '/me'); st.me = r.me; render(); } catch (e) { st.msg = String(e.message || e); st.msgKind = 'err'; render(); }
    }
  };
  window.__autoFilingState = st; // 測試用（只在測試版載入）
  window.__autoFilingTest = {
    canPickFolder, ingest: (list) => runBulk(list), classifyPath: (p) => R.classifyFolderPath(p)
  };
})();
