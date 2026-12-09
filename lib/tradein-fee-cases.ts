import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { feePartialSupportLimits, roundTradeinFee, TRADEIN_GRADES, type TradeinFeeMode, type TradeinFeeResult } from "./tradein-fee-calculator";
import { feeTransaction, tradeinFeeDatabase } from "./tradein-fee-db";
import { feeApplicablePriceVersion, feeCaseDeviceLookup, feeSpecialGradeIssue, feeTransactionCreator, feeTransactionDevices, lookupTradeinFeePreview, runTradeinFeePreview,
  type FeeCaseDevices, type FeeTransactionIdentity } from "./tradein-fee-preview";
import {
  FeeWorkflowError, feeAutomaticPeriod, feeCasePeriod, feeCasePeriodOptions, feeDecisionLabels, formatFeeCaseName, normalizeFeeIdentifier, validFeeIdentifier,
  type FeeAction, type FeeActor, type FeeAttachment, type FeeCase, type FeeCaseView, type FeeDecision, type FeeEvent, type FeeStatus,
} from "./tradein-fee-workflow";
import { feeAllows, isFeeCategory } from "./tradein-fee-permissions";
import { feeAppleModel } from "./tradein-fee-price-store";
import { feePriceKey } from "./tradein-fee-price-types";
import { cleanFeeText, dropRecord, feeAudit, feePeriodOpen, feePeriodPattern, feePeriods, feeSettings, feeWriteAllowed, putRecord, record, requireFee, type FeePeriod } from "./tradein-fee-system";
import { feeStaffPerson } from "./tradein-fee-staff";
import { feeSupportHistory } from "./tradein-fee-quality";

type CaseBody = Pick<FeeCase, "ownerName" | "oldModel" | "oldGrade" | "model" | "grade" | "mode" | "date" | "program" |
  "pricePeriod" | "note" | "calculation" | "calculationIssue" | "internalOnly" | "riskAllowed" | "settlement" | "gas" | "period" | "periodOverride" | "recovery">
  & { categoryFirst: boolean; supplementReady: boolean; sourceCreator?: string; sourceWarehouse?:string; devices?: FeeCaseDevices };
type CaseRow = { number: number; id: string; owner: string; partner: string; imei: string; status: FeeStatus; revision: number;
  created_at: string; updated_at: string; completed_at: string | null; partner_visible: number; payload: string; partner_at?: string | null };
type Row = ReturnType<ReturnType<DatabaseSync["prepare"]>["get"]>;
export type FeeSave = { id: string; revision: number; imei: string; mode: TradeinFeeMode; model: string; grade: string; note: string; categoryFirst: boolean };
export type FeeTransition = { id: string; revision: number; action: FeeAction; note: string; decision?: FeeDecision; supportMode?: "amount" | "percent"; value?: number; priceVersion?:string; refreshPricing?:boolean };
export type IncomingFeeEvidence = { name: string; mime: string; bytes: Uint8Array };
export const FEE_ATTACHMENT_MAX = 4 * 1024 * 1024;
export const FEE_ATTACHMENT_COUNT = 3;

const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const absent = () => new FeeWorkflowError("Không tìm thấy hồ sơ trong phạm vi của bạn.", 404);
const stale = () => new FeeWorkflowError("Hồ sơ vừa thay đổi. Xin mở lại để coi tình trạng mới.", 409);
const withPartnerAt = `fee_cases.*, (SELECT at FROM fee_events WHERE case_id=fee_cases.id AND to_status='partner'
  AND from_status IS NOT 'partner' AND at!='' ORDER BY at DESC,seq DESC LIMIT 1) AS partner_at`;
const bodyOf = (row: CaseRow) => JSON.parse(row.payload) as CaseBody;
const toIso = () => new Date().toISOString();
// Keep the stored status compatible with the previous release for rollback.
const storedStatus = (status:FeeStatus) => status==="data"?"category":status;
function withDataStatus(row:CaseRow):CaseRow {
  if(["category","partner","pbh"].includes(row.status)&&(!bodyOf(row).calculation||!row.partner))return {...row,status:"data"};
  return row;
}
const read = (db: DatabaseSync, id: string) => {
  const row=db.prepare(`SELECT ${withPartnerAt} FROM fee_cases WHERE id=?`).get(id) as unknown as CaseRow|undefined;
  return row&&withDataStatus(row);
};

function permitted(actor: FeeActor, row: CaseRow, findDevices: ReturnType<typeof feeCaseDeviceLookup>) {
  if (!feeAllows(actor,"DASHBOARD.VIEW")) return false;
  if (actor.role === "admin") return true;
  if (actor.role === "pbh") return row.owner === actor.id;
  if (isFeeCategory(actor.role)) {
    if (row.status==="draft" || row.status==="deleted") return false;
    if (actor.role==="category") return !managedPartner(row.partner);
    return caseCategoryRoute(row,bodyOf(row),findDevices)===actor.role;
  }
  return row.status!=="deleted" && row.status!=="data" && row.partner_visible === 1 && row.partner === actor.partner &&
    (row.partner!=="25264" || dmxPartnerDowngrade(bodyOf(row),row.status));
}

function visibleCase(db: DatabaseSync, actor: FeeActor, id: string) {
  const row = read(db, id);
  if (!row || !permitted(actor,row,feeCaseDeviceLookup())) throw absent();
  return row;
}

const canEdit = (actor:FeeActor,row:CaseRow) => actor.role!=="partner" && row.status!=="done" && row.status!=="deleted" &&
  !((actor.role==="admin"||isFeeCategory(actor.role))&&row.status==="partner"&&managedPartner(row.partner)) &&
  (row.status==="draft" || row.status==="supplement" ? feeAllows(actor,"CASE.CREATE") : feeAllows(actor,"CASE.EDIT")) &&
  (!bodyOf(row).internalOnly || actor.role!=="pbh" || row.status==="draft" || row.status==="supplement");
type Lease = { by:string;name:string;tab?:string;expires:number };
const operationId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const caseLockKind = "case-lock";
const manualPeriodLabel = "Đổi kỳ xử lý";
function activeLease(db:DatabaseSync,id:string) {
  const item=record<Lease>(caseLockKind,id,db);
  return item?.tab&&item.expires>Date.now()?item:null;
}
function ownsLease(lease:Lease|null|undefined,actor:FeeActor,tab?:string) {
  return Boolean(lease&&lease.by===actor.id&&lease.tab===tab);
}
function requireLease(db:DatabaseSync,id:string,actor:FeeActor,tab?:string) {
  const holder=activeLease(db,id);
  if(holder&&!ownsLease(holder,actor,tab))throw new FeeWorkflowError(holder.name+" đang giữ quyền xử lý. Bạn chỉ được coi hồ sơ.",409,"FEE_CASE_LOCKED");
  if(tab&&!holder)throw new FeeWorkflowError("Quyền xử lý đã hết hạn. Xin mở lại hồ sơ.",409);
}
function holdCase(db:DatabaseSync,id:string,actor:FeeActor,tab:string) {
  putRecord(caseLockKind,id,{by:actor.id,name:actor.name,tab,expires:Date.now()+90_000},db);
}

