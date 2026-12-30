/* T-126（為倢 2026-12-30）「財會專區新增紀錄每次退件跟補件時間」
 * 案件歷程：前台 js/fin-report.js（案件明細）與財會後台 admin/fin-report-dashboard.html（可展開的「案件歷程」）共用。
 *  - 只在展開該案時才讀一次（同一份清單內有快取），不對列表每一列發請求。
 *  - 呼叫端每次從伺服器重新載入清單、登出／換使用者時呼叫 clearCache()，展開中的案件會重新讀最新歷程。
 *  - 一律用 textContent 輸出，不組 HTML 字串。
 *  - 資料庫尚未套用（RPC 不存在）或其他錯誤：顯示簡短說明＋「目前已知的最後一次資料（非完整歷程）」，不影響原畫面。
 *  - 「查看示意歷程」只在 skyfun-toolbox-preview.pages.dev（含子網域）與 localhost 出現；示意資料不混入真實案件。 */
(function (root) {
  'use strict';

  var KIND_LABEL = {
    submit: '送出案件',
    reject: '退件',
    resubmit: '補件',
    edit: '修改案件（不計補件）',
    processing: '開始處理',
    close: '結案',
    reset: '退回待處理',
    status: '狀態變更'
  };
  var NOTE_LABEL = {
    resubmit: '補件說明',
    edit: '修改說明',
    close: '通過備註',
    reset: '說明'
  };
  var STATUS_LABEL = {
    submitted: '待處理', resubmitted: '已補件・待處理', processing: '處理中', closed: '已結案', rejected: '已退回'
  };
  var UNKNOWN_ACTOR = '未記錄';
  var MISSING_MSG = '案件歷程功能尚未啟用（資料庫待更新），以下只是目前已知的最後一次資料，不是完整歷程。';
  var ERROR_MSG = '案件歷程暫時無法載入，以下只是目前已知的最後一次資料，不是完整歷程。';

  var cache = new Map();
  var cacheGen = 0; /* clearCache 後遞增：清除前發出的請求結果不再寫回畫面 */

  function str(v) { return v == null ? '' : String(v); }

  /** Asia/Taipei，到分鐘：2026/12/30 14:05 */
  function fmtTaipei(v) {
    if (!v) return '時間不明';
    var d = new Date(v);
    if (isNaN(d.getTime())) return '時間不明';
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(d);
      var p = {};
      parts.forEach(function (x) { p[x.type] = x.value; });
      return p.year + '/' + p.month + '/' + p.day + ' ' + (p.hour === '24' ? '00' : p.hour) + ':' + p.minute;
    } catch (_) {
      var t = new Date(d.getTime() + 8 * 3600 * 1000);
      var pad = function (n) { return (n < 10 ? '0' : '') + n; };
      return t.getUTCFullYear() + '/' + pad(t.getUTCMonth() + 1) + '/' + pad(t.getUTCDate()) + ' ' +
        pad(t.getUTCHours()) + ':' + pad(t.getUTCMinutes());
    }
  }

  function isDemoHost(host) {
    var h = str(host).toLowerCase().replace(/\.$/, '');
    if (!h) return false;
    if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || /\.localhost$/.test(h)) return true;
    return h === 'skyfun-toolbox-preview.pages.dev' || /\.skyfun-toolbox-preview\.pages\.dev$/.test(h);
  }

  function currentHost() {
    try { return root.location ? root.location.hostname : ''; } catch (_) { return ''; }
  }

  function isMissingRpc(err) {
    if (!err) return false;
    if (str(err.code) === 'PGRST202' || str(err.code) === '42883') return true;
    var status = Number(err.status || err.statusCode || 0);
    if (status === 404) return true;
    var s = str(err.message || err.error || err);
    return /PGRST202|Could not find the function|function .* does not exist|尚未啟用（資料庫待更新）/i.test(s);
  }

  /** 伺服器列 → 安全的顯示資料；第幾次退件／補件若沒給就依順序補算 */
  function normalizeRows(rows) {
    var list = Array.isArray(rows) ? rows.filter(function (r) { return r && typeof r === 'object' && KIND_LABEL[str(r.kind)]; }) : [];
    var n = { reject: 0, resubmit: 0 };
    return list.map(function (r) {
      var kind = str(r.kind);
      var seq = null;
      if (kind === 'reject' || kind === 'resubmit') {
        n[kind] += 1;
        seq = Number(r.seq) > 0 ? Number(r.seq) : n[kind];
      }
      var actor = str(r.actor).trim();
      return {
        kind: kind,
        seq: seq,
        at: r.at || null,
        actor: actor,
        reason: str(r.reason).trim(),
        note: str(r.note).trim(),
        fromStatus: str(r.fromStatus),
        toStatus: str(r.toStatus),
        legacy: r.legacy === true,
        lastKnown: r.lastKnown === true
      };
    });
  }

  function itemTitle(it) {
    if (it.lastKnown) return it.kind === 'reject' ? '最後一次退件' : (it.kind === 'resubmit' ? '最後一次補件' : KIND_LABEL[it.kind]);
    if (it.seq) return '第 ' + it.seq + ' 次' + KIND_LABEL[it.kind];
    if (it.kind === 'status') {
      var a = STATUS_LABEL[it.fromStatus] || it.fromStatus;
      var b = STATUS_LABEL[it.toStatus] || it.toStatus;
      return KIND_LABEL.status + (a || b ? '（' + (a || '—') + ' → ' + (b || '—') + '）' : '');
    }
    return KIND_LABEL[it.kind];
  }

  /** 目前列上已知的最後一次資料（不是完整歷程） */
  function lastKnownRows(row) {
    var r = row && typeof row === 'object' ? row : {};
    var p = r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload) ? r.payload : {};
    var out = [];
    if (r.createdAt) out.push({ kind: 'submit', at: r.createdAt, actor: str(r.userName || r.fullName), lastKnown: true });
    if (r.rejectedAt) out.push({ kind: 'reject', at: r.rejectedAt, actor: str(r.rejectedBy), reason: str(r.rejectReason), lastKnown: true });
    var resAt = r.resubmittedAt || p.resubmittedAt;
    if (resAt && typeof resAt === 'string') {
      var eh = Array.isArray(p.editHistory) ? p.editHistory.filter(function (e) { return e && typeof e === 'object' && !e.kind; }) : [];
      var last = eh.length ? eh[eh.length - 1] : null;
      out.push({ kind: 'resubmit', at: resAt, actor: last ? str(last.by) : '', note: last ? str(last.note) : '', lastKnown: true });
    }
    out.sort(function (a, b) { return str(a.at) < str(b.at) ? -1 : (str(a.at) > str(b.at) ? 1 : 0); });
    return normalizeRows(out);
  }

  /** 示意資料（假資料），只給 isDemoHost 使用 */
  function demoRows() {
    return normalizeRows([
      { kind: 'submit', at: '2026-12-01T01:12:00Z', actor: '示意・填寫人' },
      { kind: 'reject', seq: 1, at: '2026-12-01T06:30:00Z', actor: '示意・財務', reason: '示意：缺租約第 3 頁' },
      { kind: 'resubmit', seq: 1, at: '2026-12-02T02:05:00Z', actor: '示意・填寫人', note: '示意：已補上租約' },
      { kind: 'edit', at: '2026-12-02T03:40:00Z', actor: '示意・代理人', note: '示意：改聯絡電話' },
      { kind: 'reject', seq: 2, at: '2026-12-03T07:15:00Z', actor: '示意・財務', reason: '示意：金額與合約不符' },
      { kind: 'resubmit', seq: 2, at: '2026-12-04T01:20:00Z', actor: '示意・組長', note: '示意：已更正金額' },
      { kind: 'processing', at: '2026-12-04T05:00:00Z', actor: '' },
      { kind: 'close', at: '2026-12-05T08:45:00Z', actor: '示意・財務', note: '示意：已撥款', legacy: false }
    ]);
  }

  function el(doc, tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /** 歷程清單 DOM（textContent only） */
  function buildList(doc, items) {
    var ol = el(doc, 'ol', 'fhist-list');
    items.forEach(function (it) {
      var li = el(doc, 'li', 'fhist-item fhist-k-' + it.kind);
      var head = el(doc, 'div', 'fhist-head');
      head.appendChild(el(doc, 'span', 'fhist-title', itemTitle(it)));
      head.appendChild(el(doc, 'span', 'fhist-when', fmtTaipei(it.at)));
      if (it.legacy) head.appendChild(el(doc, 'span', 'fhist-tag', '舊資料'));
      li.appendChild(head);
      li.appendChild(el(doc, 'div', 'fhist-meta', '操作人：' + (it.actor || UNKNOWN_ACTOR)));
      if (it.kind === 'reject') li.appendChild(el(doc, 'div', 'fhist-reason', '退件原因：' + (it.reason || '（未填）')));
      if (it.note) li.appendChild(el(doc, 'div', 'fhist-note', (NOTE_LABEL[it.kind] || '備註') + '：' + it.note));
      ol.appendChild(li);
    });
    return ol;
  }

  function summaryText(items) {
    var rj = items.filter(function (x) { return x.kind === 'reject'; }).length;
    var rs = items.filter(function (x) { return x.kind === 'resubmit'; }).length;
    return '退件 ' + rj + ' 次・補件 ' + rs + ' 次';
  }

  var STYLE = [
    '.fhist{margin-top:.75rem;padding:.6rem .75rem;border:1px solid #e2e8f0;border-radius:.6rem;background:#f8fafc;font-size:.82rem;color:#334155;line-height:1.5;text-align:left}',
    '.fhist-top{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem .6rem;margin-bottom:.35rem}',
    '.fhist-h{font-weight:800;color:#0f172a}',
    '.fhist-sum{color:#475569}',
    '.fhist-msg{color:#64748b;margin:.2rem 0}',
    '.fhist-warn{color:#9a3412;background:#fff7ed;border:1px solid #fed7aa;border-radius:.45rem;padding:.3rem .5rem;margin:.25rem 0}',
    '.fhist-list{list-style:none;margin:.25rem 0 0;padding:0 0 0 .7rem;border-left:2px solid #cbd5e1}',
    '.fhist-item{position:relative;margin:0 0 .45rem;padding-left:.3rem;word-break:break-word}',
    '.fhist-item::before{content:"";position:absolute;left:-1.05rem;top:.45rem;width:.55rem;height:.55rem;border-radius:999px;background:#94a3b8}',
    '.fhist-k-reject::before{background:#dc2626}.fhist-k-resubmit::before{background:#2563eb}.fhist-k-close::before{background:#16a34a}',
    '.fhist-head{display:flex;flex-wrap:wrap;gap:.15rem .5rem;align-items:baseline}',
    '.fhist-title{font-weight:700;color:#0f172a}.fhist-k-reject .fhist-title{color:#b91c1c}.fhist-k-resubmit .fhist-title{color:#1d4ed8}',
    '.fhist-when{color:#475569;font-variant-numeric:tabular-nums}',
    '.fhist-tag{font-size:.7rem;padding:0 .4rem;border-radius:999px;background:#e2e8f0;color:#475569}',
    '.fhist-meta,.fhist-reason,.fhist-note{color:#334155}',
    '.fhist-demo-btn{margin-left:auto;font-size:.75rem;padding:.15rem .55rem;border-radius:999px;border:1px dashed #a855f7;background:#faf5ff;color:#7e22ce;cursor:pointer}',
    '.fhist-demo{margin-top:.5rem;padding:.55rem .65rem;border:2px dashed #a855f7;border-radius:.6rem;background:#faf5ff}',
    '.fhist-demo-banner{font-weight:900;color:#fff;background:#9333ea;border-radius:.4rem;padding:.3rem .5rem;margin-bottom:.4rem;text-align:center}',
    '@media (max-width:640px){.fhist{font-size:.8rem;padding:.5rem .55rem}.fhist-demo-btn{margin-left:0}}'
  ].join('\n');

  function ensureStyle(doc) {
    if (!doc || doc.getElementById('fin-history-style')) return;
    var s = doc.createElement('style');
    s.id = 'fin-history-style';
    s.textContent = STYLE;
    (doc.head || doc.documentElement).appendChild(s);
  }

  function renderDemo(doc, box) {
    if (!isDemoHost(currentHost())) return null; // 正式站：不產生任何示意資料
    var wrap = el(doc, 'div', 'fhist-demo');
    wrap.setAttribute('data-fhist-demo', '1');
    wrap.appendChild(el(doc, 'div', 'fhist-demo-banner', '⚠ 示意資料｜非此案件的真實紀錄（只在測試版顯示）'));
    var items = demoRows();
    wrap.appendChild(el(doc, 'div', 'fhist-sum', '（示意）' + summaryText(items)));
    wrap.appendChild(buildList(doc, items));
    box.appendChild(wrap);
    return wrap;
  }

  /**
   * 在 container 裡顯示某案歷程。
   * opts: { id, status, row, scope, load: () => Promise<rpc 結果> }
   */
  function mount(container, opts) {
    if (!container || container.getAttribute('data-fhist-on') === '1') return null;
    var o = opts || {};
    var doc = container.ownerDocument || root.document;
    ensureStyle(doc);
    container.setAttribute('data-fhist-on', '1');
    container.textContent = '';
    var box = el(doc, 'div', 'fhist');
    var top = el(doc, 'div', 'fhist-top');
    top.appendChild(el(doc, 'span', 'fhist-h', '案件歷程'));
    var sum = el(doc, 'span', 'fhist-sum', '');
    top.appendChild(sum);
    if (isDemoHost(currentHost())) {
      var btn = el(doc, 'button', 'fhist-demo-btn', '查看示意歷程');
      btn.type = 'button';
      btn.setAttribute('data-fhist-demo-btn', '1');
      var demo = null;
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (demo) { demo.remove(); demo = null; btn.textContent = '查看示意歷程'; return; }
        demo = renderDemo(doc, box);
        if (demo) btn.textContent = '關閉示意歷程';
      });
      top.appendChild(btn);
    }
    box.appendChild(top);
    var body = el(doc, 'div', 'fhist-body');
    body.appendChild(el(doc, 'p', 'fhist-msg', '載入中…'));
    box.appendChild(body);
    container.appendChild(box);

    function showLastKnown(msg) {
      body.textContent = '';
      body.appendChild(el(doc, 'p', 'fhist-warn', msg));
      var items = lastKnownRows(o.row);
      if (items.length) body.appendChild(buildList(doc, items));
    }

    var key = str(o.scope) + '|' + str(o.id) + '|' + str(o.status);
    var gen = cacheGen;
    var p = cache.get(key);
    if (!p) {
      p = Promise.resolve().then(function () {
        if (typeof o.load !== 'function') throw new Error('no loader');
        return o.load();
      });
      cache.set(key, p);
      var drop = function () { if (cache.get(key) === p) cache.delete(key); };
      p.then(function (res) { if (!res || res.ok !== true) drop(); }, drop);
    }
    /* 等待期間快取被清除（重新載入／換使用者）：舊結果不顯示；容器仍在畫面上就重新讀一次 */
    function stale() {
      if (gen === cacheGen) return false;
      if (container.isConnected !== false && container.getAttribute('data-fhist-on') === '1') {
        container.removeAttribute('data-fhist-on');
        mount(container, o);
      }
      return true;
    }
    return p.then(function (res) {
      if (stale()) return;
      if (!res || res.ok !== true) {
        body.textContent = '';
        body.appendChild(el(doc, 'p', 'fhist-msg', str(res && res.error) || '無法讀取案件歷程'));
        return;
      }
      var items = normalizeRows(res.rows);
      body.textContent = '';
      if (!items.length) {
        body.appendChild(el(doc, 'p', 'fhist-msg', '尚無歷程紀錄（資料庫開始記錄之前的動作不會出現）'));
        return;
      }
      sum.textContent = summaryText(items);
      body.appendChild(buildList(doc, items));
    }, function (err) {
      if (stale()) return;
      showLastKnown(isMissingRpc(err) ? MISSING_MSG : ERROR_MSG);
    }).catch(function () { /* 顯示失敗也不影響原畫面 */ });
  }

  function clearCache() { cache.clear(); cacheGen += 1; }

  /* 登出／換使用者：不留前一位使用者的歷程（呼叫端另外也會清） */
  try {
    var d0 = root.document;
    if (d0 && typeof d0.addEventListener === 'function') {
      d0.addEventListener('skyfun-auth-ready', clearCache);
      d0.addEventListener('click', function (e) {
        var t = e && e.target;
        if (t && typeof t.closest === 'function' && t.closest('#toolbox-logout')) clearCache();
      }, true);
    }
  } catch (_) { /* ignore */ }

  var api = {
    KIND_LABEL: KIND_LABEL,
    fmtTaipei: fmtTaipei,
    isDemoHost: isDemoHost,
    isMissingRpc: isMissingRpc,
    normalizeRows: normalizeRows,
    lastKnownRows: lastKnownRows,
    demoRows: demoRows,
    buildList: buildList,
    summaryText: summaryText,
    itemTitle: itemTitle,
    mount: mount,
    clearCache: clearCache
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FinHistory = api;
})(typeof window !== 'undefined' ? window : globalThis);
