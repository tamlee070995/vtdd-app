import HomePortal, { type HomeGroup, type HomeTool } from "@/components/HomePortal";
import { getHomeCmsItems, type HomeCmsItem } from "@/lib/home-cms-store";
import { PMH_TOOL, PORTAL_GROUPS, supportToolsGroup } from "@/lib/portal-navigation";
import { tradeinFeeLive } from "@/lib/tradein-fee-mode";
import { checkinEnabled } from "@/lib/checkin-mode";
import { getCurrentAdmin } from "@/lib/admin-auth";
import { portalText, portalToolText } from "@/lib/portal-strings.vi";
import { tradeinLookupPath } from "@/lib/portal-recent-lookups";

export const dynamic = "force-dynamic";

function cmsTool(item: HomeCmsItem): HomeTool {
  return {
    title: item.published ? item.title : item.draftTitle,
    desc: item.published ? item.summary : item.draftSummary,
    icon: "document",
    ...(item.published ? { href: `/p/${item.slug}` } : { status: portalText.updating }),
  };
}

export default async function HomePage() {
  const [cms, admin] = await Promise.all([getHomeCmsItems(), getCurrentAdmin()]);
  const groups: HomeGroup[] = [
    {
      ...PORTAL_GROUPS[0],
      items: [
        { ...portalToolText.lookup, isPopular: true, href: tradeinLookupPath, icon: "search" },
        PMH_TOOL,
        { ...portalToolText.sticker, href: "/sticker-tcdm", icon: "printer" },
        cmsTool(cms["quy-trinh-thu-cu"]),
      ],
    },
    { ...PORTAL_GROUPS[1], items: [cmsTool(cms["may-moi"])] },
    { ...PORTAL_GROUPS[2], items: [cmsTool(cms["may-cu"])] },
    {
      ...PORTAL_GROUPS[3],
      items: [{ ...portalToolText.demo, title: cms.demo.published ? cms.demo.title : portalToolText.demo.title, href: "/p/demo", icon: "demo" }],
    },

    supportToolsGroup(tradeinFeeLive(),checkinEnabled()),
  ];
  return <HomePortal groups={groups} adminName={admin?.isAdmin ? admin.name : undefined} />;
}