const normalizedGrade = (grade: string) => typeof grade==="string"?grade.trim().replace(/^loại\s*/i,""):"";
const managedPartner = (partner: string) => partner==="25264" || partner==="56542";
type CaseGrades=Pick<CaseBody,"mode"|"oldGrade"|"grade">;
function dmxDowngradeFrom(body:CaseGrades,minimum:number,maximum:number,status?:FeeStatus) {
  if(body.mode!=="difference"&&status!=="done")return false;
  const oldGrade=TRADEIN_GRADES.findIndex(value=>value===normalizedGrade(body.oldGrade));
  return oldGrade>=minimum&&oldGrade<=maximum&&TRADEIN_GRADES.findIndex(value=>value===normalizedGrade(body.grade))>oldGrade;
}
const dmxPartnerDowngrade=(body:CaseGrades,status?:FeeStatus)=>dmxDowngradeFrom(body,2,TRADEIN_GRADES.length-1,status);
const internalDowngrade=(partner:string,body:CaseGrades,status?:FeeStatus)=>partner==="25264"&&dmxDowngradeFrom(body,0,1,status);

function caseCategoryRoute(row:CaseRow,body:CaseBody,findDevices:ReturnType<typeof feeCaseDeviceLookup>):FeeCase["categoryRoute"] {
  if(!internalDowngrade(row.partner,body,row.status))return undefined;
  const model=(body.devices?.newModel || body.gas?.newModel ||
    findDevices(row.imei,{...body,partner:row.partner})?.newModel || "").trim();
  if(!/[\p{L}\p{N}]/u.test(model) || /^(không có|không đổi máy|không đổi mới|n\/a|none|0)$/i.test(model))return "unassigned";
  return feeAppleModel.test(model)?"category-apple":"category-android";
}
export function feeCaseLease(actor:FeeActor,id:string,release:boolean,db=tradeinFeeDatabase(),tab?:string) {
  if(!tab||!operationId.test(tab))throw new FeeWorkflowError("Thiếu mã cửa sổ xử lý hồ sơ.");
  return feeTransaction(db,()=>{
    if(release){
      if(ownsLease(record<Lease>(caseLockKind,id,db),actor,tab))dropRecord(caseLockKind,id,db);
      return;
    }
    const row=visibleCase(db,actor,id);
    const holder=activeLease(db,id);
    if(holder&&!ownsLease(holder,actor,tab))return {held:false,lockedBy:holder.name,revision:row.revision};
    if(row.status==="deleted")return {held:false,revision:row.revision};
    if(!holder||holder.expires-Date.now()<=60_000)holdCase(db,id,actor,tab);
    return {held:true,revision:row.revision};
  });
}

function actionsFor(actor: FeeActor, row: CaseRow, body: CaseBody, db:DatabaseSync): FeeAction[] {
  if ((row.status!=="draft"&&!feePeriodOpen(body,db))||row.status==="deleted"||row.status==="done") return [];
  const actions: FeeAction[]=[];
  const category=isFeeCategory(actor.role);
  const route=caseCategoryRoute(row,body,feeCaseDeviceLookup());
  const assigned=route!==undefined&&actor.role===route;
  const partnerSupport=managedPartner(row.partner)&&!route&&body.mode==="difference";
  if (feeAllows(actor,"CASE.CREATE")&&(row.status==="draft"||(row.status==="supplement"&&body.supplementReady))) actions.push("submit");
  if (feeAllows(actor,"CASE.DELETE")&&!route&&!body.internalOnly&&!(partnerSupport&&row.status==="partner"&&(category||actor.role==="admin"))) actions.push("delete");
  if ((category||actor.role==="admin")&&(row.status==="category"||row.status==="data")) {
    if(feeAllows(actor,"CASE.CATEGORY.DECIDE")) {
      if(!route||assigned||actor.role==="admin")actions.push("request-info");
      if(body.calculation && assigned && body.calculation.amount>0)actions.push("decide");
      if(body.calculation && !route)actions.push("forward");
    }
    if(!body.calculation&&feeAllows(actor,"RULES.RECALC")) actions.push("recalculate");
  }
  if (actor.role==="partner"&&!route&&row.status==="partner"&&feeAllows(actor,"CASE.PARTNER.DECIDE")) actions.push("decide");
  if (["category","partner","pbh"].includes(row.status)&&feeAllows(actor,"CASE.PBH.TRANSITION")&&
    (!route || assigned || actor.role==="admin")) {
    if(body.calculation) actions.push("complete");
    if(!(partnerSupport&&(category||actor.role==="admin"))){
      actions.push("return","shortage");
      if(body.riskAllowed) actions.push("risk");
    }
  }
  return actions;
}

function caseInfo(row: CaseRow, actor: FeeActor, findDevices:ReturnType<typeof feeCaseDeviceLookup>, periods:readonly FeePeriod[]): FeeCase {
  const source = bodyOf(row);
  const { categoryFirst, supplementReady, sourceCreator, sourceWarehouse, devices, ...body } = source;
  void categoryFirst; void supplementReady; void sourceCreator; void sourceWarehouse;
  const gas = body.gas && actor.role === "partner" ? { ...body.gas, categoryReason: "" } : body.gas;
  const {recovery,...safe}=body;
  const identity={date:body.date,partner:row.partner,oldModel:body.oldModel};
  const missingSource=!body.calculation&&/chưa tìm thấy (?:imei|giao dịch)/i.test(body.calculationIssue||"");
  const sourceDevice=devices&&body.oldModel&&row.partner&&body.date&&!missingSource?undefined:findDevices(row.imei,identity);
  const device=devices??sourceDevice??(typeof gas?.newModel==="string"?
    feeTransactionDevices({oldImei:row.imei,newImei:"",newModel:gas.newModel}):undefined);
  const oldModel=body.oldModel||sourceDevice?.oldModel||"";
  const previousName=gas || (oldModel&&row.partner)
    ? [gas?row.id:`LT-${row.number}`,oldModel].filter(Boolean).join(" · ")
    : `${row.imei} · Chờ dữ liệu giao dịch`;
  const partner=row.partner||sourceDevice?.partner||"";
  const title=(device&&formatFeeCaseName(partner,device.oldImei,oldModel,device.hasNewDevice))||
    (managedPartner(partner)?`${row.imei} · ${oldModel||"Chờ dữ liệu giao dịch"}`:previousName);
  const issueDate=body.date||sourceDevice?.date||"";
  const sourceRecovered=sourceDevice&&missingSource;
  return { ...safe, oldModel,date:issueDate,automaticPeriod:feeAutomaticPeriod(issueDate,periods)||undefined,
    oldGrade:body.oldGrade||sourceDevice?.oldGrade||"",program:body.program||sourceDevice?.program||"",
    ...(sourceRecovered?{calculationIssue:"Đã tìm thấy giao dịch trong nguồn đang áp dụng. Xin tính lại theo bảng giá."}:{}),
    ...(actor.role!=="partner"?{recovery}:{}), gas, title, oldImei:device?.oldImei, newModel:device?.newModel,
    categoryRoute:caseCategoryRoute(row,source,findDevices), partnerAt:row.partner_at??undefined,
    id: row.id, number: row.number, owner: row.owner, partner: row.partner, imei: row.imei,
    status: row.status, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at, completedAt: row.completed_at };
}

