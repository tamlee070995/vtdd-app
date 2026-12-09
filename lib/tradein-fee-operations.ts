import { randomUUID } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { tradeinFeeDatabase, feeTransaction, tradeinFeeSnapshotInfo } from "./tradein-fee-db";
import { feeAccounts, manageFeeAccount, verifyFeePassword } from "./tradein-fee-auth";
import { feePreSupport, getTradeinFeeCase, listFeeDataMaintenanceCases, listTradeinFeeCases, requireNewFeeCase, saveTradeinFeeCase, transitionTradeinFeeCase, type FeeSave } from "./tradein-fee-cases";
import { TRADEIN_GRADES, type TradeinFeeMode } from "./tradein-fee-calculator";
import { feeBulkModes, feeDataGuide, feeMappingGuide, feeRuleGuide } from "./tradein-fee-import-guide";
import { feeActiveTransactions, feeApplicablePriceVersion, feeOriginalTransactions, feePriceSnapshotOverview, feeSourcePolicy, feeSpecialGradeIssue, feeTransactionImeis,
  hasTradeinFeeRule, lookupTradeinFeePreview, retainFeeCaseTransactions, type PreviewTransaction } from "./tradein-fee-preview";
import { feePriceKey, feeProgramCode, sameFeePricePeriod, type FeeMissingProgram, type FeeProgramRule } from "./tradein-fee-price-types";
import { amount, headerKey, readFeeTable } from "./tradein-fee-price-file";
import { feePriceDates, getFeePriceVersion, listFeePriceVersions, outsideFeePriceRetention, saveFeeMapping, saveFeeRule } from "./tradein-fee-price-store";
import { feeAllows } from "./tradein-fee-permissions";
import { feeModelSuggestions } from "./tradein-fee-model-suggestions";
import { cleanFeeText, dropRecord, feeAudit, feePeriodOpen, feePeriodPattern, feePeriodRangesOverlap, feePeriods, feeSettings, feeSettingsFields, feeSystem, feeWriteAllowed,
  putRecord, record, records, requireFee, type FeePeriod, type FeeSetting } from "./tradein-fee-system";
import { feeCaseListTime, feeCasePeriod, FeeWorkflowError, normalizeFeeIdentifier, validFeeIdentifier, type FeeActor, type FeeCase, type FeeStatus } from "./tradein-fee-workflow";

export const feeRuleHeaders=feeRuleGuide.columns.map(column=>column.key);
const feeRuleVietnamese=["MÃ CT","MÃ ĐỐI TÁC","TỪ NGÀY","ĐẾN NGÀY","TỈ LỆ","TỐI THIỂU","TỐI ĐA","LOẠI TRỪ","GHI CHÚ"];
const feeDataHeaders=feeDataGuide.columns.map(column=>column.key);
const bulkActions: Record<string,TradeinFeeMode> = {
  ...feeBulkModes, NORMAL:"difference", DIFFERENCE:"difference", RISK:"risk", RISK_TRANSFER:"risk",
  SHORTAGE:"shortage", RETURN:"return",
};
const gradeFrom=(value:string)=>{
  const grade=value.trim().match(/(?:^|[^\d])([1-6]\s*\+?)$/)?.[1].replace(/\s/g,"");
  return TRADEIN_GRADES.find(item=>item===grade)??"";
};
const localDate=(value:string|number)=>{
  if(typeof value==="number"&&value>0&&value<3000000) return new Date(Date.UTC(1899,11,30)+Math.floor(value)*86400000).toISOString().slice(0,10);
  const raw=String(value);
  const match=raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return match ? `${match[3]}-${match[2].padStart(2,"0")}-${match[1].padStart(2,"0")}` : raw.slice(0,10);
};
const vietnamIssueDate = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short"});
const identifier=(value:unknown)=>normalizeFeeIdentifier(String(value??""));
type Result = { row:number; imei:string; id?:string; error?:string; status?:FeeStatus; input?:FeeSave };
const operationsError=(error:unknown)=>error instanceof FeeWorkflowError?error.message:"Chưa xử lý được dòng này.";
function batchRows<T>(items:unknown,limit:number,run:(item:Record<string,unknown>,index:number)=>T) {
  if(!Array.isArray(items)||!items.length||items.length>limit) throw new FeeWorkflowError(`Mỗi đợt nhận từ 1 tới ${limit} dòng.`);
  return items.map((item,index)=>{
    try {
      if(!item||typeof item!=="object") throw new FeeWorkflowError("Dòng dữ liệu chưa hợp lệ.");
      return run(item,index);
    } catch(error) {
      if(!(error instanceof FeeWorkflowError)) throw error;
      return {row:index+1,id:cleanFeeText(item?.id),imei:cleanFeeText(item?.imei),error:operationsError(error)};
    }
  });
}

export async function previewBulkCases(actor:FeeActor,file:File) {
  requireFee(actor,"CASE.CREATE.BULK"); feeWriteAllowed(actor);
  const rows=await readFeeTable(file,["IMEI"],50,{alternative:["IMEI_MAY_THU_CU"]});
  const db=tradeinFeeDatabase(), seen=new Set<string>();
  return rows.map(({number,values}):Result=>{
    const get=(...keys:string[])=>String(keys.map(key=>values[headerKey(key)]).find(value=>value!==undefined&&value!=="")??"");
    const imei=identifier(get("IMEI","IMEI_MAY_THU_CU")), grade=gradeFrom(get("LOAI_THUC_TE","ACTUAL_GRADE","LOAI"));
    const type=headerKey(get("HINH_THUC_XU_LY","CASE_ACTION","XU_LY")).replace(/[^A-Z]+/g,"_");
    if(type&&!Object.hasOwn(bulkActions,type)) return {row:number,imei,error:"Hình thức xử lý chưa hợp lệ. Xin chọn theo tập tin mẫu."};
    const mode=type?bulkActions[type]:"difference";
    const note=get("GHI_CHU_PBH","PBH_NOTE","NOTE").slice(0,2000);
    if(!validFeeIdentifier(imei)||(mode==="difference"&&!grade)||(mode!=="difference"&&!note)) return {row:number,imei,error:"Xin coi lại IMEI, loại máy hoặc lý do xử lý."};
    try{
      const oldImei=requireNewFeeCase(imei,db);
      if(seen.has(oldImei))return {row:number,imei,error:"IMEI máy cũ bị trùng trong tập tin."};
      seen.add(oldImei);
    }catch(error){
      if(!(error instanceof FeeWorkflowError))throw error;
      return {row:number,imei,error:error.message};
    }
    const tx=lookupTradeinFeePreview(imei);
    if(mode==="risk"&&tx?.riskTransferAllowed===false) return {row:number,imei,error:"Đối tác này không áp dụng chuyển rủi ro."};
    const raw=get("MODEL_BANG_GIA","MODEL_THUC_TE","ACTUAL_MODEL");
    const model=raw||tx?.mappedModel||"";
    const issue=mode==="difference"?feeSpecialGradeIssue(tx,model,grade):"";
    if(issue)return {row:number,imei,error:issue};
    const input={id:"",revision:0,imei,grade,mode,note,model,categoryFirst:!tx};
    return {row:number,imei,input};
  });
}

