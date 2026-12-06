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
        { slot: 'photo_door_front', label: '門牌及大門（門牌特寫、大門外觀；前方不能有雜物）', req: true, multi: true },
        { slot: 'photo_entrance', label: '出入口照（門內走道、入口通道）', req: true, multi: true },
        { slot: 'photo_stairs', label: '樓梯間（階梯、扶手）', req: true, multi: true },
        { slot: 'photo_extinguisher', label: '滅火器手寫地址近照（看得清楚地址；遠照、鋼瓶近照、銀標、認證字號）', req: true, multi: true },
        { slot: 'photo_smoke_near', label: '偵煙器銀標近照', req: true, multi: true },
        { slot: 'photo_smoke_far', label: '偵煙器遠照', req: true, multi: true },
        { slot: 'photo_heater', label: '熱水器（本體近照、所在位置遠景）', req: true, multi: true },
        { slot: 'photo_other', label: '室內設備／其他（選填；客廳、房間、床、衣櫥、廚房、洗衣區等）', req: false, multi: true }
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
  /** 室內設備（photo_other）放寬到 20 張；其他欄維持 8 張 */
  const MAX_FILES_BY_SLOT = { photo_other: 20 };
  function maxFilesForSlot(slot) { return MAX_FILES_BY_SLOT[slot] || MAX_FILES_PER_SLOT; }
  const STATUS_LABEL = { uploading: '上傳中', received: '已收件', filing: '建檔中', need_more: '缺件待補', filed: '已建檔', purged: '已建檔（檔案已刪除）' };

  /** 遮罩：身分證 A12****789、手機 0912***678 */
  function maskId(v) { const s = String(v || ''); return s.length >= 6 ? s.slice(0, 3) + '****' + s.slice(-3) : (s ? '***' : ''); }
  function maskPhone(v) { const s = String(v || '').replace(/\D/g, ''); return s.length >= 7 ? s.slice(0, 4) + '***' + s.slice(-3) : (s ? '***' : ''); }

  /** 略過隱藏檔、系統檔與 __MACOSX */
  const SKIP_UPLOAD_NAMES = new Set(['thumbs.db', '.ds_store', 'desktop.ini', 'ehthumbs.db']);
  function skipUploadPath(pathOrName) {
    const parts = String(pathOrName || '').split(/[/\\]+/).filter(Boolean);
    if (!parts.length) return true;
    if (parts.some((p) => p === '__MACOSX' || p.startsWith('.'))) return true;
    const name = parts[parts.length - 1];
    return !name || SKIP_UPLOAD_NAMES.has(name.toLowerCase());
  }
  function mimeOf(file) {
    const type = (file && file.type) || '';
    if (ALLOWED_MIME.includes(type)) return type;
    const name = (file && file.name) || '';
    if (/\.pdf$/i.test(name)) return 'application/pdf';
    if (/\.jpe?g$/i.test(name)) return 'image/jpeg';
    if (/\.png$/i.test(name)) return 'image/png';
    if (/\.webp$/i.test(name)) return 'image/webp';
    if (/\.heic$/i.test(name)) return 'image/heic';
    if (/\.heif$/i.test(name)) return 'image/heif';
    return type;
  }
  function isAllowedUploadFile(file) {
    return ALLOWED_MIME.includes(mimeOf(file));
  }
  function sourceFolderOf(relativePath) {
    const parts = String(relativePath || '').split(/[/\\]+/).filter(Boolean);
    return parts.length > 1 ? parts.slice(0, -1).join('/') : '';
  }
  function normFolder(s) {
    return String(s || '').toLowerCase().replace(/[．.\s_\-–—()（）【】\[\]{}「」『』、，,/／]/g, '');
  }

  /**
   * 資料夾名稱對照表（易於擴充）：在 keys 加關鍵字即可。
   * 比對時會去掉空白與標點，資料夾名稱包含關鍵字即命中，較長的優先。
   * 資料夾只當「大分類參考」：
   * - roles：房東／房客等角色，用來把身分證、存摺歸到對應角色
   * - sections：分頁名稱，只當大分類
   * - docs：kind='document'（身分證、存摺、謄本等文件）資料夾明確寫出就採用；
   *         kind='photo'（現況照片）只當提示，內容判斷優先，AI 判斷不了才退回資料夾提示
   */
  const FOLDER_CLASSIFY = {
    roles: [
      { keys: ['房東', '出租人', 'landlord', '2房東'], role: 'landlord' },
      { keys: ['房客', '承租人', '租客', 'tenant', '5房客'], role: 'tenant' },
      { keys: ['共有人'], role: 'coowner' },
      { keys: ['共住人', '同住人', '實際入住'], role: 'cohabitant' },
      { keys: ['保證人'], role: 'guarantor' },
      { keys: ['代理人'], role: 'agent' }
    ],
    sections: [
      { keys: ['案件基本資訊', '1案件基本資訊', '基本資訊'], section: 'basic' },
      { keys: ['2房東', '房東'], section: 'landlord' },
      { keys: ['3物件', '物件'], section: 'property' },
      { keys: ['4安全檢核', '安全檢核', '安全檢查', '安檢'], section: 'safety' },
      { keys: ['5房客', '房客'], section: 'tenant' },
      { keys: ['6契約內容', '契約內容', '契約', '合約', '租約'], section: 'contract' }
    ],
    docs: [
      { keys: ['身分證正面', '身份證正面', '證件正面', 'id正面'], doc: 'id_front', kind: 'document' },
      { keys: ['身分證反面', '身份證反面', '證件反面', 'id反面'], doc: 'id_back', kind: 'document' },
      { keys: ['身分證', '身份證', '證件'], doc: 'id', kind: 'document' },
      { keys: ['存摺封面', '存摺', '銀行存摺', '帳戶封面', 'passbook'], doc: 'passbook', kind: 'document' },
      { keys: ['戶籍謄本', '戶口名簿', '戶籍', '名簿'], doc: 'household', kind: 'document' },
      { keys: ['建物謄本', '土地謄本', '權狀', '所有權狀', '謄本', 'deed'], doc: 'deed', kind: 'document' },
      { keys: ['房屋稅單', '房屋稅', '稅單'], doc: 'house_tax', kind: 'document' },
      { keys: ['300億', '補貼畫面', '租屋補貼', '補貼'], doc: 'tenant_subsidy', kind: 'document' },
      { keys: ['門牌及大門', '門牌', '大門前方', '大門淨空', '前方淨空', '淨空照', '大門'], doc: 'photo_door_front', kind: 'photo' },
      { keys: ['出入口', '入口照', '入口走道'], doc: 'photo_entrance', kind: 'photo' },
      { keys: ['樓梯間', '樓梯'], doc: 'photo_stairs', kind: 'photo' },
      { keys: ['滅火器'], doc: 'photo_extinguisher', kind: 'photo' },
      { keys: ['偵煙器銀標', '銀標近照', '偵煙器近', '偵煙近照'], doc: 'photo_smoke_near', kind: 'photo' },
      { keys: ['偵煙器遠', '偵煙遠照'], doc: 'photo_smoke_far', kind: 'photo' },
      { keys: ['偵煙器', '偵煙', '警報器'], doc: 'photo_smoke', kind: 'photo' },
      { keys: ['熱水器'], doc: 'photo_heater', kind: 'photo' },
      { keys: ['衛浴', '浴室', '廁所'], doc: 'photo_bath', kind: 'photo' },
      { keys: ['室內設備', '室內', '客廳', '廚房'], doc: 'photo_other', kind: 'photo' },
      { keys: ['其他照片', '其他'], doc: 'photo_other', kind: 'photo' }
    ],
    fileHints: [
      { keys: ['身分證正面', '身份證正面', '證件正面'], doc: 'id_front' },
      { keys: ['身分證反面', '身份證反面', '證件反面'], doc: 'id_back' },
      { keys: ['正面', 'front'], doc: 'id_front' },
      { keys: ['反面', 'back'], doc: 'id_back' }
    ]
  };

  function bestKeyHit(rows, text, field) {
    const n = normFolder(text);
    if (!n) return null;
    let best = null, bestLen = 0;
    for (const row of rows) {
      for (const k of row.keys) {
        const nk = normFolder(k);
        if (nk && n.includes(nk) && nk.length > bestLen) {
          best = row;
          bestLen = nk.length;
        }
      }
    }
    return best;
  }
  function bathIndex(s) {
    const m = String(s || '').match(/(?:衛浴|浴室|廁所|bath)\s*[_-]?\s*(\d+)/i);
    return m ? Math.max(1, Math.min(10, +m[1])) : 0;
  }
  function folderDocNeedsAiFields(doc) {
    return /^(id|id_front|id_back|deed|photo_heater|household)$/.test(doc || '');
  }

  /**
   * 依相對路徑（webkitRelativePath）判斷角色與類型。
   * 資料夾名稱優先；若只有角色資料夾，再看檔名是否含類型關鍵字。
   */
  function classifyFolderPath(relativePath) {
    const raw = String(relativePath || '').replace(/\\/g, '/');
    const parts = raw.split('/').filter(Boolean);
    const fileName = parts.length ? parts[parts.length - 1] : '';
    const folders = parts.slice(0, -1);
    const sourceFolder = folders.join('/');
    let role = '', section = '', doc = '', docKind = '', bath = 0, matched = [];
    const remember = (kind, row, from) => {
      if (!row) return;
      matched.push({ kind, from, keys: row.keys });
    };
    for (const folder of folders) {
      const r = bestKeyHit(FOLDER_CLASSIFY.roles, folder);
      if (r) { role = r.role; remember('role', r, folder); }
      const s = bestKeyHit(FOLDER_CLASSIFY.sections, folder);
      if (s) { section = s.section; remember('section', s, folder); }
      const d = bestKeyHit(FOLDER_CLASSIFY.docs, folder);
      if (d) { doc = d.doc; docKind = d.kind || ''; remember('doc', d, folder); }
      const b = bathIndex(folder);
      if (b) bath = b;
    }
    if (!role && (section === 'landlord' || section === 'tenant')) role = section;
    const base = fileName.replace(/\.[^.]+$/, '');
    if (!doc) {
      const d = bestKeyHit(FOLDER_CLASSIFY.docs, base);
      if (d) { doc = d.doc; docKind = d.kind || ''; remember('doc-file', d, base); }
    }
    if (doc === 'id' || (role && (doc === 'id' || !doc))) {
      const h = bestKeyHit(FOLDER_CLASSIFY.fileHints, base);
      if (h && (doc === 'id' || doc === '' || doc === h.doc)) {
        doc = h.doc;
        docKind = 'document';
        remember('hint-file', h, base);
      }
    }
    const b2 = bathIndex(base);
    if (b2) bath = b2;
    const preferredSlots = preferredSlotsFor({ role, doc, section, bath });
    // 文件類（身分證、存摺、謄本…）資料夾明確寫出才直接採用；現況照片只當提示，內容判斷優先
    const byFolder = preferredSlots.length > 0 && docKind === 'document';
    const hintSlots = preferredSlots.length > 0 && docKind === 'photo' ? preferredSlots : [];
    return { role, doc, docKind, section, bath, sourceFolder, fileName, preferredSlots, byFolder, hintSlots, matched };
  }

  function preferredSlotsFor(info) {
    const role = info.role || '';
    const doc = info.doc || '';
    const bath = info.bath || 0;
    if (!doc) return [];
    const idSide = (side) => {
      const key = 'id_' + side;
      if (role === 'tenant') return ['tenant_' + key];
      if (role === 'coowner') return ['coowners.0.' + key];
      if (role === 'cohabitant') return ['cohabitants.0.' + key];
      if (role === 'guarantor') return ['guarantors.0.' + key];
      if (role === 'agent') return ['agents.0.' + key];
      if (role === 'landlord') return ['landlord_' + key];
      return []; // 看不出角色時不要預設房東，改請人工確認
    };
    if (doc === 'id_front') return idSide('front');
    if (doc === 'id_back') return idSide('back');
    if (doc === 'id') return [];
    if (doc === 'passbook') {
      if (role === 'tenant') return ['tenant_passbook'];
      if (role === 'landlord') return ['landlord_passbook'];
      return []; // 看不出角色時不要預設房東
    }
    if (doc === 'household') return ['tenant_household'];
    if (doc === 'tenant_subsidy') return ['tenant_subsidy'];
    if (doc === 'deed') return ['deed'];
    if (doc === 'house_tax') return ['house_tax'];
    if (doc === 'photo_door_front') return ['photo_door_front'];
    if (doc === 'photo_entrance') return ['photo_entrance'];
    if (doc === 'photo_stairs') return ['photo_stairs'];
    if (doc === 'photo_extinguisher') return ['photo_extinguisher'];
    if (doc === 'photo_smoke_near') return ['photo_smoke_near'];
    if (doc === 'photo_smoke_far') return ['photo_smoke_far'];
    if (doc === 'photo_smoke') return [];
    if (doc === 'photo_heater') return ['photo_heater'];
    if (doc === 'photo_bath') {
      if (bath) return ['photo_bath_' + bath];
      const out = [];
      for (let i = 1; i <= 10; i++) out.push('photo_bath_' + i);
      return out;
    }
    if (doc === 'photo_other') return ['photo_other'];
    return [];
  }

  // ---------- 身分證：角色看資料夾，正反面看內容 ----------
  function parseIdDocType(docType) {
    const t = String(docType || '');
    if (t === 'id_back' || /(?:^|_)id_back$/.test(t)) return 'id_back';
    if (t === 'id_front' || /(?:^|_)id_front$/.test(t)) return 'id_front';
    if (t === 'id' || t === 'id_card') return 'id';
    if (t === 'passbook' || /(?:^|_)passbook$/.test(t)) return 'passbook';
    return '';
  }
  /** 正反面：特徵優先（正面：國旗、「中華民國國民身分證」、大頭照、姓名、出生年月日；背面：配偶、父母、役別、出生地、住址、條碼）。都有就是同一張含正反面。 */
  function idSideFromFeatures(features, docType) {
    const ft = features || {};
    const front = !!ft.id_front_marks;
    const back = !!ft.id_back_marks;
    if (front && back) return 'both';
    if (front) return 'front';
    if (back) return 'back';
    const p = parseIdDocType(docType);
    if (p === 'id_front') return 'front';
    if (p === 'id_back') return 'back';
    return '';
  }
  function idSlotForRole(role, side) {
    if (!side || side === 'both') return '';
    const key = 'id_' + side;
    if (role === 'tenant') return 'tenant_' + key;
    if (role === 'landlord') return 'landlord_' + key;
    if (role === 'coowner') return 'coowners.0.' + key;
    if (role === 'cohabitant') return 'cohabitants.0.' + key;
    if (role === 'guarantor') return 'guarantors.0.' + key;
    if (role === 'agent') return 'agents.0.' + key;
    return '';
  }
  /**
   * 決定身分證要進哪幾欄。
   * 角色：資料夾路徑有「房客／房東／共有人／代理人／保證人／共住人」才採用，不要預設房東。
   * 正反面：畫面特徵 > 資料夾寫明的正／反面 > AI 類型；判不出來請人工確認。
   * 同一張同時有正反面特徵時，回傳兩個欄位。
   */
  function resolveIdPlacement({ role, docType, features, folderDoc } = {}) {
    const parsed = parseIdDocType(docType) || parseIdDocType(folderDoc);
    if (parsed === 'passbook') return null;
    const looksId = parsed === 'id' || parsed === 'id_front' || parsed === 'id_back'
      || !!(features && (features.id_front_marks || features.id_back_marks));
    if (!looksId) return null;
    let side = idSideFromFeatures(features, '');
    if (!side && (folderDoc === 'id_front' || folderDoc === 'id_back')) side = folderDoc === 'id_back' ? 'back' : 'front';
    if (!side) side = idSideFromFeatures({}, parsed);
    const notes = [];
    if (!role) notes.push('請人工確認：看不出是房東或房客，請改選欄位');
    if (!side) notes.push('請人工確認：看不出身分證正反面');
    if (!role || !side) return { slots: [], needConfirm: true, notes, side, role: role || '', both: false };
    if (side === 'both') {
      const slots = [idSlotForRole(role, 'front'), idSlotForRole(role, 'back')].filter(Boolean);
      return { slots, needConfirm: false, notes: ['正反面在同一張，已同時放入兩欄，請確認'], side, role, both: true };
    }
    const slot = idSlotForRole(role, side);
    return { slots: slot ? [slot] : [], needConfirm: !slot, notes: slot ? [] : ['請人工確認：找不到對應的證件欄'], side, role, both: false };
  }

  /** 同一檔識別：檔名＋大小＋lastModified（壓縮前）。用來避免同一欄或同一批重複放入。 */
  function fileSig(file) {
    if (!file) return '';
    if (file.fileSig) return String(file.fileSig);
    const name = String(file.name || '');
    const size = Number(file.size) || 0;
    const mod = Number(file.lastModified) || 0;
    if (!name && !size && !mod) return '';
    return name + '\t' + size + '\t' + mod;
  }
  function dedupeByFileSig(items) {
    const seen = new Set();
    const out = [];
    for (const item of items || []) {
      const file = item && (item.file || item.blob || item);
      if (!file) continue;
      const relativePath = (item && item.relativePath) || file.webkitRelativePath || file.name || '';
      const sig = (item && item.fileSig) || fileSig(file);
      if (!sig || seen.has(sig)) continue;
      seen.add(sig);
      out.push({ file, relativePath, fileSig: sig });
    }
    return out;
  }

  // ---------- 星鴻安檢表 9 欄對照（8 漏水處、9 其他：沒有就空著，不自動分類） ----------
  const SYS_COLS = {
    1: '門牌及大門', 2: '衛浴設備', 3: '出入口及樓梯間', 4: '滅火器', 5: '偵煙器',
    6: '熱水器', 7: '室內設備', 8: '漏水處', 9: '其他'
  };
  /** AI 輸出的類型 → 星鴻欄位 */
  const DOC_TO_SYS = {
    photo_door_front: 1, photo_bath: 2, photo_entrance: 3, photo_stairs: 3, photo_extinguisher: 4,
    photo_smoke_near: 5, photo_smoke_far: 5, photo_heater: 6, photo_indoor: 7
  };
  /** AI 輸出的類型 → 本工具的檔案欄位（室內設備放在「室內設備／其他」） */
  const DOC_TO_SLOT = { photo_indoor: 'photo_other' };
  function sysColOfSlot(slot) {
    const s = String(slot || '');
    if (s === 'photo_door_front') return 1;
    if (/^photo_bath_\d+$/.test(s)) return 2;
    if (s === 'photo_entrance' || s === 'photo_stairs') return 3;
    if (s === 'photo_extinguisher') return 4;
    if (s === 'photo_smoke_near' || s === 'photo_smoke_far') return 5;
    if (s === 'photo_heater') return 6;
    if (s === 'photo_other') return 7;
    return 0;
  }

  // ---------- PDF：檔名是地址或內文有建物標示部／建號 → 建物謄本 ----------
  const NOT_DEED_NAME = /身分證|身份證|存摺|稅單|房屋稅|戶籍|戶口|補貼|契約|合約|租約/;
  function pdfNameLooksLikeDeed(name) {
    const base = String(name || '').replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '');
    if (!base || NOT_DEED_NAME.test(base)) return false;
    if (/謄本|建物登記|建物標示|建號|所有權狀|權狀/.test(base)) return true;
    // 檔名像地址：有路／街／段，又有號／巷／弄／樓，且含數字
    return /(路|街|段)/.test(base) && /(號|巷|弄|樓)/.test(base) && /[0-9０-９一二三四五六七八九十]/.test(base);
  }
  function pdfTextDocType(text) {
    const s = String(text || '').replace(/\s+/g, '');
    if (!s) return '';
    if (/建物標示部|建物所有權部|建號/.test(s)) return 'deed';
    if (/房屋稅|稅籍編號|房屋現值/.test(s)) return 'house_tax';
    if (/戶籍謄本|戶口名簿|戶長/.test(s)) return 'household';
    return '';
  }

  // ---------- 拍攝順序：EXIF 時間或檔名數字 ----------
  /** 從 JPEG 前段讀 DateTimeOriginal（毫秒，沒有就回傳 null）。buf 為 ArrayBuffer／Uint8Array */
  function exifTimeFromBuffer(buf) {
    try {
      const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      if (u[0] !== 0xff || u[1] !== 0xd8) return null;
      let i = 2;
      while (i + 4 < u.length) {
        if (u[i] !== 0xff) { i++; continue; }
        const marker = u[i + 1];
        const len = (u[i + 2] << 8) | u[i + 3];
        if (marker === 0xe1 && u[i + 4] === 0x45 && u[i + 5] === 0x78) {
          const base = i + 10; // 'Exif\0\0' 之後
          const le = u[base] === 0x49;
          const r16 = (o) => (le ? u[o] | (u[o + 1] << 8) : (u[o] << 8) | u[o + 1]);
          const r32 = (o) => (le ? (u[o] | (u[o + 1] << 8) | (u[o + 2] << 16) | (u[o + 3] << 24)) >>> 0 : ((u[o] << 24) | (u[o + 1] << 16) | (u[o + 2] << 8) | u[o + 3]) >>> 0);
          const readStr = (o, n) => { let s = ''; for (let k = 0; k < n - 1; k++) s += String.fromCharCode(u[o + k]); return s; };
          const ifd0 = base + r32(base + 4);
          const scan = (ifd, tag, sub) => {
            const n = r16(ifd);
            for (let k = 0; k < n; k++) {
              const e = ifd + 2 + k * 12;
              if (r16(e) === tag) {
                if (sub) return base + r32(e + 8);
                const cnt = r32(e + 4);
                return readStr(cnt > 4 ? base + r32(e + 8) : e + 8, cnt);
              }
            }
            return null;
          };
          const subIfd = scan(ifd0, 0x8769, true);
          let s = subIfd ? scan(subIfd, 0x9003, false) : null;
          if (!s) s = scan(ifd0, 0x0132, false);
          const m = s && /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(s);
          return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
        }
        if (marker === 0xda) break;
        i += 2 + len;
      }
    } catch { /* ignore */ }
    return null;
  }
  function fileNumber(name) {
    const m = String(name || '').replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '').match(/(\d+)(?:_\d+)?$/);
    return m ? +m[1] : null;
  }
  function naturalCmp(a, b) {
    return String(a).localeCompare(String(b), 'zh-Hant', { numeric: true });
  }
  const SEQ_DEVICES = new Set(['photo_extinguisher', 'photo_smoke_near', 'photo_smoke_far', 'photo_heater']);
  const devGroup = (t) => (t === 'photo_smoke_near' || t === 'photo_smoke_far' ? 'smoke' : (t === 'photo_extinguisher' ? 'ext' : (t === 'photo_heater' ? 'heater' : '')));
  const SCENE_OK = { smoke: ['ceiling', 'wall', 'other', ''], ext: ['floor', 'wall', 'other', ''], heater: ['balcony', 'outdoor', 'wall', 'other', ''] };
  /**
   * 遠照特徵不明顯時，用拍攝時間（EXIF）或檔名順序，跟同一個設備的近照放一起。
   * items: [{ name, time, type, scene, weak }]；weak=true 表示判斷不穩（未分類，或室內設備但沒有任何室內特徵）
   * 回傳 { index: 新類型 }。相鄰：EXIF 差 ≤ 120 秒，或檔名數字差 ≤ 2。
   */
  function sequenceAssign(items) {
    const order = items.map((x, i) => i).sort((a, b) => {
      const A = items[a], B = items[b];
      if (A.time != null && B.time != null && A.time !== B.time) return A.time - B.time;
      const na = fileNumber(A.name), nb = fileNumber(B.name);
      if (na != null && nb != null && na !== nb) return na - nb;
      return naturalCmp(A.name, B.name);
    });
    const near = (a, b) => {
      const A = items[a], B = items[b];
      if (A.time != null && B.time != null) return Math.abs(A.time - B.time) <= 120000;
      const na = fileNumber(A.name), nb = fileNumber(B.name);
      return na != null && nb != null && Math.abs(na - nb) <= 2;
    };
    const out = {};
    order.forEach((idx, pos) => {
      const it = items[idx];
      if (!it.weak) return;
      const cand = [];
      for (const q of [pos - 1, pos + 1]) {
        if (q < 0 || q >= order.length) continue;
        const o = order[q];
        if (SEQ_DEVICES.has(items[o].type) && !items[o].weak && near(idx, o)) cand.push(items[o]);
      }
      const groups = [...new Set(cand.map((c) => devGroup(c.type)))].filter((g) => (SCENE_OK[g] || []).includes(it.scene || ''));
      if (groups.length !== 1) return;
      const g = groups[0];
      const src = cand.find((c) => devGroup(c.type) === g);
      out[idx] = g === 'smoke' ? 'photo_smoke_far' : src.type;
    });
    return out;
  }

  const api = {
    SECTIONS, validate, fileSlots, sanitize, idOk, phoneOk, addYears,
    ALLOWED_MIME, MAX_FILE_BYTES, MAX_FILES_PER_SLOT, MAX_FILES_BY_SLOT, maxFilesForSlot, STATUS_LABEL, maskId, maskPhone,
    FOLDER_CLASSIFY, skipUploadPath, mimeOf, isAllowedUploadFile, sourceFolderOf,
    classifyFolderPath, folderDocNeedsAiFields, preferredSlotsFor,
    parseIdDocType, idSideFromFeatures, idSlotForRole, resolveIdPlacement,
    fileSig, dedupeByFileSig,
    SYS_COLS, DOC_TO_SYS, DOC_TO_SLOT, sysColOfSlot, pdfNameLooksLikeDeed, pdfTextDocType,
    exifTimeFromBuffer, fileNumber, sequenceAssign
  };
  root.AutoFilingRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
