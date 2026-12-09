import { tradeinFeeDatabase } from "./tradein-fee-db";
import { feeAllows, type FeePermission } from "./tradein-fee-permissions";
import { feeCasePeriod, FeeWorkflowError, type FeeActor, type FeeCase } from "./tradein-fee-workflow";

export const feeSettingsFields = {
  partnerSlaHours:["Thời hạn phản hồi (giờ)",24,1,720], warningHours:["Báo trước hạn (giờ)",4,.25,168],
  anomalyHighFee:["Ngưỡng phí bất thường (đ)",5000000,0,999999999], partialSupportMaxPercent:["Tối đa hỗ trợ (%)",80,10,99],
  loginFailLimit:["Số lần thử mật khẩu",8,3,20], loginLockMinutes:["Thời gian khóa (phút)",5,1,1440],
  idleTimeoutMinutes:["Thời gian ngưng thao tác (phút)",20,5,240], sourceExpiryWarningDays:["Báo trước khi hết bảng giá (ngày)",7,1,60],
} as const;
export type FeeSetting = keyof typeof feeSettingsFields;
export const feePeriodPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
export function requireFee(actor: FeeActor, key: FeePermission) {
  if (!feeAllows(actor,key)) throw new FeeWorkflowError("Tài khoản chưa được cấp quyền cho mục này.",403);
}
export type FeePeriod = { month:string; open:boolean; default?:boolean; from?:string; to?:string };
type System = { maintenance:boolean; message:string; notifications:boolean };
export const cleanFeeText = (value:unknown, max=180) => typeof value==="string"?value.trim().slice(0,max):"";
export function records<T>(kind:string,db=tradeinFeeDatabase()) {
  return db.prepare("SELECT id,payload,updated FROM fee_records WHERE kind=? ORDER BY updated DESC,id").all(kind)
    .map(row=>({id:String(row.id),value:JSON.parse(String(row.payload)) as T,at:String(row.updated)}));
}
export function record<T>(kind:string,id:string,db=tradeinFeeDatabase()) {
  const item=db.prepare("SELECT payload FROM fee_records WHERE kind=? AND id=?").get(kind,id);
  return item ? JSON.parse(String(item.payload)) as T : undefined;
}
export function putRecord(kind:string,id:string,value:unknown,db=tradeinFeeDatabase()) {
  db.prepare("INSERT INTO fee_records VALUES(?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET payload=excluded.payload,updated=excluded.updated")
    .run(kind,id,JSON.stringify(value),new Date().toISOString());
}
export function dropRecord(kind:string,id:string,db=tradeinFeeDatabase()) {
  db.prepare("DELETE FROM fee_records WHERE kind=? AND id=?").run(kind,id);
}
export function feeAudit(actor:string,action:string,target:string,detail="",db=tradeinFeeDatabase()) {
  db.prepare("INSERT INTO fee_audit(actor,action,target,detail,at) VALUES(?,?,?,?,?)").run(actor,action,target,detail,new Date().toISOString());
}
export function feeSettings(db=tradeinFeeDatabase()) {
  const fallback = Object.fromEntries(Object.entries(feeSettingsFields).map(([key,[,base]])=>[key,base])) as Record<FeeSetting,number>;
  return {...fallback,...record<Partial<Record<FeeSetting,number>>>("system","settings",db)};
}
export function feeSystem(db=tradeinFeeDatabase()) {
  return {maintenance:false,message:"",notifications:true,...record<Partial<System>>("system","status",db)};
}
export function feeWriteAllowed(actor:FeeActor,db=tradeinFeeDatabase()) {
  const status=feeSystem(db);
  if(status.maintenance&&actor.role!=="admin") throw new FeeWorkflowError(status.message||"Công cụ đang bảo trì. Xin trở lại sau.",503);
}
export function feePeriodOpen(item: Pick<FeeCase,"period"|"periodOverride"|"gas"|"date">,db=tradeinFeeDatabase()) {
  const periods=feePeriods(db);
  const period=feeCasePeriod(item,periods);
  return !period || (periods.find(row=>row.month===period)?.open
    ?? (item.gas?.period===period ? item.gas.periodOpen : true));
}

export function feePeriodRangesOverlap(a: Pick<FeePeriod,"from"|"to">, b: Pick<FeePeriod,"from"|"to">) {
  return Boolean(a.from&&a.to&&b.from&&b.to&&a.from<=b.to&&b.from<=a.to);
}
export function feePeriods(db=tradeinFeeDatabase()) {
  const configured=records<FeePeriod>("period",db).map(row=>row.value);
  const captured=db.prepare("SELECT value FROM fee_gas_snapshot WHERE key='summary'").get();
  const months=captured ? (JSON.parse(String(captured.value)).periods as string[]) : [];
  return [...new Set([...months,...configured.map(row=>row.month)])].sort().reverse().map(month=>
    configured.find(row=>row.month===month)??{month,open:month>="2026-09",default:month==="2026-10"});
}
