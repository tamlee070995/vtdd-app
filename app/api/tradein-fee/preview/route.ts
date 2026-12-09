import { NextRequest, NextResponse } from "next/server";
import { isSameOriginRequest } from "@/lib/request-origin";
import { changeFeePassword, FeeLoginRateLimitError, FEE_SESSION_COOKIE, FEE_SESSION_PATH, loginTradeinFee, logoutTradeinFee,
  feeLoginSources, verifyFeePassword } from "@/lib/tradein-fee-auth";
import { POST as loginStaff } from "@/app/api/auth/staff-login/route";
import { normalizeCode } from "@/lib/staff-security";
import { currentFeeSession } from "@/lib/tradein-fee-session";
import { clearStaffSessionCookies, STAFF_SESSION_COOKIE } from "@/lib/staff-auth";
import { clearAdminCookies } from "@/lib/admin-auth";
import {
  FEE_ATTACHMENT_COUNT, FEE_ATTACHMENT_MAX, getTradeinFeeCase, getTradeinFeeEvidence, listTradeinFeeCases,
  ensureFeeCaseRouting, feeCaseLease, feeChangeCaseDetail, feePreSupport, requireNewFeeCase, saveTradeinFeeCase, transitionTradeinFeeCase, type IncomingFeeEvidence,
} from "@/lib/tradein-fee-cases";
import { applyBulkAction, applyBulkCases, changeFeeDataSource, feeAdminChange, feeAdminOverview, feeBackup, feeBonusReport,
  feeBonusRules, feeDataSourceForExport, feeDataSources, feeMissingPrograms, feeNoticeChange, feeNoticeFeed, feeOperations, feeRuleHeaders,
  confirmFeeModelSuggestion, feeModelQueue, feeModelQueueExport, importFeeMappings,
  importFeeRules, previewBulkCases, recalculateFeePriceCases, recalculateFeeRuleCases, recalculateOpenFeeCases, saveFeeBonus, uploadFeeDataSource } from "@/lib/tradein-fee-operations";
import { feeAllows, isFeeCategoryRole } from "@/lib/tradein-fee-permissions";
import { feeQualityReport } from "@/lib/tradein-fee-quality";
import { feeAudit, feeWriteAllowed, requireFee } from "@/lib/tradein-fee-system";
import { findFeeStaff } from "@/lib/tradein-fee-staff";
import { feeOriginalRuleKeys, feePriceSnapshotOverview, getFeeSnapshotPrice, lookupTradeinFeePreview, runTradeinFeePreview, tradeinFeePreviewEnabled } from "@/lib/tradein-fee-preview";
import { tradeinFeeLive } from "@/lib/tradein-fee-mode";
import { feeDesktopNotice, isFeeMobileDevice } from "@/lib/tradein-fee-device";
import { FEE_DATA_FILE_LIMIT, FEE_PRICE_FILE_LIMIT, readFeePriceFile } from "@/lib/tradein-fee-price-file";
import { changeFeePriceVersion, changeFeeSourcePrice, feePricingAccess, feeUploadScope, getFeePriceVersion, listFeePriceVersions, removeFeeOverride,
  saveFeeMapping, saveFeePriceDraft, saveFeeRule, toggleFeeSourceRule } from "@/lib/tradein-fee-price-store";
import { feePriceKey, sameFeePricePeriod } from "@/lib/tradein-fee-price-types";
import { feeBulkGuide, feeDataGuide, feeMappingGuide, feePriceGuide, feeRuleGuide, type FeeImportGuide } from "@/lib/tradein-fee-import-guide";
import { buildFeeImportWorkbook, streamFeeDataWorkbook } from "@/lib/tradein-fee-template";
import { FeeWorkflowError, feeCasePeriod, feeDecisionLabels, feeSourceStatusLabels, feeStatusLabels, normalizeFeeIdentifier, validFeeIdentifier, type FeeActor } from "@/lib/tradein-fee-workflow";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff" };
const modes = ["difference", "return", "shortage", "risk"] as const;
const actions = ["submit", "request-info", "forward", "decide", "complete", "recalculate", "delete","return","shortage","risk"] as const;
const decisions = ["full", "partial", "none", "risk"] as const;
const text = (value: unknown, length: number) => typeof value === "string" ? value.trim().slice(0, length) : "";
const job = (value: unknown) => text(value, 80);
const keyOf = (request: NextRequest) => request.cookies.get(FEE_SESSION_COOKIE)?.value;

