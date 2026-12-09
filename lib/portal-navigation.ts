import type { HomeGroup, HomeTool } from "@/components/HomePortal";
import { LEGACY_PMH_PATH, PMH_PATH } from "./pmh-path";
import { portalGroupText, portalToolText } from "./portal-strings.vi";
import { tradeinLookupPath } from "./portal-recent-lookups";

export const TRADEIN_GROUP_ID = "he-thu-cu-doi-moi";
export const TRADEIN_GROUP_PATH = `/#${TRADEIN_GROUP_ID}`;
export const SUPPORT_TOOLS_PATH = "/cong-cu-ho-tro";
export const PMH_TOOL: HomeTool = {
  ...portalToolText.voucher,
  href: PMH_PATH,
  icon: "tools",
};
const FEE_TOOL_PATH = `${SUPPORT_TOOLS_PATH}/tinh-lech-phi-thu-cu`;
const GAS_FEE_TOOL_URL = "https://script.google.com/macros/s/AKfycbwkkY5wENbWyCJLNqY3LP7JJOna5cjIQGaQ9BQyPr3MNPQ8j-vsJBVj88rAB5TUgcLNCw/exec";
export const SUPPORT_TOOLS_GROUP = {
  id: "cong-cu-ho-tro",
  ...portalGroupText.tools,
  icon: "tools",
} as const;

export function supportToolsGroup(feeOnWeb: boolean, checkinOnWeb = false): HomeGroup {
  return { ...SUPPORT_TOOLS_GROUP, items: [{
    ...portalToolText.fee,
    href: feeOnWeb ? FEE_TOOL_PATH : GAS_FEE_TOOL_URL,
    icon: "document",
    external: !feeOnWeb,
    desktopOnly: true,
  }, {
    title: portalToolText.checkin.title,
    icon: "checkin",
    ...(checkinOnWeb
      ? {desc:portalToolText.checkin.desc,href:`${SUPPORT_TOOLS_PATH}/check-in`}
      : {desc:"",status:portalToolText.checkin.status}),
  }] };
}

export const PORTAL_GROUPS = [
  { id: TRADEIN_GROUP_ID, ...portalGroupText.tradein, icon: "tradein" },
  { id: "he-may-moi", ...portalGroupText.phone, icon: "phone" },
  { id: "he-may-cu", ...portalGroupText.used, icon: "used" },
  { id: "demo", ...portalGroupText.demo, icon: "demo" },
  SUPPORT_TOOLS_GROUP,

] as const;

export function portalGroupForPath(path: string) {
  if ([tradeinLookupPath, "/sticker-tcdm", "/p/quy-trinh-thu-cu", PMH_PATH, LEGACY_PMH_PATH,
    `${SUPPORT_TOOLS_PATH}/chien-gia`, `${SUPPORT_TOOLS_PATH}/may-ngoai-danh-sach`].includes(path)) return TRADEIN_GROUP_ID;
  if (path === "/p/may-moi") return PORTAL_GROUPS[1].id;
  if (path === "/p/may-cu") return PORTAL_GROUPS[2].id;
  if (path === "/p/demo" || path.startsWith("/p/demo/")) return PORTAL_GROUPS[3].id;
  if (path === SUPPORT_TOOLS_PATH || path.startsWith(SUPPORT_TOOLS_PATH + "/")) return SUPPORT_TOOLS_GROUP.id;
  return null;
}
