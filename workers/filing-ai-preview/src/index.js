/**
 * 測試版自動建檔：主用 xAI Grok（影像分類／讀字），失敗或逾時時改走 Cloudflare Workers AI（llama-4-scout）。
 * 不把影像或辨識結果寫進 console／log。不把金鑰寫進程式或 log。需通過工具箱登入（x-skyfun-session）。
 */
const XAI_URL = "https://api.x.ai/v1/responses";
const XAI_MODEL = "grok-4.3";
const XAI_TIMEOUT_MS = 25000;
const MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const MODEL_FALLBACK = "@cf/meta/llama-3.2-11b-vision-instruct";
const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

const DOC_TYPES = [
  "landlord_id_front", "landlord_id_back", "landlord_passbook",
  "tenant_id_front", "tenant_id_back", "tenant_passbook",
  "id_front", "id_back", "id",
  "deed", "house_tax",
  "photo_door_front", "photo_entrance", "photo_stairs",
  "photo_extinguisher", "photo_smoke_near", "photo_smoke_far",
  "photo_heater", "photo_bath", "photo_indoor",
  "tenant_household", "tenant_subsidy",
  "unknown"
];

/** 星鴻安檢表 9 欄 → 本工具的類型（8 漏水處、9 其他 沒有就空著，不自動分類） */
const SYS_COL = {
  photo_door_front: 1, photo_bath: 2, photo_entrance: 3, photo_stairs: 3,
  photo_extinguisher: 4, photo_smoke_near: 5, photo_smoke_far: 5, photo_heater: 6, photo_indoor: 7,
};
const PHOTO_TYPES = new Set(Object.keys(SYS_COL));

function allowOrigin(origin) {
  if (!origin) return "";
  try {
    const u = new URL(origin);
    const h = u.hostname;
    if (h === "skyfun-toolbox-preview.pages.dev" || h.endsWith(".skyfun-toolbox-preview.pages.dev")) return origin;
    if (h === "localhost" || h === "127.0.0.1") return origin;
  } catch { /* ignore */ }
  return "";
}

function corsHeaders(origin) {
  const allow = allowOrigin(origin);
  const h = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-skyfun-session",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
  };
  if (allow) h["Access-Control-Allow-Origin"] = allow;
  return h;
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
  });
}

async function verifySession(req, env) {
  const token = req.headers.get("x-skyfun-session") || "";
  if (!token) return null;
  const api = (env.FILING_API || "").replace(/\/$/, "");
  if (!api) return null;
  const r = await fetch(api + "/me", {
    method: "GET",
    headers: { "X-Skyfun-Session": token, "Content-Type": "application/json" },
  });
  if (!r.ok) return null;
  const j = await r.json().catch(() => ({}));
  return j && j.ok && j.me ? j.me : null;
}

function extractJson(text) {
  const s = String(text || "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fence ? fence[1] : s;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let chunk = raw.slice(start, end + 1);
  const attempts = [
    chunk,
    chunk.replace(/(?:,\s*"")+[\s]*}/g, "}"),
    chunk.replace(/,(\s*)/g, ",").replace(/,(\s*[}\]])/g, "$1"),
    chunk.replace(/(?:,\s*"")+[\s]*}/g, "}").replace(/,(\s*[}\]])/g, "$1"),
  ];
  for (const a of attempts) {
    try { return JSON.parse(a); } catch { /* next */ }
  }
  return null;
}

