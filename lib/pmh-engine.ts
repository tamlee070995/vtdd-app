import "server-only";
import { setTimeout as sleep } from "node:timers/promises";
import createRuleEngine from "@/lib/pmh-engine/rules.cjs";
import type { PmhMaster } from "@/lib/pmh-master";
import type { PmhRecord } from "@/lib/pmh-store";

export function nativePmhEngine(master:PmhMaster,configuration:Record<string,string>,pins:unknown[][]=[]) {
  const properties={...configuration},cache=new Map<string,string>();
  const tables={...master.tables,PMH:[["Pincode","Status","Mệnh giá"],...pins]};
  function sheet(name:string) {
    const rows=tables[name as keyof typeof tables];if(!rows)return null;
    const range=(r:number,c:number,h=1,w=1)=>({getValues:()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>rows[r+i-1]?.[c+j-1]??""))});
    return {getName:()=>name,getLastRow:()=>rows.length,getLastColumn:()=>rows.reduce((max,row)=>Math.max(max,row.length),0),getDataRange:()=>({getValues:()=>rows}),getRange:range};
  }
  const propertyStore={getProperty:(key:string)=>properties[key]??null,getProperties:()=>({...properties}),setProperty:(key:string,value:string)=>{properties[key]=String(value);},setProperties:(patch:Record<string,string>)=>{Object.assign(properties,patch);},deleteProperty:(key:string)=>{delete properties[key];}};
  const engine=createRuleEngine({
    PropertiesService:{getScriptProperties:()=>propertyStore},SpreadsheetApp:{getActiveSpreadsheet:()=>({getSheetByName:sheet})},Session:{getScriptTimeZone:()=>"Asia/Ho_Chi_Minh"},
    Utilities:{sleep,formatDate:(date:Date,_tz:string,pattern:string)=>{const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(date).map(x=>[x.type,x.value]));return pattern.replace(/yyyy|MM|dd|HH|mm|ss/g,k=>parts[({yyyy:"year",MM:"month",dd:"day",HH:"hour",mm:"minute",ss:"second"} as Record<string,string>)[k]]);}},
    CacheService:{getScriptCache:()=>({get:(key:string)=>cache.get(key)||null,put:(key:string,value:string)=>cache.set(key,value),remove:(key:string)=>cache.delete(key)})},
    // These locks only protect the engine's in-memory read-only snapshot. Actual
    // issuance uses the native database transaction, never this compatibility lock.
    LockService:{getScriptLock:()=>({waitLock:()=>{},releaseLock:()=>{}})},
    UrlFetchApp:{fetch:async(url:string,options:{payload?:string;headers?:Record<string,string>})=>{
      const target=new URL(url);
      if(target.protocol!=="https:"||target.hostname!=="generativelanguage.googleapis.com"||!/^\/v1beta\/models\/[A-Za-z0-9_.-]+:generateContent$/.test(target.pathname))throw new Error("PMH_AI_DESTINATION_REJECTED");
      const response=await fetch(target,{method:"POST",headers:{"Content-Type":"application/json",...options.headers},body:options.payload,signal:AbortSignal.timeout(75000),redirect:"error"});
      const body=await response.text();return{getResponseCode:()=>response.status,getContentText:()=>body};
    }},console:{log:()=>{},warn:()=>{},error:()=>{}},
  });
  return {...engine,configurationSnapshot:()=>({...properties})};
}
export function pmhSourceRow(record:PmhRecord) {
  const body=record.body;
  return [record.created_at,record.store,record.actor,record.imei,...Array.from({length:6},(_,i)=>body.images[i]?.url||""),record.status,record.pin,record.reason,record.claimed_by,record.completed?"Done":"",record.denomination,body.modelCu,body.modelMoi,record.flow,record.reject_slots.join(","),record.deadline,body.doiThu,body.loaiThuVao,body.soTienDoiThu,record.new_imei,body.imeiMoiImage?.url||""];
}
export function pmhAiEnabledFor(record:PmhRecord,configuration:Record<string,string>) {
  const engine=nativePmhEngine({tables:{},fetchedAt:0},configuration);
  return engine.isAiEnabledForRequest_(engine.getAiConfig(),record.flow,record.body.doiThu);
}
export function verifyPmhEligibility(engine:ReturnType<typeof nativePmhEngine>,record:PmhRecord,master:PmhMaster) {
  if(record.flow!=="NgoaiDS")return {allowed:true,inList:false,reason:""};
  const entries=master.tables.model_cu.slice(1).map((row,index)=>engine.buildTradeInModelEntry_(String(row[0]||""),row[1],index+2,"model_cu",""));
  const result=engine.verifyModelInCurrentTradeInList_(record.body.modelCu,entries);
  return {allowed:result.verifiable===true && result.inList===false,inList:result.inList===true,reason:result.inList?"Máy cũ đã có trong danh sách thu hiện hành, nên hồ sơ không đủ điều kiện cấp PMH ngoài danh sách.":"Chưa xác minh được danh sách thu cũ hiện hành."};
}
