/**
 * 誠實險投保名單核心（純邏輯，不含登入檢查）：從公開 Google 試算表讀已投保姓名（不含電話）。
 * 由 functions/api/coverage-insured-sheet.js 使用；node 測試也直接引用。
 * 每個分頁匯出會 307 轉址（約 2 個子請求），22 個分頁一次讀約 44 個，
 * 貼近 Cloudflare 免費方案單次 50 個上限，所以提供 part=1／part=2 各讀一半。
 */
const SHEET_ID = '1VR7ScYq5PsiKqXvMOC4CipkW4MWJg_KLp40_MNm6nTE';
export const SHEETS = [
  ['234589694', '區協理'],
  ['0', '北一處'],
  ['221857180', '北二處'],
  ['466904075', '北三處'],
  ['1145737489', '北四處'],
  ['1571304816', '北五處'],
  ['1752536158', '基一處'],
  ['816841544', '宜一處'],
  ['509349872', '桃一處'],
  ['510662895', '竹一處'],
  ['909248488', '中一處'],
  ['1604069307', '中二處'],
  ['853309516', '中三處'],
  ['1954533342', '中四處'],
  ['1691585772', '中五處'],
  ['1107304602', '中六處'],
  ['193382218', '彰一處'],
  ['97665275', '嘉一處'],
  ['2087825669', '南一處'],
  ['1071167650', '高一處'],
  ['953985007', '高二處'],
  ['69191169', '南區（葉建志）']
];

function coveragePersonName(raw) {
  let s = String(raw || '')
    .replace(/[（(].*$/, '')
    .replace(/廸/g, '迪')
    .replace(/峯/g, '峰')
    .replace(/啓/g, '啟')
    .replace(/爲/g, '為')
    .trim();
  const cjk = s.match(/^[\u4e00-\u9fff]{2,5}/);
  if (cjk) return cjk[0];
  return s.replace(/\s+/g, '').replace(/[A-Za-z0-9._'’-]+/g, '').trim();
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function isHeader(row) {
  const head = `${row[0] || ''}${row[1] || ''}${row[2] || ''}${row[3] || ''}`;
  return /職稱|姓名|衣服|全名|電話|部門|執照|字號|匯款|尺寸/.test(head);
}

function isJunkName(name) {
  if (!/^[\u4e00-\u9fff]{2,5}$/.test(name)) return true;
  if (/營業|部門|專員|公司|職稱|尺寸|電話|執照|字號|匯款|承攬|業務部/.test(name)) return true;
  return /^(處長|業務|儲備|區協理|儲備區協理|正職|兼職|中區|高雄區|北區|南區|台南|業三部)$/.test(name);
}

export function pickName(row) {
  const title = String(row[0] || '').trim();
  const nameB = String(row[1] || '').trim();
  const size = String(row[2] || '').trim();
  const nameD = String(row[3] || '').trim();
  const phone = String(row[4] || '').trim();
  if (!title && !nameB && !nameD) return '';
  if (/^A\d{6,}$/.test(title) || /^A\d{6,}$/.test(nameB)) return '';
  if (/不買|不保|沒買|未買|拒保|不投保/.test(phone) || /不買|不保/.test(size)) return '';
  const fromB = coveragePersonName(nameB);
  const fromD = coveragePersonName(nameD);
  if (/^[\u4e00-\u9fff]{2,5}$/.test(fromB) && !isJunkName(fromB)) return fromB;
  if (/^[\u4e00-\u9fff]{2,5}$/.test(fromD) && nameD !== 'V' && !isJunkName(fromD)) return fromD;
  // 職稱空白或欄位偏移時，掃前 8 欄找 2–5 字中文姓名
  for (let i = 0; i < Math.min(row.length, 8); i++) {
    const n = coveragePersonName(row[i]);
    if (!isJunkName(n)) return n;
  }
  return '';
}

/** part：'' 全部（舊行為）；'1' 前半；'2' 後半。前半＋後半依序合併（第一個出現者保留）＝不拆時的結果。 */
export function sheetsForPart(part) {
  const half = Math.ceil(SHEETS.length / 2);
  if (part === '1') return SHEETS.slice(0, half);
  if (part === '2') return SHEETS.slice(half);
  return SHEETS;
}

const MEMORY_TTL_MS = 10 * 60 * 1000;
const memoryCache = new Map();

export function clearSheetCache() {
  memoryCache.clear();
}

/**
 * 同時抓分頁，但依 SHEETS 順序合併與去重（不受回應先後影響），
 * 所以 part=1 再 part=2 依序合併、第一個出現者保留，會等於不拆的結果。
 */
export async function loadAllSheets(part = '', fetchImpl = fetch) {
  const key = part || 'all';
  const now = Date.now();
  const hit = memoryCache.get(key);
  if (hit && now - hit.at < MEMORY_TTL_MS) return hit.body;
  const list = sheetsForPart(part);
  const results = await Promise.all(list.map(async ([gid, office]) => {
    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${gid}`;
    try {
      const res = await fetchImpl(url, { redirect: 'follow' });
      const text = await res.text();
      if (!res.ok || /<html/i.test(text.slice(0, 200))) return { office, error: `${office}名單讀不到` };
      const names = [];
      for (const row of parseCsv(text)) {
        if (isHeader(row)) continue;
        const name = pickName(row);
        if (name) names.push(name);
      }
      return { office, names };
    } catch {
      return { office, error: `${office}名單讀不到` };
    }
  }));
  const insured = [];
  const errors = [];
  const seen = new Set();
  const byOffice = {};
  for (const r of results) {
    if (r.error) {
      errors.push(r.error);
      continue;
    }
    let count = 0;
    for (const name of r.names) {
      if (seen.has(name)) continue;
      seen.add(name);
      insured.push({ name, office: r.office });
      count += 1;
    }
    byOffice[r.office] = count;
  }
  const body = {
    ok: true,
    fetchedAt: new Date().toISOString(),
    insured,
    offices: byOffice,
    missingTabs: [],
    sheetError: errors.join('、')
  };
  if (part) body.part = Number(part);
  memoryCache.set(key, { at: now, body });
  return body;
}
