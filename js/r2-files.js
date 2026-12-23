/*
 * 星鴻工具箱：檔案搬遷到 Cloudflare R2（全 13 桶，雙軌相容）
 *
 * 策略：
 * - 資料庫一律不改：各表存的仍是 Supabase 公開網址／原路徑；私有桶仍由 edge function 回傳 Supabase 簽名網址。
 *   R2 沒有的檔案 Worker 會 302 回 Supabase，因此讀取永遠有退路。
 * - 啟用網域：正式站（toolbox.skyfunsystem.com，完全相等比對）、測試站（skyfun-toolbox-preview.pages.dev
 *   與其部署子網域）、localhost、127.0.0.1。啟用時：
 *   - 上傳「雙寫」：先 PUT 到 Worker（R2），再照原流程寫 Supabase（原流程仍為必要步驟）；
 *     R2 失敗只 console.warn，不擋使用者。
 *   - 讀取：Supabase 公開網址（9 個公開桶）→ Worker /f/<bucket>/<key>（R2 沒有時 Worker 會 302 回 Supabase）；
 *     私有桶（4 個）簽名網址 → Worker /s?u=<簽名網址>（Worker 驗證簽名仍有效；R2 沒有時 302 回原網址）。
 *   - 私有桶由 edge function 寫入 Supabase 後，呼叫 mirrorSigned(urls) 依桶分組 POST /mirror/<bucket>
 *     （每批最多 10 個）把剛存的私有檔同步到 R2。mirrorSubsidy 為第一階段舊名，仍可使用。
 *   - 刪除：Supabase 原檔刪除成功後，呼叫 DELETE /f/<bucket>/<key> 同步刪 R2 複本。
 * - 其他未知網域（例如 skyfun-toolbox.pages.dev、偽裝子網域）enabled() 為 false，所有函式原樣回傳輸入、
 *   不發任何額外請求。
 * - Worker 只接受 [A-Za-z0-9._/-] 組成的 key；含其他字元（例如中文檔名）的網址維持原網址不轉換。
 *
 * 緊急關閉（正式站、測試站、本機皆有效；僅影響該瀏覽器）：瀏覽器 console 執行 localStorage.setItem('toolboxR2Off', '1') 後重新整理；
 * 恢復：localStorage.removeItem('toolboxR2Off')。
 * 本檔不含任何金鑰；上傳用的是使用者自己的工具箱登入 token。
 */