function recoveryForCase(row: CaseRow, body: CaseBody) {
  if (body.recovery?.length) return body.recovery;
  const creator=(body.sourceCreator||feeTransactionCreator(row.imei,{date:body.date,oldModel:body.oldModel,partner:row.partner})||"").trim();
  // Older GAS IDs use the transaction creator's employee code as their final segment.
  const code=creator.match(/^\d{3,12}\b/)?.[0] ?? creator.match(/\b\d{4,12}\b/)?.[0] ??
    row.id.match(/^TCDM-[A-Z0-9]+-(\d{3,12})$/i)?.[1];
  if (!code) return [];
  const name=creator.startsWith(code)?creator.slice(code.length).replace(/^\s*[-–—]?\s*/,""):"";
  return [{code,name:name||feeStaffPerson(code)?.name||""}];
}

function recoveryApplies(calculation: TradeinFeeResult|null) {
  return calculation?.mode!=="difference" || calculation.direction!=="pay";
}

function scope(actor: FeeActor): [string, string[]] {
  if (!feeAllows(actor,"DASHBOARD.VIEW")) return ["0",[]];
  if (actor.role === "pbh") return [`owner=? AND status NOT IN ('deleted'${feeAllows(actor,"CASE.DRAFTS")?"":",'draft'"})`, [actor.id]];
  if (actor.role === "partner") return ["partner=? AND partner_visible=1 AND status!='deleted'", [actor.partner ?? ""]];
  return [actor.role==="admin"?"status!='deleted'":"status NOT IN ('draft','deleted')", []];
}

export function listTradeinFeeCases(actor: FeeActor, db = tradeinFeeDatabase()) {
  const [where, params] = scope(actor);
  const rows = db.prepare(`SELECT ${withPartnerAt} FROM fee_cases WHERE ${where} ORDER BY updated_at DESC,number DESC`).all(...params) as unknown as CaseRow[];
  const findDevices=feeCaseDeviceLookup();
  const periods=feePeriods(db);
  return rows.map(withDataStatus).filter(row=>permitted(actor,row,findDevices)).map(row => caseInfo(row, actor, findDevices,periods));
}

export function listFeeDataMaintenanceCases(actor: FeeActor, permission: "RULES.VIEW" | "UNMAPPED.VIEW", db = tradeinFeeDatabase()) {
  requireFee(actor, permission);
  if (actor.role !== "category-android" && actor.role !== "category-apple") {
    return listTradeinFeeCases(actor, db).map(row => ({ row, canOpen: true }));
  }
  const rows = db.prepare(`SELECT ${withPartnerAt} FROM fee_cases
    WHERE status IN ('data','category','partner','pbh') ORDER BY updated_at DESC,number DESC`).all() as unknown as CaseRow[];
  const findDevices = feeCaseDeviceLookup();
  const periods=feePeriods(db);
  return rows.map(withDataStatus)
    .filter(row => ["data","category"].includes(row.status))
    .map(row => ({ row: caseInfo(row, actor, findDevices,periods), canOpen: permitted(actor,row,findDevices) }));
}

function attachmentInfo(row: Row): FeeAttachment {
  return { id: String(row?.id), name: String(row?.name), mime: String(row?.mime), size: Number(row?.size) };
}

export function getTradeinFeeCase(actor: FeeActor, id: string, db = tradeinFeeDatabase(), tab?:string): FeeCaseView {
  const row = visibleCase(db, actor, id);
  const info = caseInfo(row, actor, feeCaseDeviceLookup(),feePeriods(db));
  const attachments = db.prepare("SELECT id,name,mime,size FROM fee_attachments WHERE case_id=? ORDER BY rowid").all(id).map(attachmentInfo);
  const query = actor.role === "partner" ? " AND e.partner_visible=1" : "";
  const safeNote = actor.role === "partner" ? "CASE WHEN g.source_status='WAITING_PARTNER' AND e.label!='Nhắc quá hạn' THEN '' ELSE e.note END" : "e.note";
  const history = db.prepare(`SELECT e.seq,e.actor,e.at,e.label,e.from_status AS 'from',e.to_status AS 'to',${safeNote} AS note,g.source_status AS sourceStatus
    FROM fee_events e LEFT JOIN fee_gas_event_status g ON e.seq=g.seq WHERE e.case_id=?` + query + " ORDER BY e.seq").all(id) as unknown as FeeEvent[];
  const body = bodyOf(row);
  const holder=activeLease(db,id);
  const held=ownsLease(holder,actor,tab);
  const locked=holder&&!held?holder:null;
  const readOnly=Boolean(locked||(tab&&!held));
  const actions = readOnly ? [] : actionsFor(actor, row, {...body,date:info.date}, db);
  const canSeeRecovery = actor.role!=="partner" && row.status!=="draft" && recoveryApplies(body.calculation);
  const showSupportHistory=actions.includes("decide")||
    ((isFeeCategory(actor.role)||actor.role==="admin")&&actions.includes("complete"));
  const partnerCases=showSupportHistory&&actor.role==="partner"
    ?new Set(listTradeinFeeCases(actor,db).filter(item=>item.status==="done").map(item=>item.id))
    :undefined;
  return { ...info, attachments, history, actions, categoryFirst: body.categoryFirst,
    supportHistory:showSupportHistory?feeSupportHistory(id,db,partnerCases):undefined,
    partialSupport: actions.includes("decide") ? feePartialSupportLimits(body.calculation?.amount ?? 0, feeSettings(db).partialSupportMaxPercent) : undefined,
    recovery:canSeeRecovery?recoveryForCase(row,body):undefined,
    canEditRecovery:canSeeRecovery&&!readOnly&&feeAllows(actor,"CASE.RECOVERY_STAFF")&&feePeriodOpen(body,db),
    lockedBy:locked?.name,leaseHeld:tab?held:undefined,editable: !readOnly&&(row.status==="draft"||feePeriodOpen(body,db))&&canEdit(actor,row) };
}

