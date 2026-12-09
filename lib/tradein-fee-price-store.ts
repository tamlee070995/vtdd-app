import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { feeTransaction, tradeinFeeDatabase } from "./tradein-fee-db";
import { FEE_GRADE_SIX_DEFAULT_PARTNER, feePriceExpired, feePriceKey, feeProgramCode, feeSourcePriceKey, gradeKeys, sameFeePriceSeries, type FeeListedPrice, type FeeModelMapping, type FeePriceBook, type FeePriceDetail,
  type FeePriceScope, type FeePriceSheet, type FeePriceVersion, type FeeProgramRule } from "./tradein-fee-price-types";
import { FeeWorkflowError, type FeeActor } from "./tradein-fee-workflow";
import { tradeinFeeLive } from "./tradein-fee-mode";
import { dropRecord, putRecord, record, records, requireFee, feeWriteAllowed } from "./tradein-fee-system";

type PriceRow = { id: string; kind: FeePriceScope["kind"]; partner: string; program: string; grade_count: FeePriceScope["gradeCount"];
  valid_from: string; valid_to: string; state: FeePriceVersion["state"] | "published-grade-six"; previous_id: string | null; filename: string;
  uploader: string; uploaded_at: string; digest: string; rows: number; warnings: string; payload: string };
type RuleChange = { id: string; value: FeeProgramRule };
type MappingChange = { id: string; value: FeeModelMapping };
export const feeAppleModel = /IPHONE|IPAD|IPOD|APPLE|WATCH SERIES|MACBOOK|IMAC|MAC MINI|MAC PRO|AIRPODS|AIRTAG|VISION PRO/i;
const value = (raw: unknown) => typeof raw === "string" ? raw.trim() : "";
export const outsideFeePriceRetention=(end:string)=>tradeinFeeLive()&&feePriceExpired(end);
const day = (raw: unknown) => {
  const text = value(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const date = new Date(text + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : "";
};
export function feePriceDates(fromRaw: unknown, toRaw: unknown) {
  const from = day(fromRaw), to = day(toRaw);
  if (!from || !to || from > to) throw new FeeWorkflowError("Xin chọn ngày bắt đầu và ngày hết hiệu lực hợp lệ.");
  return { from, to };
}

export function feePricingAccess(actor: FeeActor) {
  requireFee(actor,"SOURCES.VIEW");
}

function partnerCode(raw: unknown) {
  const partner = value(raw);
  if (partner && !/^\d{2,15}$/.test(partner)) throw new FeeWorkflowError("Mã đối tác phải từ 2 tới 15 chữ số.");
  return partner;
}

function programCode(raw: unknown, required = false) {
  const program = value(raw);
  if ((!program && required) || (program && !/^[0-9]{2,10}$/.test(program))) throw new FeeWorkflowError("Xin nhập mã chương trình từ 2 tới 10 chữ số.");
  return program;
}

export function feeUploadScope(form: FormData): FeePriceScope {
  const dates = feePriceDates(form.get("from"), form.get("to"));
  const kind = form.get("kind");
  if (kind !== "list" && kind !== "model") throw new FeeWorkflowError("Xin chọn loại bảng giá.");
  if (kind === "list") return { ...dates, kind, partner: "", program: "", gradeCount: 0 };
  const count = Number(form.get("gradeCount"));
  if (count !== 1 && count !== 5 && count !== 6) throw new FeeWorkflowError("Xin chọn cách phân loại của bảng giá.");
  const partner=partnerCode(form.get("partner"));
  return { ...dates, kind, partner: partner||(count===1?FEE_GRADE_SIX_DEFAULT_PARTNER:""), program: programCode(form.get("program")), gradeCount: count };
}

function rowVersion(row: PriceRow): FeePriceVersion {
  return { id: row.id, name: row.filename, actor: row.uploader, at: row.uploaded_at,
    state: row.state==="published-grade-six"?"published":row.state, rows: row.rows,
    kind: row.kind, partner: row.partner, program: row.program, gradeCount: row.grade_count, from: row.valid_from, to: row.valid_to,
    warnings: JSON.parse(row.warnings) };
}
// Older releases only load rows marked "published" and cannot decode the supplemental price column.
const publishedState = (count: FeePriceScope["gradeCount"]) => count===1 ? "published-grade-six" : "published";
function priceRow(db: DatabaseSync, id: string) {
  const row = db.prepare("SELECT * FROM fee_price_versions WHERE id=?").get(id) as unknown as PriceRow | undefined;
  if (!row) throw new FeeWorkflowError("Chưa tìm thấy bản bảng giá.", 404);
  return row;
}
function history(db: DatabaseSync, item: string, actor: FeeActor, label: string, detail = "") {
  db.prepare("INSERT INTO fee_price_history(item,actor,at,label,detail) VALUES(?,?,?,?,?)").run(item, actor.id, new Date().toISOString(), label, detail);
}
const overlap = (a: FeePriceScope, b: FeePriceScope) => sameFeePriceSeries(a,b) &&
  a.from <= b.to && b.from <= a.to;
const exact = (a: FeePriceScope, b: FeePriceScope) => a.from === b.from && a.to === b.to;

function versions(db: DatabaseSync) {
  return (db.prepare("SELECT id,kind,partner,program,grade_count,valid_from,valid_to,state,filename,uploader,uploaded_at,rows,warnings FROM fee_price_versions ORDER BY uploaded_at DESC,rowid DESC")
    .all() as unknown as PriceRow[]).map(rowVersion);
}

export function listFeePriceVersions(actor: FeeActor, db = tradeinFeeDatabase()) {
  feePricingAccess(actor);
  return versions(db).filter(row => row.state !== "archived" && !outsideFeePriceRetention(row.to));
}

export function getFeePriceVersion(actor: FeeActor, id: string, db = tradeinFeeDatabase()): FeePriceDetail {
  feePricingAccess(actor);
  const row = priceRow(db, id);
  if(row.state==="archived"||outsideFeePriceRetention(row.valid_to)) throw new FeeWorkflowError("Bảng giá đã qua hạn lưu.",404);
  const log = feePriceHistory(id,db);
  return { ...rowVersion(row), preview: (JSON.parse(row.payload) as FeePriceSheet["cells"]).slice(0, 12), history: log };
}

export function feePriceHistory(id:string,db=tradeinFeeDatabase()) {
  return db.prepare("SELECT replace(label, 'trợ giá GAS', 'trợ giá gốc') AS label,actor,at FROM fee_price_history WHERE item=? ORDER BY seq DESC LIMIT 40").all(id) as FeePriceDetail["history"];
}

export function archiveExpiredFeePrices(now=new Date(), db=tradeinFeeDatabase()) {
  const expired=db.prepare("SELECT id,valid_to FROM fee_price_versions WHERE state!='archived'").all()
    .filter(row=>feePriceExpired(String(row.valid_to),now));
  const expiredRules=db.prepare("SELECT id, json_extract(data,'$.to') AS valid_to FROM fee_price_rules").all()
    .filter(row=>feePriceExpired(String(row.valid_to),now));
  if(!expired.length&&!expiredRules.length)return;
  feeTransaction(db,()=>{
    const at=now.toISOString();
    for(const row of expired){
      const current=priceRow(db,String(row.id));
      if(current.state==="archived"||!feePriceExpired(current.valid_to,now))continue;
      db.prepare("INSERT INTO fee_price_archive VALUES(?,?,?)").run(current.id,current.payload,at);
      db.prepare("UPDATE fee_price_versions SET state='archived',payload='[]' WHERE id=?").run(current.id);
      db.prepare("INSERT INTO fee_price_history(item,actor,at,label,detail) VALUES(?,?,?,?,?)")
        .run(current.id,"Hệ thống",at,"Lưu trữ bảng đã qua hạn","");
    }
    for(const row of expiredRules){
      const id=String(row.id);
      const payload=db.prepare("SELECT data FROM fee_price_rules WHERE id=?").get(id)?.data;
      if(typeof payload!=="string"||!feePriceExpired((JSON.parse(payload) as FeeProgramRule).to,now))continue;
      db.prepare("INSERT INTO fee_price_rule_archive VALUES(?,?,?)").run(id,payload,at);
      db.prepare("DELETE FROM fee_price_rules WHERE id=?").run(id);
      db.prepare("INSERT INTO fee_price_history(item,actor,at,label,detail) VALUES(?,?,?,?,?)")
        .run(id,"Hệ thống",at,"Lưu trữ mức trợ giá đã qua hạn","");
    }
  });
}

let retirementTimer: ReturnType<typeof setInterval> | undefined;
export function startFeePriceRetirement() {
  if(retirementTimer||!tradeinFeeLive()||!process.env.VTDD_TRADEIN_FEE_DB)return;
  const sweep=()=>{
    try{archiveExpiredFeePrices();}
    catch(error){console.error("Chưa lưu trữ được bảng giá đã qua hạn.",error);}
  };
  sweep();
  retirementTimer=setInterval(sweep,60*60*1000);
  retirementTimer.unref();
}

export function changeFeeSourcePrice(actor:FeeActor, source:FeePriceVersion, disabled:boolean, db=tradeinFeeDatabase()) {
  requireFee(actor,"SOURCES.ROLLBACK");
  feeWriteAllowed(actor,db);
  feeTransaction(db,()=>{
    const key=feeSourcePriceKey(source.kind,source);
    if(disabled)putRecord("disabled-source-price",key,true,db);
    else dropRecord("disabled-source-price",key,db);
    history(db,source.id,actor,disabled?"Ngưng dùng bảng giá gốc":"Dùng lại bảng giá gốc");
  });
}

export function saveFeePriceDraft(actor: FeeActor, scope: FeePriceScope, filename: string, parsed: FeePriceSheet, db = tradeinFeeDatabase()) {
  requireFee(actor,scope.program?"RULES.SPECIAL_PRICE":"SOURCES.UPLOAD");
  feeWriteAllowed(actor,db);
  if(outsideFeePriceRetention(scope.to)) throw new FeeWorkflowError("Bảng giá đã hết hiệu lực quá ba tháng.");
  const payload = JSON.stringify(parsed.cells);
  const digest = createHash("sha256").update(payload).digest("hex");
  const name = filename.replace(/[\p{Cc}<>/\\]/gu, "_").slice(0, 160) || "Bang-gia";
  const id = feeTransaction(db, () => {
    const old = db.prepare(`SELECT id FROM fee_price_versions WHERE state='draft' AND uploader=? AND kind=? AND
      partner=? AND program=? AND grade_count=? AND valid_from=? AND valid_to=? AND digest=?`).get(
      actor.id, scope.kind, scope.partner, scope.program, scope.gradeCount, scope.from, scope.to, digest);
    if (old) return String(old.id);
    const id = randomUUID();
    db.prepare(`INSERT INTO fee_price_versions(id,kind,partner,program,grade_count,valid_from,valid_to,state,
      filename,uploader,uploaded_at,digest,rows,warnings,payload) VALUES(?,?,?,?,?,?,?,'draft',?,?,?,?,?,?,?)`)
      .run(id, scope.kind, scope.partner, scope.program, scope.gradeCount, scope.from, scope.to, name, actor.id, new Date().toISOString(),
        digest, parsed.cells.length, JSON.stringify(parsed.warnings), payload);
    history(db, id, actor, "Đọc và kiểm tra tập tin");
    return id;
  });
  return getFeePriceVersion(actor, id, db);
}

export function changeFeePriceVersion(actor: FeeActor, id: string, action: "apply" | "withdraw" | "discard" | "dates",
  base: FeePriceVersion[], data: Record<string, unknown>, db = tradeinFeeDatabase()) {
  requireFee(actor,action==="withdraw"?"SOURCES.ROLLBACK":action==="apply"?"SOURCES.PUBLISH":"SOURCES.VIEW");
  feeWriteAllowed(actor,db);
  feeTransaction(db, () => {
    const current = priceRow(db, id);
    if(action!=="apply"&&action!=="withdraw")requireFee(actor,current.program?"RULES.SPECIAL_PRICE":"SOURCES.UPLOAD");
    if(current.state==="archived"||outsideFeePriceRetention(current.valid_to))throw new FeeWorkflowError("Bảng giá đã qua hạn lưu.",409);
    if (action === "dates") {
      if (current.state !== "draft") throw new FeeWorkflowError("Chỉ sửa ngày hiệu lực của bản nháp.", 409);
      const { from, to } = feePriceDates(data.from, data.to);
      if(outsideFeePriceRetention(to))throw new FeeWorkflowError("Bảng giá đã hết hiệu lực quá ba tháng.");
      if (from === current.valid_from && to === current.valid_to) return;
      db.prepare("UPDATE fee_price_versions SET valid_from=?,valid_to=? WHERE id=?").run(from, to, id);
      history(db, id, actor, "Sửa kỳ hiệu lực", from + " – " + to);
    } else if (action === "apply") {
      if (current.state === publishedState(current.grade_count)) return;
      if (current.state !== "draft") throw new FeeWorkflowError("Chỉ áp dụng được bản còn nháp.", 409);
      const scope = rowVersion(current);
      if (scope.from !== data.from || scope.to !== data.to) throw new FeeWorkflowError("Kỳ hiệu lực vừa thay đổi. Xin mở lại bản nháp.", 409);
      const active = versions(db).filter(item => item.state === "published" && !outsideFeePriceRetention(item.to) && overlap(scope, item));
      const conflicts = [...base.filter(item => item.state==="source"&&overlap(scope, item)), ...active];
      const incompatible = conflicts.find(item => !exact(scope, item));
      if (incompatible) throw new FeeWorkflowError(`Kỳ hiệu lực chồng ngày với ${incompatible.name} (${incompatible.from} – ${incompatible.to}). Xin sửa ngày hiệu lực.`, 409);
      if (conflicts.length && data.replace !== true) throw new FeeWorkflowError("Kỳ này đã có bảng giá. Xin xác nhận thay bảng đang dùng.", 409);
      const previous = active[0]?.id ?? null;
      if (previous) {
        db.prepare("UPDATE fee_price_versions SET state='superseded' WHERE id=?").run(previous);
        history(db, previous, actor, "Được thay bằng bản mới", id);
      }
      db.prepare("UPDATE fee_price_versions SET state=?,previous_id=? WHERE id=?").run(publishedState(current.grade_count), previous, id);
      history(db, id, actor, "Áp dụng bảng giá");
    } else {
      if (current.state === "withdrawn") return;
      if (current.state !== (action === "discard" ? "draft" : publishedState(current.grade_count))) throw new FeeWorkflowError("Bản này đã đổi tình trạng. Xin tải lại danh sách.", 409);
      db.prepare("UPDATE fee_price_versions SET state='withdrawn' WHERE id=?").run(id);
      if (action === "withdraw" && current.previous_id && !outsideFeePriceRetention(priceRow(db,current.previous_id).valid_to)) {
        db.prepare("UPDATE fee_price_versions SET state=? WHERE id=? AND state='superseded'").run(publishedState(current.grade_count), current.previous_id);
        history(db, current.previous_id, actor, "Áp dụng lại sau khi thu hồi bản thay", id);
      }
      history(db, id, actor, action === "discard" ? "Bỏ bản nháp" : "Thu hồi bảng giá");
    }
  });
  return getFeePriceVersion(actor, id, db);
}

export function feeRuleKey(entry: FeeProgramRule) {
  return JSON.stringify([entry.program, entry.partner, entry.from, entry.to]);
}
export function feeMappingKey(entry: FeeModelMapping) {
  return JSON.stringify([feePriceKey(entry.raw), entry.partner, entry.program, ...(entry.sku ? [entry.sku] : [])]);
}

export function saveFeeRule(actor: FeeActor, input: Record<string, unknown>, db = tradeinFeeDatabase(), originalKeys: ReadonlySet<string> = new Set()) {
  requireFee(actor,"RULES.PROGRAM");
  feeWriteAllowed(actor,db);
  const limits = feePriceDates(input.from, input.to);
  if(outsideFeePriceRetention(limits.to))throw new FeeWorkflowError("Trợ giá đã qua hạn lưu ba tháng.");
  const percent = input.percent, min = input.min, max = input.max, blockedPlatform = input.blockedPlatform;
  if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100 ||
    typeof min !== "number" || !Number.isSafeInteger(min) || min < 0 ||
    typeof max !== "number" || !Number.isSafeInteger(max) || max < 0 || max > 1_000_000_000 ||
    min > 1_000_000_000 || (max > 0 && min > max) ||
    !["","APPLE","ANDROID"].includes(value(blockedPlatform))) {
    throw new FeeWorkflowError("Xin coi lại tỉ lệ và mức trợ giá thấp nhất, cao nhất.");
  }
  const item: FeeProgramRule = { ...limits, program: programCode(input.program, true), partner: partnerCode(input.partner),note:value(input.note).slice(0,600),
    rule: { percent, min, max, blockedPlatform: blockedPlatform === "APPLE" || blockedPlatform === "ANDROID" ? blockedPlatform : undefined } };
  const key = feeRuleKey(item);
  const previousKey = value(input.previousId);
  feeTransaction(db, () => {
    const find = db.prepare("SELECT 1 FROM fee_price_rules WHERE id=?");
    if (previousKey&&!find.get(previousKey)&&!originalKeys.has(previousKey)) {
      throw new FeeWorkflowError("Mức trợ giá đang sửa đã đổi hoặc đã được gỡ. Xin tải lại danh sách.",409);
    }
    const disabled = previousKey&&record<boolean>("disabled-rule",previousKey,db);
    if (previousKey&&previousKey!==key) {
      if (find.get(key)||originalKeys.has(key)) {
        throw new FeeWorkflowError("Mã chương trình, đối tác và khoảng ngày này đã có mức trợ giá. Xin coi lại.",409);
      }
      db.prepare("DELETE FROM fee_price_rules WHERE id=?").run(previousKey);
      if(originalKeys.has(previousKey))putRecord("disabled-rule",previousKey,true,db);
      else dropRecord("disabled-rule",previousKey,db);
      history(db,previousKey,actor,"Thay kỳ hoặc phạm vi trợ giá",key);
    }
    if(disabled)putRecord("disabled-rule",key,true,db);
    else dropRecord("disabled-rule",key,db);
    db.prepare("INSERT INTO fee_price_rules VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(key, JSON.stringify(item));
    history(db, key, actor, previousKey ? "Sửa trợ giá chương trình" : "Lưu trợ giá chương trình", JSON.stringify(item));
  });
  return item;
}

export function toggleFeeSourceRule(actor:FeeActor,key:string,disabled:boolean,db=tradeinFeeDatabase()) {
  requireFee(actor,"RULES.PROGRAM");feeWriteAllowed(actor,db);
  feeTransaction(db,()=>{
    if(disabled)putRecord("disabled-rule",key,true,db);
    else dropRecord("disabled-rule",key,db);
    history(db,key,actor,disabled?"Ngưng áp dụng trợ giá":"Khôi phục trợ giá gốc");
  });
}

export function saveFeeMapping(actor: FeeActor, input: Record<string, unknown>, db = tradeinFeeDatabase()) {
  requireFee(actor,"RULES.MODEL_MAP");
  feeWriteAllowed(actor,db);
  const raw = value(input.raw), target = value(input.target);
  if (!raw || !target || raw.length > 180 || target.length > 180) throw new FeeWorkflowError("Xin nhập tên máy gốc và model trong bảng giá.");
  const sku = feePriceKey(value(input.sku));
  if (sku.length > 100) throw new FeeWorkflowError("Mã sản phẩm quá dài.");
  const item = { raw, target, partner: partnerCode(input.partner), program: programCode(input.program), ...(sku ? {sku} : {}) };
  const key = feeMappingKey(item);
  feeTransaction(db, () => {
    db.prepare("INSERT INTO fee_model_mappings VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(key, JSON.stringify(item));
    history(db, key, actor, "Lưu ghép model", JSON.stringify(item));
  });
}

export function removeFeeOverride(actor: FeeActor, key: string, kind: "rule" | "mapping", db = tradeinFeeDatabase()) {
  requireFee(actor,kind==="rule"?"RULES.PROGRAM":"RULES.MODEL_MAP");
  feeWriteAllowed(actor,db);
  feeTransaction(db, () => {
    const table = kind === "rule" ? "fee_price_rules" : "fee_model_mappings";
    if (db.prepare(`DELETE FROM ${table} WHERE id=?`).run(key).changes) {
      if(kind==="rule")dropRecord("disabled-rule",key,db);
      history(db, key, actor, "Gỡ thiết lập");
    }
  });
}

type ActivePricing = {
  books: FeePriceBook[]; retail: { from: string; to: string; items: Map<string, FeeListedPrice> }[];
  rules: RuleChange[]; mappings: MappingChange[];
  disabledRules:Set<string>;
  disabledSources:Set<string>;
};
const empty: ActivePricing = { books: [], retail: [], rules: [], mappings: [],disabledRules:new Set(),disabledSources:new Set() };
const pricingCache = new WeakMap<DatabaseSync, { stamp: number; value: ActivePricing }>();

export function activeFeePricing(db = process.env.VTDD_TRADEIN_FEE_DB ? tradeinFeeDatabase() : undefined): ActivePricing {
  if (!db) return empty;
  const stamp = Number(db.prepare("SELECT coalesce(max(seq),0) AS stamp FROM fee_price_history").get()?.stamp ?? 0);
  const cached = pricingCache.get(db);
  if (cached?.stamp === stamp) return cached.value;
  const value: ActivePricing = { books: [], retail: [], disabledRules:new Set(records<boolean>("disabled-rule",db).map(item=>item.id)),
    disabledSources:new Set(records<boolean>("disabled-source-price",db).map(item=>item.id)),
    rules: db.prepare("SELECT id,data FROM fee_price_rules ORDER BY rowid").all().map(row => ({ id: String(row.id), value: JSON.parse(String(row.data)) })),
    mappings: db.prepare("SELECT id,data FROM fee_model_mappings ORDER BY rowid").all().map(row => ({ id: String(row.id), value: JSON.parse(String(row.data)) })) };
  const rows = db.prepare("SELECT * FROM fee_price_versions WHERE state IN ('published','published-grade-six') ORDER BY rowid DESC").all() as unknown as PriceRow[];
  for (const row of rows) {
    const scope = rowVersion(row);
    const parsed = JSON.parse(row.payload) as FeePriceSheet["cells"];
    if (scope.kind === "list") {
      const items = new Map(parsed.map(cell => [cell.key, { from: scope.from, to: scope.to, sku: cell.key, amount: cell.amount }]));
      value.retail.push({ from: scope.from, to: scope.to, items });
      continue;
    }
    const gradeCount = scope.gradeCount || 5;
    const models = Object.create(null) as FeePriceBook["models"];
    for (const cell of parsed) {
      const grades: FeePriceBook["models"][string]["grades"] = {};
      gradeKeys(gradeCount).forEach((key, index) => {
        const base = cell.prices?.[index];
        if (typeof base === "number") grades[key] = { base, mwg: cell.mwg?.[index] ?? 0 };
      });
      models[cell.key] = { platform: feeAppleModel.test(cell.key) ? "APPLE" : "ANDROID", grades };
    }
    value.books.push({ from: scope.from, to: scope.to, partner: scope.partner, program: scope.program, gradeCount, models, versionId:scope.id });
  }
  pricingCache.set(db, { stamp, value });
  return value;
}

export function matchFeeModel(mappings: MappingChange[], raw: string, partner: string, program: string, sku = "") {
  const rank = (value: FeeModelMapping) => 4 * Number(Boolean(value.sku)) + Number(Boolean(value.partner)) + Number(Boolean(value.program));
  return [...mappings].reverse().filter(({ value }) => feePriceKey(value.raw) === feePriceKey(raw)
    && (!value.partner || value.partner === partner) && (!value.program || value.program === feeProgramCode(program))
    && (!value.sku || value.sku === feePriceKey(sku)))
    .sort((a, b) => rank(b.value) - rank(a.value))[0]?.value.target;
}
