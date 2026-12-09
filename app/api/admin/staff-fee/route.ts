import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin-auth";
import { isSameOriginRequest } from "@/lib/request-origin";
import { findStaffByMaNV } from "@/lib/staff-store";
import { verifyPassword } from "@/lib/staff-security";
import { feeAccounts, manageFeeAccount } from "@/lib/tradein-fee-auth";
import { tradeinFeePreviewEnabled } from "@/lib/tradein-fee-preview";
import { FeeWorkflowError, type FeeActor } from "@/lib/tradein-fee-workflow";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const json = (body:object,status=200) => NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}});

async function accounts(req:NextRequest,write:boolean) {
  const {admin,response}=await requireAdminApi(req);
  if(response)return response;
  if(!admin?.isAdmin)return json({success:false,message:"Chỉ Admin được quản lý tài khoản Tính lệch phí."},403);
  if(!tradeinFeePreviewEnabled())return json({success:false,message:"Chưa mở công cụ Tính lệch phí."},404);
  const actor:FeeActor={id:`portal-admin/${admin.maNV}`,name:admin.name,role:"admin"};
  try{
    if(write){
      if(!isSameOriginRequest(req)||req.headers.get("sec-fetch-site")==="cross-site")return json({success:false,message:"Yêu cầu chưa hợp lệ."},403);
      if(Number(req.headers.get("content-length"))>16384)return json({success:false,message:"Biểu mẫu quá dài."},413);
      const raw=await req.text();
      if(raw.length>16384)return json({success:false,message:"Biểu mẫu quá dài."},413);
      let data:Record<string,unknown>;
      try{data=JSON.parse(raw);if(!data||typeof data!=="object"||Array.isArray(data))throw new SyntaxError();}
      catch{return json({success:false,message:"Chưa đọc được biểu mẫu."},400);}
      if(data.action!=="admin-account")return json({success:false,message:"Xin chọn thao tác tài khoản."},400);
      if(data.change==="approve"||data.change==="deny")return json({success:false,message:"Công cụ đã ngưng ghi danh."},410);
      await manageFeeAccount(actor,data,async()=>{
        const password=data.currentPassword;
        const staff=await findStaffByMaNV(admin.maNV);
        if(typeof password!=="string"||password.length>128||!staff||!verifyPassword(password,staff.password))
          throw new FeeWorkflowError("Mật khẩu Quản trị hiện tại chưa đúng.",403);
      });
    }
    const {accounts,rolePermissions}=feeAccounts(actor);
    return json({success:true,accounts,rolePermissions});
  }catch(error){
    return error instanceof FeeWorkflowError?json({success:false,message:error.message},error.status):
      json({success:false,message:"Chưa đọc hoặc lưu được tài khoản Tính lệch phí. Xin thử lại."},503);
  }
}

export const GET=(request:NextRequest)=>accounts(request,false);
export const POST=(request:NextRequest)=>accounts(request,true);
