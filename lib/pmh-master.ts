import "server-only";
import { google } from "googleapis";
import { readFileSync } from "node:fs";
import { PmhError, type PmhActor } from "@/lib/pmh-contract";
import { pmhDatabase } from "@/lib/pmh-database";
import { readPmhCycle, type PmhCycle } from "@/lib/pmh-cycle";
import { readPmhModelLists } from "@/lib/pmh-model-lists";

export const PMH_SOURCE_ID = "1AzRRPdXR6RMk5Ej9T0GRdozn4jaC13XORBM0eHIkrK8";
export type PmhMaster = { tables: Record<string, unknown[][]>; fetchedAt: number; cycle?: string };
const modelNames = ["model_cu", "model_moi"] as const;
const directoryNames = ["Data_RSM", "Data_NV"] as const;
type TableName = typeof modelNames[number] | typeof directoryNames[number];
const cached = new Map<string,PmhMaster>();
const loading = new Map<string,Promise<PmhMaster>>();
export function pmhGoogleAuth(scopes = ["https://www.googleapis.com/auth/spreadsheets.readonly"]) {
  const client_email = process.env.GOOGLE_CLIENT_EMAIL, private_key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g,"\n");
  if (!client_email || !private_key) throw new PmhError("Chưa nối được danh sách PMH.",503);
  return new google.auth.GoogleAuth({ credentials:{client_email,private_key}, scopes });
}
export function pmhConfiguration(): Record<string,string> {
  const filename = process.env.PMH_CONFIG_PATH || (process.env.NODE_ENV !== "production" ? ".codex-run/pmh-migration/config.native.json" : "");
  if (!filename) throw new PmhError("Cấu hình PMH chưa được chuyển xong.",503);
  try { const data=JSON.parse(readFileSync(filename,"utf8")),base=data.properties||data;const row=pmhDatabase().prepare("SELECT value FROM pmh_settings WHERE key='configuration'").get();const overrides=row?JSON.parse(String(row.value)):{};return {...base,...overrides}; }
  catch { throw new PmhError("Chưa đọc được cấu hình PMH.",503); }
}
export async function getPmhMaster(): Promise<PmhMaster> {
  const cycle = readPmhCycle();
  const local = readPmhModelLists();
  const missing = modelNames.filter(name => !local[name]);
  const [sources, directory] = await Promise.all([
    missing.length ? getPmhGoogleMaster(missing) : { tables: {}, fetchedAt: Date.now() },
    cycle ? monthlyDirectory(cycle) : getPmhGoogleMaster(directoryNames).then(result => result.tables),
  ]);
  const tables: PmhMaster["tables"] = { ...sources.tables, ...directory };
  for (const name of modelNames) {
    const list = local[name];
    if (list) tables[name] = name === "model_cu" ? list.rows.map(row => row.slice(0, 2)) : list.rows;
  }
  return { ...sources, cycle: cycle?.month, tables };
}

export async function getPmhDirectory() {
  const cycle=readPmhCycle();
  return cycle ? monthlyDirectory(cycle) : (await getPmhGoogleMaster(directoryNames)).tables;
}
function monthlyDirectory(cycle:PmhCycle) {
  return { Data_RSM: [["Mã ST","Tên ST","Event"], ...cycle.stores], Data_NV: [["Mã NV","Tên NV","Mã ST"], ...cycle.employees] };
}
async function getPmhGoogleMaster(names: readonly TableName[]): Promise<PmhMaster> {
  const key = names.join(",");
  const prior=cached.get(key),inFlight=loading.get(key);
  if(prior && Date.now()-prior.fetchedAt<180000)return prior;
  if(inFlight)return inFlight;
  const request=(async()=>{
    const api=google.sheets({version:"v4",auth:pmhGoogleAuth()}), tables:Record<string,unknown[][]>={};
    const metadata=(await api.spreadsheets.get({spreadsheetId:PMH_SOURCE_ID,fields:"sheets.properties"})).data;
    for(const name of names) {
      const tab=metadata.sheets?.find(x=>x.properties?.title===name)?.properties;
      if(!tab?.gridProperties?.rowCount)throw new PmhError("Thiếu danh sách nghiệp vụ PMH.",503);
      const columns=name==="model_cu"||name==="model_moi"?"B":"C", pageSize=name==="model_cu"?6000:16000;
      const rows:unknown[][]=[];
      for(let start=1;start<=tab.gridProperties.rowCount;start+=pageSize) {
        const end=Math.min(tab.gridProperties.rowCount,start+pageSize-1);
        const values=(await api.spreadsheets.values.get({spreadsheetId:PMH_SOURCE_ID,range:`'${name}'!A${start}:${columns}${end}`,valueRenderOption:"UNFORMATTED_VALUE"})).data.values||[];
        for(let i=0;i<=end-start;i++)rows.push(values[i]||[]);
      }
      while(rows.length&&!rows[rows.length-1].some(value=>String(value??"").trim()))rows.pop();
      const expected:Record<string,string[]>={model_cu:["tensanphamthuvao","bonho"],model_moi:["tensanphamdoilen","hang"],Data_RSM:["Mã ST","Tên ST","Event"],Data_NV:["Mã NV","Tên NV","Mã ST"]};
      if(expected[name].some((header,index)=>String(rows[0]?.[index]??"").trim()!==header))throw new PmhError("Cột trong danh sách PMH vừa đổi; cần quản lý kiểm tra trước khi cấp mã.",503);
      tables[name]=rows;
    }
    const snapshot={tables,fetchedAt:Date.now()};
    cached.set(key,snapshot);
    return snapshot;
  })();
  loading.set(key,request);
  try{return await request;}finally{loading.delete(key);}
}
export function pmhIdentity(master:PmhMaster,actor:PmhActor) {
  const employees=master.tables.Data_NV.slice(1).filter(row=>String(row[0]??"").trim()===actor.id);
  const matches=actor.store?employees.filter(row=>String(row[2]??"").trim()===actor.store):employees;
  if(matches.length!==1 || !String(matches[0][2]??"").trim())throw new PmhError("Chưa xác minh được nhân viên và siêu thị trong danh sách PMH. Xin nhờ quản lý kiểm tra tài khoản.",403);
  const store=String(matches[0][2]).trim();
  const shop=master.tables.Data_RSM.slice(1).find(row=>String(row[0]??"").trim()===store);
  if(!shop)throw new PmhError("Siêu thị chưa có trong danh sách PMH.",403);
  return {store,employeeName:String(matches[0][1]??""),storeName:String(shop[1]??""),isEvent:String(shop[2]??"").trim().toLowerCase()==="event"};
}
