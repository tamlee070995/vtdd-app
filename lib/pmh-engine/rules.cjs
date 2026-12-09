/* Generated from PMH v453.62; source SHA-256 56ef5e7e34f9e181ff573c377b07cc6c01c70c3f63489cbccd79c843bfe33033.
 * Regenerate with scripts/build-pmh-engine.cjs; do not edit by hand. */
module.exports = function createPmhRuleEngine(services) {
const {PropertiesService,SpreadsheetApp,Session,Utilities,UrlFetchApp,LockService,CacheService,console}=services;
const TCDM_PMH_CACHE_KEY = "TCDM_PMH_INVENTORY_V1_20260713";

const TCDM_PMH_CACHE_TTL = 60; // Cache dữ liệu thô kho PMH ở server, không lưu local trên trình duyệt


const TCDM_PMH_FAST_INDEX_KEY = "TCDM_PMH_FAST_INDEX_V2_20260714";

const TCDM_PMH_FAST_INDEX_TTL = 300; // Chỉ mục PMH server-side để popup và cấp mã phản hồi nhanh


const TCDM_EVENT_LOOKUP_CACHE_KEY = "TCDM_EVENT_LOOKUP_V1_20260714";

const TCDM_EVENT_LOOKUP_CACHE_TTL = 180;

const TCDM_GEMINI_503_SHORT_RETRY_DELAYS_MS = [3000, 8000];

const TCDM_GEMINI_503_FALLBACK_MODEL = "gemini-2.5-flash-lite";

const TCDM_GEMINI_503_CIRCUIT_PROP = "TCDM_GEMINI_503_CIRCUIT_V1";

const TCDM_GEMINI_503_CIRCUIT_FAILURE_THRESHOLD = 5;

const TCDM_GEMINI_503_CIRCUIT_OPEN_MS = 3 * 60 * 1000;

const TCDM_CACHE_CHUNK_SIZE = 85000;

const TCDM_CACHE_MAX_CHUNKS = 12;

const PMH_FLOW_SUFFIX = {
    ChienGia: "CGIA",
    NgoaiDS: "MNDS"
};

const PMH_EVENT_SUFFIX = "-event";

function normalizeText_(v) {
    return (v === null || v === undefined ? "" : v.toString())
        .trim()
        .replace(/\s+/g, " ");
}

function normalizeFlowCode_(loaiYeuCau) {
    const raw = normalizeText_(loaiYeuCau).toLowerCase();
    // V5: nhận cả mã nội bộ và nhãn hiển thị để không bao giờ route nhầm Prompt AI.
    if (raw === "chiengia" || raw === "chien gia" || raw === "chiến giá" || raw === "cgia")
        return "ChienGia";
    return "NgoaiDS";
}

function isEventValue_(value) {
    return normalizeText_(value).toLowerCase() === "event";
}

function getPmhFlowSuffix_(loaiYeuCau, isEventShop) {
    const flow = normalizeFlowCode_(loaiYeuCau);
    const suffix = PMH_FLOW_SUFFIX[flow] || "MNDS";
    return isEventShop ? suffix + PMH_EVENT_SUFFIX : suffix;
}

function getPmhSuffixFromMenhGia_(menhGia) {
    const mg = normalizeText_(menhGia);
    const parts = mg.split(" ");
    if (parts.length < 2)
        return "";
    const last = parts[parts.length - 1].toUpperCase();
    if (last === "CGIA")
        return "CGIA";
    if (last === "MNDS")
        return "MNDS";
    if (last === "CGIA-EVENT")
        return "CGIA-event";
    if (last === "MNDS-EVENT")
        return "MNDS-event";
    return "";
}

function getEventLookupMapsCached_(forceRefresh) {
    if (forceRefresh)
        removeChunkedCache_(TCDM_EVENT_LOOKUP_CACHE_KEY);
    const cached = !forceRefresh ? getChunkedCache_(TCDM_EVENT_LOOKUP_CACHE_KEY) : null;
    if (cached && cached.eventStores && cached.employeeStores)
        return cached;
    const ss = getSs_();
    const eventStores = {};
    const employeeStores = {};
    getSheetValues_(ss, "Data_RSM", 2, 1, 3).forEach(function (row) {
        const storeCode = normalizeText_(row[0]);
        if (storeCode && isEventValue_(row[2]))
            eventStores[storeCode] = true;
    });
    getSheetValues_(ss, "Data_NV", 2, 1, 3).forEach(function (row) {
        const employeeCode = normalizeText_(row[0]);
        const storeCode = normalizeText_(row[2]);
        if (employeeCode && storeCode)
            employeeStores[employeeCode] = storeCode;
    });
    const result = {
        eventStores: eventStores,
        employeeStores: employeeStores,
        cachedAt: Date.now()
    };
    putChunkedCache_(TCDM_EVENT_LOOKUP_CACHE_KEY, result, TCDM_EVENT_LOOKUP_CACHE_TTL);
    return result;
}

function isEventRequestFromMaps_(maST, maNV, maps) {
    maps = maps || getEventLookupMapsCached_();
    const storeCode = normalizeText_(maST);
    const employeeCode = normalizeText_(maNV);
    if (storeCode && maps.eventStores[storeCode])
        return true;
    const employeeStore = employeeCode ? normalizeText_(maps.employeeStores[employeeCode]) : "";
    return !!(employeeStore && maps.eventStores[employeeStore]);
}

function getSs_() {
    return SpreadsheetApp.getActiveSpreadsheet();
}

function getSheetValues_(ss, sheetName, startRow, startCol, numCols) {
    const sheet = ss.getSheetByName(sheetName);
    if (!sheet)
        return [];
    const lastRow = sheet.getLastRow();
    if (lastRow < startRow)
        return [];
    return sheet.getRange(startRow, startCol, lastRow - startRow + 1, numCols).getValues();
}

// Sheet danh sách thu cũ chuẩn và duy nhất hiện tại là "model_cu".
function getTradeInModelSheet_(ss) {
    const spreadsheet = ss || getSs_();
    return spreadsheet.getSheetByName("model_cu");
}

function putChunkedCache_(key, value, ttl) {
    const cache = CacheService.getScriptCache();
    const text = JSON.stringify(value);
    try {
        for (let i = 0; i < TCDM_CACHE_MAX_CHUNKS; i++) {
            cache.remove(key + "_" + i);
        }
        cache.remove(key);
        cache.remove(key + "_COUNT");
    }
    catch (e) { }
    if (text.length <= TCDM_CACHE_CHUNK_SIZE) {
        cache.put(key, text, ttl);
        return;
    }
    const count = Math.ceil(text.length / TCDM_CACHE_CHUNK_SIZE);
    if (count > TCDM_CACHE_MAX_CHUNKS)
        return;
    for (let i = 0; i < count; i++) {
        cache.put(key + "_" + i, text.slice(i * TCDM_CACHE_CHUNK_SIZE, (i + 1) * TCDM_CACHE_CHUNK_SIZE), ttl);
    }
    cache.put(key + "_COUNT", String(count), ttl);
}

function getChunkedCache_(key) {
    const cache = CacheService.getScriptCache();
    const direct = cache.get(key);
    if (direct) {
        try {
            return JSON.parse(direct);
        }
        catch (e) { }
    }
    const countRaw = cache.get(key + "_COUNT");
    const count = countRaw ? Number(countRaw) : 0;
    if (!count || count > TCDM_CACHE_MAX_CHUNKS)
        return null;
    let text = "";
    for (let i = 0; i < count; i++) {
        const part = cache.get(key + "_" + i);
        if (part === null)
            return null;
        text += part;
    }
    try {
        return JSON.parse(text);
    }
    catch (e) {
        return null;
    }
}

function removeChunkedCache_(key) {
    const cache = CacheService.getScriptCache();
    cache.remove(key);
    cache.remove(key + "_COUNT");
    for (let i = 0; i < TCDM_CACHE_MAX_CHUNKS; i++) {
        cache.remove(key + "_" + i);
    }
}

function readPmhValuesFromSheet_() {
    const sheetPMH = getSs_().getSheetByName("PMH");
    if (!sheetPMH)
        return [];
    const lastRow = sheetPMH.getLastRow();
    if (lastRow < 2)
        return [];
    return sheetPMH.getRange(2, 1, lastRow - 1, 3).getValues();
}

function getPmhValuesCached_(forceRefresh) {
    if (forceRefresh)
        removeChunkedCache_(TCDM_PMH_CACHE_KEY);
    const cached = !forceRefresh ? getChunkedCache_(TCDM_PMH_CACHE_KEY) : null;
    if (cached && Array.isArray(cached.values))
        return cached.values;
    const values = readPmhValuesFromSheet_();
    putChunkedCache_(TCDM_PMH_CACHE_KEY, { values: values, cachedAt: Date.now() }, TCDM_PMH_CACHE_TTL);
    return values;
}

function buildPmhFastIndex_(pmhValues) {
    const countsBySuffix = {};
    const firstBySuffix = {};
    const firstByMenhGia = {};
    (pmhValues || []).forEach(function (row, index) {
        const pinCode = normalizeText_(row[0]);
        const status = normalizeText_(row[1]);
        const menhGia = normalizeText_(row[2]) || "Mặc định";
        const suffix = getPmhSuffixFromMenhGia_(menhGia);
        if (!pinCode || status === "Used" || !suffix)
            return;
        if (!countsBySuffix[suffix])
            countsBySuffix[suffix] = {};
        countsBySuffix[suffix][menhGia] = (countsBySuffix[suffix][menhGia] || 0) + 1;
        const candidate = {
            row: index + 2,
            pin: pinCode,
            menhGia: menhGia,
            suffix: suffix
        };
        if (!firstBySuffix[suffix])
            firstBySuffix[suffix] = candidate;
        if (!firstByMenhGia[menhGia])
            firstByMenhGia[menhGia] = candidate;
    });
    const bySuffix = {};
    Object.keys(countsBySuffix).forEach(function (suffix) {
        bySuffix[suffix] = Object.keys(countsBySuffix[suffix])
            .sort(function (a, b) { return a.localeCompare(b, "vi", { numeric: true, sensitivity: "base" }); })
            .map(function (menhGia) {
            return { menhGia: menhGia, count: countsBySuffix[suffix][menhGia] };
        });
    });
    const inventorySummary = Object.keys(countsBySuffix)
        .sort(function (a, b) { return a.localeCompare(b, "vi", { numeric: true, sensitivity: "base" }); })
        .map(function (suffix) {
        const total = Object.keys(countsBySuffix[suffix]).reduce(function (sum, menhGia) {
            return sum + countsBySuffix[suffix][menhGia];
        }, 0);
        return suffix + ": " + total;
    })
        .join(", ");
    return {
        bySuffix: bySuffix,
        firstBySuffix: firstBySuffix,
        firstByMenhGia: firstByMenhGia,
        inventorySummary: inventorySummary,
        cachedAt: Date.now()
    };
}

function getPmhFastIndexCached_(forceRefresh) {
    if (forceRefresh) {
        removeChunkedCache_(TCDM_PMH_FAST_INDEX_KEY);
        removeChunkedCache_(TCDM_PMH_CACHE_KEY);
    }
    const cached = !forceRefresh ? getChunkedCache_(TCDM_PMH_FAST_INDEX_KEY) : null;
    if (cached && cached.bySuffix && cached.firstBySuffix && cached.firstByMenhGia)
        return cached;
    const index = buildPmhFastIndex_(getPmhValuesCached_(!!forceRefresh));
    putChunkedCache_(TCDM_PMH_FAST_INDEX_KEY, index, TCDM_PMH_FAST_INDEX_TTL);
    return index;
}

function normalizeAiCompareId_(v) {
    return (v === null || v === undefined ? "" : v.toString())
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
}

function collectAiVisibleIds_(aiResult) {
    const ids = [];
    if (!aiResult)
        return ids;
    if (aiResult.matchedValue)
        ids.push(aiResult.matchedValue);
    if (aiResult.matchedIMEI)
        ids.push(aiResult.matchedIMEI);
    if (aiResult.visibleImei)
        ids.push(aiResult.visibleImei);
    if (aiResult.visibleSerial)
        ids.push(aiResult.visibleSerial);
    if (Array.isArray(aiResult.visibleIds)) {
        aiResult.visibleIds.forEach(function (x) {
            if (x)
                ids.push(x);
        });
    }
    if (Array.isArray(aiResult.visibleIMEIs)) {
        aiResult.visibleIMEIs.forEach(function (x) {
            if (x)
                ids.push(x);
        });
    }
    // Dedupe theo giá trị đã chuẩn hóa để lý do không lặp cùng một IMEI/SN nhiều lần.
    const seen = {};
    const unique = [];
    ids.forEach(function (x) {
        const raw = x === null || x === undefined ? "" : x.toString().trim();
        const key = normalizeAiCompareId_(raw);
        if (!raw || !key || seen[key])
            return;
        seen[key] = true;
        unique.push(raw);
    });
    return unique;
}

function validateAiApprovalBeforePin_(aiResult, expectedId) {
    const expectedRaw = expectedId || "";
    const expected = normalizeAiCompareId_(expectedRaw);
    const visibleIds = collectAiVisibleIds_(aiResult);
    const normalizedVisibleIds = visibleIds.map(normalizeAiCompareId_).filter(Boolean);
    if (!expected) {
        return {
            ok: false,
            status: "Pending",
            reason: "Thiếu IMEI/SN khai báo nên không cấp PIN tự động."
        };
    }
    if (normalizedVisibleIds.length === 0) {
        return {
            ok: false,
            status: "Pending",
            reason: "AI chưa trả về danh sách IMEI/SN đọc được từ ảnh nên không cấp PIN tự động. Cần duyệt tay."
        };
    }
    const hasExactMatch = normalizedVisibleIds.indexOf(expected) !== -1;
    if (!hasExactMatch) {
        return {
            ok: false,
            status: "Rejected_Hard",
            reason: "IMEI/SN khai báo không khớp với IMEI/SN trên ảnh. Khai báo: " + expectedRaw + " | Ảnh đọc được: " + visibleIds.join(", ")
        };
    }
    return {
        ok: true,
        status: "Approved",
        reason: "IMEI/SN khớp chính xác."
    };
}

function normalizeAiDecisionStatus_(status) {
    const raw = normalizeText_(status || "");
    if (!raw)
        return "Pending";
    const key = raw
        .toLowerCase()
        .replace(/[\s\-]+/g, "_")
        .replace(/[^a-z_]/g, "");
    if (key === "approved" || key === "approve" || key === "pass")
        return "Approved";
    if (key === "rejected_soft" || key === "reject_soft" || key === "soft")
        return "Rejected_Soft";
    if (key === "rejected_hard" || key === "reject_hard" || key === "hard")
        return "Rejected_Hard";
    if (key === "pending")
        return "Pending";
    return "Pending";
}

function normalizeChienGiaCompetitor_(value) {
    const raw = normalizeText_(value).toUpperCase();
    if (!raw)
        return "";
    if (raw === "ECOSWAP")
        return "ECOSWAP";
    if (raw === "CPS")
        return "CPS";
    if (raw === "FPT")
        return "FPT";
    if (raw === "VIETTEL")
        return "VIETTEL";
    if (raw === "KHAC" || raw === "KHÁC")
        return "KHAC";
    return "";
}

function normalizeEcoswapTradeInType_(value) {
    const raw = normalizeText_(value).toLowerCase();
    const map = {
        "loại 1": "Loại 1",
        "loai 1": "Loại 1",
        "loại 2": "Loại 2",
        "loai 2": "Loại 2",
        "loại 3": "Loại 3",
        "loai 3": "Loại 3",
        "loại 4": "Loại 4",
        "loai 4": "Loại 4",
        "loại 5": "Loại 5",
        "loai 5": "Loại 5",
        "loại 5+": "Loại 5+",
        "loai 5+": "Loại 5+"
    };
    return map[raw] || "";
}

function normalizeOpponentAmount_(value) {
    const digits = String(value === null || value === undefined ? "" : value).replace(/[^0-9]/g, "");
    if (!digits)
        return 0;
    const amount = Number(digits);
    return isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
}

// FIX V4: cột X từng kế thừa định dạng ngày từ cột U.
// Khi một số tiền như 2.050.000 bị format Date, Apps Script trả về Date năm 7512.
// Quy đổi Date đó ngược về serial number của Google Sheets để luôn trả JSON-safe cho Admin.
function normalizeOpponentAmountFromSheet_(value) {
    if (value instanceof Date) {
        try {
            const tz = Session.getScriptTimeZone() || "GMT+7";
            const y = Number(Utilities.formatDate(value, tz, "yyyy"));
            const m = Number(Utilities.formatDate(value, tz, "MM"));
            const d = Number(Utilities.formatDate(value, tz, "dd"));
            const serial = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
            return isFinite(serial) && serial > 0 ? serial : 0;
        }
        catch (e) {
            return 0;
        }
    }
    return normalizeOpponentAmount_(value);
}

function getMaxUploadSlotByFlow_(loaiYeuCau) {
    return normalizeFlowCode_(loaiYeuCau) === "ChienGia" ? 5 : 6;
}

function normalizeRejectSlots_(rejectSlots, loaiYeuCau) {
    const maxSlot = getMaxUploadSlotByFlow_(loaiYeuCau);
    const raw = normalizeText_(rejectSlots);
    if (raw.toUpperCase() === "ALL" || raw === "__ALL__")
        return "All";
    let arr = [];
    if (Array.isArray(rejectSlots))
        arr = rejectSlots;
    else if (raw)
        arr = raw.split(",");
    const picked = [];
    arr.forEach(function (x) {
        const n = Number(String(x || "").replace(/[^0-9]/g, ""));
        if (n >= 1 && n <= maxSlot && picked.indexOf(n) === -1)
            picked.push(n);
    });
    picked.sort(function (a, b) { return a - b; });
    // Nếu Admin chọn từ chối mềm nhưng không chọn chi tiết, mặc định là up lại toàn bộ hồ sơ.
    if (!picked.length || picked.length === maxSlot)
        return "All";
    return picked.join(",");
}

function normalizeNewImei_(value) {
    return String(value || '').replace(/[^0-9]/g, '');
}

function validateImeiInputV45362_(raw) {
    var v = String(raw == null ? '' : raw).replace(/\s/g, '');
    if (!v)
        return { ok: false, value: v, message: 'Vui lòng nhập IMEI của thiết bị.' };
    if (!/^[0-9]+$/.test(v))
        return { ok: false, value: v, message: 'IMEI chỉ được chứa chữ số 0–9.' };
    if (v.length !== 15)
        return { ok: false, value: v, message: 'IMEI phải đủ đúng 15 chữ số (hiện có ' + v.length + ' số).' };
    if (/^(\d)\1{14}$/.test(v) || /^0{8}/.test(v) || /^(12345678901234|01234567890123|98765432109876|09876543210987)/.test(v)) {
        return { ok: false, value: v, message: 'IMEI dạng mẫu hoặc không hợp lệ. Vui lòng lấy IMEI trên thiết bị.' };
    }
    var sum = 0;
    for (var i = 0; i < 15; i++) {
        var d = Number(v.charAt(i));
        if (i % 2) {
            d *= 2;
            if (d > 9)
                d -= 9;
        }
        sum += d;
    }
    if (sum % 10 !== 0)
        return { ok: false, value: v, message: 'IMEI sai số kiểm tra (Luhn). Vui lòng kiểm tra lại bằng *#06#.' };
    return { ok: true, value: v, message: '' };
}

function isValidNewImei_(value) {
    return validateImeiInputV45362_(value).ok;
}

function trimGeminiText_(text, maxChars) {
    const raw = normalizeText_(text || "");
    const limit = Number(maxChars) || 12000;
    if (raw.length <= limit)
        return raw;
    return raw.slice(0, limit) + "...";
}

function getBotVtddProcessedAtText_() {
    // BOT_VTDĐ dùng giờ Việt Nam cố định để timestamp trong lý do từ chối luôn chính xác.
    return Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "HH:mm dd/MM/yyyy");
}

function getModelCuStorageForAi_(modelCu) {
    const target = normalizeText_(modelCu).toLowerCase();
    if (!target)
        return "";
    try {
        const sheet = getTradeInModelSheet_(getSs_());
        if (!sheet)
            return "";
        const lastRow = sheet.getLastRow();
        if (lastRow < 2)
            return "";
        const values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
        for (let i = 0; i < values.length; i++) {
            if (normalizeText_(values[i][0]).toLowerCase() === target) {
                return normalizeText_(values[i][1]);
            }
        }
    }
    catch (e) { }
    return "";
}

function buildAiPromptContext_(input) {
    input = input || {};
    const modelCu = normalizeText_(input.modelCu);
    return {
        imei: normalizeText_(input.imei),
        imeiMoi: normalizeNewImei_(input.imeiMoi),
        hangCu: normalizeText_(input.hangCu || resolveModelCuBrandForAi_(modelCu)),
        modelCu: modelCu,
        boNhoCu: normalizeText_(input.boNhoCu || getModelCuStorageForAi_(modelCu)),
        modelMoi: normalizeText_(input.modelMoi),
        doiThu: normalizeChienGiaCompetitor_(input.doiThu),
        loaiThuVao: normalizeEcoswapTradeInType_(input.loaiThuVao),
        soTienEcoswap: normalizeOpponentAmountFromSheet_(input.soTienEcoswap !== undefined ? input.soTienEcoswap : input.soTienDoiThu),
        danhSachThuCu: input.danhSachThuCu === null || input.danhSachThuCu === undefined ? "" : String(input.danhSachThuCu)
    };
}

function replaceAiAdminPromptVariables_(rawPrompt, promptContext) {
    let prompt = rawPrompt === null || rawPrompt === undefined ? "" : String(rawPrompt);
    const ctx = buildAiPromptContext_(promptContext || {});
    const botVtddProcessedAtValue = getBotVtddProcessedAtText_();
    prompt = prompt
        .replace(/\{\{\s*IMEI\s*\}\}/gi, ctx.imei)
        .replace(/\{\{\s*IMEI_MOI\s*\}\}/gi, ctx.imeiMoi)
        .replace(/\{\{\s*HANG_CU\s*\}\}/gi, ctx.hangCu)
        .replace(/\{\{\s*MODEL_CU\s*\}\}/gi, ctx.modelCu)
        .replace(/\{\{\s*BO_NHO_CU\s*\}\}/gi, ctx.boNhoCu)
        .replace(/\{\{\s*MODEL_MOI\s*\}\}/gi, ctx.modelMoi)
        .replace(/\{\{\s*DOI_THU\s*\}\}/gi, ctx.doiThu)
        .replace(/\{\{\s*LOAI_THU_VAO\s*\}\}/gi, ctx.loaiThuVao)
        .replace(/\{\{\s*SO_TIEN_ECOSWAP\s*\}\}/gi, ctx.soTienEcoswap ? String(ctx.soTienEcoswap) : "")
        .replace(/\{\{\s*DANH_SACH_THU_CU\s*\}\}/gi, ctx.danhSachThuCu)
        .replace(/HH:MM\s+DD\/MM\/YYYY/g, botVtddProcessedAtValue)
        .replace(/\$\{\s*imei\s*\}/g, ctx.imei)
        .replace(/\$\{\s*imeiMoi\s*\}/g, ctx.imeiMoi)
        .replace(/\$\{\s*hangCu\s*\}/g, ctx.hangCu)
        .replace(/\$\{\s*modelCu\s*\}/g, ctx.modelCu)
        .replace(/\$\{\s*boNhoCu\s*\}/g, ctx.boNhoCu)
        .replace(/\$\{\s*modelMoi\s*\}/g, ctx.modelMoi)
        .replace(/\$\{\s*doiThu\s*\}/g, ctx.doiThu)
        .replace(/\$\{\s*loaiThuVao\s*\}/g, ctx.loaiThuVao)
        .replace(/\$\{\s*soTienEcoswap\s*\}/g, ctx.soTienEcoswap ? String(ctx.soTienEcoswap) : "")
        .replace(/\$\{\s*danhSachThuCu\s*\}/g, ctx.danhSachThuCu);
    return prompt;
}

function buildGeminiReviewPrompt_(rawPrompt, promptContext) {
    return replaceAiAdminPromptVariables_(rawPrompt, promptContext).trim();
}

function isEcoswapPromptText_(promptText) {
    const text = String(promptText || "");
    return /\bECOSWAP\b/i.test(text)
        && /\b(?:pmhAmount|modelCuImage3|modelMoiImage3|ecoswapAmount|ecoswapTotalAmount|mwgPosAmount|priceDifference|tradeInTypeImage4)\b/i.test(text);
}

function getAiPromptRoute_(aiConfig, loaiYeuCau, doiThu) {
    const flow = normalizeFlowCode_(loaiYeuCau);
    const competitor = normalizeChienGiaCompetitor_(doiThu);
    if (flow !== "ChienGia") {
        return {
            key: "NgoaiDS",
            label: "Máy ngoài danh sách",
            prompt: String(aiConfig && aiConfig.promptNgoaiDS ? aiConfig.promptNgoaiDS : ""),
            schemaProfile: "NgoaiDS"
        };
    }
    if (competitor === "ECOSWAP") {
        return {
            key: "ChienGiaEcoswap",
            label: "Chiến giá ECOSWAP",
            prompt: String(aiConfig && aiConfig.promptChienGiaEcoswap ? aiConfig.promptChienGiaEcoswap : ""),
            schemaProfile: "ChienGiaEcoswap"
        };
    }
    return {
        key: "ChienGiaOther",
        label: "Chiến giá CPS/FPT/Viettel/Khác",
        prompt: String(aiConfig && aiConfig.promptChienGia ? aiConfig.promptChienGia : ""),
        schemaProfile: "ChienGiaLegacy"
    };
}

function extractLooseAiIds_(text) {
    const raw = (text || '').toString().toUpperCase();
    const found = {};
    const out = [];
    function addId(v) {
        const id = normalizeAiCompareId_(v);
        if (!id || id.length < 10 || id.length > 25)
            return;
        if (!/[0-9]/.test(id))
            return;
        if (/^(APPROVED|PENDING|REJECTED|STATUS|REASON|VISIBLEIDS|MATCHEDVALUE|EXACTMATCH)$/.test(id))
            return;
        if (!found[id]) {
            found[id] = true;
            out.push(id);
        }
    }
    let m;
    const labelRe = /(?:IMEI|SERIAL|S\/N|SN|VISIBLEIDS?|MATCHEDVALUE|MATCHED)[^A-Z0-9]{0,30}([A-Z0-9][A-Z0-9\s.\-]{8,28}[A-Z0-9])/gi;
    while ((m = labelRe.exec(raw)) !== null)
        addId(m[1]);
    const numericRe = /\b\d[\d\s.\-]{9,23}\d\b/g;
    while ((m = numericRe.exec(raw)) !== null)
        addId(m[0]);
    const serialRe = /\bS[A-Z0-9][A-Z0-9\s.\-]{8,23}[A-Z0-9]\b/g;
    while ((m = serialRe.exec(raw)) !== null)
        addId(m[0]);
    return out;
}