export async function applyBulkCases(actor:FeeActor,data:Record<string,unknown>) {
  requireFee(actor,"CASE.CREATE.BULK"); feeWriteAllowed(actor);
  const token=cleanFeeText(data.operation);
  const operation=(index:number)=> {
    const suffix=index.toString(16).padStart(4,"0");
    return token.slice(0,32)+suffix;
  };
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(token)) throw new FeeWorkflowError("Thiếu mã xác nhận đợt nhập.");
  if(data.submit===true && Array.isArray(data.rows) && data.rows.some(row=>["risk","return","shortage"].includes(row?.mode))) {
    await verifyFeePassword(actor,data.currentPassword);
  }
  return batchRows(data.rows,50,(entry,index)=>{
    const imei=identifier(entry.imei),mode=String(entry.mode);
    if(!validFeeIdentifier(imei)||!["difference","risk","return","shortage"].includes(mode)) throw new FeeWorkflowError("Dòng nhập thiếu IMEI hoặc nghiệp vụ.");
    if(mode!=="difference"&&!cleanFeeText(entry.note)) throw new FeeWorkflowError("Xin ghi lý do xử lý ở cột GHI_CHU_PBH.");
    const draft=saveTradeinFeeCase(actor,operation(index*2),{id:"",revision:0,imei,mode:mode as TradeinFeeMode,model:cleanFeeText(entry.model),
      grade:cleanFeeText(entry.grade,4),note:cleanFeeText(entry.note,2000),categoryFirst:entry.categoryFirst===true},[],[]);
    const item=data.submit===true?transitionTradeinFeeCase(actor,operation(index*2+1),{id:draft.id,revision:1,action:"submit",note:""}):draft;
    return {row:index+1,imei,id:item.id,status:item.status};
  });
}

export function applyBulkAction(actor:FeeActor,data:Record<string,unknown>) {
  const action=data.event;
  if(action!=="recalculate"&&action!=="decide") throw new FeeWorkflowError("Xin chọn thao tác hàng loạt.");
  requireFee(actor,action==="recalculate"?"RULES.RECALC":"CASE.PARTNER.DECIDE");
  if(action==="decide"&&actor.role!=="partner") throw new FeeWorkflowError("Mục này dành cho đối tác.",403);
  return batchRows(data.rows,action==="decide"?100:50,(entry,index)=>{
    const decision=data.decision;
    const id=cleanFeeText(entry.id), revision=Number(entry.revision);
    const item=transitionTradeinFeeCase(actor,cleanFeeText(entry.operation),{id,revision,action,note:cleanFeeText(data.note,2000),
      decision:decision==="full"||decision==="partial"||decision==="none"||decision==="risk"?decision:undefined,
      supportMode:data.supportMode==="amount"?"amount":"percent",value:typeof data.value==="number"?data.value:undefined});
    return {row:index+1,id:item.id,imei:item.imei,status:item.status,
      ...(action==="recalculate"&&!item.calculation?{error:item.calculationIssue}: {})};
  });
}

export async function importFeeRules(actor:FeeActor,file:File) {
  requireFee(actor,"RULES.IMPORT");requireFee(actor,"RULES.PROGRAM");feeWriteAllowed(actor);
  const rows=await readFeeTable(file,feeRuleHeaders.slice(0,7),500,{alternative:feeRuleVietnamese.slice(0,7)});
  const saved:FeeProgramRule[]=[];
  const results=rows.map(({number,values})=>{
    const get=(index:number)=>values[headerKey(feeRuleHeaders[index])]??values[headerKey(feeRuleVietnamese[index])]??"";
    try {
      const platform=String(get(7)).toUpperCase();
      if([4,5,6].some(index=>!String(get(index)).trim()))
        throw new FeeWorkflowError("Xin điền tỉ lệ, mức thấp nhất và cao nhất. Nhập số 0 nếu không áp dụng.");
      saved.push(saveFeeRule(actor,{program:String(get(0)),partner:String(get(1)).match(/^\d+/)?.[0]??"",from:localDate(get(2)),to:localDate(get(3)),note:get(8),
        percent:Number(String(get(4)).replace("%","").replace(",",".")),min:amount(get(5),number,"Tối thiểu")??0,
        max:amount(get(6),number,"Tối đa")??0,blockedPlatform:platform==="APPLE_ONLY"?"ANDROID":platform==="ANDROID_ONLY"?"APPLE":
          platform.replace(/^(NONE|BOTH)$/,"")}));
      return {row:number,program:String(get(0)),ok:true};
    }catch(error){if(!(error instanceof FeeWorkflowError))throw error;return {row:number,program:String(get(0)),error:operationsError(error)};}
  });
  return {rows:results,recalculation:recalculateFeeRuleCases(actor,saved)};
}

