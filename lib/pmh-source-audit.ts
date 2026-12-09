/** Pure, read-only reconciliation; no allocation or repair is performed here. */
export const PMH_SOURCE_HEADERS = ["TIME", "Mã ST", "Mã NV", "IMEI", "Link ảnh 1", "Link ảnh 2", "Link ảnh 3", "Link ảnh 4", "Link ảnh 5", "Link ảnh 6", "Trạng thái", "Pincode", "Nội dung từ chối", "Admin duyệt", "Hoàn tất/Copy", "Mệnh giá", "Model cũ", "Model mới", "Loại hỗ trợ", "RejectSlots", "SoftRejectDeadline", "Đối thủ", "Loại thu vào ECOSWAP", "Số tiền đối thủ", "IMEI máy mới", "Ảnh IMEI máy mới"];
const text = (value: unknown) => String(value ?? "").trim();
const statuses = new Set(["Pending", "Approved", "Rejected_Soft", "Rejected_Hard"]);
export function assertPmhSourceHeaders(headers: unknown[]) {
  const differences = PMH_SOURCE_HEADERS.flatMap((expected, index) => text(headers[index]) === expected ? [] : [index + 1]);
  if (differences.length) throw new Error(`Cột hồ sơ PMH chưa khớp: ${differences.join(", ")}. Chưa được chuyển dữ liệu.`);
}
export function pmhSourceSuffix(denomination: unknown) {
  const match = text(denomination).match(/\s(CGIA|MNDS)(-event)?$/i);
  return match ? match[1].toUpperCase() + (match[2] ? "-event" : "") : "";
}
type Finding = { type: string; rows: number[]; count: number };
export function auditPmhSource(requestRows: unknown[][], pinRows: unknown[][]) {
  const findings = new Map<string, Finding>();
  function flag(type: string, rows: number[]) {
    const finding = findings.get(type) || { type, rows: [], count: 0 };
    finding.count++;
    finding.rows = [...new Set([...finding.rows, ...rows])].slice(0, 30);
    findings.set(type, finding);
  }
  const pins = new Map<string, { row: number; used: boolean; denomination: string }>();
  const summary = { requests: 0, codes: 0, statuses: {} as Record<string, number>, inventory: {} as Record<string, { available: number; used: number; held: number }> };
  pinRows.forEach((values, index) => {
    if (!values.some(value => text(value))) return;
    const row = index + 2, pin = text(values[0]), status = text(values[1]), denomination = text(values[2]);
    summary.codes++;
    if (!pin) { flag("PIN_MISSING", [row]); return; }
    const previous = pins.get(pin);
    if (previous) flag("PIN_DUPLICATE", [previous.row, row]);
    else pins.set(pin, { row, used: status === "Used", denomination });
    const suffix = pmhSourceSuffix(denomination);
    if (!suffix) flag("PIN_FLOW_UNRECOGNIZED", [row]);
    const bucket = summary.inventory[denomination] ||= { available: 0, used: 0, held: 0 };
    if (status === "Used") bucket.used++;
    else if (!status && suffix) bucket.available++;
    else { bucket.held++; if (status) flag("PIN_STATUS_UNRECOGNIZED", [row]); }
  });
  const allocated = new Map<string, number>(), activeImei = new Map<string, number>();
  requestRows.forEach((values, index) => {
    if (!values.some(value => text(value))) return;
    const row = index + 2, status = text(values[10]) || "Pending", pin = text(values[11]), imei = text(values[3]);
    summary.requests++;
    summary.statuses[status] = (summary.statuses[status] || 0) + 1;
    if (!text(values[0]) || !text(values[1]) || !text(values[2]) || !imei) flag("REQUEST_IDENTITY_INCOMPLETE", [row]);
    if (!statuses.has(status)) flag("REQUEST_STATUS_UNRECOGNIZED", [row]);
    if (!["NgoaiDS", "ChienGia", ""].includes(text(values[18]))) flag("REQUEST_FLOW_UNRECOGNIZED", [row]);
    // Historical SNs remain historical SNs. Do not pad, truncate, or synthesize an IMEI.
    if (!/^[0-9]{15}$/.test(imei)) flag("HISTORICAL_IDENTIFIER_NEEDS_PRESERVATION", [row]);
    if (["Pending", "Approved", "Rejected_Soft"].includes(status) && imei) {
      if (activeImei.has(imei)) flag("ACTIVE_IMEI_DUPLICATE", [activeImei.get(imei)!, row]);
      else activeImei.set(imei, row);
    }
    if (status === "Rejected_Soft" && !text(values[20])) flag("SOFT_DEADLINE_MISSING", [row]);
    if (status !== "Approved") { if (pin) flag("UNAPPROVED_REQUEST_HAS_PIN", [row]); return; }
    if (!pin) { flag("APPROVED_PIN_MISSING", [row]); return; }
    if (allocated.has(pin)) flag("PIN_ASSIGNED_TWICE", [allocated.get(pin)!, row]);
    else allocated.set(pin, row);
    const inventory = pins.get(pin);
    if (!inventory) flag("APPROVED_PIN_NOT_IN_INVENTORY", [row]);
    else {
      if (!inventory.used) flag("APPROVED_PIN_NOT_MARKED_USED", [row]);
      if (text(values[15]) && text(values[15]) !== inventory.denomination) flag("APPROVED_DENOMINATION_MISMATCH", [row]);
    }
  });
  return { summary, findings: [...findings.values()], readyForAutomaticImport: findings.size === 0 };
}
