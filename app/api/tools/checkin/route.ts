import { NextRequest, NextResponse } from "next/server";
import { clearAdminCookies, getCurrentAdmin } from "@/lib/admin-auth";
import { clearStaffSessionCookies, getCurrentStaffFromRequest, STAFF_SESSION_COOKIE } from "@/lib/staff-auth";
import { staffHasCheckinToolAccess } from "@/lib/staff-store";
import { isSameOriginRequest } from "@/lib/request-origin";
import { checkinEnabled } from "@/lib/checkin-mode";
import { CHECKIN_SESSION_PATH } from "@/lib/tool-session-cookies";
import { addCheckinGuest, checkinAdminSnapshot, checkinDesk, auditCheckin,
  checkinExportRows, checkinRoster, CheckinError, importCheckinGuests, markCheckinGuest, type CheckinActor } from "@/lib/checkin-desk";
import { checkinCookie,
  logoutCheckinOperator } from "@/lib/checkin-desk-auth";
import { checkinCsvTemplate, checkinResultsCsv, parseCheckinDeskCsv } from "@/lib/checkin-desk-csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const ok = (data: object = {}) => NextResponse.json({ success:true,...data },{headers});
const token=(req:NextRequest)=>req.cookies.get(checkinCookie)?.value;
const text=(value:unknown)=>typeof value==="string"?value.trim():"";
const csv=(value:string,name:string)=>new Response(value,{headers:{...headers,
  "Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="${name}"`}});

function fail(error:unknown) {
  if(!(error instanceof CheckinError))console.error("Check-in store request failed",error instanceof Error?error.name:"unknown");
  const status=error instanceof CheckinError?error.status:503;
  const message=error instanceof CheckinError?error.message:"Check-in chưa đọc được dữ liệu. Xin thử lại.";
  const code=error instanceof CheckinError&&error.code || (status===401?"CHECKIN_SESSION_ENDED":undefined);
  return NextResponse.json({success:false,message,code},{status,headers});
}

async function actor(req:NextRequest,adminMode:boolean):Promise<CheckinActor> {
  if(adminMode) {
    const admin=await getCurrentAdmin();
    if(!admin?.isAdmin)throw new CheckinError("Xin đăng nhập bằng tài khoản Quản trị.",401);
    if(admin.forceSetup||admin.mustChangePassword)throw new CheckinError("Xin cập nhật thông tin bảo mật của tài khoản Quản trị trước.",403);
    return {id:"admin/"+admin.maNV,name:admin.name,admin:true};
  }
  if(req.cookies.has(STAFF_SESSION_COOKIE)) {
    const staff=await getCurrentStaffFromRequest(req);
    if(!staff)throw new CheckinError("Phiên nhân viên đã hết hoặc tài khoản đã bị khóa.",401);
    if(staff.forceSetup||staff.mustChangePassword||!staffHasCheckinToolAccess(staff.staff)) {
      throw new CheckinError("Xin hoàn tất thiết lập bảo mật và kiểm tra quyền Check-in của tài khoản nhân viên.",403,"CHECKIN_STAFF_RESTRICTED");
    }
    return {id:"staff/"+staff.maNV,name:staff.staffName,admin:false};
  }
  throw new CheckinError("Xin đăng nhập bằng mã nhân viên đã được cấp quyền Check-in.",401);
}

async function readBody(req:NextRequest,max:number) {
  if(Number(req.headers.get("content-length")||0)>max)throw new CheckinError("Tập tin hoặc nội dung gởi lên quá lớn.",413);
  if(!req.body)return "";
  const reader=req.body.getReader(), decoder=new TextDecoder();
  let length=0,value="";
  try{
    for(;;){
      const part=await reader.read();
      if(part.done)break;
      length+=part.value.byteLength;
      if(length>max){await reader.cancel();throw new CheckinError("Tập tin hoặc nội dung gởi lên quá lớn.",413);}
      value+=decoder.decode(part.value,{stream:true});
    }
    return value+decoder.decode();
  }finally{reader.releaseLock();}
}

export async function GET(req:NextRequest) {
  try{
    if(!checkinEnabled())throw new CheckinError("Check-in chưa mở.",404);
    const op=req.nextUrl.searchParams.get("op")||"home";
    const user=await actor(req,req.nextUrl.searchParams.get("admin")==="1");
    if(op==="home")return ok(checkinRoster(user));
    if(op==="manage")return ok({audit:checkinAdminSnapshot(user).audit});
    if(!user.admin)throw new CheckinError("Chỉ Quản trị được xuất tập tin.",403);
    if(op==="template")return csv(checkinCsvTemplate,"mau-check-in.csv");
    if(op==="export"){
      const rows=checkinExportRows(user);
      auditCheckin(checkinDesk(),user,"Xuất kết quả CSV",undefined,undefined,`${rows.length} dòng`);
      return csv(checkinResultsCsv(rows),"ket-qua-check-in.csv");
    }
    throw new CheckinError("Không tìm thấy chức năng.",404);
  }catch(error){return fail(error);}
}

const validId=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>0;
export async function POST(req:NextRequest) {
  try{
    if(!checkinEnabled())throw new CheckinError("Check-in chưa mở.",404);
    if(!isSameOriginRequest(req)||req.headers.get("sec-fetch-site")==="cross-site")throw new CheckinError("Yêu cầu không hợp lệ.",403);
    const content=req.headers.get("content-type")||"";
    if(content.startsWith("text/csv")){
      const admin=await actor(req,true);
      return ok(importCheckinGuests(admin,parseCheckinDeskCsv(await readBody(req,3*1024*1024))));
    }
    if(!content.startsWith("application/json"))throw new CheckinError("Chưa đọc được yêu cầu.",415);
    const raw=await readBody(req,16_384);
    let data:Record<string,unknown>;
    try{data=JSON.parse(raw);if(!data||typeof data!=="object"||Array.isArray(data))throw new SyntaxError();}
    catch{throw new CheckinError("Chưa đọc được yêu cầu.");}
    const op=data.op;
    const cookie={httpOnly:true,secure:process.env.NODE_ENV==="production"||req.nextUrl.protocol==="https:",sameSite:"strict" as const,path:CHECKIN_SESSION_PATH};
    if(op==="register"||op==="login"||op==="approve")throw new CheckinError("Tài khoản Check-in được cấp tại Nhân viên & phân quyền.",410);
    if(op==="logout"){
      logoutCheckinOperator(token(req));
      const response=ok();
      clearAdminCookies(response);
      clearStaffSessionCookies(response);
      response.cookies.set(checkinCookie,"",{...cookie,maxAge:0});
      return response;
    }
    const user=await actor(req,data.admin===true);
    if(op==="search")return ok(checkinRoster(user,text(data.query)));
    if(op==="add"||op==="add-checkin")return ok({guest:addCheckinGuest(user,data,op==="add-checkin")});
    if(op==="checkin"||op==="cancel"){
      if(!validId(data.id))throw new CheckinError("Xin chọn khách.");
      if(op==="cancel"&&!validId(data.number))throw new CheckinError("Xin kiểm tra số thứ tự.");
      return ok({guest:markCheckinGuest(user,data.id,op==="cancel"?Number(data.number):undefined)});
    }
    throw new CheckinError("Không tìm thấy chức năng.",404);
  }catch(error){return fail(error);}
}