(function () {
  'use strict';

  var BASE = 'https://skyfun-toolbox-files.dahwork123.workers.dev';
  var SUPA = 'https://xpbownhiedurytlyqszu.supabase.co';
  var PUBLIC_BUCKETS = [
    'fin-report', 'biz-system-change',
    'admin-lvr-audit', 'admin-qa-images', 'service-star', 'admin-qa-files',
    'complaint-desk', 'toolbox-feedback', 'hr-report'
  ];
  var PRIVATE_BUCKETS = ['subsidy-checkin', 'petitions', 'object-cancel', 'filing-preview'];
  /* 可經 Worker /upload 上傳的桶（= 9 個公開桶；Worker 另會檢查登入與路徑） */
  var UPLOAD_BUCKETS = PUBLIC_BUCKETS.slice();
  /* 第一階段桶上傳規則不變；其餘新桶 Worker 要求「副檔名與 Content-Type 對應」 */
  var PHASE1_UPLOAD = ['fin-report', 'biz-system-change'];
  var EXT_MIME = {
    jpg: ['image/jpeg'], jpeg: ['image/jpeg'], png: ['image/png'], gif: ['image/gif'], webp: ['image/webp'],
    heic: ['image/heic'], heif: ['image/heif'], pdf: ['application/pdf'],
    doc: ['application/msword'],
    docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    xls: ['application/vnd.ms-excel'],
    xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ppt: ['application/vnd.ms-powerpoint'],
    pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    csv: ['text/csv', 'application/vnd.ms-excel'], txt: ['text/plain'],
    zip: ['application/zip', 'application/x-zip-compressed'], mp4: ['video/mp4'], mov: ['video/quicktime']
  };
  var PUBLIC_PREFIX = SUPA + '/storage/v1/object/public/';
  var SIGN_BASE = SUPA + '/storage/v1/object/sign/';
  var UPLOAD_TIMEOUT_MS = 60000;
  var MIRROR_BATCH = 10;
  var DELETE_CONCURRENCY = 3;
  var MAX_KEY_LEN = 300;

  function enabled() {
    try {
      if (window.localStorage && window.localStorage.getItem('toolboxR2Off') === '1') return false;
    } catch (e) { /* localStorage 不可用時視同未關閉 */ }
    var h = '';
    try { h = String((window.location && window.location.hostname) || '').toLowerCase(); } catch (e) { h = ''; }
    if (h === 'toolbox.skyfunsystem.com') return true;
    if (h === 'skyfun-toolbox-preview.pages.dev') return true;
    if (/^[a-z0-9-]+\.skyfun-toolbox-preview\.pages\.dev$/.test(h)) return true;
    if (h === 'localhost' || h === '127.0.0.1') return true;
    return false;
  }

  function isPublicBucket(b) {
    return PUBLIC_BUCKETS.indexOf(b) !== -1;
  }

  function isPrivateBucket(b) {
    return PRIVATE_BUCKETS.indexOf(b) !== -1;
  }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function encodeKey(key) {
    return String(key).split('/').map(function (seg) {
      return encodeURIComponent(safeDecode(seg));
    }).join('/');
  }

  /** 與 Worker 相同的 key 規則（decode 後判斷）；不合法的 key Worker 會回 400，因此不轉換 */
  function isWorkerKey(rawKey) {
    var k = String(rawKey).split('/').map(safeDecode).join('/');
    if (!k || k.length > MAX_KEY_LEN) return false;
    if (k.charAt(0) === '/' || k.charAt(k.length - 1) === '/') return false;
    if (k.indexOf('//') !== -1 || k.indexOf('..') !== -1 || k.indexOf('\\') !== -1) return false;
    if (!/^[A-Za-z0-9._\/-]+$/.test(k)) return false;
    return k.split('/').every(function (seg) { return seg !== '' && seg !== '.'; });
  }

  /** 解析成 { bucket, key }；無法辨識回 null */
  function parsePublic(url, bucket) {
    if (typeof url !== 'string') return null;
    var u = url.trim();
    if (!u) return null;
    if (/^https?:\/\//i.test(u)) {
      if (u.indexOf(PUBLIC_PREFIX) !== 0) return null;
      var rest = u.slice(PUBLIC_PREFIX.length).split(/[?#]/)[0];
      var slash = rest.indexOf('/');
      if (slash <= 0) return null;
      var b = rest.slice(0, slash);
      var key = rest.slice(slash + 1);
      if (!isPublicBucket(b) || !key || !isWorkerKey(key)) return null;
      return { bucket: b, key: key };
    }
    /* 相對 key：需有 bucket，排除其他 scheme（blob:、data: 等）與絕對路徑 */
    if (!bucket || !isPublicBucket(bucket)) return null;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.charAt(0) === '/' || u.indexOf('//') === 0) return null;
    var k = u.split(/[?#]/)[0];
    if (!k || !isWorkerKey(k)) return null;
    return { bucket: bucket, key: k };
  }

  /** 私有桶簽名網址 → { bucket, key }；不是 4 個私有桶的簽名網址回 null */
  function parseSigned(u) {
    if (typeof u !== 'string' || u.indexOf(SIGN_BASE) !== 0) return null;
    var rest = u.slice(SIGN_BASE.length);
    var slash = rest.indexOf('/');
    if (slash <= 0) return null;
    var b = rest.slice(0, slash);
    if (!isPrivateBucket(b)) return null;
    var key = rest.slice(slash + 1).split(/[?#]/)[0];
    if (!key || !isWorkerKey(key)) return null;
    return { bucket: b, key: key };
  }

  function workerFileUrl(p) {
    return BASE + '/f/' + p.bucket + '/' + encodeKey(p.key);
  }

  function readUrl(url, bucket) {
    if (!enabled()) return url;
    var p = parsePublic(url, bucket);
    return p ? workerFileUrl(p) : url;
  }

  function downloadUrl(url, filename, bucket) {
    if (!enabled()) return url;
    var p = parsePublic(url, bucket);
    if (!p) return url;
    var out = workerFileUrl(p);
    var fn = filename == null ? '' : String(filename);
    if (fn) out += '?download=' + encodeURIComponent(fn);
    return out;
  }

  function isSignedUrl(u) {
    return !!parseSigned(u);
  }

  function signedUrl(u) {
    if (!enabled()) return u;
    return parseSigned(u) ? BASE + '/s?u=' + encodeURIComponent(u) : u;
  }

  /** 公開網址或私有簽名網址都可：自動選 readUrl／signedUrl */
  function anyUrl(u, bucket) {
    if (!enabled()) return u;
    if (parseSigned(u)) return signedUrl(u);
    return readUrl(u, bucket);
  }

  function extOf(path) {
    var m = /\.([A-Za-z0-9]+)$/.exec(String(path || ''));
    return m ? m[1].toLowerCase() : '';
  }

  /** 新桶 Worker 要求副檔名與 Content-Type 對應：不對應時改用副檔名對應的 MIME */
  function uploadContentType(bucket, path, contentType) {
    var ct = String(contentType || '').split(';')[0].trim().toLowerCase();
    if (PHASE1_UPLOAD.indexOf(bucket) !== -1) return contentType || 'application/octet-stream';
    var allowed = EXT_MIME[extOf(path)];
    if (!allowed) return contentType || 'application/octet-stream';
    return allowed.indexOf(ct) !== -1 ? ct : allowed[0];
  }

  async function upload(bucket, path, file, contentType, token) {
    if (!enabled()) return { ok: false, status: 0, error: 'disabled' };
    var ctrl = null;
    var timer = null;
    try {
      if (UPLOAD_BUCKETS.indexOf(bucket) === -1) return { ok: false, status: 0, error: 'bad bucket' };
      if (!path || !file) return { ok: false, status: 0, error: 'missing path or file' };
      ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      if (ctrl) timer = setTimeout(function () { ctrl.abort(); }, UPLOAD_TIMEOUT_MS);
      var res = await fetch(BASE + '/upload/' + bucket + '/' + encodeKey(path), {
        method: 'PUT',
        headers: {
          'X-Toolbox-Token': String(token || ''),
          'Content-Type': uploadContentType(bucket, path, contentType)
        },
        body: file,
        signal: ctrl ? ctrl.signal : undefined
      });
      if (res.ok) return { ok: true, status: res.status };
      var msg = '';
      try { msg = await res.text(); } catch (e) { msg = ''; }
      return { ok: false, status: res.status, error: String(msg || ('HTTP ' + res.status)).slice(0, 300) };
    } catch (err) {
      return { ok: false, status: 0, error: String((err && (err.name === 'AbortError' ? 'timeout' : err.message)) || err) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 雙寫小幫手：呼叫 upload，失敗只 console.warn，永遠不 throw */
  async function uploadQuiet(bucket, path, file, contentType, token) {
    try {
      var r = await upload(bucket, path, file, contentType, token);
      if (r && !r.ok && r.error !== 'disabled') console.warn('[R2] ' + bucket + ' upload', r.status, r.error);
      return r;
    } catch (err) {
      console.warn('[R2] ' + bucket + ' upload', err);
      return { ok: false, status: 0, error: String(err) };
    }
  }

  /** 私有桶簽名網址同步到 R2：依網址中的桶名分組，各自 POST /mirror/<bucket>，每批最多 10 個 */
  async function mirrorSigned(urls) {
    if (!enabled()) return { ok: false, skipped: true };
    try {
      var seen = {};
      var groups = {};
      var order = [];
      var count = 0;
      (Array.isArray(urls) ? urls : []).forEach(function (u) {
        var p = parseSigned(u);
        if (!p || seen[u]) return;
        seen[u] = 1;
        if (!groups[p.bucket]) { groups[p.bucket] = []; order.push(p.bucket); }
        groups[p.bucket].push(u);
        count++;
      });
      if (!count) return { ok: true, count: 0 };
      var allOk = true;
      var buckets = {};
      for (var g = 0; g < order.length; g++) {
        var b = order[g];
        var list = groups[b];
        buckets[b] = list.length;
        for (var i = 0; i < list.length; i += MIRROR_BATCH) {
          try {
            var res = await fetch(BASE + '/mirror/' + b, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ urls: list.slice(i, i + MIRROR_BATCH) })
            });
            if (!res.ok) { allOk = false; console.warn('[R2] mirror ' + b + ' HTTP', res.status); }
          } catch (err) {
            allOk = false;
            console.warn('[R2] mirror ' + b, err);
          }
        }
      }
      return { ok: allOk, count: count, buckets: buckets };
    } catch (err) {
      console.warn('[R2] mirror', err);
      return { ok: false, error: String(err) };
    }
  }

  async function syncDelete(bucket, paths) {
    if (!enabled()) return { ok: false, skipped: true };
    try {
      if (!isPublicBucket(bucket)) return { ok: false, error: 'bad bucket' };
      var list = (Array.isArray(paths) ? paths : []).filter(function (p) { return typeof p === 'string' && p; });
      var idx = 0;
      var failed = 0;
      async function worker() {
        while (idx < list.length) {
          var p = list[idx++];
          try {
            var res = await fetch(BASE + '/f/' + bucket + '/' + encodeKey(p), { method: 'DELETE' });
            if (!res.ok && res.status !== 404) { failed++; console.warn('[R2] delete', bucket, p, 'HTTP', res.status); }
          } catch (err) {
            failed++;
            console.warn('[R2] delete', bucket, p, err);
          }
        }
      }
      var workers = [];
      for (var w = 0; w < Math.min(DELETE_CONCURRENCY, list.length); w++) workers.push(worker());
      await Promise.all(workers);
      return { ok: failed === 0, count: list.length, failed: failed };
    } catch (err) {
      console.warn('[R2] delete', err);
      return { ok: false, error: String(err) };
    }
  }

  /**
   * 經 Worker 取得 Blob（公開桶網址／相對 key＋bucket，或私有桶簽名網址）。
   * 停用、無法轉換或任何失敗一律回 null，呼叫端應退回原網址／原流程。
   */
  async function fetchBlob(urlOrPath, bucket) {
    if (!enabled()) return null;
    try {
      var u = anyUrl(urlOrPath, bucket);
      if (!u || u === urlOrPath || u.indexOf(BASE + '/') !== 0) return null;
      var res = await fetch(u);
      if (!res.ok) return null;
      return await res.blob();
    } catch (err) {
      return null;
    }
  }

  window.ToolboxR2 = {
    BASE: BASE,
    SUPA: SUPA,
    PUBLIC_BUCKETS: PUBLIC_BUCKETS.slice(),
    PRIVATE_BUCKETS: PRIVATE_BUCKETS.slice(),
    enabled: enabled,
    readUrl: readUrl,
    downloadUrl: downloadUrl,
    signedUrl: signedUrl,
    isSignedUrl: isSignedUrl,
    anyUrl: anyUrl,
    upload: upload,
    uploadQuiet: uploadQuiet,
    mirrorSigned: mirrorSigned,
    mirrorSubsidy: mirrorSigned,
    syncDelete: syncDelete,
    fetchBlob: fetchBlob
  };
})();
