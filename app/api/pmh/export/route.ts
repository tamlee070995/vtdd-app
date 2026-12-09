import {NextRequest,NextResponse} from "next/server";
import {currentPmhActor} from "@/lib/pmh-auth";
import {listPmh,publicPmhRecord} from "@/lib/pmh-store";
import {PmhError} from "@/lib/pmh-contract";
export const runtime="nodejs",dynamic="force-dynamic",maxDuration=120;
export async function GET(req:NextRequest){try{
  const actor=await currentPmhActor(req);if(!actor.review&&!actor.manage)throw new PmhError("Bạn chưa được cấp quyền xuất sổ PMH.",403);
  const filters={q:req.nextUrl.searchParams.get("q")||"",status:req.nextUrl.searchParams.get("status")||"",flow:req.nextUrl.searchParams.get("flow")||"",audit:req.nextUrl.searchParams.get("audit")==="1"};
  // A single synchronous snapshot of matching rows; no network waits between pages.
  const first=listPmh(actor,{...filters,limit:50001});if(first.total>50000)throw new PmhError("Danh sách quá lớn. Xin lọc hẹp hơn trước khi xuất.",413);
  const records=first.items;
  const {Workbook}=await import("exceljs"),book=new Workbook(),sheet=book.addWorksheet("Sổ PMH");
  sheet.columns=[{header:"Mã hồ sơ",key:"id",width:38},{header:"Ngày nhận",key:"date",width:23},{header:"Mã nhân viên",key:"actor",width:17},{header:"Mã siêu thị",key:"store",width:15},{header:"Nghiệp vụ",key:"flow",width:21},{header:"Máy cũ",key:"old",width:36},{header:"IMEI máy cũ",key:"imei",width:22},{header:"Máy mới",key:"new",width:36},{header:"IMEI máy mới",key:"newImei",width:22},{header:"Tình trạng",key:"status",width:19},{header:"Mệnh giá",key:"denomination",width:23},{header:"Mã PMH",key:"pin",width:28},{header:"Lý do",key:"reason",width:55},{header:"Hoàn tất",key:"done",width:14}];
  const names:Record<string,string>={Pending:"Chờ duyệt",Approved:"Đã cấp PMH",Rejected_Soft:"Cần bổ túc",Rejected_Hard:"Từ chối",Cancelled:"Đã hủy"};
  for(const value of records){const r=publicPmhRecord(value);sheet.addRow({id:r.id,date:new Date(r.created_at).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"}),actor:r.actor,store:r.store,flow:r.flow==="ChienGia"?"Chiến giá":"Ngoài danh sách",old:r.body.modelCu,imei:r.imei,new:r.body.modelMoi,newImei:r.new_imei,status:names[r.status]||r.status,denomination:r.denomination,pin:r.deliveryPending?"Đang lưu mã":r.pin,reason:r.reason,done:r.completed?"Đã hoàn tất":""});}
  sheet.getRow(1).font={bold:true};sheet.views=[{state:"frozen",ySplit:1}];sheet.autoFilter={from:"A1",to:"N1"};
  // ExcelJS string values remain text, including codes starting with '=' or '0'.
  const bytes=await book.xlsx.writeBuffer();return new NextResponse(Buffer.from(bytes),{headers:{"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","Content-Disposition":'attachment; filename="so-pmh.xlsx"',"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}catch(error){return NextResponse.json({success:false,message:error instanceof PmhError?error.message:"Chưa xuất được sổ PMH. Xin thử lại."},{status:error instanceof PmhError?error.status:503,headers:{"Cache-Control":"private, no-store"}});}}