export function getTradeinFeeEvidence(actor: FeeActor, caseId: string, attachmentId: string, db = tradeinFeeDatabase()) {
  visibleCase(db, actor, caseId);
  const value = db.prepare("SELECT id,name,mime,size,body FROM fee_attachments WHERE case_id=? AND id=?").get(caseId, attachmentId);
  if (!value || !(value.body instanceof Uint8Array)) throw new FeeWorkflowError("Không tìm thấy tập tin đính kèm.", 404);
  return { ...attachmentInfo(value), bytes: value.body };
}

function recordEvent(db: DatabaseSync, row: CaseRow, actor: FeeActor, from: FeeStatus | null, label: string, note: string, shared: boolean) {
  db.prepare("INSERT INTO fee_events(case_id,actor,at,label,from_status,to_status,note,partner_visible) VALUES(?,?,?,?,?,?,?,?)")
    .run(row.id, actor.name, row.updated_at, label, from&&storedStatus(from), storedStatus(row.status), note, shared ? 1 : 0);
}

function changeOnce(actor: FeeActor, key: string, payload: unknown, change: () => string, db: DatabaseSync, tab?:string) {
  if (!operationId.test(key)) throw new FeeWorkflowError("Thiếu mã xác nhận thao tác.");
  const signature = sha(JSON.stringify(payload));
  const id = feeTransaction(db, () => {
    const existing = db.prepare("SELECT signature,case_id FROM fee_operations WHERE account=? AND operation=?").get(actor.id, key);
    if (existing) {
      if (existing.signature !== signature) throw new FeeWorkflowError("Mã thao tác đã được dùng cho nội dung khác. Xin tải lại hồ sơ.", 409);
      return String(existing.case_id);
    }
    const id = change();
    db.prepare("INSERT INTO fee_operations VALUES(?,?,?,?)").run(actor.id, key, signature, id);
    return id;
  });
  return getTradeinFeeCase(actor, id, db,tab);
}

export function requireNewFeeCase(imei:string,db=tradeinFeeDatabase(),except="") {
  const identity=lookupTradeinFeePreview(imei);
  const oldImei=normalizeFeeIdentifier(identity?.oldImei||imei);
  const findDevices=feeCaseDeviceLookup();
  const rows=db.prepare("SELECT * FROM fee_cases WHERE status!='deleted' AND id!=? AND (?='' OR status!='draft')")
    .all(except,except) as unknown as CaseRow[];
  for(const row of rows) {
    const body=bodyOf(row);
    const existing=body.devices??findDevices(row.imei,{...body,partner:row.partner});
    if(normalizeFeeIdentifier(row.imei)===oldImei||normalizeFeeIdentifier(existing?.oldImei||"")===oldImei) {
      throw new FeeWorkflowError("IMEI hoặc số sê ri máy cũ này đã có hồ sơ. Xin tìm hồ sơ đó để xử lý tiếp.",409,"FEE_DUPLICATE_IMEI");
    }
  }
  return oldImei;
}

function makeBody(input: FeeSave, actor: FeeActor, identity?: FeeTransactionIdentity, previous?: CaseBody): { partner: string; body: CaseBody } {
  const tx = lookupTradeinFeePreview(input.imei,identity);
  if (input.mode === "difference") {
    if(!TRADEIN_GRADES.some(grade=>grade===input.grade)) throw new FeeWorkflowError("Xin chọn loại máy thực tế theo bảng giá áp dụng.");
    const issue=feeSpecialGradeIssue(tx,input.model,input.grade);
    if(issue&&(previous?.grade!==input.grade||previous.model!==input.model))throw new FeeWorkflowError(issue,422);
  }
  if (input.mode === "risk" && tx?.riskTransferAllowed === false) {
    throw new FeeWorkflowError("Hồ sơ của đối tác này không áp dụng hình thức chuyển rủi ro.");
  }
  let calculation: TradeinFeeResult | null = null;
  let calculationIssue = "";
  try { calculation = runTradeinFeePreview(input.imei, input.mode, input.model, input.grade, identity); }
  catch (error) { calculationIssue = error instanceof Error ? error.message : "Cần kiểm tra lại bảng giá."; }
  const internalOnly = Boolean(tx && internalDowngrade(tx.partner,{...input,oldGrade:tx.oldGrade}));
  return { partner: tx?.partner ?? "", body: {
    ownerName: actor.name, oldModel: tx?.oldModel ?? "", oldGrade: tx?.oldGrade ?? "", mode: input.mode, model: input.model,
    grade: input.grade, date: tx?.date ?? "", program: tx?.program ?? "",
    pricePeriod: (input.mode==="difference"&&input.grade==="6"?tx?.gradeSixPeriod:tx?.pricePeriod) ?? {from:"",to:""},
    note: input.note, calculation, calculationIssue, internalOnly, riskAllowed: Boolean(tx&&tx.riskTransferAllowed!==false),
    categoryFirst: input.categoryFirst, settlement: null, supplementReady: false, sourceCreator:tx?.creator, sourceWarehouse:tx?.warehouse,
    devices:tx?feeTransactionDevices(tx):undefined,
  } };
}

