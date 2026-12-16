
// T-151 版面測試（jsdom，不連網）。用法：node t151.test.js [index.html 路徑]
const fs = require('fs');
const { JSDOM } = require('/workspace/fin-exact-address-20261214-test/jsd/node_modules/jsdom');
const D = '/workspace/fin-huang-cards-20261215/deploy/';
const IDX = process.argv[2] || D + 'index.html';
const HTML = fs.readFileSync(IDX, 'utf8');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; console.log('PASS ' + m); } else { fail++; console.log('FAIL ' + m + (x !== undefined ? ' :: ' + JSON.stringify(x) : '')); } };
const dom = new JSDOM(HTML, { runScripts: 'outside-only' });
const d = dom.window.document;

/* B2 首頁卡片順序 */
const order = [...d.querySelectorAll('.layout-home-cards > .home-feature-card')].map((c) => (c.className.match(/home-card-([a-z-]+)/) || [])[1]);
ok(JSON.stringify(order) === JSON.stringify(['business', 'biz-sup', 'termination', 'administration', 'finance', 'hr', 'legal', 'cs', 'rentmgr', 'gm']),
  '首頁：第一列 業務→業務主管→催收解約→行政→財會；第二列 人資→法務→客服→租管師→總經理室', order);
ok(order.length === 10, '首頁仍是 10 張卡');
const clicks = [...d.querySelectorAll('.layout-home-cards > .home-feature-card')].map((c) => (c.getAttribute('onclick') || '').match(/showPage\('([a-z-]+)'\)/));
ok(clicks.filter(Boolean).length >= 9, '卡片點擊目標都還在');

/* B1 業務主管專區 */
const bz = d.getElementById('page-biz-supervisor');
const feat = bz.querySelector('.adz-quick--featured.adz-quick--2x2');
const featIds = feat ? [...feat.querySelectorAll('button.apt-entry')].map((b) => b.id || (b.getAttribute('onclick') || '').slice(0, 30)) : [];
ok(!!feat && feat.querySelectorAll('button.apt-entry').length === 2, '業務主管專區：上方主要區（2x2）有兩張', featIds);
ok(/biz-mgr-report/.test(feat.innerHTML) && /社宅管報儀表板/.test(feat.innerHTML), '主要區：社宅管報儀表板');
ok(!!feat.querySelector('#bz-ai-tingting-hero') && /AI婷婷/.test(feat.innerHTML), '主要區：AI婷婷問答（id bz-ai-tingting-hero 保留）');
const mid = bz.querySelector('.adz-quick--mid.adz-quick--3');
ok(!!mid && !!mid.querySelector('#bz-complaint-desk-card') && !!mid.querySelector('#bz-case-transfer-card'), '其他工具：客訴處理、處長代管案件移轉在後面（id 保留）');
ok(/manager-bonus/.test(mid.innerHTML) && /meeting-scoreboard/.test(mid.innerHTML), '其他工具：主管獎金、會議計分仍在');
ok(bz.innerHTML.indexOf('biz-mgr-report') < bz.innerHTML.indexOf('bz-complaint-desk-card') && bz.innerHTML.indexOf('bz-ai-tingting-hero') < bz.innerHTML.indexOf('bz-case-transfer-card'), '順序：管報、AI婷婷在客訴與移轉之前');
ok(!!bz.querySelector('#bz-receipt-endorse-card'), '領據照會完成卡仍在（他人功能不受影響）');
ok((bz.innerHTML.match(/id="bz-ai-tingting-hero"/g) || []).length === 1 && (HTML.match(/id="bz-complaint-desk-card"/g) || []).length === 1, '沒有重複 id');

/* B3 租管師專區 */
const rm = d.getElementById('page-rentmanager');
ok(!!rm.querySelector('#rm-effective-card') && !!rm.querySelector('#rm-matchfee-card'), '租管師專區：有效件數卡與媒合費可領金額表卡');
const cardsRow = rm.querySelector('#rm-effective-card').parentElement;
const kids = [...cardsRow.children].map((c) => c.id || c.tagName);
ok(kids.indexOf('rm-matchfee-card') === kids.indexOf('rm-effective-card') + 1, '媒合費卡緊接在有效件數卡旁邊', kids);
ok(!!d.getElementById('page-rentmanager-matchfee') && !!d.getElementById('rm-mfee-root'), '媒合費表頁面存在');
ok(/'rentmanager-matchfee': 'page-rentmanager-matchfee'/.test(HTML) && /'rentmanager-matchfee': true/.test(HTML) && /'page-rentmanager-matchfee'/.test(HTML), 'showPage 對照、租管師專區權限表、頁面清單都登記');
ok(/window\.GmMatchFee\.render\(rmRoot\)/.test(HTML), '進頁時用同一個 GmMatchFee 元件畫表');
ok(/id="gm-mfee-root"/.test(HTML) && /data-msb-view="matchfee"/.test(HTML), '總經理室專區原本的媒合費表保留');
ok(/css\/rentmgr-matchfee\.css/.test(HTML) && fs.existsSync(D + 'css/rentmgr-matchfee.css'), '租管師媒合費表樣式檔已載入');

