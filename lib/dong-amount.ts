export function readDongNumber(value: string | number): number {
  if (typeof value === "number") return value;
  const raw = value.trim().replace(/\s*(?:₫|đ|vnd)$/i, "").replace(/[\s\u202f]/g, "");
  let decoded = raw;
  // A consistent separator with groups of three denotes thousands in a đồng amount.
  if (/^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(raw)) decoded = raw.replace(/[.,]/g, "");
  else if (/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/.test(raw)) decoded = raw.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(raw)) decoded = raw.replace(/,/g, "");
  return /^\d+(?:\.\d+)?$/.test(decoded) ? Number(decoded) : NaN;
}