function loginFeeStaff(request:NextRequest, maNV:string,password:string) {
  const forwarded=new Headers(request.headers);
  forwarded.delete("content-length");
  forwarded.set("accept","application/json");
  return loginStaff(new NextRequest(request.url,{method:"POST",headers:forwarded,
    body:JSON.stringify({maNV,password,next:"/cong-cu-ho-tro/tinh-lech-phi-thu-cu"})}));
}

function caseTab(request:NextRequest) {
  const tab=request.headers.get("x-fee-case-tab");
  return tab&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(tab)?tab:undefined;
}

async function currentActor(touch=false) {
  const actor = await currentFeeSession(touch);
  if (!actor) throw new FeeWorkflowError("Phiên đăng nhập đã hết hạn. Xin đăng nhập lại.", 401,"FEE_SESSION_ENDED");
  ensureFeeCaseRouting();
  return actor;
}

function success(value: object = {}) {
  return NextResponse.json({ success: true, ...value }, { headers });
}

function fail(error: unknown) {
  const message = error instanceof FeeWorkflowError ? error.message : "Chưa đọc được kho hồ sơ thử. Xin thử lại.";
  const responseHeaders = error instanceof FeeLoginRateLimitError
    ? { ...headers, "Retry-After": String(error.retryAfterSeconds) }
    : headers;
  return NextResponse.json({ success: false, message, code:error instanceof FeeWorkflowError?error.code:undefined },
    { status: error instanceof FeeWorkflowError ? error.status : 503, headers: responseHeaders });
}

async function boundedRequest(request: NextRequest, size: number) {
  if (!request.body) throw new FeeWorkflowError("Chưa đọc được yêu cầu.");
  if (Number(request.headers.get("content-length")) > size) throw new FeeWorkflowError("Dữ liệu gởi lên quá lớn.", 413);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > size) {
      await reader.cancel();
      throw new FeeWorkflowError("Dữ liệu gởi lên quá lớn.", 413);
    }
    chunks.push(value);
  }
  return new Request(request.url, { method: "POST", headers: request.headers, body: new Uint8Array(Buffer.concat(chunks)) });
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new FeeWorkflowError("Chưa đọc được yêu cầu.");
  return value as Record<string, unknown>;
}

function imeiOf(input: unknown) {
  const entry = typeof input === "string" ? normalizeFeeIdentifier(input) : "";
  if (!validFeeIdentifier(entry)) throw new FeeWorkflowError("Xin nhập IMEI đủ 15 số hoặc số sê ri.");
  return entry;
}