function asText(r) {
  if (r == null) return "";
  if (typeof r === "string") return r;
  if (typeof r.response === "string") return r.response;
  if (Array.isArray(r.response)) {
    return r.response.map((x) => (
      typeof x === "string" ? x
        : (x && (x.text || x.content || x.output_text || (typeof x.response === "string" ? x.response : ""))) || ""
    )).join("\n");
  }
  if (r.response && typeof r.response === "object") {
    const t = asText({ ...r.response, response: undefined });
    if (t && t !== "[object Object]") return t;
    if (typeof r.response.content === "string") return r.response.content;
    if (Array.isArray(r.response.content)) {
      return r.response.content.map((c) => typeof c === "string" ? c : (c && c.text) || "").join("\n");
    }
    if (typeof r.response.text === "string") return r.response.text;
  }
  if (typeof r.result === "string") return r.result;
  if (typeof r.description === "string") return r.description;
  if (typeof r.text === "string") return r.text;
  if (typeof r.output_text === "string") return r.output_text;
  if (r.choices && r.choices[0]) {
    const c = r.choices[0];
    const m = (c.message && c.message.content) || c.text || c.content;
    if (typeof m === "string") return m;
    if (Array.isArray(m)) return m.map((x) => typeof x === "string" ? x : (x && x.text) || "").join("\n");
  }
  try { return JSON.stringify(r); } catch { return ""; }
}

const FEATURE_KEYS = [
  "house_number", "toilet_basin_shower", "extinguisher_parts", "ceiling_round_alarm", "heater_body_or_exhaust",
  "stairs_or_handrail", "iron_gate_exterior", "corridor_inside", "indoor_furniture_or_room", "closeup",
  "id_front_marks", "id_back_marks",
];

function cleanResult(obj) {
  const out = {
    doc_type: "unknown",
    confidence: 0,
    fields: {},
  };
  if (!obj || typeof obj !== "object") return out;
  const t = String(obj.doc_type || obj.slot || "").trim();
  out.doc_type = DOC_TYPES.includes(t) ? t : "unknown";
  let c = Number(obj.confidence);
  // 模型常回 confidence:0 但類型與欄位其實有填
  if (!Number.isFinite(c) || (c === 0 && out.doc_type !== "unknown")) {
    c = out.doc_type === "unknown" ? 0 : 0.5;
  }
  out.confidence = Math.max(0, Math.min(1, c));
  const f = obj.fields && typeof obj.fields === "object" ? obj.fields : {};
  const take = (k, max) => {
    const v = f[k];
    if (v == null) return;
    const s = String(v).trim().slice(0, max);
    if (s) out.fields[k] = s;
  };
  take("name", 80);
  take("id_no", 10);
  take("address", 200);
  take("address_city", 40);
  take("address_district", 40);
  take("address_detail", 160);
  take("deed_date", 10);
  take("heater_type", 10);
  take("heater_location", 10);
  if (out.fields.id_no) out.fields.id_no = out.fields.id_no.toUpperCase().replace(/\s/g, "");
  if (out.fields.heater_type && !["瓦斯", "電熱"].includes(out.fields.heater_type)) delete out.fields.heater_type;
  if (out.fields.heater_location && !["室內", "室外"].includes(out.fields.heater_location)) delete out.fields.heater_location;
  if (out.fields.deed_date && !/^\d{4}-\d{2}-\d{2}$/.test(out.fields.deed_date)) delete out.fields.deed_date;
  // 明顯特徵與場景（供後處理規則使用）
  const ft = obj.features && typeof obj.features === "object" ? obj.features : {};
  out.features = {};
  for (const k of FEATURE_KEYS) out.features[k] = ft[k] === true || ft[k] === "true";
  const scene = String(obj.scene || "").trim();
  out.scene = ["ceiling", "floor", "balcony", "wall", "room", "outdoor", "other"].includes(scene) ? scene : "";
  out.evidence = String(obj.evidence || "").trim().slice(0, 120);
  if (out.confidence < 0.45) out.doc_type = "unknown";
  return out;
}

/**
 * 後處理：先用明顯特徵判斷（星鴻安檢表 9 欄），特徵與模型類型衝突時以特徵為準。
 * 1 門牌及大門 2 衛浴 3 出入口及樓梯間 4 滅火器 5 偵煙器 6 熱水器 7 室內設備（8 漏水處、9 其他：不自動分類）
 * 證件／文件類型以內容為準，不受這裡的照片特徵影響。
 */