/* 媒合費元件：兩處共用、各畫各的容器 */
const w = dom.window;
w.eval(fs.readFileSync(D + 'js/gm-match-fee.js', 'utf8'));
ok(!!w.GmMatchFee && typeof w.GmMatchFee.render === 'function', 'GmMatchFee 元件載入');
const root = d.getElementById('rm-mfee-root');
w.GmMatchFee.render(root);
ok(/媒合費可領金額表/.test(root.textContent) && root.querySelectorAll('table').length >= 1 && /領取規則/.test(root.textContent), '租管師頁：元件畫出表格與領取規則');
const gm = d.getElementById('gm-mfee-root');
w.GmMatchFee.mount();
ok(gm.querySelectorAll('table').length >= 1 && root.querySelectorAll('table').length >= 1, '總經理室頁與租管師頁各自有表');
ok(!/page-meeting-scoreboard/.test(fs.readFileSync(D + 'css/rentmgr-matchfee.css', 'utf8').replace(/^\/\*[\s\S]*?\*\//, '')), 'rentmgr-matchfee.css 只有 #page-rentmanager-matchfee 選擇器');

/* 各地區有效件數 */
const dom2 = new JSDOM('<div id="rme-meta"></div><div id="rme-body"></div>', { runScripts: 'outside-only', url: 'https://example.test/' });
const w2 = dom2.window;
const data = JSON.parse(fs.readFileSync('/tmp/finpv/eff.json', 'utf8'));
w2.fetch = async () => ({ json: async () => JSON.parse(JSON.stringify(data)) });
w2.eval(fs.readFileSync(D + 'js/rentmgr-effective.js', 'utf8'));
(async () => {
  await w2.RentmgrEffective.mount(); await new Promise((r) => setTimeout(r, 30));
  const txt = w2.document.getElementById('rme-body').textContent;
  const meta = w2.document.getElementById('rme-meta').textContent;
  for (const c of ['苗栗縣', '雲林縣', '屏東縣', '澎湖縣', '金門縣', '連江縣']) ok(txt.indexOf(c) < 0, '不顯示 ' + c);
  for (const c of ['基隆市', '台北市', '台中市', '彰化縣', '南投縣', '嘉義市', '高雄市']) ok(txt.indexOf(c) >= 0, '仍顯示 ' + c);
  const heads = [...w2.document.querySelectorAll('.rme-region h3')].map((h) => h.textContent);
  ok(JSON.stringify(heads) === JSON.stringify(['北區901 件', '中區602 件', '南區1,368 件']), '各區合計不變', heads);
  ok(/合計 2,871 件/.test(meta), '總計不變（2,871）', meta);
  const hidden = ['苗栗縣', '雲林縣', '屏東縣', '澎湖縣', '金門縣', '連江縣'];
  const zero = data.regions.every((r) => r.cities.filter((c) => hidden.indexOf(c.city) >= 0).every((c) => c.n === 0));
  ok(zero, '資料確認：被拿掉的六縣市件數原本都是 0（不影響合計）');
  const sumShown = [...w2.document.querySelectorAll('.rme-card b')].reduce((s, b) => s + Number(b.textContent.replace(/,/g, '')), 0);
  ok(sumShown === data.total, '畫面各縣市加總 ＝ 總計', [sumShown, data.total]);
  /* 假設某縣有件數 → 照常顯示（加總才對得起來） */
  data.regions[1].cities[0].n = 3; data.regions[1].n += 3; data.total += 3;
  await w2.RentmgrEffective.mount(); await new Promise((r) => setTimeout(r, 30));
  ok(w2.document.getElementById('rme-body').textContent.indexOf('苗栗縣') >= 0, '若苗栗縣有件數 → 照常顯示');
  console.log('\n結果：PASS ' + pass + '，FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})();