export function feeMissingPrograms(actor:FeeActor):FeeMissingProgram[] {
  const groups=new Map<string,FeeMissingProgram>();
  const months=new Map<string,string[]>();
  for(const {row:item} of listFeeDataMaintenanceCases(actor,"RULES.VIEW")){
    const program=feeProgramCode(item.program);
    if(!["data","category"].includes(item.status)||item.mode!=="difference"||item.calculation||!/^\d{2,10}$/.test(program)||!item.partner||!/^\d{4}-\d{2}-\d{2}$/.test(item.date))continue;
    const month=item.date.slice(0,7);
    const scope=JSON.stringify([item.program,item.partner,month]);
    let uncovered=months.get(scope);
    if(!uncovered){
      const [year,number]=month.split("-").map(Number);
      const days=new Date(Date.UTC(year,number,0)).getUTCDate();
      uncovered=Array.from({length:days},(_,index)=>month+"-"+String(index+1).padStart(2,"0"))
        .map(date=>hasTradeinFeeRule(date,item.program,item.partner)?"":date);
      months.set(scope,uncovered);
    }
    const index=uncovered.indexOf(item.date);
    if(index<0)continue;
    let first=index,last=index;
    while(first>0&&uncovered[first-1])first--;
    while(last+1<uncovered.length&&uncovered[last+1])last++;
    const from=uncovered[first],to=uncovered[last],key=JSON.stringify([program,item.partner,from,to]);
    if(outsideFeePriceRetention(to))continue;
    const row=groups.get(key)??{program,title:item.program.replace(/^\d+\s*[-–—|:]?\s*/,""),partner:item.partner,from,to,caseIds:[]};
    row.caseIds.push(item.id);
    groups.set(key,row);
  }
  return [...groups.values()].sort((a,b)=>a.program.localeCompare(b.program,"vi",{numeric:true})||a.partner.localeCompare(b.partner)||a.from.localeCompare(b.from));
}

export function recalculateFeeRuleCases(actor:FeeActor,rules:FeeProgramRule[]) {
  let updated=0,pending=0;
  if(!rules.length||!feeAllows(actor,"RULES.RECALC"))return {updated,pending};
  const byProgram=new Map<string,FeeProgramRule[]>();
  for(const rule of rules)byProgram.set(rule.program,[...(byProgram.get(rule.program)??[]),rule]);
  for(const item of listTradeinFeeCases(actor)){
    if(!["data","category"].includes(item.status)||item.mode!=="difference"||item.calculation||
      !byProgram.get(feeProgramCode(item.program))?.some(rule=>(!rule.partner||rule.partner===item.partner)&&rule.from<=item.date&&item.date<=rule.to))continue;
    try{
      const result=transitionTradeinFeeCase(actor,randomUUID(),{id:item.id,revision:item.revision,action:"recalculate",note:"Tính lại sau khi lưu mức trợ giá."});
      if(result.calculation)updated++;else pending++;
    }catch(error){
      if(!(error instanceof FeeWorkflowError))throw error;
      pending++;
    }
  }
  return {updated,pending};
}

export function recalculateFeePriceCases(actor:FeeActor,id:string) {
  requireFee(actor,"RULES.RECALC");
  feeWriteAllowed(actor);
  const version=getFeePriceVersion(actor,id);
  if(version.kind!=="model"||version.state!=="published")throw new FeeWorkflowError("Xin chọn bảng giá theo loại đang áp dụng.",409);
  let updated=0,pending=0,unchanged=0;
  for(const item of listTradeinFeeCases(actor)){
    if(!["data","category","partner","pbh","supplement"].includes(item.status)||item.date<version.from||item.date>version.to||
      (version.partner&&item.partner!==version.partner)||(version.program&&feeProgramCode(item.program)!==feeProgramCode(version.program))||
      item.mode!=="difference")continue;
    const current=feeApplicablePriceVersion(item.imei,item,item.grade);
    if(current===undefined){pending++;continue;}
    if(current!==id)continue;
    try{
      const result=transitionTradeinFeeCase(actor,randomUUID(),{id:item.id,revision:item.revision,action:"recalculate",
        note:`Tính lại theo bảng giá ${version.name}`,priceVersion:id});
      if(result.revision===item.revision)unchanged++;else updated++;
    }catch(error){
      if(!(error instanceof FeeWorkflowError))throw error;
      pending++;
    }
  }
  return {updated,pending,unchanged};
}

export function recalculateOpenFeeCases(actor:FeeActor,ids:unknown) {
  requireFee(actor,"RULES.RECALC");
  requireFee(actor,"SOURCES.VIEW");
  feeWriteAllowed(actor);
  const incomplete=(status:FeeStatus)=>status!=="done"&&status!=="deleted";
  if(ids===undefined)return {caseIds:listTradeinFeeCases(actor).filter(row=>incomplete(row.status)).map(row=>row.id)};
  if(!Array.isArray(ids)||!ids.length||ids.length>20||ids.some(id=>typeof id!=="string"||!id||id.length>180)) {
    throw new FeeWorkflowError("Mỗi lượt tính lại nhận tối đa 20 hồ sơ.");
  }
  const result={updated:0,unchanged:0,pending:0,locked:0,skipped:0};
  for(const id of new Set<string>(ids)){
    try{
      const row=getTradeinFeeCase(actor,id);
      if(!incomplete(row.status)||!feePeriodOpen(row)){result.skipped++;continue;}
      if(row.lockedBy){result.locked++;continue;}
      const updated=transitionTradeinFeeCase(actor,randomUUID(),{id,revision:row.revision,action:"recalculate",refreshPricing:true,note:"Tính lại theo bảng giá đang áp dụng."});
      if(!updated.calculation)result.pending++;
      else if(updated.revision===row.revision)result.unchanged++;
      else result.updated++;
    }catch(error){
      if(!(error instanceof FeeWorkflowError))throw error;
      if(error.code==="FEE_CASE_LOCKED")result.locked++;
      else if(error.status===403||error.status===404||error.status===409)result.skipped++;
      else result.pending++;
    }
  }
  return {recalculation:result};
}

