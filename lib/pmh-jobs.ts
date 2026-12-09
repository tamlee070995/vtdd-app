import "server-only";
import { randomUUID } from "node:crypto";
import { pmhDatabase,pmhTransaction } from "@/lib/pmh-database";
import { getPmhMaster,pmhConfiguration } from "@/lib/pmh-master";
import { nativePmhEngine,pmhAiEnabledFor,pmhSourceRow,verifyPmhEligibility } from "@/lib/pmh-engine";
import { readPmhFile } from "@/lib/pmh-files";
import { readPmhRecord,claimPmh,decidePmh,inventoryPmh,pmhEvent,expirePmhRequests } from "@/lib/pmh-store";
import { drainPmhReplication } from "@/lib/pmh-replication";
import type { PmhActor } from "@/lib/pmh-contract";
import { assertPmhCycleOpen } from "@/lib/pmh-cycle";
import { pmhLineCredentials } from "@/lib/pmh-line";
const ai:PmhActor={id:"SYSTEM_AI",name:"Bộ xét ảnh",store:"",review:true,manage:false};
const pmhReviewUrl="https://vienthongdidong.com/admin";
const waitingForReview="Hồ sơ chờ ngành hàng duyệt.";
let working=false;
export async function drainPmhJobs(){
  if(working||!process.env.PMH_DATABASE_PATH)return;const db=pmhDatabase();
  if(db.prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value!=="true")return;
  expirePmhRequests(db);
  working=true;
  try{
    const job=pmhTransaction(db,()=>{const row=db.prepare("SELECT * FROM pmh_jobs WHERE next_at<=? AND lease_until<=? ORDER BY next_at LIMIT 1").get(Date.now(),Date.now());if(row)db.prepare("UPDATE pmh_jobs SET lease_until=? WHERE request_id=?").run(Date.now()+420000,String(row.request_id));return row;});
    if(job){
      const id=String(job.request_id),attempt=Number(job.attempt);let pendingReason="",defer=false,retry503=false;
      try{
        let record=readPmhRecord(db,id);
        if(record.status!=="Pending"){db.prepare("DELETE FROM pmh_jobs WHERE request_id=?").run(id);return;}
        try { assertPmhCycleOpen(db, record.cycle); } catch { return; }
        if(record.claimed_by&&record.claimed_by!==ai.id&&record.claim_until>Date.now()){defer=true;return;}
        const master=await getPmhMaster(),configuration=pmhConfiguration();
        const pins=db.prepare("SELECT pin,denomination,state FROM pmh_codes WHERE cycle=?").all(record.cycle).map(r=>[r.pin,r.state==="available"?"":"Used",r.denomination]);
        const engine=nativePmhEngine(master,configuration,pins),config=engine.getAiConfig();
        if(!engine.isAiEnabledForRequest_(config,record.flow,record.body.doiThu))pendingReason=waitingForReview;
        else{
          claimPmh(id,ai,db);
          const images=[];
          for(const file of [...record.body.images,record.body.imeiMoiImage]){if(!file?.type.startsWith("image/"))continue;const f=await readPmhFile(file);images.push({type:f.type,data:f.bytes.toString("base64")});}
          const result=await engine.evaluateWithGemini(record.imei,record.body.modelCu,images,record.flow,{promptContext:{...record.body,maST:record.store,maNV:record.actor},forceFallback:attempt>0});
          try { assertPmhCycleOpen(db, record.cycle); } catch { return; }
          if(!pmhAiEnabledFor(record,pmhConfiguration())){pendingReason=waitingForReview;return;}
          pmhEvent(db,id,ai.id,"AI_REVIEWED",result);
          record=readPmhRecord(db,id);
          if(record.status!=="Pending")return;
          if(result._retryable503&&attempt<1){defer=true;retry503=true;pendingReason="Bộ xét ảnh đang bận; hồ sơ đã được hẹn thử lại.";}
          else if(result.status==="Approved"){
            const oldImei=engine.validateAiApprovalBeforePin_(result,record.imei);
            const newImei=oldImei.ok?engine.validateNewImeiApprovalBeforePin_(result,record.new_imei,record.body.modelMoi):null;
            const failed=!oldImei.ok?oldImei:newImei&&!newImei.ok?newImei:null;
            const eligibility=verifyPmhEligibility(engine,record,master);
            const pricing=failed?null:engine.validateChienGiaAiPricingBeforePin_(result,pmhSourceRow(record),record.flow);
            const refusal=failed?{status:failed.status,reason:failed.reason}:
              !eligibility.allowed?{status:eligibility.inList?"Rejected_Hard":"Pending",reason:eligibility.reason}:
              pricing&&!pricing.ok?{status:pricing.decisionStatus,reason:pricing.reason}:null;
            if(refusal){
              const reason=String(refusal.reason||"Hồ sơ chưa đủ điều kiện cấp mã. Xin ngành hàng kiểm tra.");
              if(refusal.status==="Rejected_Hard"||refusal.status==="Rejected_Soft"){
                claimPmh(id,ai,db);
                const slots=refusal.status==="Rejected_Soft"?(failed===newImei&&newImei?[7]:[...record.body.images.flatMap((file,index)=>file?.url?[index+1]:[]),7]):undefined;
                decidePmh(id,ai,randomUUID(),{kind:refusal.status==="Rejected_Hard"?"reject":"soft",reason,slots},db);
              }else pendingReason=reason;
            }else{
              claimPmh(id,ai,db);
              const stock=inventoryPmh(id,ai,db).sort((a,b)=>engine.parsePmhAmountFromMenhGia_(a.denomination)-engine.parsePmhAmountFromMenhGia_(b.denomination));
              const denomination=String(pricing?.selectedMenhGia||stock[0]?.denomination||"");
              decidePmh(id,ai,randomUUID(),{kind:"approve",denomination,eligibilityVerified:true},db);
            }
          }else if(result.status==="Rejected_Hard"||result.status==="Rejected_Soft"){
            claimPmh(id,ai,db);const allSlots=[...record.body.images.flatMap((file,index)=>file?.url?[index+1]:[]),7];const normalized=String(engine.normalizeRejectSlots_(result.rejectSlots||"All",record.flow));const slots=/all/i.test(String(result.rejectSlots||"All"))?allSlots:normalized.split(",").map(Number).filter(n=>n>0&&Boolean(record.body.images[n-1]?.url));
            decidePmh(id,ai,randomUUID(),{kind:result.status==="Rejected_Hard"?"reject":"soft",reason:String(result.reason||"Hồ sơ cần được bổ túc."),slots:slots.length?slots:allSlots},db);
          }else pendingReason=String(result.reason||"Bộ xét ảnh chưa kết luận được. Xin chờ ngành hàng duyệt.");
        }
      }catch{pendingReason="Chưa xét ảnh xong. Hồ sơ đang chờ ngành hàng kiểm tra.";}
      finally{
        db.prepare("UPDATE pmh_requests SET claimed_by='',claim_until=0 WHERE id=? AND claimed_by=?").run(id,ai.id);
        if(defer)db.prepare("UPDATE pmh_jobs SET attempt=attempt+?,next_at=?,lease_until=0 WHERE request_id=?").run(Number(retry503),Date.now()+35000,id);
        else db.prepare("DELETE FROM pmh_jobs WHERE request_id=?").run(id);
        const latest=readPmhRecord(db,id);
        if(pendingReason&&latest.status==="Pending"){
          db.prepare("UPDATE pmh_requests SET reason=? WHERE id=? AND status='Pending'").run(pendingReason,id);
          if(!defer){pmhEvent(db,id,ai.id,"MANUAL_REVIEW_REQUIRED",{reason:pendingReason});db.prepare("INSERT INTO pmh_outbox(id,request_id,content,next_at) VALUES(?,?,?,?)").run(randomUUID(),id,`PMH · ${latest.flow==="ChienGia"?"Chiến giá":"Máy ngoài danh sách"}\nST ${latest.store} · NV ${latest.actor}\nIMEI ${latest.imei}\n${pendingReason}\n${pmhReviewUrl}`,Date.now());}
        }
      }
    }
    const message=db.prepare("SELECT * FROM pmh_outbox WHERE sent=0 AND attempt<5 AND next_at<=? ORDER BY next_at LIMIT 1").get(Date.now());
    if(message){if(!String(message.request_id).startsWith("STORE:")&&readPmhRecord(db,String(message.request_id)).status!=="Pending"){db.prepare("UPDATE pmh_outbox SET sent=1 WHERE id=?").run(String(message.id));return;}const line=pmhLineCredentials(pmhConfiguration(),db);if(line.token&&line.recipient){try{
      const content=String(message.content).replace(/\nhttps?:\/\/[^\s]+\/cong-cu-ho-tro\/pmh\?review=1\s*$/,`\n${pmhReviewUrl}`);
      const response=await fetch("https://api.line.me/v2/bot/message/push",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${line.token}`,"X-Line-Retry-Key":String(message.id)},body:JSON.stringify({to:line.recipient,messages:[{type:"text",text:content.slice(0,4500)}]}),signal:AbortSignal.timeout(15000)});if(response.ok||response.status===409)db.prepare("UPDATE pmh_outbox SET sent=1 WHERE id=?").run(String(message.id));else throw Error();}catch{db.prepare("UPDATE pmh_outbox SET attempt=attempt+1,next_at=? WHERE id=?").run(Date.now()+60000,String(message.id));}}}
  }finally{working=false;}
}
declare global{var __vtddPmhWorkerTimer:ReturnType<typeof setInterval>|undefined;}
export function startPmhJobs(){if(!process.env.PMH_DATABASE_PATH||globalThis.__vtddPmhWorkerTimer)return;const timer=setInterval(()=>{try{if(pmhDatabase().prepare("SELECT value FROM pmh_settings WHERE key='active'").get()?.value==="true")expirePmhRequests();}catch{}void drainPmhReplication().catch(()=>{});void drainPmhJobs().catch(()=>{});},5000);timer.unref();globalThis.__vtddPmhWorkerTimer=timer;}
