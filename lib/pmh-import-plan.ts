import { assertPmhSourceHeaders, auditPmhSource, pmhSourceSuffix } from "./pmh-source-audit";

const text = (value: unknown) => String(value ?? "").trim();
export type PmhImportCode = { pin: string; denomination: string; suffix: string; state: "available" | "used" | "held"; sourceRow: number | null; historical: boolean; notes: string[] };
export type PmhImportRequest = { sourceRow: number; values: string[]; notes: string[] };

/** Builds an isolated plan. Never repairs, deletes, or issues a source PIN. */
export function planPmhImport(data: unknown[][], inventory: unknown[][]) {
  assertPmhSourceHeaders(data[0] || []);
  if (text(inventory[0]?.[0]).toLowerCase() !== "pincode" || text(inventory[0]?.[1]).toLowerCase() !== "status" || text(inventory[0]?.[2]) !== "Mệnh giá") throw new Error("Cột kho PMH chưa khớp. Chưa được chuyển dữ liệu.");
  const audit = auditPmhSource(data.slice(1), inventory.slice(1));
  const codes = new Map<string, PmhImportCode>();
  const requests: PmhImportRequest[] = [];
  inventory.slice(1).forEach((row, index) => {
    const pin = text(row[0]);
    if (!pin) return;
    const existing = codes.get(pin);
    if (existing) { existing.state = "held"; existing.notes.push("PIN_DUPLICATE"); return; }
    const denomination = text(row[2]), status = text(row[1]), suffix = pmhSourceSuffix(denomination);
    const held = Boolean(status && status !== "Used") || !suffix;
    codes.set(pin, { pin, denomination, suffix, state: held ? "held" : status === "Used" ? "used" : "available", sourceRow: index + 2, historical: false, notes: held ? ["INVENTORY_NEEDS_REVIEW"] : [] });
  });
  const allocated = new Map<string, PmhImportRequest>();
  data.slice(1).forEach((row, index) => {
    if (!row.some(value => text(value))) return;
    const values = Array.from({ length: 26 }, (_, col) => text(row[col]));
    const request: PmhImportRequest = { sourceRow: index + 2, values, notes: [] };
    requests.push(request);
    if (!/^[0-9]{15}$/.test(values[3])) request.notes.push("HISTORICAL_IDENTIFIER_PRESERVED");
    if (values[10] !== "Approved" || !values[11]) return;
    const pin = values[11];
    if (!codes.has(pin)) codes.set(pin, { pin, denomination: values[15], suffix: pmhSourceSuffix(values[15]), state: "used", sourceRow: null, historical: true, notes: ["HISTORICAL_NOT_IN_CURRENT_INVENTORY"] });
    const code = codes.get(pin)!;
    if (code.state === "available") { code.state = "held"; code.notes.push("APPROVED_PIN_NOT_MARKED_USED"); }
    const previous = allocated.get(pin);
    if (previous) {
      code.state = "held";
      if (!code.notes.includes("PIN_ASSIGNED_TWICE")) code.notes.push("PIN_ASSIGNED_TWICE");
      previous.notes.push("PIN_ASSIGNED_TWICE"); request.notes.push("PIN_ASSIGNED_TWICE");
    } else allocated.set(pin, request);
  });
  // Missing historical inventory and historical identifiers have an explicit,
  // lossless mapping. Other source inconsistencies still block automatic import.
  const blockers = audit.findings.filter(item => !["APPROVED_PIN_NOT_IN_INVENTORY", "HISTORICAL_IDENTIFIER_NEEDS_PRESERVATION"].includes(item.type));
  return {
    codes: [...codes.values()], requests, blockers,
    summary: { requests: requests.length, codes: codes.size, historicalCodes: [...codes.values()].filter(code => code.historical).length, availableCodes: [...codes.values()].filter(code => code.state === "available").length, heldCodes: [...codes.values()].filter(code => code.state === "held").length, historicalIdentifiers: requests.filter(request => request.notes.includes("HISTORICAL_IDENTIFIER_PRESERVED")).length },
    readyForAutomaticImport: blockers.length === 0,
  };
}
