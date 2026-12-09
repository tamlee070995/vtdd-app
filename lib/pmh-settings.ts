import "server-only";
import { createHash } from "node:crypto";
import { pmhConfiguration } from "@/lib/pmh-master";
import { nativePmhEngine } from "@/lib/pmh-engine";
import { pmhDatabase,pmhTransaction } from "@/lib/pmh-database";
import { pmhEvent } from "@/lib/pmh-store";
import { PmhError,type PmhActor } from "@/lib/pmh-contract";
import { pmhLineCredentials } from "@/lib/pmh-line";
export type PmhSettings={start:string;end:string;dailyStart:string;dailyEnd:string;ngoaiDsEnabled:boolean;chienGiaOtherEnabled:boolean;chienGiaEcoswapEnabled:boolean;promptNgoaiDS:string;promptChienGia:string;promptChienGiaEcoswap:string;geminiConnected:boolean;lineConnected:boolean};
export function publicPmhSettings(actor:PmhActor):PmhSettings {
  if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền quản lý cấu hình PMH.",403);
  const props=pmhConfiguration(),engine=nativePmhEngine({tables:{},fetchedAt:Date.now()},props),ai=engine.getAiConfig(),line=pmhLineCredentials(props);
  return{start:props.EVENT_START||"",end:props.EVENT_END||"",dailyStart:props.PMH_DAILY_START||"",dailyEnd:props.PMH_DAILY_END||"",ngoaiDsEnabled:ai.ngoaiDsEnabled,chienGiaOtherEnabled:ai.chienGiaOtherEnabled,chienGiaEcoswapEnabled:ai.chienGiaEcoswapEnabled,promptNgoaiDS:ai.promptNgoaiDS,promptChienGia:ai.promptChienGia,promptChienGiaEcoswap:ai.promptChienGiaEcoswap,geminiConnected:Boolean(props.GEMINI_API_KEY),lineConnected:Boolean(line.token&&line.recipient)};
}
function dateMs(value:string){if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))return NaN;return Date.parse(value+"+07:00");}
export function assertPmhWindow(props:Record<string,string>,nowMs=Date.now()) {
  for(const [key,lower] of [["EVENT_START",true],["EVENT_END",false]] as const){const value=props[key];if(!value)continue;const parsed=dateMs(value);if(!Number.isFinite(parsed))throw new PmhError("Giờ hoạt động PMH cần được quản lý kiểm tra lại.",503);if(lower?nowMs<parsed:nowMs>parsed)throw new PmhError("Chưa đến hoặc đã hết thời gian nhận hồ sơ của đợt này.",403,"PMH_WINDOW_CLOSED");}
  const start=props.PMH_DAILY_START,end=props.PMH_DAILY_END;
  if(start&&end){if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(end))throw new PmhError("Giờ nhận hồ sơ trong ngày chưa đúng.",503);const d=new Date(nowMs+7*3600000),minute=d.getUTCHours()*60+d.getUTCMinutes(),parse=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3));const from=parse(start),to=parse(end);if(!(from<=to?minute>=from&&minute<=to:minute>=from||minute<=to))throw new PmhError(`Giờ nhận hồ sơ: ${start}–${end}, giờ Việt Nam.`,403,"PMH_WINDOW_CLOSED");}
}
export function savePmhSettings(input:PmhSettings,actor:PmhActor) {
  if(!actor.manage)throw new PmhError("Bạn chưa được cấp quyền quản lý cấu hình PMH.",403);
  if(!input||typeof input!=="object")throw new PmhError("Cấu hình chưa đúng.");
  for(const name of ["start","end","dailyStart","dailyEnd","promptNgoaiDS","promptChienGia","promptChienGiaEcoswap"] as const)if(typeof input[name]!=="string"||input[name].length>120000)throw new PmhError("Nội dung cấu hình chưa đúng hoặc quá dài.");
  if((input.start&&!Number.isFinite(dateMs(input.start)))||(input.end&&!Number.isFinite(dateMs(input.end)))||(input.start&&input.end&&dateMs(input.start)>dateMs(input.end)))throw new PmhError("Ngày bắt đầu hoặc kết thúc chưa đúng.");
  for(const value of [input.dailyStart,input.dailyEnd])if(value&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))throw new PmhError("Giờ trong ngày chưa đúng.");
  if(Boolean(input.dailyStart)!==Boolean(input.dailyEnd))throw new PmhError("Xin nhập đủ giờ bắt đầu và kết thúc trong ngày.");
  for(const value of [input.ngoaiDsEnabled,input.chienGiaOtherEnabled,input.chienGiaEcoswapEnabled])if(typeof value!=="boolean")throw new PmhError("Tình trạng xét ảnh chưa đúng.");
  const engine=nativePmhEngine({tables:{},fetchedAt:Date.now()},pmhConfiguration());engine.getAiConfig();const current=engine.configurationSnapshot();
  const values={EVENT_START:input.start,EVENT_END:input.end,PMH_DAILY_START:input.dailyStart,PMH_DAILY_END:input.dailyEnd,AI_NGOAIDS_ENABLED:String(input.ngoaiDsEnabled),AI_CHIENGIA_OTHER_ENABLED:String(input.chienGiaOtherEnabled),AI_CHIENGIA_ECOSWAP_ENABLED:String(input.chienGiaEcoswapEnabled),AI_PROMPT_NGOAIDS:input.promptNgoaiDS,AI_PROMPT_CHIENGIA:input.promptChienGia,AI_PROMPT_CHIENGIA_ECOSWAP:input.promptChienGiaEcoswap,AI_PROMPT_NGOAIDS_BUNDLED_VERSION:current.AI_PROMPT_NGOAIDS_BUNDLED_VERSION,AI_PROMPT_CHIENGIA_ECOSWAP_BUNDLED_VERSION:current.AI_PROMPT_CHIENGIA_ECOSWAP_BUNDLED_VERSION};
  const db=pmhDatabase();pmhTransaction(db,()=>{db.prepare("INSERT INTO pmh_settings(key,value) VALUES('configuration',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(values));pmhEvent(db,"SETTINGS",actor.id,"SETTINGS_UPDATED",{keys:Object.keys(values),digest:createHash("sha256").update(JSON.stringify(values)).digest("hex")});});
  return publicPmhSettings(actor);
}