export function saveTradeinFeeCase(actor: FeeActor, key: string, input: FeeSave, uploads: IncomingFeeEvidence[], removed: string[], db = tradeinFeeDatabase(), tab?:string) {
  requireFee(actor,input.id && !feeAllows(actor,"CASE.CREATE")?"CASE.EDIT":"CASE.CREATE");
  feeWriteAllowed(actor,db);
  if (uploads.length > FEE_ATTACHMENT_COUNT || uploads.some(file => file.bytes.byteLength === 0 || file.bytes.byteLength > FEE_ATTACHMENT_MAX)) {
    throw new FeeWorkflowError("Mỗi hồ sơ nhận tối đa 3 tập tin, mỗi tập tin tối đa 4 MB.");
  }
  return changeOnce(actor, key, { input, removed, uploads: uploads.map(file => ({ name: file.name, mime: file.mime, digest: sha(file.bytes) })) }, () => {
    const previous = input.id ? visibleCase(db, actor, input.id) : null;
    if(previous)requireLease(db,previous.id,actor,tab);
    if (previous && (!canEdit(actor,previous) || previous.revision !== input.revision)) throw stale();
    if (previous && previous.status!=="draft" && !feePeriodOpen(bodyOf(previous),db)) throw new FeeWorkflowError("Kỳ xử lý này đã đóng.", 403);
    if (previous && previous.imei !== input.imei) throw new FeeWorkflowError("IMEI của hồ sơ đã lập được giữ nguyên.");
    if (removed.length && previous?.status !== "draft") throw new FeeWorkflowError("Chỉ được bỏ tập tin khi hồ sơ còn nháp.");
    const before = previous ? bodyOf(previous) : undefined;
    const { partner, body } = makeBody(input, actor, previous&&before?{...before,partner:previous.partner}:undefined,before);
    const id = previous?.id ?? randomUUID();
    const at = toIso();
    if (!previous) {
      const oldImei=requireNewFeeCase(input.imei,db);
      db.prepare("INSERT INTO fee_cases(id,owner,partner,imei,status,revision,created_at,updated_at,payload) VALUES(?,?,?,?,'draft',1,?,?,?)")
        .run(id, actor.id, partner, oldImei, at, at, JSON.stringify(body));
      if(tab)holdCase(db,id,actor,tab);
    } else if (before) {
      if (!body.devices) {
        body.oldModel = before.oldModel;
        body.oldGrade = before.oldGrade;
        body.date = before.date;
        body.program = before.program;
        body.internalOnly = internalDowngrade(previous.partner,body);
        body.riskAllowed = before.riskAllowed;
      }
      const supplementalChange = uploads.length > 0 || body.note !== before.note || body.grade !== before.grade ||
        body.model !== before.model || body.mode !== before.mode || JSON.stringify(body.calculation) !== JSON.stringify(before.calculation);
      body.supplementReady = previous.status === "supplement" && (supplementalChange || before.supplementReady);
      body.periodOverride=before.periodOverride;
      body.gas=before.gas;
      body.period=feeCasePeriod({...body,period:before.period},feePeriods(db))||undefined;
      if (previous.status!=="draft"&&!feePeriodOpen(body,db)) throw new FeeWorkflowError("Kỳ xử lý này đã đóng.",403);
      const state=body.mode==="difference"?afterFeeUpdate(previous,before,body,partner):
        previous.status==="partner"&&!body.calculation?"data":previous.status;
      db.prepare("UPDATE fee_cases SET payload=?,updated_at=?,revision=revision+1,status=?,partner=?,partner_visible=? WHERE id=?").run(
        JSON.stringify({ ...body, ownerName: before.ownerName, recovery:before.recovery, settlement:before.settlement,
          sourceCreator:body.sourceCreator||before.sourceCreator,sourceWarehouse:body.sourceWarehouse||before.sourceWarehouse,
          devices:body.devices??before.devices }), at, storedStatus(state),partner||previous.partner,
        state==="partner"?1:0,id);
    }
    for (const attachmentId of removed) db.prepare("DELETE FROM fee_attachments WHERE id=? AND case_id=?").run(attachmentId, id);
    const count = Number(db.prepare("SELECT count(*) AS n FROM fee_attachments WHERE case_id=?").get(id)?.n ?? 0);
    if (count + uploads.length > FEE_ATTACHMENT_COUNT) throw new FeeWorkflowError("Mỗi hồ sơ nhận tối đa 3 tập tin.");
    for (const file of uploads) db.prepare("INSERT INTO fee_attachments VALUES(?,?,?,?,?,?)").run(randomUUID(), id, file.name, file.mime, file.bytes.byteLength, file.bytes);
    const label = !previous ? "Lưu nháp" : previous.status === "supplement" ? "Lưu nội dung bổ túc" : "Sửa hồ sơ";
    const saved=read(db,id)!;
    recordEvent(db, saved, actor, previous?.status ?? null, label,
      [input.note, uploads.length ? `Thêm ${uploads.length} tập tin.` : "", removed.length ? `Bỏ ${removed.length} tập tin khỏi bản nháp.` : ""].filter(Boolean).join("\n"),
      previous?.status!=="partner"&&saved.status==="partner");
    return id;
  }, db,tab);
}

function settlement(input: Pick<FeeTransition,"decision"|"note"|"value"|"supportMode">, fee: number, allowRisk: boolean, max:number) {
  const decision = input.decision;
  if (!decision) throw new FeeWorkflowError("Xin chọn cách hỗ trợ.");
  if (decision === "risk" && !allowRisk) throw new FeeWorkflowError("Hồ sơ này không áp dụng hình thức chuyển rủi ro.");
  if (decision !== "full" && !input.note) throw new FeeWorkflowError("Xin ghi lý do hỗ trợ.");
  let supported = decision === "full" ? fee : 0;
  if (decision === "partial") {
    const value = input.value ?? 0;
    const limits = feePartialSupportLimits(fee, max);
    if (input.supportMode === "percent") {
      if (!limits.percentages.includes(value)) throw new FeeWorkflowError("Tỉ lệ hỗ trợ vượt mức cho phép của hồ sơ. Xin coi lại mức tối đa.");
      supported = roundTradeinFee(fee * value / 100);
    } else {
      if (input.supportMode !== "amount" || value <= 0 || value % 1000 || value > limits.maxAmount) {
        throw new FeeWorkflowError(`Số tiền hỗ trợ tính theo đơn vị 1 ngàn đồng và trong mức ${max}% phí lệch.`);
      }
      supported = value;
    }
  }
  return { decision, supported, remaining: decision === "risk" ? 0 : fee - supported };
}

function afterReview(body: CaseBody, partner: string): FeeStatus {
  if (!body.calculation) return "data";
  if (body.mode !== "difference") return "done";
  if (internalDowngrade(partner,body)) return "category";
  if (partner==="25264") return dmxPartnerDowngrade(body)?"partner":"pbh";
  if (managedPartner(partner)) return body.calculation.amount>0||normalizedGrade(body.oldGrade)!==normalizedGrade(body.grade)?"partner":"pbh";
  if (body.calculation.mode === "difference" && body.calculation.direction !== "recover") return "pbh";
  return "partner";
}

function canResumeEcoReview(row:CaseRow, body:CaseBody, partner:string) {
  return row.status==="pbh" && row.partner==="56542" && partner==="56542" && !row.completed_at &&
    !body.settlement && body.gas?.status!=="WAITING_PBH_FINAL" && !cleanFeeText(body.gas?.partnerReason);
}

function afterFeeUpdate(row:CaseRow, before:CaseBody, body:CaseBody, partner:string):FeeStatus {
  if(row.status==="data" || (body.mode==="difference" && managedPartner(partner) && ["category","partner"].includes(row.status)))
    return afterReview(body,partner);
  if(body.mode==="difference" && canResumeEcoReview(row,before,partner) && afterReview(body,partner)==="partner")
    return "partner";
  return row.status;
}

export function ensureFeeCaseRouting(db=tradeinFeeDatabase()) {
  ensureFeeCaseData(db);
  correctAutomaticFeePeriods(db);
  migrateFeePartnerRouting(db);
  repairEcoFeeRouting(db);
}

