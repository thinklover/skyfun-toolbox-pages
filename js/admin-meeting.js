/**
 * 行政專區 › 行政周會：每次週會的簡報＋線上小考（小考沿用 CourseExam，題庫在 admin-meeting-exam-data.js，答案只在 Supabase）
 * 新增一次週會：MEETINGS 最前面加一筆，簡報圖放 assets/meetings/<id>/01.jpg…，題目用 包租代管題庫/meeting-exam-export.mjs 產生
 */
(function () {
    const MEETINGS = [
        {
            /* T-238：115/12/28 行政週會（合併簡報 19 張）：第 1～7 張＝行政管理部公告簡報、第 8～19 張＝地政司解約 SOP（實價登錄解約說明）。
               簡報圖由為倢上傳之 pptx 轉出（assets/meetings/1151228/01.jpg～19.jpg）。
               小考 meetadm1228＝30 題（q01–q30），題庫 js/admin-weekly-quiz-1228-data.js（不含答案）；
               答案待套用 supabase/pending-t238-weekly-quiz-20261228/apply.sql。套用前測試站自動改用「測試站預覽模式」（js/weekly-quiz-preview.js）。 */
            id: '1151228',
            course: 'meetadm1228',
            date: '115/12/28',
            title: '行政周會',
            slideVer: '20261228-t238-v2',
            slides: [
                '115/12/28 行政管理部公告（封面）',
                '公告 1、2｜300億補件信箱改用 Gmail・未投保第一產物與誠實險簽核',
                '公告 3、4、5｜強制排氣熱水器室內外判定・業績統計表歸檔・普專業務職稱',
                '公告 6、7、8｜工具箱租金調整・300億補件通知核對流程・全面使用複審檢核表',
                '領款收據主管照會紀錄｜工具箱操作步驟與財務退件提醒',
                '複審與實價登錄查錯獎懲辦法（含 115/11/27 財務查錯增補）',
                '承租人死亡｜押金返還作業流程、特殊案件補充文件與重要提醒',
                '地政司解約 SOP（封面）',
                '代管解約｜登錄系統、按代管業資訊提供、輸入編號並查詢',
                '星鴻系統｜合約明細或實價登錄查詢可查到資訊登錄編號',
                '代管解約｜按提前終止委管契約並按確定',
                '代管解約｜輸入解約日與解約原因、儲存並按確定',
                '代管解約｜完成後顯示終止契約的時間',
                '包租沒有解約，轉租解約｜按包租業資訊提供、輸入編號、按轉租',
                '包租沒有解約，轉租解約｜按提前終止轉租並按確定',
                '包租沒有解約，轉租解約｜輸入解約日與解約原因並儲存',
                '轉租解約，包租也解約｜轉租約先解約，回首頁重新叫出案件後按提前終止包租契約',
                '轉租解約，包租也解約｜按確定',
                '轉租解約，包租也解約｜輸入包租契約解約日與原因並儲存'
            ]
        },
        {
            /* T-193：115/12/21 行政週會。簡報第 1～3 張＝行政管理部公告 01～06（逐字）；第 4～5 張＝本週會議記錄「一、上週實價登錄錯誤樣態檢討」摘錄。
               小考 meetadm1221＝行政會議 10 題（a01–a10）＋實價登錄錯誤樣態 20 題（r01–r20），題庫 js/admin-weekly-quiz-1221-data.js；
               答案待套用 supabase/pending-t193-weekly-quiz-20261221/apply.sql。套用前測試站自動改用「測試站預覽模式」（js/weekly-quiz-preview.js）。
               簡報圖由 supabase/pending-t193-weekly-quiz-20261221/slides-src/render-slides.mjs 產生。 */
            id: '1151221',
            course: 'meetadm1221',
            date: '115/12/21',
            title: '行政周會',
            slideVer: '20261221-t193',
            slides: [
                '行政管理部公告｜客訴、訪查與契約作業暨派案提醒（1/3）01 客訴登錄與回覆・02 公會實地訪查專區',
                '行政管理部公告｜客訴、訪查與契約作業暨派案提醒（2/3）03 轉租契約「是否列入應收」・04 契約修改權限',
                '行政管理部公告｜客訴、訪查與契約作業暨派案提醒（3/3）05 電服、客服與多元派案對照表・06 AI 秘書會議紀錄',
                '本週會議記錄｜上週實價登錄錯誤樣態檢討（1/2）領據／管理費漏勾・審閱期與簽約日同日',
                '本週會議記錄｜上週實價登錄錯誤樣態檢討（2/2）紙本塗改系統未同步・檢附謄本・業務直接編輯 PDF'
            ]
        },
        {
            /* 處長 12/13 23:48「幫我合併在12/14」：原「115/12/08 行政週會小考」（admquiz1208）併入本次週會。
               小考沿用課程代碼 meetadm1208（supabase/pending-meetadm1208-exam/ 已套用）；
               處長 12/14 00:57／01:02：再加財會錯誤樣態 10 題（m21–m30）＝30 題，答案待套用 supabase/pending-meetadm1208-add-fin10/；出題簡報連結放在週會簡報下方摺疊區 */
            id: '1151214',
            course: 'meetadm1208',
            date: '115/12/14',
            title: '行政周會',
            slideVer: '20261214-a1',
            pptx: './assets/meetings/1151214/115.12.14行政週會.pptx',
            slides: [
                '行政管理部公告｜物件與房客審核注意事項',
                '行政管理部公告｜工具箱附檔上傳提醒（PDF 10MB）',
                '行政管理部公告｜到期點交與提前解約',
                '行政管理部公告｜客訴案件登錄與回報提醒',
                '系統公告｜表單 5 與租金補貼申請書版本（115.12.09）'
            ],
            brief: {
                intro: '出自 11/30、11/23、11/02、10/05、09/14 業務週會簡報｜共 30 題單選題（實價登錄稽核 7 題、領款收據 7 題、管理費應收 6 題、財會錯誤樣態 10 題）。題目全部出自下列簡報頁，全部答對（100 分）才算通過。',
                refBase: './docs/weekly-meeting/?v=20261208-wkm1',
                refs: [
                    { title: '① 複審與實價登錄查錯獎懲辦法（115/11/27 增補）', note: '1130業務週會 第 5 張・查錯獎勵 300 元／案、處長／業務／複審秘書懲處、財務查錯', open: '1130業務週會', p: 5 },
                    { title: '① 複審中後租期／租金異動處理原則', note: '0914業務周會 第 4 張・複審中之後改租期或租金一律停用重建，避免實登錯誤與逾期', open: '0914業務周會', p: 4 },
                    { title: '② 領款收據使用時機（1151016 版）', note: '1130業務週會 第 3 張・代管轉包租、包租轉代管、星華轉星鴻', open: '1130業務週會', p: 3 },
                    { title: '② 領款收據新版調整（115/10/16）', note: '1102業務週會 第 9 張・媒合版／解約版、取消勾選、簽收對象', open: '1102業務週會', p: 9 },
                    { title: '② 星華包租到期 → 星鴻包租續約 應備資料', note: '1123業務週會 第 6 張・到期點交單備註、星華退押收據、星鴻續約收據', open: '1123業務週會', p: 6 },
                    { title: '③ 管理費何時要勾選「列入公司應收」', note: '1130業務週會 第 4 張・一併匯入公司才勾、直接繳管委會不勾', open: '1130業務週會', p: 4 },
                    { title: '③ 解約流程異動（管理費等結清照片）', note: '0914業務周會 第 5 張・送出包租／轉租解約要上傳水、電、瓦斯、管理費結清與匯款憑據', open: '0914業務周會', p: 5 },
                    { title: '③ 包租金流 Q&A：匯錯虛擬帳戶與包租應收帳款', note: '1005業務周會 第 26 張・財務核對後消除應收、跨公司須退款重匯', open: '1005業務周會', p: 26 }
                ]
            },
            examNote: '這份小考的線上計分準備中，若暫時無法開始考試，請稍後再試；可先到「週會簡報」分頁下方的「小考重點・出題簡報」看出題簡報。'
        },
        {
            id: '1151207',
            course: 'meet1151207',
            date: '115/12/07',
            title: '行政周會',
            slideVer: '20261213-sys1',
            pptx: './assets/meetings/1151207/115.12.07 星鴻系統公告｜可編輯簡報.pptx',
            slides: [
                '系統公告｜物件與房客審核提醒',
                '系統公告｜實價登錄稽核改版',
                '系統公告｜解約與到期點交',
                '系統公告｜工具箱新增客訴處理專區',
                '系統公告｜客訴回覆、結案與退件'
            ]
        },
        {
            id: '1151130',
            course: 'meet1151130',
            date: '115/11/30',
            title: '行政周會',
            slideVer: '20261130-a11',
            slides: [
                '封面｜週會佈達事項溝通',
                '業管部宣達｜12月獎金核對時間點',
                '領款收據使用時機｜表單版本 1151016 版',
                '管理費何時要勾選「列入公司應收」',
                '複審與實價登錄查錯獎懲辦法｜115/11/27 增補',
                '新進秘書五週教育訓練｜第二週完成期限（12/03 前）',
                '系統公告｜包租契約也要留存實價登錄紀錄',
                '系統公告｜實價登錄清單：案件備註與快捷操作',
                '系統公告｜在實價登錄視窗填寫資料',
                '系統公告｜物件與房客資料自動化注意事項',
                '系統公告｜租金補貼申請書檢附規定'
            ]
        },
        {
            id: '1151123',
            course: null,
            date: '115/11/23',
            title: '行政周會',
            slides: [
                '封面｜週會佈達事項溝通',
                '業管部宣達｜12月獎金核對時間點',
                '續約管理｜派案追蹤與點數認列',
                '新進秘書五週教育訓練｜第一週完成期限（11/26 前）',
                '業務主管操作說明｜系統欄位更改通報與契約修改權限',
                '星華轉星鴻｜應備資料與注意事項'
            ]
        },
        {
            id: '1151102',
            course: null,
            date: '115/11/02',
            title: '行政周會',
            slides: [
                '封面｜週會佈達事項溝通',
                '業管部宣達｜11月獎金核對時間點',
                '系統公告｜領款收據改版（媒合版／解約版）',
                '09月全台公會案件退件統計｜品質與良率',
                '複審檢核表使用公告｜未達標營業處須使用',
                '複審與實價登錄｜查錯獎懲辦法'
            ]
        },
        {
            id: '1151019',
            course: 'meet1151019',
            date: '115/10/19',
            title: '行政會議紀錄',
            slides: [
                '系統公告｜手機上傳安全檢核表照片：前置作業與方法 A（尚未建立物件）',
                '系統公告｜手機上傳：AI 預審、儲存草稿與電腦版查詢草稿（方法 A 續）',
                '系統公告｜手機上傳方法 B：公司系統已建立物件資料',
                '系統公告｜手機儲存草稿 ≠ 已送出審核，回電腦版完成送審',
                '行政管理部公告｜包租契約解約退押款匯入專屬房東虛擬帳號',
                '系統公告｜插件功能授權方式變更：由管理員勾選開啟'
            ]
        },
        {
            id: 'secproj',
            course: null,
            date: '115/10/12 版',
            title: '秘書及專案任務管理辦法（業務主管權責）',
            slides: [
                '秘書及專案任務管理辦法｜一句話看懂分工',
                '誰管誰？分工一次看懂（秘書歸處長、專案秘書歸區主管）',
                '派件與跨營業處支援：誰決定、怎麼做',
                '專案任務管理與人力增補流程',
                '日常管理：請假加班、教育訓練、代理交接',
                '異常處理、定期追蹤與主管紅線'
            ]
        },
        {
            id: '1151012',
            course: 'meet1151012',
            date: '115/10/12',
            title: '行政周會',
            slides: [
                '系統公告｜未成年房東資料上傳說明',
                '系統公告｜未成年帳戶指定人佐證文件上傳',
                '系統公告｜寄居房客謄本調閱確認',
                '系統公告｜住家用稅率核准公文替代房屋稅單',
                '系統公告｜稅籍證明書使用條件',
                '系統公告｜契約書介面更新預告',
                '系統公告｜契約書審核介面更新',
                '解約費用結算｜轉租契約解約注意事項',
                '解約費用結算｜包租契約解約注意事項',
                '系統預計優化｜包租／轉租契約收件與簽約日登錄',
                '行政管理部公告｜退押款匯入專屬房東虛擬帳號',
                '系統公告｜押金月份選單與金額填寫',
                '更換房東／房客 1/3｜使用範圍與前置作業',
                '更換房東／房客 2/3｜操作入口與案件選單',
                '更換房東／房客 3/3｜原因填寫、文件列印與行政收件',
                '房客紙本財產、所得核對 1/4｜資料準備與各區限額',
                '房客紙本財產、所得核對 2/4｜所得核對',
                '房客紙本財產、所得核對 3/4｜動產核對：利息推算本金',
                '房客紙本財產、所得核對 4/4｜不動產核對與系統輸入'
            ]
        }
    ];

    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const img = (m, i) => `./assets/meetings/${m.id}/${String(i + 1).padStart(2, '0')}.jpg${m.slideVer ? '?v=' + m.slideVer : ''}`;
    const view = { id: MEETINGS[0]?.id, tab: 'slides', slide: 0, q: '' };
    const meeting = () => MEETINGS.find((m) => m.id === view.id) || MEETINGS[0];
    const HIDE_BOARD_NAMES = new Set(['簡為倢']);

    function fmtBoardTime(iso) {
        if (!iso) return '—';
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return iso;
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear() - 1911}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
    function scoreTone(score) {
        if (score >= 100) return 'is-full';
        if (score >= 60) return 'is-good';
        if (score > 0) return 'is-low';
        return 'is-zero';
    }
    function hueOf(name) {
        let h = 0;
        for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) % 360;
        return h;
    }
    function myName() {
        try {
            return window.skyfunAuth?.getSession?.()?.name || window.skyfunAuth?.getUser?.()?.name || '';
        } catch (_) {
            return '';
        }
    }

    /**
     * 成績板「處所」：course_exam_overview 只有姓名；工具箱帳號 team 多為「行政管理部」不能用。
     * 改用行政組織總覽 admin_org_get 的 groups[].people[].office，建 姓名 → 營業處 對照。
     * 只載入一次；失敗不重打（下次登入完成事件才再試一次），沒載到就顯示「—」，不影響成績板。
     */
    const officeMap = { map: null, state: 'idle' }; // idle | loading | ok | fail
    const AMBIGUOUS = Symbol('ambiguous');
    function buildOfficeMap(data) {
        const map = new Map();
        (Array.isArray(data?.groups) ? data.groups : []).forEach((g) => {
            (Array.isArray(g?.people) ? g.people : []).forEach((p) => {
                const name = String(p?.name || '').trim();
                const office = String(p?.office || '').trim();
                if (!name || !office) return;
                const prev = map.get(name);
                if (prev === undefined) map.set(name, office);
                else if (prev !== office) map.set(name, AMBIGUOUS);
            });
        });
        return map;
    }
    function loadOfficeMap(retry) {
        if (officeMap.state === 'loading' || officeMap.state === 'ok') return;
        if (officeMap.state === 'fail' && !retry) return;
        const auth = window.skyfunAuth;
        const token = auth?.getToken?.();
        if (!token || typeof auth?.rpc !== 'function') return; // 尚未登入：等 skyfun-auth-ready 再試
        officeMap.state = 'loading';
        Promise.resolve()
            .then(() => auth.rpc('admin_org_get', { p_token: token }))
            .then((res) => {
                if (!res?.ok || !res.data) throw new Error(res?.error || 'admin_org_get 無資料');
                officeMap.map = buildOfficeMap(res.data);
                officeMap.state = 'ok';
                if (view.tab === 'exam' || view.tab === 'board') refreshBoardOnly();
            })
            .catch(() => {
                officeMap.state = 'fail';
            });
    }
    function officeOf(r) {
        const v = officeMap.map?.get(String(r?.name || '').trim());
        return typeof v === 'string' && v ? v : '';
    }

    function boardHtml(course) {
        if (!course) return '';
        loadOfficeMap();
        const title = window.COURSE_EXAM?.[course]?.title || '本週小考';
        if (!window.CourseExam?.boardOf) {
            return `<div class="amt-board"><h3 class="amt-board-title">公開成績板</h3><p class="gx-muted">成績板元件尚未載入。</p></div>`;
        }
        const board = window.CourseExam.boardOf(course);
        if (!board.loaded) {
            return `<div class="amt-board"><h3 class="amt-board-title">公開成績板 · ${esc(title)}</h3><p class="gx-muted">讀取成績板中…</p></div>`;
        }
        if (board.error) {
            return `<div class="amt-board"><h3 class="amt-board-title">公開成績板 · ${esc(title)}</h3><p class="gx-warn">成績板讀取失敗：${esc(board.error)}</p></div>`;
        }
        const items = (board.items || []).filter((r) => !HIDE_BOARD_NAMES.has(String(r.name || '').trim()));
        const me = myName();
        const passedN = items.filter((x) => x.passed).length;
        const body = items
            .map((r, i) => {
                const score = r.best == null ? null : Number(r.best);
                const state = r.passed
                    ? ['is-done', '✅ 滿分通過']
                    : score != null
                      ? ['is-retake', '待補考']
                      : ['is-none', '尚未交卷'];
                return `<tr class="gx-board-row${me && r.name === me ? ' is-me' : ''}">
          <td class="num">${i + 1}</td>
          <td><span class="gx-who"><span class="gx-avatar" style="--h:${hueOf(r.name)}">${esc(String(r.name).slice(0, 1))}</span><b>${esc(r.name)}</b></span></td>
          <td class="gx-office">${officeOf(r) ? esc(officeOf(r)) : '<span class="gx-dim">—</span>'}</td>
          <td class="gx-score-cell">${score == null ? '<span class="gx-dim">—</span>' : `<b class="gx-score ${scoreTone(score)}">${score}</b><i>分</i>`}</td>
          <td class="num">${r.correct != null ? `${r.correct}／${r.total}` : '—'}</td>
          <td class="num">${r.attempts || 0}</td>
          <td>${fmtBoardTime(r.lastAt)}</td>
          <td><span class="gx-board-state ${state[0]}">${state[1]}</span></td>
        </tr>`;
            })
            .join('');
        return `<div class="amt-board">
      <h3 class="amt-board-title">公開成績板 · ${esc(title)}</h3>
      <div class="gx-board">
      <div class="gx-board-head">
        <div class="gx-stat is-main"><span>已考人數</span><b>${items.length}<i>人</i></b></div>
        <div class="gx-stat is-done"><span>滿分通過</span><b>${passedN}<i>人</i></b></div>
        <div class="gx-stat is-retake"><span>待補考</span><b>${Math.max(0, items.length - passedN)}<i>人</i></b></div>
      </div>
      <div class="gx-board-wrap"><table class="gx-table gx-board-table">
        <thead><tr><th class="num">#</th><th>姓名</th><th class="gx-office">處所</th><th class="gx-score-cell">最高成績</th><th class="num">最高答對</th><th class="num">考試次數</th><th>最近交卷</th><th>狀態</th></tr></thead>
        <tbody>${body || '<tr><td colspan="8" class="gx-muted">還沒有人考試，考完會顯示在這裡給大家看。</td></tr>'}</tbody>
      </table></div>
      <p class="gx-muted">全員登入後都看得到姓名與成績；不顯示作答內容與正解。全部答對（100 分）才算通過，沒全對可重考。</p>
      </div></div>`;
    }

    /** 搜尋：跨所有週會比對日期、標題與每張投影片標題（不分大小寫、空白分隔多關鍵字需全部符合） */
    const norm = (t) => String(t || '').toLowerCase();
    function searchHits(q) {
        const words = norm(q).split(/\s+/).filter(Boolean);
        if (!words.length) return [];
        const out = [];
        MEETINGS.forEach((m) => m.slides.forEach((t, i) => {
            const hay = norm(`${m.date} ${m.id} ${m.title} ${t}`);
            if (words.every((w) => hay.includes(w))) out.push({ m, i, t });
        }));
        return out;
    }
    function hl(t, q) {
        const words = norm(q).split(/\s+/).filter(Boolean);
        let h = esc(t);
        words.forEach((w) => {
            const ew = esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            h = h.replace(new RegExp(`(${ew})(?![^<]*>)`, 'gi'), '<mark>$1</mark>');
        });
        return h;
    }
    function searchBarHtml() {
        return `<form class="amt-search" data-amt-search role="search">
            <input type="search" class="amt-search-input" data-amt-q placeholder="🔍 搜尋週會內容（例：解約、押金、未成年）" value="${esc(view.q)}" aria-label="搜尋行政周會" />
            <button type="submit" class="amt-search-btn">搜尋</button>
            <button type="button" class="amt-search-clear" data-amt="clear"${view.q ? '' : ' hidden'}>清除</button>
        </form>
        <div class="amt-results" data-amt-results>${resultsHtml()}</div>`;
    }
    function resultsHtml() {
        if (!view.q.trim()) return '';
        const hits = searchHits(view.q);
        if (!hits.length) return `<p class="amt-results-empty">找不到「${esc(view.q)}」相關的週會內容。</p>`;
        return `<p class="amt-results-count">找到 <b>${hits.length}</b> 張相關投影片，點一下直接跳到該張：</p>
            <div class="amt-results-list">${hits.map((h) => `<button type="button" class="amt-result" data-amt="hit" data-id="${esc(h.m.id)}" data-i="${h.i}">
                <span class="amt-result-meta">${esc(h.m.date)} · 第 ${h.i + 1} 張</span><span class="amt-result-title">${hl(h.t, view.q)}</span></button>`).join('')}</div>`;
    }
    /** 即時篩選：更新結果清單，並把左側縮圖中不符合的淡化 */
    function applySearch() {
        const root = document.getElementById('admin-meeting-root');
        if (!root) return;
        const box = root.querySelector('[data-amt-results]');
        if (box) box.innerHTML = resultsHtml();
        const clr = root.querySelector('[data-amt="clear"]');
        if (clr) clr.hidden = !view.q;
        const m = meeting();
        const set = new Set(searchHits(view.q).filter((h) => h.m.id === m.id).map((h) => h.i));
        root.querySelectorAll('.amt-thumb').forEach((b, k) => b.classList.toggle('is-dim', !!view.q.trim() && !set.has(k)));
    }

    /** 像 PPT：左邊縮圖、右邊大圖，上一張／下一張、方向鍵翻頁、全螢幕放映 */
    function deckHtml(m) {
        const n = m.slides.length;
        const thumbs = m.slides
            .map((t, i) => `<button type="button" class="amt-thumb${i === view.slide ? ' is-on' : ''}" data-amt="go" data-i="${i}" title="${esc(t)}">
                <i>${i + 1}</i><img src="${img(m, i)}" alt="" loading="lazy" decoding="async" draggable="false" />
            </button>`)
            .join('');
        return `<div class="amt-deck">
            <div class="amt-rail" aria-label="投影片縮圖">${thumbs}</div>
            <div class="amt-stage" data-amt-stage>
                <div class="amt-slide">
                    <img src="${img(m, view.slide)}" alt="${esc(m.slides[view.slide])}" data-amt-img draggable="false" />
                    <button type="button" class="amt-hit amt-hit--prev" data-amt="prev" aria-label="上一張"></button>
                    <button type="button" class="amt-hit amt-hit--next" data-amt="next" aria-label="下一張"></button>
                </div>
                <div class="amt-bar">
                    <button type="button" class="amt-nav" data-amt="prev"${view.slide === 0 ? ' disabled' : ''}>‹ 上一張</button>
                    <span class="amt-count"><b data-amt-no>${view.slide + 1}</b>／${n}<small data-amt-title>${esc(m.slides[view.slide])}</small></span>
                    ${nextBtn(view.slide === n - 1)}
                    <button type="button" class="amt-nav amt-full" data-amt="full" title="全螢幕放映（Esc 離開）">⛶ 全螢幕</button>
                </div>
            </div>
        </div>`;
    }

    function html() {
        const m = meeting();
        if (!m) return '<p class="amt-empty">還沒有週會資料。</p>';
        const picker = MEETINGS.length > 1
            ? `<select class="amt-pick" data-amt="pick">${MEETINGS.map((x) => `<option value="${x.id}"${x.id === m.id ? ' selected' : ''}>${esc(x.date)} ${esc(x.title)}</option>`).join('')}</select>`
            : `<span class="amt-date">${esc(m.date)} ${esc(m.title)}</span>`;
        const n = examCount(m);
        const localExam = !!(m.examLocal || window.COURSE_EXAM?.[m.course]?.examLocal);
        const briefOnly = isBriefOnly(m);
        const tabList = [['slides', briefOnly ? '📑 簡報重點' : `📑 週會簡報（${m.slides.length} 張）`]];
        if (n) {
            tabList.push(['exam', `📝 線上小考（${n} 題）`]);
            if (!localExam) tabList.push(['board', '🏆 公開成績']);
        }
        const tabs = tabList
            .map(([k, t]) => `<button type="button" class="amt-tab amt-tab--${k}${view.tab === k ? ' is-on' : ''}" data-amt="tab" data-tab="${k}">${t}</button>`)
            .join('');
        let body = '';
        if (view.tab === 'board' && n && !localExam) {
            body = boardHtml(m.course);
        } else if (view.tab === 'exam' && n) {
            body = localExam
                ? localExamHtml(m)
                : `${m.examNote ? `<p class="amt-tip amt-exam-note">${esc(m.examNote)}</p>` : ''}<div class="amt-exam" data-cx-root></div>${boardHtml(m.course)}`;
        } else if (briefOnly) {
            body = `${searchBarHtml()}${briefHtml(m, n, localExam)}`;
        } else {
            const pptxLink = m.pptx
                ? `<a class="amt-cta-btn amt-cta-btn--soft" href="${esc(m.pptx)}" download>📥 下載簡報（PPTX）</a>`
                : '';
            body = `${searchBarHtml()}${deckHtml(m)}<div class="amt-cta">
                        <p class="amt-tip">用 ← → 方向鍵或點投影片左右兩側翻頁。簡報僅供線上預覽，無法完全防止截圖。${n ? (localExam ? '看完簡報後請完成線上小考，全部答對才算通過；這次測試站先在本機批改，成績不會出現在公開成績板。' : '看完簡報後請完成線上小考，全部答對才算通過；成績會公開排在「公開成績」。') : '這份簡報沒有線上小考。'}</p>
                        <div class="amt-cta-row">${n ? `<button type="button" class="amt-cta-btn" data-amt="tab" data-tab="exam">📝 開始線上小考（${n} 題）→</button>${localExam ? '' : '<button type="button" class="amt-cta-btn amt-cta-btn--soft" data-amt="tab" data-tab="board">🏆 看公開成績</button>'}` : ''}${pptxLink}</div>
                    </div>${briefFoldHtml(m)}`;
        }
        return `<div class="amt-head">${picker}<div class="amt-tabs">${tabs}</div></div>${body}`;
    }

    /** 沒有簡報圖、只有「簡報重點」（出題簡報連結）的項目，例如從業務周會複製來的小考 */
    function isBriefOnly(m) {
        return !!(m?.brief && !(m.slides || []).length);
    }
    /** 簡報重點內容：出處說明＋出題簡報連結（開業務周會預覽） */
    function briefBoxHtml(b) {
        const base = b.refBase || '';
        const refs = (b.refs || [])
            .map((r) => {
                const href = `${base}${base.includes('?') ? '&' : '?'}open=${encodeURIComponent(r.open || '')}&p=${Number(r.p) || 1}`;
                return `<li><a class="amt-ref" href="${esc(href)}" target="_blank" rel="noopener"><span class="amt-ref-text"><b>${esc(r.title)}</b><small>${esc(r.note || '')}</small></span><span class="amt-ref-go">開啟 ›</span></a></li>`;
            })
            .join('');
        return `<div class="amt-brief">
            ${b.intro ? `<p class="amt-brief-intro">${esc(b.intro)}</p>` : ''}
            ${refs ? `<h3 class="amt-brief-title">考前先看這幾張簡報（點一下開新分頁預覽，不提供下載）</h3><ul class="amt-refs">${refs}</ul>` : ''}
        </div>`;
    }
    /** 有簡報圖、又附出題簡報的週會（例：115/12/14 併入 meetadm1208 小考）：放在簡報區下方的摺疊區 */
    function briefFoldHtml(m) {
        if (!m?.brief || isBriefOnly(m)) return '';
        const k = (m.brief.refs || []).length;
        return `<details class="amt-brief-fold">
            <summary>📑 小考重點・出題簡報${k ? `（${k}）` : ''}</summary>
            ${briefBoxHtml(m.brief)}
        </details>`;
    }
    function briefHtml(m, n, localExam) {
        const b = m.brief || {};
        return `${briefBoxHtml(b)}
        <div class="amt-cta">
            <p class="amt-tip">${n ? (localExam ? '看完簡報重點後請完成線上小考，全部答對才算通過；這次測試站先在本機批改，成績不會出現在公開成績板。' : '看完簡報重點後請完成線上小考，全部答對才算通過；成績會公開排在「公開成績」。') : '這份項目沒有線上小考。'}</p>
            <div class="amt-cta-row">${n ? `<button type="button" class="amt-cta-btn" data-amt="tab" data-tab="exam">📝 開始線上小考（${n} 題）→</button>${localExam ? '' : '<button type="button" class="amt-cta-btn amt-cta-btn--soft" data-amt="tab" data-tab="board">🏆 看公開成績</button>'}` : ''}</div>
        </div>`;
    }

    function lexState() {
        if (!view.lex || view.lex.id !== view.id) view.lex = { id: view.id, pick: {}, done: false, correct: 0, results: {} };
        return view.lex;
    }
    function isLocalExam(m) {
        return !!(m?.examLocal || window.COURSE_EXAM?.[m?.course]?.examLocal);
    }
    function localExamHtml(m) {
        const pack = window.COURSE_EXAM?.[m.course];
        const qs = pack?.questions || [];
        const st = lexState();
        const keys = pack?.localAnswers || {};
        const items = qs.map((q, i) => {
            const opts = (q.options || []).map((o) => {
                const checked = st.pick[q.id] === o.id ? ' checked' : '';
                let mark = '';
                if (st.done) {
                    const ok = keys[q.id] === o.id;
                    const mine = st.pick[q.id] === o.id;
                    if (ok) mark = ' is-ok';
                    else if (mine) mark = ' is-bad';
                }
                return `<label class="amt-lex-opt${mark}"><input type="radio" name="lex-${esc(q.id)}" value="${esc(o.id)}" data-amt-lex-q="${esc(q.id)}"${checked}${st.done ? ' disabled' : ''}/> <span>${esc(o.text)}</span></label>`;
            }).join('');
            const result = st.done
                ? (st.results[q.id] ? '<em class="amt-lex-flag is-ok">答對</em>' : '<em class="amt-lex-flag is-bad">答錯</em>')
                : '';
            return `<fieldset class="amt-lex-q${st.done ? (st.results[q.id] ? ' is-ok' : ' is-bad') : ''}">
                <legend><b>${i + 1}.</b> ${esc(q.text)}${q.at ? `<small>${esc(q.at)}</small>` : ''} ${result}</legend>
                ${opts}
            </fieldset>`;
        }).join('');
        const score = st.done ? Math.round((st.correct / qs.length) * 100) : 0;
        const head = st.done
            ? `<div class="amt-lex-score${st.correct === qs.length ? ' is-pass' : ''}"><p>成績 <b>${score}</b> 分（答對 ${st.correct}／${qs.length} 題）${st.correct === qs.length ? '，已通過。' : '，未全部答對，可再考一次。'}</p></div>`
            : `<p class="amt-tip">共 ${qs.length} 題，全部答對才算通過。測試站先在本機批改，成績不會寫入公開成績板。</p>`;
        const actions = st.done
            ? `<div class="amt-cta-row"><button type="button" class="amt-cta-btn" data-amt="lex-retry">再考一次</button><button type="button" class="amt-cta-btn amt-cta-btn--soft" data-amt="tab" data-tab="slides">回簡報</button></div>`
            : `<div class="amt-cta-row"><button type="submit" class="amt-cta-btn">交卷</button></div>`;
        return `<form class="amt-exam amt-lex" data-amt-lex>
            <h3 class="amt-lex-title">📝 ${esc(pack?.title || '本週小考')}（${qs.length} 題）</h3>
            ${head}${items}${actions}
        </form>`;
    }

        const examCount = (m) => (m?.course ? window.COURSE_EXAM?.[m.course]?.questions?.length || 0 : 0);

    /** 最後一張的「下一張」換成直接去考試（沒有小考的簡報就停用） */
    function nextBtn(last) {
        if (!last) return '<button type="button" class="amt-nav amt-next" data-amt="next">下一張 ›</button>';
        return examCount(meeting())
            ? '<button type="button" class="amt-nav amt-next is-exam" data-amt="tab" data-tab="exam">📝 開始小考 →</button>'
            : '<button type="button" class="amt-nav amt-next" disabled>已是最後一張</button>';
    }

    /** 翻頁只換大圖與縮圖狀態，不重畫整個區塊（避免閃爍、縮圖捲動位置跑掉） */
    function goSlide(i) {
        const m = meeting();
        const root = document.getElementById('admin-meeting-root');
        if (!m?.slides?.length) return;
        const next = Math.max(0, Math.min(m.slides.length - 1, i));
        view.slide = next;
        const deck = root?.querySelector('.amt-deck');
        if (!deck) return;
        const pic = deck.querySelector('[data-amt-img]');
        pic.src = img(m, next);
        pic.alt = m.slides[next];
        deck.querySelector('[data-amt-no]').textContent = next + 1;
        deck.querySelector('[data-amt-title]').textContent = m.slides[next];
        deck.querySelectorAll('[data-amt="prev"]').forEach((b) => { b.disabled = next === 0; });
        deck.querySelectorAll('.amt-hit--next').forEach((b) => { b.disabled = next === m.slides.length - 1; });
        deck.querySelector('.amt-next')?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: nextBtn(next === m.slides.length - 1) }).content);
        deck.querySelectorAll('.amt-thumb').forEach((b, k) => b.classList.toggle('is-on', k === next));
        const on = deck.querySelector('.amt-thumb.is-on');
        const rail = deck.querySelector('.amt-rail');
        if (on && rail) {
            const top = on.offsetTop - rail.offsetTop;
            const left = on.offsetLeft - rail.offsetLeft;
            if (top < rail.scrollTop || top + on.offsetHeight > rail.scrollTop + rail.clientHeight) rail.scrollTop = top - rail.clientHeight / 2 + on.offsetHeight / 2;
            if (left < rail.scrollLeft || left + on.offsetWidth > rail.scrollLeft + rail.clientWidth) rail.scrollLeft = left - rail.clientWidth / 2 + on.offsetWidth / 2;
        }
        if (next + 1 < m.slides.length) new Image().src = img(m, next + 1);
    }

    function toggleFull() {
        const stage = document.querySelector('#admin-meeting-root [data-amt-stage]');
        if (!stage) return;
        if (document.fullscreenElement) document.exitFullscreen?.();
        else stage.requestFullscreen?.().catch(() => {});
    }

    function refreshBoardOnly() {
        const root = document.getElementById('admin-meeting-root');
        const m = meeting();
        if (!root || !m?.course) return;
        const next = boardHtml(m.course);
        const boxes = root.querySelectorAll('.amt-board');
        if (!boxes.length) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = next;
        const fresh = tmp.firstElementChild;
        if (!fresh) return;
        boxes.forEach((box) => box.replaceWith(fresh.cloneNode(true)));
    }

    function render() {
        const root = document.getElementById('admin-meeting-root');
        if (!root) return;
        if (view.tab === 'board' && !examCount(meeting())) view.tab = 'slides';
        root.innerHTML = html();
        if (view.tab === 'slides') applySearch();
        if (view.tab === 'exam') {
            const el = root.querySelector('[data-cx-root]');
            /* T-256b：行政專區瀏覽者（客服 9 人）可看簡報與成績板，不作答（避免寫入行政週會成績） */
            let viewOnly = false;
            try { viewOnly = !!window.skyfunAuth?.isAdminZoneViewOnly?.(); } catch (_) { viewOnly = false; }
            if (viewOnly) { if (el) el.innerHTML = '<p class="amt-empty">行政專區瀏覽權限：可查看簡報與成績，線上小考僅限原本的行政專區人員作答。</p>'; }
            else if (window.CourseExam?.has(meeting().course)) window.CourseExam.mount({ course: meeting().course, self: true, root: el });
            else if (el) el.innerHTML = '<p class="amt-empty">小考題目準備中。</p>';
        }
        if ((view.tab === 'exam' || view.tab === 'board') && meeting().course && window.CourseExam?.loadOverview) {
            window.CourseExam.loadOverview(true);
        }
    }

    function onClick(e) {
        const b = e.target.closest('[data-amt]');
        if (!b) return;
        const act = b.dataset.amt;
        const m = meeting();
        if (act === 'tab') {
            if (view.tab === 'exam' && b.dataset.tab !== 'exam' && window.CourseExam?.inExam() && !confirm('考試還在進行中（作答會保留、計時不會停），確定要先離開考試畫面嗎？')) return;
            view.tab = b.dataset.tab;
            render();
        } else if (act === 'go') goSlide(+b.dataset.i);
        else if (act === 'prev') goSlide(view.slide - 1);
        else if (act === 'next') goSlide(view.slide + 1);
        else if (act === 'full') toggleFull();
        else if (act === 'lex-retry') {
            view.lex = { id: view.id, pick: {}, done: false, correct: 0, results: {} };
            view.tab = 'exam';
            render();
        } else if (act === 'clear') {
            view.q = '';
            const inp = document.querySelector('#admin-meeting-root [data-amt-q]');
            if (inp) { inp.value = ''; inp.focus(); }
            applySearch();
        } else if (act === 'hit') {
            if (b.dataset.id !== view.id) { view.id = b.dataset.id; view.slide = +b.dataset.i; render(); }
            else goSlide(+b.dataset.i);
        } else return;
        if (m && act !== 'tab') e.preventDefault();
    }

    /** 方向鍵翻頁：週會區塊展開、在看簡報、而且不是在輸入框打字時才有效 */
    function onKey(e) {
        const fold = document.getElementById('admin-meeting-zone');
        const page = document.getElementById('page-administration');
        if (view.tab !== 'slides' || !fold?.open || page?.classList.contains('hidden')) return;
        if (e.target.closest?.('input, textarea, select, [contenteditable="true"]') || e.altKey || e.ctrlKey || e.metaKey) return;
        const n = meeting().slides.length;
        if (!n) return; // 沒有簡報圖的項目（簡報重點）不攔方向鍵
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') goSlide(view.slide - 1);
        else if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && document.fullscreenElement)) goSlide(view.slide + 1);
        else if (e.key === 'Home') goSlide(0);
        else if (e.key === 'End') goSlide(n - 1);
        else return;
        e.preventDefault();
    }

    /* ---------- T-229：成績板自動重抓（setTimeout 串接，每次結束後才排下一次） ---------- */
    const POLL_BASE_MS = 60000;
    const POLL_JITTER_MS = 10000;
    const POLL_MAX_MS = 600000;
    const POLL_BACKOFF_MS = [POLL_BASE_MS, 120000, 240000, POLL_MAX_MS]; // 連續失敗 0／1／2／3 次以上
    const poll = { timer: null, busy: false, fails: 0, lastAt: 0 };

    function pollDelay() {
        const base = POLL_BACKOFF_MS[Math.min(poll.fails, POLL_BACKOFF_MS.length - 1)];
        return Math.min(POLL_MAX_MS, base + Math.floor(Math.random() * POLL_JITTER_MS));
    }
    function schedulePoll(ms) {
        if (poll.timer) clearTimeout(poll.timer);
        poll.timer = setTimeout(() => {
            poll.timer = null;
            runPoll();
        }, ms == null ? pollDelay() : ms);
    }
    /** 既有前置條件：週會區塊展開、在小考／公開成績分頁、有課程、不是本機作答、CourseExam 已載入 */
    function pollTarget() {
        const fold = document.getElementById('admin-meeting-zone');
        if (!fold?.open) return null;
        if (view.tab !== 'exam' && view.tab !== 'board') return null;
        const m = meeting();
        if (!m?.course || isLocalExam(m) || !window.CourseExam?.loadOverview) return null;
        return m;
    }
    function runPoll() {
        if (poll.busy) return; // 前一次還沒回來（含 12 秒逾時後底層仍在跑）：結束後會自己排下一次
        if (poll.timer) {
            clearTimeout(poll.timer);
            poll.timer = null;
        }
        if (document.hidden) return; // 背景分頁不送也不排；回到前景由 visibilitychange 接手
        const m = pollTarget();
        if (!m) {
            schedulePoll();
            return;
        }
        const ce = window.CourseExam;
        poll.busy = true;
        poll.lastAt = Date.now();
        /* 其他元件的請求正在跑就直接共用（不 force，避免多補送一次） */
        const busy = typeof ce.overviewBusy === 'function' && ce.overviewBusy();
        Promise.resolve()
            .then(() => ce.loadOverview(!busy))
            .then((r) => (r === undefined ? !ce.boardOf?.(m.course)?.error : !!r))
            .catch(() => false)
            .then((ok) => {
                poll.busy = false;
                poll.lastAt = Date.now();
                poll.fails = ok ? 0 : poll.fails + 1;
                try { refreshBoardOnly(); } catch (_) { /* ignore */ }
                if (!document.hidden) schedulePoll();
            });
    }
    function startBoardPoll() {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden || poll.busy) return;
            const since = Date.now() - poll.lastAt;
            if (since > POLL_BASE_MS) runPoll(); // 距上次送出／完成超過 60 秒才補抓一次
            else if (!poll.timer) schedulePoll(POLL_BASE_MS - since + Math.floor(Math.random() * POLL_JITTER_MS));
        });
        poll.lastAt = Date.now();
        schedulePoll();
    }

    function start() {
        const root = document.getElementById('admin-meeting-root');
        if (!root) return;
        root.addEventListener('contextmenu', (e) => {
            if (e.target.closest('.amt-slide, .amt-rail, .amt-thumb')) e.preventDefault();
        });
        root.addEventListener('dragstart', (e) => {
            if (e.target.closest('img')) e.preventDefault();
        });
        root.addEventListener('click', onClick);
        root.addEventListener('change', (e) => {
            if (e.target.matches('[data-amt="pick"]')) {
                view.id = e.target.value;
                view.slide = 0;
                view.lex = null;
                if (!examCount(meeting())) view.tab = 'slides';
                render();
            } else if (e.target.matches('[data-amt-lex-q]')) {
                const st = lexState();
                if (st.done) return;
                st.pick[e.target.getAttribute('data-amt-lex-q')] = e.target.value;
            }
        });
        root.addEventListener('input', (e) => {
            if (e.target.matches('[data-amt-q]')) { view.q = e.target.value; applySearch(); }
        });
        root.addEventListener('submit', (e) => {
            if (e.target.matches('[data-amt-lex]')) {
                e.preventDefault();
                const pack = window.COURSE_EXAM?.[meeting().course];
                const qs = pack?.questions || [];
                const keys = pack?.localAnswers || {};
                const st = lexState();
                if (qs.some((q) => !st.pick[q.id])) {
                    alert('還有題目尚未作答，請全部勾選後再交卷。');
                    return;
                }
                let correct = 0;
                const results = {};
                qs.forEach((q) => {
                    const ok = st.pick[q.id] === keys[q.id];
                    results[q.id] = ok;
                    if (ok) correct += 1;
                });
                st.done = true;
                st.correct = correct;
                st.results = results;
                render();
                document.querySelector('#admin-meeting-root .amt-lex-score')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                return;
            }
            if (!e.target.matches('[data-amt-search]')) return;
            e.preventDefault();
            view.q = e.target.querySelector('[data-amt-q]').value;
            applySearch();
            const first = root.querySelector('.amt-result');
            if (first) first.click();
        });
        document.addEventListener('keydown', onKey);
        const fold = document.getElementById('admin-meeting-zone');
        fold?.addEventListener('toggle', () => {
            if (fold.open) render();
        });
        if (window.CourseExam?.onChange) {
            window.CourseExam.onChange(() => {
                if (view.tab === 'exam' || view.tab === 'board') refreshBoardOnly();
            });
        }
        /** 公開成績／小考頁：自動刷新成績板（T-229 降載：約 60～70 秒一次、同時最多一個、背景分頁不送、連續失敗拉長間隔） */
        startBoardPoll();
        /** 登入完成後再試載一次組織圖（處所對照），只重整成績板 */
        /* T-230：成績板沒在畫（不在小考／成績分頁）時不在首頁抓；boardHtml 實際渲染時本來就會呼叫 loadOfficeMap。
         * 上次失敗的話改回 idle，讓下次渲染成績板時重試一次（與原本「登入完成事件才再試」效果相同）。 */
        document.addEventListener('skyfun-auth-ready', () => {
            if (view.tab === 'exam' || view.tab === 'board') loadOfficeMap(true);
            else if (officeMap.state === 'fail') officeMap.state = 'idle';
        });
        render();
    }

    window.AdminMeeting = { MEETINGS };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
