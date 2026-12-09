import { NextRequest,NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { currentPmhActor } from "@/lib/pmh-auth";
import { PmhError } from "@/lib/pmh-contract";
export const runtime="nodejs",dynamic="force-dynamic";
const names=new Set([
  "new-imei", "front-imei", "device-info",
  "corner-top-right", "corner-bottom-right", "corner-top-left", "corner-bottom-left",
  "ecoswap-1", "ecoswap-2", "mwg-pos-1", "mwg-pos-2", "erp-proof", "competitor-proof",
]);
export async function GET(req:NextRequest){try{await currentPmhActor(req);const name=req.nextUrl.searchParams.get("name")||"";if(!names.has(name))throw new PmhError("Không có hình mẫu này.",404);const bytes=await readFile(join(process.cwd(),"assets","pmh","samples",name+".jpg"));return new NextResponse(bytes,{headers:{"Content-Type":"image/jpeg","Cache-Control":"private, max-age=3600","X-Content-Type-Options":"nosniff"}});}catch(error){return NextResponse.json({success:false,message:error instanceof PmhError?error.message:"Chưa đọc được hình mẫu."},{status:error instanceof PmhError?error.status:503,headers:{"Cache-Control":"private, no-store"}});}}
