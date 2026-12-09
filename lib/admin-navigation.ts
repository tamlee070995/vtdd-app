export type AdminSection = "operations" | "prices" | "content" | "accounts";
export type AdminScreen = keyof typeof ADMIN_SCREEN_INFO;
export type AdminIcon = AdminSection | "overview" | "imei" | "pmh" | "checkin" | "system";
export type PmhAdminView = "pending" | "audit" | "dashboard" | "settings";
export type CheckinAdminView = "data" | "desk";
export type AdminLocation =
  | { screen: "overview" }
  | { screen: "pmh"; view: PmhAdminView }
  | { screen: "checkin"; view: CheckinAdminView }
  | { screen: Exclude<AdminScreen, "pmh" | "checkin"> };

export const ADMIN_SCREEN_INFO = {
  pmh: { label: "Phiếu mua hàng (PMH)", detail: "Duyệt phiếu cho Máy ngoài danh sách và Chiến giá.", icon: "pmh", keywords: "chiến giá máy ngoài danh sách phiếu mua hàng kho mã pincode" },
  imei: { label: "Sổ IMEI / SN", detail: "Tạo mã, coi lịch sử và quản lý khóa hãng theo quyền.", icon: "imei", keywords: "tạo mã nối tiếp số sê ri khóa hãng xuất Excel" },
  checkin: { label: "Check-in khách", detail: "Quản lý quầy và danh sách khách.", icon: "checkin", keywords: "khách số thứ tự csv" },
  tcdm: { label: "Bảng giá thu cũ", detail: "Đồng bộ bảng giá và đóng, mở trang tra giá công khai.", icon: "prices", keywords: "tcdm google sheet thu cũ đổi mới giá phân loại" },
  "quy-trinh-thu-cu": { label: "Quy trình thu cũ", detail: "Biên soạn và đăng hướng dẫn nghiệp vụ thu cũ đổi mới.", icon: "content", keywords: "bài viết tcdm hướng dẫn" },
  "may-moi": { label: "Chính sách máy mới", detail: "Biên soạn chính sách và hướng dẫn bảo hành máy mới.", icon: "content", keywords: "nội dung bài viết" },
  "may-cu": { label: "Nội dung máy cũ", detail: "Biên soạn hướng dẫn cho máy đã sử dụng và máy thu mua.", icon: "content", keywords: "đsd bài viết" },
  demo: { label: "Hướng dẫn gỡ Demo", detail: "Quản lý hướng dẫn theo hãng, hình ảnh, video và tập tin.", icon: "content", keywords: "demo tài liệu tải về" },
  people: { label: "Nhân viên & phân quyền", detail: "Duyệt tài khoản nhân viên, cấp quyền và đặt lại bảo mật.", icon: "accounts", keywords: "thêm sửa nhân viên tài khoản phân quyền admin mod otp mật khẩu" },
} satisfies Record<string, { label: string; detail: string; icon: AdminIcon; keywords: string }>;

export const ADMIN_SECTIONS: Array<{ key: AdminSection; label: string; screens: AdminScreen[] }> = [
  { key: "operations", label: "Vận hành", screens: ["pmh", "imei", "checkin"] },
  { key: "prices", label: "Dữ liệu & giá", screens: ["tcdm"] },
  { key: "content", label: "Nội dung trang", screens: ["quy-trinh-thu-cu", "may-moi", "may-cu", "demo"] },
  { key: "accounts", label: "Tài khoản & quyền", screens: ["people"] },
];

export function adminLocation(screen: string | null, view: string | null, allowed: readonly AdminScreen[], canManagePmh: boolean): AdminLocation {
  const target = allowed.find(key => key === screen);
  if (!target) return { screen: "overview" };
  if (target === "pmh") return {
    screen: target,
    view: view === "audit" || view === "dashboard" || (view === "settings" && canManagePmh) ? view : "pending",
  };
  if (target === "checkin") return { screen: target, view: view === "data" ? "data" : "desk" };
  return { screen: target };
}

export function adminHref(screen: AdminScreen | "overview", view?: PmhAdminView | CheckinAdminView) {
  if (screen === "overview") return "/admin";
  return `/admin?module=${screen}${view ? "&view=" + view : ""}`;
}

export function matchesAdminSearch(query: string, item: string) {
  const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
  const haystack = normalize(item);
  return normalize(query).trim().split(/\s+/).every(term => haystack.includes(term));
}

export const PERSONNEL_ACTIONS = ["staff-manage", "staff-delete", "staff-security"];

// Once explicit actions exist, the old broad people module cannot grant personnel access.
export function effectiveAdminAccessTokens(tokens: string[]) {
  if (!tokens.includes("action:imei-manage-all")) tokens = tokens.filter(token => token !== "action:imei-brand-lock");
  const actions = tokens.filter(token => token.startsWith("action:")).map(token => token.slice(7));
  if (actions.length && !actions.some(action => PERSONNEL_ACTIONS.includes(action))) return tokens.filter(token => token !== "people");
  return tokens;
}

export function removeAdminActionToken(tokens: string[], action: string) {
  const remaining = tokens.filter(token => token !== `action:${action}`);
  if (PERSONNEL_ACTIONS.includes(action) && !remaining.some(token => PERSONNEL_ACTIONS.some(key => token === `action:${key}`))) return remaining.filter(token => token !== "people");
  return effectiveAdminAccessTokens(remaining);
}

export function visibleAdminScreens(role: string, modules: string[], actions: string[]): AdminScreen[] {
  if (role === "admin") return ADMIN_SECTIONS.flatMap(section => section.screens);
  const result: AdminScreen[] = [];
  for (const key of ["quy-trinh-thu-cu", "may-moi", "may-cu", "demo"] as const) if (modules.includes(key)) result.push(key);
  if (modules.includes("tcdm") || actions.some(action => ["settings-write", "reload-data"].includes(action))) result.push("tcdm");
  if ((!actions.length && modules.includes("people")) || actions.some(action => PERSONNEL_ACTIONS.includes(action))) result.push("people");
  if (modules.includes("imei") || actions.some(action => ["imei-create", "imei-cancel-own", "imei-manage-all", "imei-report"].includes(action))) result.push("imei");
  if (actions.some(action => ["pmh-review", "pmh-manage"].includes(action))) result.push("pmh");
  return result;
}