function correctAutomaticFeePeriods(db:DatabaseSync) {
  const key="sale-month-processing-period-v1";
  if(record<boolean>("migration",key,db))return;
  feeTransaction(db,()=>{
    if(record<boolean>("migration",key,db))return;
    const manualIds=new Set(db.prepare("SELECT DISTINCT case_id FROM fee_events WHERE label IN (?,?)")
      .all(manualPeriodLabel,"ADMIN_CHANGE_PROCESSING_PERIOD").map(row=>String(row.case_id)));
    const rows=db.prepare("SELECT * FROM fee_cases WHERE status!='deleted'").all() as unknown as CaseRow[];
    const update=db.prepare("UPDATE fee_cases SET payload=?,revision=revision+1 WHERE id=?");
    const periods=feePeriods(db);
    for(const row of rows) {
      const body=bodyOf(row);
      const oldPeriod=body.period||body.gas?.period||"";
      if(oldPeriod&&manualIds.has(row.id)&&!body.periodOverride) {
        body.period=oldPeriod;
        body.periodOverride=true;
        update.run(JSON.stringify(body),row.id);
        continue;
      }
      const month=feeAutomaticPeriod(body.date,periods);
      if(body.periodOverride||!month||!oldPeriod||oldPeriod===month)continue;
      body.period=month;
      update.run(JSON.stringify(body),row.id);
      feeAudit("system","Sửa kỳ xử lý theo ngày xuất",row.id,`${oldPeriod} → ${month}`,db);
    }
    putRecord("migration",key,true,db);
  });
}

function migrateFeePartnerRouting(db:DatabaseSync) {
  const key="partner-and-category-v2";
  if(record<boolean>("migration",key,db))return;
  feeTransaction(db,()=>{
    if(record<boolean>("migration",key,db))return;
    const rows=db.prepare("SELECT * FROM fee_cases WHERE partner IN ('25264','56542') AND status IN ('category','partner')")
      .all() as unknown as CaseRow[];
    const system:FeeActor={id:"system",name:"Hệ thống",role:"admin"};
    for(const row of rows) {
      const body=bodyOf(row);
      if(body.mode!=="difference")continue;
      const next=afterReview(body,row.partner);
      const internalOnly=internalDowngrade(row.partner,body);
      const visible=row.partner==="25264"&&!dmxPartnerDowngrade(body)?0:Number(next==="partner"||row.partner_visible===1);
      if(row.status===next&&body.internalOnly===internalOnly&&row.partner_visible===visible)continue;
      const at=toIso();
      db.prepare("UPDATE fee_cases SET status=?,partner_visible=?,payload=?,revision=revision+1,updated_at=? WHERE id=?")
        .run(storedStatus(next),visible,JSON.stringify({...body,internalOnly}),at,row.id);
      recordEvent(db,{...row,status:next,updated_at:at},system,row.status,"Chuyển theo quyền xử lý mới","",Boolean(visible));
    }
    putRecord("migration",key,true,db);
  });
}

function repairEcoFeeRouting(db:DatabaseSync) {
  const key="ecoswap-pbh-fee-routing-v1";
  if(record<boolean>("migration",key,db))return;
  feeTransaction(db,()=>{
    if(record<boolean>("migration",key,db))return;
    const rows=db.prepare(`SELECT * FROM fee_cases WHERE partner='56542' AND status='pbh' AND completed_at IS NULL
      AND 'Chuyển theo quyền xử lý mới'=(SELECT CASE WHEN from_status='partner' THEN label END FROM fee_events
        WHERE case_id=fee_cases.id AND to_status='pbh' AND from_status IS NOT 'pbh' ORDER BY seq DESC LIMIT 1)`)
      .all() as unknown as CaseRow[];
    const system:FeeActor={id:"system",name:"Hệ thống",role:"admin"};
    let locked=false;
    for(const row of rows) {
      const body=bodyOf(row);
      if(body.mode!=="difference" || !body.calculation || body.calculation.amount<=0 ||
        !canResumeEcoReview(row,body,row.partner) || !feePeriodOpen(body,db))continue;
      if(activeLease(db,row.id)){
        locked=true;
        continue;
      }
      const at=toIso();
      db.prepare("UPDATE fee_cases SET status='partner',partner_visible=1,revision=revision+1,updated_at=? WHERE id=?").run(at,row.id);
      recordEvent(db,{...row,status:"partner",updated_at:at},system,row.status,"Chuyển lại cho đối tác",
        "Phòng bảo hành đã cập nhật hồ sơ có phí lệch.",true);
    }
    if(!locked)putRecord("migration",key,true,db);
  });
}

function ensureFeeCaseData(db:DatabaseSync) {
  const key="case-data-and-period-v1";
  if(record<boolean>("migration",key,db))return;
  feeTransaction(db,()=>{
    if(record<boolean>("migration",key,db))return;
    const rows=db.prepare("SELECT * FROM fee_cases WHERE status NOT IN ('draft','done','deleted')").all() as unknown as CaseRow[];
    const system:FeeActor={id:"system",name:"Hệ thống",role:"admin"};
    const periods=feePeriods(db), current=feeCasePeriodOptions(periods)[0];
    for(const row of rows) {
      const body=bodyOf(row);
      if(body.period||body.gas?.period)continue;
      const existing=feeCasePeriod(body,periods);
      const period=feePeriodPattern.test(existing)?existing:current;
      if(!period)continue;
      body.period=period;
      const at=toIso();
      db.prepare("UPDATE fee_cases SET payload=?,revision=revision+1 WHERE id=?").run(JSON.stringify(body),row.id);
      recordEvent(db,{...row,updated_at:at},system,row.status,"Ghi lại kỳ xử lý",period,false);
    }
    putRecord("migration",key,true,db);
  });
}