function refineResult(r) {
  const ft = r.features || {};
  const docLike = r.doc_type !== "unknown" && !PHOTO_TYPES.has(r.doc_type);
  const raw = r.doc_type;
  let t = "";
  let by = "";
  if (!docLike) {
    // 依優先順序列出所有成立的特徵；同時成立多項時，若模型自己選的類型也在其中就採用它，否則取優先順序最前者
    const cands = [];
    if (ft.house_number) cands.push("photo_door_front");
    if (ft.toilet_basin_shower) cands.push("photo_bath");
    if (ft.extinguisher_parts) cands.push("photo_extinguisher");
    if (ft.ceiling_round_alarm) cands.push(ft.closeup ? "photo_smoke_near" : "photo_smoke_far");
    if (ft.heater_body_or_exhaust) cands.push("photo_heater");
    if (ft.stairs_or_handrail) cands.push("photo_stairs");
    if (ft.iron_gate_exterior) cands.push("photo_door_front");
    // 通道不能有家具；有家具就是室內設備
    if (ft.corridor_inside && !ft.indoor_furniture_or_room) cands.push("photo_entrance");
    if (ft.indoor_furniture_or_room) cands.push("photo_indoor");
    const same = (a, b) => a === b || (a.startsWith("photo_smoke") && b.startsWith("photo_smoke"));
    if (cands.length) {
      const hit = cands.find((c) => same(c, raw));
      // 門牌看得到就一定是門牌及大門；其餘衝突時以模型自己選的類型為準
      t = ft.house_number ? cands[0] : (hit || cands[0]);
    }
    if (t) by = "features";
    else if (PHOTO_TYPES.has(raw)) {
      // 沒有任何明顯特徵：熱水器必須看得到本體或排氣管，否則改室內設備；其餘信心夠才用
      if (raw === "photo_heater") { t = "photo_indoor"; by = "demoted"; }
      else if (r.confidence >= 0.6) { t = raw; by = "model"; }
      else if (raw === "photo_indoor") { t = raw; by = "model"; }
    }
    r.doc_type = t || "unknown";
    if (t && r.confidence < 0.5) r.confidence = 0.5;
    if (!t) r.confidence = Math.min(r.confidence, 0.44);
  }
  r.by = by || (docLike ? "content" : "");
  r.raw_type = raw;
  // 熱水器的瓦斯／電、室內／室外只在熱水器照片上輸出；看不出來標請人工確認
  if (r.doc_type === "photo_heater") {
    const miss = [];
    if (!r.fields.heater_type) miss.push("heater_type");
    if (!r.fields.heater_location) miss.push("heater_location");
    if (miss.length) r.manual_check = miss;
  } else {
    delete r.fields.heater_type;
    delete r.fields.heater_location;
  }
  if (SYS_COL[r.doc_type]) r.sys_col = SYS_COL[r.doc_type];
  return refineIdSide(r);
}

/**
 * 身分證正反面依畫面特徵覆寫（特徵優先於模型類型）。
 * 正面：國旗、「中華民國國民身分證」、大頭照、姓名、出生年月日。
 * 背面：配偶、父母、役別、出生地、住址、條碼。
 * 角色（房東／房客）不由影像決定，一律正規成 id_front / id_back / id，由前端依資料夾判斷。
 */
function refineIdSide(r) {
  const ft = r.features || {};
  const raw = String(r.raw_type || r.doc_type || "");
  const isNamedId = /(?:^|_)id_front$|(?:^|_)id_back$|^id$/.test(raw);
  const hasMarks = !!(ft.id_front_marks || ft.id_back_marks);
  if (!isNamedId && !hasMarks) return r;
  if (ft.id_front_marks && ft.id_back_marks) {
    r.doc_type = "id";
    r.id_sides = "both";
    if (r.confidence < 0.5) r.confidence = 0.5;
    r.by = "features";
    return r;
  }
  if (ft.id_back_marks) {
    r.doc_type = "id_back";
    if (r.confidence < 0.5) r.confidence = 0.5;
    r.by = "features";
    return r;
  }
  if (ft.id_front_marks) {
    r.doc_type = "id_front";
    if (r.confidence < 0.5) r.confidence = 0.5;
    r.by = "features";
    return r;
  }
  if (/(?:^|_)id_back$/.test(raw)) r.doc_type = "id_back";
  else if (/(?:^|_)id_front$/.test(raw)) r.doc_type = "id_front";
  else r.doc_type = "id";
  r.manual_check = [...(Array.isArray(r.manual_check) ? r.manual_check : []), "id_side"];
  return r;
}

