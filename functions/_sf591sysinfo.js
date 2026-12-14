// 591 自動上架：從公司系統（skyfunsystem.com）唯讀帶入「業務本人電話」與「物件車位」的純函式。
// 放在 functions/ 根目錄、底線開頭（與 _lib.js 同層），不會變成路由；由 functions/api/sf591-sysinfo.js 使用。
// 只做正規化與挑選，不打網路、不碰帳密。

function nfkc(s) {
  try { return String(s ?? '').normalize('NFKC'); } catch (_) { return String(s ?? ''); }
}

export function normName(s) {
  return nfkc(s).replace(/[\s​-‍﻿ 　]/g, '').trim();
}

/* ---------- 地址完整比對：規則照抄 js/fin-company-compare.js 的 normAddrExact／sameAddress ----------
 * 只有「正規化後完整地址完全相同」才算同一物件；不可用前綴或 includes。 */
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

export function normAddrExact(input) {
  let s = nfkc(input);
  s = s.replace(/[\s​-‍﻿ 　]/g, '')
    .replace(/台/g, '臺')
    .replace(/^臺灣(省)?/, '')
    .replace(/^\d{3,6}(?=\D)/, '')
    .replace(/[－—–﹣‐‑‒―−~～]/g, '-')
    .replace(/[，,。.、]/g, '');
  s = s.replace(/[〇零一二兩三四五六七八九十]+/g, (m) => cnToNum(m));
  s = s.replace(/\d+鄰/g, '').replace(/[Ff](?![A-Za-z])/g, '樓');
  s = s.replace(/(\d+)(?:樓|層)-(\d+)/g, '$1樓之$2');
  s = s.replace(/(\d+)-(\d+)(?:樓|層)/g, '$1樓之$2');
  s = s.replace(/號-(\d+)/g, '號之$1');
  s = s.replace(/(\d+)(?:樓|層)/g, '$1樓');
  return s;
}

export function sameAddress(a, b) {
  const na = normAddrExact(a);
  const nb = normAddrExact(b);
  return !!na && !!nb && na === nb;
}

/** 由完整地址取公司系統搜尋片段：去空白、去縣市與鄉鎮市區，取到第一個「號」（含「之N號」）。不足 4 字回 '' */
export function snippetFromAddress(addr) {
  let s = nfkc(addr).replace(/[\s​-‍﻿ 　]/g, '');
  s = s.replace(/^(臺灣|台灣)(省)?/, '').replace(/^\d{3,6}(?=\D)/, '');
  s = s.replace(/^[一-鿿]{2}[縣市]/, '');
  /* 鄉鎮市區：先找「區」，再找鄉／鎮／市（避免「新市區新市路」被切成「區新市路」） */
  const dm = s.match(/^[一-鿿]{1,3}區/) || s.match(/^[一-鿿]{1,3}鄉/) ||
    s.match(/^[一-鿿]{1,3}鎮/) || s.match(/^[一-鿿]{1,3}市/);
  if (dm) s = s.slice(dm[0].length);
  const i = s.indexOf('號');
  if (i < 0) return '';
  s = s.slice(0, i + 1);
  return Array.from(s).length >= 4 ? s : '';
}

/* ---------- 電話 ---------- */
const MOBILE_RE = /^09\d{2}-?\d{3}-?\d{3}$/;

function cleanPhone(v) {
  return nfkc(v).replace(/\s+/g, '').replace(/[^\d-]/g, '').replace(/^-+|-+$/g, '');
}

/** 只看 mobile、phone1、phone2、phone3（絕不看 emergencyContact*）；優先手機，否則第一個非空 */
export function pickPhone(src) {
  const o = src || {};
  const list = [o.mobile, o.phone1, o.phone2, o.phone3].map(cleanPhone).filter((v) => /\d/.test(v));
  return list.find((v) => MOBILE_RE.test(v)) || list[0] || '';
}

/* ---------- 車位 ---------- */
const MODE_FLAT = ['RP', 'UP', 'P'];
const MODE_MECH = ['RM', 'UM', 'TM'];

function posInt(v) {
  if (v == null || v === '') return null;
  const n = Number(nfkc(v).replace(/[,\s元]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function yesNo(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === '1') return true;
  if (s === '0') return false;
  return null;
}

/** GetContract 回應 → { car:{has,type,fee}, moto:{has,fee} }；未知一律 null，不編造 */
export function parseParking(resp) {
  const d = resp && typeof resp === 'object' && resp.data && typeof resp.data === 'object' && !Array.isArray(resp.data) ? resp.data : (resp || {});
  const sc = d && typeof d.safetyCheck === 'object' && d.safetyCheck ? d.safetyCheck : {};
  let carHas;
  if (sc.carParkingType == null || String(sc.carParkingType).trim() === '') {
    const hp = d.hasParking;
    carHas = hp === true || hp === 1 || hp === '1' || hp === 'Y' ? true : null;
  } else {
    carHas = yesNo(sc.carParkingType);
  }
  const mode = String(sc.carParkingMode ?? '').trim().toUpperCase();
  const type = carHas === true ? (MODE_FLAT.includes(mode) ? '平面' : MODE_MECH.includes(mode) ? '機械' : '') : '';
  const motoHas = yesNo(sc.motorParkingType);
  return {
    car: { has: carHas, type, fee: carHas === true ? posInt(sc.carParkingFee) : null },
    moto: { has: motoHas, fee: motoHas === true ? posInt(sc.motorParkingFee) : null }
  };
}

/** 民國／西元日期 → 可比較字串（YYYY-MM-DD）；無法辨識回 '' */
export function leaseKey(raw) {
  const m = nfkc(raw).trim().match(/^(\d{2,4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!m) return '';
  let y = Number(m[1]);
  if (y < 1911) y += 1911;
  return String(y).padStart(4, '0') + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

/** 只留完整地址完全相同的合約；優先「已生效」，其次 leaseStart 最新 */
export function pickContract(rows, addr) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && sameAddress(r.rentAddress, addr));
  list.sort((a, b) => {
    const ea = String(a.applyStatus || '').trim() === '已生效' ? 1 : 0;
    const eb = String(b.applyStatus || '').trim() === '已生效' ? 1 : 0;
    if (ea !== eb) return eb - ea;
    const ka = leaseKey(a.leaseStart);
    const kb = leaseKey(b.leaseStart);
    return ka < kb ? 1 : ka > kb ? -1 : 0;
  });
  return { count: list.length, best: list[0] || null };
}

export function listFrom(j) {
  if (Array.isArray(j)) return j;
  if (j && Array.isArray(j.data)) return j.data;
  if (j && j.data && Array.isArray(j.data.items)) return j.data.items;
  if (j && Array.isArray(j.items)) return j.items;
  if (j && Array.isArray(j.rows)) return j.rows;
  return [];
}
