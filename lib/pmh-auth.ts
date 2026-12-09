import "server-only";
import {cookies} from "next/headers";
import type {NextRequest} from "next/server";
import {getCurrentAdmin} from "@/lib/admin-auth";
import {verifySignedSessionToken} from "@/lib/auth-session";
import {getPmhDirectory} from "@/lib/pmh-master";
import {matchPmhPair,PMH_PAIR_COOKIE} from "@/lib/pmh-pair";
import {PmhError,type PmhActor} from "@/lib/pmh-contract";
export async function currentPmhActor(req?:NextRequest):Promise<PmhActor>{
  const admin=await getCurrentAdmin();
  if(admin){
    if(admin.forceSetup||admin.mustChangePassword)throw new PmhError("Xin cập nhật thông tin bảo mật trước khi quản trị PMH.",403,"STAFF_SETUP_REQUIRED");
    const {findStaffByMaNV}=await import("@/lib/staff-store");const staff=await findStaffByMaNV(admin.maNV);
    return{id:admin.maNV,name:admin.name,store:staff?.maST||"",review:admin.isAdmin||admin.actions.includes("pmh-review")||admin.actions.includes("pmh-manage"),manage:admin.isAdmin||admin.actions.includes("pmh-manage")};
  }
  const token=req?req.cookies.get(PMH_PAIR_COOKIE)?.value:(await cookies()).get(PMH_PAIR_COOKIE)?.value;
  const pair=verifySignedSessionToken<{store:string}>(token||"","pmh");
  if(!pair)throw new PmhError("Xin nhập đúng Mã NV và Mã ST để vào công cụ.",401,"PMH_PAIR_REQUIRED");
  return matchPmhPair(await getPmhDirectory(),pair.sub,pair.data?.store);
}
