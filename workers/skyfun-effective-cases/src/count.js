/**
 * 從管報已存的合約列，彙總各縣市「已生效」公司件。
 * 同一地址只算一件（包租與轉租不重複計）。不連公司系統。
 */

var CITIES = [
  '基隆市', '台北市', '新北市', '桃園市', '新竹市', '新竹縣', '宜蘭縣',
  '苗栗縣', '台中市', '彰化縣', '南投縣', '雲林縣',
  '嘉義市', '嘉義縣', '台南市', '高雄市', '屏東縣', '澎湖縣', '金門縣', '連江縣'
];

var REGIONS = [
  { id: 'north', name: '北區', cities: ['基隆市', '台北市', '新北市', '桃園市', '新竹市', '新竹縣', '宜蘭縣'] },
  { id: 'central', name: '中區', cities: ['苗栗縣', '台中市', '彰化縣', '南投縣', '雲林縣'] },
  { id: 'south', name: '南區', cities: ['嘉義市', '嘉義縣', '台南市', '高雄市', '屏東縣', '澎湖縣', '金門縣', '連江縣'] }
];

function normText(value) {
  return String(value || '').replace(/臺/g, '台').replace(/\s+/g, '').trim();
}

function canonCity(raw) {
  var s = normText(raw);
  if (!s) return '';
  var i;
  for (i = 0; i < CITIES.length; i++) {
    if (s === CITIES[i] || s.indexOf(CITIES[i]) === 0) return CITIES[i];
  }
  if (s === '新竹') return '';
  for (i = 0; i < CITIES.length; i++) {
    var stem = CITIES[i].slice(0, -1);
    if (stem === '新竹') continue;
    if (s === stem || s.indexOf(stem) === 0) return CITIES[i];
  }
  return '';
}

function cityOf(row) {
  var fromField = canonCity(row && (row.city || row.registerCity));
  if (fromField) return fromField;
  return canonCity(row && row.addr);
}

function isEffective(status) {
  return normText(status).indexOf('已生效') === 0;
}

/** 代管人員欄位就是「公司」（業務支援管理部代管），不是各營業處的人名 */
function isCompanyManager(row) {
  return String(row && row.sl || '').trim() === '公司';
}

function caseKey(row) {
  var addr = normText(row && row.addr);
  if (addr) return 'a:' + addr;
  var matchNo = normText(row && row.n);
  if (matchNo) return 'n:' + matchNo;
  if (row && row.id != null && String(row.id) !== '') return 'id:' + String(row.id);
  return '';
}

function summarize(rows, meta) {
  var seen = new Set();
  var counts = {};
  var otherMap = {};
  var i;
  for (i = 0; i < CITIES.length; i++) counts[CITIES[i]] = 0;
  var list = Array.isArray(rows) ? rows : [];
  for (i = 0; i < list.length; i++) {
    var row = list[i] || {};
    if (!isEffective(row.st) || !isCompanyManager(row)) continue;
    var key = caseKey(row);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    var city = cityOf(row);
    if (city) counts[city] += 1;
    else {
      var label = normText(row.city || row.registerCity || row.addr).slice(0, 12) || '未填縣市';
      otherMap[label] = (otherMap[label] || 0) + 1;
    }
  }
  var regions = REGIONS.map(function (region) {
    var cities = region.cities.map(function (name) {
      return { city: name, n: counts[name] || 0 };
    });
    var n = cities.reduce(function (sum, item) { return sum + item.n; }, 0);
    return { id: region.id, name: region.name, n: n, cities: cities };
  });
  var other = Object.keys(otherMap).map(function (name) {
    return { city: name, n: otherMap[name] };
  }).sort(function (a, b) { return b.n - a.n; });
  var otherN = other.reduce(function (sum, item) { return sum + item.n; }, 0);
  var total = regions.reduce(function (sum, region) { return sum + region.n; }, 0) + otherN;
  var info = meta || {};
  return {
    ok: true,
    total: total,
    regions: regions,
    other: other,
    contractsFetchedAt: info.fetchedAt || null,
    leaseRange: info.leaseRange || null,
    contractRows: info.n || list.length,
    rule: '只算代管人員為公司、狀態以已生效開頭；包租與轉租同一地址只算一件',
    ruleVersion: 2
  };
}

export { CITIES, REGIONS, canonCity, isEffective, caseKey, summarize };