type Source={name:string;state:"draft"|"published"|"archived"|"withdrawn";entries:PreviewTransaction[]; by:string};
const originalFeeSourceId="gas-source";
export async function uploadFeeDataSource(actor:FeeActor,file:File) {
  requireFee(actor,"SOURCES.UPLOAD"); feeWriteAllowed(actor);
  const rows=await readFeeTable(file,["IMEI",...feeDataHeaders.slice(2,13).filter(field=>field!=="Tên sản phẩm")],25000,{large:true,dateTimeColumn:"Ngày xuất"});
  const gradeKey = headerKey("Nhóm tình trạng");
  const invalidGrades = rows.filter(({values}) => !gradeFrom(String(values[gradeKey] ?? "")));
  if (invalidGrades.length) {
    const rowNumbers = invalidGrades.slice(0, 20).map(({number}) => number).join(", ");
    const remaining = invalidGrades.length > 20 ? ` và ${invalidGrades.length - 20} dòng khác` : "";
    throw new FeeWorkflowError(`Cột Nhóm tình trạng có ${invalidGrades.length} dòng ghi loại chưa hợp lệ. Xin coi các dòng ${rowNumbers}${remaining}.`);
  }
  const entries=rows.map(({number,values}):PreviewTransaction=>{
    const get=(key:string)=>values[headerKey(key)]??"";
    const [newImei,oldImei]=[identifier(get("IMEI")),identifier(get("IMEI_1"))].map(key=>validFeeIdentifier(key)?key:"");
    const imei=oldImei||newImei;
    const rawDate=get("Ngày xuất");
    const utcDay=localDate(rawDate);
    const timestamp=typeof rawDate==="string" && /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(rawDate) ? Date.parse(rawDate) : NaN;
    const date=Number.isFinite(timestamp)?vietnamIssueDate.format(timestamp):utcDay;
    if(!imei)throw new FeeWorkflowError(`Dòng ${number} thiếu IMEI hoặc số sê ri hợp lệ.`);
    try{feePriceDates(date,date);}catch{throw new FeeWorkflowError(`Dòng ${number} có ngày xuất chưa hợp lệ.`);}
    const raw=String(get("Đối tác thu mua")).trim(), match=raw.match(/^(\d+)\s*-\s*(.+)$/), partner=match?.[1]??raw;
    const oldGrade=gradeFrom(String(values[gradeKey] ?? ""));
    if(!oldGrade) throw new FeeWorkflowError(`Dòng ${number} thiếu loại ghi nhận hợp lệ.`);
    return {imei,oldImei,newImei,date,...(date!==utcDay?{sourceUtcDate:utcDay}:{}),oldGrade,partner,partnerName:match?.[2]??raw,
      label:"",program:String(get("Tên chương trình")),oldModel:String(get("Tên sản phẩm_1")),sku:String(get("Mã sản phẩm_1")),
      newModel:String(get("Tên sản phẩm")),creator:String(get("Người tạo")),warehouse:String(get("Tên kho nhập đổi")),
      inspection:String(get("Mã phiếu kiểm định")),
      original:{base:amount(get("Đơn giá thu mua (có VAT)"),number,"Đơn giá thu mua")??0,
        brand:amount(get("Đơn giá hỗ trợ máy mới (có VAT)"),number,"Trợ giá hãng")??0,
        mwg:amount(get("Giá on top"),number,"Trợ giá MWG")??0},riskTransferAllowed:partner!=="25264"};
  });
  const id=randomUUID(), db=tradeinFeeDatabase();
  feeTransaction(db,()=>{putRecord("tx-source",id,{name:file.name.slice(0,160),state:"draft",entries,by:actor.id},db);feeAudit(actor.id,"Kiểm tra nguồn giao dịch",id,String(entries.length),db);});
  return feeDataSources(actor);
}
export function feeDataSources(actor:FeeActor) {
  requireFee(actor,"SOURCES.VIEW");
  const original=feeOriginalTransactions();
  const preview=(entries:PreviewTransaction[])=>entries.slice(0,8).map(tx=>({...feeTransactionImeis(tx),date:tx.date,model:tx.oldModel,partner:tx.partner}));
  return [...records<Source>("tx-source").map(({id,value,at})=>({id,at,name:value.name,state:value.state,by:value.by,rows:value.entries.length,preview:preview(value.entries)})),
    ...(!feeSourcePolicy()?[{id:originalFeeSourceId,at:tradeinFeeSnapshotInfo()?.capturedAt??"",name:"Data TCDM",state:"source",by:"",rows:original.length,preview:preview(original)}]:[])];
}
export function feeDataSourceForExport(actor:FeeActor,id:string) {
  requireFee(actor,"SOURCES.EXPORT");
  if(id===originalFeeSourceId&&!feeSourcePolicy())return {filename:"data-tcdm-nguon-goc",entries:feeOriginalTransactions()};
  const source=record<Source>("tx-source",id);
  if(!source)throw new FeeWorkflowError("Chưa tìm thấy nguồn giao dịch.",404);
  return {filename:"data-tcdm-"+id.replace(/[^A-Za-z0-9-]/g,""),entries:source.entries};
}
export function changeFeeDataSource(actor:FeeActor,data:Record<string,unknown>) {
  feeWriteAllowed(actor);
  const action=data.change;
  if(action!=="publish"&&action!=="withdraw"&&action!=="discard") throw new FeeWorkflowError("Xin chọn cách xử lý nguồn.");
  requireFee(actor,action==="publish"?"SOURCES.PUBLISH":action==="withdraw"?"SOURCES.ROLLBACK":"SOURCES.UPLOAD");
  const id=cleanFeeText(data.id), db=tradeinFeeDatabase();
  feeTransaction(db,()=>{
    const item=record<Source>("tx-source",id,db);
    if(!item) throw new FeeWorkflowError("Chưa tìm thấy nguồn giao dịch.",404);
    if(action==="publish") {
      if(item.state==="published") return;
      if(item.state!=="draft"&&item.state!=="archived") throw new FeeWorkflowError("Nguồn này đã thu hồi.",409);
      if(!item.entries.length)throw new FeeWorkflowError("Tập tin nguồn chưa có giao dịch hợp lệ.");
      archiveFeeBonusMonths(db);
      retainFeeCaseTransactions(db);
      const partners=feePriceSnapshotOverview().partners;
      for(const other of records<Source>("tx-source",db)){
        if(other.id!==id&&other.value.state!=="draft")dropRecord("tx-source",other.id,db);
      }
      putRecord("tx-source",id,{...item,state:"published"},db);
      putRecord("tx-policy","current",{sourceId:id,originalArchived:true,partners},db);
    } else {
      if(action==="discard"&&item.state!=="draft") throw new FeeWorkflowError("Chỉ bỏ được bản nháp.",409);
      if(action==="withdraw"&&item.state!=="published") throw new FeeWorkflowError("Chỉ thu hồi được nguồn đang áp dụng.",409);
      if(action==="discard")dropRecord("tx-source",id,db);
      else {
        archiveFeeBonusMonths(db);
        retainFeeCaseTransactions(db);
        putRecord("tx-source",id,{...item,state:"withdrawn"},db);
      }
    }
    feeAudit(actor.id,"Nguồn giao dịch · "+action,id,"",db);
  });
  return feeDataSources(actor);
}

