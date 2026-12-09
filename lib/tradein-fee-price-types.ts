import { TRADEIN_GRADES, type TradeinGrade, type TradeinPlatform, type TradeinSupportRule } from "./tradein-fee-calculator";

export type FeePriceKind = "model" | "list";
// A one-column price book is the supplementary Loại 6 sheet.
export const FEE_GRADE_SIX_DEFAULT_PARTNER = "25264";
export type FeePriceGradeCount = 1 | 5 | 6;
export type FeePriceScope = { kind: FeePriceKind; from: string; to: string; partner: string; program: string; gradeCount: FeePriceGradeCount | 0 };
export type FeePriceCell = { key: string; name: string; amount: number; prices?: (number | null)[]; mwg?: number[] };
export type FeePriceSheet = { cells: FeePriceCell[]; warnings: string[] };
export type FeePriceState = "source" | "draft" | "published" | "superseded" | "withdrawn" | "archived";
export type FeePriceVersion = FeePriceScope & {
  id: string; name: string; actor: string; at: string; state: FeePriceState; rows: number; warnings: string[];
};
export type FeePriceDetail = FeePriceVersion & { preview: FeePriceCell[]; history: { label: string; actor: string; at: string }[] };
export type FeePriceBook = { from: string; to: string; partner?: string; program?: string; gradeCount: FeePriceGradeCount; versionId?:string;
  models: Record<string, { platform: TradeinPlatform; grades: Partial<Record<TradeinGrade, { base: number; mwg: number }>> }> };
export type FeeListedPrice = { from: string; to: string; sku: string; amount: number };
export type FeeProgramRule = { from: string; to: string; partner: string; program: string; note?:string; rule: TradeinSupportRule };
export type FeeModelMapping = { partner: string; program: string; target: string; raw: string; sku?: string };
export type FeeMissingProgram = {
  program: string; title: string; partner: string; from: string; to: string; caseIds: string[];
};

export const feePriceKinds = { model: "Bảng giá theo loại", list: "Giá niêm yết" } satisfies Record<FeePriceKind, string>;
export const feePriceStates = { source: "Đang dùng nguồn gốc", draft: "Bản nháp", published: "Đang áp dụng",
  superseded: "Đã có bản thay", withdrawn: "Đã thu hồi", archived: "Đã qua hạn lưu" } satisfies Record<FeePriceState, string>;
const vietnamDay=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short"});
export function feePriceExpired(end: string, now = new Date()) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(end))return false;
  const [year, month, day] = end.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + 3, 0)).getUTCDate();
  const limit = new Date(Date.UTC(year, month + 2, Math.min(day, last))).toISOString().slice(0, 10);
  return vietnamDay.format(now) > limit;
}
export const feeSourcePriceKey=(kind:FeePriceKind,scope:{partner?:string;program?:string;from:string;to:string})=>
  JSON.stringify([kind,scope.partner??"",scope.program??"",scope.from,scope.to]);
export const gradeKeys = (count: number): TradeinGrade[] => count===1 ? ["6"] : TRADEIN_GRADES.slice(0,count===6?6:count===5?5:0);
export const feeListHeaders = ["Mã sản phẩm", "Tên sản phẩm", "Giá máy mới"];
export const feePriceHeaders = (kind: FeePriceKind, count: number) => kind === "list" ? feeListHeaders
  : ["TÊN MODEL HÃNG", ...gradeKeys(count).map(grade => "LOẠI "+grade), ...gradeKeys(count).map(grade => "LOẠI "+grade+"-MWG")];
export const feePriceKey = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toUpperCase();
export const feeProgramCode = (value: string) => feePriceKey(value).match(/^([0-9]{2,10})\s*(?:[-–—|:]|$)/)?.[1] ?? feePriceKey(value);
export const sameFeePriceSeries = (a: FeePriceScope, b: FeePriceScope) => a.kind === b.kind && a.partner === b.partner &&
  a.program === b.program && (a.gradeCount === 1) === (b.gradeCount === 1);
export const sameFeePricePeriod = (a: FeePriceScope, b: FeePriceScope) => sameFeePriceSeries(a,b) &&
  a.from === b.from && a.to === b.to;
