import { PMH_PATH } from "@/lib/pmh-path";
import {NextRequest,NextResponse} from "next/server";
import {clearAdminCookies} from "@/lib/admin-auth";
import {clearStaffSessionCookies} from "@/lib/staff-auth";
import {PMH_PAIR_COOKIE} from "@/lib/pmh-pair";
export const dynamic="force-dynamic";
export async function GET(req:NextRequest){const pairOnly=req.nextUrl.searchParams.get("pair")==="1",response=NextResponse.redirect(new URL(PMH_PATH,req.url),303);if(!pairOnly){clearAdminCookies(response);clearStaffSessionCookies(response);}response.cookies.set(PMH_PAIR_COOKIE,"",{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax",path:"/",maxAge:0});return response;}