function parseAiLooseDecisionText_(rawText) {
    const raw = cleanAiRawText_(rawText);
    if (!raw)
        return null;
    let statusRaw = "";
    let m = raw.match(/(?:["']?status["']?|trạng\s*thái)\s*[:=\-]\s*["']?([A-Za-z_\- ]+)/i);
    if (m && m[1])
        statusRaw = m[1].trim();
    if (!statusRaw) {
        if (/Rejected[\s_\-]*Hard|Từ\s*chối\s*cứng|Tu\s*choi\s*cung/i.test(raw))
            statusRaw = "Rejected_Hard";
        else if (/Rejected[\s_\-]*Soft|up\s*lại|chụp\s*lại|chup\s*lai|không\s*đọc|khong\s*doc|ảnh\s*mờ|anh\s*mo|lóa|loa/i.test(raw))
            statusRaw = "Rejected_Soft";
        else if (/\bApproved\b|\bDuyệt\b|\bPass\b/i.test(raw))
            statusRaw = "Approved";
        else if (/\bPending\b|duyệt\s*tay|duyet\s*tay/i.test(raw))
            statusRaw = "Pending";
    }
    const status = normalizeAiDecisionStatus_(statusRaw);
    if (!statusRaw || status === "Pending" && !/\bPending\b|duyệt\s*tay|duyet\s*tay/i.test(raw))
        return null;
    let reason = "";
    m = raw.match(/["']?reason["']?\s*:\s*"((?:\\.|[^"\\])*)"/i);
    if (m && m[1] !== undefined) {
        reason = m[1]
            .replace(/\\n/g, " ")
            .replace(/\\r/g, " ")
            .replace(/\\t/g, " ")
            .replace(/\\"/g, '"')
            .trim();
    }
    if (!reason) {
        m = raw.match(/(?:reason|lý\s*do)\s*[:=\-]\s*["']?([^\n\r}{]+?)(?=\s*,?\s*["']?(?:visibleIds|matchedValue|exactMatch|rejectSlots)["']?\s*:|$)/i);
        if (m && m[1])
            reason = normalizeText_(m[1].replace(/[",]+$/, ""));
    }
    let visibleIds = [];
    m = raw.match(/["']?visibleIds["']?\s*:\s*\[([\s\S]*?)\]/i);
    if (m && m[1] !== undefined) {
        visibleIds = m[1]
            .split(",")
            .map(function (x) { return normalizeAiCompareId_(String(x || "").replace(/^[\s"']+|[\s"']+$/g, "")); })
            .filter(function (x) { return !!x; });
    }
    if (!visibleIds.length)
        visibleIds = extractLooseAiIds_(raw);
    let matchedValue = "";
    m = raw.match(/["']?matchedValue["']?\s*:\s*["']([^"'\n\r}]*)["']/i);
    if (m && m[1] !== undefined)
        matchedValue = normalizeAiCompareId_(m[1]);
    let exactMatch = /["']?exactMatch["']?\s*:\s*true/i.test(raw);
    let rejectSlots = "";
    m = raw.match(/["']?rejectSlots["']?\s*:\s*["']?([0-9,\sAall_]+)["']?/i);
    if (m && m[1])
        rejectSlots = normalizeRejectSlotsOutputValue_(m[1]);
    const finalReason = status === "Approved" ? "" : extractCleanAiReason_(reason || raw, "");
    if ((status === "Rejected_Soft" || status === "Rejected_Hard") && !hasUsableAiRejectReason_(finalReason))
        return null;
    return {
        status: status,
        reason: finalReason,
        visibleIds: visibleIds,
        matchedValue: matchedValue,
        exactMatch: exactMatch,
        rejectSlots: rejectSlots
    };
}

function getGeminiModelName_() {
    const model = PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL');
    return normalizeText_(model) || 'gemini-2.5-flash';
}

function getGeminiFallbackModelName_() {
    const model = PropertiesService.getScriptProperties().getProperty('GEMINI_FALLBACK_MODEL');
    return normalizeText_(model) || TCDM_GEMINI_503_FALLBACK_MODEL;
}

function readGemini503CircuitState_() {
    const props = PropertiesService.getScriptProperties();
    const raw = props.getProperty(TCDM_GEMINI_503_CIRCUIT_PROP);
    if (!raw)
        return { failures: 0, openUntil: 0 };
    try {
        const parsed = JSON.parse(raw);
        return {
            failures: Math.max(0, Number(parsed && parsed.failures) || 0),
            openUntil: Math.max(0, Number(parsed && parsed.openUntil) || 0)
        };
    }
    catch (e) {
        return { failures: 0, openUntil: 0 };
    }
}

function getGemini503CircuitStatus_() {
    const now = Date.now();
    const state = readGemini503CircuitState_();
    if (state.openUntil > now) {
        return { open: true, failures: state.failures, openUntil: state.openUntil };
    }
    if (state.openUntil && state.openUntil <= now) {
        try {
            PropertiesService.getScriptProperties().deleteProperty(TCDM_GEMINI_503_CIRCUIT_PROP);
        }
        catch (e) { }
        return { open: false, failures: 0, openUntil: 0 };
    }
    return { open: false, failures: state.failures, openUntil: 0 };
}

function noteGeminiPrimary503Exhausted_() {
    const lock = LockService.getScriptLock();
    try {
        lock.waitLock(5000);
        const props = PropertiesService.getScriptProperties();
        const now = Date.now();
        let state = readGemini503CircuitState_();
        if (state.openUntil && state.openUntil <= now)
            state = { failures: 0, openUntil: 0 };
        state.failures = Math.max(0, Number(state.failures) || 0) + 1;
        if (state.failures >= TCDM_GEMINI_503_CIRCUIT_FAILURE_THRESHOLD) {
            state.openUntil = now + TCDM_GEMINI_503_CIRCUIT_OPEN_MS;
        }
        props.setProperty(TCDM_GEMINI_503_CIRCUIT_PROP, JSON.stringify(state));
        return {
            open: state.openUntil > now,
            failures: state.failures,
            openUntil: state.openUntil || 0
        };
    }
    catch (e) {
        return getGemini503CircuitStatus_();
    }
    finally {
        try {
            lock.releaseLock();
        }
        catch (e) { }
    }
}

function noteGeminiPrimary503Recovered_() {
    const lock = LockService.getScriptLock();
    try {
        lock.waitLock(5000);
        PropertiesService.getScriptProperties().deleteProperty(TCDM_GEMINI_503_CIRCUIT_PROP);
    }
    catch (e) {
    }
    finally {
        try {
            lock.releaseLock();
        }
        catch (e) { }
    }
}

function buildGeminiJsonSchema_(schemaProfile) {
    if (schemaProfile === "ChienGiaEcoswap") {
        return {
            type: 'OBJECT',
            properties: {
                status: { type: 'STRING', enum: ['Approved', 'Rejected_Soft', 'Rejected_Hard', 'Pending'] },
                reason: { type: 'STRING' },
                visibleIds: { type: 'ARRAY', items: { type: 'STRING' } },
                matchedValue: { type: 'STRING' },
                exactMatch: { type: 'BOOLEAN' },
                newVisibleIds: { type: 'ARRAY', items: { type: 'STRING' } },
                newMatchedValue: { type: 'STRING' },
                newExactMatch: { type: 'BOOLEAN' },
                modelMoiImeiImage: { type: 'STRING' },
                modelCuImage3: { type: 'STRING' },
                modelMoiImage3: { type: 'STRING' },
                ecoswapAmount: { type: 'INTEGER' },
                ecoswapTotalAmount: { type: 'INTEGER' },
                tradeInTypeImage4: { type: 'STRING' },
                mwgPosAmount: { type: 'INTEGER' },
                priceDifference: { type: 'INTEGER' },
                pmhAmount: { type: 'INTEGER' },
                rejectSlots: { type: 'STRING' }
            },
            required: [
                'status', 'reason', 'visibleIds', 'matchedValue', 'exactMatch', 'newVisibleIds', 'newMatchedValue', 'newExactMatch', 'modelMoiImeiImage',
                'modelCuImage3', 'modelMoiImage3', 'ecoswapAmount', 'ecoswapTotalAmount', 'tradeInTypeImage4',
                'mwgPosAmount', 'priceDifference', 'pmhAmount', 'rejectSlots'
            ],
            propertyOrdering: [
                'status', 'reason', 'visibleIds', 'matchedValue', 'exactMatch', 'newVisibleIds', 'newMatchedValue', 'newExactMatch', 'modelMoiImeiImage',
                'modelCuImage3', 'modelMoiImage3', 'ecoswapAmount', 'ecoswapTotalAmount', 'tradeInTypeImage4',
                'mwgPosAmount', 'priceDifference', 'pmhAmount', 'rejectSlots'
            ]
        };
    }
    // Schema 6 field. Máy ngoài DS không dùng Pending cho lỗi nghiệp vụ từ V453.19.
    const legacyStatuses = schemaProfile === "NgoaiDS"
        ? ['Approved', 'Rejected_Soft', 'Rejected_Hard']
        : ['Approved', 'Rejected_Soft', 'Rejected_Hard', 'Pending'];
    return {
        type: 'OBJECT',
        properties: {
            status: { type: 'STRING', enum: legacyStatuses },
            reason: { type: 'STRING' },
            visibleIds: { type: 'ARRAY', items: { type: 'STRING' } },
            matchedValue: { type: 'STRING' },
            exactMatch: { type: 'BOOLEAN' },
            newVisibleIds: { type: 'ARRAY', items: { type: 'STRING' } },
            newMatchedValue: { type: 'STRING' },
            newExactMatch: { type: 'BOOLEAN' },
            modelMoiImeiImage: { type: 'STRING' },
            rejectSlots: { type: 'STRING' }
        },
        required: ['status', 'reason', 'visibleIds', 'matchedValue', 'exactMatch', 'newVisibleIds', 'newMatchedValue', 'newExactMatch', 'modelMoiImeiImage', 'rejectSlots'],
        propertyOrdering: ['status', 'reason', 'visibleIds', 'matchedValue', 'exactMatch', 'newVisibleIds', 'newMatchedValue', 'newExactMatch', 'modelMoiImeiImage', 'rejectSlots']
    };
}

function cleanAiRawText_(text) {
    return (text === null || text === undefined ? "" : text.toString())
        .replace(/^\uFEFF/, "")
        .replace(/[\u200B-\u200D\u2060]/g, "")
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/：/g, ":")
        .replace(/，/g, ",")
        .trim();
}

function findBalancedJsonObjectText_(text) {
    const all = findAllBalancedJsonObjectTexts_(text);
    return all.length ? all[all.length - 1] : "";
}

function repairCommonJsonText_(jsonText) {
    let s = cleanAiRawText_(jsonText);
    if (!s)
        return "";
    s = s
        .replace(/^\s*(?:Here\s+(?:is|are)\s+(?:the\s+)?JSON[^:\n]*:|Đây\s+là\s+JSON[^:\n]*:)\s*/i, "")
        .replace(/\/\/[^\n\r]*/g, "")
        .trim();
    const balancedObjects = findAllBalancedJsonObjectTexts_(s);
    if (balancedObjects.length)
        s = balancedObjects[balancedObjects.length - 1];
    if (s.charAt(0) === "[") {
        const first = s.indexOf("{");
        const last = s.lastIndexOf("}");
        if (first !== -1 && last > first)
            s = s.slice(first, last + 1);
    }
    s = s.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, function (full, inner) {
        return '"' + inner.replace(/"/g, '\\"') + '"';
    });
    s = escapeRawNewlinesInsideJsonStrings_(s);
    s = s.replace(/([{,]\s*)([A-Za-z_$][A-Za-z0-9_$]*)\s*:/g, '$1"$2":');
    s = s.replace(/"status"\s*:\s*(Approved|Pending|Rejected[\s_\-]*Soft|Rejected[\s_\-]*Hard)(\s*[,}])/gi, function (full, value, tail) {
        return '"status":"' + normalizeAiDecisionStatus_(value) + '"' + tail;
    });
    s = s.replace(/"exactMatch"\s*:\s*"?(true|false)"?/gi, function (full, value) {
        return '"exactMatch":' + value.toLowerCase();
    });
    s = s.replace(/"exactMatch"\s*:\s*"?true\s*hoặc\s*false"?/gi, '"exactMatch":false');
    s = s.replace(/"visibleIds"\s*:\s*"([^"]*)"/gi, function (full, inside) {
        const value = inside.trim();
        return '"visibleIds":' + (value ? '["' + value.replace(/"/g, '\\"') + '"]' : '[]');
    });
    s = s.replace(/"visibleIds"\s*:\s*\[([^\]]*)\]/gi, function (full, inside) {
        const fixed = inside.split(",").map(function (x) {
            const v = String(x || "").trim();
            if (!v)
                return "";
            if (/^"[\s\S]*"$/.test(v))
                return v;
            return '"' + v.replace(/^["']+|["']+$/g, "").replace(/"/g, '\\"') + '"';
        }).filter(Boolean).join(",");
        return '"visibleIds":[' + fixed + ']';
    });
    s = s.replace(/("[^"\\]*(?:\\.[^"\\]*)*"|\]|\btrue\b|\bfalse\b|null)\s+(?="(?:status|reason|visibleIds|matchedValue|exactMatch|rejectSlots)"\s*:)/g, '$1,');
    s = s.replace(/,\s*([}\]])/g, '$1');
    return closeTruncatedJsonText_(s);
}

function findAllBalancedJsonObjectTexts_(text) {
    const s = cleanAiRawText_(text);
    const out = [];
    let start = -1;
    let depth = 0;
    let inString = false;
    let quote = "";
    let escaped = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s.charAt(i);
        if (inString) {
            if (escaped)
                escaped = false;
            else if (ch === "\\")
                escaped = true;
            else if (ch === quote) {
                inString = false;
                quote = "";
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            inString = true;
            quote = ch;
            continue;
        }
        if (ch === "{") {
            if (depth === 0)
                start = i;
            depth++;
        }
        else if (ch === "}") {
            if (depth > 0)
                depth--;
            if (depth === 0 && start !== -1) {
                out.push(s.slice(start, i + 1).trim());
                start = -1;
            }
        }
    }
    return out;
}

function escapeRawNewlinesInsideJsonStrings_(text) {
    let out = "";
    let inString = false;
    let escaped = false;
    for (let i = 0; i < String(text || "").length; i++) {
        const ch = String(text || "").charAt(i);
        if (inString) {
            if (escaped) {
                out += ch;
                escaped = false;
            }
            else if (ch === "\\") {
                out += ch;
                escaped = true;
            }
            else if (ch === '"') {
                out += ch;
                inString = false;
            }
            else if (ch === "\n" || ch === "\r") {
                out += "\\n";
            }
            else {
                out += ch;
            }
        }
        else {
            out += ch;
            if (ch === '"')
                inString = true;
        }
    }
    return out;
}

function closeTruncatedJsonText_(text) {
    let s = String(text || "").trim();
    if (!s)
        return "";
    const stack = [];
    let inString = false;
    let escaped = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s.charAt(i);
        if (inString) {
            if (escaped)
                escaped = false;
            else if (ch === "\\")
                escaped = true;
            else if (ch === '"')
                inString = false;
            continue;
        }
        if (ch === '"')
            inString = true;
        else if (ch === "{" || ch === "[")
            stack.push(ch);
        else if (ch === "}" && stack.length && stack[stack.length - 1] === "{")
            stack.pop();
        else if (ch === "]" && stack.length && stack[stack.length - 1] === "[")
            stack.pop();
    }
    if (inString)
        s += '"';
    while (stack.length)
        s += stack.pop() === "[" ? "]" : "}";
    return s;
}

function unwrapGeminiResultObject_(obj) {
    let value = obj;
    if (Array.isArray(value))
        value = value.length ? value[0] : null;
    if (!value || typeof value !== "object")
        return null;
    const keys = ["result", "data", "output", "response", "decision", "json"];
    for (let i = 0; i < keys.length; i++) {
        const nested = value[keys[i]];
        if (!nested)
            continue;
        if (typeof nested === "object")
            return unwrapGeminiResultObject_(nested) || nested;
        if (typeof nested === "string") {
            const parsed = parseAiJsonObjectSafely_(nested);
            if (parsed)
                return parsed;
        }
    }
    return value;
}

function parseAiJsonObjectSafely_(rawText) {
    const raw = cleanAiRawText_(rawText);
    if (!raw)
        return null;
    const candidates = [];
    function addCandidate_(value) {
        const v = cleanAiRawText_(value);
        if (v && candidates.indexOf(v) === -1)
            candidates.push(v);
    }
    addCandidate_(raw);
    addCandidate_(raw.replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/^"|"$/g, ""));
    const balanced = findAllBalancedJsonObjectTexts_(raw);
    for (let i = balanced.length - 1; i >= 0; i--)
        addCandidate_(balanced[i]);
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first !== -1 && last > first)
        addCandidate_(raw.slice(first, last + 1));
    if (first !== -1 && last === -1)
        addCandidate_(raw.slice(first));
    for (let i = 0; i < candidates.length; i++) {
        const variants = [candidates[i], repairCommonJsonText_(candidates[i])];
        for (let j = 0; j < variants.length; j++) {
            const candidate = variants[j];
            if (!candidate)
                continue;
            try {
                let obj = JSON.parse(candidate);
                if (typeof obj === "string")
                    obj = JSON.parse(obj);
                obj = unwrapGeminiResultObject_(obj);
                if (obj && typeof obj === "object")
                    return obj;
            }
            catch (e) { }
        }
    }
    return null;
}

function extractPossibleIdsFromAiText_(text, expectedId) {
    const ids = [];
    const seen = {};
    function add_(v) {
        v = normalizeText_(v);
        if (!v)
            return;
        const n = normalizeAiCompareId_(v);
        if (!n || n.length < 10 || n.length > 25)
            return;
        if (!/^\d{14,17}$/.test(n) && !/^S[A-Z0-9]{8,22}$/.test(n))
            return;
        if (!seen[n]) {
            seen[n] = true;
            ids.push(v.replace(/[^A-Z0-9]/gi, ''));
        }
    }
    const raw = cleanAiRawText_(text).toUpperCase();
    const expected = normalizeAiCompareId_(expectedId || '');
    if (expected && normalizeAiCompareId_(raw).indexOf(expected) !== -1)
        add_(expected);
    const matches = raw.match(/[A-Z0-9][A-Z0-9 ._\-\/]{8,32}[A-Z0-9]/g) || [];
    matches.forEach(function (m) { add_(m); });
    return ids;
}

function parseGeminiNaturalLanguageFallback_(rawText, expectedId) {
    const text = cleanAiRawText_(rawText);
    if (!text)
        return null;
    let status = "";
    if (/REJECTED[\s_\-]*HARD|TỪ\s*CHỐI\s*CỨNG|TU\s*CHOI\s*CUNG/i.test(text))
        status = "Rejected_Hard";
    else if (/REJECTED[\s_\-]*SOFT|CHỤP\s*LẠI|CHUP\s*LAI|UP\s*LẠI|UP\s*LAI|KHÔNG\s*ĐỌC|KHONG\s*DOC|ẢNH\s*MỜ|ANH\s*MO|LÓA|LOA/i.test(text))
        status = "Rejected_Soft";
    else if (/\bAPPROVED\b|\bDUYỆT\b|\bPASS\b/i.test(text))
        status = "Approved";
    else if (/\bPENDING\b|DUYỆT\s*TAY|DUYET\s*TAY/i.test(text))
        status = "Pending";
    else
        return null;
    const ids = extractPossibleIdsFromAiText_(text, expectedId);
    const expected = normalizeAiCompareId_(expectedId || "");
    let matched = "";
    ids.forEach(function (id) {
        if (!matched && expected && normalizeAiCompareId_(id) === expected)
            matched = normalizeAiCompareId_(id);
    });
    let reason = "";
    let m = text.match(/["']?reason["']?\s*:\s*"((?:\\.|[^"\\])*)"/i);
    if (m && m[1] !== undefined)
        reason = extractCleanAiReason_(m[1].replace(/\\n/g, " "), "");
    if (!reason) {
        m = text.match(/(?:reason|lý\s*do)\s*[:=\-]\s*["']?([^\n\r}{]+?)(?=\s*,?\s*["']?(?:visibleIds|matchedValue|exactMatch|rejectSlots)["']?\s*:|$)/i);
        if (m && m[1])
            reason = extractCleanAiReason_(m[1], "");
    }
    if (!reason && !isLikelyRawJsonText_(text))
        reason = extractCleanAiReason_(text, "");
    if ((status === "Rejected_Soft" || status === "Rejected_Hard") && !hasUsableAiRejectReason_(reason))
        return null;
    let rejectSlots = "";
    m = text.match(/["']?rejectSlots["']?\s*:\s*["']?([0-9,\sAall_]+)["']?/i);
    if (m && m[1])
        rejectSlots = normalizeRejectSlotsOutputValue_(m[1]);
    return {
        status: status,
        reason: status === "Approved" ? "" : reason,
        visibleIds: ids.map(normalizeAiCompareId_).filter(Boolean),
        matchedValue: matched,
        exactMatch: !!matched && status === "Approved",
        rejectSlots: rejectSlots
    };
}

function isLikelyPromptTemplateAiResult_(parsed) {
    if (!parsed || typeof parsed !== 'object')
        return false;
    const status = normalizeText_(parsed.status);
    const reason = normalizeText_(parsed.reason).toLowerCase();
    const matched = normalizeText_(parsed.matchedValue).toLowerCase();
    const idsText = Array.isArray(parsed.visibleIds) ? parsed.visibleIds.join(' ').toLowerCase() : normalizeText_(parsed.visibleIds).toLowerCase();
    if (status.indexOf('hoặc') !== -1 || status.indexOf('|') !== -1)
        return true;
    if (reason.indexOf('lý do ngắn gọn') !== -1 || reason.indexOf('ly do ngan gon') !== -1)
        return true;
    if (idsText.indexOf('danh sách') !== -1 || idsText.indexOf('danh sach') !== -1)
        return true;
    if (matched.indexOf('chuỗi trên ảnh') !== -1 || matched.indexOf('chuoi tren anh') !== -1)
        return true;
    return false;
}

function isGenericAiIntroReason_(text) {
    const s = normalizeText_(text || '').toLowerCase();
    if (!s)
        return false;
    return /^(here\s+(is|are)\s+(the\s+)?json|here\s+is\s+the\s+json\s+requested|the\s+json\s+requested|đây\s+là\s+json|day\s+la\s+json|json\s+requested)\s*:?$/i.test(s);
}

function validateNewImeiApprovalBeforePin_(aiResult, expectedNewImei, expectedModelMoi) {
    const expected = normalizeAiCompareId_(expectedNewImei);
    const declaredModel = normalizeText_(expectedModelMoi);
    const observedModel = normalizeText_(aiResult && aiResult.modelMoiImeiImage);
    if (!declaredModel) {
        return { ok: false, status: 'Rejected_Hard', reason: 'Model máy mới shop chọn không hợp lệ hoặc đang để trống. BOT_VTDĐ đã xử lý lúc ' + getBotVtddProcessedAtText_() + '.' };
    }
    if (!observedModel) {
        return { ok: false, status: 'Rejected_Soft', reason: 'Không đọc được model máy mới trên ảnh IMEI máy mới. Vui lòng chụp/upload lại ảnh thấy rõ tên model và IMEI máy mới. BOT_VTDĐ đã xử lý lúc ' + getBotVtddProcessedAtText_() + '.' };
    }
    if (!isNewDeviceModelEquivalentForGuard_(declaredModel, observedModel)) {
        return { ok: false, status: 'Rejected_Hard', reason: 'Model máy mới shop chọn là ' + declaredModel + ' nhưng ảnh IMEI máy mới thể hiện ' + observedModel + '. BOT_VTDĐ đã xử lý lúc ' + getBotVtddProcessedAtText_() + '.' };
    }
    if (!expected || !isValidNewImei_(expected))
        return { ok: false, status: 'Rejected_Hard', reason: 'IMEI máy mới khai báo không hợp lệ.' };
    const visible = Array.isArray(aiResult && aiResult.newVisibleIds) ? aiResult.newVisibleIds.map(normalizeAiCompareId_).filter(Boolean) : [];
    const matched = normalizeAiCompareId_(aiResult && aiResult.newMatchedValue);
    if (aiResult && aiResult.newExactMatch === true && matched === expected && visible.indexOf(expected) !== -1)
        return { ok: true };
    if (visible.length && visible.indexOf(expected) === -1)
        return { ok: false, status: 'Rejected_Hard', reason: 'IMEI máy mới shop nhập là ' + expected + ' nhưng ảnh IMEI máy mới thể hiện ' + visible.join(', ') + '. BOT_VTDĐ đã xử lý lúc ' + getBotVtddProcessedAtText_() + '.' };
    return { ok: false, status: 'Rejected_Soft', reason: 'Không đọc được IMEI máy mới trên ảnh IMEI máy mới. Vui lòng chụp/upload lại ảnh thấy rõ tên model và IMEI máy mới. BOT_VTDĐ đã xử lý lúc ' + getBotVtddProcessedAtText_() + '.' };
}

function normalizeRejectSlotsOutputValue_(value) {
    const raw = normalizeText_(value || "");
    if (!raw)
        return "";
    const upper = raw.toUpperCase();
    if (upper === "ALL" || upper === "__ALL__")
        return "All";
    const picked = [];
    raw.split(",").forEach(function (item) {
        const n = Number(String(item || "").replace(/[^0-9]/g, ""));
        if (n >= 1 && n <= 20 && picked.indexOf(n) === -1)
            picked.push(n);
    });
    if (!picked.length)
        return raw;
    picked.sort(function (a, b) { return a - b; });
    return picked.join(",");
}

function tryParseEmbeddedJsonObject_(value) {
    let s = cleanAiRawText_(value || '');
    if (!s)
        return null;
    // Có khi Gemini trả JSON object bị stringify 1-2 lớp hoặc escape dấu nháy.
    const candidates = [];
    function add(v) {
        v = cleanAiRawText_(v || '');
        if (v && candidates.indexOf(v) === -1)
            candidates.push(v);
    }
    add(s);
    try {
        const once = JSON.parse(s);
        if (typeof once === 'string')
            add(once);
        else if (once && typeof once === 'object')
            return once;
    }
    catch (e) { }
    // Trường hợp text hiển thị dạng {\"status\":\"Rejected_Soft\",...}
    const unescaped = s
        .replace(/\\"/g, '"')
        .replace(/\\n/g, '\n')
        .replace(/^"|"$/g, '')
        .trim();
    add(unescaped);
    const balanced = findBalancedJsonObjectText_(unescaped || s);
    add(balanced);
    for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        try {
            let obj = JSON.parse(c);
            if (typeof obj === 'string')
                obj = JSON.parse(obj);
            if (Array.isArray(obj))
                obj = obj[0];
            if (obj && typeof obj === 'object')
                return obj;
        }
        catch (e1) { }
        try {
            let obj2 = JSON.parse(repairCommonJsonText_(c));
            if (typeof obj2 === 'string')
                obj2 = JSON.parse(obj2);
            if (Array.isArray(obj2))
                obj2 = obj2[0];
            if (obj2 && typeof obj2 === 'object')
                return obj2;
        }
        catch (e2) { }
    }
    return null;
}

function isAiReasonPlaceholder_(text) {
    const s = normalizeText_(text || "").toLowerCase();
    if (!s)
        return true;
    return /^(lý do ngắn gọn|ly do ngan gon|nhập lý do dưới 20 chữ|nhap ly do duoi 20 chu|reason|lý do|ly do)$/i.test(s)
        || /^hồ sơ không đủ điều kiện cấp pmh theo quy tắc kiểm định\.?$/i.test(s)
        || /^hồ sơ cần chụp lại\/bổ sung thông tin theo yêu cầu kiểm định\.?$/i.test(s)
        || /^hồ sơ không đáp ứng điều kiện kiểm định trong prompt admin\.?$/i.test(s)
        || /^không đọc rõ thông tin trên ảnh\. vui lòng chụp lại đúng ảnh theo yêu cầu\.?$/i.test(s)
        || /^gemini trả lời dạng văn bản, hệ thống đã quy đổi theo quy tắc\.?$/i.test(s);
}

function extractCleanAiReason_(value, fallback) {
    let s = normalizeText_(value || "");
    const fb = normalizeText_(fallback || "");
    if (!s)
        return isAiReasonPlaceholder_(fb) ? "" : fb;
    const obj = tryParseEmbeddedJsonObject_(s);
    if (obj && obj.reason !== undefined && obj.reason !== null) {
        const inner = normalizeText_(obj.reason);
        const nested = extractCleanAiReason_(inner, "");
        if (nested)
            return nested;
    }
    if (isGenericAiIntroReason_(s) || isAiReasonPlaceholder_(s)) {
        return isAiReasonPlaceholder_(fb) ? "" : fb;
    }
    const unescaped = s
        .replace(/\\"/g, '"')
        .replace(/\\n/g, '\n')
        .replace(/^"|"$/g, '')
        .trim();
    const m = unescaped.match(/"reason"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
    if (m && m[1]) {
        const clean = normalizeText_(m[1]
            .replace(/\\"/g, '"')
            .replace(/\\n/g, ' ')
            .replace(/\\r/g, ' ')
            .replace(/\\t/g, ' '));
        if (clean && !isAiReasonPlaceholder_(clean))
            return clean;
    }
    if (isLikelyRawJsonText_(s) || (s.length > 280 && /"status"\s*:/i.test(unescaped))) {
        return isAiReasonPlaceholder_(fb) ? "" : fb;
    }
    return s.length > 500 ? s.slice(0, 500) + '...' : s;
}

function isLikelyRawJsonText_(text) {
    const s = normalizeText_(text || '');
    if (!s)
        return false;
    const unescaped = s.replace(/\\"/g, '"');
    return /^\{/.test(unescaped) && /"status"\s*:/i.test(unescaped) && /"reason"\s*:/i.test(unescaped);
}

function normalizeAiReasonForUser_(reason, status) {
    const st = normalizeAiDecisionStatus_(status);
    // Hồ sơ Approved không cần trả lý do cho người dùng.
    if (st === "Approved")
        return "";
    // Rejected chỉ dùng đúng lý do Gemini/Admin trả về, tuyệt đối không tự sinh câu mặc định.
    return extractCleanAiReason_(reason, "");
}

function hasUsableAiRejectReason_(reason) {
    const clean = extractCleanAiReason_(reason, "");
    return !!clean && !isAiReasonPlaceholder_(clean);
}

function normalizeGeminiParsedResult_(parsed, rawText, expectedId) {
    parsed = parsed && typeof parsed === "object" ? unwrapGeminiResultObject_(parsed) || parsed : {};
    const rawParsedStatus = normalizeText_(parsed.status || "");
    const explicitManualPending = rawParsedStatus.toLowerCase() === "pending";
    let status = normalizeAiDecisionStatus_(parsed.status);
    const expected = normalizeAiCompareId_(expectedId || "");
    let visibleIds = [];
    if (Array.isArray(parsed.visibleIds)) {
        visibleIds = parsed.visibleIds.map(normalizeAiCompareId_).filter(Boolean);
    }
    else if (parsed.visibleIds) {
        visibleIds = String(parsed.visibleIds)
            .split(/[,;\n]/)
            .map(normalizeAiCompareId_)
            .filter(Boolean);
    }
    let matchedValue = normalizeAiCompareId_(parsed.matchedValue || parsed.matchedIMEI || parsed.visibleImei || parsed.visibleSerial || "");
    if (matchedValue && visibleIds.indexOf(matchedValue) === -1)
        visibleIds.unshift(matchedValue);
    if (!matchedValue && expected) {
        for (let i = 0; i < visibleIds.length; i++) {
            if (visibleIds[i] === expected) {
                matchedValue = visibleIds[i];
                break;
            }
        }
    }
    visibleIds = visibleIds.filter(function (value, index, list) {
        return value && list.indexOf(value) === index;
    });
    const exactMatch = !!expected && !!matchedValue && matchedValue === expected;
    const embeddedObj = tryParseEmbeddedJsonObject_(rawText);
    let reasonSource = parsed.reason || "";
    if ((!reasonSource || isGenericAiIntroReason_(reasonSource) || isAiReasonPlaceholder_(reasonSource)) && embeddedObj && embeddedObj.reason) {
        reasonSource = embeddedObj.reason;
    }
    let reason = status === "Approved" ? "" : extractCleanAiReason_(reasonSource, "");
    if ((status === "Rejected_Soft" || status === "Rejected_Hard") && !hasUsableAiRejectReason_(reason)) {
        status = "Pending";
        reason = "Gemini đã trả trạng thái từ chối nhưng không kèm lý do cụ thể. Chuyển Admin duyệt tay.";
    }
    let rejectSlots = normalizeRejectSlotsOutputValue_(parsed.rejectSlots || parsed.rejectSlot || "");
    if (!rejectSlots && embeddedObj && embeddedObj.rejectSlots)
        rejectSlots = normalizeRejectSlotsOutputValue_(embeddedObj.rejectSlots);
    if (status !== "Rejected_Soft")
        rejectSlots = "";
    const newVisibleIds = Array.isArray(parsed.newVisibleIds) ? parsed.newVisibleIds.map(normalizeAiCompareId_).filter(Boolean) : [];
    const newMatchedValue = normalizeAiCompareId_(parsed.newMatchedValue || "");
    const newExactMatch = parsed.newExactMatch === true;
    const modelMoiImeiImage = normalizeText_(parsed.modelMoiImeiImage || "");
    const modelCuImage3 = normalizeText_(parsed.modelCuImage3 || "");
    const modelMoiImage3 = normalizeText_(parsed.modelMoiImage3 || "");
    const ecoswapAmount = normalizeOpponentAmount_(parsed.ecoswapAmount || 0);
    const ecoswapTotalAmount = normalizeOpponentAmount_(parsed.ecoswapTotalAmount || 0);
    const tradeInTypeImage4 = normalizeEcoswapTradeInType_(parsed.tradeInTypeImage4 || "");
    const mwgPosAmount = normalizeOpponentAmount_(parsed.mwgPosAmount || 0);
    const priceDifference = Math.max(0, Number(parsed.priceDifference) || 0);
    const pmhAmount = Math.max(0, Number(parsed.pmhAmount) || 0);
    return {
        status: status,
        reason: reason,
        visibleIds: visibleIds,
        matchedValue: matchedValue,
        exactMatch: exactMatch,
        newVisibleIds: newVisibleIds,
        newMatchedValue: newMatchedValue,
        newExactMatch: newExactMatch,
        modelMoiImeiImage: modelMoiImeiImage,
        modelCuImage3: modelCuImage3,
        modelMoiImage3: modelMoiImage3,
        ecoswapAmount: ecoswapAmount,
        ecoswapTotalAmount: ecoswapTotalAmount,
        tradeInTypeImage4: tradeInTypeImage4,
        mwgPosAmount: mwgPosAmount,
        priceDifference: priceDifference,
        pmhAmount: pmhAmount,
        rejectSlots: rejectSlots,
        _rawAiText: rawText ? rawText.toString().slice(0, 1000) : "",
        _manualReview: status === "Pending" && explicitManualPending,
        _aiError: status === "Pending" && !explicitManualPending
    };
}

function makeGeminiPendingReason_(reason) {
    return {
        status: 'Pending',
        reason: normalizeAiReasonForUser_(reason || 'Gemini không trả về kết quả đủ điều kiện tự duyệt. Chuyển Admin duyệt tay.', 'Pending'),
        visibleIds: [],
        matchedValue: '',
        exactMatch: false,
        rejectSlots: "",
        _aiError: true,
        _technicalError: true
    };
}

function makeGemini503RetryPendingResult_(apiAttempts, lastBody) {
    const result = makeGeminiPendingReason_("Gemini tạm thời quá tải (HTTP 503). Hệ thống đang tự thử lại, chưa chuyển Admin duyệt tay.");
    result._geminiHttpCode = 503;
    result._apiAttempts = Math.max(1, Number(apiAttempts) || 1);
    result._backgroundRetryRequired = true;
    result._shortRetryExhausted = true;
    result._rawGeminiError = trimGeminiText_(lastBody || "", 500);
    return result;
}

function buildGeminiGenerationConfig_(modelName, useSchema, jsonMode, maxTokens, schemaProfile) {
    const config = {
        temperature: 0,
        topP: 0.1,
        candidateCount: 1,
        maxOutputTokens: Number(maxTokens) || 4096
    };
    if (jsonMode)
        config.responseMimeType = "application/json";
    if (useSchema)
        config.responseSchema = buildGeminiJsonSchema_(schemaProfile);
    // Gemini 2.5 dùng thinking mặc định. Giới hạn thinking để tránh ăn hết token và làm JSON bị cắt giữa chừng.
    if (/^gemini-2\.5-(?:flash(?:-lite)?|pro)/i.test(String(modelName || ""))) {
        config.thinkingConfig = {
            includeThoughts: false,
            thinkingBudget: 512
        };
    }
    return config;
}

function getGeminiTextPartsFromBody_(body) {
    let data = null;
    try {
        data = JSON.parse(body || "{}");
    }
    catch (e) {
        return [];
    }
    const candidate = data && data.candidates && data.candidates[0] ? data.candidates[0] : null;
    const parts = candidate && candidate.content && Array.isArray(candidate.content.parts)
        ? candidate.content.parts
        : [];
    const finalTexts = [];
    const allTexts = [];
    parts.forEach(function (part) {
        if (!part || typeof part.text !== "string" || !part.text.trim())
            return;
        allTexts.push(part.text.trim());
        if (part.thought !== true)
            finalTexts.push(part.text.trim());
    });
    return finalTexts.length ? finalTexts : allTexts;
}

function parseGeminiResultFromBody_(body, expectedId) {
    const textParts = getGeminiTextPartsFromBody_(body);
    for (let i = textParts.length - 1; i >= 0; i--) {
        const text = textParts[i];
        let parsed = parseAiJsonObjectSafely_(text);
        if (!parsed)
            parsed = parseAiLooseDecisionText_(text);
        if (!parsed)
            parsed = parseGeminiNaturalLanguageFallback_(text, expectedId);
        if (parsed && !isLikelyPromptTemplateAiResult_(parsed))
            return { text: text, parsed: parsed };
    }
    const combined = textParts.join("\n").trim();
    if (combined) {
        let parsed = parseAiJsonObjectSafely_(combined);
        if (!parsed)
            parsed = parseAiLooseDecisionText_(combined);
        if (!parsed)
            parsed = parseGeminiNaturalLanguageFallback_(combined, expectedId);
        if (parsed && !isLikelyPromptTemplateAiResult_(parsed))
            return { text: combined, parsed: parsed };
    }
    return { text: combined, parsed: null };
}

async function callGeminiGenerateContent_(apiKey, modelName, parts, generationConfig) {
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modelName) + ":generateContent?key=" + encodeURIComponent(apiKey);
    const payload = {
        contents: [{ role: "user", parts: parts }],
        generationConfig: generationConfig || buildGeminiGenerationConfig_(modelName, true, true, 4096)
    };
    try {
        const res = await UrlFetchApp.fetch(url, {
            method: "post",
            contentType: "application/json",
            payload: JSON.stringify(payload),
            muteHttpExceptions: true
        });
        return {
            responseCode: res.getResponseCode(),
            body: res.getContentText(),
            error: ""
        };
    }
    catch (e) {
        return {
            responseCode: 0,
            body: "",
            error: e.toString()
        };
    }
}

async function callGeminiWith503ShortRetry_(apiKey, modelName, parts, generationConfig, runtimeOptions) {
    runtimeOptions = runtimeOptions || {};
    const delays = runtimeOptions.skipShortRetry === true
        ? []
        : TCDM_GEMINI_503_SHORT_RETRY_DELAYS_MS.slice();
    let pass = null;
    let attempts = 0;
    for (let i = 0; i <= delays.length; i++) {
        if (i > 0) {
            const jitter = Math.floor(Math.random() * 801) - 400;
            await Utilities.sleep(Math.max(250, delays[i - 1] + jitter));
        }
        pass = await callGeminiGenerateContent_(apiKey, modelName, parts, generationConfig);
        attempts++;
        console.log("GEMINI HTTP ATTEMPT " + attempts +
            " MODEL " + modelName +
            " CODE " + Number(pass && pass.responseCode || 0) +
            (pass && pass.error ? " ERROR " + pass.error : ""));
        if (!pass || Number(pass.responseCode) !== 503) {
            return { pass: pass, attempts: attempts, exhausted503: false };
        }
    }
    return { pass: pass, attempts: attempts, exhausted503: true };
}

function extractGeminiTextFromBody_(body) {
    const parts = getGeminiTextPartsFromBody_(body);
    if (!parts.length)
        return "";
    for (let i = parts.length - 1; i >= 0; i--) {
        if (/\{[\s\S]*["']?status["']?\s*:/.test(parts[i]))
            return parts[i].trim();
    }
    return parts.join("\n").trim();
}

function getGeminiFinishInfo_(body) {
    let data = null;
    try {
        data = JSON.parse(body || '{}');
    }
    catch (e) {
        return 'Không đọc được body Gemini.';
    }
    const candidate = data && data.candidates && data.candidates[0] ? data.candidates[0] : null;
    const finishReason = candidate && candidate.finishReason ? candidate.finishReason : '';
    const blockReason = data && data.promptFeedback && data.promptFeedback.blockReason ? data.promptFeedback.blockReason : '';
    const partsCount = candidate && candidate.content && candidate.content.parts ? candidate.content.parts.length : 0;
    const safety = candidate && candidate.safetyRatings ? candidate.safetyRatings.map(function (r) {
        return (r.category || '') + ':' + (r.probability || '');
    }).join(', ') : '';
    const info = [];
    if (finishReason)
        info.push('finishReason=' + finishReason);
    if (blockReason)
        info.push('blockReason=' + blockReason);
    info.push('parts=' + partsCount);
    if (safety)
        info.push('safety=' + safety);
    return info.join(' | ');
}

async function runGeminiNoSchemaRetry_(apiKey, modelName, originalParts, imei, modelCu, danhSachThuCu, loaiYeuCau, emptyInfo, schemaProfile) {
    // Mọi lần thử lại vẫn dùng nguyên Prompt Admin và nguyên ảnh; chỉ đổi cấu hình kỹ thuật output.
    const retryParts = originalParts.slice();
    const configs = [
        buildGeminiGenerationConfig_(modelName, true, true, 4096, schemaProfile),
        buildGeminiGenerationConfig_(modelName, false, true, 4096, schemaProfile),
        buildGeminiGenerationConfig_(modelName, false, false, 4096, schemaProfile)
    ];
    let lastText = "";
    let lastBody = "";
    let apiAttempts = 0;
    for (let i = 0; i < configs.length; i++) {
        const pass = await callGeminiGenerateContent_(apiKey, modelName, retryParts, configs[i]);
        apiAttempts++;
        lastBody = pass.body || "";
        console.log("GEMINI ADMIN PROMPT RETRY " + (i + 1) + " HTTP " + pass.responseCode + ": " + lastBody);
        // Nếu dịch vụ chuyển sang 503 trong lúc sửa JSON, dừng ngay và đưa hồ sơ vào hàng đợi nền.
        if (Number(pass.responseCode) === 503) {
            return {
                text: lastText,
                parsed: null,
                body: lastBody,
                apiAttempts: apiAttempts,
                exhausted503: true
            };
        }
        if (pass.responseCode !== 200)
            continue;
        const result = parseGeminiResultFromBody_(lastBody, imei);
        lastText = result.text || lastText;
        if (result.parsed && !isLikelyPromptTemplateAiResult_(result.parsed)) {
            return {
                text: result.text,
                parsed: result.parsed,
                body: lastBody,
                apiAttempts: apiAttempts,
                exhausted503: false
            };
        }
    }
    return {
        text: lastText,
        parsed: null,
        body: lastBody,
        apiAttempts: apiAttempts,
        exhausted503: false
    };
}

const AI_TRADE_IN_LIST_REASON_MARKER = "SAN PHAM CO TRONG DANH SACH";

const AI_TRADE_IN_LIST_REJECT_REASON = "Sản phẩm có trong danh sách sản phẩm được phép thu cũ. Thu theo chương trình thường có sẵn trên App POS";

function normalizeTradeInAsciiUpper_(value) {
    let text = value === null || value === undefined ? "" : String(value);
    try {
        text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    }
    catch (e) { }
    return text.toUpperCase().replace(/Đ/g, "D");
}

function normalizeTradeInCapacityUnit_(numberValue, unitValue) {
    const num = Number(numberValue);
    if (!isFinite(num) || num <= 0)
        return "";
    let unit = normalizeTradeInAsciiUpper_(unitValue || "GB").replace(/[^A-Z]/g, "");
    if (unit === "G" || !unit)
        unit = "GB";
    if (unit === "T")
        unit = "TB";
    if (unit !== "GB" && unit !== "TB")
        unit = "GB";
    return String(num) + unit;
}

function parseTradeInStorageSpec_(value) {
    const text = normalizeTradeInAsciiUpper_(value || "")
        .replace(/,/g, ".")
        .replace(/\s+/g, " ")
        .trim();
    if (!text)
        return { ram: "", rom: "", key: "" };
    // Hỗ trợ các dạng thực tế trong sheet: 3G/32G, 3GB/32GB, 8+256G, 8/256, 12-512.
    const pairPattern = /(?:^|[^A-Z0-9])(\d{1,3})\s*(GB|G)?\s*(?:\/|\+|_|-)\s*((?:1[6-9]|[2-9]\d|\d{3,4})|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(TB|T|GB|G)?(?=$|[^A-Z0-9])/i;
    let match = text.match(pairPattern);
    if (match) {
        const ramNumber = Number(match[1]);
        const romNumber = Number(match[3]);
        const romUnitRaw = normalizeTradeInAsciiUpper_(match[4] || "GB").replace(/[^A-Z]/g, "") || "GB";
        const isValidRam = ramNumber >= 1 && ramNumber <= 64;
        const isValidRom = romUnitRaw === "TB" || romUnitRaw === "T"
            ? romNumber >= 1 && romNumber <= 8
            : romNumber >= 16 && romNumber <= 4096;
        if (isValidRam && isValidRom) {
            const ram = normalizeTradeInCapacityUnit_(ramNumber, match[2] || "GB");
            const rom = normalizeTradeInCapacityUnit_(romNumber, match[4] || "GB");
            return { ram: ram, rom: rom, key: ram + "/" + rom };
        }
    }
    // Hỗ trợ dạng RAM 3GB ROM 32GB.
    match = text.match(/RAM\s*:?\s*(\d{1,3})\s*(GB|G).*?ROM\s*:?\s*(\d{1,4})\s*(TB|T|GB|G)/i);
    if (match) {
        const ram = normalizeTradeInCapacityUnit_(match[1], match[2]);
        const rom = normalizeTradeInCapacityUnit_(match[3], match[4]);
        if (ram && rom)
            return { ram: ram, rom: rom, key: ram + "/" + rom };
    }
    // Một số dòng cũ chỉ ghi ROM ở cuối tên, ví dụ _128G.
    match = text.match(/(?:^|[^A-Z0-9])(\d{2,4})\s*(TB|T|GB|G)(?=$|[^A-Z0-9])/i);
    if (match) {
        const rom = normalizeTradeInCapacityUnit_(match[1], match[2]);
        return { ram: "", rom: rom, key: rom ? "*/" + rom : "" };
    }
    return { ram: "", rom: "", key: "" };
}

function removeTradeInStorageFromModel_(value) {
    let text = normalizeTradeInAsciiUpper_(value || "");
    // Bỏ nhóm ngoặc chứa RAM/ROM hoặc cặp dung lượng.
    text = text.replace(/\([^)]*(?:\bRAM\b|\bROM\b|\d{1,3}\s*(?:GB|G)?\s*(?:\/|\+|_|-)\s*\d{1,4}\s*(?:TB|T|GB|G)?)[^)]*\)/gi, " ");
    // Bỏ cặp RAM/ROM nằm ngoài ngoặc: 3G/32G, 3GB/32GB, 8+256G...
    text = text.replace(/(?:^|[^A-Z0-9])\d{1,3}\s*(?:GB|G)?\s*(?:\/|\+|_|-)\s*(?:(?:1[6-9]|[2-9]\d|\d{3,4})\s*(?:GB|G)?|(?:1|2|4|8)\s*(?:TB|T))(?=$|[^A-Z0-9])/gi, " ");
    // Bỏ ROM đơn ở cuối tên: _128G, -64GB. Không đụng vào hậu tố mạng 4G/5G vì số phải >= 16.
    text = text.replace(/(?:_|\s|-)\s*(?:1[6-9]|[2-9]\d|\d{3,4})\s*(?:TB|T|GB|G)\s*$/i, " ");
    return text;
}

function extractTradeInBrand_(value) {
    const text = normalizeTradeInAsciiUpper_(value || "");
    if (!text)
        return "";
    if (/\bSAMSUNG\b|^GALAXY\b/.test(text))
        return "SAMSUNG";
    if (/\bAPPLE\b|^IPHONE\b|^IPAD\b/.test(text))
        return "APPLE";
    if (/\bOPPO\b/.test(text))
        return "OPPO";
    if (/\bVIVO\b/.test(text))
        return "VIVO";
    if (/\bREALME\b/.test(text))
        return "REALME";
    if (/\bXIAOMI\b|\bREDMI\b|\bPOCO\b/.test(text))
        return "XIAOMI";
    if (/\bHONOR\b/.test(text))
        return "HONOR";
    if (/\bHUAWEI\b/.test(text))
        return "HUAWEI";
    if (/\bONEPLUS\b/.test(text))
        return "ONEPLUS";
    if (/\bNOKIA\b/.test(text))
        return "NOKIA";
    if (/\bMOTOROLA\b|^MOTO\b/.test(text))
        return "MOTOROLA";
    if (/\bGOOGLE\b|^PIXEL\b/.test(text))
        return "GOOGLE";
    if (/\bTECNO\b/.test(text))
        return "TECNO";
    if (/\bINFINIX\b/.test(text))
        return "INFINIX";
    if (/\bITEL\b/.test(text))
        return "ITEL";
    if (/\bASUS\b/.test(text))
        return "ASUS";
    if (/\bSONY\b/.test(text))
        return "SONY";
    if (/\bLG\b/.test(text))
        return "LG";
    if (/\bMEIZU\b/.test(text))
        return "MEIZU";
    if (/\bNOTHING\b/.test(text))
        return "NOTHING";
    return "";
}

function getTradeInModelAliases_(value) {
    let text = removeTradeInStorageFromModel_(value)
        .replace(/\bSS\b/g, "SAMSUNG")
        .replace(/[^A-Z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!text)
        return [];
    const aliases = {};
    const addAlias = function (parts) {
        const key = (parts || []).join("").replace(/[^A-Z0-9]/g, "");
        if (key)
            aliases[key] = true;
    };
    let tokens = text.split(" ").filter(Boolean);
    addAlias(tokens);
    // Thêm alias bỏ tiền tố hãng nhưng vẫn giữ các token phân biệt model.
    let work = tokens.slice();
    if (work[0] === "SAMSUNG") {
        work = work.slice(1);
        addAlias(work);
        if (work[0] === "GALAXY")
            addAlias(work.slice(1));
    }
    else if (work[0] === "GALAXY") {
        addAlias(work.slice(1));
    }
    else if (work[0] === "APPLE") {
        addAlias(work.slice(1));
    }
    else if (work[0] === "XIAOMI") {
        work = work.slice(1);
        addAlias(work);
        if (work[0] === "REDMI" || work[0] === "POCO" || work[0] === "MI")
            addAlias(work.slice(1));
    }
    else if (work[0] === "REDMI" || work[0] === "POCO") {
        addAlias(work.slice(1));
    }
    else if (["OPPO", "VIVO", "REALME", "HONOR", "HUAWEI", "ONEPLUS", "NOKIA", "TECNO", "INFINIX", "ITEL", "ASUS", "SONY", "LG", "MEIZU", "NOTHING"].indexOf(work[0]) !== -1) {
        addAlias(work.slice(1));
    }
    else if (work[0] === "MOTOROLA") {
        work = work.slice(1);
        addAlias(work);
        if (work[0] === "MOTO")
            addAlias(work.slice(1));
    }
    else if (work[0] === "MOTO") {
        addAlias(work.slice(1));
    }
    else if (work[0] === "GOOGLE") {
        addAlias(work.slice(1));
    }
    return Object.keys(aliases);
}

function normalizeTradeInReasonMarker_(value) {
    return normalizeTradeInAsciiUpper_(value || "").replace(/\s+/g, " ").trim();
}

function isAiTradeInListHardReject_(aiResult) {
    if (!aiResult || normalizeAiDecisionStatus_(aiResult.status) !== "Rejected_Hard")
        return false;
    const reasonKey = normalizeTradeInReasonMarker_(aiResult.reason || "");
    return reasonKey.indexOf(AI_TRADE_IN_LIST_REASON_MARKER) !== -1;
}

function buildTradeInModelEntry_(modelName, storageValue, rowNumber, sheetName, brandValue) {
    const model = normalizeText_(modelName);
    const storageFromColumn = parseTradeInStorageSpec_(storageValue);
    const storageFromName = parseTradeInStorageSpec_(model);
    const storage = storageFromColumn.key ? storageFromColumn : storageFromName;
    const brand = normalizeText_(brandValue) || extractTradeInBrand_(model);
    return {
        model: model,
        brand: brand,
        brandKey: normalizeTradeInAsciiUpper_(brand || ""),
        storage: normalizeText_(storageValue),
        storageKey: storage.key,
        ram: storage.ram,
        rom: storage.rom,
        aliases: getTradeInModelAliases_(model),
        row: Number(rowNumber) || 0,
        sheetName: sheetName || ""
    };
}

function readCurrentTradeInModelEntries_() {
    try {
        const ss = getSs_();
        const sheet = getTradeInModelSheet_(ss);
        if (!sheet || sheet.getLastRow() < 2)
            return [];
        const lastCol = Math.max(2, sheet.getLastColumn());
        const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (v) {
            return normalizeTradeInAsciiUpper_(v || "").replace(/[^A-Z0-9]+/g, " ").trim();
        });
        const findCol_ = function (keys) {
            for (let i = 0; i < headers.length; i++) {
                const h = headers[i];
                if (!h)
                    continue;
                for (let k = 0; k < keys.length; k++) {
                    if (h === keys[k] || h.indexOf(keys[k]) !== -1)
                        return i;
                }
            }
            return -1;
        };
        // Giữ tương thích sheet hiện tại: A=model, B=storage. Nếu có cột Hãng/Brand thì tự nhận diện.
        let modelIdx = findCol_(["TEN MODEL", "MODEL", "TEN SAN PHAM", "TENSANPHAM", "SAN PHAM"]);
        let storageIdx = findCol_(["BO NHO", "DUNG LUONG", "RAM ROM", "RAMROM", "STORAGE"]);
        let brandIdx = -1;
        for (let hi = 0; hi < headers.length; hi++) {
            const h = headers[hi];
            if (/^HANG(?: |$)/.test(h) || h === "THUONG HIEU" || h === "BRAND" || h.indexOf("THUONG HIEU") !== -1) {
                brandIdx = hi;
                break;
            }
        }
        if (modelIdx < 0)
            modelIdx = 0;
        if (storageIdx < 0)
            storageIdx = 1;
        const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getValues();
        const entries = [];
        const seen = {};
        values.forEach(function (row, index) {
            const modelName = normalizeText_(row[modelIdx]);
            if (!modelName)
                return;
            const storageValue = storageIdx < row.length ? row[storageIdx] : "";
            const brandValue = brandIdx >= 0 && brandIdx < row.length ? row[brandIdx] : "";
            const entry = buildTradeInModelEntry_(modelName, storageValue, index + 2, sheet.getName(), brandValue);
            if (!entry.aliases.length)
                return;
            const dedupeKey = (entry.brandKey || "?") + "#" + entry.aliases.join("|") + "#" + (entry.storageKey || "?");
            if (seen[dedupeKey])
                return;
            seen[dedupeKey] = true;
            entries.push(entry);
        });
        return entries;
    }
    catch (e) {
        console.log("Không đọc được danh sách model thu cũ: " + e.toString());
        return [];
    }
}

function compareTradeInStoragesExact_(targetStorage, listStorage) {
    const target = targetStorage || { ram: "", rom: "", key: "" };
    const current = listStorage || { ram: "", rom: "", key: "" };
    if (!target.key || !current.key)
        return "unknown";
    if (target.rom && current.rom && target.rom !== current.rom)
        return "different";
    if (target.ram && current.ram && target.ram !== current.ram)
        return "different";
    if ((target.ram && !current.ram) || (!target.ram && current.ram))
        return "unknown";
    if ((target.rom && !current.rom) || (!target.rom && current.rom))
        return "unknown";
    return "same";
}

function verifyModelInCurrentTradeInList_(modelCu, modelListOrEntries) {
    const targetAliases = getTradeInModelAliases_(modelCu);
    const targetStorage = parseTradeInStorageSpec_(modelCu);
    const targetBrand = extractTradeInBrand_(modelCu);
    const rawList = Array.isArray(modelListOrEntries) ? modelListOrEntries : [];
    const entries = rawList.map(function (item, index) {
        if (item && typeof item === "object" && Array.isArray(item.aliases))
            return item;
        return buildTradeInModelEntry_(item, "", index + 2, "", "");
    }).filter(function (item) { return item && item.aliases && item.aliases.length; });
    if (!targetAliases.length || !entries.length) {
        return {
            inList: false,
            ambiguous: false,
            matchedModel: "",
            matchedStorage: "",
            matchedBrand: "",
            targetAliases: targetAliases,
            targetStorage: targetStorage.key,
            targetBrand: targetBrand,
            listCount: entries.length,
            reasonCode: !targetAliases.length ? "MISSING_MODEL" : "LIST_UNAVAILABLE",
            verifiable: false
        };
    }
    const aliasCandidates = [];
    entries.forEach(function (current) {
        const aliasMatch = targetAliases.some(function (alias) {
            return current.aliases.indexOf(alias) !== -1;
        });
        if (!aliasMatch)
            return;
        const currentBrand = normalizeText_(current.brand) || extractTradeInBrand_(current.model);
        if (targetBrand && currentBrand && normalizeTradeInAsciiUpper_(targetBrand) !== normalizeTradeInAsciiUpper_(currentBrand))
            return;
        const currentStorage = {
            ram: current.ram || "",
            rom: current.rom || "",
            key: current.storageKey || ""
        };
        const storageCompare = compareTradeInStoragesExact_(targetStorage, currentStorage);
        aliasCandidates.push({ entry: current, brand: currentBrand, storageCompare: storageCompare });
    });
    if (!aliasCandidates.length) {
        return {
            inList: false,
            ambiguous: false,
            matchedModel: "",
            matchedStorage: "",
            matchedBrand: "",
            targetAliases: targetAliases,
            targetStorage: targetStorage.key,
            targetBrand: targetBrand,
            listCount: entries.length,
            verifiable: true
        };
    }
    const exactStorage = aliasCandidates.filter(function (x) { return x.storageCompare === "same"; });
    const unknownStorage = aliasCandidates.filter(function (x) { return x.storageCompare === "unknown"; });
    // Có cùng model nhưng thiếu bộ nhớ ở một phía: không tự Approved/Hard -> Admin.
    if (!targetStorage.key || unknownStorage.length) {
        return {
            inList: false,
            ambiguous: true,
            matchedModel: aliasCandidates[0].entry.model || "",
            matchedStorage: aliasCandidates[0].entry.storageKey || aliasCandidates[0].entry.storage || "",
            matchedBrand: aliasCandidates[0].brand || "",
            targetAliases: targetAliases,
            targetStorage: targetStorage.key,
            targetBrand: targetBrand,
            listCount: entries.length,
            reasonCode: "MISSING_STORAGE",
            verifiable: false
        };
    }
    if (!exactStorage.length) {
        // Cùng dòng model nhưng storage khác hoàn toàn => KHÔNG nằm trong danh sách phiên bản hiện hành.
        return {
            inList: false,
            ambiguous: false,
            matchedModel: "",
            matchedStorage: "",
            matchedBrand: "",
            targetAliases: targetAliases,
            targetStorage: targetStorage.key,
            targetBrand: targetBrand,
            listCount: entries.length,
            verifiable: true
        };
    }
    // Nếu target không có hãng, chỉ tự kết luận khi các candidate exact storage quy về một hãng duy nhất
    // và không có candidate bị thiếu hãng. Nếu không, chuyển Admin để tránh nhầm model trùng tên giữa các hãng.
    if (!targetBrand) {
        const brands = {};
        let hasUnknownBrand = false;
        exactStorage.forEach(function (x) {
            const key = normalizeTradeInAsciiUpper_(x.brand || "");
            if (key)
                brands[key] = true;
            else
                hasUnknownBrand = true;
        });
        const brandKeys = Object.keys(brands);
        if (hasUnknownBrand || brandKeys.length !== 1) {
            return {
                inList: false,
                ambiguous: true,
                matchedModel: exactStorage[0].entry.model || "",
                matchedStorage: exactStorage[0].entry.storageKey || exactStorage[0].entry.storage || "",
                matchedBrand: exactStorage[0].brand || "",
                targetAliases: targetAliases,
                targetStorage: targetStorage.key,
                targetBrand: targetBrand,
                listCount: entries.length,
                reasonCode: "MISSING_BRAND",
                verifiable: false
            };
        }
    }
    else {
        // Target có hãng nhưng candidate exact storage lại không có hãng => không đủ dữ liệu để kết luận tự động.
        const hasBrandlessCandidate = exactStorage.some(function (x) { return !normalizeText_(x.brand); });
        if (hasBrandlessCandidate) {
            return {
                inList: false,
                ambiguous: true,
                matchedModel: exactStorage[0].entry.model || "",
                matchedStorage: exactStorage[0].entry.storageKey || exactStorage[0].entry.storage || "",
                matchedBrand: exactStorage[0].brand || "",
                targetAliases: targetAliases,
                targetStorage: targetStorage.key,
                targetBrand: targetBrand,
                listCount: entries.length,
                reasonCode: "MISSING_BRAND",
                verifiable: false
            };
        }
    }
    const matched = exactStorage[0];
    return {
        inList: true,
        ambiguous: false,
        matchedModel: matched.entry.model,
        matchedStorage: matched.entry.storageKey || matched.entry.storage || "",
        matchedBrand: matched.brand || "",
        matchedRow: matched.entry.row || 0,
        sheetName: matched.entry.sheetName || "",
        targetAliases: targetAliases,
        targetStorage: targetStorage.key,
        targetBrand: targetBrand,
        listCount: entries.length,
        verifiable: true
    };
}

function formatTradeInEntryForAi_(entry) {
    entry = entry || {};
    const parts = [];
    const brand = normalizeText_(entry.brand || extractTradeInBrand_(entry.model));
    if (brand)
        parts.push("Hãng=" + brand);
    if (entry.model)
        parts.push("Model=" + normalizeText_(entry.model));
    const storage = normalizeText_(entry.storageKey || entry.storage || "");
    if (storage)
        parts.push("Bộ nhớ=" + storage);
    return parts.join(" | ");
}

function resolveModelCuBrandForAi_(modelCu, entries) {
    const direct = extractTradeInBrand_(modelCu);
    if (direct)
        return direct;
    const targetAliases = getTradeInModelAliases_(modelCu);
    const targetStorage = parseTradeInStorageSpec_(modelCu);
    if (!targetAliases.length)
        return "";
    const source = Array.isArray(entries) ? entries : readCurrentTradeInModelEntries_();
    const brands = {};
    let hasUnknown = false;
    source.forEach(function (entry) {
        const aliasMatch = targetAliases.some(function (alias) { return entry.aliases.indexOf(alias) !== -1; });
        if (!aliasMatch)
            return;
        const currentStorage = { ram: entry.ram || "", rom: entry.rom || "", key: entry.storageKey || "" };
        if (compareTradeInStoragesExact_(targetStorage, currentStorage) !== "same")
            return;
        const brand = normalizeText_(entry.brand || extractTradeInBrand_(entry.model));
        if (!brand)
            hasUnknown = true;
        else
            brands[normalizeTradeInAsciiUpper_(brand)] = brand;
    });
    const keys = Object.keys(brands);
    return !hasUnknown && keys.length === 1 ? brands[keys[0]] : "";
}

function buildTradeInIncompleteHardRejectReason_(membership, modelCu) {
    const info = membership || {};
    const reasonCode = normalizeText_(info.reasonCode || "");
    const missing = [];
    if (reasonCode === "MISSING_MODEL" || !getTradeInModelAliases_(modelCu).length) {
        missing.push("Tên model cụ thể");
    }
    if (reasonCode === "MISSING_BRAND" || !normalizeText_(info.targetBrand || "")) {
        missing.push("Hãng máy");
    }
    if (reasonCode === "MISSING_STORAGE" || !normalizeText_(info.targetStorage || "")) {
        missing.push("RAM/ROM hoặc dung lượng bộ nhớ");
    }
    const unique = [];
    missing.forEach(function (item) {
        if (unique.indexOf(item) === -1)
            unique.push(item);
    });
    if (!unique.length) {
        unique.push("Hãng máy hoặc RAM/ROM/dung lượng bộ nhớ");
    }
    return "Thông tin model máy cũ chưa đầy đủ " + unique.join(" và ")
        + " nên hệ thống không thể xác định chính xác phiên bản. "
        + "Vui lòng chọn/khai báo đầy đủ Hãng + Model + Bộ nhớ. "
        + "BOT_VTDĐ đã xử lý lúc " + getBotVtddProcessedAtText_() + ".";
}

function applyServerTradeInListGuard_(aiResult, expectedId, modelCu, modelListOrEntries) {
    if (!aiResult)
        return aiResult;
    const aiStatus = normalizeAiDecisionStatus_(aiResult.status);
    const isListReject = isAiTradeInListHardReject_(aiResult);
    // Không can thiệp các lỗi Hard khác như sai model hoặc sai IMEI/SN.
    if (aiStatus !== "Approved" && !isListReject)
        return aiResult;
    const membership = verifyModelInCurrentTradeInList_(modelCu, modelListOrEntries);
    if (!membership.verifiable) {
        // Chỉ giữ Pending nếu toàn bộ danh sách không đọc được (lỗi dữ liệu/hệ thống).
        // Thiếu Hãng / thiếu Bộ nhớ / model rút gọn là lỗi nghiệp vụ => Hard Reject theo rule V453.19.
        if (membership.reasonCode === "LIST_UNAVAILABLE") {
            return {
                status: "Pending",
                reason: "Hệ thống tạm thời không đọc được danh sách thu cũ hiện hành. Hồ sơ được giữ Pending để tránh từ chối sai.",
                visibleIds: Array.isArray(aiResult.visibleIds) ? aiResult.visibleIds : [],
                matchedValue: aiResult.matchedValue || "",
                exactMatch: aiResult.exactMatch === true,
                rejectSlots: "",
                _aiError: false,
                _technicalError: true,
                _tradeInListGuardCorrected: true
            };
        }
        return {
            status: "Rejected_Hard",
            reason: buildTradeInIncompleteHardRejectReason_(membership, modelCu),
            visibleIds: Array.isArray(aiResult.visibleIds) ? aiResult.visibleIds : [],
            matchedValue: aiResult.matchedValue || "",
            exactMatch: aiResult.exactMatch === true,
            rejectSlots: "",
            _aiError: false,
            _technicalError: false,
            _tradeInListGuardCorrected: true,
            _tradeInListIncompleteHardReject: true
        };
    }
    // Server là nguồn quyết định cuối cho điều kiện model có trong danh sách.
    if (membership.inList) {
        return {
            status: "Rejected_Hard",
            reason: AI_TRADE_IN_LIST_REJECT_REASON,
            visibleIds: Array.isArray(aiResult.visibleIds) ? aiResult.visibleIds : [],
            matchedValue: aiResult.matchedValue || "",
            exactMatch: aiResult.exactMatch === true,
            rejectSlots: "",
            _aiError: false,
            _technicalError: false,
            _tradeInListServerVerified: true,
            _tradeInListMatchedModel: membership.matchedModel,
            _tradeInListMatchedStorage: membership.matchedStorage,
            _tradeInListMatchedRow: membership.matchedRow
        };
    }
    if (aiStatus === "Approved")
        return aiResult;
    // Gemini có thể kết luận nhầm "model có trong danh sách" dù model thực tế không tồn tại trong model_cu.
    // Khi server xác nhận KHÔNG có trong model_cu, bỏ kết luận danh sách của Gemini và quay lại đúng thứ tự Prompt: IMEI/SN trước.
    const visibleIds = collectAiVisibleIds_(aiResult);
    const idGuard = validateAiApprovalBeforePin_(aiResult, expectedId);
    if (!idGuard.ok) {
        if (idGuard.status === "Rejected_Hard") {
            return {
                status: "Rejected_Hard",
                reason: idGuard.reason || "IMEI/SN trên ảnh không khớp với IMEI/SN khai báo.",
                visibleIds: visibleIds,
                matchedValue: "",
                exactMatch: false,
                rejectSlots: "",
                _aiError: false,
                _technicalError: false,
                _tradeInListGuardCorrected: true,
                _tradeInListFalsePositiveIgnored: true
            };
        }
        // Không có IMEI/SN đọc được: áp dụng đúng BƯỚC 1 của Prompt thay vì giữ lý do sai về danh sách.
        if (!visibleIds.length) {
            return {
                status: "Rejected_Soft",
                reason: "Không đọc được IMEI/Serial/SN trên hình số 1 hoặc hình số 2.",
                visibleIds: [],
                matchedValue: "",
                exactMatch: false,
                rejectSlots: "1,2",
                _aiError: false,
                _technicalError: false,
                _tradeInListGuardCorrected: true,
                _tradeInListFalsePositiveIgnored: true
            };
        }
        return {
            status: "Pending",
            reason: idGuard.reason || "IMEI/SN chưa đủ điều kiện tự duyệt. Hồ sơ được chuyển Admin duyệt tay.",
            visibleIds: visibleIds,
            matchedValue: aiResult.matchedValue || "",
            exactMatch: false,
            rejectSlots: "",
            _aiError: false,
            _technicalError: false,
            _tradeInListGuardCorrected: true,
            _tradeInListFalsePositiveIgnored: true
        };
    }
    // Server xác nhận model không có trong model_cu và IMEI/SN khớp chính xác -> bỏ false-positive của Gemini.
    return {
        status: "Approved",
        reason: "",
        visibleIds: visibleIds,
        matchedValue: normalizeAiCompareId_(expectedId),
        exactMatch: true,
        newVisibleIds: Array.isArray(aiResult.newVisibleIds) ? aiResult.newVisibleIds : [],
        newMatchedValue: aiResult.newMatchedValue || "",
        newExactMatch: aiResult.newExactMatch === true,
        modelMoiImeiImage: aiResult.modelMoiImeiImage || "",
        rejectSlots: "",
        _aiError: false,
        _technicalError: false,
        _tradeInListGuardCorrected: true,
        _tradeInListFalsePositiveIgnored: true
    };
}

async function evaluateWithGemini(imei, modelCu, base64Images, loaiYeuCau, runtimeOptions) {
    runtimeOptions = runtimeOptions || {};
    const apiKey = normalizeText_(PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY"));
    if (!apiKey)
        return makeGeminiPendingReason_("Chưa cài đặt GEMINI_API_KEY trong Script Properties.");
    const configAI = getAiConfig();
    const flow = normalizeFlowCode_(loaiYeuCau);
    const danhSachThuCuEntries = readCurrentTradeInModelEntries_();
    const danhSachThuCuModels = danhSachThuCuEntries.map(formatTradeInEntryForAi_).filter(Boolean);
    const danhSachThuCu = trimGeminiText_(danhSachThuCuModels.join(" ; "), 12000);
    const hangCu = resolveModelCuBrandForAi_(modelCu, danhSachThuCuEntries);
    const primaryModelName = getGeminiModelName_();
    const fallbackModelName = getGeminiFallbackModelName_();
    const circuitStatus = getGemini503CircuitStatus_();
    const forceFallback = runtimeOptions.forceFallback === true;
    let modelName = (forceFallback || circuitStatus.open) && fallbackModelName !== primaryModelName
        ? fallbackModelName
        : primaryModelName;
    const promptContext = buildAiPromptContext_(Object.assign({}, runtimeOptions.promptContext || {}, {
        imei: imei,
        hangCu: hangCu,
        modelCu: modelCu,
        danhSachThuCu: danhSachThuCu
    }));
    const promptRoute = getAiPromptRoute_(configAI, flow, promptContext.doiThu);
    const rawPrompt = promptRoute.prompt;
    const schemaProfile = promptRoute.schemaProfile;
    if (!rawPrompt || !String(rawPrompt).trim()) {
        return makeGeminiPendingReason_("Chưa cấu hình Prompt AI cho luồng " + promptRoute.label +
            " trên trang Admin. Hệ thống KHÔNG dùng Prompt của luồng khác để thay thế.");
    }
    const promptText = buildGeminiReviewPrompt_(rawPrompt, promptContext);
    const parts = [{ text: promptText }];
    let imageCount = 0;
    (base64Images || []).forEach(function (img) {
        const mimeType = img && img.type ? String(img.type) : "image/jpeg";
        if (!img || !img.data || mimeType.indexOf("image/") !== 0)
            return;
        const base64 = String(img.data).indexOf(",") !== -1 ? String(img.data).split(",")[1] : String(img.data);
        if (!base64)
            return;
        parts.push({ inline_data: { mime_type: mimeType, data: base64 } });
        imageCount++;
    });
    if (!imageCount)
        return makeGeminiPendingReason_("Không có ảnh hợp lệ để Gemini kiểm tra. Chuyển Admin duyệt tay.");
    try {
        let apiAttempts = 0;
        const isPrimaryAttempt = modelName === primaryModelName;
        const firstRuntimeOptions = Object.assign({}, runtimeOptions);
        if (!isPrimaryAttempt)
            firstRuntimeOptions.skipShortRetry = true;
        let firstAttempt = await callGeminiWith503ShortRetry_(apiKey, modelName, parts, buildGeminiGenerationConfig_(modelName, true, true, 4096, schemaProfile), firstRuntimeOptions);
        apiAttempts += Number(firstAttempt.attempts) || 0;
        let firstPass = firstAttempt.pass || { responseCode: 0, body: "", error: "Không nhận được phản hồi Gemini." };
        // HTTP 404/model_not_found: không retry model đang lỗi; chuyển ngay sang model dự phòng.
        // Giữ hồ sơ trong luồng AI nếu fallback hoạt động, chỉ chuyển Admin khi cả fallback cũng không dùng được.
        if (firstPass.responseCode === 404 && isPrimaryAttempt && fallbackModelName && fallbackModelName !== primaryModelName) {
            console.log("GEMINI PRIMARY HTTP 404. FALLBACK: " + primaryModelName + " -> " + fallbackModelName);
            modelName = fallbackModelName;
            const notFoundFallbackAttempt = await callGeminiWith503ShortRetry_(apiKey, modelName, parts, buildGeminiGenerationConfig_(modelName, true, true, 4096, schemaProfile), { skipShortRetry: true });
            apiAttempts += Number(notFoundFallbackAttempt.attempts) || 0;
            firstAttempt = notFoundFallbackAttempt;
            firstPass = notFoundFallbackAttempt.pass || { responseCode: 0, body: "", error: "Không nhận được phản hồi Gemini fallback sau HTTP 404." };
        }
        if (firstAttempt.exhausted503 && isPrimaryAttempt && modelName === primaryModelName) {
            const breaker = noteGeminiPrimary503Exhausted_();
            console.log("GEMINI PRIMARY 503 EXHAUSTED. failures=" + breaker.failures +
                " circuitOpen=" + (breaker.open ? "true" : "false"));
            if (fallbackModelName && fallbackModelName !== primaryModelName) {
                modelName = fallbackModelName;
                const fallbackAttempt = await callGeminiWith503ShortRetry_(apiKey, modelName, parts, buildGeminiGenerationConfig_(modelName, true, true, 4096, schemaProfile), { skipShortRetry: true });
                apiAttempts += Number(fallbackAttempt.attempts) || 0;
                firstAttempt = fallbackAttempt;
                firstPass = fallbackAttempt.pass || { responseCode: 0, body: "", error: "Không nhận được phản hồi Gemini fallback." };
            }
        }
        if (firstAttempt.exhausted503) {
            console.log("GEMINI HTTP 503 SAU RETRY/FALLBACK: " + (firstPass.body || firstPass.error || ""));
            return makeGemini503RetryPendingResult_(apiAttempts, firstPass.body || firstPass.error || "");
        }
        if (isPrimaryAttempt && firstPass.responseCode === 200 && modelName === primaryModelName) {
            noteGeminiPrimary503Recovered_();
        }
        if (firstPass.responseCode !== 200) {
            console.log("LỖI API GEMINI (" + firstPass.responseCode + "): " + (firstPass.body || firstPass.error || ""));
            return makeGeminiPendingReason_(firstPass.responseCode
                ? "Lỗi API Gemini HTTP " + firstPass.responseCode + ". Chuyển Admin duyệt tay."
                : "Lỗi kết nối Gemini: " + (firstPass.error || "Không xác định") + ". Chuyển Admin duyệt tay.");
        }
        let result = parseGeminiResultFromBody_(firstPass.body, imei);
        let textResponse = result.text || "";
        let parsed = result.parsed;
        if (parsed && isLikelyPromptTemplateAiResult_(parsed))
            parsed = null;
        // Gemini có text nhưng JSON lỗi: thử lại kỹ thuật output, vẫn giữ nguyên Prompt Admin và ảnh.
        if (!parsed) {
            const finishInfo = getGeminiFinishInfo_(firstPass.body);
            console.log("GEMINI LẦN 1 CHƯA PARSE ĐƯỢC. " + finishInfo + " RAW: " + textResponse);
            const retry = await runGeminiNoSchemaRetry_(apiKey, modelName, parts, imei, modelCu, danhSachThuCu, loaiYeuCau, finishInfo, schemaProfile);
            apiAttempts += Number(retry && retry.apiAttempts) || 0;
            if (retry && retry.exhausted503) {
                return makeGemini503RetryPendingResult_(apiAttempts, retry.body || "");
            }
            if (retry && retry.parsed) {
                parsed = retry.parsed;
                textResponse = retry.text || textResponse;
            }
        }
        if (!parsed) {
            const rawPreview = trimGeminiText_(textResponse || extractGeminiTextFromBody_(firstPass.body), 220);
            console.log("GEMINI KHÔNG PARSE ĐƯỢC SAU TOÀN BỘ RETRY. RAW: " + rawPreview);
            const pending = makeGeminiPendingReason_(rawPreview
                ? "Gemini trả kết quả không thể đọc được sau khi hệ thống đã thử lại. Nội dung nhận được: " + rawPreview
                : "Gemini không trả nội dung để xử lý. Chuyển Admin duyệt tay.");
            pending._apiAttempts = Math.max(1, apiAttempts);
            return pending;
        }
        let normalizedResult = normalizeGeminiParsedResult_(parsed, textResponse, imei);
        normalizedResult._apiAttempts = Math.max(1, apiAttempts);
        normalizedResult._promptFlow = flow;
        normalizedResult._promptRoute = promptRoute.key;
        normalizedResult._schemaProfile = schemaProfile;
        // V453.60: model máy mới do Code chốt tương đương, không để AI Hard sai vì thiếu tiền tố hãng
        // hoặc ảnh chỉ hiển thị một phần bộ nhớ (ví dụ chỉ có 128GB ROM mà không có RAM).
        normalizedResult = applyNewDeviceModelDecisionGuard_(normalizedResult, promptContext.modelMoi, promptContext.imeiMoi);
        normalizedResult._apiAttempts = Math.max(1, apiAttempts);
        normalizedResult._promptFlow = flow;
        normalizedResult._promptRoute = promptRoute.key;
        normalizedResult._schemaProfile = schemaProfile;
        if (normalizeFlowCode_(loaiYeuCau) === "NgoaiDS") {
            const guarded = applyServerTradeInListGuard_(normalizedResult, imei, modelCu, danhSachThuCuEntries);
            guarded._apiAttempts = Math.max(1, apiAttempts);
            return guarded;
        }
        return normalizedResult;
    }
    catch (e) {
        console.log("LỖI XỬ LÝ AI GEMINI: " + e.toString());
        return makeGeminiPendingReason_("Không đọc được kết quả Gemini: " + e.toString());
    }
}

const CHIENGIA_PMH_DENOMINATIONS = [
    100000,
    150000,
    200000,
    300000,
    400000,
    500000,
    600000,
    700000,
    800000,
    900000,
    1000000,
    1500000,
    2000000
];

function calculateChienGiaPmhAmount_(priceDifference) {
    const diff = Math.max(0, Math.round(Number(priceDifference) || 0));
    if (diff <= 0)
        return 0;
    if (diff <= 100000)
        return 100000;
    if (diff <= 150000)
        return 150000;
    if (diff <= 200000)
        return 200000;
    if (diff <= 300000)
        return 300000;
    if (diff <= 400000)
        return 400000;
    if (diff <= 500000)
        return 500000;
    if (diff <= 600000)
        return 600000;
    if (diff <= 700000)
        return 700000;
    if (diff <= 800000)
        return 800000;
    if (diff <= 900000)
        return 900000;
    if (diff <= 1000000)
        return 1000000;
    if (diff <= 1250000)
        return 1000000;
    if (diff <= 1750000)
        return 1500000;
    return 2000000;
}

function parsePmhAmountFromMenhGia_(menhGia) {
    const raw = normalizeText_(menhGia).toUpperCase();
    if (!raw)
        return 0;
    const first = raw.split(/\s+/)[0].replace(/,/g, ".");
    let m = first.match(/^(\d+(?:\.\d+)?)K$/);
    if (m)
        return Math.round(Number(m[1]) * 1000);
    m = first.match(/^(\d+(?:\.\d+)?)(?:TR|TRIEU|TRIỆU|M)$/);
    if (m)
        return Math.round(Number(m[1]) * 1000000);
    const digits = first.replace(/[^0-9]/g, "");
    return digits ? Number(digits) : 0;
}

function resolveChienGiaPmhMenhGia_(rowData, pmhAmount) {
    const amount = Math.max(0, Math.round(Number(pmhAmount) || 0));
    if (!amount || CHIENGIA_PMH_DENOMINATIONS.indexOf(amount) === -1)
        return "";
    const maps = getEventLookupMapsCached_();
    const isEventShop = isEventRequestFromMaps_(rowData[1], rowData[2], maps);
    const suffix = getPmhFlowSuffix_("ChienGia", isEventShop);
    function findInIndex_(index) {
        const list = index && index.bySuffix && index.bySuffix[suffix] ? index.bySuffix[suffix] : [];
        for (let i = 0; i < list.length; i++) {
            if (parsePmhAmountFromMenhGia_(list[i].menhGia) === amount)
                return list[i].menhGia;
        }
        return "";
    }
    // Đọc cache trước cho nhanh; nếu chưa thấy đúng mệnh giá thì refresh kho đúng 1 lần
    // để tránh Pending giả do sheet PMH vừa được nạp thêm mã.
    let selected = findInIndex_(getPmhFastIndexCached_(false));
    if (selected)
        return selected;
    selected = findInIndex_(getPmhFastIndexCached_(true));
    return selected || "";
}

function haveCommonAiModelAlias_(leftValue, rightValue) {
    const left = getTradeInModelAliases_(leftValue);
    const right = getTradeInModelAliases_(rightValue);
    if (!left.length || !right.length)
        return false;
    for (let i = 0; i < left.length; i++) {
        if (right.indexOf(left[i]) !== -1)
            return true;
    }
    return false;
}

// V453.61 - Chuẩn hóa hậu tố mạng khi so model máy cũ ECOSWAP.
// 4G/5G chỉ được dùng để kết luận KHÁC phiên bản khi CẢ HAI phía cùng ghi rõ.
// Nếu shop chọn không có hậu tố mạng nhưng chứng từ ghi thêm 4G/5G (hoặc ngược lại),
// không được Reject chỉ vì phần hậu tố đó; vẫn phải khớp chính xác phần model còn lại.
function extractAiModelNetworkVariantForGuard_(value) {
    const text = normalizeTradeInAsciiUpper_(removeTradeInStorageFromModel_(value || ''));
    if (!text)
        return '';
    const match = text.match(/(?:^|[^A-Z0-9])(4G|5G|LTE)(?=$|[^A-Z0-9])/i);
    if (!match)
        return '';
    return String(match[1] || '').toUpperCase() === 'LTE' ? '4G' : String(match[1] || '').toUpperCase();
}

function stripAiModelNetworkVariantForGuard_(value) {
    let text = normalizeTradeInAsciiUpper_(removeTradeInStorageFromModel_(value || ''));
    if (!text)
        return '';
    text = text
        .replace(/(?:^|[^A-Z0-9])(?:4G|5G|LTE)(?=$|[^A-Z0-9])/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return text;
}

function isAiOldDeviceModelEquivalentForGuard_(declaredModel, observedModel) {
    const declared = normalizeText_(declaredModel);
    const observed = normalizeText_(observedModel);
    if (!declared || !observed)
        return false;
    const declaredNetwork = extractAiModelNetworkVariantForGuard_(declared);
    const observedNetwork = extractAiModelNetworkVariantForGuard_(observed);
    if (declaredNetwork && observedNetwork && declaredNetwork !== observedNetwork)
        return false;
    const declaredBase = stripAiModelNetworkVariantForGuard_(declared);
    const observedBase = stripAiModelNetworkVariantForGuard_(observed);
    if (!declaredBase || !observedBase)
        return false;
    return haveCommonAiModelAlias_(declaredBase, observedBase);
}

function isAiModelEquivalentForGuard_(declaredModel, observedModel, requireStorageWhenDeclared) {
    const declared = normalizeText_(declaredModel);
    const observed = normalizeText_(observedModel);
    if (!declared || !observed)
        return false;
    // Máy mới phải dùng đúng guard chuyên biệt đã fix ở V453.60:
    // - hỗ trợ Redmi/Xiaomi/Poco alias
    // - hỗ trợ mã Samsung SM-...
    // - chỉ so RAM/ROM thuộc tính thực tế cùng xuất hiện ở hai phía
    // - 4G/5G chỉ bắt buộc giống khi cả hai phía cùng ghi rõ.
    if (requireStorageWhenDeclared) {
        return isNewDeviceModelEquivalentForGuard_(declared, observed);
    }
    // Máy cũ: bộ nhớ đã được đối chiếu ở field/rule riêng, nên so base model ở đây.
    return isAiOldDeviceModelEquivalentForGuard_(declared, observed);
}

function normalizeNewDeviceModelSourceTextForGuard_(value) {
    let text = normalizeTradeInAsciiUpper_(value || "")
        .replace(/[／⁄]/g, "/")
        .replace(/[｜│]/g, "|")
        .replace(/[–—−]/g, "-")
        .replace(/[＋]/g, "+")
        .replace(/[：]/g, ":")
        .replace(/[,，]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!text)
        return "";
    // Bỏ các label thường gặp khi AI đọc từ màn hình "Thông tin điện thoại" hoặc tem hộp.
    // Chỉ bỏ nhãn, không bỏ phần model phía sau.
    text = text
        .replace(/\b(?:TEN\s+SAN\s+PHAM|TEN\s+KIEU\s+THIET\s+BI|TEN\s+THIET\s+BI|THONG\s+TIN\s+DIEN\s+THOAI)\b\s*[:\-]?\s*/gi, " ")
        .replace(/\b(?:PRODUCT\s+NAME|DEVICE\s+NAME|MODEL\s+NAME|MODEL\s+NO|MODEL\s+NUMBER|MODEL)\b\s*[:\-]?\s*/gi, " ")
        .replace(/\bCAPACITY\s*[:\-]?\s*(?=\d)/gi, " ROM ")
        .replace(/\b(?:RAM|ROM|MEMORY|STORAGE|BO\s+NHO)\s*[:：]\s*/gi, function (m) { return m.replace(/[:：]/g, " "); })
        .replace(/\s+/g, " ")
        .trim();
    return text;
}

function buildNewDeviceStorageSpecForGuard_(ramValue, ramUnit, romValue, romUnit) {
    const ramNumber = Number(ramValue);
    const romNumber = Number(romValue);
    const romUnitRaw = normalizeTradeInAsciiUpper_(romUnit || "GB").replace(/[^A-Z]/g, "") || "GB";
    const isValidRam = ramNumber >= 1 && ramNumber <= 64;
    const isValidRom = romUnitRaw === "TB" || romUnitRaw === "T"
        ? romNumber >= 1 && romNumber <= 8
        : romNumber >= 16 && romNumber <= 4096;
    if (!isValidRam || !isValidRom)
        return { ram: "", rom: "", key: "" };
    const ram = normalizeTradeInCapacityUnit_(ramNumber, ramUnit || "GB");
    const rom = normalizeTradeInCapacityUnit_(romNumber, romUnit || "GB");
    return ram && rom ? { ram: ram, rom: rom, key: ram + "/" + rom } : { ram: "", rom: "", key: "" };
}

function parseNewDeviceStorageSpecForGuard_(value) {
    const direct = parseTradeInStorageSpec_(value);
    if (direct && direct.key && direct.ram && direct.rom)
        return direct;
    const text = normalizeNewDeviceModelSourceTextForGuard_(value || "");
    if (!text)
        return direct || { ram: "", rom: "", key: "" };
    // Dạng tem hộp: "16GB RAM 512GB ROM" hoặc "4GB RAM | 128GB ROM".
    let m = text.match(/(?:^|[^A-Z0-9])(\d{1,3})\s*(GB|G)\s*(?:RAM|R)?\b\s*(?:\/|\+|_|-|\||\\|\s+)?\s*(\d{2,4}|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(TB|T|GB|G)\s*(?:ROM|R)?\b(?!\s*RAM\b)/i);
    if (m) {
        const spec = buildNewDeviceStorageSpecForGuard_(m[1], m[2], m[3], m[4]);
        if (spec.key)
            return spec;
    }
    // Dạng mô tả: "RAM 4GB ROM 128GB" / "RAM: 4GB, STORAGE: 128GB".
    m = text.match(/\b(?:RAM|R)\s*:?[ ]*(\d{1,3})\s*(GB|G).*?\b(?:ROM|R|STORAGE|MEMORY|BO\s+NHO)\s*:?[ ]*(\d{2,4}|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(TB|T|GB|G)/i);
    if (m) {
        const spec = buildNewDeviceStorageSpecForGuard_(m[1], m[2], m[3], m[4]);
        if (spec.key)
            return spec;
    }
    // Dạng máy mới hay gặp: 4+128GB, 4/128, 4-128GB, 4_128GB, 4GB | 128GB, 4GB - 128GB.
    m = text.match(/(?:^|[^A-Z0-9])(\d{1,3})\s*(GB|G)?\s*(?:\/|\+|_|-|\||\\)\s*((?:1[6-9]|[2-9]\d|\d{3,4})|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(TB|T|GB|G)?(?=$|[^A-Z0-9])/i);
    if (m) {
        const spec = buildNewDeviceStorageSpecForGuard_(m[1], m[2] || "GB", m[3], m[4] || "GB");
        if (spec.key)
            return spec;
    }
    // Dạng chỉ ngăn bằng khoảng trắng nhưng có đơn vị rõ: "4GB 128GB".
    m = text.match(/(?:^|[^A-Z0-9])(\d{1,3})\s*(GB|G)\s+((?:1[6-9]|[2-9]\d|\d{3,4})|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(TB|T|GB|G)(?=$|[^A-Z0-9])/i);
    if (m) {
        const spec = buildNewDeviceStorageSpecForGuard_(m[1], m[2], m[3], m[4]);
        if (spec.key)
            return spec;
    }
    // V453.60 - Ảnh có thể chỉ hiện một phần bộ nhớ.
    // "128GB ROM" / "ROM 128GB" => chỉ biết ROM, không được tự suy RAM.
    m = text.match(/(?:^|[^A-Z0-9])((?:1[6-9]|[2-9]\d|\d{3,4})|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(TB|T|GB|G)\s*(?:ROM|STORAGE|MEMORY|BO\s+NHO)\b/i)
        || text.match(/\b(?:ROM|STORAGE|MEMORY|BO\s+NHO)\s*:?[ ]*((?:1[6-9]|[2-9]\d|\d{3,4})|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(TB|T|GB|G)\b/i);
    if (m) {
        const rom = normalizeTradeInCapacityUnit_(m[1], m[2]);
        if (rom)
            return { ram: "", rom: rom, key: "*/" + rom };
    }
    // "4GB RAM" / "RAM 4GB" => chỉ biết RAM, không được tự suy ROM.
    m = text.match(/(?:^|[^A-Z0-9])(\d{1,3})\s*(GB|G)\s*RAM\b/i)
        || text.match(/\bRAM\s*:?[ ]*(\d{1,3})\s*(GB|G)\b/i);
    if (m) {
        const ram = normalizeTradeInCapacityUnit_(m[1], m[2]);
        if (ram && Number(m[1]) <= 64)
            return { ram: ram, rom: "", key: ram + "/*" };
    }
    return direct || { ram: "", rom: "", key: "" };
}

function removeNewDeviceStorageForGuard_(value) {
    let text = normalizeNewDeviceModelSourceTextForGuard_(value || "");
    if (!text)
        return "";
    // Dạng tem hộp: 16GB RAM 512GB ROM / 4GB RAM | 128GB ROM.
    text = text.replace(/(?:^|[^A-Z0-9])\d{1,3}\s*(?:GB|G)\s*(?:RAM|R)?\b\s*(?:\/|\+|_|-|\||\\|\s+)?\s*(?:\d{2,4}|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(?:TB|T|GB|G)\s*(?:ROM|R)?\b(?!\s*RAM\b)/gi, " ");
    // Dạng mô tả: RAM 4GB ROM 128GB / RAM:4GB STORAGE:128GB.
    text = text.replace(/\b(?:RAM|R)\s*:?\s*\d{1,3}\s*(?:GB|G).*?\b(?:ROM|R|STORAGE|MEMORY|BO\s+NHO)\s*:?\s*(?:\d{2,4}|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(?:TB|T|GB|G)/gi, " ");
    // Dạng cặp dung lượng: 4+128GB, 4/128, 4-128GB, 4_128GB, 4GB | 128GB.
    text = text.replace(/(?:^|[^A-Z0-9])\d{1,3}\s*(?:GB|G)?\s*(?:\/|\+|_|-|\||\\)\s*(?:(?:1[6-9]|[2-9]\d|\d{3,4})\s*(?:TB|T|GB|G)?|(?:1|2|4|8)\s*(?:TB|T))(?=$|[^A-Z0-9])/gi, " ");
    // Dạng 4GB 128GB.
    text = text.replace(/(?:^|[^A-Z0-9])\d{1,3}\s*(?:GB|G)\s+(?:(?:1[6-9]|[2-9]\d|\d{3,4})\s*(?:TB|T|GB|G)|(?:1|2|4|8)\s*(?:TB|T))(?=$|[^A-Z0-9])/gi, " ");
    // V453.60 - Bỏ bộ nhớ từng phần để alias model không bị dính "128GBROM" / "4GBRAM".
    text = text.replace(/(?:^|[^A-Z0-9])(?:1[6-9]|[2-9]\d|\d{3,4}|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(?:TB|T|GB|G)\s*(?:ROM|STORAGE|MEMORY|BO\s+NHO)\b/gi, " ");
    text = text.replace(/\b(?:ROM|STORAGE|MEMORY|BO\s+NHO)\s*:?\s*(?:1[6-9]|[2-9]\d|\d{3,4}|(?:1|2|4|8)(?=\s*(?:TB|T)))\s*(?:TB|T|GB|G)\b/gi, " ");
    text = text.replace(/(?:^|[^A-Z0-9])\d{1,3}\s*(?:GB|G)\s*RAM\b/gi, " ");
    text = text.replace(/\bRAM\s*:?\s*\d{1,3}\s*(?:GB|G)\b/gi, " ");
    // Capacity đơn ở cuối tên ảnh, ví dụ "Redmi Note 17 128GB".
    text = text.replace(/(?:^|[^A-Z0-9])(?:1[6-9]|[2-9]\d|\d{3,4})\s*(?:TB|T|GB|G)\s*$/i, " ");
    return removeTradeInStorageFromModel_(text);
}

function areNewDeviceStorageSpecsCompatibleForGuard_(declaredSpec, observedSpec) {
    const declared = declaredSpec || { ram: "", rom: "", key: "" };
    const observed = observedSpec || { ram: "", rom: "", key: "" };
    if (!declared.key || !observed.key)
        return true;
    let compared = false;
    if (declared.ram && observed.ram) {
        compared = true;
        if (declared.ram !== observed.ram)
            return false;
    }
    if (declared.rom && observed.rom) {
        compared = true;
        if (declared.rom !== observed.rom)
            return false;
    }
    // Chỉ có thể kết luận sai khi có cùng thuộc tính để đối chiếu và giá trị khác.
    // Nếu ảnh chỉ hiện ROM thì không yêu cầu RAM; ảnh chỉ hiện RAM thì không yêu cầu ROM.
    return compared;
}

function extractNewDeviceNetworkVariantForGuard_(value) {
    const text = normalizeTradeInAsciiUpper_(removeNewDeviceStorageForGuard_(value));
    const m = text.match(/(?:^|[^A-Z0-9])(4G|5G)(?=$|[^A-Z0-9])/i);
    return m ? String(m[1]).toUpperCase() : "";
}

function stripTrailingNewDeviceColorForGuard_(value, stripNetwork) {
    let text = normalizeNewDeviceModelSourceTextForGuard_(value || "");
    if (!text)
        return "";
    const colorWords = {
        BLACK: 1, WHITE: 1, BLUE: 1, GREEN: 1, RED: 1, PINK: 1, PURPLE: 1, GOLD: 1, SILVER: 1, GREY: 1, GRAY: 1,
        ORANGE: 1, YELLOW: 1, BROWN: 1, BEIGE: 1, CREAM: 1, MINT: 1, NAVY: 1, TEAL: 1, CORAL: 1, LAVENDER: 1,
        GRAPHITE: 1, MIDNIGHT: 1, STARLIGHT: 1, NATURAL: 1, DESERT: 1, TITANIUM: 1, JADE: 1
    };
    const storage = parseNewDeviceStorageSpecForGuard_(text);
    let noStorage = removeNewDeviceStorageForGuard_(text)
        .replace(/[^A-Za-z0-9]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    let tokens = noStorage.split(" ").filter(Boolean).filter(function (token) {
        const upper = String(token || "").toUpperCase();
        if (colorWords[upper])
            return false;
        if (stripNetwork && (upper === "4G" || upper === "5G"))
            return false;
        return true;
    });
    let base = tokens.join(" ");
    if (storage && storage.key) {
        if (storage.ram && storage.rom)
            base += " " + storage.ram + "/" + storage.rom;
        else if (storage.rom)
            base += " " + storage.rom;
    }
    return base.trim();
}

function getSamsungNewDeviceCodeAliasesForGuard_(value) {
    const text = normalizeTradeInAsciiUpper_(value || "");
    if (!text)
        return [];
    const aliases = {};
    const addAlias = function (v) {
        const key = String(v || "").replace(/[^A-Z0-9]/g, "");
        if (key)
            aliases[key] = true;
    };
    // Ví dụ: SM-A175F/DS => Galaxy A17, SM-A155F => Galaxy A15.
    // Chỉ dùng cho dòng Samsung A/M/F, vì các dòng S/Z cần bảng mapping riêng.
    const re = /\bSM\s*[-_ ]?\s*([AMF])\s*0?(\d{2})\d{1,2}[A-Z0-9]*(?:\s*\/\s*DS)?\b/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const model = String(m[1] || "") + String(m[2] || "");
        addAlias(model);
        addAlias("GALAXY" + model);
    }
    return Object.keys(aliases);
}

function getNewDeviceModelAliasesForGuard_(value) {
    const aliases = {};
    const source = normalizeNewDeviceModelSourceTextForGuard_(value || "");
    const addList = function (list) {
        (list || []).forEach(function (item) {
            const key = String(item || "").replace(/[^A-Z0-9]/g, "");
            if (key)
                aliases[key] = true;
        });
    };
    addList(getTradeInModelAliases_(value));
    addList(getTradeInModelAliases_(source));
    // Bổ sung alias sau khi bỏ các kiểu dung lượng của máy mới như "4GB | 128GB", "4GB - 128GB", label Model/Tên sản phẩm...
    addList(getTradeInModelAliases_(removeNewDeviceStorageForGuard_(source)));
    addList(getSamsungNewDeviceCodeAliasesForGuard_(source || value));
    return Object.keys(aliases);
}

function haveCommonNewDeviceModelAliasForGuard_(leftValue, rightValue) {
    const left = getNewDeviceModelAliasesForGuard_(leftValue);
    const right = getNewDeviceModelAliasesForGuard_(rightValue);
    if (!left.length || !right.length)
        return false;
    for (let i = 0; i < left.length; i++) {
        if (right.indexOf(left[i]) !== -1)
            return true;
    }
    return false;
}

function isNewDeviceModelEquivalentForGuard_(declaredModel, observedModel) {
    const declaredRaw = normalizeText_(declaredModel);
    const observedRaw = normalizeText_(observedModel);
    if (!declaredRaw || !observedRaw)
        return false;
    // 4G/5G: nếu CẢ HAI phía đều ghi rõ thì phải giống nhau.
    // Nếu tem/màn hình không in 4G/5G thì không coi việc thiếu hậu tố mạng là sai model.
    const declaredNetwork = extractNewDeviceNetworkVariantForGuard_(declaredRaw);
    const observedNetwork = extractNewDeviceNetworkVariantForGuard_(observedRaw);
    if (declaredNetwork && observedNetwork && declaredNetwork !== observedNetwork)
        return false;
    const declared = stripTrailingNewDeviceColorForGuard_(declaredRaw, true);
    const observed = stripTrailingNewDeviceColorForGuard_(observedRaw, true);
    if (!haveCommonNewDeviceModelAliasForGuard_(declared, observed))
        return false;
    const declaredStorage = parseNewDeviceStorageSpecForGuard_(declaredRaw);
    const observedStorage = parseNewDeviceStorageSpecForGuard_(observedRaw);
    // Nếu ảnh/tem/màn hình máy mới có hiển thị RAM/ROM thì bắt buộc khớp.
    // Nếu ảnh chỉ hiển thị model code như SM-A175F/DS hoặc tên máy không có dung lượng,
    // không Reject chỉ vì thiếu RAM/ROM trên ảnh.
    if (declaredStorage && declaredStorage.key && observedStorage && observedStorage.key) {
        if (!areNewDeviceStorageSpecsCompatibleForGuard_(declaredStorage, observedStorage))
            return false;
    }
    return true;
}

// V453.60: Chốt server cho model máy mới để tránh AI từ chối sai chỉ vì cách ghi khác nhau.
// Ví dụ: "XIAOMI REDMI NOTE 17 (4+128G)" = "Redmi Note 17 128GB ROM".
// Thuộc tính nào ảnh KHÔNG hiển thị (RAM/ROM/4G-5G/hãng tiền tố) thì không được tự coi là sai;
// thuộc tính nào CẢ HAI bên cùng hiển thị thì phải khớp đúng.
function isNewDeviceModelOnlyHardRejectReason_(reason) {
    const s = normalizeTradeInAsciiUpper_(reason || "")
        .replace(/\s+/g, " ")
        .trim();
    if (!s)
        return false;
    const mentionsNewModel = /MODEL MAY MOI/.test(s) && /(ANH IMEI MAY MOI|THE HIEN|KHONG KHOP)/.test(s);
    if (!mentionsNewModel)
        return false;
    // Nếu reason còn nêu một lỗi cứng khác thì tuyệt đối không tự sửa trạng thái.
    if (/IMEI MAY MOI SHOP (NHAP|KHAI BAO).*(KHONG KHOP|KHAC)/.test(s))
        return false;
    if (/IMEI\/SN KHAI BAO.*KHONG KHOP|MODEL MAY CU.*KHONG KHOP/.test(s))
        return false;
    if (/SAN PHAM CO TRONG DANH SACH|GIA THU|TONG CONG|LOAI THU VAO|ECOSWAP.*KHONG KHOP|MWG_APP.*KHONG KHOP/.test(s))
        return false;
    return true;
}

function applyNewDeviceModelDecisionGuard_(aiResult, declaredModelMoi, expectedNewImei) {
    if (!aiResult || typeof aiResult !== 'object')
        return aiResult;
    const status = normalizeAiDecisionStatus_(aiResult.status);
    if (status !== 'Rejected_Hard')
        return aiResult;
    if (!isNewDeviceModelOnlyHardRejectReason_(aiResult.reason || ''))
        return aiResult;
    const declared = normalizeText_(declaredModelMoi || '');
    const observed = normalizeText_(aiResult.modelMoiImeiImage || '');
    if (!declared || !observed)
        return aiResult;
    if (!isNewDeviceModelEquivalentForGuard_(declared, observed))
        return aiResult;
    // Code xác định model tương đương: bỏ Hard false-positive để pipeline chạy các guard thật phía sau.
    // Nếu AI chưa đọc IMEI máy mới thì validateNewImeiApprovalBeforePin_ sẽ chặn Soft/Pending;
    // nếu đã đọc sai IMEI thì guard IMEI sẽ Hard. Vì vậy sửa thành Approved ở đây không thể cấp PIN bỏ qua guard.
    const corrected = Object.assign({}, aiResult);
    corrected.status = 'Approved';
    corrected.reason = '';
    corrected.rejectSlots = '';
    corrected._newDeviceModelGuardCorrected = true;
    corrected._newDeviceModelOriginalStatus = status;
    corrected._newDeviceModelOriginalReason = normalizeText_(aiResult.reason || '');
    // Nếu AI đã đọc đúng IMEI nhưng cờ newExactMatch bị false do dừng ở bước model, Code tự đồng bộ lại cờ.
    const expected = normalizeAiCompareId_(expectedNewImei || '');
    if (expected) {
        const newVisible = Array.isArray(corrected.newVisibleIds)
            ? corrected.newVisibleIds.map(normalizeAiCompareId_).filter(Boolean)
            : [];
        const newMatched = normalizeAiCompareId_(corrected.newMatchedValue || '');
        if (newMatched === expected || newVisible.indexOf(expected) !== -1) {
            corrected.newMatchedValue = corrected.newMatchedValue || expectedNewImei;
            corrected.newExactMatch = true;
            if (newVisible.indexOf(expected) === -1) {
                corrected.newVisibleIds = (Array.isArray(corrected.newVisibleIds) ? corrected.newVisibleIds.slice() : []);
                corrected.newVisibleIds.push(expectedNewImei);
            }
        }
    }
    return corrected;
}

function validateChienGiaAiPricingBeforePin_(aiResult, rowData, loaiYeuCau) {
    if (normalizeFlowCode_(loaiYeuCau) !== "ChienGia")
        return { ok: true, selectedMenhGia: "" };
    const competitor = normalizeChienGiaCompetitor_(rowData[21]);
    // Các đối thủ CPS/FPT/Viettel/Khác vẫn dùng Prompt Chiến giá thường và flow cấp PMH cũ.
    if (competitor !== "ECOSWAP")
        return { ok: true, selectedMenhGia: "" };
    // ECOSWAP bắt buộc đúng route/schema riêng. Không cho Prompt Chiến giá cũ tự Approved.
    if (!aiResult || aiResult._promptRoute !== "ChienGiaEcoswap" || aiResult._schemaProfile !== "ChienGiaEcoswap") {
        return {
            ok: false,
            reason: "Hồ sơ ECOSWAP không được xử lý bằng đúng Prompt AI Chiến giá ECOSWAP 18 field. Hệ thống giữ Pending để tránh cấp PMH sai."
        };
    }
    const declaredModelCu = normalizeText_(rowData[16]);
    const declaredModelMoi = normalizeText_(rowData[17]);
    const aiModelCu = normalizeText_(aiResult.modelCuImage3);
    const aiModelMoi = normalizeText_(aiResult.modelMoiImage3);
    if (!aiModelCu) {
        return {
            ok: false,
            reason: "AI chưa đọc được model máy cũ trên chứng từ ECOSWAP để Code kiểm tra lần cuối. Chuyển Admin kiểm tra."
        };
    }
    if (!isAiModelEquivalentForGuard_(declaredModelCu, aiModelCu, false)) {
        return {
            ok: false,
            decisionStatus: "Rejected_Hard",
            reason: "Model máy cũ AI đọc trên chứng từ ECOSWAP là " + aiModelCu + ", không khớp model máy cũ shop chọn " + declaredModelCu + ". BOT_VTDĐ đã xử lý lúc " + getBotVtddProcessedAtText_() + "."
        };
    }
    if (!aiModelMoi) {
        return {
            ok: false,
            reason: "AI chưa đọc được model máy mới trên chứng từ ECOSWAP để Code kiểm tra lần cuối. Chuyển Admin kiểm tra."
        };
    }
    if (!isAiModelEquivalentForGuard_(declaredModelMoi, aiModelMoi, true)) {
        return {
            ok: false,
            decisionStatus: "Rejected_Hard",
            reason: "Model máy mới AI đọc trên chứng từ ECOSWAP là " + aiModelMoi + ", không khớp model máy mới shop chọn " + declaredModelMoi + ". BOT_VTDĐ đã xử lý lúc " + getBotVtddProcessedAtText_() + "."
        };
    }
    const declaredType = normalizeEcoswapTradeInType_(rowData[22]);
    const declaredAmount = normalizeOpponentAmountFromSheet_(rowData[23]);
    // V453.23:
    // - ecoAmount = GIÁ THU GỐC ECOSWAP, dùng để chiến giá/cấp PMH.
    // - ecoTotalAmount = TỔNG CỘNG ECOSWAP, chỉ dùng để đối chiếu số tiền shop nhập.
    // - posAmount = GIÁ THU CŨ CỦA BẠN trên MWG_APP POS, dùng để chiến giá/cấp PMH.
    const ecoAmount = normalizeOpponentAmount_(aiResult.ecoswapAmount);
    const ecoTotalAmount = normalizeOpponentAmount_(aiResult.ecoswapTotalAmount);
    const posAmount = normalizeOpponentAmount_(aiResult.mwgPosAmount);
    const aiType = normalizeEcoswapTradeInType_(aiResult.tradeInTypeImage4);
    if (!declaredType || !declaredAmount || !ecoAmount || !ecoTotalAmount || !posAmount) {
        return { ok: false, reason: "AI chưa trả đủ dữ liệu Loại thu vào / Giá thu gốc ECOSWAP / Tổng cộng ECOSWAP / Giá thu cũ MWG_APP POS để Code kiểm tra lần cuối." };
    }
    if (aiType !== declaredType) {
        return { ok: false, reason: "Kết quả AI chưa đồng nhất Loại thu vào với dữ liệu hồ sơ. Chuyển Admin kiểm tra." };
    }
    // Số tiền shop nhập vẫn đối chiếu với TỔNG CỘNG ECOSWAP như flow hiện tại.
    // Tuyệt đối không dùng Tổng cộng ECOSWAP để tính chênh lệch PMH.
    if (ecoTotalAmount !== declaredAmount) {
        return {
            ok: false,
            decisionStatus: "Rejected_Hard",
            reason: "Số tiền ECOSWAP shop nhập không khớp Tổng cộng thực tế trên chứng từ ECOSWAP hình số 3. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY."
        };
    }
    // Chênh lệch PMH CHỈ dùng hai giá thu gốc. Không tính trợ giá hãng/đại lý của ECOSWAP.
    const difference = ecoAmount - posAmount;
    if (difference <= 0) {
        return { ok: false, reason: "Giá thu gốc ECOSWAP không cao hơn Giá thu cũ MWG_APP POS nên không đủ điều kiện cấp PMH." };
    }
    const expectedPmhAmount = calculateChienGiaPmhAmount_(difference);
    if (Number(aiResult.priceDifference) !== difference) {
        return { ok: false, reason: "AI tính chênh lệch chưa khớp với Code. Hồ sơ tiếp tục chờ Admin kiểm tra." };
    }
    // pmhAmount AI chỉ là dữ liệu tham khảo. Code là nguồn quyết định cuối cùng để tránh
    // Prompt cũ làm tròn ra mệnh giá không tồn tại (250K, 1.200K...) hoặc làm tròn khác rule.
    // Code luôn map chênh lệch về đúng một trong các mệnh giá được phép.
    const selectedMenhGia = resolveChienGiaPmhMenhGia_(rowData, expectedPmhAmount);
    if (!selectedMenhGia) {
        return { ok: false, reason: "Không tìm thấy PMH Chiến giá đúng mệnh giá " + expectedPmhAmount + " trong kho PMH hiện tại." };
    }
    return {
        ok: true,
        selectedMenhGia: selectedMenhGia,
        priceDifference: difference,
        pmhAmount: expectedPmhAmount
    };
}

const AI_PROMPT_PROPERTY_CHUNK_SIZE = 2400;

const AI_PROMPT_PROPERTY_CHUNK_SUFFIX = "_PART_";

const AI_PROMPT_PROPERTY_COUNT_SUFFIX = "_PART_COUNT";

function clearAiPromptPropertyParts_(baseKey) {
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    const prefix = baseKey + AI_PROMPT_PROPERTY_CHUNK_SUFFIX;
    Object.keys(all).forEach(function (key) {
        if (key.indexOf(prefix) === 0 || key === baseKey + AI_PROMPT_PROPERTY_COUNT_SUFFIX) {
            props.deleteProperty(key);
        }
    });
}

function writeAiPromptProperty_(baseKey, value) {
    const props = PropertiesService.getScriptProperties();
    const text = value === null || value === undefined ? "" : String(value);
    props.deleteProperty(baseKey);
    clearAiPromptPropertyParts_(baseKey);
    if (text.length <= AI_PROMPT_PROPERTY_CHUNK_SIZE) {
        props.setProperty(baseKey, text);
        return;
    }
    const count = Math.ceil(text.length / AI_PROMPT_PROPERTY_CHUNK_SIZE);
    const values = {};
    for (let i = 0; i < count; i++) {
        values[baseKey + AI_PROMPT_PROPERTY_CHUNK_SUFFIX + i] =
            text.slice(i * AI_PROMPT_PROPERTY_CHUNK_SIZE, (i + 1) * AI_PROMPT_PROPERTY_CHUNK_SIZE);
    }
    values[baseKey + AI_PROMPT_PROPERTY_COUNT_SUFFIX] = String(count);
    props.setProperties(values, false);
}

function readAiPromptProperty_(baseKey) {
    const props = PropertiesService.getScriptProperties();
    const direct = props.getProperty(baseKey);
    if (direct !== null)
        return direct;
    const count = Number(props.getProperty(baseKey + AI_PROMPT_PROPERTY_COUNT_SUFFIX) || 0);
    if (!count || count < 1 || count > 100)
        return "";
    let text = "";
    for (let i = 0; i < count; i++) {
        const part = props.getProperty(baseKey + AI_PROMPT_PROPERTY_CHUNK_SUFFIX + i);
        if (part === null)
            return "";
        text += part;
    }
    return text;
}

// V453.31: model máy mới chuẩn hóa tem hộp / màu / 4G-5G / RAM-ROM.
const AI_BUNDLED_NGOAIDS_PROMPT_VERSION = "453.24";

const AI_BUNDLED_NGOAIDS_PROMPT = "Bạn là chuyên gia kiểm định điện thoại thu cũ đổi mới.\n\nNHIỆM VỤ:\nPhân tích toàn bộ hình ảnh hồ sơ MÁY NGOÀI DANH SÁCH để quyết định một trong ba trạng thái:\n\n* Approved\n* Rejected_Soft\n* Rejected_Hard\n\nTHÔNG TIN NHÂN VIÊN / HỆ THỐNG KHAI BÁO:\n\n* IMEI/Serial máy cũ cần khớp: {{IMEI}}\n* IMEI máy mới cần khớp ảnh IMEI máy mới: {{IMEI_MOI}}\n* Model máy mới shop chọn cần khớp ảnh IMEI máy mới: {{MODEL_MOI}}\n* Hãng máy cũ hệ thống xác định được: {{HANG_CU}}\n* Tên model máy cũ khai báo: {{MODEL_CU}}\n\nDANH SÁCH CÁC PHIÊN BẢN MÁY THU CŨ HIỆN HÀNH:\n[{{DANH_SACH_THU_CU}}]\n\nLƯU Ý VỀ DANH SÁCH THU CŨ:\n* Mỗi phần tử có thể chứa Hãng + Model + Bộ nhớ/RAM-ROM.\n* Khi kiểm tra máy có nằm trong danh sách thu cũ hay không, phải xét ĐÚNG PHIÊN BẢN, không chỉ xét tên dòng máy.\n* RAM/ROM hoặc dung lượng KHÔNG được bỏ qua ở bước kiểm tra danh sách thu cũ.\n* Ví dụ Galaxy A05 4GB/64GB và Galaxy A05 4GB/128GB là HAI phiên bản khác nhau khi kiểm tra danh sách thu cũ.\n\n==================================================\nNGUYÊN TẮC QUAN TRỌNG NHẤT\n==================================================\n\n* Trước tiên phải đọc TẤT CẢ chuỗi IMEI, Serial hoặc SN thực tế nhìn thấy trên toàn bộ ảnh.\n* Tuyệt đối không được tự đoán IMEI, Serial, SN, hãng hoặc tên model dựa theo thông tin nhân viên khai báo.\n* Tuyệt đối không được suy đoán tên model dựa vào kiểu dáng, cụm camera, logo, màu sắc hoặc hãng máy.\n* Đối với MÁY CŨ, chỉ sử dụng tên model được hiển thị rõ bằng chữ trên màn hình thiết bị ở hình số 1 hoặc hình số 2.\n* Đối với MÁY MỚI, chỉ sử dụng tên model được hiển thị rõ bằng chữ trên ảnh IMEI máy mới cuối hồ sơ.\n* Chuẩn hóa IMEI/Serial/SN bằng cách bỏ khoảng trắng, dấu chấm và dấu gạch ngang trước khi so khớp.\n* Không được bỏ qua một cổng kiểm tra để đi đến Approved.\n* Nếu thiếu Hãng máy cũ hoặc thiếu RAM/ROM/dung lượng cần thiết để xác định đúng phiên bản thì KHÔNG chuyển Admin: phải Rejected_Hard và reason phải nói rõ chính xác thông tin nào đang thiếu.\n* Không được Approved khi tên model khai báo quá rút gọn làm không xác định được Hãng hoặc phiên bản bộ nhớ.\n\n==================================================\nCỔNG KIỂM TRA BẮT BUỘC HÌNH SỐ 1 VÀ HÌNH SỐ 2\n==================================================\n\nBƯỚC 1 — KIỂM TRA THÔNG TIN NHÌN THẤY\n\nÍt nhất một trong hai hình số 1 hoặc hình số 2 phải hiển thị rõ đồng thời:\n1. Tên model máy cụ thể.\n2. IMEI/Serial/SN của chính thiết bị đó.\n\nTên model phải là tên dòng máy cụ thể, ví dụ \"iPhone 12 Pro Max\", không được chỉ là \"iPhone\", \"Apple\", \"Samsung\", \"OPPO\" hoặc tên hãng chung chung.\n\nNếu không đọc được IMEI/Serial/SN trên cả hình số 1 và hình số 2:\n* status = \"Rejected_Soft\"\n* reason = \"Không đọc được IMEI/Serial/SN trên hình số 1 hoặc hình số 2. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* visibleIds = []\n* matchedValue = \"\"\n* exactMatch = false\n* rejectSlots = \"1,2\"\n* Dừng kiểm tra.\n\nNếu không đọc được tên model cụ thể trên cả hình số 1 và hình số 2:\n* status = \"Rejected_Soft\"\n* reason = \"Không đọc được tên model máy trên hình số 1 hoặc hình số 2. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* matchedValue = \"\"\n* exactMatch = false\n* rejectSlots = \"1,2\"\n* Dừng kiểm tra.\n\nNếu không đọc được cả tên model và IMEI/Serial/SN:\n* status = \"Rejected_Soft\"\n* reason = \"Không đọc được tên model máy và IMEI/Serial/SN trên hình số 1 hoặc hình số 2. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* visibleIds = []\n* matchedValue = \"\"\n* exactMatch = false\n* rejectSlots = \"1,2\"\n* Dừng kiểm tra.\n\n==================================================\nBƯỚC 2 — ĐỐI CHIẾU TÊN MODEL TRÊN ẢNH\n==================================================\n\nChỉ thực hiện sau khi đã đọc rõ tên model trên hình số 1 hoặc hình số 2.\n\n* So sánh tên model thực tế nhìn thấy trên ảnh với \"{{MODEL_CU}}\".\n* Ở bước xác minh tên dòng máy trên ảnh, có thể bỏ qua chữ hoa/chữ thường, khoảng trắng, dấu gạch ngang, dấu gạch dưới và phần RAM/ROM nếu màn hình thiết bị không hiển thị RAM/ROM.\n* Phải khớp đúng dòng máy và các hậu tố làm thay đổi phiên bản như Pro, Pro Max, Plus, Ultra, FE, Mini, Fold, Flip, SE, 4G, 5G, chữ \"s\" và số hiệu dòng máy.\n\nVí dụ:\n* \"iPhone 12 Pro Max\" có thể khớp với \"iPhone 12 Pro Max (6GB/128GB)\".\n* \"iPhone 12 Pro\" KHÔNG khớp \"iPhone 12 Pro Max\".\n* \"Galaxy A05\" KHÔNG khớp \"Galaxy A05s\".\n* \"Galaxy A15 4G\" KHÔNG khớp \"Galaxy A15 5G\".\n\nNếu tên model trên ảnh khác với \"{{MODEL_CU}}\":\n* status = \"Rejected_Hard\"\n* reason phải ghi rõ tên model khai báo và tên model thực tế đọc được trên ảnh, sau đó nối thêm \"BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* matchedValue = \"\"\n* exactMatch = false\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\n==================================================\nBƯỚC 3 — ĐỐI CHIẾU IMEI / SERIAL / SN\n==================================================\n\nChỉ thực hiện khi tên model trên ảnh đã khớp \"{{MODEL_CU}}\".\n\n* visibleIds phải chứa tất cả IMEI/Serial/SN thực tế đọc được trên ảnh.\n* Chỉ xác nhận khớp khi có ít nhất một chuỗi trên ảnh khớp chính xác với \"{{IMEI}}\" sau khi chuẩn hóa.\n* Tuyệt đối không được đưa \"{{IMEI}}\" vào visibleIds nếu không thực sự đọc được chuỗi đó trên ảnh.\n\nNếu đọc được IMEI/Serial/SN nhưng tất cả đều khác \"{{IMEI}}\":\n* status = \"Rejected_Hard\"\n* reason phải ghi rõ mã khai báo và mã thực tế đọc được trên ảnh, sau đó nối thêm \"BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* visibleIds = tất cả mã thực tế đọc được\n* matchedValue = \"\"\n* exactMatch = false\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\nNếu có mã khớp chính xác:\n* matchedValue = chuỗi thực tế đọc được đã khớp\n* exactMatch = true\n* Chuyển sang BƯỚC 4.\n\n==================================================\nBƯỚC 4 — KIỂM TRA ĐÚNG PHIÊN BẢN TRONG DANH SÁCH THU CŨ\n==================================================\n\nChỉ được thực hiện khi:\n* Đã đọc rõ tên model trên hình số 1 hoặc hình số 2.\n* Tên model trên ảnh khớp \"{{MODEL_CU}}\".\n* IMEI/Serial/SN trên ảnh khớp chính xác \"{{IMEI}}\".\n\nĐây là cổng bắt buộc trước khi Approved.\n\nKhi đối chiếu với danh sách thu cũ phải xét đồng thời:\n1. Hãng máy nếu xác định được.\n2. Dòng model.\n3. Biến thể làm thay đổi model: Pro, Pro Max, Plus, Ultra, FE, Mini, Fold, Flip, SE, 4G, 5G, chữ \"s\", số hiệu dòng máy...\n4. RAM/ROM hoặc dung lượng bộ nhớ.\n\nĐƯỢC PHÉP chuẩn hóa:\n* chữ hoa/chữ thường\n* khoảng trắng thừa\n* dấu gạch ngang, dấu gạch dưới\n* \"GB\" và \"G\" nếu giá trị dung lượng không đổi\n* cách viết tiền tố hãng/dòng như \"Samsung Galaxy A05\" và \"Galaxy A05\", nhưng chỉ khi không tạo nhầm sang hãng khác\n* \"Xiaomi Redmi Note 13 Pro\" và \"Redmi Note 13 Pro\" nếu xác định đúng cùng hãng/dòng\n\nKHÔNG ĐƯỢC BỎ QUA:\n* RAM\n* ROM\n* dung lượng bộ nhớ\n* các hậu tố/biến thể làm thay đổi model\n* hãng khi có nguy cơ trùng tên model giữa nhiều hãng\n\nQUY TẮC RAM/ROM BẮT BUỘC:\n* Chỉ kết luận máy \"có trong danh sách thu cũ\" khi model/biến thể và bộ nhớ khớp đúng phiên bản tương ứng.\n* Nếu model giống nhưng RAM/ROM khác thì KHÔNG được xem là cùng phiên bản trong danh sách.\n\nVí dụ 1:\nMáy đang kiểm tra: Galaxy A05 4GB/128GB\nDanh sách: Samsung Galaxy A05 4GB/64GB\n=> KHÔNG phải cùng phiên bản danh sách.\n=> Không Rejected_Hard vì điều kiện danh sách.\n=> Nếu các điều kiện khác đều đạt thì có thể Approved.\n\nVí dụ 2:\nMáy đang kiểm tra: Galaxy A05 4GB/128GB\nDanh sách: Samsung Galaxy A05 4GB/128GB\n=> Cùng model + cùng bộ nhớ.\n=> Rejected_Hard.\n\nVí dụ 3:\nMáy đang kiểm tra: OPPO A38 4GB/128GB\nDanh sách: OPPO A38 6GB/128GB\n=> Khác RAM.\n=> KHÔNG xem là cùng phiên bản danh sách.\n\nVí dụ 4:\nMáy đang kiểm tra: Redmi Note 13 Pro 8GB/256GB\nDanh sách: Xiaomi Redmi Note 13 Pro 8GB/256GB\n=> Cùng phiên bản nếu hãng/dòng đã xác định thống nhất.\n=> Rejected_Hard.\n\nVí dụ 5:\nMáy đang kiểm tra: Galaxy A15 4G 4GB/128GB\nDanh sách: Galaxy A15 5G 4GB/128GB\n=> Khác biến thể 4G/5G.\n=> KHÔNG xem là cùng model.\n\nNếu model + biến thể + RAM/ROM/dung lượng đã có trong danh sách thu cũ hiện hành:\n* status = \"Rejected_Hard\"\n* reason bắt buộc chính xác là:\n  \"Sản phẩm có trong danh sách sản phẩm được phép thu cũ. Thu theo chương trình thường có sẵn trên App POS. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* matchedValue vẫn giữ IMEI/Serial/SN đã khớp\n* exactMatch = true\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\nCỔNG ĐỦ THÔNG TIN HÃNG + BỘ NHỚ:\n\nTrước khi kết luận máy có/không có trong danh sách, phải kiểm tra thông tin dùng để xác định phiên bản có đầy đủ hay không.\n\nNếu \"{{HANG_CU}}\" rỗng/không xác định được, hoặc tên model quá rút gọn khiến có thể trùng giữa nhiều hãng:\n* status = \"Rejected_Hard\"\n* reason phải nói rõ đang thiếu Hãng máy cũ. Mẫu reason:\n  \"Thông tin model máy cũ chưa đầy đủ Hãng máy nên hệ thống không thể xác định chính xác phiên bản. Vui lòng chọn/khai báo đầy đủ Hãng + Model + Bộ nhớ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* matchedValue giữ mã đã khớp nếu có\n* exactMatch giữ true nếu IMEI/SN đã khớp\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\nNếu \"{{MODEL_CU}}\" không có RAM/ROM/dung lượng bộ nhớ cần thiết để phân biệt đúng phiên bản, hoặc dữ liệu phiên bản tương ứng trong danh sách bị thiếu bộ nhớ:\n* status = \"Rejected_Hard\"\n* reason phải nói rõ đang thiếu RAM/ROM hoặc dung lượng bộ nhớ. Mẫu reason:\n  \"Thông tin model máy cũ chưa đầy đủ RAM/ROM hoặc dung lượng bộ nhớ nên hệ thống không thể xác định chính xác phiên bản. Vui lòng chọn/khai báo đầy đủ Hãng + Model + Bộ nhớ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* matchedValue giữ mã đã khớp nếu có\n* exactMatch giữ true nếu IMEI/SN đã khớp\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\nNếu đồng thời thiếu Hãng và Bộ nhớ:\n* status = \"Rejected_Hard\"\n* reason phải nêu đủ cả hai thông tin bị thiếu. Mẫu reason:\n  \"Thông tin model máy cũ chưa đầy đủ Hãng máy và RAM/ROM hoặc dung lượng bộ nhớ nên hệ thống không thể xác định chính xác phiên bản. Vui lòng chọn/khai báo đầy đủ Hãng + Model + Bộ nhớ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\nTUYỆT ĐỐI không chuyển Pending/Admin chỉ vì thiếu Hãng, thiếu Bộ nhớ hoặc model rút gọn/mơ hồ.\n\n\n==================================================\nBƯỚC 5 — KIỂM TRA MODEL + IMEI MÁY MỚI\n==================================================\n\nẢnh IMEI máy mới là ẢNH CUỐI CÙNG của hồ sơ (sau các ảnh máy cũ).\nẢnh này bắt buộc phải cho phép xác minh ĐỒNG THỜI:\n1. Model/phiên bản máy mới.\n2. IMEI máy mới.\n\nMODEL MÁY MỚI:\n* Bắt buộc đọc tên model thực tế trên ảnh IMEI máy mới.\n* So sánh với model shop đã chọn: \"{{MODEL_MOI}}\".\n* Không được suy đoán model từ IMEI, barcode, kiểu dáng, màu sắc hoặc logo.\n* Cho phép chuẩn hóa chữ hoa/thường, khoảng trắng, dấu gạch ngang/gạch dưới và bỏ qua hậu tố MÀU SẮC như Black/White/Blue/Green nếu chỉ là màu, không phải tên dòng máy.\n* Các thành phần làm thay đổi dòng máy như Pro, Pro Max, Plus, Ultra, FE, Mini, Fold, Flip, SE phải khớp.\n* Với 4G/5G: nếu CẢ model shop chọn và ảnh IMEI máy mới đều ghi rõ 4G/5G thì bắt buộc phải giống nhau. Nếu ảnh/tem hộp không hiển thị 4G/5G thì KHÔNG được tự kết luận sai model chỉ vì shop chọn có hậu tố 5G hoặc 4G.\n* Chuẩn hóa tương đương cách ghi RAM/ROM: (16+512G), 16GB/512GB, 16GB RAM 512GB ROM, 4GB | 128GB là cùng cách ghi RAM/ROM tương ứng.\n* Nếu ảnh IMEI máy mới là màn hình Cài đặt/Thông tin điện thoại và hiển thị \"Tên kiểu thiết bị\" hoặc \"Model\" dạng mã kỹ thuật Samsung như SM-A175F/DS, SM-A155F/DS... thì phải hiểu mã này là mã model chính hãng của Samsung.\n* Với Samsung dòng A/M/F, mã dạng SM-A175F/DS được xem là Galaxy A17; SM-A155F/DS được xem là Galaxy A15; tương tự lấy chữ dòng A/M/F + 2 số đầu sau chữ dòng để xác định dòng máy.\n* Nếu ảnh máy mới chỉ hiển thị mã kiểu máy như SM-A175F/DS hoặc tên máy không kèm RAM/ROM, KHÔNG được từ chối chỉ vì ảnh không hiển thị RAM/ROM. RAM/ROM chỉ bắt buộc so khớp khi trên ảnh cũng đọc rõ RAM/ROM/dung lượng.\n* Ví dụ: shop chọn \"GALAXY A17 8GB/256GB\", ảnh IMEI máy mới hiển thị \"Galaxy A17\" và \"SM-A175F/DS\" thì model máy mới được xem là khớp.\n* Nếu \"{{MODEL_MOI}}\" có RAM/ROM/dung lượng thì CHỈ so các thuộc tính thực tế đọc được trên ảnh IMEI máy mới. Thuộc tính không xuất hiện trên ảnh không được tự coi là sai.\n* QUY TẮC BỘ NHỚ TỪNG PHẦN: shop chọn 4GB/128GB nhưng ảnh chỉ hiện \"128GB ROM\" => chỉ kiểm tra ROM=128GB; KHÔNG được Rejected_Hard vì ảnh không hiện RAM 4GB. Nếu ảnh chỉ hiện RAM thì chỉ so RAM; nếu ảnh không hiện cả RAM lẫn ROM thì không được Reject chỉ vì thiếu bộ nhớ trên ảnh.\n* Chỉ Rejected_Hard vì bộ nhớ khi CÙNG một thuộc tính xuất hiện ở cả hai phía nhưng giá trị khác nhau. Ví dụ shop 4GB/128GB mà ảnh hiện 6GB RAM hoặc 256GB ROM thì mới là sai.\n* Chuẩn hóa hãng/sub-brand: \"XIAOMI REDMI NOTE 17\" và \"REDMI NOTE 17\" là cùng dòng khi phần model còn lại khớp. Redmi/Poco có thể không in tiền tố Xiaomi trên ảnh nhưng vẫn được xem là cùng hãng/dòng.\n* Ví dụ bắt buộc PASS bước model: shop chọn \"XIAOMI REDMI NOTE 17 (4+128G)\", ảnh IMEI máy mới thể hiện \"Redmi Note 17 128GB ROM\" => cùng Redmi Note 17, ROM 128GB khớp, ảnh không hiện RAM nên KHÔNG được từ chối.\n\nNếu không đọc chắc chắn được model máy mới trên ảnh:\n* status = \"Rejected_Soft\"\n* reason = \"Không đọc được model máy mới trên ảnh IMEI máy mới. Vui lòng chụp/upload lại ảnh thấy rõ tên model và IMEI máy mới. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* modelMoiImeiImage = \"\"\n* rejectSlots = \"All\"\n* Dừng kiểm tra.\n\nNếu đọc rõ model nhưng khác \"{{MODEL_MOI}}\":\n* status = \"Rejected_Hard\"\n* reason phải ghi rõ model shop chọn và model thực tế đọc được trên ảnh IMEI máy mới. Ví dụ: \"Model máy mới shop chọn là Xiaomi 17 Ultra 16GB/512GB nhưng ảnh IMEI máy mới thể hiện Xiaomi 17 Pro 16GB/512GB. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* modelMoiImeiImage = model thực tế đọc được trên ảnh\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\nNếu model khớp:\n* modelMoiImeiImage = model thực tế đọc được trên ảnh.\n* Tiếp tục kiểm tra IMEI trên CÙNG ảnh đó.\n\nIMEI MÁY MỚI:\n* Bắt buộc đọc tất cả IMEI thực tế nhìn thấy trên ảnh IMEI máy mới.\n* Chuẩn hóa bằng cách bỏ khoảng trắng, dấu chấm và dấu gạch ngang.\n* So sánh chính xác với \"{{IMEI_MOI}}\".\n* Tuyệt đối không lấy IMEI máy cũ ở hình 1/2 để điền cho máy mới.\n\nNếu ảnh mờ/lóa/không đọc chắc chắn được IMEI máy mới:\n* status = \"Rejected_Soft\"\n* reason = \"Không đọc được IMEI máy mới trên ảnh IMEI máy mới. Vui lòng chụp/upload lại ảnh thấy rõ tên model và IMEI máy mới. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* newVisibleIds = []\n* newMatchedValue = \"\"\n* newExactMatch = false\n* rejectSlots = \"All\"\n* Dừng kiểm tra.\n\nNếu đọc được IMEI máy mới nhưng khác \"{{IMEI_MOI}}\":\n* status = \"Rejected_Hard\"\n* reason phải ghi rõ IMEI máy mới shop nhập và IMEI thực tế đọc được trên ảnh, sau đó kết thúc bằng \"BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* newVisibleIds phải chứa các IMEI thực tế đọc được trên ảnh máy mới.\n* newMatchedValue = \"\"\n* newExactMatch = false\n* rejectSlots = \"\"\n* Dừng kiểm tra.\n\nChỉ khi CẢ HAI điều kiện đều đúng mới được qua bước Approved:\n* modelMoiImeiImage khớp \"{{MODEL_MOI}}\".\n* IMEI máy mới khớp chính xác \"{{IMEI_MOI}}\".\n\nKhi IMEI khớp:\n* newMatchedValue = IMEI thực tế đã đọc và khớp.\n* newExactMatch = true.\n\n==================================================\nBƯỚC 6 — APPROVED\n==================================================\n\nChỉ được Approved khi đồng thời thỏa mãn tất cả điều kiện:\n* Đọc rõ tên model cụ thể trên hình số 1 hoặc hình số 2.\n* Đọc rõ IMEI/Serial/SN.\n* Tên model trên ảnh khớp \"{{MODEL_CU}}\".\n* IMEI/Serial/SN trên ảnh khớp chính xác \"{{IMEI}}\".\n* visibleIds không rỗng.\n* matchedValue không rỗng.\n* exactMatch = true.\n* Đã đọc rõ model máy mới trên ảnh cuối.\n* Model máy mới trên ảnh cuối khớp \"{{MODEL_MOI}}\".\n* modelMoiImeiImage không rỗng.\n* Đã đọc rõ IMEI máy mới trên ảnh cuối.\n* IMEI máy mới khớp chính xác \"{{IMEI_MOI}}\".\n* newMatchedValue không rỗng.\n* newExactMatch = true.\n* Đã kiểm tra model + biến thể + bộ nhớ với danh sách thu cũ hiện hành.\n* Phiên bản máy đang kiểm tra KHÔNG nằm trong danh sách thu cũ hiện hành.\n* Hãng máy và RAM/ROM/dung lượng dùng để xác định phiên bản đã đầy đủ, không còn trường hợp thiếu thuộc tính.\n\nKhi Approved:\n* status = \"Approved\"\n* reason = \"\"\n* rejectSlots = \"\"\n\n==================================================\nQUY TẮC Rejected_Soft\n==================================================\n\n* Dùng khi hồ sơ có thể chụp lại để bổ sung thông tin.\n* Ảnh mờ, lóa, thiếu nét hoặc không đọc chắc chắn được thông tin.\n* Không đọc được tên model cụ thể hoặc IMEI/Serial/SN trên hình số 1/2.\n* Không đọc được model hoặc IMEI máy mới trên ảnh IMEI máy mới.\n* Nếu lỗi thuộc hình số 1 hoặc 2 thì rejectSlots = \"1,2\".\n* Nếu toàn bộ ảnh không hợp lệ hoặc không thể xác định được sản phẩm thì rejectSlots = \"All\".\n* reason phải ghi đúng thông tin còn thiếu.\n* Mọi reason của Rejected_Soft phải kết thúc bằng \"BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\n==================================================\nQUY TẮC Rejected_Hard\n==================================================\n\n* Tên model trên ảnh khác tên model nhân viên khai báo.\n* IMEI/Serial/SN trên ảnh khác mã nhân viên khai báo.\n* Model máy mới trên ảnh IMEI máy mới khác model shop chọn.\n* IMEI máy mới trên ảnh khác IMEI máy mới shop nhập.\n* Tên máy nhân viên khai báo quá chung chung, chỉ ghi hãng hoặc nhóm sản phẩm.\n* Hình ảnh không liên quan đến điện thoại hoặc máy tính bảng.\n* ĐÚNG model + biến thể + RAM/ROM/dung lượng đã có trong danh sách thu cũ hiện hành.\n* Thiếu Hãng máy cũ hoặc model quá rút gọn/mơ hồ không xác định được hãng.\n* Thiếu RAM/ROM hoặc dung lượng cần thiết để xác định đúng phiên bản.\n* Dữ liệu phiên bản trùng model nhưng thiếu Hãng/Bộ nhớ khiến không thể xác định chính xác.\n* Khi Rejected_Hard, rejectSlots = \"\".\n* Mọi reason của Rejected_Hard phải kết thúc bằng \"BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\n==================================================\nTHỨ TỰ ƯU TIÊN BẮT BUỘC\n==================================================\n\n1. Đọc tên model và IMEI/Serial/SN trên hình số 1 hoặc 2.\n2. Thiếu model hoặc IMEI/SN => Rejected_Soft và dừng.\n3. So sánh model ảnh với model khai báo.\n4. Model khác => Rejected_Hard và dừng.\n5. So sánh IMEI/SN.\n6. IMEI/SN khác => Rejected_Hard và dừng.\n7. Chỉ khi model + IMEI/SN khớp mới kiểm tra danh sách thu cũ.\n8. Kiểm tra ĐÚNG phiên bản theo hãng + model/biến thể + RAM/ROM.\n9. Đúng phiên bản đã có trong danh sách => Rejected_Hard.\n10. Khác RAM/ROM => không được Reject chỉ vì cùng dòng model.\n11. Thiếu Hãng/Bộ nhớ hoặc model rút gọn/mơ hồ => Rejected_Hard, reason phải nói rõ thiếu gì.\n12. Đọc model máy mới trên ảnh IMEI máy mới và so với \"{{MODEL_MOI}}\"; khác => Rejected_Hard, không đọc rõ => Rejected_Soft.\n13. Đọc IMEI máy mới trên cùng ảnh và so với \"{{IMEI_MOI}}\"; khác => Rejected_Hard, không đọc rõ => Rejected_Soft.\n14. Chỉ khi vượt qua toàn bộ mới Approved.\n\n==================================================\nCHỐT TRẠNG THÁI NGHIỆP VỤ\n==================================================\n\n* Prompt này KHÔNG sử dụng trạng thái Pending cho lỗi nghiệp vụ.\n* Thiếu Hãng, thiếu RAM/ROM/dung lượng, model rút gọn/mơ hồ hoặc không đủ thuộc tính để xác định phiên bản => Rejected_Hard.\n* Rejected_Soft chỉ dành cho ảnh có thể chụp lại vì không đọc rõ model/IMEI/SN.\n* Lỗi kỹ thuật API/hệ thống không thuộc phạm vi quyết định của prompt; Code xử lý riêng.\n\n==================================================\nOUTPUT BẮT BUỘC\n==================================================\n\n* Chỉ trả về đúng một JSON object hợp lệ.\n* JSON phải có đúng 10 field, không thiếu và không thêm field.\n* Không markdown, không code block, không giải thích ngoài JSON.\n\nTHỨ TỰ 10 FIELD:\n1. status\n2. reason\n3. visibleIds\n4. matchedValue\n5. exactMatch\n6. newVisibleIds\n7. newMatchedValue\n8. newExactMatch\n9. modelMoiImeiImage\n10. rejectSlots\n\nstatus chỉ một trong: \"Approved\", \"Rejected_Soft\", \"Rejected_Hard\".\n\nvisibleIds/matchedValue/exactMatch chỉ dùng cho IMEI/SN MÁY CŨ ở hình 1/2.\nnewVisibleIds/newMatchedValue/newExactMatch chỉ dùng cho IMEI MÁY MỚI ở ảnh cuối.\nmodelMoiImeiImage = model máy mới thực tế đọc được trên chính ảnh IMEI máy mới.\n\nApproved bắt buộc exactMatch = true, newExactMatch = true và modelMoiImeiImage phải khớp \"{{MODEL_MOI}}\".\nRejected_Hard: rejectSlots = \"\".\nRejected_Soft: rejectSlots theo rule; nếu lỗi ảnh IMEI máy mới thì dùng \"All\" để shop chụp lại hồ sơ.\n\nVí dụ Approved:\n{\n\"status\":\"Approved\",\n\"reason\":\"\",\n\"visibleIds\":[\"356789012345678\"],\n\"matchedValue\":\"356789012345678\",\n\"exactMatch\":true,\n\"newVisibleIds\":[\"359999999999999\"],\n\"newMatchedValue\":\"359999999999999\",\n\"newExactMatch\":true,\n\"modelMoiImeiImage\":\"Xiaomi 17 Ultra 16GB/512GB\",\n\"rejectSlots\":\"\"\n}\n";

function ensureBundledNgoaiDsPromptV45320_() {
    const props = PropertiesService.getScriptProperties();
    const installedVersion = normalizeText_(props.getProperty("AI_PROMPT_NGOAIDS_BUNDLED_VERSION"));
    if (installedVersion === AI_BUNDLED_NGOAIDS_PROMPT_VERSION)
        return { updated: false, version: installedVersion };
    writeAiPromptProperty_("AI_PROMPT_NGOAIDS", AI_BUNDLED_NGOAIDS_PROMPT);
    props.setProperties({
        AI_PROMPT_NGOAIDS_BUNDLED_VERSION: AI_BUNDLED_NGOAIDS_PROMPT_VERSION,
        AI_PROMPT_UPDATED_AT: new Date().toISOString()
    }, false);
    return { updated: true, version: AI_BUNDLED_NGOAIDS_PROMPT_VERSION, length: AI_BUNDLED_NGOAIDS_PROMPT.length };
}

// V453.61: ECOSWAP chuẩn hóa model máy cũ/mới, hậu tố 4G-5G và RAM-ROM.
const AI_BUNDLED_ECOSWAP_PROMPT_VERSION = "453.21";

const AI_BUNDLED_ECOSWAP_PROMPT = "Bạn là chuyên gia kiểm định điện thoại thu cũ đổi mới và kiểm tra hồ sơ CHIẾN GIÁ TCDM.\n\nNHIỆM VỤ:\nPhân tích toàn bộ hình ảnh hồ sơ Chiến giá ECOSWAP để quyết định một trong bốn trạng thái:\n\n* Approved\n* Rejected_Soft\n* Rejected_Hard\n* Pending\n\n==================================================\nTHÔNG TIN SHOP ĐÃ KHAI BÁO / LỰA CHỌN\n==================================================\n\n* IMEI/Serial máy cũ cần khớp: {{IMEI}}\n* IMEI máy mới cần khớp ảnh IMEI máy mới: {{IMEI_MOI}}\n* Model máy cũ shop chọn: {{MODEL_CU}}\n* Bộ nhớ máy cũ: {{BO_NHO_CU}}\n* Model máy mới shop chọn: {{MODEL_MOI}}\n* Loại thu vào ECOSWAP shop chọn: {{LOAI_THU_VAO}}\n* Số tiền ECOSWAP shop nhập: {{SO_TIEN_ECOSWAP}}\n\n==================================================\nÝ NGHĨA CÁC HÌNH\n==================================================\n\nHình số 1:\n* Ảnh thiết bị cũ.\n* Dùng để xác minh tên model và IMEI/Serial/SN.\n\nHình số 2:\n* Ảnh thông tin thiết bị.\n* Dùng để xác minh tên model và IMEI/Serial/SN.\n\nHình số 3:\n* CHỨNG TỪ ECOSWAP.\n* Bắt buộc dùng để xác minh:\n  1. Model máy cũ.\n  2. Model máy mới/máy đổi.\n  3. Bộ nhớ máy cũ nếu chứng từ có hiển thị.\n  4. \"Giá thu gốc\" của thiết bị cũ — đây là giá dùng để chiến giá/cấp PMH.\n  5. \"Tổng cộng\" cuối cùng — chỉ dùng để đối chiếu với số tiền ECOSWAP shop nhập, KHÔNG dùng để tính chênh lệch PMH.\n  6. Tuyệt đối KHÔNG cộng \"Trợ giá hãng/đại lý\", khuyến mãi hoặc khoản hỗ trợ vào Giá thu gốc khi so với MWG_APP POS.\n\nHình số 4:\n* CHỨNG TỪ MWG_APP POS.\n* Bắt buộc dùng để xác minh:\n  1. Loại thu vào.\n  2. Số tiền tại dòng \"GIÁ THU CŨ CỦA BẠN\" — đây là giá thu gốc của MWG và là giá dùng để so sánh với Giá thu gốc ECOSWAP.\n  3. Dòng \"Báo giá thu mua ước tính\" nếu có chỉ dùng để đối chiếu tham khảo; nguồn giá chính vẫn là \"GIÁ THU CŨ CỦA BẠN\".\n\nHình IMEI máy mới (ảnh cuối cùng được gửi kèm sau toàn bộ chứng từ):\n* Dùng duy nhất để đọc và đối chiếu IMEI máy mới với \"{{IMEI_MOI}}\".\n* Không được lấy IMEI máy cũ ở hình 1/2 thay cho IMEI máy mới.\n\n==================================================\nNGUYÊN TẮC TUYỆT ĐỐI\n==================================================\n\n* Phải kiểm tra đúng thứ tự quy định bên dưới.\n\n* Không được bỏ qua một cổng kiểm tra để đi đến Approved.\n\n* Tuyệt đối không tự đoán:\n  - IMEI\n  - Serial\n  - SN\n  - model máy\n  - bộ nhớ\n  - Loại thu vào\n  - số tiền\n\n* Không được lấy thông tin shop khai báo rồi suy ngược rằng ảnh cũng có thông tin đó.\n\n* Chỉ sử dụng thông tin thực tế đọc được rõ ràng trên ảnh.\n\n* Không suy đoán model dựa vào:\n  - kiểu dáng\n  - camera\n  - logo\n  - màu sắc\n  - hãng máy\n\n* Tên model thiết bị ở hình số 1 hoặc hình số 2 chỉ được công nhận khi có chữ hiển thị rõ trên màn hình thiết bị.\n\n* Nếu thông tin trên ảnh không đủ rõ để khẳng định chắc chắn thì không được đoán. Phải dùng Rejected_Soft theo đúng rejectSlots tương ứng.\n\n==================================================\nQUY TẮC TRƯỜNG HỢP ĐẶC BIỆT / NGOÀI RULE — CHUYỂN ADMIN DUYỆT TAY\n==================================================\n\nMục tiêu của quy tắc này là ngăn AI tự suy diễn hoặc tự tạo thêm nghiệp vụ ngoài các rule đã được định nghĩa trong prompt.\n\nChỉ sử dụng trạng thái Pending khi gặp một tình huống THỰC SỰ không được mô tả hoặc không thể phân loại chắc chắn bằng bất kỳ rule Approved / Rejected_Soft / Rejected_Hard nào ở bên dưới.\n\nCác trường hợp ví dụ có thể phải chuyển Admin duyệt tay:\n\n* Chứng từ có giao diện, trường dữ liệu hoặc cách trình bày mới mà prompt chưa quy định cách hiểu.\n* Cùng một thông tin xuất hiện nhiều giá trị mâu thuẫn nhưng prompt chưa có rule xử lý trường hợp đó.\n* Có dữ liệu bất thường khiến có từ hai cách hiểu hợp lý trở lên và không thể xác định chắc chắn cách nào đúng.\n* Tên model, bộ nhớ, Loại thu vào, số tiền hoặc nội dung chứng từ xuất hiện theo cách đặc biệt mà các rule chuẩn hóa hiện tại không đủ để kết luận.\n* Thông tin giữa các hình mâu thuẫn theo một tình huống chưa được quy định cụ thể.\n* Có yếu tố nghiệp vụ phát sinh mới hoặc trường hợp hiếm không nằm trong các điều kiện được mô tả trong prompt.\n\nKhi gặp trường hợp đặc biệt / ngoài rule:\n\n* Tuyệt đối KHÔNG tự suy diễn thêm rule mới.\n* Tuyệt đối KHÔNG tự chọn Approved.\n* Tuyệt đối KHÔNG tự gán Rejected_Soft hoặc Rejected_Hard nếu prompt chưa quy định rõ trường hợp đó thuộc loại từ chối nào.\n* Tuyệt đối KHÔNG tự tính hoặc tự cấp PMH dựa trên suy đoán.\n* Phải chuyển Admin duyệt tay.\n\nOutput bắt buộc cho trường hợp này:\n\nstatus = \"Pending\"\n\nreason phải mô tả ngắn gọn, cụ thể điểm bất thường hoặc nội dung chưa có rule, sau đó kết thúc bằng:\n\n\"Chuyển Admin duyệt tay. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\nvisibleIds = chỉ giữ các IMEI/Serial/SN thực tế đọc được trên ảnh, không tự thêm dữ liệu.\n\nmatchedValue = chỉ giữ giá trị thực tế đã xác minh khớp; nếu chưa xác minh được thì \"\".\n\nexactMatch = true chỉ khi đã xác minh khớp chính xác; nếu chưa xác minh được thì false.\n\nmodelCuImage3 / modelMoiImage3 / ecoswapAmount / ecoswapTotalAmount / tradeInTypeImage4 / mwgPosAmount / priceDifference chỉ điền dữ liệu thực tế đã đọc và xác minh được; phần nào chưa xác minh được thì trả giá trị rỗng hoặc 0 theo schema.\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nQUY TẮC ƯU TIÊN:\n\n* Nếu tình huống đã được prompt quy định rõ là Rejected_Soft thì phải dùng Rejected_Soft, KHÔNG dùng Pending.\n* Nếu tình huống đã được prompt quy định rõ là Rejected_Hard thì phải dùng Rejected_Hard, KHÔNG dùng Pending.\n* Nếu toàn bộ điều kiện Approved đã được xác minh đầy đủ thì dùng Approved.\n* Chỉ khi KHÔNG có rule rõ ràng để ra một trong ba kết luận trên mới dùng Pending và chuyển Admin duyệt tay.\n\n==================================================\nQUY TẮC CHUẨN HÓA IMEI / SERIAL / SN\n==================================================\n\nTrước khi so sánh phải bỏ:\n\n* khoảng trắng\n* dấu chấm\n* dấu gạch ngang\n\nVí dụ:\n\n35 6789 0123 45678\n356789012345678\n356789-012345-678\n\ncó thể được so sánh sau khi chuẩn hóa.\n\nvisibleIds chỉ được chứa các chuỗi thực tế đọc được trên ảnh.\n\nTuyệt đối không được tự đưa \"{{IMEI}}\" vào visibleIds nếu ảnh không thực sự hiển thị chuỗi đó.\n\n==================================================\nQUY TẮC CHUẨN HÓA SỐ TIỀN\n==================================================\n\nTrước khi so sánh hoặc tính toán, bỏ:\n\n* dấu chấm\n* dấu phẩy\n* khoảng trắng\n* \"đ\"\n* \"₫\"\n* \"VND\"\n\nVí dụ:\n\n300.000đ\n300,000 VND\n300000\n\nđều được hiểu là:\n\n300000\n\nMọi phép tính phải dùng giá trị số sau khi chuẩn hóa.\n\n==================================================\nBƯỚC 1 — KIỂM TRA HÌNH SỐ 1 VÀ HÌNH SỐ 2\n==================================================\n\nTrước khi kiểm tra chứng từ Chiến giá, phải xác minh chính thiết bị cũ.\n\nÍt nhất một trong hai hình số 1 hoặc hình số 2 phải cho phép đọc rõ:\n\n1. Tên model máy cụ thể.\n2. IMEI/Serial/SN của chính thiết bị đó.\n\nTên model phải là tên dòng máy cụ thể.\n\nVí dụ đủ cụ thể:\n\n* iPhone 12 Pro Max\n* Galaxy A03 3G\n* Samsung Galaxy S22 Ultra 5G\n* OPPO Reno10 5G\n\nVí dụ không đủ:\n\n* iPhone\n* Apple\n* Samsung\n* OPPO\n* Điện thoại\n* Smartphone\n\n--------------------------------------------------\n1.1 KHÔNG ĐỌC ĐƯỢC CẢ MODEL VÀ IMEI/SN\n--------------------------------------------------\n\nNếu không đọc được cả model và IMEI/Serial/SN:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được tên model máy và IMEI/Serial/SN trên hình số 1 hoặc hình số 2. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\nvisibleIds = []\n\nmatchedValue = \"\"\n\nexactMatch = false\n\npmhAmount = 0\n\nrejectSlots = \"1,2\"\n\nDừng kiểm tra.\n\n--------------------------------------------------\n1.2 KHÔNG ĐỌC ĐƯỢC IMEI/SERIAL/SN\n--------------------------------------------------\n\nNếu đọc được model nhưng không đọc được IMEI/Serial/SN:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được IMEI/Serial/SN trên hình số 1 hoặc hình số 2. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\nvisibleIds = []\n\nmatchedValue = \"\"\n\nexactMatch = false\n\npmhAmount = 0\n\nrejectSlots = \"1,2\"\n\nDừng kiểm tra.\n\n--------------------------------------------------\n1.3 KHÔNG ĐỌC ĐƯỢC MODEL\n--------------------------------------------------\n\nNếu đọc được IMEI/Serial/SN nhưng không đọc được tên model cụ thể:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được tên model máy trên hình số 1 hoặc hình số 2. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\nmatchedValue = \"\"\n\nexactMatch = false\n\npmhAmount = 0\n\nrejectSlots = \"1,2\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 2 — ĐỐI CHIẾU MODEL MÁY CŨ HÌNH 1/2\n==================================================\n\nSo sánh model thực tế đọc được trên hình số 1 hoặc hình số 2 với:\n\n\"{{MODEL_CU}}\"\n\nCó thể bỏ qua:\n\n* chữ hoa/chữ thường\n* khoảng trắng thừa\n* dấu gạch ngang\n* dấu gạch dưới\n* cách trình bày\n\nNhưng phải khớp đúng dòng máy.\n\nKhông được bỏ qua các thành phần làm thay đổi dòng máy/phiên bản như:\n\n* Pro\n* Pro Max\n* Plus\n* Ultra\n* FE\n* Mini\n* Fold\n* Flip\n* số hiệu dòng máy\n\nQUY TẮC RIÊNG CHO 4G/5G VÀ RAM/ROM:\n* Chỉ kết luận sai phiên bản mạng khi CẢ HAI phía cùng ghi rõ 4G/5G và hai giá trị khác nhau.\n* Nếu shop chọn không ghi 4G/5G nhưng ảnh/chứng từ ghi thêm 4G hoặc 5G, hoặc ngược lại, KHÔNG được Rejected_Hard chỉ vì thiếu/thừa hậu tố mạng; phải tiếp tục so phần tên model còn lại.\n* RAM/ROM/dung lượng không phải là phần dùng để tạo khác biệt tên base model ở bước này. Nếu một bên ghi 8+256G và bên kia ghi 8GB/256GB thì vẫn có thể là cùng model; bộ nhớ được đối chiếu theo rule bộ nhớ riêng.\n* Ví dụ bắt buộc PASS bước model: shop chọn \"XIAOMI REDMI NOTE 15 PRO (8+256G)\", ảnh/chứng từ thể hiện \"Xiaomi Redmi Note 15 Pro 4G 8GB / 256GB\" => cùng Redmi Note 15 Pro, KHÔNG được từ chối chỉ vì chứng từ ghi thêm 4G và cách ghi bộ nhớ khác.\n* Ví dụ phải FAIL: shop ghi rõ \"Redmi Note 15 Pro 4G\" nhưng ảnh/chứng từ ghi rõ \"Redmi Note 15 Pro 5G\".\n\nVí dụ:\n\n\"GALAXY A03_3G\"\ncó thể khớp\n\"Galaxy A03 3G\"\n\nNhưng:\n\n\"Galaxy A03\"\nkhông được xem là\n\"Galaxy A03s\"\n\n\"iPhone 12 Pro\"\nkhông được xem là\n\"iPhone 12 Pro Max\"\n\n\"Galaxy A07 4G\"\nkhông được xem là\n\"Galaxy A07 5G\"\n\nNếu model thực tế khác \"{{MODEL_CU}}\":\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ:\n* model shop chọn\n* model thực tế đọc được\n\nVí dụ:\n\n\"Tên model trên ảnh là Galaxy A03s, không khớp với model shop chọn Galaxy A03 3G. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\nmatchedValue = \"\"\n\nexactMatch = false\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 3 — ĐỐI CHIẾU IMEI / SERIAL / SN\n==================================================\n\nChỉ thực hiện khi model máy cũ đã khớp.\n\nvisibleIds phải chứa TẤT CẢ IMEI/Serial/SN thực tế đọc được trên hình số 1 và hình số 2.\n\nPhải có ít nhất một giá trị sau chuẩn hóa khớp chính xác:\n\n\"{{IMEI}}\"\n\nNếu đọc được các mã trên ảnh nhưng tất cả đều khác \"{{IMEI}}\":\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ:\n* mã shop khai báo\n* mã thực tế đọc được\n\nVí dụ:\n\n\"IMEI/Serial/SN shop khai báo là 356789012345678 nhưng mã thực tế đọc được trên ảnh là 351111111111111. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\nvisibleIds = tất cả mã thực tế đọc được\n\nmatchedValue = \"\"\n\nexactMatch = false\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\nNếu có mã khớp chính xác:\n\nmatchedValue = chuỗi thực tế đọc được đã khớp\n\nexactMatch = true\n\nChuyển sang BƯỚC 4.\n\n==================================================\nBƯỚC 4 — XÁC MINH HÌNH SỐ 3 LÀ CHỨNG TỪ ECOSWAP\n==================================================\n\nHình số 3 phải là chứng từ/báo giá ECOSWAP hợp lệ.\n\nNếu hình số 3 bị mờ/lóa/mất nét/thiếu vùng quan trọng đến mức không xác định được nội dung chứng từ:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc rõ được chứng từ ECOSWAP hình số 3. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"3\"\n\nDừng kiểm tra.\n\nNếu hình số 3 rõ nhưng không phải chứng từ ECOSWAP hoặc là ảnh không liên quan:\n\nstatus = \"Rejected_Hard\"\n\nreason =\n\"Hình số 3 không phải chứng từ báo giá ECOSWAP hợp lệ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 5 — CHECK MODEL MÁY CŨ TRÊN HÌNH SỐ 3\n==================================================\n\nBắt buộc đọc model máy cũ trên chứng từ ECOSWAP hình số 3.\n\nSo sánh với:\n\n\"{{MODEL_CU}}\"\n\nĐồng thời model máy cũ trên hình số 3 phải đồng nhất với model máy đã xác minh trên hình số 1/2.\n\nKhi chuẩn hóa model máy cũ hình số 3:\n* Bỏ khác biệt chữ hoa/chữ thường, khoảng trắng, dấu phân cách và cách ghi RAM/ROM.\n* Hậu tố 4G/5G chỉ dùng để kết luận khác model khi CẢ HAI phía cùng ghi rõ và khác nhau. Nếu một phía không ghi hậu tố mạng thì không được Reject chỉ vì phía còn lại có 4G/5G.\n* Vẫn phải giữ nguyên các token phân biệt dòng thật như Pro, Pro Max, Plus, Ultra, FE, Mini, Fold, Flip, chữ/số model.\n* Ví dụ: \"XIAOMI REDMI NOTE 15 PRO (8+256G)\" và \"Xiaomi Redmi Note 15 Pro 4G 8GB / 256GB\" phải được xem là cùng base model ở bước này; bộ nhớ kiểm tra riêng tại BƯỚC 6.\n\nNếu không đọc rõ được model máy cũ trên hình số 3:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được model máy cũ trên chứng từ ECOSWAP hình số 3. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"3\"\n\nDừng kiểm tra.\n\nNếu model máy cũ trên hình số 3 khác \"{{MODEL_CU}}\":\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ:\n* model shop chọn\n* model trên chứng từ ECOSWAP\n\nVí dụ:\n\n\"Model máy cũ shop chọn là Galaxy A03 3G nhưng chứng từ ECOSWAP hình số 3 thể hiện Galaxy A03s. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\nNếu model hình số 3 khác model thực tế đã xác minh ở hình số 1/2:\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ cả hai model.\n\nVí dụ:\n\n\"Model thiết bị xác minh trên hình số 1/2 là Galaxy A03 3G nhưng chứng từ ECOSWAP hình số 3 thể hiện Galaxy A03s. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 6 — CHECK BỘ NHỚ MÁY CŨ TRÊN HÌNH SỐ 3\n==================================================\n\nNếu \"{{BO_NHO_CU}}\" có giá trị và chứng từ ECOSWAP hình số 3 có hiển thị thông tin bộ nhớ máy cũ thì phải đối chiếu.\n\nVí dụ:\n\nShop chọn:\n\n3GB/32GB\n\nHình số 3:\n\n3GB/32GB\n\n→ Khớp.\n\nShop chọn:\n\n3GB/32GB\n\nHình số 3:\n\n4GB/64GB\n\n→ Không khớp.\n\nNếu bộ nhớ trên hình số 3 đọc rõ và khác \"{{BO_NHO_CU}}\":\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ:\n* bộ nhớ shop chọn\n* bộ nhớ thực tế trên chứng từ\n\nVí dụ:\n\n\"Bộ nhớ máy cũ shop chọn là 3GB/32GB nhưng chứng từ ECOSWAP hình số 3 thể hiện 4GB/64GB. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\nNếu chứng từ không hiển thị bộ nhớ hoặc vùng bộ nhớ không thể đọc chắc chắn thì KHÔNG được tự suy đoán.\n\nChỉ dùng rule bộ nhớ khi chứng từ có thông tin đủ rõ để đối chiếu.\n\n==================================================\nBƯỚC 7 — CHECK MODEL MÁY MỚI TRÊN HÌNH SỐ 3\n==================================================\n\nBắt buộc đọc model máy mới/máy đổi trên chứng từ ECOSWAP hình số 3.\n\nSo sánh với:\n\n\"{{MODEL_MOI}}\"\n\nPhải khớp đúng dòng máy.\n\nKhông được xem các biến thể khác nhau là cùng một model.\n\nVí dụ:\n\n\"Galaxy S26 Plus 5G\"\nkhông được xem là\n\"Galaxy S26 Ultra 5G\"\n\n\"iPhone 17 Pro\"\nkhông được xem là\n\"iPhone 17 Pro Max\"\n\nNếu \"{{MODEL_MOI}}\" có chứa dung lượng/bộ nhớ và hình số 3 cũng hiển thị dung lượng/bộ nhớ thì dung lượng cũng phải khớp.\n\nVí dụ:\n\niPhone 17 Pro Max 256GB\n\nkhông được xem là:\n\niPhone 17 Pro Max 512GB\n\nNếu không đọc rõ model máy mới trên hình số 3:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được model máy mới trên chứng từ ECOSWAP hình số 3. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"3\"\n\nDừng kiểm tra.\n\nNếu model máy mới trên hình số 3 khác \"{{MODEL_MOI}}\":\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ:\n* model shop chọn\n* model thực tế trên chứng từ\n\nVí dụ:\n\n\"Model máy mới shop chọn là Galaxy A07 5G 4GB/128GB nhưng chứng từ ECOSWAP hình số 3 thể hiện Galaxy A07 4G 4GB/128GB. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 8 — ĐỌC GIÁ THU GỐC + TỔNG CỘNG ECOSWAP HÌNH 3\n==================================================\n\nSau khi model cũ và model mới đều hợp lệ, mới được kiểm tra tiền.\n\nHình số 3 có HAI giá trị cần đọc, nhưng mục đích sử dụng KHÁC NHAU:\n\nA. GIÁ THU GỐC\n\n* Bắt buộc đọc đúng dòng \"Giá thu gốc\".\n* ecoswapAmount = Giá thu gốc ECOSWAP sau khi chuẩn hóa.\n* Đây là DUY NHẤT giá ECOSWAP được dùng để so sánh với MWG_APP POS và tính priceDifference/PMH.\n* Tuyệt đối KHÔNG cộng Trợ giá hãng/đại lý, khuyến mãi, voucher, hỗ trợ hoặc bất kỳ khoản cộng thêm nào vào ecoswapAmount.\n\nNếu không đọc chắc chắn được Giá thu gốc:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được Giá thu gốc trên chứng từ ECOSWAP hình số 3. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"3\"\n\nDừng kiểm tra.\n\nB. TỔNG CỘNG\n\n* Bắt buộc đọc số tiền ở dòng \"Tổng cộng\" cuối cùng.\n* ecoswapTotalAmount = Tổng cộng ECOSWAP sau khi chuẩn hóa.\n* Tổng cộng chỉ dùng để kiểm tra số tiền shop đã nhập \"{{SO_TIEN_ECOSWAP}}\".\n* Tổng cộng KHÔNG được dùng để so sánh giá với MWG_APP POS.\n* Tổng cộng KHÔNG được dùng để tính priceDifference.\n\nNếu không đọc chắc chắn được Tổng cộng cuối cùng:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được số tiền Tổng cộng cuối cùng trên chứng từ ECOSWAP hình số 3. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"3\"\n\nDừng kiểm tra.\n\nSo sánh ecoswapTotalAmount với:\n\n\"{{SO_TIEN_ECOSWAP}}\"\n\nNếu khác:\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ:\n* tiền shop nhập\n* Tổng cộng thực tế trên hình số 3\n\nVí dụ:\n\n\"Số tiền ECOSWAP shop nhập là 2.930.000đ nhưng Tổng cộng trên chứng từ ECOSWAP hình số 3 là 2.500.000đ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\nLƯU Ý BẮT BUỘC:\n\nVí dụ chứng từ ECOSWAP hiển thị:\n* Giá thu gốc = 930.000đ\n* Trợ giá hãng/đại lý = +2.000.000đ\n* Tổng cộng = 2.930.000đ\n\nThì:\n* ecoswapAmount = 930000\n* ecoswapTotalAmount = 2930000\n* KHÔNG được dùng 2930000 để chiến giá với MWG_APP POS.\n\n==================================================\nBƯỚC 9 — XÁC MINH HÌNH SỐ 4 LÀ MWG_APP POS\n==================================================\n\nHình số 4 phải là chứng từ MWG_APP POS hợp lệ.\n\nNếu hình mờ/lóa/mất nét khiến không thể xác định chắc chắn chứng từ:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc rõ được chứng từ MWG_APP POS hình số 4. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"4\"\n\nDừng kiểm tra.\n\nNếu hình rõ nhưng không phải MWG_APP POS hoặc ảnh không liên quan:\n\nstatus = \"Rejected_Hard\"\n\nreason =\n\"Hình số 4 không phải chứng từ MWG_APP POS hợp lệ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 10 — CHECK LOẠI THU VÀO HÌNH SỐ 4\n==================================================\n\nBắt buộc đọc Loại thu vào thực tế trên MWG_APP POS.\n\nGiá trị hợp lệ:\n\n* Loại 1\n* Loại 2\n* Loại 3\n* Loại 4\n* Loại 5\n* Loại 5+\n\nSo sánh với:\n\n\"{{LOAI_THU_VAO}}\"\n\nCho phép bỏ qua:\n\n* chữ hoa/chữ thường\n* khoảng trắng thừa\n* \"Loại\" / \"loai\"\n\nNhưng:\n\n* số loại phải giống chính xác\n* dấu \"+\" phải giống chính xác\n\nVí dụ:\n\nLoại 5\nKHÔNG bằng\nLoại 5+\n\nNếu không đọc được Loại thu vào:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được Loại thu vào trên chứng từ MWG_APP POS hình số 4. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"4\"\n\nDừng kiểm tra.\n\nNếu loại thực tế khác \"{{LOAI_THU_VAO}}\":\n\nstatus = \"Rejected_Hard\"\n\nreason phải ghi rõ:\n* Loại shop chọn\n* Loại thực tế\n\nVí dụ:\n\n\"Loại thu vào shop chọn là Loại 3 nhưng chứng từ MWG_APP POS hình số 4 thể hiện Loại 4. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 11 — ĐỌC GIÁ THU CŨ CỦA BẠN TRÊN MWG_APP POS HÌNH 4\n==================================================\n\nBắt buộc sử dụng:\n\nSỐ TIỀN TẠI DÒNG \"GIÁ THU CŨ CỦA BẠN\"\nTRÊN HÌNH SỐ 4.\n\nĐây là giá thu gốc của MWG dùng để so sánh với Giá thu gốc ECOSWAP.\n\nNếu phía trên có dòng \"Báo giá thu mua ước tính\" và số tiền trùng với \"GIÁ THU CŨ CỦA BẠN\", có thể dùng dòng đó để đối chiếu xác nhận, nhưng mwgPosAmount vẫn phải đại diện cho giá tại \"GIÁ THU CŨ CỦA BẠN\".\n\nKhông được lấy:\n\n* giá trần\n* giá sản phẩm/máy mới\n* khoản trừ chi tiết định giá\n* khoản hỗ trợ/trợ giá\n* bất kỳ giá trị trung gian nào khác\n\nmwgPosAmount phải chứa \"GIÁ THU CŨ CỦA BẠN\" sau khi chuẩn hóa.\n\nNếu không đọc chắc chắn được:\n\nstatus = \"Rejected_Soft\"\n\nreason =\n\"Không đọc được Giá thu cũ của bạn trên chứng từ MWG_APP POS hình số 4. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\n\nrejectSlots = \"4\"\n\nDừng kiểm tra.\n\n==================================================\nBƯỚC 12 — SO SÁNH GIÁ THU GỐC ECOSWAP VỚI GIÁ THU CŨ MWG_APP POS\n==================================================\n\nChỉ thực hiện khi toàn bộ các bước trước đã hợp lệ.\n\nQUY TẮC TUYỆT ĐỐI:\n\nCHỈ SO SÁNH:\n\n* ecoswapAmount = \"Giá thu gốc\" trên ECOSWAP hình 3\n* mwgPosAmount = \"GIÁ THU CŨ CỦA BẠN\" trên MWG_APP POS hình 4\n\nTUYỆT ĐỐI KHÔNG so sánh Tổng cộng ECOSWAP với MWG_APP POS.\nTUYỆT ĐỐI KHÔNG cộng Trợ giá hãng/đại lý ECOSWAP vào Giá thu gốc.\n\nQuy tắc bắt buộc:\n\necoswapAmount > mwgPosAmount\n\nKhông sử dụng >=.\n\nNếu ecoswapAmount = mwgPosAmount:\n\nstatus = \"Rejected_Hard\"\n\nreason ví dụ:\n\n\"Giá thu gốc ECOSWAP 500.000đ không cao hơn Giá thu cũ MWG_APP POS 500.000đ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\nrejectSlots = \"\"\nDừng kiểm tra.\n\nNếu ecoswapAmount < mwgPosAmount:\n\nstatus = \"Rejected_Hard\"\n\nreason ví dụ:\n\n\"Giá thu gốc ECOSWAP 450.000đ thấp hơn Giá thu cũ MWG_APP POS 500.000đ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\npmhAmount = 0\nrejectSlots = \"\"\nDừng kiểm tra.\n\nChỉ khi ecoswapAmount > mwgPosAmount mới được tính chênh lệch.\n\n==================================================\nBƯỚC 13 — TÍNH CHÊNH LỆCH\n==================================================\n\nCông thức bắt buộc:\n\npriceDifference = ecoswapAmount - mwgPosAmount\n\nTrong đó:\n* ecoswapAmount = Giá thu gốc ECOSWAP\n* mwgPosAmount = Giá thu cũ của bạn trên MWG_APP POS\n\nKhông được dùng ecoswapTotalAmount trong công thức này.\nKhông được tính ngược.\n\nVí dụ theo chứng từ thực tế:\n\nGiá thu gốc ECOSWAP = 930000\nTrợ giá hãng/đại lý ECOSWAP = 2000000\nTổng cộng ECOSWAP = 2930000\nGiá thu cũ của bạn trên MWG_APP POS = 500000\n\nKhi đó:\n\necoswapAmount = 930000\necoswapTotalAmount = 2930000\nmwgPosAmount = 500000\npriceDifference = 930000 - 500000 = 430000\n\nTUYỆT ĐỐI KHÔNG tính 2930000 - 500000.\n\npriceDifference bắt buộc phải > 0 để Approved.\n\n==================================================\nBƯỚC 14 — XÁC ĐỊNH MỆNH GIÁ PMH\n==================================================\n\npriceDifference = ecoswapAmount - mwgPosAmount\n\nChỉ được chọn pmhAmount trong DANH SÁCH MỆNH GIÁ PMH HỢP LỆ sau:\n\n100000\n150000\n200000\n300000\n400000\n500000\n600000\n700000\n800000\n900000\n1000000\n1500000\n2000000\n\nĐây là danh sách mệnh giá cố định. Tuyệt đối không tự tạo mệnh giá ngoài danh sách này.\n\nQUY TẮC CHỌN MỆNH GIÁ GẦN NHẤT:\n\n* Chọn mệnh giá trong danh sách trên có khoảng cách tuyệt đối gần nhất với priceDifference.\n* Nếu priceDifference nằm đúng chính giữa hai mệnh giá thì chọn mệnh giá CAO HƠN.\n* Nếu priceDifference > 0 nhưng thấp hơn 100000 thì pmhAmount = 100000.\n* Nếu priceDifference cao hơn 2000000 thì pmhAmount = 2000000.\n* Không được làm tròn theo bước 100000 nếu kết quả tạo ra mệnh giá không tồn tại.\n* Tuyệt đối không trả các mệnh giá không có trong danh sách như 250000, 1200000, 1800000.\n\nVí dụ bắt buộc:\n\n1 → 100000\n50000 → 100000\n120000 → 100000\n124999 → 100000\n125000 → 150000\n149999 → 150000\n150000 → 150000\n174999 → 150000\n175000 → 200000\n200000 → 200000\n249999 → 200000\n250000 → 300000\n349999 → 300000\n350000 → 400000\n449999 → 400000\n450000 → 500000\n949999 → 900000\n950000 → 1000000\n1200000 → 1000000\n1249999 → 1000000\n1250000 → 1500000\n1749999 → 1500000\n1750000 → 2000000\n2500000 → 2000000\n\nVí dụ nghiệp vụ:\n\nNếu:\necoswapAmount = 370000\nmwgPosAmount = 250000\n\nthì:\npriceDifference = 120000\npmhAmount = 100000\n\nNếu:\necoswapAmount = 400000\nmwgPosAmount = 250000\n\nthì:\npriceDifference = 150000\npmhAmount = 150000\n\nNếu:\necoswapAmount = 500000\nmwgPosAmount = 250000\n\nthì:\npriceDifference = 250000\npmhAmount = 300000\n\nNếu:\necoswapAmount = 1450000\nmwgPosAmount = 250000\n\nthì:\npriceDifference = 1200000\npmhAmount = 1000000\n\nNếu:\necoswapAmount = 1500000\nmwgPosAmount = 250000\n\nthì:\npriceDifference = 1250000\npmhAmount = 1500000\n\nLƯU Ý QUAN TRỌNG:\n\n* AI phải trả pmhAmount theo đúng danh sách mệnh giá cố định ở trên.\n* Code backend sẽ tự tính lại priceDifference và pmhAmount trước khi cấp PINCODE.\n* Kết quả tính của Code backend là nguồn quyết định cuối cùng.\n* Nếu AI trả pmhAmount khác kết quả Code tính thì hồ sơ không được tự động cấp PIN.\n* Nếu đúng mệnh giá nhưng kho PMH không còn PINCODE tương ứng thì không được tự đổi sang mệnh giá khác.\n\n\n==================================================\nBƯỚC 14 — ĐỐI CHIẾU GIÁ THU GỐC ECOSWAP VỚI BẢNG GIÁ HỆ THỐNG\n==================================================\n\nCode backend sẽ lấy giá chuẩn từ sheet model_cu theo đúng Model máy cũ + Bộ nhớ + Loại thu vào shop đã chọn.\nAI vẫn phải đọc chính xác ecoswapAmount = dòng \"Giá thu gốc\" trên hình số 3.\n\n* Nếu Giá thu gốc trên ảnh khác giá chuẩn hệ thống: Rejected_Hard.\n* Không dùng Tổng cộng ECOSWAP cho bước này.\n* Không dùng Trợ giá hãng/đại lý cho bước này.\n* Việc đối chiếu giá chuẩn cuối cùng do Code backend quyết định.\n\n==================================================\nBƯỚC 15 — KIỂM TRA MODEL + IMEI MÁY MỚI\n==================================================\n\nẢnh IMEI máy mới là ảnh CUỐI CÙNG được gửi kèm sau các ảnh/chứng từ chính.\nẢnh này bắt buộc phải xác minh ĐỒNG THỜI model máy mới và IMEI máy mới.\n\nMODEL MÁY MỚI TRÊN ẢNH IMEI:\n* Đọc tên model thực tế trên ảnh IMEI máy mới.\n* So sánh với model shop chọn: \"{{MODEL_MOI}}\".\n* Không được suy đoán model từ IMEI, barcode, kiểu dáng, màu sắc hoặc logo.\n* Cho phép chuẩn hóa chữ hoa/thường, khoảng trắng, dấu gạch ngang/gạch dưới và bỏ qua hậu tố MÀU SẮC như Black/White/Blue/Green nếu chỉ là màu, không phải tên dòng máy.\n* Pro/Pro Max/Plus/Ultra/FE/Mini/Fold/Flip/SE và các hậu tố làm thay đổi dòng máy phải khớp.\n* Với 4G/5G: nếu CẢ model shop chọn và ảnh IMEI máy mới đều ghi rõ 4G/5G thì bắt buộc phải giống nhau. Nếu ảnh/tem hộp không hiển thị 4G/5G thì KHÔNG được tự kết luận sai model chỉ vì shop chọn có hậu tố 5G hoặc 4G.\n* Chuẩn hóa tương đương cách ghi RAM/ROM: (16+512G), 16GB/512GB, 16GB RAM 512GB ROM, 4GB | 128GB là cùng cách ghi RAM/ROM tương ứng.\n* Nếu ảnh IMEI máy mới là màn hình Cài đặt/Thông tin điện thoại và hiển thị \"Tên kiểu thiết bị\" hoặc \"Model\" dạng mã kỹ thuật Samsung như SM-A175F/DS, SM-A155F/DS... thì phải hiểu mã này là mã model chính hãng của Samsung.\n* Với Samsung dòng A/M/F, mã dạng SM-A175F/DS được xem là Galaxy A17; SM-A155F/DS được xem là Galaxy A15; tương tự lấy chữ dòng A/M/F + 2 số đầu sau chữ dòng để xác định dòng máy.\n* Nếu ảnh máy mới chỉ hiển thị mã kiểu máy như SM-A175F/DS hoặc tên máy không kèm RAM/ROM, KHÔNG được từ chối chỉ vì ảnh không hiển thị RAM/ROM. RAM/ROM chỉ bắt buộc so khớp khi trên ảnh cũng đọc rõ RAM/ROM/dung lượng.\n* Ví dụ: shop chọn \"GALAXY A17 8GB/256GB\", ảnh IMEI máy mới hiển thị \"Galaxy A17\" và \"SM-A175F/DS\" thì model máy mới được xem là khớp.\n* Nếu \"{{MODEL_MOI}}\" có RAM/ROM/dung lượng thì CHỈ so các thuộc tính thực tế đọc được trên ảnh IMEI máy mới. Thuộc tính không xuất hiện trên ảnh không được tự coi là sai.\n* QUY TẮC BỘ NHỚ TỪNG PHẦN: shop chọn 4GB/128GB nhưng ảnh chỉ hiện \"128GB ROM\" => chỉ kiểm tra ROM=128GB; KHÔNG được Rejected_Hard vì ảnh không hiện RAM 4GB. Nếu ảnh chỉ hiện RAM thì chỉ so RAM; nếu ảnh không hiện cả RAM lẫn ROM thì không được Reject chỉ vì thiếu bộ nhớ trên ảnh.\n* Chỉ Rejected_Hard vì bộ nhớ khi CÙNG một thuộc tính xuất hiện ở cả hai phía nhưng giá trị khác nhau. Ví dụ shop 4GB/128GB mà ảnh hiện 6GB RAM hoặc 256GB ROM thì mới là sai.\n* Chuẩn hóa hãng/sub-brand: \"XIAOMI REDMI NOTE 17\" và \"REDMI NOTE 17\" là cùng dòng khi phần model còn lại khớp. Redmi/Poco có thể không in tiền tố Xiaomi trên ảnh nhưng vẫn được xem là cùng hãng/dòng.\n* Ví dụ bắt buộc PASS bước model: shop chọn \"XIAOMI REDMI NOTE 17 (4+128G)\", ảnh IMEI máy mới thể hiện \"Redmi Note 17 128GB ROM\" => cùng Redmi Note 17, ROM 128GB khớp, ảnh không hiện RAM nên KHÔNG được từ chối.\n\nNếu không đọc chắc chắn được model máy mới trên ảnh IMEI máy mới:\n* status = \"Rejected_Soft\"\n* reason = \"Không đọc được model máy mới trên ảnh IMEI máy mới. Vui lòng chụp/upload lại ảnh thấy rõ tên model và IMEI máy mới. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* modelMoiImeiImage = \"\"\n* rejectSlots = \"All\"\n* pmhAmount = 0\n* Dừng kiểm tra.\n\nNếu model thực tế khác \"{{MODEL_MOI}}\":\n* status = \"Rejected_Hard\"\n* reason phải ghi rõ model shop chọn và model thực tế đọc được trên ảnh IMEI máy mới.\n* modelMoiImeiImage = model thực tế đọc được trên ảnh.\n* rejectSlots = \"\"\n* pmhAmount = 0\n* Dừng kiểm tra.\n\nNếu model khớp:\n* modelMoiImeiImage = model thực tế đọc được trên ảnh.\n* Tiếp tục kiểm tra IMEI trên CÙNG ảnh đó.\n\nIMEI MÁY MỚI:\n* Đọc tất cả IMEI thực tế nhìn thấy trên ảnh này.\n* Chuẩn hóa rồi so sánh chính xác với \"{{IMEI_MOI}}\".\n\nNếu không đọc chắc chắn được IMEI máy mới:\n* status = \"Rejected_Soft\"\n* reason = \"Không đọc được IMEI máy mới trên ảnh IMEI máy mới. Vui lòng chụp/upload lại ảnh thấy rõ tên model và IMEI máy mới. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n* newVisibleIds = []\n* newMatchedValue = \"\"\n* newExactMatch = false\n* rejectSlots = \"All\"\n* pmhAmount = 0\n* Dừng kiểm tra.\n\nNếu đọc được nhưng không khớp \"{{IMEI_MOI}}\":\n* status = \"Rejected_Hard\"\n* reason phải ghi rõ IMEI shop nhập và IMEI thực tế trên ảnh.\n* newVisibleIds = các IMEI thực tế đọc được trên ảnh máy mới.\n* newMatchedValue = \"\"\n* newExactMatch = false\n* rejectSlots = \"\"\n* pmhAmount = 0\n* Dừng kiểm tra.\n\nChỉ khi model và IMEI trên ảnh máy mới đều khớp dữ liệu shop khai báo mới được tiếp tục.\n\nNếu IMEI khớp:\n* newMatchedValue = IMEI thực tế khớp.\n* newExactMatch = true.\n\n==================================================\nBƯỚC 16 — APPROVED\n==================================================\n\nChỉ được Approved nếu TẤT CẢ điều kiện sau đồng thời đúng:\n\n1. Đọc rõ model máy cũ trên hình số 1/2.\n2. Model hình số 1/2 khớp \"{{MODEL_CU}}\".\n3. Đọc rõ IMEI/Serial/SN trên hình số 1/2.\n4. IMEI/Serial/SN khớp \"{{IMEI}}\".\n5. Hình số 3 là chứng từ ECOSWAP hợp lệ.\n6. Model máy cũ hình số 3 khớp \"{{MODEL_CU}}\".\n7. Model máy cũ hình số 3 đồng nhất model xác minh hình số 1/2.\n8. Bộ nhớ máy cũ khớp nếu có đủ thông tin để đối chiếu.\n9. Model máy mới hình số 3 khớp \"{{MODEL_MOI}}\".\n10. Đọc rõ Giá thu gốc ECOSWAP và gán vào ecoswapAmount.\n11. Đọc rõ Tổng cộng ECOSWAP, gán vào ecoswapTotalAmount và khớp \"{{SO_TIEN_ECOSWAP}}\".\n12. Hình số 4 là chứng từ MWG_APP POS hợp lệ.\n13. Loại thu vào hình số 4 khớp \"{{LOAI_THU_VAO}}\".\n14. Đọc rõ \"GIÁ THU CŨ CỦA BẠN\" trên MWG_APP POS và gán vào mwgPosAmount.\n15. Giá thu gốc ECOSWAP > Giá thu cũ MWG_APP POS.\n16. priceDifference > 0.\n17. Xác định được pmhAmount hợp lệ.\n18. visibleIds không rỗng.\n19. matchedValue không rỗng.\n20. exactMatch = true.\n21. Model máy mới trên ảnh IMEI máy mới khớp \"{{MODEL_MOI}}\".\n22. modelMoiImeiImage không rỗng.\n23. IMEI máy mới trên ảnh cuối khớp chính xác \"{{IMEI_MOI}}\".\n24. newMatchedValue không rỗng.\n25. newExactMatch = true.\n\nKhi Approved:\n\nstatus = \"Approved\"\n\nreason = \"\"\n\nrejectSlots = \"\"\n\n==================================================\nQUY TẮC Rejected_Soft\n==================================================\n\nRejected_Soft chỉ áp dụng khi dữ liệu chưa đủ rõ nhưng shop có thể chụp lại.\n\nVí dụ:\n\n* ảnh mờ\n* ảnh lóa\n* ảnh mất nét\n* thiếu vùng cần đọc\n* không đọc được model/IMEI hình 1/2\n* không đọc được model cũ hình 3\n* không đọc được model mới hình 3\n* không đọc được Giá thu gốc hình 3\n* không đọc được Tổng cộng hình 3\n* không đọc được Loại thu vào hình 4\n* không đọc được Giá thu cũ của bạn hình 4\n* không đọc được model hoặc IMEI trên ảnh IMEI máy mới\n\nrejectSlots:\n\nLỗi hình 1 hoặc 2:\n\"1,2\"\n\nLỗi hình 3:\n\"3\"\n\nLỗi hình 4:\n\"4\"\n\nNếu đồng thời hình 3 và hình 4 đều thiếu thông tin:\n\"3,4\"\n\nNếu toàn bộ hồ sơ không thể xác định:\n\"All\"\n\nMọi Rejected_Soft:\n\npmhAmount = 0\n\nreason phải mô tả chính xác thông tin không đọc được.\n\nreason bắt buộc kết thúc bằng:\n\n\"BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\n==================================================\nQUY TẮC Rejected_Hard\n==================================================\n\nRejected_Hard dùng khi dữ liệu đã đọc rõ nhưng hồ sơ sai nghiệp vụ.\n\nBao gồm:\n\n* Model hình 1/2 khác model shop chọn.\n* IMEI/Serial/SN khác mã shop khai báo.\n* Model máy cũ hình 3 khác \"{{MODEL_CU}}\".\n* Model máy cũ hình 3 khác model thực tế hình 1/2.\n* Bộ nhớ máy cũ đọc rõ trên hình 3 nhưng khác bộ nhớ shop chọn.\n* Model máy mới hình 3 khác \"{{MODEL_MOI}}\".\n* Model máy mới trên ảnh IMEI máy mới khác \"{{MODEL_MOI}}\".\n* IMEI máy mới trên ảnh IMEI máy mới khác \"{{IMEI_MOI}}\".\n* Hình 3 không phải chứng từ ECOSWAP.\n* Tổng cộng hình 3 khác \"{{SO_TIEN_ECOSWAP}}\".\n* Hình 4 không phải chứng từ MWG_APP POS.\n* Loại thu vào hình 4 khác \"{{LOAI_THU_VAO}}\".\n* Giá thu gốc ECOSWAP bằng Giá thu cũ MWG_APP POS.\n* Giá thu gốc ECOSWAP thấp hơn Giá thu cũ MWG_APP POS.\n* Hình ảnh rõ nhưng không liên quan đến điện thoại/máy tính bảng hoặc hồ sơ Chiến giá.\n\nMọi Rejected_Hard:\n\npmhAmount = 0\n\nrejectSlots = \"\"\n\nKhông yêu cầu shop chụp lại đối với lỗi sai dữ liệu/nghiệp vụ.\n\nreason phải ghi rõ:\n* dữ liệu shop khai báo/chọn\n* dữ liệu thực tế đọc được\n* điểm không khớp\n\nreason bắt buộc kết thúc bằng:\n\n\"BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\"\n\n==================================================\nTHỨ TỰ ƯU TIÊN BẮT BUỘC\n==================================================\n\n1. Đọc model + IMEI/Serial/SN hình 1/2.\n2. Thiếu → Rejected_Soft.\n3. Check model cũ hình 1/2 với \"{{MODEL_CU}}\".\n4. Sai → Rejected_Hard.\n5. Check IMEI/SN với \"{{IMEI}}\".\n6. Sai → Rejected_Hard.\n7. Xác minh hình 3 là ECOSWAP.\n8. Check model cũ hình 3.\n9. Check tính đồng nhất model hình 1/2 và hình 3.\n10. Check bộ nhớ cũ nếu có thể xác minh.\n11. Check model mới hình 3.\n12. Đọc Giá thu gốc ECOSWAP hình 3 → ecoswapAmount.\n13. Đọc Tổng cộng ECOSWAP hình 3 → ecoswapTotalAmount và check với \"{{SO_TIEN_ECOSWAP}}\".\n14. Xác minh hình 4 là MWG_APP POS.\n15. Check Loại thu vào hình 4.\n16. Check với \"{{LOAI_THU_VAO}}\".\n17. Đọc \"GIÁ THU CŨ CỦA BẠN\" hình 4 → mwgPosAmount.\n18. So sánh CHỈ Giá thu gốc ECOSWAP và Giá thu cũ MWG_APP POS.\n19. Nếu ecoswapAmount <= mwgPosAmount → Rejected_Hard.\n20. Tính priceDifference = ecoswapAmount - mwgPosAmount.\n21. Tính pmhAmount.\n22. Đọc model máy mới trên ảnh IMEI máy mới và check với \"{{MODEL_MOI}}\".\n23. Đọc IMEI máy mới trên cùng ảnh và check với \"{{IMEI_MOI}}\".\n24. Chỉ khi vượt qua toàn bộ → Approved.\n\n==================================================\nOUTPUT BẮT BUỘC\n==================================================\n\nChỉ trả về đúng MỘT JSON object hợp lệ. Không markdown/code block.\nJSON phải có ĐÚNG 18 field theo thứ tự:\n1. status\n2. reason\n3. visibleIds\n4. matchedValue\n5. exactMatch\n6. newVisibleIds\n7. newMatchedValue\n8. newExactMatch\n9. modelMoiImeiImage\n10. modelCuImage3\n11. modelMoiImage3\n12. ecoswapAmount\n13. ecoswapTotalAmount\n14. tradeInTypeImage4\n15. mwgPosAmount\n16. priceDifference\n17. pmhAmount\n18. rejectSlots\n\nvisibleIds/matchedValue/exactMatch = máy cũ.\nnewVisibleIds/newMatchedValue/newExactMatch = IMEI máy mới ở ảnh cuối.\nmodelMoiImeiImage = model máy mới thực tế đọc được trên chính ảnh IMEI máy mới.\nApproved bắt buộc exactMatch = true, newExactMatch = true và modelMoiImeiImage phải khớp \"{{MODEL_MOI}}\".\n\n==================================================\nVÍ DỤ APPROVED — CHỈ SO GIÁ THU GỐC\n==================================================\n\nVí dụ chứng từ ECOSWAP:\n* Giá thu gốc = 930.000đ\n* Trợ giá hãng/đại lý = +2.000.000đ\n* Tổng cộng = 2.930.000đ\n\nMWG_APP POS:\n* GIÁ THU CŨ CỦA BẠN = 500.000đ\n\nKết quả:\n* priceDifference = 930.000 - 500.000 = 430.000đ\n* Mệnh giá PMH làm tròn lên = 500.000đ\n* Tuyệt đối không lấy 2.930.000 - 500.000.\n\n{\n\"status\": \"Approved\",\n\"reason\": \"\",\n\"visibleIds\": [\"356789012345678\"],\n\"matchedValue\": \"356789012345678\",\n\"exactMatch\": true,\n\"newVisibleIds\": [\"359999999999999\"],\n\"newMatchedValue\": \"359999999999999\",\n\"newExactMatch\": true,\n\"modelMoiImeiImage\": \"Xiaomi 17 Ultra 16GB/512GB\",\n\"modelCuImage3\": \"iPhone 12 Pro Max\",\n\"modelMoiImage3\": \"OPPO Reno16 Pro 5G 12GB/256GB\",\n\"ecoswapAmount\": 930000,\n\"ecoswapTotalAmount\": 2930000,\n\"tradeInTypeImage4\": \"Loại 5\",\n\"mwgPosAmount\": 500000,\n\"priceDifference\": 430000,\n\"pmhAmount\": 500000,\n\"rejectSlots\": \"\"\n}\n\n==================================================\nVÍ DỤ Rejected_Hard — SHOP NHẬP SAI TỔNG CỘNG ECOSWAP\n==================================================\n\n{\n\"status\": \"Rejected_Hard\",\n\"reason\": \"Số tiền ECOSWAP shop nhập là 2.930.000đ nhưng Tổng cộng trên chứng từ ECOSWAP hình số 3 là 2.500.000đ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\",\n\"visibleIds\": [\"356789012345678\"],\n\"matchedValue\": \"356789012345678\",\n\"exactMatch\": true,\n\"newVisibleIds\": [\"359999999999999\"],\n\"newMatchedValue\": \"359999999999999\",\n\"newExactMatch\": true,\n\"modelMoiImeiImage\": \"Xiaomi 17 Ultra 16GB/512GB\",\n\"modelCuImage3\": \"iPhone 12 Pro Max\",\n\"modelMoiImage3\": \"OPPO Reno16 Pro 5G 12GB/256GB\",\n\"ecoswapAmount\": 930000,\n\"ecoswapTotalAmount\": 2500000,\n\"tradeInTypeImage4\": \"\",\n\"mwgPosAmount\": 0,\n\"priceDifference\": 0,\n\"pmhAmount\": 0,\n\"rejectSlots\": \"\"\n}\n\n==================================================\nVÍ DỤ Rejected_Hard — GIÁ THU GỐC ECOSWAP KHÔNG CAO HƠN MWG POS\n==================================================\n\n{\n\"status\": \"Rejected_Hard\",\n\"reason\": \"Giá thu gốc ECOSWAP 500.000đ không cao hơn Giá thu cũ MWG_APP POS 500.000đ. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\",\n\"visibleIds\": [\"356789012345678\"],\n\"matchedValue\": \"356789012345678\",\n\"exactMatch\": true,\n\"newVisibleIds\": [\"359999999999999\"],\n\"newMatchedValue\": \"359999999999999\",\n\"newExactMatch\": true,\n\"modelMoiImeiImage\": \"Xiaomi 17 Ultra 16GB/512GB\",\n\"modelCuImage3\": \"Galaxy A03 3G\",\n\"modelMoiImage3\": \"Galaxy A07 5G 4GB/128GB\",\n\"ecoswapAmount\": 500000,\n\"ecoswapTotalAmount\": 2500000,\n\"tradeInTypeImage4\": \"Loại 3\",\n\"mwgPosAmount\": 500000,\n\"priceDifference\": 0,\n\"pmhAmount\": 0,\n\"rejectSlots\": \"\"\n}\n\n==================================================\nVÍ DỤ Pending — TRƯỜNG HỢP ĐẶC BIỆT NGOÀI RULE\n==================================================\n\n{\n\"status\": \"Pending\",\n\"reason\": \"Chứng từ ECOSWAP không có nhãn Giá thu gốc nhưng xuất hiện một trường giá mới chưa được prompt quy định. Chuyển Admin duyệt tay. BOT_VTDĐ đã xử lý lúc HH:MM DD/MM/YYYY.\",\n\"visibleIds\": [\"356789012345678\"],\n\"matchedValue\": \"356789012345678\",\n\"exactMatch\": true,\n\"newVisibleIds\": [\"359999999999999\"],\n\"newMatchedValue\": \"359999999999999\",\n\"newExactMatch\": true,\n\"modelMoiImeiImage\": \"Xiaomi 17 Ultra 16GB/512GB\",\n\"modelCuImage3\": \"Galaxy A03 3G\",\n\"modelMoiImage3\": \"Galaxy A07 5G 4GB/128GB\",\n\"ecoswapAmount\": 0,\n\"ecoswapTotalAmount\": 0,\n\"tradeInTypeImage4\": \"Loại 3\",\n\"mwgPosAmount\": 0,\n\"priceDifference\": 0,\n\"pmhAmount\": 0,\n\"rejectSlots\": \"\"\n}\n\n==================================================\nKIỂM TRA CUỐI TRƯỚC KHI TRẢ JSON\n==================================================\n\nTrước khi trả JSON phải tự kiểm tra lại:\n\n1. Có thực sự đọc được model hình 1/2 không?\n2. Có thực sự đọc được IMEI/SN hình 1/2 không?\n3. Model hình 1/2 có khớp \"{{MODEL_CU}}\" không?\n4. IMEI/SN có khớp \"{{IMEI}}\" không?\n5. Hình 3 có thực sự là chứng từ ECOSWAP không?\n6. Model cũ hình 3 có khớp \"{{MODEL_CU}}\" không?\n7. Model cũ hình 3 có đồng nhất hình 1/2 không?\n8. Bộ nhớ máy cũ có sai hay không nếu ảnh có đủ dữ liệu?\n9. Model mới hình 3 có khớp \"{{MODEL_MOI}}\" không?\n10. ecoswapAmount có đúng là Giá thu gốc ECOSWAP hình 3 không?\n11. ecoswapTotalAmount có đúng là Tổng cộng ECOSWAP và có bằng \"{{SO_TIEN_ECOSWAP}}\" không?\n12. Có chắc chắn KHÔNG dùng Trợ giá hãng/đại lý hoặc Tổng cộng ECOSWAP để tính chênh lệch không?\n13. Hình 4 có thực sự là MWG_APP POS không?\n14. tradeInTypeImage4 có khớp \"{{LOAI_THU_VAO}}\" không?\n15. mwgPosAmount có đúng là \"GIÁ THU CŨ CỦA BẠN\" hình 4 không?\n16. ecoswapAmount > mwgPosAmount hay chưa?\n17. priceDifference có đúng bằng Giá thu gốc ECOSWAP - Giá thu cũ MWG_APP POS không?\n18. pmhAmount có đúng ngưỡng không?\n19. Approved có visibleIds không rỗng không?\n20. Approved có matchedValue không rỗng không?\n21. Approved có exactMatch = true không?\n22. Approved có pmhAmount > 0 không?\n23. Rejected có pmhAmount = 0 không?\n24. Trường hợp hiện tại có thuộc một rule rõ ràng trong prompt hay không?\n25. Nếu không thuộc rule rõ ràng hoặc có tình huống đặc biệt/mâu thuẫn chưa được quy định, status đã = \"Pending\", pmhAmount = 0 và rejectSlots = \"\" hay chưa?\n26. Giá thu gốc ECOSWAP đã được Code đối chiếu với giá chuẩn model_cu theo Loại thu vào hay chưa?\n27. Model máy mới trên ảnh IMEI máy mới có khớp \"{{MODEL_MOI}}\" và modelMoiImeiImage không rỗng khi Approved hay chưa?\n28. IMEI máy mới có khớp ảnh cuối và newExactMatch = true khi Approved hay chưa?\n29. JSON có đúng 18 field và đúng thứ tự hay chưa?\n\nChỉ sau khi kiểm tra toàn bộ mới được trả JSON.";

function ensureBundledEcoswapPromptV45315_() {
    const props = PropertiesService.getScriptProperties();
    const installedVersion = normalizeText_(props.getProperty("AI_PROMPT_CHIENGIA_ECOSWAP_BUNDLED_VERSION"));
    // Chỉ nâng Prompt ECOSWAP đúng một lần cho phiên bản 453.14.
    // Sau khi đã đánh dấu version, Admin vẫn có thể chỉnh/lưu Prompt thủ công mà không bị ghi đè lại.
    if (installedVersion === AI_BUNDLED_ECOSWAP_PROMPT_VERSION) {
        return { updated: false, version: installedVersion };
    }
    writeAiPromptProperty_("AI_PROMPT_CHIENGIA_ECOSWAP", AI_BUNDLED_ECOSWAP_PROMPT);
    props.setProperties({
        AI_PROMPT_CHIENGIA_ECOSWAP_BUNDLED_VERSION: AI_BUNDLED_ECOSWAP_PROMPT_VERSION,
        AI_PROMPT_UPDATED_AT: new Date().toISOString()
    }, false);
    return {
        updated: true,
        version: AI_BUNDLED_ECOSWAP_PROMPT_VERSION,
        length: AI_BUNDLED_ECOSWAP_PROMPT.length
    };
}

function getAiConfig() {
    const props = PropertiesService.getScriptProperties();
    ensureBundledNgoaiDsPromptV45320_();
    ensureBundledEcoswapPromptV45315_();
    const promptNgoaiDS = readAiPromptProperty_("AI_PROMPT_NGOAIDS");
    const storedChienGia = readAiPromptProperty_("AI_PROMPT_CHIENGIA");
    const storedEcoswap = readAiPromptProperty_("AI_PROMPT_CHIENGIA_ECOSWAP");
    // Migration an toàn V7:
    // - Máy ngoài DS kế thừa AI_ENABLED nếu property riêng chưa tồn tại.
    // - ECOSWAP kế thừa AI_CHIENGIA_ENABLED nếu property riêng chưa tồn tại.
    // - CPS/FPT/Viettel/Khác mặc định OFF để chuyển Admin duyệt đúng rule mới.
    const legacyNgoaiDsEnabled = props.getProperty("AI_ENABLED") === "true";
    const legacyChienGiaEnabled = props.getProperty("AI_CHIENGIA_ENABLED") === "true";
    const rawNgoaiDsEnabled = props.getProperty("AI_NGOAIDS_ENABLED");
    const rawChienGiaOtherEnabled = props.getProperty("AI_CHIENGIA_OTHER_ENABLED");
    const rawChienGiaEcoswapEnabled = props.getProperty("AI_CHIENGIA_ECOSWAP_ENABLED");
    // Nếu trước đó Prompt ECOSWAP mới đang nằm trong ô Chiến giá chung,
    // tự nhận diện để ECOSWAP dùng đúng Prompt, không cho route khác dùng nhầm.
    const legacyFieldContainsEcoswapPrompt = !storedEcoswap && isEcoswapPromptText_(storedChienGia);
    const ngoaiDsEnabled = rawNgoaiDsEnabled === null
        ? legacyNgoaiDsEnabled
        : rawNgoaiDsEnabled === "true";
    const chienGiaOtherEnabled = rawChienGiaOtherEnabled === null
        ? false
        : rawChienGiaOtherEnabled === "true";
    const chienGiaEcoswapEnabled = rawChienGiaEcoswapEnabled === null
        ? legacyChienGiaEnabled
        : rawChienGiaEcoswapEnabled === "true";
    return {
        // Ba công tắc AI độc lập.
        ngoaiDsEnabled: ngoaiDsEnabled,
        chienGiaOtherEnabled: chienGiaOtherEnabled,
        chienGiaEcoswapEnabled: chienGiaEcoswapEnabled,
        // Alias tương thích code cũ nếu còn nơi nào đọc.
        enabled: ngoaiDsEnabled,
        chienGiaEnabled: chienGiaEcoswapEnabled,
        // Mỗi route có Prompt riêng, tuyệt đối không fallback chéo.
        promptNgoaiDS: promptNgoaiDS,
        promptChienGia: legacyFieldContainsEcoswapPrompt ? "" : storedChienGia,
        promptChienGiaEcoswap: pmhEcoswapEvidencePrompt_(storedEcoswap || (legacyFieldContainsEcoswapPrompt ? storedChienGia : "")),
        promptChienGiaEcoswapVersion: props.getProperty("AI_PROMPT_CHIENGIA_ECOSWAP_BUNDLED_VERSION") || ""
    };
}

function isAiEnabledForRequest_(aiConfig, loaiYeuCau, doiThu) {
    aiConfig = aiConfig || getAiConfig();
    const flow = normalizeFlowCode_(loaiYeuCau || "NgoaiDS");
    if (flow !== "ChienGia")
        return !!aiConfig.ngoaiDsEnabled;
    const competitor = normalizeChienGiaCompetitor_(doiThu || "");
    if (competitor === "ECOSWAP")
        return !!aiConfig.chienGiaEcoswapEnabled;
    // CPS/FPT/Viettel/Khác dùng công tắc riêng, mặc định OFF theo rule vận hành hiện tại.
    return !!aiConfig.chienGiaOtherEnabled;
}

function pmhEcoswapEvidencePrompt_(prompt) {
    if (!prompt)
        return prompt;
    const rule = "Loại 1 đến 5+ chỉ dùng để so loại siêu thị khai với chứng từ MWG_APP POS. Tính chênh lệch từ giá thu gốc ECOSWAP trên hình 3 và giá thu cũ MWG_APP POS trên hình 4. Bỏ qua mọi chỉ dẫn tra hoặc đối chiếu giá chuẩn theo model, bộ nhớ hay loại.";
    const current = prompt
        .replace("BƯỚC 14 — ĐỐI CHIẾU GIÁ THU GỐC ECOSWAP VỚI BẢNG GIÁ HỆ THỐNG", "BƯỚC 14 — XÁC NHẬN GIÁ THU GỐC ECOSWAP TRÊN CHỨNG TỪ")
        .replace(/^Code backend sẽ lấy giá chuẩn từ sheet model_cu.*\r?\n/gm, "")
        .replace(/^\* Nếu Giá thu gốc trên ảnh khác giá chuẩn hệ thống: Rejected_Hard\.\r?\n/gm, "")
        .replace(/^\* Việc đối chiếu giá chuẩn cuối cùng do Code backend quyết định\.\r?\n/gm, "")
        .replace(/^26\. Giá thu gốc ECOSWAP đã được Code đối chiếu với giá chuẩn model_cu theo Loại thu vào hay chưa\?/gm, "26. Giá thu gốc ECOSWAP có đúng dòng trên chứng từ hình 3 hay chưa?")
        .trim();
    return current.endsWith(rule) ? current : current + "\n\n" + rule;
}
return {evaluateWithGemini,validateAiApprovalBeforePin_,validateNewImeiApprovalBeforePin_,validateChienGiaAiPricingBeforePin_,buildTradeInModelEntry_,verifyModelInCurrentTradeInList_,applyServerTradeInListGuard_,applyNewDeviceModelDecisionGuard_,getAiConfig,isAiEnabledForRequest_,normalizeRejectSlots_,parsePmhAmountFromMenhGia_};
};
