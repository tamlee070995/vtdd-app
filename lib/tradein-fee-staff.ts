import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanFeeText, requireFee } from "./tradein-fee-system";
import type { FeeActor } from "./tradein-fee-workflow";

type StaffRow=[string,string,string];
let cache:{path:string;stamp:number;rows:StaffRow[];index:Map<string,StaffRow>}|undefined;
function directory(){
  const source=process.env.VTDD_TRADEIN_FEE_SNAPSHOT;
  if(!source)return;
  const path=join(dirname(source),"fee-gas-staff.json");
  let stamp:number;
  try{stamp=statSync(path).mtimeMs;}catch(error){
    if((error as NodeJS.ErrnoException).code==="ENOENT")return;
    throw error;
  }
  if(cache?.path===path&&cache.stamp===stamp)return cache;
  const rows=JSON.parse(readFileSync(path,"utf8")) as StaffRow[];
  cache={path,stamp,rows,index:new Map(rows.map(row=>[row[0],row]))};
  return cache;
}
const normalized=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").replace(/đ/gi,"d").toLowerCase();
export function feeStaffPerson(code:string){
  const row=directory()?.index.get(code);
  return row?{code:row[0],name:row[1],department:row[2]}:null;
}
export function findFeeStaff(actor:FeeActor,input:unknown) {
  requireFee(actor,"CASE.RECOVERY_STAFF");
  const query=normalized(cleanFeeText(input,80));
  if(query.length<3)return [];
  const list=directory();
  const exact=list?.index.get(query);
  const tokens=query.split(/\s+/);
  const result=exact?[exact]:[];
  for(const row of list?.rows??[]){
    if(result.length>=20)break;
    if(row!==exact&&tokens.every(token=>row[0].includes(token)||normalized(row[1]).includes(token)))result.push(row);
  }
  return result.map(([code,name,department])=>({code,name,department}));
}