export function feeNoticeFeed(actor:FeeActor, cases?:FeeCase[], now=Date.now()) {
  requireFee(actor,"ACTIVITY.VIEW");
  const seen=new Set(records<boolean>("notice-seen-"+actor.id).map(item=>item.id));
  const hidden=new Set(records<boolean>("notice-hidden-"+actor.id).map(item=>item.id));
  const limits=feeSettings();
  if(!feeSystem().notifications)return [];
  const rows=(cases??listTradeinFeeCases(actor)).filter(row=>row.status!=="draft").slice(0,100).map(row=>{
    const id=row.id+"-"+row.revision;
    const timing=feeCaseListTime(row,now,limits.partnerSlaHours);
    const timeLeft=timing ? limits.partnerSlaHours-Math.max(0,now-Date.parse(timing.startedAt))/3600000 : Infinity;
    const issue=row.calculationIssue || (row.calculation&&row.calculation.amount>=limits.anomalyHighFee?"Phí từ ngưỡng cần coi lại":"");
    return {id,caseId:row.id,title:row.title,status:row.status,at:row.updatedAt,read:seen.has(id),
      alert:row.status==="partner"&&timeLeft<limits.warningHours?timeLeft<0?"Quá hạn phản hồi":"Sắp tới hạn phản hồi":issue};
  });
  const tests=actor.role==="admin"?records<{message:string}>("line-outbox").map(item=>({id:item.id,caseId:"",title:item.value.message,
    status:"category" as const,at:item.at,read:seen.has(item.id),alert:"Thông báo thử"})):[];
  const published=feeAllows(actor,"SOURCES.VIEW")?listFeePriceVersions(actor).filter(book=>book.state==="published"):[];
  const available=feeAllows(actor,"SOURCES.VIEW")?feePriceSnapshotOverview().base.filter(book=>book.state==="source"&&
    !published.some(active=>sameFeePricePeriod(active,book))).concat(published):[];
  const sourceAlerts=available.filter(book=>{
    const left=(Date.parse(book.to+"T23:59:59+07:00")-now)/86400000;
    return left>=0&&left<=limits.sourceExpiryWarningDays;
  }).map(book=>({id:"expiry-"+book.id+"-"+book.to,caseId:"",title:book.name,status:"category" as const,
    at:book.to+"T23:59:59+07:00",read:seen.has("expiry-"+book.id+"-"+book.to),alert:"Bảng giá sắp hết hiệu lực"}));
  return [...tests,...sourceAlerts,...rows].filter(v=>!hidden.has(v.id));
}
export function feeWorkspaceSummary(actor:FeeActor|null) {
  const now=Date.now();
  const cases=actor?listTradeinFeeCases(actor):[];
  const unread=actor&&feeAllows(actor,"ACTIVITY.VIEW")?feeNoticeFeed(actor,cases,now).filter(item=>!item.read).length:0;
  return {now,cases,unread,periods:actor?feePeriods():[],responseHours:actor?feeSettings().partnerSlaHours:48};
}
export function feeNoticeChange(actor:FeeActor, data:Record<string,unknown>) {
  const current=feeNoticeFeed(actor), db=tradeinFeeDatabase();
  feeTransaction(db,()=>{
    const kind=data.change==="hide"?"notice-hidden-":"notice-seen-";
    const picks=data.change==="all"?current:current.filter(item=>item.id===data.id&&(data.change!=="hide"||item.read));
    for(const item of picks) putRecord(kind+actor.id,item.id,true,db);
  });
  return feeNoticeFeed(actor);
}

type Bonus={partner:string;from:string;to:string;low:number;high:number;bonus:number;note:string;active:boolean};
type BonusRows=(string|number)[][];
const bonusArchive="tx-bonus-month";
export function feeBonusRules(actor:FeeActor) {
  requireFee(actor,"HOTBONUS.VIEW");
  return records<Bonus>("bonus").sort((a,b)=>a.value.partner.localeCompare(b.value.partner,"vi",{numeric:true})||
    a.value.from.localeCompare(b.value.from)||a.value.low-b.value.low);
}
export function saveFeeBonus(actor:FeeActor,data:Record<string,unknown>) {
  requireFee(actor,"HOTBONUS.MANAGE");
  const id=cleanFeeText(data.id)||randomUUID(), db=tradeinFeeDatabase();
  feeTransaction(db,()=>{
    if(data.change==="delete")dropRecord("bonus",id,db);
    else {
      const partner=cleanFeeText(data.partner,15);
      const {from,to}=feePriceDates(data.from,data.to);
      const low=Number(data.low), high=Number(data.high), bonus=Number(data.bonus);
      if(!/^\d{2,15}$/.test(partner)||[low,high,bonus].some(n=>!Number.isSafeInteger(n)||n<0)||low>high)
        throw new FeeWorkflowError("Xin coi lại mã đối tác, khoảng giá và mức thưởng.");
      const item={partner,from,to,low,high,bonus,note:cleanFeeText(data.note,400),active:data.active===true};
      if(item.active&&feeBonusRules(actor).some(row=>row.id!==id&&row.value.active&&row.value.partner===partner&&row.value.from<=to&&row.value.to>=from&&
        row.value.low<=high&&row.value.high>=low))throw new FeeWorkflowError("Mức thưởng này chồng ngày và giá với một mức đang dùng.",409);
      putRecord("bonus",id,item,db);
    }
    feeAudit(actor.id,"Thưởng nóng · "+String(data.change),id,"",db);
  });
  return feeBonusRules(actor);
}
export function feeBonusReport(actor:FeeActor,period:string) {
  requireFee(actor,"HOTBONUS.EXPORT");
  if(!feePeriodPattern.test(period))throw new FeeWorkflowError("Xin chọn tháng tính thưởng.");
  const transactions=feeActiveTransactions().filter(row=>row.date.startsWith(period));
  if(transactions.length)return buildBonusRows(transactions,bonusContext(actor));
  const saved=record<{xlsxRowsGzip:string}>(bonusArchive,period);
  if(saved)return JSON.parse(gunzipSync(Buffer.from(saved.xlsxRowsGzip,"base64")).toString("utf8")) as BonusRows;
  throw new FeeWorkflowError("Chưa có giao dịch hoặc báo cáo đã lưu cho tháng này.",404);
}

