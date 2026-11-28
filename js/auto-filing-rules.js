/**
 * 自動建檔：欄位定義＋必填／必傳檢查（前端與 Edge Function 共用同一份）
 * 依 /workspace/auto-filing/fields.csv ＋ 處長 2026-11-23 12:02 決定。
 * 不含任何個資；只定義欄位與規則。
 */
(function (root) {
  'use strict';
  const YN = ['是', '否'];
  const HAS = ['有', '無'];
  const PARTY = ['房東', '房客'];

  /** 欄位：key、label、type、必填條件 req(data)、選項 */
  const SECTIONS = [
    {
      id: 'basic', title: '1 案件基本資訊',
      fields: [
        { key: 'entrust_type', label: '委託方式', type: 'select', options: ['代管', '包租', '轉租'], req: true },
        { key: 'contract_kind', label: '契約類型', type: 'select', options: ['新媒合', '續約', '到期再媒合', '解約再媒合', '代管轉包租', '包租轉代管'], req: true },
        { key: 'period', label: '期別', type: 'select', options: ['4', '4-1', '5'], req: true },
        { key: 'sales_name', label: '業務人員', type: 'text', req: true, hint: '預設帶入登入者' },
        { key: 'signer_name', label: '簽約人員', type: 'text', req: true },
        { key: 'manager_name', label: '代管人員', type: 'text', req: true },
        { key: 'address', label: '物件地址', type: 'text', req: true, full: true }
      ],
      files: []
    },
    {
      id: 'landlord', title: '2 房東',
      fields: [
        { key: 'landlord_phone', label: '房東手機', type: 'phone', req: true },
        { key: 'mail_same', label: '通訊地址同戶籍地', type: 'check' },
        { key: 'mail_city', label: '通訊地址－縣市', type: 'text', req: (d) => !d.mail_same },
        { key: 'mail_district', label: '通訊地址－區', type: 'text', req: (d) => !d.mail_same },
        { key: 'mail_detail', label: '通訊地址－詳細地址', type: 'text', req: (d) => !d.mail_same, full: true },
        { key: 'has_coowner', label: '有共有人', type: 'select', options: HAS, req: true },
        { key: 'has_agent', label: '有代理人', type: 'select', options: HAS, req: true }
      ],
      files: [
        { slot: 'landlord_id_front', label: '房東身分證正面', req: true },
        { slot: 'landlord_id_back', label: '房東身分證反面', req: true },
        { slot: 'landlord_passbook', label: '房東存摺封面', req: true }
      ],
      groups: [
        { key: 'coowners', label: '共有人', when: (d) => d.has_coowner === '有', min: 1,
          fields: [
            { key: 'name', label: '姓名', type: 'text', req: true },
            { key: 'phone', label: '共有人手機', type: 'phone', req: true }
          ],
          files: [
            { slot: 'id_front', label: '身分證正面', req: true },
            { slot: 'id_back', label: '身分證反面', req: true }
          ] },
        { key: 'agents', label: '代理人', when: (d) => d.has_agent === '有', min: 1, max: 1,
          fields: [
            { key: 'name', label: '代理人姓名', type: 'text', req: true },
            { key: 'id_no', label: '代理人身分證字號', type: 'idno', req: true }
          ],
          files: [
            { slot: 'id_front', label: '身分證正面', req: true },
            { slot: 'id_back', label: '身分證反面', req: true }
          ] }
      ]
    },
    {
      id: 'property', title: '3 物件',
      fields: [
        { key: 'deed_date', label: '建物謄本日期', type: 'date', req: true, hint: '要 30 天內' },
        { key: 'rent', label: '預計出租租金（元／月）', type: 'money', req: true },
        { key: 'deposit', label: '押金（元）', type: 'money', req: true },
        { key: 'mgmt_fee', label: '管理費（元／月，沒有填 0）', type: 'money', req: false }
      ],
      files: [
        { slot: 'deed', label: '建物謄本（30 天內）', req: true, multi: true },
        { slot: 'house_tax', label: '房屋稅單', req: true, multi: true }
      ]
    },
    {
      id: 'safety', title: '4 安全檢核',
      fields: [
        { key: 'layout_rooms', label: '格局－房', type: 'int', req: true },
        { key: 'layout_halls', label: '格局－廳', type: 'int', req: true },
        { key: 'layout_baths', label: '格局－衛', type: 'int', req: true, min: 1, max: 10 },
        { key: 'heater_type', label: '熱水器類型', type: 'select', options: ['瓦斯', '電熱'], req: true },
        { key: 'heater_location', label: '熱水器裝設位置', type: 'select', options: ['室內', '室外'], req: true },
        { key: 'gas_pipe_ok', label: '瓦斯熱水器配管合格', type: 'select', options: HAS, req: (d) => d.heater_type === '瓦斯', when: (d) => d.heater_type === '瓦斯' },
        { key: 'q_sea_sand', label: '海砂屋／輻射屋檢測（選填）', type: 'select', options: ['有', '無', '不知道'] },
        { key: 'q_committee', label: '有無管委會（選填）', type: 'select', options: HAS },
        { key: 'q_fire_check', label: '消防安全檢查（選填）', type: 'select', options: HAS },
        { key: 'q_parking', label: '停車位（選填）', type: 'select', options: HAS },
        { key: 'q_parking_type', label: '停車位種類', type: 'text', when: (d) => d.q_parking === '有' }
      ],
      files: [
        { slot: 'photo_door_front', label: '大門前方淨空照（前方不能有雜物）', req: true },
        { slot: 'photo_entrance', label: '出入口照', req: true },
        { slot: 'photo_stairs', label: '樓梯間', req: true },
        { slot: 'photo_extinguisher', label: '滅火器手寫地址近照（看得清楚地址）', req: true },
        { slot: 'photo_smoke_near', label: '偵煙器銀標近照', req: true },
        { slot: 'photo_smoke_far', label: '偵煙器遠照', req: true },
        { slot: 'photo_heater', label: '熱水器', req: true },
        { slot: 'photo_other', label: '其他（選填）', req: false, multi: true }
      ],
      /** 衛浴照片依「格局－衛」動態產生 photo_bath_1..n */
      dynamicFiles: (d) => {
        const n = Math.max(0, Math.min(10, parseInt(d.layout_baths, 10) || 0));
        const out = [];
        for (let i = 1; i <= n; i++) out.push({ slot: `photo_bath_${i}`, label: `衛浴 ${i}（馬桶、洗手台、淋浴或浴缸）`, req: true, multi: true });
        return out;
      }
    },
    {
      id: 'tenant', title: '5 房客',
      fields: [
        { key: 'tenant_phone', label: '房客手機', type: 'phone', req: true },
        { key: 'youth_project', label: '青年婚育租屋協助專案', type: 'select', options: YN, req: true },
        { key: 'has_cohabitant', label: '有共住人（實際入住成員）', type: 'select', options: HAS, req: true },
        { key: 'has_guarantor', label: '有保證人／代理人', type: 'select', options: HAS, req: true }
      ],
      files: [
        { slot: 'tenant_id_front', label: '房客身分證正面', req: true },
        { slot: 'tenant_id_back', label: '房客身分證反面', req: true },
        { slot: 'tenant_passbook', label: '房客存摺', req: true },
        { slot: 'tenant_household', label: '戶籍謄本或新式戶口名簿', req: true, multi: true },
        { slot: 'tenant_subsidy', label: '300 億補貼畫面', req: true, multi: true }
      ],
      groups: [
        { key: 'cohabitants', label: '共住人', when: (d) => d.has_cohabitant === '有', min: 1,
          fields: [
            { key: 'name', label: '姓名', type: 'text', req: true },
            { key: 'id_no', label: '身分證字號', type: 'idno', req: true }
          ],
          files: [
            { slot: 'id_front', label: '身分證正面', req: true },
            { slot: 'id_back', label: '身分證反面', req: true }
          ] },
        { key: 'guarantors', label: '保證人／代理人', when: (d) => d.has_guarantor === '有', min: 1,
          fields: [
            { key: 'role', label: '身分', type: 'select', options: ['保證人', '代理人'], req: true },
            { key: 'name', label: '姓名', type: 'text', req: true },
            { key: 'id_no', label: '身分證字號', type: 'idno', req: true }
          ],
          files: [
            { slot: 'id_front', label: '身分證正面', req: true },
            { slot: 'id_back', label: '身分證反面', req: true }
          ] }
      ]
    },
    {
      id: 'contract', title: '6 契約內容',
      note: '租金、押金、管理費沿用「3 物件」填的數字。',
      fields: [
        { key: 'lease_start', label: '租期起', type: 'date', req: true },
        { key: 'lease_end', label: '租期迄', type: 'date', req: true, hint: '包租一律三年，會自動帶入' },
        { key: 'pay_water', label: '水費負擔', type: 'select', options: PARTY, req: true },
        { key: 'pay_power', label: '電費負擔', type: 'select', options: PARTY, req: true },
        { key: 'pay_gas', label: '瓦斯費負擔', type: 'select', options: PARTY, req: true },
        { key: 'notarize', label: '是否公證', type: 'select', options: YN, req: true },
        { key: 'notary_fee_payer', label: '公證費負擔方', type: 'select', options: ['房東', '房客', '各半'], req: (d) => d.notarize === '是', when: (d) => d.notarize === '是' },
        { key: 'early_termination', label: '得／不得提前終止', type: 'select', options: ['得', '不得'], req: true, hint: '包租契約跟轉租契約要一致' },
        { key: 'restore_on_return', label: '返還時應回復原狀', type: 'select', options: YN, req: true }
      ],
      files: []
    }
  ];

  const ID_CODES = [10, 11, 12, 13, 14, 15, 16, 17, 34, 18, 19, 20, 21, 22, 35, 23, 24, 25, 26, 27, 28, 29, 32, 30, 31, 33];
  function idOk(v) {
    const s = String(v || '').replace(/\s/g, '').toUpperCase();
    if (!/^[A-Z][1289]\d{8}$/.test(s)) return false;
    const n = ID_CODES[s.charCodeAt(0) - 65];
    let sum = Math.floor(n / 10) + (n % 10) * 9;
    for (let i = 1; i < 9; i++) sum += Number(s[i]) * (9 - i);
    return (sum + Number(s[9])) % 10 === 0;
  }
  const phoneOk = (v) => /^09\d{8}$/.test(String(v || '').replace(/[\s-]/g, ''));
  const isReq = (f, d) => (typeof f.req === 'function' ? !!f.req(d) : !!f.req);
  const isShown = (f, d) => (typeof f.when === 'function' ? !!f.when(d) : true);
  const empty = (v) => v == null || String(v).trim() === '';

  function addYears(iso, y) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return '';
    const d = new Date(Date.UTC(+m[1] + y, +m[2] - 1, +m[3]));
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  /** 這份資料目前需要的所有檔案欄位（含群組、動態衛浴） */
  function fileSlots(d) {
    const out = [];
    for (const s of SECTIONS) {
      for (const f of s.files || []) out.push({ ...f, section: s.id });
      if (s.dynamicFiles) for (const f of s.dynamicFiles(d)) out.push({ ...f, section: s.id });
      for (const g of s.groups || []) {
        if (!g.when(d)) continue;
        const rows = Array.isArray(d[g.key]) ? d[g.key] : [];
        rows.forEach((_, i) => {
          for (const f of g.files) out.push({ ...f, slot: `${g.key}.${i}.${f.slot}`, label: `${g.label} ${i + 1} ${f.label}`, section: s.id });
        });
      }
    }
    return out;
  }

  function checkField(f, v, d, label, section, out) {
    if (!isShown(f, d)) return;
    if (empty(v)) {
      if (isReq(f, d)) out.push({ section, key: f.key, label, why: '未填' });
      return;
    }
    const s = String(v).trim();
    if (f.type === 'phone' && !phoneOk(s)) out.push({ section, key: f.key, label, why: '手機要 09 開頭 10 碼' });
    if (f.type === 'idno' && !idOk(s)) out.push({ section, key: f.key, label, why: '身分證字號格式或檢查碼不對' });
    if ((f.type === 'money' || f.type === 'int') && !/^\d+$/.test(s)) out.push({ section, key: f.key, label, why: '要填整數' });
    if (f.type === 'int' && /^\d+$/.test(s) && ((f.min != null && +s < f.min) || (f.max != null && +s > f.max))) out.push({ section, key: f.key, label, why: `要介於 ${f.min}～${f.max}` });
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) out.push({ section, key: f.key, label, why: '日期格式不對' });
    if (f.type === 'select' && f.options && !f.options.includes(s)) out.push({ section, key: f.key, label, why: '選項不對' });
  }

  /**
   * 檢查必填與必傳。
   * @param d 欄位資料
   * @param fileCounts { slot: 已上傳張數 }
   * @param today 'YYYY-MM-DD'（謄本 30 天內）
   * @returns missing[] { section, key, label, why }
   */
  function validate(d, fileCounts, today) {
    d = d || {};
    fileCounts = fileCounts || {};
    const out = [];
    for (const s of SECTIONS) {
      for (const f of s.fields) checkField(f, d[f.key], d, f.label, s.id, out);
      for (const g of s.groups || []) {
        if (!g.when(d)) continue;
        const rows = Array.isArray(d[g.key]) ? d[g.key] : [];
        if (rows.length < (g.min || 0)) out.push({ section: s.id, key: g.key, label: g.label, why: `至少要填 ${g.min} 位` });
        rows.forEach((r, i) => {
          for (const f of g.fields) checkField(f, (r || {})[f.key], d, `${g.label} ${i + 1} ${f.label}`, s.id, out);
        });
      }
    }
    for (const f of fileSlots(d)) {
      if (f.req && !(fileCounts[f.slot] > 0)) out.push({ section: f.section, key: 'file:' + f.slot, label: f.label, why: '未上傳' });
    }
    if (d.deed_date && today && /^\d{4}-\d{2}-\d{2}$/.test(d.deed_date)) {
      const diff = (Date.parse(today) - Date.parse(d.deed_date)) / 86400000;
      if (diff > 30) out.push({ section: 'property', key: 'deed_date', label: '建物謄本日期', why: '超過 30 天，請重新申請謄本' });
      if (diff < 0) out.push({ section: 'property', key: 'deed_date', label: '建物謄本日期', why: '不能是未來日期' });
    }
    if (d.entrust_type === '包租' && d.lease_start && d.lease_end && d.lease_end !== addYears(d.lease_start, 3)) {
      out.push({ section: 'contract', key: 'lease_end', label: '租期迄', why: '包租一律三年' });
    }
    return out;
  }

  /** 所有允許的欄位 key（伺服器端只收這些，其餘丟掉） */
  function sanitize(d) {
    d = d || {};
    const o = {};
    for (const s of SECTIONS) {
      for (const f of s.fields) {
        if (!isShown(f, d) || d[f.key] == null) continue;
        o[f.key] = f.type === 'check' ? !!d[f.key] : String(d[f.key]).trim().slice(0, 300);
      }
      for (const g of s.groups || []) {
        if (!g.when(d) || !Array.isArray(d[g.key])) continue;
        o[g.key] = d[g.key].slice(0, 10).map((r) => {
          const x = {};
          for (const f of g.fields) if (r && r[f.key] != null) x[f.key] = String(r[f.key]).trim().slice(0, 100);
          return x;
        });
      }
    }
    return o;
  }

  const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp', 'application/pdf'];
  const MAX_FILE_BYTES = 4 * 1024 * 1024; // 4MB：做件小幫手在瀏覽器記憶體搬檔，單檔 >5MB 時 Chrome 會把 blob 暫存到硬碟
  const MAX_FILES_PER_SLOT = 8;
  const STATUS_LABEL = { uploading: '上傳中', received: '已收件', filing: '建檔中', need_more: '缺件待補', filed: '已建檔', purged: '已建檔（檔案已刪除）' };

  /** 遮罩：身分證 A12****789、手機 0912***678 */
  function maskId(v) { const s = String(v || ''); return s.length >= 6 ? s.slice(0, 3) + '****' + s.slice(-3) : (s ? '***' : ''); }
  function maskPhone(v) { const s = String(v || '').replace(/\D/g, ''); return s.length >= 7 ? s.slice(0, 4) + '***' + s.slice(-3) : (s ? '***' : ''); }

  const api = { SECTIONS, validate, fileSlots, sanitize, idOk, phoneOk, addYears, ALLOWED_MIME, MAX_FILE_BYTES, MAX_FILES_PER_SLOT, STATUS_LABEL, maskId, maskPhone };
  root.AutoFilingRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
