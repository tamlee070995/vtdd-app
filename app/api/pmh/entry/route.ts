import { PMH_PATH } from "@/lib/pmh-path";
import {NextRequest,NextResponse} from "next/server";
import {getPmhDirectory} from "@/lib/pmh-master";
import {matchPmhPair,PMH_PAIR_COOKIE,PMH_PAIR_MAX_AGE} from "@/lib/pmh-pair";
import {createSignedSessionToken} from "@/lib/auth-session";
import {PmhError} from "@/lib/pmh-contract";
import {isSameOriginRequest} from "@/lib/request-origin";
export const runtime="nodejs",dynamic="force-dynamic";
const attempts=new Map<string,{count:number;until:number}>();
export async function POST(req:NextRequest){try{
  if(!isSameOriginRequest(req)||req.headers.get("sec-fetch-site")==="cross-site")throw new PmhError("Yêu cầu chưa hợp lệ.",403);
  if(!req.headers.get("content-type")?.startsWith("application/json"))throw new PmhError("Biểu mẫu chưa đúng.");
  const ip=req.headers.get("x-real-ip")||req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()||"local",now=Date.now();
  for(const [key,item] of attempts)if(item.until<now)attempts.delete(key);
  if(attempts.size>10000)throw new PmhError("Công cụ đang bận. Xin thử lại sau.",429);
  const counter=attempts.get(ip)||{count:0,until:now+60000};counter.count++;attempts.set(ip,counter);
  if(counter.count>12)throw new PmhError("Đã thử nhiều lần. Xin chờ một phút rồi nhập lại.",429);
  const reader=req.body?.getReader();if(!reader)throw new PmhError("Chưa nhận được hai mã.");const parts:Uint8Array[]=[];let bytes=0;while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.length;if(bytes>1024){await reader.cancel();throw new PmhError("Biểu mẫu quá dài.",413);}parts.push(part.value);}
  let body;try{body=JSON.parse(Buffer.concat(parts).toString("utf8"));}catch{throw new PmhError("Biểu mẫu chưa đúng.");}
  const actor=matchPmhPair(await getPmhDirectory(),body?.employee,body?.store);
  const response=NextResponse.json({success:true,redirectTo:PMH_PATH},{headers:{"Cache-Control":"private, no-store"}});
  response.cookies.set(PMH_PAIR_COOKIE,createSignedSessionToken("pmh",actor.id,PMH_PAIR_MAX_AGE,{store:actor.store}),{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax",path:"/",maxAge:PMH_PAIR_MAX_AGE});return response;
}catch(error){const response=NextResponse.json({success:false,code:error instanceof PmhError?error.code:"PMH_DIRECTORY_UNAVAILABLE",message:error instanceof PmhError?error.message:"Chưa đọc được danh sách PMH. Xin thử lại."},{status:error instanceof PmhError?error.status:503,headers:{"Cache-Control":"private, no-store"}});response.cookies.set(PMH_PAIR_COOKIE,"",{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax",path:"/",maxAge:0});return response;}}
