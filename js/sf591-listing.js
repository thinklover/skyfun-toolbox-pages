/**
 * 591 自動上架（工具箱）— 本機擴充填表為主；雲端遠端瀏覽器為備援
 */
(function () {
  const API = (window.SKYFUN_591_API || 'https://skyfun-591-listing.dahwork123.workers.dev').replace(/\/$/, '');
  // 591 照片→標題：獨立 Worker（sf591-photo-title），金鑰只在伺服器端
  const TITLE_API = (window.SKYFUN_591_TITLE_BASE || 'https://sf591-photo-title.dahwork123.workers.dev').replace(/\/$/, '');
  // 內文模板：所有縣市（含高雄）一律用桃園模板，再把地區性內容換成當地（經紀人、地址、戶籍地、所得／財產標準）
  const TEMPLATE_REGIONS = ['桃園市'];
  const FALLBACK_TEMPLATE_REGION = '桃園市';
  // 後端地區經紀人查詢只取樣前 80 筆合約，下列縣市會誤帶高雄經紀人。
  // 資料來源：星鴻系統（skyfunsystem.com）已生效合約 /Contrat/GetContract 的 company 欄位，2026-11-17 唯讀查詢。
  const BROKER_OVERRIDES = {
    基隆市: { name: '賴永村', certNo: '(109)新北經字第003687號', phone: '02-7755-2669', address: '基隆市中正區義二路196號', matchNo: '星鴻基隆G2M10500052' },
    新竹市: { name: '黃兆駿', certNo: '(114)桃市經字第002128號', phone: '03-275-7773', address: '新竹市北區四維路130號9樓之8', matchNo: '星鴻竹市H2M30500017' },
    宜蘭縣: { name: '江柏樵', certNo: '(114)宜字第00420號', phone: '02-7755-2669', address: '宜蘭縣頭城鎮沙成路38號', matchNo: '星鴻宜蘭Q2M30500123' },
  };
  // 星鴻系統已生效合約中完全沒有物件的縣市（查無當地經紀人，維持黃色提醒）
  const NO_BROKER_REGIONS = ['苗栗縣', '雲林縣', '屏東縣', '花蓮縣', '台東縣', '澎湖縣', '金門縣', '連江縣'];
  // 社宅所得／財產標準：與工具箱「承租資格試算」js/tenant-eligibility-calc.js 的 BY_CITY.she 相同
  const SHE_STD = {
    台北市: [71327, 943, 760], 新北市: [59150, 675, 479], 桃園市: [58688, 663, 479], 台中市: [56270, 560, 479],
    台南市: [54303, 560, 479], 高雄市: [56140, 575, 479], 新竹縣: [56270, 560, 479], 新竹市: [56270, 560, 479],
    彰化縣: [54303, 560, 333], 南投縣: [54303, 560, 333], 嘉義縣: [54303, 560, 333], 嘉義市: [54303, 560, 333],
    宜蘭縣: [54303, 560, 333], 基隆市: [59150, 675, 479], 金門縣: [50194, 443, 333], 連江縣: [50194, 443, 333],
  };
  const SHE_STD_OTHER = [54303, 560, 333]; // 其餘縣市
  // 「家庭成員於…無自有住宅」生活圈：依《社會住宅包租代管第三期至第五期計畫執行要點》附表一
  // （工具箱 docs/training/1140902…執行要點.pdf；與新人考題 g064「臺北市物件須臺北市、新北市、基隆市及桃園市」一致）
  // 寫法照原桃園模板：本縣市放第一個，新竹縣市合寫「新竹縣(市)」
  const NO_HOME_CIRCLE = {
    桃園市: '桃園市、新北市、台北市、新竹縣(市)、基隆市',
    新北市: '新北市、台北市、桃園市、新竹縣(市)、基隆市',
    台北市: '台北市、新北市、基隆市、桃園市',
    基隆市: '基隆市、台北市、新北市、桃園市',
    宜蘭縣: '宜蘭縣、台北市、新北市、基隆市',
    新竹市: '新竹縣(市)',
    新竹縣: '新竹縣(市)',
    台中市: '台中市、彰化縣、南投縣',
    彰化縣: '彰化縣、台中市、南投縣',
    南投縣: '南投縣、台中市、彰化縣',
    雲林縣: '雲林縣、彰化縣、南投縣、嘉義市、嘉義縣',
  }; // 其他縣市（含台南、高雄）：該縣市行政區域內
  const NEARBY_API = TITLE_API; // 同一個獨立 Worker 的 /nearby
  const CRED_KEY = 'sf591-local-cred-v1';
  const EXT_PAGE_SOURCE = 'sf591-toolbox';
  const EXT_SOURCE = 'sf591-ext';
  const form = document.getElementById('sf591-listing-form');
  if (!form) return;


  // 設備預設不勾（20261129-equip0）：業務自己勾有的設備，不再自動全選


  const el = (id) => document.getElementById(id);

  function currentRocYear() {
    return new Date().getFullYear() - 1911;
  }
  function rocYearFromAge(age) {
    const n = Number(age);
    if (!Number.isFinite(n) || n < 0) return '';
    return String(currentRocYear() - Math.round(n));
  }
  function ageFromRocYear(year) {
    const y = Number(year);
    if (!Number.isFinite(y) || y < 1) return '';
    const a = currentRocYear() - y;
    return a >= 0 ? String(a) : '';
  }
  function syncBuildTimeFields(from) {
    const year = form.elements.namedItem('buildYear');
    const month = form.elements.namedItem('buildMonth');
    const day = form.elements.namedItem('buildDay');
    const age = form.elements.namedItem('houseAge');
    const hint = el('sf591-buildtime-hint');
    const ymd = el('sf591-buildtime-ymd');
    const chosen = [...form.querySelectorAll('input[name="buildTimeType"]')].find((r) => r.checked)?.value || '';
    const isUnknown = chosen === 'unknown';
    [year, month, day].forEach((n) => {
      if (n) n.disabled = isUnknown;
    });
    if (year) year.required = chosen === 'complete';
    if (ymd) ymd.classList.toggle('opacity-50', isUnknown);
    if (isUnknown) {
      if (hint) hint.textContent = '591 前台屋齡會顯示為「-」。不帶入完工年月日。';
      return;
    }
    if (from === 'age' && age && year && age.value !== '' && year.value === '') {
      const y = rocYearFromAge(age.value);
      if (y) {
        year.value = y;
        const complete = form.querySelector('input[name="buildTimeType"][value="complete"]');
        if (complete && !chosen) complete.checked = true;
        if (year) year.required = true;
        if (hint) hint.textContent = `由屋齡 ${age.value} 年換算為民國 ${y} 年，請核對；月、日沒填就不帶入`;
        return;
      }
    }
    if (from === 'year' && year && age && year.value !== '' && age.value === '') {
      const a = ageFromRocYear(year.value);
      if (a !== '') {
        age.value = a;
        const complete = form.querySelector('input[name="buildTimeType"][value="complete"]');
        if (complete && !chosen) complete.checked = true;
        if (hint) hint.textContent = `由民國 ${year.value} 年換算屋齡約 ${a} 年，請核對`;
        return;
      }
    }
    if (hint) {
      hint.textContent = year && year.value ? '月、日可再補；沒填則只帶入年' : '';
    }
  }
  form.elements.namedItem('houseAge')?.addEventListener('input', () => syncBuildTimeFields('age'));
  form.elements.namedItem('houseAge')?.addEventListener('change', () => syncBuildTimeFields('age'));
  form.elements.namedItem('buildYear')?.addEventListener('input', () => syncBuildTimeFields('year'));
  form.querySelectorAll('input[name="buildTimeType"]').forEach((r) => {
    r.addEventListener('change', () => syncBuildTimeFields('type'));
  });

  const status = (msg) => {
    const s = el('sf591-status');
    if (s) s.textContent = msg;
  };

  let extInstalled = false;
  let extVersion = '';
  const EXT_MIN_VERSION = '1.2.9'; // 1.2.9：建築完工時間（成屋民國年／月／日或預售屋／屋齡不詳）；1.2.8：只有從工具箱開啟的分頁才帶入，完成／關分頁／30 分鐘清掉待辦；1.2.7：文字框穩定填入（修出租樓層顯示必填）；1.2.6：產權登記／委託書／服務費依工具箱、預設名片對上架人或其他聯繫人、照片自動上傳、出租樓層新版欄位；1.2.5：591 第二步缺 kind 時不再落到「辦公-公寓」；1.2.4：號／樓依後綴定位並讀回驗證，面板以實際值打勾
  const EXT_EXPIRY_VERSION = '1.3.0'; // 1.3.0：被動讀取 591 頁面上的刊登到期日並回傳上架紀錄（舊版仍可上架，只是不會自動回傳到期日）
  function verLt(a, b) {
    const pa = String(a || '0').split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x < y;
    }
    return false;
  }
  const extOutdated = () => extInstalled && verLt(extVersion, EXT_MIN_VERSION);
  function friendlyAiError(e) {
    const m = String(e?.message || e || '');
    if (/location is not supported|地區限制/i.test(m)) return 'AI 服務暫時連不上（機房地區限制），請稍等 1 分鐘再按一次';
    if (/Failed to fetch|NetworkError|load failed/i.test(m)) return '網路連不上 AI 服務，請檢查網路後再按一次';
    if (/\b(503|429)\b|overloaded|UNAVAILABLE|太頻繁/i.test(m)) return 'AI 服務忙碌中，請稍等一下再按一次';
    return m;
  }
  /** Chrome 線上應用程式商店（不公開）網址；上架通過後填入，例：https://chromewebstore.google.com/detail/xxxx。空白＝只顯示 zip 手動安裝 */
  const SF591_EXT_STORE_URL = String(window.SKYFUN_591_EXT_STORE_URL || '').trim();
  let pingTimer = null;

  const STATUS_LABEL = {
    started: '開始上架',
    awaiting_confirm: '待確認刊登',
    published: '已刊登',
    failed: '失敗',
    abandoned: '未完成',
    needs_review: '待複核',
  };

  let logId = null;
  let myItems = [];

  function authToken() {
    try {
      return window.skyfunAuth?.getToken?.() || '';
    } catch {
      return '';
    }
  }

  async function logRpc(name, args) {
    try {
      const auth = window.skyfunAuth;
      if (!auth?.rpc || !authToken()) return null;
      const res = await auth.rpc(name, args);
      if (!res?.ok) return null;
      return res;
    } catch (e) {
      console.warn('[sf591-log]', name, e?.message || e);
      return null;
    }
  }

  function buildAddressLine(listing) {
    const a = listing?.address || {};
    const parts = [
      a.region || '',
      a.section || '',
      a.street || '',
      a.lane ? a.lane + '巷' : '',
      a.alley ? a.alley + '弄' : '',
      a.number ? a.number + '號' : '',
      a.floor ? a.floor + '樓' : '',
    ];
    const built = parts.join('').replace(/\s+/g, '');
    return built || String(a.full || '').trim();
  }

  function normalizeAddrKey(text) {
    return String(text || '')
      .replace(/\s+/g, '')
      .replace(/臺/g, '台')
      .replace(/－/g, '-')
      .trim();
  }

  function extract591ListingId(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^\d{5,10}$/.test(s)) return s;
    const fromPath =
      s.match(/rent\.591\.com\.tw\/(?:home\/)?(\d{5,10})\b/i) ||
      s.match(/591\.com\.tw\/(?:v2\/)?rent\/(?:detail\/)?(\d{5,10})\b/i) ||
      s.match(/[?&](?:house|post|id)=(\d{5,10})\b/i) ||
      s.match(/\/(\d{5,10})(?:[/?#]|$)/);
    if (fromPath) return fromPath[1];
    const any = s.match(/\b(\d{6,10})\b/);
    return any ? any[1] : '';
  }

  function currentAddrKey() {
    const listing = formToListing();
    return normalizeAddrKey(buildAddressLine(listing) || listing.address?.full || '');
  }

  function findDuplicateAddress(addrKey) {
    if (!addrKey) return null;
    return (
      myItems.find((it) => {
        if (!['started', 'awaiting_confirm', 'published', 'needs_review'].includes(it.status)) return false;
        return normalizeAddrKey(it.address) === addrKey;
      }) || null
    );
  }

  function warnDuplicateAddress() {
    const warn = el('sf591-addr-dup-warn');
    const dup = findDuplicateAddress(currentAddrKey());
    if (!warn) return !!dup;
    if (dup) {
      warn.textContent =
        '⚠ 你曾上架過相同地址（' +
        (STATUS_LABEL[dup.status] || dup.status) +
        (dup.listingId ? '／物件 ' + dup.listingId : '') +
        '），請確認是否重複刊登。';
      warn.classList.remove('hidden');
    } else {
      warn.textContent = '';
      warn.classList.add('hidden');
    }
    return !!dup;
  }

  function fmtLogTime(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('zh-TW', { hour12: false });
    } catch {
      return iso;
    }
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ---- 刊登到期日（擴充被動讀取＋手動補） ----
  const EXP_QUEUE_KEY = 'sf591-pending-expiry-v1';
  const EXP_QUEUE_TTL_MS = 3 * 24 * 3600 * 1000;
  let expiryBackendMissing = false;
  let editingExpiryId = null;
  let editingExpiryDraft = { date: '', days: '' };
  let processingExpiry = false;

  function taipeiDate(d) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d || new Date());
    } catch {
      return new Date((d ? d.getTime() : Date.now()) + 8 * 3600 * 1000).toISOString().slice(0, 10);
    }
  }
  function isoDayDiff(a, b) {
    const pa = String(a).split('-').map(Number);
    const pb = String(b).split('-').map(Number);
    return Math.round((Date.UTC(pa[0], pa[1] - 1, pa[2]) - Date.UTC(pb[0], pb[1] - 1, pb[2])) / 86400000);
  }
  function addIsoDays(iso, n) {
    const p = String(iso).split('-').map(Number);
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return d.toISOString().slice(0, 10);
  }
  function fmtIsoDate(iso) {
    return String(iso || '').slice(0, 10).replace(/-/g, '/');
  }
  const EXP_SOURCE_LABEL = { ext: '擴充讀取', manual: '手動填寫' };

  function loadExpiryQueue() {
    try {
      const raw = JSON.parse(localStorage.getItem(EXP_QUEUE_KEY) || '[]');
      const now = Date.now();
      return Array.isArray(raw) ? raw.filter((x) => x && x.listingId && now - (x.at || 0) < EXP_QUEUE_TTL_MS) : [];
    } catch {
      return [];
    }
  }
  function saveExpiryQueue(list) {
    try {
      localStorage.setItem(EXP_QUEUE_KEY, JSON.stringify(list.slice(-40)));
    } catch {
      /* ignore */
    }
  }

  async function expiryRpc(logRowId, data) {
    const auth = window.skyfunAuth;
    if (!auth?.rpc || !authToken()) return { ok: false, error: '請先登入工具箱' };
    try {
      const res = await auth.rpc('sf591_listing_set_expiry', { p_token: authToken(), p_id: logRowId, p_data: data });
      if (res && res.ok) return res;
      return { ok: false, error: (res && res.error) || '寫入失敗' };
    } catch (e) {
      const msg = String(e?.message || e);
      if (/Could not find the function|sf591_listing_set_expiry|PGRST202|does not exist/i.test(msg)) {
        expiryBackendMissing = true;
        return { ok: false, missing: true, error: '後端尚未開通刊登到期日功能（待核准 SQL）' };
      }
      return { ok: false, error: msg };
    }
  }

  /** 擴充回傳的到期日：用 591 物件編號對上「我的上架紀錄」才寫入；對不上先留著（3 天內），之後紀錄重新載入再試 */
  function queueExpiry(items) {
    const list = loadExpiryQueue();
    const now = Date.now();
    for (const it of items || []) {
      const id = extract591ListingId(it?.listingId);
      if (!id) continue;
      const expiresOn = /^\d{4}-\d{2}-\d{2}$/.test(String(it.expiresOn || '')) ? it.expiresOn : '';
      const planDays = Number(it.planDays) || 0;
      if (!expiresOn && !(planDays >= 1 && planDays <= 365)) continue;
      const k = list.findIndex((x) => x.listingId === id);
      if (k >= 0) list.splice(k, 1);
      list.push({ listingId: id, expiresOn, planDays, planName: String(it.planName || '').slice(0, 30), basis: String(it.basis || ''), at: now });
    }
    saveExpiryQueue(list);
    void processExpiryQueue();
  }

  async function processExpiryQueue() {
    if (processingExpiry || expiryBackendMissing || !myItems.length) return;
    processingExpiry = true;
    let changed = false;
    try {
      const list = loadExpiryQueue();
      const keep = [];
      for (let i = 0; i < list.length; i++) {
        const q = list[i];
        const row = myItems.find((it) => String(it.listingId || '') === q.listingId);
        if (!row || !('expiresOn' in row)) {
          keep.push(q); // 還不是我的紀錄（或紀錄還沒標成已刊登／後端尚未開通到期日欄位）
          continue;
        }
        if (row.expirySource === 'manual') continue; // 手動填的不被覆蓋
        if (q.expiresOn && row.expiresOn === q.expiresOn) continue;
        if (!q.expiresOn && q.planDays && row.expiresOn && row.planDays === q.planDays) continue;
        const res = await expiryRpc(row.id, {
          listingId: q.listingId,
          expiresOn: q.expiresOn || '',
          planDays: q.planDays || 0,
          planName: q.planName || '',
          source: 'ext',
        });
        if (res.ok) {
          changed = true;
        } else if (res.missing) {
          keep.push(q, ...list.slice(i + 1)); // 後端沒開通：全部留著，不再重試
          break;
        } else {
          console.warn('[sf591-expiry]', res.error);
        }
      }
      saveExpiryQueue(keep);
    } finally {
      processingExpiry = false;
    }
    if (changed) {
      status('已自動記錄 591 刊登到期日（來自你開啟的 591 頁面）');
      void loadMyLogs();
    }
  }

  function expiryHtml(it) {
    if (!it.listingId && it.status !== 'published') return '';
    if (!('expiresOn' in it)) {
      return it.status === 'published'
        ? '<div class="text-xs text-slate-400">刊登到期日：功能待後端開通後顯示</div>'
        : '';
    }
    if (it.status !== 'published' && !it.expiresOn) return '';
    let line;
    if (it.expiresOn) {
      const left = isoDayDiff(it.expiresOn, taipeiDate());
      const tag =
        left < 0
          ? '<span class="text-rose-600">已過期 ' + -left + ' 天</span>'
          : left === 0
            ? '<span class="text-amber-700 font-bold">今天到期</span>'
            : '<span class="' + (left <= 3 ? 'text-amber-700 font-bold' : 'text-slate-600') + '">剩 ' + left + ' 天</span>';
      line =
        '刊登到期日：<strong class="text-slate-800">' + escHtml(fmtIsoDate(it.expiresOn)) + '</strong>（' + tag + '）' +
        (it.expirySource ? '<span class="text-slate-400">　' + escHtml(EXP_SOURCE_LABEL[it.expirySource] || it.expirySource) + '</span>' : '') +
        ' <button type="button" class="text-violet-700 underline" data-sf591-exp="edit" data-id="' + escHtml(it.id) + '">修改</button>';
    } else {
      line =
        '刊登到期日：<span class="text-amber-700">尚未取得</span>' +
        ' <button type="button" class="text-violet-700 underline" data-sf591-exp="edit" data-id="' + escHtml(it.id) + '">補到期日／天數</button>';
    }
    let form = '';
    if (String(editingExpiryId) === String(it.id)) {
      const base = taipeiDate(it.finishedAt ? new Date(it.finishedAt) : null);
      form =
        '<div class="mt-1 rounded-lg border border-violet-200 bg-violet-50/60 p-2 space-y-1.5" data-sf591-exp-form="' + escHtml(it.id) + '">' +
        '<div class="text-xs text-slate-600">請填 591 上顯示的<strong>到期日</strong>；若只知道刊登天數，填天數（系統用刊登日 ' + escHtml(fmtIsoDate(base)) + ' 往後推算）。不確定請留空，不要亂填。</div>' +
        '<div class="flex flex-wrap items-center gap-2">' +
        '<label class="text-xs">到期日 <input type="date" class="sf591-in" data-sf591-exp-in="date" value="' + escHtml(editingExpiryDraft.date) + '" /></label>' +
        '<label class="text-xs">或 刊登天數 <input type="number" min="1" max="365" class="sf591-in w-20" data-sf591-exp-in="days" value="' + escHtml(editingExpiryDraft.days) + '" /></label>' +
        '<button type="button" class="btn btn-sm tone-purple" data-sf591-exp="save" data-id="' + escHtml(it.id) + '">儲存</button>' +
        (it.expiresOn ? '<button type="button" class="btn btn-sm tone-slate-soft" data-sf591-exp="clear" data-id="' + escHtml(it.id) + '">清除到期日</button>' : '') +
        '<button type="button" class="btn btn-sm tone-slate-soft" data-sf591-exp="cancel" data-id="' + escHtml(it.id) + '">取消</button>' +
        '</div>' +
        '</div>';
    }
    return '<div class="text-xs text-slate-500">' + line + '</div>' + form;
  }

  function renderMyLogs() {
    const box = el('sf591-my-logs');
    const count = el('sf591-my-logs-count');
    if (!box) return;
    if (count) count.textContent = myItems.length ? '共 ' + myItems.length + ' 筆' : '';
    const extHint = el('sf591-expiry-ext-hint');
    if (extHint) extHint.classList.toggle('hidden', !(extInstalled && extVersion && verLt(extVersion, EXT_EXPIRY_VERSION)));
    if (!myItems.length) {
      box.innerHTML = '<p class="text-sm text-slate-500">尚無上架紀錄（開始上架後會自動留下摘要）。</p>';
      return;
    }
    box.innerHTML =
      '<ul class="divide-y divide-slate-100">' +
      myItems
        .map((it) => {
          const link = it.listingUrl
            ? '<a class="text-violet-700 underline break-all" href="' +
              escHtml(it.listingUrl) +
              '" target="_blank" rel="noopener">' +
              escHtml(it.listingId || it.listingUrl) +
              '</a>'
            : escHtml(it.listingId || '—');
          return (
            '<li class="py-2.5 text-sm space-y-0.5">' +
            '<div class="flex flex-wrap items-center gap-2">' +
            '<span class="font-bold text-slate-800">' +
            escHtml(STATUS_LABEL[it.status] || it.status) +
            '</span>' +
            '<span class="text-xs text-slate-500">' +
            escHtml(fmtLogTime(it.startedAt || it.createdAt)) +
            '</span>' +
            (it.rent != null ? '<span class="text-xs text-slate-500">租金 ' + escHtml(String(it.rent)) + '</span>' : '') +
            '</div>' +
            '<div class="text-slate-700">' +
            escHtml(it.address || '（未填地址）') +
            '</div>' +
            '<div class="text-xs text-slate-500">591：' +
            link +
            (it.errorMsg ? '　<span class="text-rose-600">' + escHtml(it.errorMsg) + '</span>' : '') +
            '</div>' +
            expiryHtml(it) +
            '</li>'
          );
        })
        .join('') +
      '</ul>';
  }

  el('sf591-my-logs')?.addEventListener('input', (ev) => {
    const t = ev.target;
    const k = t?.getAttribute?.('data-sf591-exp-in');
    if (k === 'date') editingExpiryDraft.date = t.value;
    if (k === 'days') editingExpiryDraft.days = t.value;
  });
  el('sf591-my-logs')?.addEventListener('click', async (ev) => {
    const btn = ev.target?.closest?.('[data-sf591-exp]');
    if (!btn) return;
    const act = btn.getAttribute('data-sf591-exp');
    const id = btn.getAttribute('data-id');
    const row = myItems.find((it) => String(it.id) === String(id));
    if (act === 'edit') {
      editingExpiryId = id;
      editingExpiryDraft = { date: row?.expiresOn ? String(row.expiresOn).slice(0, 10) : '', days: '' };
      renderMyLogs();
      return;
    }
    if (act === 'cancel') {
      editingExpiryId = null;
      renderMyLogs();
      return;
    }
    if (act === 'save' || act === 'clear') {
      const date = editingExpiryDraft.date.trim();
      const days = Number(editingExpiryDraft.days) || 0;
      if (act === 'save') {
        if (!date && !days) {
          status('請填到期日，或填刊登天數');
          return;
        }
        if (days && (days < 1 || days > 365)) {
          status('刊登天數請填 1～365');
          return;
        }
      }
      btn.disabled = true;
      const res = await expiryRpc(Number(id), act === 'clear' ? { clear: true, source: 'manual' } : { expiresOn: date, planDays: date ? 0 : days, source: 'manual' });
      btn.disabled = false;
      if (res.ok) {
        editingExpiryId = null;
        status(act === 'clear' ? '已清除到期日' : '已記錄刊登到期日：' + fmtIsoDate(res.expiresOn || date));
        await loadMyLogs();
      } else {
        status(res.error || '寫入失敗');
      }
    }
  });

  async function loadMyLogs() {
    const res = await logRpc('sf591_listing_my', { p_token: authToken(), p_limit: 30 });
    if (!res) return;
    myItems = res.items || [];
    renderMyLogs();
    warnDuplicateAddress();
    void processExpiryQueue();
  }

  async function logStart(listing) {
    const res = await logRpc('sf591_listing_start', {
      p_token: authToken(),
      p_data: {
        posterName: listing.posterName || '',
        address: buildAddressLine(listing),
        region: listing.address?.region || '',
        rent: listing.rent?.rent ?? null,
        title: listing.title || '',
        kind: listing.kind || '',
        sessionId: lastSessionId || '',
      },
    });
    if (res?.id) logId = res.id;
    if (res?.duplicateAddress) warnDuplicateAddress();
    void loadMyLogs();
    return res;
  }

  async function logUpdate(data) {
    if (!logId) return null;
    const res = await logRpc('sf591_listing_update', {
      p_token: authToken(),
      p_id: logId,
      p_data: data || {},
    });
    void loadMyLogs();
    return res;
  }

  async function applyPublishedResult(result) {
    const rawId = result?.listingId || '';
    const rawUrl = result?.listingUrl || '';
    const listingId = extract591ListingId(rawId) || extract591ListingId(rawUrl);
    const listingUrl = /^https?:\/\//i.test(String(rawUrl))
      ? String(rawUrl).trim()
      : listingId
        ? 'https://rent.591.com.tw/' + listingId
        : '';
    if (result?.logId != null && result.logId !== '') logId = result.logId;
    if (!logId) {
      status(
        listingId
          ? '擴充回報物件 ' + listingId + '，但找不到對應上架紀錄（請用手動貼網址或重新整理後再試）'
          : '擴充回報刊登成功，但缺少紀錄編號'
      );
      return;
    }
    await logUpdate({
      status: 'published',
      listingId: listingId || '',
      listingUrl: listingUrl || '',
    });
    status(listingId ? '已自動記錄 591 物件編號：' + listingId : '已標記刊登，請確認網址是否正確');
  }

  async function promptListingResult() {
    if (!logId) {
      status('尚無進行中的上架紀錄。請先按「在我的瀏覽器開 591 上架」，或先完成一次上架流程。');
      return;
    }
    const raw = window.prompt(
      '請貼上 591 刊登網址或物件編號（可留空，之後可在「我的上架紀錄」對照）：',
      ''
    );
    if (raw == null) return;
    const trimmed = String(raw).trim();
    if (!trimmed) return;
    const listingId = extract591ListingId(trimmed);
    const listingUrl = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : listingId
        ? 'https://rent.591.com.tw/' + listingId
        : '';
    const payload = {
      listingId: listingId || '',
      listingUrl: listingUrl || (listingId ? '' : trimmed.slice(0, 500)),
    };
    if (listingId || listingUrl) payload.status = 'published';
    await logUpdate(payload);
    status(
      listingId
        ? '已記錄 591 物件編號：' + listingId
        : '已記錄網址（未能自動抽出編號，請確認格式）'
    );
  }

  /** 送給擴充的 listing：不含 591 帳密、身分證、證照號 */
  function listingForExtension(listing) {
    let clone;
    try {
      clone = JSON.parse(JSON.stringify(listing || {}));
    } catch {
      clone = { ...(listing || {}) };
    }
    delete clone.salesLicense;
    delete clone.username;
    delete clone.password;
    delete clone.idCard;
    delete clone.nationalId;
    delete clone.identityId;
    delete clone.cred;
    if (clone.broker && typeof clone.broker === 'object') {
      delete clone.broker.certNo;
      delete clone.broker.license;
      delete clone.broker.idCard;
    }
    return clone;
  }

  function postToExt(payload) {
    window.postMessage({ source: EXT_PAGE_SOURCE, ...payload }, '*');
  }

  function updateExtUi() {
    const banner = el('sf591-ext-banner');
    const ok = el('sf591-ext-ok');
    const ver = el('sf591-ext-ver');
    const outdated = extOutdated();
    if (banner) banner.classList.toggle('hidden', extInstalled && !outdated);
    if (ok) ok.classList.toggle('hidden', !extInstalled || outdated);
    const head = el('sf591-ext-head');
    if (head) {
      head.textContent = outdated
        ? `請更新擴充功能：你裝的是舊版 v${extVersion}（填不到 591 新表單），請更新到 v${EXT_MIN_VERSION} 以上`
        : '第一次使用：先裝「591 小幫手」';
    }
    const upd = el('sf591-ext-update-tip');
    if (upd) upd.classList.toggle('hidden', !outdated);
    if (ver) ver.textContent = extVersion ? '（v' + extVersion + '）' : '';
    const expHint = el('sf591-expiry-ext-hint');
    if (expHint) expHint.classList.toggle('hidden', !(extInstalled && extVersion && verLt(extVersion, EXT_EXPIRY_VERSION)));
    const store = el('sf591-ext-store');
    const zip = el('sf591-ext-zip');
    if (SF591_EXT_STORE_URL) {
      if (store) store.classList.remove('hidden');
      if (zip && !zipForced) zip.classList.add('hidden');
      const a = el('sf591-ext-store-btn');
      if (a) a.href = SF591_EXT_STORE_URL;
    } else {
      if (store) store.classList.add('hidden');
      if (zip) zip.classList.remove('hidden');
    }
  }
  let zipForced = false;
  el('sf591-ext-zip-toggle')?.addEventListener('click', () => {
    zipForced = true;
    el('sf591-ext-zip')?.classList.remove('hidden');
  });
  ['sf591-ext-reload', 'sf591-ext-reload-zip'].forEach((id) =>
    el(id)?.addEventListener('click', () => window.location.reload())
  );

  function pingExtension() {
    postToExt({ type: 'ping' });
  }

  function flushExtPending() {
    postToExt({ type: 'flushPending' });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== EXT_SOURCE) return;

    if (data.type === 'ready' || data.type === 'pong') {
      if (data.ok !== false) {
        extInstalled = true;
        if (data.version) extVersion = String(data.version);
        updateExtUi();
      }
      return;
    }

    if (data.type === 'startLocalListingResult') {
      if (data.ok) {
        status('已在瀏覽器開啟 591。請登入後核對／補填，確認刊登請自己按；成功後編號會自動回寫。');
      } else {
        status('無法開啟 591：' + (data.error || '擴充未回應') + '。請確認已載入擴充，或改用手動／雲端備援。');
      }
      return;
    }

    if (data.type === 'listingPublished') {
      void applyPublishedResult(data);
      return;
    }

    if (data.type === 'listingExpiry' && Array.isArray(data.items)) {
      queueExpiry(data.items);
      return;
    }

    if (data.type === 'pendingResults' && Array.isArray(data.results)) {
      (async () => {
        for (const r of data.results) {
          await applyPublishedResult(r);
        }
      })();
      if (Array.isArray(data.expiry) && data.expiry.length) queueExpiry(data.expiry);
    }
  });

  updateExtUi();
  pingExtension();
  flushExtPending();
  pingTimer = setInterval(pingExtension, 8000);
  setTimeout(flushExtPending, 1200);

  function loadSavedCreds() {
    try {
      const raw = localStorage.getItem(CRED_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      const u = el('sf591-user');
      const p = el('sf591-pass');
      if (u && data.username) u.value = String(data.username);
      if (p && data.password) p.value = String(data.password);
    } catch {
      /* ignore */
    }
  }

  function saveCreds() {
    try {
      const username = el('sf591-user')?.value?.trim() || '';
      const password = el('sf591-pass')?.value || '';
      if (!username || !password) return;
      localStorage.setItem(CRED_KEY, JSON.stringify({ username, password }));
    } catch {
      /* ignore */
    }
  }

  loadSavedCreds();
  el('sf591-user')?.addEventListener('change', saveCreds);
  el('sf591-pass')?.addEventListener('change', saveCreds);
  el('sf591-user')?.addEventListener('blur', saveCreds);
  el('sf591-pass')?.addEventListener('blur', saveCreds);

  let cachedBroker = null;
  /** @type {{ name: string, mimeType: string, base64: string, preview: string }[]} */
  let photoItems = [];
  const PHOTO_MAX = 8;
  const PHOTO_MAX_EDGE = 1280;
  const PHOTO_QUALITY = 0.72;

  function updatePhotoUi() {
    const count = el('sf591-photo-count');
    const grid = el('sf591-photo-grid');
    if (count) {
      count.textContent = photoItems.length
        ? `已選 ${photoItems.length} 張（第 1 張＝封面）`
        : '尚未選擇照片';
    }
    if (!grid) return;
    grid.innerHTML = '';
    photoItems.forEach((p, i) => {
      const wrap = document.createElement('div');
      wrap.className = 'relative rounded-lg overflow-hidden border border-slate-200 bg-white';
      wrap.innerHTML = `<img src="${p.preview}" alt="" class="w-full h-24 object-cover" /><button type="button" data-i="${i}" class="absolute top-1 right-1 bg-black/60 text-white text-xs px-1.5 py-0.5 rounded">×</button>${i === 0 ? '<span class="absolute bottom-1 left-1 bg-purple-700 text-white text-[10px] px-1 rounded">封面</span>' : ''}`;
      wrap.querySelector('button')?.addEventListener('click', () => {
        photoItems.splice(i, 1);
        updatePhotoUi();
      });
      grid.appendChild(wrap);
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  function compressImage(file) {
    return new Promise(async (resolve, reject) => {
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const img = new Image();
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(w, h));
          w = Math.round(w * scale);
          h = Math.round(h * scale);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const jpeg = canvas.toDataURL('image/jpeg', PHOTO_QUALITY);
          const base64 = jpeg.split(',')[1] || '';
          resolve({
            name: (file.name || 'photo.jpg').replace(/\.\w+$/, '.jpg'),
            mimeType: 'image/jpeg',
            base64,
            preview: jpeg,
          });
        };
        img.onerror = reject;
        img.src = dataUrl;
      } catch (e) {
        reject(e);
      }
    });
  }

  async function addPhotoFiles(fileList) {
    const files = [...(fileList || [])].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    status(`壓縮照片中（${files.length}）…`);
    for (const f of files) {
      if (photoItems.length >= PHOTO_MAX) break;
      try {
        photoItems.push(await compressImage(f));
      } catch (e) {
        console.warn('photo compress fail', e);
      }
    }
    updatePhotoUi();
    status(photoItems.length ? `已準備 ${photoItems.length} 張照片` : '照片讀取失敗');
  }

  const dropzone = el('sf591-dropzone');
  const photoInput = el('sf591-photo-input');
  dropzone?.addEventListener('click', () => photoInput?.click());
  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('border-purple-500');
  });
  dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('border-purple-500'));
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('border-purple-500');
    addPhotoFiles(e.dataTransfer?.files);
  });
  photoInput?.addEventListener('change', () => {
    addPhotoFiles(photoInput.files);
    photoInput.value = '';
  });
  el('sf591-btn-clear-photos')?.addEventListener('click', () => {
    photoItems = [];
    updatePhotoUi();
  });

  // 房屋型態：依總樓層自動帶預設（5 樓以下＝公寓、6 樓以上＝電梯大樓）；業務自己改過就不再覆蓋
  (function shapeAutoGuess() {
    const bt = form.elements.namedItem('buildingType');
    const tf = form.elements.namedItem('totalFloors');
    if (!bt || !tf) return;
    let userSet = false;
    bt.addEventListener('change', (e) => {
      if (e.isTrusted) userSet = true;
    });
    const guess = () => {
      if (userSet) return;
      const n = Number(tf.value);
      if (!Number.isFinite(n) || n <= 0) return;
      const v = n <= 5 ? 'apartment' : 'elevator';
      if (bt.value === 'townhouse' || bt.value === 'villa') return;
      if (bt.value !== v) {
        bt.value = v;
        bt.dispatchEvent(new Event('change', { bubbles: true }));
      }
    };
    tf.addEventListener('input', guess);
    tf.addEventListener('change', guess);
    window.__sf591ShapeGuess = guess;
  })();

  function selectedText(name) {
    const n = form.elements.namedItem(name);
    if (!n) return '';
    if (n.selectedOptions && n.selectedOptions[0]) return String(n.selectedOptions[0].textContent || '').trim();
    return String(n.value || '').trim();
  }

  function titleHints() {
    const l = formToListing();
    const lay = l.layout || {};
    const parts = [];
    if (lay.bedrooms != null) parts.push(lay.bedrooms + '房');
    if (lay.livingRooms != null) parts.push(lay.livingRooms + '廳');
    if (lay.bathrooms != null) parts.push(lay.bathrooms + '衛');
    const h = {
      region: l.address?.region || '',
      district: l.address?.section || '',
      road: l.address?.street || '',
      kind: selectedText('kind'),
      layout: parts.join(''),
      ping: lay.areaPing != null ? String(lay.areaPing) : '',
      rent: l.rent?.rent != null ? String(l.rent.rent) : '',
      floor: l.address?.floor ? l.address.floor + '樓' : '',
    };
    Object.keys(h).forEach((k) => {
      if (!h[k]) delete h[k];
    });
    return h;
  }

  let aiTitleBusy = false;
  let lastAiTitle = '';
  let lastPrepTitle = ''; // 後端規則標題（可被 AI 標題取代）
  let lastPrepDescBase = ''; // 上次產生的內文（不含生活機能），用來判斷業務是否改過
  async function aiTitleFromPhotos(opts) {
    const auto = !!opts?.auto;
    const btn = el('sf591-btn-ai-title');
    const st = el('sf591-ai-title-status');
    const alts = el('sf591-ai-title-alts');
    const setSt = (msg, cls) => {
      if (st) {
        st.textContent = msg || '';
        st.className = 'text-xs ' + (cls || 'text-slate-600');
      }
    };
    if (aiTitleBusy) return;
    if (!photoItems.length) {
      setSt('請先在「10 · 照片」上傳照片', 'text-rose-700');
      return;
    }
    const titleEl = form.elements.namedItem('title');
    aiTitleBusy = true;
    const prevLabel = btn?.textContent || '';
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = '辨識照片中…';
      }
      setSt('AI 正在看照片產生標題（約 5～20 秒）…', 'text-amber-700');
      const res = await fetch(TITLE_API + '/title', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: photoItems.slice(0, 6).map((p) => ({ mimeType: p.mimeType, base64: p.base64 })),
          hints: titleHints(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.title) throw new Error(data.error || 'HTTP ' + res.status);
      // 自動模式：業務已自己打標題就不覆蓋
      const curT = String(titleEl?.value || '').trim();
      if (titleEl && (!auto || !curT || curT === lastAiTitle || curT === lastPrepTitle)) {
        titleEl.value = data.title;
        lastAiTitle = data.title;
      }
      if (alts) {
        alts.innerHTML = '';
        const list = [data.title, ...(data.alternatives || [])].filter((t, i, a) => t && a.indexOf(t) === i);
        list.forEach((t) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn btn-sm tone-slate-soft';
          b.textContent = t;
          b.title = '套用這個標題';
          b.addEventListener('click', () => {
            if (titleEl) titleEl.value = t;
            lastAiTitle = t;
          });
          alts.appendChild(b);
        });
        alts.classList.toggle('hidden', !list.length);
      }
      const feat = (data.features || []).slice(0, 6).join('、');
      setSt(`已產生標題（依 ${data.imagesUsed || photoItems.length} 張照片）` + (feat ? `｜看到：${feat}` : '') + '｜可點下方備選替換', 'text-emerald-700');
    } catch (e) {
      setSt('AI 標題失敗：' + friendlyAiError(e) + '（可手動輸入）', 'text-rose-700');
    } finally {
      aiTitleBusy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevLabel || 'AI 依照片產生標題';
      }
    }
  }

  el('sf591-btn-ai-title')?.addEventListener('click', () => aiTitleFromPhotos({ auto: false }));

  const REGIONS = [
    '台北市', '臺北市', '新北市', '桃園市', '台中市', '臺中市', '台南市', '臺南市', '高雄市',
    '基隆市', '新竹市', '新竹縣', '苗栗縣', '彰化縣', '南投縣', '雲林縣', '嘉義市', '嘉義縣',
    '屏東縣', '宜蘭縣', '花蓮縣', '台東縣', '臺東縣', '澎湖縣', '金門縣', '連江縣',
  ];

  function normalizeAddr(text) {
    return String(text || '').replace(/\s+/g, '').replace(/臺/g, '台').replace(/－/g, '-').trim();
  }

  function parseTaiwanAddress(full) {
    const raw = String(full || '').trim();
    const s = normalizeAddr(raw);
    const out = {
      region: '', section: '', street: '', lane: '', alley: '', number: '', floor: '', totalFloors: '', raw,
    };
    if (!s) return out;
    let rest = s;
    for (const r of REGIONS) {
      const n = normalizeAddr(r);
      if (rest.startsWith(n)) {
        out.region = n;
        rest = rest.slice(n.length);
        break;
      }
    }
    const sec = rest.match(/^(.+?[區市鎮鄉])/);
    if (sec) {
      out.section = sec[1];
      rest = rest.slice(sec[1].length);
    }
    let floorPart = '';
    const floorMatch = rest.match(/(?:(\d+)\s*[FfＦｆ]|(\d+)\s*樓(?:之\d+)?|([Bb]?\d+)\s*[FfＦｆ]|地下\s*(\d+)\s*樓?)$/);
    if (floorMatch) {
      floorPart = floorMatch[0];
      out.floor = floorMatch[1] || floorMatch[2] || floorMatch[4] || floorMatch[3] || '';
      if (/^B/i.test(String(floorMatch[3] || '')) || floorMatch[4]) {
        out.floor = floorMatch[4] ? `-${floorMatch[4]}` : String(floorMatch[3]).replace(/^B/i, '-');
      }
      rest = rest.slice(0, rest.length - floorPart.length);
    }
    const slashFloor = s.match(/(\d+)\s*[FfＦｆ／/]\s*(\d+)\s*[FfＦｆ]?/);
    if (slashFloor) {
      out.floor = slashFloor[1];
      out.totalFloors = slashFloor[2];
      rest = rest.replace(slashFloor[0], '');
    }
    const lane = rest.match(/(\d+)\s*巷/);
    if (lane) out.lane = lane[1];
    const alley = rest.match(/(\d+)\s*弄/);
    if (alley) out.alley = alley[1];
    const numExact = rest.match(/(\d+(?:[-－之]\d+)*)\s*號/);
    if (numExact) {
      out.number = numExact[1].replace(/－/g, '-').replace(/之/g, '-');
    } else if (/路|街|段/.test(rest)) {
      const afterRoad = rest.match(/(?:路|街|道|大道)(?:[一二三四五六七八九十\d]+段)?(.+)$/);
      if (afterRoad) {
        const m = afterRoad[1].match(/(\d+(?:[-－之]\d+)*)/);
        if (m) out.number = m[1].replace(/之/g, '-');
      }
    }
    let street = rest;
    street = street.replace(/\d+\s*巷.*/, '');
    street = street.replace(/\d+\s*弄.*/, '');
    street = street.replace(/\d+(?:[-－之]\d+)*\s*號.*/, '');
    street = street.replace(/\d+(?:[-－之]\d+)*$/, '');
    out.street = street.trim();
    if (!out.floor && floorPart) {
      const m = floorPart.match(/(\d+)/);
      if (m) out.floor = m[1];
    }
    return out;
  }

  function applyParsedAddress(parsed) {
    const set = (name, val) => {
      const node = form.elements.namedItem(name);
      if (!node) return;
      node.value = val == null ? '' : String(val);
    };
    const prevRegion = form.elements.namedItem('region')?.value || '';
    set('region', parsed.region);
    set('section', parsed.section);
    set('street', parsed.street);
    set('lane', parsed.lane || '');
    set('alley', parsed.alley || '');
    set('number', parsed.number);
    set('floor', parsed.floor || '');
    if (parsed.totalFloors) set('totalFloors', parsed.totalFloors);
    if (parsed.totalFloors && window.__sf591ShapeGuess) window.__sf591ShapeGuess();
    const hint = el('sf591-addr-hint');
    if (hint) {
      if (!parsed.region || !parsed.section || !parsed.street || !parsed.number) {
        hint.textContent = '拆解不完整，請檢查下方欄位並手動補齊';
        hint.className = 'text-xs text-amber-700';
      } else {
        hint.textContent = `已拆解：${parsed.region}${parsed.section}${parsed.street}${parsed.lane ? parsed.lane + '巷' : ''}${parsed.alley ? parsed.alley + '弄' : ''}${parsed.number}號${parsed.floor ? parsed.floor + '樓' : ''}`;
        hint.className = 'text-xs text-emerald-700';
      }
    }
    if (parsed.region && parsed.region !== prevRegion) scheduleBrokerLookup();
  }

  function parseFullAddress() {
    const full = form.elements.namedItem('fullAddress')?.value?.trim() || '';
    if (!full) return;
    applyParsedAddress(parseTaiwanAddress(full));
  }

  function syncBillingModeUi() {
    const mode = form.elements.namedItem('billingMode')?.value || 'package';
    const pkg = el('sf591-package-wrap');
    const single = el('sf591-single-wrap');
    if (pkg) pkg.classList.toggle('hidden', mode !== 'package');
    if (single) single.classList.toggle('hidden', mode !== 'single');
  }

  function setLicenseUi(license, ok, msg) {
    const lic = form.elements.namedItem('salesLicense');
    if (lic) lic.value = license || '';
    const st = el('sf591-license-status');
    if (st) {
      st.textContent = msg || (ok && license ? `已帶入 ${license}` : '無證號不可上架');
      st.className = 'text-xs ' + (ok && license ? 'text-emerald-700' : 'text-rose-700');
    }
  }

  /**
   * 把桃園模板裡寫死的地區內容換成當地；找不到資料的項目不亂填，回傳 notes 提醒業務
   */
  function regionalizeTemplate(text, region, broker, brokerIsLocal) {
    let t = String(text || '');
    const notes = [];
    const fmt = (n) => Math.round(n).toLocaleString('en-US');
    const isBase = region === FALLBACK_TEMPLATE_REGION;
    // 1. 經紀人
    const line = isBase ? '' : formatBrokerLine(broker);
    if (line) t = t.replace(/^不動產經紀人.*$/m, line);
    // 2. 戶籍／就學就業地
    t = t.replace(/『戶籍於桃園市』或『就學或就業於桃園市/, `『戶籍於${region}』或『就學或就業於${region}`);
    // 3. 無自有住宅範圍：依執行要點附表一的生活圈（NO_HOME_CIRCLE），其他縣市只寫本縣市
    t = t.replace(/戶籍內家庭成員於桃園市、新北市、台北市、新竹縣\(市\)、基隆市無自有住宅/, `戶籍內家庭成員於${NO_HOME_CIRCLE[region] || region}無自有住宅`);
    // 4. 所得／財產標準（工具箱承租資格試算的社宅標準；桃園也統一用這份）
    const std = SHE_STD[region] || SHE_STD_OTHER;
    if (!SHE_STD[region]) notes.push(`${region}所得／財產標準用「其餘縣市」標準`);
    t = t.replace(/每人每月平均所得低於[\d,]+元/, `每人每月平均所得低於${fmt(std[0])}元`);
    t = t.replace(/不動產總額每戶不得超過[\d,.]+萬元/, `不動產總額每戶不得超過${std[1]}萬元`);
    t = t.replace(/動產總額每戶低於[\d,.]+萬/, `動產總額每戶低於${std[2]}萬`);
    if (isBase) return { text: t, notes };
    // 5. 公司地址（桃園模板的地址＝經紀人合約上的公司地址，換成當地經紀人的）
    const addr = brokerIsLocal ? String(broker?.address || '').trim() : '';
    if (addr) {
      t = t.replace(/^地址：.*$/m, `地址：${addr.replace(/^臺/, '台')}`);
    } else {
      t = t.replace(/^地址：.*$/m, '地址：（請填寫當地服務據點地址）');
      notes.push('沒有當地地址，內文「地址」那行請手動填');
    }
    return { text: t, notes };
  }

  // ---- 附近生活機能（OpenStreetMap → 獨立 Worker /nearby）----
  const NEARBY_HEAD = '【生活機能】';
  let lastNearby = null; // { key, text, precision, precisionLabel, count }

  function nearbyAddrPayload() {
    const l = formToListing();
    const a = l.address || {};
    return {
      address: a.full || buildAddressLine(l),
      region: a.region || '',
      section: a.section || '',
      street: a.street || '',
      lane: a.lane || '',
      alley: a.alley || '',
      number: a.number || '',
    };
  }
  function nearbyKey(p) {
    return [p.region, p.section, p.street, p.lane, p.alley, p.number, p.address].join('|');
  }
  /** 取出內文目前的生活機能段落（沒有回傳 null） */
  function readNearbySection(desc) {
    const i = desc.indexOf(NEARBY_HEAD);
    if (i < 0) return null;
    const after = desc.slice(i + NEARBY_HEAD.length);
    const end = after.search(/\n\s*\n/);
    return (end < 0 ? after : after.slice(0, end)).trim();
  }
  function stripNearbySection(desc) {
    const d = String(desc || '');
    const i = d.indexOf(NEARBY_HEAD);
    if (i < 0) return d.trim();
    const after = d.slice(i + NEARBY_HEAD.length);
    const end = after.search(/\n\s*\n/);
    return (d.slice(0, i) + (end < 0 ? '' : after.slice(end).replace(/^\s*\n/, ''))).trim();
  }
  function hasTemplate(desc) {
    return /✴社會住宅租客條件✴|★星鴻股份有限公司|不動產經紀人/.test(String(desc || ''));
  }
  /** 把生活機能段落放進內文：已有就替換，否則放在「社會住宅租客條件」前（找不到就放公司資料前／最後） */
  function upsertNearbySection(desc, body) {
    const block = `${NEARBY_HEAD}\n${body}`;
    const i = desc.indexOf(NEARBY_HEAD);
    if (i >= 0) {
      const after = desc.slice(i + NEARBY_HEAD.length);
      const end = after.search(/\n\s*\n/);
      return desc.slice(0, i) + block + (end < 0 ? '' : after.slice(end));
    }
    const anchors = ['✴社會住宅租客條件✴', '承租人須符合社會住宅資格', '★星鴻股份有限公司'];
    for (const a of anchors) {
      const j = desc.indexOf(a);
      if (j >= 0) return desc.slice(0, j) + block + '\n\n' + desc.slice(j);
    }
    return desc.replace(/\s*$/, '') + '\n\n' + block;
  }
  function setNearbyStatus(msg, cls) {
    const st = el('sf591-nearby-status');
    if (st) {
      st.textContent = msg || '';
      st.className = 'text-xs ' + (cls || 'text-slate-600');
    }
  }
  /** 套到內文；業務改過的段落不覆蓋 */
  function applyNearbyToDescription(force) {
    const d = form.elements.namedItem('description');
    if (!d || !lastNearby?.text) return false;
    if (!hasTemplate(d.value) && !force) {
      // 內文模板還沒產生：先不放，避免整個內文只剩生活機能
      setNearbyStatus('已查好生活機能，等內文模板產生後一起放進去', 'text-amber-700');
      return false;
    }
    const cur = readNearbySection(d.value || '');
    if (cur != null && cur !== lastNearby.text && cur !== (lastNearby.prevText || '') && !force) {
      setNearbyStatus('內文的【生活機能】你改過了，不覆蓋（要更新請先刪掉那段再按）', 'text-amber-700');
      return false;
    }
    d.value = upsertNearbySection(d.value || '', lastNearby.text);
    return true;
  }
  let nearbyBusy = null;
  async function fetchNearby(opts) {
    const p = nearbyAddrPayload();
    if (!p.street && !p.section) {
      if (!opts?.silent) setNearbyStatus('請先填地址（至少行政區＋路名）', 'text-rose-700');
      return null;
    }
    const key = nearbyKey(p);
    if (lastNearby && lastNearby.key === key) return lastNearby;
    if (nearbyBusy && nearbyBusy.key === key) return nearbyBusy.promise;
    const btn = el('sf591-btn-nearby');
    const run = (async () => {
      try {
        if (btn) btn.disabled = true;
        setNearbyStatus('查附近生活機能中（OpenStreetMap，第一次約 15～25 秒）…', 'text-amber-700');
        const res = await fetch(NEARBY_API + '/nearby', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(p),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || 'HTTP ' + res.status);
        if (!data.paragraph) throw new Error(data.places?.length ? 'AI 沒有寫出段落' + (data.aiError ? '：' + data.aiError : '') : '附近 800 公尺內地圖上沒有可用的地點');
        const prevText = lastNearby?.text || '';
        lastNearby = { key, text: data.paragraph, prevText, precision: data.precision, precisionLabel: data.precisionLabel, count: (data.places || []).length };
        const approx = data.precision !== 'house' ? `｜⚠ 地圖只定位到「${data.precisionLabel || data.precision}」，距離是約略值，請自行確認` : '';
        setNearbyStatus(`已加入【生活機能】（附近 ${lastNearby.count} 個地點，資料：OpenStreetMap）${approx}｜可直接在內文修改`, approx ? 'text-amber-700' : 'text-emerald-700');
        return lastNearby;
      } catch (e) {
        setNearbyStatus('生活機能查詢失敗：' + (e.message || e) + '（可手動寫）', 'text-rose-700');
        return null;
      } finally {
        if (btn) btn.disabled = false;
        nearbyBusy = null;
      }
    })();
    nearbyBusy = { key, promise: run };
    return run;
  }

  function formatBrokerLine(broker) {
    if (!broker) return '';
    const name = String(broker.name || '')
      .replace(/[：:]/g, '')
      .trim();
    const cert = String(broker.certNo || '').replace(/\s+/g, '').trim();
    if (name && cert && !/法人|名稱|住址|通訊/.test(name)) {
      return `不動產經紀人${name}：${cert}`;
    }
    const raw = String(broker.rawLine || '').trim();
    if (/不動產經紀人[\u4e00-\u9fff]{2,8}：/.test(raw) && !/法人名稱|通訊住址/.test(raw)) return raw;
    return '';
  }

  function setBrokerUi(broker) {
    cachedBroker = broker || null;
    const line = form.elements.namedItem('brokerLine');
    const json = form.elements.namedItem('brokerJson');
    const formatted = formatBrokerLine(broker);
    if (broker && formatted) {
      broker.rawLine = formatted;
      cachedBroker = broker;
    }
    if (json) json.value = broker && formatted ? JSON.stringify(broker) : '';
    if (line) line.value = formatted;
  }

  let licenseTimer = null;
  let brokerTimer = null;

  async function autoLookupLicense() {
    const name = form.elements.namedItem('posterName')?.value?.trim() || '';
    if (name.length < 2) return;
    try {
      status('自動查詢人事證號…');
      const data = await api('/api/license/lookup', { name });
      setLicenseUi(data.license, !!data.canPost, data.error);
      status(data.canPost ? `證號已自動帶入：${data.license}` : data.error || '無證號不可上架');
    } catch (e) {
      setLicenseUi('', false, e.message);
      status('自動查證號失敗：' + (e.message || e));
    }
  }

  async function autoLookupBroker() {
    const city = form.elements.namedItem('region')?.value?.trim() || '';
    if (city.length < 2) return;
    try {
      const ov = BROKER_OVERRIDES[normalizeAddr(city)];
      if (ov) {
        setBrokerUi({ ...ov, rawLine: '', source: 'override' });
        status('經紀人已帶入（星鴻系統合約資料）：' + formatBrokerLine(ov));
        return;
      }
      status('自動抓取地區經紀人…');
      const data = await api('/api/broker/lookup', { city });
      if (!data.ok) throw new Error(data.error || '找不到經紀人');
      setBrokerUi(data.broker);
      status('經紀人已自動帶入：' + formatBrokerLine(data.broker));
    } catch (e) {
      setBrokerUi(null);
      status('自動抓經紀人失敗：' + (e.message || e));
    }
  }

  function scheduleLicenseLookup() {
    clearTimeout(licenseTimer);
    licenseTimer = setTimeout(() => autoLookupLicense(), 600);
  }

  function scheduleBrokerLookup() {
    clearTimeout(brokerTimer);
    brokerTimer = setTimeout(() => autoLookupBroker(), 600);
  }

  function depositAmount(fd) {
    const rent = Number(fd.get('rent') || 0);
    const type = fd.get('depositType') || '';
    const custom = Number(fd.get('deposit') || 0);
    if (type === 'one') return rent;
    if (type === 'two') return rent * 2;
    return custom || 0;
  }

  function formToListing() {
    const fd = new FormData(form);
    const amenities = [...form.querySelectorAll('#sf591-amenity-checks input:checked')].map((n) => n.value);
    const petsRaw = fd.get('pets');
    let pets = null;
    if (petsRaw === 'false') pets = false;
    else if (petsRaw === 'true') pets = true;
    else if (petsRaw === 'cat' || petsRaw === 'dog') pets = petsRaw;

    let broker = cachedBroker;
    const brokerRaw = fd.get('brokerJson');
    if (brokerRaw) {
      try {
        broker = JSON.parse(brokerRaw);
      } catch {
        /* keep */
      }
    }

    return {
      kind: fd.get('kind'),
      buildingType: fd.get('buildingType') || 'elevator',
      title: fd.get('title') || '',
      aiBody: fd.get('aiBody') || '',
      posterName: fd.get('posterName') || '',
      salesLicense: fd.get('salesLicense') || '',
      broker,
      address: {
        full: fd.get('fullAddress') || '',
        region: fd.get('region') || '',
        section: fd.get('section') || '',
        street: fd.get('street') || '',
        lane: fd.get('lane') || '',
        alley: fd.get('alley') || '',
        number: fd.get('number') || '',
        floor: fd.get('floor') || '',
        totalFloors: fd.get('totalFloors') || '',
        community: fd.get('community') || '',
      },
      hideAddressNumber: fd.get('hideAddressNumber') === '1',
      layout: {
        bedrooms: fd.get('bedrooms') === '' ? null : Number(fd.get('bedrooms')),
        livingRooms: fd.get('livingRooms') === '' ? null : Number(fd.get('livingRooms')),
        bathrooms: fd.get('bathrooms') === '' ? null : Number(fd.get('bathrooms')),
        balconies: fd.get('balconies') === '' ? null : Number(fd.get('balconies')),
        areaPing: fd.get('areaPing') === '' ? null : Number(fd.get('areaPing')),
        houseAge: fd.get('houseAge') === '' ? null : Number(fd.get('houseAge')),
        buildTime: {
          type: fd.get('buildTimeType') || '',
          year: fd.get('buildYear') === '' ? null : Number(fd.get('buildYear')),
          month: fd.get('buildMonth') === '' ? null : Number(fd.get('buildMonth')),
          day: fd.get('buildDay') === '' ? null : Number(fd.get('buildDay')),
        },
        direction: fd.get('direction') || '',
        decoration: fd.get('decoration') || '',
      },
      rent: {
        rent: fd.get('rent') === '' ? null : Number(fd.get('rent')),
        managementFee: fd.get('managementFee') === '' ? null : Number(fd.get('managementFee')),
        depositType: fd.get('depositType') || '',
        deposit: depositAmount(fd),
        includes: fd.get('rentIncludes') ? [fd.get('rentIncludes')] : [],
        waterFee: fd.get('waterFee') || '',
        electricFee: fd.get('electricFee') || '',
        rentSubsidy: fd.get('rentSubsidy') === '1',
        otherFees: fd.get('otherFees') || '',
        minLease: fd.get('minLease') || '',
        moveIn: fd.get('moveIn') || '',
      },
      ownership: fd.get('ownership') || '',
      amenities,
      parking: {
        car: {
          has: fd.get('carParking') === '1',
          type: fd.get('carType') || '',
          fee: fd.get('carFee') === '' ? null : Number(fd.get('carFee') || 0),
        },
        motorcycle: {
          has: fd.get('motoParking') === '1',
          fee: fd.get('motoFee') === '' ? null : Number(fd.get('motoFee') || 0),
        },
      },
      rules: {
        cooking: fd.get('cooking') === '' ? null : fd.get('cooking') === '1',
        pets,
        worship: fd.get('worship') === '' ? null : fd.get('worship') === '1',
        household: fd.get('household') === '' ? null : fd.get('household') === '1',
        gender: fd.get('gender') || '',
        identity: fd.get('identity') || '',
      },
      serviceFee: {
        charge: fd.get('serviceFee') || '',
        type: fd.get('serviceFeeType') || '',
      },
      authorization: fd.get('authorization') || '',
      description: fd.get('description') || '',
      contact: {
        name: fd.get('contactName') || '',
        phone: fd.get('contactPhone') || '',
        role: fd.get('contactRole') || '',
      },
      billing: {
        mode: fd.get('billingMode') === 'single' ? 'single' : 'package',
        packageName: fd.get('packageName') || '住宅-黃金套餐',
        singlePlanName: fd.get('singlePlanName') || '',
      },
      photos: photoItems.map((p) => ({
        name: p.name,
        mimeType: p.mimeType,
        base64: p.base64,
      })),
    };
  }

  async function api(path, body) {
    const res = await fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.ok && !data.needManualLogin) {
      throw new Error(data.error || data.message || 'HTTP ' + res.status);
    }
    return data;
  }

  /** /api/run NDJSON 串流：可能先 login、再 confirm */
  async function apiRunStream(body, onEvent) {
    const res = await fetch(API + '/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const ctype = res.headers.get('content-type') || '';
    if (!res.ok && !ctype.includes('ndjson')) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || data.message || 'HTTP ' + res.status);
    }
    // 非串流（準備失敗等）
    if (!ctype.includes('ndjson')) {
      const data = await res.json().catch(() => ({}));
      if (!data.ok) throw new Error(data.error || '執行失敗');
      if (onEvent) await onEvent(data);
      return data;
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let last = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split('\n');
      buf = parts.pop() || '';
      for (const line of parts) {
        if (!line.trim()) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        last = ev;
        if (onEvent) await onEvent(ev);
        if (ev.phase === 'error') throw new Error(ev.error || '執行失敗');
      }
    }
    if (buf.trim()) {
      try {
        const ev = JSON.parse(buf);
        last = ev;
        if (onEvent) await onEvent(ev);
        if (ev.phase === 'error') throw new Error(ev.error || '執行失敗');
      } catch (e) {
        if (e.message && e.message !== '執行失敗') throw e;
      }
    }
    return last;
  }

  let lastSessionId = '';
  let lastLiveUrl = '';
  let lastModalPhase = '';
  let heartbeatTimer = null;

  function stopHeartbeat() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function startHeartbeat() {
    stopHeartbeat();
    if (!lastSessionId) return;
    // 每 45 秒輕觸 session，避免 idle 關閉（keep_alive 上限 10 分鐘）
    heartbeatTimer = setInterval(() => {
      if (!lastSessionId) return;
      api('/api/session/live', { sessionId: lastSessionId })
        .then((data) => {
          if (data?.liveViewUrl) {
            lastLiveUrl = data.liveViewUrl;
            const tab = el('sf591-open-tab');
            if (tab) tab.href = data.liveViewUrl;
          }
          if (data?.screenshot) {
            const shot = el('sf591-shot');
            if (shot) shot.src = data.screenshot;
          }
        })
        .catch(() => {});
    }, 45000);
  }

  function showConfirm(data) {
    const modal = el('sf591-modal');
    const shot = el('sf591-shot');
    const tab = el('sf591-open-tab');
    const hint = el('sf591-modal-hint');
    const title = el('sf591-modal-title');
    const sub = el('sf591-modal-sub');
    const doneBtn = el('sf591-btn-done');
    const url = data.liveViewUrl || '';
    lastSessionId = data.sessionId || lastSessionId || '';
    lastLiveUrl = url || lastLiveUrl || '';
    const isLogin = data.phase === 'login' || data.needManualLogin;
    lastModalPhase = isLogin ? 'login' : 'confirm';

    if (title) title.textContent = isLogin ? '請登入 591' : '後台已填完—請確認刊登';
    if (sub) {
      sub.textContent = isLogin
        ? '在 591 分頁用「密碼登入」自行輸入帳密；登入成功後回到工具箱按下方 Done。'
        : '在 591 分頁核對後按「確認刊登」，再回到工具箱按下方 Done。';
    }
    if (tab) {
      tab.href = url || '#';
      tab.classList.toggle('pointer-events-none', !url);
      tab.classList.toggle('opacity-50', !url);
      tab.textContent = isLogin ? '開啟 591 登入分頁' : '開啟 591 確認畫面（新分頁）';
    }
    if (doneBtn) {
      doneBtn.disabled = !lastSessionId;
      doneBtn.textContent = isLogin ? 'Done（已登入，繼續填表）' : 'Done（已確認刊登）';
    }
    if (hint) {
      hint.textContent = url
        ? '不要用分頁右上角的內頁按鈕；請回工具箱按綠色 Done。'
        : '尚無連結。請按「重新取得連結」，或重跑開始上架。';
    }
    if (shot) {
      if (data.screenshot) {
        shot.src = data.screenshot;
        shot.classList.remove('hidden');
      } else {
        shot.removeAttribute('src');
      }
    }
    const frame = el('sf591-frame');
    if (frame) {
      frame.removeAttribute('src');
      frame.classList.add('hidden');
    }
    modal?.classList.remove('hidden');
    startHeartbeat();
  }

  async function sendToolboxDone(action) {
    const hint = el('sf591-modal-hint');
    const doneBtn = el('sf591-btn-done');
    const failBtn = el('sf591-btn-fail');
    if (!lastSessionId) {
      if (hint) hint.textContent = '沒有 session，請重新按「開始上架」。';
      return;
    }
    if (doneBtn) doneBtn.disabled = true;
    if (failBtn) failBtn.disabled = true;
    if (hint) hint.textContent = action === 'fail' ? '已送出 Fail…' : '已送出 Done，後台繼續處理中…';
    try {
      await api('/api/session/done', { sessionId: lastSessionId, action: action || 'done' });
      status(action === 'fail' ? '已按 Fail' : '已按 Done，請稍候…');
      if (action === 'fail') {
        await logUpdate({ status: 'failed', errorMsg: '業務按 Fail', sessionId: lastSessionId });
      } else if (lastModalPhase === 'confirm') {
        await logUpdate({ status: 'published', sessionId: lastSessionId });
        await promptListingResult();
      } else {
        // 登入階段 Done：只更新 session，狀態仍為 started，等 confirm 再標 awaiting_confirm
        await logUpdate({ sessionId: lastSessionId });
      }
    } catch (e) {
      if (hint) hint.textContent = '送出失敗：' + (e.message || e);
      if (doneBtn) doneBtn.disabled = false;
      if (failBtn) failBtn.disabled = false;
      void logUpdate({ status: 'failed', errorMsg: String(e.message || e).slice(0, 1000) });
    }
  }

  function closeConfirm() {
    stopHeartbeat();
    el('sf591-modal')?.classList.add('hidden');
    const frame = el('sf591-frame');
    if (frame) frame.removeAttribute('src');
  }

  async function reconnectLiveView() {
    const hint = el('sf591-modal-hint');
    const btn = el('sf591-btn-relive');
    if (!lastSessionId) {
      if (hint) hint.textContent = '沒有 session，請重新按「開始上架」。';
      return;
    }
    if (hint) hint.textContent = '重新取得連結中…';
    if (btn) btn.disabled = true;
    try {
      const data = await api('/api/session/live', { sessionId: lastSessionId });
      if (!data.liveViewUrl) throw new Error(data.error || '無法取得 Live View');
      lastLiveUrl = data.liveViewUrl;
      const tab = el('sf591-open-tab');
      if (tab) {
        tab.href = data.liveViewUrl;
        tab.classList.remove('pointer-events-none', 'opacity-50');
        tab.textContent = '開啟 591 確認畫面（新分頁）';
      }
      if (data.screenshot) {
        const shot = el('sf591-shot');
        if (shot) shot.src = data.screenshot;
      }
      if (hint) hint.textContent = '連結已更新，請再點綠色按鈕開啟。';
      startHeartbeat();
    } catch (e) {
      if (hint) hint.textContent = '失敗：' + (e.message || e) + '（請重跑開始上架）';
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  el('sf591-btn-relive')?.addEventListener('click', () => reconnectLiveView());
  el('sf591-btn-done')?.addEventListener('click', () => sendToolboxDone('done'));
  el('sf591-btn-fail')?.addEventListener('click', () => sendToolboxDone('fail'));
  el('sf591-btn-refresh-logs')?.addEventListener('click', () => loadMyLogs());
  el('sf591-btn-paste-url')?.addEventListener('click', () => promptListingResult());

  form.elements.namedItem('billingMode')?.addEventListener('change', syncBillingModeUi);
  syncBillingModeUi();

  el('sf591-btn-parse-addr')?.addEventListener('click', () => {
    parseFullAddress();
    warnDuplicateAddress();
  });
  const fullAddr = form.elements.namedItem('fullAddress');
  fullAddr?.addEventListener('paste', () =>
    setTimeout(() => {
      parseFullAddress();
      warnDuplicateAddress();
    }, 50)
  );
  fullAddr?.addEventListener('change', () => {
    parseFullAddress();
    warnDuplicateAddress();
  });
  fullAddr?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      parseFullAddress();
      warnDuplicateAddress();
    }
  });
  ['region', 'section', 'street', 'lane', 'alley', 'number', 'floor'].forEach((name) => {
    form.elements.namedItem(name)?.addEventListener('change', warnDuplicateAddress);
    form.elements.namedItem(name)?.addEventListener('blur', warnDuplicateAddress);
  });

  form.elements.namedItem('posterName')?.addEventListener('change', scheduleLicenseLookup);
  form.elements.namedItem('posterName')?.addEventListener('blur', scheduleLicenseLookup);
  form.elements.namedItem('region')?.addEventListener('change', scheduleBrokerLookup);
  form.elements.namedItem('region')?.addEventListener('blur', scheduleBrokerLookup);

  el('sf591-btn-license')?.addEventListener('click', () => autoLookupLicense());
  el('sf591-btn-broker')?.addEventListener('click', () => autoLookupBroker());

  /* ---------- 公司系統帶入：業務本人電話、物件車位（處長 12/14 21:49） ----------
   * 同網域 Pages Function /api/sf591-sysinfo（唯讀查 skyfunsystem.com）。
   * 任何失敗一律靜默（只在欄位旁小字提示），不擋流程；stop／disabled 後本頁不再重打。
   * 使用者手動改過的欄位絕不覆蓋；只有「空白」或「仍是上次自動帶入的值」才會被帶入。 */
  const SYS_API = '/api/sf591-sysinfo';
  const SYS_FIELDS = ['contactPhone', 'carParking', 'carType', 'carFee', 'motoParking', 'motoFee'];
  const SYS_PHONE_KEY = 'sf591-sys-phone';
  const sysState = {
    off: false, // stop／disabled／404 後本頁不再打
    userEdited: new Set(),
    auto: {}, // 欄位名 → 上次自動帶入的值
    phoneAskedFor: '',
    parkingKey: '',
    parkingSeq: 0,
    parkingTimer: null,
  };

  function sysField(name) {
    return form.elements.namedItem(name);
  }

  function sysHint(id, text) {
    const h = el(id);
    if (h) h.textContent = text || '';
  }

  SYS_FIELDS.forEach((name) => {
    const f = sysField(name);
    if (!f) return;
    const mark = (e) => {
      // 真人操作（isTrusted），或值已不是自動帶入的值 → 視為手改，之後不覆蓋
      if (e.isTrusted || f.value !== sysState.auto[name]) sysState.userEdited.add(name);
    };
    f.addEventListener('input', mark);
    f.addEventListener('change', mark);
  });

  /** 自動帶入單一欄位；手改過不動。回傳是否已寫入 */
  function sysSetAuto(name, value) {
    const f = sysField(name);
    if (!f || sysState.userEdited.has(name)) return false;
    f.value = String(value);
    sysState.auto[name] = f.value;
    return true;
  }

  async function sysApi(payload, retried) {
    if (sysState.off) return null;
    const token = authToken();
    if (!token) return null;
    try {
      const res = await fetch(SYS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ token, ...payload }),
      });
      if (res.status === 404) {
        sysState.off = true;
        return null;
      }
      let j = null;
      try {
        j = await res.json();
      } catch {
        j = null;
      }
      if (!j || typeof j !== 'object') {
        sysState.off = true; // 非 JSON（服務未部署）→ 本頁不再打
        return null;
      }
      if (j.stop || j.code === 'disabled') sysState.off = true;
      if (j.code === 'throttle' && !retried) {
        // 同一人 5 秒內只能查一次（電話＋車位前後腳）→ 稍後自動補查一次
        const wait = Math.min(10, Math.max(1, Number(j.retryAfter) || 5)) * 1000 + 300;
        await new Promise((r) => setTimeout(r, wait));
        return sysApi(payload, true);
      }
      return j;
    } catch {
      return null;
    }
  }

  function applySysPhone(value) {
    const f = sysField('contactPhone');
    if (!f || !value) return false;
    if (sysState.userEdited.has('contactPhone')) return false;
    if (f.value.trim() === '' || f.value === sysState.auto.contactPhone) {
      sysSetAuto('contactPhone', value);
      sysHint('sf591-phone-hint', '已由公司系統帶入，可自行修改');
      return true;
    }
    return false;
  }

  async function prefillPhoneFromSystem() {
    const name = toolboxDisplayName();
    if (!name || sysState.phoneAskedFor === name || sysState.off) return;
    sysState.phoneAskedFor = name;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SYS_PHONE_KEY) || 'null');
      if (saved && saved.n === name && saved.v) {
        applySysPhone(saved.v);
        return;
      }
    } catch {
      /* ignore */
    }
    const j = await sysApi({ want: ['phone'] });
    if (!j) return;
    if (!j.ok) {
      if (j.stop) sysHint('sf591-phone-hint', '暫時無法從公司系統帶入，請自行填寫');
      return;
    }
    const v = j.phone && j.phone.value ? String(j.phone.value) : '';
    if (!v) {
      if (!String(sysField('contactPhone')?.value || '').trim()) sysHint('sf591-phone-hint', '公司系統查無電話，請自行填寫');
      return;
    }
    try {
      sessionStorage.setItem(SYS_PHONE_KEY, JSON.stringify({ n: name, v }));
    } catch {
      /* ignore */
    }
    applySysPhone(v);
  }

  function sysAddrKey(s) {
    let t = String(s || '');
    try {
      t = t.normalize('NFKC');
    } catch {
      /* ignore */
    }
    return t.replace(/\s+/g, '').replace(/台/g, '臺');
  }

  function scheduleParkingLookup() {
    if (sysState.parkingTimer) clearTimeout(sysState.parkingTimer);
    sysState.parkingTimer = setTimeout(() => {
      sysState.parkingTimer = null;
      void lookupParkingFromSystem();
    }, 800);
  }

  function parkingHintText(p, applied) {
    const car = p.car || {};
    const moto = p.moto || {};
    const parts = [];
    const feeNote = (n) => '（停車管理費 ' + n + ' 元／月，請確認是否同車位費）';
    if (car.has === true || car.has === false) {
      let s = '汽車 ' + (car.has ? '有' : '無');
      if (car.has && car.type) s += '（' + car.type + '）';
      if (applied.carFee) s += feeNote(car.fee);
      parts.push(s);
    }
    if (moto.has === true || moto.has === false) {
      let s = '機車 ' + (moto.has ? '有' : '無');
      if (applied.motoFee) s += feeNote(moto.fee);
      parts.push(s);
    }
    return '已由公司系統物件資料帶入：' + parts.join('、') + '；可自行修改';
  }

  async function lookupParkingFromSystem() {
    if (sysState.off) return;
    const addr = String(sysField('fullAddress')?.value || '').trim();
    const key = sysAddrKey(addr);
    if (key.length < 6 || key === sysState.parkingKey) return;
    sysState.parkingKey = key;
    const seq = ++sysState.parkingSeq;
    const j = await sysApi({ want: ['parking'], address: addr });
    if (seq !== sysState.parkingSeq) return; // 已換地址，舊結果丟掉
    if (!j || !j.ok) {
      if (j && j.stop) sysHint('sf591-parking-hint', '暫時無法從公司系統帶入車位，請自行確認');
      if (!j || !(j.stop || j.code === 'disabled')) sysState.parkingKey = ''; // 一時失敗：之後同地址可再查
      return;
    }
    const p = j.parking;
    if (!p) {
      sysHint('sf591-parking-hint', '公司系統查無相同地址的車位資料，未帶入，請自行確認');
      return;
    }
    const car = p.car || {};
    const moto = p.moto || {};
    if (car.has == null && moto.has == null) {
      sysHint('sf591-parking-hint', '公司系統沒有車位資料，未帶入，請自行確認');
      return;
    }
    const applied = {};
    if (car.has === true || car.has === false) applied.carParking = sysSetAuto('carParking', car.has ? '1' : '0');
    if (car.has === true && car.type) applied.carType = sysSetAuto('carType', car.type);
    if (car.has === true && car.fee != null) applied.carFee = sysSetAuto('carFee', car.fee);
    if (moto.has === true || moto.has === false) applied.motoParking = sysSetAuto('motoParking', moto.has ? '1' : '0');
    if (moto.has === true && moto.fee != null) applied.motoFee = sysSetAuto('motoFee', moto.fee);
    sysHint('sf591-parking-hint', parkingHintText(p, applied));
  }

  el('sf591-btn-parse-addr')?.addEventListener('click', scheduleParkingLookup);
  fullAddr?.addEventListener('change', scheduleParkingLookup);
  fullAddr?.addEventListener('blur', scheduleParkingLookup);

  /** 上架人姓名＝工具箱登入使用者本名 */
  function toolboxDisplayName() {
    try {
      const u = window.skyfunAuth?.getUser?.();
      const name = String(u?.name || '').trim();
      // 排除身分證當 username 誤填進 name 的情況
      if (name && !/^[A-Za-z][12]\d{8}$/.test(name) && name.length >= 2) return name;
    } catch {
      /* ignore */
    }
    return '';
  }

  function prefillPosterFromToolbox(force) {
    const poster = form.elements.namedItem('posterName');
    const contact = form.elements.namedItem('contactName');
    const name = toolboxDisplayName();
    if (!name || !poster) return false;
    if (!force && poster.value && poster.value.trim() !== name) return false;
    if (!poster.value || force || poster.value.trim() === name) {
      poster.value = name;
      if (contact && (!contact.value || contact.value.trim() === name)) contact.value = name;
      scheduleLicenseLookup();
      void prefillPhoneFromSystem(); // 同一登入名每頁只查一次
      return true;
    }
    return false;
  }

  document.addEventListener('skyfun-auth-ready', () => {
    prefillPosterFromToolbox(true);
    void loadMyLogs();
  });
  // 進入 591 頁時再帶一次（auth 通常已就緒）
  const pageEl = document.getElementById('page-business-591-listing');
  if (pageEl && typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(() => {
      if (!pageEl.classList.contains('hidden')) {
        prefillPosterFromToolbox(true);
        void loadMyLogs();
        pingExtension();
        flushExtPending();
      }
    });
    mo.observe(pageEl, { attributes: true, attributeFilter: ['class'] });
  }
  // auth 腳本在後面載入：短暫重試
  let tries = 0;
  const boot = setInterval(() => {
    tries += 1;
    const ok = prefillPosterFromToolbox(true);
    if (ok || tries >= 20) {
      clearInterval(boot);
      void loadMyLogs();
    }
  }, 300);

  async function runPrepare() {
    const btn = el('sf591-btn-prepare');
    const prepSt = el('sf591-prepare-status');
    const setPrep = (msg, cls) => {
      if (prepSt) {
        prepSt.textContent = msg || '';
        prepSt.className = 'text-xs ' + (cls || 'text-slate-600');
      }
      status(msg || '');
    };
    const prevLabel = btn?.textContent || '';
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = '產生中…';
      }
      setPrep('正在產生標題／開場（約數秒）…', 'text-amber-700');
      const req = formToListing();
      // 業務員＝登入工具箱的本人
      const me = toolboxDisplayName();
      if (me) req.posterName = me;
      const realRegion = normalizeAddr(req.address?.region || '');
      const borrowTemplate = !!realRegion && !TEMPLATE_REGIONS.includes(realRegion);
      if (borrowTemplate) req.address = { ...req.address, region: FALLBACK_TEMPLATE_REGION };
      const data = await api('/api/prepare', { listing: req });
      if (!data?.ok) throw new Error(data?.error || '準備失敗');
      let brokerWarn = '';
      let regionNotes = [];
      if (borrowTemplate && data.listing) {
        // 經紀人換成當地：先用星鴻系統查到的補充資料，否則沿用既有的地區經紀人查詢
        let local = BROKER_OVERRIDES[realRegion] ? { ...BROKER_OVERRIDES[realRegion] } : null;
        if (!local) {
          try {
            const b = await api('/api/broker/lookup', { city: realRegion });
            if (b?.ok && b.broker) local = b.broker;
          } catch {
            /* 下面提示 */
          }
        }
        let localOk = false;
        if (local && formatBrokerLine(local)) {
          const office = String(local.matchNo || '').replace(/^星鴻/, '').replace(/臺/g, '台');
          const abbr = { 新竹縣: '竹縣', 新竹市: '竹市', 嘉義市: '嘉市', 嘉義縣: '嘉縣' }[realRegion] || realRegion.replace(/[市縣]$/, '');
          localOk = !office || office.startsWith(abbr);
          if (!localOk) {
            brokerWarn = `「${realRegion}」在星鴻系統沒有當地經紀人（已查已生效合約），目前帶入的是 ${local.name}（${office.slice(0, 2)}），請確認`;
          }
          data.listing.broker = local;
        } else {
          data.listing.broker = null;
          brokerWarn = `查不到「${realRegion}」的經紀人，內文經紀人那行請手動確認`;
        }
        if (data.listing.description) {
          const r = regionalizeTemplate(data.listing.description, realRegion, local, localOk);
          data.listing.description = r.text;
          regionNotes = r.notes;
        }
      }
      if (!borrowTemplate && realRegion === FALLBACK_TEMPLATE_REGION && data.listing?.description) {
        // 桃園本身：所得／財產標準統一成工具箱承租資格試算的數字
        data.listing.description = regionalizeTemplate(data.listing.description, realRegion, null, true).text;
      }
      if (data.listing?.salesLicense) setLicenseUi(data.listing.salesLicense, true);
      if (data.listing?.broker) setBrokerUi(data.listing.broker);
      else if (borrowTemplate) setBrokerUi(null);
      // 已有標題（AI 依照片產生的，或業務自己打的）就保留，不被後端的規則標題蓋掉
      const curTitle = String(form.elements.namedItem('title')?.value || '').trim();
      if (data.listing && curTitle && curTitle !== lastPrepTitle) data.listing.title = curTitle;
      else if (data.listing?.title) lastPrepTitle = data.listing.title;
      if (data.listing?.title && form.elements.namedItem('title')) {
        form.elements.namedItem('title').value = data.listing.title;
      }
      if (data.listing?.aiBody && form.elements.namedItem('aiBody')) {
        form.elements.namedItem('aiBody').value = data.listing.aiBody;
      }
      const descEl = form.elements.namedItem('description');
      const keptNearby = descEl ? readNearbySection(descEl.value || '') : null;
      let keepUserDesc = false;
      if (data.listing?.description && descEl && String(descEl.value || '').trim()) {
        const curBase = stripNearbySection(descEl.value);
        if (curBase && curBase !== lastPrepDescBase) {
          keepUserDesc = !window.confirm('「完整描述」你改過了，要用新產生的內文覆蓋嗎？\n（按取消＝保留你改的內容）');
        }
      }
      if (data.listing?.description && descEl && !keepUserDesc) {
        let nd = data.listing.description;
        lastPrepDescBase = stripNearbySection(nd);
        // 業務自己改過的生活機能段落：重新準備文案時原樣保留
        if (keptNearby && (!lastNearby || keptNearby !== lastNearby.text)) nd = upsertNearbySection(nd, keptNearby);
        descEl.value = nd;
        data.listing.description = nd;
      }
      const prev = el('sf591-preview');
      if (prev) {
        prev.classList.remove('hidden');
        prev.textContent = (data.listing?.title || '') + '\n\n' + (data.listing?.description || '');
      }
      const src =
        data.copySource === 'workers-ai'
          ? 'Workers AI'
          : data.copySource === 'openai'
            ? 'OpenAI'
            : data.copySource === 'fallback'
              ? '規則備援'
              : data.copySource || 'AI';
      const okMsg =
        `已帶入標題／描述（${src}）` +
        (data.listing?.salesLicense ? `｜${data.listing.salesLicense}` : '') +
        (data.warning ? `｜${data.warning}` : '') +
        (borrowTemplate ? `｜${realRegion}套用桃園內文模板（地區內容已換成當地）` : '') +
        (regionNotes.length ? `｜⚠ ${regionNotes.join('；')}` : '') +
        (brokerWarn ? `｜⚠ ${brokerWarn}` : '');
      setPrep(okMsg, brokerWarn || regionNotes.length ? 'text-amber-700' : 'text-emerald-700');
      return true;
    } catch (e) {
      setPrep('內文產生失敗：' + (e.message || e), 'text-rose-700');
      return false;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = prevLabel || '準備文案（AI 標題＋開場＋模板）';
      }
    }
  }
  el('sf591-btn-prepare')?.addEventListener('click', () => runPrepare());

  // ---- 一顆 AI 按鈕：經紀人 → 照片標題＋附近生活機能（同時）→ 開場＋模板 → 放入生活機能 ----
  let aiAllBusy = false;
  async function aiAll() {
    if (aiAllBusy) return;
    const btn = el('sf591-btn-ai-all');
    const st = el('sf591-prepare-status');
    const say = (m, c) => {
      if (st) {
        st.textContent = m;
        st.className = 'text-xs ' + (c || 'text-slate-600');
      }
    };
    const region = form.elements.namedItem('region')?.value?.trim() || '';
    if (!region) {
      say('請先填地址（至少縣市），再按 AI 一鍵產生', 'text-rose-700');
      form.elements.namedItem('fullAddress')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return;
    }
    aiAllBusy = true;
    const label = btn?.textContent || '';
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'AI 產生中…（約 10～30 秒）';
      }
      say('1/3 帶入地區經紀人…', 'text-amber-700');
      await autoLookupBroker();
      say('2/3 AI 看照片寫標題、查附近生活機能…', 'text-amber-700');
      const titleP = photoItems.length
        ? aiTitleFromPhotos({ auto: true })
        : Promise.resolve(el('sf591-ai-title-status') && (el('sf591-ai-title-status').textContent = '沒有照片，標題改用規則產生（先在上面上傳照片可讓 AI 依照片寫標題）'));
      const nearbyP = fetchNearby({ silent: true });
      await titleP;
      say('3/3 產生開場與內文模板…', 'text-amber-700');
      const ok = await runPrepare();
      const nb = await nearbyP;
      if (ok && nb) applyNearbyToDescription(false);
      if (ok) form.elements.namedItem('title')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    } finally {
      aiAllBusy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = label || 'AI 一鍵產生';
      }
    }
  }
  el('sf591-btn-ai-all')?.addEventListener('click', () => aiAll());

  el('sf591-btn-nearby')?.addEventListener('click', async () => {
    const p = nearbyAddrPayload();
    if (lastNearby && lastNearby.key === nearbyKey(p)) {
      // 同地址再按：直接套用（沒改過才覆蓋）
      if (applyNearbyToDescription(false)) setNearbyStatus('已更新內文的【生活機能】', 'text-emerald-700');
      return;
    }
    const r = await fetchNearby({ silent: false });
    if (r) applyNearbyToDescription(false);
  });

  el('sf591-modal-close')?.addEventListener('click', closeConfirm);
  el('sf591-modal')?.addEventListener('click', (e) => {
    if (e.target === el('sf591-modal')) closeConfirm();
  });

  async function validateBeforeStart() {
    if (!form.reportValidity()) {
      status('請補齊必填欄位（標 * 者）');
      return null;
    }
    if (!photoItems.length) {
      status('請至少上傳 1 張照片（建議 5 張以上）');
      el('sf591-dropzone')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      return null;
    }
    const listing = formToListing();
    const bt = listing.layout?.buildTime || {};
    if (bt.type === 'complete' && (bt.year == null || !Number.isFinite(Number(bt.year)))) {
      status('選「成屋」時請填建築完工的民國年');
      form.elements.namedItem('buildYear')?.focus();
      return null;
    }
    if (warnDuplicateAddress()) {
      const go = window.confirm('偵測到你曾上架過相同地址，確定要繼續上架嗎？');
      if (!go) return null;
    }
    return listing;
  }

  el('sf591-btn-local')?.addEventListener('click', async () => {
    const btn = el('sf591-btn-local');
    if (extOutdated()) {
      updateExtUi();
      el('sf591-ext-banner')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      status(`擴充功能是舊版 v${extVersion}，填不到 591 新表單。請先依上方步驟更新到 v${EXT_MIN_VERSION}，再按一次上架。`);
      return;
    }
    const listing = await validateBeforeStart();
    if (!listing) return;

    if (!extInstalled) {
      el('sf591-ext-banner')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      updateExtUi();
      pingExtension();
      status('尚未偵測到擴充。請先依上方步驟安裝，或暫時使用「備援：雲端上架」。');
      return;
    }

    logId = null;
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = '開啟中…';
      }
      status('寫入上架紀錄並交給擴充…');
      // 紀錄失敗不擋本機流程
      try {
        await logStart(listing);
      } catch (e) {
        console.warn('[sf591] logStart failed', e);
      }
      postToExt({
        type: 'startLocalListing',
        listing: listingForExtension(listing),
        logId: logId,
      });
      status('已送出給擴充，正在開啟 591…');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '在我的瀏覽器開 591 上架';
      }
    }
  });

  el('sf591-btn-run')?.addEventListener('click', async () => {
    const btn = el('sf591-btn-run');
    const listing = await validateBeforeStart();
    if (!listing) return;

    logId = null;
    try {
      if (btn) {
        btn.disabled = true;
        btn.textContent = '後台執行中…';
      }
      status('後台準備中…接著會開啟 591 登入分頁，請自行輸入帳密');
      await logStart(listing);
      const data = await apiRunStream(
        { listing },
        async (ev) => {
          if (ev.phase === 'status' && ev.message) status(ev.message);
          if (ev.listing?.salesLicense) setLicenseUi(ev.listing.salesLicense, true);
          if (ev.listing?.broker) setBrokerUi(ev.listing.broker);
          if (ev.listing?.description && form.elements.namedItem('description')) {
            form.elements.namedItem('description').value = ev.listing.description;
          }
          if (ev.listing?.title) {
            const prev = el('sf591-preview');
            if (prev) {
              prev.classList.remove('hidden');
              prev.textContent = (ev.listing.title || '') + '\n\n' + (ev.listing.description || '');
            }
          }
          if (ev.sessionId) lastSessionId = ev.sessionId;
          // 開 591 分頁；Done 一定在工具箱按（不用內頁按鈕）
          if (ev.phase === 'login' && ev.liveViewUrl) {
            status(ev.message || '請在 591 分頁登入，再回工具箱按 Done');
            showConfirm({ ...ev, needManualLogin: true });
            void logUpdate({ sessionId: ev.sessionId || lastSessionId });
            try {
              window.open(ev.liveViewUrl, '_blank', 'noopener,noreferrer');
            } catch {
              /* 被擋則靠「開啟 591 分頁」 */
            }
          }
          if (ev.phase === 'confirm' && ev.liveViewUrl) {
            status(ev.message || '後台已填完，請確認刊登後回工具箱按 Done');
            showConfirm(ev);
            void logUpdate({
              status: 'awaiting_confirm',
              sessionId: ev.sessionId || lastSessionId,
            });
            try {
              window.open(ev.liveViewUrl, '_blank', 'noopener,noreferrer');
            } catch {
              /* ignore */
            }
          }
          if (ev.phase === 'error') {
            void logUpdate({
              status: 'failed',
              errorMsg: String(ev.error || '執行失敗').slice(0, 1000),
              sessionId: ev.sessionId || lastSessionId,
            });
          }
        }
      );

      if (data?.phase === 'confirm' || data?.ok) {
        /* 已在 onEvent 處理 */
      } else if (data && !data.ok) {
        throw new Error(data.error || '執行失敗');
      }
    } catch (e) {
      status('失敗：' + (e.message || e));
      void logUpdate({
        status: 'failed',
        errorMsg: String(e.message || e).slice(0, 1000),
        sessionId: lastSessionId,
      });
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '開始上架（後台執行）';
      }
    }
  });
})();
