/**
 * 財務回報：公司系統欄位正規化與比對（只讀，不寫入公司系統）
 */
(function (global) {
  'use strict';

  function nfkc(s) {
    try { return String(s ?? '').normalize('NFKC'); } catch (_) { return String(s ?? ''); }
  }

  function normName(s) {
    return nfkc(s).replace(/\s+/g, '').trim();
  }

  /* ---------- 地址完整比對（處長 12/14「地址要完整比對」） ----------
   * 規則複製自 js/complaint-address-match.js 的 normAddr（不依賴載入順序）。
   * 只有「正規化後完整地址完全相同」才算同一物件；不可用前綴或 includes
   * （例：環太東路466號三樓之2 ≠ 環太東路467之12號(1-3樓) ≠ 環太東路463號十四樓之13）。
   */
  const CN_DIGIT = { '〇': 0, '零': 0, '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

  function cnToNum(str) {
    if (str.indexOf('十') < 0) {
      let n = '';
      for (let i = 0; i < str.length; i++) n += CN_DIGIT[str[i]];
      return n;
    }
    const parts = str.split('十');
    const tens = parts[0] ? CN_DIGIT[parts[0]] : 1;
    const ones = parts[1] ? CN_DIGIT[parts[1]] : 0;
    return String(tens * 10 + ones);
  }

  /** 地址正規化：全形→半形、去空白／零寬、台→臺、去「臺灣」與郵遞區號、連字號統一、中文數字→阿拉伯、樓層寫法統一成「N樓」「N樓之M」「號之M」「N之M號」、去「N鄰」 */
  function normAddrExact(input) {
    let s = nfkc(input);
    s = s.replace(/[\s\u200B-\u200D\uFEFF\u00A0\u3000]/g, '')
      .replace(/台/g, '臺')
      .replace(/^臺灣(省)?/, '')
      .replace(/^\d{3,6}(?=\D)/, '')
      .replace(/[－—–﹣‐‑‒―−~～]/g, '-')
      .replace(/[，,。.、]/g, '');
    s = s.replace(/[〇零一二兩三四五六七八九十]+/g, (m) => cnToNum(m));
    s = s.replace(/\d+鄰/g, '').replace(/[Ff](?![A-Za-z])/g, '樓');
    s = s.replace(/(\d+)(?:樓|層)-(\d+)/g, '$1樓之$2');
    s = s.replace(/(\d+)-(\d+)(?:樓|層)/g, '$1樓之$2');
    // 「60-2號」＝「60之2號」（公司系統合約列有的寫「-」、有的寫「之」；12/16 集賢路224巷60之2號十五樓）
    s = s.replace(/(\d+)-(\d+)號/g, '$1之$2號');
    s = s.replace(/號-(\d+)/g, '號之$1');
    s = s.replace(/(\d+)(?:樓|層)/g, '$1樓');
    return s;
  }

  /** 兩個地址是否為同一物件：正規化後都非空且完全相等（不得用 includes／前綴） */
  function sameAddress(a, b) {
    const na = normAddrExact(a);
    const nb = normAddrExact(b);
    return !!na && !!nb && na === nb;
  }

  /** row 沒有 address 欄位（無法判定）→ 保留；有 address 欄但與 addr 不同 → 排除 */
  function rowHasAddress(row) {
    return !!row && Object.prototype.hasOwnProperty.call(row, 'address') && row.address != null && String(row.address).trim() !== '';
  }

  function keepSameAddressRow(row, addr) {
    if (!rowHasAddress(row)) return true;
    return sameAddress(row.address, addr);
  }

  function toIsoDate(raw) {
    const s = nfkc(raw).trim().replace(/[./]/g, '-');
    if (!s) return '';
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
      const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
      if (y >= 1911 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
    }
    m = s.match(/^(\d{2,3})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
      let y = Number(m[1]);
      if (y < 1911) y += 1911;
      const mo = Number(m[2]); const d = Number(m[3]);
      if (y >= 1911 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
    }
    return '';
  }

  function normMoney(raw) {
    const s = nfkc(raw).replace(/,/g, '').replace(/元/g, '').replace(/\s+/g, '').trim();
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function moneyEqual(a, b) {
    const na = normMoney(a);
    const nb = normMoney(b);
    if (na == null && nb == null) return true;
    if (na == null || nb == null) return false;
    return Math.abs(na - nb) < 0.005;
  }

  function nameEqual(a, b) {
    const na = normName(a);
    const nb = normName(b);
    if (!na && !nb) return true;
    return !!na && na === nb;
  }

  /* 案件類型「解約再媒合／到期再媒合」：公司回傳帶有這兩個詞（如「解約再媒合-客服-間」）一律視為該類型；
   * 其他類型維持原本 nameEqual，不改既有比對結果。 */
  function canonRematchCaseType(s) {
    const n = normName(s);
    if (/解約再媒合/.test(n)) return '解約再媒合';
    if (/到期再媒合/.test(n)) return '到期再媒合';
    return n;
  }

  function caseTypeEqual(a, b) {
    const ca = canonRematchCaseType(a);
    const cb = canonRematchCaseType(b);
    if (ca === '解約再媒合' || ca === '到期再媒合' || cb === '解約再媒合' || cb === '到期再媒合') {
      return ca === cb;
    }
    return nameEqual(a, b);
  }

  function dateEqual(a, b) {
    const da = toIsoDate(a);
    const db = toIsoDate(b);
    if (!da && !db) return true;
    return !!da && da === db;
  }

  function displayCompany(kind, val) {
    if (val == null || val === '') return '（無資料）';
    if (kind === 'money') {
      const n = normMoney(val);
      return n == null ? String(val) : String(n);
    }
    if (kind === 'date') return toIsoDate(val) || String(val);
    return String(val);
  }

  /* prefer：{ start, end }（使用者已選的租期）。同名有新舊多份合約時，優先挑租期起迄相符的那一份 */
  function pickBestByName(list, userName, prefer) {
    const want = normName(userName);
    const rows = Array.isArray(list) ? list : [];
    if (!rows.length) return null;
    if (!want) return rows[0];
    const exactAll = rows.filter((r) => normName(r.name) === want);
    if (exactAll.length > 1 && prefer && (prefer.start || prefer.end)) {
      const both = exactAll.find((r) => dateEqual(r.leaseStart, prefer.start) && dateEqual(r.leaseEnd, prefer.end));
      if (both) return both;
      const one = exactAll.find((r) => (prefer.start && dateEqual(r.leaseStart, prefer.start)) || (prefer.end && dateEqual(r.leaseEnd, prefer.end)));
      if (one) return one;
    }
    const exact = exactAll[0];
    if (exact) return exact;
    const soft = rows.find((r) => {
      const n = normName(r.name);
      return n && (n.includes(want) || want.includes(n));
    });
    return soft || null;
  }

  function yesNo(v) {
    if (v === true || v === 1 || v === '1' || v === '是' || v === 'Y' || v === 'y' || v === 'true') return '是';
    if (v === false || v === 0 || v === '0' || v === '否' || v === 'N' || v === 'n' || v === 'false') return '否';
    return '';
  }

  /**
   * @param {object} user - 申請人輸入
   * @param {object} company - { landlords, tenants }
   * @param {string[]} keys - 要比對的欄位
   */
  /**
   * opts.prefer：'bao'＝使用者在「帶入合約」選了包租約（解約／退押），租金、管理費、押金、案件類型、入應收以包租約（房東）為準；
   * 未給或其他值＝維持原本（轉租約優先）。
   */
  /**
   * opts.address：目前表單的物件地址。有給時只拿「完整地址相同」的房東／房客比對（鄰址一律排除）；
   * 過濾後都空 → 回傳 { addressNoMatch: true, excludedCount }，不比對任何欄位。
   */
  function compareFields(user, company, keys, opts) {
    let landlords = Array.isArray(company?.landlords) ? company.landlords : [];
    let tenants = Array.isArray(company?.tenants) ? company.tenants : [];
    const wantAddr = opts && opts.address != null ? String(opts.address).trim() : '';
    if (wantAddr) {
      const before = landlords.length + tenants.length;
      landlords = landlords.filter((r) => keepSameAddressRow(r, wantAddr));
      tenants = tenants.filter((r) => keepSameAddressRow(r, wantAddr));
      const excludedCount = before - landlords.length - tenants.length;
      if (!landlords.length && !tenants.length) {
        return {
          addressNoMatch: true,
          excludedCount,
          matchedLandlord: null,
          matchedTenant: null,
          companyMap: {},
          fields: {}
        };
      }
    }
    const llExact = pickBestByName(landlords, user.landlord, { start: user.baoLeaseStart, end: user.baoLeaseEnd });
    const tnExact = pickBestByName(tenants, user.tenant, { start: user.zhuanLeaseStart, end: user.zhuanLeaseEnd });
    const ll = llExact || landlords[0] || null;
    const tn = tnExact || tenants[0] || null;
    const preferBao = !!(opts && opts.prefer === 'bao' && ll);
    const companyMap = {
      landlord: (llExact || ll)?.name || (landlords[0] && landlords[0].name) || '',
      tenant: (tnExact || tn)?.name || (tenants[0] && tenants[0].name) || '',
      baoLeaseStart: ll?.leaseStart || '',
      baoLeaseEnd: ll?.leaseEnd || '',
      zhuanLeaseStart: tn?.leaseStart || '',
      zhuanLeaseEnd: tn?.leaseEnd || '',
      rent: (tn && tn.rent != null && tn.rent !== '' ? tn.rent : (ll?.rent ?? '')),
      managementFee: tn?.managementFee ?? ll?.managementFee ?? '',
      deposit: tn?.deposit ?? tn?.depositAmount ?? tn?.totalDeposit ?? ll?.deposit ?? ll?.depositAmount ?? ll?.totalDeposit ?? '',
      caseType: tn?.caseType || ll?.caseType || tn?.contratTypeName || ll?.contratTypeName || tn?.contratFromType || ll?.contratFromType || tn?.contractType || ll?.contractType || '',
      mgmtInCompany: yesNo(tn?.mgmtInCompany ?? ll?.mgmtInCompany)
    };
    if (preferBao) {
      companyMap.rent = ll.rent ?? '';
      companyMap.managementFee = ll.managementFee ?? '';
      companyMap.deposit = ll.deposit ?? ll.depositAmount ?? ll.totalDeposit ?? '';
      // 選包租約：案件類型就是「包租」（處長 12/09）
      companyMap.caseType = '包租';
      companyMap.mgmtInCompany = yesNo(ll.mgmtInCompany);
    }
    const kinds = {
      landlord: 'name', tenant: 'name',
      baoLeaseStart: 'date', baoLeaseEnd: 'date',
      zhuanLeaseStart: 'date', zhuanLeaseEnd: 'date',
      rent: 'money', managementFee: 'money', deposit: 'money',
      caseType: 'name', mgmtInCompany: 'name'
    };
    const fields = {};
    (keys || Object.keys(kinds)).forEach((key) => {
      const kind = kinds[key] || 'name';
      const userVal = user[key];
      const companyVal = companyMap[key];
      const companyMissing = companyVal == null || companyVal === '' ||
        (kind === 'money' && (normMoney(companyVal) == null || normMoney(companyVal) === 0) && String(companyVal).trim() === '');
      let ok = false;
      if (companyMissing && (userVal == null || String(userVal).trim() === '')) {
        ok = true;
      } else if (companyMissing) {
        // 公司系統沒有「列入公司應收」資料時，不判成不符、不擋送出
        ok = (key === 'mgmtInCompany');
        // 公司系統沒有管理費時，使用者填 0 視為相符（mgmtzero1 會自動帶 0）
        if (key === 'managementFee' && normMoney(userVal) === 0) ok = true;
      } else if (key === 'managementFee' && normMoney(companyVal) === 0 && (userVal == null || String(userVal).trim() === '')) {
        // 公司系統管理費是 0、使用者空白：也視為相符（空與 0 互等）
        ok = true;
      } else if (kind === 'money') {
        ok = moneyEqual(userVal, companyVal);
      } else if (kind === 'date') {
        ok = dateEqual(userVal, companyVal);
      } else if (key === 'caseType') {
        ok = caseTypeEqual(userVal, companyVal);
      } else {
        ok = nameEqual(userVal, companyVal);
      }
      fields[key] = {
        key,
        kind,
        ok,
        user: userVal == null ? '' : String(userVal),
        company: companyMissing ? '' : String(companyVal),
        companyMissing: !!companyMissing,
        companyDisplay: companyMissing ? '（無資料）' : displayCompany(kind, companyVal)
      };
    });
    return {
      matchedLandlord: llExact || ll || null,
      matchedTenant: tnExact || tn || null,
      companyMap,
      fields
    };
  }

  function summarize(fields, overrides) {
    const ov = overrides || {};
    const list = Object.values(fields || {});
    let pendingFix = false;
    let allOk = true;
    list.forEach((f) => {
      const o = ov[f.key] || {};
      if (f.ok) return;
      if (o.checked && String(o.note || '').trim()) {
        pendingFix = true;
        return;
      }
      allOk = false;
    });
    if (!allOk) pendingFix = false;
    else if (list.some((f) => !f.ok)) pendingFix = true;
    const fullyMatched = list.every((f) => f.ok);
    return {
      allOk: fullyMatched || (allOk && pendingFix),
      fullyMatched,
      systemDataPendingFix: !fullyMatched && allOk && pendingFix
    };
  }

  global.FinCompanyCompare = {
    normName,
    toIsoDate,
    normMoney,
    yesNo,
    moneyEqual,
    nameEqual,
    dateEqual,
    compareFields,
    normAddrExact,
    sameAddress,
    keepSameAddressRow,
    summarize,
    pickBestByName,
    displayCompany
  };
})(typeof window !== 'undefined' ? window : globalThis);
