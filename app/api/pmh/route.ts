import { PMH_PATH } from "@/lib/pmh-path";
import { NextRequest,NextResponse,after } from "next/server";
import { currentPmhActor } from "@/lib/pmh-auth";
import { PMH_RAM_ROM_MESSAGE,PmhError,assertDistinctPmhImeis,normalizePmhRamRom,pmhFlow,pmhRequestId,validatePmhImei } from "@/lib/pmh-contract";
import { getPmhMaster,pmhConfiguration,pmhIdentity } from "@/lib/pmh-master";
import { checkPmhUpload,uploadPmhFile,pmhFileFingerprint } from "@/lib/pmh-files";
import { nativePmhEngine,pmhAiEnabledFor,verifyPmhEligibility } from "@/lib/pmh-engine";
import { pmhDatabase } from "@/lib/pmh-database";
import { createPmh,getPmh,listPmh,claimPmh,inventoryPmh,decidePmh,resubmitPmh,finishPmh,revealPmhPin,importPmhCodes,recoverPmhSubmission,recoverPmhResubmission,preflightPmhSubmission,publicPmhRecord,savePmhCycle,assertPmhSubmitAllowed,type PmhForm } from "@/lib/pmh-store";
import { isSameOriginRequest } from "@/lib/request-origin";
import { assertPmhWindow,publicPmhSettings,savePmhSettings } from "@/lib/pmh-settings";
import { drainPmhReplication } from "@/lib/pmh-replication";
import { assertPmhCycleOpen, pmhCycleStatus, readPmhCycle } from "@/lib/pmh-cycle";
import { readPmhAdminFile } from "@/lib/pmh-admin-files";
import { inspectPmhLine, pmhLineCredentials, savePmhLine } from "@/lib/pmh-line";
import { pmhModelListSummary, savePmhModelLists } from "@/lib/pmh-model-lists";
export const runtime="nodejs",dynamic="force-dynamic",maxDuration=300;
declare global{var __vtddPmhPostBusy:Set<string>|undefined;}
function json(body:object,status=200){const data={...body} as Record<string,unknown>;if(data.item&&typeof data.item==="object"&&"body" in data.item)data.item=publicPmhRecord(data.item as Parameters<typeof publicPmhRecord>[0]);if(Array.isArray(data.items))data.items=data.items.map(item=>item&&typeof item==="object"&&"body" in item?publicPmhRecord(item):item);return NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});}
function failure(error:unknown){return json({success:false,message:error instanceof PmhError?error.message:"Chưa nhận được kết quả PMH. Xin xem lại hồ sơ trước khi gởi thêm.",code:error instanceof PmhError?error.code:"PMH_UNAVAILABLE",...(error instanceof PmhError&&error.code==="STAFF_SETUP_REQUIRED"?{redirectTo:PMH_PATH}:{})},error instanceof PmhError?error.status:503);}
function catalogModels(rows: readonly (readonly unknown[])[], withMemory = false) {
  const normalize = (value: string) => value.replace(/\s+/g, "").toLowerCase();
  return [...new Set(rows.slice(1).map(row => {
    const name = String(row[0] ?? "").trim(), memory = withMemory ? String(row[1] ?? "").trim() : "";
    return name && memory && !normalize(name).includes(normalize(memory)) ? `${name} (${memory})` : name;
  }).filter(Boolean))];
}
export async function GET(req:NextRequest){
  try{
    const op=req.nextUrl.searchParams.get("op")||"list";
    if(op==="window"){
      const cycle=readPmhCycle();
      if(!cycle)return json({success:true,window:null});
      const { month,start,end,dailyStart,dailyEnd }=cycle;
      return json({success:true,window:{month,start,end,dailyStart,dailyEnd,status:pmhCycleStatus(cycle)}});
    }
    const actor=await currentPmhActor(req);
    if(op==="models"){
      if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền quản lý danh sách model PMH.",403);
      return json({success:true,models:pmhModelListSummary()});
    }
    if(op==="monthly"){
      if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền thiết lập đợt PMH.",403);
      const db=pmhDatabase(),cycle=readPmhCycle(db);
      const stock=db.prepare("SELECT denomination,state,count(*) AS count FROM pmh_codes WHERE cycle=? GROUP BY denomination,state ORDER BY denomination,state").all(cycle?.month??"");
      if(!cycle)return json({success:true,cycle:null,stock});
      const {stores,employees,...dates}=cycle;
      return json({success:true,cycle:{...dates,storeCount:stores.length,employeeCount:employees.length,status:pmhCycleStatus(cycle)},stock});
    }
    if(op==="dashboard"){
      if(!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền xem tổng quan PMH.",403);
      const items=pmhDatabase().prepare(`SELECT coalesce(nullif(cycle,''),strftime('%Y-%m',created_at,'+7 hours')) AS month,
        flow,is_event,status,count(*) AS count FROM pmh_requests GROUP BY 1,2,3,4 ORDER BY month DESC`).all();
      return json({success:true,items});
    }
    if(op==="settings")return json({success:true,settings:publicPmhSettings(actor)});
    if(op==="blocks"){if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền quản lý danh sách chặn.",403);return json({success:true,items:pmhDatabase().prepare("SELECT * FROM pmh_blocks ORDER BY created_at DESC").all()});}
    if(op==="review-bootstrap"){
      if(!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền duyệt hoặc hậu kiểm PMH.",403);
      const active=pmhDatabase().prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==="true";
      return json({success:true,actor,active});
    }
    if(op==="bootstrap") {
      const master=await getPmhMaster(),config=pmhConfiguration();let identity=null,identityMessage="";
      try{identity=pmhIdentity(master,actor);}catch(e){identityMessage=e instanceof PmhError?e.message:"Chưa xác minh được nhân viên.";}
      return json({success:true,actor,identity,identityMessage,models:catalogModels(master.tables.model_moi),oldModels:catalogModels(master.tables.model_cu,true),event:{start:config.EVENT_START||"",end:config.EVENT_END||"",dailyStart:config.PMH_DAILY_START||"",dailyEnd:config.PMH_DAILY_END||""},active:pmhDatabase().prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==="true"});
    }
    if (op === "issued") {
      const query = req.nextUrl.searchParams.get("q");
      const imei = query ? validatePmhImei(query, true) : "";
      const store = actor.pairAccess ? actor.store : pmhIdentity(await getPmhMaster(), actor).store;
      const result = listPmh(actor, { issuedForStore: store, exactOldImei: imei, page: Number(req.nextUrl.searchParams.get("page")) || 1 });
      return json({ success: true, ...result, items: result.items.map(record => ({ ...record, pin: "" })) });
    }
    const id=req.nextUrl.searchParams.get("id")||"";
    if(op==="detail")return json({success:true,item:getPmh(id,actor)});
    if(op==="inventory"){
      const items=inventoryPmh(id,actor);
      return json({success:true,items,aiEnabled:pmhAiEnabledFor(getPmh(id,actor),pmhConfiguration())});
    }
    if(op==="events"){
      if(!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền xem sổ duyệt.",403);
      const record=publicPmhRecord(getPmh(id,actor));const items=pmhDatabase().prepare("SELECT actor,event,created_at,detail FROM pmh_events WHERE request_id=? ORDER BY seq").all(id);if("deliveryPending" in record)for(const event of items)if(event.event==="APPROVED")event.detail=JSON.stringify({message:"Đang lưu mã."});return json({success:true,items});
    }
    if(op!=="list")throw new PmhError("Thao tác chưa đúng.");
    const query=req.nextUrl.searchParams;
    if(query.get("review")==="1"&&!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền duyệt hoặc hậu kiểm PMH.",403);
    return json({success:true,actor,...listPmh(actor,{q:query.get("q")||"",flow:query.get("flow")||"",status:query.get("status")||"",page:Number(query.get("page"))||1,ownOnly:query.get("own")==="1",audit:query.get("audit")==="1"})});
  }catch(error){return failure(error);}
}
export async function POST(req:NextRequest){
  if(!isSameOriginRequest(req)||req.headers.get("sec-fetch-site")==="cross-site")return json({success:false,message:"Yêu cầu không hợp lệ."},403);
  const busy=globalThis.__vtddPmhPostBusy||=new Set<string>();let lockedActor="";
  try{
    const actor=await currentPmhActor(req);
    if(pmhDatabase().prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value!=="true")throw new PmhError("Công cụ PMH mới chưa mở cấp mã.",503,"PMH_NOT_ACTIVE");
    const preflightOnly=req.nextUrl.searchParams.get("op")==="preflight";
    if(!preflightOnly){
      if(busy.has(actor.id))throw new PmhError("Lượt trước còn đang xử lý. Xin xem lại hồ sơ trước khi gởi thêm.",429,"PMH_PROCESSING");
      busy.add(actor.id);lockedActor=actor.id;
    }
    if(!req.headers.get("content-type")?.startsWith("application/json"))throw new PmhError("Biểu mẫu chưa đúng định dạng.");
    const reader=req.body?.getReader();if(!reader)throw new PmhError("Chưa nhận được biểu mẫu.");
    const chunks:Uint8Array[]=[];let size=0;
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>(preflightOnly?1024:18000000)){await reader.cancel();throw new PmhError(preflightOnly?"Yêu cầu kiểm tra IMEI quá lớn.":"Hồ sơ quá lớn; xin giảm dung lượng các tập tin.",413);}chunks.push(value);}
    let body;try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw new PmhError("Chưa đọc được biểu mẫu.");}
    if(!body||typeof body!=="object"||Array.isArray(body))throw new PmhError("Biểu mẫu chưa đúng.");
    if(preflightOnly&&body.action!=="preflight")throw new PmhError("Yêu cầu kiểm tra IMEI chưa hợp lệ.");
    const operationId=pmhRequestId(body.operationId),id=String(body.id||"");
    if(body.action==="models"){
      await savePmhModelLists(actor,{model_cu:body.oldFile,model_moi:body.newFile});
      return json({success:true,message:"Đã áp dụng danh sách model PMH."});
    }
    if(body.action==="line"){
      if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền quản lý LINE.",403);
      const base=pmhConfiguration();
      if(body.mode==="save"){
        savePmhLine(actor,base,body.credentials);
        return json({success:true,message:"Đã lưu cấu hình LINE."});
      }
      if(body.mode==="check"||body.mode==="quota"||body.mode==="test"){
        const result=await inspectPmhLine(actor,pmhLineCredentials(base),body.mode);
        return json({success:true,...result});
      }
      throw new PmhError("Thao tác LINE chưa đúng.");
    }
    if(body.action==="monthly"){
      if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền thiết lập đợt PMH.",403);
      const current=readPmhCycle(),sameMonth=current?.month===body.dates?.month;
      const [stores,employees]=await Promise.all([
        body.storeFile?readPmhAdminFile(body.storeFile,["Mã ST","Tên ST"],["Mã ST","Tên ST","Event"],25000,["Mã ST"]):body.stores??(sameMonth?current?.stores:undefined),
        body.employeeFile?readPmhAdminFile(body.employeeFile,["Mã NV","Tên NV","Mã ST"],["Mã NV","Tên NV","Mã ST"],150000,["Mã NV","Mã ST"]):body.employees??(sameMonth?current?.employees:undefined),
      ]);
      savePmhCycle(body.dates,stores,employees,body.expected,actor);
      return json({success:true,message:"Đã lưu lịch và danh sách đợt PMH."});
    }
    if(body.action==="settings")return json({success:true,settings:savePmhSettings(body.settings,actor),message:"Đã lưu cấu hình PMH."});
    if(body.action==="block"||body.action==="unblock"){
      if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền quản lý danh sách chặn.",403);
      if(!["user","store"].includes(body.kind)||typeof body.identifier!=="string"||!/^\d{1,15}$/.test(body.identifier)||typeof body.note!=="string"||!body.note.trim()||body.note.length>1000)throw new PmhError("Xin nhập mã nhân viên hoặc siêu thị và lý do hợp lệ.");
      const db=pmhDatabase();const {pmhTransaction}=await import("@/lib/pmh-database");const {pmhEvent}=await import("@/lib/pmh-store");pmhTransaction(db,()=>{if(body.action==="block")db.prepare("INSERT INTO pmh_blocks(kind,identifier,note,by_actor,created_at) VALUES(?,?,?,?,?) ON CONFLICT(kind,identifier) DO UPDATE SET note=excluded.note,by_actor=excluded.by_actor,created_at=excluded.created_at").run(body.kind,body.identifier,body.note,actor.id,new Date().toISOString());else db.prepare("DELETE FROM pmh_blocks WHERE kind=? AND identifier=?").run(body.kind,body.identifier);pmhEvent(db,"BLOCKS",actor.id,body.action==="block"?"BLOCKED":"UNBLOCKED",{kind:body.kind,identifier:body.identifier,reason:body.note});});return json({success:true,message:body.action==="block"?"Đã ghi nhận chặn nhận hồ sơ.":"Đã mở lại nhận hồ sơ."});
    }
    if(body.action==="claim")return json({success:true,item:claimPmh(id,actor)});
    if(body.action==="preflight"){
      const imei=validatePmhImei(body.imei),master=await getPmhMaster();
      const identity=pmhIdentity(master,actor);
      if(master.cycle)assertPmhCycleOpen(pmhDatabase(),master.cycle,true);
      else assertPmhWindow(pmhConfiguration());
      assertPmhSubmitAllowed({...actor,store:identity.store},imei);
      return json({success:true,message:"Có thể tiếp tục gởi hồ sơ với IMEI này."});
    }
    if(body.action==="release"){
      if(!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền duyệt.",403);
      pmhDatabase().prepare("UPDATE pmh_requests SET claimed_by='',claim_until=0 WHERE id=? AND claimed_by=?").run(id,actor.id);return json({success:true});
    }
    if(body.action==="submit") {
      const input=body.form;if(!input||typeof input!=="object")throw new PmhError("Chưa có biểu mẫu.");
      const flow=pmhFlow(input.loaiYeuCau),imei=validatePmhImei(input.imei),newImei=validatePmhImei(input.imeiMoi);
      const master=await getPmhMaster(),identity=pmhIdentity(master,actor);
      if(!master.tables.model_moi.slice(1).some(row=>String(row[0]||"").trim()===input.modelMoi))throw new PmhError("Xin chọn máy mới trong danh sách hiện hành.");
      if(!Array.isArray(input.images)||(flow==="ChienGia"?input.images.length!==5:![2,6].includes(input.images.length)))throw new PmhError("Chưa đủ hồ sơ đính kèm.");
      const uploads:(ReturnType<typeof checkPmhUpload>|null)[]=input.images.map((value:unknown,index:number)=>value?checkPmhUpload(value,index<2):null),newPhoto=checkPmhUpload(input.imeiMoiImage,true);
      let modelCu = String(input.modelCu || "").slice(0, 250);
      if (flow === "NgoaiDS" && input.ramRomCu !== undefined) {
        modelCu = modelCu.trim();
        if (!modelCu) throw new PmhError("Xin nhập tên máy cũ.");
        const memory=normalizePmhRamRom(input.ramRomCu);
        if (!memory) throw new PmhError(PMH_RAM_ROM_MESSAGE);
        const capacity = ` (${memory})`;
        modelCu = modelCu.slice(0, 250 - capacity.length) + capacity;
      }
      const form:PmhForm={imei:input.imei,imeiMoi:input.imeiMoi,modelCu,modelMoi:input.modelMoi,loaiYeuCau:flow,doiThu:String(input.doiThu||""),loaiThuVao:String(input.loaiThuVao||""),soTienDoiThu:Number(input.soTienDoiThu)||0,images:uploads.map(file=>file?pmhFileFingerprint(file):{url:"",type:"",name:""}),imeiMoiImage:pmhFileFingerprint(newPhoto),ecoswapSampleViewed:input.ecoswapSampleViewed===true,mwgPosSampleViewed:input.mwgPosSampleViewed===true};
      const submitter={...actor,store:identity.store},recovered=recoverPmhSubmission(form,submitter,operationId);
      if(recovered)return json({success:true,item:recovered,message:"Lượt gởi này đã được nhận trước đó."});
      assertDistinctPmhImeis(imei,newImei);
      if(!uploads[0]||!uploads[1]||input.samplesViewed?.[1]!==true||input.samplesViewed?.[2]!==true)throw new PmhError("Xin coi mẫu Ảnh 1 và Ảnh 2 rồi đính kèm đủ hai ảnh.");
      if(input.samplesViewed?.[7]!==true)throw new PmhError("Xin coi hình mẫu IMEI máy mới trước khi gởi hồ sơ.");
      if(master.cycle)assertPmhCycleOpen(pmhDatabase(),master.cycle,true);
      else assertPmhWindow(pmhConfiguration());
      preflightPmhSubmission(submitter,form.imei);
      const images=[];for(const file of uploads)images.push(file?await uploadPmhFile(file):{url:"",type:"",name:""});
      form.images=images;form.imeiMoiImage=await uploadPmhFile(newPhoto);
      const item=createPmh(form,submitter,operationId,identity.isEvent,pmhDatabase(),master.cycle);
      after(async()=>{const {drainPmhJobs}=await import("@/lib/pmh-jobs");await drainPmhJobs();});
      return json({success:true,item,message:"Đã nhận và lưu hồ sơ."});
    }
    if(body.action==="approve"||body.action==="reject"||body.action==="soft") {
      if(!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền duyệt PMH.",403);
      if(body.action!=="approve"){
        const item=decidePmh(id,actor,operationId,{kind:body.action,reason:String(body.reason||""),slots:body.slots,denomination:""});
        await drainPmhReplication();return json({success:true,item});
      }
      const record=getPmh(id,actor),configuration=pmhConfiguration();
      const manualReview=!pmhAiEnabledFor(record,configuration);
      if(!manualReview&&record.flow==="NgoaiDS"){
        const master=await getPmhMaster();
        const eligible=verifyPmhEligibility(nativePmhEngine(master,configuration),record,master);
        if(eligible.inList){
          const item=decidePmh(id,actor,operationId,{kind:"reject",reason:eligible.reason});
          await drainPmhReplication();return json({success:true,item,message:eligible.reason});
        }
        if(!eligible.allowed)throw new PmhError(eligible.reason,409);
      }
      const item=decidePmh(id,actor,operationId,{kind:"approve",reason:String(body.reason||""),slots:body.slots,denomination:String(body.denomination||""),eligibilityVerified:true,manualReview});await drainPmhReplication();return json({success:true,item});
    }
    if(body.action==="resubmit") {
      const record=getPmh(id,actor);if(record.actor!==actor.id)throw new PmhError("Bạn chưa được phép gởi lại hồ sơ này.",403);
      if(!body.files||typeof body.files!=="object"||Array.isArray(body.files))throw new PmhError("Chưa có hồ sơ gởi lại.");
      const uploads=Object.fromEntries(Object.entries(body.files).map(([slot,value])=>[slot,checkPmhUpload(value,["1","2","7"].includes(slot))]));
      const recovered=recoverPmhResubmission(id,Object.fromEntries(Object.entries(uploads).map(([slot,file])=>[slot,pmhFileFingerprint(file)])),actor,operationId);if(recovered)return json({success:true,item:recovered,message:"Hồ sơ gởi lại đã được nhận trước đó."});
      assertPmhCycleOpen(pmhDatabase(),record.cycle);
      const keys=Object.keys(body.files);if(!keys.length||keys.some(k=>!record.reject_slots.includes(Number(k))))throw new PmhError("Xin chọn đúng mục được yêu cầu gởi lại.");
      if(keys.some(slot=>["1","2","7"].includes(slot)&&body.samplesViewed?.[slot]!==true))throw new PmhError("Xin coi hình mẫu trước khi gởi lại ảnh.");
      const files:Record<string,Awaited<ReturnType<typeof uploadPmhFile>>>={};
      for(const key of keys)files[key]=await uploadPmhFile(uploads[key]);
      const item=resubmitPmh(id,actor,operationId,files);
      after(async()=>{const {drainPmhJobs}=await import("@/lib/pmh-jobs");await drainPmhJobs();});
      return json({success:true,item,message:"Đã nhận hồ sơ gởi lại."});
    }
    if(body.action==="reveal-pin"){
      if(body.view!=="employee"&&body.view!=="audit")throw new PmhError("Lượt mở mã chưa hợp lệ.");
      return json({success:true,...revealPmhPin(id,actor,body.view)});
    }
    if(body.action==="complete"||body.action==="cancel"){const item=finishPmh(id,actor,operationId,body.action==="cancel",String(body.reason||""));await drainPmhReplication();return json({success:true,item});}
    if(body.action==="import"){
      if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền nhập kho PMH.",403);
      const rows=body.file?await readPmhAdminFile(body.file,["Pincode","Mệnh giá"],["Pincode","Mệnh giá"],10000,["Pincode"]):null;
      return json({success:true,...importPmhCodes(rows?rows.map(([pin,denomination])=>({pin,denomination})):body.codes,actor,operationId,pmhDatabase(),typeof body.month==="string"?body.month:"",body.moveFromLegacy===true)});
    }
    if(body.action==="rerun-ai"){
      if(!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền xét ảnh.",403);
      const record=getPmh(id,actor);if(record.status!=="Pending")throw new PmhError("Chỉ xét ảnh khi hồ sơ đang chờ duyệt.",409);
      if(!pmhAiEnabledFor(record,pmhConfiguration()))throw new PmhError("Luồng này đang tắt xét ảnh tự động. Xin duyệt tay.",409);
      assertPmhCycleOpen(pmhDatabase(),record.cycle);
      if(record.claimed_by&&record.claimed_by!==actor.id&&record.claim_until>Date.now())throw new PmhError("Hồ sơ đang được xét. Xin chờ kết quả.",409);
      pmhDatabase().prepare("UPDATE pmh_requests SET claimed_by='',claim_until=0 WHERE id=? AND claimed_by=?").run(id,actor.id);
      pmhDatabase().prepare("INSERT INTO pmh_jobs(request_id,next_at) VALUES(?,?) ON CONFLICT(request_id) DO UPDATE SET attempt=0,next_at=excluded.next_at,lease_until=0 WHERE pmh_jobs.lease_until<=?").run(id,Date.now(),Date.now());
      after(async()=>{const {drainPmhJobs}=await import("@/lib/pmh-jobs");await drainPmhJobs();});return json({success:true,item:getPmh(id,actor),message:"Đã ghi nhận lượt xét ảnh."});
    }
    throw new PmhError("Thao tác chưa được hỗ trợ.");
  }catch(error){return failure(error);}finally{if(lockedActor)busy.delete(lockedActor);}
}
