/**
 * 行政專區 › 全台行政組織與人力配置（放在行政行事曆下面）
 * 資料存在 Supabase（admin_org_chart），後台「組織圖」可以改；讀不到時用下面的預設內容。
 * 營業處填「工讀生」的列算工讀生（另計）；狀態「待補」是待補職缺。
 * 2026-12-17 T-163：同一份資料同時畫在行政專區（#admin-org）與業務主管專區頁面下方直接展開的「行政人力名冊」（#biz-admin-org）；
 *   新增「辦公室地點」（people[].officeLocation，存在同一份 admin_org_chart JSONB，不需改資料庫），點人員那一列即可編輯。
 *   附件「秘書及專案任務管理辦法」換成 115/10/12 正式版（11 頁），網址加版本參數避免舊快取。
 * 2026-12-18 處長 為倢：業務主管專區（#biz-admin-org）凡是進得來的人（skyfunAuth.canEnterBizSupervisor()），
 *   點人員那一列可以改「代理人」與「辦公室地點」兩欄（有限編輯模式），存檔走新的 RPC admin_org_biz_save_proxy_office
 *   （伺服器端會再比對，只允許這兩欄有差異）。原本的組織圖編輯者（canEdit）兩邊照舊全欄可改；行政專區（#admin-org）不變。
 * 2026-12-29 T-268：人力明細拆成「租管部秘書」「專案秘書」兩張表（上下排列、各用全寬），工讀生及駐府人員另列第三區。
 *   名單以 admin_points_staff 在職人員為準（唯讀 RPC admin_points_view，只取 staff；兩個區塊共用同一份）；組織圖只提供
 *   代理人、辦公室地點與編輯用的原始位置（groups[gi].people[i]）。新增「職稱」「主管」兩欄：
 *   - 職稱：project 含「清冊＋公會對接」＝行政，其他＝秘書；工讀生＝工讀生；待補職缺不判定。
 *   - 主管：租管部＝admin_points_staff.leader（沒有才用組織圖所屬行政組 lead）；專案秘書＝該營業處處長
 *     （OfficeDirectory.head，查不到填「待補」）；工讀生及駐府人員＝該人資料的 leader。
 *   - 專案秘書每個營業處依序：區主管（AdminPointsCore.officeArea）→ 處長 → 秘書。這兩種列只供顯示，不可編輯、不計人數、不存回組織圖。
 *   - 兼兩處的人兩處各列一次（營業處欄顯示該列所屬的處），人數只算一次；編輯表單只出現一次，保存時保留原始完整營業處。
 *   人力明細讀不到時顯示提示，改用組織圖原始分組（不判定職稱、主管）。
 * 2026-12-31 T-268 v2（「職稱要可以改然後用選單的 行政 秘書…區主管在上面向小組長這樣然後再多一層處長」）：
 *   - 職稱可改：組織圖編輯者（view.canEdit＝admin_org_get.canEdit，伺服器 admin_org_editor）在人員列直接用下拉選單選「行政／秘書」，
 *     存檔走新 RPC admin_org_staff_title_set（伺服器再檢查 admin_org_editor），讀取走 admin_org_staff_title_list（只回傳人工指定者）。
 *     人工指定優先，沒有就用上面的自動判斷；兼兩處同一筆資料。業務主管專區有限編輯、一般使用者只看文字。
 *     資料庫尚未套用時：讀不到照預設顯示；存檔失敗提示並恢復原值（不存在瀏覽器本機）。
 *   - 租管部秘書、專案秘書都改成三欄卡片（較窄時自動減欄，手機單欄）。專案秘書改三層：區主管卡片（AdminPointsCore.AREA_MANAGERS 每一筆，
 *     依設定順序；對不到的營業處放最後「未分區」）→ 處長分段（OfficeDirectory.head，查不到「待補」）→ 秘書列。
 *     區主管、處長不再當成一般列，人數只算秘書，同區兼兩處只算一次。
 * 2026-12-31 T-268 v4（為倢選的新排法）：專案秘書改成「一整張寬表」，不分欄、不進瀑布流（租管部卡片與工讀生及駐府人員不變）。
 *   表頭（狀態、姓名、職稱、部別、到職日、代理人、辦公室地點）只出現一次，桌機捲動時固定在上方導覽列下面；
 *   每區一個 tbody：區主管深色分隔列（區｜區主管，同列顯示秘書／待補／規劃人數）→ 處長子分隔列 → 秘書列。
 *   手機或上層容器擋住 sticky 時，表格在自己的框內左右／上下捲動（表頭固定在框頂），頁面本身不橫向捲動。
 * 2026-12-31 T-268 v4b（測試站實測修正）：取消寬表高度限制與框內上下捲動，整張表隨頁面完整顯示，手機只在框內左右捲動；
 *   .app-shell 的 overflow-hidden／backdrop-filter 讓 sticky 失效 → 改用 body 上 position: fixed 的浮動表頭副本；
 *   區分隔列人數統計緊接在區主管名稱後面（左側）；寬表字體改用 px（約 14–15px）。
 * 2026-12-31 T-268 v6：專案秘書寬表新增畫面設定的「北五處」（PROJECT_OFFICE_EXTRA：處長、規劃名額；人數不足補合成待補列，不可編輯、不存回）；
 *   職稱「行政」（人工指定優先，否則自動判斷）不放處長底下，改列在該區區主管分隔列正下方「區主管直屬（行政）」，
 *   同區同一人一次、兼兩區兩區各一次（總人數仍只算一次）；處長底下的人都移走時仍保留處長分段。職稱存檔成功重畫即換位置。
 * 2026-12-31 T-268 v8：專案秘書寬表每個處所（含區主管直屬）做成一塊：區內白／淺米交替、組首 2px 分隔線、處所｜處長欄左側色條；
 *   工讀生改列在所屬營業處分組（秘書之後），不計入秘書／現有／待補／規劃；底部第三區只留駐府人員。
 *   租管部秘書改成與專案秘書相同的一整張寬表：每個行政組一列深色分隔（含現有／待補／規劃），底下接人員列。
 *   專案秘書「處所｜處長」「區主管直屬」改為 rowspan 合併儲存格，文字水平與垂直置中；編輯表單列計入 rowspan。
 * 2026-12-31 T-268 v10：（1）專案秘書寬表把中區的桃／竹／彰／嘉各處拆成「桃竹彰嘉區｜賴重丞」（AREA_SPLIT_DISPLAY，只限畫面；
 *   AREA_MANAGERS、行政點數、權限不變），排在中區後；兩區之間的區主管直屬（行政）依部別分區、同一人只列一次，人數依顯示重算。
 *   （2）組織圖編輯者（view.canEdit）每個待補列都有「刪除」：合成待補記在組織圖 JSON 頂層 hiddenSyntheticVacancies，
 *   一般待補從組織圖移除該待補列；都經現有 admin_org_user_save 保存（不帶 p_leave、不需改資料庫）；刪光的處所記在 keptEmptyOffices 保留空列。
 */
