export const feePermissions = {
  "DASHBOARD.VIEW":"Coi hồ sơ", "CASE.EDIT":"Sửa hồ sơ", "CASE.DELETE":"Xóa hồ sơ", "CASE.PBH.TRANSITION":"Kết thúc hồ sơ",
  "CASE.CATEGORY.DECIDE":"Xử lý hồ sơ nội bộ", "CASE.PARTNER.DECIDE":"Xác nhận hỗ trợ", "CASE.RECOVERY_STAFF":"Phân bổ người bị truy thu",
  "CASE.CREATE":"Lập hồ sơ", "CASE.CREATE.BULK":"Nhập hồ sơ hàng loạt", "CASE.PRESUPPORT":"Khai báo hỗ trợ trước", "CASE.DRAFTS":"Hồ sơ nháp",
  "ACTIVITY.VIEW":"Việc cần làm và thông báo", "EXPORT.VIEW":"Coi đối soát", "EXPORT.DOWNLOAD":"Tải đối soát",
  "QUALITY.VIEW":"Coi báo cáo lệch loại theo siêu thị và nhân viên",
  "HOTBONUS.VIEW":"Coi thưởng nóng", "HOTBONUS.MANAGE":"Sửa mức thưởng nóng", "HOTBONUS.EXPORT":"Xuất thưởng nóng",
  "SOURCES.VIEW":"Coi nguồn dữ liệu và bảng giá", "SOURCES.EXPORT":"Xuất nguồn giao dịch", "SOURCES.UPLOAD":"Tải nguồn và sửa nháp", "SOURCES.PUBLISH":"Áp dụng nguồn",
  "SOURCES.ROLLBACK":"Thu hồi nguồn", "RULES.VIEW":"Coi trợ giá và ghép model", "RULES.MODEL_MAP":"Khai báo ghép model",
  "RULES.PROGRAM":"Sửa mã chương trình và trợ giá", "RULES.IMPORT":"Nhập, xuất trợ giá", "RULES.SPECIAL_PRICE":"Bảng giá riêng cho chương trình",
  "RULES.RECALC":"Tính lại hồ sơ", "UNMAPPED.VIEW":"Coi model chưa ghép", "UNMAPPED.MANAGE":"Xử lý model chưa ghép",
  "USERS.VIEW":"Coi tài khoản và ghi danh", "USERS.CREATE":"Tạo tài khoản", "USERS.APPROVE":"Duyệt ghi danh", "USERS.STATUS":"Khóa tài khoản",
  "USERS.RESET_PASSWORD":"Đặt lại mật khẩu", "USERS.EDIT_ACCOUNT":"Sửa vai trò và đối tác", "USERS.PERMISSIONS":"Cấp quyền",
  "SECURITY.VIEW":"Coi phiên và nhật ký", "SECURITY.SESSIONS":"Thu hồi phiên", "SECURITY.MAINTENANCE":"Bật bảo trì",
  "LINE.VIEW":"Coi hàng đợi thông báo", "LINE.CONFIG":"Chỉnh thông báo", "LINE.TEST":"Thử thông báo",
  "CONFIG.VIEW":"Coi cấu hình", "CONFIG.SAVE":"Sửa cấu hình", "CONFIG.PERIODS":"Quản lý kỳ xử lý",
  "HEALTH.VIEW":"Kiểm tra kho hồ sơ", "HEALTH.REPAIR":"Bảo trì chỉ mục", "ACCOUNT.PASSWORD":"Đổi mật khẩu",
} as const;
export type FeePermission = keyof typeof feePermissions;
export const feeRoles = ["pbh","category-android","category-apple","partner","admin"] as const;
export type FeeRole = typeof feeRoles[number] | "category";
export type FeeCategoryRole = "category-android" | "category-apple";
export const isFeeCategoryRole = (role: FeeRole): role is FeeCategoryRole => role==="category-android" || role==="category-apple";
export const isFeeCategory = (role: FeeRole) => role==="category" || isFeeCategoryRole(role);
const common: FeePermission[] = ["DASHBOARD.VIEW","ACTIVITY.VIEW","EXPORT.VIEW","EXPORT.DOWNLOAD","ACCOUNT.PASSWORD"];
const source: FeePermission[] = ["SOURCES.VIEW","SOURCES.EXPORT","SOURCES.UPLOAD","SOURCES.PUBLISH","SOURCES.ROLLBACK"];
const category: FeePermission[] = [...common,...source,"CASE.CATEGORY.DECIDE","CASE.PBH.TRANSITION","CASE.RECOVERY_STAFF","RULES.VIEW",
  "RULES.MODEL_MAP","RULES.PROGRAM","RULES.IMPORT","RULES.SPECIAL_PRICE","RULES.RECALC","UNMAPPED.VIEW","UNMAPPED.MANAGE"];
const defaults: Record<FeeRole, FeePermission[]> = {
  pbh:[...common,"CASE.CREATE","CASE.CREATE.BULK","CASE.DRAFTS","CASE.EDIT","CASE.DELETE","CASE.PBH.TRANSITION","CASE.RECOVERY_STAFF"],
  category, "category-android":category, "category-apple":category,
  partner:[...common,"CASE.PARTNER.DECIDE","CASE.PRESUPPORT"],
  admin:Object.keys(feePermissions) as FeePermission[],
};
const parents: Partial<Record<FeePermission,FeePermission>> = {
  "CASE.EDIT":"DASHBOARD.VIEW","CASE.DELETE":"DASHBOARD.VIEW","CASE.PBH.TRANSITION":"DASHBOARD.VIEW","CASE.CATEGORY.DECIDE":"DASHBOARD.VIEW",
  "CASE.PARTNER.DECIDE":"DASHBOARD.VIEW","CASE.RECOVERY_STAFF":"DASHBOARD.VIEW","CASE.CREATE.BULK":"CASE.CREATE","EXPORT.DOWNLOAD":"EXPORT.VIEW",
};
const adminOnly = /^(USERS|SECURITY|LINE|CONFIG|HEALTH|HOTBONUS|QUALITY)\./;
const isKey = (key: string): key is FeePermission => Object.hasOwn(feePermissions,key);
export function feePermissionAvailable(role: FeeRole, key: FeePermission) {
  return !isFeeCategoryRole(role)
    || (!key.startsWith("SOURCES.") && key !== "RULES.SPECIAL_PRICE");
}
export function feeEffectivePermissions(role: FeeRole, overrides: Record<string, boolean> = {}) {
  const result = new Set(defaults[role]);
  for (const [key, allow] of Object.entries(overrides)) {
    if (!isKey(key) || key==="ACCOUNT.PASSWORD" || role==="admin" || adminOnly.test(key)) continue;
    if (allow) result.add(key); else result.delete(key);
  }
  if (role==="partner") for(const key of result) {
    if (/^(SOURCES|RULES|UNMAPPED)\./.test(key) || key.startsWith("CASE.") && !["CASE.PRESUPPORT","CASE.PARTNER.DECIDE"].includes(key)) result.delete(key);
  }
  return [...result].filter(key=>{
    const tab=(key.split(".")[0]+".VIEW") as FeePermission;
    const parent=parents[key] ?? (tab!==key&&isKey(tab)?tab:undefined);
    return feePermissionAvailable(role, key) && (!parent || result.has(parent));
  });
}
export function feeAllows(actor: {role:FeeRole; permissions?:FeePermission[]}, key: FeePermission) {
  return feePermissionAvailable(actor.role, key) && (actor.permissions ?? feeEffectivePermissions(actor.role)).includes(key);
}
