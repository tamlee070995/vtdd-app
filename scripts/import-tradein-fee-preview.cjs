const fs = require("node:fs");
const path = require("node:path");
const load = require("./pmh-runtime-loader.cjs");

const folder = path.resolve(process.argv[2] || ".codex-run/fee-preview");
const read = name => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
const output = (name, data) => fs.writeFileSync(path.join(folder, name), JSON.stringify(data));
const backend = read("gas-backend.snapshot.json");
const books = read("gas-source-books.json");
const table = name => {
  const [header, ...rows] = backend.sheets[name];
  return rows.map(([, cells]) => Object.fromEntries(header[1].map((key, index) => [key, cells[index] ?? ""])));
};
const bookRows = number => read(`gas-book-${number}.json`).flatMap(([, rows]) => rows).slice(1);
const str = value => String(value ?? "").trim();
const identifier = value => str(value).replace(/\.0$/, "").replace(/\s+/g, "").toUpperCase();
const grade = value => str(value).match(/[1-5]\s*\+?$/)?.[0].replace(/\s/g, "") ?? "";
const yes = value => value === true || /^(true|1)$/i.test(str(value));
const cash = value => typeof value === "number" ? Math.round(value) : Number(str(value).replace(/[^\d-]/g, "")) || 0;
const localDate = value => {
  if (typeof value === "number") return new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000)).toISOString().slice(0, 10);
  const raw = str(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return match ? [match[3], ...match.slice(1, 3).reverse().map(part => part.padStart(2, "0"))].join("-") : "";
};
const timestamp = value => {
  const day = localDate(value);
  if (!day) return "";
  const [, hour = "0", minute = "00", second = "00"] = str(value).match(/[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/) || [];
  return new Date(`${day}T${hour.padStart(2, "0")}:${minute}:${second}+07:00`).toISOString();
};
const periodKey = value => str(value).replace(/^(\d{2})\/(\d{4})$/, "$2-$1");
const range = (from, to) => ({ from: localDate(from) || "0000-01-01", to: localDate(to) || "9999-12-31" });
const parts = (base, brand, mwg) => ({ base: cash(base), brand: cash(brand), mwg: cash(mwg) });
const prices = [];
const listPrices = [];
const periodsByFile = new Map();

for (const [index, { row, headers }] of books.entries()) {
  if (!index || !yes(row[7])) continue;
  const window = range(row[5], row[6]);
  periodsByFile.set(row[2], window);
  const rows = bookRows(index);
  if (row[1] === "LIST_PRICE") {
    for (const [sku, , amount] of rows) if (str(sku) && cash(amount) > 0) listPrices.push({ ...window, sku: str(sku), amount: cash(amount) });
  }
  if (row[1] === "MODEL_PRICE_BASE") {
    const models = Object.create(null);
    for (const cells of rows) {
      const name = str(cells[0]);
      if (!name || models[name]) continue;
      const grades = {};
      for (const key of ["1", "2", "3", "4", "5", "5+"]) {
        const base = headers.indexOf("LOẠI " + key);
        const extra = headers.indexOf("LOẠI " + key + "-MWG");
        if (base >= 0 && str(cells[base])) grades[key] = { base: cash(cells[base]), mwg: cash(cells[extra]) };
      }
      if (Object.keys(grades).length) models[name] = { platform: /IPHONE|IPAD|APPLE|MACBOOK/i.test(name) ? "APPLE" : "ANDROID", grades };
    }
    prices.push({ ...window, partner: str(row[11]), gradeCount: Number(row[12]) || (headers.includes("LOẠI 5+") ? 6 : 5), models });
  }
}

const rules = table("PRICE_RULES").filter(row => yes(row.ACTIVE) && row.PRICE_TYPE === "MODEL_PRICE_BASE").map(row => ({
  ...range(row.VALID_FROM, row.VALID_TO), program: str(row.PROGRAM_KEY), partner: str(row.PARTNER_CODE),
  rule: { percent: Number(str(row.SUPPORT_PERCENT).replace(",", ".")) || 0, min: cash(row.SUPPORT_MIN), max: cash(row.SUPPORT_MAX),
    blockedPlatform: ["APPLE", "ANDROID"].includes(row.NO_SUPPORT_PLATFORM) ? row.NO_SUPPORT_PLATFORM : undefined },
}));
const transactions = [];
const caseRows = table("CASES");
const allowedIdentifier = load("lib/tradein-fee-workflow.ts").validFeeIdentifier;
const referenceKey = (imei, date, partner) => JSON.stringify([imei,date,partner]);
const references = new Map(caseRows.filter(row => row.CASE_TYPE === "LECH_PHI" && row.CALC_STATE !== "PENDING_DATA" &&
  !row.CALC_ERROR_CODE && row.DIRECTION && grade(row.ACTUAL_GRADE))
  .map(row => [referenceKey(identifier(row.IMEI),localDate(row.TRANSACTION_DATE),str(row.PARTNER_CODE)), {
    date:localDate(row.TRANSACTION_DATE), partner:str(row.PARTNER_CODE),
    model: row.ACTUAL_MODEL, grade: grade(row.ACTUAL_GRADE), actual: parts(row.ACTUAL_BASE, row.ACTUAL_BRAND_SUPPORT, row.ACTUAL_MWG_SUPPORT),
    amount: cash(row.ORIGINAL_FEE_AMOUNT || row.FEE_AMOUNT),
    direction: ({ RECOVER: "recover", PAY_CUSTOMER: "pay" })[row.DIRECTION] || "none",
  }]));

const files = fs.readdirSync(folder).filter(name => /^gas-transactions-\d+\.json$/.test(name)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
if (files.length !== 27) throw new Error("Thiếu phần sao chép bảng giao dịch.");
let sourceRows = 0;
for (const [index, file] of files.entries()) {
  for (const row of read(file).slice(index === 0 ? 1 : 0)) {
    const [program, warehouse, rawDate, , newModel, newImei, sku, oldModel, oldImei, originalGrade, base, brand, , mwg, inspection, creator, partnerRaw] = row;
    if (!row.some(value => value !== null && value !== "")) continue;
    sourceRows++;
    const [newCode,oldCode] = [newImei,oldImei].map(identifier).map(value=>allowedIdentifier(value)?value:"");
    const imei=oldCode||newCode;
    if (!imei) continue;
    const [, code, name] = str(partnerRaw).match(/^([^\-]+)\s*-\s*(.+)$/) || [];
    const partner = str(code || partnerRaw);
    const date=localDate(rawDate);
    transactions.push({ imei, oldImei:oldCode,newImei:newCode,date,label:"",program:str(program),partner,
      partnerName: str(name || partnerRaw), oldModel: str(oldModel), oldGrade: grade(originalGrade),
      sku: str(sku), original: parts(base, brand, mwg), newModel: str(newModel), warehouse: str(warehouse), inspection: str(inspection), creator: str(creator),
      riskTransferAllowed: partner !== "25264",
      reference: references.get(referenceKey(imei,date,partner)),
    });
  }
}
const aliasesInSource = new Set(transactions.flatMap(row => [row.oldImei,row.newImei]).filter(Boolean));
const sourceTransactions = transactions.length;
for (const row of caseRows) {
  const imei = identifier(row.IMEI);
  const day = localDate(row.TRANSACTION_DATE);
  if (aliasesInSource.has(imei) || !allowedIdentifier(imei) || !day || !row.OLD_PRODUCT_NAME) continue;
  const partner = str(row.PARTNER_CODE);
  transactions.push({ imei, oldImei:imei,newImei:"", historical: true, date: day, label: "", program: row.PROGRAM_NAME, partner,
    partnerName: row.PARTNER_NAME, oldModel: row.OLD_PRODUCT_NAME, oldGrade: grade(row.ORIGINAL_GRADE),
    sku: row.OLD_PRODUCT_CODE, original: parts(row.ORIGINAL_BASE,row.ORIGINAL_BRAND_SUPPORT,row.ORIGINAL_MWG_SUPPORT),
    newModel: row.NEW_PRODUCT_NAME, warehouse: row.SNAPSHOT_WAREHOUSE, inspection: row.SNAPSHOT_INSPECTION_ID, creator: str(row.SNAPSHOT_CREATOR),
    riskTransferAllowed: partner !== "25264", reference: references.get(referenceKey(imei,day,partner)) });
}
output("fee-gas-snapshot.json", { full: true, transactions, prices, rules, listPrices });

const mode = { LECH_PHI: "difference", XUAT_TRA_TRUC_TIEP: "return", XUAT_THIEU_HUT_TRUC_TIEP: "shortage", CHUYEN_RUI_RO_TRUC_TIEP: "risk" };
const status = {
  WAITING_CATEGORY: "category", WAITING_PARTNER: "partner", WAITING_PBH_FINAL: "pbh", NEED_MORE_INFO: "supplement", ERROR: "category",
  PARTNER_FULL_SUPPORT: "done", PARTNER_PARTIAL_SUPPORT: "done", PARTNER_NO_SUPPORT: "done", PBH_RECOVERY_COMPLETED: "done",
  RISK_TRANSFERRED: "done", RETURNED: "done", SHORTAGE_EXPORTED: "done", COMPLETED: "done",
};
const decisions = { FULL: "full", PARTIAL: "partial", NONE: "none", RISK_TRANSFER: "risk" };
const auditLabel = {
  CREATE_CASE: "Lập hồ sơ", CREATE_CASE_DIRECT_FINAL: "Lập và hoàn tất hồ sơ", CREATE_CASE_PENDING: "Lập hồ sơ chờ dữ liệu",
  RECALCULATE_READY: "Tính lại phí", PBH_EDIT_CASE: "Phòng bảo hành sửa hồ sơ", PARTNER_DECISION: "Đối tác phản hồi",
  CATEGORY_DECISION: "Ngành hàng xử lý", SLA_OVERDUE_NOTIFY: "Nhắc quá hạn", EARLY_FINAL_TRANSITION: "Hoàn tất sớm",
  UPDATE_RECOVERY_STAFF: "Cập nhật nhân viên truy thu", ZERO_FEE_ROUTE_TO_PBH: "Chuyển Phòng bảo hành xử lý phí 0 đ",
};
const periodByCase = new Map(table("CASE_PERIOD_MAP").map(row => [row.CASE_ID, periodKey(row.PROCESSING_PERIOD)]));
const sourcePeriods = table("PROCESSING_PERIODS");
const openPeriods = new Set(sourcePeriods.filter(row => row.STATUS === "OPEN").map(row => periodKey(row.PERIOD)));
const accounts = read(fs.existsSync(path.join(folder,"accounts-gas.json")) ? "accounts-gas.json" : "accounts.json");
const userIds = new Map(backend.sheets["USERS-A"].slice(1));
const warranty = backend.sheets["USERS-DH"].slice(1).find(([, fields]) => fields[1] === "WARRANTY" && yes(fields[4]));
const warrantyId = warranty && userIds.get(warranty[0])?.[0];
if (!warrantyId) throw new Error("Chưa xác định được tài khoản Phòng bảo hành trong bảng gốc.");
const partnerCodes = [...new Set(caseRows.map(row => str(row.PARTNER_CODE)).filter(Boolean))].sort().reverse();
let partnerIdx = 0;
for (const account of accounts) {
  if (account.role === "partner") account.partner = partnerCodes[partnerIdx++];
}
output("accounts-gas.json", accounts);

const storeName = process.argv[3] || "workbench-gas.sqlite";
process.env.VTDD_TRADEIN_FEE_DB = path.join(folder, storeName);
if (fs.existsSync(process.env.VTDD_TRADEIN_FEE_DB)) throw new Error("Xin dùng tên kho mới để giữ bản thử đang có.");
const { feeTransaction, tradeinFeeDatabase } = load("lib/tradein-fee-db.ts");
const db = tradeinFeeDatabase();
const visibility = new Map();
feeTransaction(db, () => {
  const addCase = db.prepare("INSERT INTO fee_cases(id,owner,partner,imei,partner_visible,status,revision,created_at,updated_at,completed_at,payload) VALUES(?,?,?,?,?,?,?,?,?,?,?)");
  const addEvent = db.prepare("INSERT INTO fee_events(case_id,actor,at,label,from_status,to_status,note,partner_visible) VALUES(?,?,?,?,?,?,?,?)");
  const addStatus = db.prepare("INSERT INTO fee_gas_event_status VALUES(?,?)");
  for (const row of caseRows) {
    const next = status[row.STATUS], type = mode[row.CASE_TYPE];
    const revision = Number(row.VERSION) || 1;
    const partner = str(row.PARTNER_CODE);
    const period = periodByCase.get(row.CASE_ID) || "";
    const oldGrade = grade(row.ORIGINAL_GRADE), actualGrade = grade(row.ACTUAL_GRADE);
    const internalOnly = partner === "25264" && ["1","2"].includes(oldGrade) && ["3","4","5"].includes(actualGrade);
    const pending = row.CALC_STATE === "PENDING_DATA" || Boolean(row.CALC_ERROR_CODE);
    const shared = Boolean(partner && period && !internalOnly && !pending && !["category","supplement"].includes(next));
    const ready = !pending && (Boolean(row.DIRECTION) || type !== "difference");
    if (!next || !type || !identifier(row.IMEI) || !timestamp(row.CREATED_AT)) throw new Error("Có hồ sơ thiếu thông tin nhận dạng hoặc tình trạng cần đối chiếu.");
    if (row.EVIDENCE_URLS) throw new Error("Có chứng từ cần bổ sung vào bước sao chép.");
    const original = { ...parts(row.ORIGINAL_BASE,row.ORIGINAL_BRAND_SUPPORT,row.ORIGINAL_MWG_SUPPORT), total: cash(row.ORIGINAL_TOTAL) };
    const actual = { ...parts(row.ACTUAL_BASE,row.ACTUAL_BRAND_SUPPORT,row.ACTUAL_MWG_SUPPORT), total: cash(row.ACTUAL_TOTAL) };
    const amount = cash(row.ORIGINAL_FEE_AMOUNT || row.FEE_AMOUNT);
    const calculation = !ready ? null : type === "difference"
      ? { mode: type, original, actual, rawDifference: cash(row.DIFFERENCE), amount,
        direction: ({ RECOVER: "recover", PAY_CUSTOMER: "pay" })[row.DIRECTION] || "none", brandBlocked: false }
      : { mode: type, beforeRounding: type === "return" ? original.total : amount, amount };
    const decision = decisions[row.PARTNER_DECISION || row.CATEGORY_DECISION] || (next === "done" ? "complete" : "");
    const settlement = next === "done" ? { decision, supported: cash(row.PARTNER_SUPPORT_AMOUNT), remaining: cash(row.REMAINING_AMOUNT) } : null;
    const body = {
      ownerName: row.CREATED_NAME || row.CREATED_BY, oldModel: row.OLD_PRODUCT_NAME, oldGrade,
      mode: type, model: row.ACTUAL_MODEL, grade: actualGrade, date: localDate(row.TRANSACTION_DATE),
      program: row.PROGRAM_NAME, pricePeriod: periodsByFile.get(row.PRICE_SOURCE_FILE_ID) || { from: "", to: "" }, note: row.PBH_NOTE,
      calculation, calculationIssue: row.CALC_ERROR_MESSAGE, internalOnly, riskAllowed: partner !== "25264", categoryFirst: false, sourceCreator: str(row.SNAPSHOT_CREATOR),
      supplementReady: false, settlement, gas: { status: row.STATUS, revision, period, periodOpen: openPeriods.has(period),
        partnerName: row.PARTNER_NAME, partnerReason: row.PARTNER_REASON, categoryReason: row.CATEGORY_REASON,
        newModel: row.NEW_PRODUCT_NAME, warehouse: row.SNAPSHOT_WAREHOUSE, inspection: row.SNAPSHOT_INSPECTION_ID },
    };
    const owner = str(row.CREATED_BY).toLowerCase() === str(warrantyId).toLowerCase() ? "pbh-thu" : "gas:" + row.CREATED_BY;
    addCase.run(row.CASE_ID, owner, partner, identifier(row.IMEI), Number(shared), next, revision,
      timestamp(row.CREATED_AT), timestamp(row.UPDATED_AT), timestamp(row.COMPLETED_AT) || null, JSON.stringify(body));
    visibility.set(row.CASE_ID, { shared, state: next });
  }
  for (const row of table("CASE_LOG")) {
    const record = visibility.get(row.CASE_ID);
    if (!record) throw new Error("Có dòng lịch sử thiếu hồ sơ tương ứng.");
    const next = status[row.TO_STATUS] || record.state;
    const shared = record.shared && (row.ROLE === "PARTNER" || row.TO_STATUS === "WAITING_PARTNER" || row.ACTION === "SLA_OVERDUE_NOTIFY");
    const event = addEvent.run(row.CASE_ID, row.BY_NAME || row.BY_USER || "Hệ thống", timestamp(row.AT),
      auditLabel[row.ACTION] || row.ACTION, status[row.FROM_STATUS] || null, next, row.DETAIL, Number(shared));
    if (row.TO_STATUS) addStatus.run(event.lastInsertRowid, row.TO_STATUS);
  }
  const active = caseRows.filter(row => status[row.STATUS] !== "done").length;
  db.prepare("INSERT INTO fee_gas_snapshot VALUES('summary',?)").run(JSON.stringify({
    capturedAt: backend.capturedAt, cases: caseRows.length, active, periods: sourcePeriods.map(row => periodKey(row.PERIOD)),
  }));
});
console.log(JSON.stringify({ cases: caseRows.length, events: table("CASE_LOG").length, sourceRows, sourceTransactions, historicalLookups: transactions.length-sourceTransactions,
  dateRange: [...new Set(transactions.map(row => row.date).filter(Boolean))].sort().filter((_, i, all) => i === 0 || i === all.length - 1),
  catalogs: prices.length, listPrices: listPrices.length, rules: rules.length,
  partnerCounts: Object.fromEntries(partnerCodes.map(code => [code, db.prepare("SELECT count(*) AS n FROM fee_cases WHERE partner=? AND partner_visible=1").get(code).n])) }));
db.close();