function promptFor() {
  return [
    "你是台灣房屋租賃文件與現況照片的影像分類與讀字助手。只輸出一段 JSON，不要 markdown，不要解釋。",
    "先看影像「內容」判斷，不要被檔名或資料夾影響。證件／文件以內容為準。",
    "JSON 格式：",
    '{"doc_type":"...","confidence":0.0,"scene":"","evidence":"","features":{"house_number":false,"toilet_basin_shower":false,"extinguisher_parts":false,"ceiling_round_alarm":false,"heater_body_or_exhaust":false,"stairs_or_handrail":false,"iron_gate_exterior":false,"corridor_inside":false,"indoor_furniture_or_room":false,"closeup":false,"id_front_marks":false,"id_back_marks":false},"fields":{"name":"","id_no":"","address":"","address_city":"","address_district":"","address_detail":"","deed_date":"","heater_type":"","heater_location":""}}',
    "features 每項只填 true／false，只有「真的在畫面中清楚看到」才填 true：",
    "- house_number：看得到門牌（路名、巷弄號、樓層的牌子）。",
    "- toilet_basin_shower：看得到馬桶、洗面盆（洗手台）或蓮蓬頭／淋浴／浴缸。",
    "- extinguisher_parts：真的看得到滅火器（紅色鋼瓶、壓力錶、銀色封籤／認證標章、滅火器字樣標籤、噴嘴握把）。遠處地上的整支滅火器也算。只是紅色物品、紅色扶手或紅色雜物不算。",
    "- ceiling_round_alarm：看得到天花板或牆上的白色圓形偵煙器／住宅用火災警報器（或警報器字樣）。",
    "- heater_body_or_exhaust：看得到熱水器本體（壁掛白色機體、瓦斯／電熱熱水器）或它的排氣管（從牆面、窗外或陽台伸出的不鏽鋼／鋁製煙管、排氣管，常在陽台鐵窗旁）。廚房、冰箱、洗衣機、白色櫃子、冷氣、電表都不是熱水器，不要填 true。",
    "- stairs_or_handrail：看得到階梯或樓梯扶手。",
    "- iron_gate_exterior：從外面拍到大門（鐵門／鐵捲門／門扇）的正面外觀。鐵窗、陽台欄杆、鐵柵欄不是大門，不要填 true。",
    "- corridor_inside：門內走道、入口通道、公共走廊（沒有家具的通道）。",
    "- indoor_furniture_or_room：室內房間或家具／家電：客廳、房間、床、衣櫥、椅子、冰箱、餐桌、廚房、洗衣區。",
    "- closeup：主體為近距離特寫（本體佔畫面大部分）。",
    "- id_front_marks：國民身分證正面特徵：國旗、「中華民國國民身分證」字樣、大頭照、姓名、出生年月日。有看到這些才填 true。",
    "- id_back_marks：國民身分證反面特徵：配偶、父母、役別、出生地、住址、條碼。有看到這些才填 true。不要把反面當成正面。",
    "scene 只填其中之一：ceiling（拍天花板）、floor（拍地板或牆腳）、balcony（陽台或窗外／鐵窗）、wall（牆面）、room（室內房間）、outdoor（戶外）、other。",
    "doc_type 只能是以下之一：",
    DOC_TYPES.filter((x) => x !== "unknown").join(", "),
    "說明：國民身分證一律用 id_front（正面）或 id_back（反面）；正反面都在同一張時 doc_type 用 id，並把 id_front_marks 與 id_back_marks 都填 true。",
    "不要從證件判斷是房東還是房客，不要輸出 landlord_id_* 或 tenant_id_*（角色由資料夾名稱決定）。看不出正反面就 doc_type 用 unknown，不要猜。",
    "landlord_passbook / tenant_passbook 為存摺封面。deed 為建物謄本（有「建物標示部」「建號」字樣的文件），house_tax 為房屋稅單。",
    "photo_door_front 門牌及大門（門牌特寫、大門外觀），photo_entrance 門內走道／入口通道，photo_stairs 樓梯間（階梯、扶手），",
    "photo_extinguisher 滅火器（遠照、鋼瓶近照、銀標、認證字號），photo_smoke_near 偵煙器本體近照，photo_smoke_far 偵煙器安裝位置遠照（天花板），",
    "photo_heater 熱水器（只有看得到本體或排氣管才可用），photo_bath 衛浴（馬桶、洗面盆、淋浴），",
    "photo_indoor 室內設備（其他室內照片：客廳、房間、床、衣櫥、椅子、冰箱、餐桌、廚房、洗衣區，一律用這個，不要硬塞進安檢類型），",
    "tenant_household 戶籍謄本或戶口名簿，tenant_subsidy 租金補貼畫面。看不出來用 unknown。",
    "fields：姓名、身分證字號（字母+9碼）、地址（可拆縣市／區／詳細）、謄本日期用 YYYY-MM-DD（民國年請換成西元）。",
    "heater_type（瓦斯 或 電熱）與 heater_location（室內 或 室外）只在 doc_type 是 photo_heater 時才填；看不出來就留空，不要猜。其他照片這兩項一律留空。",
    "看不清楚的欄位請省略或留空。若圖上有「測試範例」或 SAMPLE 字樣，仍請照常分類與讀字。",
    "信心不足時 doc_type 設 unknown、confidence 低於 0.45；室內家具或房間照片請用 photo_indoor，不要用 unknown。",
  ].join("\n");
}

