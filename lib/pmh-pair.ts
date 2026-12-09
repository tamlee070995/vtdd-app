import {PmhError,type PmhActor} from "./pmh-contract";
export const PMH_PAIR_COOKIE="vtdd_pmh_pair";
export const PMH_PAIR_MAX_AGE=4*60*60;
export function matchPmhPair(tables:Record<string,unknown[][]>,employee:unknown,store:unknown):PmhActor {
  const id = typeof employee === "string" ? employee.trim() : "";
  if (!/^\d{1,15}$/.test(id)) {
    throw new PmhError("Xin nhập mã nhân viên bằng chữ số.", 400, "PMH_EMPLOYEE_INVALID");
  }

  const employees = (tables.Data_NV || []).slice(1).filter(row => String(row[0] ?? "").trim() === id);
  if (employees.length === 0) {
    throw new PmhError("Mã nhân viên này không có trong danh sách PMH. Xin xem lại mã đã nhập.", 403, "PMH_EMPLOYEE_NOT_FOUND");
  }

  const shop = typeof store === "string" ? store.trim() : "";
  if (!/^\d{1,15}$/.test(shop)) {
    throw new PmhError("Xin nhập mã siêu thị bằng chữ số.", 400, "PMH_STORE_INVALID");
  }
  if (!(tables.Data_RSM || []).slice(1).some(row => String(row[0] ?? "").trim() === shop)) {
    throw new PmhError("Mã siêu thị này không có trong danh sách PMH. Xin xem lại mã đã nhập.", 403, "PMH_STORE_NOT_FOUND");
  }

  const matches = employees.filter(row => String(row[2] ?? "").trim() === shop);
  if (matches.length === 0) {
    throw new PmhError("Mã nhân viên đã nhập không thuộc mã siêu thị này. Xin nhập mã siêu thị nơi nhân viên đang làm việc.", 403, "PMH_PAIR_MISMATCH");
  }
  if (matches.length > 1) {
    throw new PmhError("Cặp mã này có nhiều dòng trong danh sách PMH. Xin báo quản lý kiểm tra.", 403, "PMH_PAIR_AMBIGUOUS");
  }

  return { id, name: String(matches[0][1] || "Nhân viên"), store: shop, review: false, manage: false, pairAccess: true };
}
