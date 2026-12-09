import { notFound } from "next/navigation";
import { headers } from "next/headers";
import type { Metadata } from "next";
import TradeinFeeWorkspace from "@/components/TradeinFeeWorkspace";
import { currentFeeSession } from "@/lib/tradein-fee-session";
import { getCurrentStaffFromCookies } from "@/lib/staff-auth";
import { feeActorForStaff } from "@/lib/tradein-fee-auth";
import AdminProfileButton from "@/components/AdminProfileButton";
import { ensureFeeCaseRouting } from "@/lib/tradein-fee-cases";
import { feeWorkspaceSummary } from "@/lib/tradein-fee-operations";
import { listTradeinFeePreviewSamples, tradeinFeePreviewEnabled } from "@/lib/tradein-fee-preview";
import { tradeinFeeSnapshotInfo } from "@/lib/tradein-fee-db";
import { tradeinFeeLive } from "@/lib/tradein-fee-mode";
import { isFeeMobileDevice } from "@/lib/tradein-fee-device";
import TradeinFeeDesktopGate, { FeeDesktopNotice } from "@/components/TradeinFeeDesktopGate";

export const dynamic = "force-dynamic";
export function generateMetadata(): Metadata {
  return {
    title: tradeinFeeLive() ? "Tính lệch phí thu cũ đổi mới" : "Tính lệch phí thu cũ đổi mới · Bản thử",
    robots: { index: false, follow: false },
  };
}

export default async function TradeinFeePreviewPage() {
  if (!tradeinFeePreviewEnabled()) notFound();
  if (isFeeMobileDevice(await headers())) return <FeeDesktopNotice/>;
  const actor = await currentFeeSession();
  if(!actor){
    const staff=await getCurrentStaffFromCookies().catch(()=>null);
    if(staff?.forceSetup&&feeActorForStaff(staff.maNV))return <main><AdminProfileButton required staff mustChangePassword={staff.mustChangePassword} returnTo="/cong-cu-ho-tro/tinh-lech-phi-thu-cu"/></main>;
  }
  if(actor)ensureFeeCaseRouting();
  const {now,cases,unread,periods,responseHours}=feeWorkspaceSummary(actor);
  return <TradeinFeeDesktopGate><TradeinFeeWorkspace actor={actor} live={tradeinFeeLive()}
    snapshot={actor ? tradeinFeeSnapshotInfo() : null}
    initialCases={cases} initialNow={now} initialUnread={unread} initialPeriods={periods} initialResponseHours={responseHours}
    samples={!tradeinFeeLive() && actor?.role === "pbh" ? listTradeinFeePreviewSamples() : []} /></TradeinFeeDesktopGate>;
}