function bonusContext(actor:FeeActor,db=tradeinFeeDatabase()) {
  return {rules:records<Bonus>("bonus",db).map(item=>item.value).filter(item=>item.active),
    cases:new Map(listTradeinFeeCases(actor,db).map(item=>[item.imei,item]))};
}

function archiveFeeBonusMonths(db:ReturnType<typeof tradeinFeeDatabase>) {
  const months=new Map<string, PreviewTransaction[]>();
  for(const tx of feeActiveTransactions()){
    const month=tx.date.slice(0,7);
    if(!feePeriodPattern.test(month))continue;
    const list=months.get(month);
    if(list)list.push(tx);else months.set(month,[tx]);
  }
  if(!months.size)return;
  const context=bonusContext({id:"system",name:"Hệ thống",role:"admin"},db);
  for(const [month,transactions] of months){
    const rows=buildBonusRows(transactions,context);
    putRecord(bonusArchive,month,{xlsxRowsGzip:gzipSync(JSON.stringify(rows)).toString("base64")},db);
  }
}

function buildBonusRows(transactions:PreviewTransaction[],{rules,cases}:{rules:Bonus[];cases:Map<string,FeeCase>}):BonusRows {
  const used=new Set<string>();
  const result:BonusRows=[];
  for(const tx of transactions) {
    const {oldImei,newImei}=feeTransactionImeis(tx);
    const imei=oldImei||newImei, distinct=imei+"/"+tx.date;
    if(used.has(distinct))continue;
    used.add(distinct);
    const found=[oldImei,newImei].filter(Boolean).map(key=>cases.get(key))
      .find(item=>item?.date===tx.date&&item.partner===tx.partner);
    const hits=rules.filter(rule=>rule.partner===tx.partner&&rule.from<=tx.date&&rule.to>=tx.date&&rule.low<=tx.original.base&&rule.high>=tx.original.base);
    const rejected=found?.mode==="return"||found?.mode==="shortage";
    const bonus=rejected||hits.length!==1?0:hits[0].bonus;
    const reason=rejected?"Không chi thưởng":[found?"Chuyển TCC":"",hits.length>1?"Mức thưởng chồng nhau":!hits.length?"Chưa có mức thưởng":!found?hits[0].note:""].filter(Boolean).join(" · ");
    result.push([result.length+1,"VTDĐ",tx.oldModel,imei,tx.creator??"",tx.warehouse??"",tx.date,tx.partnerName??tx.partner,bonus,reason,tx.program]);
  }
  return result;
}

