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
  function compareFields(user, company, keys, opts) {
    const landlords = Array.isArray(company?.landlords) ? company.landlords : [];
    const tenants = Array.isArray(company?.tenants) ? company.tenants : [];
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
    summarize,
    pickBestByName,
    displayCompany
  };
})(typeof window !== 'undefined' ? window : globalThis);
