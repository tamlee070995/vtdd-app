import type { DatabaseSync } from "node:sqlite";
import { TRADEIN_GRADES } from "./tradein-fee-calculator";
import { tradeinFeeDatabase } from "./tradein-fee-db";
import { feeActiveTransactions, feeTransactionImeis, type PreviewTransaction } from "./tradein-fee-preview";
import { feeStaffPerson } from "./tradein-fee-staff";
import { feePeriodPattern, records, requireFee } from "./tradein-fee-system";
import { FeeWorkflowError, type FeeActor, type FeeCase } from "./tradein-fee-workflow";

type CaseRow={id:string;imei:string;partner:string;status:string;payload:string};
type CaseData=Pick<FeeCase,"date"|"oldGrade"|"grade"|"settlement"> & {
  sourceCreator?:string; sourceWarehouse?:string; gas?:{warehouse?:string}; devices?:{oldImei?:string};
};
type Identity={key:string;name:string};
export type FeeQualityRank={key:string;name:string;total:number;matched:number;recorded:number;supported:number};
const keyOf=(name:string)=>name.normalize("NFC").trim().replace(/\s*[-–—]\s*/g," - ").replace(/\s+/g," ").toLocaleUpperCase("vi");
const grade=(value:string)=>TRADEIN_GRADES.findIndex(item=>item===String(value??"").trim().replace(/^loại\s*/i,""));
const transactionKey=(partner:string,date:string,oldImei:string)=>JSON.stringify([partner,date,oldImei.trim().toUpperCase()]);

function warehouse(value:string|undefined){
  const name=value?.trim();
  return name?{key:keyOf(name),name}:undefined;
}

function employee(value:string|undefined,id=""){
  const creator=value?.trim()??"";
  const code=creator.match(/^\d{3,12}\b/)?.[0]??creator.match(/\b\d{4,12}\b/)?.[0]??id.match(/^TCDM-[A-Z0-9]+-(\d{3,12})$/i)?.[1];
  if(!code)return;
  const name=creator.replace(new RegExp(`\\b${code}\\b`),"").replace(/^[\s:–—-]+|[\s:–—-]+$/g,"");
  return {key:code,name};
}

function qualityTransactions(db:DatabaseSync) {
  const active=new Map<string,PreviewTransaction>();
  for(const tx of feeActiveTransactions()){
    const {oldImei}=feeTransactionImeis(tx);
    if(!oldImei||!feePeriodPattern.test(tx.date.slice(0,7)))continue;
    const key=transactionKey(tx.partner,tx.date,oldImei);
    if(!active.has(key))active.set(key,tx);
  }
  const retained=new Map<string,PreviewTransaction>();
  for(const {value:tx} of records<PreviewTransaction>("tx-case",db)){
    const {oldImei}=feeTransactionImeis(tx);
    if(oldImei)retained.set(transactionKey(tx.partner,tx.date,oldImei),tx);
  }
  return {active,retained};
}

function qualityCase(row:CaseRow, sources:ReturnType<typeof qualityTransactions>){
  const body=JSON.parse(row.payload) as CaseData;
  const key=transactionKey(row.partner,body.date??"",body.devices?.oldImei||row.imei);
  const active=sources.active.get(key);
  const reference=sources.retained.get(key)??active;
  return {key,body,active,store:warehouse(body.sourceWarehouse||body.gas?.warehouse||reference?.warehouse),
    staff:employee(body.sourceCreator||reference?.creator,row.id),
    supported:row.status==="done"&&Number(body.settlement?.supported??0)>0};
}

const readableEmployee=(identity:Identity)=>identity.name||feeStaffPerson(identity.key)?.name||identity.key;