export function feeAdminOverview(actor:FeeActor) {
  requireFee(actor,"CONFIG.VIEW");
  const db=tradeinFeeDatabase();
  const total=(table:string)=>Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n??0);
  const status=feeSystem(db);
  return {...feeAccounts(actor),settings:feeSettings(db),settingFields:feeSettingsFields,...status,periods:feePeriods(db),
    health:{ snapshot:tradeinFeeSnapshotInfo(db),cases:total("fee_cases"),history:total("fee_events"),attachments:total("fee_attachments"),
      sources:feePriceSnapshotOverview().base.length, last:record("system","health",db) },
    sessions:db.prepare("SELECT s.account,s.expires,a.seen FROM fee_sessions s LEFT JOIN fee_session_activity a USING(token_hash) WHERE s.expires>? ORDER BY s.account").all(Date.now()),
    audit:db.prepare("SELECT actor,action,target,detail,at FROM fee_audit ORDER BY seq DESC LIMIT 150").all(),
    outbox:records("line-outbox",db).slice(0,50),
    jobs:records("qa-job",db).slice(0,30),
  };
}
export async function feeAdminChange(actor:FeeActor,data:Record<string,unknown>) {
  if(data.action==="admin-account"){await manageFeeAccount(actor,data);return feeAdminOverview(actor);}
  const action=data.action;
  const key=action==="admin-settings"?"CONFIG.SAVE":action==="admin-period"?"CONFIG.PERIODS":action==="admin-maintenance"?"SECURITY.MAINTENANCE":
    action==="admin-line-test"?"LINE.TEST":action==="admin-line-config"?"LINE.CONFIG":
    action==="admin-health"||action==="admin-jobs"?"HEALTH.REPAIR":null;
  if(!key)throw new FeeWorkflowError("Xin chọn thao tác quản trị.");
  requireFee(actor,key);
  await verifyFeePassword(actor,data.currentPassword);
  const db=tradeinFeeDatabase();
  feeTransaction(db,()=>{
    if(action==="admin-settings"){
      const updates=Object.fromEntries(Object.entries(feeSettingsFields).map(([key,[label,,min,max]])=>{
        const value=data[key as FeeSetting];
        if(typeof value!=="number"||!Number.isFinite(value)||value<min||value>max)throw new FeeWorkflowError(label+" chưa hợp lệ.");
        return [key,value];
      }));
      putRecord("system","settings",updates,db);
    } else if(action==="admin-period"){
      const month=cleanFeeText(data.month,7), before=feePeriods(db);
      if(!feePeriodPattern.test(month))throw new FeeWorkflowError("Xin chọn kỳ xử lý hợp lệ.");
      const open=data.open===true, isDefault=data.default===true;
      const previous=before.find(item=>item.month===month);
      const from=cleanFeeText(data.from??previous?.from,10),to=cleanFeeText(data.to??previous?.to,10);
      const range=from||to?feePriceDates(from,to):{};
      const period:FeePeriod={month,open,default:isDefault,...range};
      const overlap=before.find(item=>item.month!==month&&feePeriodRangesOverlap(item,period));
      if(overlap)throw new FeeWorkflowError(`Khoảng ngày xuất trùng với kỳ ${overlap.month}. Xin chọn lại ngày.`,409);
      if(!open&&isDefault)throw new FeeWorkflowError("Xin mở kỳ trước khi chọn làm kỳ mặc định.");
      const proposed=before.filter(item=>item.month!==month).concat(period);
      if(!open&&listTradeinFeeCases(actor,db).some(row=>feeCasePeriod(row,proposed)===month&&["category","supplement","partner","pbh"].includes(row.status)))
        throw new FeeWorkflowError("Kỳ này còn hồ sơ đang xử lý.",409);
      if(isDefault) for(const item of before) if(item.default&&item.month!==month) putRecord("period",item.month,{...item,default:false},db);
      putRecord("period",month,period,db);
    } else if(action==="admin-maintenance"||action==="admin-line-config"){
      const current=feeSystem(db), patch=action==="admin-maintenance"?{maintenance:data.enabled===true,message:cleanFeeText(data.message,450)}:{notifications:data.enabled===true};
      putRecord("system","status",{...current,...patch},db);
    }else if(action==="admin-line-test"){
      const id=randomUUID();
      putRecord("line-outbox",id,{message:cleanFeeText(data.message,450)||"Thông báo thử",state:"Đã ghi vào hàng đợi"},db);
    }else if(action==="admin-health"){
      db.exec("REINDEX");
      putRecord("system","health",{at:new Date().toISOString(),report:db.prepare("PRAGMA quick_check").all(),
        foreignKeys:db.prepare("PRAGMA foreign_key_check").all().length},db);
    }else if(action==="admin-jobs"){
      const period=cleanFeeText(data.period,7);
      if(!feePeriodPattern.test(period))throw new FeeWorkflowError("Xin chọn tháng đối soát thử.");
      const complete=listTradeinFeeCases(actor,db).filter(row=>row.status==="done"&&feeCasePeriod(row)===period);
      const alerts=feeNoticeFeed(actor).filter(row=>row.id.startsWith("expiry-")||row.alert==="Sắp tới hạn phản hồi"||row.alert==="Quá hạn phản hồi");
      const id=randomUUID(), message=`Đối soát thử ${period} có ${complete.length} hồ sơ hoàn tất và ${alerts.length} lời nhắc.`;
      putRecord("qa-job",id,{period,cases:complete.length,alerts:alerts.length,message},db);
      putRecord("line-outbox",id,{message,state:"Đã ghi vào hàng đợi"},db);
    }
    feeAudit(actor.id,key,"","",db);
  });
  return feeAdminOverview(actor);
}

export function feeBackup(actor:FeeActor) {
  requireFee(actor,"SECURITY.VIEW");
  const db=tradeinFeeDatabase();
  feeAudit(actor.id,"Tải bản sao lưu","local");
  const tables=["fee_cases","fee_events","fee_gas_event_status","fee_attachments","fee_presupport","fee_price_versions","fee_price_rules","fee_model_mappings","fee_price_history"];
  return feeTransaction(db,()=>({ savedAt:new Date().toISOString(), tables:Object.fromEntries(tables.map(table=>[table,db.prepare(`SELECT * FROM ${table}`).all()])),
    settings:feeSettings(db), periods:feePeriods(db), bonus:feeBonusRules(actor),
    records:db.prepare("SELECT kind,id,payload,updated FROM fee_records WHERE kind IN ('tx-source','tx-policy','tx-case','tx-bonus-month','bonus','system','role-permissions','user-permissions','disabled-rule')").all() }));
}

export const feeMappingHeaders=feeMappingGuide.columns.map(column=>column.key);

function modelQueueTransaction(row:Pick<FeeCase,"imei"|"date"|"partner"|"oldModel">) {
  const tx=lookupTradeinFeePreview(row.imei,row);
  if(!tx||(row.date&&tx.date!==row.date&&tx.sourceUtcDate!==row.date)||(row.partner&&tx.partner!==row.partner))return null;
  if((!row.date||!row.partner)&&(tx.matchedBy!=="old"||(row.oldModel&&feePriceKey(row.oldModel)!==feePriceKey(tx.oldModel))))return null;
  return tx;
}

export function feeModelQueue(actor:FeeActor) {
  const parsedModels:NonNullable<Parameters<typeof feeModelSuggestions>[2]> = new Map();
  return listFeeDataMaintenanceCases(actor,"UNMAPPED.VIEW")
    .filter(({row})=>["data","category"].includes(row.status)&&!row.calculation&&row.mode==="difference").map(({row,canOpen})=>{
    const tx=modelQueueTransaction(row);
    const models=tx?.availableModels??[];
    const selected=[row.model,tx?.mappedModel].filter(Boolean)
      .flatMap(name=>models.filter(model=>feePriceKey(model.name)===feePriceKey(name!)));
    const model=selected.find(entry=>entry.grades.some(grade=>grade===row.grade))??selected[0];
    const issue=!tx?"Thiếu nguồn giao dịch":!models.length?"Thiếu bảng giá đúng ngày xuất":
      !model?"Cần ghép model":!model.grades.some(grade=>grade===row.grade)?"Chưa có giá cho loại thực tế":
      !hasTradeinFeeRule(tx.date,tx.program,tx.partner)?"Thiếu trợ giá đúng ngày xuất":
      !feePeriodOpen(row)?"Kỳ xử lý đã đóng":"";
    const {id,title,imei,oldImei,oldModel,program,partner,date,revision}=row;
    return {row:{id,title,imei,oldImei:tx?.oldImei||oldImei,oldModel:tx?.oldModel||oldModel,program:tx?.program||program,
      partner:tx?.partner||partner,date:tx?.date||date,revision},canOpen,sku:tx?.sku??"",
      suggestions:tx&&(!model||!model.grades.some(grade=>grade===row.grade))?feeModelSuggestions(tx,row.grade,parsedModels):[],
      model:model?.name??"",state:!issue?"ready" as const:issue==="Cần ghép model"?"unmapped" as const:"blocked" as const,issue};
  });
}

