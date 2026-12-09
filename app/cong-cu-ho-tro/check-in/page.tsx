import { notFound } from "next/navigation";
import type { Metadata } from "next";
import CheckinDesk from "@/components/CheckinDesk";
import { checkinEnabled } from "@/lib/checkin-mode";
import { getCurrentStaffFromCookies } from "@/lib/staff-auth";
import AdminProfileButton from "@/components/AdminProfileButton";

export const metadata: Metadata = { title:"Check-in khách",robots:{index:false,follow:false} };
export const dynamic = "force-dynamic";

export default async function CheckinPage() {
  if(!checkinEnabled())notFound();
  const staff=await getCurrentStaffFromCookies().catch(()=>null);
  if(staff?.forceSetup) return <main><AdminProfileButton required staff mustChangePassword={staff.mustChangePassword} returnTo="/cong-cu-ho-tro/check-in"/></main>;
  return <CheckinDesk />;
}