(function () {
    const P = (status, name, dept, joined, office, deputy) => ({ status, name, dept, joined, office, deputy: deputy || '' });
    const ROOT_IDS = ['admin-org', 'biz-admin-org'];
    const DOC_HREF = './docs/admin/%E7%A7%98%E6%9B%B8%E5%8F%8A%E5%B0%88%E6%A1%88%E4%BB%BB%E5%8B%99%E7%AE%A1%E7%90%86%E8%BE%A6%E6%B3%95_1151012%E7%89%88.pdf?v=20261217-11p';
    const DOC_LABEL = '115/10/12 版 · 11 頁 · 點擊開啟';
    const DEFAULT = {
        title: '行政管理部｜全台行政組織與人力配置',
        lead: [
            { role: '行政管理部協理', name: '邱奕棋' },
            { role: '行政管理部經理', name: '黃怡婷' },
            { role: '行政管理部副理', name: '待補' }
        ],
        groups: [
            {
                name: '北區行政組', lead: '侯思廷',
                people: [
                    P('在職', '詹佳芸', '新北', '115年08月', '租賃管理部', '劉婷昱'),
                    P('在職', '劉邦禹', '新北', '115年03月', '租賃管理部', '侯思廷'),
                    P('在職', '韋宓妤', '新北', '114年06月', '租賃管理部', '詹佳芸'),
                    P('在職', '鄭宇峻', '台北', '115年04月', '北一處', '温巧萱'),
                    P('在職', '温巧萱', '台北', '112年10月', '北一處', '鄭宇峻'),
                    P('待補', '', '台北', '', '北一處'),
                    P('在職', '高慈惠', '新北', '115年09月', '北二處', '韋宓妤'),
                    P('在職', '彭心緣', '新北', '115年08月', '工讀生'),
                    P('在職', '梁凌佳', '新北', '114年06月', '工讀生'),
                    P('在職', '賴加琳', '新北', '114年07月', '工讀生'),
                    P('在職', '劉婷昱', '新北', '115年08月', '北三處 北四處', '高慈惠'),
                    P('在職', '吳羽涵', '宜蘭', '115年07月', '宜一處', '侯思廷'),
                    P('在職', '蔡宜秀', '桃園', '111年12月', '桃一處', '簡旻鈺'),
                    P('在職', '簡旻鈺', '桃園', '115年08月', '桃一處', '蔡宜秀'),
                    P('在職', '張庭筠', '新竹', '115年02月', '竹一處', '賴曉嫻'),
                    P('在職', '賴曉嫻', '新竹', '115年08月', '竹一處', '張庭筠')
                ]
            },
            {
                name: '中區行政組', lead: '童翊桓',
                people: [
                    P('在職', '魏汕洝', '台中', '115年01月', '租賃管理部', '林盈家'),
                    P('在職', '郭沛琳', '台中', '113年10月', '租賃管理部', '戴佳妤'),
                    P('在職', '王思涵', '台中', '115年09月', '中三處', '何虹邑'),
                    P('在職', '林盈家', '台中', '115年03月', '中一處', '魏汕洝'),
                    P('在職', '戴佳妤', '台中', '113年10月', '中一處', '郭沛琳'),
                    P('在職', '林怡軒', '台中', '115年08月', '中二處', '呂佳融'),
                    P('在職', '呂佳融', '台中', '115年09月', '租賃管理部', '林怡軒'),
                    P('在職', '何虹邑', '台中', '114年12月', '中五處', '王思涵'),
                    P('在職', '曾意庭', '台中', '115年10月', '中四處'),
                    P('在職', '方靖雯', '彰化', '115年06月', '彰一處', '戴佳妤')
                ]
            },
            {
                name: '南區行政組', lead: '李芷琳',
                people: [
                    P('在職', '温馨', '嘉義', '113年03月', '嘉一處', '李芷琳'),
                    P('在職', '劉芮蓁', '嘉義', '112年12月', '駐府人員'),
                    P('在職', '池禹杉', '嘉義', '115年04月', '工讀生'),
                    P('在職', '林宥淇', '台南', '114年02月', '租賃管理部', '楊舒喬'),
                    P('在職', '楊舒喬', '台南', '115年09月', '租賃管理部', '林宥淇'),
                    P('在職', '温思琳', '台南', '115年05月', '南一處', '林信良'),
                    P('待補', '待補', '台南', '', '南一處'),
                    P('在職', '陳怡伶', '高雄', '114年12月', '租賃管理部', '吳若寧'),
                    P('在職', '吳若寧', '高雄', '115年08月', '租賃管理部', '高佳苓'),
                    P('在職', '高佳苓', '高雄', '115年09月', '租賃管理部', '陳怡伶'),
                    P('在職', '吳俐儀', '高雄', '115年07月', '高一處', '彭琪婷'),
                    P('在職', '韋安俞', '高雄', '115年09月', '高一處', '吳俐儀'),
                    P('在職', '彭琪婷', '高雄', '115年07月', '高二處', '韋安俞')
                ]
            }
        ],
        note: '配置原則：大型營業處配置較多行政人力；小型營業處未達專責配置標準前，由處長統籌基礎行政，區域支援人力承接集中作業。黃色列為未來待補職缺。'
    };

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const isOpen = (p) => String(p.status || '').trim() === '待補';
    const isIntern = (p) => !isOpen(p) && String(p.office || '').trim() === '工讀生';
    const isVacantName = (name) => !String(name || '').trim() || /^(待補|從缺)$/.test(String(name).trim());

    function stats(g) {
        const people = g.people || [];
        const now = people.filter((p) => !isOpen(p) && !isIntern(p)).length;
        const open = people.filter(isOpen).length;
        return { now, open, plan: now + open, intern: people.filter(isIntern).length };
    }

    /** 排序：部別（由北到南）→ 營業處（租賃管理部、各處依編號、駐府、工讀生）→ 到職日（早到晚，待補最後） */
    const DEPT_ORDER = ['大台北', '台北', '新北', '基隆', '宜蘭', '桃園', '新竹', '苗栗', '台中', '彰化', '南投', '雲林', '嘉義', '台南', '高雄', '屏東', '花蓮', '台東'];
    const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const deptRank = (d) => {
        const i = DEPT_ORDER.indexOf(String(d || '').trim());
        return i < 0 ? 99 : i;
    };
    const officeRank = (o) => {
        const s = String(o || '').trim();
        if (s === '租賃管理部') return 0;
        if (s === '駐府人員') return 800;
        if (s === '工讀生') return 900;
        const m = s.match(/^[^\s]{1,3}?([一二三四五六七八九十])處/);
        return m ? 100 + CN_NUM[m[1]] : s ? 500 : 950;
    };
    const joinedRank = (j) => {
        const m = String(j || '').match(/(\d+)\s*年\s*(\d+)(?:\s*月\s*(\d+))?/);
        return m ? Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3] || 0) : Infinity;
    };

    /** 到職日存民國年字串「115年10月01日」；舊資料只有「113年10月」 */
    const pad2 = (n) => String(n).padStart(2, '0');
    const joinedParts = (j) => {
        const m = String(j || '').match(/(\d+)\s*年\s*(\d+)\s*月?(?:\s*(\d+)\s*日?)?/);
        return m ? { y: Number(m[1]), m: Number(m[2]), d: m[3] ? Number(m[3]) : 0 } : null;
    };
    const joinedMonth = (j) => {
        const p = joinedParts(j);
        return p ? `${p.y}年${pad2(p.m)}月` : String(j || '');
    };
    const joinedFull = (j) => {
        const p = joinedParts(j);
        return p ? `${p.y}年${pad2(p.m)}月${p.d ? `${pad2(p.d)}日` : ''}` : String(j || '');
    };
    const joinedIso = (j) => {
        const p = joinedParts(j);
        return p && p.d ? `${p.y + 1911}-${pad2(p.m)}-${pad2(p.d)}` : '';
    };
    const isoToJoined = (iso) => {
        const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return m ? `${Number(m[1]) - 1911}年${m[2]}月${m[3]}日` : '';
    };
    function sortedPeople(people) {
        return (people || [])
            .map((p, i) => ({ p, i }))
            .sort((a, b) =>
                deptRank(a.p.dept) - deptRank(b.p.dept) ||
                String(a.p.dept || '').localeCompare(String(b.p.dept || ''), 'zh-Hant') ||
                officeRank(a.p.office) - officeRank(b.p.office) ||
                String(a.p.office || '').localeCompare(String(b.p.office || ''), 'zh-Hant') ||
                joinedRank(a.p.joined) - joinedRank(b.p.joined) ||
                a.i - b.i
            );
    }

    /* ===== T-268：人力明細（admin_points_staff）分表 ===== */
    const COLS = 9;
    const RENT_OFFICE = '租賃管理部';
    const T_RENT = '租管部秘書';
    const T_PROJECT = '專案秘書';
    const T_EXTRA = '駐府人員'; /* v8：工讀生改列專案秘書所屬處，第三區只留駐府人員 */
    const PENDING = '待補';
    const normName = (s) => String(s == null ? '' : s).replace(/\s+/g, '');
    const isAdminProject = (project) => /清冊\s*[＋+]\s*公會對接/.test(String(project || ''));
    const splitOffices = (office) => String(office || '').split(/[\s,，、/／・;；]+/).map((x) => x.trim()).filter(Boolean);
    const isInternStaff = (s, office) => String((s && s.kind) || '').trim() === '工讀生' || splitOffices(office).includes('工讀生');
    const isResident = (s, office) => /駐府/.test(String((s && s.kind) || '')) || splitOffices(office).some((o) => /駐府/.test(o));
    const OFFICE_HEADS = ['北', '基', '宜', '桃', '竹', '苗', '中', '彰', '投', '南投', '雲', '嘉', '南', '高', '屏', '花', '東'];
    function projectOfficeRank(office) {
        const m = String(office || '').match(/^(.{1,2}?)([一二三四五六七八九十]+)處/);
        if (!m) return office ? 90000 : 99999;
        const h = OFFICE_HEADS.indexOf(m[1]);
        return (h < 0 ? 800 : h) * 100 + (CN_NUM[m[2][0]] || 0);
    }
    /** T-268 v9：行政人力明細「只限畫面顯示」的區主管名稱覆寫（不改 AdminPointsCore.AREA_MANAGERS，行政點數、區主管範圍篩選不受影響）。
     *  只在區與原名都相符時替換；共用資料之後改成別的名字就不覆寫。 */
    const AREA_MANAGER_DISPLAY = [{ area: '北區', from: '郭涵菲', to: '王凱靖' }];
    const displayManager = (area, manager) => {
        const o = AREA_MANAGER_DISPLAY.find((x) => x.area === area && x.from === manager);
        return o ? o.to : manager;
    };
    /** T-268 v10：行政人力明細「只限畫面顯示」的拆區（不改 AdminPointsCore.AREA_MANAGERS，行政點數、區主管範圍、權限都不受影響）。
     *  from 區裡處名開頭在 heads 的營業處（桃一處、竹一處、彰一處、嘉一處…）另成一區，排在 from 區後面；
     *  兩區之間的區主管直屬（行政）依部別：在 depts（臺／台、市／縣不拘）→ 新區；其他部別留在 from 區；部別空白依所屬營業處的區。 */
    const AREA_SPLIT_DISPLAY = [{ from: '中區', area: '桃竹彰嘉區', manager: '賴重丞', heads: ['桃', '竹', '彰', '嘉'], depts: ['桃園', '新竹', '彰化', '嘉義'] }];
    const normDept = (d) => String(d || '').replace(/\s+/g, '').replace(/臺/g, '台').replace(/[市縣]$/, '');
    const officeHead = (office) => { const m = String(office || '').trim().match(/^(.{1,2}?)[一二三四五六七八九十]+處/); return m ? m[1] : ''; };
    /** 營業處所屬區主管設定：AdminPointsCore.officeArea → AREA_MANAGERS 的哪一筆（idx＝設定順序）；模組不存在、對不到或出錯回傳 null */
    function areaOf(office) {
        try {
            const core = window.AdminPointsCore;
            const m = core && typeof core.officeArea === 'function' && office ? core.officeArea(office) : null;
            if (!m) return null;
            const list = Array.isArray(core.AREA_MANAGERS) ? core.AREA_MANAGERS : [];
            let idx = list.indexOf(m);
            if (idx < 0) idx = list.findIndex((x) => x && x.area === m.area && x.manager === m.manager);
            if (idx < 0) idx = list.length;
            const area = String(m.area || '').trim();
            const sp = AREA_SPLIT_DISPLAY.find((x) => x.from === area && x.heads.includes(officeHead(office)));
            if (sp) return { idx: idx + 0.5, area: sp.area, manager: sp.manager, splitFrom: area };
            return { idx, area, manager: displayManager(area, String(m.manager || '').trim()) };
        } catch {
            return null;
        }
    }
    /** 營業處排序：優先 AdminPointsCore.officeRank（與區主管設定一致），否則依處名 */
    function officeSortRank(office) {
        try {
            const core = window.AdminPointsCore;
            const r = core && typeof core.officeRank === 'function' && office ? Number(core.officeRank(office)) : NaN;
            if (Number.isFinite(r) && r < 999999) return r;
        } catch { /* 改用處名排序 */ }
        return 1e6 + projectOfficeRank(office);
    }
    /** 職稱：人工指定（admin_points_staff.display_title，經 admin_org_staff_title_list）優先，否則依專案任務自動判斷 */
    const TITLE_OPTIONS = ['行政', '秘書', '工讀生']; /* v7：加「工讀生」 */
    const autoTitle = (project) => (isAdminProject(project) ? '行政' : '秘書');
    /** T-268 v5：專案秘書寬表的「顯示分組」營業處（北二處、北三處已合併，北三處併入北二處）。只影響畫面分組，不改原始資料 */
    const PROJECT_OFFICE_MERGE = { '北三處': '北二處' };
    const projectGroupOffice = (o) => PROJECT_OFFICE_MERGE[o] || o;
    /** T-268 v6：專案秘書寬表「畫面設定」新增的營業處（資料尚未有人員）。director＝畫面顯示的處長（優先於 OfficeDirectory.head）；
     *  plan＝規劃名額：該處現有秘書＋待補（含資料原有的）不足 plan 時，補上合成的「待補」列（只顯示，不可編輯、不存回組織圖）。
     *  排序沿用 AdminPointsCore.officeRank（北五處落在北四處之後、宜一處之前）。 */
    const PROJECT_OFFICE_EXTRA = [{ office: '北五處', director: '陳玉原', plan: 1 }];
    const extraOfficeOf = (o) => PROJECT_OFFICE_EXTRA.find((x) => x.office === o) || null;
    const DIRECT_LABEL = '區主管直屬（行政）';
    const DIRECT_CELL = '區主管直屬'; /* v7：處所｜處長欄中，區主管直屬的行政顯示這個 */
    /** 處長：沿用 OfficeDirectory.head（畫面設定的營業處以設定為準）；查不到回傳空字串 */
    function directorOf(office) {
        const x = extraOfficeOf(office);
        if (x && x.director) return x.director;
        try {
            const dir = window.OfficeDirectory;
            return dir && typeof dir.head === 'function' ? String(dir.head(office) || '').trim() : '';
        } catch {
            return '';
        }
    }
    /** 台北時間今天 YYYY-MM-DD */
    const taipeiToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    /** 只保留 staff 需要的欄位 */
    const pickStaff = (s) => ({
        name: String((s && s.name) || '').trim(), status: String((s && s.status) || '').trim(), kind: String((s && s.kind) || '').trim(),
        region: String((s && s.region) || '').trim(), office: String((s && s.office) || '').trim(), hireDate: String((s && s.hireDate) || '').trim(),
        project: String((s && s.project) || '').trim(), leader: String((s && s.leader) || '').trim()
    });
    const hireToJoined = (h) => (/^\d{4}-\d{2}-\d{2}/.test(h) ? isoToJoined(h.slice(0, 10)) : h);
    /** T-268 v10：組織圖 JSON 頂層的兩個畫面設定（存在同一份 admin_org_chart.data，經 admin_org_user_save 整份保存，不需改資料庫）
     *  hiddenSyntheticVacancies：已刪除的合成待補 key（x:北五處:0）；keptEmptyOffices：待補刪光後仍保留「處所｜處長」空列的營業處 */
    const HIDDEN_SYN = 'hiddenSyntheticVacancies';
    const KEPT_OFFICES = 'keptEmptyOffices';
    const strList = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))] : []);
    const hiddenSyntheticOf = (data) => strList(data && data[HIDDEN_SYN]);
    const keptOfficesOf = (data) => strList(data && data[KEPT_OFFICES]);

    /**
     * 組織圖＋人力明細（＋人工職稱）→ 三區顯示資料。不改 data。
     * titles：Map 或物件 { 姓名: '行政'|'秘書' }（人工指定；沒有＝自動判斷）
     * 每列：{ kind:'person'|'vacancy', gi, i（組織圖原始位置；人力明細有、組織圖沒有的人為 null＝組織圖欄位唯讀）, p（組織圖原始列）,
     *        status, name, title, titleManual, titleEditable, dept, joined, office, leader, deputy, officeLocation, key }
     * project：[{ office, director, rows }]（依營業處）；projectAreas：[{ key, area, manager, offices, now, open }]（區主管 → 處長 → 秘書）
     */
    function buildSplit(data, staffList, titles) {
        const groups = (data && Array.isArray(data.groups)) ? data.groups : [];
        const manual = new Map();
        if (titles) {
            const it = titles instanceof Map ? titles.entries() : Object.entries(titles);
            for (const [n, t] of it) if (TITLE_OPTIONS.includes(t) && normName(n)) manual.set(normName(n), t);
        }
        const staffBy = new Map();
        (staffList || []).forEach((s) => {
            const k = normName(s.name);
            if (!k) return;
            const prev = staffBy.get(k);
            if (!prev || (s.status === '在職' && prev.status !== '在職')) staffBy.set(k, s);
        });
        const used = new Set();
        const entries = []; /* { s, p, gi, i } */
        const vacancies = [];
        const missing = [];
        groups.forEach((g, gi) => (g.people || []).forEach((p, i) => {
            if (isOpen(p)) { vacancies.push({ p, gi, i }); return; }
            const k = normName(p.name);
            const s = k && staffBy.get(k);
            if (!s) { if (k) missing.push(String(p.name).trim()); return; }
            if (s.status !== '在職') return; /* 人力明細已離職 → 不顯示 */
            used.add(k);
            entries.push({ s, p, gi, i });
        }));
        staffBy.forEach((s, k) => {
            if (s.status !== '在職' || used.has(k)) return;
            /* 人力明細有、組織圖沒有：唯讀 */
            entries.push({ s, p: null, gi: null, i: null });
        });

        const groupLead = (gi) => (gi != null && groups[gi] ? String(groups[gi].lead || '').trim() : '');
        const groupByLeader = (leader) => groups.findIndex((g) => leader && String(g.lead || '').trim() === leader);
        const base = (e) => {
            const p = e.p || {};
            return {
                gi: e.gi, i: e.i, p: e.p,
                status: '在職', name: e.s.name,
                dept: e.s.region || p.dept || '',
                joined: p.joined || hireToJoined(e.s.hireDate),
                deputy: p.deputy || '', officeLocation: p.officeLocation || '',
                key: e.gi != null ? `${e.gi}:${e.i}` : `s:${normName(e.s.name)}`
            };
        };
        const rent = new Map(); /* seg index → rows */
        const projects = new Map(); /* office → { members:[], interns:[], vacancies:[] } */
        const extra = [];
        const count = { rent: new Set(), project: new Set(), intern: new Set(), resident: new Set(), all: new Set(), open: new Set() };
        const addRent = (seg, r) => { if (!rent.has(seg)) rent.set(seg, []); rent.get(seg).push(r); };
        /* 同一顯示處內同一人（或同一待補職缺）只列一次（例：「北二處,北三處」合併後只出現在北二處一次） */
        const addProject = (office, r, vac) => {
            if (!projects.has(office)) projects.set(office, { members: [], interns: [], vacancies: [], seen: new Set() });
            const g = projects.get(office);
            const id = vac ? `v:${r.key}` : `p:${normName(r.name)}`;
            if (g.seen.has(id)) return;
            g.seen.add(id);
            g[vac ? 'vacancies' : r.intern ? 'interns' : 'members'].push(r);
        };
        /** 工讀生的營業處：與秘書相同；明細營業處是「工讀生」或空白時改用組織圖營業處，都沒有就「未填營業處」 */
        const internOffices = (office, orgOffice) => {
            let parts = splitOffices(office).filter((o) => o !== '工讀生');
            if (!parts.length) parts = splitOffices(orgOffice).filter((o) => o !== '工讀生');
            if (!parts.length) parts.push('');
            return parts;
        };

        entries.forEach((e) => {
            const s = e.s;
            const office = s.office || (e.p && e.p.office) || '';
            const k = normName(s.name);
            const titleManual = manual.has(k);
            const manualTitle = titleManual ? manual.get(k) : '';
            const title = titleManual ? manualTitle : autoTitle(s.project);
            const t = { title, titleManual, titleEditable: true };
            /* v8：工讀生（kind=工讀生 或人工指定工讀生）列在專案秘書所屬營業處分組，職稱顯示工讀生，不計入秘書人數；
             * kind=工讀生 但人工指定行政／秘書 → 不再算工讀生，依職稱放回所屬處 */
            const kindIntern = isInternStaff(s, office);
            const intern = manualTitle === '工讀生' || (kindIntern && !titleManual);
            if (!intern && !kindIntern && isResident(s, office)) {
                extra.push({ ...base(e), kind: 'person', intern: false, ...t, office, leader: s.leader || groupLead(e.gi) || PENDING });
                count.resident.add(k);
                count.all.add(k);
                return;
            }
            let parts = intern ? internOffices(office, e.p && e.p.office) : splitOffices(office);
            if (!intern && kindIntern) {
                /* 原本的工讀生改成行政／秘書：營業處若仍是「工讀生」，改用組織圖上的營業處；都沒有就放專案秘書「未填營業處」 */
                parts = internOffices(office, e.p && e.p.office);
            }
            if (!parts.length) parts.push('');
            parts.forEach((o) => {
                if (!intern && o === RENT_OFFICE) {
                    const leader = s.leader || groupLead(e.gi) || PENDING;
                    let seg = e.gi != null ? e.gi : groupByLeader(s.leader);
                    if (seg < 0) seg = groups.length;
                    addRent(seg, { ...base(e), kind: 'person', ...t, office: o, leader });
                    count.rent.add(k);
                    count.all.add(k);
                } else {
                    const go = projectGroupOffice(o);
                    if (intern) {
                        addProject(go, { ...base(e), kind: 'person', intern: true, internKind: kindIntern, title: '工讀生', titleManual: manualTitle === '工讀生', titleEditable: true, office: go, leader: directorOf(go) || PENDING });
                        count.intern.add(k);
                    } else {
                        addProject(go, { ...base(e), kind: 'person', ...t, office: go, leader: directorOf(go) || PENDING });
                        count.project.add(k);
                        count.all.add(k);
                    }
                }
            });
        });

        vacancies.forEach((v) => {
            const p = v.p;
            const r = {
                kind: 'vacancy', gi: v.gi, i: v.i, p, status: PENDING, name: '', title: '—', titleManual: false, titleEditable: false, dept: p.dept || '', joined: '',
                deputy: p.deputy || '', officeLocation: p.officeLocation || '', key: `${v.gi}:${v.i}`
            };
            count.open.add(r.key);
            const parts = splitOffices(p.office);
            if (!parts.length) parts.push('');
            parts.forEach((o) => {
                if (o === RENT_OFFICE) addRent(v.gi, { ...r, office: o, leader: groupLead(v.gi) || PENDING });
                else if (/駐府/.test(o)) extra.push({ ...r, office: o, leader: groupLead(v.gi) || PENDING });
                else if (o === '工讀生') { const go = ''; addProject(go, { ...r, office: go, leader: PENDING }, true); }
                else { const go = projectGroupOffice(o); addProject(go, { ...r, office: go, leader: directorOf(go) || PENDING }, true); }
            });
        });

        /* T-268 v6：畫面設定的營業處（北五處）：資料已有同一處就沿用，不重複；現有秘書＋待補不足規劃名額才補合成待補列
         * v10：組織圖編輯者刪掉的合成待補記在 data.hiddenSyntheticVacancies（key＝x:處:序號），不再補 */
        const hiddenSyn = new Set(hiddenSyntheticOf(data));
        PROJECT_OFFICE_EXTRA.forEach((x) => {
            const go = projectGroupOffice(x.office);
            const g = projects.get(go);
            const have = g ? g.members.length + g.vacancies.length : 0;
            for (let n = have; n < (x.plan || 0); n++) {
                const key = `x:${go}:${n}`;
                if (hiddenSyn.has(key)) continue;
                addProject(go, {
                    kind: 'vacancy', synthetic: true, gi: null, i: null, p: null, status: PENDING, name: '', title: '—', titleManual: false, titleEditable: false,
                    dept: '', joined: '', deputy: '', officeLocation: '', key, office: go, leader: directorOf(go) || PENDING
                }, true);
                count.open.add(key);
            }
            if (!projects.has(go)) projects.set(go, { members: [], interns: [], vacancies: [], seen: new Set() }); /* plan 0 也顯示處長分段 */
        });
        /* v10：待補刪到沒有任何列的處所，保留一列「處所｜處長」（data.keptEmptyOffices，刪除時記錄） */
        keptOfficesOf(data).forEach((o) => {
            const go = projectGroupOffice(o);
            if (!projects.has(go)) projects.set(go, { members: [], interns: [], vacancies: [], seen: new Set() });
        });

        const byPerson = (a, b) =>
            deptRank(a.dept) - deptRank(b.dept) || String(a.dept).localeCompare(String(b.dept), 'zh-Hant') ||
            joinedRank(a.joined) - joinedRank(b.joined) || String(a.name).localeCompare(String(b.name), 'zh-Hant');
        const rentSegs = [...rent.keys()].sort((a, b) => a - b).map((seg) => ({
            name: groups[seg] ? String(groups[seg].name || '') : '其他',
            lead: groups[seg] ? String(groups[seg].lead || '') : '',
            rows: rent.get(seg).sort((a, b) => (a.kind === 'vacancy') - (b.kind === 'vacancy') || byPerson(a, b))
        }));

        const offices = [...projects.keys()].sort((a, b) =>
            officeSortRank(a) - officeSortRank(b) || a.localeCompare(b, 'zh-Hant')).map((office) => {
            const { members, interns, vacancies: vac } = projects.get(office);
            members.sort((a, b) => joinedRank(a.joined) - joinedRank(b.joined) || byPerson(a, b));
            (interns || []).sort((a, b) => joinedRank(a.joined) - joinedRank(b.joined) || byPerson(a, b));
            return { office, director: office ? directorOf(office) : '', area: areaOf(office), rows: members.concat(interns || []).concat(vac) };
        });
        /* 區主管（AREA_MANAGERS 每一筆，依設定順序）→ 處長 → 秘書；對不到區主管的營業處放最後「未分區」 */
        const areaMap = new Map();
        offices.forEach((o) => {
            const a = o.area;
            const key = a ? `${a.idx}|${a.area}|${a.manager}` : 'none';
            if (!areaMap.has(key)) areaMap.set(key, { key, idx: a ? a.idx : Infinity, area: a ? (a.area || '未分區') : '未分區', manager: a ? a.manager : '', offices: [] });
            areaMap.get(key).offices.push(o);
        });
        /* T-268 v6：職稱「行政」（人工指定優先，否則自動判斷）不放處長底下，改列在區主管分隔列正下方（區主管直屬）；
         * 同區同一人只列一次（依處排序取第一處那一列，編輯仍用該列的原始位置）；兼兩區的人兩區各列一次，總人數仍只算一次。
         * 處長底下的人都移走時保留處長分段。人數不變（同一批人，只是換位置）。 */
        const isDirect = (r) => r.kind === 'person' && r.title === '行政' && !r.intern;
        const areaList = [...areaMap.values()];
        /* v10：拆區（畫面）：from 區與新區之間的區主管直屬，同一人只列一次，依部別分到其中一區 */
        const directTo = new Map(); /* area entry → [row]（已定案的直屬列） */
        const pairDone = new Set();
        AREA_SPLIT_DISPLAY.forEach((sp) => {
            let src = areaList.find((a) => a.area === sp.from);
            let tgt = areaList.find((a) => a.area === sp.area);
            if (!src && !tgt) return;
            const pool = [src, tgt].filter(Boolean).flatMap((a) => a.offices.flatMap((o) => o.rows).filter(isDirect).map((r) => ({ r, a })));
            const byName = new Map();
            pool.forEach((x) => {
                const k = normName(x.r.name);
                if (!byName.has(k)) byName.set(k, { r: x.r, origins: [] });
                if (!byName.get(k).origins.includes(x.a)) byName.get(k).origins.push(x.a);
            });
            byName.forEach(({ r, origins }) => {
                const d = normDept(r.dept);
                let want;
                if (d && sp.depts.includes(d)) want = 'tgt';
                else if (d && src) want = 'src';
                else want = origins[0] === src ? 'src' : 'tgt';
                if (want === 'tgt' && !tgt) {
                    tgt = { key: `split|${sp.area}|${sp.manager}`, idx: (src ? src.idx : Infinity) + 0.5, area: sp.area, manager: sp.manager, offices: [] };
                    areaList.push(tgt);
                }
                if (want === 'src' && !src) want = 'tgt';
                const a = want === 'tgt' ? tgt : src;
                if (!directTo.has(a)) directTo.set(a, []);
                directTo.get(a).push(r);
            });
            [src, tgt].filter(Boolean).forEach((a) => pairDone.add(a));
        });
        const projectAreas = areaList.sort((a, b) => a.idx - b.idx).map((a) => {
            const rows = a.offices.flatMap((o) => o.rows);
            const direct = [];
            const seenDirect = new Set();
            (pairDone.has(a) ? (directTo.get(a) || []) : rows.filter(isDirect)).forEach((r) => {
                const k = normName(r.name);
                if (seenDirect.has(k)) return;
                seenDirect.add(k);
                direct.push({ ...r, direct: true, leader: a.manager || PENDING });
            });
            direct.sort((x, y) => joinedRank(x.joined) - joinedRank(y.joined) || byPerson(x, y));
            /* 人數依這一區實際顯示的列：處長底下（非直屬）＋區主管直屬；同區去重 */
            const shown = rows.filter((r) => !isDirect(r)).concat(direct);
            return {
                key: a.key, area: a.area, manager: a.manager, direct,
                offices: a.offices.map((o) => ({ office: o.office, director: o.director, rows: o.rows.filter((r) => !isDirect(r)) })),
                now: new Set(shown.filter((r) => r.kind === 'person' && !r.intern).map((r) => normName(r.name))).size,
                intern: new Set(shown.filter((r) => r.intern).map((r) => normName(r.name))).size,
                open: new Set(shown.filter((r) => r.kind === 'vacancy').map((r) => r.key)).size
            };
        });
        rentSegs.forEach((sg) => {
            sg.now = new Set(sg.rows.filter((r) => r.kind === 'person').map((r) => normName(r.name))).size;
            sg.open = new Set(sg.rows.filter((r) => r.kind === 'vacancy').map((r) => r.key)).size;
        });

        extra.sort((a, b) => (a.kind === 'vacancy') - (b.kind === 'vacancy') || byPerson(a, b) ||
            officeRank(a.office) - officeRank(b.office));

        return {
            rent: rentSegs, project: offices.map((o) => ({ office: o.office, director: o.director, area: o.area, rows: o.rows })), projectAreas, extra,
            missing: [...new Set(missing)],
            counts: {
                rent: count.rent.size, project: count.project.size, intern: count.intern.size, resident: count.resident.size,
                now: count.all.size, open: count.open.size,
                rentOpen: rentSegs.reduce((n, sg) => n + sg.rows.filter((r) => r.kind === 'vacancy').length, 0),
                projectOpen: new Set(offices.flatMap((o) => o.rows.filter((r) => r.kind === 'vacancy').map((r) => r.key))).size
            }
        };
    }

    const view = {
        data: null, updatedAt: null, canEdit: false, edit: null, busy: false, msg: '', staff: null, staffState: 'idle',
        /* T-268 v2：人工職稱（normName → 行政／秘書）；titleBusy＝儲存中的人；titleMsg＝該人職稱儲存失敗訊息 */
        titles: new Map(), titleBusy: new Set(), titleMsg: new Map(),
        /* T-268 v10：待補列「刪除」：vacBusy＝刪除中的 key；vacMsg＝key → 刪除失敗訊息 */
        vacBusy: '', vacMsg: new Map()
    };
    let curRoot = 'admin-org'; /* 正在畫哪一個區塊；編輯表單只出現在點選的那一邊 */
    const BIZ_ROOT = 'biz-admin-org';
    const MAX_TEXT = 40;

    /** 進得來業務主管專區？（js/toolbox-auth.js 匯出；函式不存在或出錯都當作沒有） */
    function canEnterBiz() {
        try {
            const fn = window.skyfunAuth && window.skyfunAuth.canEnterBizSupervisor;
            return typeof fn === 'function' ? !!fn() : false;
        } catch {
            return false;
        }
    }

    /** 這一區的編輯模式：'full'＝組織圖編輯者全欄可改；'limited'＝業務主管專區只能改代理人／辦公室地點；null＝唯讀 */
    function editMode(rootId) {
        if (view.canEdit) return 'full';
        if (rootId === BIZ_ROOT && canEnterBiz()) return 'limited';
        return null;
    }

    /** 舊版（組織圖原始分組）一列：人力明細讀不到時使用，職稱／主管不判定 */
    function row(p, gi, i) {
        const open = isOpen(p);
        const intern = isIntern(p);
        const editing = view.edit && view.edit.root === curRoot && view.edit.g === gi && view.edit.i === i;
        const can = !!editMode(curRoot);
        return `<tr class="${open ? 'is-open' : intern ? 'is-intern' : ''}${can ? ' is-editable' : ''}${editing ? ' is-editing' : ''}"${can ? ` data-org-row data-g="${gi}" data-i="${i}" title="點一下修改"` : ''}>
            <td class="ado2-st">${esc(p.status || '在職')}</td>
            <td class="ado2-name">${esc(p.name || (open ? '' : '—'))}</td>
            <td class="ado2-dim">—</td>
            <td>${esc(p.dept)}</td>
            <td${p.joined ? ` title="到職日 ${esc(joinedFull(p.joined))}"` : ''}>${esc(joinedMonth(p.joined))}</td>
            <td>${esc(p.office)}</td>
            <td class="ado2-dim">—</td>
            <td>${esc(p.deputy)}</td>
            <td class="ado2-loc">${p.officeLocation ? esc(p.officeLocation) : '<span class="ado2-dim">未填</span>'}</td>
        </tr>${editing ? editRow(p) : ''}`;
    }

    /** 各表欄位（編輯表單 colspan＝欄數）。專案秘書的營業處／處長在分段標題，租管部營業處固定為租賃管理部 */
    const COL_LABEL = { od: '處所｜處長', st: '狀態', name: '姓名', title: '職稱', dept: '部別', joined: '到職日', office: '營業處', leader: '主管', deputy: '代理人', loc: '辦公室地點' };
    const RENT_COLS = ['st', 'name', 'title', 'dept', 'joined', 'leader', 'deputy', 'loc'];
    const PROJECT_COLS = ['od', 'st', 'name', 'title', 'dept', 'joined', 'deputy', 'loc']; /* v7：第一欄「處所｜處長」取代處長分隔列 */
    const EXTRA_COLS = ['st', 'name', 'title', 'dept', 'joined', 'office', 'leader', 'deputy', 'loc'];
    const theadOf = (cols) => `<thead><tr>${cols.map((c) => `<th>${COL_LABEL[c]}</th>`).join('')}</tr></thead>`;

    /** 職稱欄：組織圖編輯者（full）對在職人員（v7 起含工讀生）顯示下拉選單（行政／秘書／工讀生）；其他人只看文字 */
    function titleCell(r) {
        const text = r.title === '行政' ? '<b class="ado2-tt-admin">行政</b>' : esc(r.title);
        if (!r.titleEditable || r.kind !== 'person' || editMode(curRoot) !== 'full') return text;
        const k = normName(r.name);
        const busy = view.titleBusy.has(k);
        const msg = view.titleMsg.get(k);
        /* 自動判斷時選中隱藏的「自動」選項（顯示同樣文字），使用者再選一次目前的預設值也會觸發 change，存成人工指定 */
        const auto = r.titleManual ? '' : `<option value="" selected disabled hidden>${esc(r.title)}</option>`;
        const opts = TITLE_OPTIONS.map((t) => `<option value="${t}"${r.titleManual && t === r.title ? ' selected' : ''}>${t}</option>`).join('');
        const tip = r.titleManual ? '人工指定職稱；可改選' : '依專案任務自動判斷；選擇後改為人工指定';
        return `<select class="ado2-tt-select${r.titleManual ? ' is-manual' : ''}" data-org-title data-name="${esc(r.name)}" aria-label="${esc(r.name)} 的職稱" title="${tip}"${busy ? ' disabled' : ''}>${auto}${opts}</select>` +
            (busy ? '<small class="ado2-tt-note">儲存中…</small>' : '') +
            (msg ? `<small class="ado2-tt-msg" role="alert" data-org-title-msg>${esc(msg)}</small>` : '');
    }

    const rowOrig = (r) => (r.gi != null && r.i != null && view.data && view.data.groups && view.data.groups[r.gi]
        ? (view.data.groups[r.gi].people || [])[r.i] : null);
    /** T-268 v10：這一列能不能直接刪除（只限組織圖編輯者）：合成待補，或組織圖原始位置確實是「待補」的列（在職人員絕不給刪） */
    function vacDeletable(r) {
        if (!r || r.kind !== 'vacancy' || !view.canEdit || editMode(curRoot) !== 'full' || !view.data) return false;
        if (r.synthetic) return /^x:/.test(String(r.key || ''));
        const orig = rowOrig(r);
        return !!orig && isOpen(orig) && r.key === `${r.gi}:${r.i}`;
    }
    function vacDelCell(r) {
        if (!vacDeletable(r)) return '';
        const busy = view.vacBusy === r.key;
        const msg = view.vacMsg.get(r.key);
        return `<button type="button" class="ado2-vac-del" data-org-act="del-vac" data-key="${esc(r.key)}" aria-label="刪除這個待補（${esc(r.office || '')}）"${view.busy ? ' disabled' : ''}>${busy ? '刪除中…' : '刪除'}</button>` +
            (msg ? `<small class="ado2-tt-msg" role="alert" data-org-vac-msg>${esc(msg)}</small>` : '');
    }
    /** 這一列這次重畫會不會跟著出現編輯表單（兼兩處只出一次） */
    function willShowForm(r, seen) {
        const orig = rowOrig(r);
        const can = !!orig && !!editMode(curRoot);
        const editing = can && view.edit && view.edit.root === curRoot && view.edit.g === r.gi && view.edit.i === r.i;
        return !!(editing && seen && !seen.has(r.key));
    }
    /** 處所合併儲存格要跨的列數＝人員列＋即將插入的編輯表單列 */
    function groupSpan(rows, seen) {
        const snap = new Set(seen);
        let n = 0;
        (rows || []).forEach((r) => {
            n += 1;
            if (willShowForm(r, snap)) { snap.add(r.key); n += 1; }
        });
        return Math.max(1, n);
    }

    /** 分表一列；seen＝這次重畫已出現過編輯表單的原始位置（兼兩處的人只出一個表單）；cols＝所在表格的欄位 */
    function splitRow(r, seen, cols) {
        const c = cols || EXTRA_COLS;
        const open = r.kind === 'vacancy';
        const orig = rowOrig(r);
        const can = !!orig && !!editMode(curRoot);
        const editing = can && view.edit && view.edit.root === curRoot && view.edit.g === r.gi && view.edit.i === r.i;
        const showForm = editing && !seen.has(r.key);
        if (showForm) seen.add(r.key);
        const cls = [open ? 'is-open' : r.intern ? 'is-intern' : '', can ? 'is-editable' : '', editing ? 'is-editing' : '', !orig && !open ? 'is-readonly' : '',
            r.direct ? 'is-direct' : '', r.synthetic ? 'is-synthetic' : '', r.odFirst && !r.direct ? 'is-office-first' : '',
            r.grp != null ? 'ado2-grp' : '', r.grpAlt ? 'is-alt' : '', r.grpFirst ? 'is-group-start' : '']
            .filter(Boolean).join(' ');
        const mark = (r.direct ? ' data-org-direct' : '') + (r.intern && c.includes('od') ? ' data-org-intern' : '') + (r.synthetic ? ' data-org-synthetic title="畫面設定的規劃名額（尚未建立職缺資料）"' : '');
        const cell = {
            od: () => {
                if (r.odSkip) return '';
                const span = r.odSpan > 1 ? ` rowspan="${r.odSpan}"` : '';
                return `<td class="ado2-od is-first${r.direct ? ' is-direct' : ''}"${span} data-org-od="${esc(r.od)}">${esc(r.od)}</td>`;
            },
            st: () => `<td class="ado2-st">${esc(r.status)}</td>`,
            name: () => `<td class="ado2-name">${esc(r.name)}${vacDelCell(r)}</td>`,
            title: () => `<td class="ado2-tt">${titleCell(r)}</td>`,
            dept: () => `<td>${esc(r.dept)}</td>`,
            joined: () => `<td class="ado2-joined"${r.joined ? ` title="到職日 ${esc(joinedFull(r.joined))}"` : ''}>${esc(joinedMonth(r.joined))}</td>`,
            office: () => `<td>${esc(r.office)}</td>`,
            leader: () => `<td class="ado2-boss">${esc(r.leader)}</td>`,
            deputy: () => `<td>${esc(r.deputy)}</td>`,
            loc: () => `<td class="ado2-loc">${r.officeLocation ? esc(r.officeLocation) : '<span class="ado2-dim">未填</span>'}</td>`
        };
        const formCols = c.includes('od') ? c.length - 1 : c.length; /* rowspan 佔第一欄，表單只跨其餘欄 */
        return `<tr${cls ? ` class="${cls}"` : ''}${mark}${can ? ` data-org-row data-g="${r.gi}" data-i="${r.i}" title="點一下修改"` : ''}>
            ${c.map((k) => cell[k]()).filter(Boolean).join('')}
        </tr>${showForm ? editRow(view.edit.draft || orig, formCols) : ''}`;
    }

    function joinedField(joined) {
        const iso = joinedIso(joined);
        const hint = joined && !iso ? `<small class="ado2-joined-hint">目前只記到月份（${esc(joinedFull(joined))}），請補上日期</small>` : '';
        return `<label><span>到職日</span><input type="date" data-f="joinedDate" value="${iso}" />${hint}</label>`;
    }

    /** 有限編輯（業務主管專區）：只有代理人（在職列）與辦公室地點可輸入，其他欄位只顯示文字；沒有狀態下拉、刪除待補 */
    function limitedEditRow(p, colspan) {
        const open = isOpen(p);
        const d = view.edit.draft;
        const ro = (label, val) => `<label class="ado2-ro"><span>${label}</span><span class="ado2-ro-val" style="padding:0.32rem 0;font-size:0.8rem;font-weight:600;color:var(--og-ink);">${val ? esc(val) : '—'}</span></label>`;
        const input = (k, label, ph) => `<label><span>${label}</span><input type="text" data-f="${k}" value="${esc(d[k])}" maxlength="${MAX_TEXT}"${ph ? ` placeholder="${ph}"` : ''} /></label>`;
        return `<tr class="ado2-edit"><td colspan="${colspan || COLS}"><div class="ado2-form" data-org-form data-org-limited>
            ${ro('狀態', p.status || '在職')}
            ${open ? '' : ro('姓名／職稱', p.name)}
            ${ro('部別', p.dept)}
            ${open ? '' : ro('到職日', joinedFull(p.joined))}
            ${ro('營業處', p.office)}
            ${open ? '' : input('deputy', '代理人')}
            ${input('officeLocation', '辦公室地點', '例如 桃園辦公室（中正路）')}
            <div class="ado2-form-btns">
                <button type="button" class="ado2-btn ado2-btn--main" data-org-act="save"${view.busy ? ' disabled' : ''}>${view.busy ? '儲存中…' : '儲存'}</button>
                <button type="button" class="ado2-btn" data-org-act="cancel">取消</button>
                ${view.msg ? `<span class="ado2-form-msg">${esc(view.msg)}</span>` : ''}
            </div>
        </div></td></tr>`;
    }

    function editRow(p, colspan) {
        if (view.edit.limited) return limitedEditRow(p, colspan);
        const isNew = view.edit.i === -1;
        const status = view.edit.status || p.status || '在職';
        const field = (k, label, ph) => `<label><span>${label}</span><input type="text" data-f="${k}" value="${esc(p[k])}" maxlength="40"${ph ? ` placeholder="${ph}"` : ''} /></label>`;
        const options = (isNew ? ['待補', '在職'] : ['在職', '離職', '待補']).map((s) => `<option${s === status ? ' selected' : ''}>${s}</option>`).join('');
        return `<tr class="ado2-edit"><td colspan="${colspan || COLS}"><div class="ado2-form" data-org-form>
            <label><span>狀態</span><select data-f="status">${options}</select></label>
            ${status === '離職' ? `<label class="ado2-leave"><span>離職日 <em>*</em></span><input type="date" data-f="leaveDate" value="${esc(view.edit.leaveDate || '')}" /></label>` : ''}
            ${status === '在職' ? field('name', '姓名／職稱') : ''}
            ${field('dept', '部別', '例如 台中')}
            ${status === '在職' ? joinedField(p.joined) : ''}
            ${field('office', '營業處', '例如 中一處')}
            ${status === '在職' ? field('deputy', '代理人') : ''}
            ${field('officeLocation', '辦公室地點', '例如 桃園辦公室（中正路）')}
            ${status === '離職' ? '<p class="ado2-form-hint">儲存後會在後台記錄離職日，這一列轉成「待補」，並把人力明細改成離職（點數表不再列出）；也會自動停用他的工具箱帳號並強制登出（若之後復職，需到後台帳號管理手動重新啟用）。</p>' : ''}
            <div class="ado2-form-btns">
                <button type="button" class="ado2-btn ado2-btn--main" data-org-act="save"${view.busy ? ' disabled' : ''}>${view.busy ? '儲存中…' : '儲存'}</button>
                <button type="button" class="ado2-btn" data-org-act="cancel">取消</button>
                ${!isNew && isOpen(p) ? '<button type="button" class="ado2-btn ado2-btn--del" data-org-act="delete">刪除這個待補</button>' : ''}
                ${view.msg ? `<span class="ado2-form-msg">${esc(view.msg)}</span>` : ''}
            </div>
        </div></td></tr>`;
    }

    function group(g, gi) {
        const s = stats(g);
        const isNewHere = view.edit && view.edit.root === curRoot && view.edit.g === gi && view.edit.i === -1;
        const body = sortedPeople(g.people).map(({ p, i }) => row(p, gi, i)).join('');
        return `<section class="ado2-group">
            <header class="ado2-group-head">${esc(g.name)}｜${esc(g.lead || '待補')}</header>
            <div class="ado2-stats">
                <span>現有人力 <b>${s.now}</b> 人</span><i>｜</i><span>待補 <b>${s.open}</b> 人</span><i>｜</i><span>規劃 <b>${s.plan}</b> 人</span>
                <small>工讀生 ${s.intern} 人（另計）</small>
            </div>
            <div class="ado2-table-wrap"><table class="ado2-table">
                ${THEAD}
                <tbody>${body || (isNewHere ? '' : `<tr><td colspan="${COLS}" class="ado2-empty">尚無人員</td></tr>`)}${isNewHere ? editRow(view.edit.draft) : ''}</tbody>
            </table></div>
            ${view.canEdit && !isNewHere ? `<button type="button" class="ado2-add" data-org-act="add" data-g="${gi}">＋ 新增待補</button>` : ''}
        </section>`;
    }

    const THEAD = '<thead><tr><th>狀態</th><th>姓名／職稱</th><th>職稱</th><th>部別</th><th>到職日</th><th>營業處</th><th>主管</th><th>代理人</th><th>辦公室地點</th></tr></thead>';
    const emptyRow = () => `<tr><td colspan="${COLS}" class="ado2-empty">尚無人員</td></tr>`;

    /** v7：專案秘書寬表中沒有人員的處所：一列只顯示「處所｜處長」，不可編輯、不計人數 */
    const emptyOfficeRow = (od, n, grp) => {
        const g = grp || {};
        const cls = ['ado2-office-empty', 'ado2-grp', 'is-group-start', g.alt ? 'is-alt' : ''].filter(Boolean).join(' ');
        return `<tr class="${cls}" data-org-office-empty><td class="ado2-od is-first" data-org-od="${esc(od)}">${esc(od)}</td><td colspan="${n - 1}" class="ado2-office-empty-rest"></td></tr>`;
    };
    const emptyRowN = (n) => `<tr><td colspan="${n}" class="ado2-empty">尚無人員</td></tr>`;
    /** 一張表（工讀生及駐府人員：全寬） */
    function splitTable(title, statsHtml, bodyHtml, mod, cols) {
        return `<section class="ado2-group ado2-sheet ado2-sheet--${mod}" data-org-sheet="${mod}">
            <header class="ado2-group-head">${esc(title)}</header>
            <div class="ado2-stats">${statsHtml}</div>
            <div class="ado2-table-wrap"><table class="ado2-table">${theadOf(cols)}<tbody>${bodyHtml || emptyRowN(cols.length)}</tbody></table></div>
        </section>`;
    }
    /** 一組卡片（租管部秘書、專案秘書：桌機三欄、較窄自動減欄、手機單欄） */
    function cardSheet(title, statsHtml, cardsHtml, mod) {
        return `<section class="ado2-group ado2-sheet ado2-sheet--${mod}" data-org-sheet="${mod}">
            <header class="ado2-group-head">${esc(title)}</header>
            <div class="ado2-stats">${statsHtml}</div>
            <div class="ado2-cards">${cardsHtml || `<p class="ado2-empty ado2-cards-empty">尚無人員</p>`}</div>
        </section>`;
    }
    /** 一整張寬表（專案秘書）：表頭只出現一次（可固定在上方），tbodies＝每區一個 tbody；不放進瀑布流 */
    function wideSheet(title, statsHtml, tbodies, mod, cols) {
        return `<section class="ado2-group ado2-sheet ado2-sheet--${mod} ado2-sheet--wide" data-org-sheet="${mod}" data-org-wide>
            <header class="ado2-group-head">${esc(title)}</header>
            <div class="ado2-stats">${statsHtml}</div>
            <div class="ado2-table-wrap ado2-wide-wrap" data-org-wide-wrap><table class="ado2-table ado2-wide">${theadOf(cols)}${tbodies || `<tbody>${emptyRowN(cols.length)}</tbody>`}</table></div>
        </section>`;
    }
    function card(head, statsHtml, bodyHtml, cols, attr) {
        return `<section class="ado2-group ado2-card" data-org-card${attr || ''}>
            <header class="ado2-group-head">${esc(head)}</header>
            <div class="ado2-stats">${statsHtml}</div>
            <div class="ado2-table-wrap"><table class="ado2-table">${theadOf(cols)}<tbody>${bodyHtml || emptyRowN(cols.length)}</tbody></table></div>
        </section>`;
    }

    /** 新版：租管部秘書 → 專案秘書 → 工讀生及駐府人員（上下排列；前兩區為卡片） */
    function splitHtml() {
        const groups = (view.data && Array.isArray(view.data.groups)) ? view.data.groups : [];
        const m = buildSplit({ ...(view.data || {}), groups }, view.staff || [], view.titles); /* v10：連同頂層畫面設定（已刪除的合成待補等） */
        const c = m.counts;
        const seen = new Set();
        const stat = (now, open, unit) => `<span>${unit} <b>${now}</b> 人</span><i>｜</i><span>待補 <b>${open}</b> 人</span><i>｜</i><span>規劃 <b>${now + open}</b> 人</span>`;
        const NR = RENT_COLS.length;
        const rentBodies = m.rent.map((sg, gi) => `<tbody class="ado2-area-body" data-org-rent-body>
            <tr class="ado2-seg ado2-area" data-org-rent-seg="${esc(sg.name)}"><th colspan="${NR}" scope="rowgroup"><div class="ado2-area-bar">
                <strong class="ado2-area-name">${esc(sg.name)}｜${esc(sg.lead || PENDING)}</strong>
                <span class="ado2-area-stats" data-org-rent-stats>${stat(sg.now, sg.open, '現有人力')}</span>
            </div></th></tr>` +
            (sg.rows.length ? sg.rows.map((r, n) => splitRow({ ...r, grp: gi, grpAlt: gi % 2 === 1, grpFirst: n === 0 }, seen, RENT_COLS)).join('')
                : `<tr class="ado2-grp${gi % 2 === 1 ? ' is-alt' : ''} is-group-start"><td colspan="${NR}" class="ado2-empty">尚無人員</td></tr>`) +
            '</tbody>').join('');
        /* T-268 v4：專案秘書一整張寬表；每區一個 tbody：區主管深色分隔列（含該區人數）→ 處長子分隔列 → 秘書列 */
        const NP = PROJECT_COLS.length;
        const AREA_ACCENT = { 北區: '#2f5f8a', 中區: '#3f6b4e', 桃竹彰嘉區: '#6b4f8f', 南區: '#8a5a32', 高雄: '#2f6a6a', 未分區: '#6b7280' };
        const grpMark = (gi, first) => ({ grp: gi, grpAlt: gi % 2 === 1, grpFirst: !!first });
        const projBodies = m.projectAreas.map((a) => {
            let gi = 0;
            const accent = AREA_ACCENT[a.area] || AREA_ACCENT['未分區'];
            const internN = a.intern || 0;
            let body = `<tbody class="ado2-area-body" data-org-area-body style="--ado2-area-accent:${accent}">
            <tr class="ado2-seg ado2-area" data-org-area="${esc(a.area)}"><th colspan="${NP}" scope="rowgroup"><div class="ado2-area-bar">
                <strong class="ado2-area-name">${esc(a.area)}｜${esc(a.manager || PENDING)}</strong>
                <span class="ado2-area-stats" data-org-area-stats>${stat(a.now, a.open, '秘書')}<i>｜</i><span>工讀生 <b>${internN}</b> 人</span></span>
            </div></th></tr>`;
            /* v7：不再有處長分隔列與「區主管直屬（行政）」標題列；改在第一欄「處所｜處長」顯示，同處所只在第一列顯示 */
            /* v8：每個處所（含區主管直屬）是一塊；區內白／淺米交替，每換一區從白重新開始 */
            if (a.direct.length) {
                const span = groupSpan(a.direct, seen);
                body += a.direct.map((r, n) => splitRow({ ...r, od: DIRECT_CELL, odFirst: n === 0, odSkip: n !== 0, odSpan: n === 0 ? span : 0, ...grpMark(gi, n === 0) }, seen, PROJECT_COLS)).join('');
                gi += 1;
            }
            a.offices.forEach((o) => {
                const od = `${o.office || '未填營業處'}｜${o.director || PENDING}`;
                if (!o.rows.length) body += emptyOfficeRow(od, NP, { alt: gi % 2 === 1 }); /* 處長底下沒有人：仍保留一列顯示處所｜處長 */
                else {
                    const span = groupSpan(o.rows, seen);
                    body += o.rows.map((r, n) => splitRow({ ...r, od, odFirst: n === 0, odSkip: n !== 0, odSpan: n === 0 ? span : 0, ...grpMark(gi, n === 0) }, seen, PROJECT_COLS)).join('');
                }
                gi += 1;
            });
            return body + '</tbody>';
        }).join('');
        const extraBody = m.extra.map((r) => splitRow(r, seen, EXTRA_COLS)).join('');
        const isNew = view.canEdit && view.edit && view.edit.root === curRoot && view.edit.i === -1 && groups[view.edit.g];
        const adds = view.canEdit && view.data && groups.length
            ? `<div class="ado2-adds">${isNew ? `<div class="ado2-table-wrap ado2-new"><p class="ado2-new-head">新增待補（${esc(groups[view.edit.g].name || '')}）</p><table class="ado2-table"><tbody>${editRow(view.edit.draft)}</tbody></table></div>` :
                groups.map((g, gi) => `<button type="button" class="ado2-add" data-org-act="add" data-g="${gi}">＋ 新增待補（${esc(g.name || '')}）</button>`).join('')}</div>`
            : '';
        const notes = [];
        if (!view.data) notes.push('組織圖讀取失敗：代理人與辦公室地點暫時無法顯示，也不能編輯。');
        if (m.missing.length) notes.push(`組織圖中有 ${m.missing.length} 人在人力明細查無資料，未列入分表：${m.missing.join('、')}`);
        return `<div class="ado2-split" data-org-split>
            <div class="ado2-stats ado2-total">
                <span>現有人力 <b>${c.now}</b> 人</span><i>｜</i><span>待補 <b>${c.open}</b> 人</span><i>｜</i><span>規劃 <b>${c.now + c.open}</b> 人</span>
                <small>${T_RENT} ${c.rent} 人・${T_PROJECT} ${c.project} 人・駐府人員 ${c.resident} 人；工讀生 ${c.intern} 人（另計）；兼兩處者只算一次</small>
            </div>
            ${notes.map((t) => `<p class="ado2-staff-msg is-warn">${esc(t)}</p>`).join('')}
            ${wideSheet(T_RENT, stat(c.rent, c.rentOpen, '現有人力') + '<small>營業處：租賃管理部；主管為各區行政小組長</small>', rentBodies, 'rent', RENT_COLS)}
            ${wideSheet(T_PROJECT, stat(c.project, c.projectOpen, '現有人力') + '<small>派駐營業處：區主管 → 處長 → 秘書（人數只算秘書，兼兩處只算一次）</small>', projBodies, 'project', PROJECT_COLS)}
            ${splitTable(T_EXTRA, `<span>駐府人員 <b>${c.resident}</b> 人</span>`, extraBody, 'extra', EXTRA_COLS)}
            ${adds}
        </div>`;
    }

    function staffNotice() {
        if (view.staffState === 'fail') return '<p class="ado2-staff-msg is-fail" data-org-staff-msg>⚠️ 人力明細讀取失敗，暫時無法分成「租管部秘書／專案秘書」，職稱與主管也不顯示；以下先列組織圖原始資料。請稍後重新整理。</p>';
        if (view.staffState === 'loading') return '<p class="ado2-staff-msg is-loading" data-org-staff-msg>人力明細讀取中…</p>';
        return '';
    }

    const STYLE_ID = 'ado2-t268-style';
    function injectStyle() {
        if (document.getElementById(STYLE_ID) || !document.head) return;
        const st = document.createElement('style');
        st.id = STYLE_ID;
        st.textContent = [
            '.ado2-split { border-top: 1px solid var(--og-line); }',
            '.ado2-split > .ado2-group { border-right: 0; border-bottom: 1px solid var(--og-line); }',
            '.ado2-split .ado2-total { border-bottom: 1px solid var(--og-line); }',
            '.ado2-table tr.ado2-seg th { background: #ece4d2; color: var(--og-ink); text-align: left; padding: 0.42rem 0.8rem; font-size: 0.76rem; letter-spacing: 0.08em; }',
            /* 卡片：和原本租管部一樣固定三欄（區塊寬 ≥ 60rem，約 1280px 以上桌機）；平板兩欄（≥ 38rem）；手機單欄。
               依區塊寬度（container query）判斷，不支援的瀏覽器改用視窗寬度 */
            '.ado2-sheet--rent, .ado2-sheet--project { container-type: inline-size; }',
            '.ado2-cards { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; }',
            '@container (min-width: 38rem) { .ado2-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }',
            '@container (min-width: 60rem) { .ado2-cards { grid-template-columns: repeat(3, minmax(0, 1fr)); } }',
            '@supports not (container-type: inline-size) {',
            '  @media (min-width: 720px) { .ado2-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }',
            '  @media (min-width: 1200px) { .ado2-cards { grid-template-columns: repeat(3, minmax(0, 1fr)); } }',
            '}',
            '.ado2-cards > .ado2-card { min-width: 0; border: 0; box-shadow: 1px 0 0 var(--og-line), 0 1px 0 var(--og-line); }',
            /* 瀑布流（不留白）：JS 量好每張卡片高度後加上 is-masonry，列高 1px、卡片跨 N 列；dense 讓下一張卡片補到目前最短那一欄。
               卡片不搬動 DOM（輸入中的表單不失焦），卡片整張放在同一欄不會被切開；沒有 JS 量測時照舊一般 grid */
            '.ado2-cards.is-masonry { grid-auto-rows: 1px; grid-auto-flow: row dense; }',
            '.ado2-cards.is-masonry > .ado2-card { align-self: start; }',
            '.ado2-cards-empty { margin: 0; padding: 0.8rem; text-align: center; font-size: 0.8rem; }',
            /* 卡片內表格緊湊：縮內距、字距，長文字（到職日、代理人、辦公室地點、表頭）可換行；放不下時卡片內可橫向捲動，不會被裁掉 */
            '.ado2-card .ado2-table-wrap { max-width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }',
            '.ado2-card .ado2-table { font-size: 0.72rem; }',
            '.ado2-card .ado2-table th { padding: 0.4rem 0.15rem; letter-spacing: 0; white-space: normal; line-height: 1.25; word-break: break-all; }',
            '.ado2-card .ado2-table td { padding: 0.38rem 0.15rem; line-height: 1.3; }',
            '.ado2-card .ado2-table td.ado2-name { letter-spacing: 0; }',
            '.ado2-card .ado2-table td.ado2-joined, .ado2-card .ado2-table td.ado2-boss { white-space: normal; min-width: 2.6rem; }',
            '.ado2-card .ado2-table td.ado2-loc { white-space: normal; min-width: 3.2rem; max-width: none; overflow-wrap: anywhere; }',
            '.ado2-card .ado2-table tr.is-readonly td.ado2-name::after { display: block; font-size: 0.62rem; }',
            '.ado2-card .ado2-table tr.ado2-seg th { padding: 0.38rem 0.5rem; letter-spacing: 0.02em; }',
            '.ado2-card .ado2-tt-select { font-size: 0.7rem; padding: 0.1rem 0.05rem; }',
            '.ado2-card .ado2-tt-note, .ado2-card .ado2-tt-msg { min-width: 4rem; max-width: 7rem; margin-left: auto; margin-right: auto; overflow-wrap: anywhere; }',
            '.ado2-card .ado2-form { gap: 0.35rem 0.4rem; padding: 0.55rem 0.5rem 0.65rem; }',
            '.ado2-card .ado2-form-msg { overflow-wrap: anywhere; }',
            '@container (max-width: 26rem) { .ado2-card .ado2-form { grid-template-columns: minmax(0, 1fr); } }',
            '@media (max-width: 639px) { .ado2-card .ado2-table { font-size: 0.7rem; } .ado2-card .ado2-table th, .ado2-card .ado2-table td { padding-left: 0.12rem; padding-right: 0.12rem; } }',
            '.ado2-table tr.ado2-dir th { background: #f3ecdd; color: #4a3b22; border-top: 2px solid #e4d9c2; padding: 0.4rem 0.7rem; font-size: 0.76rem; letter-spacing: 0.06em; }',
            '.ado2-table td.ado2-tt { white-space: normal; }',
            '.ado2-tt-select { font: inherit; font-size: 0.74rem; font-weight: 700; color: var(--og-ink); padding: 0.12rem 0.2rem; border: 1px solid #ddd5c5; border-radius: 0.35rem; background: #fff; cursor: pointer; max-width: 5rem; }',
            '.ado2-tt-select.is-manual { border-color: #c9b07c; background: #fdf8ec; }',
            '.ado2-tt-select:focus { outline: none; border-color: var(--og-gold); box-shadow: 0 0 0 2px rgba(195, 161, 101, 0.25); }',
            '.ado2-tt-select:disabled { opacity: 0.6; cursor: wait; }',
            '.ado2-tt-note, .ado2-tt-msg { display: block; margin-top: 0.15rem; font-size: 0.68rem; font-weight: 700; line-height: 1.35; white-space: normal; min-width: 6rem; }',
            '.ado2-tt-note { color: #8a8f98; }',
            '.ado2-tt-msg { color: #a0452a; }',
            '.ado2-table tr.is-readonly td.ado2-name::after { content: "（唯讀）"; font-weight: 600; font-size: 0.68rem; color: #9aa1ab; }',
            '.ado2-table td.ado2-tt .ado2-tt-admin { color: #1f4f8a; }',
            '.ado2-staff-msg { margin: 0; padding: 0.55rem 1rem; font-size: 0.8rem; font-weight: 700; border-top: 1px solid var(--og-line); line-height: 1.6; }',
            '.ado2-staff-msg.is-fail { background: #fdf0ec; color: #a0452a; }',
            '.ado2-staff-msg.is-warn { background: #fdf8ec; color: #8a6a35; }',
            '.ado2-staff-msg.is-loading { background: #f6f7fa; color: #6b7280; }',
            '.ado2-adds { display: flex; flex-wrap: wrap; gap: 0.4rem; padding: 0.5rem; }',
            '.ado2-adds .ado2-add { width: auto; flex: 1 1 12rem; margin: 0; }',
            '.ado2-adds .ado2-new { flex: 1 1 100%; }',
            '.ado2-new-head { margin: 0; padding: 0.4rem 0.7rem; font-size: 0.8rem; font-weight: 700; color: #6b5530; }',
            /* T-268 v4b：專案秘書一整張寬表（不分欄、不進瀑布流）。
               桌機與手機都不限高度、不在框內上下捲動：整張表隨頁面從上到下完整顯示；表格最小寬 46rem，窄螢幕只在框內左右捲動，頁面本身不橫向捲動。
               根字級較小（0.86rem 實測只有 12.8px），寬表改用 px 固定約 14–15px 的正常字體。
               固定表頭：上層 .app-shell 有 overflow-hidden／backdrop-filter，原生 sticky 失效 → JS 在 body 放一份 position: fixed 的浮動表頭副本
               （只複製表頭文字、不可點、aria-hidden），不動原表格 DOM。 */
            '@supports (overflow: clip) { .adz-org.ado2 { overflow: clip; } }',
            '.ado2-wide-wrap { max-width: 100%; overflow-x: auto; overflow-y: hidden; max-height: none; -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain; }',
            '.ado2-wide { min-width: 52rem; font-size: 15px; }',
            '.ado2-wide thead th { font-size: 14px; padding: 0.5rem 0.5rem; box-shadow: 0 1px 0 #ddcfb2; }',
            '.ado2-wide td { padding: 0.4rem 0.5rem; font-size: 15px; vertical-align: middle; }',
            '.ado2-wide td.ado2-st { font-size: 13.5px; }',
            '.ado2-wide td.ado2-loc { min-width: 7rem; max-width: 16rem; }',
            '.ado2-wide .ado2-tt-select { font-size: 14px; max-width: 6.5rem; padding: 0.15rem 0.25rem; }',
            '.ado2-wide .ado2-tt-note, .ado2-wide .ado2-tt-msg { font-size: 12.5px; }',
            '.ado2-wide tr.is-readonly td.ado2-name::after { font-size: 12px; }',
            '.ado2-wide tr.ado2-area th { background: var(--og-ink); color: #f4ead3; padding: 0.72rem 1rem; font-size: 16px; letter-spacing: 0.08em; border-top: 2px solid var(--og-gold); border-bottom: 1px solid var(--og-gold); white-space: normal; }',
            '.ado2-wide tbody:first-of-type tr.ado2-area th { border-top: 0; }',
            /* 區主管名稱後面緊接人數統計，都放左側；左右捲動時停在框的左邊（手機初始畫面就看得到） */
            '.ado2-area-bar { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: flex-start; gap: 0.25rem 1rem; position: sticky; left: 1rem; max-width: calc(100vw - 3rem); max-width: calc(100cqw - 2rem); }',
            '.ado2-area-name { font-weight: 800; }',
            '.ado2-area-stats { font-size: 14px; font-weight: 600; color: #d8caa6; letter-spacing: 0.04em; }',
            '.ado2-area-stats b { font-weight: 800; color: #fff; }',
            '.ado2-area-stats i { font-style: normal; color: var(--og-gold); margin: 0 0.3rem; }',
            '.ado2-wide tr.ado2-dir th { padding: 0.5rem 1rem; font-size: 14.5px; white-space: normal; }',
            /* T-268 v7：第一欄「處所｜處長」；同處所第一列畫上分隔線，區主管直屬用藍色 */
            /* T-268 v8：處所分組色塊（白／#faf6ee 交替）、組間 2px #d9c9a3、處所欄 4px 區色條、直屬維持淺藍 */
            '.ado2-wide td.ado2-od, .ado2-sheet--project .ado2-wide thead th:first-child { white-space: nowrap; text-align: center; }',
            '.ado2-wide td.ado2-od { font-weight: 800; color: #4a3b22; background: #faf6ec; border-right: 1px solid #e4d9c2; padding-left: 0.8rem; padding-right: 0.8rem; text-align: center; vertical-align: middle; box-shadow: inset 4px 0 0 var(--ado2-area-accent, var(--og-gold)); }',
            '.ado2-wide td.ado2-od.is-direct { color: #1f4f8a; background: #eef3f9; border-right-color: #cfdbea; box-shadow: inset 4px 0 0 #4a7ab5; }',
            '.ado2-wide tr.ado2-grp td { background-color: #fff; }',
            '.ado2-wide tr.ado2-grp.is-alt td { background-color: #faf6ee; }',
            '.ado2-wide tr.ado2-grp td.ado2-od { background-color: #fff; }',
            '.ado2-wide tr.ado2-grp.is-alt td.ado2-od { background-color: #faf6ee; }',
            '.ado2-wide tr.is-direct td, .ado2-wide tr.ado2-grp.is-direct td { background-color: #f4f8fc; }',
            '.ado2-wide tr.is-direct td.ado2-od, .ado2-wide tr.ado2-grp.is-direct td.ado2-od { background-color: #eef3f9; }',
            '.ado2-wide tr.is-group-start td { border-top: 2px solid #d9c9a3; }',
            '.ado2-wide tr.ado2-area + tr.is-group-start td { border-top: 0; }',
            '.ado2-wide tr.ado2-grp:not(.is-group-start) td { border-top: 1px solid #f1ede5; }',
            '.ado2-wide tr.is-open td:not(.ado2-od) { background-color: #fbf6ea; color: #8a6a35; }',
            '.ado2-wide tr.is-intern td:not(.ado2-od) { background-color: #f1f4f8; color: #3c5274; }',
            '.ado2-wide tr.ado2-office-empty td.ado2-office-empty-rest { background: inherit; }',
            '.ado2-wide tr.ado2-grp.ado2-office-empty td.ado2-office-empty-rest { background-color: #fff; }',
            '.ado2-wide tr.ado2-grp.is-alt.ado2-office-empty td.ado2-office-empty-rest { background-color: #faf6ee; }',
            /* 浮動表頭副本（放在 body，避開 .app-shell 的 backdrop-filter 對 fixed 的影響） */
            '.ado2-float-head { position: fixed; z-index: 30; overflow: hidden; pointer-events: none; background: #f4efe4; box-shadow: 0 2px 6px rgba(20, 34, 56, 0.12); }',
            '.ado2-float-head[hidden] { display: none; }',
            '.ado2-float-head .ado2-table { table-layout: fixed; min-width: 0; }',
            /* T-268 v10：待補列「刪除」按鈕（只有組織圖編輯者看得到） */
            '.ado2-vac-del { font: inherit; font-size: 12.5px; font-weight: 700; line-height: 1.2; color: #a0452a; background: #fff; border: 1px solid #e2b9a8; border-radius: 0.35rem; padding: 0.12rem 0.5rem; cursor: pointer; }',
            '.ado2-vac-del:hover { background: #fdf0ec; }',
            '.ado2-vac-del:disabled { opacity: 0.6; cursor: wait; }'
        ].join('\n');
        document.head.appendChild(st);
    }

    function html(data, opts) {
        const o = opts || {};
        const d = data && Array.isArray(data.groups) ? data : DEFAULT;
        let body = '';
        if (view.staffState === 'ok' && Array.isArray(view.staff)) {
            try { body = splitHtml(); } catch { body = ''; }
            if (!body) body = '<p class="ado2-staff-msg is-fail" data-org-staff-msg>⚠️ 人力明細分表失敗，以下先列組織圖原始資料，職稱與主管不顯示。</p>';
        }
        if (!body || !/data-org-split/.test(body)) body += `${body ? '' : staffNotice()}<div class="ado2-groups">${d.groups.map(group).join('')}</div>`;
        const leads = (d.lead || []).map((l, i) => {
            const vacant = isVacantName(l.name);
            return `<div class="ado2-lead ado2-lead--${i % 3}${vacant ? ' is-vacant' : ''}">${esc(l.role)}｜${esc(vacant ? '待補' : l.name)}</div>`;
        }).join('');
        return `<div class="ado2-title">${esc(d.title || DEFAULT.title)}</div>
            <div class="ado2-head">
                <div class="ado2-leads">${leads}</div>
                ${o.hideDoc ? '' : `<a class="ado2-doc" href="${DOC_HREF}" target="_blank" rel="noopener" title="開啟 PDF">
                    <span class="ado2-doc-mark">PDF</span>
                    <span class="ado2-doc-body">
                        <strong>秘書及專案任務管理辦法</strong>
                        <small>${DOC_LABEL}</small>
                    </span>
                </a>`}
            </div>
            ${o.hideDoc ? '' : '<div class="ado2-ack" data-doc-ack="secretary-policy-1151012"></div>'}
            ${editMode(curRoot) === 'full' ? '<p class="ado2-edit-tip">✏️ 你可以修改組織圖：點人員那一列就能改；職稱直接用該列的選單選「行政／秘書」；待補列可按「刪除」；離職會記離職日並轉成待補，儲存後會自動停用他的工具箱帳號並強制登出（若之後復職，需到後台帳號管理手動重新啟用）。</p>' : ''}
            ${editMode(curRoot) === 'limited' ? '<p class="ado2-edit-tip">✏️ 你可以修改代理人與辦公室地點：點人員那一列就能改。</p>' : ''}
            ${body}
            ${d.note ? `<p class="ado2-note">${esc(d.note)}</p>` : ''}`;
    }

    /* ===== T-268 v3：卡片瀑布流（為倢回饋「不要留白」） =====
     * 每張卡片依自然高度設 grid-row-end: span N（1px 一列），grid dense 自動把卡片放到最短的一欄；
     * 欄數仍由上面的 container query / media query 決定（寬三欄、窄兩欄、手機一欄）。
     * 只改卡片的 style，不搬動、不重建 DOM：開著的編輯表單、職稱選單、輸入中的文字與焦點都不受影響。
     * 卡片 align-self: start，跨列數不會改變卡片本身高度 → ResizeObserver 不會因此再觸發（不會迴圈）。
     * 區塊隱藏（寬度 0）時不量，顯示後卡片尺寸改變由 ResizeObserver 觸發重排；沒有 ResizeObserver 時改聽視窗縮放。 */
    function layoutCards(box) {
        if (!box || typeof box.getBoundingClientRect !== 'function') return;
        if (!(box.getBoundingClientRect().width > 0)) return; /* 隱藏中：先不動，顯示後再排 */
        const cards = Array.from(box.children).filter((el) => el.classList && el.classList.contains('ado2-card'));
        if (!cards.length) { box.classList.remove('is-masonry'); return; }
        const spans = cards.map((el) => Math.max(1, Math.ceil(el.getBoundingClientRect().height)));
        cards.forEach((el, i) => {
            const v = `span ${spans[i]}`;
            if (el.style.gridRowEnd !== v) el.style.gridRowEnd = v;
        });
        if (!box.classList.contains('is-masonry')) box.classList.add('is-masonry');
    }
    let cardRO = null;
    let cardRaf = 0;
    const cardBoxes = () => ROOT_IDS.map((id) => document.getElementById(id)).filter(Boolean)
        .flatMap((r) => Array.from(r.querySelectorAll('.ado2-cards')));
    function layoutAllCards() {
        cardBoxes().forEach((b) => { try { layoutCards(b); } catch { /* 排版失敗照舊一般 grid */ } });
    }
    function watchCards() {
        layoutAllCards();
        if (typeof ResizeObserver === 'function') {
            if (!cardRO) {
                cardRO = new ResizeObserver((entries) => {
                    const boxes = new Set();
                    entries.forEach((en) => { const b = en.target.parentElement; if (b) boxes.add(b); });
                    boxes.forEach((b) => { try { layoutCards(b); } catch { /* ignore */ } });
                });
            }
            cardRO.disconnect(); /* 重畫後舊卡片已移除，改觀察新卡片 */
            cardBoxes().forEach((b) => Array.from(b.children).forEach((el) => {
                if (el.classList && el.classList.contains('ado2-card')) cardRO.observe(el);
            }));
        } else if (!watchCards.onResize && typeof window.addEventListener === 'function') {
            watchCards.onResize = () => {
                if (cardRaf) return;
                const raf = window.requestAnimationFrame || ((f) => setTimeout(f, 16));
                cardRaf = raf(() => { cardRaf = 0; layoutAllCards(); });
            };
            window.addEventListener('resize', watchCards.onResize);
        }
    }

    /* ===== T-268 v4b：專案秘書寬表的浮動表頭 =====
     * 上層 .app-shell 有 overflow-hidden 與 backdrop-filter，原生 sticky 表頭會失效、裡面的 fixed 也會跑位，
     * 所以在 document.body 放一份 position: fixed 的表頭副本：只在原表頭捲出畫面上方、表格還在畫面內時顯示；
     * top＝上方導覽列（#app-chrome／.app-chrome、.gc-top）「實際可見」的下緣：導覽列雖是 sticky 但被上層容器帶著捲走
     * （getBoundingClientRect().bottom ≤ 0）或不可見時 top＝0；左右位置與寬度跟寬表外框一樣，並跟著外框左右捲動。（v4c）
     * 副本只有表頭文字（aria-hidden、pointer-events: none），不改原表格 DOM、不影響編輯；量測失敗就隱藏，照舊整頁捲動。 */
    const NAV_SELECTOR = '#app-chrome, .app-chrome, .gc-top';
    function navOffset() {
        try {
            if (typeof window.getComputedStyle !== 'function') return 0;
            const vh = window.innerHeight || document.documentElement.clientHeight || 0;
            let top = 0;
            for (const nav of document.querySelectorAll(NAV_SELECTOR)) {
                if (nav.classList.contains('hidden')) continue;
                const cs = window.getComputedStyle(nav);
                if (cs.display === 'none' || cs.visibility === 'hidden' || !/sticky|fixed/.test(cs.position || '')) continue;
                const r = nav.getBoundingClientRect();
                /* 只算真的貼在畫面上方、看得到的導覽列：有尺寸、下緣在畫面內、上緣在畫面頂端附近（不超過半個畫面） */
                if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.top <= 1)) continue;
                if (vh > 0 && r.bottom > vh / 2) continue;
                top = Math.max(top, Math.ceil(r.bottom));
            }
            return top;
        } catch {
            return 0;
        }
    }
    const floats = new Map(); /* 寬表外框 → 浮動表頭 { el, inner, sig } */
    const wideWraps = () => ROOT_IDS.map((id) => document.getElementById(id)).filter(Boolean)
        .flatMap((r) => Array.from(r.querySelectorAll('[data-org-wide-wrap]')));
    const hideFloat = (f) => { if (f && !f.el.hidden) f.el.hidden = true; };
    function syncFloat(wrap, top) {
        let f = floats.get(wrap);
        const table = wrap.querySelector('table.ado2-wide');
        const row = table && table.tHead && table.tHead.rows[0];
        if (!row || !document.body) { hideFloat(f); return; }
        const box = wrap.getBoundingClientRect();
        const hr = table.tHead.getBoundingClientRect();
        /* 原表頭已捲到導覽列上方、表格下緣還在表頭高度以下 → 顯示副本；隱藏中的頁面寬度 0 → 不顯示 */
        if (!(box.width > 0 && hr.height > 0 && hr.top < top && box.bottom > top + hr.height)) { hideFloat(f); return; }
        if (!f) {
            const el = document.createElement('div');
            el.className = 'ado2-float-head';
            el.setAttribute('aria-hidden', 'true');
            el.setAttribute('data-org-float-head', '');
            el.hidden = true;
            const inner = document.createElement('div');
            el.appendChild(inner);
            document.body.appendChild(el);
            f = { el, inner, sig: '' };
            floats.set(wrap, f);
        }
        /* 欄寬照原表頭量（編輯表單打開等造成欄寬改變時重建副本） */
        const tw = table.getBoundingClientRect().width;
        const ws = Array.from(row.cells).map((c) => Math.round(c.getBoundingClientRect().width * 100) / 100);
        const sig = `${tw}|${ws.join(',')}|${row.textContent}`;
        if (f.sig !== sig) {
            f.sig = sig;
            f.inner.innerHTML = `<table class="ado2-table ado2-wide" style="width:${tw}px"><colgroup>${ws.map((x) => `<col style="width:${x}px">`).join('')}</colgroup><thead>${row.outerHTML}</thead></table>`;
        }
        const st = f.el.style;
        st.top = `${top}px`;
        st.left = `${box.left + (wrap.clientLeft || 0)}px`;
        st.width = `${wrap.clientWidth || box.width}px`;
        f.inner.style.transform = `translateX(${-(wrap.scrollLeft || 0)}px)`;
        f.el.hidden = false;
    }
    function syncFloats() {
        const top = navOffset();
        for (const [w, f] of floats) {
            if (!w.isConnected) { f.el.remove(); floats.delete(w); } /* 重畫後舊表格已移除 */
        }
        wideWraps().forEach((w) => { try { syncFloat(w, top); } catch { hideFloat(floats.get(w)); } });
    }
    let floatRaf = 0;
    let floatIO = null;
    const floatLater = () => {
        if (floatRaf) return;
        const raf = window.requestAnimationFrame || ((fn) => setTimeout(fn, 16));
        floatRaf = raf(() => { floatRaf = 0; try { syncFloats(); } catch { /* ignore */ } });
    };
    function watchFloat() {
        syncFloats();
        /* 寬表進出畫面、所在頁面被隱藏（切換分頁）時也重新判斷 */
        if (typeof IntersectionObserver === 'function') {
            if (!floatIO) floatIO = new IntersectionObserver(floatLater);
            floatIO.disconnect();
            wideWraps().forEach((w) => floatIO.observe(w));
        }
        if (watchFloat.bound || typeof window.addEventListener !== 'function') return;
        watchFloat.bound = true;
        /* capture：頁面、上層容器與寬表外框（左右）的捲動都收得到 */
        window.addEventListener('scroll', floatLater, { passive: true, capture: true });
        window.addEventListener('resize', floatLater);
        document.addEventListener('click', floatLater, true);
    }

    function render(data) {
        if (data !== undefined) view.data = data;
        try { injectStyle(); } catch { /* 版面樣式失敗不影響資料 */ }
        ROOT_IDS.forEach((id) => {
            const root = document.getElementById(id);
            if (!root) return;
            curRoot = id;
            root.classList.add('ado2');
            root.innerHTML = html(view.data, { hideDoc: root.hasAttribute('data-org-hide-doc') });
            if (!root.dataset.bound) {
                root.dataset.bound = '1';
                root.addEventListener('click', onClick);
                root.addEventListener('change', onChange);
            }
        });
        curRoot = 'admin-org';
        try { watchCards(); } catch { /* 瀑布流失敗照舊一般 grid */ }
        try { watchFloat(); } catch { /* 浮動表頭失敗照舊整頁捲動 */ }
        /* 閱畢知悉（js/doc-ack.js）畫在管理辦法卡片下方，人力名冊重畫後要補畫 */
        if (window.DocAck && typeof window.DocAck.paint === 'function') window.DocAck.paint();
    }

    /** 把表單目前的值收進 view.edit，重畫時不會遺失 */
    function collect() {
        const form = view.edit && document.querySelector('#' + (view.edit.root || 'admin-org') + ' [data-org-form]');
        if (!form || !view.edit) return;
        form.querySelectorAll('[data-f]').forEach((el) => {
            const k = el.dataset.f;
            if (k === 'status') view.edit.status = el.value;
            else if (k === 'leaveDate') view.edit.leaveDate = el.value;
            else if (k === 'joinedDate') {
                if (el.value) view.edit.draft.joined = isoToJoined(el.value);
            }
            else view.edit.draft[k] = el.value.trim();
        });
    }

    function onChange(e) {
        const sel = e.target.closest && e.target.closest('[data-org-title]');
        if (sel) {
            saveTitle(sel.dataset.name || '', sel.value);
            return;
        }
        if (e.target.matches('[data-org-form] [data-f="status"]')) {
            collect();
            render();
        }
    }

    function onClick(e) {
        const rootId = (e.currentTarget && e.currentTarget.id) || 'admin-org';
        if (e.target.closest('[data-org-title], [data-org-title-msg], [data-org-vac-msg], .ado2-tt-note')) return; /* 職稱選單不開該列的編輯表單 */
        const act = e.target.closest('[data-org-act]');
        if (act) {
            const a = act.dataset.orgAct;
            if (!view.data) return;
            if (a === 'add') {
                if (!view.canEdit) return; /* 新增待補只開放組織圖編輯者 */
                view.edit = { root: rootId, g: +act.dataset.g, i: -1, status: '待補', draft: { status: '待補', name: '', dept: '', joined: '', office: '', deputy: '', officeLocation: '' } };
                view.msg = '';
                render();
            } else if (a === 'cancel') {
                view.edit = null;
                render();
            } else if (a === 'save') save();
            else if (a === 'del-vac') {
                if (view.canEdit) deleteVacancy(act.dataset.key || ''); /* 只開放組織圖編輯者；伺服器 admin_org_editor 會再檢查 */
            } else if (a === 'delete') {
                if (view.canEdit && view.edit && !view.edit.limited) remove(); /* 刪除待補只開放組織圖編輯者 */
            }
            return;
        }
        if (e.target.closest('[data-org-form]')) return;
        const tr = e.target.closest('[data-org-row]');
        const mode = editMode(rootId);
        if (!tr || !mode || !view.data) return;
        const g = +tr.dataset.g;
        const i = +tr.dataset.i;
        if (view.edit && view.edit.root === rootId && view.edit.g === g && view.edit.i === i) view.edit = null;
        else {
            const p = view.data.groups[g].people[i];
            view.edit = { root: rootId, g, i, status: p.status || '在職', draft: { ...p }, limited: mode === 'limited' };
        }
        view.msg = '';
        render();
    }

    function fail(msg) {
        view.msg = msg;
        render();
    }

    async function commit(next, leave) {
        const auth = window.skyfunAuth;
        view.busy = true;
        view.msg = '';
        render();
        try {
            const res = await auth.rpc('admin_org_user_save', { p_token: auth.getToken(), p_data: next, p_updated_at: view.updatedAt, p_leave: leave || null });
            view.busy = false;
            if (!res?.ok) return fail(res?.error || '儲存失敗');
            view.updatedAt = res.updatedAt;
            view.edit = null;
            render(next);
            refreshStaff(); /* 儲存後人力明細會由伺服器同步；重讀讓分表跟著更新 */
        } catch (err) {
            view.busy = false;
            fail(err?.message || '儲存失敗，請稍後再試');
        }
    }

    /** 新 RPC 在資料庫還沒建立（PostgREST 找不到函式） */
    function isMissingRpc(err) {
        const code = String((err && (err.code || err.status)) || '');
        const msg = String((err && (err.message || err.error)) || err || '');
        return code === 'PGRST202' || code === '404' || code === '42883' ||
            /could not find the function|schema cache|function .* does not exist|\b404\b/i.test(msg);
    }
    const MISSING_MSG = '此功能的資料庫更新尚未套用，暫時無法儲存';

    /** 有限編輯存檔：深拷貝目前資料，只換該列的 deputy（在職列）與 officeLocation，其餘一律不動；不帶 p_leave */
    async function saveLimited() {
        collect();
        const { g, i, draft } = view.edit;
        const next = JSON.parse(JSON.stringify(view.data));
        const p = next.groups && next.groups[g] && next.groups[g].people && next.groups[g].people[i];
        if (!p) return fail('找不到這一列，請重新整理後再改');
        const loc = String(draft.officeLocation || '').trim();
        const dep = String(draft.deputy || '').trim();
        if (loc.length > MAX_TEXT) return fail(`辦公室地點最多 ${MAX_TEXT} 字`);
        if (!isOpen(p) && dep.length > MAX_TEXT) return fail(`代理人最多 ${MAX_TEXT} 字`);
        if (!isOpen(p)) p.deputy = dep;
        p.officeLocation = loc;
        const auth = window.skyfunAuth;
        view.busy = true;
        view.msg = '';
        render();
        try {
            const res = await auth.rpc('admin_org_biz_save_proxy_office', { p_token: auth.getToken(), p_data: next, p_updated_at: view.updatedAt });
            view.busy = false;
            /* 回傳空值多半是函式不存在被代理層吃掉；寧可報錯也不能假裝成功 */
            if (res == null) return fail(MISSING_MSG);
            if (!res.ok) return fail(isMissingRpc(res.error) ? MISSING_MSG : (res.error || '儲存失敗'));
            view.updatedAt = res.updatedAt;
            view.edit = null;
            render(next); /* 兩邊（行政專區、業務主管專區）同時重畫 */
            refreshStaff();
        } catch (err) {
            view.busy = false;
            fail(isMissingRpc(err) ? MISSING_MSG : (err?.message || '儲存失敗，請稍後再試'));
        }
    }

    /* ===== T-268 v2：職稱（行政／秘書）人工指定 ===== */
    const TITLE_MISSING_MSG = '資料庫尚未啟用職稱儲存功能，職稱未儲存';
    let titleEpoch = 0; /* 每次存檔成功 +1；較早送出的讀取結果不覆蓋剛存好的值 */
    let titleListMissing = false; /* 讀取 RPC 不存在（資料庫未套用）：本次頁面不再重複請求 */

    /** 只有組織圖編輯者（full）可改；伺服器 admin_org_editor 會再檢查。失敗時選單回到原值（重畫即恢復）並在該列提示 */
    async function saveTitle(name, title) {
        const k = normName(name);
        if (!k || !TITLE_OPTIONS.includes(title) || !view.canEdit || view.titleBusy.has(k)) { render(); return; }
        const auth = window.skyfunAuth;
        const token = auth?.getToken?.();
        collect(); /* 保留目前開著的編輯表單內容 */
        if (!token || !auth?.rpc) { view.titleMsg.set(k, '請先登入工具箱，職稱未儲存'); render(); return; }
        view.titleBusy.add(k);
        view.titleMsg.delete(k);
        render();
        let msg = '';
        try {
            const res = await auth.rpc('admin_org_staff_title_set', { p_token: token, p_name: String(name).trim(), p_title: title });
            if (res == null) msg = TITLE_MISSING_MSG; /* 回傳空值多半是函式不存在被代理層吃掉；寧可報錯也不能假裝成功 */
            else if (!res.ok) {
                const e = res.error;
                msg = isMissingRpc(e) ? TITLE_MISSING_MSG
                    : res.code === 'forbidden' ? '沒有修改職稱的權限，職稱未儲存'
                        : `${String(e || '儲存失敗')}，職稱未儲存`;
            } else {
                titleEpoch += 1;
                titleListMissing = false;
                view.titles.set(k, TITLE_OPTIONS.includes(res.title) ? res.title : title);
            }
        } catch (err) {
            msg = isMissingRpc(err) ? TITLE_MISSING_MSG : `職稱未儲存：${(err && err.message) || '連線失敗，請稍後再試'}`;
        }
        view.titleBusy.delete(k);
        if (msg) view.titleMsg.set(k, msg);
        collect();
        render();
    }

    /** 讀人工職稱（兩個區塊共用一次請求）；失敗回傳 null＝保留目前（預設）顯示 */
    let titleInflight = null;
    function fetchTitles() {
        if (titleListMissing) return Promise.resolve(null);
        if (titleInflight) return titleInflight;
        const auth = window.skyfunAuth;
        const token = auth?.getToken?.();
        if (!token || !auth?.rpc) return Promise.resolve(null);
        const epoch = titleEpoch;
        titleInflight = Promise.resolve()
            .then(() => auth.rpc('admin_org_staff_title_list', { p_token: token }))
            .then((res) => {
                if (!res || res.ok === false || !Array.isArray(res.titles)) {
                    if (res == null || isMissingRpc(res && res.error)) titleListMissing = true;
                    return null;
                }
                const map = new Map();
                res.titles.forEach((t) => {
                    const n = normName(t && t.name);
                    if (n && TITLE_OPTIONS.includes(t.title)) map.set(n, t.title);
                });
                return { map, epoch };
            })
            .catch((err) => {
                if (isMissingRpc(err)) titleListMissing = true;
                return null;
            })
            .finally(() => { titleInflight = null; });
        return titleInflight;
    }
    function applyTitles(result) {
        const v = result && result.status === 'fulfilled' ? result.value : null;
        if (v && v.map && v.epoch === titleEpoch) view.titles = v.map;
    }

    function save() {
        if (view.busy || !view.edit) return;
        if (view.edit.limited) return saveLimited();
        collect();
        const { g, i, status, draft } = view.edit;
        const next = JSON.parse(JSON.stringify(view.data));
        const people = next.groups[g].people;
        const old = i >= 0 ? people[i] : null;
        let leave = null;
        let rowData;
        if (status === '離職') {
            if (!view.edit.leaveDate) return fail('請填離職日');
            leave = { name: old.name, group: next.groups[g].name, dept: draft.dept, office: draft.office, joined: old.joined, date: view.edit.leaveDate };
            rowData = { status: '待補', name: '', dept: draft.dept, joined: '', office: draft.office, deputy: '', officeLocation: draft.officeLocation || '' };
        } else if (status === '待補') {
            if (!draft.office) return fail('請填營業處');
            rowData = { status: '待補', name: '', dept: draft.dept, joined: '', office: draft.office, deputy: '', officeLocation: draft.officeLocation || '' };
        } else {
            if (!draft.name) return fail('請填姓名');
            rowData = { status: '在職', name: draft.name, dept: draft.dept, joined: draft.joined, office: draft.office, deputy: draft.deputy, officeLocation: draft.officeLocation || '' };
        }
        if (old && old.status !== '待補' && status === '待補') return fail('在職人員離開請選「離職」並填離職日');
        if (String(rowData.officeLocation || '').length > 40) return fail('辦公室地點最多 40 字');
        if (i >= 0) people[i] = rowData;
        else people.push(rowData);
        commit(next, leave);
    }

    function remove() {
        if (view.busy || !view.edit || view.edit.i < 0) return;
        const p = view.data.groups[view.edit.g].people[view.edit.i];
        if (!isOpen(p) || !confirm(`刪除「${p.office || ''}」這個待補職缺？`)) return;
        const before = splitOf(view.data);
        const next = JSON.parse(JSON.stringify(view.data));
        next.groups[view.edit.g].people.splice(view.edit.i, 1);
        afterVacancyRemoved(next, before);
        commit(next, null);
    }

    /* ===== T-268 v10：待補列直接「刪除」（只限組織圖編輯者 view.canEdit；伺服器 admin_org_user_save 會再檢查 admin_org_editor） =====
     * 合成待補（北五處規劃名額）：key 記到 data.hiddenSyntheticVacancies；一般待補：從組織圖移除該待補列（確認原始位置確實是待補）。
     * 都用現有 admin_org_user_save 整份保存（樂觀鎖 p_updated_at，不帶 p_leave → 不是離職），不存瀏覽器本機；失敗提示並保留原列。 */
    const splitOf = (data) => buildSplit(data, view.staff || [], view.titles);
    const synKeys = (m) => m.project.flatMap((o) => o.rows).filter((r) => r.synthetic).map((r) => r.key);
    /** 移除一般待補後：因此自動補回的合成待補一併隱藏；刪到沒有任何列的處所記下來保留「處所｜處長」空列 */
    function afterVacancyRemoved(next, before) {
        const had = new Set(synKeys(before));
        const added = synKeys(splitOf(next)).filter((k) => !had.has(k));
        if (added.length) next[HIDDEN_SYN] = strList(hiddenSyntheticOf(next).concat(added));
        const now = new Set(splitOf(next).project.map((o) => o.office));
        const lost = before.project.map((o) => o.office).filter((o) => o && !now.has(o));
        if (lost.length) next[KEPT_OFFICES] = strList(keptOfficesOf(next).concat(lost));
    }
    const VAC_GONE = '找不到這個待補（可能剛被其他人改過），請重新整理後再試';
    async function deleteVacancy(key) {
        if (!key || !view.canEdit || view.busy || !view.data || !Array.isArray(view.data.groups)) return;
        collect(); /* 保留目前開著的編輯表單內容 */
        const before = splitOf(view.data);
        const hits = before.rent.flatMap((s) => s.rows).concat(before.project.flatMap((o) => o.rows), before.extra)
            .filter((r) => r.kind === 'vacancy' && r.key === key);
        const r = hits[0];
        const gone = () => { view.vacMsg.set(key, VAC_GONE); render(); };
        if (!r) return gone();
        const where = [...new Set(hits.map((x) => x.office).filter(Boolean))].join('、') || '未填營業處';
        const next = JSON.parse(JSON.stringify(view.data));
        let shiftG = null;
        if (r.synthetic) {
            if (!/^x:/.test(key)) return gone();
            if (!confirm(`刪除「${where}」這個待補（畫面規劃名額）？刪除後所有人都不會再看到。`)) return;
            next[HIDDEN_SYN] = strList(hiddenSyntheticOf(next).concat(key));
            const now = new Set(splitOf(next).project.map((o) => o.office));
            const lost = before.project.map((o) => o.office).filter((o) => o && !now.has(o));
            if (lost.length) next[KEPT_OFFICES] = strList(keptOfficesOf(next).concat(lost));
        } else {
            const people = next.groups[r.gi] && next.groups[r.gi].people;
            const p = Array.isArray(people) ? people[r.i] : null;
            if (!p || !isOpen(p) || key !== `${r.gi}:${r.i}`) return gone(); /* 絕不刪在職人員 */
            if (!confirm(`刪除「${String(p.office || where)}」這個待補職缺？刪除後所有人都不會再看到。`)) return;
            people.splice(r.i, 1);
            shiftG = r.gi;
            afterVacancyRemoved(next, before);
        }
        const auth = window.skyfunAuth;
        const token = auth?.getToken?.();
        if (!token || !auth?.rpc) { view.vacMsg.set(key, '請先登入工具箱，待補未刪除'); render(); return; }
        view.busy = true;
        view.vacBusy = key;
        view.vacMsg.delete(key);
        render();
        let msg = '';
        try {
            const res = await auth.rpc('admin_org_user_save', { p_token: token, p_data: next, p_updated_at: view.updatedAt });
            if (res == null) msg = '儲存失敗（沒有回應），待補未刪除';
            else if (!res.ok) msg = `${String(res.error || '儲存失敗')}，待補未刪除`;
            else {
                view.updatedAt = res.updatedAt;
                view.data = next;
                view.vacMsg.clear(); /* 待補位置可能變動，舊訊息不再對應 */
                if (view.edit && shiftG != null && view.edit.g === shiftG) view.edit = null; /* 同組列序已變 */
            }
        } catch (err) {
            msg = `待補未刪除：${(err && err.message) || '連線失敗，請稍後再試'}`;
        }
        view.busy = false;
        view.vacBusy = '';
        if (msg) view.vacMsg.set(key, msg);
        render();
        if (!msg && shiftG != null) refreshStaff();
    }

    /** 人力明細（admin_points_staff，經唯讀 admin_points_view；日期範圍＝台北今天同一天），只保留 staff。
     *  同時間只發一次，兩個區塊共用。 */
    let staffInflight = null;
    function fetchStaff() {
        if (staffInflight) return staffInflight;
        const auth = window.skyfunAuth;
        const token = auth?.getToken?.();
        if (!token || !auth?.rpc) return Promise.reject(new Error('未登入'));
        const day = taipeiToday();
        staffInflight = Promise.resolve()
            .then(() => auth.rpc('admin_points_view', { p_token: token, p_start: day, p_end: day }))
            .then((res) => {
                if (!res || res.ok === false || !Array.isArray(res.staff)) throw new Error((res && res.error) || '人力明細讀不到');
                return res.staff.map(pickStaff).filter((s) => s.name);
            })
            .finally(() => { staffInflight = null; });
        return staffInflight;
    }
    function applyStaff(result) {
        if (result.status === 'fulfilled') {
            view.staff = result.value;
            view.staffState = 'ok';
        } else {
            view.staff = null;
            view.staffState = 'fail';
        }
    }
    /** 存檔後重讀人力明細；讀不到就退回原始分組並提示（避免顯示過期的分類） */
    async function refreshStaff() {
        const auth = window.skyfunAuth;
        if (!auth?.getToken?.() || !auth.rpc) return;
        const [r] = await Promise.allSettled([fetchStaff()]);
        applyStaff(r);
        if (!view.busy) render();
    }

    async function fetchOrg(token) {
        const auth = window.skyfunAuth;
        return auth.rpc('admin_org_get', { p_token: token });
    }

    let loaded = false;
    async function load() {
        const auth = window.skyfunAuth;
        const token = auth?.getToken?.();
        if (loaded || !token || !auth.rpc) return;
        loaded = true;
        if (view.staffState === 'idle') {
            view.staffState = 'loading';
            render();
        }
        const [orgR, staffR, titleR] = await Promise.allSettled([fetchOrg(token), fetchStaff(), fetchTitles()]);
        applyStaff(staffR);
        applyTitles(titleR);
        if (orgR.status === 'fulfilled') {
            const res = orgR.value;
            if (res?.ok && res.data) {
                view.updatedAt = res.updatedAt || null;
                view.canEdit = !!res.canEdit;
                render(res.data);
                return;
            }
        } else {
            loaded = false;
        }
        render();
    }

    /** 切換到行政專區／業務主管專區時重抓最新資料（兩邊共用同一份 view，任一邊存檔後 render() 會同時重畫兩邊；
     *  這裡再防別台電腦或別人剛改過）。正在編輯或儲存中就不打斷。 */
    let reloadInflight = null;
    async function reload() {
        const auth = window.skyfunAuth;
        const token = auth?.getToken?.();
        if (!token || !auth.rpc || view.busy || view.edit) return;
        if (!loaded) return load();
        if (reloadInflight) return reloadInflight;
        reloadInflight = (async () => {
            const [orgR, staffR, titleR] = await Promise.allSettled([fetchOrg(token), fetchStaff(), fetchTitles()]);
            if (view.busy || view.edit) return; /* 讀取期間開始編輯：不打斷 */
            applyStaff(staffR);
            applyTitles(titleR);
            const res = orgR.status === 'fulfilled' ? orgR.value : null;
            if (res?.ok && res.data) {
                view.updatedAt = res.updatedAt || null;
                view.canEdit = !!res.canEdit;
                render(res.data);
            } else render(); /* 組織圖讀不到：保留目前畫面資料 */
        })().finally(() => { reloadInflight = null; });
        return reloadInflight;
    }

    window.AdminOrg = { DEFAULT, html, stats, isOpen, isIntern, sortedPeople, buildSplit, DOC_HREF, render: () => render(), reload };
    /* T-230：人力名冊在行政專區（#admin-org）與業務主管專區（#biz-admin-org）；兩邊都沒顯示時不在首頁載入，
     * 進入時 showPage 本來就會呼叫 AdminOrg.reload()（未載入過就 load）；另以 MutationObserver 監看，顯示時才載入一次。
     * 頁面上沒有這兩個容器（其他頁面）時照舊直接載入。 */
    const shown = (el) => {
        for (let n = el; n; n = n.parentElement) {
            if (n.classList && n.classList.contains('hidden')) return false;
        }
        return true;
    };
    let observer = null;
    const loadWhenShown = () => {
        const roots = ROOT_IDS.map((id) => document.getElementById(id)).filter(Boolean);
        if (!roots.length || roots.some(shown)) return load();
        if (loaded || observer || typeof MutationObserver === 'undefined') return undefined;
        observer = new MutationObserver(() => {
            if (loaded) { observer.disconnect(); observer = null; return; }
            if (roots.some(shown)) { observer.disconnect(); observer = null; load(); }
        });
        roots.forEach((r) => {
            for (let n = r; n && n !== document.documentElement; n = n.parentElement) {
                observer.observe(n, { attributes: true, attributeFilter: ['class'] });
            }
        });
        return undefined;
    };
    const start = () => {
        render(null);
        loadWhenShown();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
    document.addEventListener('skyfun-auth-ready', loadWhenShown);
})();