async function runModel(ai, model, b64, mime, slots) {
  const prompt = promptFor(slots);
  const dataUrl = `data:${mime || "image/jpeg"};base64,${b64}`;
  // Scout / OpenAI-style content parts
  try {
    const r = await ai.run(model, {
      messages: [
        { role: "system", content: "只輸出 JSON。不要重複圖片內容以外的猜測個資。" },
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
      max_tokens: 700,
      temperature: 0,
    });
    const text = asText(r);
    if (text && text !== "[object Object]") return { model, text, usage: pickUsage(r) };
  } catch { /* try next shape */ }
  // llama 3.2 vision classic shape
  const r2 = await ai.run(model, {
    prompt,
    image: b64,
    max_tokens: 700,
    temperature: 0,
  });
  const text2 = asText(r2);
  return { model, text: text2 || "", usage: pickUsage(r2) };
}

function pickUsage(r) {
  if (!r || typeof r !== "object") return null;
  const u = r.usage || (r.meta && r.meta.usage) || null;
  if (!u || typeof u !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(u)) {
    if (typeof v === "number") out[k] = v;
    else if (v && typeof v === "object") {
      for (const [k2, v2] of Object.entries(v)) {
        if (typeof v2 === "number") out[k + "." + k2] = v2;
      }
    }
  }
  return Object.keys(out).length ? out : null;
}

function xaiText(data) {
  if (!data || typeof data !== "object") return "";
  if (typeof data.output_text === "string" && data.output_text) return data.output_text;
  const parts = [];
  const out = data.output;
  if (Array.isArray(out)) {
    for (const item of out) {
      if (!item || typeof item !== "object") continue;
      const content = item.content;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c && typeof c === "object" && typeof c.text === "string") parts.push(c.text);
        }
      } else if (typeof item.text === "string") {
        parts.push(item.text);
      }
    }
  }
  return parts.join("\n");
}

function xaiMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (m === "image/png") return "image/png";
  return "image/jpeg";
}

async function runXai(apiKey, b64, mime, slots) {
  const safeMime = xaiMime(mime);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), XAI_TIMEOUT_MS);
  try {
    const res = await fetch(XAI_URL, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: XAI_MODEL,
        store: false,
        reasoning: { effort: "none" },
        max_output_tokens: 700,
        temperature: 0,
        input: [
          { role: "system", content: "只輸出 JSON。不要重複圖片內容以外的猜測個資。" },
          {
            role: "user",
            content: [
              { type: "input_image", image_url: "data:" + safeMime + ";base64," + b64, detail: "high" },
              { type: "input_text", text: promptFor(slots) },
            ],
          },
        ],
      }),
    });
    if (!res.ok) throw new Error("xai http");
    const data = await res.json();
    const text = xaiText(data);
    if (!text) throw new Error("xai empty");
    return { model: data.model || XAI_MODEL, text, usage: pickUsage(data) };
  } finally {
    clearTimeout(timer);
  }
}