export function feeSupportHistory(id:string,db:DatabaseSync,visibleCases?:ReadonlySet<string>) {
  const current=db.prepare("SELECT id,imei,partner,status,payload FROM fee_cases WHERE id=?").get(id) as CaseRow|undefined;
  if(!current)return;
  const sources=qualityTransactions(db);
  const {store,staff}=qualityCase(current,sources);
  if(!store&&!staff)return;
  let storeCount=0,staffCount=0;
  const rows=db.prepare(`SELECT id,imei,partner,status,payload FROM fee_cases
    WHERE status='done' AND id<>? AND json_extract(payload,'$.settlement.supported')>0`).all(id) as unknown as CaseRow[];
  for(const row of rows){
    if(visibleCases&&!visibleCases.has(row.id))continue;
    const prior=qualityCase(row,sources);
    if(!prior.supported)continue;
    if(store&&prior.store?.key===store.key)storeCount++;
    if(staff&&prior.staff?.key===staff.key)staffCount++;
  }
  if(!storeCount&&!staffCount)return;
  return {
    store:store&&storeCount?{name:store.name,count:storeCount}:undefined,
    staff:staff&&staffCount?{name:readableEmployee(staff),code:staff.key,count:staffCount}:undefined,
  };
}

export function feeQualityReport(actor:FeeActor,month:string,partner:string,db=tradeinFeeDatabase()){
  requireFee(actor,"QUALITY.VIEW");
  if(month&&!feePeriodPattern.test(month))throw new FeeWorkflowError("Xin chọn tháng xuất giao dịch hợp lệ.");
  const sources=qualityTransactions(db);
  const rows=db.prepare("SELECT id,imei,partner,status,payload FROM fee_cases WHERE status NOT IN ('draft','deleted')").all() as unknown as CaseRow[];
  const items=rows.map(row=>({row,...qualityCase(row,sources)}));
  const txs=[...sources.active.values()];
  const months=[...new Set([...txs.map(tx=>tx.date.slice(0,7)),...items.map(item=>item.body.date?.slice(0,7)??"")])]
    .filter(value=>feePeriodPattern.test(value)).sort().reverse();
  const current=month||txs.reduce((last,tx)=>tx.date.slice(0,7)>last?tx.date.slice(0,7):last,"")||months[0]||"";
  const partners=new Map<string,string>();
  for(const tx of txs)if(tx.partner)partners.set(tx.partner,tx.partnerName||partners.get(tx.partner)||tx.partner);
  for(const {row} of items)if(row.partner&&!partners.has(row.partner))partners.set(row.partner,row.partner);
  const shops=new Map<string,FeeQualityRank>(),staff=new Map<string,FeeQualityRank>();
  const tally=(table:Map<string,FeeQualityRank>,identity:Identity|undefined,field:"total"|"matched"|"recorded"|"supported",person=false)=>{
    if(!identity)return;
    let entry=table.get(identity.key);
    if(!entry){entry={key:identity.key,name:person?readableEmployee(identity):identity.name,total:0,matched:0,recorded:0,supported:0};table.set(identity.key,entry);}
    entry[field]++;
  };
  let total=0,coveredShops=0,coveredStaff=0,recorded=0,matched=0,down=0;
  for(const tx of txs){
    if(!tx.date.startsWith(current)||partner&&tx.partner!==partner)continue;
    const shop=warehouse(tx.warehouse), person=employee(tx.creator);
    total++; if(shop)coveredShops++; if(person)coveredStaff++;
    tally(shops,shop,"total");tally(staff,person,"total",true);
  }
  const seen=new Set<string>();
  for(const item of items){
    const {row,body,store,staff:person,supported,active,key}=item;
    if(!body.date?.startsWith(current)||partner&&row.partner!==partner)continue;
    if(supported){tally(shops,store,"supported");tally(staff,person,"supported",true);}
    const before=grade(body.oldGrade),after=grade(body.grade);
    if(before<0||after<0||before===after||seen.has(key))continue;
    seen.add(key);recorded++;
    tally(shops,store,"recorded");tally(staff,person,"recorded",true);
    if(!active)continue;
    matched++;if(after>before)down++;
    tally(shops,warehouse(active.warehouse),"matched");
    tally(staff,employee(active.creator),"matched",true);
  }
  return {current,months,partners:[...partners],shops:[...shops.values()],staff:[...staff.values()],
    total,coveredShops,coveredStaff,recorded,matched,down};
}
