/**
 * 業務主管專區：星鴻／星華領款收據處長照會登記（領據照會完成）
 * 送出後寫入財會案件，財會後台分類「領據照會完成」可查看。
 */
(function () {
  'use strict';

  const ISSUE = '領據照會完成';

  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function sessionUser() {
    try { return window.skyfunAuth?.getUser?.() || {}; } catch (_) { return {}; }
  }

  function taipeiParts(date) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Taipei',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(date);
      const pick = (type) => {
        const hit = parts.find((p) => p.type === type);
        return hit ? hit.value : '';
      };
      return {
        date: pick('year') + '-' + pick('month') + '-' + pick('day'),
        time: pick('hour') + ':' + pick('minute')
      };
    } catch (_) {
      const d = date;
      return {
        date: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'),
        time: String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
      };
    }
  }

  function todayTaipei() {
    return taipeiParts(new Date()).date;
  }

  function nowTimeTaipei() {
    return taipeiParts(new Date()).time;
  }

  function normalizeReceiptEndorse(input) {
    const src = input || {};
    const supervisor = String(src.supervisor == null ? '' : src.supervisor).trim();
    const address = String(src.address == null ? '' : src.address).trim();
    const lessor = String(src.lessor == null ? '' : src.lessor).trim();
    const lessee = String(src.lessee == null ? '' : src.lessee).trim();
    const endorseDate = String(src.endorseDate == null ? '' : src.endorseDate).trim();
    const endorseTime = String(src.endorseTime == null ? '' : src.endorseTime).trim();
    const note = String(src.note == null ? '' : src.note).trim();
    if (supervisor.length < 2) return { ok: false, error: '請填照會主管全名' };
    if (supervisor.length > 40) return { ok: false, error: '照會主管請在 40 字以內' };
    if (!address) return { ok: false, error: '請填物件地址（請複製系統上的文字，空白也要保留）' };
    if (address.length > 200) return { ok: false, error: '物件地址請在 200 字以內' };
    if (!lessor) return { ok: false, error: '請填出租人姓名' };
    if (lessor.length > 40) return { ok: false, error: '出租人姓名請在 40 字以內' };
    if (!lessee) return { ok: false, error: '請填承租人姓名' };
    if (lessee.length > 40) return { ok: false, error: '承租人姓名請在 40 字以內' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endorseDate)) return { ok: false, error: '請選照會日期' };
    const parts = endorseDate.split('-').map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (dt.getUTCFullYear() !== parts[0] || dt.getUTCMonth() !== parts[1] - 1 || dt.getUTCDate() !== parts[2]) {
      return { ok: false, error: '照會日期不正確' };
    }
    const timeMatch = endorseTime.match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
    if (!timeMatch) return { ok: false, error: '請填照會時間' };
    const timeValue = timeMatch[1] + ':' + timeMatch[2];
    if (note.length > 500) return { ok: false, error: '備註請在 500 字以內' };
    const payload = {
      supervisor: supervisor,
      address: address,
      lessor: lessor,
      lessee: lessee,
      endorseDate: endorseDate,
      endorseTime: timeValue
    };
    if (note) payload.note = note;
    return { ok: true, payload: payload };
  }

  function setMsg(text, kind) {
    const el = $('bre-msg');
    if (!el) return;
    el.textContent = text || '';
    el.classList.remove('text-rose-700', 'text-emerald-700', 'text-amber-700', 'text-slate-500');
    el.classList.add(kind === 'err' ? 'text-rose-700' : kind === 'ok' ? 'text-emerald-700' : kind === 'warn' ? 'text-amber-700' : 'text-slate-500');
  }

  function missingRpc(err) {
    const m = String((err && (err.message || err.code)) || err || '');
    return /schema cache|could not find the function|PGRST202|42883|fin_report_submit_receipt_endorse/i.test(m);
  }

  const STATUS_LABEL = {
    submitted: '待處理',
    processing: '處理中',
    closed: '已結案',
    rejected: '已退件',
    resubmitted: '已補件'
  };

  function renderMine(rows) {
    const box = $('bre-mine');
    if (!box) return;
    if (!rows || !rows.length) {
      box.innerHTML = '<p class="text-sm text-slate-500 m-0">尚未送出過照會。</p>';
      return;
    }
    box.innerHTML = rows.map((r) => {
      const st = STATUS_LABEL[r.status] || r.status || '待處理';
      const when = r.createdAt ? String(r.createdAt).replace('T', ' ').slice(0, 16) : '';
      return '<article class="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-relaxed">' +
        '<div class="font-bold text-slate-800">#' + esc(r.id) + ' · ' + esc(st) +
        (when ? ' · ' + esc(when) : '') + '</div>' +
        '<div>' + esc(r.address || '—') + '</div>' +
        '<div class="text-slate-600">出租人 ' + esc(r.lessor || '—') + '　承租人 ' + esc(r.lessee || '—') +
        '　照會 ' + esc(r.endorseDate || '—') + (r.endorseTime ? ' ' + esc(r.endorseTime) : '') + '</div>' +
        '</article>';
    }).join('');
  }

  async function loadMine() {
    const box = $('bre-mine');
    if (!box || !window.skyfunAuth?.rpc || !window.skyfunAuth.getToken?.()) return;
    try {
      const res = await window.skyfunAuth.rpc('fin_report_receipt_endorse_mine', {
        p_token: window.skyfunAuth.getToken()
      });
      if (!res || res.ok === false) {
        box.innerHTML = '<p class="text-sm text-slate-500 m-0">' + esc((res && res.error) || '讀取送出紀錄失敗') + '</p>';
        return;
      }
      renderMine(Array.isArray(res.rows) ? res.rows : []);
    } catch (ex) {
      if (missingRpc(ex)) {
        box.innerHTML = '<p class="text-sm text-slate-500 m-0">送出紀錄會在後台更新後顯示。</p>';
        return;
      }
      box.innerHTML = '<p class="text-sm text-rose-700 m-0">' + esc(ex.message || String(ex)) + '</p>';
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    const btn = $('bre-submit');
    if (btn && btn.disabled) return;
    const user = sessionUser();
    const office = String(user.team || '').trim();
    const parsed = normalizeReceiptEndorse({
      supervisor: $('bre-supervisor') && $('bre-supervisor').value,
      address: $('bre-address') && $('bre-address').value,
      lessor: $('bre-lessor') && $('bre-lessor').value,
      lessee: $('bre-lessee') && $('bre-lessee').value,
      endorseDate: $('bre-date') && $('bre-date').value,
      endorseTime: $('bre-time') && $('bre-time').value,
      note: $('bre-note') && $('bre-note').value
    });
    if (!parsed.ok) {
      setMsg(parsed.error, 'err');
      return;
    }
    if (!office) {
      setMsg('帳號沒有處別，請先補填處別後再送出', 'err');
      return;
    }
    if (!window.skyfunAuth?.rpc) {
      setMsg('請先登入工具箱', 'err');
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '送出中…';
    }
    setMsg('送出中…', '');
    try {
      const res = await window.skyfunAuth.rpc('fin_report_submit_receipt_endorse', {
        p_token: window.skyfunAuth.getToken(),
        p_data: parsed.payload
      });
      if (!res || res.ok === false) throw new Error((res && res.error) || '送出失敗');
      const lineErr = res.line && res.line.error;
      if (lineErr) setMsg('已送出（#' + (res.id || '') + '）。LINE 未通知：' + lineErr + '。財會後台「' + ISSUE + '」仍可查看。', 'warn');
      else setMsg('已送出（#' + (res.id || '') + '）。財會後台「' + ISSUE + '」可查看。', 'ok');
      const addr = $('bre-address');
      const lessor = $('bre-lessor');
      const lessee = $('bre-lessee');
      const note = $('bre-note');
      if (addr) addr.value = '';
      if (lessor) lessor.value = '';
      if (lessee) lessee.value = '';
      if (note) note.value = '';
      const date = $('bre-date');
      if (date) date.value = todayTaipei();
      const time = $('bre-time');
      if (time) time.value = nowTimeTaipei();
      await loadMine();
    } catch (ex) {
      if (missingRpc(ex)) setMsg('領據照會完成尚未啟用（後台更新中），請稍後再送', 'err');
      else setMsg(ex.message || String(ex), 'err');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '送出';
      }
    }
  }

  function prefill() {
    const user = sessionUser();
    const name = String(user.name || '').trim();
    const sup = $('bre-supervisor');
    if (sup && !sup.value && name) sup.value = name;
    const office = $('bre-office');
    if (office) office.textContent = String(user.team || '').trim() || '（帳號尚未填處別）';
    const date = $('bre-date');
    if (date && !date.value) date.value = todayTaipei();
    const time = $('bre-time');
    if (time && !time.value) time.value = nowTimeTaipei();
  }

  function mount() {
    const page = $('page-biz-receipt-endorse');
    if (!page) return;
    prefill();
    if (!page.dataset.breBound) {
      page.dataset.breBound = '1';
      $('bre-form')?.addEventListener('submit', onSubmit);
    }
    loadMine();
  }

  window.BizReceiptEndorse = {
    mount: mount,
    normalizeReceiptEndorse: normalizeReceiptEndorse
  };
})();