async function classifyBytes(ai, bytes, mime, slots, forceModel, env) {
  // Convert to base64 in chunks to avoid huge args
  let bin = "";
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const step = 0x8000;
  for (let i = 0; i < u8.length; i += step) {
    bin += String.fromCharCode(...u8.subarray(i, i + step));
  }
  const b64 = btoa(bin);

  const force = String(forceModel || "");
  const wantCf = force.startsWith("@cf/");
  const key = env && env.XAI_API_KEY;
  if (!wantCf && key) {
    try {
      const r = await runXai(key, b64, mime, slots);
      const parsed = extractJson(r.text);
      if (parsed && typeof parsed === "object") {
        const result = refineResult(cleanResult(parsed));
        result.model = r.model;
        result.provider = "xai";
        if (r.usage) result.usage = r.usage;
        return result;
      }
    } catch {
      // xAI 失敗、逾時或回應無效時改走 Workers AI
    }
  }

  let used = MODEL;
  let text = "";
  let usage = null;
  try {
    const r = await runModel(ai, wantCf && force ? force : MODEL, b64, mime, slots);
    used = r.model;
    text = r.text;
    usage = r.usage;
  } catch {
    const r = await runModel(ai, MODEL_FALLBACK, b64, mime, slots);
    used = r.model;
    text = r.text;
    usage = r.usage;
  }
  const parsed = extractJson(text);
  const result = refineResult(cleanResult(parsed));
  result.model = used;
  result.provider = "workers-ai";
  if (usage) result.usage = usage;
  if (force) result.raw_text = String(text || "").slice(0, 2000);
  return result;
}

export { classifyBytes, refineResult, cleanResult, MODEL, MODEL_FALLBACK, XAI_MODEL };

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
    const url = new URL(req.url);
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      // 不回傳任何金鑰或模型輸出
      return json({ ok: true, name: "filing-ai-preview" }, 200, origin);
    }
    if (req.method !== "POST" || url.pathname !== "/classify") {
      return json({ ok: false, error: "not found" }, 404, origin);
    }
    const me = await verifySession(req, env);
    if (!me) return json({ ok: false, error: "請先登入工具箱" }, 401, origin);

    const ctype = req.headers.get("content-type") || "";
    if (!ctype.includes("multipart/form-data")) {
      return json({ ok: false, error: "請用 multipart 上傳照片" }, 400, origin);
    }
    const form = await req.formData();
    const file = form.get("image") || form.get("file");
    if (!file || typeof file.arrayBuffer !== "function") {
      return json({ ok: false, error: "找不到照片" }, 400, origin);
    }
    const mime = String(file.type || "image/jpeg").toLowerCase();
    if (!ALLOWED_MIME.has(mime) && mime !== "image/jpg") {
      return json({ ok: false, error: "只接受照片" }, 400, origin);
    }
    if (file.size > MAX_BYTES) return json({ ok: false, error: "單檔不可超過 4MB" }, 400, origin);
    let slots = [];
    const rawSlots = form.get("slots");
    if (typeof rawSlots === "string" && rawSlots) {
      try {
        const arr = JSON.parse(rawSlots);
        if (Array.isArray(arr)) slots = arr.map(String).filter((s) => DOC_TYPES.includes(s));
      } catch { /* ignore bad slots */ }
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      const result = await classifyBytes(env.AI, bytes, mime === "image/jpg" ? "image/jpeg" : mime, slots, undefined, env);
      return json({ ok: true, ...result }, 200, origin);
    } catch (err) {
      // 不記錄影像或辨識內容
      return json({ ok: false, error: "辨識暫時無法完成，請改用逐欄上傳" }, 502, origin);
    }
  },
};