export function transitionTradeinFeeCase(actor: FeeActor, key: string, input: FeeTransition, db = tradeinFeeDatabase(), tab?:string) {
  feeWriteAllowed(actor,db);
  return changeOnce(actor, key, { ...input }, () => {
    const row = visibleCase(db, actor, input.id);
    requireLease(db,row.id,actor,tab);
    if (row.revision !== input.revision) throw stale();
    const body = bodyOf(row);
    const sourceIdentity={date:body.date,oldModel:body.oldModel,partner:row.partner};
    const recalculatePricing=input.action==="recalculate"&&(input.priceVersion||input.refreshPricing);
    const activeBody=!body.date&&row.status==="data"?{...body,date:feeCaseDeviceLookup()(row.imei,sourceIdentity)?.date||""}:body;
    if(recalculatePricing){
      requireFee(actor,"RULES.RECALC");
      if(actor.role==="partner"||(input.priceVersion&&body.mode!=="difference")||["done","deleted"].includes(row.status)||
        (input.priceVersion&&row.status==="draft")||!feePeriodOpen(activeBody,db))
        throw new FeeWorkflowError("Hồ sơ này hiện chỉ được coi.",403);
      if(input.priceVersion&&feeApplicablePriceVersion(row.imei,sourceIdentity,body.grade)!==input.priceVersion)
        throw new FeeWorkflowError("Hồ sơ hiện dùng bảng giá khác hoặc thiếu nguồn giao dịch.",409);
    }else if (!actionsFor(actor, row, activeBody,db).includes(input.action)) throw new FeeWorkflowError("Bạn chưa được phép làm thao tác này ở tình trạng hiện tại.", 403);
    let next: FeeStatus;
    let label: string;
    let partner=row.partner;
    switch (input.action) {
      case "submit":
        if (body.mode !== "difference" && !body.note) throw new FeeWorkflowError("Xin ghi lý do trong phần ghi chú Phòng bảo hành trước khi gởi.");
        if(row.status==="draft"){
          requireNewFeeCase(row.imei,db,row.id);
          if(!body.date)body.date=lookupTradeinFeePreview(row.imei,sourceIdentity)?.date||"";
          const periods=feePeriods(db);
          const period=feeCasePeriod(body,periods)||feeCasePeriodOptions(periods)[0];
          if(!period&&periods.length)throw new FeeWorkflowError("Chưa có kỳ xử lý đang mở. Xin liên lạc Quản trị.",409);
          body.period=period||undefined;
          if(!feePeriodOpen(body,db))throw new FeeWorkflowError("Kỳ xử lý theo hồ sơ đã đóng. Xin liên lạc Quản trị.",409);
        }
        next = body.calculation&&!managedPartner(row.partner)&&(row.status === "supplement" || body.categoryFirst) ? "category" : afterReview(body,row.partner);
        if(next==="partner"&&!row.partner) next="data";
        label = row.status === "supplement" ? "Gởi lại sau khi bổ túc" : "Gởi hồ sơ";
        break;
      case "request-info":
        if (!input.note) throw new FeeWorkflowError("Xin ghi rõ phần cần bổ túc.");
        body.supplementReady = false;
        next = "supplement"; label = "Yêu cầu bổ túc";
        break;
      case "recalculate": {
        try {
          const tx = lookupTradeinFeePreview(row.imei,sourceIdentity);
          if (!tx) throw new Error("Chưa tìm thấy IMEI trong nguồn giao dịch đang áp dụng.");
          body.pricePeriod = body.mode==="difference"&&body.grade==="6"?(tx.gradeSixPeriod??tx.pricePeriod):tx.pricePeriod;
          body.oldModel=tx.oldModel;body.oldGrade=tx.oldGrade;body.date=tx.date;body.program=tx.program;
          body.period=feeCasePeriod(body,feePeriods(db))||undefined;
          if(!feePeriodOpen(body,db))throw new Error("Kỳ xử lý theo hồ sơ đã đóng. Xin liên lạc Quản trị.");
          body.sourceCreator=tx.creator||body.sourceCreator;
          body.sourceWarehouse=tx.warehouse||body.sourceWarehouse;
          body.devices=feeTransactionDevices(tx);
          partner=tx.partner;body.riskAllowed=tx.riskTransferAllowed!==false;
          body.internalOnly=internalDowngrade(tx.partner,body);
          if (body.mode === "difference") {
            if (!body.pricePeriod.from) throw new Error("Chưa có bảng giá đúng đối tác và ngày xuất của giao dịch.");
            const selected = feePriceKey(body.model);
            const candidates = [selected];
            if (tx.mappedModel && (!input.priceVersion || !selected)) candidates.push(feePriceKey(tx.mappedModel));
            const matches = tx.availableModels.filter(entry=>candidates.includes(feePriceKey(entry.name)));
            const valid = candidates.map(name=>matches.find(entry=>feePriceKey(entry.name)===name&&entry.grades.some(grade=>grade===body.grade))).find(Boolean);
            if (!valid) throw new Error(matches.length ? `Chưa có giá Loại ${body.grade} cho model đã chọn.` : "Chưa ghép được model với bảng giá. Xin coi mục Model chưa ghép.");
            body.model=valid.name;
          }
          body.calculation = runTradeinFeePreview(row.imei, body.mode, body.model, body.grade,sourceIdentity);
          body.calculationIssue = "";
        } catch (cause) {
          const issue = cause instanceof Error ? cause.message : "Chưa tính lại được phí.";
          if (body.calculation || input.priceVersion) throw new FeeWorkflowError(issue, 422);
          body.calculationIssue = issue;
          next = row.status;
          if (partner===row.partner&&JSON.stringify(body)===row.payload) return row.id;
          label = "Kiểm tra lại dữ liệu tính phí";
          break;
        }
        next = afterFeeUpdate(row,body,body,partner);
        if(next==="partner"&&!partner)next="data";
        if(recalculatePricing&&next===row.status&&partner===row.partner&&JSON.stringify(body)===row.payload)return row.id;
        label = "Tính lại phí theo bảng giá";
        break;
      }
      case "forward":
        next = afterReview(body,row.partner);
        if(next==="partner"&&!row.partner) throw new FeeWorkflowError("Hồ sơ chưa có mã đối tác.");
        label = "Ngành hàng xác nhận hồ sơ";
        break;
      case "decide":
        body.settlement = settlement(input, body.calculation?.amount ?? 0, actor.role === "partner" && body.riskAllowed,feeSettings(db).partialSupportMaxPercent);
        next = "done"; label = feeDecisionLabels[body.settlement.decision as FeeDecision];
        break;
      case "complete":
        if (actor.role === "admin" || isFeeCategory(actor.role)) {
          if (input.decision !== "none") throw new FeeWorkflowError("Xin chọn Không hỗ trợ trước khi hoàn tất hồ sơ.");
          body.settlement = { decision: "none", supported: 0, remaining: body.calculation?.amount ?? 0 };
          label = "Hoàn tất hồ sơ · Không hỗ trợ";
        } else label = "Phòng bảo hành hoàn tất";
        next = "done";
        break;
      case "delete":
        if(row.status!=="draft"&&!input.note) throw new FeeWorkflowError("Xin ghi lý do xóa hồ sơ.");
        next="deleted"; label=row.status==="draft"?"Xóa bản nháp":"Xóa hồ sơ";
        feeAudit(actor.id,label,row.id,input.note,db);
        break;
      case "risk":
      case "return":
      case "shortage":
        if(!input.note) throw new FeeWorkflowError("Xin ghi lý do kết thúc hồ sơ.");
        try { body.calculation=runTradeinFeePreview(row.imei,input.action,body.model,body.grade,sourceIdentity); }
        catch(error) { throw new FeeWorkflowError(error instanceof Error?error.message:"Chưa tính được phí kết thúc.",422); }
        body.mode=input.action;
        next="done"; label=({risk:"Chuyển rủi ro",return:"Xuất trả",shortage:"Xuất thiếu hụt"})[input.action];
        break;
    }
    if(next==="partner"&&row.status!=="partner") {
      const prepaid=db.prepare("SELECT id,payload FROM fee_presupport WHERE partner=? AND imei=? AND used_case IS NULL").get(row.partner,row.imei);
      if(prepaid) {
        const before=JSON.parse(String(prepaid.payload));
        try {
          body.settlement=settlement(before,body.calculation?.amount??0,false,feeSettings(db).partialSupportMaxPercent);
          db.prepare("UPDATE fee_presupport SET used_case=? WHERE id=?").run(row.id,String(prepaid.id));
          next="done"; label="Áp dụng hỗ trợ trước";
        } catch(error) {
          if(!(error instanceof FeeWorkflowError)) throw error;
        }
      }
    }
    if (next === "done" && !body.settlement) body.settlement = { decision: "complete", supported: 0, remaining: body.calculation?.amount ?? 0 };
    const at = toIso();
    const shared = next!=="deleted"&&(partner!=="25264"||dmxPartnerDowngrade(body,next))&&
      (row.partner_visible === 1 || next === "partner" || label==="Áp dụng hỗ trợ trước");
    db.prepare("UPDATE fee_cases SET status=?,partner_visible=?,revision=revision+1,updated_at=?,completed_at=?,payload=?,partner=? WHERE id=?")
      .run(storedStatus(next), shared ? 1 : 0, at, next === "done" ? at : null, JSON.stringify(body),partner,row.id);
    const note = body.settlement && input.action === "decide"
      ? [input.note, `Hỗ trợ ${body.settlement.supported} đ · Còn lại ${body.settlement.remaining} đ.`].filter(Boolean).join(" ")
      : input.note;
    recordEvent(db, read(db, row.id)!, actor, row.status, label, note, shared);
    return row.id;
  }, db,tab);
}

