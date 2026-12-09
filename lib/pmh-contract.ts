/** Native PMH contracts. New requests retain the v453.62 IMEI rules. */
export const PMH_OPERATIONS = ["bootstrap", "submit", "recover", "status", "lookup", "reveal-pin", "complete", "cancel", "list", "claim", "heartbeat", "release", "inventory", "approve", "reject", "rerun-ai", "import"] as const;
export type PmhOperation = typeof PMH_OPERATIONS[number];
export type PmhFlow = "NgoaiDS" | "ChienGia";
export const PMH_RAM_ROM = [
  "2GB/16GB", "2GB/32GB", "3GB/32GB", "3GB/64GB", "4GB/64GB", "4GB/128GB",
  "6GB/64GB", "6GB/128GB", "8GB/128GB", "8GB/256GB", "8GB/512GB",
  "12GB/256GB", "12GB/512GB", "16GB/512GB", "16GB/1TB",
] as const;
export const PMH_RAM_ROM_MESSAGE="Xin nhập RAM / ROM hợp lệ, thí dụ 4GB/128GB.";
export function normalizePmhRamRom(input:unknown) {
  if(typeof input!=="string")return "";
  const match=input.toUpperCase().replace(/\s/g,"").match(/^(\d{1,3})(?:GB?)?[/+_-](\d{1,4})([GT]B?)?$/);
  if(!match)return "";
  const ram=Number(match[1]),rom=Number(match[2]),isTerabyte=match[3]?.startsWith("T");
  // Use the same capacity range as the PMH model matching rules.
  if(ram<1||ram>64||(isTerabyte?![1,2,4,8].includes(rom):rom<16||rom>4096))return "";
  return `${ram}GB/${rom}${isTerabyte?"TB":"GB"}`;
}
export const PMH_ENTRY_VIEWS = ["issued", "chien-gia", "ngoai-danh-sach", "history"] as const;
export type PmhEntryView = typeof PMH_ENTRY_VIEWS[number];
export function getPmhEntryView(value: string | undefined): PmhEntryView | undefined {
  return PMH_ENTRY_VIEWS.find(view => view === value);
}
export const PMH_IMEI_LENGTH=15;
export const PMH_IDENTICAL_IMEI_MESSAGE="IMEI máy mới phải khác IMEI máy cũ.";
export function cleanPmhImeiInput(value: string) {
  return value.replace(/\D/g, "").slice(0, PMH_IMEI_LENGTH);
}
export type PmhActor = { id: string; name: string; store: string; review: boolean; manage: boolean; pairAccess?:boolean };
export class PmhError extends Error {
  constructor(message: string, public status = 400, public code = "PMH_INVALID") { super(message); }
}
export function isPmhOperation(value: unknown): value is PmhOperation {
  return typeof value === "string" && PMH_OPERATIONS.includes(value as PmhOperation);
}
export function mayUsePmhOperation(actor: PmhActor, operation: PmhOperation) {
  if (["list", "claim", "heartbeat", "release", "inventory", "approve", "reject", "rerun-ai"].includes(operation)) return actor.review || actor.manage;
  if (operation === "import") return actor.manage;
  return true;
}
export function validatePmhImei(raw: unknown, historical = false) {
  if (typeof raw !== "string") throw new PmhError("Xin nhập IMEI bằng chuỗi đủ 15 số.");
  const value = raw.replace(/\s/g, "");
  if (!/^[0-9]{15}$/.test(value)) throw new PmhError("IMEI phải đủ 15 số, không có chữ hay dấu câu.");
  if (!historical && /^(\d)\1{14}$|^0{8}|^(12345678901234|01234567890123|98765432109876|09876543210987)/.test(value)) throw new PmhError("IMEI dạng mẫu chưa dùng được. Xin lấy IMEI trên máy.");
  const sum = [...value].reduce((sum, char, index) => { let d = Number(char); if (index % 2) { d *= 2; if (d > 9) d -= 9; } return sum + d; }, 0);
  if (sum % 10) throw new PmhError("IMEI sai số kiểm tra Luhn. Xin xem lại trên máy.");
  return value;
}
export function assertDistinctPmhImeis(imei:string,newImei:string) {
  if(imei===newImei)throw new PmhError(PMH_IDENTICAL_IMEI_MESSAGE,400,"PMH_IDENTICAL_IMEI");
}
export function pmhRow(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 2) throw new PmhError("Chưa xác định được hồ sơ.");
  return value;
}
export function pmhFlow(value: unknown): PmhFlow {
  if (value !== "NgoaiDS" && value !== "ChienGia") throw new PmhError("Luồng hồ sơ chưa đúng.");
  return value;
}
export function pmhRequestId(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) throw new PmhError("Lượt gởi chưa đúng. Xin mở lại biểu mẫu.");
  return value.toLowerCase();
}