function uploadMime(bytes: Uint8Array) {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (data.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  throw new FeeWorkflowError("Xin chọn hình JPG, PNG, WebP hoặc hồ sơ PDF.");
}

async function readUploads(form: FormData): Promise<IncomingFeeEvidence[]> {
  const files = form.getAll("evidence");
  if (files.length > FEE_ATTACHMENT_COUNT) throw new FeeWorkflowError("Mỗi hồ sơ nhận tối đa 3 tập tin.");
  return Promise.all(files.map(async file => {
    if (typeof file === "string" || !file.size || file.size > FEE_ATTACHMENT_MAX) {
      throw new FeeWorkflowError("Mỗi tập tin đính kèm phải nhỏ hơn hoặc bằng 4 MB.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { name: file.name.replace(/[\p{Cc}<>/\\]/gu, "_").slice(0, 120) || "Chung-tu", mime: uploadMime(bytes), bytes };
  }));
}

async function saveFromForm(request: NextRequest) {
  const actor = await currentActor();
  if(!feeAllows(actor,"CASE.CREATE"))requireFee(actor,"CASE.EDIT");
  const limited = await boundedRequest(request, FEE_ATTACHMENT_COUNT * FEE_ATTACHMENT_MAX + 32_768);
  let form: FormData;
  try { form = await limited.formData(); } catch { throw new FeeWorkflowError("Chưa đọc được hồ sơ hoặc tập tin gởi lên."); }
  let body: Record<string, unknown>;
  try { body = object(JSON.parse(String(form.get("case") || ""))); } catch { throw new FeeWorkflowError("Chưa đọc được thông tin hồ sơ."); }
  const mode = modes.find(value => value === body.mode);
  if (!mode) throw new FeeWorkflowError("Xin chọn cách tính phí.");
  const removed = form.getAll("remove").slice(0, FEE_ATTACHMENT_COUNT).map(job);
  const result = saveTradeinFeeCase(actor, job(body.operation), {
    id: job(body.id), revision: Number(body.revision) || 0, imei: imeiOf(body.imei), mode, model: text(body.model, 180),
    grade: text(body.grade, 4), note: text(body.note, 2000), categoryFirst: body.categoryFirst === true,
  }, await readUploads(form), removed,undefined,caseTab(request));
  return success({ case: result });
}

async function uploadFeePrice(request: NextRequest) {
  const actor = await currentActor();
  if(!feeAllows(actor,"SOURCES.UPLOAD"))requireFee(actor,"RULES.SPECIAL_PRICE");
  const limited = await boundedRequest(request, FEE_PRICE_FILE_LIMIT + 32_768);
  let form: FormData;
  try { form = await limited.formData(); } catch { throw new FeeWorkflowError("Chưa đọc được tập tin bảng giá."); }
  const scope = feeUploadScope(form);
  if(!scope.program)requireFee(actor,"SOURCES.UPLOAD");
  const file = form.get("price");
  if (!file || typeof file === "string") throw new FeeWorkflowError("Xin chọn tập tin bảng giá.");
  const parsed = await readFeePriceFile(file, scope);
  return success({ version: saveFeePriceDraft(actor, scope, file.name, parsed) });
}

async function uploadOperations(request:NextRequest,op:string) {
  const actor=await currentActor();
  requireFee(actor,op==="bulk-upload"?"CASE.CREATE.BULK":op==="rules-upload"?"RULES.IMPORT":op==="mapping-upload"?"UNMAPPED.MANAGE":"SOURCES.UPLOAD");
  const limited=await boundedRequest(request,(op==="data-upload"?FEE_DATA_FILE_LIMIT:FEE_PRICE_FILE_LIMIT)+32_768);
  let form:FormData;
  try{form=await limited.formData();}catch{throw new FeeWorkflowError("Chưa đọc được tập tin.");}
  const file=form.get("file");
  if(!file||typeof file==="string")throw new FeeWorkflowError("Xin chọn tập tin.");
  if(op==="bulk-upload")return success({rows:await previewBulkCases(actor,file)});
  if(op==="rules-upload")return success(await importFeeRules(actor,file));
  if(op==="mapping-upload")return success({rows:await importFeeMappings(actor,file)});
  return success({sources:await uploadFeeDataSource(actor,file)});
}

function changePricing(actor: FeeActor, body: Record<string, unknown>) {
  if(body.action==="price-recalculate")return success({recalculation:recalculateFeePriceCases(actor,job(body.id))});
  if(body.action==="price-recalculate-open")return success(recalculateOpenFeeCases(actor,body.ids));
  if (body.action === "price-version") {
    const change = (["apply","withdraw","discard","dates"] as const).find(value => value === body.change);
    if (!change) throw new FeeWorkflowError("Xin chọn thao tác cho bảng giá.");
    return success({ version: changeFeePriceVersion(actor, job(body.id), change, feePriceSnapshotOverview().base, body) });
  }
  if(body.action==="price-source-status"){
    requireFee(actor,"SOURCES.ROLLBACK");
    const id=job(body.id);
    const source=getFeeSnapshotPrice(id);
    if(!source)throw new FeeWorkflowError("Chưa tìm thấy bảng giá gốc còn trong kỳ lưu.",404);
    changeFeeSourcePrice(actor,source,body.disabled===true);
    return success({version:getFeeSnapshotPrice(id)});
  }
  if (body.action === "price-rule") {
    requireFee(actor,"RULES.PROGRAM");
    const previousId=text(body.previousId,400);
    const rule=saveFeeRule(actor,{...body,previousId},undefined,previousId?feeOriginalRuleKeys():undefined);
    return success({recalculation:recalculateFeeRuleCases(actor,[rule])});
  } else if (body.action === "price-mapping") {
    requireFee(actor,"RULES.MODEL_MAP");
    const model = feePriceKey(text(body.target,180));
    if (!feePriceSnapshotOverview().models.some(name => feePriceKey(name) === model)) throw new FeeWorkflowError("Xin chọn model có trong bảng giá.");
    saveFeeMapping(actor, body);
  } else if (body.action === "price-remove-override" && (body.kind === "rule" || body.kind === "mapping")) {
    removeFeeOverride(actor, text(body.id,400), body.kind);
  } else if(body.action==="price-rule-status"){
    requireFee(actor,"RULES.PROGRAM");
    const id=text(body.id,400);
    if(!feePriceSnapshotOverview().rules.some(row=>row.id===id))throw new FeeWorkflowError("Chưa tìm thấy mã trợ giá.",404);
    toggleFeeSourceRule(actor,id,body.disabled===true);
  } else throw new FeeWorkflowError("Chưa tìm thấy thao tác bảng giá.", 404);
  return success();
}

export async function POST(request: NextRequest) {
  try {
    if (!tradeinFeePreviewEnabled()) throw new FeeWorkflowError("Chưa mở công cụ này.", 404);
    if (isFeeMobileDevice(request.headers)) throw new FeeWorkflowError(feeDesktopNotice, 403);
    if (!isSameOriginRequest(request) || request.headers.get("sec-fetch-site") === "cross-site") throw new FeeWorkflowError("Yêu cầu không hợp lệ.", 403);
    const content = request.headers.get("content-type") || "";
    if (content.startsWith("multipart/form-data")) {
      const op=request.nextUrl.searchParams.get("op")??"";
      if(op==="price-upload")return await uploadFeePrice(request);
      if(["bulk-upload","rules-upload","data-upload","mapping-upload"].includes(op))return await uploadOperations(request,op);
      return await saveFromForm(request);
    }
    if (!content.startsWith("application/json")) throw new FeeWorkflowError("Chưa đọc được yêu cầu.", 415);
    const limited = await boundedRequest(request, 160_000);
    let body: Record<string, unknown>;
    try { body = object(await limited.json()); } catch { throw new FeeWorkflowError("Chưa đọc được yêu cầu."); }
    const action = body.action;
    if(action==="register")throw new FeeWorkflowError("Công cụ đã ngưng nhận ghi danh.",410);
    if (action === "login") {
      const id = text(body.username, 80).toLowerCase();
      const password = body.password;
      if (!id || typeof password !== "string" || !password || password.length > 128) throw new FeeWorkflowError("Tên đăng nhập hoặc mật khẩu chưa đúng.", 401);
      const staffCode=normalizeCode(id),sources=feeLoginSources(id,staffCode);
      if(sources.staff&&!sources.separate)return loginFeeStaff(request,staffCode,password);
      const { actor, token, sessionSeconds } = await loginTradeinFee(id, password).catch(error=>{
        if(sources.staff&&error instanceof FeeWorkflowError&&error.status===401)return {actor:null,token:"",sessionSeconds:0};
        throw error;
      });
      if(!actor)return loginFeeStaff(request,staffCode,password);
      logoutTradeinFee(keyOf(request));
      const res = success({ actor });
      res.cookies.set(FEE_SESSION_COOKIE, token, { httpOnly: true, sameSite: "strict", secure: tradeinFeeLive() || request.nextUrl.protocol === "https:", maxAge: sessionSeconds, path: FEE_SESSION_PATH });
      return res;
    }
    if (action === "logout") {
      const key=keyOf(request);
      logoutTradeinFee(key);
      const res = success();
      if(!key&&request.cookies.has(STAFF_SESSION_COOKIE)){clearStaffSessionCookies(res);clearAdminCookies(res);}
      res.cookies.set(FEE_SESSION_COOKIE, "", { maxAge: 0, path: FEE_SESSION_PATH });
      return res;
    }
    const actor = await currentActor(action==="session-activity");
    if(action==="session-activity")return success();
    if(action==="password"){await changeFeePassword(actor,body);return success();}
    if(action==="admin-account"&&body.change!=="revoke")throw new FeeWorkflowError("Tài khoản được quản lý tại Quản trị → Nhân viên & phân quyền.",410);
    if(typeof action==="string"&&action.startsWith("admin-"))return success(await feeAdminChange(actor,body));
    if(action==="notice")return success({notices:feeNoticeChange(actor,body)});
    if(action==="case-lease"){
      const id=job(body.id),tab=caseTab(request);
      const lease=feeCaseLease(actor,id,body.release===true,undefined,tab);
      return success(body.view===true?{case:getTradeinFeeCase(actor,id,undefined,tab)}:{lease});
    }
    feeWriteAllowed(actor);
    if(action==="bonus")return success({rules:saveFeeBonus(actor,body)});
    if(action==="data")return success({sources:changeFeeDataSource(actor,body)});
    if(action==="bulk-cases")return success({rows:await applyBulkCases(actor,body)});
    if(action==="bulk-action")return success({rows:applyBulkAction(actor,body)});
    if(action==="confirm-model-suggestion")return success(confirmFeeModelSuggestion(actor,body,caseTab(request)));
    if(action==="presupport")return success({presupport:feePreSupport(actor,body)});
    if(action==="case-period"||action==="case-recovery")return success({case:feeChangeCaseDetail(actor,body,undefined,caseTab(request))});
    if (typeof action === "string" && action.startsWith("price-")) return changePricing(actor, body);
    if (action === "transition") {
      const event = actions.find(value => value === body.event);
      if (!event) throw new FeeWorkflowError("Xin chọn thao tác xử lý.");
      if(["return","risk","shortage","delete"].includes(event))await verifyFeePassword(actor,body.currentPassword);
      return success({ case: transitionTradeinFeeCase(actor, job(body.operation), {
        id: job(body.id), revision: Number(body.revision) || 0, action: event, note: text(body.note, 2000),
        decision: decisions.find(value => value === body.decision),
        supportMode: body.supportMode === "percent" || body.supportMode === "amount" ? body.supportMode : undefined,
        value: typeof body.value === "number" && Number.isFinite(body.value) ? body.value : undefined,
      },undefined,caseTab(request)) });
    }
    if(!feeAllows(actor,"CASE.CREATE"))requireFee(actor,"CASE.EDIT");
    const imei = imeiOf(body.imei);
    const caseId=job(body.caseId);
    const sourceCase=caseId?getTradeinFeeCase(actor,caseId):undefined;
    if(sourceCase&&sourceCase.imei!==imei)throw new FeeWorkflowError("IMEI không khớp với hồ sơ đã chọn.");
    if (action === "lookup") {
      if(!caseId)requireNewFeeCase(imei);
      const transaction = lookupTradeinFeePreview(imei,sourceCase);
      if(!transaction&&body.allowPending===true)return success({transaction:{imei,label:"",date:"",program:"",partner:"",oldModel:"",
        oldGrade:"",sku:"",original:{base:0,brand:0,mwg:0},source:"copy",mappedModel:"",mappingSource:"catalog",suggestedGrade:"",
        hasListPrice:false,availableModels:[],pricePeriod:{from:"",to:"",gradeCount:5},pending:true}});
      if (!transaction) throw new FeeWorkflowError("Chưa tìm thấy IMEI hoặc số sê ri trong kho giao dịch.",404,"FEE_TRANSACTION_MISSING");
      return success({ transaction });
    }
    const mode = modes.find(value => value === body.mode);
    if (action !== "calculate" || !mode) throw new FeeWorkflowError("Xin chọn cách tính phí.");
    try {
      return success({ result: runTradeinFeePreview(imei, mode, text(body.model, 180), text(body.grade, 4), sourceCase) });
    } catch (error) {
      throw new FeeWorkflowError(error instanceof Error ? error.message : "Chưa tính được phí.", 422);
    }
  } catch (error) { return fail(error); }
}

const vietDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" });

async function exportCases(actor: FeeActor, query: URLSearchParams) {
  requireFee(actor,"EXPORT.DOWNLOAD");
  const period=text(query.get("period"),12), year=text(query.get("year"),4), status=text(query.get("status"),40), partner=text(query.get("partner"),16);
  const all=query.get("all")==="1";
  if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new FeeWorkflowError("Kỳ đối soát chưa đúng định dạng.");
  if(year&&!/^20\d\d$/.test(year))throw new FeeWorkflowError("Xin nhập năm đối soát hợp lệ.");
  if(actor.role==="admin"&&!period&&!year)throw new FeeWorkflowError("Xin chọn tháng hoặc năm trước khi xuất.");
  const rows = listTradeinFeeCases(actor).filter(row => {
    const month=feeCasePeriod(row);
    return (!isFeeCategoryRole(actor.role)||row.categoryRoute===actor.role)&&
      row.status!=="draft"&&(all||row.status==="done")&&(!period||month===period)&&(!year||month.startsWith(year))&&
      (!status||row.status===status||row.gas?.status===status)&&(!partner||row.partner===partner);
  });
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  const sheet = book.addWorksheet("Đối soát");
  sheet.columns = [
    { header: "Mã hồ sơ", width: 72 }, { header: "IMEI", width: 23 }, { header: "Đối tác", width: 22 },
    { header: "Ngày hoàn tất", width: 18 }, { header: "Hình thức", width: 27 },
    { header: "Phí ban đầu", width: 16 }, { header: "Đã hỗ trợ", width: 16 }, { header: "Còn lại", width: 16 }, { header: "Kỳ xử lý", width: 16 },
    ...["Ngày xuất","Ngày lập","Máy thu","Loại ban đầu","Model thực tế","Loại thực tế","Giá xác thực tế","Trợ giá hãng","Trợ giá MWG",
      "Tình trạng","Lý do đối tác","Ghi chú Phòng bảo hành",...(actor.role==="partner"?[]:["Nhân viên truy thu","Số tiền theo nhân viên"])].map(header=>({header,width:24})),
  ];
  for (const row of rows) {
    const decision = row.settlement?.decision;
    const activeState=(row.status!=="data"&&row.gas?.revision===row.revision&&feeSourceStatusLabels[row.gas.status])||feeStatusLabels[row.status];
    const retained=row.settlement?.remaining??0, staff=row.recovery??[], calc=row.calculation?.mode==="difference"?row.calculation.actual:null;
    sheet.addRow([row.title, row.imei, row.partner, row.completedAt?vietDate.format(new Date(row.completedAt)):"",
      decision === "complete" || !decision ? "Hoàn tất" : feeDecisionLabels[decision],
      row.calculation?.amount ?? 0, row.settlement?.supported ?? 0, retained, feeCasePeriod(row),row.date,row.createdAt,row.oldModel,row.oldGrade,
      row.model,row.grade,calc?.base??0,calc?.brand??0,calc?.mwg??0,activeState,row.gas?.partnerReason??"",row.note,
      ...(actor.role==="partner"?[]:[staff.map(person=>person.code+" "+person.name).join(", "),staff.map((person,i)=>
        person.code+": "+(Math.floor(retained/staff.length)+(i<retained%staff.length?1:0))).join(", ")])]);
  }
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  for (const i of [6, 7, 8]) sheet.getColumn(i).numFmt = "#,##0";
  const data = await book.xlsx.writeBuffer();
  return new Response(new Uint8Array(data), { headers: { ...headers,
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": 'attachment; filename="doi-soat-lech-phi-thu.xlsx"',
  } });
}

async function exportRows(label:string,filename:string,columns:string[],rows:(string|number)[][]) {
  const { Workbook }=await import("exceljs");
  const book=new Workbook(), sheet=book.addWorksheet(label);
  sheet.columns=columns.map(header=>({header,width:24}));
  sheet.getRow(1).font={bold:true};sheet.views=[{state:"frozen",ySplit:1}];
  sheet.addRows(rows);
  const data=await book.xlsx.writeBuffer();
  return new Response(new Uint8Array(data),{headers:{...headers,"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition":`attachment; filename="${filename}.xlsx"`}});
}

async function downloadImportTemplate(guide:FeeImportGuide,rows?: (string|number)[][]) {
  return new Response(await buildFeeImportWorkbook(guide,rows), {headers:{...headers,
    "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition":`attachment; filename="${guide.filename}.xlsx"`}});
}

export async function GET(request: NextRequest) {
  try {
    if (!tradeinFeePreviewEnabled()) throw new FeeWorkflowError("Chưa mở công cụ này.", 404);
    if (isFeeMobileDevice(request.headers)) throw new FeeWorkflowError(feeDesktopNotice, 403);
    const query = request.nextUrl.searchParams;
    const action = query.get("op");
    const actor = await currentActor();
    if(action==="operations")return success(feeOperations(actor));
    if(action==="quality")return success({report:feeQualityReport(actor,text(query.get("month"),20),text(query.get("partner"),32))});
    if(action==="model-queue")return success({modelQueue:feeModelQueue(actor)});
    if(action==="mapping-export")return await downloadImportTemplate(feeMappingGuide,feeModelQueueExport(actor));
    if(action==="notice-count")return success({unread:feeNoticeFeed(actor).filter(item=>!item.read).length});
    if(action==="recovery-staff")return success({staff:findFeeStaff(actor,query.get("q"))});
    if(action==="admin")return success(feeAdminOverview(actor));
    if(action==="backup")return new Response(JSON.stringify(feeBackup(actor),(_,value)=>value instanceof Uint8Array?Buffer.from(value).toString("base64"):value),{
      headers:{...headers,"Content-Type":"application/json","Content-Disposition":'attachment; filename="sao-luu-lech-phi.json"'}});
    if(action==="bonus")return success({rules:feeBonusRules(actor)});
    if(action==="data-sources")return success({sources:feeDataSources(actor)});
    if(action==="data-export") {
      const id=text(query.get("id"),80);
      const {filename,entries}=feeDataSourceForExport(actor,id);
      feeAudit(actor.id,"Xuất nguồn giao dịch",id,String(entries.length));
      return new Response(await streamFeeDataWorkbook(entries),{headers:{...headers,
        "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition":`attachment; filename="${filename}.xlsx"`}});
    }
    if(action==="bonus-report") {
      const period=text(query.get("period"),7);
      const rows=feeBonusReport(actor,period);
      feeAudit(actor.id,"Xuất thưởng nóng",period,String(rows.length));
      return await exportRows("Thưởng nóng","thuong-nong-"+period,["STT","Ngành hàng","Máy","IMEI / Sê ri","Người tạo","Kho nhập đổi",
        "Ngày xuất","Đối tác","Số tiền thưởng","Ghi chú","Chương trình"],rows);
    }
    if(action==="rules-template") {
      requireFee(actor,"RULES.IMPORT");
      return await downloadImportTemplate(feeRuleGuide);
    }
    if(action==="rules-export"||action==="rules-missing") {
      requireFee(actor,"RULES.IMPORT");
      const rows=action==="rules-export"?feePriceSnapshotOverview().rules.filter(rule=>!rule.disabled).map(({value})=>[
        value.program,value.partner,value.from,value.to,value.rule.percent,value.rule.min,value.rule.max,
        value.rule.blockedPlatform==="APPLE"?"ANDROID_ONLY":value.rule.blockedPlatform==="ANDROID"?"APPLE_ONLY":"BOTH",value.note??""])
        :feeMissingPrograms(actor).map(row=>[row.program,row.partner,row.from,row.to,"","","","BOTH",""]);
      return await exportRows("Trợ giá",action==="rules-missing"?"ma-ct-chua-co-tro-gia":"ma-chuong-trinh-tro-gia",feeRuleHeaders,rows);
    }
    if(action==="bulk-template"||action==="data-template") {
      requireFee(actor,action==="bulk-template"?"CASE.CREATE.BULK":"SOURCES.UPLOAD");
      return await downloadImportTemplate(action==="bulk-template"?feeBulkGuide:feeDataGuide);
    }
    if (action === "prices") {
      const canSeeSources=feeAllows(actor,"SOURCES.VIEW");
      if(query.get("view")==="books")feePricingAccess(actor);
      if(!canSeeSources)requireFee(actor,"RULES.VIEW");
      const result=feePriceSnapshotOverview();
      return success({ ...result, base:canSeeSources?result.base:[], versions:canSeeSources?listFeePriceVersions(actor):[],
        rules:feeAllows(actor,"RULES.VIEW")?result.rules:[],mappings:feeAllows(actor,"RULES.VIEW")?result.mappings:[],
        missingPrograms:query.get("view")==="rules"&&feeAllows(actor,"RULES.VIEW")?feeMissingPrograms(actor):[] });
    }
    if (action === "price") {
      feePricingAccess(actor);
      const id = job(query.get("id"));
      const source = getFeeSnapshotPrice(id);
      if (!source) return success({ version: getFeePriceVersion(actor, id) });
      const replaced = source.state==="source"&&listFeePriceVersions(actor).some(version => version.state === "published" && sameFeePricePeriod(version, source));
      return success({ version: { ...source, state: replaced ? "superseded" : source.state } });
    }
    if (action === "price-template") {
      feePricingAccess(actor);
      const kind = query.get("kind") === "list" ? "list" : "model";
      const choice = query.get("gradeCount");
      const count = choice === "1" ? 1 : choice === "5" ? 5 : 6;
      return await downloadImportTemplate(feePriceGuide(kind,count));
    }
    if (action === "list") return success({ cases: listTradeinFeeCases(actor) });
    if (action === "case") return success({ case: getTradeinFeeCase(actor, job(query.get("id")),undefined,caseTab(request)) });
    if (action === "export") return await exportCases(actor, query);
    if (action === "evidence") {
      const file = getTradeinFeeEvidence(actor, job(query.get("id")), job(query.get("file")));
      const name = encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16));
      return new Response(new Uint8Array(file.bytes), { headers: { ...headers, "Content-Type": file.mime,
        "Content-Disposition": `attachment; filename*=UTF-8''${name}` } });
    }
    throw new FeeWorkflowError("Không tìm thấy mục này.", 404);
  } catch (error) { return fail(error); }
}
