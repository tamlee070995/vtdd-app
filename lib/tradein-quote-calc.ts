// Phần tính tiền khách bù và so sánh máy mới cho trang tra giá.
// Giá bán máy mới không có trong bảng giá, nên do nhân viên nhập và chỉ là số tham khảo.
export const TRADEIN_COMPARE_LIMIT = 3;
export const TRADEIN_SALE_PRICE_MIN = 100_000;
export const TRADEIN_SALE_PRICE_MAX = 1_000_000_000;

export type TopUp = { min: number; max: number; kind: "pay" | "surplus" | "mixed" };

/** Đọc giá bán nhập tay: chỉ lấy chữ số; trả null khi trống hoặc ngoài giới hạn. */
export function parseTradeinSalePrice(input: string): number | null {
  const digits = String(input ?? "").replace(/\D/g, "");
  if (!digits || digits.length > 10) return null;
  const value = Number(digits);
  return Number.isSafeInteger(value) && value >= TRADEIN_SALE_PRICE_MIN && value <= TRADEIN_SALE_PRICE_MAX ? value : null;
}

/** Hiện giá bán khi đang gõ: 12500000 → "12.500.000". */
export function formatTradeinSaleInput(input: string) {
  const digits = String(input ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 10);
  return digits ? new Intl.NumberFormat("vi-VN").format(Number(digits)) : "";
}

/**
 * Tiền khách bù = giá bán − (giá thu + trợ giá).
 * Tổng là một khoảng, nên bù nhỏ nhất đi với tổng lớn nhất và ngược lại.
 */
export function calculateTradeinTopUp(salePrice: number, total: { min: number; max: number }): TopUp {
  const min = salePrice - total.max, max = salePrice - total.min;
  return { min, max, kind: min >= 0 ? "pay" : max <= 0 ? "surplus" : "mixed" };
}

/** Đọc ?doi-len=a hoặc ?doi-len=a,b,c: giữ thứ tự, bỏ trùng, bỏ mã không còn trong bảng giá, tối đa 3 máy. */
export function parseTradeinCompareIds(value: string | null | undefined, validIds: Iterable<string>) {
  const valid = new Set(validIds), seen = new Set<string>();
  for (const id of String(value ?? "").split(",").map(part => part.trim())) {
    if (id && valid.has(id) && !seen.has(id)) seen.add(id);
    if (seen.size === TRADEIN_COMPARE_LIMIT) break;
  }
  return [...seen];
}
