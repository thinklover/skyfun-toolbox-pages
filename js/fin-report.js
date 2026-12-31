/**
 * 財務部問題回報（比照人資回報：Supabase＋LINE 通知會計）
 */
(function () {
  'use strict';

  const OFFICES = [
    '北一處', '北二處', '北三處', '北四處', '北五處', '桃一處', '宜一處', '基一處',
    '中一處', '中二處', '中三處', '中四處', '中五處', '中六處',
    '彰一處', '投一處', '嘉一處', '南一處', '南二處', '高一處', '高二處',
    '租賃管理部', '行政管理部', '電服部', '客服部', '商辦部'
  ];

  const ISSUE_PKG = '社宅包租金流相關(進件、解約或資料異動)';
  const ISSUE_PAY = '社宅租金及款項處理';
  const ISSUE_COLLECT = '社宅催收管理相關問題';
  const ISSUE_SUPP = '金流明細表調閱申請';
  const ISSUE_STOP = '止付通知';
  const ISSUE_GEN = '一般宅金流相關(進件、解約)';
  const ISSUE_OFFICE = '商辦部';
  const ISSUE_ENDORSE = '領據照會完成';
  const ISSUE_META = [
    { type: ISSUE_OFFICE, short: '商辦部', ico: '🏢' },
    { type: ISSUE_PKG, short: '社宅包租金流相關', ico: '💰' },
    { type: ISSUE_STOP, short: '止付通知', ico: '🛑' },
    { type: ISSUE_PAY, short: '社宅租金及款項處理', ico: '💳' },
    { type: ISSUE_COLLECT, short: '社宅催收管理相關問題', ico: '📋' },
    { type: ISSUE_SUPP, short: '金流明細表調閱申請', ico: '📎' },
    { type: ISSUE_GEN, short: '一般宅金流相關', ico: '🏠' },
    { type: ISSUE_ENDORSE, short: '領據照會完成', ico: '🧾' }
  ];
  const GEN_CANCEL = '解約申請';
  const GEN_KIND_SIMPLE = '單純代租';
  const GEN_KIND_MANAGE = '代租代管';

  const BIZ_CONTRACT = '新合約/續約簽約';
  const BIZ_ROOM = '會議室租借與影印費';
  const BIZ_POST = '郵資費';
  const BIZ_REFUND = '退押';
  /* 商辦項目 11/30 更名：資料庫 payload.officeItem 仍存舊 value，顯示時轉成填寫頁目前的名稱 */
  const OFFICE_ITEM_DISPLAY = {
    '新合約/續約簽約': '新合約／續約簽約',
    '會議室租借與影印費': '辦公室繳租、會議室租借、商牌、影印/傳真費',
    '郵資費': '郵資費、押金、訂金',
    '退押': '退押'
  };
  function officeItemDisplay(v) {
    const k = String(v == null ? '' : v).trim();
    return Object.prototype.hasOwnProperty.call(OFFICE_ITEM_DISPLAY, k) ? OFFICE_ITEM_DISPLAY[k] : v;
  }
  /* 案件列表的 r.item 若來自商辦項目，回傳顯示名稱；r.item 本身不改（搜尋仍可用舊名） */
  function caseItemDisplay(r) {
    const item = r && r.item;
    if (!item) return item;
    const p = (r && r.payload) || {};
    if (!(p.pkgItem || p.payItem || p.collectItem || p.suppItem || p.genItem) && String(p.officeItem || '').trim() === item) {
      return officeItemDisplay(item);
    }
    return item;
  }
  /* 案件卡標題用的「地址／客戶」：r.address 本身不改（區域篩選、搜尋仍用它）。
   * 商辦部 r.address 來自 address／clientInfo；「僅開立發票」與退押路徑不填 clientInfo（為倢 12/11），
   * 這時退回同一路徑上真正填寫的客戶欄位：
   *   退押：refundClient（退押客戶資訊，必填）→ invoiceClient（舊資料）→ invoiceBuyer（買受人）
   *   其他：invoiceClient（舊資料）→ invoiceBuyer（買受人）；refundClient 只在退押區可填，其他項目不採用以免帶到殘值。
   * officeRoom 是房號不是客戶名，不使用。 */
  function caseClientDisplay(r) {
    const addr = String((r && r.address) || '').trim();
    if (addr || !r) return addr;
    // 行政「我通報的案件」（fin_report_mine，含代理人／組員／管轄地區列）不回傳 payload：
    // 改讀後端算好的 officeClient（pending-office-invoice-client-20261211；後端只對商辦部回傳非空）。
    // 後端尚未套用時沒有此欄 → 照舊回傳空字串。
    if (!(r.payload && typeof r.payload === 'object') && typeof r.officeClient === 'string') {
      return r.officeClient.trim();
    }
    if (String(r.issueType || '') !== ISSUE_OFFICE) return addr;
    const p = (r.payload && typeof r.payload === 'object') ? r.payload : {};
    const keys = String(p.officeItem || '').trim() === BIZ_REFUND
      ? ['refundClient', 'invoiceClient', 'invoiceBuyer']
      : ['invoiceClient', 'invoiceBuyer'];
    for (let i = 0; i < keys.length; i += 1) {
      const v = p[keys[i]];
      if (typeof v !== 'string' && typeof v !== 'number') continue;
      const s = String(v).trim();
      if (s) return s;
    }
    return '';
  }
  const BIZ_ACT_BOTH = '查帳＋開立發票';
  const BIZ_ACT_CHECK = '僅查帳';
  const BIZ_ACT_INV = '僅開立發票';
  const BIZ_REFUND_INV = '退押＋開立日租金發票';
  const BIZ_REFUND_ONLY = '僅退押';
  const BIZ_INCOME_OFFICE = '辦公室繳租';
  const BIZ_INCOME_ROOM = '會議室租借';
  const BIZ_INCOME_BRAND = '商牌';
  const BIZ_INCOME_COPY = '影印/傳真費';
  const BIZ_INV_2 = '二聯式發票';
  const BIZ_INV_3 = '三聯式發票';
  function isBizCopyIncome(v) {
    return v === BIZ_INCOME_COPY || v === '影印費' || v === '傳真費';
  }
  /** 11509、115/09、115-09 → 11509；不合格回空字串 */
  function normalizeRocMonth(v) {
    const s = String(v == null ? '' : v).trim().replace(/\s+/g, '');
    if (!s) return '';
    let m = s.match(/^(\d{2,3})[\/\-年](\d{1,2})月?$/);
    if (!m) m = s.match(/^(\d{3})(\d{2})$/) || s.match(/^(\d{2})(\d{2})$/);
    if (!m) return '';
    const mo = String(m[2]).padStart(2, '0');
    if (Number(mo) < 1 || Number(mo) > 12) return '';
    return m[1] + mo;
  }

  const PAY_REMIT = '租金補匯款/重匯款申請';
  const PAY_CANCEL = '取消包租/退款訂金申請';
  const PAY_CORRECT = '房東/房客匯款錯誤更正申請';
  const PAY_OVERPAY = '溢繳租金/重複付款退款申請';
  /** 不顯示交易日期、需存摺封面／原匯款明細、只能退原匯款帳號 */
  const PAY_PASSBOOK = [PAY_REMIT, PAY_CANCEL];
  /** 溢繳／重複付款：存摺封面＋原匯款明細＋匯款明細／收據 */
  const PAY_OVERPAY_DOCS = [PAY_OVERPAY];
  const PAY_ORIGIN_DOCS = [PAY_REMIT, PAY_CANCEL, PAY_OVERPAY];
  const PAY_TX_DATE = [PAY_CORRECT];
  /**
   * T-155（12/17 處長最終版）：「社宅租金及款項處理」（ISSUE_PAY，補匯／退款／更正）整個大類「可以查也可以手填」。
   * - 一選大類就生效，不等選細項（4 個細項全部適用，含租金補匯款/重匯款申請）。
   * - 「查公司資料」按鈕照常顯示，有進公司系統的案件可自動帶入；代管或尚未成案查不到 → 直接手填，不擋下一步／送出。
   * - 送出時：有查且比對全部相符 → 送真實比對結果；其餘（沒查、查不到、查完又改、有不符）→ 送「略過比對」誠實紀錄
   *   （companyCompare.skipped=true、fields 空物件，見 buildSkippedCompanyCompare／payCompanyComparePayload）。
   * 取代 12/16 的 PAY_NO_COMPANY_LOOKUP（三個退匯細項隱藏查詢按鈕、PAY_REMIT 強制查）。
   */
  const PAY_SKIP_PREFIX = '補匯／退款／更正：';
  const PAY_LOOKUP_HINT = '可點「查公司資料」自動帶入，若為代管或尚未成案查不到，可直接手填。';
  /** 查公司資料「可選」（不強制）的大類：目前只有 ISSUE_PAY */
  function payLookupOptional(issue) {
    return issue === ISSUE_PAY;
  }
  /** 表單目前選的大類是否為「查公司資料可選」 */
  function payLookupOptionalActive() {
    return payLookupOptional(checked('fin-issue'));
  }
  /** 12/21 為倢「一般宅不用比對公司系統」：ISSUE_GEN 一律手填、不查不比對 */
  const GEN_SKIP_REASON = '一般宅免查公司系統，手填';
  function genNoCompareActive() {
    return checked('fin-issue') === ISSUE_GEN;
  }
  /** 檢核表只留「管理費是否入公司應收帳款」的大類（ISSUE_PAY 可查可手填、ISSUE_GEN 免查） */
  function inlineCheckArOnly() {
    return payLookupOptionalActive() || genNoCompareActive();
  }

  const PKG_NEW = '新媒合申請';
  const PKG_RENEW_SUB = '續約轉包租申請';
  const PKG_RENEW_PKG = '包租續約包租申請';
  const PKG_REMATCH = '解約再媒合/到期再媒合申請';
  const PKG_REFUND = '到期或解約退押申請';
  const PKG_CHANGE = '房東或房客資料異動(異動-更換房東客)';
  const REFUND_SUBLEASE_TERM = '轉租契約解約退押申請';
  const REFUND_PKG_TERM = '包租契約解約退押申請';
  /** 12/17 處長「應該要可以一次處理」：包租＋轉租一起退押的兩個退押類型（一次送出，不用分兩次） */
  const REFUND_BOTH_TYPES = ['包租與轉租到期退押申請', '包租+轉租一起解約退押申請'];
  /** 包租＋轉租一次處理時，包租約那邊的三個金額欄（payload key → 欄位 id） */
  const BAO_MONEY_FIELDS = [
    { key: 'baoRent', id: 'fin-bao-rent', err: '請填包租租金' },
    { key: 'baoManagementFee', id: 'fin-bao-mgmt', err: '請填包租管理費（無則填 0）' },
    { key: 'baoDeposit', id: 'fin-bao-deposit', err: '請填包租押金' }
  ];
  const BAO_MONEY_KEYS = BAO_MONEY_FIELDS.map((f) => f.key);
  const LEASE_KIND_BOTH_LABEL = '包租＋轉租（一次處理）';

  /** 各包租金流項目可選的押金類型（空陣列＝不顯示押金類型） */
  const DEPOSIT_BY_PKG = {
    [PKG_NEW]: ['兩押一租', '領款收據'],
    [PKG_RENEW_SUB]: ['兩押一租', '領款收據', '兩押(續約轉包租才可選這個)'],
    [PKG_RENEW_PKG]: [],
    [PKG_REMATCH]: ['兩押一租', '領款收據']
  };

  const PKG_INTAKE = [PKG_NEW, PKG_RENEW_SUB, PKG_RENEW_PKG, PKG_REMATCH];
  /** 需上傳包租／轉租契約書（同一欄） */
  const PKG_CONTRACT = [PKG_NEW, PKG_RENEW_SUB, PKG_RENEW_PKG, PKG_REMATCH];
  /* 緊急聯絡人（12/14）：包租要跑金流的項目；到期或解約退押申請不顯示 */
  const PKG_EMERGENCY = [PKG_NEW, PKG_RENEW_SUB, PKG_RENEW_PKG, PKG_REMATCH, PKG_CHANGE];

  const MAX_FILES = 8;
  const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
  const OK_EXT = IMAGE_EXT.concat(['pdf', 'doc', 'docx', 'xls', 'xlsx']);

  /* 金流明細表調閱申請：財務通過時附「財務提供檔案」（處長 12/10；申請人上傳仍用 OK_EXT／MAX_FILES，不受影響） */
  const FIN_FILE_ISSUE = ISSUE_SUPP;
  const FIN_FILE_MAX = 10;
  const FIN_FILE_EXT = OK_EXT.concat(['csv']);
  const FIN_FILE_MAX_BYTES = 10 * 1024 * 1024;
  const FIN_FILE_MIME = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv'
  };
  const FIN_FILE_MISSING_MSG = '財務上傳檔案功能尚未啟用（後端更新中），請先不要通過，或清空檔案後再通過';
  const FIN_FILE_SET_MISSING_MSG = '財務檔案補傳／刪除功能尚未啟用（後端更新中）';
  const FIN_FILE_CSV_MSG = 'CSV 格式後端尚未啟用，請改傳 xlsx 或 PDF';

  const DEPOSIT_FILE_LABEL = {
    '兩押一租': '兩押一租截圖上傳',
    '領款收據': '領款收據上傳',
    '兩押(續約轉包租才可選這個)': '兩押證明上傳'
  };

  const DOCS_FILE_LABEL = {
    '信任租': '信任租或簽呈上傳',
    '六個月繳租證明': '六個月繳租證明上傳',
    '保證人': '保證人上傳',
    '保證人+簽呈': '保證人＋簽呈上傳',
    '緊急連絡人+簽呈': '緊急連絡人＋簽呈上傳',
    '個案簽呈': '個案簽呈上傳'
  };

  const DOCS_WITH_SIGN = ['保證人+簽呈', '緊急連絡人+簽呈', '個案簽呈'];
  const PKG_SIGN_TO_DISTRICT = [PKG_NEW, PKG_RENEW_SUB];
  const DOCS_PATH_SIGN = '簽呈';
  /** 意見回饋 #7：「保證人」與「六個月繳租證明」擇一 */
  const DOCS_EXCLUSIVE_PAIRS = { '保證人': '六個月繳租證明', '六個月繳租證明': '保證人' };

  function pkgDocsPaths() {
    return Array.from(document.querySelectorAll('#page-finance input[name="fin-pkg-docs-path"]:checked')).map((x) => x.value);
  }

  /** 複選：「簽呈」以所選簽呈類型取代；未選類型就先不列入 */
  function resolvePkgDocsList() {
    return pkgDocsPaths()
      .map((p) => (p === DOCS_PATH_SIGN ? (checked('fin-pkg-docs-sign') || '') : p))
      .filter(Boolean);
  }

  function resolvePkgDocs() {
    return resolvePkgDocsList().join('、');
  }

  function pkgDocsFileLabel(list) {
    const names = (list || []).map((d) => (DOCS_FILE_LABEL[d] || d).replace(/上傳$/, ''));
    return names.length ? names.join('、') + '上傳' : '必檢附資料上傳';
  }

  /** 房東／房客異動：各原因逐項上傳（key 同時當 state.files 鍵） */
  const LL_DOC_SETS = {
    'll-inherit': [
      { key: 'llInh_contract', label: '原契約' },
      { key: 'llInh_supplement', label: '補充協議' },
      { key: 'llInh_death', label: '死亡證明' },
      { key: 'llInh_form1', label: '新房東的表單1' },
      { key: 'llInh_id', label: '新房東身分證' },
      { key: 'llInh_passbook', label: '存摺' }
    ],
    'll-sale': [
      { key: 'llSale_contract', label: '新契約書' },
      { key: 'llSale_form1', label: '新房東表單1' },
      { key: 'llSale_id', label: '新房東身分證' },
      { key: 'llSale_passbook', label: '存摺' }
    ],
    'll-rename': [
      { key: 'llRen_form1', label: '表單1' },
      { key: 'llRen_id', label: '新身分證' },
      { key: 'llRen_passbook', label: '新存摺' },
      { key: 'llRen_transcript', label: '戶籍謄本' },
      { key: 'llRen_roster', label: '戶口名簿' }
    ],
    'pb-apply': [
      { key: 'pbApply_form1', label: '表單1' },
      { key: 'pbApply_id', label: '身分證' },
      { key: 'pbApply_passbook', label: '新存摺' }
    ],
    'pb-frozen': [
      { key: 'pbFrozen_affidavit', label: '更換切結書' },
      { key: 'pbFrozen_familyId', label: '更換家人身分證' },
      { key: 'pbFrozen_familyPassbook', label: '家人存摺' }
    ],
    'tn-inherit': [
      { key: 'tnInh_contract', label: '原契約' },
      { key: 'tnInh_supplement', label: '補充協議' },
      { key: 'tnInh_death', label: '死亡證明' },
      { key: 'tnInh_form5', label: '新房客的表單5' },
      { key: 'tnInh_id', label: '新房客身分證' },
      { key: 'tnInh_passbook', label: '新房客存摺' }
    ],
    'tn-rename': [
      { key: 'tnRen_form5', label: '表單5' },
      { key: 'tnRen_id', label: '新身分證' },
      { key: 'tnRen_passbook', label: '新存摺' }
    ],
    'tn-pb-apply': [
      { key: 'tnPb_form5', label: '表單5' },
      { key: 'tnPb_id', label: '身分證' },
      { key: 'tnPb_passbook', label: '新存摺' }
    ]
  };

  const LL_DOC_KEYS = Object.values(LL_DOC_SETS).flat().map((d) => d.key);

  const MAX_ROOMMATES = 8;
  /* 12/14 16:48 處長：包租要跑金流的案件要可以輸入緊急聯絡人（預設兩組、可增刪；每組姓名／關係／電話）。
     資料存成扁平純量欄位 emergencyCount、emergencyName1、emergencyRelation1、emergencyPhone1…（最多 5 組），
     因為 fin_report_resubmit_edit 只合併純量與字串陣列，object 陣列會被忽略。 */
  const MAX_EMERGENCY = 5;
  const EMERGENCY_DEFAULT_ROWS = 2;
  const EMERGENCY_TEXT_MAX = 40;
  const EMERGENCY_PHONE_MIN = 6;
  const EMERGENCY_PHONE_MAX = 30;
  /* 電話：數字、空白、-、+、( )、#、分機字樣（分機／轉／ext／x），且至少有一個數字 */
  const EMERGENCY_PHONE_RE = /^(?:[0-9 +()#-]|分機|轉|ext\.?|x)+$/i;
  const EMERGENCY_KEY_RE = /^emergency/;
  const RPA_BASE = String(window.SKYFUN_RPA_BASE || 'https://skyfun-arrears-rpa.dahwork123.workers.dev').replace(/\/$/, '');

  const state = {
    files: {
      sign: [], deposit: [], receivable: [], topup: [], contract: [], gap: [], refundGap: [], cancelSheet: [],
      payPassbook: [], payOrigin: [], payReceipt: [], fee: [], collect: [], stop: [], misc: [], office: [], change: [],
      supp: [], genLeaseAuth: [], genLeaseContract: [], genManageAuth: [], genCancel: []
    },
    roommateCount: 1,
    emergencyCount: 2,
    finRegion: 'all',
    finMonth: 'all',
    busy: false,
    llDocsBound: false,
    leaseOptions: [],
    addrOptions: [],
    addrLooking: false,
    companySnapshot: null,
    companyCompare: null,
    cmpAddrNoMatch: null,
    /* T-155：ISSUE_PAY 略過比對原因用（查過又改欄位／查不到） */
    cmpStale: false,
    payLookupMissed: false,
    cmpBusy: false,
    pendingSubmit: null,
    suppOrigin: null,
    suppCandidates: [],
    suppLooking: false,
    mine: [],
    mineAll: false,
    mineLoaded: false,
    mineLoading: false,
    mineLoadError: '',
    detailKey: '',
    detailIssue: '',
    detailArea: '', /* '' | 北區 | 中區 | 南區 | 其他 */
    detailCity: '', /* '' | 台北市… | 其他 */
    detailView: '', /* '' | 'types' | 'cases' | 'drafts' */
    currentDraftId: '',
    drafts: [],
    openDetailId: '',
    search: '',
    errReasonFilter: '', /* 錯誤樣態：點退件原因後篩選 */
    errRankOpen: false, /* 錯誤樣態：排行明細摺疊是否展開 */
    errPool: null, /* 行政錯誤樣態：全部人員案件（list_for_finance）；null＝未載入／無權 */
    dashBound: false,
    cardDashBound: false,
    inlineAck: { lease: false, deposit: false, managementFee: false, mgmtInAr: false },
    arChoice: '',
    receivable: [],
    /* 已退回案件「修改／補件」視窗：獨立暫存，不動 state.files */
    redit: null,
    reditFiles: [],
    reditBusy: false,
    reditOpening: false,
    /* 止付通知「暫停止付」確認視窗（處長 12/11）：{ id, returnFocusId } */
    spause: null,
    /* 2026-12-20 明細內就地「＋ 新增案件類別」：{ sourceId, address, norm, office, landlord, tenant, fullName, step: 'pick'|'form', type, snapshot } */
    addCatContext: null,
    /* 就地新增送出成功後，在原案件明細顯示的提示：{ sourceId, text, kind } */
    addCatFlash: null,
    /* 12/20 am4：行政介面從儀表板看案件清單中（下方新案件填單精靈不出現），見 syncFinModeUi */
    finListMode: false,
    spauseBusy: false,
    /* 財務提供檔案：已選檔案（key＝案件 id 為通過用；'add-'+id 為已通過補傳用）、通過區展開／備註暫存、忙碌中 */
    finFiles: {},
    finApproveOpen: {},
    finApproveNote: {},
    finBusy: {}
  };

  const FIN_PAYLOAD_LABELS = {
    address: '物件地址', landlord: '房東', tenant: '房客', note: '備註',
    escrowStaff: '案件代管人員',
    endorseSupervisor: '照會主管', lessor: '出租人姓名', lessee: '承租人姓名', endorseDate: '照會日期', endorseTime: '照會時間',
    rent: '租金', managementFee: '管理費', deposit: '押金金額', caseType: '案件類型',
    mgmtInCompany: '管理費是否入公司應收帳款',
    systemDataPendingFix: '系統資料待更正',
    pkgItem: '包租金流項目', baoLeaseStart: '包租開始日', baoLeaseEnd: '包租到期日',
    zhuanLeaseStart: '轉租開始日', zhuanLeaseEnd: '轉租到期日',
    leaseStart: '租期起', leaseEnd: '租期迄', leasePick: '公司案件參考',
    leaseContractKind: '帶入合約（包租／轉租）',
    depositType: '押金類型', renewTopup: '是否補足押金', topupAmount: '補足金額',
    receivable: '應收款項', receivableOther: '應收其他說明', receivableOtherAmount: '其他費用金額',
    pkgDocs: '證明文件類型',
    rematchType: '換約類型', oldTenant: '原房客', newTenant: '新房客',
    hasRoommate: '有無同住', roommates: '同住人', roommate: '同住人',
    emergencyContacts: '緊急聯絡人', emergencyCount: '緊急聯絡人組數',
    baoRent: '包租租金', baoManagementFee: '包租管理費', baoDeposit: '包租押金', refundBoth: '包租＋轉租一次處理',
    refundType: '退押類型', hasGap: '是否有空窗', subleaseStart: '轉租起租日',
    refundDate: '解約／到期日', refundMethod: '退押方式', refundSettle: '費用結清人員',
    refundGap: '包租是否有空窗', refundSubleaseStart: '新約起租日',
    changeTarget: '異動對象', landlordReason: '房東異動原因', passbookWhy: '換存摺原因',
    tenantReason: '房客異動原因', tenantPassbookWhy: '房客換存摺原因',
    oldParty: '原對象', newParty: '新對象', changeNote: '異動說明',
    payItem: '租金款項項目', virtualAccount: '虛擬帳號', payerName: '匯款人',
    txDate: '交易日', wrongAccount: '錯誤帳號', correctAccount: '正確帳號',
    amount: '金額', reason: '原因', collectItem: '催收項目', adjustItem: '調整項目',
    feeChange: '費用異動', changedAmount: '異動金額', abnormalNote: '異常說明',
    suppItem: '補件項目', originAddress: '原案地址', originSerial: '原案序號',
    missingItems: '退件原因', expectCancelDate: '預計解約日', cancelTogether: '包轉是否同解',
    stopPayStart: '止付起始日', stopCategory: '止付類別', stopCategoryOther: '其他說明',
    genItem: '一般宅項目', genLeaseStart: '一般宅租期起',
    genLeaseEnd: '一般宅租期迄', genKind: '一般宅類型', genCancelDate: '一般宅解約日',
    genSettle: '結清方式', venue: '館別', officeItem: '商辦項目',
    bizCase: '案件類型', bizPostKind: '查帳類型', clientInfo: '客戶資料',
    cashAmount: '收現金金額', remitCopy: '匯款影印/傳真費', copyMonth: '月份',
    contractPostage: '郵資費', contractBrand: '商牌',
    invoiceType: '發票開立類型', invoiceAmount: '發票金額', refundAmount: '退款金額',
    contractType: '合約性質',
    contractSerial: '合約序號（公司NAS合約資料夾序號）',
    bizAction: '作業需求',
    bizIncome: '收入類型',
    bizRoomAction: '作業需求',
    bizRefundAction: '作業需求',
    signedDone: '合約是否已簽約完成？',
    officeRoom: '辦公室房號',
    remitAmount: '匯款金額',
    remitTotal: '匯款總金額',
    remitDeposit: '匯款押金金額',
    remitRent: '匯款租金金額',
    meetDate: '會議室租借日期',
    meetSlot: '會議室租借時段',
    remitDate: '匯款日期',
    remitTail: '匯款後5碼',
    bizCheckNote: '備註',
    contractStart: '合約開始日期',
    contractEnd: '合約到期日期',
    contractPeriods: '合約期數',
    periodPrice: '合約每期價格（含稅）',
    rentTotal: '合約租金總額（不含押金）',
    invoiceItem: '發票項目',
    invoiceClient: '客戶資訊',
    invoiceBuyer: '買受人',
    invoiceTaxId: '統一編號',
    invoiceProduct: '發票品名',
    bizInvoiceNote: '備註',
    refundClient: '客戶資訊',
    refundBank: '退押帳戶銀行',
    refundBranch: '退押帳戶銀行分行',
    refundName: '退押帳戶戶名',
    refundAccount: '退押帳戶號碼',
    refundFee: '是否扣手續費',
    bizRefundNote: '備註',
    oldAccountName: '原戶名',
    oldBank: '原銀行名稱',
    oldBankCode: '原銀行代碼',
    oldBranch: '原銀行分行名稱',
    oldBranchCode: '原銀行分行代碼',
    oldAccount: '原銀行帳號',
    newAccountName: '新戶名',
    newBank: '新銀行名稱',
    newBankCode: '新銀行代碼',
    newBranch: '新銀行分行名稱',
    newBranchCode: '新銀行分行代碼',
    newAccount: '新銀行帳號',
    passbookNote: '更換存摺備註',
    subChangeStart: '轉租變更起始日',
    pkgChangeStart: '包租變更起始日',
    feeLandlord: '服務費確認-房東方',
    feeTenant: '服務費確認-房客方',
    managePct: '代管費百分比'
  };
  const FIN_PAYLOAD_ORDER = [
    'address', 'escrowStaff', 'endorseSupervisor', 'lessor', 'lessee', 'endorseDate', 'endorseTime', 'landlord', 'tenant', 'rent', 'managementFee', 'deposit',
    'baoRent', 'baoManagementFee', 'baoDeposit', 'caseType',
    'systemDataPendingFix', 'pkgItem', 'payItem', 'collectItem', 'suppItem', 'genItem',
    'officeItem', 'venue', 'depositType', 'pkgDocs', 'receivable', 'receivableOther', 'receivableOtherAmount',
    'baoLeaseStart', 'baoLeaseEnd', 'zhuanLeaseStart', 'zhuanLeaseEnd',
    'leaseContractKind', 'leasePick', 'renewTopup', 'topupAmount', 'rematchType', 'oldTenant', 'newTenant', 'hasRoommate',
    'roommates', 'roommate', 'emergencyContacts', 'refundType', 'refundBoth', 'refundDate', 'refundMethod', 'refundSettle', 'refundGap',
    'refundSubleaseStart', 'hasGap', 'subleaseStart', 'changeTarget', 'landlordReason', 'tenantReason',
    'passbookWhy', 'tenantPassbookWhy', 'oldParty', 'newParty', 'changeNote',
    'oldAccountName', 'oldBank', 'oldBankCode', 'oldBranch', 'oldBranchCode', 'oldAccount',
    'newAccountName', 'newBank', 'newBankCode', 'newBranch', 'newBranchCode', 'newAccount', 'passbookNote',
    'virtualAccount', 'payerName', 'txDate', 'wrongAccount', 'correctAccount', 'amount', 'reason',
    'adjustItem', 'feeChange', 'changedAmount', 'subChangeStart', 'pkgChangeStart', 'abnormalNote',
    'originSerial', 'originAddress', 'missingItems', 'expectCancelDate', 'cancelTogether', 'stopCategory', 'stopCategoryOther', 'stopPayStart',
    'genLeaseStart', 'genLeaseEnd', 'genKind', 'feeLandlord', 'feeTenant', 'managePct', 'genCancelDate', 'genSettle',
    'bizCase', 'contractType', 'contractSerial', 'bizAction', 'bizIncome', 'bizRoomAction', 'bizRefundAction', 'bizPostKind',
    'signedDone', 'clientInfo', 'officeRoom', 'meetDate', 'meetSlot',
    'remitAmount', 'cashAmount', 'remitTotal', 'remitDeposit', 'remitRent', 'remitCopy', 'remitDate', 'copyMonth', 'remitTail', 'bizCheckNote',
    'contractStart', 'contractEnd', 'contractPeriods', 'periodPrice', 'rentTotal', 'contractPostage', 'contractBrand',
    'invoiceItem', 'invoiceType', 'invoiceClient', 'invoiceBuyer', 'invoiceTaxId', 'invoiceAmount', 'invoiceProduct', 'bizInvoiceNote',
    'refundClient', 'refundBank', 'refundBranch', 'refundName', 'refundAccount', 'refundFee', 'refundAmount', 'bizRefundNote', 'note'
  ];

  /* 暫停止付紀錄（處長 12/11）：不進一般欄位列表／修改補件欄位，改由專屬區塊與中文標籤顯示 */
  const STOP_PAUSE_KEYS = ['stopPaused', 'stopPausedAt', 'stopPausedBy', 'stopPauseReason'];
  /* 12/14 由後台寫入 payload 的紀錄（取消／恢復止付、退回待處理）：比照 stopPaused，不進一般欄位列表、修改／補件不可編輯也不送出 */
  const BACKOFFICE_PAYLOAD_KEYS = [
    'stopCancelled', 'stopCancelledAt', 'stopCancelledBy', 'stopCancelReason', 'stopUncancelledAt', 'stopUncancelledBy',
    'statusResetLog', 'emergencyEditLog'
  ];

  /* ===== 緊急聯絡人：扁平欄位 ↔ 陣列（12/14） ===== */
  function emergencyClean(s, max) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 200);
  }

  /** payload → [{name, relation, phone}]（略過三欄皆空的組） */
  function emergencyFromPayload(p) {
    p = (p && typeof p === 'object') ? p : {};
    const cnt = Number(p.emergencyCount);
    const n = Number.isFinite(cnt) && cnt >= 0 ? Math.min(MAX_EMERGENCY, Math.floor(cnt)) : MAX_EMERGENCY;
    const out = [];
    for (let i = 1; i <= n; i += 1) {
      const g = {
        name: emergencyClean(p['emergencyName' + i]),
        relation: emergencyClean(p['emergencyRelation' + i]),
        phone: emergencyClean(p['emergencyPhone' + i])
      };
      if (g.name || g.relation || g.phone) out.push(g);
    }
    return out;
  }

  /** 原 payload 裡已用到的最大組號（修改時要把多出來的組號送空字串覆蓋） */
  function emergencyMaxIndex(p) {
    p = (p && typeof p === 'object') ? p : {};
    let max = 0;
    const cnt = Number(p.emergencyCount);
    if (Number.isFinite(cnt) && cnt > 0) max = Math.floor(cnt);
    Object.keys(p).forEach((k) => {
      const m = /^emergency(?:Name|Relation|Phone)(\d+)$/.exec(k);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return Math.min(max, 50);
  }

  /** 有填的組重新編號 1..n；clearUpTo 以內多出來的組號送 '' */
  function emergencyToPayload(list, clearUpTo) {
    const groups = (Array.isArray(list) ? list : [])
      .map((g) => ({
        name: emergencyClean(g && g.name),
        relation: emergencyClean(g && g.relation),
        phone: emergencyClean(g && g.phone)
      }))
      .filter((g) => g.name || g.relation || g.phone)
      .slice(0, MAX_EMERGENCY);
    const out = { emergencyCount: groups.length };
    groups.forEach((g, i) => {
      out['emergencyName' + (i + 1)] = g.name;
      out['emergencyRelation' + (i + 1)] = g.relation;
      out['emergencyPhone' + (i + 1)] = g.phone;
    });
    for (let i = groups.length + 1; i <= (clearUpTo || 0); i += 1) {
      out['emergencyName' + i] = '';
      out['emergencyRelation' + i] = '';
      out['emergencyPhone' + i] = '';
    }
    return out;
  }

  function emergencyPhoneOk(phone) {
    const s = String(phone || '');
    return s.length >= EMERGENCY_PHONE_MIN && s.length <= EMERGENCY_PHONE_MAX &&
      EMERGENCY_PHONE_RE.test(s) && /[0-9]/.test(s);
  }

  /** 驗證畫面上的每一列（N 為畫面上的第幾組）；全空的列略過 */
  function emergencyValidate(rows) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.filter((g) => g && (emergencyClean(g.name) || emergencyClean(g.relation) || emergencyClean(g.phone))).length > MAX_EMERGENCY) {
      return '緊急聯絡人最多 ' + MAX_EMERGENCY + ' 組';
    }
    for (let i = 0; i < list.length; i += 1) {
      const g = list[i] || {};
      const name = emergencyClean(g.name, 1000);
      const rel = emergencyClean(g.relation, 1000);
      const phone = emergencyClean(g.phone, 1000);
      if (!name && !rel && !phone) continue;
      const n = i + 1;
      if (!name || !rel || !phone) return '請完整填寫緊急聯絡人 ' + n + ' 的姓名、關係、電話';
      if (name.length > EMERGENCY_TEXT_MAX) return '緊急聯絡人 ' + n + ' 的姓名最多 ' + EMERGENCY_TEXT_MAX + ' 字';
      if (rel.length > EMERGENCY_TEXT_MAX) return '緊急聯絡人 ' + n + ' 的關係最多 ' + EMERGENCY_TEXT_MAX + ' 字';
      if (!emergencyPhoneOk(phone)) {
        return '緊急聯絡人 ' + n + ' 的電話格式不正確（' + EMERGENCY_PHONE_MIN + '–' + EMERGENCY_PHONE_MAX + ' 字，只能有數字、空白、-、+、( )、#、分機）';
      }
    }
    return '';
  }

  /** 「1. 姓名（關係）電話；2. …」 */
  function emergencySummary(p) {
    return emergencyFromPayload(p).map((g, i) =>
      (i + 1) + '. ' + (g.name || '—') + (g.relation ? '（' + g.relation + '）' : '') + (g.phone ? (g.relation ? '' : ' ') + g.phone : '')
    ).join('；');
  }
  /* 12/14 止付類別（處長：房東過世止付通知、呆帳止付通知、案件暫停止付通知、其他） */
  /* 12/16 處長新增「包租轉租一起解約」（放在案件暫停止付通知之後、其他之前） */
  const STOP_CAT_BAO_ZHUAN_CANCEL = '包租轉租一起解約';
  const STOP_CATEGORIES = ['房東過世止付通知', '呆帳止付通知', '案件暫停止付通知', STOP_CAT_BAO_ZHUAN_CANCEL, '其他'];
  const STOP_CATEGORY_OTHER_MAX = 100;
  /** 12/16 免上傳止付通知簽呈的止付類別（其他類別一律必須上傳） */
  const STOP_NO_SIGN_CATEGORIES = [STOP_CAT_BAO_ZHUAN_CANCEL];
  function stopSignRequired(category) {
    return STOP_NO_SIGN_CATEGORIES.indexOf(String(category == null ? '' : category).trim()) < 0;
  }
  const STOP_SIGN_HINT_REQ = '必須上傳止付通知簽呈（選「包租轉租一起解約」免上傳）';
  const STOP_SIGN_HINT_FREE = '此類別免上傳簽呈（有簽呈仍可上傳）';

  /* 表單 id/name（fin-xxx-yyy）對到 payload 鍵，僅處理無法由 kebab→camel 直接對上的欄位 */
  const FIN_FORM_KEY_ALIASES = {
    'biz-item': 'officeItem',
    'invoice-tax': 'invoiceTaxId',
    'expect-cancel': 'expectCancelDate',
    'stop-start': 'stopPayStart',
    'biz-refund-client': 'refundClient',
    'biz-refund-bank': 'refundBank',
    'biz-refund-branch': 'refundBranch',
    'biz-refund-name': 'refundName',
    'biz-refund-account': 'refundAccount',
    'biz-refund-amount': 'refundAmount',
    'biz-refund-fee': 'refundFee',
    'invoice-office-room': 'officeRoom',
    'meet-date-inv': 'meetDate',
    'meet-slot-inv': 'meetSlot',
    'old-acc-name': 'oldAccountName',
    'new-acc-name': 'newAccountName'
  };

  function finKebabToCamel(s) {
    return String(s || '').replace(/-([a-z0-9])/g, function (_, c) {
      return c.toUpperCase();
    });
  }

  function finCleanFormLabel(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function finLabelFromFieldEl(el) {
    if (!el) return '';
    var field = el.closest ? el.closest('.hr-field') : null;
    if (field) {
      var groupLab = field.querySelector('.hr-label');
      if (groupLab) {
        var groupText = finCleanFormLabel(groupLab.textContent);
        if (groupText) return groupText;
      }
    }
    if (el.id) {
      var esc = (window.CSS && CSS.escape) ? CSS.escape(el.id) : el.id.replace(/"/g, '\\"');
      var lab = document.querySelector('label[for="' + esc + '"]');
      if (lab) {
        var forText = finCleanFormLabel(lab.textContent);
        if (forText) return forText;
      }
    }
    return '';
  }

  var finFormLabelCache = null;
  function finFormLabelMap() {
    if (finFormLabelCache) return finFormLabelCache;
    var map = Object.create(null);
    var root = document.getElementById('fin-form') || document.getElementById('page-finance') || document;
    var nodes = root.querySelectorAll(
      'input[id^="fin-"], input[name^="fin-"], select[id^="fin-"], select[name^="fin-"], textarea[id^="fin-"], textarea[name^="fin-"]'
    );
    Array.prototype.forEach.call(nodes, function (el) {
      var label = finLabelFromFieldEl(el);
      if (!label) return;
      var slugs = [];
      if (el.id && el.id.indexOf('fin-') === 0) slugs.push(el.id.slice(4));
      var name = el.getAttribute('name');
      if (name && name.indexOf('fin-') === 0) slugs.push(name.slice(4));
      slugs.forEach(function (slug) {
        if (!slug || slug.indexOf('files-') === 0 || slug.indexOf('cmp-') === 0) return;
        var alias = FIN_FORM_KEY_ALIASES[slug];
        var camel = finKebabToCamel(slug);
        if (alias && !map[alias]) map[alias] = label;
        if (camel && !map[camel]) map[camel] = label;
      });
    });
    finFormLabelCache = map;
    return map;
  }

  function payloadFieldLabel(key) {
    if (Object.prototype.hasOwnProperty.call(FIN_PAYLOAD_LABELS, key) && FIN_PAYLOAD_LABELS[key]) {
      return FIN_PAYLOAD_LABELS[key];
    }
    var fromForm = finFormLabelMap()[key];
    if (fromForm) return fromForm;
    return key;
  }

  const FIN_RING_LEN = 2 * Math.PI * 42;
  const FIN_DETAIL_TITLE = {
    all: '全部案件',
    wait: '待處理案件',
    doing: '處理中案件',
    done: '已結案案件',
    back: '已退回案件',
    draft: '暫存案件'
  };

  LL_DOC_KEYS.forEach((k) => { state.files[k] = []; });

  function $(id) { return document.getElementById(id); }

  function token() {
    try { return window.skyfunAuth?.getToken?.() || ''; } catch (_) { return ''; }
  }

  /* ===== T-256（處長 為倢 2026-12-29）：客服部／陳品蓁 財會專區一律唯讀 =====
   * 唯讀使用者改走 js/fin-cs-readonly.js 的獨立畫面（只呼叫 fin_report_cs_readonly）；
   * 本檔所有讀寫入口（RPC、Storage 上傳、修改 Worker、公司系統查詢、送件／補件／止付／刪除／狀態／檔案）都在這裡擋下。 */
  const FIN_CS_READONLY_MSG = '唯讀模式：此帳號在財會專區只能查看負責區域的案件，不能送件、補件、編輯、刪除或上傳附件。';
  function isCsSubmitEnabled() {
    try {
      const a = window.skyfunAuth;
      return !!(a && typeof a.isFinanceCsSubmitEnabled === 'function' && a.isFinanceCsSubmitEnabled());
    } catch (_) { return false; }
  }
  function isCsSubmitMode() {
    if (!isCsSubmitEnabled()) return false;
    try {
      const a = window.skyfunAuth;
      if (a && typeof a.finCsSubmitTab === 'function') return a.finCsSubmitTab() === 'mine';
    } catch (_) { /* ignore */ }
    return true;
  }
  function isCsReadonly() {
    /* T-281：送件功能啟用且切到「新增案件／我的案件」時，走既有填單畫面 */
    if (isCsSubmitMode()) return false;
    try {
      const a = window.skyfunAuth;
      return !!(a && typeof a.isFinanceCsReadonly === 'function' && a.isFinanceCsReadonly());
    } catch (_) { return false; }
  }
  let csMineSeq = 0;
  function csMineUserKey() {
    const u = sessionUser();
    return String((u && (u.id || u.username || u.name)) || '') + '|' + token();
  }
  function csMineLoadStale(seq, key) {
    if (seq !== csMineSeq) return true;
    if (csMineUserKey() !== key) return true;
    if (!token()) return true;
    if (!isCsSubmitMode()) return true;
    return false;
  }
  function peekFinOpenIssue() {
    try { return sessionStorage.getItem('fin-open-issue') || ''; } catch (_) { return ''; }
  }
  function switchCsMineForOpenIssue() {
    if (!isCsSubmitEnabled() || !peekFinOpenIssue()) return;
    try {
      const a = window.skyfunAuth;
      if (a && typeof a.setFinCsSubmitTab === 'function') a.setFinCsSubmitTab('mine');
    } catch (_) { /* ignore */ }
    try { window.FinCsSubmit?.applyTabUi?.(); } catch (err) { console.error('[fin-cs-submit] applyTabUi', err); }
  }
  function assertNotCsReadonly() {
    if (!isCsReadonly()) return;
    const err = new Error(FIN_CS_READONLY_MSG);
    err.code = 'FIN_CS_READONLY';
    throw err;
  }
  /** UI 入口用：唯讀時提示並回傳 true（呼叫端直接 return） */
  function csReadonlyBlocked() {
    if (!isCsReadonly()) return false;
    try { setMsg(FIN_CS_READONLY_MSG, 'err'); } catch (_) { /* ignore */ }
    try { window.FinCsReadonly?.show?.(); } catch (_) { /* ignore */ }
    return true;
  }

  function rpaHeaders() {
    assertNotCsReadonly();
    const h = { 'Content-Type': 'application/json' };
    const t = token();
    if (t) {
      h.Authorization = 'Bearer ' + t;
      h['X-Skyfun-Session'] = t;
    }
    return h;
  }

  function rocToIso(text) {
    const s = String(text || '').trim();
    const west = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    if (west) {
      return west[1] + '-' + west[2].padStart(2, '0') + '-' + west[3].padStart(2, '0');
    }
    const m = s.match(/(\d{2,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (!m) return '';
    let y = Number(m[1]);
    if (y < 1911) y += 1911;
    return y + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
  }

  function dateScore(text) {
    const iso = rocToIso(text);
    const n = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(n) ? n : 0;
  }

  /* ---------- 地址完整比對（處長 12/14「地址要完整比對」） ----------
   * 正式路徑用 FinCompanyCompare.sameAddress（正規化後完全相同）；模組不存在時退回簡單版（仍是完全相等，不用前綴／includes）。
   */
  function finSameAddress(a, b) {
    const cmp = window.FinCompanyCompare;
    if (cmp && typeof cmp.sameAddress === 'function') return cmp.sameAddress(a, b);
    const n = (s) => {
      let t = String(s == null ? '' : s);
      try { t = t.normalize('NFKC'); } catch (_) {}
      return t.replace(/[\s\u200B-\u200D\uFEFF]/g, '').replace(/台/g, '臺');
    };
    const na = n(a);
    const nb = n(b);
    return !!na && !!nb && na === nb;
  }

  function rowAddressKnown(row) {
    return !!row && row.address != null && String(row.address).trim() !== '';
  }

  /** row 沒有地址（無法判定）→ 保留；有地址但與 addr 不同 → 排除 */
  function rowAtAddress(row, addr) {
    if (!rowAddressKnown(row)) return true;
    return finSameAddress(row.address, addr);
  }

  /** 把 { landlords, tenants } 過濾成同址；回傳新物件並附 excludedNeighbours／excludedAddresses */
  function filterSnapshotToAddress(snap, addr) {
    const landlordsIn = Array.isArray(snap?.landlords) ? snap.landlords : [];
    const tenantsIn = Array.isArray(snap?.tenants) ? snap.tenants : [];
    const want = String(addr || '').trim();
    if (!want) return Object.assign({}, snap, { landlords: landlordsIn, tenants: tenantsIn, excludedNeighbours: 0, excludedAddresses: [] });
    const excluded = [];
    const keep = (r) => {
      if (rowAtAddress(r, want)) return true;
      excluded.push(String(r.address || '').trim());
      return false;
    };
    const landlords = landlordsIn.filter(keep);
    const tenants = tenantsIn.filter(keep);
    const uniq = [];
    excluded.forEach((a) => { if (a && !uniq.includes(a)) uniq.push(a); });
    return Object.assign({}, snap, {
      landlords,
      tenants,
      excludedNeighbours: excluded.length,
      excludedAddresses: uniq.slice(0, 5)
    });
  }

  /** 租期選項是否與 addr 同址（tenant／landlord 有地址者都要相同） */
  function leaseOptionAtAddress(opt, addr) {
    if (!opt) return false;
    if (!String(addr || '').trim()) return true;
    return rowAtAddress(opt.tenant, addr) && rowAtAddress(opt.landlord, addr) && rowAtAddress(opt.refTenant, addr);
  }

  /** 「查無完全相同地址」訊息（查公司資料／核對／送出閘門共用） */
  function addressNoMatchReason(addr, n) {
    return '公司系統查無與「' + String(addr || '').trim() + '」完全相同的合約' +
      (n ? '（已排除 ' + n + ' 筆相近地址）' : '') +
      '，無法比對；請確認地址或改人工填寫';
  }

  function markAddressNoMatch(addr, n) {
    state.cmpAddrNoMatch = { address: String(addr || '').trim(), excludedCount: Number(n) || 0, reason: addressNoMatchReason(addr, n) };
    state.companyCompare = null;
    setCmpStatus(state.cmpAddrNoMatch.reason, true);
  }

  function matchLandlord(landlords, tenant) {
    let list = Array.isArray(landlords) ? landlords : [];
    if (!list.length) return null;
    if (rowAddressKnown(tenant)) {
      // 房客有地址：只在同地址的房東中配對；同地址沒有 → null（不可跨地址配對）
      list = list.filter((ll) => rowAtAddress(ll, tenant.address));
      if (!list.length) return null;
    }
    if (list.length === 1) return list[0];
    const t = dateScore(tenant && tenant.leaseStart);
    return list.slice().sort((a, b) =>
      Math.abs(dateScore(a.leaseStart) - t) - Math.abs(dateScore(b.leaseStart) - t)
    )[0];
  }

  function setLookupStatus(msg, isErr, kind) {
    const el = $('fin-addr-lookup-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = '';
    let cls = 'fin-lookup-status';
    if (msg) {
      if (isErr) cls += ' is-err';
      else if (kind === 'ok') cls += ' is-ok';
      else cls += ' is-wait';
    }
    el.className = cls;
  }

  const AUTO_FILL_IDS = [
    'fin-landlord', 'fin-tenant',
    'fin-bao-lease-start', 'fin-bao-lease-end',
    'fin-zhuan-lease-start', 'fin-zhuan-lease-end',
    'fin-cmp-rent', 'fin-cmp-deposit', 'fin-cmp-mgmt', 'fin-cmp-case-type'
  ];

  function countFilledAutoFields() {
    return AUTO_FILL_IDS.filter((id) => String(val(id) || '').trim() !== '').length;
  }

  function setAutofillOkStatus(opts) {
    const n = countFilledAutoFields();
    const bits = ['已自動帶入 ' + n + ' 項，請確認'];
    if (opts && opts.leaseCount > 1) bits.push('找到 ' + opts.leaseCount + ' 筆租期，可再改選');
    const missing = [];
    if (!val('fin-cmp-deposit')) missing.push('押金');
    if (!val('fin-cmp-case-type')) missing.push('案件類型');
    if (missing.length) {
      const why = opts && opts.enrichError ? '（公司系統回覆：' + opts.enrichError + '）' : '';
      bits.push('尚未帶到：' + missing.join('、') + why + '，請人工補齊');
    }
    const selOpt = (state.leaseOptions || []).find((o) => o.id === val('fin-lease-pick')) || null;
    if (selOpt && selOpt.enrichment && selOpt.enrichment.mgmtFeeDefaultedZero && val('fin-cmp-mgmt') === '0') {
      bits.push('公司系統沒有管理費，已帶 0，請確認');
    }
    if (selOpt && selOpt.enrichWarn) bits.push(selOpt.enrichWarn);
    const kindHint = leaseKindHint(state.leaseOptions);
    if (kindHint) bits.push(kindHint);
    setLookupStatus(bits.join('。'), false, 'ok');
  }

  function setOriginLookupStatus(msg, isErr) {
    const el = $('fin-origin-lookup-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = isErr ? '#b91c1c' : '';
  }

  function clearSuppOrigin() {
    state.suppOrigin = null;
    state.suppCandidates = [];
    const reason = $('fin-missing-items');
    const meta = $('fin-reject-meta');
    const pickWrap = $('fin-origin-pick-wrap');
    const pick = $('fin-origin-pick');
    const serial = $('fin-origin-serial');
    if (reason) reason.value = '';
    if (meta) {
      meta.textContent = '';
      meta.hidden = true;
    }
    if (pickWrap) pickWrap.hidden = true;
    if (pick) pick.innerHTML = '<option value="">請選擇退件案件</option>';
    if (serial) serial.value = '';
  }

  function applySuppOriginFill(row) {
    if (!row) return;
    if (row.address) {
      const addr = $('fin-address');
      if (addr) addr.value = row.address;
      const originAddr = $('fin-origin-address');
      if (originAddr && !val('fin-origin-address')) originAddr.value = row.address;
    }
    if (row.landlord) {
      const ll = $('fin-landlord');
      if (ll) ll.value = row.landlord;
    }
    if (row.tenant) {
      const tn = $('fin-tenant');
      if (tn) tn.value = row.tenant;
    }
    const escrow = (row.payload && (row.payload.escrowStaff || row.payload.escrow_staff)) || row.escrowStaff || '';
    if (escrow) restoreEscrowStaffField({ escrowStaff: escrow });
  }

  function showSuppOrigin(row) {
    state.suppOrigin = row || null;
    const reason = $('fin-missing-items');
    const meta = $('fin-reject-meta');
    const serial = $('fin-origin-serial');
    if (!state.suppOrigin) {
      if (reason) reason.value = '';
      if (meta) {
        meta.textContent = '';
        meta.hidden = true;
      }
      if (serial) serial.value = '';
      return;
    }
    if (serial) serial.value = String(state.suppOrigin.id || '');
    if (reason) reason.value = state.suppOrigin.rejectReason || '（無退件原因文字）';
    if (meta) {
      const bits = [];
      bits.push('原單 #' + state.suppOrigin.id);
      if (state.suppOrigin.issueType) bits.push('原類型：' + state.suppOrigin.issueType);
      if (state.suppOrigin.rejectedAt) {
        try {
          bits.push('退件時間：' + new Date(state.suppOrigin.rejectedAt).toLocaleString('zh-TW', { hour12: false }));
        } catch (_) {
          bits.push('退件時間：' + state.suppOrigin.rejectedAt);
        }
      }
      meta.textContent = bits.join('｜');
      meta.hidden = false;
    }
    applySuppOriginFill(state.suppOrigin);
  }

  function renderSuppCandidates(rows) {
    const list = Array.isArray(rows) ? rows : [];
    state.suppCandidates = list;
    const pickWrap = $('fin-origin-pick-wrap');
    const pick = $('fin-origin-pick');
    if (!pickWrap || !pick) return;
    if (!list.length) {
      pickWrap.hidden = true;
      pick.innerHTML = '<option value="">請選擇退件案件</option>';
      return;
    }
    pick.innerHTML = '<option value="">請選擇退件案件（' + list.length + ' 筆）</option>' + list.map((r) => {
      const when = r.rejectedAt
        ? (() => { try { return new Date(r.rejectedAt).toLocaleDateString('zh-TW'); } catch (_) { return ''; } })()
        : '';
      const label = '#' + r.id + '｜' + (r.issueType || '回報') +
        (r.address ? '｜' + r.address : '') +
        (when ? '｜退件 ' + when : '');
      return '<option value="' + esc(String(r.id)) + '">' + esc(label) + '</option>';
    }).join('');
    pickWrap.hidden = list.length <= 1;
    if (list.length === 1) {
      pick.value = String(list[0].id);
      showSuppOrigin(list[0]);
    }
  }

  function selectSuppCandidate(id) {
    const row = state.suppCandidates.find((r) => String(r.id) === String(id));
    if (!row) {
      showSuppOrigin(null);
      setOriginLookupStatus('請選擇退件案件', true);
      return;
    }
    showSuppOrigin(row);
    setOriginLookupStatus('已確認財務退件，可上傳補件附件後送出');
  }

  async function lookupRejectedOrigin() {
    if (state.suppLooking) return;
    if (!token()) {
      setOriginLookupStatus('請先登入工具箱', true);
      return;
    }
    /* T-281：舊補件地址查詢仍不開放給客服；請改由「我的案件」對已退回案件按修改並重送 */
    if (isCsSubmitEnabled()) {
      clearSuppOrigin();
      setOriginLookupStatus('請至「我的案件」開啟已退回案件，使用修改並重送', true);
      return;
    }
    const addr = val('fin-origin-address');
    if (addr.length < 2) {
      clearSuppOrigin();
      setOriginLookupStatus('請輸入物件地址（至少 2 字）', true);
      return;
    }
    state.suppLooking = true;
    clearSuppOrigin();
    setOriginLookupStatus('查詢中…');
    try {
      const data = await rpc('fin_report_lookup_rejected', {
        p_token: token(),
        p_address: addr
      });
      if (!data || data.ok === false) {
        clearSuppOrigin();
        setOriginLookupStatus((data && data.error) || '查詢失敗', true);
        return;
      }
      const rows = Array.isArray(data.rows) ? data.rows : [];
      if (!rows.length) {
        clearSuppOrigin();
        setOriginLookupStatus('找不到此地址的財務退件案件', true);
        return;
      }
      renderSuppCandidates(rows);
      if (rows.length === 1) {
        setOriginLookupStatus('已確認財務退件，可上傳補件附件後送出');
      } else {
        setOriginLookupStatus('找到 ' + rows.length + ' 筆退件，請選擇案件');
      }
    } catch (e) {
      clearSuppOrigin();
      setOriginLookupStatus(e.message || String(e), true);
    } finally {
      state.suppLooking = false;
    }
  }

  const CITY_ORDER = [
    '基隆市', '台北市', '新北市', '宜蘭縣', '桃園市', '新竹市', '新竹縣', '苗栗縣',
    '台中市', '彰化縣', '南投縣', '雲林縣', '嘉義市', '嘉義縣', '台南市', '高雄市',
    '屏東縣', '台東縣', '花蓮縣', '澎湖縣', '金門縣', '連江縣'
  ];

  function cityOfAddress(address) {
    const s = String(address || '').normalize('NFKC').replace(/臺/g, '台').replace(/\s+/g, '');
    const m = s.match(/^(.{2,3}[縣市])/);
    return m ? m[1] : '其他';
  }

  const FIN_AREA_ORDER = ['北區', '中區', '南區'];
  const FIN_AREA_CITY = {
    台北市: '北區', 新北市: '北區', 基隆市: '北區', 宜蘭縣: '北區', 桃園市: '北區',
    新竹市: '北區', 新竹縣: '北區', 苗栗縣: '北區',
    台中市: '中區', 彰化縣: '中區', 南投縣: '中區', 雲林縣: '中區',
    嘉義市: '南區', 嘉義縣: '南區', 台南市: '南區', 高雄市: '南區', 屏東縣: '南區'
  };

  /** 與後端 fin_report_case_area 同語意：有 caseArea 用伺服器值；否則依地址縣市／處所推算 */
  function areaOfOffice(office) {
    const x = String(office || '').normalize('NFKC').replace(/臺/g, '台').replace(/\s+/g, '');
    if (!x) return '';
    if (x.endsWith('館')) {
      if (x.indexOf('台中') === 0) return '中區';
      if (['中華館', '信義館', '新莊館', '大安館'].indexOf(x) >= 0) return '北區';
      return '';
    }
    if (x.endsWith('處') || /處$/.test(x)) {
      if (x.indexOf('南投') === 0) return '中區';
      const h = x.charAt(0);
      if ('北基宜桃竹苗'.indexOf(h) >= 0) return '北區';
      if ('中彰雲'.indexOf(h) >= 0) return '中區';
      if ('嘉南高屏'.indexOf(h) >= 0) return '南區';
    }
    return '';
  }

  function rowCaseArea(r) {
    const server = String((r && r.caseArea) || '').trim();
    if (server) return server;
    const addr = String((r && r.address) || (r && r.payload && (r.payload.address || r.payload.clientInfo)) || '').trim();
    const city = cityOfAddress(addr);
    if (city && FIN_AREA_CITY[city]) return FIN_AREA_CITY[city];
    return areaOfOffice(r && r.office) || '';
  }

  function rowCaseCity(r) {
    const addr = String((r && r.address) || (r && r.payload && r.payload.address) || '').trim();
    const city = cityOfAddress(addr);
    if (city && city !== '其他' && FIN_AREA_CITY[city]) return city;
    return '其他';
  }

  function citiesOfArea(area) {
    if (!area || area === '其他') return [];
    return CITY_ORDER.filter((c) => FIN_AREA_CITY[c] === area);
  }

  function setAddrPickOpen(open) {
    const toggle = $('fin-addr-pick-toggle');
    const panel = $('fin-addr-pick-panel');
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (panel) panel.hidden = !open;
  }

  function setAddrPickLabel(text) {
    const toggle = $('fin-addr-pick-toggle');
    if (toggle) toggle.textContent = text || '請選擇地址';
  }

  function clearAddrPick() {
    state.addrOptions = [];
    state.selectedAddrIdx = -1;
    state.addrKeywordTried = '';
    const wrap = $('fin-addr-pick-wrap');
    const panel = $('fin-addr-pick-panel');
    if (wrap) wrap.hidden = true;
    if (panel) panel.innerHTML = '';
    setAddrPickLabel('請選擇地址');
    setAddrPickOpen(false);
  }

  function clearLeasePick() {
    state.leaseOptions = [];
    const wrap = $('fin-lease-pick-wrap');
    const sel = $('fin-lease-pick');
    if (wrap) wrap.hidden = true;
    if (sel) sel.innerHTML = '<option value="">請先查公司資料（查不到可略過，改人工填）</option>';
    syncLeaseKindUi();
  }

  function renderAddrPick(addresses) {
    state.addrOptions = Array.isArray(addresses) ? addresses : [];
    state.selectedAddrIdx = -1;
    const wrap = $('fin-addr-pick-wrap');
    const panel = $('fin-addr-pick-panel');
    if (wrap) wrap.hidden = true;
    if (panel) panel.innerHTML = '';
    setAddrPickOpen(false);
  }

  function selectAddrOption(idx) {
    const row = state.addrOptions[idx];
    if (!row?.address) return;
    state.selectedAddrIdx = idx;
    const addrEl = $('fin-address');
    if (addrEl) addrEl.value = row.address;
    setAddrPickLabel(row.address);
    setAddrPickOpen(false);
    document.querySelectorAll('#page-finance .fin-addr-pick-item').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.getAttribute('data-fin-addr-idx')) === idx);
    });
    void loadLeasesForAddress(row.address).catch((ex) => {
      clearLeasePick();
      setLookupStatus(ex.message || String(ex), true);
    });
  }

  function isDisabledLease(row) {
    const st = String(row?.applyStatus || row?.status || '').replace(/\s+/g, ' ').trim();
    if (!st) return false;
    if (/已停用|^停用$|系統停用/.test(st)) return true;
    if (Number(row?.applyStatus) === 15) return true;
    return false;
  }

  /** 到期或解約退押申請、解約再媒合／到期再媒合：要找已解約／已到期的舊合約（不是最新有效合約） */
  const OLD_CONTRACT_PKG = [PKG_REFUND, PKG_REMATCH];
  /** 查公司模式：地址旁「這次要查哪種約」優先；未選時才依包租金流項目推斷 */
  function lookupMode() {
    const m = checked('fin-lookup-mode');
    if (m === 'old' || m === 'new') return m;
    if (checked('fin-issue') === ISSUE_PKG && OLD_CONTRACT_PKG.includes(checked('fin-pkg-item'))) return 'old';
    return 'new';
  }
  function isRefundLookup() {
    return lookupMode() === 'old';
  }
  function setLookupMode(want) {
    const wrap = $('fin-lookup-mode-wrap');
    if (!wrap || (want !== 'old' && want !== 'new')) return;
    const el = wrap.querySelector('input[name="fin-lookup-mode"][value="' + want + '"]');
    if (el) el.checked = true;
  }
  function syncLookupModeUi(opts) {
    const wrap = $('fin-lookup-mode-wrap');
    if (!wrap) return;
    const show = checked('fin-issue') === ISSUE_PKG && !hideCompanyAddrFields();
    wrap.hidden = !show;
    if (!show) return;
    const pkg = checked('fin-pkg-item');
    // 選了包租金流項目時，對齊新約／舊約；force 時覆寫（改項目）
    if (pkg && (opts && opts.force || !checked('fin-lookup-mode'))) {
      setLookupMode(OLD_CONTRACT_PKG.includes(pkg) ? 'old' : 'new');
    }
  }

  /**
   * 合約是否已解約／已到期，與「解約日／到期日」。
   * Worker 新版會回 endedKind／terminationDate／endDate；舊版沒有時，用狀態文字與租期迄日自己判斷。
   * terminated＝已解約（日期取解約日）；expired＝已到期（日期取租期迄日）；byDateOnly＝只是租期迄日已過、公司狀態仍是有效。
   */
  function leaseEndInfo(row) {
    if (!row) return { kind: '', date: '', byDateOnly: false };
    const st = String(row.applyStatus || row.status || '') + ' ' + String(row.displayStatus || '');
    const term = String(row.terminationDate || '').trim();
    const leaseEnd = String(row.leaseEnd || '').trim();
    if (row.endedKind === 'terminated' || Number(row.applyStatus) === 13 || /已解約|已終止|解約生效/.test(st) || term) {
      return { kind: 'terminated', date: term || String(row.endDate || '') || leaseEnd, byDateOnly: false };
    }
    if (row.endedKind === 'expired' || /已到期|到期點交|到期解約/.test(st)) {
      return { kind: 'expired', date: String(row.endDate || '') || leaseEnd, byDateOnly: !!row.endedByDateOnly };
    }
    const endIso = rocToIso(leaseEnd);
    const e = Date.parse(endIso);
    if (Number.isFinite(e)) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (e < today.getTime()) return { kind: 'expired', date: leaseEnd, byDateOnly: true };
    }
    return { kind: '', date: '', byDateOnly: false };
  }

  /** 舊約模式：尚未到期但 60 天內到期（12/16 永福街177巷3號三樓明天到期）；新版 Worker 會回 endingSoon，舊版前端自己算 */
  function leaseEndingSoon(row) {
    if (!row || leaseEndInfo(row).kind) return false;
    if (row.endingSoon === true) return true;
    const e = Date.parse(rocToIso(String(row.leaseEnd || '').trim()));
    if (!Number.isFinite(e)) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const end = new Date(e);
    const endLocal = new Date(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()).getTime();
    const days = Math.round((endLocal - today.getTime()) / 86400000);
    return days >= 0 && days <= 60;
  }

  function leaseEndLabel(row) {
    const info = leaseEndInfo(row);
    if (!info.kind) {
      return isRefundLookup() && leaseEndingSoon(row) ? '即將到期 到期日 ' + String(row.leaseEnd || '').trim() : '';
    }
    if (info.kind === 'terminated') return '已解約' + (info.date ? ' 解約日 ' + info.date : '');
    return '已到期' + (info.date ? ' 到期日 ' + info.date : '');
  }

  function optionEndInfo(opt) {
    const tn = leaseEndInfo(opt && opt.tenant);
    if (opt && opt.tenant) return tn;
    return leaseEndInfo(opt && opt.landlord);
  }

  function tenantLeaseOption(tn, i, landlords) {
    const ll = matchLandlord(landlords, tn);
    // 處長 12/14：下拉開頭加上地址，避免選到鄰址
    const label = [
      String(tn.address || '').trim(),
      tn.leaseStart ? ('轉租起租 ' + tn.leaseStart) : '',
      tn.leaseEnd ? ('～' + tn.leaseEnd) : '',
      tn.name ? ('房客 ' + tn.name) : '',
      ll?.name ? ('房東 ' + ll.name) : '',
      tn.matchNo || '',
      leaseEndLabel(tn)
    ].filter(Boolean).join('｜');
    return {
      id: 'tn-' + i,
      label: label || ('轉租案件 ' + (i + 1)),
      landlord: ll || null,
      tenant: tn
    };
  }

  function landlordLeaseOption(ll, i) {
    const label = [
      String(ll.address || '').trim(),
      ll.leaseStart ? ('包租起租 ' + ll.leaseStart) : '',
      ll.leaseEnd ? ('～' + ll.leaseEnd) : '',
      ll.name ? ('房東 ' + ll.name) : '',
      ll.matchNo || '',
      leaseEndLabel(ll)
    ].filter(Boolean).join('｜');
    return {
      id: 'll-' + i,
      label: label || ('包租案件 ' + (i + 1)),
      landlord: ll,
      tenant: null
    };
  }

  /** 選包租約時，轉租租期欄參考用的轉租約：優先起迄都相同，其次起或迄相同，再來起租日最接近 */
  function matchTenantForLandlord(tenants, ll) {
    const list = Array.isArray(tenants) ? tenants : [];
    if (!list.length || !ll) return null;
    const same = (a, b) => !!a && !!b && rocToIso(a) === rocToIso(b);
    const both = list.find((t) => same(t.leaseStart, ll.leaseStart) && same(t.leaseEnd, ll.leaseEnd));
    if (both) return both;
    const one = list.find((t) => same(t.leaseStart, ll.leaseStart) || same(t.leaseEnd, ll.leaseEnd));
    if (one) return one;
    const s = dateScore(ll.leaseStart);
    return list.slice().sort((a, b) =>
      Math.abs(dateScore(a.leaseStart) - s) - Math.abs(dateScore(b.leaseStart) - s)
    )[0];
  }

  function buildLeaseOptions(data) {
    const refundMode = isRefundLookup();
    // 防禦性再過濾一次：資料來自還原暫存時 snapshot 可能含舊鄰址（處長 12/14「地址要完整比對」）
    const wantAddr = String(data?.address || val('fin-address') || '').trim();
    const landlords = (Array.isArray(data?.landlords) ? data.landlords : []).filter((r) => !isDisabledLease(r) && rowAtAddress(r, wantAddr));
    const tenants = (Array.isArray(data?.tenants) ? data.tenants : []).filter((r) => !isDisabledLease(r) && rowAtAddress(r, wantAddr));
    if (refundMode) {
      // 解約／退押（處長 12/09）：包租約、轉租約都列出，由「帶入合約」決定要看哪一種；排序在各自類型內進行
      const zhuan = tenants.map((tn, i) => Object.assign(tenantLeaseOption(tn, i, landlords), { kind: 'zhuan' }));
      const bao = landlords.map((ll, i) => Object.assign(landlordLeaseOption(ll, i), {
        kind: 'bao',
        refTenant: matchTenantForLandlord(tenants, ll)
      }));
      sortOptionsByEndDesc(zhuan);
      sortOptionsByEndDesc(bao);
      return zhuan.concat(bao);
    }
    const options = [];
    if (tenants.length) {
      tenants.forEach((tn, i) => options.push(tenantLeaseOption(tn, i, landlords)));
    } else {
      landlords.forEach((ll, i) => options.push(landlordLeaseOption(ll, i)));
    }
    return options;
  }

  /* ---------- 解約／退押：「帶入合約」包租約／轉租約（處長 12/09 南陽街3號五樓之7） ---------- */
  const LEASE_KIND_LABEL = { bao: '包租', zhuan: '轉租' };
  const LEASE_KIND_BY_LABEL = { '包租': 'bao', '轉租': 'zhuan' };

  /** 這組選項是否分包租／轉租（解約情境才會帶 kind） */
  function leaseKindMode(options) {
    return isRefundLookup() && (options || []).some((o) => o && (o.kind === 'bao' || o.kind === 'zhuan'));
  }

  /** 目前「帶入合約」要顯示的選項；非解約情境回傳全部 */
  function visibleLeaseOptions(options) {
    const list = Array.isArray(options) ? options : [];
    if (!leaseKindMode(list)) return list;
    const kind = state.leaseKind || 'zhuan';
    // 處長 12/09「最新合約排第一」：下拉依起始日由新到舊（只影響解約情境「帶入合約」的下拉顯示順序）
    return sortLeaseOptionsByStartDesc(list.filter((o) => o.kind === kind));
  }

  /** 「帶入合約」下拉排序：起始日由新到舊；起始日空白／無法解析排最後；同起始日維持原順序。回傳新陣列，不改原陣列與 sortOptionsByEndDesc（refund3） */
  function sortLeaseOptionsByStartDesc(options) {
    const startOf = (o) => {
      const iso = leaseStartIso(o);
      return iso && Number.isFinite(Date.parse(iso)) ? iso : '';
    };
    return options
      .map((o, i) => ({ o, i, s: startOf(o) }))
      .sort((a, b) => {
        if (a.s !== b.s) {
          if (!a.s) return 1;
          if (!b.s) return -1;
          return a.s < b.s ? 1 : -1;
        }
        return a.i - b.i;
      })
      .map((x) => x.o);
  }

  /**
   * 預設帶入合約：
   * - 使用者手動選過 → 尊重手動
   * - 退押類型＝包租契約解約退押申請 → 包租；轉租契約解約退押申請 → 轉租
   * - 其餘（兩者一起或未選、解約再媒合）：只有一種合約就選那一種；兩種都有預設轉租
   */
  function defaultLeaseKind(options) {
    const list = Array.isArray(options) ? options : [];
    // 12/17 包租＋轉租一次處理：不看手動選擇；有轉租約就用轉租（會帶出配對的包租約），只有包租約才用包租
    if (isRefundBoth()) return list.some((o) => o.kind === 'zhuan') ? 'zhuan' : (list.some((o) => o.kind === 'bao') ? 'bao' : 'zhuan');
    if (state.leaseKindManual) {
      // 手動選過：以使用者手動選的為準（中途切到「兩者一起」時 state.leaseKind 可能被自動改掉）
      const manualKind = state.leaseKindManualKind || state.leaseKind;
      if (manualKind) return manualKind;
    }
    const refund = checked('fin-pkg-item') === PKG_REFUND ? checked('fin-refund-type') : '';
    if (refund === REFUND_PKG_TERM) return 'bao';
    if (refund === REFUND_SUBLEASE_TERM) return 'zhuan';
    const hasBao = list.some((o) => o.kind === 'bao');
    const hasZhuan = list.some((o) => o.kind === 'zhuan');
    if (hasBao && !hasZhuan) return 'bao';
    return 'zhuan';
  }

  function leaseKindHint(options) {
    const list = Array.isArray(options) ? options : [];
    if (!leaseKindMode(list)) return '';
    const kind = state.leaseKind || 'zhuan';
    if (!list.some((o) => o.kind === kind)) {
      return '此地址查無' + LEASE_KIND_LABEL[kind] + '約，請改選「帶入合約」或人工填寫';
    }
    const hasBao = list.some((o) => o.kind === 'bao');
    const hasZhuan = list.some((o) => o.kind === 'zhuan');
    if (isRefundBoth()) {
      if (hasBao && hasZhuan) return '已同時帶入包租約與轉租約，一次送出即可，不用分兩次送';
      return '此地址只有' + (hasBao ? '包租約' : '轉租約') + '，只會帶入那一種';
    }
    if (hasBao && hasZhuan) {
      const refund = checked('fin-pkg-item') === PKG_REFUND ? checked('fin-refund-type') : '';
      const single = refund === REFUND_PKG_TERM || refund === REFUND_SUBLEASE_TERM;
      const base = kind === 'zhuan'
        ? '此地址同時有包租約與轉租約，可在「帶入合約」改選包租約'
        : (single ? '此地址同時有包租約與轉租約，可在「帶入合約」改選轉租約' : '');
      // 選了單一類型退押：提醒兩邊都要退時改選「兩者一起」的退押類型，一次送出
      if (base && single) return base + '；若兩邊都要退押，請把退押類型改選「' + REFUND_BOTH_TYPES[0] + '」或「' + REFUND_BOTH_TYPES[1] + '」，一次送出';
      return base;
    }
    return '';
  }

  /** 12/17 包租＋轉租一次處理：包租金流項目＝到期或解約退押申請，且退押類型是「兩者一起」那兩個 */
  function isRefundBoth() {
    return checked('fin-issue') === ISSUE_PKG && checked('fin-pkg-item') === PKG_REFUND &&
      REFUND_BOTH_TYPES.includes(checked('fin-refund-type'));
  }

  /** 從選項配對到的包租約（opt.landlord）取包租租金／管理費／押金；沒有包租約回傳 null */
  function baoMoneyFromOption(opt) {
    const ll = opt && opt.landlord;
    if (!ll) return null;
    let mgmt = ll.managementFee;
    // 有包租約資料（查過公司）但沒有管理費：帶 0
    if (mgmt == null || String(mgmt).trim() === '') mgmt = 0;
    return {
      baoRent: moneyText(ll.rent),
      baoManagementFee: moneyText(mgmt),
      baoDeposit: moneyText(ll.deposit ?? ll.depositAmount ?? ll.totalDeposit)
    };
  }

  /**
   * 帶入包租約三個金額欄（只在包租＋轉租一次處理時）。
   * opts.onlyEmpty：只補空白欄（切換退押類型時用，不覆蓋使用者已改過的值）
   */
  function applyBaoMoney(opt, opts) {
    syncBaoMoneyUi();
    if (!isRefundBoth()) return;
    const m = baoMoneyFromOption(opt) || {};
    BAO_MONEY_FIELDS.forEach((f) => {
      const el = $(f.id);
      if (!el) return;
      if (opts && opts.onlyEmpty && String(el.value || '').trim() !== '') return;
      el.value = m[f.key] || '';
    });
  }

  /** 包租約金額區塊：一次處理才顯示；其他情境清空並隱藏（還原暫存中不清，避免順序問題吃掉值） */
  function syncBaoMoneyUi() {
    const wrap = $('fin-bao-money-wrap');
    const on = isRefundBoth();
    if (wrap) wrap.hidden = !on;
    // 一次處理時，原本的租金／管理費／押金是轉租約那邊：欄位名稱加「轉租」避免和包租約金額混淆
    [['fin-cmp-rent', '租金'], ['fin-cmp-mgmt', '管理費'], ['fin-cmp-deposit', '押金']].forEach(([id, name]) => {
      const lab = document.querySelector('label[for="' + id + '"]');
      if (lab) lab.textContent = (on ? '轉租' : '') + name;
    });
    if (on || state.restoring) return;
    BAO_MONEY_FIELDS.forEach((f) => {
      const el = $(f.id);
      if (el) el.value = '';
    });
  }

  /** 送出前逐項確認：包租＋轉租一次處理時加入包租三個金額（沒有系統比對） */
  function baoChecklistKeys(issue) {
    return issue === ISSUE_PKG && isRefundBoth() ? BAO_MONEY_KEYS.slice() : [];
  }

  /** 在「選擇租期」上方插入「帶入合約」單選（不改 index.html） */
  function ensureLeaseKindField() {
    let wrap = $('fin-lease-kind-wrap');
    if (wrap) return wrap;
    const pick = $('fin-lease-pick-wrap');
    if (!pick || !pick.parentNode) return null;
    wrap = document.createElement('div');
    wrap.className = 'hr-field';
    wrap.id = 'fin-lease-kind-wrap';
    wrap.hidden = true;
    wrap.innerHTML =
      '<span class="hr-label">帶入合約</span>' +
      '<div class="hr-radios">' +
      '<label class="hr-radio"><input type="radio" name="fin-lease-contract-kind" value="包租"> 包租約</label>' +
      '<label class="hr-radio"><input type="radio" name="fin-lease-contract-kind" value="轉租"> 轉租約</label>' +
      '</div>';
    pick.parentNode.insertBefore(wrap, pick);
    return wrap;
  }

  function syncLeaseKindUi() {
    syncBaoMoneyUi();
    const wrap = ensureLeaseKindField();
    if (!wrap) return;
    // 包租＋轉租一次處理：兩種合約一起帶入，不再讓使用者二選一
    const on = leaseKindMode(state.leaseOptions) && !hideCompanyAddrFields() && !isRefundBoth();
    wrap.hidden = !on;
    const want = on ? (LEASE_KIND_LABEL[state.leaseKind] || '') : '';
    wrap.querySelectorAll('input[name="fin-lease-contract-kind"]').forEach((el) => {
      el.checked = !!want && el.value === want;
    });
  }

  /** 退押類型（或包租金流項目）改變：沒手動改過「帶入合約」時，依規則同步切換 */
  function autoSwitchLeaseKind() {
    const options = state.leaseOptions || [];
    if (state.restoring || !leaseKindMode(options)) return;
    // 手動選過「帶入合約」：一般情境不自動切；進出「兩者一起」時由 defaultLeaseKind 決定（一次處理忽略手動、離開後回到手動所選）
    const want = defaultLeaseKind(options);
    if (want === state.leaseKind) return;
    void switchLeaseKind(want).catch((ex) => setLookupStatus(ex.message || String(ex), true));
  }

  /** 送出用：解約情境才回傳「包租」／「轉租」；包租＋轉租一次處理回傳固定字樣 */
  function leaseContractKindForPayload() {
    if (isRefundBoth()) return LEASE_KIND_BOTH_LABEL;
    if (!leaseKindMode(state.leaseOptions)) return '';
    return LEASE_KIND_LABEL[state.leaseKind] || '';
  }

  /**
   * 切換帶入合約（或依退押類型自動切換）後，重列「選擇租期」並帶入預設那筆。
   * 已補齊過金額的選項不再打公司系統；沒補過才打一次 enrich。
   */
  async function switchLeaseKind(kind, opts) {
    const options = state.leaseOptions || [];
    if (!leaseKindMode(options) || !LEASE_KIND_LABEL[kind]) return;
    if (opts && opts.manual) {
      state.leaseKindManual = true;
      state.leaseKindManualKind = kind;
    }
    const changed = state.leaseKind !== kind;
    state.leaseKind = kind;
    const vis = visibleLeaseOptions(options);
    const curId = val('fin-lease-pick');
    if (!changed && vis.some((o) => o.id === curId)) {
      renderLeasePick(options, curId);
      return;
    }
    const picked = pickInitialLease(vis, options);
    renderLeasePick(options, picked ? picked.id : '');
    if (!picked) {
      resetCompanyCompare();
      setLookupStatus(leaseKindHint(options), true);
      scheduleFinDraftSave();
      return;
    }
    applyLeaseOption(picked);
    if (!picked.enrichment) {
      setLookupStatus('帶入該租期的押金與案件資料…');
      try {
        await enrichLeaseFromCompany(picked);
      } catch (ex) {
        setLookupStatus(ex.message || String(ex), true);
        if (ex && ex.stopHttp) return;
        picked.enrichError = ex.message || String(ex);
      }
      if (state.leaseKind !== kind) return; // 等待期間又切換了
      applyLeaseOption(picked);
      renderLeasePick(state.leaseOptions, picked.id);
    }
    setAutofillOkStatus({ leaseCount: vis.length, enrichError: picked.enrichError });
    scheduleFinDraftSave();
    await runCompanyCompare();
  }

  /** 退押：已解約／已到期的排前面，解約日（到期日）最近的在最上面；有效合約排後面（保留原順序） */
  function sortOptionsByEndDesc(options) {
    const rank = (o) => {
      const info = optionEndInfo(o);
      if (!info.kind) return -1;
      const t = Date.parse(rocToIso(info.date));
      return Number.isFinite(t) ? t : 0;
    };
    const idx = new Map(options.map((o, i) => [o, i]));
    options.sort((a, b) => (rank(b) - rank(a)) || (idx.get(a) - idx.get(b)));
  }

  function renderLeasePick(options, selectedId) {
    const wrap = $('fin-lease-pick-wrap');
    const sel = $('fin-lease-pick');
    if (!wrap || !sel) return;
    state.leaseOptions = options || [];
    syncLeaseKindUi();
    if (!state.leaseOptions.length || hideCompanyAddrFields()) {
      wrap.hidden = true;
      if (!state.leaseOptions.length) {
        sel.innerHTML = '<option value="">查無租期</option>';
      }
      return;
    }
    // 解約情境：state.leaseOptions 保留包租＋轉租全部（給 id 查找），下拉只列「帶入合約」所選那一種
    const shown = visibleLeaseOptions(state.leaseOptions);
    const keep = selectedId || sel.value || '';
    if (!shown.length) {
      sel.innerHTML = '<option value="">此地址查無' + esc(LEASE_KIND_LABEL[state.leaseKind] || '') + '約</option>';
      wrap.hidden = false;
      return;
    }
    sel.innerHTML = '<option value="">請選擇租期（選後自動帶入）</option>' + shown.map((o) =>
      '<option value="' + esc(o.id) + '">' + esc(o.label) + '</option>'
    ).join('');
    if (keep && shown.some((o) => o.id === keep)) sel.value = keep;
    wrap.hidden = false;
  }

  function leaseStartIso(opt) {
    return rocToIso(opt?.tenant?.leaseStart || opt?.landlord?.leaseStart || '');
  }
  function leaseEndIso(opt) {
    return rocToIso(opt?.tenant?.leaseEnd || opt?.landlord?.leaseEnd || '');
  }
  /**
   * 預設選哪一份合約：
   * - 到期或解約退押、解約再媒合／到期再媒合：從已解約／已到期的合約中，挑解約日（到期日）最近的那一份；找不到才退回有效合約。
   * - 其他包租金流：只看有效合約——排除已解約／已到期；有進行中的租期就選它，否則選起租日最新的一筆。
   */
  function pickDefaultLease(options) {
    const list = Array.isArray(options) ? options : [];
    if (!list.length) return null;
    if (isRefundLookup()) {
      const ended = list.filter((o) => optionEndInfo(o).kind);
      if (ended.length) {
        const key = (o) => {
          const t = Date.parse(rocToIso(optionEndInfo(o).date));
          return Number.isFinite(t) ? t : 0;
        };
        const sorted = ended.slice().sort((a, b) => (key(b) - key(a)) || ((Date.parse(leaseStartIso(b)) || 0) - (Date.parse(leaseStartIso(a)) || 0)));
        return sorted[0];
      }
    }
    const effective = list.filter((o) => {
      const info = optionEndInfo(o);
      return !info.kind || info.byDateOnly;
    });
    const base = effective.length ? effective : list;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const t0 = today.getTime();
    const current = base.filter((o) => {
      const info = optionEndInfo(o);
      if (info.kind && !info.byDateOnly) return false;
      const s = Date.parse(leaseStartIso(o));
      const e = Date.parse(leaseEndIso(o));
      if (Number.isFinite(s) && Number.isFinite(e)) return t0 >= s && t0 <= e;
      if (Number.isFinite(s) && !Number.isFinite(e)) return t0 >= s;
      return false;
    });
    const pool = (current.length ? current : base).slice();
    pool.sort((a, b) => (Date.parse(leaseStartIso(b)) || 0) - (Date.parse(leaseStartIso(a)) || 0));
    return pool[0] || list[0];
  }

  /**
   * 解約情境「帶入合約」已啟用時的預設（處長 12/09：離現在最近的）：
   * - 起始日 ≤ 今天的合約中，選起始日最晚的那份；
   * - 全部起始日都在未來 → 選起始日最早的那份；
   * - 起始日空白／無法解析的排最後；同起始日維持原順序。已解約／已到期與否不影響。
   * todayIso 僅供測試，預設為本機今天（yyyy-mm-dd）。
   */
  function pickNearestStartLease(options, todayIso) {
    const list = Array.isArray(options) ? options : [];
    if (!list.length) return null;
    let today = String(todayIso || '');
    if (!today) {
      const d = new Date();
      today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    const startOf = (o) => {
      const iso = leaseStartIso(o);
      return iso && Number.isFinite(Date.parse(iso)) ? iso : '';
    };
    const past = [];
    const future = [];
    list.forEach((o) => {
      const s = startOf(o);
      if (!s) return;
      (s <= today ? past : future).push({ o, s });
    });
    if (past.length) {
      // 起始日最晚者；同日取原順序較前者
      return past.reduce((best, cur) => (cur.s > best.s ? cur : best)).o;
    }
    if (future.length) {
      return future.reduce((best, cur) => (cur.s < best.s ? cur : best)).o;
    }
    return list[0];
  }

  /** 預設合約：解約情境且「帶入合約」已啟用 → 離現在最近的；其他維持 pickDefaultLease */
  function pickInitialLease(shown, allOptions) {
    return leaseKindMode(allOptions) ? pickNearestStartLease(shown) : pickDefaultLease(shown);
  }

  const CMP = () => window.FinCompanyCompare || null;

  function cmpKeysForIssue(issue) {
    if (issue === ISSUE_PKG) {
      return ['landlord', 'tenant', 'baoLeaseStart', 'baoLeaseEnd', 'zhuanLeaseStart', 'zhuanLeaseEnd', 'rent', 'managementFee', 'deposit', 'caseType', 'mgmtInCompany'];
    }
    return ['landlord', 'tenant'];
  }

  /**
   * 是否「強制」查公司資料並比對（未查／不符會擋送出）。
   * T-155：ISSUE_PAY 查詢可選 → 不強制（回 false）；第二個參數 payItem 保留相容，已不影響結果。
   */
  function needsCompanyCompare(issue) {
    if (!issue || issue === ISSUE_OFFICE) return false;
    /* 12/21 為倢：一般宅不用比對公司系統（送出改帶 buildSkippedCompanyCompare） */
    if (issue === ISSUE_GEN) return false;
    if (payLookupOptional(issue)) return false;
    return true;
  }

  /** 可以（但不一定要）跑公司系統比對：強制比對的大類＋查詢可選的 ISSUE_PAY */
  function canCompanyCompare(issue) {
    return needsCompanyCompare(issue) || payLookupOptional(issue);
  }

  /**
   * 「略過比對」紀錄：誠實標明 skipped，不寫任何「已比對相符」的欄位值（fields 為空物件）。
   * allOk／fullyMatched=true 只是讓現行 fin_report_submit（非商辦部一律要 comparedAt 且 allOk；fields 空不逐欄檢查）放行。
   */
  function buildSkippedCompanyCompare(address, reason) {
    const me = sessionUser();
    return {
      comparedAt: new Date().toISOString(),
      comparedBy: String(me.name || me.username || '').trim(),
      address: String(address || '').trim(),
      skipped: true,
      skippedReason: String(reason || (PAY_SKIP_PREFIX + '未查公司資料，手填')),
      fields: {},
      fullyMatched: true,
      allOk: true,
      systemDataPendingFix: false
    };
  }

  /**
   * T-155：ISSUE_PAY 送出用的 companyCompare。
   * 只有「有查、比對結果仍有效（地址沒變、欄位沒改）且全部相符」才送真實比對結果；其餘一律送略過紀錄，不偽造相符。
   */
  function payCompareVerdict(address) {
    const addr = String(address || '').trim();
    const cc = state.companyCompare;
    if (cc && !cc.skipped) {
      const cmp = CMP();
      const addrSame = !cc.address || finSameAddress(cc.address, addr);
      const fields = gateFields();
      const sum = cmp && Object.keys(fields).length ? cmp.summarize(fields, {}) : null;
      if (addrSame && sum && sum.fullyMatched && cc.allOk !== false) return { real: true };
      return {
        real: false,
        reason: !addrSame
          ? PAY_SKIP_PREFIX + '查詢後地址已變更，改手填'
          : PAY_SKIP_PREFIX + '與公司系統不符，改手填'
      };
    }
    if (state.cmpStale) return { real: false, reason: PAY_SKIP_PREFIX + '查詢後欄位已修改（比對失效），改手填' };
    if (state.cmpAddrNoMatch || state.payLookupMissed) return { real: false, reason: PAY_SKIP_PREFIX + '公司系統查無資料，手填' };
    return { real: false, reason: PAY_SKIP_PREFIX + '未查公司資料，手填' };
  }

  function payCompanyComparePayload(address) {
    const v = payCompareVerdict(address);
    if (v.real) {
      const out = buildCompanyComparePayload({ fullyMatched: true, systemDataPendingFix: false, overrides: {}, acks: Object.assign({}, state.inlineAck) });
      if (out) {
        out.reverifiedAt = new Date().toISOString();
        return out;
      }
    }
    return buildSkippedCompanyCompare(address, v.reason);
  }

  function collectUserCmpFields() {
    return {
      landlord: val('fin-landlord'),
      tenant: val('fin-tenant'),
      baoLeaseStart: val('fin-bao-lease-start'),
      baoLeaseEnd: val('fin-bao-lease-end'),
      zhuanLeaseStart: val('fin-zhuan-lease-start'),
      zhuanLeaseEnd: val('fin-zhuan-lease-end'),
      rent: val('fin-cmp-rent'),
      managementFee: val('fin-cmp-mgmt'),
      deposit: val('fin-cmp-deposit'),
      caseType: val('fin-cmp-case-type'),
      mgmtInCompany: collectMgmtInCompany()
    };
  }

  function setCmpStatus(msg, isErr) {
    const el = $('fin-cmp-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = isErr ? '#b91c1c' : '';
  }

  function resetCompanyCompare(reason) {
    /* T-155：查過又改欄位 → 記下「比對失效」，ISSUE_PAY 送出時據此寫略過原因 */
    if (reason && state.companyCompare) state.cmpStale = true;
    state.companyCompare = null;
    /* ISSUE_PAY 查詢可選／ISSUE_GEN 免查：不顯示「請重新查公司資料」之類的紅字（改了就當手填） */
    if (reason && !payLookupOptionalActive() && !genNoCompareActive()) setCmpStatus(reason, true);
    else setCmpStatus('');
    syncSubmitEnabled();
  }

  function cmpFieldLabel(key) {
    // 包租＋轉租一次處理：租金／管理費／押金是轉租約那邊，逐項確認時標清楚
    if (isRefundBoth() && (key === 'rent' || key === 'managementFee' || key === 'deposit')) return '轉租' + payloadFieldLabel(key);
    return payloadFieldLabel(key);
  }

  function checklistKeysForIssue(issue) {
    const keys = ['address'].concat(cmpKeysForIssue(issue), baoChecklistKeys(issue));
    return keys;
  }

  function collectChecklistValues(issue) {
    const user = collectUserCmpFields();
    const out = { address: val('fin-address') };
    const bao = {};
    BAO_MONEY_FIELDS.forEach((f) => { bao[f.key] = val(f.id); });
    checklistKeysForIssue(issue).forEach((key) => {
      if (key === 'address') return;
      const v = BAO_MONEY_KEYS.includes(key) ? bao[key] : user[key];
      out[key] = v == null ? '' : String(v);
    });
    return out;
  }

  function readModalAcks() {
    const out = {};
    document.querySelectorAll('#fin-check-modal [data-fin-check-ack]').forEach((box) => {
      const key = box.getAttribute('data-fin-check-ack');
      if (key) out[key] = !!box.checked;
    });
    return out;
  }

  function setCheckModalStatus(msg, isErr) {
    const el = $('fin-check-modal-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = isErr ? '#b91c1c' : '';
  }

  function syncCheckConfirmEnabled() {
    const btn = $('fin-check-confirm');
    if (!btn || !state.pendingSubmit) return;
    const keys = checklistKeysForIssue(state.pendingSubmit.issueType);
    const acks = readModalAcks();
    const all = keys.every((k) => acks[k]);
    btn.disabled = !all || !!state.busy;
    if (!all) setCheckModalStatus('請逐項勾選確認無誤後再送出');
    else setCheckModalStatus('已全部確認，可按確認送出');
  }

  function openCheckModal(ctx) {
    state.pendingSubmit = ctx;
    const body = $('fin-check-modal-body');
    const modal = $('fin-check-modal');
    if (!body || !modal) return;
    const values = collectChecklistValues(ctx.issueType);
    /* T-155：ISSUE_PAY 手填（沒查／查不到／查完又改／有不符）→ 不顯示「與系統相符／不符」標記 */
    const payManual = payLookupOptional(ctx.issueType) && !payCompareVerdict(values.address).real;
    const fields = payManual ? {} : ((state.companyCompare && state.companyCompare.fields) || {});
    body.innerHTML = checklistKeysForIssue(ctx.issueType).map((key) => {
      const label = esc(cmpFieldLabel(key));
      const shown = esc(String(values[key] || '（空白）'));
      const f = fields[key];
      let tag = '';
      // 包租三個金額沒有系統比對：不顯示「與系統相符／不符」
      if (key !== 'address' && f && !BAO_MONEY_KEYS.includes(key)) {
        tag = f.ok
          ? '<span class="fin-check-tag is-ok">與系統相符</span>'
          : '<span class="fin-check-tag is-bad">與系統不符</span>';
      }
      return '<label class="fin-check-item">' +
        '<input type="checkbox" data-fin-check-ack="' + esc(key) + '">' +
        '<span class="fin-check-item-copy"><strong>' + label + '</strong>' + tag +
        '<em>' + shown + '</em></span></label>';
    }).join('');
    modal.hidden = false;
    document.body.classList.add('fin-check-open');
    syncCheckConfirmEnabled();
  }

  function closeCheckModal() {
    const modal = $('fin-check-modal');
    if (modal) modal.hidden = true;
    document.body.classList.remove('fin-check-open');
    state.pendingSubmit = null;
    const body = $('fin-check-modal-body');
    if (body) body.innerHTML = '';
    setCheckModalStatus('');
    const confirmBtn = $('fin-check-confirm');
    if (confirmBtn) confirmBtn.disabled = true;
  }

  /**
   * 公司系統沒有押金資料（companyMissing）時，使用者已在檢核表勾選「紙本押租金是否與系統相符」
   * → 押金視為已確認，不擋送出。公司系統有押金但金額不同時仍擋（不放寬）。
   */
  function depositMissingConfirmed(fields) {
    const f = fields && fields.deposit;
    return !!(f && !f.ok && f.companyMissing && state.inlineAck && state.inlineAck.deposit);
  }

  function gateFields() {
    const fields = (state.companyCompare && state.companyCompare.fields) || {};
    if (!depositMissingConfirmed(fields)) return fields;
    return Object.assign({}, fields, {
      deposit: Object.assign({}, fields.deposit, { ok: true, confirmedMissing: true })
    });
  }

  function evaluateCompareGate(requireAcks) {
    if (!state.companyCompare) {
      const nm = state.cmpAddrNoMatch;
      if (nm && finSameAddress(nm.address, val('fin-address'))) return { ok: false, reason: nm.reason, addressNoMatch: true };
      return { ok: false, reason: '請先查公司資料並帶入案件資料' };
    }
    // 防禦：比對結果是用別的地址做的（例如還原舊暫存）→ 不採用
    if (state.companyCompare.address && !finSameAddress(state.companyCompare.address, val('fin-address'))) {
      return { ok: false, reason: '地址已變更，請重新查公司資料' };
    }
    const cmp = CMP();
    if (!cmp) return { ok: false, reason: '比對模組尚未載入' };
    const sum = cmp.summarize(gateFields(), {});
    if (!sum.fullyMatched) {
      const bad = Object.values(gateFields()).find((f) => f && !f.ok);
      const label = bad ? cmpFieldLabel(bad.key) : '欄位';
      if (bad && bad.key === 'deposit' && bad.companyMissing) {
        return { ok: false, reason: '公司系統查無押金，請先在本頁最下方檢核表確認「紙本押租金是否與系統相符」再送出' };
      }
      return {
        ok: false,
        reason: '「' + label + '」與公司系統不符，請修正後再送出'
      };
    }
    if (requireAcks) {
      const missing = inlineCheckMissing();
      if (missing) return { ok: false, reason: missing };
    }
    const acks = requireAcks ? Object.assign({}, state.inlineAck) : {};
    return {
      ok: true,
      fullyMatched: true,
      systemDataPendingFix: false,
      overrides: {},
      acks
    };
  }

  function syncSubmitEnabled() {
    const btn = $('fin-submit');
    if (!btn) return;
    btn.disabled = !!state.busy;
  }

  function moneyText(raw) {
    if (raw == null || raw === '') return '';
    const n = CMP()?.normMoney ? CMP().normMoney(raw) : Number(String(raw).replace(/,/g, ''));
    if (n == null || !Number.isFinite(n)) return String(raw).trim();
    return String(n);
  }

  /* T-204：財會案件類型只留媒合四類 */
  const FIN_CASE_TYPES = ['新媒合', '續約', '轉包', '再媒合'];

  /* 暫存／草稿還原用：舊「解約再媒合／到期再媒合」→「再媒合」；舊「包租／轉租／代管」等不在四類內 → ''（讓使用者重選） */
  function normalizeDraftCaseType(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return '';
    if (/再媒合/.test(s)) return '再媒合';
    return FIN_CASE_TYPES.indexOf(s) >= 0 ? s : '';
  }

  function setCaseTypeFromCompany() {
    const el = $('fin-cmp-case-type');
    if (!el) return;
    // T-204：一律先經 mapCompanyCaseType，只會得到 新媒合／續約／轉包／再媒合／''，不會把包租／轉租／代管加回選項
    const mapped = mapCompanyCaseType.apply(null, Array.from(arguments));
    if (!mapped || FIN_CASE_TYPES.indexOf(mapped) < 0) {
      el.value = '';
      return;
    }
    const opts = Array.from(el.options).map((o) => o.value).filter(Boolean);
    if (!opts.includes(mapped)) {
      const o = document.createElement('option');
      o.value = mapped;
      o.textContent = mapped;
      el.appendChild(o);
    }
    el.value = mapped;
  }

  function mapCompanyCaseType() {
    const parts = Array.from(arguments).map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
    if (!parts.length) return '';
    // T-204（12/22 處長）：案件類型只留媒合四類；包租／轉租／代管是合約型態，不再對應（回 ''）
    const aliases = [
      // 再媒合排最前（在 /新媒合/、/續約/ 之前）；解約再媒合、到期再媒合一律合併為「再媒合」
      ['再媒合', /再媒合/],
      ['轉包', /代管轉包|轉包租|轉包/],
      ['續約', /續約/],
      ['新媒合', /新媒合|新件/]
    ];
    for (const s of parts) {
      const hit = aliases.find((a) => a[1].test(s));
      if (hit) return hit[0];
    }
    return '';
  }

  const REC_NONE = '沒有費用要入應收';
  const REC_FEES = ['管理費', '網路費', '其他'];

  function receivableBoxes() {
    return Array.from(document.querySelectorAll('#page-finance input[name="fin-receivable"]'));
  }

  function receivableHasMgmt() {
    return (state.receivable || []).includes('管理費') || receivableBoxes().some((x) => x.value === '管理費' && x.checked);
  }

  function collectMgmtInCompany() {
    if (state.arChoice === '是' || state.arChoice === '否') return state.arChoice;
    return receivableHasMgmt() ? '是' : '否';
  }

  function parseYesNo(raw) {
    if (raw == null || raw === '') return '';
    if (CMP()?.yesNo) {
      const yn = CMP().yesNo(raw);
      if (yn === '是' || yn === '否') return yn;
    }
    if (raw === true || raw === '是' || raw === 1 || raw === '1') return '是';
    if (raw === false || raw === '否' || raw === 0 || raw === '0') return '否';
    return '';
  }

  function receivableLocked() {
    return !!(state.inlineAck && state.inlineAck.mgmtInAr);
  }

  function normalizeReceivableList(list) {
    const set = new Set(Array.isArray(list) ? list : []);
    if (state.arChoice === '是') {
      set.add('管理費');
      set.delete(REC_NONE);
    } else if (state.arChoice === '否') {
      set.delete('管理費');
    }
    const hasFee = REC_FEES.some((v) => set.has(v));
    if (hasFee) set.delete(REC_NONE);
    else set.add(REC_NONE);
    return REC_FEES.filter((v) => set.has(v)).concat(set.has(REC_NONE) ? [REC_NONE] : []);
  }

  /** 把檢核表／先前勾選寫回入應收欄，並在已確認時鎖定管理費 */
  function applyReceivableUi() {
    const selected = normalizeReceivableList(state.receivable && state.receivable.length ? state.receivable : receivableBoxes().filter((x) => x.checked).map((x) => x.value));
    state.receivable = selected;
    const hasFee = REC_FEES.some((v) => selected.includes(v));
    const locked = receivableLocked();
    receivableBoxes().forEach((box) => {
      const on = selected.includes(box.value);
      if (box.checked !== on) box.checked = on;
      if (box.value === '管理費' && locked) box.disabled = true;
      else if (box.value === REC_NONE && hasFee) box.disabled = true;
      else box.disabled = false;
    });
    const hint = $('fin-receivable-lock-hint');
    if (hint) hint.hidden = !locked;
  }

  /** 沒有費用要入應收 與 管理費／網路費／其他 互斥 */
  function enforceReceivableExclusive(changed) {
    const boxes = receivableBoxes();
    if (!boxes.length) return;
    const none = boxes.find((x) => x.value === REC_NONE);
    const fees = boxes.filter((x) => x.value !== REC_NONE);
    if (changed && changed.value === REC_NONE && changed.checked) {
      fees.forEach((x) => { x.checked = false; });
      return;
    }
    if (changed && changed.value !== REC_NONE && changed.checked) {
      if (none) none.checked = false;
      return;
    }
    const anyFee = fees.some((x) => x.checked);
    if (none && none.checked && anyFee) none.checked = false;
    if (none && !anyFee && !none.checked && changed && changed.value !== REC_NONE && !changed.checked) {
      none.checked = true;
    }
  }

  function setReceivableMgmt(raw) {
    const yn = parseYesNo(raw);
    if (!yn) return;
    state.arChoice = yn;
    const cur = new Set(state.receivable || []);
    if (yn === '是') {
      cur.add('管理費');
      cur.delete(REC_NONE);
    } else {
      cur.delete('管理費');
      if (!REC_FEES.some((v) => cur.has(v))) cur.add(REC_NONE);
    }
    state.receivable = [...cur];
    applyReceivableUi();
    syncPanels();
  }

  function setMgmtInCompany(raw) {
    setReceivableMgmt(raw);
  }

  function receivableInconsistency(payload) {
    const rec = Array.isArray(payload && payload.receivable)
      ? payload.receivable.slice()
      : receivableBoxes().filter((x) => x.checked).map((x) => x.value);
    const fees = rec.filter((v) => v !== REC_NONE);
    const hasNone = rec.includes(REC_NONE);
    const ar = (payload && payload.mgmtInCompany) || state.arChoice || '';
    if (hasNone && fees.length) return '「沒有費用要入應收」不能與其他入應收費用同時勾選';
    if (ar === '是' && !rec.includes('管理費')) return '檢核表已選管理費要入應收，但入應收費用未勾選管理費。請回到檢核表確認，或重新整理後再送出';
    if (ar === '否' && rec.includes('管理費')) return '檢核表已選管理費不入應收，但入應收費用仍勾選管理費。請回到檢核表更改';
    return '';
  }

  function resetInlineAcks() {
    state.inlineAck = { lease: false, deposit: false, managementFee: false, mgmtInAr: false };
    renderInlineCheck();
  }

  function companyHintParts() {
    const cmp = state.companyCompare;
    const cv = (cmp && cmp.companyValues) || {};
    const opt = (state.leaseOptions || []).find((o) => o.id === val('fin-lease-pick')) || null;
    const en = (opt && opt.enrichment) || {};
    const tn = opt && opt.tenant;
    const ll = opt && opt.landlord;
    function money(v) {
      if (v == null || v === '') return '';
      const n = Number(String(v).replace(/,/g, ''));
      return Number.isFinite(n) ? String(n) : String(v).trim();
    }
    const start = tn?.leaseStart || ll?.leaseStart || cv.zhuanLeaseStart || cv.baoLeaseStart || '';
    const end = tn?.leaseEnd || ll?.leaseEnd || cv.zhuanLeaseEnd || cv.baoLeaseEnd || '';
    const dates = (start && end) ? (start + '～' + end) : (start || end || '');
    const dep = money(en.deposit != null && en.deposit !== '' ? en.deposit : (cv.deposit != null ? cv.deposit : (tn?.totalDeposit ?? tn?.deposit ?? ll?.totalDeposit ?? ll?.deposit)));
    const mgmt = money(en.managementFee != null && en.managementFee !== '' ? en.managementFee : (cv.managementFee != null ? cv.managementFee : (tn?.managementFee ?? ll?.managementFee)));
    const arRaw = en.mgmtInCompany != null ? en.mgmtInCompany : (cv.mgmtInCompany != null ? cv.mgmtInCompany : (tn?.mgmtInCompany ?? ll?.mgmtInCompany));
    const ar = parseYesNo(arRaw);
    return {
      lease: dates ? ('系統：' + dates) : '尚未查到公司租期，請自行確認',
      deposit: dep !== '' ? ('系統：' + dep) : '尚未查到公司押金，請自行確認',
      managementFee: en.mgmtFeeDefaultedZero ? '公司系統沒有管理費，已帶 0，請確認' : (mgmt !== '' ? ('系統：' + mgmt) : '尚未查到公司管理費，請自行確認'),
      mgmtInAr: ar
        ? ('系統：' + ar + (ar === '是' ? '（已自動勾選入應收的管理費，請再按是或否確認）' : '（已自動取消管理費，請再按是或否確認）'))
        : '尚未查到系統資料，請自行選擇是或否'
    };
  }

  function shouldShowInlineCheck() {
    const issue = checked('fin-issue');
    /* T-155 ISSUE_PAY 查詢可選：檢核表只留「管理費是否入公司應收帳款」，不強制三項「與系統相符」 */
    if (payLookupOptional(issue)) {
      return !!(state.companySnapshot || state.companyCompare || val('fin-address') || val('fin-landlord') || val('fin-tenant'));
    }
    /* ISSUE_GEN 免比對公司系統，但檢核表仍要顯示（只留「管理費是否入公司應收帳款」）；須排在 needsCompanyCompare 之前 */
    if (issue === ISSUE_GEN) return true;
    if (!needsCompanyCompare(issue)) return false;
    if (state.companySnapshot || state.companyCompare) return true;
    return !!(val('fin-landlord') || val('fin-tenant') || val('fin-cmp-rent') || val('fin-cmp-deposit') || val('fin-cmp-mgmt'));
  }

  function inlineCheckMissing() {
    if (!shouldShowInlineCheck()) return '';
    const a = state.inlineAck || {};
    if (!inlineCheckArOnly()) {
      if (!a.lease) return '請先在本頁最下方檢核表確認「紙本租期是否與系統相符」';
      if (!a.deposit) return '請先在本頁最下方檢核表確認「紙本押租金是否與系統相符」';
      if (!a.managementFee) return '請先在本頁最下方檢核表確認「紙本管理費是否與系統相符」';
    }
    if (!a.mgmtInAr) return '請先在本頁最下方檢核表選擇「管理費是否入公司應收帳款」為是或否';
    return '';
  }

  function inlineCheckNextMessage() {
    const m = inlineCheckMissing();
    if (!m) return '';
    return m + (inlineCheckArOnly() ? '。確認後才能按下一步。' : '。四項都確認後才能按下一步。');
  }

  function paperPrefix(label) {
    return '<span class="fin-ack-paper">紙本</span>' + label;
  }

  function renderInlineCheck() {
    const root = $('fin-inline-check');
    if (!root) return;
    if (!shouldShowInlineCheck()) {
      root.hidden = true;
      root.innerHTML = '';
      return;
    }
    root.hidden = false;
    const ack = state.inlineAck || (state.inlineAck = { lease: false, deposit: false, managementFee: false, mgmtInAr: false });
    const isGen = genNoCompareActive();
    const noLookup = inlineCheckArOnly();
    /* ISSUE_PAY：有查到公司資料就沿用系統提示，沒查／查不到就請自行選擇；ISSUE_GEN 一律手填 */
    const hints = isGen
      ? { mgmtInAr: '一般宅免查公司系統（手填），請自行選擇是或否' }
      : noLookup && !state.companySnapshot && !state.companyCompare
        ? { mgmtInAr: '未查公司資料（手填），請自行選擇是或否' }
        : companyHintParts();
    const yn = collectMgmtInCompany();
    /* T-155 ISSUE_PAY：不強制三項「與系統相符」（可能是手填，無從比對） */
    const rows = noLookup ? [] : [
      { key: 'lease', label: '租期是否與系統相符', hint: hints.lease },
      { key: 'deposit', label: '押租金是否與系統相符', hint: hints.deposit },
      { key: 'managementFee', label: '管理費是否與系統相符', hint: hints.managementFee }
    ];
    root.innerHTML =
      '<h3 class="fin-inline-check-title">檢核表</h3>' +
      (isGen
        ? '<p class="fin-inline-check-lead">一般宅不需比對公司系統，直接手填即可；請確認下列項目後才能按下一步。</p>'
        : noLookup
        ? '<p class="fin-inline-check-lead">補匯／退款／更正可查公司資料帶入，也可直接手填，不需勾選「與系統相符」；請確認下列項目後才能按下一步。</p>'
        : '<p class="fin-inline-check-lead">請逐項對照公司系統後點擊打勾確認。四項都確認後才能按下一步。</p>') +
      '<div class="fin-ack-list">' +
      rows.map((r) => {
        const on = !!ack[r.key];
        return '<label class="fin-ack-row' + (on ? ' is-on' : '') + '" data-fin-ack="' + r.key + '">' +
          '<input type="checkbox"' + (on ? ' checked' : '') + '>' +
          '<span class="fin-ack-copy"><strong>' + paperPrefix(r.label) + '</strong>' +
          (r.hint ? '<small class="fin-ack-hint">' + esc(r.hint) + '</small>' : '') +
          '</span><span class="fin-ack-flag">' + (on ? '● 已確認' : '● 待確認') + '</span></label>';
      }).join('') +
      '<div class="fin-ack-row' + (ack.mgmtInAr ? ' is-on' : '') + '" data-fin-ack="mgmtInAr">' +
      '<span class="fin-ack-copy"><strong>管理費是否入公司應收帳款</strong>' +
      (hints.mgmtInAr ? '<small class="fin-ack-hint">' + esc(hints.mgmtInAr) + '</small>' : '') +
      '<small class="fin-ack-biz-hint">請與業務確認</small>' +
      '<span class="fin-ack-yn">' +
      '<button type="button" data-fin-ack-yn="是"' + (ack.mgmtInAr && yn === '是' ? ' class="is-on"' : '') + '>是</button>' +
      '<button type="button" data-fin-ack-yn="否"' + (ack.mgmtInAr && yn === '否' ? ' class="is-on"' : '') + '>否</button>' +
      '</span></span>' +
      '<span class="fin-ack-flag">' + (ack.mgmtInAr ? '● 已確認' : '● 待確認') + '</span></div>' +
      '</div><p class="fin-inline-check-msg" id="fin-inline-check-msg"></p>';
  }

  function maybeResetAckFromField(el) {
    if (!el || !state.inlineAck) return;
    const id = el.id || '';
    const name = el.name || '';
    let changed = false;
    if (id === 'fin-bao-lease-start' || id === 'fin-bao-lease-end' || id === 'fin-zhuan-lease-start' || id === 'fin-zhuan-lease-end' || id === 'fin-lease-pick') {
      state.inlineAck.lease = false;
      changed = true;
    }
    if (id === 'fin-cmp-deposit') { state.inlineAck.deposit = false; changed = true; }
    if (id === 'fin-cmp-mgmt') { state.inlineAck.managementFee = false; changed = true; }
    if (name === 'fin-receivable') changed = true;
    if (changed) renderInlineCheck();
  }

  function onReceivableChange(el) {
    if (el && receivableLocked() && el.value === '管理費') {
      applyReceivableUi();
      return;
    }
    enforceReceivableExclusive(el);
    if (receivableLocked() && state.arChoice === '是') {
      const mgmt = receivableBoxes().find((x) => x.value === '管理費');
      const none = receivableBoxes().find((x) => x.value === REC_NONE);
      if (mgmt) mgmt.checked = true;
      if (none) none.checked = false;
    }
    if (receivableLocked() && state.arChoice === '否') {
      const mgmt = receivableBoxes().find((x) => x.value === '管理費');
      if (mgmt) mgmt.checked = false;
    }
    state.receivable = receivableBoxes().filter((x) => x.checked).map((x) => x.value);
    applyReceivableUi();
    renderInlineCheck();
  }


  function isStopHttp(status) {
    return status === 403 || status === 429 || status === 500;
  }

  const ESCROW_STAFF_MAX = 40;
  const ESCROW_STAFF_HINT = '選填，查公司資料會自動帶入；退件時系統將依此同步通知所屬處長';

  function clipEscrowStaff(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, ESCROW_STAFF_MAX);
  }

  /** 從 /termination/candidates、lookup、bao-lookup 回傳讀取案件代管人員 */
  function pickEscrowStaffFromLookup(src) {
    if (!src) return '';
    if (Array.isArray(src)) {
      for (let i = 0; i < src.length; i++) {
        const hit = pickEscrowStaffFromLookup(src[i]);
        if (hit) return hit;
      }
      return '';
    }
    if (typeof src !== 'object') return clipEscrowStaff(src);
    const direct = clipEscrowStaff(src.escrowStaff != null && src.escrowStaff !== '' ? src.escrowStaff : src.escrow_staff);
    if (direct) return direct;
    if (src.record) {
      const fromRec = pickEscrowStaffFromLookup(src.record);
      if (fromRec) return fromRec;
    }
    const fromLl = pickEscrowStaffFromLookup(src.landlords);
    if (fromLl) return fromLl;
    return pickEscrowStaffFromLookup(src.tenants);
  }

  function ensureEscrowStaffField() {
    let wrap = $('fin-escrow-staff-block');
    if ($('fin-escrow-staff')) return wrap || $('fin-escrow-staff');
    const names = $('fin-party-names');
    const addr = $('fin-address-block');
    const host = names || addr;
    if (!host || !host.parentNode) return null;
    wrap = document.createElement('div');
    wrap.className = 'hr-field';
    wrap.id = 'fin-escrow-staff-block';
    wrap.innerHTML =
      '<label for="fin-escrow-staff">案件代管人員</label>' +
      '<input id="fin-escrow-staff" type="text" maxlength="' + ESCROW_STAFF_MAX + '" placeholder="' + ESCROW_STAFF_HINT + '">' +
      '<p class="hr-hint">' + ESCROW_STAFF_HINT + '</p>';
    host.parentNode.insertBefore(wrap, names ? names.nextSibling : addr.nextSibling);
    return wrap;
  }

  function fillEscrowStaffField(name, opts) {
    const v = clipEscrowStaff(name);
    if (!v) return;
    ensureEscrowStaffField();
    if (state.companySnapshot) state.companySnapshot.escrowStaff = v;
    const el = $('fin-escrow-staff');
    if (el && (!(opts && opts.keepUser) || !String(el.value || '').trim())) el.value = v;
    if (state.companyCompare && state.companyCompare.companyValues && typeof state.companyCompare.companyValues === 'object') {
      state.companyCompare.companyValues.escrowStaff = v;
    }
  }

  function restoreEscrowStaffField(payload) {
    ensureEscrowStaffField();
    const p = (payload && typeof payload === 'object') ? payload : {};
    const v = clipEscrowStaff(p.escrowStaff != null && p.escrowStaff !== '' ? p.escrowStaff : p.escrow_staff);
    const el = $('fin-escrow-staff');
    if (el && v) el.value = v;
  }

  function applyLeaseOption(opt) {
    if (!opt) return;
    const ll = opt.landlord;
    const tn = opt.tenant;
    // 解約選「包租約」：轉租租期欄帶同址轉租約（優先同期間）供參考，不清空（ISSUE_PKG 送出要求四個租期欄都要填）
    const isBao = opt.kind === 'bao';
    const refTn = isBao ? (opt.refTenant || null) : null;
    if (ll?.name) {
      const el = $('fin-landlord');
      if (el) el.value = ll.name;
    }
    if (tn?.name || refTn?.name) {
      const el = $('fin-tenant');
      if (el) el.value = (tn || refTn).name;
    }
    const baoStart = $('fin-bao-lease-start');
    const baoEnd = $('fin-bao-lease-end');
    const zhStart = $('fin-zhuan-lease-start');
    const zhEnd = $('fin-zhuan-lease-end');
    if (baoStart) baoStart.value = rocToIso(ll?.leaseStart || '') || '';
    if (baoEnd) baoEnd.value = rocToIso(ll?.leaseEnd || '') || '';
    if (isBao) {
      if (refTn) {
        if (zhStart) zhStart.value = rocToIso(refTn.leaseStart || '') || '';
        if (zhEnd) zhEnd.value = rocToIso(refTn.leaseEnd || '') || '';
      }
    } else {
      if (zhStart) zhStart.value = rocToIso(tn?.leaseStart || '') || '';
      if (zhEnd) zhEnd.value = rocToIso(tn?.leaseEnd || '') || '';
    }
    // 地址欄只在「與目前地址完整相同」時才改成公司版寫法；不同址一律不覆蓋（處長 12/14「地址要完整比對」）
    const addrEl = $('fin-address');
    const curAddr = addrEl ? String(addrEl.value || '').trim() : '';
    const newAddr = String(ll?.address || tn?.address || '').trim();
    if (addrEl && newAddr && curAddr && finSameAddress(newAddr, curAddr)) addrEl.value = newAddr;
    const rentEl = $('fin-cmp-rent');
    const mgmtEl = $('fin-cmp-mgmt');
    const depEl = $('fin-cmp-deposit');
    const en = opt.enrichment || {};
    const rent = en.rent != null && en.rent !== '' ? en.rent : (tn?.rent != null && tn.rent !== '' ? tn.rent : (ll?.rent ?? ''));
    let mgmt = en.managementFee ?? tn?.managementFee ?? ll?.managementFee ?? '';
    if (opt.enrichment && !en.mgmtFeeDefaultedZero && (mgmt == null || String(mgmt).trim() === '')) {
      // 查過公司資料、公司沒有管理費：帶 0
      mgmt = 0;
      en.mgmtFeeDefaultedZero = true;
    }
    const dep = en.deposit ?? tn?.deposit ?? tn?.depositAmount ?? tn?.totalDeposit ?? ll?.deposit ?? ll?.depositAmount ?? ll?.totalDeposit ?? '';
    if (rentEl) rentEl.value = moneyText(rent);
    if (mgmtEl) mgmtEl.value = moneyText(mgmt);
    if (depEl) depEl.value = moneyText(dep);
    // T-204：選包租約也走同一套媒合類型對照（不再帶入「包租」，也不再用合約型態代碼回填）
    setCaseTypeFromCompany(
      en.caseType,
      tn?.caseType, ll?.caseType,
      tn?.contratTypeName, ll?.contratTypeName,
      tn?.contratFromType, ll?.contratFromType,
      tn?.contractType, ll?.contractType,
      tn?.contratType, ll?.contratType
    );
    if (opt.enrichment && Object.prototype.hasOwnProperty.call(en, 'mgmtInCompany')) {
      setMgmtInCompany(en.mgmtInCompany);
    } else {
      setMgmtInCompany(tn?.mgmtInCompany ?? ll?.mgmtInCompany);
    }
    // 12/17 包租＋轉租一次處理：另帶包租約那邊的租金／管理費／押金（上面三欄維持轉租約）
    applyBaoMoney(opt);
    const escrowNow = pickEscrowStaffFromLookup(opt) ||
      pickEscrowStaffFromLookup(opt.enrichment) ||
      pickEscrowStaffFromLookup(state.companySnapshot) ||
      pickEscrowStaffFromLookup(ll) ||
      pickEscrowStaffFromLookup(tn);
    if (escrowNow) fillEscrowStaffField(escrowNow, { keepUser: true });
    resetCompanyCompare();
    resetInlineAcks();
  }

  function attachEnrichmentToSnap(snap, opt) {
    const en = opt && opt.enrichment;
    if (!snap || !en) return;
    const apply = (row) => {
      if (!row) return;
      if (en.rent != null && en.rent !== '') row.rent = en.rent;
      if (en.managementFee != null && en.managementFee !== '') row.managementFee = en.managementFee;
      if (en.deposit != null && en.deposit !== '') {
        row.deposit = en.deposit;
        row.depositAmount = en.deposit;
        row.totalDeposit = en.deposit;
      }
      if (en.caseType) {
        row.caseType = en.caseType;
        row.contratTypeName = en.caseType;
        row.contractType = en.caseType;
      }
      if (Object.prototype.hasOwnProperty.call(en, 'mgmtInCompany')) row.mgmtInCompany = en.mgmtInCompany;
    };
    const wantNo = String(opt.tenant?.matchNo || opt.landlord?.matchNo || '');
    const wantName = String(opt.tenant?.name || opt.landlord?.name || '');
    const hit = (row) => {
      if (!row) return false;
      if (wantNo && String(row.matchNo || row.id || '') === wantNo) return true;
      // 同一人可能有新舊多份合約（退押會列出舊合約）：有合約編號時只認編號，避免舊約的租金／押金蓋到新約
      if (wantNo && String(row.matchNo || row.id || '')) return false;
      if (wantName && String(row.name || '') === wantName) return true;
      return false;
    };
    // 解約情境分包租／轉租：包租約的金額只寫回房東列、轉租約只寫回房客列（同一合約編號可能同時是包租與轉租）
    const touchTn = opt.kind !== 'bao';
    const touchLl = opt.kind !== 'zhuan';
    if (touchTn) (snap.tenants || []).filter(hit).forEach(apply);
    if (touchLl) (snap.landlords || []).filter(hit).forEach(apply);
    if (opt.tenant && touchTn) apply(opt.tenant);
    if (opt.landlord && touchLl) apply(opt.landlord);
  }

  /**
   * 包租金流（公司付房東）押租金以「包租約」為準（12/16 水湳街36之7號九樓）。
   * 只在包租金流、非解約「帶入合約」情境（opt.kind 未設定）且同時有轉租約與包租約編號時適用；
   * 解約情境選轉租約＝退房客押金，仍用轉租約；選包租約本來就走 bao-lookup。
   */
  function isPkgFlowDepositFromBao(opt) {
    return checked('fin-issue') === ISSUE_PKG && !!opt && !opt.kind &&
      !!(opt.tenant && (opt.tenant.name || opt.tenant.matchNo)) && !!(opt.landlord && opt.landlord.matchNo);
  }

  /** 新版 Worker（withBao=1）回傳的包租約押金；舊版沒有這些欄位 → ok:false 且無 reason（維持原本轉租約押金） */
  function baoDepositFromRecord(rec, ll) {
    if (!rec || rec.baoDepositAmountSystem == null || rec.baoDepositAmountSystem === '') return { ok: false, reason: '' };
    if (rec.baoMatchNo && ll && ll.matchNo && !sameMatchNo(rec.baoMatchNo, ll.matchNo)) {
      return { ok: false, reason: '取到的包租約編號（' + rec.baoMatchNo + '）與所選（' + ll.matchNo + '）不同' };
    }
    const listRent = Number(ll && ll.rent) > 0 ? Number(ll.rent) : null;
    if (rec.baoRentSystem != null && rec.baoRentSystem !== '' && listRent != null && Number(rec.baoRentSystem) !== listRent) {
      return { ok: false, reason: '明細月租 ' + rec.baoRentSystem + ' 與合約列表月租 ' + listRent + ' 不同（可能取到別份合約）' };
    }
    return { ok: true, deposit: rec.baoDepositAmountSystem };
  }

  /**
   * 補齊資料是否真的是所選那份合約：
   * - 新版 Worker 回 sysMatchNo（明細的合約編號）→ 必須與所選相同；
   * - 轉租 lookup：明細月租（monthlyRent）、管理費（feeHoaRelet）要與合約列表同編號那一列相同；
   * - 包租 bao-lookup：回傳的包租約編號要與所選相同（舊版 Worker 依編號搜尋後直接取第一筆）。
   */
  /**
   * 12/21：殘缺合約編號（催收明細少了後段流水號，例「星鴻臺中D2M305」）→ Worker 曾因此抓到別筆合約明細。
   * 與 Worker 一致：去掉 -N 後綴後，結尾是「英數英＋1~5 碼數字」，或星鴻／星華開頭卻沒有至少 6 碼連續結尾數字。
   */
  function isTruncatedMatchNo(no) {
    const t = normMatchNo(no).replace(/-\d+$/, '');
    if (!t) return false;
    if (/[A-Z]\d[A-Z]\d{1,5}$/.test(t)) return true;
    if (/^(星鴻|星華)/.test(t) && !/\d{6,}$/.test(t)) return true;
    return false;
  }

  /** 姓名明確不符：去空白、轉半形後不相等也不互含（任一邊空白不算不符） */
  function enrichNameConflict(a, b) {
    const norm = (v) => {
      let t = String(v == null ? '' : v);
      try { t = t.normalize('NFKC'); } catch (_) {}
      return t.replace(/\s+/g, '');
    };
    const x = norm(a);
    const y = norm(b);
    if (!x || !y) return false;
    return x !== y && !x.includes(y) && !y.includes(x);
  }

  function enrichDetailCheck(rec, ref, path) {
    const out = { mismatch: false, reason: '', listRent: null, listFee: null };
    if (!rec || !ref) return out;
    out.listRent = Number(ref.rent) > 0 ? Number(ref.rent) : null;
    out.listFee = Number(ref.managementFee) > 0 ? Number(ref.managementFee) : null;
    const bad = (why) => { out.mismatch = true; out.reason = out.reason || why; };
    // 12/21：明細合約編號殘缺 → 一律視為可能抓錯（即使所選編號空白或相同）
    if (rec.sysMatchNo && isTruncatedMatchNo(rec.sysMatchNo)) bad('明細合約編號殘缺 ' + rec.sysMatchNo);
    if (rec.sysMatchNo && ref.matchNo && !sameMatchNo(rec.sysMatchNo, ref.matchNo)) bad('明細合約編號 ' + rec.sysMatchNo + ' ≠ ' + ref.matchNo);
    if (path === '/termination/bao-lookup') {
      if (rec.matchNo && isTruncatedMatchNo(rec.matchNo)) bad('包租約編號殘缺 ' + rec.matchNo);
      if (rec.matchNo && ref.matchNo && !sameMatchNo(rec.matchNo, ref.matchNo)) bad('包租約編號 ' + rec.matchNo + ' ≠ ' + ref.matchNo);
      if (enrichNameConflict(rec.landlordName, ref.name)) bad('明細房東 ' + rec.landlordName + ' ≠ ' + ref.name);
      return out;
    }
    if (path === '/termination/lookup' && enrichNameConflict(rec.tenantName, ref.name)) bad('明細房客 ' + rec.tenantName + ' ≠ ' + ref.name);
    if (rec.rentSystem != null && rec.rentSystem !== '' && out.listRent != null && Number(rec.rentSystem) !== out.listRent) {
      bad('明細月租 ' + rec.rentSystem + '、列表月租 ' + out.listRent);
    }
    if (rec.mgmtFeeAmount != null && rec.mgmtFeeAmount !== '' && out.listFee != null && Number(rec.mgmtFeeAmount) !== out.listFee) {
      bad('明細管理費 ' + rec.mgmtFeeAmount + '、列表管理費 ' + out.listFee);
    }
    return out;
  }

  async function enrichLeaseFromCompany(opt) {
    if (!opt || opt.enrichment) return opt;
    const addr = val('fin-address');
    const tn = opt.tenant;
    const ll = opt.landlord;
    if (!addr || (!tn && !ll)) return opt;
    const q = new URLSearchParams();
    q.set('address', addr);
    if (tn?.name) q.set('tenantName', tn.name);
    if (tn?.matchNo) q.set('matchNo', tn.matchNo);
    if (tn?.leaseStart) q.set('leaseStart', tn.leaseStart);
    if (!tn?.name && !tn?.matchNo) {
      // 只有包租資料時改查房東
      if (ll?.name) q.set('landlordName', ll.name);
      if (ll?.matchNo) q.set('matchNo', ll.matchNo);
      if (ll?.leaseStart) q.set('leaseStart', ll.leaseStart);
    }
    const path = (tn?.name || tn?.matchNo) ? '/termination/lookup' : '/termination/bao-lookup';
    if (path === '/termination/lookup') q.set('fallback', 'contract');
    // 12/16 水湳街36之7號九樓：包租金流（公司付房東）押租金要看包租約；請 Worker 一併回包租約押金（舊版 Worker 會忽略這兩個參數）
    const pkgDepositFromBao = isPkgFlowDepositFromBao(opt);
    if (path === '/termination/lookup' && pkgDepositFromBao) {
      q.set('withBao', '1');
      q.set('landlordMatchNo', ll.matchNo);
    }
    const r = await fetch(RPA_BASE + path + '?' + q.toString(), {
      headers: rpaHeaders(),
      cache: 'no-store'
    });
    if (isStopHttp(r.status)) {
      const err = new Error('公司系統查詢中止（HTTP ' + r.status + '），已停止，未重試。請稍後再查或改人工填寫。');
      err.stopHttp = r.status;
      throw err;
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false || !data.record) {
      opt.enrichError = String(data.message || data.error || ('HTTP ' + r.status));
      return opt;
    }
    const rec = data.record;
    // 防禦：補齊資料若帶地址且與物件地址不完整相同（鄰址），不採用（處長 12/14「地址要完整比對」）
    if (rowAddressKnown(rec) && !finSameAddress(rec.address, addr)) {
      opt.enrichError = '公司系統回傳的合約地址「' + String(rec.address).trim() + '」與物件地址不同，未帶入';
      return opt;
    }
    delete opt.enrichError;
    delete opt.enrichWarn;
    const escrowFromLookup = pickEscrowStaffFromLookup(data) || pickEscrowStaffFromLookup(rec);
    if (escrowFromLookup) fillEscrowStaffField(escrowFromLookup, { keepUser: true });
    let dep = rec.depositAmountSystem != null ? rec.depositAmountSystem : '';
    let mgmt = rec.mgmtFeeAmount != null ? rec.mgmtFeeAmount : '';
    let rent = rec.rentSystem != null ? rec.rentSystem : (rec.rent != null && rec.rent !== '' ? rec.rent : '');
    let depositSource = path === '/termination/lookup' ? 'zhuan' : 'bao';
    // 12/16：Worker 依合約編號抓的明細可能是別份合約 → 與合約列表（同編號那一列）對不上時，押金不採用、租金／管理費改用列表值
    const chk = enrichDetailCheck(rec, path === '/termination/lookup' ? tn : ll, path);
    if (chk.mismatch) {
      dep = '';
      if (chk.listRent != null) rent = chk.listRent;
      else if (rec.rentSystem != null && rec.rentSystem !== '') rent = '';
      // 12/21：列表沒有管理費時不可殘留別份合約的 mgmtFeeAmount（下方會自動帶 0）
      mgmt = chk.listFee != null ? chk.listFee : '';
      opt.enrichWarn = '公司系統合約明細與合約列表不一致（' + chk.reason + '），押租金未自動帶入，請對照公司系統人工確認';
    }
    if (pkgDepositFromBao) {
      const bao = baoDepositFromRecord(rec, ll);
      if (bao.ok) {
        dep = bao.deposit;
        depositSource = 'bao';
        if (chk.mismatch) opt.enrichWarn = '公司系統轉租約明細與合約列表不一致（' + chk.reason + '），租金／管理費改用合約列表；押租金取自包租約，請確認';
      } else if (bao.reason) {
        dep = '';
        opt.enrichWarn = '包租約押租金' + bao.reason + '，未自動帶入，請對照公司系統人工確認';
      }
    }
    // 處長 12:30：公司系統沒有管理費（null／空白）時，前端自動帶 0
    const mgmtMissing = mgmt == null || String(mgmt).trim() === '';
    opt.enrichment = {
      rent,
      managementFee: mgmtMissing ? 0 : mgmt,
      mgmtFeeDefaultedZero: mgmtMissing,
      deposit: dep,
      depositSource,
      detailMismatch: !!chk.mismatch,
      depositMonths: rec.depositMonths || '',
      // 12/21：明細不一致時「入公司應收」也可能是別份合約的 → 不採用
      mgmtInCompany: chk.mismatch ? null : rec.mgmtInCompanyRaw,
      caseType: mapCompanyCaseType(
        rec.contratFromType, rec.caseType, rec.contratTypeName, rec.contractType, rec.contratType
      ),
      source: path
    };
    attachEnrichmentToSnap(state.companySnapshot, opt);
    return opt;
  }

  async function fetchCompanySnapshot(address) {
    const addr = String(address || '').trim();
    if (!addr) throw new Error('請先填物件地址');
    const q = new URLSearchParams({ address: addr, kind: 'both' });
    // 處長 12/14「地址要完整比對」：請 Worker 只回完整地址相同的候選（舊版 Worker 會忽略；下方前端仍會再過濾）
    q.set('exact', '1');
    // 到期或解約退押、解約／到期再媒合：請公司資料查詢一併回已解約／已到期的舊合約（舊版 Worker 會忽略這個參數）
    const refundMode = isRefundLookup();
    if (refundMode) q.set('mode', 'refund');
    state.snapshotMode = refundMode ? 'refund' : 'default';
    // 12/16：同一物件在公司系統有不同寫法（例：包租約寫「60之2號十五樓」、轉租約寫「60-2號15樓」）時，
    // Worker 的完整比對只認其中一種 → 另一種寫法也查一次再合併，包租／轉租兩個來源才會都出現
    const tries = [addr].concat(addressVariantsFor(addr));
    let landlords = [];
    let tenants = [];
    let data = {};
    let firstErr = null;
    let okCount = 0;
    let escrowFromCandidates = '';
    const fetchFor = async (a) => {
      q.set('address', a);
      const r = await fetch(RPA_BASE + '/termination/candidates?' + q.toString(), {
        headers: rpaHeaders(),
        cache: 'no-store'
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) {
        const err = new Error(d.message || d.error || '公司系統查詢失敗（HTTP ' + r.status + '）');
        if (isStopHttp(r.status)) throw err; // 403／429／500：不再打下一種寫法
        if (!firstErr) firstErr = err;
        return;
      }
      okCount += 1;
      if (okCount === 1) data = d;
      if (!escrowFromCandidates) escrowFromCandidates = pickEscrowStaffFromLookup(d);
      landlords = mergeCandidateRows(landlords, d.landlords);
      tenants = mergeCandidateRows(tenants, d.tenants);
    };
    for (const a of tries) await fetchFor(a);
    // 包租金流只查到包租或只查到轉租：可能另一種合約的地址寫法不同（完整地址關鍵字搜不到）→ 用路段關鍵字找同址其他寫法再查一次（每個地址只做一次）
    const kwKey = (() => { const c = CMP(); return c && c.normAddrExact ? c.normAddrExact(addr) : addr; })();
    if (checked('fin-issue') === ISSUE_PKG && (!landlords.length || !tenants.length) && state.addrKeywordTried !== kwKey) {
      state.addrKeywordTried = kwKey;
      const kw = addressSearchKeyword(addr);
      if (kw && kw !== addr) {
        const found = await searchCompanyAddresses(kw).catch((ex) => {
          if (ex && ex.stopHttp) throw ex;
          return [];
        });
        const extra = found.filter((a) => a && a.address && finSameAddress(a.address, addr) &&
          !tries.includes(String(a.address).trim()));
        extra.forEach((a) => {
          if (!(state.addrOptions || []).some((x) => x && x.address === a.address)) state.addrOptions = (state.addrOptions || []).concat([a]);
        });
        for (const a of extra.slice(0, 3)) await fetchFor(String(a.address).trim());
      }
    }
    if (!okCount) throw firstErr || new Error('公司系統查詢失敗');
    if (!landlords.length && !tenants.length) {
      throw new Error('公司系統查無此案件，請確認地址或案件編號');
    }
    // 處長 12/14「地址要完整比對」：公司資料查詢服務以前綴比地址，會混入鄰址（例 466號三樓之2 帶到 467之12號）→ 只留完整地址相同的
    const snap = filterSnapshotToAddress({
      address: addr,
      landlords,
      tenants,
      fetchedAt: new Date().toISOString(),
      rawMessage: data.message || '',
      escrowStaff: escrowFromCandidates || pickEscrowStaffFromLookup(landlords) || pickEscrowStaffFromLookup(tenants) || ''
    }, addr);
    if (!snap.landlords.length && !snap.tenants.length) {
      const n = snap.excludedNeighbours;
      const err = new Error('公司系統查無與「' + addr + '」完全相同的地址的包租／轉租合約（已排除 ' + n + ' 筆相近地址' +
        (snap.excludedAddresses.length ? '：' + snap.excludedAddresses.join('、') : '') +
        '），請確認地址與公司系統完全一致，或改人工填寫');
      err.addressNoMatch = true;
      err.excludedCount = n;
      err.address = addr;
      throw err;
    }
    state.cmpAddrNoMatch = null;
    return snap;
  }

  async function loadLeasesForAddress(address) {
    const addr = String(address || '').trim();
    if (!addr) return;
    clearLeasePick();
    setLookupStatus('載入公司案件中…');
    resetCompanyCompare();
    let snap;
    try {
      snap = await fetchCompanySnapshot(addr);
    } catch (ex) {
      if (ex && ex.addressNoMatch) {
        state.companySnapshot = null;
        markAddressNoMatch(addr, ex.excludedCount);
        syncSubmitEnabled();
      }
      if (payLookupOptionalActive()) state.payLookupMissed = true;
      throw ex;
    }
    state.companySnapshot = snap;
    if (snap.escrowStaff) fillEscrowStaffField(snap.escrowStaff, { keepUser: true });
    const options = buildLeaseOptions(snap);
    if (!options.length) {
      clearLeasePick();
      if (payLookupOptionalActive()) {
        state.payLookupMissed = true;
        setLookupStatus('此地址查無有效租期，可直接手填。', true);
        return;
      }
      setLookupStatus('此地址查無有效租期，請改以人工填寫後按「重新核對系統」。', true);
      return;
    }
    if (leaseKindMode(options)) state.leaseKind = defaultLeaseKind(options);
    // 以合約編號查詢：直接選那份合約（解約情境連「帶入合約」包租／轉租一起對齊）
    const byNo = state.lookupMatchNo
      ? options.find((o) => [o.tenant, o.landlord].some((r) => r && sameMatchNo(r.matchNo, state.lookupMatchNo)) &&
        (!o.kind || (o.kind === 'bao' ? sameMatchNo(o.landlord && o.landlord.matchNo, state.lookupMatchNo) : sameMatchNo(o.tenant && o.tenant.matchNo, state.lookupMatchNo))))
      : null;
    if (byNo && byNo.kind && leaseKindMode(options)) state.leaseKind = byNo.kind;
    const shown = visibleLeaseOptions(options);
    const picked = (byNo && shown.includes(byNo)) ? byNo : pickInitialLease(shown, options);
    renderLeasePick(options, picked && picked.id);
    if (!picked) {
      const kindHint = leaseKindHint(options);
      if (kindHint) setLookupStatus(kindHint, true);
      else setLookupStatus(snap.rawMessage || ('找到 ' + options.length + ' 筆租期，請選擇後自動帶入'));
      return;
    }
    const sel = $('fin-lease-pick');
    if (sel) sel.value = picked.id;
    applyLeaseOption(picked);
    setLookupStatus('已自動帶入 ' + countFilledAutoFields() + ' 項，請確認。正在補齊其餘資料…', false, 'ok');
    try {
      await enrichLeaseFromCompany(picked);
    } catch (ex) {
      applyLeaseOption(picked);
      renderLeasePick(options, picked.id);
      setLookupStatus(ex.message || String(ex), true);
      if (ex && ex.stopHttp) return; // 403／429／500：停止，不重試、不再打公司系統
      picked.enrichError = ex.message || String(ex);
    }
    applyLeaseOption(picked);
    renderLeasePick(options, picked.id);
    setAutofillOkStatus({ leaseCount: shown.length, enrichError: picked.enrichError });
    const noHint = lookupMatchNoMissingHint(options);
    if (noHint) setLookupStatus(noHint, true);
    await runCompanyCompare();
  }

  /** 以合約編號查詢時：該編號不在候選合約裡 → 明講（不要默默帶到別份合約） */
  function lookupMatchNoMissingHint(options) {
    const want = state.lookupMatchNo;
    if (!want) return '';
    const has = (options || []).some((o) => [o.tenant, o.landlord, o.refTenant].some((r) => r && sameMatchNo(r.matchNo, want)));
    if (has) return '';
    return '合約編號「' + want + '」在公司系統查得到（地址已帶入），但公司資料查詢沒有列出這份合約，目前帶入的是同址其他合約；請確認或改人工填寫';
  }

  async function runCompanyCompare() {
    const cmp = CMP();
    if (!cmp) {
      setCmpStatus('比對模組尚未載入，請重新整理頁面', true);
      return;
    }
    if (state.cmpBusy) return;
    const issue = checked('fin-issue');
    if (!canCompanyCompare(issue)) {
      setCmpStatus('此表單類型不需比對公司系統');
      syncSubmitEnabled();
      return;
    }
    const address = val('fin-address');
    if (!address) {
      setCmpStatus('請先填物件地址', true);
      return;
    }
    if (!token()) {
      setCmpStatus('請先登入工具箱再比對', true);
      return;
    }
    state.cmpBusy = true;
    state.cmpLastError = null;
    setCmpStatus('核對中…');
    try {
      /* T-207 步驟 1/3：公司系統查詢遇網路瞬斷自動重試 1 次 */
      const snap = await withNetRetry(() => fetchCompanySnapshot(address));
      state.companySnapshot = snap;
      if (snap.escrowStaff) fillEscrowStaffField(snap.escrowStaff, { keepUser: true });
      const options = buildLeaseOptions(snap);
      const prevId = val('fin-lease-pick');
      // 把稍早 lookup 補上的押金／管理費／案件類型併回快照，避免核對時變成「公司無資料」
      const prevOpts = state.leaseOptions || [];
      options.forEach((o) => {
        const old = prevOpts.find((x) => x.id === o.id || (x.tenant && o.tenant && x.tenant.matchNo === o.tenant.matchNo));
        if (old && old.enrichment) {
          o.enrichment = old.enrichment;
          attachEnrichmentToSnap(snap, o);
        }
      });
      const shown = visibleLeaseOptions(options);
      const keepId = prevId && shown.some((o) => o.id === prevId) ? prevId : (pickInitialLease(shown, options) || {}).id;
      renderLeasePick(options, keepId);
      const keys = cmpKeysForIssue(issue);
      const user = collectUserCmpFields();
      const preferBao = leaseKindMode(options) && state.leaseKind === 'bao';
      // 只拿與表單地址完整相同的合約比對；鄰址一律不比（處長 12/14）
      const result = cmp.compareFields(user, snap, keys, { address, prefer: preferBao ? 'bao' : undefined });
      if (result && result.addressNoMatch) {
        markAddressNoMatch(address, (snap.excludedNeighbours || 0) + (result.excludedCount || 0));
        syncSubmitEnabled();
        return;
      }
      state.cmpAddrNoMatch = null;
      state.cmpStale = false;
      state.payLookupMissed = false;
      const me = sessionUser();
      const sum = cmp.summarize(result.fields, {});
      state.companyCompare = {
        comparedAt: new Date().toISOString(),
        comparedBy: String(me.name || me.username || '').trim(),
        address,
        companyCase: {
          landlords: snap.landlords,
          tenants: snap.tenants,
          matchedLandlord: result.matchedLandlord,
          matchedTenant: result.matchedTenant
        },
        companyValues: Object.assign({}, result.companyMap || {}, snap.escrowStaff ? { escrowStaff: snap.escrowStaff } : {}),
        fields: result.fields,
        fullyMatched: sum.fullyMatched,
        systemDataPendingFix: false,
        allOk: sum.fullyMatched
      };
      if (!Object.keys(result.fields).length) {
        setCmpStatus('沒有可核對欄位', true);
      } else if (sum.fullyMatched) {
        setCmpStatus('已帶入並與公司系統相符；請至最下方檢核表逐項確認');
        renderInlineCheck();
      } else {
        const gf = gateFields();
        const bad = Object.values(gf).find((f) => f && !f.ok);
        const depOnly = !!bad && bad.key === 'deposit' && !!bad.companyMissing;
        if (!bad && depositMissingConfirmed(result.fields)) {
          setCmpStatus('公司系統查無押金，檢核表已確認「紙本押租金是否與系統相符」，可送出');
          renderInlineCheck();
        } else if (depOnly) {
          setCmpStatus('公司系統查無押金：請在最下方檢核表勾選「紙本押租金是否與系統相符」確認後再送出', true);
          renderInlineCheck();
        } else if (payLookupOptional(issue)) {
          /* T-155 ISSUE_PAY：不符不擋，送出時記為「與公司系統不符，改手填」 */
          setCmpStatus(
            (bad ? ('「' + cmpFieldLabel(bad.key) + '」與公司系統不符') : '尚有欄位與公司系統不符') +
            '；可修正後再查，或確認手填內容無誤直接送出（將記錄為未比對、手填）',
            true
          );
          renderInlineCheck();
        } else setCmpStatus(
          bad
            ? ('「' + cmpFieldLabel(bad.key) + '」與公司系統不符，請修正後再送出')
            : '尚有欄位與公司系統不符，請修正後再送出',
          true
        );
      }
      syncSubmitEnabled();
    } catch (ex) {
      state.companyCompare = null;
      if (ex && ex.addressNoMatch) {
        state.companySnapshot = null;
        markAddressNoMatch(address, ex.excludedCount);
      } else {
        state.cmpLastError = ex; /* T-207：讓送出流程顯示「[步驟 1/3 公司系統核對]」訊息 */
        setCmpStatus(isNetworkError(ex) ? stageError(1, ex).message : (ex.message || String(ex)), true);
      }
      syncSubmitEnabled();
    } finally {
      state.cmpBusy = false;
    }
  }

  /* ---------- 12/16 查公司資料修正（星鴻新北B2M30500295／集賢路224巷60之2號十五樓） ---------- */

  /** 地址欄輸入的是合約編號（例：星鴻新北B2M30500295、B2M30500295）而不是地址 */
  function looksLikeMatchNo(text) {
    let s = String(text || '');
    try { s = s.normalize('NFKC'); } catch (_) {}
    s = s.replace(/\s+/g, '');
    if (!s || /[路街巷弄號樓段市區鄉鎮村里]/.test(s)) return false;
    return /^[一-鿿]{0,6}[A-Za-z]{1,4}\d[A-Za-z0-9]{5,}$/.test(s);
  }

  function normMatchNo(s) {
    let t = String(s || '');
    try { t = t.normalize('NFKC'); } catch (_) {}
    return t.replace(/\s+/g, '').toUpperCase();
  }

  /** 合約編號是否相同；允許少打前面的「星鴻新北」等中文前綴（英數部分要完全相同） */
  function sameMatchNo(a, b) {
    const x = normMatchNo(a);
    const y = normMatchNo(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const core = (s) => s.replace(/^[一-鿿]+/, '');
    return core(x).length >= 8 && core(x) === core(y);
  }

  /** 用合約編號查公司系統上的地址（唯讀；/receipt/lookup 依編號查包租／代管／轉租合約）；查到的編號必須與輸入相同 */
  async function resolveMatchNoAddress(input) {
    const want = normMatchNo(input);
    const r = await fetch(RPA_BASE + '/receipt/lookup?' + new URLSearchParams({ matchNo: want }).toString(), {
      headers: rpaHeaders(),
      cache: 'no-store'
    });
    if (isStopHttp(r.status)) {
      const err = new Error('公司系統查詢中止（HTTP ' + r.status + '），已停止，未重試。請稍後再查或改人工填寫。');
      err.stopHttp = r.status;
      throw err;
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) {
      throw new Error('公司系統查無合約編號「' + want + '」' + (data.message ? '（' + data.message + '）' : '') + '，請改輸入物件地址');
    }
    if (!sameMatchNo(data.matchNo, want)) {
      throw new Error('公司系統回傳的合約編號「' + String(data.matchNo || '') + '」與輸入的「' + want + '」不同，未帶入；請改輸入物件地址');
    }
    const address = String(data.address || '').trim();
    if (!address) throw new Error('合約編號「' + want + '」在公司系統沒有物件地址，請改輸入物件地址');
    return { matchNo: String(data.matchNo || want), address };
  }

  async function searchCompanyAddresses(q) {
    const r = await fetch(RPA_BASE + '/termination/address-search?' + new URLSearchParams({ q }).toString(), {
      headers: rpaHeaders(),
      cache: 'no-store'
    });
    if (isStopHttp(r.status)) {
      const err = new Error('公司系統查詢中止（HTTP ' + r.status + '），已停止，未重試。請稍後再查或改人工填寫。');
      err.stopHttp = r.status;
      throw err;
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.ok === false) {
      throw new Error(data.message || data.error || '地址查詢失敗（HTTP ' + r.status + '）');
    }
    return Array.isArray(data.addresses) ? data.addresses : [];
  }

  /** 完整地址查不到時的退一步關鍵字：取到「路／街／大道（段）（巷）（弄）」為止（例：新北市蘆洲區集賢路224巷） */
  function addressSearchKeyword(addr) {
    let s = String(addr || '');
    try { s = s.normalize('NFKC'); } catch (_) {}
    s = s.replace(/\s+/g, '');
    const num = '[0-9〇零一二兩三四五六七八九十]+';
    const m = s.match(new RegExp('^(.*?(?:路|街|大道)(?:' + num + '段)?(?:' + num + '巷)?(?:' + num + '弄)?)'));
    const kw = m ? m[1] : '';
    return kw.length >= 4 ? kw : '';
  }

  /** 地址查詢結果中，與 addr 完整相同（正規化後）但寫法不同的公司系統地址（例：60之2號十五樓／60-2號15樓） */
  function addressVariantsFor(addr) {
    const want = String(addr || '').trim();
    const out = [];
    (state.addrOptions || []).forEach((a) => {
      const s = String((a && a.address) || '').trim();
      if (s && s !== want && finSameAddress(s, want) && !out.includes(s)) out.push(s);
    });
    return out.slice(0, 3);
  }

  /** 合併兩次候選查詢結果；同合約編號（沒有編號時同姓名＋起租日）只留一筆 */
  function mergeCandidateRows(list, more) {
    const out = Array.isArray(list) ? list.slice() : [];
    const key = (r) => (r && r.matchNo ? 'no:' + normMatchNo(r.matchNo) : 'nm:' + String((r && r.name) || '') + '|' + String((r && r.leaseStart) || ''));
    const seen = new Set(out.map(key));
    (Array.isArray(more) ? more : []).forEach((r) => {
      const k = key(r);
      if (seen.has(k)) return;
      seen.add(k);
      out.push(r);
    });
    return out;
  }

  async function lookupCompanyByAddress() {
    if (state.addrLooking) return;
    /* ISSUE_GEN（一般宅）等不比對公司系統的大類：不打公司系統查詢 */
    if (!canCompanyCompare(checked('fin-issue'))) return;
    // 包租金流：地址旁必須先選「這次要查哪種約」（新約／舊約）
    if (checked('fin-issue') === ISSUE_PKG && !hideCompanyAddrFields() && !checked('fin-lookup-mode')) {
      setLookupStatus('請先在地址上方選「這次要查哪種約」（新約＝續約／新媒合；舊約＝到期點交／解約）', true);
      $('fin-lookup-mode-wrap')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const address = val('fin-address');
    if (!address) {
      setLookupStatus('請先輸入物件地址或路名', true);
      return;
    }
    if (!token()) {
      setLookupStatus('請先登入工具箱再查公司資料', true);
      return;
    }
    state.addrLooking = true;
    const btn = $('fin-addr-lookup');
    if (btn) btn.disabled = true;
    setLookupStatus('查詢相符地址中…');
    clearAddrPick();
    clearLeasePick();
    state.lookupMatchNo = '';
    try {
      // 12/16：地址欄也可直接輸入合約編號（例：星鴻新北B2M30500295）→ 先用編號查出公司系統上的地址
      let typedAddr = address;
      if (looksLikeMatchNo(address)) {
        setLookupStatus('以合約編號查詢地址中…');
        const hit = await resolveMatchNoAddress(address);
        state.lookupMatchNo = hit.matchNo;
        typedAddr = hit.address;
        const addrEl = $('fin-address');
        if (addrEl) addrEl.value = typedAddr;
      }
      let firstErr = null;
      let addresses = await searchCompanyAddresses(typedAddr).catch((ex) => {
        if (ex && ex.stopHttp) throw ex;
        firstErr = ex;
        return [];
      });
      // 12/16：公司系統寫法不同（十五樓／15樓、60之2號／60-2號）時，完整地址關鍵字會查不到 → 改用路段（到巷／弄）再查，只留完整地址相同的
      if (!addresses.some((a) => finSameAddress(a.address, typedAddr))) {
        const kw = addressSearchKeyword(typedAddr);
        if (kw && kw !== typedAddr) {
          const more = await searchCompanyAddresses(kw).catch((ex) => {
            if (ex && ex.stopHttp) throw ex;
            return [];
          });
          const same = more.filter((a) => finSameAddress(a.address, typedAddr));
          if (same.length) addresses = same.concat(addresses.filter((a) => !same.some((s) => s.address === a.address)));
        }
      }
      if (!addresses.length && firstErr) throw firstErr;
      if (!addresses.length) {
        if (payLookupOptionalActive()) state.payLookupMissed = true;
        setLookupStatus('查無相符地址，請確認關鍵字，或改以人工填寫。', true);
        return;
      }
      renderAddrPick(addresses);
      // 完整地址比對用正規化（十五樓＝15樓、60之2號＝60-2號），不再只去空白
      const exactIdx = addresses.findIndex((a) => finSameAddress(a.address, typedAddr));
      if (addresses.length === 1) {
        setLookupStatus('找到 1 筆地址，已帶入並載入租期');
        selectAddrOption(0);
      } else if (exactIdx >= 0) {
        setLookupStatus('已對到完整地址，載入租期中…');
        selectAddrOption(exactIdx);
      } else {
        setLookupStatus('找到 ' + addresses.length + ' 筆地址，請把物件地址打完整後再查。', true);
      }
    } catch (ex) {
      clearAddrPick();
      clearLeasePick();
      if (payLookupOptionalActive()) state.payLookupMissed = true;
      const msg = ex.message || String(ex);
      setLookupStatus(/查無|失敗|錯誤/.test(msg)
        ? (msg.replace(/。?$/, '') + (/人工/.test(msg) ? '' : '。查不到時請人工填寫。'))
        : msg, true);
    } finally {
      state.addrLooking = false;
      if (btn) btn.disabled = false;
    }
  }

  function sessionUser() {
    try { return window.skyfunAuth?.getUser?.() || {}; } catch (_) { return {}; }
  }

  /* T-150 修正（處長 12/17 00:20）：陳柏勳、賴言甫財會只能看，不在處理名單；後端 fin_report_can_approve_reject 也不加他們（見 supabase/pending-t150-zone-access-20261217） */
  const FIN_HANDLE_NAMES = ['簡為倢', '黃怡婷', '邱奕棋'];

  function normPersonName(s) {
    let t = String(s || '');
    try { t = t.normalize('NFC'); } catch (_) {}
    return t
      .replace(/[\u200B-\u200D\uFEFF\u00A0\u3000]/g, '')
      .replace(/\s+/g, '')
      .trim();
  }

  function looksLikePersonName(s) {
    const n = normPersonName(s);
    return n.length >= 2 && /[\u4e00-\u9fff]/.test(n);
  }

  function storedAuthUser() {
    try {
      const raw = localStorage.getItem('skyfun-toolbox-auth-supabase-v1');
      const s = raw ? JSON.parse(raw) : null;
      return (s && (s.user || s.supabaseUser)) || {};
    } catch (_) { return {}; }
  }

  function sessionNameParts() {
    const u = sessionUser();
    const st = storedAuthUser();
    const su = (u && Object.keys(u).length) ? u : st;
    const src = [su.name, su.displayName, su.fullName, su.username, st.name, st.displayName, st.fullName];
    const out = [];
    src.forEach((x) => {
      const n = normPersonName(x);
      if (n && looksLikePersonName(n) && out.indexOf(n) < 0) out.push(n);
    });
    return out;
  }

  function sessionPersonName() {
    return sessionNameParts()[0] || '';
  }

  function nameMatches(target) {
    const t = normPersonName(target);
    if (!t) return false;
    return sessionNameParts().some((p) => p === t || p.endsWith(t) || p.startsWith(t));
  }

  function sessionTeam() {
    const u = sessionUser();
    const st = storedAuthUser();
    const raw = u.team || u.department || u.dept || u.unit || st.team || '';
    return String(raw || '').replace(/\s+/g, '').trim();
  }

  /** 一鍵下載與處理中／通過／退件：工具箱帳號部門為「財務部」，或名單內三人 */
  function canFinanceHandle() {
    if (FIN_HANDLE_NAMES.some((n) => nameMatches(n))) return true;
    return sessionTeam() === '財務部';
  }

  /** 可切換行政／財會介面的人（測試站前端，不改資料庫） */
  /* 處長 12/14「財會就不要有前台了」：三人預設都改行政介面；切到「財會」只會看到改用後台的提示卡 */
  const DASH_SWITCH_DEFAULTS = { '邱奕棋': 'admin', '簡為倢': 'admin', '黃怡婷': 'admin' };
  const FIN_DASH_VIEW_KEY = 'skyfun-fin-dash-view-by-user';
  const FIN_DASH_VIEW_KEY_OLD = 'skyfun-fin-dash-view-qiu';

  function dashSwitchUser() {
    if (nameMatches('邱奕棋')) return '邱奕棋';
    if (nameMatches('簡為倢')) return '簡為倢';
    if (nameMatches('黃怡婷')) return '黃怡婷';
    return '';
  }

  function canSwitchDashView() {
    return !!dashSwitchUser();
  }

  function defaultDashView(who) {
    return DASH_SWITCH_DEFAULTS[who] === 'admin' ? 'admin' : 'finance';
  }

  function readDashViewMap() {
    try {
      const raw = localStorage.getItem(FIN_DASH_VIEW_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === 'object') ? obj : {};
    } catch (_) { return {}; }
  }

  function dashViewPref() {
    const who = dashSwitchUser();
    if (!who) return '';
    const map = readDashViewMap();
    let v = String(map[who] || '').trim();
    if (!v && who === '邱奕棋') {
      try { v = String(localStorage.getItem(FIN_DASH_VIEW_KEY_OLD) || '').trim(); }
      catch (_) { v = ''; }
    }
    if (v === 'finance' || v === 'admin') return v;
    return defaultDashView(who);
  }

  function setDashViewPref(view) {
    const who = dashSwitchUser();
    if (!who) return;
    const next = view === 'finance' ? 'finance' : 'admin';
    try {
      const map = readDashViewMap();
      map[who] = next;
      localStorage.setItem(FIN_DASH_VIEW_KEY, JSON.stringify(map));
      if (who === '邱奕棋') localStorage.removeItem(FIN_DASH_VIEW_KEY_OLD);
    } catch (_) { /* ignore */ }
  }

  function usesAdminDash() {
    if (!canSwitchDashView()) return false;
    return dashViewPref() === 'admin';
  }

  /** T-195：邱奕棋、黃怡婷在行政介面可看全部案件（資料庫已有全覽權限；本次不動簡為倢） */
  function canViewAllInAdminDash() {
    if (!usesAdminDash()) return false;
    return nameMatches('邱奕棋') || nameMatches('黃怡婷');
  }

  /* ===== T-207 送出防呆：網路瞬斷自動重試 1 次、附件選檔後立即建立記憶體複本 ===== */
  const T207 = { retryDelayMs: 800 };
  const NET_ERR_RE = /Failed to fetch|NetworkError|Load failed/i;
  const NET_ERR_LOOSE_RE = /Failed to fetch|NetworkError|Load failed|network/i;

  /**
   * 是否為「fetch 層」網路瞬斷（請求沒有拿到任何 HTTP 回應）：
   * - TypeError 且訊息含 Failed to fetch／NetworkError／Load failed／network（瀏覽器 fetch 失敗的標準型態）
   * - supabase-js 包裝後的錯誤（postgrest／storage 訊息為「TypeError: Failed to fetch」等）
   * - StorageUnknownError 且底層 originalError 是 fetch 失敗
   * 逾時（「連線逾時」）、HTTP 4xx／5xx、資料庫回的錯誤都「不是」網路瞬斷，不重試。
   */
  function isNetworkError(err) {
    if (!err) return false;
    if (err.finNetworkError === true) return true;
    const name = String(err.name || '');
    const msg = String(err.message || err.error || '');
    if (name === 'TypeError' && NET_ERR_LOOSE_RE.test(msg)) return true;
    if (name === 'StorageUnknownError') {
      const orig = err.originalError || err.cause;
      if (orig && orig !== err && isNetworkError(orig)) return true;
      return NET_ERR_LOOSE_RE.test(msg);
    }
    if (/^Storage/.test(name) && NET_ERR_LOOSE_RE.test(msg)) return true;
    return NET_ERR_RE.test(msg);
  }

  function netSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** 執行 fn(attempt)；第一次是網路瞬斷就等 800ms 再試 1 次（第二次失敗照樣丟出） */
  async function withNetRetry(fn) {
    try {
      return await fn(0);
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      await netSleep(T207.retryDelayMs);
      return fn(1);
    }
  }

  const SUBMIT_STAGES = {
    1: { label: '[步驟 1/3 公司系統核對]', net: '網路連線中斷，已自動重試 1 次仍失敗，請確認網路後再按一次送出（資料不會重複送出）' },
    2: { label: '[步驟 2/3 附件上傳]', net: '網路連線中斷或附件讀取失敗，已自動重試 1 次仍失敗，請確認網路後再按一次送出（資料不會重複送出）' },
    3: { label: '[步驟 3/3 表單送出]', net: '網路連線中斷，已自動重試 1 次仍失敗，請確認網路後再按一次送出（再次送出前會先檢查同地址未結案案件，避免重複送件）' }
  };

  /** 依階段包裝錯誤訊息：網路瞬斷 → 清楚中文；其他錯誤 → 原訊息前加階段標籤 */
  function stageError(stage, err) {
    const st = SUBMIT_STAGES[stage];
    if (err && err.finStage) return err;
    const raw = String((err && err.message) || err || '');
    const out = new Error(isNetworkError(err) ? st.label + ' ' + st.net : st.label + ' ' + (raw || '發生錯誤'));
    out.finStage = stage;
    out.cause = err;
    return out;
  }

  function fileReadFailMsg(name) {
    return '附件「' + String(name || '') + '」讀取失敗，可能是檔案已被移動或修改，請重新選擇檔案';
  }

  function readFileAsArrayBuffer(f) {
    if (f && typeof f.arrayBuffer === 'function') return f.arrayBuffer();
    return new Promise((resolve, reject) => {
      try {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(fr.error || new Error('read failed'));
        fr.readAsArrayBuffer(f);
      } catch (ex) {
        reject(ex);
      }
    });
  }

  /** 把使用者選的 File 讀進記憶體，建立獨立的 File 複本（保留 name、type、lastModified） */
  async function copyFileToMemory(f) {
    const buf = await readFileAsArrayBuffer(f);
    const opts = { type: f.type || '', lastModified: Number(f.lastModified) || Date.now() };
    try {
      return new File([buf], f.name, opts);
    } catch (_) {
      const b = new Blob([buf], { type: opts.type });
      try {
        Object.defineProperty(b, 'name', { value: f.name });
        Object.defineProperty(b, 'lastModified', { value: opts.lastModified });
      } catch (_e) { /* ignore */ }
      return b;
    }
  }

  /** 讀檔進行中的工作（送出前要等完成，避免選完立刻按送出漏檔） */
  const pendingFileCopies = new Set();
  function trackFileCopy(job) {
    pendingFileCopies.add(job);
    const done = () => { pendingFileCopies.delete(job); };
    job.then(done, done);
    return job;
  }
  async function waitFileCopies() {
    while (pendingFileCopies.size) {
      await Promise.all(Array.from(pendingFileCopies).map((j) => j.catch(() => {})));
    }
  }

  /** files → { copies, failed }（failed 為讀取失敗的檔名，順序與原選檔相同） */
  async function copyPickedFiles(files) {
    const settled = await Promise.all(files.map((f) => copyFileToMemory(f).then(
      (copy) => ({ ok: true, copy, f }),
      () => ({ ok: false, f })
    )));
    return {
      copies: settled.filter((r) => r.ok).map((r) => r.copy),
      failed: settled.filter((r) => !r.ok).map((r) => String((r.f && r.f.name) || ''))
    };
  }

  /** 同一路徑重傳時，Storage 回「已存在」 */
  function isDuplicateUploadError(error) {
    if (!error) return false;
    const code = String(error.statusCode || error.status || '');
    const msg = String(error.message || error.error || '');
    return code === '409' || /already exists|duplicate/i.test(msg);
  }

  async function storageUploadOnce(sb, bucket, path, file, opts) {
    if (isCsReadonly()) return { error: new Error(FIN_CS_READONLY_MSG), thrown: true };
    try {
      const res = await sb.storage.from(bucket).upload(path, file, opts);
      return res || {};
    } catch (ex) {
      return { error: ex, thrown: true };
    }
  }

  /**
   * 上傳到 Storage（supabase-js 失敗通常不 throw，而是回 { error }）：
   * 第一次是網路瞬斷 → 等 800ms 用「同一路徑」重傳 1 次。
   * 重傳回 already exists／Duplicate：路徑是 fin_report_prepare_upload 每次產生的唯一路徑，只有本次上傳會用到，
   * 且 Storage 物件只有完整上傳成功才會存在 → 代表第一次其實已寫入成功，視為成功（不換路徑、不重複上傳）。
   * 回傳 null 表示成功；否則回傳 error 物件（finNetworkError 標記網路瞬斷）。
   */
  async function storageUploadWithRetry(sb, bucket, path, file, opts) {
    const first = await storageUploadOnce(sb, bucket, path, file, opts);
    if (!first.error) return null;
    if (!isNetworkError(first.error)) return first.error;
    await netSleep(T207.retryDelayMs);
    const second = await storageUploadOnce(sb, bucket, path, file, opts);
    if (!second.error) return null;
    if (isDuplicateUploadError(second.error)) return null;
    if (isNetworkError(second.error)) {
      const e = new Error(String(second.error.message || 'Failed to fetch'));
      e.finNetworkError = true;
      e.originalError = second.error;
      return e;
    }
    return second.error;
  }

  function sbClient() {
    const c = window.SKYFUN_SUPABASE || {};
    if (!window.supabase || !c.url || !(c.anonKey || c.anon_key)) return null;
    /* T-207：全站共用單一 client；舊版 supabase-config.js 沒有 getSkyfunSupabase 時 fallback */
    return (typeof window.getSkyfunSupabase === 'function' ? window.getSkyfunSupabase() : null) || window.supabase.createClient(c.url, c.anonKey || c.anon_key); /* T-207 fallback */
  }

  async function rpc(name, args) {
    if (!window.skyfunAuth?.rpc) throw new Error('請先登入工具箱');
    assertNotCsReadonly();
    return window.skyfunAuth.rpc(name, args);
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fileExt(name, type) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    if (m && OK_EXT.includes(m[1])) return m[1];
    if (/pdf/.test(type || '')) return 'pdf';
    if (/jpeg/.test(type || '')) return 'jpg';
    if (/png/.test(type || '')) return 'png';
    if (/gif/.test(type || '')) return 'gif';
    if (/webp/.test(type || '')) return 'webp';
    return '';
  }

  function isImageExt(ext) { return IMAGE_EXT.includes(String(ext || '').toLowerCase()); }

  function setMsg(text, kind) {
    const el = $('fin-form-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hr-msg' + (kind ? ' is-' + kind : '');
  }

  function officeOptionsHtml(selected) {
    const sel = String(selected || '');
    return '<option value="">請選擇</option>' +
      OFFICES.map((o) => `<option value="${esc(o)}"${o === sel ? ' selected' : ''}>${esc(o)}</option>`).join('') +
      '<option value="其他"' + (sel === '其他' ? ' selected' : '') + '>其他</option>';
  }

  function fillOffice() {
    const el = $('fin-office');
    if (!el) return;
    if (!el.options.length) el.innerHTML = officeOptionsHtml('');
    const u = sessionUser();
    const name = String(u.name || u.displayName || '').trim();
    // 帳號單位若寫「新北二處」統一成「北二處」（處長 12/08）；北三處在財會名單仍是獨立選項，不動
    let team = String(u.team || '').trim();
    if (team === '新北二處') team = '北二處';
    if (name && $('fin-full-name') && !$('fin-full-name').value) $('fin-full-name').value = name;
    /* T-281：客服送件預設「客服部」，仍可改選案件實際所屬的既有營業處 */
    if (isCsSubmitEnabled() && !el.value && OFFICES.includes('客服部')) {
      el.value = '客服部';
    } else if (team && !el.value) {
      if (OFFICES.includes(team)) el.value = team;
      else {
        el.value = '其他';
        if ($('fin-office-other')) $('fin-office-other').value = team;
      }
    }
    syncOther();
  }

  function syncOther() {
    const wrap = $('fin-office-other-wrap');
    if (wrap) wrap.hidden = ($('fin-office')?.value || '') !== '其他';
  }

  function checked(name) {
    return document.querySelector('#page-finance input[name="' + name + '"]:checked')?.value || '';
  }

  function val(id) { return ($(id)?.value || '').trim(); }
  /** 金額欄位：去掉千分位逗號（半形／全形）與空白，例如「12,000」→「12000」 */
  function amountDigits(v) { return String(v == null ? '' : v).replace(/[,，\s]/g, ''); }

  function syncDepositOptions(pkgItem) {
    const allowed = DEPOSIT_BY_PKG[pkgItem] || null;
    document.querySelectorAll('#page-finance [data-fin-deposit]').forEach((lab) => {
      const key = lab.getAttribute('data-fin-deposit');
      const show = Array.isArray(allowed) && allowed.includes(key);
      lab.hidden = !show;
      if (!show) {
        const input = lab.querySelector('input[type="radio"]');
        if (input?.checked) input.checked = false;
      }
    });
  }

  function clearFields(root) {
    if (state.restoring) return;
    if (!root) return;
    root.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach((el) => {
      if (el.name === 'fin-receivable') return; // 入應收已在檢核表選定，關閉區塊時不可清掉
      if (el.checked) el.checked = false;
    });
    root.querySelectorAll('input:not([type="radio"]):not([type="checkbox"]):not([type="file"]), select, textarea').forEach((el) => {
      if (el.value) el.value = '';
    });
  }

  function progressOf(row) {
    const st = String(row.status || 'submitted');
    if (st === 'rejected') return { cls: 'is-back', text: '已退回' };
    if (st === 'closed') return { cls: 'is-done', text: '已結案' };
    if (st === 'processing') return { cls: 'is-doing', text: '處理中' };
    if (st === 'resubmitted') return { cls: 'is-wait', text: '已補件・待處理' };
    return { cls: 'is-wait', text: '待處理' };
  }

  function fmtMineWhen(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function mapFinanceInboxRow(r) {
    const p = (r && r.payload && typeof r.payload === 'object') ? r.payload : {};
    return {
      id: r.id,
      createdAt: r.createdAt != null && r.createdAt !== '' ? r.createdAt : (r.created_at != null ? r.created_at : r.createdAt),
      issueType: r.issueType,
      status: r.status || 'submitted',
      rejectReason: r.rejectReason || '',
      reviewNote: String(r.reviewNote || r.approveNote || '').trim(),
      handledAt: r.handledAt || null,
      /* T-279 出帳完成日：伺服器回 'YYYY-MM-DD' 字串；舊件／資料庫未更新時沒有這個欄位 → '' */
      expectedPayDate: typeof r.expectedPayDate === 'string' ? r.expectedPayDate.trim() : '',
      rejectedAt: r.rejectedAt || null,
      rejectedBy: String(r.rejectedBy || '').trim(),
      payload: p,
      files: Array.isArray(r.files) ? r.files : [],
      financeFiles: Array.isArray(r.financeFiles) ? r.financeFiles : [],
      address: String(p.address || p.clientInfo || '').trim(),
      item: String(
        p.pkgItem || p.payItem || p.collectItem || p.suppItem || p.genItem || p.officeItem || ''
      ).trim(),
      userName: String(r.userName || r.fullName || '').trim(),
      fullName: String(r.fullName || r.userName || '').trim(),
      office: String(r.office || '').trim(),
      viaProxy: !!r.viaProxy,
      viaArea: !!r.viaArea,
      viaMember: !!r.viaMember,
      viaOffice: !!r.viaOffice,
      inArea: r.inArea === undefined ? undefined : !!r.inArea,
      caseArea: String(r.caseArea || '').trim(),
      canHandle: !!r.canHandle
    };
  }

  /** 行政小組長：檢視範圍篩選（全部／管轄地區／組員／代理對象／我填的）。伺服器沒回 inArea 時（舊版 RPC）管轄地區退回用 viaArea */
  const LEADER_SCOPES = [
    { key: 'all', label: '全部' },
    { key: 'area', label: '管轄地區' },
    { key: 'member', label: '組員' },
    { key: 'proxy', label: '代理對象' },
    { key: 'own', label: '我填的' }
  ];

  function leaderScopeMatch(r, key) {
    if (!r || key === 'all' || !key) return true;
    if (key === 'area') return r.inArea === undefined ? !!r.viaArea : !!r.inArea;
    if (key === 'member') return !!r.viaMember;
    if (key === 'proxy') return !!r.viaProxy;
    if (key === 'own') return !r.viaMember && !r.viaProxy && !r.viaArea && !r.viaOffice;
    return true;
  }

  function refilterMine() {
    const full = Array.isArray(state.mineFull) ? state.mineFull : null;
    if (!full) return;
    const key = state.leaderHandle ? (state.leaderScope || 'all') : 'all';
    state.mine = key === 'all' ? full.slice() : full.filter((r) => leaderScopeMatch(r, key));
  }

  function renderLeaderScopeBar() {
    let bar = $('fin-leader-scope-bar');
    const host = $('fin-dash-view-bar');
    if (!state.leaderHandle || !Array.isArray(state.mineFull)) {
      if (bar) { bar.hidden = true; bar.innerHTML = ''; }
      return;
    }
    if (!bar) {
      if (!host || !host.parentNode) return;
      bar = document.createElement('div');
      bar.id = 'fin-leader-scope-bar';
      bar.className = 'fin-leader-scope-bar';
      host.parentNode.insertBefore(bar, host.nextSibling);
    }
    const cur = state.leaderScope || 'all';
    const chips = LEADER_SCOPES
      .map((sc) => {
        const n = state.mineFull.filter((r) => leaderScopeMatch(r, sc.key)).length;
        if (sc.key === 'proxy' && !n) return '';
        return '<button type="button" class="fin-leader-chip' + (cur === sc.key ? ' is-on' : '') +
          '" data-fin-leader-scope="' + sc.key + '" aria-pressed="' + (cur === sc.key ? 'true' : 'false') + '">' +
          esc(sc.label) + '<b>' + n + '</b></button>';
      }).join('');
    const areas = Array.isArray(state.leaderAreas) && state.leaderAreas.length ? state.leaderAreas.join('、') : '';
    bar.hidden = false;
    bar.innerHTML =
      '<span class="fin-leader-scope-lab">檢視範圍</span>' + chips +
      '<p class="fin-leader-scope-hint">' +
      (areas ? '你的管轄地區：<strong>' + esc(areas) + '</strong>（依案件地址的縣市；商辦部案件不列入）。' : '') +
      '只會顯示你負責的範圍：管轄地區、組員、代理對象與你自己填的案件。</p>';
  }

  function finPayloadOrder(issueType) {
    let order = FIN_PAYLOAD_ORDER;
    /* 商辦部的押金是合約資訊欄位，排在租金總額後面，不要跟社宅押金一起出現在最上面 */
    if (String(issueType || '') === '商辦部') {
      order = FIN_PAYLOAD_ORDER.filter((k) => k !== 'deposit');
      const at = order.indexOf('rentTotal');
      order = at >= 0 ? order.slice(0, at + 1).concat('deposit', order.slice(at + 1)) : order.concat('deposit');
    }
    return order;
  }

  function finPayloadEntries(p, issueType) {
    p = p || {};
    const seen = new Set();
    /* 明細不顯示租期起迄：已有包租／轉租起迄即可；比對物件另渲染 */
    const hide = new Set(['leaseStart', 'leaseEnd', 'leasePick', 'companyCompare'].concat(STOP_PAUSE_KEYS, BACKOFFICE_PAYLOAD_KEYS));
    const out = [];
    const order = finPayloadOrder(issueType);
    function push(k) {
      /* 緊急聯絡人：emergency* 扁平欄位不逐欄列英文 key，合成一行「1. 姓名（關係）電話；2. …」 */
      if (k === 'emergencyContacts') {
        if (seen.has(k)) return;
        seen.add(k);
        const s = emergencySummary(p);
        if (s) out.push({ key: k, label: payloadFieldLabel(k), value: s });
        return;
      }
      if (EMERGENCY_KEY_RE.test(k)) return;
      if (hide.has(k) || seen.has(k) || !Object.prototype.hasOwnProperty.call(p, k)) return;
      seen.add(k);
      let v = p[k];
      if (v == null || v === '') return;
      if (typeof v === 'boolean') v = v ? '是' : '否';
      if (Array.isArray(v)) {
        /* 只顯示字串／數字項目，避免 [object Object]（例如 editHistory） */
        const items = v.filter((x) => typeof x === 'string' || typeof x === 'number');
        if (!items.length) return;
        v = items.join('、');
      } else if (typeof v === 'object') {
        return;
      } else {
        v = String(v);
      }
      if (k === 'officeItem') v = officeItemDisplay(v);
      out.push({ key: k, label: payloadFieldLabel(k), value: v });
    }
    order.forEach(push);
    Object.keys(p).forEach(push);
    return out;
  }

  function renderCompanyCompareHtml(cmp) {
    if (!cmp || typeof cmp !== 'object') return '';
    /* 略過比對（skipped）：顯示略過原因（T-155 起寫 skippedReason；舊件沒有就沿用舊文字） */
    if (cmp.skipped === true || String(cmp.skipped) === 'true') {
      const why = String(cmp.skippedReason || '').trim() || '退匯免查公司系統';
      return '<div class="fin-cmp-dual fin-cmp-skipped"><span class="fin-case-files-title">公司系統比對</span>' +
        '<span class="fin-cmp-summary">' + esc(why) + '</span></div>';
    }
    const fields = cmp.fields && typeof cmp.fields === 'object' ? cmp.fields : {};
    const keys = Object.keys(fields);
    if (!keys.length) return '';
    const rows = keys.map((key) => {
      const f = fields[key] || {};
      const label = payloadFieldLabel(key);
      const flag = f.override
        ? '<span class="fin-cmp-tag is-fix">系統有誤</span>'
        : (f.ok ? '<span class="fin-cmp-tag is-ok">相符</span>' : '<span class="fin-cmp-tag is-bad">不符</span>');
      const note = f.override && f.overrideNote
        ? '<div class="fin-cmp-dual-note">說明：' + esc(f.overrideNote) + '</div>'
        : '';
      return '<div class="fin-cmp-dual-row">' +
        '<div class="fin-cmp-dual-head"><span class="fin-case-k">' + esc(label) + '</span>' + flag + '</div>' +
        '<div class="fin-cmp-dual-vals">' +
        '<div><em>申請人</em> ' + esc(f.user || '—') + '</div>' +
        '<div><em>公司系統</em> ' + esc(f.companyDisplay || f.company || '（無資料）') + '</div>' +
        '</div>' + note + '</div>';
    }).join('');
    const meta = [
      cmp.comparedAt ? ('比對時間：' + (() => { try { return new Date(cmp.comparedAt).toLocaleString('zh-TW', { hour12: false }); } catch (_) { return cmp.comparedAt; } })()) : '',
      cmp.comparedBy ? ('操作人：' + cmp.comparedBy) : '',
      cmp.systemDataPendingFix ? '標記：系統資料待更正' : ''
    ].filter(Boolean).join('｜');
    const summary = companyCompareSummary(cmp);
    const sumCls = /不符|待更正/.test(summary) ? ' is-bad' : '';
    return '<details class="fin-cmp-dual">' +
      '<summary class="fin-cmp-toggle">' +
      '<span class="fin-case-files-title">公司系統比對</span>' +
      '<span class="fin-cmp-summary' + sumCls + '">' + esc(summary) + '</span>' +
      '<span class="fin-cmp-caret"></span>' +
      '</summary>' +
      (meta ? '<p class="fin-cmp-dual-meta">' + esc(meta) + '</p>' : '') +
      rows + '</details>';
  }

  function companyCompareSummary(cmp) {
    const fields = (cmp && cmp.fields && typeof cmp.fields === 'object') ? cmp.fields : {};
    const keys = Object.keys(fields);
    const total = keys.length;
    if (!total) return '無比對欄位';
    let ok = 0, bad = 0, fix = 0;
    keys.forEach((key) => {
      const f = fields[key] || {};
      if (f.override) fix += 1;
      else if (f.ok) ok += 1;
      else bad += 1;
    });
    if (bad === 0 && fix === 0) return '全部相符 ' + ok + '/' + total;
    const parts = [];
    if (bad) parts.push('不符 ' + bad);
    if (fix) parts.push('系統待更正 ' + fix);
    if (ok) parts.push('相符 ' + ok);
    return parts.join('／') + '（共 ' + total + ' 項）';
  }

  /** T-279：已結案且有日期才回傳「YYYY/MM/DD」（字串直接切，不經 Date／時區）；舊結案件沒有日期 → '' 不顯示 */
  function payDateDisplay(r) {
    if (!r || String(r.status || '') !== 'closed') return '';
    const api = window.FinPayDate;
    if (api && typeof api.format === 'function') return api.format(r.expectedPayDate);
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(r.expectedPayDate || ''));
    return m ? (m[1] + '/' + m[2] + '/' + m[3]) : '';
  }

  function renderCasePayloadHtml(r) {
    const payDate = payDateDisplay(r);
    const rows = (payDate ? [{ key: 'expectedPayDate', label: '出帳完成日', value: payDate }] : [])
      .concat(finPayloadEntries(r.payload, r.issueType));
    const fields = rows.length
      ? '<div class="fin-case-dl">' + rows.map((row) =>
          '<div class="fin-case-dl-row"><span class="fin-case-k">' + esc(row.label) + '</span>' +
          '<span class="fin-case-v">' + esc(row.value) + '</span></div>'
        ).join('') + '</div>'
      : '<p class="fin-detail-empty">無欄位資料</p>';
    const cmpHtml = renderCompanyCompareHtml(r.payload && r.payload.companyCompare);
    const files = Array.isArray(r.files) ? r.files : [];
    const fileHtml = files.length
      ? '<div class="fin-case-atts">' + files.map((f) =>
          '<a class="fin-case-att" href="' + esc(r2Read(f.url || '')) + '" target="_blank" rel="noopener">' +
          esc(f.name || '附件') + '</a>'
        ).join('') + '</div>'
      : '<p class="fin-detail-empty">無附件</p>';
    return '<div class="fin-case-body">' +
      '<div class="fin-case-fields">' + fields + cmpHtml + '</div>' +
      '<div class="fin-case-files"><div class="fin-case-files-title">附件</div>' + fileHtml + '</div>' +
      '</div>' + caseHistorySlotHtml(r);
  }

  /* T-126（為倢 12/30）案件歷程：明細展開時才放佔位，插進 DOM 後才讀該案歷程（不對列表每列發請求） */
  const finHistRows = new Map();
  let finHistQueued = false;
  function caseHistorySlotHtml(r) {
    if (!r || r.id == null || !window.FinHistory) return '';
    finHistRows.set(String(r.id), r);
    if (!finHistQueued) {
      finHistQueued = true;
      setTimeout(mountCaseHistories, 0);
    }
    return '<div class="fin-case-history" data-fin-hist="' + esc(r.id) + '"></div>';
  }
  /* 重新載入清單、登出／換使用者時清掉歷程快取（同一份清單的重新渲染仍共用快取） */
  function clearFinHistCache() {
    try { window.FinHistory?.clearCache?.(); } catch (_) { /* ignore */ }
  }
  function mountCaseHistories() {
    finHistQueued = false;
    const api = window.FinHistory;
    if (!api) return;
    document.querySelectorAll('.fin-case-history[data-fin-hist]:not([data-fhist-on])').forEach((slot) => {
      const id = String(slot.getAttribute('data-fin-hist') || '');
      const row = finHistRows.get(id) || null;
      try {
        api.mount(slot, {
          id,
          scope: 'front',
          status: row ? String(row.status || '') : '',
          row,
          load: () => rpc('fin_report_history_list', { p_token: token(), p_id: Number(id) })
        });
      } catch (_) { /* 歷程失敗不影響明細 */ }
    });
  }

  function finStatusBucket(st) {
    const s = String(st || 'submitted');
    if (s === 'processing') return 'doing';
    if (s === 'closed') return 'done';
    if (s === 'rejected') return 'back';
    return 'wait';
  }

  /* ===== 財會介面：區域篩選（依物件地址開頭縣市；只在財會介面套用） ===== */
  const FIN_REGION_OTHER = '其他';
  /* 舊縣名（合併升格前）對應到現行區域 */
  const FIN_REGION_LEGACY = { '台北縣': '新北', '桃園縣': '桃園', '台中縣': '台中', '台南縣': '台南', '高雄縣': '高雄' };

  function finRegionLabelOfCity(city) {
    if (city === '新竹市' || city === '新竹縣') return '新竹';
    if (city === '嘉義市' || city === '嘉義縣') return '嘉義';
    return String(city || '').replace(/[市縣]$/, '');
  }

  const FIN_REGION_ORDER = CITY_ORDER.map(finRegionLabelOfCity)
    .filter((label, i, arr) => arr.indexOf(label) === i);

  /** 只看地址「開頭」：可有郵遞區號與「台灣／臺灣」前綴；中段出現縣市不算 */
  function finRegionOfAddress(address) {
    let s = String(address || '').normalize('NFKC').replace(/\s+/g, '').replace(/臺/g, '台');
    if (!s) return FIN_REGION_OTHER;
    s = s.replace(/^\d{3}(?:-?\d{2,3})?/, '');
    s = s.replace(/^台灣(?:省)?/, '');
    s = s.replace(/^\d{3}(?:-?\d{2,3})?/, '');
    const city = CITY_ORDER.find((c) => s.startsWith(c));
    if (city) return finRegionLabelOfCity(city);
    const legacy = Object.keys(FIN_REGION_LEGACY).find((c) => s.startsWith(c));
    if (legacy) return FIN_REGION_LEGACY[legacy];
    return FIN_REGION_OTHER;
  }

  function finRowRegion(r) {
    return finRegionOfAddress(r && r.address);
  }

  function finRegionActive() {
    if (!isFinanceDash()) return 'all';
    return state.finRegion && state.finRegion !== 'all' ? state.finRegion : 'all';
  }

  /* ===== 財會介面：月份篩選（依案件建立時間，台北時間 YYYY/MM；無效時間歸「其他」） ===== */
  const FIN_MONTH_OTHER = '其他';
  let finMonthFmt = null;

  function finMonthOfIso(iso) {
    if (iso == null || iso === '') return FIN_MONTH_OTHER;
    try {
      const d = iso instanceof Date ? iso : new Date(iso);
      if (Number.isNaN(d.getTime())) return FIN_MONTH_OTHER;
      if (!finMonthFmt) {
        finMonthFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit' });
      }
      const parts = finMonthFmt.formatToParts(d);
      const y = (parts.find((x) => x.type === 'year') || {}).value;
      const m = (parts.find((x) => x.type === 'month') || {}).value;
      if (!/^\d{4}$/.test(String(y || '')) || !/^\d{2}$/.test(String(m || ''))) return FIN_MONTH_OTHER;
      return y + '/' + m;
    } catch (_) {
      return FIN_MONTH_OTHER;
    }
  }

  function finRowMonth(r) {
    if (!r) return FIN_MONTH_OTHER;
    const iso = (r.createdAt != null && r.createdAt !== '') ? r.createdAt : r.created_at;
    return finMonthOfIso(iso);
  }

  /** 處長 12/15：月份膠囊顯示「2026年12月」；值（data-fin-month）仍是 2026/12，「其他」照舊 */
  function finMonthLabel(key) {
    const m = /^(\d{4})\/(\d{2})$/.exec(String(key || ''));
    return m ? (m[1] + '年' + m[2] + '月') : String(key || '');
  }

  function finMonthActive() {
    if (!isFinanceDash()) return 'all';
    return state.finMonth && state.finMonth !== 'all' ? state.finMonth : 'all';
  }

  function filterRowsByRegion(rows, region) {
    if (!region || region === 'all') return rows;
    return rows.filter((r) => finRowRegion(r) === region);
  }

  function filterRowsByMonth(rows, month) {
    if (!month || month === 'all') return rows;
    return rows.filter((r) => finRowMonth(r) === month);
  }

  /** 儀表板資料來源：state.mine（含小組長檢視範圍），財會介面再套用區域與月份（交集） */
  function dashBaseRows() {
    const rows = state.mine || [];
    const region = finRegionActive();
    const month = finMonthActive();
    if (region === 'all' && month === 'all') return rows;
    return filterRowsByMonth(filterRowsByRegion(rows, region), month);
  }

  function renderFinRegionBar() {
    let bar = $('fin-region-bar');
    const gauges = $('fin-gauges');
    if (!isFinanceDash() || !token()) {
      if (bar) { bar.hidden = true; bar.innerHTML = ''; }
      return;
    }
    if (!bar) {
      if (!gauges || !gauges.parentNode) return;
      bar = document.createElement('div');
      bar.id = 'fin-region-bar';
      bar.className = 'fin-region-bar';
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', '區域篩選');
      gauges.parentNode.insertBefore(bar, gauges);
    }
    const allRows = state.mine || [];
    /* 列出哪些膠囊：依全部案件；件數：依目前月份篩選（不套搜尋） */
    const present = {};
    allRows.forEach((r) => { present[finRowRegion(r)] = true; });
    const keys = FIN_REGION_ORDER.filter((k) => present[k]);
    if (present[FIN_REGION_OTHER]) keys.push(FIN_REGION_OTHER);
    let cur = state.finRegion || 'all';
    if (cur !== 'all' && !keys.includes(cur)) {
      cur = 'all';
      state.finRegion = 'all';
    }
    const rows = filterRowsByMonth(allRows, finMonthActive());
    const counts = {};
    rows.forEach((r) => {
      const k = finRowRegion(r);
      counts[k] = (counts[k] || 0) + 1;
    });
    const chip = (key, label, n) =>
      '<button type="button" class="fin-region-chip' + (cur === key ? ' is-on' : '') +
      '" data-fin-region="' + esc(key) + '" aria-pressed="' + (cur === key ? 'true' : 'false') + '">' +
      esc(label) + '<b>' + n + '</b></button>';
    bar.hidden = false;
    bar.innerHTML =
      '<span class="fin-region-lab">區域</span>' +
      '<div class="fin-region-chips">' +
        chip('all', '全部', rows.length) +
        keys.map((k) => chip(k, k, counts[k] || 0)).join('') +
      '</div>';
  }

  /** 月份列：放在區域列正下方；樣式沿用區域列 class */
  function renderFinMonthBar() {
    let bar = $('fin-month-bar');
    const gauges = $('fin-gauges');
    if (!isFinanceDash() || !token()) {
      if (bar) { bar.hidden = true; bar.innerHTML = ''; }
      return;
    }
    if (!bar) {
      if (!gauges || !gauges.parentNode) return;
      bar = document.createElement('div');
      bar.id = 'fin-month-bar';
      bar.className = 'fin-region-bar fin-month-bar';
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', '月份篩選');
    }
    /* 確保位置：區域列正下方、#fin-gauges 之前 */
    const regionBar = $('fin-region-bar');
    if (regionBar && regionBar.parentNode) {
      if (regionBar.nextSibling !== bar) regionBar.parentNode.insertBefore(bar, regionBar.nextSibling);
    } else if (gauges && gauges.parentNode && gauges.previousSibling !== bar) {
      gauges.parentNode.insertBefore(bar, gauges);
    }
    const allRows = state.mine || [];
    /* 列出哪些膠囊：依全部案件；件數：依目前區域篩選（不套搜尋） */
    const present = {};
    allRows.forEach((r) => { present[finRowMonth(r)] = true; });
    const keys = Object.keys(present).filter((k) => k !== FIN_MONTH_OTHER).sort().reverse();
    if (present[FIN_MONTH_OTHER]) keys.push(FIN_MONTH_OTHER);
    let cur = state.finMonth || 'all';
    if (cur !== 'all' && !keys.includes(cur)) {
      cur = 'all';
      state.finMonth = 'all';
    }
    const rows = filterRowsByRegion(allRows, finRegionActive());
    const counts = {};
    rows.forEach((r) => {
      const k = finRowMonth(r);
      counts[k] = (counts[k] || 0) + 1;
    });
    const chip = (key, label, n) =>
      '<button type="button" class="fin-region-chip' + (cur === key ? ' is-on' : '') +
      '" data-fin-month="' + esc(key) + '" aria-pressed="' + (cur === key ? 'true' : 'false') + '">' +
      esc(label) + '<b>' + n + '件</b></button>';
    bar.hidden = false;
    bar.innerHTML =
      '<span class="fin-region-lab">月份</span>' +
      '<div class="fin-region-chips">' +
        chip('all', '全部', rows.length) +
        keys.map((k) => chip(k, finMonthLabel(k), counts[k] || 0)).join('') +
      '</div>';
  }

  function rowsByKey(key) {
    const rows = dashBaseRows();
    if (!key || key === 'all') return rows.slice();
    return rows.filter((r) => finStatusBucket(r.status) === key);
  }

  function rowsByIssue(issueType, statusKey) {
    let rows = dashBaseRows();
    if (issueType) rows = rows.filter((r) => String(r.issueType || '') === issueType);
    if (statusKey && statusKey !== 'all') {
      rows = rows.filter((r) => finStatusBucket(r.status) === statusKey);
    }
    return rows;
  }

  function isFinanceDash() {
    if (usesAdminDash()) return false;
    return canFinanceHandle();
  }

  /** 儀表板列：行政／財會兩個介面都分開「待處理」（submitted／resubmitted）與「處理中」（processing）；暫存另由本機草稿處理 */
  function dashRowsByKey(key) {
    if (key === 'draft') return [];
    return rowsByKey(key);
  }

  function dashRowsByIssue(issueType, statusKey) {
    return rowsByIssue(issueType, statusKey);
  }

  function issueShort(type) {
    const hit = ISSUE_META.find((m) => m.type === type);
    return hit ? hit.short : String(type || '其他');
  }

  function matchFinSearch(r, qRaw) {
    const q = String(qRaw || '').trim().toLowerCase();
    if (!q) return true;
    const tokens = q.split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;
    const sp = stopPauseInfo(r);
    const client = caseClientDisplay(r);
    const hay = [r.address, client !== r.address ? client : '', r.item, caseItemDisplay(r), r.userName, r.issueType, r.status, r.rejectReason,
      r.office, rowCaseArea(r), sp ? '已暫停止付 暫停止付 ' + sp.by + ' ' + sp.reason : '']
      .map((x) => String(x || '')).join(' ').toLowerCase();
    return tokens.every((t) => hay.includes(t));
  }

  function normalizeRejectReason(s) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return t || '未填原因';
  }

  function applyErrReasonFilter(rows) {
    const f = String(state.errReasonFilter || '').trim();
    if (!f) return rows || [];
    return (rows || []).filter((r) => normalizeRejectReason(r.rejectReason) === f);
  }

  function applyFinSearch(rows) {
    const searched = (rows || []).filter((r) => matchFinSearch(r, state.search));
    return applyErrReasonFilter(searched);
  }

  function countErrPairs(rows, keyFn) {
    const map = new Map();
    (rows || []).forEach((r) => {
      const k = String(keyFn(r) || '').trim() || '其他';
      map.set(k, (map.get(k) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'zh-Hant'));
  }

  function buildErrAnalysis(rows) {
    const back = (rows || []).filter((r) => finStatusBucket(r.status) === 'back');
    const total = back.length;
    const byReason = countErrPairs(back, (r) => normalizeRejectReason(r.rejectReason));
    const byIssue = countErrPairs(back, (r) => issueShort(r.issueType));
    const byItem = countErrPairs(back, (r) => {
      const d = caseItemDisplay(r) || String(r.item || '').trim();
      return d || '';
    }).filter(([name]) => !!name);
    return {
      total: total,
      byReason: byReason,
      byIssue: byIssue,
      byItem: byItem,
      topReason: byReason[0] || null,
      topIssue: byIssue[0] || null
    };
  }

  const FIN_ERR_PIE_COLORS = [
    '#e11d48', '#f59e0b', '#0ea5e9', '#14b8a6', '#a855f7',
    '#f43f5e', '#22c55e', '#f97316', '#64748b', '#ec4899'
  ];

  function finErrRankTableHtml(title, note, pairs, total, opts) {
    const o = opts || {};
    const clickable = !!o.clickable;
    const pkgShort = issueShort(ISSUE_PKG);
    if (!pairs.length) {
      return '<section class="fin-err-card">' +
        '<h5 class="fin-err-card-title">' + esc(title) + (note ? '<small>' + esc(note) + '</small>' : '') + '</h5>' +
        '<p class="fin-err-empty">尚無資料</p></section>';
    }
    const top = pairs[0][1] || 1;
    const cur = String(state.errReasonFilter || '');
    const rows = pairs.slice(0, 12).map(([name, n], i) => {
      const pct = total ? ((n / total) * 100).toFixed(1) + '%' : '—';
      const isPkg = name === pkgShort || String(name).indexOf('社宅包租金流') === 0;
      const isOn = clickable && cur && cur === name;
      const cls = [
        i < 3 ? 'is-top' : '',
        isPkg ? 'is-pkg' : '',
        isOn ? 'is-on' : ''
      ].filter(Boolean).join(' ');
      const attr = clickable
        ? (' data-fin-err-reason="' + esc(name) + '" title="點此查看此退件原因的案件"')
        : '';
      return '<tr class="' + cls + '"' + attr + '>' +
        '<td class="num">' + (i + 1) + '</td>' +
        '<td><span class="fin-err-name" title="' + esc(name) + '">' + esc(name) + '</span></td>' +
        '<td class="num"><b>' + n + '</b></td>' +
        '<td class="num">' + pct + '</td>' +
        '<td><div class="fin-err-bar" aria-hidden="true"><span style="width:' + ((n / top) * 100) + '%"></span></div></td>' +
        '</tr>';
    }).join('');
    return '<section class="fin-err-card' + (o.pkgCard ? ' fin-err-card--pkg' : '') + '">' +
      '<h5 class="fin-err-card-title">' + esc(title) + (note ? '<small>' + esc(note) + '</small>' : '') + '</h5>' +
      '<div class="fin-err-table-wrap"><table class="fin-err-table">' +
      '<thead><tr><th class="num">#</th><th>名稱</th><th class="num">件數</th><th class="num">占比</th><th>分布</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div></section>';
  }

  /** 儀表板：退件原因圓餅＋摘要（對齊實登錯誤排行） */
  function finErrReasonPieHtml(pairs, total) {
    const CH = window.AdminPointsCharts;
    const list = Array.isArray(pairs) ? pairs : [];
    if (!CH?.pie || !total || !list.length) return '';
    const maxSlice = 8;
    const head = list.slice(0, maxSlice);
    const shown = head.reduce((s, p) => s + (p[1] || 0), 0);
    const parts = head.map(([label, value], i) => ({
      label,
      value,
      color: FIN_ERR_PIE_COLORS[i % FIN_ERR_PIE_COLORS.length],
      filterable: true
    }));
    if (list.length > maxSlice && total > shown) {
      parts.push({
        label: '其他',
        value: total - shown,
        color: '#94a3b8',
        filterable: false
      });
    }
    const top = parts[0];
    if (!top) return '';
    const pct = (n) => ((n / total) * 100).toFixed(1) + '%';
    const cur = String(state.errReasonFilter || '');
    const rows = Math.ceil(parts.length / 2);
    return '<div class="fin-err-gpie apt-gpie">' +
      '<div class="apt-gpie-chart">' + CH.pie({ parts, center: total, sub: '件退回' }) + '</div>' +
      '<div class="apt-gpie-side"><div class="apt-gpie-hl">' +
      '<p><span>最常見退件原因</span><b style="color:' + top.color + '" title="' + esc(top.label) + '">' +
      esc(top.label) + '</b><em>' + top.value + ' 件・占 ' + pct(top.value) + '</em></p>' +
      '<p><span>原因種類</span><b>' + list.length + '</b><em>種退件原因</em></p>' +
      '</div></div>' +
      '<div class="apt-gpie-body"><ul class="apt-gpie-list" style="--rows:' + rows + '">' +
      parts.map((p, i) => {
        const isOn = p.filterable && cur && cur === p.label;
        const inner = '<i style="background:' + p.color + '"></i>' +
          '<span title="' + esc(p.label) + '">' + esc(p.label) + '</span>' +
          '<b>' + p.value + '</b><em>' + pct(p.value) + '</em>' +
          '<s><u style="width:' + ((p.value / Math.max(top.value, 1)) * 100) + '%;background:' + p.color + '"></u></s>';
        const hit = p.filterable
          ? ('<button type="button" class="fin-err-pie-hit' + (isOn ? ' is-on' : '') +
            '" data-fin-err-reason="' + esc(p.label) + '" title="點此篩選此退件原因">' + inner + '</button>')
          : ('<div class="fin-err-pie-hit">' + inner + '</div>');
        return '<li class="' + (i < 3 ? 'is-top' : '') + (isOn ? ' is-on' : '') + '">' + hit + '</li>';
      }).join('') +
      '</ul></div></div>';
  }

  /** 行政錯誤樣態：優先用全部人員已退回（errPool）；無權／未載入時才退回自己的已退回 */
  function errAnalysisBackRows() {
    if (Array.isArray(state.errPool)) {
      return state.errPool.filter((r) => finStatusBucket(r.status) === 'back');
    }
    return rowsByKey('back');
  }

  async function loadErrPool() {
    if (isFinanceDash() || !token()) {
      state.errPool = null;
      return;
    }
    try {
      const all = await rpc('fin_report_list_for_finance', { p_token: token(), p_limit: 500 });
      if (all?.ok && Array.isArray(all.rows)) {
        state.errPool = all.rows.map(mapFinanceInboxRow);
        return;
      }
    } catch (_) {
      /* 非財會／無權看全部時會被拒，錯誤樣態改用自己的已退回 */
    }
    state.errPool = null;
  }

  function renderErrAnalysis() {
    const box = $('fin-err-analysis');
    if (!box) return;
    // 財會介面不顯示；僅行政介面，分析「所有人」的已退回
    if (isFinanceDash()) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    const source = errAnalysisBackRows();
    const data = buildErrAnalysis(source);
    const pkgShort = issueShort(ISSUE_PKG);
    const topIssueIsPkg = !!(data.topIssue && (data.topIssue[0] === pkgShort || String(data.topIssue[0]).indexOf('社宅包租金流') === 0));
    const filterOn = String(state.errReasonFilter || '').trim();
    const scopeNote = Array.isArray(state.errPool)
      ? '全部人員已退回；點原因可篩清單'
      : '目前僅能分析自己的已退回（無權讀全部案件）';
    let html = '<div class="fin-err-head">' +
      '<h3 class="fin-err-title">錯誤樣態分析<small>' + esc(scopeNote) + '</small></h3>' +
      '<button type="button" class="fin-err-clear" id="fin-err-clear"' + (filterOn ? '' : ' hidden') + '>清除原因篩選</button>' +
      '</div>';
    if (!data.total) {
      html += '<p class="fin-err-empty">尚無已退回案件可分析。</p>';
      box.innerHTML = html;
      return;
    }
    html += '<div class="fin-err-summary">' +
      '<span class="fin-err-chip"><span class="fin-err-chip-lab">退回</span><b>' + data.total + '</b> 件</span>' +
      (data.topReason
        ? ('<span class="fin-err-chip"><span class="fin-err-chip-lab">最常見原因</span><span class="fin-err-chip-val" title="' + esc(data.topReason[0]) + '">' +
          esc(data.topReason[0]) + '</span><b>' + data.topReason[1] + '</b></span>')
        : '') +
      (data.topIssue
        ? ('<span class="fin-err-chip' + (topIssueIsPkg ? ' fin-err-chip--pkg' : '') + '"><span class="fin-err-chip-lab">退回最多分類</span><span class="fin-err-chip-val">' +
          esc(data.topIssue[0]) + '</span><b>' + data.topIssue[1] + '</b></span>')
        : '') +
      (filterOn
        ? ('<span class="fin-err-chip"><span class="fin-err-chip-lab">目前篩選</span><span class="fin-err-chip-val" title="' + esc(filterOn) + '">' + esc(filterOn) + '</span></span>')
        : '') +
      '</div>';
    const pie = finErrReasonPieHtml(data.byReason, data.total);
    if (pie) {
      html += pie;
      html += '<p class="fin-err-hint">點原因看該原因的已退回清單，再點一次取消篩選。</p>';
    }
    html += '<details class="fin-err-rank-fold" data-fin-err-rank-fold' + (state.errRankOpen ? ' open' : '') + '>' +
      '<summary>排行明細<small>退件原因／分類／項目</small></summary>' +
      '<div class="fin-err-grid">' +
      finErrRankTableHtml('退件原因排行', '點列可篩已退回', data.byReason, data.total, { clickable: true }) +
      finErrRankTableHtml('分類排行', '問題類型', data.byIssue, data.total, { pkgCard: topIssueIsPkg }) +
      (data.byItem.length
        ? finErrRankTableHtml('項目排行', '表單項目', data.byItem, data.total, {})
        : '') +
      '</div></details>';
    box.innerHTML = html;
  }

  function applyFinAreaFilter(rows) {
    const area = String(state.detailArea || '').trim();
    if (!area) return rows || [];
    return (rows || []).filter((r) => {
      const a = rowCaseArea(r);
      if (area === '其他') return !a || FIN_AREA_ORDER.indexOf(a) < 0;
      return a === area;
    });
  }

  function applyFinCityFilter(rows) {
    const city = String(state.detailCity || '').trim();
    if (!city) return rows || [];
    return (rows || []).filter((r) => rowCaseCity(r) === city);
  }

  function applyFinIssueFilter(rows) {
    const issue = String(state.detailIssue || '').trim();
    if (!issue) return rows || [];
    return (rows || []).filter((r) => String(r.issueType || '') === issue);
  }

  /** 財會清單：狀態列之後再套搜尋／地區／縣市／分類 */
  function financeFilteredRows(baseRows) {
    return applyFinIssueFilter(applyFinCityFilter(applyFinAreaFilter(applyFinSearch(baseRows || []))));
  }

  function syncFinSearchClear() {
    const clear = $('fin-dash-search-clear');
    if (clear) clear.hidden = !String(state.search || '').trim();
  }

  function openIssueCard(issueType) {
    if (!issueType) return;
    const card = Array.from(document.querySelectorAll('#page-finance [data-fin-card]'))
      .find((el) => el.getAttribute('data-fin-card') === issueType);
    if (!card) return;
    const input = card.querySelector('input[name="fin-issue"]');
    const head = card.querySelector('.fin-issue-head');
    document.querySelectorAll('#page-finance input[name="fin-issue"]').forEach((r) => { r.checked = false; });
    if (input) input.checked = true;
    /* 12/20 am4「卡片點擊之後就直接向下展開不要跳下去」：開卡片不再 scrollIntoView，只以標題為錨點原地展開 */
    keepAnchorStill(head || card, () => {
      syncPanels();
      try { window.FinWizard && window.FinWizard.render && window.FinWizard.render(); } catch (_) {}
    });
  }

  /** 收合所有類別卡片（回到 7 張類別卡片選擇） */
  function closeIssueCards() {
    if (!document.querySelector('#page-finance input[name="fin-issue"]:checked')) return;
    document.querySelectorAll('#page-finance input[name="fin-issue"]').forEach((r) => { r.checked = false; });
    syncPanels();
  }

  /**
   * 12/20 am4 兩種模式（只在行政介面）：
   *  - 清單模式 fin-mode-list：從儀表板看待處理／處理中／已結案／已退回清單，或正在「＋ 新增案件類別」→ 下方整塊新案件填單精靈不出現
   *  - 新案件模式 fin-mode-new：從 7 張類別卡片點開要送全新案件 → 上方四格統計（#fin-gauges、卡片內狀態格）不出現
   */
  function syncFinModeUi() {
    const page = $('page-finance');
    if (!page) return;
    const fin = isFinanceDash();
    const wrap = $('fin-detail');
    const listShown = !!(wrap && !wrap.hidden);
    if (!listShown && !state.addCatContext) state.finListMode = false;
    const list = !fin && (!!state.finListMode || !!state.addCatContext);
    const open = !!document.querySelector('#page-finance input[name="fin-issue"]:checked');
    page.classList.toggle('fin-mode-list', list);
    page.classList.toggle('fin-mode-new', !fin && !list && open);
  }

  function finGaugeHtml(key, label, count, tone, metaText) {
    const total = Math.max(count, 1);
    const pct = count ? Math.max(0, Math.min(100, Math.round((count / total) * 100))) : 0;
    const dash = ((pct / 100) * FIN_RING_LEN).toFixed(1);
    const cls = [
      tone || '',
      state.detailKey === key && !state.detailIssue ? 'is-active' : ''
    ].filter(Boolean).join(' ');
    return '<button type="button" class="fin-gauge ' + cls + '" data-fin-detail="' + esc(key) + '" title="' + esc(label) + '">' +
      '<span class="fin-gauge-ring" aria-hidden="true">' +
        '<svg viewBox="0 0 100 100">' +
          '<circle class="fin-gauge-track" cx="50" cy="50" r="42"></circle>' +
          '<circle class="fin-gauge-bar" cx="50" cy="50" r="42" stroke-dasharray="' + dash + ' ' + FIN_RING_LEN.toFixed(1) + '"></circle>' +
        '</svg>' +
        '<b><span class="fin-gauge-n">' + count + '</span><small>件</small></b>' +
      '</span>' +
      '<span class="fin-gauge-text">' +
        '<span class="fin-gauge-label">' + esc(label) + '</span>' +
        '<span class="fin-gauge-meta">' + esc(metaText) + '</span>' +
      '</span>' +
    '</button>';
  }

  /** 財會儀表板：狀態改為後台風格膠囊（含件數） */
  function finStatusPillHtml(key, label, count, tone) {
    const on = state.detailKey === key ? ' is-on' : '';
    const toneCls = tone ? (' ' + tone) : '';
    return '<button type="button" class="fin-filter-pill fin-status-pill' + toneCls + on + '" data-fin-detail="' + esc(key) + '" title="' + esc(label) + '">' +
      '<span class="fin-filter-pill-lab">' + esc(label.replace(/案件$/, '')) + '</span>' +
      '<b class="fin-filter-pill-n">' + count + '</b>' +
    '</button>';
  }

  const FIN_DASH_FILTER_HINT = '點狀態／分類／地區／縣市／區域／月份篩選；點卡片展開明細';
  /* 處長 12/14 財會改用後台：財會介面標題說明 */
  const FIN_MOVED_HINT = '財會處理已改到「財務部問題回報後台」';

  function renderGauges() {
    const box = $('fin-gauges');
    if (!box) return;
    /* 財會介面只顯示改用後台提示卡；暫存清單更新（refreshDraftList）也不要再畫財會狀態列 */
    if (isFinanceDash()) {
      renderFinanceMovedNotice(true);
      return;
    }
    const all = dashBaseRows().length;
    const wait = rowsByKey('wait').length;
    const doing = dashRowsByKey('doing').length;
    const done = rowsByKey('done').length;
    const back = rowsByKey('back').length;
    const draftN = (state.drafts || []).length;
    const logged = !!token();
    const hint = document.querySelector('#page-finance .fin-block--dash .fin-sec-title small');
    const finView = isFinanceDash();
    box.className = finView ? 'fin-gauges fin-filter-row' : 'fin-gauges';
    box.classList.toggle('is-finance-view', finView);
    box.classList.toggle('is-admin-view', !finView);
    if (finView) {
      if (hint) hint.textContent = FIN_DASH_FILTER_HINT;
      box.innerHTML = '<p class="fin-filter-label">狀態</p><div class="fin-filter-pills fin-status-pills" role="group" aria-label="案件狀態">' +
        [
          finStatusPillHtml('all', '全部案件', all, 'is-all'),
          finStatusPillHtml('wait', '待處理案件', wait, wait ? 'is-wait' : ''),
          finStatusPillHtml('doing', '處理中案件', doing, doing ? 'is-doing' : ''),
          finStatusPillHtml('done', '已結案案件', done, done ? 'is-done' : ''),
          finStatusPillHtml('back', '已退回案件', back, back ? 'is-back' : '')
        ].join('') +
      '</div>';
    } else {
      if (hint) hint.textContent = '點暫存可看本機草稿並繼續填；剛送出的案件在待處理，財會點處理中後才到處理中';
      box.innerHTML = [
        finGaugeHtml('draft', '暫存案件', draftN, draftN ? 'is-draft' : '',
          draftN ? '點擊看暫存清單並繼續填' : '按「暫存」可同時存好幾件'),
        finGaugeHtml('wait', '待處理案件', wait, wait ? 'is-wait' : '',
          logged ? (wait ? '點擊看七項待處理' : '目前沒有待處理案件') : '請先登入'),
        finGaugeHtml('doing', '處理中案件', doing, doing ? 'is-doing' : '',
          logged ? (doing ? '點擊看七項處理中' : '目前沒有處理中案件') : '請先登入'),
        finGaugeHtml('back', '已退回案件', back, back ? 'is-back' : '',
          logged ? (back ? '財務退回，點擊查看' : '目前沒有已退回案件') : '請先登入'),
        finGaugeHtml('done', '已結案案件', done, done ? 'is-done' : '',
          logged ? (done ? '點擊看七項已結案' : '尚無已結案案件') : '請先登入')
      ].join('');
    }
  }

  function renderTypeBreakdown(statusKey) {
    const base = statusKey ? dashRowsByKey(statusKey) : dashBaseRows().slice();
    const filtered = applyFinSearch(base);
    return '<div class="fin-type-grid">' + ISSUE_META.map((m) => {
      const n = filtered.filter((r) => String(r.issueType || '') === m.type).length;
      return '<button type="button" class="fin-type-chip' + (n ? '' : ' is-empty') + '" data-fin-type="' + esc(m.type) + '">' +
        '<span class="fin-type-ico" aria-hidden="true">' + m.ico + '</span>' +
        '<span class="fin-type-copy"><strong>' + esc(m.short) + '</strong><small>' + n + ' 件</small></span>' +
        '<span class="fin-type-go" aria-hidden="true">查看 →</span>' +
      '</button>';
    }).join('') + '</div>';
  }


  function safeZipPart(s, fallback, max) {
    let t = String(s == null ? '' : s)
      .replace(/[\\/:*?"<>|]+/g, '_')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, '')
      .replace(/_+/g, '_')
      .replace(/^[_.]+|[_.]+$/g, '');
    if (max && t.length > max) t = t.slice(0, max);
    return t || fallback || '未填';
  }

  function ymdTaipei(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return '00000000';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(d);
    return parts.replace(/-/g, '');
  }

  function financeCaseCategory(r) {
    const p = (r && r.payload) || {};
    return p.pkgItem || p.payItem || p.collectItem || p.suppItem || p.genItem || officeItemDisplay(p.officeItem) || issueShort(r && r.issueType);
  }

  function csvEscape(s) {
    const v = String(s == null ? '' : s);
    if (/[",\r\n]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  function financeStatusText(st) {
    const p = progressOf({ status: st });
    return p && p.text ? p.text : '待處理';
  }

  function buildFinanceSummaryCsv(r) {
    const rows = [['欄位', '內容']];
    rows.push(['案件編號', r.id]);
    rows.push(['申請人', r.fullName || r.userName || '']);
    rows.push(['處所', r.office || '']);
    rows.push(['申請類別', issueShort(r.issueType)]);
    rows.push(['申請細項', financeCaseCategory(r)]);
    rows.push(['申請時間', r.createdAt ? (fmtMineWhen(r.createdAt) || String(r.createdAt)) : '']);
    rows.push(['狀態', financeStatusText(r.status)]);
    if (r.rejectReason) rows.push(['退件原因', r.rejectReason]);
    stopPauseEntries(r).forEach((e) => rows.push([e.label, e.value]));
    finPayloadEntries(r.payload, r.issueType).forEach((e) => rows.push([e.label, e.value]));
    const files = Array.isArray(r.files) ? r.files : [];
    if (!files.length) rows.push(['附件', '（無）']);
    files.forEach((f, i) => rows.push(['附件' + (i + 1), f.name || '']));
    return '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
  }

  function fileKindLabel(f) {
    const name = String((f && f.name) || '');
    const pipe = name.indexOf('｜');
    if (pipe > 0) return name.slice(0, pipe).trim() || '附件';
    if (f && f.label) return String(f.label);
    if (f && f.kind && f.kind !== 'file' && f.kind !== 'application/octet-stream') return String(f.kind);
    return '附件';
  }

  function fileOrigName(f) {
    const name = String((f && f.name) || 'file');
    const pipe = name.indexOf('｜');
    const orig = pipe >= 0 ? name.slice(pipe + 1) : name;
    return orig || 'file';
  }

  function extOfName(name, blob) {
    const m = String(name || '').match(/(\.[A-Za-z0-9]{1,8})$/);
    if (m) return m[1].toLowerCase();
    const typ = (blob && blob.type) || '';
    const map = {
      'application/pdf': '.pdf',
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'application/zip': '.zip',
      'text/csv': '.csv',
      'text/plain': '.txt',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
      'application/vnd.ms-excel': '.xls',
      'application/msword': '.doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx'
    };
    return map[typ] || '';
  }

  function uniqueZipName(used, base, ext) {
    let n = 1;
    let name = base + '_' + String(n).padStart(2, '0') + (ext || '');
    while (used.has(name.toLowerCase())) {
      n += 1;
      name = base + '_' + String(n).padStart(2, '0') + (ext || '');
    }
    used.add(name.toLowerCase());
    return name;
  }

  async function fetchFinanceFileBlob(f) {
    const path = f && f.path;
    /* R2（測試站）：先試 Worker（R2 沒有會 302 回 Supabase）；拿不到才走原本流程 */
    if (window.ToolboxR2 && f && (f.url || path)) {
      const r2Blob = await window.ToolboxR2.fetchBlob(f.url || path, 'fin-report');
      if (r2Blob) return r2Blob;
    }
    if (path && sbClient) {
      try {
        const sb = sbClient();
        if (sb) {
          const { data, error } = await sb.storage.from('fin-report').download(path);
          if (!error && data) return data;
        }
      } catch (ex) { /* fallback to public URL */ }
    }
    const url = f && f.url;
    if (!url) throw new Error('沒有檔案網址');
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.blob();
  }

  function triggerBlobDownload(blob, filename) {
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 4000);
  }

  function ensureJsZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    return new Promise((resolve, reject) => {
      const existed = document.querySelector('script[data-fin-jszip]');
      if (existed) {
        existed.addEventListener('load', () => resolve(window.JSZip));
        existed.addEventListener('error', () => reject(new Error('壓縮元件載入失敗')));
        return;
      }
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
      s.async = true;
      s.setAttribute('data-fin-jszip', '1');
      s.onload = () => resolve(window.JSZip);
      s.onerror = () => reject(new Error('壓縮元件載入失敗，請稍後再試'));
      document.head.appendChild(s);
    });
  }

  async function logFinanceDownload(reportId) {
    try {
      const res = await rpc('fin_report_log_download', {
        p_token: token(),
        p_id: Number(reportId)
      });
      if (!res || res.ok === false) {
        console.warn('[fin-report] download log', (res && res.error) || res);
      }
    } catch (ex) {
      console.warn('[fin-report] download log', ex);
    }
  }

  async function zipFinanceCase(r, btn) {
    const prev = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '打包中…'; }
    try {
      await ensureJsZip();
      if (!window.JSZip) throw new Error('壓縮元件尚未載入');
      const p = (r && r.payload) || {};
      const addr = safeZipPart(p.address, '未填地址', 40);
      const tenant = safeZipPart(p.tenant || p.newTenant, '未填房客', 16);
      const cat = safeZipPart(financeCaseCategory(r), '金流申請', 24);
      const zipName = addr + '_' + tenant + '_' + cat + '_' + ymdTaipei(r.createdAt) + '.zip';
      const prefix = addr + '_' + tenant;
      const zip = new window.JSZip();
      const used = new Set();
      zip.file(uniqueZipName(used, prefix + '_案件摘要', '.csv'), buildFinanceSummaryCsv(r));
      const files = Array.isArray(r.files) ? r.files : [];
      const failed = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const kind = safeZipPart(fileKindLabel(f), '附件', 24);
        try {
          const blob = await fetchFinanceFileBlob(f);
          const ext = extOfName(fileOrigName(f), blob);
          zip.file(uniqueZipName(used, prefix + '_' + kind, ext), blob);
        } catch (ex) {
          failed.push((f && f.name ? f.name : ('附件' + (i + 1))) + '：' + (ex && ex.message ? ex.message : '下載失敗'));
        }
      }
      if (failed.length) {
        zip.file(uniqueZipName(used, prefix + '_下載失敗清單', '.txt'), failed.join('\n'));
      }
      const out = await zip.generateAsync({ type: 'blob' });
      triggerBlobDownload(out, zipName);
      if (r && r.id != null) void logFinanceDownload(r.id);
      setMsg(failed.length
        ? ('已下載 ' + zipName + '（' + failed.length + ' 個附件失敗，詳見壓縮檔內清單）')
        : ('已下載 ' + zipName), failed.length ? 'warn' : 'ok');
    } catch (ex) {
      setMsg(ex.message || String(ex), 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = prev || '一鍵下載'; }
    }
  }

  /** 能不能處理這件：財務（部門／名單）處理全部；行政小組長只限伺服器標 canHandle 的案件（管轄地區、組員、代理對象、自己） */
  function canHandleRow(r) {
    if (!state.mineAll) return false;
    if (isFinanceDash() && canFinanceHandle()) return true;
    return !!(state.leaderHandle && r && r.canHandle);
  }

  function canActOn(r) {
    if (!canHandleRow(r)) return false;
    const st = String(r.status || 'submitted');
    return st === 'submitted' || st === 'resubmitted' || st === 'processing';
  }

  function isOfficeCase(r) {
    return String(r.issueType || '') === ISSUE_OFFICE;
  }

  /** 處理中／通過／退件：只有財會介面的財務部人員與名單三人（處長 12/10 10:28：小組長功能跟行政一樣，只是多看到管轄案件，不顯示任何處理按鈕） */
  function canApproveReject() {
    /* 處長 12/14：財會處理統一改用後台（admin/fin-report-dashboard.html），前台不再提供處理中／通過／退件／財務檔案 */
    return false;
  }

  /**
   * 已退回案件能不能「修改／補件」（只決定顯示按鈕；伺服器 fin_report_can_edit_rejected 會再驗）：
   * 填寫人本人、代理人（viaProxy）、組長（viaMember）可以；管轄地區（viaArea）、本營業處（viaOffice，營業處長看本處同仁）只能看。
   * 財務全看者（list_for_finance 不標 via 旗標）只有本人的案件可以。
   */
  function canEditRejected(r) {
    if (!r || String(r.status || '') !== 'rejected') return false;
    /* T-281：客服只能改自己的案件；清單本身已是 fin_report_cs_mine（user_id＝本人） */
    if (typeof isCsSubmitEnabled === 'function' && isCsSubmitEnabled()) {
      return (state.mine || []).some((x) => String(x.id) === String(r.id));
    }
    if (r.viaArea) return false;
    if (r.viaOffice) return false;
    if (r.viaProxy || r.viaMember) return true;
    if (state.mineAll && !state.leaderHandle) return nameMatches(r.userName);
    return true;
  }

  /** T-216：案件狀態（空值視為 submitted） */
  function caseStatusOf(r) {
    return String((r && r.status) || 'submitted').trim() || 'submitted';
  }

  /**
   * T-216 待處理案件（submitted／resubmitted）能不能「修改案件」（只決定顯示按鈕；Worker skyfun-finance-edit 會再驗狀態與權限）：
   * 權限判斷與 canEditRejected 相同（本人、viaProxy、viaMember 可以；viaArea、viaOffice 只能看），只是狀態條件不同。
   */
  function canEditPending(r) {
    if (!r) return false;
    const st = caseStatusOf(r);
    if (st !== 'submitted' && st !== 'resubmitted') return false;
    /* T-281：客服只能改自己的待處理案件；處理中／已結案不能改 */
    if (typeof isCsSubmitEnabled === 'function' && isCsSubmitEnabled()) {
      return (state.mine || []).some((x) => String(x.id) === String(r.id));
    }
    if (r.viaArea) return false;
    if (r.viaOffice) return false;
    if (r.viaProxy || r.viaMember) return true;
    if (state.mineAll && !state.leaderHandle) return nameMatches(r.userName);
    return true;
  }

  /* ===== 2026-12-19 未結案案件「＋ 新增類別」與同地址自動合併提示 ===== */
  function finAddrNormLocal(v) {
    if (window.FinAddrMerge && typeof window.FinAddrMerge.finAddrNorm === 'function') {
      return window.FinAddrMerge.finAddrNorm(v);
    }
    return String(v == null ? '' : v)
      .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .toLowerCase()
      .replace(/臺/g, '台')
      .replace(/[\s\u00a0\u1680\u2000-\u200d\u2028\u2029\u202f\u205f\u3000\ufeff]+/g, '');
  }

  function caseAddressOf(r) {
    if (!r) return '';
    const p = r.payload && typeof r.payload === 'object' ? r.payload : null;
    return String((p && p.address) || r.address || '').trim();
  }

  /** 2026-12-20「＋ 新增案件類別」：清單中展開的未結案（submitted／resubmitted／processing／rejected）、具物件地址的案件都可補送，
   * 含同營業處（viaOffice）、管轄地區（viaArea）、組員案件；送出人一律是目前登入者。已結案、商辦部、領據照會完成、無地址不顯示。
   * 只放寬這一個動作；修改補件、暫停止付等其他按鈕仍走各自的權限判斷。 */
  function canAddCategory(r) {
    if (!r) return false;
    if (isFinanceDash()) return false;
    const st = String(r.status || 'submitted').trim() || 'submitted';
    if (st === 'closed') return false;
    if (st !== 'submitted' && st !== 'resubmitted' && st !== 'processing' && st !== 'rejected') return false;
    const typ = String(r.issueType || '').trim();
    if (typ === ISSUE_OFFICE || typ === '領據照會完成') return false;
    /* T-195：全覽且非小組長時，別人的案件不顯示「＋ 新增案件類別」（修改／補件、暫停止付仍走各自的本人判斷） */
    if (state.mineAll && !state.leaderHandle && !nameMatches(r.userName)) return false;
    return finAddrNormLocal(caseAddressOf(r)) !== '';
  }

  function findCaseRow(id) {
    const key = String(id == null ? '' : id);
    if (!key) return null;
    return (state.mine || []).find((x) => String(x.id) === key)
      || (Array.isArray(state.mineFull) ? state.mineFull.find((x) => String(x.id) === key) : null)
      || null;
  }

  /** 同地址目前未結案的案件（防呆標示「已送」） */
  function openRowsAtAddress(norm) {
    if (!norm) return [];
    const seen = new Set();
    const pool = (state.mine || []).concat(Array.isArray(state.mineFull) ? state.mineFull : []);
    return pool.filter((x) => {
      if (!x || seen.has(String(x.id))) return false;
      seen.add(String(x.id));
      const st = String(x.status || 'submitted').trim() || 'submitted';
      if (st === 'closed') return false;
      return finAddrNormLocal(caseAddressOf(x)) === norm;
    });
  }

  function issueCardOf(issueType) {
    return Array.from(document.querySelectorAll('#page-finance [data-fin-card]'))
      .find((el) => el.getAttribute('data-fin-card') === issueType) || null;
  }

  function addCatFormMounted() {
    return !!(state.addCatContext && state.addCatContext.step === 'form');
  }

  function addCatSubmitLabel() {
    return addCatFormMounted() ? '送出新增類別' : '送出';
  }

  function addCategoryPanelHtml(ctx) {
    const id = esc(ctx.sourceId);
    const head =
      '<div class="fin-addcat-head">' +
        '<span class="fin-addcat-title">＋ 新增案件類別</span>' +
        '<button type="button" class="fin-addcat-cancel" data-fin-add-cat-cancel="' + id + '">取消</button>' +
      '</div>' +
      '<div class="fin-addcat-addr"><span class="fin-addcat-addr-lab">物件地址</span><b>' + esc(ctx.address) + '</b>' +
        '<small>（同案件地址，自動帶入）</small></div>';
    if (ctx.step === 'form') {
      const meta = ISSUE_META.find((m) => m.type === ctx.type);
      return head +
        '<div class="fin-addcat-chosen">' +
          '<span class="fin-addcat-step">第 2 步</span>' +
          '<span class="fin-addcat-chosen-name">' + esc(meta ? (meta.ico + ' ' + meta.short) : issueShort(ctx.type)) + '</span>' +
          '<button type="button" class="fin-addcat-repick" data-fin-add-cat-repick="' + id + '">← 改選類別</button>' +
        '</div>' +
        '<div class="fin-addcat-form-host" data-fin-addcat-host="' + id + '"></div>';
    }
    const existing = openRowsAtAddress(ctx.norm);
    const existingTypes = new Set(existing.map((x) => String(x.issueType || '').trim()));
    const existingText = existing.map((x) => {
      const p = progressOf(x);
      const sub = window.FinAddrMerge && typeof window.FinAddrMerge.rowSubItem === 'function' ? window.FinAddrMerge.rowSubItem(x) : '';
      return esc(issueShort(x.issueType)) + (sub ? '（' + esc(sub) + '）' : '') + '・' + esc(p.text);
    }).join('、');
    const pickBtns = ISSUE_META
      .filter((m) => m.type !== ISSUE_OFFICE)
      .map((m) => {
        const sent = existingTypes.has(m.type);
        /* 填單沒有這張分類卡（例：領據照會完成另有流程）→ 顯示但不可點，避免點了沒有欄位 */
        if (!issueCardOf(m.type)) {
          return '<button type="button" class="fin-add-cat-pick is-na" disabled title="此類別不在財會填單，無法在這裡新增">' +
            '<span aria-hidden="true">' + m.ico + '</span> ' + esc(m.short) + (sent ? '<em>（已送）</em>' : '') + '<small>（不適用）</small></button>';
        }
        return '<button type="button" class="fin-add-cat-pick' + (sent ? ' is-sent' : '') + '" data-fin-add-cat-pick="' + esc(m.type) + '">' +
          '<span aria-hidden="true">' + m.ico + '</span> ' + esc(m.short) + (sent ? '<em>（已送）</em>' : '') + '</button>';
      }).join('');
    return head +
      '<p class="fin-addcat-step-line"><span class="fin-addcat-step">第 1 步</span>點選要新增的案件類別</p>' +
      '<div class="fin-add-cat-picks" role="group" aria-label="選擇要新增的案件類別">' + pickBtns + '</div>' +
      (existingText
        ? '<p class="fin-addcat-existing">此地址已有未結案：' + existingText + '<br><small>標「已送」的類別若是同一項目會被擋下，請直接查看原案件。</small></p>'
        : '');
  }

  /** 12/20 am4：直接放在未結案案件卡片（article.fin-detail-row）最下方，不用先展開明細；
   *  未開始時是「＋ 新增案件類別」按鈕，開始後就地顯示選類別／填單區 */
  function addCategoryInlineHtml(r) {
    if (!canAddCategory(r)) return '';
    const id = String(r.id);
    const ctx = state.addCatContext && String(state.addCatContext.sourceId) === id ? state.addCatContext : null;
    const flash = state.addCatFlash && String(state.addCatFlash.sourceId) === id ? state.addCatFlash : null;
    const flashHtml = flash
      ? '<p class="fin-addcat-flash is-' + esc(flash.kind || 'ok') + '" role="status">' + esc(flash.text) + '</p>'
      : '';
    const body = ctx
      ? '<div class="fin-addcat-panel" role="region" aria-label="新增案件類別">' + addCategoryPanelHtml(ctx) + '</div>'
      : '<div class="fin-addcat-cta">' +
          '<button type="button" class="fin-addcat-btn" data-fin-act="add-category" data-fin-id="' + esc(id) + '">＋ 新增案件類別</button>' +
          '<span class="fin-addcat-hint">同地址補送其他類別</span>' +
        '</div>';
    return '<div class="fin-addcat' + (ctx ? ' is-active' : '') + '" data-fin-addcat="' + esc(id) + '" title="">' + flashHtml + body + '</div>';
  }

  /* ---- 就地新增：把既有 #fin-form 暫時搬進明細的新增區（保留 id，沿用驗證／連動／附件／比對／doActualSubmit） ---- */
  const addCatDom = { form: null, formHome: null, boxHome: null };

  /** 屬性選擇器用的值（案件 id）跳脫 */
  function attrVal(v) {
    return String(v == null ? '' : v).replace(/["\\]/g, '\\$&');
  }

  function keepAnchorStill(anchor, fn) {
    const before = anchor && anchor.isConnected ? anchor.getBoundingClientRect().top : null;
    fn();
    if (before == null || !anchor.isConnected) return;
    const diff = anchor.getBoundingClientRect().top - before;
    if (diff && typeof window.scrollBy === 'function') {
      try { window.scrollBy(0, diff); } catch (_) { /* ignore */ }
    }
  }

  function setAddCatFormChrome(on) {
    const form = addCatDom.form || $('fin-form');
    if (form) form.classList.toggle('fin-form--addcat', !!on);
    const addr = $('fin-address');
    if (addr) {
      addr.readOnly = !!on;
      addr.classList.toggle('is-locked', !!on);
      if (on) addr.setAttribute('aria-readonly', 'true');
      else addr.removeAttribute('aria-readonly');
    }
    const btn = $('fin-submit');
    if (btn) {
      if (on) btn.setAttribute('data-wiz-label', '送出新增類別');
      else btn.removeAttribute('data-wiz-label');
      if (!state.busy) btn.textContent = on ? '送出新增類別' : '送出';
    }
  }

  /** 把表單搬回原位（重繪清單前一定要先呼叫，避免 innerHTML 連同表單一起清掉） */
  function parkAddCatForm() {
    const form = addCatDom.form;
    if (!form) return;
    const home = addCatDom.formHome;
    if (home && home.parentNode) {
      home.parentNode.insertBefore(form, home);
      home.parentNode.removeChild(home);
    }
    const bh = addCatDom.boxHome;
    if (bh && bh.box && bh.parent) {
      if (bh.next && bh.next.parentNode === bh.parent) bh.parent.insertBefore(bh.box, bh.next);
      else bh.parent.appendChild(bh.box);
    }
    const fl = $('fin-addcat-float');
    if (fl && !fl.firstChild) fl.remove();
    addCatDom.form = null;
    addCatDom.formHome = null;
    addCatDom.boxHome = null;
    setAddCatFormChrome(false);
  }

  function mountAddCatForm() {
    const ctx = state.addCatContext;
    if (!ctx || ctx.step !== 'form') return false;
    const form = addCatDom.form || $('fin-form');
    if (!form) return false;
    const host = document.querySelector('#page-finance [data-fin-addcat-host="' + attrVal(ctx.sourceId) + '"]');
    if (!host) return false;
    if (form.parentNode === host) return true;
    const anchor = host.closest('[data-fin-row]') || host;
    let ok = true;
    keepAnchorStill(anchor, () => {
      const home = document.createComment('fin-form-home');
      form.parentNode.insertBefore(home, form);
      /* 行政介面的案件清單畫在分類卡（表單內）：先把該清單整塊移到表單原位置前，表單才搬得進明細 */
      if (form.contains(host)) {
        const box = host.closest('.fin-card-cases');
        if (!box || !form.contains(box)) {
          home.parentNode.removeChild(home);
          ok = false;
          return;
        }
        addCatDom.boxHome = { box, parent: box.parentNode, next: box.nextSibling };
        let fl = $('fin-addcat-float');
        if (!fl) {
          fl = document.createElement('div');
          fl.id = 'fin-addcat-float';
          fl.className = 'fin-addcat-float';
        }
        home.parentNode.insertBefore(fl, home);
        fl.appendChild(box);
      }
      host.appendChild(form);
      addCatDom.form = form;
      addCatDom.formHome = home;
    });
    if (!ok) return false;
    setAddCatFormChrome(true);
    return true;
  }

  /** 清單重繪後：還在就地新增就重新搬回明細；該案件已不在畫面（收合／被篩掉）就結束並還原原本表單 */
  function remountAddCatForm() {
    const ctx = state.addCatContext;
    if (!ctx) return;
    const blk = document.querySelector('#page-finance [data-fin-addcat="' + attrVal(ctx.sourceId) + '"]');
    if (ctx.step === 'form') {
      if (!blk) finishAddCategory({ noRender: true });
      else if (!mountAddCatForm()) finishAddCategory();
    } else if (!blk) {
      state.addCatContext = null;
    }
  }

  /** 只重畫各案件卡片下方的新增區（不整表重繪） */
  function rerenderAddCatBlocks() {
    parkAddCatForm();
    document.querySelectorAll('#page-finance [data-fin-row]').forEach((article) => {
      const row = findCaseRow(article.getAttribute('data-fin-row'));
      const html = row ? addCategoryInlineHtml(row) : '';
      const old = article.querySelector(':scope > .fin-addcat');
      if (old) {
        if (html) old.outerHTML = html;
        else old.remove();
      } else if (html) {
        article.insertAdjacentHTML('beforeend', html);
      }
    });
    remountAddCatForm();
    syncFinModeUi();
  }

  /** 進就地新增前保存目前填單內容（含附件、精靈步驟、暫存 id），結束後原樣還原 */
  function captureFormSnapshot() {
    const payload = buildDraftPayload(true, state.currentDraftId || '');
    const hasContent = draftHasContent(payload);
    let draftId = state.currentDraftId || '';
    /* 剛打字、自動暫存還沒存到：現在先存起來，避免離開頁面時遺失 */
    if (state.draftTimer) {
      stopDraftTimer();
      if (hasContent) {
        draftId = payload.id;
        void writeFinDraftRecord(payload).then(() => refreshDraftList()).catch(() => {});
      }
    }
    const msgEl = $('fin-form-msg');
    return {
      payload,
      hasContent,
      draftId,
      msgText: msgEl ? msgEl.textContent : '',
      msgClass: msgEl ? msgEl.className : ''
    };
  }

  function restoreFormSnapshot(snap) {
    resetFinanceForm({ keepAddCat: true });
    if (snap && snap.hasContent) {
      void applyFinDraft(snap.payload, { silent: true });
    }
    state.currentDraftId = (snap && snap.draftId) || '';
    const msgEl = $('fin-form-msg');
    if (msgEl) {
      msgEl.textContent = (snap && snap.msgText) || '';
      msgEl.className = (snap && snap.msgClass) || 'hr-msg';
    }
  }

  function selectIssueSilently(issueType) {
    document.querySelectorAll('#page-finance input[name="fin-issue"]').forEach((r) => { r.checked = false; });
    const card = issueCardOf(issueType);
    const input = card && card.querySelector('input[name="fin-issue"]');
    if (input) input.checked = true;
    syncPanels();
  }

  /** 結束就地新增（取消、送出成功、案件收合）：表單放回原位並還原原本草稿 */
  function finishAddCategory(opts) {
    const ctx = state.addCatContext;
    if (!ctx) return;
    const wasForm = ctx.step === 'form';
    parkAddCatForm();
    state.addCatContext = null;
    if (wasForm) restoreFormSnapshot(ctx.snapshot);
    if (!(opts && opts.noRender)) rerenderAddCatBlocks();
  }

  function clearAddCategoryContext() {
    finishAddCategory();
  }

  function applyAddCategoryPrefill() {
    const ctx = state.addCatContext;
    if (!ctx) return;
    const addrEl = $('fin-address');
    if (addrEl && ctx.address) addrEl.value = ctx.address;
    if (ctx.office) {
      const offEl = $('fin-office');
      if (offEl) {
        const match = Array.from(offEl.options || []).find((o) => o.value === ctx.office);
        if (match) {
          offEl.value = ctx.office;
          if ($('fin-office-other-wrap')) $('fin-office-other-wrap').hidden = true;
        } else {
          offEl.value = '其他';
          if ($('fin-office-other-wrap')) $('fin-office-other-wrap').hidden = false;
          if ($('fin-office-other')) $('fin-office-other').value = ctx.office;
        }
      }
    }
    if (ctx.landlord && $('fin-landlord')) $('fin-landlord').value = ctx.landlord;
    if (ctx.tenant && $('fin-tenant')) $('fin-tenant').value = ctx.tenant;
    if (ctx.fullName && $('fin-full-name') && !$('fin-full-name').value) $('fin-full-name').value = ctx.fullName;
  }

  /** 明細內點「＋ 新增案件類別」：就地展開第 1 步（地址＋選類別），不收合明細、不捲動到下方填單區 */
  function startAddCategory(row) {
    if (!row || !canAddCategory(row)) return;
    const cur = state.addCatContext;
    if (cur && String(cur.sourceId) === String(row.id)) return;
    if (cur) finishAddCategory({ noRender: true });
    const addr = caseAddressOf(row);
    const p = (row.payload && typeof row.payload === 'object') ? row.payload : {};
    state.addCatFlash = null;
    state.addCatContext = {
      sourceId: row.id,
      address: addr,
      norm: finAddrNormLocal(addr),
      office: String(row.office || p.office || '').trim(),
      landlord: String(p.landlord || '').trim(),
      tenant: String(p.tenant || '').trim(),
      fullName: '',
      step: 'pick',
      type: '',
      snapshot: null
    };
    rerenderAddCatBlocks();
  }

  /** 第 2 步：選好類別 → 保存原本表單 → 清空並預填 → 把 #fin-form 搬進該案件明細的新增區 */
  function pickAddCategoryType(issueType) {
    const ctx = state.addCatContext;
    if (!ctx || !issueType || issueType === ISSUE_OFFICE) return;
    if (!ISSUE_META.some((m) => m.type === issueType) || !issueCardOf(issueType)) return;
    if (state.busy) return;
    if (ctx.step === 'form') {
      if (ctx.type === issueType) return;
      backToAddCategoryPick();
    }
    const c = state.addCatContext;
    if (!c) return;
    const snapshot = captureFormSnapshot();
    const u = sessionUser();
    const myName = val('fin-full-name') || String(u.name || u.displayName || '').trim();
    resetFinanceForm({ keepAddCat: true });
    c.snapshot = snapshot;
    c.fullName = myName;
    c.step = 'form';
    c.type = issueType;
    setMsg('');
    selectIssueSilently(issueType);
    applyAddCategoryPrefill();
    if ($('fin-full-name') && myName) $('fin-full-name').value = myName;
    syncPanels();
    rerenderAddCatBlocks();
    if (!addCatFormMounted()) return;
    try { window.FinWizard && window.FinWizard.render && window.FinWizard.render(); } catch (_) {}
    syncSubmitEnabled();
  }

  /** 「← 改選類別」：還原原本表單後回到第 1 步 */
  function backToAddCategoryPick() {
    const ctx = state.addCatContext;
    if (!ctx || ctx.step !== 'form' || state.busy) return;
    parkAddCatForm();
    const snap = ctx.snapshot;
    ctx.step = 'pick';
    ctx.type = '';
    ctx.snapshot = null;
    restoreFormSnapshot(snap);
    rerenderAddCatBlocks();
  }

  /* ===== 止付通知「暫停止付」（處長 12/11「應該是我通報的案件要直接可以選暫停，不是另外送一筆」） =====
   * 後端 fin_report_pause_stop 只在 payload 記 stopPaused／stopPausedAt／stopPausedBy／stopPauseReason，status 不變。
   * fin_report_mine 原始列把四欄放在最上層；list_for_finance（mapFinanceInboxRow）在 payload 裡，兩種都讀。 */
  function stopPauseInfo(r) {
    if (!r || typeof r !== 'object') return null;
    const p = (r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload)) ? r.payload : {};
    const on = (v) => v === true || String(v) === 'true';
    if (!on(r.stopPaused) && !on(p.stopPaused)) return null;
    const pick = (k) => String((r[k] != null && r[k] !== '') ? r[k] : (p[k] != null ? p[k] : '')).trim();
    return { at: pick('stopPausedAt'), by: pick('stopPausedBy'), reason: pick('stopPauseReason') };
  }

  function fmtStopPauseFull(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('zh-TW', {
      timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    });
  }

  /** 摘要 CSV 用：中文標籤（不輸出英文 key） */
  function stopPauseEntries(r) {
    const sp = stopPauseInfo(r);
    if (!sp) return [];
    const out = [{ label: '暫停止付', value: '已暫停止付' }];
    if (sp.at) out.push({ label: '暫停時間', value: fmtStopPauseFull(sp.at) });
    if (sp.by) out.push({ label: '暫停操作人', value: sp.by });
    if (sp.reason) out.push({ label: '暫停原因', value: sp.reason });
    return out;
  }

  /** 案件卡：橘色「已暫停止付」標籤＋暫停時間（操作人）＋暫停原因（無原因不顯示該行） */
  function stopPauseBlockHtml(r) {
    const sp = stopPauseInfo(r);
    if (!sp) return '';
    const when = sp.at ? fmtMineWhen(sp.at) : '';
    const meta = when || sp.by
      ? '<span class="fin-stoppause-meta">暫停時間：' + esc(when || '—') + (sp.by ? '（' + esc(sp.by) + '）' : '') + '</span>'
      : '';
    const reason = sp.reason
      ? '<div class="fin-stoppause-reason">暫停原因：' + esc(sp.reason) + '</div>'
      : '';
    return '<div class="fin-stoppause" data-fin-stoppause="' + esc(r.id) + '">' +
      '<div class="fin-stoppause-line"><span class="fin-stoppause-badge">已暫停止付</span>' + meta + '</div>' +
      reason + '</div>';
  }

  /**
   * 能不能按「暫停止付」（只決定顯示按鈕；後端只認 fin_reports.user_id＝呼叫者）：
   * 止付通知、待處理（submitted／resubmitted）、尚未暫停、填寫人本人。代理人／組員／管轄地區／本營業處只能看。
   */
  function canPauseStop(r) {
    if (!r) return false;
    /* T-281：客服不開放暫停止付 */
    if (typeof isCsSubmitEnabled === 'function' && isCsSubmitEnabled()) return false;
    if (r.viaOffice) return false;
    if (String(r.issueType || '').trim() !== ISSUE_STOP) return false;
    const st = String(r.status || 'submitted');
    if (st !== 'submitted' && st !== 'resubmitted') return false;
    if (stopPauseInfo(r)) return false;
    if (r.viaProxy || r.viaArea || r.viaMember) return false;
    if (state.mineAll && !state.leaderHandle) return nameMatches(r.userName);
    return true;
  }

  /* 12/16 處長「行政端看是否能新增刪除自己的案件 這個先幫我拿掉」：
   * 行政端「刪除自己的案件」按鈕與點擊處理已移除（12/14 加入的 canDeleteOwn／deleteOwnCtaHtml／deleteOwnCase／removeMineRow）。
   * 資料庫函式 fin_report_delete_own 仍在（未刪、未改），只是前端沒有入口；後台既有「刪除」不受影響。
   * .fin-delown-* 樣式保留在 css/fin-report.css（沒有元素使用）。 */

  function stopPauseCtaHtml(r) {
    if (!canPauseStop(r)) return '';
    return '<div class="fin-spause-cta">' +
      '<button type="button" class="fin-act-btn is-spause" data-fin-act="pause-stop" data-fin-id="' + esc(r.id) + '">暫停止付</button>' +
      '<span class="fin-spause-cta-hint">財務尚未處理前，可在這裡通知財務部先暫停此筆止付</span>' +
      '</div>';
  }

  /* ===== T-244（2026-12-28）組長「刪除重複件」 =====
   * 顯示條件（全部成立；判斷邏輯在 js/fin-addr-merge.js 的 FinDupDelete.canLeaderDeleteDuplicate，可單元測試）：
   * 組長（state.leaderHandle）＋本人或組員（viaMember）案件＋待處理／已補件／已退回＋依完整資料（state.mineFull || state.mine）判定為重複送件。
   * 伺服器 fin_report_leader_delete_duplicate 會再驗一次全部條件，並先寫稽核表再刪除。 */
  const DUPDEL_MISSING_MSG = '刪除重複件功能尚未啟用（資料庫更新待確認）';

  function dupDeleteApi() {
    return window.FinDupDelete && typeof window.FinDupDelete.canLeaderDeleteDuplicate === 'function'
      ? window.FinDupDelete : null;
  }

  function dupDeletePool() {
    return Array.isArray(state.mineFull) ? state.mineFull : (state.mine || []);
  }

  function canLeaderDeleteDup(r) {
    const api = dupDeleteApi();
    if (!api || !r) return false;
    try {
      return api.canLeaderDeleteDuplicate(r, dupDeletePool(), {
        leaderHandle: state.leaderHandle === true,
        isSelf: (name) => nameMatches(name)
      });
    } catch (_) {
      return false;
    }
  }

  function dupDeleteCtaHtml(r) {
    if (!canLeaderDeleteDup(r)) return '';
    return '<div class="fin-dupdel-cta">' +
      '<button type="button" class="fin-act-btn is-dupdel" data-fin-act="leader-del-dup" data-fin-id="' + esc(r.id) + '">刪除重複件</button>' +
      '</div>';
  }

  function dupDelMissingRpc(err) {
    if (!err) return false;
    if (String(err.code || '') === 'PGRST202') return true;
    const m = String(err.message || err.error || err || '');
    return /PGRST202|Could not find the function/i.test(m);
  }

  function setDupDelStatus(text, kind) {
    const el = $('fin-dupdel-status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'fin-redit-status' + (kind ? ' is-' + kind : '');
  }

  function setDupDelBusy(on) {
    state.dupdelBusy = !!on;
    const modal = $('fin-dupdel-modal');
    if (!modal) return;
    modal.querySelectorAll('button').forEach((el) => { el.disabled = !!on; });
    const btn = $('fin-dupdel-submit');
    if (btn) btn.textContent = on ? '刪除中…' : '確認刪除';
  }

  function onDupDelKey(e) {
    if (e.key === 'Escape' && state.dupdel) {
      e.preventDefault();
      closeDupDelete(false);
    }
  }

  function closeDupDelete(force) {
    if (!state.dupdel) return true;
    if (!force && state.dupdelBusy) return false;
    const modal = $('fin-dupdel-modal');
    if (modal) {
      try { if (modal.open && typeof modal.close === 'function') modal.close(); } catch (_) {}
      modal.remove();
    }
    document.removeEventListener('keydown', onDupDelKey, true);
    const back = state.dupdel.returnFocusId;
    state.dupdel = null;
    state.dupdelBusy = false;
    if (back) {
      const btn = document.querySelector('#page-finance [data-fin-act="leader-del-dup"][data-fin-id="' + back + '"]');
      try { btn && btn.focus(); } catch (_) {}
    }
    return true;
  }

  function openDupDelete(row) {
    if (state.dupdel || state.dupdelBusy) return;
    const page = $('page-finance') || document.body;
    $('fin-dupdel-modal')?.remove();
    state.dupdel = { id: String(row.id), returnFocusId: String(row.id) };
    state.dupdelBusy = false;
    const addr = caseAddressOf(row) || String(row.address || '').trim();
    const sub = window.FinAddrMerge && typeof window.FinAddrMerge.rowSubItem === 'function' ? window.FinAddrMerge.rowSubItem(row) : '';
    const typeText = String(row.issueType || '').trim() + (sub ? '｜' + sub : '');
    const who = String(row.userName || row.fullName || '').trim() + (row.viaMember ? '（你的組員）' : '（本人）');
    const api = dupDeleteApi();
    const dupIds = api ? api.duplicateInfo(dupDeletePool()).duplicatesOf(row.id) : [];
    const kv = (k, v) => '<div class="fin-dupdel-kv"><dt>' + esc(k) + '</dt><dd>' + esc(v || '—') + '</dd></div>';
    const modal = document.createElement('dialog');
    modal.id = 'fin-dupdel-modal';
    modal.className = 'fin-redit-modal fin-dupdel-modal';
    modal.innerHTML =
      '<div class="fin-redit-dialog fin-dupdel-dialog" role="dialog" aria-modal="true" aria-labelledby="fin-dupdel-title">' +
        '<div class="fin-redit-head">' +
          '<div class="fin-redit-head-copy"><h3 id="fin-dupdel-title" class="fin-redit-title fin-dupdel-title">刪除重複送件</h3></div>' +
          '<button type="button" class="fin-redit-x" data-dupdel-close aria-label="關閉">×</button>' +
        '</div>' +
        '<div class="fin-redit-body">' +
          '<dl class="fin-dupdel-info">' +
            kv('案件地址', addr) +
            kv('類別', typeText) +
            kv('送件時間', fmtMineWhen(row.createdAt)) +
            kv('案件編號', '#' + row.id) +
            kv('填寫人', who) +
            (dupIds.length ? kv('重複對象', dupIds.map((x) => '#' + x).join('、')) : '') +
          '</dl>' +
          '<p class="fin-dupdel-note">僅刪除此筆重複件，同地址其他案件會保留。刪除後無法復原。</p>' +
        '</div>' +
        '<p id="fin-dupdel-status" class="fin-redit-status" aria-live="polite"></p>' +
        '<div class="fin-redit-actions">' +
          '<button type="button" class="btn tone-slate-soft" data-dupdel-close>取消</button>' +
          '<button type="button" id="fin-dupdel-submit" class="btn fin-dupdel-confirm">確認刪除</button>' +
        '</div>' +
      '</div>';
    page.appendChild(modal);
    try {
      if (typeof modal.showModal === 'function') modal.showModal();
      else modal.setAttribute('open', '');
    } catch (_) {
      modal.setAttribute('open', '');
    }
    modal.addEventListener('cancel', (e) => { e.preventDefault(); });
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.closest('[data-dupdel-close]')) { closeDupDelete(false); return; }
      if (e.target.closest('#fin-dupdel-submit')) void submitDupDelete();
    });
    document.addEventListener('keydown', onDupDelKey, true);
    try { modal.querySelector('[data-dupdel-close]')?.focus(); } catch (_) {}
  }

  function removeCaseRowLocal(id) {
    const key = String(id);
    const drop = (list) => (Array.isArray(list) ? list.filter((x) => String(x.id) !== key) : list);
    state.mine = drop(state.mine);
    if (Array.isArray(state.mineFull)) state.mineFull = drop(state.mineFull);
    if (String(state.openDetailId || '') === key) state.openDetailId = '';
  }

  async function submitDupDelete() {
    if (csReadonlyBlocked()) return; /* T-256 唯讀 */
    const ctx = state.dupdel;
    if (!ctx || state.dupdelBusy) return;
    setDupDelBusy(true);
    setDupDelStatus('刪除中…');
    try {
      const res = await rpc('fin_report_leader_delete_duplicate', { p_token: token(), p_id: Number(ctx.id) });
      if (!res || !res.ok) {
        const e = new Error((res && res.error) || '刪除失敗');
        if (res && res.code) e.code = res.code;
        throw e;
      }
      closeDupDelete(true);
      removeCaseRowLocal(ctx.id);
      renderDash();
      setMsg('已刪除重複件 #' + ctx.id, 'ok');
    } catch (err) {
      if (state.dupdel !== ctx) return;
      setDupDelBusy(false);
      setDupDelStatus(dupDelMissingRpc(err) ? DUPDEL_MISSING_MSG : ((err && err.message) || String(err)), 'err');
    }
  }

  /* ===== 財務提供檔案（金流明細表調閱申請；處長 12/10「財務那邊要有欄位可以放檔案上去，然後按通過，行政就可以看到了」） ===== */
  function isFinanceFileCase(r) {
    return String((r && r.issueType) || '') === FIN_FILE_ISSUE;
  }

  function finFileExt(name, type) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    if (m && FIN_FILE_EXT.includes(m[1])) return m[1];
    if (m) return '';
    const t = String(type || '');
    if (/csv/.test(t)) return 'csv';
    if (/pdf/.test(t)) return 'pdf';
    if (/jpeg/.test(t)) return 'jpg';
    if (/png/.test(t)) return 'png';
    if (/gif/.test(t)) return 'gif';
    if (/webp/.test(t)) return 'webp';
    return '';
  }

  /** 伺服器回來的財務檔案（list_for_finance 經 map；fin_report_mine 原始列）一律經這裡安全取值 */
  function financeFilesOf(r) {
    const arr = r && Array.isArray(r.financeFiles) ? r.financeFiles : [];
    return arr
      .filter((f) => f && typeof f.url === 'string' && /^https:\/\//i.test(f.url.trim()))
      .map((f) => ({
        id: f.id,
        url: f.url.trim(),
        name: String(f.name || '').trim() || '財務提供檔案',
        kind: f.kind === 'image' ? 'image' : 'file'
      }));
  }

  function finFileTypeLabel(name, url) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || String(url || '').toLowerCase().match(/\.([a-z0-9]+)(?:[?#].*)?$/);
    const ext = m ? m[1] : '';
    if (ext === 'pdf') return 'PDF';
    if (ext === 'csv') return 'CSV';
    if (ext === 'xls' || ext === 'xlsx') return 'Excel';
    if (ext === 'doc' || ext === 'docx') return 'Word';
    if (IMAGE_EXT.includes(ext)) return '圖片';
    return '檔案';
  }

  function fmtFileSize(n) {
    const b = Number(n) || 0;
    if (b >= 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
    if (b >= 1024) return Math.max(1, Math.round(b / 1024)) + ' KB';
    return b + ' B';
  }

  /** 已通過的金流明細表調閱案件：財會介面有通過權限者可補傳／刪除（伺服器 fin_report_finance_set_files 會再驗） */
  function canManageFinanceFiles(r) {
    return !!r && isFinanceFileCase(r) && String(r.status || '') === 'closed' && canApproveReject() && canHandleRow(r);
  }

  function finPickedList(key) {
    return state.finFiles[key] || [];
  }

  function finPickerInnerHtml(key, caseId) {
    const arr = finPickedList(key);
    const list = arr.map((x, i) =>
      '<li class="fin-finpick-item"><span class="fin-finpick-name" title="' + esc(x.name) + '">' + esc(x.name) + '</span>' +
      '<span class="fin-finpick-size">' + esc(fmtFileSize(x.size)) + '</span>' +
      '<button type="button" class="fin-finpick-rm" data-fin-act="finfile-rm" data-fin-id="' + esc(caseId) + '" data-finfile-key="' + esc(key) + '" data-finfile-idx="' + i + '">移除</button></li>'
    ).join('');
    return '<span class="fin-finpick-count">已選 ' + arr.length + '／' + FIN_FILE_MAX + '</span>' +
      (list ? '<ul class="fin-finpick-list">' + list + '</ul>' : '');
  }

  function finPickerHtml(key, caseId, label) {
    const busy = !!state.finBusy[caseId];
    return '<div class="fin-finpick" data-finfile-picker="' + esc(key) + '">' +
      '<label class="fin-finpick-btn' + (busy ? ' is-disabled' : '') + '">' + esc(label || '選擇檔案') +
        '<input type="file" multiple accept="' + FIN_FILE_EXT.map((x) => '.' + x).join(',') + '" data-finfile-input="' + esc(key) + '" data-fin-id="' + esc(caseId) + '"' + (busy ? ' disabled' : '') + '>' +
      '</label>' +
      '<div class="fin-finpick-state" data-finfile-state="' + esc(key) + '">' + finPickerInnerHtml(key, caseId) + '</div>' +
      '</div>';
  }

  function rerenderFinPicker(key, caseId) {
    document.querySelectorAll('#page-finance [data-finfile-state]').forEach((el) => {
      if (el.getAttribute('data-finfile-state') === String(key)) el.innerHTML = finPickerInnerHtml(key, caseId);
    });
  }

  /** T-207：財務提供檔案讀檔中的數量（依 key） */
  const finFilesCopying = {};

  /**
   * 選檔：檢查格式、單檔 10MB、總數上限（含已存在的財務檔案）
   * T-207：通過檢查的檔案立刻讀進記憶體建立複本後才加入；讀取失敗的不加入並提示重新選擇。回傳 Promise（完成後已重繪）。
   */
  function addFinPicked(key, caseId, fileList, existingCount) {
    const errs = [];
    const max = FIN_FILE_MAX - (Number(existingCount) || 0);
    const accepted = [];
    const base = finPickedList(key).length + (finFilesCopying[key] || 0);
    for (const file of Array.from(fileList || [])) {
      const name = String((file && file.name) || '');
      if (!finFileExt(name, file && file.type)) { errs.push('「' + name + '」格式不支援（可傳 PDF、Excel、CSV、Word 或圖片）'); continue; }
      if ((Number(file.size) || 0) > FIN_FILE_MAX_BYTES) { errs.push('「' + name + '」超過 10MB，請壓縮或分割後再上傳'); continue; }
      if (base + accepted.length >= max) { errs.push('財務提供檔案最多 ' + FIN_FILE_MAX + ' 個'); break; }
      accepted.push(file);
    }
    finFilesCopying[key] = (finFilesCopying[key] || 0) + accepted.length;
    const job = copyPickedFiles(accepted).then(({ copies, failed }) => {
      finFilesCopying[key] = Math.max(0, (finFilesCopying[key] || 0) - accepted.length);
      const arr = (state.finFiles[key] = finPickedList(key).slice());
      for (const copy of copies) {
        if (arr.length >= max) break;
        arr.push({ file: copy, name: String(copy.name || ''), size: Number(copy.size) || 0, up: null });
      }
      failed.forEach((n) => errs.push(fileReadFailMsg(n)));
      rerenderFinPicker(key, caseId);
      if (errs.length) setMsg(errs.join('；'), 'err');
      else if (arr.length) setMsg('');
    });
    return trackFileCopy(job);
  }

  function finUploadErrorText(name, ext, msg) {
    const m = String(msg || '');
    if (ext === 'csv' && /mime|not supported|invalid_mime|415/i.test(m)) return FIN_FILE_CSV_MSG;
    return '「' + name + '」上傳失敗：' + (m || '上傳失敗') + '（案件未通過，可再按一次重試）';
  }

  /** R2（測試站）：fin-report 公開網址轉 Worker 網址；未載入 r2-files.js 或正式站原樣回傳 */
  function r2Read(url) {
    return window.ToolboxR2 ? window.ToolboxR2.readUrl(url, 'fin-report') : url;
  }

  /** R2 雙寫：Supabase 上傳前先寫 R2；失敗只 warn，不擋使用者（Supabase 仍為必要步驟） */
  async function r2DualWrite(path, file, contentType) {
    if (!window.ToolboxR2) return;
    try {
      const r = await window.ToolboxR2.upload('fin-report', path, file, contentType, token());
      if (r && !r.ok && r.error !== 'disabled') console.warn('[R2] fin-report upload', r.status, r.error);
    } catch (err) {
      console.warn('[R2] fin-report upload', err);
    }
  }

  /** 依序上傳已選財務檔案（同 uploadSelected 流程，但用 finFileExt／固定 contentType；已上傳過的不重傳） */
  async function uploadFinanceFiles(items, onProgress) {
    assertNotCsReadonly(); /* T-256 唯讀 */
    if (!items.length) return [];
    const sb = sbClient();
    if (!sb) throw new Error('尚未設定 Supabase 連線');
    const out = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (onProgress) onProgress(i + 1, items.length);
      if (!it.up) {
        const file = it.file;
        const ext = finFileExt(file.name, file.type);
        if (!ext) throw new Error('不支援的檔案：' + (file.name || ''));
        if ((Number(file.size) || 0) > FIN_FILE_MAX_BYTES) throw new Error('「' + file.name + '」超過 10MB，請壓縮或分割後再上傳');
        let prep;
        try {
          prep = await rpc('fin_report_prepare_upload', { p_token: token(), p_ext: ext });
        } catch (err) {
          throw new Error(finUploadErrorText(it.name, ext, err && err.message));
        }
        if (!prep?.ok) {
          const em = String(prep?.error || '無法準備上傳');
          throw new Error(ext === 'csv' && /只接受/.test(em) ? FIN_FILE_CSV_MSG : finUploadErrorText(it.name, ext, em));
        }
        await r2DualWrite(prep.path, file, FIN_FILE_MIME[ext] || 'application/octet-stream');
        let res;
        try {
          res = await sb.storage.from('fin-report').upload(prep.path, file, {
            contentType: FIN_FILE_MIME[ext] || 'application/octet-stream',
            upsert: false
          });
        } catch (err) {
          throw new Error(finUploadErrorText(it.name, ext, err && err.message));
        }
        if (res && res.error) throw new Error(finUploadErrorText(it.name, ext, res.error.message || res.error.error || res.error.statusCode));
        it.up = {
          path: prep.path,
          url: prep.publicUrl,
          name: String(file.name || prep.path).slice(0, 120),
          kind: isImageExt(ext) ? 'image' : 'file'
        };
      }
      out.push(it.up);
    }
    return out;
  }

  /** 卡片上的「財務提供檔案」區塊：所有看得到案件的人都看得到（已通過才有）；有通過權限者另有補傳／刪除 */
  function financeFilesBlockHtml(r) {
    if (!r || String(r.status || '') !== 'closed') return '';
    const files = financeFilesOf(r);
    const manage = canManageFinanceFiles(r);
    if (!files.length && !manage) return '';
    const id = String(r.id);
    const busy = !!state.finBusy[id];
    const items = files.map((f) =>
      '<li class="fin-finfile-item">' +
        '<a class="fin-finfile" href="' + esc(r2Read(f.url)) + '" target="_blank" rel="noopener">' +
          '<span class="fin-finfile-tag">' + esc(finFileTypeLabel(f.name, f.url)) + '</span>' +
          '<span class="fin-finfile-name">' + esc(f.name) + '</span>' +
        '</a>' +
        (manage && f.id != null
          ? '<button type="button" class="fin-finfile-del" data-fin-act="finfile-del" data-fin-id="' + esc(id) + '" data-finfile-id="' + esc(f.id) + '" data-finfile-name="' + esc(f.name) + '"' + (busy ? ' disabled' : '') + '>刪除</button>'
          : '') +
      '</li>'
    ).join('');
    const manageHtml = manage
      ? '<div class="fin-finfiles-manage">' +
          '<span class="fin-finfiles-manage-title">補傳／刪除檔案</span>' +
          finPickerHtml('add-' + id, id, '補傳檔案') +
          '<button type="button" class="fin-act-btn is-ok" data-fin-act="finfile-add" data-fin-id="' + esc(id) + '"' + (busy ? ' disabled' : '') + '>上傳</button>' +
        '</div>'
      : '';
    return '<div class="fin-finfiles" data-fin-finfiles="' + esc(id) + '">' +
      '<div class="fin-finfiles-title">📎 財務提供檔案（金流明細表）</div>' +
      (items ? '<ul class="fin-finfiles-list">' + items + '</ul>' : '<p class="fin-finfiles-empty">尚未附檔案</p>') +
      manageHtml +
      '</div>';
  }

  /** 通過區內的財務檔案欄位（金流明細表調閱申請） */
  function finApproveBoxHtml(r) {
    const id = String(r.id);
    const busy = !!state.finBusy[id];
    return '<div class="fin-approve-box fin-approve-box--files" data-fin-approve-box="' + esc(id) + '"' + (state.finApproveOpen[id] ? '' : ' hidden') + '>' +
      '<div class="fin-finup-head">財務提供檔案（金流明細表）</div>' +
      '<p class="fin-finup-hint">選好檔案後按『確認通過』，申請人與行政通過後即可在案件上看到並下載。</p>' +
      finPickerHtml(id, id, '選擇檔案') +
      '<label class="fin-note-lab" for="fin-approve-note-' + esc(id) + '">通過備註（選填）</label>' +
      '<textarea id="fin-approve-note-' + esc(id) + '" class="fin-approve-ta" rows="2" maxlength="1000" data-finfile-note="' + esc(id) + '" placeholder="可填寫說明，也可空白直接通過">' + esc(state.finApproveNote[id] || '') + '</textarea>' +
      '<button type="button" class="fin-act-btn is-ok" data-fin-act="closed" data-fin-id="' + esc(id) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '處理中…' : '確認通過') + '</button>' +
      '</div>';
  }

  function setFinBusyBtn(sel, text) {
    const b = document.querySelector(sel);
    if (b) { b.disabled = true; if (text) b.textContent = text; }
  }

  /** 金流明細表調閱申請「確認通過」：先依序上傳已選檔，全部成功才通過；任一失敗不通過、保留已選清單 */
  async function approveFinanceFileCase(id) {
    const key = String(id);
    if (state.finBusy[key]) return;
    if (pendingFileCopies.size) { await waitFileCopies(); if (state.finBusy[key]) return; } /* T-207：等選檔複本完成 */
    const items = finPickedList(key);
    const noteEl = document.getElementById('fin-approve-note-' + key);
    let note = String((noteEl ? noteEl.value : state.finApproveNote[key]) || '').trim();
    if (!items.length && !window.confirm('尚未上傳金流明細檔案，確定直接通過嗎？')) return;
    const btnSel = '#page-finance [data-fin-approve-box="' + key + '"] [data-fin-act="closed"]';
    /* T-279：上傳前先問出帳完成日（金流明細表調閱申請為豁免類別 → 選填）；取消就不上傳、不通過 */
    state.finBusy[key] = true;
    setFinBusyBtn(btnSel, '');
    const ans = await askFinPayDate(key, note);
    if (!ans) {
      state.finBusy[key] = false;
      const b0 = document.querySelector(btnSel);
      if (b0) { b0.disabled = false; b0.textContent = '確認通過'; }
      return;
    }
    note = ans.note;
    state.finApproveNote[key] = note;
    const noteLive = document.getElementById('fin-approve-note-' + key);
    if (noteLive) noteLive.value = note;
    setFinBusyBtn(btnSel, items.length ? ('上傳中 0／' + items.length + '…') : '通過中…');
    document.querySelectorAll('#page-finance [data-finfile-input="' + key + '"]').forEach((el) => { el.disabled = true; });
    try {
      const uploaded = await uploadFinanceFiles(items, (i, n) => setFinBusyBtn(btnSel, '上傳中 ' + i + '／' + n + '…'));
      setFinBusyBtn(btnSel, '通過中…');
      const out = await financeSetStatus(key, 'closed', note, uploaded, ans.date);
      state.finBusy[key] = false;
      delete state.finFiles[key];
      delete state.finApproveNote[key];
      delete state.finApproveOpen[key];
      renderDash();
      if (uploaded.length) {
        setMsg('已通過（結案）#' + key + '，已附 ' + uploaded.length + ' 個財務檔案', 'ok');
      } else if (out && out.omittedNote) {
        setMsg('已通過（結案）#' + key + '。通過備註尚未寫入（後端函式尚不接收備註）', 'ok');
      } else {
        setMsg('已通過（結案）#' + key, 'ok');
      }
    } catch (err) {
      state.finBusy[key] = false;
      setMsg((err && err.message) || String(err), 'err');
      const b = document.querySelector(btnSel);
      if (b) { b.disabled = false; b.textContent = '確認通過'; }
      document.querySelectorAll('#page-finance [data-finfile-input="' + key + '"]').forEach((el) => { el.disabled = false; });
    }
  }

  async function financeSetFiles(id, add, removeIds) {
    assertNotCsReadonly(); /* T-256 唯讀 */
    let res;
    try {
      res = await rpc('fin_report_finance_set_files', {
        p_token: token(),
        p_id: Number(id),
        p_add: add || [],
        p_remove_ids: removeIds || []
      });
    } catch (err) {
      if (isMissingRpcParamError(err)) throw new Error(FIN_FILE_SET_MISSING_MSG);
      throw err;
    }
    if (!res?.ok) {
      if (isMissingRpcParamError(res && (res.error || res))) throw new Error(FIN_FILE_SET_MISSING_MSG);
      throw new Error(res?.error || '更新失敗');
    }
    if (res.row) patchMineRow(res.row);
    return res;
  }

  /** 已通過案件補傳（p_add）或刪除（p_remove_ids）財務檔案 */
  async function manageFinanceFiles(id, mode, fileId, fileName) {
    if (csReadonlyBlocked()) return; /* T-256 唯讀 */
    const key = String(id);
    if (state.finBusy[key]) return;
    if (pendingFileCopies.size) { await waitFileCopies(); if (state.finBusy[key]) return; } /* T-207：等選檔複本完成 */
    const row = (state.mine || []).find((x) => String(x.id) === key);
    if (!canManageFinanceFiles(row)) { setMsg('沒有管理財務提供檔案的權限', 'err'); return; }
    const addKey = 'add-' + key;
    const items = finPickedList(addKey);
    if (mode === 'add' && !items.length) { setMsg('請先選擇要補傳的檔案', 'err'); return; }
    if (mode === 'add' && items.length + financeFilesOf(row).length > FIN_FILE_MAX) { setMsg('財務提供檔案最多 ' + FIN_FILE_MAX + ' 個', 'err'); return; }
    if (mode === 'del' && !window.confirm('確定刪除財務檔案「' + (fileName || '') + '」嗎？申請人與行政將看不到此檔案。')) return;
    state.finBusy[key] = true;
    const btnSel = '#page-finance [data-fin-finfiles="' + key + '"] [data-fin-act="finfile-add"]';
    document.querySelectorAll('#page-finance [data-fin-finfiles="' + key + '"] button, #page-finance [data-fin-finfiles="' + key + '"] input').forEach((el) => { el.disabled = true; });
    try {
      if (mode === 'add') {
        const uploaded = await uploadFinanceFiles(items, (i, n) => setFinBusyBtn(btnSel, '上傳中 ' + i + '／' + n + '…'));
        await financeSetFiles(key, uploaded, []);
        delete state.finFiles[addKey];
        state.finBusy[key] = false;
        renderDash();
        setMsg('已補傳 ' + uploaded.length + ' 個財務檔案 #' + key, 'ok');
      } else {
        await financeSetFiles(key, [], [Number(fileId)]);
        state.finBusy[key] = false;
        renderDash();
        setMsg('已刪除財務檔案 #' + key, 'ok');
      }
    } catch (err) {
      state.finBusy[key] = false;
      setMsg((err && err.message) || String(err), 'err');
      document.querySelectorAll('#page-finance [data-fin-finfiles="' + key + '"] button, #page-finance [data-fin-finfiles="' + key + '"] input').forEach((el) => { el.disabled = false; });
      const b = document.querySelector(btnSel);
      if (b) b.textContent = '上傳';
    }
  }

  /**
   * 案件操作列（處理中／通過／退件）：只有 canApproveReject 者看得到；商辦部與金流明細表調閱申請的「通過」改成展開通過區（approve-toggle），
   * 金流明細表調閱申請的通過區另有財務檔案欄位（finApproveBoxHtml）。
   */
  function renderCaseActionBar(r, extraBtns) {
    const zipOrExtra = extraBtns || '';
    if (!canApproveReject() || !canActOn(r)) {
      return zipOrExtra
        ? ('<div class="fin-act-bar fin-act-bar--right">' + zipOrExtra + '</div>')
        : '';
    }
    const st = String(r.status || 'submitted');
    const doingBtn = st === 'processing'
      ? ''
      : '<button type="button" class="fin-act-btn is-doing" data-fin-act="processing" data-fin-id="' + esc(r.id) + '">處理中</button>';
    const office = isOfficeCase(r) || isFinanceFileCase(r);
    const approveBtn = office
      ? '<button type="button" class="fin-act-btn is-ok" data-fin-act="approve-toggle" data-fin-id="' + esc(r.id) + '">通過</button>'
      : '<button type="button" class="fin-act-btn is-ok" data-fin-act="closed" data-fin-id="' + esc(r.id) + '">通過</button>';
    return '<div class="fin-act-bar fin-act-bar--right">' +
      zipOrExtra +
      doingBtn +
      approveBtn +
      '<button type="button" class="fin-act-btn is-reject" data-fin-act="reject-toggle" data-fin-id="' + esc(r.id) + '">退件</button>' +
      '</div>';
  }

  function renderCaseActionBoxes(r) {
    if (!canApproveReject() || !canActOn(r)) return '';
    const office = isOfficeCase(r);
    const approveBox = isFinanceFileCase(r) ? finApproveBoxHtml(r) : office
      ? '<div class="fin-approve-box" data-fin-approve-box="' + esc(r.id) + '" hidden>' +
        '<label class="fin-note-lab" for="fin-approve-note-' + esc(r.id) + '">通過備註（選填）</label>' +
        '<textarea id="fin-approve-note-' + esc(r.id) + '" class="fin-approve-ta" rows="2" maxlength="1000" placeholder="可填寫說明，也可空白直接通過"></textarea>' +
        '<button type="button" class="fin-act-btn is-ok" data-fin-act="closed" data-fin-id="' + esc(r.id) + '">確認通過</button>' +
        '</div>'
      : '';
    return approveBox +
      '<div class="fin-reject-box" data-fin-reject-box="' + esc(r.id) + '" hidden>' +
        '<label class="fin-note-lab" for="fin-reject-reason-' + esc(r.id) + '">退件原因（必填）</label>' +
        '<textarea id="fin-reject-reason-' + esc(r.id) + '" class="fin-reject-ta" rows="2" maxlength="1000" placeholder="請填退件原因（必填）"></textarea>' +
        '<button type="button" class="fin-act-btn is-reject-confirm" data-fin-act="reject" data-fin-id="' + esc(r.id) + '">確認退件</button>' +
      '</div>';
  }

  /** 就地展開／收合案件明細，避免整表重繪造成畫面跳動 */
  function applyOpenCaseDetailDom() {
    parkAddCatForm();
    try {
      applyOpenCaseDetailDomInner();
    } finally {
      remountAddCatForm();
    }
  }

  function applyOpenCaseDetailDomInner() {
    const openId = String(state.openDetailId || '');
    document.querySelectorAll('#page-finance [data-fin-row]').forEach((article) => {
      const id = String(article.getAttribute('data-fin-row') || '');
      const open = !!openId && id === openId;
      article.classList.toggle('is-expanded', open);
      let panel = article.querySelector('.fin-case-detail');
      if (!open) {
        if (panel) panel.remove();
        return;
      }
      if (panel) return;
      const row = (state.mine || []).find((x) => String(x.id) === id)
        || (Array.isArray(state.mineFull) ? state.mineFull.find((x) => String(x.id) === id) : null);
      if (!row) return;
      panel = document.createElement('div');
      panel.className = 'fin-case-detail';
      panel.setAttribute('data-fin-case-detail', id);
      panel.innerHTML = renderCasePayloadHtml(row);
      /* 「＋ 新增案件類別」固定在卡片最下方（.fin-addcat）：明細插在它與處理框之前 */
      const box = article.querySelector(':scope > .fin-approve-box, :scope > .fin-reject-box, :scope > .fin-addcat');
      if (box) article.insertBefore(panel, box);
      else article.appendChild(panel);
    });
  }

  function toggleCaseRowDetail(rid) {
    if (!rid) return;
    state.openDetailId = String(state.openDetailId) === String(rid) ? '' : String(rid);
    applyOpenCaseDetailDom();
  }

  function renderCaseList(rows) {
    if (!rows.length) {
      return '<p class="fin-detail-empty">目前沒有符合條件的案件。</p>';
    }
    return rows.map((r) => {
      const p = progressOf(r);
      const open = String(state.openDetailId) === String(r.id);
      const heading = [caseItemDisplay(r), caseClientDisplay(r)].filter(Boolean).join('・') || '案件';
      const pendingFix = !!(r.payload && (r.payload.systemDataPendingFix || (r.payload.companyCompare && r.payload.companyCompare.systemDataPendingFix)));
      const fixBadge = pendingFix ? '<span class="fin-fix-badge">系統資料待更正</span>' : '';
      const who = (state.mineAll || r.viaProxy || r.viaArea || r.viaMember || r.viaOffice) && r.userName
        ? '<div class="fin-detail-who">填寫人：' + esc(r.userName) + (r.viaProxy ? '（你是代理人）' : (r.viaMember ? '（你的組員）' : (r.viaArea ? '（管轄地區）' : (r.viaOffice ? '（本營業處）' : '')))) + '</div>'
        : '';
      const type = r.issueType
        ? '<div class="fin-detail-type">' + esc(r.issueType) + '</div>'
        : '';
      const reason = r.status === 'rejected' && r.rejectReason
        ? '<div class="fin-detail-reason">退件原因：' + esc(r.rejectReason) + '</div>'
        : (r.status === 'closed' && r.reviewNote
          ? '<div class="fin-detail-reason">通過備註：' + esc(r.reviewNote) + '</div>'
          : '');
      /* 12/10 同仁回饋「金流退件可以顯示退件時間」：已退回案件在退件原因下方顯示退件時間（退件人） */
      const rejWhen = r.status === 'rejected' && r.rejectedAt ? fmtMineWhen(r.rejectedAt) : '';
      const rejBy = String(r.rejectedBy || '').trim();
      const payDate = payDateDisplay(r);
      const reasonMeta = (rejWhen
        ? '<div class="fin-detail-reason-meta">退件時間：' + esc(rejWhen) + (rejBy ? '（' + esc(rejBy) + '）' : '') + '</div>'
        : '') +
        /* T-279：已結案卡片顯示出帳完成日（舊件沒有就不顯示） */
        (payDate ? '<div class="fin-detail-reason-meta fin-paydate-meta">出帳完成日：' + esc(payDate) + '</div>' : '');
      const finFilesBlock = financeFilesBlockHtml(r);
      const rejectNote = r.status === 'rejected'
        ? (canEditRejected(r)
          ? '<div class="fin-redit-cta">' +
            '<button type="button" class="fin-act-btn is-redit" data-fin-act="edit-rejected" data-fin-id="' + esc(r.id) + '">修改並重送</button>' +
            '<span class="fin-redit-cta-hint">點此直接修改欄位或補傳附件，重送後回到財務待處理</span>' +
            '</div>'
          : '<div class="fin-detail-type">已退回填寫人；修改並重送後會回到財務待處理。</div>')
        : (canEditPending(r)
          /* T-216：待處理／已補件・待處理 → 「修改案件」（儲存後狀態不變） */
          ? '<div class="fin-redit-cta is-pending">' +
            '<button type="button" class="fin-act-btn is-redit" data-fin-act="edit-pending" data-fin-id="' + esc(r.id) + '">修改案件</button>' +
            '<span class="fin-redit-cta-hint">送出後若發現填錯，財務開始處理前可在這裡修改</span>' +
            '</div>'
          : '');
      const zipBtn = (isFinanceDash() && canFinanceHandle())
        ? '<button type="button" class="fin-act-btn is-zip" data-fin-act="zip" data-fin-id="' + esc(r.id) + '">一鍵下載</button>'
        : '';
      const detailPanel = open
        ? '<div class="fin-case-detail" data-fin-case-detail="' + esc(r.id) + '">' + renderCasePayloadHtml(r) + '</div>'
        : '';
      return '<article class="fin-detail-row' + (open ? ' is-expanded' : '') + '" data-fin-row="' + esc(r.id) + '" title="點擊展開或收合明細">' +
        '<div class="fin-detail-main">' +
          '<div class="fin-detail-main-left">' +
            '<div class="fin-detail-top"><span class="fin-detail-when">' + esc(fmtMineWhen(r.createdAt)) + '</span>' +
            '<span class="fin-mine-st ' + p.cls + '">' + esc(p.text) + '</span></div>' +
            '<div class="fin-detail-title">' + esc(heading) + ' ' + fixBadge + '</div>' +
            who + type + stopPauseBlockHtml(r) + reason + reasonMeta + finFilesBlock + rejectNote + stopPauseCtaHtml(r) + dupDeleteCtaHtml(r) +
          '</div>' +
          renderCaseActionBar(r, zipBtn) +
        '</div>' +
        detailPanel +
        renderCaseActionBoxes(r) +
        /* 12/20 am4：未結案案件卡片下方直接放「＋ 新增案件類別」，展開／收合明細都不影響 */
        addCategoryInlineHtml(r) +
        '</article>';
    }).join('');
  }

  function clearCardCasePanels() {
    parkAddCatForm();
    document.querySelectorAll('#page-finance .fin-card-cases').forEach((el) => {
      el.hidden = true;
      el.classList.add('hidden');
      el.innerHTML = '';
    });
  }

  /* 12/20 am4：行政介面分類案件清單改列在上方明細區（#fin-detail），不再於分類卡內建立 .fin-card-cases */

  /** 重繪前先把就地新增中的 #fin-form 搬回原位，重繪後再搬回明細（不會被 innerHTML 清掉） */
  function renderDetail() {
    parkAddCatForm();
    try {
      renderDetailInner();
    } finally {
      remountAddCatForm();
      syncFinModeUi();
    }
  }

  /** 行政介面清單模式：清單上方「← 換類別」回到 7 張類別卡片（之後再點卡片才是新案件） */
  function listExitHtml() {
    if (isFinanceDash()) return '';
    return '<div class="fin-list-exit">' +
      '<button type="button" class="fin-list-back-cat" data-fin-list-exit="1">← 換類別</button>' +
      '<small>回到類別卡片，點卡片可送全新案件</small>' +
    '</div>';
  }

  /** 離開清單模式：關掉清單與就地新增，回到 7 張類別卡片 */
  function exitFinListMode() {
    if (state.addCatContext) finishAddCategory({ noRender: true });
    state.detailKey = '';
    state.detailIssue = '';
    state.detailArea = '';
    state.detailCity = '';
    state.errReasonFilter = '';
    state.detailView = '';
    state.openDetailId = '';
    state.search = '';
    const input = $('fin-dash-search');
    if (input) input.value = '';
    state.finListMode = false;
    closeIssueCards();
    renderDash();
  }

  function renderDetailInner() {
    const wrap = $('fin-detail');
    const title = $('fin-detail-title');
    const list = $('fin-detail-list');
    if (!wrap || !list) return;
    const q = String(state.search || '').trim();
    syncFinSearchClear();
    clearCardCasePanels();

    if (!state.detailKey && !state.detailIssue && !state.detailArea && !state.detailCity && !state.errReasonFilter && !q) {
      wrap.hidden = true;
      wrap.classList.add('hidden');
      return;
    }

    if (!token() && !(state.detailView === 'drafts' && state.detailKey === 'draft')) {
      wrap.hidden = false;
      wrap.classList.remove('hidden');
      if (title) title.textContent = '明細';
      list.innerHTML = '<p class="fin-detail-empty">請先登入工具箱。</p>';
      return;
    }

    if (state.detailView === 'drafts' && state.detailKey === 'draft') {
      wrap.hidden = false;
      wrap.classList.remove('hidden');
      if (title) title.textContent = '暫存案件';
      list.innerHTML = renderDraftListHtml(state.drafts || []);
      return;
    }

    /* 點狀態卡 → 先看七項件數（仍顯示在上方儀表板） */
    if (state.detailView === 'types' && state.detailKey && !state.detailIssue) {
      wrap.hidden = false;
      wrap.classList.remove('hidden');
      const label = FIN_DETAIL_TITLE[state.detailKey] || '案件';
      if (title) title.textContent = label + '｜七項分類';
      const html = renderTypeBreakdown(state.detailKey);
      const n = applyFinSearch(dashRowsByKey(state.detailKey)).length;
      list.innerHTML = listExitHtml() + (n
        ? '<p class="fin-detail-hint">點下方項目，會在這裡列出該分類案件。</p>'
        : '<p class="fin-detail-empty">' +
          (state.detailKey === 'wait' ? '目前沒有待處理案件。'
            : state.detailKey === 'doing' ? '目前沒有處理中案件。'
            : state.detailKey === 'done' ? '尚無已結案案件。'
            : state.detailKey === 'back' ? '目前沒有財務退回案件。'
            : '尚無送出紀錄。') + '</p>') + html;
      return;
    }

    /* 某一類型的案件：一律顯示在上方明細區（表單外）。
     * 12/20 am4：行政介面不再畫進分類卡（表單內），這樣清單模式可整塊藏起下方新案件填單精靈，清單仍正常顯示 */
    if (state.detailIssue) {
      let detailTitle = issueShort(state.detailIssue) + '｜' + (FIN_DETAIL_TITLE[state.detailKey] || '案件');
      if (state.detailArea) detailTitle = detailTitle + '｜' + state.detailArea;
      if (state.detailCity) detailTitle = detailTitle + '｜' + state.detailCity;
      if (q) detailTitle = detailTitle + '｜搜尋「' + q + '」';
      const rows = isFinanceDash()
        ? financeFilteredRows(dashRowsByIssue(state.detailIssue, state.detailKey || 'all'))
        : applyFinSearch(dashRowsByIssue(state.detailIssue, state.detailKey || 'all'));
      wrap.hidden = false;
      wrap.classList.remove('hidden');
      if (title) title.textContent = detailTitle;
      if (isFinanceDash()) {
        list.innerHTML = renderCaseList(rows);
        return;
      }
      const back = state.detailKey
        ? '<button type="button" class="fin-back-types" data-fin-back-types="1">← 回七項分類</button>'
        : '';
      list.innerHTML = listExitHtml() + back + renderCaseList(rows);
      return;
    }

    /* 全域搜尋（未指定類型）仍用上方明細區 */
    wrap.hidden = false;
    wrap.classList.remove('hidden');
    let detailTitle = FIN_DETAIL_TITLE[state.detailKey] || '明細';
    if (state.detailArea) detailTitle = (detailTitle === '明細' ? '案件' : detailTitle) + '｜' + state.detailArea;
    if (state.detailCity) detailTitle = (detailTitle === '明細' ? '案件' : detailTitle) + '｜' + state.detailCity;
    if (state.errReasonFilter) {
      detailTitle = (detailTitle === '明細' ? '已退回案件' : detailTitle) + '｜原因「' + state.errReasonFilter + '」';
    }
    if (q && !state.detailKey) {
      detailTitle = '搜尋結果「' + q + '」'
        + (state.detailArea ? '｜' + state.detailArea : '')
        + (state.detailCity ? '｜' + state.detailCity : '');
    } else if (q) detailTitle = detailTitle + '｜搜尋「' + q + '」';
    if (title) title.textContent = detailTitle;
    // 點錯誤樣態原因時：清單改用全部人員已退回（errPool），與分析同一批
    let base;
    if (!isFinanceDash() && state.detailKey === 'back' && Array.isArray(state.errPool)) {
      base = errAnalysisBackRows();
    } else {
      base = state.detailKey ? dashRowsByKey(state.detailKey) : dashBaseRows().slice();
    }
    list.innerHTML = listExitHtml() + renderCaseList(isFinanceDash() ? financeFilteredRows(base) : applyFinSearch(base));
  }

  function renderCardDashboards() {
    if (isFinanceDash()) {
      document.querySelectorAll('#page-finance .fin-card-dash').forEach((el) => { el.innerHTML = ''; });
      document.querySelectorAll('#page-finance .fin-card-cases').forEach((el) => {
        el.hidden = true;
        el.classList.add('hidden');
        el.innerHTML = '';
      });
      return;
    }
    document.querySelectorAll('#page-finance [data-fin-card]').forEach((card) => {
      const issueType = card.getAttribute('data-fin-card') || '';
      let box = card.querySelector('.fin-card-dash');
      if (!box) {
        box = document.createElement('div');
        box.className = 'fin-card-dash';
        box.setAttribute('aria-label', '此類型案件儀表板');
        const head = card.querySelector('.fin-issue-head');
        if (head) head.insertAdjacentElement('afterend', box);
        else card.prepend(box);
      }
      const wait = rowsByIssue(issueType, 'wait').length;
      const doing = rowsByIssue(issueType, 'doing').length;
      const done = rowsByIssue(issueType, 'done').length;
      const back = rowsByIssue(issueType, 'back').length;
      const active = (key) => (state.detailIssue === issueType && state.detailKey === key && state.detailView === 'cases') ? ' is-on' : '';
      box.innerHTML =
        '<button type="button" class="fin-card-gauge' + active('wait') + '" data-fin-card-status="wait" data-fin-card-issue="' + esc(issueType) + '"><b>' + wait + '</b><span>待處理</span></button>' +
        '<button type="button" class="fin-card-gauge' + active('doing') + '" data-fin-card-status="doing" data-fin-card-issue="' + esc(issueType) + '"><b>' + doing + '</b><span>處理中</span></button>' +
        '<button type="button" class="fin-card-gauge' + active('done') + '" data-fin-card-status="done" data-fin-card-issue="' + esc(issueType) + '"><b>' + done + '</b><span>已結案</span></button>' +
        '<button type="button" class="fin-card-gauge' + active('back') + '" data-fin-card-status="back" data-fin-card-issue="' + esc(issueType) + '"><b>' + back + '</b><span>已退回</span></button>';
    });
  }

  function renderDashViewBar() {
    const bar = $('fin-dash-view-bar');
    if (!bar) return;
    if (!canSwitchDashView()) {
      bar.hidden = true;
      bar.innerHTML = '';
      return;
    }
    const admin = usesAdminDash();
    bar.hidden = false;
    bar.innerHTML =
      '<div class="fin-dash-switch" role="tablist" aria-label="行政與財會介面切換">' +
        '<span class="fin-dash-switch-lab">檢視介面</span>' +
        '<button type="button" class="fin-dash-seg' + (admin ? ' is-on' : '') + '" role="tab" data-fin-dash-view="admin" aria-selected="' + (admin ? 'true' : 'false') + '">行政</button>' +
        '<button type="button" class="fin-dash-seg' + (admin ? '' : ' is-on') + '" role="tab" data-fin-dash-view="finance" aria-selected="' + (admin ? 'false' : 'true') + '">財會</button>' +
      '</div>' +
      '<p class="fin-dash-switch-hint">' + (admin
        ? '目前是<strong>行政介面</strong>：暫存、待處理、處理中、已退回、已結案，' + (canViewAllInAdminDash() ? '可看全部案件' : '只看自己的案件') + '。財會處理（處理中／通過／退件／一鍵下載）已改到「財務部問題回報後台」。'
        : '目前是<strong>財會介面</strong>：財會處理已改到後台，請用「財務部問題回報後台」。點「行政」可改看行政同仁的畫面。') +
      '</p>';
  }

  async function switchDashView(view) {
    if (!canSwitchDashView()) return;
    const next = view === 'finance' ? 'finance' : 'admin';
    if (dashViewPref() === next) return;
    setDashViewPref(next);
    state.finRegion = 'all';
    state.finMonth = 'all';
    state.detailKey = '';
    state.detailView = '';
    state.detailIssue = '';
    state.detailArea = '';
    state.detailCity = '';
    state.errReasonFilter = '';
    state.openDetailId = '';
    await loadMine();
  }

  function syncFinanceLayout() {
    const page = $('page-finance');
    const form = $('fin-form');
    const fin = isFinanceDash();
    if (page) page.classList.toggle('is-fin-dash', !!fin);
    if (form) {
      form.hidden = !!fin;
      form.classList.toggle('hidden', !!fin);
    }
    const lead = page && page.querySelector('.fin-home-lead');
    if (lead) lead.hidden = !!fin;
    const hint = page && page.querySelector('.fin-block--dash .fin-sec-title small');
    if (hint && fin) {
      /* 財會介面只剩改用後台提示卡（renderFinanceMovedNotice），標題說明不再提篩選 */
      hint.textContent = FIN_MOVED_HINT;
    }
    /* 財會進頁預設列出全部案件，避免隱藏填單後清單空白 */
    if (fin && !state.detailKey && !state.detailIssue && !String(state.search || '').trim()) {
      state.detailKey = 'all';
      state.detailView = 'cases';
    }
  }

  function financeFilterBaseRows() {
    return state.detailKey ? dashRowsByKey(state.detailKey) : dashBaseRows().slice();
  }

  function ensureFinanceDashFiltersShell() {
    const gauges = $('fin-gauges');
    if (!gauges) return null;
    let shell = $('fin-dash-filters');
    if (!shell) {
      shell = document.createElement('div');
      shell.id = 'fin-dash-filters';
      shell.className = 'fin-dash-filters';
      gauges.parentNode.insertBefore(shell, gauges);
      shell.appendChild(gauges);
    } else if (gauges.parentNode !== shell) {
      shell.appendChild(gauges);
    }
    return shell;
  }

  function ensureFinanceFilterBox(id, className, shell) {
    let box = $(id);
    if (!box) {
      box = document.createElement('div');
      box.id = id;
      box.className = className;
      if (shell) shell.appendChild(box);
    } else if (shell && box.parentNode !== shell) {
      shell.appendChild(box);
    }
    box.className = className;
    return box;
  }

  function restoreGaugesOutsideFiltersShell() {
    const shell = $('fin-dash-filters');
    const gauges = $('fin-gauges');
    if (!shell || !gauges || gauges.parentNode !== shell) return;
    shell.parentNode.insertBefore(gauges, shell);
    shell.hidden = true;
  }

  function renderFinanceAreaFilters() {
    if (!isFinanceDash()) {
      const box = $('fin-area-filters');
      const cityBox = $('fin-city-filters');
      if (box) { box.hidden = true; box.innerHTML = ''; }
      if (cityBox) { cityBox.hidden = true; cityBox.innerHTML = ''; }
      restoreGaugesOutsideFiltersShell();
      return;
    }
    const shell = ensureFinanceDashFiltersShell();
    if (!shell) return;
    const box = ensureFinanceFilterBox('fin-area-filters', 'fin-area-filters fin-filter-row', shell);
    const cityBox = ensureFinanceFilterBox('fin-city-filters', 'fin-city-filters fin-filter-row', shell);
    shell.hidden = false;
    box.hidden = false;
    /* 地區件數不要被縣市再縮一次，否則點縣市後地區數字會怪 */
    const areaBase = applyFinIssueFilter(applyFinSearch(financeFilterBaseRows()));
    const otherN = areaBase.filter((r) => {
      const a = rowCaseArea(r);
      return !a || FIN_AREA_ORDER.indexOf(a) < 0;
    }).length;
    let html = '<p class="fin-filter-label">地區</p><div class="fin-filter-pills" role="group" aria-label="案件地區">';
    html += '<button type="button" class="fin-filter-pill' + (!state.detailArea ? ' is-on' : '') + '" data-fin-area-filter="">全部 ' + areaBase.length + '</button>';
    FIN_AREA_ORDER.forEach((area) => {
      const n = areaBase.filter((r) => rowCaseArea(r) === area).length;
      html += '<button type="button" class="fin-filter-pill' + (state.detailArea === area ? ' is-on' : '') + '" data-fin-area-filter="' + esc(area) + '">' +
        esc(area) + ' ' + n + '</button>';
    });
    if (otherN) {
      html += '<button type="button" class="fin-filter-pill' + (state.detailArea === '其他' ? ' is-on' : '') + '" data-fin-area-filter="其他">其他 ' + otherN + '</button>';
    }
    html += '</div>';
    box.innerHTML = html;

    const cityBase = applyFinIssueFilter(applyFinAreaFilter(applyFinSearch(financeFilterBaseRows())));
    const cityList = state.detailArea && state.detailArea !== '其他'
      ? citiesOfArea(state.detailArea)
      : CITY_ORDER.filter((c) => FIN_AREA_CITY[c]);
    const counts = {};
    let otherCity = 0;
    cityBase.forEach((r) => {
      const c = rowCaseCity(r);
      if (!c || c === '其他' || !FIN_AREA_CITY[c]) otherCity += 1;
      else counts[c] = (counts[c] || 0) + 1;
    });
    const showCities = cityList.filter((c) => (counts[c] || 0) > 0 || state.detailCity === c);
    cityBox.hidden = false;
    let cityHtml = '<p class="fin-filter-label">縣市</p><div class="fin-filter-pills fin-filter-pills--city" role="group" aria-label="案件縣市">';
    cityHtml += '<button type="button" class="fin-filter-pill' + (!state.detailCity ? ' is-on' : '') + '" data-fin-city-filter="">全部縣市 ' + cityBase.length + '</button>';
    showCities.forEach((c) => {
      const n = counts[c] || 0;
      cityHtml += '<button type="button" class="fin-filter-pill' + (state.detailCity === c ? ' is-on' : '') + '" data-fin-city-filter="' + esc(c) + '">' +
        esc(c) + ' ' + n + '</button>';
    });
    if (otherCity || state.detailCity === '其他') {
      cityHtml += '<button type="button" class="fin-filter-pill' + (state.detailCity === '其他' ? ' is-on' : '') + '" data-fin-city-filter="其他">其他 ' + otherCity + '</button>';
    }
    cityHtml += '</div>';
    cityBox.innerHTML = cityHtml;
  }

  function renderFinanceIssueFilters() {
    if (!isFinanceDash()) {
      const issueBox = $('fin-issue-filters');
      if (issueBox) { issueBox.hidden = true; issueBox.innerHTML = ''; }
      return;
    }
    const shell = ensureFinanceDashFiltersShell();
    if (!shell) return;
    const box = ensureFinanceFilterBox('fin-issue-filters', 'fin-issue-filters fin-filter-row', shell);
    box.hidden = false;
    const filtered = applyFinCityFilter(applyFinAreaFilter(applyFinSearch(financeFilterBaseRows())));
    let html = '<p class="fin-filter-label">分類</p><div class="fin-filter-pills fin-filter-pills--issue" role="group" aria-label="案件分類">';
    html += '<button type="button" class="fin-filter-pill' + (!state.detailIssue ? ' is-on' : '') + '" data-fin-issue-filter=""><span class="fin-filter-pill-lab">全部</span><b class="fin-filter-pill-n">' + filtered.length + '</b></button>';
    ISSUE_META.forEach((m) => {
      const n = filtered.filter((r) => String(r.issueType || '') === m.type).length;
      html += '<button type="button" class="fin-filter-pill' + (state.detailIssue === m.type ? ' is-on' : '') + (n ? '' : ' is-empty') + '" data-fin-issue-filter="' + esc(m.type) + '" title="' + esc(m.type) + '">' +
        '<span class="fin-filter-pill-lab">' + esc(m.short) + '</span><b class="fin-filter-pill-n">' + n + '</b></button>';
    });
    html += '</div>';
    box.innerHTML = html;
  }

  /**
   * 處長 12/14「財會就不要有前台了，他們要統一用後台」：財會介面（isFinanceDash）只顯示提示卡＋後台連結，
   * 不再顯示財會儀表板、篩選、清單與處理按鈕；行政介面時把提示卡藏起來、其餘照舊。
   */
  const FIN_MOVED_HIDE_IDS = [
    'fin-gauges', 'fin-detail', 'fin-dash-filters',
    'fin-region-bar', 'fin-month-bar', 'fin-leader-scope-bar', 'fin-err-analysis'
  ];
  function renderFinanceMovedNotice(on) {
    const page = $('page-finance');
    const card = $('fin-moved-notice');
    if (card) {
      card.hidden = !on;
      card.classList.toggle('hidden', !on);
    }
    const searchBar = page && page.querySelector('.fin-block--dash .fin-search-bar');
    if (searchBar) searchBar.hidden = !!on;
    const gauges = $('fin-gauges');
    if (gauges) gauges.hidden = !!on;
    /* 切回行政時標題說明由 renderGauges 的行政分支重設（與 68e28cd 相同） */
    if (!on) return;
    FIN_MOVED_HIDE_IDS.forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.hidden = true;
      if (id === 'fin-detail') el.classList.add('hidden');
    });
    const list = $('fin-detail-list');
    if (list) list.innerHTML = '';
    if (gauges) gauges.innerHTML = '';
    document.querySelectorAll('#page-finance .fin-card-dash').forEach((el) => { el.innerHTML = ''; });
    document.querySelectorAll('#page-finance .fin-card-cases').forEach((el) => {
      el.hidden = true;
      el.classList.add('hidden');
      el.innerHTML = '';
    });
    const hint = page && page.querySelector('.fin-block--dash .fin-sec-title small');
    if (hint) hint.textContent = FIN_MOVED_HINT;
  }

  function renderDash() {
    syncFinanceLayout();
    renderDashViewBar();
    if (isFinanceDash()) {
      renderFinanceMovedNotice(true);
      syncFinModeUi();
      return;
    }
    renderFinanceMovedNotice(false);
    try { renderLeaderScopeBar(); } catch (_) { /* 篩選列壞掉不影響儀表板 */ }
    ensureFinanceDashFiltersShell();
    try { renderFinRegionBar(); } catch (_) { /* 區域列壞掉不影響儀表板 */ }
    try { renderFinMonthBar(); } catch (_) { /* 月份列壞掉不影響儀表板 */ }
    renderGauges();
    renderFinanceAreaFilters();
    renderFinanceIssueFilters();
    const shell = $('fin-dash-filters');
    if (shell && isFinanceDash()) {
      /* 順序：狀態 → 分類 → 地區 → 縣市 → 區域 → 月份 */
      ['fin-gauges', 'fin-issue-filters', 'fin-area-filters', 'fin-city-filters', 'fin-region-bar', 'fin-month-bar'].forEach((id) => {
        const el = $(id);
        if (el && el.parentNode === shell) shell.appendChild(el);
      });
    }
    renderErrAnalysis();
    renderDetail();
    renderCardDashboards();
    if (isCsSubmitMode() && state.mineLoadError) {
      const list = $('fin-detail-list');
      const wrap = $('fin-detail');
      if (wrap) { wrap.hidden = false; wrap.classList.remove('hidden'); }
      if (list) {
        list.innerHTML = '<p class="fin-detail-empty" data-fin-cs-mine-err="1">' + esc(state.mineLoadError) + '</p>';
      }
      try { setMsg(state.mineLoadError, 'err'); } catch (_) { /* ignore */ }
    }
  }

  /** 篩選重繪時以篩選列錨定視窗位置；案件變少高度縮短也不跳 */
  function renderDashKeepScroll() {
    const anchorEl = () => $('fin-dash-filters') || $('fin-gauges') || $('page-finance');
    const before = anchorEl();
    const topBefore = before ? before.getBoundingClientRect().top : null;
    const y = window.scrollY || window.pageYOffset || 0;
    const x = window.scrollX || 0;
    try {
      const ae = document.activeElement;
      if (ae && ae !== document.body && ae.blur && ae.closest &&
          ae.closest('#fin-dash-filters, #fin-gauges, #fin-area-filters, #fin-city-filters, #fin-issue-filters')) {
        ae.blur();
      }
    } catch (_) { /* ignore */ }
    renderDash();
    const restore = () => {
      try {
        const after = anchorEl();
        if (after && topBefore != null) {
          const delta = after.getBoundingClientRect().top - topBefore;
          if (Math.abs(delta) > 0.5) window.scrollBy(0, delta);
          else window.scrollTo(x, y);
        } else {
          window.scrollTo(x, y);
        }
      } catch (_) { /* ignore */ }
    };
    restore();
    requestAnimationFrame(() => {
      restore();
      requestAnimationFrame(() => {
        restore();
        setTimeout(restore, 0);
      });
    });
  }

  function patchMineRow(row) {
    if (!row || row.id == null) return;
    const mapped = mapFinanceInboxRow(row);
    const list = Array.isArray(state.mineFull) ? state.mineFull : state.mine;
    const idx = list.findIndex((r) => String(r.id) === String(mapped.id));
    if (idx >= 0) {
      const old = list[idx];
      mapped.viaProxy = mapped.viaProxy || !!old.viaProxy;
      mapped.viaArea = mapped.viaArea || !!old.viaArea;
      mapped.viaMember = mapped.viaMember || !!old.viaMember;
      mapped.viaOffice = mapped.viaOffice || !!old.viaOffice;
      if (mapped.inArea === undefined) mapped.inArea = old.inArea;
      if (!mapped.caseArea) mapped.caseArea = old.caseArea || '';
      mapped.canHandle = mapped.canHandle || !!old.canHandle;
      list[idx] = mapped;
    }
    else list.unshift(mapped);
    if (Array.isArray(state.mineFull)) refilterMine();
  }

  function isMissingRpcParamError(err) {
    if (err && String(err.code) === 'PGRST202') return true;
    const s = String((err && err.message) || (err && err.error) || err || '');
    return /could not find the function|PGRST202|schema cache|does not exist|無此函數|找不到.*函[數式]/i.test(s);
  }

  /** 帶財務提供檔案通過：只呼叫 5 參數版；後端未更新時明確報錯，絕不默默改成不帶檔案通過 */
  async function financeSetStatusWithFiles(id, status, note, financeFiles) {
    assertNotCsReadonly(); /* T-256 唯讀 */
    const trimmed = String(note || '').trim().slice(0, 1000);
    const args = {
      p_token: token(),
      p_id: Number(id),
      p_status: status,
      p_finance_files: financeFiles
    };
    if (trimmed) args.p_note = trimmed;
    let res;
    try {
      res = await rpc('fin_report_finance_set_status', args);
    } catch (err) {
      if (isMissingRpcParamError(err)) throw new Error(FIN_FILE_MISSING_MSG);
      throw err;
    }
    if (!res?.ok) {
      if (isMissingRpcParamError(res && (res.error || res))) throw new Error(FIN_FILE_MISSING_MSG);
      throw new Error(res?.error || '更新失敗');
    }
    if (res.row) {
      if (trimmed && !res.row.reviewNote) res.row.reviewNote = trimmed;
      patchMineRow(res.row);
    }
    renderDash();
    return { savedNote: !!trimmed, omittedNote: false };
  }

  /** T-279 改名（為倢 12/31 12:43）：資料庫函式回的已知舊名稱錯誤（pay_date_invalid／pay_date_not_close）改顯示「出帳完成日」；其他訊息原樣 */
  function finPayDateServerMsg(msg) {
    const api = window.FinPayDate;
    return api && typeof api.serverMsg === 'function' ? api.serverMsg(msg) : msg;
  }

  /** T-279（為倢 12/31 11:14）：此案件類別結案時出帳完成日是否選填（名單在 FinPayDate.isOptional，前後台共用） */
  function finPayDateOptional(id) {
    const api = window.FinPayDate;
    if (!api || typeof api.isOptional !== 'function') return false;
    const row = (state.mine || []).find((x) => String(x.id) === String(id));
    return !!(row && api.isOptional(row.issueType));
  }

  /**
   * T-279 結案（通過）：一律帶 p_expected_pay_date 與 p_note、財務檔案。
   *   必填類別沒填 → 不送出；豁免類別（finPayDateOptional）可不填 → p_expected_pay_date 送 null；有填就必須是有效日期。
   * 資料庫還沒有新參數 → 明確報錯「出帳完成日功能尚未啟用，案件未結案」；絕不退回不帶日期／不帶備註的舊呼叫。
   */
  async function financeCloseWithPayDate(id, note, financeFiles, payDate) {
    assertNotCsReadonly(); /* T-256 唯讀 */
    const api = window.FinPayDate;
    if (!api) throw new Error('結案元件未載入，請重新整理頁面後再試（案件未結案）');
    const payTxt = String(payDate == null ? '' : payDate).trim();
    if (payTxt === '' && !finPayDateOptional(id)) throw new Error('請填寫出帳完成日才能結案（案件未結案）');
    if (payTxt !== '' && !api.isValid(payTxt)) throw new Error('出帳完成日不正確，請重新選擇（案件未結案）');
    const trimmed = String(note || '').trim().slice(0, 1000);
    const args = {
      p_token: token(),
      p_id: Number(id),
      p_status: 'closed',
      p_note: trimmed,
      p_expected_pay_date: payTxt === '' ? null : payTxt
    };
    if (Array.isArray(financeFiles) && financeFiles.length) args.p_finance_files = financeFiles;
    let res;
    try {
      res = await rpc('fin_report_finance_set_status', args);
    } catch (err) {
      if (isMissingRpcParamError(err)) throw new Error(api.NOT_READY_MSG);
      throw err;
    }
    if (!res?.ok) {
      if (isMissingRpcParamError(res && (res.error || res))) throw new Error(api.NOT_READY_MSG);
      throw new Error(finPayDateServerMsg(res?.error) || '更新失敗');
    }
    if (res.row) {
      if (trimmed && !res.row.reviewNote) res.row.reviewNote = trimmed;
      patchMineRow(res.row);
    }
    renderDash();
    return { savedNote: !!trimmed, omittedNote: false };
  }

  async function financeSetStatus(id, status, note, financeFiles, payDate) {
    assertNotCsReadonly(); /* T-256 唯讀 */
    /* T-279：結案一律走帶出帳完成日參數的路徑（沒有任何退回舊呼叫） */
    if (status === 'closed') return financeCloseWithPayDate(id, note, financeFiles, payDate);
    if (Array.isArray(financeFiles) && financeFiles.length) {
      return financeSetStatusWithFiles(id, status, note, financeFiles);
    }
    /* 處理中：參數維持原樣（不帶 p_note、p_expected_pay_date），資料庫套用前後都能用 */
    const args = {
      p_token: token(),
      p_id: Number(id),
      p_status: status
    };
    const res = await rpc('fin_report_finance_set_status', args);
    if (!res?.ok) throw new Error(finPayDateServerMsg(res?.error) || '更新失敗');
    if (res.row) patchMineRow(res.row);
    renderDash();
    return { savedNote: false, omittedNote: false };
  }

  /** T-279：結案前跳出「出帳完成日」對話框；取消或元件未載入 → null（不送出） */
  async function askFinPayDate(id, note) {
    if (!window.FinPayDate || typeof window.FinPayDate.ask !== 'function') {
      setMsg('結案元件未載入，請重新整理頁面後再試（案件未結案）', 'err');
      return null;
    }
    return window.FinPayDate.ask({ id: id, note: note, title: '通過（結案）#' + id, confirmText: '確認通過', optional: finPayDateOptional(id) });
  }

  async function financeReject(id, reason) {
    assertNotCsReadonly(); /* T-256 唯讀 */
    const res = await rpc('fin_report_finance_reject', {
      p_token: token(),
      p_id: Number(id),
      p_reason: reason
    });
    if (!res?.ok) throw new Error(res?.error || '退件失敗');
    if (res.row) patchMineRow(res.row);
    renderDash();
    return res;
  }

  async function loadMine() {
    clearFinHistCache(); /* T-126：每次從伺服器重新載入清單都重讀歷程 */
    if (isCsReadonly()) {
      /* T-256 唯讀：不呼叫 fin_report_mine／list_for_finance。
       * T-281 送件啟用後切回區域分頁：不清表單，只丟棄進行中的「我的案件」請求。 */
      if (isCsSubmitEnabled()) {
        csMineSeq += 1;
        return;
      }
      clearFinStateForReadonly();
      return;
    }
    /* T-281：客服「我的案件」只走 fin_report_cs_mine，不呼叫 fin_report_mine／list_for_finance */
    if (isCsSubmitEnabled()) {
      const mySeq = ++csMineSeq;
      const myKey = csMineUserKey();
      state.mine = [];
      state.mineFull = null;
      state.leaderAreas = [];
      state.mineAll = false;
      state.leaderHandle = false;
      state.errPool = null;
      state.mineLoadError = '';
      if (!token()) {
        if (csMineLoadStale(mySeq, myKey)) return;
        state.mineLoaded = true;
        renderDash();
        return;
      }
      try {
        const res = await rpc('fin_report_cs_mine', { p_token: token() });
        if (csMineLoadStale(mySeq, myKey)) return;
        if (res?.ok && Array.isArray(res.rows)) {
          state.mine = res.rows;
          state.mineLoadError = '';
        } else {
          state.mine = [];
          state.mineLoadError = (res && res.error) ? String(res.error) : '我的案件載入失敗，請稍後再試。';
        }
      } catch (err) {
        if (csMineLoadStale(mySeq, myKey)) return;
        state.mine = [];
        state.mineLoadError = '我的案件載入失敗，請稍後再試。';
        try { console.error('[fin-cs-submit] loadMine', err); } catch (_) { /* ignore */ }
      }
      if (csMineLoadStale(mySeq, myKey)) return;
      state.mineLoaded = true;
      renderDash();
      return;
    }
    state.mine = [];
    state.mineFull = null;
    state.leaderAreas = [];
    state.mineAll = false;
    state.leaderHandle = false;
    state.errPool = null;
    if (!token()) {
      state.mineLoaded = true;
      renderDash();
      return;
    }
    /* 12/14 財會介面改成只顯示「改用後台」提示卡：不再抓全部案件 */
    if (isFinanceDash()) {
      state.mineLoaded = true;
      renderDash();
      return;
    }
    if (!usesAdminDash()) {
      try {
        const all = await rpc('fin_report_list_for_finance', { p_token: token(), p_limit: 200 });
        if (all?.ok && Array.isArray(all.rows)) {
          state.mine = all.rows.map(mapFinanceInboxRow);
          state.mineAll = true;
          state.leaderHandle = !!all.leader;
          state.leaderAreas = Array.isArray(all.areas) ? all.areas.map(String).filter(Boolean) : [];
          if (state.leaderHandle) {
            state.mineFull = state.mine.slice();
            refilterMine();
          }
          state.mineLoaded = true;
          renderDash();
          return;
        }
      } catch (_) {
        /* 非財務可視者會被拒，改抓自己的案件 */
      }
    }
    /* T-195：邱奕棋、黃怡婷行政介面改抓全部案件（上限 300）；失敗則照舊改抓自己的案件 */
    if (canViewAllInAdminDash()) {
      try {
        const all = await rpc('fin_report_list_for_finance', { p_token: token(), p_limit: 300 });
        if (all?.ok && Array.isArray(all.rows)) {
          state.mine = all.rows.map(mapFinanceInboxRow);
          state.mineAll = true;
          state.leaderHandle = !!all.leader;
          state.mineLoaded = true;
          if (usesAdminDash()) {
            renderDash();
            await loadErrPool();
          }
          renderDash();
          return;
        }
      } catch (_) {
        /* 全覽失敗，改抓自己的案件 */
      }
    }
    try {
      const res = await rpc('fin_report_mine', { p_token: token() });
      if (res?.ok && Array.isArray(res.rows)) state.mine = res.rows;
    } catch (_) {
      state.mine = [];
    }
    state.mineLoaded = true;
    // 行政介面：另外抓全部人員案件給錯誤樣態（儀表板仍用自己的 mine）
    if (usesAdminDash()) {
      renderDash();
      await loadErrPool();
    }
    renderDash();
  }

  function bindDash() {
    if (state.dashBound) return;
    state.dashBound = true;
    $('fin-dash-view-bar')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-fin-dash-view]');
      if (!btn) return;
      void switchDashView(btn.getAttribute('data-fin-dash-view') || 'admin');
    });
    document.addEventListener('click', (e) => {
      const chip = e.target.closest && e.target.closest('[data-fin-leader-scope]');
      if (!chip || !state.leaderHandle) return;
      const key = chip.getAttribute('data-fin-leader-scope') || 'all';
      if (!LEADER_SCOPES.some((sc) => sc.key === key) || state.leaderScope === key) return;
      state.leaderScope = key;
      state.openDetailId = '';
      refilterMine();
      renderDash();
    });
    document.addEventListener('click', (e) => {
      const chip = e.target.closest && e.target.closest('[data-fin-region]');
      if (!chip || !isFinanceDash()) return;
      const key = chip.getAttribute('data-fin-region') || 'all';
      if ((state.finRegion || 'all') === key) return;
      state.finRegion = key;
      state.openDetailId = '';
      renderDash();
    });
    document.addEventListener('click', (e) => {
      const chip = e.target.closest && e.target.closest('[data-fin-month]');
      if (!chip || !isFinanceDash()) return;
      const key = chip.getAttribute('data-fin-month') || 'all';
      if ((state.finMonth || 'all') === key) return;
      state.finMonth = key;
      state.openDetailId = '';
      renderDash();
    });
    $('fin-gauges')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-fin-detail]');
      if (!btn) return;
      e.preventDefault();
      const key = btn.getAttribute('data-fin-detail') || '';
      const view = key === 'draft' ? 'drafts' : (isFinanceDash() ? 'cases' : 'types');
      if (state.detailKey === key && (state.detailView === view || (key !== 'draft' && state.detailView === 'types')) && !state.detailIssue) {
        /* 財會取消狀態時回到全部，避免空白又被 sync 成 all 造成跳動 */
        state.detailKey = isFinanceDash() ? 'all' : '';
        state.detailView = isFinanceDash() ? 'cases' : '';
        state.detailIssue = '';
      } else {
        state.detailKey = key;
        state.detailIssue = '';
        state.detailView = view;
      }
      /* 12/20 am4：看待處理／處理中／已結案／已退回清單＝清單模式（暫存清單不算，仍可接著填） */
      state.finListMode = !!state.detailKey && state.detailKey !== 'draft';
      if (isFinanceDash()) renderDashKeepScroll();
      else renderDash();
    });
    document.getElementById('page-finance')?.addEventListener('click', (e) => {
      const areaPill = e.target.closest('[data-fin-area-filter]');
      if (areaPill && isFinanceDash()) {
        e.preventDefault();
        const nextArea = areaPill.getAttribute('data-fin-area-filter') || '';
        state.detailArea = nextArea;
        if (state.detailCity && state.detailCity !== '其他') {
          const ok = nextArea ? FIN_AREA_CITY[state.detailCity] === nextArea : true;
          if (!ok) state.detailCity = '';
        } else if (nextArea === '其他') {
          state.detailCity = '';
        }
        state.detailView = 'cases';
        if (!state.detailKey && !state.search) state.detailKey = 'all';
        state.openDetailId = '';
        renderDashKeepScroll();
        return;
      }
      const cityPill = e.target.closest('[data-fin-city-filter]');
      if (cityPill && isFinanceDash()) {
        e.preventDefault();
        const city = cityPill.getAttribute('data-fin-city-filter') || '';
        state.detailCity = city;
        if (city && city !== '其他' && FIN_AREA_CITY[city]) {
          state.detailArea = FIN_AREA_CITY[city];
        }
        state.detailView = 'cases';
        if (!state.detailKey && !state.search) state.detailKey = 'all';
        state.openDetailId = '';
        renderDashKeepScroll();
        return;
      }
      const pill = e.target.closest('[data-fin-issue-filter]');
      if (!pill || !isFinanceDash()) return;
      e.preventDefault();
      const issue = pill.getAttribute('data-fin-issue-filter') || '';
      state.detailIssue = issue;
      state.detailView = 'cases';
      if (!state.detailKey && !state.search) state.detailKey = 'all';
      state.openDetailId = '';
      renderDashKeepScroll();
    });
    $('fin-detail')?.addEventListener('click', (e) => {
      const openBtn = e.target.closest('[data-fin-draft-open]');
      if (openBtn) {
        void openFinDraft(openBtn.getAttribute('data-fin-draft-open'));
        return;
      }
      const delBtn = e.target.closest('[data-fin-draft-del]');
      if (delBtn) {
        void deleteFinDraftWithConfirm(delBtn.getAttribute('data-fin-draft-del'));
        return;
      }
      const newBtn = e.target.closest('[data-fin-draft-new]');
      if (newBtn) {
        void startNewFinDraft();
      }
    });
    $('fin-detail-close')?.addEventListener('click', () => {
      state.detailKey = '';
      state.detailIssue = '';
      state.detailArea = '';
      state.detailCity = '';
      state.errReasonFilter = '';
      state.detailView = '';
      state.search = '';
      state.finListMode = false;
      const input = $('fin-dash-search');
      if (input) input.value = '';
      renderDash();
    });
    const errBox = $('fin-err-analysis');
    errBox?.addEventListener('toggle', (e) => {
      if (e.target.matches?.('[data-fin-err-rank-fold]')) state.errRankOpen = !!e.target.open;
    });
    errBox?.addEventListener('click', (e) => {
      if (isFinanceDash()) return;
      const clearBtn = e.target.closest('#fin-err-clear');
      if (clearBtn) {
        state.errReasonFilter = '';
        renderDash();
        return;
      }
      const row = e.target.closest('[data-fin-err-reason]');
      if (!row) return;
      const reason = row.getAttribute('data-fin-err-reason') || '';
      if (!reason) return;
      state.errReasonFilter = String(state.errReasonFilter) === reason ? '' : reason;
      state.detailKey = 'back';
      state.detailView = 'cases';
      state.detailIssue = '';
      state.openDetailId = '';
      state.finListMode = true;
      renderDash();
      try { $('fin-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (_) { /* ignore */ }
    });
    async function onCaseListClick(e) {
      /* 12/20 am4 清單模式「← 換類別」：回到 7 張類別卡片 */
      const exitBtn = e.target.closest('[data-fin-list-exit]');
      if (exitBtn) {
        e.preventDefault();
        if (!state.busy) exitFinListMode();
        return;
      }
      const closeCard = e.target.closest('[data-fin-card-cases-close]');
      if (closeCard) {
        state.detailIssue = '';
        state.detailKey = '';
        state.detailView = '';
        state.openDetailId = '';
        state.finListMode = false;
        renderDash();
        return;
      }
      const back = e.target.closest('[data-fin-back-types]');
      if (back) {
        state.detailIssue = '';
        state.detailView = 'types';
        state.openDetailId = '';
        renderDash();
        return;
      }
      const typeBtn = e.target.closest('[data-fin-type]');
      if (typeBtn) {
        const issueType = typeBtn.getAttribute('data-fin-type') || '';
        state.detailIssue = issueType;
        state.detailView = 'cases';
        if (!state.detailKey) state.detailKey = 'all';
        /* 12/20 am4：清單就地列在上方明細區；不打開下方分類卡（不出現新案件精靈）、不捲動 */
        state.finListMode = true;
        renderDash();
        return;
      }
      const actBtn = e.target.closest('[data-fin-act]');
      if (!actBtn) {
        const row = e.target.closest('[data-fin-row]');
        if (row && !e.target.closest('a, input, textarea, button, label, select, .fin-act-bar, .fin-reject-box, .fin-approve-box, .fin-case-detail, .fin-addcat')) {
          const rid = row.getAttribute('data-fin-row') || '';
          if (!rid) return;
          e.preventDefault();
          toggleCaseRowDetail(rid);
        }
        return;
      }
      const id = actBtn.getAttribute('data-fin-id');
      const act = actBtn.getAttribute('data-fin-act');
      if (!id || !act) return;
      if (act === 'toggle-detail') {
        toggleCaseRowDetail(id);
        return;
      }
      if (act === 'zip') {
        if (!isFinanceDash() || !canFinanceHandle()) {
          setMsg('沒有一鍵下載權限', 'err');
          return;
        }
        const row = (state.mine || []).find((x) => String(x.id) === String(id));
        if (!row) return;
        void zipFinanceCase(row, actBtn);
        return;
      }
      if (act === 'pause-stop') {
        /* 填寫人本人的動作（一般填寫人 canHandleRow 為 false），放在 canHandleRow 之前，自己再檢查一次 */
        const row = (state.mine || []).find((x) => String(x.id) === String(id));
        if (!row || !canPauseStop(row)) {
          setMsg('只有填寫人本人可以暫停待處理的止付通知', 'err');
          return;
        }
        openStopPause(row);
        return;
      }
      if (act === 'leader-del-dup') {
        /* T-244 組長刪除重複件：放在 canHandleRow 之前，自己再檢查一次；伺服器會再驗 */
        const row = findCaseRow(id);
        if (!row || !canLeaderDeleteDup(row)) {
          setMsg('只有組長可以刪除本人或組員的重複送件（待處理／已補件／已退回）', 'err');
          return;
        }
        openDupDelete(row);
        return;
      }
      if (act === 'add-category') {
        const row = findCaseRow(id);
        if (!row || !canAddCategory(row)) return;
        startAddCategory(row);
        return;
      }
      if (act === 'edit-rejected') {
        /* 一般填寫人 canHandleRow 為 false，所以放在 canHandleRow 之前，自己再檢查一次 */
        const row = findCaseRow(id);
        if (!row || !canEditRejected(row)) {
          setMsg('只有填寫人本人、代理人或組長可以修改並重送', 'err');
          return;
        }
        void openRejectEdit(row, actBtn, 'rejected');
        return;
      }
      if (act === 'edit-pending') {
        /* T-216 待處理案件「修改案件」：同樣放在 canHandleRow 之前；後端 Worker 會再驗狀態與權限 */
        const row = findCaseRow(id);
        if (!row || !canEditPending(row)) {
          setMsg('只有填寫人本人、代理人或組長可以修改案件', 'err');
          return;
        }
        void openRejectEdit(row, actBtn, 'pending');
        return;
      }
      if (!canHandleRow((state.mine || []).find((x) => String(x.id) === String(id)))) return;
      if ((act === 'processing' || act === 'closed' || act === 'approve-toggle' || act === 'reject' || act === 'reject-toggle') && !canApproveReject()) return;
      if (act.indexOf('finfile-') === 0) {
        if (!canApproveReject()) return;
        if (act === 'finfile-rm') {
          const key = actBtn.getAttribute('data-finfile-key') || '';
          const idx = Number(actBtn.getAttribute('data-finfile-idx'));
          if (state.finBusy[String(id)]) return;
          const arr = finPickedList(key).slice();
          if (idx >= 0 && idx < arr.length) arr.splice(idx, 1);
          state.finFiles[key] = arr;
          rerenderFinPicker(key, id);
        } else if (act === 'finfile-add') {
          await manageFinanceFiles(id, 'add');
        } else if (act === 'finfile-del') {
          await manageFinanceFiles(id, 'del', actBtn.getAttribute('data-finfile-id'), actBtn.getAttribute('data-finfile-name'));
        }
        return;
      }
      if (act === 'reject-toggle' || act === 'approve-toggle') {
        const rejectBox = document.querySelector('[data-fin-reject-box="' + id + '"]');
        const approveBox = document.querySelector('[data-fin-approve-box="' + id + '"]');
        if (act === 'reject-toggle') {
          if (rejectBox) rejectBox.hidden = !rejectBox.hidden;
          if (approveBox) approveBox.hidden = true;
          if (rejectBox && !rejectBox.hidden) {
            document.getElementById('fin-reject-reason-' + id)?.focus();
          }
        } else {
          if (approveBox) approveBox.hidden = !approveBox.hidden;
          if (rejectBox) rejectBox.hidden = true;
          if (approveBox && !approveBox.hidden) {
            document.getElementById('fin-approve-note-' + id)?.focus();
          }
        }
        /* 金流明細表調閱申請的通過區：記住展開狀態，重繪（選檔、其他案件更新）後不會收起 */
        if (approveBox && approveBox.classList.contains('fin-approve-box--files')) {
          state.finApproveOpen[String(id)] = !approveBox.hidden;
        }
        return;
      }
      if (act === 'closed') {
        const finRow = (state.mine || []).find((x) => String(x.id) === String(id));
        if (finRow && isFinanceFileCase(finRow)) {
          await approveFinanceFileCase(id);
          return;
        }
      }
      if (actBtn.disabled || (act === 'closed' && state.finBusy[String(id)])) return; /* T-279 防重複送出 */
      actBtn.disabled = true;
      try {
        if (act === 'processing' || act === 'closed') {
          const noteEl = act === 'closed' ? document.getElementById('fin-approve-note-' + id) : null;
          let note = noteEl ? String(noteEl.value || '').trim() : '';
          let payDate;
          if (act === 'closed') {
            /* T-279：通過（結案）先跳出帳完成日對話框（必填類別必填、豁免類別選填；帶入通過備註可修改）；取消不送出 */
            state.finBusy[String(id)] = true;
            const ans = await askFinPayDate(id, note);
            if (!ans) {
              state.finBusy[String(id)] = false;
              actBtn.disabled = false;
              return;
            }
            note = ans.note;
            payDate = ans.date;
          }
          let out;
          try {
            out = await financeSetStatus(id, act, note, undefined, payDate);
          } finally {
            if (act === 'closed') state.finBusy[String(id)] = false;
          }
          if (act === 'closed' && out && out.omittedNote) {
            setMsg('已通過（結案）#' + id + '。通過備註尚未寫入（後端函式尚不接收備註）', 'ok');
          } else {
            setMsg(act === 'closed' ? '已通過（結案）#' + id + (payDate ? '（出帳完成日 ' + window.FinPayDate.format(payDate) + '）' : '') : '已改為處理中 #' + id, 'ok');
          }
        } else if (act === 'reject') {
          const ta = document.getElementById('fin-reject-reason-' + id);
          const reason = String(ta && ta.value || '').trim();
          if (!reason) {
            setMsg('請先填退件原因', 'err');
            ta?.focus();
            actBtn.disabled = false;
            return;
          }
          const rej = await financeReject(id, reason);
          const line = rej && rej.line;
          const lineOk = line && Number(line.recipients || 0) > 0;
          setMsg(
            lineOk
              ? ('已退件 #' + id + '，已 LINE 通知填寫人（共 ' + Number(line.recipients) + ' 人）')
              : ('已退件 #' + id + '（LINE 未送出：填寫人尚未綁定 LINE 或通知失敗，請自行告知對方至『已退回』案件點『修改並重送』）'),
            lineOk ? 'ok' : 'err'
          );
        }
      } catch (err) {
        setMsg(err.message || String(err), 'err');
        actBtn.disabled = false;
      }
    }
    $('fin-detail-list')?.addEventListener('click', onCaseListClick);
    const page = document.getElementById('page-finance');
    if (page && !state.finFileBound) {
      state.finFileBound = true;
      page.addEventListener('change', (e) => {
        const inp = e.target && e.target.closest && e.target.closest('input[data-finfile-input]');
        if (!inp) return;
        const key = inp.getAttribute('data-finfile-input') || '';
        const caseId = inp.getAttribute('data-fin-id') || '';
        const row = (state.mine || []).find((x) => String(x.id) === String(caseId));
        const files = Array.from(inp.files || []);
        try { inp.value = ''; } catch (_) { /* ignore */ }
        if (!row || !canApproveReject() || !canHandleRow(row) || state.finBusy[String(caseId)]) return;
        addFinPicked(key, caseId, files, key.indexOf('add-') === 0 ? financeFilesOf(row).length : 0);
      });
      page.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-fin-add-cat-cancel]')) {
        e.preventDefault();
        if (!state.busy) finishAddCategory();
        return;
      }
      if (e.target && e.target.closest && e.target.closest('[data-fin-add-cat-repick]')) {
        e.preventDefault();
        backToAddCategoryPick();
        return;
      }
      const pick = e.target && e.target.closest && e.target.closest('[data-fin-add-cat-pick]');
      if (pick) {
        e.preventDefault();
        const t = pick.getAttribute('data-fin-add-cat-pick') || '';
        if (t) pickAddCategoryType(t);
      }
    });
    page.addEventListener('input', (e) => {
        const ta = e.target && e.target.closest && e.target.closest('textarea[data-finfile-note]');
        if (ta) state.finApproveNote[ta.getAttribute('data-finfile-note') || ''] = ta.value;
      });
    }
    if (page && !state.cardDashBound) {
      state.cardDashBound = true;
      page.addEventListener('click', (e) => {
        const casesBox = e.target.closest('.fin-card-cases');
        if (casesBox && page.contains(casesBox)) {
          onCaseListClick(e);
          return;
        }
        const g = e.target.closest('[data-fin-card-status]');
        if (!g || !page.contains(g)) return;
        e.preventDefault();
        e.stopPropagation();
        const issueType = g.getAttribute('data-fin-card-issue') || '';
        const statusKey = g.getAttribute('data-fin-card-status') || 'wait';
        if (state.detailIssue === issueType && state.detailKey === statusKey && state.detailView === 'cases') {
          state.detailIssue = '';
          state.detailKey = '';
          state.detailView = '';
          state.openDetailId = '';
          state.finListMode = false;
          renderDash();
          return;
        }
        state.detailKey = statusKey;
        state.detailIssue = issueType;
        state.detailView = 'cases';
        /* 12/20 am4：改列在上方明細區（清單模式），不再 openIssueCard／scrollIntoView */
        state.finListMode = true;
        renderDash();
      });
    }
    const search = $('fin-dash-search');
    search?.addEventListener('input', () => {
      state.search = String(search.value || '');
      if (state.search && state.detailView === 'types') {
        /* 搜尋時仍可看七項過濾結果 */
      } else if (state.search && !state.detailKey && !state.detailIssue) {
        state.detailView = 'cases';
      }
      /* 12/20 am4：搜尋案件＝清單模式（清單關閉時 syncFinModeUi 會自動結束） */
      if (String(state.search || '').trim()) state.finListMode = true;
      if (isFinanceDash()) renderDashKeepScroll();
      else renderDash();
    });
    $('fin-dash-search-clear')?.addEventListener('click', () => {
      state.search = '';
      if (search) search.value = '';
      if (isFinanceDash()) renderDashKeepScroll();
      else renderDash();
    });
  }

  function placeExpandedBlocks() {
    const sharedHold = $('fin-shared-hold');
    const shared = $('fin-shared-block');
    const footerHold = $('fin-footer-hold');
    const footer = $('fin-footer-block');
    const openCard = document.querySelector('#page-finance .fin-issue-card.is-open');
    const openBody = openCard && openCard.querySelector('.fin-issue-body');
    if (!shared || !footer) return;
    if (openBody) {
      // 共享區置頂：地址旁有「這次要查哪種約」，不必先翻到包租金流項目
      if (shared.parentNode !== openBody || openBody.firstChild !== shared) {
        openBody.insertBefore(shared, openBody.firstChild);
      }
      if (footer.parentNode !== openBody || openBody.lastChild !== footer) {
        openBody.appendChild(footer);
      }
    } else {
      if (sharedHold) sharedHold.appendChild(shared);
      if (footerHold) footerHold.appendChild(footer);
    }
  }

  /** 展開後讓標題留在點擊時的畫面位置，內容往下長（不要整頁往上跳） */
  /** 2026-12-19：停止雙層 scrollBy 跳動，原地穩定展開 */
  function keepHeadStable() { /* no-op */ }

  /** 12/14 止付類別「其他」→ 顯示其他說明（草稿帶入、重設表單後也會經 syncPanels 同步） */
  function syncStopCategoryOther() {
    const wrap = $('fin-stop-category-other-wrap');
    if (wrap) wrap.hidden = checked('fin-stop-category') !== '其他';
    syncStopSignRequired();
  }

  /** 12/16 止付通知簽呈：選「包租轉租一起解約」→ 選填、提示「此類別免上傳簽呈」；其他類別（含未選）維持必填 */
  function syncStopSignRequired() {
    const req = stopSignRequired(checked('fin-stop-category'));
    const label = document.querySelector('label[for="fin-files-stop"]');
    if (label) {
      label.classList.toggle('hr-req', req);
      label.textContent = req ? '止付通知簽呈' : '止付通知簽呈（選填）';
    }
    const hint = $('fin-stop-sign-hint');
    if (hint) {
      hint.textContent = req ? STOP_SIGN_HINT_REQ : STOP_SIGN_HINT_FREE;
      hint.classList.toggle('is-free', !req);
    }
  }

  function syncPanels() {
    try { syncStopCategoryOther(); } catch (_) { /* ignore */ }
    const issue = checked('fin-issue');
    const pkgItem = checked('fin-pkg-item');
    const payItem = checked('fin-pay-item');
    const collectItem = checked('fin-collect-item');
    const genItem = checked('fin-gen-item');
    const officeItem = checked('fin-biz-item');
    const bizCase = checked('fin-biz-case');
    const bizAction = checked('fin-biz-action');
    const bizRoomAction = checked('fin-biz-room-action');
    const bizRefundAction = checked('fin-biz-refund-action');
    const bizIncome = checked('fin-biz-income');
    const invoiceType = checked('fin-invoice-type');
    const signedDone = checked('fin-signed-done');
    const renewTopup = checked('fin-renew-topup');
    const renewGap = checked('fin-gap');
    const refundGap = checked('fin-refund-gap');
    const feeChange = checked('fin-fee-change');
    const rematch = checked('fin-rematch-type');
    const refund = checked('fin-refund-type');
    const changeTarget = checked('fin-change-target');
    const landlordReason = checked('fin-landlord-reason');
    const tenantReason = checked('fin-tenant-reason');
    const genKind = checked('fin-gen-kind');

    const depositType = checked('fin-deposit-type');
    const docsPaths = pkgDocsPaths();
    const pkgDocsList = resolvePkgDocsList();
    const pkgDocs = pkgDocsList.join('、');
    const hasRoommate = checked('fin-has-roommate');
    applyReceivableUi();
    const receivableChecked = Array.from(document.querySelectorAll('#page-finance input[name="fin-receivable"]:checked')).map((x) => x.value);
    const showIntake = issue === ISSUE_PKG && PKG_INTAKE.includes(pkgItem);
    const showContract = issue === ISSUE_PKG && PKG_CONTRACT.includes(pkgItem);
    const showDeposit = showIntake && Array.isArray(DEPOSIT_BY_PKG[pkgItem]) && DEPOSIT_BY_PKG[pkgItem].length > 0;
    const showDocs = showIntake && pkgItem !== PKG_RENEW_PKG;
    const showTopup = issue === ISSUE_PKG && pkgItem === PKG_RENEW_PKG;
    const showTopupAmt = showTopup && renewTopup === '是';
    const showDepositFile = showDeposit && !!depositType;
    const showSignPick = showDocs && docsPaths.includes(DOCS_PATH_SIGN);
    const showDocsFile = showDocs && !!pkgDocs;
    const showReceivableOther = showIntake && receivableChecked.includes('其他');
    const showRoommateYes = issue === ISSUE_PKG && pkgItem === PKG_REMATCH && hasRoommate === '有';
    const showEmergency = issue === ISSUE_PKG && PKG_EMERGENCY.includes(pkgItem);

    syncDepositOptions(pkgItem);
    syncUploadLabels(depositType, pkgDocsList, pkgItem);
    syncLeaseKindUi();
    syncLookupModeUi();

    document.querySelectorAll('#page-finance [data-fin-panel]').forEach((el) => {
      const keys = String(el.getAttribute('data-fin-panel') || '').split('|');
      el.classList.toggle('is-open', keys.includes(issue));
    });
    document.querySelectorAll('#page-finance [data-fin-card]').forEach((el) => {
      const open = !!issue && el.getAttribute('data-fin-card') === issue;
      el.classList.toggle('is-open', open);
      const go = el.querySelector('.fin-issue-go');
      if (go) go.textContent = open ? '收合' : '進入';
      const head = el.querySelector('.fin-issue-head');
      if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    try { syncFinModeUi(); } catch (_) { /* ignore */ }
    document.querySelectorAll('#page-finance [data-fin-when]').forEach((el) => {
      const rule = String(el.getAttribute('data-fin-when') || '');
      let ok = false;
      if (rule.startsWith('pkg:')) ok = issue === ISSUE_PKG && pkgItem === rule.slice(4);
      else if (rule.startsWith('pay:')) ok = issue === ISSUE_PAY && payItem === rule.slice(4);
      else if (rule === 'pay-tx-date') ok = issue === ISSUE_PAY && PAY_TX_DATE.includes(payItem);
      else if (rule === 'pay-passbook') ok = issue === ISSUE_PAY && PAY_PASSBOOK.includes(payItem);
      else if (rule === 'pay-overpay') ok = issue === ISSUE_PAY && PAY_OVERPAY_DOCS.includes(payItem);
      else if (rule.startsWith('collect:')) ok = issue === ISSUE_COLLECT && collectItem === rule.slice(8);
      else if (rule === 'issue-supp') ok = issue === ISSUE_SUPP;
      else if (rule.startsWith('gen:')) ok = issue === ISSUE_GEN && genItem === rule.slice(4);
      else if (rule.startsWith('biz:')) ok = issue === ISSUE_OFFICE && officeItem === rule.slice(4);
      else if (rule === 'pkg-lease') ok = issue === ISSUE_PKG;
      else if (rule === 'pkg-contract') ok = showContract;
      else if (rule === 'pkg-intake') ok = showIntake;
      else if (rule === 'pkg-deposit') ok = showDeposit;
      else if (rule === 'pkg-docs') ok = showDocs;
      else if (rule === 'docs-sign-pick') ok = showSignPick;
      else if (rule === 'docs-sign-district') {
        ok = showSignPick && PKG_SIGN_TO_DISTRICT.includes(pkgItem);
      }
      else if (rule === 'docs-to-district') {
        ok = showDocs && PKG_SIGN_TO_DISTRICT.includes(pkgItem) &&
          (docsPaths.includes('信任租') || docsPaths.includes(DOCS_PATH_SIGN));
      }
      else if (rule === 'deposit-file') ok = showDepositFile;
      else if (rule === 'docs-file') ok = showDocsFile;
      else if (rule === 'receivable-other') ok = showReceivableOther;
      else if (rule === 'roommate-yes') ok = showRoommateYes;
      else if (rule === 'pkg-emergency') ok = showEmergency;
      else if (rule === 'deposit-topup') ok = showTopup;
      else if (rule === 'topup-yes') ok = showTopupAmt;
      else if (rule === 'gap-yes') ok = renewGap === '是';
      else if (rule === 'refund-sublease-term') {
        ok = issue === ISSUE_PKG && pkgItem === PKG_REFUND && refund === REFUND_SUBLEASE_TERM;
      }
      else if (rule === 'refund-gap-yes') {
        ok = issue === ISSUE_PKG && pkgItem === PKG_REFUND && refund === REFUND_SUBLEASE_TERM && refundGap === '有';
      }
      else if (rule === 'refund-gap-no') {
        ok = issue === ISSUE_PKG && pkgItem === PKG_REFUND && refund === REFUND_SUBLEASE_TERM && refundGap === '無';
      }
      else if (rule === 'fee-change') ok = feeChange === '改變費用';
      else if (rule === 'rematch-people') ok = !!rematch;
      else if (rule === 'refund-info') ok = !!refund || pkgItem === PKG_REFUND;
      else if (rule === 'change-landlord') ok = changeTarget === '包租契約-房東';
      else if (rule === 'change-tenant') ok = changeTarget === '轉租契約-房客';
      else if (rule === 'change-party-names') {
        ok = (changeTarget === '包租契約-房東' && (
          landlordReason === '房東-繼承(房東死亡)' ||
          landlordReason === '房東-買賣' ||
          landlordReason === '房東-更名'
        )) || (changeTarget === '轉租契約-房客' && (
          tenantReason === '房客-繼承(房客死亡)' ||
          tenantReason === '房客-更名'
        ));
      }
      else if (rule === 'll-inherit') ok = changeTarget === '包租契約-房東' && landlordReason === '房東-繼承(房東死亡)';
      else if (rule === 'll-sale') ok = changeTarget === '包租契約-房東' && landlordReason === '房東-買賣';
      else if (rule === 'll-rename') ok = changeTarget === '包租契約-房東' && landlordReason === '房東-更名';
      else if (rule === 'll-passbook-pick') ok = changeTarget === '包租契約-房東' && landlordReason === '房東-更換存摺';
      else if (rule === 'pb-apply') ok = changeTarget === '包租契約-房東' && landlordReason === '房東-更換存摺' && checked('fin-passbook-why') === '社宅如有申請異動';
      else if (rule === 'pb-frozen') ok = changeTarget === '包租契約-房東' && landlordReason === '房東-更換存摺' && checked('fin-passbook-why') === '因帳戶被凍結';
      else if (rule === 'tn-inherit') ok = changeTarget === '轉租契約-房客' && tenantReason === '房客-繼承(房客死亡)';
      else if (rule === 'tn-rename') ok = changeTarget === '轉租契約-房客' && tenantReason === '房客-更名';
      else if (rule === 'tn-passbook-pick') ok = changeTarget === '轉租契約-房客' && tenantReason === '房客-更換存摺';
      else if (rule === 'tn-pb-apply') {
        ok = changeTarget === '轉租契約-房客' && tenantReason === '房客-更換存摺' &&
          checked('fin-tenant-passbook-why') === '社宅如有申請異動';
      }
      else if (rule === 'passbook') {
        ok = (changeTarget === '包租契約-房東' && landlordReason === '房東-更換存摺') ||
          (changeTarget === '轉租契約-房客' && tenantReason === '房客-更換存摺');
      } else if (rule === 'gen-intake') {
        ok = issue === ISSUE_GEN && !!genItem && genItem !== GEN_CANCEL;
      } else if (rule === 'gen-lease-docs') {
        ok = issue === ISSUE_GEN && !!genItem && genItem !== GEN_CANCEL &&
          (genKind === GEN_KIND_SIMPLE || genKind === GEN_KIND_MANAGE);
      } else if (rule === 'gen-manage-doc') {
        ok = issue === ISSUE_GEN && !!genItem && genItem !== GEN_CANCEL && genKind === GEN_KIND_MANAGE;
      } else if (rule === 'gen-manage') {
        ok = issue === ISSUE_GEN && !!genItem && genItem !== GEN_CANCEL && genKind === GEN_KIND_MANAGE;
      }
      else if (rule === 'biz-contract') ok = officeItem === BIZ_CONTRACT;
      else if (rule === 'biz-room') ok = officeItem === BIZ_ROOM;
      else if (rule === 'biz-refund') ok = officeItem === BIZ_REFUND;
      else if (rule === 'biz-postage') ok = officeItem === BIZ_POST;
      else if (rule.startsWith('biz-')) {
        const isBiz = issue === ISSUE_OFFICE;
        const isA = isBiz && officeItem === BIZ_CONTRACT;
        const isB = isBiz && officeItem === BIZ_ROOM;
        const isC = isBiz && officeItem === BIZ_POST;
        const isD = isBiz && officeItem === BIZ_REFUND;
        const aBoth = isA && bizAction === BIZ_ACT_BOTH;
        const aCheck = isA && bizAction === BIZ_ACT_CHECK;
        const aInv = isA && bizAction === BIZ_ACT_INV;
        const bBoth = isB && bizRoomAction === BIZ_ACT_BOTH;
        const bCheck = isB && bizRoomAction === BIZ_ACT_CHECK;
        const bInv = isB && bizRoomAction === BIZ_ACT_INV;
        const dInv = isD && bizRefundAction === BIZ_REFUND_INV;
        const dOnly = isD && bizRefundAction === BIZ_REFUND_ONLY;
        const signedYes = signedDone === '是';
        const signedNo = signedDone === '否';
        const aCheckPath = aCheck || (aBoth && signedNo);
        const aBothYes = aBoth && signedYes;
        const aInvYes = aInv && signedYes;
        const roomReady = isB && !!bizIncome;
        const roomCheck = roomReady && (bBoth || bCheck);
        const roomInv = roomReady && (bBoth || bInv);
        const roomMeet = roomReady && bizIncome === BIZ_INCOME_ROOM;
        const roomOffice = roomReady && bizIncome === BIZ_INCOME_OFFICE;
        const roomBrand = roomReady && bizIncome === BIZ_INCOME_BRAND;
        const roomCopy = roomReady && isBizCopyIncome(bizIncome);
        const meetCheck = roomMeet && (bBoth || bCheck);
        const meetInvOnly = roomMeet && bInv;
        const officeCheck = roomOffice && (bBoth || bCheck);
        const officeInvOnly = roomOffice && bInv;
        const brandCheck = roomBrand && (bBoth || bCheck);
        const copyCheck = roomCopy && (bBoth || bCheck);
        const needInv = aBothYes || aInvYes || roomInv || dInv;
        if (rule === 'biz-copy-month') ok = isB && isBizCopyIncome(bizIncome);
        else if (rule === 'biz-signed') ok = aBoth || aInv;
        else if (rule === 'biz-signed-to-check') ok = aBoth && signedNo;
        else if (rule === 'biz-signed-block') ok = aInv && signedNo;
        else if (rule === 'biz-check') {
          ok = isC || aCheckPath || aBothYes || roomCheck;
        } else if (rule === 'biz-check-client') {
          ok = isC || aCheckPath || aBothYes || officeCheck || brandCheck;
        } else if (rule === 'biz-check-simple') {
          ok = isC || aCheckPath || aBothYes || brandCheck || copyCheck;
        } else if (rule === 'biz-check-cash') {
          ok = copyCheck;
        } else if (rule === 'biz-check-remit-meta') {
          ok = isC || aCheckPath || aBothYes || (roomCheck && !roomCopy);
        } else if (rule === 'biz-check-amounts') {
          ok = (roomCheck && roomMeet) || officeCheck;
        } else if (rule === 'biz-check-room') {
          ok = roomCheck && roomMeet;
        } else if (rule === 'biz-check-office') {
          ok = officeCheck;
        } else if (rule === 'biz-meet-schedule') {
          ok = meetCheck;
        } else if (rule === 'biz-meet-inv-schedule') {
          ok = meetInvOnly;
        } else if (rule === 'biz-contract-info') {
          ok = aCheckPath || aBothYes;
        } else if (rule === 'biz-contract-extra') {
          // 郵資費／商牌只留給工商登記；辦公室出租的合約資訊不顯示這兩欄
          ok = (aCheckPath || aBothYes) && bizCase === '工商登記';
        } else if (rule === 'biz-invoice') {
          ok = needInv;
        } else if (rule === 'biz-invoice-item') {
          ok = dInv;
        } else if (rule === 'biz-invoice-client') {
          // 規格：會議室租借／影印／傳真費的發票區不再顯示「客戶資訊」；其他路徑本來就不顯示
          ok = false;
        } else if (rule === 'biz-invoice-office-room') {
          ok = officeInvOnly;
        } else if (rule === 'biz-invoice-detail') {
          ok = needInv && !!invoiceType;
        } else if (rule === 'biz-invoice-3') {
          ok = needInv && invoiceType === BIZ_INV_3;
        } else if (rule === 'biz-refund-info') {
          ok = dInv || dOnly;
        }
      }
      const wasOpen = el.classList.contains('is-open');
      el.classList.toggle('is-open', !!ok);
      if (state.restoring) return;
      if (wasOpen && !ok && (rule === 'pkg-intake' || rule === 'pkg-deposit' || rule === 'pkg-docs' || rule === 'docs-sign-pick' || rule === 'deposit-topup' || rule === 'topup-yes' || rule === 'receivable-other' || rule === 'pkg-contract')) {
        clearFields(el);
        if (rule === 'topup-yes') {
          state.files.topup = [];
          renderFiles('topup');
        }
        if (rule === 'pkg-contract') {
          state.files.contract = [];
          renderFiles('contract');
        }
      }
      if (wasOpen && !ok && rule === 'deposit-file') {
        state.files.deposit = [];
        renderFiles('deposit');
      }
      if (wasOpen && !ok && rule === 'docs-file') {
        state.files.sign = [];
        renderFiles('sign');
      }
      if (wasOpen && !ok && rule === 'receivable-other') {
        state.files.receivable = [];
        renderFiles('receivable');
      }
      if (wasOpen && !ok && rule === 'gen-lease-docs') {
        state.files.genLeaseAuth = [];
        state.files.genLeaseContract = [];
        state.files.genManageAuth = [];
        renderFiles('genLeaseAuth');
        renderFiles('genLeaseContract');
        renderFiles('genManageAuth');
      }
      if (wasOpen && !ok && rule === 'gen-manage-doc') {
        state.files.genManageAuth = [];
        renderFiles('genManageAuth');
      }
      if (wasOpen && !ok && rule === 'gen:' + GEN_CANCEL) {
        state.files.genCancel = [];
        renderFiles('genCancel');
        clearFields(el);
      }
      if (wasOpen && !ok && rule === 'change-party-names') {
        clearFields(el);
      }
      if (wasOpen && !ok && rule === 'biz-invoice-item') {
        clearFields(el);
      }
      if (wasOpen && !ok && rule === 'biz-contract-extra') {
        clearFields(el);
      }
      if (wasOpen && !ok && rule === 'roommate-yes') {
        resetRoommates();
      }
      if (wasOpen && !ok && rule === 'pkg-emergency') {
        resetEmergency();
      }
      if (wasOpen && !ok && rule === 'gap-yes') {
        state.files.gap = [];
        renderFiles('gap');
      }
      if (wasOpen && !ok && (rule === 'refund-sublease-term' || rule === 'refund-gap-yes' || rule === 'refund-gap-no')) {
        clearFields(el);
        if (rule === 'refund-gap-yes' || rule === 'refund-sublease-term') {
          state.files.refundGap = [];
          renderFiles('refundGap');
        }
      }
      if (wasOpen && !ok && rule === 'pkg:' + PKG_REFUND) {
        state.files.cancelSheet = [];
        renderFiles('cancelSheet');
      }
      if (wasOpen && !ok && rule === 'pay-tx-date') {
        clearFields(el);
      }
      if (wasOpen && !ok && rule === 'pay-passbook') {
        state.files.payPassbook = [];
        state.files.payOrigin = [];
        renderFiles('payPassbook');
        renderFiles('payOrigin');
      }
      if (wasOpen && !ok && rule === 'pay-overpay') {
        state.files.payPassbook = [];
        state.files.payOrigin = [];
        renderFiles('payPassbook');
        renderFiles('payOrigin');
      }
      if (wasOpen && !ok && (rule === 'pay:' + PAY_CANCEL || rule === 'pay:' + PAY_CORRECT)) {
        clearFields(el);
      }
    });
    const legacyCopy = $('fin-biz-income-legacy-wrap');
    if (legacyCopy) legacyCopy.hidden = checked('fin-biz-income') !== '影印/傳真費';
    if (showRoommateYes && !$('fin-roommate-list')?.children?.length) renderRoommateRows();
    if (showEmergency && $('fin-emg-list') && !$('fin-emg-list').getAttribute('data-ready')) renderEmergencyRows();
    ensureLlDocUploads();
    const activeSet = activeLlDocSet();
    if (state._llDocSet !== activeSet) {
      if (!state.restoring) clearLlDocFiles(activeSet);
      state._llDocSet = activeSet;
    }
    const addrLab = $('fin-address-label');
    if (addrLab) {
      const addrRequired = !!issue && issue !== ISSUE_OFFICE;
      addrLab.classList.toggle('hr-req', addrRequired);
    }
    const noteLab = $('fin-note-label');
    const noteEl = $('fin-note');
    if (noteLab) {
      const noteRequired = issue === ISSUE_COLLECT;
      noteLab.classList.toggle('hr-req', noteRequired);
      if (noteEl) noteEl.placeholder = noteRequired ? '必填' : '選填';
    }
    const buyerLab = $('fin-invoice-buyer-label');
    const buyerEl = $('fin-invoice-buyer');
    if (buyerLab) {
      const inv3 = invoiceType === BIZ_INV_3;
      buyerLab.textContent = inv3 ? '買受人' : '買受人（選填）';
      buyerLab.classList.toggle('hr-req', inv3);
      if (buyerEl) buyerEl.placeholder = inv3 ? '' : '選填';
    }
    placeSharedPropertyFields();
    placeExpandedBlocks();
    syncOther();
    applyReceivableUi();
    renderInlineCheck();
  }

  function hideCompanyAddrFields() {
    const issue = checked('fin-issue');
    return issue === ISSUE_OFFICE || issue === ISSUE_GEN;
  }

  function clearGenCompareResidue() {
    state.companyCompare = null;
    state.cmpAddrNoMatch = null;
    state.cmpStale = false;
    setCmpStatus('');
  }

  function placeSharedPropertyFields() {
    const isOffice = checked('fin-issue') === ISSUE_OFFICE;
    const isGen = checked('fin-issue') === ISSUE_GEN;
    /* T-155 ISSUE_PAY：查公司資料按鈕照常顯示（可查可手填），不清掉已查到的資料 */
    const isPayOpt = payLookupOptionalActive();
    const manual = isGen;
    const hideAddr = isOffice;
    const hideLookup = hideAddr || manual;
    const officeBlock = $('fin-office-block');
    const addrBlock = $('fin-address-block');
    const addrHint = $('fin-addr-hint');
    const addrGuide = $('fin-addr-guide');
    const addrBtn = $('fin-addr-lookup');
    const addrInput = $('fin-address');
    const pickWrap = $('fin-addr-pick-wrap');
    const leaseWrap = $('fin-lease-pick-wrap');
    const names = $('fin-party-names');
    if (officeBlock) officeBlock.hidden = !!isOffice;
    if (addrBlock) addrBlock.hidden = !!hideAddr;
    /* 導引第①步是包租金流「新約／舊約」，ISSUE_PAY 改用下方提示 */
    if (addrGuide) addrGuide.hidden = !!(hideLookup || isPayOpt);
    /* 一般宅免比對：暫存還原／新增案件類別切過來時，清掉舊的比對結果與紅字，不殘留阻擋 */
    if (isGen) clearGenCompareResidue();
    if (addrHint) {
      if (isGen) {
        addrHint.hidden = false;
        addrHint.textContent = '一般宅請直接手填物件地址與房東／房客姓名；送出前請在最下方檢核表逐項確認。';
      } else if (isPayOpt) {
        addrHint.hidden = false;
        addrHint.textContent = PAY_LOOKUP_HINT;
      } else {
        addrHint.hidden = true;
      }
    }
    if (addrBtn) addrBtn.hidden = !!hideLookup;
    if (addrInput) {
      addrInput.placeholder = manual
        ? '請手填物件地址'
        : (isPayOpt ? '輸入地址後可按查公司資料，或直接手填' : '輸入地址後按查公司資料');
    }
    const autoPh = isPayOpt ? '可按「查公司資料」帶入，或直接手填' : '按「查公司資料」後自動帶入';
    if (!hideLookup) {
      ['fin-landlord', 'fin-tenant', 'fin-cmp-rent', 'fin-cmp-mgmt', 'fin-cmp-deposit'].forEach((id) => {
        const el = $(id);
        if (el) el.placeholder = autoPh;
      });
      const caseType = $('fin-cmp-case-type');
      if (caseType && caseType.options[0] && !caseType.options[0].value) {
        caseType.options[0].textContent = autoPh;
      }
    } else if (manual) {
      ['fin-landlord', 'fin-tenant'].forEach((id) => {
        const el = $(id);
        if (el) el.placeholder = '請手填姓名';
      });
    }
    if (hideLookup) {
      if (pickWrap) {
        pickWrap.hidden = true;
        setAddrPickOpen(false);
      }
      if (leaseWrap) leaseWrap.hidden = true;
      clearAddrPick();
      clearLeasePick();
    }
    if (names) {
      if (isOffice) {
        names.hidden = true;
      } else {
        names.hidden = false;
        if (addrBlock && addrBlock.parentNode) {
          addrBlock.parentNode.insertBefore(names, addrBlock.nextSibling);
        }
      }
    }
    const escrowBlock = $('fin-escrow-staff-block');
    if (escrowBlock) escrowBlock.hidden = !!isOffice;
    syncSubmitEnabled();
  }

  function activeLlDocSet() {
    const changeTarget = checked('fin-change-target');
    const reason = checked('fin-landlord-reason');
    const why = checked('fin-passbook-why');
    const tnReason = checked('fin-tenant-reason');
    const tnWhy = checked('fin-tenant-passbook-why');
    if (changeTarget === '包租契約-房東') {
      if (reason === '房東-繼承(房東死亡)') return 'll-inherit';
      if (reason === '房東-買賣') return 'll-sale';
      if (reason === '房東-更名') return 'll-rename';
      if (reason === '房東-更換存摺' && why === '社宅如有申請異動') return 'pb-apply';
      if (reason === '房東-更換存摺' && why === '因帳戶被凍結') return 'pb-frozen';
    }
    if (changeTarget === '轉租契約-房客') {
      if (tnReason === '房客-繼承(房客死亡)') return 'tn-inherit';
      if (tnReason === '房客-更名') return 'tn-rename';
      if (tnReason === '房客-更換存摺' && tnWhy === '社宅如有申請異動') return 'tn-pb-apply';
    }
    return '';
  }

  function needChangePartyNames(payload) {
    if (payload.changeTarget === '包租契約-房東') {
      return payload.landlordReason === '房東-繼承(房東死亡)' ||
        payload.landlordReason === '房東-買賣' ||
        payload.landlordReason === '房東-更名';
    }
    if (payload.changeTarget === '轉租契約-房客') {
      return payload.tenantReason === '房客-繼承(房客死亡)' ||
        payload.tenantReason === '房客-更名';
    }
    return false;
  }

  function clearLlDocFiles(exceptSet) {
    Object.keys(LL_DOC_SETS).forEach((setId) => {
      if (setId === exceptSet) return;
      (LL_DOC_SETS[setId] || []).forEach((d) => {
        state.files[d.key] = [];
        renderFiles(d.key);
      });
    });
  }

  function ensureLlDocUploads() {
    document.querySelectorAll('#page-finance [data-fin-doc-set]').forEach((wrap) => {
      const setId = wrap.getAttribute('data-fin-doc-set');
      const docs = LL_DOC_SETS[setId] || [];
      if (wrap.dataset.built === '1') return;
      wrap.dataset.built = '1';
      wrap.innerHTML = docs.map((d) =>
        `<div class="hr-field hr-files fin-doc-item">
          <label class="hr-req" for="fin-files-${esc(d.key)}">${esc(d.label)}</label>
          <input id="fin-files-${esc(d.key)}" type="file" multiple accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,image/*" data-fin-doc-input="${esc(d.key)}">
          <ul class="hr-file-list" data-fin-file-list="${esc(d.key)}"></ul>
        </div>`
      ).join('');
    });
  }

  function syncUploadLabels(depositType, pkgDocsList, pkgItem) {
    const list = Array.isArray(pkgDocsList) ? pkgDocsList : [];
    const depLab = $('fin-files-deposit-label');
    if (depLab) depLab.textContent = DEPOSIT_FILE_LABEL[depositType] || '押金證明上傳';
    const docsLab = $('fin-files-sign-label');
    if (docsLab) docsLab.textContent = pkgDocsFileLabel(list);
    const docsHint = $('fin-files-sign-hint');
    if (docsHint) {
      const toDistrict = PKG_SIGN_TO_DISTRICT.includes(pkgItem) &&
        list.some((d) => d === '信任租' || DOCS_WITH_SIGN.includes(d));
      docsHint.textContent = toDistrict
        ? '請依所選項目上傳對應檔案（圖片／PDF／Word／Excel）。信任租或簽呈呈至區協理即可。'
        : '請依所選項目上傳對應檔案（圖片／PDF／Word／Excel）。';
    }
  }

  function roommateValues() {
    return Array.from(document.querySelectorAll('#page-finance .fin-roommate-name'))
      .map((el) => String(el.value || '').trim())
      .filter(Boolean);
  }

  function renderRoommateRows() {
    const list = $('fin-roommate-list');
    if (!list) return;
    const n = Math.max(1, Math.min(MAX_ROOMMATES, state.roommateCount || 1));
    state.roommateCount = n;
    const prev = Array.from(list.querySelectorAll('.fin-roommate-name')).map((el) => el.value);
    list.innerHTML = Array.from({ length: n }, (_, i) => {
      const v = esc(prev[i] || '');
      const rm = n > 1
        ? `<button type="button" class="fin-roommate-rm" data-fin-rm-roommate="${i}">移除</button>`
        : '';
      return `<div class="hr-field fin-roommate-row">
        <label class="hr-req" for="fin-roommate-${i}">共住人姓名 ${i + 1}</label>
        <div class="fin-roommate-row-inner">
          <input id="fin-roommate-${i}" class="fin-roommate-name" type="text" maxlength="40" placeholder="必填" value="${v}">
          ${rm}
        </div>
      </div>`;
    }).join('');
    const addBtn = $('fin-add-roommate');
    if (addBtn) addBtn.hidden = n >= MAX_ROOMMATES;
  }

  function resetRoommates() {
    state.roommateCount = 1;
    renderRoommateRows();
  }

  /* ===== 緊急聯絡人（送件端，12/14） ===== */
  function emergencyRowValues() {
    return Array.from(document.querySelectorAll('#page-finance #fin-emg-list .fin-emg-row')).map((row) => ({
      name: String(row.querySelector('.fin-emg-name')?.value || '').trim(),
      relation: String(row.querySelector('.fin-emg-rel')?.value || '').trim(),
      phone: String(row.querySelector('.fin-emg-phone')?.value || '').trim()
    }));
  }

  /** values 有給就用它，否則保留畫面上現有的值 */
  function renderEmergencyRows(values) {
    const list = $('fin-emg-list');
    if (!list) return;
    const prev = Array.isArray(values) ? values : emergencyRowValues();
    const raw = Number(state.emergencyCount);
    const n = Math.max(0, Math.min(MAX_EMERGENCY, Number.isFinite(raw) ? raw : EMERGENCY_DEFAULT_ROWS));
    state.emergencyCount = n;
    list.innerHTML = n
      ? Array.from({ length: n }, (_, i) => {
          const k = i + 1;
          return `<div class="fin-emg-row" data-fin-emg-row="${i}">
        <div class="fin-emg-row-head">
          <span class="fin-emg-row-title">緊急聯絡人 ${k}</span>
          <button type="button" class="fin-roommate-rm" data-fin-rm-emergency="${i}">移除</button>
        </div>
        <div class="fin-emg-grid">
          <div class="hr-field"><label for="fin-emg-name-${k}">姓名</label><input id="fin-emg-name-${k}" class="fin-emg-name" type="text" maxlength="${EMERGENCY_TEXT_MAX}" autocomplete="off"></div>
          <div class="hr-field"><label for="fin-emg-rel-${k}">關係</label><input id="fin-emg-rel-${k}" class="fin-emg-rel" type="text" maxlength="${EMERGENCY_TEXT_MAX}" placeholder="例如：父母／配偶／子女／朋友" autocomplete="off"></div>
          <div class="hr-field"><label for="fin-emg-phone-${k}">電話</label><input id="fin-emg-phone-${k}" class="fin-emg-phone" type="tel" maxlength="${EMERGENCY_PHONE_MAX}" inputmode="tel" placeholder="例如：0912-345-678" autocomplete="off"></div>
        </div>
      </div>`;
        }).join('')
      : '<p class="fin-emg-empty">目前沒有緊急聯絡人，可按下方「＋新增緊急聯絡人」。</p>';
    /* 值一律用 DOM 設定，不經 HTML 字串 */
    list.querySelectorAll('.fin-emg-row').forEach((row, i) => {
      const g = prev[i] || {};
      row.querySelector('.fin-emg-name').value = g.name || '';
      row.querySelector('.fin-emg-rel').value = g.relation || '';
      row.querySelector('.fin-emg-phone').value = g.phone || '';
    });
    list.setAttribute('data-ready', '1');
    const addBtn = $('fin-add-emergency');
    if (addBtn) {
      addBtn.disabled = n >= MAX_EMERGENCY;
      addBtn.title = n >= MAX_EMERGENCY ? '最多 ' + MAX_EMERGENCY + ' 組' : '';
    }
  }

  function resetEmergency() {
    state.emergencyCount = EMERGENCY_DEFAULT_ROWS;
    renderEmergencyRows([]);
  }

  function renderFiles(key) {
    const keys = key ? [key] : Object.keys(state.files);
    keys.forEach((k) => {
      const lists = document.querySelectorAll('[data-fin-file-list="' + k + '"]');
      if (!lists.length) return;
      const arr = state.files[k] || [];
      const html = arr.length
        ? arr.map((f, i) =>
            `<li><span>${esc(f.name)}</span><button type="button" data-fin-rm-key="${k}" data-fin-rm="${i}">移除</button></li>`
          ).join('')
        : '';
      lists.forEach((list) => { list.innerHTML = html; });
    });
  }

  async function uploadSelected(files) {
    assertNotCsReadonly(); /* T-256 唯讀 */
    if (!files.length) return [];
    const sb = sbClient();
    if (!sb) throw new Error('尚未設定 Supabase 連線');
    const out = [];
    for (const file of files) {
      const ext = fileExt(file.name, file.type);
      if (!ext) throw new Error('不支援的檔案：' + (file.name || ''));
      /* T-207：準備上傳與上傳本身遇網路瞬斷各自自動重試 1 次 */
      const prep = await withNetRetry(() => rpc('fin_report_prepare_upload', { p_token: token(), p_ext: ext }));
      if (!prep?.ok) throw new Error(prep?.error || '無法準備上傳');
      await r2DualWrite(prep.path, file, file.type || 'application/octet-stream');
      const error = await storageUploadWithRetry(sb, 'fin-report', prep.path, file, {
        contentType: file.type || 'application/octet-stream',
        upsert: false
      });
      if (error) {
        const e = new Error(error.message || '上傳失敗');
        if (isNetworkError(error)) e.finNetworkError = true;
        throw e;
      }
      out.push({
        path: prep.path,
        url: prep.publicUrl,
        name: String(file.name || prep.path).slice(0, 120),
        kind: isImageExt(ext) ? 'image' : 'file'
      });
    }
    return out;
  }

  /* ===== 已退回案件：「修改／補件」視窗（處長 12/10 15:25：直接在已退回那邊加按鈕讓他們修改補件） ===== */
  let reditCopying = 0; /* T-207：補件視窗讀檔中的檔案數 */
  const REDIT_HIDDEN_KEYS = new Set([
    'companyCompare', 'systemDataPendingFix', 'leaseStart', 'leaseEnd', 'leasePick', 'editHistory', 'resubmittedAt',
    /* 暫停止付紀錄（處長 12/11）：由 fin_report_pause_stop 寫入，補件時不可編輯、不送出 */
    'stopPaused', 'stopPausedAt', 'stopPausedBy', 'stopPauseReason',
    'escrow_staff'
  ].concat(BACKOFFICE_PAYLOAD_KEYS));
  const REDIT_READONLY_KEYS = new Set(['originSerial', 'originAddress']);
  const REDIT_TEXTAREA_KEYS = new Set([
    'note', 'reason', 'changeNote', 'abnormalNote', 'bizCheckNote', 'bizInvoiceNote', 'bizRefundNote', 'passbookNote', 'missingItems'
  ]);
  const REDIT_MISSING_MSG = '修改補件功能尚未啟用（後端更新中），請先聯絡財務部協助處理';
  const REDIT_MAX_TEXT = 500;

  /* ===== T-216 待處理案件「修改案件」：get／save 走獨立 Worker skyfun-finance-edit（資料庫函式未新增，防呆在 Worker） ===== */
  const FIN_EDIT_BASE = String(window.SKYFUN_FIN_EDIT_BASE || 'https://skyfun-finance-edit.dahwork123.workers.dev').replace(/\/+$/, '');
  /** 兩種模式的文字：rejected＝已退回「修改並重送」（既有 RPC）、pending＝待處理「修改案件」（Worker） */
  const REDIT_MODE_TEXT = {
    rejected: {
      btn: '修改並重送',
      title: '修改並重送',
      noteLabel: '重送說明（選填）',
      notePh: '例如：已更正押金金額、補上存摺影本',
      submit: '修改並重送',
      busy: '重送中…',
      openFail: '無法開啟修改並重送',
      empty: '請修改欄位或補傳附件，再按修改並重送',
      noField: '此案件沒有可修改的欄位，可直接補傳附件或填重送說明。'
    },
    pending: {
      btn: '修改案件',
      title: '修改案件',
      noteLabel: '修改說明（選填）',
      notePh: '例如：押金金額填錯，已更正',
      submit: '儲存修改',
      busy: '儲存中…',
      openFail: '無法開啟修改案件',
      empty: '請修改欄位或附件，再按儲存',
      noField: '此案件沒有可修改的欄位，可直接補傳附件或填修改說明。'
    }
  };
  const FIN_STATUS_TEXT = { submitted: '待處理', resubmitted: '已補件・待處理', processing: '處理中', rejected: '已退回', closed: '已結案' };

  function reditModeText(mode) {
    return REDIT_MODE_TEXT[mode === 'pending' ? 'pending' : 'rejected'];
  }

  /** 呼叫 Worker；回傳 JSON（{ok,...}），HTTP 狀態碼放在 res.httpStatus。不把 token 放進網址。 */
  async function finEditCall(path, body) {
    if (isCsReadonly()) return { ok: false, error: FIN_CS_READONLY_MSG, code: 'FIN_CS_READONLY' };
    let resp;
    try {
      resp = await fetch(FIN_EDIT_BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ token: token() }, body || {}))
      });
    } catch (_) {
      throw new Error('無法連線到修改服務，請稍後再試');
    }
    let data = null;
    try { data = await resp.json(); } catch (_) { data = null; }
    if (!data || typeof data !== 'object') {
      return { ok: false, error: '修改服務暫時無法使用（HTTP ' + resp.status + '），請稍後再試', httpStatus: resp.status };
    }
    data.httpStatus = resp.status;
    return data;
  }

  function reditMissingRpc(msg, code) {
    return String(code || '') === 'PGRST202' ||
      /Could not find the function|PGRST202|does not exist/i.test(String(msg || ''));
  }

  function reditWhen(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
  }

  function reditSplitList(text) {
    return String(text || '').split(/[、,，]/).map((x) => x.trim()).filter(Boolean);
  }

  /** 依明細的順序列出可在視窗顯示的欄位（純量／字串陣列；object、null 不顯示） */
  function reditFieldDefs(p, issueType) {
    p = (p && typeof p === 'object') ? Object.assign({}, p) : {};
    if ((!p.escrowStaff || String(p.escrowStaff).trim() === '') && p.escrow_staff) p.escrowStaff = p.escrow_staff;
    const seen = new Set();
    const out = [];
    function push(k) {
      /* 緊急聯絡人 emergency* 不拆散欄位，改由視窗的「緊急聯絡人」區塊編輯 */
      if (EMERGENCY_KEY_RE.test(k)) return;
      if (seen.has(k) || REDIT_HIDDEN_KEYS.has(k) || !Object.prototype.hasOwnProperty.call(p, k)) return;
      seen.add(k);
      const v = p[k];
      let type;
      if (typeof v === 'boolean') type = 'bool';
      else if (Array.isArray(v)) {
        if (!v.every((x) => typeof x === 'string' || typeof x === 'number')) return;
        type = 'list';
      } else if (typeof v === 'number') type = 'text';
      else if (typeof v === 'string') {
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) type = 'date';
        else if (v.length > 40 || /\n/.test(v) || REDIT_TEXTAREA_KEYS.has(k)) type = 'area';
        else type = 'text';
      } else return; /* null／object 原樣保留，不顯示 */
      /* 12/14 止付類別用下拉選單（四個選項） */
      if (k === 'stopCategory' && type === 'text') type = 'choice';
      const orig = type === 'list' ? v.map(String) : v;
      out.push({ key: k, type, orig, readonly: REDIT_READONLY_KEYS.has(k), label: payloadFieldLabel(k) });
    }
    /* 12/14 止付通知：舊案件沒有止付類別時，也讓填寫人可在補件時補選（空值起始） */
    if (String(issueType || '').trim() === ISSUE_STOP) {
      p = Object.assign({}, p);
      if (!Object.prototype.hasOwnProperty.call(p, 'stopCategory') || p.stopCategory == null) p.stopCategory = '';
      if (!Object.prototype.hasOwnProperty.call(p, 'stopCategoryOther') || p.stopCategoryOther == null) p.stopCategoryOther = '';
    }
    finPayloadOrder(issueType).forEach(push);
    Object.keys(p).forEach(push);
    return out;
  }

  function reditOrigText(f) {
    if (f.type === 'bool') return f.orig ? 'true' : 'false';
    if (f.type === 'list') return f.orig.join('、');
    return String(f.orig == null ? '' : f.orig);
  }

  function reditFieldInputHtml(f, idx) {
    const id = 'fin-redit-f-' + idx;
    const common = ' id="' + id + '" data-redit-field="' + idx + '"';
    if (f.type === 'bool') {
      return '<select' + common + '><option value="true">是</option><option value="false">否</option></select>';
    }
    if (f.type === 'choice') {
      const cur = String(f.orig == null ? '' : f.orig);
      const opts = STOP_CATEGORIES.indexOf(cur) >= 0 || !cur ? STOP_CATEGORIES : [cur].concat(STOP_CATEGORIES);
      return '<select' + common + '><option value="">請選擇</option>' +
        opts.map((o) => '<option value="' + esc(o) + '">' + esc(o) + '</option>').join('') + '</select>';
    }
    if (f.type === 'date') return '<input type="date"' + common + '>';
    if (f.type === 'area') return '<textarea' + common + ' rows="3" maxlength="' + REDIT_MAX_TEXT + '"></textarea>';
    return '<input type="text"' + common + ' maxlength="' + REDIT_MAX_TEXT + '"' +
      (f.type === 'list' ? ' placeholder="多個項目用「、」分開"' : '') + '>';
  }

  /** 讀出某欄位目前的值；回傳 { changed, value, empty } */
  function reditReadField(f, el) {
    if (f.type === 'bool') {
      const v = el.value === 'true';
      return { changed: v !== !!f.orig, value: v, empty: false };
    }
    if (f.type === 'list') {
      const arr = reditSplitList(el.value);
      return { changed: arr.join('、') !== f.orig.join('、'), value: arr, empty: !arr.length };
    }
    const v = String(el.value || '').trim();
    return { changed: v !== String(f.orig == null ? '' : f.orig).trim(), value: v, empty: !v };
  }

  function reditFieldEl(idx) {
    return document.querySelector('#fin-redit-modal [data-redit-field="' + idx + '"]');
  }

  /* ===== 修改／補件：緊急聯絡人區塊（12/14；emergency* 合併成一個區塊編輯） ===== */
  function reditEmergencyEnabled(row) {
    const p = (row && row.payload && typeof row.payload === 'object') ? row.payload : {};
    if (String((row && row.issueType) || '').trim() !== ISSUE_PKG) return false;
    return PKG_EMERGENCY.includes(String(p.pkgItem || '').trim()) || emergencyMaxIndex(p) > 0;
  }

  function reditEmgValues() {
    return Array.from(document.querySelectorAll('#fin-redit-modal [data-redit-emg-row]')).map((row) => ({
      name: String(row.querySelector('.fin-redit-emg-name')?.value || '').trim(),
      relation: String(row.querySelector('.fin-redit-emg-rel')?.value || '').trim(),
      phone: String(row.querySelector('.fin-redit-emg-phone')?.value || '').trim()
    }));
  }

  function renderReditEmg(values) {
    const list = document.querySelector('#fin-redit-modal #fin-redit-emg-list');
    if (!list || !state.redit || !state.redit.emg) return;
    const vals = Array.isArray(values) ? values : reditEmgValues();
    const n = Math.max(0, Math.min(MAX_EMERGENCY, vals.length));
    list.innerHTML = n
      ? Array.from({ length: n }, (_, i) => {
          const k = i + 1;
          return '<div class="fin-redit-emg-row" data-redit-emg-row="' + i + '">' +
            '<div class="fin-redit-emg-head"><span>緊急聯絡人 ' + k + '</span>' +
            '<button type="button" class="fin-redit-emg-rm" data-redit-emg-rm="' + i + '">移除</button></div>' +
            '<div class="fin-redit-emg-grid">' +
            '<label class="fin-redit-label" for="fin-redit-emg-name-' + k + '">姓名<input type="text" id="fin-redit-emg-name-' + k + '" class="fin-redit-emg-name" maxlength="' + EMERGENCY_TEXT_MAX + '"></label>' +
            '<label class="fin-redit-label" for="fin-redit-emg-rel-' + k + '">關係<input type="text" id="fin-redit-emg-rel-' + k + '" class="fin-redit-emg-rel" maxlength="' + EMERGENCY_TEXT_MAX + '" placeholder="例如：父母／配偶／子女／朋友"></label>' +
            '<label class="fin-redit-label" for="fin-redit-emg-phone-' + k + '">電話<input type="tel" id="fin-redit-emg-phone-' + k + '" class="fin-redit-emg-phone" maxlength="' + EMERGENCY_PHONE_MAX + '" inputmode="tel"></label>' +
            '</div></div>';
        }).join('')
      : '<p class="fin-redit-empty">目前沒有緊急聯絡人（送出後會清空原本的緊急聯絡人）。</p>';
    list.querySelectorAll('[data-redit-emg-row]').forEach((row, i) => {
      const g = vals[i] || {};
      row.querySelector('.fin-redit-emg-name').value = g.name || '';
      row.querySelector('.fin-redit-emg-rel').value = g.relation || '';
      row.querySelector('.fin-redit-emg-phone').value = g.phone || '';
    });
    const add = document.querySelector('#fin-redit-modal [data-redit-emg-add]');
    if (add && !state.reditBusy) add.disabled = n >= MAX_EMERGENCY;
  }

  /** 緊急聯絡人是否與原本不同（只比有填的組） */
  function reditEmgState(ctx) {
    if (!ctx || !ctx.emg) return null;
    const vals = reditEmgValues();
    const now = emergencyFromPayload(emergencyToPayload(vals, 0));
    const changed = JSON.stringify(now) !== JSON.stringify(ctx.emg.orig);
    return { vals, changed };
  }

  function reditCollect() {
    const ctx = state.redit;
    const payload = {};
    const changedKeys = [];
    let emptyErr = '';
    let emptyEl = null;
    let emgErr = '';
    const emg = reditEmgState(ctx);
    if (emg && emg.changed) {
      emgErr = emergencyValidate(emg.vals);
      /* 刪掉或變少的組：原本較大的組號送空字串覆蓋舊值 */
      Object.assign(payload, emergencyToPayload(emg.vals, ctx.emg.origMax));
      changedKeys.push('emergencyContacts');
    }
    ctx.fields.forEach((f, idx) => {
      if (f.readonly) return;
      const el = reditFieldEl(idx);
      if (!el) return;
      const cur = reditReadField(f, el);
      if (!cur.changed) return;
      /* 止付類別其他說明：改選非「其他」時允許清空（由 reditStopCategoryCheck 檢查） */
      if (cur.empty && reditOrigText(f).trim() !== '' && !emptyErr && f.key !== 'stopCategoryOther') {
        emptyErr = f.label + '欄位不可留空';
        emptyEl = el;
      }
      payload[f.key] = cur.value;
      changedKeys.push(f.key);
    });
    const removeFileIds = Array.from(document.querySelectorAll('#fin-redit-modal [data-redit-rm-file]'))
      .filter((box) => box.checked)
      .map((box) => Number(box.getAttribute('data-redit-rm-file')))
      .filter((n) => Number.isFinite(n) && n > 0);
    const noteEl = $('fin-redit-note');
    const note = String(noteEl && noteEl.value || '').trim().slice(0, REDIT_MAX_TEXT);
    return { payload, changedKeys, removeFileIds, note, newFiles: state.reditFiles.slice(), emptyErr, emptyEl, emgErr };
  }

  /** 修改／補件的止付類別檢查；必要時調整 c.payload（非其他時把其他說明清空送出）。回傳錯誤訊息或空字串 */
  function reditStopCategoryCheck(ctx, c) {
    if (!ctx || String((ctx.row && ctx.row.issueType) || '').trim() !== ISSUE_STOP) return '';
    const fieldVal = (key) => {
      const idx = ctx.fields.findIndex((f) => f.key === key);
      if (idx < 0) return null;
      const el = reditFieldEl(idx);
      return el ? String(el.value || '').trim() : String(ctx.fields[idx].orig == null ? '' : ctx.fields[idx].orig).trim();
    };
    const cat = fieldVal('stopCategory');
    const other = fieldVal('stopCategoryOther');
    if (cat === null) return '';
    const touched = c.changedKeys.indexOf('stopCategory') >= 0 || c.changedKeys.indexOf('stopCategoryOther') >= 0;
    /* 12/16 簽呈：與前台送件同規則（「包租轉租一起解約」免上傳，其他類別必須有）。
     * 只在這次有改類別或有移除附件時檢查，避免舊資料只改別的欄位就被擋。 */
    const catTouched = c.changedKeys.indexOf('stopCategory') >= 0;
    if (cat && stopSignRequired(cat) && (catTouched || (c.removeFileIds || []).length) &&
        reditRemainingFileCount(ctx, c) < 1) {
      return '止付類別「' + cat + '」須上傳止付通知簽呈，請補傳附件（或不要移除全部附件）';
    }
    if (!touched) return '';
    if (!cat) return '請選擇止付類別';
    if (cat === '其他' && !other) return '請填寫止付類別其他說明';
    if (other && other.length > STOP_CATEGORY_OTHER_MAX) return '止付類別其他說明最多 ' + STOP_CATEGORY_OTHER_MAX + ' 字';
    if (cat !== '其他' && other) {
      /* 非其他：其他說明清空 */
      c.payload.stopCategoryOther = '';
      if (c.changedKeys.indexOf('stopCategoryOther') < 0) c.changedKeys.push('stopCategoryOther');
    }
    return '';
  }

  function reditDirty() {
    if (!state.redit) return false;
    const c = reditCollect();
    return !!(c.changedKeys.length || c.removeFileIds.length || c.newFiles.length || c.note);
  }

  function setReditStatus(msg, kind) {
    const el = $('fin-redit-status');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'fin-redit-status' + (kind ? ' is-' + kind : '');
  }

  function renderReditFiles() {
    const list = $('fin-redit-new-files');
    if (!list) return;
    list.innerHTML = state.reditFiles.map((f, i) =>
      '<li><span>' + esc(f.name) + '</span><button type="button" data-redit-new-rm="' + i + '">移除</button></li>'
    ).join('');
    const cnt = $('fin-redit-new-count');
    if (cnt) cnt.textContent = state.reditFiles.length ? ('已選 ' + state.reditFiles.length + '／' + MAX_FILES + ' 個') : '';
  }

  function syncReditMarks() {
    const ctx = state.redit;
    if (!ctx) return;
    ctx.fields.forEach((f, idx) => {
      const el = reditFieldEl(idx);
      if (!el || f.readonly) return;
      const wrap = el.closest('.fin-redit-field');
      if (wrap) wrap.classList.toggle('is-changed', reditReadField(f, el).changed);
    });
    const emg = reditEmgState(ctx);
    const emgSec = document.querySelector('#fin-redit-modal .fin-redit-emg');
    if (emgSec) emgSec.classList.toggle('is-changed', !!(emg && emg.changed));
    document.querySelectorAll('#fin-redit-modal [data-redit-rm-file]').forEach((box) => {
      const li = box.closest('.fin-redit-file');
      if (li) li.classList.toggle('is-removed', !!box.checked);
    });
    syncReditStopSign();
  }

  /** 12/16 修改／補件（止付通知）：目前選的止付類別 → 簽呈是否必須（與前台送件同規則） */
  function reditStopCategoryNow(ctx) {
    if (!ctx || String((ctx.row && ctx.row.issueType) || '').trim() !== ISSUE_STOP) return null;
    const idx = ctx.fields.findIndex((f) => f.key === 'stopCategory');
    if (idx < 0) {
      const p = ctx.row && ctx.row.payload && typeof ctx.row.payload === 'object' ? ctx.row.payload : {};
      return String(p.stopCategory == null ? '' : p.stopCategory).trim();
    }
    const el = reditFieldEl(idx);
    return el ? String(el.value || '').trim() : String(ctx.fields[idx].orig == null ? '' : ctx.fields[idx].orig).trim();
  }

  function syncReditStopSign() {
    const el = document.querySelector('#fin-redit-modal #fin-redit-stop-sign');
    if (!el || !state.redit) return;
    const cat = reditStopCategoryNow(state.redit);
    el.textContent = stopSignRequired(cat)
      ? '止付通知簽呈：' + STOP_SIGN_HINT_REQ + '；附件不可全部移除。'
      : '止付通知簽呈：' + STOP_SIGN_HINT_FREE;
  }

  /** 送出後還剩幾個附件（原附件－勾選移除＋補傳） */
  function reditRemainingFileCount(ctx, c) {
    const orig = Array.isArray(ctx.row && ctx.row.files) ? ctx.row.files : [];
    const rm = new Set((c.removeFileIds || []).map(Number));
    return orig.filter((f) => !rm.has(Number(f && f.id))).length + (c.newFiles || []).length;
  }

  function onReditKey(e) {
    if (e.key === 'Escape' && state.redit) {
      e.preventDefault();
      closeRejectEdit(false);
    }
  }

  function closeRejectEdit(force) {
    if (!state.redit) return true;
    if (!force) {
      if (state.reditBusy) return false;
      if (reditDirty() && !window.confirm('尚未送出的修改會遺失，確定要關閉嗎？')) return false;
    }
    const modal = $('fin-redit-modal');
    if (modal) {
      try { if (modal.open && typeof modal.close === 'function') modal.close(); } catch (_) {}
      modal.remove();
    }
    document.removeEventListener('keydown', onReditKey, true);
    const back = state.redit.returnFocusId;
    const backAct = state.redit.mode === 'pending' ? 'edit-pending' : 'edit-rejected';
    const needReload = !!state.redit.needReload;
    state.redit = null;
    state.reditFiles = [];
    state.reditBusy = false;
    if (needReload) {
      /* T-216：儲存時發現狀態已被財務變更 → 關閉後重新載入清單，按鈕會依新狀態隱藏 */
      state.mineLoaded = false;
      void loadMine();
    } else if (back) {
      const btn = document.querySelector('#page-finance [data-fin-act="' + backAct + '"][data-fin-id="' + attrVal(back) + '"]');
      try { btn && btn.focus(); } catch (_) {}
    }
    return true;
  }

  function buildRejectEditModal(row, mode) {
    mode = mode === 'pending' ? 'pending' : 'rejected';
    const mt = reditModeText(mode);
    const page = $('page-finance') || document.body;
    $('fin-redit-modal')?.remove();
    const p = (row.payload && typeof row.payload === 'object') ? row.payload : {};
    const fields = reditFieldDefs(p, row.issueType);
    const files = Array.isArray(row.files) ? row.files : [];
    state.redit = { id: String(row.id), row, fields, mode, returnFocusId: String(row.id), uploaded: new Map() };
    state.reditFiles = [];
    state.reditBusy = false;
    const emgOn = reditEmergencyEnabled(row);
    if (emgOn) {
      const orig = emergencyFromPayload(p);
      state.redit.emg = { orig, origMax: emergencyMaxIndex(p) };
    }
    const emgHtml = emgOn
      ? '<section class="fin-redit-sec fin-redit-emg"><h4 class="fin-redit-sec-title">緊急聯絡人</h4>' +
          '<p class="fin-redit-lead">選填；每組若有填，姓名、關係、電話都要填。最多 ' + MAX_EMERGENCY + ' 組。</p>' +
          '<div id="fin-redit-emg-list" class="fin-redit-emg-list"></div>' +
          '<button type="button" class="fin-redit-emg-add" data-redit-emg-add>＋新增緊急聯絡人</button>' +
        '</section>'
      : '';

    const reason = String(row.rejectReason || '').trim();
    const meta = [
      '原單號 #' + row.id,
      row.rejectedBy ? '退件人：' + row.rejectedBy : '',
      row.rejectedAt ? '退件時間：' + reditWhen(row.rejectedAt) : ''
    ].filter(Boolean);
    const fieldsHtml = fields.length
      ? fields.map((f, idx) => {
          if (f.readonly) {
            return '<div class="fin-redit-field is-readonly"><span class="fin-redit-label">' + esc(f.label) + '</span>' +
              '<span class="fin-redit-ro">' + esc(reditOrigText(f) || '—') + '</span></div>';
          }
          return '<div class="fin-redit-field' + (f.type === 'area' ? ' is-wide' : '') + '">' +
            '<label class="fin-redit-label" for="fin-redit-f-' + idx + '">' + esc(f.label) + '</label>' +
            reditFieldInputHtml(f, idx) + '</div>';
        }).join('')
      : '<p class="fin-redit-empty">' + esc(mt.noField) + '</p>';
    /* T-216：已退回顯示退件原因；待處理顯示目前狀態（儲存後不變） */
    const st = caseStatusOf(row);
    const topHtml = mode === 'pending'
      ? '<section class="fin-redit-reject is-pending" aria-label="目前狀態">' +
          '<div class="fin-redit-reject-lab">目前狀態：' + esc(FIN_STATUS_TEXT[st] || st) + '</div>' +
          '<p class="fin-redit-reject-text">儲存後只更新這張案件，狀態維持「' + esc(FIN_STATUS_TEXT[st] || st) + '」，不會重新送件。財務開始處理後就無法在這裡修改。</p>' +
          '<p class="fin-redit-reject-meta">' + esc('原單號 #' + row.id + (row.createdAt ? '｜送出時間：' + reditWhen(row.createdAt) : '')) + '</p>' +
        '</section>'
      : '<section class="fin-redit-reject" aria-label="退件原因">' +
          '<div class="fin-redit-reject-lab">退件原因</div>' +
          '<p class="fin-redit-reject-text">' + esc(reason || '（無退件原因文字）') + '</p>' +
          '<p class="fin-redit-reject-meta">' + esc(meta.join('｜')) + '</p>' +
        '</section>';
    const filesHtml = files.length
      ? '<ul class="fin-redit-files">' + files.map((f) => {
          const url = String(f.url || '');
          const name = esc(f.name || '附件');
          const link = /^https?:\/\//i.test(url)
            ? '<a href="' + esc(r2Read(url)) + '" target="_blank" rel="noopener">' + name + '</a>'
            : '<span>' + name + '</span>';
          return '<li class="fin-redit-file">' + link +
            '<label class="fin-redit-rm"><input type="checkbox" data-redit-rm-file="' + esc(f.id) + '"> 移除</label></li>';
        }).join('') + '</ul><p class="fin-redit-hint">勾選「移除」的附件送出後會刪除，移除的附件財務將看不到。</p>'
      : '<p class="fin-redit-empty">原案沒有附件。</p>';

    /* 用 <dialog>.showModal()：放在瀏覽器最上層，不被外層 z-index（.relative.z-10）或右下角浮動按鈕蓋住 */
    const modal = document.createElement('dialog');
    modal.id = 'fin-redit-modal';
    modal.className = 'fin-redit-modal';
    modal.innerHTML =
      '<div class="fin-redit-dialog" role="dialog" aria-modal="true" aria-labelledby="fin-redit-title">' +
        '<div class="fin-redit-head">' +
          '<div class="fin-redit-head-copy"><h3 id="fin-redit-title" class="fin-redit-title">' + esc(mt.title) + ' #' + esc(row.id) + '</h3>' +
          (row.issueType ? '<p class="fin-redit-type">' + esc(row.issueType) + '</p>' : '') + '</div>' +
          '<button type="button" class="fin-redit-x" data-redit-close aria-label="關閉">×</button>' +
        '</div>' +
        '<div class="fin-redit-body">' +
          topHtml +
          '<section class="fin-redit-sec"><h4 class="fin-redit-sec-title">案件欄位</h4>' +
            '<p class="fin-redit-lead">請直接修改寫錯的欄位；沒改的欄位會維持原樣（改過的欄位會以淡色底標示）。</p>' +
            '<div class="fin-redit-fields">' + fieldsHtml + '</div>' +
          '</section>' + emgHtml +
          '<section class="fin-redit-sec"><h4 class="fin-redit-sec-title">附件</h4>' + filesHtml +
            '<div class="fin-redit-upload">' +
              '<label class="fin-redit-label" for="fin-redit-file-input">補傳附件</label>' +
              '<input type="file" id="fin-redit-file-input" multiple accept="' + OK_EXT.map((x) => '.' + x).join(',') + '">' +
              '<p class="fin-redit-hint">可多選；支援 ' + esc(OK_EXT.join('、')) + '，最多 ' + MAX_FILES + ' 個。<span id="fin-redit-new-count"></span></p>' +
              '<ul id="fin-redit-new-files" class="fin-redit-new-files"></ul>' +
              (String(row.issueType || '').trim() === ISSUE_STOP
                ? '<p class="fin-redit-hint" id="fin-redit-stop-sign"></p>'
                : '') +
            '</div>' +
          '</section>' +
          '<section class="fin-redit-sec">' +
            '<label class="fin-redit-label" for="fin-redit-note">' + esc(mt.noteLabel) + '</label>' +
            '<textarea id="fin-redit-note" rows="3" maxlength="' + REDIT_MAX_TEXT + '" placeholder="' + esc(mt.notePh) + '"></textarea>' +
          '</section>' +
        '</div>' +
        '<p id="fin-redit-status" class="fin-redit-status" aria-live="polite"></p>' +
        '<div class="fin-redit-actions">' +
          '<button type="button" class="btn tone-slate-soft" data-redit-close>取消</button>' +
          '<button type="button" id="fin-redit-submit" class="btn tone-teal">' + esc(mt.submit) + '</button>' +
        '</div>' +
      '</div>';
    page.appendChild(modal);
    try {
      if (typeof modal.showModal === 'function') modal.showModal();
      else modal.setAttribute('open', '');
    } catch (_) {
      modal.setAttribute('open', '');
    }
    /* Esc 由 onReditKey 處理（有改動要 confirm），不讓 dialog 自己關掉 */
    modal.addEventListener('cancel', (e) => { e.preventDefault(); });

    /* 值一律用 DOM 設定，不經 HTML 字串 */
    fields.forEach((f, idx) => {
      if (f.readonly) return;
      const el = reditFieldEl(idx);
      if (el) el.value = reditOrigText(f);
    });
    if (state.redit.emg) {
      const o = state.redit.emg.orig;
      /* 原本沒有緊急聯絡人 → 預設顯示兩組空列 */
      renderReditEmg(o.length ? o : Array.from({ length: EMERGENCY_DEFAULT_ROWS }, () => ({})));
    }

    modal.addEventListener('click', (e) => {
      if (e.target === modal) { closeRejectEdit(false); return; }
      if (e.target.closest('[data-redit-close]')) { closeRejectEdit(false); return; }
      if (e.target.closest('[data-redit-emg-add]')) {
        if (state.reditBusy) return;
        const vals = reditEmgValues();
        if (vals.length < MAX_EMERGENCY) {
          vals.push({});
          renderReditEmg(vals);
          syncReditMarks();
        }
        return;
      }
      const emgRm = e.target.closest('[data-redit-emg-rm]');
      if (emgRm) {
        if (state.reditBusy) return;
        const i = Number(emgRm.getAttribute('data-redit-emg-rm'));
        const vals = reditEmgValues();
        if (Number.isInteger(i) && i >= 0 && i < vals.length) {
          vals.splice(i, 1);
          renderReditEmg(vals);
          syncReditMarks();
        }
        return;
      }
      const rm = e.target.closest('[data-redit-new-rm]');
      if (rm) {
        if (state.reditBusy) return;
        const i = Number(rm.getAttribute('data-redit-new-rm'));
        if (Number.isInteger(i) && i >= 0) state.reditFiles.splice(i, 1);
        renderReditFiles();
        return;
      }
      if (e.target.closest('#fin-redit-submit')) void submitRejectEdit();
    });
    modal.addEventListener('input', syncReditMarks);
    modal.addEventListener('change', (e) => {
      if (e.target && e.target.id === 'fin-redit-file-input') {
        const picked = Array.from(e.target.files || []);
        e.target.value = '';
        let skipped = 0;
        let full = false;
        const accepted = [];
        /* T-207：讀檔中的也算進上限；選檔後立即建立記憶體複本 */
        for (const f of picked) {
          if (state.reditFiles.length + reditCopying + accepted.length >= MAX_FILES) { full = true; break; }
          if (!fileExt(f.name, f.type)) { skipped += 1; continue; }
          accepted.push(f);
        }
        const reditRef = state.reditFiles;
        reditCopying += accepted.length;
        const job = copyPickedFiles(accepted).then(({ copies, failed }) => {
          reditCopying = Math.max(0, reditCopying - accepted.length);
          if (state.reditFiles !== reditRef) return; /* 視窗已關閉／換案件：丟棄 */
          for (const c of copies) {
            if (state.reditFiles.length >= MAX_FILES) { full = true; break; }
            state.reditFiles.push(c);
          }
          renderReditFiles();
          if (failed.length) setReditStatus(failed.map(fileReadFailMsg).join('；'), 'err');
          else if (full) setReditStatus('最多補傳 ' + MAX_FILES + ' 個檔案', 'err');
          else if (skipped) setReditStatus('有 ' + skipped + ' 個檔案格式不支援，已略過', 'err');
          else setReditStatus('');
        });
        trackFileCopy(job);
        return;
      }
      syncReditMarks();
    });
    document.addEventListener('keydown', onReditKey, true);
    renderReditFiles();
    syncReditStopSign();
    try {
      const first = modal.querySelector('[data-redit-field], #fin-redit-note');
      (first || modal.querySelector('.fin-redit-x')).focus();
    } catch (_) {}
  }

  /** mode：'rejected'（已退回，既有 RPC fin_report_get_for_edit）或 'pending'（待處理，Worker /pending-edit/get） */
  async function openRejectEdit(row, btn, mode) {
    if (csReadonlyBlocked()) return; /* T-256 唯讀 */
    mode = mode === 'pending' ? 'pending' : 'rejected';
    const mt = reditModeText(mode);
    if (state.redit || state.reditOpening) return;
    state.reditOpening = true;
    if (btn) { btn.disabled = true; btn.textContent = '載入中…'; }
    let reload = false;
    try {
      if (mode === 'pending') {
        const res = await finEditCall('/pending-edit/get', { id: Number(row.id) });
        if (!res || !res.ok || !res.row) {
          setMsg((res && res.error) || mt.openFail, 'err');
          /* 409：狀態已被財務變更 → 重新載入清單，讓按鈕依新狀態更新 */
          if (res && res.httpStatus === 409) reload = true;
          return;
        }
        buildRejectEditModal(res.row, 'pending');
        return;
      }
      const res = await rpc('fin_report_get_for_edit', { p_token: token(), p_id: Number(row.id) });
      if (!res || !res.ok || !res.row) {
        const err = (res && res.error) || mt.openFail;
        setMsg(reditMissingRpc(err) ? REDIT_MISSING_MSG : err, 'err');
        return;
      }
      buildRejectEditModal(res.row, 'rejected');
    } catch (err) {
      const m = (err && err.message) || String(err);
      setMsg(mode === 'rejected' && reditMissingRpc(m, err && err.code) ? REDIT_MISSING_MSG : m, 'err');
    } finally {
      state.reditOpening = false;
      /* 按鈕文字固定還原成該模式的文字（不依賴點擊前的文字） */
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = mt.btn; }
      if (reload) {
        state.mineLoaded = false;
        void loadMine();
      }
    }
  }

  function setReditBusy(on) {
    state.reditBusy = !!on;
    const modal = $('fin-redit-modal');
    if (!modal) return;
    modal.querySelectorAll('button, input, select, textarea').forEach((el) => {
      if (on) {
        if (!el.disabled) { el.disabled = true; el.setAttribute('data-redit-busy', '1'); }
      } else if (el.getAttribute('data-redit-busy')) {
        el.disabled = false;
        el.removeAttribute('data-redit-busy');
      }
    });
    const btn = $('fin-redit-submit');
    const mt = reditModeText(state.redit && state.redit.mode);
    if (btn) btn.textContent = on ? mt.busy : mt.submit;
  }

  async function submitRejectEdit() {
    if (csReadonlyBlocked()) return; /* T-256 唯讀 */
    if (pendingFileCopies.size) await waitFileCopies(); /* T-207：等選檔複本完成 */
    const ctx = state.redit;
    if (!ctx || state.reditBusy) return;
    const c = reditCollect();
    const mt = reditModeText(ctx.mode);
    if (!c.changedKeys.length && !c.removeFileIds.length && !c.newFiles.length && !c.note) {
      setReditStatus(mt.empty, 'err');
      return;
    }
    if (c.emptyErr) {
      setReditStatus(c.emptyErr, 'err');
      try { c.emptyEl && c.emptyEl.focus(); } catch (_) {}
      return;
    }
    /* 12/14 止付類別：改成「其他」時須有其他說明；改成非其他時清空其他說明 */
    const stopErr = reditStopCategoryCheck(ctx, c);
    if (stopErr) {
      setReditStatus(stopErr, 'err');
      return;
    }
    if (c.emgErr) {
      setReditStatus(c.emgErr, 'err');
      return;
    }
    setReditBusy(true);
    try {
      let uploaded = [];
      if (c.newFiles.length) {
        setReditStatus('上傳附件中…');
        const todo = c.newFiles.filter((f) => !ctx.uploaded.has(f));
        const done = await uploadSelected(todo);
        todo.forEach((f, i) => { if (done[i]) ctx.uploaded.set(f, done[i]); });
        uploaded = c.newFiles.map((f) => ctx.uploaded.get(f)).filter(Boolean);
      }
      setReditStatus(mt.busy);
      const data = { payload: c.payload, removeFileIds: c.removeFileIds, files: uploaded, note: c.note };
      if (ctx.mode === 'pending') {
        /* T-216 待處理案件：Worker 更新原案件，狀態維持 submitted／resubmitted，不建立新單 */
        const res = await finEditCall('/pending-edit/save', { id: Number(ctx.id), data });
        if (!res || !res.ok) {
          const e = new Error((res && res.error) || '儲存失敗');
          if (res && res.httpStatus === 409) e.finConflict = true;
          throw e;
        }
        const id = ctx.id;
        closeRejectEdit(true);
        setMsg('已儲存修改 #' + id + '（狀態維持「' + (FIN_STATUS_TEXT[res.status] || FIN_STATUS_TEXT[caseStatusOf(ctx.row)] || '待處理') + '」）', 'ok');
        state.mineLoaded = false;
        await loadMine();
        return;
      }
      const res = await rpc('fin_report_resubmit_edit', {
        p_token: token(),
        p_id: Number(ctx.id),
        p_data: data
      });
      if (!res || !res.ok) throw new Error((res && res.error) || '送出失敗');
      const id = ctx.id;
      closeRejectEdit(true);
      const lineOk = !!(res.line && Number(res.line.recipients || 0) > 0 && !res.line.error);
      setMsg('已修改並重送 #' + id + '，案件已回到財務待處理' + (lineOk ? '，並已通知財務部' : ''), 'ok');
      state.mineLoaded = false;
      await loadMine();
    } catch (err) {
      const m = (err && err.message) || String(err);
      if (state.redit === ctx) {
        setReditBusy(false);
        setReditStatus(ctx.mode !== 'pending' && reditMissingRpc(m, err && err.code) ? REDIT_MISSING_MSG : m, 'err');
        if (err && err.finConflict) {
          /* 狀態已被財務變更：不能再儲存；關閉視窗時重新載入清單 */
          ctx.needReload = true;
          const sb = $('fin-redit-submit');
          if (sb) sb.disabled = true;
        }
      }
    }
  }

  /* ===== 止付通知「暫停止付」確認視窗（處長 12/11；樣式沿用修改／補件視窗） ===== */
  const SPAUSE_MISSING_MSG = '暫停止付功能尚未啟用（後端更新中）';
  const SPAUSE_MAX_REASON = 500;

  function spauseMissingRpc(err) {
    if (!err) return false;
    if (String(err.code || '') === 'PGRST202') return true;
    const m = String(err.message || err.error || err || '');
    return /PGRST202|could not find the function|schema cache/i.test(m);
  }

  /** LINE 結果 → 中文訊息（不顯示英文錯誤字串） */
  function stopPauseLineText(line) {
    const n = Number((line && line.recipients) || 0);
    if (n > 0) return { text: '已標記暫停止付，並已 LINE 通知財務部（' + n + ' 人）', kind: 'ok' };
    const e = String((line && line.error) || '').trim();
    let why;
    if (!line) why = '系統未回傳通知結果';
    else if (!e) why = '沒有可通知的財務部人員';
    else if (/[\u3400-\u9fff]/.test(e)) why = e; /* 後端中文原因（例如「LINE 尚未設定」） */
    else why = '系統發送失敗'; /* 英文系統錯誤不直接顯示 */
    return { text: '已標記暫停止付；LINE 通知未送出（原因：' + why + '）', kind: 'warn' };
  }

  function setSpauseStatus(text, kind) {
    const el = $('fin-spause-status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'fin-redit-status' + (kind ? ' is-' + kind : '');
  }

  function syncSpauseCount() {
    const ta = $('fin-spause-reason');
    const out = $('fin-spause-count');
    if (ta && out) out.textContent = String(ta.value || '').length + ' / ' + SPAUSE_MAX_REASON;
  }

  function setSpauseBusy(on) {
    state.spauseBusy = !!on;
    const modal = $('fin-spause-modal');
    if (!modal) return;
    modal.querySelectorAll('button, textarea').forEach((el) => { el.disabled = !!on; });
    const btn = $('fin-spause-submit');
    if (btn) btn.textContent = on ? '送出中…' : '確認暫停止付';
  }

  function onSpauseKey(e) {
    if (e.key === 'Escape' && state.spause) {
      e.preventDefault();
      closeStopPause(false);
    }
  }

  function closeStopPause(force) {
    if (!state.spause) return true;
    if (!force && state.spauseBusy) return false;
    const modal = $('fin-spause-modal');
    if (modal) {
      try { if (modal.open && typeof modal.close === 'function') modal.close(); } catch (_) {}
      modal.remove();
    }
    document.removeEventListener('keydown', onSpauseKey, true);
    const back = state.spause.returnFocusId;
    state.spause = null;
    state.spauseBusy = false;
    if (back) {
      const btn = document.querySelector('#page-finance [data-fin-act="pause-stop"][data-fin-id="' + back + '"]');
      try { btn && btn.focus(); } catch (_) {}
    }
    return true;
  }

  function openStopPause(row) {
    if (state.spause || state.spauseBusy) return;
    const page = $('page-finance') || document.body;
    $('fin-spause-modal')?.remove();
    state.spause = { id: String(row.id), returnFocusId: String(row.id) };
    state.spauseBusy = false;
    const addr = String(row.address || (row.payload && row.payload.address) || '').trim();
    const modal = document.createElement('dialog');
    modal.id = 'fin-spause-modal';
    modal.className = 'fin-redit-modal fin-spause-modal';
    modal.innerHTML =
      '<div class="fin-redit-dialog fin-spause-dialog" role="dialog" aria-modal="true" aria-labelledby="fin-spause-title">' +
        '<div class="fin-redit-head">' +
          '<div class="fin-redit-head-copy"><h3 id="fin-spause-title" class="fin-redit-title fin-spause-title">暫停止付</h3>' +
          '<p class="fin-redit-type">#' + esc(row.id) + '・止付通知' + (addr ? '・' + esc(addr) : '') + '</p></div>' +
          '<button type="button" class="fin-redit-x" data-spause-close aria-label="關閉">×</button>' +
        '</div>' +
        '<div class="fin-redit-body">' +
          '<section class="fin-spause-note">' +
            '<p>確認後，此止付通知會標記為「<b>已暫停止付</b>」，並以 LINE 通知財務部先暫停處理此筆止付。</p>' +
            '<p>案件狀態不會改變；標記後無法自行取消，如需恢復止付請直接聯絡財務部。</p>' +
          '</section>' +
          '<section class="fin-redit-sec">' +
            '<label class="fin-redit-label" for="fin-spause-reason">暫停止付原因（選填）</label>' +
            '<textarea id="fin-spause-reason" rows="3" maxlength="' + SPAUSE_MAX_REASON + '" placeholder="例如：房東已補繳、與房客另有協議"></textarea>' +
            '<p class="fin-redit-hint fin-spause-count-row"><span id="fin-spause-count">0 / ' + SPAUSE_MAX_REASON + '</span></p>' +
          '</section>' +
        '</div>' +
        '<p id="fin-spause-status" class="fin-redit-status" aria-live="polite"></p>' +
        '<div class="fin-redit-actions">' +
          '<button type="button" class="btn tone-slate-soft" data-spause-close>取消</button>' +
          '<button type="button" id="fin-spause-submit" class="btn fin-spause-confirm">確認暫停止付</button>' +
        '</div>' +
      '</div>';
    page.appendChild(modal);
    try {
      if (typeof modal.showModal === 'function') modal.showModal();
      else modal.setAttribute('open', '');
    } catch (_) {
      modal.setAttribute('open', '');
    }
    modal.addEventListener('cancel', (e) => { e.preventDefault(); });
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.closest('[data-spause-close]')) { closeStopPause(false); return; }
      if (e.target.closest('#fin-spause-submit')) void submitStopPause();
    });
    modal.addEventListener('input', syncSpauseCount);
    document.addEventListener('keydown', onSpauseKey, true);
    syncSpauseCount();
    try { $('fin-spause-reason').focus(); } catch (_) {}
  }

  /** 成功後就地更新 state.mine 該列（不重抓），立刻重繪 */
  function applyStopPause(id, row, reason) {
    const p = (row && row.payload && typeof row.payload === 'object') ? row.payload : {};
    const info = {
      stopPaused: true,
      stopPausedAt: p.stopPausedAt || new Date().toISOString(),
      stopPausedBy: p.stopPausedBy != null ? String(p.stopPausedBy) : sessionPersonName(),
      stopPauseReason: p.stopPauseReason != null ? String(p.stopPauseReason) : reason
    };
    const target = (state.mine || []).find((x) => String(x.id) === String(id));
    if (!target) return;
    Object.assign(target, info);
    if (target.payload && typeof target.payload === 'object' && !Array.isArray(target.payload)) {
      Object.assign(target.payload, info);
    }
  }

  async function submitStopPause() {
    if (csReadonlyBlocked()) return; /* T-256 唯讀 */
    const ctx = state.spause;
    if (!ctx || state.spauseBusy) return;
    const ta = $('fin-spause-reason');
    const reason = String((ta && ta.value) || '').trim().slice(0, SPAUSE_MAX_REASON);
    setSpauseBusy(true);
    setSpauseStatus('送出中…');
    try {
      const res = await rpc('fin_report_pause_stop', { p_token: token(), p_id: Number(ctx.id), p_reason: reason || null });
      if (!res || !res.ok) {
        const e = new Error((res && res.error) || '暫停止付失敗');
        if (res && res.code) e.code = res.code;
        throw e;
      }
      applyStopPause(ctx.id, res.row, reason);
      closeStopPause(true);
      renderDash();
      const m = stopPauseLineText(res.line);
      setMsg(m.text, m.kind);
    } catch (err) {
      if (state.spause !== ctx) return;
      setSpauseBusy(false);
      setSpauseStatus(spauseMissingRpc(err) ? SPAUSE_MISSING_MSG : ((err && err.message) || String(err)), 'err');
    }
  }

  function resolveOffice() {
    let office = val('fin-office');
    if (office === '其他') office = val('fin-office-other') || '其他';
    return office;
  }

  function buildCompanyComparePayload(gate) {
    if (!state.companyCompare) return null;
    const fields = gateFields();
    const fieldOut = {};
    Object.keys(fields).forEach((key) => {
      const f = fields[key];
      fieldOut[key] = {
        ok: !!f.ok,
        user: f.user,
        company: f.company,
        companyDisplay: f.companyDisplay,
        companyMissing: !!f.companyMissing,
        override: false,
        overrideNote: ''
      };
      if (f.confirmedMissing) {
        // 公司系統查無押金、填表人已在檢核表確認：記 ok=true 讓伺服端 fin_report_submit 放行；
        // 不用 override（後台會把 override 顯示成「系統有誤」），另記 confirmedMissing 供追查
        fieldOut[key].confirmedMissing = true;
      }
    });
    return {
      comparedAt: state.companyCompare.comparedAt,
      comparedBy: state.companyCompare.comparedBy || '',
      address: state.companyCompare.address || '',
      companyValues: state.companyCompare.companyValues || {},
      fields: fieldOut,
      confirmedAcks: (gate && gate.acks) || readModalAcks(),
      fullyMatched: !!(gate ? gate.fullyMatched : state.companyCompare.fullyMatched),
      systemDataPendingFix: false,
      allOk: true
    };
  }

  function collectPayload() {
    const payload = {
      address: val('fin-address'),
      landlord: val('fin-landlord'),
      tenant: val('fin-tenant'),
      note: val('fin-note')
    };
    const issue = checked('fin-issue');
    if (issue === ISSUE_PKG) {
      payload.pkgItem = checked('fin-pkg-item');
      payload.baoLeaseStart = val('fin-bao-lease-start');
      payload.baoLeaseEnd = val('fin-bao-lease-end');
      payload.zhuanLeaseStart = val('fin-zhuan-lease-start');
      payload.zhuanLeaseEnd = val('fin-zhuan-lease-end');
      payload.leaseStart = payload.baoLeaseStart || payload.zhuanLeaseStart;
      payload.leaseEnd = payload.baoLeaseEnd || payload.zhuanLeaseEnd;
      payload.leasePick = val('fin-lease-pick');
      const leaseKindLabel = leaseContractKindForPayload();
      if (leaseKindLabel) payload.leaseContractKind = leaseKindLabel;
      payload.rent = val('fin-cmp-rent');
      payload.managementFee = val('fin-cmp-mgmt');
      payload.deposit = val('fin-cmp-deposit');
      payload.caseType = val('fin-cmp-case-type');
      payload.mgmtInCompany = collectMgmtInCompany();
      if (PKG_INTAKE.includes(payload.pkgItem)) {
        if ((DEPOSIT_BY_PKG[payload.pkgItem] || []).length) {
          payload.depositType = checked('fin-deposit-type');
        }
        if (payload.pkgItem === PKG_RENEW_PKG) {
          payload.renewTopup = checked('fin-renew-topup');
          if (payload.renewTopup === '是') payload.topupAmount = amountDigits(val('fin-topup-amount'));
        }
        payload.receivable = Array.from(document.querySelectorAll('#page-finance input[name="fin-receivable"]:checked')).map((x) => x.value);
        if (payload.receivable.includes('其他')) {
          payload.receivableOther = val('fin-receivable-other');
          payload.receivableOtherAmount = amountDigits(val('fin-receivable-other-amount'));
        }
        if (payload.pkgItem !== PKG_RENEW_PKG) payload.pkgDocs = resolvePkgDocs();
      }
      payload.rematchType = checked('fin-rematch-type');
      payload.oldTenant = val('fin-old-tenant');
      payload.newTenant = val('fin-new-tenant');
      payload.hasRoommate = checked('fin-has-roommate');
      payload.roommates = roommateValues();
      payload.roommate = payload.roommates.join('、');
      /* 緊急聯絡人（12/14）：只送有填的組，重新編號 1..n */
      if (PKG_EMERGENCY.includes(payload.pkgItem)) {
        Object.assign(payload, emergencyToPayload(emergencyRowValues(), 0));
      }
      payload.refundType = checked('fin-refund-type');
      if (isRefundBoth()) {
        // 12/17 包租＋轉租一次處理：標記並附上包租約金額（非一次處理完全不送這四個 key）
        payload.refundBoth = '是';
        payload.leaseContractKind = LEASE_KIND_BOTH_LABEL;
        BAO_MONEY_FIELDS.forEach((f) => { payload[f.key] = val(f.id); });
      }
      payload.hasGap = checked('fin-gap');
      payload.subleaseStart = val('fin-sublease-start');
      payload.refundDate = val('fin-refund-date');
      payload.refundMethod = checked('fin-refund-method');
      payload.refundSettle = checked('fin-refund-settle');
      payload.refundGap = checked('fin-refund-gap');
      payload.refundSubleaseStart = val('fin-refund-sublease-start');
      payload.changeTarget = checked('fin-change-target');
      payload.landlordReason = checked('fin-landlord-reason');
      payload.passbookWhy = checked('fin-passbook-why');
      payload.tenantReason = checked('fin-tenant-reason');
      payload.tenantPassbookWhy = checked('fin-tenant-passbook-why');
      payload.oldParty = val('fin-old-party');
      payload.newParty = val('fin-new-party');
      payload.changeNote = val('fin-change-note');
      payload.oldAccountName = val('fin-old-acc-name');
      payload.oldBank = val('fin-old-bank');
      payload.oldBankCode = val('fin-old-bank-code');
      payload.oldBranch = val('fin-old-branch');
      payload.oldBranchCode = val('fin-old-branch-code');
      payload.oldAccount = val('fin-old-account');
      payload.newAccountName = val('fin-new-acc-name');
      payload.newBank = val('fin-new-bank');
      payload.newBankCode = val('fin-new-bank-code');
      payload.newBranch = val('fin-new-branch');
      payload.newBranchCode = val('fin-new-branch-code');
      payload.newAccount = val('fin-new-account');
      payload.passbookNote = val('fin-passbook-note');
    } else if (issue === ISSUE_PAY) {
      payload.payItem = checked('fin-pay-item');
      payload.virtualAccount = val('fin-virtual-account');
      payload.payerName = val('fin-payer-name');
      payload.txDate = val('fin-tx-date');
      payload.wrongAccount = val('fin-wrong-account');
      payload.correctAccount = val('fin-correct-account');
      payload.amount = val('fin-amount');
      payload.reason = val('fin-reason');
    } else if (issue === ISSUE_COLLECT) {
      payload.collectItem = checked('fin-collect-item');
      payload.adjustItem = checked('fin-adjust-item');
      payload.feeChange = checked('fin-fee-change');
      payload.changedAmount = val('fin-changed-amount');
      payload.subChangeStart = val('fin-sub-change-start');
      payload.pkgChangeStart = val('fin-pkg-change-start');
      payload.abnormalNote = val('fin-abnormal-note');
    } else if (issue === ISSUE_SUPP) {
      payload.suppItem = '金流明細表調閱申請';
      payload.expectCancelDate = val('fin-expect-cancel');
      payload.cancelTogether = checked('fin-cancel-together');
    } else if (issue === ISSUE_STOP) {
      /* 12/14 止付類別：選「其他」才送其他說明 */
      payload.stopCategory = checked('fin-stop-category');
      if (payload.stopCategory === '其他') {
        payload.stopCategoryOther = val('fin-stop-category-other').slice(0, STOP_CATEGORY_OTHER_MAX);
      }
      payload.stopPayStart = val('fin-stop-start');
    } else if (issue === ISSUE_GEN) {
      payload.genItem = checked('fin-gen-item');
      payload.genLeaseStart = val('fin-gen-lease-start');
      payload.genLeaseEnd = val('fin-gen-lease-end');
      payload.genKind = checked('fin-gen-kind');
      payload.feeLandlord = checked('fin-fee-landlord');
      payload.feeTenant = checked('fin-fee-tenant');
      payload.managePct = checked('fin-manage-pct');
      payload.genCancelDate = val('fin-gen-cancel-date');
      payload.genSettle = checked('fin-gen-settle');
    } else if (issue === ISSUE_OFFICE) {
      payload.venue = checked('fin-venue');
      payload.officeItem = checked('fin-biz-item');
      payload.bizCase = checked('fin-biz-case');
      payload.contractType = checked('fin-contract-type');
      payload.contractSerial = val('fin-contract-serial');
      payload.bizAction = checked('fin-biz-action');
      payload.bizIncome = checked('fin-biz-income');
      payload.bizRoomAction = checked('fin-biz-room-action');
      payload.bizRefundAction = checked('fin-biz-refund-action');
      payload.bizPostKind = checked('fin-biz-post-kind');
      payload.signedDone = checked('fin-signed-done');
      payload.clientInfo = val('fin-client-info');
      payload.officeRoom = val('fin-office-room') || val('fin-invoice-office-room');
      payload.remitAmount = val('fin-remit-amount');
      payload.cashAmount = val('fin-cash-amount');
      payload.remitTotal = val('fin-remit-total');
      payload.remitDeposit = val('fin-remit-deposit');
      payload.remitRent = val('fin-remit-rent');
      payload.remitCopy = val('fin-remit-copy');
      payload.meetDate = val('fin-meet-date') || val('fin-meet-date-inv');
      payload.meetSlot = val('fin-meet-slot') || val('fin-meet-slot-inv');
      payload.remitDate = val('fin-remit-date');
      payload.remitTail = val('fin-remit-tail');
      payload.copyMonth = val('fin-copy-month');
      payload.bizCheckNote = val('fin-biz-check-note');
      payload.contractStart = val('fin-contract-start');
      payload.contractEnd = val('fin-contract-end');
      payload.contractPeriods = val('fin-contract-periods');
      payload.periodPrice = val('fin-period-price');
      payload.rentTotal = val('fin-rent-total');
      payload.deposit = val('fin-deposit');
      if (payload.bizCase === '辦公室出租') {
        payload.contractPostage = '';
        payload.contractBrand = '';
      } else {
        payload.contractPostage = val('fin-contract-postage');
        payload.contractBrand = val('fin-contract-brand');
      }
      payload.invoiceItem = checked('fin-invoice-item');
      payload.invoiceType = checked('fin-invoice-type');
      payload.invoiceClient = val('fin-invoice-client');
      payload.invoiceBuyer = val('fin-invoice-buyer');
      payload.invoiceTaxId = val('fin-invoice-tax');
      payload.invoiceAmount = val('fin-invoice-amount');
      payload.invoiceProduct = val('fin-invoice-product');
      payload.bizInvoiceNote = val('fin-biz-invoice-note');
      payload.refundClient = val('fin-biz-refund-client');
      payload.refundBank = val('fin-biz-refund-bank');
      payload.refundBranch = val('fin-biz-refund-branch');
      payload.refundName = val('fin-biz-refund-name');
      payload.refundAccount = val('fin-biz-refund-account');
      payload.refundFee = checked('fin-biz-refund-fee');
      payload.refundAmount = val('fin-biz-refund-amount');
      payload.bizRefundNote = val('fin-biz-refund-note');
    }
    const escrowStaff = clipEscrowStaff(val('fin-escrow-staff') || (state.companySnapshot && state.companySnapshot.escrowStaff) || '');
    if (escrowStaff) {
      payload.escrowStaff = escrowStaff;
      if (state.companyCompare && state.companyCompare.companyValues && typeof state.companyCompare.companyValues === 'object') {
        state.companyCompare.companyValues.escrowStaff = escrowStaff;
      }
    }
    return payload;
  }

  function validate(issue, payload, fileCount) {
    if (!payload.address && issue !== ISSUE_OFFICE) return '請填物件地址';
    if (!payload.landlord && issue !== ISSUE_OFFICE) return '請填房東姓名';
    if (!payload.tenant && issue !== ISSUE_OFFICE) return '請填房客姓名';
    if (issue === ISSUE_PKG) {
      if (!payload.pkgItem) return '請選包租金流項目';
      if (!payload.baoLeaseStart) return '請填包租開始日期';
      if (!payload.baoLeaseEnd) return '請填包租到期日';
      if (!payload.zhuanLeaseStart) return '請填轉租開始日期';
      if (!payload.zhuanLeaseEnd) return '請填轉租到期日';
      if (!String(payload.rent || '').trim()) return '請填租金';
      if (!String(payload.managementFee || '').trim()) return '請填管理費（無則填 0）';
      if (!String(payload.deposit || '').trim()) return '請填押金';
      if (!payload.caseType) return '請選案件類型';
      if (payload.baoLeaseStart === payload.baoLeaseEnd) {
        return '包租開始日與到期日不可同一天';
      }
      if (payload.zhuanLeaseStart === payload.zhuanLeaseEnd) {
        return '轉租開始日與到期日不可同一天';
      }
      if (payload.pkgItem === PKG_REFUND) {
        if (!payload.refundType) return '請選退押類型';
        if (REFUND_BOTH_TYPES.includes(payload.refundType)) {
          // 包租＋轉租一次處理：包租約金額必填
          const miss = BAO_MONEY_FIELDS.find((f) => !String(payload[f.key] || '').trim());
          if (miss) return miss.err;
        }
        if (!payload.refundDate) return '請填解約日／到期日';
        if ((fileCount.cancelSheet || 0) < 1) return '請上傳解約單';
        if (!payload.refundMethod) return '請選退押方式';
        if (!payload.refundSettle) return '請選退押相關費用結清人員';
        if (payload.refundType === REFUND_SUBLEASE_TERM) {
          if (!payload.refundGap) return '請選包租契約是否有空窗期';
          if (payload.refundGap === '有' && (fileCount.refundGap || 0) < 1) {
            return '有空窗期請上傳須呈總經理的空窗簽呈';
          }
          if (payload.refundGap === '無' && !payload.refundSubleaseStart) {
            return '無空窗期請填轉租契約新約起租日';
          }
        }
      }
      if (payload.pkgItem === PKG_CHANGE && !payload.changeTarget) return '請選異動對象';
      if (payload.pkgItem === PKG_CHANGE && payload.changeTarget === '包租契約-房東' && !payload.landlordReason) {
        return '請選房東異動原因';
      }
      if (payload.pkgItem === PKG_CHANGE && payload.changeTarget === '轉租契約-房客' && !payload.tenantReason) {
        return '請選房客異動原因';
      }
      if (payload.pkgItem === PKG_CHANGE && payload.landlordReason === '房東-更換存摺' && !payload.passbookWhy) {
        return '請選更換存摺原因';
      }
      if (payload.pkgItem === PKG_CHANGE && payload.tenantReason === '房客-更換存摺' && !payload.tenantPassbookWhy) {
        return '請選更換存摺原因';
      }
      if (payload.pkgItem === PKG_CHANGE && needChangePartyNames(payload)) {
        if (!payload.oldParty) return '請填原房東/客姓名';
        if (!payload.newParty) return '請填新房東/客姓名';
      }
      if (payload.pkgItem === PKG_CHANGE && (payload.changeTarget === '包租契約-房東' || payload.changeTarget === '轉租契約-房客')) {
        const setId = activeLlDocSet();
        const docs = LL_DOC_SETS[setId] || [];
        if (!setId) {
          if (payload.changeTarget === '包租契約-房東' && payload.landlordReason === '房東-更換存摺') {
            return '請選更換存摺原因';
          }
          if (payload.changeTarget === '轉租契約-房客' && payload.tenantReason === '房客-更換存摺') {
            return '請選更換存摺原因';
          }
        }
        for (const d of docs) {
          if ((fileCount[d.key] || 0) < 1) return '請上傳：' + d.label;
        }
      }
      if (PKG_CONTRACT.includes(payload.pkgItem) && (fileCount.contract || 0) < 1) {
        return '請上傳契約書+行政檢核表（包租／轉租可傳同一欄）';
      }
      if ((DEPOSIT_BY_PKG[payload.pkgItem] || []).length && !payload.depositType) return '請選押金類型';
      if (payload.depositType && (fileCount.deposit || 0) < 1) {
        return '請上傳' + (DEPOSIT_FILE_LABEL[payload.depositType] || '押金證明').replace(/上傳$/, '');
      }
      if (PKG_INTAKE.includes(payload.pkgItem) && payload.pkgItem !== PKG_RENEW_PKG) {
        const paths = pkgDocsPaths();
        if (!paths.length) return '請選包租必檢附資料';
        if (paths.includes(DOCS_PATH_SIGN) && !checked('fin-pkg-docs-sign')) return '請選簽呈類型';
      }
      if (payload.pkgDocs && (fileCount.sign || 0) < 1) {
        return '請上傳' + pkgDocsFileLabel(String(payload.pkgDocs).split('、')).replace(/上傳$/, '');
      }
      if (PKG_INTAKE.includes(payload.pkgItem) && (!Array.isArray(payload.receivable) || !payload.receivable.length)) {
        return '請選入應收費用';
      }
      const recBad = receivableInconsistency(payload);
      if (recBad) return recBad;
      if (Array.isArray(payload.receivable) && payload.receivable.includes('其他')) {
        if (!payload.receivableOther) return '請填其他費用說明';
        if (payload.receivableOtherAmount === '' || payload.receivableOtherAmount == null) return '請填其他費用金額';
        if (!/^\d+$/.test(amountDigits(payload.receivableOtherAmount))) {
          return '其他費用金額請填 0 以上的整數（元）';
        }
        if ((fileCount.receivable || 0) < 1) return '請上傳其他費用金額檔案';
      }
      if (payload.pkgItem === PKG_RENEW_PKG && !payload.renewTopup) return '請選是否要補押金';
      if (payload.renewTopup === '是' && !payload.topupAmount) return '請填補押金金額';
      if (payload.renewTopup === '是' && !(/^\d+$/.test(amountDigits(payload.topupAmount)) && Number(amountDigits(payload.topupAmount)) > 0)) {
        return '補押金金額請填大於 0 的整數（元）';
      }
      if (payload.renewTopup === '是' && (fileCount.topup || 0) < 1) return '請上傳補押金差額明細';
      if (payload.pkgItem === PKG_REMATCH) {
        if (!payload.rematchType) return '請選再媒合類型';
        if (!payload.oldTenant) return '請填原房客姓名';
        if (!payload.newTenant) return '請填新房客姓名';
        if (!payload.subleaseStart) return '請填轉租契約新約起租日';
        if (!payload.hasRoommate) return '請選有無共住人';
        if (payload.hasRoommate === '有') {
          if (!payload.roommates || !payload.roommates.length) return '請填共住人姓名';
          const blanks = document.querySelectorAll('#page-finance .fin-roommate-name');
          for (const el of blanks) {
            if (!String(el.value || '').trim()) return '請填齊所有共住人姓名，或移除空白欄位';
          }
        }
        if (!payload.hasGap) return '請選包租契約是否有空窗期';
        if (payload.hasGap === '是' && (fileCount.gap || 0) < 1) return '請上傳包租空窗簽呈';
      }
      /* 緊急聯絡人（選填；某組填了任一欄就三欄都要填） */
      if (PKG_EMERGENCY.includes(payload.pkgItem)) {
        const emgErr = emergencyValidate(emergencyRowValues());
        if (emgErr) return emgErr;
      }
    }
    if (issue === ISSUE_PAY) {
      if (!payload.payItem) return '請選租金及款項項目';
      if (!payload.amount) return '請填金額';
      if (!payload.reason) return '請填原因';
      if (payload.payItem === PAY_CANCEL) {
        if (!payload.virtualAccount) return '請填匯款虛擬帳號';
        if (!payload.payerName) return '請填匯款人姓名';
      }
      if (payload.payItem === PAY_CORRECT) {
        if (!payload.wrongAccount) return '請填錯誤虛擬帳號';
        if (!payload.correctAccount) return '請填正確虛擬帳號';
        if (!payload.txDate) return '請填交易日期';
      }
      if (PAY_PASSBOOK.includes(payload.payItem) && (fileCount.payPassbook || 0) < 1) {
        return '請上傳匯款人存摺封面';
      }
      if (PAY_ORIGIN_DOCS.includes(payload.payItem) && (fileCount.payOrigin || 0) < 1) {
        return '請上傳原匯款明細';
      }
      if (PAY_OVERPAY_DOCS.includes(payload.payItem)) {
        if ((fileCount.payPassbook || 0) < 1) return '請上傳匯款人存摺封面';
      }
    }
    if (issue === ISSUE_COLLECT) {
      if (!payload.collectItem) return '請選催收管理項目';
      if (!payload.note) return '請填其他備註';
      if (payload.collectItem === '金流應收調整') {
        if (!payload.adjustItem) return '請選包租案件應收調整項目';
        if (!payload.feeChange) return '請選新增減少或改變費用';
        if (payload.feeChange === '改變費用') {
          if (!payload.changedAmount) return '請填變更後金額';
          if (!payload.subChangeStart) return '請填轉租變更起始日';
          if (!payload.pkgChangeStart) return '請填包租變更起始日';
          if ((fileCount.fee || 0) < 1) return '請上傳費用改變相關檔案佐證';
        }
      }
      if (payload.collectItem === '應收款項異常問題回報') {
        if (!payload.abnormalNote) return '請填應收款項異常回報';
        if ((fileCount.collect || 0) < 1) return '請上傳相關資料';
      }
    }
    if (issue === ISSUE_SUPP) {
      if (!payload.expectCancelDate) return '請填預計解約日期';
      if (!payload.cancelTogether) return '請選包租與轉租是否一起解約';
    }
    if (issue === ISSUE_STOP && STOP_CATEGORIES.indexOf(payload.stopCategory || '') < 0) return '請選擇止付類別';
    if (issue === ISSUE_STOP && payload.stopCategory === '其他' && !payload.stopCategoryOther) return '請填寫止付類別其他說明';
    if (issue === ISSUE_STOP && !payload.stopPayStart) return '請填包租契約停止付款起始日';
    /* 12/16「包租轉租一起解約」免上傳簽呈；其他類別維持必須上傳 */
    if (issue === ISSUE_STOP && stopSignRequired(payload.stopCategory) && fileCount.stop < 1) return '請上傳止付通知簽呈';
    if (issue === ISSUE_GEN) {
      if (!payload.genItem) return '請選一般宅金流項目';
      if (!payload.genLeaseStart) return '請填租約開始日期';
      if (!payload.genLeaseEnd) return '請填租約到期日期';
      if (payload.genItem === GEN_CANCEL) {
        if (!payload.genCancelDate) return '請填解約日期';
        if (!payload.genSettle) return '請選退押相關費用結清人員';
        if ((fileCount.genCancel || 0) < 1) return '請上傳解約單';
      } else {
        if (!payload.genKind) return '請選一般宅項目';
        if ((fileCount.genLeaseAuth || 0) < 1) return '請上傳委託租賃';
        if ((fileCount.genLeaseContract || 0) < 1) return '請上傳租賃契約';
        if (payload.genKind === GEN_KIND_MANAGE && (fileCount.genManageAuth || 0) < 1) {
          return '請上傳委託管理';
        }
        if (!payload.feeLandlord) return '請選服務費確認-房東方';
        if (!payload.feeTenant) return '請選服務費確認-房客方';
        if (payload.genKind === GEN_KIND_MANAGE && !payload.managePct) return '請選代管費百分比';
      }
    }
    if (issue === ISSUE_OFFICE) {
      if (!payload.venue) return '請選館別';
      if (!payload.officeItem) return '請選款項性質';

      const isA = payload.officeItem === BIZ_CONTRACT;
      const isB = payload.officeItem === BIZ_ROOM;
      const isC = payload.officeItem === BIZ_POST;
      const isD = payload.officeItem === BIZ_REFUND;
      const signedYes = payload.signedDone === '是';
      const signedNo = payload.signedDone === '否';
      const aBoth = isA && payload.bizAction === BIZ_ACT_BOTH;
      const aCheck = isA && payload.bizAction === BIZ_ACT_CHECK;
      const aInv = isA && payload.bizAction === BIZ_ACT_INV;
      const aCheckPath = aCheck || (aBoth && signedNo);
      const aBothYes = aBoth && signedYes;
      const aInvYes = aInv && signedYes;
      const bBoth = isB && payload.bizRoomAction === BIZ_ACT_BOTH;
      const bCheck = isB && payload.bizRoomAction === BIZ_ACT_CHECK;
      const bInv = isB && payload.bizRoomAction === BIZ_ACT_INV;
      const roomReady = isB && !!payload.bizIncome;
      const roomCheck = roomReady && (bBoth || bCheck);
      const roomInv = roomReady && (bBoth || bInv);
      const incomeMeet = payload.bizIncome === BIZ_INCOME_ROOM;
      const incomeOffice = payload.bizIncome === BIZ_INCOME_OFFICE;
      const incomeBrand = payload.bizIncome === BIZ_INCOME_BRAND;
      const incomeCopy = isBizCopyIncome(payload.bizIncome);
      const roomMeet = roomCheck && incomeMeet;
      const roomOffice = roomCheck && incomeOffice;
      const roomBrand = roomCheck && incomeBrand;
      const roomCopy = roomCheck && incomeCopy;
      const meetInvOnly = isB && incomeMeet && bInv;
      const officeInvOnly = isB && incomeOffice && bInv;
      const dInv = isD && payload.bizRefundAction === BIZ_REFUND_INV;
      const dOnly = isD && payload.bizRefundAction === BIZ_REFUND_ONLY;
      const needCheck = isC || aCheckPath || aBothYes || roomCheck;
      const needClient = isC || aCheckPath || aBothYes || roomOffice || roomBrand;
      const needRemitMeta = isC || aCheckPath || aBothYes || (roomCheck && !incomeCopy);
      const needContract = aCheckPath || aBothYes;
      const needInvoice = aBothYes || aInvYes || roomInv || dInv;
      const needRefund = dInv || dOnly;

      if (isA) {
        if (!payload.bizCase) return '請選案件類型';
        if (!payload.contractType) return '請選合約性質';
        if (!payload.contractSerial) return '請填合約序號（公司NAS合約資料夾序號）';
        if (!payload.bizAction) return '請選作業需求';
        if ((aBoth || aInv) && !payload.signedDone) return '請選合約是否已簽約完成';
        if (aInv && signedNo) return '合約未簽約完成，請先完成合約簽約再提出需求';
      }
      if (isB) {
        if (!payload.bizIncome) return '請選收入類型';
        if (!payload.bizRoomAction) return '請選作業需求';
        if (incomeCopy) {
          const n = normalizeRocMonth(payload.copyMonth);
          if (!n) return '請填月份（民國年＋月，例如 11509）';
          payload.copyMonth = n;
        } else {
          payload.copyMonth = '';
        }
      }
      if (isC && !payload.bizPostKind) return '請選查帳類型';
      if (isD && !payload.bizRefundAction) return '請選作業需求';

      if (needCheck) {
        if (needClient && !payload.clientInfo) return '請填客戶資訊';
        if (roomMeet) {
          if (!payload.remitTotal) return '請填匯款總金額';
          if (!payload.remitDeposit) return '請填匯款押金金額';
          if (!payload.remitRent) return '請填匯款租金金額';
          if (!payload.meetDate) return '請填會議室租借日期';
          if (!payload.meetSlot) return '請填會議室租借時段';
        } else if (roomOffice) {
          if (!payload.officeRoom) return '請填辦公室房號';
          if (!payload.remitTotal) return '請填匯款總金額';
          if (!payload.remitRent) return '請填匯款租金金額';
          if (payload.remitCopy === '') return '請填匯款影印/傳真費金額（沒有請打 0）';
        } else if (isC || aCheckPath || aBothYes || roomBrand || roomCopy) {
          if (!payload.remitAmount) return '請填匯款金額';
        }
        if (roomCopy && payload.cashAmount === '') return '請填收現金金額（沒有請打 0）';
        if (needRemitMeta) {
          if (!payload.remitDate) return '請填匯款日期';
          if (!payload.remitTail) return '請填匯款後5碼';
        }
      }
      if (needContract) {
        if (!payload.contractStart) return '請填合約開始日期';
        if (!payload.contractEnd) return '請填合約到期日期';
        if (!payload.contractPeriods) return '請填合約期數';
        if (!payload.periodPrice) return '請填合約每期價格（含稅）';
        if (!payload.rentTotal) return '請填合約租金總額（不含押金）';
        if (!payload.deposit) return '請填合約押金';
      }
      if (needInvoice) {
        if (dInv && !payload.invoiceItem) return '請選發票項目';
        if (meetInvOnly) {
          if (!payload.meetDate) return '請填會議室租借日期';
          if (!payload.meetSlot) return '請填會議室租借時段';
        }
        if (officeInvOnly && !payload.officeRoom) return '請填辦公室房號';
        if (!payload.invoiceType) return '請選發票開立類型';
        if (payload.invoiceType === BIZ_INV_3) {
          if (!payload.invoiceBuyer) return '請填買受人';
          if (!payload.invoiceTaxId) return '請填統一編號';
        }
        if (!payload.invoiceAmount) return '請填發票金額';
        if (!payload.invoiceProduct) return '請填發票品名';
      }
      if (needRefund) {
        if (!payload.refundClient) return '請填退押客戶資訊';
        if (!payload.refundBank) return '請填退押帳戶銀行';
        if (!payload.refundBranch) return '請填退押帳戶銀行分行';
        if (!payload.refundName) return '請填退押帳戶戶名';
        if (!payload.refundAccount) return '請填退押帳戶號碼';
        if (!payload.refundFee) return '請選是否扣手續費';
        if (!payload.refundAmount) return '請填退押金額';
      }
    }
    return '';
  }

  /** T-207：讀檔中（尚未放進 state.files）的檔案數，用來維持 MAX_FILES 上限 */
  const filesCopying = {};

  /**
   * T-207：選檔後立刻把每個 File 讀成 ArrayBuffer 並建立記憶體複本，state.files 存複本；
   * 原檔之後被移動／OneDrive／NAS 改動也不影響送出。讀取失敗的檔不加入並提示重新選擇。
   * 格式檢查、MAX_FILES 上限維持原樣（申請人附件原本就沒有 10MB 檢查，不新增）。
   */
  function addPickedFiles(key, picked) {
    if (!state.files[key]) state.files[key] = [];
    const accepted = [];
    let full = false;
    for (const f of picked) {
      if (state.files[key].length + (filesCopying[key] || 0) + accepted.length >= MAX_FILES) {
        full = true;
        break;
      }
      const ext = fileExt(f.name, f.type);
      if (!ext) continue;
      accepted.push(f);
    }
    if (full) setMsg('最多上傳 ' + MAX_FILES + ' 個檔案', 'err');
    if (!accepted.length) {
      renderFiles(key);
      return Promise.resolve();
    }
    filesCopying[key] = (filesCopying[key] || 0) + accepted.length;
    const job = copyPickedFiles(accepted).then(({ copies, failed }) => {
      filesCopying[key] = Math.max(0, (filesCopying[key] || 0) - accepted.length);
      if (!state.files[key]) state.files[key] = [];
      for (const c of copies) {
        if (state.files[key].length >= MAX_FILES) break;
        state.files[key].push(c);
      }
      if (failed.length) setMsg(failed.map(fileReadFailMsg).join('；'), 'err');
      renderFiles(key);
    });
    return trackFileCopy(job);
  }

  function bindFileInput(inputId, key) {
    $(inputId)?.addEventListener('change', (e) => {
      const picked = Array.from(e.target.files || []);
      e.target.value = '';
      void addPickedFiles(key, picked);
    });
  }

  async function confirmCheckModalSubmit() {
    if (csReadonlyBlocked()) return; /* T-256 唯讀 */
    if (state.busy || !state.pendingSubmit) return;
    const gate = needsCompanyCompare(state.pendingSubmit.issueType)
      ? evaluateCompareGate(true)
      : { ok: true, acks: readModalAcks(), fullyMatched: true, systemDataPendingFix: false };
    if (!gate.ok) {
      setCheckModalStatus(gate.reason || '請勾齊檢核表', true);
      syncCheckConfirmEnabled();
      return;
    }
    const ctx = state.pendingSubmit;
    if (needsCompanyCompare(ctx.issueType)) {
      ctx.payload.companyCompare = buildCompanyComparePayload(gate);
      ctx.payload.systemDataPendingFix = false;
      if (ctx.payload.companyCompare) {
        ctx.payload.companyCompare.reverifiedAt = new Date().toISOString();
        if (ctx.payload.escrowStaff && ctx.payload.companyCompare.companyValues && typeof ctx.payload.companyCompare.companyValues === 'object') {
          ctx.payload.companyCompare.companyValues.escrowStaff = ctx.payload.escrowStaff;
        }
      }
    }
    closeCheckModal();
    await doActualSubmit(ctx);
  }

  async function doActualSubmit(ctx) {
    if (csReadonlyBlocked()) return; /* T-256 唯讀 */
    if (!ctx || state.busy) return;
    const { fullName, office, issueType, payload } = ctx;
    /* T-155 ISSUE_PAY（任何細項）：有查且全部相符 → 真實比對結果；其餘 → 「略過比對」誠實紀錄（見 payCompanyComparePayload） */
    if (payLookupOptional(issueType)) {
      payload.companyCompare = payCompanyComparePayload(payload.address || val('fin-address'));
      payload.systemDataPendingFix = false;
    } else if (issueType === ISSUE_GEN) {
      /* 12/21 為倢「一般宅不用比對公司系統」：誠實寫略過紀錄（fin_report_submit 需 comparedAt＋allOk 才放行） */
      payload.companyCompare = buildSkippedCompanyCompare(payload.address || val('fin-address'), GEN_SKIP_REASON);
      payload.systemDataPendingFix = false;
    }
    state.busy = true;
    const btn = $('fin-submit');
    if (btn) { btn.disabled = true; btn.textContent = '送出中…'; }
    try {
      const depositLabel = DEPOSIT_FILE_LABEL[payload.depositType] || '押金證明';
      const docsLabel = pkgDocsFileLabel(String(payload.pkgDocs || '').split('、').filter(Boolean));
      const llDocGroups = Object.values(LL_DOC_SETS).flat().map((d) => ({ key: d.key, label: '異動｜' + d.label }));
      const groups = [
        { key: 'contract', label: '契約書+行政檢核表' },
        { key: 'deposit', label: depositLabel.replace(/上傳$/, '') },
        { key: 'sign', label: docsLabel.replace(/上傳$/, '') },
        { key: 'receivable', label: '其他費用金額' },
        { key: 'topup', label: '補押金差額明細' },
        { key: 'gap', label: '空窗簽呈' },
        { key: 'refundGap', label: '退押空窗簽呈(總經理)' },
        { key: 'cancelSheet', label: '解約單' },
        { key: 'payPassbook', label: '匯款人存摺封面' },
        { key: 'payOrigin', label: '原匯款明細' },
        { key: 'fee', label: '費用佐證' },
        { key: 'collect', label: '催收資料' },
        { key: 'stop', label: '止付簽呈' },
        { key: 'genLeaseAuth', label: '委託租賃' },
        { key: 'genLeaseContract', label: '租賃契約' },
        { key: 'genManageAuth', label: '委託管理' },
        { key: 'genCancel', label: '解約單' },
        { key: 'misc', label: '附件' },
        { key: 'office', label: '商辦附件' },
        { key: 'change', label: '異動附件' }
      ].concat(llDocGroups).concat([{ key: 'supp', label: '補件附件' }]);
      let files = [];
      /* T-207 步驟 2/3 附件上傳：先等選檔的記憶體複本完成；每個檔的準備／上傳遇網路瞬斷各自重試 1 次 */
      try {
        await waitFileCopies();
        for (const g of groups) {
          const uploaded = await uploadSelected(state.files[g.key] || []);
          files = files.concat(uploaded.map((f) => Object.assign({}, f, { name: g.label + '｜' + f.name })));
        }
      } catch (ex) {
        throw stageError(2, ex);
      }
      if (!payload.originSerial && window.FinAddrMerge && typeof window.FinAddrMerge.findSameTypeOpen === 'function') {
        const subNow = window.FinAddrMerge.rowSubItem({ payload });
        const dup = window.FinAddrMerge.findSameTypeOpen(state.mine || [], payload.address, issueType, subNow);
        if (dup) {
          throw new Error('此地址已有相同類別（' + issueShort(issueType) + (subNow ? '・' + subNow : '') + '，#' + dup.id + '）的未結案申請，請直接查看或修改原案件，避免重複送件');
        }
      }
      /*
       * T-207 步驟 3/3 表單送出：只有確定是 fetch 層失敗（沒拿到任何 HTTP 回應）才重試 1 次，
       * 重試用同一份 p_data（不改 payload）；逾時、HTTP／資料庫錯誤一律不重試。
       * 若第一次其實已寫入（回應在路上斷掉），重試會被既有「同地址未結案」檢查（ADDR_OPEN）擋下 → 提示到列表確認。
       */
      const submitArgs = { p_token: token(), p_data: { fullName, office, issueType, payload, files } };
      let retriedSubmit = false;
      let res;
      try {
        res = await withNetRetry((attempt) => {
          if (attempt) retriedSubmit = true;
          return rpc('fin_report_submit', submitArgs);
        });
      } catch (ex) {
        throw stageError(3, ex);
      }
      if (!res?.ok) {
        if (res?.code === 'ADDR_OPEN' && retriedSubmit) {
          state.mineLoaded = false;
          loadMine().catch(() => {});
          throw stageError(3, new Error('第一次送出時網路中斷，系統顯示此地址已有未結案申請，可能第一次其實已送出成功；請先到「我的申請」確認是否已有這筆案件，不要重複送件'));
        }
        if (res?.code === 'ADDR_OPEN') {
          throw stageError(3, new Error('此地址已有未結案申請（資料庫待套用同地址多類別更新後即可同地址補送不同類別）'));
        }
        /* T-281：重複地址錯誤只顯示伺服器給的文字，不把 res.open 裡別人案件的明細畫出來 */
        if (isCsSubmitEnabled() && (res?.code === 'ADDR_DUP_TYPE' || res?.code === 'ADDR_OPEN')) {
          throw stageError(3, new Error(res?.error || '此地址已有相同類別的未結案申請，請先洽財務部確認，避免重複送件'));
        }
        throw stageError(3, new Error(res?.error || '送出失敗'));
      }
      const line = res.line || {};
      const inlineCtx = addCatFormMounted() ? state.addCatContext : null;
      stopDraftTimer();
      if (inlineCtx) {
        /* 明細內就地新增：不動原本草稿（不刪暫存、不清下方表單），表單放回原位並還原，結果顯示在原案件明細 */
        const subNow = window.FinAddrMerge && typeof window.FinAddrMerge.rowSubItem === 'function'
          ? window.FinAddrMerge.rowSubItem({ payload }) : '';
        const label = issueShort(issueType) + (subNow ? '・' + subNow : '');
        finishAddCategory({ noRender: true });
        state.addCatFlash = {
          sourceId: inlineCtx.sourceId,
          kind: line.error ? 'warn' : 'ok',
          text: line.error
            ? ('✓ 已送出新增類別「' + label + '」，但 LINE 未送出：' + line.error + '（請至財務回報後台查看）')
            : ('✓ 已送出新增類別「' + label + '」，並已通知財務部（' + (line.recipients || 0) + ' 人）')
        };
        rerenderAddCatBlocks();
      } else {
        if (line.error) setMsg('已送出，但 LINE 未送出：' + line.error + '（請至財務回報後台查看）', 'warn');
        else setMsg('已送出，並已通知財務部（' + (line.recipients || 0) + ' 人）', 'ok');
        await clearFinDraft(state.currentDraftId);
        resetFinanceForm();
      }
      state.mineLoaded = false;
      await loadMine();
    } catch (ex) {
      setMsg(ex.message || String(ex), 'err');
    } finally {
      state.busy = false;
      if (btn) btn.textContent = addCatSubmitLabel();
      syncSubmitEnabled();
    }
  }

  function bind() {
    const page = $('page-finance');
    if (!page || page.dataset.finBound) return;
    page.dataset.finBound = '1';
    fillOffice();
    ensureLlDocUploads();
    ensureLeaseKindField();
    ensureEscrowStaffField();
    page.addEventListener('input', (e) => {
      if (e.target && e.target.closest && e.target.closest('#fin-form')) scheduleFinDraftSave();
    });
    page.addEventListener('change', (e) => {
      if (e.target && e.target.closest && e.target.closest('#fin-form')) scheduleFinDraftSave();
      if (e.target.matches('input[name="fin-issue"]')) return;
      if (e.target.matches('input[name="fin-stop-category"]')) {
        /* 12/14 止付類別：選「其他」才出現其他說明；改選其他類別時清空說明 */
        if (checked('fin-stop-category') !== '其他' && $('fin-stop-category-other')) $('fin-stop-category-other').value = '';
        syncStopCategoryOther();
      }
      if (e.target.matches('input[name="fin-pkg-item"]')) {
        // 切項目 → 對齊「這次要查哪種約」；退押／再媒合＝舊約，其餘＝新約
        const prevMode = state.snapshotMode || '';
        syncLookupModeUi({ force: true });
        const addrNow = val('fin-address');
        const modeNow = isRefundLookup() ? 'refund' : 'default';
        if (addrNow && (prevMode !== modeNow || !state.companySnapshot)) {
          void loadLeasesForAddress(addrNow).catch((ex) => {
            clearLeasePick();
            setLookupStatus(ex.message || String(ex), true);
          });
        } else {
          syncLeaseKindUi();
          autoSwitchLeaseKind();
        }
        const modeHint = isRefundLookup()
          ? '目前查「舊約」（到期點交／解約退押／再媒合）'
          : '目前查「新約／有效約」（新媒合、續約）';
        if (!addrNow) setLookupStatus(modeHint + '。請輸入地址後按「查公司資料」。');
        else if (prevMode === modeNow && state.companySnapshot) setLookupStatus(modeHint);
      }
      if (e.target.matches('input[name="fin-lookup-mode"]')) {
        const addrNow = val('fin-address');
        if (addrNow) {
          void loadLeasesForAddress(addrNow).catch((ex) => {
            clearLeasePick();
            setLookupStatus(ex.message || String(ex), true);
          });
        } else {
          setLookupStatus(
            isRefundLookup()
              ? '已選「舊約」。輸入地址後按查公司資料（找已到期／已解約）。'
              : '已選「新約」。輸入地址後按查公司資料（找有效約／續約）。'
          );
        }
      }
      if (e.target.matches('input[name="fin-lease-contract-kind"]')) {
        // 使用者手動改「帶入合約」：之後改退押類型不再自動切換
        const kind = LEASE_KIND_BY_LABEL[e.target.value] || '';
        if (kind) {
          void switchLeaseKind(kind, { manual: true }).catch((ex) => setLookupStatus(ex.message || String(ex), true));
        }
        return;
      }
      if (e.target.matches('input[name="fin-refund-type"]')) {
        const kindBefore = state.leaseKind;
        autoSwitchLeaseKind();
        // 12/17 進出「包租＋轉租一次處理」：同步「帶入合約」顯示、包租金額區與提示
        syncLeaseKindUi();
        if (state.leaseKind === kindBefore) {
          const cur = (state.leaseOptions || []).find((o) => o.id === val('fin-lease-pick')) || null;
          if (cur) {
            applyBaoMoney(cur, { onlyEmpty: true });
            setAutofillOkStatus({ leaseCount: visibleLeaseOptions(state.leaseOptions).length, enrichError: cur.enrichError });
          }
        }
      }
      if (e.target.id === 'fin-lease-pick') {
        const opt = state.leaseOptions.find((o) => o.id === e.target.value);
        if (opt) {
          applyLeaseOption(opt);
          void (async () => {
            try {
              setLookupStatus('帶入該租期的押金與案件資料…');
              await enrichLeaseFromCompany(opt);
              applyLeaseOption(opt);
              renderLeasePick(state.leaseOptions, opt.id);
              setAutofillOkStatus({ leaseCount: visibleLeaseOptions(state.leaseOptions).length, enrichError: opt.enrichError });
              await runCompanyCompare();
            } catch (ex) {
              setLookupStatus(ex.message || String(ex), true);
            }
          })();
        } else {
          resetCompanyCompare('請選擇租期以自動帶入公司資料');
        }
        return;
      }
      if (e.target.id === 'fin-address') {
        state.leaseKindManual = false;
        state.leaseKindManualKind = '';
        state.lookupMatchNo = '';
        clearAddrPick();
        clearLeasePick();
        state.companySnapshot = null;
        setLookupStatus('');
        resetCompanyCompare('地址已變更，請重新查公司資料');
        resetInlineAcks();
      }
      if (e.target.matches('#fin-inline-check input[type="checkbox"]')) {
        const row = e.target.closest('[data-fin-ack]');
        const key = row && row.getAttribute('data-fin-ack');
        if (key && key !== 'mgmtInAr') {
          state.inlineAck[key] = !!e.target.checked;
          renderInlineCheck();
        }
        return;
      }
      if (e.target.matches('input[name="fin-receivable"]')) {
        onReceivableChange(e.target);
      }
      /* 「保證人」與「六個月繳租證明」擇一：勾一個就取消另一個（信任租、簽呈仍可複選）；之後照原流程 syncPanels 重畫上傳欄 */
      if (e.target.matches('input[name="fin-pkg-docs-path"]') && e.target.checked) {
        const rival = DOCS_EXCLUSIVE_PAIRS[e.target.value];
        if (rival) {
          const other = document.querySelector('#page-finance input[name="fin-pkg-docs-path"][value="' + rival + '"]');
          if (other) other.checked = false;
        }
      }
      if (e.target.matches('[data-fin-cmp-input]')) {
        resetCompanyCompare('欄位已變更，送出時會再核對公司系統');
        maybeResetAckFromField(e.target);
      }
      if (e.target.matches('[data-fin-check-ack]')) {
        syncCheckConfirmEnabled();
        return;
      }
      if (e.target.matches('input[type="radio"], #fin-office, input[type="checkbox"]')) {
        maybeResetAckFromField(e.target);
        syncPanels();
        syncSubmitEnabled();
      }
    });
    page.addEventListener('input', (e) => {
      if (e.target.matches('[data-fin-cmp-input]')) {
        resetCompanyCompare('欄位已變更，送出時會再核對公司系統');
        maybeResetAckFromField(e.target);
      }
      /* T-155 ISSUE_PAY 可手填：地址／房東／房客一有內容就顯示檢核表（只在顯示狀態改變時重畫） */
      if (payLookupOptionalActive() && e.target.matches('#fin-address, #fin-landlord, #fin-tenant')) {
        const box = $('fin-inline-check');
        if (box && box.hidden === shouldShowInlineCheck()) renderInlineCheck();
      }
    });
    $('fin-addr-lookup')?.addEventListener('click', () => { void lookupCompanyByAddress(); });
    $('fin-address')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!canCompanyCompare(checked('fin-issue'))) return;
        void lookupCompanyByAddress();
      }
    });
    $('fin-check-cancel')?.addEventListener('click', () => {
      closeCheckModal();
      syncSubmitEnabled();
    });
    $('fin-check-confirm')?.addEventListener('click', () => { void confirmCheckModalSubmit(); });
    $('fin-check-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'fin-check-modal') {
        closeCheckModal();
        syncSubmitEnabled();
      }
    });
    page.addEventListener('click', (e) => {
      const ynBtn = e.target.closest('#fin-inline-check [data-fin-ack-yn]');
      if (ynBtn && page.contains(ynBtn)) {
        e.preventDefault();
        const yn = ynBtn.getAttribute('data-fin-ack-yn');
        state.inlineAck.mgmtInAr = true;
        setReceivableMgmt(yn);
        renderInlineCheck();
        return;
      }
      const toggle = e.target.closest('#fin-addr-pick-toggle');
      if (toggle && page.contains(toggle)) {
        const open = toggle.getAttribute('aria-expanded') === 'true';
        setAddrPickOpen(!open);
        return;
      }
      const addrBtn = e.target.closest('[data-fin-addr-idx]');
      if (addrBtn && page.contains(addrBtn)) {
        const idx = Number(addrBtn.getAttribute('data-fin-addr-idx'));
        if (Number.isFinite(idx)) selectAddrOption(idx);
      }
    });
    bindFileInput('fin-files-sign', 'sign');
    bindFileInput('fin-files-deposit', 'deposit');
    bindFileInput('fin-files-receivable', 'receivable');
    bindFileInput('fin-files-topup', 'topup');
    bindFileInput('fin-files-contract', 'contract');
    bindFileInput('fin-files-gap', 'gap');
    bindFileInput('fin-files-refund-gap', 'refundGap');
    bindFileInput('fin-files-cancel-sheet', 'cancelSheet');
    bindFileInput('fin-files-pay-passbook', 'payPassbook');
    bindFileInput('fin-files-pay-passbook-over', 'payPassbook');
    bindFileInput('fin-files-pay-origin', 'payOrigin');
    bindFileInput('fin-files-pay-origin-over', 'payOrigin');
    bindFileInput('fin-files-fee', 'fee');
    bindFileInput('fin-files-collect', 'collect');
    bindFileInput('fin-files-stop', 'stop');
    bindFileInput('fin-files-gen-lease-auth', 'genLeaseAuth');
    bindFileInput('fin-files-gen-lease-contract', 'genLeaseContract');
    bindFileInput('fin-files-gen-manage-auth', 'genManageAuth');
    bindFileInput('fin-files-gen-cancel', 'genCancel');
    bindFileInput('fin-files-misc', 'misc');
    bindFileInput('fin-files-office', 'office');
    bindFileInput('fin-files-change', 'change');
    LL_DOC_KEYS.forEach((k) => bindFileInput('fin-files-' + k, k));
    page.addEventListener('click', (e) => {
      const head = e.target.closest('.fin-issue-head');
      if (head && page.contains(head)) {
        e.preventDefault();
        const input = head.querySelector('input[name="fin-issue"]');
        if (!input) return;
        const wasOn = !!input.checked;
        /* 12/20 am4「不動向下展開」：不 scrollIntoView；展開／收合（含「← 換類別」）時其他卡片與上方四格統計會藏起／出現，
         * 以被點的標題為錨點同步補回位移，畫面維持在點擊處、內容往下長（同一個 task 內完成，不會先跳再拉回） */
        keepAnchorStill(head, () => {
          document.querySelectorAll('#page-finance input[name="fin-issue"]').forEach((r) => {
            r.checked = false;
          });
          if (!wasOn) input.checked = true;
          if (input.checked && addCatFormMounted()) applyAddCategoryPrefill();
          syncPanels();
          try { window.FinWizard && window.FinWizard.render && window.FinWizard.render(); } catch (_) { /* ignore */ }
        });
        return;
      }
      // 點選項後接續欄位出現在下方；標題／選項留在原位，不要整頁往上跳
      const radioLab = e.target.closest('.hr-radio');
      if (radioLab && page.contains(radioLab)) {
        const anchorTop = radioLab.getBoundingClientRect().top;
        setTimeout(() => keepHeadStable(radioLab, anchorTop), 0);
      }
      if (e.target.id === 'fin-add-roommate' || e.target.closest('#fin-add-roommate')) {
        if (state.roommateCount < MAX_ROOMMATES) {
          state.roommateCount += 1;
          renderRoommateRows();
        }
        return;
      }
      if (e.target.id === 'fin-add-emergency' || e.target.closest('#fin-add-emergency')) {
        if (state.emergencyCount < MAX_EMERGENCY) {
          state.emergencyCount += 1;
          renderEmergencyRows();
          try { $('fin-emg-name-' + state.emergencyCount)?.focus(); } catch (_) {}
        }
        return;
      }
      const rmEmg = e.target.closest('[data-fin-rm-emergency]');
      if (rmEmg) {
        const idx = Number(rmEmg.getAttribute('data-fin-rm-emergency'));
        const vals = emergencyRowValues();
        if (Number.isInteger(idx) && idx >= 0 && idx < vals.length) {
          vals.splice(idx, 1);
          state.emergencyCount = vals.length;
          renderEmergencyRows(vals);
        }
        return;
      }
      const rmMate = e.target.closest('[data-fin-rm-roommate]');
      if (rmMate) {
        const idx = Number(rmMate.getAttribute('data-fin-rm-roommate'));
        const names = Array.from(document.querySelectorAll('#page-finance .fin-roommate-name')).map((el) => el.value);
        if (Number.isFinite(idx) && names.length > 1) {
          names.splice(idx, 1);
          state.roommateCount = names.length;
          renderRoommateRows();
          document.querySelectorAll('#page-finance .fin-roommate-name').forEach((el, i) => {
            el.value = names[i] || '';
          });
        }
        return;
      }
      const btn = e.target.closest('[data-fin-rm]');
      if (!btn) return;
      const key = btn.getAttribute('data-fin-rm-key');
      const i = Number(btn.getAttribute('data-fin-rm'));
      if (!key || !state.files[key] || !Number.isFinite(i)) return;
      state.files[key].splice(i, 1);
      renderFiles(key);
    });

    $('fin-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (state.busy || state.pendingSubmit) return;
      setMsg('');
      if (!token()) { setMsg('請先登入工具箱再送出', 'err'); return; }
      /* T-207：選完檔立刻按送出 → 先等記憶體複本完成，避免漏檔或附件數檢查誤判 */
      if (pendingFileCopies.size) {
        if (state.busy || state.pendingSubmit) return;
        await waitFileCopies();
        if (state.busy || state.pendingSubmit) return;
      }
      const fullName = val('fin-full-name');
      const issueType = checked('fin-issue');
      let office = resolveOffice();
      if (!fullName) { setMsg('請填姓名全名', 'err'); return; }
      if (!issueType) { setMsg('請選擇回報問題', 'err'); return; }
      if (issueType === ISSUE_OFFICE) {
        office = checked('fin-venue') || '商辦部';
      } else if (!office) {
        setMsg('請選案件所屬處所', 'err');
        return;
      }
      const payload = collectPayload();
      const fileCount = Object.fromEntries(Object.keys(state.files).map((k) => [k, state.files[k].length]));
      const err = validate(issueType, payload, fileCount);
      if (err) { setMsg(err, 'err'); return; }

      const ctx = { fullName, office, issueType, payload };
      /* ISSUE_PAY 不強制比對：走下面的檢核表＋doActualSubmit（companyCompare 由 payCompanyComparePayload 決定） */
      if (needsCompanyCompare(issueType)) {
        const btn = $('fin-submit');
        if (btn) { btn.disabled = true; btn.textContent = '核對中…'; }
        try {
          await runCompanyCompare();
          if (state.cmpLastError) {
            setMsg(stageError(1, state.cmpLastError).message, 'err');
            return;
          }
          const gate = evaluateCompareGate(true);
          if (!gate.ok) {
            setMsg(gate.reason || '欄位與公司系統不符，請修正後再送出', 'err');
            const miss = $('fin-inline-check-msg');
            if (miss) { miss.textContent = gate.reason || ''; miss.classList.remove('is-ok'); }
            $('fin-inline-check')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
          }
          ctx.payload.companyCompare = buildCompanyComparePayload(gate);
          ctx.payload.systemDataPendingFix = false;
          if (ctx.payload.companyCompare) {
            ctx.payload.companyCompare.reverifiedAt = new Date().toISOString();
          }
        } catch (ex) {
          setMsg(stageError(1, ex).message, 'err');
          return;
        } finally {
          if (btn) btn.textContent = addCatSubmitLabel();
          syncSubmitEnabled();
        }
        await doActualSubmit(ctx);
        return;
      }
      const onlyCheck = inlineCheckMissing();
      if (onlyCheck) {
        setMsg(onlyCheck, 'err');
        $('fin-inline-check')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      await doActualSubmit(ctx);
    });

    bindDash();
    syncPanels();
  }


  function resetFinanceForm(opts) {
    /* 就地新增中若有人重設表單（開暫存、新開一筆等）→ 先結束就地新增、表單放回原位 */
    if (!(opts && opts.keepAddCat) && state.addCatContext) finishAddCategory();
    state.currentDraftId = '';
    $('fin-form')?.reset();
    Object.keys(state.files).forEach((k) => { state.files[k] = []; });
    resetRoommates();
    resetEmergency();
    clearAddrPick();
    state.leaseKind = '';
    state.leaseKindManual = false;
    state.leaseKindManualKind = '';
    clearLeasePick();
    state.companySnapshot = null;
    state.suppOrigin = null;
    state.suppCandidates = [];
    resetCompanyCompare();
    state.cmpStale = false;
    state.payLookupMissed = false;
    state.arChoice = '';
    state.receivable = [];
    resetInlineAcks();
    setLookupStatus('');
    renderFiles();
    fillOffice();
    syncPanels();
    try { window.FinWizard && window.FinWizard.render && window.FinWizard.render(); } catch (_) {}
  }

  const FIN_DRAFT_DB = 'skyfun-fin-report';
  const FIN_DRAFT_STORE = 'drafts';
  const FIN_DRAFT_LS = 'skyfun-fin-report-draft:v1:';
  const FIN_DRAFT_LS_V2 = 'skyfun-fin-report-draft:v2:';

  function finDraftUserKey() {
    const u = sessionUser();
    return String(u.id || u.username || u.name || '').trim() || 'guest';
  }

  function finDraftLegacyIdbKey() {
    return 'draft:' + finDraftUserKey();
  }

  function finDraftIdbKey(id) {
    return 'draft:' + finDraftUserKey() + ':' + id;
  }

  function finDraftIndexKey() {
    return 'index:' + finDraftUserKey();
  }

  function finDraftLegacyLsKey() {
    return FIN_DRAFT_LS + finDraftUserKey();
  }

  function finDraftLsKeyV2(id) {
    return FIN_DRAFT_LS_V2 + finDraftUserKey() + ':' + id;
  }

  function newFinDraftId() {
    return 'd' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function finDraftIdb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open(FIN_DRAFT_DB, 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(FIN_DRAFT_STORE)) r.result.createObjectStore(FIN_DRAFT_STORE);
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  }

  function stopDraftTimer() {
    clearTimeout(state.draftTimer);
    state.draftTimer = 0;
  }

  function setDraftStatus(msg, kind) {
    document.querySelectorAll('#page-finance .fin-draft-status').forEach((el) => {
      el.textContent = msg || '';
      el.className = 'fin-draft-status' + (msg && kind ? ' is-' + kind : '');
    });
  }

  function readDraftFields() {
    const form = $('fin-form');
    const ids = {};
    const radios = {};
    const checks = {};
    if (!form) return { ids, radios, checks };
    form.querySelectorAll('input, select, textarea').forEach((el) => {
      if (el.type === 'file') return;
      if (el.type === 'radio') {
        if (el.name && el.checked) radios[el.name] = el.value;
        return;
      }
      if (el.type === 'checkbox') {
        if (!el.name) {
          if (el.id) ids[el.id] = !!el.checked;
          return;
        }
        if (!checks[el.name]) checks[el.name] = [];
        if (el.checked) checks[el.name].push(el.value);
        return;
      }
      const k = el.id || el.name;
      if (k) ids[k] = el.value;
    });
    return { ids, radios, checks };
  }

  function applyDraftFields(fields) {
    if (!fields) return;
    Object.entries(fields.radios || {}).forEach(([name, value]) => {
      let v = String(value);
      if (name === 'fin-biz-income' && v === '影印/傳真費') {
        const wrap = document.getElementById('fin-biz-income-legacy-wrap');
        if (wrap) wrap.hidden = false;
      }
      const el = document.querySelector('#page-finance input:is([type="radio"],[type="checkbox"])[name="' + CSS.escape(name) + '"][value="' + CSS.escape(v) + '"]');
      if (el) el.checked = true;
    });
    Object.entries(fields.ids || {}).forEach(([id, value]) => {
      const el = $(id);
      if (!el) return;
      if (el.type === 'checkbox') el.checked = !!value;
      else if (id === 'fin-cmp-case-type') el.value = normalizeDraftCaseType(value); // T-204：舊草稿案件類型轉新四類
      else if (el.type !== 'radio' && el.type !== 'file') el.value = value == null ? '' : String(value);
    });
    Object.entries(fields.checks || {}).forEach(([name, values]) => {
      const set = new Set(values || []);
      document.querySelectorAll('#page-finance input[type="checkbox"][name="' + CSS.escape(name) + '"]').forEach((el) => {
        el.checked = set.has(el.value);
      });
    });
  }

  function draftHasContent(payload) {
    if (!payload) return false;
    const files = payload.files || {};
    if (Object.keys(files).some((k) => Array.isArray(files[k]) && files[k].length)) return true;
    const fields = payload.fields || {};
    const skip = { 'fin-full-name': 1, 'fin-office': 1, 'fin-office-other': 1 };
    const ids = fields.ids || {};
    if (Object.entries(ids).some(([k, v]) => !skip[k] && String(v || '').trim())) return true;
    const radios = fields.radios || {};
    if (Object.keys(radios).length) return true;
    const st = payload.state || {};
    if (st.arChoice || (st.receivable && st.receivable.length)) return true;
    if (st.inlineAck && Object.values(st.inlineAck).some(Boolean)) return true;
    return false;
  }

  function draftTitle(payload) {
    if (!payload) return '未命名暫存';
    if (payload.title && String(payload.title).trim()) return String(payload.title).trim();
    const fields = payload.fields || {};
    const radios = fields.radios || {};
    const ids = fields.ids || {};
    const issue = radios['fin-issue'] || (payload.wizard && payload.wizard.issue) || '';
    const short = issue ? issueShort(issue) : '';
    const bizItem = radios['fin-biz-item'] || '';
    const bizLabel = bizItem ? officeItemDisplay(bizItem) : bizItem;
    const pick = [
      bizLabel,
      radios['fin-biz-income'],
      radios['fin-biz-post-kind'],
      radios['fin-pkg-item'] || radios['fin-pay-item'] || radios['fin-collect-item'] || radios['fin-gen-item'] || radios['fin-stop-item']
    ].filter(Boolean);
    const uniq = [];
    pick.forEach((x) => { if (x && !uniq.includes(x)) uniq.push(x); });
    const addr = String(ids['fin-address'] || ids['fin-client-info'] || ids['fin-office-room'] || '').trim();
    const bits = [short || '金流申請'].concat(uniq.slice(0, 2));
    if (addr) bits.push(addr);
    return bits.filter(Boolean).join('｜');
  }

  function serializeDraftFiles() {
    const out = {};
    Object.keys(state.files).forEach((k) => {
      out[k] = (state.files[k] || []).map((f) => {
        const blob = f instanceof Blob ? f : (f && f.blob);
        if (!blob) return null;
        return {
          name: f.name || 'file',
          type: f.type || blob.type || '',
          size: f.size || blob.size || 0,
          lastModified: f.lastModified || Date.now(),
          blob: blob
        };
      }).filter(Boolean);
    });
    return out;
  }

  function restoreDraftFiles(files) {
    Object.keys(state.files).forEach((k) => { state.files[k] = []; });
    Object.entries(files || {}).forEach(([k, arr]) => {
      state.files[k] = (arr || []).map((f) => {
        const blob = f && f.blob;
        if (!(blob instanceof Blob)) return null;
        try {
          return new File([blob], f.name || 'file', { type: f.type || blob.type || '', lastModified: f.lastModified || Date.now() });
        } catch (_) {
          blob.name = f.name || 'file';
          return blob;
        }
      }).filter(Boolean);
    });
  }

  function wizardDraftPos() {
    try {
      const wz = window.FinWizard && window.FinWizard._state;
      if (!wz) return { issue: checked('fin-issue') || '', idx: 0, stepKey: '' };
      const step = (wz.steps || [])[wz.idx] || {};
      return { issue: wz.issue || checked('fin-issue') || '', idx: wz.idx || 0, stepKey: step.key || step.title || '' };
    } catch (_) {
      return { issue: checked('fin-issue') || '', idx: 0, stepKey: '' };
    }
  }

  function buildDraftPayload(includeFiles, id) {
    const wiz = wizardDraftPos();
    const payload = {
      v: 2,
      id: id || state.currentDraftId || newFinDraftId(),
      savedAt: Date.now(),
      fields: readDraftFields(),
      state: {
        inlineAck: Object.assign({}, state.inlineAck),
        arChoice: state.arChoice || '',
        receivable: Array.isArray(state.receivable) ? state.receivable.slice() : [],
        roommateCount: state.roommateCount || 1,
        emergencyCount: Number.isFinite(Number(state.emergencyCount)) ? Number(state.emergencyCount) : EMERGENCY_DEFAULT_ROWS,
        leasePick: val('fin-lease-pick'),
        leaseOptions: state.leaseOptions || [],
        leaseKind: state.leaseKind || '',
        leaseKindManual: !!state.leaseKindManual,
        leaseKindManualKind: state.leaseKindManualKind || '',
        companySnapshot: state.companySnapshot || null,
        companyCompare: state.companyCompare || null,
        suppOrigin: state.suppOrigin || null,
        suppCandidates: state.suppCandidates || [],
        addrOptions: state.addrOptions || [],
        selectedAddrIdx: state.selectedAddrIdx
      },
      wizard: wiz,
      filesKept: !!includeFiles
    };
    payload.title = draftTitle(payload);
    if (includeFiles) payload.files = serializeDraftFiles();
    return payload;
  }

  function idbReq(req) {
    return new Promise((ok, no) => {
      req.onsuccess = () => ok(req.result);
      req.onerror = () => no(req.error);
    });
  }

  async function idbPut(key, value) {
    const db = await finDraftIdb();
    const tx = db.transaction(FIN_DRAFT_STORE, 'readwrite');
    tx.objectStore(FIN_DRAFT_STORE).put(value, key);
    await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
  }

  async function idbGet(key) {
    try {
      const db = await finDraftIdb();
      return await idbReq(db.transaction(FIN_DRAFT_STORE).objectStore(FIN_DRAFT_STORE).get(key));
    } catch (_) {
      return undefined;
    }
  }

  async function idbDel(key) {
    try {
      const db = await finDraftIdb();
      const tx = db.transaction(FIN_DRAFT_STORE, 'readwrite');
      tx.objectStore(FIN_DRAFT_STORE).delete(key);
      await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
    } catch (_) { /* ignore */ }
  }

  async function idbKeysForUser() {
    try {
      const db = await finDraftIdb();
      const keys = await idbReq(db.transaction(FIN_DRAFT_STORE).objectStore(FIN_DRAFT_STORE).getAllKeys());
      const prefix = 'draft:' + finDraftUserKey() + ':';
      return (keys || []).filter((k) => String(k).indexOf(prefix) === 0).map(String);
    } catch (_) {
      return [];
    }
  }

  function lsLite(payload) {
    const lite = Object.assign({}, payload, { files: undefined, filesKept: false, fileNote: '附件需重新上傳' });
    return lite;
  }

  async function writeFinDraftRecord(payload) {
    const id = payload.id || newFinDraftId();
    payload.id = id;
    payload.v = 2;
    try {
      await idbPut(finDraftIdbKey(id), payload);
      try { localStorage.removeItem(finDraftLsKeyV2(id)); } catch (_) {}
      return { ok: true, filesKept: !!payload.filesKept, id: id };
    } catch (ex) {
      const lite = lsLite(payload);
      try {
        localStorage.setItem(finDraftLsKeyV2(id), JSON.stringify(lite));
        return { ok: true, filesKept: false, fallback: true, id: id };
      } catch (e2) {
        throw new Error('暫存失敗：此裝置空間不足或瀏覽器不允許本機儲存');
      }
    }
  }

  async function readFinDraftById(id) {
    if (!id) return null;
    const d = await idbGet(finDraftIdbKey(id));
    if (d) return d;
    try {
      const raw = localStorage.getItem(finDraftLsKeyV2(id));
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  async function deleteFinDraftById(id) {
    if (!id) return;
    await idbDel(finDraftIdbKey(id));
    try { localStorage.removeItem(finDraftLsKeyV2(id)); } catch (_) {}
    if (state.currentDraftId === id) state.currentDraftId = '';
  }

  async function readLegacyFinDraft() {
    const d = await idbGet(finDraftLegacyIdbKey());
    if (d && draftHasContent(d)) return d;
    try {
      const raw = localStorage.getItem(finDraftLegacyLsKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return draftHasContent(parsed) ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  async function deleteLegacyFinDraft() {
    await idbDel(finDraftLegacyIdbKey());
    try { localStorage.removeItem(finDraftLegacyLsKey()); } catch (_) {}
  }

  async function migrateLegacyFinDraft() {
    const old = await readLegacyFinDraft();
    if (old && draftHasContent(old)) {
      if (!old.id) old.id = newFinDraftId();
      old.v = 2;
      old.title = draftTitle(old);
      if (!old.savedAt) old.savedAt = Date.now();
      await writeFinDraftRecord(old);
      await deleteLegacyFinDraft();
    }
  }

  function listLsDraftIds() {
    const ids = [];
    const prefix = FIN_DRAFT_LS_V2 + finDraftUserKey() + ':';
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.indexOf(prefix) !== 0) continue;
        const id = k.slice(prefix.length);
        if (!id || id === 'index') continue;
        ids.push(id);
      }
    } catch (_) { /* ignore */ }
    return ids;
  }

  async function listFinDrafts() {
    await migrateLegacyFinDraft();
    const idSet = new Set();
    (await idbKeysForUser()).forEach((k) => {
      const id = String(k).slice(('draft:' + finDraftUserKey() + ':').length);
      if (id) idSet.add(id);
    });
    listLsDraftIds().forEach((id) => idSet.add(id));
    const out = [];
    for (const id of idSet) {
      const payload = await readFinDraftById(id);
      if (!draftHasContent(payload)) continue;
      if (!payload.id) payload.id = id;
      out.push(payload);
    }
    out.sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0));
    return out;
  }

  async function refreshDraftList(opts) {
    state.drafts = await listFinDrafts();
    renderGauges();
    if (state.detailKey === 'draft' || (opts && opts.forceDetail)) renderDetail();
  }

  async function clearFinDraft(id) {
    stopDraftTimer();
    const target = id || state.currentDraftId;
    if (target) await deleteFinDraftById(target);
    setDraftStatus('');
    await refreshDraftList();
  }

  async function saveFinDraft(opts) {
    if (state.restoring || state.draftPromptOpen) return { ok: false, skipped: true };
    /* 明細內就地新增類別的內容不存成草稿（原本的草稿已在進入前保存，結束後還原） */
    if (addCatFormMounted()) {
      if (opts && opts.fromButton) setDraftStatus('新增案件類別不提供暫存；可按「取消」回到原本的填單', 'err');
      return { ok: false, skipped: true };
    }
    const includeFiles = !opts || opts.includeFiles !== false;
    const payload = buildDraftPayload(includeFiles, (opts && opts.id) || state.currentDraftId);
    if (!draftHasContent(payload) && !(opts && opts.force)) {
      if (opts && opts.fromButton) setDraftStatus('請先填寫內容再暫存', 'err');
      return { ok: false, empty: true };
    }
    const res = await writeFinDraftRecord(payload);
    state.currentDraftId = res.id;
    const t = fmtDraftWhen(payload.savedAt);
    let msg = '已暫存「' + draftTitle(payload) + '」' + (t ? (' ' + t) : '');
    if (!res.filesKept) msg += '（附件需重新上傳）';
    setDraftStatus(msg, 'ok');
    if (opts && opts.fromButton) setMsg(msg, res.filesKept ? 'ok' : 'warn');
    await refreshDraftList();
    return res;
  }

  function scheduleFinDraftSave() {
    if (state.restoring || state.draftPromptOpen || addCatFormMounted()) return;
    clearTimeout(state.draftTimer);
    state.draftTimer = setTimeout(() => { void saveFinDraft({ includeFiles: true }); }, 1000);
  }

  function fmtDraftWhen(ts) {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function matchDraftSearch(payload, qRaw) {
    const q = String(qRaw || '').trim().toLowerCase();
    if (!q) return true;
    const tokens = q.split(/\s+/).filter(Boolean);
    const hay = [draftTitle(payload), fmtDraftWhen(payload.savedAt)].join(' ').toLowerCase();
    return tokens.every((t) => hay.includes(t));
  }

  function renderDraftListHtml(drafts) {
    const q = String(state.search || '').trim();
    const rows = (drafts || []).filter((d) => matchDraftSearch(d, q));
    const toolbar = '<div class="fin-draft-toolbar">' +
      '<button type="button" class="btn btn-sm tone-teal" data-fin-draft-new="1">新開一筆</button>' +
      '</div>';
    const hint = '<p class="fin-detail-hint">暫存在這台裝置的瀏覽器（本機），換裝置、清網站資料或換瀏覽器會看不到。點「繼續填」可接著編輯；送出成功後會自動移掉該筆暫存。</p>';
    if (!rows.length) {
      return toolbar + hint + '<p class="fin-detail-empty">' + (q ? '沒有符合搜尋的暫存。' : '目前沒有暫存案件。按下方「暫存」可同時存好幾件。') + '</p>';
    }
    return toolbar + hint + '<div class="fin-draft-list">' + rows.map((d) => {
      const id = esc(d.id || '');
      const when = fmtDraftWhen(d.savedAt);
      const extra = d.filesKept ? '' : ' · 附件需重新上傳';
      const cur = state.currentDraftId && state.currentDraftId === d.id ? ' is-current' : '';
      return '<div class="fin-draft-row' + cur + '">' +
        '<div class="fin-draft-row-main">' +
          '<strong>' + esc(draftTitle(d)) + '</strong>' +
          '<small>' + (when ? ('暫存時間：' + esc(when)) : '時間不明') + extra + (cur ? ' · 正在編輯' : '') + '</small>' +
        '</div>' +
        '<div class="fin-draft-row-actions">' +
          '<button type="button" class="btn btn-sm tone-teal" data-fin-draft-open="' + id + '">繼續填</button>' +
          '<button type="button" class="btn btn-sm tone-slate-soft" data-fin-draft-del="' + id + '">刪除</button>' +
        '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  function ensureDraftModal() {
    /* 多份暫存改由儀表板清單開啟，不再用單筆繼續／重填視窗 */
    const el = $('fin-draft-modal');
    if (el) el.hidden = true;
    return el;
  }

  function closeDraftModal() {
    const el = $('fin-draft-modal');
    if (el) el.hidden = true;
    state.draftPromptOpen = false;
  }

  async function applyFinDraft(payload, opts) {
    if (!payload) return;
    state.restoring = true;
    try {
      const st = payload.state || {};
      state.inlineAck = Object.assign({ lease: false, deposit: false, managementFee: false, mgmtInAr: false }, st.inlineAck || {});
      state.arChoice = st.arChoice || '';
      state.receivable = Array.isArray(st.receivable) ? st.receivable.slice() : [];
      state.roommateCount = st.roommateCount || 1;
      /* 舊草稿沒有 emergencyCount → 預設兩組 */
      state.emergencyCount = Number.isFinite(Number(st.emergencyCount)) && st.emergencyCount !== null && st.emergencyCount !== ''
        ? Math.max(0, Math.min(MAX_EMERGENCY, Number(st.emergencyCount)))
        : EMERGENCY_DEFAULT_ROWS;
      state.companySnapshot = st.companySnapshot || null;
      state.companyCompare = st.companyCompare || null;
      state.suppOrigin = st.suppOrigin || null;
      state.suppCandidates = st.suppCandidates || [];
      state.addrOptions = st.addrOptions || [];
      state.selectedAddrIdx = st.selectedAddrIdx;
      if (payload.filesKept) restoreDraftFiles(payload.files);
      else Object.keys(state.files).forEach((k) => { state.files[k] = []; });

      applyDraftFields(payload.fields);
      syncPanels();
      if (state.roommateCount > 1) renderRoommateRows();
      renderEmergencyRows([]);
      applyDraftFields(payload.fields);
      restoreEscrowStaffField({
        escrowStaff: (payload.fields && payload.fields.ids && payload.fields.ids['fin-escrow-staff']) ||
          payload.escrowStaff || payload.escrow_staff ||
          (st.companySnapshot && st.companySnapshot.escrowStaff) || ''
      });
      // 帶入合約（包租／轉租）：先還原所選，再依它過濾租期選項，兩者才會一致
      const kindRadio = (payload.fields && payload.fields.radios && payload.fields.radios['fin-lease-contract-kind']) || '';
      state.leaseKind = st.leaseKind || LEASE_KIND_BY_LABEL[kindRadio] || '';
      state.leaseKindManual = !!st.leaseKindManual;
      state.leaseKindManualKind = st.leaseKindManualKind || '';
      // 處長 12/14「地址要完整比對」：舊暫存可能含鄰址合約 → 只留與地址欄完整相同的；欄位內容（使用者改過的金額）不動
      const draftAddr = val('fin-address') || (st.companySnapshot && st.companySnapshot.address) || '';
      if (state.companySnapshot) {
        const fs = filterSnapshotToAddress(state.companySnapshot, draftAddr);
        state.companySnapshot = (fs.landlords.length || fs.tenants.length) ? fs : null;
      }
      if (state.companyCompare) {
        const cc = state.companyCompare;
        const mt = cc.companyCase && cc.companyCase.matchedTenant;
        const ml = cc.companyCase && cc.companyCase.matchedLandlord;
        const ccAddrOk = (!cc.address || finSameAddress(cc.address, draftAddr)) && rowAtAddress(mt, draftAddr) && rowAtAddress(ml, draftAddr);
        if (!ccAddrOk) state.companyCompare = null;
      }
      const restoredOpts = (Array.isArray(st.leaseOptions) ? st.leaseOptions : []).filter((o) => leaseOptionAtAddress(o, draftAddr));
      let restoredPick = st.leasePick || '';
      if (restoredPick && !restoredOpts.some((o) => o.id === restoredPick)) restoredPick = '';
      if (restoredOpts.length) {
        if (leaseKindMode(restoredOpts) && !state.leaseKind) state.leaseKind = defaultLeaseKind(restoredOpts);
        renderLeasePick(restoredOpts, restoredPick);
        const sel = $('fin-lease-pick');
        if (sel && !restoredPick) sel.value = '';
      } else if (st.leaseOptions && st.leaseOptions.length) {
        // 原本的租期全是鄰址：清空下拉，請重新查
        clearLeasePick();
      } else {
        syncLeaseKindUi();
      }
      applyReceivableUi();
      renderInlineCheck();
      renderFiles();
      if (genNoCompareActive()) clearGenCompareResidue();
      else if (state.companyCompare) setCmpStatus('已還原上次比對結果，欄位仍可再改', false);
      try {
        if (window.FinWizard) {
          if (typeof window.FinWizard.init === 'function') window.FinWizard.init();
          if (typeof window.FinWizard.render === 'function') window.FinWizard.render();
          const idx = Number((payload.wizard && payload.wizard.idx) || 0);
          if (opts && opts.silent) {
            /* 就地新增結束還原：回到原本步驟但不捲動頁面 */
            const wz = window.FinWizard._state;
            if (wz && idx > 0) {
              wz.idx = idx;
              if (typeof window.FinWizard.render === 'function') window.FinWizard.render();
            }
          } else if (typeof window.FinWizard.go === 'function') window.FinWizard.go(idx);
        }
      } catch (_) {}
    } finally {
      state.restoring = false;
    }
  }

  function scrollToFinForm() {
    const form = $('fin-form') || document.querySelector('#page-finance .fin-issue-stack');
    try { form?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {}
  }

  async function openFinDraft(id) {
    if (!id) return;
    if (state.addCatContext) finishAddCategory();
    stopDraftTimer();
    if (state.currentDraftId && state.currentDraftId !== id && draftHasContent(buildDraftPayload(true, state.currentDraftId))) {
      try { await saveFinDraft({ includeFiles: true, id: state.currentDraftId }); } catch (_) {}
    }
    const payload = await readFinDraftById(id);
    if (!payload || !draftHasContent(payload)) {
      setMsg('找不到這筆暫存，可能已被刪除', 'err');
      await refreshDraftList({ forceDetail: true });
      return;
    }
    await applyFinDraft(payload);
    state.finListMode = false;
    state.currentDraftId = payload.id || id;
    const t = fmtDraftWhen(payload.savedAt);
    const extra = payload.filesKept ? '' : '（附件需重新上傳）';
    setDraftStatus((t ? ('已還原暫存 ' + t) : '已還原暫存') + extra, 'ok');
    setMsg((t ? ('已帶回「' + draftTitle(payload) + '」') : '已還原暫存') + extra, payload.filesKept ? 'ok' : 'warn');
    const issue = (payload.fields && payload.fields.radios && payload.fields.radios['fin-issue']) || (payload.wizard && payload.wizard.issue);
    if (issue) openIssueCard(issue);
    scrollToFinForm();
    if (state.detailKey === 'draft') renderDetail();
  }

  async function deleteFinDraftWithConfirm(id) {
    if (!id) return;
    const payload = await readFinDraftById(id);
    const label = payload ? draftTitle(payload) : '這筆暫存';
    if (!window.confirm('確定刪除暫存「' + label + '」？刪除後無法復原。')) return;
    const wasCurrent = state.currentDraftId === id;
    stopDraftTimer();
    await deleteFinDraftById(id);
    if (wasCurrent) resetFinanceForm();
    setDraftStatus(wasCurrent ? '已刪除暫存，可重新填寫' : '已刪除暫存', 'ok');
    await refreshDraftList({ forceDetail: true });
  }

  async function startNewFinDraft() {
    if (state.addCatContext) finishAddCategory();
    stopDraftTimer();
    if (state.currentDraftId && draftHasContent(buildDraftPayload(true, state.currentDraftId))) {
      try { await saveFinDraft({ includeFiles: true, id: state.currentDraftId }); } catch (_) {}
    }
    resetFinanceForm();
    state.finListMode = false;
    setDraftStatus('已開新的一筆，填寫後按「暫存」即可另外存一份', 'ok');
    scrollToFinForm();
    await refreshDraftList({ forceDetail: true });
  }

  async function offerFinDraft() {
    await refreshDraftList();
    const n = (state.drafts || []).length;
    if (n && !state.currentDraftId) {
      setDraftStatus('你有 ' + n + ' 件暫存，可從上方「暫存案件」繼續填或刪除', 'ok');
    }
  }

  document.addEventListener('skyfun-auth-ready', function () {
    clearFinHistCache(); /* T-126：換使用者不沿用前一位的歷程 */
    finHistRows.clear();
    const page = $('page-finance');
    if (!page || page.classList.contains('hidden')) return;
    /* T-256：唯讀使用者不載入 fin_report_mine 等任何既有財會查詢，改顯示獨立唯讀畫面 */
    const afterCs = function () {
      switchCsMineForOpenIssue();
      if (isCsSubmitMode()) {
        if (!state.dashBound && window.FinReport && typeof window.FinReport.onShow === 'function') {
          window.FinReport.onShow();
          return;
        }
        state.mineLoaded = false;
        loadMine().finally(function () { state.mineLoading = false; });
        return;
      }
      if (isCsReadonly()) {
        /* 送件啟用後同一人在區域分頁：保留表單；未啟用或其他唯讀仍清掉前一位資料 */
        if (!isCsSubmitEnabled()) clearFinStateForReadonly();
        try { window.FinCsReadonly?.show?.(); } catch (_) { /* ignore */ }
        return;
      }
      state.mineLoaded = false;
      if (!state.dashBound && window.FinReport && typeof window.FinReport.onShow === 'function') {
        window.FinReport.onShow();
        return;
      }
      const run = function () {
        if (state.mineLoading) {
          setTimeout(run, 80);
          return;
        }
        state.mineLoading = true;
        loadMine().finally(function () { state.mineLoading = false; });
      };
      run();
    };
    try {
      if (window.FinCsSubmit && typeof window.FinCsSubmit.ensureStatus === 'function' &&
          window.skyfunAuth && typeof window.skyfunAuth.isFinanceCsSubmitCandidate === 'function' &&
          window.skyfunAuth.isFinanceCsSubmitCandidate()) {
        window.FinCsSubmit.ensureStatus().then(afterCs, afterCs);
        return;
      }
    } catch (_) { /* ignore */ }
    afterCs();
  });

  const FIN_BACK_KEY = 'fin-back';
  const FIN_OPEN_ISSUE_KEY = 'fin-open-issue';
  const FIN_BACK_LABEL = {
    home: '首頁',
    rentmanager: '租管師專區'
  };

  function syncFinBackBtn() {
    const btn = $('fin-back-btn');
    if (!btn) return;
    let key = '';
    try { key = sessionStorage.getItem(FIN_BACK_KEY) || ''; } catch (_) { key = ''; }
    if (!FIN_BACK_LABEL[key]) key = 'home';
    btn.textContent = '← 返回' + FIN_BACK_LABEL[key];
  }

  function finGoBack() {
    let key = '';
    try { key = sessionStorage.getItem(FIN_BACK_KEY) || ''; } catch (_) { key = ''; }
    if (!FIN_BACK_LABEL[key]) key = 'home';
    try { sessionStorage.removeItem(FIN_BACK_KEY); } catch (_) { /* ignore */ }
    if (typeof showPage === 'function') showPage(key);
  }

  function consumeOpenIssue() {
    let issue = '';
    try {
      issue = sessionStorage.getItem(FIN_OPEN_ISSUE_KEY) || '';
      if (issue) sessionStorage.removeItem(FIN_OPEN_ISSUE_KEY);
    } catch (_) { issue = ''; }
    if (!issue) return;
    if (isFinanceDash()) {
      state.detailIssue = issue;
      state.detailKey = state.detailKey || 'all';
      state.detailView = 'cases';
      renderDash();
      return;
    }
    state.finListMode = false;
    openIssueCard(issue);
  }

  window.finGoBack = finGoBack;

  /** T-256：切換成唯讀使用者時，清掉前一位使用者留在記憶體與畫面上的財會資料（避免換人登入後殘留） */
  function clearFinStateForReadonly() {
    clearFinHistCache();
    finHistRows.clear();
    state.mine = [];
    state.mineFull = null;
    state.errPool = null;
    state.mineLoaded = false;
    state.pendingSubmit = null;
    ['fin-gauges', 'fin-detail-list'].forEach(function (id) { const el = $(id); if (el) el.innerHTML = ''; });
    const det = $('fin-detail');
    if (det) { det.hidden = true; det.classList.add('hidden'); }
  }

  /** T-281：登出／換人時清掉客服送件畫面與表單；同一人切分頁不走這裡 */
  function clearFinStateForCsSubmitSwitch() {
    csMineSeq += 1;
    clearFinStateForReadonly();
    state.mineLoading = false;
    state.mineLoadError = '';
    state.drafts = [];
    state.currentDraftId = '';
    try { resetFinanceForm(); } catch (_) { /* 表單尚未綁定時略過 */ }
  }

  window.FinReport = {
    assertInlineCheck() { return inlineCheckMissing(); },
    assertInlineCheckNext() { return inlineCheckNextMessage(); },
    isInlineCheckVisible() {
      const el = $('fin-inline-check');
      return !!(el && !el.hidden);
    },
    syncInlineCheck() { renderInlineCheck(); },
    syncReceivable() { applyReceivableUi(); },
    /* T-256：唯讀使用者呼叫填單／暫存相關入口一律擋下 */
    saveDraft() { if (csReadonlyBlocked()) return Promise.resolve(null); return saveFinDraft({ fromButton: true, includeFiles: true }); },
    listDrafts() { if (isCsReadonly()) return Promise.resolve([]); return listFinDrafts(); },
    openDraft(id) { if (csReadonlyBlocked()) return Promise.resolve(); return openFinDraft(id); },
    deleteDraft(id) { if (csReadonlyBlocked()) return Promise.resolve(); return deleteFinDraftById(id); },
    startNewDraft() { if (csReadonlyBlocked()) return Promise.resolve(); return startNewFinDraft(); },
    openIssue(issueType) { if (csReadonlyBlocked()) return; openIssueCard(issueType); },
    _addrMergeTest: {
      canAddCategory, addCategoryInlineHtml, startAddCategory, pickAddCategoryType, backToAddCategoryPick,
      clearAddCategoryContext, finishAddCategory, renderCaseList, renderDetail, applyOpenCaseDetailDom,
      scheduleFinDraftSave, doActualSubmit, getState: () => state,
      /* 12/21 一般宅免比對測試用 */
      needsCompanyCompare, canCompanyCompare, buildSkippedCompanyCompare, lookupCompanyByAddress, resetCompanyCompare, confirmCheckModalSubmit,
      /* T-207 送出防呆測試用 */
      t207: { T207, isNetworkError, withNetRetry, stageError, copyFileToMemory, addPickedFiles, addFinPicked, waitFileCopies, uploadSelected, runCompanyCompare, isDuplicateUploadError, openRejectEdit },
      /* 12/20 am4 模式切換／不捲動測試用 */
      bind, bindDash, renderDash, syncFinModeUi, openIssueCard, exitFinListMode
    },
    isCsReadonly() { return isCsReadonly(); },
    isCsSubmitMode() { return isCsSubmitMode(); },
    /**
     * T-256b：唯讀明細（js/fin-cs-readonly.js）共用的「純顯示」工具，與原明細同一套中文標籤／欄位順序／公司系統比對。
     * 只產生字串，不讀寫 state、不呼叫任何 RPC、不含任何操作按鈕。
     */
    csReadonlyView: Object.freeze({
      payloadEntries(p, issueType) { return finPayloadEntries(p, issueType); },
      payloadFieldLabel(key) { return payloadFieldLabel(key); },
      companyCompareHtml(cmp) { return renderCompanyCompareHtml(cmp); }
    }),
    /** T-256：唯讀畫面顯示時呼叫，清掉前一位使用者留在填單／儀表板的資料 */
    resetForCsReadonly() {
      /* T-281：送件啟用後同一人切分頁不清表單；未啟用的唯讀仍清儀表板殘留 */
      if (isCsSubmitEnabled()) return;
      if (isCsReadonly()) clearFinStateForReadonly();
    },
    resetForCsSubmitSwitch() { clearFinStateForCsSubmitSwitch(); },
    invalidateCsMineLoad() { csMineSeq += 1; },
    onShow() {
      const runForm = function () {
        bind();
        bindDash();
        fillOffice();
        syncPanels();
        ensureDraftModal();
        syncFinBackBtn();
        syncFinanceLayout();
        if (!state.mineLoaded && !state.mineLoading) {
          state.mineLoading = true;
          loadMine().finally(() => { state.mineLoading = false; });
        } else {
          renderDash();
        }
        setTimeout(() => {
          consumeOpenIssue();
          void offerFinDraft();
        }, 50);
      };
      const afterStatus = function () {
        switchCsMineForOpenIssue();
        /* T-281：送件啟用且在「新增案件／我的案件」→ 重用既有填單與本人案件清單 */
        if (isCsSubmitMode()) {
          try { window.FinCsReadonly?.sync?.(); } catch (_) { /* ignore */ }
          runForm();
          return;
        }
        /* T-256：唯讀使用者（客服部／陳品蓁）不綁定填單、不載入既有財會資料；改顯示獨立唯讀畫面 */
        if (isCsReadonly()) {
          if (!isCsSubmitEnabled()) clearFinStateForReadonly();
          syncFinBackBtn();
          try { window.FinCsReadonly?.show?.(); } catch (err) { console.error('[fin-cs-readonly]', err); }
          return;
        }
        runForm();
      };
      try {
        if (window.FinCsSubmit && typeof window.FinCsSubmit.ensureStatus === 'function' &&
            window.skyfunAuth && typeof window.skyfunAuth.isFinanceCsSubmitCandidate === 'function' &&
            window.skyfunAuth.isFinanceCsSubmitCandidate()) {
          window.FinCsSubmit.ensureStatus().then(afterStatus, afterStatus);
          return;
        }
      } catch (_) { /* ignore */ }
      afterStatus();
    }
  };
})();
