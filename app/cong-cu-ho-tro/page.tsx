import HomePortal from "@/components/HomePortal";
import { supportToolsGroup } from "@/lib/portal-navigation";
import { tradeinFeeLive } from "@/lib/tradein-fee-mode";
import { checkinEnabled } from "@/lib/checkin-mode";

export const dynamic = "force-dynamic";
export const metadata = { title: "Công cụ hỗ trợ" };

export default function ToolsPage() {
  return <HomePortal groups={[supportToolsGroup(tradeinFeeLive(),checkinEnabled())]} />;
}
