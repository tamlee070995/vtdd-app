export const TRADEIN_GRADES = ["1", "2", "3", "4", "5", "5+", "6"] as const;
export type TradeinGrade = typeof TRADEIN_GRADES[number];
export type TradeinFeeMode = "difference" | "return" | "shortage" | "risk";
export type TradeinPlatform = "APPLE" | "ANDROID";
export type TradeinMoneyParts = { base: number; brand: number; mwg: number };
export type TradeinSupportRule = { percent: number; min: number; max: number; blockedPlatform?: TradeinPlatform };
export type TradeinFeeResult =
  | {
      mode: "difference";
      original: TradeinMoneyParts & { total: number };
      actual: TradeinMoneyParts & { total: number };
      rawDifference: number;
      amount: number;
      direction: "recover" | "pay" | "none";
      brandBlocked: boolean;
    }
  | { mode: "return" | "shortage" | "risk"; beforeRounding: number; amount: number };

function dong(amount: number) {
  if (!Number.isFinite(amount)) throw new Error("Số tiền trong bảng giá chưa hợp lệ.");
  return Math.round(amount);
}

export function tradeinFeeTotal(parts: TradeinMoneyParts) {
  return { ...parts, total: dong(parts.base + parts.brand + parts.mwg) };
}

export function roundTradeinFee(amount: number) {
  if (!Number.isFinite(amount)) throw new Error("Số tiền chênh lệch chưa hợp lệ.");
  return Math.sign(amount) * Math.ceil(Math.abs(amount) / 1000) * 1000;
}

export function feePartialSupportLimits(fee: number, maxPercent: number) {
  const rates = Array.from({ length: Math.floor((maxPercent - 10) / 5) + 1 }, (_, index) => 10 + index * 5);
  if (rates.at(-1) !== maxPercent) rates.push(maxPercent);
  const percentages = rates.filter(rate => fee > 0 && roundTradeinFee(fee * rate / 100) < fee);
  const maxAmount = Math.max(0, Math.floor(Math.min(fee - 1, fee * maxPercent / 100) / 1000) * 1000);
  return { percentages, maxAmount };
}

export function calculateTradeinDifference(
  original: TradeinMoneyParts,
  price: Pick<TradeinMoneyParts, "base" | "mwg">,
  rule: TradeinSupportRule,
  platform: TradeinPlatform,
): TradeinFeeResult {
  const base = dong(price.base);
  const mwg = dong(price.mwg);
  const brandBlocked = rule.blockedPlatform === platform;
  let brand = 0;
  if (!brandBlocked) {
    brand = base * rule.percent / 100;
    if (rule.min > 0) brand = Math.max(brand, rule.min);
    if (rule.max > 0) brand = Math.min(brand, rule.max);
  }
  const oldTotal = tradeinFeeTotal(original);
  const newTotal = tradeinFeeTotal({ base, mwg, brand: dong(brand) });
  const rawDifference = dong(newTotal.total - oldTotal.total);
  return {
    mode: "difference",
    original: oldTotal,
    actual: newTotal,
    rawDifference,
    amount: Math.abs(roundTradeinFee(rawDifference)),
    direction: rawDifference < 0 ? "recover" : rawDifference > 0 ? "pay" : "none",
    brandBlocked,
  };
}

export function calculateTradeinSettlement(mode: "return" | "shortage" | "risk", original: TradeinMoneyParts, listPrice?: number): TradeinFeeResult {
  if (mode === "risk") return { mode, beforeRounding: 0, amount: 0 };
  if (mode === "shortage" && (listPrice === undefined || listPrice < 0)) {
    throw new Error("Chưa có giá niêm yết cho mã máy thu cũ vào ngày xuất.");
  }
  const beforeRounding = mode === "return" ? tradeinFeeTotal(original).total : dong(listPrice ?? 0);
  return { mode, beforeRounding, amount: Math.max(0, roundTradeinFee(beforeRounding)) };
}