export function feePreSupport(actor:FeeActor, source?:Record<string,unknown>,db=tradeinFeeDatabase()) {
  requireFee(actor,"CASE.PRESUPPORT");
  if(actor.role!=="partner"||!actor.partner) throw new FeeWorkflowError("Chỉ đối tác được khai báo hỗ trợ trước cho mã của mình.",403);
  if(source) {
    feeWriteAllowed(actor,db);
    const imei=cleanFeeText(source.imei).replace(/\s/g,"").toUpperCase(), note=cleanFeeText(source.note,2000);
    const {decision,supportMode,value}=source;
    if(!validFeeIdentifier(imei)||!note||!["full","partial"].includes(String(decision))) throw new FeeWorkflowError("Xin nhập IMEI hoặc số sê ri, cách hỗ trợ và ghi chú.");
    if(decision==="partial"&&(typeof value!=="number"||!Number.isSafeInteger(value)||
      (supportMode==="amount"?value<=0||value%1000: supportMode!=="percent"||value<10||value>feeSettings(db).partialSupportMaxPercent||value%5))) {
      throw new FeeWorkflowError("Mức hỗ trợ phải đúng theo bước 5% hoặc 1 ngàn đồng.");
    }
    feeTransaction(db,()=>{
      if(db.prepare("SELECT 1 FROM fee_cases WHERE imei=? AND status NOT IN ('draft','deleted')").get(imei)) throw new FeeWorkflowError("Mã này đã có hồ sơ.",409);
      if(db.prepare("SELECT 1 FROM fee_presupport WHERE partner=? AND imei=?").get(actor.partner!,imei)) throw new FeeWorkflowError("Mã này đã có khai báo hỗ trợ trước.",409);
      const id=randomUUID();
      db.prepare("INSERT INTO fee_presupport VALUES(?,?,?,?,NULL)").run(id,actor.partner!,imei,JSON.stringify({decision,supportMode,value,note,at:toIso()}));
      feeAudit(actor.id,"Khai báo hỗ trợ trước",id,"",db);
    });
  }
  return db.prepare("SELECT id,imei,payload,used_case FROM fee_presupport WHERE partner=? ORDER BY rowid DESC LIMIT 300").all(actor.partner).map(row=>(
    {...JSON.parse(String(row.payload)),id:row.id,imei:row.imei,usedCase:row.used_case}));
}

export function feeChangeCaseDetail(actor:FeeActor,data:Record<string,unknown>,db=tradeinFeeDatabase(),tab?:string) {
  feeWriteAllowed(actor,db);
  return feeTransaction(db,()=>{
    const row=visibleCase(db,actor,cleanFeeText(data.id));
    requireLease(db,row.id,actor,tab);
    if(row.revision!==data.revision) throw stale();
    const body=bodyOf(row);
    if(row.status==="deleted") throw absent();
    let label:string, detail:string;
    if(data.action==="case-period") {
      requireFee(actor,"CONFIG.PERIODS");
      const period=cleanFeeText(data.period,7);
      const target=feePeriods(db).find(item=>item.month===period);
      if(!feePeriodPattern.test(period)||!target) throw new FeeWorkflowError("Xin chọn kỳ xử lý có trong danh sách.");
      if(row.status!=="done"&&!target.open)throw new FeeWorkflowError("Kỳ xử lý đã đóng. Xin chọn một kỳ đang mở.",409);
      body.period=period;body.periodOverride=true;label=manualPeriodLabel;detail=period;
    } else {
      requireFee(actor,"CASE.RECOVERY_STAFF");
      if(actor.role==="partner"||row.status==="draft"||!recoveryApplies(body.calculation)) throw new FeeWorkflowError("Hồ sơ này không có phần phân bổ truy thu.",403);
      if(!feePeriodOpen(body,db)) throw new FeeWorkflowError("Kỳ xử lý này đã đóng.",403);
      if(!Array.isArray(data.recovery)||data.recovery.length>10) throw new FeeWorkflowError("Mỗi hồ sơ nhận tối đa 10 nhân viên truy thu.");
      const people=data.recovery.map(value=>{
        const entry=value as {code?:unknown; name?:unknown}|null;
        const code=cleanFeeText(entry?.code,20);
        return {code,name:feeStaffPerson(code)?.name??cleanFeeText(entry?.name,100)};
      });
      if(people.some(person=>!/^\d{1,15}$/.test(person.code))||new Set(people.map(person=>person.code)).size!==people.length)
        throw new FeeWorkflowError("Xin nhập mã nhân viên bằng số và mỗi mã một lần.");
      body.recovery=people;label="Cập nhật người bị truy thu";detail=people.map(person=>person.code).join(", ");
    }
    db.prepare("UPDATE fee_cases SET payload=?,revision=revision+1,updated_at=? WHERE id=?").run(JSON.stringify(body),toIso(),row.id);
    recordEvent(db,read(db,row.id)!,actor,row.status,label,detail,false);
    return getTradeinFeeCase(actor,row.id,db,tab);
  });
}