export function confirmFeeModelSuggestion(actor:FeeActor, data:Record<string,unknown>, tab?:string) {
  requireFee(actor,"UNMAPPED.MANAGE");
  requireFee(actor,"RULES.MODEL_MAP");
  const entry = listFeeDataMaintenanceCases(actor,"UNMAPPED.VIEW").find(({row})=>row.id===data.id);
  if(!entry || !["data","category"].includes(entry.row.status) || entry.row.calculation || entry.row.mode!=="difference") {
    throw new FeeWorkflowError("Hồ sơ này không còn chờ ghép model.",409);
  }
  const {row,canOpen}=entry;
  if (row.revision!==data.revision) throw new FeeWorkflowError("Hồ sơ đã đổi. Xin cập nhật danh sách trước khi ghép.",409);
  const tx=modelQueueTransaction(row);
  const target=cleanFeeText(data.target,180);
  const suggestions=tx?feeModelSuggestions(tx,row.grade):[];
  if(!tx?.partner||!suggestions.includes(target)) {
    throw new FeeWorkflowError("Đề nghị ghép đã đổi. Xin coi lại model theo bảng giá đang áp dụng.",409);
  }
  if(!tx.sku&&suggestions.length>1) throw new FeeWorkflowError("Xin xác minh mã sản phẩm trước khi ghép máy có nhiều phiên bản.",422);
  if(tx.mappingSource==="mapping"&&tx.mappedModel!==target&&tx.availableModels.some(model=>model.name===tx.mappedModel&&model.grades.some(grade=>grade===row.grade))) {
    throw new FeeWorkflowError("Model đã được ghép. Xin cập nhật danh sách để coi kết quả.",409);
  }
  saveFeeMapping(actor,{raw:tx.oldModel,target,partner:tx.partner,program:feeProgramCode(tx.program),sku:tx.sku});
  if(!canOpen||!feeAllows(actor,"RULES.RECALC"))return {calculated:false};
  try {
    const result=transitionTradeinFeeCase(actor,randomUUID(),{id:row.id,revision:row.revision,
      action:"recalculate",note:"Tính lại sau khi xác nhận ghép model."},undefined,tab);
    return {calculated:Boolean(result.calculation),issue:result.calculationIssue};
  }catch(error){
    if(!(error instanceof FeeWorkflowError))throw error;
    return {calculated:false,issue:error.message};
  }
}

export function feeModelQueueExport(actor:FeeActor) {
  const grouped=new Map<string,{raw:string;partner:string;program:string;count:number}>();
  for(const item of feeModelQueue(actor)){
    const {oldModel:raw,partner,program:sourceProgram}=item.row;
    if(item.state!=="unmapped"||!raw||!partner)continue;
    const program=feeProgramCode(sourceProgram);
    const key=JSON.stringify([feePriceKey(raw),partner,program]);
    const entry=grouped.get(key)??{raw,partner,program,count:0};
    entry.count++;grouped.set(key,entry);
  }
  return [...grouped.values()].map(row=>[row.raw,"",row.partner,row.program,row.count]);
}

export async function importFeeMappings(actor:FeeActor,file:File) {
  requireFee(actor,"UNMAPPED.MANAGE");requireFee(actor,"RULES.MODEL_MAP");feeWriteAllowed(actor);
  const rows=await readFeeTable(file,feeMappingHeaders.slice(0,2),500);
  const queue=feeModelQueue(actor);
  const seen=new Map<string,string>();
  return rows.map(({number,values})=>{
    const [raw,target,partner,program]=feeMappingHeaders.map(key=>String(values[headerKey(key)]??"").trim());
    try{
      if(!raw||!target)throw new FeeWorkflowError("Xin điền tên máy gốc và model trong bảng giá.");
      const matching=queue.filter(({row})=>feePriceKey(row.oldModel)===feePriceKey(raw)&&(!partner||row.partner===partner)&&(!program||feeProgramCode(row.program)===program));
      if(!matching.length)throw new FeeWorkflowError("Không có hồ sơ đang chờ thuộc tên máy và phạm vi này.");
      if(matching.some(({row})=>!modelQueueTransaction(row)?.availableModels.some(item=>feePriceKey(item.name)===feePriceKey(target))))
        throw new FeeWorkflowError("Model này chưa có trong tất cả bảng giá áp dụng. Xin coi lại đối tác, mã CT và ngày xuất.");
      const scope=JSON.stringify([feePriceKey(raw),partner,program]);
      const normalizedTarget=feePriceKey(target);
      const previous=seen.get(scope);
      if(previous&&previous!==normalizedTarget)throw new FeeWorkflowError("Cùng tên máy và phạm vi đã có model khác trong tập tin.");
      if(!previous){saveFeeMapping(actor,{raw,target,partner,program});seen.set(scope,normalizedTarget);}
      return {row:number,id:raw,ok:true};
    }catch(error){
      if(!(error instanceof FeeWorkflowError))throw error;
      return {row:number,id:raw,error:error.message};
    }
  });
}

export function feeOperations(actor:FeeActor) {
  const cases=listTradeinFeeCases(actor);
  const unmapped=feeAllows(actor,"UNMAPPED.VIEW")?cases.filter(row=>["data","category"].includes(row.status)&&!row.calculation):[];
  return { periods:feePeriods(), config:feeSystem(), responseHours:feeSettings().partnerSlaHours, notices:feeAllows(actor,"ACTIVITY.VIEW")?feeNoticeFeed(actor):[],
    presupport: actor.role==="partner"&&feeAllows(actor,"CASE.PRESUPPORT")?feePreSupport(actor):[], unmapped };
}
